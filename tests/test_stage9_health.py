"""Stage 9, Task 5 (D4): health says what it does not know.

The engine, not a page, says "unknown" and "unreadable": a missing watch heartbeat is unknown, an unreadable status file (heartbeat,
pre-market result, source runs, Groww login log, ...) is unreadable and never "not run yet" or "not seen" or empty, the watch service
stays visible after the close as "last seen" with its age, skipped pre-market steps are counted as skipped and never as passed, and
``needs_you`` is an engine figure. Fakes only: a temp state folder, a fixed clock, no network, no Groww, no orders.
"""
import json
import os
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest

from trading_agent import groww_logins, health, integration, safety
from trading_agent.timezones import IST

from .deep_json import MODES, nest, reads_as_damaged, setup_mode
from .test_ui import _get, server  # noqa: F401  (fixture)

MON_11 = datetime(2026, 10, 12, 11, 0, tzinfo=IST)       # a Monday, market open
MON_20 = datetime(2026, 10, 12, 20, 0, tzinfo=IST)       # the same day after the close
SAT_11 = datetime(2026, 10, 10, 11, 0, tzinfo=IST)
SUN_11 = datetime(2026, 10, 11, 11, 0, tzinfo=IST)
TUE_11 = datetime(2026, 10, 13, 11, 0, tzinfo=IST)       # a holiday in the tests that say so
UNKNOWN_SENTENCE = "No heartbeat from the watch service on this machine: it has not run here, or its file is gone."
GARBAGE = {"not utf-8": b"\xff\xfe", "invalid json": b"{", "wrong shape": b"[]", "empty": b"", "a number": b"5", "null": b"null"}


class Cal:
    def __init__(self, closed=()):
        self.closed = set(closed)

    def is_trading_day(self, d):
        return d.weekday() < 5 and d not in self.closed


@pytest.fixture
def s(settings):
    settings.data_source = "nse"
    settings.watch_source = "deals"
    settings.market = "in"
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    return settings


def by_id(rep):
    return {r["id"]: r for r in rep["sources"]}


def put(path: Path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data if isinstance(data, bytes) else json.dumps(data).encode("utf-8"))


def iso(dt):
    return dt.isoformat(timespec="seconds")


def beat(s, at, every=60, **extra):
    put(s.state_dir / safety.WATCH_FILE, {"at": iso(at), "every": every, **extra})


def watch(s, now, cal=None):
    return by_id(health.report(s, now, cal or Cal()))["watch"]


def check_totals(rep):
    """The invariants every report keeps: counts keyed exactly like STATUS_ORDER, summing to the rows, needs_you the four sum."""
    c = rep["counts"]
    assert set(c) == set(health.STATUS_ORDER)
    assert sum(c.values()) == len(rep["sources"])
    for k in c:
        assert c[k] == sum(1 for r in rep["sources"] if r["status"] == k), k
    assert rep["needs_you"] == c["failing"] + c["unreadable"] + c["unknown"] + c["late"]


# ---------- the loader ----------
def test_load_tells_a_missing_file_from_an_unreadable_one(tmp_path):
    assert health._load(tmp_path / "nope.json") == (None, None)
    assert health._load(tmp_path / "nope" / "deeper.json") == (None, None)
    f = tmp_path / "f.json"
    f.write_text("{}")
    assert health._load(f) == ({}, None)
    for name, raw in GARBAGE.items():
        f.write_bytes(raw)
        assert health._load(f) == (None, "unreadable"), name
    d = tmp_path / "a-folder.json"
    d.mkdir()
    assert health._load(d) == (None, "unreadable")
    (tmp_path / "plain").write_text("x")
    assert health._load(tmp_path / "plain" / "child.json") == (None, None)      # the parent is a file: nothing is there
    f.write_text("[" * 200000)                                                  # never closed: not JSON on any interpreter
    assert health._load(f) == (None, "unreadable")
    f.write_text('{"a": [1]}')
    assert health._load(f) == ({"a": [1]}, None)
    f.write_text('[1]')
    assert health._load(f, list) == ([1], None) and health._load(f) == (None, "unreadable")


@pytest.mark.parametrize("mode", MODES)
def test_a_deeply_nested_file_never_crashes_the_loader_and_is_judged_by_what_the_interpreter_can_parse(tmp_path, monkeypatch, mode):
    """Unparseable here (or forced to be) -> unreadable; parsed -> read like any other content. Wrong shape stays unreadable either way."""
    depth = setup_mode(mode, monkeypatch)
    f = tmp_path / "f.json"
    f.write_text(nest(depth))                                                   # a list: wrong shape for the default (dict) loader
    assert health._load(f) == (None, "unreadable")
    text = '{"a": %s}' % nest(depth)
    f.write_text(text)
    got = health._load(f)
    if reads_as_damaged(mode, text):
        assert got == (None, "unreadable")
    else:
        assert got[1] is None and isinstance(got[0], dict) and set(got[0]) == {"a"}
    assert health._load(f, list) == (None, "unreadable")                        # a dict is the wrong shape for a list loader


def test_a_dangling_link_is_unreadable_not_missing(tmp_path):
    link = tmp_path / "dangling.json"
    try:
        os.symlink(tmp_path / "gone.json", link)
    except (OSError, NotImplementedError):
        pytest.skip("no symlinks here")
    assert health._load(link) == (None, "unreadable")


# ---------- the row: precedence ----------
def test_row_precedence_off_then_unreadable_failing_unknown_late_ok():
    now = MON_11
    kw = dict(now=now, due=now, last_ok=None)       # late by default
    assert health._row("x", "X", [], configured=False, unreadable="f.json", failing=True, unknown="?", **kw)["status"] == "off"
    r = health._row("x", "X", [], unreadable="f.json", failing=True, unknown="?", **kw)
    assert r["status"] == "unreadable" and r["status_text"] == "file unreadable" and r["error"] == "f.json could not be read"
    assert r["delay"] is None
    assert health._row("x", "X", [], failing=True, unknown="?", **kw)["status"] == "failing"
    r = health._row("x", "X", [], unknown="Nothing known.", **kw)
    assert r["status"] == "unknown" and r["status_text"] == "unknown" and r["delay"] == "Nothing known."
    assert health._row("x", "X", [], **kw)["status"] == "late"
    assert health._row("x", "X", [], now=now)["status"] == "ok"
    assert health.STATUS_ORDER == {"failing": 0, "unreadable": 1, "unknown": 2, "late": 3, "ok": 4, "off": 5}
    assert set(health._row("x", "X", [], now=now)) == {"id", "name", "feeds", "status", "status_text", "last_success", "age", "rows",
                                                       "schedule", "delay", "backoff", "error", "detail"}


# ---------- the watch service ----------
@pytest.mark.parametrize("now", [MON_11, MON_20, SAT_11])
def test_a_missing_heartbeat_is_unknown_and_needs_you_at_any_hour(s, now):
    rep = health.report(s, now, Cal())
    w = by_id(rep)["watch"]
    assert w["status"] == "unknown" and w["status_text"] == "unknown" and w["delay"] == UNKNOWN_SENTENCE
    assert w["last_success"] is None and w["age"] is None
    # fix round 2 (L6a): BSE announcements are switched on in this fixture and have never run, so they are unknown too
    assert {r["id"] for r in rep["sources"] if r["status"] == "unknown"} == {"watch", "bse_ann"} and rep["counts"]["unknown"] == 2 and rep["needs_you"] >= 1
    check_totals(rep)


@pytest.mark.parametrize("kind", sorted(GARBAGE))
@pytest.mark.parametrize("now", [MON_11, MON_20])
def test_an_unreadable_heartbeat_is_unreadable_never_unknown_off_or_ok(s, kind, now):
    put(s.state_dir / safety.WATCH_FILE, GARBAGE[kind])
    rep = health.report(s, now, Cal())
    w = by_id(rep)["watch"]
    assert w["status"] == "unreadable" and w["error"] == "watch_alive.json could not be read" and w["delay"] is None
    assert rep["counts"]["unreadable"] == 1
    check_totals(rep)


def test_a_heartbeat_folder_and_a_heartbeat_without_a_usable_time_are_unreadable(s):
    path = s.state_dir / safety.WATCH_FILE
    path.mkdir()
    assert watch(s, MON_11)["status"] == "unreadable"
    path.rmdir()
    for body in ({}, {"at": "yesterday"}, {"at": 5}, {"at": None, "every": 60}, {"every": 60}):
        put(path, body)
        assert watch(s, MON_11)["status"] == "unreadable", body


def test_open_market_thresholds_are_exact(s):
    # every = 60 s: amber above 300 s, red above 900 s (safety.thresholds); a value exactly on a line is on the quiet side
    assert safety.thresholds(60) == (300, 900)
    for age, want in ((0, "ok"), (299, "ok"), (300, "ok"), (301, "late"), (900, "late"), (901, "failing")):
        beat(s, MON_11 - timedelta(seconds=age))
        w = watch(s, MON_11)
        assert w["status"] == want, age
        assert safety.freshness(s.state_dir, MON_11, holidays=Cal())["watch"]["level"] == {"ok": "ok", "late": "warn", "failing": "bad"}[want]
    beat(s, MON_11 - timedelta(seconds=600), every=600)       # a slow tick scales the lines (amber 1260 s)
    assert watch(s, MON_11)["status"] == "ok"


def test_the_open_and_close_of_the_market_move_the_row_between_its_two_rules(s):
    cal = Cal()
    beat(s, datetime(2026, 10, 12, 9, 0, tzinfo=IST))                    # a quarter of an hour old
    at_open = datetime(2026, 10, 12, 9, 15, 0, tzinfo=IST)               # the open: the open rule (amber above 300 s)
    assert watch(s, at_open, cal)["status"] == "late"
    before = datetime(2026, 10, 12, 9, 14, 59, tzinfo=IST)               # one second earlier: closed, the red line is 900 s
    w = watch(s, before, cal)
    assert w["status"] == "ok" and w["detail"].startswith("Market closed. Last seen 09:00 IST (")
    beat(s, datetime(2026, 10, 12, 15, 20, tzinfo=IST))
    close = datetime(2026, 10, 12, 15, 30, 0, tzinfo=IST)
    assert watch(s, close, cal)["status"] == "late"                      # 15:30:00 is still open: 600 s old is amber
    w = watch(s, close + timedelta(seconds=1), cal)                      # one second later: closed, 601 s is fine
    assert w["status"] == "ok" and "Market closed" in w["detail"]


def test_after_the_close_the_watch_is_shown_as_last_seen_with_its_age(s):
    beat(s, MON_20 - timedelta(minutes=2))
    rep = health.report(s, MON_20, Cal())
    w = by_id(rep)["watch"]
    assert w["status"] == "ok" and w["detail"] == "Market closed. Last seen 19:58 IST (2 min ago)."
    assert w["last_success"] == iso(MON_20 - timedelta(minutes=2)) and w["age"] == "2 min ago"
    assert safety.freshness(s.state_dir, MON_20, holidays=Cal())["watch"]["level"] == "idle"       # the old strip's level is unchanged
    beat(s, MON_20 - timedelta(hours=6))
    w = watch(s, MON_20)
    assert w["status"] == "late" and w["delay"] == ("No heartbeat since 14:00 IST (6 h ago). "
                                                      "The watch service also runs outside market hours (emails, evening data).")
    assert safety.freshness(s.state_dir, MON_20, holidays=Cal())["watch"]["level"] == "idle"


def test_the_closed_market_line_is_exact_at_the_red_threshold(s):
    for age, want in ((899, "ok"), (900, "ok"), (901, "late")):
        beat(s, MON_20 - timedelta(seconds=age))
        assert watch(s, MON_20)["status"] == want, age
    beat(s, MON_20 - timedelta(seconds=2000), every=600)       # red line 2520 s for a 600 s tick
    assert watch(s, MON_20)["status"] == "ok"
    beat(s, MON_20 - timedelta(seconds=2521), every=600)
    assert watch(s, MON_20)["status"] == "late"


def test_a_weekend_and_a_holiday_use_the_closed_rule_and_name_the_day_of_an_old_heartbeat(s):
    beat(s, SAT_11 - timedelta(minutes=3))
    assert watch(s, SAT_11)["status"] == "ok" and "Market closed" in watch(s, SAT_11)["detail"]
    beat(s, datetime(2026, 10, 9, 20, 0, tzinfo=IST))                            # Friday evening, seen on Sunday
    w = watch(s, SUN_11)
    assert w["status"] == "late" and w["delay"].startswith("No heartbeat since 9 Oct 20:00 IST (")
    beat(s, TUE_11 - timedelta(minutes=1))
    cal = Cal({date(2026, 10, 13)})
    w = watch(s, TUE_11, cal)                                                    # a weekday holiday: closed, not red
    assert w["status"] == "ok" and "Market closed" in w["detail"]
    beat(s, TUE_11 - timedelta(hours=2))
    assert watch(s, TUE_11, Cal())["status"] == "failing"                         # the same heartbeat on an open day is red


def test_a_heartbeat_dated_in_the_future_is_unknown_past_two_minutes(s):
    beat(s, MON_11 + timedelta(seconds=120))
    assert watch(s, MON_11)["status"] == "ok"                                     # a clock a little ahead is not a fault
    for now in (MON_11, MON_20):
        beat(s, now + timedelta(seconds=121))
        w = watch(s, now)
        assert w["status"] == "unknown" and w["last_success"] is None and w["age"] is None
        assert "dated" in w["delay"] and "later than this machine's clock" in w["delay"] and "cannot be told" in w["delay"]
    beat(s, MON_20 + timedelta(days=3))
    assert watch(s, MON_20)["status"] == "unknown"


def test_a_watch_error_is_still_redacted_and_the_open_rule_keeps_it(s):
    for age, want in ((10, "ok"), (1000, "failing")):
        beat(s, MON_11 - timedelta(seconds=age), last_error="boom token=abc123 https://x.invalid/hook?k=9")
        w = watch(s, MON_11)
        assert w["status"] == want and "boom" in w["error"] and "abc123" not in w["error"] and "k=9" not in w["error"]


def test_watch_status_is_the_engines_own_sentence_for_the_header(s):
    rep_unknown = health.watch_status(s, MON_11, Cal())
    assert rep_unknown == {"status": "unknown", "status_text": "unknown", "text": UNKNOWN_SENTENCE, "last_seen": None, "age": None,
                           "age_s": None, "needs_you": True}
    beat(s, MON_20 - timedelta(minutes=2))
    w = health.watch_status(s, MON_20, Cal())
    assert w["status"] == "ok" and w["text"] == "Market closed. Last seen 19:58 IST (2 min ago)." and w["needs_you"] is False
    assert w["last_seen"] == iso(MON_20 - timedelta(minutes=2)) and w["age"] == "2 min ago" and w["age_s"] == 120
    beat(s, MON_11 - timedelta(seconds=1000))
    w = health.watch_status(s, MON_11, Cal())
    assert w["status"] == "failing" and w["needs_you"] is True and "16 min" in w["text"] and w["text"].startswith("No heartbeat since 10:43 IST")
    put(s.state_dir / safety.WATCH_FILE, b"\xff")
    w = health.watch_status(s, MON_11, Cal())
    assert w["status"] == "unreadable" and w["needs_you"] is True and w["text"] == "watch_alive.json could not be read." and w["last_seen"] is None
    # the row and the header say the same thing
    assert by_id(health.report(s, MON_11, Cal()))["watch"]["status"] == w["status"]


# ---------- the pre-market check ("canary") ----------
def result(at, steps, ok=True):
    return {"at": iso(at), "last_trading_day": "2026-10-09", "ok": ok, "steps": steps}


def step(name, ok=True, skipped=False):
    d = {"name": name, "ok": ok, "ms": 1, "detail": "d"}
    if skipped:
        d["skipped"] = True
    return d


def canary(s, now):
    return by_id(health.report(s, now, Cal()))["canary"]


def test_canary_not_run_yet_is_only_for_a_file_that_does_not_exist(s):
    c = canary(s, MON_11)
    assert c["status"] == "late" and c["detail"] == "not run yet"


@pytest.mark.parametrize("kind", sorted(GARBAGE))
def test_canary_result_garbage_is_unreadable_not_not_run_yet(s, kind):
    put(s.state_dir / integration.RESULT_FILE, GARBAGE[kind])
    c = canary(s, MON_11)
    assert c["status"] == "unreadable" and c["error"] == "integration_check.json could not be read" and c["detail"] != "not run yet"
    check_totals(health.report(s, MON_11, Cal()))


def test_canary_result_that_is_a_folder_or_has_the_wrong_steps_is_unreadable(s):
    path = s.state_dir / integration.RESULT_FILE
    path.mkdir()
    assert canary(s, MON_11)["status"] == "unreadable"
    path.rmdir()
    for body in ({"at": "x"}, {"steps": "no"}, {"steps": [1, 2]}, {"steps": [{"name": "a"}, "b"]}):
        put(path, body)
        assert canary(s, MON_11)["status"] == "unreadable", body


def test_canary_flag_that_cannot_be_read_is_unreadable_too(s):
    put(s.state_dir / integration.RESULT_FILE, result(MON_11 - timedelta(hours=2), [step("a")]))
    put(s.state_dir / integration.FLAG_FILE, b"{")
    c = canary(s, MON_11)
    assert c["status"] == "unreadable" and c["error"] == "canary_failed.json could not be read"


def test_canary_counts_passed_failed_and_skipped_separately(s):
    at = datetime(2026, 10, 12, 8, 35, tzinfo=IST)
    put(s.state_dir / integration.RESULT_FILE, result(at, [step("a"), step("b")] + [step(f"s{i}", skipped=True) for i in range(5)]))
    c = canary(s, MON_11)
    assert c["status"] == "ok" and c["detail"] == "2 passed, 5 skipped" and c["rows"] == 2
    assert integration.status_line(s.state_dir, MON_11, Cal())["text"] == "Integration: ok 08:35 · 2 passed, 5 skipped"
    put(s.state_dir / integration.RESULT_FILE, result(at, [step(f"s{i}", skipped=True) for i in range(5)]))
    c = canary(s, MON_11)
    assert c["detail"] == "0 passed, 5 skipped" and "5/5" not in c["detail"]
    assert c["status"] != "ok" and c["error"] == "nothing was checked, so it has not passed"      # (owner, 2026-12-20: nothing checked is not a pass)
    assert integration.status_line(s.state_dir, MON_11, Cal())["text"] == "Integration: nothing checked 08:35 · 0 passed, 5 skipped"
    put(s.state_dir / integration.RESULT_FILE, result(at, [step("a"), step("b", ok=False)] + [step(f"s{i}", skipped=True) for i in range(5)], ok=False))
    c = canary(s, MON_11)
    assert c["status"] == "failing" and c["detail"] == "1 failed, 1 passed, 5 skipped" and c["error"] == "failed: b"
    assert integration.status_line(s.state_dir, MON_11, Cal())["text"] == "Integration: failed 08:35 · 1 failed, 1 passed, 5 skipped"
    put(s.state_dir / integration.RESULT_FILE, result(at, [step(f"p{i}") for i in range(6)]))
    assert integration.status_line(s.state_dir, MON_11, Cal())["text"] == "Integration: ok 08:35 · 6 passed"
    assert canary(s, MON_11)["detail"] == "6 passed"


def test_step_counts_and_the_runs_own_ok_is_not_changed(s):
    r = result(MON_11, [step("a"), step("b", ok=False), step("c", skipped=True), {"name": "d", "ok": False, "ms": 1, "detail": "d", "skipped": True}], ok=False)
    assert integration.step_counts(r) == {"passed": 1, "failed": 1, "skipped": 2}
    assert integration.step_counts(result(MON_11, [])) == {"passed": 0, "failed": 0, "skipped": 0}
    assert integration.counts(r) == (1, 2)                                       # the old pair stays for its callers
    # a run with skipped steps and no failure still has ok True (it clears the buy block); this task does not change that
    only_skipped = result(MON_11, [step("c", skipped=True)])
    assert only_skipped["ok"] is True
    assert integration.format_result(only_skipped).splitlines()[-1] == "OK: 0 passed, 1 skipped"
    assert integration.format_result(r).splitlines()[-1] == "FAILED: 1 failed, 1 passed, 2 skipped"
    assert integration.format_result(result(MON_11, [step("a"), step("b")])).splitlines()[-1] == "OK: 2 passed"


def test_the_morning_line_uses_the_same_words_and_reports_an_unreadable_result(s):
    mon = datetime(2026, 10, 12, 8, 36, tzinfo=IST)
    assert integration.premarket_line(s, mon) is None
    put(s.state_dir / integration.RESULT_FILE, result(mon, [step("a"), step("b")] + [step(f"s{i}", skipped=True) for i in range(5)]))
    assert integration.premarket_line(s, mon) == "Pre-market check: ok: 2 passed, 5 skipped"
    put(s.state_dir / integration.RESULT_FILE, result(mon, [step(f"p{i}") for i in range(9)]))
    assert integration.premarket_line(s, mon) == "Pre-market check: ok: 9 passed"
    put(s.state_dir / integration.RESULT_FILE, result(mon, [step("NSE deals", ok=False)], ok=False))
    assert integration.premarket_line(s, mon) == "Pre-market check: FAILED: NSE deals. New buys are paused."
    put(s.state_dir / integration.RESULT_FILE, b"\xff")
    assert integration.premarket_line(s, mon) == "Pre-market check: result file unreadable, so the check's result is not known."


def test_status_line_for_a_result_that_cannot_be_read(s):
    for kind, raw in GARBAGE.items():
        put(s.state_dir / integration.RESULT_FILE, raw)
        line = integration.status_line(s.state_dir, MON_11, Cal())
        assert line["level"] == "bad" and line["text"] == "Integration: result file unreadable" and line["ok"] is None and line["at"] is None, kind
        assert set(line) == {"level", "text", "title", "at", "ok"}
    put(s.state_dir / integration.RESULT_FILE, {"at": "not a time", "steps": [], "ok": True})
    assert integration.status_line(s.state_dir, MON_11, Cal())["text"] == "Integration: result file unreadable"
    (s.state_dir / integration.RESULT_FILE).unlink()
    assert integration.status_line(s.state_dir, MON_11, Cal())["text"] == "Integration: not run yet"


def test_load_result_keeps_its_answer_and_the_state_loader_says_why(s):
    assert integration.load_result_state(s.state_dir) == (None, None) and integration.load_result(s.state_dir) is None
    put(s.state_dir / integration.RESULT_FILE, b"{")
    assert integration.load_result_state(s.state_dir) == (None, "unreadable") and integration.load_result(s.state_dir) is None
    r = result(MON_11, [step("a")])
    put(s.state_dir / integration.RESULT_FILE, r)
    assert integration.load_result_state(s.state_dir) == (r, None) and integration.load_result(s.state_dir) == r


def test_an_unreadable_result_still_blocks_buys_like_a_missing_one(s):
    s.groww_live_orders = True
    s.integration_check = True
    put(s.state_dir / integration.RESULT_FILE, b"\xff")
    assert integration.buy_block(s, datetime(2026, 10, 12, 10, 0, tzinfo=IST)) == "pre-market check has not passed today"


# ---------- every other state file ----------
def _telegram_on(s):
    s.telegram_commands, s.telegram_bot_token, s.telegram_chat_id = True, "123456:AAAA", "42"


def _groww_on(s):
    import dataclasses
    return dataclasses.replace(s, groww_api_key="K", groww_api_secret="S")


STATE_FILES = [   # (path under the state folder, row id, what to do first)
    ("price_bands.json", "bands", None), ("price_bands_tries.json", "bands", None),
    ("indian_filters.json", "filters", None), ("corporate_actions.json", "corp_actions", None),
    ("cache/nse_clearing_holidays.json", "clearing", None), ("flows.json", "flows", None), ("breadth.json", "breadth", None),
    ("telegram_commands.json", "telegram_commands", _telegram_on), ("groww_holdings.json", "groww", _groww_on),
    ("groww_token.json", "groww", _groww_on), ("groww_token.block", "groww", _groww_on),
    ("source_runs.json", "deals", None),
]


@pytest.mark.parametrize("kind", sorted(GARBAGE))
@pytest.mark.parametrize("rel,sid,prep", STATE_FILES, ids=[f[0] for f in STATE_FILES])
def test_each_state_file_that_cannot_be_read_makes_its_row_unreadable(s, rel, sid, prep, kind):
    if prep:
        s = prep(s) or s
    put(s.state_dir / rel, GARBAGE[kind] + b"")
    rep = health.report(s, MON_11, Cal())
    r = by_id(rep)[sid]
    assert r["status"] == "unreadable", (rel, kind)
    assert r["error"] == f"{Path(rel).name} could not be read"
    check_totals(rep)


@pytest.mark.parametrize("rel,sid,prep", STATE_FILES, ids=[f[0] for f in STATE_FILES])
def test_a_state_folder_in_place_of_a_file_is_unreadable(s, rel, sid, prep):
    if prep:
        s = prep(s) or s
    (s.state_dir / rel).mkdir(parents=True)
    assert by_id(health.report(s, MON_11, Cal()))[sid]["status"] == "unreadable"


@pytest.mark.parametrize("rel,sid,prep", STATE_FILES, ids=[f[0] for f in STATE_FILES])
def test_a_missing_state_file_is_never_unreadable(s, rel, sid, prep):
    if prep:
        s = prep(s) or s
    rep = health.report(s, MON_11, Cal())
    assert by_id(rep)[sid]["status"] != "unreadable"
    assert rep["counts"]["unreadable"] == 0


def test_a_state_file_nobody_uses_is_not_unreadable_when_the_row_is_not_configured(s):
    s.market = "us"
    put(s.state_dir / "corporate_actions.json", b"\xff")
    put(s.state_dir / "cache" / "nse_clearing_holidays.json", b"\xff")
    put(s.state_dir / "indian_filters.json", b"\xff")
    r = by_id(health.report(s, MON_11, Cal()))
    for sid in ("corp_actions", "clearing", "filters"):
        assert r[sid]["status"] == "off", sid
    put(s.state_dir / "groww_holdings.json", b"\xff")                 # no Groww keys: not configured
    assert by_id(health.report(s, MON_11, Cal()))["groww"]["status"] == "off"


def test_an_unreadable_runs_file_makes_every_row_that_reads_it_unreadable_and_a_good_one_heals_it(s):
    put(s.state_dir / health.RUNS_FILE, b"\xff\xfe")
    rep = health.report(s, MON_11, Cal())
    r = by_id(rep)
    for sid in ("deals", "announcements", "news", "nse_fill", "clearing", "corp_actions"):
        assert r[sid]["status"] == "unreadable" and r[sid]["error"] == "source_runs.json could not be read", sid
    for sid in ("bse", "bse_ann", "insider", "insider_market", "big_money"):                       # not configured: still just off
        assert r[sid]["status"] in ("off", "unreadable"), sid
    check_totals(rep)
    assert r["yahoo"]["status"] != "unreadable" and r["watch"]["status"] != "unreadable"        # rows that never read the file
    assert health.read_runs_state(s.state_dir) == ({}, "unreadable")
    health.note_run(s.state_dir, "news", ok=True, rows=1, now=MON_11)                          # the next fetch writes a fresh record
    assert health.read_runs_state(s.state_dir)[1] is None and by_id(health.report(s, MON_11, Cal()))["deals"]["status"] != "unreadable"


def test_an_unreadable_file_never_shows_its_content(s):
    put(s.state_dir / "groww_token.json", b'{"token": "TOPSECRETTOKEN-0123456789abcdef0123456789", broken')
    put(s.state_dir / "price_bands.json", b"SECRET-CONTENT-OF-THE-FILE")
    s = _groww_on(s)
    rep = health.report(s, MON_11, Cal())
    text = json.dumps(rep) + json.dumps(health.watch_status(s, MON_11, Cal()))
    assert "TOPSECRET" not in text and "SECRET-CONTENT" not in text
    assert by_id(rep)["bands"]["status"] == "unreadable" and by_id(rep)["groww"]["status"] == "unreadable"
    assert set(rep["groww"]["unreadable"]) == {"groww_token.json"}


# ---------- the Groww login log ----------
def test_an_unreadable_login_log_is_reported_and_one_bad_line_is_counted(s, tmp_path):
    log = groww_logins.log_path(s.state_dir)
    groww_logins.record(log, MON_11 - timedelta(minutes=5), "laptop", "ok")
    with open(log, "a", encoding="utf-8") as f:
        f.write("this is not json\n\n")
    summ = groww_logins.summary(log, MON_11)
    assert summ["unreadable"] is False and summ["skipped_lines"] == 1 and summ["sent"] == 1
    log.write_bytes(b"\xff\xfe")                                                # cannot be decoded: unreadable
    assert groww_logins.summary(log, MON_11)["unreadable"] is True
    for raw, skipped in ((b"{", 1), (b"[]", 1), (b"5", 1), (b"null", 1), (b"", 0), (b"\n\n", 0)):   # text: only its lines are judged
        log.write_bytes(raw)
        summ = groww_logins.summary(log, MON_11)
        assert summ["unreadable"] is False and summ["skipped_lines"] == skipped and summ["sent"] == 0, raw
    log.unlink()
    log.mkdir()
    summ = groww_logins.summary(log, MON_11)
    assert summ["unreadable"] is True and summ["sent"] == 0
    log.rmdir()
    summ = groww_logins.summary(log, MON_11)
    assert summ["unreadable"] is False and summ["skipped_lines"] == 0
    assert {"since", "sent", "ok", "refused", "errors", "limit", "warn_at", "red_at", "stop_at", "level", "resets_at", "last"} <= set(summ)


def test_the_groww_row_is_unreadable_when_the_login_log_is(s):
    s = _groww_on(s)
    log = groww_logins.log_path(s.state_dir)
    log.write_bytes(b"\xff\xfe\xfd")
    rep = health.report(s, MON_11, Cal())
    g = by_id(rep)["groww"]
    assert g["status"] == "unreadable" and g["error"] == "groww_logins.jsonl could not be read"
    assert rep["groww"]["logins"]["unreadable"] is True and rep["groww"]["unreadable"] == ["groww_logins.jsonl"]
    log.write_text("")
    rep = health.report(s, MON_11, Cal())
    assert by_id(rep)["groww"]["status"] != "unreadable" and rep["groww"]["unreadable"] == []


def test_the_login_stop_count_is_not_changed_by_this_task(s):
    """groww_logins.read / hard_stop keep their answers: a log that cannot be decoded still stops the token code (it raises, so no
    request goes out); bad lines are skipped as before. The health page only reports what it finds."""
    log = groww_logins.log_path(s.state_dir)
    for _ in range(145):
        groww_logins.record(log, MON_11 - timedelta(minutes=1), "laptop", "ok")
    with open(log, "a", encoding="utf-8") as f:
        f.write("junk\n")
    assert groww_logins.hard_stop(log, MON_11) is True and groww_logins.sent_today(log, MON_11) == 145
    log.write_bytes(b"\xff\xfe")
    with pytest.raises(UnicodeDecodeError):
        groww_logins.hard_stop(log, MON_11)
    assert groww_logins.summary(log, MON_11)["unreadable"] is True                  # but the health report itself never raises
    health.report(_groww_on(s), MON_11, Cal())


def test_the_groww_note_says_only_the_saved_tokens_times_are_known(s):
    note = health.report(s, MON_11, Cal())["groww"]["note"]
    assert "Only the saved token's times are known here: this page never asks Groww whether the token still works." in note
    assert "150 a day is the Groww Trade API token limit" in note


# ---------- totals, whole-report cases ----------
def test_needs_you_is_the_sum_of_the_four_for_every_case(s):
    cal = Cal({date(2026, 10, 13)})
    for now in (MON_11, MON_20, SAT_11, SUN_11, TUE_11):
        check_totals(health.report(s, now, cal))
    beat(s, MON_11 - timedelta(seconds=1000))
    put(s.state_dir / "flows.json", b"{")
    health.note_run(s.state_dir, "news", ok=False, error="boom", now=MON_11)
    for now in (MON_11, MON_20, SAT_11, TUE_11):
        check_totals(health.report(s, now, cal))
    rep = health.report(s, MON_11, cal)
    order = [r["status"] for r in rep["sources"]]
    assert order == sorted(order, key=health.STATUS_ORDER.get)
    assert rep["counts"]["failing"] >= 2 and rep["counts"]["unreadable"] == 1 and rep["needs_you"] >= 3


def test_report_still_has_its_old_top_level_and_no_row_loses_a_key(s):
    rep = health.report(s, MON_11, Cal())
    assert set(rep) == {"at", "sources", "counts", "needs_you", "groww", "halt", "note"}
    assert all(set(r) == set(health._row("x", "X", [], now=MON_11)) for r in rep["sources"])
    assert {r["id"] for r in rep["sources"]} == {"deals", "bse", "insider", "insider_market", "big_money", "announcements", "bse_ann",
                                                  "yahoo", "nse_fill", "flows", "breadth", "bands", "filters", "corp_actions", "clearing",
                                                  "news", "groww", "canary", "watch", "telegram_commands"}


def test_the_new_texts_are_redacted_like_the_old_ones(s):
    put(s.state_dir / "price_bands.json", b"{")
    beat(s, MON_11 - timedelta(seconds=1000), last_error="Bearer abc.def token=XYZ mail me@x.com")
    rep = health.report(s, MON_11, Cal())
    out = json.dumps(rep) + json.dumps(health.watch_status(s, MON_11, Cal()))
    for leak in ("XYZ", "me@x.com", "Bearer abc"):
        assert leak not in out, leak


# ---------- over HTTP: /api/health, /api/freshness, /api/integration ----------
def test_the_three_endpoints_carry_the_new_fields(server):  # noqa: F811
    base, app = server
    sd = app.settings.state_dir
    sd.mkdir(parents=True, exist_ok=True)
    st, h = _get(base + "/api/health")
    assert st == 200 and "needs_you" in h and set(h["counts"]) == set(health.STATUS_ORDER)
    assert by_id(h)["watch"]["status"] == "unknown" and h["counts"]["unknown"] == 1
    st, f = _get(base + "/api/freshness")
    assert st == 200 and f["watch_status"]["status"] == "unknown" and f["watch_status"]["needs_you"] is True
    assert set(f["watch_status"]) == {"status", "status_text", "text", "last_seen", "age", "age_s", "needs_you"}
    assert set(f["watch"]) == set(safety.watch_info(sd, MON_11, True))                       # the old object is exactly as it was
    st, i = _get(base + "/api/integration")
    assert st == 200 and i["counts"] is None and i["unreadable"] is False and i["last"] is None
    assert i["line"]["text"] == "Integration: not run yet"
    put(sd / safety.WATCH_FILE, b"\xff")
    put(sd / integration.RESULT_FILE, b"\xff")
    h = _get(base + "/api/health")[1]
    assert by_id(h)["watch"]["status"] == "unreadable" and by_id(h)["canary"]["status"] == "unreadable"
    assert h["needs_you"] == h["counts"]["failing"] + h["counts"]["unreadable"] + h["counts"]["unknown"] + h["counts"]["late"]
    assert _get(base + "/api/freshness")[1]["watch_status"]["status"] == "unreadable"
    i = _get(base + "/api/integration")[1]
    assert i["unreadable"] is True and i["last"] is None and i["counts"] is None and i["line"]["text"] == "Integration: result file unreadable"
    at = datetime.now(IST).replace(microsecond=0)
    put(sd / integration.RESULT_FILE, result(at, [step("a"), step("b")] + [step(f"s{k}", skipped=True) for k in range(5)]))
    i = _get(base + "/api/integration")[1]
    assert i["counts"] == {"passed": 2, "failed": 0, "skipped": 5} and i["unreadable"] is False
    assert i["line"]["text"].endswith("· 2 passed, 5 skipped") and i["last"]["ok"] is True


def test_nothing_here_calls_the_network_or_logs_in_to_groww(s, monkeypatch):
    import socket

    def boom(*a, **k):
        raise AssertionError("a network call")
    monkeypatch.setattr(socket.socket, "connect", boom)
    monkeypatch.setattr(socket, "getaddrinfo", boom)
    put(s.state_dir / safety.WATCH_FILE, b"\xff")
    health.report(_groww_on(s), MON_11, Cal())
    health.watch_status(s, MON_11, Cal())
    integration.status_line(s.state_dir, MON_11, Cal())


# ---------- the other readers ----------
def test_the_phone_feed_passes_the_new_statuses_through_scrubbed_and_gains_no_setting(s):
    from trading_agent import app_views
    put(s.state_dir / safety.WATCH_FILE, b"\xff")
    put(s.state_dir / "flows.json", b"{")
    rep = health.report(s, MON_11, Cal())
    out = app_views._scrub_tree(rep)
    assert by_id(out)["watch"]["status"] == "unreadable" and by_id(out)["flows"]["status"] == "unreadable"
    assert out["needs_you"] == rep["needs_you"] and out["counts"] == rep["counts"]
    assert by_id(out)["watch"]["error"] == "watch_alive.json could not be read"


def test_the_morning_email_and_the_telegram_brief_carry_the_new_line_words(s):
    from trading_agent import digest_render, telegram_brief
    mon = datetime(2026, 10, 12, 8, 36, tzinfo=IST)
    put(s.state_dir / integration.RESULT_FILE, result(mon, [step("a"), step("b")] + [step(f"s{i}", skipped=True) for i in range(5)]))
    line = integration.premarket_line(s, mon)
    assert line == "Pre-market check: ok: 2 passed, 5 skipped"
    g = {"gauges": [], "warnings": [], "warning_texts": [], "skipped": 0, "note": "n", "premarket_line": line}
    assert line in json.dumps(digest_render._gauge_block(g))
    assert telegram_brief._premarket_line({"gauges": g}) is not None and "5 skipped" in telegram_brief._premarket_line({"gauges": g})
