"""The 3-month outlook for the phone: today's "likely better" and "likely worse" lists in each size group, by the
ranking and the group rule of the pre-registered test (docs/research/result-outlook-2026-12-25.md), run by the very
code that test ran (``research_outlook``). Each list carries the hit rate the test measured; a group whose verdict
failed carries none and no list.

Read-only: NSE's public daily files, symbol changes and corporate actions. Nothing here knows a broker or an order.
Off unless APP_OUTLOOK is on. The first run downloads about 400 daily files (cached under ``cache/outlook``).
"""
from __future__ import annotations

import json
import statistics
import tempfile
from bisect import bisect_left
from collections.abc import Callable
from datetime import date, datetime, time as dtime, timedelta
from pathlib import Path
from typing import Any

from . import research_outlook as ro
from .state import atomic_write
from .timezones import IST

# The hit rates the test measured, Oct 2007 to Sep 2026. None: that side failed its verdict, so no list is shown.
# Changed only by a new dated test, never by hand.
TESTED: dict[str, dict[str, float | None]] = {
    "Large": {"better": None, "worse": None},
    "Mid": {"better": 0.541, "worse": 0.577},
    "Small": {"better": 0.550, "worse": 0.583},
    ro.SMALLER: {"better": 0.544, "worse": 0.584},
}
RESULT = "docs/research/result-outlook-2026-12-25.md"
SESSIONS = 400                 # a year of bars to rank on, and the 63 sessions a saved call is scored over
PUBLISHED = dtime(19, 30)      # NSE's file for a day is out by then
FELL_HARD = -0.15              # the middle share's 63-session return: at or below this the ranking has failed before (2009, 2020)
CALLS_FILE = "outlook_calls.json"
KEEP_MONTHS = 36
JUMP = 0.25


def wanted_days(now: datetime) -> list[str]:
    """The weekdays whose file is asked for: about SESSIONS sessions back, today only once it is published."""
    local = now.astimezone(IST)
    d = local.date() if local.time() >= PUBLISHED else local.date() - timedelta(days=1)
    out: list[str] = []
    while len(out) < int(SESSIONS * 1.08):   # holidays are about one weekday in thirteen
        if d.weekday() < 5:
            out.append(d.isoformat())
        d -= timedelta(days=1)
    return out[::-1]


def download(folder: Path, days: list[str], session: Any, today: date) -> list[str]:
    """The days with a file (cached). A recent "no file" is asked again: it may be a file that was only late."""
    from .research_india import UDIFF_FROM, fetch_bhav
    bhav = folder / "bhav"
    have = []
    for day in days:
        new = day >= UDIFF_FROM
        f, miss = bhav / (f"{day}.udiff.csv" if new else f"{day}.csv"), bhav / (f"{day}.udiff.none" if new else f"{day}.none")
        if not f.exists():
            if miss.exists() and (today - date.fromisoformat(day)).days <= 4:
                miss.unlink()
            if not miss.exists():
                fetch_bhav(day, bhav, session)
        if f.exists():
            have.append(day)
    return have


def lists(days: list[str], cols: dict[str, ro.Cols], funds: set[str]) -> dict[str, Any]:
    """Today's groups and lists from every bar so far, and how the middle share did over the last 63 sessions."""
    names = [s for s in cols if s not in funds and not ro.FUND_PATTERN.search(s)]
    t = len(days)
    groups: dict[str, Any] = {}
    recent: list[float] = []
    for g, members in ro.groups_at(cols, names, t).items():
        rows = ro.rank_group(cols, members, t)
        for r in rows:
            adj = cols[r["symbol"]].adj
            if len(adj) > ro.HORIZON:
                recent.append(adj[-1] / adj[-1 - ro.HORIZON] - 1)
        q = len(rows) // ro.FIFTH if len(rows) >= ro.MIN_RANKED else 0

        def item(r: dict[str, Any]) -> dict[str, Any]:
            adj = cols[r["symbol"]].adj[-ro.TRADING_DAYS["12m"]:]
            # NSE's price bands stop most shares at 20% a day: a bigger move is likely a demerger or a missed split
            jump = any(not 1 - JUMP < b / a < 1 + JUMP for a, b in zip(adj, adj[1:]))
            return {"symbol": r["symbol"], "price": cols[r["symbol"]].raw[-1], "ret_6m": r["ret_6m"], "ret_12_1": r["ret_12_1"],
                    "jump": jump or None}
        groups[g] = {"ranked": len(rows), "tested": TESTED[g],
                     "better": [item(r) for r in rows[:q]] if TESTED[g]["better"] else [],
                     "worse": [item(r) for r in rows[::-1][:q]] if TESTED[g]["worse"] else []}
    middle = statistics.median(recent) if recent else None
    return {"groups": groups, "market_3m": middle, "fell_hard": middle is not None and middle <= FELL_HARD}


def keep_score(path: Path, days: list[str], cols: dict[str, ro.Cols], funds: set[str], now: datetime) -> list[dict[str, Any]]:
    """Saves this month's calls the first time they can be made (from the bars before the month's first session, as in
    the test) and marks a saved month right or wrong once its 63 sessions are over. Returns the months, newest first."""
    try:
        book = json.loads(path.read_text(encoding="utf-8"))
        months = book["months"] if isinstance(book["months"], dict) else {}
    except (OSError, ValueError, KeyError, TypeError):
        months = {}
    names = [s for s in cols if s not in funds and not ro.FUND_PATTERN.search(s)]
    t0 = ro.month_starts(days)[-1]
    month = days[t0][:7]
    if month not in months and t0 > ro.TRADING_DAYS["12m"]:
        saved: dict[str, Any] = {}
        for g, members in ro.groups_at(cols, names, t0).items():
            rows = ro.rank_group(cols, members, t0)
            if len(rows) >= ro.MIN_RANKED and (TESTED[g]["better"] or TESTED[g]["worse"]):
                saved[g] = [r["symbol"] for r in rows]   # best first: the top fifth is "better", the bottom fifth "worse"
        months[month] = {"date": days[t0], "saved_at": now.astimezone(IST).isoformat(timespec="seconds"), "ranked": saved, "score": None}
    for m in months.values():
        t = bisect_left(days, m["date"])
        if m.get("score") is not None or t >= len(days) or days[t] != m["date"] or t + ro.HORIZON >= len(days):
            continue
        score: dict[str, Any] = {}
        for g, symbols in m["ranked"].items():
            got = [ro.outcome(cols[s], t)[0] if s in cols else None for s in symbols]
            known = [x for x in got if x is not None]
            if len(known) < ro.MIN_RANKED:
                continue
            middle, q = statistics.median(known), len(symbols) // ro.FIFTH
            top, bottom = [x for x in got[:q] if x is not None], [x for x in got[len(got) - q:] if x is not None]
            score[g] = {"better": [sum(1 for x in top if x > middle), len(top)], "worse": [sum(1 for x in bottom if x < middle), len(bottom)]}
        m["score"] = score
    months = dict(sorted(months.items())[-KEEP_MONTHS:])
    atomic_write(path, json.dumps({"months": months}))
    return [{"month": k, "date": m["date"], "score": m["score"]} for k, m in sorted(months.items(), reverse=True)]


def build(state_dir: Path, now: datetime, *, session_factory: Callable[[], Any] | None = None,
          client_factory: Callable[[], Any] | None = None, last: dict[str, Any] | None = None) -> dict[str, Any]:
    """The outlook as of the newest NSE file. ``last`` (the doc saved before) is returned as it is when no newer file
    has come, so the ranking is worked out once a day however often this is asked."""
    import requests

    from .index_history import current_symbol, load_symbol_changes
    from .nse import NSEClient
    from .research_india import fetch_actions, fetch_bhav, parse_actions
    folder = Path(state_dir) / "cache" / "outlook"
    session = (session_factory or requests.Session)()
    days = download(folder, wanted_days(now), session, now.astimezone(IST).date())[-SESSIONS:]
    if len(days) <= ro.TRADING_DAYS["12m"]:
        raise LookupError(f"only {len(days)} NSE daily files so far")
    if last and last.get("prices_as_of") == days[-1] and last.get("groups"):
        return last
    renames = load_symbol_changes(session)
    olds = {old for old, _, _ in renames}
    with tempfile.TemporaryDirectory() as tmp:   # the actions change daily: nothing of them is kept
        end = (date.fromisoformat(days[-1]) + timedelta(days=1)).isoformat()
        actions = parse_actions(fetch_actions(Path(tmp), (client_factory or NSEClient)(), start=days[0], end=end))
    cols, info = ro.build_columns(days, lambda d: fetch_bhav(d, folder / "bhav", None),
                                  lambda s, d: current_symbol(s, d, renames) if s in olds else s, actions)
    doc = lists(days, cols, info["funds"])
    doc.update(prices_as_of=days[-1], horizon_sessions=ro.HORIZON, result=RESULT,
               history=keep_score(Path(state_dir) / CALLS_FILE, days, cols, info["funds"], now))
    return doc
