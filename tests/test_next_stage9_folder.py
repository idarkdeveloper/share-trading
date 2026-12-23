"""The stage 9 picture folder holds only what belongs there: the pictures the check makes, the README that names each of them, nothing else.
Plain file checks: nothing here needs Node or Playwright."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FOLDER = ROOT / "docs" / "design" / "rebuild" / "stage9"
# state -> the widths it is shown at; the same table as H9_SHOTS in tools/next_check.js (the first test below keeps the two together)
PICTURES = {
    "healthy": [1440, 1024, 390], "halted": [1440, 768, 390], "day_brake": [1440], "damaged_money": [1440], "unknown": [1440], "unreadable": [1440], "canary_failed": [1440], "flag_left": [1440], "canary_skipped": [1440],
    "logins_stopped": [1440], "nothing_recorded": [1440, 390], "failed_reads": [1440, 390], "hostile": [1440], "failing": [1440], "closed_dead": [1440], "closed_seen": [1440], "unknown_status": [1440],
    "fold_open": [1440, 390],   # (fold_open is the flow's picture: the OK group opened from the keyboard)
}
EXPECTED = sorted(f"health-{name}-{w}.jpg" for name, widths in PICTURES.items() for w in widths)


def test_the_table_here_is_the_one_the_check_uses():
    text = (ROOT / "tools" / "next_check.js").read_text(encoding="utf-8")
    block = re.search(r"const H9_SHOTS = \{(.*?)\};", text, re.S).group(1)
    got = {m.group(1): [int(x) for x in m.group(2).split(",")] for m in re.finditer(r"(\w+): \[([\d, ]+)\]", block)}
    flows = re.search(r"const H9_FLOW_SHOTS = \[(.*?)\];", text, re.S).group(1)
    for m in re.finditer(r"\['(\w+)', (\d+)\]", flows):
        got.setdefault(m.group(1), []).append(int(m.group(2)))
    assert got == PICTURES


def test_the_stage_9_folder_holds_exactly_the_expected_jpegs_and_the_readme_and_stays_under_six_megabytes():
    """JPEG only; a stray PNG, a picture of another stage or any other file would otherwise ride into a commit unseen."""
    names = sorted(p.name for p in FOLDER.iterdir())
    assert [n for n in names if not (n.endswith(".jpg") or n == "README.md")] == []
    assert "README.md" in names, "the stage 9 README is part of the folder"
    assert [n for n in names if n.endswith(".jpg")] == EXPECTED
    assert sum(p.stat().st_size for p in FOLDER.glob("*.jpg")) < 6 * 1024 * 1024
    assert len([n for n in names if n.endswith("-390.jpg")]) >= 4, "at least four phone pictures"


def test_the_readme_names_every_picture_and_the_known_limits():
    text = (FOLDER / "README.md").read_text(encoding="utf-8")
    for name in PICTURES:
        row = next((line for line in text.splitlines() if line.startswith(f"| `{name}` |")), None)
        assert row is not None, f"the README does not describe the picture {name}"
        assert all(str(w) in row for w in PICTURES[name]), f"the README row of {name} does not give its widths"
    assert "Known limits" in text
    for phrase in ("real NSE", "Yahoo", "Groww", "Part C", "Run the pre-market check", "does not count", "cancels a waiting raise", "every 5 minutes", "saved NSE holiday list",
                   "in-memory", "text scans cannot be complete", "request log", "function coverage", "stage 10", "phone", "4 GETs", "awaits the owner"):
        assert phrase in text, f"the README does not mention: {phrase}"


def test_the_readme_says_nothing_is_approved_and_names_no_model():
    text = (FOLDER / "README.md").read_text(encoding="utf-8")
    assert "approved" not in text.lower().replace("awaiting approval", "")
    assert not any(w in text for w in ("Claude", "Sonnet", "Opus", "Haiku", "Fable"))


def test_every_picture_is_a_real_jpeg_and_a_sensible_size():
    for p in FOLDER.glob("*.jpg"):
        assert p.read_bytes()[:3] == b"\xff\xd8\xff", f"{p.name} is not a JPEG"
        assert 10_000 < p.stat().st_size < 700_000, p.name
