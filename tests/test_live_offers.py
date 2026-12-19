"""Approve a real buy or sell before it reaches Groww (live_offers.py). Fakes only: a broker that records its calls, a clock
that is set by hand. No network, no keys, no real order anywhere."""
import threading
from datetime import datetime, timedelta

import pytest

from trading_agent import live_offers as lo
from trading_agent.live_offers import Approvals, Deps, Refused
from trading_agent.timezones import IST

MON_10 = datetime(2026, 12, 14, 10, 0, tzinfo=IST)   # a Monday, market open


class World:
    """The outside world, by hand."""

    def __init__(self, now=MON_10):
        self.now = now
        self.prices = {"ITC": 420.0, "TCS": 2500.0}
        self.cash = 1_000_000.0
        self.sellable = {"ITC": 1000.0}
        self.halt = None
        self.block = {}
        self.market = True
        self.placed = []          # (symbol, side, qty, ref)
        self.sent = []
        self.recorded = []
        self.order_status = "filled"
        self.fail_with = None
        self.statuses = {}
        self.lookups = {}         # offer id -> what Groww answers for its reference (a dict with status), else {}
        self.lookup_calls = []
        self.lookup_error = None
        self.gate = threading.Event()   # lets a test hold the order inside place()
        self.gate.set()

    def deps(self):
        def place(offer, qty, ref):
            self.gate.wait(5)
            if self.fail_with:
                raise self.fail_with
            self.placed.append((offer["symbol"], offer["side"], qty, ref))
            filled = qty if self.order_status == "filled" else 0
            return {"status": self.order_status, "groww_order_id": f"G{len(self.placed)}", "order_reference_id": ref,
                    "filled_quantity": filled, "average_fill_price": self.prices[offer["symbol"]], "qty": qty}
        return Deps(now=lambda: self.now, price=lambda s: self.prices.get(s, 0.0), cash=lambda: self.cash,
                    sellable=lambda s: self.sellable.get(s, 0.0), buy_block=lambda s: self.block.get(s),
                    halted=lambda: self.halt, market_open=lambda n: self.market, place=place,
                    record=lambda o, order: self.recorded.append((o["code"], order.get("status"))),
                    send=self.sent.append, status=self._status, lookup=self._lookup)

    def _status(self, order_id):
        """Groww's status read: what a test set, else the same order as the reference look-up answers (one Groww)."""
        if order_id in self.statuses:
            return self.statuses[order_id]
        for v in self.lookups.values():
            if v.get("groww_order_id") == order_id:
                return dict(v)
        raise KeyError(order_id)

    def _lookup(self, offer_id):
        self.lookup_calls.append(offer_id)
        if self.lookup_error:
            raise self.lookup_error
        return self.lookups.get(offer_id, {})


def make(tmp_path, world=None, mode="live", **kw):
    w = world or World()
    kw.setdefault("live_orders", True)
    kw.setdefault("require_review", False)    # most tests are about the other rules; the review rule has its own tests below
    return w, Approvals(tmp_path, w.deps(), mode=mode, **kw)


def rec(action="buy", ticker="ITC", notional=10_000, headline="Insiders bought"):
    return {"action": action, "ticker": ticker, "suggested_notional_usd": notional, "headline": headline, "confidence": "high"}


# ------------------------------------------------------------------ making an offer
def test_a_buy_becomes_an_offer_sized_by_the_rules(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec(notional=7_600))
    assert (o["side"], o["symbol"], o["qty"], o["ref_price"], o["status"]) == ("buy", "ITC", 18, 420.0, "pending")
    assert o["expires_at"][11:16] == "10:30" and len(o["code"]) == 4 and o["mode"] == "live"
    assert w.placed == []                                         # an offer never places anything


def test_the_offer_never_outlives_15_15(tmp_path):
    w, a = make(tmp_path, World(datetime(2026, 12, 14, 15, 0, tzinfo=IST)))
    assert a.make_offer(rec())["expires_at"][11:16] == "15:15"


def test_per_order_limit_is_20_percent_of_the_budget_at_most(tmp_path):
    w, a = make(tmp_path)
    assert a.make_offer(rec(notional=90_000))["est_value"] <= 20_000        # 20% of 1,00,000
    with pytest.raises(ValueError):
        lo.set_max_order_pct(tmp_path, 25, w.now)                           # never higher than 20%
    lo.set_max_order_pct(tmp_path, 10, w.now)
    w2, a2 = make(tmp_path / "x")
    lo.set_max_order_pct(tmp_path / "x", 10, w2.now)
    assert a2.make_offer(rec(notional=90_000))["est_value"] <= 10_000


def test_no_amount_in_the_recommendation_uses_a_tenth_of_the_budget(tmp_path):
    w, a = make(tmp_path)
    assert a.make_offer(rec(notional=0))["est_value"] <= 10_000


@pytest.mark.parametrize("change,text", [
    (lambda w: setattr(w, "market", False), "market is closed"),
    (lambda w: setattr(w, "halt", "HALT is set"), "HALT is set"),
    (lambda w: w.block.update(ITC="ASM stage 4"), "ASM stage 4"),
    (lambda w: setattr(w, "cash", 100.0), "under one share"),
])
def test_no_offer_when_a_rule_says_no(tmp_path, change, text):
    w, a = make(tmp_path)
    change(w)
    with pytest.raises(Refused, match=text):
        a.make_offer(rec())


def test_not_before_09_17_and_not_after_the_cutoff(tmp_path):
    w, a = make(tmp_path, World(datetime(2026, 12, 14, 9, 16, tzinfo=IST)))
    with pytest.raises(Refused, match="09:17"):
        a.make_offer(rec())
    w.now = datetime(2026, 12, 14, 15, 20, tzinfo=IST)
    with pytest.raises(Refused, match="15:15"):
        a.make_offer(rec())


def test_bse_only_and_foreign_stocks_and_notes_are_refused(tmp_path):
    w, a = make(tmp_path)
    for r, text in ((rec(ticker="ABC.BO"), "BSE-only"), (rec(ticker="VOD.L"), "NSE stocks only"), (rec(action="hold"), "buy or sell"),
                    (rec(ticker="PORTFOLIO"), "buy or sell")):
        with pytest.raises(Refused, match=text):
            a.make_offer(r)


def test_auto_trade_on_means_no_approvals(tmp_path):
    w, a = make(tmp_path, auto_trade=True)
    with pytest.raises(Refused, match="AUTO_TRADE"):
        a.make_offer(rec())


def test_live_mode_needs_live_orders_but_dry_mode_does_not(tmp_path):
    w, a = make(tmp_path, live_orders=False)
    with pytest.raises(Refused, match="GROWW_LIVE_ORDERS"):
        a.make_offer(rec())
    w2, a2 = make(tmp_path / "d", mode="dry", live_orders=False)
    assert a2.make_offer(rec())["mode"] == "dry"


def test_only_one_open_offer_per_stock_and_side(tmp_path):
    w, a = make(tmp_path)
    a.make_offer(rec())
    with pytest.raises(Refused, match="already open"):
        a.make_offer(rec())


# ------------------------------------------------------------------ approving
def test_approve_places_one_real_order_and_fills_the_ledger(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec(notional=7_600))
    done = a.approve(o["id"], "telegram")
    assert w.placed == [("ITC", "buy", 18, o["id"])]               # the offer id is the order reference
    assert done["status"] == "done" and done["filled"] == 18 and done["approved_via"] == "telegram"
    assert a.book.ledger("live")["ITC"] == {"qty": 18, "cost": 7560.0}
    assert w.recorded == [(o["code"], "filled")]
    assert "filled" in w.sent[-1] and "18" in w.sent[-1]


def test_a_second_approval_is_refused_and_places_nothing(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    a.approve(o["id"], "telegram")
    with pytest.raises(Refused, match="already done"):
        a.approve(o["id"], "email")
    assert len(w.placed) == 1


def test_both_buttons_pressed_at_once_place_exactly_one_order(tmp_path):
    """The Telegram button and the app/email button pressed together (two threads here; two processes in life, which share
    the same file lock): one wins the offer, the other is told it is already taken."""
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    w.gate.clear()                                  # hold the winner inside place() so the other one really overlaps
    out = {}

    def press(who):
        try:
            out[who] = a.approve(o["id"], who)["status"]
        except Refused as r:
            out[who] = f"refused: {r}"
    t1 = threading.Thread(target=press, args=("telegram",))
    t1.start()
    for _ in range(100):                            # wait until the first has claimed the offer
        if (a.book.get(o["id"]) or {}).get("status") == "executing":
            break
        threading.Event().wait(0.02)
    t2 = threading.Thread(target=press, args=("app",))
    t2.start()
    t2.join(5)
    w.gate.set()
    t1.join(5)
    assert len(w.placed) == 1
    assert out["telegram"] == "done" and out["app"].startswith("refused: This offer is already executing")


def test_a_failed_order_is_not_retried(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    w.fail_with = RuntimeError("Groww said no")
    done = a.approve(o["id"], "app")
    assert done["status"] == "failed" and "Groww said no" in done["error"] and "NOT placed" in w.sent[-1]
    assert a.book.ledger("live") == {}
    w.fail_with = None
    with pytest.raises(Refused, match="already failed"):
        a.approve(o["id"], "app")
    assert w.placed == []


def test_an_offer_expires_after_30_minutes(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    w.now = MON_10 + timedelta(minutes=31)
    with pytest.raises(Refused, match="already expired"):
        a.approve(o["id"], "telegram")
    assert w.placed == []


def test_price_moved_more_than_one_percent_is_refused(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    w.prices["ITC"] = 420.0 * 1.02
    with pytest.raises(Refused, match="moved"):
        a.approve(o["id"], "telegram")
    assert w.placed == [] and a.book.get(o["id"])["status"] == "pending"       # still open: the price may come back
    w.prices["ITC"] = 421.0
    assert a.approve(o["id"], "telegram")["status"] == "done"


@pytest.mark.parametrize("change,text", [
    (lambda w: setattr(w, "halt", "HALT is set"), "HALT"),
    (lambda w: setattr(w, "market", False), "market is closed"),
    (lambda w: w.block.update(ITC="day brake"), "day brake"),
    (lambda w: setattr(w, "cash", 10.0), "free for"),
])
def test_every_rule_is_checked_again_at_approval(tmp_path, change, text):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    change(w)
    with pytest.raises(Refused, match=text):
        a.approve(o["id"], "telegram")
    assert w.placed == []


def test_the_budget_is_the_limit_on_what_is_at_work(tmp_path):
    w, a = make(tmp_path)
    for sym, price in (("AAA", 1000.0), ("BBB", 1000.0), ("CCC", 1000.0), ("DDD", 1000.0), ("EEE", 1000.0)):
        w.prices[sym] = price
    for sym in ("AAA", "BBB", "CCC", "DDD", "EEE"):                        # 5 x 20,000 = the whole 1,00,000
        a.approve(a.make_offer(rec(ticker=sym, notional=20_000))["id"], "app")
    assert a.book.used("live") == 100_000.0
    w.prices["FFF"] = 100.0
    with pytest.raises(Refused, match="budget is used up"):
        a.make_offer(rec(ticker="FFF"))
    assert a.summary()["remaining"] == 0.0 and a.summary()["approved_today"] == 5     # no fixed number of orders a day


def test_lowering_the_budget_is_immediate_and_raising_waits_ten_minutes(tmp_path):
    w, a = make(tmp_path)
    assert lo.set_budget(tmp_path, 50_000, w.now) == {"applied": True, "effective_at": None}
    assert a.budget()["budget"] == 50_000 and a.budget()["max_order"] == 10_000
    r = lo.set_budget(tmp_path, 200_000, w.now)
    assert r["applied"] is False and a.budget()["budget"] == 50_000 and a.budget()["pending_raise"]["amount"] == 200_000
    w.now = MON_10 + timedelta(minutes=9)
    assert a.budget()["budget"] == 50_000
    w.now = MON_10 + timedelta(minutes=11)
    assert a.budget()["budget"] == 200_000 and a.budget()["pending_raise"] is None
    with pytest.raises(ValueError):
        lo.set_budget(tmp_path, -5, w.now)


# ------------------------------------------------------------------ sells
def bought(a, w, sym="ITC", notional=7_600):
    return a.approve(a.make_offer(rec(ticker=sym, notional=notional))["id"], "app")


def test_a_sell_only_for_what_was_bought_through_an_offer(tmp_path):
    w, a = make(tmp_path, ddpi_confirmed=True)
    with pytest.raises(Refused, match="not bought through an approved offer: sell it in the Groww app"):
        a.make_offer(rec(action="sell", ticker="TCS"))                      # an older holding: refused
    bought(a, w)
    w.now = MON_10 + timedelta(minutes=40)
    o = a.make_offer(rec(action="sell", notional=0))
    assert (o["side"], o["qty"]) == ("sell", 18)
    a.approve(o["id"], "telegram")
    assert w.placed[-1][:3] == ("ITC", "sell", 18) and a.book.ledger("live") == {} and a.book.used("live") == 0.0


def test_a_sell_needs_ddpi_and_free_shares(tmp_path):
    w, a = make(tmp_path, ddpi_confirmed=False)
    bought(a, w)
    w.now = MON_10 + timedelta(minutes=40)
    o = a.make_offer(rec(action="sell"))
    with pytest.raises(Refused, match="DDPI"):
        a.approve(o["id"], "app")
    w.sellable["ITC"] = 5.0
    with pytest.raises(Refused):
        a.approve(o["id"], "app")


def test_a_part_sell_leaves_the_rest_in_the_ledger(tmp_path):
    w, a = make(tmp_path, ddpi_confirmed=True)
    bought(a, w)
    w.now = MON_10 + timedelta(minutes=40)
    a.approve(a.make_offer(rec(action="sell", notional=2_500))["id"], "app")        # 5 shares
    assert a.book.ledger("live")["ITC"]["qty"] == 13


# ------------------------------------------------------------------ open orders, rejects, the dry run
def test_an_order_still_open_is_reconciled_later(tmp_path):
    w, a = make(tmp_path)
    w.order_status = "open"
    o = a.make_offer(rec(notional=7_600))
    assert a.approve(o["id"], "app")["status"] == "placed" and a.book.ledger("live") == {}
    w.statuses["G1"] = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": 18, "average_fill_price": 419.5}
    assert a.reconcile_placed(force=True) == 1
    assert a.book.get(o["id"])["status"] == "done" and a.book.ledger("live")["ITC"]["qty"] == 18
    assert a.reconcile_placed(force=True) == 0


def test_reject_and_expire(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    assert a.reject(o["id"], "telegram")["status"] == "rejected"
    with pytest.raises(Refused, match="already rejected"):
        a.approve(o["id"], "email")
    o2 = a.make_offer(rec())
    w.now = MON_10 + timedelta(minutes=45)
    assert a.expire() == 1 and a.book.get(o2["id"])["status"] == "expired"


def test_review_shows_every_check_and_changes_nothing(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    r = a.review(o["id"])
    assert r["ok"] is True and {c[0] for c in r["checks"]} >= {"halt", "lifetime", "market", "price", "budget", "cash", "per-order limit"}
    w.halt = "HALT is set"
    r = a.review(o["id"])
    assert r["ok"] is False and a.book.get(o["id"])["status"] == "pending" and w.placed == []


def test_dry_mode_keeps_its_own_ledger_and_says_so(tmp_path):
    w, a = make(tmp_path, mode="dry", live_orders=False)
    o = a.make_offer(rec(notional=7_600))
    assert "PRACTICE" in lo.offer_text(o) and "not to Groww" in lo.offer_text(o)
    a.approve(o["id"], "app")
    assert a.book.ledger("dry")["ITC"]["qty"] == 18 and a.book.ledger("live") == {} and "PRACTICE" in w.sent[-1]


def test_the_offer_text_has_no_executing_link_and_escapes_text(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec(headline="<script>x</script> Insiders"))
    text = lo.offer_text(o, approvals_url="https://example.test/#approvals")
    assert "&lt;script&gt;" in text and "<script>" not in text
    assert "opening it places nothing" in text and "approve" not in text.split("https://")[1]
    assert o["id"] not in text                       # the secret id is never in a message


def test_the_offer_file_survives_a_restart(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    w2, a2 = make(tmp_path, w)
    assert a2.book.get(o["id"])["status"] == "pending" and a2.summary()["open"][0]["id"] == o["id"]


# ------------------------------------------------------------------ review first, and the budget under a race
def test_an_offer_nobody_reviewed_cannot_be_approved(tmp_path):
    w, a = make(tmp_path, require_review=True)
    o = a.make_offer(rec())
    with pytest.raises(Refused, match="Review the offer first"):
        a.approve(o["id"], "telegram")
    assert w.placed == []
    r = a.review(o["id"])
    assert r["ok"] and a.book.get(o["id"])["reviewed_at"]
    assert a.approve(o["id"], "telegram")["status"] == "done" and len(w.placed) == 1


def test_a_failed_review_does_not_unlock_approving(tmp_path):
    w, a = make(tmp_path, require_review=True)
    o = a.make_offer(rec())
    w.halt = "HALT is set"
    assert a.review(o["id"])["ok"] is False
    with pytest.raises(Refused, match="HALT"):
        a.approve(o["id"], "telegram")                    # reviewed, but the checks still stop it
    assert w.placed == []


def test_two_buys_approved_at_once_cannot_both_take_the_last_of_the_budget(tmp_path):
    w, a = make(tmp_path)
    for sym in ("AAA", "BBB", "CCC", "DDD", "FFF", "GGG"):
        w.prices[sym] = 1000.0
    for sym, amount in (("AAA", 20_000), ("BBB", 20_000), ("CCC", 20_000), ("DDD", 10_000)):   # 70,000 at work
        a.approve(a.make_offer(rec(ticker=sym, notional=amount))["id"], "app")
    assert a.book.used("live") == 70_000.0
    x = a.make_offer(rec(ticker="FFF", notional=20_000))      # each fits on its own: 70,000 + 20,000 = 90,000
    y = a.make_offer(rec(ticker="GGG", notional=20_000))      # both together would be 110,000
    out = {}
    w.gate.clear()                                            # hold the first order inside place()

    def press(name, offer):
        try:
            out[name] = a.approve(offer["id"], name)["status"]
        except Refused as r:
            out[name] = f"refused: {r}"
    t1 = threading.Thread(target=press, args=("one", x))
    t1.start()
    for _ in range(100):
        if (a.book.get(x["id"]) or {}).get("status") == "executing":
            break
        threading.Event().wait(0.02)
    t2 = threading.Thread(target=press, args=("two", y))
    t2.start()
    t2.join(5)
    w.gate.set()
    t1.join(5)
    # the review's own budget check now counts the buy being placed, so the second press is refused there, with its sentence
    assert out["one"] == "done" and "being placed, unfilled or not known" in out["two"] and "against a budget of" in out["two"]
    assert len(w.placed) == 5 and a.book.used("live") == 90_000.0 and a.book.get(y["id"])["status"] == "pending"


def test_two_approvals_that_both_pass_the_checks_still_cannot_both_take_the_last_of_the_budget(tmp_path):
    """A true race: both approvals pass checks() before either claims; the claim (under the lock) refuses the second."""
    w, a = make(tmp_path)
    for sym in ("AAA", "BBB", "CCC", "DDD", "FFF", "GGG"):
        w.prices[sym] = 1000.0
    for sym, amount in (("AAA", 20_000), ("BBB", 20_000), ("CCC", 20_000), ("DDD", 10_000)):
        a.approve(a.make_offer(rec(ticker=sym, notional=amount))["id"], "app")
    x = a.make_offer(rec(ticker="FFF", notional=20_000))
    y = a.make_offer(rec(ticker="GGG", notional=20_000))
    barrier = threading.Barrier(2, timeout=5)
    real_claim = a.book.claim

    def claim(*args, **kw):
        barrier.wait()                        # both are past checks() and about to claim
        return real_claim(*args, **kw)
    a.book.claim = claim                      # type: ignore[method-assign]
    out = {}

    def press(name, offer):
        try:
            out[name] = a.approve(offer["id"], name)["status"]
        except Refused as r:
            out[name] = f"refused: {r}"
    ts = [threading.Thread(target=press, args=(n, o)) for n, o in (("one", x), ("two", y))]
    for t in ts:
        t.start()
    for t in ts:
        t.join(10)
    results = sorted(out.values())
    assert results[0] == "done" and "does not fit this buy with the orders being placed right now" in results[1]
    assert len(w.placed) == 5 and a.book.used("live") == 90_000.0


# ------------------------------------------------------------------ an offer is only approved in the mode it was made in
PRACTICE_TO_REAL = "This offer was made in practice mode and approvals are now real. Wait for a new offer."
REAL_TO_PRACTICE = "This offer was made with real orders and approvals are now practice. Wait for a new offer."


@pytest.mark.parametrize("made,now,sentence", [("dry", "live", PRACTICE_TO_REAL), ("live", "dry", REAL_TO_PRACTICE)])
def test_an_offer_is_refused_when_the_mode_changed_since_it_was_made(tmp_path, made, now, sentence):
    w, first = make(tmp_path, mode=made)
    o = first.make_offer(rec())
    second = Approvals(tmp_path, w.deps(), mode=now, live_orders=True, require_review=False)
    r = second.review(o["id"])
    assert r["ok"] is False and [c for c in r["checks"] if c[0] == "mode"] == [("mode", False, sentence)]
    with pytest.raises(Refused) as e:
        second.approve(o["id"], "phone")
    assert str(e.value) == sentence
    assert w.placed == [] and second.book.get(o["id"])["status"] == "pending" and second.book.used(now) == 0


def test_an_offer_in_the_same_mode_passes_the_mode_check(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    assert [c for c in a.review(o["id"])["checks"] if c[0] == "mode"][0][1] is True
    assert a.approve(o["id"], "phone")["status"] == "done" and len(w.placed) == 1


def test_an_offer_with_no_mode_is_not_approved(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec())
    a.book.update(o["id"], mode=None)
    with pytest.raises(Refused, match="Wait for a new offer"):
        a.approve(o["id"], "phone")
    assert w.placed == []
