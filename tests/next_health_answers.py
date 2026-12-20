"""The System health page's answers (the four reads), built by the engine's own code from invented input.
`build(root)` returns the contents of `tests/fixtures/next/health.json`; tests/test_next_health.py rebuilds it and compares it with the saved file
(`tests/next_fixture_compare.py`), so a fixture cannot drift from the code.

Each state is its own folder under `root`, written with the files the real watch service, the pre-market check and the Groww login code write (the same
file names, the same shapes, the engine's own functions where one writes them: `health.note_run`, `groww_logins.record`, `integration.set_flag`), then read
back through the engine's own answers:
  - `health`       = `App.health()` (`health.report`: the rows, `counts`, `needs_you`, the Groww panel, the halt record),
  - `freshness`    = `App.freshness()` (`safety.freshness` plus `watch_status`),
  - `integration`  = `App.integration()` (the stored pre-market result, its `counts`, `unreadable`, the status line and the buy block),
  - `approvals`    = `App.approvals("state")` over a Live approvals book (`LIVE_APPROVAL` on) with the paper scorecard replaced by a fixed invented one,
  - `state`        = `App.snapshot()` cut to what the health page reads (`now`, `halt`, `day_brake`, `live_orders`, and the two saved-file switches).
A read that fails is `{"__error": {"status", "message"}}` (the page's Loader shape), as the engine's 500 would be.
Nothing is waited on and nothing reads a clock: every time is passed in or patched to NOW (or EVENING), the NSE holiday list is loaded empty (weekdays trade),
no broker the dashboard could trade through is built, nothing touches the network, and every name is invented (SAMPLE-A ..., "Sample Investor One").
Temp paths the engine puts in a text are written as `state` (the folder's own name, as the engine writes it in other texts) so the file does not depend on where it is built.

Three states are hand-made variants of a real answer and are marked `"__variant"`: an engine answer with a status word this page has never seen (what a newer
engine could send), one with fields missing, and one whose texts carry markup the engine passes through (`hostile`: that one is built by the engine from a
file whose names and messages hold the markup, not edited)."""

from __future__ import annotations

import contextlib
import copy
import json
import os
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from unittest import mock

from trading_agent import circuit, day_brake, groww_logins, health, integration, safety
from trading_agent import live_approval as la
from trading_agent import ui as ui_mod
from trading_agent.broker import LocalPaperBroker
from trading_agent.holidays import NSEHolidays
from trading_agent.indian_filters import PARTS
from trading_agent.timezones import IST
from trading_agent.config import Settings
from trading_agent.ui import App
from tests.next_research_answers import _settings

NOW = datetime(2026, 12, 15, 11, 0, tzinfo=IST)       # Tuesday 15 Dec 2026, 11:00 IST: the market is open
EVENING = datetime(2026, 12, 15, 20, 0, tzinfo=IST)   # the same day after the close
MARKUP = "<img src=x onerror=alert(1)>"
GREEN = {"green": True, "criteria": [{"name": "Sample check", "ok": True, "text": "fine (invented)"}]}   # the paper scorecard: the real one reads prices
STATE_KEEP = ("now", "halt", "day_brake", "live_orders")
SETTINGS_KEEP = ("real_orders_persisted", "auto_trade_persisted")
PREMARKET_AT = datetime(2026, 12, 15, 8, 35, tzinfo=IST)
# the engine's own steps (integration.run_check lists these twelve, in this order)
STEP_NAMES = ["NSE deals", "NSE announcements", "BSE deals", "Yahoo prices", "NSE price bands", "NSE bhavcopy", "Groww (read-only)", "Groww cash",
              "Server clock", "Claude", "Resend", "Telegram"]
SKIPPED = {"Groww (read-only)": "skipped (no cached token)", "Groww cash": "skipped (no cached token)", "Claude": "skipped (INTEGRATION_CLAUDE is off)",
           "Resend": "skipped (empty: Resend is not configured)", "Telegram": "skipped (empty: Telegram is not configured)"}
HEALTHY_SKIPS = ("Claude",)   # the check's own default: the paid Claude step is off
DETAILS = {"NSE deals": "37 deals read (invented)", "NSE announcements": "12 announcements read (invented)", "BSE deals": "9 deals read (invented)",
           "Yahoo prices": "SAMPLE-A: 250 daily bars (invented)", "NSE price bands": "price bands for 1,200 stocks (invented)",
           "NSE bhavcopy": "bhavcopy for 2026-12-14 parsed (1,500 EQ symbols)", "Server clock": "clock within 0.4 s of the time server (invented)",
           "Groww (read-only)": "5 holdings and 0 orders read; the fields the code uses are present (invented)",
           "Groww cash": "available cash read (the margin fields the code uses are present)", "Resend": "filled", "Telegram": "filled"}


# Every trip-wire hit is written here BEFORE it raises, so an `except Exception` somewhere in the engine can never swallow one: `build()` ends by asserting the list is empty
# (under pytest and under `python -m tests.next_health_answers` alike).
TRIPS: list[str] = []


def boom(name: str) -> Any:
    """A trip-wire: reaching it is recorded and raises."""
    def f(*a: Any, **k: Any) -> Any:
        TRIPS.append(name)
        raise AssertionError(f"the health fixture builder reached {name}")
    return f


def assert_no_trips() -> None:
    if TRIPS:
        raise AssertionError(f"the health fixture builder reached a trip-wire (swallowed or not): {sorted(set(TRIPS))}")


def _iso(d: datetime) -> str:
    return d.astimezone(IST).isoformat(timespec="seconds")


class _FixedDatetime(datetime):
    """`datetime.now()` is the build clock, for the modules that read it themselves (the approvals book's `now`, the day brake)."""
    FIXED = NOW

    @classmethod
    def now(cls, tz: Any = None) -> Any:   # type: ignore[override]
        n = cls.FIXED
        return n.astimezone(tz) if tz else n.replace(tzinfo=None)


def _breaker_at(now: datetime) -> Any:
    """`circuit.read_degraded` asked at the build clock (it reads the real one when no time is given)."""
    real = circuit.read_degraded
    return lambda state_file, at=None: real(state_file, now=now.timestamp() if at is None else at)


def _write(path: Path, data: Any) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data if isinstance(data, bytes) else json.dumps(data, indent=1, sort_keys=True).encode("utf-8"))
    return path


def _touch(path: Path, at: datetime) -> None:
    os.utime(path, (at.timestamp(), at.timestamp()))


class World:
    """One state folder, one `App`, one fixed clock. Methods write what a healthy machine has; each state then breaks, ages or removes some of it."""

    def __init__(self, root: Path, name: str, now: datetime = NOW, *, live_orders: bool = False, groww_configured: bool = False, holiday_list: bool = True, **settings: Any):
        self.dir = root / name
        self.now = now
        # The broker is always the practice one (never "groww", and no Groww client of any kind exists here). What a state needs from "real orders are on"
        # is the settings object's own "use Groww" answer (which the app's "live orders on" and the saved-file view read), and "Groww is configured" is its own
        # "has credentials" answer: both are patched in `answers`, so no settings object here names the Groww broker or holds a key.
        self.live_orders = live_orders
        self.groww_configured = groww_configured
        import dataclasses
        base = _settings(self.dir)
        self.settings = dataclasses.replace(base, live_approval=True, **settings)
        self.sd = Path(self.settings.state_dir)
        self.app = App(self.settings, broker=LocalPaperBroker(self.dir / "pb.json", starting_cash=1000, price_fn=lambda x: 1.0), dotenv=None)
        self.app.demo_trades = None   # the Live page
        self.app.clock = lambda: now
        hol = NSEHolidays(cache_dir=self.sd / "cache")
        if holiday_list:             # the saved NSE list, as a machine that has fetched it once has it: on disk and loaded (nothing is ever fetched here)
            hol._days = {"2026-12-25": "Sample holiday (invented)"}
            _write(self.sd / "cache" / "nse_holidays.json", hol._days)
        else:                        # no saved list: what the engine holds after NSE could not be asked (an empty list: weekdays trade, and it says it does not know)
            hol._days = {}
        self.app._holidays = hol
        self.variant: str | None = None

    # -- the files a healthy machine has ------------------------------------------------------------------------------------------------
    def runs(self, *ids: str, ago_min: int = 5, rows: int = 12) -> None:
        for sid in ids:
            health.note_run(self.sd, sid, ok=True, rows=rows, now=self.now - timedelta(minutes=ago_min))

    def sources(self, skip: tuple[str, ...] = ()) -> None:
        """Every source ran a few minutes ago and every list is today's: the engine reports each of them ok."""
        n = self.now
        self.runs(*[s for s in ("deals", "bse", "insider_market", "big_money", "announcements", "bse_ann", "news", "nse_fill", "clearing", "corp_actions") if s not in skip])
        if "yahoo" not in skip:
            f = _write(self.sd / "cache" / "yahoo_SAMPLE-A.json", {"bars": []})
            _touch(f, n - timedelta(minutes=20))
        for name, rows in (("flows", {"fii_net": -1.0}), ("breadth", {"n": 480})):
            if name not in skip:
                _write(self.sd / f"{name}.json", {"days": {"2026-12-14": {"date": "2026-12-14", **rows}}, "attempts": {}})
        if "bands" not in skip:
            _touch(_write(self.sd / "price_bands.json", {"date": "2026-12-15", "bands": {"SAMPLE-A": 5, "SAMPLE-B": None}}), n - timedelta(hours=1))
        if "filters" not in skip:
            _write(self.sd / "indian_filters.json", {p: {"date": "2026-12-15", "fetched_at": _iso(n - timedelta(hours=1)), "symbols": {"SAMPLE-A": "x"}} for p in PARTS})
        if "corp_actions" not in skip:
            _write(self.sd / "corporate_actions.json", {"date": "2026-12-15", "fetched_at": _iso(n - timedelta(hours=1)), "rows": [{"symbol": "SAMPLE-A"}]})
        if "clearing" not in skip:
            _write(self.sd / "cache" / "nse_clearing_holidays.json", {"year": 2026, "fetched_at": _iso(n - timedelta(days=3)), "days": {"2026-12-25": "Sample holiday"}})

    def heartbeat(self, ago_s: int = 40, **extra: Any) -> None:
        _write(self.sd / safety.WATCH_FILE, {"at": _iso(self.now - timedelta(seconds=ago_s)), "every": 60, **extra})

    def premarket(self, steps: list[dict[str, Any]] | None = None, at: datetime = PREMARKET_AT) -> dict[str, Any]:
        """The stored pre-market result (the engine's own shape; each step's time in ms is fixed, as the real one is a measured number)."""
        steps = steps if steps is not None else [_step(n, skipped=n in HEALTHY_SKIPS) for n in STEP_NAMES]
        res = {"at": _iso(at), "last_trading_day": "2026-12-14", "steps": steps, "ok": all(s["ok"] for s in steps)}
        _write(self.sd / integration.RESULT_FILE, res)
        return res

    def logins(self, sent: int, *, refused: int = 0, errors: int = 0) -> None:
        """`sent` requests today at known minutes, written by the engine's own recorder."""
        path = groww_logins.log_path(self.sd)
        day = groww_logins.day_start(self.now)
        results = ["ok"] * (sent - refused - errors) + ["refused-429"] * refused + ["error-401"] * errors
        for i, result in enumerate(results):
            assert groww_logins.record(path, day + timedelta(minutes=10 + i * 3), "server", result)

    def token(self, created: datetime, expires: datetime) -> None:
        _write(self.sd / "groww_token.json", {"token": "sample-not-a-token", "key": "0123456789abcdef", "created_at": _iso(created), "expires_at": _iso(expires)})

    # -- the answers -------------------------------------------------------------------------------------------------------------------
    def answers(self) -> dict[str, Any]:
        out: dict[str, Any] = {}
        with contextlib.ExitStack() as stack:
            if self.live_orders:
                stack.enter_context(mock.patch.object(Settings, "use_groww", property(lambda s: True)))
            if self.groww_configured:
                stack.enter_context(mock.patch.object(Settings, "has_groww_credentials", property(lambda s: True)))
            return self._answers(out, stack)

    def _answers(self, out: dict[str, Any], stack: Any) -> dict[str, Any]:
        with mock.patch.object(la, "scorecard_for", lambda s, now=None: GREEN), mock.patch.object(la, "datetime", _FixedDatetime), \
                mock.patch.object(integration, "datetime", _FixedDatetime), mock.patch.object(circuit, "read_degraded", _breaker_at(self.now)), \
                mock.patch.object(day_brake, "_now", lambda: self.now), mock.patch.object(ui_mod, "_now", lambda: self.now.astimezone(ui_mod.timezone.utc).isoformat(timespec="seconds")):
            _FixedDatetime.FIXED = self.now
            out["health"] = _read(self.app.health)
            out["freshness"] = _read(self.app.freshness)
            out["integration"] = _read(self.app.integration)
            out["approvals"] = _read(lambda: self.app.approvals("state"))
            out["state"] = _read(self._state)
        if self.variant:
            out["__variant"] = self.variant
        return _paths(out, str(self.dir), self.sd)

    def _state(self) -> dict[str, Any]:
        with mock.patch.object(App, "deals", lambda self: []), mock.patch.object(App, "holidays", None):
            snap = self.app.snapshot()
        out = {k: snap[k] for k in STATE_KEEP}
        out["settings"] = {k: snap["settings"][k] for k in SETTINGS_KEEP}
        return out


def _step(name: str, *, ok: bool = True, skipped: bool = False, detail: str | None = None) -> dict[str, Any]:
    """A step as `integration._run_step` returns it (name, ok, ms, detail, and `skipped` for a step with nothing to check), with a fixed `ms`."""
    if skipped:
        return {"name": name, "ok": True, "ms": 1, "detail": SKIPPED.get(name, "skipped (nothing to check, invented)"), "skipped": True}
    return {"name": name, "ok": ok, "ms": 120 + STEP_NAMES.index(name) * 7, "detail": detail or DETAILS.get(name, "ok (invented)")}


def _read(fn: Any) -> Any:
    try:
        return json.loads(json.dumps(fn()))
    except AssertionError:   # a trip-wire that fired (a Groww client, the AI, the kill switch ...) fails the build; it is never turned into an answer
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


# -- the states ---------------------------------------------------------------------------------------------------------------------------
def _healthy(root: Path, name: str, now: datetime = NOW, **kw: Any) -> World:
    w = World(root, name, now, **kw)
    w.sources()
    w.heartbeat(ago_s=40 if now == NOW else 120)
    w.premarket()
    return w


def build(root: Path) -> dict[str, Any]:
    TRIPS.clear()
    root.mkdir(parents=True, exist_ok=True)
    out: dict[str, Any] = {}

    def done(key: str, w: World) -> None:
        out[key] = w.answers()

    done("healthy", _healthy(root, "healthy"))

    w = _healthy(root, "late")      # the deals and the news sources have not worked since 10:00 and Yahoo has had no price for the day
    w.sources(skip=("deals", "news", "yahoo"))
    health.note_run(w.sd, "deals", ok=True, rows=12, now=NOW - timedelta(hours=3))
    health.note_run(w.sd, "news", ok=True, rows=40, now=NOW - timedelta(hours=3))
    done("late", w)

    w = _healthy(root, "failing")   # NSE refuses: the breaker is paused (a back-off on every NSE row), and the BSE deals source failed on its own
    w.sources(skip=("bse",))
    health.note_run(w.sd, "bse", ok=True, rows=9, now=NOW - timedelta(hours=1))
    health.note_run(w.sd, "bse", ok=False, error="ConnectionError: BSE did not answer (invented)", now=NOW - timedelta(minutes=10))
    _write(w.sd / health.BREAKER_FILE, {"degraded": True, "retry_at": (NOW + timedelta(minutes=12)).timestamp(), "written": (NOW - timedelta(minutes=3)).timestamp()})
    done("failing", w)

    w = World(root, "unknown")      # the market is open and there is no heartbeat file at all: nothing is known about the watch service
    w.sources()
    w.premarket()
    done("unknown", w)

    w = _healthy(root, "never_run")  # BSE announcements never ran on this machine: unknown, not ok
    (w.sd / health.RUNS_FILE).unlink()
    w.sources(skip=("bse_ann",))
    done("never_run", w)

    w = _healthy(root, "unreadable")   # the heartbeat and the pre-market result are damaged: said so, never "not seen" or "not run yet"
    _write(w.sd / safety.WATCH_FILE, b"\xff\xfe not json")
    _write(w.sd / integration.RESULT_FILE, b"{not json")
    done("unreadable", w)

    w = _healthy(root, "runs_unreadable")   # the record of every source's last run is damaged: every row that reads it says so
    _write(w.sd / health.RUNS_FILE, b"[1, 2")
    done("runs_unreadable", w)

    w = _healthy(root, "closed_seen", EVENING)    # after the close, the watch last seen two minutes ago
    w.sources()
    w.heartbeat(ago_s=120)
    done("closed_seen", w)

    w = World(root, "closed_dead", EVENING)       # after the close, the heartbeat is six hours old
    w.sources()
    w.heartbeat(ago_s=6 * 3600)
    w.premarket()
    done("closed_dead", w)

    w = _healthy(root, "halted")      # trading stopped, with a waiting raise of the budget that the stop cancels (the engine's own D8 rule)
    _write(w.sd / "HALT", {"at": _iso(NOW - timedelta(minutes=25)), "by": "dashboard", "cancel_gtt": False})
    _write(w.sd / "live_budget.json", {"budget": 20000, "max_order_pct": 5, "pending_raise": {"amount": 90000, "effective_at": _iso(NOW + timedelta(minutes=8))}})
    done("halted", w)

    w = _healthy(root, "day_brake", live_orders=True, groww_live_orders=True)   # (the broker stays the practice one; the app's "live orders on" answer is patched, as the old-page checks do)
    _write(w.sd / day_brake.FILE, {"brake": {"date": "2026-12-15", "at": _iso(NOW - timedelta(minutes=40)), "fall_pct": 3.8, "value": 96200.0, "prev_value": 100000.0}})
    done("day_brake", w)

    w = _healthy(root, "day_brake_unknown", live_orders=True, groww_live_orders=True)
    _write(w.sd / day_brake.FILE, {"unknown": {"date": "2026-12-15", "at": _iso(NOW - timedelta(minutes=40)), "covered_pct": 31.0}})
    done("day_brake_unknown", w)

    w = _healthy(root, "damaged_money")   # the budget file cannot be read: buys are off (sells and the stop still work), said in the engine's words
    _write(w.sd / "live_budget.json", b"{not json")
    done("damaged_money", w)

    w = _healthy(root, "canary_failed")   # the pre-market check failed: the engine wrote the failure record and holds automated buys
    steps = [_step(n, ok=False, detail="LookupError: Yahoo has no bars for SAMPLE-A (invented)") if n == "Yahoo prices" else _step(n, skipped=n in HEALTHY_SKIPS) for n in STEP_NAMES]
    res = w.premarket(steps)
    integration.set_flag(w.sd, [s["name"] for s in res["steps"] if not s["ok"]], PREMARKET_AT)
    done("canary_failed", w)

    w = _healthy(root, "flag_left")   # a passing result today, but the failure record of an earlier check could not be removed: new buys stay held (the pre-market row itself reads ok)
    integration.set_flag(w.sd, ["NSE deals"], PREMARKET_AT - timedelta(days=1))
    done("flag_left", w)

    w = _healthy(root, "calendar_missing", holiday_list=False)   # the saved NSE holiday list is missing: the engine counts weekdays and says so
    done("calendar_missing", w)

    w = _healthy(root, "canary_skipped")   # a passing run: seven steps passed and five had nothing to check
    w.premarket([_step(n, skipped=True) if n in SKIPPED else _step(n) for n in STEP_NAMES])
    done("canary_skipped", w)

    w = _healthy(root, "canary_nothing_checked")   # a run that says ok but in which every step had nothing to check: the engine says nothing was checked, and it is not a pass
    w.premarket([_step(n, skipped=True) for n in STEP_NAMES])
    done("canary_nothing_checked", w)

    w = _healthy(root, "canary_unreadable")   # only the pre-market result is damaged
    _write(w.sd / integration.RESULT_FILE, b"\xff\xfe")
    done("canary_unreadable", w)

    w = _healthy(root, "damaged_flag")   # the pre-market failure record is there but cannot be read (a folder, here): buys are held (D9)
    (w.sd / integration.FLAG_FILE).mkdir()
    done("damaged_flag", w)

    # -- the Groww login counter and the saved token (all read from files; nothing here logs in) ----------------------------------------------
    def groww_world(name: str, **kw: Any) -> World:
        g = _healthy(root, name, groww_configured=True, **kw)
        _write(g.sd / "groww_holdings.json", {"kind": "close", "session": "2026-12-14", "saved_at": _iso(datetime(2026, 12, 14, 15, 40, tzinfo=IST)), "holdings": []})
        return g

    w = groww_world("token_times")      # only the saved token's times are known; no login was sent today
    w.token(NOW - timedelta(hours=5), NOW + timedelta(hours=19))
    done("token_times", w)

    w = groww_world("token_expired")
    w.token(NOW - timedelta(days=2), NOW - timedelta(hours=5))
    done("token_expired", w)

    w = groww_world("logins_amber")     # 110 of 150: amber (the engine's own 100 line)
    w.logins(110, refused=2, errors=3)
    w.token(NOW - timedelta(hours=2), NOW + timedelta(hours=22))
    done("logins_amber", w)

    w = groww_world("logins_red")       # 141 of 150: red
    w.logins(141, refused=6, errors=4)
    done("logins_red", w)

    w = groww_world("logins_stopped")   # 146: the token code sends no more until 06:00; the Groww row is failing
    w.logins(146, refused=10, errors=5)
    done("logins_stopped", w)

    w = groww_world("logins_unreadable")   # the login log is there and cannot be read (a folder here): the count may be too low
    groww_logins.log_path(w.sd).mkdir()
    done("logins_unreadable", w)

    w = groww_world("logins_skipped_lines")   # two lines of the log are not entries and are not counted
    w.logins(12)
    with open(groww_logins.log_path(w.sd), "a", encoding="utf-8") as f:
        f.write("not a line\n{\"at\": \"garbled\"}\n")
    done("logins_skipped_lines", w)

    w = groww_world("logins_this_process")   # the log reads fine, but THIS process could not write a request down and sends no more
    w.logins(20)
    path = groww_logins.log_path(w.sd)
    with mock.patch("builtins.open", side_effect=OSError("disk full (invented)")):
        assert groww_logins.record(path, NOW, "server", "ok") is False
    try:
        done("logins_this_process", w)
    finally:
        groww_logins._UNCOUNTED.discard(str(path))

    w = groww_world("cooldown")         # Groww refused a login: token requests are paused until a set time
    w.logins(30, refused=1)
    _write(w.sd / "groww_token.block", {"until": _iso(NOW + timedelta(minutes=40)), "status": 429, "reason": "Groww refused the login: too many requests (invented)"})
    done("cooldown", w)

    # -- nothing at all, a failed read, and text the engine passes through ------------------------------------------------------------------
    done("nothing_recorded", World(root, "nothing_recorded"))   # an empty state folder: the engine reports what it does not know, and nothing is "ok" that it did not see

    w = _healthy(root, "hostile")       # markup in every text the engine copies from a file: the pre-market step details, the halt's author, a source's error
    steps = [_step(n, skipped=n in HEALTHY_SKIPS) for n in STEP_NAMES]
    steps[0] = _step("NSE deals", ok=False, detail="ValueError: " + MARKUP)
    w.premarket(steps)
    integration.set_flag(w.sd, ["NSE deals " + MARKUP], PREMARKET_AT)
    health.note_run(w.sd, "news", ok=False, error="RuntimeError: " + MARKUP, now=NOW - timedelta(minutes=2))
    _write(w.sd / "HALT", {"at": _iso(NOW - timedelta(minutes=5)), "by": MARKUP, "cancel_gtt": False})
    done("hostile", w)

    failed = {"__error": {"status": 500, "message": "The engine answered with an error (500)."}}
    out["failed_reads"] = {"health": failed, "freshness": copy.deepcopy(failed), "integration": copy.deepcopy(failed), "approvals": copy.deepcopy(failed),
                           "state": copy.deepcopy(failed), "__variant": "hand-made: every read failed, in the shell's own failed-read shape (nothing here comes from the engine)"}
    result = _variants(out)
    assert_no_trips()
    return result


def _variants(out: dict[str, Any]) -> dict[str, Any]:
    """Two hand-made variants of the real `healthy` answer (marked): a status word a newer engine might send, and answers with fields missing."""
    newer = copy.deepcopy(out["healthy"])
    row = newer["health"]["sources"][0]
    row.update(status="quarantined", status_text="held back by the engine")
    newer["health"]["counts"]["quarantined"] = 1
    newer["health"]["counts"]["ok"] -= 1
    newer["health"]["needs_you"] = 1
    newer["freshness"]["watch_status"].update(status="paused", status_text="paused by the engine", needs_you=True)
    newer["__variant"] = "hand-made from healthy: one source and the watch service carry a status word this page has never seen (a newer engine), and the engine's needs_you says it needs you"
    out["unknown_status"] = newer
    gaps = copy.deepcopy(out["healthy"])
    for key in ("needs_you", "groww", "halt", "note"):
        del gaps["health"][key]
    for key in ("status_text", "age", "last_success", "delay"):
        del gaps["health"]["sources"][0][key]
    del gaps["health"]["sources"][1]["error"]
    del gaps["freshness"]["watch_status"]
    del gaps["freshness"]["watch"]
    del gaps["integration"]["counts"]
    del gaps["integration"]["line"]
    del gaps["approvals"]["budget"]
    del gaps["state"]["day_brake"]
    gaps["__variant"] = "hand-made from healthy: fields the engine normally sends are missing (an older or a different engine)"
    out["fields_missing"] = gaps
    return out



@contextlib.contextmanager
def guarded() -> Any:
    """The trip-wires and the network guard of the pytest build, for `python -m tests.next_health_answers`: no Groww client, no AI client, no kill switch, no order path, and no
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
            raise AssertionError(f"the health fixture builder tried to connect to {address!r}")
        return real_connect(self, address)

    def connect_ex(self: Any, address: Any) -> Any:
        if not local(address):
            TRIPS.append(f"a connection to {address!r}")
            raise AssertionError(f"the health fixture builder tried to connect to {address!r}")
        return real_connect_ex(self, address)

    env = {k: v for k, v in os.environ.items() if not k.lower().endswith("_proxy")}
    with contextlib.ExitStack() as stack:
        stack.enter_context(mock.patch.dict(os.environ, env, clear=True))
        for target, attr, name in ((groww.GrowwBroker, "__init__", "GrowwBroker.__init__"), (runner, "make_groww", "runner.make_groww"), (runner, "read_groww_portfolio", "runner.read_groww_portfolio"),
                                   (killswitch, "engage", "killswitch.engage"), (killswitch, "release", "killswitch.release"), (agent, "make_client", "agent.make_client"),
                                   (anthropic.Anthropic, "__init__", "anthropic.Anthropic.__init__"), (socket, "getaddrinfo", "a name look-up")):
            stack.enter_context(mock.patch.object(target, attr, boom(name)))
        stack.enter_context(mock.patch.object(socket.socket, "connect", connect))
        stack.enter_context(mock.patch.object(socket.socket, "connect_ex", connect_ex))
        yield


if __name__ == "__main__":   # python -m tests.next_health_answers: rebuild tests/fixtures/next/health.json (only when the engine's words changed on purpose)
    import tempfile
    with tempfile.TemporaryDirectory() as tmp, guarded():
        text = json.dumps(build(Path(tmp)), indent=1, ensure_ascii=False) + "\n"
    (Path(__file__).parent / "fixtures" / "next" / "health.json").write_text(text, encoding="utf-8")
    print("wrote tests/fixtures/next/health.json")
