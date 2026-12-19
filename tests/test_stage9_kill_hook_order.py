"""The kill switch's raise-cancel hook never delays a stop (owner's rule, 2026-12-19): it runs after every stop step (HALT written, watch
stopped, resting orders cancelled at Groww, token deleted, alert sent, look-ups), its wait is bounded, and nothing it does changes the
stop's outcome except ``raises_cancelled`` (True only when the cancelled state was saved). Fakes only: a temp folder, spies, no broker."""
import errno
import json
import threading
import time
from types import SimpleNamespace

import pytest

from trading_agent import killswitch
from trading_agent import live_offers as lo

from .test_live_offers import MON_10
from .test_stage9_stop_cancels_raise import FILE, _raw, waiting  # noqa: F401  (the fixture)

NOW = MON_10


def _s(d, live=False):
    return SimpleNamespace(state_dir=d, use_groww=live, groww_live_orders=live)


class _Broker:
    def __init__(self, calls):
        self.calls = calls

    def order_list(self, page, size):
        return [{"order_reference_id": "AP-1", "groww_order_id": "g1", "order_status": "OPEN", "transaction_type": "BUY",
                 "quantity": 1, "trading_symbol": "X"}]

    def cancel_order(self, oid):
        self.calls.append("cancel_order")

    def gtt_list(self):
        return []


class _Notifier:
    def __init__(self, calls):
        self.calls = calls

    def send(self, subject, body):
        self.calls.append("alert")
        return ["x"]


def test_the_hook_runs_after_halt_is_on_disk(waiting, monkeypatch):
    seen = {}

    def hook(state_dir, at):
        seen["halt"] = (state_dir / killswitch.FILE).exists()
        return True
    monkeypatch.setattr(lo, "cancel_waiting_raises", hook)
    r = killswitch.engage(_s(waiting), by="t", now=NOW)
    assert seen == {"halt": True} and r["raises_cancelled"] is True


def test_every_stop_step_is_done_before_the_hook_starts(waiting, monkeypatch):
    calls = []
    import trading_agent.runner as runner
    monkeypatch.setattr(runner, "token_cache", lambda s: SimpleNamespace(path=waiting / "tok", clear=lambda: calls.append("token")))
    monkeypatch.setattr(lo, "cancel_waiting_raises", lambda *a, **k: calls.append("hook") or True)
    killswitch.engage(_s(waiting, live=True), by="t", now=NOW, stop_watch=lambda: calls.append("watch"),
                      broker_fn=lambda: _Broker(calls), notifier=_Notifier(calls))
    assert calls == ["watch", "cancel_order", "token", "alert", "hook"]


def test_the_look_ups_are_also_done_before_the_hook(waiting, monkeypatch):
    calls = []
    monkeypatch.setattr(killswitch, "_settle_unknown", lambda *a, **k: calls.append("lookups"))
    monkeypatch.setattr(lo, "cancel_waiting_raises", lambda *a, **k: calls.append("hook") or True)
    monkeypatch.setattr(killswitch, "_unknown_offers", lambda s: [{"offer": {}, "reference": "AP-9", "line": "BUY 1 X (ref AP-9)"}])
    killswitch.engage(_s(waiting, live=True), by="t", now=NOW, broker_fn=lambda: _Broker(calls), notifier=_Notifier(calls))
    assert calls.index("lookups") < calls.index("hook")


def test_with_both_locks_held_the_groww_cancel_does_not_wait_for_the_hook(waiting, monkeypatch):
    """The thread lock is held by another thread and the lock file by 'another process': the cancel at Groww has fired before the hook began."""
    calls = []
    held, done = threading.Event(), threading.Event()

    def holder():
        with lo._LOCAL:
            held.set()
            done.wait(10)
    th = threading.Thread(target=holder, daemon=True)
    th.start()
    held.wait(5)
    (waiting / (lo.BUDGET_FILE + ".lock")).write_text("someone-else")
    real = lo.cancel_waiting_raises

    def spy(*a, **k):
        calls.append("hook")
        return real(*a, **k)
    monkeypatch.setattr(lo, "cancel_waiting_raises", spy)
    try:
        r = killswitch.engage(_s(waiting, live=True), by="t", now=NOW, broker_fn=lambda: _Broker(calls), notifier=_Notifier(calls))
    finally:
        done.set()
        th.join(5)
    assert calls == ["cancel_order", "alert", "hook"] and r["raises_cancelled"] is False and r["orders_cancelled"]
    assert killswitch.status(waiting) is not None


def test_the_hooks_wait_is_bounded_with_the_thread_lock_held(waiting):
    held, done = threading.Event(), threading.Event()

    def holder():
        with lo._LOCAL:
            held.set()
            done.wait(10)
    th = threading.Thread(target=holder, daemon=True)
    th.start()
    held.wait(5)
    (waiting / killswitch.FILE).write_text("{}")
    t0 = time.monotonic()
    try:
        assert lo.cancel_waiting_raises(waiting, NOW) is False
    finally:
        done.set()
        th.join(5)
    assert lo.CANCEL_WAIT_S == 1.0 and time.monotonic() - t0 < 1.8


def test_the_total_wait_for_both_locks_together_is_bounded(waiting):
    """The thread lock frees just before its limit, then the lock file is held: the two waits share one limit, not one each."""
    (waiting / killswitch.FILE).write_text("{}")
    (waiting / (lo.BUDGET_FILE + ".lock")).write_text("someone-else")
    held = threading.Event()

    def holder():
        with lo._LOCAL:
            held.set()
            time.sleep(0.7)
    th = threading.Thread(target=holder, daemon=True)
    th.start()
    held.wait(5)
    t0 = time.monotonic()
    assert lo.cancel_waiting_raises(waiting, NOW) is False
    th.join(5)
    assert time.monotonic() - t0 < 1.5


@pytest.mark.parametrize("exc", [RuntimeError("x"), RecursionError(), MemoryError(), ImportError("x"), OSError(errno.ENOSPC, "full")])
def test_nothing_the_hook_raises_changes_the_stops_outcome(waiting, monkeypatch, exc):
    def run(hook):
        d = waiting
        for f in (killswitch.FILE, killswitch.TOKEN_FILE, killswitch.LOG_FILE):
            (d / f).unlink(missing_ok=True)
        monkeypatch.setattr(lo, "cancel_waiting_raises", hook)
        calls = []
        r = killswitch.engage(_s(d, live=True), by="t", now=NOW, stop_watch=lambda: calls.append("w"),
                              broker_fn=lambda: _Broker(calls), notifier=_Notifier(calls))
        return {k: v for k, v in r.items() if k not in ("raises_cancelled", "token")}, killswitch.status(d)

    def boom(*a, **k):
        raise exc
    ok, st_ok = run(lambda *a, **k: True)
    bad, st_bad = run(boom)
    assert ok == bad and st_ok == st_bad and st_bad is not None


def test_a_failed_save_is_not_reported_as_cancelled_and_the_stop_is_unchanged(waiting, monkeypatch):
    orig = lo.atomic_write

    def full(p, text):
        if str(p).endswith(lo.BUDGET_FILE):
            raise OSError(errno.ENOSPC, "No space left")
        return orig(p, text)
    monkeypatch.setattr(lo, "atomic_write", full)
    before = FILE(waiting).read_text()
    r = killswitch.engage(_s(waiting), by="t", now=NOW)
    assert r["raises_cancelled"] is False and killswitch.status(waiting) is not None and r["halted_at"]
    assert FILE(waiting).read_text() == before and _raw(waiting)["pending_raise"] is not None
    monkeypatch.setattr(lo, "atomic_write", orig)
    assert lo.read_budget(waiting, NOW + __import__("datetime").timedelta(seconds=lo.RAISE_DELAY_S + 5))["budget"] == 50_000   # the read still cancels


def test_a_saved_cancel_is_reported_as_cancelled(waiting):
    r = killswitch.engage(_s(waiting), by="t", now=NOW)
    assert r["raises_cancelled"] is True and _raw(waiting)["pending_raise"] is None


def test_release_keeps_the_hook_before_halt_goes_because_it_needs_halt_on(waiting, monkeypatch):
    """Release is not a stop, so the hook cannot wait for its steps: the cancel only acts while HALT exists. It is still bounded and never fails the release."""
    killswitch.engage(_s(waiting), by="t", now=NOW)
    seen = {}
    real = lo.cancel_waiting_raises
    monkeypatch.setattr(lo, "cancel_waiting_raises", lambda *a, **k: seen.update(halt=(waiting / killswitch.FILE).exists()) or real(*a, **k))
    assert killswitch.release(_s(waiting), by="t", now=NOW) is True and seen == {"halt": True}
