"""The practice account's sections of the new laptop dashboard (stage 9b, part 1, task 6): what their source may and may not hold. The behaviour is proved by the page harness
(tests/next_practice_page_harness.js, run from tests/test_next_practice.py) and the engine's side by tests/test_next_practice_safety.py; these checks read the files themselves,
so a later edit cannot quietly give the page another way out: no sending call of its own, no Live service, no engine address, no browser confirm box, no timer that could repeat
a send, and one place where a request leaves."""
import re
from pathlib import Path

NEXT = Path(__file__).parent.parent / "trading_agent" / "ui" / "next"
PAGE = NEXT / "pages" / "practice.js"
CSS = NEXT / "styles" / "practice.css"
PORTFOLIO = NEXT / "pages" / "portfolio.js"
SENDS = ["order", "cancel", "close", "stop", "sellPreview", "sell", "copyGroww", "resetToGroww", "reset"]
READS = ["lookup", "size"]


def _src():
    return PAGE.read_text(encoding="utf-8")


def _code(text):
    """The source without its comments."""
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    return "\n".join(re.sub(r"(^|\s)//.*$", r"\1", line) for line in text.splitlines())


def _block(src):
    m = re.search(r"//#region registration\n(.*?)//#endregion registration", src, flags=re.S)
    assert m and src.count("//#region registration") == 1 and src.count("//#endregion registration") == 1
    return m.group(1), src.replace(m.group(0), "")


def test_the_practice_page_names_no_sending_call_no_live_service_no_address_and_no_browser_confirm_box():
    src = _src()   # comments included: none of these may stand in the file at all
    for banned in ("Api.post", "Api.get", "Api.", ".post(", "settingsPost", "practicePost", "practiceGet", "replayPost", "replayGet", "fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket",
                   "EventSource", "window.confirm", "window.alert", "window.prompt", "/api/", "/demo", "/replay", "localStorage", "sessionStorage", "document.cookie", "indexedDB",
                   "<form", ".submit(", "import(", "eval(", "new Function"):
        assert banned not in src, banned
    assert not re.search(r"(?<![\w.])(?:confirm|alert|prompt)\s*\(", _code(src)), "no browser box under any spelling"
    for service in ("ApprovalsService", "SettingsService", "PortfolioService", "HealthService", "ReplayService", "DealsService", "ResearchService", "StrategyService", "ScreenerService", "MarketService",
                    "IDEV.Api", '"Api"'):
        assert service not in src, service
    assert sorted(set(re.findall(r"\b(\w+Service)\b", src))) == ["PracticeService"], "the one service this file is handed is the practice one"
    assert "Paper trading only" not in src and "paper trading only" not in src.lower()


def test_outside_its_registration_block_the_practice_page_never_names_the_window_and_inside_it_finds_only_its_own_parts():
    block, outside = _block(_src())
    assert not re.search(r"\bwindow\b|\bdocument\b|\bIDEV\b|\bglobalThis\b|\bself\b|\brequire\b|\bmodule\b|\bnavigator\b|\blocation\b|\bhistory\b", _code(outside))
    # (stage 9b, part 2, task 7) the block also finds the address script, for the hand-off that fills the order form
    assert sorted(set(re.findall(r"window\.IDEV\.(\w+)", block))) == ["Address", "App", "ConfirmationDialog", "PracticeModel", "PracticePage", "PracticeService"]
    assert 'var NEEDED = ["App", "PracticeService", "PracticeModel", "ConfirmationDialog", "Section", "MetricCard", "Format", "Address", "ToolsModel"];' in block
    assert block.count("now: function () { return Date.now(); },") == 1 and _src().count("Date.now") == 1 and "new Date" not in _src(), "the clock is handed over in one place"
    # what the page is handed from the shell: the shared practice read, the shell's view of the stop, the dialog; no function that sends and no Live read
    assert sorted(set(re.findall(r"\bApp\.(\w+)\(", block))) == ["onShellView", "practiceState", "shellView"]
    assert sorted(set(re.findall(r"parts\.Dialog\.(\w+)\(", block))) == ["cancelOpen", "open"]
    # (task 7) two more things are handed over, both about this page's own address: its text, and one way to write it with no page change. Each is one line of the block.
    assert sorted(set(re.findall(r"\bdeps\.(\w+)", outside))) == ["Model", "Practice", "address", "ask", "cancelAsk", "now", "onShellView", "readPractice", "setAddress", "shellView"]
    assert block.count("address: function () { return String(window.location.hash); },") == 1 and block.count("window.location") == 1
    assert block.count('setAddress: function (params) { return parts.Address.replace("portfolio", params, window.history); }') == 1 and block.count("window.history") == 1
    assert sorted(set(re.findall(r"parts\.Address\.(\w+)\(", block))) == ["replace"], "the address is rewritten in place (no page change), and only for the Portfolio page"
    assert "function orders() { var made = make(); return made ? made.orders : null; }" in block, "the order path for a recommendation card is the same object make() makes"


def test_a_request_leaves_the_practice_page_in_one_place_and_only_through_the_practice_service():
    code = _code(_src())
    called = re.findall(r"\bPractice\.(\w+)\(", code)
    assert sorted(set(called)) == sorted(SENDS + READS), "the nine sends and the two reads, and no other call on the service (the state is the shell's shared read)"
    assert {k: called.count(k) for k in SENDS} == {"order": 2, "cancel": 1, "close": 1, "stop": 1, "sellPreview": 1, "sell": 1, "copyGroww": 2, "resetToGroww": 1, "reset": 1}, \
        "one call for each send, and a second for the two the engine may ask a second question about"
    # (task 6) the form's order and a recommendation card's order are one path: both build their spec in orderSpec, which holds the two order calls, and hand it to send()
    assert code.count("function orderSpec(snap, found, section, fk, after) {") == 1 and len(re.findall(r"\borderSpec\(", code)) == 3 and code.count("send(o.spec);") == 2
    spec = code[code.index("function orderSpec("):code.index("function placeOrder()")]
    assert spec.count("Practice.order(") == 2 and spec.count("Model.confirmOrder(built.body, found)") == 1 and spec.count("Model.confirmFilter(built.body, failure)") == 1
    assert "var built = Model.order(snap, {lookup: found});" in spec and "var again = Model.order(snap, {lookup: found, override: true});" in spec, "the request is the model's, from a draft, both times"
    card = code[code.index("function placeFrom(key, body) {"):code.index("function ordersView()")]
    assert "Practice." not in card and "deps." not in card and card.count("orderSpec(") == 1 and card.count("send(") == 1, "a card's order calls nothing of its own"
    assert 'amount: b.notional, shares: "", priceType: "market"' in card, "a card's order is a market order for the engine's own amount, and nothing else"
    for name in SENDS:   # a send is never called where it stands: it is handed to send() as the one request of a spec
        assert len(re.findall(r"call: function \(\) \{ return Practice\." + name + r"\(", code)) == called.count(name), name
    assert not re.search(r"\bPractice\s*\[", code) and code.count("deps.Practice") == 1, "the service is not looked into or passed on"
    # the one place a request goes out, and the mark that holds every other back
    assert code.count("p = Promise.resolve(s.call());") == 1 and len(re.findall(r"\.call\(\)", code)) == 1
    assert code.count("mark.out = {fk: s.fk, owner: me};") == 1 and len(re.findall(r"mark\.out = (?!null)", code)) == 1
    assert "if (!alive || locked() || (stoppable(spec.action) && stopped())) return;" in code and re.search(r"function go\(s\) \{\s*if \(!mine\(\)\) return;\s*if \(mark\.out !== null\) \{ results\[s\.section\] = [^\n]*drawAll\(\); return; \}\s*mark\.out = ", code)
    assert "function locked() { return mark.out !== null || dialog; }" in code
    # nothing can repeat a send by itself: no timer, no loop around the request, no word for it
    assert not re.search(r"\bsetTimeout\b|\bsetInterval\b|\brequestAnimationFrame\b|\brequestIdleCallback\b|\bretry\b|\bresend\b|\bwhile\s*\(", code, flags=re.I)
    assert "Try again" not in _src() and "data-retry" not in _src() and "retry:" not in code, "the page's own button for a failed READ says Read again, and its sections have no retry button"
    # the account is read again through the shell's shared read alone
    assert sorted(set(re.findall(r"reload\((\{[^}]*\})?\)", code))) == ["", "{fresh: true}", "{maxAgeMs: POLL_MAX_AGE_MS}"]


def test_every_confirmation_is_the_models_and_goes_through_the_shells_dialog_with_no_typed_word():
    code = _code(_src())
    assert code.count("deps.ask(") == 1 and code.count("deps.cancelAsk(") == 1
    confirms = re.findall(r"confirm: ([^,]+?)(?:,| call)", code)
    assert sorted(set(c.split("(")[0] for c in confirms)) == ["Model.confirmClose", "Model.confirmCopyAgain", "Model.confirmFilter", "Model.confirmOrder", "Model.confirmReset",
                                                              "Model.confirmResetGroww", "Model.confirmSell", "conf", "null"]
    assert "var conf = Model.confirmCopy(state);" in code
    assert not re.search(r"\btyped\s*:", code), "no confirmation of this page asks for a typed word"
    assert sorted(set(re.findall(r"Model\.outcome\(\"(\w+)\"", code))) == ["cancel", "close", "copy", "order", "reset", "resetGroww", "sell", "stop"], "every result is the model's outcome"
    assert "Model.STOPPED_ACTIONS.indexOf(action) >= 0" in code and code.count("STOPPED_ACTIONS") == 1, "which sends are off while stopped comes from the model's one list"
    assert 'role="status"' in code and 'role="alert"' in code


def test_the_practice_page_escapes_what_it_draws_and_sets_markup_in_four_known_places():
    code = _code(_src())
    assert len(re.findall(r"\.innerHTML = ", code)) == 3 and "outerHTML" not in code and "insertAdjacentHTML" not in code and "document.write" not in code
    assert "lastHtml[name] = html; el.innerHTML = html;" in code and "p.innerHTML = html;" in code and "el.innerHTML = '<div class=\"pr-page\">'" in code
    assert 'function esc(v) { return F.esc(F.shown(v)); }' in code and 'function raw(v) { return F.esc(typeof v === "string" ? v : ""); }' in code
    # no engine value is joined into markup without passing through esc or raw: every `+ name.field +` between tags is one of the page's own fixed keys
    loose = re.findall(r"\+ (?:r|o|d|v|s|t|look|size|row|out|a|e)\.[\w.]+ \+", code)
    assert sorted(set(loose)) == ["+ o.act +", "+ r.symbol +", "+ row.shares +", "+ row.symbol +"], loose
    assert 'field("pr-sp-shares", "Shares of " + row.symbol + " to sell (you hold " + row.shares + ")"' in code, "(those two are a label's text, which field() escapes)"
    assert set(re.findall(r'"[\w:]*" \+ r\.symbol \+ "[\w:]*"', code)) == {'"pos:" + r.symbol + ":sell"', '"pos:" + r.symbol + ":stop"', '"pos:" + r.symbol + ":close"'}, "(and that one is a control's key, which button() escapes)"
    assert "data-fk=\"' + esc(o.fk) + '\"'" in code and "<label for=\"' + id + '\">' + esc(label) + \"</label>\"" in code


def test_the_practice_styles_use_tokens_only_and_every_control_is_thumb_sized_with_a_visible_focus():
    css = CSS.read_text(encoding="utf-8")
    bare = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    assert not re.search(r"#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|gradient|blur|url\(|@import|!important(?!; \})", bare.replace("display: none !important;", "")), "tokens only"
    assert set(re.findall(r"var\(--([\w-]+)\)", bare)) <= {"accent", "action", "action-hover", "on-action", "edge", "edge-strong", "loss", "profit", "warning", "muted", "text", "panel", "panel-2",
                                                            "radius", "radius-sm", "mono", "fs-1", "fs-2", "fs-3"}
    for rule in (r"\.pr-segbtn \{[^}]*min-height: 44px", r"\.pr-primary \{[^}]*min-height: 44px", r"\.pr-field input\[type=\"text\"\], \.pr-field select \{[^}]*min-height: 44px",
                 r"\.pr-check \{[^}]*min-height: 44px", r"\.pr-sym \{[^}]*min-height: 44px"):
        assert re.search(rule, bare), rule
    assert re.search(r"\.pr-field input:focus-visible, \.pr-field select:focus-visible, \.pr-segbtn:focus-visible, \.pr-primary:focus-visible, \.pr-sym:focus-visible \{ outline: 2px solid var\(--accent\)", bare)
    assert re.search(r'\.pr-segbtn\[aria-pressed="true"\] \{[^}]*font-weight: 600[^}]*box-shadow', bare) and '.pr-segbtn[aria-pressed="true"]::before' in bare, "pressed is a tick, bold and an underline, not a colour alone"
    assert re.search(r"\.pr-danger:not\(:disabled\) \{ color: var\(--loss\); border-color: var\(--loss\); \}", bare)
    assert re.search(r"@media \(max-width: 640px\) \{.*\.pr-table td::before \{ content: attr\(data-label\)", bare, flags=re.S), "narrow: a table becomes cards, each cell with its column's name"
    assert re.search(r"@media \(max-width: 900px\)", bare)
    # the other buttons of the page are the shell's .ov-button, already 44 px high with a focus ring
    pages = (NEXT / "styles" / "pages.css").read_text(encoding="utf-8")
    assert re.search(r"\.ov-button \{ min-height: 44px; min-width: 44px;", pages) and ".ov-button:focus-visible" in pages
    assert 'cls: "pr-primary"' in _src() and 'cls: "pr-segbtn"' in _src() and "class=\"' + (o.cls || \"ov-button\") + '\"" in _src(), "every button of the page is one of those three kinds"


def test_the_shell_loads_the_practice_page_and_its_styles_in_order_and_portfolio_is_its_only_home():
    html = (NEXT / "index.html").read_text(encoding="utf-8")
    styles = re.findall(r'<link rel="stylesheet" href="/next/static/styles/([\w-]+\.css)">', html)
    assert styles == ["tokens.css", "layout.css", "components.css", "tables.css", "charts.css", "pages.css", "research.css", "deals.css", "strategy.css", "replay.css", "screener.css", "health.css",
                      "settings.css", "practice.css"], "the pinned style order, practice.css last"
    assert sorted(styles) == sorted(f.name for f in (NEXT / "styles").glob("*.css")), "every stylesheet in the folder is loaded, and no other"
    assert html.count('src="/next/static/pages/practice.js"') == 1 and html.count('href="/next/static/styles/practice.css"') == 1

    def at(name):
        return html.index('src="/next/static/' + name + '"')
    for before in ("components/format.js", "components/metric-card.js", "components/confirmation-dialog.js", "components/section.js", "services/api-client.js", "services/practice-service.js", "app.js",
                   "pages/practice-model.js"):
        assert at(before) < at("pages/practice.js"), before
    assert at("pages/practice-model.js") < at("pages/practice.js") < at("pages/deals-model.js")
    # the Portfolio page finds the sections when it is drawn (so the order of the two files does not matter), and is the only file that does
    users = sorted(f.relative_to(NEXT).as_posix() for f in NEXT.rglob("*.js") if "PracticePage" in f.read_text(encoding="utf-8"))
    # (stage 9b, part 2, task 6) the AI research page asks for the order path alone (never the sections), once, in its registration, for the paper button of a card
    assert users == ["pages/portfolio.js", "pages/practice.js", "pages/research.js"]
    research = (NEXT / "pages" / "research.js").read_text(encoding="utf-8")
    assert research.count("paper: function () { return I.PracticePage ? I.PracticePage.orders() : null; }") == 1 and research.count("PracticePage") == 2 and "PracticePage.make" not in research
    pf = PORTFOLIO.read_text(encoding="utf-8")
    assert pf.count("account: function () { return I.App.account(); }, practice: function () { return I.PracticePage ? I.PracticePage.make() : null; }") == 1 and pf.count("PracticePage") == 2
    assert pf.count('practiceView = typeof deps.account === "function" && deps.account() === PRACTICE;') == 1 and pf.count("if (practiceView) return renderPractice(el);") == 1
    for banned in ("PracticeService", "PracticeModel", "practicePost", "practiceGet", "/demo"):
        assert banned not in pf, banned
    app = (NEXT / "app.js").read_text(encoding="utf-8")
    assert app.count('portfolio: "mixed"') == 1 and len(re.findall(r': "mixed"', app)) == 4 and re.findall(r'\{id: "(\w+)", label: ', app) == ["overview", "portfolio", "deals", "research", "strategy", "replay", "screener", "health", "gallery"], \
        "four mixed pages since task 7 (Overview, Portfolio, Deals and orders, AI research), and still eight destinations (and the hidden gallery)"
    assert "PracticePage" not in app


# ---- stage 9b, part 2: the hand-off that fills the order form (task 7) and the order path a recommendation card uses (task 6) ----------------
def test_a_hand_off_is_read_once_through_the_tools_model_and_can_only_fill_the_form():
    code = _code(_src())
    assert code.count("function takeHandoff() {") == 1 and len(re.findall(r"\btakeHandoff\(", code)) == 2, "read in one place, when the sections are drawn"
    assert code.count("var handed = takeHandoff();\n      fillFrom(handed);") == 1 and len(re.findall(r"\bfillFrom\(", code)) == 2
    take = code[code.index("function takeHandoff() {"):code.index("function fillFrom(h) {")]
    fill = code[code.index("function fillFrom(h) {"):code.index("function start(changed) {")]
    assert code.count("deps.address(") == 1 and code.count("deps.setAddress(") == 1 and "deps.address()" in take and "deps.setAddress(rest)" in take
    assert 'var HANDOFF_KEYS = ["buy", "sell", "shares"];' in code and take.count("HANDOFF_KEYS") == 1, "exactly the three parameters leave the address; every other one is written back"
    assert "return Tools.readHandoff(params);" in take and code.count("Tools.readHandoff(") == 1, "what may be filled is the tools model's rule, not this file's"
    # filling touches the draft and the note and nothing else: no request, no look-up, no size, no send, no press
    for banned in ("Practice.", "send(", "lookUp(", "suggestSize(", "placeOrder(", "reload(", "press(", "deps.ask"):
        assert banned not in take and banned not in fill, banned
    assert sorted(set(re.findall(r"\bdraft\.(\w+) =", fill))) == ["mode", "side", "size", "symbol"] and "filled = note;" in fill and "Tools.filledNote(h)" in fill
    assert "esc(filled)" in code and 'role="status" data-pr-filled' in code, "the note is escaped and announced"
    css = CSS.read_text(encoding="utf-8")
    assert ".pr-filled {" in css and ".pr-filled:empty { display: none; }" in css


def test_the_order_path_without_sections_is_the_same_object_and_draws_nothing_of_its_own():
    code = _code(_src())
    assert code.count("return {render: render, leave: teardown, orders: {start: start, stop: teardown, place: placeFrom, view: ordersView}};") == 1
    start = code[code.index("function start(changed) {"):code.index("function render(el) {")]
    assert "teardown();" in start and "root = null;" in start and "innerHTML" not in start and "addEventListener" not in start, "no markup and no listener: the page that uses it draws"
    assert "mark.subs.push(me);" in start, "it follows the same mark as the sections, so one practice request is out at a time across both"
    assert code.count("if (outside !== null) {") == 1 and "outside = null" in code[code.index("function teardown() {"):code.index("function takeHandoff() {")], "leaving ends it"
    view = code[code.index("function ordersView() {"):code.index("function closePosition(sym) {")]
    assert 'off: off("order")' in view and "stopped: stopped()" in view and "locked: locked()" in view, "what the card's button may do is this file's own rule (stopped, one at a time)"
