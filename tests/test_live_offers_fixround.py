"""Fix round for the look-up of an order whose outcome is not known: a found answer is used only when it is complete and is
this offer's own order; a failed read never stands for 'open'; the unfilled rest of a part-filled order stays counted."""
from datetime import timedelta

import pytest
import requests

from trading_agent import live_offers as lo
from trading_agent.live_offers import Approvals, Deps, Refused

from .test_live_offers import make, rec
from .test_live_offers_unknown import REF, found, unknown_offer


def failed_read():
    """What GrowwBroker.confirm_order returns when its status GET failed (it swallows the error)."""
    return {"groww_order_id": "GFOUND1", "order_status": None, "filled_quantity": 0.0, "average_fill_price": None,
            "remark": "timed out", "status": "open"}


# ---------------------------------------------------------------- I1: a failed status read must not decide
@pytest.mark.parametrize("first, status", [("filled", None), ("failed", None), ("open", None)])
def test_a_failed_status_read_never_overrides_a_found_answer_and_leaves_the_offer_unknown(tmp_path, first, status):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = found(first)
    w.statuses["GFOUND1"] = failed_read()
    assert a.resolve_unknown() == 1
    o = a.book.get(done["id"])
    assert o["status"] == "unknown" and o["lookups"] == 1 and a.book.ledger("live") == {}
    assert w.sent == [] and w.recorded == [] and a.book.in_flight("live") == done["est_value"]
    w.now += timedelta(seconds=61)                                  # the next minute the read works: it resolves
    w.statuses["GFOUND1"] = {"status": first, "order_status": {"filled": "EXECUTED", "failed": "REJECTED", "open": "OPEN"}[first],
                             "filled_quantity": 47 if first == "filled" else 0, "average_fill_price": 419.5 if first == "filled" else None}
    a.resolve_unknown()
    assert a.book.get(done["id"])["status"] == {"filled": "done", "failed": "failed", "open": "placed"}[first]
    assert len(w.sent) == 1


def test_a_status_read_that_raises_leaves_the_offer_unknown(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = found("filled")
    a.deps = Deps(**{**a.deps.__dict__, "status": lambda oid: (_ for _ in ()).throw(requests.Timeout("t"))})
    a.resolve_unknown()
    assert a.book.get(done["id"])["status"] == "unknown" and a.book.ledger("live") == {} and w.sent == []


def test_a_found_filled_sell_with_a_failed_status_read_stays_unknown(tmp_path):
    w, a, done = unknown_offer(tmp_path, action="sell", notional=0)
    w.lookups[done["id"]] = found("filled", filled=done["qty"])
    w.statuses["GFOUND1"] = failed_read()
    a.resolve_unknown()
    assert a.book.get(done["id"])["status"] == "unknown" and a.book.ledger("live")["ITC"]["qty"] == 40 and w.sent == []


def test_a_filled_answer_without_its_fill_price_stays_unknown(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = {**found("filled"), "average_fill_price": None}
    w.statuses["GFOUND1"] = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": 47, "average_fill_price": None}
    a.resolve_unknown()
    assert a.book.get(done["id"])["status"] == "unknown" and a.book.ledger("live") == {} and w.sent == []   # silent: nothing is wrong yet
    w.lookups[done["id"]] = {**found("filled"), "filled_quantity": None, "average_fill_price": None}
    w.statuses["GFOUND1"] = {"status": "filled", "order_status": "EXECUTED"}
    w.now += timedelta(seconds=61)
    a.resolve_unknown()
    assert a.book.get(done["id"])["status"] == "unknown" and a.book.ledger("live") == {}


# ---------------------------------------------------------------- I2: the unfilled rest of a placed buy is still money at work
def _part_filled_placed(tmp_path, filled=7):
    w, a, done = unknown_offer(tmp_path, notional=20_000)
    w.lookups[done["id"]] = found("open")
    w.statuses["GFOUND1"] = {"status": "open", "order_status": "OPEN", "filled_quantity": filled, "average_fill_price": 420.0}
    a.resolve_unknown()
    return w, a, a.book.get(done["id"])


def test_found_open_part_filled_keeps_the_unfilled_rest_in_the_budget(tmp_path):
    w, a, o = _part_filled_placed(tmp_path)
    assert o["status"] == "placed" and o["filled"] == 7
    rest = round(o["est_value"] * (o["qty"] - 7) / o["qty"], 2)
    assert a.book.in_flight("live") == pytest.approx(rest) and a.book.used("live") == 7 * 420.0


def test_a_placed_buy_with_nothing_filled_counts_in_full_and_a_fully_filled_one_not_at_all(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    a.book.update(done["id"], None, status="placed")
    assert a.book.in_flight("live") == done["est_value"]
    a.book.update(done["id"], None, filled=done["qty"])
    assert a.book.in_flight("live") == 0


def test_every_accounting_site_counts_the_rest_of_a_part_filled_placed_buy(tmp_path):
    w, a, o = _part_filled_placed(tmp_path)
    rest = o["est_value"] * (o["qty"] - 7) / o["qty"]
    used = a.book.used("live")
    assert lo.OfferBook.placing(a.book.load(), "live") == pytest.approx(rest)                         # placing()
    w.prices["INFY"] = 1500.0
    lo.set_budget(tmp_path, used + rest + 1_490.0, w.now)                                              # one share short of room
    with pytest.raises(Refused, match="budget is used up"):
        a.make_offer(rec(ticker="INFY", notional=20_000))                                              # sizing: make_offer
    lo.set_budget(tmp_path, used + rest + 1_500.0, w.now)                                             # a raise: after 10 minutes
    w.now += timedelta(seconds=lo.RAISE_DELAY_S + 1)
    n = a.make_offer(rec(ticker="INFY", notional=20_000))
    assert n["qty"] == 1
    lo.set_budget(tmp_path, used + rest + 1_490.0, w.now)                                             # lowered at once
    claimed, why = a.book.claim(n["id"], "app", "2026-12-14T10:00:00+05:30", limit=used + rest + 1_490.0)
    assert claimed is None and "does not fit" in why                                                   # claim
    row = next(c for c in a.checks(a.book.get(n["id"]), 1500.0, w.now) if c[0] == "budget")
    assert row[1] is False and "being placed, unfilled or not known" in row[2]                       # the review's budget row


def test_sizing_leaves_out_the_rest_of_a_part_filled_buy(tmp_path):
    w, a, o = _part_filled_placed(tmp_path)
    w.prices["INFY"] = 100.0
    room = 100_000.0 - a.book.used("live") - a.book.in_flight("live")
    lo.set_budget(tmp_path, 100_000.0, w.now)
    n = a.make_offer(rec(ticker="INFY", notional=0))
    assert n["est_value"] <= room


# ---------------------------------------------------------------- I3: a found order must be this offer's order
MISMATCHES = [
    ("reference", {"order_reference_id": "AP-ZZZZZZZZZZZZ"}),
    ("symbol", {"trading_symbol": "TCS"}),
    ("side", {"transaction_type": "SELL"}),
    ("too many filled", {"filled_quantity": 500}),
    ("negative filled", {"filled_quantity": -1}),
    ("nan filled", {"filled_quantity": float("nan")}),
    ("text filled", {"filled_quantity": "many"}),
    ("zero price", {"average_fill_price": 0}),
    ("nan price", {"average_fill_price": float("nan")}),
    ("negative price", {"average_fill_price": -5.0}),
]


@pytest.mark.parametrize("name, change", MISMATCHES, ids=[m[0] for m in MISMATCHES])
def test_a_found_order_that_is_not_this_offers_is_never_recorded_and_alerts_once(tmp_path, name, change):
    w, a, done = unknown_offer(tmp_path)
    base = {**found("filled"), "order_reference_id": done["reference"], "trading_symbol": "ITC", "transaction_type": "BUY"}
    w.lookups[done["id"]] = {**base, **change}
    w.statuses["GFOUND1"] = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": 47, "average_fill_price": 419.5, **change}
    for _ in range(3):
        a.resolve_unknown()
        w.now += timedelta(seconds=61)
    o = a.book.get(done["id"])
    assert o["status"] == "unknown" and a.book.ledger("live") == {} and w.recorded == [] and o["lookups"] == 3
    assert len(w.sent) == 1 and "does not match this offer" in w.sent[0] and "Check Groww now" in w.sent[0] and done["reference"] in w.sent[0]
    assert "NOT placed" not in w.sent[0] and a.book.in_flight("live") == done["est_value"]


def test_a_matching_order_with_every_field_present_is_recorded(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = {**found("filled"), "order_reference_id": done["reference"], "trading_symbol": "ITC", "transaction_type": "BUY"}
    a.resolve_unknown()
    assert a.book.get(done["id"])["status"] == "done" and len(w.sent) == 1 and "does not match" not in w.sent[0]


def test_the_wrong_order_never_counts_as_a_found_one_for_a_sell_either(tmp_path):
    w, a, done = unknown_offer(tmp_path, action="sell", notional=0)
    w.lookups[done["id"]] = {**found("filled", filled=done["qty"]), "transaction_type": "BUY"}
    a.resolve_unknown()
    assert a.book.get(done["id"])["status"] == "unknown" and a.book.ledger("live")["ITC"]["qty"] == 40


# ---------------------------------------------------------------- I4: what a look-up reports
def test_resolve_reports_found_not_found_and_error_per_offer(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    a.resolve_unknown(force=True)
    assert a.results[done["id"]]["kind"] == "not_found"
    w.lookup_error = requests.ReadTimeout("t")
    a.resolve_unknown(force=True)
    assert a.results[done["id"]] == {"kind": "error", "detail": "ReadTimeout"}
    w.lookup_error = None
    w.lookups[done["id"]] = found("filled")
    a.resolve_unknown(force=True)
    assert a.results[done["id"]]["kind"] == "found" and "done" in a.results[done["id"]]["detail"]


def test_a_failed_status_read_or_a_mismatch_is_reported_as_an_answer_that_cannot_be_used(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = found("filled")
    w.statuses["GFOUND1"] = failed_read()
    a.resolve_unknown(force=True)
    assert a.results[done["id"]]["kind"] == "incomplete"
    w.lookups[done["id"]] = {**found("filled"), "trading_symbol": "TCS"}
    w.statuses["GFOUND1"] = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": 47, "average_fill_price": 1.0}
    a.resolve_unknown(force=True)
    assert a.results[done["id"]]["kind"] == "mismatch"


# ---------------------------------------------------------------- minors
def test_the_summary_message_is_not_lost_if_the_30th_process_died_before_stamping(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    a.book.update(done["id"], ("unknown",), lookups=lo.MAX_LOOKUPS)            # the 30th look-up counted, its process died
    a.resolve_unknown(force=True)
    assert len(w.sent) == 1 and "still NOT KNOWN" in w.sent[0]
    a.resolve_unknown(force=True)
    assert len(w.sent) == 1


def test_the_still_not_known_message_names_both_commands(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    a.book.update(done["id"], ("unknown",), lookups=lo.MAX_LOOKUPS - 1)
    a.resolve_unknown(force=True)
    s = w.sent[0]
    assert f"offer-outcome {done['code']} --not-placed" in s and f"offer-outcome {done['code']} --placed QTY PRICE" in s


def test_mark_not_placed_does_not_overwrite_a_result_written_between_the_check_and_the_update(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    stale = a.book.get(done["id"])
    real_check = a._owner_may_act

    def check(oid):
        out = real_check(oid)
        a.book.update(oid, ("unknown",), status="done", filled=47)             # a resolver writes its result right here
        return out
    a._owner_may_act = check                                                    # type: ignore[method-assign]
    with pytest.raises(Refused, match="already done"):
        a.mark_not_placed(done["id"], "cli")
    assert a.book.get(done["id"])["status"] == "done" and stale["status"] == "unknown" and w.sent == []


def test_only_looks_up_the_one_offer_asked_for(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.prices["INFY"] = 1500.0
    o2 = a.make_offer(rec(ticker="INFY", notional=3_000))
    from trading_agent.broker import OrderOutcomeUnknown
    w.fail_with = OrderOutcomeUnknown("AP-" + o2["id"].upper(), requests.ReadTimeout("x"))
    a.approve(o2["id"], "app")
    w.lookup_calls.clear()
    a.resolve_unknown(force=True, only=done["id"])
    assert w.lookup_calls == [done["id"]] and a.book.get(o2["id"])["lookups"] == 0


def test_the_owner_cannot_act_on_a_practice_offer_from_the_live_engine(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    d = Approvals(tmp_path, w.deps(), mode="dry", live_orders=True, require_review=False)
    o = d.make_offer(rec(ticker="TCS", notional=3_000))
    d.book.update(o["id"], None, status="unknown")
    with pytest.raises(Refused, match="No such offer"):
        a.mark_not_placed(o["id"], "cli")
    with pytest.raises(Refused, match="No such offer"):
        a.mark_placed(o["id"], 1, 2500.0, "cli")


def test_one_offer_is_looked_up_per_call_oldest_first(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.prices["INFY"] = 1500.0
    from trading_agent.broker import OrderOutcomeUnknown
    o2 = a.make_offer(rec(ticker="INFY", notional=3_000))
    w.fail_with = OrderOutcomeUnknown("AP-" + o2["id"].upper(), requests.ReadTimeout("x"))
    a.approve(o2["id"], "app")
    w.lookup_calls.clear()
    a.resolve_unknown(limit=1)
    a.resolve_unknown(limit=1)
    a.resolve_unknown(limit=1)                       # the same minute: both have been looked up once, nothing more
    assert sorted(w.lookup_calls) == sorted([done["id"], o2["id"]])
    w.now += timedelta(seconds=61)
    w.lookup_calls.clear()
    first = a.book.get(done["id"])["last_lookup_at"] <= a.book.get(o2["id"])["last_lookup_at"]
    a.resolve_unknown(limit=1)
    assert len(w.lookup_calls) == 1 and w.lookup_calls[0] == (done["id"] if first else o2["id"])


def test_a_price_far_from_the_offers_needs_the_owner_to_say_it_was_checked(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    ref = done["ref_price"]
    with pytest.raises(Refused, match="price-checked"):
        a.mark_placed(done["id"], 5, ref * 1.25, "cli")
    with pytest.raises(Refused, match="price-checked"):
        a.mark_placed(done["id"], 5, ref * 0.7, "cli")
    assert a.book.get(done["id"])["status"] == "unknown"
    a.mark_placed(done["id"], 5, ref * 1.19, "cli")                       # within 20 percent: accepted
    assert a.book.get(done["id"])["status"] == "done"
    w2, a2, d2 = unknown_offer(tmp_path / "x")
    a2.mark_placed(d2["id"], 5, d2["ref_price"] * 1.25, "cli", price_checked=True)
    assert a2.book.get(d2["id"])["status"] == "done"


def test_the_message_after_a_lock_timeout_does_not_promise_a_look_up(tmp_path):
    from trading_agent.broker import OrderOutcomeUnknown
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    w.fail_with = OrderOutcomeUnknown(REF, requests.ReadTimeout("x"))
    real = a.book.update

    def update(oid, expect=None, **fields):
        if fields.get("status") == "unknown":
            raise TimeoutError("lock")
        return real(oid, expect, **fields)
    a.book.update = update                    # type: ignore[method-assign]
    with pytest.raises(TimeoutError):
        a.approve(o["id"], "app")
    s = w.sent[0]
    assert "NOT KNOWN" in s and "could not record it" in s and "Check Groww now" in s and REF in s
    assert "looks it up" not in s and "NOT placed" not in s
    w2, a2, done = unknown_offer(tmp_path / "n")                            # the normal case is unchanged
    assert "tells you what it finds" in lo.result_text(a2.book.get(done["id"]))


# ---------------------------------------------------------------- M6: the owner said placed, Groww later says otherwise
def test_a_contradicting_answer_after_the_owner_recorded_it_alerts_once_and_changes_nothing(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    a.mark_placed(done["id"], done["qty"], done["ref_price"], "cli")
    w.sent.clear()
    stale = {**a.book.get(done["id"]), "status": "unknown"}
    for filled, kind in ((5, "filled"), (0, "failed")):
        order = {**found(kind, filled=filled), "symbol": "ITC", "side": "buy", "qty": done["qty"]}
        for _ in range(2):
            a._finish(stale, order, 420.0, ("unknown",), found_later=True)
    after = a.book.get(done["id"])
    assert after["status"] == "done" and after["filled"] == done["qty"] and a.book.ledger("live")["ITC"]["qty"] == done["qty"]
    assert len(w.sent) == 1 and "differs from what you recorded" in w.sent[0] and "Nothing was changed" in w.sent[0]


def test_an_agreeing_answer_after_the_owner_recorded_it_is_silent(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    a.mark_placed(done["id"], done["qty"], done["ref_price"], "cli")
    w.sent.clear()
    stale = {**a.book.get(done["id"]), "status": "unknown"}
    a._finish(stale, {**found("filled", filled=done["qty"]), "symbol": "ITC", "side": "buy", "qty": done["qty"]}, 420.0, ("unknown",),
              found_later=True)
    assert w.sent == [] and a.book.ledger("live")["ITC"]["qty"] == done["qty"]


def test_a_status_read_without_a_detail_keeps_what_the_reference_look_up_already_said(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = found("filled", price=419.5)
    w.statuses["GFOUND1"] = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": 47, "average_fill_price": None}
    a.resolve_unknown()
    o = a.book.get(done["id"])
    assert o["status"] == "done" and o["fill_price"] == 419.5


def test_without_a_status_read_a_look_up_answer_needs_its_own_order_status(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    a.deps = Deps(**{**a.deps.__dict__, "status": None})
    w.lookups[done["id"]] = {"groww_order_id": "GFOUND1", "filled_quantity": 47, "average_fill_price": 419.5}
    a.resolve_unknown()
    assert a.book.get(done["id"])["status"] == "unknown" and w.sent == []
    w.now += timedelta(seconds=61)
    w.lookups[done["id"]] = found("filled")
    a.resolve_unknown()
    assert a.book.get(done["id"])["status"] == "done"


def test_a_negative_filled_quantity_on_an_open_order_is_not_an_answer(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = {**found("open"), "filled_quantity": -1}
    a.resolve_unknown()
    assert a.book.get(done["id"])["status"] == "unknown" and len(w.sent) == 1 and "does not match" in w.sent[0]
