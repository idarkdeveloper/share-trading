"""Dashboard server: JSON API over the demo inputs, no network."""
import json
import threading
import time
from pathlib import Path
import urllib.error
import urllib.request

import pytest

from trading_agent.broker import LocalPaperBroker
from trading_agent.quiver import _norm_congress, filter_by_investor
from trading_agent.stops import PracticeStopChecker
from trading_agent.ui import App, make_server


@pytest.fixture
def server(settings, sample_rows):
    settings.market = "in"  # exercise INR formatting paths; data itself is the US fixture
    trades = filter_by_investor([_norm_congress(r) for r in sample_rows], "Nancy Pelosi")
    prices = {"NVDA": 180.0, "AVGO": 350.0, "AAPL": 250.0}
    broker = LocalPaperBroker(settings.state_dir / "pb.json", starting_cash=80_000,
                              price_fn=lambda s: prices[s], currency="USD")
    app = App(settings, broker=broker, demo_trades=trades, dotenv=settings.state_dir / ".env")
    srv = make_server(app, "127.0.0.1", 0)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    yield f"http://127.0.0.1:{srv.server_address[1]}", app
    srv.shutdown()
    srv.server_close()


def _get(url):
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            body = r.read().decode()
            return r.status, json.loads(body) if "json" in r.headers.get("Content-Type", "") else body
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode())


def _post(url, body):
    req = urllib.request.Request(url, data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode())


def test_index_and_state(server):
    base, app = server
    status, html = _get(base + "/")
    assert status == 200 and "<title>Trading Agent</title>" in html
    status, st = _get(base + "/api/state")
    assert status == 200
    assert st["settings"]["watch_investor"] == "Nancy Pelosi"
    assert len(st["deals"]) == 3 and all(d["status"] == "new" for d in st["deals"])
    assert st["account"]["cash"] == 80_000 and st["positions"] == []
    assert st["connections"]["claude"] is True and st["settings"]["mode"] == "recommend"
    assert st["settings"]["demo"] is True
    status, _ = _get(base + "/api/nope")
    assert status == 404


def test_paper_order_and_dismiss(server):
    base, app = server
    status, j = _post(base + "/api/order", {"symbol": "NVDA", "side": "buy", "notional": 1800})
    assert status == 200 and j["order"]["qty"] == 10
    _, st = _get(base + "/api/state")
    assert st["positions"][0]["symbol"] == "NVDA" and st["account"]["cash"] == 78_200
    status, j = _post(base + "/api/order", {"symbol": "NVDA", "side": "sell", "notional": 1e9})
    assert status == 400 and "only hold" in j["error"]
    status, j = _post(base + "/api/dismiss", {"index": 0})
    assert status == 200 and j["ok"] is False  # no recommendations yet


def test_checks_run_only_in_the_watch_service_not_from_the_dashboard(server):
    """Run check now and its Force / Dry run menu are gone: the server's watch service runs the check (and
    `python -m trading_agent check` on the server), so the dashboard can never start a second one beside it."""
    from pathlib import Path
    base, app = server
    status, _ = _post(base + "/api/check", {"dry_run": True})
    assert status == 404 and not hasattr(app, "start_check")
    html = (Path(__file__).parent.parent / "trading_agent" / "ui" / "index.html").read_text()
    for gone in ("btn-check", "check-split", "check-menu", "data-check=", "/api/check", "Run check now"):
        assert gone not in html, gone


def test_settings_persist_to_env(server):
    base, app = server
    status, j = _post(base + "/api/settings", {"watch_investor": "Dan Crenshaw", "auto_trade": True,
                                               "notify_email_to": "me@example.com"})
    assert status == 200 and j["applied"]["WATCH_INVESTOR"] == "Dan Crenshaw"
    env = (app.settings.state_dir / ".env").read_text()
    assert "WATCH_INVESTOR=Dan Crenshaw" in env and "AUTO_TRADE=true" in env
    assert "NOTIFY_EMAIL_TO=me@example.com" in env
    _, st = _get(base + "/api/state")
    assert st["settings"]["mode"] == "paper" and st["settings"]["watch_investor"] == "Dan Crenshaw"


def test_reset_clears_paper_account(server):
    base, app = server
    _post(base + "/api/order", {"symbol": "AAPL", "side": "buy", "notional": 2500})
    status, j = _post(base + "/api/reset", {})
    assert status == 200 and "pb.json" in j["removed"]
    _, st = _get(base + "/api/state")
    assert st["positions"] == [] and st["account"]["cash"] == 80_000


def test_lookup_and_regime_endpoints(server, monkeypatch):
    base, app = server
    from trading_agent import regime as rg

    class Src:
        def history(self, sym, range_):
            n = 260
            return [{"date": f"d{i}", "close": 100 + i * 0.1, "adj_close": 100 + i * 0.1, "volume": 10}
                    for i in range(n)]
    app.context = rg.GlobalContext(Src(), ttl=1000)
    app.momentum = __import__("trading_agent.momentum", fromlist=["MomentumScreen"]).MomentumScreen(Src())

    class Data:
        def announcements(self, symbol, limit=8):
            return [{"id": "1", "symbol": symbol, "company": "X", "at": "2026-10-09 09:00:00",
                     "category": "Results", "text": "Q2 results", "file": ""}]
    app._data = Data()
    status, st = _get(base + "/api/state")
    assert status == 200 and st["regime"]["regime"] in ("risk_on", "neutral", "risk_off")
    status, r = _get(base + "/api/regime")
    assert status == 200 and "summary" in r
    status, lk = _get(base + "/api/lookup?ticker=senco")
    assert status == 200 and lk["ticker"] == "SENCO" and lk["momentum"]["verdict"] == "strong"
    assert lk["announcements"][0]["text"] == "Q2 results"
    status, _ = _get(base + "/api/lookup")
    assert status == 400


def test_backtest_job_and_no_watch_from_the_dashboard(server):
    base, app = server
    status, job = _post(base + "/api/backtest", {"investor": "Nancy Pelosi", "days": 365, "horizons": "5,20", "cost_bps": 50})
    assert status == 202 and job["kind"] == "backtest"
    for _ in range(100):
        _, st = _get(base + "/api/state")
        if not st["busy"]:
            break
        time.sleep(0.05)
    assert st["jobs"][-1]["ok"] is True, st["jobs"][-1]
    assert st["backtest"]["summary"]["deals"] == 3 and st["backtest"]["summary"]["priced"] == 3
    # the watch runs only as the server's watch service: the dashboard can neither start it nor report one
    status, _ = _post(base + "/api/watch", {"on": True, "every": 30})
    assert status == 404 and "watch" not in st and not hasattr(app, "watcher")


def test_calculators_orders_close_and_groww_test(server):
    base, app = server
    status, c = _get(base + "/api/costs?amount=10000")
    assert status == 200 and c["model"] == "india_delivery" and 69 < c["charges_bps"] < 70
    assert c["buy"]["stamp_duty"] > 0 and c["sell"]["dp_charge"] == 20
    status, _ = _get(base + "/api/costs?amount=0")
    assert status == 400
    status, sz = _get(base + "/api/size?ticker=nvda&risk_pct=1&max_pct=10")
    assert status == 200 and sz["ticker"] == "NVDA" and sz["qty"] > 0 and sz["notional"] <= 8000.01
    status, _ = _get(base + "/api/size")
    assert status == 400
    # trade ticket by quantity, then close the position
    status, j = _post(base + "/api/order", {"symbol": "nvda", "side": "buy", "qty": 5})
    assert status == 200 and j["order"]["qty"] == 5
    status, j = _post(base + "/api/order", {"symbol": "NVDA", "side": "buy"})
    assert status == 400 and "amount or a quantity" in j["error"]
    status, j = _post(base + "/api/order", {"symbol": "NVDA", "side": "short", "qty": 1})
    assert status == 400
    _, st = _get(base + "/api/state")
    assert st["orders"][0]["symbol"] == "NVDA" and st["positions"][0]["qty"] == 5
    status, j = _post(base + "/api/close", {"symbol": "nvda"})
    assert status == 200 and j["order"]["side"] == "sell" and j["order"]["qty"] == 5
    status, j = _post(base + "/api/close", {"symbol": "NVDA"})
    assert status == 400 and "no open position" in j["error"]
    status, orders = _get(base + "/api/orders")
    assert status == 200 and len(orders) == 2 and orders[0]["side"] == "sell"
    status, g = _post(base + "/api/groww-test", {})
    assert status == 200 and g["ok"] is False and "credentials" in g["message"]
    assert "token" not in json.dumps(g).lower().replace("access_token", "")


def test_settings_market_switch_and_cash(server):
    base, app = server
    status, j = _post(base + "/api/settings", {"market": "us", "paper_starting_cash": "250000"})
    assert status == 400 and j["needs_word"] == "OFF"   # market us switches the Indian filters off (stage 9): needs OFF
    status, j = _post(base + "/api/settings", {"market": "us", "paper_starting_cash": "250000", "confirm_off": "OFF"})
    assert status == 200 and j["applied"] == {"MARKET": "us", "PAPER_STARTING_CASH": "250000"}
    _, st = _get(base + "/api/state")
    assert st["settings"]["market"] == "us" and st["settings"]["paper_starting_cash"] == 250000
    assert st["settings"]["watch_source"] == "congress" and st["settings"]["data_source"] == "quiver"
    env = (app.settings.state_dir / ".env").read_text()
    assert "MARKET=us" in env and "PAPER_STARTING_CASH=250000" in env
    status, j = _post(base + "/api/settings", {"market": "mars"})
    assert status == 400
    status, j = _post(base + "/api/settings", {"paper_starting_cash": "-5"})
    assert status == 400


def test_regime_refresh(server):
    base, app = server
    status, r = _get(base + "/api/regime?refresh=1")
    assert status == 200  # "not configured" in the fixture, but the route works


def test_reset_keeps_cost_model(server, tmp_path):
    base, app = server
    from trading_agent.costs import IndianDeliveryCosts
    app._broker.cost_model = IndianDeliveryCosts()
    _post(base + "/api/reset", {})
    assert app._broker.cost_model is not None


def test_equity_history_scorecard_and_factor_endpoints(server):
    base, app = server
    _post(base + "/api/order", {"symbol": "NVDA", "side": "buy", "qty": 2})
    _, st = _get(base + "/api/state")
    assert len(st["equity_history"]) == 1 and st["equity_history"][0]["positions"] == 1
    assert st["equity_stats"]["points"] == 1 and st["equity_stats"]["max_drawdown"] == 0
    status, sc = _get(base + "/api/scorecard")
    assert status == 200 and sc["summary"]["recommendations"] == 0
    status, fb = _get(base + "/api/factor-backtest")
    assert status == 200 and fb == {}
    app.settings.market = "us"
    status, job = _post(base + "/api/factor-backtest", {"universe": "NIFTY50", "top": 10, "years": 2})
    assert status == 202 and job["ok"] is False and "India" in job["message"]


def test_check_records_equity(settings, sample_rows):
    from trading_agent.broker import LocalPaperBroker
    from trading_agent.notify import Notifier
    from trading_agent.quiver import _norm_congress, filter_by_investor
    from trading_agent.runner import check
    from trading_agent.state import State
    trades = filter_by_investor([_norm_congress(r) for r in sample_rows], "Nancy Pelosi")
    broker = LocalPaperBroker(settings.state_dir / "pb.json", starting_cash=1000)
    check(settings, trades=trades, broker=broker, notifier=Notifier(), dry_run=True)
    check(settings, trades=[], broker=broker, notifier=Notifier())  # nothing new: still records
    hist = State(settings.state_dir / "state.json").data.get("practice_equity", [])
    assert len(hist) == 1 and hist[0]["equity"] == 1000


def test_signal_lab_endpoints(server):
    base, app = server
    status, r = _get(base + "/api/signal-lab")
    assert status == 200 and r == {}
    status, j = _post(base + "/api/signal-lab", {"universe": "NIFTY50", "horizons": "0,20"})
    assert status == 400 and "horizons" in j["error"]
    app.settings.market = "us"
    status, job = _post(base + "/api/signal-lab", {"universe": "NIFTY50", "years": 3})
    assert status == 202 and job["kind"] == "signal_lab" and job["ok"] is False and "India" in job["message"]
    _, st = _get(base + "/api/state")
    assert st["signal_lab"] is None


def test_live_orders_gtt_status_and_gtt_toggle(server):
    from trading_agent.state import State
    base, app = server
    app.broker.set_price("NVDA", 180.0)
    app.broker.submit_order("NVDA", "buy", qty=2)
    st = State(app.settings.state_dir / "state.json")
    st.data["live_orders"] = [
        {"groww_order_id": "GMK1", "symbol": "RELIANCE", "side": "buy", "qty": 3, "limit_price": 2876.3,
         "status": "open", "order_status": "OPEN", "filled_quantity": 0, "placed_at": "2099-01-01T10:00:00+05:30"},
        {"groww_order_id": "GMK2", "symbol": "TCS", "side": "sell", "qty": 1, "status": "failed",
         "order_status": "REJECTED", "remark": "price band", "placed_at": "2000-01-01T10:00:00+05:30"}]
    st.data["gtt_stops"] = {"NVDA": {"smart_order_id": "gtt_1", "trigger": 153.0, "limit": 152.25, "qty": 2,
                                     "status": "ACTIVE"}}
    st.save(fresh_keys=())   # a fixture writing GTT records directly (normally only a locked GTT sync does)
    _, s = _get(base + "/api/state")
    assert [o.get("groww_order_id") for o in s["orders"]] == ["GMK1", None, "GMK2"]  # newest first
    assert s["orders"][0]["live"] and s["orders"][0]["status"] == "open"
    assert s["orders"][2]["order_status"] == "REJECTED"
    assert s["positions"][0]["gtt"]["status"] == "ACTIVE" and s["positions"][0]["gtt"]["trigger"] == 153.0
    assert s["positions"][0]["sellable_qty"] == 2
    assert s["settings"]["groww_gtt_stops"] is False and s["connections"]["groww_gtt_active"] is False
    status, j = _post(base + "/api/settings", {"groww_gtt_stops": True})
    assert status == 200 and j["applied"]["GROWW_GTT_STOPS"] == "true"
    assert "GROWW_GTT_STOPS=true" in (app.settings.state_dir / ".env").read_text()
    _, s = _get(base + "/api/state")
    # saved, but still inactive: live orders are off and can't be turned on from here
    assert s["settings"]["groww_gtt_stops"] is True and s["connections"]["groww_gtt_active"] is False
    status, j = _post(base + "/api/settings", {"groww_live_orders": True})
    assert status == 200 and j["applied"] == {} and app.settings.groww_live_orders is False


def test_serves_inter_fonts_only_from_the_whitelist(server):
    base, app = server
    with urllib.request.urlopen(base + "/fonts/inter-latin.woff2", timeout=30) as r:
        assert r.status == 200 and r.headers["Content-Type"] == "font/woff2" and r.read(4) == b"wOF2"
    for bad in ("/fonts/../ui.py", "/fonts/inter-latin.woff2x", "/fonts/LICENSE.txt"):
        status, _ = _get(base + bad)
        assert status == 404
    _, html = _get(base + "/")
    assert "fonts.googleapis.com" not in html and "/fonts/inter-latin.woff2" in html


def test_page_is_served_as_utf8(server):
    base, app = server
    with urllib.request.urlopen(base + "/", timeout=30) as r:
        html = r.read().decode("utf-8")
    assert "Â" not in html and "â‚¹" not in html and "·" in html


def test_forward_test_appears_in_the_dashboard(server):
    from datetime import datetime
    from trading_agent.forward import IST, ForwardTest
    base, app = server
    _, st = _get(base + "/api/state")
    assert st["forward"] is None
    prices = {"MID150BEES": 200.0, "A": 100.0, "B": 50.0}
    ft = ForwardTest(app.settings.state_dir, top=2, capital=100_000, price_fn=lambda s: prices[s],
                     now=lambda: datetime(2026, 10, 9, 16, 0, tzinfo=IST))
    ft.run(lambda: {"top": [{"symbol": "A"}, {"symbol": "B"}], "eligible": 9})
    prices.clear()  # the dashboard must not need live prices
    _, st = _get(base + "/api/state")
    f = st["forward"]
    assert f["universe"] == "NIFTYMIDCAP150" and f["benchmark"] == "MID150BEES" and f["days"] == 1
    assert {h["symbol"] for h in f["holdings"]} == {"A", "B"} and f["last_rebalance"] == "2026-10"


def test_my_groww_portfolio_shows_buy_current_and_pl(server, monkeypatch):
    from trading_agent import groww
    from .conftest import FakeSession
    base, app = server
    _, m = _get(base + "/api/my-portfolio")
    assert m == {"linked": False}
    routes = {
        ("GET", "/holdings/user"): {"status": "SUCCESS", "payload": {"holdings": [
            {"trading_symbol": "TCS", "quantity": 20, "average_price": 3000.0, "demat_free_quantity": 20, "t1_quantity": 0},
            {"trading_symbol": "INFY", "quantity": 10, "average_price": 1600.0, "demat_free_quantity": 6, "t1_quantity": 0,
             "pledge_quantity": 4},
            {"trading_symbol": "NSE", "quantity": 8, "average_price": 1000.0, "demat_free_quantity": 8, "t1_quantity": 0}]}},
        ("GET", "/live-data/ltp"): {"status": "SUCCESS", "payload": {"NSE_TCS": 3300.0, "NSE_INFY": 1400.0}},
        ("GET", "EQUITY_L.csv"): "SYMBOL,NAME OF COMPANY\nTCS,Tata Consultancy Services Limited\nINFY,Infosys Limited\n",
        ("GET", "instrument.csv"): "exchange,trading_symbol,name,segment\nBSE,NSE,NSE,CASH\n",
    }
    sess = FakeSession(routes)
    monkeypatch.setattr(groww.requests, "Session", lambda: sess)

    class NoPrice:
        def __call__(self, sym):
            raise LookupError("unlisted")

    app.prices = NoPrice()
    app.settings.groww_access_token = "tok"
    _, m = _get(base + "/api/my-portfolio?refresh=1")
    assert m["linked"] and [h["symbol"] for h in m["holdings"]] == ["TCS", "INFY", "NSE"]
    tcs, infy, nse = m["holdings"]
    assert tcs["avg_price"] == 3000 and tcs["price"] == 3300 and tcs["pl"] == 6000 and abs(tcs["pl_pct"] - 0.10) < 1e-9
    assert infy["pl"] == -2000 and abs(infy["pl_pct"] + 0.125) < 1e-9 and infy["sellable_qty"] == 6
    assert nse["price"] is None and nse["value"] is None and m["unpriced"] == ["NSE"]
    assert tcs["name"] == "Tata Consultancy Services Limited" and tcs["exchange"] == "NSE"
    assert nse["name"] == "National Stock Exchange of India Limited" and nse["exchange"] == "BSE"
    assert m["invested"] == 60000 + 16000 + 8000 and m["value"] == 66000 + 14000 and m["pl"] == 4000
    assert abs(m["pl_pct"] - 4000 / 76000) < 1e-9
    assert sess.writes() == []  # read-only
    n = len(sess.calls)
    _get(base + "/api/my-portfolio")
    assert len(sess.calls) == n  # cached for a minute
    _, html = _get(base + "/")
    assert 'id="mp-rows"' in html and "My Groww portfolio" in html


def test_refused_job_is_not_recorded_and_names_the_running_one(server, monkeypatch):
    import threading as th
    from trading_agent import screen as screen_mod
    base, app = server
    release = th.Event()

    def slow_screen(members, prices, **kw):
        release.wait(5)
        return {"universe_size": 1, "scored": 1, "eligible": 1, "errors": 0, "top": [], "all": [], "fundamentals": None}

    monkeypatch.setattr(screen_mod, "load_universe", lambda u: [{"symbol": "A", "name": "A", "industry": ""}])
    monkeypatch.setattr(screen_mod, "run_screen", slow_screen)
    status, j = _post(base + "/api/screen", {"universe": "NIFTY50", "top": 5})
    assert status == 202 and j["ok"] is None
    _, st = _get(base + "/api/state")
    assert st["busy"] and st["running"]["label"] == "The factor screen"
    status, refused = _post(base + "/api/screen", {"universe": "NIFTY50", "top": 5})   # the same tool twice; a different research tool would run alongside
    assert refused["ok"] is False and refused["message"].startswith("The factor screen is still running")
    release.set()
    for _ in range(50):
        _, st = _get(base + "/api/state")
        if not st["busy"]:
            break
        time.sleep(0.05)
    assert not st["busy"] and st["running"] is None
    assert st["jobs"][-1]["kind"] == "screen" and st["jobs"][-1]["ok"] is True  # the refusal left no trace
    assert all("still running" not in (x["message"] or "") for x in st["jobs"])


def test_search_endpoint_is_offline_in_demo(server):
    base, app = server
    status, hits = _get(base + "/api/search?q=tata")
    assert status == 200 and hits == []
    _, lk = _get(base + "/api/lookup?ticker=senco")
    assert lk["ticker"] == "SENCO" and lk["matched_from"] is None


def test_server_ignores_browser_closing_connection_early(capsys):
    from trading_agent.ui import _Server

    srv = _Server.__new__(_Server)  # no socket needed to test the error hook
    try:
        raise ConnectionAbortedError(10053, "aborted by the host")
    except ConnectionAbortedError:
        srv.handle_error(None, ("127.0.0.1", 1))
    assert "Traceback" not in capsys.readouterr().err
    try:
        raise ValueError("real bug")
    except ValueError:
        srv.handle_error(None, ("127.0.0.1", 1))
    assert "real bug" in capsys.readouterr().err


def test_equity_curve_ignores_points_from_before_the_paper_account(tmp_path):
    from trading_agent.broker import LocalPaperBroker
    from trading_agent.state import State

    st = State(tmp_path / "state.json")
    st.data["equity_history"] = [{"at": "2026-10-09T16:21:03+00:00", "equity": 179426.0, "cash": 0.0, "positions": 16}]
    b = LocalPaperBroker(tmp_path / "pb.json", starting_cash=100_000, price_fn=lambda s: 100.0)
    assert b.created_at > "2026-10-09T16:21:03+00:00"
    assert st.equity_history(b.created_at) == [] and st.equity_stats(b.created_at) is None
    st.record_equity(100_000, 100_000, 0, since=b.created_at)
    assert [p["equity"] for p in st.data["equity_history"]] == [100_000]


def test_old_paper_file_dates_itself_from_its_first_order(tmp_path):
    import json
    from trading_agent.broker import LocalPaperBroker

    path = tmp_path / "pb.json"
    path.write_text(json.dumps({"cash": 1.0, "starting_cash": 1.0, "positions": {}, "prices": {},
                                "orders": [{"filled_at": "2026-10-09T17:54:09+00:00"}]}))
    assert LocalPaperBroker(path).created_at == "2026-10-09T17:54:09+00:00"


def test_static_files_and_tabs_are_served(settings):
    import threading
    import urllib.request
    from trading_agent.ui import App, make_server

    srv = make_server(App(settings, dotenv=None), port=0)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_address[1]}"
    try:
        css = urllib.request.urlopen(base + "/static/nocturne.css").read().decode()
        js = urllib.request.urlopen(base + "/static/common.js").read().decode()
        page = urllib.request.urlopen(base + "/").read().decode()
        assert ".tabs" in css and "window.TA" in js and "attachSuggest" in js
        assert '/static/nocturne.css' in page and '/static/common.js' in page and 'href="/replay"' in page
        assert "<style>" not in page  # the CSS lives in one shared file now
    finally:
        srv.shutdown()


class _FakeGroww:
    """Stands in for the Groww client: reads work, any write is recorded so a test can assert there were none."""
    name = "groww"

    def __init__(self):
        self.writes = []

    def latest_price(self, symbol):
        return 100.0

    def account(self):
        raise AssertionError("the live broker's account is not read by the Demo page")

    def positions(self):
        return []

    def submit_order(self, *a, **k):
        self.writes.append((a, k))
        raise AssertionError("Groww write on the Demo page")

    def orders(self):
        return []


class _FakeData:
    def __init__(self, trades):
        self.trades = trades

    def trades_for_investor(self, investor, source, **kw):
        return self.trades


@pytest.fixture
def two_pages(settings, sample_rows, monkeypatch):
    """A Live app (Groww live orders ON, fake Groww) plus an existing practice account on disk, served over HTTP."""
    import trading_agent.runner as runner
    fake = _FakeGroww()
    monkeypatch.setattr(runner, "make_groww", lambda s, price_fn=None: fake)
    monkeypatch.setattr(App, "holidays", property(lambda self: None))

    def no_notifier(*a, **k):
        raise AssertionError("a notifier was built")
    monkeypatch.setattr("trading_agent.ui.make_notifier", no_notifier)
    settings.market, settings.broker, settings.groww_access_token = "in", "groww", "tok"
    settings.groww_live_orders = True
    settings.notify_webhook_url, settings.resend_api_key = "https://example.invalid/hook", "re_test"
    settings.watch_investor, settings.watch_source = "Nancy Pelosi", "congress"
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    pb = LocalPaperBroker(settings.state_dir / "paper_broker.json", starting_cash=100_000, price_fn=lambda s: 100.0,
                          currency="INR", whole_shares=True)
    pb.submit_order("LAURUSLABS", "buy", qty=10)
    (settings.state_dir / "state.json").write_text(json.dumps(
        {"seen": [], "recommendations": [{"ticker": "SENCO", "action": "buy", "headline": "h", "rationale": "r",
                                          "confidence": "high", "suggested_notional_usd": 5000,
                                          "at": "2026-01-01T00:00:00+00:00"}],
         "runs": [], "equity_history": []}))
    trades = filter_by_investor([_norm_congress(r) for r in sample_rows], "Nancy Pelosi")
    app = App(settings, broker=fake, data=_FakeData(trades), dotenv=None)
    srv = make_server(app, "127.0.0.1", 0)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_address[1]}", app, fake, settings
    srv.shutdown()
    srv.server_close()


def test_live_snapshot_is_the_live_page_and_the_page_switches_on_mode(two_pages):
    base, app, fake, settings = two_pages
    _, live = _get(base + "/api/state")
    assert live["page"] == "live"
    html = (Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    assert 'id="pp-card" hidden' in html and 'MODE === "demo"' in html
    assert "practice money on real market data" in html and "Reset practice account" in html
    _, page = _get(base + "/")
    assert 'data-mode="demo"' not in page
    _, dpage = _get(base + "/demo")
    assert 'data-api="/demo"' in dpage and 'data-mode="demo"' in dpage and 'data-sample="1"' not in dpage


def test_demo_uses_the_practice_account_and_shares_recommendations(two_pages):
    base, app, fake, settings = two_pages
    _, live = _get(base + "/api/state")
    _, demo = _get(base + "/demo/api/state")
    assert demo["page"] == "demo"
    assert [p["symbol"] for p in demo["positions"]] == ["LAURUSLABS"]
    assert demo["account"]["cash"] == 100_000 - 10 * 100 - demo["performance"]["fees_paid"]
    assert [r["ticker"] for r in demo["recommendations"]] == [r["ticker"] for r in live["recommendations"]] == ["SENCO"]
    assert len(demo["deals"]) == len(live["deals"]) > 0
    assert demo["connections"]["groww_live_orders"] is False and demo["settings"]["demo"] is False
    assert "notify_webhook_url" not in demo["settings"] and demo["settings"]["notify_webhook_set"] is False and demo["settings"]["notify_email_to"] == ""
    assert app.demo.dotenv is None and app.demo.settings.state_dir == settings.state_dir


def test_state_carries_open_totals_for_the_practice_account_only(two_pages):
    base, app, fake, settings = two_pages
    _, demo = _get(base + "/demo/api/state")
    assert demo["open_totals"] == {"positions": 1, "priced": 1, "unpriced": 0, "invested": 1000.0, "value": 1000.0,
                                   "open_pnl": 0.0, "open_pnl_pct": 0.0}
    # the totals are of the very positions in the same answer
    assert demo["open_totals"]["value"] == sum(p["market_value"] for p in demo["positions"])
    _, live = _get(base + "/api/state")   # not a practice account: no totals are made for it
    assert "open_totals" in live and live["open_totals"] is None


def test_state_prices_nothing_more_for_open_totals(two_pages, monkeypatch):
    """The totals come from the positions the state already read: a state read fetches the same prices with them as without."""
    base, app, fake, settings = two_pages
    calls = []
    real = LocalPaperBroker._latest_prices

    def counted(self, symbols):
        calls.extend(symbols)
        return real(self, symbols)
    monkeypatch.setattr(LocalPaperBroker, "_latest_prices", counted)
    _get(base + "/demo/api/state")
    with_totals = len(calls)
    del calls[:]
    monkeypatch.setattr(LocalPaperBroker, "open_totals", lambda self, positions=None: None)
    _get(base + "/demo/api/state")
    assert with_totals == len(calls) > 0


def test_demo_order_fills_on_practice_even_with_live_orders_on(two_pages):
    base, app, fake, settings = two_pages
    status, j = _post(base + "/demo/api/order", {"symbol": "SENCO", "side": "buy", "qty": 3})
    assert status == 200 and j["order"]["qty"] == 3
    assert fake.writes == []
    saved = json.loads((settings.state_dir / "paper_broker.json").read_text())
    assert saved["positions"]["SENCO"]["qty"] == 3
    status, j = _post(base + "/demo/api/close", {"symbol": "SENCO"})
    assert status == 200 and fake.writes == []
    # the Live page no longer takes practice orders
    status, j = _post(base + "/api/order", {"symbol": "SENCO", "side": "buy", "qty": 1})
    assert status == 403


def _live_broker_raises(monkeypatch):
    """The Live page's broker (the real Groww one) must not be read; the Demo page's broker is read as before."""
    real = App.broker

    def guarded(self):
        if self._parent is None and self.demo_trades is None:
            raise AssertionError("the Live page touched the broker")
        return real.fget(self)
    monkeypatch.setattr(App, "broker", property(guarded))


def test_close_on_the_live_page_is_refused_before_the_broker_is_touched(two_pages, monkeypatch):
    base, app, fake, settings = two_pages
    _live_broker_raises(monkeypatch)
    for symbol in ("ITC", "LAURUSLABS"):  # not held on Live; and a symbol the practice account holds
        status, j = _post(base + "/api/close", {"symbol": symbol})
        assert status == 403, symbol
        assert j["error"] == "practice orders are placed on the Demo page"
    assert fake.writes == []
    saved = json.loads((settings.state_dir / "paper_broker.json").read_text())
    assert saved["positions"]["LAURUSLABS"]["qty"] == 10  # nothing was sold


def test_close_on_the_demo_page_still_sells_the_practice_position(two_pages):
    base, app, fake, settings = two_pages
    status, j = _post(base + "/demo/api/close", {"symbol": "laurusLabs"})
    assert status == 200 and j["order"]["side"] == "sell" and j["order"]["qty"] == 10
    assert fake.writes == []
    status, j = _post(base + "/demo/api/close", {"symbol": "ITC"})
    assert status == 400 and j["error"] == "no open position in ITC"


def test_paper_order_refusals_are_unchanged(two_pages, monkeypatch):
    base, app, fake, settings = two_pages
    status, j = _post(base + "/api/order", {"symbol": "SENCO", "side": "buy", "qty": 1})
    assert status == 403 and j["error"] == "practice orders are placed on the Demo page"
    # a Demo page whose broker is not the paper simulator still gets the second message
    real = App.broker

    def not_paper(self):
        return fake if self._parent is not None else real.fget(self)
    monkeypatch.setattr(App, "broker", property(not_paper))
    status, j = _post(base + "/demo/api/order", {"symbol": "SENCO", "side": "buy", "qty": 1})
    assert status == 403 and j["error"] == "orders from the dashboard are allowed only on the paper simulator"
    assert fake.writes == []


def test_demo_reset_touches_only_the_practice_account(two_pages):
    base, app, fake, settings = two_pages
    state_before = (settings.state_dir / "state.json").read_bytes()
    status, j = _post(base + "/demo/api/reset", {})
    assert status == 200 and j["removed"] == ["paper_broker.json"]
    assert (settings.state_dir / "state.json").read_bytes() == state_before
    assert not (settings.state_dir / "paper_broker.json").exists()
    _, demo = _get(base + "/demo/api/state")
    assert demo["positions"] == [] and demo["account"]["cash"] == settings.paper_starting_cash
    status, _ = _post(base + "/demo/api/order", {"symbol": "SENCO", "side": "buy", "qty": 1})
    assert status == 200 and (settings.state_dir / "paper_broker.json").exists()


def test_live_reset_forgets_deals_but_never_the_practice_account(two_pages):
    base, app, fake, settings = two_pages
    status, j = _post(base + "/api/reset", {})
    assert status == 200 and j["removed"] == ["recommendations"]
    assert (settings.state_dir / "paper_broker.json").exists()


def test_live_reset_keeps_the_stop_loss_records_and_the_real_order_history(two_pages):
    """"Forget seen deals" forgets the seen deals, the recommendations, the runs and the Live curve, and nothing that
    records real money: the GTT stop-loss records, the real order history and the rest of state.json stay as they were."""
    base, app, fake, settings = two_pages
    path = settings.state_dir / "state.json"
    kept = {
        "gtt_stops": {"SENCO": {"gtt_id": "G1", "qty": 5, "trigger": 310.0, "status": "active"}},
        "gtt_history": [{"at": "2026-12-01T04:00:00+00:00", "symbol": "SENCO", "event": "placed", "gtt_id": "G1"}],
        "gtt_suspended": {"LAURUSLABS": {"since": "2026-12-02", "reason": "corporate action"}},
        "gtt_corp_done": {"LAURUSLABS": ["2026-12-02"]},
        "live_orders": [{"at": "2026-12-01T03:50:00+00:00", "symbol": "SENCO", "side": "buy", "qty": 5, "order_id": "O1"}],
        "stop_alerts": {"SENCO": "2026-12-03"}, "stop_told": {"SENCO": "2026-12-03"},
        "seen_news": {"n1": "2026-12-03"}, "seen_announcements": {"a1": "2026-12-03"},
        "groww_checks": [{"at": "2026-12-01T03:00:00+00:00", "ok": True}],
        "practice_equity": [{"at": "2026-12-01T00:00:00+00:00", "equity": 100000.0, "cash": 99000.0, "positions": 1}],
        "practice_stop_fills": [{"symbol": "LAURUSLABS", "qty": 1}],
    }
    forgotten = {
        "seen": {"k1": {"at": "2026-12-01T00:00:00+00:00", "summary": "s"}},
        "recommendations": [{"ticker": "SENCO", "action": "buy", "at": "2026-12-01T00:00:00+00:00"}],
        "runs": [{"at": "2026-12-01T00:00:00+00:00", "new": 1}],
        "equity_history": [{"at": "2026-12-01T00:00:00+00:00", "equity": 5.0, "cash": 5.0, "positions": 0}],
    }
    path.write_text(json.dumps({**kept, **forgotten}))
    assert app.reset() == ["seen deals", "recommendations", "past runs", "Live account curve"]   # what was forgotten, by name
    after = json.loads(path.read_text())
    for k, v in kept.items():
        assert after.get(k) == v, k
    assert after["seen"] == {} and after["recommendations"] == [] and after["runs"] == []
    assert not after.get("equity_history")
    assert set(after) <= set(kept) | set(forgotten)
    assert (settings.state_dir / "paper_broker.json").exists() and fake.writes == []
    stamp = path.stat().st_mtime_ns
    assert app.reset() == [] and path.stat().st_mtime_ns == stamp   # a second press finds nothing to forget and writes nothing


def test_live_reset_waits_for_a_stop_loss_sync_and_forgets_nothing_if_it_is_still_running(two_pages, monkeypatch):
    from trading_agent.state import gtt_lock
    base, app, fake, settings = two_pages
    path = settings.state_dir / "state.json"
    before = path.read_bytes()
    monkeypatch.setattr("trading_agent.state.SAVE_LOCK_WAIT_S", 0.05)
    held, done = threading.Event(), threading.Event()

    def sync():
        with gtt_lock(settings.state_dir):
            held.set()
            done.wait(10)
    t = threading.Thread(target=sync, daemon=True)
    t.start()
    assert held.wait(5)
    try:
        status, j = _post(base + "/api/reset", {})
    finally:
        done.set()
        t.join(5)
    assert status == 409 and "nothing was forgotten" in j["error"] and path.read_bytes() == before
    assert _post(base + "/api/reset", {}) == (200, {"ok": True, "removed": ["recommendations"]})


def test_the_reset_command_keeps_the_stop_loss_records_and_the_real_order_history(tmp_path, monkeypatch, capsys):
    from trading_agent import cli
    sd = tmp_path / "state"
    sd.mkdir()
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("STATE_DIR", str(sd))
    kept = {"gtt_stops": {"SENCO": {"gtt_id": "G1", "qty": 5}}, "gtt_history": [{"symbol": "SENCO", "event": "placed"}],
            "gtt_suspended": {"X": {"since": "2026-12-02"}}, "gtt_corp_done": {"X": ["2026-12-02"]},
            "live_orders": [{"symbol": "SENCO", "side": "buy", "qty": 5, "order_id": "O1"}],
            "stop_alerts": {"SENCO": "2026-12-03"}, "seen_news": {"n1": "2026-12-03"}}
    gone = {"seen": {"k1": {"at": "a", "summary": "s"}}, "recommendations": [{"ticker": "SENCO"}], "runs": [{"new": 1}],
            "equity_history": [{"at": "a", "equity": 5.0}], "practice_equity": [{"at": "a", "equity": 9.0}],
            "practice_stop_fills": [{"symbol": "X", "qty": 1}]}
    (sd / "state.json").write_text(json.dumps({**kept, **gone}))
    (sd / "paper_broker.json").write_text("{}")
    assert cli.main(["reset"]) == 0
    out = capsys.readouterr().out
    assert "seen deals" in out and "paper_broker.json" in out and "Kept in state.json" in out
    after = json.loads((sd / "state.json").read_text())
    assert {k: after.get(k) for k in kept} == kept
    assert after["seen"] == {} and after["recommendations"] == [] and after["runs"] == []
    assert not any(after.get(k) for k in gone) and not (sd / "paper_broker.json").exists()
    assert cli.main(["reset"]) == 0 and "nothing to remove" in capsys.readouterr().out
    assert json.loads((sd / "state.json").read_text()) == after


def test_live_reset_with_no_state_file_writes_nothing(two_pages):
    base, app, fake, settings = two_pages
    path = settings.state_dir / "state.json"
    path.unlink()
    assert app.reset() == [] and not path.exists()


def test_demo_refuses_what_controls_the_real_agent(two_pages):
    base, app, fake, settings = two_pages
    before = dict(vars(settings))
    for path, body in (("/demo/api/settings", {"auto_trade": True}),
                       ("/demo/api/groww-test", {})):
        status, j = _post(base + path, body)
        assert status == 403 and "Live page" in j["error"], path
    assert vars(settings) == before and fake.writes == []


def test_live_and_demo_share_one_practice_writer_in_paper_mode(settings, monkeypatch):
    monkeypatch.setattr(App, "holidays", property(lambda self: None))
    settings.market = "in"
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    pb = LocalPaperBroker(settings.state_dir / "paper_broker.json", starting_cash=1000, price_fn=lambda s: 10.0,
                          currency="INR", whole_shares=True)
    app = App(settings, broker=pb, data=_FakeData([]), dotenv=None)
    assert app.practice_broker is pb and app.demo.broker is pb
    app.demo.reset()
    assert app.practice_broker is pb and pb.account().cash == settings.paper_starting_cash


def test_sample_mode_is_isolated_and_is_the_whole_dashboard(settings):
    from trading_agent.ui import sample_app
    settings.market = "in"
    settings.broker, settings.groww_access_token, settings.groww_live_orders = "groww", "tok", True
    settings.notify_webhook_url, settings.resend_api_key = "https://example.invalid/hook", "re_test"
    settings.watch_investor = "Ashish Kacholia"
    app = sample_app(settings, None)
    assert app.settings.state_dir == settings.state_dir / "demo-sample" and app.dotenv is None
    assert app.demo_trades and app.demo is app and app.practice_broker is app.broker
    assert app.settings.groww_access_token is None and not app.settings.use_groww
    assert not app.settings.groww_live_orders
    assert app.settings.notify_webhook_url is None and app.settings.resend_api_key is None
    assert app.snapshot()["page"] == "demo" and app.snapshot()["settings"]["demo"] is True
    srv = make_server(app, "127.0.0.1", 0)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        _, page = _get(f"http://127.0.0.1:{srv.server_address[1]}/")
        assert 'data-mode="demo"' in page and 'data-sample="1"' in page and "bundled sample data (offline)" in page
    finally:
        srv.shutdown()
        srv.server_close()
    app.update_settings({"notify_webhook_url": "https://example.invalid/h", "notify_email_to": "a@b.c"})
    assert app.settings.notify_webhook_url is None and app.settings.notify_email_to is None
    assert not (settings.state_dir / "paper_broker.json").exists() and not (settings.state_dir / "state.json").exists()


def test_index_script_parses():
    import re
    import shutil
    import subprocess
    import tempfile
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    html = (Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    scripts = re.findall(r"<script>(.*?)</script>", html, re.S)
    assert scripts
    with tempfile.TemporaryDirectory() as d:
        f = Path(d) / "page.js"
        f.write_text("\n".join(scripts), encoding="utf-8")
        r = subprocess.run([node, "--check", str(f)], capture_output=True, text=True)
        assert r.returncode == 0, r.stderr


def test_practice_card_sits_with_my_groww_portfolio_on_the_holdings_tab():
    html = (Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    mp, pp, deals = html.index('id="mp-card"'), html.index('id="pp-card" hidden'), html.index("<h2>Disclosed deals</h2>")
    assert html.index('id="ws-holdings"') < pp < mp < deals   # the practice account first (Demo shows it), then the Groww holdings
    assert "Copy into practice account" in html and "Reset to my Groww portfolio" in html and "window.confirm" not in html


def test_live_v2_workspaces_layout():
    """Live v2: four workspace tabs (Overview, Deals & orders, Research, Tools) or one page with a section list; the 60/40
    split beside the portfolio is gone and the stock opens in a full-view modal."""
    ui = Path(__file__).resolve().parents[1] / "trading_agent" / "ui"
    html = (ui / "index.html").read_text(encoding="utf-8")
    pos = [html.index(f'id="ws-{w}"') for w in ("overview", "holdings", "deals", "research", "paper", "tools")]
    assert pos == sorted(pos) and html.index('id="ws-tabs"') < pos[0]
    ov, holdings, deals, research, paper, tools = pos
    assert ov < html.index('data-anchor="recs"') < holdings   # the Overview: the value, what needs you, the recommendations
    # the Holdings tab: the practice account, the Groww holdings, profit by holding, the portfolio analysis
    assert holdings < html.index('id="pp-card"') < html.index('id="mp-card"') < html.index('id="mp-pl-card"') < html.index('id="an-card"') < deals
    assert deals < html.index('data-anchor="orders"') < html.index('data-anchor="runs"') < research
    assert research < html.index('data-anchor="track-record"') < html.index('data-anchor="backtest"') < paper
    assert paper < html.index('data-anchor="paper"') < html.index('data-anchor="forward"') < tools   # the forward test is a paper account
    assert tools < html.index('data-anchor="lookup"') < html.index('data-anchor="size"') < html.index('data-anchor="costs"') < html.index("<footer>")   # Look up a stock is a tool
    assert 'class="topsplit"' not in html and 'class="split-right"' not in html
    for w in ("overview", "holdings", "deals", "research", "tools"):
        assert f'data-ws-tab="{w}"' in html and f'role="tab" id="wst-{w}"' in html
    assert 'role="tablist"' in html and 'role="tabpanel"' in html
    css = (ui / "nocturne.css").read_text(encoding="utf-8")
    assert "main { max-width: 1600px;" in css and "Top of the dashboard" not in css
    assert ':root[data-layout="sections"] .ws-nav' in css and ':root[data-layout="sections"] .ws-tabbar { display: none; }' in css
    assert ':root[data-density="compact"] .dt .l2 { display: none; }' in css
    assert "overflow-x: auto" in css[css.index(".ws-tabs {"):][:200]


def test_tiles_and_recommendation_buttons_depend_on_mode():
    """The page, not the server, decides what each mode shows: run it under node with a stub DOM."""
    import shutil
    import subprocess
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    harness = Path(__file__).resolve().parent / "ui_mode_harness.js"
    for mode, want_buy, want_tile, no_tile in (("live", False, "Today", "Practice equity"),   # live: Today, Cash, Holdings (the value is the chart card's headline)
                                               ("demo", True, "Practice equity", "Today")):
        r = subprocess.run([node, str(harness), mode], capture_output=True, text=True)
        assert r.returncode == 0, r.stderr + r.stdout
        out = json.loads(r.stdout)
        assert out["paper_buy_button"] is want_buy, mode
        assert want_tile in out["tiles"] and no_tile not in out["tiles"], mode
        assert out["pp_card_hidden"] is (mode == "live"), mode
        assert ("Reset to practice cash only" in out["banner"]) is (mode == "demo"), mode
        assert out["copy_hidden"] is out["reset_groww_hidden"] is (mode == "live"), mode
        assert ("data-sell-open" in out["mp_rows_before"]) is (mode == "demo") and ("data-sell-open" in out["positions_html"]) is (mode == "demo"), mode
        if mode == "demo":   # the what-if panel opens, survives the page's refreshes, and closes
            for k in ("groww_panel", "groww_panel_after_refresh"):
                assert 'id="sp-qty"' in out[k] and "Held more than a year" in out[k] and "Copy your portfolio first" in out[k], k
                assert "This preview trades nothing" in out[k]
            assert 'id="sp-qty"' not in out["groww_closed"]
            assert "not tax advice" in out["preview_text"] and "Estimated tax" in out["preview_text"] and "A loss, so no tax" in out["preview_text"]
            for k in ("practice_panel", "practice_panel_after_refresh"):
                assert 'id="sp-qty"' in out[k] and "Sell in practice" in out[k], k
            assert json.loads(out["reopen_bodies"][0])["held_over_year"] is True    # a ticked box that reopens is sent again
            assert "Sell 10 LAURUSLABS in practice?" in out["confirm_text"]
            first = json.loads(out["preview_requests"][0])
            assert first["symbol"] == "LAURUSLABS" and first["source"] == "practice" and first["held_over_year"] is None   # untouched tick: nothing sent
        else:
            assert "sp-qty" not in out["groww_panel"] and "sell-panel" not in out["practice_panel"]
        assert out["set_live_hidden"] is (mode == "demo"), mode
        assert not out["settings_hidden"], mode   # Settings opens on both pages; Demo shows only its Appearance part
    # the offline sample dashboard is a Demo page that owns everything: banner says so, controls stay
    r = subprocess.run([node, str(harness), "demo", "sample"], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    out = json.loads(r.stdout)
    assert "bundled sample data (offline)" in out["banner"] and out["set_live_hidden"] is False and out["pp_card_hidden"] is False


def test_run_background_busy_check_is_atomic(settings):
    app = App(settings, dotenv=None)
    gate = threading.Event()
    jobs, start = [], threading.Barrier(8)

    def go():
        start.wait()
        jobs.append(app.run_background("x", lambda j: gate.wait(5) and "ok"))
    ts = [threading.Thread(target=go) for _ in range(8)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    gate.set()
    assert sum(1 for j in jobs if j in app.jobs) == 1


def test_job_starters_claim_the_slot_under_the_lock(settings):
    import threading
    from trading_agent.ui import App

    app = App(settings, dotenv=None)
    held = threading.Event()
    real = app._slot_lock

    class Spy:
        def __enter__(self):
            held.set()
            return real.__enter__()

        def __exit__(self, *a):
            return real.__exit__(*a)

    app._slot_lock = Spy()
    from trading_agent.ui import Job
    app._active["replay_step"] = Job(id=1, kind="replay_step")  # an exclusive job: refused straight away, but only after taking the lock
    for start in (lambda: app.start_backtest("x", 30, (5,), 50.0), lambda: app.start_screen("NIFTY50", 5),
                  lambda: app.start_factor_backtest("NIFTY50", 5, 1), lambda: app.start_signal_lab("NIFTY50", 1, [5])):
        held.clear()
        job = start()
        assert job.ok is False and held.is_set()


def test_factor_backtest_job_keeps_result_when_validation_fails(server, monkeypatch):
    base, app = server
    result = {"dates": ["2024-01-02", "2024-02-01"], "strategy": [100.0, 101.0], "stats": {
        "strategy": {"total_return": 0.01}, "benchmark": {"total_return": 0.0}}, "months": 1,
        "index_fund_symbol": None}
    monkeypatch.setattr("trading_agent.screen.load_universe", lambda u: [{"symbol": "AAA"}])
    monkeypatch.setattr("trading_agent.index_history.point_in_time", lambda *a, **k: None)
    monkeypatch.setattr("trading_agent.factor_backtest.run_factor_backtest", lambda *a, **k: dict(result))

    def boom(*a, **k):
        raise RuntimeError("validation exploded")
    monkeypatch.setattr("trading_agent.factor_backtest.validate_factor_backtest", boom)
    job = app.start_factor_backtest("NIFTY50", 10, 1)
    for _ in range(200):
        if job.finished_at:
            break
        time.sleep(0.02)
    assert job.ok is True
    assert app.last_factor_bt["validation"] is None and app.last_factor_bt["strategy"] == [100.0, 101.0]


def test_practice_and_real_equity_curves_are_separate(two_pages):
    base, app, fake, settings = two_pages
    sp = settings.state_dir / "state.json"
    st = json.loads(sp.read_text())
    st["equity_history"] = [{"at": "2026-01-01T00:00:00+00:00", "equity": 500000.0, "cash": 1.0, "positions": 3}]
    sp.write_text(json.dumps(st))
    _post(base + "/demo/api/reset", {})
    status, _ = _post(base + "/demo/api/order", {"symbol": "SENCO", "side": "buy", "qty": 2})
    assert status == 200
    saved = json.loads(sp.read_text())
    assert saved["equity_history"] == st["equity_history"]  # the real account's curve is intact
    assert len(saved["practice_equity"]) == 1
    _, demo = _get(base + "/demo/api/state")
    _, live = _get(base + "/api/state")
    assert [p["equity"] for p in demo["equity_history"]] == [saved["practice_equity"][0]["equity"]]
    assert [p["equity"] for p in live["equity_history"]] == [500000.0]  # Live's own points never show on Demo, nor Demo's on Live


def test_state_write_during_a_slow_account_read_survives(two_pages):
    base, app, fake, settings = two_pages
    from trading_agent.state import State
    entered, release = threading.Event(), threading.Event()
    pb = app.practice_broker
    real = pb.account

    def slow_account(*positions):
        entered.set()
        release.wait(5)
        return real(*positions)
    t = threading.Thread(target=lambda: app.demo.paper_order("SENCO", "buy", qty=1))
    pb.account = slow_account
    t.start()
    assert entered.wait(5)
    st = State(settings.state_dir / "state.json")
    st.data["seen"] = {"new-deal": {"at": "now", "summary": "s"}}
    st.save()
    release.set()
    t.join(5)
    pb.account = real
    after = json.loads((settings.state_dir / "state.json").read_text())
    assert "new-deal" in after["seen"] and len(after["practice_equity"]) == 1


def test_one_broker_build_and_one_writer_under_threads(settings, monkeypatch):
    import trading_agent.ui as ui
    settings.market = "in"
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    builds = []

    def slow_make_broker(s):
        builds.append(1)
        time.sleep(0.1)
        return LocalPaperBroker(s.state_dir / "paper_broker.json", starting_cash=1_000_000, price_fn=lambda x: 10.0,
                                currency="INR", whole_shares=True)
    monkeypatch.setattr(ui, "make_broker", slow_make_broker)
    app = App(settings, data=_FakeData([]), dotenv=None)
    got = []
    ts = [threading.Thread(target=lambda f=f: got.append(f())) for f in
          (lambda: app.broker, lambda: app.practice_broker, lambda: app.demo.broker, lambda: app.broker)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert len(builds) == 1 and all(b is got[0] for b in got)
    # concurrent orders (watch auto-exit vs Demo) never interleave: every fill is saved and counted once
    b = got[0]
    ots = [threading.Thread(target=lambda: b.submit_order("AAA", "buy", qty=1)) for _ in range(12)]
    [t.start() for t in ots]
    [t.join() for t in ots]
    saved = json.loads(b.path.read_text())
    assert saved["positions"]["AAA"]["qty"] == 12 and len(saved["orders"]) == 12


def test_orders_table_is_real_orders_on_live_and_practice_fills_on_demo(two_pages):
    base, app, fake, settings = two_pages
    sp = settings.state_dir / "state.json"
    st = json.loads(sp.read_text())
    st["live_orders"] = [{"groww_order_id": "GMK1", "symbol": "TCS", "side": "buy", "qty": 1, "status": "FILLED",
                          "placed_at": "2026-02-01T00:00:00+00:00", "average_fill_price": 10.0}]
    sp.write_text(json.dumps(st))
    _post(base + "/demo/api/order", {"symbol": "SENCO", "side": "buy", "qty": 1})
    _, live = _get(base + "/api/state")
    _, demo = _get(base + "/demo/api/state")
    assert [o.get("groww_order_id") for o in live["orders"]] == ["GMK1"]
    assert demo["orders"] and all(not o.get("live") and not o.get("groww_order_id") for o in demo["orders"])


def test_demo_child_is_rebuilt_only_when_settings_change(two_pages, monkeypatch):
    base, app, fake, settings = two_pages
    import dataclasses
    d1 = app.demo
    monkeypatch.setattr(dataclasses, "asdict", lambda *a, **k: (_ for _ in ()).throw(AssertionError("asdict")))
    assert app.demo is d1 and app.demo is d1
    app.update_settings({"watch_investor": "Someone Else"})
    d2 = app.demo
    assert d2 is not d1 and d2.settings.watch_investor == "Someone Else"


def test_live_tiles_show_a_reason_when_holdings_fail_and_a_placeholder_first():
    import shutil
    import subprocess
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    harness = Path(__file__).resolve().parent / "ui_mode_harness.js"
    r = subprocess.run([node, str(harness), "live", "mpfail"], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    out = json.loads(r.stdout)
    assert "Couldn't load" in out["tiles"] and "n/a" in out["tiles"] and "Loading" not in out["tiles"]
    html = (Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    assert "Loading your holdings" in html


def test_news_poll_decision_logic():
    import shutil
    import subprocess
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    js = """
const fs=require('fs'),vm=require('vm');
const ctx={document:{getElementById:()=>null,body:{dataset:{}}},console,Intl,Date,Math,JSON};ctx.window=ctx;
vm.createContext(ctx);vm.runInContext(fs.readFileSync(process.argv[1],'utf8'),ctx);
const T=ctx.TA, pend={items:[{sentiment:'positive'},{}],tagger:'pending'}, done={items:[{sentiment:'positive'}],tagger:'ollama'};
console.log(JSON.stringify([
 T.newsPollNext(pend,0,1000,true), T.newsPollNext({items:[{}],tagger:'ollama:qwen'},0,1000,true),
 T.newsPollNext(done,0,1000,true), T.newsPollNext({items:[{}],tagger:'none'},0,1000,true),
 T.newsPollNext(pend,0,1000,false), T.newsPollNext(pend,0,119999,true), T.newsPollNext(pend,0,120000,true),
 T.newsPollNext({items:[],tagger:'pending'},0,1,true), T.newsPollNext({demo:true,items:[{}],tagger:'none'},0,1,true), T.NEWS_POLL_MS]));
"""
    common = Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "common.js"
    r = subprocess.run([node, "-e", js, str(common)], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout) == ["poll", "poll", "stop", "stop", "stop", "poll", "stop", "stop", "stop", 5000]


def test_live_reset_keeps_the_practice_curve(two_pages):
    base, app, fake, settings = two_pages
    _post(base + "/demo/api/order", {"symbol": "SENCO", "side": "buy", "qty": 1})
    before = json.loads((settings.state_dir / "state.json").read_text())["practice_equity"]
    _post(base + "/api/reset", {})
    after = json.loads((settings.state_dir / "state.json").read_text())
    assert after["practice_equity"] == before and after.get("recommendations", []) == []


def test_lookup_note_includes_the_market_filter():
    import shutil
    import subprocess
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    js = """
const fs=require('fs'),vm=require('vm');
const ctx={document:{getElementById:()=>null,body:{dataset:{}}},console,Intl,Date,Math,JSON};ctx.window=ctx;
vm.createContext(ctx);vm.runInContext(fs.readFileSync(process.argv[1],'utf8'),ctx);
const L=ctx.TA.lookupTakeaway;
const strong={ticker:'MCX',momentum:{verdict:'strong',ret_6m:0.2,ret_12_1:0.3,above_200dma:true}};
const weak={ticker:'XYZ',momentum:{verdict:'weak',ret_6m:-0.2,ret_12_1:-0.3,above_200dma:false}};
const off={regime:'risk_off',markets:{nifty50:{above_200dma:false}}}, neutral={regime:'neutral',markets:{nifty50:{above_200dma:true}}};
const scr={top:[{symbol:'A'},{symbol:'B'},{symbol:'C<'},{symbol:'D'},{symbol:'E'},{symbol:'F'}]};
const offOnly={regime:'risk_off',markets:{nifty50:{above_200dma:true}}}, oldScr={...scr, at:'2026-01-02T10:00:00+00:00'};
console.log(JSON.stringify({
 off:L(strong,undefined,{regime:off,screen:scr}), offNoScreen:L(strong,undefined,{regime:off,screen:null}),
 neutral:L(strong,undefined,{regime:neutral,screen:scr}), replay:L(strong), weakNeutral:L(weak,undefined,{regime:neutral,screen:scr}),
 replayWeak:L(weak), offOnly:L(strong,undefined,{regime:offOnly,screen:scr}), oldScreen:L(weak,undefined,{regime:neutral,screen:oldScr})}));
"""
    common = Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "common.js"
    r = subprocess.run([node, "-e", js, str(common)], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    o = json.loads(r.stdout)
    hold = ("The market is risk-off and the Nifty is below its 200-day average, so the agent's rules hold off new buys "
            "until it recovers; if you buy anyway, keep the position small.")
    assert hold in o["off"] and "trend-wise it passes, but the market filter says wait." in o["off"]
    assert o["off"].index(hold) < o["off"].index("Bottom line") and "kind of stock the screen buys" not in o["off"]
    assert o["off"].endswith("Stocks passing the screen today: A, B, C&lt;, D, E.")
    assert o["offNoScreen"].endswith("Run Screen to see which stocks pass today.")
    assert "kind of stock the screen buys" in o["neutral"] and hold not in o["neutral"] and "Stocks passing" not in o["neutral"]
    assert o["replay"] == o["neutral"] and "Stocks passing" not in o["replayWeak"] and "Run Screen" not in o["replayWeak"]
    assert o["weakNeutral"].endswith("Stocks passing the screen today: A, B, C&lt;, D, E.")
    assert o["offOnly"].startswith(o["offOnly"].split("The market is risk-off,")[0]) and "The market is risk-off, so" in o["offOnly"]
    assert "200-day average, so" not in o["offOnly"]  # the reason names only what is true
    assert o["oldScreen"].endswith("Stocks passing the screen as of 2026-01-02: A, B, C&lt;, D, E.")


# -- practice stop-loss on the Demo page ---------------------------------------------------
def test_demo_order_with_a_stop_stores_it_and_the_snapshot_shows_it(two_pages):
    base, app, fake, settings = two_pages
    app.prices.history = lambda sym, rng: []   # no network
    status, j = _post(base + "/demo/api/order", {"symbol": "SENCO", "side": "buy", "qty": 3,
                                                 "stop_type": "fixed", "stop_value": 90})
    assert status == 200 and fake.writes == []
    saved = json.loads((settings.state_dir / "paper_broker.json").read_text())
    assert saved["positions"]["SENCO"]["stop"] == {"type": "fixed", "value": 90.0}
    _, demo = _get(base + "/demo/api/state")
    row = {p["symbol"]: p for p in demo["positions"]}
    assert (row["SENCO"]["stop"], row["SENCO"]["stop_type"], row["SENCO"]["stop_label"]) == (90.0, "fixed", "fixed")
    assert row["LAURUSLABS"]["stop_type"] == "trailing" and row["LAURUSLABS"]["stop"] is not None  # no setting = trailing
    status, j = _post(base + "/demo/api/order", {"symbol": "SENCO", "side": "buy", "qty": 1,
                                                 "stop_type": "fixed", "stop_value": 100})
    assert status == 400 and "at or above today's price, so it would sell at once" in j["error"]
    status, j = _post(base + "/demo/api/order", {"symbol": "SENCO", "side": "buy", "qty": 1,
                                                 "stop_type": "percent", "stop_value": 70})
    assert status == 400 and "0.5% and 50%" in j["error"]
    _, demo = _get(base + "/demo/api/state")
    assert {p["symbol"]: p["qty"] for p in demo["positions"]}["SENCO"] == 3   # the refused orders did not fill


def test_stop_api_edits_on_demo_and_is_forbidden_on_live(two_pages):
    base, app, fake, settings = two_pages
    app.prices.history = lambda sym, rng: []   # no network
    status, j = _post(base + "/demo/api/stop", {"symbol": "LAURUSLABS", "type": "percent", "value": 8})
    assert status == 200 and j["stop"] == {"type": "percent", "value": 8.0}
    _, demo = _get(base + "/demo/api/state")
    p = demo["positions"][0]
    assert p["stop"] == 92.0 and p["stop_label"] == "−8% from buy"
    status, j = _post(base + "/demo/api/stop", {"symbol": "LAURUSLABS", "type": "none"})
    assert status == 200
    _, demo = _get(base + "/demo/api/state")
    assert demo["positions"][0]["stop"] is None and demo["positions"][0]["stop_type"] == "none"
    status, j = _post(base + "/demo/api/stop", {"symbol": "LAURUSLABS", "type": "fixed", "value": 100})
    assert status == 400 and "sell at once" in j["error"]
    status, j = _post(base + "/demo/api/stop", {"symbol": "NOPE", "type": "none"})
    assert status == 400 and "no open position" in j["error"]
    status, j = _post(base + "/api/stop", {"symbol": "LAURUSLABS", "type": "none"})
    assert status == 403 and fake.writes == []


def test_the_apps_checker_sells_on_practice_only_and_marks_the_order(two_pages, monkeypatch):
    base, app, fake, settings = two_pages
    app.prices.history = lambda sym, rng: []   # no network
    assert _post(base + "/demo/api/stop", {"symbol": "LAURUSLABS", "type": "fixed", "value": 95})[0] == 200
    pb = app.practice_broker
    prices = {"v": 100.0}
    pb.price_fn = lambda s: prices["v"]
    monkeypatch.setattr(PracticeStopChecker, "start", lambda self: None)   # no thread that could tick at wall-clock time
    checker = app.ensure_stop_checker()   # drive one pass by hand at a market-hours time
    from datetime import datetime
    from trading_agent.timezones import IST
    when = datetime(2026, 10, 9, 11, 0, tzinfo=IST)
    assert checker.check_once(when) == []
    prices["v"] = 94.0
    assert len(checker.check_once(when)) == 1 and fake.writes == []
    _, demo = _get(base + "/demo/api/state")
    assert demo["positions"] == []
    assert demo["stop_fills"][-1]["symbol"] == "LAURUSLABS" and demo["stop_fills"][-1]["type"] == "fixed"
    assert demo["orders"][0]["stop_hit"] is True and demo["orders"][0]["side"] == "sell"
    # the "Sold by stop-loss" list: the stop sell with what it was bought at, the stop and the profit or loss
    ss = demo["stop_sells"]
    assert len(ss) == 1 and ss[0]["symbol"] == "LAURUSLABS" and ss[0]["stop_type"] == "fixed"
    assert ss[0]["filled_avg_price"] == 94.0 and ss[0]["avg_entry_price"] is not None
    assert ss[0]["realised_pl"] == pytest.approx(ss[0]["qty"] * (94.0 - ss[0]["avg_entry_price"]) - ss[0]["fees"], abs=0.02)
    _, live = _get(base + "/api/state")
    assert live["stop_fills"] == []   # Live does not show practice fills
    assert live["stop_sells"] == []
    # Live's reset keeps the practice fills
    assert _post(base + "/api/reset", {})[0] == 200
    assert json.loads((settings.state_dir / "state.json").read_text())["practice_stop_fills"]


def test_lookup_note_names_the_stop_type(two_pages, monkeypatch):
    base, app, fake, settings = two_pages
    app.prices.history = lambda sym, rng: []   # no network
    assert _post(base + "/demo/api/stop", {"symbol": "LAURUSLABS", "type": "percent", "value": 10})[0] == 200
    out = app.demo.lookup("LAURUSLABS")
    assert out["position"]["stop"] == 90.0 and out["position"]["stop_label"] == "−10% from buy"
    assert _post(base + "/demo/api/stop", {"symbol": "LAURUSLABS", "type": "none"})[0] == 200
    out = app.demo.lookup("LAURUSLABS")
    assert out["position"]["stop"] is None and out["position"]["stop_type"] == "none"


def test_demo_page_shows_the_stop_column_editor_and_fill_notice():
    import shutil
    import subprocess
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    root = Path(__file__).resolve().parent
    html = (root.parent / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    assert "Practice stops are checked every minute in market hours while the dashboard is running; prices may be delayed." in html
    assert "window.confirm" not in html.split("practice stop-loss (Demo page)")[1].split("function renderOrders")[0]
    r = subprocess.run([node, str(root / "ui_mode_harness.js"), "demo"], capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    rows = out["positions_html"]
    assert "−8% from buy" in rows and "10.0% below the price" in rows and "₹90.00" in rows    # level, type, distance
    assert "No stop" in rows and rows.count('data-stop-edit=') == 2 and "Edit stop" in rows              # real buttons
    opened = out["editor_open_html"]
    assert 'for="se-type"' in opened and '<select id="se-type">' in opened and '<option value="percent" selected>' in opened
    assert 'for="se-value"' in opened and 'id="se-value"' in opened and "data-stop-save" in opened and "data-stop-cancel" in opened
    assert "se-type" not in out["editor_closed_html"]
    assert out["toast"].startswith("Stop hit: sold 3 OLD at") and out["order_stop_select"] is True
    for label in ("Trailing (automatic)", "Fixed price", "% below buy", "None"):
        assert label in html
    r = subprocess.run([node, str(root / "ui_mode_harness.js"), "live"], capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr
    live = json.loads(r.stdout)
    assert live["positions_html"] == "" and live["pp_card_hidden"] is True   # Live has no practice card, so no banner
    card = html.split('id="pp-card"')[1].split('id="tk-form"')[0]              # the banner sits in the practice card...
    assert "Practice stops are checked every minute" in card and card.index('id="pricesrc"') < card.index('id="stop-banner"') < card.index('id="positions"')
    assert "Practice stops are checked" not in html.split('id="mp-card"')[1].split('id="pp-card"')[0]   # ...not in the Groww one
    assert "<th>GTT stop</th>" not in html and "${gttCell(p, c)}" not in html
    assert out["positions_html"].count("<td") == 20 and 'colspan="10"' in opened   # two rows of ten cells (nine columns plus close)
    assert out["editor_after_refresh_html"] == opened                            # the 60 s refresh leaves an open editor alone
    assert out["stored"] == {"stopFillsSeen": "2026-10-10T09:30:00+05:30"}   # an older marker: the newer fill toasts and moves it
    r = subprocess.run([node, str(root / "ui_mode_harness.js"), "demo", "nomarker"], capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr
    first = json.loads(r.stdout)    # no marker yet: seed it with the newest fill and show no toast
    assert first["toast"] == "" and first["stored"] == {"stopFillsSeen": "2026-10-10T09:30:00+05:30"}


def test_lookup_note_names_the_stop_type_in_the_page_script():
    import shutil
    import subprocess
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    js = """
const fs=require('fs'),vm=require('vm');
const ctx={document:{getElementById:()=>null,body:{dataset:{}}},console,Intl,Date,Math,JSON};ctx.window=ctx;
vm.createContext(ctx);vm.runInContext(fs.readFileSync(process.argv[1],'utf8'),ctx);
const m={verdict:'strong',ret_6m:0.2,ret_12_1:0.3,above_200dma:true};
const mk=(pos)=>ctx.TA.lookupTakeaway({ticker:'X',momentum:m,price:100,position:{qty:2,avg_entry_price:100,...pos}});
console.log(JSON.stringify({trailing:mk({stop:90,stop_type:'trailing',stop_label:'trailing'}),
  fixed:mk({stop:95,stop_type:'fixed',stop_label:'fixed'}), none:mk({stop:null,stop_type:'none',stop_label:'none'}),
  old:mk({stop:90})}));
"""
    common = Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "common.js"
    r = subprocess.run([node, "-e", js, str(common)], capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr
    o = json.loads(r.stdout)
    assert "its trailing stop at" in o["trailing"] and "its trailing stop at" in o["old"]
    assert "its fixed stop at" in o["fixed"] and "no stop-loss, so nothing sells it automatically" in o["none"]
    assert "its trailing stop" not in o["none"]
    # the distance is 1 - stop / price, not price / stop - 1: a stop 8% under the price reads 8.0%
    eight = subprocess.run([node, "-e", js.replace("price:100,", "price:3318.2,").replace("stop:90,stop_type:'trailing'", "stop:3052.74,stop_type:'trailing'"),
                            str(common)], capture_output=True, text=True, encoding="utf-8")
    assert eight.returncode == 0, eight.stderr
    assert "is 8.0% below the price" in json.loads(eight.stdout)["trailing"]


def test_a_topup_buy_that_would_put_a_percent_stop_above_the_price_is_refused(two_pages):
    base, app, fake, settings = two_pages
    assert _post(base + "/demo/api/stop", {"symbol": "LAURUSLABS", "type": "percent", "value": 8})[0] == 200
    pb = app.practice_broker
    pb.price_fn = lambda s: 80.0          # the price fell; a buy now drags the average (and the 8% level) above it
    status, j = _post(base + "/demo/api/order", {"symbol": "LAURUSLABS", "side": "buy", "qty": 1})
    assert status == 400 and "sell at once" in j["error"] and "average price" in j["error"]
    assert pb.positions()[0].qty == 10
    pb.price_fn = lambda s: 100.0         # a top-up at the buy price keeps the level below the price: allowed
    assert _post(base + "/demo/api/order", {"symbol": "LAURUSLABS", "side": "buy", "qty": 1})[0] == 200
    assert fake.writes == []


def test_topup_check_refuses_when_there_is_no_usable_price(two_pages):
    base, app, fake, settings = two_pages
    assert _post(base + "/demo/api/stop", {"symbol": "LAURUSLABS", "type": "percent", "value": 8})[0] == 200
    with pytest.raises(ValueError, match="no usable price"):
        app.demo.practice_broker.price_fn = lambda s: 0.0
        app.demo._check_topup_percent_stop("LAURUSLABS", None, 1, None)


# -- copy the Groww portfolio into the practice account, sell what-if, tax, resets -----------------------------
PORTFOLIO = {"linked": True, "at": "2026-10-10T10:00:00+00:00", "unpriced": ["13PCL31"], "holdings": [
    {"symbol": "TCS", "qty": 100, "sellable_qty": 100, "avg_price": 50.0, "price": 100.0, "kind": "equity"},
    {"symbol": "LAURUSLABS", "qty": 10, "sellable_qty": 10, "avg_price": 120.0, "price": 100.0, "kind": "equity"},
    {"symbol": "13PCL31", "qty": 5, "sellable_qty": 5, "avg_price": 1000.0, "price": None, "kind": "bond"}]}
COPY, PREVIEW, SELL, RESET_G = ("/demo/api/practice/copy-groww", "/demo/api/practice/sell-preview",
                                "/demo/api/practice/sell", "/demo/api/practice/reset-to-groww")


@pytest.fixture
def copy_pages(two_pages, monkeypatch):
    base, app, fake, settings = two_pages
    monkeypatch.setattr(app, "my_portfolio", lambda refresh=False: PORTFOLIO)
    return base, app, fake, settings


def test_copy_adds_positions_keeps_cash_and_profit_and_never_writes_to_groww(copy_pages):
    base, app, fake, settings = copy_pages
    _, before = _get(base + "/demo/api/state")
    status, j = _post(base + COPY, {})
    assert status == 200 and j["added"] == ["TCS"] and j["merged"] == ["LAURUSLABS"]
    assert j["skipped"] == [{"symbol": "13PCL31", "reason": "no market price"}]
    assert "Skipped: 13PCL31 — no market price" in j["message"] and "merged" in j["message"]
    _, after = _get(base + "/demo/api/state")
    pos = {p["symbol"]: p for p in after["positions"]}
    assert pos["TCS"]["qty"] == 100 and pos["TCS"]["avg_entry_price"] == 50.0 and pos["TCS"]["source"] == "groww"
    assert pos["TCS"]["stop_type"] == "none" and pos["TCS"]["high_water"] == 100.0
    assert pos["LAURUSLABS"]["qty"] == 20 and pos["LAURUSLABS"]["avg_entry_price"] == pytest.approx(110.0)
    assert "13PCL31" not in pos
    assert after["account"]["cash"] == before["account"]["cash"]          # cash not reduced, no charges
    assert after["performance"]["pnl"] == before["performance"]["pnl"]    # the copy is not profit
    credits = app.practice_broker.credits()
    assert credits[-1]["kind"] == "copy" and credits[-1]["amount"] == 100 * 50.0 + 10 * 120.0
    assert after["copy_info"]["held"] == 2 and after["copy_info"]["copied_on"]
    assert fake.writes == []


def test_copy_with_a_gain_is_not_profit_either(copy_pages):
    base, app, fake, settings = copy_pages
    big = dict(PORTFOLIO, holdings=[dict(PORTFOLIO["holdings"][0], avg_price=10.0)])
    app.my_portfolio = lambda refresh=False: big
    _, before = _get(base + "/demo/api/state")
    assert _post(base + COPY, {})[0] == 200
    _, after = _get(base + "/demo/api/state")
    assert after["performance"]["pnl"] == before["performance"]["pnl"] and after["performance"]["copied_in"] == 10000


def test_second_copy_needs_confirmation(copy_pages):
    base, app, fake, settings = copy_pages
    assert _post(base + COPY, {})[0] == 200
    status, j = _post(base + COPY, {})
    assert status == 409 and j["needs_confirm"] and "Already copied on" in j["error"]
    assert app.practice_broker.position("TCS").qty == 100
    status, j = _post(base + COPY, {"confirm_again": True})
    assert status == 200 and app.practice_broker.position("TCS").qty == 200


def test_new_routes_are_forbidden_on_live(copy_pages):
    base, app, fake, settings = copy_pages
    for path in ("/api/practice/copy-groww", "/api/practice/sell-preview", "/api/practice/sell",
                 "/api/practice/reset-to-groww"):
        status, j = _post(base + path, {"symbol": "TCS"})
        assert status == 403, path
    assert app.practice_broker.position("TCS") is None and fake.writes == []


def test_preview_short_term_gain_tax_and_charges(copy_pages):
    base, app, fake, settings = copy_pages
    _post(base + COPY, {})
    status, p = _post(base + PREVIEW, {"symbol": "TCS", "qty": 40})
    charges = app.practice_broker.cost_model.charges("sell", 4000.0)
    assert status == 200 and p["sale_value"] == 4000 and p["charges"] == pytest.approx(charges, abs=0.01)
    assert p["proceeds"] == pytest.approx(4000 - charges, abs=0.01)
    assert p["realised_pl"] == pytest.approx(4000 - charges - 40 * 50, abs=0.01)
    assert p["long_term"] is False and p["tax"]["estimate"] == pytest.approx(p["realised_pl"] * 0.2 * 1.04, abs=0.01)
    assert "estimate — not tax advice; surcharge, other income and grandfathering are ignored" in p["disclaimer"]
    assert _post(base + PREVIEW, {"symbol": "TCS"})[1]["qty"] == 100      # default quantity: everything held
    # the "held over a year" tick is remembered in the practice position and makes it long term (under the exemption)
    status, p = _post(base + PREVIEW, {"symbol": "TCS", "qty": 40, "held_over_year": True})
    assert p["long_term"] is True and p["tax"]["estimate"] == 0
    assert app.practice_broker.position("TCS").held_over_year is True
    assert _post(base + PREVIEW, {"symbol": "TCS", "qty": 40})[1]["long_term"] is True


def test_preview_loss_and_refusals(copy_pages):
    base, app, fake, settings = copy_pages
    _post(base + COPY, {})
    status, p = _post(base + PREVIEW, {"symbol": "LAURUSLABS", "qty": 5})   # avg 110 vs price 100
    assert status == 200 and p["realised_pl"] < 0 and p["tax"]["estimate"] == 0
    assert ("a short-term loss can offset short- or long-term gains; a long-term loss only long-term gains; "
            "losses carry forward 8 years if you file on time") in p["tax_text"].lower()
    status, j = _post(base + PREVIEW, {"symbol": "TCS", "qty": 101})
    assert status == 400 and "you can't sell 101" in j["error"]
    assert _post(base + PREVIEW, {"symbol": "TCS", "qty": 0})[0] == 400
    assert _post(base + PREVIEW, {"symbol": "NOPE"})[0] == 400


def test_preview_for_a_groww_row_not_yet_copied(copy_pages):
    base, app, fake, settings = copy_pages
    status, p = _post(base + PREVIEW, {"symbol": "TCS", "qty": 10})
    assert status == 200 and p["basis"] == "groww" and p["in_practice"] is False
    status, j = _post(base + SELL, {"symbol": "TCS", "qty": 10})
    assert status == 400 and "copy your portfolio first" in j["error"]
    assert app.practice_broker.position("TCS") is None


def test_practice_sell_records_realised_pl_and_tax(copy_pages):
    base, app, fake, settings = copy_pages
    _post(base + COPY, {})
    _, before = _get(base + "/demo/api/state")
    status, j = _post(base + SELL, {"symbol": "TCS", "qty": 40})
    o = j["order"]
    assert status == 200 and o["side"] == "sell" and o["qty"] == 40 and o["fees"] > 0
    assert o["realised_pl"] == pytest.approx(4000 - o["fees"] - 2000, abs=0.01)
    assert o["tax_estimate"] == pytest.approx(o["realised_pl"] * 0.2 * 1.04, abs=0.01) and o["long_term"] is False
    assert j["message"].startswith("Practice sale: ") and "estimated tax" in j["message"]
    _, after = _get(base + "/demo/api/state")
    assert after["account"]["cash"] == pytest.approx(before["account"]["cash"] + 4000 - o["fees"])
    assert after["practice_tax"]["st_gain"] == pytest.approx(o["realised_pl"]) and after["practice_tax"]["sales"] == 1
    assert after["practice_tax"]["estimate"] == pytest.approx(o["tax_estimate"], abs=0.02)
    status, j = _post(base + SELL, {"symbol": "TCS", "qty": 1000})   # more than held in practice: capped, and says so
    assert status == 200 and j["order"]["qty"] == 60 and "capped at the 60 you hold in practice" in j["message"]


def test_long_term_tax_uses_the_exemption_already_used_this_year():
    from trading_agent import taxes
    now = "2026-10-10T05:00:00+00:00"
    sells = [{"side": "sell", "realised_pl": 100_000.0, "long_term": True, "filled_at": "2026-06-01T05:00:00+00:00"}]
    e = taxes.estimate_sale(75_000.0, True, sells, now)
    assert e["exemption_left_before"] == 25_000 and e["estimate"] == round(0.125 * 50_000 * 1.04, 2)
    assert taxes.estimate_sale(20_000.0, True, sells, now)["estimate"] == 0
    # a short-term loss reaches into long-term gains, a long-term loss does not touch short-term gains
    assert taxes.tax_on(-10_000, 200_000)["taxable_lt"] == 65_000
    assert taxes.tax_on(50_000, -30_000)["tax"] == pytest.approx(50_000 * 0.2 * 1.04)
    assert taxes.held_over_a_year("2025-10-10T00:00:00+00:00", "2026-10-10T00:00:00+00:00") is False
    assert taxes.held_over_a_year("2025-10-10T00:00:00+00:00", "2026-10-11T00:00:00+00:00") is True


def test_fy_summary_splits_at_the_31_march_boundary(tmp_path):
    from trading_agent import taxes
    from trading_agent.costs import cost_model_for
    times = iter(["2027-03-31T18:00:00+00:00", "2027-03-31T18:31:00+00:00"])   # 23:30 on 31 Mar IST, 00:01 on 1 Apr IST
    prices = {"X": 100.0}
    b = LocalPaperBroker(tmp_path / "pb.json", starting_cash=1_000_000, price_fn=lambda s: prices[s], currency="INR",
                         whole_shares=True, cost_model=cost_model_for("in"), now_fn=lambda: "2027-01-01T00:00:00+00:00")
    b.submit_order("X", "buy", qty=1000)
    b.now_fn = lambda: next(times)
    prices["X"] = 150.0
    b.submit_order("X", "sell", qty=100)
    b.submit_order("X", "sell", qty=100)
    old = taxes.fy_summary(b.orders(), "2027-03-31T18:10:00+00:00")
    new = taxes.fy_summary(b.orders(), "2027-04-01T05:00:00+00:00")
    assert (old["fy"], old["sales"]) == ("2026-27", 1) and (new["fy"], new["sales"]) == ("2027-28", 1)
    assert old["st_gain"] > 4000 and new["st_gain"] > 4000


def test_reset_to_groww_and_reset_to_cash_only(copy_pages):
    base, app, fake, settings = copy_pages
    status, j = _post(base + RESET_G, {})
    assert status == 200
    _, st = _get(base + "/demo/api/state")
    assert {p["symbol"] for p in st["positions"]} == {"TCS", "LAURUSLABS"}
    assert next(p for p in st["positions"] if p["symbol"] == "LAURUSLABS")["qty"] == 10   # the old 10 are gone, not merged
    assert st["account"]["cash"] == settings.paper_starting_cash and st["performance"]["pnl"] == 0
    assert fake.writes == []
    assert _post(base + "/demo/api/reset", {})[0] == 200
    _, st = _get(base + "/demo/api/state")
    assert st["positions"] == [] and st["account"]["cash"] == settings.paper_starting_cash


def test_reset_to_groww_refuses_and_changes_nothing_when_groww_is_unavailable(copy_pages):
    base, app, fake, settings = copy_pages
    app.my_portfolio = lambda refresh=False: {"linked": True, "error": "Groww didn't answer"}
    before = (settings.state_dir / "paper_broker.json").read_text()
    status, j = _post(base + RESET_G, {})
    assert status == 400 and "Groww didn't answer" in j["error"]
    assert (settings.state_dir / "paper_broker.json").read_text() == before
    _, st = _get(base + "/demo/api/state")
    assert [p["symbol"] for p in st["positions"]] == ["LAURUSLABS"]


def test_preview_and_sale_tax_are_the_same_number(copy_pages):
    base, app, fake, settings = copy_pages
    big = dict(PORTFOLIO, holdings=[dict(PORTFOLIO["holdings"][0], qty=137, avg_price=61.37)])
    app.my_portfolio = lambda refresh=False: big
    _post(base + COPY, {})
    _, pv = _post(base + PREVIEW, {"symbol": "TCS", "qty": 137})
    _, sale = _post(base + SELL, {"symbol": "TCS", "qty": 137})
    assert sale["order"]["tax_estimate"] == pv["tax"]["estimate"] and sale["order"]["realised_pl"] == pv["realised_pl"]


def test_held_over_year_is_not_wiped_by_a_preview_that_did_not_change_it(copy_pages):
    base, app, fake, settings = copy_pages
    _post(base + COPY, {})
    assert _post(base + PREVIEW, {"symbol": "TCS", "source": "groww", "held_over_year": True})[1]["long_term"] is True
    p = _post(base + PREVIEW, {"symbol": "TCS", "source": "practice", "held_over_year": None})[1]   # the practice row opens
    assert p["long_term"] is True and app.practice_broker.position("TCS").held_over_year is True
    assert _post(base + PREVIEW, {"symbol": "TCS", "source": "groww"})[1]["long_term"] is True
    assert _post(base + PREVIEW, {"symbol": "TCS", "held_over_year": False})[1]["long_term"] is False   # only an explicit untick clears it


def test_groww_row_prices_the_groww_holding_and_practice_row_the_practice_one(copy_pages):
    base, app, fake, settings = copy_pages
    _post(base + COPY, {})                                    # LAURUSLABS: practice 20 @ 110 (merged), Groww 10 @ 120
    _post(base + SELL, {"symbol": "LAURUSLABS", "qty": 8})    # practice now holds 12
    g = _post(base + PREVIEW, {"symbol": "LAURUSLABS", "source": "groww"})[1]
    assert (g["basis"], g["held"], g["avg_price"], g["practice_qty"]) == ("groww", 10, 120.0, 12)
    assert "You hold 12 in practice" in g["practice_note"]
    q = _post(base + PREVIEW, {"symbol": "LAURUSLABS", "source": "practice"})[1]
    assert (q["basis"], q["held"], q["avg_price"]) == ("practice", 12, pytest.approx(110.0))
    assert _post(base + PREVIEW, {"symbol": "LAURUSLABS"})[1]["basis"] == "practice"
    status, j = _post(base + SELL, {"symbol": "LAURUSLABS", "qty": 15})
    assert status == 200 and j["order"]["qty"] == 12 and "capped" in j["message"]


def test_copy_stop_is_none_and_merged_keeps_its_stop(copy_pages):
    base, app, fake, settings = copy_pages
    app.practice_broker.set_stop("LAURUSLABS", {"type": "fixed", "value": 90.0})
    _, j = _post(base + COPY, {})
    assert "Copied holdings have no stop-loss; set one per stock with Edit stop." in j["message"] and "trailing" not in j["message"]
    assert app.practice_broker.position("TCS").stop_type == "none"
    assert (app.practice_broker.position("LAURUSLABS").stop_type, app.practice_broker.position("LAURUSLABS").stop_value) == ("fixed", 90.0)


def test_copy_in_rechecks_already_copied_under_the_lock(copy_pages):
    from trading_agent.broker import AlreadyCopied
    base, app, fake, settings = copy_pages
    b = app.practice_broker
    rows = [{"symbol": "TCS", "qty": 1, "avg_price": 50.0, "price": 100.0}]
    b.copy_in(rows, only_if_not_copied=True)
    with pytest.raises(AlreadyCopied):
        b.copy_in(rows, only_if_not_copied=True)
    assert b.position("TCS").qty == 1


def test_reset_to_groww_is_one_transaction(copy_pages):
    base, app, fake, settings = copy_pages
    b = app.practice_broker
    seen = []
    orig = b.copy_in
    b.copy_in = lambda rows, **k: (seen.append(b._depth), orig(rows, **k))[1]
    assert _post(base + RESET_G, {})[0] == 200
    assert seen == [1]          # copied while the reset's transaction was still open


def test_position_without_opened_at_is_dated_from_its_first_buy_order(tmp_path):
    from trading_agent.costs import cost_model_for
    prices = {"X": 100.0}
    b = LocalPaperBroker(tmp_path / "pb.json", starting_cash=1_000_000, price_fn=lambda s: prices[s], currency="INR",
                         whole_shares=True, cost_model=cost_model_for("in"), now_fn=lambda: "2025-01-01T00:00:00+00:00")
    b.submit_order("X", "buy", qty=10)
    del b._state["positions"]["X"]["opened_at"]            # an older file
    assert b.position("X").opened_at == "2025-01-01T00:00:00+00:00"
    b.now_fn = lambda: "2026-10-10T00:00:00+00:00"
    assert b.submit_order("X", "sell", qty=1)["long_term"] is True


def test_tax_edge_cases_exemption_boundary_loss_netting_and_chained_sales(copy_pages):
    from trading_agent import taxes
    assert taxes.tax_on(0, 125_000.0)["tax"] == 0 and taxes.tax_on(0, 125_001.0)["tax"] > 0
    orders = [{"side": "sell", "realised_pl": -10_000.0, "long_term": True, "filled_at": "2026-06-01T05:00:00+00:00"},
              {"side": "sell", "realised_pl": 200_000.0, "long_term": True, "filled_at": "2026-06-02T05:00:00+00:00"},
              {"side": "sell", "realised_pl": 30_000.0, "long_term": False, "filled_at": "2026-06-03T05:00:00+00:00"}]
    f = taxes.fy_summary(orders, "2026-10-10T05:00:00+00:00")
    assert f["lt_loss"] == -10_000 and f["lt_gain"] == 200_000 and f["exemption_used"] == 125_000
    assert f["taxable_lt"] == 65_000 and f["estimate"] == pytest.approx((0.2 * 30_000 + 0.125 * 65_000) * 1.04, abs=0.01)
    # two real practice sales: the first long-term sale uses part of the exemption, the second the rest and more
    base, app, fake, settings = copy_pages
    big = dict(PORTFOLIO, holdings=[dict(PORTFOLIO["holdings"][0], qty=1500, avg_price=10.0)])
    app.my_portfolio = lambda refresh=False: big
    _post(base + COPY, {})
    o1 = _post(base + SELL, {"symbol": "TCS", "qty": 1000, "held_over_year": True})[1]["order"]
    o2 = _post(base + SELL, {"symbol": "TCS", "qty": 500})[1]["order"]
    assert o1["long_term"] and o2["long_term"] and o1["tax_estimate"] == 0
    assert o1["realised_pl"] < 125_000 < o1["realised_pl"] + o2["realised_pl"]
    assert o2["tax_estimate"] == pytest.approx(0.125 * (o1["realised_pl"] + o2["realised_pl"] - 125_000) * 1.04, abs=0.01)


def test_scorecard_dividends_still_count_with_a_copy_credit(tmp_path):
    from trading_agent.replay.scorecard import dividends
    b = LocalPaperBroker(tmp_path / "pb.json", starting_cash=1000, price_fn=lambda s: 10.0, currency="INR")
    b.credit(25.0, "dividend X", "2026-01-01")
    b.copy_in([{"symbol": "X", "qty": 1, "avg_price": 5.0, "price": 10.0}])
    assert dividends(b) == 25.0


def test_top_up_keeps_the_backfilled_opened_at_and_a_new_cycle_starts_fresh(tmp_path):
    prices = {"X": 100.0}
    clock = {"t": "2025-01-01T00:00:00+00:00"}
    b = LocalPaperBroker(tmp_path / "pb.json", starting_cash=1_000_000, price_fn=lambda s: prices[s], currency="INR",
                         whole_shares=True, now_fn=lambda: clock["t"])
    b.submit_order("X", "buy", qty=10)
    del b._state["positions"]["X"]["opened_at"]            # an older file
    clock["t"] = "2025-06-01T00:00:00+00:00"
    b.submit_order("X", "buy", qty=5)                       # a top-up must not date the position from now
    assert b.position("X").opened_at == "2025-01-01T00:00:00+00:00"
    clock["t"] = "2025-07-01T00:00:00+00:00"
    b.submit_order("X", "sell", qty=15)                     # emptied: the next buy starts a new holding
    clock["t"] = "2026-03-01T00:00:00+00:00"
    b.submit_order("X", "buy", qty=3)
    del b._state["positions"]["X"]["opened_at"]
    assert b.position("X").opened_at == "2026-03-01T00:00:00+00:00"


def test_failing_copy_in_a_reset_leaves_the_old_account_untouched(tmp_path):
    b = LocalPaperBroker(tmp_path / "pb.json", starting_cash=1000, price_fn=lambda s: 10.0, currency="INR", whole_shares=True)
    b.submit_order("X", "buy", qty=5)
    before = (tmp_path / "pb.json").read_text()

    def boom():
        raise ValueError("copy failed")
    with pytest.raises(ValueError):
        b.reset(1000, then=boom)
    assert (tmp_path / "pb.json").read_text() == before and b.position("X").qty == 5
    assert b.reset(1000, then=lambda: b.copy_in([{"symbol": "Y", "qty": 1, "avg_price": 5.0, "price": 10.0}])) is True
    assert b.position("X") is None and b.position("Y").qty == 1


# ---- /api/candles and the vendored chart library ----
def _ohlc_bars(n=320):
    from datetime import date, timedelta
    d, out = date(2025, 1, 1), []
    while len(out) < n:
        if d.weekday() < 5:
            px = 100 + len(out) * 0.1
            out.append({"date": d.isoformat(), "ts": d.isoformat(), "open": px, "high": px + 1, "low": px - 1,
                        "close": px + 0.3, "volume": 5000.0})
        d += timedelta(days=1)
    return out


class _NoGroww:
    def __getattr__(self, name):
        raise AssertionError("the candle endpoint must not touch Groww: " + name)


def test_candles_endpoint_payload_and_errors(server):
    base, app = server
    calls = []

    class Src:
        def history_ohlc(self, sym, range_="1y", ttl=None):
            calls.append((sym, range_))
            return _ohlc_bars()
    app.prices = Src()
    status, p = _get(base + "/api/candles?ticker=senco")
    assert status == 200 and p["ticker"] == "SENCO" and p["range"] == "1Y" and p["position"] is None
    assert p["bars"] and {"time", "open", "high", "low", "close", "volume"} == set(p["bars"][0])
    assert p["ema20"] and p["rsi14"] and p["macd_hist"]
    status, p3 = _get(base + "/api/candles?ticker=senco&range=3m")
    assert status == 200 and p3["range"] == "3M" and len(p3["bars"]) < len(p["bars"])
    assert len(calls) == 1      # the second request came from the per-ticker cache
    assert _get(base + "/api/candles")[0] == 400
    assert _get(base + "/api/candles?ticker=")[0] == 400
    assert _get(base + "/api/candles?ticker=bad%20ticker!")[0] == 400
    status, err = _get(base + "/api/candles?ticker=senco&range=9Y")
    assert status == 400 and "error" in err
    assert p["exchange"] == "NSE" and calls[0][0] == "SENCO"
    status, pb = _get(base + "/api/candles?ticker=senco&exchange=bse")
    assert status == 200 and pb["exchange"] == "BSE" and calls[-1][0] == "SENCO.BO"   # BSE prices, its own cache entry
    assert _get(base + "/api/candles?ticker=senco&exchange=LSE")[0] == 400


def test_candles_endpoint_reports_unavailable_history_and_a_held_position(server):
    base, app = server

    class Boom:
        def history_ohlc(self, *a, **k):
            raise RuntimeError("no data today")

        def history(self, *a, **k):
            return []
    app.prices = Boom()
    status, p = _get(base + "/api/candles?ticker=zzz")
    assert status == 200 and p["bars"] == [] and p["error"] == "no data today"
    app.broker.set_price("NVDA", 180.0)
    app.broker.submit_order("NVDA", "buy", qty=2)
    app.prices = type("S", (), {"history_ohlc": lambda self, *a, **k: _ohlc_bars(),
                                "history": lambda self, *a, **k: []})()
    _, held = _get(base + "/api/candles?ticker=nvda")
    assert held["position"]["cost"] == pytest.approx(180.0) and "stop" in held["position"]


def test_candles_endpoint_never_calls_groww_and_keeps_the_host_guard(server):
    import http.client
    base, app = server
    app._broker = app.broker      # keep the paper broker; the Groww client must never be reached
    app.prices = type("S", (), {"history_ohlc": lambda self, *a, **k: _ohlc_bars()})()
    host, port = base.split("//")[1].split(":")
    for hdrs, want in (({"Host": "evil.example"}, 421), ({"Sec-Fetch-Site": "cross-site"}, 403)):
        c = http.client.HTTPConnection(host, int(port))
        c.putrequest("GET", "/api/candles?ticker=senco", skip_host="Host" in hdrs)
        for k, v in hdrs.items():
            c.putheader(k, v)
        c.endheaders()
        assert c.getresponse().status == want
        c.close()
    assert _get(base + "/api/candles?ticker=senco")[0] == 200


def test_vendored_chart_library_is_served_with_a_pinned_hash(settings):
    import hashlib
    import threading
    import urllib.request
    from trading_agent.ui import App, make_server

    srv = make_server(App(settings, dotenv=None), port=0)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_address[1]}"
    try:
        with urllib.request.urlopen(base + "/static/lightweight-charts.js") as r:
            body = r.read()
            assert r.headers["Content-Type"].startswith("text/javascript") and r.headers["Cache-Control"]
        assert hashlib.sha256(body).hexdigest().upper() == "E21CC5CAA0226EF30BD8549C50B9EF926615F2A4EE6B4E486353477A55F598CF"
        page = urllib.request.urlopen(base + "/").read().decode()
        assert '<script src="/static/lightweight-charts.js"></script>' in page
        assert "cdn" not in page.lower() and "unpkg" not in page.lower() and "jsdelivr" not in page.lower()
        common = urllib.request.urlopen(base + "/static/common.js").read().decode()
        assert "unpkg" not in common and "jsdelivr" not in common and "addSeries(LW.CandlestickSeries" in common
    finally:
        srv.shutdown()
        srv.server_close()


def test_holding_rows_carry_the_company_name_only_when_known():
    ui = Path(__file__).resolve().parents[1] / "trading_agent" / "ui"
    html = (ui / "index.html").read_text(encoding="utf-8")
    assert 'h.name ? `<div class="sub hname"' in html            # nothing is shown for a holding without a name
    assert ".hname { display: block;" in (ui / "nocturne.css").read_text(encoding="utf-8")   # shown on phones and in the desktop table


def test_the_dashboard_has_no_start_watch_button():
    """The watch runs only as the server's watch service; a second one started from the dashboard would double alerts."""
    from pathlib import Path
    html = (Path(__file__).parent.parent / "trading_agent" / "ui" / "index.html").read_text()
    assert "btn-watch" not in html and "Start watch" not in html and "/api/watch" not in html
    assert "f-every" not in html and "f-autoexit" not in html


def test_settings_is_one_gear_button_with_titled_sections():
    from pathlib import Path
    html = (Path(__file__).parent.parent / "trading_agent" / "ui" / "index.html").read_text()
    assert 'id="more-menu"' not in html and 'class="set-btn" id="btn-settings"' in html
    dlg = html[html.index('<dialog id="dlg"'):html.index("</dialog>", html.index('<dialog id="dlg"'))]
    for sec in ("appearance", "profile", "investors", "filters", "alerts", "telegram", "emails", "stops", "screener", "checks"):
        assert f'id="set-{sec}"' in dlg and f'data-set-jump="set-{sec}"' in dlg, sec
    # Appearance (theme, table rows, layout) lives in the dialog, outside the part Demo hides
    assert dlg.index('data-theme-choice="dark"') < dlg.index('id="set-live"')
    assert dlg.index('id="f-tg-token"') > dlg.index('id="set-telegram"') > dlg.index('id="set-live"')


def test_announcements_endpoint_reads_the_chosen_exchange(server):
    base, app = server

    class Data:
        bse_asked: list = []

        def announcements(self, ticker, limit=20):
            return [{"at": "2026-10-16 17:00", "category": "Outcome", "text": "NSE filing"}]

        def bse_announcements(self, ticker, limit=20):
            self.bse_asked.append(ticker)
            if ticker == "NOPE":
                raise LookupError("NOPE was not found on BSE")
            return [{"at": "2026-10-16 18:00", "category": "Board Meeting", "text": "BSE filing"}]

    app._data = Data()
    status, j = _get(base + "/api/announcements?ticker=TATASTEEL&exchange=BSE")
    assert status == 200 and j["exchange"] == "BSE" and j["announcements"][0]["text"] == "BSE filing" and j["error"] is None
    _, j = _get(base + "/api/announcements?ticker=TATASTEEL")
    assert j["exchange"] == "NSE" and j["announcements"][0]["text"] == "NSE filing"
    _, j = _get(base + "/api/announcements?ticker=NOPE&exchange=BSE")
    assert j["announcements"] == [] and "not found on BSE" in j["error"]
    status, _ = _get(base + "/api/announcements")
    assert status == 400


def test_an_empty_bse_list_says_when_bse_refused_the_server(server):
    base, app = server

    class Bse:
        announcements_note = "api: BSEAnnouncementError: BSE announcements API refused this server (403); using the RSS feed"

    class Data:
        bse = Bse()

        def bse_announcements(self, ticker, limit=20):
            return []

    app._data = Data()
    _, j = _get(base + "/api/announcements?ticker=TATASTEEL&exchange=BSE")
    assert j["announcements"] == [] and "refused this server" in j["error"]


def test_demo_limit_orders_wait_fill_or_cancel(two_pages):
    base, app, fake, settings = two_pages
    status, j = _post(base + "/demo/api/order", {"symbol": "SENCO", "side": "buy", "qty": 2, "limit_price": 1,
                                                 "validity": "gtc"})
    assert status == 200 and j["order"]["pending"] is True and j["order"]["status"] == "open"
    oid = j["order"]["id"]
    _, demo = _get(base + "/demo/api/state")
    assert [o["id"] for o in demo["limit_orders"]] == [oid] and "SENCO" not in [p["symbol"] for p in demo["positions"]]
    _, live = _get(base + "/api/state")
    assert live["limit_orders"] == []                                      # practice orders live on the Demo page only
    status, j = _post(base + "/demo/api/order/cancel", {"id": oid})
    assert status == 200 and j["order"]["status"] == "cancelled"
    # a limit already at or better than the price fills now, at the latest price
    status, j = _post(base + "/demo/api/order", {"symbol": "SENCO", "side": "buy", "qty": 2, "limit_price": 1e9})
    assert status == 200 and not j["order"].get("pending") and j["order"]["qty"] == 2
    # a waiting sell needs shares to sell; the Live page cannot cancel practice orders
    status, j = _post(base + "/demo/api/order", {"symbol": "INFY", "side": "sell", "qty": 1, "limit_price": 1e9})
    assert status == 400 and "holds no INFY" in j["error"]
    status, j = _post(base + "/api/order/cancel", {"id": oid})
    assert status == 403
    status, j = _post(base + "/demo/api/order", {"symbol": "SENCO", "side": "buy", "qty": 1, "limit_price": "abc"})
    assert status == 400
    assert fake.writes == []


def test_paper_accounts_tab_lists_all_six_and_the_forward_card_reads_its_own_file(server):
    """The forward card read the first file in state/forward/, and model_niftymidcap150 sorts before niftymidcap150:
    with the model account there it showed the model account. Each account now reads its own file."""
    from datetime import datetime
    from trading_agent.forward import IST, ForwardTest
    base, app = server
    _, pa = _get(base + "/api/paper-accounts")
    assert [a["key"] for a in pa["accounts"]] == ["forward", "model", "resmom", "top10", "brake", "cluster"]
    assert not any(a["started"] for a in pa["accounts"])
    when = lambda: datetime(2026, 10, 19, 16, 0, tzinfo=IST)  # noqa: E731
    prices = {"MID150BEES": 200.0, "A": 100.0, "B": 50.0, "C": 80.0}
    ForwardTest(app.settings.state_dir, top=2, capital=100_000, price_fn=lambda s: prices[s], now=when).run(
        lambda: {"top": [{"symbol": "A"}, {"symbol": "B"}], "eligible": 9})
    ForwardTest(app.settings.state_dir, top=2, capital=500_000, price_fn=lambda s: prices[s], now=when,
                name="model_niftymidcap150").run(lambda: {"top": [{"symbol": "C"}, {"symbol": "B"}], "eligible": 9})
    prices.clear()   # no live prices needed
    _, st = _get(base + "/api/state")
    assert {h["symbol"] for h in st["forward"]["holdings"]} == {"A", "B"} and st["forward"]["capital"] == 100_000
    status, pa = _get(base + "/api/paper-accounts")
    acc = {a["key"]: a for a in pa["accounts"]}
    assert status == 200 and acc["forward"]["started"] and acc["model"]["started"]
    assert {h["symbol"] for h in acc["model"]["holdings"]} == {"C", "B"} and acc["model"]["capital"] == 500_000
    assert acc["model"]["history"][0]["date"] and acc["model"]["value"] is not None and acc["model"]["since"] == "2026-10-19"
    assert not acc["resmom"]["started"] and not acc["top10"]["started"] and acc["top10"]["about"]
    assert not acc["brake"]["started"] and "100-day average" in acc["brake"]["about"]
    assert not acc["cluster"]["started"] and "3 or more insiders" in acc["cluster"]["about"]


def test_paper_accounts_carry_the_nifty_50_and_cash_lines_from_stored_prices(server):
    """The tab makes no network call: the after-close run stores the NIFTYBEES closes, the API turns them into a
    return, a gap and a worst fall over each account's own days, and cash accrues at CASH_RATE_PCT."""
    from datetime import datetime
    from trading_agent import paper_refs
    from trading_agent.forward import IST, ForwardTest
    base, app = server
    prices = {"MID150BEES": 200.0, "A": 100.0, "B": 50.0}
    for day in (19, 22):
        ForwardTest(app.settings.state_dir, top=2, capital=100_000, price_fn=lambda s: prices[s],
                    now=lambda d=day: datetime(2026, 10, d, 16, 0, tzinfo=IST)).run(
            lambda: {"top": [{"symbol": "A"}, {"symbol": "B"}], "eligible": 9})
    _, pa = _get(base + "/api/paper-accounts")
    fwd = next(a for a in pa["accounts"] if a["key"] == "forward")
    assert [r["key"] for r in fwd["refs"]] == ["cash"]                       # nothing stored yet: cash only
    paper_refs.path_for(app.settings.state_dir).write_text(
        json.dumps({"NIFTYBEES": {"2026-10-19": 100.0, "2026-10-20": 96.0, "2026-10-22": 102.0}}), encoding="utf-8")
    _, pa = _get(base + "/api/paper-accounts")
    fwd = next(a for a in pa["accounts"] if a["key"] == "forward")
    refs = {r["key"]: r for r in fwd["refs"]}
    assert refs["nifty50"]["return"] == pytest.approx(0.02) and refs["nifty50"]["max_drawdown"] == pytest.approx(-0.04)
    assert refs["nifty50"]["gap"] == pytest.approx(fwd["strategy_return"] - 0.02)
    assert refs["cash"]["return"] == pytest.approx(1.06 ** (3 / 365) - 1) and refs["cash"]["max_drawdown"] == 0.0
    assert all("refs" not in a for a in pa["accounts"] if not a["started"])  # an account not started has none


def test_the_paper_cards_show_the_nifty_50_and_cash_comparisons():
    html = (Path(__file__).resolve().parent.parent / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    body = html[html.index("function renderPaper("):html.index('$("pa-refresh")')]
    assert "const refLine = a =>" in body and '"Nifty 50"' in body and '"cash"' in body and "${refLine(a)}" in body
    assert "a.refs" in body and "extra context over the same days, not a pass or fail" in body


def test_portfolio_analysis_endpoint_reads_the_loaded_holdings_and_never_groww(server, monkeypatch):
    base, app = server
    assert "Live page" in _get(base + "/api/portfolio-analysis")[1]["message"]            # the Demo page has no Groww portfolio
    app.demo_trades = None                                                                  # now the Live page
    status, j = _get(base + "/api/portfolio-analysis")
    assert status == 200 and j["available"] is False and "not loaded" in j["message"]      # nothing loaded yet
    holdings = [{"symbol": "AAA", "kind": "equity", "value": 600.0, "invested": 500.0, "price": 60.0, "qty": 10},
                {"symbol": "ZZZ", "kind": "equity", "value": 100.0, "invested": 90.0, "price": 10.0, "qty": 10},
                {"symbol": "BOND", "kind": "bond", "value": 1001.0, "invested": 1000.0, "price": 1001.0, "qty": 1}]
    app._my_portfolio = {"linked": True, "at": "2026-11-06T10:00:00+05:30", "holdings": holdings}
    monkeypatch.setattr(app, "_index_members", lambda: [{"symbol": "AAA", "industry": "Information Technology"}])
    monkeypatch.setattr(app, "_cap_classes", lambda: {"AAA": "large"})
    status, j = _get(base + "/api/portfolio-analysis")
    assert status == 200 and j["available"] is True and j["holdings"] == 3 and j["stocks"] == 2
    assert [a["name"] for a in j["asset"]] == ["Stocks", "Debt"] and j["asset"][1]["current"] == 1001.0
    assert {c["name"]: c["count"] for c in j["cap"]} == {"Large cap": 1, "Mid cap": 0, "Small cap": 0, "Other": 1}
    assert [x["name"] for x in j["sector"]] == ["Information Technology", "Others"] and j["as_of"] == "2026-11-06T10:00:00+05:30"
    app._my_portfolio = {"linked": True, "error": "Groww said no"}
    assert "Groww said no" in _get(base + "/api/portfolio-analysis")[1]["message"]
    app._my_portfolio = {"linked": True, "holdings": []}
    assert "No holdings" in _get(base + "/api/portfolio-analysis")[1]["message"]


def test_cap_classes_are_read_from_three_nse_lists_and_kept_only_when_all_loaded(server, monkeypatch):
    import trading_agent.screen as screen
    base, app = server
    lists = {"NIFTY100": ["AAA"], "NIFTYMIDCAP150": ["CCC"], "NIFTYSMALLCAP250": ["EEE"]}
    calls = []

    def fake(name, session=None):
        calls.append(name)
        if name not in lists:
            raise ValueError(name)
        return [{"symbol": s, "name": s, "industry": ""} for s in lists[name]]
    monkeypatch.setattr(screen, "load_universe", fake)
    assert app._cap_classes() == {"AAA": "large", "CCC": "mid", "EEE": "small"} and len(calls) == 3
    app._cap_classes()
    assert len(calls) == 3                                                                   # kept for 12 hours
    app._caps_cache = None
    lists.pop("NIFTYMIDCAP150")
    assert app._cap_classes() == {"AAA": "large", "EEE": "small"}                            # a failed list is skipped...
    assert app._caps_cache is None                                                           # ...and not remembered


def test_portfolio_news_gives_the_newest_headline_per_holding_with_its_change_today(server, monkeypatch):
    base, app = server
    app._my_portfolio = {"linked": True, "holdings": [{"symbol": s, "price": p, "exchange": "NSE"} for s, p in
                         (("AAA", 102.0), ("BBB", 50.0), ("CCC", 10.0), ("DDD", 5.0), ("EEE", 5.0), ("FFF", 5.0))]}
    items = [{"symbol": "AAA", "title": "Newest AAA", "tag": "positive", "source": "Src", "time_ist": "10:00", "link": "https://x/1"},
             {"symbol": "AAA", "title": "Older AAA", "tag": "neutral", "source": "Src", "time_ist": "09:00", "link": ""}] \
        + [{"symbol": s, "title": f"{s} news", "tag": "negative", "source": "S", "time_ist": "08:00", "link": ""} for s in ("BBB", "CCC", "DDD", "EEE", "FFF")]
    monkeypatch.setattr(app, "_news_today", lambda scope, ticker: {"items": items, "note": None, "as_of": "t"})
    monkeypatch.setattr(app, "_ohlc", lambda sym, span="5y": ([{"close": 90.0}, {"close": 100.0}, {"close": 101.0}], None))
    status, j = _get(base + "/api/portfolio-news")
    assert status == 200 and [i["symbol"] for i in j["items"]] == ["AAA", "BBB", "CCC", "DDD", "EEE"]   # one each, five at most
    assert j["items"][0]["title"] == "Newest AAA" and j["items"][0]["link"] == "https://x/1"
    assert j["items"][0]["change_pct"] == pytest.approx(102.0 / 100.0 - 1.0)             # the price against the close before the latest bar
    monkeypatch.setattr(app, "_ohlc", lambda sym, span="5y": (None, "no data"))
    app._news_cache.clear()
    assert all(i["change_pct"] is None for i in _get(base + "/api/portfolio-news")[1]["items"])


def test_news_links_are_only_http_or_https(server, monkeypatch):
    base, app = server
    from datetime import datetime, timedelta
    from trading_agent.timezones import IST
    now = datetime(2026, 12, 14, 12, 0, tzinfo=IST)           # fixed noon: the items cannot fall on different days
    monkeypatch.setattr(app, "_now_dt", lambda: now)

    class Svc:
        def for_symbol(self, sym, name=None, background=False):
            return {"items": [{"title": "t", "link": "javascript:alert(1)", "source": "s", "sentiment": "positive",
                               "published": (now - timedelta(minutes=5)).isoformat()},
                              {"title": "u", "link": "https://example.com/a", "source": "s", "sentiment": "bogus",
                               "published": (now - timedelta(minutes=10)).isoformat()}]}
    app.demo_trades = None                                                                  # the Demo page has no news service
    app._news = Svc()
    monkeypatch.setattr(app, "_held_symbols", lambda: {"AAA"})
    monkeypatch.setattr(app, "_screener_names", lambda symbols: {})
    out = app._news_today("portfolio", None)
    assert [i["link"] for i in out["items"]] == ["", "https://example.com/a"]
    assert [i["tag"] for i in out["items"]] == ["positive", "neutral"]                       # an unknown tag reads as neutral


def test_the_analysis_card_is_on_the_holdings_tab_and_hidden_off_the_live_page():
    html = (Path(__file__).resolve().parent.parent / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    assert 'id="an-card"' in html and html.index('id="mp-card"') < html.index('id="an-card"') < html.index('id="ws-deals"') and 'id="an-card" data-anchor="analysis"' in html
    for needle in ('id="an-asset"', 'id="an-cap"', 'id="an-sector"', 'id="an-news"', 'data-basis="current"', 'data-basis="invested"'):
        assert needle in html, needle
    body = html[html.index("let AN = null"):html.index('$("mp-refresh").addEventListener')]
    assert '"/api/portfolio-analysis"' in body and '"/api/portfolio-news"' in body and 'MODE === "demo"' in body
    assert 'localStorage.getItem("an-basis")' in body and "target=\"_blank\" rel=\"noopener noreferrer\"" in body
    assert "loadAnalysis(!!force)" in html[html.index("function renderMyPortfolio"):][:400]


def test_the_dashboard_keeps_a_finished_month_and_a_plain_read_does_not(server, monkeypatch):
    from datetime import date

    from tests import test_monthly_report as t
    from trading_agent import groww_reports as gr
    from trading_agent import monthly_report as mr
    base, app = server
    monkeypatch.setattr(mr, "today_ist", lambda: t.TODAY)
    app.demo_trades = None
    app.prices = t._Prices()
    monkeypatch.setattr("trading_agent.report_analysis.BENCHMARKS", (("NIFTYBEES", "Nifty 50"),))
    gr.save(app.settings.state_dir, "pnl", t.PART_SOLD)
    assert app.groww_reports()["monthly"]["state"] == "ready" and mr.load_months(app.settings.state_dir) == {}   # the phone bridge's way in
    assert _get(base + "/api/groww-reports")[1]["monthly"]["month_end"] is True
    assert list(mr.load_months(app.settings.state_dir)) == ["2027-01"]
    monkeypatch.setattr(mr, "today_ist", lambda: date(2027, 3, 1))                # a new month: the answer kept for 15 minutes is not reused
    late = _get(base + "/api/groww-reports")[1]["monthly"]
    assert late["state"] == "waiting" and "28 Feb 2027" in late["why"][0] and late["last"]["to"] == "2027-01-31"


def test_groww_reports_are_imported_summarised_and_cached(server, monkeypatch):
    import base64
    from tests.test_groww_reports import DIV_TEXT, PNL_ROWS, make_xlsx
    from trading_agent import groww_reports as gr
    base, app = server
    b64 = lambda b: base64.b64encode(b).decode()  # noqa: E731
    xlsx = make_xlsx({"Trade Level": PNL_ROWS})
    app.demo_trades = None                                                                  # a Live app, with its own Demo child
    with pytest.raises(PermissionError, match="Live page"):
        app.demo.import_groww_report("a.xlsx", b64(xlsx))                                   # the Demo page has no Groww reports
    app.demo_trades = []
    assert _get(base + "/api/groww-reports")[1] == {"dividends": None, "pnl": None, "returns": None, "skipped": [], "monthly": None}
    status, j = _post(base + "/api/groww-report", {"name": "pnl.xlsx", "data": b64(xlsx)})
    assert status == 200 and j == {"ok": True, "kind": "pnl", "lots": 4, "realised": 1210.0, "unrealised": 200.0}
    monkeypatch.setattr(gr, "parse_dividend_pdf", lambda data: gr.parse_dividend_text(DIV_TEXT))
    status, j = _post(base + "/api/groww-report", {"name": "div.pdf", "data": b64(b"%PDF-1.4 stand-in")})
    assert status == 200 and j == {"ok": True, "kind": "dividends", "rows": 3, "total": 12985.5, "check": True}
    status, j = _post(base + "/api/groww-report", {"name": "x", "data": "***not base64***"})
    assert status == 400 and "did not arrive intact" in j["error"]
    status, j = _post(base + "/api/groww-report", {"name": "notes.txt", "data": b64(b"hello")})
    assert status == 400 and j["error"].startswith("notes.txt: ") and "Dividend Report" in j["error"]
    assert gr.load(app.settings.state_dir)["pnl"]["realised"][0]["name"] == "ALPHA INDUSTRIES LTD."   # saved as rows

    calls = []

    class Prices:
        def history(self, sym, rng):
            calls.append(sym)
            if sym != "NIFTYBEES":
                raise RuntimeError("no data")
            return [{"date": d, "close": 100.0, "adj_close": 100.0} for d in ("2024-12-01", "2025-06-01", "2026-11-05")]
    monkeypatch.setattr(app, "prices", Prices())
    status, j = _get(base + "/api/groww-reports")
    assert status == 200 and j["dividends"]["total"] == 12985.5 and j["dividends"]["quarters"][-1]["amount"] == 12500.0
    assert j["pnl"]["realised"] == 1210.0 and [x["name"] for x in j["pnl"]["split"]] == ["Over a year", "Under a year", "Intraday"]
    assert j["returns"]["available"] and [b["symbol"] for b in j["returns"]["benchmarks"]] == ["NIFTYBEES"]
    assert j["skipped"] == ["Nifty Midcap 150", "Nifty Smallcap 250"]                      # named, not silently dropped
    n = len(calls)
    _get(base + "/api/groww-reports")
    assert len(calls) == n                                                                     # kept 15 minutes
    _post(base + "/api/groww-report", {"name": "pnl.xlsx", "data": b64(xlsx)})
    _get(base + "/api/groww-reports")
    assert len(calls) > n                                                                      # a new import drops it


def test_a_report_may_be_bigger_than_an_ordinary_post_but_only_on_its_own_endpoint(server):
    import base64
    base, app = server
    big = {"name": "x", "data": base64.b64encode(b"0" * 100_000).decode()}                    # ~133 KB of JSON
    status, j = _post(base + "/api/groww-report", big)
    assert status == 400 and "Dividend Report" in j["error"]                                  # read, then refused as not a report
    status, j = _post(base + "/api/ask", {"text": "x" * 70_000})
    assert status == 413


def test_the_groww_report_command_imports_files_and_says_what_it_found(tmp_path, monkeypatch, capsys, settings):
    from types import SimpleNamespace
    from tests.test_groww_reports import PNL_ROWS, make_xlsx
    from trading_agent import cli
    from trading_agent import groww_reports as gr
    f = tmp_path / "pnl.xlsx"
    f.write_bytes(make_xlsx({"Trade Level": PNL_ROWS}))
    bad = tmp_path / "bad.txt"
    bad.write_text("hello")
    monkeypatch.setattr(cli, "_settings", lambda args: settings)
    assert cli.cmd_groww_report(SimpleNamespace(files=[str(f), str(bad), str(tmp_path / "missing.pdf")])) == 1
    out = capsys.readouterr().out
    assert "3 realised and 1 held lots, realised 1,210.00, unrealised 200.00, charges 39.10" in out and "bad.txt: send Groww" in out
    assert "missing.pdf" in out and gr.load(settings.state_dir)["pnl"]["charges_total"] == 39.1


def test_the_card_has_the_returns_dividends_and_profit_blocks_and_an_import_that_only_posts_a_report():
    html = (Path(__file__).resolve().parent.parent / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    for needle in ('id="an-import"', 'id="an-file"', 'id="an-ret"', 'id="an-div"', 'id="an-pnl"', 'accept=".pdf,.xlsx'):
        assert needle in html, needle
    reads = html[html.index("let AN = null"):html.index('$("mp-refresh").addEventListener')]
    assert 'api("/api/groww-reports")' in reads and "POST" not in reads and "/api/groww-report\"," not in reads    # the read block only reads
    imp = html[html.index("async function anImport"):html.index("function renderFriction")]
    assert imp.count("api(") == 1 and 'api("/api/groww-report", {name: f.name, data: btoa(bin)})' in imp and "3 * 1024 * 1024" in imp


def test_order_forms_show_a_live_price_line_from_the_read_only_lookup():
    ui = Path(__file__).resolve().parent.parent / "trading_agent" / "ui"
    index, replay_js = (ui / "index.html").read_text(encoding="utf-8"), (ui / "replay.js").read_text(encoding="utf-8")
    common, replay_html = (ui / "common.js").read_text(encoding="utf-8"), (ui / "replay.html").read_text(encoding="utf-8")
    assert 'id="tk-price"' in index and 'id="ro-price"' in replay_html
    assert 'TA.priceLine($("tk-price")' in index and '"/api/lookup?ticker="' in index and "tkPx.update(s, true)" in index
    assert 'TA.priceLine($("ro-price")' in replay_js and "/lookup?ticker=" in replay_js and "roPx.update(" in replay_js
    assert "400" in common[common.index("function priceLine"):] and "seq++" in common and "no price for" in common
    assert "placeholder = p != null" in index and "a share" in index


def test_practice_card_lists_stop_loss_sales():
    ui = Path(__file__).resolve().parent.parent / "trading_agent" / "ui"
    index = (ui / "index.html").read_text(encoding="utf-8")
    assert 'id="stop-sold"' in index and "function renderStopSold" in index and "renderStopSold();" in index
    body = index[index.index("function renderStopSold"):]
    assert "Sold by stop-loss" in body[:2500] and "S.stop_sells" in body[:400] and 'MODE !== "demo"' in body[:400]
    assert "paper · sold by stop-loss" in index


def test_live_holdings_show_quantity_and_buy_price_and_the_stock_page_separates_groww_from_practice():
    ui = Path(__file__).resolve().parent.parent / "trading_agent" / "ui"
    index, sp, css = (ui / "index.html").read_text(encoding="utf-8"), (ui / "stockpage.js").read_text(encoding="utf-8"), (ui / "nocturne.css").read_text(encoding="utf-8")
    assert '<th class="num hold-col">Shares</th><th class="num hold-col">Buy price</th>' in index
    assert 'class="num nowrap hold-col">${h.qty != null ? esc(h.qty) : "n/a"}' in index and "h.avg_price != null ? inr(h.avg_price, 2) : \"n/a\"" in index
    # the phone card's second line is its own element (not .l2, which the compact-rows setting hides): shares x buy price, share %, invested
    assert 'class="hold-line"' in index and "invested <span class=\"n\">" in index and 'h.kind === "bond" ? "units"' in index
    assert ".stock-cell > .l2 { display: none; }" in css
    # the last phone block lays the card out on one grid (a | free middle | c) so nothing can overlap
    tail = css[css.rindex("Holding cards on a phone: one grid"):]
    assert "grid-template-columns: auto minmax(0, 1fr) auto" in tail and "td.spark-col { grid-column: 2; grid-row: 4;" in tail
    assert ".stock-cell > .hold-line { display: block; grid-column: 1 / 3; grid-row: 3;" in tail and "td.num:nth-child(6) { grid-column: 3; grid-row: 3;" in tail
    assert "container-type: inline-size" in tail and "@container (max-width: 69px)" in tail and 'data-density="compact"] #mp-card #mp-rows td.num:nth-child(8) .l2' in tail
    assert ".mp-table .hold-line { display: none; }" in css and "td.hold-col" in css and "hold-l2" not in index + css
    assert "MPCOLS = MODE === \"demo\" ? 8 : 9" in index
    assert "const bareCode" in index and "if(MODE === \"demo\") return null" in index
    # the label reads "Your Groww holding (read-only)": stockpage.js never names the broker (its no-order safety test bans
    # the word), the dashboard passes the name in
    assert "Your ${broker} holding (read-only)" in sp and 'brokerName: "Groww"' in index
    assert "Practice account" in sp and "You own <b>" in sp
    assert sp.index("Your ${broker} holding (read-only)") < sp.index('block("Practice account"')   # the real position comes first


# ---- installable app: manifest, service worker, icons ----
def _raw(url, headers=None):
    req = urllib.request.Request(url, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()


def test_manifest_is_valid_and_its_icons_are_real_pngs(server):
    import struct
    base, app = server
    status, h, body = _raw(base + "/manifest.webmanifest")
    assert status == 200 and h["Content-Type"] == "application/manifest+json" and "no-cache" in h["Cache-Control"]
    m = json.loads(body)
    assert m["name"] == "Trading Agent" and m["short_name"] == "Trading" and m["display"] == "standalone"
    assert m["start_url"] == "/" and m["scope"] == "/" and m["orientation"] == "any"
    assert m["background_color"] == m["theme_color"] == "#161826"
    sizes = {(i["sizes"], i["purpose"]) for i in m["icons"]}
    assert {("192x192", "any"), ("512x512", "any"), ("512x512", "maskable")} <= sizes
    for icon in m["icons"]:
        st, ih, png = _raw(base + icon["src"])
        w, ht = struct.unpack(">II", png[16:24])
        assert st == 200 and ih["Content-Type"] == "image/png" and png[:8] == b"\x89PNG\r\n\x1a\n" and f"{w}x{ht}" == icon["sizes"]
        assert "max-age" in ih["Cache-Control"]
    st, ih, png = _raw(base + "/icons/apple-touch-icon.png")
    assert st == 200 and struct.unpack(">II", png[16:24]) == (180, 180)


def test_service_worker_headers_and_it_never_touches_the_api(server):
    base, app = server
    status, h, body = _raw(base + "/sw.js")
    assert status == 200 and h["Content-Type"].startswith("text/javascript") and h["Service-Worker-Allowed"] == "/" and "no-cache" in h["Cache-Control"]
    js = body.decode()
    assert r'const API = /^\/(demo\/|replay\/)?api\//;' in js
    assert "if (API.test(url.pathname)) return;" in js                  # the API branch returns before any respondWith
    assert js.index("API.test(url.pathname)") < js.index("event.respondWith(")
    assert 'req.method !== "GET"' in js and "Trading Agent is offline" in js and "Check that Tailscale is connected" in js
    assert js.count("api") == 2 and "cache.put" in js            # "api" only in the pass-through regex, its test and a comment; stored files are static only


def test_every_page_links_the_manifest_and_theme_colour(server):
    base, app = server
    for page in ("/", "/demo", "/replay", "/screener"):
        _, _, body = _raw(base + page)
        html = body.decode()
        for needle in ('<link rel="manifest" href="/manifest.webmanifest">', '<meta name="theme-color" content="#161826">', 'rel="apple-touch-icon"',
                       'name="apple-mobile-web-app-capable"', "viewport-fit=cover"):
            assert needle in html, (page, needle)


def test_install_files_follow_the_host_check_and_the_api_guards_are_unchanged(server):
    base, app = server
    for path in ("/manifest.webmanifest", "/sw.js", "/icons/icon-192.png"):
        status, _, _ = _raw(base + path, {"Host": "evil.example"})
        assert status == 421, path                                       # a foreign Host is refused for these too
        status, _, _ = _raw(base + path, {"Sec-Fetch-Site": "same-origin"})
        assert status == 200, path
    app.settings.allowed_hosts = ["trading-agent.tail2f4b4a.ts.net:8443"]
    assert _raw(base + "/manifest.webmanifest", {"Host": "trading-agent.tail2f4b4a.ts.net:8443"})[0] == 200
    assert _raw(base + "/api/state", {"Sec-Fetch-Site": "cross-site"})[0] == 403          # the API guard is as before
    assert _raw(base + "/api/state", {"Host": "evil.example"})[0] == 421


def test_every_long_running_tool_uses_the_loader_and_shows_elapsed_time():
    ui = Path(__file__).resolve().parent.parent / "trading_agent" / "ui"
    index, common = (ui / "index.html").read_text(encoding="utf-8"), (ui / "common.js").read_text(encoding="utf-8")
    replay, screener, css = (ui / "replay.js").read_text(encoding="utf-8"), (ui / "screener.js").read_text(encoding="utf-8"), (ui / "nocturne.css").read_text(encoding="utf-8")
    for kind, btn in (("backtest", "bt-run"), ("screen", "sc-run"), ("factor_backtest", "fb-run"), ("signal_lab", "sl-run")):
        assert f'{kind}: {{btn: "{btn}"' in index.replace("\n", " ").replace("  ", " ") or f'btn: "{btn}"' in index
        assert f'toolCtl("{kind}").start(TOOLS.{kind}.msg)' in index and f'toolCtl("{kind}").refuse(j.message)' in index
    assert "toolCtl(j.kind).progress(j.message || t.msg" in index and "toolRan(kind, j)" in index and "TA.loader.tool($(id)).locked" in index
    assert "TA.loader.tool(b, $(\"tools\"))" in replay and "ctl.finish(done.ok !== false" in replay
    assert 'TA.loader.progress($("sc-status")' in screener and '"loading"' in screener and "TA.loader.clearProgress($(\"sc-status\")" in screener
    assert "const mmss = " in common and "setInterval(tick, 1000)" in common and "isConnected" not in common
    assert ".ld-prog" in css and "button.ld-fail" in css and "animation: ld-in" in css


def test_the_elapsed_formatter_gives_minutes_and_seconds():
    import re
    import subprocess
    from pathlib import Path as P
    common = (P(__file__).resolve().parent.parent / "trading_agent" / "ui" / "common.js").read_text(encoding="utf-8")
    fn = re.search(r"const mmss = [^\n]+", common).group(0)
    js = fn + '; console.log(JSON.stringify([mmss(0), mmss(5), mmss(42), mmss(60), mmss(125.9), mmss(3599), mmss(-4), mmss("x")]))'
    out = subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True).stdout
    assert json.loads(out) == ["0:00", "0:05", "0:42", "1:00", "2:05", "59:59", "0:00", "0:00"]


# --------------------------------------------------------------------------- #
# 22 Oct 2026: security headers on every answer; deals served stale while a background fetch refreshes them
# --------------------------------------------------------------------------- #
def test_every_answer_carries_the_security_headers(server):
    base, _ = server
    for path in ("/", "/api/state", "/static/common.js", "/screener"):
        with urllib.request.urlopen(base + path, timeout=30) as r:
            h = r.headers
            assert h["X-Content-Type-Options"] == "nosniff" and h["X-Frame-Options"] == "DENY", path
            assert h["Referrer-Policy"] == "same-origin", path
    try:
        urllib.request.urlopen(base + "/api/no-such-thing", timeout=30)
    except urllib.error.HTTPError as e:
        assert e.headers["X-Frame-Options"] == "DENY"        # an error answer too
    else:  # pragma: no cover - the route table may answer 200 with an error body
        pass


class _CountingData(_FakeData):
    def __init__(self, trades):
        super().__init__(trades)
        self.calls, self.fail = 0, False
        self.hold = None   # an Event: while it is set up and not set, a fetch waits (so a test can look at the stale list before the refresh lands)

    def trades_for_investor(self, investor, source, **kw):
        self.calls += 1
        if self.hold is not None:
            self.hold.wait(10)
        if self.fail:
            raise RuntimeError("BSE refused")
        return self.trades


def _settle(app, seconds=5.0):
    """Wait for the background deal fetch to finish."""
    t0 = time.time()
    while app._deals_refreshing and time.time() - t0 < seconds:
        time.sleep(0.02)
    assert not app._deals_refreshing


def test_stale_deals_are_served_at_once_and_refreshed_behind_the_page(settings, sample_rows):
    from trading_agent import ui as ui_mod
    settings.market = "in"
    trades = filter_by_investor([_norm_congress(r) for r in sample_rows], "Nancy Pelosi")
    data = _CountingData(trades)
    pb = LocalPaperBroker(settings.state_dir / "pb.json", starting_cash=100_000, price_fn=lambda s: 100.0)
    app = App(settings, broker=pb, data=data, dotenv=None)
    assert len(app.deals()) == 3 and data.calls >= 1 and app._deals_error is None   # the first look fetches, in line
    first = data.calls
    assert app.deals() is not None and data.calls == first                            # fresh: no fetch

    data.trades = trades[:1]
    app._deals_at = time.time() - ui_mod.DEALS_TTL_SECONDS - 1                      # stale
    data.hold = threading.Event()                                                    # the refresh runs behind the page but cannot land before the stale list has been looked at
    assert len(app.deals()) == 3                                                     # the old list, at once (the refresh is held back, so this does not depend on timing)
    data.hold.set()
    _settle(app)
    assert data.calls > first and len(app.deals()) == 1                             # the background fetch landed

    data.fail = True
    before = data.calls
    app._deals_at = time.time() - ui_mod.DEALS_TTL_SECONDS - 1
    assert len(app.deals()) == 1                                                     # stale again: the last list
    _settle(app)
    assert data.calls > before and "BSE refused" in (app._deals_error or "")
    retry_in = ui_mod.DEALS_TTL_SECONDS - (time.time() - app._deals_at)
    assert 0 < retry_in <= ui_mod.DEALS_RETRY_SECONDS + 1                            # tried again in a minute, not now
    after = data.calls
    assert len(app.deals()) == 1 and data.calls == after                             # no fetch inside the minute

    data.fail = False
    data.trades = trades[:2]
    assert len(app.deals(refresh=True)) == 2 and app._deals_error is None            # an explicit refresh waits for it


def _trade_rows():
    """A closed ABC trade (bought 4 Nov, sold by a trailing stop on 10 Nov), an open NOPE lot that has no price history, newest first."""
    def row(i, sym, side, px, at, **kw):
        return {"id": i, "symbol": sym, "side": side, "qty": 10, "filled_avg_price": px, "notional": 10 * px, "fees": 1.0, "status": "filled", "filled_at": at, "at": at, **kw}
    return [row("n1", "NOPE", "buy", 50.0, "2026-11-05T05:30:00+00:00"),
            row("s1", "ABC", "sell", 102.0, "2026-11-10T08:30:00+00:00", stop_hit=True, stop_type="trailing", stop_level=101.0),
            row("b1", "ABC", "buy", 100.0, "2026-11-04T05:30:00+00:00")]


def _abc_bars():
    return [{"date": d, "low": lo, "close": c, "high": c + 2, "open": c} for d, lo, c in
            (("2026-11-03", 97.0, 99.0), ("2026-11-04", 96.0, 100.0), ("2026-11-05", 94.0, 96.0), ("2026-11-06", 90.0, 95.0),
             ("2026-11-09", 93.0, 97.0), ("2026-11-10", 99.0, 104.0))]


def test_the_state_carries_why_and_how_each_trade_ended_and_the_worst_dip_comes_from_its_own_endpoint(server, monkeypatch):
    from trading_agent.state import State
    base, app = server
    rows = _trade_rows()
    monkeypatch.setattr(app, "orders", lambda limit=50: rows[:limit])
    st = State(app.settings.state_dir / "state.json")
    st.data["recommendations"] = [{"at": "2026-11-03T09:00:00+00:00", "action": "buy", "ticker": "ABC", "headline": "Promoter bought ABC", "confidence": "high"}]
    st.save()
    status, snap = _get(base + "/api/state")
    by_key = {t["key"]: t for t in snap["trade_view"]["trades"]}
    closed = by_key["closed:s1"]
    assert closed["why"]["text"] == "Recommended 3 Nov: Promoter bought ABC" and closed["exit"]["text"] == "Trailing stop-loss at 101.00"
    assert by_key["open:n1"]["why"]["kind"] == "own" and by_key["open:n1"]["exit"] is None

    calls = []

    def ohlc(sym, range_="1y", ttl=None):
        calls.append(sym)
        if sym != "ABC":
            raise LookupError("no history")
        return _abc_bars()
    monkeypatch.setattr(app.prices, "history_ohlc", ohlc, raising=False)
    status, j = _get(base + "/api/trade-worst")
    assert status == 200 and j["worst"]["closed:s1"] == {"ok": True, "px": 90.0, "pct": -10.0, "on": "2026-11-06", "never": False}
    assert j["worst"]["open:n1"] == {"ok": False, "why": "no price history for this stock"}
    assert sorted(calls) == ["ABC", "NOPE"]
    _get(base + "/api/trade-worst")
    assert len(calls) == 2                                     # the second answer came from the five-minute cache
    rows.insert(0, {**rows[0], "id": "n2", "at": "2026-11-11T05:30:00+00:00"})   # a new order: asked again
    _get(base + "/api/trade-worst")
    assert len(calls) == 4


def test_the_worst_dip_looks_up_a_bounded_number_of_stocks_and_never_errors(server, monkeypatch):
    base, app = server
    rows = _trade_rows()
    monkeypatch.setattr(app, "orders", lambda limit=50: rows[:limit])
    monkeypatch.setattr(App, "TRADE_WORST_MAX_SYMBOLS", 1)
    calls = []
    monkeypatch.setattr(app.prices, "history_ohlc", lambda sym, range_="1y", ttl=None: calls.append(sym) or _abc_bars(), raising=False)
    status, j = _get(base + "/api/trade-worst")
    assert status == 200 and calls == ["ABC"] and list(j["worst"]) == ["closed:s1"]      # newest trade first: only its stock was looked up
    monkeypatch.setattr(app, "orders", lambda limit=50: [])
    status, j = _get(base + "/api/trade-worst")
    assert status == 200 and j["worst"] == {}


def test_the_order_history_shows_the_notes_and_asks_for_the_worst_dip_after_it_has_drawn():
    html = (Path(__file__).resolve().parent.parent / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    body = html[html.index("// ---- notes on each trade"):html.index("function renderScreen(")]
    assert "<b>Why</b>" in body and "<b>Worst dip</b>" in body and "<b>Exit</b>" in body
    assert 'api("/api/trade-worst")' in body and "loadTradeWorst();" in body and "TW[t.key]" in body
    assert "<th>Notes</th>" in html and 'id="orders-notes-foot"' in html and "tradeNotes(t)" in body
    assert "never below your buy price" in body and "information only" in html.lower()


def test_dismissed_recommendations_leave_the_list_and_wait_in_a_closed_section():
    html = (Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    body = html[html.index("function renderRecs()"):][:3600]
    assert "openRecs = S.recommendations.filter(r => !r.dismissed)" in body and "goneRecs" in body
    assert "openRecs.map(" in body and 'class="rec-dismissed"' in body and "Dismissed (${goneRecs.length})" in body
    assert "S.recommendations.map(" not in body                      # the dimmed-in-place list is gone


def test_a_dismissed_recommendation_can_be_restored(server):
    base, app = server
    from trading_agent.state import State
    st = State(app.settings.state_dir / "state.json")
    st.record_recommendation({"action": "watch", "ticker": "AJMERA", "headline": "h", "rationale": "r", "confidence": "medium",
                              "suggested_notional_usd": 0})
    st.save()
    assert _post(base + "/api/dismiss", {"index": 0}) == (200, {"ok": True})
    assert _get(base + "/api/state")[1]["recommendations"][0].get("dismissed") is True
    assert _post(base + "/api/restore", {"index": 0}) == (200, {"ok": True})
    assert not _get(base + "/api/state")[1]["recommendations"][0].get("dismissed")
    assert _post(base + "/api/restore", {"index": 0}) == (200, {"ok": False})       # nothing dismissed there now
    assert _post(base + "/api/restore", {"index": 99}) == (200, {"ok": False})
    html = (Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    assert 'data-restore="${r.index}"' in html and 'api("/api/restore"' in html


# -- the typed word for automatic trading while real Groww orders are on --------------------------------------------
REAL_ORDERS_REFUSAL = ("Real Groww orders are switched on, so this would let the agent place real orders by itself. "
                       "Type REAL to confirm, or keep Recommendations only.")
LIVE_ENV = "MARKET=in\nGROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE={auto}\n"


def _live_env(app, auto="false", text=None):
    """A saved .env with real Groww orders on (a token and GROWW_LIVE_ORDERS), the memory matching it."""
    s = app.settings
    s.market, s.broker, s.groww_live_orders, s.auto_trade = "in", "groww", True, auto == "true"
    env = s.state_dir / ".env"
    env.parent.mkdir(parents=True, exist_ok=True)
    env.write_text(text if text is not None else LIVE_ENV.format(auto=auto), encoding="utf-8")
    return env


def _env_text(path):
    return path.read_text() if path.exists() else ""


def _watch_would_load(env, monkeypatch):
    """What a restarted watch builds from the file, with the process environment cleared so nothing masks the file."""
    from trading_agent.config import armed, decode_dotenv, load_settings, parse_dotenv
    for name in ("AUTO_TRADE", "GROWW_LIVE_ORDERS", "BROKER", "GROWW_ACCESS_TOKEN", "GROWW_API_KEY", "GROWW_API_SECRET",
                 "GROWW_TOTP_SECRET", "ALPACA_API_KEY_ID", "ALPACA_API_SECRET_KEY", "MARKET", "STATE_DIR",
                 "PAPER_STARTING_CASH", "DIGEST_WRITER", "BSE_DEALS", "PRICE_BAND_FILTER"):   # a failed load leaves its names set
        monkeypatch.setenv(name, "x")
        monkeypatch.delenv(name)
    s = load_settings(dotenv=env)
    on = bool(s.auto_trade and s.groww_live_orders and s.use_groww)
    assert armed(parse_dotenv(decode_dotenv(env.read_bytes())).get) is on
    return on


def test_auto_trade_needs_the_word_when_real_orders_are_on(server, monkeypatch):
    base, app = server
    env = _live_env(app)
    before = _env_text(env)
    for word in (None, "real", " REAL", "REAL ", "", 1, True):
        body = {"auto_trade": True} if word is None else {"auto_trade": True, "confirm_real": word}
        status, j = _post(base + "/api/settings", body)
        assert status == 400 and j["error"] == REAL_ORDERS_REFUSAL, word
        assert app.settings.auto_trade is False and _env_text(env) == before
    for truthy in ("true", 1, "on"):   # the other spellings of "on" are held to the same rule
        status, j = _post(base + "/api/settings", {"auto_trade": truthy})
        assert status == 400 and j["error"] == REAL_ORDERS_REFUSAL
        assert app.settings.auto_trade is False
    assert _watch_would_load(env, monkeypatch) is False
    status, j = _post(base + "/api/settings", {"auto_trade": True, "confirm_real": "REAL"})
    assert status == 200 and j["applied"] == {"AUTO_TRADE": "true"}
    assert app.settings.auto_trade is True and _watch_would_load(env, monkeypatch) is True
    assert "confirm_real" not in _env_text(env).lower() and "REAL" not in _env_text(env).replace("AUTO_TRADE", "")


def test_a_refused_auto_trade_change_saves_nothing_else(server):
    base, app = server
    env = _live_env(app)
    before_env, before_names = _env_text(env), list(app.settings.investors)
    status, j = _post(base + "/api/settings", {"auto_trade": True, "watch_investors": ["SOMEONE NEW"],
                                               "bse_deals": False})
    assert status == 400 and j["error"] == REAL_ORDERS_REFUSAL
    assert list(app.settings.investors) == before_names and app.settings.auto_trade is False
    assert _env_text(env) == before_env


def test_auto_trade_needs_no_word_when_real_orders_are_off(server):
    base, app = server
    _live_env(app, text="MARKET=in\nGROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=false\n")
    status, j = _post(base + "/api/settings", {"auto_trade": True})
    assert status == 200 and j["applied"] == {"AUTO_TRADE": "true"} and app.settings.auto_trade is True
    _live_env(app, text="MARKET=in\nGROWW_LIVE_ORDERS=true\n")   # live flag set, but no Groww login: the local broker
    status, _ = _post(base + "/api/settings", {"auto_trade": True})
    assert status == 200 and app.settings.auto_trade is True


def test_a_market_change_in_the_same_request_does_not_skip_the_word(server):
    base, app = server
    env = _live_env(app)
    before = _env_text(env)
    status, j = _post(base + "/api/settings", {"auto_trade": True, "market": "us"})
    assert status == 400 and j["error"] == REAL_ORDERS_REFUSAL
    assert app.settings.market == "in" and app.settings.auto_trade is False and _env_text(env) == before


SEQUENCES = {   # each step is a request; the last number is the step that arms real trading
    "us_then_on_then_in": ([{"market": "us"}, {"auto_trade": True}, {"market": "in"}], 1),
    "on_with_us_then_in": ([{"auto_trade": True, "market": "us"}, {"market": "in"}], 0),
    "us_in_then_on": ([{"market": "us"}, {"market": "in"}, {"auto_trade": True}], 2),
}


@pytest.mark.parametrize("name", sorted(SEQUENCES))
def test_no_sequence_of_requests_arms_real_trading_without_the_word(server, monkeypatch, name):
    base, app = server
    steps, arming = SEQUENCES[name]
    env = _live_env(app)
    def off(step):   # a move to market us is a safeguard off (stage 9): it carries OFF; REAL is judged as before
        return dict(step, confirm_off="OFF") if step.get("market") == "us" else step
    for i, step in enumerate(steps):
        before = _env_text(env)
        status, j = _post(base + "/api/settings", off(step))
        if i == arming:
            assert status == 400 and j["error"] == REAL_ORDERS_REFUSAL and _env_text(env) == before
        else:
            assert status == 200, (i, j)
        assert _watch_would_load(env, monkeypatch) is False
    # the same steps with the word from the arming request on (once armed, every save needs it): the file ends armed
    env = _live_env(app)
    app.settings.market = "in"
    for i, step in enumerate(steps):
        body = dict(step, confirm_real="REAL") if i >= arming else step
        status, j = _post(base + "/api/settings", off(body))
        assert status == 200, (i, j)
    assert _watch_would_load(env, monkeypatch) is True


def test_memory_says_on_but_disk_does_not(server):
    base, app = server
    env = _live_env(app)
    app.settings.auto_trade = True   # memory only: the saved file says false
    before = _env_text(env)
    status, j = _post(base + "/api/settings", {"auto_trade": True})
    assert status == 400 and j["error"] == REAL_ORDERS_REFUSAL and _env_text(env) == before


def test_the_guard_ignores_the_process_environment(server, monkeypatch):
    base, app = server
    env = _live_env(app)
    monkeypatch.setenv("AUTO_TRADE", "true")   # the watch is a separate process: the file is what the dashboard can judge
    status, j = _post(base + "/api/settings", {"auto_trade": True})
    assert status == 400 and j["error"] == REAL_ORDERS_REFUSAL
    assert "AUTO_TRADE=false" in _env_text(env)


@pytest.mark.parametrize("body", [{"bse_deals": False}, {"price_band_filter": False}, {"auto_trade": True, "bse_deals": False}])
def test_while_the_file_is_armed_every_save_needs_the_word(server, body):
    """Amendment 3, R1/R4: if the bytes to be written are armed, the save needs the word, whatever it changes."""
    base, app = server
    env = _live_env(app, auto="true")
    data, mem = env.read_bytes(), (app.settings.bse_deals, app.settings.price_band_filter)
    status, j = _post(base + "/api/settings", body)
    assert status == 400 and j["error"] == REAL_ORDERS_REFUSAL and j["needs_word"] == "REAL"
    assert env.read_bytes() == data and (app.settings.bse_deals, app.settings.price_band_filter) == mem
    if "price_band_filter" in body:   # a safeguard off needs OFF as well (stage 9): REAL alone is not enough
        status, j = _post(base + "/api/settings", dict(body, confirm_real="REAL"))
        assert status == 400 and j["needs_word"] == "OFF" and env.read_bytes() == data
        body = dict(body, confirm_off="OFF")
    status, j = _post(base + "/api/settings", dict(body, confirm_real="REAL"))
    assert status == 200 and env.read_bytes() != data


UNLOADABLE = [   # armed lines, but load_settings refuses the file: the old rule called it "already armed"
    ("MARKET=in\nGROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=true\nPAPER_STARTING_CASH=5,00,000\n",
     {"auto_trade": True, "market": "in", "paper_starting_cash": "500000", "bse_deals": True}),
    ("MARKET=xx\nGROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=true\n", {"market": "us"}),
    ("MARKET=in\nGROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=true\nDIGEST_WRITER=gpt\n",
     {"digest_writer": "rules"}),
]


@pytest.mark.parametrize("text,body", UNLOADABLE)
def test_repairing_an_unloadable_armed_file_needs_the_word(server, monkeypatch, text, body):
    base, app = server
    env = _live_env(app, auto="true", text=text)
    data = env.read_bytes()
    with pytest.raises((SystemExit, ValueError)):
        _watch_would_load(env, monkeypatch)        # the watch would not start: not armed today
    status, j = _post(base + "/api/settings", body)
    assert status == 400 and j["error"] == REAL_ORDERS_REFUSAL and env.read_bytes() == data
    status, j = _post(base + "/api/settings", dict(body, confirm_real="REAL"))
    if body.get("market") == "us":   # moving to market us also needs OFF (stage 9); REAL alone is not enough
        assert status == 400 and j["needs_word"] == "OFF", j
        status, j = _post(base + "/api/settings", dict(body, confirm_real="REAL", confirm_off="OFF"))
    assert status == 200, j
    assert _watch_would_load(env, monkeypatch) is True


def test_while_not_armed_every_save_works_without_the_word(server):
    base, app = server
    _live_env(app)                                  # live orders on, automatic trading off and staying off
    for body in ({"bse_deals": False}, {"price_band_filter": False, "confirm_off": "OFF"}, {"auto_trade": False},
                 {"market": "us", "confirm_off": "OFF"}):
        status, j = _post(base + "/api/settings", body)
        assert status == 200, (body, j)
    status, j = _post(base + "/api/settings", {"asm_gsm_filter": False})   # not armed, but a safeguard off still needs OFF
    assert status == 400 and j["needs_word"] == "OFF"
    _live_env(app, auto="true", text="MARKET=in\nGROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=false\nAUTO_TRADE=true\n")
    status, j = _post(base + "/api/settings", {"bse_deals": True})   # automatic trading on, live orders off
    assert status == 200


@pytest.mark.parametrize("body", [{}, {"confirm_real": "REAL"}, {"auto_trade": True}, {"auto_trade": "on"}])
def test_a_request_that_changes_no_bytes_needs_no_word_and_writes_nothing(server, body):
    import os
    base, app = server
    env = _live_env(app, auto="true")              # LIVE_ENV is exactly what the writer would produce
    os.utime(env, ns=(1_000_000_000_000_000_000, 1_000_000_000_000_000_000))
    data, stamp = env.read_bytes(), os.stat(env).st_mtime_ns
    status, j = _post(base + "/api/settings", body)
    assert status == 200, j
    assert env.read_bytes() == data and os.stat(env).st_mtime_ns == stamp


def test_the_check_judges_the_decoded_bytes_not_the_edited_text(server, monkeypatch):
    """P3 pinned on its own: stripping every leading U+FEFF makes the edited text equal to the decoded bytes, so here
    the editor is made to put one U+FEFF back in front. The loader strips that BOM from the bytes and reads an armed
    file; judging the edited text instead would see a broken first name and let it through."""
    import trading_agent.ui as ui
    base, app = server
    env = _live_env(app, text="GROWW_LIVE_ORDERS=true\nGROWW_ACCESS_TOKEN=tok\nAUTO_TRADE=false\n")
    data = env.read_bytes()
    real_upsert = ui._upsert_env
    monkeypatch.setattr(ui, "_upsert_env", lambda text, values: "\ufeff" + real_upsert(text, values))
    status, j = _post(base + "/api/settings", {"auto_trade": True})
    assert status == 400 and j["error"] == REAL_ORDERS_REFUSAL and env.read_bytes() == data


def test_a_value_longer_than_4000_characters_is_refused(server):
    base, app = server
    env = _live_env(app)
    data = env.read_bytes()
    status, j = _post(base + "/api/settings", {"watch_investors": "a" * 4001})   # (was the alert email, which now has its own check)
    assert status == 400 and "INVESTORS" in j["error"] and "4000" in j["error"] and env.read_bytes() == data
    status, j = _post(base + "/api/settings", {"watch_investors": "a" * 4000})
    assert status == 200


def test_a_memory_change_that_fails_after_the_write_is_reported_as_saved(server, monkeypatch):
    base, app = server
    env = _live_env(app)

    def broken(market):
        raise OSError("cache folder unavailable")
    monkeypatch.setattr(app, "_switch_market", broken)
    status, j = _post(base + "/api/settings", {"market": "us", "bse_deals": False, "confirm_off": "OFF"})
    assert status == 200 and j["ok"] is True and "MARKET=us" in _env_text(env)
    assert "saved" in j["warning"].lower() and "restart" in j["warning"].lower() and "OSError" in j["warning"]
    assert app.settings.bse_deals is False   # the other memory changes still applied


def test_turning_auto_trade_off_never_needs_the_word(server, monkeypatch):
    base, app = server
    env = _live_env(app, auto="true")
    status, j = _post(base + "/api/settings", {"auto_trade": False})
    assert status == 200 and j["applied"] == {"AUTO_TRADE": "false"} and app.settings.auto_trade is False
    assert "AUTO_TRADE=false" in _env_text(env) and _watch_would_load(env, monkeypatch) is False


def test_confirm_real_alone_changes_nothing(server):
    base, app = server
    env = _live_env(app)
    before = _env_text(env)
    status, j = _post(base + "/api/settings", {"confirm_real": "REAL"})
    assert status == 200 and j["applied"] == {}
    assert app.settings.auto_trade is False and _env_text(env) == before


def test_snapshot_reports_real_orders_persisted(server):
    base, app = server
    flags = lambda: {k: _get(base + "/api/state")[1]["settings"][k] for k in ("real_orders_persisted", "auto_trade_persisted")}  # noqa: E731
    _live_env(app)
    assert flags() == {"real_orders_persisted": True, "auto_trade_persisted": False}
    status, _ = _post(base + "/api/settings", {"market": "us", "confirm_off": "OFF"})   # a switch in memory drops the broker, not the file
    assert status == 200 and app.settings.broker == "local"
    assert flags()["real_orders_persisted"] is True
    _live_env(app, auto="true")
    assert flags() == {"real_orders_persisted": True, "auto_trade_persisted": True}
    _live_env(app, text="MARKET=in\nGROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=false\n")
    assert flags() == {"real_orders_persisted": False, "auto_trade_persisted": False}
    app.dotenv = None   # the offline sample: judged from memory, which has no Groww login
    app.settings.broker, app.settings.groww_live_orders = "local", False
    assert flags() == {"real_orders_persisted": False, "auto_trade_persisted": False}


LOWER_LIVE = "MARKET=in\nGROWW_ACCESS_TOKEN=t\ngroww_live_orders=true\nAUTO_TRADE=false\n"


def test_names_in_any_case_count_the_way_a_windows_watch_reads_them(server):
    base, app = server
    env = _live_env(app, text=LOWER_LIVE)    # Windows upper-cases environment names: that watch sees live orders on
    before = _env_text(env)
    status, j = _post(base + "/api/settings", {"auto_trade": True})
    assert status == 400 and j["error"] == REAL_ORDERS_REFUSAL and _env_text(env) == before
    for text in ("MARKET=in\nBroker=groww\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=false\n",
                 "MARKET=in\ngroww_access_token=t\nGroww_Live_Orders=true\nauto_trade=false\n"):
        env = _live_env(app, text=text)
        status, j = _post(base + "/api/settings", {"auto_trade": True})
        assert status == 400 and j["error"] == REAL_ORDERS_REFUSAL, text


def test_turning_off_a_lowercase_auto_trade_line_leaves_one_line_and_an_unarmed_file(server):
    from trading_agent.config import armed, fold_keys, parse_dotenv
    base, app = server
    env = _live_env(app, text="MARKET=in\ngroww_access_token=tok\ngroww_live_orders=true\nauto_trade=true\n")
    status, j = _post(base + "/api/settings", {"auto_trade": False})
    assert status == 200
    text = _env_text(env)
    assert [l for l in text.splitlines() if l.lower().startswith("auto_trade")] == ["AUTO_TRADE=false"]
    assert armed(fold_keys(parse_dotenv(text)).get) is False


def test_upsert_env_matches_names_in_any_case_and_writes_the_upper_case_name():
    from trading_agent.ui import _upsert_env
    assert _upsert_env("a=1\nauto_trade=true\nAuto_Trade=true\nB=2\n", {"AUTO_TRADE": "false"}) == \
        "a=1\nAUTO_TRADE=false\nAUTO_TRADE=false\nB=2\n"
    assert _upsert_env("# auto_trade=true\n", {"AUTO_TRADE": "false"}) == "# auto_trade=true\nAUTO_TRADE=false\n"
    assert _upsert_env("", {"X": "1"}) == "X=1\n"


def test_a_bom_file_is_edited_as_the_watch_reads_it(server, monkeypatch):
    base, app = server
    env = _live_env(app)
    bom = b"\xef\xbb\xbf"
    env.write_bytes(bom + b"AUTO_TRADE=true\nGROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\n")
    assert env.read_bytes().startswith(bom + b"AUTO_TRADE=true")
    assert _watch_would_load(env, monkeypatch) is True
    status, j = _post(base + "/api/settings", {"auto_trade": False})
    assert status == 200
    written = env.read_bytes()
    assert not written.startswith(bom) and written.decode().count("AUTO_TRADE") == 1
    assert _watch_would_load(env, monkeypatch) is False
    env.write_bytes(bom + b"AUTO_TRADE=false\n" + b"GROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\n")
    status, j = _post(base + "/api/settings", {"auto_trade": True})
    assert status == 400 and env.read_bytes().startswith(bom)
    status, j = _post(base + "/api/settings", {"auto_trade": True, "confirm_real": "REAL"})
    assert status == 200 and env.read_bytes().decode().count("AUTO_TRADE") == 1
    assert _watch_would_load(env, monkeypatch) is True


def test_a_settings_file_that_is_not_utf8_is_refused_and_left_alone(server):
    base, app = server
    env = _live_env(app)
    data = "MARKET=in\nNOTE=caf\xe9\nGROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=false\n".encode("cp1252")
    env.write_bytes(data)
    for body in ({"bse_deals": False}, {"auto_trade": True}, {"auto_trade": True, "confirm_real": "REAL"}):
        status, j = _post(base + "/api/settings", body)
        assert status == 400 and "not UTF-8" in j["error"] and "nothing was saved" in j["error"], body
        assert env.read_bytes() == data and app.settings.bse_deals is not False


def test_snapshot_flags_follow_the_windows_reading_and_survive_an_unreadable_file(server):
    base, app = server
    flags = lambda: {k: _get(base + "/api/state")[1]["settings"][k] for k in ("real_orders_persisted", "auto_trade_persisted")}  # noqa: E731
    env = _live_env(app, text="GROWW_ACCESS_TOKEN=tok\ngroww_live_orders=true\nauto_trade=true\n")
    assert flags() == {"real_orders_persisted": True, "auto_trade_persisted": False}   # on only under the Windows reading
    env.unlink()
    env.mkdir()    # a .env that cannot be read: the page still loads, and the flags come from memory
    app.settings.broker, app.settings.groww_live_orders, app.settings.auto_trade = "groww", True, False
    assert flags() == {"real_orders_persisted": True, "auto_trade_persisted": False}


HIDDEN_BY_A_DEAD_LINE = [   # a lowercase line that Linux ignores, placed before the real one (Windows would take the first)
    "groww_live_orders=false\nGROWW_LIVE_ORDERS=true\nGROWW_ACCESS_TOKEN=tok\nAUTO_TRADE=false\n",
    "broker=local\nBROKER=groww\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=false\n",
    "groww_access_token=\nGROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=false\n",
]


@pytest.mark.parametrize("text", HIDDEN_BY_A_DEAD_LINE)
def test_a_dead_lowercase_line_before_the_real_one_does_not_hide_it_from_the_guard(server, monkeypatch, text):
    base, app = server
    env = _live_env(app, text=text)
    flags = _get(base + "/api/state")[1]["settings"]
    assert flags["real_orders_persisted"] is True and flags["auto_trade_persisted"] is False
    before = _env_text(env)
    status, j = _post(base + "/api/settings", {"auto_trade": True})
    assert status == 400 and j["error"] == REAL_ORDERS_REFUSAL and _env_text(env) == before
    assert _watch_would_load(env, monkeypatch) is False
    status, j = _post(base + "/api/settings", {"auto_trade": True, "confirm_real": "REAL"})
    assert status == 200 and _watch_would_load(env, monkeypatch) is True


# -- Amendment 2: the check judges the exact bytes that are written, under one lock, and a refused save writes nothing --
BOM = b"\xef\xbb\xbf"
LIVE_BYTES = b"GROWW_LIVE_ORDERS=true\nGROWW_ACCESS_TOKEN=tok\nAUTO_TRADE=false\n"


def _windows_armed(env):
    """An independent emulation of a Windows watch reading the file: one BOM stripped, names upper-cased, first wins."""
    data = env.read_bytes()
    data = data[3:] if data.startswith(BOM) else data
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        text = data.decode("cp1252", errors="replace")
    seen = {}
    for raw in text.splitlines():
        line = raw.strip()
        if line and not line.startswith("#") and "=" in line:
            k, _, v = line.partition("=")
            seen.setdefault(k.strip().upper(), v.strip().strip('"').strip("'"))
    on = lambda k: seen.get(k, "").strip().lower() in ("1", "true", "yes", "on")  # noqa: E731
    broker = seen.get("BROKER", "").lower() or ("groww" if seen.get("GROWW_ACCESS_TOKEN") else "local")
    return on("AUTO_TRADE") and on("GROWW_LIVE_ORDERS") and broker == "groww"


@pytest.mark.parametrize("boms", [2, 3])
def test_extra_leading_boms_cannot_hide_live_orders_from_the_check(server, monkeypatch, boms):
    """C1: the loader strips ONE BOM from the bytes; a second one used to break the first key for the check only."""
    base, app = server
    env = _live_env(app)
    data = BOM * boms + LIVE_BYTES
    env.write_bytes(data)
    assert _watch_would_load(env, monkeypatch) is False
    status, j = _post(base + "/api/settings", {"auto_trade": True})
    assert status == 400 and j["error"] == REAL_ORDERS_REFUSAL
    assert env.read_bytes() == data and app.settings.auto_trade is False
    status, j = _post(base + "/api/settings", {"auto_trade": True, "confirm_real": "REAL"})
    assert status == 200 and not env.read_bytes().startswith(BOM)
    assert _watch_would_load(env, monkeypatch) is True and _windows_armed(env) is True


def test_a_feff_inside_the_file_is_judged_the_way_the_loader_reads_it(server, monkeypatch):
    base, app = server
    env = _live_env(app)
    data = b"MARKET=in\n" + BOM + LIVE_BYTES     # U+FEFF at the start of a later line: that name is not GROWW_LIVE_ORDERS
    env.write_bytes(data)
    status, j = _post(base + "/api/settings", {"auto_trade": True})
    assert status == 200
    assert _watch_would_load(env, monkeypatch) is False and _windows_armed(env) is False


def test_a_value_that_cannot_be_saved_as_utf8_is_refused_and_the_file_is_kept(server):
    """C3: a lone surrogate used to truncate .env to nothing and then fail."""
    base, app = server
    env = _live_env(app)
    data = env.read_bytes()
    before = app.settings.notify_email_to
    status, j = _post(base + "/api/settings", {"notify_email_to": "a\ud800b", "bse_deals": False})
    assert status == 400 and "NOTIFY_EMAIL_TO" in j["error"]
    assert env.read_bytes() == data and app.settings.notify_email_to == before and app.settings.bse_deals is not False


def test_the_planner_refuses_text_it_cannot_encode():
    from trading_agent.ui import _plan_env_save
    with pytest.raises(ValueError):
        _plan_env_save(b"A=1\n", {"X": "a\ud800"})
    with pytest.raises(ValueError, match="not UTF-8"):
        _plan_env_save("A=caf\xe9\n".encode("cp1252"), {"X": "1"})
    before_text, after, judged = _plan_env_save(BOM * 3 + b"A=1\r\nB=2", {"B": "3"})
    assert before_text == "﻿﻿A=1\r\nB=2" and after == b"A=1\nB=3\n" and judged == "A=1\nB=3\n"


def test_a_failed_write_leaves_the_file_and_no_temporary_file(server, monkeypatch):
    import os
    base, app = server
    env = _live_env(app)
    data, listing = env.read_bytes(), sorted(os.listdir(env.parent))

    def broken(*a, **k):
        raise OSError("disk full")
    monkeypatch.setattr(os, "replace", broken)
    status, j = _post(base + "/api/settings", {"bse_deals": False})
    assert status == 400 and "nothing was saved" in j["error"]
    assert env.read_bytes() == data and sorted(os.listdir(env.parent)) == listing and app.settings.bse_deals is not False


@pytest.mark.skipif(__import__("os").name == "nt", reason="POSIX permission bits")
def test_a_save_keeps_the_files_permission_bits_and_a_new_file_is_private(server):
    import os
    import stat
    base, app = server
    env = _live_env(app)
    os.chmod(env, 0o640)
    status, _ = _post(base + "/api/settings", {"bse_deals": False})
    assert status == 200 and stat.S_IMODE(os.stat(env).st_mode) == 0o640
    env.unlink()
    status, _ = _post(base + "/api/settings", {"bse_deals": True})
    assert status == 200 and stat.S_IMODE(os.stat(env).st_mode) == 0o600


def test_a_symlinked_env_is_saved_through_the_link(server, monkeypatch, tmp_path):
    base, app = server
    env = _live_env(app, auto="true")
    real = tmp_path / "shared.env"
    real.write_bytes(env.read_bytes())
    env.unlink()
    env.symlink_to(real)
    status, _ = _post(base + "/api/settings", {"auto_trade": False})
    assert status == 200 and env.is_symlink() and b"AUTO_TRADE=false" in real.read_bytes()
    assert _watch_would_load(real, monkeypatch) is False
    status, j = _post(base + "/api/settings", {"auto_trade": True})
    assert status == 400 and j["error"] == REAL_ORDERS_REFUSAL and env.is_symlink()


def test_a_settings_path_that_is_a_folder_is_refused_plainly(server):
    base, app = server
    env = _live_env(app)
    env.unlink()
    env.mkdir()
    status, j = _post(base + "/api/settings", {"bse_deals": False})
    assert status == 400 and "nothing was saved" in j["error"] and env.is_dir()


def test_a_turn_off_answered_ok_is_not_overwritten_by_a_save_paused_between_its_check_and_its_write(server, monkeypatch):
    """C2, forced: on an armed file B (a with-word save of another setting, so it really writes) is paused after its
    check. A ({"auto_trade": false}) must wait on the lock; once B is released both are answered 200 and the file ends
    with AUTO_TRADE=false. Without the lock B would write its stale armed bytes over A's accepted turn-off."""
    import trading_agent.ui as ui
    base, app = server
    env = _live_env(app, auto="true")
    paused, release = threading.Event(), threading.Event()

    def hook():
        if threading.current_thread().name == "B":
            paused.set()
            release.wait(10)
    monkeypatch.setattr(ui, "_between_check_and_write", hook)
    results = {}

    def run(name, body):
        try:
            results[name] = app.save_settings(body)
        except Exception as e:  # noqa: BLE001 - a failure is reported by the assertions below
            results[name] = e
    b = threading.Thread(target=run, args=("B", {"price_band_filter": False, "confirm_real": "REAL", "confirm_off": "OFF"}), name="B")
    a = threading.Thread(target=run, args=("A", {"auto_trade": False}), name="A")
    b.start()
    try:
        assert paused.wait(10), "B never reached the pause"
        a.start()
        a.join(0.5)
        assert a.is_alive(), "A finished while B was paused between its check and its write: nothing held the lock"
    finally:
        release.set()
        for t in (a, b):
            if t.ident is not None:
                t.join(10)
    assert not a.is_alive() and not b.is_alive()
    assert results["A"]["ok"] is True and results["B"]["ok"] is True, results
    text = env.read_text(encoding="utf-8")
    assert "AUTO_TRADE=false" in text and "PRICE_BAND_FILTER=false" in text, text
    assert _watch_would_load(env, monkeypatch) is False and _windows_armed(env) is False


def test_two_hundred_concurrent_with_word_saves_and_turn_offs_always_end_off(server, monkeypatch):
    """Each round starts armed and runs a with-word save of another setting beside {"auto_trade": false}; both are
    answered 200, the file ends with AUTO_TRADE=false and no temporary file is left behind."""
    import os
    import time
    import trading_agent.ui as ui
    base, app = server
    env = _live_env(app, auto="true")
    listing = sorted(os.listdir(env.parent))
    monkeypatch.setattr(ui, "_between_check_and_write", lambda: time.sleep(0.0005))   # widen the window a lock must cover
    for i in range(200):
        env.write_text(LIVE_ENV.format(auto="true"), encoding="utf-8")
        start = threading.Barrier(2)
        results = {}

        def run(name, body, start=start, results=results):
            start.wait(5)
            try:
                results[name] = app.save_settings(body)
            except Exception as e:  # noqa: BLE001 - reported by the assertions below
                results[name] = e
        ts = [threading.Thread(target=run, args=("B", {"price_band_filter": bool(i % 2), "confirm_real": "REAL", "confirm_off": "OFF"})),
              threading.Thread(target=run, args=("A", {"auto_trade": False}))]
        for t in ts:
            t.start()
        for t in ts:
            t.join(10)
        assert all(not t.is_alive() for t in ts), i
        assert results["A"]["ok"] is True and results["B"]["ok"] is True, (i, results)
        text = env.read_text(encoding="utf-8")
        assert "AUTO_TRADE=false" in text, (i, text)
        assert sorted(os.listdir(env.parent)) == listing, (i, "a temporary file was left behind")
    assert _watch_would_load(env, monkeypatch) is False


def test_every_accepted_save_writes_exactly_the_bytes_the_check_judged(server, monkeypatch):
    """The invariant (Amendment 3): every save accepted without the word either leaves the bytes as they were or writes
    bytes that are armed under neither reading (the real load_settings, an independent Windows emulation); the bytes
    written decode to exactly the text judged; a refusal leaves bytes and memory alone. Generated files: 0-3 leading
    BOMs, U+FEFF inside a name, CRLF, no trailing newline, names in any case, lines that make the file unloadable."""
    import os
    import random
    import trading_agent.ui as ui
    base, app = server
    env = _live_env(app)
    judged = []
    real_check = ui.save_needs_word

    def recording(after):
        judged.append(after)
        return real_check(after)
    monkeypatch.setattr(ui, "save_needs_word", recording)
    saved_env = dict(os.environ)   # the loader sets every name it reads; names outside _watch_would_load's list stay set
    rng = random.Random(4)
    keys = ["AUTO_TRADE", "GROWW_LIVE_ORDERS", "BROKER", "GROWW_ACCESS_TOKEN"]
    vals = {"AUTO_TRADE": ["true", "false", ""], "GROWW_LIVE_ORDERS": ["true", "true", "false"],
            "BROKER": ["groww", "local", ""], "GROWW_ACCESS_TOKEN": ["tok", "tok", ""]}
    try:
        accepted, refused = _invariant_rounds(app, env, monkeypatch, rng, keys, vals, judged)
    finally:
        os.environ.clear()
        os.environ.update(saved_env)
    assert accepted > 100 and refused > 30


def _loads_armed(env, monkeypatch):
    try:
        return _watch_would_load(env, monkeypatch)
    except (SystemExit, ValueError):
        return False   # load_settings refuses the file: the watch does not start


BAD_LINES = ["PAPER_STARTING_CASH=5,00,000", "MARKET=xx", "DIGEST_WRITER=gpt"]   # the file then does not load
REPAIRS = [{"paper_starting_cash": "500000"}, {"market": "us"}, {"digest_writer": "rules"}]


def _invariant_rounds(app, env, monkeypatch, rng, keys, vals, judged):
    from trading_agent.config import decode_dotenv
    accepted = refused = unchanged = 0
    for _ in range(600):
        lines = []
        for _ in range(rng.randint(2, 7)):
            k = rng.choice(keys)
            name = rng.choice([k, k, k.lower(), k[:3] + "\ufeff" + k[3:], "\ufeff" + k])
            lines.append(f"{name}={rng.choice(vals[k])}")
        if rng.random() < 0.3:
            lines.insert(rng.randint(0, len(lines)), rng.choice(BAD_LINES))
        sep = rng.choice(["\n", "\r\n"])
        data = BOM * rng.randint(0, 3) + (sep.join(lines) + (sep if rng.random() < 0.6 else "")).encode()
        env.write_bytes(data)
        app.settings.market = "in"
        judged.clear()
        body = rng.choice([{"auto_trade": True}, {"auto_trade": True, "bse_deals": False}, {"bse_deals": True},
                           {"auto_trade": False}, rng.choice(REPAIRS), dict(rng.choice(REPAIRS), auto_trade=True)])
        memory = (app.settings.auto_trade, app.settings.bse_deals, app.settings.market, app.settings.paper_starting_cash)
        try:
            app.update_settings(body)
        except ValueError:
            refused += 1
            assert env.read_bytes() == data
            assert (app.settings.auto_trade, app.settings.bse_deals, app.settings.market,
                    app.settings.paper_starting_cash) == memory
            continue
        accepted += 1
        if env.read_bytes() == data:
            unchanged += 1
            continue
        assert len(judged) == 1 and decode_dotenv(env.read_bytes()) == judged[0]
        assert not env.read_bytes().startswith(BOM)
        assert not _loads_armed(env, monkeypatch) and not _windows_armed(env), (data, body)
    return accepted, refused


def test_order_mode_wording_and_the_real_word_rule():
    import shutil
    import subprocess
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(Path(__file__).resolve().parent / "order_mode_harness.js")],
                       capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0 and r.stdout.strip() == "ok", r.stderr + r.stdout


def test_the_settings_page_asks_for_the_word_in_a_labelled_box():
    html = (Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    assert 'id="m-real-word"' in html and '<label for="m-real-word"' in html
    assert "Type REAL to let the agent place real orders by itself" in html
    assert 'id="m-paper"' in html and "orderModeText" in html and "needsRealWord" in html
    assert "real_orders_persisted" in html and "auto_trade_persisted" in html   # judged from the saved file, not the page's mode
    assert "liveWaiting" in html   # before the first state load the dialog shows Appearance only, not the Order mode text


def test_the_page_asks_for_the_word_whenever_the_result_would_trade_real_money():
    """Amendment 3 R6-R8 and the saved-but-not-applied warning, checked in the page source (no browser here)."""
    html = (Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    assert 'needsRealWord(realMode(), $("m-paper").checked)' in html and "auto_trade_persisted, $(" not in html
    assert 'id="m-real-note"' in html
    assert "Needed for every Settings change while the agent trades real money by itself." in html
    assert "function askForRealWord()" in html and 'startsWith("Real Groww orders are switched on")' in html
    assert '$("m-real-word").focus()' in html
    assert "j.warning" in html   # a save that reached the file but not memory says so


def test_the_unchecked_writer_is_gone_from_the_app():
    import trading_agent.ui as ui
    assert not hasattr(ui, "_write_env") and not hasattr(ui, "arming_needs_word")


def test_the_footer_and_an_open_dialog_follow_the_saved_real_orders_flags():
    html = (Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    assert '<span id="foot-paper">Paper trading only. </span>' in html and "Not financial advice." in html
    assert '$("foot-paper").hidden = !!(s.real_orders_persisted || s.mode === "live")' in html
    assert "repaintOrderMode();" in html and "function paintOrderMode()" in html   # a poll repaints an open dialog
