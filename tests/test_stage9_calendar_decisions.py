"""Fix round B1 (F3): the engine now says in its two reports whether the holiday list it used could be read (`calendar`), and that is ALL it does. No trading decision
may change. The decisions the engine makes from the saved holiday list (`buy_block`, `mark_overdue` and the flag it writes, the watch service's own cached calendar, the
Groww window, the market-open test over the cached calendar) are computed here for nine states of the saved list, four days, live orders on and off, and with and
without a saved pre-market result, and compared with `tests/stage9_calendar_decisions.json`, which was made by the code as it was BEFORE the field was added. The functions that make
the decisions are also pinned by the hash of their source, so an edit to one of them fails here and asks for a look. Fakes only: no network, no broker, no key."""
from __future__ import annotations

import hashlib
import inspect
import json
import os
import shutil
import tempfile
import time
from datetime import datetime
from pathlib import Path
from typing import Any

import pytest

from trading_agent import groww_hours, holidays, integration, safety, watch
from trading_agent.config import Settings
from trading_agent.holidays import NSEHolidays
from trading_agent.timezones import IST
from trading_agent.watch import _CachedCalendar

HERE = Path(__file__).parent
TABLE = HERE / "stage9_calendar_decisions.json"
HOL = {"missing": None, "valid": json.dumps({"2026-12-25": "Christmas (invented)"}), "stale": "STALE", "badjson": "not json{", "null": "null", "num": "123",
       "list": json.dumps(["2026-12-25"]), "text": json.dumps("2026-12-25 Christmas"), "empty": "{}"}
DAYS = {"tue11": datetime(2026, 12, 15, 11, 0, tzinfo=IST), "xmas11": datetime(2026, 12, 25, 11, 0, tzinfo=IST),
        "sat11": datetime(2026, 12, 19, 11, 0, tzinfo=IST), "mon0905": datetime(2026, 12, 28, 9, 5, tzinfo=IST)}


def _settings(sd: Path, live: bool) -> Settings:
    s = Settings(anthropic_api_key=None, claude_model="m", market="in", data_source="nse", broker="local", quiver_api_key=None, groww_access_token=None, groww_api_key=None,
                 groww_api_secret=None, groww_totp_secret=None, groww_live_orders=live, groww_exchange="NSE", alpaca_key_id=None, alpaca_secret=None,
                 alpaca_base_url="x", watch_investor="x", watch_source="deals", paper_starting_cash=80000, auto_trade=False, resend_api_key=None,
                 notify_email_to=None, notify_email_from="x <a@b.c>", notify_webhook_url=None, state_dir=sd)
    s.live_approval = True
    return s


def _setup(sd: Path, hol: str, result: bool) -> None:
    sd.mkdir(parents=True)
    content = HOL[hol]
    if content is not None:
        (sd / "cache").mkdir()
        p = sd / "cache" / "nse_holidays.json"
        if content == "STALE":
            p.write_text(json.dumps({"2026-12-25": "Christmas (invented)"}))
            os.utime(p, (time.time() - 30 * 86400,) * 2)
        else:
            p.write_text(content)
    if result:
        (sd / "integration_check.json").write_text(json.dumps({"at": "2026-12-14T08:35:00+05:30", "ok": True, "steps": [{"name": "x", "ok": True, "ms": 1, "detail": "d"}]}))


def _safe(f: Any) -> Any:
    try:
        return f()
    except Exception as e:   # noqa: BLE001 - a decision that raises is itself the recorded behaviour
        return "EXC " + type(e).__name__


def decisions() -> dict[str, Any]:
    out: dict[str, Any] = {}
    for hol in HOL:
        for dn, now in DAYS.items():
            for live in (False, True):
                for res in (False, True):
                    tmp = Path(tempfile.mkdtemp())
                    try:
                        sd = tmp / "state"
                        _setup(sd, hol, res)
                        s = _settings(sd, live)
                        r: dict[str, Any] = {"buy_block": _safe(lambda: integration.buy_block(s, now))}
                        sd2 = tmp / "s2"
                        shutil.copytree(sd, sd2)
                        s2 = _settings(sd2, live)
                        r["mark_overdue"] = _safe(lambda: integration.mark_overdue(s2, None, now, holidays=groww_hours.default_calendar(s2)))
                        r["mark_overdue_flag"] = (sd2 / "canary_failed.json").exists()
                        r["watch_cal"] = _safe(lambda: _CachedCalendar(NSEHolidays(cache_dir=sd / "cache")).is_trading_day(now.date()))
                        r["window_open"] = _safe(lambda: groww_hours.window_open(s, now))
                        r["market_open_cached"] = _safe(lambda: safety.market_open(now, groww_hours.default_calendar(s)))
                        out[f"{hol}|{dn}|live={live}|res={res}"] = r
                    finally:
                        shutil.rmtree(tmp, ignore_errors=True)
    return out


def test_no_trading_decision_changed_with_the_holiday_list_in_any_state():
    saved = json.loads(TABLE.read_text(encoding="utf-8"))
    got = json.loads(json.dumps(decisions()))
    assert set(got) == set(saved) and len(saved) == len(HOL) * len(DAYS) * 4
    changed = sorted(k for k in saved if saved[k] != got[k])
    assert changed == [], changed
    assert any(v["buy_block"] for v in saved.values()) and any(v["mark_overdue"] is True for v in saved.values()), "the table holds both kinds of answer"


# the sha-256 of the source of each function that makes a trading decision from the saved list (taken before the field was added)
PINNED = {
    "integration.buy_block": integration.buy_block,
    "integration.mark_overdue": integration.mark_overdue,
    "integration.run_and_record": integration.run_and_record,
    "holidays.NSEHolidays.peek_trading_day": NSEHolidays.peek_trading_day,
    "holidays.NSEHolidays.days": NSEHolidays.days,
    "holidays.NSEHolidays.is_trading_day": NSEHolidays.is_trading_day,
    "holidays.NSEHolidays.holiday": NSEHolidays.holiday,
    "groww_hours.CachedCalendar": groww_hours.CachedCalendar,
    "groww_hours.default_calendar": groww_hours.default_calendar,
    "groww_hours.window_open": groww_hours.window_open,
    "safety.market_open": safety.market_open,
    "safety.is_trading_day": safety.is_trading_day,
    "watch._CachedCalendar": watch._CachedCalendar,
}


def _sha(obj: Any) -> str:
    return hashlib.sha256(inspect.getsource(obj).encode("utf-8")).hexdigest()[:16]


def test_the_functions_that_decide_from_the_holiday_list_are_the_ones_pinned():
    saved = json.loads((HERE / "stage9_calendar_pins.json").read_text(encoding="utf-8"))
    assert {k: _sha(v) for k, v in PINNED.items()} == saved, "a function that decides from the saved holiday list was edited: look at what it now does with the list"
    assert list(inspect.signature(integration.buy_block).parameters) == ["settings", "now"]
    assert list(inspect.signature(integration.mark_overdue).parameters) == ["settings", "notifier", "now", "holidays"]
    assert list(inspect.signature(integration.run_and_record).parameters)[:2] == ["settings", "notifier"]


def test_the_new_field_is_read_by_the_two_reports_only():
    """`holidays.list_known` is named in ui.py (the freshness and the health read) and nowhere that decides anything."""
    root = Path(holidays.__file__).parent
    named = sorted(str(p.relative_to(root)) for p in root.rglob("*.py") if "list_known" in p.read_text(encoding="utf-8"))
    assert named == ["holidays.py", "ui.py"], named


def _write_table() -> None:   # python -m tests.test_stage9_calendar_decisions: only when the decisions are meant to change
    TABLE.write_text(json.dumps(json.loads(json.dumps(decisions())), indent=1, sort_keys=True) + "\n", encoding="utf-8")
    pins = {k: _sha(v) for k, v in PINNED.items()}
    (HERE / "stage9_calendar_pins.json").write_text(json.dumps(pins, indent=1, sort_keys=True) + "\n", encoding="utf-8")


if __name__ == "__main__":
    _write_table()
