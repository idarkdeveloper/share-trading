from datetime import datetime
from zoneinfo import ZoneInfo

from trading_agent.broker import LocalPaperBroker
from trading_agent.notify import Notifier
from trading_agent.state import State
from trading_agent.watch import Watcher

IST = ZoneInfo("Asia/Kolkata")


class FakeData:
    def __init__(self):
        self.calls = []

    def announcements(self, symbol, limit=5):
        self.calls.append(symbol)
        return [{"id": f"{symbol}-1", "symbol": symbol, "company": symbol, "at": "2026-10-09 10:00:00",
                 "category": "Results", "text": f"{symbol} results", "file": ""}]


def test_market_window(settings):
    w = Watcher(settings, every=60)
    assert w.market_window_open(datetime(2026, 10, 9, 10, 0, tzinfo=IST))      # Friday 10:00
    assert not w.market_window_open(datetime(2026, 10, 9, 7, 0, tzinfo=IST))   # too early
    assert not w.market_window_open(datetime(2026, 10, 10, 10, 0, tzinfo=IST))  # Saturday
    assert w.every == 60 and Watcher(settings, every=1).every == 15  # floor


def test_tick_runs_check_and_notifies_new_announcements(settings):
    broker = LocalPaperBroker(settings.state_dir / "pb.json", starting_cash=1000)
    broker.set_price("SENCO", 100); broker.submit_order("SENCO", "buy", qty=2)
    st = State(settings.state_dir / "state.json")
    st.record_recommendation({"action": "watch", "ticker": "ZAGGLE"}); st.save()
    data, notifier, ran = FakeData(), Notifier(), []

    class R:
        def to_dict(self):
            return {"ok": True}
    w = Watcher(settings, every=60, data=data, broker=broker, notifier=notifier,
                check_fn=lambda: ran.append(1) or R())
    info = w.tick(force=True)
    assert ran == [1] and info["check"] == {"ok": True}
    assert [a["symbol"] for a in info["new_announcements"]] == ["SENCO", "ZAGGLE"]
    assert notifier.sent and notifier.sent[0]["subject"].startswith("[NEWS] 2")
    # second tick: nothing new, nothing sent
    info2 = w.tick(force=True)
    assert info2["new_announcements"] == [] and len(notifier.sent) == 1
    assert w.status()["ticks"] == 2 and w.status()["on"] is False
    assert State(settings.state_dir / "state.json").data["seen_announcements"]


def test_tick_outside_window_skips(settings, monkeypatch):
    w = Watcher(settings, every=60, check_fn=lambda: (_ for _ in ()).throw(AssertionError("should not run")))
    monkeypatch.setattr(w, "market_window_open", lambda now=None: False)
    assert w.tick()["skipped"] is True


def test_stop_hits_notify_once_and_auto_exit(settings):
    broker = LocalPaperBroker(settings.state_dir / "pb.json", starting_cash=10_000)
    broker.set_price("X", 100); broker.submit_order("X", "buy", qty=10)
    broker.set_price("X", 120); broker.positions()   # high-water 120
    broker.set_price("X", 90)                        # below 15% / 3xATR stop
    bars = [{"date": f"d{i}", "close": 100.0, "adj_close": 100.0, "high": 101.0, "low": 99.0, "volume": 1} for i in range(40)]

    class Prices:
        def history(self, s, r):
            return bars
    notifier = Notifier()
    w = Watcher(settings, every=60, broker=broker, notifier=notifier, prices=Prices(), auto_exit=True)
    hits = w.check_trailing_stops()
    assert len(hits) == 1 and hits[0]["symbol"] == "X" and hits[0]["order"]["side"] == "sell"
    assert broker.positions() == [] and notifier.sent[0]["subject"].startswith("[STOP]")
    assert w.check_trailing_stops() == []  # position gone, nothing to alert


def _falling(settings, sym, n_bars, auto_exit=True):
    """A practice position bought at 100, seen at 120, now at 60, with ``n_bars`` days of price history."""
    broker = LocalPaperBroker(settings.state_dir / "pb.json", starting_cash=100_000)
    for s in ([sym] if isinstance(sym, str) else sym):
        broker.set_price(s, 100); broker.submit_order(s, "buy", qty=10)
        broker.set_price(s, 120); broker.positions()
        broker.set_price(s, 60)
    bar = {"close": 100.0, "adj_close": 100.0, "high": 101.0, "low": 99.0, "volume": 1}

    class Prices:
        def history(self, s, r):
            return [{"date": f"d{i}", **bar} for i in range(n_bars[s] if isinstance(n_bars, dict) else n_bars)]
    notifier = Notifier()
    return broker, notifier, Watcher(settings, every=60, broker=broker, notifier=notifier, prices=Prices(), auto_exit=auto_exit)


def test_a_newly_listed_share_under_its_stop_is_reported_apart_and_never_sold(settings):
    broker, notifier, w = _falling(settings, "VOGL", 6)
    hits = w.check_trailing_stops()
    assert len(hits) == 1 and "order" not in hits[0] and "listed only 6 trading days ago" in hits[0]["doubt"]
    assert [p.symbol for p in broker.positions()] == ["VOGL"]                     # the practice account kept it
    sent = notifier.sent[0]
    assert sent["subject"] == "[STOP?] 1 position(s) under their stop after a demerger or a new listing: check by hand"
    assert "Check by hand: probably not a real fall (nothing was sold on these):" in sent["body"] and "paper SOLD" not in sent["body"]
    assert w.check_trailing_stops() == [] and len(notifier.sent) == 1             # told once


def test_a_holding_under_a_moving_stop_is_told_once_not_every_tick(settings):
    """A live holding (no auto-exit): the trailing stop moves with each price, the alert does not repeat."""
    broker, notifier, w = _falling(settings, "INFY", 40, auto_exit=False)
    assert len(w.check_trailing_stops()) == 1 and len(notifier.sent) == 1
    for px in (59.5, 58.0, 61.0):                      # each price gives a different stop level
        broker.set_price("INFY", px)
        w.check_trailing_stops()
    assert len(notifier.sent) == 1
    st = State(settings.state_dir / "state.json").data
    assert list(st["stop_told"]) == ["INFY"] and len(st["stop_alerts"]) == 1     # and the list does not grow
    broker.set_price("INFY", 130); assert w.check_trailing_stops() == []         # back above its stop, same day: still quiet
    broker.set_price("INFY", 60); w.check_trailing_stops()
    assert len(notifier.sent) == 1
    # a later day: it recovered, so the next fall is told again
    with_old = State(settings.state_dir / "state.json"); with_old.data["stop_told"]["INFY"] = "2026-01-01"; with_old.save()
    broker.set_price("INFY", 130); w.check_trailing_stops()
    assert "INFY" not in State(settings.state_dir / "state.json").data["stop_told"]
    broker.set_price("INFY", 60); w.check_trailing_stops()
    assert len(notifier.sent) == 2


def test_real_stop_hits_and_doubtful_ones_share_one_message(settings):
    broker, notifier, w = _falling(settings, ["INFY", "VISL"], {"INFY": 40, "VISL": 12})
    hits = {h["symbol"]: h for h in w.check_trailing_stops()}
    assert hits["INFY"]["order"]["side"] == "sell" and not hits["INFY"].get("doubt") and "order" not in hits["VISL"]
    assert [p.symbol for p in broker.positions()] == ["VISL"]
    sent = notifier.sent[0]
    assert sent["subject"] == "[STOP] 1 position(s) hit their stop, 1 more to check by hand"
    real, doubt = sent["body"].split("Check by hand")
    assert "INFY" in real and "paper SOLD" in real and "VISL" not in real and "VISL" in doubt and "listed only 12 trading days ago" in doubt


def test_the_parent_of_a_demerger_is_reported_apart_too(settings):
    from datetime import datetime
    from trading_agent.corp_actions import ActionBook, parse_actions, stop_doubt
    from trading_agent.timezones import IST
    import dataclasses
    settings = dataclasses.replace(settings, market="in")      # NSE's corporate-actions list is read for India only
    now = datetime.now(IST)
    ActionBook(settings.state_dir).store(parse_actions([{"symbol": "VEDL", "exDate": now.strftime("%d-%b-%Y"),
                                                         "subject": "Demerger"}]), now)
    broker, notifier, w = _falling(settings, "VEDL", 250)
    hits = w.check_trailing_stops()
    assert "order" not in hits[0] and hits[0]["doubt"].startswith(f"demerger on {now.date().isoformat()}")
    assert notifier.sent[0]["subject"].startswith("[STOP?] 1 position(s)") and [p.symbol for p in broker.positions()] == ["VEDL"]
    book = ActionBook(settings.state_dir)
    assert stop_doubt(book, "TCS", [1] * 250, now) is None and stop_doubt(None, "TCS", [], now) is None   # no history says nothing
    assert stop_doubt(None, "TCS", [1] * 29, now) and stop_doubt(None, "TCS", [1] * 30, now) is None


def test_india_tz_falls_back_without_tz_database(monkeypatch):
    from datetime import datetime, timedelta

    from zoneinfo import ZoneInfoNotFoundError

    from trading_agent import forward, groww, live, timezones, watch

    def missing(key):
        raise ZoneInfoNotFoundError(key)

    monkeypatch.setattr(timezones, "ZoneInfo", missing)
    tz = timezones.india_tz()
    assert tz.utcoffset(datetime(2026, 10, 9)) == timedelta(hours=5, minutes=30)
    # every module that needs India time uses the shared, fallback-safe IST
    assert watch.IST is live.IST is forward.IST is groww.IST is timezones.IST


class Filings:
    """Announcements per symbol, newest first; tests append to simulate a new filing."""

    def __init__(self, rows):
        self.rows, self.calls = rows, []

    def announcements(self, symbol, limit=5):
        self.calls.append((symbol, limit))
        return [r for r in self.rows if r["symbol"] == symbol][:limit]


def _filing(sym, n, category="Dividend"):
    return {"id": f"{sym}-{n}", "symbol": sym, "company": sym, "at": f"2026-10-1{n} 18:00:00",
            "category": category, "text": f"{sym} filing {n}", "file": ""}


def test_real_groww_holdings_are_polled_with_a_silent_first_look(settings):
    import json
    settings.market = "in"
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    (settings.state_dir / "groww_holdings.json").write_text(json.dumps({"saved_at": "2026-10-15T16:05:00+05:30", "holdings": [
        {"symbol": "INFY", "exchange": "NSE", "kind": "equity", "qty": 10, "avg_price": 1500.0},
        {"symbol": "532123", "exchange": "BSE", "kind": "equity", "qty": 5, "avg_price": 50.0},
        {"symbol": "NIFTY GOLD FUND", "kind": "mutual_fund", "qty": 1, "avg_price": 10.0}]}), encoding="utf-8")
    data = Filings([_filing("INFY", 1, "Board Meeting"), _filing("INFY", 2, "Results")])
    notifier = Notifier()
    w = Watcher(settings, every=60, data=data, notifier=notifier)   # no broker: practice account empty / not read
    assert w.real_holdings() == ["INFY", "532123.BO"]
    assert w.poll_announcements() == [] and notifier.sent == []   # existing filings recorded, no flood of old ones
    assert {s for s, _ in data.calls} == {"INFY", "532123.BO"} and all(lim == 20 for _, lim in data.calls)
    data.rows.insert(0, _filing("INFY", 3, "Dividend"))           # the dividend filed afterwards
    fresh = w.poll_announcements()
    assert [a["id"] for a in fresh] == ["INFY-3"] and len(notifier.sent) == 1
    assert w.poll_announcements() == [] and len(notifier.sent) == 1
    assert State(settings.state_dir / "state.json").data["announcement_tickers"] == ["532123.BO", "INFY"]


def test_without_a_holdings_snapshot_nothing_changes(settings):
    data = Filings([_filing("ZAGGLE", 1)])
    st = State(settings.state_dir / "state.json")
    st.record_recommendation({"action": "watch", "ticker": "ZAGGLE"}); st.save()
    w = Watcher(settings, every=60, data=data, notifier=Notifier())
    assert w.real_holdings() == []
    assert [a["id"] for a in w.poll_announcements()] == ["ZAGGLE-1"]   # a recommended stock still alerts on first look


def _stop_watch(settings, *, price=90.0):
    """A watcher over one practice position that sits below its trailing stop, with no automatic selling."""
    broker = LocalPaperBroker(settings.state_dir / "pb.json", starting_cash=10_000)
    broker.set_price("X", 100); broker.submit_order("X", "buy", qty=10)
    broker.set_price("X", 120); broker.positions()   # high-water 120
    broker.set_price("X", price)
    bars = [{"date": f"d{i}", "close": 100.0, "adj_close": 100.0, "high": 101.0, "low": 99.0, "volume": 1} for i in range(40)]

    class Prices:
        def history(self, s, r):
            return bars
    notifier = Notifier()
    return Watcher(settings, every=60, broker=broker, notifier=notifier, prices=Prices(), auto_exit=False), broker, bars, notifier


def test_a_stop_alert_is_not_repeated_when_todays_bar_moves_the_trailing_level(settings):
    # 14 Dec: three [STOP] emails in three minutes. The trailing level comes from the ATR, today's bar changes the ATR
    # every minute, and the "already told" mark was kept under symbol:level, so each new level looked like a new stop.
    w, broker, bars, notifier = _stop_watch(settings)
    first = w.check_trailing_stops()
    assert len(first) == 1 and len(notifier.sent) == 1
    for high, price in ((101.6, 89.7), (102.4, 89.3), (103.1, 90.4)):   # today's bar widens, the price ticks about
        bars[-1] = {**bars[-1], "high": high}
        broker.set_price("X", price)
        assert w.check_trailing_stops() == []
    assert len(notifier.sent) == 1


def test_a_stop_alert_is_not_repeated_while_the_price_crosses_the_level_back_and_forth(settings):
    w, broker, _bars, notifier = _stop_watch(settings)
    assert len(w.check_trailing_stops()) == 1                 # level 114: 90 is below it
    for price in (114.5, 113.9, 114.2, 113.0):                # above, below, above, below, all the same day
        broker.set_price("X", price)
        assert w.check_trailing_stops() == []
    assert len(notifier.sent) == 1


def test_a_new_breach_on_a_later_day_is_told_again(settings, monkeypatch):
    import trading_agent.watch as watch_mod
    w, broker, _bars, notifier = _stop_watch(settings)
    day = {"now": datetime(2026, 12, 14, 10, 36, tzinfo=IST)}
    monkeypatch.setattr(watch_mod, "_stop_day", lambda tz: day["now"].date().isoformat())
    assert len(w.check_trailing_stops()) == 1
    broker.set_price("X", 118); assert w.check_trailing_stops() == []      # recovered, same day
    day["now"] = datetime(2026, 12, 15, 10, 0, tzinfo=IST)
    assert w.check_trailing_stops() == []                                  # still fine: the old mark is dropped
    broker.set_price("X", 95)
    assert len(w.check_trailing_stops()) == 1 and len(notifier.sent) == 2  # a new breach on a new day


def test_a_position_left_below_its_stop_for_days_is_told_once(settings, monkeypatch):
    import trading_agent.watch as watch_mod
    w, _broker, _bars, notifier = _stop_watch(settings)
    day = {"d": "2026-12-14"}
    monkeypatch.setattr(watch_mod, "_stop_day", lambda tz: day["d"])
    assert len(w.check_trailing_stops()) == 1
    for d in ("2026-12-15", "2026-12-16"):
        day["d"] = d
        assert w.check_trailing_stops() == []
    assert len(notifier.sent) == 1
