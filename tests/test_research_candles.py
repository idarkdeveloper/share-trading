"""The candle pattern test's own arithmetic, on made-up prices (no NSE file is read here)."""
import random
from array import array
from datetime import date, timedelta
from itertools import accumulate

import pytest

from trading_agent import research_candles as rc
from trading_agent import research_india as ri
from trading_agent import research_outlook as ro
from trading_agent.costs import IndianDeliveryCosts

OK = {"splits": {}, "dividends": {}, "split_records": [], "split_rows": 10, "split_read": 10}


def _days(n, start=date(2020, 1, 1)):
    out, d = [], start
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d += timedelta(days=1)
    return out


def _share(bars, first=0, value=1e7):
    """A share from [(open, high, low, close)], one bar a session (None: no trade)."""
    s = rc.Share()
    for i, b in enumerate(bars):
        if b is None:
            continue
        s.k.append(first + i)
        s.gk.append(first + i)
        for col, x in zip((s.o, s.h, s.lo, s.c, s.f), (*b, 1.0)):
            col.append(x)
    s.cum = array("d", accumulate([value] * len(s.k), initial=0.0))
    return s


def _steady(n, step, start=100.0):
    """Full-bodied bars that each open at the last close: a marubozu, which the test does not count as a pattern."""
    out, p = [], start
    for _ in range(n):
        q = p * (1 + step)
        out.append((p, max(p, q), min(p, q), q))
        p = q
    return out


# -- the numbers -----------------------------------------------------------------------------------------------------
def test_the_numbers_are_the_approved_rules():
    text = " ".join(open(rc.PREREGISTRATION, encoding="utf-8").read().split())
    for needle in ("**1 Oct 2007**", "hit rate at least **52%**", "t at least **2.7**", "**0.805%**", "**20 other shares**",
                   "fewer than 120 counted months", "fewer than 10 signals", "at least **99.5%**", "at least **90%** of signals",
                   "(10 bars)", "**close of session `d + 5`**", "1 and 20 sessions after", "within 21 sessions", "(1 lag,"):
        assert needle in text, needle
    assert (rc.CALLS_FROM, rc.PASS_HIT, rc.PASS_T, rc.COMPARED_WITH) == ("2007-10-01", 0.52, 2.7, 20)
    assert (rc.MIN_MONTHS, rc.MIN_SIGNALS_A_MONTH, rc.GATE_GOOD_BARS, rc.GATE_COMPARED) == (120, 10, 0.995, 0.90)
    assert (rc.MOVE_BARS, rc.HORIZON, rc.INFO_HORIZONS, rc.STOPPED_AFTER, rc.NW_LAGS) == (10, 5, (1, 20), 21, 1)
    assert rc.COST == pytest.approx(IndianDeliveryCosts().round_trip_bps(25_000) / 10_000, abs=5e-6)
    assert [(p[1], p[2], p[3]) for p in rc.PATTERNS] == [("bullish engulfing", -1, 1), ("hammer", -1, 1), ("doji", -1, 1),
                                                         ("bearish engulfing", 1, -1), ("shooting star", 1, -1), ("doji", 1, -1)]


# -- reading ---------------------------------------------------------------------------------------------------------
def test_both_file_formats_give_the_outlook_tests_rows_with_whole_candles():
    old = ("SYMBOL,SERIES,OPEN,HIGH,LOW,CLOSE,LAST,PREVCLOSE,TOTTRDQTY,TOTTRDVAL,TIMESTAMP,TOTALTRADES,ISIN,\n"
           "AAA,EQ,10,12,9,11,11,10,100,1100,1-JAN-2016,5,INE1,\nBBB,BE,10,12,9,11,11,10,100,1100,1-JAN-2016,5,INE2,\n"
           "CCC,EQ,,12,9,11,11,10,100,1100,1-JAN-2016,5,INE3,\nDDD,EQ,1,1,1,x,1,1,1,1,1-JAN-2016,5,INE4,\n")
    new = ("ISIN,TckrSymb,SctySrs,OpnPric,HghPric,LwPric,ClsPric,TtlTradgVol,TtlTrfVal\n"
           "INE1,AAA,EQ,10,12,9,11,100,1100\nINE2,BBB,BE,10,12,9,11,100,1100\n")
    for text, udiff, base in ((old, False, ri.parse_bhav(old)), (new, True, ri.parse_udiff(new))):
        rows = rc.parse_day(text, udiff)
        assert rows[0] == {"symbol": "AAA", "open": 10.0, "high": 12.0, "low": 9.0, "close": 11.0, "value": 1100.0, "isin": "INE1"}
        assert [(r["symbol"], r["close"], r["value"], r["isin"]) for r in rows] == \
            [(r["symbol"], r["close"], r["value"], r["isin"]) for r in base]
    assert rc.parse_day(old, False)[1]["open"] == 0.0      # a missing open: a broken bar


@pytest.mark.parametrize("bar,good", [((10, 12, 9, 11), True), ((10, 10, 10, 10), True), ((0, 12, 9, 11), False),
                                      ((13, 12, 9, 11), False), ((10, 12, 9, 8), False), ((10, 9, 12, 11), False)])
def test_a_broken_bar_is_told_from_a_good_one(bar, good):
    assert rc.is_good(*bar) is good


def test_whole_candles_are_adjusted_as_the_outlook_test_adjusts_closes():
    days = _days(12)
    files = {}
    for i, d in enumerate(days):
        c = 100.0 + i if i < 6 else 52.0 + i
        files[d] = [{"symbol": "OLD" if i < 4 else "NEW", "open": c - 1, "high": c + 2, "low": c - 3, "close": c, "value": 5.0, "isin": "INE1"}]
    files[days[7]][0]["high"] = 1.0                        # broken: counted for the size groups, never read as a candle
    files[days[8]] = []
    actions = {**OK, "splits": {"NEW": [(days[6], 2.0)]}, "dividends": {"NEW": [(days[9], 2.0), (days[3], 90.0)]}}
    rename = lambda s, d: "NEW" if s == "OLD" else s   # noqa: E731
    cols, info = ro.build_columns(days, files.get, rename, actions)
    shares, mine = rc.build_shares(days, files.get, rename, actions)
    s, c = shares["NEW"], cols["NEW"]
    assert mine == info and mine["dividends_skipped"] == 1
    assert s.k == c.k and s.cum == c.cum and list(s.gk) == [k for k in c.k if k != 7]
    adj = [a for k, a in zip(c.k, c.adj) if k != 7]
    assert [x * f for x, f in zip(s.c, s.f)] == pytest.approx(adj, rel=1e-12)
    assert (s.o[0], s.h[0], s.lo[0], s.c[0]) == (49.5, 51.0, 48.5, 50.0)      # split in two, whole candle


# -- the patterns ----------------------------------------------------------------------------------------------------
DOWN, UP = _steady(12, -0.01), _steady(12, 0.01)
LAST_DOWN, LAST_UP = DOWN[-1][3], UP[-1][3]


@pytest.mark.parametrize("before,bar,shape", [
    (DOWN, (LAST_DOWN - 0.1, LAST_DOWN + 2.2, LAST_DOWN - 0.4, LAST_DOWN + 1.5), "bullish engulfing"),
    (DOWN, (90.0, 90.52, 88.0, 90.5), "hammer"),
    (DOWN, (90.0, 91.0, 89.0, 90.1), "doji"),
    (UP, (LAST_UP + 0.1, LAST_UP + 0.5, LAST_UP - 2.2, LAST_UP - 1.5), "bearish engulfing"),
    (UP, (110.5, 112.5, 109.98, 110.0), "shooting star"),
    (UP, (110.0, 111.0, 109.0, 110.1), "doji")])
def test_each_hand_drawn_pattern_is_read_with_the_move_before_it(before, bar, shape):
    shapes, move = rc.candle_at(_share([*before, bar]), 12)
    assert shapes == [shape] and (move < 0) is (before is DOWN)
    assert move == pytest.approx(before[11][3] / before[1][3] - 1)              # ten bars, ending the day before


def test_a_share_without_enough_bars_or_without_yesterday_is_not_read():
    doji = (90.0, 91.0, 89.0, 90.1)
    assert rc.candle_at(_share([*DOWN[:11], doji]), 11) is not None
    assert rc.candle_at(_share([*DOWN[:10], doji]), 10) is None                 # ten bars before it, not eleven
    assert rc.candle_at(_share([*DOWN, None, doji]), 13) is None                # no trade the day before
    assert rc.candle_at(_share([*DOWN, None]), 12) is None


# -- the outcome -----------------------------------------------------------------------------------------------------
def test_the_outcome_runs_from_the_next_open_to_the_fifth_close():
    bars = [(100 + i, 103 + i, 99 + i, 101 + i) for i in range(40)]
    assert rc.outcome(_share(bars), 10, 5, 40) == (pytest.approx(116 / 111 - 1), False)
    assert rc.outcome(_share(bars), 10, 1, 40) == (pytest.approx(112 / 111 - 1), False)
    s = _share(bars)
    for j in range(13):
        s.f[j] = 0.9                                      # a dividend inside the week counts as return
    assert rc.outcome(s, 10, 5, 40)[0] == pytest.approx(116 / (111 * 0.9) - 1)


def test_a_share_that_stops_trading_takes_the_haircut_only_when_it_is_known_to_have_stopped():
    bars = [(100 + i, 103 + i, 99 + i, 101 + i) for i in range(14)]             # last trade on session 13
    r = 114 / 111 - 1
    assert rc.outcome(_share(bars), 10, 5, 60) == (pytest.approx((1 + r) * 0.7 - 1), True)
    assert rc.outcome(_share(bars), 10, 5, 30) == (pytest.approx(r), False)     # the data ends too soon to say
    back = [*bars, *[None] * 10, (90, 91, 89, 90)]
    assert rc.outcome(_share(back), 10, 5, 60) == (pytest.approx(r), False)     # it came back within 21 sessions
    assert rc.outcome(_share(bars), 8, 5, 60)[1] is False                       # it traded on the last day: sold there


def test_a_locked_or_missing_next_day_cannot_be_traded():
    s = _share([(10, 11, 9, 10), (12, 12, 12, 12), None, (10, 11, 9, 10)])
    assert [rc.could_trade(s, d) for d in (0, 1, 2, 3, 4)] == [True, False, False, True, False]


# -- the comparison --------------------------------------------------------------------------------------------------
def _day(extra=0):
    """One hammer after a fall and 25 + extra plain shares, each falling a little faster than the last one."""
    shares = {"HAM": _share([*DOWN, (90.0, 90.52, 88.0, 90.5), *_steady(8, 0.02, 90.5)])}
    for i in range(25 + extra):
        shares[f"P{i:02d}"] = _share([*_steady(13, -0.0100 - 0.0001 * (i + 1)), *_steady(8, 0.001 * (i + 1), 80.0)])
    return shares


def test_a_signal_is_compared_with_the_twenty_nearest_moves():
    shares = _day()
    got = rc.day_signals(shares, sorted(shares), 12, 40)
    assert len(got["signals"]) == 1 and got["locked"] == got["uncompared"] == got["haircuts"] == 0
    x = got["signals"][0]
    assert (x["symbol"], x["pattern"], x["rose"]) == ("HAM", 1, True)
    mean = sum((1 + 0.001 * (i + 1)) ** 5 - 1 for i in range(20)) / 20                # P00 to P19, not P20 to P24
    assert x[5] == (True, pytest.approx(1.02 ** 5 - 1 - mean, abs=1e-3))        # abs: the 1% clip at the top
    early = rc.day_signals(shares, sorted(shares), 12, 30)["signals"][0]
    assert 20 in x and 20 not in early and early[5] == x[5]                    # 20 sessions are not there yet


def test_too_few_plain_shares_or_a_locked_day_leave_the_signal_out():
    shares = _day()
    few = [*sorted(shares)[:1], *sorted(shares)[1:20]]
    got = rc.day_signals(shares, few, 12, 40)
    assert got["signals"] == [] and got["uncompared"] == 1
    ham = shares["HAM"]
    ham.o[13] = ham.h[13] = ham.lo[13] = ham.c[13] = 95.0
    got = rc.day_signals(shares, sorted(shares), 12, 40)
    assert got["signals"] == [] and got["locked"] == 1


def test_a_share_with_any_pattern_is_never_a_comparison():
    shares = _day(extra=-5)                                                    # exactly 20 plain shares
    assert len(rc.day_signals(shares, sorted(shares), 12, 40)["signals"]) == 1
    p = shares["P03"]
    p.o[12], p.h[12], p.lo[12], p.c[12] = 80.0, 81.0, 79.0, 80.05              # one becomes a doji
    assert rc.day_signals(shares, sorted(shares), 12, 40)["uncompared"] == 2


# -- a whole made-up market ------------------------------------------------------------------------------------------
def _market(planted=0.0, seed=7, n_days=620, shares=140):
    """Chance prices. ``planted``: the daily drift, for 5 sessions, after a hammer that follows a fall."""
    rng = random.Random(seed)
    out = {}
    for i in range(shares):
        bars, p, push = [], 100.0, 0
        for _ in range(n_days):
            o = p * (1 + rng.gauss(0, 0.004))
            c = o * (1 + rng.gauss(planted if push else 0.0, 0.012))
            h, lo = max(o, c) * (1 + rng.expovariate(150)), min(o, c) * (1 - rng.expovariate(150))
            push = max(0, push - 1)
            bars.append((o, h, lo, c))
            if planted and len(bars) > 12 and bars[-2][3] < bars[-12][3] and \
                    "hammer" in rc.classify_candle({"open": o, "high": h, "low": lo, "close": c}):
                push = 5
            p = c
        out[f"S{i:03d}"] = _share(bars, value=1e7 * (shares - i))
    return _days(n_days), out


@pytest.fixture
def small(monkeypatch):
    monkeypatch.setattr(rc, "CALLS_FROM", "2020-08-01")
    monkeypatch.setattr(rc, "GATE_YEARS", range(2021, 2022))
    monkeypatch.setattr(rc, "MIN_MONTHS", 15)


def test_pure_chance_passes_nothing_and_a_planted_edge_is_found(small):
    days, shares = _market()
    out = rc.run(days, shares, set(), OK)
    assert out["gate"]["passed"] and len(out["patterns"]) == 6
    assert all(p["enough"] and p["signals"] > 300 for p in out["patterns"])
    assert not any(p["real"] or p["worth"] for p in out["patterns"])
    days, shares = _market(planted=0.006)
    found = {p["name"]: p for p in rc.run(days, shares, set(), OK)["patterns"]}
    ham = found.pop("hammer after a fall")
    assert ham["real"] and ham["worth"] and ham["hit"] > 0.6 and 0.015 < ham["excess"] < 0.04
    # a pattern days after the hammer catches the tail of its drift; none comes near paying the cost
    assert not any(p["worth"] for p in found.values()) and all(abs(p["excess"]) < 0.005 for p in found.values())
    text = rc.format_result(rc.run(days, shares, set(), OK))
    assert "REAL, WORTH ACTING ON" in text and text.isascii()


def test_nothing_after_the_pattern_day_can_change_what_is_picked():
    _, shares = _market(n_days=80, shares=40)
    names, d = sorted(shares), 60
    before = {s: rc.candle_at(shares[s], d) for s in names}
    picked = [(x["symbol"], x["pattern"]) for x in rc.day_signals(shares, names, d, 80)["signals"]]
    assert picked
    for s in shares.values():                                                  # every later price doubled and reshaped
        for j in range(d + 1, 80):
            s.o[j], s.h[j], s.lo[j], s.c[j] = 200.0 + j, 260.0 + j, 150.0 - j, 220.0 - j
    assert {s: rc.candle_at(shares[s], d) for s in names} == before
    assert [(x["symbol"], x["pattern"]) for x in rc.day_signals(shares, names, d, 80)["signals"]] == picked


@pytest.mark.parametrize("breakage", ["files", "ratio", "bars", "compared"])
def test_each_gate_stops_the_run_with_no_result(small, monkeypatch, breakage):
    days, shares = _market(n_days=300, shares=60)
    monkeypatch.setattr(rc, "GATE_YEARS", range(2020, 2021))
    actions = dict(OK)
    if breakage == "files":
        monkeypatch.setattr(rc, "GATE_YEARS", range(2019, 2020))
    elif breakage == "ratio":
        actions["split_read"] = 9
    elif breakage == "bars":
        for s in shares.values():
            for col in (s.gk, s.o, s.h, s.lo, s.c, s.f):
                del col[200]
    else:
        monkeypatch.setattr(rc, "COMPARED_WITH", 59)
    out = rc.run(days, shares, set(), actions)
    assert list(out) == ["gate"] and out["gate"]["passed"] is False
    text = rc.format_result(out)
    assert text.count("[FAIL]") == 1 and "no result is shown" in text and "right" not in text


# -- the verdict -----------------------------------------------------------------------------------------------------
def _rows(monthly, hit_every=20, hits=11, start=2008):
    out = []
    for i, x in enumerate(monthly):
        month = f"{start + i // 12}-{i % 12 + 1:02d}"
        out += [(month, j < hits, x) for j in range(hit_every)]
    return out


def test_a_pattern_is_real_only_with_the_hit_rate_the_t_every_third_and_enough_months():
    steady = [0.010, 0.012, 0.008, 0.011, 0.009, 0.010] * 21                    # 126 months
    up = rc.verdict(rc.measure(_rows(steady), 1))
    assert up["real"] and up["worth"] and up["hit"] == 0.55 and up["months"] == 126
    assert rc.verdict(rc.measure(_rows([-x for x in steady]), -1))["worth"]
    assert not rc.verdict(rc.measure(_rows(steady), -1))["real"]                # the wrong way
    small = rc.verdict(rc.measure(_rows([x / 2 for x in steady]), 1))
    assert small["real"] and not small["worth"]                                 # 0.5% does not pay 0.805%
    assert not rc.verdict(rc.measure(_rows(steady, hits=10), 1))["real"]
    assert not rc.verdict(rc.measure(_rows([-0.001] * 42 + steady[:84]), 1))["real"]    # one third went the other way
    assert not rc.verdict(rc.measure(_rows([0.5, 0.5, 0.5, -0.45, -0.45, -0.45] * 21), 1))["real"]              # no t behind it
    few = rc.verdict(rc.measure(_rows(steady[:119]), 1))
    assert not few["enough"] and not few["real"]
    thin = rc.measure(_rows(steady, hit_every=9, hits=5), 1)
    assert thin["months"] == 0 and thin["signals"] == 126 * 9 and not rc.verdict(thin)["real"]


# -- the one real run's own steps, on a made-up folder ---------------------------------------------------------------
def test_the_run_reads_the_folder_saves_its_result_and_refuses_a_second_run(small, monkeypatch, tmp_path, capsys):
    from trading_agent import index_history, nse
    days, shares = _market(n_days=300, shares=60)
    monkeypatch.setattr(rc, "GATE_YEARS", range(2020, 2021))
    monkeypatch.setattr(ri, "UDIFF_FROM", days[150])
    monkeypatch.setattr(index_history, "load_symbol_changes", lambda session: [])
    monkeypatch.setattr(nse, "NSEClient", lambda: None)
    monkeypatch.setattr(ri, "fetch_actions", lambda *a, **k: [])
    monkeypatch.setattr(ri, "parse_actions", lambda rows: dict(OK))
    (tmp_path / "bhav").mkdir()
    (tmp_path / "result.json").write_text("{}")                                # the outlook test's own result
    for i, d in enumerate(days):
        new = i >= 150
        head = ("TckrSymb,SctySrs,OpnPric,HghPric,LwPric,ClsPric,TtlTradgVol,TtlTrfVal,ISIN" if new else
                "SYMBOL,SERIES,OPEN,HIGH,LOW,CLOSE,TOTTRDQTY,TOTTRDVAL,ISIN")
        rows = [f"{n},EQ,{s.o[i]!r},{s.h[i]!r},{s.lo[i]!r},{s.c[i]!r},10,{1e7!r},INE1" for n, s in shares.items()]
        (tmp_path / "bhav" / (f"{d}.udiff.csv" if new else f"{d}.csv")).write_text("\n".join([head, *rows]))
    assert rc.main(["x", str(tmp_path)]) == 0
    shown = capsys.readouterr().out
    assert "THE CANDLE PATTERN TEST" in shown and (tmp_path / "candles_result.txt").read_text() in shown
    assert rc.main(["x", str(tmp_path)]) == 2 and "run once" in capsys.readouterr().out
    assert rc.main(["x", str(tmp_path / "nowhere")]) == 1
