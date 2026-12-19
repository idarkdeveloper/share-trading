"""Stage 9 fix round 2 (L1, L3): the health and freshness answers never crash on a hostile status file, and the watch chip never reaches
the network. A heartbeat whose time overflows when converted, or whose ``every`` is not a finite size, is read as an unreadable heartbeat
(never a crash, never "fine"); an unreadable or deeply nested ``nse_breaker.json`` is said to be unreadable on the NSE deals row and
does not crash /api/health or /api/freshness. Fakes only."""
import json
from datetime import datetime, timedelta, timezone

import pytest

from trading_agent import circuit, health, safety
from trading_agent.timezones import IST

from .deep_json import DEPTH, MODES, nest, reads_as_damaged, setup_mode
from .test_stage9_health import by_id, put, s  # noqa: F401  (fixture)
from .test_ui import _get, server  # noqa: F401  (fixture)

MON_11 = datetime(2026, 10, 12, 11, 0, tzinfo=IST)
DEEP = nest(DEPTH).encode()


class Cal:
    def is_trading_day(self, d):
        return d.weekday() < 5


def _heartbeat(sd, text):
    sd.mkdir(parents=True, exist_ok=True)
    (sd / safety.WATCH_FILE).write_bytes(text.encode())


HOSTILE_BEATS = {
    "overflowing time": '{"at": "0001-01-01T00:00:00+05:30", "every": 60}',
    "overflowing time, utc": '{"at": "0001-01-01T00:00:00+00:00"}',
    "latest time": '{"at": "9999-12-31T23:59:59-05:30"}',
    "infinite every": '{"at": "2026-10-12T10:59:00+05:30", "every": 1e400}',
    "negative infinite every": '{"at": "2026-10-12T10:59:00+05:30", "every": -1e400}',
    "huge every": '{"at": "2026-10-12T10:59:00+05:30", "every": 1e300}',
}


@pytest.mark.parametrize("name", sorted(HOSTILE_BEATS))
def test_a_hostile_heartbeat_never_crashes_the_watch_chip_the_old_object_or_the_health_page(s, name):
    _heartbeat(s.state_dir, HOSTILE_BEATS[name])
    w = safety.watch_info(s.state_dir, MON_11, True)                  # the old object
    assert w["level"] in ("unseen", "ok", "warn", "bad", "idle")
    st = health.watch_status(s, MON_11, Cal())                        # the chip
    assert st["status"] in health.STATUS_ORDER and isinstance(st["text"], str)
    rep = health.report(s, MON_11, Cal())                             # the page
    assert by_id(rep)["watch"]["status"] in health.STATUS_ORDER
    f = safety.freshness(s.state_dir, MON_11)
    assert "watch" in f


@pytest.mark.parametrize("name", ["overflowing time", "infinite every"])
def test_such_a_heartbeat_reads_as_unreadable_and_needs_you(s, name):
    """A time that overflows when converted (the crash the reviewer found) and an interval that is not a finite size."""
    _heartbeat(s.state_dir, HOSTILE_BEATS[name])
    st = health.watch_status(s, MON_11, Cal())
    assert st["status"] == "unreadable" and st["needs_you"] is True
    assert by_id(health.report(s, MON_11, Cal()))["watch"]["status"] == "unreadable"
    if name == "infinite every":
        assert safety.watch_info(s.state_dir, MON_11, True)["level"] == "unseen"


def test_the_endpoints_answer_200_for_a_hostile_heartbeat(server):
    base, app = server
    app.clock = lambda: MON_11.astimezone(timezone.utc)
    sd = app.settings.state_dir
    for text in HOSTILE_BEATS.values():
        _heartbeat(sd, text)
        assert _get(base + "/api/freshness")[0] == 200
        assert _get(base + "/api/health")[0] == 200


def test_an_ordinary_heartbeat_is_unchanged(s):
    put(s.state_dir / safety.WATCH_FILE, {"at": (MON_11 - timedelta(seconds=30)).isoformat(), "every": 60})
    assert health.watch_status(s, MON_11, Cal())["status"] == "ok"
    assert safety.watch_info(s.state_dir, MON_11, True)["level"] == "ok"


# ------------------------------------------------------------------------------------------------ the breaker file
BREAKERS = {"deeply nested": DEEP, "not json": b"{", "not utf-8": b"\xff\xfe", "a list": b"[]", "empty": b"",
            "written is text": b'{"degraded": true, "written": "abc"}', "written is huge": b'{"degraded": true, "written": 1e999}',
            "written is a list": b'{"degraded": true, "written": [1]}'}


@pytest.mark.parametrize("name", sorted(BREAKERS))
def test_an_unreadable_breaker_file_never_crashes_health_or_freshness(s, name):
    put(s.state_dir / "nse_breaker.json", BREAKERS[name])
    rep = health.report(s, MON_11, Cal())
    assert by_id(rep)["deals"]["status"] in health.STATUS_ORDER
    assert "nse_degraded" in safety.freshness(s.state_dir, MON_11)


@pytest.mark.parametrize("name", ["deeply nested", "not json", "not utf-8", "a list", "empty"])
def test_an_unreadable_breaker_file_is_said_to_be_unreadable_on_the_nse_deals_row(s, name):
    put(s.state_dir / "nse_breaker.json", BREAKERS[name])
    row = by_id(health.report(s, MON_11, Cal()))["deals"]
    assert row["status"] == "unreadable" and "nse_breaker.json" in row["error"]


@pytest.mark.parametrize("mode", MODES)
def test_a_deeply_nested_breaker_file_is_judged_by_what_the_interpreter_can_parse(s, monkeypatch, mode):
    """A deeply nested LIST is unreadable on every interpreter (wrong shape if parsed). A degraded breaker file with a deeply nested
    extra key is unreadable where the parser gives up, and judged like any degraded file (failing, paused) where it parses."""
    import time
    depth = setup_mode(mode, monkeypatch)
    put(s.state_dir / "nse_breaker.json", nest(depth).encode())
    row = by_id(health.report(s, MON_11, Cal()))["deals"]
    assert row["status"] == "unreadable" and "nse_breaker.json" in row["error"]
    assert "nse_degraded" in safety.freshness(s.state_dir, MON_11)
    now = time.time()
    text = ('{"name": "nse", "degraded": true, "since": 1, "retry_at": %s, "written": %s, "x": %s}' % (now + 600, now - 5, nest(depth)))
    put(s.state_dir / "nse_breaker.json", text.encode())
    row = by_id(health.report(s, MON_11, Cal()))["deals"]
    assert "nse_degraded" in safety.freshness(s.state_dir, MON_11)
    if reads_as_damaged(mode, text):
        assert row["status"] == "unreadable" and "nse_breaker.json" in row["error"]
    else:
        assert row["status"] == "failing" and "paused until" in row["backoff"]


def test_no_breaker_file_and_a_good_one_are_unchanged(s):
    assert by_id(health.report(s, MON_11, Cal()))["deals"]["status"] != "unreadable"
    import time
    put(s.state_dir / "nse_breaker.json", {"name": "nse", "degraded": True, "since": 1, "retry_at": time.time() + 600,
                                          "written": time.time() - 5})
    row = by_id(health.report(s, MON_11, Cal()))["deals"]
    assert row["status"] == "failing" and "paused until" in row["backoff"]


def test_read_degraded_only_changes_for_files_that_used_to_crash(tmp_path):
    """The only caller decisions it feeds are two displays (the freshness chip and the health row), never an order: still, a good
    degraded file, a stale one, a calm one and an unreadable one answer exactly as before."""
    f = tmp_path / "b.json"
    f.write_text(json.dumps({"degraded": True, "written": 1000.0}))
    assert circuit.read_degraded(f, now=1100.0) is not None
    assert circuit.read_degraded(f, now=1000.0 + circuit.STALE_AFTER_S + 1) is None
    f.write_text(json.dumps({"degraded": False, "written": 1000.0}))
    assert circuit.read_degraded(f, now=1100.0) is None
    assert circuit.read_degraded(tmp_path / "missing.json") is None
    f.write_bytes(DEEP)
    assert circuit.read_degraded(f) is None                                   # a list: None whether the parser gives up or not


@pytest.mark.parametrize("mode", MODES)
def test_read_degraded_with_a_deeply_nested_key_is_judged_by_what_the_interpreter_can_parse(tmp_path, monkeypatch, mode):
    text = '{"degraded": true, "written": 1000.0, "x": %s}' % nest(setup_mode(mode, monkeypatch))
    f = tmp_path / "b.json"
    f.write_text(text)
    got = circuit.read_degraded(f, now=1100.0)
    if reads_as_damaged(mode, text):
        assert got is None                                                    # unreadable: not degraded, and no crash
    else:
        assert got is not None and got["degraded"] is True                    # judged like any degraded file


# ------------------------------------------------------------------------------------------------ L3: no network from the chip
def test_the_watch_chip_uses_the_cached_calendar_so_a_calendar_that_would_fetch_is_never_asked(server):
    base, app = server

    class Fetching:
        """Its network method raises; only the on-disk peek is allowed."""
        def is_trading_day(self, d):
            raise AssertionError("the watch chip asked a calendar that can reach the network")

        def days(self):
            raise AssertionError("the watch chip fetched the holiday list")

        def peek_trading_day(self, d):
            return d.weekday() < 5

    app._holidays = Fetching()
    app.settings.market = "in"
    app.clock = lambda: MON_11.astimezone(timezone.utc)
    sd = app.settings.state_dir
    _heartbeat(sd, json.dumps({"at": (MON_11 - timedelta(seconds=30)).isoformat(), "every": 60}))
    ws = app.freshness()["watch_status"]
    assert ws["status"] == "ok"
    assert app.health()["sources"]            # the health page was already cached-only


# ------------------------------------------------------------------------------------------------ L6a: never "ok" without a run
def test_no_switched_on_source_shows_ok_when_it_has_never_run_except_the_one_that_has_nothing_to_do(s):
    """Every source switched on, an empty state folder, three different clocks: a row that has never been seen to run is unknown,
    late or failing, never ok. The one exception is the NSE daily file row (it only runs when Yahoo lacks a bar; "none needed is
    normal", said in its own detail)."""
    for k in ("bse_deals", "insider_trades", "big_money"):
        setattr(s, k, True)
    s.watch_source = "all"
    for now in (MON_11, MON_11.replace(day=10), MON_11.replace(hour=6)):
        rows = by_id(health.report(s, now, Cal()))
        oks = {k for k, r in rows.items() if r["status"] == "ok"}
        assert oks <= {"nse_fill"}, oks
    bse = by_id(health.report(s, MON_11, Cal()))["bse_ann"]
    assert bse["status"] == "unknown" and "not run" in bse["delay"]


def test_bse_announcements_are_off_or_ok_once_they_have_run(s):
    from trading_agent import health as h
    s.bse_deals = False
    assert by_id(h.report(s, MON_11, Cal()))["bse_ann"]["status"] == "off"
    s.bse_deals = True
    put(s.state_dir / h.RUNS_FILE, {"bse_ann": {"ok": True, "last_ok": (MON_11 - timedelta(minutes=2)).isoformat(), "rows": 3}})
    assert by_id(h.report(s, MON_11, Cal()))["bse_ann"]["status"] == "ok"
