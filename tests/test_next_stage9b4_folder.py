"""The stage 9b, part 4 picture folder (the rest of the stock page, US, UK and Japan stocks, the fan, the two files) holds only what belongs there: the pictures the check
makes, the README that names each of them, nothing else. Plain file checks: nothing here needs Node or Playwright."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FOLDER = ROOT / "docs" / "design" / "rebuild" / "stage9b-4"
ALL = [1440, 1024, 768, 390]
TABLES = ("H9B4_DRAWER_SHOTS", "H9B4_VIEW_SHOTS", "H9B4_PART_SHOTS")
# every picture is shown at the four widths; the same names as the three tables of tools/next_check.js (the first test below keeps them together)
PICTURES = ["stock", "fund", "us", "uk", "jp", "bse", "part_failed", "holding", "pick_search", "search_step", "day", "candles", "pick_lookup", "foreign_card", "fan", "no_fan", "export_screen", "export_deals"]
OWNER = {"search_step": "pick_search", "foreign_card": "pick_lookup", "export_screen": "exports", "export_deals": "exports"}
EXPECTED = sorted(f"part4-{name.replace('_', '-')}-{w}.jpg" for name in PICTURES for w in ALL)
NO_PICTURE = ["late", "not_held", "practice", "similar"]
README_HEADINGS = ("## What each picture shows", "## What the check asserts (`--stage9b4`)", "## Not shown and not checked", "## Known limits and oddities")


def _tool() -> str:
    return (ROOT / "tools" / "next_check.js").read_text(encoding="utf-8")


def _block() -> str:
    text = _tool()
    return text[text.index("// ===================== Stage 9b, part 4"):text.index("// ===================== Stage 9c")]


def _defs() -> str:
    block = _block()
    return block[block.index("const S9B4_DEFS = {"):block.index("async function s9b4Checks(")]


def _readme() -> str:
    return (FOLDER / "README.md").read_text(encoding="utf-8")


def test_the_names_here_are_the_ones_the_check_uses_each_at_the_four_widths():
    got = {}
    for table in TABLES:
        block = re.search(r"const " + table + r" = \{(.*?)\};", _tool(), re.S).group(1)
        for m in re.finditer(r"(\w+): \[([\d, ]+)\]", block):
            assert m.group(1) not in got, m.group(1)
            got[m.group(1)] = [int(x) for x in m.group(2).split(",")]
    assert got == {name: ALL for name in PICTURES}
    assert len(EXPECTED) == 72


def test_every_pictured_state_is_a_state_of_the_check_and_every_state_runs_at_the_four_widths():
    block, defs = _block(), _defs()
    states = re.findall(r"^  (\w+): (?:\{|s9b4ForeignDef\()", defs, re.M)
    assert len(states) == 19 and len(set(states)) == 19, states
    owner = dict(re.findall(r"(\w+): '(\w+)'", re.search(r"const S9B4_OWNER = \{(.*?)\};", block).group(1)))
    assert owner == OWNER
    assert sorted(set(states) - {owner.get(n, n) for n in PICTURES}) == NO_PICTURE, "the states that are checked without a picture"
    assert "const S9B4_ALL = [1440, 1024, 768, 390];" in block and "for (const w of S9B4_ALL)" in block
    assert "'the pictures the flow reached'" in block   # a state that did not reach one of its pictures fails


def test_the_check_answers_only_reads_and_keeps_the_rules_for_a_foreign_stock():
    """Plain text checks of the tool: nothing but a GET is answered, what may never be read for a foreign stock is written down, every state names its reads, and the rupee
    rule reads the text, the labels and what the chart paints."""
    block, defs = _block(), _defs()
    for line in ("blocked request to another host", "this part sends nothing", "a practice read this state may not make", "no fixture for GET", "a read a foreign stock must never cause",
                 "a rupee sign in the ${what} of a foreign stock", "a control of a foreign stock leads to an order or a size", "in the whole state", "a request that is not a GET"):
        assert line in block, line
    never = re.search(r"const S9B4_INDIAN_ONLY = \[(.*?)\];", block).group(1)
    assert re.findall(r"'([^']+)'", never) == ["/api/size", "/api/announcements", "/api/insider", "/api/big-money", "/api/my-portfolio"]
    assert block.count("route.continue()") == 1, "only the shell's own files are let through to the sample server"
    assert "route.fallback" not in block and "new Date()" not in block and "Date.now()" not in block
    states = len(re.findall(r"^  (\w+): (?:\{|s9b4ForeignDef\()", defs, re.M))
    assert defs.count("reads: [") + defs.count("reads: s9b4Opens(") == states - 3, "the US, UK and Japan states take theirs from s9b4ForeignDef"
    assert "waitForEvent('download'" in block and "fs.readFileSync(await d.path())" in block, "both files are saved by the browser and read back"


def test_the_holding_is_read_only_after_a_press_and_once_for_each():
    defs = _defs()
    holding = defs[defs.index("  holding: {"):defs.index("  not_held: {")]
    assert "times before any press" in holding and "reads() !== 1" in holding and "reads() !== 2" in holding
    outside = defs.replace(holding, "")
    assert outside.count("'/api/my-portfolio'") == 1, "one other state reads the holding: a stock that is not held"


def test_the_stage_9b_part_4_folder_holds_exactly_the_expected_jpegs_and_the_readme_and_stays_under_six_megabytes():
    """JPEG only; a stray PNG, a picture of another stage or any other file would otherwise ride into a commit unseen."""
    names = sorted(p.name for p in FOLDER.iterdir())
    assert [n for n in names if not (n.endswith(".jpg") or n == "README.md")] == []
    assert "README.md" in names, "the stage 9b part 4 README is part of the folder"
    assert [n for n in names if n.endswith(".jpg")] == EXPECTED
    assert sum(p.stat().st_size for p in FOLDER.glob("*.jpg")) < 6 * 1024 * 1024


def test_the_readme_names_every_picture_and_the_known_limits():
    text = _readme()
    for name in PICTURES:
        key = name.replace("_", "-")
        row = next((line for line in text.splitlines() if line.startswith(f"| `{key}` |")), None)
        assert row is not None, f"the README does not describe the picture {name}"
        assert row.rstrip("| ").split("|")[-1].strip() == ", ".join(str(w) for w in ALL), f"the README row of {name} does not give its widths"
    count = re.search(r"`part4-<state>-<width>\.jpg`: (\d+) files", text)
    assert count and int(count.group(1)) == len(EXPECTED)
    for heading in README_HEADINGS:
        assert heading in text, heading
    for state in NO_PICTURE:
        assert f"`{state}`" in text, f"the README does not say what {state} checks"
    for phrase in ("s9b4ForeignLookup", "A real Groww account", "Other browsers", "A screen reader", "Chromium only", "Investor activity", "time not known"):
        assert phrase in text, f"the README does not mention: {phrase}"


def test_the_readme_says_nothing_is_approved_and_names_no_model_and_has_no_long_dash():
    text = _readme()
    assert "Nothing here is approved by the owner yet." in text
    assert "approved" not in text.lower().replace("nothing here is approved by the owner yet.", "")
    assert not any(w in text for w in ("Claude", "Sonnet", "Opus", "Haiku", "Fable"))
    assert "\u2014" not in text


def test_every_picture_is_a_real_jpeg_and_a_sensible_size():
    for p in FOLDER.glob("*.jpg"):
        assert p.read_bytes()[:3] == b"\xff\xd8\xff", f"{p.name} is not a JPEG"
        assert 8_000 < p.stat().st_size < 700_000, p.name
