"""The view files the phone reads: written from local files and the dashboard's own read helpers, never from Groww.

Fakes and temporary folders only; the clock is injected; no real network (the real-App test replaces every way to a
network socket and records what was asked for). All names, symbols and figures here are invented."""

import dataclasses
import json
import os
import re
import socket
import stat
import urllib.request
from typing import Any
from datetime import datetime, timedelta
from types import SimpleNamespace
from pathlib import Path

import pytest

from trading_agent import app_feed, app_views, live_approval
from trading_agent.quiver import DisclosedTrade
from trading_agent.timezones import IST

ROOT = Path(__file__).resolve().parent.parent
NOW = datetime(2026, 12, 14, 10, 0, 0, tzinfo=IST)
AS_OF = "2026-12-14T10:00:00+05:30"

STOPPED = "All trading is stopped. Only python -m trading_agent kill-switch --release, run on the server, undoes this."
HALT = {"at": "2026-12-14T09:00:00+05:30", "by": "terminal"}


@pytest.mark.parametrize("kw,badge,text", [
    (dict(auto_trade=False, real_orders=False, approvals=None, halt=None), "recommend", "Recommendations only: no orders"),
    (dict(auto_trade=False, real_orders=True, approvals=None, halt=None), "recommend-live",
     "Recommendations only: real orders are switched on, nothing places them"),
    (dict(auto_trade=True, real_orders=False, approvals=None, halt=None), "practice", "Practice: the agent trades practice money"),
    (dict(auto_trade=True, real_orders=False, approvals="dry", halt=None), "practice", "Practice: the agent trades practice money"),
    (dict(auto_trade=False, real_orders=False, approvals="dry", halt=None), "dry", "Dry run: approvals go to practice"),
    (dict(auto_trade=False, real_orders=True, approvals="dry", halt=None), "dry", "Dry run: approvals go to practice"),
    (dict(auto_trade=False, real_orders=True, approvals="live", halt=None), "approve", "Real orders: you approve each"),
    (dict(auto_trade=True, real_orders=True, approvals=None, halt=None), "auto", "Real orders: the agent places them itself"),
    (dict(auto_trade=True, real_orders=True, approvals="live", halt=None), "auto", "Real orders: the agent places them itself"),
    (dict(auto_trade=False, real_orders=True, approvals="live", halt=HALT), "stopped", STOPPED),
    (dict(auto_trade=True, real_orders=True, approvals=None, halt=HALT), "stopped", STOPPED),
    # approvals reported by the engine outrank the practice row, whatever the saved flags say (the riskier reading)
    (dict(auto_trade=True, real_orders=False, approvals="live", halt=None), "approve", "Real orders: you approve each"),
    (dict(auto_trade=False, real_orders=False, approvals="live", halt=None), "approve", "Real orders: you approve each"),
    (dict(auto_trade=False, real_orders=True, approvals="weird", halt=None), "approve", "Real orders: you approve each"),
    (dict(auto_trade=False, real_orders=False, approvals="weird", halt=None), "approve", "Real orders: you approve each"),
])
def test_mode_badge(kw, badge, text):
    assert app_views.mode_badge(**kw) == {"badge": badge, "text": text}


def test_a_flag_counts_only_when_it_is_exactly_true():
    for odd in (1, "true", "yes", [True], None):
        assert app_views.mode_badge(auto_trade=odd, real_orders=odd, approvals=None, halt=None)["badge"] == "recommend"


def test_any_halt_object_stops_everything_even_an_empty_one():
    assert app_views.mode_badge(auto_trade=True, real_orders=True, approvals="live", halt={})["badge"] == "stopped"


def test_the_seven_texts_are_the_laptop_shells_texts_byte_for_byte():
    js = (ROOT / "trading_agent" / "ui" / "next" / "app.js").read_bytes().decode("utf-8")
    texts = {app_views.mode_badge(auto_trade=a, real_orders=r, approvals=ap, halt=h)["text"]
             for a in (True, False) for r in (True, False) for ap in (None, "dry", "live") for h in (None, HALT)}
    assert len(texts) == 7
    for t in texts:
        assert f'"{t}"' in js, t


# -- fakes ---------------------------------------------------------------------------------------------------------
class FakeNames:
    def _nse_names(self):
        return {"SAMPLEB": "Sample Beta Industries Limited", "SAMPLEA": "Sample Alpha Limited"}


class FakePrices:
    def __init__(self, app):
        self._app = app

    def history_ohlc(self, symbol, range_="1y", ttl=None):
        self._app.price_calls.append(symbol)
        return [{"date": f"2026-{1 + i // 28:02d}-{1 + i % 28:02d}", "open": 10.0 + i, "high": 11.0 + i, "low": 9.0 + i,
                 "close": 10.5 + i, "volume": 100 + i} for i in range(300)]

    def dividends(self, symbol, range_="10y"):
        assert range_ == "10y"
        if symbol == "NODIV":
            raise LookupError("no dividend data")
        return [{"date": f"20{10 + i}-07-15", "amount": 1.0 + i} for i in range(14)] + [
            {"date": "not a day", "amount": 5.0}, {"date": "2026-01-01", "amount": 0.0}, "junk"]

    def history_intraday(self, symbol, interval="15m", range_="5d", ttl=300.0):
        assert (interval, range_) == ("5m", "1d")
        return [{"ts": f"2026-12-{day}T09:{15 + 5 * i:02d}:00+05:30", "date": f"2026-12-{day}", "open": 50.0 + i,
                 "high": 51.0 + i, "low": 49.0 + i, "close": 50.5 + i, "volume": 7} for day in (10, 11) for i in range(3)]


def _deal(ticker="SAMPLEA", investor="Alpha Person", source="bulk", n=1):
    return DisclosedTrade(source=source, investor=investor, ticker=ticker, transaction="Purchase",
                          transaction_date="2026-12-10", report_date="2026-12-11", size=f"{n}00", raw={"secret": "x"})


class FakeMomentum:
    def stats(self, symbol):
        return {"last_close": 123.5, "as_of": "2026-12-11", "bars": 300, "ret_1m": -0.103, "ret_3m": -0.13, "ret_6m": -0.198,
                "ret_12m": 0.02, "ret_12_1": 0.051, "ma200": 189.18, "above_200dma": False, "avg_turnover_60d": 1.0e9,
                "pct_from_52w_high": -0.263, "verdict": "weak"}


class FakeApp:
    """Records every public attribute the views read, so a test can prove which ones were never touched."""

    def __init__(self):
        object.__setattr__(self, "called", [])
        object.__setattr__(self, "price_calls", [])
        object.__setattr__(self, "_deals", [_deal(), _deal("SAMPLEB", "Beta Promoter", "insider", 2),
                                            _deal("SAMPLEA", "Gamma Mutual Fund", "bulk", 3)])
        object.__setattr__(self, "stock_error", None)
        object.__setattr__(self, "_reports", {"dividends": None, "pnl": None, "returns": None, "skipped": []})
        object.__setattr__(self, "ann_calls", [])

    def __getattribute__(self, name):
        if not name.startswith("_") and name not in ("called", "price_calls", "stock_error", "ann_calls"):
            object.__getattribute__(self, "called").append(name)
        return object.__getattribute__(self, name)

    def deals(self, refresh=False):
        if isinstance(self._deals, BaseException):
            raise self._deals
        return self._deals

    def groww_reports(self):
        return self._reports

    def paper_accounts(self):
        return {"universe": "NIFTYMIDCAP150", "accounts": [{"key": "forward", "title": "Forward test", "started": False}]}

    def health(self):
        return {"at": AS_OF, "sources": [{"id": "deals", "status": "ok"}], "counts": {"ok": 1}}

    def orders(self, limit=50):
        return [{"symbol": "SAMPLEA", "side": "buy", "qty": 3, "at": AS_OF, "live": True, "nested": {"x": 1}}]

    @property
    def names(self):
        return FakeNames()

    @property
    def prices(self):
        return FakePrices(self)

    def stock(self, ticker, exchange="NSE"):
        if self.stock_error:
            raise self.stock_error
        return {"ticker": ticker, "name": f"{ticker} Limited", "source": "Yahoo Finance", "error": None,
                "price": {"last": 123.5, "prev_close": 120.0, "open": 121.0, "day_low": 119.5, "day_high": 124.0,
                          "volume": 1405079, "at": "2026-12-11T10:00:00+00:00"},
                "week52": {"low": 90.0, "high": 150.0},
                "circuit": {"state": "band", "band": "10%", "lower": 108.0, "upper": 132.0},
                "fundamentals": {"fund": False, "market_cap_cr": 199051.0, "market_cap_text": "1,99,051 Cr", "pe": 17.16,
                                 "pb": 1.92, "roe": 0.1118, "eps": 9.3, "dividend_yield": 0.0247, "book_value": 83.18,
                                 "debt_to_equity": 0.97, "face_value": 1.0, "industry_pe": 16.9, "nested": {"x": 1}},
                "industry_pe_n": 18,
                "financials": {"quarterly": [{"end": "2026-09-30", "label": "Sep '26", "revenue_cr": 100.0,
                                              "profit_cr": 10.0, "revenue_change": 0.05, "profit_change": None}],
                               "yearly": [{"end": "2026-03-31", "label": "Mar '26", "revenue_cr": 400.0, "profit_cr": 40.0,
                                           "revenue_change": 0.75, "profit_change": 0.15}],
                               "growth": {"revenue": {"y1": 0.752, "cagr3": 0.216}, "profit": {"y1": 0.15, "cagr3": 0.012}}},
                "about": {"summary": "Makes sample steel. See https://example.invalid/about for more.", "sector": "Materials",
                          "industry": "Steel", "website": "https://example.invalid", "nse_industry": "Metals"},
                "shareholding": {"state": "ok", "message": None,
                                 "quarters": [{"date": "30-SEP-2026", "label": "Sep '26", "promoters": 32.94, "dii": None,
                                               "public": 67.06, "fii": None}]},
                "technicals": {"available": True, "as_of": "2026-12-11", "rsi14": 37.4, "macd": -3.3, "macd_signal": -3.61,
                               "macd_hist": 0.31, "adx": 26.7, "plus_di": 16.1, "minus_di": 28.5,
                               "adx_reading": "downtrend, strong", "ma50": 170.82, "ma200": 189.18},
                "similar": [{"symbol": "PEER"}], "errors": {"band": "ConnectionError: https://x.invalid"}}

    @property
    def momentum(self):
        return FakeMomentum()

    def portfolio_sectors(self):
        return {"sectors": {"SAMPLEA": "Metals", "SAMPLEB": "Banks"}}

    @property
    def context(self):
        class Ctx:
            def fetch(self, force=False):
                return {"regime": "risk_off", "score": -3, "trend": "down", "summary": "Weak breadth. See https://x.invalid/a",
                        "markets": {"nifty50": {"last": 24000.5, "ret_1d": -0.012, "above_200dma": False}},
                        "errors": {"vix": "ConnectionError: https://x.invalid"}}
        return Ctx()

    def news_today(self, scope="portfolio", ticker=None, client=""):
        return {"items": [{"symbol": "SAMPLEA", "name": "Sample A", "title": "Wins an order", "tag": "positive",
                           "source": "Wire", "time_ist": "10:05", "published": "2026-12-12T10:05:00+05:30",
                           "link": "https://example.invalid/story"}],
                "note": None, "as_of": AS_OF, "speech": "not for the phone"}

    def screener_data(self, universe):
        if universe == "SP500_US":
            def row(symbol, name, **more):
                return {"symbol": symbol, "name": name, "industry": "Tech", "price": 210.5, "ret_6m": 12.0, "held": False, **more}
            return {"universe": universe, "total": 503, "pending": 499, "loading": False, "error": None, "as_of": "2026-12-11",
                    "market": {"code": "US", "name": "United States", "index": "S&P 500", "symbol": "$", "dec": 2, "open": False,
                               "local": "03:30", "tz": "America/New_York", "note": "See https://example.invalid"},
                    "rows": [row("AAPL.US", "Apple Inc."), row("AMZN.US", "Amazon.com"), row("evil.example.com", "https://x.invalid/a"),
                             row("BRK-B.US", "Berkshire Hathaway", industry="api.example.com", spark=[1])]}
        return {"universe": universe, "total": 2, "pending": 1, "loading": False, "error": None,
                "source": "https://example.invalid", "tv": {"state": "off"},
                "rows": [{"symbol": "SAMPLEA", "name": "Sample A", "industry": "Metals", "price": 101.0, "ret_6m": 0.31,
                          "pe": float("nan"), "rsi": 61.0, "above_200": True, "mom_score": 1.4, "held": True, "deal": False,
                          "deal_who": ["Someone Private"], "spark": [1, 2, 3], "error": "KeyError: https://x.invalid"}]}

    def _cap_classes(self):
        return {"SAMPLEA": "large", "SAMPLEB": "mid"}

    def scorecard(self):
        return {"summary": {"recommendations": 12, "pending": 2, "benchmark": "own index fund", "horizons": [5, 20],
                            "per_universe": True, "membership_warnings": ["https://example.invalid/list failed"],
                            "by_action": {"buy": {"20": {"n": 7, "mean_excess": 0.021, "median_excess": 0.012,
                                                         "nested": {"x": 1}}}}},
                "rows": [{"ticker": "SAMPLEA", "error": "ConnectionError: https://x.invalid"}]}

    def announcements(self, ticker, exchange="NSE"):
        object.__getattribute__(self, "ann_calls").append(ticker)
        if self.stock_error:
            raise self.stock_error
        return {"ticker": ticker, "exchange": "NSE", "error": None, "announcements": [
            {"id": "1", "symbol": ticker, "company": "Sample", "at": "2026-12-11 17:52:01", "category": "Scheme of Arrangement",
             "text": "Order approving the scheme. Details at https://example.invalid/file.pdf", "file": "https://example.invalid/a.pdf"}]}


@pytest.fixture
def env(tmp_path):
    p = tmp_path / "dotenv"
    p.write_text("AUTO_TRADE=false\nGROWW_LIVE_ORDERS=false\n", encoding="utf-8")
    return p


@pytest.fixture
def fake():
    return FakeApp()


@pytest.fixture
def views(settings, fake, env):
    v = app_views.Views(settings, fake, clock=lambda: NOW, dotenv=env)
    v._spawn = lambda fn: fn()   # the slow reads run in line here; one test below checks they are handed to a thread
    return v


def _read(settings, name):
    return json.loads((app_feed.app_dir(settings.state_dir) / name).read_text(encoding="utf-8"))


def _state(settings, recs=None, seen=None):
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    (settings.state_dir / "state.json").write_text(json.dumps({"seen": seen or {}, "runs": [{"at": AS_OF}],
                                                               "recommendations": recs or []}), encoding="utf-8")


def _offers(open_=(), recent=(), on=True, mode="dry"):
    return {"on": on, "mode": mode, "live_enabled": False, "scorecard": {"green": False},
            "budget": {"budget": 1000.0, "nested": {"a": 1}}, "used": 0.0, "remaining": 1000.0,
            "open": list(open_), "recent": list(recent), "positions": {"x": 1}}


# -- write_all -----------------------------------------------------------------------------------------------------
def test_write_all_writes_every_view_with_as_of(settings, views):
    _state(settings)
    names = views.write_all(NOW)
    assert names == ["mode", "offers", "ideas", "practice", "system", "companies", "replays", "days", "outlook"]
    for n in ("mode", "offers", "ideas", "practice", "system", "companies"):
        doc = _read(settings, f"{n}.json")
        assert doc["as_of"] == AS_OF and "error" not in doc, n


def test_write_all_uses_the_time_it_is_given(settings, views):
    _state(settings)
    later = NOW + timedelta(minutes=5)
    views.write_all(later)
    assert _read(settings, "mode.json")["as_of"] == "2026-12-14T10:05:00+05:30"


def test_files_are_private_and_written_through_the_one_writer(settings, views, monkeypatch):
    _state(settings)
    seen = []
    real = app_feed._write_private
    monkeypatch.setattr(app_feed, "_write_private", lambda p, b, **k: (seen.append(Path(p).name), real(p, b, **k))[1])
    views.write_all(NOW)
    assert {"mode.json", "offers.json", "ideas.json", "practice.json", "system.json", "companies.json"} <= set(seen)
    app = app_feed.app_dir(settings.state_dir)
    for f in app.glob("*.json"):
        assert stat.S_IMODE(f.stat().st_mode) == 0o600, f
    assert stat.S_IMODE((app / "stocks").stat().st_mode) == 0o700


def test_one_failing_view_does_not_stop_the_others(settings, views, fake):
    _state(settings)
    object.__setattr__(fake, "_deals", RuntimeError("boom"))
    names = views.write_all(NOW)
    assert "ideas" in names and "system" in names
    ideas = _read(settings, "ideas.json")
    assert ideas["error"] == "RuntimeError" and ideas["as_of"] == AS_OF and set(ideas) == {"as_of", "error"}
    system = _read(settings, "system.json")
    assert "error" not in system and system["health"]["counts"] == {"ok": 1}


def test_a_view_that_exits_does_not_take_the_bridge_down(settings, views, fake):
    # make_data_source raises SystemExit (not an Exception) when no data key is set
    _state(settings)
    object.__setattr__(fake, "_deals", SystemExit("QUIVER_API_KEY is not set"))
    views.write_all(NOW)
    assert _read(settings, "ideas.json")["error"] == "SystemExit"
    assert "QUIVER" not in json.dumps(_read(settings, "ideas.json"))


def test_the_error_text_is_scrubbed(settings, views, fake):
    _state(settings)
    nasty = ValueError("Bearer abc.def at https://api.example.invalid/x?key=KEY123 from /home/someone/.env GROWW_API_KEY=zzz")
    object.__setattr__(fake, "_deals", nasty)
    views.write_all(NOW)
    text = (app_feed.app_dir(settings.state_dir) / "ideas.json").read_text(encoding="utf-8")
    for bad in ("abc.def", "Bearer", "https://", "api.example", "KEY123", "/home", "GROWW_API_KEY", "zzz"):
        assert bad not in text, bad


def test_views_never_touch_groww_methods(settings, views, fake):
    _state(settings)
    views.write_all(NOW)
    views.write_stock("ITC")
    forbidden = {"my_portfolio", "refresh_from_groww", "groww_test", "paper_order", "kill_switch", "update_settings",
                 "save_settings", "snapshot", "lookup", "broker", "paper_only", "holding", "practice_broker",
                 "candles", "approvals", "set_stop", "close_position", "copy_groww", "reset", "reset_practice"}
    assert not forbidden & set(fake.called), forbidden & set(fake.called)
    # momentum and announcements are read-only too (the dashboard's stock page reads the same two): the stock file carries them
    assert set(fake.called) <= {"deals", "paper_accounts", "health", "orders", "names", "stock", "prices", "momentum",
                                "announcements", "portfolio_sectors", "scorecard", "context", "news_today",
                                "screener_data", "groww_reports"}   # groww_reports: the reports imported by hand and free fund prices


# -- mode ----------------------------------------------------------------------------------------------------------
def _mode_with(settings, fake, dotenv_text, monkeypatch=None, approvals=None, halt=None, tmp=None):
    p = Path(settings.state_dir).parent / "mode-env"
    p.write_text(dotenv_text, encoding="utf-8")
    if monkeypatch is not None:
        monkeypatch.setattr(live_approval, "effective_mode", lambda s: approvals)
        monkeypatch.setattr(app_views.killswitch, "status", lambda d: halt)
    v = app_views.Views(settings, fake, clock=lambda: NOW, dotenv=p)
    return v.write_mode()


def test_mode_file_for_each_state(settings, fake, monkeypatch):
    _state(settings)
    doc = _mode_with(settings, fake, "AUTO_TRADE=false\n", monkeypatch)
    assert doc == {"as_of": AS_OF, "badge": "recommend", "text": "Recommendations only: no orders", "halted": None,
                   "can_approve": False, "dry_run": False}
    assert _read(settings, "mode.json") == doc
    doc = _mode_with(settings, fake, "AUTO_TRADE=false\n", monkeypatch, approvals="dry")
    assert doc["badge"] == "dry" and doc["can_approve"] is True and doc["dry_run"] is True
    doc = _mode_with(settings, fake, "AUTO_TRADE=false\nGROWW_LIVE_ORDERS=true\nGROWW_API_KEY=k\nGROWW_API_SECRET=s\n",
                     monkeypatch, approvals="live")
    assert doc["badge"] == "approve" and doc["can_approve"] is True and doc["dry_run"] is False
    doc = _mode_with(settings, fake, "AUTO_TRADE=true\n", monkeypatch, approvals=None)
    assert doc["badge"] == "practice" and doc["can_approve"] is False


def test_halted_mode_names_when_and_who_and_cannot_approve(settings, fake, monkeypatch):
    doc = _mode_with(settings, fake, "AUTO_TRADE=false\n", monkeypatch, approvals="live",
                     halt={"at": HALT["at"], "by": "phone:pixel", "cancel_gtt": True})
    assert doc["badge"] == "stopped" and doc["text"] == STOPPED
    assert doc["halted"] == {"at": HALT["at"], "by": "phone:pixel"}
    assert doc["can_approve"] is False and doc["dry_run"] is False


def test_the_saved_file_not_memory_decides_the_flags(settings, fake, monkeypatch):
    settings.auto_trade = True   # the running settings say yes; the saved file says no
    doc = _mode_with(settings, fake, "AUTO_TRADE=false\n", monkeypatch)
    assert doc["badge"] == "recommend"


def _unknown(doc):
    assert doc["badge"] == "unknown" and doc["text"] == "Mode not known: could not read the engine"
    assert doc["halted"] is None and doc["can_approve"] is False and doc["dry_run"] is False
    assert isinstance(doc["error"], str) and doc["as_of"] == AS_OF
    assert "/" not in doc["error"]


def test_a_dotenv_that_cannot_be_read_is_never_a_calm_badge(settings, fake, tmp_path):
    for path in (tmp_path / "missing", tmp_path, None):    # missing, a folder, no path given at all
        v = app_views.Views(settings, fake, clock=lambda: NOW, dotenv=path)
        _unknown(v.write_mode())
        _unknown(_read(settings, "mode.json"))


@pytest.mark.parametrize("which", ["effective_mode", "status"])
def test_an_engine_failure_is_never_a_calm_badge(settings, fake, env, monkeypatch, which):
    def boom(*a, **k):
        raise RuntimeError("Bearer abc /home/x")
    if which == "effective_mode":
        monkeypatch.setattr(live_approval, "effective_mode", boom)
    else:
        monkeypatch.setattr(app_views.killswitch, "status", boom)
    doc = app_views.Views(settings, fake, clock=lambda: NOW, dotenv=env).write_mode()
    _unknown(doc)
    assert doc["error"] == "RuntimeError"


def test_a_failing_mode_still_leaves_the_other_views_alone(settings, fake, tmp_path):
    _state(settings)
    v = app_views.Views(settings, fake, clock=lambda: NOW, dotenv=tmp_path / "missing")
    v.write_all(NOW)
    assert _read(settings, "mode.json")["badge"] == "unknown"
    assert "error" not in _read(settings, "system.json")


# -- offers --------------------------------------------------------------------------------------------------------
def _offer(oid="o1", symbol="SAMPLEA", status="pending", **extra):
    base = {"id": oid, "code": "ABC123", "side": "buy", "symbol": symbol, "qty": 3, "ref_price": 100.0, "est_value": 300.0,
            "status": status, "mode": "dry", "created_at": AS_OF, "expires_at": AS_OF, "headline": "h", "confidence": "high",
            "filled": None, "fill_price": None, "error": None, "approved_via": None, "approved_at": None, "remark": "r"}
    base.update(extra)
    return base


def test_offers_carry_only_public_fields(settings, views, monkeypatch):
    _state(settings)
    hostile = _offer(nonce="N0NCE", order={"remark": "x", "token": "TOK"}, token="TOK2", secret="S3CRET", history=[{"what": "H1ST"}],
                     review_code="R3V", sig="S1G", pubkey="PUBK", remark="see /home/idev/x " + "r" * 300,
                     nested={"code": "C", "deep": [{"nonce": "N"}]})
    monkeypatch.setattr(live_approval, "api_state", lambda s: _offers(open_=[hostile], recent=[_offer("o2", status="filled")]))
    views.write_offers()
    text = (app_feed.app_dir(settings.state_dir) / "offers.json").read_text(encoding="utf-8")
    doc = json.loads(text)
    assert [o["id"] for o in doc["open"]] == ["o1"] and [o["id"] for o in doc["recent"]] == ["o2"]
    first = doc["open"][0]
    assert set(first) == set(live_approval.PUBLIC_FIELDS) | {"remark"}        # the id the phone sends and the code it shows
    assert first["id"] == "o1" and first["code"] == "ABC123"
    assert "/home" not in first["remark"] and len(first["remark"]) <= 200

    def keys(x):
        if isinstance(x, dict):
            for k, v in x.items():
                yield k
                yield from keys(v)
        elif isinstance(x, list):
            for v in x:
                yield from keys(v)
    assert not {"nonce", "order", "token", "secret", "history", "review_code", "sig", "pubkey"} & set(keys(doc))
    for bad in ("N0NCE", "TOK", "S3CRET", "H1ST", "R3V", "S1G", "PUBK"):
        assert bad not in text
    assert doc["on"] is True and doc["mode"] == "dry" and doc["remaining"] == 1000.0
    assert doc["budget"] == {"budget": 1000.0}   # only plain values of the budget block


def test_an_offer_error_keeps_only_the_type_of_an_unexpected_failure(settings, views, monkeypatch):
    _state(settings)
    bad = _offer(status="failed", error="ValueError: Bearer abc.def https://x.invalid/")
    ok = _offer("o2", status="rejected", error="Offer expired.")
    monkeypatch.setattr(live_approval, "api_state", lambda s: _offers(recent=[bad, ok]))
    views.write_offers()
    doc = _read(settings, "offers.json")
    assert doc["recent"][0]["error"] == "ValueError" and doc["recent"][1]["error"] == "Offer expired."


def test_offers_when_approvals_are_off(settings, views, monkeypatch):
    _state(settings)
    monkeypatch.setattr(live_approval, "api_state", lambda s: {"on": False})
    doc = views.write_offers()
    assert doc == {"as_of": AS_OF, "on": False, "mode": None, "budget": None, "remaining": None, "open": [], "recent": []}


# -- ideas ---------------------------------------------------------------------------------------------------------
def test_ideas_come_from_the_saved_state_and_the_deal_list(settings, views, monkeypatch):
    recs = [{"at": "2026-12-12T05:00:00+00:00", "action": "buy", "ticker": "SAMPLEA", "headline": "Alpha is cheap",
             "rationale": "long text", "confidence": "high", "investor": "Alpha Fund"},
            {"at": "2026-12-13T05:00:00+00:00", "action": "watch", "ticker": "SAMPLEB", "headline": "Watch Beta",
             "dismissed": True, "checks": [{"name": "band", "ok": True, "text": "fine", "extra": "x"}, "junk"]}]
    _state(settings, recs, seen={_deal().key: 1})
    monkeypatch.setattr(live_approval, "api_state",
                        lambda s: _offers(open_=[_offer("o9", "SAMPLEA", status="pending")]))
    views.write_offers()
    doc = views.write_ideas()
    got = doc["recommendations"]
    assert [r["index"] for r in got] == [1, 0]                      # newest first, saved position kept
    assert got[0] == {"index": 1, "symbol": "SAMPLEB", "action": "watch", "summary": "Watch Beta",
                      "at": "2026-12-13T05:00:00+00:00", "checks": [{"name": "band", "ok": True, "text": "fine"}],
                      "order_state": None, "dismissed": True}
    assert got[1]["symbol"] == "SAMPLEA" and got[1]["dismissed"] is False and got[1]["checks"] == []
    assert got[1]["order_state"] == "pending"                      # an offer for this share and side is open
    assert "rationale" not in json.dumps(doc)
    deals = doc["deals"]
    assert {d["ticker"] for d in deals} == {"SAMPLEA"} and all("raw" not in d for d in deals)
    assert [d["source"] for d in doc["insider"]] == ["insider"]
    assert [d["investor"] for d in doc["funds"]] == ["Gamma Mutual Fund"]
    assert {d["status"] for d in deals} == {"new", "analysed"}
    assert all("client_type" in d and "who" in d for d in deals)


def test_a_missing_state_file_gives_empty_ideas_and_a_corrupt_one_gives_an_error(settings, views):
    doc = views.write_ideas()
    assert doc["recommendations"] == []
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    (settings.state_dir / "state.json").write_text("{not json", encoding="utf-8")
    views.write_all(NOW)
    assert _read(settings, "ideas.json")["error"] == "JSONDecodeError"


# -- practice and system -------------------------------------------------------------------------------------------
def test_practice_is_read_from_the_practice_file_without_a_broker(settings, views, fake):
    _state(settings)
    (settings.state_dir / "paper_broker.json").write_text(json.dumps({
        "cash": 50_000.0, "starting_cash": 80_000.0, "created_at": "2026-12-01T00:00:00+00:00", "fees_paid": 12.5,
        "positions": {"SAMPLEA": {"qty": 100, "avg_entry_price": 200.0, "stop": {"type": "percent", "value": 10}}},
        "prices": {"SAMPLEA": 250.0},
        "orders": [{"symbol": "SAMPLEA", "side": "buy", "qty": 100, "filled_avg_price": 200.0, "filled_at": AS_OF,
                    "status": "filled", "token": "no"}]}), encoding="utf-8")
    before = (settings.state_dir / "paper_broker.json").read_bytes()
    doc = views.write_practice()
    assert (settings.state_dir / "paper_broker.json").read_bytes() == before        # read only
    assert doc["started"] is True and doc["cash"] == 50_000.0 and doc["value"] == 75_000.0
    assert doc["pl"] == -5_000.0 and doc["starting_cash"] == 80_000.0
    pos = doc["positions"][0]
    assert pos == {"symbol": "SAMPLEA", "qty": 100, "avg_price": 200.0, "price": 250.0, "value": 25_000.0,
                   "pl": 5_000.0, "pl_pct": 0.25, "stop": {"type": "percent", "value": 10}}
    assert doc["orders"][0]["symbol"] == "SAMPLEA" and "token" not in doc["orders"][0]
    assert doc["waiting"] == []
    (settings.state_dir / "practice_limits.json").write_text(json.dumps([
        {"id": "0123456789", "symbol": "SAMPLEB", "side": "buy", "limit": 90.0, "qty": 2.0, "notional": None,
         "validity": "gtc", "stop": {"type": "fixed", "value": 80.0, "nested": ["no"]}, "status": "open",
         "placed_at": AS_OF, "day": AS_OF[:10], "secret": {"no": 1}},
        {"id": "aaaaaaaaaa", "symbol": "SAMPLEC", "side": "buy", "limit": 5.0, "qty": 1.0, "notional": None,
         "validity": "gtc", "stop": None, "status": "cancelled", "placed_at": AS_OF, "day": AS_OF[:10]}]), encoding="utf-8")
    assert views.write_practice()["waiting"] == [
        {"id": "0123456789", "symbol": "SAMPLEB", "side": "buy", "qty": 2.0, "limit": 90.0, "placed_at": AS_OF,
         "validity": "gtc", "stop": {"type": "fixed", "value": 80.0}}]
    assert doc["accounts"]["accounts"][0]["key"] == "forward"
    assert "practice_broker" not in fake.called and "broker" not in fake.called


def test_practice_before_the_account_exists(settings, views):
    _state(settings)
    doc = views.write_practice()
    assert doc["started"] is False and doc["positions"] == [] and doc["orders"] == []
    assert doc["cash"] == settings.paper_starting_cash


def test_system_has_health_and_flat_order_rows(settings, views):
    _state(settings)
    doc = views.write_system()
    assert doc["health"]["sources"][0]["id"] == "deals"
    assert doc["orders"] == [{"symbol": "SAMPLEA", "side": "buy", "qty": 3, "at": AS_OF, "live": True}]


# -- companies -----------------------------------------------------------------------------------------------------
def test_companies_are_sorted_symbol_and_name_only(settings, views):
    n = views.write_companies()
    assert n == 2
    doc = _read(settings, "companies.json")
    assert doc["companies"] == [{"symbol": "SAMPLEA", "name": "Sample Alpha Limited"},
                                {"symbol": "SAMPLEB", "name": "Sample Beta Industries Limited"}]


def test_an_empty_company_list_never_replaces_a_good_one(settings, views, fake, monkeypatch):
    views.write_companies()
    monkeypatch.setattr(FakeNames, "_nse_names", lambda self: {})
    _state(settings)
    views.write_all(NOW)
    assert len(_read(settings, "companies.json")["companies"]) == 2


# -- stock files ---------------------------------------------------------------------------------------------------
def test_stock_file_contents(settings, views, fake):
    _state(settings, [{"at": "2026-12-12T05:00:00+00:00", "action": "buy", "ticker": "SAMPLEA", "headline": "Alpha is cheap",
                       "confidence": "high"}])
    (settings.state_dir / "groww_holdings.json").write_text(json.dumps(
        {"saved_at": AS_OF, "holdings": [{"symbol": "SAMPLEA", "qty": 7, "avg_price": 100.0, "name": "Sample Alpha"}]}),
        encoding="utf-8")
    doc = views.write_stock("SAMPLEA")
    assert doc == _read(settings, "stocks/SAMPLEA.json")
    assert doc["as_of"] == AS_OF and doc["symbol"] == "SAMPLEA" and doc["name"] == "SAMPLEA Limited"
    assert doc["price"] == 123.5 and doc["prev_close"] == 120.0
    assert len(doc["candles"]["1w"]) == 5 and len(doc["candles"]["1m"]) == 22 and len(doc["candles"]["1y"]) == 252
    assert set(doc["candles"]["1w"][0]) == {"d", "o", "h", "l", "c", "v"}
    # the twelve newest, newest first; a row with no real day or no amount is left out
    assert len(doc["dividends"]) == 12 and doc["dividends"][0] == {"date": "2023-07-15", "amount": 14.0}
    assert doc["dividends"][-1] == {"date": "2012-07-15", "amount": 3.0}
    assert views.write_stock("NODIV")["dividends"] is None   # could not be read: not "none paid"
    assert doc["candles"]["1d"] == [   # only the last session, by the minute
        {"d": f"2026-12-11T09:{15 + 5 * i:02d}", "o": 50.0 + i, "h": 51.0 + i, "l": 49.0 + i, "c": 50.5 + i, "v": 7}
        for i in range(3)]
    months = doc["candles"]["max"]   # 300 days in months of 28: eleven bars, each a month's first open and last close
    assert len(months) == 11 and months[0] == {"d": "2026-01-28", "o": 10.0, "h": 38.0, "l": 9.0, "c": 37.5,
                                               "v": sum(range(100, 128))}
    assert months[-1]["d"] == "2026-11-20" and months[-1]["c"] == 309.5
    assert doc["holding"] == {"qty": 7, "avg_price": 100.0, "source": "saved", "saved_at": AS_OF}
    assert doc["claude"] == {"action": "buy", "summary": "Alpha is cheap", "confidence": "high",
                             "at": "2026-12-12T05:00:00+00:00"}
    assert [d["ticker"] for d in doc["deals"]] == ["SAMPLEA", "SAMPLEA"] and doc["offer"] is None


def test_stock_without_a_price_source_keeps_what_is_known(settings, views, fake):
    _state(settings)
    object.__setattr__(fake, "stock_error", ConnectionError("https://yahoo.invalid/x"))
    doc = views.write_stock("SAMPLEA")
    assert doc["price"] is None and doc["prev_close"] is None and doc["name"] is None and doc["holding"] is None
    assert doc["error"] == "ConnectionError" and "yahoo" not in json.dumps(doc)


def test_ideas_file_carries_the_last_emails_written_summary(settings, views):
    _state(settings)
    assert views.write_ideas()["brief"] is None                       # no email has kept one yet
    (settings.state_dir / app_feed.BRIEF_FILE).write_text(json.dumps(
        {"kind": "morning", "day": "2026-12-12", "writer": "claude", "saved_at": AS_OF, "extra": {"x": 1},
         "summary": "Your portfolio is worth ₹1,02,832. See https://example.invalid/x for more."}), encoding="utf-8")
    brief = views.write_ideas()["brief"]
    assert brief["kind"] == "morning" and brief["day"] == "2026-12-12" and brief["writer"] == "claude"
    assert brief["summary"].startswith("Your portfolio is worth ₹1,02,832.")
    assert set(brief) == {"kind", "day", "writer", "summary"}        # nothing else from the file reaches the phone
    assert "https://" not in json.dumps(brief) and "example.invalid" not in json.dumps(brief)


def test_a_damaged_or_empty_brief_file_is_left_out(settings, views):
    _state(settings)
    path = settings.state_dir / app_feed.BRIEF_FILE
    for bad in ("not json", "[]", json.dumps({"kind": "morning", "summary": "   "}), json.dumps({"summary": 5})):
        path.write_text(bad, encoding="utf-8")
        assert views.write_ideas()["brief"] is None, bad
    path.write_text(json.dumps({"kind": "weekly", "summary": "Words."}), encoding="utf-8")
    assert views.write_ideas()["brief"]["kind"] is None               # an unknown kind is not passed on


def _feed_holdings(settings, rows):
    d = app_feed.app_dir(settings.state_dir)
    d.mkdir(parents=True, exist_ok=True)
    (d / app_feed.FEED_FILE).write_text(json.dumps({"as_of": AS_OF, "holdings": rows}), encoding="utf-8")


def test_ideas_file_carries_the_sector_and_size_split_of_the_saved_holdings(settings, views):
    _state(settings)
    assert views.write_ideas()["analysis"] is None                    # no saved holdings yet
    _feed_holdings(settings, [{"symbol": "SAMPLEA", "qty": 10, "avg_price": 90.0, "value": 1000.0},
                              {"symbol": "SAMPLEB", "qty": 5, "avg_price": 100.0, "value": 500.0},
                              {"symbol": "UNLISTED", "qty": 1, "avg_price": 10.0, "value": None}])
    later = NOW + timedelta(seconds=app_views.SLOW_TTL_S + 1)
    a = views.write_ideas(later)["analysis"]
    assert a["sectors_known"] is True and a["caps_known"] is True
    by = {r["name"]: r for r in a["sector"]}
    assert by["Metals"]["current"] == 1000.0 and by["Banks"]["count"] == 1
    assert round(by["Metals"]["share_current"], 3) == round(1000 / 1510, 3)     # the unpriced one counts at what was paid
    assert {r["name"] for r in a["cap"]} >= {"Large cap", "Mid cap"}
    assert set(a["sector"][0]) == {"name", "count", "current", "invested", "share_current", "share_invested"}


def test_ideas_file_carries_the_index_closes_the_saved_stops_and_the_track_record(settings, views, fake):
    _state(settings)
    path = settings.state_dir / "state.json"
    saved = json.loads(path.read_text(encoding="utf-8"))
    saved["gtt_stops"] = {"SAMPLEA": {"qty": 7, "trigger": 91.5, "status": "ACTIVE", "smart_order_id": "SECRET123456"},
                          "BAD": "not a row"}
    path.write_text(json.dumps(saved), encoding="utf-8")
    doc = views.write_ideas()
    assert doc["nifty"][0].keys() == {"date", "close"} and len(doc["nifty"]) <= 260
    assert "^NSEI" in fake.price_calls
    assert doc["stops"] == [{"symbol": "SAMPLEA", "qty": 7.0, "trigger": 91.5, "status": "ACTIVE"}]
    tr = doc["track_record"]
    assert tr["recommendations"] == 12 and tr["pending"] == 2 and tr["benchmark"] == "own index fund"
    assert tr["by_action"]["buy"]["20"] == {"n": 7, "mean_excess": 0.021, "median_excess": 0.012}
    text = json.dumps(doc)
    for bad in ("SECRET123456", "https://", "example.invalid", "ConnectionError", "membership_warnings"):
        assert bad not in text, bad


def test_ideas_file_carries_the_totals_of_the_imported_groww_reports_and_no_trade(settings, views, fake):
    _state(settings)
    assert views.write_ideas()["returns"] is None                     # nothing imported yet
    object.__setattr__(fake, "_reports", {
        "pnl": {"from": "2026-04-01", "to": "2026-12-10", "realised": 100.0, "unrealised": -40.0, "charges_total": 7.0,
                "charges": [{"name": "STT", "amount": 7.0}], "split": [{"name": "Intraday", "pnl": 0.0, "lots": 0}], "held_cost": 500.0,
                "held_value": 460.0, "imported_at": AS_OF, "first_buy": "2023-02-06", "gaps": [], "sales_missing_before": "2026-04-01",
                "realised_lots": ["SECRETLOT"]},
        "dividends": {"total": 12.5, "count": 1, "from": None, "to": None, "quarters": [], "stocks": 1, "imported_at": AS_OF,
                      "by_stock": [{"company": "Sample A", "isin": "INE000A01011", "amount": 12.5, "count": 1}]},
        "returns": {"available": True, "xirr": 0.051, "from": "2023-02-06", "to": "2026-12-10", "days": 1403, "bought": 900.0, "dividends": 12.5,
                    "with_dividends": True, "benchmarks": [{"symbol": "NIFTYBEES", "label": "Nifty 50", "xirr": 0.062, "gap": -0.011}]},
        "skipped": ["Nifty Midcap 150"]})
    r = views.write_ideas(NOW + timedelta(seconds=app_views.SLOW_TTL_S + 1))["returns"]
    assert r["pnl"]["realised"] == 100.0 and r["pnl"]["sales_missing_before"] == "2026-04-01" and r["skipped"] == ["Nifty Midcap 150"]
    assert r["xirr"]["xirr"] == 0.051 and r["xirr"]["benchmarks"] == [{"label": "Nifty 50", "xirr": 0.062, "gap": -0.011}]
    assert r["dividends"]["by_stock"] == [{"company": "Sample A", "amount": 12.5, "count": 1}]
    assert "SECRETLOT" not in json.dumps(r) and "INE000A01011" not in json.dumps(r)


def test_slow_reads_are_made_at_most_every_half_hour_and_a_failure_keeps_the_last_answer(settings, fake, env, monkeypatch):
    _state(settings)
    clock = [NOW]
    v = app_views.Views(settings, fake, clock=lambda: clock[0], dotenv=env)
    v.write_ideas()
    v.write_ideas()
    assert fake.price_calls.count("^NSEI") == 1                       # the second pass reused it
    first = v.write_ideas()["track_record"]
    monkeypatch.setattr(FakeApp, "scorecard", lambda self: (_ for _ in ()).throw(ConnectionError("https://x.invalid")))
    clock[0] = NOW + timedelta(seconds=app_views.RECORD_TTL_S + 1)
    again = v.write_ideas()
    assert again["track_record"] == first and "x.invalid" not in json.dumps(again)
    assert fake.price_calls.count("^NSEI") == 2


def test_ideas_file_carries_the_rule_made_parts_of_the_emails(settings, views):
    _state(settings)
    (settings.state_dir / app_feed.BRIEF_FILE).write_text(json.dumps({
        "morning_data": {"day": "2026-12-12", "mood": {"regime": "risk_off", "summary": "Nifty is below its average."},
                         "screen": {"universe": "NIFTY500", "wait": True,
                                    "ideas": [{"symbol": "SAMPLEA", "price": 101.0, "qty": 9, "stop": 95.0, "rank": 1}]},
                         "watch": [{"symbol": "SAMPLEB", "reasons": ["below its stop"], "loss_pct": -12.5}]},
        "evening_data": {"day": "2026-12-11", "news": [{"symbol": "SAMPLEA", "title": "Order win https://example.invalid/a",
                                                        "sentiment": "positive", "source": "Wire"}]}}), encoding="utf-8")
    brief = views.write_ideas()["brief"]
    assert brief["summary"] is None                                   # no written summary, only the rule-made parts
    assert brief["morning"]["mood"]["regime"] == "risk_off" and brief["morning"]["screen"]["ideas"][0]["symbol"] == "SAMPLEA"
    assert brief["morning"]["watch"][0]["reasons"] == ["below its stop"]
    assert brief["evening"]["news"][0]["sentiment"] == "positive"
    assert "https://" not in json.dumps(brief) and "example.invalid" not in json.dumps(brief)


def test_ideas_file_carries_the_live_mood_and_news_read_off_the_pass(settings, fake, env):
    _state(settings)
    v = app_views.Views(settings, fake, clock=lambda: NOW, dotenv=env)
    waiting = []
    v._spawn = waiting.append                                         # the slow reads are handed to their own thread
    first = v.write_ideas()
    slow = ("analysis", "nifty", "track_record", "mood", "news", "returns")
    assert all(first[k] is None for k in slow)                        # the pass did not wait for any of them
    assert len(waiting) == len(slow) and v.write_ideas()["mood"] is None and len(waiting) == len(slow)   # nor starts one twice
    for run in waiting:
        run()
    doc = v.write_ideas()
    m = doc["mood"]
    assert m["regime"] == "risk_off" and m["no_new_buys"] is True and m["score"] == -3
    assert m["why"] == ["the market regime is risk-off", "Nifty is below its 200-day average", "Nifty is in a downtrend"]
    assert m["nifty"] == {"last": 24000.5, "ret_1d": -0.012, "above_200dma": False}
    n = doc["news"]["items"][0]
    assert n == {"symbol": "SAMPLEA", "name": "Sample A", "title": "Wins an order", "source": "Wire", "time_ist": "10:05",
                 "published": "2026-12-12T10:05:00+05:30", "sentiment": "positive"}
    text = json.dumps(doc)
    for bad in ("https://", "x.invalid", "ConnectionError", "not for the phone"):
        assert bad not in text, bad


def test_a_pass_never_waits_for_the_exchange_announcements_and_a_look_up_reads_them(settings, fake, env):
    _state(settings, recs=[{"ticker": "SAMPLEA", "action": "buy", "headline": "h", "at": AS_OF}])
    v = app_views.Views(settings, fake, clock=lambda: NOW, dotenv=env)
    waiting = []
    v._spawn = waiting.append
    v.write_all(NOW)
    assert fake.ann_calls == [] and _read(settings, "stocks/SAMPLEA.json")["announcements"] == []
    started = len(waiting)
    v.write_all(NOW)
    assert len(waiting) == started                                    # the ones already running are not started again
    for run in waiting:
        run()
    v.write_all(NOW)
    assert fake.ann_calls.count("SAMPLEA") == 1 and _read(settings, "stocks/SAMPLEA.json")["announcements"]
    v.write_stock("SAMPLEB")                                          # a look-up of one share reads its own at once
    assert "SAMPLEB" in fake.ann_calls


def test_a_share_file_says_when_its_price_traded_and_whether_the_market_is_shut(settings, views, fake):
    _state(settings)
    friday = datetime(2026, 12, 11, 11, 0, tzinfo=IST)
    doc = views.write_stock("SAMPLEA", friday)
    assert doc["price_at"] == "2026-12-11T15:30:00+05:30" and doc["market_closed"] is False
    for shut in (friday.replace(hour=18), friday + timedelta(days=2)):    # the evening, and the Sunday after
        assert views.write_stock("SAMPLEA", shut)["market_closed"] is True
    fake.stock_error = ConnectionError("down")                            # no price: no time for one either
    assert views.write_stock("SAMPLEA", friday)["price_at"] is None


def test_the_mood_and_the_news_keep_the_time_they_were_read_while_later_reads_fail(settings, fake, env, monkeypatch):
    _state(settings)
    clock = [NOW]
    v = app_views.Views(settings, fake, clock=lambda: clock[0], dotenv=env)
    v._spawn = lambda fn: fn()
    first = v.write_ideas()
    read_at = NOW.astimezone(IST).isoformat(timespec="seconds")
    assert first["mood"]["read_at"] == read_at and first["news"]["read_at"] == read_at
    monkeypatch.setattr(FakeApp, "news_today", lambda self, *a, **k: (_ for _ in ()).throw(ConnectionError("down")))
    v._context = SimpleNamespace(fetch=lambda: (_ for _ in ()).throw(ConnectionError("down")))
    clock[0] = NOW + timedelta(days=3)
    later = v.write_ideas()
    assert later["as_of"] != first["as_of"]
    assert later["mood"]["read_at"] == read_at and later["news"]["read_at"] == read_at   # three days old, and it says so


def test_a_screen_is_written_only_for_a_fixed_universe_with_chosen_fields(settings, views):
    _state(settings)
    doc = views.write_screen("NIFTY50")
    assert doc["universe"] == "NIFTY50" and doc["pending"] == 1 and doc["total"] == 2
    row = doc["rows"][0]
    assert row["symbol"] == "SAMPLEA" and row["ret_6m"] == 0.31 and row["held"] is True
    assert "deal_who" not in row and "spark" not in row and "error" not in row
    path = app_feed.app_dir(settings.state_dir) / app_feed.SCREENS_DIR / "NIFTY50.json"
    saved = json.loads(path.read_text(encoding="utf-8"))
    assert saved["rows"][0]["pe"] is None                             # not-a-number never reaches the phone
    assert "example.invalid" not in path.read_text(encoding="utf-8")
    for bad in ("../x", "NIFTY51", "nifty50", "SAMPLEA", ""):
        with pytest.raises(ValueError):
            views.write_screen(bad)
    assert sorted(p.name for p in path.parent.iterdir()) == ["NIFTY50.json"]


def test_a_foreign_screen_keeps_its_codes_and_names_and_says_its_market(settings, views):
    _state(settings)
    doc = views.write_screen("SP500_US")
    assert [(r["symbol"], r["name"]) for r in doc["rows"]] == [
        ("AAPL.US", "Apple Inc."), ("AMZN.US", "Amazon.com"), ("[host]", "[url]"), ("BRK-B.US", "Berkshire Hathaway")]
    assert doc["rows"][3]["industry"] == "[host]" and "spark" not in doc["rows"][3]   # the rest is cleaned as ever
    assert doc["market"] == {"code": "US", "name": "United States", "index": "S&P 500", "symbol": "$", "dec": 2, "open": False,
                             "local": "03:30", "view_only": True}
    assert doc["prices_as_of"] == "2026-12-11"
    assert "invalid" not in json.dumps(doc)
    assert views.write_screen("NIFTY50")["market"] is None


def test_the_phones_screener_lists_are_exactly_the_dashboards():
    from trading_agent.screen import UNIVERSES
    from trading_agent.screener import DEALS, HOLDINGS
    from trading_agent.screener_markets import UNIVERSES as FOREIGN
    assert set(app_feed.SCREEN_UNIVERSES) == {*UNIVERSES, *FOREIGN, HOLDINGS, DEALS, "ALL"}


def test_replays_are_read_from_their_files_and_nothing_is_changed(settings, views):
    _state(settings)
    assert views.write_replays()["replays"] == []                     # no replay folder yet
    root = settings.state_dir / "replay" / "crash-2020"
    root.mkdir(parents=True)
    eq = [{"date": f"2020-{1 + i // 28:02d}-{1 + i % 28:02d}", "you": 100000 + 100 * i, "agent": 100000 - 50 * i,
           "nifty": 100000 + (300 * i if i < 150 else 45000 - 200 * (i - 150))} for i in range(300)]
    trial = {"slug": "crash-2020", "name": "Crash of 2020 https://x.invalid", "start": "2020-01-01", "clock": "2020-11-20",
             "universe": "NIFTY50", "ended": "2020-11-20", "cash": 100000, "equity": eq,
             "scorecard": {"you": {"final": 129900, "return": 0.299, "cagr": 0.34, "max_drawdown": -0.02, "trades": 14,
                                   "charges": 310.5, "hit_rate": 0.6, "best": {"symbol": "X", "pnl": 1}},
                           "claude": [{"note": "graded"}]},
             "claude": [{"text": "private chat"}]}
    (root / "trial.json").write_text(json.dumps(trial), encoding="utf-8")
    (root / "you.json").write_text(json.dumps({"positions": {"SAMPLEA": {"qty": 12}, "GONE": {"qty": 0}}}), encoding="utf-8")
    before = {p.name: p.read_bytes() for p in root.iterdir()}
    (settings.state_dir / "replay" / "broken").mkdir()
    (settings.state_dir / "replay" / "broken" / "trial.json").write_text("{not json", encoding="utf-8")
    doc = views.write_replays()
    assert [r["slug"] for r in doc["replays"]] == ["crash-2020"]      # the broken one is left out
    r = doc["replays"][0]
    assert len(r["race"]["dates"]) <= app_views.RACE_POINTS + 1 and r["race"]["dates"][-1] == eq[-1]["date"]
    assert r["race"]["you"][-1] == eq[-1]["you"] and r["tiles"]["you"]["return"] == pytest.approx(0.299)
    assert r["tiles"]["nifty"]["worst_fall"] < -0.15 and r["tiles"]["you"]["worst_fall"] == 0
    assert r["holdings"] == {"you": [{"symbol": "SAMPLEA", "qty": 12.0}], "agent": []}
    assert r["scorecard"] == {"you": {"final": 129900.0, "return": 0.299, "cagr": 0.34, "max_drawdown": -0.02,
                                      "charges": 310.5, "trades": 14.0, "hit_rate": 0.6}}
    text = json.dumps(doc)
    assert "private chat" not in text and "x.invalid" not in text and "graded" not in text
    assert {p.name: p.read_bytes() for p in root.iterdir()} == before  # read only


def test_stock_file_carries_the_research_the_dashboard_page_shows(settings, views, fake):
    _state(settings)
    doc = views.write_stock("SAMPLEA")
    assert doc["day"] == {"open": 121.0, "low": 119.5, "high": 124.0, "volume": 1405079.0}
    assert doc["week52"] == {"low": 90.0, "high": 150.0}
    assert doc["circuit"] == {"state": "band", "band": "10%", "lower": 108.0, "upper": 132.0}
    f = doc["fundamentals"]
    assert f["pe"] == 17.16 and f["market_cap_text"] == "1,99,051 Cr" and f["debt_to_equity"] == 0.97
    assert "nested" not in f and doc["industry_pe_n"] == 18           # plain values only
    assert doc["financials"]["yearly"][0]["revenue_cr"] == 400.0 and doc["financials"]["quarterly"][0]["label"] == "Sep '26"
    assert doc["financials"]["growth"] == {"revenue": {"y1": 0.752, "cagr3": 0.216}, "profit": {"y1": 0.15, "cagr3": 0.012}}
    assert doc["about"]["sector"] == "Materials" and doc["about"]["nse_industry"] == "Metals"
    assert doc["about"]["summary"].startswith("Makes sample steel.")
    assert doc["shareholding"]["state"] == "ok" and doc["shareholding"]["quarters"][0]["promoters"] == 32.94
    assert doc["shareholding"]["quarters"][0]["dii"] is None       # a category the filing does not carry stays empty
    assert doc["technicals"]["adx"] == 26.7 and doc["technicals"]["macd_hist"] == 0.31
    assert doc["source"] == "Yahoo Finance"
    assert doc["momentum"] == {"ret_1m": -0.103, "ret_3m": -0.13, "ret_6m": -0.198, "ret_12m": 0.02, "ret_12_1": 0.051,
                               "ma200": 189.18, "pct_from_52w_high": -0.263, "above_200dma": False, "verdict": "weak",
                               "as_of": "2026-12-11"}
    assert doc["announcements"] == [{"at": "2026-12-11 17:52:01", "category": "Scheme of Arrangement",
                                     "text": doc["announcements"][0]["text"]}]
    assert doc["announcements"][0]["text"].startswith("Order approving the scheme.")


def test_stock_research_never_carries_a_link_or_an_inner_error(settings, views, fake):
    _state(settings)
    text = json.dumps(views.write_stock("SAMPLEA"))
    for bad in ("https://", "example.invalid", "website", ".pdf", "ConnectionError", "similar", "PEER"):
        assert bad not in text, bad


def test_announcements_are_asked_for_at_most_every_half_hour(settings, fake, env):
    _state(settings)
    clock = [NOW]
    v = app_views.Views(settings, fake, clock=lambda: clock[0], dotenv=env)
    v.write_stock("SAMPLEA")
    v.write_stock("SAMPLEA")
    assert fake.ann_calls == ["SAMPLEA"]                       # the second pass reused what was read
    clock[0] = NOW + timedelta(seconds=app_views.ANNOUNCEMENTS_TTL_S + 1)
    v.write_stock("SAMPLEA")
    assert fake.ann_calls == ["SAMPLEA", "SAMPLEA"]


def test_stock_research_is_empty_when_the_page_cannot_be_read(settings, views, fake):
    _state(settings)
    object.__setattr__(fake, "stock_error", ConnectionError("https://yahoo.invalid/x"))
    doc = views.write_stock("SAMPLEA")
    assert "fundamentals" not in doc and doc["announcements"] == []
    assert doc["momentum"] is not None                          # the engine's own momentum does not need Yahoo's page
    assert "yahoo" not in json.dumps(doc)


def test_stock_files_are_written_for_held_offered_and_recommended(settings, views, fake, monkeypatch):
    _state(settings, [{"at": "2026-12-12T05:00:00+00:00", "action": "buy", "ticker": "RECD", "headline": "h"}])
    (settings.state_dir / "groww_holdings.json").write_text(json.dumps(
        {"saved_at": AS_OF, "holdings": [{"symbol": "HELD", "qty": 1, "avg_price": 1.0}]}), encoding="utf-8")
    (settings.state_dir / "paper_broker.json").write_text(json.dumps(
        {"cash": 1.0, "starting_cash": 2.0, "positions": {"PRACT": {"qty": 1, "avg_entry_price": 1.0}}, "orders": []}),
        encoding="utf-8")
    monkeypatch.setattr(live_approval, "api_state", lambda s: _offers(open_=[_offer("o1", "OFFR")]))
    views.write_all(NOW)
    files = sorted(p.name for p in (app_feed.app_dir(settings.state_dir) / "stocks").glob("*.json"))
    assert files == ["HELD.json", "OFFR.json", "PRACT.json", "RECD.json"]
    assert _read(settings, "stocks/OFFR.json")["offer"] == "o1"


def test_a_failing_stock_does_not_stop_the_pass(settings, views, fake, monkeypatch):
    _state(settings, [{"at": "x", "action": "buy", "ticker": "AAA", "headline": "h"},
                      {"at": "x", "action": "buy", "ticker": "BBB", "headline": "h"}])
    real = FakeApp.stock

    def flaky(self, ticker, exchange="NSE"):
        if ticker == "BBB":
            raise SystemExit("nope")
        return real(self, ticker, exchange)
    monkeypatch.setattr(FakeApp, "stock", flaky)
    assert views.write_all(NOW)[0] == "mode"
    assert _read(settings, "stocks/AAA.json")["price"] == 123.5
    assert _read(settings, "stocks/BBB.json")["error"] == "SystemExit"


@pytest.mark.parametrize("bad", ["../x", "A/B", "", "a b", "X" * 21, ".", "..", ".hidden", "a\\b", "A\nB", "a%2Fb", "ß",
                                 "lower", "A\x00B", "/etc/passwd"])
def test_a_symbol_that_is_not_a_safe_file_name_is_refused(settings, views, bad):
    with pytest.raises(ValueError):
        views.write_stock(bad)
    assert not list(settings.state_dir.rglob("*passwd*"))


@pytest.mark.parametrize("good", ["ITC", "M&M", "BAJAJ-AUTO", "AAPL.US", "X" * 20, "3MINDIA", "A_B"])
def test_symbols_with_allowed_punctuation_are_written_inside_the_folder(settings, views, good):
    _state(settings)
    views.write_stock(good)
    folder = (app_feed.app_dir(settings.state_dir) / "stocks").resolve()
    assert [p.resolve().parent for p in folder.glob("*.json")] == [folder]
    assert (folder / f"{good}.json").exists()


def test_a_stocks_folder_that_is_a_link_is_refused(settings, views, tmp_path):
    _state(settings)
    app = app_feed.app_dir(settings.state_dir)
    app.mkdir(parents=True, exist_ok=True)
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    (app / "stocks").symlink_to(elsewhere)
    with pytest.raises(OSError):
        views.write_stock("ITC")
    assert list(elsewhere.iterdir()) == []


def test_old_stock_files_are_pruned_but_lookups_stay_a_day(settings, fake, env, monkeypatch):
    _state(settings, [{"at": "x", "action": "buy", "ticker": "KEEPME", "headline": "h"}])
    clock = {"now": NOW}
    v = app_views.Views(settings, fake, clock=lambda: clock["now"], dotenv=env)
    stocks = app_feed.app_dir(settings.state_dir) / "stocks"
    v.write_stock("LOOKED")                       # a phone look-up outside a pass
    stocks.mkdir(exist_ok=True)
    (stocks / "STALE.json").write_text("{}")      # written by an older pass
    (stocks / "notes.txt").write_text("keep")     # not ours: left alone
    v.write_all(clock["now"])
    assert sorted(p.name for p in stocks.iterdir()) == ["KEEPME.json", "LOOKED.json", "notes.txt"]
    clock["now"] = NOW + timedelta(hours=25)
    v.write_all(clock["now"])
    assert sorted(p.name for p in stocks.iterdir()) == ["KEEPME.json", "notes.txt"]


def test_the_stock_folder_is_capped(settings, fake, env, monkeypatch):
    _state(settings)
    v = app_views.Views(settings, fake, clock=lambda: NOW, dotenv=env)
    stocks = app_feed.app_dir(settings.state_dir) / "stocks"
    stocks.mkdir(parents=True)
    for i in range(app_views.MAX_STOCK_FILES + 40):
        p = stocks / f"S{i}.json"
        p.write_text("{}")
        os.utime(p, (NOW.timestamp() - 10, NOW.timestamp() - 10))
    for i in range(app_views.MAX_STOCK_FILES + 40):
        v._looked_up[f"S{i}"] = NOW        # all of them count as recent look-ups, so only the cap can remove any
    v.write_all(NOW)
    assert len(list(stocks.glob("*.json"))) <= app_views.MAX_STOCK_FILES


# -- the real App, with Groww and the network watched -----------------------------------------------------------------
GROWW_BUILDERS = {"runner": ("make_groww", "resolve_groww_token", "make_broker", "make_practice_broker", "groww_session",
                             "read_groww_portfolio", "token_cache", "cached_access_token"),
                  "ui": ("make_broker", "make_practice_broker", "read_groww_portfolio", "free_prices_with_groww"),
                  "groww": ("GrowwBroker", "cached_access_token", "totp_now", "TokenCache")}


def _watch_groww(monkeypatch):
    """Every way to a Groww client or token now records itself and raises; every socket and HTTP call records its host."""
    import requests

    from trading_agent import groww, runner, ui
    hits: list[str] = []
    hosts: list[str] = []

    def boom_for(name):
        def boom(*a, **k):
            hits.append(name)
            raise AssertionError(f"the bridge reached {name}")
        return boom
    for mod, names in ((runner, GROWW_BUILDERS["runner"]), (ui, GROWW_BUILDERS["ui"]), (groww, GROWW_BUILDERS["groww"])):
        for n in names:
            if hasattr(mod, n):
                monkeypatch.setattr(mod, n, boom_for(f"{mod.__name__}.{n}"))

    def no_network(host_or_url="", *a, **k):
        hosts.append(str(host_or_url))
        raise ConnectionError("no network in tests")
    monkeypatch.setattr(requests.sessions.Session, "request", lambda self, method, url, *a, **k: no_network(url))
    monkeypatch.setattr(urllib.request, "urlopen", lambda url, *a, **k: no_network(getattr(url, "full_url", url)))
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, *a, **k: no_network(host))
    monkeypatch.setattr(socket, "create_connection", lambda addr, *a, **k: no_network(addr[0]))
    monkeypatch.setattr(socket.socket, "connect", lambda self, addr: no_network(addr))
    return hits, hosts


def _seed_real_state(live):
    sd = live.state_dir
    sd.mkdir(parents=True)
    (sd / "groww_holdings.json").write_text(json.dumps(
        {"saved_at": AS_OF, "holdings": [{"symbol": "SAMPLEA", "qty": 3, "avg_price": 10.0}]}), encoding="utf-8")
    _state(live, [{"at": "2026-12-12T05:00:00+00:00", "action": "buy", "ticker": "SAMPLEB", "headline": "Beta"}])
    (sd / "paper_broker.json").write_text(json.dumps(
        {"cash": 1000.0, "starting_cash": 2000.0, "positions": {"SAMPLEC": {"qty": 2, "avg_entry_price": 5.0}},
         "prices": {"SAMPLEC": 6.0}, "orders": []}), encoding="utf-8")
    (sd / "groww_token.json").write_text(json.dumps(
        {"token": "CACHED-TOKEN-xyz", "key": "k", "expires_at": "2031-01-01T00:00:00+05:30", "created_at": AS_OF}), encoding="utf-8")
    (sd / "groww_token.block").write_text(json.dumps(
        {"until": "2031-01-01T00:00:00+05:30", "status": 429,
         "reason": "Groww refused for /home/idev/.env FAKEKEY-abc via api.groww.in"}), encoding="utf-8")
    from trading_agent.live_offers import OfferBook
    OfferBook(sd).add({"id": "a1b2c3d4e5f6", "code": "A1B2", "side": "buy", "symbol": "SAMPLEB", "qty": 1, "ref_price": 10.0,
                       "est_value": 10.0, "mode": "dry", "created_at": AS_OF, "expires_at": "2031-01-01T00:00:00+05:30",
                       "status": "pending", "headline": "h", "confidence": "high", "history": []})
    OfferBook(sd).add({"id": "b1b2c3d4e5f6", "code": "B1B2", "side": "buy", "symbol": "SAMPLED", "qty": 1, "ref_price": 10.0,
                       "est_value": 10.0, "mode": "live", "created_at": AS_OF, "expires_at": "2031-01-01T00:00:00+05:30",
                       "status": "pending", "headline": "h", "confidence": "high", "history": []})


@pytest.mark.parametrize("halted", [False, True])
@pytest.mark.parametrize("approvals", ["off", "dry", "live"])
def test_no_view_and_no_lookup_reaches_the_groww_login(settings, tmp_path, monkeypatch, approvals, halted):
    from trading_agent import killswitch, ui
    live = dataclasses.replace(
        settings, market="in", data_source="nse", broker="groww", groww_exchange="NSE",
        groww_api_key="FAKEKEY-not-real", groww_api_secret="FAKESECRET-not-real", groww_live_orders=True,
        live_approval=approvals != "off", state_dir=tmp_path / "realstate")
    assert live.use_groww and live.has_groww_credentials
    hits, hosts = _watch_groww(monkeypatch)
    _seed_real_state(live)
    if approvals == "live":
        live_approval.set_live_enabled(live.state_dir, True, NOW)
    assert live_approval.effective_mode(live) == {"off": None, "dry": "dry", "live": "live"}[approvals]
    if halted:
        killswitch.path(live.state_dir).write_text(json.dumps(HALT), encoding="utf-8")
    env = tmp_path / "dotenv"
    env.write_text("AUTO_TRADE=false\nGROWW_LIVE_ORDERS=true\nGROWW_API_KEY=FAKEKEY-not-real\nGROWW_API_SECRET=FAKESECRET-not-real\n",
                   encoding="utf-8")
    v = app_views.Views(live, ui.App(live, dotenv=None), clock=lambda: NOW, dotenv=env)
    v._spawn = lambda fn: fn()   # the mood and news reads too, here and now
    names = v.write_all(NOW)
    v.write_stock("SAMPLEA")
    v.write_stock("ITC")
    for universe in ("HOLDINGS", "DEALS", "NIFTY50"):
        v.write_screen(universe)
    assert names == ["mode", "offers", "ideas", "practice", "system", "companies", "replays", "days", "outlook"]
    assert hits == [], hits
    assert not [h for h in hosts if "groww" in h.lower()], hosts
    blob = "".join(p.read_text(encoding="utf-8") for p in app_feed.app_dir(live.state_dir).rglob("*.json"))
    for bad in ("AssertionError", "FAKEKEY", "FAKESECRET", "CACHED-TOKEN", "/home/idev", "api.groww.in"):
        assert bad not in blob, bad
    mode = _read(live, "mode.json")
    assert mode["badge"] == ("stopped" if halted else {"off": "recommend-live", "dry": "dry", "live": "approve"}[approvals])
    assert mode["can_approve"] is (approvals != "off" and not halted)
    offers = _read(live, "offers.json")
    assert offers["on"] is (approvals != "off")
    if approvals != "off":
        assert [o["id"] for o in offers["open"]] == ["a1b2c3d4e5f6" if approvals == "dry" else "b1b2c3d4e5f6"]
        assert _read(live, "stocks/SAMPLEB.json" if approvals == "dry" else "stocks/SAMPLED.json")["offer"] is not None
    for n in ("offers", "practice", "system"):
        assert "error" not in _read(live, f"{n}.json")
    assert _read(live, "practice.json")["positions"][0]["symbol"] == "SAMPLEC"


def test_the_module_never_names_a_groww_entry_point():
    text = (ROOT / "trading_agent" / "app_views.py").read_text(encoding="utf-8")
    code = re.sub(r'""".*?"""', "", text, flags=re.S)
    code = "\n".join(ln for ln in code.splitlines() if not ln.lstrip().startswith("#"))
    for word in ("make_groww", "resolve_groww_token", "make_broker", "practice_broker", ".snapshot(", ".lookup(",
                 ".broker", "paper_only", ".holding(", "my_portfolio", "refresh_from_groww", "groww_test", ".candles("):
        assert word not in code, word


# -- fix round 1 ------------------------------------------------------------------------------------------------------
def test_system_text_from_the_engine_is_scrubbed_everywhere(settings, views, fake, monkeypatch):
    _state(settings)
    nasty = "bad thing at /home/idev/.env with FAKEKEY-abc via api.groww.in and GROWW_API_SECRET s3cr3t https://x.example.org/p?k=1"
    health = {"at": AS_OF, "sources": [{"id": "deals", "error": f"RuntimeError: {nasty}", "detail": nasty, "age": "5 min"}],
              "groww": {"cooldown": {"reason": nasty, "status": 429}, "note": nasty, "token": {"valid": True}},
              "deep": [[{"message": nasty}]]}
    monkeypatch.setattr(FakeApp, "health", lambda self: health)
    monkeypatch.setattr(FakeApp, "orders", lambda self, limit=50: [
        {"symbol": "SAMPLEA", "error": nasty, "groww_order_id": "GMK1234567890", "order_reference_id": "ref-ABCDEF", "status": "failed"}])
    monkeypatch.setattr(FakeApp, "paper_accounts", lambda self: {"accounts": [{"key": "f", "error": f"OSError: {nasty}"}]})
    views.write_system(NOW)
    views.write_practice(NOW)
    for name in ("system.json", "practice.json"):
        text = (app_feed.app_dir(settings.state_dir) / name).read_text(encoding="utf-8")
        for bad in ("/home/idev", "FAKEKEY-abc", "api.groww.in", "s3cr3t", "x.example.org", "GROWW_API_SECRET", "GMK123456", "ABCDEF"):
            assert bad not in text, (name, bad)
    doc = _read(settings, "system.json")
    assert doc["orders"][0]["groww_order_id"].endswith("7890") and len(doc["orders"][0]["groww_order_id"]) <= 8
    assert doc["orders"][0]["order_reference_id"].endswith("CDEF")
    assert doc["health"]["sources"][0]["error"] == "RuntimeError" and doc["health"]["sources"][0]["age"] == "5 min"
    assert doc["health"]["groww"]["cooldown"]["status"] == 429 and doc["health"]["groww"]["token"] == {"valid": True}
    assert all(len(v) <= 200 for v in (doc["health"]["groww"]["note"], doc["health"]["sources"][0]["detail"]))


def test_clean_text_keeps_ordinary_sentences():
    for ok in ("Offer expired.", "This offer is already filled.", "A token cool-down is running", "Groww is not linked",
               "at 10.5 and 3 of 4 checks passed"):
        assert app_views._clean_text(ok) == ok, ok


@pytest.mark.parametrize("content", ["{not json", "[1, 2]", '{"positions": [1], "cash": 5}'])
def test_a_corrupt_practice_file_does_not_stop_the_share_files(settings, views, fake, content):
    _state(settings, [{"at": "x", "action": "buy", "ticker": "RECD", "headline": "h"}])
    (settings.state_dir / "paper_broker.json").write_text(content, encoding="utf-8")
    (settings.state_dir / "groww_holdings.json").write_text(json.dumps(
        {"saved_at": AS_OF, "holdings": [{"symbol": "HELD", "qty": 1, "avg_price": 1.0}]}), encoding="utf-8")
    views.write_all(NOW)
    assert set(_read(settings, "practice.json")) == {"as_of", "error"}
    assert sorted(p.name for p in (app_feed.app_dir(settings.state_dir) / "stocks").glob("*.json")) == ["HELD.json", "RECD.json"]
    assert "error" not in _read(settings, "mode.json") and "error" not in _read(settings, "system.json")
    assert views.write_stock("ANY")["symbol"] == "ANY"      # a look-up still works, and raises only for a bad symbol


def test_a_failed_company_fetch_is_tried_again_on_the_next_refresh(settings, fake, env, monkeypatch):
    class Flaky:
        _nse = None
        calls = 0

        def _nse_names(self):
            if self._nse is None:
                Flaky.calls += 1
                self._nse = {} if Flaky.calls == 1 else {"SAMPLEA": "Sample Alpha Limited"}
            return self._nse
    flaky = Flaky()
    monkeypatch.setattr(FakeApp, "names", property(lambda self: flaky))
    _state(settings)
    v = app_views.Views(settings, fake, clock=lambda: NOW, dotenv=env)
    v.write_all(NOW)
    assert _read(settings, "companies.json")["error"] == "LookupError"
    later = NOW + timedelta(minutes=15)
    v.write_all(later)
    assert _read(settings, "companies.json")["companies"] == [{"symbol": "SAMPLEA", "name": "Sample Alpha Limited"}]
    flaky._nse = {}                                   # and a later failure keeps the good list meanwhile
    monkeypatch.setattr(Flaky, "calls", 1)
    monkeypatch.setattr(Flaky, "_nse_names", lambda self: {})
    v.write_all(later + timedelta(minutes=30))
    assert len(_read(settings, "companies.json")["companies"]) == 1


def test_a_halted_engine_with_an_unreadable_dotenv_still_says_stopped(settings, fake, tmp_path, monkeypatch):
    monkeypatch.setattr(app_views.killswitch, "status", lambda d: {"at": HALT["at"], "by": "x", "cancel_gtt": False})
    doc = app_views.Views(settings, fake, clock=lambda: NOW, dotenv=tmp_path / "missing").write_mode()
    assert doc["badge"] == "stopped" and doc["text"] == STOPPED and doc["halted"] == {"at": HALT["at"], "by": "x"}
    assert doc["can_approve"] is False and doc["error"] == "FileNotFoundError"


def test_practice_says_when_its_prices_were_stored(settings, views):
    _state(settings)
    assert views.write_practice()["priced_at"] is None
    f = settings.state_dir / "paper_broker.json"
    f.write_text(json.dumps({"cash": 1.0, "starting_cash": 1.0, "positions": {}, "orders": []}), encoding="utf-8")
    t = datetime(2026, 12, 14, 9, 30, 0, tzinfo=IST).timestamp()
    os.utime(f, (t, t))
    assert views.write_practice()["priced_at"] == "2026-12-14T09:30:00+05:30"


def test_a_look_up_during_a_pass_is_safe_and_is_not_pruned_by_it(settings, fake, env, monkeypatch):
    import threading
    _state(settings, [{"at": "x", "action": "buy", "ticker": "SLOW", "headline": "h"}])
    v = app_views.Views(settings, fake, clock=lambda: NOW, dotenv=env)
    started, release = threading.Event(), threading.Event()
    real = FakeApp.stock
    pass_thread: list[Any] = []

    def stock(self, ticker, exchange="NSE"):
        if ticker == "SLOW" and not pass_thread:
            pass_thread.append(threading.get_ident())
            started.set()
            assert release.wait(10)
        return real(self, ticker, exchange)
    monkeypatch.setattr(FakeApp, "stock", stock)
    t = threading.Thread(target=v.write_all, args=(NOW,))
    t.start()
    assert started.wait(10)
    v.write_stock("LOOKED")          # runs on this thread while the pass is waiting inside a source
    release.set()
    t.join(10)
    stocks = app_feed.app_dir(settings.state_dir) / "stocks"
    assert sorted(p.name for p in stocks.glob("*.json")) == ["LOOKED.json", "SLOW.json"]
    assert "LOOKED" in v._looked_up


def test_the_class_says_it_belongs_on_a_worker_thread():
    assert "worker thread" in (app_views.Views.__doc__ or "") and "Stop" in (app_views.Views.__doc__ or "")


# -- fix round 2 ------------------------------------------------------------------------------------------------------
def test_a_look_up_reads_the_offers_fresh_every_time(settings, views, monkeypatch):
    _state(settings)
    current = [_offers(open_=[_offer("a1b2c3d4e5f6", "SAMPLEA")])]
    monkeypatch.setattr(live_approval, "api_state", lambda s: current[0])
    assert views.write_stock("SAMPLEA")["offer"] == "a1b2c3d4e5f6"
    current[0] = _offers()
    assert views.write_stock("SAMPLEA")["offer"] is None
    current[0] = {"on": False}
    assert views.write_stock("SAMPLEA")["offer"] is None


LEAKS = [
    "reached 192.168.1.5 first", "link-local fe80::1 failed", "to ::1 now", "mail root@example.org sent", "login idev@box failed",
    "Authorization: Bearer abc.def.ghi rejected", "sent bearer ZZtopSECRET9 to them", "token s3cr3tValue99 refused",
    "x-api-key: opaqueVALUE123 was bad", "authorization: Basic dXNlcjpwYXNz", "api_key=hunter2 given", "GROWW_API_SECRET zzz9 set",
    "FAKEKEY-abc rejected", "password: letmein", "blob " + "A1b2C3d4" * 6 + " end", "see /home/idev/state/x.json", "C:\\Users\\idev\\.env",
    "https://api.groww.in/v1/x?token=1", "api.groww.in refused", "RuntimeError: Bearer abc.def at /home/idev",
]
SURVIVE = ["M&M", "A.B. Sample Ltd", "Dr. Reddy's Laboratories Ltd", "2026-12-14T09:00:00+05:30", "09:30:00", "v1.2.3", "a1b2c3d4e5f6",
           "A1B2", "10.5 and 3 of 4 checks passed", "keyboard-maker Ltd", "Turkey-based", "Offer expired.", "A token cool-down is running",
           "Groww is not linked", "Sample-Industries-International Limited", "3 of 5"]


@pytest.mark.parametrize("text", LEAKS)
def test_the_scrubber_removes_secret_shaped_text(text):
    out = app_views._clean_text(text)
    for bad in ("192.168", "fe80", "::1", "root@", "idev", "abc.def", "ZZtopSECRET9", "s3cr3tValue99", "opaqueVALUE123", "dXNlcjpwYXNz",
                "hunter2", "zzz9", "FAKEKEY", "letmein", "A1b2C3d4A1b2", "/home", "C:\\", "api.groww.in", "x.json", "token=1"):
        assert bad not in out, (text, out)


@pytest.mark.parametrize("text", SURVIVE)
def test_the_scrubber_keeps_ordinary_text(text):
    assert app_views._clean_text(text) == text


def test_free_form_keys_from_the_engine_are_dropped_or_kept_plain():
    tree = {"ok": 1, "v1.2": 2, "/home/idev/x": 3, "FAKEKEY-abc": 4, "a b": 5, "x" * 41: 6, "api.groww.in": 7, "192.168.1.5": 8,
            "nested": {"/etc/passwd": 1, "fine_key": [{"a/b": 1, "c": "192.168.1.5"}]}}
    out = app_views._scrub_tree(tree)
    assert out == {"ok": 1, "v1.2": 2, "nested": {"fine_key": [{"c": "[host]"}]}}


def test_a_company_refresh_is_retried_at_most_every_fifteen_minutes(settings, fake, env, monkeypatch):
    class Failing:
        _nse = None
        calls = 0

        def _nse_names(self):
            if self._nse is None:
                Failing.calls += 1
                self._nse = {}
            return self._nse
    names = Failing()
    monkeypatch.setattr(FakeApp, "names", property(lambda self: names))
    _state(settings)
    clock = {"now": NOW}
    v = app_views.Views(settings, fake, clock=lambda: clock["now"], dotenv=env)
    for minutes, expected in ((0, 1), (1, 1), (14, 1), (15, 2), (16, 2), (31, 3)):
        clock["now"] = NOW + timedelta(minutes=minutes)
        v.write_all(clock["now"])
        assert Failing.calls == expected, (minutes, Failing.calls)


def test_a_look_up_records_itself_before_it_writes_its_file(settings, views, monkeypatch):
    _state(settings)
    order = []
    real = app_feed._write_private

    def spy(path, body, **k):
        if "stocks" in str(path):
            order.append(("write", "LOOKED" in views._looked_up))
        return real(path, body, **k)
    monkeypatch.setattr(app_feed, "_write_private", spy)
    views.write_stock("LOOKED")
    assert order == [("write", True)]      # already recorded when the file was written, so a pass pruning meanwhile keeps it


# -- task 7, commit 4: the stock error is cleaned like every other free text ---------------------------------------------
def test_a_stock_error_text_without_a_type_is_cleaned(views, fake):
    object.__setattr__(fake, "stock", lambda ticker, exchange="NSE": {
        "ticker": ticker, "name": "X", "price": {"last": 1.0, "prev_close": 1.0},
        "error": "no quote from https://quotes.example.test/q?apikey=ZZZ123456789 for you@example.test"})
    doc = views.write_stock("SAMPLEA")
    assert "example.test" not in doc["error"] and "ZZZ123456789" not in doc["error"] and doc["error"].startswith("Error: ")


def test_a_plain_stock_error_sentence_stays(views, fake):
    object.__setattr__(fake, "stock", lambda ticker, exchange="NSE": {
        "ticker": ticker, "name": "X", "price": {"last": 1.0, "prev_close": 1.0}, "error": "No price for this share right now."})
    assert views.write_stock("SAMPLEA")["error"] == "No price for this share right now."


def test_an_unknown_order_reaches_the_phone_as_unknown_never_as_placed(settings, views, monkeypatch, tmp_path):
    """The engine's 'outcome not known' offer passes through the feed with its status: not 'placed', not 'failed'."""
    from trading_agent.broker import OrderOutcomeUnknown
    from trading_agent.live_approval import _public
    from .test_live_offers import make, rec as offer_rec
    w, a = make(tmp_path / "eng")
    o = a.make_offer(offer_rec(ticker="ITC", notional=5_000))
    w.fail_with = OrderOutcomeUnknown("AP-ABCDEF123456", TimeoutError("x"))
    done = a.approve(o["id"], "app")
    pub = app_views._public_offer(_public(done))
    assert pub["status"] == "unknown" and "may have reached Groww" in pub["error"] and pub["filled"] is None
    recs = [{"at": "2026-12-12T05:00:00+00:00", "action": "buy", "ticker": "ITC", "headline": "h", "confidence": "high", "investor": "X"}]
    _state(settings, recs)
    pub["created_at"] = "2026-12-13T05:00:00+00:00"
    monkeypatch.setattr(live_approval, "api_state", lambda s: _offers(recent=[pub]))
    views.write_offers()
    got = views.write_ideas()["recommendations"]
    assert got[0]["order_state"] == "unknown"


def _nse_day(settings, day, book):
    folder = settings.state_dir / "cache" / "nse_bhav"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{day}.json").write_text(json.dumps(book), encoding="utf-8")


def test_a_practice_share_without_a_stored_price_uses_nses_close_or_says_it_has_none(settings, views):
    _state(settings)
    f = settings.state_dir / "paper_broker.json"
    f.write_text(json.dumps({"cash": 100.0, "starting_cash": 1000.0, "prices": {"OTHER": 5.0}, "orders": [],
                             "positions": {"SAMPLEA": {"qty": 2.0, "avg_entry_price": 200.0}}}), encoding="utf-8")
    doc = views.write_practice()
    assert (doc["value"], doc["pl"], doc["pl_pct"]) == (None, None, None)      # what you paid is not a price
    assert (doc["positions"][0]["price"], doc["positions"][0]["pl"], doc["positions"][0]["value"]) == (None, None, None)
    _nse_day(settings, "2026-12-11", {"SAMPLEA": [1, 1, 1, 250.0, 9]})
    doc = views.write_practice()
    assert doc["value"] == 600.0 and doc["pl"] == -400.0 and doc["positions"][0]["pl"] == 100.0
    assert doc["priced_at"] == "2026-12-11T15:30:00+05:30"


def test_the_saved_screen_stays_until_half_of_the_new_one_is_in(settings, views, monkeypatch):
    _state(settings)
    got = {}
    monkeypatch.setattr(views.app, "screener_data", lambda u: got, raising=False)

    def screen(n, pending):
        got.update(rows=[{"symbol": f"S{i}", "price": 1.0} for i in range(n)], total=n, pending=pending)
        d = views.write_screen("NIFTY50")
        return len(d["rows"]), d["pending"]
    assert screen(0, 1) == (0, 1)
    assert screen(10, 0) == (10, 0)
    assert screen(0, 1) == (10, 1)
    assert screen(4, 6) == (10, 6)
    assert screen(5, 5) == (5, 5)
    assert screen(0, 0) == (0, 0)


def test_a_publisher_named_by_its_address_is_left_out(settings, views, monkeypatch):
    monkeypatch.setattr(views.app, "news_today", lambda *a, **k: {"items": [
        {"symbol": "SAMPLEA", "title": "T", "source": "news.example.com"}, {"symbol": "SAMPLEA", "title": "U", "source": "Mint"}]},
        raising=False)
    assert [r["source"] for r in views._news()["items"]] == [None, "Mint"]


def test_the_graph_gets_the_money_invested_on_the_days_it_was_saved(settings, views):
    from datetime import date
    from trading_agent.equity_history import record_day
    _state(settings)
    app_feed.record_daily_value(settings.state_dir, {"value": 900.0, "cash": 1.0}, date(2026, 12, 9))
    app_feed.record_daily_value(settings.state_dir, {"value": 910.0, "cash": 1.0}, date(2026, 12, 10))
    record_day(settings.state_dir, "2026-12-08", 880.0, None)
    record_day(settings.state_dir, "2026-12-10", 911.0, 1000.0)
    views.write_days(NOW)
    assert app_feed.load_history(settings.state_dir, "all") == [
        {"date": "2026-12-08", "value": 880.0, "cash": None},                       # only the dashboard saved it
        {"date": "2026-12-09", "value": 900.0, "cash": 1.0},                        # nothing known: nothing is made up
        {"date": "2026-12-10", "value": 910.0, "cash": 1.0, "invested": 1000.0}]
    (app_feed.app_dir(settings.state_dir) / app_feed.DAYS_FILE).write_text('{"as_of": "x", "error": "OSError"}')
    assert len(app_feed.load_history(settings.state_dir, "all")) == 2


def test_practice_sends_its_value_by_day(settings, views):
    (settings.state_dir).mkdir(parents=True, exist_ok=True)
    (settings.state_dir / "state.json").write_text(json.dumps({"seen": {}, "runs": [], "recommendations": [], "practice_equity": [
        {"at": "2026-12-10T10:00:00+00:00", "equity": 100.0}, {"at": "2026-12-10T12:00:00+00:00", "equity": 101.5},
        {"at": "2026-12-11T10:00:00+00:00", "equity": 99.0}, {"at": None, "equity": 5.0}, {"at": "2026-12-12T10:00:00+00:00"}, 7]}),
        encoding="utf-8")
    assert views.write_practice()["equity"] == [{"date": "2026-12-10", "value": 101.5}, {"date": "2026-12-11", "value": 99.0}]
