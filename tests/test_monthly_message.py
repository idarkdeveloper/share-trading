"""The monthly reminder and message: when each goes out, that it goes once, and that it never stops the watch. All invented."""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta, timezone

import pytest

from tests.test_monthly_report import FUND, PART_SOLD, dividends, pnl
from trading_agent import monthly_message as mm
from trading_agent import monthly_report as mr
from trading_agent.timezones import IST

SHUT = {date(2027, 2, 1)}   # an invented holiday: the first trading day of February is Tuesday the 2nd


class Holidays:
    def is_trading_day(self, day):
        return day.weekday() < 5 and day not in SHUT


class Prices:
    def __init__(self, series=FUND):
        self.series, self.asked = series, 0

    def history(self, symbol, range_):
        self.asked += 1
        if self.series is None:
            raise LookupError("no prices")
        return [{"date": d, "close": c} for d, c in self.series.items()]


class Sender:
    channels = ["console", "email", "telegram"]

    def __init__(self):
        self.sent, self.ok, self.keys, self.only = [], True, [], []

    def send(self, subject, body, idempotency_key=None, only=None, **kw):
        self.keys.append(idempotency_key)
        self.only.append(only)
        if not self.ok:
            return ["console", "telegram"]      # Telegram got it, the email did not
        self.sent.append((subject, body))
        return ["console", "email", "telegram"]


def at(day, hour=10, minute=5, month=2):
    return datetime(2027, month, day, hour, minute, tzinfo=IST)


@pytest.fixture
def box(settings):
    settings.monthly_report = True
    settings.market = "in"
    return settings


def put(settings, p=None, div=None, imported=None):
    stamp = (imported or at(1, 9)).astimezone(timezone.utc).isoformat(timespec="seconds")
    from trading_agent import groww_reports as gr
    data = {k: {**v, "imported_at": stamp} for k, v in (("pnl", p), ("dividends", div)) if v is not None}
    path = settings.state_dir / gr.REPORTS_FILE
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data), encoding="utf-8")


def make(settings, sender=None, prices=None):
    return mm.MonthlyScheduler(settings, sender or Sender(), prices or Prices(), Holidays())


OLD = pnl(PART_SOLD["realised"], PART_SOLD["unrealised"], charges=150.0, to="2026-12-31")


def test_it_is_off_by_default_and_needs_an_email_or_telegram(settings):
    s = make(settings)
    assert settings.monthly_report is False and s.enabled() is False and s.tick(at(2)) == {"off": True}
    settings.monthly_report, settings.market = True, "in"
    assert s.enabled() is True
    s.notifier.channels = ["console", "webhook"]
    assert s.enabled() is False
    s.notifier.channels, settings.market = ["console", "telegram"], "us"
    assert s.enabled() is False


def test_the_reminder_goes_at_ten_on_the_first_trading_day_and_names_the_file(box):
    put(box, OLD)
    s = make(box)
    assert s.run(at(1, 11)) is None and s.run(at(2, 9, 59)) is None          # a holiday, then before ten
    assert s.run(at(2, 10, 0)) == "reminder"
    subject, body = s.notifier.sent[0]
    assert "January 2027" in subject and "1 Jan 2027 to 31 Jan 2027" in body and "Stocks P&L" in body
    assert s.run(at(2, 10, 10)) is None and s.run(at(3)) is None
    assert s.notifier.only == [("email", "telegram")]
    assert s.prices.asked == 0                                               # nothing to work out yet: no price is read


def test_a_second_reminder_a_week_later_and_then_silence(box):
    put(box, OLD)
    s = make(box)
    got = [d for d in range(1, 29) if s.run(at(d)) == "reminder"]
    assert got == [2, 9] and len(s.notifier.sent) == 2
    assert s.run(at(1, 11, month=3)) == "reminder"                            # the next month starts afresh
    assert "February 2027" in s.notifier.sent[-1][0]


def test_switched_on_late_in_the_month_it_does_not_remind(box):
    put(box, OLD)
    assert make(box).run(at(26)) is None


def test_with_no_report_at_all_it_asks_for_one_from_the_first_trade(box):
    s = make(box)
    assert s.run(at(2)) == "reminder" and "from your first trade to 31 Jan 2027" in s.notifier.sent[0][1]


def test_the_report_goes_once_after_the_import(box):
    put(box, PART_SOLD, dividends(), imported=at(4, 12, 0))
    s = make(box)
    assert s.run(at(4, 12, 5)) is None                                        # the Dividend Report may be on its way
    assert s.run(at(4, 12, 11)) == "report"
    subject, body = s.notifier.sent[0]
    want = mr.as_text(mr.build({"pnl": PART_SOLD, "dividends": dividends()}, FUND, {}, date(2027, 2, 4)))
    assert f"{subject.removeprefix('[MONTHLY] ')}\n{body}" == want and "BRAVO" in body
    put(box, PART_SOLD, dividends(), imported=at(5, 12))                      # imported again
    assert s.run(at(5, 13)) is None and make(box, s.notifier).run(at(6)) is None   # ... and after a restart
    assert len(s.notifier.sent) == 1
    assert mr.load_months(box.state_dir)["2027-01"]["lead"] < 0               # kept for next month's comparison


def test_the_report_stops_the_second_reminder(box):
    put(box, OLD)
    s = make(box)
    assert s.run(at(2)) == "reminder"
    put(box, PART_SOLD, imported=at(3))
    assert s.run(at(4)) == "report"
    assert [s.run(at(d)) for d in range(5, 28)] == [None] * 23


def test_an_import_with_a_gap_is_told_what_is_missing_and_gets_no_total(box):
    put(box, pnl(PART_SOLD["realised"], PART_SOLD["unrealised"], frm="2026-11-15"))     # bought before the report starts
    s = make(box)
    assert s.run(at(2)) == "reminder"
    body = s.notifier.sent[0][1]
    assert "earlier sales are missing" in body and "Your shares:" not in body and "Download" not in body


def test_missing_prices_wait_a_week_before_the_owner_is_bothered(box):
    put(box, PART_SOLD)
    s = make(box, prices=Prices(None))
    assert [d for d in range(1, 28) if s.run(at(d)) is not None] == [9]
    assert "fund price" in s.notifier.sent[0][1]
    s.prices.series = FUND
    assert s.run(at(28)) == "report"


def test_a_failed_email_is_tried_again_later_with_the_same_key(box):
    put(box, OLD)
    s = make(box)
    s.notifier.ok = False
    assert s.run(at(2)) is None and s.run(at(2, 10, 20)) is None and len(s.notifier.keys) == 1    # not at once
    s.notifier.ok = True
    assert s.run(at(2, 11, 6)) == "reminder" and s.notifier.keys[0] == s.notifier.keys[1]


def test_a_mark_that_cannot_be_saved_does_not_send_twice(box, monkeypatch):
    put(box, OLD)
    s = make(box)
    monkeypatch.setattr(mm, "atomic_write", lambda *a, **k: (_ for _ in ()).throw(OSError("full")))
    assert s.run(at(2)) == "reminder" and s.run(at(2, 12)) is None and s.run(at(3)) is None


def test_a_damaged_mark_file_is_read_as_empty(box):
    put(box, OLD)
    (box.state_dir / mm.SENT_FILE).write_text("[1", encoding="utf-8")
    assert make(box).run(at(2)) == "reminder"


def test_the_tick_returns_at_once_and_only_looks_every_five_minutes(box, monkeypatch):
    s = make(box)
    seen, clock = [], [1000.0]
    s._clock = lambda: clock[0]
    monkeypatch.setattr(s, "run", lambda now: seen.append(now))
    s.tick(at(2))
    s.wait()
    s.tick(at(2, 10, 6))
    clock[0] += mm.EVERY_S
    s.tick(at(2, 10, 10))
    s.wait()
    assert len(seen) == 2


def test_an_error_in_it_reaches_nobody(box, monkeypatch, caplog):
    s = make(box)
    monkeypatch.setattr(s, "run", lambda now: 1 / 0)
    s.tick(at(2))
    s.wait()
    assert "monthly report check failed" in caplog.text


def test_the_watch_ticks_it_and_survives_it(settings, monkeypatch):
    from trading_agent.watch import Watcher

    class Boom:
        n = 0

        def tick(self, now):
            Boom.n += 1
            raise RuntimeError("no")
    w = Watcher(settings, monthly=Boom())
    monkeypatch.setattr(w, "market_window_open", lambda now=None: False)
    assert w.tick()["skipped"] is True
    assert Boom.n == 1


def test_the_setting_is_read_from_the_environment(monkeypatch):
    from trading_agent.config import load_settings
    monkeypatch.delenv("MONTHLY_REPORT", raising=False)
    assert load_settings(None).monthly_report is False
    monkeypatch.setenv("MONTHLY_REPORT", "true")
    assert load_settings(None).monthly_report is True


def test_first_trading_day_skips_weekends_and_holidays():
    assert mm.first_trading_day(date(2027, 2, 20), Holidays()) == date(2027, 2, 2)
    assert mm.first_trading_day(date(2027, 5, 9), None) == date(2027, 5, 3) and timedelta(days=7) == mm.AGAIN_AFTER
