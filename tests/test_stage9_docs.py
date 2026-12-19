"""Stage 9, Part A: the runbook and the guide say what the engine says. The words, the eight safeguards, the statuses and the sentences
quoted in the documents are read from the code, so a change there that the documents miss fails here. Text only; nothing is run."""
import re
from pathlib import Path

from trading_agent import config, health, killswitch, live_offers, ui

ROOT = Path(__file__).resolve().parent.parent


def _text(name: str) -> str:
    return re.sub(r"\s+", " ", (ROOT / "docs" / name).read_text(encoding="utf-8"))


RUNBOOK, GUIDE = _text("runbook.md"), _text("guide.md")


def _section(text: str, start: str, end: str) -> str:
    return text[text.index(start):text.index(end, text.index(start))]


def test_the_runbook_section_names_every_safeguard_and_the_market():
    sec = _section(RUNBOOK, "## 16c.", "## 17.")
    for key in config.SAFEGUARDS:
        assert f"`{key}`" in sec, key
    assert "`MARKET`" in sec and f"`{ui.OFF_WORD}`" in sec


def test_the_two_safeguards_that_are_risky_when_on_are_said_to_be():
    sec = _section(RUNBOOK, "## 16c.", "## 17.")
    risky = [k for k, sg in config.SAFEGUARDS.items() if sg.safe is False]
    assert risky == ["GROWW_SELL_T1", "GROWW_DDPI_CONFIRMED"]
    for k in risky:
        row = re.search(r"\| [^|]*\(`" + k + r"`\) \| ([^|]*) \|", sec)
        assert row and "switched **on**" in row.group(1), k
    for k, sg in config.SAFEGUARDS.items():
        if sg.safe:
            row = re.search(r"\| [^|]*\(`" + k + r"`\) \| ([^|]*) \|", sec)
            assert row and "switched **off**" in row.group(1), k


def test_the_documents_quote_the_engines_own_words():
    sec = _section(RUNBOOK, "## 16c.", "## 17.")
    assert "Type OFF to confirm, or leave them on." in sec          # the NeedsWord sentence (ui.py) ends this way
    assert "refusing to" in sec and killswitch.RELEASE_HINT in sec     # the Halted sentence
    assert f"{int(live_offers.RAISE_DELAY_S // 60)} minutes" in sec and "`RAISE`" in sec
    for word in health.STATUS_ORDER:
        shown = health.STATUS_TEXT[word]
        assert (f"| {word} |" in sec) or (f"**{word}**" in sec) or (shown in sec), word
    assert all(w in sec for w in ("failing", "unreadable", "unknown", "late"))
    assert "needs you" in sec and "failing + unreadable + unknown + late" in sec


def test_the_needs_you_statuses_are_the_four_the_documents_name():
    assert health.NEEDS_YOU == ("failing", "unreadable", "unknown", "late")


def test_the_documents_say_the_three_decided_behaviours_and_the_one_decision_still_open():
    """Round 2 (D8, D9, D10 decided on 2026-12-19): this test used to pin the two open decisions ("is deciding", a raise already waiting is
    not cancelled, a damaged failure file does not block buys). Now: Stop cancels a waiting raise, a damaged failure file blocks buys, an
    unreadable login log stops requests; only the skipped-steps question is still open."""
    assert "A raise that is already waiting when Stop is pressed is cancelled" in RUNBOOK
    assert "waiting is cancelled" in GUIDE and "does** block buys" in GUIDE and "stops every token request" in GUIDE
    assert "**does** block buys" in RUNBOOK and "no token request is sent" in RUNBOOK
    for text in (RUNBOOK, GUIDE):
        assert "does not block buys" not in text and "does **not** block buys" not in text
        assert "still takes effect when its 10 minutes end" not in text
    assert "is deciding about that one" in RUNBOOK or "The owner is deciding about that one" in RUNBOOK
    assert "owner is deciding" not in GUIDE


def test_the_one_time_windows_step_is_in_both_documents():
    assert 'setx TRADING_SERVER_IP "<server-ip>"' in RUNBOOK and 'setx TRADING_SERVER_IP "<server-ip>"' in GUIDE


def test_the_runbook_points_at_the_tiny_real_order_checklist_that_exists():
    assert "Before relying on this: place one tiny real order and record Groww's real answers" in RUNBOOK
    assert RUNBOOK.count("Before relying on this: place one tiny real order") >= 2
