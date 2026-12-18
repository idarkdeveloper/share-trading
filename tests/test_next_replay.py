"""The Replay page (stage 8a), task 1: the Api client's separate replay allow-list and the replay service, through a Node harness
(fakes for the network, no browser)."""
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).parent


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_replay_allow_list_and_service_in_node_harness(tz):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_replay_harness.js")], capture_output=True, text=True, encoding="utf-8",
                       env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 8


# ---- task 3: the Replay home (list, New replay, the job poller): the fixture the real replay engine builds with fakes ----------------------------------------------
import re

from tests.next_fixture_compare import assert_same

HOME = HERE / "fixtures" / "next" / "replay-home.json"
HOME_KEYS = {"meta", "meta_ready", "trials_none", "trials", "trials_failed", "create_job", "create_done", "create_failed", "create_refused", "create_bad_start", "job_missing"}


def _home():
    return json.loads(HOME.read_text(encoding="utf-8"))


def test_replay_home_fixture_is_what_the_engine_builds(tmp_path):
    """The saved file is rebuilt through ReplayApp.route over fakes, with a build clock and invented prices, to the last digit."""
    from tests import next_replay_answers as built
    want = built.build_home(tmp_path)
    assert set(want) == HOME_KEYS
    assert_same(_home(), json.loads(json.dumps(want)))


def test_the_home_fixture_does_not_depend_on_the_date_it_is_built_on(tmp_path, monkeypatch):
    """Every time in the fixture comes from the clock the builder passes in: rebuild it while the engine's modules see 3 March 2031 as today."""
    import datetime as dt
    import sys
    import time

    class Later(dt.datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2031, 3, 3, 3, 3, 3, tzinfo=tz) if tz else cls(2031, 3, 3, 3, 3, 3)

        @classmethod
        def today(cls):
            return cls(2031, 3, 3)

    patched = 0
    for name, mod in list(sys.modules.items()):
        if name.startswith("trading_agent") and getattr(mod, "datetime", None) is dt.datetime:
            monkeypatch.setattr(mod, "datetime", Later)
            patched += 1
    assert patched >= 10
    monkeypatch.setattr(time, "time", lambda: 1_930_000_000.0)
    from tests import next_replay_answers as built
    got = built.build_home(tmp_path)
    assert_same(_home(), json.loads(json.dumps(got)))
    assert "2031" not in json.dumps(got)


def test_replay_home_shapes_are_the_engines(tmp_path):
    """The job keys are Job.to_dict()'s, a list row's keys are list_trials', the meta keys are the route's, and each state is one the engine can produce."""
    from tests import next_replay_answers as built
    from trading_agent.replay.trial import list_trials
    from trading_agent.ui import Job
    fx = _home()
    job_keys = set(Job(1, "replay_create").to_dict())
    for k in ("create_job", "create_done", "create_failed", "create_refused", "create_bad_start"):
        assert set(fx[k]) == job_keys and fx[k]["kind"] == "replay_create", k
    with built._World():
        app, r = built.make(tmp_path / "w")
        built._started(app, r, built._body("Sample replay one", "2021-03-15"))
        row_keys = set(list_trials(tmp_path / "w" / "replay")[0])
        assert set(r.route("GET", "/replay/api/meta", {}, None)[1]) == set(fx["meta"])
    assert all(set(t) == row_keys for t in fx["trials"]) and row_keys == {"slug", "name", "start", "clock", "universe", "ended", "you", "agent", "nifty"}
    assert fx["meta"]["claude_ready"] is False and fx["meta_ready"]["claude_ready"] is True and fx["trials_none"] == []
    assert [t["ended"] is not None for t in fx["trials"]] == [False, False, True] and [t["clock"] for t in fx["trials"]] == sorted((t["clock"] for t in fx["trials"]), reverse=True)
    assert fx["create_job"]["ok"] is None and fx["create_job"]["finished_at"] is None and fx["create_job"]["message"].startswith("Loading ")
    assert fx["create_done"]["ok"] is True and re.fullmatch(r"[a-z0-9-]{1,40}", fx["create_done"]["result"]["slug"])
    assert fx["create_failed"]["message"] == "a replay called sample-replay-one already exists" and fx["create_bad_start"]["message"] == "pick a start date in the past"
    # a refused start: answered 202 with ok false and a finish time, not recorded, so its id is the id the next real job gets
    assert fx["create_refused"]["ok"] is False and fx["create_refused"]["finished_at"] and fx["create_refused"]["message"].startswith("A replay step is still running (started ")
    assert fx["create_refused"]["id"] == fx["create_job"]["id"], "the refused attempt and the next real job share one id: the page must never follow a refusal"
    assert fx["job_missing"] == {"__error": {"status": 404, "message": "no such job"}} and fx["trials_failed"]["__error"]["status"] == 500


def test_the_replay_builder_never_builds_a_groww_broker_or_reads_the_network(tmp_path, monkeypatch):
    """A guard on the builder itself: a socket, a Groww broker, a broker made by the runner, or the replay warm-up thread fails the build."""
    import socket
    import threading

    def refuse(*a, **k):
        raise AssertionError("the replay builder reached for the network")
    monkeypatch.setattr(socket.socket, "connect", refuse)
    from trading_agent import runner
    import trading_agent.groww as g
    monkeypatch.setattr(runner, "make_broker", lambda *a, **k: (_ for _ in ()).throw(AssertionError("the replay builder made a broker")))
    monkeypatch.setattr(g.GrowwBroker, "__init__", lambda *a, **k: (_ for _ in ()).throw(AssertionError("groww")))
    start = threading.Thread.start

    def guarded(self, *a, **k):
        assert self.name != "replay-warm", "the replay warm-up thread was started"
        return start(self, *a, **k)
    monkeypatch.setattr(threading.Thread, "start", guarded)
    monkeypatch.setenv("REPLAY_WARM", "false")
    from tests import next_replay_answers as built
    assert built.build_home(tmp_path)["create_refused"]["ok"] is False
    src = (HERE / "next_replay_answers.py").read_text(encoding="utf-8")
    assert "groww" not in src.lower() and not re.search(r"make_broker|build_deps", src)


SAMPLE_REPLAY = re.compile(r"^Sample replay [a-z]+$")


def test_the_home_fixture_holds_only_invented_names():
    fx = _home()
    for t in fx["trials"]:
        assert SAMPLE_REPLAY.match(t["name"]) or t["name"] == "<img src=x onerror=alert(1)>", t["name"]   # the markup name is the engine passing a hostile name through as text
        assert re.fullmatch(r"[a-z0-9-]{1,40}", t["slug"])
    text = json.dumps(fx, ensure_ascii=False)
    assert not re.search(r"https?://|\S+@\S+\.\S+", text)
    for k in ("create_done",):
        assert SAMPLE_REPLAY.match(fx[k]["message"].split(" started")[0].replace("Replay ", ""))


# ---- task 4: an open replay: the fixture the real replay engine builds with fakes -------------------------------------------------------------------------------
TRIAL = HERE / "fixtures" / "next" / "replay-trial.json"
TRIAL_KEYS = {"fresh", "stepped", "stepped_suspended", "ended", "end_answer", "ended_offline", "ended_long", "busy", "step_busy", "missing", "step_job", "step_running", "step_done", "step_failed",
              "step_refused", "step_ended_refused", "followed", "followed_none", "followed_not_ended", "state_running", "state_halted",
              "order_buy", "order_sell", "order_refused_suspended", "order_refused_ended", "autostop_on", "autostop_ended", "deals", "deals_none", "deals_unavailable", "deals_failed", "lookup_price"}


def _trial():
    return json.loads(TRIAL.read_text(encoding="utf-8"))


def test_replay_trial_fixture_is_what_the_engine_builds(tmp_path):
    """The saved file is rebuilt through ReplayApp.route over fakes (an invented market, a fake Claude client, a fake deals fetcher, a build clock), to the last digit."""
    from tests import next_replay_answers as built
    want = built.build_trial(tmp_path)
    assert set(want) == TRIAL_KEYS
    assert_same(_trial(), json.loads(json.dumps(want)))


def test_the_trial_fixture_does_not_depend_on_the_date_it_is_built_on(tmp_path, monkeypatch):
    import datetime as dt
    import sys
    import time

    class Later(dt.datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2031, 3, 3, 3, 3, 3, tzinfo=tz) if tz else cls(2031, 3, 3, 3, 3, 3)

        @classmethod
        def today(cls):
            return cls(2031, 3, 3)

    patched = 0
    for name, mod in list(sys.modules.items()):
        if name.startswith("trading_agent") and getattr(mod, "datetime", None) is dt.datetime:
            monkeypatch.setattr(mod, "datetime", Later)
            patched += 1
    assert patched >= 10
    monkeypatch.setattr(time, "time", lambda: 1_930_000_000.0)
    from tests import next_replay_answers as built
    got = built.build_trial(tmp_path)
    assert_same(_trial(), json.loads(json.dumps(got)))
    assert "2031" not in json.dumps(got)


def test_replay_trial_shapes_are_the_engines(tmp_path):
    """Each snapshot has the keys ReplayApp._snapshot writes, the Scorecard has scorecard._card's keys, a job has Job.to_dict()'s, and each state is one the engine can produce."""
    from tests import next_replay_answers as built
    from trading_agent.replay import scorecard as sc
    from trading_agent.ui import Job
    fx = _trial()
    with built._World():
        app, r = built.make(tmp_path / "w", source=built._trial_market())
        slug = built._started(app, r, built._body("Sample replay one", "2026-06-01"))["result"]["slug"]
        card = set(sc._card(r.trial(slug), "you"))
        snap_keys = set(r.route("GET", f"/replay/api/trial/{slug}", {}, None)[1])   # the keys the engine writes (ReplayApp._snapshot), taken from the engine itself
    for k in ("fresh", "stepped", "stepped_suspended", "ended", "end_answer", "ended_offline", "ended_long"):
        assert set(fx[k]) == snap_keys, k
    assert snap_keys >= {"trial", "race", "tiles", "you", "agent", "summary", "picks", "stops", "claude", "scorecard", "next", "universes", "blind_test"}
    for k in ("ended", "ended_long", "ended_offline", "end_answer"):
        assert all(set(fx[k]["scorecard"][w]) == card for w in ("you", "agent", "nifty")), k
        assert set(fx[k]["scorecard"]) == {"you", "agent", "nifty", "claude"} and all(set(g) == {"date", "action", "ticker", "return"} for g in fx[k]["scorecard"]["claude"])
    job_keys = set(Job(1, "replay_step").to_dict())
    for k in ("step_job", "step_running", "step_done", "step_failed", "step_refused", "step_ended_refused"):
        assert set(fx[k]) == job_keys and fx[k]["kind"] == "replay_step", k
    # the states: what each key says it is
    assert len(fx["fresh"]["race"]["dates"]) == 1 and fx["fresh"]["summary"] is None and fx["fresh"]["picks"] and fx["fresh"]["scorecard"] is None and fx["fresh"]["next"] is None
    s = fx["stepped"]
    assert len(s["race"]["dates"]) > 30 and s["summary"]["lines"] and s["summary"]["table"] and s["claude"] and s["claude_presses"] == 1 and s["blind_test"] and s["trial"]["ended"] is None
    assert [x["who"] for x in s["stops"]] == ["agent"] and s["scorecard"] is None and s["next"] is None
    assert any(p["suspended"] for p in fx["stepped_suspended"]["you"]["positions"]) and not any(p["suspended"] for p in s["you"]["positions"])
    e = fx["ended"]
    assert e["trial"]["ended"] and e["scorecard"]["claude"] and e["next"]["dates"] and e["next"]["dates"][0] > e["trial"]["ended"] and e["summary"]["ended"] is True
    assert fx["end_answer"]["scorecard"] == e["scorecard"] and fx["end_answer"]["next"] == e["next"]
    assert list(fx["ended_offline"]["next"]) == ["error"] and fx["ended_offline"]["next"]["error"].startswith("What happened next needs price data that could not be loaded")
    assert (_dt(fx["ended_long"]["trial"]["ended"]) - _dt(fx["ended_long"]["trial"]["start"])).days >= 365 and (_dt(e["trial"]["ended"]) - _dt(e["trial"]["start"])).days < 365
    assert fx["busy"] == {"__error": {"status": 409, "message": "A step is running for this replay; try again when it finishes."}} and fx["step_busy"] == fx["busy"]
    assert fx["missing"] == {"__error": {"status": 404, "message": "no such replay"}}
    assert fx["step_job"]["ok"] is None and fx["step_running"]["ok"] is None and fx["step_running"]["message"].startswith("rebalancing the agent on ") and fx["step_running"]["id"] == fx["step_done"]["id"] == fx["step_job"]["id"]
    assert fx["step_done"]["ok"] is True and fx["step_done"]["message"].startswith("Moved to ")
    assert fx["step_failed"]["ok"] is False and fx["step_failed"]["message"].startswith("RuntimeError: Price data could not be loaded for ") and fx["step_failed"]["message"].endswith("nothing was changed — try again")
    assert fx["step_refused"]["ok"] is False and fx["step_refused"]["finished_at"] and fx["step_refused"]["message"].startswith("Starting a replay is still running (started ")
    assert fx["step_ended_refused"]["ok"] is False and fx["step_ended_refused"]["message"] == "this replay has ended; it is read-only"
    assert fx["followed"]["priced"] >= 1 and fx["followed"]["text"].startswith("Deals you could have followed: ") and fx["followed"]["errors"] == []
    assert fx["followed_none"]["deals"] == 0 and fx["followed_none"]["text"].startswith("Deals you could have followed: none of") and "mean_return" not in fx["followed_none"]
    assert fx["followed_not_ended"] == {"__error": {"status": 400, "message": "deals you could have followed are worked out when the replay ends"}}
    assert [j["kind"] for j in fx["state_running"]["running_jobs"]] == ["replay_step"] and fx["state_running"]["halt"] is None
    assert fx["state_halted"]["halt"]["text"].startswith("HALT is set") and fx["state_halted"]["running_jobs"] == []


def _dt(day):
    from datetime import date
    return date.fromisoformat(day)


def test_the_trial_fixture_holds_only_invented_names_and_one_markup_of_each_kind():
    fx = _trial()
    text = json.dumps(fx, ensure_ascii=False)
    assert not re.search(r"https?://|\S+@\S+\.\S+", text)
    names = {fx[k]["trial"]["name"] for k in ("fresh", "stepped", "stepped_suspended", "ended", "ended_long")}
    assert names <= {"Sample replay one", "Sample replay two", "Sample replay three", "<img src=x onerror=alert(1)>"} and "<img src=x onerror=alert(1)>" in names
    assert any("<img src=x onerror=alert(1)>" in c["summary"] for c in fx["stepped"]["claude"]), "Claude's summary carries markup"
    assert any(r["name"] == "<img src=x onerror=alert(1)>" for r in fx["stepped"]["picks"]["rows"]), "a company name carries markup"
    for k in ("stepped", "ended"):
        for p in fx[k]["you"]["positions"]:
            assert re.fullmatch(r"SAMPLE-[A-E]", p["symbol"])
    assert all(re.fullmatch(r"SAMPLE-[A-E]", r["ticker"]) for r in fx["followed"]["rows"]) and all(re.fullmatch(r"SAMPLE INVESTOR (ONE|TWO)", r["who"]) for r in fx["followed"]["rows"])


def test_the_trial_builder_never_builds_a_groww_broker_or_reads_the_network(tmp_path, monkeypatch):
    import socket
    import threading

    def refuse(*a, **k):
        raise AssertionError("the replay builder reached for the network")
    monkeypatch.setattr(socket.socket, "connect", refuse)
    from trading_agent import runner
    import trading_agent.groww as g
    monkeypatch.setattr(runner, "make_broker", lambda *a, **k: (_ for _ in ()).throw(AssertionError("the replay builder made a broker")))
    monkeypatch.setattr(g.GrowwBroker, "__init__", lambda *a, **k: (_ for _ in ()).throw(AssertionError("groww")))
    start = threading.Thread.start

    def guarded(self, *a, **k):
        assert self.name != "replay-warm", "the replay warm-up thread was started"
        return start(self, *a, **k)
    monkeypatch.setattr(threading.Thread, "start", guarded)
    monkeypatch.setenv("REPLAY_WARM", "false")
    from tests import next_replay_answers as built
    assert built.build_trial(tmp_path)["step_refused"]["ok"] is False
    src = (HERE / "next_replay_answers.py").read_text(encoding="utf-8")
    assert "groww" not in src.lower() and not re.search(r"make_broker|build_deps", src)


# ---- task 5: the practice desk: the answers of an order, auto-sell, the deals and the look-up price, as the engine gives them --------------------------------------------
def test_replay_desk_answers_are_the_engines(tmp_path):
    """Each new key is an answer of the real router over fakes: the order's keys are LocalPaperBroker.submit_order's, a refusal carries the engine's own words, the deals have the keys of
    deals.deal_row, and the states are ones the engine can produce (a sell, a deal with no price, no followed deal public, no deals feed, a failed read)."""
    from tests import next_replay_answers as built
    from trading_agent.replay.deals import deal_row
    fx = _trial()
    with built._World():
        app, r = built.make(tmp_path / "w", source=built._trial_market())
        slug = built._started(app, r, built._body("Sample replay one", "2026-06-01"))["result"]["slug"]
        st, o = built._post(r, slug, "order", {"symbol": "SAMPLE-A", "side": "buy", "qty": 1})
        buy_keys = set(o["order"])
        st, o = built._post(r, slug, "order", {"symbol": "SAMPLE-A", "side": "sell", "qty": 1})
        sell_keys = set(o["order"])
        row_keys = set(deal_row(built._bulk("2026-06-03", "SAMPLE-A"), "2026-06-10", ["Sample Investor One"]))
    assert set(fx["order_buy"]) == {"ok", "order"} and fx["order_buy"]["ok"] is True and set(fx["order_buy"]["order"]) == buy_keys
    assert set(fx["order_sell"]["order"]) == sell_keys and fx["order_sell"]["order"]["side"] == "sell" and fx["order_buy"]["order"]["side"] == "buy"
    assert fx["order_buy"]["order"]["status"] == "filled" and isinstance(fx["order_buy"]["order"]["filled_avg_price"], float)
    assert fx["order_refused_suspended"] == {"__error": {"status": 400, "message": "SAMPLE-E last traded 2026-06-30: it is suspended or delisted on the replay date"}}
    assert fx["order_refused_ended"] == {"__error": {"status": 400, "message": "this replay has ended; it is read-only"}}
    assert fx["autostop_on"] == {"ok": True, "auto_stop": True} and fx["autostop_ended"] == fx["order_refused_ended"]
    d = fx["deals"]
    assert d["available"] is True and d["days"] == 30 and d["ticker"] is None and d["investors"] == ["Sample Investor One", "Sample Investor Two"] and d["errors"] == [] and d["note"] is None
    assert d["deals"] and all(set(x) == row_keys for x in d["deals"]) and {x["side"] for x in d["deals"]} >= {"buy", "sell"}
    assert any(x["price"] is None and x["value"] is None for x in d["deals"]) and {n for x in d["deals"] for n in x["followed"]} == set(d["investors"])
    assert all(x["reported"] <= d["today"] for x in d["deals"]), "nothing reported after the replay day"
    assert fx["deals_none"]["deals"] == [] and fx["deals_none"]["available"] is True and fx["deals_none"]["errors"] == []
    u = fx["deals_unavailable"]
    assert u["available"] is False and u["deals"] == [] and u["note"] == "Disclosed deals in Replay cover the Indian market (bulk, block and insider filings)."
    assert fx["deals_failed"]["__error"]["status"] == 500 and fx["deals_failed"]["__error"]["message"].startswith("OSError: ")
    lp = fx["lookup_price"]
    assert lp["ticker"] == "SAMPLE-A" and isinstance(lp["price"], float) and lp["today"] == fx["stepped"]["trial"]["clock"] and lp["announcements_pending"] is True and lp["announcements"] == []
