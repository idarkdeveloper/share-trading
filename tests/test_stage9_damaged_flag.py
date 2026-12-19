"""D9 (owner, 2026-12-19): a damaged pre-market failure record blocks buys. ``state/canary_failed.json`` that is there but cannot be used (a
folder, not UTF-8, not JSON, empty, a list, an object without "steps", nested too deeply, or a file that cannot be opened) holds
automated buys exactly as a sound record holds them (paper, practice and live), with a plain reason; sells never ask. A passing
pre-market run clears it (or, when it is a folder or cannot be removed, the block stays and says it must be repaired by hand); the
watch tick and ``mark_overdue`` never crash on it; a missing file still means no failure. Fakes only."""
import dataclasses
from datetime import datetime

import pytest

from trading_agent import health, integration as ig
from trading_agent.timezones import IST

from .test_canary import Notifier, run  # noqa: F401  (fixtures and helper of the canary tests)
from .test_canary import s  # noqa: F401
from .deep_json import DEPTH, MODES, nest, reads_as_damaged, setup_mode
from .test_stage9_hostile_files import Cal

MON_0930 = datetime(2026, 12, 14, 9, 30, tzinfo=IST)
MON_0900 = datetime(2026, 12, 14, 9, 0, tzinfo=IST)
SAT = datetime(2026, 12, 19, 11, 0, tzinfo=IST)
DEEP = nest(DEPTH).encode()
DAMAGED = {"not utf-8": b"\xff\xfe{}", "not json": b"{nope", "empty": b"", "a list": b"[]", "empty object": b"{}", "a number": b"5",
           "null": b"null", "steps not a list": b'{"at": "t", "steps": "x"}', "no steps": b'{"at": "t"}', "deeply nested": DEEP,
           "a string": b'"x"'}
SOUND = b'{"at": "2026-12-14T08:35:00+05:30", "steps": ["NSE deals"]}'


def _put(s, body):
    s.state_dir.mkdir(parents=True, exist_ok=True)
    (s.state_dir / "canary_failed.json").write_bytes(body)


@pytest.mark.parametrize("name", sorted(DAMAGED))
@pytest.mark.parametrize("live", [True, False])
@pytest.mark.parametrize("now", [MON_0900, MON_0930, SAT])
def test_a_damaged_record_blocks_buys_for_live_paper_and_practice_at_any_hour_exactly_like_a_sound_one(s, name, live, now):
    s.groww_live_orders = live
    _put(s, SOUND)
    sound = ig.buy_block(s, now)
    assert sound == "pre-market check failed: NSE deals"
    _put(s, DAMAGED[name])
    got = ig.buy_block(s, now)
    assert got is not None and got.startswith(ig.DAMAGED_FLAG_TEXT)           # blocked wherever a sound record blocks
    assert "failure record could not be read" in got and "repaired" in got


@pytest.mark.parametrize("mode", MODES)
def test_a_deeply_nested_list_is_a_damaged_record_whatever_the_interpreter_can_parse(s, monkeypatch, mode):
    """A top-level list is never a failure record: the parser gives up (damaged) or it parses and is the wrong shape (damaged)."""
    _put(s, nest(setup_mode(mode, monkeypatch)).encode())
    got = ig.buy_block(s, MON_0930)
    assert got is not None and got.startswith(ig.DAMAGED_FLAG_TEXT)
    assert ig.load_flag_state(s.state_dir)[1] is True


@pytest.mark.parametrize("mode", MODES)
def test_a_sound_record_with_a_deeply_nested_key_never_crashes_and_is_judged_by_what_the_interpreter_can_parse(s, monkeypatch, mode):
    """If the interpreter cannot parse the file it is damaged (buys held, with the damaged reason); if it parses it, it is judged like
    any other sound record (here: the NSE deals step failed). ``forced`` makes the parser give up, ``shallow`` makes it parse."""
    depth = setup_mode(mode, monkeypatch)
    body = b'{"at": "2026-12-14T08:35:00+05:30", "steps": ["NSE deals"], "x": %s}' % nest(depth).encode()
    _put(s, body)
    got = ig.buy_block(s, MON_0930)
    if reads_as_damaged(mode, body.decode()):
        assert got is not None and got.startswith(ig.DAMAGED_FLAG_TEXT)
        assert ig.load_flag_state(s.state_dir)[1] is True
    else:
        assert got == "pre-market check failed: NSE deals"
        assert ig.load_flag_state(s.state_dir)[1] is False


def test_a_folder_is_damaged_and_says_it_must_be_repaired_by_hand(s):
    (s.state_dir / "canary_failed.json").mkdir(parents=True)
    r = ig.buy_block(s, MON_0930)
    assert r and r.startswith(ig.DAMAGED_FLAG_TEXT) and "by hand" in r


def test_a_file_that_cannot_be_opened_is_damaged(s, monkeypatch):
    _put(s, SOUND)
    real = type(ig.flag_path(s.state_dir)).read_bytes

    def deny(self):
        if self.name == "canary_failed.json":
            raise PermissionError("denied")
        return real(self)
    monkeypatch.setattr(type(ig.flag_path(s.state_dir)), "read_bytes", deny)
    assert ig.load_flag_state(s.state_dir) == (None, True)
    assert ig.buy_block(s, MON_0930).startswith(ig.DAMAGED_FLAG_TEXT)


def test_no_file_means_no_failure_and_a_sound_one_is_unchanged(s):
    assert ig.load_flag_state(s.state_dir) == (None, False) and ig.buy_block(s, MON_0930) is None
    _put(s, SOUND)
    assert ig.load_flag_state(s.state_dir)[1] is False and ig.buy_block(s, MON_0930) == "pre-market check failed: NSE deals"
    _put(s, b'{"at": "t", "steps": []}')                                     # sound but listing no step: still a failure ("unknown")
    assert ig.buy_block(s, MON_0930) == "pre-market check failed: unknown"


def test_the_failsafe_switch_and_the_us_market_still_turn_it_off(s):
    _put(s, DAMAGED["not json"])
    s.integration_check = False
    assert ig.buy_block(s, MON_0930) is None
    s.integration_check, s.market = True, "us"
    assert ig.buy_block(s, MON_0930) is None


def test_the_agent_refuses_a_buy_and_never_a_sell_with_a_damaged_record(s, sample_rows):
    from tests.test_agent import FakeRunner, _make
    from trading_agent.runner import check
    s = dataclasses.replace(s, auto_trade=True)
    trades, broker, notifier = _make(s, sample_rows, auto_trade=True)
    _put(s, DAMAGED["a list"])
    script = [("send_recommendation", {"action": "buy", "ticker": "NVDA", "headline": "h", "rationale": "r", "confidence": "high",
                                       "suggested_notional_usd": 5000}),
              ("place_paper_order", {"symbol": "NVDA", "side": "buy", "notional_usd": 5000}),
              ("place_paper_order", {"symbol": "NVDA", "side": "sell", "notional_usd": 5000})]
    holder = {}

    def factory(**kw):
        holder["r"] = FakeRunner(script, **kw)
        return holder["r"]
    check(s, trades=trades, broker=broker, notifier=notifier, runner_factory=factory)
    log = holder["r"].tool_log
    assert log[1][1]["error"].startswith(ig.DAMAGED_FLAG_TEXT)
    assert "pre-market" not in log[2][1].get("error", "")


# ------------------------------------------------------------------------------------------------ the way out
@pytest.mark.parametrize("name", sorted(DAMAGED))
def test_a_passing_run_clears_a_damaged_record_like_a_sound_one(s, name):
    _put(s, DAMAGED[name])
    assert ig.buy_block(s) is not None
    run(s, Notifier())
    assert not (s.state_dir / "canary_failed.json").exists() and ig.buy_block(s) is None


def test_a_passing_run_cannot_clear_a_folder_so_the_block_stays_and_nothing_crashes(s):
    (s.state_dir / "canary_failed.json").mkdir(parents=True)
    run(s, Notifier())                                                        # the watch tick: must not raise
    r = ig.buy_block(s)
    assert r and "by hand" in r
    (s.state_dir / "canary_failed.json").rmdir()
    assert ig.buy_block(s) is None


def test_a_record_that_cannot_be_removed_keeps_the_block_and_never_crashes_the_run(s, monkeypatch):
    _put(s, DAMAGED["not json"])
    monkeypatch.setattr(type(ig.flag_path(s.state_dir)), "unlink", lambda self, *a, **k: (_ for _ in ()).throw(PermissionError("no")))
    assert ig.clear_flag(s.state_dir) is False
    run(s, Notifier())
    assert ig.buy_block(s).startswith(ig.DAMAGED_FLAG_TEXT)


def test_a_failing_run_rewrites_a_damaged_record_as_a_sound_one(s):
    from tests.test_integration import FakeNSE
    _put(s, DAMAGED["null"])
    run(s, Notifier(), nse=FakeNSE(deals_error="NSE changed"))
    assert ig.buy_block(s) == "pre-market check failed: NSE deals"


def test_clear_flag_is_true_when_nothing_is_there(s):
    assert ig.clear_flag(s.state_dir) is True


# ------------------------------------------------------------------------------------------------ overdue, the morning line, health
@pytest.mark.parametrize("name", sorted(DAMAGED))
def test_mark_overdue_never_crashes_and_replaces_a_damaged_record_with_the_overdue_one(s, name):
    from tests.test_integration import Holidays
    n = Notifier()
    _put(s, DAMAGED[name])
    assert ig.mark_overdue(s, n, MON_0930, Holidays()) is True               # no run today: the overdue record is written
    assert ig.buy_block(s, MON_0930) == "pre-market check failed: did not run by 09:10"
    assert ig.mark_overdue(s, n, MON_0930, Holidays()) is False


def test_mark_overdue_with_a_folder_does_not_crash(s):
    from tests.test_integration import Holidays
    (s.state_dir / "canary_failed.json").mkdir(parents=True)
    ig.mark_overdue(s, Notifier(), MON_0930, Holidays())
    assert ig.buy_block(s, MON_0930).startswith(ig.DAMAGED_FLAG_TEXT)


def test_the_morning_line_and_the_health_row_say_so(s):
    _put(s, DAMAGED["empty object"])
    assert "unreadable" in ig.premarket_line(s, MON_0930) and "new buys are paused" in ig.premarket_line(s, MON_0930)
    row = {r["id"]: r for r in health.report(s, MON_0930, Cal())["sources"]}["canary"]
    assert row["status"] == "unreadable" and "canary_failed.json" in row["error"]
    from trading_agent.digest_render import _premarket_is_a_problem
    assert _premarket_is_a_problem(ig.premarket_line(s, MON_0930))


def test_a_folder_that_replaces_the_record_is_reported_unreadable_by_health(s):
    (s.state_dir / "canary_failed.json").mkdir(parents=True)
    row = {r["id"]: r for r in health.report(s, MON_0930, Cal())["sources"]}["canary"]
    assert row["status"] == "unreadable"



@pytest.mark.parametrize("body", [SOUND, b"{nope"])
def test_a_buy_you_place_yourself_on_the_practice_account_is_not_held_by_the_flag_but_the_agents_automated_buys_are(s, body):
    """What the docs say (S65, the runbook, D9): the flag holds ``buy_block`` callers; ``runner.practice_gate`` (the dashboard's practice form
    and Telegram) is not one of them. This pins the true behaviour so the words cannot drift from it."""
    from trading_agent import runner
    _put(s, body)
    assert ig.buy_block(s, MON_0930) is not None
    gate = runner.practice_gate(s)
    assert "pre-market" not in (gate("buy") or "") and gate("sell") is None
