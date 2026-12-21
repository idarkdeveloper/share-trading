"""The stage 7 picture folder holds only what belongs there."""
from pathlib import Path


def test_the_stage_7_folder_holds_only_jpegs_and_the_readme_and_stays_under_six_megabytes():
    """The pictures are JPEG only (a full-page PNG of this page is megabytes); a stray PNG or any other file would otherwise ride into a commit unseen."""
    folder = Path(__file__).resolve().parent.parent / "docs" / "design" / "rebuild" / "stage7"
    names = sorted(p.name for p in folder.iterdir())
    assert [n for n in names if not (n.endswith(".jpg") or n == "README.md")] == []
    assert "README.md" in names, "the stage 7 README is part of the folder"
    assert sum(p.stat().st_size for p in folder.glob("*.jpg")) < 6 * 1024 * 1024
