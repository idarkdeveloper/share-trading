"""The stage 9b picture folder (the practice side, part 1) holds only what belongs there: the pictures the check makes, the README that names each of them, nothing else.
Plain file checks: nothing here needs Node or Playwright."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FOLDER = ROOT / "docs" / "design" / "rebuild" / "stage9b"
ALL = [1440, 1024, 768, 390]
# name -> the widths it is shown at; the same tables as H9B_SHOTS and H9B_DIALOG_SHOTS in tools/next_check.js (the first test below keeps them together)
PICTURES = {
    "empty": ALL, "positions": ALL, "waiting": ALL, "refused": ALL, "stopped": ALL, "not_known": ALL,
    "overview": [1440], "deals": [1440], "research": [1440], "strategy": [1440], "screener": [1440], "health": [1440],   # (the other destinations in the Practice view, one picture each)
    "buy_confirm": ALL, "filter_confirm": ALL, "close_confirm": ALL, "sell_confirm": ALL, "reset_confirm": ALL, "reset_groww_confirm": ALL, "copy_confirm": ALL, "copy_again_confirm": ALL,   # (the eight confirmations)
}
EXPECTED = sorted(f"practice-{name.replace('_', '-')}-{w}.jpg" for name, widths in PICTURES.items() for w in widths)


def _tool() -> str:
    return (ROOT / "tools" / "next_check.js").read_text(encoding="utf-8")


def test_the_table_here_is_the_one_the_check_uses():
    text = _tool()
    got = {}
    for table in ("H9B_SHOTS", "H9B_DIALOG_SHOTS"):
        block = re.search(r"const " + table + r" = \{(.*?)\};", text, re.S).group(1)
        for m in re.finditer(r"'?([\w-]+)'?: \[([\d, ]+)\]", block):
            got[m.group(1)] = [int(x) for x in m.group(2).split(",")]
    assert got == PICTURES


def test_every_main_state_and_every_confirmation_is_shown_at_all_four_widths():
    for name in ("empty", "positions", "waiting", "refused", "stopped", "not_known"):
        assert PICTURES[name] == ALL, name
    confirmations = [n for n in PICTURES if n.endswith("_confirm")]
    assert len(confirmations) == 8 and all(PICTURES[n] == ALL for n in confirmations)


def test_the_check_takes_its_post_list_from_the_client_and_refuses_everything_else():
    """Plain text checks of the tool: the nine addresses are read from the shell client's own source (no second list), a POST to a Live address and a POST outside the
    nine fail the run, and the answers come from the two practice fixture files."""
    text = _tool()
    block = text[text.index("// ===================== The practice side (stage 9b, part 1)"):text.index("// ---- the Content-Security-Policy of /next")]
    client = (ROOT / "trading_agent" / "ui" / "next" / "services" / "api-client.js").read_text(encoding="utf-8")
    nine = re.findall(r'"([^"]+)"', re.search(r"var PRACTICE_POSTS = Object\.freeze\(\[(.*?)\]\)", client, re.S).group(1))
    assert len(nine) == 9
    assert "var PRACTICE_POSTS = Object\\.freeze" in block and "api-client.js" in block
    for path in nine:
        if path in ("/api/order", "/api/practice/sell-preview", "/api/practice/copy-groww"):
            continue   # the three a state answers: named as keys of that state's answers, never as a list of what is allowed
        assert f"'{path}'" not in block, f"the check names {path} itself"
    for line in ("a POST to a Live address in the practice check", "not one of the nine practice addresses", "blocked ${m} ${p}", "practice-state.json", "practice-answers.json"):
        assert line in block, line
    assert "route.continue()" in block and block.count("route.continue()") == 1, "only the shell's own files are let through to the sample server"
    assert "new Date()" not in block and "Date.now()" not in block


def test_the_stage_9b_folder_holds_exactly_the_expected_jpegs_and_the_readme_and_stays_under_six_megabytes():
    """JPEG only; a stray PNG, a picture of another stage or any other file would otherwise ride into a commit unseen."""
    names = sorted(p.name for p in FOLDER.iterdir())
    assert [n for n in names if not (n.endswith(".jpg") or n == "README.md")] == []
    assert "README.md" in names, "the stage 9b README is part of the folder"
    assert [n for n in names if n.endswith(".jpg")] == EXPECTED
    assert sum(p.stat().st_size for p in FOLDER.glob("*.jpg")) < 6 * 1024 * 1024
    assert len([n for n in names if n.endswith("-390.jpg")]) >= 14, "every main state and every confirmation has a phone picture"


def test_the_readme_names_every_picture_and_the_known_limits():
    text = (FOLDER / "README.md").read_text(encoding="utf-8")
    for name in PICTURES:
        key = name.replace("_", "-")
        row = next((line for line in text.splitlines() if line.startswith(f"| `{key}` |")), None)
        assert row is not None, f"the README does not describe the picture {name}"
        assert all(str(w) in row for w in PICTURES[name]), f"the README row of {name} does not give its widths"
    assert "Known limits" in text
    for phrase in ("`open_totals`", "positions have no price", "each row's invested amount", "the total of the stop-loss sales", "Order history is not shown in Practice", "NSE code only", "not a real Groww", "Chromium only",
                   "Practice account only; Groww is never touched.", "Not known: check the practice portfolio", "PRACTICE_POSTS"):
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
