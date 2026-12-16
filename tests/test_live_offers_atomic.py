"""An order that finishes moves its money from 'in flight' to the ledger in ONE write: at no instant is it in neither, so two
approvals cannot both take the last of the budget. Fakes only."""
import threading
from datetime import timedelta

import pytest

from trading_agent import live_offers as lo
from trading_agent.live_offers import Approvals, Refused

from .test_live_offers import World, make, rec
from .test_live_offers_unknown import REF, found, unknown_offer


def _snapshots(monkeypatch):
    """Record, at every write of the offers file, the money the file accounts for: ledger cost + buys in flight."""
    seen: list[tuple[float, float]] = []
    real = lo.OfferBook._save

    def save(self, d):
        led = d["ledger"].get("live", {})
        used = sum(float(r.get("cost") or 0) for r in led.values())
        seen.append((used, lo.OfferBook.placing(d, "live")))
        return real(self, d)
    monkeypatch.setattr(lo.OfferBook, "_save", save)
    return seen


def _seventy_thousand_at_work(tmp_path):
    w, a = make(tmp_path)
    for sym in ("AAA", "BBB", "CCC", "DDD", "FFF", "GGG"):
        w.prices[sym] = 1000.0
    for sym, amount in (("AAA", 20_000), ("BBB", 20_000), ("CCC", 20_000), ("DDD", 10_000)):
        a.approve(a.make_offer(rec(ticker=sym, notional=amount))["id"], "app")
    assert a.book.used("live") == 70_000.0
    return w, a


def test_a_finishing_buy_is_never_in_neither_the_in_flight_count_nor_the_ledger(tmp_path, monkeypatch):
    w, a = _seventy_thousand_at_work(tmp_path)
    x = a.make_offer(rec(ticker="FFF", notional=20_000))
    seen = _snapshots(monkeypatch)
    a.approve(x["id"], "app")
    totals = [round(u + p, 2) for u, p in seen]
    assert min(totals) >= 70_000.0 and totals[-1] == 90_000.0
    claimed = [t for t in totals if t < 90_000.0 - 1e-6 and t > 70_000.0 + 1e-6]
    assert claimed == []                       # 70,000 before, 90,000 after, nothing in between: one write moves it


def test_the_finishing_write_changes_the_status_and_the_ledger_together(tmp_path, monkeypatch):
    w, a = make(tmp_path)
    o = a.make_offer(rec(notional=7_600))
    writes = []
    real = lo.OfferBook._save

    def save(self, d):
        writes.append((d["offers"][o["id"]]["status"], dict(d["ledger"].get("live", {}))))
        return real(self, d)
    monkeypatch.setattr(lo.OfferBook, "_save", save)
    a.approve(o["id"], "app")
    done = [i for i, (st, led) in enumerate(writes) if st == "done"]
    assert len(done) == 1 and writes[done[0]][1].get("ITC", {}).get("qty") == 18      # never `done` without the ledger fill
    assert all(not led.get("ITC") for st, led in writes if st != "done")


def test_a_looked_up_placement_and_the_owners_record_and_a_late_find_write_once_too(tmp_path, monkeypatch):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = found("filled")
    writes = []
    real = lo.OfferBook._save
    target = [done["id"]]

    def save(self, d):
        o = d["offers"].get(target[0])
        if o is not None:
            writes.append((o["status"], d["ledger"].get("live", {}).get("ITC", {}).get("qty", 0)))
        return real(self, d)
    monkeypatch.setattr(lo.OfferBook, "_save", save)
    a.resolve_unknown()
    assert [w_ for w_ in writes if w_[0] == "done"] == [("done", 47)] and ("done", 0) not in writes
    # the owner's record
    w2, a2, d2 = unknown_offer(tmp_path / "o")
    target[0] = d2["id"]
    writes.clear()
    a2.mark_placed(d2["id"], d2["qty"], d2["ref_price"], "cli")
    assert ("done", 0) not in [x for x in writes if x[0] == "done"] and ("done", d2["qty"]) in writes
    # a late find after "not placed"
    w3, a3, d3 = unknown_offer(tmp_path / "l")
    target[0] = d3["id"]
    a3.mark_not_placed(d3["id"], "cli")
    writes.clear()
    a3._finish(a3.book.get(d3["id"]), {**found("filled"), "symbol": "ITC", "side": "buy", "qty": d3["qty"]}, 420.0, ("unknown",),
               found_later=True)
    assert ("done", 0) not in writes and ("done", 47) in writes


def test_a_part_filled_placed_buy_moves_its_filled_part_to_the_ledger_and_keeps_the_rest_in_flight_in_one_write(tmp_path, monkeypatch):
    w, a, done = unknown_offer(tmp_path, notional=20_000)
    w.lookups[done["id"]] = found("open")
    w.statuses["GFOUND1"] = {"status": "open", "order_status": "OPEN", "filled_quantity": 7, "average_fill_price": 420.0}
    seen = _snapshots(monkeypatch)
    a.resolve_unknown()
    totals = {round(u + p, 2) for u, p in seen}
    expected = round(7 * 420.0 + done["est_value"] * (done["qty"] - 7) / done["qty"], 2)
    assert min(totals) >= done["est_value"] - 1e-6 and expected in totals
    assert all(t >= min(done["est_value"], expected) - 1e-6 for t in totals)           # never below the money that really is out


def test_a_finishing_sell_removes_the_shares_in_the_same_write_it_stops_being_a_duplicate_guard(tmp_path, monkeypatch):
    w, a = make(tmp_path, ddpi_confirmed=True)
    a.book.apply_fill("live", "ITC", "buy", 40, 100.0)
    o = a.make_offer(rec(action="sell", ticker="ITC", notional=0))
    seen = []
    real = lo.OfferBook._save

    def save(self, d):
        row = d["offers"][o["id"]]
        seen.append((row["status"], d["ledger"].get("live", {}).get("ITC", {}).get("qty", 0)))
        return real(self, d)
    monkeypatch.setattr(lo.OfferBook, "_save", save)
    a.approve(o["id"], "app")
    assert ("done", 40) not in seen and ("done", 0) in seen                       # never done while the shares are still on file
    assert a.book.ledger("live") == {}


def test_if_the_finishing_write_fails_the_offer_stays_counted_and_the_ledger_is_untouched(tmp_path, monkeypatch):
    w, a = _seventy_thousand_at_work(tmp_path)
    x = a.make_offer(rec(ticker="FFF", notional=20_000))
    y = a.make_offer(rec(ticker="GGG", notional=20_000))
    real = lo.OfferBook.settle

    def fail(self, *args, **kw):
        raise TimeoutError("the offers file is locked")
    monkeypatch.setattr(lo.OfferBook, "settle", fail)
    with pytest.raises(TimeoutError):
        a.approve(x["id"], "app")
    monkeypatch.setattr(lo.OfferBook, "settle", real)
    got = a.book.get(x["id"])
    assert got["status"] == "executing" and a.book.used("live") == 70_000.0 and a.book.in_flight("live") == got["est_value"]
    with pytest.raises(Refused, match="not fit|budget"):
        a.approve(y["id"], "app")                                                   # still refused: the stuck one counts


def _race(tmp_path, n_threads, stocks=("FFF", "GGG", "HHH", "III", "JJJ")):
    w, a = _seventy_thousand_at_work(tmp_path)
    for s in stocks:
        w.prices[s] = 1000.0
    offers = [a.make_offer(rec(ticker=s, notional=20_000)) for s in stocks[:n_threads]]
    barrier = threading.Barrier(n_threads, timeout=10)
    real_claim = a.book.claim

    def claim(*args, **kw):
        barrier.wait()                                     # every approval is past checks() and about to claim
        return real_claim(*args, **kw)
    a.book.claim = claim                                   # type: ignore[method-assign]
    out = []
    stop = threading.Event()
    bad = []

    def monitor():
        while not stop.is_set():
            d = a.book.load()
            used = sum(float(r.get("cost") or 0) for r in d["ledger"].get("live", {}).values())
            total = used + lo.OfferBook.placing(d, "live")
            if total > 100_000 * 1.0001:
                bad.append(total)

    def press(o):
        try:
            out.append(a.approve(o["id"], "t")["status"])
        except Refused as r:
            out.append(f"refused: {r}")
    m = threading.Thread(target=monitor)
    m.start()
    ts = [threading.Thread(target=press, args=(o,)) for o in offers]
    for t in ts:
        t.start()
    for t in ts:
        t.join(20)
    stop.set()
    m.join(5)
    d = a.book.load()
    used = sum(float(r.get("cost") or 0) for r in d["ledger"].get("live", {}).values())
    return out, used + lo.OfferBook.placing(d, "live"), bad


@pytest.mark.parametrize("round_", range(60))
def test_two_approvals_at_the_last_of_the_budget_one_is_placed(tmp_path, round_):
    out, total, bad = _race(tmp_path, 2)
    assert sorted(o.startswith("refused") for o in out) == [False, True] and total <= 100_000 * 1.0001 and bad == []


@pytest.mark.parametrize("round_", range(30))
def test_five_concurrent_approvals_never_exceed_the_budget_at_any_step_or_at_the_end(tmp_path, round_):
    out, total, bad = _race(tmp_path, 5)
    assert out.count("done") == 1 and total <= 100_000 * 1.0001 and bad == []
