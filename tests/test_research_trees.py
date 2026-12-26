"""The tree-model test's own arithmetic, on made-up prices (no NSE file is read here)."""
import math
import os
import random
import subprocess
import sys
from datetime import date, timedelta
from pathlib import Path

import pytest

from trading_agent import research_outlook as ro
from trading_agent import research_trees as rt
from trading_agent.bulletin import rsi
from trading_agent.research_candles import Share

os.environ.setdefault("OMP_NUM_THREADS", "1")   # before the library loads: side-by-side test workers otherwise fight for the cores
ROOT = Path(__file__).resolve().parents[1]
OK = {"split_read": 100, "split_rows": 100, "split_records": [], "splits": {}, "dividends": {}}


def _days(n):
    out, d = [], date(2007, 1, 1)
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d += timedelta(days=1)
    return out


def _add(cols, shares, name, closes, values, rng):
    """One share from its closes: opens at the last close, shadows by chance."""
    c, s = ro.Cols(), Share()
    before = closes[0]
    for k, (price, value) in enumerate(zip(closes, values)):
        c.k.append(k)
        c.raw.append(price)
        c.adj.append(price)
        c.val.append(value)
        s.gk.append(k)
        s.o.append(before)
        s.h.append(max(before, price) * (1 + rng.random() * 0.006))
        s.lo.append(min(before, price) * (1 - rng.random() * 0.006))
        s.c.append(price)
        s.f.append(1.0)
        before = price
    c.cum = ro.array("d", ro.accumulate(c.val, initial=0.0))
    s.k, s.cum = c.k, c.cum
    cols[name], shares[name] = c, s


def _market(edge=0.0, seed=1, n_days=1500, count=250):
    """Chance prices. In the 5 sessions before each month a share moves up or down and trades much more or much less, each by
    a toss of its own. With an ``edge``, the share then drifts up when the two agree and down when they do not: either one
    alone says nothing."""
    rng, days = random.Random(seed), _days(n_days)
    starts = ro.month_starts(days)
    cols, shares = {}, {}
    for i in range(count):
        drift, push, busy = [0.0] * n_days, [0.0] * n_days, [1.0] * n_days
        for t in starts[1:]:
            up, more = rng.choice((-1, 1)), rng.choice((-1, 1))
            for k in range(max(0, t - 5), t):
                push[k], busy[k] = 0.012 * up, 3.0 if more > 0 else 1 / 3
            for k in range(t + 1, min(n_days, t + 21)):
                drift[k] = edge * up * more
        price, closes = 100.0, []
        for k in range(n_days):
            price *= math.exp(rng.gauss(0, 0.012) + drift[k] + push[k])
            closes.append(price)
        _add(cols, shares, f"S{i:03d}", closes, [1e7 * (count + 50 - i) * x for x in busy], rng)
    return days, cols, shares


@pytest.fixture
def small(monkeypatch):
    """The same rules over a shorter history: 2008 onwards to learn from, 2010 onwards judged."""
    monkeypatch.setattr(rt, "CALLS_FROM", "2008-02-01")
    monkeypatch.setattr(rt, "YEARS", range(2010, 2013))
    monkeypatch.setattr(ro, "GATE_YEARS", range(2008, 2012))
    monkeypatch.setattr(rt, "GATE_ROWS", 3_000)
    monkeypatch.setattr(rt, "IMPORTANCE_REPEATS", 1)
    monkeypatch.setattr(ro, "GROUPS", (("Large", 0, 60), ("Mid", 60, 120), ("Small", 120, 185)))


def test_the_numbers_are_the_approved_documents():
    text = (ROOT / rt.PREREGISTRATION).read_text(encoding="utf-8")
    for name, value in rt.SETTINGS.items():
        assert f"`{name}={value}`" in text
    assert rt.LIBRARY == "1.10.0" and f"scikit-learn=={rt.LIBRARY}" in text and f"scikit-learn=={rt.LIBRARY}" in (
        ROOT / "requirements-dev.txt").read_text()
    assert "scikit-learn" not in (ROOT / "requirements.txt").read_text()
    assert len(rt.INPUTS) == 23 and len(rt.PRICE_INPUTS) == 13 and len(rt.CANDLE_INPUTS) == 9 and "## The inputs (23, fixed)" in text
    assert (rt.YEARS[0], rt.YEARS[-1]) == (2011, 2026) and "from **2011** to **2026**" in text
    assert (rt.CALLS_FROM, ro.HORIZON, rt.EMBARGO, ro.MIN_RANKED, ro.FIFTH, ro.NW_LAGS) == ("2007-10-01", 63, 21, 50, 5, 3)
    assert (rt.PASS_HIT, rt.OWN_T, rt.PASS_T) == (0.52, 2.0, 2.7) and rt.WITH_RANKING == ("Mid", "Small", "Smaller")
    assert (rt.GATE_INPUTS, rt.GATE_ROWS, rt.GATE_GOOD_BARS, ro.GATE_MONTHS_RANKED) == (0.95, 12_000, 0.995, 0.95)


def test_places_run_from_0_to_1_share_ties_and_leave_empty_ones_empty():
    got = rt.standing([5.0, None, 1.0, 5.0, 9.0])
    assert math.isnan(got[1]) and [got[2], got[0], got[3], got[4]] == [0.0, 0.5, 0.5, 1.0]
    assert rt.standing([7.0]) == [0.5] and math.isnan(rt.standing([None])[0])


def test_the_inputs_by_hand():
    closes = [100.0 + (k % 7) + k * 0.1 for k in range(300)]
    cols, shares = {}, {}
    _add(cols, shares, "A", closes, [2.0] * 300, random.Random(1))
    c, s, t = cols["A"], shares["A"], 290
    got = dict(zip(rt.PRICE_INPUTS, rt.price_inputs(c, rsi(closes), t)))
    last = closes[289]
    assert got["12-1 momentum"] == pytest.approx(closes[268] / closes[37] - 1) == ro.stats_at(c, t)["ret_12_1"]
    assert got["21-bar return"] == pytest.approx(last / closes[268] - 1) and got["63-bar return"] == pytest.approx(last / closes[226] - 1)
    assert got["5-bar return"] == pytest.approx(last / closes[284] - 1)
    assert got["below the 52-week high"] == pytest.approx(last / max(closes[38:290]) - 1) and last <= max(closes[38:290])
    assert got["against the 200-bar average"] == pytest.approx(last / (sum(closes[90:290]) / 200) - 1)
    assert got["largest day in 21 bars"] == pytest.approx(max(closes[j] / closes[j - 1] - 1 for j in range(269, 290)))
    assert got["traded value"] == pytest.approx(2.0) and got["traded value, 5 against 60"] == pytest.approx(1.0)
    assert got["RSI 14"] == pytest.approx(rsi(closes[:290])[-1]) and None not in got.values()
    # open, high, low, close; the last five: a plain fall, a bullish engulfing, a doji, a shooting star, a plain rise
    drawn = [(100, 101, 98.9, 100), (100, 100.2, 95, 101 - 0.9), (99.2, 99.4, 98, 98.2), (98, 100.4, 97.8, 100.2), (100, 102, 98, 100.1),
             (100, 105, 99.9, 101), (101, 104, 100, 103)]
    for j, bar in enumerate(drawn):
        s.o[283 + j], s.h[283 + j], s.lo[283 + j], s.c[283 + j] = bar
    got = dict(zip(rt.CANDLE_INPUTS, rt.candle_inputs(s, t)))
    assert (got["bullish engulfing"], got["bearish engulfing"], got["shooting star"], got["doji"]) == (1, 0, 1, 1)
    assert (got["last body"], got["last upper shadow"], got["last lower shadow"]) == pytest.approx((0.5, 0.25, 0.25))
    assert got["10-bar move before"] == pytest.approx(101 / s.c[278] - 1)
    s.h[289] = s.lo[289] = s.o[289] = s.c[289]                                    # one single price: no shape to measure
    assert rt.candle_inputs(s, t)[5:8] == [None] * 3
    assert rt.candle_inputs(s, 5) == [None] * 5 + rt.candle_inputs(s, 5)[5:8] + [None]    # too few bars


def test_no_fit_learns_from_a_month_that_reaches_the_year_it_predicts():
    days = _days(2600)
    starts = ro.month_starts(days)
    for year in range(2009, 2016):
        first = next(k for k, d in enumerate(days) if d >= f"{year}-01-01")
        got = rt.training_months(starts, first)
        assert got and max(got) + 63 + 21 <= first < starts[len(got)] + 63 + 21     # none too late, none left out


def test_nothing_on_or_after_the_month_start_changes_an_input_or_a_score():
    days, cols, shares = _market(n_days=800, count=80)
    names, strength = sorted(cols), {s: rsi(list(cols[s].adj)) for s in cols}
    t = [x for x in ro.month_starts(days) if x > 640][0]
    before, _ = rt.group_inputs(cols, shares, strength, names, 1, t)
    learn = [x for x in ro.month_starts(days) if 260 < x and x + 84 <= t]

    def scores():
        rows, target = [], []
        for m in learn:
            rows += rt.group_inputs(cols, shares, {s: rsi(list(cols[s].adj)) for s in cols}, names, 1, m)[0]
            target += rt.standing([ro.outcome(cols[s], m)[0] for s in names])
        return rt.fit(rows, target).predict(rt.group_inputs(cols, shares, strength, names, 1, t)[0]).tolist()
    first = scores()
    rng = random.Random(9)
    for s in names:
        for k in range(t, len(days)):
            f = 0.5 + rng.random()
            cols[s].adj[k] *= f
            for col in (shares[s].o, shares[s].h, shares[s].lo, shares[s].c):
                col[k] *= f
            cols[s].cum[k + 1] += 1e9 * f
    after, _ = rt.group_inputs(cols, shares, {s: rsi(list(cols[s].adj)) for s in cols}, names, 1, t)
    assert after == before or all(a == b or (math.isnan(a) and math.isnan(b)) for x, y in zip(after, before) for a, b in zip(x, y))
    assert scores() == first and len(set(first)) > 10


def test_an_edge_that_needs_two_inputs_together_is_found_by_the_model_and_missed_by_the_ranking(small):
    r = rt.run(*_market(edge=0.006), set(), OK)
    assert r["gate"]["passed"], rt.format_result(r)
    for g in rt.GROUPS:
        for which, sign in (("better", 1), ("worse", -1)):
            s = r["groups"][g][which]
            assert s["hit"] > 0.6 and s["against"]["excess"] > 0.02 and sign * s["excess"] > 0.01
            assert abs(s["ranking"]["excess"]) < abs(s["excess"]) / 2 and s["ranking"]["hit"] < 0.58 < s["hit"]
    assert not r["candles"]["adds"]                                               # the edge is not in the candles
    top = sorted(r["importance"], key=lambda k: -r["importance"][k])[:4]
    assert "traded value, 5 against 60" in top
    text = rt.format_result(r)                                                    # 31 months: one side may miss the bar by chance
    assert text.count(" WINS") >= 6 and "do not add anything to this model" in text and "scikit" not in text


def test_pure_chance_wins_nothing(small):
    r = rt.run(*_market(edge=0.0, seed=5), set(), OK)
    assert r["gate"]["passed"] and not any(r["groups"][g][w]["wins"] for g in rt.GROUPS for w in ("better", "worse"))
    assert not r["candles"]["adds"] and " WINS" not in rt.format_result(r)


def test_a_failed_gate_fits_no_model_and_shows_no_result(small, monkeypatch):
    monkeypatch.setattr(rt, "GATE_ROWS", 10**6)
    monkeypatch.setattr(rt, "fit", lambda *a: pytest.fail("a model was fitted before the gate passed"))
    r = rt.run(*_market(n_days=1100, count=130), set(), OK)
    assert list(r) == ["gate"] and "no model was fitted" in rt.format_result(r) and "right" not in rt.format_result(r)


def _months(better, worse, hits=12):
    return [{"month": f"{2011 + i // 12}-{i % 12 + 1:02d}", "calls": 20, "better_excess": b, "worse_excess": w, "better_hits": hits,
             "worse_hits": hits, "better_rose": 0, "worse_fell": 0, "trend_better": [0, 0, None], "trend_worse": [0, 0, None]}
            for i, (b, w) in enumerate(zip(better, worse))]


def test_the_verdicts_follow_the_pass_rules():
    wave = [0.001 * ((i * 7) % 5 - 2) for i in range(60)]
    flat = _months(wave, [-x for x in wave])
    good = _months([0.02 + 2 * x for x in wave], [-0.02 - 2 * x for x in wave])
    for which in ("better", "worse"):
        assert rt.verdict("Mid", which, good, flat)["wins"] and rt.verdict("Large", which, good, good)["wins"]
        assert not rt.verdict("Mid", which, good, good)["wins"]                   # as good as the ranking is not enough
        assert rt.verdict("Mid", which, good, flat)["against"]["excess"] == pytest.approx(0.02, abs=1e-3)
        assert not rt.verdict("Mid", which, flat, good)["wins"]
        assert not rt.verdict("Mid", which, _months([0.02 + x for x in wave], [-0.02 - x for x in wave], hits=10), flat)["wins"]
    fades = [0.03] * 20 + [0.03] * 20 + [-0.001] * 20
    late = _months([a + b for a, b in zip(fades, wave)], [0.0] * 60)
    assert not rt.verdict("Mid", "better", late, flat)["wins"] and not rt.verdict("Large", "better", late, flat)["wins"]   # one third fails
    c = rt.candle_verdict({"Mid": good, "Small": good, "Smaller": good[30:]}, {"Mid": flat, "Small": flat, "Smaller": flat[30:]})
    assert c["adds"] and c["months"] == 60 and c["excess"] == pytest.approx(0.04, abs=2e-3)
    assert not rt.candle_verdict({g: good for g in rt.WITH_RANKING}, {g: good for g in rt.WITH_RANKING})["adds"]


def test_it_refuses_a_second_run_and_another_library_version(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(rt, "library_version", lambda: "1.9.0")
    assert rt.main(["x", str(tmp_path)]) == 1 and "needs scikit-learn 1.10.0 (found: 1.9.0)" in capsys.readouterr().out
    (tmp_path / "trees_result.json").write_text("{}")
    assert rt.main(["x", str(tmp_path)]) == 2 and "run once" in capsys.readouterr().out


def test_the_run_saves_its_result(small, tmp_path, monkeypatch, capsys):
    from trading_agent import research_candles as rc
    days, cols, shares = _market(n_days=1100, count=130)
    monkeypatch.setattr(rt, "GATE_ROWS", 1_000)
    monkeypatch.setattr(rt, "YEARS", range(2010, 2011))
    monkeypatch.setattr(ro, "GATE_YEARS", range(2008, 2011))
    monkeypatch.setattr(ro, "GROUPS", (("Large", 0, 55), ("Mid", 55, 110), ("Small", 110, 130)))
    monkeypatch.setattr(ro, "GATE_MONTHS_RANKED", 0.0)

    at = {d: k for k, d in enumerate(days)}

    def read_day(day):
        k = at[day]
        return [{"symbol": s, "open": x.o[k], "high": x.h[k], "low": x.lo[k], "close": x.c[k], "value": cols[s].val[k], "isin": "INE"}
                for s, x in shares.items()]
    monkeypatch.setattr(rc, "read_folder", lambda folder: (days, read_day, lambda s, d: s, OK))
    assert rt.main(["x", str(tmp_path)]) == 0
    out = capsys.readouterr().out
    assert (tmp_path / "trees_result.json").exists() and (tmp_path / "trees_result.txt").read_text(encoding="utf-8") in out
    assert "scikit-learn 1.10.0" in out and "Small 35, Smaller 35" in out                    # a group with too few shares is skipped, and counted


def test_importing_the_test_does_not_load_the_library():
    code = "import sys, trading_agent.research_trees; print([m for m in ('sklearn', 'scipy') if m in sys.modules])"
    assert subprocess.run([sys.executable, "-c", code], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip() == "[]"
    assert '"research_trees"' not in (ROOT / "trading_agent" / "app_bridge.py").read_text(encoding="utf-8")
