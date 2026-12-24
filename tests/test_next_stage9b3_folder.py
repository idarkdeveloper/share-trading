"""The stage 9b, part 3 picture folder (search, Ask and voice) holds only what belongs there: the pictures the check makes, the README that names each of them, nothing
else. Plain file checks: nothing here needs Node or Playwright."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FOLDER = ROOT / "docs" / "design" / "rebuild" / "stage9b-3"
ALL = [1440, 1024, 768, 390]
TWO = [1440, 390]
# name -> the widths it is shown at; the same tables as H9B3_SHOTS and H9B3_VIEW_SHOTS in tools/next_check.js (the first test below keeps them together)
PICTURES = {
    "waiting": TWO, "answer_live": ALL, "answer_practice": ALL, "switched": TWO, "not_it": TWO, "refused": TWO, "unknown": TWO, "news": ALL, "too_many": TWO, "switched_off": TWO,
    "no_answer": TWO, "replay": TWO, "read_aloud": ALL, "reading": TWO,   # (the answer panel: the top of the page down to a little under it)
    "dialog": ALL, "shares": ALL, "pages": TWO, "unavailable": TWO, "share_links": ALL, "asking_box": TWO, "mic_listening": TWO, "mic_blocked": TWO, "no_mic": TWO,
    "stock_opened": ALL,   # (the window with the search dialog or the stock drawer open)
}
EXPECTED = sorted(f"part3-{name.replace('_', '-')}-{w}.jpg" for name, widths in PICTURES.items() for w in widths)
NO_PICTURE = ["about", "mic_heard", "model_note", "news_row", "switch", "too_long", "voice_online"]


def _tool() -> str:
    return (ROOT / "tools" / "next_check.js").read_text(encoding="utf-8")


def _block() -> str:
    text = _tool()
    return text[text.index("// ===================== Stage 9b, part 3"):text.index("// ===================== Stage 9b, part 4")]


def _defs() -> str:
    block = _block()
    return block[block.index("const S9B3_DEFS = {"):block.index("// The headlines in the panel are the fixture's")]


def test_the_table_here_is_the_one_the_check_uses():
    text = _tool()
    got = {}
    for table in ("H9B3_SHOTS", "H9B3_VIEW_SHOTS"):
        block = re.search(r"const " + table + r" = \{(.*?)\};", text, re.S).group(1)
        for m in re.finditer(r"'?([\w-]+)'?: \[([\d, ]+)\]", block):
            got[m.group(1)] = [int(x) for x in m.group(2).split(",")]
    assert got == PICTURES
    assert len(EXPECTED) == 64


def test_the_main_screens_are_shown_at_all_four_widths_and_every_picture_has_a_laptop_and_a_phone_width():
    for name in ("dialog", "shares", "share_links", "answer_live", "answer_practice", "stock_opened", "news", "read_aloud"):
        assert PICTURES[name] == ALL, name
    assert all(390 in widths and 1440 in widths for widths in PICTURES.values())


def test_every_pictured_state_is_a_state_of_the_check_and_every_state_runs_at_the_four_widths():
    block, defs = _block(), _defs()
    states = re.findall(r"^  (\w+): \{", defs, re.M)
    assert len(states) == 28 and len(set(states)) == 28, states
    owner = dict(re.findall(r"(\w+): '(\w+)'", re.search(r"const S9B3_OWNER = \{(.*?)\};", block).group(1)))
    assert owner == {"asking_box": "waiting", "not_it": "stock_opened", "reading": "read_aloud"}
    for name in PICTURES:
        assert owner.get(name, name) in states, name
    assert sorted(set(states) - {owner.get(n, n) for n in PICTURES}) == NO_PICTURE, "the seven states that are checked without a picture"
    assert "const S9B3_ALL = [1440, 1024, 768, 390];" in block and "for (const w of S9B3_ALL)" in block
    # every picture is taken by name inside a flow, and a state that did not reach one of its pictures fails
    assert sorted(re.findall(r"s9b3Snap\(page, st, '(\w+)'\)", defs)) == sorted(PICTURES)
    assert "'the pictures the flow reached'" in block


def test_the_check_takes_the_ask_address_from_the_client_and_refuses_every_send_a_state_was_not_meant_to_make():
    """Plain text checks of the tool: the one address a question may go to is read from the shell client's own source (no second list), a POST is answered only when the
    state was meant to ask on that side, and what each state sent is compared, path and body, with its own list."""
    block, defs = _block(), _defs()
    client = (ROOT / "trading_agent" / "ui" / "next" / "services" / "api-client.js").read_text(encoding="utf-8")
    one = re.findall(r'"([^"]+)"', re.search(r"var ASK_POSTS = Object\.freeze\(\[(.*?)\]\)", client, re.S).group(1))
    assert one == ["/api/ask"]
    assert "var ASK_POSTS = Object\\.freeze" in block and "api-client.js" in block and "s9b3AskList()" in block
    for line in ("blocked request to another host", "a practice read outside the three allowed", "no fixture for GET", "blocked ${m} ${p}", "a send with a query", "not the Ask address",
                 "this state was not meant to send it", "the POSTs were ${JSON.stringify(sent)}", "the Live view asked the practice side", "'the share searches'", "ask.json"):
        assert line in block, line
    assert block.count("route.continue()") == 1, "only the shell's own files are let through to the sample server"
    assert "route.fallback" not in block
    assert "new Date()" not in block and "Date.now()" not in block
    assert "/api/ask" not in block.replace("path: '/api/ask'", "").replace("dropped: ['/api/ask']", ""), "the address is the client's; the tool writes it only where it names an expected refusal"
    # every question a state may send is written with its side, its words and its answer; the README's count is theirs
    asks = re.findall(r"\['(live|practice)', (?:S9B3_Q|'[^']+'), (?:S9B_NO_ANSWER|'\w+')(?:, '[A-Z-]+')?\]", defs)
    assert len(asks) == 19 and asks.count("practice") == 2
    assert defs.count("asks: [") == 28 and defs.count("asks: []") == 10, "the other ten states ask nothing"
    readme = (FOLDER / "README.md").read_text(encoding="utf-8")
    assert f"{4 * len(asks)} POSTs, every one a question at `/api/ask` ({4 * asks.count('live')} on the Live side, {4 * asks.count('practice')} under `/demo`)" in readme
    assert "groww" not in block.lower()


def test_voice_is_checked_against_stand_ins_and_the_browsers_own_recogniser_is_never_started():
    block = _block()
    stand = block[block.index("function s9b3StandIns(o) {"):block.index("const s9b3StandIn = ")]
    for name in ("speechSynthesis", "SpeechSynthesisUtterance", "SpeechRecognition", "webkitSpeechRecognition", "localService: o.voice === 'local'", "error: 'not-allowed'"):
        assert name in stand, name
    assert "st.before = (pg) => pg.addInitScript(s9b3StandIns" in block, "every state of this part gets the stand-ins before the page's scripts run"
    assert "if (st && st.before) await st.before(page);" in _tool()
    for banned in ("getUserMedia", "MediaRecorder", "AudioContext"):
        assert banned not in block


def test_the_stage_9b_part_3_folder_holds_exactly_the_expected_jpegs_and_the_readme_and_stays_under_six_megabytes():
    """JPEG only; a stray PNG, a picture of another stage or any other file would otherwise ride into a commit unseen."""
    names = sorted(p.name for p in FOLDER.iterdir())
    assert [n for n in names if not (n.endswith(".jpg") or n == "README.md")] == []
    assert "README.md" in names, "the stage 9b part 3 README is part of the folder"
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
    count = re.search(r"`part3-<state>-<width>\.jpg`: (\d+) files", text)
    assert count and int(count.group(1)) == len(EXPECTED)
    for heading in ("## What each picture shows", "## What the check asserts (`--stage9b3`)", "## Not shown and not checked", "## Known limits and oddities"):
        assert heading in text, heading
    for phrase in ("Voice is shown with stand-ins, not with a real microphone or a real voice.", "A real microphone and a real speech service", "Real voices", "Other browsers", "A screen reader",
                   "A real local model (Ollama)", "ASK_POSTS", "the Live address is itself a practice page", "Chromium only", "A light theme: the new shell has none",
                   "No answer came in time. Asking only reads, so nothing was changed. You can ask again.", "About today, not the replay day.", "styles/layout.css"):
        assert phrase in text, f"the README does not mention: {phrase}"
    for state in NO_PICTURE:
        assert f"`{state}`" in text, f"the README does not say what {state} checks"


def test_the_readme_says_nothing_is_approved_and_names_no_model_and_has_no_long_dash():
    text = (FOLDER / "README.md").read_text(encoding="utf-8")
    assert "Nothing here is approved by the owner yet." in text
    assert "approved" not in text.lower().replace("nothing here is approved by the owner yet.", "")
    assert not any(w in text for w in ("Claude", "Sonnet", "Opus", "Haiku", "Fable"))
    assert "\u2014" not in text


def test_every_picture_is_a_real_jpeg_and_a_sensible_size():
    for p in FOLDER.glob("*.jpg"):
        assert p.read_bytes()[:3] == b"\xff\xd8\xff", f"{p.name} is not a JPEG"
        assert 10_000 < p.stat().st_size < 700_000, p.name
