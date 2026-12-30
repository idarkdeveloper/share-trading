"""The monthly report by email and Telegram (docs/superpowers/plans/2026-12-27-monthly-report.md, part 2). Off unless MONTHLY_REPORT.

Groww's own Stocks P&L report is the only source and the owner has to import it, so there are two kinds of message, each about the
last finished month:

* **a reminder** at 10:00 IST on the first trading day of the month, naming the file and its dates; one more a week later if there is
  still no total; then silence until the next month.
* **the report** (``monthly_report.as_text``), once, after the import that completes it. Never a figure while something is missing.

Called from every watch tick. The work runs on its own thread, so a slow price source or email never holds up the watch. What was sent
is kept in ``state/monthly_sent.json``. Information only: nothing here places an order, feeds a rule, or calls Groww or Claude.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from datetime import date, datetime, time as dtime, timedelta
from pathlib import Path
from typing import Any, Callable

from . import groww_reports as gr
from . import monthly_report as mr
from .state import atomic_write
from .timezones import IST

log = logging.getLogger(__name__)

SENT_FILE = "monthly_sent.json"
CHANNELS = ("email", "telegram")
EVERY_S = 300.0                       # how often the saved reports are looked at
START = dtime(10, 0)                  # IST; a reminder never goes earlier
AGAIN_AFTER = timedelta(days=7)       # the second reminder, this long after the first
REMIND_FOR = timedelta(days=14)       # a first reminder later than this after the month's first trading day is not worth sending
SETTLE = timedelta(minutes=10)        # after an import: the other file of the pair may be on its way
RETRY_AFTER = timedelta(hours=1)      # after a send that did not get through
KEEP = 24                             # months of marks kept


def first_trading_day(day: date, holidays: Any) -> date:
    """The first trading day of ``day``'s month (weekdays only without a holiday calendar)."""
    d = day.replace(day=1)
    for _ in range(14):
        if holidays.is_trading_day(d) if holidays is not None else d.weekday() < 5:
            break
        d += timedelta(days=1)
    return d


def reminder(pnl: dict[str, Any] | None, why: list[str], due: date) -> tuple[str, str]:
    """(subject, body). ``why`` is what the report says is missing; with the month itself missing, the file to fetch comes first."""
    to = mr._iso((pnl or {}).get("to"))
    lines = []
    if to is None or to < due:
        since = f"for {mr._day(to + timedelta(days=1))} to {mr._day(due)}" if to else f"from your first trade to {mr._day(due)}"
        lines += [f"1. In the Groww app or website, open Reports and download the Stocks P&L report {since} (the Excel file).",
                  "2. Download the Dividend Report too, so your dividends are counted.",
                  "3. On the dashboard, open your live portfolio and import both files.", "",
                  f"You then get one message: how your shares did against the same money in the {mr.FUND_LABEL} fund."]
        why = [w for w in why if not w.startswith("The Stocks P&L report stops on")]
    if why:
        lines += [*([""] if lines else []), "There is no total yet, because:", *(f"- {w}" for w in why)]
    return f"[MONTHLY] Your Groww report for {due:%B %Y}", "\n".join(lines)


class MonthlyScheduler:
    def __init__(self, settings: Any, notifier: Any, prices: Any, holidays: Any = None, *,
                 clock: Callable[[], float] = time.monotonic):
        self.settings, self.notifier, self.prices, self.holidays = settings, notifier, prices, holidays
        self._clock = clock
        self._looked_at: float | None = None
        self._worker: threading.Thread | None = None
        self._not_before: datetime | None = None
        self._unsaved: dict[str, dict[str, Any]] = {}   # sent, but the mark could not be written: never sent again by this process

    def enabled(self) -> bool:
        s = self.settings
        return bool(s.monthly_report and s.market == "in" and set(getattr(self.notifier, "channels", ())) & set(CHANNELS))

    # -- called by the watch --------------------------------------------------------
    def tick(self, now: datetime) -> dict[str, Any]:
        """Returns at once; the work is done on a worker thread, at most every EVERY_S."""
        if not self.enabled():
            return {"off": True}
        if self._worker is not None and self._worker.is_alive():
            return {"busy": True}
        if self._looked_at is not None and self._clock() - self._looked_at < EVERY_S:
            return {}
        self._looked_at = self._clock()
        self._worker = threading.Thread(target=self._safely, args=(now,), daemon=True, name="monthly-report")
        self._worker.start()
        return {"started": True}

    def _safely(self, now: datetime) -> None:
        try:
            self.run(now)
        except Exception:  # noqa: BLE001 - a monthly message never stops anything
            log.exception("monthly report check failed")

    def wait(self, timeout: float = 5.0) -> None:
        if self._worker is not None:
            self._worker.join(timeout)

    # -- the work --------------------------------------------------------------------
    def run(self, now: datetime) -> str | None:
        """Send what is due: "report", "reminder" or None."""
        now = now.astimezone(IST)
        if self._not_before is not None and now < self._not_before:
            return None
        today = now.date()
        due = today.replace(day=1) - timedelta(days=1)
        key = due.isoformat()[:7]
        mark = {**self._load().get(key, {}), **self._unsaved.get(key, {})}
        if mark.get("report"):
            return None
        data = gr.load(self.settings.state_dir)
        pnl = data.get("pnl")
        why: list[str] = []
        prices_only = False
        if pnl:
            why = mr._missing(pnl, mr._iso(pnl.get("to")), today)
            if not why:
                if any(self._just_imported(d, now) for d in data.values()):
                    return None
                report = mr.build(data, mr.fund_series(self.prices), mr.load_months(self.settings.state_dir), today)
                if report and report["state"] == "ready":
                    mr.record(self.settings.state_dir, report)
                    subject, _, body = mr.as_text(report).partition("\n")
                    return self._send("report", f"[MONTHLY] {subject}", body, key, mark, now)
                why, prices_only = list(report["why"]) if report else [], True
        if not self._remind_now(now, mark, prices_only=prices_only):
            return None
        return self._send("reminder", *reminder(pnl, why, due), key, mark, now)

    @staticmethod
    def _just_imported(part: dict[str, Any], now: datetime) -> bool:
        try:
            return timedelta(0) <= now - datetime.fromisoformat(str(part.get("imported_at"))) < SETTLE
        except (ValueError, TypeError):
            return False

    def _remind_now(self, now: datetime, mark: dict[str, Any], *, prices_only: bool) -> bool:
        today, sent = now.date(), mark.get("reminders") or []
        if now.time() < START or len(sent) >= 2:
            return False
        first = first_trading_day(today, self.holidays)
        if self.holidays is not None and not self.holidays.is_trading_day(today):
            return False
        if sent:
            return today >= date.fromisoformat(sent[-1]) + AGAIN_AFTER and not prices_only
        # a fund price the source has not got is not the owner's to fix: a week to come right by itself, then said once
        return first + (AGAIN_AFTER if prices_only else timedelta(0)) <= today < first + REMIND_FOR

    def _send(self, kind: str, subject: str, body: str, key: str, mark: dict[str, Any], now: datetime) -> str | None:
        n = len(mark.get("reminders") or []) + 1
        name = f"monthly-report:{key}" if kind == "report" else f"monthly-reminder:{key}:{n}"
        got = set(self.notifier.send(subject, body, idempotency_key=name, only=CHANNELS) or ())
        needed = {"email"} if "email" in self.notifier.channels else {"telegram"}   # like the daily emails: Telegram alone never hides a failed email
        if not needed <= got:
            self._not_before = now + RETRY_AFTER
            log.warning("the monthly %s did not get through; trying again in an hour", kind)
            return None
        if kind == "report":
            mark["report"] = now.date().isoformat()
        else:
            mark["reminders"] = [*(mark.get("reminders") or []), now.date().isoformat()]
        self._save(key, mark)
        return kind

    # -- what was sent ----------------------------------------------------------------
    def _load(self) -> dict[str, dict[str, Any]]:
        try:
            d = json.loads((Path(self.settings.state_dir) / SENT_FILE).read_text(encoding="utf-8"))
            return {k: v for k, v in d.items() if isinstance(v, dict)}
        except (OSError, ValueError, AttributeError):
            return {}

    def _save(self, key: str, mark: dict[str, Any]) -> None:
        self._unsaved[key] = mark
        rows = {**self._load(), **self._unsaved}
        try:
            atomic_write(Path(self.settings.state_dir) / SENT_FILE, json.dumps(dict(sorted(rows.items())[-KEEP:])))
            self._unsaved.clear()
        except OSError as e:
            log.error("a monthly message was sent but could not be marked as sent: %s", e)
