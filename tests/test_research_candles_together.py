"""The second candle test's own arithmetic, on made-up prices (no NSE file is read here)."""
import random
import statistics

import pytest
from tests.test_research_candles import OK, _days, _share, _steady

from trading_agent import research_candles as rc
from trading_agent import research_candles_together as ct


# -- the numbers -----------------------------------------------------------------------------------------------------
def test_the_numbers_are_the_approved_rules():
    text = " ".join(open(ct.PREREGISTRATION, encoding="utf-8").read().split())
    for needle in ("stretch: 5 sessions", "stretch: 3 sessions", "at least 50% of its range", "at most 30% of the first one's",
                   "at most 25% of the range", "on any of the 4 sessions before", "each of the 5 sessions before it",
                   "11 good bars before the stretch", "hit rate at least **52%**", "t at least **3.0**", "**120** months",
                   "**0.805%**", "20 nearest on **two** moves"):
        assert needle in text, needle
    assert (ct.AGREE, ct.THREE, ct.LONG_BODY, ct.STAR_BODY, ct.SMALL_SHADOW) == (5, 3, 0.5, 0.3, 0.25)
    assert (ct.REPEAT, ct.GOOD_SESSIONS_BEFORE, ct.PASS_T, ct.PASS_HIT, ct.MIN_MONTHS, ct.COST) == (4, 5, 3.0, 0.52, 120, 0.00805)
    assert [(p[1], p[2], p[3]) for p in ct.PATTERNS] == [(5, -1, 1)] * 2 + [(5, 1, -1)] * 2 + [(3, -1, 1)] * 2 + [(3, 1, -1)] * 2


# -- the shapes ------------------------------------------------------------------------------------------------------
RED, STAR, GREEN = (100, 101, 89, 90), (90, 92, 88, 91), (91, 99, 90, 98)
S1, S2, S3 = (90, 95, 89, 94), (92, 98, 91, 97), (95, 101, 94, 100)


@pytest.mark.parametrize("bars,expected", [
    ((RED, STAR, GREEN), {4}),
    (((100, 101, 80, 96), STAR, GREEN), set()),              # the red body is short of half its range
    ((RED, (90, 94.5, 88, 94), GREEN), set()),               # the star's body is too big
    ((RED, (95, 97, 94, 96), GREEN), set()),                 # the star's body is above the middle of the red one
    ((RED, STAR, (90, 96, 89, 95)), set()),                  # the green one stops at the middle
    ((RED, STAR, (91, 110, 90, 98)), set()),                 # the green body is short of half its range
    ((RED, (90, 90, 90, 90), GREEN), {4}),
    ((S1, S2, S3), {5}),
    ((S1, (94, 98, 93, 97), S3), {5}),                       # opening on the edge of the body before is inside it
    ((S1, (94.5, 98, 93.5, 97), S3), set()),                   # a gap up is not
    ((S1, S2, (95, 98, 94, 96.5)), set()),                   # the third closes no higher
    ((S1, S2, (95, 104, 94.5, 100)), set()),                 # too long an upper shadow
])
def test_three_candle_patterns_are_picked_and_near_misses_are_not(bars, expected):
    assert ct.three_candles(*bars) == expected
    upside_down = [(200 - o, 200 - lo, 200 - h, 200 - c) for o, h, lo, c in bars]
    assert ct.three_candles(*upside_down) == {n + 2 for n in expected}


def test_signals_that_agree_must_differ_and_one_must_be_today():
    no, ham, doji = frozenset(), frozenset({"hammer"}), frozenset({"doji"})
    engulf, star = frozenset({"bullish engulfing"}), frozenset({"shooting star"})
    assert ct.agreeing([ham, no, no, no, engulf]) == {0}
    assert ct.agreeing([ham, no, doji, no, engulf]) == {0, 1}
    assert ct.agreeing([no, no, no, no, ham | engulf]) == {0}                   # two on one candle count as two
    assert ct.agreeing([ham, no, no, no, ham]) == set()                          # the same one twice does not
    assert ct.agreeing([ham, engulf, doji, no, no]) == set()                     # none today
    assert ct.agreeing([star, no, no, no, doji]) == {2}
    assert ct.agreeing([ham, no, no, no, star]) == set()                         # they disagree
    assert ct.agreeing([ham, star, no, no, doji]) == {0, 2}                      # the move before decides which


# -- one share -------------------------------------------------------------------------------------------------------
def _scaled(bars, start):
    return [tuple(x * start / bars[0][0] for x in b) for b in bars]


def test_a_pattern_needs_its_move_before_and_enough_good_bars():
    star = _scaled((RED, STAR, GREEN), 85.0)
    down, up = _steady(13, -0.01), _steady(13, 0.01)
    assert ct.Marks(_share([*down, *star])).met[15] == {4}
    assert ct.Marks(_share([*up, *star])).met[15] == set()                       # after a rise it is not a morning star
    assert ct.Marks(_share([*down[:11], *star])).met[13] == {4}                  # exactly 11 bars before the stretch
    assert ct.Marks(_share([*down[:10], *star])).met[12] == set()
    assert ct.Marks(_share([*down[:11], None, down[11], *star])).met[14] == set()   # no trade 4 sessions before
    assert ct.Marks(_share([*down[:9], None, *down[9:12], *star])).met[14] == {4}   # older holes are fine


def test_the_two_moves_are_the_ones_before_and_during_the_stretch():
    bars = [(100 + i, 101 + i, 99 + i, 100.0 + i) for i in range(20)]
    s = _share(bars)
    for j in range(12):
        s.f[j] = 0.9                                                             # a dividend counts as return
    assert ct.moves(s, 19, ct.AGREE) == (pytest.approx(114 / (104 * 0.9) - 1), pytest.approx(119 / 114 - 1))
    assert ct.moves(s, 19, ct.THREE) == (pytest.approx(116 / (106 * 0.9) - 1), pytest.approx(119 / 116 - 1))


def test_the_same_pattern_again_within_four_sessions_is_a_repeat():
    m = ct.Marks(_share(_steady(30, 0.01)))
    m.met = [frozenset({0}) if j in (15, 19, 24) else frozenset() for j in range(30)]
    assert m.repeats(19, 0) and not m.repeats(24, 0) and not m.repeats(15, 0) and not m.repeats(19, 1)


def test_equal_moves_share_the_average_rank():
    assert ct.ranks({"a": 3.0, "b": 1.0, "c": 3.0, "d": 9.0}) == {"b": 0, "a": 1.5, "c": 1.5, "d": 3}


# -- one group on one day --------------------------------------------------------------------------------------------
def _day(plain=26):
    """One morning star, and plain shares whose moves before and during are ever further from its own."""
    star = _scaled((RED, STAR, GREEN), 85.0)
    shares = {"STAR": _share([*_steady(13, -0.01), *star, *_steady(8, 0.02, star[-1][3])])}
    for i in range(plain):
        a = _steady(13, -0.0099 + 0.0001 * i)
        b = _steady(3, -0.021 + 0.0004 * i, a[-1][3])
        shares[f"P{i:02d}"] = _share([*a, *b, *_steady(8, 0.001 * (i + 1), b[-1][3])])
    return shares


def _marks(shares):
    return {k: ct.Marks(s) for k, s in shares.items()}


def test_a_signal_is_compared_with_the_twenty_nearest_on_both_moves():
    shares = _day()
    got = ct.day_signals(_marks(shares), sorted(shares), 15, 40)
    assert [(x["symbol"], x["pattern"]) for x in got["signals"]] == [("STAR", 4)]
    before = ct.ranks({k: ct.moves(s, 15, 3)[0] for k, s in shares.items()})
    during = ct.ranks({k: ct.moves(s, 15, 3)[1] for k, s in shares.items()})
    near = sorted((abs(before[k] - before["STAR"]) + abs(during[k] - during["STAR"]), k) for k in shares if k != "STAR")[:20]
    mean = statistics.fmean((1 + 0.001 * (int(k[1:]) + 1)) ** 5 - 1 for _, k in near)
    hit, excess = got["signals"][0][5]
    assert hit and excess == pytest.approx(1.02 ** 5 - 1 - mean, abs=0.02)       # the clip takes the star's own top off
    assert got["repeats"] == got["locked"] == got["uncompared"] == 0


def test_what_cannot_be_compared_traded_or_is_a_repeat_is_left_out_and_counted():
    shares = _day(plain=19)
    assert ct.day_signals(_marks(shares), sorted(shares), 15, 40)["uncompared"] == 1
    shares = _day(plain=20)
    p = shares["P03"]
    p.o[15] = p.c[15] * 1.0001
    p.h[15], p.lo[15] = p.c[15] * 1.01, p.c[15] * 0.99                           # a doji on the day: not a comparison
    assert ct.day_signals(_marks(shares), sorted(shares), 15, 40)["uncompared"] == 1
    shares = _day()
    s = shares["STAR"]
    s.o[16] = s.h[16] = s.lo[16] = s.c[16] = 80.0
    got = ct.day_signals(_marks(shares), sorted(shares), 15, 40)
    assert got["signals"] == [] and got["locked"] == 1
    marks = _marks(_day())
    marks["STAR"].met[13] = frozenset({4})
    got = ct.day_signals(marks, sorted(marks), 15, 40)
    assert got["signals"] == [] and got["repeats"] == 1


# -- a whole made-up market ------------------------------------------------------------------------------------------
def _market(carry=0.0, planted=0.0, seed=7, n_days=620, shares=140):
    """``carry``: the share of the last 3 days' move that comes again the next day (no candle effect).
    ``planted``: the daily drift for 5 sessions after a hammer that comes within 4 sessions of a bullish engulfing."""
    rng = random.Random(seed)
    out = {}
    for i in range(shares):
        bars, seen, push = [], [], 0
        for _ in range(n_days):
            p = bars[-1][3] if bars else 100.0
            drift = (carry * (p / bars[-4][3] - 1) if len(bars) > 3 else 0.0) + (planted if push else 0.0)
            o = p * (1 + rng.gauss(0, 0.004))
            c = o * (1 + rng.gauss(drift, 0.012))
            bars.append((o, max(o, c) * (1 + rng.expovariate(150)), min(o, c) * (1 - rng.expovariate(150)), c))
            push = max(0, push - 1)
            if planted:
                prev = {"open": bars[-2][0], "close": bars[-2][3]} if len(bars) > 1 else None
                seen.append(set(rc.classify_candle(dict(zip(("open", "high", "low", "close"), bars[-1])), prev)))
                near = set().union(*seen[-5:])
                if {"hammer", "bullish engulfing"} <= near and seen[-1] & {"hammer", "bullish engulfing"}:
                    push = 5
        out[f"S{i:03d}"] = _share(bars, value=1e7 * (shares - i))
    return _days(n_days), out


@pytest.fixture
def small(monkeypatch):
    monkeypatch.setattr(ct, "CALLS_FROM", "2020-08-01")
    monkeypatch.setattr(ct, "GATE_YEARS", range(2021, 2022))
    monkeypatch.setattr(ct, "MIN_MONTHS", 15)


def test_pure_chance_passes_nothing_and_a_planted_edge_is_found(small):
    days, shares = _market()
    out = ct.run(days, shares, set(), OK)
    assert out["gate"]["passed"] and len(out["patterns"]) == 8 and out["repeats"] > 0
    assert not any(p["candidate"] for p in out["patterns"])
    days, shares = _market(planted=0.012)
    out = ct.run(days, shares, set(), OK)
    two = out["patterns"][0]
    assert two["name"] == "two bullish signals" and two["candidate"] and two["hit"] > 0.55
    text = ct.format_result(out)
    assert "CANDIDATE" in text and "too few to say" in text and "again on sessions after 24 Dec 2026" in text and text.isascii()


@pytest.mark.parametrize("carry", [0.15, -0.15])
def test_a_plain_three_day_rise_is_not_credited_to_three_white_soldiers(carry):
    against_all, excess = [], []
    for seed in (11, 12):
        _, shares = _market(carry=carry, seed=seed, n_days=500, shares=400)
        marks, names = _marks(shares), sorted(shares)
        for d in range(30, 490):
            for x in ct.day_signals(marks, names, d, 500)["signals"]:
                if x["pattern"] in (5, 7):                                       # the crows are the same thing upside down
                    sign = ct.PATTERNS[x["pattern"]][3]
                    against_all.append(sign * x["against_all"])
                    excess.append(sign * x[5][1])
    seen = statistics.fmean(against_all)
    assert len(excess) > 150 and seen * carry > 0 and abs(seen) > 0.006          # it is there against all shares
    assert abs(statistics.fmean(excess)) < abs(seen) / 2


def test_nothing_after_the_pattern_day_can_change_what_is_picked():
    _, shares = _market(n_days=80, shares=60)
    names, picked = sorted(shares), {}
    for later in (False, True):
        if later:
            for s in shares.values():
                for j in range(61, 80):
                    s.o[j], s.h[j], s.lo[j], s.c[j] = 200.0 + j, 260.0 + j, 150.0 - j, 220.0 - j
        marks = _marks(shares)
        picked[later] = [(x["symbol"], x["pattern"]) for d in range(56, 61) for x in ct.day_signals(marks, names, d, 80)["signals"]]
    assert picked[False] and picked[False] == picked[True]


def test_a_failed_gate_shows_no_result(small):
    days, shares = _market(n_days=300, shares=60)
    out = ct.run(days, shares, set(), {**OK, "split_read": 9})
    assert list(out) == ["gate"]
    text = ct.format_result(out)
    assert text.count("[FAIL]") >= 1 and "no result is shown" in text and "bullish" not in text


def test_a_candidate_needs_three_point_zero_and_the_other_rules():
    steady = [0.010, 0.012, 0.008, 0.011, 0.009, 0.010] * 21

    def rows(monthly, hits=11):
        return [(f"{2008 + i // 12}-{i % 12 + 1:02d}", j < hits, x) for i, x in enumerate(monthly) for j in range(20)]
    good = ct.verdict(rc.measure(rows(steady), 1))
    assert good["candidate"] and good["matters"]
    assert not ct.verdict({**good, "t": 2.9})["candidate"] and ct.verdict({**good, "t": 3.0})["candidate"]
    assert not ct.verdict(rc.measure(rows(steady, hits=10), 1))["candidate"]
    assert not ct.verdict(rc.measure(rows(steady), -1))["candidate"]
    assert not ct.verdict(rc.measure(rows(steady[:119]), 1))["candidate"]
    assert not ct.verdict({**good, "thirds": [0.01, -0.001, 0.02]})["candidate"]
    small = ct.verdict(rc.measure(rows([x / 2 for x in steady]), 1))
    assert small["candidate"] and not small["matters"]


def test_the_run_saves_its_result_and_refuses_a_second_run(small, monkeypatch, tmp_path, capsys):
    days, shares = _market(n_days=300, shares=60)
    monkeypatch.setattr(ct, "GATE_YEARS", range(2020, 2021))
    monkeypatch.setattr(ct, "load", lambda folder: (days, shares, {"funds": set()}, dict(OK)))
    (tmp_path / "candles_result.json").write_text("{}")                          # the first test's own result
    assert ct.main(["x", str(tmp_path)]) == 0
    shown = capsys.readouterr().out
    assert "CANDLE SIGNALS TOGETHER" in shown and (tmp_path / "candles_together_result.txt").read_text() in shown
    assert ct.main(["x", str(tmp_path)]) == 2 and "run once" in capsys.readouterr().out
    monkeypatch.setattr(ct, "load", lambda folder: None)
    assert ct.main(["x", str(tmp_path / "nowhere")]) == 1
