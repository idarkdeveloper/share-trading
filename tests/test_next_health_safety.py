"""The System health page (stage 9, part B), task 9: the engine boundary of the new shell's four reads,
`GET /api/health`, `GET /api/freshness`, `GET /api/integration` and `GET /api/approvals`.

The page sends nothing (the brief's hard rule): these tests run the REAL server handler (`ui.make_server`) over a real `App` on a temp state folder
(fakes only: no network, no key, no broker), with a trip-wire on every `App` method `_post` dispatches to (`approvals` is wrapped instead: it may be
called with the one word "state"), on the broker, the real-money entry points, the kill switch and the AI client. They prove that each of the four reads
reaches only its own read-only `App` method and the code under it, answers while trading is stopped, calls the AI never, and leaves the money files,
the settings and the saved state byte for byte as they were. The one write a read can cause is the engine's own (D8): a read of the approvals while
trading is stopped cancels a waiting raise; it is pinned in its own test and it touches nothing but the budget file and its note. Invented names only."""
from __future__ import annotations

import http.client
import inspect
import json
import os
import re
import threading
from datetime import datetime
from pathlib import Path

import pytest

from trading_agent import live_approval as la
from trading_agent import live_offers as lo
from trading_agent.timezones import IST
from trading_agent.ui import App, make_server

from .test_next_replay_safety import FORBIDDEN_APP_METHODS, _digest

ROOT = Path(__file__).resolve().parents[1]
NEXT = ROOT / "trading_agent" / "ui" / "next"
NOW = datetime(2026, 12, 15, 11, 0, tzinfo=IST)   # a Tuesday, market open
PATHS = {"health": "/api/health", "freshness": "/api/freshness", "integration": "/api/integration", "approvals": "/api/approvals"}
# What each read may touch on the App: its own method, the clock, the holiday list from disk, and the approvals page guard.
READ_ALLOWED = {"health", "freshness", "integration", "approvals", "_now_dt", "_safe_holidays", "_report_calendar", "_live_orders_on", "_approvals_page"}
GREEN = {"green": True, "criteria": [{"name": "Sample check", "ok": True, "text": "fine (invented)"}]}


class Rig:
    """The real handler on 127.0.0.1 over an App on a temp state folder. Files an order, an approval, a setting or the practice account would change are
    seeded, so `_digest` can prove a read left them alone. No file of the real world is read."""

    def __init__(self, settings, monkeypatch, holiday_cache=True):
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
        monkeypatch.setattr(la, "scorecard_for", lambda s, now=None: GREEN)   # the real card reads prices: not in a test of the boundary
        if holiday_cache:   # the holiday list the freshness read uses, already on disk (without it the engine asks NSE: see the test that says so)
            (self.state / "cache").mkdir(exist_ok=True)
            (self.state / "cache" / "nse_holidays.json").write_text(json.dumps({"2026-12-25": "Sample holiday"}), encoding="utf-8")
        self.app = App(settings, dotenv=self.state / ".env")
        self.app.clock = lambda: NOW
        self.calls: list[tuple[str, str]] = []
        self.hits: list[str] = []
        self.approvals_args: list[object] = []
        self._spy_app(monkeypatch)
        self.srv = make_server(self.app, "127.0.0.1", 0)
        self.port = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def _spy_app(self, monkeypatch):
        """Every function of App, recorded by name as it is called; `approvals` also records its action word."""
        rig = self
        for name, fn in list(vars(App).items()):
            if not inspect.isfunction(fn) or (name.startswith("__") and name.endswith("__")):
                continue

            def make(name=name, fn=fn):
                def spy(this, *a, **k):
                    rig.calls.append(("App", name))
                    if name == "approvals":
                        rig.approvals_args.append(a[0] if a else k.get("action"))
                        if (a[0] if a else k.get("action")) != "state":
                            rig.hits.append(f"App.approvals({a[:1]!r})")
                            raise AssertionError("a health read reached an approvals action other than state")
                    return fn(this, *a, **k)
                return spy
            monkeypatch.setattr(App, name, make())

    def trip(self, monkeypatch):
        """Every order, approval-action, settings, kill-switch and practice handler, the Groww broker and entry points, and the AI client:
        reached = recorded and raised. (`approvals` itself is the read's own method: it is wrapped above to allow "state" only.)"""
        rig = self

        def boom(name):
            def f(*a, **k):
                rig.hits.append(name)
                raise AssertionError(f"a health read reached {name}")
            return f
        for name in FORBIDDEN_APP_METHODS:
            assert name in vars(App), name   # a renamed handler must not silently drop out of the list
            if name == "approvals":
                continue
            monkeypatch.setattr(App, name, boom("App." + name))
        for name in ("api_review", "api_approve", "api_reject", "api_budget", "api_max_order", "api_enable"):
            assert hasattr(la, name), name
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

    def read_all(self):
        out = {}
        for key, path in PATHS.items():
            status, answer = self.request("GET", path)
            assert status == 200, (path, status, answer)
            out[key] = answer
        return out


@pytest.fixture
def rig(settings, monkeypatch):
    r = Rig(settings, monkeypatch)
    yield r
    r.close()


def _app_calls(rig):
    return {n for who, n in rig.calls if who == "App"}


def _halt(rig):
    (rig.state / "HALT").write_text(json.dumps({"at": "2026-12-15T10:00:00+05:30", "by": "test", "cancel_gtt": False}), encoding="utf-8")


# -- 1. each route reaches only its own read-only method ----------------------------------------------------------
@pytest.mark.parametrize("key", sorted(PATHS))
def test_each_health_read_is_one_get_that_reaches_only_its_own_method(rig, monkeypatch, key):
    rig.trip(monkeypatch)
    status, answer = rig.request("GET", PATHS[key])
    assert status == 200 and isinstance(answer, dict), (status, answer)
    assert ("App", key) in rig.calls, key
    assert _app_calls(rig) <= READ_ALLOWED, sorted(_app_calls(rig) - READ_ALLOWED)
    others = {k for k in PATHS if k != key}
    assert not (_app_calls(rig) & others), f"the {key} read ran another health method: {sorted(_app_calls(rig) & others)}"
    assert rig.hits == []
    if key == "approvals":
        assert rig.approvals_args == ["state"], rig.approvals_args


def test_the_four_answers_have_the_fields_the_page_reads(rig, monkeypatch):
    """What the page's model reads exists in the real answers (a renamed field would show up here, not as an empty page)."""
    rig.trip(monkeypatch)
    a = rig.read_all()
    assert {"at", "sources", "counts", "needs_you", "groww", "halt", "note"} <= set(a["health"])
    assert {"watch", "watch_status", "market_open"} <= set(a["freshness"])
    assert {"status", "status_text", "text", "last_seen", "age", "age_s", "needs_you"} == set(a["freshness"]["watch_status"])
    assert {"enabled", "running", "canary", "line", "last", "counts", "unreadable"} == set(a["integration"])
    assert a["approvals"]["on"] is True and "budget" in a["approvals"]


def test_the_four_routes_have_no_post(rig, monkeypatch):
    """A POST to any of them is a 404 that runs no health code and reaches nothing that trades."""
    rig.trip(monkeypatch)
    for path in [*PATHS.values(), "/demo/api/health", "/api/health/x"]:
        status, answer = rig.request("POST", path, {})
        assert status in (403, 404) and "error" in answer, (path, status, answer)
    assert _app_calls(rig) <= {"_make_stock_service"}, sorted(_app_calls(rig))
    assert rig.hits == []


# -- 2. nothing that trades, spends or changes anything is reached ------------------------------------------------
def test_the_four_reads_reach_nothing_that_trades_and_change_no_file(rig, monkeypatch):
    before = _digest(rig.state, skip="cache")
    assert {".env", "state.json", "paper_broker.json", "live_approval.json", lo.BUDGET_FILE, lo.OFFERS_FILE} <= set(before)
    rig.trip(monkeypatch)
    for _ in range(2):
        rig.read_all()
    assert rig.hits == [], rig.hits
    assert _app_calls(rig) <= READ_ALLOWED, sorted(_app_calls(rig) - READ_ALLOWED)
    assert rig.approvals_args and set(rig.approvals_args) == {"state"}
    assert _digest(rig.state, skip="cache") == before, "a read changed a settings, approvals, practice or state file, or made a new one"


def test_a_health_read_makes_no_network_connection(rig, no_real_network):
    rig.read_all()
    assert [a for a in no_real_network.attempted if a[1] != rig.port] == []


def test_no_health_read_asks_nse_for_its_holiday_list_missing_stale_or_damaged(settings, monkeypatch, no_real_network):
    """The four reads use the holiday list already on disk and never fetch it (the freshness read used to ask NSE when the saved list was missing or over seven days old: the
    reporting calendar of `App._report_calendar` is the saved list only). A missing list counts weekdays; a damaged one (null, a number, a list, text) must not make a read answer
    500 either. The guard of these tests refuses any connection, so a fetch would be seen as an attempt."""
    for n, content in enumerate((None, "null", "7", '["x"]', '"text"', "{not json", "stale")):
        import dataclasses
        s2 = dataclasses.replace(settings, state_dir=settings.state_dir / f"c{n}")
        r = Rig(s2, monkeypatch, holiday_cache=False)
        try:
            if content is not None:
                cache = r.state / "cache"
                cache.mkdir(exist_ok=True)
                f = cache / "nse_holidays.json"
                f.write_text(json.dumps({"2026-12-25": "Sample holiday"}) if content == "stale" else content, encoding="utf-8")
                if content == "stale":
                    os.utime(f, (NOW.timestamp() - 30 * 86400, NOW.timestamp() - 30 * 86400))
            for key in ("health", "freshness", "integration", "approvals"):
                status, answer = r.request("GET", PATHS[key])
                assert status == 200, (content, key, status, answer)
            assert [a for a in no_real_network.attempted if a[0] not in ("127.0.0.1", "::1")] == [], f"a health read asked another machine (saved list: {content!r})"
            assert r.request("GET", PATHS["integration"])[1]["line"]["text"], content
            assert r.request("GET", PATHS["freshness"])[1]["market_open"] in (True, False)
        finally:
            r.close()


def test_the_health_reads_use_their_own_reporting_calendar_and_the_trading_code_keeps_its_own():
    """Only reporting changed: `buy_block`, `mark_overdue`, the watch tick and the scheduler take their calendar exactly as before, and nothing but ui.py names the new one."""
    import inspect
    import pathlib

    from trading_agent import integration, ui as ui_mod
    assert list(inspect.signature(integration.buy_block).parameters) == ["settings", "now"]
    assert list(inspect.signature(integration.mark_overdue).parameters) == ["settings", "notifier", "now", "holidays"]
    assert list(inspect.signature(integration.status_line).parameters) == ["state_dir", "now", "holidays"]
    root = pathlib.Path(ui_mod.__file__).parent
    named = sorted(p.name for p in root.rglob("*.py") if "_ReportCalendar" in p.read_text(encoding="utf-8") or "_report_calendar" in p.read_text(encoding="utf-8"))
    assert named == ["ui.py"], named
    src = inspect.getsource(ui_mod.App)
    assert src.count("_report_calendar()") == 3, "the integration line, the freshness and the watch status"
    assert "holidays=self._safe_holidays()" in inspect.getsource(ui_mod.App.run_integration), "the check that runs keeps its own calendar"


# -- 3. while trading is stopped ----------------------------------------------------------------------------------
def test_the_four_reads_are_answered_while_trading_is_stopped_and_change_nothing(rig, monkeypatch):
    from trading_agent import killswitch
    _halt(rig)
    assert killswitch.status(rig.state) is not None
    status, answer = rig.request("POST", "/api/order", {"symbol": "SAMPLE-A", "side": "buy", "qty": 1})   # the contrast is real: an order is refused
    assert status == 403 and "HALT" in json.dumps(answer), (status, answer)
    before = _digest(rig.state, skip="cache")
    rig.trip(monkeypatch)
    a = rig.read_all()
    assert rig.hits == []
    assert a["health"]["halt"] is not None and a["health"]["halt"]["by"] == "test" and "text" in a["health"]["halt"]
    assert _digest(rig.state, skip="cache") == before
    assert (rig.state / "HALT").exists() and killswitch.status(rig.state)["by"] == "test", "a read never releases the kill switch"


def test_a_read_of_the_approvals_while_stopped_cancels_a_waiting_raise_and_changes_nothing_else(rig, monkeypatch):
    """D8, the engine's own rule, pinned so nobody is surprised: a stop never applies a waiting raise, and the first read of the budget during the stop
    cancels it and saves the note. That is the only write any of the four reads can cause, it only ever lowers what can be traded, and it needs the stop."""
    (rig.state / lo.BUDGET_FILE).write_text(json.dumps({"budget": 20000, "max_order_pct": 5,
                                                        "pending_raise": {"amount": 90000, "effective_at": "2031-12-15T10:05:00+05:30"}}), encoding="utf-8")
    before = _digest(rig.state, skip="cache")
    rig.trip(monkeypatch)
    a = rig.read_all()                                # not stopped: the read changes nothing (the raise is far from due)
    assert _digest(rig.state, skip="cache") == before, "outside a stop the reads change nothing"
    assert a["approvals"]["budget"]["pending_raise"] is not None
    _halt(rig)
    before = _digest(rig.state, skip="cache")
    a = rig.read_all()
    after = _digest(rig.state, skip="cache")
    changed = {k for k in set(before) | set(after) if before.get(k) != after.get(k)}
    assert changed <= {lo.BUDGET_FILE}, changed
    assert a["approvals"]["budget"]["pending_raise"] is None and a["approvals"]["budget"]["raise_cancelled_note"]
    assert rig.hits == []


# -- 4. the AI is never called ------------------------------------------------------------------------------------
def test_the_health_reads_never_call_claude(rig, monkeypatch):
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
    rig.read_all()
    assert count["n"] == 0 and made["n"] == 0


# -- 5. the service's list of addresses is the engine's -----------------------------------------------------------
def test_the_services_four_paths_are_the_engines_read_routes():
    """services/health-service.js names exactly these four addresses, each once, as `Api.get("<path>")` (the scan in test_next_shell.py holds it to that)."""
    text = (NEXT / "services" / "health-service.js").read_text(encoding="utf-8")
    code = "\n".join(line for line in text.split("\n") if not line.strip().startswith("//"))
    assert sorted(re.findall(r'Api\.get\("([^"]+)"\)', code)) == sorted(PATHS.values())
    assert re.findall(r"\bApi\s*\.\s*(\w+)", code) == ["get"] * 4
    src = (ROOT / "trading_agent" / "ui.py").read_text(encoding="utf-8")
    for key, path in PATHS.items():   # each address is a GET branch of the real handler that calls its own App method and nothing more
        m = re.search(r'elif path == "' + re.escape(path) + r'":\n\s+self\._json\(app\.' + key + r"\(([^)]*)\)\)", src)
        assert m, path
        assert m.group(1) == ('"state"' if key == "approvals" else ""), (key, m.group(1))
