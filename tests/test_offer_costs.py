"""The cost sentence of an offer: right to the rupee, on every place that shows an offer, and never able to stop one."""
import pytest

from trading_agent import live_approval, live_offers, offer_costs
from trading_agent.offer_costs import cost_text

OFFER = {"id": "0123456789ab", "code": "0123", "side": "buy", "symbol": "ALPHA", "qty": 50, "ref_price": 200.0, "est_value": 10_000.0,
         "mode": "dry", "expires_at": "2026-12-28T11:00:00+05:30", "status": "pending", "headline": "A made-up reason"}
LINE = "Charges about ₹69 to buy and later sell. The price must rise 0.70% before you are ahead."


def test_worked_by_hand():
    # buy ₹10,000: brokerage 10, STT 10, exchange 0.297, SEBI 0.01, stamp 1.5, GST 18% of 10.307 = 1.855; in all 23.66
    # sell ₹10,000: the same without the stamp, a DP charge of 20, GST 18% of 30.307 = 5.455; in all 45.76
    assert round(23.66 + 45.76) == 69
    # to break even the shares must sell for 10,000 + 23.66 + the charges of that sale: 10,069.57 less 45.90 is 10,023.67
    assert cost_text(OFFER) == LINE
    # ₹1,00,000: brokerage 20 (the cap), STT 100, exchange 2.97, SEBI 0.1, stamp 15 on the buy, DP 20 on the sell, GST 4.15 and 7.75
    assert cost_text({**OFFER, "est_value": 100_000.0}) == ("Charges about ₹293 to buy and later sell. The price must rise 0.29% "
                                                             "before you are ahead.")
    assert cost_text({**OFFER, "side": "sell"}) == "Charges about ₹46."


def test_the_small_order_note():
    note = "Small order: charges take a large share of it."
    assert note in cost_text({**OFFER, "est_value": 5_000.0}) and note not in cost_text({**OFFER, "est_value": 8_200.0})
    assert note not in cost_text({**OFFER, "side": "sell", "est_value": 1_000.0})


@pytest.mark.parametrize("bad", [None, {}, {"side": "buy"}, {"side": "buy", "est_value": None}, {"side": "buy", "est_value": "9"},
                                 {"side": "buy", "est_value": 0}, {"side": "buy", "est_value": float("nan")}, {"side": "hold", "est_value": 5}])
def test_no_line_and_no_error_when_it_cannot_be_worked_out(bad):
    assert cost_text(bad) is None


def test_the_message_has_the_line_and_goes_out_without_it_when_the_cost_fails(monkeypatch):
    full = live_offers.offer_text(OFFER)
    assert full.split("\n")[2] == LINE

    class Broken:
        def charges(self, side, value):
            raise RuntimeError("no")
    monkeypatch.setattr(offer_costs, "IndianDeliveryCosts", Broken)
    assert live_offers.offer_text(OFFER).split("\n") == [x for x in full.split("\n") if x != LINE]
    assert live_approval._public(OFFER)["cost"] is None


def test_the_pages_and_the_phone_get_the_sentence():
    from trading_agent.app_views import _public_offer
    from trading_agent.telegram_bot import CommandBot
    pub = live_approval._public(OFFER)
    assert pub["cost"] == LINE and _public_offer(pub)["cost"] == LINE
    assert "cost" not in OFFER   # worked out when shown, never kept in the offer
    r = {"offer": OFFER, "price": 200.0, "ok": True, "checks": []}
    assert LINE in CommandBot._review_text(r)
