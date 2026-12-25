"""The 3-month outlook test's own arithmetic, on made-up prices (no NSE file is read here)."""
import json
from datetime import date, timedelta

import pytest

from trading_agent import research_outlook as ro
from trading_agent.research_india import build_series


def _days(n):
    out, d = [], date(2020, 1, 1)
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d += timedelta(days=1)
    return out


def test_the_columns_match_the_india_tests_series_bar_for_bar():
    days = _days(12)
    files = {d: [{"symbol": "OLD" if i < 4 else "NEW", "close": 100.0 + i if i < 6 else 52.0 + i, "volume": 10.0, "value": 5.0,
                  "isin": "INE1"},
                 {"symbol": "FUND", "close": 10.0, "volume": 1.0, "value": 1.0, "isin": "INF9"}] for i, d in enumerate(days)}
    del files[days[8]][0]                                   # a day the share did not trade
    actions = {"splits": {"NEW": [(days[6], 2.0)]}, "dividends": {"NEW": [(days[9], 2.0), (days[3], 90.0)]},
               "split_records": [("NEW", days[6])]}
    rename = lambda s, d: "NEW" if s == "OLD" else s   # noqa: E731
    series, info = build_series(days, files, rename, actions)
    cols, mine = ro.build_columns(days, files.get, rename, actions)
    assert mine == info and info["funds"] == {"FUND"} and info["dividends_skipped"] == 1
    assert [days[k] for k in cols["NEW"].k] == [b["date"] for b in series["NEW"]]
    assert list(cols["NEW"].adj) == pytest.approx([b["adj_close"] for b in series["NEW"]], rel=1e-12)
    assert list(cols["NEW"].raw) == [b["raw_close"] for b in series["NEW"]]
    assert cols["NEW"].cum[-1] == 55.0


def _market(n_days=420, shares=120):
    """Share i gains a steady i/40 of a percent a day, so last year's winners are next quarter's too; share 0 stops trading."""
    days = _days(n_days)
    cols = {}
    for i in range(shares):
        c = ro.Cols()
        for k in range(n_days if i else 330):
            price = 100.0 * (1 + (i - 60) / 40000.0) ** k * (1 + 0.01 * ((k * 7 + i) % 5 - 2) / 5)
            c.k.append(k)
            c.raw.append(price)
            c.adj.append(price)
            c.val.append(1e7 * (shares - i))                # share 0 trades the most
        c.cum = ro.array("d", ro.accumulate(c.val, initial=0.0))
        cols[f"S{i:03d}"] = c
    return days, cols


def test_groups_ranking_and_outcomes_on_a_market_where_the_past_repeats():
    days, cols = _market()
    t = 320
    groups = ro.groups_at(cols, sorted(cols), t)
    assert groups["Large"][0] == "S000" and len(groups["Large"]) == 100 and len(groups["Mid"]) == 20
    assert groups["Small"] == [] and groups[ro.SMALLER] == []
    rows = ro.rank_group(cols, groups["Large"], t)
    assert rows[0]["symbol"] >= "S090" and rows[-1]["symbol"] <= "S009"          # fast risers first, fast fallers last
    assert ro.stats_at(cols["S050"], 200)["ret_12_1"] is None                    # not a year of bars yet: not ranked
    r, stopped = ro.outcome(cols["S000"], t)
    assert stopped and r == pytest.approx((cols["S000"].adj[329] / cols["S000"].adj[320]) * 0.7 - 1)
    assert ro.outcome(cols["S099"], t)[1] is False
    m = ro.month_result(cols, rows, t)
    assert m["n"] == 100 and m["calls"] == 20 and m["stopped"] == 1
    assert m["better_hits"] == 20 and m["worse_hits"] == 20 and m["better_excess"] > 0 > m["worse_excess"]
    assert m["better_rose"] == 20 and m["worse_fell"] == 20


def _months(better, worse, hits=11):
    return [{"calls": 20, "better_excess": b, "worse_excess": w, "better_hits": hits, "worse_hits": hits, "better_rose": 12,
             "worse_fell": 9, "trend_better": [10, 6, b], "trend_worse": [0, 0, None]} for b, w in zip(better, worse)]


def test_a_side_passes_only_with_the_hit_rate_the_t_and_every_third():
    steady = [0.02, 0.03, 0.01, 0.02, 0.03, 0.02, 0.01, 0.03, 0.02] * 4
    months = _months(steady, [-x for x in steady])
    assert ro.side(months, "better")["passes"] and ro.side(months, "worse")["passes"]
    assert ro.side(months, "better")["hit"] == 0.55 and ro.side(months, "better")["trend"]["hit"] == 0.6
    assert ro.side(months, "worse")["trend"] == {"calls": 0, "hit": None, "excess": None}
    assert not ro.side(_months(steady, steady), "worse")["passes"]                         # the wrong sign
    assert not ro.side(_months(steady, steady, hits=10), "better")["passes"]               # right only half the time
    late = [-0.01] * 12 + steady[:24]
    assert not ro.side(_months(late, late), "better")["passes"]                            # one third went the other way
    noisy = [0.5, -0.49] * 18
    assert not ro.side(_months(noisy, noisy), "better")["passes"]                          # an average with no t behind it


def test_the_gate_stops_the_run_before_any_measure(monkeypatch):
    days, cols = _market()
    actions = {"splits": {}, "dividends": {}, "split_records": [], "split_rows": 10, "split_read": 9}
    monkeypatch.setattr(ro, "CALLS_FROM", days[300])
    out = ro.run(days, cols, set(), actions)
    assert out["gate"]["passed"] is False and "groups" not in out and "FAILED" in ro.format_result(out)
    monkeypatch.setattr(ro, "GATE_YEARS", range(2020, 2021))
    monkeypatch.setattr(ro, "GROUPS", (("Large", 0, 100),))
    actions["split_read"] = 10
    out = ro.run(days, cols, set(), actions)
    assert out["gate"]["passed"] and out["months"] == 3 and out["groups"]["Large"]["months"] == 3
    assert out["groups"]["Large"]["better"]["hit"] == 1.0 and out["split_like_unrecorded"] == 0
    assert "Large    better" in ro.format_result(out)


# -- the phone's outlook, by the same code -------------------------------------------------------------------------
def test_todays_lists_carry_the_tested_hit_rate_and_a_failed_group_shows_none(tmp_path):
    from datetime import datetime, timezone

    from trading_agent import outlook
    days, cols = _market()
    doc = outlook.lists(days, cols, set())
    large, mid = doc["groups"]["Large"], doc["groups"]["Mid"]
    assert large["ranked"] == 100 and large["better"] == [] and large["worse"] == []      # Large failed its test: no list
    assert large["tested"] == {"better": None, "worse": None}
    assert mid["ranked"] == 19 and mid["better"] == []                                    # too few to rank: no list either
    assert doc["fell_hard"] is False and -0.15 < doc["market_3m"] < 0.15
    outlook.TESTED["Large"] = {"better": 0.6, "worse": 0.6}
    try:
        large = outlook.lists(days, cols, set())["groups"]["Large"]
        assert len(large["better"]) == 20 and large["better"][0]["symbol"] >= "S090" and large["worse"][0]["symbol"] <= "S009"
        assert large["better"][0]["price"] == cols[large["better"][0]["symbol"]].raw[-1]
        now = datetime(2021, 6, 1, tzinfo=timezone.utc)
        early = days[:340]                                                               # the month's calls are saved...
        cut = {s: _cut(c, 340) for s, c in cols.items()}
        first = outlook.keep_score(tmp_path / "calls.json", early, cut, set(), now)
        assert first[0]["score"] is None and first[0]["date"] == early[ro.month_starts(early)[-1]]
        later = outlook.keep_score(tmp_path / "calls.json", days, cols, set(), now)      # ...and marked once 63 sessions passed
        scored = [m for m in later if m["date"] == first[0]["date"]][0]["score"]["Large"]
        assert scored["better"] == [20, 20] and scored["worse"] == [20, 20]
    finally:
        outlook.TESTED["Large"] = {"better": None, "worse": None}


def _cut(c, n):
    out = ro.Cols()
    m = min(n, len(c.k))
    out.k, out.raw, out.adj, out.val = c.k[:m], c.raw[:m], c.adj[:m], c.val[:m]
    out.cum = ro.array("d", ro.accumulate(out.val, initial=0.0))
    return out


def test_the_days_asked_for_leave_today_out_until_its_file_is_published():
    from datetime import datetime

    from trading_agent import outlook
    from trading_agent.timezones import IST
    assert outlook.wanted_days(datetime(2026, 12, 23, 19, 0, tzinfo=IST))[-1] == "2026-12-22"
    days = outlook.wanted_days(datetime(2026, 12, 23, 19, 30, tzinfo=IST))
    assert days[-1] == "2026-12-23" and len(days) == 432 and days == sorted(days) and "2026-12-20" not in days


def test_a_failed_outlook_is_asked_for_again_in_an_hour_not_on_every_pass(tmp_path, monkeypatch):
    from datetime import datetime, timedelta
    from types import SimpleNamespace

    from trading_agent import app_views, outlook
    from trading_agent.timezones import IST
    tries = []
    monkeypatch.setattr(outlook, "build", lambda *a, **k: tries.append(1) or (_ for _ in ()).throw(ConnectionError("down")))
    settings = SimpleNamespace(state_dir=tmp_path, app_outlook=True)
    now = [datetime(2026, 12, 23, 20, 0, tzinfo=IST)]
    v = app_views.Views(settings, SimpleNamespace(names=None, _held_symbols=lambda: set()), clock=lambda: now[0])
    v._spawn = lambda fn: fn()
    read = lambda: __import__("json").loads((tmp_path / "app" / "outlook.json").read_text())   # noqa: E731
    for minute in range(0, 59, 5):
        now[0] = datetime(2026, 12, 23, 20, minute, tzinfo=IST)
        v.write_outlook()
    assert len(tries) == 1 and read()["pending"] is True
    now[0] += timedelta(minutes=10)
    v.write_outlook()
    assert len(tries) == 2
    settings.app_outlook = False
    v.write_outlook()
    assert read()["off"] is True and len(tries) == 2


# -- the outlook's news: the real NewsService, a made-up feed and a made-up local model ---------------------------------
def _news_rig(tmp_path, monkeypatch, shares, *, news_tagger="auto", local=True, feeds=None, slow_s=0.0):
    """Views over a real NewsService whose feed and local model are made up. Returns (views, clock, labelled, tick)."""
    from datetime import datetime, timedelta
    from types import SimpleNamespace

    from trading_agent import app_views, news, outlook
    from trading_agent.timezones import IST
    now = [datetime(2026, 12, 23, 20, 0, tzinfo=IST)]
    tick = [0.0]
    labelled: list[str] = []

    class Local(news._Tagger):
        def __init__(self, *a, **k):
            self.name = "ollama:made-up"

        def available(self):
            return local

        def _batch(self, batch):
            tick[0] += slow_s                                    # a slow model, without waiting for one
            labelled.extend(i["id"] for i in batch)
            return {i["id"]: {"sentiment": "negative" if "bad" in i["title"] else "positive", "event": "other", "confidence": "high"}
                    for i in batch}
    monkeypatch.setattr(news, "OllamaTagger", Local)
    monkeypatch.setattr(news, "ClaudeTagger", lambda *a, **k: pytest.fail("the outlook's news asked for Claude"))
    monkeypatch.setattr("trading_agent.agent.make_client", lambda *a, **k: pytest.fail("the outlook's news made a Claude client"))
    monkeypatch.setattr(app_views.time, "monotonic", lambda: tick[0])
    settings = SimpleNamespace(state_dir=tmp_path, app_outlook=True, news_tagger=news_tagger, ollama_url="http://127.0.0.1:1",
                               ollama_model="made-up", news_claude_model="made-up")
    svc = news.NewsService(settings)
    at = (now[0] - timedelta(days=1)).isoformat()
    default = lambda sym: [{"id": f"{sym}-1", "title": f"{sym} bad news", "published": at, "source": "Made Up", "link": ""},   # noqa: E731
                           {"id": f"{sym}-2", "title": f"{sym} worse bad news", "published": at, "source": "Made Up", "link": ""}]
    svc.feed.fetch_company = lambda sym, name=None: ((feeds or {}).get(sym, default(sym)), [])
    row = lambda s: {"symbol": s, "price": 10.0, "ret_6m": 0.1, "ret_12_1": 0.2, "jump": None}   # noqa: E731
    half = len(shares) // 2
    monkeypatch.setattr(outlook, "build", lambda *a, **k: {"prices_as_of": "2026-12-23", "groups": {
        "Mid": {"ranked": 100, "tested": outlook.TESTED["Mid"], "better": [row(s) for s in shares[:half]],
                "worse": [row(s) for s in shares[half:]]}}})
    monkeypatch.setattr(app_views, "OUTLOOK_NEWS_SHARES", len(shares))
    app = SimpleNamespace(names=None, _held_symbols=lambda: set(), news=svc)
    v = app_views.Views(settings, app, clock=lambda: now[0])
    v._spawn = lambda fn: fn()
    return v, now, labelled, tick


def _outlook_mid(tmp_path):
    return json.loads((tmp_path / "app" / "outlook.json").read_text(encoding="utf-8"))["groups"]["Mid"]


def test_a_slow_local_model_labels_share_after_share_and_the_rest_next_round(tmp_path, monkeypatch):
    from datetime import timedelta

    from trading_agent import app_views
    shares = [f"CO{i:02d}" for i in range(24)]
    v, now, labelled, tick = _news_rig(tmp_path, monkeypatch, shares, slow_s=30.0)     # 30 s a share, 120 s a round
    v.write_outlook()                                                                  # the lists, and the first round behind them
    first = {i.split("-")[0] for i in labelled}
    assert len(first) == 5, "one round labels every share its time allows, not one"
    rounds = 1
    while len({i.split("-")[0] for i in labelled}) < 24 and rounds < 12:
        now[0] += timedelta(seconds=app_views.OUTLOOK_NEWS_ROUND_S)
        v.write_outlook()
        rounds += 1
    assert {i.split("-")[0] for i in labelled} == set(shares) and rounds == 5          # 5, 5, 5, 5, 4
    assert len(labelled) == len(set(labelled)) == 48                                   # no headline is labelled twice
    now[0] += timedelta(seconds=app_views.OUTLOOK_NEWS_ROUND_S)
    v.write_outlook()                                                                  # the answer of the last round reaches the file
    mid = _outlook_mid(tmp_path)
    assert all(r["news"] == {"good": 0, "bad": 2, "latest": r["news"]["latest"], "latest_tone": "negative"}
               for r in mid["better"] + mid["worse"])
    assert all(r["news_against"] is True for r in mid["better"]) and all(r["news_against"] is None for r in mid["worse"])
    before = len(labelled)
    now[0] += timedelta(seconds=app_views.OUTLOOK_NEWS_ROUND_S)
    v.write_outlook()
    assert len(labelled) == before                                                     # fresh shares are not read again


@pytest.mark.parametrize("local", [True, False])
def test_news_tagger_claude_never_makes_the_outlook_call_claude(tmp_path, monkeypatch, local):
    from datetime import timedelta

    from trading_agent import app_views
    v, now, labelled, _ = _news_rig(tmp_path, monkeypatch, ["UPCO", "DOWNCO"], news_tagger="claude", local=local)
    v.write_outlook()
    now[0] += timedelta(seconds=app_views.OUTLOOK_NEWS_ROUND_S)
    v.write_outlook()
    up = _outlook_mid(tmp_path)["better"][0]
    if local:                                                # the local model labelled them
        assert len(labelled) == 4 and up["news"]["bad"] == 2 and up["news_against"] is True
    else:                                                    # no local model: saved labels only, and there are none
        assert labelled == [] and up["news"] == {"good": 0, "bad": 0, "latest": up["news"]["latest"], "latest_tone": "neutral"}
        assert up["news_against"] is None


def test_the_weeks_news_is_counted_and_an_old_or_undated_headline_is_not(tmp_path, monkeypatch):
    from datetime import timedelta

    from trading_agent import app_views
    feeds = {}
    v, now, _, _ = _news_rig(tmp_path, monkeypatch, ["UPCO", "QUIET", "DOWNCO", "OLDCO"], feeds=feeds)
    at = lambda days: (now[0] - timedelta(days=days)).isoformat()   # noqa: E731
    item = lambda i, title, when: {"id": i, "title": title, "published": when, "source": "Made Up", "link": ""}   # noqa: E731
    feeds.update({"UPCO": [item("u1", "Auditor resigns: bad", at(1)), item("u2", "Probe widens: bad", at(2)), item("u3", "Wins order", at(3)),
                           item("u4", "Old good news", at(30)), item("u5", "Undated good news", "not a date")],
                  "QUIET": [], "DOWNCO": [item("d1", "Record profit", at(1)), item("d2", "Big order", at(1))],
                  "OLDCO": [item("o1", "Long ago", at(40))]})
    v.write_outlook()
    now[0] += timedelta(seconds=app_views.OUTLOOK_NEWS_ROUND_S)
    v.write_outlook()
    mid = _outlook_mid(tmp_path)
    up, quiet, down, old = mid["better"][0], mid["better"][1], mid["worse"][0], mid["worse"][1]
    assert up["news"] == {"good": 1, "bad": 2, "latest": "Auditor resigns: bad", "latest_tone": "negative"}
    assert up["news_against"] is True                                 # mostly bad news on a "better" call
    assert quiet["news"] is None and quiet["news_against"] is None    # no headline: nothing is said
    assert down["news_against"] is True                               # mostly good news on a "worse" call
    assert old["news"] is None                                        # nothing from the last 7 days


def test_a_news_source_outage_keeps_the_old_note_and_is_tried_again_next_round(tmp_path, monkeypatch):
    from datetime import timedelta

    from trading_agent import app_views
    v, now, _, _ = _news_rig(tmp_path, monkeypatch, ["UPCO", "DOWNCO"])
    svc = v.app.news
    working = svc.feed.fetch_company
    asked: list[str] = []
    down = [False]

    def fetch(sym, name=None):
        asked.append(sym)
        return ([], ["Google News (%s): ConnectionError: down" % sym]) if down[0] else working(sym, name)
    svc.feed.fetch_company = fetch

    def round_():
        now[0] += timedelta(seconds=app_views.OUTLOOK_NEWS_ROUND_S)
        asked.clear()
        v.write_outlook()
        return sorted(asked)
    v.write_outlook()
    round_()                                                    # the first notes are in the file
    note = _outlook_mid(tmp_path)["better"][0]["news"]
    assert note["bad"] == 2
    assert round_() == []                                       # fresh: not read again for six hours

    now[0] += timedelta(seconds=app_views.OUTLOOK_NEWS_FRESH_S)   # due again, and the source is down
    down[0] = True
    assert round_() == ["DOWNCO", "UPCO"]
    assert round_() == ["DOWNCO", "UPCO"]                       # not marked as read: tried again the very next round
    assert _outlook_mid(tmp_path)["better"][0]["news"] == note  # and the note it had is still shown

    down[0] = False                                             # the source is back
    assert round_() == ["DOWNCO", "UPCO"]
    assert round_() == []                                       # read, so fresh again
    assert _outlook_mid(tmp_path)["better"][0]["news"] == note
