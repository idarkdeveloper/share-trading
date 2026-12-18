"""The stage 8 picture folder holds only what belongs there: the 27 pictures the check makes, the README that names each of them, nothing else."""
from pathlib import Path

FOLDER = Path(__file__).resolve().parent.parent / "docs" / "design" / "rebuild" / "stage8"
# state -> the widths it is shown at; the same table as r8Defs() in tools/next_check.js (shotWidths)
PICTURES = {
    "home-empty": [1440], "home-list": [1440], "home-new-filled": [1440], "home-start-refused": [1440], "home-start-unknown": [1440],
    "open-fresh": [1440], "open-stepped": [1440, 1024, 768], "open-step-running": [1440], "open-409": [1440], "open-held": [1440], "open-stopped": [1440],
    "desk-suspended": [1440], "order-confirm": [1440], "sellall-confirm": [1440], "autosell-confirm": [1440], "deals-filtered": [1440],
    "tools-open": [1440], "tools-refused": [1440],
    "ask-confirm": [1440], "ask-awaiting": [1440], "ask-answer": [1440], "ask-unknown": [1440],
    "ended": [1440, 1024, 768],
}
EXPECTED = sorted(f"replay-{name}-{w}.jpg" for name, widths in PICTURES.items() for w in widths)


def test_the_stage_8_folder_holds_exactly_the_expected_jpegs_and_the_readme_and_stays_under_six_megabytes():
    """JPEG only (a full-page PNG of this page is megabytes); a stray PNG, a picture of another stage or any other file would otherwise ride into a commit unseen."""
    names = sorted(p.name for p in FOLDER.iterdir())
    assert [n for n in names if not (n.endswith(".jpg") or n == "README.md")] == []
    assert "README.md" in names, "the stage 8 README is part of the folder"
    assert [n for n in names if n.endswith(".jpg")] == EXPECTED
    assert sum(p.stat().st_size for p in FOLDER.glob("*.jpg")) < 6 * 1024 * 1024


def test_the_readme_names_every_picture_and_the_known_limits():
    text = (FOLDER / "README.md").read_text(encoding="utf-8")
    for name in PICTURES:
        row = next((line for line in text.splitlines() if line.startswith(f"| `{name}` |")), None)
        assert row is not None, f"the README does not describe the state {name}"
        assert all(str(w) in row for w in PICTURES[name]), f"the README row of {name} does not give its widths"
    assert "Known limits" in text
    for phrase in ("real prices", "no spending cap", "stage 10", "stage 8b", "restart"):
        assert phrase in text, f"the Known limits do not mention: {phrase}"


def test_every_picture_is_a_real_jpeg_and_a_sensible_size():
    for p in FOLDER.glob("*.jpg"):
        head = p.read_bytes()[:3]
        assert head == b"\xff\xd8\xff", f"{p.name} is not a JPEG"
        assert 10_000 < p.stat().st_size < 700_000, p.name
