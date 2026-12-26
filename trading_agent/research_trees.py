"""The pre-registered tree-model test (docs/research/preregistered-trees-2026-12-26.md): over the next 63 sessions, does a
tree model's top and bottom fifth of each size group do better than the Outlook ranking's, in months it was never
trained on, and do the candle shapes add anything to that model?

Data, size groups, ranking and outcome are the outlook test's own code (``research_outlook``), unchanged; the candles are
the candle test's (``research_candles``). scikit-learn is imported only inside the functions that fit a model: it is a
development requirement, not the server's.

A forecast test: no charges, no tax, no portfolio, and nothing here can reach a broker.
Run once: ``python -m trading_agent.research_trees <data folder>``.
"""
from __future__ import annotations

import json
import math
import statistics
import sys
from array import array
from bisect import bisect_left
from collections.abc import Callable
from pathlib import Path
from typing import Any

from . import research_outlook as ro
from .bulletin import classify_candle, rsi
from .research_candles import GATE_GOOD_BARS, MOVE_BARS, Share
from .research_india import FUND_PATTERN, LOOKBACK_SESSIONS, month_starts
from .screen import vol_from_closes
from .validation import newey_west_t

# --- fixed by the pre-registration (26 Dec 2026); do not edit --------------------------------------------------- #
CALLS_FROM = ro.CALLS_FROM           # the first month a fit may learn from
YEARS = range(2011, 2027)            # fitted at the start of each; only these years are judged
EMBARGO = 21                         # sessions between the end of a training outcome and the year being predicted
GROUPS = ("Large", "Mid", "Small", "Smaller")
WITH_RANKING = ("Mid", "Small", "Smaller")   # the ranking has no list for Large
PRICE_INPUTS = ("12-1 momentum", "6-month return", "60-day volatility", "21-bar return", "63-bar return", "5-bar return",
                "below the 52-week high", "against the 200-bar average", "20-day volatility", "largest day in 21 bars",
                "traded value", "traded value, 5 against 60", "RSI 14")
SHAPES = ("bullish engulfing", "bearish engulfing", "hammer", "shooting star", "doji")
CANDLE_INPUTS = (*SHAPES, "last body", "last upper shadow", "last lower shadow", "10-bar move before")
INPUTS = (*PRICE_INPUTS, *CANDLE_INPUTS, "size group")
SHAPE_BARS = 5
SETTINGS: dict[str, Any] = {"learning_rate": 0.05, "max_iter": 300, "max_leaf_nodes": 15, "min_samples_leaf": 200,
                            "l2_regularization": 1.0, "early_stopping": False, "random_state": 20261226}
LIBRARY = "1.10.0"
PASS_HIT = 0.52
OWN_T = 2.0                          # Mid, Small, Smaller: the model's own excess
PASS_T = 2.7                         # against the ranking, Large's own excess, and the candle inputs
GATE_INPUTS = 0.95
GATE_ROWS = 12_000
PREREGISTRATION = "docs/research/preregistered-trees-2026-12-26.md"
# ------------------------------------------------------------------------------------------------------------------ #
IMPORTANCE_REPEATS = 5               # information only
LEANED_ON = 5                        # information only: "leaned on" = among a year's five most important inputs


# --------------------------------------------------------------------------- #
# the inputs
# --------------------------------------------------------------------------- #
def price_inputs(c: ro.Cols, strength: list[float | None], t: int) -> list[float | None]:
    """Inputs 1 to 13 from the bars before session ``t``; ``strength`` is the RSI of every bar of the share."""
    n, adj = bisect_left(c.k, t), c.adj
    ranked = ro.stats_at(c, t)

    def ret(bars: int) -> float | None:
        return adj[n - 1] / adj[n - 1 - bars] - 1.0 if n > bars else None

    def value(sessions: int) -> float:
        return (c.cum[n] - c.cum[bisect_left(c.k, t - sessions)]) / sessions
    month = value(60)
    return [ranked["ret_12_1"], ranked["ret_6m"], ranked["vol_60d"], ret(21), ret(63), ret(5),
            adj[n - 1] / max(adj[n - 252:n]) - 1.0 if n >= 252 else None,
            adj[n - 1] / (sum(adj[n - 200:n]) / 200) - 1.0 if n >= 200 else None,
            vol_from_closes(list(adj[max(0, n - 21):n]), 20),
            max(adj[j] / adj[j - 1] - 1.0 for j in range(n - 21, n)) if n > 21 else None,
            value(LOOKBACK_SESSIONS), value(5) / month if month else None, strength[n - 1] if n else None]


def candle_inputs(s: Share, t: int) -> list[float | None]:
    """Inputs 14 to 22 from the good bars before session ``t``."""
    n = bisect_left(s.gk, t)
    out: list[float | None] = [None] * len(CANDLE_INPUTS)
    if n > SHAPE_BARS:
        seen: list[str] = []
        for j in range(n - SHAPE_BARS, n):
            seen += classify_candle({"open": s.o[j], "high": s.h[j], "low": s.lo[j], "close": s.c[j]},
                                    {"open": s.o[j - 1], "close": s.c[j - 1]})
        out[:len(SHAPES)] = [float(seen.count(x)) for x in SHAPES]
    if n and s.h[n - 1] > s.lo[n - 1]:
        o, h, lo, c = s.o[n - 1], s.h[n - 1], s.lo[n - 1], s.c[n - 1]
        out[5:8] = [abs(c - o) / (h - lo), (h - max(o, c)) / (h - lo), (min(o, c) - lo) / (h - lo)]
    if n > MOVE_BARS + 1:
        p = n - 2
        out[8] = (s.c[p] * s.f[p]) / (s.c[p - MOVE_BARS] * s.f[p - MOVE_BARS]) - 1.0
    return out


def standing(values: list[float | None]) -> list[float]:
    """Where each value stands among the others, 0 (lowest) to 1 (highest); equal values share the middle of their places,
    and an empty one stays empty (nan)."""
    order = sorted((v, i) for i, v in enumerate(values) if v is not None)
    out = [math.nan] * len(values)
    a = 0
    while a < len(order):
        b = a
        while b + 1 < len(order) and order[b + 1][0] == order[a][0]:
            b += 1
        for j in range(a, b + 1):
            out[order[j][1]] = (a + b) / 2 / (len(order) - 1) if len(order) > 1 else 0.5
        a = b + 1
    return out


def group_inputs(cols: dict[str, ro.Cols], shares: dict[str, Share], strength: dict[str, list[float | None]],
                 members: list[str], group: int, t: int) -> tuple[list[list[float]], list[int]]:
    """(one row of the 23 inputs a share, how many shares lack each input) for one group in one month."""
    raw = [price_inputs(cols[s], strength[s], t) + candle_inputs(shares[s], t) for s in members]
    columns = [list(x) for x in zip(*raw)]
    placed = [standing(x) for x in columns]
    return [[*row, float(group)] for row in zip(*placed)], [sum(1 for v in x if v is None) for x in columns]


# --------------------------------------------------------------------------- #
# the model
# --------------------------------------------------------------------------- #
def training_months(starts: list[int], first: int) -> list[int]:
    """The months a fit made at session ``first`` may learn from: their 63 sessions ended at least 21 sessions before."""
    return [t for t in starts if t + ro.HORIZON + EMBARGO <= first]


def fit(rows: Any, target: Any) -> Any:
    from sklearn.ensemble import HistGradientBoostingRegressor
    return HistGradientBoostingRegressor(**SETTINGS).fit(rows, target)


def ordered(rows: list[dict[str, Any]], scores: list[float]) -> list[dict[str, Any]]:
    """The group's shares by the model's score, best first (equal scores by name)."""
    return [r for _, _, r in sorted(((-x, r["symbol"], r) for x, r in zip(scores, rows)), key=lambda y: y[:2])]


def overlap(a: list[dict[str, Any]], b: list[dict[str, Any]]) -> dict[str, int]:
    """How many of list ``a``'s calls are also list ``b``'s, on each side."""
    q = len(a) // ro.FIFTH
    names_a, names_b = [r["symbol"] for r in a], [r["symbol"] for r in b]
    return {"better": len(set(names_a[:q]) & set(names_b[:q])), "worse": len(set(names_a[-q:]) & set(names_b[-q:]))}


def importance(model: Any, rows: Any, target: Any) -> list[float]:
    """Information only: how much worse the year's forecast gets when one input is shuffled."""
    from sklearn.inspection import permutation_importance
    got = permutation_importance(model, rows, target, scoring="neg_mean_squared_error", n_repeats=IMPORTANCE_REPEATS,
                                 random_state=SETTINGS["random_state"])
    return [float(x) for x in got.importances_mean]


# --------------------------------------------------------------------------- #
# the verdicts
# --------------------------------------------------------------------------- #
def _series(values: list[float]) -> dict[str, Any]:
    n = len(values) // 3
    return {"excess": statistics.fmean(values) if values else 0.0, "t": newey_west_t(values, ro.NW_LAGS),
            "thirds": [statistics.fmean(x) for x in (values[:n], values[n:2 * n], values[2 * n:])] if n else []}


def _clears(m: dict[str, Any], bar: float) -> bool:
    return m["t"] is not None and m["t"] >= bar and bool(m["thirds"]) and all(x > 0 for x in m["thirds"])


def verdict(group: str, which: str, model: list[dict[str, Any]], ranking: list[dict[str, Any]]) -> dict[str, Any]:
    """One side of one group. For Mid, Small and Smaller the model must pass on its own (hit rate and t) and beat the
    ranking (t and every third); for Large, with no ranking list to beat, its own excess carries the higher bar."""
    sign = 1.0 if which == "better" else -1.0
    own = ro.side(model, which)
    against = _series([sign * (m[f"{which}_excess"] - r[f"{which}_excess"]) for m, r in zip(model, ranking)])
    t = None if own["t"] is None else sign * own["t"]
    if group in WITH_RANKING:
        wins = own["hit"] >= PASS_HIT and t is not None and t >= OWN_T and _clears(against, PASS_T)
    else:
        wins = own["hit"] >= PASS_HIT and _clears({"t": t, "thirds": [sign * x for x in own["thirds"]]}, PASS_T)
    return {"calls": own["calls"], "hit": own["hit"], "excess": own["excess"], "t": own["t"], "thirds": own["thirds"],
            "against": against, "wins": wins}


def candle_verdict(full: dict[str, list[dict[str, Any]]], plain: dict[str, list[dict[str, Any]]]) -> dict[str, Any]:
    """The full model's better-minus-worse return less the no-candle model's, by month: the average of Mid, Small and
    Smaller, each counting the same, over the groups that month has."""
    by: dict[str, list[float]] = {}
    for g in WITH_RANKING:
        for a, b in zip(full[g], plain[g]):
            by.setdefault(a["month"], []).append((a["better_excess"] - a["worse_excess"]) - (b["better_excess"] - b["worse_excess"]))
    got = _series([statistics.fmean(v) for _, v in sorted(by.items())])
    return {**got, "months": len(by), "adds": _clears(got, PASS_T)}


def yearly(model: list[dict[str, Any]], ranking: list[dict[str, Any]], which: str) -> dict[str, dict[str, float]]:
    sign = 1.0 if which == "better" else -1.0
    years = sorted({m["month"][:4] for m in model})
    out = {}
    for y in years:
        pairs = [(m, r) for m, r in zip(model, ranking) if m["month"][:4] == y]
        calls = sum(m["calls"] for m, _ in pairs)
        out[y] = {"hit": sum(m[f"{which}_hits"] for m, _ in pairs) / calls if calls else 0.0,
                  "excess": statistics.fmean(m[f"{which}_excess"] for m, _ in pairs),
                  "against": statistics.fmean(sign * (m[f"{which}_excess"] - r[f"{which}_excess"]) for m, r in pairs)}
    return out


# --------------------------------------------------------------------------- #
# the run
# --------------------------------------------------------------------------- #
def run(days: list[str], cols: dict[str, ro.Cols], shares: dict[str, Share], funds: set[str], actions: dict[str, Any],
        progress: Callable[[str], None] | None = None) -> dict[str, Any]:
    """The gate, then (only when it passes) a fit a year, the nine verdicts and the information beside them."""
    say = progress or (lambda _text: None)
    names = [s for s in cols if s in shares and s not in funds and not FUND_PATTERN.search(s)]
    everyone = month_starts(days)
    first_call = bisect_left(days, CALLS_FROM)
    starts = [t for t in everyone if t >= first_call and t + ro.HORIZON < len(days)]
    strength = {s: rsi(list(cols[s].adj)) for s in names}
    ranked: dict[tuple[int, str], list[dict[str, Any]]] = {}      # (month, group) -> its shares, the ranking's best first
    inputs: dict[tuple[int, str], list[list[float]]] = {}
    targets: dict[tuple[int, str], list[float]] = {}
    skipped = {g: 0 for g in GROUPS}
    empty = [0] * (len(INPUTS) - 1)
    haircuts = bars = good = 0
    for n, t in enumerate(starts, 1):
        groups = ro.groups_at(cols, names, t)
        after = bisect_left(everyone, t) + 1
        end = everyone[after] if after < len(everyone) else len(days)
        for number, g in enumerate(GROUPS):
            if g != ro.SMALLER:                                   # the 500 most traded: are their candles sound?
                for sym in groups[g]:
                    k, gk = cols[sym].k, shares[sym].gk
                    bars += bisect_left(k, end) - bisect_left(k, t)
                    good += bisect_left(gk, end) - bisect_left(gk, t)
            rows = ro.rank_group(cols, groups[g], t)
            if len(rows) < ro.MIN_RANKED:
                skipped[g] += 1
                continue
            members = [r["symbol"] for r in rows]
            inputs[t, g], lacking = group_inputs(cols, shares, strength, members, number, t)
            empty = [a + b for a, b in zip(empty, lacking)]
            got = [ro.outcome(cols[s], t) for s in members]
            haircuts += sum(1 for _, stopped in got if stopped)
            targets[t, g] = standing([r for r, _ in got])
            ranked[t, g] = rows
        if n % 24 == 0:
            say(f"  read {n} of {len(starts)} months")
    total = sum(len(x) for x in ranked.values())
    plan: dict[int, tuple[list[tuple[int, str]], list[tuple[int, str]]]] = {}   # year -> (learns from, is judged on)
    for year in YEARS:
        first = bisect_left(days, f"{year}-01-01")
        allowed = set(training_months(starts, first))
        plan[year] = ([x for x in ranked if x[0] in allowed], [x for x in ranked if days[x[0]][:4] == str(year)])
    judged = [t for t in starts if int(days[t][:4]) in YEARS]
    fits = {year: sum(len(ranked[x]) for x in learn) for year, (learn, _) in plan.items()}
    files = {y: sum(1 for d in days if d[:4] == str(y)) for y in ro.GATE_YEARS}
    read = actions["split_read"] / actions["split_rows"] if actions["split_rows"] else 0.0
    enough = {g: sum(1 for t in judged if (t, g) in ranked) / len(judged) if judged else 0.0 for g in GROUPS if g != ro.SMALLER}
    known = {name: 1 - empty[i] / total if total else 0.0 for i, name in enumerate(PRICE_INPUTS)}
    gate = {"files": files, "files_ok": all(v >= ro.GATE_FILES_A_YEAR for v in files.values()),
            "ratio_read": read, "ratio_ok": read >= ro.GATE_RATIO_READ,
            "good_bars": good / bars if bars else 0.0, "bars_ok": bars > 0 and good / bars >= GATE_GOOD_BARS,
            "months_ranked": enough, "ranked_ok": all(v >= ro.GATE_MONTHS_RANKED for v in enough.values()),
            "known": known, "known_ok": all(v >= GATE_INPUTS for v in known.values()),
            "fits": fits, "fits_ok": all(v >= GATE_ROWS for v in fits.values())}
    gate["passed"] = all(gate[x] for x in ("files_ok", "ratio_ok", "bars_ok", "ranked_ok", "known_ok", "fits_ok"))
    out: dict[str, Any] = {"gate": gate}
    if not gate["passed"]:
        return out

    import numpy as np
    drop = [i for i, name in enumerate(INPUTS) if name not in CANDLE_INPUTS]
    months: dict[str, dict[str, list[dict[str, Any]]]] = {who: {g: [] for g in GROUPS} for who in ("model", "plain", "ranking")}
    shared = {g: {"better": 0, "worse": 0} for g in GROUPS}
    weights = [0.0] * len(INPUTS)
    leaned: dict[str, int] = {name: 0 for name in CANDLE_INPUTS}
    seen = 0
    for year, (learn, judge) in plan.items():
        if not judge:
            continue
        x = np.array([row for key in learn for row in inputs[key]])
        y = np.array([v for key in learn for v in targets[key]])
        model, plain = fit(x, y), fit(x[:, drop], y)
        for t, g in judge:
            rows, now, month = ranked[t, g], np.array(inputs[t, g]), days[t][:7]
            by_model = ordered(rows, model.predict(now).tolist())
            by_plain = ordered(rows, plain.predict(now[:, drop]).tolist())
            for who, order in (("model", by_model), ("plain", by_plain), ("ranking", rows)):
                months[who][g].append({"month": month, **ro.month_result(cols, order, t)})
            for which, same in overlap(by_model, rows).items():
                shared[g][which] += same
        x = np.array([row for key in judge for row in inputs[key]])
        got_weights = importance(model, x, np.array([v for key in judge for v in targets[key]]))
        weights = [a + b * len(x) for a, b in zip(weights, got_weights)]
        seen += len(x)
        for i in sorted(range(len(INPUTS)), key=lambda j: -got_weights[j])[:LEANED_ON]:
            if INPUTS[i] in leaned:
                leaned[INPUTS[i]] += 1
        say(f"  fitted and scored {year}: learned from {fits[year]} rows")
    out |= {"from": days[judged[0]], "to": days[judged[-1]], "judged_months": len(judged), "rows": total, "judged_rows": seen,
            "haircuts": haircuts, "skipped": skipped,
            "empty": {name: empty[i] for i, name in enumerate(INPUTS[:-1]) if empty[i]}, "groups": {},
            "candles": candle_verdict(months["model"], months["plain"]),
            "importance": {name: weights[i] / seen for i, name in enumerate(INPUTS)}, "candles_leaned_on": leaned,
            "years_fitted": sum(1 for _, judge in plan.values() if judge)}
    for g in GROUPS:
        model_months, plain_months, ranking_months = (months[who][g] for who in ("model", "plain", "ranking"))
        out["groups"][g] = {"months": len(model_months)} | {which: {
            **verdict(g, which, model_months, ranking_months),
            "ranking": {x: ro.side(ranking_months, which)[x] for x in ("hit", "excess", "t")},
            "plain": {x: verdict(g, which, plain_months, ranking_months)[x] for x in ("hit", "excess", "t", "against")},
            "shared": shared[g][which], "years": yearly(model_months, ranking_months, which)} for which in ("better", "worse")}
    return out


def _pct(x: float, digits: int = 1) -> str:
    return f"{x * 100:+.{digits}f}%"


def _t(x: float | None) -> str:
    return "n/a" if x is None else f"{x:+.1f}"


def format_result(r: dict[str, Any]) -> str:
    g = r["gate"]

    def mark(ok: bool) -> str:
        return "ok" if ok else "FAIL"
    thin = min(g["files"].items(), key=lambda kv: kv[1])
    least = min(g["known"].items(), key=lambda kv: kv[1])
    small = min(g["fits"].items(), key=lambda kv: kv[1])
    lines = ["DATA GATE (pre-registered; checked before any model is fitted):",
             f"  [{mark(g['files_ok'])}] daily files in every year {ro.GATE_YEARS[0]}-{ro.GATE_YEARS[-1]} >= {ro.GATE_FILES_A_YEAR} (thinnest {thin[0]}: {thin[1]})",
             f"  [{mark(g['ratio_ok'])}] split and bonus ratios read >= {ro.GATE_RATIO_READ:.0%} ({g['ratio_read']:.1%})",
             f"  [{mark(g['bars_ok'])}] good bars among the top 500 >= {GATE_GOOD_BARS:.1%} ({g['good_bars']:.2%})",
             f"  [{mark(g['ranked_ok'])}] Large, Mid and Small with >= {ro.MIN_RANKED} rows in >= {ro.GATE_MONTHS_RANKED:.0%} of judged months ("
             + ", ".join(f"{k} {v:.0%}" for k, v in g["months_ranked"].items()) + ")",
             f"  [{mark(g['known_ok'])}] inputs 1 to 13 known for >= {GATE_INPUTS:.0%} of rows (least: {least[0]}, {least[1]:.1%})",
             f"  [{mark(g['fits_ok'])}] every yearly fit has >= {GATE_ROWS:,} rows (smallest {small[0]}: {small[1]:,})"]
    if not g["passed"]:
        return "\n".join(lines + ["  The gate FAILED: no model was fitted and no result is shown."])
    lines += [f"THE TREE-MODEL TEST, run once ({PREREGISTRATION}): {r['judged_months']} months judged, {r['from']} to {r['to']}, "
              f"by {r['years_fitted']} yearly fits. Each call is judged {ro.HORIZON} sessions later, as in the outlook test.",
              "  'against' is the model's list less the ranking's, turned so that above 0 always means the model did better.",
              "  group    side    calls    right   avg excess      t   against      t   thirds of against (Large: of its own)   verdict"]
    for name, d in r["groups"].items():
        for which in ("better", "worse"):
            s = d[which]
            thirds = s["against"]["thirds"] if name in WITH_RANKING else s["thirds"]
            lines.append(f"  {name:<8} {which:<6} {s['calls']:>6}   {s['hit']:.1%}   {_pct(s['excess']):>9}  {_t(s['t']):>5}   "
                         f"{_pct(s['against']['excess'], 2):>7}  {_t(s['against']['t']):>5}   {', '.join(_pct(x, 2) for x in thirds):<38}   "
                         f"{'WINS' if s['wins'] else 'does not win'}")
    c = r["candles"]
    lines += [f"  The candle inputs, Mid, Small and Smaller together, {c['months']} months: {_pct(c['excess'], 2)} a month, t {_t(c['t'])}, "
              f"thirds {', '.join(_pct(x, 2) for x in c['thirds'])}: {'ADD SOMETHING to this model' if c['adds'] else 'do not add anything to this model'}.",
              "  A win is on years used before: it earns the trial on new prices the plan describes, and nothing else.",
              "  Information only, never a verdict:"]
    for name, d in r["groups"].items():
        for which in ("better", "worse"):
            s = d[which]
            lines.append(f"    {name} {which}: the ranking's list right {s['ranking']['hit']:.1%}, excess {_pct(s['ranking']['excess'])}, t {_t(s['ranking']['t'])}; "
                         f"the model without candles right {s['plain']['hit']:.1%}, excess {_pct(s['plain']['excess'])}, against the ranking "
                         f"{_pct(s['plain']['against']['excess'], 2)}, t {_t(s['plain']['against']['t'])}; own thirds {', '.join(_pct(x) for x in s['thirds'])}; "
                         f"{s['shared'] / s['calls'] if s['calls'] else 0:.0%} of the model's calls were also the ranking's.")
            lines.append("      by year (right, excess, against): " + ", ".join(
                f"{y} {v['hit']:.0%} {_pct(v['excess'])} {_pct(v['against'])}" for y, v in s["years"].items()))
    top = sorted(r["importance"].items(), key=lambda kv: -kv[1])
    lines += ["    inputs by how much the forecast worsens without them (x 1,000,000): " + ", ".join(f"{k} {v * 1e6:.0f}" for k, v in top),
              f"    years, of {r['years_fitted']}, with a candle input among the five that mattered most: "
              + (", ".join(f"{k} {v}" for k, v in r["candles_leaned_on"].items() if v) or "none"),
              f"  {r['rows']} rows, {r['judged_rows']} of them judged; {r['haircuts']} took the 30% haircut. Group-months skipped (under "
              f"{ro.MIN_RANKED} shares): " + ", ".join(f"{k} {v}" for k, v in r["skipped"].items()) + ".",
              "  Empty inputs: " + (", ".join(f"{k} {v}" for k, v in r["empty"].items()) or "none") + ".",
              "  A forecast test, not a trading test: no charges, no tax. Groups are by traded value, not company value."]
    return "\n".join(lines)


def library_version() -> str | None:
    try:
        import sklearn
    except ImportError:
        return None
    return str(sklearn.__version__)


def main(argv: list[str]) -> int:
    folder = Path(argv[1])
    done = folder / "trees_result.json"
    if done.exists():
        print(f"This test has been run ({done}); it is run once.")
        return 2
    version = library_version()
    if version != LIBRARY:
        print(f"This test needs scikit-learn {LIBRARY} (found: {version or 'none'}): pip install scikit-learn=={LIBRARY}")
        return 1
    from .research_candles import build_shares, read_folder
    got = read_folder(folder)
    if got is None:
        return 1
    days, read_day, rename, actions = got
    cols, info = ro.build_columns(days, read_day, rename, actions)
    for c in cols.values():
        c.raw = c.val = array("d")                                # not read here; the memory is
    shares, _ = build_shares(days, read_day, rename, actions)
    print(f"{len(cols)} symbols, {sum(len(c.k) for c in cols.values())} bars, {info['dividends_skipped']} dividends skipped; "
          f"scikit-learn {version}")
    result = {"scikit_learn": version, **run(days, cols, shares, info["funds"], actions, progress=print)}
    text = format_result(result)
    if result["gate"]["passed"]:
        done.write_text(json.dumps(result, indent=1), encoding="utf-8")
        (folder / "trees_result.txt").write_text(text, encoding="utf-8")
    print(text)
    return 0 if result["gate"]["passed"] else 1


if __name__ == "__main__":   # pragma: no cover
    if len(sys.argv) != 2:
        raise SystemExit("usage: python -m trading_agent.research_trees <data folder>")
    raise SystemExit(main(sys.argv))
