"""The stage 9s picture folder (the Settings page) holds only what belongs there: the pictures the check makes, the README that names each of them, nothing else.
Plain file checks: nothing here needs Node or Playwright."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FOLDER = ROOT / "docs" / "design" / "rebuild" / "stage9s"
# name -> the widths it is shown at; the same tables as H9S_SHOTS and H9S_DIALOG_SHOTS in tools/next_check.js (the first test below keeps them together)
PICTURES = {
    "plain": [1440, 1024, 768, 412, 390], "halted": [1440, 1024, 768, 412, 390], "real_off": [1440], "armed": [1440], "mixed": [1440], "appr_off": [1440], "appr_dry_green": [1440], "appr_live": [1440],
    "pending_raise": [1440], "damaged_budget": [1440], "bad_email": [1440], "hostile": [1440],
    "real-confirm": [1440], "enable-confirm": [1440], "raise-confirm": [1440], "off-confirm": [1440],   # (the four typed-word confirmations, one picture each)
}
EXPECTED = sorted(f"settings-{name.replace('_', '-')}-{w}.jpg" for name, widths in PICTURES.items() for w in widths)


def test_the_table_here_is_the_one_the_check_uses():
    text = (ROOT / "tools" / "next_check.js").read_text(encoding="utf-8")
    got = {}
    for table in ("H9S_SHOTS", "H9S_DIALOG_SHOTS"):
        block = re.search(r"const " + table + r" = \{(.*?)\};", text, re.S).group(1)
        for m in re.finditer(r"'?([\w-]+)'?: \[([\d, ]+)\]", block):
            got[m.group(1)] = [int(x) for x in m.group(2).split(",")]
    assert got == PICTURES


def test_the_stage_9s_folder_holds_exactly_the_expected_jpegs_and_the_readme_and_stays_under_six_megabytes():
    """JPEG only; a stray PNG, a picture of another stage or any other file would otherwise ride into a commit unseen."""
    names = sorted(p.name for p in FOLDER.iterdir())
    assert [n for n in names if not (n.endswith(".jpg") or n == "README.md")] == []
    assert "README.md" in names, "the stage 9s README is part of the folder"
    assert [n for n in names if n.endswith(".jpg")] == EXPECTED
    assert sum(p.stat().st_size for p in FOLDER.glob("*.jpg")) < 6 * 1024 * 1024
    assert len([n for n in names if n.endswith("-390.jpg")]) >= 2, "at least two phone pictures"


def test_the_readme_names_every_picture_and_the_known_limits():
    text = (FOLDER / "README.md").read_text(encoding="utf-8")
    for name in PICTURES:
        key = name.replace("_", "-")
        row = next((line for line in text.splitlines() if line.startswith(f"| `{key}` |")), None)
        assert row is not None, f"the README does not describe the picture {name}"
        assert all(str(w) in row for w in PICTURES[name]), f"the README row of {name} does not give its widths"
    assert "Known limits" in text
    for phrase in ("hand edit of `.env`", "only at its next start", "still takes effect at its time", "for the tab only", "stage 10", "Groww connection test is command-line only",
                   "stage 9b", "cannot show a real Groww", "two browser tabs", "mode badge does not refresh", "nothing checked", "invisible character", "CSS zoom", "until reload",
                   "never exercised against the real engine", "no real screen reader",
                       "Telegram commands can place a real order you review", "judges a stored pre-market result by its steps"):
        assert phrase in text, f"the README does not mention: {phrase}"
    # these limits are gone (2026-12-20): the engine no longer repeats a typed secret or carries the webhook address, and the chat's own words are true
    for gone in ("webhook address in clear", "repeats a typed secret", "still say the chat is for the practice account only", "until **stage 10** removes the old page; the new page never draws"):
        assert gone not in text, f"the README still says: {gone}"


def test_the_readme_says_nothing_is_approved_and_names_no_model():
    text = (FOLDER / "README.md").read_text(encoding="utf-8")
    assert "approved" not in text.lower().replace("awaiting approval", "")
    assert not any(w in text for w in ("Claude", "Sonnet", "Opus", "Haiku", "Fable"))


def test_every_picture_is_a_real_jpeg_and_a_sensible_size():
    for p in FOLDER.glob("*.jpg"):
        assert p.read_bytes()[:3] == b"\xff\xd8\xff", f"{p.name} is not a JPEG"
        assert 10_000 < p.stat().st_size < 700_000, p.name
