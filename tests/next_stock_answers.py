"""The answers behind the full stock drawer and the US, UK and Japan stocks (stage 9b, part 4, task 4), built by the engine's own code from invented input.
`build(root)` returns the contents of the fixture file `stock-page.json`; tests/test_next_stock.py compares it with the saved file, so the fixture cannot drift from the code.

What is built, and by what:
  - `stock_*`: `StockService.get` (stockpage.py) over invented Yahoo modules, shareholding quarters, daily bars, index members and peers, with a hand-set clock.
  - `candles_*`: `App.candles`, which calls the engine's `build_candles` and `build_intraday`, over an invented price source; the one practice holding comes from a local account.
  - `news_*`: `news.news_for` over an invented feed, a real `NewsLog` in a temp folder and a stand-in tagger that answers labels set here (no language model is asked).
  - `search_*`: `App.search` over an invented answer of Yahoo's name search.
Nothing here touches the network, Groww or Claude: the builder runs inside the trip-wires of tests/next_settings_answers.py and fails if one is touched. Every name is invented:
SAMPLE-A to SAMPLE-F, SAMPLEUS.US, SAMPLEUK.L, SAMPLEJP.T, "Sample Company A", "Sample US Company"."""

from __future__ import annotations

import json
import math
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any
from unittest import mock

from tests.next_research_answers import NOW, _stock_app
from tests.next_settings_answers import assert_no_trips, boom, guarded
from trading_agent import markets, runner
from trading_agent import news as news_mod
from trading_agent import stockpage as sp
from trading_agent import ui as ui_mod
from trading_agent.ui import App

CRORE = 1e7
MARKUP = "<img src=x onerror=alert(1)>"


def _raw(v: float | None) -> dict[str, float]:
    return {} if v is None else {"raw": v}


def _end(iso: str) -> dict[str, float]:
    return {"raw": (date.fromisoformat(iso) - date(1970, 1, 1)).days * 86400}


def _statements(rows: list[tuple[str, float | None, float | None]]) -> dict[str, Any]:
    """Yahoo's block of periods, newest first as Yahoo sends it, from (end, revenue, net profit) in crore."""
    return {"incomeStatementHistory": [{"endDate": _end(e), "totalRevenue": _raw(None if r is None else r * CRORE), "netIncome": _raw(None if p is None else p * CRORE)} for e, r, p in reversed(rows)]}


QUARTERS = [("2025-09-30", 1200.0, 150.0), ("2025-12-31", 1260.0, 160.0), ("2026-03-31", 1310.0, 171.0), ("2026-06-30", 1290.0, 149.5), ("2026-09-30", 1405.0, 182.0)]
YEARS = [("2023-03-31", 3900.0, 420.0), ("2024-03-31", 4300.0, 505.0), ("2025-03-31", 4720.0, 560.0), ("2026-03-31", 5030.0, 631.0)]
LOSS_QUARTERS = [("2025-12-31", 300.0, 12.0), ("2026-03-31", 280.0, -40.0), ("2026-06-30", 0.0, -22.0), ("2026-09-30", 310.0, 5.0)]
LOSS_YEARS = [("2023-03-31", 1500.0, 90.0), ("2024-03-31", 1420.0, 30.0), ("2025-03-31", 1300.0, -110.0), ("2026-03-31", 1180.0, -65.0)]


def _modules(name: str, last: float, prev: float, *, currency: str | None = "INR", reports_in: str | None = "INR", cap: float = 2.5e11, quarters: list[Any] = QUARTERS, years: list[Any] = YEARS,
             kind: str = "EQUITY", eps: float | None = 5.0, pe: float | None = 22.5, summary: str | None = None, cash: tuple[float, float] | None = (1.1e10, 8.0e9)) -> dict[str, Any]:
    """An invented quoteSummary result in Yahoo's own shape."""
    price: dict[str, Any] = {"regularMarketPrice": _raw(last), "regularMarketOpen": _raw(round(prev * 1.005, 2)), "regularMarketPreviousClose": _raw(prev), "regularMarketDayHigh": _raw(round(max(last, prev) * 1.01, 2)),
                             "regularMarketDayLow": _raw(round(min(last, prev) * 0.99, 2)), "regularMarketVolume": _raw(654321), "longName": name}
    if currency:
        price["currency"] = currency
    fin: dict[str, Any] = {"debtToEquity": _raw(45.0), "returnOnEquity": _raw(0.2)}
    if reports_in:
        fin["financialCurrency"] = reports_in
    if cash:
        fin.update(operatingCashflow=_raw(cash[0]), freeCashflow=_raw(cash[1]))
    return {"price": price, "summaryDetail": {"trailingPE": _raw(pe), "marketCap": _raw(cap), "dividendYield": _raw(0.0125), "fiftyTwoWeekLow": _raw(round(prev * 0.75, 2)), "fiftyTwoWeekHigh": _raw(round(prev * 1.2, 2))},
            "defaultKeyStatistics": {"trailingEps": _raw(eps), "bookValue": _raw(25.0), "priceToBook": _raw(4.5)}, "financialData": fin,
            "assetProfile": {"sector": "Sample Sector", "industry": "Sample Industry", "website": "https://company.example.invalid/", "longBusinessSummary": summary or f"{name} makes invented goods in one invented town."},
            "quoteType": {"quoteType": kind}, "incomeStatementHistory": _statements(years), "incomeStatementHistoryQuarterly": _statements(quarters)}


FUND = {"price": {"regularMarketPrice": _raw(250.0), "regularMarketOpen": _raw(249.0), "regularMarketPreviousClose": _raw(248.0), "regularMarketDayHigh": _raw(251.0), "regularMarketDayLow": _raw(247.5),
                  "regularMarketVolume": _raw(12000), "longName": "Sample Index Fund F", "currency": "INR"},
        "summaryDetail": {"fiftyTwoWeekLow": _raw(200.0), "fiftyTwoWeekHigh": _raw(260.0)}, "quoteType": {"quoteType": "ETF"}}


def _bars(n: int, base: float, daily: float) -> list[dict[str, Any]]:
    """Invented daily bars, the last on 14 Dec 2026."""
    d0 = date(2026, 12, 14) - timedelta(days=n - 1)
    out = []
    for i in range(n):
        c = round(base * (1 + daily) ** i * (1 + 0.012 * math.sin(0.9 * i)), 2)
        out.append({"date": (d0 + timedelta(days=i)).isoformat(), "open": round(c * 0.995, 2), "high": round(c * 1.01, 2), "low": round(c * 0.99, 2), "close": c, "adj_close": c, "volume": 100000 + 10 * i})
    return out


def _intraday(days: tuple[str, ...], n: int, step: int) -> list[dict[str, Any]]:
    """Invented bars of `step` minutes from 09:15 India time on each day."""
    out = []
    for k, d in enumerate(days):
        t0 = datetime.fromisoformat(f"{d}T09:15:00+05:30")
        for i in range(n):
            c = round(110.0 + k + 0.4 * math.sin(0.8 * i), 2)
            out.append({"ts": (t0 + timedelta(minutes=step * i)).isoformat(), "date": d, "open": round(c - 0.1, 2), "high": round(c + 0.3, 2), "low": round(c - 0.3, 2), "close": c, "volume": 500 + i})
    return out


HOLDERS = [("30-SEP-2026", 60.0, 10.5, 12.25, 17.25), ("30-JUN-2026", 60.0, 10.1, 12.4, 17.5), ("31-MAR-2026", 61.2, None, 12.0, 26.8), ("31-DEC-2025", 61.2, 9.0, 12.3, 17.5), ("30-SEP-2025", 61.2, 8.8, 12.5, 17.5)]
PEERS = {"SAMPLE-A": (112.5, 108.0, 22.5), "SAMPLE-B": (100.0, 101.0, 18.0), "SAMPLE-C": (400.0, 400.0, 30.0), "SAMPLE-D": (150.0, 146.0, 24.0), "SAMPLE-E": (90.0, 88.2, None)}   # last, previous close, saved P/E


def _service(result: Any, *, bars: Any = None, holders: Any = HOLDERS, peers: Any = True, band: Any = 20) -> sp.StockService:
    """The engine's stock service over invented sources. A source that is an exception raises it."""
    def give(v: Any) -> Any:
        if isinstance(v, Exception):
            raise v
        return v
    members = [{"symbol": s, "name": f"Sample Company {s[-1]}", "industry": "Sample Industry"} for s in PEERS]
    return sp.StockService(sp.StockSources(
        modules=lambda y: give(result), daily_bars=lambda t, e: give(_bars(260, 80.0, 0.0012) if bars is None else bars), universe=lambda: give(peers) if isinstance(peers, Exception) else members if peers else [],
        shareholding=lambda s: give(holders if isinstance(holders, Exception) else [dict(zip(("date", "promoters", "fii", "dii", "public"), h, strict=True)) for h in holders]),
        peer_pe=lambda s: PEERS[s][2], price_pair=lambda s: PEERS[s][:2], face_value=lambda s: 1.0, band=lambda s: band), clock=lambda: NOW.timestamp())


def _stocks() -> dict[str, Any]:
    a, down = _modules("Sample Company A", 112.5, 108.0), RuntimeError("NSE did not answer (invented)")
    marked = _modules("Sample Company A", 112.5, 108.0, summary="An invented company. " + MARKUP + " stays text & is shown as written.")
    return {
        "stock_nse": _service(marked).get("SAMPLE-A"),
        "stock_bse": _service(_modules("Sample Company A", 112.4, 108.1)).get("SAMPLE-A", "BSE"),
        "stock_fund": _service(FUND, peers=False).get("SAMPLE-F"),
        "stock_no_holders": _service(a, holders=down).get("SAMPLE-A"),
        "stock_part_failed": _service(a, bars=RuntimeError("no price history (invented)"), peers=RuntimeError("the index list did not load (invented)")).get("SAMPLE-A"),
        "stock_loss": _service(_modules("Sample Company C", 41.0, 44.0, quarters=LOSS_QUARTERS, years=LOSS_YEARS, eps=-3.2, pe=None, cap=4.0e9, cash=(-2.0e8, -3.5e8)), bars=_bars(260, 90.0, -0.003), band=5).get("SAMPLE-C"),
        "stock_unread": _service(RuntimeError("Yahoo did not answer (invented)")).get("SAMPLE-B"),   # the other three sources did answer
        "stock_nothing": _service(RuntimeError("Yahoo did not answer (invented)"), bars=[], holders=[], peers=False).get("SAMPLE-B"),
        "stock_us": _service(_modules("Sample US Company", 212.4, 210.0, currency="USD", reports_in="USD", cap=3.05e12), bars=_bars(260, 150.0, 0.0012)).get("SAMPLEUS.US"),
        "stock_uk": _service(_modules("Sample UK Company", 72.5, 71.9, currency="GBp", reports_in="EUR", cap=1.84e10), bars=_bars(260, 60.0, 0.0008)).get("SAMPLEUK.L"),
        "stock_jp": _service(_modules("Sample Japan Company", 2850.0, 2901.0, currency="JPY", reports_in="JPY", cap=3.6e13), bars=_bars(60, 2900.0, -0.0005)).get("SAMPLEJP.T"),
    }


class _Prices:
    """The free price source as the chart reads it."""

    def history(self, sym: str, rng: str) -> list[dict[str, Any]]:
        return self.history_ohlc(sym, rng)

    def history_ohlc(self, sym: str, rng: str = "5y") -> list[dict[str, Any]]:
        if sym == "SAMPLE-B":
            raise RuntimeError("no price history (invented)")
        return _bars(260, 150.0 if markets.foreign_market(sym) else 80.0, 0.0012)

    def history_intraday(self, sym: str, interval: str = "15m", range_: str = "5d", ttl: float | None = None) -> list[dict[str, Any]]:
        if sym == "SAMPLE-B":
            raise RuntimeError("no intraday prices (invented)")
        return _intraday(("2026-12-14", "2026-12-15"), 13, int(interval.removesuffix("m")))


def _candles(app: App) -> dict[str, Any]:
    return {"candles_daily": app.candles("SAMPLE-A", "1M"), "candles_daily_bse": app.candles("SAMPLE-A", "1M", "BSE"), "candles_day": app.candles("SAMPLE-A", "1D"), "candles_week": app.candles("SAMPLE-A", "1W"),
            "candles_us": app.candles("SAMPLEUS.US", "1M"), "candles_none": app.candles("SAMPLE-B", "1M"), "candles_day_none": app.candles("SAMPLE-B", "1D")}


class _Feed:
    def fetch_company(self, symbol: str, name: str | None) -> tuple[list[dict[str, Any]], list[str]]:
        xml = """<rss><channel>
<item><title>Sample Company A wins an invented order - Example Wire</title><link>https://news.example.invalid/a/1</link><pubDate>Mon, 14 Dec 2026 08:30:00 GMT</pubDate></item>
<item><title>Sample Company A faces an invented inquiry - Example Daily</title><link>https://news.example.invalid/a/2</link><pubDate>Sun, 13 Dec 2026 04:00:00 GMT</pubDate></item>
<item><title>Sample Company A &lt;b&gt;holds&lt;/b&gt; a meeting - Example Wire</title><link>javascript:alert(1)</link><pubDate>Sat, 12 Dec 2026 04:00:00 GMT</pubDate></item>
</channel></rss>"""
        return news_mod.parse_rss(xml, "Example", split_publisher=True), []


class _Tagger:
    """Stands in for the language model: labels the first `n` headlines with the engine's own words."""
    LABELS = [("positive", "order_win", "high"), ("negative", "legal_regulatory", "medium"), ("neutral", "management", "low")]

    def __init__(self, n: int) -> None:
        self.n, self.name = n, "ollama:sample-model:1b" if n else "none"

    def tag_with_errors(self, items: list[dict[str, Any]]) -> tuple[dict[str, dict[str, str]], list[str]]:
        return {i["id"]: dict(zip(("sentiment", "event", "confidence"), t, strict=True)) for i, t in list(zip(items, self.LABELS, strict=False))[: self.n]}, []


def _news(root: Path) -> dict[str, Any]:
    return {f"news_{k}": {**news_mod.news_for("SAMPLE-A", "Sample Company A", _Feed(), _Tagger(n), news_mod.NewsLog(root / k)), "ticker": "SAMPLE-A"} for k, n in (("labelled", 3), ("half", 1), ("unlabelled", 0))}


YAHOO = [{"symbol": "SAMPLEUS", "quoteType": "EQUITY", "longname": "Sample US Company", "exchDisp": "NASDAQ"}, {"symbol": "SAMPLEUSB", "quoteType": "ETF", "shortname": "Sample US Fund", "exchDisp": "NYSEArca"},
         {"symbol": "SAMPLEUK.L", "quoteType": "EQUITY", "longname": "Sample UK Company", "exchDisp": "London"}, {"symbol": "SAMPLEJP.T", "quoteType": "EQUITY", "longname": "Sample Japan Company", "exchDisp": "Tokyo"},
         {"symbol": "SAMPLE=F", "quoteType": "FUTURE", "shortname": "An invented future"}]


class _Yahoo:
    def fetch_modules(self, sym: str, modules: str) -> dict[str, Any]:
        raise LookupError("no name for this code (invented)")   # the engine then keeps the code as typed

    def search(self, text: str) -> list[dict[str, Any]]:
        return YAHOO if text == "SAMPLE" else []


def _searches(app: App) -> dict[str, Any]:
    return {"search_us": app.search("sample", market="US"), "search_uk": app.search("sample", market="UK"), "search_jp": app.search("sample", market="JP"), "search_empty": app.search("zzqq", market="US")}


def build(root: Path) -> dict[str, Any]:
    """The contents of `stock-page.json`, built under the empty directory `root`."""
    root = Path(root)
    with guarded(), mock.patch.object(runner, "make_broker", boom("runner.make_broker")), mock.patch.object(ui_mod, "make_broker", boom("ui.make_broker")), mock.patch.object(App, "holidays", None):
        app = _stock_app(root / "app", None)
        app.prices, app.quote_service.provider = _Prices(), _Yahoo()
        out = {**_stocks(), **_candles(app), **_news(root / "news"), **_searches(app)}
    assert_no_trips()
    return json.loads(json.dumps(out))


if __name__ == "__main__":   # python -m tests.next_stock_answers: rebuild the fixture file (only when the engine's words or shapes changed on purpose)
    import tempfile
    target = Path(__file__).parent / "fixtures" / "next" / "stock-page.json"
    with tempfile.TemporaryDirectory() as tmp:
        target.write_text(json.dumps(build(Path(tmp)), indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
        print("wrote", target.name)
