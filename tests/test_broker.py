import pytest

from trading_agent.broker import AlpacaPaperBroker, LocalPaperBroker
from .conftest import FakeSession


def test_local_paper_broker_round_trip(tmp_path):
    b = LocalPaperBroker(tmp_path / "pb.json", starting_cash=1000)
    b.set_price("NVDA", 100)
    order = b.submit_order("NVDA", "buy", notional=500)
    assert order["status"] == "filled" and order["qty"] == 5
    assert b.account().cash == 500
    b.set_price("NVDA", 120)
    assert b.account().equity == 1100
    assert b.positions()[0].unrealized_pl == pytest.approx(100)
    b.submit_order("NVDA", "sell", qty=5)
    assert b.positions() == [] and b.account().cash == 1100
    # persisted
    b2 = LocalPaperBroker(tmp_path / "pb.json")
    assert b2.performance()["pnl"] == 100 and b2.performance()["orders"] == 2


def test_local_broker_guards(tmp_path):
    b = LocalPaperBroker(tmp_path / "pb.json", starting_cash=100)
    b.set_price("AAPL", 50)
    with pytest.raises(ValueError):
        b.submit_order("AAPL", "buy", notional=500)
    with pytest.raises(ValueError):
        b.submit_order("AAPL", "sell", qty=1)
    with pytest.raises(LookupError):
        b.latest_price("ZZZZ")


def test_alpaca_refuses_live_endpoint():
    with pytest.raises(ValueError):
        AlpacaPaperBroker("k", "s", base_url="https://api.alpaca.markets")


def test_alpaca_paper_requests():
    sess = FakeSession({
        ("GET", "/v2/account"): {"cash": "80000", "equity": "80500", "currency": "USD"},
        ("GET", "/v2/positions"): [{"symbol": "NVDA", "qty": "2", "avg_entry_price": "150",
                                    "current_price": "180"}],
        ("GET", "/v2/stocks/NVDA/trades/latest"): {"trade": {"p": 181.5}},
        ("GET", "/v1beta3/crypto/us/latest/trades"): {"trades": {"BTC/USD": {"p": 121000}}},
        ("POST", "/v2/orders"): {"id": "o1", "status": "accepted"},
    })
    b = AlpacaPaperBroker("key", "sec", session=sess)
    assert b.account().equity == 80500
    assert b.positions()[0].unrealized_pl == 60
    assert b.latest_price("NVDA") == 181.5
    assert b.latest_price("BTC/USD") == 121000
    order = b.submit_order("nvda", "buy", notional=1000)
    assert order["id"] == "o1"
    method, url, kw = sess.calls[-1]
    assert kw["json"] == {"symbol": "NVDA", "side": "buy", "type": "market",
                          "time_in_force": "day", "notional": "1000"}
    assert kw["headers"]["APCA-API-KEY-ID"] == "key"


def test_whole_shares_mode_floors_quantity(tmp_path):
    b = LocalPaperBroker(tmp_path / "pb.json", starting_cash=100_000, currency="INR", whole_shares=True)
    b.set_price("SENCO", 337.1)
    order = b.submit_order("SENCO", "buy", notional=5000)  # 14.83 -> 14 shares
    assert order["qty"] == 14 and b.account().currency == "INR"
    with pytest.raises(ValueError):
        b.submit_order("SENCO", "buy", notional=100)


def test_state_and_paper_broker_saves_are_atomic(tmp_path, monkeypatch):
    import json
    import os
    from trading_agent.broker import LocalPaperBroker
    from trading_agent.state import State

    st = State(tmp_path / "state.json")
    st.save()
    b = LocalPaperBroker(tmp_path / "pb.json", starting_cash=1000, price_fn=lambda s: 10.0)
    b.set_price("X", 10.0)
    assert sorted(p.name for p in tmp_path.iterdir()) == ["pb.json", "state.json"]  # no temp files left
    before = {p.name: p.read_text() for p in tmp_path.iterdir()}

    def dies(src, dst):
        raise OSError("killed mid-swap")
    monkeypatch.setattr(os, "replace", dies)
    st.data["runs"].append({"x": 1})
    with pytest.raises(OSError):
        st.save()
    with pytest.raises(OSError):
        b.set_price("Y", 5.0)
    monkeypatch.undo()
    # a reader never sees a half-written file: the old content is intact and valid
    assert {p.name: p.read_text() for p in tmp_path.iterdir() if not p.name.endswith(".tmp")} == before
    assert json.loads((tmp_path / "state.json").read_text())["runs"] == []


# ---- open_totals: what the open positions cost and are worth, for the page (which adds nothing up itself) ----
def _priced_broker(tmp_path, prices, calls=None):
    def price(sym):
        if calls is not None:
            calls.append(sym)
        if prices.get(sym) is None:
            raise LookupError(sym)
        return prices[sym]
    return LocalPaperBroker(tmp_path / "pb.json", starting_cash=100_000, price_fn=price, currency="INR", whole_shares=True)


def test_open_totals_with_no_positions(tmp_path):
    b = _priced_broker(tmp_path, {})
    assert b.open_totals() == {"positions": 0, "priced": 0, "unpriced": 0, "invested": 0, "value": 0, "open_pnl": 0,
                               "open_pnl_pct": None}


def test_open_totals_all_priced_matches_the_positions(tmp_path):
    prices = {"SAMPLEA": 100.0, "SAMPLEB": 250.0}
    b = _priced_broker(tmp_path, prices)
    b.submit_order("SAMPLEA", "buy", qty=10)
    b.submit_order("SAMPLEB", "buy", qty=4)
    prices.update(SAMPLEA=110.0, SAMPLEB=240.0)
    t = b.open_totals()
    assert t == {"positions": 2, "priced": 2, "unpriced": 0, "invested": 2000.0, "value": 2060.0, "open_pnl": 60.0,
                 "open_pnl_pct": 3.0}
    # the same sums the positions themselves give
    ps = b.positions()
    assert t["invested"] == round(sum(p.qty * p.avg_entry_price for p in ps), 2)
    assert t["value"] == round(sum(p.market_value for p in ps), 2)
    assert t["open_pnl"] == round(sum(p.unrealized_pl for p in ps), 2)


def test_open_totals_a_loss_is_negative(tmp_path):
    prices = {"SAMPLEA": 100.0}
    b = _priced_broker(tmp_path, prices)
    b.submit_order("SAMPLEA", "buy", qty=10)
    prices["SAMPLEA"] = 87.5
    t = b.open_totals()
    assert (t["value"], t["open_pnl"], t["open_pnl_pct"]) == (875.0, -125.0, -12.5)


def test_open_totals_one_unpriced_position_gives_no_part_sum(tmp_path):
    prices = {"SAMPLEA": 100.0, "SAMPLEB": 250.0}
    b = _priced_broker(tmp_path, prices)
    b.submit_order("SAMPLEA", "buy", qty=10)
    b.submit_order("SAMPLEB", "buy", qty=4)
    prices["SAMPLEB"] = None   # no price can be read for it now,
    del b._state["prices"]["SAMPLEB"]   # and none was kept from before (the broker falls back to the last one it saw)
    assert [p.current_price for p in b.positions()] == [100.0, None]
    t = b.open_totals()
    assert t == {"positions": 2, "priced": 1, "unpriced": 1, "invested": 2000.0, "value": None, "open_pnl": None,
                 "open_pnl_pct": None}


def test_open_totals_rounds_to_paise(tmp_path):
    prices = {"SAMPLEA": 33.333, "SAMPLEB": 10.005}
    b = _priced_broker(tmp_path, prices)
    b.submit_order("SAMPLEA", "buy", qty=3)
    b.submit_order("SAMPLEB", "buy", qty=7)
    prices.update(SAMPLEA=34.4449, SAMPLEB=10.1111)
    t = b.open_totals()
    assert t["invested"] == round(3 * 33.333 + 7 * 10.005, 2) == 170.03
    assert t["value"] == round(3 * 34.4449 + 7 * 10.1111, 2) == 174.11
    assert t["open_pnl"] == 4.08 and t["open_pnl_pct"] == 2.4
    for k in ("invested", "value", "open_pnl", "open_pnl_pct"):
        assert round(t[k], 2) == t[k]


def test_open_totals_counts_copied_holdings_at_their_average_entry(tmp_path):
    prices = {"SAMPLEA": 100.0, "SAMPLEC": 300.0}
    b = _priced_broker(tmp_path, prices)
    b.submit_order("SAMPLEA", "buy", qty=10)
    b.copy_in([{"symbol": "SAMPLEC", "qty": 5, "avg_price": 200.0, "price": 290.0}])
    t = b.open_totals()
    # the copied shares cost 5 x 200 (their average entry), not their value when copied
    assert t == {"positions": 2, "priced": 2, "unpriced": 0, "invested": 2000.0, "value": 2500.0, "open_pnl": 500.0,
                 "open_pnl_pct": 25.0}


def test_open_totals_reads_no_price_when_given_the_positions(tmp_path):
    calls = []
    b = _priced_broker(tmp_path, {"SAMPLEA": 100.0, "SAMPLEB": 250.0}, calls)
    b.submit_order("SAMPLEA", "buy", qty=10)
    b.submit_order("SAMPLEB", "buy", qty=4)
    held = b.positions()
    del calls[:]
    before = (tmp_path / "pb.json").read_bytes()
    assert b.open_totals(held)["value"] == 2000.0
    assert calls == [] and (tmp_path / "pb.json").read_bytes() == before   # no price read, nothing written
    assert b.open_totals() == b.open_totals(held) and sorted(calls) == ["SAMPLEA", "SAMPLEB"]   # by itself: one read each
