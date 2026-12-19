"""The Deals and orders page's order history, disclosed deals, promoter and fund answers, built by the engine's own code from invented input.
`build(root)` returns the fixture file's contents; tests/test_next_deals_sections.py compares them with the saved
`tests/fixtures/next/deals-feeds.json`, so a fixture cannot drift from the code.

 - the real orders are written into `state.json` by `live.record_order` / `live.record_order_error` and read back by `App.orders`; the trades are
   `trades.trade_view` over them (in `App.snapshot`, with the practice broker's positions carrying one current price); the worst-dip answer is
   `App.trade_worst` over a fake price service;
 - the deals are made by the exchanges' own normalisers (`nse._norm_deal`, `nse._norm_insider`, `bse.to_trade`, `quiver._norm_congress`) and read
   back through `App.snapshot`;
 - the insider and fund answers are `InsiderBook.view` and `BigMoneyBook.view` over rows made by the books' own `compact`, written to the books'
   own files.
Nothing here touches the network or Groww, and no broker named "groww" is ever built. Every name is invented (SAMPLE-A to SAMPLE-F,
"Sample Investor One", "Sample Company A"). The clock is 2026-12-15 10:30 IST."""

from __future__ import annotations

import dataclasses
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from unittest import mock

from trading_agent import big_money, bse, insider_watch, live, nse, quiver
from trading_agent import ui as ui_mod
from trading_agent.big_money import BigMoneyBook
from trading_agent.broker import LocalPaperBroker, Position
from trading_agent.config import Settings
from trading_agent.insider_watch import InsiderBook
from trading_agent.quiver import DisclosedTrade
from trading_agent.state import State
from trading_agent.timezones import IST
from trading_agent.ui import App

NOW = datetime(2026, 12, 15, 10, 30, tzinfo=IST)
KEEP = ("now", "page", "settings", "halt", "deals", "deals_error", "orders", "trade_view")
SETTINGS_KEEP = ("market", "currency", "watch_investor", "investors")
MARKUP = "<img src=x onerror=alert(1)>"

# ---- the real orders (what live.record_order stores) -------------------------------------------------------------------------------------
# SAMPLE-A: bought 10 and sold 10 (a closed trade with a gain); SAMPLE-C: bought 5 and sold 5 (a closed trade with a loss); SAMPLE-B: 20 still held (the
# practice broker's position has a current price); SAMPLE-D: 4 still held with no position row (no current price); one order still open, one partly
# filled and cancelled, one that failed at Groww with its own words, and one that never got an order id.
FILLED = {"order_status": "COMPLETE", "status": "filled", "order_type": "LIMIT", "source": "approvals"}


def _filled(oid: str, symbol: str, side: str, qty: int, px: float, at: str, source: str = "approvals") -> dict[str, Any]:
    return {**FILLED, "source": source, "id": oid, "groww_order_id": "GSAMPLE" + oid, "order_reference_id": "AP-" + oid.upper(), "symbol": symbol, "side": side, "qty": qty,
            "limit_price": px, "filled_quantity": qty, "average_fill_price": px, "placed_at": at}


ORDERS: list[dict[str, Any]] = [
    _filled("a1", "SAMPLE-A", "buy", 10, 100.0, "2026-12-10T10:05:00+05:30", "agent"),
    _filled("c1", "SAMPLE-C", "buy", 5, 200.0, "2026-12-10T11:20:00+05:30"),
    _filled("b1", "SAMPLE-B", "buy", 20, 100.0, "2026-12-11T09:40:00+05:30"),
    _filled("a2", "SAMPLE-A", "sell", 10, 112.5, "2026-12-12T13:15:00+05:30", "agent"),
    _filled("c2", "SAMPLE-C", "sell", 5, 190.0, "2026-12-14T10:10:00+05:30"),
    _filled("d1", "SAMPLE-D", "buy", 4, 75.0, "2026-12-14T14:05:00+05:30"),
    {"id": "e1", "groww_order_id": "GSAMPLEe1", "order_reference_id": "AP-E1", "symbol": "SAMPLE-E", "side": "buy", "qty": 8, "order_type": "LIMIT", "limit_price": 60.0,
     "order_status": "OPEN", "status": "open", "filled_quantity": 0, "placed_at": "2026-12-15T09:50:00+05:30", "source": "approvals"},
    {"id": "f1", "groww_order_id": "GSAMPLEf1", "order_reference_id": "AP-F1", "symbol": "SAMPLE-F", "side": "buy", "qty": 10, "order_type": "LIMIT", "limit_price": 50.0,
     "order_status": "CANCELLED", "status": "failed", "filled_quantity": 6, "average_fill_price": 50.0, "placed_at": "2026-12-15T10:00:00+05:30", "source": "approvals"},
    {"id": "g1", "groww_order_id": "GSAMPLEg1", "order_reference_id": "AP-G1", "symbol": "SAMPLE-B", "side": "sell", "qty": 3, "order_type": "LIMIT", "limit_price": 99.0,
     "order_status": "REJECTED", "status": "failed", "filled_quantity": 0, "placed_at": "2026-12-15T10:10:00+05:30", "source": "approvals",
     "remark": "Order rejected by the exchange: price outside the circuit limit " + MARKUP},
]
ORDER_ERROR = {"symbol": "SAMPLE-A", "side": "buy", "error": "the Groww API refused the call (invented)", "qty": 2}   # record_order_error: no Groww order id

RECS = [{"at": "2026-12-09T04:00:00+00:00", "action": "buy", "ticker": "SAMPLE-C", "headline": "Sample Investor Two bought SAMPLE-C <b>again</b>", "rationale": "An invented reason.",
         "confidence": "medium", "suggested_notional_usd": 1000.0, "currency": "INR", "investor": "Sample Investor Two"}]

# ---- deals the followed investors made, through the exchanges' normalisers ---------------------------------------------------------------
INVESTORS = ["Sample Investor One", "Sample Investor Two"]


def _nse(kind: str, day: str, who: str, sym: str, side: str, qty: str, px: str) -> DisclosedTrade:
    return nse._norm_deal({"date": day, "symbol": sym, "clientName": who, "buySell": side, "qty": qty, "watp": px}, kind)


def _pit(day: str, who: str, sym: str, ttype: str, qty: str, val: str) -> DisclosedTrade:
    return nse._norm_insider({"acqName": who, "symbol": sym, "tdpTransactionType": ttype, "secAcq": qty, "secVal": val, "acqfromDt": day, "intimDt": day})


def _bse(day: str, who: str, sym: str, side: str, qty: str, px: str) -> DisclosedTrade:
    return bse.to_trade({"date": day, "code": "500001", "name": "Sample Company A", "client": who, "side": side, "qty": qty, "price": px, "kind": "bulk"}, sym)


def _deals() -> list[DisclosedTrade]:
    one, two = INVESTORS
    out = [
        _nse("bulk", "2026-12-15", one, "SAMPLE-A", "BUY", "120000", "101.5"),
        _nse("block", "2026-12-15", two, "SAMPLE-B", "SELL", "45000", "99.2"),
        _pit("2026-12-14", one, "SAMPLE-C", "Pledge", "30000", ""),                      # a raw code the engine does not map: kept as written
        _pit("2026-12-14", two, "SAMPLE-A", "BUY", "5000", "510000"),
        _bse("2026-12-14", one, "SAMPLE-D", "S", "9000", "76.4"),
        _nse("bulk", "2026-12-13", two, "SAMPLE-E", "BUY", "250000", "61.0 <i>big</i>"),    # hostile text in the size
        quiver._norm_congress({"Representative": one, "Ticker": "SAMPLE-F", "Transaction": "Purchase", "TransactionDate": "2026-12-12", "ReportDate": "2026-12-13"}),   # empty size
        _nse("bulk", "2026-12-12", one, "SAMPLE-B", "BUY", "80000", "98.0"),
        _bse("2026-12-10", two, "SAMPLE-A", "B", "15000", "99.9"),
        _nse("block", "2026-12-09", one, "SAMPLE-C", "SELL", "7000", "195.0"),
        _nse("bulk", "2026-12-08", two, "SAMPLE-D", "BUY", "30000", "74.0"),
    ]
    for i in range(16):   # more than one page of twenty, and a spread of dates and sides
        who = (one, two)[i % 2]
        sym = "SAMPLE-" + "ABCDEF"[i % 6]
        out.append(_nse("bulk" if i % 3 else "block", f"2026-11-{28 - i:02d}", who, sym, "BUY" if i % 4 else "SELL", str(10000 + 500 * i), str(50 + i) + ".0"))
    return out


# ---- the books' rows ------------------------------------------------------------------------------------------------------------------------
def _insider_rows() -> list[dict[str, Any]]:
    people = ["Sample Insider One", "Sample Insider Two", "Sample Insider <b>Three</b>", "Sample Insider Four", "Sample Insider Five", "Sample Insider Six",
              "Sample Insider Seven", "Sample Insider Eight", "Sample Insider Nine", "Sample Insider Ten", "Sample Insider Eleven", "Sample Insider Twelve"]
    rows: list[dict[str, Any]] = []
    for i, person in enumerate(people):
        sym = "SAMPLE-" + "ABCDEF"[i % 6]
        company = "Sample Company " + "ABCDEF"[i % 6]
        for k in range(2 if i % 3 == 0 else 1):   # two filings for some people: the book sums them
            qty, px = 100000 + 7000 * i, 200 + 3 * i
            t = DisclosedTrade("insider", person, sym, "Purchase", f"2026-12-{14 - (i + k) % 12:02d}", f"2026-12-{15 - (i + k) % 12:02d}", f"{qty} sh (₹{qty * px})",
                               {"category": "Promoter" if i % 2 == 0 else "Director", "mode": "Market Purchase", "instrument": "Equity Shares", "company": company,
                                "qty": qty, "value": float(qty * px), "filed_at": "15-Dec-2026 09:30:00"})
            row = insider_watch.compact(t)
            assert row is not None
            rows.append(row)
    rows.append(insider_watch.compact(DisclosedTrade("insider", "Sample Insider One", "SAMPLE-A", "Sale", "2026-12-13", "2026-12-14", "100 sh (₹1000)",  # type: ignore[arg-type]
                                                     {"category": "Promoter", "mode": "Market Sale", "instrument": "Equity Shares", "qty": 100, "value": 1000.0})))
    return rows


def _fund_rows() -> list[dict[str, Any]]:
    funds = ["Sample Mutual Fund One", "Sample Mutual Fund <b>Two</b>", "Sample Insurance Company Three", "Sample Mutual Fund Four", "Sample Pension Fund Five",
             "Sample Mutual Fund Six", "Sample Mutual Fund Seven", "Sample Insurance Company Eight", "Sample Mutual Fund Nine", "Sample Pension Fund Ten",
             "Sample Mutual Fund Eleven", "Sample Insurance Company Twelve", "Sample Mutual Fund Thirteen"]
    rows: list[dict[str, Any]] = []
    for i, fund in enumerate(funds):
        sym = "SAMPLE-" + "ABCDEF"[i % 6]
        for k in range(2 if i % 4 == 0 else 1):
            qty, px = 900000 + 40000 * i, 120.0 + 2 * i
            t = DisclosedTrade("block" if i % 2 else "bulk", fund, sym, "Sale" if i % 5 == 4 else "Purchase", f"2026-12-{14 - (i + k) % 12:02d}", f"2026-12-{14 - (i + k) % 12:02d}",
                               f"{qty} sh @ ₹{px}", {"name": "Sample Company " + "ABCDEF"[i % 6]}, "BSE" if i % 3 == 0 and k == 0 else "NSE")
            row = big_money.compact(t)
            assert row is not None, fund
            rows.append(row)
    return rows


def _write_book(book: Any, rows: list[dict[str, Any]], **extra: Any) -> None:
    book._save({"updated": "2026-12-15T10:15:00+05:30", "days": 30, "rows": rows, "error": None, "error_at": None, **extra})


# ---- the fake price service ------------------------------------------------------------------------------------------------------------------
class _Prices:
    """Daily bars for `App.trade_worst`: SAMPLE-A never trades below its buy, SAMPLE-C dips under it, SAMPLE-B and the rest have no history."""

    def history_ohlc(self, sym: str, rng: str) -> list[dict[str, Any]]:
        if sym == "SAMPLE-A":
            return [{"date": f"2026-12-{d:02d}", "low": 101.0 + d % 3, "close": 100.0 + d % 4, "open": 100.0, "high": 120.0, "volume": 1} for d in range(8, 16)]
        if sym == "SAMPLE-C":
            return [{"date": f"2026-12-{d:02d}", "low": 188.0 if d == 11 else 195.0, "close": 200.0 if d <= 10 else 196.0, "open": 200.0, "high": 205.0, "volume": 1} for d in range(8, 16)]
        raise RuntimeError("no price history for " + sym + " (invented)")


def _settings(root: Path) -> Settings:
    root.mkdir(parents=True, exist_ok=True)
    base = Settings(anthropic_api_key="test", claude_model="m", market="in", data_source="nse", broker="local", quiver_api_key="qk",
                    groww_access_token=None, groww_api_key=None, groww_api_secret=None, groww_totp_secret=None, groww_live_orders=False,
                    groww_exchange="NSE", alpaca_key_id=None, alpaca_secret=None, alpaca_base_url="https://paper-api.alpaca.markets",
                    watch_investor=INVESTORS[0], watch_source="deals", paper_starting_cash=80_000, auto_trade=False, resend_api_key=None,
                    notify_email_to=None, notify_email_from="x <a@b.c>", notify_webhook_url=None, state_dir=root)
    return dataclasses.replace(base, watch_investors=list(INVESTORS))


class _Clock(datetime):
    @classmethod
    def now(cls, tz: Any = None) -> datetime:   # type: ignore[override]
        return NOW if tz is None else NOW.astimezone(tz)


PRICES = {"SAMPLE-B": 104.0}


def _app(root: Path, orders: bool = True, held: bool = True, deals: list[DisclosedTrade] | None = None, deals_error: str | None = None,
         more: dict[str, float] | None = None) -> tuple[App, list[DisclosedTrade]]:
    s = _settings(root)
    st = State(root / "state.json")
    if orders:
        for o in ORDERS:
            live.record_order(st, dict(o))
        with mock.patch.object(live, "datetime", _Clock):   # record_order_error stamps the real time and a reference made of it: the fixed clock instead
            live.record_order_error(st, ORDER_ERROR["symbol"], ORDER_ERROR["side"], ORDER_ERROR["error"], qty=ORDER_ERROR["qty"])
        for r in RECS:
            st.record_recommendation(dict(r))
    given = _deals() if deals is None else deals
    st.mark_seen(given[3:6])
    st.save(fresh_keys=())
    prices = {**PRICES, **(more or {})}
    broker = LocalPaperBroker(root / "pb.json", starting_cash=1000, price_fn=lambda x: prices.get(x, 1.0))
    if held:
        broker.seed([Position("SAMPLE-B", 20, 100.0, current_price=prices["SAMPLE-B"])] + [Position(s, 1, 1.0, current_price=p) for s, p in (more or {}).items()], cash=1000)
    app = App(s, broker=broker, dotenv=None)
    app.demo_trades = None   # the Live page
    app.prices = _Prices()
    app._deals_error = deals_error
    return app, given


def _snapshot(app: App, deals: list[DisclosedTrade]) -> dict[str, Any]:
    with mock.patch.object(App, "deals", lambda self: list(deals)), mock.patch.object(App, "holidays", None), \
            mock.patch.object(ui_mod, "_now", lambda: NOW.astimezone(timezone.utc).isoformat(timespec="seconds")):
        snap = app.snapshot()
    out = {k: snap[k] for k in KEEP if k in snap}
    out["settings"] = {k: snap["settings"][k] for k in SETTINGS_KEEP}
    return out


def _worst(app: App) -> dict[str, Any]:
    with mock.patch.object(ui_mod, "_now", lambda: NOW.astimezone(timezone.utc).isoformat(timespec="seconds")):
        return app.trade_worst()


def build(root: Path) -> dict[str, dict[str, Any]]:
    """{"deals-feeds": {...}}: the fixture file's contents, built under the empty directory `root`."""
    root = Path(root)
    out: dict[str, Any] = {}
    app, deals = _app(root / "live")
    out["state"] = _snapshot(app, deals)
    out["worst"] = _worst(app)
    priced, pdeals = _app(root / "priced", more={"SAMPLE-D": 78.0, "SAMPLE-F": 49.0})   # the same orders, with every held position priced: the unrealised figure is then known
    out["state_priced"] = _snapshot(priced, pdeals)
    empty, _ = _app(root / "empty", orders=False, held=False, deals=[])
    out["state_empty"] = _snapshot(empty, [])
    failed, fdeals = _app(root / "failed", orders=False, held=False, deals=_deals()[:3], deals_error="NSE did not answer in time (invented)")
    out["state_deals_failed"] = _snapshot(failed, fdeals)

    ins = InsiderBook(root / "insider", 1e7)
    _write_book(ins, _insider_rows())
    out["insider"] = ins.view()
    ins_failed = InsiderBook(root / "insider_failed", 1e7)
    _write_book(ins_failed, _insider_rows(), error="ConnectionError: NSE did not answer (invented)", error_at="2026-12-15T10:20:00+05:30")
    out["insider_failed"] = ins_failed.view()
    ins_nodata = InsiderBook(root / "insider_nodata", 1e7)
    out["insider_nodata"] = ins_nodata.view()
    ins_err = InsiderBook(root / "insider_err", 1e7)
    ins_err._save({"error": "ConnectionError: NSE did not answer (invented)", "error_at": "2026-12-15T10:20:00+05:30"})
    out["insider_error_only"] = ins_err.view()
    ins_quiet = InsiderBook(root / "insider_quiet", 1e7)
    _write_book(ins_quiet, [r for r in _insider_rows() if (r["value"] or 0) < 1e7][:1])
    out["insider_quiet"] = ins_quiet.view()

    funds = BigMoneyBook(root / "funds", 1e8)
    _write_book(funds, _fund_rows())
    out["funds"] = funds.view()
    funds_failed = BigMoneyBook(root / "funds_failed", 1e8)
    _write_book(funds_failed, _fund_rows(), error="ConnectionError: NSE did not answer (invented)", error_at="2026-12-15T10:20:00+05:30")
    out["funds_failed"] = funds_failed.view()
    return {"deals-feeds": out}
