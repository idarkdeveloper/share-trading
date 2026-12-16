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
                  "such order, run on the server: python -m trading_agent offer-outcome 3F9A --not-placed; if it was placed: "
                  "python -m trading_agent offer-outcome 3F9A --placed QTY PRICE")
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
                                         o("i", "placed", filled=3, qty=10), o("j", "unknown", value=7.0))}}
    assert lo.OfferBook.placing(d, "live") == 307.0 + 70.0              # i: part filled, its unfilled 7 of 10 still counts
    assert lo.OfferBook.placing(d, "live", "c") == 207.0 + 70.0        # the offer being claimed is not counted against itself
    assert lo.OfferBook.placing(d, "dry") == 100.0


def test_an_order_found_while_another_process_marked_the_offer_unknown_does_not_overwrite_it(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec(notional=7_600))
    claimed, _ = a.book.claim(o["id"], "app", "2026-12-14T10:00:00+05:30")
    a.book.update(o["id"], ("executing",), status="unknown", reference=REF)
    a._finish(claimed, {"status": "filled", "filled_quantity": 18, "average_fill_price": 420.0}, 420.0, ("executing",))
    assert a.book.get(o["id"])["status"] == "unknown"                  # the status is not rewritten by a stale caller
    assert a.book.ledger("live") == {} and a.book.in_flight("live") > 0   # no second, separate ledger write: the offer stays counted, and an alert is sent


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
    assert a.book.get(o["id"])["status"] == "unknown" and a.book.ledger("live") == {} and len(w.sent) == 1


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


# =================================================================== finding out (read-only) and the owner's way out
def found(oid_status="filled", gid="GFOUND1", filled=47, price=419.5, order_status=None):
    names = {"filled": "EXECUTED", "open": "OPEN", "failed": "REJECTED"}
    return {"groww_order_id": gid, "order_status": order_status or names[oid_status], "status": oid_status,
            "filled_quantity": filled if oid_status == "filled" else 0, "average_fill_price": price if oid_status == "filled" else None}


def unknown_offer(tmp_path, **kw):
    w, a, done = make_unknown(tmp_path, **kw)
    w.sent.clear()
    return w, a, done


def test_found_open_becomes_placed_records_it_and_tells_once(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = found("open")
    assert a.resolve_unknown() == 0
    o = a.book.get(done["id"])
    assert o["status"] == "placed" and o["found_later"] is True and o["error"] is None
    assert len(w.sent) == 1 and "found at Groww: placed" in w.sent[0] and "Check Groww for the fill." in w.sent[0]
    assert "NOT placed" not in w.sent[0] and w.recorded == [(done["code"], "open")] and w.placed == []
    assert a.book.in_flight("live") == done["est_value"]                    # still counted: placed, not filled


def test_found_filled_becomes_done_and_fills_the_ledger_once(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = found("filled", filled=47, price=419.5)
    a.resolve_unknown()
    o = a.book.get(done["id"])
    assert o["status"] == "done" and o["filled"] == 47 and o["found_later"] is True
    assert a.book.ledger("live")["ITC"] == {"qty": 47, "cost": round(47 * 419.5, 2)} and a.book.in_flight("live") == 0
    assert len(w.sent) == 1 and "found at Groww: filled" in w.sent[0]
    n = len(w.lookup_calls)
    a.resolve_unknown(force=True)                                             # nothing is unknown any more
    assert a.book.ledger("live")["ITC"]["qty"] == 47 and len(w.sent) == 1 and len(w.recorded) == 1 and len(w.lookup_calls) == n


def test_the_fill_comes_from_the_status_read_when_there_is_one(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = found("open", gid="G9")
    w.statuses["G9"] = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": 47, "average_fill_price": 420.0}
    a.resolve_unknown()
    assert a.book.get(done["id"])["status"] == "done" and a.book.ledger("live")["ITC"]["qty"] == 47


def test_found_rejected_is_failed_with_the_found_at_groww_words_and_frees_the_money(tmp_path):
    """Groww itself says it rejected the order and nothing filled: that is a definite 'not placed', worded as found at Groww."""
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = found("failed")
    a.resolve_unknown()
    o = a.book.get(done["id"])
    assert o["status"] == "failed" and "REJECTED" in o["error"] and a.book.ledger("live") == {} and a.book.in_flight("live") == 0
    assert len(w.sent) == 1 and "found at Groww: NOT placed" in w.sent[0] and "REJECTED" in w.sent[0]
    assert a.make_offer(rec(ticker="ITC", notional=5_000))["symbol"] == "ITC"      # the stock and side are free again


def test_not_found_or_an_error_stays_unknown_and_counts(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    assert a.resolve_unknown() == 1
    w.now += timedelta(seconds=61)
    w.lookup_error = requests.ConnectionError("down")
    assert a.resolve_unknown() == 1
    o = a.book.get(done["id"])
    assert o["status"] == "unknown" and o["lookups"] == 2 and w.sent == [] and a.book.in_flight("live") == done["est_value"]
    assert a.book.ledger("live") == {} and w.placed == []


def test_lookups_are_spaced_and_stop_after_30_with_one_message(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    a.resolve_unknown()
    a.resolve_unknown()                                                        # the same minute: no second look-up
    assert len(w.lookup_calls) == 1
    w.now += timedelta(seconds=59)
    a.resolve_unknown()
    assert len(w.lookup_calls) == 1
    for i in range(29):
        w.now += timedelta(seconds=60)
        a.resolve_unknown()
        assert len(w.sent) == (1 if i == 28 else 0), i
    assert len(w.lookup_calls) == 30 and a.book.get(done["id"])["lookups"] == 30
    assert "still NOT KNOWN" in w.sent[0] and "30 look-ups" in w.sent[0] and "offer-outcome" in w.sent[0]
    assert a.book.get(done["id"])["gave_up_at"]
    w.now += timedelta(seconds=600)
    a.resolve_unknown()
    assert len(w.lookup_calls) == 30 and len(w.sent) == 1                      # the 31st minute: nothing
    a.resolve_unknown(force=True)                                              # the owner's command still looks
    assert len(w.lookup_calls) == 31 and len(w.sent) == 1 and a.book.get(done["id"])["status"] == "unknown"
    assert a.book.in_flight("live") == done["est_value"]                       # still holding the money, still blocking


def test_the_gap_is_exactly_sixty_seconds(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    a.resolve_unknown()
    w.now += timedelta(seconds=lo.LOOKUP_GAP_S - 0.5)
    a.resolve_unknown()
    assert len(w.lookup_calls) == 1
    w.now += timedelta(seconds=0.5)
    a.resolve_unknown()
    assert len(w.lookup_calls) == 2


def test_restart_continues_the_count_and_never_repeats_a_message(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    for _ in range(20):
        a.resolve_unknown()
        w.now += timedelta(seconds=61)
    b = Approvals(tmp_path, w.deps(), mode="live", live_orders=True, require_review=False)       # a restart
    for _ in range(20):
        b.resolve_unknown()
        w.now += timedelta(seconds=61)
    assert len(w.lookup_calls) == 30 and len(w.sent) == 1
    c = Approvals(tmp_path, w.deps(), mode="live", live_orders=True, require_review=False)
    c.resolve_unknown()
    assert len(w.lookup_calls) == 30 and len(w.sent) == 1


def test_two_resolvers_tell_once(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    b = Approvals(tmp_path, w.deps(), mode="live", live_orders=True, require_review=False)
    w.lookups[done["id"]] = found("filled")
    barrier = threading.Barrier(2, timeout=5)
    real = w._lookup

    def lookup(oid):
        out = real(oid)
        barrier.wait()                         # both have found it before either writes
        return out
    for x in (a, b):
        x.deps = Deps(**{**x.deps.__dict__, "lookup": lookup})
    ts = [threading.Thread(target=x.resolve_unknown, kwargs={"force": True}) for x in (a, b)]
    for t in ts:
        t.start()
    for t in ts:
        t.join(10)
    assert a.book.get(done["id"])["status"] == "done" and a.book.ledger("live")["ITC"]["qty"] == 47
    assert len(w.sent) == 1 and len(w.recorded) == 1


def test_without_force_two_processes_cannot_both_take_the_same_look_up(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    b = Approvals(tmp_path, w.deps(), mode="live", live_orders=True, require_review=False)
    barrier = threading.Barrier(2, timeout=5)
    ts = [threading.Thread(target=lambda x=x: (barrier.wait(), x.resolve_unknown())) for x in (a, b)]
    for t in ts:
        t.start()
    for t in ts:
        t.join(10)
    assert len(w.lookup_calls) == 1 and a.book.get(done["id"])["lookups"] == 1


def test_one_unknown_offer_does_not_stop_other_trading(tmp_path):
    w, a, done = unknown_offer(tmp_path, ticker="ITC")
    o = a.make_offer(rec(ticker="TCS", notional=5_000))
    assert a.review(o["id"])["ok"] is True
    assert a.approve(o["id"], "app")["status"] == "done"


def test_mark_not_placed_frees_the_budget_and_tells_once(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    out = a.mark_not_placed(done["id"], "cli")
    assert out["status"] == "failed" and out["resolved_by"] == "cli"
    assert out["error"] == "You checked Groww and marked it not placed (offer-outcome). Its budget is free again."
    assert len(w.sent) == 1 and "NOT placed" in w.sent[0] and a.book.in_flight("live") == 0
    with pytest.raises(Refused, match="already failed"):
        a.mark_not_placed(done["id"], "cli")
    assert len(w.sent) == 1
    pending = a.make_offer(rec(ticker="TCS", notional=5_000))
    with pytest.raises(Refused, match="already pending"):
        a.mark_not_placed(pending["id"], "cli")
    with pytest.raises(Refused, match="No such offer"):
        a.mark_not_placed("nosuchoffer1", "cli")
    assert a.make_offer(rec(ticker="ITC", notional=5_000))["symbol"] == "ITC"      # the stock and side are free again


def test_mark_placed_records_the_fill_through_the_same_code_and_sends_nothing_to_groww(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    out = a.mark_placed(done["id"], done["qty"], 421.25, "cli")
    assert out["status"] == "done" and out["filled"] == done["qty"] and out["resolved_by"] == "cli" and out["error"] is None
    assert a.book.ledger("live")["ITC"] == {"qty": done["qty"], "cost": round(done["qty"] * 421.25, 2)}
    assert len(w.sent) == 1 and "recorded by you" in w.sent[0] and "NOT placed" not in w.sent[0]
    assert len(w.recorded) == 1 and w.placed == [] and w.lookup_calls == []
    with pytest.raises(Refused, match="already done"):
        a.mark_placed(done["id"], 1, 421.25, "cli")
    assert a.book.ledger("live")["ITC"]["qty"] == done["qty"] and len(w.sent) == 1


def test_mark_placed_part_of_it(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    a.mark_placed(done["id"], 10, 400.0, "cli")
    o = a.book.get(done["id"])
    assert o["status"] == "done" and o["filled"] == 10 and a.book.ledger("live")["ITC"]["qty"] == 10
    assert "part: 10 of" in w.sent[0]


@pytest.mark.parametrize("qty, price", [(0, 400.0), (-1, 400.0), (1.5, 400.0), (10_000, 400.0), (float("nan"), 400.0), (True, 400.0),
                                        ("5", 400.0), (5, 0), (5, -3.0), (5, float("nan")), (5, float("inf")), (5, True), (5, "x")])
def test_mark_placed_refuses_a_bad_quantity_or_price(tmp_path, qty, price):
    w, a, done = unknown_offer(tmp_path)
    with pytest.raises(Refused):
        a.mark_placed(done["id"], qty, price, "cli")
    assert a.book.get(done["id"])["status"] == "unknown" and a.book.ledger("live") == {} and w.sent == []


def test_mark_placed_accepts_the_whole_quantity_and_one_share(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    a.mark_placed(done["id"], 1, 0.01, "cli", price_checked=True)
    assert a.book.get(done["id"])["filled"] == 1


def test_the_owners_commands_and_the_look_up_are_refused_while_halted(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.halt = "HALT is set (kill switch)"
    w.lookups[done["id"]] = found("filled")
    assert a.resolve_unknown(force=True) == 0 and w.lookup_calls == []
    with pytest.raises(Refused, match="HALT"):
        a.mark_not_placed(done["id"], "cli")
    with pytest.raises(Refused, match="HALT"):
        a.mark_placed(done["id"], 1, 400.0, "cli")
    assert a.book.get(done["id"])["status"] == "unknown" and w.sent == []


def test_practice_offers_are_never_looked_up(tmp_path):
    w = World()
    d = Approvals(tmp_path, Deps(**{**w.deps().__dict__, "lookup": None}), mode="dry", live_orders=True, require_review=False)
    o = d.make_offer(rec())
    w.fail_with = RuntimeError("x")
    d.approve(o["id"], "app")
    d.book.update(o["id"], None, status="unknown")
    assert d.resolve_unknown(force=True) == 0 and w.lookup_calls == []


def test_a_live_look_up_never_touches_a_practice_offer(tmp_path):
    w = World()
    a = Approvals(tmp_path, w.deps(), mode="live", live_orders=True, require_review=False)
    d = Approvals(tmp_path, w.deps(), mode="dry", live_orders=True, require_review=False)
    o = d.make_offer(rec())
    d.book.update(o["id"], None, status="unknown")
    assert a.resolve_unknown(force=True) == 0 and w.lookup_calls == []


def test_resolution_and_the_owners_commands_never_place_anything(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    def forbidden(*args, **kw):
        raise AssertionError("an order was sent")
    a.deps = Deps(**{**a.deps.__dict__, "place": forbidden})
    for result in (found("open"), {}, found("filled"), found("failed")):
        w.lookups[done["id"]] = result
        a.resolve_unknown(force=True)
        a.book.update(done["id"], None, status="unknown")
    w.lookup_error = RuntimeError("x")
    a.resolve_unknown(force=True)
    w.lookup_error = None
    a.mark_not_placed(done["id"], "cli")
    assert w.placed == []


def test_resolve_ignores_offers_that_are_not_unknown_and_never_moves_executing(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    claimed, _ = a.book.claim(o["id"], "app", "2026-12-14T10:00:00+05:30")
    w.lookups[o["id"]] = found("filled")
    assert a.resolve_unknown(force=True) == 0 and w.lookup_calls == []
    assert a.book.get(o["id"])["status"] == "executing"
    with pytest.raises(Refused, match="already executing"):
        a.mark_not_placed(o["id"], "cli")
    with pytest.raises(Refused, match="already executing"):
        a.mark_placed(o["id"], 1, 400.0, "cli")
    assert a.book.take_lookup(o["id"], w.now, force=True) is None
    assert a.book.give_up(o["id"], w.now) is None


def test_no_lookup_dependency_means_nothing_to_do(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    a.deps = Deps(**{**a.deps.__dict__, "lookup": None})
    assert a.resolve_unknown(force=True) == 0 and a.book.get(done["id"])["lookups"] == 0


# ---- the race the review found: the owner marks it not placed while a look-up has just found it ------------------------
def test_found_at_groww_after_it_was_marked_not_placed_is_alerted_and_counted_again(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = found("filled")
    entered, release = threading.Event(), threading.Event()
    real = w._lookup

    def lookup(oid):
        out = real(oid)
        entered.set()
        assert release.wait(5)                 # the resolver holds its answer while the owner acts
        return out
    r = Approvals(tmp_path, Deps(**{**w.deps().__dict__, "lookup": lookup}), mode="live", live_orders=True, require_review=False)
    t = threading.Thread(target=r.resolve_unknown, kwargs={"force": True})
    t.start()
    assert entered.wait(5)
    a.mark_not_placed(done["id"], "cli")       # wins the compare-and-set first
    assert a.book.get(done["id"])["status"] == "failed" and a.book.in_flight("live") == 0
    release.set()
    t.join(10)
    o = a.book.get(done["id"])
    assert o["status"] == "done" and o["late_found"] is True and o["error"] == "Found at Groww after it was marked not placed. Check Groww now."      # counted again
    assert a.book.ledger("live")["ITC"]["qty"] == 47                                       # filled exactly once
    assert len(w.sent) == 2 and "NOT placed" in w.sent[0]
    assert "found at Groww AFTER it was marked not placed" in w.sent[1] and "Check Groww now" in w.sent[1] and REF in w.sent[1]
    assert len(w.recorded) == 1
    r.resolve_unknown(force=True)
    assert len(w.sent) == 2 and a.book.ledger("live")["ITC"]["qty"] == 47                  # idempotent


def test_found_open_after_it_was_marked_not_placed_counts_the_money_again(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = found("open")
    a.mark_not_placed(done["id"], "cli")
    w.sent.clear()
    o = a.book.get(done["id"])
    a._finish(o, {**found("open"), "symbol": "ITC", "side": "buy", "qty": done["qty"]}, 420.0, ("unknown",), found_later=True)
    now = a.book.get(done["id"])
    assert now["status"] == "placed" and a.book.in_flight("live") == done["est_value"]
    assert len(w.sent) == 1 and "AFTER it was marked not placed" in w.sent[0]


def test_a_failed_offer_is_never_reopened_by_a_look_up_that_finds_nothing_or_a_rejection(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    a.mark_not_placed(done["id"], "cli")
    w.sent.clear()
    o = a.book.get(done["id"])
    a._finish(o, {**found("failed"), "symbol": "ITC", "side": "buy", "qty": done["qty"]}, 420.0, ("unknown",), found_later=True)
    assert a.book.get(done["id"])["status"] == "failed" and w.sent == [] and a.book.in_flight("live") == 0


def test_a_failed_offer_that_failed_for_another_reason_is_never_reopened(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    w.fail_with = RuntimeError("Groww said no")
    failed = a.approve(o["id"], "app")
    w.sent.clear()
    a._finish(failed, {**found("filled"), "symbol": "ITC", "side": "buy", "qty": 1}, 420.0, ("unknown",), found_later=True)
    assert a.book.get(o["id"])["status"] == "failed" and w.sent == [] and a.book.ledger("live") == {}


def test_owner_marking_after_the_look_up_found_it_is_refused(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = found("filled")
    a.resolve_unknown(force=True)
    with pytest.raises(Refused, match="already done"):
        a.mark_not_placed(done["id"], "cli")
    with pytest.raises(Refused, match="already done"):
        a.mark_placed(done["id"], 1, 400.0, "cli")
    assert a.book.ledger("live")["ITC"]["qty"] == 47


def test_mark_placed_that_loses_the_race_says_so_and_changes_nothing(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    stale = a.book.get(done["id"])
    a.mark_not_placed(done["id"], "cli")                      # another process got there first
    w.sent.clear()
    a._owner_may_act = lambda oid: stale                      # type: ignore[method-assign]
    with pytest.raises(Refused, match="already failed"):
        a.mark_placed(done["id"], 5, 400.0, "cli")
    assert a.book.get(done["id"])["status"] == "failed" and a.book.ledger("live") == {} and w.sent == [] and w.recorded == []
