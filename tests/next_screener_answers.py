"""The Screener's answers (the stock table of each list), built by the engine's own code from invented input.
`build(root)` returns the contents of `tests/fixtures/next/screener.json`; tests/test_next_screener.py rebuilds it and compares it with the saved file,
so a fixture cannot drift from the code.

What is built, and by what:
  - every answer is `App.screener_data(key)` itself (the real path: the saved files for "held", the followed investors' deals for "bought", then
    `ScreenerService.snapshot`), so the shapes and the words are the engine's. The 400 is the real handler's (`ui.make_server`, a GET over 127.0.0.1).
  - the service is a real `ScreenerService` over fakes: a price source of invented bars (the last bar dated 14 Dec 2026, or 26 Sep 2025 for `stale`), a
    fundamentals source of invented figures, a band book and a buy-filter book that answer in the engine's words, and the engine's own
    `TradingViewColumns` over a fake session whose answer goes through the engine's `parse_scan` and `summary_label` (so the Summary words exist in the
    fixture, and the page is proven to leave them out). `generated_at` is stamped by a datetime the builder fixes at NOW, and every clock the
    service reads is fixed.
  - nothing is waited on by sleeping: one worker fills the list in order, the last stock's price read is held on a `threading.Event` the builder sets
    once the fill has reached it (so every stock before it is stored), and the fill is then waited on with `ScreenerService.wait()`.
No broker the dashboard could trade through is ever built, nothing touches the network, and every name is invented: SAMPLE-A to SAMPLE-F, SAMPLE-X,
"Sample Company A", "Sample Investor One", SAMPLEUS.US. What the engine does not produce is not invented here: while a price read is held no company
figures are in at all (the fill reads them only after every price), so `pending` carries no P/E or market cap."""

from __future__ import annotations

import http.client
import json
import math
import threading
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any
from unittest import mock

from trading_agent import screener as screener_mod
from trading_agent.quiver import DisclosedTrade
from trading_agent.runner import SNAPSHOT_FILE
from trading_agent.screener import ScreenerService
from trading_agent.screener_markets import fund_fields, market_info
from trading_agent.timezones import IST
from trading_agent.tvscreener import TradingViewColumns
from trading_agent.ui import App, make_server, sample_app

from tests.next_research_answers import _settings

NOW = datetime(2026, 12, 15, 10, 30, tzinfo=IST)   # 15 Dec 2026, 10:30 IST: the clock of every answer; fixtures never read the real date
EPOCH = NOW.timestamp()
MARKUP = "<img src=x onerror=alert(1)>"
LAST_BAR = date(2026, 12, 14)
STALE_BAR = date(2025, 9, 26)
BARS = 300
HOLD = "SAMPLE-E"   # the stock whose price read waits on the event; last in the list, so every stock before it is stored when the read reaches it
# symbol: (name, industry). The markup is in the places the engine passes text through: a company name, an industry, an investor name.
MEMBERS: list[tuple[str, str, str]] = [
    ("SAMPLE-A", "Sample Company A", "Sample Industry One"),
    ("SAMPLE-B", "Sample Company B " + MARKUP, "Sample Industry Two"),
    ("SAMPLE-C", "Sample Company C", "Sample Industry One"),
    ("SAMPLE-D", "Sample Company D", "Sample Industry " + MARKUP),
    ("SAMPLE-X", "Sample Company X", "Sample Industry Two"),
    (HOLD, "Sample Company E", "Sample Industry Two"),
]
# growth a day, a wobble that makes the line a line, a day's volume (shares): SAMPLE-D is thin and falls (it fails the trend and liquidity rules)
SHAPES = {"SAMPLE-A": (0.0021, 0.02, 2_400_000), "SAMPLE-B": (0.0012, 0.03, 1_800_000), "SAMPLE-C": (0.0004, 0.015, 3_000_000),
          "SAMPLE-D": (-0.0009, 0.04, 9_000), "SAMPLE-E": (0.0030, 0.05, 1_200_000), "SAMPLE-F": (0.0007, 0.02, 2_000_000)}
FUNDS = {"SAMPLE-A": {"pe": 28.4, "market_cap": 2.4e12, "dividend_yield": 0.0120}, "SAMPLE-B": {"pe": 15.2, "market_cap": 9.5e11, "dividend_yield": 0.0405},
         "SAMPLE-C": {"pe": None, "market_cap": 6.1e11, "dividend_yield": 0.0}, "SAMPLE-D": {"pe": 61.7, "market_cap": 8.0e10, "dividend_yield": 0.0031},
         "SAMPLE-X": {"pe": 19.0, "market_cap": 3.3e11, "dividend_yield": 0.0150}, "SAMPLE-E": {"pe": 33.3, "market_cap": 1.4e12, "dividend_yield": 0.0}}
# what the scanner would say: -1 to 1, which the engine's own summary_label turns into words
TV_ROWS = {"SAMPLE-A": (0.62, "Sample Sector One", "Sample Industry One", 12.5), "SAMPLE-B": (0.21, "Sample Sector Two", "Sample Industry Two", -4.25),
           "SAMPLE-C": (0.02, None, None, None), "SAMPLE-D": (-0.31, "Sample Sector Two", "Sample Industry Two", 0.5),
           "SAMPLE-X": (-0.55, "Sample Sector One", "Sample Industry One", 3.75), "SAMPLE-E": (-0.7, "Sample Sector One", "Sample Industry One", None)}


def _bars(last: date, shape: tuple[float, float, int], base: float, currency: str | None = None) -> list[dict[str, Any]]:
    growth, wobble, volume = shape
    out = []
    for i in range(BARS):
        close = round(base * math.exp(growth * i + wobble * math.sin(i / 7.0 + base)), 2)
        bar = {"date": (last - timedelta(days=BARS - 1 - i)).isoformat(), "close": close, "adj_close": close, "volume": float(volume + (i % 5) * 1000)}
        if currency:
            bar["currency"] = currency
        out.append(bar)
    return out


class _Prices:
    """The price source: `history(symbol, range)` as the screener calls it. One stock raises, one waits on the event."""

    def __init__(self, table: dict[str, list[dict[str, Any]]], fail: tuple[str, ...] = (), hold: str | None = None):
        self.table, self.fail, self.hold = table, fail, hold
        self.reached, self.release = threading.Event(), threading.Event()

    def history(self, symbol: str, range_: str = "2y") -> list[dict[str, Any]]:
        if symbol in self.fail:
            raise LookupError(f"Yahoo has no price history for {symbol} (sample)")
        if symbol == self.hold:
            self.reached.set()
            assert self.release.wait(30), "the builder never released the held stock"
        return self.table[symbol]


class _Funds:
    def __init__(self, table: dict[str, dict[str, Any]]):
        self.table = table

    def get(self, symbol: str) -> dict[str, Any]:
        return {**self.table[symbol], "quote_type": "EQUITY"}


class _Bands:
    """The price-band book as the screener reads it: `rule(symbol)["label"]`, in the engine's words."""

    def rule(self, symbol: str) -> dict[str, Any]:
        return {"label": {"SAMPLE-A": "5%", "SAMPLE-B": "no band"}.get(symbol)}


class _Filters:
    """The buy-filter book as the screener reads it: `check(symbol)` and `note()`. SAMPLE-D is on an ASM list; the pledge data is missing."""

    def check(self, symbol: str) -> dict[str, Any]:
        if symbol == "SAMPLE-D":
            return {"block": True, "flags": ["ASM Stage 1"], "reasons": ["on NSE's Additional Surveillance Measure list (ASM Stage 1); not bought"], "results_due": None}
        return {"block": False, "flags": [], "reasons": [], "results_due": None}

    def note(self) -> str | None:
        return "filter data unavailable: promoter pledges (buys are held back only by the other rules)"


class _Response:
    status_code = 200

    def __init__(self, payload: dict[str, Any]):
        self.payload = payload

    def json(self) -> dict[str, Any]:
        return self.payload


class _Session:
    """TradingView's scanner, answered with invented columns for exactly the stocks asked for (the engine's parse_scan reads it)."""

    def post(self, url: str, json: dict[str, Any], headers: dict[str, str], timeout: float) -> _Response:
        data = []
        for tv in json["symbols"]["tickers"]:
            sym = tv.split(":", 1)[1].replace("_", "-")
            if sym in TV_ROWS:
                data.append({"s": tv, "d": list(TV_ROWS[sym])})
        return _Response({"data": data})


def _tv(root: Path, mode: str) -> TradingViewColumns:
    """The engine's own TradingView module in one of its states: on, off (not switched on), refused (the server), or backing off (the saved file says until when)."""
    enabled, role = mode != "off", "server" if mode == "refused" else "local"
    if mode == "backoff":
        root.mkdir(parents=True, exist_ok=True)
        (root / "tradingview_backoff.json").write_text(json.dumps({"until": EPOCH + 24 * 3600, "why": "HTTP 429"}), encoding="utf-8")
    return TradingViewColumns(root, enabled=lambda: enabled, role=lambda: role, session=_Session(), clock=lambda: EPOCH)


class _FixedDatetime(datetime):
    @classmethod
    def now(cls, tz: Any = None) -> Any:   # screener._payload stamps generated_at with datetime.now(timezone.utc)
        return NOW.astimezone(tz) if tz else NOW.replace(tzinfo=None)


class World:
    """One dashboard (`App`) over a state folder of its own, with its screener service built over the fakes above."""

    def __init__(self, root: Path, *, last_bar: date = LAST_BAR, hold: bool = False, tv: str = "on", files: bool = True, dead: tuple[str, ...] = ()):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        settings = _settings(self.root)
        self.app = App(settings, dotenv=None)
        self.app.clock = lambda: NOW
        if files:   # saved state the held flag reads: the last snapshot of the account, and the practice account's file
            (self.root / SNAPSHOT_FILE).write_text(json.dumps({"saved_at": "2026-12-14T16:00:00+05:30", "holdings": [
                {"symbol": "SAMPLE-A", "qty": 5, "avg_price": 100.0, "kind": "equity"}]}), encoding="utf-8")
            (self.root / "paper_broker.json").write_text(json.dumps({"cash": 80000.0, "orders": [], "positions": {"SAMPLE-C": {"qty": 3, "avg_price": 100.0}}}), encoding="utf-8")
        buy = DisclosedTrade(source="insider", investor="Sample Investor One " + MARKUP, ticker="SAMPLE-C", transaction="Purchase",
                             transaction_date=(NOW - timedelta(days=3)).date().isoformat(), report_date=(NOW - timedelta(days=2)).date().isoformat(), size="2000 shares", raw={})
        old = DisclosedTrade(source="insider", investor="Sample Investor One", ticker="SAMPLE-A", transaction="Purchase",
                             transaction_date=(NOW - timedelta(days=40)).date().isoformat(), report_date=(NOW - timedelta(days=39)).date().isoformat(), size="100 shares", raw={})
        sale = DisclosedTrade(source="insider", investor="Sample Investor Two", ticker="SAMPLE-B", transaction="Sale",
                              transaction_date=(NOW - timedelta(days=2)).date().isoformat(), report_date=(NOW - timedelta(days=1)).date().isoformat(), size="500 shares", raw={})
        self.app._deals, self.app._deals_at = [buy, old, sale], time.time()
        symbols = [m[0] for m in MEMBERS]
        self.prices = _Prices({s: _bars(last_bar, SHAPES[s], 100.0 + 25 * i) for i, s in enumerate(symbols) if s != "SAMPLE-X"}, fail=("SAMPLE-X",), hold=HOLD if hold else None)

        def load(name: str) -> list[dict[str, str]]:
            if name in dead:
                raise ConnectionError("NSE did not answer (sample)")
            return [{"symbol": s, "name": n, "industry": i} for s, n, i in MEMBERS]
        self.svc = ScreenerService(prices=self.prices, fundamentals=_Funds(FUNDS), load_universe=load, bands=lambda: _Bands(), tv=_tv(self.root, tv), filters=lambda: _Filters(),
                                   names=lambda syms: {s: n for s, n, _ in MEMBERS if s in syms}, workers=1, fund_workers=1, pace=0, sleep=lambda s: None, clock=lambda: EPOCH)
        self.app._screener = self.svc

    def read(self, key: str) -> dict[str, Any]:
        """The answer of GET /api/screener?universe=<key>, taken from the method the route calls."""
        return json.loads(json.dumps(self.app.screener_data(key)))

    def filled(self, key: str) -> dict[str, Any]:
        """Ask once (which starts the list's fill), wait for the fill, and ask again."""
        self.read(key)
        assert self.svc.wait(30), "the fill did not finish"
        return self.read(key)


def _foreign(world: World, key: str, members: list[dict[str, str]] | None, last_bar: date = LAST_BAR) -> ScreenerService:
    """A US, UK or Japan list, as screener_markets.make_service builds it but over fakes: its own meta, the market's fundamentals fields, no India-only data."""
    def load(name: str) -> list[dict[str, str]]:
        if members is None:
            raise ConnectionError("Wikipedia did not answer (sample)")
        return list(members)
    syms = [m["symbol"] for m in members or []]
    prices = _Prices({s: _bars(last_bar, SHAPES[("SAMPLE-A", "SAMPLE-B", "SAMPLE-C")[i % 3]], 50.0 + 11 * i, currency="USD") for i, s in enumerate(syms)})
    funds = _Funds({s: {"pe": 20.0 + i, "market_cap": 1.0e11, "dividend_yield": 0.01 * i} for i, s in enumerate(syms)})
    svc = ScreenerService(prices=prices, fundamentals=funds, load_universe=load, workers=1, fund_workers=1, pace=0, sleep=lambda s: None, clock=lambda: EPOCH,
                          fund_fn=fund_fields, turnover_floor=0.0, meta=lambda k: market_info(k, now=NOW))
    world.app._screener_foreign[key] = svc
    return svc


def _asked(app: App, path: str) -> tuple[int, Any]:
    """A GET to the real handler (the server on 127.0.0.1, a port of its own)."""
    srv = make_server(app, "127.0.0.1", 0)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        c = http.client.HTTPConnection("127.0.0.1", srv.server_address[1], timeout=30)
        c.request("GET", path, headers={"Accept": "application/json"})
        r = c.getresponse()
        return r.status, json.loads(r.read().decode("utf-8"))
    finally:
        srv.shutdown()
        srv.server_close()


def build(root: Path) -> dict[str, Any]:
    root = Path(root)
    out: dict[str, Any] = {}
    with mock.patch.object(screener_mod, "datetime", _FixedDatetime):
        # the list filling: not here yet; four stocks priced, one failed and one held; then every stock in
        w = World(root / "main", hold=True)
        out["first"] = w.read("NIFTY50")
        assert w.prices.reached.wait(30), "the fill never reached the held stock"
        out["pending"] = w.read("NIFTY50")
        w.prices.release.set()
        assert w.svc.wait(30), "the fill did not finish"
        out["complete"] = w.read("NIFTY50")
        # a list whose newest price is nine months old, a list that is dead
        out["stale"] = World(root / "stale", last_bar=STALE_BAR).filled("NIFTY50")
        out["dead"] = World(root / "dead", dead=("NIFTY100",)).filled("NIFTY100")
        # the lists made from saved state: what you hold, what a followed investor bought, and nothing held
        out["holdings"] = World(root / "holdings").filled("HOLDINGS")
        out["holdings_empty"] = World(root / "empty", files=False).filled("HOLDINGS")
        out["deals"] = World(root / "deals").filled("DEALS")
        nobody = World(root / "nodeals", files=False)
        nobody.app._deals = []   # no disclosed deal at all (the dashboard already holds an empty list, so nothing is fetched)
        out["deals_empty"] = nobody.filled("DEALS")
        # the TradingView columns in each state the engine reports them
        out["tv_backoff"] = World(root / "tvb", tv="backoff").filled("NIFTY50")
        out["tv_refused"] = World(root / "tvr", tv="refused").filled("NIFTY50")
        out["tv_off"] = World(root / "tvo", tv="off").filled("NIFTY50")
        # other markets, view only, each with its own market block; one dead list
        o = World(root / "other")
        members = [{"symbol": "SAMPLEUS.US", "name": "Sample Company U", "industry": "Sample Industry One", "code": "SAMPLEUS.US"},
                   {"symbol": "SAMPLEUSB.US", "name": "Sample Company V", "industry": "Sample Industry Two", "code": "SAMPLEUSB.US"},
                   {"symbol": "SAMPLEUSC.US", "name": "Sample Company W", "industry": "Sample Industry Two", "code": "SAMPLEUSC.US"}]
        us = _foreign(o, "SP500_US", members)
        uk = _foreign(o, "FTSE100_UK", None)
        o.read("SP500_US")
        o.read("FTSE100_UK")
        assert us.wait(30) and uk.wait(30)
        out["us"], out["uk_dead"] = o.read("SP500_US"), o.read("FTSE100_UK")
        # the offline sample dashboard, and the two failed reads: the engine's own 400, and the client's words for a server error
        out["sample"] = json.loads(json.dumps(sample_app(_settings(root / "sample"), None).screener_data("NIFTY50")))
        status, body = _asked(w.app, "/api/screener?universe=SENSEX")
        assert status == 400, (status, body)
        out["bad"] = {"__error": {"status": status, "message": body["error"]}}
        out["failed"] = {"__error": {"status": 500, "message": "The engine answered with an error (500)."}}
    return out
