"""The pre-registered candle pattern test (docs/research/preregistered-candles-2026-12-25.md): after a candle pattern,
does a share do better or worse over the next 5 sessions than similar shares that made the same move without one?

Data is the outlook test's (NSE's daily files, symbol changes and corporate actions), with the open, high and low read
from the same rows. The shapes are the app's own (``bulletin.classify_candle``), unchanged.

A forecast test: no portfolio and no tax, and nothing here can reach a broker.
Run once: ``python -m trading_agent.research_candles <data folder>``.
"""
from __future__ import annotations

import csv
import heapq
import io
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

from .bulletin import classify_candle
from .research_india import FUND_PATTERN, month_starts
from .research_outlook import DATA_FROM, DATA_TO, GATE_FILES_A_YEAR, GATE_RATIO_READ, GATE_YEARS, MENDS, groups_at
from .survivorship import DELIST_HAIRCUT
from .validation import newey_west_t

# --- fixed by the pre-registration (25 Dec 2026); do not edit --------------------------------------------------- #
CALLS_FROM = "2007-10-01"
GROUPS = ("Large", "Mid", "Small")   # the 500 most traded; the outlook test's rule
HORIZON = 5                          # the only horizon with a verdict
INFO_HORIZONS = (1, 20)
MOVE_BARS = 10                       # the move before: 10 bars, ending on the bar before the pattern
SHAPES = frozenset({"bullish engulfing", "bearish engulfing", "hammer", "shooting star", "doji"})
#            name, shape, sign of the move before, sign expected next
PATTERNS = (("bullish engulfing after a fall", "bullish engulfing", -1, +1),
            ("hammer after a fall", "hammer", -1, +1),
            ("doji after a fall", "doji", -1, +1),
            ("bearish engulfing after a rise", "bearish engulfing", +1, -1),
            ("shooting star after a rise", "shooting star", +1, -1),
            ("doji after a rise", "doji", +1, -1))
COMPARED_WITH = 20
STOPPED_AFTER = 21                   # no trade within 21 sessions after the horizon: the share has stopped trading
CLIP = (1, 99)                       # percentiles, inside one group and day
MIN_SIGNALS_A_MONTH = 10
MIN_MONTHS = 120
NW_LAGS = 1
PASS_HIT = 0.52
PASS_T = 2.7
COST = 0.00805                       # one buy and one sell of Rs 25,000: costs.IndianDeliveryCosts, with slippage
GATE_GOOD_BARS = 0.995
GATE_COMPARED = 0.90
PREREGISTRATION = "docs/research/preregistered-candles-2026-12-25.md"
# ------------------------------------------------------------------------------------------------------------------ #


# --------------------------------------------------------------------------- #
# reading
# --------------------------------------------------------------------------- #
def _number(text: str | None) -> float:
    try:
        x = float(text or "")
    except ValueError:
        return 0.0
    return x if math.isfinite(x) else 0.0


def parse_day(text: str, udiff: bool) -> list[dict[str, Any]]:
    """The rows of ``research_india.parse_bhav`` / ``parse_udiff`` with the open, high and low (0 when missing)."""
    names = (("SctySrs", "TckrSymb", "OpnPric", "HghPric", "LwPric", "ClsPric", "TtlTradgVol", "TtlTrfVal") if udiff else
             ("SERIES", "SYMBOL", "OPEN", "HIGH", "LOW", "CLOSE", "TOTTRDQTY", "TOTTRDVAL"))
    series, symbol, o, h, lo, c, qty, val = names
    out = []
    for r in csv.DictReader(io.StringIO(text)):
        r = {(str(k).strip() if udiff else str(k).strip().upper()): (v or "").strip() for k, v in r.items() if k}
        if r.get(series) != "EQ":
            continue
        try:
            close, volume, value = float(r[c]), float(r[qty]), float(r[val])
        except (KeyError, ValueError):
            continue
        if close > 0 and volume > 0:
            out.append({"symbol": r[symbol].upper(), "open": _number(r.get(o)), "high": _number(r.get(h)),
                        "low": _number(r.get(lo)), "close": close, "value": value, "isin": r.get("ISIN", "")})
    return out


def is_good(o: float, h: float, lo: float, c: float) -> bool:
    return min(o, h, lo, c) > 0 and lo <= o <= h and lo <= c <= h


class Share:
    """One share. ``k`` and ``cum`` cover every row (the size groups read those); ``gk`` and the prices cover the good
    bars only. Prices are adjusted for splits and bonuses; times ``f`` they are adjusted for dividends too."""
    __slots__ = ("k", "cum", "gk", "o", "h", "lo", "c", "f")

    def __init__(self) -> None:
        self.k: array[int] = array("i")
        self.cum: array[float] = array("d")
        self.gk: array[int] = array("i")
        self.o: array[float] = array("d")
        self.h: array[float] = array("d")
        self.lo: array[float] = array("d")
        self.c: array[float] = array("d")
        self.f: array[float] = array("d")


def build_shares(days: list[str], read_day: Callable[[str], list[dict[str, Any]] | None], rename: Callable[[str, str], str],
                 actions: dict[str, Any]) -> tuple[dict[str, Share], dict[str, Any]]:
    """``research_outlook.build_columns`` with whole candles: the same symbols, adjustment and skipped dividends."""
    shares: dict[str, Share] = {}
    values: dict[str, array[float]] = {}
    funds: set[str] = set()
    for i, d in enumerate(days):
        for r in read_day(d) or []:
            sym = rename(r["symbol"], d)
            if r.get("isin", "").startswith("INF"):
                funds.add(sym)
            s = shares.get(sym)
            if s is None:
                s = shares[sym] = Share()
                values[sym] = array("d")
            elif s.k[-1] == i:
                continue
            s.k.append(i)
            s.o.append(r["open"])
            s.h.append(r["high"])
            s.lo.append(r["low"])
            s.c.append(r["close"])
            s.f.append(1.0)
            values[sym].append(r["value"])
    skipped = 0
    for sym, s in shares.items():
        k, raw = s.k, array("d", s.c)
        good = [j for j in range(len(k)) if is_good(s.o[j], s.h[j], s.lo[j], s.c[j])]   # on the prices as printed
        first, last = days[k[0]], days[k[-1]]
        splits = [(ex, ratio) for ex, ratio in actions["splits"].get(sym, []) if first < ex <= last]
        for ex, ratio in splits:
            for j in range(bisect_left(k, bisect_left(days, ex))):
                s.o[j] /= ratio
                s.h[j] /= ratio
                s.lo[j] /= ratio
                s.c[j] /= ratio
        for ex, amount in actions["dividends"].get(sym, []):
            i = bisect_left(k, bisect_left(days, ex))
            if i <= 0 or i >= len(k):
                continue
            prev = raw[i - 1] / math.prod(r for e, r in splits if e == days[k[i]])
            if not prev or amount / prev > 0.3:
                skipped += 1
                continue
            for j in range(i):
                s.f[j] *= 1 - amount / prev
        s.cum = array("d", accumulate(values[sym], initial=0.0))
        s.gk = array("i", (k[j] for j in good))
        s.o, s.h, s.lo, s.c, s.f = (array("d", (col[j] for j in good)) for col in (s.o, s.h, s.lo, s.c, s.f))
    return shares, {"funds": funds, "dividends_skipped": skipped}


# --------------------------------------------------------------------------- #
# one share on one day
# --------------------------------------------------------------------------- #
def candle_at(s: Share, d: int) -> tuple[list[str], float] | None:
    """(the shapes of session ``d``'s candle, the move before it), or None when the share cannot be read that day.
    Reads nothing after session ``d``."""
    p = bisect_left(s.gk, d)
    if p >= len(s.gk) or s.gk[p] != d or p < MOVE_BARS + 1 or s.gk[p - 1] != d - 1:
        return None
    bar = {"open": s.o[p], "high": s.h[p], "low": s.lo[p], "close": s.c[p]}
    prev = {"open": s.o[p - 1], "close": s.c[p - 1]}
    q = p - 1 - MOVE_BARS
    return [n for n in classify_candle(bar, prev) if n in SHAPES], (s.c[p - 1] * s.f[p - 1]) / (s.c[q] * s.f[q]) - 1.0


def could_trade(s: Share, d: int) -> bool:
    """Whether the share could be bought or sold on session ``d``: it traded, and not at one single price."""
    p = bisect_left(s.gk, d)
    return p < len(s.gk) and s.gk[p] == d and s.h[p] > s.lo[p]


def outcome(s: Share, d: int, horizon: int, sessions: int) -> tuple[float, bool]:
    """(the return from the open of session ``d + 1`` to the close of ``d + horizon``, whether it took the haircut).
    The caller has checked that the share could trade on ``d + 1``."""
    a, end = bisect_left(s.gk, d + 1), d + horizon
    b = bisect_right(s.gk, end) - 1
    r = (s.c[b] * s.f[b]) / (s.o[a] * s.f[a]) - 1.0
    if s.gk[b] == end or end + STOPPED_AFTER >= sessions:    # traded that day, or the data ends before anyone can say
        return r, False
    n = bisect_left(s.k, end)                                # any row, broken or not, is a trade
    stopped = n >= len(s.k) or s.k[n] > end + STOPPED_AFTER
    return ((1.0 + r) * (1.0 - DELIST_HAIRCUT) - 1.0 if stopped else r), stopped


# --------------------------------------------------------------------------- #
# one group on one day
# --------------------------------------------------------------------------- #
def _clipper(rets: list[float]) -> Callable[[float], float]:
    if len(rets) < 2:
        return lambda x: x
    cuts = statistics.quantiles(rets, n=100, method="inclusive")
    lo, hi = cuts[CLIP[0] - 1], cuts[CLIP[1] - 1]
    return lambda x: min(hi, max(lo, x))


def day_signals(shares: dict[str, Share], members: list[str], d: int, sessions: int) -> dict[Any, Any]:
    """One size group on session ``d``: its signals with their comparison, and what was left out."""
    out: dict[str, Any] = {"signals": [], "locked": 0, "uncompared": 0, "haircuts": 0}
    read: dict[str, tuple[list[str], float]] = {}
    for sym in members:
        got = candle_at(shares[sym], d)
        if got is None:
            continue
        if could_trade(shares[sym], d + 1):
            read[sym] = got
        else:
            out["locked"] += sum(1 for _, shape, move, _ in PATTERNS if shape in got[0] and got[1] * move > 0)
    plain = [(sym, move) for sym, (shapes, move) in read.items() if not shapes]
    picked = [(n, sym) for sym, (shapes, before) in read.items()
              for n, (_, shape, move, _) in enumerate(PATTERNS) if shape in shapes and before * move > 0]
    if not picked:
        return out
    if len(plain) < COMPARED_WITH:
        out["uncompared"] = len(picked)
        return out
    rets: dict[int, dict[str, float]] = {}
    for h in (HORIZON, *INFO_HORIZONS):
        if d + h >= sessions:
            continue
        both = {sym: outcome(shares[sym], d, h, sessions) for sym in read}
        rets[h] = {sym: r for sym, (r, _) in both.items()}
        if h == HORIZON:
            out["haircuts"] = sum(1 for _, sym in picked if both[sym][1])
    clip = {h: _clipper(list(r.values())) for h, r in rets.items()}
    whole = statistics.fmean(clip[HORIZON](x) for x in rets[HORIZON].values())
    near: dict[str, list[str]] = {}
    for n, sym in picked:
        if sym not in near:
            before = read[sym][1]
            near[sym] = [x[0] for x in heapq.nsmallest(COMPARED_WITH, plain, key=lambda x: (abs(x[1] - before), x[0]))]
        sign = PATTERNS[n][3]
        row: dict[Any, Any] = {"pattern": n, "symbol": sym, "rose": rets[HORIZON][sym] > 0,
                               "against_all": clip[HORIZON](rets[HORIZON][sym]) - whole}
        for h, r in rets.items():
            row[h] = (sign * (r[sym] - statistics.median(r[x] for x in near[sym])) > 0,
                      clip[h](r[sym]) - statistics.fmean(clip[h](r[x]) for x in near[sym]))
        out["signals"].append(row)
    return out


# --------------------------------------------------------------------------- #
# the verdicts
# --------------------------------------------------------------------------- #
def monthly(rows: list[tuple[str, float]]) -> list[tuple[str, float]]:
    """[(month, mean excess)] for the months with enough signals, in order."""
    by: dict[str, list[float]] = {}
    for month, x in rows:
        by.setdefault(month, []).append(x)
    return [(m, statistics.fmean(v)) for m, v in sorted(by.items()) if len(v) >= MIN_SIGNALS_A_MONTH]


def measure(rows: list[tuple[str, bool, float]], sign: int) -> dict[str, Any]:
    """The hit rate, the average monthly excess, its t and its thirds, for [(month, hit, excess)]."""
    series = [x for _, x in monthly([(m, e) for m, _, e in rows])]
    n = len(series) // 3
    return {"signals": len(rows), "months": len(series), "hit": sum(1 for r in rows if r[1]) / len(rows) if rows else 0.0,
            "excess": statistics.fmean(series) if series else 0.0, "t": newey_west_t(series, NW_LAGS),
            "thirds": [statistics.fmean(p) for p in (series[:n], series[n:2 * n], series[2 * n:])] if n else [], "sign": sign}


def verdict(m: dict[str, Any]) -> dict[str, Any]:
    """The pre-registered pass rules."""
    sign = m["sign"]
    enough = m["months"] >= MIN_MONTHS
    real = (enough and m["hit"] >= PASS_HIT and m["t"] is not None and sign * m["t"] >= PASS_T and sign * m["excess"] > 0
            and bool(m["thirds"]) and all(sign * x > 0 for x in m["thirds"]))
    return {**m, "enough": enough, "real": real, "worth": real and sign * m["excess"] > COST}


def run(days: list[str], shares: dict[str, Share], funds: set[str], actions: dict[str, Any],
        progress: Callable[[str], None] | None = None) -> dict[str, Any]:
    """The gate, then (only when it passes) the six verdicts and the information beside them."""
    names = [s for s in shares if s not in funds and not FUND_PATTERN.search(s)]
    first, sessions = bisect_left(days, CALLS_FROM), len(days)
    starts = month_starts(days)
    files = {y: sum(1 for d in days if d[:4] == str(y)) for y in GATE_YEARS}
    read = actions["split_read"] / actions["split_rows"] if actions["split_rows"] else 0.0
    bars = good = locked = uncompared = haircuts = 0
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
            for d in range(t, min(end, sessions - HORIZON)):
                got = day_signals(shares, groups[g], d, sessions)
                locked += got["locked"]
                uncompared += got["uncompared"]
                haircuts += got["haircuts"]
                found += [(days[d][:7], g, x) for x in got["signals"]]
        if progress and n % 24 == 0:
            progress(f"  read up to {days[t][:7]}")
    compared = len(found) / (len(found) + uncompared) if found or uncompared else 0.0
    gate = {"files": files, "files_ok": all(v >= GATE_FILES_A_YEAR for v in files.values()),
            "ratio_read": read, "ratio_ok": read >= GATE_RATIO_READ,
            "good_bars": good / bars if bars else 0.0, "bars_ok": bars > 0 and good / bars >= GATE_GOOD_BARS,
            "compared": compared, "compared_ok": compared >= GATE_COMPARED}
    gate["passed"] = gate["files_ok"] and gate["ratio_ok"] and gate["bars_ok"] and gate["compared_ok"]
    out: dict[str, Any] = {"gate": gate}
    if not gate["passed"]:
        return out
    out |= {"from": min(m for m, _, _ in found), "to": max(m for m, _, _ in found), "signals": len(found),
            "broken_bars": bars - good, "locked": locked, "uncompared": uncompared, "haircuts": haircuts, "patterns": []}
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
def _pct(x: float, digits: int = 2) -> str:
    return f"{x * 100:+.{digits}f}%"


def _t(x: float | None) -> str:
    return "n/a" if x is None else f"{x:+.1f}"


def format_result(r: dict[str, Any]) -> str:
    g = r["gate"]
    thin = min(g["files"].items(), key=lambda kv: kv[1]) if g["files"] else ("", 0)

    def mark(ok: bool) -> str:
        return "ok" if ok else "FAIL"
    lines = ["DATA GATE (pre-registered; checked before any measure is shown):",
             f"  [{mark(g['files_ok'])}] daily files in every year 2007-2025 >= {GATE_FILES_A_YEAR} (thinnest {thin[0]}: {thin[1]})",
             f"  [{mark(g['ratio_ok'])}] split and bonus ratios read >= {GATE_RATIO_READ:.0%} ({g['ratio_read']:.1%})",
             f"  [{mark(g['bars_ok'])}] good bars among the top 500 >= {GATE_GOOD_BARS:.1%} ({g['good_bars']:.2%})",
             f"  [{mark(g['compared_ok'])}] signals with {COMPARED_WITH} comparison shares >= {GATE_COMPARED:.0%} ({g['compared']:.1%})"]
    if not g["passed"]:
        return "\n".join(lines + ["  The gate FAILED: no result is shown."])
    lines += [f"THE CANDLE PATTERN TEST, run once ({PREREGISTRATION}): signals {r['from']} to {r['to']}. Each is judged from the "
              f"next open to the close {HORIZON} sessions after the pattern, against {COMPARED_WITH} similar shares without one.",
              "  pattern                          expected  signals  months    right   avg excess      t   "
              "thirds (first, middle, last)      verdict"]
    for p in r["patterns"]:
        word = ("too few to say" if not p["enough"] else "not real" if not p["real"] else
                "REAL, WORTH ACTING ON" if p["worth"] else "REAL, below the cost")
        lines.append(f"  {p['name']:<32} {'better' if p['sign'] > 0 else 'worse':<8} {p['signals']:>8}  {p['months']:>6}   {p['hit']:.1%}   "
                     f"{_pct(p['excess']):>10}  {_t(p['t']):>5}   {', '.join(_pct(x) for x in p['thirds']):<31}   {word}")
    lines.append(f"  Cost of one buy and one sell of Rs 25,000: {COST:.3%}. No tax.")
    lines.append("  Information only, never a verdict:")
    for p in r["patterns"]:
        lines.append(f"    {p['name']}: {p['rose']:.1%} rose at all; against all shares in the group {_pct(p['against_all'])}; "
                     + "; ".join(f"after {h} right {m['hit']:.1%}, excess {_pct(m['excess'])}, t {_t(m['t'])}" for h, m in p["horizons"].items()))
        lines.append("      by size: " + "; ".join(f"{k} right {m['hit']:.1%} of {m['signals']}, excess {_pct(m['excess'])}, t {_t(m['t'])}"
                                                    for k, m in p["groups"].items()))
        lines.append("      by year: " + ", ".join(f"{y} {_pct(v, 1)}" for y, v in p["years"].items()))
    lines.append(f"  {r['signals']} signals counted; left out: {r['locked']} that could not be traded the next day, {r['uncompared']} without "
                 f"{COMPARED_WITH} comparison shares. {r['haircuts']} took the 30% haircut. {r['broken_bars']} broken bars dropped.")
    return "\n".join(lines)


def read_folder(folder: Path) -> tuple[list[str], Callable[[str], list[dict[str, Any]]], Callable[[str, str], str],
                                       dict[str, Any]] | None:   # pragma: no cover
    """(sessions, one session's rows, the ticker's name today, corporate actions) from the outlook test's data folder."""
    import requests

    from .index_history import current_symbol, load_symbol_changes
    from .nse import NSEClient
    from .research_india import UDIFF_FROM, fetch_actions, parse_actions, with_mends
    bhav = folder / "bhav"
    days = sorted({f.name[:10] for f in bhav.glob("*.csv") if DATA_FROM <= f.name[:10] <= DATA_TO})
    if not days:
        print(f"No daily files in {bhav}: give the outlook test's data folder.")
        return None
    print(f"{len(days)} daily files, {days[0]} to {days[-1]}")
    renames = load_symbol_changes(requests.Session())
    olds = {old for old, _, _ in renames}
    actions = with_mends(parse_actions(fetch_actions(folder, NSEClient(), start=DATA_FROM, end="2026-12-25")), MENDS)

    def read_day(day: str) -> list[dict[str, Any]]:
        new = day >= UDIFF_FROM
        return parse_day((bhav / (f"{day}.udiff.csv" if new else f"{day}.csv")).read_text(encoding="latin-1"), new)
    return days, read_day, lambda s, d: current_symbol(s, d, renames) if s in olds else s, actions


def load(folder: Path) -> tuple[list[str], dict[str, Share], dict[str, Any], dict[str, Any]] | None:   # pragma: no cover
    """(sessions, shares, notes, corporate actions) from the outlook test's data folder; None when it is not one."""
    got = read_folder(folder)
    if got is None:
        return None
    days, read_day, rename, actions = got
    shares, info = build_shares(days, read_day, rename, actions)
    print(f"{len(shares)} symbols, {sum(len(s.k) for s in shares.values())} bars, {info['dividends_skipped']} dividends skipped")
    return days, shares, info, actions


def main(argv: list[str]) -> int:   # pragma: no cover - the one real run, on NSE's files
    folder = Path(argv[1])
    done = folder / "candles_result.json"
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
        (folder / "candles_result.txt").write_text(text, encoding="utf-8")
    print(text)
    return 0 if result["gate"]["passed"] else 1


if __name__ == "__main__":   # pragma: no cover
    if len(sys.argv) != 2:
        raise SystemExit("usage: python -m trading_agent.research_candles <data folder>")
    raise SystemExit(main(sys.argv))
