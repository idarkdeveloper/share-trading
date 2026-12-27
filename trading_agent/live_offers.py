"""Approve a real buy or sell before it reaches Groww (docs/design-live-approval.html).

A recommendation becomes an **offer**: the stock, the side, the whole-share quantity and the price it was made at, valid for
``ttl_min`` minutes and never past 15:15 IST. Nothing is sent until you approve it (Telegram, the dashboard's Approvals page,
or the email link, which only opens that page). Every rule is checked again at the moment of approval.

Money limits, all kept in ``state/``:

* the **budget** (``live_budget.json``, default ₹1,00,000): the most real money offers may have at work. A buy that would go
  over it is refused; a sell always fits and frees budget. Lowering it works at once; raising it takes effect after 10 minutes.
* the **per-order limit**: at most 20% of the budget (lower if you set it lower, never higher). Lowering it works at once;
  raising it takes effect after 10 minutes, like the budget.
* sells only for positions this feature bought (the ledger in ``live_offers.json``): older holdings are sold in the Groww app.

``mode`` is ``"dry"`` (the orders go to a separate practice account, and the messages say so) or ``"live"`` (a real DAY limit
order through ``GrowwBroker``). The paper-first gate decides which one is allowed (``paper_gate.py``).

Everything that touches the outside world comes in through ``Deps``, so the tests run on fakes: no network, no keys.
"""
from __future__ import annotations

import json
import logging
import math
import secrets
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, time as dtime, timedelta
from pathlib import Path
from typing import Any, Callable, Iterator

from .broker import OrderOutcomeUnknown
from .offer_costs import cost_text
from .state import atomic_write
from .timezones import IST

log = logging.getLogger(__name__)

OFFERS_FILE = "live_offers.json"
BUDGET_FILE = "live_budget.json"
DEFAULT_BUDGET = 100_000.0
HARD_MAX_ORDER_PCT = 20.0        # of the budget, one order; you may set it lower, never higher
RAISE_DELAY_S = 600.0            # a raised budget, and a raised per-order limit, take effect after this
CUTOFF = dtime(15, 15)           # no offer is valid, and none can be approved, after this (IST)
BUY_FROM = dtime(9, 17)          # no buys before this (IST), as the broker's own rule
PRICE_MOVE_PCT = 1.0             # approval is refused when the price moved more than this since the offer
DEFAULT_SIZE_PCT = 10.0          # of the budget, when the recommendation names no amount
KEEP_OFFERS = 300
STUCK_AFTER_S = 900.0            # an offer 'being placed' this long (from its claim) may be moved to 'outcome not known' by the owner
SCHEMA = 2                       # offers files written since the unknown/placed handling carry "schema": 2
MAX_LOOKUPS = 30                 # look-ups of an order whose outcome is not known, in all
LOOKUP_GAP_S = 60.0              # and at least this long between two of them
# An order that is being placed (executing), placed and not filled yet, or may have reached Groww with no known outcome
# (unknown): the money of a buy in one of these is at work even though the ledger does not hold it yet.
IN_FLIGHT = ("executing", "placed", "unknown")
UNKNOWN_SENTENCE = "This offer's order may have reached Groww and its outcome is not known. Check Groww."


def _guard_open(o: dict[str, Any]) -> bool:
    """Is this offer still an open order for its stock and side: pending, being placed, not known, or placed with an unfilled rest."""
    if o["status"] in ("pending", "executing", "unknown"):
        return True
    return o["status"] == "placed" and float(o.get("filled") or 0) < float(o["qty"])


def _state_words(x: dict[str, Any]) -> str:
    return {"pending": "waiting for approval", "executing": "being placed right now", "unknown": "outcome not known: check Groww",
            "placed": "placed and not fully filled yet"}.get(x["status"], x["status"])


def _open_text(side: str, symbol: str, x: dict[str, Any]) -> str:
    return f"An offer to {side} {symbol} is already open (#{x['code']}): {_state_words(x)}."


class DuplicateOffer(Exception):
    def __init__(self, side: str, symbol: str, x: dict[str, Any]):
        super().__init__(_open_text(side, symbol, x))


PRICE_SANITY_PCT = 20.0          # --placed: a price further than this from the offer's needs the owner to say it was checked


def _num(v: Any) -> float | None:
    """A finite real number, else None (a bool, text, NaN and infinity are not numbers here)."""
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) else None


def check_found(offer: dict[str, Any], order: dict[str, Any], *, strict: bool = False,
                need_price: bool = True) -> tuple[str, str] | None:
    """Is ``order`` (what Groww answered for the offer's reference) a complete answer that is THIS offer's order? None when it
    is. ("incomplete", why): a field a decision needs is missing (a failed read); ("mismatch", why): it is another order or a
    field is malformed. ``strict`` (the kill switch, before it cancels) also requires the reference, symbol and side to be
    present. ``need_price=False`` skips the fill-price checks (a cancel needs none). Never lets a missing field stand for
    open, rejected or zero."""
    from .groww import classify_status
    ref = str(offer.get("reference") or "AP-" + str(offer["id"]).upper())
    if not order.get("groww_order_id"):
        return "incomplete", "no order id"
    status_word = order.get("order_status")
    if not isinstance(status_word, str) or not status_word.strip():
        return "incomplete", "no order status"
    for key, want in (("order_reference_id", ref), ("trading_symbol", str(offer["symbol"]).upper()),
                      ("transaction_type", str(offer["side"]).upper())):
        have = order.get(key)
        if have is None:
            if strict:
                return "incomplete", f"no {key}"
            continue
        if str(have).upper() != want.upper():
            return "mismatch", f"{key} is not this offer's"
    kind = order.get("status") if order.get("status") in ("filled", "failed", "open") else classify_status(status_word)
    fq = order.get("filled_quantity")
    if fq is None:
        if kind == "filled":
            return "incomplete", "no filled quantity"
        filled = 0.0
    else:
        n = _num(fq)
        if n is None or n < 0 or n > float(offer["qty"]) + 1e-9:
            return "mismatch", "the filled quantity is not possible for this offer"
        filled = n
    if kind == "filled" and filled <= 0:
        return "mismatch", "executed with nothing filled"
    if filled > 0 and need_price:   # (a cancel does not need the price: the kill switch passes need_price=False)
        price = order.get("average_fill_price")
        if price is None:
            return "incomplete", "no fill price"
        px = _num(price)
        if px is None or px <= 0:
            return "mismatch", "the fill price is not possible"
    return None


def _already(status: str) -> str:
    """Why an offer that is not pending cannot be acted on again."""
    return UNKNOWN_SENTENCE if status == "unknown" else f"This offer is already {status}."
_LOCAL = threading.RLock()


class Refused(Exception):
    """A rule said no. The text is shown to the user as it is."""


# ----------------------------------------------------------------------------------------------- files
@contextmanager
def _locked(path: Path) -> Iterator[None]:
    """One writer at a time across threads and processes (the dashboard and the watch both write these files)."""
    from .news import _file_lock
    with _LOCAL:
        with _file_lock(path.with_name(path.name + ".lock"), wait=10.0, stale=60.0, what=path.name):
            yield


class OffersUnreadable(RuntimeError):
    """The approvals file exists but cannot be read or understood. It is NEVER treated as empty (that would free the whole
    budget) and never overwritten: every budget-relevant operation refuses until it is repaired."""

    def __init__(self, path: Path):
        super().__init__(f"The approvals file could not be read; approvals are off until it is repaired: {path}")
        self.path = path


def _read(path: Path, *, strict: bool = False) -> dict[str, Any]:
    """The JSON object in ``path``. A missing file is {} (an empty book). A file that exists but cannot be read or parsed, or is
    not an object, is {} unless ``strict``, when it raises ``OffersUnreadable`` (the approvals file always reads strictly)."""
    for attempt in range(6):
        try:
            d = json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}
        except OSError:   # Windows refuses a read for a moment while another process swaps the file in: try again
            time.sleep(0.02 * (attempt + 1))
            continue
        except ValueError:
            if strict:
                raise OffersUnreadable(path) from None
            return {}
        if isinstance(d, dict):
            return d
        if strict:
            raise OffersUnreadable(path)
        return {}
    if strict:
        raise OffersUnreadable(path)
    return {}


def _iso(dt: datetime) -> str:
    return dt.astimezone(IST).isoformat(timespec="seconds")


def _parse(s: Any) -> datetime | None:
    try:
        return datetime.fromisoformat(str(s))
    except ValueError:
        return None


# ----------------------------------------------------------------------------------------------- budget
class BudgetUnreadable(ValueError):
    """``live_budget.json`` exists but cannot be read or holds impossible values. It is never replaced by the default budget (that
    would hand back the limit you lowered) and never overwritten: buys are off until it is repaired. A MISSING file is a fresh
    install and uses the starting budget (LIVE_APPROVAL_BUDGET, ₹1,00,000 by default)."""

    def __init__(self, path: Path):
        super().__init__(f"The budget file could not be read; buys are off until it is repaired: {path}")
        self.path = path


def _parse_aware(s: Any) -> datetime | None:
    """A time WITH a time zone, else None. A waiting raise whose time has no zone cannot be compared with the clock: the budget file
    that holds one counts as damaged (buys off) instead of crashing the comparison."""
    at = _parse(s)
    return at if at is not None and at.utcoffset() is not None else None


def _valid_budget_file(d: dict[str, Any]) -> bool:
    for key, top in (("budget", None), ("max_order_pct", HARD_MAX_ORDER_PCT)):
        if key in d:
            v = _num(d[key])
            if v is None or v <= 0 or (top is not None and v > top):
                return False
    pr = d.get("pending_raise")
    if pr is not None:
        if not isinstance(pr, dict) or _num(pr.get("amount")) in (None, 0) or (_num(pr.get("amount")) or 0) < 0 or _parse_aware(pr.get("effective_at")) is None:
            return False
    pm = d.get("pending_max_order_raise")      # a raise of the per-order limit that is waiting; files from before it have none
    if pm is not None:
        if not isinstance(pm, dict) or (_num(pm.get("pct")) or 0) <= 0 or _parse_aware(pm.get("effective_at")) is None:
            return False
    return True


def read_budget(state_dir: Path, now: datetime, default: float = DEFAULT_BUDGET) -> dict[str, Any]:
    """{"budget", "max_order_pct", "max_order", "pending_raise": {"amount", "effective_at"} | None, "pending_max_order_raise":
    {"pct", "effective_at", "max_order"} | None, "max_order_raise_note": text | None, "raise_cancelled_note": text | None,
    "max_order_raise_cancelled_note": text | None}. While trading is stopped (HALT; unreadable counts) a waiting raise is never applied:
    it is cancelled and the note says so (cleared when that limit is next set). A raise (of the budget, of the per-order
    limit) whose time has come is applied (and saved) here; a per-order raise is checked against the cap of HARD_MAX_ORDER_PCT
    again at that moment and is applied at the cap, with the note saying so, if it is above it. A missing file gives the starting
    budget; one that cannot be read, or holds impossible values, raises ``BudgetUnreadable`` (and is left alone)."""
    path = Path(state_dir) / BUDGET_FILE
    with _locked(path):
        return _read_budget_locked(path, now, default)


STOP_NOTE_BUDGET = "raise_cancelled_note"
STOP_NOTE_MAX_ORDER = "max_order_raise_cancelled_note"


def _ist_text(now: datetime) -> str:
    return now.astimezone(IST).strftime("%d %b %H:%M IST")


def _cancel_waiting_raises_if_stopped(path: Path, d: dict[str, Any], now: datetime, saved: list[bool] | None = None) -> bool:
    """While trading is stopped (HALT present; a stop file that cannot be read counts as on) any waiting raise of the budget or of the
    per-order limit, due or not, is cancelled: removed from ``d`` and from the file, with a plain note for each saying so and when. The
    caller holds the budget file's lock, so the cancel is one atomic step with the read. Nothing else in the file changes (a stop never
    raises or lowers a limit), the file never becomes unreadable because of it, and if the file cannot be written the cancel still holds
    in the answer (and is made again at the next read). True when something was cancelled; ``saved`` (if given) gets one True when the
    cancelled state reached the disk and one False when it did not."""
    from . import killswitch
    pr, pm = d.get("pending_raise"), d.get("pending_max_order_raise")
    if not (isinstance(pr, dict) or isinstance(pm, dict)) or killswitch.status(path.parent) is None:
        return False
    when = _ist_text(now)
    if isinstance(pr, dict):
        d[STOP_NOTE_BUDGET] = (f"A waiting raise to ₹{float(pr['amount']):,.0f} was cancelled at {when} because trading was stopped. "
                               "Ask again after release.")
        d["pending_raise"] = None
    if isinstance(pm, dict):
        d[STOP_NOTE_MAX_ORDER] = (f"A waiting raise of the per-order limit to {float(pm['pct']):g}% was cancelled at {when} because trading "
                                  "was stopped. Ask again after release.")
        d["pending_max_order_raise"] = None
    try:
        atomic_write(path, json.dumps(d))
        if saved is not None:
            saved.append(True)
    except OSError as e:
        if saved is not None:
            saved.append(False)
        log.warning("could not save the cancelled waiting raise (%s); it is cancelled in the answer and again at the next read", type(e).__name__)
    return True


CANCEL_WAIT_S = 1.0   # the most the kill switch's hook waits for the budget file's locks, in total (the thread lock and the lock file together)


def cancel_waiting_raises(state_dir: Path, now: datetime) -> bool:
    """Called by the kill switch after every one of its stop steps, and when it is released (best effort): cancel any waiting raise
    now, under the budget file's lock, if trading is stopped. Never raises: a damaged, locked or missing budget file leaves everything
    as it was (the read-time cancel in ``read_budget`` is the guarantee). True only when something was cancelled AND the cancelled
    state was saved; False when nothing was waiting, the file could not be used, or the save failed (the read cancels it then).
    It waits ``CANCEL_WAIT_S`` at most in total for the locks (plus the time of one small write)."""
    from .news import _file_lock
    path = Path(state_dir) / BUDGET_FILE
    deadline = time.monotonic() + CANCEL_WAIT_S
    if not _LOCAL.acquire(timeout=CANCEL_WAIT_S):        # the hook must stay short: it waits CANCEL_WAIT_S at most for both locks together
        log.warning("kill switch: the budget file is busy; waiting raises are cancelled at the next read instead")
        return False
    try:
        with _file_lock(path.with_name(path.name + ".lock"), wait=max(0.05, deadline - time.monotonic()), stale=60.0, what=path.name):
            d = _read(path, strict=True)
            if not d or not _valid_budget_file(d):
                return False
            saved: list[bool] = []
            cancelled = _cancel_waiting_raises_if_stopped(path, d, now, saved)
            return bool(cancelled and saved and saved[0])
    except Exception as e:  # noqa: BLE001 - the kill switch never fails because of the budget file
        log.warning("kill switch: could not cancel waiting raises (%s)", type(e).__name__)
        return False
    finally:
        _LOCAL.release()


def _read_budget_locked(path: Path, now: datetime, default: float) -> dict[str, Any]:
    """``read_budget`` for a caller that already holds the budget file's lock (so it can decide and write in one hold of it)."""
    try:
        d = _read(path, strict=True)
    except OffersUnreadable:
        raise BudgetUnreadable(path) from None
    if not _valid_budget_file(d):
        raise BudgetUnreadable(path)
    d.setdefault("budget", float(default))
    d.setdefault("max_order_pct", HARD_MAX_ORDER_PCT)
    _cancel_waiting_raises_if_stopped(path, d, now)     # while trading is stopped no waiting raise is ever applied
    pr = d.get("pending_raise")
    if isinstance(pr, dict):
        at = _parse_aware(pr.get("effective_at"))
        if at is not None and at <= now:
            d["budget"] = float(pr["amount"])
            d["pending_raise"] = None
            atomic_write(path, json.dumps(d))
    pm = d.get("pending_max_order_raise")
    if isinstance(pm, dict):
        at = _parse_aware(pm.get("effective_at"))
        if at is not None and at <= now:
            want = float(pm["pct"])
            got = min(want, HARD_MAX_ORDER_PCT)      # the cap is checked again now, whatever the file says
            d["max_order_pct"] = got
            d["pending_max_order_raise"] = None
            d["max_order_raise_note"] = None if got == want else (
                f"A waiting raise of the per-order limit to {want:g}% of the budget came due, but {got:g}% is the most allowed "
                f"(the cap is checked again when the wait ends), so {got:g}% was applied.")
            atomic_write(path, json.dumps(d))
    d["budget"] = float(d["budget"])
    d["max_order_pct"] = min(float(d["max_order_pct"]), HARD_MAX_ORDER_PCT)
    d["max_order"] = round(d["budget"] * d["max_order_pct"] / 100.0, 2)
    d.setdefault("pending_raise", None)
    pm = d.get("pending_max_order_raise")
    d["pending_max_order_raise"] = None if not isinstance(pm, dict) else {
        "pct": float(pm["pct"]), "effective_at": pm["effective_at"],
        "max_order": round(d["budget"] * min(float(pm["pct"]), HARD_MAX_ORDER_PCT) / 100.0, 2)}
    d.setdefault("max_order_raise_note", None)
    d.setdefault(STOP_NOTE_BUDGET, None)
    d.setdefault(STOP_NOTE_MAX_ORDER, None)
    return d


def set_budget(state_dir: Path, amount: float, now: datetime, default: float = DEFAULT_BUDGET, *,
               on_raise: Callable[[], None] | None = None) -> dict[str, Any]:
    """Lower: at once. Raise: after RAISE_DELAY_S. Returns {"applied": bool, "effective_at": iso | None}.

    Whether this is a raise is decided ONCE, here, against the budget as it stands while the file is locked (a waiting raise that has
    come due is applied first). ``on_raise`` is called inside that same hold of the lock, before anything is written, only when the
    request is a raise; it does the stop check and the typed-word check of the caller and raises to refuse. So a request that looked
    like "the same value" or lower when it was sent, but is a raise once another change has landed, cannot leave a waiting raise
    that had no word and no stop check. Only ``live_approval.api_budget`` calls this in the product (a test guards that)."""
    amount = float(amount)
    if not (amount > 0 and math.isfinite(amount)):
        raise ValueError("the budget must be a positive amount")
    path = Path(state_dir) / BUDGET_FILE
    with _locked(path):
        cur = _read_budget_locked(path, now, default)
        raising = amount > cur["budget"]
        if raising and on_raise is not None:
            on_raise()
        d = _read(path)
        d.setdefault("max_order_pct", HARD_MAX_ORDER_PCT)
        d.pop(STOP_NOTE_BUDGET, None)               # the owner is setting this limit again: the "cancelled" note has done its job
        if not raising:
            d["budget"], d["pending_raise"] = amount, None
            atomic_write(path, json.dumps(d))
            return {"applied": True, "effective_at": None}
        d["budget"] = cur["budget"]
        at = _iso(now + timedelta(seconds=RAISE_DELAY_S))
        d["pending_raise"] = {"amount": amount, "effective_at": at}
        atomic_write(path, json.dumps(d))
        return {"applied": False, "effective_at": at}


def set_max_order_pct(state_dir: Path, pct: float, now: datetime, default: float = DEFAULT_BUDGET, *,
                      on_raise: Callable[[], None] | None = None) -> dict[str, Any]:
    """Lower (or the same): at once, and a waiting raise is cancelled. Raise: after RAISE_DELAY_S, whoever asks. Never above
    HARD_MAX_ORDER_PCT. Returns {"applied": bool, "effective_at": iso | None}. ``on_raise`` works as for ``set_budget``: called
    once, inside the lock, only when this is a raise as the file stands now."""
    pct = float(pct)
    if not (0 < pct <= HARD_MAX_ORDER_PCT):
        raise ValueError(f"the per-order limit must be above 0 and at most {HARD_MAX_ORDER_PCT:g}% of the budget")
    path = Path(state_dir) / BUDGET_FILE
    with _locked(path):
        cur = _read_budget_locked(path, now, default)
        raising = pct > cur["max_order_pct"]
        if raising and on_raise is not None:
            on_raise()
        d = _read(path)
        d.setdefault("budget", float(default))
        d.pop("max_order_raise_note", None)
        d.pop(STOP_NOTE_MAX_ORDER, None)            # the owner is setting this limit again: the "cancelled" note has done its job
        if not raising:
            d["max_order_pct"], d["pending_max_order_raise"] = pct, None
            atomic_write(path, json.dumps(d))
            return {"applied": True, "effective_at": None}
        d["max_order_pct"] = cur["max_order_pct"]
        at = _iso(now + timedelta(seconds=RAISE_DELAY_S))
        d["pending_max_order_raise"] = {"pct": pct, "effective_at": at}
        atomic_write(path, json.dumps(d))
        return {"applied": False, "effective_at": at}


# ----------------------------------------------------------------------------------------------- offers
class OfferBook:
    """``state/live_offers.json``: {"offers": {id: offer}, "ledger": {"live": {SYM: {"qty", "cost"}}, "dry": {...}}}."""

    def __init__(self, state_dir: Path):
        self.path = Path(state_dir) / OFFERS_FILE

    def load(self) -> dict[str, Any]:
        d = _read(self.path, strict=True)
        d.setdefault("offers", {})
        d.setdefault("ledger", {})
        return d

    def _save(self, d: dict[str, Any]) -> None:
        offers = d["offers"]
        if len(offers) > KEEP_OFFERS:   # drop the oldest finished ones; never a pending, executing, placed or unknown offer
            old = sorted((o for o in offers.values() if o["status"] not in ("pending", "executing", "placed", "unknown")),
                         key=lambda o: o["created_at"])
            for o in old[:len(offers) - KEEP_OFFERS]:
                offers.pop(o["id"], None)
        d["schema"] = SCHEMA   # a marker the engine of this change writes; an older engine ignores it (see the runbook before a rollback)
        atomic_write(self.path, json.dumps(d))

    def add(self, offer: dict[str, Any], *, guard: bool = False) -> None:
        """Add an offer. ``guard``: under the same lock, refuse (``DuplicateOffer``) when another offer for the same stock, side
        and mode is open (see ``_guard_open``), so two made at the same moment make one."""
        with _locked(self.path):
            d = self.load()
            if guard:
                for x in d["offers"].values():
                    if x["symbol"] == offer["symbol"] and x["side"] == offer["side"] and x["mode"] == offer["mode"] and _guard_open(x):
                        raise DuplicateOffer(x["side"], x["symbol"], x)
            d["offers"][offer["id"]] = offer
            self._save(d)

    def get(self, offer_id: str) -> dict[str, Any] | None:
        return self.load()["offers"].get(str(offer_id))

    def update(self, offer_id: str, expect: tuple[str, ...] | None = None, *, unfilled: bool = False, **fields: Any) -> dict[str, Any] | None:
        """Change an offer if its status is one of ``expect`` (compare and set, under the lock). None when it is not.
        ``unfilled``: and only while nothing of it is filled (money in the ledger is never freed by a status change)."""
        with _locked(self.path):
            d = self.load()
            o = d["offers"].get(str(offer_id))
            if o is None or (expect is not None and o["status"] not in expect) or (unfilled and float(o.get("filled") or 0) > 0):
                return None
            hist = fields.pop("event", None)
            o.update(fields)
            if hist:
                o.setdefault("history", []).append(hist)
            self._save(d)
            return o

    def claim(self, offer_id: str, via: str, now: str, *, limit: float | None = None) -> tuple[dict[str, Any] | None, str | None]:
        """pending -> executing under the lock. For a buy, the budget is checked again here, counting the buys other approvals are
        placing right now, so two approvals at the same moment cannot both fit the last of the budget.
        Returns (offer, None) or (None, why)."""
        with _locked(self.path):
            d = self.load()
            o = d["offers"].get(str(offer_id))
            if o is None:
                return None, "No such offer."
            if o["status"] != "pending":
                return None, _already(o["status"])
            for x in d["offers"].values():   # under the lock: no second open order for the same stock and side
                if (x["id"] != o["id"] and x["symbol"] == o["symbol"] and x["side"] == o["side"] and x["mode"] == o["mode"]
                        and x["status"] != "pending" and _guard_open(x)):
                    return None, _open_text(o["side"], o["symbol"], x)
            if o["side"] == "sell":   # the shares must still be held, read under the lock (an earlier sell may just have finished)
                have = float(d["ledger"].get(o["mode"], {}).get(o["symbol"], {}).get("qty") or 0)
                if have + 1e-9 < float(o["qty"]):
                    return None, (f"{o['symbol']}: only {have:g} held through offers now, selling {o['qty']}: "
                                  "nothing was sent.")
            if o["side"] == "buy" and limit is not None:
                led = d["ledger"].get(o["mode"], {})
                used = sum(float(r.get("cost") or 0) for r in led.values())
                busy = self.placing(d, o["mode"], o["id"])
                if used + busy + float(o["est_value"]) > limit * 1.0001:
                    return None, (f"The budget does not fit this buy with the orders being placed right now "
                                  f"({_inr(used)} at work + {_inr(busy)} placing + {_inr(float(o['est_value']))}).")
            o.update(status="executing", approved_at=now, approved_via=via)
            o.setdefault("history", []).append({"at": now, "what": f"approved via {via}"})
            self._save(d)
            return o, None

    def take_lookup(self, offer_id: str, now: datetime, *, force: bool = False) -> dict[str, Any] | None:
        """Count one look-up of an ``unknown`` offer, under the lock, if one is allowed now: at most MAX_LOOKUPS, at least
        LOOKUP_GAP_S apart (``force``, the owner's command, skips both). Returns the offer, or None. Atomic, so two processes
        cannot both take the same minute's look-up."""
        with _locked(self.path):
            d = self.load()
            o = d["offers"].get(str(offer_id))
            if o is None or o["status"] != "unknown":
                return None
            n = int(o.get("lookups") or 0)
            if not force:
                last = _parse(o.get("last_lookup_at"))
                if n >= MAX_LOOKUPS or (last is not None and (now - last).total_seconds() < LOOKUP_GAP_S):
                    return None
            o["lookups"] = n + 1
            o["last_lookup_at"] = _iso(now)
            self._save(d)
            return o

    def take_check(self, offer_id: str, now: datetime, *, force: bool = False, gap: float = LOOKUP_GAP_S) -> dict[str, Any] | None:
        """Count one reconciliation read of a ``placed`` offer, under the lock, at most once per LOOKUP_GAP_S (``force`` skips that)."""
        with _locked(self.path):
            d = self.load()
            o = d["offers"].get(str(offer_id))
            if o is None or o["status"] != "placed":
                return None
            last = _parse(o.get("last_check_at"))
            if not force and last is not None and (now - last).total_seconds() < gap:
                return None
            o["checks"] = int(o.get("checks") or 0) + 1
            o["last_check_at"] = _iso(now)
            self._save(d)
            return o

    def mark_stuck(self, offer_id: str, now: datetime, min_age_s: float = STUCK_AFTER_S) -> tuple[str, Any]:
        """executing -> unknown, under the lock, only for an offer claimed more than ``min_age_s`` ago. Returns ("ok", offer),
        ("status", current status), ("no_time", None) or ("young", age in seconds). The status is read INSIDE the lock, so the
        approve path finishing first wins (this changes nothing) and, if this wins, its later write finds ``unknown`` and changes
        nothing."""
        with _locked(self.path):
            d = self.load()
            o = d["offers"].get(str(offer_id))
            if o is None:
                return "status", "missing"
            if o["status"] != "executing":
                return "status", o["status"]
            at = _parse(o.get("approved_at")) if isinstance(o.get("approved_at"), str) else None
            if at is None or at.tzinfo is None:
                return "no_time", None
            age = (now - at).total_seconds()
            if age <= min_age_s:
                return "young", age
            ref = o.get("reference") or "AP-" + str(o["id"]).upper()
            o.update(status="unknown", reference=ref, lookups=0, stuck_marked_at=_iso(now),
                     error=f"The order may have reached Groww (it was stuck being placed). Reference {ref}.")
            o.setdefault("history", []).append({"at": _iso(now), "what": "marked outcome not known by the owner (stuck being placed)"})
            self._save(d)
            return "ok", o

    def give_up(self, offer_id: str, now: datetime) -> dict[str, Any] | None:
        """Stamp ``gave_up_at`` once (the automatic look-ups are over); None when it was already stamped or the offer moved on."""
        with _locked(self.path):
            d = self.load()
            o = d["offers"].get(str(offer_id))
            if o is None or o["status"] != "unknown" or o.get("gave_up_at"):
                return None
            o["gave_up_at"] = _iso(now)
            self._save(d)
            return o

    def flag_once(self, offer_id: str, key: str, now: datetime) -> dict[str, Any] | None:
        """Set ``key`` on the offer to the time, once, under the lock: the offer when this call set it, else None (so a message
        about it is sent once, by the process that won)."""
        with _locked(self.path):
            d = self.load()
            o = d["offers"].get(str(offer_id))
            if o is None or o.get(key):
                return None
            o[key] = _iso(now)
            self._save(d)
            return o

    @staticmethod
    def placing(d: dict[str, Any], mode: str, exclude: str | None = None, statuses: tuple[str, ...] = IN_FLIGHT) -> float:
        """The money of buys of ``mode`` that are being placed, placed and not filled, or whose outcome is not known
        (``IN_FLIGHT``), at their offered value: it is not in the ledger yet, so it must be counted here. A placed buy that part
        filled counts its unfilled rest (the filled part is in the ledger). Not ``exclude``."""
        total = 0.0
        for x in d["offers"].values():
            if x["mode"] != mode or x["side"] != "buy" or x["status"] not in statuses or x["id"] == exclude:
                continue
            value = float(x["est_value"])
            filled = float(x.get("filled") or 0)
            if x["status"] == "placed" and filled > 0 and float(x["qty"]) > 0:   # part of it filled: the ledger holds that part
                value *= max(float(x["qty"]) - filled, 0.0) / float(x["qty"])    # and the rest is still live at the broker
            elif filled > 0:
                continue
            total += value
        return total

    def money(self, mode: str, statuses: tuple[str, ...] = IN_FLIGHT) -> tuple[float, float]:
        """(what is at work in the ledger, what is in flight) from ONE load, so they always belong together."""
        d = self.load()
        used = round(sum(float(r.get("cost") or 0) for r in d["ledger"].get(mode, {}).values()), 2)
        return used, self.placing(d, mode, None, statuses)

    def in_flight(self, mode: str, statuses: tuple[str, ...] = IN_FLIGHT) -> float:
        return self.placing(self.load(), mode, None, statuses)

    @staticmethod
    def _fill_ledger(d: dict[str, Any], mode: str, symbol: str, side: str, qty: float, price: float) -> None:
        """Change the ledger inside ``d`` (already loaded under the lock): quantity and what was paid for it."""
        led = d["ledger"].setdefault(mode, {})
        row = led.setdefault(symbol, {"qty": 0, "cost": 0.0})
        if side == "buy":
            row["qty"] += qty
            row["cost"] = round(row["cost"] + qty * price, 2)
        else:
            have = row["qty"]
            keep = max(have - qty, 0)
            row["cost"] = round(row["cost"] * (keep / have), 2) if have else 0.0
            row["qty"] = keep
            if keep <= 0:
                led.pop(symbol, None)

    def apply_fill(self, mode: str, symbol: str, side: str, qty: float, price: float) -> None:
        """Keep the ledger of what this feature holds: quantity and what was paid for it."""
        if not qty or qty <= 0:
            return
        with _locked(self.path):
            d = self.load()
            self._fill_ledger(d, mode, symbol, side, qty, price)
            self._save(d)

    def settle(self, offer_id: str, expect: tuple[str, ...], fill: tuple[str, str, str, float, float] | None, *,
               cumulative: tuple[float, float] | None = None, **fields: Any) -> dict[str, Any] | None:
        """``update`` and the ledger fill ``(mode, symbol, side, qty, price)`` in ONE write, under one lock: at no instant is the
        money in neither the in-flight count nor the ledger, so two approvals cannot both take the last of the budget. Nothing is
        written (and None is returned) when the offer's status is not one of ``expect``.

        ``cumulative=(filled, average price)``: the ABSOLUTE figure of what has filled in all. What is added to the ledger is the
        difference from what this offer has already booked, worked out HERE under the lock from the stored figure (so two readers
        of the same fill, or a reader and the owner, can never both add it), costed so that the ledger's total for the offer is the
        cumulative quantity times the cumulative average. A figure below the stored one is not written (None). ``fill`` then only
        names (mode, symbol, side)."""
        with _locked(self.path):
            d = self.load()
            o = d["offers"].get(str(offer_id))
            if o is None or o["status"] not in expect:
                return None
            prev = float(o.get("filled") or 0)
            if cumulative is not None and cumulative[0] + 1e-9 < prev:
                return None
            hist = fields.pop("event", None)
            o.update(fields)
            if hist:
                o.setdefault("history", []).append(hist)
            if cumulative is not None and fill is not None:
                cum, avg = cumulative
                new = cum - prev
                if new > 1e-9:
                    booked = float(o["booked_cost"]) if o.get("booked_cost") is not None else prev * float(o.get("fill_price") or 0)
                    slice_cost = cum * avg - booked
                    self._fill_ledger(d, fill[0], fill[1], fill[2], new, slice_cost / new if slice_cost > 0 else avg)
                    o["booked_cost"] = round(cum * avg, 4)
                o["filled"], o["fill_price"] = max(prev, cum), avg
            elif fill is not None and fill[3] and fill[3] > 0:
                self._fill_ledger(d, *fill)
                o["booked_cost"] = round(float(o.get("booked_cost") or 0) + fill[3] * fill[4], 4)
            self._save(d)
            return o

    def ledger(self, mode: str) -> dict[str, dict[str, Any]]:
        return self.load()["ledger"].get(mode, {})

    def used(self, mode: str) -> float:
        """What is at work: the cost of everything this feature holds."""
        return round(sum(float(r.get("cost") or 0) for r in self.ledger(mode).values()), 2)


# ----------------------------------------------------------------------------------------------- the service
@dataclass
class Deps:
    """Everything outside this module. The real ones are in live_approval.py; the tests pass fakes."""
    now: Callable[[], datetime]
    price: Callable[[str], float]
    cash: Callable[[], float]
    sellable: Callable[[str], float]
    buy_block: Callable[[str], str | None]       # Indian filters, price bands, integration check, the day brake
    halted: Callable[[], str | None]             # the kill switch
    market_open: Callable[[datetime], bool]
    place: Callable[[dict[str, Any], int, str], dict[str, Any]]   # (offer, qty, reference id) -> the broker's order
    record: Callable[[dict[str, Any], dict[str, Any]], None]      # (offer, order): order history
    send: Callable[[str], None]                  # a result message (HTML) to the user
    status: Callable[[str], dict[str, Any]] | None = None         # order id -> its current status (open orders)
    lookup: Callable[[str], dict[str, Any]] | None = None         # offer id -> Groww's order for its reference (+ status), {} if none; READ-ONLY
    told_failure: Callable[[dict[str, Any]], bool] | None = None  # has the watch already told you this order failed (its own email)?


def _filled(order: dict[str, Any]) -> float:
    for k in ("filled_quantity", "filled_qty"):
        if order.get(k) is not None:
            try:
                return float(order[k])
            except (TypeError, ValueError):
                pass
    return float(order.get("qty") or 0) if order.get("status") == "filled" else 0.0


def _fill_price(order: dict[str, Any], fallback: float) -> float:
    for k in ("average_fill_price", "filled_avg_price", "limit_price"):
        try:
            v = float(order.get(k) or 0)
            if v > 0:
                return v
        except (TypeError, ValueError):
            pass
    return fallback


def _inr(v: float) -> str:
    return f"₹{v:,.0f}"


class Approvals:
    def __init__(self, state_dir: Path, deps: Deps, *, mode: str, ttl_min: float = 30.0,
                 default_budget: float = DEFAULT_BUDGET, ddpi_confirmed: bool = False,
                 live_orders: bool = False, auto_trade: bool = False, require_review: bool = True):
        if mode not in ("live", "dry"):
            raise ValueError("mode must be 'live' or 'dry'")
        self.dir = Path(state_dir)
        self.book = OfferBook(state_dir)
        self.deps = deps
        self.mode = mode
        self.ttl_min = float(ttl_min)
        self.default_budget = float(default_budget)
        self.ddpi = bool(ddpi_confirmed)
        self.live_orders = bool(live_orders)
        self.auto_trade = bool(auto_trade)
        self.reads = 0                                 # reads of Groww made by this object (look-ups and reconciliations)
        self.results: dict[str, dict[str, str]] = {}   # per offer: what the last resolve_unknown found
        self.require_review = bool(require_review)   # approve() refuses an offer nobody has reviewed (the buttons do it; this is the server's own rule)

    # -- helpers ------------------------------------------------------------------------------------------
    def _book_ok(self) -> None:
        """Refuse (one plain sentence) while the approvals file cannot be read: a file that cannot be read is never an empty book."""
        try:
            self.book.load()
        except OffersUnreadable as e:
            raise Refused(str(e)) from None

    def budget(self) -> dict[str, Any]:
        """The budget and limits; when the budget file cannot be read, a zero budget with ``unreadable`` set (buys are off, sells and the
        kill switch are not affected)."""
        try:
            return read_budget(self.dir, self.deps.now(), self.default_budget)
        except BudgetUnreadable as e:
            return {"budget": 0.0, "max_order_pct": 0.0, "max_order": 0.0, "pending_raise": None,
                    "pending_max_order_raise": None, "max_order_raise_note": None, STOP_NOTE_BUDGET: None,
                    STOP_NOTE_MAX_ORDER: None, "unreadable": str(e)}

    def _gate(self) -> None:
        if self.auto_trade:
            raise Refused("AUTO_TRADE is on: approvals only work with AUTO_TRADE=false (one way to place orders, not two).")
        if self.mode == "live" and not self.live_orders:
            raise Refused("GROWW_LIVE_ORDERS is off: real orders are disabled.")

    @staticmethod
    def _stock_problem(symbol: str) -> str | None:
        from .markets import foreign_market
        if symbol.endswith(".BO"):
            return f"{symbol} is BSE-only; Groww has no such trading symbol here."
        if foreign_market(symbol):
            return f"{symbol} is not an Indian (NSE) stock; this feature trades NSE stocks only."
        return None

    def _window(self, now: datetime, side: str) -> str | None:
        t = now.astimezone(IST).time()
        if not self.deps.market_open(now):
            return "The market is closed: offers are valid only while it is open."
        if t >= CUTOFF:
            return "After 15:15 IST no order is placed (offers are not valid then)."
        if side == "buy" and t < BUY_FROM:
            return "No buys before 09:17 IST."
        return None

    # -- making an offer ----------------------------------------------------------------------------------
    def make_offer(self, rec: dict[str, Any]) -> dict[str, Any]:
        """The offer for a recommendation, or Refused with the reason there is none."""
        self._gate()
        side = str(rec.get("action") or "").lower()
        symbol = str(rec.get("ticker") or "").upper().strip()
        if side not in ("buy", "sell") or not symbol or symbol == "PORTFOLIO":
            raise Refused("Only a buy or sell of one stock becomes an offer.")
        problem = self._stock_problem(symbol)
        if problem:
            raise Refused(problem)
        now = self.deps.now()
        halted = self.deps.halted()
        if halted:
            raise Refused(halted)
        window = self._window(now, side)
        if window:
            raise Refused(window)
        self._book_ok()
        for o in self.book.load()["offers"].values():
            if o["symbol"] == symbol and o["side"] == side and o["mode"] == self.mode and _guard_open(o):
                raise Refused(_open_text(side, symbol, o))
        price = float(self.deps.price(symbol) or 0)
        if not price > 0:
            raise Refused(f"No price for {symbol} right now.")
        b = self.budget()
        want = float(rec.get("suggested_notional_usd") or 0)
        if side == "buy":
            if b.get("unreadable"):
                raise Refused(b["unreadable"])
            blocked = self.deps.buy_block(symbol)
            if blocked:
                raise Refused(blocked)
            target = want if want > 0 else b["budget"] * DEFAULT_SIZE_PCT / 100.0
            used_now, busy_now = self.book.money(self.mode)   # one look at both
            room = b["budget"] - used_now - busy_now
            amount = min(target, b["max_order"], room, float(self.deps.cash()))
            qty = int(amount // price)
            if qty < 1:
                why = ("the budget is used up" if room < price else "the cash or the per-order limit is under one share"
                       if min(b["max_order"], float(self.deps.cash())) < price else "the size is under one share")
                raise Refused(f"{symbol}: {why} (one share is {_inr(price)}).")
        else:
            held = self.book.ledger(self.mode).get(symbol)
            if not held or held["qty"] < 1:
                raise Refused(f"{symbol} was not bought through an approved offer: sell it in the Groww app.")
            qty = int(held["qty"])
            if want > 0:
                qty = min(qty, max(1, int(want // price)))
            if self.mode == "live":
                qty = min(qty, int(float(self.deps.sellable(symbol))))
            if qty < 1:
                raise Refused(f"{symbol}: no shares are free to sell right now (pledged, locked or not settled).")
        expires = min(now + timedelta(minutes=self.ttl_min),
                      datetime.combine(now.astimezone(IST).date(), CUTOFF, tzinfo=IST))
        oid = secrets.token_hex(6)
        offer = {"id": oid, "code": oid[:4].upper(), "side": side, "symbol": symbol, "qty": qty,
                 "ref_price": round(price, 2), "est_value": round(qty * price, 2), "mode": self.mode,
                 "created_at": _iso(now), "expires_at": _iso(expires), "status": "pending",
                 "headline": str(rec.get("headline") or "")[:200], "confidence": str(rec.get("confidence") or ""),
                 "history": [{"at": _iso(now), "what": "offered"}]}
        try:
            self.book.add(offer, guard=True)
        except DuplicateOffer as e:
            raise Refused(str(e)) from None
        return offer

    # -- checks -------------------------------------------------------------------------------------------
    def _mode_problem(self, offer: dict[str, Any]) -> str | None:
        """An offer is approved only in the mode it was made in (practice offers never become real orders, and the reverse)."""
        made = offer.get("mode")
        if made == self.mode:
            return None
        if made == "dry":
            return "This offer was made in practice mode and approvals are now real. Wait for a new offer."
        if made == "live":
            return "This offer was made with real orders and approvals are now practice. Wait for a new offer."
        return "This offer has no mode. Wait for a new offer."

    def checks(self, offer: dict[str, Any], price: float, now: datetime) -> list[tuple[str, bool, str]]:
        """Every rule with its result, for the Review step. approve() refuses on the first one that fails."""
        out: list[tuple[str, bool, str]] = []

        def add(name: str, ok: bool, text: str) -> None:
            out.append((name, ok, text))
        problem = self._mode_problem(offer)
        add("mode", problem is None, problem or "made in this mode")
        side, symbol, qty = offer["side"], offer["symbol"], int(offer["qty"])
        try:
            self._gate()
            add("switches", True, "AUTO_TRADE is off" + ("; live orders are on" if self.mode == "live" else "; practice run"))
        except Refused as r:
            add("switches", False, str(r))
        halted = self.deps.halted()
        add("halt", not halted, halted or "no halt is set")
        exp = _parse(offer["expires_at"])
        add("lifetime", exp is not None and now < exp, "valid until " + (_iso(exp)[11:16] + " IST" if exp else "?")
            if exp is not None and now < exp else "the offer has expired")
        window = self._window(now, side)
        add("market", window is None, window or "the market is open")
        move = abs(price - offer["ref_price"]) / offer["ref_price"] * 100.0
        add("price", move <= PRICE_MOVE_PCT, f"{price:,.2f} now against {offer['ref_price']:,.2f} in the offer ({move:.2f}% moved)"
            if move <= PRICE_MOVE_PCT else f"the price moved {move:.1f}% (limit {PRICE_MOVE_PCT:g}%): ask for a new offer")
        value = qty * price
        b = self.budget()
        if b.get("unreadable"):   # buys are off; a sell is never blocked by it
            add("per-order limit", side == "sell", b["unreadable"] if side == "buy" else "not checked: the budget file could not be read (a sell is never blocked by it)")
        else:
            add("per-order limit", value <= b["max_order"] * 1.0001,
                f"{_inr(value)} of at most {_inr(b['max_order'])} per order ({b['max_order_pct']:g}% of the budget)")
        if side == "buy":
            blocked = self.deps.buy_block(symbol)
            add("market filters", not blocked, blocked or "no filter or brake blocks this buy")
            used, busy = self.book.money(self.mode)   # buys being placed, placed and not filled, or not known: not in the ledger yet
            if b.get("unreadable"):
                budget_text = b["unreadable"]
            elif busy:
                budget_text = (f"{_inr(used)} at work + {_inr(busy)} being placed, unfilled or not known + {_inr(value)} "
                               f"against a budget of {_inr(b['budget'])}")
            else:
                budget_text = f"{_inr(used)} at work + {_inr(value)} against a budget of {_inr(b['budget'])}"
            add("budget", used + busy + value <= b["budget"] * 1.0001 and not b.get("unreadable"), budget_text)
            cash = float(self.deps.cash())
            add("cash", value <= cash, f"{_inr(cash)} free for {_inr(value)}")
        else:
            held = self.book.ledger(self.mode).get(symbol)
            have = float(held["qty"]) if held else 0.0
            add("bought here", have >= qty, f"{have:g} held through offers, selling {qty}"
                if have >= qty else f"{symbol} was not bought through an approved offer: sell it in the Groww app")
            if self.mode == "live":
                free = float(self.deps.sellable(symbol))
                add("free shares", free >= qty, f"{free:g} free to sell" if free >= qty else
                    f"only {free:g} free to sell (pledged, locked or not settled)")
                add("DDPI", self.ddpi, "DDPI is confirmed" if self.ddpi else
                    "GROWW_DDPI_CONFIRMED is not set: confirm DDPI in the Groww app first")
        return out

    def review(self, offer_id: str) -> dict[str, Any]:
        """What the Review step shows: the offer, the price now, the cash and every check. Changes nothing but expiry."""
        self._book_ok()
        offer = self.book.get(offer_id)
        if offer is None:
            raise Refused("No such offer.")
        now = self.deps.now()
        self._expire_if_due(offer, now)
        offer = self.book.get(offer_id) or offer
        price = float(self.deps.price(offer["symbol"]) or 0)
        res: dict[str, Any] = {"offer": offer, "price": price, "checks": [], "ok": False, "budget": self.budget()}
        if offer["status"] != "pending":
            res["checks"] = [("status", False, UNKNOWN_SENTENCE if offer["status"] == "unknown"
                              else f"this offer is {offer['status']}")]
            return res
        reviewed = self.book.update(offer_id, ("pending",), reviewed_at=_iso(now), event={"at": _iso(now), "what": "reviewed"})
        res["offer"] = reviewed or offer
        res["checks"] = self.checks(offer, price, now) if price > 0 else [("price", False, "no price right now")]
        res["ok"] = all(ok for _, ok, _ in res["checks"])
        res["cash"] = float(self.deps.cash())
        return res

    def _expire_if_due(self, offer: dict[str, Any], now: datetime) -> None:
        exp = _parse(offer["expires_at"])
        if offer["status"] == "pending" and exp is not None and now >= exp:
            self.book.update(offer["id"], ("pending",), status="expired", event={"at": _iso(now), "what": "expired"})

    def expire(self) -> int:
        try:
            self.book.load()
        except OffersUnreadable:
            return 0
        now = self.deps.now()
        n = 0
        for o in list(self.book.load()["offers"].values()):
            if o["status"] == "pending" and (_parse(o["expires_at"]) or now) <= now:
                if self.book.update(o["id"], ("pending",), status="expired", event={"at": _iso(now), "what": "expired"}):
                    n += 1
        return n

    # -- reject / approve ---------------------------------------------------------------------------------
    def reject(self, offer_id: str, via: str) -> dict[str, Any]:
        self._book_ok()
        now = self.deps.now()
        o = self.book.update(offer_id, ("pending",), status="rejected", event={"at": _iso(now), "what": f"rejected via {via}"})
        if o is None:
            cur = self.book.get(offer_id)
            raise Refused("No such offer." if cur is None else _already(cur["status"]))
        return o

    def approve(self, offer_id: str, via: str) -> dict[str, Any]:
        """Check everything again, then place the order once. Returns the offer as it ends up; Refused says why not."""
        self._book_ok()
        offer = self.book.get(offer_id)
        if offer is None:
            raise Refused("No such offer.")
        now = self.deps.now()
        self._expire_if_due(offer, now)
        offer = self.book.get(offer_id) or offer
        if offer["status"] != "pending":
            raise Refused(_already(offer["status"]))
        problem = self._mode_problem(offer)
        if problem:
            raise Refused(problem)
        if self.require_review and not offer.get("reviewed_at"):
            raise Refused("Review the offer first (the final price, cash and every check), then approve it.")
        price = float(self.deps.price(offer["symbol"]) or 0)
        if not price > 0:
            raise Refused(f"No price for {offer['symbol']} right now: nothing placed.")
        for name, ok, text in self.checks(offer, price, now):
            if not ok:
                self.book.update(offer_id, ("pending",), event={"at": _iso(now), "what": f"refused ({name}): {text}"})
                raise Refused(text)
        claimed, why = self.book.claim(offer_id, via, _iso(now), limit=self.budget()["budget"])
        if claimed is None:   # someone else got there first (a double tap, the other channel), or the budget no longer fits
            raise Refused(why or "This offer is no longer available.")
        return self._place(claimed, price)

    def _place(self, offer: dict[str, Any], price: float) -> dict[str, Any]:
        oid, qty, side, symbol = offer["id"], int(offer["qty"]), offer["side"], offer["symbol"]
        try:
            order = self.deps.place(offer, qty, oid)
        except OrderOutcomeUnknown as e:   # before Exception: the order may exist, so it is neither placed nor failed
            log.warning("approved %s %s %s: the outcome is not known (%s)", side, qty, symbol, e.cause_type)
            extra: dict[str, Any] = {"groww_order_id": e.groww_order_id} if e.groww_order_id else {}
            try:
                done = self.book.update(oid, ("executing",), status="unknown", reference=e.reference,
                                        error=f"The order may have reached Groww ({e.cause_type}). Reference {e.reference}.",
                                        lookups=0, event={"at": _iso(self.deps.now()), "what": f"outcome not known: {e.cause_type}"},
                                        **extra)
            except Exception:   # the record could not be written (a lock timeout): only this process claimed it, so tell once
                self._tell({**offer, "status": "unknown", "reference": e.reference, "unrecorded": True})
                raise           # the offer stays executing, which counts as money at work
            if done is not None:   # one message, from the process whose compare-and-set won
                self._tell(done)
            return done or offer
        except Exception as e:  # noqa: BLE001 - nothing is retried: a second try could place a second order
            log.warning("approved %s %s %s failed: %s", side, qty, symbol, e)
            done = self.book.update(oid, ("executing",), status="failed", error=f"{type(e).__name__}: {e}"[:300],
                                    event={"at": _iso(self.deps.now()), "what": f"failed: {type(e).__name__}"})
            self._tell(done or offer)
            return done or offer
        return self._finish(offer, order, price, ("executing",))

    def _finish(self, offer: dict[str, Any], order: dict[str, Any], price: float, expect: tuple[str, ...],
                **extra: Any) -> dict[str, Any]:
        """The broker's order is known: write it to the offer (if its status is still one of ``expect``), the ledger and the
        order history, and tell the user once."""
        oid, side, symbol = offer["id"], offer["side"], offer["symbol"]
        filled = _filled(order)
        fill_price = _fill_price(order, price)
        status = "done" if order.get("status") in ("filled", "partial", "failed") else "placed"
        if order.get("status") == "failed" and filled <= 0:
            status = "failed"
        result = {k: order.get(k) for k in ("groww_order_id", "order_reference_id", "order_status", "status", "limit_price",
                                            "filled_quantity", "average_fill_price", "remark", "fees") if order.get(k) is not None}
        found_later = bool(extra.get("found_later"))
        if found_later or extra.get("recorded_by_owner"):   # the old "may have reached Groww" error no longer applies
            extra = {**extra, "error": (f"Groww shows this order as {order.get('order_status') or 'failed'}, with nothing filled."
                                        if status == "failed" else None)}

        def write(allowed: tuple[str, ...], **more: Any) -> dict[str, Any] | None:
            # the status and the ledger fill are ONE write: see OfferBook.settle
            return self.book.settle(oid, allowed, (self.mode, symbol, side, filled, fill_price), status=status, order=result,
                                    filled=filled, fill_price=fill_price, **{**extra, **more},
                                    event={"at": _iso(self.deps.now()), "what": f"order {order.get('status')}, filled {filled:g}"})
        done = write(expect)
        if done is None and "executing" not in expect:
            cur = self.book.get(oid)
            if (found_later and status != "failed" and cur is not None and cur["status"] == "failed" and cur.get("resolved_by")):
                # The owner marked it "not placed" a moment before this look-up found it at Groww. The order exists:
                # count it again (placed or done, so its money is at work) and tell the owner loudly.
                done = write(("failed",), late_found=True, error="Found at Groww after it was marked not placed. Check Groww now.")
            if done is None and found_later and cur is not None and cur["status"] == "done" and cur.get("recorded_by_owner"):
                # The owner recorded it as placed; Groww now says something else. Nothing is changed: the owner is told, once.
                theirs = float(cur.get("filled") or 0)
                if status == "failed" or abs(filled - theirs) > 1e-9:
                    if self.book.flag_once(oid, "contradiction_alerted_at", self.deps.now()) is not None:
                        try:
                            self.deps.send(f"<b>{_e(_head(cur))}: Groww's answer differs from what you recorded.</b> You recorded "
                                           f"{theirs:g} filled; Groww shows {_e(order.get('order_status') or status)}, {filled:g} filled "
                                           f"(reference {_e(cur.get('reference') or '?')}). Nothing was changed: check Groww now.")
                        except Exception as e:  # noqa: BLE001
                            log.warning("could not send the contradiction alert: %s", type(e).__name__)
            if done is None:
                return offer   # another process wrote this result first (it applied the fill and told the user): once only
        if done is None:   # the offer was moved on by someone else while its order was placed: no second, separate ledger write
            log.warning("the result of approved order %s could not be written: the offer is no longer executing", offer.get("code"))
            try:
                self.deps.send(f"<b>{_e(_head(offer))}: the order's result could not be recorded.</b> Check Groww now (reference "
                               f"{_e(offer.get('reference') or 'AP-' + str(offer['id']).upper())}). The offer is still counted as money at work.")
            except Exception as e:  # noqa: BLE001
                log.warning("could not send the alert: %s", type(e).__name__)
            return offer
        try:
            self.deps.record(offer, order)
        except Exception as e:  # noqa: BLE001 - the order is placed; its record here is the source of truth
            log.warning("could not add the approved order to the order history: %s", e)
        self._tell(done or offer)
        return done or offer

    # -- an order whose outcome is not known: find out (read-only), or the owner says -----------------------
    def resolve_unknown(self, *, force: bool = False, only: str | None = None, limit: int | None = None) -> int:
        """Look up each ``unknown`` offer of this mode at Groww by its reference (READ-ONLY: this never places, modifies or
        cancels anything), oldest look-up first, at most ``limit`` of them. Found and complete and this offer's own: the result
        is written like a normal placement. Anything else (not found, an error, a failed status read, another order): it stays
        unknown; after MAX_LOOKUPS the owner is told once. Never while the kill switch is on. ``self.results`` says, per offer,
        what each look-up of this call found. Returns how many left ``unknown``."""
        self.results = {}
        if self.deps.lookup is None or self.deps.halted():
            return 0
        try:
            self.book.load()
        except OffersUnreadable as e:
            log.warning("%s", e)
            return 0
        n = looked = 0
        due = sorted((o for o in self.book.load()["offers"].values()
                      if o["mode"] == self.mode and o["status"] == "unknown" and (only is None or o["id"] == only)),
                     key=lambda o: str(o.get("last_lookup_at") or ""))
        for o in due:
            if limit is not None and looked >= limit:
                break
            taken = self.book.take_lookup(o["id"], self.deps.now(), force=force)
            if taken is None:
                continue
            looked += 1
            self.reads += 1
            if self._look_up_one(o, taken) is not None:
                continue
            if int(taken.get("lookups") or 0) >= MAX_LOOKUPS:   # >=: a look-up that took the 30th but died before this is made up
                gave = self.book.give_up(o["id"], self.deps.now())
                if gave is not None:
                    self._tell(gave)
            n += 1
        return n

    def _look_up_one(self, o: dict[str, Any], taken: dict[str, Any]) -> dict[str, Any] | None:
        """One counted look-up. Returns the offer when it was resolved, else None (it stays unknown)."""
        oid = o["id"]
        try:
            found = self.deps.lookup(oid) if self.deps.lookup is not None else {}
        except Exception as e:  # noqa: BLE001 - the look-up counted; the offer stays unknown
            log.warning("look-up of offer %s failed: %s", o.get("code"), type(e).__name__)
            self.results[oid] = {"kind": "error", "detail": type(e).__name__}
            return None
        if not isinstance(found, dict) or (found and (found.get("unreadable") or not found.get("groww_order_id"))):
            self.results[oid] = {"kind": "incomplete", "detail": "the answer could not be read"}
            return None
        if not found:   # an empty answer, or Groww saying there is no such order
            self.results[oid] = {"kind": "not_found", "detail": ""}
            return None
        order = dict(found)
        if self.deps.status is not None:
            try:
                st = self.deps.status(str(found["groww_order_id"]))
            except Exception as e:  # noqa: BLE001 - a failed read never stands for an answer
                log.warning("status of the found order %s unavailable: %s", o.get("code"), type(e).__name__)
                st = None
            if not (isinstance(st, dict) and isinstance(st.get("order_status"), str) and st["order_status"].strip()):
                self.results[oid] = {"kind": "incomplete", "detail": "the status read did not answer"}
                return None
            order = {**found, **{k: v for k, v in st.items() if v is not None}}
            status_gave_no_figure = bool(st.get("filled_quantity_missing")) or st.get("filled_quantity") is None
            if (_num(st.get("filled_quantity")) == 0 or st.get("filled_quantity_missing")) and (_num(found.get("filled_quantity")) or 0) > 0:
                order["filled_quantity"] = found["filled_quantity"]   # a zero from a read that gave no figure is not a real figure
        else:
            status_gave_no_figure = False
        from .groww import classify_status
        word = order.get("order_status")
        kind = order.get("status") if order.get("status") in ("filled", "failed", "open") else (classify_status(word) if isinstance(word, str) else "open")
        if kind == "failed" and (status_gave_no_figure or order.get("filled_quantity") is None):
            # rejected/cancelled/expired with no filled figure: it may have part filled; only an explicit 0 says nothing did
            self.results[oid] = {"kind": "incomplete", "detail": "the read gave no filled figure"}
            return None
        bad = check_found(taken, order)
        if bad is not None:
            kind, why = bad
            self.results[oid] = {"kind": kind, "detail": why}
            if kind == "mismatch" and self.book.flag_once(oid, "mismatch_alerted_at", self.deps.now()) is not None:
                try:
                    self.deps.send(f"<b>{_e(_head(taken))}: Groww returned an order that does not match this offer.</b> Check Groww now "
                                   f"(reference {_e(taken.get('reference') or '?')}). It was not recorded; the offer stays "
                                   "outcome not known.")
                except Exception as e:  # noqa: BLE001
                    log.warning("could not send the mismatch alert: %s", type(e).__name__)
            return None
        full = {**order, "symbol": o["symbol"], "side": o["side"], "qty": o["qty"],
                "order_reference_id": taken.get("reference") or order.get("order_reference_id"), "broker": "groww", "live": True}
        after = self._finish(self.book.get(oid) or taken, full, float(o["ref_price"]), ("unknown",), found_later=True)
        if after.get("status") != "unknown":
            self.results[oid] = {"kind": "found", "detail": f"now {after.get('status')}"}
            return after
        self.results[oid] = {"kind": "found", "detail": "another process wrote the result"}
        return after

    def _owner_may_act(self, offer_id: str, allowed: tuple[str, ...] = ("unknown", "placed")) -> dict[str, Any]:
        halted = self.deps.halted()
        if halted:
            raise Refused(halted)
        self._book_ok()
        cur = self.book.get(offer_id)
        if cur is None or cur["mode"] != self.mode:
            raise Refused("No such offer.")
        if cur["status"] not in allowed:
            raise Refused(_already(cur["status"]))
        return cur

    def mark_stuck(self, offer_id: str, via: str) -> dict[str, Any]:
        """The owner's command for an offer that has been 'being placed' for more than 15 minutes: it becomes 'outcome not known' and
        the look-up machinery takes over. Never talks to Groww; works while halted; the offer keeps counting and blocking."""
        self._book_ok()
        cur = self.book.get(offer_id)
        if cur is None or cur["mode"] != self.mode:
            raise Refused("No such offer.")
        state, info = self.book.mark_stuck(offer_id, self.deps.now())
        if state == "status":
            raise Refused(f"This offer is now {info}, not being placed. Nothing was changed.")
        if state == "no_time":
            raise Refused("This offer has no usable claim time, so it cannot be told how long it has been being placed. Nothing was changed.")
        if state == "young":
            have = int(info // 60)
            more = max(1, math.ceil((STUCK_AFTER_S - info) / 60))
            raise Refused(f"This offer has been being placed for {have} minutes. --stuck is only for one that has been being placed for "
                          f"more than 15 minutes ({more} more minutes). Nothing was changed.")
        self._tell(info)
        return info

    def mark_not_placed(self, offer_id: str, via: str) -> dict[str, Any]:
        """The owner has checked Groww and says the order is not there: ``unknown`` -> ``failed``, its budget free again."""
        cur = self._owner_may_act(offer_id)
        if cur["status"] == "placed" and float(cur.get("filled") or 0) > 0:
            raise Refused(f"{float(cur['filled']):g} of it is already filled (it is in the ledger): record the final fill with --placed "
                          "QTY PRICE instead.")
        done = self.book.update(offer_id, ("unknown", "placed"), unfilled=True, status="failed", resolved_by=via,
                                error="You checked Groww and marked it not placed (offer-outcome). Its budget is free again.",
                                event={"at": _iso(self.deps.now()), "what": f"marked not placed via {via}"})
        if done is None:
            cur2 = self.book.get(offer_id)
            if cur2 is not None and cur2["status"] == "placed":
                raise Refused(f"{float(cur2.get('filled') or 0):g} of it is already filled (it is in the ledger): record the final fill "
                              "with --placed QTY PRICE instead.")
            raise Refused(_already(cur2["status"]) if cur2 else "No such offer.")
        self._tell(done)
        return done

    def mark_placed(self, offer_id: str, qty: float, price: float, via: str, *, price_checked: bool = False) -> dict[str, Any]:
        """The owner has checked Groww and says it was placed: ``unknown`` -> ``done`` with what he says filled, through the
        same code a looked-up placement uses. Sends nothing to Groww."""
        cur = self._owner_may_act(offer_id)
        seen = self.results.get(offer_id) or {}
        if cur["status"] == "placed" and seen.get("kind") == "open":
            raise Refused(f"Groww shows this order as {seen.get('detail') or 'OPEN'}: it is still open at Groww, so a final fill cannot be "
                          "recorded (the rest can still fill). Cancel it in the Groww app, or wait until it has finished.")
        already = float(cur.get("filled") or 0) if cur["status"] == "placed" else 0.0
        if isinstance(qty, bool) or not isinstance(qty, (int, float)) or not math.isfinite(qty) or qty != int(qty) \
                or qty < 1 or qty > int(cur["qty"]):
            raise Refused(f"The quantity must be a whole number from 1 to {int(cur['qty'])}.")
        if isinstance(price, bool) or not isinstance(price, (int, float)) or not math.isfinite(price) or not price > 0:
            raise Refused("The price must be above zero.")
        ref_price = float(cur["ref_price"])
        if not price_checked and abs(price - ref_price) / ref_price * 100.0 > PRICE_SANITY_PCT:
            raise Refused(f"{price:,.2f} is more than {PRICE_SANITY_PCT:g}% away from the offer's price {ref_price:,.2f}. If you "
                          "have checked it in the Groww app, say so with --price-checked.")
        qty = int(qty)
        if qty < already:
            raise Refused(f"At least {already:g} is already filled (it is in the ledger): the final quantity cannot be lower.")
        if cur["status"] == "placed":   # the final fill of an order that was open: the new part goes into the ledger with the status
            settled = self.book.settle(offer_id, ("placed",), (self.mode, cur["symbol"], cur["side"], qty - already, float(price)),
                                                 cumulative=(float(qty), float(price)), status="done", resolved_by=via, recorded_by_owner=True,
                                                 error=None, event={"at": _iso(self.deps.now()), "what": f"recorded as placed via {via}"})
            if settled is None:
                cur2 = self.book.get(offer_id)
                if cur2 is not None and cur2["status"] == "placed" and float(cur2.get("filled") or 0) > qty:
                    raise Refused(f"The engine already holds a larger fill of {float(cur2['filled']):g} for this order; nothing was changed.")
                raise Refused(_already(cur2["status"]) if cur2 else "No such offer.")
            try:
                kind_word = "filled" if qty >= int(cur["qty"]) else "partial"   # (kept out of the dict: the status-set tests read this file)
                self.deps.record(cur, {"status": kind_word, "order_status": "RECORDED_BY_OWNER",
                                       "filled_quantity": qty, "average_fill_price": float(price), "symbol": cur["symbol"],
                                       "side": cur["side"], "qty": cur["qty"], "groww_order_id": (cur.get("order") or {}).get("groww_order_id"),
                                       "order_reference_id": cur.get("reference") or ("AP-" + str(cur["id"]).upper()), "broker": "groww", "live": True})
            except Exception as e:  # noqa: BLE001
                log.warning("could not add the recorded order to the order history: %s", type(e).__name__)
            self._tell(settled)
            return settled
        word = "filled" if qty >= int(cur["qty"]) else "partial"   # (kept out of the order dict: the status-set tests read this file)
        order = {"status": word, "order_status": "RECORDED_BY_OWNER",
                 "filled_quantity": qty, "average_fill_price": float(price), "symbol": cur["symbol"], "side": cur["side"],
                 "qty": cur["qty"], "order_reference_id": cur.get("reference"), "broker": "groww", "live": True}
        out = self._finish(cur, order, float(price), ("unknown",), recorded_by_owner=True, resolved_by=via)
        if out.get("status") not in ("done", "placed", "failed") or not out.get("recorded_by_owner"):   # another process got there first
            cur2 = self.book.get(offer_id)
            raise Refused(_already(cur2["status"]) if cur2 else "No such offer.")
        return out

    def reconcile_placed(self, *, force: bool = False, only: str | None = None, limit: int | None = None,
                         min_age_s: float = LOOKUP_GAP_S) -> int:
        """Orders that were placed and were still open: read their state at Groww (READ-ONLY: by order id, else by reference), at
        most ``limit`` offers per call, each at most once a minute, never while halted. A read that failed, did not say what the
        order's status is, or is another order changes nothing. Finished at Groww: ``done`` (what filled goes to the ledger in the
        same write) or ``failed`` (rejected, cancelled or expired with nothing filled), one message. A part fill while it is still
        open is added to the ledger quietly. Returns how many offers changed status."""
        if self.deps.halted():
            return 0
        try:
            self.book.load()
        except OffersUnreadable as e:
            log.warning("%s", e)
            return 0
        due = sorted((o for o in self.book.load()["offers"].values()
                      if o["mode"] == self.mode and o["status"] == "placed" and (only is None or o["id"] == only)),
                     key=lambda o: str(o.get("last_check_at") or ""))
        changed = looked = 0
        for o in due:
            if limit is not None and looked >= limit:
                break
            taken = self.book.take_check(o["id"], self.deps.now(), force=force, gap=max(min_age_s, LOOKUP_GAP_S))
            if taken is None:
                continue
            looked += 1
            self.reads += 1
            if self._reconcile_one(taken):
                changed += 1
        return changed

    def _reconcile_one(self, o: dict[str, Any]) -> bool:
        from .groww import classify_status
        oid = o["id"]
        gid = (o.get("order") or {}).get("groww_order_id")
        try:
            if gid and self.deps.status is not None:
                got: Any = self.deps.status(str(gid))
                base = {"groww_order_id": gid}
            elif self.deps.lookup is not None:
                got, base = self.deps.lookup(oid), {}
            else:
                self.results[oid] = {"kind": "incomplete", "detail": "no way to read it"}
                return False
        except Exception as e:  # noqa: BLE001 - a read that failed changes nothing
            log.warning("could not read the state of placed order %s: %s", o.get("code"), type(e).__name__)
            self.results[oid] = {"kind": "error", "detail": type(e).__name__}
            return False
        if not (isinstance(got, dict) and isinstance(got.get("order_status"), str) and got["order_status"].strip()):
            self.results[oid] = {"kind": "incomplete", "detail": "the read did not say what the order's status is"}
            return False
        order = {**base, **{k: v for k, v in got.items() if v is not None}}
        no_figure = bool(got.get("filled_quantity_missing")) or got.get("filled_quantity") is None
        if no_figure:
            order.pop("filled_quantity", None)          # a figure the read did not give is missing, never an explicit 0
        bad = check_found(o, order)
        if bad is not None:
            self.results[oid] = {"kind": bad[0], "detail": bad[1]}
            if bad[0] == "mismatch" and self.book.flag_once(oid, "mismatch_alerted_at", self.deps.now()) is not None:
                try:
                    self.deps.send(f"<b>{_e(_head(o))}: Groww returned an order that does not match this offer.</b> Check Groww now "
                                   f"(reference {_e(o.get('reference') or 'AP-' + str(oid).upper())}). Nothing was changed.")
                except Exception as e:  # noqa: BLE001
                    log.warning("could not send the mismatch alert: %s", type(e).__name__)
            return False
        kind = order.get("status") if order.get("status") in ("filled", "failed", "open") else classify_status(order["order_status"])
        if kind == "failed" and no_figure:   # rejected/cancelled with no filled figure: it may have part filled; only an explicit 0 says nothing did
            self.results[oid] = {"kind": "incomplete", "detail": "the read gave no filled figure"}
            return False
        filled = _filled(order)
        already = float(o.get("filled") or 0)
        if filled + 1e-9 < already:
            return False                                # an older figure: the ledger keeps what it has
        px = _fill_price(order, float(o.get("fill_price") or o["ref_price"]))
        new = filled - already
        full = {**order, "symbol": o["symbol"], "side": o["side"], "qty": o["qty"],
                "order_reference_id": o.get("reference") or "AP-" + str(oid).upper(), "broker": "groww", "live": True}
        result = {k: order.get(k) for k in ("groww_order_id", "order_status", "status", "filled_quantity", "average_fill_price", "remark")
                  if order.get(k) is not None}
        event = {"at": _iso(self.deps.now()), "what": f"reconciled: {order['order_status']}, filled {filled:g}"}
        fill = (self.mode, o["symbol"], o["side"], new, px)
        if kind == "open":
            self.results[oid] = {"kind": "open", "detail": str(order["order_status"])}
            if new > 0:   # a part fill while it is still open: the ledger gets it, the rest stays counted, no message
                self.book.settle(oid, ("placed",), fill, cumulative=(filled, px), status="placed", order={**(o.get("order") or {}), **result},
                                 event=event)
                self._record_quietly(o, full)
            return False
        if kind == "failed" and filled <= 0 and already <= 0:
            word = str(order["order_status"]).upper()
            told = bool(self.deps.told_failure is not None and self.deps.told_failure(o))
            done = self.book.settle(oid, ("placed",), None, status="failed", order={**(o.get("order") or {}), **result},
                                    error=f"Groww shows this order as {word}, with nothing filled.", reconciled=True, event=event)
            if done is None:
                return False
            self._record_quietly(o, full)
            if not told:   # the watch's own "did not go through" email already said it: one message, not two
                self._tell(done)
            return True
        done = self.book.settle(oid, ("placed",), fill, cumulative=(filled, px), status="done",
                                order={**(o.get("order") or {}), **result}, reconciled=True, event=event)
        if done is None:
            return False
        self._record_quietly(o, full)
        self._tell(done)
        return True

    def _record_quietly(self, offer: dict[str, Any], order: dict[str, Any]) -> None:
        try:
            self.deps.record(offer, order)
        except Exception as e:  # noqa: BLE001
            log.warning("could not add the reconciled order to the order history: %s", type(e).__name__)

    def _tell(self, offer: dict[str, Any]) -> None:
        try:
            self.deps.send(result_text(offer))
        except Exception as e:  # noqa: BLE001 - the offer record is the truth; a message is a courtesy
            log.warning("could not send the result of offer %s: %s", offer.get("code"), e)

    @staticmethod
    def _recent(mine: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Every offer whose outcome is not known first (never cut off), then the other finished ones, newest first, 15 in all."""
        def newest(rows: Any) -> list[dict[str, Any]]:
            return sorted(rows, key=lambda o: o["created_at"], reverse=True)
        unknown = newest(o for o in mine if o["status"] == "unknown")
        rest = newest(o for o in mine if o["status"] not in ("pending", "unknown"))
        return unknown + rest[:max(0, 15 - len(unknown))]

    # -- views --------------------------------------------------------------------------------------------
    def summary(self) -> dict[str, Any]:
        now = self.deps.now()
        try:
            d = self.book.load()
        except OffersUnreadable as e:   # shown, never treated as an empty book: nothing is free, nothing is open
            b = self.budget()
            return {"mode": self.mode, "budget": b, "used": b["budget"], "remaining": 0.0, "approved_today": 0, "open": [], "recent": [],
                    "positions": {}, "unreadable": str(e)}
        today = now.astimezone(IST).date().isoformat()
        mine = [o for o in d["offers"].values() if o["mode"] == self.mode]
        b = self.budget()
        broken = None
        buys_off = b.get("unreadable")
        used = round(sum(float(r.get("cost") or 0) for r in d["ledger"].get(self.mode, {}).values()), 2)
        return {"mode": self.mode, "budget": b, "used": used, "remaining": round(b["budget"] - used, 2),
                "approved_today": sum(1 for o in mine if o.get("approved_at", "")[:10] == today),
                "open": sorted((o for o in mine if o["status"] == "pending" and (_parse(o["expires_at"]) or now) > now),
                               key=lambda o: o["created_at"]),
                "recent": self._recent(mine),
                "positions": d["ledger"].get(self.mode, {}), **({"unreadable": broken} if broken else {}),
                **({"buys_off": buys_off} if buys_off else {})}


# ----------------------------------------------------------------------------------------------- messages
def _e(v: Any) -> str:
    import html
    return html.escape(str(v), quote=False)


def offer_text(offer: dict[str, Any], *, approvals_url: str | None = None, today: int | None = None) -> str:
    """The Telegram/email text of an offer (HTML). Opening a link in it places nothing."""
    verb = offer["side"].upper()
    dry = offer["mode"] == "dry"
    until = _iso(_parse(offer["expires_at"]) or datetime.now(IST))[11:16]
    lines = [f"<b>{'PRACTICE ' if dry else 'REAL '}{verb} OFFER #{_e(offer['code'])}</b>",
             f"{verb} {offer['qty']} × <b>{_e(offer['symbol'])}</b>, price {offer['ref_price']:,.2f}, about {_inr(offer['est_value'])}",
             f"Valid until {until} IST."]
    cost = cost_text(offer)
    if cost:
        lines.insert(2, _e(cost))
    if offer.get("headline"):
        lines.append(_e(offer["headline"]))
    if today is not None:
        lines.append(f"Approved today: {today}.")
    lines.append("Practice run: the order goes to a practice account, not to Groww." if dry
                 else "Pressing approve sends a real DAY limit order to Groww after one more check.")
    if approvals_url:
        lines.append(f'Review in the app: <a href="{_e(approvals_url)}">{_e(approvals_url)}</a> (opening it places nothing).')
    return "\n".join(lines)


def _head(offer: dict[str, Any]) -> str:
    return f"{'PRACTICE ' if offer['mode'] == 'dry' else ''}{offer['side'].upper()} {offer['qty']} × {offer['symbol']} (#{offer['code']})"


def result_text(offer: dict[str, Any]) -> str:
    head = _head(offer)
    st = offer["status"]
    ref = offer.get("reference") or "?"
    if st == "unknown":
        if offer.get("unrecorded"):   # the engine could not even write the record: it will not look this one up
            return (f"<b>{_e(head)}: outcome NOT KNOWN</b> and the engine could not record it. Check Groww now for "
                    f"{offer['side'].upper()} {offer['qty']} × {_e(offer['symbol'])} (reference {_e(ref)}). It will not be sent again.")
        if offer.get("gave_up_at"):
            return (f"<b>{_e(head)}: outcome still NOT KNOWN</b> after {_e(offer.get('lookups') or 0)} look-ups. Check Groww now "
                    f"(reference {_e(ref)}). If Groww has no such order, run on the server: "
                    f"python -m trading_agent offer-outcome {_e(offer['code'])} --not-placed; if it was placed: "
                    f"python -m trading_agent offer-outcome {_e(offer['code'])} --placed QTY PRICE")
        return (f"<b>{_e(head)}: outcome NOT KNOWN.</b> The order may have reached Groww. Check Groww now for "
                f"{offer['side'].upper()} {offer['qty']} × {_e(offer['symbol'])} (reference {_e(ref)}). It will not be sent again. "
                "The engine looks it up at Groww and tells you what it finds.")
    if offer.get("late_found"):   # the owner marked it not placed, and Groww has it
        return (f"<b>{_e(head)}: found at Groww AFTER it was marked not placed.</b> Check Groww now (reference {_e(ref)}). "
                + result_text({**offer, "late_found": False}))
    found = ("found at Groww: " if offer.get("found_later") else
             "recorded by you: " if offer.get("recorded_by_owner") else "")   # an order that was 'not known' and is now known
    if st == "failed":
        return f"<b>{_e(head)}: {found}NOT placed.</b> {_e(offer.get('error') or 'The broker refused it.')}"
    filled = float(offer.get("filled") or 0)
    o = offer.get("order") or {}
    if st == "placed":
        end = "Check Groww for the fill." if found else "I will tell you when it is."
        return f"<b>{_e(head)}: {found}placed</b>, not filled yet (order {_e(o.get('groww_order_id') or '?')}). {end}"
    if filled <= 0:
        return f"<b>{_e(head)}: {found}placed but nothing filled.</b> {_e(o.get('remark') or '')}"
    px = float(offer.get("fill_price") or offer["ref_price"])
    part = "" if filled >= offer["qty"] else f" (part: {filled:g} of {offer['qty']})"
    return f"<b>{_e(head)}: {found}filled</b>{part} {filled:g} × {px:,.2f} = {_inr(filled * px)}."
