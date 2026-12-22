"""The Settings page's answers, built by the engine's own code from invented input.
`build(root)` returns the contents of `tests/fixtures/next/settings.json`; tests/test_next_settings.py rebuilds it and compares it with the saved file
(`tests/next_fixture_compare.py`), so a fixture cannot drift from the code.

Three kinds of key, all read from the real engine:
  - `state_*`  = `App.snapshot()` cut to what the Settings page reads (`now`, `halt`, `day_brake`, `live_orders`, `settings`, `connections`), over an `App` whose saved `.env`
                 file is written for the state (the engine reads the saved file itself: `real_orders_persisted`, `auto_trade_persisted`, `safeguards_persisted`),
  - `appr_*`   = `GET /api/approvals` (`live_approval.api_state`) over the same kind of folder, with the paper scorecard replaced by a fixed invented one (the real one reads prices),
  - the answers (`save_ok`, `enable_halted`, `budget_raise_ok` ...) = `{"status", "body"}` of ONE request made through the real server handler (`ui.make_server`) on 127.0.0.1, over a fresh
    folder of its own, so the body is the handler's own JSON (an error is `{"error", "needs_word"?}`) and the status is the real one.
  - `integ_*`  = `GET /api/integration` (`App.integration`) over a folder that holds a stored result of the pre-market check (written the way `integration.run_and_record` writes it, with the
                 steps' own shape), so `last`, `counts`, `canary` (the buy block) and `line` are the engine's own words; nothing here runs the check or reaches a service.
A read that failed is `{"__error": {"status", "message"}}` (the page's Loader shape); `failed_read` and `timed_out` are hand-made and say so in `__variant`.

Nothing is waited on and nothing reads a clock: every time is passed in or patched to NOW, the NSE holiday list is loaded empty-of-fetching (a saved invented list), no broker the
dashboard could trade through is built (the broker is always the practice one: never "groww", and no Groww client of any kind exists here; a state that needs "real orders are on"
writes the invented saved-token line that makes the saved file read as the Groww one, and patches the app's own "use Groww" answer), nothing touches the network or the AI, and the
kill switch is never engaged or released by code (a stop is a `HALT` file written the way the engine reads it). Every name is invented. Temp paths the engine puts in a text are written as `state`.

Every trip-wire hit is written to `TRIPS` BEFORE it raises, so an `except Exception` in the engine can never swallow one: `build()` ends by asserting the list is empty."""

from __future__ import annotations

import contextlib
import copy
import dataclasses
import http.client
import json
import os
import threading
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from unittest import mock

from trading_agent import digest, digest_evening, digest_morning, digest_render, digest_schedule, integration
from trading_agent import live_approval as la
from trading_agent import live_offers as lo
from trading_agent import ui as ui_mod
from trading_agent.broker import LocalPaperBroker
from trading_agent.config import Settings
from trading_agent.holidays import NSEHolidays
from trading_agent.state import State
from trading_agent.timezones import IST
from trading_agent.ui import App, make_server
from tests.next_research_answers import _settings

NOW = datetime(2026, 12, 15, 11, 0, tzinfo=IST)   # Tuesday 15 Dec 2026, 11:00 IST: the market is open
MARKUP = "<img src=x onerror=alert(1)>"
GREEN = {"green": True, "criteria": [{"name": "Sample check one", "ok": True, "text": "fine (invented)"}, {"name": "Sample check two", "ok": True, "text": "also fine (invented)"}]}
NOT_GREEN = {"green": False, "criteria": [{"name": "Sample check one", "ok": True, "text": "fine (invented)"},
                                          {"name": "Sample check two", "ok": False, "text": "only 3 of 20 practice days so far (invented)"}]}
STATE_KEEP = ("now", "halt", "day_brake", "live_orders", "settings", "connections")
TOKEN_LINE = "GROWW_ACCESS_TOKEN=sample-not-a-token\n"   # an invented saved token: with it the saved file reads as the Groww one (no broker is named, none is built)

TRIPS: list[str] = []


def boom(name: str) -> Any:
    """A trip-wire: reaching it is recorded and raises."""
    def f(*a: Any, **k: Any) -> Any:
        TRIPS.append(name)
        raise AssertionError(f"the settings fixture builder reached {name}")
    return f


def assert_no_trips() -> None:
    if TRIPS:
        raise AssertionError(f"the settings fixture builder reached a trip-wire (swallowed or not): {sorted(set(TRIPS))}")


def _iso(d: datetime) -> str:
    return d.astimezone(IST).isoformat(timespec="seconds")


class _FixedDatetime(datetime):
    """`datetime.now()` is the build clock, for the modules that read it themselves (the approvals book's `now`)."""
    FIXED = NOW

    @classmethod
    def now(cls, tz: Any = None) -> Any:   # type: ignore[override]
        n = cls.FIXED
        return n.astimezone(tz) if tz else n.replace(tzinfo=None)


def _write(path: Path, data: Any) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data if isinstance(data, bytes) else json.dumps(data, indent=1, sort_keys=True).encode("utf-8"))
    return path


def env_text(*, auto: bool = False, real: bool = False, extra: str = "") -> str:
    """A saved `.env` the way a person would have it: the two order switches, and what a state adds."""
    return f"AUTO_TRADE={'true' if auto else 'false'}\nGROWW_LIVE_ORDERS={'true' if real else 'false'}\n" + (TOKEN_LINE if real else "") + extra


class World:
    """One state folder, one `App` over a real saved `.env`, one fixed clock. `env=None` makes the `.env` an unreadable folder."""

    def __init__(self, root: Path, name: str, env: str | None = None, *, halted: bool = False, halt_by: str = "dashboard", offline: bool = False, approvals: bool = True, real: bool = False,
                 scorecard: dict[str, Any] = GREEN, live_enabled: bool = False, budget: dict[str, Any] | None = None, ledger: dict[str, Any] | None = None, **settings: Any):
        self.dir = root / name
        self.now = NOW
        self.real = real
        self.scorecard = scorecard
        base = _settings(self.dir)
        self.settings = dataclasses.replace(base, live_approval=approvals, groww_live_orders=real, **settings)
        self.sd = Path(self.settings.state_dir)
        self.sd.mkdir(parents=True, exist_ok=True)
        self.env_path = self.sd / ".env"
        if env is None:
            self.env_path.mkdir()
        else:
            self.env_path.write_text(env if env else env_text(), encoding="utf-8")
        _write(self.sd / "live_approval.json", {"live_enabled": live_enabled})
        _write(self.sd / lo.BUDGET_FILE, budget if budget is not None else {"budget": 20000, "max_order_pct": 5})
        _write(self.sd / lo.OFFERS_FILE, {"offers": {}, **({"ledger": {"dry": ledger}} if ledger else {})})   # (`ledger`: what the practice account holds, so the engine reports something at work)
        st = State(self.sd / "state.json")
        st.save(fresh_keys=())
        hol = NSEHolidays(cache_dir=self.sd / "cache")
        hol._days = {"2026-12-25": "Sample holiday (invented)"}
        _write(self.sd / "cache" / "nse_holidays.json", hol._days)
        if halted:
            _write(self.sd / "HALT", {"at": _iso(NOW - timedelta(minutes=25)), "by": halt_by, "cancel_gtt": False})
        self.app = App(self.settings, broker=LocalPaperBroker(self.dir / "pb.json", starting_cash=1000, price_fn=lambda x: 1.0),
                       demo_trades=[] if offline else None, dotenv=self.env_path)
        self.app.clock = lambda: NOW
        self.app._holidays = hol

    @contextlib.contextmanager
    def patched(self) -> Any:
        """The patches every read and every request of this world runs under (the handler's threads see them too: they are on the classes and the modules)."""
        with contextlib.ExitStack() as stack:
            if self.real:
                stack.enter_context(mock.patch.object(Settings, "use_groww", property(lambda s: True)))
            stack.enter_context(mock.patch.object(la, "scorecard_for", lambda s, now=None: self.scorecard))
            stack.enter_context(mock.patch.object(la, "datetime", _FixedDatetime))
            for module in (digest, digest_evening, digest_morning, digest_render, digest_schedule, integration):   # the email names its day: the build clock, not the real one
                if hasattr(module, "datetime"):
                    stack.enter_context(mock.patch.object(module, "datetime", _FixedDatetime))
            stack.enter_context(mock.patch.object(ui_mod, "_now", lambda: NOW.astimezone(ui_mod.timezone.utc).isoformat(timespec="seconds")))
            _FixedDatetime.FIXED = NOW
            yield

    # -- the reads --------------------------------------------------------------------------------------------------------------------
    def state(self) -> dict[str, Any]:
        with self.patched():
            return _paths(_read(self._snapshot), str(self.dir), self.sd)

    def _snapshot(self) -> dict[str, Any]:
        with mock.patch.object(App, "deals", lambda self: []), mock.patch.object(App, "holidays", None):
            snap = self.app.snapshot()
        return {k: snap[k] for k in STATE_KEEP}

    def approvals(self) -> dict[str, Any]:
        with self.patched():
            return _paths(_read(lambda: self.app.approvals("state")), str(self.dir), self.sd)

    def integration(self, result: dict[str, Any] | bytes | None = None, *, blocked: list[str] | None = None, running: bool = False) -> dict[str, Any]:
        """`GET /api/integration`: the engine's own answer over a stored result of the check (a dict is written as the check writes it, bytes as they are), a stored failure when `blocked`, and a check running when `running`."""
        if result is not None:
            path = integration.result_path(self.sd)
            if isinstance(result, bytes):
                path.write_bytes(result)
            else:
                integration.atomic_write(path, json.dumps(result, indent=1))
        if blocked is not None:
            integration.set_flag(self.sd, blocked, NOW)
        self.app._integration_busy = running
        with self.patched():
            return _paths(_read(self.app.integration), str(self.dir), self.sd)

    # -- one request through the real handler ---------------------------------------------------------------------------------------------
    def post(self, path: str, body: dict[str, Any]) -> dict[str, Any]:
        with self.patched():
            srv = make_server(self.app, "127.0.0.1", 0)
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            try:
                port = srv.server_address[1]
                c = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
                try:
                    c.request("POST", path, body=json.dumps(body).encode(), headers={"Origin": f"http://127.0.0.1:{port}", "Accept": "application/json", "Content-Type": "application/json"})
                    r = c.getresponse()
                    text = r.read().decode("utf-8", "replace")
                    status = r.status
                finally:
                    c.close()
            finally:
                srv.shutdown()
                srv.server_close()
        return _paths({"status": status, "body": json.loads(text)}, str(self.dir), self.sd)


def _read(fn: Any) -> Any:
    try:
        return json.loads(json.dumps(fn()))
    except AssertionError:   # a trip-wire that fired fails the build; it is never turned into an answer
        raise
    except Exception as e:   # noqa: BLE001 - the page's Loader shape for a read that failed
        return {"__error": {"status": 500, "message": f"{type(e).__name__}: {e}"}}


def _paths(value: Any, *roots: Any) -> Any:
    """The temp folder the engine put in a text, written as `state`."""
    if isinstance(value, str):
        for r in sorted({str(x) for x in roots}, key=len, reverse=True):
            value = value.replace(r, "state")
        return value
    if isinstance(value, list):
        return [_paths(v, *roots) for v in value]
    if isinstance(value, dict):
        return {k: _paths(v, *roots) for k, v in value.items()}
    return value


# -- the building -------------------------------------------------------------------------------------------------------------------------
def build(root: Path) -> dict[str, Any]:
    TRIPS.clear()
    root.mkdir(parents=True, exist_ok=True)
    out: dict[str, Any] = {}
    n = [0]

    def w(env: str | None = "", **kw: Any) -> World:
        n[0] += 1
        return World(root, f"w{n[0]:02d}", env, **kw)

    # -- the saved settings (`GET /api/state` cut) ---------------------------------------------------------------------------------------
    out["state_plain"] = w(env_text(extra="NOTIFY_WEBHOOK_URL=\n"), watch_investors=["Sample Investor One", "Sample Investor Two"]).state()
    out["state_real_off"] = w(env_text(real=True), real=True).state()
    out["state_armed"] = w(env_text(auto=True, real=True), real=True, auto_trade=True).state()
    out["state_halted"] = w(env_text(), halted=True).state()
    out["state_mixed"] = w(env_text(extra="price_band_filter=false\nPRICE_BAND_FILTER=true\n")).state()
    out["state_unreadable_env"] = w(None).state()
    out["state_bad_email"] = w(env_text(extra="NOTIFY_EMAIL_TO=not-an-email\n"), notify_email_to="not-an-email").state()
    out["state_alerts_set"] = w(env_text(extra="DIGEST_MORNING_ON=true\nTELEGRAM_COMMANDS=true\nPRICE_BAND_FILTER=false\nGROWW_SELL_T1=true\n"), notify_webhook_url="https://hooks.example.invalid/sample",
                                telegram_bot_token="sample-not-a-token", telegram_chat_id="sample-chat", heartbeat_url="https://beat.example.invalid/sample", price_band_filter=False,
                                groww_sell_t1=True, digest_morning_on=True, telegram_commands=True, ta_role="server").state()
    mixed_auto = "auto_trade=true\nAUTO_TRADE=false\nGROWW_LIVE_ORDERS=true\n" + TOKEN_LINE   # the two readings of the saved file disagree about AUTO_TRADE (names in any case, as on Windows)
    out["state_auto_mixed"] = w(mixed_auto, real=True).state()
    out["state_auto_mixed_halted"] = w(mixed_auto, real=True, halted=True).state()
    out["state_hostile"] = w(env_text(), watch_investors=["Sample Investor One", MARKUP]).state()
    out["state_halted_hostile"] = w(env_text(), halted=True, halt_by=MARKUP).state()

    # -- the approvals book (`GET /api/approvals`) ----------------------------------------------------------------------------------------------
    out["appr_hostile"] = w(scorecard={"green": False, "criteria": [{"name": "Sample check " + MARKUP, "ok": False, "text": "not yet " + MARKUP}]}).approvals()
    out["appr_off"] = w(approvals=False).approvals()
    out["appr_dry_not_green"] = w(env_text(real=True), real=True, scorecard=NOT_GREEN).approvals()
    out["appr_dry_green_no_flag"] = w().approvals()
    out["appr_dry_green"] = w(env_text(real=True), real=True).approvals()
    out["appr_live"] = w(env_text(real=True), real=True, live_enabled=True).approvals()
    out["appr_pending_raise"] = w(budget={"budget": 20000, "max_order_pct": 5, "pending_raise": {"amount": 90000, "effective_at": _iso(NOW + timedelta(minutes=8))},
                                          "pending_max_order_raise": {"pct": 8, "effective_at": _iso(NOW + timedelta(minutes=9)), "max_order": 1600}}).approvals()
    out["appr_halted_cancelled"] = w(halted=True, budget={"budget": 20000, "max_order_pct": 5, "pending_raise": {"amount": 90000, "effective_at": _iso(NOW + timedelta(minutes=8))}}).approvals()
    dm = w()
    (dm.sd / lo.BUDGET_FILE).write_bytes(b"{not json")
    out["appr_damaged_budget"] = dm.approvals()
    out["appr_in_use"] = w(ledger={"SAMPLE-A": {"qty": 3, "cost": 4500}}).approvals()   # money at work: the engine's own "used" and "remaining"
    do = w()
    (do.sd / lo.OFFERS_FILE).write_bytes(b"{not json")
    out["appr_damaged_offers"] = do.approvals()   # the offers book cannot be read: the engine's own approvals_error

    # -- the answers: one request each, through the real handler, on a folder of its own ---------------------------------------------------------------
    out["save_ok"] = w().post("/api/settings", {"telegram_alerts": False})
    out["save_needs_real"] = w(env_text(real=True), real=True).post("/api/settings", {"auto_trade": True})
    out["save_needs_off"] = w().post("/api/settings", {"price_band_filter": False})
    out["save_off_ok"] = w().post("/api/settings", {"price_band_filter": False, "confirm_off": "OFF"})
    out["save_halted_auto"] = w(halted=True).post("/api/settings", {"auto_trade": True})
    out["save_halted_off"] = w(halted=True).post("/api/settings", {"asm_gsm_filter": False, "confirm_off": "OFF"})
    out["save_halted_lower"] = w(halted=True).post("/api/settings", {"auto_trade": False})
    out["save_mixed_auto_off"] = w(mixed_auto, real=True).post("/api/settings", {"auto_trade": False})
    out["save_mixed_halted_auto_off"] = w(mixed_auto, real=True, halted=True).post("/api/settings", {"auto_trade": False})
    out["save_mixed_alert_needs_real"] = w(mixed_auto, real=True).post("/api/settings", {"telegram_alerts": False})
    both = env_text(extra="price_band_filter=false\nPRICE_BAND_FILTER=true\nASM_GSM_FILTER=false\n")   # one safeguard mixed, one off under both readings
    out["save_halted_safeguard_back_on"] = w(both, halted=True).post("/api/settings", {"asm_gsm_filter": True})
    out["save_halted_mixed_safeguard_off"] = w(both, halted=True).post("/api/settings", {"price_band_filter": False, "confirm_off": "OFF"})
    # a save that writes (and then clears) the four secrets: the engine answers "saved" / "removed", never what was typed
    typed = {"notify_webhook_url": "https://hooks.example.invalid/SECRET-PATH-123", "heartbeat_url": "https://beat.example.invalid/SECRET-PATH-456",
             "telegram_bot_token": "123456789:FAKE-TOKEN-abcdefghijklmnopqrstuvwxyz0123", "telegram_chat_id": "987654321"}
    out["save_secrets_ok"] = w().post("/api/settings", typed)
    out["save_secrets_removed"] = w().post("/api/settings", {k: "" for k in typed})
    out["save_bad_email"] = w().post("/api/settings", {"notify_email_to": "not-an-email"})
    out["save_bad_webhook"] = w().post("/api/settings", {"notify_webhook_url": "http://hooks.example.invalid/sample"})
    out["save_halted_hostile"] = w(halted=True, halt_by=MARKUP).post("/api/settings", {"auto_trade": True})
    warned = w()
    warned.app._data = type("Data", (), {"bse": None})()
    with mock.patch("trading_agent.bse.make_bse_client", boom_os("disk full (invented)")):
        out["save_warning"] = warned.post("/api/settings", {"bse_deals": False})
    ready = dict(env=env_text(real=True), real=True)
    out["enable_ok"] = w(**ready).post("/api/approvals/enable", {"enabled": True, "confirm": "ENABLE"})
    out["enable_no_word"] = w(**ready).post("/api/approvals/enable", {"enabled": True})
    out["enable_not_green"] = w(scorecard=NOT_GREEN, **ready).post("/api/approvals/enable", {"enabled": True, "confirm": "ENABLE"})
    out["enable_auto_on"] = w(env_text(auto=True, real=True), real=True, auto_trade=True).post("/api/approvals/enable", {"enabled": True, "confirm": "ENABLE"})
    out["enable_flag_off"] = w().post("/api/approvals/enable", {"enabled": True, "confirm": "ENABLE"})
    out["enable_halted"] = w(halted=True, **ready).post("/api/approvals/enable", {"enabled": True, "confirm": "ENABLE"})
    out["disable_ok"] = w(live_enabled=True, **ready).post("/api/approvals/enable", {"enabled": False})
    out["disable_halted"] = w(halted=True, live_enabled=True, **ready).post("/api/approvals/enable", {"enabled": False})
    out["budget_lower"] = w().post("/api/approvals/budget", {"budget": 10000})
    out["budget_raise_no_word"] = w().post("/api/approvals/budget", {"budget": 30000})
    out["budget_raise_ok"] = w().post("/api/approvals/budget", {"budget": 30000, "confirm": "RAISE"})
    out["budget_halted"] = w(halted=True).post("/api/approvals/budget", {"budget": 30000, "confirm": "RAISE"})
    out["budget_lower_halted"] = w(halted=True).post("/api/approvals/budget", {"budget": 10000})
    out["max_ok"] = w().post("/api/approvals/max-order", {"pct": 2})
    out["max_raise_no_word"] = w().post("/api/approvals/max-order", {"pct": 8})
    out["max_raise_ok"] = w().post("/api/approvals/max-order", {"pct": 8, "confirm": "RAISE"})
    out["max_over_20"] = w().post("/api/approvals/max-order", {"pct": 25, "confirm": "RAISE"})
    out["max_halted"] = w(halted=True).post("/api/approvals/max-order", {"pct": 8, "confirm": "RAISE"})
    done = threading.Event()

    def fake_run(settings: Any, notifier: Any = None, holidays: Any = None, **k: Any) -> None:   # the check itself reads real services: a stand-in that does nothing
        done.set()
    with mock.patch.object(integration, "run_and_record", fake_run):
        out["run_started"] = w().post("/api/integration/run", {})
        assert done.wait(10)
        busy = w()
        busy.app._integration_busy = True
        out["run_running"] = busy.post("/api/integration/run", {})
    out["run_halted"] = w(halted=True).post("/api/integration/run", {})
    out["preview_morning"] = w(offline=True).post("/api/digest/preview", {"kind": "morning", "summary": False})
    held = w(offline=True)
    held.app._preview_lock.acquire()
    try:
        out["preview_busy"] = held.post("/api/digest/preview", {"kind": "evening", "summary": False})
    finally:
        held.app._preview_lock.release()
    forgetful = w()   # a state.json that holds something of each kind the button forgets, and records it must keep
    _write(forgetful.sd / "state.json", {
        "seen": {"sample-deal": {"at": _iso(NOW - timedelta(days=1)), "summary": "Sample Investor One bought SAMPLE (invented)"}},
        "runs": [{"at": _iso(NOW - timedelta(hours=3)), "new": 1}],
        "recommendations": [{"at": _iso(NOW - timedelta(hours=3)), "ticker": "SAMPLE", "action": "buy", "headline": "invented", "rationale": "invented", "confidence": "low"}],
        "equity_history": [{"at": _iso(NOW - timedelta(hours=3)), "equity": 1000.0, "cash": 1000.0, "positions": 0}],
        "gtt_stops": {"SAMPLE": {"gtt_id": "sample-gtt", "qty": 1, "trigger": 1.0}},
        "live_orders": [{"at": _iso(NOW - timedelta(days=2)), "symbol": "SAMPLE", "side": "buy", "qty": 1}]})
    out["forget_ok"] = forgetful.post("/api/reset", {})
    left = json.loads((forgetful.sd / "state.json").read_text(encoding="utf-8"))
    assert left["gtt_stops"] and left["live_orders"] and not (left["seen"] or left["runs"] or left["recommendations"] or left.get("equity_history")), left
    out["forget_halted"] = w(halted=True).post("/api/reset", {})

    # -- the pre-market check's own read (`GET /api/integration`) -----------------------------------------------------------------------------------
    def stored(steps: list[dict[str, Any]], ok: bool) -> dict[str, Any]:   # a stored result, with the shape `integration.run_check` gives
        return {"at": _iso(NOW - timedelta(hours=2, minutes=25)), "last_trading_day": "2026-12-14", "steps": steps, "ok": ok}

    def step(name: str, detail: str, *, ok: bool = True, skipped: bool = False) -> dict[str, Any]:
        return {"name": name, "ok": ok, "ms": 120, "detail": detail, **({"skipped": True} if skipped else {})}
    passed = [step("NSE deals", "12 rows"), step("Yahoo prices", "2 symbols"), step("Server clock", "in step"), step("Groww (read-only)", "skipped (no cached token)", skipped=True),
              step("Claude", "skipped (INTEGRATION_CLAUDE is off)", skipped=True)]
    nothing = [step("NSE deals", "skipped (BSE_DEALS is off)", skipped=True), step("Groww (read-only)", "skipped (no cached token)", skipped=True), step("Claude", "skipped (INTEGRATION_CLAUDE is off)", skipped=True)]
    failed = [step("NSE deals", "12 rows"), step("Yahoo prices", "TimeoutError: no answer (invented)", ok=False), step("Claude", "skipped (INTEGRATION_CLAUDE is off)", skipped=True)]
    out["integ_never"] = w().integration()
    out["integ_passed"] = w().integration(stored(passed, True))
    out["integ_failed"] = w().integration(stored(failed, False), blocked=["Yahoo prices"])
    out["integ_nothing_checked"] = w().integration(stored(nothing, True))
    out["integ_nothing_checked_live"] = w(env_text(real=True), real=True).integration(stored(nothing, True))   # real orders on: the engine holds new buys, and says why
    # odd stored results (hand-edited or damaged files): the engine's own line and counts for them are what the page must show, and it must never turn them into a pass
    only_failed = [step("Yahoo prices", "TimeoutError: no answer (invented)", ok=False), step("Claude", "skipped (INTEGRATION_CLAUDE is off)", skipped=True)]
    no_ok = [step("NSE deals", "12 rows"), {"name": "Yahoo prices", "ms": 120, "detail": "2 symbols"}]   # a step that has no "ok" at all, in a result that says ok
    skipped_not_ok = [step("NSE deals", "skipped (BSE_DEALS is off)", ok=False, skipped=True), step("Claude", "skipped (INTEGRATION_CLAUDE is off)", skipped=True)]   # a skipped step marked not ok
    out["integ_zero_passed_one_failed"] = w().integration(stored(only_failed, False), blocked=["Yahoo prices"])
    out["integ_step_without_ok"] = w().integration(stored(no_ok, True))
    out["integ_skipped_not_ok"] = w().integration(stored(skipped_not_ok, True))
    out["integ_running"] = w().integration(stored(passed, True), running=True)
    out["integ_unreadable"] = w().integration(b"{not json")
    out["integ_off"] = w(integration_check=False).integration(stored(passed, True))
    out["integ_hostile"] = w().integration(stored([step("Sample step " + MARKUP, "detail " + MARKUP), step("Yahoo prices", MARKUP, ok=False)], False), blocked=["Sample step " + MARKUP])

    out["failed_read"] = {"__error": {"status": 500, "message": "The engine answered with an error (500)."}, "__variant": "hand-made: a read that failed, in the shell's own failed-read shape (nothing here comes from the engine)"}
    out["timed_out"] = {"__error": {"status": 0, "message": "The engine did not answer in time.", "timeout": True}, "__variant": "hand-made: the shell's own timed-out failure (nothing here comes from the engine)"}
    result = copy.deepcopy(out)
    assert_no_trips()
    return result


def boom_os(message: str) -> Any:
    def f(*a: Any, **k: Any) -> Any:
        raise OSError(message)
    return f


@contextlib.contextmanager
def guarded() -> Any:
    """The trip-wires and the network guard of the pytest build, for `python -m tests.next_settings_answers`: no Groww client, no AI client, no kill switch, no order path, and no
    connection or name look-up that leaves this machine (every `*_proxy` variable is dropped first)."""
    import socket

    import anthropic

    import trading_agent.agent as agent
    import trading_agent.groww as groww
    import trading_agent.killswitch as killswitch
    import trading_agent.runner as runner

    def local(address: Any) -> bool:
        return isinstance(address, tuple) and bool(address) and str(address[0]) in ("127.0.0.1", "::1", "localhost")

    real_connect, real_connect_ex = socket.socket.connect, socket.socket.connect_ex

    def connect(self: Any, address: Any) -> Any:
        if not local(address):
            TRIPS.append(f"a connection to {address!r}")
            raise AssertionError(f"the settings fixture builder tried to connect to {address!r}")
        return real_connect(self, address)

    def connect_ex(self: Any, address: Any) -> Any:
        if not local(address):
            TRIPS.append(f"a connection to {address!r}")
            raise AssertionError(f"the settings fixture builder tried to connect to {address!r}")
        return real_connect_ex(self, address)

    env = {k: v for k, v in os.environ.items() if not k.lower().endswith("_proxy")}
    with contextlib.ExitStack() as stack:
        stack.enter_context(mock.patch.dict(os.environ, env, clear=True))
        for target, attr, name in ((groww.GrowwBroker, "__init__", "GrowwBroker.__init__"), (runner, "make_groww", "runner.make_groww"), (runner, "read_groww_portfolio", "runner.read_groww_portfolio"),
                                   (killswitch, "engage", "killswitch.engage"), (killswitch, "release", "killswitch.release"), (agent, "make_client", "agent.make_client"),
                                   (anthropic.Anthropic, "__init__", "anthropic.Anthropic.__init__")):
            stack.enter_context(mock.patch.object(target, attr, boom(name)))
        real_lookup = socket.getaddrinfo

        def lookup(host: Any, *a: Any, **k: Any) -> Any:   # the handler's own client looks up 127.0.0.1; any other name is a trip
            if str(host) not in ("127.0.0.1", "::1", "localhost"):
                TRIPS.append(f"a name look-up of {host!r}")
                raise AssertionError(f"the settings fixture builder looked up {host!r}")
            return real_lookup(host, *a, **k)
        stack.enter_context(mock.patch.object(socket, "getaddrinfo", lookup))
        stack.enter_context(mock.patch.object(socket.socket, "connect", connect))
        stack.enter_context(mock.patch.object(socket.socket, "connect_ex", connect_ex))
        yield


if __name__ == "__main__":   # python -m tests.next_settings_answers: rebuild tests/fixtures/next/settings.json (only when the engine's words changed on purpose)
    import tempfile
    with tempfile.TemporaryDirectory() as tmp, guarded():
        text = json.dumps(build(Path(tmp)), indent=1, ensure_ascii=False) + "\n"
    (Path(__file__).parent / "fixtures" / "next" / "settings.json").write_text(text, encoding="utf-8")
    print("wrote tests/fixtures/next/settings.json")
