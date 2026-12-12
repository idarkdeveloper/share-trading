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


def build_deps(settings: Any, mode: str) -> Deps:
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
    notifier = cached_notifier(settings)

    def groww() -> Any:   # a real client, built when first needed (it asks for the cached token, never for a new one needlessly)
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
        return float(groww().latest_price(symbol) if mode == "live" else free(symbol))

    def cash() -> float:
        return float(groww().available_cash() if mode == "live" else dry().account().cash)

    def sellable(symbol: str) -> float:
        return float(groww().sellable_qty(symbol)) if mode == "live" else 10 ** 9

    def buy_block(symbol: str) -> str | None:
        n = now()
        return (bands_for(settings).refuse_buy(symbol) or filters_for(settings).refuse_buy(symbol)
                or integration_block(settings) or day_brake.reason(settings.state_dir, n))

    def place(offer: dict[str, Any], qty: int, ref: str) -> dict[str, Any]:
        if mode == "live":
            return groww().submit_order(offer["symbol"], offer["side"], qty=qty, reference_id=ref)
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
        return groww().confirm_order(order_id, tries=1)

    return Deps(now=now, price=price, cash=cash, sellable=sellable, buy_block=buy_block,
                halted=lambda: killswitch.reason(settings.state_dir, "place an approved order"),
                market_open=lambda n: safety.market_open(n, calendar), place=place, record=record, send=send,
                status=status if mode == "live" else None)


def approvals_for(settings: Any, *, mode: str | None = None) -> Approvals | None:
    mode = mode or effective_mode(settings)
    if mode is None:
        return None
    return Approvals(settings.state_dir, build_deps(settings, mode), mode=mode, ttl_min=settings.live_approval_ttl_min,
                     default_budget=settings.live_approval_budget, ddpi_confirmed=settings.groww_ddpi_confirmed,
                     live_orders=settings.groww_live_orders, auto_trade=settings.auto_trade)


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
            log.info("no offer for %s %s: %s", rec.get("action"), rec.get("ticker"), r)
            return None
        subject, plain, html, buttons = offer_message(settings, offer, approvals.summary()["approved_today"])
        notifier.send(subject, plain, html=f"<div style='font-family:sans-serif'>{html.replace(chr(10), '<br>')}</div>",
                      telegram_html=html, telegram_plain=plain, telegram_button=buttons)
        return offer
    except Exception:  # noqa: BLE001 - an offer is an extra; the recommendation itself has already gone out
        log.exception("could not make or send an offer")
        return None
