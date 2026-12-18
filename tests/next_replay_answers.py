"""The Replay page's home answers (the list of replays, the New replay form's meta and the start jobs), built by the real replay engine with fakes.
`build_home(root)` returns the contents of `tests/fixtures/next/replay-home.json`; tests/test_next_replay.py rebuilds it and compares it with the saved file
(`tests/next_fixture_compare.py`), so a fixture cannot drift from the engine.

What is built, and by what: every answer is taken through `ReplayApp.route(method, path, query, body)`, the engine's own router, so the shapes, the status codes and the
error words are the engine's. The engine is the real one (`ReplayApp`, `Trial`, `list_trials`, `App.run_background`) over a fake price source (the `path()` helper of
tests/replay_fakes.py: invented prices for SAMPLE-A to SAMPLE-E and the three index symbols), a fake index membership, a fake news client and a fake deals fetcher.
No real broker is built, nothing touches the network, and the only clock is the one this file passes in (`ui._now` is patched to tick one second at a time from
`TICK0`; a job's own start time is stamped from it, because a Job's default is bound when the class is made), so a rebuild is identical on any day.

What the engine does not supply, so nothing is invented here: a replay in the list has no company names, no money figures (only the three returns as fractions since the
start, null when the engine has none) and no start time of its own.

A start is held part-way by the fake screen (it waits on an event the builder controls), which is how a running job and a refused job are made by the engine itself:
  - `create_job`: the job route's answer for a start held in the screen (the engine's own progress words, `ok` null).
  - `create_refused`: the answer a start gets, 202 with `ok: false`, while a replay step holds the engine's one exclusive slot. A refused attempt is never recorded, so its id is the id
    the next real job gets: `create_refused` and `create_job` share one id on purpose.
  - `create_done`, `create_failed`, `create_bad_start`: finished jobs, as the job route answers them."""

from __future__ import annotations

import dataclasses
import json
import threading
import time
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from unittest import mock

from tests.next_research_answers import _settings
from tests.replay_fakes import FakeSource, FakeUniverse, path as _path, top_by_6m
from trading_agent import broker as broker_mod
from trading_agent import ui as ui_mod
from trading_agent.replay.web import ReplayApp
from trading_agent.timezones import IST
from trading_agent.ui import App

NOW = datetime(2026, 12, 15, 10, 30, tzinfo=IST)     # the clock of every record; fixtures never read the real date
TICK0 = datetime(2026, 12, 15, 9, 0, 0, tzinfo=IST)  # the first moment of the build clock: every job time is TICK0 plus whole seconds
TODAY = "2026-10-09"                                 # the replay engine's "today": the last day the fake market has
SYMBOLS = [f"SAMPLE-{c}" for c in "ABCDE"]
KEY = "fake-key-for-tests"                           # an invented string, set only where a state needs claude_ready true
MARKUP = "<img src=x onerror=alert(1)>"


class _Clock:
    """ui._now for the builder: each call is one second after the last, so every job time is the same on any day and any machine."""

    def __init__(self, start: datetime) -> None:
        self.t, self.lock = start, threading.Lock()

    def __call__(self) -> str:
        with self.lock:
            self.t += timedelta(seconds=1)
            return self.t.astimezone(ui_mod.timezone.utc).isoformat(timespec="seconds")


class _News:
    def announcement_history(self, symbol: str) -> list[dict[str, Any]]:
        return []


class _Deals:
    def fetch(self, kind: str, start: Any, end: Any) -> list[Any]:
        return []


def _market() -> FakeSource:
    return FakeSource({
        "^NSEI": _path(10_000, 0.0004), "MID150BEES": _path(100, 0.0005), "NIFTYBEES": _path(150, 0.0004),
        "SAMPLE-A": _path(100, 0.0012), "SAMPLE-B": _path(200, 0.0009), "SAMPLE-C": _path(300, 0.0006),
        "SAMPLE-D": _path(400, 0.0003), "SAMPLE-E": _path(500, -0.0002),
    })


def _universe() -> FakeUniverse:
    u = FakeUniverse(symbols=SYMBOLS)
    u.current = [{"symbol": s, "name": f"Sample Company {s[-1]}", "industry": "Sample Industry"} for s in SYMBOLS]
    return u


class Gate:
    """Holds the fake screen (the engine calls it while it starts a replay and at each rebalance) until `release` is set."""

    def __init__(self) -> None:
        self.entered, self.release, self.armed = threading.Event(), threading.Event(), False

    def arm(self) -> None:
        self.entered.clear()
        self.release.clear()
        self.armed = True

    def let_go(self) -> None:
        self.armed = False
        self.release.set()


def make(root: Path, *, key: str | None = None, gate: Gate | None = None) -> tuple[App, ReplayApp]:
    """An App over practice settings (market "in", the state folder `root`) and the real ReplayApp over the fakes. `key` is the Anthropic key setting (None: Claude not ready)."""
    root = Path(root)
    settings = dataclasses.replace(_settings(root), anthropic_api_key=key, watch_investor="Sample Investor One", watch_investors=["Sample Investor One", "Sample Investor Two"])
    app = App(settings, dotenv=None)

    def screen(members: Any, prices: Any, top: int) -> Any:
        if gate is not None and gate.armed:
            gate.entered.set()
            gate.release.wait(20)
        return top_by_6m(members, prices, top)
    r = ReplayApp(app, source=_market(), universe_factory=lambda name: _universe(), news_client=_News(), client_factory=None, today_fn=lambda: TODAY,
                  screen_fn=screen, deals_fetcher=_Deals())
    app._replay = r
    return app, r


class _World:
    """The patches every build runs under: the build clock, a job's start stamped from it, and order ids counted instead of random."""

    def __init__(self) -> None:
        self.clock, self.n, self.patches = _Clock(TICK0), 0, []

    def __enter__(self) -> "_World":
        orig = App._claim
        clock = self.clock

        def claim(app: App, kind: str) -> Any:
            job = orig(app, kind)
            # a Job's own start time is bound to the real clock when the class is made; a refused attempt started and finished in the same second
            job.started_at = job.finished_at if job.finished_at else clock()
            return job

        def uid() -> uuid.UUID:
            self.n += 1
            return uuid.UUID(int=self.n)
        self.patches = [mock.patch.object(ui_mod, "_now", clock), mock.patch.object(App, "_claim", claim), mock.patch.object(broker_mod.uuid, "uuid4", uid)]
        for p in self.patches:
            p.start()
        return self

    def __exit__(self, *a: Any) -> None:
        for p in reversed(self.patches):
            p.stop()


def _wait(job: Any) -> None:
    for _ in range(3000):
        if job.finished_at:
            return
        time.sleep(0.01)
    raise AssertionError("the job did not finish")


def _wait_message(job: Any, text: str) -> None:
    for _ in range(3000):
        if job.message == text:
            return
        time.sleep(0.01)
    raise AssertionError(f"the job never said {text!r}: {job.message!r}")


def _body(name: str, start: str, **kw: Any) -> dict[str, Any]:
    return {"name": name, "start": start, "cash": 100000, "universe": "NIFTYMIDCAP150", "top": 3, "dividends": "reinvest", **kw}


def _ask(r: ReplayApp, method: str, path: str, query: dict[str, str] | None = None, body: dict[str, Any] | None = None) -> tuple[int, Any]:
    st, out = r.route(method, path, query or {}, body)
    return st, json.loads(json.dumps(out))


def _started(app: App, r: ReplayApp, body: dict[str, Any]) -> dict[str, Any]:
    """Start a replay through the router and wait for its job; the answer is the finished job."""
    st, j = _ask(r, "POST", "/replay/api/trials", None, body)
    assert st == 202, (st, j)
    job = app.jobs[j["id"] - 1]
    _wait(job)
    assert job.ok, job.message
    return json.loads(json.dumps(job.to_dict()))


def _error(st: int, body: Any) -> dict[str, Any]:
    return {"__error": {"status": st, "message": body["error"]}}


def build_home(root: Path) -> dict[str, Any]:
    root = Path(root)
    out: dict[str, Any] = {}
    with _World():
        # the form's own answers: Claude not ready (no key) and ready (a key set), and no replay yet
        app, r = make(root / "none")
        st, out["meta"] = _ask(r, "GET", "/replay/api/meta")
        assert st == 200
        st, out["trials_none"] = _ask(r, "GET", "/replay/api/trials")
        assert st == 200 and out["trials_none"] == []
        with mock.patch.object(ReplayApp, "list", lambda self: (_ for _ in ()).throw(OSError("the replay folder could not be read (fixture)"))):
            st, body = _ask(r, "GET", "/replay/api/trials")
        assert st == 500
        out["trials_failed"] = _error(st, body)

        # three replays: one stepped a month, one fresh, one ended (its name is markup, which the engine passes through as text)
        app, r = make(root / "list", key=KEY)
        st, out["meta_ready"] = _ask(r, "GET", "/replay/api/meta")
        assert st == 200
        _started(app, r, _body("Sample replay one", "2021-03-15"))
        st, o = _ask(r, "POST", "/replay/api/trial/sample-replay-one/order", None, {"symbol": "SAMPLE-D", "side": "buy", "qty": 5})   # a practice buy, so the replay's own return is not zero
        assert st == 200 and o["ok"] is True
        st, j = _ask(r, "POST", "/replay/api/trial/sample-replay-one/step", None, {"by": "month"})
        assert st == 202
        _wait(app.jobs[j["id"] - 1])
        assert app.jobs[j["id"] - 1].ok, app.jobs[j["id"] - 1].message
        _started(app, r, _body("Sample replay two", "2021-09-01", universe="NIFTY50", top=2, dividends="cash"))
        _started(app, r, _body(MARKUP, "2021-02-01"))
        st, ended = _ask(r, "POST", "/replay/api/trial/img-src-x-onerror-alert-1/end", None, {})
        assert st == 200 and ended["trial"]["ended"]
        st, out["trials"] = _ask(r, "GET", "/replay/api/trials")
        assert st == 200 and len(out["trials"]) == 3

        # the start jobs, in the order the engine numbers them
        gate = Gate()
        app, r = make(root / "jobs", gate=gate)
        out["create_done"] = _started(app, r, _body("Sample replay one", "2021-03-15"))          # job 1
        for name, start, key in (("Sample replay one", "2021-03-15", "create_failed"), ("Sample replay three", TODAY, "create_bad_start")):   # jobs 2 and 3
            st, j = _ask(r, "POST", "/replay/api/trials", None, _body(name, start))
            assert st == 202
            _wait(app.jobs[j["id"] - 1])
            st, out[key] = _ask(r, "GET", f"/replay/api/job/{j['id']}")
            assert st == 200 and out[key]["ok"] is False
        gate.arm()                                                                               # job 4: a step held in the screen
        st, j = _ask(r, "POST", "/replay/api/trial/sample-replay-one/step", None, {"by": "month"})
        assert st == 202 and gate.entered.wait(10)
        step = app.jobs[j["id"] - 1]
        st, out["create_refused"] = _ask(r, "POST", "/replay/api/trials", None, _body("Sample replay two", "2021-09-01"))   # refused: 202, ok false, not recorded
        assert st == 202 and out["create_refused"]["ok"] is False and out["create_refused"]["finished_at"] and len(app.jobs) == 4
        gate.let_go()
        _wait(step)
        assert step.ok, step.message
        st, body = _ask(r, "GET", "/replay/api/job/999")
        assert st == 404
        out["job_missing"] = _error(st, body)
        gate.arm()                                                                               # job 5, the id the refused attempt had: a real start held in the screen
        st, j = _ask(r, "POST", "/replay/api/trials", None, _body("Sample replay two", "2021-09-01"))
        assert st == 202 and gate.entered.wait(10) and j["id"] == out["create_refused"]["id"]
        held = app.jobs[j["id"] - 1]
        _wait_message(held, "Loading NIFTYMIDCAP150 membership and prices…")
        st, out["create_job"] = _ask(r, "GET", f"/replay/api/job/{j['id']}")
        assert st == 200 and out["create_job"]["ok"] is None and out["create_job"]["finished_at"] is None
        gate.let_go()
        _wait(held)
        assert held.ok, held.message
    return {k: out[k] for k in ("meta", "meta_ready", "trials_none", "trials", "trials_failed", "create_job", "create_done", "create_failed", "create_refused", "create_bad_start", "job_missing")}
