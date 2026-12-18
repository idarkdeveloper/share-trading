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
