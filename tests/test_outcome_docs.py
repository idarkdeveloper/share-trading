"""The runbook and the plan's wording list say what the code says (the sentences an owner reads and the commands an owner types)."""
import re
from pathlib import Path

from trading_agent import killswitch, live_offers
from trading_agent.live_offers import result_text

ROOT = Path(__file__).resolve().parent.parent
RUNBOOK = (ROOT / "docs" / "runbook.md").read_text(encoding="utf-8")
PLAN = (ROOT / "docs" / "superpowers" / "plans" / "2026-12-16-engine-place-outcome-unknown.md").read_text(encoding="utf-8")


def test_the_runbook_names_every_owner_command_flag_and_check():
    for word in ("If an order's outcome is not known", "offer-outcome 3F9A", "--not-placed", "--placed 47 419.50", "--without-lookup",
                 "--price-checked", "state/offer_outcome.log", "Before relying on this", "no such order", "NOT CONFIRMED",
                 "executing", "uses up one of the 30", "cannot record an order that is still open", "rolling the server back"):
        assert word in RUNBOOK, word
    assert "never overwritten" in RUNBOOK and "one Groww login" in RUNBOOK and "found at Groww" in RUNBOOK


def test_the_plans_wording_list_has_every_kill_switch_variant_and_the_new_sentences():
    for why in killswitch.UNKNOWN_HOW.values():
        assert why in PLAN, why
    assert live_offers.UNKNOWN_SENTENCE in PLAN
    for s in ("Groww returned an order that does not match this offer", "could not record it", "found at Groww AFTER it was marked not placed",
              "differs from what you recorded", "--without-lookup", "--price-checked", "offer-outcome {code} --placed QTY PRICE"):
        assert s in PLAN, s


def test_the_wording_in_the_plan_is_what_the_code_says():
    base = {"mode": "live", "side": "buy", "qty": 5, "symbol": "SAMPLEA", "code": "3F9A", "ref_price": 420.0, "status": "unknown",
            "reference": "AP-ABCDEF123456"}
    text = re.sub(r"<[^>]+>", "", result_text({**base, "gave_up_at": "x", "lookups": 30}))
    assert "offer-outcome 3F9A --not-placed; if it was placed: python -m trading_agent offer-outcome 3F9A --placed QTY PRICE" in text
