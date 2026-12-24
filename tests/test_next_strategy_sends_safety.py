"""The four Run buttons of the Strategy lab (stage 9c): the engine boundary of the new shell's seventh, separate list of sending addresses (`TOOL_POSTS` in
services/api-client.js).

These tests run the REAL server handler over a real `App` whose settings are ARMED (the rig of tests/test_next_practice_safety.py: Groww is the broker, real orders are on,
every notifier channel is set, and in one variant the agent trades by itself). The four research calculations themselves are stand-ins that wait to be told to end, so the
job slots, the answers and the files are the engine's own and no price is read. They prove that a start reaches its own handler and nothing else: no broker, no order, no
approval, no setting, no kill switch, no message; that state.json, the practice account and every other file stay byte for byte (but the two
stores of what was read, READ_RECORDS); that a refusal answers 202 with `ok: false`
and starts nothing; and that a run is allowed while trading is stopped, as on the current dashboard. No network, no key, no AI. Invented names only."""
from __future__ import annotations

import inspect
import threading
import time

import pytest

from trading_agent import ui as ui_mod
from trading_agent.ui import App

from .test_next_practice_safety import GROWW_READS, Rig, _changed, _client_lists, _halt
from .test_next_replay_safety import FORBIDDEN_APP_METHODS

# each address with the App method it must reach, the job's kind, where its result is kept, and the exact body the client sends
FOUR = {
    "/api/screen": ("start_screen", "screen", {"universe": "NIFTY50", "top": 20, "quality": False, "value": False}),
    "/api/factor-backtest": ("start_factor_backtest", "factor_backtest", {"universe": "NIFTY50", "years": 5, "top": 20}),
    "/api/signal-lab": ("start_signal_lab", "signal_lab", {"universe": "NIFTY50", "years": 5, "horizons": "5,20,60"}),
    "/api/backtest": ("start_backtest", "backtest", {"investor": "all followed", "days": 365, "horizons": "5,20,60", "cost_bps": 50}),
}
# the engine's own stores of what it has read: the prices kept for later, and when each outside source last answered. A run, like any page that reads prices, may add to them.
READ_RECORDS = {"prices/archive.sqlite", "source_runs.json"}


class Stand:
    """The four calculations: each waits for `go`, then answers a small result of the right shape. `ran` holds what each was asked."""

    def __init__(self, monkeypatch):
        import trading_agent.backtest as backtest
        import trading_agent.factor_backtest as factor
        import trading_agent.index_history as history
        import trading_agent.screen as screen
        import trading_agent.signal_lab as lab
        self.go, self.ran, self.fail = threading.Event(), [], False
        stand = self

        def wait(kind, k):
            stand.ran.append((kind, k))
            assert stand.go.wait(20), "never told to end"
            if stand.fail:
                raise RuntimeError("sample failure")

        class Result:
            def to_dict(self):
                return {"summary": {"priced": 0}, "outcomes": []}
        monkeypatch.setattr(screen, "load_universe", lambda u: [{"symbol": "SAMPLEA", "company": "Sample A", "industry": "Sample"}])
        monkeypatch.setattr(history, "point_in_time", lambda *a, **k: None)
        monkeypatch.setattr(screen, "run_screen", lambda *a, **k: (wait("screen", k), {"eligible": 0, "scored": 1, "top": []})[1])
        monkeypatch.setattr(factor, "run_factor_backtest", lambda *a, **k: (wait("factor_backtest", k), {"stats": {"strategy": {"cagr": 0.0, "total_return": 0.0}, "benchmark": {"cagr": 0.0, "total_return": 0.0}}, "months": 1})[1])
        monkeypatch.setattr(factor, "validate_factor_backtest", lambda *a, **k: None)
        monkeypatch.setattr(lab, "run_signal_lab", lambda *a, **k: (wait("signal_lab", k), {"summary": "sample", "results": {}})[1])
        monkeypatch.setattr(ui_mod, "fetch_followed", lambda *a, **k: [])
        monkeypatch.setattr(backtest, "run_backtest", lambda *a, **k: (wait("backtest", k), Result())[1])
        monkeypatch.setattr(backtest, "run_backtest_followed", lambda *a, **k: (wait("backtest", k), Result())[1])


@pytest.fixture
def make(settings, monkeypatch):
    made = []

    def one(auto_trade=False):
        r = Rig(settings, monkeypatch, auto_trade=auto_trade)
        r.stand = Stand(monkeypatch)
        settings.investors = ["Sample Investor One", "Sample Investor Two"]
        made.append(r)
        return r
    yield one
    for r in made:
        r.stand.go.set()
        _idle(r)
        r.close()


def _idle(rig):
    end = time.monotonic() + 20
    while rig.app._active and time.monotonic() < end:
        time.sleep(0.01)
    assert not rig.app._active


def _state(rig):
    """The page's own read of the state. On an armed server that read asks Groww for the account and the holdings, on every page and with no run at all, so what it did is taken
    out of the record again: what is left there is what the runs did."""
    clients, reads = len(rig.groww), len(rig.groww_reads)
    status, state = rig.get("/api/state")
    assert status == 200 and {name for _, name in rig.groww_reads[reads:]} <= set(GROWW_READS)
    del rig.groww[clients:], rig.groww_reads[reads:]
    return state


def _clean(rig, before, own):
    """Nothing but the tools' own handlers ran, no client of Groww was built or read, and no file changed."""
    reached = {c[0] for c in rig.calls if c[0] in set(FORBIDDEN_APP_METHODS)} - {"halted"}
    assert reached == set(own), reached
    assert rig.hits == [] and rig.live_clients() == [] and rig.groww_reads == [], (rig.hits, rig.groww_reads)
    assert _changed(before, rig.files()) <= READ_RECORDS


def test_the_clients_list_is_exactly_the_four_engine_routes_and_none_is_refused_while_stopped():
    lists = _client_lists()
    assert sorted(lists["TOOL_POSTS"]) == sorted(FOUR)
    for other in set(lists) - {"TOOL_POSTS"}:
        assert not set(lists["TOOL_POSTS"]) & set(lists[other]), other
    src = inspect.getsource(ui_mod.make_handler)
    for path, (method, _kind, _body) in FOUR.items():
        assert f'path == "{path}":' in src and hasattr(App, method)
        assert path not in ui_mod.HALT_REFUSED_POSTS


@pytest.mark.parametrize("auto_trade", [False, True], ids=["real orders on", "real orders on and automatic trading on"])
@pytest.mark.parametrize("path", list(FOUR))
def test_on_an_armed_server_a_run_reaches_its_own_handler_and_changes_no_file(make, monkeypatch, path, auto_trade):
    rig = make(auto_trade)
    method, kind, body = FOUR[path]
    rig.trip_handlers(monkeypatch, own=[method])
    before = rig.files()
    status, job = rig.post(path, body)
    assert status == 202 and job["kind"] == kind and job["ok"] is None and isinstance(job["id"], int) and job["started_at"], job
    state = _state(rig)
    assert [(j["id"], j["kind"], j["started_at"]) for j in state["running_jobs"]] == [(job["id"], kind, job["started_at"])]   # what the page follows the run by
    rig.stand.go.set()
    _idle(rig)
    state = _state(rig)
    done = [j for j in state["jobs"] if j["id"] == job["id"]][0]
    assert done["ok"] is True and state["running_jobs"] == [] and state[kind]["at"] >= job["started_at"], done
    assert {k for k, _ in rig.stand.ran} == {kind}
    _clean(rig, before, [method])


def test_the_empty_and_the_all_followed_investor_are_every_followed_one(make):
    rig = make()
    assert rig.app.backtest_names("all followed") == rig.app.backtest_names("") == ["Sample Investor One", "Sample Investor Two"]
    assert rig.app.backtest_names("Sample Person") == ["Sample Person"]


def test_a_refusal_answers_202_with_the_reason_and_starts_nothing(make, monkeypatch):
    rig = make()
    rig.trip_handlers(monkeypatch, own=[m for m, _, _ in FOUR.values()])
    before = rig.files()
    paths = list(FOUR)
    first = rig.post(paths[0], FOUR[paths[0]][2])[1]
    status, again = rig.post(paths[0], FOUR[paths[0]][2])   # the same tool twice
    assert status == 202 and again["ok"] is False and "is still running" in again["message"] and again["message"].startswith("The factor screen") and first["ok"] is None
    for p in paths[1:3]:
        assert rig.post(p, FOUR[p][2])[1]["ok"] is None
    status, fourth = rig.post(paths[3], FOUR[paths[3]][2])   # a fourth tool while three run
    assert status == 202 and fourth["ok"] is False and "at most 3 at once" in fourth["message"]
    state = _state(rig)
    assert sorted(j["kind"] for j in state["running_jobs"]) == sorted(FOUR[p][1] for p in paths[:3])
    rig.stand.go.set()
    _idle(rig)
    assert rig.app.last_backtest is None
    _clean(rig, before, [m for m, _, _ in FOUR.values()])


def test_a_run_waits_for_a_replay_step_and_a_replay_step_waits_for_a_run(make):
    rig = make()
    other = rig.app._claim("replay_step")
    assert rig.app._claimed(other)
    for p, (_m, _k, body) in FOUR.items():
        status, job = rig.post(p, body)
        assert status == 202 and job["ok"] is False and "try again when it finishes" in job["message"], job
    rig.app._release(other)
    assert rig.post("/api/screen", FOUR["/api/screen"][2])[1]["ok"] is None
    assert rig.app._claimed(rig.app._claim("replay_step")) is False
    assert {k for k, _ in rig.stand.ran} <= {"screen"}


def test_a_value_outside_the_engines_limits_is_refused_with_400_and_starts_nothing(make):
    rig = make()
    for path, bad in (("/api/factor-backtest", {"universe": "NIFTY50", "years": 11, "top": 20}), ("/api/signal-lab", {"universe": "NIFTY50", "years": 0, "horizons": "5"}),
                      ("/api/signal-lab", {"universe": "NIFTY50", "years": 5, "horizons": "0"})):
        assert rig.post(path, bad)[0] == 400, path
    assert rig.stand.ran == [] and rig.app.jobs == [] and rig.hits == []


def test_a_run_is_allowed_while_trading_is_stopped_and_leaves_it_stopped(make, monkeypatch):
    rig = make()
    _halt(rig)
    rig.trip_handlers(monkeypatch, own=[m for m, _, _ in FOUR.values()])
    before = rig.files()
    rig.stand.go.set()
    for path, (_m, _k, body) in FOUR.items():
        assert rig.post(path, body)[1]["ok"] in (None, True), path
        _idle(rig)
    assert (rig.state / "HALT").exists()
    _clean(rig, before, [m for m, _, _ in FOUR.values()])


def test_a_run_that_fails_keeps_the_earlier_result_and_says_why(make):
    rig = make()
    rig.app.last_screen = {"at": "2026-12-01T09:00:00+00:00", "top": []}
    rig.stand.fail = True
    rig.stand.go.set()
    job = rig.post("/api/screen", FOUR["/api/screen"][2])[1]
    _idle(rig)
    state = _state(rig)
    done = [j for j in state["jobs"] if j["id"] == job["id"]][0]
    assert done["ok"] is False and done["message"] == "RuntimeError: sample failure" and state["screen"]["at"] == "2026-12-01T09:00:00+00:00"
