"""The stage 8b picture folder holds only what belongs there: the 32 pictures the check makes, the README that names each of them, nothing else.
Plain file checks: nothing here needs Node or Playwright."""
from pathlib import Path

FOLDER = Path(__file__).resolve().parent.parent / "docs" / "design" / "rebuild" / "stage8b"
# state -> the widths it is shown at; the same table as sc8bDefs() in tools/next_check.js (shotWidths)
PICTURES = {
    "complete": [1440, 1024, 768], "filling": [1440], "typing": [1440], "stale": [1440], "big-list": [1440], "big-list-loaded": [1440],
    "failed-refresh": [1440], "read-failed": [1440], "dead": [1440], "holdings": [1440], "holdings-empty": [1440], "deals": [1440], "deals-empty": [1440],
    "us": [1440], "filters": [1440, 768], "presets": [1440], "presets-followed": [1440], "sorted": [1440], "search": [1440],
    "drawer": [1440, 768], "drawer-us": [1440], "drawer-leaves": [1440], "export": [1440], "stopped": [1440], "stopped-drawer": [1440],
    "address": [1440], "sample": [1440], "hostile": [1440],
}
EXPECTED = sorted(f"screener-{name}-{w}.jpg" for name, widths in PICTURES.items() for w in widths)


def test_the_stage_8b_folder_holds_exactly_the_expected_jpegs_and_the_readme_and_stays_under_six_megabytes():
    """JPEG only (a full-page PNG of this page is megabytes); a stray PNG, a picture of another stage or any other file would otherwise ride into a commit unseen."""
    names = sorted(p.name for p in FOLDER.iterdir())
    assert [n for n in names if not (n.endswith(".jpg") or n == "README.md")] == []
    assert "README.md" in names, "the stage 8b README is part of the folder"
    assert [n for n in names if n.endswith(".jpg")] == EXPECTED
    assert sum(p.stat().st_size for p in FOLDER.glob("*.jpg")) < 6 * 1024 * 1024


def test_the_readme_names_every_picture_and_the_known_limits():
    text = (FOLDER / "README.md").read_text(encoding="utf-8")
    for name in PICTURES:
        row = next((line for line in text.splitlines() if line.startswith(f"| `{name}` |")), None)
        assert row is not None, f"the README does not describe the state {name}"
        assert all(str(w) in row for w in PICTURES[name]), f"the README row of {name} does not give its widths"
    assert "Known limits" in text
    for phrase in ("real prices", "stage 10", "no overall limit", "restart", "TradingView", "address", "cannot be cancelled", "runtime backstop", "awaits the owner"):
        assert phrase in text, f"the Known limits do not mention: {phrase}"


def test_the_readme_says_nothing_is_approved_and_names_no_model():
    text = (FOLDER / "README.md").read_text(encoding="utf-8")
    assert "approved" not in text.lower().replace("awaiting approval", "")
    assert not any(w in text for w in ("Claude", "Sonnet", "Opus", "Haiku", "Fable"))


def test_every_picture_is_a_real_jpeg_and_a_sensible_size():
    for p in FOLDER.glob("*.jpg"):
        assert p.read_bytes()[:3] == b"\xff\xd8\xff", f"{p.name} is not a JPEG"
        assert 10_000 < p.stat().st_size < 700_000, p.name
