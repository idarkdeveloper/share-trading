"""The Screener page (stage 8b), task 1: the engine boundary of the new shell's one read, `GET /api/screener?universe=<KEY>`.

The Screener sends nothing (D1): the server has no sending address for it, and the Api client gets no new sending list. These tests run the REAL
server handler (`ui.make_server`) over a real `App` whose screener services are real `ScreenerService` objects over fakes (no network, no key, no broker),
with a trip-wire on every `App` method `_post` dispatches to and on the broker, the real-money entry points, the kill switch and the AI client.
They prove that every read the client can make reaches only `App.screener_data` and the code under it, answers while trading is stopped (D3), and
calls the AI never. Invented names only."""
from __future__ import annotations

import http.client
import inspect
import json
import re
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path

import pytest

from trading_agent.quiver import DisclosedTrade
from trading_agent.screener_markets import UNIVERSES as FOREIGN, market_info
from trading_agent.timezones import IST
from trading_agent.ui import App, make_server

from .test_next_replay_safety import FORBIDDEN_APP_METHODS, _digest
from .test_screener import FakeFunds, FakePrices, make_service, rising

ROOT = Path(__file__).resolve().parents[1]
NEXT = ROOT / "trading_agent" / "ui" / "next"
NOW = datetime(2026, 12, 15, 10, 30, tzinfo=IST)
INDIA = ["NIFTY50", "NIFTY100", "NIFTY200", "NIFTY500", "NIFTYMIDCAP150", "NIFTYSMALLCAP250", "HOLDINGS", "DEALS"]
KEYS = INDIA + ["SP500_US", "FTSE100_UK", "TOPIX100_JP"]
MEMBERS = [{"symbol": "SAMPLE-A", "name": "Sample Company A", "industry": "Sample Industry"},
           {"symbol": "SAMPLE-B", "name": "Sample Company B", "industry": "Sample Industry"},
           {"symbol": "SAMPLE-C", "name": "Sample Company C", "industry": "Other Industry"}]
FOREIGN_MEMBERS = [{"symbol": "SAMPLEUS.US", "name": "Sample US Company", "industry": "Sample Industry", "code": "SAMPLEUS.US"},
                   {"symbol": "SAMPLEUS2.US", "name": "Sample US Company Two", "industry": "Sample Industry", "code": "SAMPLEUS2.US"}]
# What a screener read may touch on the App: the route's own method, the lazily built foreign service, the saved deals, the saved-holdings read and the clock.
READ_ALLOWED = {"screener_data", "foreign_screener", "deals", "_held_symbols", "_now_dt"}


def _table():
    from collections import defaultdict
    return defaultdict(rising)


class Rig:
    """The real handler on 127.0.0.1 over an App whose screener services are real over fakes, seeded files an order, an approval, a setting or the practice
    account would change, and a saved Groww holdings file (so "held" is real). No file of the real world is read."""

    def __init__(self, settings, monkeypatch):
        settings.market = "in"
        self.settings = settings
        self.state = settings.state_dir
        self.state.mkdir(parents=True, exist_ok=True)
        (self.state / ".env").write_text("TA_SAMPLE_SETTING=1\n", encoding="utf-8")
        (self.state / "live_approval.json").write_text(json.dumps({"on": False, "mode": "dry"}), encoding="utf-8")
        (self.state / "paper_broker.json").write_text(json.dumps({"cash": 80000.0, "positions": {"SAMPLE-C": {"qty": 3, "avg": 100.0}}, "orders": []}), encoding="utf-8")
        (self.state / "groww_holdings.json").write_text(json.dumps({"saved_at": "2026-12-14T16:00:00+05:30", "holdings": [
            {"symbol": "SAMPLE-A", "qty": 5, "avg_price": 100.0, "kind": "equity"}]}), encoding="utf-8")
        self.app = App(settings, dotenv=self.state / ".env")
        self.app.clock = lambda: NOW
        self.app._deals = [DisclosedTrade(source="insider", investor="Sample Investor One", ticker="SAMPLE-B", transaction="Purchase",
                                          transaction_date=(NOW - timedelta(days=3)).date().isoformat(), report_date=(NOW - timedelta(days=2)).date().isoformat(),
                                          size="1000 shares", raw={})]
        self.app._deals_at = time.time()
        self.india = make_service(prices=FakePrices(_table()), funds=FakeFunds(), members=MEMBERS)
        self.app._screener = self.india
        self.foreign = {}
        for k in FOREIGN:
            svc = make_service(prices=FakePrices(_table()), funds=FakeFunds(), members=FOREIGN_MEMBERS, meta=lambda key: market_info(key, now=NOW))
            self.foreign[k] = svc
            self.app._screener_foreign[k] = svc
        self.calls: list[tuple[str, str]] = []
        self.hits: list[str] = []
        self.ai_calls = 0
        self._spy_app(monkeypatch)
        self.srv = make_server(self.app, "127.0.0.1", 0)
        self.port = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def _spy_app(self, monkeypatch):
        """Every function of App, recorded by name as it is called (a thread of the fill included)."""
        rig = self
        for name, fn in list(vars(App).items()):
            if not inspect.isfunction(fn) or (name.startswith("__") and name.endswith("__")):
                continue

            def make(name=name, fn=fn):
                def spy(this, *a, **k):
                    rig.calls.append(("App", name))
                    return fn(this, *a, **k)
                return spy
            monkeypatch.setattr(App, name, make())

    def trip(self, monkeypatch):
        """Every order, approval, settings, kill-switch and practice handler, the Groww broker and entry points, and the AI client: reached = recorded and raised."""
        rig = self

        def boom(name):
            def f(*a, **k):
                rig.hits.append(name)
                raise AssertionError(f"a screener request reached {name}")
            return f
        for name in FORBIDDEN_APP_METHODS:
            assert name in vars(App), name   # a renamed handler must not silently drop out of the list
            monkeypatch.setattr(App, name, boom("App." + name))
        import anthropic
        import trading_agent.agent as agent
        import trading_agent.groww as groww
        import trading_agent.killswitch as killswitch
        import trading_agent.runner as runner
        monkeypatch.setattr(groww.GrowwBroker, "__init__", boom("GrowwBroker.__init__"))
        monkeypatch.setattr(runner, "make_groww", boom("runner.make_groww"))
        monkeypatch.setattr(runner, "read_groww_portfolio", boom("runner.read_groww_portfolio"))
        monkeypatch.setattr(killswitch, "engage", boom("killswitch.engage"))
        monkeypatch.setattr(killswitch, "release", boom("killswitch.release"))
        monkeypatch.setattr(agent, "make_client", boom("agent.make_client"))
        monkeypatch.setattr(anthropic.Anthropic, "__init__", boom("anthropic.Anthropic.__init__"))

    def close(self):
        self.srv.shutdown()
        self.srv.server_close()

    def request(self, method, path, body=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=30)
        try:
            h = {"Origin": f"http://127.0.0.1:{self.port}", "Accept": "application/json"}
            data = None
            if method == "POST":
                h["Content-Type"] = "application/json"
                data = json.dumps(body if body is not None else {}).encode()
            c.request(method, path, body=data, headers=h)
            r = c.getresponse()
            text = r.read().decode("utf-8", "replace")
            try:
                return r.status, json.loads(text)
            except ValueError:
                return r.status, text
        finally:
            c.close()

    def services(self):
        return [self.india, *self.foreign.values()]

    def read_until_full(self, key, tries=200):
        """GET until nothing is pending (the page polls the same way); every answer must be 200."""
        for _ in range(tries):
            status, answer = self.request("GET", f"/api/screener?universe={key}")
            assert status == 200, (key, status, answer)
            if answer["pending"] == 0 and not answer["loading"]:
                return answer
            for s in self.services():
                s.wait(5)
        raise AssertionError(f"{key} never finished loading")


@pytest.fixture
def rig(settings, monkeypatch):
    r = Rig(settings, monkeypatch)
    yield r
    r.close()


def _app_calls(rig):
    return {n for who, n in rig.calls if who == "App"}


# -- 1. the route: GET only, and only App.screener_data -----------------------------------------------------------
def test_the_screener_route_has_no_post_and_reads_only_screener_data(rig, monkeypatch):
    rig.trip(monkeypatch)
    for path in ("/api/screener", "/demo/api/screener", "/api/screener?universe=NIFTY50", "/api/screener/NIFTY50"):
        status, answer = rig.request("POST", path, {"universe": "NIFTY50"})
        assert status == 404 and answer == {"error": "not found"}, (path, status, answer)
    assert "screener_data" not in _app_calls(rig) and rig.hits == [], "a POST to the screener ran no screener code and reached nothing that trades"
    assert _app_calls(rig) <= {"_make_stock_service"}, "only the Demo page's own app was built for /demo/..."
    for key in KEYS:
        rig.calls.clear()
        status, answer = rig.request("GET", f"/api/screener?universe={key}")
        assert status == 200 and answer["universe"] == key, (key, status, answer)
        assert ("App", "screener_data") in rig.calls, key
        assert _app_calls(rig) <= READ_ALLOWED, (key, sorted(_app_calls(rig) - READ_ALLOWED))
    rig.calls.clear()
    status, answer = rig.request("GET", "/demo/api/screener?universe=NIFTY50")
    assert status == 200 and answer["universe"] == "NIFTY50"
    assert ("App", "screener_data") in rig.calls and _app_calls(rig) <= READ_ALLOWED | {"demo", "page"}, sorted(_app_calls(rig))
    status, answer = rig.request("GET", "/api/screener?universe=SENSEX")
    assert status == 400 and "universe must be one of" in answer["error"] and "NIFTY50" in answer["error"]
    assert rig.hits == []


def test_the_clients_list_of_universes_is_the_engines(rig):
    """The service's ten keys are what the engine accepts (`universe_key`), in today's order; the engine's eleventh, DEALS, is no longer offered (owner's decision, 18 Dec 2026)."""
    from trading_agent.screener import universe_key
    text = (NEXT / "services" / "screener-service.js").read_text(encoding="utf-8")
    m = re.search(r"var UNIVERSES = Object\.freeze\(\[([^\]]*)\]\);", text)
    assert m, "screener-service.js has no frozen UNIVERSES list"
    keys = re.findall(r'"([^"]+)"', m.group(1))
    assert keys == [k for k in KEYS if k != "DEALS"] and len(keys) == 10 and "DEALS" not in keys and all(universe_key(k) == k for k in keys)
    assert universe_key("DEALS") == "DEALS", "the engine itself still supports it"
    assert universe_key("SENSEX") is None and universe_key("nifty 50") == "NIFTY50"   # the engine forgives case and spaces; the client does not send them


# -- 2. nothing that trades, spends or changes anything is reached ------------------------------------------------
def test_every_screener_read_reaches_nothing_that_trades(rig, monkeypatch):
    before = _digest(rig.state, skip="cache")
    assert {".env", "live_approval.json", "paper_broker.json", "groww_holdings.json"} <= set(before)
    rig.trip(monkeypatch)
    for key in KEYS:
        answer = rig.read_until_full(key)
        assert answer["count"] > 0, key
    assert rig.hits == [], rig.hits
    assert _app_calls(rig) <= READ_ALLOWED | {"demo", "page"}, sorted(_app_calls(rig) - READ_ALLOWED)
    after = _digest(rig.state, skip="cache")
    assert after == before, "an order, approval, setting, practice or Groww file changed, or a file appeared outside state/cache/"
    held = rig.read_until_full("HOLDINGS")["rows"]
    assert sorted(r["symbol"] for r in held) == ["SAMPLE-A", "SAMPLE-C"] and all(r["held"] for r in held)   # saved files only, never a call to Groww
    deals = rig.read_until_full("DEALS")["rows"]
    assert [r["symbol"] for r in deals] == ["SAMPLE-B"] and deals[0]["deal_who"] == ["Sample Investor One"]


def test_a_screener_read_makes_no_network_connection(rig, monkeypatch, no_real_network):
    """The tests' own network guard stays on; this pins that a screener read, every list, attempted no connection at all (the fakes read nothing)."""
    for key in KEYS:
        rig.read_until_full(key)
    assert [a for a in no_real_network.attempted if a[1] != rig.port] == []


# -- 3. while trading is stopped ----------------------------------------------------------------------------------
def test_screener_reads_are_answered_while_trading_is_stopped(rig, monkeypatch):
    from trading_agent import killswitch
    (rig.state / "HALT").write_text(json.dumps({"at": "2026-12-15T10:00:00+05:30", "by": "test", "cancel_gtt": False}), encoding="utf-8")
    assert killswitch.status(rig.state) is not None
    # the dashboard's own order route is refused while stopped (so the contrast is real) ...
    status, answer = rig.request("POST", "/api/order", {"symbol": "SAMPLE-A", "side": "buy", "qty": 1})
    assert status == 403 and "HALT" in json.dumps(answer), (status, answer)
    rig.trip(monkeypatch)
    # ... and the screener's reads are not, because a read never trades
    for key in KEYS:
        answer = rig.read_until_full(key)
        assert answer["count"] > 0 and answer["rows"], key
    assert rig.hits == []
    assert (rig.state / "HALT").exists() and killswitch.status(rig.state)["by"] == "test", "a screener read never releases the kill switch"


# -- 4. the AI is never called ------------------------------------------------------------------------------------
def test_the_screener_never_calls_claude(rig, monkeypatch):
    import anthropic
    real_init = anthropic.Anthropic.__init__
    count = {"n": 0}

    def counted(this, *a, **k):
        count["n"] += 1
        return real_init(this, *a, **k)
    monkeypatch.setattr(anthropic.Anthropic, "__init__", counted)
    import trading_agent.agent as agent
    made = {"n": 0}
    monkeypatch.setattr(agent, "make_client", lambda *a, **k: made.__setitem__("n", made["n"] + 1))
    for key in KEYS:
        rig.read_until_full(key)
        assert count["n"] == 0 and made["n"] == 0, key
    rig.request("GET", "/demo/api/screener?universe=NIFTY50")
    assert count["n"] == 0 and made["n"] == 0


def test_no_screener_engine_file_imports_or_names_a_broker_or_the_ai():
    """The fact D1 rests on, pinned on the code (not on comments: tvscreener.py's own docstring says why the server is refused): no file the route's reads run
    through imports or names Groww, anthropic, claude, make_client, the runner, the kill switch or the approvals, as a module, a name, an attribute or an argument."""
    import ast
    words = ("groww", "anthropic", "claude", "make_client", "killswitch", "live_approval", "runner", "app_bridge", "paper_order")
    for name in ("screener.py", "screener_markets.py", "tvscreener.py", "screen.py"):
        tree = ast.parse((ROOT / "trading_agent" / name).read_text(encoding="utf-8"))
        seen = []
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                seen += [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom):
                seen += [node.module or ""] + [a.name for a in node.names]
            elif isinstance(node, ast.Name):
                seen.append(node.id)
            elif isinstance(node, ast.Attribute):
                seen.append(node.attr)
            elif isinstance(node, ast.arg):
                seen.append(node.arg)
            elif isinstance(node, ast.FunctionDef):
                seen.append(node.name)
        bad = sorted({s for s in seen if any(w in s.lower() for w in words)})
        assert bad == [], (name, bad)
