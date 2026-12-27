"""Practice orders, Ask Claude and research from the phone; live prices on its portfolio; the list of every NSE share.
Fakes only: no network, no Groww, no Anthropic. Every name and figure here is invented."""

import dataclasses
import json
import threading
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from trading_agent import app_actions, app_bridge, app_feed, app_tools, app_views, killswitch, live_prices, runner
from trading_agent.live_prices import with_live_feed

from .test_app_bridge import FakeViews, make_bridge, keys, req, refused  # noqa: F401 - fixtures


class Prices:
    def __call__(self, symbol):
        return 100.0

    latest_price = __call__

    def history(self, symbol, rng="1y"):
        return [{"date": f"2026-01-{d:02d}", "open": 100, "high": 102, "low": 98, "close": 100, "adj_close": 100, "volume": 5}
                for d in range(1, 31)]


@pytest.fixture
def india(settings, monkeypatch):
    """Like the server's: a linked broker (a made-up one, see test_no_groww_broker_in_tests), a login and live orders on. The
    tools must drop all three."""
    monkeypatch.setattr(runner, "free_prices", lambda s: Prices())
    monkeypatch.setattr(runner, "make_groww", lambda *a, **k: pytest.fail("a practice tool reached Groww"))
    s = dataclasses.replace(settings, market="in", broker="linked", groww_access_token="tok", groww_live_orders=True)
    s.state_dir.mkdir(parents=True, exist_ok=True)
    return s


@pytest.fixture
def tools(india, monkeypatch):
    views = SimpleNamespace(written=0, write_stock=lambda sym: {"symbol": sym, "price": 100.0, "candles": {"1y": [{"d": "2026-01-01", "c": 99.0}]}})

    def write_practice():
        views.written += 1
    views.write_practice = write_practice
    t = app_tools.Tools(india, views)
    monkeypatch.setattr(type(t.app), "resolve", lambda self, text: (text, "Sample Ltd"))
    monkeypatch.setattr("trading_agent.bands.book_for", lambda s: SimpleNamespace(refuse_buy=lambda x: None))
    monkeypatch.setattr("trading_agent.indian_filters.filters_for", lambda s: SimpleNamespace(
        refuse_buy=lambda x: "RISKY: on a watch list" if x == "RISKY" else None))
    return t


def buy(symbol="SAMPLEA", qty=5, anyway=False):
    return {"side": "buy", "symbol": symbol, "qty": qty, "anyway": anyway}


def test_the_tools_app_has_no_groww_login_and_no_live_orders(tools):
    s = tools.app.settings
    assert s.broker == "local" and s.groww_live_orders is False
    assert not (s.groww_access_token or s.groww_api_key or s.groww_api_secret or s.groww_totp_secret)
    assert isinstance(tools.app.demo.broker, runner.LocalPaperBroker)


def test_a_practice_buy_and_sell_change_only_the_practice_account(tools, india):
    r = tools.run("practice", buy())
    assert r["ok"] is True and r["qty"] == 5 and r["price"] == 100.0 and tools.views.written == 1
    book = json.loads((india.state_dir / "paper_broker.json").read_text())
    assert book["positions"]["SAMPLEA"]["qty"] == 5
    r = tools.run("practice", {**buy(qty=2), "side": "sell"})
    assert r["ok"] is True and r["qty"] == 2 and r["side"] == "sell"
    assert json.loads((india.state_dir / "paper_broker.json").read_text())["positions"]["SAMPLEA"]["qty"] == 3
    r = tools.run("practice", {**buy("OTHER"), "side": "sell"})
    assert r["ok"] is False and "not in the practice account" in r["refused"]


def test_a_practice_buy_can_carry_a_stop_and_wait_for_a_price(tools, india):
    r = tools.run("practice", {**buy(), "stop_type": "percent", "stop_value": 5})
    assert r["ok"] is True and r["price"] == 100.0 and "pending" not in r
    pos = json.loads((india.state_dir / "paper_broker.json").read_text())["positions"]["SAMPLEA"]
    assert pos["stop"] == {"type": "percent", "value": 5} and pos["qty"] == 5
    # a price below the market's 100: nothing is bought, the order waits until it is cancelled
    r = tools.run("practice", {**buy("SAMPLEB", qty=2), "limit": 90, "stop_type": "fixed", "stop_value": 80})
    assert r == {"ok": True, "side": "buy", "symbol": "SAMPLEB", "qty": 2, "pending": True, "limit": 90.0, "last_price": 100.0}
    assert "SAMPLEB" not in json.loads((india.state_dir / "paper_broker.json").read_text())["positions"]
    waiting = json.loads((india.state_dir / "practice_limits.json").read_text())
    assert [(o["symbol"], o["status"], o["validity"], o["stop"]) for o in waiting] == [
        ("SAMPLEB", "open", "gtc", {"type": "fixed", "value": 80.0})]
    # a price at or above the market's fills at once, like a real limit order
    assert tools.run("practice", {**buy("SAMPLEC", qty=1), "limit": 120})["price"] == 100.0
    # a stop at or above the buying price would sell the moment it is bought
    r = tools.run("practice", {**buy("SAMPLED"), "limit": 90, "stop_type": "fixed", "stop_value": 90})
    assert r["ok"] is False and "below your buying price" in r["refused"]
    r = tools.run("practice", {**buy("SAMPLED"), "stop_type": "fixed", "stop_value": 100})
    assert r["ok"] is False and "sell at once" in r["refused"]
    written = tools.views.written
    killswitch.path(india.state_dir).write_text(json.dumps({"at": "2026-12-14T09:00:00+05:30", "by": "terminal", "cancel_gtt": False}))
    r = tools.run("practice", {"cancel": waiting[0]["id"]})   # allowed while halted: it places nothing
    assert r == {"ok": True, "cancelled": True, "symbol": "SAMPLEB", "qty": 2.0} and tools.views.written == written + 1
    assert json.loads((india.state_dir / "practice_limits.json").read_text())[0]["status"] == "cancelled"
    assert "already cancelled" in tools.run("practice", {"cancel": waiting[0]["id"]})["refused"]
    assert "no such" in tools.run("practice", {"cancel": "0000000000"})["refused"]


def test_the_kill_switch_stops_practice_too_and_a_filter_warning_can_be_overridden(tools, india):
    r = tools.run("practice", buy("RISKY"))
    assert r["ok"] is False and "watch list" in r["warning"] and "refused" not in r
    assert tools.run("practice", buy("RISKY", anyway=True))["ok"] is True
    killswitch.path(india.state_dir).write_text(json.dumps({"at": "2026-12-14T09:00:00+05:30", "by": "terminal", "cancel_gtt": False}))
    r = tools.run("practice", buy())
    assert r["ok"] is False and "HALT" in r["refused"]


class FakeClaude:
    def __init__(self, stop="end_turn", text="Two sides.", boom=None):
        self.sent, self.stop, self.text, self.boom = [], stop, text, boom
        self.messages = self

    def with_options(self, **kw):
        return self

    def create(self, **kw):
        self.sent.append(kw)
        if self.boom:
            raise self.boom
        return SimpleNamespace(stop_reason=self.stop, content=[SimpleNamespace(type="thinking", thinking=""), SimpleNamespace(type="text", text=self.text)],
                               usage=SimpleNamespace(input_tokens=1000, output_tokens=100))


def test_ask_claude_sends_the_data_without_tools_and_says_what_it_cost(tools):
    tools._client = c = FakeClaude()
    r = tools.run("ask", {"question": "Why did it fall?", "symbol": "SAMPLEA"})
    assert r["ok"] is True and r["answer"] == "Two sides." and r["cost_usd"] == pytest.approx(0.006) and r["left_today"] == app_tools.ASKS_PER_DAY - 1
    sent = c.sent[0]
    assert "tools" not in sent and sent["model"] == "claude-opus-5-5"
    assert "Why did it fall?" in sent["messages"][0]["content"] and '"SAMPLEA"' in sent["messages"][0]["content"]


def test_ask_claude_refusals_failures_and_the_daily_limit(tools, caplog):
    tools._client = FakeClaude(stop="refusal")
    assert "declined" in tools.run("ask", {"question": "q", "symbol": None})["refused"]
    tools._client = FakeClaude(stop="max_tokens")
    assert tools.run("ask", {"question": "q", "symbol": None})["refused"] == app_tools.ASK_FAILED
    tools._client = FakeClaude(boom=RuntimeError("secret-xyz"))
    assert tools.run("ask", {"question": "q", "symbol": None})["refused"] == app_tools.ASK_FAILED and "secret-xyz" not in caplog.text
    tools._client = c = FakeClaude()
    for _ in range(app_tools.ASKS_PER_DAY - 3):
        assert tools.run("ask", {"question": "q", "symbol": None})["ok"]
    n = len(c.sent)
    assert tools.run("ask", {"question": "q", "symbol": None})["refused"] == app_tools.ASK_LIMIT and len(c.sent) == n


def test_the_reply_to_a_sell_is_about_that_sell_not_the_newest_order(tools, monkeypatch):
    tools.run("practice", buy(qty=5))
    broker = tools.app.demo.practice_broker
    real = broker.orders
    monkeypatch.setattr(type(broker), "orders", lambda self: [*real(), {"symbol": "OTHER", "side": "buy", "qty": 99,
                                                                      "filled_avg_price": 1.0, "fees": 0, "status": "filled"}])
    r = tools.run("practice", {**buy(qty=2), "side": "sell"})
    assert r["ok"] is True and (r["qty"], r["price"], r["symbol"]) == (2, 100.0, "SAMPLEA")


def test_the_daily_limit_survives_a_restart_and_a_damaged_file_does_not_stop_it(india):
    q, t = {"question": "private words", "symbol": None}, [1_800_000_000.0]

    def tools():
        return app_tools.Tools(india, None, client=FakeClaude(), clock=lambda: t[0])
    one = tools()
    for _ in range(app_tools.ASKS_PER_DAY):
        assert one.run("ask", q)["ok"]
    path = india.state_dir / "app_asks.json"
    assert "private words" not in path.read_text()
    assert tools().run("ask", q)["refused"] == app_tools.ASK_LIMIT
    t[0] += 86400
    assert tools().run("ask", q)["left_today"] == app_tools.ASKS_PER_DAY - 1
    for bad in ("{not json", "5", '[NaN, "x", null, 9e99]', "\xff"):
        path.write_bytes(bad.encode("latin-1"))
        assert tools().run("ask", q)["left_today"] == app_tools.ASKS_PER_DAY - 1, bad


def test_research_size_and_costs(tools):
    r = tools.run("research", {"tool": "size", "symbol": "SAMPLEA", "amount": 100000, "risk": 1})
    assert r["ok"] and r["qty"] >= 1 and r["price"] == 100.0 and r["stop"] < 100 and r["charges"] > 0
    r = tools.run("research", {"tool": "costs", "amount": 50000})
    assert r["ok"] and r["quote"]["total"] > r["quote"]["charges"] > 0


def test_a_backtest_is_started_then_polled(tools, monkeypatch):
    app = tools.app
    ask = {"tool": "factor", "start": False, "universe": "NIFTY50", "top": 10, "years": 3}
    assert tools.run("research", ask)["state"] == "none"
    go = threading.Event()

    def start(universe, top, years):
        def work(job):
            assert go.wait(10)
            app.last_factor_bt = {"at": "x", "universe": universe, "top": top, "dates": ["2026-01-01"], "stats": {}, "picks": ["big"],
                                  "validation": {"summary": "Could be luck."}}
            return "done"
        return app.run_background("factor_backtest", work)
    monkeypatch.setattr(app, "start_factor_backtest", start)
    assert tools.run("research", {**ask, "start": True})["state"] == "running"
    assert tools.run("research", {**ask, "start": True})["state"] == "running"   # a second tap starts nothing more
    go.set()
    for _ in range(200):
        r = tools.run("research", ask)
        if r["state"] != "running":
            break
        threading.Event().wait(0.02)
    assert r["state"] == "done" and r["result"]["verdict"] == "Could be luck." and "picks" not in r["result"]


@pytest.mark.parametrize("kind,body,good", [
    ("practice", {"side": "buy", "symbol": "samplea", "qty": 1, "anyway": False}, True),
    ("practice", {"side": "short", "symbol": "SAMPLEA", "qty": 1, "anyway": False}, False),
    ("practice", {"side": "buy", "symbol": "SAMPLEA", "qty": 0, "anyway": False}, False),
    ("practice", {"side": "buy", "symbol": "SAMPLEA", "qty": 1.5, "anyway": False}, False),
    ("practice", {"side": "buy", "symbol": "SAMPLEA", "qty": True, "anyway": False}, False),
    ("practice", {"side": "buy", "symbol": "SAMPLEA", "qty": 1, "anyway": False, "real": True}, False),
    ("practice", {"side": ["buy"], "symbol": "SAMPLEA", "qty": 1, "anyway": False}, False),
    ("practice", {"side": "buy", "symbol": "SAMPLEA", "qty": 1, "anyway": False, "stop_type": "percent", "stop_value": 5, "limit": 95.5}, True),
    ("practice", {"side": "buy", "symbol": "SAMPLEA", "qty": 1, "anyway": False, "stop_type": "none"}, True),
    ("practice", {"side": "buy", "symbol": "SAMPLEA", "qty": 1, "anyway": False, "stop_type": "none", "stop_value": 5}, False),
    ("practice", {"side": "buy", "symbol": "SAMPLEA", "qty": 1, "anyway": False, "stop_type": "fixed"}, False),
    ("practice", {"side": "buy", "symbol": "SAMPLEA", "qty": 1, "anyway": False, "stop_value": 5}, False),
    ("practice", {"side": "buy", "symbol": "SAMPLEA", "qty": 1, "anyway": False, "stop_type": ["fixed"], "stop_value": 5}, False),
    ("practice", {"side": "buy", "symbol": "SAMPLEA", "qty": 1, "anyway": False, "stop_type": "fixed", "stop_value": "90"}, False),
    ("practice", {"side": "buy", "symbol": "SAMPLEA", "qty": 1, "anyway": False, "limit": 0}, False), ("practice", {"side": "buy", "symbol": "SAMPLEA", "qty": 1, "anyway": False, "limit": True}, False),
    ("practice", {"side": "sell", "symbol": "SAMPLEA", "qty": 1, "anyway": False, "limit": 95}, False),
    ("practice", {"cancel": "0123456789"}, True), ("practice", {"cancel": "../x"}, False),
    ("practice", {"cancel": "0123456789", "side": "buy"}, False), ("practice", {"cancel": 5}, False),
    ("ask", {"question": "Is it cheap?", "symbol": None}, True),
    ("ask", {"question": " ", "symbol": None}, False),
    ("ask", {"question": "x" * 501, "symbol": None}, False),
    ("ask", {"question": "q", "symbol": "../x"}, False),
    ("research", {"tool": "size", "symbol": "SAMPLEA", "amount": 1000, "risk": 1}, True),
    ("research", {"tool": "size", "symbol": "SAMPLEA", "amount": -1, "risk": 1}, False),
    ("research", {"tool": "costs", "amount": 1000}, True),
    ("research", {"tool": "factor", "start": True, "universe": "NIFTY50", "top": 10, "years": 3}, True),
    ("research", {"tool": "factor", "start": True, "universe": "NIFTY500", "top": 10, "years": 3}, False),
    ("research", {"tool": "factor", "start": True, "universe": ["NIFTY50"], "top": 10, "years": 3}, False),
    ("research", {"tool": "deals", "start": False, "days": 180}, True),
    ("research", {"tool": ["size"]}, False), ("research", {"tool": "shell"}, False), ("research", [], False),
])
def test_only_well_formed_requests_are_let_in(kind, body, good):
    assert (app_actions._args(kind, body) is not None) is good


def test_the_bridge_runs_a_tool_on_its_own_thread_and_words_a_failure_plainly(make_bridge, caplog):  # noqa: F811
    b = make_bridge()
    assert refused(b.handle(req("ask", {"question": "q", "symbol": None})), app_bridge.UNKNOWN)   # no tools: refused
    hold = threading.Event()

    def run(kind, args):
        if kind == "research":
            raise RuntimeError("secret-xyz")
        assert hold.wait(10)
        return {"ok": True}
    b._tools = SimpleNamespace(run=run)
    assert refused(b.handle(req("research", {"tool": "costs", "amount": 5})), app_bridge.COULD_NOT) and "secret-xyz" not in caplog.text
    got = []
    for _ in range(app_bridge.TOOLS_AT_ONCE + 1):
        b._run(req("ask", {"question": "q", "symbol": None}), got.append, queued=True)
    assert refused(got[0], app_bridge.BUSY) and len(got) == 1
    assert b.handle(req("lookup", {"symbol": "SAMPLEA"}))["ok"] is True   # look-ups go on meanwhile
    hold.set()


NOW = datetime(2026, 12, 14, 5, 0, tzinfo=timezone.utc)


def feed():
    return {"as_of": (NOW - timedelta(minutes=4)).isoformat(), "value": 1500.0, "pl": 300.0, "pl_pct": 0.25, "day_change": 10.0,
            "day_change_pct": 0.0067, "source": "groww", "cash": 5.0, "holdings": [
                {"symbol": "A", "qty": 10, "avg_price": 90.0, "price": 100.0, "value": 1000.0, "pl": 100.0, "pl_pct": 0.111, "day_change": 10.0, "day_change_pct": 0.0101},
                {"symbol": "B", "qty": 5, "avg_price": 60.0, "price": 100.0, "value": 500.0, "pl": 200.0, "pl_pct": 0.667, "day_change": None, "day_change_pct": None}]}


def test_live_prices_move_the_share_and_every_total():
    f = feed()
    out = with_live_feed(f, {"as_of": NOW, "prices": {"A": 98.0}})
    a, b = out["holdings"]
    assert (a["price"], a["value"], a["pl"], a["day_change"]) == (98.0, 980.0, 80.0, -10.0) and b == f["holdings"][1]
    assert a["day_change_pct"] == pytest.approx(98 / 99 - 1)
    assert (out["value"], out["pl"], out["day_change"]) == (1480.0, 280.0, -10.0) and out["pl_pct"] == pytest.approx(280 / 1200)
    assert out["as_of"] == NOW.isoformat(timespec="seconds") and f == feed()


def test_older_or_missing_live_prices_change_nothing():
    f = feed()
    assert with_live_feed(f, None) is f
    assert with_live_feed(f, {"as_of": NOW - timedelta(minutes=9), "prices": {"A": 1.0}}) is f
    assert with_live_feed(f, {"as_of": NOW, "prices": {"Z": 1.0}}) is f


def test_the_phone_gets_the_minutes_prices(tmp_path):
    from trading_agent import app_api
    now = datetime.now(timezone.utc)
    app_feed._write_private(app_feed.app_dir(tmp_path) / "app_feed.json", {**feed(), "as_of": (now - timedelta(minutes=4)).isoformat()})
    app_feed._write_private(app_feed.app_dir(tmp_path) / live_prices.LIVE_FILE,
                            {"as_of": now.isoformat(), "source": live_prices.SOURCE, "prices": {"A": 98.0}})
    body, age = app_api._fresh_feed(tmp_path)
    assert body["value"] == 1480.0 and age <= 5 and body["stale"] is False


def test_every_nse_share_comes_from_the_daily_files(settings):
    folder = settings.state_dir / "cache" / "nse_bhav"
    folder.mkdir(parents=True)
    for i in range(1, 24):
        book = {"TINY": [10, 10, 10, 10 + i, 1_000_000], "SPLIT": [1, 1, 1, 1000 if i < 23 else 100, 5], "../X": [1, 1, 1, 1, 1]}
        if i == 23:
            book["NEWCO"] = [5, 5, 5, 5, 10]
        (folder / f"2026-11-{i:02d}.json").write_text(json.dumps(book))
    app = SimpleNamespace(names=SimpleNamespace(_nse_names=lambda: {"TINY": "Tiny Ltd"}), _held_symbols=lambda: {"TINY"},
                          _cap_classes=lambda: {"TINY": "small", "BIG": "large", "MIDDLE": "mid"})
    doc = app_views.Views(settings, app, clock=lambda: NOW).write_screen("ALL")
    rows = {r["symbol"]: r for r in doc["rows"]}
    assert set(rows) == {"TINY", "SPLIT", "NEWCO"} and doc["prices_as_of"] == "2026-11-23" and doc["pending"] == 0
    t = rows["TINY"]
    assert t["name"] == "Tiny Ltd" and t["price"] == 33 and t["held"] is True and t["cap"] == "small" and t["turnover_cr"] == 3.3
    assert t["chg_1d"] == pytest.approx(3.12, abs=0.01) and t["ret_1m"] == pytest.approx((33 / 12 - 1) * 100, abs=0.01)
    assert "chg_1d" not in rows["SPLIT"] and "chg_1d" not in rows["NEWCO"]   # a split is not a 90% fall


def test_no_size_is_sent_when_one_size_list_cannot_be_read(settings, monkeypatch):
    from trading_agent import screen
    from trading_agent.ui import App
    folder = settings.state_dir / "cache" / "nse_bhav"
    folder.mkdir(parents=True)
    (folder / "2026-11-02.json").write_text(json.dumps({s: [1, 1, 1, 10, 5] for s in ("BIG", "MIDDLE", "TINY", "NONE")}))
    members, down = {"NIFTY100": "BIG", "NIFTYMIDCAP150": "MIDDLE", "NIFTYSMALLCAP250": "TINY"}, {"NIFTYMIDCAP150"}

    def load(name):
        if name in down:
            raise OSError("no answer")
        return [{"symbol": members[name]}]
    monkeypatch.setattr(screen, "load_universe", load)
    real = App(settings, dotenv=None)
    app = SimpleNamespace(names=None, _held_symbols=set, _cap_classes=real._cap_classes,
                          screener_data=lambda u: {"rows": [{"symbol": "BIG"}, {"symbol": "MIDDLE"}], "total": 2})
    views = app_views.Views(settings, app, clock=lambda: NOW)
    for universe in ("ALL", "NIFTY500"):
        rows = views.write_screen(universe)["rows"]
        assert rows and all("cap" not in r for r in rows), universe
    down.clear()
    assert {r["symbol"]: r.get("cap") for r in views.write_screen("ALL")["rows"]} == {
        "BIG": "large", "MIDDLE": "mid", "TINY": "small", "NONE": None}


def test_with_no_daily_file_the_list_says_so(settings):
    app = SimpleNamespace(names=None, _held_symbols=set, _cap_classes=dict)
    doc = app_views.Views(settings, app, clock=lambda: NOW).write_screen("ALL")
    assert doc["rows"] == [] and "each evening" in doc["error"]


def test_the_free_assistant_passes_on_the_dashboards_answer_and_never_asks_claude(tools):
    said = []

    def ask(text, client):
        said.append((text, client))
        return {"open practice": {"intent": "open_tab", "args": {"tab": "demo"}, "say": "Opening demo."},
                "tata motors": {"intent": "open_stock", "args": {"ticker": "TATAMOTORS", "name": "Tata Motors"}, "say": "Opening Tata Motors."},
                "news": {"intent": "news_today", "args": {"scope": "portfolio"}, "say": "Reading today's news."},
                }.get(text, {"intent": "market_status", "args": {"market": "IN"}, "say": "The NSE is closed today."})
    tools.views.app = SimpleNamespace(ask=ask, news_today=lambda scope, ticker, client: {"speech": "One headline."})
    tools._client = SimpleNamespace(with_options=lambda **k: pytest.fail("the assistant asked Claude"))
    assert tools.run("research", {"tool": "say", "text": "open practice"}) == {
        "ok": True, "tool": "say", "intent": "open_tab", "say": "Opening demo.", "ask_claude": False, "tab": "demo", "symbol": None}
    tools.views.app.ask = lambda text, client: {"intent": "unknown", "args": {}, "say": "I did not understand that."}
    assert tools.run("research", {"tool": "say", "text": "why did metals fall this month"})["ask_claude"] is True
    assert tools.run("research", {"tool": "say", "text": "buy 10 tata steel"})["ask_claude"] is False   # an order is never passed on
    tools.views.app.ask = ask
    assert tools.run("research", {"tool": "say", "text": "tata motors"})["symbol"] == "TATAMOTORS"
    assert tools.run("research", {"tool": "say", "text": "news"})["say"] == "One headline."
    assert tools.run("research", {"tool": "say", "text": "is the market open"})["say"] == "The NSE is closed today."
    assert said[0] == ("open practice", "phone")


@pytest.mark.parametrize("body,ok", [({"tool": "say", "text": "what is my profit today"}, True), ({"tool": "say", "text": " "}, False),
                                     ({"tool": "say", "text": "x" * 301}, False), ({"tool": "say", "text": "a\nb"}, False),
                                     ({"tool": "say", "text": 5}, False), ({"tool": "say", "text": "hi", "extra": 1}, False)])
def test_a_sentence_for_the_assistant_is_checked_like_every_request(body, ok):
    from trading_agent import app_actions
    assert (app_actions._tool_args("research", body) is not None) is ok


def test_the_assistant_answers_about_the_portfolio_from_the_phones_own_feed(tools, india):
    from datetime import datetime, timezone
    from trading_agent import app_feed
    asked = {"what is my profit today": {"intent": "portfolio_summary", "args": {"topic": "pnl_today", "open": False}},
             "open my portfolio": {"intent": "portfolio_summary", "args": {"topic": "summary", "open": True}}}
    # the dashboard's own words when its Live page has loaded nothing: the phone must never be told this
    tools.views.app = SimpleNamespace(ask=lambda text, client: {**asked[text], "say": "Your portfolio has not loaded yet. Open the Live page and wait for the holdings."})
    assert tools.run("research", {"tool": "say", "text": "open my portfolio"})["say"] == "I could not read your portfolio yet."   # no feed yet
    now = datetime(2026, 12, 23, 10, 0, tzinfo=timezone.utc)
    tools._clock = now.timestamp
    feed = {"as_of": "2026-12-23T15:20:00+05:30", "value": 101000.0, "invested": 100000.0, "pl": 1000.0, "pl_pct": 0.01, "cash": 500.0,
            "day_change": -250.0, "day_change_pct": -0.0025, "unpriced": [],
            "holdings": [{"symbol": "SAMPLEA", "qty": 10, "price": 100.0, "day_change": -250.0, "day_change_pct": -0.0025}]}
    app_feed._write_private(app_feed.app_dir(india.state_dir) / app_feed.FEED_FILE, feed)
    today = tools.run("research", {"tool": "say", "text": "what is my profit today"})
    assert "Live page" not in today["say"] and "down" in today["say"] and "250" in today["say"] and today["tab"] is None
    opened = tools.run("research", {"tool": "say", "text": "open my portfolio"})
    assert opened["tab"] == "portfolio" and "Live page" not in opened["say"] and "1 holding" in opened["say"]
    tools._clock = datetime(2026, 12, 25, 10, 0, tzinfo=timezone.utc).timestamp     # a holiday: the figures are two days old
    old = tools.run("research", {"tool": "say", "text": "what is my profit today"})["say"]
    # an old day's change is never called today's: it is given as that day's
    assert "no change for today yet" in old and "On 23 December, the last day traded, your portfolio was down 250 rupees" in old
