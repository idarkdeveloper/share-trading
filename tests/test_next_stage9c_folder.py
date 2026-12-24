"""The stage 9c picture folder (the Run buttons of the Strategy lab) holds only what belongs there: the pictures the check makes and the README that names each of them.
Plain file checks: nothing here needs Node or Playwright."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FOLDER = ROOT / "docs" / "design" / "rebuild" / "stage9c"
ALL, TWO = [1440, 1024, 768, 390], [1440, 390]
PICTURES = {"closed": TWO, "open": ALL, "invalid": TWO, "confirm": ALL, "running": TWO, "refused": TWO, "unknown": TWO, "finished": TWO, "failed": TWO, "accounts": ALL, "backtest_lines": TWO}
EXPECTED = sorted(f"run-{name.replace('_', '-')}-{w}.jpg" for name, widths in PICTURES.items() for w in widths)
NO_PICTURE = {"first", "cancelled", "others", "halted"}


def _block() -> str:
    text = (ROOT / "tools" / "next_check.js").read_text(encoding="utf-8")
    return text[text.index("// ===================== Stage 9c"):text.index("async function main() {")]


def test_the_names_here_are_the_ones_the_check_uses():
    table = re.search(r"const H9C_SHOTS = \{(.*?)\};", _block(), re.S).group(1)
    assert {m[0]: [int(x) for x in m[1].split(",")] for m in re.findall(r"(\w+): \[([\d, ]+)\]", table)} == PICTURES
    defs = _block()[_block().index("const S9C_DEFS = {"):_block().index("async function s9cEnds(")]
    assert set(re.findall(r"^  (\w+): \{", defs, re.M)) == set(PICTURES) | NO_PICTURE
    assert "const S9C_ALL = [1440, 1024, 768, 390];" in _block() and "for (const w of S9C_ALL)" in _block()


def test_the_check_lets_nothing_out_and_compares_every_send():
    block = _block()
    assert block.count("route.continue()") == 1 and "route.fallback" not in block
    for line in ("blocked request to another host", "this state sends nothing there", "what the whole state sent, address and body", "no fixture for GET"):
        assert line in block, line
    kinds = re.search(r"const S9C_KIND = \{(.*?)\};", block).group(1)
    assert sorted(re.findall(r"'(/api/[a-z-]+)'", kinds)) == ["/api/backtest", "/api/factor-backtest", "/api/screen", "/api/signal-lab"]


def test_the_folder_holds_exactly_the_expected_jpegs_and_the_readme():
    names = sorted(p.name for p in FOLDER.iterdir())
    assert names == sorted([*EXPECTED, "README.md"])
    assert sum(p.stat().st_size for p in FOLDER.glob("*.jpg")) < 6 * 1024 * 1024
    for p in FOLDER.glob("*.jpg"):
        assert p.read_bytes()[:3] == b"\xff\xd8\xff" and 8_000 < p.stat().st_size < 700_000, p.name


def test_the_readme_names_every_picture_and_the_known_limits():
    text = (FOLDER / "README.md").read_text(encoding="utf-8")
    for name, widths in PICTURES.items():
        row = next(line for line in text.splitlines() if line.startswith(f"| `{name.replace('_', '-')}` |"))
        assert row.rstrip("| ").split("|")[-1].strip() == ", ".join(str(w) for w in widths), name
    assert f"`run-<state>-<width>.jpg`: {len(EXPECTED)} files" in text
    assert "## Known limits" in text and "Nothing here is approved by the owner yet." in text
    for state in NO_PICTURE:
        assert f"`{state}`" in text, state
    assert "\u2014" not in text and not any(w in text for w in ("Claude", "Sonnet", "Opus", "Haiku"))
