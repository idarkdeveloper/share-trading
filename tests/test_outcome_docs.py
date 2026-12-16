"""The runbook and the plan's wording list say what the code says: the sentences an owner reads are built from the code's own
constants here, so changing a sentence in the code fails this test until the documents follow."""
import re
from pathlib import Path

from trading_agent import day_brake, killswitch, live_offers
from trading_agent.live_offers import BudgetUnreadable, OffersUnreadable, result_text

ROOT = Path(__file__).resolve().parent.parent
RUNBOOK = re.sub(r"\s+", " ", (ROOT / "docs" / "runbook.md").read_text(encoding="utf-8"))   # line breaks do not matter
PLAN = re.sub(r"\s+", " ", (ROOT / "docs" / "superpowers" / "plans" / "2026-12-16-engine-place-outcome-unknown.md").read_text(encoding="utf-8"))


def _sentences():
    """Every owner-visible sentence this change introduced, taken from the code, with the part that does not depend on a path or a number."""
    return [str(OffersUnreadable(Path("/p"))).replace(": /p", ":"), str(BudgetUnreadable(Path("/p"))).replace(": /p", ":"),
            day_brake.damaged(Path("/nonexistent")) or "day brake: its file could not be read, so the brake counts as ON: no new buys until it is repaired:",
            live_offers.UNKNOWN_SENTENCE, *killswitch.UNKNOWN_HOW.values()]


def test_the_runbook_names_every_owner_command_flag_and_check():
    for word in ("If an order's outcome is not known", "offer-outcome 3F9A", "--not-placed", "--placed 47 419.50", "--without-lookup",
                 "--price-checked", "--list", "state/offer_outcome.log", "Before relying on this", "no such order", "NOT CONFIRMED",
                 "executing", "uses up one of the 30", "cannot record an order that is still open", "rolling the server back",
                 "live_offers.json.bak", "schema", "buys_off", "day_brake.json.damaged", "--stuck", "old enough for --stuck", "more than 15 minutes", "The engine already holds a larger fill of N", "Nothing was checked at Groww for this order", "it is still open at Groww, so a final fill cannot be recorded", "stock, side, quantity and time", "placed and not fully filled", "reconcil"):
        assert word in RUNBOOK, word
    assert "never overwritten" in RUNBOOK and "one Groww login" in RUNBOOK and "found at Groww" in RUNBOOK


def test_the_runbook_quotes_the_sentences_the_code_says():
    for sentence in (str(OffersUnreadable(Path("/p"))).replace(": /p", ""), str(BudgetUnreadable(Path("/p"))).replace(": /p", ""),
                     live_offers.UNKNOWN_SENTENCE):
        assert sentence in RUNBOOK, sentence


def test_the_plans_wording_list_has_every_sentence_the_code_says():
    for s in _sentences():
        assert s in PLAN, s
    for s in ("--stuck is only for one that has been being placed for more than 15 minutes", "has no usable claim time", "not being placed. Nothing was changed",
              "old enough for --stuck", "Trading is still stopped, but the look-ups of orders of uncertain outcome were not done by this run",
              "The engine already holds a larger fill of {N} for this order; nothing was changed.",
              "Nothing was checked at Groww for this order: you said you checked the Groww app yourself (--without-lookup).",
              "Cancelled before the release:", "it is still open at Groww, so a final fill cannot be recorded", "buys_off", "were not looked up", "The look-ups failed, so orders of unknown outcome were not confirmed",
              "Groww returned an order that does not match this offer", "could not record it", "found at Groww AFTER it was marked not placed",
              "differs from what you recorded", "--without-lookup", "--price-checked", "offer-outcome {code} --placed QTY PRICE",
              "Groww shows this order as {STATUS}, with nothing filled", "is already open (#{code})", "being placed right now",
              "placed and not fully filled yet", "Nothing was overwritten"):
        assert s in PLAN, s


def test_the_wording_in_the_plan_is_what_the_code_says():
    base = {"mode": "live", "side": "buy", "qty": 5, "symbol": "SAMPLEA", "code": "3F9A", "ref_price": 420.0, "status": "unknown",
            "reference": "AP-ABCDEF123456"}
    text = re.sub(r"<[^>]+>", "", result_text({**base, "gave_up_at": "x", "lookups": 30}))
    assert "offer-outcome 3F9A --not-placed; if it was placed: python -m trading_agent offer-outcome 3F9A --placed QTY PRICE" in text
