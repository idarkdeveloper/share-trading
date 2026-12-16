"""An order that may have reached Groww is 'outcome not known' (live_offers, status ``unknown``): it counts as money at work
everywhere, blocks the same stock and side, is never pruned, expired, refused as 'not placed' or sent again. Fakes only."""
import json
import threading
from datetime import timedelta

import pytest
import requests

from trading_agent import live_offers as lo
from trading_agent.broker import OrderOutcomeUnknown
from trading_agent.live_offers import Approvals, Deps, Refused, result_text

from .test_live_offers import MON_10, World, make, rec

REF = "AP-ABCDEF123456"
S7 = "This offer's order may have reached Groww and its outcome is not known. Check Groww."


def unknown_world(w, ref=REF, cause=None, groww_order_id=None):
    w.fail_with = OrderOutcomeUnknown(ref, cause or requests.ReadTimeout("x"), groww_order_id=groww_order_id)


def make_unknown(tmp_path, ticker="ITC", notional=20_000, action="buy", **kw):
    kw.setdefault("ddpi_confirmed", True)
    w, a = make(tmp_path, **kw)
    w.prices.update(INFY=1500.0, WIPRO=300.0)
    if action == "sell":
        a.book.apply_fill("live", ticker, "buy", 40, 100.0)
    o = a.make_offer(rec(action=action, ticker=ticker, notional=notional))
    unknown_world(w)
    done = a.approve(o["id"], "app")
    w.fail_with = None
    return w, a, done


# ---------------------------------------------------------------- the status and its one message
def test_a_timeout_while_placing_is_unknown_not_failed(tmp_path):
    w, a, done = make_unknown(tmp_path)
    assert done["status"] == "unknown" and done["reference"] == REF and done["lookups"] == 0
    assert done["error"] == f"The order may have reached Groww (ReadTimeout). Reference {REF}."
    assert len(w.sent) == 1 and "outcome NOT KNOWN" in w.sent[0] and REF in w.sent[0]
    assert "NOT placed" not in w.sent[0] and "placed" not in w.sent[0]
    assert a.book.ledger("live") == {} and w.recorded == [] and w.placed == []
    assert a.book.get(done["id"])["history"][-1]["what"] == "outcome not known: ReadTimeout"


def test_the_groww_order_id_is_kept_when_the_error_carries_one(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    unknown_world(w, groww_order_id="GMK9")
    assert a.approve(o["id"], "app")["groww_order_id"] == "GMK9"
    w2, a2, done = make_unknown(tmp_path / "x")
    assert "groww_order_id" not in done


def test_the_message_is_sent_only_by_the_process_that_won_the_compare_and_set(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    real = w.deps().place

    def place(offer, qty, ref):
        a.book.update(offer["id"], ("executing",), status="failed", error="someone else got there")   # another process won
        raise OrderOutcomeUnknown(ref, requests.ReadTimeout("x"))
    a.deps = Deps(**{**a.deps.__dict__, "place": place})
    assert real is not None
    out = a.approve(o["id"], "app")
    assert w.sent == [] and a.book.get(o["id"])["status"] == "failed" and out["status"] == "executing"


def test_an_unknown_offer_is_never_placed_again(tmp_path):
    w, a, done = make_unknown(tmp_path)
    n = len(w.sent)
    for call in (lambda: a.approve(done["id"], "telegram"), lambda: a.reject(done["id"], "app")):
        with pytest.raises(Refused) as e:
            call()
        assert str(e.value) == S7
    r = a.review(done["id"])
    assert r["checks"] == [("status", False, S7)] and r["ok"] is False
    claimed, why = a.book.claim(done["id"], "app", "2026-12-14T10:00:00+05:30", limit=1e9)
    assert claimed is None and why == S7
    assert w.placed == [] and len(w.sent) == n and a.book.get(done["id"])["status"] == "unknown"


def test_an_unknown_offer_is_never_expired(tmp_path):
    w, a, done = make_unknown(tmp_path)
    w.now = MON_10 + timedelta(days=3)
    assert a.expire() == 0
    a.review(done["id"])
    assert a.book.get(done["id"])["status"] == "unknown"
    with pytest.raises(Refused, match="outcome is not known"):
        a.approve(done["id"], "app")


def test_a_clear_refusal_is_still_failed_with_todays_words(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    w.fail_with = RuntimeError("Groww said no")
    done = a.approve(o["id"], "app")
    assert done["status"] == "failed" and "Groww said no" in done["error"] and "NOT placed" in w.sent[-1]
    assert "reference" not in done and "lookups" not in done
    with pytest.raises(Refused, match="already failed"):
        a.approve(o["id"], "app")


def test_practice_failures_are_unchanged(tmp_path):
    w, a = make(tmp_path, mode="dry")
    o = a.make_offer(rec())
    w.fail_with = RuntimeError("x")
    done = a.approve(o["id"], "app")
    assert done["status"] == "failed" and "PRACTICE" in w.sent[-1] and "NOT placed" in w.sent[-1]


def test_a_placed_order_is_unchanged_and_finish_writes_the_same_fields(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec(notional=7_600))
    done = a.approve(o["id"], "app")
    assert done["status"] == "done" and done["filled"] == 18 and a.book.ledger("live")["ITC"]["qty"] == 18
    assert len(w.recorded) == 1 and len(w.sent) == 1 and "filled" in w.sent[0]


def test_finish_with_expect_only_changes_an_offer_in_that_status(tmp_path):
    w, a, done = make_unknown(tmp_path)
    order = {"status": "filled", "filled_quantity": 47, "average_fill_price": 420.0, "groww_order_id": "G1"}
    n = len(w.sent)
    assert a._finish(done, order, 420.0, ("placed",))["status"] == "unknown"        # not in expect: nothing is written
    assert a.book.get(done["id"])["status"] == "unknown" and a.book.ledger("live") == {}
    assert w.recorded == [] and len(w.sent) == n
    out = a._finish(done, order, 420.0, ("unknown",), found_later=True)
    assert out["status"] == "done" and out["found_later"] is True and a.book.ledger("live")["ITC"]["qty"] == 47


# ---------------------------------------------------------------- the money it holds, at every place that counts money
def test_an_unknown_buy_counts_against_the_budget_everywhere(tmp_path):
    w, a, done = make_unknown(tmp_path, notional=20_000)          # about 20,000 at work, not in the ledger
    est = done["est_value"]
    assert 19_000 < est <= 20_000 and a.book.used("live") == 0
    assert a.book.in_flight("live") == est and a.book.in_flight("dry") == 0
    # sizing: make_offer sizes from budget - used - in_flight
    lo.set_budget(tmp_path, 22_000, w.now)           # per-order limit 4,400; what is left is only 22,000 - est
    o = a.make_offer(rec(ticker="INFY", notional=20_000))
    assert o["qty"] == 1 and o["est_value"] <= 22_000 - est
    a.reject(o["id"], "app")
    # the review's budget check counts it and says so
    lo.set_budget(tmp_path, 100_000, w.now)
    big = a.make_offer(rec(ticker="INFY", notional=0))
    lo.set_budget(tmp_path, 20_000, w.now)
    budget = next(c for c in a.checks(a.book.get(big["id"]), 2500.0, w.now) if c[0] == "budget")
    assert budget[1] is False and "being placed, unfilled or not known" in budget[2]
    # claim (the atomic check at approval) refuses with today's text
    claimed, why = a.book.claim(big["id"], "app", "2026-12-14T10:00:00+05:30", limit=20_000)
    assert claimed is None and "does not fit this buy with the orders being placed right now" in why
    assert w.placed == []


def test_the_budget_row_is_unchanged_when_nothing_is_unknown(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    row = next(c for c in a.checks(o, 420.0, w.now) if c[0] == "budget")
    assert row[1] is True and row[2] == "₹0 at work + ₹9,660 against a budget of ₹100,000"


def test_an_unknown_buy_makes_the_next_approval_fail_on_the_budget_check(tmp_path):
    w, a, done = make_unknown(tmp_path, notional=20_000)
    lo.set_budget(tmp_path, 25_000, w.now)
    o = a.make_offer(rec(ticker="INFY", notional=0))           # sized to what is left
    lo.set_budget(tmp_path, 15_000, w.now)                     # lowered at once: the unknown buy alone is over it
    with pytest.raises(Refused, match="not known"):
        a.approve(o["id"], "app")
    assert w.placed == []


def test_an_unknown_sell_holds_no_budget_and_keeps_the_ledger(tmp_path):
    w, a, done = make_unknown(tmp_path, action="sell", notional=0)
    assert done["status"] == "unknown" and a.book.in_flight("live") == 0
    assert a.book.ledger("live")["ITC"]["qty"] == 40            # nothing is sold on paper until Groww says so


def test_an_unknown_offer_blocks_a_new_offer_for_the_same_stock_and_side_only(tmp_path):
    w, a, done = make_unknown(tmp_path, notional=5_000)
    with pytest.raises(Refused, match=f"already open \\(#{done['code']}\\)"):
        a.make_offer(rec(ticker="ITC", notional=5_000))
    assert a.make_offer(rec(ticker="TCS", notional=5_000))["symbol"] == "TCS"
    a.book.apply_fill("live", "ITC", "buy", 10, 100.0)
    assert a.make_offer(rec(action="sell", ticker="ITC", notional=0))["side"] == "sell"


def test_the_guard_looks_at_the_mode(tmp_path):
    w, a, done = make_unknown(tmp_path, notional=5_000)
    w2 = World()
    d = Approvals(tmp_path, w2.deps(), mode="dry", live_orders=True, require_review=False)
    assert d.make_offer(rec(ticker="ITC", notional=5_000))["mode"] == "dry"
    assert d.book.in_flight("dry") == 0 and d.book.in_flight("live") > 0


# ---------------------------------------------------------------- pruning, listing, restart
def _finished(a, w, n):
    w.prices["WIPRO"] = 300.0
    for i in range(n):
        o = a.make_offer(rec(ticker="WIPRO", notional=2_500))
        a.reject(o["id"], "app")
        w.now += timedelta(seconds=1)


def test_an_unknown_offer_is_never_pruned(tmp_path, monkeypatch):
    w, a, done = make_unknown(tmp_path)
    monkeypatch.setattr(lo, "KEEP_OFFERS", 3)
    _finished(a, w, 5)
    assert a.book.get(done["id"])["status"] == "unknown"
    assert len(a.book.load()["offers"]) <= 4


def test_pending_executing_and_placed_are_still_never_pruned(tmp_path, monkeypatch):
    w, a = make(tmp_path)
    ids = {}
    for st in ("pending", "executing", "placed"):
        o = a.make_offer(rec(ticker="TCS" if st == "pending" else "ITC", notional=2_500))
        ids[st] = o["id"]
        if st != "pending":
            a.book.update(o["id"], None, status=st, symbol=f"X{st}")        # a different stock each, so the next offer is not a duplicate
    monkeypatch.setattr(lo, "KEEP_OFFERS", 2)
    _finished(a, w, 5)
    assert all(a.book.get(i) is not None for i in ids.values())


def test_an_unknown_offer_stays_on_the_recent_list(tmp_path):
    w, a, done = make_unknown(tmp_path)
    w.now += timedelta(seconds=1)
    _finished(a, w, 20)
    recent = a.summary()["recent"]
    assert recent[0]["id"] == done["id"] and len(recent) == 15 and recent[1]["status"] == "rejected"


def test_every_unknown_offer_is_listed_even_past_fifteen(tmp_path):
    w, a = make(tmp_path)
    for i in range(17):
        sym = f"S{i}"
        w.prices[sym] = 100.0
        o = a.make_offer(rec(ticker=sym, notional=1_000))
        unknown_world(w)
        a.approve(o["id"], "app")
        w.now += timedelta(seconds=1)
    w.fail_with = None
    _finished(a, w, 3)
    recent = a.summary()["recent"]
    assert len(recent) == 17 and all(o["status"] == "unknown" for o in recent)


def test_unknown_survives_a_restart(tmp_path):
    w, a, done = make_unknown(tmp_path)
    b = Approvals(tmp_path, w.deps(), mode="live", live_orders=True, require_review=False)
    assert b.book.get(done["id"])["status"] == "unknown" and b.book.in_flight("live") == done["est_value"]
    assert b.summary()["recent"][0]["id"] == done["id"]
    with pytest.raises(Refused, match="outcome is not known"):
        b.approve(done["id"], "telegram")
    assert w.placed == []


def test_an_offers_file_written_before_this_change_loads_unchanged(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec(notional=7_600))
    a.approve(o["id"], "app")
    raw = json.loads((tmp_path / lo.OFFERS_FILE).read_text())
    assert all("reference" not in x and "lookups" not in x for x in raw["offers"].values())
    b = Approvals(tmp_path, w.deps(), mode="live", live_orders=True, require_review=False)
    s = b.summary()
    assert s["recent"][0]["status"] == "done" and s["used"] == 7_560.0 and b.book.in_flight("live") == 0


# ---------------------------------------------------------------- the words
def test_the_messages_for_unknown_and_found_never_call_it_not_placed():
    base = {"mode": "live", "side": "buy", "qty": 5, "symbol": "SAMPLEA", "code": "3F9A", "ref_price": 420.0}
    head = "BUY 5 × SAMPLEA (#3F9A)"
    s1 = result_text({**base, "status": "unknown", "reference": REF})
    assert s1 == (f"<b>{head}: outcome NOT KNOWN.</b> The order may have reached Groww. Check Groww now for BUY 5 × SAMPLEA "
                  f"(reference {REF}). It will not be sent again. The engine looks it up at Groww and tells you what it finds.")
    s2 = result_text({**base, "status": "unknown", "reference": REF, "gave_up_at": "x", "lookups": 30})
    assert s2 == (f"<b>{head}: outcome still NOT KNOWN</b> after 30 look-ups. Check Groww now (reference {REF}). If Groww has no "
                  "such order, run on the server: python -m trading_agent offer-outcome 3F9A --not-placed")
    assert "NOT placed" not in s1 and "NOT placed" not in s2 and "placed" not in s1
    found = {**base, "found_later": True, "order": {"groww_order_id": "G1"}}
    assert result_text({**found, "status": "done", "filled": 5, "fill_price": 420.0}) == f"<b>{head}: found at Groww: filled</b> 5 × 420.00 = ₹2,100."
    assert result_text({**found, "status": "placed"}) == (f"<b>{head}: found at Groww: placed</b>, not filled yet (order G1). "
                                                          "Check Groww for the fill.")
    assert "found at Groww" not in result_text({**base, "status": "placed", "order": {"groww_order_id": "G1"}})
    assert result_text({**base, "status": "placed", "order": {"groww_order_id": "G1"}}).endswith("I will tell you when it is.")


def test_an_unknown_offer_with_no_reference_still_reads_plainly():
    base = {"mode": "dry", "side": "sell", "qty": 1, "symbol": "X", "code": "AAAA", "ref_price": 1.0, "status": "unknown"}
    assert "PRACTICE SELL" in result_text(base) and "(reference ?)" in result_text(base)


def test_threads_cannot_both_win_an_unknown_offer(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    unknown_world(w)
    out = []
    ts = [threading.Thread(target=lambda: out.append(_try(a, o["id"]))) for _ in range(4)]
    for t in ts:
        t.start()
    for t in ts:
        t.join(5)
    assert sorted(x for x in out if x == "unknown") == ["unknown"] and len(w.sent) == 1


def _try(a, oid):
    try:
        return a.approve(oid, "app")["status"]
    except Refused as r:
        return f"refused: {r}"


def test_placing_counts_buys_in_flight_of_one_mode_and_leaves_out_the_excluded_one():
    def o(i, status, side="buy", mode="live", value=100.0, **kw):
        return {"id": i, "mode": mode, "side": side, "status": status, "est_value": value, **kw}
    d = {"offers": {x["id"]: x for x in (o("a", "executing"), o("b", "placed"), o("c", "unknown"), o("d", "unknown", side="sell"),
                                         o("e", "unknown", mode="dry"), o("f", "done"), o("g", "failed"), o("h", "pending"),
                                         o("i", "placed", filled=3), o("j", "unknown", value=7.0))}}
    assert lo.OfferBook.placing(d, "live") == 307.0
    assert lo.OfferBook.placing(d, "live", "c") == 207.0               # the offer being claimed is not counted against itself
    assert lo.OfferBook.placing(d, "dry") == 100.0


def test_an_order_found_while_another_process_marked_the_offer_unknown_does_not_overwrite_it(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec(notional=7_600))
    claimed, _ = a.book.claim(o["id"], "app", "2026-12-14T10:00:00+05:30")
    a.book.update(o["id"], ("executing",), status="unknown", reference=REF)
    a._finish(claimed, {"status": "filled", "filled_quantity": 18, "average_fill_price": 420.0}, 420.0, ("executing",))
    assert a.book.get(o["id"])["status"] == "unknown"                  # the status is not rewritten by a stale caller
    assert a.book.ledger("live")["ITC"]["qty"] == 18                   # but money that really went is never left out of the ledger


def test_the_recent_list_has_each_offer_once(tmp_path):
    w, a, done = make_unknown(tmp_path)
    w.now += timedelta(seconds=1)
    _finished(a, w, 2)
    ids = [o["id"] for o in a.summary()["recent"]]
    assert len(ids) == 3 and len(set(ids)) == 3 and ids[0] == done["id"]


def test_approve_never_rewrites_an_offer_that_became_unknown_while_its_order_was_being_placed(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec(notional=7_600))
    real = a.deps.place

    def place(offer, qty, ref):
        a.book.update(offer["id"], ("executing",), status="unknown", reference=REF)    # another process, meanwhile
        return real(offer, qty, ref)
    a.deps = Deps(**{**a.deps.__dict__, "place": place})
    a.approve(o["id"], "app")
    assert a.book.get(o["id"])["status"] == "unknown" and a.book.ledger("live")["ITC"]["qty"] == 18


def test_a_buy_being_placed_or_placed_and_unfilled_reduces_the_next_offers_size(tmp_path):
    for status in ("executing", "placed"):
        w, a = make(tmp_path / status)
        w.prices.update(INFY=1500.0, WIPRO=300.0)
        o = a.make_offer(rec(ticker="INFY", notional=0))
        a.book.update(o["id"], ("pending",), status=status)
        busy = o["est_value"]
        lo.set_budget(tmp_path / status, busy + 2_000, w.now)          # per-order limit is above what is left
        n = a.make_offer(rec(ticker="WIPRO", notional=20_000))
        assert n["est_value"] <= 2_000, status


def test_a_look_up_that_made_no_difference_still_reads_as_outcome_not_known():
    base = {"mode": "live", "side": "buy", "qty": 5, "symbol": "SAMPLEA", "code": "3F9A", "ref_price": 420.0,
            "status": "unknown", "reference": REF, "lookups": 7, "last_lookup_at": "2026-12-14T10:00:00+05:30"}
    text = result_text(base)
    assert "outcome NOT KNOWN." in text and "still NOT KNOWN" not in text and "look-ups" not in text


def test_a_lock_timeout_while_recording_an_unknown_outcome_still_tells_once_and_raises(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    unknown_world(w)
    real = a.book.update

    def update(oid, expect=None, **fields):
        if fields.get("status") == "unknown":
            raise TimeoutError("lock")
        return real(oid, expect, **fields)
    a.book.update = update                    # type: ignore[method-assign]
    with pytest.raises(TimeoutError):
        a.approve(o["id"], "app")
    assert len(w.sent) == 1 and "outcome NOT KNOWN" in w.sent[0] and REF in w.sent[0] and "NOT placed" not in w.sent[0]
    assert a.book.get(o["id"])["status"] == "executing" and a.book.in_flight("live") > 0      # still counted
    assert w.placed == [] and w.recorded == []
