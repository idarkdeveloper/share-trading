"""What an offer costs, as one plain sentence for every place that shows an offer (Telegram, email, both dashboards, the phone).

Information only. It is worked out when an offer is shown, from the offer's own value and ``costs.py``; the code that makes, checks and
places an offer never reads it. An estimate: it leaves out tax and the gap between the offer price and the price paid."""
from __future__ import annotations

import logging
import math
from typing import Any

from .costs import IndianDeliveryCosts

log = logging.getLogger(__name__)

SMALL_ORDER_RISE_PCT = 0.75   # above this rise to cover the charges (an order under about ₹8,000) the sentence adds a note; it blocks nothing


def cost_text(offer: Any) -> str | None:
    """The cost sentence of an offer, or None when it cannot be worked out. Never raises: a cost line must not stop an offer."""
    try:
        side, value = str(offer["side"]).lower(), offer["est_value"]
        if side not in ("buy", "sell") or isinstance(value, bool) or not math.isfinite(value) or value <= 0:
            return None
        model = IndianDeliveryCosts()
        if side == "sell":
            return f"Charges about ₹{model.charges('sell', value):,.0f}."
        bought = model.charges("buy", value)
        charges = bought + model.charges("sell", value)
        sold = value
        for _ in range(8):   # what the shares must sell for so that nothing is lost: a higher price also carries slightly higher charges
            sold = value + bought + model.charges("sell", sold)
        rise = (sold / value - 1.0) * 100.0
        text = f"Charges about ₹{charges:,.0f} to buy and later sell. The price must rise {rise:.2f}% before you are ahead."
        return text + (" Small order: charges take a large share of it." if rise > SMALL_ORDER_RISE_PCT else "")
    except Exception as e:  # noqa: BLE001 - an offer goes out without the line
        log.warning("could not work out an offer's cost (%s)", type(e).__name__)
        return None
