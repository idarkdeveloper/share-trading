"""An approvals file that cannot be read is never treated as empty (and never overwritten); the same-stock guard counts every
open order and is enforced under the lock; the review reads the ledger and the in-flight money in one look."""
import os
import threading

import pytest

from trading_agent import live_offers as lo
from trading_agent.live_offers import Refused

from .test_live_offers import make, rec
from .test_live_offers_unknown import unknown_offer

SENTENCE = "The approvals file could not be read; approvals are off until it is repaired:"


def _with_open_book(tmp_path):
    w, a = make(tmp_path, ddpi_confirmed=True)
    o = a.make_offer(rec(notional=7_600))
    a.approve(o["id"], "app")
    return w, a, tmp_path / lo.OFFERS_FILE


def _damage(path, how):
    good = path.read_text()
    if how == "truncated":
        path.write_text(good[: len(good) // 2])
    elif how == "not_json":
        path.write_text("<html>nope</html>")
    elif how == "list":
        path.write_text("[1, 2, 3]")
    elif how == "empty_file":
        path.write_text("")
    elif how == "binary":
        path.write_bytes(b"\xff\xfe\x00\x01")
    return path.read_bytes()


@pytest.mark.parametrize("how", ["truncated", "not_json", "list", "empty_file", "binary"])
def test_an_unreadable_offers_file_turns_every_budget_operation_off_and_is_never_overwritten(tmp_path, how):
    w, a, path = _with_open_book(tmp_path)
    o2 = a.make_offer(rec(ticker="TCS", notional=5_000))
    before = _damage(path, how)
    for call in (lambda: a.make_offer(rec(ticker="INFY", notional=5_000)), lambda: a.approve(o2["id"], "app"),
                 lambda: a.reject(o2["id"], "app"), lambda: a.review(o2["id"]), lambda: a.book.apply_fill("live", "ITC", "buy", 1, 1.0),
                 lambda: a.book.settle(o2["id"], ("pending",), None, status="done")):
        with pytest.raises(Exception) as ei:
            call()
        assert SENTENCE in str(ei.value) and str(path) in str(ei.value), how
    assert path.read_bytes() == before                                    # nothing was written over it
    assert w.placed == [] or len(w.placed) == 1                           # nothing new was placed
    s = a.summary()
    assert SENTENCE in s["unreadable"] and s["remaining"] == 0 and s["open"] == [] and path.read_bytes() == before


def test_a_missing_file_is_still_an_empty_book(tmp_path):
    w, a = make(tmp_path)
    assert a.book.load() == {"offers": {}, "ledger": {}}
    a.make_offer(rec())
    assert (tmp_path / lo.OFFERS_FILE).exists()


@pytest.mark.skipif(os.geteuid() == 0, reason="root reads everything")
def test_a_file_that_cannot_be_read_by_permission_fails_closed(tmp_path):
    w, a, path = _with_open_book(tmp_path)
    path.chmod(0)
    try:
        with pytest.raises(Exception, match="could not be read"):
            a.make_offer(rec(ticker="INFY", notional=5_000))
    finally:
        path.chmod(0o644)


def test_a_read_error_after_retries_fails_closed(tmp_path, monkeypatch):
    w, a, path = _with_open_book(tmp_path)
    real = lo.Path.read_text

    def boom(self, *args, **kw):
        if self.name == lo.OFFERS_FILE:
            raise PermissionError("denied")
        return real(self, *args, **kw)
    monkeypatch.setattr(lo.Path, "read_text", boom)
    monkeypatch.setattr(lo.time, "sleep", lambda s: None)
    with pytest.raises(Exception, match="could not be read"):
        a.make_offer(rec(ticker="INFY", notional=5_000))


def test_the_budget_file_and_the_ledger_cannot_be_freed_by_a_damaged_offers_file(tmp_path):
    w, a, path = _with_open_book(tmp_path)
    used = a.book.used("live")
    assert used > 0
    _damage(path, "not_json")
    with pytest.raises(Exception, match="could not be read"):
        a.book.used("live")
    with pytest.raises(Refused):
        a.make_offer(rec(ticker="INFY", notional=90_000))


def test_the_kill_switch_prints_its_approvals_file_line_for_a_real_damaged_file(tmp_path):
    import dataclasses
    from trading_agent import killswitch
    from .test_killswitch import AT
    w, a, path = _with_open_book(tmp_path)
    _damage(path, "truncated")
    s = dataclasses.replace(__import__("tests.conftest", fromlist=["x"]).Settings(
        anthropic_api_key="t", claude_model="m", market="us", data_source="quiver", broker="groww", quiver_api_key="q",
        groww_access_token=None, groww_api_key=None, groww_api_secret=None, groww_totp_secret=None, groww_live_orders=False,
        groww_exchange="NSE", alpaca_key_id=None, alpaca_secret=None, alpaca_base_url="https://paper-api.alpaca.markets",
        watch_investor="x", watch_source="congress", paper_starting_cash=1, auto_trade=False, resend_api_key=None,
        notify_email_to=None, notify_email_from="x <a@b.c>", notify_webhook_url=None, state_dir=tmp_path), groww_live_orders=False)
    rep = killswitch.engage(s, by="t", now=AT)
    assert "approvals file could not be read" in rep["unknown_error"]
    assert "NOT CONFIRMED: the approvals file could not be read" in killswitch.summary(rep)


# ---------------------------------------------------------------- P2: the same-stock, same-side guard
def test_a_placed_buy_with_an_unfilled_rest_still_blocks_a_second_offer_for_the_stock(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec(ticker="ITC", notional=5_000))
    a.book.update(o["id"], ("pending",), status="placed", filled=2)
    with pytest.raises(Refused, match="already open"):
        a.make_offer(rec(ticker="ITC", notional=5_000))
    a.book.update(o["id"], ("placed",), status="done", filled=o["qty"])
    assert a.make_offer(rec(ticker="ITC", notional=5_000))["symbol"] == "ITC"


def test_a_second_sell_of_the_same_shares_is_not_offered_while_the_first_is_open(tmp_path):
    for status in ("executing", "placed", "unknown"):
        w, a = make(tmp_path / status, ddpi_confirmed=True)
        a.book.apply_fill("live", "ITC", "buy", 40, 100.0)
        o = a.make_offer(rec(action="sell", ticker="ITC", notional=0))
        a.book.update(o["id"], ("pending",), status=status)
        with pytest.raises(Refused, match="already open"):
            a.make_offer(rec(action="sell", ticker="ITC", notional=0))


def test_claim_refuses_a_second_open_order_for_the_same_stock_and_side_under_the_lock(tmp_path):
    w, a = make(tmp_path, ddpi_confirmed=True)
    a.book.apply_fill("live", "ITC", "buy", 40, 100.0)
    first = a.make_offer(rec(action="sell", ticker="ITC", notional=0))
    # a second pending offer created behind the guard's back (a race in make_offer, or an older file)
    second = {**first, "id": "bbbbbbbbbbbb", "code": "BBBB", "status": "pending"}
    a.book.add(second)
    claimed, why = a.book.claim(first["id"], "app", "2026-12-14T10:00:00+05:30", limit=1e9)
    assert claimed is not None
    claimed2, why2 = a.book.claim(second["id"], "app", "2026-12-14T10:00:01+05:30", limit=1e9)
    assert claimed2 is None and "already open" in why2 and a.book.get(second["id"])["status"] == "pending"


def _two_sells_race(d):
    w, a = make(d, ddpi_confirmed=True)
    a.book.apply_fill("live", "ITC", "buy", 40, 100.0)
    first = a.make_offer(rec(action="sell", ticker="ITC", notional=0))
    second = {**first, "id": "bbbbbbbbbbbb", "code": "BBBB"}
    a.book.add(second)
    barrier = threading.Barrier(2, timeout=10)
    real = a.book.claim

    def claim(*args, **kw):
        barrier.wait()
        return real(*args, **kw)
    a.book.claim = claim                          # type: ignore[method-assign]
    out: list[str] = []

    def press(oid):
        try:
            out.append(a.approve(oid, "t")["status"])
        except Refused:
            out.append("refused")
    ts = [threading.Thread(target=press, args=(i,)) for i in (first["id"], second["id"])]
    for t in ts:
        t.start()
    for t in ts:
        t.join(10)
    return out, w


@pytest.mark.parametrize("round_", range(20))
def test_two_approvals_of_two_pending_offers_for_the_same_shares_place_one_order(tmp_path, round_):
    out, w = _two_sells_race(tmp_path)
    assert sorted(out) == ["done", "refused"] and len(w.placed) == 1, out


def _two_makes_race(d):
    w, a = make(d)
    barrier = threading.Barrier(2, timeout=10)
    real = a.book.add

    def add(offer, *args, **kw):
        barrier.wait()
        return real(offer, *args, **kw)
    a.book.add = add                              # type: ignore[method-assign]
    out: list[str] = []

    def make_one():
        try:
            out.append(a.make_offer(rec(ticker="ITC", notional=5_000))["id"])
        except Refused:
            out.append("refused")
    ts = [threading.Thread(target=make_one) for _ in range(2)]
    for t in ts:
        t.start()
    for t in ts:
        t.join(10)
    return out, a


@pytest.mark.parametrize("round_", range(20))
def test_two_offers_made_at_the_same_moment_for_one_stock_and_side_make_one(tmp_path, round_):
    out, a = _two_makes_race(tmp_path)
    assert out.count("refused") == 1 and len([o for o in a.book.load()["offers"].values() if o["status"] == "pending"]) == 1


# ---------------------------------------------------------------- P3: one look at the ledger and the in-flight money
def test_the_review_and_the_sizing_read_the_ledger_and_the_in_flight_money_in_one_load(tmp_path, monkeypatch):
    w, a, done = unknown_offer(tmp_path)
    loads = []
    real = lo.OfferBook.load

    def load(self):
        loads.append(1)
        return real(self)
    monkeypatch.setattr(lo.OfferBook, "load", load)
    used, busy = a.book.money("live")
    assert len(loads) == 1 and used == 0 and busy == done["est_value"]
    w.prices["TCS"] = 2500.0
    calls = []
    real_money = lo.OfferBook.money
    monkeypatch.setattr(lo.OfferBook, "money", lambda self, *args, **kw: calls.append(args) or real_money(self, *args, **kw))
    monkeypatch.setattr(lo.OfferBook, "used", lambda self, mode: pytest.fail("the ledger was read on its own"))
    monkeypatch.setattr(lo.OfferBook, "in_flight", lambda self, *a, **k: pytest.fail("the in-flight money was read on its own"))
    o = a.make_offer(rec(ticker="TCS", notional=5_000))                       # sizing
    assert len(calls) == 1
    loads.clear()
    a.checks(o, 2500.0, w.now)                                                # the review's budget row
    assert len(calls) == 2 and len(loads) == 1
