"""The paper-first gate for live approvals (docs/design-live-approval.html).

Real offers stay off until this scorecard is green. It is computed from the practice run of the same feature (offers approved
in ``dry`` mode, orders on the separate practice account ``state/live_approval_dry.json``):

* at least ``MIN_DAYS`` (28) days since the first practice approval;
* at least ``MIN_ORDERS`` (20) practice orders filled;
* the practice account's result after charges is not worse than the Nifty 50 fund (NIFTYBEES) over the same days: the account's
  total return on what it started with, cash included, against the fund's return from the first approval's day to today;
* the friction gate of the forward test is not tripped.

Even when it is green nothing switches on by itself: you press Enable (live_approval.api_enable).
"""
from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from .live_offers import OfferBook
from .timezones import IST

MIN_DAYS = 28
MIN_ORDERS = 20


def _day(iso: Any) -> str:
    return str(iso or "")[:10]


def scorecard(state_dir: Path, now: datetime, *, equity_fn: Callable[[], float | None], start_cash: float,
              refs: dict[str, float] | None = None, gate: dict[str, Any] | None = None) -> dict[str, Any]:
    """{"green": bool, "criteria": [{"name", "ok", "text"}], "since": day | None, "orders": n, "return_pct", "fund_pct"}."""
    from . import paper_refs
    book = OfferBook(state_dir)
    done = [o for o in book.load()["offers"].values() if o["mode"] == "dry" and o["status"] == "done" and (o.get("filled") or 0) > 0]
    since = min((_day(o.get("approved_at")) for o in done if o.get("approved_at")), default=None)
    today = now.astimezone(IST).date().isoformat()
    days = (datetime.fromisoformat(today) - datetime.fromisoformat(since)).days if since else 0
    out: list[dict[str, Any]] = []

    def add(name: str, ok: bool, text: str) -> None:
        out.append({"name": name, "ok": ok, "text": text})
    add("time", days >= MIN_DAYS, f"{days} of {MIN_DAYS} days since the first practice order" if since
        else f"no practice order yet (needs {MIN_DAYS} days)")
    add("orders", len(done) >= MIN_ORDERS, f"{len(done)} of {MIN_ORDERS} practice orders filled")
    ret = fund = None
    try:
        eq = equity_fn()
    except Exception:  # noqa: BLE001 - no price right now is not a pass
        eq = None
    if eq is not None and start_cash > 0:
        ret = (float(eq) / start_cash - 1.0) * 100.0
    series = refs if refs is not None else paper_refs.load(state_dir)
    if since:
        a, b = paper_refs._at(series, since), paper_refs._at(series, today)   # noqa: SLF001
        if a and b:
            fund = (b / a - 1.0) * 100.0
    if ret is None:
        add("result", False, "the practice account's value is not available right now")
    elif fund is None:
        add("result", False, f"practice account {ret:+.2f}%; the Nifty 50 fund's closes for these days are not stored yet")
    else:
        add("result", ret >= fund, f"practice account {ret:+.2f}% after charges against the Nifty 50 fund {fund:+.2f}% over the same days")
    if gate is None:
        add("friction", True, "no forward test account to check (nothing to trip)")
    else:
        add("friction", not gate.get("tripped"), str(gate.get("text") or ("tripped" if gate.get("tripped") else "not tripped")))
    return {"green": all(c["ok"] for c in out), "criteria": out, "since": since, "orders": len(done),
            "return_pct": ret, "fund_pct": fund}
