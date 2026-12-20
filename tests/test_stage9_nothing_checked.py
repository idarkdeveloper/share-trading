"""Owner's call (2026-12-20): a pre-market run in which no step was really checked is not a pass. A result whose steps were all
skipped (or that has no steps at all) does not lift the buy block: with live orders on after 09:10 buys stay held exactly as with no
result today, such a run never clears a stored failure, and the morning line says nothing was checked instead of "ok". A run with at
least one real passed step and no failure passes as before. Paper and practice buys are, as before, only held by a stored failure.
Sells never ask. Fakes only."""
import json
from datetime import datetime

import pytest

from trading_agent import integration as ig
from trading_agent.digest_render import _premarket_is_a_problem
from trading_agent.timezones import IST

from .test_canary import Notifier, run  # noqa: F401  (helper of the canary tests)
from .test_canary import s  # noqa: F401
from .test_integration import FakeNSE

MON_0830 = datetime(2026, 12, 14, 8, 30, tzinfo=IST)
MON_0930 = datetime(2026, 12, 14, 9, 30, tzinfo=IST)
SKIP = {"name": "Claude", "ok": True, "ms": 0, "detail": "skipped (INTEGRATION_CLAUDE is off)", "skipped": True}
PASS = {"name": "NSE deals", "ok": True, "ms": 5, "detail": "parsed"}
NOTHING = {"all skipped": [SKIP, dict(SKIP, name="Telegram")], "no steps": [], "one skipped": [SKIP]}


def _result(steps, ok=True, at=MON_0830):
    return {"at": at.isoformat(timespec="seconds"), "last_trading_day": "2026-12-11", "steps": steps, "ok": ok}


def _put(s, steps, ok=True):
    s.state_dir.mkdir(parents=True, exist_ok=True)
    (s.state_dir / ig.RESULT_FILE).write_text(json.dumps(_result(steps, ok)), encoding="utf-8")


@pytest.mark.parametrize("name", sorted(NOTHING))
def test_with_live_orders_on_a_result_in_which_nothing_was_checked_holds_buys_like_no_result_today(s, name):
    s.groww_live_orders = True
    assert ig.buy_block(s, MON_0930) == "pre-market check has not passed today"      # no result at all
    _put(s, NOTHING[name])
    assert ig.buy_block(s, MON_0930) == "pre-market check has not passed today"
    _put(s, [PASS, SKIP])                                                              # one real pass is a pass
    assert ig.buy_block(s, MON_0930) is None


@pytest.mark.parametrize("name", sorted(NOTHING))
def test_paper_and_practice_buys_are_still_only_held_by_a_stored_failure(s, name):
    s.groww_live_orders = False
    _put(s, NOTHING[name])
    assert ig.buy_block(s, MON_0930) is None


@pytest.mark.parametrize("name", sorted(NOTHING))
@pytest.mark.parametrize("live", [True, False])
def test_a_run_in_which_nothing_was_checked_never_clears_a_stored_failure(s, monkeypatch, name, live):
    s.groww_live_orders = live
    run(s, Notifier(), nse=FakeNSE(deals_error="NSE changed"))                         # a real failing run (the canary tests' day)
    assert ig.buy_block(s, MON_0930) == "pre-market check failed: NSE deals"
    monkeypatch.setattr(ig, "run_check", lambda settings, **kw: _result(NOTHING[name]))
    n = Notifier()
    got = ig.run_and_record(s, notifier=n, now=MON_0830)
    assert got["ok"] is True and n.sent == []                                          # the result is stored as it came; no new alert
    assert ig.buy_block(s, MON_0930) == "pre-market check failed: NSE deals"           # the failure stands
    monkeypatch.undo()
    run(s, Notifier())                                                                 # a real passing run clears it
    assert not ig.flag_path(s.state_dir).exists()


def test_a_run_in_which_nothing_was_checked_sets_no_failure_of_its_own(s, monkeypatch):
    monkeypatch.setattr(ig, "run_check", lambda settings, **kw: _result([SKIP]))
    ig.run_and_record(s, notifier=Notifier(), now=MON_0830)
    assert not ig.flag_path(s.state_dir).exists()
    s.groww_live_orders = False
    assert ig.buy_block(s, MON_0930) is None


@pytest.mark.parametrize("name", sorted(NOTHING))
def test_the_morning_line_says_nothing_was_checked_and_never_ok(s, name):
    _put(s, NOTHING[name])
    line = ig.premarket_line(s, MON_0930)
    assert line is not None and "ok" not in line.lower().split() and "ok:" not in line
    assert line.startswith("Pre-market check: nothing was checked today")
    assert "New buys are paused" not in line                                           # practice: nothing is held
    assert _premarket_is_a_problem(line)
    s.groww_live_orders = True
    live = ig.premarket_line(s, MON_0930)
    assert live.startswith("Pre-market check: nothing was checked today") and live.endswith("New buys are paused.")
    assert _premarket_is_a_problem(live)


def test_the_morning_line_puts_a_stored_failure_before_a_result_in_which_nothing_was_checked(s):
    ig.set_flag(s.state_dir, ["NSE deals"], MON_0830)
    _put(s, [SKIP])
    assert ig.premarket_line(s, MON_0930) == "Pre-market check: FAILED: NSE deals. New buys are paused."


def test_a_real_pass_reads_ok_as_before(s):
    _put(s, [PASS, SKIP])
    assert ig.premarket_line(s, MON_0930) == "Pre-market check: ok: 1 passed, 1 skipped"
    assert not _premarket_is_a_problem(ig.premarket_line(s, MON_0930))


@pytest.mark.parametrize("steps,ok,want", [([PASS], True, True), ([PASS, SKIP], True, True), ([SKIP], True, False), ([], True, False),
                                           ([PASS, dict(PASS, name="x", ok=False)], False, False), ([PASS], False, False),
                                           ([dict(PASS, ok=False)], True, False), ([PASS, "junk"], True, True)])
def test_passed_needs_ok_and_at_least_one_step_that_really_passed(steps, ok, want):
    assert ig.really_passed(_result(steps, ok)) is want
    assert ig.really_passed(None) is False and ig.really_passed({}) is False


@pytest.mark.parametrize("name", sorted(NOTHING))
def test_the_dashboard_line_never_says_ok_for_a_run_in_which_nothing_was_checked(s, name):
    _put(s, NOTHING[name])
    line = ig.status_line(s.state_dir, MON_0930)
    assert line["level"] == "bad" and line["ok"] is False
    assert line["text"].startswith("Integration: nothing checked 08:30") and "ok" not in line["text"].split()
    assert "0 passed" in line["text"] and line["title"] == "No step was really checked, so this is not a pass"
    _put(s, [PASS, SKIP])
    good = ig.status_line(s.state_dir, MON_0930)
    assert good == {"level": "ok", "text": "Integration: ok 08:30 · 1 passed, 1 skipped", "title": "All live checks passed",
                    "at": MON_0830.isoformat(timespec="seconds"), "ok": True}


ODD = {"a skipped step that is not ok": [dict(SKIP, ok=False)], "one passed and one failed": [PASS, dict(PASS, name="B", ok=False)],
       "a failed step only": [dict(PASS, ok=False)]}


@pytest.mark.parametrize("name", sorted(ODD))
def test_a_result_that_says_ok_over_a_step_that_is_not_ok_is_never_shown_as_ok(s, name):
    """A stored result the engine never writes itself (ok: true over a step that is not ok): the dashboard line and the health row
    judge it by its steps, as the buy block does."""
    from trading_agent import health
    _put(s, ODD[name], ok=True)
    line = ig.status_line(s.state_dir, MON_0930)
    assert line["level"] == "bad" and line["ok"] is False and "ok" not in line["text"].split(), line
    assert ig.really_passed(ig.load_result(s.state_dir)) is False
    row = health._canary_row(s, s.state_dir, MON_0930, None)
    assert row["status"] != "ok" and row.get("error"), row
