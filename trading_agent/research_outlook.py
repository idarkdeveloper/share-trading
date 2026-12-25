"""The pre-registered 3-month outlook test (docs/research/preregistered-outlook-2026-12-25.md): does the project's own
ranking, unchanged, tell better shares from worse ones over the next 63 sessions, in each size group of the whole NSE?

Data is the India test's, over a longer window: NSE's daily files (``research_india.fetch_bhav``'s cache), its symbol
changes and its corporate actions. The daily rows are kept as plain columns, not one dict a bar: twenty years of the
whole market is about eight million bars.

A forecast test, not a trading test: no charges, no tax, no portfolio, and nothing here can reach a broker.
Run once: ``python -m trading_agent.research_outlook <data folder>``.
"""
from __future__ import annotations

import json
import math
import statistics
import sys
from array import array
from bisect import bisect_left, bisect_right
from collections.abc import Callable
from itertools import accumulate
from pathlib import Path
from typing import Any

from .momentum import TRADING_DAYS
from .research_india import (FUND_PATTERN, LOOKBACK_SESSIONS, MIN_TRADED_SESSIONS, RECENT_SESSIONS, SPLIT_RATIOS,
                             SPLIT_TOLERANCE, SPLIT_WINDOW, month_starts)
from .screen import score_universe, vol_from_closes
from .survivorship import DELIST_HAIRCUT
from .validation import newey_west_t

# --- fixed by the pre-registration (25 Dec 2026); do not edit --------------------------------------------------- #
DATA_FROM = "2006-07-03"
DATA_TO = "2026-12-24"
CALLS_FROM = "2007-10-01"
HORIZON = 63
STOPPED_AFTER = 21               # no trade in the last 21 sessions of the horizon: the share has stopped trading
GROUPS = (("Large", 0, 100), ("Mid", 100, 250), ("Small", 250, 500))
SMALLER = "Smaller"
SMALLER_FLOOR = 1e7              # below rank 500: an average of at least Rs 1 crore a day
MIN_RANKED = 50
FIFTH = 5
CLIP = (1, 99)                   # percentiles, inside one group and month
NW_LAGS = 3
PASS_HIT = 0.52
PASS_T = 2.0
MENDS = [("ENGINERSIN", "2010-05-06", 5.0), ("SUNTV", "2007-07-23", 4.0)]   # the India test's, addendum 2
GATE_FILES_A_YEAR = 235
GATE_YEARS = range(2007, 2026)
GATE_RATIO_READ = 0.98
GATE_MONTHS_RANKED = 0.95
PREREGISTRATION = "docs/research/preregistered-outlook-2026-12-25.md"
# ------------------------------------------------------------------------------------------------------------------ #


class Cols:
    """One share's bars as columns: ``k`` the session number, ``raw`` the close as traded, ``adj`` the close adjusted
    for splits, bonuses and dividends, ``cum`` the running total of traded value (one longer than the bars)."""
    __slots__ = ("k", "raw", "adj", "val", "cum")

    def __init__(self) -> None:
        self.k: array[int] = array("i")
        self.raw: array[float] = array("d")
        self.adj: array[float] = array("d")
        self.val: array[float] = array("d")
        self.cum: array[float] = array("d")


def build_columns(days: list[str], read_day: Callable[[str], list[dict[str, Any]] | None], rename: Callable[[str, str], str],
                  actions: dict[str, Any]) -> tuple[dict[str, Cols], dict[str, Any]]:
    """``research_india.build_series`` in columns: the same symbols, the same adjustment, the same skipped dividends.
    A second row for the same share on one day (an old and a new ticker both listed) is left out."""
    cols: dict[str, Cols] = {}
    funds: set[str] = set()
    for i, d in enumerate(days):
        for r in read_day(d) or []:
            sym = rename(r["symbol"], d)
            if r.get("isin", "").startswith("INF"):
                funds.add(sym)
            c = cols.get(sym)
            if c is None:
                c = cols[sym] = Cols()
            elif c.k[-1] == i:
                continue
            c.k.append(i)
            c.raw.append(r["close"])
            c.adj.append(r["close"])
            c.val.append(r["value"])
    skipped = 0
    for sym, c in cols.items():
        k, adj = c.k, c.adj
        first, last = days[k[0]], days[k[-1]]
        splits = [(ex, ratio) for ex, ratio in actions["splits"].get(sym, []) if first < ex <= last]
        for ex, ratio in splits:                   # every bar before the ex-date: price / ratio
            for j in range(bisect_left(k, bisect_left(days, ex))):
                adj[j] /= ratio
        for ex, amount in actions["dividends"].get(sym, []):
            i = bisect_left(k, bisect_left(days, ex))
            if i <= 0 or i >= len(k):
                continue
            same_day = math.prod(r for e, r in splits if e == days[k[i]])
            prev = c.raw[i - 1] / same_day         # in the ex-date's shares
            if not prev or amount / prev > 0.3:    # a percentage read as rupees, or a capital return
                skipped += 1
                continue
            f = 1 - amount / prev
            for j in range(i):
                adj[j] *= f
        c.cum = array("d", accumulate(c.val, initial=0.0))
    return cols, {"funds": funds, "dividends_skipped": skipped}


def groups_at(cols: dict[str, Cols], names: list[str], t: int) -> dict[str, list[str]]:
    """The size groups at session ``t``, from the sessions before it: shares that traded on enough of the last 126
    sessions and on one of the last 5, ranked by average daily traded value."""
    lo, recent = t - LOOKBACK_SESSIONS, t - RECENT_SESSIONS
    value: dict[str, float] = {}
    for sym in names:
        c = cols[sym]
        a, b = bisect_left(c.k, lo), bisect_left(c.k, t)
        if b - a < MIN_TRADED_SESSIONS or c.k[b - 1] < recent:
            continue
        value[sym] = (c.cum[b] - c.cum[a]) / LOOKBACK_SESSIONS
    order = sorted(value, key=lambda s: (-value[s], s))
    out = {name: order[a:b] for name, a, b in GROUPS}
    out[SMALLER] = [s for s in order[GROUPS[-1][2]:] if value[s] >= SMALLER_FLOOR]
    return out


def stats_at(c: Cols, t: int) -> dict[str, Any]:
    """What the ranking reads, from the bars before session ``t``: the screen's own windows and its volatility."""
    n, adj = bisect_left(c.k, t), c.adj

    def ret(lookback: int, skip: int = 0) -> float | None:
        if n <= lookback + skip:
            return None
        end, start = adj[n - 1 - skip], adj[n - 1 - skip - lookback]
        return (end / start - 1.0) if start else None
    month = TRADING_DAYS["1m"]
    return {"ret_12_1": ret(TRADING_DAYS["12m"] - month, month), "ret_6m": ret(TRADING_DAYS["6m"]),
            "vol_60d": vol_from_closes(list(adj[max(0, n - 61):n])),
            "above_200dma": adj[n - 1] > sum(adj[n - 200:n]) / 200 if n >= 200 else None}


def outcome(c: Cols, t: int) -> tuple[float, bool]:
    """(the return from the close of session ``t`` to the close of ``t + HORIZON``, whether the share stopped trading):
    each close is the last traded one on or before its session; a stopped share takes the delisting haircut."""
    b0, b1 = bisect_right(c.k, t) - 1, bisect_right(c.k, t + HORIZON) - 1
    r = c.adj[b1] / c.adj[b0] - 1.0
    stopped = c.k[b1] < t + HORIZON - STOPPED_AFTER
    return ((1.0 + r) * (1.0 - DELIST_HAIRCUT) - 1.0 if stopped else r), stopped


def rank_group(cols: dict[str, Cols], members: list[str], t: int) -> list[dict[str, Any]]:
    """The group's shares, best score first (``screen.score_universe``, unchanged, with no filter)."""
    return score_universe({s: stats_at(cols[s], t) for s in members}, min_turnover=0.0, require_above_200dma=False)


def month_result(cols: dict[str, Cols], rows: list[dict[str, Any]], t: int) -> dict[str, Any]:
    """One group in one month: how its top and bottom fifth did against the whole group over the horizon."""
    got = [outcome(cols[r["symbol"]], t) for r in rows]
    rets = [g[0] for g in got]
    middle = statistics.median(rets)
    cuts = statistics.quantiles(rets, n=100, method="inclusive")
    lo, hi = cuts[CLIP[0] - 1], cuts[CLIP[1] - 1]
    clipped = [min(hi, max(lo, r)) for r in rets]
    q = len(rows) // FIFTH
    top, bottom = range(q), range(len(rows) - q, len(rows))
    whole = statistics.fmean(clipped)

    def excess(idx: Any) -> float | None:
        return statistics.fmean(clipped[i] for i in idx) - whole if idx else None
    trend_top = [i for i in top if rows[i]["above_200dma"] is True]
    trend_bottom = [i for i in bottom if rows[i]["above_200dma"] is False]
    return {"n": len(rows), "calls": q, "stopped": sum(1 for g in got if g[1]),
            "better_excess": excess(top), "worse_excess": excess(bottom),
            "better_hits": sum(1 for i in top if rets[i] > middle), "worse_hits": sum(1 for i in bottom if rets[i] < middle),
            "better_rose": sum(1 for i in top if rets[i] > 0), "worse_fell": sum(1 for i in bottom if rets[i] < 0),
            "trend_better": [len(trend_top), sum(1 for i in trend_top if rets[i] > middle), excess(trend_top)],
            "trend_worse": [len(trend_bottom), sum(1 for i in trend_bottom if rets[i] < middle), excess(trend_bottom)]}


def side(months: list[dict[str, Any]], which: str) -> dict[str, Any]:
    """One side's verdict over a group's months, by the pre-registered rule."""
    sign = 1.0 if which == "better" else -1.0
    series = [m[f"{which}_excess"] for m in months]
    calls = sum(m["calls"] for m in months)
    hits = sum(m[f"{which}_hits"] for m in months)
    n = len(series) // 3
    thirds = [statistics.fmean(part) for part in (series[:n], series[n:2 * n], series[2 * n:])] if n else []
    t = newey_west_t(series, NW_LAGS)
    hit = hits / calls if calls else 0.0
    mean = statistics.fmean(series) if series else 0.0
    passes = bool(thirds) and hit >= PASS_HIT and t is not None and sign * t >= PASS_T and all(sign * x > 0 for x in thirds)
    moved = sum(m["better_rose" if which == "better" else "worse_fell"] for m in months)
    tn, th, tx = (sum(m[f"trend_{which}"][0] for m in months), sum(m[f"trend_{which}"][1] for m in months),
                  [m[f"trend_{which}"][2] for m in months if m[f"trend_{which}"][2] is not None])
    return {"calls": calls, "hit": hit, "excess": mean, "t": t, "thirds": thirds, "passes": passes,
            "moved": moved / calls if calls else 0.0,
            "trend": {"calls": tn, "hit": th / tn if tn else None, "excess": statistics.fmean(tx) if tx else None}}


def split_like(days: list[str], cols: dict[str, Cols], members: dict[int, set[str]], starts: list[int],
               actions: dict[str, Any]) -> int:
    """Member-days whose raw close moved by a split-like ratio with no split or bonus recorded within 3 sessions."""
    recorded: dict[str, list[int]] = {}
    for sym, ex in actions["split_records"]:
        recorded.setdefault(sym, []).append(bisect_left(days, ex))
    low, high = min(SPLIT_RATIOS) * (1 - SPLIT_TOLERANCE), max(SPLIT_RATIOS) * (1 + SPLIT_TOLERANCE)
    n = 0
    for sym, c in cols.items():
        raw, k = c.raw, c.k
        for j in range(1, len(k)):
            r = raw[j] / raw[j - 1]
            if not low <= r <= high or not any(abs(r - x) <= SPLIT_TOLERANCE * x for x in SPLIT_RATIOS):
                continue
            t = starts[bisect_right(starts, k[j]) - 1] if starts and k[j] >= starts[0] else -1
            if sym in members.get(t, ()) and not any(abs(k[j] - at) <= SPLIT_WINDOW for at in recorded.get(sym, ())):
                n += 1
    return n


def run(days: list[str], cols: dict[str, Cols], funds: set[str], actions: dict[str, Any],
        progress: Callable[[str], None] | None = None) -> dict[str, Any]:
    """The gate, then (only when it passes) every group's months and verdicts."""
    names = [s for s in cols if s not in funds and not FUND_PATTERN.search(s)]
    first = bisect_left(days, CALLS_FROM)
    starts = [t for t in month_starts(days) if t >= first and t + HORIZON < len(days)]
    ranked: dict[int, dict[str, list[dict[str, Any]]]] = {}
    members: dict[int, set[str]] = {}
    for n, t in enumerate(starts, 1):
        groups = groups_at(cols, names, t)
        ranked[t] = {g: rank_group(cols, m, t) for g, m in groups.items()}
        members[t] = {s for m in groups.values() for s in m}
        if progress and n % 24 == 0:
            progress(f"  ranked {n} of {len(starts)} months")
    files = {y: sum(1 for d in days if d[:4] == str(y)) for y in GATE_YEARS}
    read = actions["split_read"] / actions["split_rows"] if actions["split_rows"] else 0.0
    enough = {g: sum(1 for t in starts if len(ranked[t][g]) >= MIN_RANKED) / len(starts) for g, _, _ in GROUPS} if starts else {}
    gate = {"files": files, "files_ok": all(v >= GATE_FILES_A_YEAR for v in files.values()),
            "ratio_read": read, "ratio_ok": read >= GATE_RATIO_READ,
            "months_ranked": enough, "ranked_ok": bool(enough) and all(v >= GATE_MONTHS_RANKED for v in enough.values())}
    gate["passed"] = gate["files_ok"] and gate["ratio_ok"] and gate["ranked_ok"]
    out: dict[str, Any] = {"gate": gate, "months": len(starts), "from": days[starts[0]] if starts else None,
                           "to": days[starts[-1]] if starts else None, "shares": len(names)}
    if not gate["passed"]:
        return out
    out["groups"] = {}
    for g in [name for name, _, _ in GROUPS] + [SMALLER]:
        months = [{"month": days[t][:7], **month_result(cols, ranked[t][g], t)} for t in starts if len(ranked[t][g]) >= MIN_RANKED]
        by_year: dict[str, list[float]] = {}
        for m in months:
            by_year.setdefault(m["month"][:4], []).append(m["better_excess"] - m["worse_excess"])
        out["groups"][g] = {"months": len(months), "average_shares": statistics.fmean(m["n"] for m in months) if months else 0,
                            "stopped": sum(m["stopped"] for m in months), "better": side(months, "better"),
                            "worse": side(months, "worse"),
                            "spread_by_year": {y: statistics.fmean(v) for y, v in sorted(by_year.items())}}
    out["split_like_unrecorded"] = split_like(days, cols, members, starts, actions)
    return out


def _pct(x: float | None, digits: int = 1) -> str:
    return "n/a" if x is None else f"{x * 100:+.{digits}f}%"


def format_result(r: dict[str, Any]) -> str:
    g = r["gate"]
    thin = min(g["files"].items(), key=lambda kv: kv[1]) if g["files"] else ("", 0)
    lines = ["DATA GATE (pre-registered; checked before any measure is computed):",
             f"  [{'ok' if g['files_ok'] else 'FAIL'}] daily files in every year 2007-2025 >= {GATE_FILES_A_YEAR} (thinnest {thin[0]}: {thin[1]})",
             f"  [{'ok' if g['ratio_ok'] else 'FAIL'}] split and bonus ratios read >= {GATE_RATIO_READ:.0%} ({g['ratio_read']:.1%})",
             f"  [{'ok' if g['ranked_ok'] else 'FAIL'}] Large, Mid and Small with >= {MIN_RANKED} ranked shares in >= {GATE_MONTHS_RANKED:.0%} of months ("
             + ", ".join(f"{k} {v:.0%}" for k, v in g["months_ranked"].items()) + ")"]
    if not g["passed"]:
        return "\n".join(lines + ["  The gate FAILED: no measure was computed."])
    lines += [f"THE 3-MONTH OUTLOOK TEST, run once ({PREREGISTRATION}): {r['months']} month starts, {r['from']} to {r['to']}, "
              f"{r['shares']} shares seen. Each call is judged {HORIZON} sessions later against the middle share of its group.",
              "  group    side    calls    right   avg excess      t   thirds (first, middle, last)      verdict"]
    for name, d in r["groups"].items():
        for which in ("better", "worse"):
            s = d[which]
            t = "n/a" if s["t"] is None else f"{s['t']:+.1f}"
            lines.append(f"  {name:<8} {which:<6} {s['calls']:>6}   {s['hit']:.1%}   {_pct(s['excess']):>9}  {t:>5}   "
                         f"{', '.join(_pct(x) for x in s['thirds']):<30}   {'PASS' if s['passes'] else 'fail'}")
    lines.append("  Information only, never a verdict:")
    for name, d in r["groups"].items():
        b, w = d["better"], d["worse"]
        lines.append(f"    {name}: {d['months']} months, {d['average_shares']:.0f} shares a month; {b['moved']:.0%} of 'better' calls rose, "
                     f"{w['moved']:.0%} of 'worse' calls fell; with the trend filter: better right "
                     f"{'n/a' if b['trend']['hit'] is None else format(b['trend']['hit'], '.1%')} of {b['trend']['calls']}, worse right "
                     f"{'n/a' if w['trend']['hit'] is None else format(w['trend']['hit'], '.1%')} of {w['trend']['calls']}; "
                     f"{d['stopped']} share-months stopped trading (30% haircut).")
        lines.append("      better minus worse by year: " + ", ".join(f"{y} {_pct(v, 0)}" for y, v in d["spread_by_year"].items()))
    lines.append(f"  Split-like one-day moves with no record, among ranked shares: {r['split_like_unrecorded']}.")
    lines.append("  A forecast test, not a trading test: no charges, no tax. Groups are by traded value, not company value.")
    return "\n".join(lines)


def main(argv: list[str]) -> int:   # pragma: no cover - the one real run, on NSE's files
    import requests

    from .index_history import current_symbol, load_symbol_changes
    from .nse import NSEClient
    from .research_india import UDIFF_FROM, fetch_actions, parse_actions, parse_bhav, parse_udiff, with_mends
    folder = Path(argv[1])
    done = folder / "result.json"
    if done.exists():
        print(f"This test has been run ({done}); it is run once.")
        return 2
    bhav = folder / "bhav"
    days = sorted({f.name[:10] for f in bhav.glob("*.csv") if DATA_FROM <= f.name[:10] <= DATA_TO})
    print(f"{len(days)} daily files, {days[0]} to {days[-1]}")
    renames = load_symbol_changes(requests.Session())
    olds = {old for old, _, _ in renames}
    actions = with_mends(parse_actions(fetch_actions(folder, NSEClient(), start=DATA_FROM, end="2026-12-25")), MENDS)

    def read_day(day: str) -> list[dict[str, Any]]:
        new = day >= UDIFF_FROM
        text = (bhav / (f"{day}.udiff.csv" if new else f"{day}.csv")).read_text(encoding="latin-1")
        return parse_udiff(text) if new else parse_bhav(text)
    cols, info = build_columns(days, read_day, lambda s, d: current_symbol(s, d, renames) if s in olds else s, actions)
    print(f"{len(cols)} symbols, {sum(len(c.k) for c in cols.values())} bars, {info['dividends_skipped']} dividends skipped")
    result = run(days, cols, info["funds"], actions, progress=print)
    text = format_result(result)
    if result["gate"]["passed"]:
        done.write_text(json.dumps(result, indent=1), encoding="utf-8")
        (folder / "result.txt").write_text(text, encoding="utf-8")
    print(text)
    return 0 if result["gate"]["passed"] else 1


if __name__ == "__main__":   # pragma: no cover
    sys.exit(main(sys.argv))
