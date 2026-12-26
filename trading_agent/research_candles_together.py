"""The second pre-registered candle test (docs/research/preregistered-candles-together-2026-12-26.md): do two or three
candle signals together say more than one?

The data, size groups, outcome, haircut and measures are the first test's (``research_candles``). New here are the eight
patterns, and a comparison that must have made the same move during the pattern as well as before it.

A forecast test: no portfolio and no tax, and nothing here can reach a broker.
Run once: ``python -m trading_agent.research_candles_together <data folder>``.
"""
from __future__ import annotations

import heapq
import json
import statistics
import sys
from bisect import bisect_left
from collections.abc import Callable
from pathlib import Path
from typing import Any

from .bulletin import classify_candle
from .research_candles import (
    CALLS_FROM,
    COMPARED_WITH,
    COST,
    GATE_COMPARED,
    GATE_GOOD_BARS,
    GROUPS,
    HORIZON,
    INFO_HORIZONS,
    MIN_MONTHS,
    MOVE_BARS,
    PASS_HIT,
    SHAPES,
    Share,
    _clipper,
    _pct,
    _t,
    could_trade,
    load,
    measure,
    monthly,
    outcome,
)
from .research_candles import format_result as first_format
from .research_india import FUND_PATTERN, month_starts
from .research_outlook import GATE_FILES_A_YEAR, GATE_RATIO_READ, GATE_YEARS, groups_at

# --- fixed by the pre-registration (26 Dec 2026); do not edit --------------------------------------------------- #
BULLISH = frozenset({"bullish engulfing", "hammer", "doji"})
BEARISH = frozenset({"bearish engulfing", "shooting star", "doji"})
AGREE, THREE = 5, 3                  # the stretch, in sessions, of signals that agree and of three-candle patterns
#            name, stretch, sign of the move before, sign expected next
PATTERNS = (("two bullish signals", AGREE, -1, +1),
            ("three bullish signals", AGREE, -1, +1),
            ("two bearish signals", AGREE, +1, -1),
            ("three bearish signals", AGREE, +1, -1),
            ("morning star", THREE, -1, +1),
            ("three white soldiers", THREE, -1, +1),
            ("evening star", THREE, +1, -1),
            ("three black crows", THREE, +1, -1))
LONG_BODY = 0.50                     # of the candle's range
STAR_BODY = 0.30                     # of the first candle's body
SMALL_SHADOW = 0.25                  # of the candle's range
GOOD_SESSIONS_BEFORE = 5             # a good bar on each of the 5 sessions before d
REPEAT = 4                           # sessions before d on which the same pattern makes this one a repeat
PASS_T = 3.0
PREREGISTRATION = "docs/research/preregistered-candles-together-2026-12-26.md"
# ------------------------------------------------------------------------------------------------------------------ #

Bar = tuple[float, float, float, float]   # open, high, low, close


# --------------------------------------------------------------------------- #
# the shapes
# --------------------------------------------------------------------------- #
def _mirror(b: Bar) -> Bar:
    """The candle upside down: green becomes red, and the upper shadow the lower one."""
    return -b[0], -b[2], -b[1], -b[3]


def _long_green(b: Bar) -> bool:
    return b[3] > b[0] and b[3] - b[0] >= LONG_BODY * (b[1] - b[2])


def _morning_star(a: Bar, b: Bar, c: Bar) -> bool:
    middle = (a[0] + a[3]) / 2
    return (_long_green(_mirror(a)) and abs(b[3] - b[0]) <= STAR_BODY * (a[0] - a[3]) and max(b[0], b[3]) <= middle
            and _long_green(c) and c[3] > middle)


def _white_soldiers(a: Bar, b: Bar, c: Bar) -> bool:
    return (all(_long_green(x) and x[1] - x[3] <= SMALL_SHADOW * (x[1] - x[2]) for x in (a, b, c))
            and all(p[0] <= x[0] <= p[3] < x[3] for p, x in ((a, b), (b, c))))


def three_candles(a: Bar, b: Bar, c: Bar) -> set[int]:
    """The three-candle patterns (their numbers in ``PATTERNS``) of three candles in a row, whatever the move before."""
    down = (_mirror(a), _mirror(b), _mirror(c))
    return {n for n, hit in ((4, _morning_star(a, b, c)), (5, _white_soldiers(a, b, c)),
                             (6, _morning_star(*down)), (7, _white_soldiers(*down))) if hit}


def agreeing(stretch: list[frozenset[str]]) -> set[int]:
    """The patterns of signals that agree, for the shapes of each session of the stretch, ending on ``d``."""
    seen = frozenset().union(*stretch)
    out = set()
    for shapes, two, three in ((BULLISH, 0, 1), (BEARISH, 2, 3)):
        if stretch[-1] & shapes:
            n = len(seen & shapes)
            out |= {k for k, needed in ((two, 2), (three, 3)) if n >= needed}
    return out


# --------------------------------------------------------------------------- #
# one share on one day
# --------------------------------------------------------------------------- #
def moves(s: Share, p: int, stretch: int) -> tuple[float, float] | None:
    """(the move before the stretch, the move during it) for the good bar ``p``, or None when the share is not readable
    that day: a good bar on each of the 5 sessions before, and 11 before the stretch."""
    last = p - stretch                                       # the last bar before the stretch
    first = last - MOVE_BARS
    if first < 0 or s.gk[p - GOOD_SESSIONS_BEFORE] != s.gk[p] - GOOD_SESSIONS_BEFORE:
        return None
    a, b, c = (s.c[j] * s.f[j] for j in (first, last, p))
    return b / a - 1.0, c / b - 1.0


class Marks:
    """What each good bar of a share shows, worked out once. The mark of a bar reads nothing after it."""

    def __init__(self, s: Share) -> None:
        self.s = s
        self.shapes: list[frozenset[str]] = []
        self.met: list[frozenset[int]] = []
        for p in range(len(s.gk)):
            prev = {"open": s.o[p - 1], "close": s.c[p - 1]} if p and s.gk[p - 1] == s.gk[p] - 1 else None
            bar = {"open": s.o[p], "high": s.h[p], "low": s.lo[p], "close": s.c[p]}
            self.shapes.append(frozenset(classify_candle(bar, prev)) & SHAPES)
            self.met.append(self._patterns(p))

    def _patterns(self, p: int) -> frozenset[int]:
        s = self.s
        three = moves(s, p, THREE)                           # readable for the longer stretch means readable for this one
        if three is None:
            return frozenset()
        bars: list[Bar] = [(s.o[j], s.h[j], s.lo[j], s.c[j]) for j in range(p - THREE + 1, p + 1)]
        out = {n for n in three_candles(*bars) if three[0] * PATTERNS[n][2] > 0}
        agree = moves(s, p, AGREE)
        if agree is not None and self.shapes[p]:
            out |= {n for n in agreeing(self.shapes[p - AGREE + 1:p + 1]) if agree[0] * PATTERNS[n][2] > 0}
        return frozenset(out)

    def repeats(self, p: int, pattern: int) -> bool:
        """Whether the share met the same pattern on one of the 4 sessions before."""
        d = self.s.gk[p]
        return any(pattern in self.met[j] for j in range(max(0, p - REPEAT), p) if self.s.gk[j] >= d - REPEAT)


# --------------------------------------------------------------------------- #
# one group on one day
# --------------------------------------------------------------------------- #
def ranks(values: dict[str, float]) -> dict[str, float]:
    """Each value's rank from the lowest; equal values share the average rank."""
    order = sorted(values, key=lambda x: values[x])
    out: dict[str, float] = {}
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and values[order[j + 1]] == values[order[i]]:
            j += 1
        for x in order[i:j + 1]:
            out[x] = (i + j) / 2
        i = j + 1
    return out


def day_signals(marks: dict[str, Marks], members: list[str], d: int, sessions: int) -> dict[str, Any]:
    """One size group on session ``d``: its signals with their comparison, and what was left out. A share that meets one
    of the eight patterns is never a comparison, whether it is counted or is a repeat."""
    out: dict[str, Any] = {"signals": [], "locked": 0, "uncompared": 0, "haircuts": 0, "repeats": 0}
    at: dict[str, int] = {}
    moved: dict[int, dict[str, tuple[float, float]]] = {AGREE: {}, THREE: {}}
    for sym in members:
        s = marks[sym].s
        p = bisect_left(s.gk, d)
        if p >= len(s.gk) or s.gk[p] != d:
            continue
        for stretch, by in moved.items():
            m = moves(s, p, stretch)
            if m is not None:
                by[sym] = m
                at[sym] = p
    picked: list[tuple[int, str]] = []
    trades = {sym for sym in at if could_trade(marks[sym].s, d + 1)}
    for sym, p in at.items():
        for n in sorted(marks[sym].met[p]):
            if marks[sym].repeats(p, n):
                out["repeats"] += 1
            elif sym not in trades:
                out["locked"] += 1
            else:
                picked.append((n, sym))
    if not picked:
        return out
    rets: dict[int, dict[str, float]] = {}
    fell_out: set[str] = set()
    for h in (HORIZON, *INFO_HORIZONS):
        if d + h >= sessions:
            continue
        both = {sym: outcome(marks[sym].s, d, h, sessions) for sym in at if sym in trades}
        rets[h] = {sym: r for sym, (r, _) in both.items()}
        if h == HORIZON:
            fell_out = {sym for sym, (_, cut) in both.items() if cut}
    clip = {h: _clipper(list(r.values())) for h, r in rets.items()}
    whole = statistics.fmean(clip[HORIZON](x) for x in rets[HORIZON].values())
    place = {stretch: [ranks({x: m[i] for x, m in by.items()}) for i in (0, 1)] for stretch, by in moved.items()}
    near: dict[tuple[int, str], list[str]] = {}
    for n, sym in picked:
        _, stretch, _, sign = PATTERNS[n]
        if (stretch, sym) not in near:
            before, during = place[stretch]
            near[stretch, sym] = heapq.nsmallest(
                COMPARED_WITH, (x for x in moved[stretch] if x in trades and not marks[x].shapes[at[x]] and not marks[x].met[at[x]]),
                key=lambda x: (abs(before[x] - before[sym]) + abs(during[x] - during[sym]), x))
        others = near[stretch, sym]
        if len(others) < COMPARED_WITH:
            out["uncompared"] += 1
            continue
        out["haircuts"] += sym in fell_out
        row: dict[Any, Any] = {"pattern": n, "symbol": sym, "rose": rets[HORIZON][sym] > 0,
                               "against_all": clip[HORIZON](rets[HORIZON][sym]) - whole}
        for h, r in rets.items():
            row[h] = (sign * (r[sym] - statistics.median(r[x] for x in others)) > 0,
                      clip[h](r[sym]) - statistics.fmean(clip[h](r[x]) for x in others))
        out["signals"].append(row)
    return out


# --------------------------------------------------------------------------- #
# the verdicts
# --------------------------------------------------------------------------- #
def verdict(m: dict[str, Any]) -> dict[str, Any]:
    """The pre-registered pass rules."""
    sign = m["sign"]
    enough = m["months"] >= MIN_MONTHS
    candidate = (enough and m["hit"] >= PASS_HIT and m["t"] is not None and sign * m["t"] >= PASS_T and sign * m["excess"] > 0
                 and bool(m["thirds"]) and all(sign * x > 0 for x in m["thirds"]))
    return {**m, "enough": enough, "candidate": candidate, "matters": candidate and sign * m["excess"] > COST}


def run(days: list[str], shares: dict[str, Share], funds: set[str], actions: dict[str, Any],
        progress: Callable[[str], None] | None = None) -> dict[str, Any]:
    """The gate, then (only when it passes) the eight verdicts and the information beside them."""
    names = [s for s in shares if s not in funds and not FUND_PATTERN.search(s)]
    first, sessions = bisect_left(days, CALLS_FROM), len(days)
    starts = month_starts(days)
    files = {y: sum(1 for d in days if d[:4] == str(y)) for y in GATE_YEARS}
    read = actions["split_read"] / actions["split_rows"] if actions["split_rows"] else 0.0
    bars = good = 0
    left = dict.fromkeys(("locked", "uncompared", "haircuts", "repeats"), 0)
    marks: dict[str, Marks] = {}
    found: list[tuple[str, str, dict[Any, Any]]] = []         # (month, group, signal)
    for n, t in enumerate(starts):
        if t < first or t + HORIZON >= sessions:
            continue
        end = starts[n + 1] if n + 1 < len(starts) else sessions
        groups = groups_at(shares, names, t)                  # type: ignore[arg-type]   # it reads k and cum only
        for g in GROUPS:
            for sym in groups[g]:
                s = shares[sym]
                bars += bisect_left(s.k, end) - bisect_left(s.k, t)
                good += bisect_left(s.gk, end) - bisect_left(s.gk, t)
                if sym not in marks:
                    marks[sym] = Marks(s)
            for d in range(t, min(end, sessions - HORIZON)):
                got = day_signals(marks, groups[g], d, sessions)
                for k in left:
                    left[k] += got[k]
                found += [(days[d][:7], g, x) for x in got["signals"]]
        if progress and n % 24 == 0:
            progress(f"  read up to {days[t][:7]}")
    compared = len(found) / (len(found) + left["uncompared"]) if found or left["uncompared"] else 0.0
    gate = {"files": files, "files_ok": all(v >= GATE_FILES_A_YEAR for v in files.values()),
            "ratio_read": read, "ratio_ok": read >= GATE_RATIO_READ,
            "good_bars": good / bars if bars else 0.0, "bars_ok": bars > 0 and good / bars >= GATE_GOOD_BARS,
            "compared": compared, "compared_ok": compared >= GATE_COMPARED}
    gate["passed"] = gate["files_ok"] and gate["ratio_ok"] and gate["bars_ok"] and gate["compared_ok"]
    out: dict[str, Any] = {"gate": gate}
    if not gate["passed"]:
        return out
    out |= {"from": min(m for m, _, _ in found), "to": max(m for m, _, _ in found), "signals": len(found),
            "broken_bars": bars - good, **left, "patterns": []}
    for i, (name, _, _, sign) in enumerate(PATTERNS):
        mine = [(m, g, x) for m, g, x in found if x["pattern"] == i]
        main_rows = [(m, *x[HORIZON]) for m, _, x in mine]
        years: dict[str, list[float]] = {}
        for month, mean in monthly([(m, e) for m, _, e in main_rows]):
            years.setdefault(month[:4], []).append(mean)
        out["patterns"].append({
            "name": name, **verdict(measure(main_rows, sign)),
            "rose": sum(1 for _, _, x in mine if x["rose"]) / len(mine) if mine else 0.0,
            "against_all": measure([(m, False, x["against_all"]) for m, _, x in mine], sign)["excess"],
            "horizons": {h: measure([(m, *x[h]) for m, _, x in mine if h in x], sign) for h in INFO_HORIZONS},
            "groups": {g: measure([(m, *x[HORIZON]) for m, gg, x in mine if gg == g], sign) for g in GROUPS},
            "years": {y: statistics.fmean(v) for y, v in sorted(years.items())}})
    return out


# --------------------------------------------------------------------------- #
# words
# --------------------------------------------------------------------------- #
def format_result(r: dict[str, Any]) -> str:
    gate = first_format({"gate": {**r["gate"], "passed": False}})     # the same four checks, in the first test's words
    if not r["gate"]["passed"]:
        return gate
    lines = [*gate.splitlines()[:-1],
             f"CANDLE SIGNALS TOGETHER, run once ({PREREGISTRATION}): signals {r['from']} to {r['to']}. Each is judged from the "
             f"next open to the close {HORIZON} sessions after the pattern, against {COMPARED_WITH} similar shares that made the same moves.",
             "  pattern                 expected  signals  months    right   avg excess      t   "
             "thirds (first, middle, last)      verdict"]
    for p in r["patterns"]:
        word = ("too few to say" if not p["enough"] else "not a candidate" if not p["candidate"] else
                "CANDIDATE, LARGE ENOUGH TO MATTER" if p["matters"] else "CANDIDATE, below the cost")
        lines.append(f"  {p['name']:<23} {'better' if p['sign'] > 0 else 'worse':<8} {p['signals']:>8}  {p['months']:>6}   {p['hit']:.1%}   "
                     f"{_pct(p['excess']):>10}  {_t(p['t']):>5}   {', '.join(_pct(x) for x in p['thirds']):<31}   {word}")
    lines += [f"  Cost of one buy and one sell of Rs 25,000: {COST:.3%}. No tax. These years were used before: a candidate must pass "
              "again on sessions after 24 Dec 2026.", "  Information only, never a verdict:"]
    for p in r["patterns"]:
        lines.append(f"    {p['name']}: {p['rose']:.1%} rose at all; against all shares in the group {_pct(p['against_all'])}; "
                     + "; ".join(f"after {h} right {m['hit']:.1%}, excess {_pct(m['excess'])}, t {_t(m['t'])}" for h, m in p["horizons"].items()))
        lines.append("      by size: " + "; ".join(f"{k} right {m['hit']:.1%} of {m['signals']}, excess {_pct(m['excess'])}, t {_t(m['t'])}"
                                                    for k, m in p["groups"].items()))
        lines.append("      by year: " + ", ".join(f"{y} {_pct(v, 1)}" for y, v in p["years"].items()))
    lines.append(f"  {r['signals']} signals counted; left out: {r['repeats']} repeats, {r['locked']} that could not be traded the next day, "
                 f"{r['uncompared']} without {COMPARED_WITH} comparison shares. {r['haircuts']} took the 30% haircut. "
                 f"{r['broken_bars']} broken bars dropped.")
    return "\n".join(lines)


def main(argv: list[str]) -> int:   # pragma: no cover - the one real run, on NSE's files
    folder = Path(argv[1])
    done = folder / "candles_together_result.json"
    if done.exists():
        print(f"This test has been run ({done}); it is run once.")
        return 2
    got = load(folder)
    if got is None:
        return 1
    days, shares, info, actions = got
    result = run(days, shares, info["funds"], actions, progress=print)
    text = format_result(result)
    if result["gate"]["passed"]:
        done.write_text(json.dumps(result, indent=1), encoding="utf-8")
        (folder / "candles_together_result.txt").write_text(text, encoding="utf-8")
    print(text)
    return 0 if result["gate"]["passed"] else 1


if __name__ == "__main__":   # pragma: no cover
    if len(sys.argv) != 2:
        raise SystemExit("usage: python -m trading_agent.research_candles_together <data folder>")
    raise SystemExit(main(sys.argv))
