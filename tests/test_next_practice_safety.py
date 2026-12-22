"""The practice side (stage 9b), task 2: the engine boundary of the new shell's fourth, separate list of sending addresses.

The Api client may send a practice change to exactly nine addresses (`PRACTICE_POSTS` in services/api-client.js), and only under the practice prefix (`PRACTICE_BASE`,
"/demo"). These tests run the REAL server handler (`ui.make_server`) over a real `App` on a temp state folder whose settings are ARMED: Groww is the broker, real orders are
on (`GROWW_LIVE_ORDERS=true`), a notifier has every channel set, and in one variant the agent trades by itself (`AUTO_TRADE=true`). Groww itself is a stand-in class: every
read is recorded with the client it was made on, and every method that places, changes or cancels an order or a GTT records itself and raises. They prove that each of the
nine, sent under the prefix, reaches only the practice account (the child app's own method, `paper_broker.json`, the waiting-orders file, the practice curve in state.json);
that no client able to place a real order is even built; that the same paths on the Live address are refused before any broker is read; that while trading is stopped
exactly the engine's list is refused; that a practice reset leaves state.json byte for byte; and that the practice state never speaks for the server's real-order switch.
No network (any request through `requests` or `urllib` fails the test), no key, no AI, fixed clocks. Invented names only."""
from __future__ import annotations

import http.client
import inspect
import json
import re
import threading
import urllib.request
from datetime import datetime
from pathlib import Path

import pytest
import requests

from trading_agent import live_approval as la
from trading_agent import live_offers as lo
from trading_agent import ui as ui_mod
from trading_agent.broker import LocalPaperBroker, Position
from trading_agent.costs import cost_model_for
from trading_agent.practice_limits import FILE as LIMITS_FILE
from trading_agent.stops import FILLS_KEY
from trading_agent.timezones import IST
from trading_agent.ui import App, make_server

from .test_next_replay_safety import FORBIDDEN_APP_METHODS, _digest

ROOT = Path(__file__).resolve().parents[1]
API_CLIENT = ROOT / "trading_agent" / "ui" / "next" / "services" / "api-client.js"
NOW = datetime(2026, 12, 15, 11, 0, tzinfo=IST)   # a Tuesday, market open (the Groww window and the opening collar have their own fixed clocks in conftest.py)
PRICES = {"SAMPLEA": 100.0, "SAMPLEB": 200.0, "SAMPLEC": 120.0}   # Sample Company A, B and C (invented)
START_CASH = 100_000.0
ARMED_ENV = "AUTO_TRADE=true\nGROWW_LIVE_ORDERS=true\nGROWW_ACCESS_TOKEN=sample-not-a-token\n"   # the saved file of an armed server (an invented token)
LIVE_STATE = {   # what the real agent keeps in state.json: none of it is the practice account's to touch
    "seen": ["sample-deal-1", "sample-deal-2"],
    "recommendations": [{"ticker": "SAMPLEA", "action": "buy", "headline": "Sample headline", "rationale": "Sample reason", "confidence": "high",
                         "suggested_notional_usd": 5000, "at": "2026-12-14T10:00:00+00:00"}],
    "runs": [{"at": "2026-12-14T10:00:00+00:00", "note": "sample run"}],
    "equity_history": [{"at": "2026-12-14T10:00:00+00:00", "equity": 123456.0, "cash": 1000.0, "positions": 2}],
    "gtt_stops": {"SAMPLEB": {"smart_order_id": "sample-gtt-1", "qty": 10, "trigger": 180.0, "limit": 178.0}},
    "live_orders": [{"symbol": "SAMPLEB", "side": "buy", "qty": 10, "reference": "TA-SAMPLE-1", "status": "filled"}],
}
PRACTICE_STATE_KEYS = {"practice_equity", FILLS_KEY}   # the only keys of state.json a practice request may add or change

# The nine addresses, each with the App method it must reach (on the child app) and one valid body.
NINE = {
    "/api/order": ("paper_order", {"symbol": "SAMPLEA", "side": "buy", "qty": 3}),
    "/api/order/cancel": ("cancel_limit_order", None),   # the body carries the id of a waiting order, placed in the test
    "/api/close": ("close_position", {"symbol": "SAMPLEB"}),
    "/api/stop": ("set_stop", {"symbol": "SAMPLEB", "type": "fixed", "value": 150}),
    "/api/practice/sell-preview": ("sell_preview", {"symbol": "SAMPLEB", "qty": 4}),
    "/api/practice/sell": ("practice_sell", {"symbol": "SAMPLEB", "qty": 4}),
    "/api/practice/copy-groww": ("copy_groww", {}),
    "/api/practice/reset-to-groww": ("reset_to_groww", {}),
    "/api/reset": ("reset", {}),
}
WAITING = {"symbol": "SAMPLEA", "side": "buy", "qty": 2, "limit_price": 50, "validity": "gtc"}   # a limit far below the price: it waits
# What the Live address answers for the eight that are practice-only there (the server's own words).
LIVE_WORDS = {
    "/api/order": "practice orders are placed on the Demo page",
    "/api/order/cancel": "practice orders are on the Demo page",
    "/api/close": "practice orders are placed on the Demo page",
    "/api/stop": "practice stops are set on the Demo page; Live uses the real GTT at Groww",
    "/api/practice/sell-preview": "The sell what-if: this is done on the Demo page",
    "/api/practice/sell": "Selling in practice: this is done on the Demo page",
    "/api/practice/copy-groww": "Copying your Groww portfolio: this is done on the Demo page",
    "/api/practice/reset-to-groww": "Resetting to your Groww portfolio: this is done on the Demo page",
}
PRACTICE_METHODS = {m for m, _ in NINE.values()}
ALL_LA = ("api_review", "api_approve", "api_reject", "api_budget", "api_max_order", "api_enable")
GROWW_READS = ("latest_price", "ltp_many", "ltp_strict", "opening_price", "positions", "holdings", "account", "available_cash", "sellable_qty", "orders",
               "order_list", "gtt_list")
GROWW_WRITES = ("submit_order", "_place", "modify_order", "cancel_order", "_cancel_if_unfilled", "confirm_order", "create_gtt_stop", "modify_gtt_stop", "cancel_gtt",
                "_req")
PRICE_READS = {"latest_price", "ltp_many", "ltp_strict"}


class FakePrices:
    """The free price source (Yahoo in the real app): fixed prices and a made-up year of bars; nothing is downloaded."""

    def __call__(self, symbol):
        return PRICES[str(symbol).upper()]

    def latest_price(self, symbol):
        return self(symbol)

    def history(self, symbol, range_="2y"):
        p = PRICES.get(str(symbol).upper(), 100.0)
        return [{"date": f"2026-{1 + i // 28:02d}-{1 + i % 28:02d}", "close": p - 3 + (i % 5), "adj_close": p - 3 + (i % 5), "high": p + 2, "low": p - 4,
                 "volume": 1000 + i} for i in range(300)]


class FakeData:
    def trades_for_investor(self, investor, source, **kw):
        return []


class Rig:
    """The real handler on 127.0.0.1 over an ARMED App on a temp state folder, with a practice account already on disk (cash and ten SAMPLEB)."""

    def __init__(self, settings, monkeypatch, auto_trade=False):
        settings.market, settings.broker, settings.groww_access_token = "in", "groww", "sample-not-a-token"
        settings.groww_live_orders, settings.auto_trade, settings.live_approval = True, auto_trade, True
        settings.paper_starting_cash = START_CASH
        # every notifier channel is set (invented values), so a notifier built for the wrong app WOULD have somewhere to send
        settings.resend_api_key, settings.notify_email_to, settings.notify_webhook_url = "re_sample", "owner@example.invalid", "https://example.invalid/hook"
        settings.telegram_bot_token, settings.telegram_chat_id, settings.telegram_alerts = "sample-bot-token", "12345", True
        assert settings.use_groww and settings.groww_live_orders, "the rig must be armed, or these tests prove nothing"
        self.settings = settings
        self.state = settings.state_dir
        self.state.mkdir(parents=True, exist_ok=True)
        (self.state / ".env").write_text(ARMED_ENV, encoding="utf-8")
        (self.state / "state.json").write_text(json.dumps(LIVE_STATE), encoding="utf-8")
        (self.state / "live_approval.json").write_text(json.dumps({"live_enabled": True}), encoding="utf-8")
        (self.state / lo.BUDGET_FILE).write_text(json.dumps({"budget": 20000, "max_order_pct": 5}), encoding="utf-8")
        (self.state / lo.OFFERS_FILE).write_text(json.dumps({"offers": {}}), encoding="utf-8")
        seed = LocalPaperBroker(self.state / "paper_broker.json", starting_cash=START_CASH, price_fn=FakePrices(), currency="INR", whole_shares=True,
                                cost_model=cost_model_for("in"))
        seed.submit_order("SAMPLEB", "buy", qty=10)
        self.calls: list[tuple[str, str]] = []   # (App method, the page of the app it ran on: "live" or "demo")
        self.hits: list[str] = []                 # trip-wires that fired
        self.groww: list[FakeGrowwBase] = []      # every Groww client that was built
        self.groww_reads: list[tuple[bool, str]] = []   # (the client could place real orders, the read)
        self.holdings = [Position("SAMPLEC", 5, 90.0, current_price=PRICES["SAMPLEC"], sellable_qty=5)]   # the real Groww portfolio (invented)
        self.outage = False   # True: Groww does not answer the holdings read
        self._patch(monkeypatch)
        self.app = App(settings, data=FakeData(), dotenv=self.state / ".env", prices=FakePrices())
        self.app.clock = lambda: NOW
        self.srv = make_server(self.app, "127.0.0.1", 0)
        self.port = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def boom(self, name):
        rig = self

        def f(*a, **k):
            rig.hits.append(name)
            raise AssertionError(f"a practice request reached {name}")
        return f

    def _patch(self, monkeypatch):
        rig = self
        import anthropic
        import trading_agent.agent as agent
        import trading_agent.groww as groww
        import trading_agent.instruments as instruments
        import trading_agent.killswitch as killswitch
        import trading_agent.notify as notify
        import trading_agent.runner as runner

        class FakeGroww(FakeGrowwBase):
            _rig = rig
        # the real client can never be built (so nothing can reach Groww's servers); the stand-in takes its place wherever the engine builds one
        monkeypatch.setattr(groww.GrowwBroker, "__init__", self.boom("the real GrowwBroker.__init__"))
        monkeypatch.setattr(groww, "GrowwBroker", FakeGroww)
        # no network at all: the test's own requests go through http.client, the engine's through requests or urllib
        monkeypatch.setattr(requests.Session, "request", self.boom("the network (requests)"))
        monkeypatch.setattr(requests.Session, "send", self.boom("the network (requests)"))
        monkeypatch.setattr(urllib.request, "urlopen", self.boom("the network (urllib)"))
        monkeypatch.setattr(App, "names", property(lambda self: None))      # the company-name list is downloaded: not in a test of the boundary
        monkeypatch.setattr(App, "holidays", property(lambda self: None))   # nor the holiday list
        monkeypatch.setattr(instruments.CompanyNames, "lookup", lambda self, symbols: {})
        # the kill switch, the notifier and its senders, the AI client, the approvals engine
        monkeypatch.setattr(killswitch, "engage", self.boom("killswitch.engage"))
        monkeypatch.setattr(killswitch, "release", self.boom("killswitch.release"))
        monkeypatch.setattr(ui_mod, "make_notifier", self.boom("ui.make_notifier"))
        monkeypatch.setattr(runner, "make_notifier", self.boom("runner.make_notifier"))
        for name in ("send", "_post_email", "_tg", "_telegram", "_telegram_album"):
            assert hasattr(notify.Notifier, name), name
            monkeypatch.setattr(notify.Notifier, name, self.boom("Notifier." + name))
        monkeypatch.setattr(agent, "make_client", self.boom("agent.make_client"))
        monkeypatch.setattr(anthropic.Anthropic, "__init__", self.boom("anthropic.Anthropic.__init__"))
        for name in ALL_LA:
            assert hasattr(la, name), name
            monkeypatch.setattr(la, name, self.boom("live_approval." + name))
        # every App method is recorded with the page of the app it ran on
        for name, fn in list(vars(App).items()):
            if not inspect.isfunction(fn) or (name.startswith("__") and name.endswith("__")):
                continue

            def make(name=name, fn=fn):
                def spy(this, *a, **k):
                    rig.calls.append((name, "demo" if this.__dict__.get("_parent") is not None else "live"))
                    return fn(this, *a, **k)
                return spy
            monkeypatch.setattr(App, name, make())

    def trip_handlers(self, monkeypatch, own=()):
        """Every handler of the engine's POST routes that is not `own`: reached = recorded and raised. (`halted` is the stop check the handler runs first.)"""
        for name in FORBIDDEN_APP_METHODS:
            assert name in vars(App), name   # a renamed handler must not silently drop out of the list
            if name not in set(own) | {"halted"}:
                monkeypatch.setattr(App, name, self.boom("App." + name))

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

    def post(self, path, body=None):
        return self.request("POST", path, body)

    def get(self, path):
        return self.request("GET", path)

    # -- what is on disk ----------------------------------------------------------------------------------------------
    def files(self):
        return _digest(self.state, skip="cache")

    def practice(self):
        return json.loads((self.state / "paper_broker.json").read_text(encoding="utf-8"))

    def state_json(self):
        return json.loads((self.state / "state.json").read_text(encoding="utf-8"))

    def waiting(self):
        f = self.state / LIMITS_FILE
        return [o for o in json.loads(f.read_text(encoding="utf-8")) if o.get("status") == "open"] if f.exists() else []

    # -- what Groww saw -----------------------------------------------------------------------------------------------
    def live_clients(self):
        return [g for g in self.groww if g.live_orders]

    def assert_groww_untouched_but_for(self, allowed_reads):
        """No client that can place a real order was built, nothing was written to Groww, and the only reads (on read-only clients) are the allowed ones."""
        assert self.live_clients() == [], "a Groww client that can place real orders was built"
        assert {name for _, name in self.groww_reads} <= set(allowed_reads), self.groww_reads
        assert self.hits == [], self.hits


class FakeGrowwBase:
    """Groww's client, as the engine builds it (`GrowwBroker(token, live_orders=..., ...)`). Reads answer from fixed figures and are recorded; anything that places,
    changes or cancels an order or a GTT, and any method this class does not know, records itself as a trip-wire and raises."""
    _rig: Rig

    def __init__(self, access_token, *, live_orders=False, **kw):
        self.live_orders = live_orders
        self._rig.groww.append(self)

    def _read(self, name):
        self._rig.groww_reads.append((self.live_orders, name))

    def latest_price(self, symbol):
        self._read("latest_price")
        return PRICES[str(symbol).upper()]

    def ltp_many(self, symbols):
        self._read("ltp_many")
        return {s: PRICES[str(s).upper()] for s in symbols}

    ltp_strict = ltp_many

    def opening_price(self, symbol):
        self._read("opening_price")
        return PRICES[str(symbol).upper()]

    def positions(self):
        self._read("positions")
        if self._rig.outage:
            raise RuntimeError("sample outage")
        return list(self._rig.holdings)

    def holdings(self):
        self._read("holdings")
        return []

    def account(self):
        self._read("account")
        from trading_agent.broker import Account
        return Account(cash=50000.0, equity=500000.0, currency="INR", paper=not self.live_orders)

    def available_cash(self):
        self._read("available_cash")
        return 50000.0

    def sellable_qty(self, symbol):
        self._read("sellable_qty")
        return 0.0

    def orders(self):
        self._read("orders")
        return []

    def order_list(self, page=0, page_size=100):
        self._read("order_list")
        return []

    def gtt_list(self):
        self._read("gtt_list")
        return []

    def __getattr__(self, name):   # only reached for a name not defined above: an order, a GTT, a raw request, or anything new
        if name.startswith("__"):
            raise AttributeError(name)
        return self._rig.boom(f"Groww.{name} (live_orders={self.__dict__.get('live_orders')})")


for _name in GROWW_READS:
    assert _name in vars(FakeGrowwBase), _name
for _name in GROWW_WRITES:
    assert _name not in vars(FakeGrowwBase), _name   # every write falls to __getattr__: recorded and raised


@pytest.fixture
def make_rig(settings, monkeypatch):
    made = []

    def make(auto_trade=False):
        r = Rig(settings, monkeypatch, auto_trade=auto_trade)
        made.append(r)
        return r
    yield make
    for r in made:
        r.close()


@pytest.fixture
def rig(make_rig):
    return make_rig()


def _halt(rig):
    (rig.state / "HALT").write_text(json.dumps({"at": "2026-12-15T10:00:00+05:30", "by": "test", "cancel_gtt": False}), encoding="utf-8")


def _changed(before, after):
    return {k for k in set(before) | set(after) if before.get(k) != after.get(k)}


_state_keys_changed = _changed   # the same question asked of two readings of state.json: which top-level keys differ

# Writing the practice curve keeps the file it replaces as state.json.bak (state.py): the two always travel together.
CURVE = {"state.json", "state.json.bak"}
# Besides the practice account and its curve, a copy saves what it READ from Groww: the holdings snapshot, the day's value of the real portfolio, the price archive.
COPY_SIDE_FILES = {"groww_holdings.json", "equity_history.json", "prices/archive.sqlite"}


def _client_lists():
    text = API_CLIENT.read_text(encoding="utf-8")
    return {name: re.findall(r'"([^"]+)"', body) for name, body in re.findall(r"var ([A-Z_]+) = Object\.freeze\(\[([^\]]*)\]\);", text)}


def _client_nine():
    text = API_CLIENT.read_text(encoding="utf-8")
    m = re.search(r"var PRACTICE_POSTS = Object\.freeze\(\[([^\]]*)\]\);", text)
    assert m, "api-client.js has no frozen PRACTICE_POSTS list"
    return re.findall(r'"([^"]+)"', m.group(1))


def _body_for(rig, path):
    """The valid body of `path`. The cancel needs a waiting order first: one is placed (itself a practice request) and its id is used."""
    if path != "/api/order/cancel":
        return NINE[path][1]
    status, answer = rig.post("/demo/api/order", WAITING)
    assert status == 200 and answer["order"]["pending"] is True, (status, answer)
    return {"id": answer["order"]["id"]}


# -- 1. the client's list is nine engine routes ---------------------------------------------------------------------
def test_the_clients_practice_list_is_exactly_nine_engine_routes_sent_under_the_practice_prefix(rig):
    listed = _client_nine()
    assert sorted(listed) == sorted(NINE) and len(listed) == 9
    text = API_CLIENT.read_text(encoding="utf-8")
    assert re.search(r'var PRACTICE_BASE = "/demo";', text), "the practice prefix is the engine's Demo address"
    src = inspect.getsource(ui_mod.make_handler)
    src = src[src.index("def _post(self"):]   # the POST handler's branches only
    branches = set(re.findall(r'(?:if|elif) path == "([^"]+)":', src))
    for path in listed:
        assert path in branches, path   # an exact branch of the engine's `_post`, not the approvals prefix
        assert hasattr(App, NINE[path][0]), path
    lists = _client_lists()
    assert set(listed) & set(lists["POST_PATHS"]) == set(), "no practice address is in the six-path list"
    assert set(listed) & set(lists["SETTINGS_POSTS"]) == {"/api/reset"}, "the practice list and the settings list share the reset alone"
    for banned in ("/api/approvals/approve", "/api/approvals/review", "/api/approvals/reject", "/api/settings", "/api/kill-switch", "/api/groww/refresh", "/api/groww-test",
                   "/api/dismiss", "/api/restore"):
        assert banned not in listed, banned
    # and the real handler answers each one under the prefix: an empty body is refused or carried out by the route itself, never "not found"
    for path in listed:
        status, answer = rig.post("/demo" + path, {})
        assert status != 404 and answer != {"error": "not found"}, (path, status, answer)
    status, answer = rig.post("/demo/api/no-such-practice-route", {})
    assert status == 404 and answer == {"error": "not found"}, "the handler's 'not found' is what an unknown practice path gets"
    assert rig.live_clients() == [] and rig.hits == []


# -- 2. armed server: each practice address reaches only the practice account -----------------------------------------
@pytest.mark.parametrize("auto_trade", [False, True], ids=["real orders on", "real orders on and automatic trading on"])
@pytest.mark.parametrize("path", sorted(NINE))
def test_on_an_armed_server_each_practice_post_reaches_only_the_practice_account(make_rig, monkeypatch, path, auto_trade):
    rig = make_rig(auto_trade=auto_trade)
    method = NINE[path][0]
    body = _body_for(rig, path)
    rig.trip_handlers(monkeypatch, own=[method, "paper_order", "sell_preview"] if method in ("close_position", "practice_sell") else [method])
    before, practice_before, state_before = rig.files(), rig.practice(), rig.state_json()
    del rig.calls[:]
    status, answer = rig.post("/demo" + path, body)
    assert status == 200, (path, status, answer)
    after, practice, state = rig.files(), (rig.practice() if (rig.state / "paper_broker.json").exists() else None), rig.state_json()
    changed = _changed(before, after)

    # its own method, on the child (practice) app, and no other route's handler on either app
    assert (method, "demo") in rig.calls, (path, rig.calls)
    assert not [c for c in rig.calls if c[0] in FORBIDDEN_APP_METHODS and c[1] != "demo" and c[0] != "halted"], "a handler ran on the Live app"
    reached = {c[0] for c in rig.calls if c[0] in FORBIDDEN_APP_METHODS} - {"halted"}
    assert reached <= {method} | ({"paper_order"} if method == "close_position" else set()) | ({"sell_preview"} if method == "practice_sell" else set()), reached

    # Groww: no client that can place an order, nothing written; prices may be read on a read-only client, and the two copies read the holdings (read-only)
    copies = path in ("/api/practice/copy-groww", "/api/practice/reset-to-groww")
    rig.assert_groww_untouched_but_for(PRICE_READS | ({"positions"} if copies else set()))
    assert all(g.live_orders is False for g in rig.groww), "every Groww client a practice request builds is read-only"
    if copies:
        assert (False, "positions") in rig.groww_reads, "the copy reads the real holdings (a read, on a read-only client)"

    # state.json: nothing of the real agent's is touched; at most the practice curve gains a point
    assert _state_keys_changed(state_before, state) <= {"practice_equity"}, (path, _state_keys_changed(state_before, state))
    for key, value in LIVE_STATE.items():
        assert state[key] == value, (path, key)
    never = {".env", "live_approval.json", lo.BUDGET_FILE, lo.OFFERS_FILE, "HALT"}
    assert not changed & never, (path, changed)

    held = {s: p["qty"] for s, p in (practice or {}).get("positions", {}).items()}
    if path == "/api/order":
        assert answer["ok"] is True and answer["order"]["symbol"] == "SAMPLEA" and answer["order"]["side"] == "buy" and answer["order"]["qty"] == 3
        assert answer["order"].get("pending") is not True and held == {"SAMPLEA": 3, "SAMPLEB": 10}
        assert practice["cash"] < practice_before["cash"]
        assert changed == {"paper_broker.json"} | CURVE, changed
    elif path == "/api/order/cancel":
        assert answer["ok"] is True and answer["order"]["status"] == "cancelled" and answer["order"]["id"] == body["id"]
        assert rig.waiting() == [] and practice == practice_before
        assert changed == {LIMITS_FILE}, changed
    elif path == "/api/close":
        assert answer["ok"] is True and answer["order"]["side"] == "sell" and answer["order"]["qty"] == 10 and held == {}
        assert changed == {"paper_broker.json"} | CURVE, changed
    elif path == "/api/stop":
        assert answer == {"ok": True, "stop": {"type": "fixed", "value": 150.0}}
        assert practice["positions"]["SAMPLEB"]["stop"] == {"type": "fixed", "value": 150.0} and held == {"SAMPLEB": 10}
        assert "stop" not in practice_before["positions"]["SAMPLEB"]
        assert changed == {"paper_broker.json"}, changed
    elif path == "/api/practice/sell-preview":
        assert answer["symbol"] == "SAMPLEB" and answer["basis"] == "practice" and answer["qty"] == 4 and answer["held"] == 10 and answer["price"] == 200.0
        assert answer["sale_value"] == 800.0 and answer["proceeds"] == round(800.0 - answer["charges"], 2)
        assert changed == set(), "a preview with no 'held more than a year' tick writes nothing"
    elif path == "/api/practice/sell":
        assert answer["ok"] is True and answer["order"]["side"] == "sell" and answer["order"]["qty"] == 4 and answer["order"]["sold_from"] == "practice"
        assert held == {"SAMPLEB": 6} and practice["cash"] > practice_before["cash"]
        assert changed == {"paper_broker.json"} | CURVE, changed
    elif path == "/api/practice/copy-groww":
        assert answer["ok"] is True and answer["added"] == ["SAMPLEC"] and answer["skipped"] == [], answer
        assert held == {"SAMPLEB": 10, "SAMPLEC": 5} and practice["positions"]["SAMPLEC"]["source"] == "groww"
        assert practice["cash"] == practice_before["cash"], "a copy never spends practice cash"
        assert "Groww was not touched" in answer["message"]
    elif path == "/api/practice/reset-to-groww":
        assert answer["ok"] is True and answer["added"] == ["SAMPLEC"], answer
        assert held == {"SAMPLEC": 5} and practice["cash"] == START_CASH
    elif path == "/api/reset":
        assert answer == {"ok": True, "removed": ["paper_broker.json"]}
        assert practice is None and changed == {"paper_broker.json"}, changed
        assert (rig.state / "state.json").read_bytes() == json.dumps(LIVE_STATE).encode(), "state.json is byte for byte what it was"
    if copies:   # besides the practice account and its curve, a copy saves what it read from Groww (the holdings snapshot and a day's value): nothing else
        assert {"paper_broker.json"} | CURVE <= changed, changed
        assert changed <= {"paper_broker.json"} | CURVE | COPY_SIDE_FILES, changed
        assert json.loads((rig.state / "groww_holdings.json").read_text(encoding="utf-8"))["holdings"][0]["symbol"] == "SAMPLEC"
    if "state.json.bak" in changed:
        assert (rig.state / "state.json.bak").read_bytes() == json.dumps(LIVE_STATE).encode(), "the kept copy is the file as it was"


def test_the_copies_answer_the_documented_400_and_change_nothing_when_groww_does_not_give_the_holdings(rig, monkeypatch):
    rig.trip_handlers(monkeypatch, own=["copy_groww", "reset_to_groww"])
    rig.outage = True
    before = rig.files()
    for path in ("/demo/api/practice/copy-groww", "/demo/api/practice/reset-to-groww"):
        status, answer = rig.post(path, {})
        assert status == 400 and answer == {"error": "Groww didn't answer: RuntimeError: sample outage"}, (path, status, answer)
    assert _changed(before, rig.files()) <= {"prices/archive.sqlite"}, "a copy that could not read the holdings changed the practice account"
    assert rig.practice()["positions"].keys() == {"SAMPLEB"}
    rig.assert_groww_untouched_but_for(PRICE_READS | {"positions"})


def test_a_second_copy_asks_first_and_the_answer_is_the_engines_409(rig, monkeypatch):
    rig.trip_handlers(monkeypatch, own=["copy_groww"])
    assert rig.post("/demo/api/practice/copy-groww", {})[0] == 200
    before = rig.practice()
    status, answer = rig.post("/demo/api/practice/copy-groww", {})
    assert status == 409 and answer["needs_confirm"] is True and answer["error"].startswith("Already copied on "), (status, answer)
    assert rig.practice() == before
    status, answer = rig.post("/demo/api/practice/copy-groww", {"confirm_again": True})
    assert status == 200 and answer["merged"] == ["SAMPLEC"] and rig.practice()["positions"]["SAMPLEC"]["qty"] == 10, (status, answer)
    rig.assert_groww_untouched_but_for(PRICE_READS | {"positions"})


# -- 3. the same paths on the Live address ----------------------------------------------------------------------------
def test_the_practice_paths_on_the_live_address_are_refused_before_any_broker_is_read(rig, monkeypatch):
    """Eight of the nine are practice-only: on the Live address (no prefix) the armed server answers 403 in its own words, builds no Groww client, reads no broker
    and writes nothing. The ninth, `/api/reset`, is NOT refused on the Live address: there it is the Settings page's "Forget seen deals" (it removes state.json and
    never the practice account), it is on the settings list, and tests/test_next_settings_safety.py covers it. That is why the two practice methods of the Api client
    put the prefix on themselves: the same path without it means something else."""
    assert set(LIVE_WORDS) == set(NINE) - {"/api/reset"}
    real = App.broker

    def guarded(this):
        if this._parent is None and this.demo_trades is None:
            rig.hits.append("the Live app's broker")
            raise AssertionError("the Live address read the broker")
        return real.fget(this)
    monkeypatch.setattr(App, "broker", property(guarded))
    monkeypatch.setattr(App, "practice_broker", property(rig.boom("the practice account, from the Live address")))
    waiting_id = "0123456789"
    (rig.state / LIMITS_FILE).write_text(json.dumps([{"id": waiting_id, "symbol": "SAMPLEA", "side": "buy", "limit": 50.0, "qty": 2.0, "notional": None,
                                                      "validity": "gtc", "stop": None, "status": "open", "placed_at": "2026-12-15T11:00:00+05:30",
                                                      "day": "2026-12-15"}]), encoding="utf-8")
    before = rig.files()
    for path in sorted(LIVE_WORDS):
        body = {"id": waiting_id} if path == "/api/order/cancel" else NINE[path][1]
        status, answer = rig.post(path, body)
        assert status == 403 and answer == {"error": LIVE_WORDS[path]}, (path, status, answer)
        status, answer = rig.post(path, {})   # and with nothing in the body: still the refusal, never a different error first
        assert status == 403 and answer == {"error": LIVE_WORDS[path]}, (path, status, answer)
    assert rig.files() == before, "a refused request changed a file"
    assert rig.groww == [] and rig.groww_reads == [] and rig.hits == []
    assert {c[1] for c in rig.calls if c[0] in PRACTICE_METHODS} == {"live"}, "each refusal came from the Live app's own method"


# -- 4. while trading is stopped --------------------------------------------------------------------------------------
STOPPED_REFUSED = {"/api/order", "/api/close", "/api/practice/sell", "/api/practice/copy-groww", "/api/practice/reset-to-groww", "/api/reset"}
STOPPED_ALLOWED = {"/api/order/cancel", "/api/stop", "/api/practice/sell-preview"}


def test_while_stopped_six_practice_paths_are_refused_and_three_are_not(rig, monkeypatch):
    """Stopped means no new risk, on the practice side too: placing, closing, selling, copying and both resets answer 403 and change nothing. Cancelling a waiting
    order, changing a stop and the sell what-if still work. The two sets are written out here AND compared with the engine's own list, so a change to
    `ui.HALT_REFUSED_POSTS` that moves a practice path fails this test."""
    assert STOPPED_REFUSED | STOPPED_ALLOWED == set(NINE) and not STOPPED_REFUSED & STOPPED_ALLOWED
    assert set(NINE) & ui_mod.HALT_REFUSED_POSTS == STOPPED_REFUSED
    assert set(NINE) - ui_mod.HALT_REFUSED_POSTS == STOPPED_ALLOWED
    cancel_body = _body_for(rig, "/api/order/cancel")   # placed before the stop
    _halt(rig)
    built = len(rig.groww)
    rig.trip_handlers(monkeypatch, own=["cancel_limit_order", "set_stop", "sell_preview"])   # a refused path never reaches its handler: those are trip-wires here
    before = rig.files()
    for path in sorted(STOPPED_REFUSED):
        status, answer = rig.post("/demo" + path, NINE[path][1])
        assert status == 403 and answer["error"].startswith("HALT is set") and f"refusing to use {path}" in answer["error"], (path, status, answer)
    assert rig.files() == before, "a refusal changed a file"
    assert len(rig.waiting()) == 1 and rig.practice()["positions"].keys() == {"SAMPLEB"}
    wants = {"/api/order/cancel": {LIMITS_FILE}, "/api/stop": {"paper_broker.json"}, "/api/practice/sell-preview": set()}
    for path in sorted(STOPPED_ALLOWED):
        before = rig.files()
        status, answer = rig.post("/demo" + path, cancel_body if path == "/api/order/cancel" else NINE[path][1])
        assert status == 200, (path, status, answer)
        assert _changed(before, rig.files()) == wants[path], (path, _changed(before, rig.files()))
    assert rig.waiting() == [] and rig.practice()["positions"]["SAMPLEB"]["stop"] == {"type": "fixed", "value": 150.0}
    assert (rig.state / "HALT").exists(), "a practice path never releases the kill switch"
    assert len(rig.groww) == built, "while stopped no new Groww client is built (no token is used: runner._halted_token_error)"
    rig.assert_groww_untouched_but_for(PRICE_READS)


# -- 5. state.json ----------------------------------------------------------------------------------------------------
def test_a_practice_reset_leaves_state_json_byte_for_byte_and_resets_only_the_practice_account(rig, monkeypatch):
    rig.trip_handlers(monkeypatch, own=["reset"])
    state_before = (rig.state / "state.json").read_bytes()
    before = rig.files()
    assert rig.practice()["positions"].keys() == {"SAMPLEB"}
    status, answer = rig.post("/demo/api/reset", {})
    assert status == 200 and answer == {"ok": True, "removed": ["paper_broker.json"]}
    assert (rig.state / "state.json").read_bytes() == state_before == json.dumps(LIVE_STATE).encode()
    assert _changed(before, rig.files()) == {"paper_broker.json"} and not (rig.state / "paper_broker.json").exists()
    assert ("reset_practice", "live") in rig.calls and ("reset", "live") not in rig.calls, "the Live app's own reset (forget seen deals) never ran"
    status, answer = rig.post("/demo/api/reset", {})   # again, on an account that is already fresh: nothing to remove, nothing else touched
    assert status == 200 and answer == {"ok": True, "removed": []}
    assert (rig.state / "state.json").read_bytes() == state_before
    status, state = rig.get("/demo/api/state")
    assert state["positions"] == [] and state["account"]["cash"] == START_CASH
    assert [r["ticker"] for r in state["recommendations"]] == ["SAMPLEA"], "the recommendations are still there"
    rig.assert_groww_untouched_but_for(PRICE_READS)


# Which of the nine write state.json at all. Each of these adds one point to the practice curve (`practice_equity`) and nothing else; the other four leave the bytes alone.
WRITES_THE_CURVE = {"/api/order", "/api/close", "/api/practice/sell", "/api/practice/copy-groww", "/api/practice/reset-to-groww"}


def test_nothing_sent_under_the_practice_prefix_rewrites_the_real_agents_part_of_state_json(rig, monkeypatch):
    """All nine, one after another on one server (and a waiting order, a market buy and a marketable limit on the way). After each, state.json is read again: the
    seen deals, recommendations, runs, the Live curve, the GTT records and the real order history are exactly what they were, and no key was added except the practice
    curve. Exactly five routes write the file; a waiting limit order, a cancel, a stop, a preview and the reset do not."""
    rig.trip_handlers(monkeypatch, own=PRACTICE_METHODS)
    raw = (rig.state / "state.json").read_bytes()
    wrote = False
    steps = [("/api/order", WAITING, False), ("/api/order/cancel", None, False), ("/api/stop", NINE["/api/stop"][1], False),
             ("/api/practice/sell-preview", NINE["/api/practice/sell-preview"][1], False), ("/api/order", NINE["/api/order"][1], True),
             ("/api/order", {"symbol": "SAMPLEA", "side": "buy", "qty": 1, "limit_price": 150}, True),   # a limit above the price fills at once
             ("/api/practice/sell", NINE["/api/practice/sell"][1], True), ("/api/close", {"symbol": "SAMPLEA"}, True),
             ("/api/practice/copy-groww", {}, True), ("/api/practice/reset-to-groww", {}, True), ("/api/reset", {}, False)]
    assert {p for p, _, _ in steps} == set(NINE)
    assert {p for p, _, writes in steps if writes} == WRITES_THE_CURVE
    waiting_id = None
    for path, body, writes in steps:
        if path == "/api/order/cancel":
            body = {"id": waiting_id}
        status, answer = rig.post("/demo" + path, body)
        assert status == 200, (path, body, status, answer)
        if body is WAITING:
            waiting_id = answer["order"]["id"]
        now_raw = (rig.state / "state.json").read_bytes()
        assert (now_raw != raw) is writes, (path, body)
        raw = now_raw
        state = json.loads(raw)
        assert set(state) - set(LIVE_STATE) <= PRACTICE_STATE_KEYS, (path, set(state) - set(LIVE_STATE))
        for key, value in LIVE_STATE.items():
            assert state[key] == value, (path, key)
        wrote = wrote or writes
        assert bool(state.get("practice_equity")) is wrote, (path, state.get("practice_equity"))   # (points close in time are merged, so the length is not counted)
    assert FILLS_KEY not in json.loads(raw), "no stop-loss sale happened here (the stop checker's thread is not started by a request)"
    rig.assert_groww_untouched_but_for(PRICE_READS | {"positions"})


# -- 6. the practice state never speaks for the server ----------------------------------------------------------------
@pytest.mark.parametrize("auto_trade", [False, True], ids=["real orders on", "real orders on and automatic trading on"])
def test_the_practice_state_says_real_orders_are_off_while_the_server_is_armed(make_rig, auto_trade):
    """`GET /demo/api/state` is answered by the child app, which is BUILT with real orders off: on an armed server it says `page: "demo"`, `live_orders: false`,
    `settings.real_orders_persisted: false` and a mode that is never "live". `GET /api/state` on the same server says the truth: armed. So the new shell must read the
    mode (the armed badge, the stop strip's wording, anything that says whether real money can move) from `/api/state` ONLY, and use `/demo/api/state` for the
    practice account's figures alone. A shell that took its mode from the practice answer would tell the owner of an armed server that real orders are off."""
    rig = make_rig(auto_trade=auto_trade)
    status, demo = rig.get("/demo/api/state")
    assert status == 200 and demo["page"] == "demo"
    assert demo["live_orders"] is False and demo["settings"]["real_orders_persisted"] is False and demo["connections"]["groww_live_orders"] is False
    assert demo["settings"]["mode"] == ("paper" if auto_trade else "recommend") and demo["settings"]["mode"] != "live"
    assert demo["account"]["paper"] is True and [p["symbol"] for p in demo["positions"]] == ["SAMPLEB"] and demo["performance"]["starting_cash"] == START_CASH
    assert demo["protection"] is None
    assert rig.live_clients() == [], "reading the practice state builds no client that can place an order"
    assert {name for _, name in rig.groww_reads} <= PRICE_READS, rig.groww_reads
    status, live = rig.get("/api/state")
    assert status == 200 and live["page"] == "live"
    assert live["live_orders"] is True and live["settings"]["real_orders_persisted"] is True and live["connections"]["groww_live_orders"] is True
    assert live["settings"]["mode"] == "live" and live["settings"]["auto_trade_persisted"] is True   # (the saved file says automatic; memory is the variant's)
    assert live["account"]["paper"] is False and live["performance"] is None and live["limit_orders"] == [] and live["stop_fills"] == []
    assert live["halt"] == demo["halt"], "the stop is the one thing both answers must agree on (one state folder)"
    assert rig.hits == [], rig.hits


# -- 7. reads through the practice prefix -----------------------------------------------------------------------------
def test_the_size_and_look_up_reads_under_the_practice_prefix_use_the_practice_account_and_a_read_only_price(rig):
    """`/demo/api/size` and `/demo/api/lookup` answer from the practice account. Groww is asked for a PRICE only, on a client built read-only (real orders off);
    the real account, the real holdings and the order-capable client are never touched. The same two reads on the Live address of an armed server do build the
    order-capable client and read the real account, which is why the practice order form must ask under the prefix."""
    status, size = rig.get("/demo/api/size?ticker=SAMPLEA")
    assert status == 200 and size["ticker"] == "SAMPLEA" and size["price"] == 100.0 and size["qty"] > 0
    assert START_CASH * 0.99 < size["equity"] < START_CASH, "sized on the practice account's equity (the starting cash less the seed buy's charges)"
    status, look = rig.get("/demo/api/lookup?ticker=SAMPLEB")
    assert status == 200 and look["ticker"] == "SAMPLEB" and look["price"] == 200.0 and look["position"]["qty"] == 10
    assert rig.live_clients() == [] and rig.hits == []
    assert rig.groww and {name for _, name in rig.groww_reads} == {"latest_price"}, rig.groww_reads
    del rig.groww_reads[:]
    status, size = rig.get("/api/size?ticker=SAMPLEA")   # the contrast: the Live address
    assert status == 200 and size["equity"] == 500000.0
    assert len(rig.live_clients()) == 1 and (True, "account") in rig.groww_reads, "the Live address sizes on the real account, through the order-capable client"
    assert rig.hits == [], "and even there it is a read: nothing is placed"


# -- 8. other methods and near misses ---------------------------------------------------------------------------------
def test_a_get_on_any_of_the_nine_under_the_practice_prefix_does_nothing(rig, monkeypatch):
    rig.trip_handlers(monkeypatch)   # every POST handler is a trip-wire: a GET must reach none of them
    before = rig.files()
    del rig.calls[:]
    for path in sorted(NINE):
        for query in ("", "?symbol=SAMPLEB&qty=4&side=sell&id=0123456789"):
            status, answer = rig.get("/demo" + path + query)
            assert status == 404 and answer == {"error": "not found"}, (path, query, status, answer)
    assert rig.files() == before
    assert not [c for c in rig.calls if c[0] in PRACTICE_METHODS], rig.calls
    assert rig.groww == [] and rig.hits == []


NEAR_MISSES = {   # a path the shell never sends under the prefix, and what the child app answers if something did
    "/api/approvals/approve": ({"id": "sample-offer-1"}, "approvals are on the Live page only"),
    "/api/approvals/review": ({"id": "sample-offer-1"}, "approvals are on the Live page only"),
    "/api/approvals/reject": ({"id": "sample-offer-1"}, "approvals are on the Live page only"),
    "/api/approvals/enable": ({"enabled": True, "confirm": "ENABLE"}, "approvals are on the Live page only"),
    "/api/approvals/budget": ({"budget": 90000, "confirm": "RAISE"}, "approvals are on the Live page only"),
    "/api/approvals/max-order": ({"pct": 10, "confirm": "RAISE"}, "approvals are on the Live page only"),
    "/api/settings": ({"auto_trade": True, "confirm_real": "REAL", "groww_live_orders": True}, "Settings change the real agent: do this on the Live page"),
    "/api/kill-switch": ({"confirm": "HALT", "cancel_gtt": True}, "The kill switch stops the real agent: do this on the Live page"),
    "/api/groww/refresh": ({}, "Refresh from Groww: do this on the Live page"),
    "/api/groww-test": ({}, "The Groww connection test: do this on the Live page"),
    "/api/groww-report": ({"name": "sample.xlsx", "data": ""}, "Importing a Groww report: do this on the Live page"),
}


def test_the_paths_that_control_the_real_agent_are_refused_under_the_practice_prefix(rig):
    """Approvals (all six), settings, the kill switch, the Groww refresh, test and report import: sent to `/demo/api/...` the REAL handlers run on the child app and
    each answers 403 in the server's words. No file changes, the settings in memory stay as they were, no Groww client is built and no trip-wire (the approvals
    engine, the kill switch, a notifier, an order) fires."""
    before, memory = rig.files(), dict(vars(rig.settings))
    for path, (body, words) in NEAR_MISSES.items():
        status, answer = rig.post("/demo" + path, body)
        assert status == 403 and answer == {"error": words}, (path, status, answer)
    assert rig.files() == before and vars(rig.settings) == memory
    assert not (rig.state / "HALT").exists() and (rig.state / ".env").read_text(encoding="utf-8") == ARMED_ENV
    assert rig.groww == [] and rig.hits == []
    assert {c[1] for c in rig.calls if c[0] in ("approvals", "save_settings", "kill_switch", "refresh_from_groww", "groww_test", "import_groww_report")} == {"demo"}


def test_a_near_miss_of_a_practice_path_under_the_prefix_is_not_found_and_changes_nothing(rig, monkeypatch):
    rig.trip_handlers(monkeypatch)
    before = rig.files()
    for path in ("/api/order/", "/api/Order", "/api/orders", "/api/order/cancel/0123456789", "/api/practice", "/api/practice/sell/", "/api/practice/buy",
                 "/api/reset/", "/api/close/SAMPLEB", "/api/stop/SAMPLEB", "/demo/api/order", "/demo/api/reset"):
        status, answer = rig.post("/demo" + path, {"symbol": "SAMPLEB", "side": "sell", "qty": 1})
        assert status == 404 and answer == {"error": "not found"}, (path, status, answer)
    assert rig.files() == before and rig.groww == [] and rig.hits == []
