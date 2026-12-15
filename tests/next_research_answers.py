"""The AI research page's answers (recommendations, track record, recent runs), built by the engine's own code from invented input.
`build(root)` returns the fixture file's contents; tests/test_next_research.py compares them with the saved
`tests/fixtures/next/research.json`, so a fixture cannot drift from the code.

What is built, and by what:
  - `state`: `App.snapshot()` itself over a state file written by `State.record_recommendation`, `State.dismiss_recommendation`,
    `State.record_run` and `State.mark_seen` (the clock of each record is passed in, so a rebuild is identical), with the followed
    investors' deals supplied through `App.deals` as `DisclosedTrade` objects. Only the keys the page reads are kept.
  - `approvals`: `App.approvals("state")` with approvals switched off, which answers `{"on": false}`.
  - `scorecard`: `scorecard.score_recommendations` over those same stored recommendations, with the cost model and the benchmark rule
    `App.scorecard` uses, a fake price source of invented bars, and fake index membership. Nothing touches the network or a broker, and
    no broker named "groww" is ever built.
Every name is invented: SAMPLE-A to SAMPLE-F, "Sample Investor One"."""

from __future__ import annotations

import dataclasses
import math
from types import SimpleNamespace
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from unittest import mock

from trading_agent import ui as ui_mod
from trading_agent import big_money, insider_watch, news as news_mod, nse
from trading_agent import bands as bands_mod
from trading_agent import indian_filters as filters_mod
from trading_agent import stockpage as sp
from trading_agent.agent import PRICES_PER_MTOK, Usage
from trading_agent.candles import build_candles
from trading_agent.instruments import CompanyNames
from trading_agent.momentum import MomentumScreen
from trading_agent.broker import LocalPaperBroker
from trading_agent.config import Settings
from trading_agent.costs import cost_model_for
from trading_agent.quiver import DisclosedTrade
from trading_agent.scorecard import score_recommendations
from trading_agent.state import State
from trading_agent.ui import App

NOW = datetime(2026, 12, 15, 10, 30, tzinfo=timezone(timedelta(hours=5, minutes=30)))   # 15 Dec 2026, 10:30 IST
MODEL = "sample-model"                       # priced for this fixture through the engine's own price table (see _runs)
MODEL_B = "sample-model-b <i>unpriced</i>"   # not in the table, so the engine's cost for it is None; markup in an engine-written text
KEEP = ("now", "page", "settings", "connections", "halt", "deals", "recommendations", "runs")
SETTINGS_KEEP = ("market", "currency", "watch_investor", "investors", "auto_trade", "real_orders_persisted", "auto_trade_persisted")
MARKUP = "<img src=x onerror=alert(1)> Sample reason with <b>markup</b> & a quote \" and an apostrophe '."

# ---- the recommendations the agent's own tool would have stored (agent.py send_recommendation), with the time each was made --------
RECS: list[dict[str, Any]] = [
    {"at": "2026-09-01T04:00:00+00:00", "action": "buy", "ticker": "SAMPLE-A", "headline": "Sample Investor One bought SAMPLE-A; you hold none",
     "rationale": "An invented reason. The deal is large against the usual size, the price is above its 200-day average and the sector is steady. The risk is a broad fall.",
     "confidence": "high", "suggested_notional_usd": 25000.0, "currency": "INR", "investor": "Sample Investor One"},
    {"at": "2026-09-03T04:00:00+00:00", "action": "sell", "ticker": "SAMPLE-C", "headline": "Sample Investor Two sold SAMPLE-C; you hold some",
     "rationale": "An invented reason. The seller has cut the position twice this quarter.", "confidence": "medium", "suggested_notional_usd": 15000.0,
     "currency": "INR", "investor": "Sample Investor Two"},
    {"at": "2026-09-04T04:00:00+00:00", "action": "watch", "ticker": "SAMPLE-D", "headline": "SAMPLE-D is worth watching",
     "rationale": "An invented reason. Nothing to do yet.", "confidence": "low", "suggested_notional_usd": 0.0, "currency": "INR", "investor": ""},
    {"at": "2026-09-05T04:00:00+00:00", "action": "hold", "ticker": "SAMPLE-A", "headline": "Keep SAMPLE-A",
     "rationale": "An invented reason. The thesis has not changed.", "confidence": "medium", "suggested_notional_usd": 0.0, "currency": "INR", "investor": ""},
    {"at": "2026-09-10T04:00:00+00:00", "action": "buy", "ticker": "SAMPLE-F", "headline": "Sample Investor One bought SAMPLE-F",
     "rationale": "An invented reason. Its price history cannot be read, so it cannot be scored.", "confidence": "low", "suggested_notional_usd": 10000.0,
     "currency": "INR", "investor": "Sample Investor One"},
    {"at": "2026-11-10T04:00:00+00:00", "action": "buy", "ticker": "SAMPLE-B", "headline": "Sample Investor One bought SAMPLE-B",
     "rationale": "An invented reason. A small buy, kept small on purpose.", "confidence": "medium", "suggested_notional_usd": 20000.0,
     "currency": "INR", "investor": "Sample Investor One"},
    {"at": "2026-12-10T04:00:00+00:00", "action": "buy", "ticker": "SAMPLE-E", "headline": "Sample Investor Two bought SAMPLE-E <b>today</b>",
     "rationale": MARKUP, "confidence": "medium", "suggested_notional_usd": 30000.0, "currency": "INR", "investor": "Sample Investor Two"},
    {"at": "2026-12-12T04:00:00+00:00", "action": "watch", "ticker": "PORTFOLIO", "headline": "A general note on the whole portfolio",
     "rationale": "An invented general note: the book is concentrated in two names.", "confidence": "medium", "suggested_notional_usd": 0.0, "currency": "INR", "investor": ""},
    {"at": "2026-12-14T04:00:00+00:00", "action": "sell", "ticker": "SAMPLE-C", "headline": "Sample Investor Two sold more SAMPLE-C",
     "rationale": "An invented reason. Made after the last price bar, so no trading day follows it yet.", "confidence": "medium", "suggested_notional_usd": 12000.0,
     "currency": "INR", "investor": "Sample Investor Two"},
]
DISMISSED = 2   # SAMPLE-D's watch note was dismissed by the owner

# ---- runs, oldest first, as the runner's own record_run calls store them; usage is what agent.Usage computes ---------------------------
def _usage(model: str, scale: int) -> dict[str, Any]:
    u = Usage()
    for _ in range(3):
        u.add(model, SimpleNamespace(input_tokens=7000 * scale, output_tokens=600 * scale, cache_read_input_tokens=3000 * scale, cache_creation_input_tokens=400 * scale))
    return u.to_dict()


def _runs() -> list[dict[str, Any]]:
    with mock.patch.dict(PRICES_PER_MTOK, {MODEL: (2.0, 10.0, 0.2)}):   # an invented price for an invented model, through the engine's own cost code
        priced, big, unpriced = _usage(MODEL, 1), _usage(MODEL, 4), _usage(MODEL_B, 1)
    return [
        {"at": "2026-12-14T03:30:00+00:00", "new_trades": 3, "baseline": True},
        *({"at": f"2026-12-14T0{4 + i}:30:00+00:00", "new_trades": 0, "skipped": True} for i in range(5)),
        {"at": "2026-12-14T09:30:00+00:00", "new_trades": 2, "dry_run": True},
        {"at": "2026-12-14T10:30:00+00:00", "new_trades": 2, "recommendations": 2, "orders": 0, "model": MODEL, "refusal": False, "fallback_used": False,
         "stop": "end_turn", "usage": priced},
        {"at": "2026-12-14T11:30:00+00:00", "new_trades": 1, "recommendations": 0, "orders": 1, "model": MODEL_B, "refusal": True, "fallback_used": True,
         "stop": "refusal", "usage": unpriced},
        {"at": "2026-12-15T02:30:00+00:00", "new_trades": 1, "recommendations": 1, "orders": 0, "model": MODEL, "refusal": False, "fallback_used": False,
         "stop": "step_limit", "usage": big},
        {"at": "2026-12-15T03:30:00+00:00", "new_trades": 0, "skipped": True},
        {"at": "2026-12-15T04:30:00+00:00", "new_trades": 1, "recommendations": 1, "orders": 0, "model": MODEL, "refusal": False, "fallback_used": False,
         "stop": "max_tokens", "usage": priced},
    ]


# ---- deals the followed investors made ---------------------------------------------------------------------------------------------
DEALS: list[DisclosedTrade] = [
    DisclosedTrade("bulk", "Sample Investor One", "SAMPLE-A", "Purchase", "2026-12-12", "2026-12-12", "1000 sh @ ₹100", {}, "NSE"),
    DisclosedTrade("insider", "Sample Investor Two", "SAMPLE-E", "Sale", "2026-12-12", "2026-12-13", "500 sh (₹25000)", {}, "NSE"),
    DisclosedTrade("bulk", "Sample Investor One", "SAMPLE-A", "Purchase", "2026-11-20", "2026-11-20", "400 sh @ ₹98", {}, "NSE"),
    DisclosedTrade("bulk", "Sample Investor One", "SAMPLE-A", "Purchase", "2026-08-28", "2026-08-29", "800 sh @ ₹95 <i>big</i>", {}, "NSE"),   # before the first SAMPLE-A call
]


# ---- fake outside world --------------------------------------------------------------------------------------------------------------
def _bars(start: str, days: int, daily: float, phase: float = 0.0, base: float = 100.0) -> list[dict[str, Any]]:
    d0 = date.fromisoformat(start)
    px = [round(base * (1 + daily) ** i * (1 + 0.008 * math.sin(1.9 * i + phase)), 4) for i in range(days)]   # a steady drift with a daily wobble, as a real price has
    return [{"date": (d0 + timedelta(days=i)).isoformat(), "close": p, "adj_close": p, "volume": 1000} for i, p in enumerate(px)]


class _Prices:
    """Invented price bars to 14 Dec 2026. SAMPLE-A runs far ahead of its fund, SAMPLE-B a hair ahead (less than the round-trip cost),
    SAMPLE-C behind it; SAMPLE-F's history cannot be read."""
    DAILY = {"NIFTYBEES": 0.0005, "MID150BEES": 0.0004, "SAMPLE-A": 0.0030, "SAMPLE-B": 0.00060, "SAMPLE-C": 0.0001, "SAMPLE-D": 0.0006, "SAMPLE-E": 0.0007}

    def history(self, sym: str, rng: str) -> list[dict[str, Any]]:
        if sym == "SAMPLE-F":
            raise RuntimeError("no price history (invented) <script>x</script>")
        return _bars("2026-07-01", 167, self.DAILY[sym], phase=len(sym) + ord(sym[-1]) % 7)


class _Membership:
    def __init__(self, members: set[str]) -> None:
        self._m, self.known_since, self.warnings = members, "2000-01-01", []

    def members_on(self, day: str) -> set[str]:
        return self._m


def _memberships() -> dict[str, Any]:
    large = {"SAMPLE-A", "SAMPLE-B", "SAMPLE-C", "SAMPLE-E", "SAMPLE-F"}
    return {"NIFTY50": _Membership(large), "NIFTY100": _Membership(large), "NIFTYMIDCAP150": _Membership({"SAMPLE-D"}), "NIFTYSMALLCAP250": _Membership(set())}


def _settings(root: Path) -> Settings:
    root.mkdir(parents=True, exist_ok=True)
    base = Settings(anthropic_api_key="test", claude_model="m", market="in", data_source="nse", broker="local", quiver_api_key="qk",
                    groww_access_token=None, groww_api_key=None, groww_api_secret=None, groww_totp_secret=None, groww_live_orders=False,
                    groww_exchange="NSE", alpaca_key_id=None, alpaca_secret=None, alpaca_base_url="https://paper-api.alpaca.markets",
                    watch_investor="Sample Investor One", watch_source="deals", paper_starting_cash=80_000, auto_trade=False, resend_api_key=None,
                    notify_email_to=None, notify_email_from="x <a@b.c>", notify_webhook_url=None, state_dir=root)
    return dataclasses.replace(base, watch_investors=["Sample Investor One", "Sample Investor Two"])


def _write_state(root: Path, recs: list[dict[str, Any]], runs: list[dict[str, Any]], seen: list[DisclosedTrade]) -> None:
    st = State(root / "state.json")
    for r in recs:
        st.record_recommendation(dict(r))
    if recs:
        st.dismiss_recommendation(DISMISSED)
    for r in runs:
        st.record_run(dict(r))
    st.mark_seen(seen)
    st.save(fresh_keys=())


def _snapshot(root: Path, recs: list[dict[str, Any]], runs: list[dict[str, Any]], deals: list[DisclosedTrade], seen: list[DisclosedTrade]) -> dict[str, Any]:
    s = _settings(root)
    _write_state(root, recs, runs, seen)
    app = App(s, broker=LocalPaperBroker(root / "pb.json", starting_cash=1000, price_fn=lambda x: 1.0), dotenv=None)
    app.demo_trades = None   # the Live page
    with mock.patch.object(App, "deals", lambda self: list(deals)), mock.patch.object(App, "holidays", None), \
            mock.patch.object(ui_mod, "_now", lambda: NOW.astimezone(timezone.utc).isoformat(timespec="seconds")):
        snap = app.snapshot()
    out = {k: snap[k] for k in KEEP}
    out["settings"] = {k: snap["settings"][k] for k in SETTINGS_KEEP}
    return out


def _scorecard(root: Path, recs: list[dict[str, Any]]) -> dict[str, Any]:
    _write_state(root, recs, [], [])
    stored = State(root / "state.json").data.get("recommendations", [])
    cm = cost_model_for("in")   # the same two lines App.scorecard has
    return score_recommendations(stored, _Prices(), benchmark="^NSEI", cost_model=cm if hasattr(cm, "round_trip") else None, memberships=_memberships() if stored else None)


def _approvals_off(root: Path) -> dict[str, Any]:
    app = App(_settings(root), broker=LocalPaperBroker(root / "pb.json", starting_cash=1000, price_fn=lambda x: 1.0), dotenv=None)
    app.demo_trades = None
    return app.approvals("state")


def build(root: Path) -> dict[str, Any]:
    root = Path(root)
    out: dict[str, Any] = {}
    out["state"] = _snapshot(root / "state", RECS, _runs(), DEALS, DEALS[1:2])
    out["state_empty"] = _snapshot(root / "state_empty", [], [], [], [])
    out["approvals"] = _approvals_off(root / "approvals")
    out["scorecard"] = _scorecard(root / "scorecard", RECS)
    out["scorecard_empty"] = _scorecard(root / "scorecard_empty", [])
    return {"research": out, "research-stock": build_stock(root)}


# ======================= the stock look-up and the stock drawer (research-stock.json) =====================================================
SAMPLE_NAMES = {f"SAMPLE-{c}": f"Sample Company {c}" for c in "ABCDEF"}
LOOKUP_PRICE = {"SAMPLE-A": 112.5, "SAMPLE-C": 410.0}   # SAMPLE-B has no price (its price function raises)


def _ohlc(days: int, daily: float, phase: float = 0.0, start: str = "2026-09-25") -> list[dict[str, Any]]:
    """Invented daily bars to 14 Dec 2026 with open, high, low, close, adj_close and volume."""
    d0 = date.fromisoformat(start)
    out = []
    for i in range(days):
        c = round(100.0 * (1 + daily) ** i * (1 + 0.006 * math.sin(1.7 * i + phase)), 2)
        out.append({"date": (d0 + timedelta(days=i)).isoformat(), "open": round(c * 0.995, 2), "high": round(c * 1.01, 2), "low": round(c * 0.99, 2),
                    "close": c, "adj_close": c, "volume": 100000 + 10 * i})
    return out


class _Hist:
    """History for the momentum screen and the lookup's year of closes: SAMPLE-A has more than 200 days, the others too few for a 200-day average."""

    def history(self, sym: str, rng: str) -> list[dict[str, Any]]:
        return _ohlc(300 if sym == "SAMPLE-A" else 90, 0.0015 if sym == "SAMPLE-A" else -0.002, start="2026-02-18" if sym == "SAMPLE-A" else "2026-09-16")


class _Data:
    def announcements(self, ticker: str, limit: int = 8) -> list[dict[str, Any]]:
        rows = [{"seq_id": "1", "symbol": "SAMPLE-A", "sm_name": "Sample Company A", "sort_date": "2026-12-12 17:45:02", "desc": "Outcome of Board Meeting",
                 "attchmntText": "The board met on 12 December and approved a sample dividend. <b>Markup</b> in the filing text stays text.", "attchmntFile": "https://nsearchives.example.invalid/corp/sample-a-board.pdf"},
                {"seq_id": "2", "symbol": "SAMPLE-A", "sm_name": "Sample Company A", "sort_date": "2026-12-05 09:10:00", "desc": "Analysts Meet",
                 "attchmntText": "Intimation of an analysts meet.", "attchmntFile": "//evil.example/redirect.pdf"},
                {"seq_id": "3", "symbol": "SAMPLE-A", "sm_name": "Sample Company A", "sort_date": "2026-11-28 12:00:00", "desc": "Updates", "attchmntText": "", "attchmntFile": ""}]
        return [nse._norm_announcement(r) for r in rows][:limit]


class _EmptyData:
    def announcements(self, ticker: str, limit: int = 8) -> list[dict[str, Any]]:
        raise RuntimeError("NSE did not answer (invented)")


def _names() -> CompanyNames:
    nm = CompanyNames(Path("/nonexistent-cache"))
    nm._nse, nm._groww, nm._face = dict(SAMPLE_NAMES), {}, {}   # preloaded: the real search code over invented names, no network
    return nm


def _stock_app(root: Path, data: Any) -> App:
    root.mkdir(parents=True, exist_ok=True)

    def price(sym: str) -> float:
        if sym not in LOOKUP_PRICE:
            raise RuntimeError("no price (invented)")
        return LOOKUP_PRICE[sym]
    broker = LocalPaperBroker(root / "pb.json", starting_cash=80_000, price_fn=price, currency="INR")
    broker.submit_order("SAMPLE-A", "buy", qty=10)   # the one practice holding
    app = App(_settings(root), broker=broker, dotenv=None)
    app.demo_trades = None
    app.prices = _Hist()
    app.momentum = MomentumScreen(app.prices)
    app._data = data
    app._names = _names()
    return app


def _book_files(root: Path) -> None:
    now = NOW.replace(hour=9, minute=0)
    bands_mod.BandBook(root).save({"SAMPLE-A": None, "SAMPLE-C": 5, "SAMPLE-B": 10}, now.date())
    fb = filters_mod.FilterBook(root, now_fn=lambda: NOW)
    fb.store("asm", {"SAMPLE-C": "ASM Stage 1"}, now.date(), now)
    fb.store("gsm", {}, now.date(), now)
    fb.store("results", {"SAMPLE-C": [{"date": "2026-12-17", "filed": None}]}, now.date(), now)   # no pledge list: "filter data unavailable"


def _stock_error_payload() -> dict[str, Any]:
    """The stock service when Yahoo does not answer: no figures and the engine's own error text."""
    def down(y: str) -> dict[str, Any]:
        raise RuntimeError("Yahoo did not answer (invented)")
    src = sp.StockSources(modules=down, shareholding=lambda s: [], daily_bars=lambda t, e: [], universe=lambda: [], peer_pe=lambda s: None, price_pair=lambda s: None,
                          face_value=lambda s: None, band=lambda s: None)
    got = sp.StockService(src, clock=lambda: NOW.timestamp()).get("SAMPLE-A")
    return {k: got[k] for k in ("ticker", "exchange", "name", "fund", "price", "week52", "fundamentals", "fetched_at", "error", "errors")}


def _stock_payload() -> dict[str, Any]:
    def raw(v: float) -> dict[str, float]:
        return {"raw": v}
    result = {"price": {"regularMarketPrice": raw(112.5), "regularMarketOpen": raw(110.0), "regularMarketPreviousClose": raw(108.0), "regularMarketDayHigh": raw(113.0),
                        "regularMarketDayLow": raw(109.5), "regularMarketVolume": raw(654321), "longName": "Sample Company A"},
              "summaryDetail": {"trailingPE": raw(22.5), "marketCap": raw(2.5e11), "dividendYield": raw(0.0125), "fiftyTwoWeekLow": raw(80.0), "fiftyTwoWeekHigh": raw(130.0)},
              "defaultKeyStatistics": {"trailingEps": raw(5.0), "bookValue": raw(25.0), "priceToBook": raw(4.5)},
              "financialData": {"debtToEquity": raw(45.0), "returnOnEquity": raw(0.2)}, "assetProfile": {"sector": "Sample Sector", "industry": "Sample Industry"}, "quoteType": {"quoteType": "EQUITY"}}
    uni = [{"symbol": "SAMPLE-A", "name": "Sample Company A", "industry": "Sample Industry"}]
    src = sp.StockSources(modules=lambda y: result, shareholding=lambda s: [{"date": "30-SEP-2026", "promoters": 60.0, "public": 40.0, "fii": None, "dii": None}], daily_bars=lambda t, e: _ohlc(90, 0.002),
                          universe=lambda: uni, peer_pe=lambda s: None, price_pair=lambda s: None, face_value=lambda s: 1.0, band=lambda s: 20)
    got = sp.StockService(src, clock=lambda: NOW.timestamp()).get("SAMPLE-A")
    return {k: got[k] for k in ("ticker", "exchange", "name", "fund", "price", "week52", "fundamentals", "fetched_at", "error", "errors")}


class _Feed:
    def fetch_company(self, symbol: str, name: str | None) -> tuple[list[dict[str, Any]], list[str]]:
        xml = """<rss><channel>
<item><title>Sample Company A wins an invented order - Example Wire</title><link>https://news.example.invalid/a/1</link><pubDate>Fri, 11 Dec 2026 08:30:00 GMT</pubDate></item>
<item><title>Analysts <b>raise</b> a target on Sample Company A - Example Daily</title><link>http://news.example.invalid/a/2</link><pubDate>Thu, 10 Dec 2026 04:00:00 GMT</pubDate></item>
<item><title>A headline whose link is not a web address - Example Wire</title><link>javascript:alert(1)</link><pubDate>Wed, 09 Dec 2026 04:00:00 GMT</pubDate></item>
</channel></rss>"""
        return news_mod.parse_rss(xml, "Example", split_publisher=True), []


class _FailFeed:
    def fetch_company(self, symbol: str, name: str | None) -> tuple[list[dict[str, Any]], list[str]]:
        return [], ["news: RuntimeError: the feed did not answer (invented)"]


class _PartFeed(_Feed):
    def fetch_company(self, symbol: str, name: str | None) -> tuple[list[dict[str, Any]], list[str]]:
        items, _ = super().fetch_company(symbol, name)
        return items[:1], ["second feed: TimeoutError: no answer (invented)"]


class _NoTagger:
    name = "none"


def _insider_error_view(root: Path) -> dict[str, Any]:
    """The book kept from an earlier read, with the error the latest read left (insider_watch.InsiderBook: {"error": ...} beside the rows)."""
    rows = [insider_watch.compact(DisclosedTrade("insider", "Sample Person One", "SAMPLE-A", "Purchase", "2026-12-10", "2026-12-11", "5000 sh (₹550000)",
                                                 {"company": "Sample Company A", "personCategory": "Promoter Group", "acqMode": "Market Purchase"}))]
    book = insider_watch.InsiderBook(root)
    book._save({"updated": "2026-12-14T10:00:00+05:30", "days": 30, "rows": rows, "seen": [], "error": "NSE refused the request (invented)"})
    return book.view("SAMPLE-A")


def _insider_view(root: Path) -> dict[str, Any]:
    rows = [insider_watch.compact(t) for t in (
        DisclosedTrade("insider", "Sample Person One", "SAMPLE-A", "Purchase", "2026-12-10", "2026-12-11", "5000 sh (₹550000)",
                       {"company": "Sample Company A", "personCategory": "Promoter Group", "acqMode": "Market Purchase", "qty": 5000, "value": 550000, "filed_at": "2026-12-11T10:00:00+05:30"}),
        DisclosedTrade("insider", "Sample Person Two", "SAMPLE-A", "Sale", "2026-12-01", "2026-12-02", "1000 sh (₹105000)", {"company": "Sample Company A", "personCategory": "Director", "acqMode": "Market Sale"}))]
    book = insider_watch.InsiderBook(root)
    book._save({"updated": "2026-12-15T10:00:00+05:30", "days": 30, "rows": rows, "seen": [], "error": None})
    return book.view("SAMPLE-A"), book.view("SAMPLE-D")


def _funds_view(root: Path) -> dict[str, Any]:
    rows = [big_money.compact(t) for t in (
        DisclosedTrade("bulk", "Sample Mutual Fund One", "SAMPLE-A", "Purchase", "2026-12-09", "2026-12-09", "200000 sh @ ₹110", {"name": "Sample Company A"}, "NSE"),
        DisclosedTrade("block", "Sample Insurance Two", "SAMPLE-A", "Sale", "2026-12-02", "2026-12-02", "50000 sh @ ₹104", {"name": "Sample Company A"}, "BSE"))]
    book = big_money.BigMoneyBook(root)
    book._save({"updated": "2026-12-15T10:00:00+05:30", "days": 30, "rows": rows, "seen": [], "error": None})
    return book.view("SAMPLE-A")


def build_stock(root: Path) -> dict[str, Any]:
    root = Path(root) / "stock"
    out: dict[str, Any] = {}
    _book_files(root)
    app = _stock_app(root, _Data())
    with mock.patch.object(bands_mod, "book_for", lambda s: bands_mod.BandBook(Path(s.state_dir), now_fn=lambda: NOW)), \
            mock.patch.object(filters_mod, "filters_for", lambda s, **k: filters_mod.FilterBook(Path(s.state_dir), now_fn=lambda: NOW)), \
            mock.patch.object(App, "holidays", None):
        out["search"] = app.search("sample")
        out["search_one"] = app.search("SAMPLE-A")
        out["search_none"] = app.search("zzzz")
        trim = ("history",)
        out["lookup"] = {k: v for k, v in app.lookup("SAMPLE-A").items() if k not in trim}
        out["lookup_band"] = {k: v for k, v in app.lookup("SAMPLE-C").items() if k not in trim}
        out["lookup_unpriced"] = {k: v for k, v in app.lookup("SAMPLE-B").items() if k not in trim}
        out["announcements"] = app.announcements("SAMPLE-A")
        out["announcements_error"] = _stock_app(root / "e", _EmptyData()).announcements("SAMPLE-A")
    out["stock"] = _stock_payload()
    bars = _ohlc(60, 0.002, start="2026-10-16")
    out["candles"] = {r: build_candles("SAMPLE-A", r, bars, None) for r in ("1M", "6M")}
    out["candles_empty"] = build_candles("SAMPLE-A", "6M", [], None)
    out["news"] = {**news_mod.news_for("SAMPLE-A", "Sample Company A", _Feed(), _NoTagger(), None), "ticker": "SAMPLE-A"}
    out["stock_error"] = _stock_error_payload()
    out["news_error"] = {**news_mod.news_for("SAMPLE-A", "Sample Company A", _FailFeed(), _NoTagger(), None), "ticker": "SAMPLE-A"}
    out["news_partial"] = {**news_mod.news_for("SAMPLE-A", "Sample Company A", _PartFeed(), _NoTagger(), None), "ticker": "SAMPLE-A"}
    out["insider_error"] = _insider_error_view(root / "insE")
    out["news_empty"] = {"items": [], "errors": [], "tagger": "none", "ticker": "SAMPLE-A"}
    out["insider_for"], out["insider_empty"] = _insider_view(root / "ins")
    out["funds_for"] = _funds_view(root / "funds")
    return out
