"""The real wiring of live_offers.Approvals: prices, filters, the kill switch, the broker, the order history and the messages.

``approvals_for(settings)`` is the one entry point. It returns None unless ``LIVE_APPROVAL=true``. The mode is ``dry`` (orders go to
a separate practice account, ``state/live_approval_dry.json``, and every message says so) until the paper scorecard is green and
you press Enable (``set_live_enabled``); ``live`` also needs ``GROWW_LIVE_ORDERS=true``. Nothing here is imported by the agent
unless the setting is on, and nothing here is reached by AUTO_TRADE: the two never run together (live_offers refuses).
"""
from __future__ import annotations

import json
import logging
import re
from datetime import datetime
from pathlib import Path
from typing import Any

from .live_offers import Approvals, Deps, Refused, offer_text
from .offer_costs import cost_text
from .state import atomic_write
from .timezones import IST

log = logging.getLogger(__name__)

SWITCH_FILE = "live_approval.json"
DRY_FILE = "live_approval_dry.json"


# ----------------------------------------------------------------------------------------------- the Enable switch
def read_switch(state_dir: Path) -> dict[str, Any]:
    try:
        d = json.loads((Path(state_dir) / SWITCH_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return d if isinstance(d, dict) else {}


def set_live_enabled(state_dir: Path, enabled: bool, now: datetime | None = None, *, by: str = "app") -> None:
    """Press Enable (or Disable). The paper-gate check is made by the caller (the app's endpoint) before it calls this."""
    d = read_switch(state_dir)
    d["live_enabled"] = bool(enabled)
    d["changed_at"] = (now or datetime.now(IST)).isoformat(timespec="seconds")
    d["changed_by"] = by
    if enabled and "first_enabled_at" not in d:
        d["first_enabled_at"] = d["changed_at"]
    atomic_write(Path(state_dir) / SWITCH_FILE, json.dumps(d))


def effective_mode(settings: Any) -> str | None:
    """None: approvals off. "dry": offers and buttons work, orders go to the practice account. "live": real orders."""
    if not getattr(settings, "live_approval", False):
        return None
    if getattr(settings, "groww_live_orders", False) and read_switch(settings.state_dir).get("live_enabled"):
        return "live"
    return "dry"


# ----------------------------------------------------------------------------------------------- the real dependencies
def _plain(html: str) -> str:
    import html as _h
    return _h.unescape(re.sub(r"<[^>]+>", "", html))


def approved_reference(offer_id: str) -> str:
    """The Groww order reference of an approved order: ``AP-`` and the offer id in capitals (15 characters, one hyphen). The same
    offer always gives the same reference, so a retry cannot place a second order, and the kill switch and the agent check
    recognise it as the agent's (killswitch.AGENT_PREFIXES)."""
    return f"AP-{offer_id.upper()}"


def build_deps(settings: Any, mode: str, groww: Any | None = None) -> Deps:
    from . import day_brake, killswitch, safety
    from .bands import book_for as bands_for
    from .broker import LocalPaperBroker
    from .costs import cost_model_for
    from .groww_hours import default_calendar
    from .indian_filters import filters_for
    from .integration import buy_block as integration_block
    from .runner import cached_notifier, free_prices, make_groww

    free = free_prices(settings)
    calendar = default_calendar(settings)
    holder: dict[str, Any] = {}
    if groww is not None:      # the watch's own client: no second client, no second login
        holder["g"] = groww
    notifier = cached_notifier(settings)

    def broker() -> Any:   # a real client, built when first needed (it asks for the cached token, never for a new one needlessly)
        if "g" not in holder:
            holder["g"] = make_groww(settings, free)
        return holder["g"]

    def dry() -> Any:
        if "d" not in holder:
            holder["d"] = LocalPaperBroker(Path(settings.state_dir) / DRY_FILE, starting_cash=float(settings.live_approval_budget),
                                           price_fn=free, currency="INR", whole_shares=True,
                                           cost_model=cost_model_for("in"), shared=True)
        return holder["d"]

    def now() -> datetime:
        return datetime.now(IST)

    def price(symbol: str) -> float:
        return float(broker().latest_price(symbol) if mode == "live" else free(symbol))

    def cash() -> float:
        return float(broker().available_cash() if mode == "live" else dry().account().cash)

    def sellable(symbol: str) -> float:
        return float(broker().sellable_qty(symbol)) if mode == "live" else 10 ** 9

    def buy_block(symbol: str) -> str | None:
        n = now()
        return (bands_for(settings).refuse_buy(symbol) or filters_for(settings).refuse_buy(symbol)
                or integration_block(settings) or day_brake.reason(settings.state_dir, n))

    def place(offer: dict[str, Any], qty: int, ref: str) -> dict[str, Any]:
        if mode == "live":
            return broker().submit_order(offer["symbol"], offer["side"], qty=qty, reference_id=approved_reference(ref))
        o = dry().submit_order(offer["symbol"], offer["side"], qty=qty)
        return {**o, "status": o.get("status") or "filled", "filled_quantity": o.get("qty", qty),
                "average_fill_price": o.get("filled_avg_price")}

    def record(offer: dict[str, Any], order: dict[str, Any]) -> None:
        if mode != "live":
            return
        from .live import record_order
        from .state import State, gtt_lock
        path = Path(settings.state_dir) / "state.json"
        with gtt_lock(Path(settings.state_dir)):
            st = State(path)
            record_order(st, order, None, source="approval")
            st.save_only(["live_orders"])

    def send(html: str) -> None:
        text = _plain(html)
        subject = text.splitlines()[0][:120] if text else "Order"
        notifier().send(f"[ORDER] {subject}", text, html=f"<div style='font-family:sans-serif'>{html.replace(chr(10), '<br>')}</div>",
                        telegram_html=html, telegram_plain=text)

    def status(order_id: str) -> dict[str, Any]:
        return broker().confirm_order(order_id, tries=1)

    def lookup(offer_id: str) -> dict[str, Any]:
        """Groww's order for the offer's reference, with its ``status``, or {} when Groww has none. READ-ONLY: one GET."""
        import requests

        from .groww import GrowwAPIError, classify_status
        try:
            found = broker().order_status_by_reference(approved_reference(offer_id))
        except GrowwAPIError as e:
            if e.http_status == 404:   # Groww says there is no such order: an answer, not an error
                return {}
            raise
        except requests.HTTPError as e:
            if getattr(getattr(e, "response", None), "status_code", None) == 404:
                return {}
            raise
        if found is None or found == {} or found == []:   # an empty payload: nothing there
            return {}
        if not isinstance(found, dict):                    # something else (a list of rows, text): never read as "no order"
            return {"unreadable": type(found).__name__}
        gid = found.get("groww_order_id")
        if isinstance(gid, bool) or not isinstance(gid, (str, int)) or not str(gid).strip() or gid == 0:
            return {**found, "unreadable": "no order id"}
        return {**found, "status": classify_status(found.get("order_status"))}

    def told_failure(offer: dict[str, Any]) -> bool:
        """Has the watch already told you (its own "did not go through" email) that this order failed? It marks the order's row in
        state.json failed when it does, so that row is the record."""
        gid = (offer.get("order") or {}).get("groww_order_id")
        if not gid:
            return False
        from .state import State
        rows = State(Path(settings.state_dir) / "state.json").data.get("live_orders") or []
        return any(o.get("groww_order_id") == gid and o.get("status") == "failed" for o in rows)

    return Deps(now=now, price=price, cash=cash, sellable=sellable, buy_block=buy_block,
                halted=lambda: killswitch.reason(settings.state_dir, "place an approved order"),
                market_open=lambda n: safety.market_open(n, calendar), place=place, record=record, send=send,
                status=status if mode == "live" else None, lookup=lookup if mode == "live" else None,
                told_failure=told_failure if mode == "live" else None)


def approvals_for(settings: Any, *, mode: str | None = None, groww: Any | None = None) -> Approvals | None:
    mode = mode or effective_mode(settings)
    if mode is None:
        return None
    return Approvals(settings.state_dir, build_deps(settings, mode) if groww is None else build_deps(settings, mode, groww=groww), mode=mode, ttl_min=settings.live_approval_ttl_min,
                     default_budget=settings.live_approval_budget, ddpi_confirmed=settings.groww_ddpi_confirmed,
                     live_orders=settings.groww_live_orders, auto_trade=settings.auto_trade)


def resolve_outstanding(settings: Any, broker: Any) -> int:
    """The watch's look-up of real orders whose outcome is not known, with the watch's own Groww client: at most ONE offer per
    call (the oldest look-up first), so it never delays the work around it. Reads the offers file
    only; builds nothing when no live offer is ``unknown``. Read-only toward Groww. Never raises."""
    try:
        from .live_offers import OfferBook
        offers = list(OfferBook(Path(settings.state_dir)).load()["offers"].values())
        unknown = any(o.get("mode") == "live" and o.get("status") == "unknown" for o in offers)
        placed = any(o.get("mode") == "live" and o.get("status") == "placed" for o in offers)
        if not unknown and not placed:
            return 0
        ap = approvals_for(settings, mode="live", groww=broker)
        if ap is None:
            return 0
        n = 0
        if placed:   # a placed order not read for 3 minutes goes first, so a long run of unknown look-ups cannot starve it
            n += ap.reconcile_placed(limit=1, min_age_s=STALE_PLACED_S)
        if unknown and ap.reads == 0:
            n += ap.resolve_unknown(limit=1)
        if placed and ap.reads == 0:
            n += ap.reconcile_placed(limit=1)
        return n
    except Exception as e:  # noqa: BLE001 - a look-up must never break the watch
        log.warning("look-up of orders with an unknown outcome failed: %s", type(e).__name__)
        return 0


# ----------------------------------------------------------------------------------------------- sending an offer
def approvals_url(settings: Any) -> str | None:
    from .telegram_cards import dashboard_base
    base = dashboard_base(settings)
    return f"{base}/#approvals" if base else None


def offer_buttons(offer: dict[str, Any]) -> dict[str, Any]:
    """The Telegram buttons of an offer: Review (then Place) or Reject. callback_data stays far under Telegram's 64 bytes."""
    return {"inline_keyboard": [[{"text": "🔎 Review & approve", "callback_data": f"lo:{offer['id']}:rv"},
                                 {"text": "✖ Reject", "callback_data": f"lo:{offer['id']}:rj"}]]}


def offer_message(settings: Any, offer: dict[str, Any], approved_today: int | None = None) -> tuple[str, str, str, dict[str, Any]]:
    """(subject, plain body, html, telegram buttons) for the offer email and Telegram message."""
    html = offer_text(offer, approvals_url=approvals_url(settings), today=approved_today)
    plain = _plain(html)
    subject = f"[OFFER] {'PRACTICE ' if offer['mode'] == 'dry' else ''}{offer['side'].upper()} {offer['symbol']} #{offer['code']}"
    return subject, plain, html, offer_buttons(offer)


def damaged_files(settings: Any) -> list[dict[str, str]]:
    """The money files that exist but cannot be read, each with the owner's sentence and a key that changes when the file does
    (path, size, time): the approvals file, the budget file and the day-brake file. Reads only."""
    from . import day_brake
    from .live_offers import BUDGET_FILE, OFFERS_FILE, BudgetUnreadable, OffersUnreadable, OfferBook, read_budget
    state_dir = Path(settings.state_dir)
    found: list[dict[str, str]] = []

    def add(kind: str, name: str, sentence: str) -> None:
        p = state_dir / name
        try:
            st = p.stat()
            stamp = f"{st.st_mtime_ns}:{st.st_size}"
        except OSError:
            stamp = "?"
        found.append({"kind": kind, "path": str(p), "sentence": sentence, "key": f"damaged:{kind}:{p}:{stamp}"})
    try:
        OfferBook(state_dir).load()
    except OffersUnreadable as e:
        add("approvals", OFFERS_FILE, str(e))
    except Exception:  # noqa: BLE001
        pass
    try:
        read_budget(state_dir, datetime.now(IST), float(getattr(settings, "live_approval_budget", 100_000.0) or 100_000.0))
    except BudgetUnreadable as e:
        add("budget", BUDGET_FILE, str(e))
    except Exception:  # noqa: BLE001
        pass
    broken = day_brake.damaged(state_dir)
    if broken:
        add("day brake", day_brake.FILE, broken)
    return found


def alert_damaged_files(settings: Any, notifier: Any) -> list[dict[str, str]]:
    """Tell the owner ONCE per damaged money file (until the file changes), in the normal notification channel. Never raises."""
    try:
        found = damaged_files(settings)
        for f in found:
            note_once(settings, notifier, f["key"], f"[APPROVALS] the {f['kind']} file could not be read",
                      f["sentence"] + "\nNothing was overwritten. Repair it or restore the last good copy (docs/runbook.md, section 8).")
        return found
    except Exception as e:  # noqa: BLE001
        log.warning("could not check the money files (%s)", type(e).__name__)
        return []


NOTES_FILE = "approvals_notes.json"
STALE_PLACED_S = 180.0


def note_once(settings: Any, notifier: Any, key: str, subject: str, body: str) -> bool:
    """Tell the owner something ONCE per ``key`` (kept in its own small file, never the approvals file). True when it was sent now."""
    from .live_offers import _locked, _read
    path = Path(settings.state_dir) / NOTES_FILE
    try:
        with _locked(path):
            seen = _read(path)
            if key in seen:
                return False
            seen[key] = datetime.now(IST).isoformat(timespec="seconds")
            atomic_write(path, json.dumps(dict(list(seen.items())[-300:])))
        if notifier is not None:
            notifier.send(subject, body)
        return True
    except Exception as e:  # noqa: BLE001 - a note never breaks anything
        log.warning("could not send a note (%s)", type(e).__name__)
        return False


def offer_for_recommendation(settings: Any, rec: dict[str, Any], notifier: Any) -> dict[str, Any] | None:
    """Called after a recommendation was sent: make the offer, if the rules allow one, and send it. Never raises, never places
    an order, and does nothing unless LIVE_APPROVAL=true."""
    try:
        approvals = approvals_for(settings)
        if approvals is None or notifier is None:
            return None
        try:
            offer = approvals.make_offer(rec)
        except Refused as r:
            if "could not be read" in str(r):
                alert_damaged_files(settings, notifier)
            log.info("no offer for %s %s: %s", rec.get("action"), rec.get("ticker"), r)
            if "is already open (#" in str(r):   # the guard: an earlier order for this stock and side is still open. Say so, once a day.
                today = datetime.now(IST).date().isoformat()
                note_once(settings, notifier, f"{today}:{str(rec.get('ticker')).upper()}:{rec.get('action')}",
                          f"[OFFER] no offer for {str(rec.get('action')).upper()} {str(rec.get('ticker')).upper()}",
                          f"No offer was made for this recommendation: {r} Check Groww for that order; if it is finished the engine "
                          "reconciles it within minutes, or resolve it with: python -m trading_agent offer-outcome <code>")
            return None
        subject, plain, html, buttons = offer_message(settings, offer, approvals.summary()["approved_today"])
        notifier.send(subject, plain, html=f"<div style='font-family:sans-serif'>{html.replace(chr(10), '<br>')}</div>",
                      telegram_html=html, telegram_plain=plain, telegram_button=buttons)
        return offer
    except Exception:  # noqa: BLE001 - an offer is an extra; the recommendation itself has already gone out
        log.exception("could not make or send an offer")
        return None


# ----------------------------------------------------------------------------------------------- the dashboard's API
PUBLIC_FIELDS = ("id", "code", "side", "symbol", "qty", "ref_price", "est_value", "status", "mode", "created_at", "expires_at",
                 "headline", "confidence", "filled", "fill_price", "error", "approved_via", "approved_at", "cost")   # cost: a sentence worked out here, not kept in the file


def _public(o: dict[str, Any]) -> dict[str, Any]:
    out = {k: o.get(k) for k in PUBLIC_FIELDS}
    out["cost"] = cost_text(o)
    out["remark"] = (o.get("order") or {}).get("remark")
    return out


def _need(settings: Any, approvals: Approvals | None) -> Approvals:
    ap = approvals or approvals_for(settings)
    if ap is None:
        raise ValueError("Live approvals are switched off (LIVE_APPROVAL=false).")
    return ap


def _buys_off(settings: Any, summary: dict[str, Any]) -> dict[str, Any]:
    """Why BUYS are off while a damaged budget or day-brake file is waiting to be repaired (sells and the kill switch work): the
    sentences, or nothing. The approvals file itself is the page-wide ``approvals_error``."""
    try:
        reasons = [f["sentence"] for f in damaged_files(settings) if f["kind"] in ("budget", "day brake")]
    except Exception:  # noqa: BLE001
        reasons = []
    if summary.get("buys_off") and not any(summary["buys_off"] in r for r in reasons):
        reasons.insert(0, summary["buys_off"])
    return {"buys_off": " ".join(reasons)} if reasons else {}


def _kill_lookups(settings: Any) -> dict[str, Any]:
    """What the look-ups of orders of unknown outcome found after the last Stop, while trading is halted (else nothing)."""
    from . import killswitch
    rec = killswitch.lookup_result(settings.state_dir) if killswitch.status(settings.state_dir) is not None else None
    return {"kill_lookups": rec} if rec else {}


def api_state(settings: Any, approvals: Approvals | None = None) -> dict[str, Any]:
    mode = effective_mode(settings)
    if mode is None and approvals is None:
        return {"on": False}
    ap = approvals or approvals_for(settings, mode=mode)
    if ap is None:
        return {"on": False}
    s = ap.summary()
    sw = read_switch(settings.state_dir)
    card = None
    if ap.mode == "dry" and approvals is None:   # the scorecard reads prices: not for fakes, not once live
        try:
            card = scorecard_for(settings)
        except Exception:  # noqa: BLE001
            log.exception("could not build the paper scorecard")
    return {"on": True, "mode": ap.mode, "live_enabled": bool(sw.get("live_enabled")), "scorecard": card,
            "live_orders_flag": bool(getattr(settings, "groww_live_orders", False)), "auto_trade": bool(getattr(settings, "auto_trade", False)),
            "budget": s["budget"], "used": s["used"], "remaining": s["remaining"], "approved_today": s["approved_today"],
            "open": [_public(o) for o in s["open"]], "recent": [_public(o) for o in s["recent"]], "positions": s["positions"],
            **({"approvals_error": s["unreadable"]} if s.get("unreadable") else {}),
            **_buys_off(settings, s),   # only when the file is damaged: the shape is otherwise unchanged
            **_kill_lookups(settings)}


def api_review(settings: Any, offer_id: str, approvals: Approvals | None = None) -> dict[str, Any]:
    ap = _need(settings, approvals)
    try:
        r = ap.review(str(offer_id))
    except Refused as e:
        raise ValueError(str(e)) from None
    return {"offer": _public(r["offer"]), "price": r["price"], "cash": r.get("cash"), "ok": r["ok"],
            "checks": [{"name": n, "ok": ok, "text": t} for n, ok, t in r["checks"]], "budget": r["budget"]}


def api_approve(settings: Any, offer_id: str, approvals: Approvals | None = None, wait: float = 4.0) -> dict[str, Any]:
    """Approve in the background and wait ``wait`` seconds: a refusal or a quick fill comes back at once; a slow order (a
    buy waits up to two minutes for its fill) comes back as ``started`` and the page polls."""
    import threading
    ap = _need(settings, approvals)
    box: dict[str, Any] = {}
    done = threading.Event()

    def run() -> None:
        try:
            box["offer"] = ap.approve(str(offer_id), "app")
        except Refused as e:
            box["refused"] = str(e)
        except Exception as e:  # noqa: BLE001
            log.exception("approved order failed")
            box["refused"] = f"{type(e).__name__}: {str(e)[:200]}"
        finally:
            done.set()
    threading.Thread(target=run, daemon=True, name="approved-order").start()
    if not done.wait(wait):
        return {"started": True}
    if "refused" in box:
        raise ValueError(box["refused"])
    return {"started": False, "offer": _public(box["offer"])}


def api_reject(settings: Any, offer_id: str, approvals: Approvals | None = None) -> dict[str, Any]:
    ap = _need(settings, approvals)
    try:
        return {"offer": _public(ap.reject(str(offer_id), "app"))}
    except Refused as e:
        raise ValueError(str(e)) from None


def api_budget(settings: Any, amount: Any, confirm: Any = None, now: datetime | None = None) -> dict[str, Any]:
    """Lower: at once. Raise: type RAISE, then 10 minutes."""
    from . import killswitch
    from .live_offers import read_budget, set_budget
    if effective_mode(settings) is None:
        raise ValueError("Live approvals are switched off (LIVE_APPROVAL=false).")
    now = now or datetime.now(IST)
    try:
        amount = float(amount)
    except (TypeError, ValueError):
        raise ValueError("enter the budget as a number of rupees") from None
    def raising() -> None:
        """Run by set_budget inside the budget file's lock, only when the request IS a raise as the file stands at that moment."""
        killswitch.refuse(settings.state_dir, "raise the approvals budget")   # stopped means no new risk; lowering stays allowed
        if str(confirm or "").strip().upper() != "RAISE":
            raise ValueError("To raise the budget, type RAISE to confirm. It takes effect after 10 minutes.")
    r = set_budget(settings.state_dir, amount, now, settings.live_approval_budget, on_raise=raising)
    return {**r, "budget": read_budget(settings.state_dir, now, settings.live_approval_budget)}


def api_max_order(settings: Any, pct: Any, confirm: Any = None, now: datetime | None = None) -> dict[str, Any]:
    """Lower (or the same): at once, and a waiting raise is cancelled. Raise: type RAISE, then 10 minutes; never above 20% of the
    budget (checked here, and again when the wait ends); refused while trading is stopped."""
    from . import killswitch
    from .live_offers import HARD_MAX_ORDER_PCT, read_budget, set_max_order_pct
    if effective_mode(settings) is None:
        raise ValueError("Live approvals are switched off (LIVE_APPROVAL=false).")
    now = now or datetime.now(IST)
    try:
        pct = float(pct)
    except (TypeError, ValueError):
        raise ValueError("enter the per-order limit as a percent of the budget") from None
    if not (0 < pct <= HARD_MAX_ORDER_PCT):
        raise ValueError(f"the per-order limit must be above 0 and at most {HARD_MAX_ORDER_PCT:g}% of the budget")
    def raising() -> None:
        """Run by set_max_order_pct inside the budget file's lock, only when the request IS a raise as the file stands at that moment."""
        killswitch.refuse(settings.state_dir, "raise the per-order limit")   # stopped means no new risk; lowering stays allowed
        if str(confirm or "").strip().upper() != "RAISE":                      # the same word rule as the budget's
            raise ValueError("To raise the per-order limit, type RAISE to confirm. It takes effect after 10 minutes.")
    r = set_max_order_pct(settings.state_dir, pct, now, settings.live_approval_budget, on_raise=raising)
    return {**r, "budget": read_budget(settings.state_dir, now, settings.live_approval_budget)}


# ----------------------------------------------------------------------------------------------- the paper gate and the Enable switch
_SCORE_CACHE: dict[str, Any] = {}


def scorecard_for(settings: Any, now: datetime | None = None) -> dict[str, Any]:
    """The paper scorecard with the real account value and the stored fund closes. Cached for 5 minutes (it reads prices)."""
    import time as _t
    key = str(settings.state_dir)
    hit = _SCORE_CACHE.get(key)
    if hit and _t.time() - hit[0] < 300:
        return hit[1]
    from . import forward_telemetry
    from .broker import LocalPaperBroker
    from .costs import cost_model_for
    from .paper_gate import scorecard
    from .runner import free_prices
    path = Path(settings.state_dir) / DRY_FILE
    try:
        start = float(json.loads(path.read_text(encoding="utf-8")).get("starting_cash") or settings.live_approval_budget)
    except (OSError, ValueError):
        start = float(settings.live_approval_budget)

    def equity() -> float | None:
        if not path.exists():
            return None
        b = LocalPaperBroker(path, starting_cash=start, price_fn=free_prices(settings), currency="INR", whole_shares=True,
                             cost_model=cost_model_for("in"), shared=True)
        return float(b.account().equity)
    card = scorecard(settings.state_dir, now or datetime.now(IST), equity_fn=equity, start_cash=start,
                     gate=forward_telemetry.gate(settings.state_dir))
    _SCORE_CACHE[key] = (_t.time(), card)
    return card


def api_enable(settings: Any, enabled: Any, confirm: Any = None, scorecard: dict[str, Any] | None = None,
               now: datetime | None = None) -> dict[str, Any]:
    """Press Enable or Disable. Enabling is refused while trading is stopped (the kill switch) and needs: the scorecard green, GROWW_LIVE_ORDERS=true, AUTO_TRADE=false and the word ENABLE.
    Disabling is always allowed and needs nothing."""
    from . import killswitch
    if effective_mode(settings) is None:
        raise ValueError("Live approvals are switched off (LIVE_APPROVAL=false).")
    if not enabled:
        set_live_enabled(settings.state_dir, False, now)
        _SCORE_CACHE.clear()
        return {"live_enabled": False, "mode": effective_mode(settings)}
    killswitch.refuse(settings.state_dir, "enable real orders")   # stopped means no new risk; disabling (above) stays allowed
    if getattr(settings, "auto_trade", False):
        raise ValueError("AUTO_TRADE is on: approvals need AUTO_TRADE=false.")
    if not getattr(settings, "groww_live_orders", False):
        raise ValueError("GROWW_LIVE_ORDERS is off in .env: real orders are disabled, so there is nothing to enable.")
    card = scorecard if scorecard is not None else scorecard_for(settings, now)
    if not card["green"]:
        raise ValueError("The paper scorecard is not green yet: " + "; ".join(c["text"] for c in card["criteria"] if not c["ok"]))
    if str(confirm or "").strip().upper() != "ENABLE":
        raise ValueError("To enable real orders, type ENABLE to confirm.")
    set_live_enabled(settings.state_dir, True, now)
    return {"live_enabled": True, "mode": effective_mode(settings)}
