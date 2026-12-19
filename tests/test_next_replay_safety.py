"""The Replay page (stage 8a), task 1: the engine boundary of the new shell's replay allow-list.

The Api client may send exactly seven replay POSTs. These tests run the REAL server handler (`ui.make_handler`) over a real `ReplayApp`
with fakes (no network, no key, no broker) and prove that each of the seven reaches only `ReplayApp.route`: never an order, an
approval, a setting, the budget, the practice account or the kill switch, and never a Groww broker. Invented names only."""
import hashlib
import http.client
import inspect
import json
import re
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from trading_agent.replay import claude as replay_claude
from trading_agent.replay.web import ReplayApp
from trading_agent.ui import App, make_server

from .replay_fakes import FakeUniverse, market, top_by_6m

ROOT = Path(__file__).resolve().parents[1]
API_CLIENT = ROOT / "trading_agent" / "ui" / "next" / "services" / "api-client.js"
ROUTE_SOURCE = inspect.getsource(ReplayApp.route)   # read before any test wraps the method
ACTIONS = ["step", "order", "auto-stop", "end", "ask", "tool"]

# Every App method that `ui.py`'s `_post` dispatches to (read from `_post`, ui.py, "elif path == ..."), plus the HALT check and the kill switch's own
# engine. A replay POST must call none of them.
FORBIDDEN_APP_METHODS = [
    "halted", "ask", "import_groww_report", "kill_switch", "run_integration", "paper_order", "cancel_limit_order", "set_stop", "copy_groww",
    "sell_preview", "practice_sell", "reset_to_groww", "close_position", "digest_preview", "groww_test", "refresh_from_groww", "start_factor_backtest",
    "start_signal_lab", "dismiss", "restore", "save_settings", "reset", "start_backtest", "start_screen", "approvals",
]


class FakeNews:
    def announcement_history(self, symbol):
        return [{"at": "2021-03-10 10:00:00", "category": "Updates", "text": f"{symbol} update", "file": ""}]

    def for_symbol(self, symbol, days=60, until=None):
        return {"items": [{"at": "2021-03-10 10:00:00", "category": "Updates", "text": f"{symbol} news"}], "error": None}


class FakeDeals:
    """The deals fetcher: nothing was disclosed (and nothing is downloaded)."""

    def fetch(self, kind, start, end):
        return [], True


class FakeClaude:
    """A stand-in for the Anthropic client: one forced tool answer, counted."""

    def __init__(self):
        self.calls = 0
        self.messages = self

    def create(self, **kw):
        self.calls += 1
        return SimpleNamespace(model="claude-test", content=[SimpleNamespace(type="tool_use", input={
            "summary": "A calm day.", "recommendations": [{"action": "buy", "ticker": "D", "headline": "h", "rationale": "r", "confidence": "low"}]})])


def _wait(job):
    for _ in range(500):
        if job.finished_at:
            return job
        time.sleep(0.02)
    raise AssertionError("job did not finish")


def _digest(root: Path, skip: str = "replay"):
    """{relative path: sha256 of the bytes} for every file under root, except under the top folder `skip`."""
    out = {}
    for f in sorted(root.rglob("*")):
        rel = f.relative_to(root)
        if f.is_file() and rel.parts[0] != skip:
            out[rel.as_posix()] = hashlib.sha256(f.read_bytes()).hexdigest()
    return out


class Rig:
    def __init__(self, settings):
        settings.market = "in"
        self.settings = settings
        state = settings.state_dir
        state.mkdir(parents=True, exist_ok=True)
        # files an order, an approval, a setting or the practice account would change; seeded so "byte-identical" says something
        (state / ".env").write_text("TA_SAMPLE_SETTING=1\n", encoding="utf-8")
        (state / "live_approval.json").write_text(json.dumps({"on": False, "mode": "dry"}), encoding="utf-8")
        (state / "pb.json").write_text(json.dumps({"cash": 80000.0, "positions": {}, "orders": []}), encoding="utf-8")
        self.app = App(settings, dotenv=state / ".env")
        self.claude = FakeClaude()
        self.replay = ReplayApp(self.app, source=market(), universe_factory=lambda name: FakeUniverse(), news_client=FakeNews(),
                                client_factory=lambda: self.claude, today_fn=lambda: "2026-10-09", screen_fn=top_by_6m, deals_fetcher=FakeDeals())
        self.app._replay = self.replay
        self.seen = []
        original = ReplayApp.route
        seen = self.seen

        def spy(this, method, path, query, body):
            seen.append((method, path))
            return original(this, method, path, query, body)
        self.spy = spy
        self.srv = make_server(self.app, "127.0.0.1", 0)
        self.port = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def close(self):
        self.srv.shutdown()
        self.srv.server_close()
        self.replay.close()

    def request(self, method, path, body=None, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=60)
        try:
            h = {"Origin": f"http://127.0.0.1:{self.port}", "Accept": "application/json"}
            data = None
            if method == "POST":
                h["Content-Type"] = "application/json"
                data = json.dumps(body if body is not None else {}).encode()
            h.update(headers or {})
            c.request(method, path, body=data, headers=h)
            r = c.getresponse()
            text = r.read().decode("utf-8", "replace")
            try:
                return r.status, json.loads(text)
            except ValueError:
                return r.status, text
        finally:
            c.close()

    def start_replay(self, name="Sample replay one"):
        status, job = self.request("POST", "/replay/api/trials", {"name": name, "start": "2021-03-15", "cash": 100000,
                                                                 "universe": "NIFTYMIDCAP150", "top": 3, "dividends": "reinvest"})
        assert status == 202, job
        done = _wait(next(j for j in self.app.jobs if j.id == job["id"]))
        assert done.ok, done.message
        return done.result["slug"]


@pytest.fixture
def rig(settings, monkeypatch):
    r = Rig(settings)
    monkeypatch.setattr(ReplayApp, "route", r.spy)
    yield r
    r.close()


def _forbid(monkeypatch):
    """Every order, approval, settings, kill-switch and practice handler, and the Groww broker, fail the test if reached."""
    def boom(name):
        def f(*a, **k):
            raise AssertionError(f"a replay request reached {name}")
        return f
    for name in FORBIDDEN_APP_METHODS:
        assert hasattr(App, name), name   # a renamed handler must not silently drop out of this list
        monkeypatch.setattr(App, name, boom("App." + name))
    import trading_agent.groww as groww
    import trading_agent.killswitch as killswitch
    import trading_agent.runner as runner
    monkeypatch.setattr(groww.GrowwBroker, "__init__", boom("GrowwBroker.__init__"))
    monkeypatch.setattr(runner, "make_groww", boom("runner.make_groww"))
    monkeypatch.setattr(killswitch, "engage", boom("killswitch.engage"))


# -- 1. the client's list is the engine's list --------------------------------------------------------------------
def _client_actions():
    text = API_CLIENT.read_text(encoding="utf-8")
    m = re.search(r"var REPLAY_ACTIONS = Object\.freeze\(\[([^\]]*)\]\);", text)
    assert m, "api-client.js has no frozen REPLAY_ACTIONS list"
    create = re.search(r'var REPLAY_CREATE = "([^"]+)";', text)
    assert create, "api-client.js has no REPLAY_CREATE"
    return re.findall(r'"([^"]+)"', m.group(1)), create.group(1)


def test_the_clients_replay_actions_are_exactly_the_engines_post_routes():
    src = inspect.getsource(ReplayApp.route)
    engine_actions = re.findall(r'method == "POST" and action == "([a-z-]+)"', src)
    engine_paths = re.findall(r'method == "POST" and path == "([^"]+)"', src)
    client_actions, client_create = _client_actions()
    assert sorted(engine_actions) == sorted(client_actions) == sorted(ACTIONS), (engine_actions, client_actions)
    assert engine_paths == [client_create] == ["/replay/api/trials"], (engine_paths, client_create)
    # nothing else in the router sends: every POST test in it is one of the lines above
    assert len(re.findall(r'method == "POST"', src)) == len(engine_actions) + len(engine_paths)


# -- 2. every replay POST reaches the replay router and nothing else ----------------------------------------------
def test_every_replay_post_the_client_accepts_reaches_the_replay_router_and_nothing_else(rig, monkeypatch):
    slug = rig.start_replay()
    before = _digest(rig.settings.state_dir)
    assert {"pb.json", "live_approval.json", ".env"} <= set(before)
    _forbid(monkeypatch)
    rig.seen.clear()
    steps = [
        ("/replay/api/trials", {"name": "Sample replay two", "start": "2021-03-15", "cash": 100000, "universe": "NIFTYMIDCAP150", "top": 3, "dividends": "cash"}, 202),
        (f"/replay/api/trial/{slug}/order", {"symbol": "D", "side": "buy", "qty": 5}, 200),
        (f"/replay/api/trial/{slug}/auto-stop", {"on": True}, 200),
        (f"/replay/api/trial/{slug}/step", {"by": "week"}, 202),
        (f"/replay/api/trial/{slug}/tool", {"kind": "signal_lab", "years": 1}, 202),
        (f"/replay/api/trial/{slug}/ask", {"ticker": "D"}, 200),
        (f"/replay/api/trial/{slug}/end", {}, 200),
    ]
    assert [p.split("/")[-1] for p, _, _ in steps[1:]] == ["order", "auto-stop", "step", "tool", "ask", "end"]
    assert sorted(p.split("/")[-1] for p, _, _ in steps[1:]) == sorted(ACTIONS)
    for path, body, want in steps:
        n = len(rig.app.jobs)
        status, answer = rig.request("POST", path, body)
        assert status == want, (path, status, answer)
        assert rig.seen[-1] == ("POST", path), "the replay router saw exactly this path"
        if status == 202:   # a job: wait for it so the next call finds the replay free
            assert answer["kind"].startswith("replay_"), answer
            _wait(next(j for j in rig.app.jobs if j.id == answer["id"]))
            assert len(rig.app.jobs) == n + 1
    assert [s[1] for s in rig.seen if s[0] == "POST"] == [p for p, _, _ in steps]
    assert all(s[0] == "POST" for s in rig.seen)
    after = _digest(rig.settings.state_dir)
    # the replay's own files are the only ones allowed to appear; nothing else changed by a byte
    new = {k for k in after if k not in before}
    assert all(k.startswith("cache/") for k in new) or not new, new   # a cache of the fake deals feed, never an account file
    assert {k: v for k, v in after.items() if k in before} == before, "an order, approval, setting or practice file changed"
    assert (rig.settings.state_dir / "replay" / slug).is_dir()
    # a practice order inside the replay changed the replay's own account, in the replay's own folder
    assert (rig.settings.state_dir / "replay" / slug / "you.json").exists()


def test_a_replay_address_is_never_answered_by_the_dashboards_own_handlers(rig, monkeypatch):
    """The same paths with a body the router refuses: still the router's own 400/404, never an order or settings answer."""
    slug = rig.start_replay()
    _forbid(monkeypatch)
    before = _digest(rig.settings.state_dir)
    for path in (f"/replay/api/trial/{slug}/order", f"/replay/api/trial/{slug}/step", f"/replay/api/trial/{slug}/auto-stop", f"/replay/api/trial/{slug}/tool",
                 f"/replay/api/trial/{slug}/end", f"/replay/api/trial/{slug}/ask", "/replay/api/trials"):
        status, answer = rig.request("POST", path, {"symbol": "ZZZ", "side": "sideways", "by": "decade", "kind": "screen", "confirm": "HALT", "ticker": "../../state"})
        assert isinstance(answer, dict) and "error" in answer or status in (200, 202), (path, status, answer)
        assert rig.seen[-1][1] == path
    assert _digest(rig.settings.state_dir) == before or {k: v for k, v in _digest(rig.settings.state_dir).items() if k in before} == before


# -- 3. Claude is called only by ask -------------------------------------------------------------------------------
def test_only_ask_calls_claude(rig, monkeypatch):
    counter = {"n": 0}
    original = replay_claude.request_view

    def counted(*a, **k):
        counter["n"] += 1
        return original(*a, **k)
    monkeypatch.setattr(replay_claude, "request_view", counted)
    # the position-size read looks a company name up on NSE; a fake keeps this test off the network
    monkeypatch.setattr(App, "resolve", lambda self, typed: (str(typed).upper(), None))   # no company-name look-up over the network
    slug = rig.start_replay()
    sends = [(f"/replay/api/trial/{slug}/order", {"symbol": "D", "side": "buy", "qty": 1}), (f"/replay/api/trial/{slug}/auto-stop", {"on": True}),
             (f"/replay/api/trial/{slug}/step", {"by": "week"}), (f"/replay/api/trial/{slug}/tool", {"kind": "factor_backtest", "years": 1})]
    for path, body in sends:
        status, answer = rig.request("POST", path, body)
        assert status in (200, 202), (path, status, answer)
        if status == 202:
            _wait(next(j for j in rig.app.jobs if j.id == answer["id"]))
    for read in ("/replay/api/meta", "/replay/api/trials", f"/replay/api/trial/{slug}", f"/replay/api/trial/{slug}/lookup?ticker=D&news=0",
                 f"/replay/api/trial/{slug}/news?ticker=D", f"/replay/api/trial/{slug}/deals?days=30", f"/replay/api/trial/{slug}/size?ticker=D&risk_pct=1&max_pct=10",
                 f"/replay/api/trial/{slug}/cost?amount=25000", f"/replay/api/trial/{slug}/tools"):
        assert rig.request("GET", read)[0] == 200, read
    status, _ = rig.request("POST", f"/replay/api/trial/{slug}/end", {})
    assert status == 200
    assert rig.request("GET", f"/replay/api/trial/{slug}/deals-summary")[0] == 200
    assert counter["n"] == 0 and rig.claude.calls == 0, "nothing but ask may call Claude"
    # a second, open replay: one ask is one call
    slug2 = rig.start_replay("Sample replay two")
    status, answer = rig.request("POST", f"/replay/api/trial/{slug2}/ask", {})
    assert status == 200 and answer["hindsight"] is True, answer
    assert counter["n"] == 1 and rig.claude.calls == 1


# -- 4. while trading is stopped ----------------------------------------------------------------------------------
def test_replay_actions_are_accepted_while_trading_is_stopped_and_place_no_real_order(rig, monkeypatch):
    slug = rig.start_replay()
    state = rig.settings.state_dir
    (state / "HALT").write_text(json.dumps({"at": "2026-12-16T10:00:00+05:30", "by": "test", "cancel_gtt": False}), encoding="utf-8")
    from trading_agent import killswitch
    assert killswitch.status(state) is not None
    import trading_agent.groww as groww
    import trading_agent.runner as runner
    monkeypatch.setattr(groww.GrowwBroker, "__init__", lambda *a, **k: (_ for _ in ()).throw(AssertionError("Groww was built")))
    monkeypatch.setattr(runner, "make_groww", lambda *a, **k: (_ for _ in ()).throw(AssertionError("Groww was built")))
    # the dashboard's own order route is refused while stopped (so the contrast is real) ...
    status, answer = rig.request("POST", "/api/order", {"symbol": "D", "side": "buy", "qty": 1})
    assert status == 403 and "HALT" in json.dumps(answer), (status, answer)
    # ... and the replay's are not, because the replay never touches a real or practice account
    status, answer = rig.request("POST", f"/replay/api/trial/{slug}/order", {"symbol": "D", "side": "buy", "qty": 2})
    assert status == 200 and answer["order"]["status"] == "filled", (status, answer)
    status, answer = rig.request("POST", f"/replay/api/trial/{slug}/step", {"by": "week"})
    assert status == 202 and answer["ok"] is not False, answer
    assert _wait(next(j for j in rig.app.jobs if j.id == answer["id"])).ok
    assert (state / "HALT").exists(), "a replay request never releases the kill switch"
    assert killswitch.status(state)["by"] == "test"
    assert json.loads((state / "pb.json").read_text(encoding="utf-8"))["positions"] == {}, "the practice account was not touched"


# -- 5. the same fact, asked of the running router instead of its source ------------------------------------------------
EXTRA_WORDS = ["reset", "delete", "remove", "settings", "kill", "kill-switch", "approve", "reject", "review", "order-real", "close", "cancel", "stop", "halt",
               "release", "dismiss", "restore", "budget", "enable", "copy", "sell", "buy", "practice", "groww", "refresh", "run", "screen", "backtest",
               "rename", "export", "import", "save", "start", "create", "update", "undo", "reopen", "restart"]


def test_exactly_the_six_per_replay_actions_answer_anything_but_404_to_a_post(rig, monkeypatch):
    """Every word the router's source names as an action, and a list of plausible extras, is POSTed to the real handler. Only the six
    the client lists answer; any other route, written in any style, would answer something other than 404 and fail this."""
    slug = rig.start_replay()
    src_words = set(re.findall(r'"([a-z][a-z-]*)"', ROUTE_SOURCE))
    words = sorted((src_words | set(EXTRA_WORDS)) - set(ACTIONS))
    assert {"lookup", "news", "deals", "reset", "kill-switch"} <= set(words)
    _forbid(monkeypatch)
    before = _digest(rig.settings.state_dir)
    for w in words:
        status, answer = rig.request("POST", f"/replay/api/trial/{slug}/{w}", {"confirm": "HALT"})
        assert status == 404, (w, status, answer)
        status, _ = rig.request("POST", f"/replay/api/{w}", {})
        assert status == 404, ("/replay/api/" + w, status)
    for path in ("/replay/api/meta", "/replay/api/job/1", f"/replay/api/trial/{slug}", f"/replay/api/trial/{slug}/", "/replay/api/trials/", "/replay/api/trial"):
        assert rig.request("POST", path, {})[0] == 404, path
    assert _digest(rig.settings.state_dir) == before
    answered = []
    for w in [a for a in ACTIONS if a != "end"] + ["end"]:
        status, answer = rig.request("POST", f"/replay/api/trial/{slug}/{w}", {"by": "week", "kind": "signal_lab", "years": 1, "symbol": "D", "side": "buy", "qty": 1})
        if status != 404:
            answered.append(w)
        if status == 202:
            _wait(next(j for j in rig.app.jobs if j.id == answer["id"]))
    assert answered == [a for a in ACTIONS if a != "end"] + ["end"], answered
    assert rig.request("POST", "/replay/api/trials", {"name": "Sample replay three", "start": "2021-03-15", "cash": 100000, "universe": "NIFTYMIDCAP150",
                                                       "top": 3, "dividends": "cash"})[0] == 202


# -- 6. Ask Claude (task 7): one paid call per ask, none for anything else, none for a refused ask --------------------
def test_each_ask_makes_exactly_one_claude_call_and_a_refused_ask_makes_none(rig, monkeypatch):
    """The real handler and the FAKE client: N asks are N calls (one each, with or without a stock), and an ask the engine refuses (a bad stock, an ended replay,
    a replay that is busy) makes no call. The page sends one ask per confirmed press, so the engine's count is the page's count."""
    counter = {"n": 0}
    original = replay_claude.request_view

    def counted(*a, **k):
        counter["n"] += 1
        return original(*a, **k)
    monkeypatch.setattr(replay_claude, "request_view", counted)
    monkeypatch.setattr(App, "resolve", lambda self, typed: (str(typed).upper(), None))
    slug = rig.start_replay("Sample replay two")
    for i, body in enumerate([{}, {"ticker": "D"}, {"ticker": None}, {"ticker": "d"}], start=1):
        status, answer = rig.request("POST", f"/replay/api/trial/{slug}/ask", body)
        assert status == 200 and answer["hindsight"] is True, (body, status, answer)
        assert counter["n"] == i and rig.claude.calls == i, f"ask {i}: one call each"
    status, snap = rig.request("GET", f"/replay/api/trial/{slug}")
    assert status == 200 and snap["claude_presses"] == 4 and len(snap["claude"]) == 4
    calls = rig.claude.calls
    status, answer = rig.request("POST", f"/replay/api/trial/{slug}/ask", {"ticker": "bad one!"})   # a stock the engine's own check refuses
    assert status == 400 and rig.claude.calls == calls, (status, answer)
    lock = rig.replay._trial_lock(slug)
    assert lock.acquire(blocking=False)
    try:
        status, answer = rig.request("POST", f"/replay/api/trial/{slug}/ask", {})   # the replay is busy: refused with 409, nothing called
        assert status == 409 and rig.claude.calls == calls, (status, answer)
    finally:
        lock.release()
    assert rig.request("POST", f"/replay/api/trial/{slug}/end", {})[0] == 200
    status, answer = rig.request("POST", f"/replay/api/trial/{slug}/ask", {})   # the engine refuses an ask on an ended replay: the page offers none
    assert status == 400 and "ended" in answer["error"] and rig.claude.calls == calls and counter["n"] == calls
    status, snap = rig.request("GET", f"/replay/api/trial/{slug}")
    assert snap["claude_presses"] == 4, "a refused ask is not counted"


def test_no_other_replay_action_calls_claude_even_when_asked_many_times(rig, monkeypatch):
    monkeypatch.setattr(App, "resolve", lambda self, typed: (str(typed).upper(), None))
    slug = rig.start_replay()
    for _ in range(3):
        for path, body in [(f"/replay/api/trial/{slug}/order", {"symbol": "D", "side": "buy", "qty": 1}), (f"/replay/api/trial/{slug}/auto-stop", {"on": False}),
                           (f"/replay/api/trial/{slug}/tool", {"kind": "signal_lab", "years": 1}), (f"/replay/api/trial/{slug}/step", {"by": "week"})]:
            status, answer = rig.request("POST", path, body)
            if status == 202 and answer.get("ok") is not False:
                _wait(next(j for j in rig.app.jobs if j.id == answer["id"]))
    for read in (f"/replay/api/trial/{slug}", f"/replay/api/trial/{slug}/lookup?ticker=D&news=0", f"/replay/api/trial/{slug}/size?ticker=D&risk_pct=1&max_pct=10",
                 f"/replay/api/trial/{slug}/cost?amount=25000", f"/replay/api/trial/{slug}/tools", f"/replay/api/trial/{slug}/deals?days=30"):
        assert rig.request("GET", read)[0] == 200, read
    assert rig.request("POST", f"/replay/api/trial/{slug}/end", {})[0] == 200
    assert rig.claude.calls == 0
