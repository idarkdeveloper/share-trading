"""The System health page (stage 9, part B): the read-only service of the new shell (task 9) and, later, the pure model over fixtures the real engine built
with fakes (task 10), through a Node harness (fakes for the network, no browser)."""
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).parent


def _run_harness(tz, check_only=None):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    env = {**os.environ, "TZ": tz}
    if check_only:
        env["CHECK_ONLY"] = check_only
    r = subprocess.run([node, str(HERE / "next_health_harness.js")], capture_output=True, text=True, encoding="utf-8", env=env)
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    return out


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_health_service_and_model_in_node_harness(tz):
    """The service checks of task 9 (and the pure model's checks of task 10), in two zones: nothing in either may depend on the browser's own."""
    out = _run_harness(tz)
    assert out["n"] >= 7


# ---- task 10: the fixtures the real engine builds with fakes, and the pure model's harness ----------------------------------------------------------------
import re

from tests.next_fixture_compare import assert_same

FIXTURE = HERE / "fixtures" / "next" / "health.json"
READS = ("health", "freshness", "integration", "approvals", "state")
KEYS = {"healthy", "late", "failing", "unknown", "never_run", "unreadable", "runs_unreadable", "closed_seen", "closed_dead", "halted", "day_brake", "day_brake_unknown",
        "damaged_money", "canary_failed", "flag_left", "calendar_missing", "canary_skipped", "canary_nothing_checked", "canary_unreadable", "damaged_flag", "token_times", "token_expired", "logins_amber", "logins_red", "logins_stopped",
        "logins_unreadable", "logins_skipped_lines", "logins_this_process", "cooldown", "nothing_recorded", "hostile", "failed_reads", "unknown_status", "fields_missing"}
VARIANTS = {"failed_reads", "unknown_status", "fields_missing"}   # the three that are not read from the engine (each says so in `__variant`)


def _saved():
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def _trip(monkeypatch):
    """The trip-wires of task 9, on while the builder runs: no Groww client, no AI client, no kill switch, nothing that trades. Each hit is also written to the builder's own
    list (`built.TRIPS`) before it raises, so an `except Exception` in the engine cannot swallow it (fix round B1)."""
    from tests.next_health_answers import boom
    import anthropic

    import trading_agent.agent as agent
    import trading_agent.groww as groww
    import trading_agent.killswitch as killswitch
    import trading_agent.runner as runner
    monkeypatch.setattr(groww.GrowwBroker, "__init__", boom("GrowwBroker.__init__"))
    monkeypatch.setattr(runner, "make_groww", boom("runner.make_groww"))
    monkeypatch.setattr(runner, "read_groww_portfolio", boom("runner.read_groww_portfolio"))
    monkeypatch.setattr(killswitch, "engage", boom("killswitch.engage"))
    monkeypatch.setattr(killswitch, "release", boom("killswitch.release"))
    monkeypatch.setattr(agent, "make_client", boom("agent.make_client"))
    monkeypatch.setattr(anthropic.Anthropic, "__init__", boom("anthropic.Anthropic.__init__"))


def test_health_fixture_is_what_the_engine_builds(tmp_path, monkeypatch, no_real_network):
    """The saved file is rebuilt through the engine's own answers over fakes, with fixed clocks and nothing waited on, to the last digit; the builder never builds a Groww
    client, calls the AI or opens a socket."""
    from tests import next_health_answers as built
    _trip(monkeypatch)
    want = built.build(tmp_path)
    assert built.TRIPS == [], built.TRIPS
    assert set(want) == KEYS
    assert_same(_saved(), json.loads(json.dumps(want)))
    assert no_real_network.attempted == [], no_real_network.attempted


def test_the_health_fixture_does_not_depend_on_the_date_it_is_built_on(tmp_path, monkeypatch):
    """Every time in the fixture comes from the clock the builder fixes: rebuild it while the engine's modules see 3 March 2031 as today."""
    import datetime as dt
    import sys

    class Same(type):   # the engine asks `isinstance(x, datetime)` / `isinstance(x, date)` of real values: the stand-ins must answer as the real classes do
        def __instancecheck__(cls, obj):
            return isinstance(obj, cls.__mro__[1])

    class Later(dt.datetime, metaclass=Same):
        @classmethod
        def now(cls, tz=None):
            return cls(2031, 3, 3, 3, 3, 3, tzinfo=tz) if tz else cls(2031, 3, 3, 3, 3, 3)

    class LaterDate(dt.date, metaclass=Same):
        @classmethod
        def today(cls):
            return cls(2031, 3, 3)
    from tests import next_health_answers as built
    for name, mod in list(sys.modules.items()):
        if name.startswith("trading_agent") and getattr(mod, "datetime", None) is dt.datetime:
            monkeypatch.setattr(mod, "datetime", Later)
        if name.startswith("trading_agent") and getattr(mod, "date", None) is dt.date:
            monkeypatch.setattr(mod, "date", LaterDate)
    monkeypatch.setattr("time.time", lambda: 1_900_000_000.0)
    assert_same(_saved(), json.loads(json.dumps(built.build(tmp_path))))


def _engine_states(saved):
    return {k: v for k, v in saved.items() if k not in VARIANTS}


def test_health_shapes_are_the_engines(tmp_path):
    """A row's keys are `health._row`'s, `counts` has exactly the engine's statuses, the report's own keys are `report`'s, and `needs_you` is the sum of the four counts."""
    from datetime import datetime

    from trading_agent import health
    from trading_agent.timezones import IST
    saved = _saved()
    row_keys = set(health._row("x", "X", [], now=datetime(2026, 12, 15, 11, 0, tzinfo=IST)))
    report_keys = {"at", "sources", "counts", "needs_you", "groww", "halt", "note", "calendar"}
    for key, state in _engine_states(saved).items():
        assert set(state) == set(READS), key
        h = state["health"]
        assert set(h) == report_keys, key
        assert set(h["counts"]) == set(health.STATUS_ORDER), key
        assert all(set(r) == row_keys for r in h["sources"]), key
        assert sum(h["counts"].values()) == len(h["sources"]), key
        for status in health.STATUS_ORDER:
            assert h["counts"][status] == sum(1 for r in h["sources"] if r["status"] == status), (key, status)
        assert h["needs_you"] == sum(h["counts"][s] for s in health.NEEDS_YOU), key
        assert [r["status"] for r in h["sources"]] == sorted((r["status"] for r in h["sources"]), key=health.STATUS_ORDER.__getitem__), key   # the engine's own order
        assert {"status", "status_text", "text", "last_seen", "age", "age_s", "needs_you"} == set(state["freshness"]["watch_status"]), key
        assert set(h["calendar"]) == set(state["freshness"]["calendar"]) == {"known", "text"} and h["calendar"] == state["freshness"]["calendar"], key
        assert {"enabled", "running", "canary", "line", "last", "counts", "unreadable"} == set(state["integration"]), key
        assert state["approvals"]["on"] is True and set(state["state"]) == {"now", "halt", "day_brake", "live_orders", "settings"}, key
        assert set(h["groww"]) == {"configured", "logins", "note", "token", "cooldown", "unreadable", "this_process"}, key
        assert set(h["groww"]["logins"]) == {"since", "sent", "ok", "refused", "errors", "limit", "warn_at", "red_at", "stop_at", "level", "unreadable", "skipped_lines", "resets_at", "last"}, key


def test_every_variant_says_it_is_hand_made_and_nothing_else_does():
    saved = _saved()
    assert {k for k, v in saved.items() if "__variant" in v} == VARIANTS
    assert all(isinstance(saved[k]["__variant"], str) and saved[k]["__variant"].startswith("hand-made") for k in VARIANTS)
    h = saved["unknown_status"]["health"]
    assert any(r["status"] == "quarantined" for r in h["sources"]) and "quarantined" in h["counts"]
    assert "needs_you" not in saved["fields_missing"]["health"] and "watch_status" not in saved["fields_missing"]["freshness"]
    assert all("__error" in saved["failed_reads"][k] for k in READS)


def test_each_state_holds_what_its_name_says():
    s = _saved()

    def row(key, rid):
        return next(r for r in s[key]["health"]["sources"] if r["id"] == rid)

    def counts(key):
        return s[key]["health"]["counts"]
    assert s["healthy"]["health"]["needs_you"] == 0 and counts("healthy")["ok"] == 17 and s["healthy"]["health"]["halt"] is None
    assert [r["id"] for r in s["late"]["health"]["sources"] if r["status"] == "late"] == ["deals", "news"] and s["late"]["health"]["needs_you"] == 2
    assert row("failing", "bse")["status"] == "failing" and "BSE did not answer" in row("failing", "bse")["error"]
    assert all(row("failing", i)["backoff"].startswith("NSE refused or did not answer several requests; paused until 11:12 IST") for i in ("deals", "announcements", "bands"))
    # the watch service
    assert row("unknown", "watch")["status"] == "unknown" and s["unknown"]["freshness"]["watch_status"]["status"] == "unknown" and s["unknown"]["freshness"]["watch_status"]["needs_you"] is True
    assert row("unreadable", "watch")["status"] == "unreadable" and s["unreadable"]["freshness"]["watch_status"]["status"] == "unreadable"
    assert s["closed_seen"]["freshness"]["watch_status"]["text"] == "Market closed. Last seen 19:58 IST (2 min ago)." and s["closed_seen"]["freshness"]["watch_status"]["needs_you"] is False
    assert s["closed_seen"]["freshness"]["market_open"] is False and row("closed_seen", "watch")["status"] == "ok"
    dead = s["closed_dead"]["freshness"]["watch_status"]
    assert dead["status"] == "late" and dead["text"].startswith("No heartbeat since 14:00 IST (6 h ago).") and dead["last_seen"] == "2026-12-15T14:00:00+05:30" and dead["needs_you"] is True
    # sources never run, and the run record damaged
    assert row("never_run", "bse_ann")["status"] == "unknown" and row("never_run", "bse_ann")["delay"].startswith("BSE announcements have not run on this machine yet")
    assert counts("runs_unreadable")["unreadable"] == 10 and all(r["error"] == "source_runs.json could not be read" for r in s["runs_unreadable"]["health"]["sources"] if r["status"] == "unreadable" and r["id"] != "clearing" and r["id"] != "corp_actions")
    # the pre-market check
    assert s["canary_skipped"]["integration"]["counts"] == {"passed": 7, "failed": 0, "skipped": 5} and row("canary_skipped", "canary")["detail"] == "7 passed, 5 skipped"
    assert s["canary_skipped"]["integration"]["line"]["text"] == "Integration: ok 08:35 · 7 passed, 5 skipped"
    nc = s["canary_nothing_checked"]
    assert nc["integration"]["counts"] == {"passed": 0, "failed": 0, "skipped": 12} and nc["integration"]["line"]["level"] == "bad" and nc["integration"]["line"]["ok"] is False
    assert nc["integration"]["line"]["text"] == "Integration: nothing checked 08:35 · 0 passed, 12 skipped"
    assert row("canary_nothing_checked", "canary")["status"] == "failing" and row("canary_nothing_checked", "canary")["error"] == "nothing was checked, so it has not passed"
    assert s["canary_failed"]["integration"]["counts"] == {"passed": 10, "failed": 1, "skipped": 1} and s["canary_failed"]["integration"]["canary"] == "pre-market check failed: Yahoo prices"
    assert row("canary_failed", "canary")["status"] == "failing" and row("canary_failed", "canary")["backoff"] == "new buys paused until a check passes"
    assert s["canary_unreadable"]["integration"]["unreadable"] is True and s["canary_unreadable"]["integration"]["last"] is None and s["canary_unreadable"]["integration"]["counts"] is None
    assert s["canary_unreadable"]["integration"]["line"]["text"] == "Integration: result file unreadable" and row("canary_unreadable", "canary")["status"] == "unreadable"
    assert s["damaged_flag"]["integration"]["canary"].startswith("the pre-market failure record could not be read; buys are held until") and row("damaged_flag", "canary")["status"] == "unreadable"
    assert s["damaged_flag"]["integration"]["unreadable"] is False and s["damaged_flag"]["integration"]["counts"] == {"passed": 11, "failed": 0, "skipped": 1}
    assert s["healthy"]["integration"]["counts"] == {"passed": 11, "failed": 0, "skipped": 1}
    # a failure record that could not be removed: the pre-market row reads ok and the engine's number does not count the held buys; the integration read does say so
    assert s["flag_left"]["health"]["needs_you"] == 0 and row("flag_left", "canary")["status"] == "ok" and row("flag_left", "canary")["backoff"] == "new buys paused until a check passes"
    assert s["flag_left"]["integration"]["canary"] == "pre-market check failed: NSE deals" and s["flag_left"]["integration"]["counts"] == {"passed": 11, "failed": 0, "skipped": 1}
    # the holiday list: every state but one has it saved and read; the one without says weekdays only, in the engine's words
    assert all(v["freshness"]["calendar"] == {"known": True, "text": "the saved NSE holiday list was read."} for k, v in s.items() if k not in VARIANTS | {"calendar_missing"})
    assert s["calendar_missing"]["freshness"]["calendar"] == s["calendar_missing"]["health"]["calendar"] == {"known": False, "text": "weekdays only: the saved NSE holiday list is missing or could not be read."}
    assert s["calendar_missing"]["freshness"]["market_open"] is True and s["calendar_missing"]["health"]["needs_you"] == 0
    # stopped, the day brake, the money files
    halt = s["halted"]["health"]["halt"]
    assert halt["text"].startswith("HALT is set since 15 Dec 10:35 IST (kill switch, by dashboard).") and s["halted"]["state"]["halt"] == halt
    assert s["halted"]["health"]["needs_you"] == 0, "a stop is not counted by the engine's needs_you: the page shows it as its own banner"
    note = s["halted"]["approvals"]["budget"]["raise_cancelled_note"]
    assert note == "A waiting raise to ₹90,000 was cancelled at 15 Dec 11:00 IST because trading was stopped. Ask again after release." and s["halted"]["approvals"]["budget"]["pending_raise"] is None
    assert s["day_brake"]["state"]["live_orders"] is True and s["day_brake"]["state"]["day_brake"]["fall_pct"] == 3.8 and "unknown" not in s["day_brake"]["state"]["day_brake"]
    assert s["day_brake_unknown"]["state"]["day_brake"]["unknown"] is True and s["day_brake_unknown"]["state"]["day_brake"]["covered_pct"] == 31.0
    assert s["healthy"]["state"]["day_brake"] is None and s["healthy"]["state"]["live_orders"] is False
    dm = s["damaged_money"]["approvals"]
    assert dm["buys_off"].startswith("The budget file could not be read; buys are off until it is repaired: ") and dm["budget"]["unreadable"] == dm["buys_off"] and "approvals_error" not in dm
    # the Groww logins
    lg = {k: s[k]["health"]["groww"] for k in ("logins_amber", "logins_red", "logins_stopped", "logins_unreadable", "logins_skipped_lines", "logins_this_process", "cooldown", "token_times", "token_expired", "healthy")}
    assert [lg[k]["logins"]["level"] for k in ("logins_amber", "logins_red", "logins_stopped")] == ["amber", "red", "stopped"]
    assert [lg[k]["logins"]["sent"] for k in ("logins_amber", "logins_red", "logins_stopped")] == [110, 141, 146]
    assert lg["logins_unreadable"]["logins"]["unreadable"] is True and lg["logins_unreadable"]["unreadable"] == ["groww_logins.jsonl"] and row("logins_unreadable", "groww")["status"] == "unreadable"
    assert lg["logins_skipped_lines"]["logins"]["skipped_lines"] == 2 and lg["logins_skipped_lines"]["logins"]["sent"] == 12
    assert lg["logins_this_process"]["this_process"]["uncounted"] is True and "sends no more Groww login requests until it is restarted" in lg["logins_this_process"]["this_process"]["note"]
    assert lg["logins_amber"]["this_process"]["uncounted"] is False and lg["logins_amber"]["this_process"]["note"] is None
    assert lg["cooldown"]["cooldown"]["status"] == 429 and row("cooldown", "groww")["backoff"] == "token requests paused until 11:40 IST" and row("logins_stopped", "groww")["status"] == "failing"
    assert lg["token_times"]["token"] == {"created_at": "2026-12-15T06:00:00+05:30", "expires_at": "2026-12-16T06:00:00+05:30", "age": "5 h ago", "valid": True}
    assert lg["token_expired"]["token"]["valid"] is False and lg["token_times"]["logins"]["sent"] == 0 and lg["healthy"]["token"] is None and lg["healthy"]["configured"] is False
    # nothing recorded: the engine does not say "ok" for what it did not see
    n = s["nothing_recorded"]["health"]
    assert n["counts"]["ok"] == 1 and [r["id"] for r in n["sources"] if r["status"] == "ok"] == ["nse_fill"] and n["needs_you"] == 16
    assert s["nothing_recorded"]["integration"]["last"] is None and s["nothing_recorded"]["integration"]["line"]["text"] == "Integration: not run yet"
    # hostile: markup in the engine's own texts
    hs = json.dumps(s["hostile"])
    assert hs.count("<img src=x onerror=alert(1)>") >= 7 and "<img src=x onerror=alert(1)>" in s["hostile"]["health"]["halt"]["text"]


def test_the_health_fixture_holds_no_machine_path_and_no_key():
    text = FIXTURE.read_text(encoding="utf-8")
    assert not re.search(r"/tmp/|/home/|/root/|/var/|/Users/|[A-Za-z]:\\\\|pytest-of|tmp[a-z0-9_]{6,}", text), "a temp or machine path got into the fixture"
    assert "repaired: state/live_budget.json" in text, "the engine's own text, with the temp folder written as state"
    assert "sample-not-a-token" not in text and "sample-api-key" not in text and "sample-api-secret" not in text, "a saved token or key is never echoed by the engine"
    assert not re.search(r"\S+@\S+\.\S+", text) and not re.search(r"https?://", text)
    for m in re.finditer(r"SAMPLE-[A-Z0-9]+|Sample [A-Z][a-z]+( [A-Z][a-z]+)?", text):
        pass   # (invented names only; the shared names test in tests/test_next_pages.py walks every fixture)


def test_a_swallowed_trip_wire_is_still_found_after_the_build():
    """An `except Exception` in the engine can swallow the AssertionError a trip-wire raises, but the hit is recorded first and `build()` ends by asserting the list is empty
    (the same under `python -m tests.next_health_answers`)."""
    from tests import next_health_answers as built
    built.TRIPS.clear()
    try:
        built.boom("a Groww client")()
    except Exception:   # noqa: BLE001 - what an engine's broad except does
        pass
    assert built.TRIPS == ["a Groww client"]
    with pytest.raises(AssertionError, match="a Groww client"):
        built.assert_no_trips()
    built.TRIPS.clear()
    built.assert_no_trips()
    src = (HERE / "next_health_answers.py").read_text(encoding="utf-8")
    assert "assert_no_trips()" in src.split("def build(", 1)[1], "build() ends with the assertion"
    assert src.count("TRIPS.append") >= 3 and "def boom(" in src and 'raise AssertionError(f"the health fixture builder reached {name}")' in src
    assert "def boom(name" not in src.split("def guarded(", 1)[1], "the python -m guard uses the same recording trip-wire"


def test_a_trip_wire_that_fires_fails_the_build_and_is_never_an_answer():
    """`_read` turns an engine error into the page's failed-read shape, but an AssertionError (a trip-wire) is raised; the `python -m` build installs the same guards."""
    import pytest

    from tests import next_health_answers as built

    def trip():
        raise AssertionError("the health fixture builder reached something it must not")
    with pytest.raises(AssertionError):
        built._read(trip)
    assert built._read(lambda: 1 / 0)["__error"]["status"] == 500
    assert callable(built.guarded)


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_health_page_in_node_harness(tz):
    """The page itself (every fixture state, polling, hidden tab, leaving, failed reads, escaping, a seeded fuzz of page events) over the real service with a fetch double, in two zones."""
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_health_page_harness.js")], capture_output=True, text=True, encoding="utf-8", env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 35


def test_the_health_page_harness_needs_no_browser():
    assert "playwright" not in (HERE / "next_health_page_harness.js").read_text(encoding="utf-8").lower()
