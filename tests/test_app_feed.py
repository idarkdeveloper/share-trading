"""AppFeed writes the phone app's feed file. Fakes only: a fake clock, a fake holiday calendar, fake read/cash
functions. No network, no Groww, no .env."""
import json
import os
import sys
from datetime import date, datetime, timedelta
from types import SimpleNamespace

import pytest

from trading_agent.app_feed import FEED_FILE, HISTORY_FILE, AppFeed, app_dir, load_feed, load_history, record_daily_value
from trading_agent.timezones import IST

MON = datetime(2026, 6, 8, 10, 30, tzinfo=IST)   # a Monday, inside the window


class Holidays:
    def __init__(self, closed=()):
        self.closed = set(closed)

    def is_trading_day(self, d):
        return d.weekday() < 5 and d not in self.closed


def good(**over):
    out = {"linked": True, "at": "x", "source": "groww", "invested": 1500.0, "value": 1600.0, "pl": 100.0,
           "pl_pct": 100 / 1500, "unpriced": [],
           "holdings": [{"symbol": "TATASTEEL", "name": "Tata Steel", "qty": 10, "avg_price": 150.0,
                         "price": 160.0, "value": 1600.0, "pl": 100.0, "pl_pct": 160 / 150 - 1}]}
    out.update(over)
    return out


class Rig:
    def __init__(self, tmp_path, read=None, every=60, closed=()):
        self.reads = 0
        self.result = read if read is not None else good()
        self.settings = SimpleNamespace(state_dir=tmp_path, app_feed_every_s=every,
                                        groww_window_start="08:30", groww_window_end="16:00")
        self.feed = AppFeed(self.settings, self._read, lambda: 12345.67, lambda s: 155.0, lambda s: [150.0, 151.2],
                            holidays=Holidays(closed))

    def _read(self):
        self.reads += 1
        if isinstance(self.result, Exception):
            raise self.result
        return self.result


def test_writes_the_feed_in_the_window(tmp_path):
    r = Rig(tmp_path)
    out = r.feed.tick(MON)
    assert out is not None and load_feed(tmp_path) == out
    assert (app_dir(tmp_path) / FEED_FILE).exists()


@pytest.mark.parametrize("when,closed", [(MON.replace(hour=7), ()), (MON.replace(hour=17), ()),
                                         (MON + timedelta(days=5), ()), (MON, (date(2026, 6, 8),))])
def test_no_read_outside_the_window_or_on_a_holiday(tmp_path, when, closed):
    r = Rig(tmp_path, closed=closed)
    assert r.feed.tick(when) is None
    assert r.reads == 0 and not (app_dir(tmp_path) / FEED_FILE).exists()


def test_does_not_read_again_before_the_interval(tmp_path):
    r = Rig(tmp_path, every=60)
    r.feed.tick(MON)
    assert r.feed.tick(MON + timedelta(seconds=30)) is None
    assert r.reads == 1
    assert r.feed.tick(MON + timedelta(seconds=61)) is not None
    assert r.reads == 2


def test_feed_has_the_contract_fields_and_day_change_from_prev_close(tmp_path):
    out = Rig(tmp_path).feed.tick(MON)
    for k in ("as_of", "age_s", "stale", "market_closed", "source", "cash", "value", "invested", "pl", "pl_pct",
              "day_change", "day_change_pct", "holdings", "unpriced", "error"):
        assert k in out
    assert out["as_of"] == MON.isoformat(timespec="seconds")
    assert out["cash"] == 12345.67 and out["source"] == "groww" and out["error"] is None
    assert out["stale"] is False and out["market_closed"] is False
    h = out["holdings"][0]
    assert h["day_change"] == pytest.approx(50.0)           # (160 - 155) * 10
    assert h["day_change_pct"] == pytest.approx(160 / 155 - 1)
    assert h["trend"] == [150.0, 151.2]
    assert out["day_change"] == pytest.approx(50.0)
    assert out["day_change_pct"] == pytest.approx(50.0 / 1550.0)


def test_unlinked_or_error_keeps_the_last_good_feed_and_sets_error(tmp_path):
    r = Rig(tmp_path)
    first = r.feed.tick(MON)
    for i, bad in enumerate(({"linked": False}, {"linked": True, "error": "cool-down until 11:00"},
                             RuntimeError("boom token=SECRET123")), 1):
        r.result = bad
        out = r.feed.tick(MON + timedelta(minutes=5 * i))
        assert out is not None and out["error"]
        assert {k: v for k, v in out.items() if k != "error"} == {k: v for k, v in first.items() if k != "error"}
        assert "SECRET123" not in (app_dir(tmp_path) / FEED_FILE).read_text(encoding="utf-8")
    assert load_feed(tmp_path)["holdings"] == first["holdings"]


def test_empty_holdings_and_none_prices_do_not_raise(tmp_path):
    r = Rig(tmp_path, read=good(holdings=[], value=0.0, invested=0.0, pl=0.0, pl_pct=None))
    out = r.feed.tick(MON)
    assert out["holdings"] == [] and out["day_change"] is None and out["day_change_pct"] is None
    r2 = Rig(tmp_path / "b", read=good(holdings=[{"symbol": "X", "name": None, "qty": 1, "avg_price": 5.0,
                                                  "price": None, "value": None, "pl": None, "pl_pct": None}],
                                       unpriced=["X"]))
    out = r2.feed.tick(MON)
    assert out["holdings"][0]["day_change"] is None and out["day_change"] is None and out["unpriced"] == ["X"]


def test_cash_error_gives_none(tmp_path):
    r = Rig(tmp_path)
    r.feed.cash_fn = lambda: 1 / 0
    assert r.feed.tick(MON)["cash"] is None


def test_feed_file_is_owner_only_and_atomic(tmp_path):
    Rig(tmp_path).feed.tick(MON)
    assert not list(app_dir(tmp_path).glob("*.tmp"))
    if sys.platform != "win32":
        assert os.stat(app_dir(tmp_path) / FEED_FILE).st_mode & 0o777 == 0o600
    json.loads((app_dir(tmp_path) / FEED_FILE).read_text(encoding="utf-8"))


def _feed(value=1600.0, cash=10.0, source="groww"):
    return {"value": value, "cash": cash, "source": source}


def test_one_row_per_session_and_a_second_call_replaces_not_duplicates(tmp_path):
    assert record_daily_value(tmp_path, _feed(1600.0), date(2026, 6, 8)) is True
    assert record_daily_value(tmp_path, _feed(1700.0), date(2026, 6, 8)) is True
    assert load_history(tmp_path, "all") == [{"date": "2026-06-08", "value": 1700.0, "cash": 10.0}]
    if sys.platform != "win32":
        assert os.stat(app_dir(tmp_path) / HISTORY_FILE).st_mode & 0o777 == 0o600


def test_not_recorded_before_15_35_or_from_a_saved_source(tmp_path):
    r = Rig(tmp_path)
    r.feed.tick(MON.replace(hour=15, minute=34))
    assert load_history(tmp_path, "all") == []
    r.feed.tick(MON.replace(hour=15, minute=35))
    assert [x["date"] for x in load_history(tmp_path, "all")] == ["2026-06-08"]
    r2 = Rig(tmp_path / "b", read=good(source="saved"))
    r2.feed.tick(MON.replace(hour=15, minute=40))
    assert load_history(tmp_path / "b", "all") == []


def test_history_ranges_cut_by_date_and_come_oldest_first(tmp_path):
    last = date(2026, 6, 8)
    for n in (400, 200, 60, 10, 0):   # written out of order on purpose
        record_daily_value(tmp_path, _feed(float(n)), last - timedelta(days=n))
    days = lambda r: [x["value"] for x in load_history(tmp_path, r)]  # noqa: E731
    assert days("all") == [400.0, 200.0, 60.0, 10.0, 0.0]
    assert days("1y") == [200.0, 60.0, 10.0, 0.0]
    assert days("3m") == [60.0, 10.0, 0.0]
    assert days("1m") == [10.0, 0.0]


def test_history_file_survives_garbage_content(tmp_path):
    app_dir(tmp_path).mkdir(exist_ok=True)
    (app_dir(tmp_path) / HISTORY_FILE).write_text("{not json", encoding="utf-8")
    assert load_history(tmp_path, "all") == []
    (app_dir(tmp_path) / HISTORY_FILE).write_text('{"a": 1}', encoding="utf-8")
    assert load_history(tmp_path, "1m") == []
    assert record_daily_value(tmp_path, _feed(), date(2026, 6, 8)) is True


@pytest.mark.parametrize("bad", [None, True, float("nan"), float("inf"), "1600"])
def test_a_missing_or_non_numeric_value_does_not_overwrite_a_good_row(tmp_path, bad):
    d = date(2026, 6, 8)
    record_daily_value(tmp_path, _feed(1600.0), d)
    assert record_daily_value(tmp_path, _feed(bad), d) is False
    assert load_history(tmp_path, "all") == [{"date": "2026-06-08", "value": 1600.0, "cash": 10.0}]


def test_bad_rows_are_dropped_and_good_rows_still_load(tmp_path):
    app_dir(tmp_path).mkdir(exist_ok=True)
    rows = [{"date": "abc", "value": 1.0}, {"date": "2026-06-08", "value": 5.0, "cash": None},
            {"date": "2026-06-09", "value": None}, {"date": "2026-06-10", "value": True}, 7]
    (app_dir(tmp_path) / HISTORY_FILE).write_text(json.dumps(rows), encoding="utf-8")
    for r in ("1m", "all"):
        assert load_history(tmp_path, r) == [{"date": "2026-06-08", "value": 5.0, "cash": None}]


# ------------------------------------------------------------------- settings, Watcher and the cli wiring

def test_app_feed_defaults_off(monkeypatch):
    from trading_agent.config import load_settings
    monkeypatch.delenv("APP_FEED", raising=False)
    monkeypatch.delenv("APP_FEED_EVERY_S", raising=False)
    s = load_settings(None)
    assert s.app_feed is False and s.app_feed_every_s == 300


def test_app_feed_env_parsing_and_minimum(monkeypatch):
    from trading_agent.config import load_settings
    monkeypatch.setenv("APP_FEED", "true")
    monkeypatch.setenv("APP_FEED_EVERY_S", "120")
    s = load_settings(None)
    assert s.app_feed is True and s.app_feed_every_s == 120
    for bad in ("59", "soon"):
        monkeypatch.setenv("APP_FEED_EVERY_S", bad)
        with pytest.raises(SystemExit):
            load_settings(None)


def test_watcher_tick_calls_the_feed_once_and_survives_its_error(settings):
    from trading_agent.watch import Watcher

    class Feed:
        def __init__(self, boom=False):
            self.boom, self.calls = boom, []

        def tick(self, now):
            self.calls.append(now)
            if self.boom:
                raise RuntimeError("feed broke")
            return {"as_of": "x"}
    ok = Feed()
    w = Watcher(settings, every=60, app_feed=ok)
    info = w.tick(force=True)
    w._app_feed_thread.join(5)
    assert len(ok.calls) == 1 and info["app_feed"] == "started"
    bad = Feed(boom=True)
    w = Watcher(settings, every=60, app_feed=bad)
    info = w.tick(force=True)   # the error stays on the feed's own thread
    w._app_feed_thread.join(5)
    assert len(bad.calls) == 1 and "in_window" in info
    w.tick(force=True)   # and the next tick starts a fresh read
    w._app_feed_thread.join(5)
    assert len(bad.calls) == 2


def test_watcher_without_a_feed_behaves_as_before(settings):
    from trading_agent.watch import Watcher
    assert "app_feed" not in Watcher(settings, every=60).tick(force=True)


def _cli_settings(settings, **over):
    import dataclasses
    return dataclasses.replace(settings, **over)


def test_cli_read_fn_keeps_only_the_error_type_for_unknown_exceptions(settings, monkeypatch):
    from trading_agent import cli, runner
    secret = "sk-SECRET-token-123"
    monkeypatch.setattr(runner, "read_groww_portfolio", lambda *a, **k: {
        "linked": True, "error": f"HTTPError: 401 for url https://x/?key={secret}"})
    out = cli._app_feed_read(settings, object())()
    assert secret not in json.dumps(out) and out["error"] == "HTTPError"
    # a deliberate, human-readable refusal text is kept
    monkeypatch.setattr(runner, "read_groww_portfolio", lambda *a, **k: {
        "linked": True, "error": "Groww is cooling down until 10:00"})
    assert cli._app_feed_read(settings, object())()["error"] == "Groww is cooling down until 10:00"
    # a read that returns good data is untouched
    monkeypatch.setattr(runner, "read_groww_portfolio", lambda *a, **k: good())
    assert cli._app_feed_read(settings, object())()["value"] == 1600.0


@pytest.mark.parametrize("fail", ["token", "exit", "other"])
def test_cli_cash_fn_returns_none_on_any_error(settings, monkeypatch, fail):
    from trading_agent import cli, groww, runner
    from trading_agent.groww import GrowwTokenUnavailable

    class FakeBroker:
        def __init__(self, token, **kw):
            pass

        def available_cash(self):
            raise RuntimeError("boom")

    def resolve(s):
        if fail == "token":
            raise GrowwTokenUnavailable("cooling down")
        if fail == "exit":
            raise SystemExit("no creds")
        return "t"
    monkeypatch.setattr(groww, "GrowwBroker", FakeBroker)
    monkeypatch.setattr(runner, "resolve_groww_token", resolve)
    assert cli._app_feed_cash(settings)() is None


def test_cli_cash_fn_returns_the_balance(settings, monkeypatch):
    from trading_agent import cli, groww, runner
    seen = {}

    class FakeBroker:
        def __init__(self, token, **kw):
            seen.update(kw, token=token)

        def available_cash(self):
            return 99.5
    monkeypatch.setattr(groww, "GrowwBroker", FakeBroker)
    monkeypatch.setattr(runner, "resolve_groww_token", lambda s: "t")
    assert cli._app_feed_cash(settings)() == 99.5 and seen["live_orders"] is False


def test_cli_trend_and_prev_close_come_from_the_free_prices(settings):
    from trading_agent import cli

    class Prices:
        def history(self, symbol, range_="2y"):
            return [{"date": f"2026-05-{d:02d}", "close": float(d)} for d in range(1, 41 - 10)] + [
                {"date": "2999-01-01", "close": 7.0}]
    trend = cli._app_feed_trend(Prices())("X")
    assert len(trend) == 30 and trend[-1] == 7.0 and trend[0] < trend[1]
    prev = cli._app_feed_prev_close(Prices(), settings.state_dir)
    assert prev("X") == 30.0
    # NSE's own close of that day wins; one far from it (a split) does not, nor another day's file, nor a damaged one
    folder = settings.state_dir / "cache" / "nse_bhav"
    folder.mkdir(parents=True)
    (folder / "2026-05-29.json").write_text(json.dumps({"X": [1, 1, 1, 29.5, 1]}))
    assert prev("X") == 30.0
    for text, want in (('{"X": [1, 1, 1, 30.4, 1]}', 30.4), ('{"X": [1, 1, 1, 60.0, 1]}', 30.0), ("{}", 30.0), ("{bad", 30.0), ("[1]", 30.0),
                       ('{"X": [1]}', 30.0)):
        (folder / "2026-05-30.json").write_text(text)
        assert prev("X") == want, text


@pytest.mark.parametrize("err", ["ReadTimeout: HTTPSConnectionPool(host='api.groww.in'): Read timed out.",
                                 "InvalidHeader: Invalid return character in Authorization: Bearer SECRETTOKEN\nx"])
def test_cli_read_fn_scrubs_any_type_prefixed_error(settings, monkeypatch, err):
    from trading_agent import cli, runner
    monkeypatch.setattr(runner, "read_groww_portfolio", lambda *a, **k: {"linked": True, "error": err})
    out = cli._app_feed_read(settings, object())()
    assert out["error"] == err.split(":")[0] and "SECRETTOKEN" not in out["error"]


def test_a_saved_source_never_asks_groww_for_cash(tmp_path):
    rig = Rig(tmp_path, read=good(source="saved"))
    calls = []
    rig.feed.cash_fn = lambda: calls.append(1) or 5.0
    feed = rig.feed.tick(MON)
    assert calls == [] and feed["cash"] is None


# ------------------------------------------------------------------- final review fixes

def test_feed_carries_window_end_and_every_s_and_failed_refreshes_them(tmp_path):
    r = Rig(tmp_path, every=300)
    out = r.feed.tick(MON)
    assert out["window_end"] == MON.replace(hour=16, minute=0).isoformat(timespec="seconds")
    assert out["every_s"] == 300
    r.settings.app_feed_every_s = 900
    r.result = {"linked": True, "error": "cool-down until 11:00"}
    nxt = MON + timedelta(days=1)   # the next trading day, before any good read
    out = r.feed.tick(nxt)
    assert out["window_end"] == nxt.replace(hour=16, minute=0).isoformat(timespec="seconds") and out["every_s"] == 900


def _saved(**over):
    """The runner's real saved-snapshot shape when the live read fails inside the window (no ``error`` key)."""
    out = good(source="saved", saved_at="2026-06-05T15:40:00+05:30", prices="yahoo (delayed)", age_trading_days=1,
               reason="ReadTimeout: HTTPSConnectionPool(host='api.groww.in'): token=FAKETOKEN123 Read timed out.")
    out.pop("at")
    out.update(over)
    return out


def test_a_saved_snapshot_after_a_failed_read_is_an_error_with_the_snapshot_age(tmp_path):
    r = Rig(tmp_path, read=_saved())
    out = r.feed.tick(MON)
    assert out["source"] == "saved" and out["error"] == "ReadTimeout"
    assert out["as_of"] == "2026-06-05T15:40:00+05:30"
    assert "FAKETOKEN123" not in (app_dir(tmp_path) / FEED_FILE).read_text(encoding="utf-8")


def test_a_saved_snapshot_keeps_a_deliberate_reason_and_now_when_saved_at_is_bad(tmp_path):
    out = Rig(tmp_path, read=_saved(reason="Groww is cooling down until 11:00", saved_at="garbage")).feed.tick(MON)
    assert out["error"] == "Groww is cooling down until 11:00" and out["as_of"] == MON.isoformat(timespec="seconds")


def test_a_holding_priced_at_zero_does_not_freeze_the_feed(tmp_path):
    zero = {"symbol": "DEAD", "name": None, "qty": 5, "avg_price": 10.0, "price": 0.0, "value": 0.0, "pl": -50.0,
            "pl_pct": -1.0}
    r = Rig(tmp_path, read=good(holdings=good()["holdings"] + [zero]))
    out = r.feed.tick(MON)
    assert out is not None and load_feed(tmp_path) == out
    assert out["holdings"][1]["day_change"] == pytest.approx(-775.0)   # (0 - 155) * 5
    assert out["day_change"] == pytest.approx(50.0 - 775.0)
    assert out["day_change_pct"] == pytest.approx((50.0 - 775.0) / (1550.0 + 775.0))
    only = Rig(tmp_path / "b", read=good(holdings=[zero]))
    only.feed.prev_close_fn = lambda s: 0.0   # no usable previous close: no day change, still no crash
    assert only.feed.tick(MON)["day_change_pct"] is None


def test_non_finite_numbers_become_null(tmp_path):
    h = dict(good()["holdings"][0], pl_pct=float("nan"), avg_price=float("inf"))
    r = Rig(tmp_path, read=good(holdings=[h], value=float("nan"), pl=float("-inf")))
    r.feed.trend_fn = lambda s: [1.0, float("nan")]
    out = r.feed.tick(MON)
    text = (app_dir(tmp_path) / FEED_FILE).read_text(encoding="utf-8")
    json.loads(text, parse_constant=lambda c: pytest.fail(f"non-standard JSON constant {c}"))
    assert out["value"] is None and out["pl"] is None
    assert out["holdings"][0]["pl_pct"] is None and out["holdings"][0]["avg_price"] is None
    assert out["holdings"][0]["trend"] == [1.0, None]


def test_trend_is_capped_at_the_last_30_closes(tmp_path):
    r = Rig(tmp_path)
    r.feed.trend_fn = lambda s: [float(i) for i in range(45)]
    assert r.feed.tick(MON)["holdings"][0]["trend"] == [float(i) for i in range(15, 45)]


def _record_open_modes(monkeypatch):
    modes = []
    real = os.open

    def spy(path, flags, mode=0o777, *a, **k):
        if flags & os.O_CREAT:
            modes.append(mode)
        return real(path, flags, mode, *a, **k)
    monkeypatch.setattr(os, "open", spy)
    return modes


def test_feed_and_history_are_created_owner_only_on_every_platform(tmp_path, monkeypatch):
    modes = _record_open_modes(monkeypatch)
    Rig(tmp_path).feed.tick(MON.replace(hour=15, minute=40))   # writes the feed and the day's history row
    assert (app_dir(tmp_path) / FEED_FILE).exists() and (app_dir(tmp_path) / HISTORY_FILE).exists()
    assert modes == [0o600, 0o600]


def test_watcher_tick_does_not_wait_for_a_slow_feed(settings):
    import threading
    import time as _time

    from trading_agent.watch import Watcher
    release, started = threading.Event(), threading.Event()

    class Slow:
        calls = 0

        def tick(self, now):
            Slow.calls += 1
            started.set()
            release.wait(10)
    w = Watcher(settings, every=60, app_feed=Slow())
    try:
        t0 = _time.monotonic()
        w.tick(force=True)
        assert started.wait(5)
        w.tick(force=True)   # the first read still hangs: no second one is started
        assert _time.monotonic() - t0 < 5 and Slow.calls == 1
    finally:
        release.set()


def _record_mkdirs(monkeypatch):
    from pathlib import Path
    modes, real = [], Path.mkdir

    def spy(self, mode=0o777, parents=False, exist_ok=False):
        modes.append((self.name, mode))
        return real(self, mode, parents, exist_ok)
    monkeypatch.setattr(Path, "mkdir", spy)
    return modes


def test_writers_create_state_app_owner_only_and_nothing_at_the_old_place(tmp_path, monkeypatch):
    modes = _record_mkdirs(monkeypatch)
    Rig(tmp_path).feed.tick(MON.replace(hour=15, minute=40))   # feed + history row
    assert ("app", 0o700) in modes
    assert sorted(p.name for p in tmp_path.iterdir()) == ["app"]
    assert sorted(p.name for p in (tmp_path / "app").iterdir()) == [FEED_FILE, HISTORY_FILE]


def test_readers_create_nothing_and_ignore_the_old_location(tmp_path):
    (tmp_path / FEED_FILE).write_text('{"value": 1}', encoding="utf-8")
    (tmp_path / HISTORY_FILE).write_text('[{"date": "2026-06-08", "value": 1}]', encoding="utf-8")
    assert load_feed(tmp_path) is None and load_history(tmp_path, "all") == []
    assert not (tmp_path / "app").exists()


def test_backup_copies_the_app_folder(tmp_path):
    from trading_agent.backup import backup_now
    Rig(tmp_path).feed.tick(MON.replace(hour=15, minute=40))
    r = backup_now(tmp_path, date(2026, 6, 8))
    assert {f"app/{FEED_FILE}", f"app/{HISTORY_FILE}"} <= set(r["files"])
    assert json.loads((tmp_path / "backups" / "20260608" / "app" / FEED_FILE).read_text(encoding="utf-8"))


# -- task 7, commit 4: no raw error text reaches the feed or the log --------------------------------------------------------
HOSTILE = ["Bad answer from https://api.example.test/v1/x?key=abc123def456 token=zzzzzzzzzz",
           "failed for user@example.test with Bearer abcdefabcdefabcdefabcdef12345",
           "GROWW_API_KEY=FAKESECRET-not-real was rejected at /home/agent/.env",
           "cannot reach 10.1.2.3 or fd7a:115c:a1e0::1 (host box.tail1234.ts.net)"]


@pytest.mark.parametrize("text", HOSTILE)
def test_an_error_without_a_type_prefix_is_cleaned_not_cut(text):
    from trading_agent.app_feed import scrub_error
    out = scrub_error(text)
    for bad in ("example.test", "abc123def456", "zzzzzzzzzz", "abcdefabcdef", "FAKESECRET", "/home/agent", "10.1.2.3",
                "fd7a:115c", "tail1234", "user@"):
        assert bad not in out, (bad, out)
    assert out.startswith("Error: ")


@pytest.mark.parametrize("status,reason", [(429, None), (None, None), (500, None), (None, "another login in progress"),
                                           (None, "unreadable cool-down file")])
def test_the_real_cool_down_sentences_survive_intact(status, reason):
    from trading_agent import groww
    from trading_agent.app_feed import scrub_error
    now, until = datetime(2026, 12, 14, 10, 0, tzinfo=IST), datetime(2026, 12, 14, 10, 30, tzinfo=IST)
    text = groww._block_message(status, until, now, groww.IN_PROGRESS if reason == "another login in progress" else reason)
    assert scrub_error(text) == text


def test_the_key_rejected_sentence_loses_only_the_variable_names():
    from trading_agent import groww
    from trading_agent.app_feed import scrub_error
    now, until = datetime(2026, 12, 14, 10, 0, tzinfo=IST), datetime(2026, 12, 14, 10, 30, tzinfo=IST)
    out = scrub_error(groww._block_message(403, until, now))
    assert out.startswith("Error: Groww rejected the API key, secret or TOTP (403 Forbidden). Check ")
    assert "GROWW_API" not in out and out.endswith("without Groww data until then.")


@pytest.mark.parametrize("text", ["Groww is not linked", "cool-down until 11:00", "read failed (ValueError)", "market closed today"])
def test_plain_short_refusal_sentences_survive_intact(text):
    from trading_agent.app_feed import scrub_error
    assert scrub_error(text) == text


def test_a_typed_error_keeps_only_its_type():
    from trading_agent.app_feed import scrub_error
    assert scrub_error("ValueError: https://x.example/?k=secret123") == "ValueError"
    assert scrub_error("trading_agent.errors.GrowwError: boom key=1") == "trading_agent.errors.GrowwError"


@pytest.mark.parametrize("text", HOSTILE)
def test_the_error_the_read_function_returns_is_cleaned_before_it_is_written(tmp_path, text):
    r = Rig(tmp_path)
    r.feed.tick(MON)
    r.result = {"linked": True, "error": text}
    out = r.feed.tick(MON + timedelta(minutes=5))
    blob = (app_dir(tmp_path) / FEED_FILE).read_text(encoding="utf-8")
    for bad in ("example.test", "abc123def456", "zzzzzzzzzz", "FAKESECRET", "/home/agent", "10.1.2.3", "tail1234", "user@"):
        assert bad not in blob and bad not in str(out["error"]), bad
    assert out["error"].startswith("Error: ")


def test_the_log_lines_of_the_feed_name_only_the_exception_type(tmp_path, caplog, monkeypatch):
    secret = "https://api.example.test/?key=TOPSECRET99"
    r = Rig(tmp_path)
    with caplog.at_level("DEBUG"):
        r.feed.cash_fn = lambda: (_ for _ in ()).throw(RuntimeError(secret))
        r.feed.prev_close_fn = lambda s: (_ for _ in ()).throw(RuntimeError(secret))
        r.feed.trend_fn = lambda s: (_ for _ in ()).throw(RuntimeError(secret))
        r.feed.tick(MON)
        import trading_agent.app_feed as af
        monkeypatch.setattr(af, "_write_private", lambda *a, **k: (_ for _ in ()).throw(OSError(secret)))
        r.feed.tick(MON + timedelta(minutes=5))
        assert record_daily_value(tmp_path, {"value": 1.0}, MON.date()) is False
    assert "TOPSECRET99" not in caplog.text and "example.test" not in caplog.text
    assert "RuntimeError" in caplog.text and "OSError" in caplog.text


# -- fix round 1: every sentence the engine's review/approve path can produce survives unchanged --------------------------------
MUST_SURVIVE = [
    # live_offers: refusals of make_offer / approve / reject (sample values filled in)
    "No such offer.", "This offer is already rejected.", "This offer is already done.",
    "Review the offer first (the final price, cash and every check), then approve it.",
    "No price for SAMPLEA right now: nothing placed.", "This offer is no longer available.",
    "AUTO_TRADE is on: approvals only work with AUTO_TRADE=false (one way to place orders, not two).",
    "GROWW_LIVE_ORDERS is off: real orders are disabled.", "Only a buy or sell of one stock becomes an offer.",
    "SAMPLEA.BO is BSE-only; Groww has no such trading symbol here.",
    "SAMPLEA.L is not an Indian (NSE) stock; this feature trades NSE stocks only.",
    "An offer to buy SAMPLEA is already open (#A1B2).", "No price for SAMPLEA right now.",
    "SAMPLEA: the budget is used up (one share is ₹10).", "SAMPLEA: the size is under one share (one share is ₹10).",
    "SAMPLEA was not bought through an approved offer: sell it in the Groww app.",
    "SAMPLEA: no shares are free to sell right now (pledged, locked or not settled).",
    "This offer was made in practice mode and approvals are now real. Wait for a new offer.",
    "This offer was made with real orders and approvals are now practice. Wait for a new offer.",
    "This offer has no mode. Wait for a new offer.",
    # live_offers: the Review checks' own texts
    "made in this mode", "AUTO_TRADE is off; practice run", "AUTO_TRADE is off; live orders are on", "no halt is set",
    "valid until 10:30 IST", "the offer has expired", "the market is open",
    "The market is closed: offers are valid only while it is open.", "After 15:15 IST no order is placed (offers are not valid then).",
    "No buys before 09:17 IST.", "10.50 now against 10.40 in the offer (0.96% moved)",
    "the price moved 3.2% (limit 2%): ask for a new offer", "₹1,000 of at most ₹20,000 per order (20% of the budget)",
    "no filter or brake blocks this buy", "₹0 at work + ₹1,000 against a budget of ₹100,000", "₹5,000 free for ₹1,000",
    "2 held through offers, selling 2", "only 0 free to sell (pledged, locked or not settled)", "5 free to sell",
    "DDPI is confirmed", "GROWW_DDPI_CONFIRMED is not set: confirm DDPI in the Groww app first",
    # the kill switch's own sentence
    "HALT is set since 14 Dec 09:00 IST (kill switch, by phone:pixel): refusing to place an approved order. Release with: "
    "python -m trading_agent kill-switch --release",
    # buy_block: bands, NSE surveillance and results blackout, promoter pledges, day brake, collar, pre-market check
    "SAMPLEA: price band 2%: liquidity can vanish in a fall; not bought", "SAMPLEA: upper circuit band hit today",
    "SAMPLEA: on NSE's Additional Surveillance Measure list (stage 2); not bought",
    "SAMPLEA: on NSE's Graded Surveillance Measure list (stage 3); not bought",
    "SAMPLEA: results due 18 Dec (within 2 trading days); no new buy before them",
    "SAMPLEA: promoters have pledged 31.2% of their shares (more than 25%); not bought",
    "SAMPLEA: promoter pledges rose 6.0 percentage points in the latest filing (more than 5); not bought",
    "SAMPLEA: on NSE's Additional Surveillance Measure list (stage 2); not bought; results due 18 Dec (within 2 trading days); no new buy before them",
    "M&M.NS: price band 5%: a fall can be hard to exit; caution",
    "day brake: the live account is down 4.2% from the previous close today: no new buys until the next session (sells and the GTT "
    "stops at Groww still act)",
    "day brake: today's fall cannot be measured (previous closes missing for 30% of the holdings' value): no new buys until it can",
    "opening collar: no buys before 09:17 IST (it is 09:05)", "opening collar: no practice buys from 09:00 to 09:17 IST (it is 09:05)",
    "pre-market check failed: Server clock, Groww login", "pre-market check has not passed today",
    # final fix wave: ordinary words that the credential rules used to catch
    "Check the basic settings", "Groww token: valid until 15:30",
]


@pytest.mark.parametrize("sentence", MUST_SURVIVE)
def test_every_engine_sentence_on_the_review_and_approve_path_survives_the_cleaner_unchanged(sentence):
    from trading_agent.app_feed import clean_text, scrub_error
    assert clean_text(sentence, limit=400) == sentence
    assert scrub_error(sentence) == sentence


def test_only_an_exception_looking_prefix_is_cut_to_its_type():
    from trading_agent.app_feed import clean_text, scrub_error
    assert scrub_error("SAMPLEA: upper circuit band hit today") == "SAMPLEA: upper circuit band hit today"
    for text, kept in (("ValueError: https://x.example/?k=1", "ValueError"), ("OSError: boom", "OSError"),
                       ("requests.exceptions.ReadTimeout: boom", "requests.exceptions.ReadTimeout"), ("trading_agent.groww.GrowwTokenUnavailable: x key=1", "trading_agent.groww.GrowwTokenUnavailable"),
                       ("KeyboardInterrupt: x", "KeyboardInterrupt"), ("SystemExit: 3", "SystemExit")):
        assert scrub_error(text) == kept
        if "." not in kept:
            assert clean_text(text) == kept


@pytest.mark.parametrize("text", HOSTILE + ["SAMPLEA: failed at https://api.example.test/x?key=abc123def456", "SAMPLEA: see /opt/trading-agent/.env",
                                            "WORD: Bearer abcdefabcdefabcdefabcdef12345 sent to 10.1.2.3"])
def test_an_ordinary_word_prefix_still_has_its_paths_hosts_and_secrets_scrubbed(text):
    from trading_agent.app_feed import clean_text
    out = clean_text(text)
    for bad in ("example.test", "abc123def456", "zzzzzzzzzz", "abcdefabcdef", "FAKESECRET", "/opt/trading-agent", "/home/agent", "10.1.2.3", "tail1234"):
        assert bad not in out, (bad, out)


# -- final fix wave: the "basic" and "name: value" rules fire only for something that looks like a credential ------------------
@pytest.mark.parametrize("text,gone", [
    ("sent Basic dXNlcjpwYXNzd29yZA== to the broker", "dXNlcjpwYXNz"),
    ("header was basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==", "QWxhZGRpbjpv"),
    ("Basic dXNlcjpwYXNzd29yZDEyMzQ1Njc4 failed", "dXNlcjpwYXNz"),
    ("auth: BASIC YWRtaW46c2VjcmV0cGFzc3dvcmQ", "YWRtaW46"),
    ("Groww token: abc123def456ghi789 rejected", "abc123def456"),
    ("token: AbCdEfGhIjKlMnOp rejected", "AbCdEfGhIjKl"),
    ("secret: 1a2b3c4d5e6f7g8h", "1a2b3c4d5e6f"),
    ("api key: Zx9Qw8Er7Ty6", "Zx9Qw8Er7Ty6"),
    ("password=hunter2hunter2", "hunter2hunter2"),
    ("token=zzzzzzzzzz", "zzzzzzzzzz"),
    ("password: letmein", "letmein"),
    ("secret: swordfish", "swordfish"),
    ("authorization: Basic dXNlcjpwYXNz", "dXNlcjpwYXNz"),
])
def test_a_credential_looking_value_is_still_hidden(text, gone):
    from trading_agent.app_feed import clean_text
    assert gone not in clean_text(text, limit=400)


@pytest.mark.parametrize("sentence", [
    "Check the basic settings", "basic settings are fine", "Basic rules apply", "the basic internationalization setup",
    "Basic information is missing", "a basic characteristics table", "Groww token: valid until 15:30", "Groww token: expired",
    "token: refreshed at 09:15", "API key: missing", "key: not set",
])
def test_ordinary_words_after_basic_or_a_credential_name_survive(sentence):
    from trading_agent.app_feed import clean_text
    assert clean_text(sentence, limit=400) == sentence
