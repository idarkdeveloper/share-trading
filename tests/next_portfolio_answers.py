"""The Portfolio page's second half (allocation, news, returns, dividends, realised profit, report import), built by the engine's own
code from invented input. `build(state_dir)` returns the two fixture files' contents; tests/test_next_pages.py compares them with the
saved files, so a fixture cannot drift from the code. Nothing here calls the network or Groww (the price service and the news service are
fakes). Every name is invented: SAMPLE-A to SAMPLE-I, "Sample Company A", "Sector One"."""

from __future__ import annotations

import base64
import json
from datetime import date, datetime
from pathlib import Path
from typing import Any
from unittest import mock

from trading_agent import equity_history, health, safety
from trading_agent import groww_reports as gr
from trading_agent import ui as ui_mod
from trading_agent.broker import LocalPaperBroker
from trading_agent.config import Settings
from trading_agent.timezones import IST
from trading_agent.ui import App

HERE = Path(__file__).parent
NOW = datetime(2026, 12, 15, 15, 40, tzinfo=IST)      # 10:10 UTC: after the fixtures' holdings were read
STAMP = "2026-12-15T10:10:00+00:00"                     # what ui._now() answers while the fixtures are built
IMPORTED = "2026-12-12T09:30:00+00:00"                  # when the invented reports were "imported"

CAPS = {"SAMPLE-A": "large", "SAMPLE-B": "large", "SAMPLE-D": "mid"}
SECTORS = {"SAMPLE-A": "Information Technology", "SAMPLE-B": "Financial Services", "SAMPLE-D": "Financial Services"}

DIV_TEXT = """Client name: Sample Person Client code: 0000000000
Equity dividends from 01-04-2025 to 10-12-2026
Company Name ISIN Ex Date Number of Shares Dividend per Share Net Dividend Amount
Sample Company A INE000A01011 28-01-2026 100 Rs. 4.5 Rs. 450.00
Sample Company B INE000B01012 22-05-2026 50 Rs. 10.0 Rs. 500.00
Sample Company D INE000D01014 14-10-2026 20 Rs. 12.5 Rs. 250.00
Sample Company A INE000A01011 03-12-2026 100 Rs. 5.0 Rs. 500.00
Total dividend amount Rs. 1,700.00
"""

LOT_HEAD = ["Stock name", "ISIN", "Quantity", "Buy date", "Buy price", "Buy value", "Sell date", "Sell price", "Sell value", "Realised P&L", "Remark"]
UNREAL_HEAD = ["Stock name", "ISIN", "Quantity", "Buy date", "Buy price", "Buy value", "Closing date", "Closing price", "Closing value", "Unrealised P&L", "Remark"]
PNL_ROWS: list[list[Any]] = [
    ["P&L Statement for stocks from 01-04-2025 to 10-12-2026"],
    ["Summary"], ["P&L"], ["Realised P&L", 1000.0], ["Unrealised P&L", 1000.0], ["Charges"],
    ["Brokerage", 20.0], ["STT", 15.0], ["DP Charges", 0.0], ["Total GST", 4.0], ["Total", 39.0], [],
    ["Realised trades"], [], LOT_HEAD,
    ["Sample Company A", "INE000A01011", 10.0, "01-05-2025", 100.0, 1000.0, "02-06-2026", 120.0, 1200.0, 200.0, ""],
    ["Sample Company B", "INE000B01012", 5.0, "10-03-2026", 200.0, 1000.0, "10-03-2026", 210.0, 1050.0, 50.0, "Intraday trade"],
    ["Sample Company D", "INE000D01014", 4.0, "01-09-2025", 250.0, 1000.0, "01-10-2026", 437.5, 1750.0, 750.0, ""],
    [], ["Unrealised trades"], [], UNREAL_HEAD,
    ["Sample Company A", "INE000A01011", 20.0, "01-07-2025", 100.0, 2000.0, "10-12-2026", 150.0, 3000.0, 1000.0, ""],
    [], ["Disclaimer: "], ["This report is provided at your request."],
]
# every lot opens and closes on one day: there is no money-weighted return to work out (returns_summary gives available: False)
PNL_ONE_DAY: list[list[Any]] = [
    ["P&L Statement for stocks from 10-12-2026 to 10-12-2026"], ["Summary"], ["P&L"], ["Realised P&L", 50.0], ["Unrealised P&L", 0.0], ["Charges"], ["Total", 5.0], [],
    ["Realised trades"], [], LOT_HEAD,
    ["Sample Company A", "INE000A01011", 5.0, "10-12-2026", 200.0, 1000.0, "10-12-2026", 210.0, 1050.0, 50.0, "Intraday trade"],
    [],
]


def _series(sym: str) -> list[dict[str, Any]]:
    """Invented fund prices: a rise of about one percent a month, one close a month."""
    base = {"NIFTYBEES": 100.0, "MID150BEES": 100.0}[sym]
    step = {"NIFTYBEES": 0.8, "MID150BEES": 1.4}[sym]
    days = ["2025-04-01", "2025-05-01", "2025-06-01", "2025-07-01", "2025-09-01", "2026-03-10", "2026-05-01", "2026-06-02", "2026-10-01", "2026-12-10"]
    return [{"date": d, "close": base + step * i, "adj_close": base + step * i} for i, d in enumerate(days)]


class _Prices:
    """Fund prices for two of the three benchmarks; the third raises, as a fund with no history does."""

    def history(self, sym: str, rng: str) -> list[dict[str, Any]]:
        if sym not in ("NIFTYBEES", "MID150BEES"):
            raise RuntimeError("no price history")
        return _series(sym)


def _xlsx(rows: list[list[Any]]) -> bytes:
    from tests.test_groww_reports import make_xlsx
    return make_xlsx({"Trade Level": rows})


def _app(state_dir: Path) -> App:
    s = Settings(anthropic_api_key="test", claude_model="m", market="us", data_source="quiver", broker="local", quiver_api_key="qk",
                 groww_access_token=None, groww_api_key=None, groww_api_secret=None, groww_totp_secret=None, groww_live_orders=False,
                 groww_exchange="NSE", alpaca_key_id=None, alpaca_secret=None, alpaca_base_url="https://paper-api.alpaca.markets",
                 watch_investor="Sample Investor One", watch_source="congress", paper_starting_cash=80_000, auto_trade=False, resend_api_key=None,
                 notify_email_to=None, notify_email_from="x <a@b.c>", notify_webhook_url=None, state_dir=state_dir)
    state_dir.mkdir(parents=True, exist_ok=True)
    app = App(s, broker=LocalPaperBroker(state_dir / "pb.json", starting_cash=1000, price_fn=lambda x: 1.0), dotenv=None)
    app.demo_trades = None   # the Live page
    return app


def _holdings(path: Path) -> dict[str, Any]:
    out: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))["holdings"]
    return out


def _analysis(app: App, holdings: dict[str, Any], caps: dict[str, str], sectors: dict[str, str]) -> dict[str, Any]:
    app._my_portfolio = holdings
    with mock.patch.object(app, "_cap_classes", lambda: caps), \
            mock.patch.object(app, "_index_members", lambda: [{"symbol": k, "industry": v} for k, v in sectors.items()]):
        return app.portfolio_analysis()


def _not_loaded(app: App) -> dict[str, Any]:
    """The engine's answer before /api/my-portfolio has run: nothing is held in memory yet."""
    app._my_portfolio = None
    return app.portfolio_analysis()


def _many() -> dict[str, Any]:
    """Nine invented stocks in nine invented sectors (the engine returns every sector; the page shows six and says so)."""
    letters = "ABCDEFGHI"
    rows = [{"symbol": f"SAMPLE-{c}", "kind": "equity", "qty": 10, "price": 10.0 * (9 - i), "value": 100.0 * (9 - i), "invested": 100.0 * (i + 1), "name": f"Sample Company {c}"}
            for i, c in enumerate(letters)]
    return {"linked": True, "at": "2026-12-15T04:59:00+00:00", "prices_as_of": "2026-12-15T04:59:00+00:00", "holdings": rows}


def _news(app: App, holdings: dict[str, Any]) -> dict[str, Any]:
    app._my_portfolio = holdings
    pub = {"SAMPLE-A": "2026-12-15T14:20:00+05:30", "SAMPLE-B": "2026-12-15T11:05:00+05:30", "SAMPLE-D": "2026-12-15T09:40:00+05:30"}
    items = {"SAMPLE-A": [{"title": "Sample Company A opens a new plant", "link": "https://example.invalid/news/a1", "source": "Sample Wire", "sentiment": "positive", "published": pub["SAMPLE-A"]},
                          {"title": "Sample Company A older note", "link": "https://example.invalid/news/a0", "source": "Sample Wire", "sentiment": "neutral", "published": "2026-12-15T08:00:00+05:30"}],
             "SAMPLE-B": [{"title": "Sample Company B reports a lower quarter", "link": "", "source": "Sample Daily", "sentiment": "negative", "published": pub["SAMPLE-B"]}],
             "SAMPLE-D": [{"title": "Sample Company D announces a dividend", "link": "http://example.invalid/news/d1", "source": "Sample Daily", "sentiment": "mystery", "published": pub["SAMPLE-D"]}]}

    class Svc:
        def for_symbol(self, sym: str, name: str | None = None, background: bool = False) -> dict[str, Any]:
            return {"items": items.get(sym, [])}

    def ohlc(sym: str, span: str = "5y") -> tuple[list[dict[str, Any]] | None, str | None]:
        if sym == "SAMPLE-D":
            return None, "no data"           # the change today is a nicety: null when the history is unavailable
        before = {"SAMPLE-A": 100.0, "SAMPLE-B": 180.0}[sym]   # the close before the latest bar
        return [{"close": 95.0}, {"close": before}, {"close": before + 1.0}], None

    app._news = Svc()
    with mock.patch.object(app, "_now_dt", lambda: NOW), mock.patch.object(app, "_held_symbols", lambda: {"SAMPLE-A", "SAMPLE-B", "SAMPLE-D"}), \
            mock.patch.object(app, "_screener_names", lambda syms: {s: f"Sample Company {s[-1]}" for s in syms}), mock.patch.object(app, "_ohlc", ohlc), \
            mock.patch.object(ui_mod, "_now", lambda: STAMP):
        return app.portfolio_news("127.0.0.1")


def _news_empty(app: App) -> dict[str, Any]:
    class Svc:
        def for_symbol(self, sym: str, name: str | None = None, background: bool = False) -> dict[str, Any]:
            return {"items": []}
    app._news = Svc()
    app._my_portfolio = {"linked": True, "holdings": []}
    with mock.patch.object(app, "_now_dt", lambda: NOW), mock.patch.object(app, "_held_symbols", lambda: {"SAMPLE-A"}), \
            mock.patch.object(app, "_screener_names", lambda syms: {}), mock.patch.object(ui_mod, "_now", lambda: STAMP):
        return app.portfolio_news("127.0.0.2")


def _rate_limited(app: App) -> dict[str, Any]:
    """The engine's own 429 text: the news bucket allows ten asks a minute per client."""
    from trading_agent.ask import RateLimited
    app._news = None
    for _ in range(11):
        try:
            app.portfolio_news("127.0.0.3")
        except RateLimited as e:
            return {"__error": {"status": 429, "message": str(e)}}
    raise AssertionError("the news bucket never refused")


def _save(state_dir: Path, kind: str, parsed: dict[str, Any], keep: dict[str, Any] | None = None) -> None:
    data: dict[str, Any] = dict(keep or {})
    data[kind] = {**parsed, "imported_at": IMPORTED}
    gr.path_for(state_dir).write_text(json.dumps(data), encoding="utf-8")


def _reports(state_dir: Path) -> dict[str, Any]:
    """The engine's GET /api/groww-reports for an empty state, both reports, the P&L alone, and a P&L with no return to work out."""
    out: dict[str, Any] = {}
    app = _app(state_dir)
    app.prices = _Prices()   # type: ignore[assignment]
    out["reports_empty"] = app.groww_reports(today=date(2026, 12, 12))
    div = gr.parse_dividend_text(DIV_TEXT)
    pnl = gr.parse_pnl_rows({"Trade Level": PNL_ROWS})
    _save(state_dir, "dividends", div)
    app._reports_cache = None
    out["reports_dividends_only"] = app.groww_reports(today=date(2026, 12, 12))
    _save(state_dir, "pnl", pnl, keep=json.loads(gr.path_for(state_dir).read_text(encoding="utf-8")))
    app._reports_cache = None
    out["reports"] = app.groww_reports(today=date(2026, 12, 12))
    gr.path_for(state_dir).unlink()
    _save(state_dir, "pnl", pnl)
    app._reports_cache = None
    out["reports_pnl_only"] = app.groww_reports(today=date(2026, 12, 12))
    _save(state_dir, "pnl", gr.parse_pnl_rows({"Trade Level": PNL_ONE_DAY}))
    app._reports_cache = None
    out["reports_no_return"] = app.groww_reports(today=date(2026, 12, 12))
    return out


def _imports(state_dir: Path) -> dict[str, Any]:
    """The engine's answers to POST /api/groww-report: two good files and the refusals a wrong file gets."""
    app = _app(state_dir)
    b64 = lambda b: base64.b64encode(b).decode()  # noqa: E731
    out: dict[str, Any] = {"import_pnl": app.import_groww_report("report.xlsx", b64(_xlsx(PNL_ROWS)))}
    with mock.patch.object(gr, "parse_dividend_pdf", lambda data: gr.parse_dividend_text(DIV_TEXT)):
        out["import_dividends"] = app.import_groww_report("report.pdf", b64(b"%PDF-1.4 stand-in"))
    refusals: dict[str, Any] = {}
    for key, name, data in (("not_a_report", "report.pdf", b64(b"hello")), ("wrong_workbook", "report.xlsx", b64(_xlsx([["Sheet is empty"]])))):
        try:
            app.import_groww_report(name, data)
        except ValueError as e:
            refusals[key] = {"__error": {"status": 400, "message": str(e)}}
    try:
        app.import_groww_report("report.pdf", "***not base64***")
    except ValueError as e:
        refusals["broken"] = {"__error": {"status": 400, "message": str(e)}}
    out["import_refused"] = refusals
    return out


OFFHOURS = datetime(2026, 12, 15, 8, 30, tzinfo=IST)   # before the open: the market is closed and the last close is 14 December 15:30
HISTORY = [("2026-11-20", 29000.0), ("2026-11-27", 29500.0), ("2026-12-04", 29200.0), ("2026-12-09", 29900.0), ("2026-12-10", 30800.0)]


def _offhours(root: Path) -> dict[str, Any]:
    """What goes with the off-hours saved copy (portfolio-saved.json): the engine's freshness answer for a time the market is closed, and the
    value history the engine would hold. App.my_portfolio writes the saved copy's value under the last close's date when the market is closed."""
    root.mkdir(parents=True, exist_ok=True)
    (root / safety.WATCH_FILE).write_text(json.dumps({"at": "2026-12-14T15:29:30+05:30", "every": 60, "last_error": None, "tick_finished": "2026-12-14T15:29:31+05:30"}), encoding="utf-8")
    fresh = safety.freshness(root, OFFHOURS, bar_at="2026-12-14", deals_at=datetime(2026, 12, 14, 15, 40, tzinfo=IST).timestamp())

    class _Weekdays:
        def is_trading_day(self, d: Any) -> bool:
            return bool(d.weekday() < 5)

    class _Cfg:
        state_dir = root

    fresh["watch_status"] = health.watch_status(_Cfg(), OFFHOURS, _Weekdays())   # App.freshness adds this beside the old `watch`
    saved = _holdings(HERE / "fixtures" / "next" / "portfolio-saved.json")
    for day, value in HISTORY:   # read live on earlier days, against the same invested amount
        equity_history.record_day(root, day, value, saved["invested"])
    equity_history.record_day(root, safety.last_close(OFFHOURS).date().isoformat(), saved["value"], saved["invested"])
    return {"freshness": fresh, "equity": {"days": equity_history.read_days(root)}}


def build(root: Path) -> dict[str, dict[str, Any]]:
    """{"portfolio-analysis": ..., "portfolio-reports": ..., "offhours-saved": ...}: the fixture files' contents, built under the empty directory `root`."""
    live = _holdings(HERE / "fixtures" / "next" / "portfolio-live.json")
    app = _app(root / "a")
    with_bond = {**live, "holdings": [*live["holdings"], {"symbol": "SAMPLE-F", "name": "Sample Company F", "kind": "bond", "qty": 1, "price": 10000.0,
                                                          "value": 10000.0, "invested": 10000.0, "pl": 0.0, "pl_pct": 0.0}]}
    many = _many()
    analysis = {
        "analysis": _analysis(app, live, CAPS, SECTORS),
        "analysis_debt_and_gaps": _analysis(app, with_bond, {}, {}),
        "analysis_many_sectors": _analysis(app, many, {f"SAMPLE-{c}": "mid" for c in "ABCDEFGHI"}, {f"SAMPLE-{c}": f"Sector {w}" for c, w in zip("ABCDEFGHI", ("One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"))}),
        "analysis_not_loaded": _not_loaded(_app(root / "f")),
        "analysis_unavailable": _analysis(app, {"linked": True, "error": "Groww is not linked"}, {}, {}),
        "news": _news(app, live),
        "news_empty": _news_empty(_app(root / "b")),
        "news_rate_limited": _rate_limited(_app(root / "c")),
    }
    reports = {**_reports(root / "d"), **_imports(root / "e")}
    return {"portfolio-analysis": analysis, "portfolio-reports": reports, "offhours-saved": _offhours(root / "g")}
