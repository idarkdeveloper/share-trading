"""Did my shares beat the index fund? In rupees and after charges, from the imported Groww reports (groww_reports.py).

Every purchase in the Stocks P&L report is set beside the same rupees put into the Nifty 50 fund (NIFTYBEES) on the same day and
taken out on the day of the sale, or on the day the report prices the shares still held. The difference is that purchase's lead over the fund (negative: it
fell behind). Added up they give each share's lead and, less charges and with dividends, the total.

* **Charges:** the owner's are the report's own total. The fund side pays this project's cost estimate for one order a day each way
  (a fund holder would not split it by share). Same-day trades put nothing into the fund, so they cost it nothing.
* **Dividends:** the owner's come from the Dividend Report; the fund's are inside its dividend-adjusted price.
* **No total rather than a wrong one:** with sales missing, a gap between reports, a day without a price or a report that stops
  before the last finished month, ``state`` is "waiting" and ``why`` says what is missing.

``build`` is pure. ``record`` keeps the lead at each month's end in ``state/monthly_report.json``; the change in it is the month's
result. Information only: nothing places an order, feeds a rule, or calls Groww or Claude.
"""

from __future__ import annotations

import json
import logging
import math
from bisect import bisect_right
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from .costs import IndianDeliveryCosts
from .report_analysis import BENCHMARKS, pnl_summary
from .timezones import IST

log = logging.getLogger(__name__)

FUND, FUND_LABEL = BENCHMARKS[0]
MONTHS_FILE = "monthly_report.json"
LARGE_SHARE = 0.10        # a holding above this part of the shares held is named
TOP = 3
FEW_MONTHS = 12           # below this many saved months the reader is told that a month or two proves nothing
MAX_PRICE_AGE_DAYS = 10   # the fund's last close before a day; older than this is a hole in the prices, not a holiday
_FUND_COSTS = IndianDeliveryCosts(stt_pct=0.0)   # an index fund's sale is taxed at 0.001%, not a share's 0.1%: nothing here


def today_ist() -> date:
    return datetime.now(IST).date()


def _day(d: date) -> str:
    return f"{d.day} {d:%b %Y}"


def _iso(v: Any) -> date | None:
    try:
        return date.fromisoformat(v)
    except (TypeError, ValueError):
        return None


def month_end(d: date) -> date:
    return (d.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)


def fund_series(prices: Any) -> dict[str, float]:
    """The fund's dividend-adjusted closes, date -> close. Empty when the price service has none."""
    try:
        return {str(b["date"])[:10]: float(b.get("adj_close") or b["close"]) for b in prices.history(FUND, "5y") if b.get("close")}
    except Exception as e:  # noqa: BLE001 - said in the report ("no price"), never an error page
        log.warning("%s unavailable for the monthly report: %s", FUND, e)
        return {}


class _Closes:
    def __init__(self, series: dict[str, float]):
        rows = sorted((d, p) for d, p in series.items() if math.isfinite(p) and p > 0)
        self._days, self._px = [d for d, _ in rows], [p for _, p in rows]

    def at(self, day: date) -> float | None:
        i = bisect_right(self._days, day.isoformat()) - 1
        if i < 0 or (day - date.fromisoformat(self._days[i])).days > MAX_PRICE_AGE_DAYS:
            return None
        return self._px[i]


def _missing(pnl: dict[str, Any], to: date | None, today: date) -> list[str]:
    s = pnl_summary(pnl)
    if to is None:
        return ["The report does not say which dates it covers."]
    out = []
    due = today.replace(day=1) - timedelta(days=1)
    if to < due:
        out.append(f"The Stocks P&L report stops on {_day(to)}. Import one that runs to {_day(due)}.")
    start = _iso(s["sales_missing_before"])
    if start:
        out.append(f"You bought shares before the reports start on {_day(start)}, so earlier sales are missing. Import the older report too.")
    for g in s["gaps"]:
        a, b = _iso(g.get("from")), _iso(g.get("to"))
        if a and b:
            out.append(f"No report covers {_day(a)} to {_day(b)}, so sales then are missing.")
    return out


def _dividends(div: dict[str, Any] | None, start: date, to: date, as_of: date) -> tuple[float, str | None]:
    if not div:
        return 0.0, "Your dividends are not counted: import the Dividend Report. The fund's are counted."
    got = sum(float(r["amount"]) for r in div.get("rows") or [] if start <= date.fromisoformat(r["ex_date"]) <= as_of)
    first, last = _iso(div.get("from")), _iso(div.get("to"))
    if last and last < to:
        return got, f"Your dividends are counted only to {_day(last)}: import a newer Dividend Report."
    if first and first > start:
        return got, f"Your dividends before {_day(first)} are not counted: import a longer Dividend Report."
    return got, None


def _month_change(to: date, lead: float, with_dividends: bool, months: dict[str, Any]) -> dict[str, Any] | None:
    """The change since the newest earlier month that was saved, or None. Only between month ends, and only between two totals
    that both have, or both lack, the dividends: otherwise a newly imported Dividend Report would look like a good month."""
    if to != month_end(to):
        return None
    before = [k for k in months if k < to.isoformat()[:7]]
    prev = months[max(before)] if before else None
    if not prev or prev.get("with_dividends") is not with_dividends:
        return None
    return {"since": prev["to"], "before": prev["lead"], "change": round(lead - prev["lead"], 2)}


def build(data: dict[str, Any], series: dict[str, float], months: dict[str, Any], today: date) -> dict[str, Any] | None:
    """The report from the imported data (``groww_reports.load``), the fund's closes and the saved months. None without a P&L
    report. ``state`` "waiting" has no figure of its own, only ``why`` and the last month saved."""
    pnl = data.get("pnl")
    if not pnl:
        return None
    lots = [*((lot, False) for lot in pnl.get("realised") or []), *((lot, True) for lot in pnl.get("unrealised") or [])]
    to = _iso(pnl.get("to"))
    why = _missing(pnl, to, today)
    closes = _Closes(series)
    shares: dict[str, dict[str, Any]] = {}
    fund_buys: dict[date, float] = {}
    fund_sales: dict[date, float] = {}
    mine = fund = 0.0
    no_price: set[date] = set()
    for lot, held in lots:
        buy, end = date.fromisoformat(lot["buy_date"]), date.fromisoformat(lot["end_date"])
        paid, got = float(lot["buy_value"]), float(lot["end_value"])
        s = shares.setdefault(lot.get("isin") or lot["name"], {"name": lot["name"], "lead": 0.0, "held": 0.0})
        fund_got = paid
        if buy != end and not lot.get("intraday"):
            p0, p1 = closes.at(buy), closes.at(end)
            if p0 is None or p1 is None:
                no_price.update(d for d, p in ((buy, p0), (end, p1)) if p is None)
                continue
            fund_got = paid * p1 / p0
            fund_buys[buy] = fund_buys.get(buy, 0.0) + paid
            if not held:
                fund_sales[end] = fund_sales.get(end, 0.0) + fund_got
        mine += got - paid
        fund += fund_got - paid
        s["lead"] += got - fund_got
        s["held"] += got if held else 0.0
    if no_price:
        first = min(no_price)
        why.append(f"No {FUND_LABEL} fund price for {_day(first)}" + (f" and {len(no_price) - 1} other day{'s' if len(no_price) > 2 else ''}." if len(no_price) > 1 else "."))
    saved = max(months.values(), key=lambda m: m["to"], default=None)
    if why or to is None or not lots:
        return {"state": "waiting", "why": why or ["The report has no trades."],
                "last": {"to": saved["to"], "lead": saved["lead"]} if saved else None}
    as_of = max([date.fromisoformat(lot["end_date"]) for lot, held in lots if held] or [to])
    start = min(date.fromisoformat(lot["buy_date"]) for lot, _ in lots)
    div = data.get("dividends")
    dividends, note = _dividends(div, start, to, as_of)
    charges = float(pnl.get("charges_total") or 0.0)
    fund_charges = sum(_FUND_COSTS.charges("buy", v) for v in fund_buys.values()) + sum(_FUND_COSTS.charges("sell", v) for v in fund_sales.values())
    yours, theirs = round(mine - charges + dividends, 2), round(fund - fund_charges, 2)
    lead = round(yours - theirs, 2)
    notes = [note] if note else []
    stated = [pnl.get("realised_pnl"), pnl.get("unrealised_pnl")]
    if all(isinstance(v, (int, float)) for v in stated) and abs(sum(stated) - mine) > 5:
        notes.append(f"The report's own profit differs from its trades by ₹{abs(sum(stated) - mine):,.0f}. The trades are used here.")
    ranked = sorted(({"name": s["name"], "lead": round(s["lead"], 2)} for s in shares.values()), key=lambda s: -s["lead"])
    held_total = sum(s["held"] for s in shares.values())
    large = sorted(({"name": s["name"], "share": round(s["held"] / held_total, 4)} for s in shares.values()
                    if held_total > 0 and s["held"] / held_total > LARGE_SHARE), key=lambda s: -s["share"])
    ends_month = to == month_end(to)
    count = len({*months, *([to.isoformat()[:7]] if ends_month else [])})
    return {"state": "ready", "from": start.isoformat(), "to": to.isoformat(), "as_of": as_of.isoformat(), "fund_label": FUND_LABEL,
            "yours": yours, "fund": theirs, "lead": lead, "charges": round(charges, 2), "fund_charges": round(fund_charges, 2),
            "dividends": round(dividends, 2), "with_dividends": bool(div), "notes": notes, "month_end": ends_month,
            "month": _month_change(to, lead, bool(div), months),
            "helped": [s for s in ranked if s["lead"] > 0][:TOP], "hurt": [s for s in reversed(ranked) if s["lead"] < 0][:TOP],
            "large": large, "months": count, "few_months": count < FEW_MONTHS}


# --------------------------------------------------------------------------- #
# the saved months
# --------------------------------------------------------------------------- #
def load_months(state_dir: Path) -> dict[str, Any]:
    try:
        rows = json.loads((Path(state_dir) / MONTHS_FILE).read_text(encoding="utf-8"))["months"]
        return {k: v for k, v in rows.items() if _iso(v.get("to")) and isinstance(v.get("lead"), (int, float))}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return {}


def record(state_dir: Path, report: dict[str, Any] | None) -> bool:
    """Keep the lead of a complete report that ends on a month's last day. A later import for the same month replaces it. A
    failed write is logged: it costs one month's comparison, never the page."""
    if not report or report.get("state") != "ready" or not report.get("month_end"):
        return False
    from .state import atomic_write
    months = load_months(state_dir)
    row = {k: report[k] for k in ("to", "yours", "fund", "lead", "with_dividends")}
    key = report["to"][:7]
    if months.get(key) == row:
        return False
    months[key] = row
    try:
        atomic_write(Path(state_dir) / MONTHS_FILE, json.dumps({"months": dict(sorted(months.items()))}))
    except OSError as e:
        log.warning("could not save the month's figures: %s", e)
        return False
    return True


# --------------------------------------------------------------------------- #
# as text
# --------------------------------------------------------------------------- #
def _rs(v: float, sign: bool = True) -> str:
    v = round(v) + 0.0
    return ("−" if v < 0 else "+" if sign and v > 0 else "") + f"₹{abs(v):,.0f}"


def as_text(r: dict[str, Any] | None) -> str:
    if r is None:
        return "No Stocks P&L report has been imported yet. Download it from Groww and import it first."
    if r["state"] != "ready":
        out = ["No total yet:", *(f"- {w}" for w in r["why"])]
        if r["last"]:
            last = r["last"]
            out.append(f"Last complete month, to {_day(date.fromisoformat(last['to']))}: {_place(last['lead'])}.")
        return "\n".join(out)
    out = [f"Your shares and the {r['fund_label']} fund, to {_day(date.fromisoformat(r['to']))}",
           f"Your shares: {_rs(r['yours'])} after charges", f"Same money in the {r['fund_label']} fund: {_rs(r['fund'])}",
           f"You are {_place(r['lead'])}."]
    m = r["month"]
    if m:
        c = round(m["change"])
        out.append(f"Since {_day(date.fromisoformat(m['since']))}: " + (f"₹{abs(c):,} {'better' if c > 0 else 'worse'}." if c else "no change."))
    for label, key in (("Helped most", "helped"), ("Hurt most", "hurt")):
        if r[key]:
            out.append(f"{label}: " + " · ".join(f"{s['name']} {_rs(s['lead'])}" for s in r[key]))
    if r["large"]:
        out.append("Large holdings: " + " · ".join(f"{s['name']} {s['share'] * 100:.0f}%" for s in r["large"]))
    out.append(f"Charges so far: {_rs(r['charges'], False)}. Dividends so far: {_rs(r['dividends'], False)}. Before tax.")
    if r["as_of"] != r["to"]:
        out.append(f"Shares you still hold are priced on {_day(date.fromisoformat(r['as_of']))}.")
    out += r["notes"]
    if r["few_months"]:
        out.append("A month or two proves nothing: judge this after a year.")
    return "\n".join(out)


def _place(lead: float) -> str:
    n = round(lead)
    return "level with the fund" if n == 0 else f"₹{abs(n):,} {'ahead of' if n > 0 else 'behind'} the fund"
