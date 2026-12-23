"""Search, Ask and voice (stage 9b, part 3), tasks 5 to 7: the search dialog (pages/palette.js), the answer panel (pages/ask-panel.js) and voice (pages/voice.js).

The pages run in a Node harness (tests/next_ask_page_harness.js): the real pages, model, question service, research service and shell client over a document model, a fake
`fetch` that records every request, and stand-in speech objects. With every answer of the engine's own fixture in turn, in Live, in Practice and in Replay, the only request
that is not a GET is the one question, sent once per press to the question address of the account shown; no answer, however worded, leads to an order, a settings change or a
practice send. This file also holds the source rules of the three files: what each may name, what each may ask, and that none of them says what a question costs.
Invented names only; no network."""
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).parent
NEXT = HERE.parent / "trading_agent" / "ui" / "next"
PALETTE, PANEL, VOICE = (NEXT / "pages" / n for n in ("palette.js", "ask-panel.js", "voice.js"))
FILES = {"pages/palette.js": PALETTE, "pages/ask-panel.js": PANEL, "pages/voice.js": VOICE}


def _src(path):
    return path.read_text(encoding="utf-8")


def _code(path):
    """The file without its comments (a line comment, or the rest of a line after one)."""
    return "\n".join(re.sub(r"(^|\s)//.*$", "", line) for line in _src(path).split("\n"))


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_the_dialog_the_panel_and_voice_in_node_harness(tz):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_ask_page_harness.js")], capture_output=True, text=True, encoding="utf-8", env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 35


def test_the_page_harness_is_one_of_the_harnesses_run_with_the_date_moved_to_2031_and_its_last_check_reads_every_request():
    from tests import test_next_date_independence as moved
    assert "next_ask_page_harness.js" in moved.HARNESSES
    src = (HERE / "next_ask_page_harness.js").read_text(encoding="utf-8")
    assert src.count("ALL_CALLS.push(rec)") == 1 and "assert.deepStrictEqual(Array.from(new Set(sent.map((c) => c.url))).sort(), [PRACTICE_ASK_URL, ASK_URL].sort());" in src
    assert 'const ASK_URL = "/api/ask", PRACTICE_ASK_URL = "/demo/api/ask";' in src
    # the pages under test are the real ones, over the real client: nothing of the shell is stood in but the document, the network and the browser's speech objects
    for real in ('"services", "api-client.js"', '"services", "ask-service.js"', '"services", "research-service.js"', '"pages", "ask-model.js"', '"pages", "palette.js"', '"pages", "ask-panel.js"',
                 '"pages", "voice.js"', '"app.js"'):
        assert real in src, real
    assert not re.search(r"(?i)api[_-]?key|secret|password|token\s*[:=]", src), "no key of any kind"


def test_each_of_the_three_files_is_in_the_house_form_and_names_no_address_no_storage_and_no_clock():
    for rel, path in FILES.items():
        src, code = _src(path), _code(path)
        assert src.count("//#region registration") == 1 and src.count("//#endregion registration") == 1, rel
        block = src.split("//#region registration")[1].split("//#endregion registration")[0]
        assert "function link(name, nodePath)" in block and "function publish(name, api)" in block, rel
        assert src.count('"use strict";') == 1 and src.lstrip().startswith("//"), rel
        for banned in ("/api/", "/demo", "http:", "https:", "localStorage", "sessionStorage", "indexedDB", "document.cookie", "new Date", "Date.now", "Date.parse", "eval(", "new Function", "XMLHttpRequest",
                       "sendBeacon", "EventSource", "importScripts", "postMessage", "window.open", ".open(\"", "<form", "<iframe", "<img", "<script", "style=", "onclick", "outerHTML", "insertAdjacentHTML",
                       "document.write", "Math.", "parseFloat", "parseInt", "toFixed", "toLocaleString", "Intl."):
            assert banned not in code, (rel, banned)
        assert not re.search(r"\bfetch\b|\bpost\b|\bimport\s*\(", code), rel
        # no order, practice, approvals, settings, deals or replay service, and no sending method of the client, in any of the three
        for name in ("PracticeService", "ApprovalsService", "SettingsService", "DealsService", "ReplayService", "PortfolioService", "practicePost", "practiceGet", "settingsPost", "researchPost", "replayPost",
                     "askPost", "PracticePage", "IDEV.Api", '"Api"', "Api."):
            assert name not in src, (rel, name)
        # no money is worked out: no arithmetic on anything but a row index or a count
        assert not re.search(r"[\d\w)\]]\s*[*/]\s*[\d\w(]", re.sub(r'"[^"\n]*"|\'[^\'\n]*\'', '""', code)), (rel, "a multiplication or a division")
    # every piece of markup the dialog and the panel build goes through the escape; the engine's and the person's texts are never joined in raw
    for path in (PALETTE, PANEL):
        code = _code(path)
        assert "function esc(v) { return F.esc(typeof v === \"string\" ? v : \"\"); }" in code
        writes = sorted(re.findall(r"\.innerHTML = ([^;]+);", code))
        assert writes == (['""', "rows.map(rowHtml).join(\"\")", "shellHtml(stop !== null)", "stepHtml(step)"] if path == PALETTE else ["next"]), (path.name, writes)   # each is markup built here, from escaped parts
        for m in re.finditer(r"\+\s*([A-Za-z_.\[\]]+)\s*\+", code):
            token = m.group(1)
            assert token in ("i", "active", "s.kind", "meta", "items", "links", "tools", "body", "asked", "replay", "title", "name", "key") or token.startswith(("esc", "Model.")), (path.name, token)


def test_the_dialog_asks_through_the_question_service_once_searches_through_the_research_service_and_sends_nothing_else():
    src, code = _src(PALETTE), _code(PALETTE)
    assert code.count("deps.Ask.ask(") == 1 and code.count(".ask(") == 1, "one place a question leaves from"
    assert "p = Promise.resolve(deps.Ask.ask(q.text, about === null ? undefined : about, ctx.practice === true));" in code, "the text the model checked, the open stock or none, and the side as exactly true or false"
    assert code.count("deps.Research.search(") == 1 and code.count("Research.") == 1, "the one read of the dialog is the share search"
    assert "newsToday" not in code and "Research.lookup" not in code and "Research.size" not in code and "Research.dismiss" not in code
    # the side comes from the model's context of the shell's account and page, read when the question is asked, and from nothing in the dialog
    assert "var account = deps.account(), ctx = Model.context(account, deps.route()), about = stockOpen();" in code
    assert code.count("Model.context(") == 2 and not re.search(r"getAttribute\(\"data-(?:account|practice)", code) and "dataset" not in code
    assert "practice: true" not in code and "practice = true" not in code and not re.search(r"Ask\.ask\([^)]*\btrue\)", code.replace("ctx.practice === true)", ")"))
    # one at a time: the mark is the module's, one per question service, set before the send and cleared when it settles, never by a timer
    assert src.count("var marks = [];") == 1 and "var mark = markFor(deps.Ask);" in code and "if (busy()) { tell(Model.BUSY); return Promise.resolve(\"busy\"); }" in code
    assert code.index("mark.out = id;") < code.index("deps.Ask.ask(") and code.count("mark.out = null") == 1 and code.count("mark.out = ") == 2
    # never sent again: no retry, no loop, no timer around the send; the only timer is the 250 ms of the search
    assert code.count("deps.setTimeout(") == 1 and "SEARCH_WAIT_MS = 250" in code and "setInterval" not in code and not re.search(r"\bretry\b|\bagain\b", code)
    assert not re.search(r"\bwhile\s*\(|\bdo\s*\{", code)
    # an answer after the account changed is not drawn and opens nothing
    assert 'if (deps.account() !== account) { Panel.note(Model.SWITCHED); return "switched"; }' in code
    assert code.index("if (deps.account() !== account)") < code.index("Panel.show(v, q.text);") < code.index('if (typeof v.open === "string") go(v.open);')
    # where it goes: only an address that starts with "#", through the shell's own rule for a link
    assert 'function go(href) { if (typeof href === "string" && href.charAt(0) === "#") deps.go(href); }' in code
    assert "var kept = App.carriedHash(href, App.addressAccount(hash())); window.location.hash = kept !== null ? kept : href;" in code
    assert code.count("location.hash = ") == 1 and "location.href" not in code and "location.assign" not in code and "location.replace" not in code
    # the three links of the second step are the model's, and the dialog offers no order button
    assert code.count("Model.actions(") == 1 and not re.search(r"(?i)\bplace\b|paper (?:buy|sell)|\bconfirm", code.replace("Model.PLACEHOLDER", "").replace('link("ConfirmationDialog")', ""))
    # no key starts the microphone; the two keys are Ctrl K and Cmd K
    assert not re.search(r'e\.key === " "|"Space', code) and "Voice.listen(" in code and code.count("Voice.listen(") == 1
    assert code.index('act === "mic"') < code.index("Voice.listen("), "listening starts from a press on the button and from nowhere else"
    # the dialog is a real one, and refuses to be shown where the page behind could be reached past it
    assert 'doc.createElement("dialog")' in code and "d.showModal();" in code and 'if (typeof d.showModal !== "function") throw' in code
    assert 'd.addEventListener("cancel"' in code and "e.stopPropagation()" in code
    # a key pressed while it is open never reaches a drawer or a page behind it, wherever the focus is: stopped in the dialog, and on its way down for a key from outside it
    assert code.count('doc.addEventListener("keydown", onOutsideKey, true);') == 1 and code.count('doc.removeEventListener("keydown", onOutsideKey, true);') == 1
    assert code.index("d.showModal();") < code.index('doc.addEventListener("keydown", onOutsideKey, true);'), "only once the dialog is really shown"


def test_the_panel_only_reads_the_news_once_draws_what_the_model_gave_and_never_reads_aloud_by_itself():
    code = _code(PANEL)
    assert code.count("deps.Ask.newsToday(") == 1 and code.count("Ask.") == 1 and ".ask(" not in code and "Research" not in code, "the one request of the panel is the read of today's headlines"
    assert code.count("readNews(") == 2 and "if (wants) readNews(mine, wants);" in code, "once per answer that names the news"
    assert "if (mine !== seq || shown === null || shown.kind !== \"answer\") return;" in code, "a late list draws nothing"
    # reading aloud: started by a press on the button and by nothing else; stopped on close, on a new answer and on any address change
    assert code.count("Voice.read(") == 1 and code.index('if (act !== "read"') < code.index("Voice.read(")
    assert code.count("stopReading();") >= 4 and "function onAddress() {\n      if (shown === null) return;\n      stopReading();" in code
    assert 'win.addEventListener("hashchange", onAddress)' in code
    assert "if (shown.account !== null && account() !== shown.account) close(false); else paint();" in code, "the panel goes the moment the account shown changes"
    # a headline: a new tab, no opener, and only for an address the model kept
    assert code.count('target="_blank" rel="noopener noreferrer"') == 1 and code.count("target=") == 1
    assert "it.href !== null ?" in code
    # the links of an answer are the model's addresses of this shell
    assert 'l.href.charAt(0) === "#"' in code
    assert not re.search(r"location\.(?:hash|href)\s*=(?!=)|location\.(?:assign|replace)|\.go\(", code), "the panel opens nothing itself"
    # the account in words, from the model's view
    assert 'esc(heading)' in code and "Model.ANSWER_LABEL" in code and "Model.CLOSE_ANSWER" in code and "Model.NO_VOICE" in code and "Model.READ_ALOUD" in code and "Model.STOP_READING" in code
    # nothing is kept: no history list, no storage
    assert not re.search(r"(?i)history|\.push\(|previous|last\s*six", code)


def test_voice_uses_the_browsers_own_speech_only_an_on_device_voice_one_listen_and_makes_no_request():
    src, code = _src(VOICE), _code(VOICE)
    for banned in ("Ask", "Research", "Api", "IDEV.App", "innerHTML", "createElement", "keydown", "keyup", "keypress", "location.hash", "setTimeout", "setInterval", "onaudio", "onsound", "audiostart",
                   "result.blob", "Blob", "FormData", "ArrayBuffer", "Uint8Array", "upload"):
        assert banned not in code.replace("AskModel", ""), banned
    assert "AskModel" in code and code.count("link(") == 2, "the model is the one script it uses"
    # listening: the browser's object, one sentence, Indian English, final words only; offered only with support on a secure page
    assert "win.SpeechRecognition || win.webkitSpeechRecognition" in code
    assert "r.lang = Model.LISTEN_LANG; r.continuous = false; r.interimResults = false; r.maxAlternatives = 1;" in code and '"en-IN"' in _src(NEXT / "pages" / "ask-model.js")
    assert "function canListen() { return Model.canListen(Recogniser() !== null, secure()); }" in code and "function secure() { return !!win && win.isSecureContext === true; }" in code
    assert "if (rec !== null || !canListen()) return false;" in code, "one listen at a time, and none without support"
    assert code.count("r.start()") == 1 and code.count("new R()") == 1
    assert 'doc.addEventListener("visibilitychange", onHidden)' in code and "function onHidden() { if (doc.hidden === true) stopListening(); }" in code
    # what is taken from the browser is the words, and nothing of the sound
    assert code.count("transcript") == 1 and "e.results[0][0].transcript" in code
    # reading: only a voice the browser marks as on the device, checked again where it is handed over
    assert "var v = Model.pickVoice(list);" in code and "return v !== null && v.localService === true ? v : null;" in code
    assert code.count("s.speak(u)") == 1 and code.count(".speak(") == 1 and "u.voice = v; u.lang = v.lang;" in code
    assert code.index("function read(texts, done)") < code.index("s.speak(u)") and "if (s === null || v === null || !parts.length) return false;" in code
    assert "localService" in _src(NEXT / "pages" / "ask-model.js") and "v.localService === true" in _src(NEXT / "pages" / "ask-model.js")
    assert not re.search(r"(?i)neural|natural|online", code), "no voice is preferred for being an online one"
    assert src.count("SpeechSynthesisUtterance") >= 1 and "getVoices" in code and "voiceschanged" in code


def test_nothing_the_three_files_write_says_what_a_question_costs_or_names_the_paid_assistant():
    for rel, path in FILES.items():
        src = _src(path)
        assert not re.search(r"(?i)claude|anthropic|₹|\\u20b9|\bRs\b|rupee|\bfree\b|costs? nothing|no charge|\bcost\b|\bpaid\b", src), rel
        # the sentences are the model's: the files hold no sentence of their own (a quoted text with three or more words and a full stop)
        own = [m for m in re.findall(r'"([^"\n]{20,})"', _code(path)) if re.search(r"[a-z] [a-z]+ [a-z]+.*\.$", m) and "<" not in m]
        assert own == [], (rel, own)
    model = _src(NEXT / "pages" / "ask-model.js")
    for words in ('"Search or ask"', '"Back to results"', '"Today\'s news on what you hold"', '"You asked"', '"Close answer"', '"One question at a time. Wait for the answer, then ask again."',
                  '"Ctrl K or Cmd K opens and closes this box."'):
        assert model.count(words) == 1, words
    assert model.count("The account shown changed before the answer came, so the answer is not shown.") == 1
    assert "—" not in "".join(_src(p) for p in FILES.values()) and "—" not in model, "no em dash in a sentence"


def test_the_page_holds_the_button_the_answer_place_and_the_three_scripts_and_the_styles_are_thumb_sized_token_only_and_fit_a_phone():
    html = _src(NEXT / "index.html")
    assert html.count('<div id="answer" aria-live="polite"></div>') == 1, "the answer panel's place: a polite live region that is there before any answer"
    assert '<button id="search" type="button" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K">Search a share or page, or ask</button>' in html
    for name in ("voice.js", "ask-panel.js", "palette.js"):
        assert html.count(f'<script src="/next/static/pages/{name}"></script>') == 1, name
    assert sorted(f.name for f in (NEXT / "pages").glob("*.js") if f.name in ("voice.js", "ask-panel.js", "palette.js", "ask-model.js")) == ["ask-model.js", "ask-panel.js", "palette.js", "voice.js"]
    assert not list((NEXT / "pages").glob("voice-*.js")) and not list((NEXT / "components").glob("*voice*")), "speech lives in the one file"
    css = _src(NEXT / "styles" / "layout.css")
    part = css[css.index("/* ---- the search dialog"):]
    bare = re.sub(r"/\*.*?\*/", "", part, flags=re.S)
    assert not re.search(r"#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(", bare), "colours only from the tokens"
    assert not re.search(r"url\(|@import|!important", bare)
    for rule in (r"\.pal-btn, \.pal-stop, \.ask-btn \{ min-height: 44px; min-width: 44px;", r"\.pal-input \{[^}]*min-height: 44px", r"\.pal-row \{[^}]*min-height: 44px", r"\.pal-action \{[^}]*min-height: 44px",
                 r"\.ask-link, \.ask-headline \{[^}]*min-height: 44px; min-width: 44px"):
        assert re.search(rule, bare), rule
    assert re.search(r"\.pal-dialog \{ width: min\(640px, calc\(100vw - 24px\)\); max-width: 100%; max-height: calc\(100vh - max\(12px, 8vh\) - 12px\); margin-top: max\(12px, 8vh\);[^}]*overflow-y: auto", bare), "at a narrow width the dialog fills the window and scrolls down, never sideways"
    assert re.search(r"\.pal-dialog::backdrop \{ background: var\(--ground\)", bare) and ".pal-dialog [hidden] { display: none; }" in bare
    assert re.search(r'\.pal-row\[aria-selected="true"\] \{[^}]*border-color: var\(--accent\)[^}]*box-shadow: inset 3px 0 0 var\(--accent\)[^}]*font-weight: 600', bare), "the marked row: an outline, a bar and bold, not a colour alone"
    assert re.search(r'\.pal-mic\[aria-pressed="true"\] \{[^}]*box-shadow', bare)
    assert re.search(r"\.pal-stop \{ color: var\(--loss\); border-color: var\(--loss\); \}", bare), "Stop stays plainly a danger control"
    assert re.search(r"#answer:empty \{ display: none; \}", bare)
    assert re.search(r'\.ask-panel\[data-account="practice"\] \.ask-account \{ color: var\(--practice\); border-color: var\(--practice\); \}', bare), "the practice colour repeats what the words say"
    assert re.search(r'\.ask-fact dd\[data-tone="pos"\] \{ color: var\(--profit\); \}', bare) and re.search(r'\.ask-fact dd\[data-tone="neg"\] \{ color: var\(--loss\); \}', bare)
    assert ".pal-step-title:focus-visible" in bare and ".ask-panel:focus-visible" in bare
    assert re.search(r"a:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible, main:focus-visible \{ outline: 2px solid var\(--accent\)", css), "every link, button and box of the dialog and the panel has the shell's focus ring"
    assert "overflow-wrap: anywhere" in bare and "white-space: nowrap" not in bare, "a long name or sentence wraps"
    # every class the two files write has a rule, or is one of the shell's own
    used = set(re.findall(r'class="((?:pal|ask)-[a-z-]+(?: (?:pal|ask)-[a-z-]+)*)', _src(PALETTE) + _src(PANEL)))
    for cls in sorted({c for group in used for c in group.split()} - {"ask-items", "ask-replay", "ask-body"}):
        assert "." + cls in bare, cls


def test_the_research_page_reads_the_size_address_once_and_asks_nothing():
    research = _src(NEXT / "pages" / "research.js")
    assert research.count("takeSize();") == 1 and research.count("function takeSize()") == 1
    block = research[research.index("function takeSize()"):research.index("function render(el)")]
    assert 'if (a.page !== "research" || typeof a.params.size !== "string") return;' in block and 'if (k !== "size") rest[k] = a.params[k];' in block
    assert 'deps.Address.replace("research", rest, deps.history)' in block and "if (deps.Tools.symbol(sym) !== sym || !tools.fill(sym)) return;" in block
    assert block.index("deps.Address.replace(") < block.index("tools.fill(sym)"), "the parameter leaves the address whether or not it could be used"
    assert "Research." not in block and "askSize" not in block and ".click(" not in block, "nothing is asked: the button still has to be pressed"
    tools = _src(NEXT / "pages" / "research-tools.js")
    assert "fill: fill, focus: focus}" in tools and tools.count("function fill(symbol)") == 1
    fill = tools[tools.index("function fill(symbol)"):tools.index("function start()")]
    assert "askSize" not in fill and "read(" not in fill
