"""Stage 9 fix round 1: (a) a waiting raise whose time has no time zone makes the budget file unreadable (buys off, sells still
allowed), never a crash; (b) "is this a raise, and is it allowed" is decided once, under the budget file's lock, so a request that
looked like "the same value" cannot leave a waiting raise that had no word and no stop check. Fakes only."""
import json
import re
import threading
from datetime import timedelta
from functools import partial
from pathlib import Path

import pytest

from trading_agent import live_approval as la
from trading_agent import live_offers as lo
from trading_agent.live_offers import BudgetUnreadable, Refused

from .test_live_offers import MON_10, bought, make, rec

NOW = MON_10
NAIVE = "2026-12-14T10:30:00"                     # a time with no zone
AWARE = "2026-12-14T10:30:00+05:30"


class S:
    def __init__(self, d):
        self.state_dir, self.live_approval_budget, self.live_approval = d, 100_000.0, True
        self.groww_live_orders, self.auto_trade = True, False


@pytest.fixture
def s(tmp_path, monkeypatch):
    monkeypatch.setattr(la, "effective_mode", lambda st: "live")
    return S(tmp_path)


def _write(d, body):
    (d / lo.BUDGET_FILE).write_text(json.dumps(body))


# ------------------------------------------------------------------------------------------------ (a) no zone
@pytest.mark.parametrize("field,body", [
    ("pending_raise", {"amount": 200_000, "effective_at": NAIVE}),
    ("pending_max_order_raise", {"pct": 15, "effective_at": NAIVE}),
])
def test_a_waiting_raise_without_a_time_zone_makes_the_budget_unreadable(tmp_path, field, body):
    _write(tmp_path, {"budget": 100_000, "max_order_pct": 10, field: body})
    before = (tmp_path / lo.BUDGET_FILE).read_bytes()
    for later in (NOW, NOW + timedelta(days=3)):                        # due or not, it must never be compared with the clock
        with pytest.raises(BudgetUnreadable):
            lo.read_budget(tmp_path, later)
    assert (tmp_path / lo.BUDGET_FILE).read_bytes() == before


@pytest.mark.parametrize("field,body", [
    ("pending_raise", {"amount": 200_000, "effective_at": AWARE}),
    ("pending_max_order_raise", {"pct": 15, "effective_at": AWARE}),
])
def test_a_waiting_raise_with_a_zone_still_reads(tmp_path, field, body):
    _write(tmp_path, {"budget": 100_000, "max_order_pct": 10, field: body})
    assert lo.read_budget(tmp_path, NOW)[field] is not None


@pytest.mark.parametrize("field,body", [
    ("pending_raise", {"amount": 200_000, "effective_at": NAIVE}),
    ("pending_max_order_raise", {"pct": 15, "effective_at": NAIVE}),
])
def test_buys_are_off_and_sells_stay_allowed_through_the_real_approvals_path(tmp_path, field, body):
    w, a = make(tmp_path, ddpi_confirmed=True)
    bought(a, w)
    w.now = MON_10 + timedelta(minutes=40)
    sell = a.make_offer(rec(action="sell", notional=0))                  # offered before the file was damaged
    _write(tmp_path, {"budget": 100_000, "max_order_pct": 10, field: body})
    assert "unreadable" in a.budget()                                    # the engine's own answer: buys off
    with pytest.raises(Refused):
        a.make_offer(rec(ticker="TCS", notional=5_000))                  # a new buy is refused
    st = la.api_state(S(tmp_path), approvals=a)                          # the state path the pages read
    assert st["on"] and st["remaining"] <= 0 and st.get("buys_off")
    r = a.review(sell["id"])                                             # the review path for a sell
    assert r["offer"]["side"] == "sell"
    done = a.approve(sell["id"], "app")                                  # and the sell goes through
    assert done["status"] == "done" and w.placed[-1][:2] == ("ITC", "sell")


# ------------------------------------------------------------------------------------------------ (b) one decision, under the lock
def test_on_raise_runs_inside_the_lock_only_for_a_raise_and_before_any_write(tmp_path):
    lo.set_budget(tmp_path, 50_000, NOW)
    seen = []

    def check():
        seen.append(((tmp_path / lo.BUDGET_FILE).read_bytes(), (tmp_path / lo.BUDGET_FILE.replace(".json", ".json.lock")).exists()))
    before = (tmp_path / lo.BUDGET_FILE).read_bytes()
    lo.set_budget(tmp_path, 50_000, NOW, on_raise=check)                  # the same value: not a raise
    lo.set_budget(tmp_path, 10_000, NOW, on_raise=check)                  # lower: not a raise
    assert seen == []
    lo.set_budget(tmp_path, 10_000, NOW, on_raise=check)
    lo.set_budget(tmp_path, 60_000, NOW, on_raise=check)                  # a raise
    assert len(seen) == 1 and seen[0][1] is True and json.loads(seen[0][0])["budget"] == 10_000 and before


def test_a_refusing_on_raise_leaves_the_file_byte_identical(tmp_path):
    lo.set_budget(tmp_path, 50_000, NOW)
    lo.set_max_order_pct(tmp_path, 5, NOW)
    before = (tmp_path / lo.BUDGET_FILE).read_bytes()

    def no():
        raise PermissionError("stopped")
    with pytest.raises(PermissionError):
        lo.set_budget(tmp_path, 60_000, NOW, on_raise=no)
    with pytest.raises(PermissionError):
        lo.set_max_order_pct(tmp_path, 8, NOW, on_raise=no)
    assert (tmp_path / lo.BUDGET_FILE).read_bytes() == before


def test_a_waiting_raise_that_came_due_is_applied_before_the_decision(tmp_path):
    lo.set_budget(tmp_path, 50_000, NOW)
    lo.set_budget(tmp_path, 70_000, NOW)                                  # waiting
    later = NOW + timedelta(seconds=lo.RAISE_DELAY_S + 1)
    calls = []
    lo.set_budget(tmp_path, 70_000, later, on_raise=lambda: calls.append(1))   # now the budget IS 70,000: the same value, no raise
    assert calls == [] and lo.read_budget(tmp_path, later)["pending_raise"] is None


def _round(base, rnd, halted):
    d = base / f"r{rnd}"                         # a fresh state folder per round: no file = the starting budget and the 20 % limit
    d.mkdir()
    if halted:
        (d / "HALT").write_text("halt")
    return S(d)


def _race(first, second, errors):
    """Run two callables at the same moment; a refusal (ValueError, PermissionError) is a fine answer, anything else is recorded."""
    gate = threading.Barrier(2)

    def go(fn):
        gate.wait()
        try:
            fn()
        except (ValueError, PermissionError):
            pass
        except Exception as e:  # noqa: BLE001
            errors.append(e)
    ts = [threading.Thread(target=go, args=(f,)) for f in (first, second)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()


@pytest.mark.parametrize("halted", [False, True])
def test_a_same_value_request_racing_a_lowering_never_leaves_a_waiting_raise(tmp_path, monkeypatch, halted):
    """Thread A posts the current budget with no word; thread B lowers it. If B lands first, A is a raise and must be refused
    (no word / stopped). Whatever the order, no waiting raise may exist at the end. Many rounds, started together."""
    monkeypatch.setattr(la, "effective_mode", lambda st: "live")
    leftovers, errors, wrong = [], [], []
    for rnd in range(300):
        st = _round(tmp_path, rnd, halted)
        _race(partial(la.api_budget, st, 100_000, None, now=NOW), partial(la.api_budget, st, 50_000, None, now=NOW), errors)
        body = json.loads((st.state_dir / lo.BUDGET_FILE).read_text())
        if body.get("pending_raise") is not None:
            leftovers.append(rnd)
        if lo.read_budget(st.state_dir, NOW + timedelta(days=3))["budget"] != 50_000 or body.get("budget") != 50_000:
            wrong.append((rnd, body.get("budget")))       # the final figure is the lowered one, never the raised one (even after the wait)
    assert errors == [] and leftovers == [] and wrong == []


@pytest.mark.parametrize("halted", [False, True])
def test_the_same_for_the_per_order_limit(tmp_path, monkeypatch, halted):
    monkeypatch.setattr(la, "effective_mode", lambda st: "live")
    leftovers, errors, wrong = [], [], []
    for rnd in range(300):
        st = _round(tmp_path, rnd, halted)
        _race(partial(la.api_max_order, st, 20, None, now=NOW), partial(la.api_max_order, st, 5, None, now=NOW), errors)
        body = json.loads((st.state_dir / lo.BUDGET_FILE).read_text())
        if body.get("pending_max_order_raise") is not None:
            leftovers.append(rnd)
        if lo.read_budget(st.state_dir, NOW + timedelta(days=3))["max_order_pct"] != 5 or body.get("max_order_pct") != 5:
            wrong.append((rnd, body.get("max_order_pct")))   # the final limit is the lowered percentage, never the raised one
    assert errors == [] and leftovers == [] and wrong == []


def test_a_raise_decided_late_still_needs_the_word_and_the_stop_check(s):
    """The deterministic form of the race: the budget is lowered between the page's look and the request, so the request that
    posts the old value is a raise by the time it is judged. Word first, then the stop, exactly as for any raise."""
    la.api_budget(s, 50_000, None, now=NOW)
    with pytest.raises(ValueError, match="RAISE"):
        la.api_budget(s, 100_000, None, now=NOW)
    (s.state_dir / "HALT").write_text("halt")
    with pytest.raises(PermissionError, match="HALT is set"):
        la.api_budget(s, 100_000, "RAISE", now=NOW)
    assert json.loads((s.state_dir / lo.BUDGET_FILE).read_text()).get("pending_raise") is None


def test_only_live_approval_calls_the_budget_setters_and_it_always_passes_the_decision():
    root = Path(__file__).resolve().parent.parent / "trading_agent"
    callers = {}
    for p in root.rglob("*.py"):
        text = p.read_text(encoding="utf-8")
        for m in re.finditer(r"\b(set_budget|set_max_order_pct)\(", text):
            line = text[:m.start()].count("\n") + 1
            if text[max(0, text.rfind("\n", 0, m.start()) + 1):m.start()].lstrip().startswith("def "):
                continue                                                       # the definitions themselves
            callers.setdefault(p.name, []).append((m.group(1), line))
    assert set(callers) == {"live_approval.py"}, {k: len(v) for k, v in callers.items()}
    src = (root / "live_approval.py").read_text(encoding="utf-8")
    for name in ("set_budget", "set_max_order_pct"):
        calls = [m for m in re.finditer(name + r"\(([^\n]*)\)", src) if "import" not in src[src.rfind("\n", 0, m.start()):m.start()]]
        assert calls and all("on_raise=" in m.group(1) for m in calls)
