"""A placed order that stays open must not block its stock and side for ever: the watch reconciles it (read-only, one offer per
tick, at most once a minute), the owner has a way out, and a refusal names the earlier order. Fakes only."""
from datetime import timedelta

import pytest
import requests

from trading_agent.live_offers import Deps, Refused

from .test_live_offers import make, rec


def _placed(tmp_path, notional=7_600, action="buy", ticker="ITC"):
    w, a = make(tmp_path, ddpi_confirmed=True)
    w.order_status = "open"
    if action == "sell":
        a.book.apply_fill("live", ticker, "buy", 40, 100.0)
        w.sellable[ticker] = 40.0
    o = a.make_offer(rec(action=action, ticker=ticker, notional=notional))
    done = a.approve(o["id"], "app")
    assert done["status"] == "placed"
    w.sent.clear()
    return w, a, done


GID = lambda done: done["order"]["groww_order_id"]   # noqa: E731


def test_a_placed_order_that_filled_becomes_done_with_one_fill_and_one_message(tmp_path):
    w, a, done = _placed(tmp_path)
    w.statuses[GID(done)] = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": done["qty"], "average_fill_price": 421.0}
    w.now += timedelta(seconds=61)
    assert a.reconcile_placed() == 1
    o = a.book.get(done["id"])
    assert o["status"] == "done" and o["filled"] == done["qty"] and a.book.ledger("live")["ITC"]["qty"] == done["qty"]
    assert len(w.sent) == 1 and "filled" in w.sent[0] and a.book.in_flight("live") == 0
    w.now += timedelta(seconds=61)
    assert a.reconcile_placed() == 0 and len(w.sent) == 1 and a.book.ledger("live")["ITC"]["qty"] == done["qty"]


def test_a_placed_order_with_a_partial_fill_adds_only_what_is_new_and_stays_placed(tmp_path):
    w, a, done = _placed(tmp_path)
    for n, expect in ((5, 5), (12, 12)):
        w.statuses[GID(done)] = {"status": "open", "order_status": "OPEN", "filled_quantity": n, "average_fill_price": 420.0}
        w.now += timedelta(seconds=61)
        a.reconcile_placed()
        assert a.book.get(done["id"])["status"] == "placed" and a.book.ledger("live")["ITC"]["qty"] == expect
    assert w.sent == []                                       # no status change: no message
    w.statuses[GID(done)] = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": done["qty"], "average_fill_price": 420.0}
    w.now += timedelta(seconds=61)
    a.reconcile_placed()
    assert a.book.ledger("live")["ITC"]["qty"] == done["qty"] and a.book.get(done["id"])["status"] == "done" and len(w.sent) == 1


@pytest.mark.parametrize("word", ["REJECTED", "CANCELLED", "FAILED"])
def test_a_placed_order_groww_shows_finished_with_nothing_filled_is_failed_and_frees_the_stock(tmp_path, word):
    w, a, done = _placed(tmp_path)
    w.statuses[GID(done)] = {"status": "failed", "order_status": word, "filled_quantity": 0, "average_fill_price": None}
    w.now += timedelta(seconds=61)
    a.reconcile_placed()
    o = a.book.get(done["id"])
    assert o["status"] == "failed" and o["error"] == f"Groww shows this order as {word}, with nothing filled."
    assert len(w.sent) == 1 and "NOT placed" in w.sent[0] and word in w.sent[0] and a.book.in_flight("live") == 0
    assert a.make_offer(rec(ticker="ITC", notional=5_000))["symbol"] == "ITC"


def test_a_placed_order_cancelled_after_a_part_fill_is_done_with_that_part(tmp_path):
    w, a, done = _placed(tmp_path)
    w.statuses[GID(done)] = {"status": "failed", "order_status": "CANCELLED", "filled_quantity": 9, "average_fill_price": 420.0}
    w.now += timedelta(seconds=61)
    a.reconcile_placed()
    o = a.book.get(done["id"])
    assert o["status"] == "done" and o["filled"] == 9 and a.book.ledger("live")["ITC"]["qty"] == 9 and a.book.in_flight("live") == 0


@pytest.mark.parametrize("read", [{"status": "open", "order_status": None, "filled_quantity": 0.0},
                                  {"status": "filled", "order_status": "EXECUTED", "filled_quantity": 999, "average_fill_price": 1.0},
                                  {"status": "filled", "order_status": "EXECUTED", "filled_quantity": 18, "average_fill_price": None},
                                  {"status": "filled", "order_status": "EXECUTED", "filled_quantity": 18, "average_fill_price": 1.0,
                                   "trading_symbol": "TCS"}, "raise", "nostatus"])
def test_a_failed_incomplete_or_foreign_read_changes_nothing(tmp_path, read):
    w, a, done = _placed(tmp_path)
    if read == "raise":
        a.deps = Deps(**{**a.deps.__dict__, "status": lambda oid: (_ for _ in ()).throw(requests.Timeout("t"))})
    elif read == "nostatus":
        a.deps = Deps(**{**a.deps.__dict__, "status": None, "lookup": lambda oid: {}})
    else:
        w.statuses[GID(done)] = read
    w.now += timedelta(seconds=61)
    a.reconcile_placed()
    o = a.book.get(done["id"])
    assert o["status"] == "placed" and a.book.ledger("live").get("ITC", {}).get("qty", 0) == (done["filled"] or 0)
    assert len(w.sent) <= 1                                   # at most the once-only mismatch alert, never a result


def test_reconciliation_is_spaced_one_offer_per_call_never_while_halted_and_read_only(tmp_path):
    w, a, d1 = _placed(tmp_path)
    w.prices["TCS"] = 2500.0
    w.order_status = "open"
    o2 = a.make_offer(rec(ticker="TCS", notional=5_000))
    d2 = a.approve(o2["id"], "app")
    calls = []
    a.deps = Deps(**{**a.deps.__dict__, "status": lambda g: calls.append(g) or {"status": "open", "order_status": "OPEN", "filled_quantity": 0},
                     "place": lambda *x: pytest.fail("an order was sent")})
    w.now += timedelta(seconds=61)
    a.reconcile_placed(limit=1)
    assert len(calls) == 1
    a.reconcile_placed(limit=1)                               # the other one is due, the first is not
    assert len(calls) == 2 and calls[0] != calls[1]
    a.reconcile_placed(limit=1)                               # both were just checked: nothing
    assert len(calls) == 2
    w.now += timedelta(seconds=59)
    a.reconcile_placed()
    assert len(calls) == 2
    w.now += timedelta(seconds=2)
    w.halt = "HALT is set"
    a.reconcile_placed()
    assert len(calls) == 2 and d1["id"] and d2["id"]


def test_the_watchs_own_failed_order_email_and_this_message_are_not_both_sent(tmp_path):
    w, a, done = _placed(tmp_path)
    w.statuses[GID(done)] = {"status": "failed", "order_status": "REJECTED", "filled_quantity": 0, "average_fill_price": None}
    a.deps = Deps(**{**a.deps.__dict__, "told_failure": lambda offer: True})        # state.json already shows it failed: the watch emailed
    w.now += timedelta(seconds=61)
    a.reconcile_placed()
    assert a.book.get(done["id"])["status"] == "failed" and w.sent == []
    w2, a2, d2 = _placed(tmp_path / "b")
    w2.statuses[GID(d2)] = {"status": "failed", "order_status": "REJECTED", "filled_quantity": 0, "average_fill_price": None}
    w2.now += timedelta(seconds=61)
    a2.reconcile_placed()
    assert len(w2.sent) == 1 and len(w2.recorded) == 2       # the engine's one message; the record updated quietly so the watch stays silent


# ---- the owner's way out and the visible refusal --------------------------------------------------------------------------------
def test_the_owner_can_mark_a_placed_offer_with_nothing_filled_not_placed_and_record_a_final_fill_otherwise(tmp_path):
    w, a, done = _placed(tmp_path)
    out = a.mark_not_placed(done["id"], "cli")
    assert out["status"] == "failed" and a.book.in_flight("live") == 0
    w2, a2, d2 = _placed(tmp_path / "b")
    a2.book.update(d2["id"], ("placed",), filled=3)
    a2.book.apply_fill("live", "ITC", "buy", 3, 420.0)
    with pytest.raises(Refused, match="filled"):
        a2.mark_not_placed(d2["id"], "cli")                  # money is already in the ledger: record the fill instead
    out = a2.mark_placed(d2["id"], d2["qty"], 420.0, "cli")
    assert out["status"] == "done" and a2.book.ledger("live")["ITC"]["qty"] == d2["qty"] and out["filled"] == d2["qty"]
    with pytest.raises(Refused):
        a.mark_placed(done["id"], 1, 420.0, "cli")


def test_the_final_fill_of_a_placed_offer_cannot_be_below_what_is_already_in_the_ledger(tmp_path):
    w, a, done = _placed(tmp_path)
    a.book.update(done["id"], ("placed",), filled=10)
    a.book.apply_fill("live", "ITC", "buy", 10, 420.0)
    with pytest.raises(Refused, match="At least"):
        a.mark_placed(done["id"], 5, 420.0, "cli")
    assert a.book.ledger("live")["ITC"]["qty"] == 10


def test_a_refused_offer_and_a_refused_claim_name_the_earlier_order_and_its_state(tmp_path):
    w, a, done = _placed(tmp_path)
    with pytest.raises(Refused) as e:
        a.make_offer(rec(ticker="ITC", notional=5_000))
    assert f"(#{done['code']})" in str(e.value) and "placed and not fully filled" in str(e.value)
    second = {**a.book.get(done["id"]), "id": "cccccccccccc", "code": "CCCC", "status": "pending", "order": None}
    a.book.add(second)
    claimed, why = a.book.claim("cccccccccccc", "app", "2026-12-14T10:00:00+05:30", limit=1e9)
    assert claimed is None and f"(#{done['code']})" in why and "placed and not fully filled" in why


def test_marking_not_placed_cannot_free_money_that_a_fill_put_into_the_ledger_a_moment_before(tmp_path):
    w, a, done = _placed(tmp_path)
    real = a._owner_may_act

    def check(oid, *args, **kw):
        out = real(oid, *args, **kw)
        a.book.settle(oid, ("placed",), ("live", "ITC", "buy", 5, 420.0), status="placed", filled=5, fill_price=420.0)   # a fill lands here
        return out
    a._owner_may_act = check                         # type: ignore[method-assign]
    with pytest.raises(Refused, match="already filled"):
        a.mark_not_placed(done["id"], "cli")
    assert a.book.get(done["id"])["status"] == "placed" and a.book.ledger("live")["ITC"]["qty"] == 5


def test_an_older_smaller_fill_figure_never_lowers_what_is_recorded_and_an_unchanged_read_writes_nothing(tmp_path):
    w, a, done = _placed(tmp_path)
    w.statuses[GID(done)] = {"status": "open", "order_status": "OPEN", "filled_quantity": 10, "average_fill_price": 420.0}
    w.now += timedelta(seconds=61)
    a.reconcile_placed()
    assert a.book.get(done["id"])["filled"] == 10
    history = len(a.book.get(done["id"])["history"])
    w.statuses[GID(done)] = {"status": "open", "order_status": "OPEN", "filled_quantity": 4, "average_fill_price": 420.0}
    w.now += timedelta(seconds=61)
    a.reconcile_placed()
    assert a.book.get(done["id"])["filled"] == 10 and a.book.ledger("live")["ITC"]["qty"] == 10
    w.statuses[GID(done)] = {"status": "open", "order_status": "OPEN", "filled_quantity": 10, "average_fill_price": 420.0}
    w.now += timedelta(seconds=61)
    a.reconcile_placed()
    assert len(a.book.get(done["id"])["history"]) == history          # nothing new: nothing written


def test_a_finished_read_with_a_smaller_fill_than_the_ledger_already_holds_is_not_written(tmp_path):
    w, a, done = _placed(tmp_path)
    w.statuses[GID(done)] = {"status": "open", "order_status": "OPEN", "filled_quantity": 10, "average_fill_price": 420.0}
    w.now += timedelta(seconds=61)
    a.reconcile_placed()
    w.statuses[GID(done)] = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": 4, "average_fill_price": 420.0}
    w.now += timedelta(seconds=61)
    assert a.reconcile_placed() == 0
    o = a.book.get(done["id"])
    assert o["status"] == "placed" and o["filled"] == 10 and a.book.ledger("live")["ITC"]["qty"] == 10 and w.sent == []
