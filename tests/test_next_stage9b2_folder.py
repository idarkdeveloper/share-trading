"""The stage 9b, part 2 picture folder (Dismiss and Restore, the paper order of a card, the hand-offs, position size and trade cost) holds only what belongs there: the
pictures the check makes, the README that names each of them, nothing else. Plain file checks: nothing here needs Node or Playwright."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FOLDER = ROOT / "docs" / "design" / "rebuild" / "stage9b-2"
ALL = [1440, 1024, 768, 390]
# name -> the widths it is shown at; the same tables as H9B2_SHOTS and H9B2_VIEW_SHOTS in tools/next_check.js (the first test below keeps them together)
PICTURES = {
    "cards": ALL, "dismissed": ALL, "restored": [1440, 390], "list_changed": ALL, "lookup": ALL, "tools": ALL, "tools_refused": ALL, "tools_none": ALL,   # (AI research in the Live view)
    "paper": ALL, "paper_stopped": [1440, 390], "handoff": ALL,   # (the Practice view: the paper buttons, the stopped state, the filled practice order form)
    "drawer": ALL, "paper_confirm": ALL,   # (the window with the stock drawer or the confirmation open)
}
EXPECTED = sorted(f"part2-{name.replace('_', '-')}-{w}.jpg" for name, widths in PICTURES.items() for w in widths)


def _tool() -> str:
    return (ROOT / "tools" / "next_check.js").read_text(encoding="utf-8")


def _block() -> str:
    text = _tool()
    return text[text.index("// ===================== Stage 9b, part 2"):text.index("// ===================== Stage 9b, part 3")]   # (part 3's block follows part 2's in the tool)


def test_the_table_here_is_the_one_the_check_uses():
    text = _tool()
    got = {}
    for table in ("H9B2_SHOTS", "H9B2_VIEW_SHOTS"):
        block = re.search(r"const " + table + r" = \{(.*?)\};", text, re.S).group(1)
        for m in re.finditer(r"'?([\w-]+)'?: \[([\d, ]+)\]", block):
            got[m.group(1)] = [int(x) for x in m.group(2).split(",")]
    assert got == PICTURES


def test_every_screen_the_task_names_is_shown_at_all_four_widths():
    for name in ("cards", "dismissed", "list_changed", "lookup", "drawer", "tools", "tools_refused", "tools_none", "paper", "paper_confirm", "handoff"):
        assert PICTURES[name] == ALL, name
    assert all(390 in widths and 1440 in widths for widths in PICTURES.values())


def test_every_pictured_state_is_a_state_of_the_check_and_every_state_runs_at_the_four_widths():
    block = _block()
    defs = block[block.index("const S9B2_DEFS = {"):block.index("// ---- what every state's page must hold")]
    states = re.findall(r"^  (\w+): \{", defs, re.M)
    assert len(states) == 15 and len(set(states)) == 15, states
    owner = dict(re.findall(r"(\w+): '(\w+)'", re.search(r"const S9B2_OWNER = \{(.*?)\};", block).group(1)))
    assert owner == {"drawer": "lookup"}
    for name in PICTURES:
        assert owner.get(name, name) in states, name
    assert sorted(set(states) - set(PICTURES)) == ["handoff_bad", "paper_filled", "tools_unknown"], "the three states that are checked without a picture"
    assert "const S9B2_ALL = [1440, 1024, 768, 390];" in block and "for (const w of S9B2_ALL)" in block


def test_the_check_takes_both_post_lists_from_the_client_and_refuses_every_send_a_state_was_not_meant_to_make():
    """Plain text checks of the tool: the two research addresses and the nine practice addresses are read from the shell client's own source (no second list), a POST is
    answered only when the state has an answer for it, and what each state sent is compared, path and body, with its own list."""
    block = _block()
    client = (ROOT / "trading_agent" / "ui" / "next" / "services" / "api-client.js").read_text(encoding="utf-8")
    two = re.findall(r'"([^"]+)"', re.search(r"var RESEARCH_POSTS = Object\.freeze\(\[(.*?)\]\)", client, re.S).group(1))
    assert two == ["/api/dismiss", "/api/restore"]
    assert "var RESEARCH_POSTS = Object\\.freeze" in block and "api-client.js" in block and "s9bPostList()" in block
    for line in ("blocked request to another host", "a practice read outside the three allowed", "no fixture for GET", "blocked ${m} ${p}", "a send with a query",
                 "a POST to a Live address other than dismiss and restore", "not one of the nine practice addresses", "this state was not meant to send it",
                 "the POSTs were ${JSON.stringify(sent)}", "the Live view asked the practice side", "research-sends.json"):
        assert line in block, line
    assert block.count("route.continue()") == 1, "only the shell's own files are let through to the sample server"
    assert "route.fallback" not in block
    assert "new Date()" not in block and "Date.now()" not in block
    # every send a state may make is written with its body, and there are exactly three of them
    assert re.findall(r"posts: \[\[('[^']+'), ", block) == ["'/api/dismiss'", "'/api/restore'", "'/demo/api/order'"]
    defs = block[block.index("const S9B2_DEFS = {"):block.index("// ---- what every state's page must hold")]
    assert defs.count("posts: []") == 12 and defs.count("posts: [") == 15, "the other twelve states send nothing"
    assert "groww" not in block.lower().replace("groww is never touched", "")


def test_the_stage_9b_part_2_folder_holds_exactly_the_expected_jpegs_and_the_readme_and_stays_under_six_megabytes():
    """JPEG only; a stray PNG, a picture of another stage or any other file would otherwise ride into a commit unseen."""
    names = sorted(p.name for p in FOLDER.iterdir())
    assert [n for n in names if not (n.endswith(".jpg") or n == "README.md")] == []
    assert "README.md" in names, "the stage 9b part 2 README is part of the folder"
    assert [n for n in names if n.endswith(".jpg")] == EXPECTED
    assert sum(p.stat().st_size for p in FOLDER.glob("*.jpg")) < 6 * 1024 * 1024
    assert len([n for n in names if n.endswith("-390.jpg")]) == len(PICTURES), "every picture has a phone width"


def test_the_readme_names_every_picture_and_the_known_limits():
    text = (FOLDER / "README.md").read_text(encoding="utf-8")
    for name in PICTURES:
        key = name.replace("_", "-")
        row = next((line for line in text.splitlines() if line.startswith(f"| `{key}` |")), None)
        assert row is not None, f"the README does not describe the picture {name}"
        assert row.rstrip("| ").split("|")[-1].strip() == ", ".join(str(w) for w in PICTURES[name]), f"the README row of {name} does not give its widths"
    count = re.search(r"`part2-<state>-<width>\.jpg`: (\d+) files", text)
    assert count and int(count.group(1)) == len(EXPECTED)
    for heading in ("## What each picture shows", "## What the check asserts (`--stage9b2`)", "## Not seen in a browser", "## Known limits and oddities"):
        assert heading in text, heading
    for phrase in ("which account that is could not be read", '`page: "demo"`', "RESEARCH_POSTS", "PRACTICE_POSTS", "Practice account only; Groww is never touched.", "The list changed. It has been read again.",
                   "Form filled for SAMPLE-A. Nothing is sent until you press Place paper buy and confirm.", "A light theme: the new shell has none", "Chromium only", "its place in the engine's list",
                   "tools_unknown", "paper_filled", "handoff_bad"):
        assert phrase in text, f"the README does not mention: {phrase}"


def test_the_readme_says_nothing_is_approved_and_names_no_model():
    text = (FOLDER / "README.md").read_text(encoding="utf-8")
    assert "Nothing here is approved by the owner yet." in text
    assert "approved" not in text.lower().replace("nothing here is approved by the owner yet.", "")
    assert not any(w in text for w in ("Claude", "Sonnet", "Opus", "Haiku", "Fable"))


def test_every_picture_is_a_real_jpeg_and_a_sensible_size():
    for p in FOLDER.glob("*.jpg"):
        assert p.read_bytes()[:3] == b"\xff\xd8\xff", f"{p.name} is not a JPEG"
        assert 10_000 < p.stat().st_size < 700_000, p.name
