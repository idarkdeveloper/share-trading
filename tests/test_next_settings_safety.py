"""The Settings page (stage 9, part C), task 13: the engine boundary of the new shell's third, separate list of sending addresses.

The Api client may send a settings change to exactly seven addresses (`SETTINGS_POSTS` in services/api-client.js), and only services/settings-service.js asks it to.
These tests run the REAL server handler (`ui.make_server`) over a real `App` on a temp state folder (fakes only: no network, no key, no broker, no AI) and prove that
each of the seven reaches only its own engine method and nothing else that trades, spends or switches anything; that `/api/groww-test`, the kill switch and
every other route are on no list; that while trading is stopped exactly what the owner decided is refused (stopped means no new risk) and nothing else; and that
`GROWW_LIVE_ORDERS` cannot be written through any of the seven. Invented names only."""
from __future__ import annotations

import http.client
import inspect
import json
import re
import threading
from datetime import datetime
from pathlib import Path

import pytest

from trading_agent import live_approval as la
from trading_agent import live_offers as lo
from trading_agent import ui as ui_mod
from trading_agent.timezones import IST
from trading_agent.ui import App, make_server

from .test_next_replay_safety import FORBIDDEN_APP_METHODS, _digest

ROOT = Path(__file__).resolve().parents[1]
API_CLIENT = ROOT / "trading_agent" / "ui" / "next" / "services" / "api-client.js"
NOW = datetime(2026, 12, 15, 11, 0, tzinfo=IST)   # a Tuesday, market open
GREEN = {"green": True, "criteria": [{"name": "Sample check", "ok": True, "text": "fine (invented)"}]}

# The seven addresses, each with the App method it must reach (and the approvals action word where the method is `approvals`), and one valid body.
SEVEN = {
    "/api/settings": ("save_settings", None, {"telegram_alerts": True}),
    "/api/approvals/enable": ("approvals", "enable", {"enabled": False}),
    "/api/approvals/budget": ("approvals", "budget", {"budget": 10000}),
    "/api/approvals/max-order": ("approvals", "max-order", {"pct": 2}),
    "/api/integration/run": ("run_integration", None, {}),
    "/api/digest/preview": ("digest_preview", None, {"kind": "morning", "summary": False}),
    "/api/reset": ("reset", None, {}),
}
LA_FUNCTIONS = {"enable": "api_enable", "budget": "api_budget", "max-order": "api_max_order"}
ALL_LA = ("api_review", "api_approve", "api_reject", "api_budget", "api_max_order", "api_enable")


class Rig:
    """The real handler on 127.0.0.1 over an App on a temp state folder, with files an order, an approval, a setting or the practice account would change."""

    def __init__(self, settings, monkeypatch):
        settings.market = "in"
        settings.live_approval = True
        self.settings = settings
        self.state = settings.state_dir
        self.state.mkdir(parents=True, exist_ok=True)
        (self.state / ".env").write_text("TA_SAMPLE_SETTING=1\n", encoding="utf-8")
        (self.state / "state.json").write_text(json.dumps({"seen": [], "recommendations": [], "runs": []}), encoding="utf-8")
        (self.state / "paper_broker.json").write_text(json.dumps({"cash": 80000.0, "positions": {}, "orders": []}), encoding="utf-8")
        (self.state / "live_approval.json").write_text(json.dumps({"live_enabled": False}), encoding="utf-8")
        (self.state / lo.BUDGET_FILE).write_text(json.dumps({"budget": 20000, "max_order_pct": 5}), encoding="utf-8")
        (self.state / lo.OFFERS_FILE).write_text(json.dumps({"offers": {}}), encoding="utf-8")
        (self.state / "cache").mkdir(exist_ok=True)
        (self.state / "cache" / "nse_holidays.json").write_text(json.dumps({"2026-12-25": "Sample holiday"}), encoding="utf-8")
        monkeypatch.setattr(la, "scorecard_for", lambda s, now=None: GREEN)   # the real card reads prices: not in a test of the boundary
        self.app = App(settings, dotenv=self.state / ".env")
        self.app.clock = lambda: NOW
        self.calls: list[str] = []
        self.hits: list[str] = []
        self.approval_actions: list[str] = []
        self.summary_flags: list[bool] = []
        self.integration_runs = 0
        self.integration_done = threading.Event()
        self._spy(monkeypatch)
        self.srv = make_server(self.app, "127.0.0.1", 0)
        self.port = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def _spy(self, monkeypatch):
        rig = self
        for name, fn in list(vars(App).items()):
            if not inspect.isfunction(fn) or (name.startswith("__") and name.endswith("__")):
                continue

            def make(name=name, fn=fn):
                def spy(this, *a, **k):
                    rig.calls.append(name)
                    if name == "approvals":
                        rig.approval_actions.append(a[0] if a else k.get("action"))
                    return fn(this, *a, **k)
                return spy
            monkeypatch.setattr(App, name, make())

        def fake_email(this, kind, with_summary=False, groww=None):   # the email is built by the engine from market data: a stand-in, so no network and no AI
            rig.summary_flags.append(with_summary)
            return {"subject": f"Sample {kind} email", "text": "Sample text", "html": "<p>Sample</p>", "writer": "template", "images": {}}
        monkeypatch.setattr(App, "digest_email", fake_email)

        import trading_agent.integration as integration

        def fake_run(settings, notifier=None, holidays=None, **k):
            rig.integration_runs += 1
            rig.integration_done.set()
        monkeypatch.setattr(integration, "run_and_record", fake_run)

    def trip(self, monkeypatch, own_methods, own_actions=()):
        """Every other order, approval, settings, kill-switch and practice handler, the Groww broker and entry points, and the AI client: reached = recorded and raised."""
        rig = self

        def boom(name):
            def f(*a, **k):
                rig.hits.append(name)
                raise AssertionError(f"a settings request reached {name}")
            return f
        own = set(own_methods) | ({"halted"} if set(own_methods) & {"run_integration", "reset"} else set())   # the two routes the stop refuses call `halted` first
        for name in FORBIDDEN_APP_METHODS:
            assert name in vars(App), name   # a renamed handler must not silently drop out of the list
            if name not in own:
                monkeypatch.setattr(App, name, boom("App." + name))
        for name in ALL_LA:
            assert hasattr(la, name), name
            if name not in [LA_FUNCTIONS[a] for a in own_actions]:
                monkeypatch.setattr(la, name, boom("live_approval." + name))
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

    def post(self, path, body):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=30)
        try:
            h = {"Origin": f"http://127.0.0.1:{self.port}", "Accept": "application/json", "Content-Type": "application/json"}
            c.request("POST", path, body=json.dumps(body).encode(), headers=h)
            r = c.getresponse()
            text = r.read().decode("utf-8", "replace")
            try:
                return r.status, json.loads(text)
            except ValueError:
                return r.status, text
        finally:
            c.close()


@pytest.fixture
def rig(settings, monkeypatch):
    r = Rig(settings, monkeypatch)
    yield r
    r.close()


def _halt(rig):
    (rig.state / "HALT").write_text(json.dumps({"at": "2026-12-15T10:00:00+05:30", "by": "test", "cancel_gtt": False}), encoding="utf-8")


def _client_list():
    text = API_CLIENT.read_text(encoding="utf-8")
    m = re.search(r"var SETTINGS_POSTS = Object\.freeze\(\[([^\]]*)\]\);", text)
    assert m, "api-client.js has no frozen SETTINGS_POSTS list"
    return re.findall(r'"([^"]+)"', m.group(1))


def _client_lists_of(text):
    return {name: re.findall(r'"([^"]+)"', body) for name, body in re.findall(r"var ([A-Z_]+) = Object\.freeze\(\[([^\]]*)\]\);", text)}


# -- 1. the client's list is seven engine routes --------------------------------------------------------------------
def test_the_clients_settings_list_is_exactly_seven_engine_routes():
    listed = _client_list()
    assert sorted(listed) == sorted(SEVEN) and len(listed) == 7
    src = inspect.getsource(ui_mod.make_handler)
    src = src[src.index("def _post(self"):]   # the POST handler's branches only (the GET handler has branches of its own)
    branches = set(re.findall(r'(?:if|elif) path == "([^"]+)":', src)) | set(re.findall(r'elif path\.startswith\("([^"]+)"\)', src))
    for path in listed:   # each is a branch of the engine's `_post` (the approvals actions are the one startswith branch, answered by App.approvals)
        assert path in branches or (path.startswith("/api/approvals/") and "/api/approvals/" in branches), path
    lists = _client_lists_of(API_CLIENT.read_text(encoding="utf-8"))
    assert list(lists) == ["POST_PATHS", "REPLAY_ACTIONS", "SETTINGS_POSTS", "PRACTICE_POSTS", "RESEARCH_POSTS", "ASK_POSTS", "TOOL_POSTS"]   # (the fourth is the practice account's, stage 9b: sent only under the practice prefix; the fifth is the recommendations list's, part 2; the sixth is the question box's, part 3)
    assert not set(listed) & set(lists["ASK_POSTS"]), "the settings list and the question list share nothing"
    assert not set(listed) & set(lists["RESEARCH_POSTS"]), "the settings list and the research list share nothing"
    assert set(listed) & set(lists["PRACTICE_POSTS"]) == {"/api/reset"}, "the settings list and the practice list share the reset alone"
    assert not set(listed) & set(lists["POST_PATHS"]), "no settings address is in the six-path list"
    assert lists["POST_PATHS"] == ["/api/kill-switch", "/api/groww/refresh", "/api/groww-report", "/api/approvals/review", "/api/approvals/approve", "/api/approvals/reject"]
    assert lists["REPLAY_ACTIONS"] == ["step", "order", "auto-stop", "end", "ask", "tool"]
    for banned in ("/api/groww-test", "/api/kill-switch", "/api/order", "/api/approvals/approve", "/api/approvals/reject", "/api/approvals/review", "/api/approvals/state"):
        assert banned not in listed, banned
    # every path on the list is a route the engine answers by one of its own methods, named in `SEVEN`
    for path in listed:
        method = SEVEN[path][0]
        assert hasattr(App, method), method


# -- 2. each address reaches only its own method --------------------------------------------------------------------
@pytest.mark.parametrize("path", sorted(SEVEN))
def test_each_settings_post_reaches_only_its_own_method(rig, monkeypatch, path):
    method, action, body = SEVEN[path]
    before = _digest(rig.state, skip="cache")
    rig.trip(monkeypatch, [method], [action] if action else [])
    status, answer = rig.post(path, body)
    assert status in (200, 202), (path, status, answer)
    assert method in rig.calls, (path, rig.calls)
    assert rig.hits == [], rig.hits
    assert not [c for c in rig.calls if c in FORBIDDEN_APP_METHODS and c != method and not (c == "halted" and method in ("run_integration", "reset"))], rig.calls
    if action is not None:
        assert rig.approval_actions == [action], rig.approval_actions
    if path == "/api/integration/run":
        assert rig.integration_done.wait(10), "the faked check never ran"
        assert rig.integration_runs == 1
    if path == "/api/digest/preview":
        assert rig.summary_flags == [False], "the preview was asked to build the written summary (it may use the AI)"
    after = _digest(rig.state, skip="cache")
    changed = {k for k in set(before) | set(after) if before.get(k) != after.get(k)}
    allowed_change = {"/api/settings": {".env"}, "/api/approvals/enable": {"live_approval.json"}, "/api/approvals/budget": {lo.BUDGET_FILE}, "/api/approvals/max-order": {lo.BUDGET_FILE},
                      "/api/integration/run": set(), "/api/digest/preview": set(), "/api/reset": {"state.json"}}[path]
    assert changed <= allowed_change, (path, changed)


def test_the_preview_builds_no_writer_and_sends_nothing(rig, monkeypatch):
    rig.trip(monkeypatch, ["digest_preview"])
    import trading_agent.digest_schedule as schedule
    sent = []
    monkeypatch.setattr(schedule, "send_digest", lambda *a, **k: sent.append(1), raising=False)
    status, answer = rig.post("/api/digest/preview", {"kind": "evening", "summary": False})
    assert status == 200 and answer["subject"] == "Sample evening email"
    assert rig.summary_flags == [False] and sent == [] and rig.hits == []


# -- 3. while trading is stopped ------------------------------------------------------------------------------------
def test_while_stopped_the_settings_paths_refuse_exactly_what_the_owner_decided(rig, monkeypatch):
    """D1: stopped means no new risk. Refused (403) while HALT is there: Enable, a raise of the budget, a raise of the per-order limit, automatic trading on, a safeguard
    moved to its less safe position (even with the word), and the two paths the engine always refuses while stopped (run the check, forget seen deals). Still allowed
    (200): disable, lowering either limit, a save that makes nothing less safe, and a preview of an email. Every refusal leaves every file as it was."""
    _halt(rig)
    rig.trip(monkeypatch, ["save_settings", "approvals", "run_integration", "digest_preview", "reset"], ["enable", "budget", "max-order"])
    refused = [
        ("/api/approvals/enable", {"enabled": True, "confirm": "ENABLE"}),
        ("/api/approvals/budget", {"budget": 90000, "confirm": "RAISE"}),
        ("/api/approvals/max-order", {"pct": 10, "confirm": "RAISE"}),
        ("/api/settings", {"auto_trade": True, "confirm_real": "REAL"}),
        ("/api/settings", {"price_band_filter": False, "confirm_off": "OFF"}),
        ("/api/settings", {"groww_sell_t1": True, "confirm_off": "OFF"}),
        ("/api/integration/run", {}),
        ("/api/reset", {}),
    ]
    before = _digest(rig.state, skip="cache")
    for path, body in refused:
        status, answer = rig.post(path, body)
        assert status == 403 and "HALT" in json.dumps(answer), (path, body, status, answer)
    assert _digest(rig.state, skip="cache") == before, "a refusal changed a file"
    assert rig.integration_runs == 0
    allowed = [   # (path, body, the files it must really change: an allowed request is carried out, not just answered)
        ("/api/approvals/enable", {"enabled": False}, {"live_approval.json"}),
        ("/api/approvals/budget", {"budget": 10000}, {lo.BUDGET_FILE}),
        ("/api/approvals/max-order", {"pct": 2}, {lo.BUDGET_FILE}),
        ("/api/settings", {"telegram_alerts": True}, {".env"}),
        ("/api/settings", {"price_band_filter": True}, {".env"}),
        ("/api/digest/preview", {"kind": "morning", "summary": False}, set()),
    ]
    for path, body, want in allowed:
        before = _digest(rig.state, skip="cache")
        status, answer = rig.post(path, body)
        assert status == 200, (path, body, status, answer)
        after = _digest(rig.state, skip="cache")
        changed = {k for k in set(before) | set(after) if before.get(k) != after.get(k)}
        assert changed == want, (path, body, changed)
    assert (rig.state / "HALT").exists(), "a settings path never releases the kill switch"


# -- 4. GROWW_LIVE_ORDERS can never be written ----------------------------------------------------------------------
@pytest.mark.parametrize("path", sorted(SEVEN))
def test_groww_live_orders_cannot_be_written_through_any_settings_path(rig, monkeypatch, path):
    method, action, _ = SEVEN[path]
    before = _digest(rig.state, skip="cache")
    rig.trip(monkeypatch, [method], [action] if action else [])
    for body in ({"groww_live_orders": True}, {"GROWW_LIVE_ORDERS": "true"}, {"groww_live_orders": True, "GROWW_LIVE_ORDERS": True, "confirm_real": "REAL", "confirm_off": "OFF"}):
        rig.post(path, body)
    after = _digest(rig.state, skip="cache")
    changed = {k for k in set(before) | set(after) if before.get(k) != after.get(k)}
    assert changed <= {"/api/reset": {"state.json"}, "/api/approvals/enable": {"live_approval.json"}}.get(path, set()), (path, changed)   # (reset removes seen deals; a body without enabled=true is a plain disable)
    assert "GROWW_LIVE_ORDERS" not in (rig.state / ".env").read_text(encoding="utf-8").upper()
    assert rig.settings.groww_live_orders is False
    assert rig.hits == []


def test_the_engines_settings_keys_hold_no_live_orders_key():
    assert "groww_live_orders" not in ui_mod.EDITABLE_ENV_KEYS and "GROWW_LIVE_ORDERS" not in ui_mod.EDITABLE_ENV_KEYS.values()


# -- a saved file with conflicting lines can still be made safer while trading is stopped; making anything less safe is still refused ------------------------------
CONFLICT = "price_band_filter=false\nPRICE_BAND_FILTER=true\nASM_GSM_FILTER=false\n"   # the price-band lines disagree between the two readings; ASM is off under both
ARMED = "AUTO_TRADE=true\nGROWW_LIVE_ORDERS=true\nGROWW_ACCESS_TOKEN=sample-not-a-token\n"   # an invented saved token: the saved file reads as the Groww one (no broker is named)


def _env(rig, text):
    (rig.state / ".env").write_text(text, encoding="utf-8")


def _text(rig):
    return (rig.state / ".env").read_bytes()


def test_while_stopped_an_armed_file_can_be_switched_to_automatic_off(rig, monkeypatch):
    _env(rig, ARMED + CONFLICT)
    _halt(rig)
    rig.trip(monkeypatch, ["save_settings", "halted"])
    status, answer = rig.post("/api/settings", {"auto_trade": False})
    assert status == 200 and answer["applied"] == {"AUTO_TRADE": "false"}, (status, answer)
    assert b"AUTO_TRADE=false" in _text(rig)


def test_while_stopped_a_safeguard_can_be_switched_back_on_even_with_a_conflicting_line(rig, monkeypatch):
    _env(rig, CONFLICT)
    _halt(rig)
    rig.trip(monkeypatch, ["save_settings", "halted"])
    status, answer = rig.post("/api/settings", {"asm_gsm_filter": True})
    assert status == 200 and answer["applied"] == {"ASM_GSM_FILTER": "true"}, (status, answer)


def test_while_stopped_switching_the_conflicting_safeguard_off_under_both_readings_is_refused_and_writes_nothing(rig, monkeypatch):
    _env(rig, CONFLICT)
    _halt(rig)
    before = _text(rig)
    rig.trip(monkeypatch, ["save_settings", "halted"])
    status, answer = rig.post("/api/settings", {"price_band_filter": False, "confirm_off": "OFF"})
    assert status == 403 and answer["error"].startswith("HALT is set") and "price-band filter" in answer["error"], (status, answer)
    assert _text(rig) == before
    status, answer = rig.post("/api/settings", {"auto_trade": True, "confirm_real": "REAL"})   # and automatic trading on stays refused too
    assert status == 403 and _text(rig) == before, (status, answer)


def test_while_running_an_unrelated_save_needs_no_off_word_with_a_conflicting_line(rig, monkeypatch):
    _env(rig, CONFLICT)
    rig.trip(monkeypatch, ["save_settings", "halted"])
    status, answer = rig.post("/api/settings", {"telegram_alerts": False})
    assert status == 200 and answer["applied"] == {"TELEGRAM_ALERTS": "false"}, (status, answer)
    status, answer = rig.post("/api/settings", {"price_band_filter": False})   # but switching the filter off under both readings does need the word
    assert status == 400 and answer["needs_word"] == "OFF", (status, answer)
