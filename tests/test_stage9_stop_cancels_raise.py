"""D8 (owner, 2026-12-19): a stop cancels a waiting raise. While trading is stopped (HALT present; one that cannot be read counts as on)
a waiting raise of the budget or of the per-order limit, due or not, is never applied: the read of the budget cancels it atomically under
the budget lock and saves a plain note; the kill switch also cancels it at the moment it is engaged and released (best effort, never
failing the stop). Nothing is raised or lowered by a stop, a damaged budget file behaves as before, and after release nothing is
restored. Fakes only: a temp folder, fixed clocks, no network, no broker."""
import json
import threading
import time
from datetime import timedelta
from types import SimpleNamespace

import pytest

from trading_agent import killswitch
from trading_agent import live_offers as lo
from trading_agent.live_offers import BudgetUnreadable

from .test_live_offers import MON_10

NOW = MON_10
FILE = lambda d: d / lo.BUDGET_FILE   # noqa: E731


def _raw(d):
    return json.loads(FILE(d).read_text())


def _halt(d, text='{"at": "2026-12-14T09:00:00+05:30", "by": "test"}'):
    (d / killswitch.FILE).write_text(text)


def _s(d):
    return SimpleNamespace(state_dir=d, use_groww=False, groww_live_orders=False)


@pytest.fixture
def waiting(tmp_path):
    """A budget of 50,000 at 10 percent per order with a raise of each waiting (not yet due)."""
    lo.set_budget(tmp_path, 50_000, NOW)
    lo.set_max_order_pct(tmp_path, 10, NOW)
    lo.set_budget(tmp_path, 90_000, NOW)
    lo.set_max_order_pct(tmp_path, 15, NOW)
    b = lo.read_budget(tmp_path, NOW)
    assert b["pending_raise"] and b["pending_max_order_raise"]
    return tmp_path


LATER = NOW + timedelta(seconds=lo.RAISE_DELAY_S + 5)       # both raises are due


# -------------------------------------------------------------------------------------------- the read cancels
@pytest.mark.parametrize("when", ["not due", "due"])
def test_a_read_while_stopped_cancels_both_raises_and_changes_nothing_else(waiting, when):
    _halt(waiting)
    b = lo.read_budget(waiting, NOW if when == "not due" else LATER)
    assert b["pending_raise"] is None and b["pending_max_order_raise"] is None
    assert b["budget"] == 50_000 and b["max_order_pct"] == 10 and b["max_order"] == 5_000          # never raised, never lowered
    assert "₹90,000" in b["raise_cancelled_note"] and "cancelled" in b["raise_cancelled_note"] and "because trading was stopped" in b["raise_cancelled_note"]
    assert b["raise_cancelled_note"].endswith("Ask again after release.") and "IST" in b["raise_cancelled_note"]
    assert "per-order limit to 15%" in b["max_order_raise_cancelled_note"] and "IST" in b["max_order_raise_cancelled_note"]
    saved = _raw(waiting)                                                                          # and it is saved, the file stays readable
    assert saved["pending_raise"] is None and saved["pending_max_order_raise"] is None and saved["budget"] == 50_000
    assert lo.read_budget(waiting, LATER)["budget"] == 50_000


def test_the_note_says_the_time_in_ist(waiting):
    _halt(waiting)
    assert "19 Dec" not in lo.read_budget(waiting, NOW)["raise_cancelled_note"]
    assert NOW.astimezone(lo.IST).strftime("%d %b %H:%M IST") in lo.read_budget(waiting, NOW)["raise_cancelled_note"]


def test_only_the_raise_that_is_waiting_gets_a_note(tmp_path):
    lo.set_budget(tmp_path, 50_000, NOW)
    lo.set_budget(tmp_path, 90_000, NOW)                         # only the budget raise is waiting
    _halt(tmp_path)
    b = lo.read_budget(tmp_path, NOW)
    assert b["raise_cancelled_note"] and b["max_order_raise_cancelled_note"] is None
    assert b["max_order_pct"] == 20


def test_nothing_waiting_gives_no_note_and_writes_nothing(tmp_path):
    lo.set_budget(tmp_path, 50_000, NOW)
    _halt(tmp_path)
    before = FILE(tmp_path).read_bytes()
    b = lo.read_budget(tmp_path, NOW)
    assert b["raise_cancelled_note"] is None and b["max_order_raise_cancelled_note"] is None and FILE(tmp_path).read_bytes() == before


def test_not_stopped_nothing_changes(waiting):
    b = lo.read_budget(waiting, NOW)
    assert b["pending_raise"] and b["raise_cancelled_note"] is None
    b = lo.read_budget(waiting, LATER)                           # a due raise is applied as it always was
    assert b["budget"] == 90_000 and b["max_order_pct"] == 15 and b["pending_raise"] is None


def test_a_stop_file_that_cannot_be_read_counts_as_on(waiting):
    (waiting / killswitch.FILE).mkdir()                          # a folder where the file should be: still halted
    assert lo.read_budget(waiting, LATER)["budget"] == 50_000
    (waiting / killswitch.FILE).rmdir()
    _halt(waiting, "\xff garbage not json")
    lo.set_budget(waiting, 70_000, NOW + timedelta(days=1))      # (lowering/raising are the owner's; here the read is what matters)
    b = lo.read_budget(waiting, LATER + timedelta(days=2))
    assert b["pending_raise"] is None


def test_after_release_nothing_is_restored(waiting):
    _halt(waiting)
    lo.read_budget(waiting, NOW)
    (waiting / killswitch.FILE).unlink()
    b = lo.read_budget(waiting, LATER)
    assert b["budget"] == 50_000 and b["pending_raise"] is None and b["max_order_pct"] == 10
    assert b["raise_cancelled_note"]                              # the note stays until the owner sets that limit again


def test_setting_the_limit_again_clears_its_note_only(waiting):
    _halt(waiting)
    lo.read_budget(waiting, NOW)
    (waiting / killswitch.FILE).unlink()
    lo.set_budget(waiting, 40_000, NOW)
    b = lo.read_budget(waiting, NOW)
    assert b["raise_cancelled_note"] is None and b["max_order_raise_cancelled_note"] is not None
    lo.set_max_order_pct(waiting, 5, NOW)
    assert lo.read_budget(waiting, NOW)["max_order_raise_cancelled_note"] is None


def test_lowering_during_a_stop_still_works(waiting):
    _halt(waiting)
    assert lo.set_budget(waiting, 30_000, NOW)["applied"] is True
    assert lo.set_max_order_pct(waiting, 5, NOW)["applied"] is True
    b = lo.read_budget(waiting, NOW)
    assert b["budget"] == 30_000 and b["max_order_pct"] == 5


# -------------------------------------------------------------------------------------------- damaged and failing files
@pytest.mark.parametrize("body", ["{nope", "[]", '{"budget": -1}', '{"budget": 5, "pending_raise": {"amount": 9, "effective_at": "2026-12-14T10:30:00"}}'])
def test_a_damaged_budget_file_behaves_as_before_during_a_stop(tmp_path, body):
    FILE(tmp_path).write_text(body)
    _halt(tmp_path)
    before = FILE(tmp_path).read_bytes()
    with pytest.raises(BudgetUnreadable):
        lo.read_budget(tmp_path, NOW)
    assert FILE(tmp_path).read_bytes() == before                  # left alone
    assert lo.cancel_waiting_raises(tmp_path, NOW) is False and FILE(tmp_path).read_bytes() == before


def test_a_file_that_cannot_be_written_still_cancels_in_the_answer_and_stays_readable(waiting, monkeypatch):
    _halt(waiting)
    before = FILE(waiting).read_bytes()

    def boom(*a, **k):
        raise OSError("disk full")
    monkeypatch.setattr(lo, "atomic_write", boom)
    b = lo.read_budget(waiting, LATER)
    assert b["pending_raise"] is None and b["budget"] == 50_000 and b["raise_cancelled_note"]
    assert FILE(waiting).read_bytes() == before                  # nothing half-written
    monkeypatch.undo()
    assert lo.read_budget(waiting, LATER)["budget"] == 50_000    # and the next read cancels again


def test_the_cancel_is_written_while_the_budget_lock_is_held(waiting, monkeypatch):
    _halt(waiting)
    seen = []
    real = lo.atomic_write

    def spy(path, text):
        seen.append((waiting / (lo.BUDGET_FILE + ".lock")).exists())
        real(path, text)
    monkeypatch.setattr(lo, "atomic_write", spy)
    lo.read_budget(waiting, NOW)
    assert seen == [True]


def test_two_readers_at_once_cancel_once_and_agree(waiting):
    _halt(waiting)
    out = []

    def go():
        out.append(lo.read_budget(waiting, LATER))
    ts = [threading.Thread(target=go) for _ in range(6)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert len(out) == 6 and all(b["budget"] == 50_000 and b["pending_raise"] is None for b in out)
    assert _raw(waiting)["budget"] == 50_000


# -------------------------------------------------------------------------------------------- the kill switch hook
def test_engaging_cancels_a_waiting_raise_at_once_without_any_read(waiting):
    killswitch.engage(_s(waiting), by="test", now=NOW)
    saved = _raw(waiting)
    assert saved["pending_raise"] is None and saved["pending_max_order_raise"] is None and saved["budget"] == 50_000
    assert "cancelled" in saved["raise_cancelled_note"]


def test_a_raise_then_stop_then_release_within_ten_minutes_is_still_cancelled_with_no_read_in_between(waiting):
    killswitch.engage(_s(waiting), by="test", now=NOW + timedelta(minutes=2))
    killswitch.release(_s(waiting), by="test", now=NOW + timedelta(minutes=4))
    b = lo.read_budget(waiting, LATER)
    assert b["budget"] == 50_000 and b["pending_raise"] is None and b["max_order_pct"] == 10


def test_the_double_failure_edge_case_leaves_the_raise_waiting_and_it_applies_after_release(waiting, monkeypatch):
    """The one documented hole (S63): a stop and a release with NO read of the budget in between, and BOTH kill-switch hooks failing.
    The raise is then still waiting and comes due as it always did. Nothing is invented from the stop log (best effort, not reliable)."""
    monkeypatch.setattr(killswitch, "_cancel_waiting_raises", lambda *a, **k: False)
    killswitch.engage(_s(waiting), by="test", now=NOW + timedelta(minutes=2))
    killswitch.release(_s(waiting), by="test", now=NOW + timedelta(minutes=4))
    b = lo.read_budget(waiting, LATER)
    assert b["budget"] == 90_000 and b["max_order_pct"] == 15


def test_a_read_during_the_stop_closes_that_hole_even_when_both_hooks_fail(waiting, monkeypatch):
    monkeypatch.setattr(killswitch, "_cancel_waiting_raises", lambda *a, **k: False)
    killswitch.engage(_s(waiting), by="test", now=NOW + timedelta(minutes=2))
    lo.read_budget(waiting, NOW + timedelta(minutes=3))
    killswitch.release(_s(waiting), by="test", now=NOW + timedelta(minutes=4))
    assert lo.read_budget(waiting, LATER)["budget"] == 50_000


def test_releasing_cancels_a_raise_that_was_requested_while_stopped_by_a_path_that_skipped_the_check(waiting):
    _halt(waiting)
    killswitch.release(_s(waiting), by="test", now=NOW)
    assert _raw(waiting)["pending_raise"] is None


@pytest.mark.parametrize("body", ["{nope", "[]", '{"budget": -1}'])
def test_the_stop_never_fails_because_of_a_damaged_budget_file(tmp_path, body):
    FILE(tmp_path).write_text(body)
    r = killswitch.engage(_s(tmp_path), by="test", now=NOW)
    assert killswitch.status(tmp_path) is not None and r["halted_at"] and r["raises_cancelled"] is False
    assert FILE(tmp_path).read_text() == body
    assert killswitch.release(_s(tmp_path), by="test", now=NOW) is True and not (tmp_path / killswitch.FILE).exists()


def test_the_stop_never_fails_because_the_hook_raises(tmp_path, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("x")
    monkeypatch.setattr(lo, "cancel_waiting_raises", boom)
    killswitch.engage(_s(tmp_path), by="test", now=NOW)
    assert killswitch.status(tmp_path) is not None
    assert killswitch.release(_s(tmp_path), by="test", now=NOW) is True


def test_the_stop_stays_fast_when_the_budget_file_is_locked_by_someone_else(waiting):
    lock = waiting / (lo.BUDGET_FILE + ".lock")
    lock.write_text("someone-else")                                # a fresh lock file held by "another process"
    t0 = time.monotonic()
    r = killswitch.engage(_s(waiting), by="test", now=NOW)
    assert time.monotonic() - t0 < 5 and killswitch.status(waiting) is not None and r["raises_cancelled"] is False
    lock.unlink()
    assert lo.read_budget(waiting, LATER)["budget"] == 50_000      # the read still cancels, so the guarantee holds


def test_the_report_and_the_alert_text_still_work(waiting):
    r = killswitch.engage(_s(waiting), by="test", now=NOW)
    assert r["raises_cancelled"] is True and "HALTED" in killswitch.summary(r)


@pytest.mark.parametrize("tz", ["UTC", "America/New_York", "Asia/Kolkata", "Pacific/Auckland"])
def test_the_note_time_is_always_written_in_ist_whatever_zone_the_clock_carries(waiting, tz):
    from datetime import timezone
    from zoneinfo import ZoneInfo
    _halt(waiting)
    now = NOW.astimezone(timezone.utc if tz == "UTC" else ZoneInfo(tz))
    b = lo.read_budget(waiting, now)
    expect = NOW.strftime("%d %b %H:%M IST")                                    # 10:00 IST, Monday
    assert expect in b["raise_cancelled_note"] and expect in b["max_order_raise_cancelled_note"]
    assert "UTC" not in b["raise_cancelled_note"] and "EST" not in b["raise_cancelled_note"] and "EDT" not in b["raise_cancelled_note"]
