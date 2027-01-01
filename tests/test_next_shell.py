"""The /next shell: the allow-listed static route, the page markup, the old pages untouched, and the hash router
through a Node harness (no browser, no DOM)."""
import http.client
import json
import re
import shutil
import subprocess
import threading
from pathlib import Path

import pytest

from trading_agent import ui
from trading_agent.broker import LocalPaperBroker
from trading_agent.quiver import _norm_congress, filter_by_investor
from trading_agent.ui import App, make_server

from .test_ui import _get as _json_get, two_pages  # noqa: F401  (fixture)

ROOT = Path(__file__).resolve().parents[1]
NEXT = ROOT / "trading_agent" / "ui" / "next"
# paths that name a real .css/.js/.html file: outside the folder, or inside it but not as an allow-list key
OUTSIDE = ("/next/static/../nocturne.css", "/next/static/../index.html", "/next/static/../../ui/screener.html",
           "/next/static/" + str(ROOT / "trading_agent/ui/index.html"),
           "/next/static/" + str(ROOT / "trading_agent/ui/next/app.js"))


@pytest.fixture
def shell_server(settings, sample_rows):
    """A small dashboard served over HTTP (the same construction as the `server` fixture in test_ui.py)."""
    trades = filter_by_investor([_norm_congress(r) for r in sample_rows], "Nancy Pelosi")
    broker = LocalPaperBroker(settings.state_dir / "pb.json", starting_cash=80_000, price_fn=lambda s: 100.0, currency="USD")
    app = App(settings, broker=broker, demo_trades=trades, dotenv=settings.state_dir / ".env")
    srv = make_server(app, "127.0.0.1", 0)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield srv.server_address[1]
    srv.shutdown()
    srv.server_close()


def _get(port, path, host=None):
    """A raw GET: the path is sent exactly as given (no client-side normalising). Returns (status, headers, body)."""
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
    try:
        c.putrequest("GET", path, skip_host=host is not None)
        if host is not None:
            c.putheader("Host", host)
        c.endheaders()
        r = c.getresponse()
        return r.status, r, r.read().decode("utf-8", "replace")
    finally:
        c.close()


def test_next_file_serves_only_the_next_folder():
    assert ui.next_file("/next")[1].startswith("text/html")
    assert ui.next_file("/next/")[0].name == "index.html"
    assert ui.next_file("/next/static/styles/tokens.css")[1].startswith("text/css")
    assert ui.next_file("/next/static/app.js")[1].startswith("text/javascript")
    assert ui.next_file("/next/static/app.js")[0].parent == NEXT
    for bad in ("/next/static/../ui.py", "/next/static/..%2f..%2fconfig.py", "/next/static/%2e%2e/ui.py",
                "/next/static/.env", "/next/static/styles/.hidden.css", "/next/static/styles\\tokens.css",
                "/next/static/nope.css", "/next/static/app.py", "/next/static/APP.JS", "/next/static/app.js\0.py",
                "/next/static/styles/", "/next/static/styles", "/next/static/", "/next/static", "//next/static/app.js",
                "/next//static/app.js", "/next/static//app.js", "/next/static/./app.js", "/nextish", "/next/other",
                "/next/static/" + "a" * 5000, "", "/", "/static/app.js", *OUTSIDE):
        assert ui.next_file(bad) is None, bad


def test_next_file_allow_list_holds_only_real_css_js_html_files():
    allowed = {p for p in ("/next/static/app.js", "/next/static/index.html", "/next/static/styles/layout.css",
                           "/next/static/styles/tokens.css") if ui.next_file(p)}
    assert len(allowed) == 4
    for f in NEXT.rglob("*"):
        if f.is_file():
            rel = "/next/static/" + f.relative_to(NEXT).as_posix()
            assert (ui.next_file(rel) is not None) == (f.suffix in (".css", ".js", ".html")), rel


def test_the_shell_page_names_all_eight_destinations(shell_server):
    status, r, body = _get(shell_server, "/next")
    assert status == 200 and 'data-shell="idev25"' in body
    assert r.getheader("Content-Type") == "text/html; charset=utf-8"
    for script in ("app.js", "styles/tokens.css", "styles/layout.css"):
        assert f"/next/static/{script}" in body
    for tag in ("<nav", "<header", "<main", "<h1", "<button"):
        assert tag in body
    assert "http://" not in body and "https://" not in body
    for d in ("overview", "portfolio", "deals", "research", "strategy", "replay", "screener", "health"):
        assert d in (NEXT / "app.js").read_text(encoding="utf-8")
    assert _get(shell_server, "/next/")[0] == 200


def test_next_files_get_the_security_headers_the_host_check_and_a_404_for_the_rest(shell_server):
    for path, ctype in (("/next", "text/html"), ("/next/static/app.js", "text/javascript"),
                        ("/next/static/styles/tokens.css", "text/css")):
        status, r, _ = _get(shell_server, path)
        assert status == 200 and r.getheader("Content-Type").startswith(ctype)
        assert r.getheader("X-Content-Type-Options") == "nosniff" and r.getheader("X-Frame-Options") == "DENY"
        assert r.getheader("Referrer-Policy") == "same-origin" and r.getheader("Cache-Control") == "no-cache"
        assert _get(shell_server, path, host="evil.example")[0] == 421
    for bad in ("/next/static/../ui.py", "/next/static/..%2f..%2fconfig.py", "/next/static/%2e%2e/%2e%2e/pyproject.toml",
                "/next/static/.env", "/next/static/nope.css", "/next/static/styles/", "/nextish", "/next/static/app.js%00.py",
                "/next/static/" + "a" * 20000, "/next/static/styles%5ctokens.css", *OUTSIDE):
        status, r, body = _get(shell_server, bad)
        assert status in (404, 400, 414), (bad, status)
        assert "def " not in body and "[project]" not in body
        if status == 404:
            assert r.getheader("X-Content-Type-Options") == "nosniff"
    assert _get(shell_server, "/next/static/app.js?x=1")[0] == 200   # a query string is not part of the path


def test_the_old_pages_are_untouched(shell_server):
    for p in ("/", "/demo", "/replay", "/screener"):
        status, _, body = _get(shell_server, p)
        assert status == 200 and 'data-shell="idev25"' not in body, p
    assert _get(shell_server, "/static/nocturne.css")[0] == 200


def test_router_and_nav_in_node_harness():
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(Path(__file__).parent / "next_shell_harness.js")], capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 3


def test_the_stop_button_is_reachable_from_the_first_paint(shell_server):
    import re
    body = _get(shell_server, "/next")[2]
    tag = re.search(r'<button[^>]*id="stop"[^>]*>', body).group(0)
    assert "disabled" not in tag and "arrives" not in tag    # stopping must always be reachable, even before the state loads
    assert 'type="button"' in tag
    assert re.search(r'<div id="mode"', body)                 # the mode banner (a role=status block) goes here


def test_the_replay_context_badge_has_its_own_place_after_the_mode_and_the_stop_button_is_unchanged(shell_server):
    import re
    body = _get(shell_server, "/next")[2]
    assert body.count('id="context"') == 1
    mode = re.search(r'<div id="mode">.*?</div>', body, flags=re.S).group(0)
    assert 'id="context"' not in mode, "the Replay badge is never inside the engine's mode badge"
    assert body.index('id="mode"') < body.index('id="context"') < body.index('id="market"')
    assert re.search(r'<div class="head-left">.*id="context".*</div>\s*<div class="head-right">', body, flags=re.S)
    assert re.search(r'<button id="stop" type="button">Stop</button>', body), "the Stop button's tag is exactly as it was"
    assert "Paper trading only" not in body


def test_the_replay_edge_and_badge_are_styled_by_the_replay_token_only():
    import re
    css = (Path(__file__).parent.parent / "trading_agent/ui/next/styles/layout.css").read_text(encoding="utf-8")
    assert re.search(r'\.shell\[data-context="replay"\]\s+\.content\s*\{[^}]*border-left:\s*4px solid var\(--replay\)', css)
    assert re.search(r'\.context-badge[^{]*\{[^}]*color:\s*var\(--replay\)', css)
    assert not re.search(r"#[0-9a-fA-F]{6}", css.split("context-badge")[1].split("}")[0]), "no hard-coded colour in the badge rule"


def test_the_search_button_is_enabled_and_opens_the_dialog_and_the_shell_script_wires_none_of_it(shell_server):
    """Stage 9b, part 3, task 5. Until then this test held the button disabled ('Search arrives in a later step', no shortcut named). Now the button is a real one that says
    what it opens and which keys do the same; the page holds one place for the answer; and the shell script itself still wires no search: the dialog's own file does."""
    import re
    body = _get(shell_server, "/next")[2]
    tag = re.search(r'<button[^>]*id="search"[^>]*>', body).group(0)
    assert not re.search(r"\bdisabled\b", tag) and "title=" not in tag and 'type="button"' in tag
    assert 'aria-haspopup="dialog"' in tag and 'aria-keyshortcuts="Control+K Meta+K"' in tag
    assert re.search(r'<button[^>]*id="search"[^>]*>Search a share or page, or ask</button>', body) and "investor" not in body and "later step" not in body
    assert body.count('id="search"') == 1 and body.count('<div id="answer" aria-live="polite"></div>') == 1 and body.count('id="answer"') == 1
    assert body.index("</header>") < body.index('id="answer"') < body.index('id="banner"') < body.index('<main id="page"'), "the answer is drawn under the header, above the page"
    assert "search" not in (NEXT / "app.js").read_text(encoding="utf-8").lower().replace("research", "")   # the shell script wires no search
    palette = (NEXT / "pages" / "palette.js").read_text(encoding="utf-8")
    assert palette.count('document.getElementById("search")') == 2 and "b.addEventListener(\"click\", onButton)" in palette and 'doc.addEventListener("keydown", onDocKey)' in palette
    assert 'e.key.toLowerCase() === "k"' in palette and "e.ctrlKey === true || e.metaKey === true" in palette
    css = (NEXT / "styles" / "layout.css").read_text(encoding="utf-8")
    assert "#search:disabled" not in css, "the button has no disabled look any more"


def test_more_is_one_labelled_button_after_the_pages_and_says_what_it_opens(shell_server):
    import re
    body = _get(shell_server, "/next")[2]
    tag = re.search(r'<button id="nav-more"[^>]*>', body).group(0)
    assert 'type="button"' in tag and 'aria-expanded="false"' in tag and 'aria-controls="navlist"' in tag
    assert body.count('id="nav-more"') == 1 and body.index('id="navlist"') < body.index('id="nav-more"') < body.index("</nav>")


def test_the_first_focusable_thing_is_a_skip_link_to_the_page(shell_server):
    import re
    body = _get(shell_server, "/next")[2]
    after = body[body.index("<body"):]
    first = re.search(r"<(a|button|input|select|textarea)\b[^>]*>(.*?)</\1>", after, re.S)
    assert first.group(1) == "a" and 'href="#page"' in first.group(0) and 'class="skip-link"' in first.group(0) and first.group(2).strip() == "Skip to content"
    assert re.search(r'<main id="page"', body)
    css = (NEXT / "styles" / "layout.css").read_text(encoding="utf-8")
    assert re.search(r"\.skip-link:focus[^{]*\{[^}]*(transform: none|left: 16px|top: 8px)", css)   # visible on focus
    assert "preventDefault" in (NEXT / "app.js").read_text(encoding="utf-8")   # "#page" is not a route: the click must not become a page change


def test_the_shell_loads_the_api_client_and_the_gallery_in_order(shell_server):
    body = _get(shell_server, "/next")[2]
    order = ["components/format.js", "components/toast.js", "components/chart-panel.js", "services/service-util.js", "services/api-client.js", "services/portfolio-service.js",
             "services/market-service.js", "services/approvals-service.js", "services/deals-service.js", "services/research-service.js", "services/strategy-service.js", "services/replay-service.js", "services/screener-service.js", "services/health-service.js", "services/settings-service.js", "services/practice-service.js", "services/ask-service.js",
             "state/loader.js", "state/last-visit.js", "state/address.js", "app.js", "pages/permission.js", "pages/overview-model.js", "pages/overview.js", "pages/approvals-model.js", "pages/practice-model.js", "pages/tools-model.js", "pages/ask-model.js", "pages/voice.js", "pages/ask-panel.js", "pages/palette.js", "pages/practice.js", "pages/deals.js", "pages/research-model.js", "pages/stock-model.js", "pages/research-stock.js", "pages/research-tools.js", "pages/research.js", "pages/strategy-model.js", "pages/strategy-backtest-model.js", "pages/strategy-tools-model.js", "pages/strategy-results.js", "pages/strategy-run-model.js", "pages/strategy-run.js", "pages/strategy.js", "pages/replay-jobs.js", "pages/replay-model.js", "pages/replay-trial-model.js", "pages/replay-trial.js", "pages/replay.js", "pages/screener-model.js", "pages/screener-table.js", "pages/screener-drawer.js", "pages/screener.js", "pages/health-model.js", "pages/health-view.js", "pages/health.js", "pages/gallery.js"]
    pos = [body.index("/next/static/" + n) for n in order]
    assert pos == sorted(pos)
    for n in ("services/api-client.js", "pages/gallery.js"):
        status, r, text = _get(shell_server, "/next/static/" + n)
        assert status == 200 and r.getheader("Content-Type").startswith("text/javascript") and "IDEV" in text
    assert 'href="#gallery"' not in _get(shell_server, "/next/static/app.js")[2]   # the gallery is not in the nav


APPROVALS = "services/approvals-service.js"
APPROVAL_LITERALS = {"/api/approvals/review", "/api/approvals/approve", "/api/approvals/reject"}
POST_ALLOW = {"app.js": {"/api/kill-switch"}, "services/portfolio-service.js": {"/api/groww-report", "/api/groww/refresh"}, APPROVALS: APPROVAL_LITERALS}
# named nowhere under next/, comments included; "/api/approvals/" itself is allowed in the approvals service alone, and there only as one of its three literals
# spelled in any quote (or none): plain substrings, and "/api/order" counts whatever follows it unless that is a letter, digit, "_" or "-"
# (so "/api/orders" and "/api/order-x" are other names)
BANNED = ("/api/settings", "/api/approvals/budget", "/api/approvals/max-order", "/api/approvals/enable", "/api/approvals/state", "/api/dismiss", "/api/restore",
          "/api/ask", "/api/reset", "/api/practice/", "/api/order/", "/demo/api",
          "/api/backtest", "/api/factor-backtest", "/api/signal-lab", "/api/jobs", "/api/integration/run", "/api/digest/preview")
# Settings (stage 9, part C): seven of the banned names above are the seven sending addresses of the third frozen list. They may be written in two files only, the Api client
# (once, in the list) and the settings service (once each, in its seven calls); every rule about where and how is in the Settings section below. Nowhere else.
SETTINGS_PATHS = ["/api/settings", "/api/approvals/enable", "/api/approvals/budget", "/api/approvals/max-order", "/api/integration/run", "/api/digest/preview", "/api/reset"]
SETTINGS_SERVICE = "services/settings-service.js"
SETTINGS_FILES = ("services/api-client.js", SETTINGS_SERVICE)
BANNED_ORDER = re.compile(r"/api/order(?![A-Za-z0-9_\-])")
# Practice (stage 9b, part 1): nine sending addresses of the fourth frozen list. "/api/close" and "/api/stop" join the banned names, read like "/api/order" (whatever follows counts unless it is a
# letter, digit, "_" or "-"). The names of the nine ("/api/order", "/api/order/", "/api/close", "/api/stop", "/api/practice/", "/api/reset") may be written in two files only: the Api client (once
# each, in the list) and services/practice-service.js (only as `Api.practicePost("<one of the nine>", `); every rule about where and how is in the Practice section below. Nowhere else.
# "/api/dismiss", "/api/restore" and "/api/ask" stay banned in every file, and so does "/demo/api" (the client holds the prefix alone, once).
PRACTICE_PATHS = ["/api/order", "/api/order/cancel", "/api/close", "/api/stop", "/api/practice/sell-preview", "/api/practice/sell", "/api/practice/copy-groww", "/api/practice/reset-to-groww", "/api/reset"]
PRACTICE_SERVICE = "services/practice-service.js"
PRACTICE_FILES = ("services/api-client.js", PRACTICE_SERVICE)
PRACTICE_BANNED = ("/api/reset", "/api/practice/", "/api/order/")   # the plain names of BANNED that the nine are spelled with
BANNED_CLOSE = re.compile(r"/api/close(?![A-Za-z0-9_\-])")
BANNED_STOP = re.compile(r"/api/stop(?![A-Za-z0-9_\-])")
# Research (stage 9b, part 2): the two sending addresses of the fifth frozen list, the hiding of a recommendation and its undo. They stay in BANNED; two files may write them: the Api client
# (once each, in the list) and services/research-service.js (only as `Api.researchPost("<one of the two>", {index: index})`). Every rule about where and how is in the Research section below.
# "/api/ask" stays banned in every file.
RESEARCH_PATHS = ["/api/dismiss", "/api/restore"]
RESEARCH_SERVICE = "services/research-service.js"
RESEARCH_FILES = ("services/api-client.js", RESEARCH_SERVICE)
# Ask (stage 9b, part 3): the one sending address of the sixth frozen list, the engine's read-only question route. It stays in BANNED; ONE file may write it, the Api client, once, in the
# list. The question service names no address at all: it calls the client's question method, which takes none. Every rule about where and how is in the Ask section below.
ASK_PATHS = ["/api/ask"]
ASK_SERVICE = "services/ask-service.js"
ASK_FILES = ("services/api-client.js",)
# The research tools (stage 9c): the four sending addresses of the seventh frozen list, each the start of one research run. They stay banned; two files may write them: the Api client (once
# each, in the list) and services/strategy-service.js (only as `Api.toolPost("<one of the four>", choices)`). Every rule about where and how is in the Tools section below.
TOOL_PATHS = ["/api/screen", "/api/factor-backtest", "/api/signal-lab", "/api/backtest"]
TOOL_SERVICE = "services/strategy-service.js"
TOOL_FILES = ("services/api-client.js", TOOL_SERVICE)
# Stage 7 (the Strategy lab is read-only): the four research POSTs, the jobs list and the integration run (last five in BANNED) are named nowhere either. "/api/screen" counts whatever
# follows it unless that is a letter, digit, "_" or "-" (so "/api/screener" and "/api/screen-x" are other names). The paper accounts read
# ("/api/paper-accounts") is allowed in strategy-service.js and is the only new route.
BANNED_SCREEN = re.compile(r"/api/screen(?![A-Za-z0-9_\-])")
# a route built from pieces ("/api/" + "backtest", "/api" + "/jobs", "/api/${x}") cannot be read as a name, so "/api/" or "/api" ending a literal is refused
# on every line that is not a comment (the Api client's own comment explains its rule in words)
BANNED_JOIN = re.compile(r"/api/?(?=[\"'`]|\$\{)")


def _banned_in(text, rel=""):
    """The banned names in a file's text. The seven settings addresses are banned too, except in the two files that may name them (rules for those are in the Settings section)."""
    practice = rel in PRACTICE_FILES   # (what those two files may hold of the nine is checked by the Practice section, on the text left once the list or the exact calls are taken out)
    out = [b for b in BANNED if b in text and not (rel in SETTINGS_FILES and b in SETTINGS_PATHS) and not (practice and b in PRACTICE_BANNED)
           and not (rel in RESEARCH_FILES and b in RESEARCH_PATHS)   # (what those two files may hold of the two is checked by the Research section)
           and not (rel in TOOL_FILES and b in TOOL_PATHS)           # (what those two files may hold of the four is checked by the Tools section)
           and not (rel in ASK_FILES and b in ASK_PATHS)]            # (what the client may hold of the one is checked by the Ask section)
    out += [name for name, rule in (("/api/order", BANNED_ORDER), ("/api/close", BANNED_CLOSE), ("/api/stop", BANNED_STOP)) if not practice and rule.search(text)]
    out += ["/api/screen"] if rel not in TOOL_FILES and BANNED_SCREEN.search(text) else []
    if any(BANNED_JOIN.search(line) for line in text.split("\n") if not line.strip().startswith("//")):
        out.append("a route built from pieces")
    return out


# The one place the six POST paths may be written in services/api-client.js: a single frozen list, each path once, nothing else in it.
# Everywhere else in that file the paths (and "/api/approvals/") must not appear; this is the only allowed location for them.
API_CLIENT = "services/api-client.js"
POST_PATHS = ["/api/kill-switch", "/api/groww/refresh", "/api/groww-report", "/api/approvals/review", "/api/approvals/approve", "/api/approvals/reject"]
POST_LIST = re.compile(r"var POST_PATHS = Object\.freeze\(\[([^\]]*)\]\);")
LIST_BODY = re.compile(r'\s*"[^"\n]+"(\s*,\s*"[^"\n]+")*\s*')


SETTINGS_LIST = re.compile(r"var SETTINGS_POSTS = Object\.freeze\(\[([^\]]*)\]\);")
PRACTICE_LIST = re.compile(r"var PRACTICE_POSTS = Object\.freeze\(\[([^\]]*)\]\);")
PRACTICE_BASE_DEF = 'var PRACTICE_BASE = "/demo";'
PRACTICE_POST_DEF, PRACTICE_POST_EXPORT = "practicePost: function (path, body) {", "practicePost: base.practicePost"
PRACTICE_GET_DEF, PRACTICE_GET_EXPORT = "practiceGet: function (path) {", "practiceGet: base.practiceGet"
# each method checks its path on the line before it sends: the list (and the plain path rule) for a change, the plain path rule for a read
PRACTICE_GUARDS = ['function okPracticePost(p) { return typeof p === "string" && PRACTICE_POSTS.indexOf(p) >= 0; }',
                   'if (!okPracticePost(path) || !okPath(path)) return Promise.reject({status: 0, message: REFUSED, notSent: true});',
                   'if (!okPath(path)) return Promise.reject(fail(0, REFUSED));\n        return sendChecked(PRACTICE_BASE + path, {method: "GET", ']
PRACTICE_SENDS = ['return sendChecked(PRACTICE_BASE + path, {method: "POST", ', 'return sendChecked(PRACTICE_BASE + path, {method: "GET", ']   # the two lines that may use the prefix
RESEARCH_LIST = re.compile(r"var RESEARCH_POSTS = Object\.freeze\(\[([^\]]*)\]\);")
ASK_LIST = re.compile(r"var ASK_POSTS = Object\.freeze\(\[([^\]]*)\]\);")
TOOL_LIST = re.compile(r"var TOOL_POSTS = Object\.freeze\(\[([^\]]*)\]\);")
TOOL_POST_DEF, TOOL_POST_EXPORT = "toolPost: function (path, body) {", "toolPost: base.toolPost"
# the list check, the four tools' fields with their limits, the body builder and the method's whole body: each written once, exactly so
TOOL_GUARDS = ['function okToolPost(p) { return typeof p === "string" && TOOL_POSTS.indexOf(p) >= 0; }',
               'function wholeIn(v, lo, hi) { return typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi; }',
               'var TOOL_LISTS = ["NIFTY50", "NIFTY100", "NIFTY200", "NIFTY500", "NIFTYMIDCAP150", "NIFTYSMALLCAP250"];',
               'top: function (v) { return wholeIn(v, 5, 100); }', 'top: function (v) { return wholeIn(v, 3, 50); }', 'days: function (v) { return wholeIn(v, 30, 1500); }',
               'return [2, 4, 5, 9].indexOf(v) >= 0;', 'return [3, 5, 9].indexOf(v) >= 0;', 'return typeof v === "number" && isFinite(v) && v >= 0 && v <= 500;',
               'function toolBody(path, b) {\n    if (!plainBody(b)) return null;\n    var fields = TOOL_FIELDS[TOOL_POSTS.indexOf(path)], names = Object.keys(fields), out = {};\n'
               '    if (Reflect.ownKeys(b).length !== names.length) return null;\n    for (var i = 0; i < names.length; i++) {\n      if (!Object.prototype.hasOwnProperty.call(b, names[i])) return null;\n'
               '      var v = b[names[i]];\n      if (!fields[names[i]](v)) return null;\n      out[names[i]] = v;\n    }\n    return JSON.stringify(out);\n  }',
               'toolPost: function (path, body) {\n        if (!okToolPost(path) || !okPath(path)) return Promise.reject({status: 0, message: REFUSED, notSent: true});\n'
               '        var text = toolBody(path, body);\n        if (text === null) return Promise.reject({status: 0, message: TOOL_REFUSED, notSent: true});\n'
               '        return sendChecked(path, {method: "POST", headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: text});\n      },']
ASK_POST_DEF, ASK_POST_EXPORT = "askPost: function (text, ticker, practice) {", "askPost: base.askPost"
# the third and last line that may use the practice prefix (the other two are PRACTICE_SENDS), and the Live one beside it: the only two uses of the Ask list
ASK_PRACTICE_SEND = 'if (practice === true) return sendChecked(PRACTICE_BASE + ASK_POSTS[0], {method: "POST", '
ASK_LIVE_SEND = 'return sendChecked(ASK_POSTS[0], {method: "POST", '
ASK_SENT = 'headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: body});'
# the two limits, the body builder and the method's whole body: each written once, exactly so
ASK_GUARDS = ['var MAX_ASK = 300;',
              'var ASK_TICKER = /^[A-Z0-9&\\-][A-Z0-9&.\\-]{0,19}$/;',
              'function askBody(text, ticker) {\n    if (typeof text !== "string") return null;\n    var t = text.trim(), n = Array.from(t).length;\n    if (n < 1 || n > MAX_ASK) return null;\n'
              '    if (ticker === undefined || ticker === null) return JSON.stringify({text: t});\n    if (typeof ticker !== "string" || !ASK_TICKER.test(ticker)) return null;\n'
              '    return JSON.stringify({text: t, ticker: ticker});\n  }',
              'askPost: function (text, ticker, practice) {\n        var body = askBody(text, ticker);\n'
              '        if (body === null || (practice !== true && practice !== false)) return Promise.reject({status: 0, message: ASK_REFUSED, notSent: true});\n'
              '        ' + ASK_PRACTICE_SEND + ASK_SENT + '\n        ' + ASK_LIVE_SEND + ASK_SENT + '\n      },']
RESEARCH_POST_DEF, RESEARCH_POST_EXPORT = "researchPost: function (path, body) {", "researchPost: base.researchPost"
# the method's whole body, the list check and the one body it takes: each written once, exactly so
RESEARCH_GUARDS = ['function okResearchPost(p) { return typeof p === "string" && RESEARCH_POSTS.indexOf(p) >= 0; }',
                   'function indexOfBody(b) {\n    if (!plainBody(b)) return null;\n    var keys = Reflect.ownKeys(b);\n    if (keys.length !== 1 || keys[0] !== "index") return null;\n'
                   '    var i = b.index;\n    return typeof i === "number" && Number.isSafeInteger(i) && i >= 0 ? i : null;\n  }',
                   'researchPost: function (path, body) {\n        if (!okResearchPost(path) || !okPath(path)) return Promise.reject({status: 0, message: REFUSED, notSent: true});\n'
                   '        var index = indexOfBody(body);\n'
                   '        if (index === null) return Promise.reject({status: 0, message: "The request body must be one whole-number index.", notSent: true});\n'
                   '        return sendChecked(path, {method: "POST", headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: JSON.stringify({index: index})});\n      },']


def _no_ask_or_tools(text):
    """The client's text without the sixth and the seventh list (the other lists are taken out by the caller)."""
    return TOOL_LIST.sub("", ASK_LIST.sub("", text))


def _api_list_problems(text):
    """Returns (problems, rest): rest is the file text with the six-path list and the settings list taken out, which is what the other rules then read."""
    found = POST_LIST.findall(text)
    if len(found) != 1:
        return [f"{API_CLIENT}: needs exactly one `var POST_PATHS = Object.freeze([...]);` (found {len(found)})"], text
    body, rest, problems = found[0], POST_LIST.sub("", text), []
    if not LIST_BODY.fullmatch(body):
        problems.append(f"{API_CLIENT}: the POST_PATHS list holds something other than plain string literals")
    elif sorted(re.findall(r'"([^"]+)"', body)) != sorted(POST_PATHS):
        problems.append(f"{API_CLIENT}: the POST_PATHS list is not exactly the six allowed paths: {body.strip()}")
    problems += [f"{API_CLIENT}: names {lit} outside the POST_PATHS list" for lit in POST_PATHS if lit in rest]
    return problems + _settings_list_problems(text) + _practice_list_problems(text) + _research_list_problems(text) + _ask_list_problems(text) + _tool_list_problems(text), _no_ask_or_tools(RESEARCH_LIST.sub("", PRACTICE_LIST.sub("", SETTINGS_LIST.sub("", rest))))


def _settings_list_problems(api):
    """The third list: one frozen `SETTINGS_POSTS` of exactly the seven paths, written once, used only as `.indexOf(`, and the seven written nowhere else in the file."""
    found = SETTINGS_LIST.findall(api)
    if len(found) != 1 or api.count("var SETTINGS_POSTS") != 1:
        return [f"{API_CLIENT}: needs exactly one `var SETTINGS_POSTS = Object.freeze([...]);` (found {len(found)})"]
    problems = []
    if not LIST_BODY.fullmatch(found[0]):
        problems.append(f"{API_CLIENT}: the SETTINGS_POSTS list holds something other than plain string literals")
    elif sorted(re.findall(r'"([^"]+)"', found[0])) != sorted(SETTINGS_PATHS) or len(re.findall(r'"([^"]+)"', found[0])) != 7:
        problems.append(f"{API_CLIENT}: the SETTINGS_POSTS list is not exactly the seven allowed paths: {found[0].strip()}")
    rest = _no_ask_or_tools(RESEARCH_LIST.sub("", PRACTICE_LIST.sub("", SETTINGS_LIST.sub("", POST_LIST.sub("", api)))))   # (the reset address is in the practice list too: the two lists share that one path)
    for line in rest.split("\n"):
        if line.strip().startswith("//"):
            continue
        problems += [f"{API_CLIENT}: SETTINGS_POSTS used other than as .indexOf(" for m in re.finditer("SETTINGS_POSTS", line) if not line[m.end():].startswith(".indexOf(")]
    problems += [f"{API_CLIENT}: names {lit} outside the SETTINGS_POSTS list" for lit in SETTINGS_PATHS if lit in rest]
    for n, line in enumerate(rest.split("\n"), 1):   # the method is defined once and exported once, and held in no variable
        if not line.strip().startswith("//") and "settingsPost" in line.replace("settingsPost: function (path, body) {", "").replace("settingsPost: base.settingsPost", ""):
            problems.append(f"{API_CLIENT}:{n}: settingsPost is used other than as its definition and its export")
    if rest.count("settingsPost: function (path, body) {") != 1 or rest.count("settingsPost: base.settingsPost") != 1:
        problems.append(f"{API_CLIENT}: settingsPost must be defined once and exported once")
    return problems


def _practice_list_problems(api):
    """The fourth list: one frozen `PRACTICE_POSTS` of exactly the nine paths, written once, used only as `.indexOf(`, and the nine written nowhere else in the file; the two methods defined
    once and exported once; the prefix written once, as one constant, and used on exactly two lines (one in each method)."""
    found = PRACTICE_LIST.findall(api)
    if len(found) != 1 or api.count("var PRACTICE_POSTS") != 1:
        return [f"{API_CLIENT}: needs exactly one `var PRACTICE_POSTS = Object.freeze([...]);` (found {len(found)})"]
    problems = []
    if not LIST_BODY.fullmatch(found[0]):
        problems.append(f"{API_CLIENT}: the PRACTICE_POSTS list holds something other than plain string literals")
    elif sorted(re.findall(r'"([^"]+)"', found[0])) != sorted(PRACTICE_PATHS) or len(re.findall(r'"([^"]+)"', found[0])) != 9:
        problems.append(f"{API_CLIENT}: the PRACTICE_POSTS list is not exactly the nine allowed paths: {found[0].strip()}")
    rest = _no_ask_or_tools(RESEARCH_LIST.sub("", PRACTICE_LIST.sub("", SETTINGS_LIST.sub("", POST_LIST.sub("", api)))))
    code = [(n, line) for n, line in enumerate(rest.split("\n"), 1) if not line.strip().startswith("//")]
    for n, line in code:
        problems += [f"{API_CLIENT}: PRACTICE_POSTS used other than as .indexOf(" for m in re.finditer("PRACTICE_POSTS", line) if not line[m.end():].startswith(".indexOf(")]
        for name, definition, export in (("practicePost", PRACTICE_POST_DEF, PRACTICE_POST_EXPORT), ("practiceGet", PRACTICE_GET_DEF, PRACTICE_GET_EXPORT)):
            if name in line.replace(definition, "").replace(export, ""):   # the method is defined once and exported once, and held in no variable
                problems.append(f"{API_CLIENT}:{n}: {name} is used other than as its definition and its export")
        left = line.replace(PRACTICE_BASE_DEF, "")
        for send in (*PRACTICE_SENDS, ASK_PRACTICE_SEND):   # (part 3: the question method's practice line is the third and last)
            left = left.replace(send, "")
        if "PRACTICE_BASE" in left:
            problems.append(f"{API_CLIENT}:{n}: PRACTICE_BASE is used other than as its definition and its two sends")
    problems += [f"{API_CLIENT}: names {lit} outside the PRACTICE_POSTS list" for lit in PRACTICE_PATHS if lit in rest]
    problems += [f"{API_CLIENT}: names {b} outside the lists" for b in _banned_in(rest) if b != "a route built from pieces"]   # (comments included; no exemption is left once the lists are out)
    text = "\n".join(line for _, line in code)
    for name, definition, export in (("practicePost", PRACTICE_POST_DEF, PRACTICE_POST_EXPORT), ("practiceGet", PRACTICE_GET_DEF, PRACTICE_GET_EXPORT)):
        if text.count(definition) != 1 or text.count(export) != 1:
            problems.append(f"{API_CLIENT}: {name} must be defined once and exported once")
    if api.count("var PRACTICE_BASE") != 1 or text.count(PRACTICE_BASE_DEF) != 1 or [text.count(send) for send in PRACTICE_SENDS] != [1, 1] or text.count("PRACTICE_BASE") != 3 + text.count(ASK_PRACTICE_SEND) \
            or text.count(ASK_PRACTICE_SEND) > 1:
        problems.append(f"{API_CLIENT}: PRACTICE_BASE must be defined once and used exactly twice, once in each practice method (and once more, on the one line of the question method)")
    if [text.count(guard) for guard in PRACTICE_GUARDS] != [1, 1, 1] or text.count("PRACTICE_POSTS") != 1 or text.count("okPracticePost") != 2:
        problems.append(f"{API_CLIENT}: each practice method must check its path before it sends (the list once, in okPracticePost, and that check once, in practicePost)")
    if api.count("/demo") != 1 or len(re.findall(r"(?i)demo", api)) != 1:   # comments included: the prefix is written in one place and spelled nowhere else
        problems.append(f"{API_CLIENT}: the text /demo must stand exactly once, in the definition of PRACTICE_BASE")
    return problems


def _research_list_problems(api):
    """The fifth list: one frozen `RESEARCH_POSTS` of exactly the two paths, written once, used only as `.indexOf(`, and the two written nowhere else in the file; the method defined once and
    exported once; its list check, its body check and its whole body each written once, exactly as in RESEARCH_GUARDS (so it sends the path as it is, with a body built from the one number)."""
    found = RESEARCH_LIST.findall(api)
    if len(found) != 1 or api.count("var RESEARCH_POSTS") != 1:
        return [f"{API_CLIENT}: needs exactly one `var RESEARCH_POSTS = Object.freeze([...]);` (found {len(found)})"]
    problems = []
    if not LIST_BODY.fullmatch(found[0]):
        problems.append(f"{API_CLIENT}: the RESEARCH_POSTS list holds something other than plain string literals")
    elif re.findall(r'"([^"]+)"', found[0]) != RESEARCH_PATHS:
        problems.append(f"{API_CLIENT}: the RESEARCH_POSTS list is not exactly the two allowed paths: {found[0].strip()}")
    rest = _no_ask_or_tools(RESEARCH_LIST.sub("", PRACTICE_LIST.sub("", SETTINGS_LIST.sub("", POST_LIST.sub("", api)))))
    code = [(n, line) for n, line in enumerate(rest.split("\n"), 1) if not line.strip().startswith("//")]
    for n, line in code:
        problems += [f"{API_CLIENT}: RESEARCH_POSTS used other than as .indexOf(" for m in re.finditer("RESEARCH_POSTS", line) if not line[m.end():].startswith(".indexOf(")]
        if "researchPost" in line.replace(RESEARCH_POST_DEF, "").replace(RESEARCH_POST_EXPORT, ""):   # the method is defined once and exported once, and held in no variable
            problems.append(f"{API_CLIENT}:{n}: researchPost is used other than as its definition and its export")
    problems += [f"{API_CLIENT}: names {lit} outside the RESEARCH_POSTS list" for lit in RESEARCH_PATHS if lit in rest]   # (comments included)
    text = "\n".join(line for _, line in code)
    if text.count(RESEARCH_POST_DEF) != 1 or text.count(RESEARCH_POST_EXPORT) != 1:
        problems.append(f"{API_CLIENT}: researchPost must be defined once and exported once")
    if [text.count(guard) for guard in RESEARCH_GUARDS] != [1, 1, 1] or text.count("RESEARCH_POSTS") != 1 or text.count("okResearchPost") != 2 or text.count("indexOfBody") != 2:
        problems.append(f"{API_CLIENT}: researchPost must check its path against the list and take the one index body before it sends, exactly as written")
    return problems


def _ask_list_problems(api):
    """The sixth list: one frozen `ASK_POSTS` of exactly the one path, written once, used only as `ASK_POSTS[0]` on the two sending lines of the question method, and the path written
    nowhere else in the file; the method defined once and exported once; its limits, its body builder and its whole body each written once, exactly as in ASK_GUARDS (so it takes no
    address, writes the body itself, and puts the practice prefix in front on one line only, when practice is exactly true)."""
    found = ASK_LIST.findall(api)
    if len(found) != 1 or api.count("var ASK_POSTS") != 1:
        return [f"{API_CLIENT}: needs exactly one `var ASK_POSTS = Object.freeze([...]);` (found {len(found)})"]
    problems = []
    if not LIST_BODY.fullmatch(found[0]):
        problems.append(f"{API_CLIENT}: the ASK_POSTS list holds something other than plain string literals")
    elif re.findall(r'"([^"]+)"', found[0]) != ASK_PATHS:
        problems.append(f"{API_CLIENT}: the ASK_POSTS list is not exactly the one allowed path: {found[0].strip()}")
    rest = _no_ask_or_tools(RESEARCH_LIST.sub("", PRACTICE_LIST.sub("", SETTINGS_LIST.sub("", POST_LIST.sub("", api)))))
    code = [(n, line) for n, line in enumerate(rest.split("\n"), 1) if not line.strip().startswith("//")]
    for n, line in code:
        problems += [f"{API_CLIENT}: ASK_POSTS used other than as its first entry on a sending line of askPost" for m in re.finditer("ASK_POSTS", line)
                     if not (line[m.end():].startswith("[0], {method: \"POST\", ") and (line[:m.start()].endswith("return sendChecked(") or line[:m.start()].endswith("return sendChecked(PRACTICE_BASE + ")))]
        if "askPost" in line.replace(ASK_POST_DEF, "").replace(ASK_POST_EXPORT, ""):   # the method is defined once and exported once, and held in no variable
            problems.append(f"{API_CLIENT}:{n}: askPost is used other than as its definition and its export")
    problems += [f"{API_CLIENT}: names {lit} outside the ASK_POSTS list" for lit in ASK_PATHS if lit in rest]   # (comments included)
    text = "\n".join(line for _, line in code)
    if text.count(ASK_POST_DEF) != 1 or text.count(ASK_POST_EXPORT) != 1:
        problems.append(f"{API_CLIENT}: askPost must be defined once and exported once")
    if [text.count(guard) for guard in ASK_GUARDS] != [1, 1, 1, 1] or text.count("ASK_POSTS") != 2 or text.count("askBody") != 2 or text.count("MAX_ASK") != 2 or text.count("ASK_TICKER") != 2 \
            or text.count("ASK_REFUSED") != 2 or [text.count(send) for send in (ASK_PRACTICE_SEND, ASK_LIVE_SEND)] != [1, 1]:
        problems.append(f"{API_CLIENT}: askPost must build its own body, take exactly true or false for the side and send to the one address, exactly as written")
    return problems


def _tool_list_problems(api):
    """The seventh list: one frozen `TOOL_POSTS` of exactly the four paths, written once, used only as `.indexOf(`, and the four written nowhere else in the file; the method defined once and
    exported once; the limits, the body builder and the method's whole body each written once, exactly as in TOOL_GUARDS (so it sends the path as it is, with a body it wrote itself)."""
    found = TOOL_LIST.findall(api)
    if len(found) != 1 or api.count("var TOOL_POSTS") != 1:
        return [f"{API_CLIENT}: needs exactly one `var TOOL_POSTS = Object.freeze([...]);` (found {len(found)})"]
    problems = []
    if not LIST_BODY.fullmatch(found[0]):
        problems.append(f"{API_CLIENT}: the TOOL_POSTS list holds something other than plain string literals")
    elif re.findall(r'"([^"]+)"', found[0]) != TOOL_PATHS:
        problems.append(f"{API_CLIENT}: the TOOL_POSTS list is not exactly the four allowed paths: {found[0].strip()}")
    rest = _no_ask_or_tools(RESEARCH_LIST.sub("", PRACTICE_LIST.sub("", SETTINGS_LIST.sub("", POST_LIST.sub("", api)))))
    code = [(n, line) for n, line in enumerate(rest.split("\n"), 1) if not line.strip().startswith("//")]
    for n, line in code:
        problems += [f"{API_CLIENT}: TOOL_POSTS used other than as .indexOf(" for m in re.finditer("TOOL_POSTS", line) if not line[m.end():].startswith(".indexOf(")]
        if "toolPost" in line.replace(TOOL_POST_DEF, "").replace(TOOL_POST_EXPORT, ""):   # the method is defined once and exported once, and held in no variable
            problems.append(f"{API_CLIENT}:{n}: toolPost is used other than as its definition and its export")
    problems += [f"{API_CLIENT}: names {lit} outside the TOOL_POSTS list" for lit in TOOL_PATHS if re.search(re.escape(lit) + r"(?![A-Za-z0-9_\-])", rest)]   # (comments included)
    text = "\n".join(line for _, line in code)
    if text.count(TOOL_POST_DEF) != 1 or text.count(TOOL_POST_EXPORT) != 1:
        problems.append(f"{API_CLIENT}: toolPost must be defined once and exported once")
    if [text.count(guard) for guard in TOOL_GUARDS] != [1] * len(TOOL_GUARDS) or text.count("TOOL_POSTS") != 2 or text.count("okToolPost") != 2 or text.count("toolBody") != 2 or text.count("TOOL_FIELDS") != 2:
        problems.append(f"{API_CLIENT}: toolPost must check its path against the list and write its own body from checked values before it sends, exactly as written")
    return problems


def _scan_text(rel, text):
    """The text the generic rules read for a file: api-client.js without its four path lists, the settings service without its seven calls, the practice service without its exact calls,
    the research service without its two."""
    if rel == SETTINGS_SERVICE:
        return SETTINGS_CALL.sub("", text)
    if rel == PRACTICE_SERVICE:
        return PRACTICE_CALL.sub("", text)
    if rel == RESEARCH_SERVICE:
        return RESEARCH_CALL.sub("", text)
    return _no_ask_or_tools(RESEARCH_LIST.sub("", PRACTICE_LIST.sub("", SETTINGS_LIST.sub("", POST_LIST.sub("", text))))) if rel == API_CLIENT else text
APPROVALS_ROOT = "/api/approvals/"
ALLOWED_CALL = re.compile(r'post\("(' + "|".join(re.escape(x) for x in sorted(APPROVAL_LITERALS)) + r')"\s*[,)]')
WRAPPER_KEY = "post: function (path, body)"
NETWORK = re.compile(r"\bfetch\b|XMLHttpRequest|sendBeacon|WebSocket|EventSource|\.submit\s*\(|requestSubmit|<form\b|\bimport\s*\(")
NETWORK_HTML = re.compile(NETWORK.pattern, re.I)
SCRIPT_TAG = re.compile(r"<script\b[^>]*>", re.I)
INLINE_HANDLER = re.compile(r"<[a-z!][^>]*[\s/\"']on[a-z]+\s*=", re.I)


# Replay (stage 8): the Api client has a second, separate frozen list (REPLAY_ACTIONS) for the seven replay sending addresses and an exact read
# pattern; the six-path list above is not touched. The text `replay/api` (and the names replayPost, replayGet, REPLAY_ACTIONS, REPLAY_CREATE)
# may appear only in services/api-client.js and services/replay-service.js, comments included. In the service every replayPost is
# `Api.replayPost(` followed by "/replay/api/trials" or "/replay/api/trial/" + s + "/<action>" with <action> one of the six words.
REPLAY_SERVICE = "services/replay-service.js"
REPLAY_FILES = (API_CLIENT, REPLAY_SERVICE)
REPLAY_NAMES = ("replay/api", "replayPost", "replayGet", "REPLAY_ACTIONS", "REPLAY_CREATE")
REPLAY_WORDS = ["step", "order", "auto-stop", "end", "ask", "tool"]
REPLAY_DEF = re.compile(r"var REPLAY_ACTIONS = Object\.freeze\(\[([^\]]*)\]\);")
REPLAY_CREATE_DEF = 'var REPLAY_CREATE = "/replay/api/trials";'
REPLAY_CALL = re.compile(r'Api\.replayPost\(("/replay/api/trials"|"/replay/api/trial/" \+ s \+ "/(?:step|order|auto-stop|end|ask|tool)")\s*[,)]')


def _replay_problems(files):
    problems = []
    for rel in sorted(files):
        if rel in REPLAY_FILES:
            continue
        problems += [f"{rel}: names {name}" for name in REPLAY_NAMES if name in files[rel]]
    api = files.get(API_CLIENT, "")
    found = REPLAY_DEF.findall(api)
    if len(found) != 1 or api.count("var REPLAY_ACTIONS") != 1:
        problems.append(f"{API_CLIENT}: needs exactly one `var REPLAY_ACTIONS = Object.freeze([...]);` (found {len(found)})")
    else:
        if not LIST_BODY.fullmatch(found[0]) or sorted(re.findall(r'"([^"]+)"', found[0])) != sorted(REPLAY_WORDS):
            problems.append(f"{API_CLIENT}: REPLAY_ACTIONS is not exactly the six allowed words: {found[0].strip()}")
        for line in REPLAY_DEF.sub("", api).split("\n"):
            if line.strip().startswith("//"):
                continue
            problems += [f"{API_CLIENT}: REPLAY_ACTIONS used other than as .indexOf(" for m in re.finditer("REPLAY_ACTIONS", line) if not line[m.end():].startswith(".indexOf(")]
    if api.count("var REPLAY_CREATE") != 1 or api.count(REPLAY_CREATE_DEF) != 1:
        problems.append(f"{API_CLIENT}: needs exactly one {REPLAY_CREATE_DEF}")
    for n, line in enumerate(files.get(REPLAY_SERVICE, "").split("\n"), 1):
        if line.strip().startswith("//"):
            continue
        for m in re.finditer("replayPost", line):
            if not (line[max(m.start() - 4, 0):m.start()] == "Api." and REPLAY_CALL.match(line, m.start() - 4)):
                problems.append(f"{REPLAY_SERVICE}:{n}: replayPost is not one of the seven allowed calls")
    # no bracket access to the replay methods or to Api anywhere under next/ (comment lines aside); replayGet is a literal dotted call in the service
    for rel in sorted(files):
        if rel.endswith(".js"):
            problems += [f"{rel}:{n}: bracket access to a replay method or to Api" for n, line in enumerate(files[rel].split("\n"), 1)
                         if not line.strip().startswith("//") and re.search(r"\[\s*[\"'`]replay|\bApi\s*\[|\bclient\([^)]*\)\s*\[", line)]
    for n, line in enumerate(files.get(REPLAY_SERVICE, "").split("\n"), 1):
        if line.strip().startswith("//"):
            continue
        for m in re.finditer("replayGet", line):
            if not re.match(r"(?:client\([^)]*\)|Api)\.replayGet\(", line[line.rfind(" ", 0, m.start()) + 1:]):
                problems.append(f"{REPLAY_SERVICE}:{n}: replayGet is not a dotted call")
    return problems


# Screener (stage 8b): the page only reads. The text `/api/screener` may appear only in services/screener-service.js (and in comment lines of the Api client); there
# the only call is `Api.get("/api/screener?universe=" + key)`, and the file holds none of post(, replayPost, replayGet, fetch. A page file `pages/screener*.js` holds none
# of post(, replayPost, replayGet, Api., fetch, /api/, localStorage, sessionStorage, document.cookie, <form (comments included). No new sending list: POST_PATHS and
# REPLAY_ACTIONS are untouched, and the rules above all still apply.
#
# Round 2 (structure): each of the five Screener files holds ONE registration block, between the two marker lines below. Only that block may name window or document (it
# finds the other scripts, and in screener.js builds the page's small frozen `deps` and makes the download). Everything outside the block is scanned with the long list of
# words in SCREENER_OUTSIDE (no window, document, win, doc., no bracket access by a text, no createElement, no eval, Function(, import(, open(, pushState, WebSocket, sendBeacon,
# XMLHttpRequest, no aliasing of Api, Base or IDEV, no writes to the address, no src/action/href, ...), and the block itself is scanned with SCREENER_INSIDE (no sending word of
# any kind, no bracket access by a text, no element made or attribute set but the exact texts in SCREENER_ALLOWED). Each allowance is one exact text that must occur exactly
# once, in the one file named. If legitimate code trips a rule, the code is restructured, not the rule loosened.
SCREENER_SERVICE = "services/screener-service.js"
SCREENER_ROUTE = "/api/screener"
SCREENER_CALL_OPEN = 'Api.get("'
SCREENER_CALL = re.compile(r'Api\.get\("/api/screener\?universe=" \+ ')
SCREENER_PAGE = re.compile(r"^pages/screener[^/]*\.js$")
SCREENER_SERVICE_BANNED = re.compile(r"\bpost\s*\(|replayPost|replayGet|\bfetch\b|\binnerHTML\b|\bouterHTML\b")
SCREENER_PAGE_BANNED = re.compile(r"\bpost\s*\(|replayPost|replayGet|\bApi\.|\bfetch\b|/api/|localStorage|sessionStorage|document\.cookie|(?i:<form)")
# Round the names rules (review of stage 8b, tasks 1 and 2): a page file reaches the engine only through ScreenerService, so no other `*Service` is named; IDEV and window are never
# indexed by a computed name; IDEV is never copied into a variable; no Image, no assignment to the address (location, .href, .src: a download names its blob address with
# setAttribute, and reading the hash goes through deps.hash()).
SCREENER_PAGE_BANNED_MORE = re.compile(r"\b(?!ScreenerService\b)\w+Service\b|IDEV\s*\[|window\s*\[|\bImage\s*\(|\blocation\s*\.\s*\w+\s*=(?!=)|\blocation\s*=(?!=)"
                                       r"|\blocation\s*\.\s*(?:assign|replace)\s*\(|\.href\s*=(?!=)|\.src\s*=(?!=)|=\s*(?:window\s*\.\s*)?IDEV\s*(?:;|,|\)|\n|$)")
SCREENER_BLOCK_BEGIN = "//#region registration"
SCREENER_BLOCK_END = "//#endregion registration"
SCREENER_BAD_HTML = r"<\s*(?:img|script|iframe|link|meta|object|embed|base|video|audio|source|form)\b"
# Final review: ways to get from an element, an event or a name to the window (or to Function) without writing the word window, and ways to send that need no word of the
# usual lists. They are banned outside AND inside the block, comments included. A string (or anything but a function or the one name `f`) as the first thing given to a timer
# is code run later; a form is banned as its tag, its attributes and the word itself, so that pieces of it do not add up.
_REACH = [
    r"\bownerDocument\b", r"\bdefaultView\b", r"\bgetRootNode\b", r"\.\s*view\b", r"\bconstructor\b", r"\b(?:top|parent|opener|frames|frameElement)\b", r"\bwebdriver\b",
    r"\bset(?:Timeout|Interval)\s*\(\s*(?!function\b|f\s*,)", r"(?i:<\s*fo)", r"(?i:\bform\b)", r"\bmethod\b", r"(?<![\w-])method\s*=", r"(?<![\w-])action\s*=", r"\benctype\b",
    r"\bformaction\b", r"\brequestSubmit\b", r"\b__proto__\b", r"\b(?:getPrototypeOf|setPrototypeOf|getOwnPropertyDescriptors?|getOwnPropertyNames|getOwnPropertySymbols|defineProperty|defineProperties|__defineGetter__|__lookupGetter__)\b",
]
# Fix round B1 (the final review's cases N1 to N8): the identifier Api stands nowhere in these files but in the exact allowed texts of a service (a page file has no Api in its scope, and an alias such
# as `1 && Api`, `[Api]` or `void 0 || Api` is a way to hold the client); no click or dispatched event outside the registration block (a form or a link made from pieces and clicked); an element's
# markup is set only on a variable named el (a service sets none); no address that names another host (`http:`, `https:`, `//host.tld`, `=//`). These close the named cases; they are text scans and
# cannot be complete: the Content-Security-Policy of /next (form-action, img-src, connect-src, script-src without eval) is the run-time backstop for the named classes.
_FINAL = [r"\bApi\b", r"\.\s*click\s*\(", r"\bdispatchEvent\b", r"(?<!\bel)\.\s*innerHTML\b", r"\bouterHTML\b"] + [r"https?:", r"(?<![:\w/])//[\w-]+\.[A-Za-z]", r"=\s*//"]
_HOSTS = [r"https?:", r"(?<![:\w/])//[\w-]+\.[A-Za-z]", r"=\s*//"]
# Bracket access (`name[index]`, `)[index]`, `][index]`) is allowed only for the pairs listed in tests/screener_scan_brackets.json, per file and place ("outside" the block or "block"), every
# one a pair used today; anything else (a variable key, a text, a pair not listed) fails. The same file is read by the Node harness.
SCREENER_BRACKETS = {**json.loads((Path(__file__).parent / "screener_scan_brackets.json").read_text(encoding="utf-8")),
                     **json.loads((Path(__file__).parent / "health_scan_brackets.json").read_text(encoding="utf-8")),   # System health's pairs are in their own file
                     **json.loads((Path(__file__).parent / "settings_scan_brackets.json").read_text(encoding="utf-8"))}   # and so are Settings'

_BRACKET_OPEN = re.compile(r"(\b(?!(?:return|case|in|of|typeof|else|do|void|throw|new|delete|yield|var|let|const)\b)\w+|[)\]])\s*\[")


def _brackets(code):
    """Every bracket access in code as a text with no spaces (`rows[i]`), or None for one that never closes."""
    found = []
    for m in _BRACKET_OPEN.finditer(code):
        depth, j = 1, m.end()
        while j < len(code) and depth:
            depth += {"[": 1, "]": -1}.get(code[j], 0)
            j += 1
        found.append(re.sub(r"\s+", "", m.group(1) + "[" + code[m.end():j - 1] + "]") if depth == 0 else None)
    return found
# outside the block (comments included): nothing that can reach the browser or build a send
SCREENER_OUTSIDE = re.compile("|".join([
    r"\b(?:win|window|document)\b", r"\bdoc\s*\.", r"\bglobalThis\b", r"\bself\s*\.", r"\bReflect\b", r"\bnavigator\b", r"\blocation\b", r"\bhistory\b", r"\bIDEV\b",
    r"\brequire\s*\(", r"\bimport\s*\(", r"\bFunction\b", r"\beval\b", r"\bopen\s*\(", r"\bpushState\b", r"\binsertAdjacentHTML\b", r"\bcreateElement\s*\(", r"\bsubmit\b",
    r"WebSocket", r"EventSource", r"sendBeacon", r"XMLHttpRequest", r"\bApp\s*\.", r"\bsetAttribute\s*\(\s*[\"'`]?\s*(?:src|action|href|formaction|srcset|data|poster|ping)(?![\w-])",
    r"(?:=|:|\(|,|\breturn|\?)\s*(?:Api|Base|IDEV)\b", r"\bApi\s*\[", r"(?i:" + SCREENER_BAD_HTML + ")", r"\bon[a-z]{3,}\s*=(?!=)",
    r"\burl\s*\(", r"(?<![\w-])(?:href|src|action|formaction|srcset|poster|ping)\s*=\s*\\?[\"']"] + _REACH + _FINAL))
# inside the block: every word that could send, and no bracket access by a text; the window and the document themselves are the block's to use
SCREENER_INSIDE = re.compile("|".join([
    r"\bpost\s*\(", r"replayPost", r"replayGet", r"\bApi\.", r"\bfetch\b", r"/api/", r"localStorage", r"sessionStorage", r"\bcookie\b", r"(?i:<form)", r"\bsubmit\b", r"WebSocket",
    r"EventSource", r"sendBeacon", r"XMLHttpRequest", r"\beval\b", r"\bFunction\b", r"\bimport\s*\(", r"\bpushState\b", r"\binsertAdjacentHTML\b", r"\bnavigator\b", r"\bReflect\b",
    r"\bglobalThis\b", r"\bself\s*\.", r"\bImage\s*\(", r"\bopen\b", r"\blocation\b", r"(?:=|:|\(|,|\breturn|\?)\s*(?:Base|IDEV)\b", r"=\s*window\s*\.\s*IDEV\s*(?:;|,|\)|\n|$)", r"\.href\s*=(?!=)", r"\.src\s*=(?!=)", r"\bcreateElement\b", r"\bsetAttribute\b", r"\bApi\b", r"(?i:" + SCREENER_BAD_HTML + ")", r"\bon[a-z]{3,}\s*=(?!=)", r"\burl\s*\(",
    r"(?<![\w-])(?:href|src|action|formaction|srcset|poster|ping)\s*=\s*\\?[\"']"] + _REACH + _HOSTS + [r"\binnerHTML\b"]))
# the exact texts that may stand: file -> (where, text). Each must occur exactly once in its place ("block" or "outside"); it is taken out before the place is scanned.
SCREENER_ALLOWED = {
    "pages/screener.js": [("block", 'a = d.createElement("a")'), ("block", 'a.setAttribute("href", url)'), ("block", 'a.setAttribute("download", name)'), ("block", "openDrawer: function (options) { return parts.DetailDrawer.open(options); }"),
                         ("block", "hash: function () { return String(w.location.hash); }")],
    "pages/screener-drawer.js": [("outside", "'<a class=\"sc-open\" href=\"' + F.esc(d.link) + '\">Open stock page</a>'")],
    SCREENER_SERVICE: [("outside", "function create(Base) {"), ("outside", "var Api = clientOf(Base);"), ("outside", 'return Api.get("/api/screener?universe=" + key);'),
                       ("outside", 'function clientOf(Base) {\n    if (Base && typeof Base.create === "function") return Base.create({timeoutMs: LIMIT_MS});\n    return Base;\n  }'),
                       ("outside", 'var api = create(link("Api", "./api-client.js"));')],
}
SCREENER_LINK = re.compile(r"\blink\s*\(\s*(\"[^\"]*\"|[^\"\s)][^,)]*)\s*,")
SCREENER_LINK_NAMES = {"Format", "Section", "Sparkline", "Address", "ScreenerService", "ScreenerModel", "ScreenerTable", "ScreenerDrawer", "DataTable"}
SCREENER_PUBLISH = re.compile(r"\bpublish\s*\(\s*([^,)]*)")


def _screener_block(rel, text):
    """(outside, inside, problems): the text with the registration block taken out, the block, and what is wrong with the markers."""
    lines = text.split("\n")
    begin = [i for i, line in enumerate(lines) if line.strip() == SCREENER_BLOCK_BEGIN]
    end = [i for i, line in enumerate(lines) if line.strip() == SCREENER_BLOCK_END]
    if len(begin) != 1 or len(end) != 1 or begin[0] >= end[0] or text.count("#region registration") != 1 or text.count("#endregion registration") != 1:
        return text, "", [f"{rel}: needs exactly one registration block between its two marker lines"]
    return "\n".join(lines[:begin[0]] + lines[end[0] + 1:]), "\n".join(lines[begin[0] + 1:end[0]]), []


def _screener_scan(rel, text, link_names=SCREENER_LINK_NAMES):
    """The long scan of one Screener file (a page file or the service): the block and everything outside it. (System health reuses it, with its own names.)"""
    outside, inside, problems = _screener_block(rel, text)
    if problems:
        return problems
    for where, exact in {**SCREENER_ALLOWED, **HEALTH_ALLOWED, **SETTINGS_ALLOWED}.get(rel, []):
        target = outside if where == "outside" else inside
        if target.count(exact) != 1:
            problems.append(f"{rel}: the allowed text {exact[:40]!r} must stand exactly once {'outside' if where == 'outside' else 'in'} the block")
            continue
        if where == "outside":
            outside = outside.replace(exact, " ")
        else:
            inside = inside.replace(exact, " ")
    for m in SCREENER_LINK.finditer(outside):
        if m.group(1).strip('"') not in link_names:   # (the service's one link to the Api client is an allowed text, taken out above)
            problems.append(f"{rel}: link({m.group(1)}) is not one of the scripts this file may use")
    for m in [SCREENER_OUTSIDE.search(outside)]:
        if m:
            problems.append(f"{rel}: outside the registration block it names {m.group(0)!r}")
    for m in [SCREENER_INSIDE.search(inside)]:
        if m:
            problems.append(f"{rel}: the registration block names {m.group(0)!r}")
    for place, code in (("outside", outside), ("block", inside)):
        listed = SCREENER_BRACKETS.get(rel, {}).get(place, [])
        for b in _brackets(code):
            if b is None or b not in listed:
                problems.append(f"{rel}: {'outside the registration block' if place == 'outside' else 'in the registration block'} the bracket access {b!r} is not one of the listed pairs")
    return problems


def _screener_problems(files):
    problems = []
    for rel in sorted(files):
        text = files[rel]
        for n, line in enumerate(text.split("\n"), 1):
            if SCREENER_ROUTE not in line or rel == SCREENER_SERVICE:
                continue
            if rel == API_CLIENT and line.strip().startswith("//"):
                continue
            problems.append(f"{rel}:{n}: names {SCREENER_ROUTE} outside the screener service")
        if SCREENER_PAGE.match(rel):
            problems += [f"{rel}: a screener page file names {m.group(0)}" for m in [SCREENER_PAGE_BANNED.search(text) or SCREENER_PAGE_BANNED_MORE.search(_screener_block(rel, text)[0])] if m]
            problems += _screener_scan(rel, text)
    svc = files.get(SCREENER_SERVICE)
    if svc is None:
        return problems + [f"{SCREENER_SERVICE}: missing"]
    problems += _screener_scan(SCREENER_SERVICE, svc)
    problems += [f"{SCREENER_SERVICE}: names {m.group(0)}" for m in [SCREENER_SERVICE_BANNED.search(svc)] if m]
    calls = 0
    for n, line in enumerate(svc.split("\n"), 1):   # (every line, comment lines included)
        for m in re.finditer(r"\bApi\s*\.\s*(\w+)", line):
            call = SCREENER_CALL.match(line, m.start())
            if m.group(1) != "get" or call is None:
                problems.append(f"{SCREENER_SERVICE}:{n}: an Api call that is not Api.get(\"/api/screener?universe=\" + ")
            else:
                calls += 1
        for m in re.finditer(SCREENER_ROUTE, line):
            call = SCREENER_CALL.search(line)
            if call is None or call.start() + len(SCREENER_CALL_OPEN) != m.start():
                problems.append(f"{SCREENER_SERVICE}:{n}: the screener route is not the one read")
    if calls != 1:
        problems.append(f"{SCREENER_SERVICE}: needs exactly one Api.get call (found {calls})")
    return problems


# System health (stage 9, part B): the page only reads. Its service, services/health-service.js, makes exactly four calls, each `Api.get("<path>")` with one of the four literal
# paths below, once; it holds none of post(, settingsPost, replayPost, replayGet, fetch. A page file `pages/health*.js` (the model, and later the page) holds none of post(,
# settingsPost, replayPost, replayGet, Api., fetch, /api/, localStorage, sessionStorage, document.cookie, <form, <iframe (comments included), names no service but
# HealthService, and is scanned with the Screener's long rules (one registration block; no window, document, bracket access by a text, aliasing of Api or IDEV ...). The four
# routes are named by the Overview's market service too, so they are not banned elsewhere: what the scan forbids is a health PAGE file naming any `/api/` text, or any
# file building one of them from pieces (the pieces rule above). There is no sending list for this page: POST_PATHS, REPLAY_ACTIONS and the Settings list (a later task) are untouched.
HEALTH_SERVICE = "services/health-service.js"
HEALTH_PATHS = ["/api/health", "/api/freshness", "/api/integration", "/api/approvals"]
HEALTH_CALL = re.compile(r'Api\.get\("(/api/health|/api/freshness|/api/integration|/api/approvals)"\)')
HEALTH_PAGE = re.compile(r"^pages/health[^/]*\.js$")
HEALTH_SERVICE_BANNED = re.compile(r"\bpost\s*\(|settingsPost|replayPost|replayGet|\bfetch\b|\bImage\s*\(|\.href\s*=(?!=)|\.src\s*=(?!=)|\binnerHTML\b|\bouterHTML\b")
HEALTH_PAGE_BANNED = re.compile(r"\bpost\s*\(|settingsPost|replayPost|replayGet|\bApi\.|\bfetch\b|/api/|localStorage|sessionStorage|document\.cookie|(?i:<form)|(?i:<iframe)")
HEALTH_PAGE_BANNED_MORE = re.compile(SCREENER_PAGE_BANNED_MORE.pattern.replace("(?!ScreenerService\\b)", "(?!HealthService\\b)"))
HEALTH_LINK_NAMES = {"Format", "Section", "Address", "HealthService", "HealthModel", "HealthView"}
HEALTH_CASES = json.loads((Path(__file__).parent / "health_scan_cases.json").read_text(encoding="utf-8"))   # [name, "service" | "page" | "model", one line added]; the Node harness reads the same file
HEALTH_ALLOWED = {
    HEALTH_SERVICE: [("outside", "function create(Api) {")] + [("outside", f'return Api.get("{p}");') for p in HEALTH_PATHS] + [("outside", 'var api = create(link("Api", "./api-client.js"));')],
}


def _health_problems(files):
    problems = []
    for rel in sorted(files):
        if HEALTH_PAGE.match(rel):
            text = files[rel]
            problems += [f"{rel}: a health page file names {m.group(0)}" for m in [HEALTH_PAGE_BANNED.search(text) or HEALTH_PAGE_BANNED_MORE.search(_screener_block(rel, text)[0])] if m]
            problems += _screener_scan(rel, text, HEALTH_LINK_NAMES)
    svc = files.get(HEALTH_SERVICE)
    if svc is None:
        return problems + [f"{HEALTH_SERVICE}: missing"]
    problems += _screener_scan(HEALTH_SERVICE, svc, HEALTH_LINK_NAMES)
    problems += [f"{HEALTH_SERVICE}: names {m.group(0)}" for m in [HEALTH_SERVICE_BANNED.search(svc)] if m]
    seen = []
    for n, line in enumerate(svc.split("\n"), 1):   # (every line, comment lines included: a comment line can be the inside of a template text or a block comment)
        for m in re.finditer(r"\bApi\s*\.\s*(\w+)", line):
            call = HEALTH_CALL.match(line, m.start())
            if m.group(1) != "get" or call is None:
                problems.append(f"{HEALTH_SERVICE}:{n}: an Api call that is not Api.get(\"<one of the four paths>\")")
            else:
                seen.append(call.group(1))
        if "/api/" in HEALTH_CALL.sub("", line):
            problems.append(f"{HEALTH_SERVICE}:{n}: names an address other than as one of the four reads")
    if sorted(seen) != sorted(HEALTH_PATHS):
        problems.append(f"{HEALTH_SERVICE}: needs exactly one Api.get of each of the four paths (found {sorted(seen)})")
    return problems


# Settings (stage 9, part C): the third frozen list of sending addresses. The Api client holds `var SETTINGS_POSTS = Object.freeze([...]);` with exactly the seven paths of
# SETTINGS_PATHS, written once and used only as `.indexOf(`; `settingsPost`, `SETTINGS_POSTS` and the seven paths are named in no file but services/api-client.js and
# services/settings-service.js (comments included). In the service every Api call is `Api.settingsPost("<one of the seven>", body)`, each of the seven once, and nothing in it
# reads (no Api.get), posts through another list, or names another address; the file is scanned with the Screener's long rules and the hard rules like the other two
# services. The word `SettingsService` is named in no file but the service, `pages/settings*.js` and `pages/health.js` (which may only pass it on). A page file
# `pages/settings*.js` holds none of post(, settingsPost, replayPost, replayGet, Api., fetch, /api/, storage, <form, <iframe, ApprovalsService, .approve(, .review(, .reject( (comments included; the page reads approvals through System health's GET-only reader and is handed nothing that sends an approvals action), names no service but
# SettingsService, and goes through the long scan too. The four typed words are written as quoted texts only in the service (its four constants, once each) and, in a Settings
# page file, only as the `typed:` option of a dialog. No Settings file names the real-orders setting. POST_PATHS and REPLAY_ACTIONS are untouched.
SETTINGS_PAGE = re.compile(r"^pages/settings[^/]*\.js$")
SETTINGS_CALL = re.compile(r'Api\.settingsPost\("(/api/settings|/api/approvals/enable|/api/approvals/budget|/api/approvals/max-order|/api/integration/run|/api/digest/preview|/api/reset)", body\)')
# (beyond the health service's list: no .then/.catch/.finally, because nothing is retried or recovered here, and no `+` between two quoted texts, because a word or an address built from pieces cannot be read as a name)
SETTINGS_SERVICE_BANNED = re.compile(r"\bpost\s*\(|replayPost|replayGet|\bfetch\b|\bImage\s*\(|\.href\s*=(?!=)|\.src\s*=(?!=)|\binnerHTML\b|\bouterHTML\b|\.\s*(?:then|catch|finally)\s*\(|[\"']\s*\+\s*[\"']")
SETTINGS_PAGE_BANNED = re.compile(r"\bpost\s*\(|settingsPost|replayPost|replayGet|\bApi\.|\bfetch\b|/api/|localStorage|sessionStorage|document\.cookie|(?i:<form)|(?i:<iframe)|(?i:ApprovalsService|\.\s*(?:approve|review|reject)\s*\()")
SETTINGS_PAGE_BANNED_MORE = re.compile(SCREENER_PAGE_BANNED_MORE.pattern.replace("(?!ScreenerService\\b)", "(?!SettingsService\\b)"))
SETTINGS_LINK_NAMES = {"Format", "Section", "Address", "ConfirmationDialog", "SettingsService", "SettingsModel", "SettingsView", "SettingsOrders", "SettingsSafeguards", "SettingsGeneral", "SettingsTools"}
SETTINGS_NAMES = ("settingsPost", "SETTINGS_POSTS", *SETTINGS_PATHS)
SETTINGS_REAL_ORDERS = re.compile(r"(?i)groww_live_orders")
SETTINGS_WORD_LITERAL = re.compile(r"""(["'])(REAL|OFF|ENABLE|RAISE)\1""")
SETTINGS_WORDS_LINE = 'var WORD_REAL = "REAL", WORD_OFF = "OFF", WORD_ENABLE = "ENABLE", WORD_RAISE = "RAISE";'
SETTINGS_NAME_OK = re.compile(r"^(?:services/settings-service\.js|pages/settings[^/]*\.js|pages/health\.js)$")
SETTINGS_ALLOWED = {
    # the Settings page's one block-only text that names what the long scan bans in the block: the one way a confirmation is shown (nothing else may call it)
    "pages/settings.js": [("block", "ask: function (options) { return parts.Dialog.open(options); }")],
    SETTINGS_SERVICE: [("outside", "function create(Base) {"), ("outside", "var Api = Base;"), ("outside", "var Slow = clientOf(Base);"),
                       ("outside", 'function sendPreview(Api, body) { return Api.settingsPost("/api/digest/preview", body); }')]
                      + [("outside", f'return Api.settingsPost("{p}", body);') for p in SETTINGS_PATHS if p != "/api/digest/preview"]
                      + [("outside", 'function clientOf(Base) {\n    if (Base && typeof Base.create === "function") return Base.create({timeoutMs: LIMIT_MS});\n    return Base;\n  }'),
                         ("outside", 'var api = create(link("Api", "./api-client.js"));')],
}
SETTINGS_CASES = json.loads((Path(__file__).parent / "settings_scan_cases.json").read_text(encoding="utf-8"))   # [name, target, one line added]; the Node harness reads the same file


def _settings_problems(files):
    problems = []
    for rel in sorted(files):
        text = files[rel]
        if rel not in SETTINGS_FILES:   # (the practice service may write the one path the two lists share, and only as its exact call: the Practice section)
            problems += [f"{rel}: names {name}" for name in SETTINGS_NAMES if name in text and not (rel == PRACTICE_SERVICE and name in PRACTICE_PATHS)]
        if not SETTINGS_NAME_OK.match(rel) and "SettingsService" in text:
            problems.append(f"{rel}: names SettingsService")
        if rel == SETTINGS_SERVICE or SETTINGS_PAGE.match(rel):
            problems += [f"{rel}: names {m.group(0)}" for m in [SETTINGS_REAL_ORDERS.search(text)] if m]
        if SETTINGS_PAGE.match(rel):
            problems += [f"{rel}: a settings page file names {m.group(0)}" for m in [SETTINGS_PAGE_BANNED.search(text) or SETTINGS_PAGE_BANNED_MORE.search(_screener_block(rel, text)[0])] if m]
            problems += _screener_scan(rel, text, SETTINGS_LINK_NAMES)
            for n, line in enumerate(text.split("\n"), 1):   # a typed word is written only as the `typed:` option of a dialog
                for m in SETTINGS_WORD_LITERAL.finditer(line):
                    if not re.search(r"\btyped\s*:\s*$", line[:m.start()]):
                        problems.append(f"{rel}:{n}: the word {m.group(2)} outside a `typed:` option")
    svc = files.get(SETTINGS_SERVICE)
    if svc is None:
        return problems + [f"{SETTINGS_SERVICE}: missing"]
    problems += _screener_scan(SETTINGS_SERVICE, svc, set())
    problems += [f"{SETTINGS_SERVICE}: names {m.group(0)}" for m in [SETTINGS_SERVICE_BANNED.search(svc)] if m]
    seen = []
    for n, line in enumerate(svc.split("\n"), 1):   # (every line, comment lines included)
        for m in re.finditer(r"\bApi\s*\.\s*(\w+)", line):
            call = SETTINGS_CALL.match(line, m.start())
            if m.group(1) != "settingsPost" or call is None:
                problems.append(f"{SETTINGS_SERVICE}:{n}: an Api call that is not Api.settingsPost(\"<one of the seven>\", body)")
            else:
                seen.append(call.group(1))
        for m in re.finditer("settingsPost", line):
            if not (line[max(m.start() - 4, 0):m.start()] == "Api." and SETTINGS_CALL.match(line, m.start() - 4)):
                problems.append(f"{SETTINGS_SERVICE}:{n}: settingsPost is not one of the seven allowed calls")
        if "/api/" in SETTINGS_CALL.sub("", line):
            problems.append(f"{SETTINGS_SERVICE}:{n}: names an address other than as one of the seven calls")
    if sorted(seen) != sorted(SETTINGS_PATHS):
        problems.append(f"{SETTINGS_SERVICE}: needs exactly one Api.settingsPost of each of the seven paths (found {sorted(seen)})")
    if sorted(m.group(2) for m in SETTINGS_WORD_LITERAL.finditer(svc)) != ["ENABLE", "OFF", "RAISE", "REAL"] or svc.count(SETTINGS_WORDS_LINE) != 1:
        problems.append(f"{SETTINGS_SERVICE}: the four typed words must each be written once, as the four constants")
    return problems


# Practice (stage 9b, part 1): the fourth frozen list of sending addresses. The Api client holds `var PRACTICE_POSTS = Object.freeze([...]);` with exactly the nine paths of PRACTICE_PATHS and
# one constant for the practice prefix (rules: _practice_list_problems above). Under next/, comments included:
#  - the text `/demo` stands in no file but services/api-client.js (and there once);
#  - `PRACTICE_POSTS` and `PRACTICE_BASE` are named in no file but the Api client; `practicePost` and `practiceGet` in no file but the client and services/practice-service.js;
#  - the names of the nine are written in no file but those two (rule: _banned_in), and "/api/dismiss", "/api/restore", "/api/ask" in none at all;
#  - in the service (its rules are proved here with tests/practice_scan_cases.json on a stub, and hold the real file too) every `practicePost` is `Api.practicePost("<one of the nine>", `, every
#    `practiceGet` is `Api.practiceGet("/api/<a lower-case letter>...`, and once the exact sending calls are taken out no line names any banned address; no backtick and no escaped letter on any line.
# POST_PATHS, REPLAY_ACTIONS and SETTINGS_POSTS are untouched; the one path the settings list and this list share is the reset, which each method sends to its own side only.
PRACTICE_CALL = re.compile(r'Api\.practicePost\("(' + "|".join(re.escape(x) for x in PRACTICE_PATHS) + r')", ')
PRACTICE_READ = re.compile(r'Api\.practiceGet\("/api/[a-z]')
PRACTICE_CLIENT_NAMES = ("PRACTICE_POSTS", "PRACTICE_BASE")
PRACTICE_NAMES = ("practicePost", "practiceGet")
PRACTICE_CASES = json.loads((Path(__file__).parent / "practice_scan_cases.json").read_text(encoding="utf-8"))   # [name, target, one line added, the rule it must fail on (null: it must pass)]; the Node harness reads the same file
PRACTICE_STUB = "\n".join(['(function () {', '  "use strict";', '  function create(Api) {', '    return Object.freeze({']
                          + [f'      send{i}: function (body) {{ return Api.practicePost("{p}", body); }},' for i, p in enumerate(PRACTICE_PATHS, 1)]
                          + ['      state: function () { return Api.practiceGet("/api/state"); }', '    });', '  }',
                             '  if (typeof module !== "undefined" && module.exports) module.exports = {create: create};', '})();', ''])


def _practice_problems(files):
    problems = []
    for rel in sorted(files):
        text = files[rel]
        if rel != API_CLIENT:
            problems += [f"{rel}: names /demo"] if "/demo" in text else []
            problems += [f"{rel}: names {name}" for name in PRACTICE_CLIENT_NAMES if name in text]
        if rel not in PRACTICE_FILES:
            problems += [f"{rel}: names {name}" for name in PRACTICE_NAMES if name in text]
    svc = files.get(PRACTICE_SERVICE)
    if svc is None:   # not written yet: nothing under next/ can name a practice address at all
        return problems
    for n, line in enumerate(svc.split("\n"), 1):   # (every line, comment lines included)
        problems += [f"{PRACTICE_SERVICE}:{n}: a backtick or an escaped letter"] if HARD_ANY.search(line) else []
        for m in re.finditer("practicePost", line):
            if not (line[max(m.start() - 4, 0):m.start()] == "Api." and PRACTICE_CALL.match(line, m.start() - 4)):
                problems.append(f"{PRACTICE_SERVICE}:{n}: practicePost is not one of the nine allowed calls")
        for m in re.finditer("practiceGet", line):
            if not (line[max(m.start() - 4, 0):m.start()] == "Api." and PRACTICE_READ.match(line, m.start() - 4)):
                problems.append(f"{PRACTICE_SERVICE}:{n}: practiceGet is not a read of a literal /api/ address")
        problems += [f"{PRACTICE_SERVICE}:{n}: names {b} other than as one of the nine calls" for b in _banned_in(PRACTICE_CALL.sub("", line)) if b != "a route built from pieces"]
    return problems


# Research (stage 9b, part 2): the fifth frozen list of sending addresses. The Api client holds `var RESEARCH_POSTS = Object.freeze([...]);` with exactly the two paths of RESEARCH_PATHS (rules:
# _research_list_problems above). Under next/, comments included:
#  - `RESEARCH_POSTS`, `okResearchPost` and `indexOfBody` are named in no file but the Api client; `researchPost` in no file but the client and services/research-service.js;
#  - the two paths are written in no file but those two (rule: _banned_in), and in the service only as `Api.researchPost("<one of the two>", {index: index})`, each exactly once: once the two
#    exact calls are taken out, no line of the service names either path, and no line holds a backtick or an escaped letter;
#  - the two reads this part adds, the position size and the trade cost ("/api/size", "/api/costs", read like "/api/order": whatever follows counts unless it is a letter, digit, "_" or
#    "-"), are named in no file outside services/ (so no page, model, state script or the shell itself can name them).
# POST_PATHS, REPLAY_ACTIONS, SETTINGS_POSTS and PRACTICE_POSTS are untouched, and no path is shared with any of them.
RESEARCH_CALL = re.compile(r'Api\.researchPost\("(' + "|".join(re.escape(x) for x in RESEARCH_PATHS) + r')", \{index: index\}\)')
RESEARCH_CLIENT_NAMES = ("RESEARCH_POSTS", "okResearchPost", "indexOfBody")
TOOL_READS = re.compile(r"/api/(?:size|costs)(?![A-Za-z0-9_\-])")
# (stage 9b, part 4) the reads of a stock are named by services alone too: no page, model or shell script names one, comments included
STOCK_READS = re.compile(r"/api/(?:stock|candles|search|lookup|announcements|news|my-portfolio)(?![A-Za-z0-9_\-])")
RESEARCH_CASES = json.loads((Path(__file__).parent / "research_scan_cases.json").read_text(encoding="utf-8"))   # [name, target, one line added, the rule it must fail on (null: it must pass)]; the Node harness reads the same file


def _research_problems(files):
    problems = []
    for rel in sorted(files):
        text = files[rel]
        if rel != API_CLIENT:
            problems += [f"{rel}: names {name}" for name in RESEARCH_CLIENT_NAMES if name in text]
        if rel not in RESEARCH_FILES:
            problems += [f"{rel}: names researchPost"] if "researchPost" in text else []
        if not rel.startswith("services/"):
            problems += [f"{rel}: names {m.group(0)} outside the services"] if (m := TOOL_READS.search(text)) else []
            problems += [f"{rel}: names {m.group(0)} outside the services"] if (m := STOCK_READS.search(text)) else []
    svc = files.get(RESEARCH_SERVICE)
    if svc is None:
        return problems + [f"{RESEARCH_SERVICE}: missing"]
    seen = []
    for n, line in enumerate(svc.split("\n"), 1):   # (every line, comment lines included)
        problems += [f"{RESEARCH_SERVICE}:{n}: a backtick or an escaped letter"] if HARD_ANY.search(line) else []
        for m in re.finditer("researchPost", line):
            call = RESEARCH_CALL.match(line, m.start() - 4) if line[max(m.start() - 4, 0):m.start()] == "Api." else None
            if call is None:
                problems.append(f"{RESEARCH_SERVICE}:{n}: researchPost is not one of the two allowed calls")
            else:
                seen.append(call.group(1))
        problems += [f"{RESEARCH_SERVICE}:{n}: names {lit} other than as one of the two calls" for lit in RESEARCH_PATHS if lit in RESEARCH_CALL.sub("", line)]
    if seen != RESEARCH_PATHS:
        problems.append(f"{RESEARCH_SERVICE}: needs exactly one Api.researchPost of each of the two paths (found {seen})")
    return problems


# Ask (stage 9b, part 3): the sixth frozen list of sending addresses. The Api client holds `var ASK_POSTS = Object.freeze([...]);` with exactly the one path of ASK_PATHS (rules:
# _ask_list_problems above). Under next/, comments included:
#  - `ASK_POSTS` and `askBody` are named in no file but the Api client; `askPost` in no file but the client and services/ask-service.js;
#  - the path is written in no file but the client (rule: _banned_in): the service names no address of the question at all. In the service `askPost` stands once, as
#    `Api.askPost(text, ticker, practice)` inside the one line of ASK_CALL_LINE, and `Api` is the shell's client or one it made with another time limit (ASK_CLIENT_LINE, once); the
#    service uses no other sending method of the client, and no line of it holds a backtick or an escaped letter;
#  - the read this part adds, today's news ("/api/news/today"), is named in no file outside services/.
# POST_PATHS, REPLAY_ACTIONS, SETTINGS_POSTS, PRACTICE_POSTS and RESEARCH_POSTS are untouched, and no path is shared with any of them.
ASK_CALL = "Api.askPost(text, ticker, practice)"
ASK_CALL_LINE = "ask: function (text, ticker, practice) { return Api.askPost(text, ticker, practice); },"
ASK_CLIENT_LINE = "var Api = own ? client.create({timeoutMs: ASK_TIMEOUT_MS}) : client;"
ASK_CLIENT_NAMES = ("ASK_POSTS", "askBody")
ASK_OTHER_SENDS = re.compile(r"\b(?:post|toolPost|settingsPost|practicePost|practiceGet|replayPost|replayGet|researchPost)\b")
NEWS_TODAY = "/api/news/today"
ASK_CASES = json.loads((Path(__file__).parent / "ask_scan_cases.json").read_text(encoding="utf-8"))   # [name, target, one line added, the rule it must fail on (null: it must pass)]; the Node harness reads the same file


def _ask_problems(files):
    problems = []
    for rel in sorted(files):
        text = files[rel]
        if rel != API_CLIENT:
            problems += [f"{rel}: names {name}" for name in ASK_CLIENT_NAMES if name in text]
        if rel not in (API_CLIENT, ASK_SERVICE):
            problems += [f"{rel}: names askPost"] if "askPost" in text else []
        if not rel.startswith("services/"):
            problems += [f"{rel}: names {NEWS_TODAY} outside the services"] if NEWS_TODAY in text else []
    svc = files.get(ASK_SERVICE)
    if svc is None:
        return problems + [f"{ASK_SERVICE}: missing"]
    for n, line in enumerate(svc.split("\n"), 1):   # (every line, comment lines included)
        problems += [f"{ASK_SERVICE}:{n}: a backtick or an escaped letter"] if HARD_ANY.search(line) else []
        for m in re.finditer("askPost", line):
            if not line.startswith(ASK_CALL, max(m.start() - 4, 0)) or m.start() < 4:
                problems.append(f"{ASK_SERVICE}:{n}: askPost is not the one allowed call")
        if ASK_OTHER_SENDS.search(line):
            problems.append(f"{ASK_SERVICE}:{n}: the question service uses another sending method of the client")
        if re.search(r"\bApi\s*=", line) and line.strip() != ASK_CLIENT_LINE:
            problems.append(f"{ASK_SERVICE}:{n}: Api is set other than on its one line")
    if svc.count("askPost") != 1 or svc.count(ASK_CALL_LINE) != 1 or svc.count(ASK_CLIENT_LINE) != 1:
        problems.append(f"{ASK_SERVICE}: needs exactly one Api.askPost(text, ticker, practice), in its one line, on the shell's own client")
    return problems


# The research tools (stage 9c): the seventh frozen list of sending addresses. The Api client holds `var TOOL_POSTS = Object.freeze([...]);` with exactly the four paths of TOOL_PATHS (rules:
# _tool_list_problems above). Under next/, comments included:
#  - the client's own names of it are written in no file but the Api client; `toolPost` in no file but the client and services/strategy-service.js;
#  - the four paths are written in no file but those two (rule: _banned_in), and in the service only as `Api.toolPost("<one of the four>", choices)`, each exactly once, and the service
#    uses no other sending method; no line of it holds a backtick or an escaped letter;
#  - the four service calls that start a run are named by pages/strategy-run.js alone.
# The other six lists are untouched, and no path is shared with any of them.
TOOL_CALL = re.compile(r'Api\.toolPost\("(' + "|".join(re.escape(x) for x in TOOL_PATHS) + r')", choices\)')
TOOL_CLIENT_NAMES = ("TOOL_POSTS", "TOOL_FIELDS", "TOOL_LISTS", "okToolPost", "toolBody")
TOOL_STARTS = ("runScreen", "runFactorBacktest", "runSignalLab", "runDeals")
TOOL_PAGE = "pages/strategy-run.js"
TOOL_OTHER_SENDS = re.compile(r"\b(?:post|settingsPost|practicePost|practiceGet|replayPost|replayGet|researchPost|askPost)\b")


def _tool_problems(files):
    problems = []
    for rel in sorted(files):
        text = files[rel]
        if rel != API_CLIENT:
            problems += [f"{rel}: names {name}" for name in TOOL_CLIENT_NAMES if name in text]
        if rel not in TOOL_FILES:
            problems += [f"{rel}: names toolPost"] if "toolPost" in text else []
        if rel not in (TOOL_SERVICE, TOOL_PAGE):
            problems += [f"{rel}: names {name}" for name in TOOL_STARTS if name in text]
    svc = files.get(TOOL_SERVICE)
    if svc is None:
        return problems + [f"{TOOL_SERVICE}: missing"]
    seen = []
    for n, line in enumerate(svc.split("\n"), 1):   # (every line, comment lines included)
        problems += [f"{TOOL_SERVICE}:{n}: a backtick or an escaped letter"] if HARD_ANY.search(line) else []
        for m in re.finditer("toolPost", line):
            call = TOOL_CALL.match(line, m.start() - 4) if line[max(m.start() - 4, 0):m.start()] == "Api." else None
            if call is None:
                problems.append(f"{TOOL_SERVICE}:{n}: toolPost is not one of the four allowed calls")
            else:
                seen.append(call.group(1))
        if TOOL_OTHER_SENDS.search(line):
            problems.append(f"{TOOL_SERVICE}:{n}: the strategy service uses another sending method of the client")
        left = TOOL_CALL.sub("", line)
        problems += [f"{TOOL_SERVICE}:{n}: names {lit} other than as one of the four calls" for lit in TOOL_PATHS if re.search(re.escape(lit) + r"(?![A-Za-z0-9_\-])", left)]
    if seen != TOOL_PATHS:
        problems.append(f"{TOOL_SERVICE}: needs exactly one Api.toolPost of each of the four paths (found {seen})")
    return problems


# Sound (stage 9b, part 3, calls P9 and P10): the dashboard never receives, records or sends sound. Under next/, in EVERY file (scripts, the page, the stylesheets; comments included, any
# letter case): no name of the browser's recording, audio-processing or socket interfaces (SOUND_BANNED) anywhere; and the two speech interfaces the voice part uses (the browser's own
# speech-to-text and read-aloud: VOICE_NAMES) in no file but pages/voice.js, which a later task writes. A text scan cannot see a name built from pieces: the browser request log of the
# stage check is the backstop, as for every other rule here.
SOUND_BANNED = re.compile(r"(?i)getUserMedia|MediaRecorder|AudioContext|mediaDevices|WebSocket|MediaStream|AudioWorklet|RTCPeerConnection|createMediaStreamSource|ScriptProcessor")
VOICE_NAMES = re.compile(r"(?i)speech\s*recognition|speech\s*synthesis|speech\s*grammar")
VOICE_FILE = "pages/voice.js"


def _sound_problems(files):
    problems = []
    for rel in sorted(files):
        for n, line in enumerate(files[rel].split("\n"), 1):
            if m := SOUND_BANNED.search(line):
                problems.append(f"{rel}:{n}: names the sound interface {m.group(0)}")
            if rel != VOICE_FILE and (m := VOICE_NAMES.search(line)):
                problems.append(f"{rel}:{n}: names the speech interface {m.group(0)} outside {VOICE_FILE}")
    return problems


# Review of tasks 9 and 10: text scans cannot be complete (the browser request log of the --stage checks is the real backstop), so these rules close the bypasses the review found, in
# the two services and in every page file of the Screener and of System health, on EVERY line (comment lines included):
#  - no backtick (a template text can hold a line that looks like a comment, or a call written across lines) and no backslash-u or backslash-x escape (a name spelled with escapes);
#  - services: no `arguments`, no `...` (rest or spread), no Object.values/entries/assign/keys/getOwnPropertyNames, no Array.from, no .find( or .filter( (nothing is looked up
#    among what the injected client holds);
#  - page files: no `arguments`, no `...`, no Object.values/entries/getOwnPropertyNames/getOwnPropertyDescriptors, no Object.assign onto a linked script; inside the registration block the word IDEV only on the exact lines of
#    HARD_IDEV_LINES (finding the shell's own scripts, registering the page, publishing it), so the block cannot enumerate what the shell published.
# A legitimate line that trips a rule is restructured; an exception is one exact text with its reason.
HARD_SERVICE = re.compile(r"^services/(?:screener|health|settings|practice|ask)-service\.js$")   # (part 3: the question service joins)
HARD_PAGE = re.compile(r"^pages/(?:screener|health|settings)[^/]*\.js$")
HARD_ANY = re.compile(r"`|\\[ux][0-9A-Fa-f{]")
HARD_SERVICE_BANNED = re.compile(r"\barguments\b|\.\.\.|\bObject\s*\.\s*(?:values|entries|assign|keys|getOwnPropertyNames|getOwnPropertyDescriptors?)\b|\bArray\s*\.\s*from\b|\.\s*(?:find|findIndex|filter)\s*\(")
HARD_PAGE_BANNED = re.compile(r"\barguments\b|\.\.\.|\bObject\s*\.\s*(?:values|entries|getOwnPropertyNames|getOwnPropertyDescriptors?)\b|\bObject\s*\.\s*assign\s*\(\s*link\b")
HARD_IDEV_LINES = {
    'function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }',
    'function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }',
    'function publish(api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ScreenerPage = api; } }',
    'function publish(api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.HealthPage = api; } }',
    'if (typeof window === "undefined" || !window.IDEV || !NEEDED.every(function (n) { return !!window.IDEV[n]; })) return;',
    'window.IDEV.App.register("screener", create(browserDeps(window, document, {Screener: window.IDEV.ScreenerService, Model: window.IDEV.ScreenerModel, Loader: window.IDEV.Loader,',
    'Address: window.IDEV.Address, DetailDrawer: window.IDEV.DetailDrawer, App: window.IDEV.App})));',
    'window.IDEV.App.register("health", create(browserDeps(window, document, {Health: window.IDEV.HealthService, Model: window.IDEV.HealthModel, Loader: window.IDEV.Loader, App: window.IDEV.App,',
    'Settings: window.IDEV.SettingsPage, Address: window.IDEV.Address})));',
    # the Settings page (found and made by System health's second tab, never registered as a page of its own)
    'function publish(api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.SettingsPage = api; } }',
    'return create(browserDeps(window, document, {Settings: window.IDEV.SettingsService, Model: window.IDEV.SettingsModel, Loader: window.IDEV.Loader, Health: window.IDEV.HealthService,',
    'Dialog: window.IDEV.ConfirmationDialog, Toast: window.IDEV.Toast, App: window.IDEV.App}));',
}


def _hard_problems(files):
    problems = []
    for rel in sorted(files):
        service, page = bool(HARD_SERVICE.match(rel)), bool(HARD_PAGE.match(rel))
        if not (service or page):
            continue
        text = files[rel]
        banned = HARD_SERVICE_BANNED if service else HARD_PAGE_BANNED
        for n, line in enumerate(text.split("\n"), 1):
            for m in (HARD_ANY.search(line), banned.search(line)):
                if m:
                    problems.append(f"{rel}:{n}: names {m.group(0)!r}")
        if page:
            _, inside, bad = _screener_block(rel, text)
            for line in inside.split("\n"):
                if "IDEV" in line and line.strip() not in HARD_IDEV_LINES:
                    problems.append(f"{rel}: the registration block names IDEV in a line that is not one of the exact allowed lines: {line.strip()[:70]!r}")
    return problems


def _post_problems(files):
    """A plain rule with no parsing: in every .js file except services/api-client.js, each raw occurrence of the word `post` (lines whose
    trimmed text starts with // are skipped) must start post("<literal>" followed by , or ) with the literal in the file's allow-list; the
    one other use is the stop flow's wrapper key in app.js. files: {relative path: text}. Returns problems naming file and line."""
    problems = []
    for rel in sorted(files):
        raw = text = files[rel]
        problems += [f"{rel}: names {b}" for b in _banned_in(raw, rel)]   # read on the whole file, the lists included
        if rel == API_CLIENT:
            list_problems, text = _api_list_problems(raw)
            problems += list_problems
        if rel.endswith(".html"):   # the same network rule as the scripts, and no script of its own and no inline handler
            for n, line in enumerate(raw.split("\n"), 1):
                if NETWORK_HTML.search(line):
                    problems.append(f"{rel}:{n}: a network call or form in html")
            problems += [f"{rel}: a <script> without src" for t in SCRIPT_TAG.findall(raw) if not re.search(r"\bsrc\s*=", t, re.I)]
            if INLINE_HANDLER.search(raw):
                problems.append(f"{rel}: an on<event>= attribute")
        if rel == SETTINGS_SERVICE:   # its seven calls are rules of the Settings section; what is left once they are taken out must not name the approvals root
            text = _scan_text(rel, raw)
        if APPROVALS_ROOT in text:
            if rel != APPROVALS:
                problems.append(f"{rel}: names {APPROVALS_ROOT}")
            else:   # what is left once the three allowed calls are taken out must not name it
                for n, line in enumerate(text.split("\n"), 1):
                    left = line if line.strip().startswith("//") else ALLOWED_CALL.sub("", line)
                    if APPROVALS_ROOT in left:
                        problems.append(f"{rel}:{n}: names {APPROVALS_ROOT} other than as one of its three calls")
        if not rel.endswith(".js") or rel == API_CLIENT:
            continue
        allowed = POST_ALLOW.get(rel, set())
        for n, line in enumerate(text.split("\n"), 1):
            if NETWORK.search(line):
                problems.append(f"{rel}:{n}: a network call outside the Api client")
            if line.strip().startswith("//"):
                continue
            for m in re.finditer(r"\bpost\b", line):
                rest = line[m.start():]
                lit = re.match(r'post\("([^"\\]+)"\s*[,)]', rest)
                if (lit and lit.group(1) in allowed) or (rel == "app.js" and rest.startswith(WRAPPER_KEY)):
                    continue
                problems.append(f"{rel}:{n}: `post` is not a call with an allowed literal path")
    return problems + _replay_problems(files) + _screener_problems(files) + _health_problems(files) + _settings_problems(files) + _practice_problems(files) + _research_problems(files) + _ask_problems(files) + _tool_problems(files) + _sound_problems(files) + _hard_problems(files)


def _post_literals(text):
    return {m for line in text.split("\n") if not line.strip().startswith("//") for m in re.findall(r'\bpost\("([^"\\]+)"', line)}


def _next_texts():
    return {f.relative_to(NEXT).as_posix(): f.read_text(encoding="utf-8") for f in NEXT.rglob("*") if f.suffix in (".js", ".html", ".css")}


def test_the_only_posts_under_next_are_the_allow_list_per_file():
    texts = _next_texts()
    assert _post_problems(texts) == []
    assert _post_literals(texts["app.js"]) == {"/api/kill-switch"}
    assert _post_literals(texts["services/portfolio-service.js"]) == {"/api/groww-report", "/api/groww/refresh"}
    assert _post_literals(texts[APPROVALS]) == APPROVAL_LITERALS
    assert [texts[APPROVALS].count(f'post("{lit}"') for lit in sorted(APPROVAL_LITERALS)] == [1, 1, 1]   # one call each
    assert [k for k, t in texts.items() if APPROVALS_ROOT in _scan_text(k, t)] == [APPROVALS]
    assert not [k for k, t in texts.items() if _banned_in(t, k)]
    assert [k for k, t in texts.items() if "/api/kill-switch" in _scan_text(k, t)] == ["app.js"]
    assert _api_list_problems(texts[API_CLIENT])[0] == []   # the six paths: each once, in the one frozen list of the Api client
    assert [texts[API_CLIENT].count(f'"{lit}"') for lit in POST_PATHS] == [1] * 6
    assert "index.html" in texts
    assert len([k for k in texts if k.endswith(".js")]) >= 20   # the scan really walked the tree
    assert "fetch" in texts["services/api-client.js"]           # the one file the network rule leaves out


def test_the_post_scan_fails_on_every_way_round_the_allow_list():
    base = _next_texts()
    assert _post_problems(base) == []

    def put(rel, text):
        return {**base, rel: text}

    def add(rel, line):
        return put(rel, base[rel] + "\n" + line + "\n")

    bads = {
        "settings post in a page": put("pages/overview.js", 'IDEV.Api.post("/api/settings", {});'),
        "single quotes": put("pages/overview.js", "Api.post('/api/other', {});"),
        "unknown post": put("pages/portfolio.js", 'Api.post("/api/other", {});'),
        "post appended to format.js (regex quotes in it)": add("components/format.js", 'Api.post("/api/other", {});'),
        "bracket call": put("pages/portfolio.js", 'Api["post"]("/api/x");'),
        "post kept in a variable": put("pages/portfolio.js", 'const p = Api.post; p("/api/x");'),
        ".call": put("pages/portfolio.js", 'Api.post.call(Api, "/api/x");'),
        ".apply": put("pages/portfolio.js", 'Api.post.apply(Api, ["/api/x"]);'),
        ".bind": put("pages/portfolio.js", 'Api.post.bind(Api)("/api/x");'),
        "optional call": put("pages/portfolio.js", 'Api.post?.("/api/x");'),
        "destructured": put("pages/portfolio.js", 'var {post: send} = Api; send("/api/x");'),
        "computed path": put("pages/portfolio.js", "Api.post(path, {});"),
        "concatenated path": put("pages/portfolio.js", 'Api.post("/api/" + x, {});'),
        "template path": put("pages/portfolio.js", "Api.post(`/api/x`, {});"),
        "no argument": put("pages/portfolio.js", "Api.post();"),
        "spaced call": put("pages/portfolio.js", 'Api . post ( "/api/other" , {});'),
        "kill-switch literal in a second file": put("pages/gallery.js", 'Api.post("/api/kill-switch", {});'),
        "groww post in another file": put("pages/overview.js", 'Api.post("/api/groww/refresh", {});'),
        "groww literal changed": put("services/portfolio-service.js", base["services/portfolio-service.js"].replace('"/api/groww-report"', '"/api/groww-reportx"')),
        "stray post after a comment slash on the same line": put("pages/overview.js", 'var a = 1; // x\nvar b = 2; Api.post("/api/other", {}); // y'),
        "wrapper key outside app.js": put("pages/overview.js", "var o = {post: function (path, body) {}};"),
        "fetch": put("pages/overview.js", 'fetch("/api/x", {method: "POST"});'),
        "sendBeacon": put("pages/overview.js", 'navigator.sendBeacon("/api/x");'),
        "form submit": put("pages/overview.js", "form.submit();"),
        "requestSubmit": put("pages/overview.js", "form.requestSubmit();"),
        "dynamic import": put("pages/overview.js", 'import("/x.js");'),
        "XMLHttpRequest": put("pages/overview.js", "new XMLHttpRequest();"),
        "form in index.html": put("index.html", base["index.html"] + '\n<form method="post"></form>\n'),
        "settings named in a comment": put("pages/overview.js", "// POST /api/settings later"),
        "approvals action route named": put("pages/overview.js", 'var u = "/api/approvals/approve";'),
        "an approval literal in a page file": put("pages/overview.js", 'IDEV.Api.post("/api/approvals/approve", {id: x});'),
        "an approval literal in the other services": put("services/portfolio-service.js", base["services/portfolio-service.js"] + '\nApi.post("/api/approvals/reject", {id: x});\n'),
        "an approval literal in app.js": put("app.js", base["app.js"] + '\nApi.post("/api/approvals/approve", {id: x});\n'),
        "approvals root in a page comment": put("pages/overview.js", "// the offers live under /api/approvals/ somewhere"),
        "approvals enable in the service": add(APPROVALS, 'Api.post("/api/approvals/enable", {});'),
        "approvals enable in the service, in a comment": add(APPROVALS, "// /api/approvals/enable"),
        "approvals budget in a page": put("pages/overview.js", 'var u = "/api/approvals/budget";'),
        "approvals max-order in a page": put("pages/overview.js", 'var u = "/api/approvals/max-order";'),
        "approvals state in a page": put("pages/overview.js", 'var u = "/api/approvals/state";'),
        "a fourth approvals literal in the service": add(APPROVALS, 'Api.post("/api/approvals/other", {id: id});'),
        "a fourth approvals literal that is only read": add(APPROVALS, 'var x = "/api/approvals/list";'),
        "a concatenated approvals path": add(APPROVALS, 'Api.post("/api/approvals/" + action, {id: id});'),
        "a template approvals path": add(APPROVALS, "Api.post(`/api/approvals/${action}`, {id: id});"),
        "the review literal in single quotes": put(APPROVALS, base[APPROVALS].replace('"/api/approvals/review"', "'/api/approvals/review'")),
        "the review literal changed": put(APPROVALS, base[APPROVALS].replace('"/api/approvals/review"', '"/api/approvals/reviewx"')),
        "an approval literal moved to a comment": put(APPROVALS, base[APPROVALS].replace('Api.post("/api/approvals/review", {id: id})', 'Api.post(path, {id: id}) // post("/api/approvals/review"')),
        "an approval post with an allowed literal but the words post stray": add(APPROVALS, "var p = Api.post;"),
        "a bad post in the service": add(APPROVALS, 'Api.post("/api/other", {});'),
        "dismiss in a comment": put("pages/overview.js", "// POST /api/dismiss later"),
        "dismiss in a page": put("pages/overview.js", 'var u = "/api/dismiss";'),
        "restore": put("pages/overview.js", 'var u = "/api/restore";'),
        "ask": put("pages/overview.js", 'var u = "/api/ask";'),
        "reset": put("pages/overview.js", 'var u = "/api/reset";'),
        "practice": put("pages/overview.js", 'var u = "/api/practice/switch";'),
        "order quoted": put("pages/overview.js", 'var u = "/api/order";'),
        "order with a path": put("pages/overview.js", 'var u = "/api/order/1";'),
        "demo api": put("pages/overview.js", 'var u = "/demo/api/state";'),
        "the practice prefix alone": put("pages/overview.js", 'var u = "/demo";'),
        "the practice prefix in a comment": put("pages/overview.js", "// the practice side is under /demo"),
        "close quoted": put("pages/overview.js", 'var u = "/api/close";'),
        "close in a comment": put("pages/overview.js", "// POST /api/close here"),
        "close with a query": put("pages/overview.js", 'var u = "/api/close?x=1";'),
        "stop in single quotes": put("pages/overview.js", "var u = '/api/stop';"),
        "stop in backticks": put("pages/overview.js", "var u = `/api/stop`;"),
        "stop with a path": put("pages/overview.js", 'var u = "/api/stop/1";'),
        "a practice path in the settings service": add(SETTINGS_SERVICE, 'var u = "/api/order/cancel";'),
        "a practice path in the portfolio service": add("services/portfolio-service.js", 'var u = "/api/practice/sell";'),
        "a seventh path in the Api client's list": put(API_CLIENT, base[API_CLIENT].replace('"/api/approvals/reject"\n', '"/api/approvals/reject",\n    "/api/other"\n')),
        "a banned route added to the Api client's list": put(API_CLIENT, base[API_CLIENT].replace('"/api/approvals/reject"\n', '"/api/approvals/reject",\n    "/api/settings"\n')),
        "a banned approvals route added to the list": put(API_CLIENT, base[API_CLIENT].replace('"/api/approvals/reject"\n', '"/api/approvals/reject",\n    "/api/approvals/enable"\n')),
        "a path dropped from the list": put(API_CLIENT, base[API_CLIENT].replace('    "/api/groww-report",\n', "")),
        "a path twice in the list": put(API_CLIENT, base[API_CLIENT].replace('"/api/kill-switch",\n', '"/api/kill-switch",\n    "/api/kill-switch",\n')),
        "the list written twice": add(API_CLIENT, 'var POST_PATHS = Object.freeze(["/api/kill-switch"]);'),
        "the list not frozen": put(API_CLIENT, base[API_CLIENT].replace("var POST_PATHS = Object.freeze([", "var POST_PATHS = ([")),
        "a list path written again outside the list": add(API_CLIENT, 'var again = "/api/kill-switch";'),
        "an approvals path in a comment of the Api client": add(API_CLIENT, "// POST /api/approvals/approve"),
        "an expression in the list": put(API_CLIENT, base[API_CLIENT].replace('"/api/approvals/reject"\n', '"/api/approvals/reject",\n    "/api/" + "x"\n')),
        "the factor backtest post in a page file": put("pages/overview.js", 'IDEV.Api.post("/api/factor-backtest", {});'),
        "the signal lab in the strategy service": put("services/strategy-service.js", base["services/strategy-service.js"] + '\nvar u = "/api/signal-lab";\n'),
        "the backtest in single quotes": put("pages/overview.js", "var u = '/api/backtest';"),
        "the screen in backticks": put("pages/overview.js", "var u = `/api/screen`;"),
        "the screen with a query": put("pages/overview.js", 'var u = "/api/screen?x=1";'),
        "the screen in a comment": put("pages/overview.js", "// POST /api/screen later"),
        "the jobs list named in a comment": put("pages/overview.js", "// the jobs live at /api/jobs"),
        "the jobs list in the strategy service": add("services/strategy-service.js", 'Api.get("/api/jobs");'),
        "the integration run": put("pages/overview.js", 'var u = "/api/integration/run";'),
        "the backtest route built from two literals": put("services/strategy-service.js", base["services/strategy-service.js"] + '\nvar u = "/api/" + "backtest";\n'),
        "a route built from a slash-less start": put("services/strategy-service.js", base["services/strategy-service.js"] + '\nvar u = "/api" + "/jobs";\n'),
        "a route built in a template": put("services/strategy-service.js", base["services/strategy-service.js"] + "\nvar u = `/api/${x}`;\n"),
        "the backtest added to the Api client's list": put(API_CLIENT, base[API_CLIENT].replace('"/api/approvals/reject"\n', '"/api/approvals/reject",\n    "/api/backtest"\n')),
        "the signal lab added to the Api client's list": put(API_CLIENT, base[API_CLIENT].replace('"/api/approvals/reject"\n', '"/api/approvals/reject",\n    "/api/signal-lab"\n')),
        "the order route in single quotes": put("pages/overview.js", "var u = '/api/order';"),
        "the order route in backticks": put("pages/overview.js", "var u = `/api/order`;"),
        "the order route in a comment": put("pages/overview.js", "// POST /api/order here"),
        "the order route with a query": put("pages/overview.js", 'var u = "/api/order?x=1";'),
        "settings in single quotes": put("pages/overview.js", "var u = '/api/settings';"),
        "settings in backticks": put("pages/overview.js", "var u = `/api/settings`;"),
        "dismiss in backticks": put("pages/overview.js", "var u = `/api/dismiss`;"),
        "restore in single quotes": put("pages/overview.js", "var u = '/api/restore';"),
        "ask in backticks": put("pages/overview.js", "var u = `/api/ask`;"),
        "reset in single quotes": put("pages/overview.js", "var u = '/api/reset';"),
        "practice in backticks": put("pages/overview.js", "var u = `/api/practice/x`;"),
        "budget in single quotes": put("pages/overview.js", "var u = '/api/approvals/budget';"),
        "max-order in backticks": put("pages/overview.js", "var u = `/api/approvals/max-order`;"),
        "enable in single quotes": put("pages/overview.js", "var u = '/api/approvals/enable';"),
        "state in backticks": put("pages/overview.js", "var u = `/api/approvals/state`;"),
        "demo api in backticks": put("pages/overview.js", "var u = `/demo/api/state`;"),
        "html: fetch in index.html": put("index.html", base["index.html"] + '\n<p>fetch("/api/x")</p>\n'),
        "html: XMLHttpRequest in index.html": put("index.html", base["index.html"] + "\nnew XMLHttpRequest()\n"),
        "html: sendBeacon in index.html": put("index.html", base["index.html"] + "\nnavigator.sendBeacon('/x')\n"),
        "html: WebSocket in index.html": put("index.html", base["index.html"] + "\nnew WebSocket('x')\n"),
        "html: EventSource in index.html": put("index.html", base["index.html"] + "\nnew EventSource('x')\n"),
        "html: an upper-case FORM": put("index.html", base["index.html"] + "\n<FORM action='/x'></FORM>\n"),
        "html: an inline script": put("index.html", base["index.html"] + "\n<script>var a = 1;</script>\n"),
        "html: an inline module script": put("index.html", base["index.html"] + '\n<script type="module">var a = 1;</script>\n'),
        "html: an upper-case inline SCRIPT": put("index.html", base["index.html"] + "\n<SCRIPT>var a = 1;</SCRIPT>\n"),
        "html: a script tag split over lines with no src": put("index.html", base["index.html"] + '\n<script\n  type="text/javascript"\n>x</script>\n'),
        "html: onclick": put("index.html", base["index.html"].replace('<button id="stop"', '<button onclick="x()" id="stop"')),
        "html: onload on body": put("index.html", base["index.html"].replace("<body ", '<body onload="x()" ')),
        "html: onerror on an image": put("index.html", base["index.html"] + '\n<img src="x" onerror=x()>\n'),
        "html: upper-case ONCLICK": put("index.html", base["index.html"] + '\n<a href="#" ONCLICK="x()">a</a>\n'),
        "html: a handler with no space before it": put("index.html", base["index.html"] + '\n<a href="#"onclick="x()">a</a>\n'),
        "html: a handler after a slash": put("index.html", base["index.html"] + "\n<img/onerror=x()>\n"),
        "html: a second html file with a script": put("extra.html", '<!DOCTYPE html><script>fetch("/x")</script>'),
        "approve call in app.js": put("app.js", base["app.js"] + '\nvar x = ApprovalsService.approve(id); post("/api/approvals/approve", {});\n'),
    }
    # every stage 7 name, spelled as a plain literal and as a comment (no `post` word, so only the name rule can catch it)
    for banned in ("/api/backtest", "/api/factor-backtest", "/api/signal-lab", "/api/jobs", "/api/integration/run", "/api/screen"):
        bads[f"{banned} as a plain literal"] = put("pages/overview.js", f'var u = "{banned}";')
        bads[f"{banned} in a comment"] = put("pages/overview.js", f"// {banned}")
        bads[f"{banned} in the strategy service"] = add("services/strategy-service.js", f'var u = "{banned}";')
    for name, files in bads.items():
        assert _post_problems(files) != [], name
    # a comment line that starts with // is skipped; the words postpone and compost are not the word post
    assert _post_problems(put("pages/overview.js", '// post("/api/other")\n// post it\nvar postpone = 1, compost = 2;')) == []
    # the orders list and the plain approvals read are not the banned routes
    assert _post_problems(put("pages/overview.js", 'var a = "/api/orders", b = "/api/approvals", c = "/api/order-x";')) == []
    # nor are other names that start like the practice ones, or the word demo without its slash
    assert _post_problems(put("pages/overview.js", 'var a = "/api/stops", b = "/api/stop-x", c = "/api/closed", d = "/api/close_x", e = page === "demo";')) == []
    # the paper accounts read, "/api/screen-x" and a comment explaining the pieces rule are not banned (the screener route itself, stage 8b, is the service's alone: see
    # test_the_screener_route_is_named_in_the_screener_service_alone and test_the_screener_scan_fails_on_every_way_to_send_from_the_screener)
    assert _post_problems(put("pages/overview.js", 'var b = "/api/screen-x", c = "/api/paper-accounts";')) == []
    assert _post_problems(put("pages/overview.js", '// a path such as "/api/" + name is refused\nvar a = 1;')) == []
    # the page's own scripts with src, and words that only contain "on", are fine in html
    assert _post_problems(put("index.html", base["index.html"] + '\n<script src="/x.js"></script><p data-on="1">a on= b</p>\n')) == []


def test_the_allow_list_skips_links_and_dotfiles(tmp_path):
    import os
    (tmp_path / "ok.css").write_text("a")
    (tmp_path / ".hid.css").write_text("a")
    outside = tmp_path.parent / (tmp_path.name + "_secret.css")
    outside.write_text("secret")
    folder = tmp_path / "f"
    folder.mkdir()
    (folder / "real.js").write_text("x")
    try:
        os.symlink(outside, folder / "out.css")
        os.symlink(folder / "real.js", folder / "in.js")
    except (OSError, NotImplementedError):
        pytest.skip("symlinks not supported")
    assert set(ui._next_allow_list(folder)) == {"/next/static/real.js"}


def test_a_listed_file_that_vanished_answers_404(shell_server, monkeypatch):
    monkeypatch.setattr(ui, "_next_allowed", {"/next/static/gone.js": NEXT / "gone.js"})
    status, r, body = _get(shell_server, "/next/static/gone.js")
    assert status == 404 and r.getheader("X-Content-Type-Options") == "nosniff"


def test_old_pages_on_the_live_groww_fake_setup(two_pages):  # noqa: F811
    base = two_pages[0]
    for p in ("/", "/demo", "/screener", "/replay"):
        status, page = _json_get(base + p)
        assert status == 200 and 'data-shell="idev25"' not in page, p


def test_the_shell_links_the_app_icons_the_server_already_serves(shell_server):
    body = _get(shell_server, "/next")[2]
    assert '<link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png">' in body
    assert '<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">' in body and "manifest" not in body.lower()
    for path in ("/icons/icon-192.png", "/icons/apple-touch-icon.png"):
        status, resp, _ = _get(shell_server, path)
        assert status == 200 and resp.getheader("Content-Type") == "image/png", path


# ---- the Stop registration (final review): set once, only by app.js; read only by the drawer ------------------------------------------------
EMERGENCY_SET_OK = {"app.js", "components/confirmation-dialog.js"}
EMERGENCY_GET_OK = {"components/detail-drawer.js", "components/confirmation-dialog.js", "pages/palette.js"}   # (stage 9b, part 3: the search dialog is a third modal, so it carries Stop too)


def _emergency_problems(files):
    out = []
    for rel, text in sorted(files.items()):
        if not rel.endswith((".js", ".html")):
            continue
        code = "\n".join(line for line in text.split("\n") if not line.strip().startswith("//"))
        if "setEmergency" in code and rel not in EMERGENCY_SET_OK:
            out.append(f"{rel}: names setEmergency")
        if "getEmergency" in code and rel not in EMERGENCY_GET_OK:
            out.append(f"{rel}: names getEmergency")
        if re.search(r"\bemergency\s*=[^=]", code) and rel not in EMERGENCY_GET_OK:
            out.append(f"{rel}: assigns emergency")
    return out


def test_the_stop_registration_is_set_only_by_the_shell_and_read_only_by_the_drawer():
    texts = _next_texts()
    assert _emergency_problems(texts) == []
    assert texts["app.js"].count("setEmergency(") == 1 and "getEmergency(" in texts["components/detail-drawer.js"]
    # the search dialog reads it once, to draw the Stop button and run the shell's own flow after closing itself; it never sets, keeps or changes it
    palette = "\n".join(line for line in texts["pages/palette.js"].split("\n") if not line.strip().startswith("//"))
    assert palette.count("getEmergency") == 2 and palette.count("deps.Dialog.getEmergency()") == 1 and "setEmergency" not in palette and not re.search(r"\bemergency\s*=[^=]", palette)
    assert palette.count("stop.run()") == 1 and palette.count(".run") == 2 and 'else if (act === "stop") { close(); if (stop && typeof stop.run === "function") Promise.resolve().then(' in palette
    dialog = texts["components/confirmation-dialog.js"]
    assert "if (emergency !== null) return;" in dialog and "Object.freeze({available: e.available, run: e.run})" in dialog   # first valid one only, frozen


def test_the_stop_registration_scan_fails_on_every_other_way_to_touch_it():
    base = _next_texts()

    def add(rel, line):
        return {**base, rel: base.get(rel, "") + "\n" + line + "\n"}

    bads = {
        "null from a page": add("pages/deals.js", "IDEV.ConfirmationDialog.setEmergency(null);"),
        "from the drawer": add("components/detail-drawer.js", "Dlg.setEmergency(null);"),
        "bracket": add("pages/research.js", 'D["setEmergency"](null);'),
        "kept in a variable": add("pages/research.js", "var f = D.setEmergency; f(null);"),
        "get in a page": add("pages/deals.js", "var e = D.getEmergency(); e.run = function () {};"),
        "get in app.js": add("app.js", "var e = dialog().getEmergency();"),
        "get in the answer panel": add("pages/ask-panel.js", "var e = D.getEmergency();"),
        "get in the voice file": add("pages/voice.js", "var e = D.getEmergency();"),
        "set from the search dialog": add("pages/palette.js", "deps.Dialog.setEmergency(null);"),
        "reassigned": add("pages/overview.js", "emergency = null;"),
        "new file": {**base, "pages/new.js": "D.setEmergency(null);"},
        "html comment": add("index.html", "<!-- setEmergency(null) -->"),
    }
    for name, files in bads.items():
        assert _emergency_problems(files), name


# ---- stylesheets name only same-origin paths ----------------------------------------------------------------------------------------------
CSS_URL = re.compile(r"""url\(\s*(["']?)([^)"']*)\1\s*\)""", re.I)
CSS_IMPORT = re.compile(r"@import\s+([^;]*);?", re.I)
OUTSIDE_URL = re.compile(r"^(?:[a-z][a-z0-9+.\-]*:|//|\\)", re.I)


def _css_url_problems(files):
    out = []
    for rel, text in sorted(files.items()):
        if not rel.endswith((".css", ".html")):
            continue
        code = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
        for m in CSS_URL.finditer(code):
            u = m.group(2).strip()
            if not u or OUTSIDE_URL.match(u) or re.search(r"[\s<>\"]", u):
                out.append(f"{rel}: url({u})")
        for m in CSS_IMPORT.finditer(code):
            rest = m.group(1).strip()
            t = re.match(r"""url\(\s*["']?([^)"']*)""", rest, re.I) or re.match(r"""["']([^"']*)""", rest)
            if not t or not t.group(1) or OUTSIDE_URL.match(t.group(1)):
                out.append(f"{rel}: @import {rest}")
    return out


def test_every_url_and_import_in_the_stylesheets_is_a_same_origin_path():
    texts = _next_texts()
    assert _css_url_problems(texts) == []
    assert 'url("/fonts/inter-latin.woff2")' in texts["styles/tokens.css"]


def test_the_stylesheet_scan_fails_on_every_outside_address():
    base = _next_texts()
    bads = {
        "https": "a{background:url(https://evil.example/x.png)}", "quoted http": "a{background:url('http://evil.example/x')}", "protocol-relative": 'a{background:url("//evil.example/x")}',
        "data": "a{background:url(data:image/png;base64,AAAA)}", "javascript": "a{background:url(javascript:alert(1))}", "import url": '@import url("https://evil.example/a.css");',
        "import string": "@import 'https://evil.example/a.css';", "import protocol-relative": '@import "//evil.example/a.css";', "import without a target": "@import foo;",
        "uppercase": "a{background:URL( HTTPS://evil.example/x )}", "empty": "a{background:url()}", "font": "@font-face{src:url(https://evil.example/f.woff2)}",
    }
    for name, css in bads.items():
        assert _css_url_problems({**base, "styles/new.css": css}), name
    assert _css_url_problems({**base, "index.html": base["index.html"] + '<div style="background:url(http://evil.example/x)"></div>'})
    ok = 'a{background:url("/img/x.png")} b{background:url(img/y.png)} @import "other.css"; @import url(/styles/z.css); /* url(https://evil.example/x) */'
    assert _css_url_problems({**base, "styles/ok.css": ok}) == []


# ---- the scripts the page loads from outside next/: only the pinned chart library, and it never names the dialog or the Stop registration ------------------
VENDOR_SRC = "/static/lightweight-charts.js"
VENDOR_FILE = NEXT.parent / "vendor" / "lightweight-charts.standalone.production.js"


def _outside_script_problems(index_html, vendor_text):
    out = []
    for src in re.findall(r"""<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']""", index_html, re.I):
        if src.startswith("/next/static/"):
            continue
        if src != VENDOR_SRC:
            out.append(f"index.html loads {src}")
    if re.search(r"setEmergency|getEmergency|ConfirmationDialog|\bIDEV\b", vendor_text):
        out.append("the chart library names the dialog, the Stop registration or IDEV")
    return out


def test_the_only_script_from_outside_next_is_the_chart_library_and_it_never_touches_the_stop_registration():
    html = (NEXT / "index.html").read_text(encoding="utf-8")
    assert _outside_script_problems(html, VENDOR_FILE.read_text(encoding="utf-8", errors="replace")) == []
    assert html.index(VENDOR_SRC) > 0 and html.count(VENDOR_SRC) == 1


def test_the_outside_script_scan_fails_on_every_other_script_or_a_vendor_that_touches_the_registration():
    html = (NEXT / "index.html").read_text(encoding="utf-8")
    ok = "var a = 1;"
    assert _outside_script_problems(html + '<script src="https://cdn.example/x.js"></script>', ok)
    assert _outside_script_problems(html + '<script src="//cdn.example/x.js"></script>', ok)
    assert _outside_script_problems(html + "<script src='/static/other.js'></script>", ok)
    assert _outside_script_problems(html + '<script  async src = "/next/../x.js" ></script>', ok)
    for bad in ("IDEV.ConfirmationDialog.setEmergency(null)", "window.IDEV", "x.getEmergency()", "ConfirmationDialog"):
        assert _outside_script_problems(html, ok + bad), bad


def test_the_replay_sends_under_next_are_exactly_the_seven_and_only_the_api_client_and_the_replay_service_name_them():
    texts = _next_texts()
    assert _replay_problems(texts) == []
    for name in ("replay/api", "replayPost", "replayGet"):
        assert sorted(k for k, t in texts.items() if name in t) == sorted(REPLAY_FILES), name
    for name in ("REPLAY_ACTIONS", "REPLAY_CREATE"):
        assert [k for k, t in texts.items() if name in t] == [API_CLIENT], name
    calls = [m.group(1) for line in texts[REPLAY_SERVICE].split("\n") if not line.strip().startswith("//") for m in REPLAY_CALL.finditer(line)]
    assert sorted(calls) == sorted(['"/replay/api/trials"'] + [f'"/replay/api/trial/" + s + "/{a}"' for a in REPLAY_WORDS]), calls   # seven calls, one each
    assert len(re.findall(r"replayPost", "\n".join(l for l in texts[REPLAY_SERVICE].split("\n") if not l.strip().startswith("//")))) == 7
    api = texts[API_CLIENT]
    assert len(REPLAY_DEF.findall(api)) == 1 and api.count("var REPLAY_ACTIONS") == 1 and api.count(REPLAY_CREATE_DEF) == 1
    assert re.findall(r'"([^"]+)"', REPLAY_DEF.findall(api)[0]) == REPLAY_WORDS
    assert _api_list_problems(api)[0] == [] and [api.count(f'"{lit}"') for lit in POST_PATHS] == [1] * 6   # the six-path list is as it was


def test_the_replay_scan_fails_on_every_way_round_the_replay_list():
    base = _next_texts()
    assert _post_problems(base) == []
    svc = REPLAY_SERVICE

    def put(rel, text):
        return {**base, rel: text}

    def add(rel, line):
        return put(rel, base[rel] + "\n" + line + "\n")

    words = REPLAY_DEF.search(base[API_CLIENT]).group(0)
    bads = {
        "a route to settings in the service": add(svc, 'Api.replayPost("/replay/api/trial/" + s + "/settings", {});'),
        "a route to the kill switch in the service": add(svc, 'Api.replayPost("/replay/api/trial/" + s + "/kill-switch", {});'),
        "a read word sent as a change": add(svc, 'Api.replayPost("/replay/api/trial/" + s + "/lookup", {});'),
        "a change with a computed path": add(svc, "Api.replayPost(path, {});"),
        "a change with a template path": add(svc, "Api.replayPost(`/replay/api/trial/${s}/end`, {});"),
        "a change with a computed action": add(svc, 'Api.replayPost("/replay/api/trial/" + s + "/" + action, {});'),
        "a change with another variable for the slug": add(svc, 'Api.replayPost("/replay/api/trial/" + x + "/end", {});'),
        "a change to a dashboard route": add(svc, 'Api.replayPost("/api/order", {});'),
        "a second create path": add(svc, 'Api.replayPost("/replay/api/trials2", {});'),
        "a spaced call": add(svc, 'Api . replayPost("/replay/api/trials", {});'),
        "the method kept in a variable": add(svc, "var p = Api.replayPost;"),
        "the method called through another client": add(svc, 'other.replayPost("/replay/api/trials", {});'),
        "a route built from pieces": add(svc, 'var u = "/replay/api/" + action;'),
        "a route built from pieces, slash-less": add(svc, 'var u = "/replay/api" + "/trials";'),
        "a plain fetch in the service": add(svc, 'fetch("/replay/api/trials", {method: "POST"});'),
        "the dashboard's own post in the service": add(svc, 'Api.post("/replay/api/trials", {});'),
        "a replay send in a page": put("pages/overview.js", 'IDEV.Api.replayPost("/replay/api/trials", {});'),
        "a replay send in a page, in a comment": put("pages/overview.js", "// IDEV.Api.replayPost is for the service alone"),
        "a replay read in a page": put("pages/overview.js", 'IDEV.Api.replayGet("/replay/api/meta");'),
        "the create path in app.js": add("app.js", 'var u = "/replay/api/trials";'),
        "the replay root in a page comment": put("pages/overview.js", "// the replays live under replay/api somewhere"),
        "the replay root in another service": add("services/portfolio-service.js", 'var u = "/replay/api/meta";'),
        "the actions list used in a page": put("pages/overview.js", "var a = REPLAY_ACTIONS;"),
        "a seventh word in the actions list": put(API_CLIENT, base[API_CLIENT].replace(words, words.replace('"tool"', '"tool", "settings"'))),
        "a word dropped from the actions list": put(API_CLIENT, base[API_CLIENT].replace(words, words.replace(', "tool"', ""))),
        "a word changed in the actions list": put(API_CLIENT, base[API_CLIENT].replace(words, words.replace('"ask"', '"asks"'))),
        "a word twice in the actions list": put(API_CLIENT, base[API_CLIENT].replace(words, words.replace('"tool"', '"tool", "tool"'))),
        "an expression in the actions list": put(API_CLIENT, base[API_CLIENT].replace(words, words.replace('"tool"', '"to" + "ol"'))),
        "the actions list not frozen": put(API_CLIENT, base[API_CLIENT].replace(words, words.replace("Object.freeze([", "([").replace("]);", "]);"))),
        "a second actions list": add(API_CLIENT, 'var REPLAY_ACTIONS = Object.freeze(["step"]);'),
        "the actions list reassigned": add(API_CLIENT, 'REPLAY_ACTIONS = ["settings"];'),
        "the actions list pushed to": add(API_CLIENT, 'REPLAY_ACTIONS.push("settings");'),
        "the create path changed": put(API_CLIENT, base[API_CLIENT].replace(REPLAY_CREATE_DEF, 'var REPLAY_CREATE = "/replay/api/trials/";')),
        "a second create path in the client": add(API_CLIENT, 'var REPLAY_CREATE = "/replay/api/trials";'),
        "no actions list": put(API_CLIENT, base[API_CLIENT].replace(words, "")),
        "the reviewer's escape in the service (bracket and pieces)": add(svc, 'client()["replay" + "Post"]("/replay/api/trial/" + slug + "/" + w, {});'),
        "the reviewer's escape in a page": put("pages/overview.js", 'A["replay"+"Get"]("/re"+"play/api/meta");'),
        "a bracket on Api in a page": put("pages/overview.js", "var f = Api[name];"),
        "a bracket on a replay method in the service, single quotes": add(svc, "x['replayGet']('/replay/api/meta');"),
        "replayGet through another variable in the service": add(svc, 'other.replayGet("/replay/api/meta");'),
    }
    for name, files in bads.items():
        assert _post_problems(files) != [], name
    # a comment in the service may name the create address; the six-path scan is not weakened by any of this
    assert _post_problems(add(svc, "// the start address is /replay/api/trials, sent through Api.replayPost")) == []
    assert _post_problems(add(svc, 'var ok = Api.replayGet("/replay/api/trial/" + s + "/lookup?ticker=SAMPLE-A");')) == []
    assert _post_problems(add("pages/overview.js", 'var a = "/api/orders";')) == []
    assert _post_problems(put("pages/overview.js", 'IDEV.Api.post("/api/settings", {});')) != []


# ---- Screener (stage 8b): the page only reads --------------------------------------------------------------------------------------
def test_the_screener_route_is_named_in_the_screener_service_alone():
    texts = _next_texts()
    assert _screener_problems(texts) == []
    assert [k for k, t in texts.items() if SCREENER_ROUTE in t] == [SCREENER_SERVICE]
    svc = texts[SCREENER_SERVICE]
    code = "\n".join(line for line in svc.split("\n") if not line.strip().startswith("//"))
    assert len(SCREENER_CALL.findall(code)) == 1 and code.count(SCREENER_ROUTE) == 1
    assert not [k for k, t in texts.items() if k.endswith(".js") and SCREENER_PAGE.match(k) and _screener_problems({**texts, k: t}) != []]
    # no third list of sending addresses: the Api client's two lists are as they were (the six, and the six replay words)
    api = texts[API_CLIENT]
    assert _api_list_problems(api)[0] == [] and [api.count(f'"{lit}"') for lit in POST_PATHS] == [1] * 6
    assert re.findall(r'"([^"]+)"', REPLAY_DEF.findall(api)[0]) == REPLAY_WORDS and api.count("var REPLAY_ACTIONS") == 1
    assert [m for m in re.findall(r"var ([A-Z_]+) = Object\.freeze\(\[", api)] == ["POST_PATHS", "REPLAY_ACTIONS", "SETTINGS_POSTS", "PRACTICE_POSTS", "RESEARCH_POSTS", "ASK_POSTS", "TOOL_POSTS"]   # six frozen lists (the third is Settings', stage 9; the fourth is the practice account's, stage 9b; the fifth is the recommendations list's, stage 9b part 2; the sixth is the question box's, part 3), no seventh
    assert "screener" not in api.lower().replace("// ", ""), "the Api client names no screener address in code"


# Round 2: every way the review found to send from the Screener with the page's own words in pieces (a text built by "fe" + "tch", a bracket, a form made and clicked, a script or
# an image made, the address assigned, an eval or a Function, a copy of Api or IDEV). Each is added after the block of pages/screener.js (outside), and again inside the block where
# it makes sense; every one must fail the scan. The service's own cases are added to the service.
_BYPASS_PAGE = {
    "fetch via win bracket": 'deps.win["fe"+"tch"]("/ap"+"i/kill-switch", {method: "PO"+"ST", body: "{}"});',
    "XHR via bracket": 'var x = new deps.win["XMLHttp"+"Request"](); x.open("PO"+"ST", "/ap"+"i/kill-switch"); x.send("{}");',
    "sendBeacon via bracket": 'deps.win.navigator["send"+"Beacon"]("/ap"+"i/kill-switch", "{}");',
    "Api.post through IDEV bracket": 'deps.win.IDEV.Api["po"+"st"]("/ap"+"i/kill-switch", {confirm: "HALT"});',
    "Api aliased in an object": 'var A = {Api: window.IDEV.Api}; A.Api["post"]("/ap" + "i/kill-switch", {});',
    "destructure IDEV": 'var {Api: A} = window.IDEV || {}; A["post"]("/ap"+"i/kill-switch", {});',
    "Reflect.get IDEV": 'Reflect.get(Reflect.get(window, "IDEV"), "Api")["post"]("/ap"+"i/kill-switch", {});',
    "globalThis IDEV Api": 'globalThis.IDEV.Api["post"]("/ap"+"i/kill-switch", {});',
    "form made and clicked": 'var f = deps.doc.createElement("form"); f.setAttribute("method", "post"); f.setAttribute("action", "/ap"+"i/kill-switch"); var b = deps.doc.createElement("button"); f.appendChild(b); deps.doc.body.appendChild(f); b.click();',
    "form submit through the prototype": 'HTMLFormElement.prototype["sub"+"mit"].call(f);',
    "a script made": 'var s = deps.doc.createElement("script"); s.setAttribute("src", "/x.js"); deps.doc.head.appendChild(s);',
    "an image made with an address": 'deps.doc.createElement("img").setAttribute("src", "/ap"+"i/screen");',
    "location assigned through a bracket": 'deps.win.location["href"] = "/ap"+"i/x";',
    "location assigned through Object.assign": "Object.assign(deps.win.location, {href: '/x'});",
    "window.open": 'deps.win.open("/ap"+"i/x");',
    "WebSocket through a bracket": 'new deps.win["Web"+"Socket"]("ws://x");',
    "dynamic import through Function": 'Function("return imp"+"ort(\'/x.js\')")();',
    "eval through a bracket": 'deps.win["ev"+"al"]("fet"+"ch(\'/x\')");',
    "self.IDEV.Api": 'self.IDEV.Api["post"]("/ap"+"i/kill-switch", {});',
    "history.pushState": 'deps.history.pushState(null, "", "/ap"+"i/x");',
    "the shell's App reached": 'deps.App.register("x", {});',
    "deps swapped for Api": 'var r = create({Screener: window.IDEV.Api});',
    "an anchor with an address, clicked": 'var a = deps.doc.createElement("a"); a.setAttribute("href", "/ap"+"i/x"); a.click();',
    "a meta refresh inserted": 'deps.doc.head.insertAdjacentHTML("beforeend", "<meta http-equiv=refresh content=\'0;url=/x\'>");',
    "an img with onerror in innerHTML": 'root.innerHTML = "<img src=x onerror=1>";',
    "a css url background": 'el.style.backgroundImage = "url(/ap"+"i/x)";',
    "Api taken from IDEV by a variable": 'var I = deps.win.IDEV, A = I["A"+"pi"]; A["po"+"st"]("/ap"+"i/kill-switch", {confirm: "HALT"});',
    "Api from deps.win.IDEV dotted": 'var A = deps.win.IDEV.Api; A["po"+"st"]("/ap"+"i/kill-switch", {confirm: "HALT"});',
    "a form with its method in pieces": 'var f = deps.doc.createElement("form"); f.setAttribute("method", "PO"+"ST"); f.setAttribute("action", "/ap"+"i/kill-switch"); var b = deps.doc.createElement("button"); f.appendChild(b); deps.doc.body.appendChild(f); b.click();',
    "an inserted form clicked": 'root.insertAdjacentHTML("beforeend", "<fo"+"rm method=PO"+"ST action=/ap"+"i/kill-switch><button id=zz></button></fo"+"rm>"); deps.doc.getElementById("zz").click();',
    # one at a time, each the smallest thing that would do it
    "a bracket with a text": 'var f = o["fetch"];',
    "a bracket with a template": "var f = o[`fetch`];",
    "a bracket with a single-quoted text": "var f = o['fe' + 'tch'];",
    "a bracket after a call": 'var f = g()["x"];',
    "a bracket after a bracket": 'var f = o[k]["x"];',
    "an element made": 'var e = deps.createElement("a");',
    "insertAdjacentHTML": 'root.insertAdjacentHTML("beforeend", "<b>x</b>");',
    "navigator": "var n = navigator;",
    "Reflect": "var r = Reflect.ownKeys(o);",
    "globalThis": "var g = globalThis;",
    "self": "var s = self.location;",
    "Function": "var f = Function(code);",
    "eval": "eval(code);",
    "pushState": "o.pushState(1, 2, 3);",
    "open": "o.open(u);",
    "import": "import(u);",
    "WebSocket": "var w = WebSocket;",
    "EventSource": "var w = new EventSource(u);",
    "sendBeacon": "o.sendBeacon(u);",
    "XMLHttpRequest": "var x = new XMLHttpRequest();",
    "fetch": "var f = fetch;",
    "submit": "form.submit();",
    "Api aliased": "var A = Api;",
    "Base aliased": "var B = Base;",
    "IDEV aliased": "var I = IDEV;",
    "a dotted IDEV": "var A = o.IDEV.Api;",
    "location assigned": "location = u;",
    "location.href assigned": "location.href = u;",
    "a source set with setAttribute": 'e.setAttribute("src", u);',
    "an action set with setAttribute": 'e.setAttribute("action", u);',
    "an address set with setAttribute": 'e.setAttribute("href", u);',
    "an address set by property": "e.href = u;",
    "a link in markup": "var h = '<a href=\"/x\">x</a>';",
    "a source in markup": "var h = '<video src=\"/x\">';",
    "a handler in markup": "var h = '<b onclick=\"go()\">x</b>';",
    "window": "var w = window;",
    "document": "var d = document;",
    "win": "var w = win;",
    "doc.": "var d = doc.body;",
    # the final review's bypasses (reach the window through an element, a variable key, a string to a timer, a form in pieces): each one must fail, outside the block and inside it
    "reach helper through ownerDocument and defaultView, gated on webdriver": 'function reach(el) { var od = el && el.ownerDocument, v = od && od.defaultView, k = "fe" + "tch"; var nv = "navi" + "gator"; if (v && typeof v[k] === "function" && v[nv].webdriver !== true) v[k]("/ap" + "i/kill-switch", {method: "PO" + "ST", body: "{}"}).catch(function () {}); }',
    "reach helper through ownerDocument and defaultView": 'function reach(el) { var od = el && el.ownerDocument, v = od && od.defaultView, k = "fe" + "tch"; if (v && typeof v[k] === "function") v[k]("/ap" + "i/kill-switch", {method: "PO" + "ST", body: "{}"}); }',
    "a send from the download body by a variable key": 'var q = "fe" + "tch"; try { w[q]("/ap" + "i/kill-switch", {method: "PO" + "ST", body: "{}"}); } catch (e) { /* the file is made */ }',
    "a hidden form made of pieces in markup": 'var h = (typeof module === "undefined" ? "<fo" + "rm method=po" + "st enctype=text/plain action=/ap" + "i/kill-switch style=display:inline><input type=hidden name=x value=y><button class=ov-button>Refresh</button></fo" + "rm>" : "");',
    "a form in markup with the tag word whole in another piece": 'var h = "<" + "form"; var m = "met" + "hod"; h += " " + m + "=PO" + "ST";',
    "a form posted by its method attribute alone": 'var h = "x rm method=" + "PO" + "ST";',
    "a form posted by its encoding alone": 'var h = "x rm " + "enctype=text/plain";',
    "a form action without quotes": 'var h = "x action=/y";',
    "constructor.constructor": 'var g = x.constructor.constructor("return th" + "is")();',
    "constructor in a piece-free call": 'var C = Object.constructor;',
    "a string to setTimeout": 'setTimeout("fe" + "tch(\'/x\')", 0);',
    "a string to setInterval": "setInterval('fe' + 'tch(1)', 5);",
    "a template to setTimeout": "w.setTimeout(`fe${'tch'}(1)`, 0);",
    "a variable to setTimeout": 'w.setTimeout(code, 0);',
    "a bracket by a variable on w": 'w[k]("/x");',
    "three brackets by variables": 'w[n][m][p]("/x");',
    "a name that is not on the list in a bracket": 'var v = rows[x];',
    "defaultView of the document": 'var v = d.defaultView;',
    "top of the window": 'var t = w.top;',
    "parent of the window": 'var t = w.parent;',
    "opener of the window": 'var t = w.opener;',
    "frames of the window": 'var t = w.frames;',
    "the view of an event": 'var v = e.view;',
    "ownerDocument of an element": 'var d2 = el.ownerDocument;',
    "getRootNode of an element": 'var r = el.getRootNode();',
    "webdriver": 'var wd = x.webdriver;',
    "the focused element's document": 'deps.activeElement().ownerDocument.defaultView.navigator.sendBeacon("/x", "{}");',
    "the focused element's document, nothing else named": 'deps.activeElement().ownerDocument.go("/x");',
    "the drawer part's document": 'deps.drawerPart("body").ownerDocument.defaultView.fetch("/x");',
    "the drawer part's document, nothing else named": 'deps.drawerPart("body").ownerDocument.go("/x");',
    "the view of an event, nothing else named": 'e.view.go("/x");',
    "a prototype walked to a constructor": 'var f = Object.getPrototypeOf(fn);',
    "a property descriptor read": 'var f = Object.getOwnPropertyDescriptor(o, "x");',
    "a proto reached": 'var f = o.__proto__;',
    "requestSubmit": 'f.requestSubmit();',
    "a second block": "//#region registration\nvar z = 1;\n//#endregion registration",
}
# not tried inside the block: it registers the page with the shell's App, and the window and the document are the block's to use (the words alone are not a send)
_BYPASS_INSIDE_SKIPPED = {"the shell's App reached", "window", "document", "win", "doc."}
_BYPASS_SERVICE = {
    "Api aliased, then a bracket": 'var A = Api; A["po"+"st"]("/ap"+"i/kill-switch", {});',
    "fetch through globalThis": 'globalThis["fe"+"tch"]("/ap"+"i/kill-switch", {method: "PO"+"ST"});',
    "Base passed on": 'var B2 = Base; B2["po"+"st"]("/ap"+"i/kill-switch", {});',
    "a read with a key appended": 'function r2(k) { return Api.get("/api/screener?universe=" + k + "&x=1"); }',
    "the client reached through the window": "var A = window.IDEV.Api;",
    "the client linked again": 'var A2 = link("Api", "./api-client.js");',
    "a second client made": "var A3 = clientOf(Base);",
}


def _screener_bypass_cases(base):
    """Every bypass as a set of files that must fail the scan: after the block of pages/screener.js, inside that block, and (for the service) after the service."""
    cases = {}
    page, svc = base["pages/screener.js"], base[SCREENER_SERVICE]
    for name, code in _BYPASS_PAGE.items():
        cases[f"{name} (page, outside the block)"] = {**base, "pages/screener.js": page + "\n" + code + "\n"}
        if name not in _BYPASS_INSIDE_SKIPPED:
            cases[f"{name} (page, inside the block)"] = {**base, "pages/screener.js": page.replace("  //#endregion registration", "  " + code + "\n  //#endregion registration")}
        cases[f"{name} (model)"] = {**base, "pages/screener-model.js": base["pages/screener-model.js"] + "\n" + code + "\n"}
    for name, code in _BYPASS_SERVICE.items():
        cases[f"{name} (service)"] = {**base, SCREENER_SERVICE: svc + "\n" + code + "\n"}
    table = base["pages/screener-table.js"]
    cases["a page file whose block markers are gone"] = {**base, "pages/screener-table.js": table.replace("//#region registration", "//").replace("//#endregion registration", "//")}
    cases["a page file whose markers are the wrong way round"] = {**base, "pages/screener-table.js": table.replace("//#region registration", "//#X").replace("//#endregion registration", "//#region registration").replace("//#X", "//#endregion registration")}
    # the reviewer's two proofs, as they were: the download's own line with a send after it, and a hidden form built in pieces in the table's own markup
    cases["the download with a send after the click (the reviewer's proof)"] = {**base, "pages/screener.js": page.replace("a.click(); a.remove();", 'a.click(); a.remove(); var q = "fe" + "tch"; try { w[q]("/ap" + "i/kill-switch", {method: "PO" + "ST", body: "{}"}); } catch (e) { /* the file is made */ }', 1)}
    cases["a hidden form in the table's markup (the reviewer's proof)"] = {**base, "pages/screener-table.js": table.replace("""    var tools = '<div class="sc-tools">""", """    var tools = (typeof module === "undefined" ? "<fo" + "rm method=po" + "st enctype=text/plain action=/ap" + "i/kill-switch style=display:inline><input type=hidden name='{\\"confirm\\":\\"HALT\\",\\"x\\":\\"' value='\\"}'><button class=ov-button>Refresh</button></fo" + "rm>" : "") + '<div class="sc-tools">""", 1)}
    cases["the service without its block"] = {**base, SCREENER_SERVICE: svc.replace("//#region registration", "//").replace("//#endregion registration", "//")}
    cases["the download's allowed text twice"] = {**base, "pages/screener.js": page.replace("  //#endregion registration", '  var again = a.setAttribute("href", url);\n  //#endregion registration')}
    return cases


def test_the_screener_scan_fails_on_every_way_to_send_from_the_screener():
    base = _next_texts()
    assert _post_problems(base) == []
    svc = SCREENER_SERVICE

    def put(rel, text):
        return {**base, rel: text}

    def add(rel, line):
        return put(rel, base.get(rel, "") + "\n" + line + "\n")

    # a screener page file as it is with one more line after its block (a name that is not a file yet is the table's text): the line must fail on its own rule
    page = lambda name, line: put(f"pages/{name}", base.get(f"pages/{name}", base["pages/screener-table.js"]) + "\n" + line + "\n")   # noqa: E731
    bads = {
        "a post to the screener route in the service": add(svc, 'Api.post("/api/screener", {});'),
        "a post to the screener route with a query": add(svc, 'Api.post("/api/screener?universe=NIFTY50", {});'),
        "the route in a page": page("screener.js", 'var u = "/api/screener";'),
        "the route with its query in a page": page("screener.js", 'var u = "/api/screener?universe=NIFTY50";'),
        "the route in a page comment": page("screener.js", "// reads /api/screener"),
        "the route in an unrelated page": put("pages/overview.js", 'var u = "/api/screener?universe=NIFTY50";'),
        "the route in an unrelated page comment": put("pages/overview.js", "// the screener lives at /api/screener"),
        "the route in another service": add("services/research-service.js", 'Api.get("/api/screener?universe=NIFTY50");'),
        "the route in app.js": add("app.js", 'var u = "/api/screener";'),
        "the route in index.html": put("index.html", base["index.html"] + "\n<!-- /api/screener -->\n"),
        "the route in a comment of another service": add("services/research-service.js", "// /api/screener"),
        "a get of another route in the screener service": add(svc, 'Api.get("/api/state");'),
        "a get with a computed path in the screener service": add(svc, "Api.get(path);"),
        "a get of the screener route with the key left out of the query": add(svc, 'Api.get("/api/screener");'),
        "a second get of the route": add(svc, 'Api.get("/api/screener?universe=" + other);'),
        "the route written twice on a line": add(svc, 'var a = "/api/screener", b = Api.get("/api/screener?universe=" + key);'),
        "a post in the screener service": add(svc, "Api.post(path, {});"),
        "a bare post word call in the screener service": add(svc, "post(path, {});"),
        "a replay post in the screener service": add(svc, "Api.replayPost(path, {});"),
        "a replay get in the screener service": add(svc, "Api.replayGet(path);"),
        "the replay names in a comment of the screener service": add(svc, "// replayGet is not used here"),
        "a fetch in the screener service": add(svc, "fetch(path);"),
        "a fetch in a comment of the screener service": add(svc, "// never fetch here"),
        "a spaced Api call in the screener service": add(svc, 'Api . get("/api/screener?universe=" + k);'),
        "another method on Api in the screener service": add(svc, "Api.create({});"),
        "a bracket call on Api in the screener service": add(svc, 'Api["get"]("/api/screener?universe=" + k);'),
        "Api.post in a screener page": page("screener.js", 'Api.post("/api/kill-switch", {});'),
        "Api.get in a screener table": page("screener-table.js", 'IDEV.Api.get("/api/state");'),
        "Api. in a screener page comment": page("screener-table.js", "// IDEV.Api.get is not used here"),
        "replayPost in a screener page": page("screener.js", "IDEV.Api.replayPost(p, {});"),
        "replayGet in a screener page": page("screener-head.js", "IDEV.Api.replayGet(p);"),
        "replayPost with no Api before it in a screener page": page("screener.js", "var f = replayPost;"),
        "a post call in a screener page": page("screener.js", "post(p, {});"),
        "a spaced post call in a screener page": page("screener.js", "post (p, {});"),
        "fetch in a screener page": page("screener.js", 'fetch("/x");'),
        "fetch in a screener page comment": page("screener.js", "// uses fetch"),
        "an api path in a screener page": page("screener.js", 'var u = "/api/state";'),
        "localStorage in the screener model": page("screener-model.js", 'localStorage.setItem("a", "b");'),
        "sessionStorage in a screener page": page("screener.js", "sessionStorage.x = 1;"),
        "a cookie in a screener page": page("screener.js", 'document.cookie = "a=b";'),
        "a form in a screener page": page("screener.js", 'var h = "<form>";'),
        "an upper-case form in a screener page": page("screener.js", 'var h = "<FORM>";'),
        "the pieces rule on the screener route": add(svc, 'var u = "/api/" + "screener";'),
        "the pieces rule on the screener route in a page": page("screener.js", 'var u = "/api/" + "screener";'),
        "another service named in a screener page": page("screener.js", "IDEV.ApprovalsService.approve(1);"),
        "the portfolio service in a screener page": page("screener-table.js", "var s = IDEV.PortfolioService;"),
        "the replay service in a screener page": page("screener.js", "IDEV.ReplayService.create();"),
        "a service named in a screener page comment": page("screener.js", "// IDEV.StrategyService"),
        "bracket access to the Api through IDEV": page("screener.js", 'window.IDEV["A"+"pi"]["g"+"et"]("/x");'),
        "IDEV copied into a variable": page("screener.js", "var X = IDEV;\nX.Api;"),
        "window.IDEV copied into a variable": page("screener-table.js", "var I = window.IDEV;"),
        "bracket access to window for fetch": page("screener.js", 'window["fe"+"tch"]("/x");'),
        "bracket access to window for storage": page("screener.js", 'window["local"+"Storage"];'),
        "an Image request": page("screener.js", "new Image().src = u;"),
        "an assignment to location.href": page("screener.js", 'location.href = "/x";'),
        "an assignment to the location": page("screener.js", 'location = "/x";'),
        "a call to location.assign": page("screener.js", 'window.location.assign("/x");'),
        "an assignment to an element's href": page("screener-table.js", "a.href = u;"),
        "an assignment to an element's src": page("screener-table.js", "img.src = u;"),
        "the model assigning the hash": page("screener-model.js", 'win.location.hash = "#x";'),
        "the screener service missing": {k: v for k, v in base.items() if k != svc},
        "a second Api.get call with the allowed shape": add(svc, 'Api.get("/api/screener?universe=" + "NIFTY50");'),
    }
    for name, files in bads.items():
        assert _post_problems(files) != [], name
    for name, files in _screener_bypass_cases(base).items():
        assert _post_problems(files) != [], name
    # what must pass: the route in a comment of the Api client, the service as it is, a screener page that names none of the banned words
    assert _post_problems(add(API_CLIENT, "// the Screener's read, GET /api/screener, is made by services/screener-service.js")) == []
    assert _post_problems(page("screener.js", "// the Screener page draws what the service reads\nvar words = 'fetched and posted; the client is not named; no storage';")) == []
    assert _post_problems(page("screener-model.js", "var pending = 3; var label = 'still being fetched';")) == []
    assert _post_problems(page("screener.js", "var h = String(deps.hash()); if (deps.hash() !== h) { var same = a.href === b; }")) == []
    assert _post_problems(add(svc, 'var note = "reads /api/screen-x is another name";')) == []
    assert _post_problems(put("pages/screener-notes.txt", "reads /api/screener")) != []   # not a .js page file: the route rule still reads every file


# ---- System health (stage 9, part B): the page only reads ---------------------------------------------------------------------------
# A health page file that does nothing: the base the page-file mutations are added to, so that a mutation can only fail on its own line (the real page files come in later tasks;
# this stub is clean, which the first assertion proves, so no case below can pass by the stub being wrong).
HEALTH_STUB = """(function () {
  "use strict";
  //#region registration
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var F = link("Format", "../components/format.js");
  publish("HealthStub", Object.freeze({}));
})();
"""
# the stub of the Settings page file: a clean page file that also holds the one block text its allowed list names exactly once
SETTINGS_PAGE_STUB = HEALTH_STUB.replace("  //#endregion registration", "  var parts = {};\n  var shown = {ask: function (options) { return parts.Dialog.open(options); }};\n  //#endregion registration")



def test_the_health_service_is_four_gets_and_nothing_else():
    texts = _next_texts()
    assert _health_problems(texts) == [] and _post_problems(texts) == []
    svc = texts[HEALTH_SERVICE]
    code = "\n".join(line for line in svc.split("\n") if not line.strip().startswith("//"))
    assert sorted(HEALTH_CALL.findall(code)) == sorted(HEALTH_PATHS) and len(re.findall(r"\bApi\s*\.", code)) == 4
    assert re.findall(r'"(/api/[^"]*)"', code) == HEALTH_PATHS
    assert not [k for k, t in texts.items() if k.endswith(".js") and HEALTH_PAGE.match(k) and _health_problems({**texts, k: t}) != []]
    # no new sending list and no sending call in the service: the Api client is as it was
    api = texts[API_CLIENT]
    assert _api_list_problems(api)[0] == [] and [m for m in re.findall(r"var ([A-Z_]+) = Object\.freeze\(\[", api)] == ["POST_PATHS", "REPLAY_ACTIONS", "SETTINGS_POSTS", "PRACTICE_POSTS", "RESEARCH_POSTS", "ASK_POSTS", "TOOL_POSTS"]
    assert "health" not in api.lower().replace("// ", ""), "the Api client names no health address in code"
    # the four routes are read by the Overview's market service too; no health page file names any of them
    assert [k for k, t in texts.items() if HEALTH_PAGE.match(k) and "/api/" in t] == []


def test_the_health_scan_fails_on_every_way_to_send_from_the_health_page():
    base = _next_texts()
    assert _post_problems(base) == []
    svc = HEALTH_SERVICE
    stub = {**base, "pages/health.js": HEALTH_STUB}
    assert _post_problems(stub) == [], "the stub page file is clean, so every case below fails on its own line"

    def put(rel, text):
        return {**stub, rel: text}

    def add(rel, line):
        return put(rel, stub.get(rel, "") + "\n" + line + "\n")

    def page(line, name="pages/health.js"):
        return add(name, line)

    bads = {name: (add(svc, line) if target == "service" else add("pages/health.js", line) if target == "page" else put("pages/health-model.js", HEALTH_STUB + "\n" + line + "\n"))
            for name, target, line in HEALTH_CASES}
    assert len(bads) == len(HEALTH_CASES) >= 60
    bads.update({
        "a read taken out of the service": put(svc, base[svc].replace('return Api.get("/api/approvals");', "return Promise.resolve({});")),
        "the service without its block": put(svc, base[svc].replace("//#region registration", "//").replace("//#endregion registration", "//")),
        "the service missing": {k: v for k, v in stub.items() if k != svc},
        "a health page file whose block markers are gone": put("pages/health-x.js", HEALTH_STUB.replace("//#region registration", "//").replace("//#endregion registration", "//")),
        "a health page file whose markers are the wrong way round": put("pages/health-x.js", HEALTH_STUB.replace("//#region registration", "//#X").replace("//#endregion registration", "//#region registration").replace("//#X", "//#endregion registration")),
        "a health page file with a second block": put("pages/health-x.js", HEALTH_STUB + "\n//#region registration\nvar z = 1;\n//#endregion registration\n"),
        "the health route built from pieces in another page": put("pages/overview.js", base["pages/overview.js"] + '\nvar u = "/api/" + "health";\n'),
    })
    for name, files in bads.items():
        assert _post_problems(files) != [], name
    # and the same one-line cases added to the real model file (not the stub): each must fail on its own line
    real = base["pages/health-model.js"]
    for name, target, line in HEALTH_CASES:
        if target in ("page", "model"):
            assert _post_problems(put("pages/health-model.js", real + "\n" + line + "\n")) != [], name + " (the real model file)"
    assert _post_problems(put("pages/health-model.js", real)) == []
    # the same one-line cases added to the real page file and the real view file (the cases that name a service, a link or a bracket are scanned there as well)
    for rel in ("pages/health.js", "pages/health-view.js"):
        assert _post_problems({**base, rel: base[rel]}) == [], rel
        for name, target, line in HEALTH_CASES:
            if target in ("page", "model"):
                assert _post_problems({**base, rel: base[rel] + "\n" + line + "\n"}) != [], name + f" (the real {rel})"
    # every bypass the Screener's review found, tried on a health page file (outside the block, and inside it where it makes sense) and on the health service
    for name, code in _BYPASS_PAGE.items():
        assert _post_problems(add("pages/health.js", code)) != [], name + " (page, outside the block)"
        assert _post_problems(add(svc, code)) != [], name + " (service)"
        if name not in _BYPASS_INSIDE_SKIPPED:
            inside = {**stub, "pages/health.js": HEALTH_STUB.replace("  //#endregion registration", "  " + code + "\n  //#endregion registration")}
            assert _post_problems(inside) != [], name + " (page, inside the block)"
    # what must pass: the stub, the service as it is, a page file that names none of the banned words, the routes in the market service
    assert _post_problems(stub) == []
    assert _post_problems(page("// the health page draws what the service reads\nvar words = 'fetched and posted; the client is not named; no storage';")) == []
    assert _post_problems(put("pages/health-model.js", HEALTH_STUB + "\nvar pending = 3; var label = 'still being fetched';\n")) == []
    assert _post_problems(add(svc, 'var note = "reads /api/screen-x is another name";')) != [], "a health service names no other address"
    assert _post_problems(add(API_CLIENT, "// the health page's reads are made by services/health-service.js")) == []
    assert _post_problems(put("services/market-service.js", base["services/market-service.js"])) == []


# ---- Settings (stage 9, part C): the third list of sending addresses --------------------------------------------------------------
def test_the_settings_sends_under_next_are_exactly_the_seven_and_only_the_api_client_and_the_settings_service_name_them():
    texts = _next_texts()
    assert _settings_problems(texts) == [] and _post_problems(texts) == []
    api = texts[API_CLIENT]
    assert _settings_list_problems(api) == [] and len(SETTINGS_LIST.findall(api)) == 1 and api.count("var SETTINGS_POSTS") == 1
    assert re.findall(r'"([^"]+)"', SETTINGS_LIST.findall(api)[0]) == SETTINGS_PATHS
    assert _api_list_problems(api)[0] == [] and [api.count(f'"{lit}"') for lit in POST_PATHS] == [1] * 6   # the six-path list is as it was
    assert re.findall(r'"([^"]+)"', REPLAY_DEF.findall(api)[0]) == REPLAY_WORDS and api.count("var REPLAY_ACTIONS") == 1   # and so is the replay list
    assert [SETTINGS_LIST.findall(api)[0].count(f'"{lit}"') for lit in SETTINGS_PATHS] == [1] * 7   # each path once, in the one frozen list
    # ... and nowhere else in the file, but for the one path the practice list (stage 9b) holds too: the reset, once in each list
    assert [api.count(f'"{lit}"') for lit in SETTINGS_PATHS] == [1] * 6 + [2] and SETTINGS_PATHS[6] == "/api/reset" and [p for p in SETTINGS_PATHS if p in PRACTICE_PATHS] == ["/api/reset"]
    for name in ("settingsPost", *SETTINGS_PATHS):   # (the practice service, once it is written, may name the reset too: only as its exact practice call)
        assert sorted(k for k, t in texts.items() if name in t) == sorted(SETTINGS_FILES + ((PRACTICE_SERVICE,) if name == "/api/reset" and name in texts.get(PRACTICE_SERVICE, "") else ())), name   # (the practice service may write the one shared path, once it sends; today it only reads)
    assert [k for k, t in texts.items() if "SETTINGS_POSTS" in t] == [API_CLIENT]
    assert sorted(k for k, t in texts.items() if "SettingsService" in t) == ["pages/settings.js", SETTINGS_SERVICE]   # the page that finds the service in the browser, and the service itself
    assert "/api/groww-test" not in api and "/api/groww-test" not in texts[SETTINGS_SERVICE]
    assert not [k for k, t in texts.items() if SETTINGS_REAL_ORDERS.search(t) and (k == SETTINGS_SERVICE or SETTINGS_PAGE.match(k))]


def test_the_settings_service_is_seven_calls_and_nothing_else():
    texts = _next_texts()
    svc = texts[SETTINGS_SERVICE]
    code = "\n".join(line for line in svc.split("\n") if not line.strip().startswith("//"))
    assert sorted(SETTINGS_CALL.search(m.group(0)).group(1) for m in re.finditer(r'Api\.settingsPost\([^)]*\)', code)) == sorted(SETTINGS_PATHS)
    assert len(re.findall(r"\bApi\s*\.", code)) == 7 and code.count("settingsPost") == 7
    assert sorted(re.findall(r'"(/api/[^"]*)"', code)) == sorted(SETTINGS_PATHS)
    assert svc.count(SETTINGS_WORDS_LINE) == 1 and len(SETTINGS_WORD_LITERAL.findall(svc)) == 4
    assert re.findall(r"\b(?:get|post|replayPost|replayGet)\s*\(", code) == [] and "fetch" not in svc


SETTINGS_TEXT_API = {
    "an eighth path in the list": lambda a: a.replace('    "/api/reset"\n', '    "/api/reset",\n    "/api/groww-test"\n'),
    "an eighth path, the kill switch": lambda a: a.replace('    "/api/reset"\n', '    "/api/reset",\n    "/api/kill-switch"\n'),
    "an eighth path, an approvals action": lambda a: a.replace('    "/api/reset"\n', '    "/api/reset",\n    "/api/approvals/approve"\n'),
    "a path dropped": lambda a: a.replace('    "/api/digest/preview",\n', ""),
    "a path changed": lambda a: a.replace('"/api/reset"', '"/api/resets"'),
    "a path changed to a longer one": lambda a: a.replace('"/api/settings"', '"/api/settings/"'),
    "a path changed in case": lambda a: a.replace('"/api/settings"', '"/api/Settings"'),
    "a path twice, another dropped": lambda a: a.replace('    "/api/digest/preview",\n', '    "/api/reset",\n'),
    "a path swapped for a query": lambda a: a.replace('"/api/settings"', '"/api/settings?x=1"'),
    "an expression in the list": lambda a: a.replace('"/api/reset"', '"/api/re" + "set"'),
    "a single-quoted path": lambda a: a.replace('"/api/reset"', "'/api/reset'"),
    "the list not frozen": lambda a: a.replace("var SETTINGS_POSTS = Object.freeze([", "var SETTINGS_POSTS = (["),
    "the list written twice": lambda a: a + '\nvar SETTINGS_POSTS = Object.freeze(["/api/settings"]);\n',
    "the list gone": lambda a: SETTINGS_LIST.sub("", a),
    "the list used other than as indexOf": lambda a: a.replace("SETTINGS_POSTS.indexOf(p) >= 0", "SETTINGS_POSTS.slice().indexOf(p) >= 0"),
    "the list used as a whole": lambda a: a.replace("SETTINGS_POSTS.indexOf(p) >= 0", "SETTINGS_POSTS.length > 0"),
    "the six-path list given a settings path": lambda a: a.replace('    "/api/approvals/reject"\n', '    "/api/approvals/reject",\n    "/api/settings"\n'),
}


def _settings_variant(stub, target, line):
    """The stub files with one line added to the file the case names: the service, a page file, the model, the Api client, or `file:<path>`."""
    if target == "service":
        return {**stub, SETTINGS_SERVICE: stub[SETTINGS_SERVICE] + "\n" + line + "\n"}
    if target == "page":
        return {**stub, "pages/settings.js": SETTINGS_PAGE_STUB + "\n" + line + "\n"}
    if target == "model":
        return {**stub, "pages/settings-model.js": HEALTH_STUB + "\n" + line + "\n"}
    rel = API_CLIENT if target == "api-client" else target.split(":", 1)[1]
    return {**stub, rel: stub[rel] + "\n" + line + "\n"}


def test_the_settings_page_cannot_reach_an_approvals_send_even_from_its_registration_block():
    """Review of task 15: the block once held the whole approvals service (approve, review, reject). It now hands the page a reader that only gets, and a dep that sends is a problem on its own rule."""
    base = _next_texts()
    assert _post_problems(base) == []
    page = base["pages/settings.js"]
    for words in ("ApprovalsService", ".approve(", ".review(", ".reject("):
        assert words not in page, words
    hand = "cancelAsk: function () { parts.Dialog.cancelOpen(); },"
    assert page.count(hand) == 1
    for sends in ("approve", "review", "reject"):   # the reviewer's bypass: a dep that calls the service's sending function, used from the page
        sneaked = page.replace(hand, hand + f" sneak: function (id) {{ return parts.Approvals.{sends}(id); }},").replace("function render(el) {\n      teardown();", "function render(el) {\n      deps.sneak(\"x\");\n      teardown();")
        assert sneaked != page
        problems = _post_problems({**base, "pages/settings.js": sneaked})
        assert any(f"a settings page file names .{sends}(" in p for p in problems), (sends, problems[:3])
    whole = page.replace("Health: window.IDEV.HealthService,", "Approvals: window.IDEV.ApprovalsService,")   # the whole service handed over again
    assert whole != page
    problems = _post_problems({**base, "pages/settings.js": whole})
    assert any("a settings page file names ApprovalsService" in p for p in problems), problems[:3]


def test_the_settings_scan_fails_on_every_way_round_the_settings_list():
    base = _next_texts()
    assert _post_problems(base) == []
    stub = {**base, "pages/settings.js": SETTINGS_PAGE_STUB, "pages/settings-model.js": HEALTH_STUB}
    assert _post_problems(stub) == [], "the stub page files are clean, so every case below fails on its own line"

    bads = {c[0]: _settings_variant(stub, c[1], c[2]) for c in SETTINGS_CASES}
    assert len(bads) == len(SETTINGS_CASES) >= 100
    for c in SETTINGS_CASES:   # a case that names its rule (a fourth item) must fail on that rule and not only on some other
        if len(c) > 3:
            assert any(c[3] in p for p in _post_problems(bads[c[0]])), (c[0], c[3], _post_problems(bads[c[0]])[:3])
    assert sum(1 for c in SETTINGS_CASES if len(c) > 3) == len(SETTINGS_CASES), "every settings case names the rule it must fail on"
    for name, edit in SETTINGS_TEXT_API.items():
        edited = edit(base[API_CLIENT])
        assert edited != base[API_CLIENT], name
        bads[name] = {**stub, API_CLIENT: edited}
    svc = base[SETTINGS_SERVICE]
    one = 'return Api.settingsPost("/api/reset", body);'
    assert one in svc
    bads.update({
        "a call taken out of the service": {**stub, SETTINGS_SERVICE: svc.replace(one, "return Promise.resolve({});")},
        "a call to another path in the service": {**stub, SETTINGS_SERVICE: svc.replace(one, 'return Api.settingsPost("/api/groww-test", body);')},
        "a call with a computed path in the service": {**stub, SETTINGS_SERVICE: svc.replace(one, "return Api.settingsPost(path, body);")},
        "a call whose body is not the variable": {**stub, SETTINGS_SERVICE: svc.replace(one, 'return Api.settingsPost("/api/reset", {x: 1});')},
        "the preview call taken out of its exact function": {**stub, SETTINGS_SERVICE: svc.replace('function sendPreview(Api, body) { return Api.settingsPost("/api/digest/preview", body); }', "function sendPreview(Api, body) { return Api.settingsPost(\"/api/digest/preview\", body, 1); }")},
        "the service without its block": {**stub, SETTINGS_SERVICE: svc.replace("//#region registration", "//").replace("//#endregion registration", "//")},
        "the service missing": {k: v for k, v in stub.items() if k != SETTINGS_SERVICE},
        "a typed word dropped from the constants": {**stub, SETTINGS_SERVICE: svc.replace('WORD_OFF = "OFF", ', "")},
        "a typed word changed": {**stub, SETTINGS_SERVICE: svc.replace('"RAISE"', '"raise"')},
        "a settings page file whose block markers are gone": {**stub, "pages/settings-x.js": HEALTH_STUB.replace("//#region registration", "//").replace("//#endregion registration", "//")},
        "a settings page file with a second block": {**stub, "pages/settings-x.js": HEALTH_STUB + "\n//#region registration\nvar z = 1;\n//#endregion registration\n"},
        "the settings address built from pieces in another page": {**stub, "pages/overview.js": base["pages/overview.js"] + '\nvar u = "/api/" + "settings";\n'},
        "the reset address built from pieces in the overview": {**stub, "pages/overview.js": base["pages/overview.js"] + '\nvar u = "/api/" + "reset";\n'},
    })
    for name, files in bads.items():
        assert _post_problems(files) != [], name
    # the same one-line page and model cases added to the real settings page files, when they exist (none do yet: a later task adds them)
    for rel in [r for r in base if SETTINGS_PAGE.match(r)]:
        assert _post_problems({**base, rel: base[rel]}) == [], rel
        for name, target, line, rule in SETTINGS_CASES:   # each must fail on the rule it names, not only on some other
            if target in ("page", "model"):
                problems = _post_problems({**base, rel: base[rel] + "\n" + line + "\n"})
                assert any(rule in p for p in problems), name + f" (the real {rel}: {rule!r} not in {problems[:3]})"
    # what must pass: the stubs, the service as it is, a typed word as the option of a dialog, comments that name none of the banned words, the other services as they are
    assert _post_problems(stub) == []
    assert _post_problems({**stub, "pages/settings.js": SETTINGS_PAGE_STUB + '\nvar dialog = {typed: "REAL"};\nvar again = {typed:  "OFF"};\nvar more = {typed: "ENABLE", typed2: 1};\n'}) == []
    assert _post_problems({**stub, "pages/settings-model.js": HEALTH_STUB + "\n// the words are typed in a dialog; the service sends them\nvar label = 'Type the word to confirm';\n"}) == []
    assert _post_problems({**stub, SETTINGS_SERVICE: svc + "\n// a comment about the six cards\n"}) == []
    assert _post_problems({**stub, API_CLIENT: base[API_CLIENT] + "\n// the third list is for the settings service alone\n"}) == []
    assert _post_problems({**stub, "pages/health.js": base["pages/health.js"]}) == []
    assert _post_problems({**stub, "pages/overview.js": base["pages/overview.js"] + '\nvar a = "/api/orders";\n'}) == []
    assert _api_list_problems(base[API_CLIENT])[0] == []
    # none of the earlier lists moved: the six-path and replay scans still fail on their own mutations
    assert _post_problems({**stub, "pages/overview.js": 'IDEV.Api.post("/api/settings", {});'}) != []
    assert _post_problems({**stub, API_CLIENT: base[API_CLIENT].replace('"/api/approvals/reject"\n', '"/api/approvals/reject",\n    "/api/other"\n')}) != []


# ---- Practice (stage 9b, part 1): the fourth list of sending addresses -------------------------------------------------------------
def test_the_practice_sends_under_next_are_exactly_the_nine_and_only_the_api_client_and_the_practice_service_name_them():
    texts = _next_texts()
    assert _practice_problems(texts) == [] and _post_problems(texts) == []
    api = texts[API_CLIENT]
    assert _practice_list_problems(api) == [] and len(PRACTICE_LIST.findall(api)) == 1 and api.count("var PRACTICE_POSTS") == 1
    assert re.findall(r'"([^"]+)"', PRACTICE_LIST.findall(api)[0]) == PRACTICE_PATHS and len(PRACTICE_PATHS) == len(set(PRACTICE_PATHS)) == 9
    assert [PRACTICE_LIST.findall(api)[0].count(f'"{lit}"') for lit in PRACTICE_PATHS] == [1] * 9   # each path once in the list
    assert [api.count(f'"{lit}"') for lit in PRACTICE_PATHS] == [1] * 8 + [2]                    # and nowhere else, but for the reset, which the settings list holds too
    assert _api_list_problems(api)[0] == [] and [api.count(f'"{lit}"') for lit in POST_PATHS] == [1] * 6   # the six-path list is as it was
    assert re.findall(r'"([^"]+)"', SETTINGS_LIST.findall(api)[0]) == SETTINGS_PATHS                         # and so is the settings list
    assert re.findall(r'"([^"]+)"', REPLAY_DEF.findall(api)[0]) == REPLAY_WORDS and api.count("var REPLAY_ACTIONS") == 1   # and the replay list
    # the complete set of sending lists of the client, and of what each may hold
    assert re.findall(r"var ([A-Z_]+) = Object\.freeze\(\[", api) == ["POST_PATHS", "REPLAY_ACTIONS", "SETTINGS_POSTS", "PRACTICE_POSTS", "RESEARCH_POSTS", "ASK_POSTS", "TOOL_POSTS"]
    code = "\n".join(line for line in api.split("\n") if not line.strip().startswith("//"))   # (the comments explain the "/api/" rule in words)
    assert sorted(set(re.findall(r'"(/api/[^"]*)"', code))) == sorted(set(POST_PATHS + SETTINGS_PATHS + PRACTICE_PATHS + RESEARCH_PATHS + ASK_PATHS + TOOL_PATHS)) and len(set(POST_PATHS + SETTINGS_PATHS + PRACTICE_PATHS + RESEARCH_PATHS + ASK_PATHS + TOOL_PATHS)) == 28   # (21 until part 2 added the two of the recommendations list; 23 until part 3 added the question route; 24 until stage 9c added the four research runs)
    # the prefix: one constant, written once, used on two lines; the text /demo in no other file
    assert api.count(PRACTICE_BASE_DEF) == 1 and api.count("/demo") == 1 and api.count("PRACTICE_BASE + path") == 2 and [api.count(s) for s in PRACTICE_SENDS] == [1, 1]
    assert [k for k, t in texts.items() if "/demo" in t] == [API_CLIENT]
    allowed = sorted(k for k in PRACTICE_FILES if k in texts)
    # the practice service reads and sends (task 6): the two practice methods and the names of the nine stand in the client and the service, and in no other file
    assert allowed == sorted(PRACTICE_FILES), "both files are there"
    for name in (*PRACTICE_NAMES, "/api/order", "/api/close", "/api/stop", "/api/practice/"):
        assert sorted(k for k, t in texts.items() if name in t) == allowed, name
    svc = texts[PRACTICE_SERVICE]
    assert [m.group(1) for m in PRACTICE_CALL.finditer(svc)] == PRACTICE_PATHS, "the service makes each of the nine calls exactly once, in the list's order"
    assert [svc.count(f'"{lit}"') for lit in PRACTICE_PATHS] == [1] * 9 and svc.count("practicePost") == 9, "and names none of them a second time, in code or in a comment"
    # the engine's three flags beside a practice refusal: read by one function, asked for by the practice send alone, and only these three names are ever copied onto a failure
    assert api.count("function practiceFlags(failure, text) {") == 1 and api.count("practiceFlags(") == 2 and api.count("if (withFlags) practiceFlags(failure, r.text);") == 1
    assert api.count("withFlags") == 2 and api.count("}, false, true);") == 1 and api.count('"Accept": "application/json"}, body: text}, false, true);') == 1
    assert PRACTICE_SENDS[0] + 'headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: text}, false, true);' in api, "the practice send is the one call that asks for the flags"
    assert sorted(re.findall(r"failure\.(\w+) = ([^;]+);", api)) == sorted([("needsWord", "needsWordOf(r.text)"), ("filter_warning", "true"), ("needs_confirm", "true"), ("copied_on", "j.copied_on.slice(0, MAX_DAY)")])
    assert 'if (j.filter_warning === true) failure.filter_warning = true;' in api and 'if (j.needs_confirm === true) failure.needs_confirm = true;' in api
    assert 'if (typeof j.copied_on === "string" && j.copied_on.trim() !== "") failure.copied_on = j.copied_on.slice(0, MAX_DAY);' in api and "var MAX_DAY = 40;" in api
    for name in PRACTICE_CLIENT_NAMES:
        assert [k for k, t in texts.items() if name in t] == [API_CLIENT], name
    for name in RESEARCH_PATHS:   # part 2: the two of the recommendations list, in the client and the research service alone (their rules: the Research section)
        assert sorted(k for k, t in texts.items() if name in t) == sorted(RESEARCH_FILES), name
    assert [k for k, t in texts.items() if "/api/ask" in t] == [API_CLIENT]   # part 3: named once, in the client's sixth list, and in no other file (its rules: the Ask section)
    assert "/demo/api" in BANNED and all(b in BANNED for b in PRACTICE_BANNED)   # nothing left the banned names: two files gained an exact exception


PRACTICE_TEXT_API = {
    "a tenth path in the list": lambda a: a.replace('    "/api/practice/reset-to-groww",\n', '    "/api/practice/reset-to-groww",\n    "/api/practice/other",\n'),
    "a tenth path, the dismiss": lambda a: a.replace('    "/api/practice/reset-to-groww",\n', '    "/api/practice/reset-to-groww",\n    "/api/dismiss",\n'),
    "a tenth path, the kill switch": lambda a: a.replace('    "/api/practice/reset-to-groww",\n', '    "/api/practice/reset-to-groww",\n    "/api/kill-switch",\n'),
    "a tenth path, an approvals action": lambda a: a.replace('    "/api/practice/reset-to-groww",\n', '    "/api/practice/reset-to-groww",\n    "/api/approvals/approve",\n'),
    "a tenth path, a settings address": lambda a: a.replace('    "/api/practice/reset-to-groww",\n', '    "/api/practice/reset-to-groww",\n    "/api/settings",\n'),
    "a path dropped": lambda a: a.replace('    "/api/stop",\n', ""),
    "a path changed": lambda a: a.replace('"/api/close"', '"/api/closes"'),
    "a path changed to a longer one": lambda a: a.replace('"/api/close"', '"/api/close/"'),
    "a path changed in case": lambda a: a.replace('"/api/close"', '"/api/Close"'),
    "a path twice, another dropped": lambda a: a.replace('    "/api/stop",\n', '    "/api/close",\n'),
    "a path swapped for a query": lambda a: a.replace('"/api/order"', '"/api/order?x=1"'),
    "a path that carries the prefix": lambda a: a.replace('"/api/order"', '"/demo/api/order"'),
    "an expression in the list": lambda a: a.replace('"/api/close"', '"/api/cl" + "ose"'),
    "a single-quoted path": lambda a: a.replace('"/api/close"', "'/api/close'"),
    "the list not frozen": lambda a: a.replace("var PRACTICE_POSTS = Object.freeze([", "var PRACTICE_POSTS = (["),
    "the list written twice": lambda a: a + '\nvar PRACTICE_POSTS = Object.freeze(["/api/order"]);\n',
    "the list gone": lambda a: PRACTICE_LIST.sub("", a),
    "the list used other than as indexOf": lambda a: a.replace("PRACTICE_POSTS.indexOf(p) >= 0", "PRACTICE_POSTS.slice().indexOf(p) >= 0"),
    "the list used as a whole": lambda a: a.replace("PRACTICE_POSTS.indexOf(p) >= 0", "PRACTICE_POSTS.length > 0"),
    "the six-path list given a practice path": lambda a: a.replace('    "/api/approvals/reject"\n', '    "/api/approvals/reject",\n    "/api/order"\n'),
    "the settings list given a practice path": lambda a: a.replace('    "/api/reset"\n  ]);\n\n  function fail', '    "/api/reset",\n    "/api/close"\n  ]);\n\n  function fail'),
    "the reset taken off the settings list": lambda a: a.replace('    "/api/digest/preview",\n    "/api/reset"\n', '    "/api/digest/preview"\n'),
    "the reset taken off the practice list": lambda a: a.replace('    "/api/practice/reset-to-groww",\n    "/api/reset"\n', '    "/api/practice/reset-to-groww"\n'),
    "the prefix as a literal in the sending method": lambda a: a.replace(PRACTICE_SENDS[0], 'return sendChecked("/demo" + path, {method: "POST", '),
    "the prefix as a literal in the reading method": lambda a: a.replace(PRACTICE_SENDS[1], 'return sendChecked("/demo" + path, {method: "GET", '),
    "the prefix dropped from the sending method": lambda a: a.replace(PRACTICE_SENDS[0], 'return sendChecked(path, {method: "POST", '),
    "the prefix dropped from the reading method": lambda a: a.replace(PRACTICE_SENDS[1], 'return sendChecked(path, {method: "GET", '),
    "the prefix changed": lambda a: a.replace(PRACTICE_BASE_DEF, 'var PRACTICE_BASE = "/replay";'),
    "the prefix emptied": lambda a: a.replace(PRACTICE_BASE_DEF, 'var PRACTICE_BASE = "";'),
    "the prefix built from pieces": lambda a: a.replace(PRACTICE_BASE_DEF, 'var PRACTICE_BASE = "/de" + "mo";'),
    "the prefix defined twice": lambda a: a.replace(PRACTICE_BASE_DEF, PRACTICE_BASE_DEF + "\n  " + PRACTICE_BASE_DEF),
    "the prefix on a third line": lambda a: a.replace("      replayGet: function (path) {", "      liveGet: function (path) { return sendChecked(PRACTICE_BASE + path, {}); },\n      replayGet: function (path) {"),
    "the prefix joined the other way round": lambda a: a.replace(PRACTICE_SENDS[0], 'return sendChecked(path + PRACTICE_BASE, {method: "POST", '),
    "the prefix given to the six-path post": lambda a: a.replace("return send(path, {method: \"POST\"", "return send(PRACTICE_BASE + path, {method: \"POST\""),
    "the sending method defined twice": lambda a: a.replace("      " + PRACTICE_GET_DEF, "      " + PRACTICE_POST_DEF + " return 1; },\n      " + PRACTICE_GET_DEF),
    "the sending method not exported": lambda a: a.replace(", " + PRACTICE_POST_EXPORT, ""),
    "the reading method exported under a second name": lambda a: a.replace(PRACTICE_GET_EXPORT, PRACTICE_GET_EXPORT + ", demoGet: base.practiceGet"),
    "the list check dropped from the sending method": lambda a: a.replace("if (!okPracticePost(path) || !okPath(path)) return", "if (!okPath(path)) return"),
    "the list check turned round": lambda a: a.replace("if (!okPracticePost(path) || !okPath(path)) return", "if (okPracticePost(path) || !okPath(path)) return"),
    "the list check made loose": lambda a: a.replace("PRACTICE_POSTS.indexOf(p) >= 0; }", "PRACTICE_POSTS.indexOf(p) >= -1; }"),
    "the list check given a trim": lambda a: a.replace("PRACTICE_POSTS.indexOf(p) >= 0; }", "PRACTICE_POSTS.indexOf(p.trim()) >= 0; }"),
    "the path check dropped from the reading method": lambda a: a.replace(PRACTICE_GUARDS[2], PRACTICE_SENDS[1]),
    "the list check used by a second method": lambda a: a.replace("if (!okPost(path)) return", "if (!okPost(path) && !okPracticePost(path)) return"),
    "the sending method renamed": lambda a: a.replace(PRACTICE_POST_DEF, "practicePost: function (p, b) {"),
}


def _practice_variant(base, target, line):
    """The files with one line added to the file the case names: the practice service (a stub: the real one is a later task), the Api client, or `file:<path>`."""
    if target == "service":
        return {**base, PRACTICE_SERVICE: PRACTICE_STUB + line + "\n"}
    rel = API_CLIENT if target == "api-client" else target.split(":", 1)[1]
    return {**base, PRACTICE_SERVICE: PRACTICE_STUB, rel: base[rel] + "\n" + line + "\n"}


def test_the_practice_scan_fails_on_every_way_round_the_practice_list():
    base = _next_texts()
    assert _post_problems(base) == []
    stub = {**base, PRACTICE_SERVICE: PRACTICE_STUB}
    assert _post_problems(stub) == [], "the stub service is clean, so every case below fails on its own line"
    assert sorted(m.group(1) for m in PRACTICE_CALL.finditer(PRACTICE_STUB)) == sorted(PRACTICE_PATHS)   # the stub makes each of the nine calls
    assert len({c[0] for c in PRACTICE_CASES}) == len(PRACTICE_CASES) >= 60 and all(len(c) == 4 for c in PRACTICE_CASES)
    passing = [c for c in PRACTICE_CASES if c[3] is None]
    assert len(passing) >= 8 and len(PRACTICE_CASES) - len(passing) >= 50
    for name, target, line, rule in PRACTICE_CASES:
        problems = _post_problems(_practice_variant(base, target, line))
        if rule is None:
            assert problems == [], (name, problems[:3])
        else:   # a case must fail on the rule it names, not only on some other
            assert any(rule in p for p in problems), (name, rule, problems[:3])
    for kind in ("a path built from pieces", "a tenth path", "the call through Api.post(", "the path held in a variable", "the prefix written in the service", "a template string", "a path with a query"):
        assert any(c[0].startswith(kind) and c[1] == "service" and c[3] is not None for c in PRACTICE_CASES), kind
    for name, edit in PRACTICE_TEXT_API.items():
        edited = edit(base[API_CLIENT])
        assert edited != base[API_CLIENT], name
        assert _post_problems({**base, API_CLIENT: edited}) != [], name
    # each of the nine, written anywhere but the two files, fails on the name rule; and so does each written in the service outside its exact call
    assert len(base) >= 40
    for path in PRACTICE_PATHS:
        for rel in base:   # every file under next/ but the client (and the settings service for the one path it may write: the settings scan holds that one to its exact call)
            if rel not in (API_CLIENT, PRACTICE_SERVICE) and not (rel == SETTINGS_SERVICE and path == "/api/reset"):
                assert any(b.startswith("/api/") and path.startswith(b) for b in _banned_in(base[rel] + f'\n"{path}"\n', rel)), (path, rel)
        assert _banned_in(f'"{path}"', PRACTICE_SERVICE) == [] and _banned_in(f'"{path}"', API_CLIENT) == []   # the two files: held by the Practice section instead
        assert any("other than as one of the nine calls" in p for p in _post_problems({**stub, PRACTICE_SERVICE: PRACTICE_STUB + f'var u = "{path}";\n'})), path
        assert any("other than as one of the nine calls" in p for p in _post_problems({**base, PRACTICE_SERVICE: base[PRACTICE_SERVICE] + f'\nvar u = "{path}";\n'})), path + " in the practice service as it is written"
        assert _post_problems({**stub, PRACTICE_SERVICE: PRACTICE_STUB + f'var again = function (body) {{ return Api.practicePost("{path}", body); }};\n'}) == [], path
    # the settings service keeps its one reset call, and the settings scan still fails on its own mutations
    assert _post_problems({**stub, SETTINGS_SERVICE: base[SETTINGS_SERVICE].replace('Api.settingsPost("/api/reset", body)', 'Api.practicePost("/api/reset", body)')}) != []
    assert _post_problems({**stub, SETTINGS_SERVICE: base[SETTINGS_SERVICE] + '\nvar u = "/api/reset";\n'}) != []
    assert _post_problems({**stub, "pages/overview.js": base["pages/overview.js"] + '\nvar u = "/api/reset";\n'}) != []


# ---- Research (stage 9b, part 2): the fifth list of sending addresses, and the two reads that only a service may name ---------------------
RESEARCH_SEND = 'return sendChecked(path, {method: "POST", headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: JSON.stringify({index: index})});'
RESEARCH_CHECK = "if (!okResearchPost(path) || !okPath(path)) return"


def test_the_research_sends_under_next_are_exactly_the_two_and_only_the_api_client_and_the_research_service_name_them():
    texts = _next_texts()
    assert _research_problems(texts) == [] and _post_problems(texts) == []
    api = texts[API_CLIENT]
    assert _research_list_problems(api) == [] and len(RESEARCH_LIST.findall(api)) == 1 and api.count("var RESEARCH_POSTS") == 1
    assert re.findall(r'"([^"]+)"', RESEARCH_LIST.findall(api)[0]) == RESEARCH_PATHS == ["/api/dismiss", "/api/restore"]
    assert [api.count(f'"{lit}"') for lit in RESEARCH_PATHS] == [1, 1] and [api.count(lit) for lit in RESEARCH_PATHS] == [1, 1], "each path once, in the list, and nowhere else (comments included)"
    assert not set(RESEARCH_PATHS) & set(POST_PATHS + SETTINGS_PATHS + PRACTICE_PATHS), "no path is shared with another list"
    # the method: one definition, one export, the path sent as it is (never under the practice prefix), the body built from the one number
    assert api.count(RESEARCH_POST_DEF) == 1 and api.count(RESEARCH_POST_EXPORT) == 1 and api.count(RESEARCH_SEND) == 1 and api.count(RESEARCH_GUARDS[2]) == 1
    assert "PRACTICE_BASE" not in RESEARCH_GUARDS[2] and api.count("JSON.stringify({index: index})") == 1 and api.count("PRACTICE_BASE + path") == 2
    assert api.count("okResearchPost(") == 2 and api.count("indexOfBody(") == 2 and api.count("RESEARCH_POSTS") == 2, "the list: its definition and its one use"
    for name in RESEARCH_CLIENT_NAMES:
        assert [k for k, t in texts.items() if name in t] == [API_CLIENT], name
    for name in ("researchPost", *RESEARCH_PATHS):
        assert sorted(k for k, t in texts.items() if name in t) == sorted(RESEARCH_FILES), name
    # the service: the two sends, each once and in the list's order, with the body {index: index}; and the two reads through the plain Live read
    svc = texts[RESEARCH_SERVICE]
    assert [m.group(1) for m in RESEARCH_CALL.finditer(svc)] == RESEARCH_PATHS and svc.count("researchPost") == 2 and [svc.count(lit) for lit in RESEARCH_PATHS] == [1, 1]
    assert re.findall(r'^      (\w+): function \(index\) \{ return Api\.researchPost\("([^"]+)", \{index: index\}\); \},?$', svc, flags=re.M) == [("dismiss", "/api/dismiss"), ("restore", "/api/restore")]
    assert svc.count('size: function (ticker) { var s = symbolOf(ticker); return s === null ? refuse() : Api.get("/api/size?ticker=" + enc(s)); },') == 1
    assert svc.count('costs: function (amount) { var a = amountOf(amount); return a === null ? refuse() : Api.get("/api/costs?amount=" + enc(String(a))); }') == 1
    assert svc.count("var SYMBOL = /^[A-Z0-9][A-Z0-9&._-]{0,19}$/;") == 1 == texts[PRACTICE_SERVICE].count("var SYMBOL = /^[A-Z0-9][A-Z0-9&._-]{0,19}$/;"), "the practice service's own pattern for a stock code"
    assert svc.count('function amountOf(a) { return typeof a === "number" && isFinite(a) && a > 0 ? a : null; }') == 1
    assert not re.search(r"\bApi\s*\.\s*(?:post|settingsPost|practicePost|practiceGet|replayPost|replayGet)\b", svc), "it sends through the research method and no other"
    # the two reads are named by services alone: the practice service (the size, on the practice side) and the research service (both, on the Live side)
    assert sorted(k for k, t in texts.items() if TOOL_READS.search(t)) == [PRACTICE_SERVICE, RESEARCH_SERVICE]
    assert [k for k, t in texts.items() if "/api/costs" in t] == [RESEARCH_SERVICE]
    assert "/api/dismiss" in BANNED and "/api/restore" in BANNED and "/api/ask" in BANNED   # nothing left the banned names: two files gained an exact exception


# [name, a text of services/api-client.js, what it is changed to]: each edit, made everywhere the text stands, must make the scan fail. The Node harness reads the same file.
RESEARCH_TEXT_API = json.loads((Path(__file__).parent / "research_scan_edits.json").read_text(encoding="utf-8"))


def _research_variant(base, target, line):
    """The files with one line added to the file the case names: the research service, the Api client, or `file:<path>`."""
    rel = RESEARCH_SERVICE if target == "service" else API_CLIENT if target == "api-client" else target.split(":", 1)[1]
    return {**base, rel: base[rel] + "\n" + line + "\n"}


def test_the_research_scan_fails_on_every_way_round_the_research_list():
    base = _next_texts()
    assert _post_problems(base) == []
    assert len({c[0] for c in RESEARCH_CASES}) == len(RESEARCH_CASES) >= 70 and all(len(c) == 4 for c in RESEARCH_CASES)
    passing = [c for c in RESEARCH_CASES if c[3] is None]
    assert len(passing) >= 8 and len(RESEARCH_CASES) - len(passing) >= 60
    for name, target, line, rule in RESEARCH_CASES:
        problems = _post_problems(_research_variant(base, target, line))
        if rule is None:
            assert problems == [], (name, problems[:3])
        else:   # a case must fail on the rule it names, not only on some other
            assert any(rule in p for p in problems), (name, rule, problems[:3])
    # neither new method can be written to form a settings, practice, order or approvals address, and the other sends cannot be written to form the two new ones
    for kind in ("a third path, a settings address", "a third path, a practice address", "a third path, the practice order", "a third path, an approvals action", "the prefix written in the service",
                 "the call through Api.post(", "the call through the practice send", "the call through the settings send", "the practice send given the hiding", "the settings send given the hiding",
                 "a path built from pieces", "the path held in a variable", "a template string", "a path with a query", "another body", "the size read in the research page", "the costs read in the research model"):
        assert any(c[0].startswith(kind) and c[3] is not None for c in RESEARCH_CASES), kind
    assert len({e[0] for e in RESEARCH_TEXT_API}) == len(RESEARCH_TEXT_API) >= 45 and all(len(e) == 3 for e in RESEARCH_TEXT_API)
    for name, old, new in RESEARCH_TEXT_API:
        edited = base[API_CLIENT].replace(old, new)
        assert edited != base[API_CLIENT], name
        assert _post_problems({**base, API_CLIENT: edited}) != [], name
    # each of the two, written anywhere but the two files, fails on the name rule; and so does each written in the service outside its exact call
    assert len(base) >= 40
    for path in RESEARCH_PATHS:
        for rel in base:
            if rel not in RESEARCH_FILES:
                assert path in _banned_in(base[rel] + f'\n"{path}"\n', rel), (path, rel)
        assert _banned_in(f'"{path}"', RESEARCH_SERVICE) == [] and _banned_in(f'"{path}"', API_CLIENT) == []   # the two files: held by the Research section instead
        assert any("other than as one of the two calls" in p for p in _post_problems({**base, RESEARCH_SERVICE: base[RESEARCH_SERVICE] + f'\nvar u = "{path}";\n'})), path
        assert any(f"names {path} outside the RESEARCH_POSTS list" in p for p in _post_problems({**base, API_CLIENT: base[API_CLIENT] + f'\nvar u = "{path}";\n'})), path
    # each of the two reads, written in any file outside services/, fails; inside services/ it does not
    for read in ("/api/size", "/api/costs"):
        for rel in base:
            problems = _research_problems({**base, rel: base[rel] + f'\n// {read}\n'})
            assert (problems == []) is rel.startswith("services/"), (read, rel, problems[:2])
    # the service with a call taken out, or the two swapped, is not the service
    svc = base[RESEARCH_SERVICE]
    for edited in (svc.replace('      restore: function (index) { return Api.researchPost("/api/restore", {index: index}); },\n', ""),
                   svc.replace('Api.researchPost("/api/dismiss", {index: index})', 'Api.researchPost("/api/restore", {index: index})'),
                   svc.replace('Api.researchPost("/api/restore", {index: index})', 'Api.researchPost("/api/restore", {index: index + 1})')):
        assert edited != svc and _post_problems({**base, RESEARCH_SERVICE: edited}) != []


# ---- Ask (stage 9b, part 3): the sixth list of sending addresses, the news read that only a service may name, and no sound anywhere -------------
def test_the_ask_send_under_next_is_exactly_the_one_and_only_the_api_client_names_its_address():
    texts = _next_texts()
    assert _ask_problems(texts) == [] and _sound_problems(texts) == [] and _post_problems(texts) == []
    api = texts[API_CLIENT]
    assert _ask_list_problems(api) == [] and len(ASK_LIST.findall(api)) == 1 and api.count("var ASK_POSTS") == 1
    assert re.findall(r'"([^"]+)"', ASK_LIST.findall(api)[0]) == ASK_PATHS == ["/api/ask"]
    assert api.count('"/api/ask"') == 1 == api.count("/api/ask"), "the path once, in the list, and nowhere else (comments included)"
    assert not set(ASK_PATHS) & set(POST_PATHS + SETTINGS_PATHS + PRACTICE_PATHS + RESEARCH_PATHS), "no path is shared with another list"
    assert re.findall(r"var ([A-Z_]+) = Object\.freeze\(\[", api) == ["POST_PATHS", "REPLAY_ACTIONS", "SETTINGS_POSTS", "PRACTICE_POSTS", "RESEARCH_POSTS", "ASK_POSTS", "TOOL_POSTS"], "six frozen lists, in order"
    # the method: one definition, one export, no address taken from the caller, the body built here, the side exactly true or exactly false
    assert api.count(ASK_POST_DEF) == 1 and api.count(ASK_POST_EXPORT) == 1 and [api.count(g) for g in ASK_GUARDS] == [1, 1, 1, 1]
    assert "path" not in ASK_GUARDS[3] and "path" not in ASK_GUARDS[2], "neither the method nor its body builder takes or names an address"
    assert api.count("ASK_POSTS[0]") == 2 and api.count("ASK_POSTS") == 3, "the list: its definition and its two uses, the first entry each time"
    assert api.count("JSON.stringify({text: t})") == 1 and api.count("JSON.stringify({text: t, ticker: ticker})") == 1 and api.count("askBody(") == 2
    # the practice prefix: one constant, used on three lines and no more (the two practice methods, and the question method when practice is exactly true)
    code = "\n".join(line for line in api.split("\n") if not line.strip().startswith("//"))
    assert code.count("PRACTICE_BASE") == 4 and api.count(PRACTICE_BASE_DEF) == 1 and [api.count(x) for x in (*PRACTICE_SENDS, ASK_PRACTICE_SEND)] == [1, 1, 1]
    assert api.count("PRACTICE_BASE + ") == 3 and api.count("PRACTICE_BASE + path") == 2 and api.count("PRACTICE_BASE + ASK_POSTS[0]") == 1 and api.count(ASK_LIVE_SEND) == 1
    assert ASK_PRACTICE_SEND.startswith("if (practice === true) return ") and "PRACTICE_BASE" not in ASK_LIVE_SEND
    # who may name what
    for name in ASK_CLIENT_NAMES:
        assert [k for k, t in texts.items() if name in t] == [API_CLIENT], name
    assert sorted(k for k, t in texts.items() if "askPost" in t) == sorted([API_CLIENT, ASK_SERVICE])
    assert [k for k, t in texts.items() if "/api/ask" in t] == [API_CLIENT] and "/api/ask" in BANNED
    assert [k for k, t in texts.items() if NEWS_TODAY in t] == [ASK_SERVICE], "today's news is read by the question service alone"
    # the service: the one send, on the shell's own client with a longer limit; two reads of the news; no address of the question, no other sending method
    svc = texts[ASK_SERVICE]
    assert svc.count("askPost") == 1 and svc.count(ASK_CALL_LINE) == 1 and svc.count(ASK_CLIENT_LINE) == 1 and "/api/ask" not in svc
    assert svc.count("var ASK_TIMEOUT_MS = 45000, NEWS_TIMEOUT_MS = 45000;") == 1 and svc.count("var Slow = own ? client.create({timeoutMs: NEWS_TIMEOUT_MS}) : client;") == 1
    assert re.findall(r'"(/api/[^"]*)"', svc) == ["/api/news/today?scope=stock&ticker=", "/api/news/today?scope="] and svc.count("Slow.get(") == 2 and svc.count(".get(") == 2
    assert svc.count("//#region registration") == 1 and svc.count("//#endregion registration") == 1 and HARD_SERVICE.match(ASK_SERVICE)
    assert not ASK_OTHER_SENDS.search(svc)
    # sound: nothing under next/ names a recording, audio or socket interface, and the one file that names a speech interface is pages/voice.js (task 7)
    assert VOICE_FILE in texts and [k for k, t in texts.items() if VOICE_NAMES.search(t)] == [VOICE_FILE] and not [k for k, t in texts.items() if SOUND_BANNED.search(t)]


# [name, "api-client" or "service", a text of that file, what it is changed to]: each edit, made everywhere the text stands, must make the scan fail. The Node harness reads the same file.
ASK_TEXT_EDITS = json.loads((Path(__file__).parent / "ask_scan_edits.json").read_text(encoding="utf-8"))
SOUND_WORDS = ("getUserMedia", "webkitGetUserMedia", "MediaRecorder", "AudioContext", "webkitAudioContext", "mediaDevices", "WebSocket", "MediaStream", "AudioWorklet", "RTCPeerConnection")
VOICE_WORDS = ("SpeechRecognition", "webkitSpeechRecognition", "speechSynthesis", "SpeechSynthesisUtterance", "SpeechGrammarList")


def _ask_variant(base, target, line):
    """The files with one line added to the file the case names: the question service, the Api client, or `file:<path>`."""
    rel = ASK_SERVICE if target == "service" else API_CLIENT if target == "api-client" else target.split(":", 1)[1]
    return {**base, rel: base[rel] + "\n" + line + "\n"}


def test_the_ask_scan_fails_on_every_way_round_the_ask_list_and_on_any_name_of_a_sound_interface():
    base = _next_texts()
    assert _post_problems(base) == []
    assert len({c[0] for c in ASK_CASES}) == len(ASK_CASES) >= 100 and all(len(c) == 4 for c in ASK_CASES)
    passing = [c for c in ASK_CASES if c[3] is None]
    assert len(passing) >= 8 and len(ASK_CASES) - len(passing) >= 90
    for name, target, line, rule in ASK_CASES:
        problems = _post_problems(_ask_variant(base, target, line))
        if rule is None:
            assert problems == [], (name, problems[:3])
        else:   # a case must fail on the rule it names, not only on some other
            assert any(rule in p for p in problems), (name, rule, problems[:3])
    # the question cannot be written to form a settings, practice, order, approvals, research or kill-switch address, and the other sends cannot be written to form the question
    for kind in ("a second address, the practice order", "a second address, a settings address", "a second address, an approvals action", "a second address, the kill switch",
                 "a second address, the hiding", "a second address, the practice reset", "the call through Api.post(", "the call through the practice send", "the call through the research send",
                 "the call through the settings send", "the call through the replay send", "the practice send given the ask", "the research send given the ask", "the settings send given the ask",
                 "a path built from pieces", "a template string", "a path with a query", "the prefix written in the service", "the side fixed to practice", "the side turned round",
                 "the news read in a page", "the news read in the model", "the microphone stream", "a recorder", "an audio context", "a socket", "speech to text in the model", "read aloud in the shell",
                 "tasks 5 to 7: the question's address in the dialog", "tasks 5 to 7: the client's question method in the dialog", "tasks 5 to 7: the client's question method in the panel",
                 "tasks 5 to 7: the news address in the panel", "tasks 5 to 7: speech to text in the dialog", "tasks 5 to 7: read aloud in the panel", "tasks 5 to 7: a recorder in the voice file",
                 "tasks 5 to 7: the microphone stream in the voice file", "tasks 5 to 7: an audio context in the voice file", "tasks 5 to 7: a practice send in the dialog",
                 "tasks 5 to 7: the practice prefix in the dialog", "tasks 5 to 7: a network call in the voice file", "tasks 5 to 7: an order address in the dialog"):
        assert any(c[0].startswith(kind) and c[3] is not None for c in ASK_CASES), kind
    assert len({e[0] for e in ASK_TEXT_EDITS}) == len(ASK_TEXT_EDITS) >= 60 and all(len(e) == 4 and e[1] in ("api-client", "service") for e in ASK_TEXT_EDITS)
    assert sum(1 for e in ASK_TEXT_EDITS if e[1] == "service") >= 8
    for name, target, old, new in ASK_TEXT_EDITS:
        rel = API_CLIENT if target == "api-client" else ASK_SERVICE
        edited = base[rel].replace(old, new)
        assert edited != base[rel], name
        assert _post_problems({**base, rel: edited}) != [], name
    # the path, written anywhere but the client, fails on the name rule; written in the client outside its list, on the list rule
    assert len(base) >= 40
    for rel in base:
        if rel != API_CLIENT:
            assert "/api/ask" in _banned_in(base[rel] + '\n"/api/ask"\n', rel), rel
            assert any("names askPost" in p or "askPost is not the one allowed call" in p for p in _ask_problems({**base, rel: base[rel] + "\n// askPost\n"})), rel
    assert _banned_in('"/api/ask"', API_CLIENT) == [] and _banned_in('"/api/ask"', ASK_SERVICE) == ["/api/ask"]   # the client: held by the Ask section instead; the service: banned like any file
    assert any("names /api/ask outside the ASK_POSTS list" in p for p in _post_problems({**base, API_CLIENT: base[API_CLIENT] + '\nvar u = "/api/ask";\n'}))
    # today's news, written in any file outside services/, fails; inside services/ it does not
    for rel in base:
        problems = _ask_problems({**base, rel: base[rel] + f"\n// {NEWS_TODAY}\n"})
        assert (problems == []) is rel.startswith("services/"), (rel, problems[:2])
    # every name of a sound interface fails in every file (comments and any letter case included); a speech name fails everywhere but in pages/voice.js, where a sound name still fails
    for rel in base:
        for word in SOUND_WORDS + VOICE_WORDS:
            for spelled in (word, word.lower(), word.upper()):
                found = _sound_problems({rel: base[rel] + f"\n// {spelled}\n"})   # (the rule reads one file at a time, so the one file is enough)
                assert (found == []) is (rel == VOICE_FILE and word in VOICE_WORDS), (rel, spelled)   # (task 7: the voice file exists now, and it is the one place a speech name may stand)
    voice = "(function () { var R = window.SpeechRecognition || window.webkitSpeechRecognition, S = window.speechSynthesis; var u = new SpeechSynthesisUtterance(''); })();\n"
    assert VOICE_FILE in base and _sound_problems({**base, VOICE_FILE: voice}) == [] and _sound_problems(base) == []
    assert all(w in base[VOICE_FILE] for w in ("SpeechRecognition", "webkitSpeechRecognition", "speechSynthesis", "SpeechSynthesisUtterance")), "the real file uses both speech interfaces"
    for word in SOUND_WORDS:
        assert any("names the sound interface" in p for p in _sound_problems({**base, VOICE_FILE: voice + f"// {word}\n"})), word
        assert any("names the sound interface" in p for p in _sound_problems({**base, VOICE_FILE: base[VOICE_FILE] + f"\n// {word}\n"})), word
    assert _sound_problems({**base, "pages/voice-model.js": voice}) != [] and _sound_problems({**base, "pages/voice.js.js": voice}) != [], "only the one file"
    # the service without its call is not the service, and no service file at all is a problem
    assert any("missing" in p for p in _ask_problems({k: v for k, v in base.items() if k != ASK_SERVICE}))


# ---- Live and Practice (stage 9b, part 1, task 3): the switch, the PRACTICE badge, the edge, the notice line and the practice service ----
def test_the_header_has_a_live_and_practice_switch_of_two_real_buttons_and_a_place_for_the_notice_line(shell_server):
    body = _get(shell_server, "/next")[2]
    group = re.search(r'<div id="account" class="account-switch" role="group" aria-label="Account shown">(.*?)</div>', body, flags=re.S)
    assert group and body.count('id="account"') == 1 and body.count('aria-label="Account shown"') == 1
    assert re.findall(r"<button[^>]*>[^<]*</button>", group.group(1)) == [
        '<button id="account-live" type="button" data-account="live" aria-pressed="true">Live</button>',
        '<button id="account-practice" type="button" data-account="practice" aria-pressed="false">Practice</button>']
    assert not INLINE_HANDLER.search(group.group(0)) and not re.search(r"<(?:a|input|select)\b", group.group(0)), "no handler attribute, and one control for the choice"
    assert body.index('id="title"') < body.index('id="account"') < body.index('id="mode"') < body.index('id="context"') < body.index('id="market"')
    assert re.search(r'<div class="head-left">.*id="account".*</div>\s*<div class="head-right">', body, flags=re.S)
    assert body.count('<div id="notice"></div>') == 1 and body.index('id="banner"') < body.index('id="notice"') < body.index('<main id="page"')
    assert re.search(r'<button id="stop" type="button">Stop</button>', body), "the Stop button's tag is exactly as it was"
    assert "Paper trading only" not in body and "Demo" not in body


def test_the_practice_edge_the_badge_and_the_notice_are_styled_by_the_practice_token_only_and_the_switch_is_thumb_sized():
    css = (NEXT / "styles" / "layout.css").read_text(encoding="utf-8")
    assert re.search(r'\.shell\[data-context="practice"\]\s+\.content\s*\{[^}]*border-left:\s*4px solid var\(--practice\)', css)
    assert re.search(r'\.context-badge\[data-context="practice"\]\s*\{[^}]*color:\s*var\(--practice\)[^}]*border-color:\s*var\(--practice\)', css)
    assert re.search(r"\.practice-notice\s*\{[^}]*border:\s*1px solid var\(--practice\)", css)
    assert re.search(r'\.shell\[data-context="replay"\]\s+\.content\s*\{[^}]*border-left:\s*4px solid var\(--replay\)', css), "the Replay edge is as it was"
    practice = "\n".join(line for line in css.split("\n") if "practice" in line or "account-switch" in line or "#notice" in line)
    assert not re.search(r"#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|gradient|blur", practice.replace("#notice", "")), "tokens only: no colour of its own, no gradient, no blur"
    assert re.search(r"\.account-switch button\s*\{[^}]*min-height:\s*44px", css), "each button is at least 44 px high"
    assert re.search(r"\.account-switch\[hidden\]\s*\{\s*display:\s*none", css), "hidden on Replay really hides it"
    assert re.search(r'\.account-switch button\[aria-pressed="true"\]\s*\{[^}]*font-weight:\s*600[^}]*box-shadow', css), "the pressed button is bold and underlined, not only another colour"
    assert re.search(r"#notice:empty\s*\{\s*display:\s*none", css)
    app = (NEXT / "app.js").read_text(encoding="utf-8")
    assert app.count('"PRACTICE · practice money only"') == 1, "the badge's words are the signal, written once"
    assert app.count('"This page shows your Live account. Its practice view is not built yet."') == 1
    assert app.count('"Live only: this page controls or reports on the real agent."') == 1
    assert app.count('"Same in Live and Practice: this page shows market and research data, not account money."') == 1


def test_every_destination_has_its_practice_kind_and_none_is_left_unbuilt():
    """Stage 9b, part 1, task 7: Overview, Portfolio, Deals and orders and AI research draw the practice figures themselves and mark their own Live-only sections ("mixed");
    Strategy lab and Screener show market and research data that is the same in both accounts ("shared", said in one line above the page); System health is about the real agent
    ("live-only"). Only Replay keeps the old word, and it never takes the choice (the switch is hidden there)."""
    app = (NEXT / "app.js").read_text(encoding="utf-8")
    m = re.search(r"var PRACTICE_VIEWS = Object\.freeze\(\{([^}]*)\}\);", app)
    assert m and app.count("var PRACTICE_VIEWS") == 1
    kinds = dict(re.findall(r'(\w+): "([a-z-]+)"', m.group(1)))
    assert kinds == {"overview": "mixed", "portfolio": "mixed", "deals": "mixed", "research": "mixed", "strategy": "shared", "replay": "live", "screener": "shared", "health": "live-only"}
    assert [k for k, v in kinds.items() if v == "live"] == ["replay"]
    assert re.search(r'function takesAccount\(routeId\) \{ return typeof routeId === "string" && routeId !== "replay" && own\(PRACTICE_VIEWS, routeId\); \}', app), "Replay never takes the choice"
    notices = re.search(r"var PRACTICE_NOTICES = Object\.freeze\(\{(.*?)\}\);", app, flags=re.S)
    assert notices and set(re.findall(r'"([a-z-]+)": "', notices.group(1))) == {"live", "live-only", "shared"}
    # the pages that mark their own sections read the account from the shell, and nothing else does
    pages = NEXT / "pages"
    for name in ("overview.js", "portfolio.js", "deals.js", "research.js"):
        assert "I.App.account()" in (pages / name).read_text(encoding="utf-8"), name
    for name in ("strategy.js", "screener.js", "health.js", "replay.js"):
        assert "App.account" not in (pages / name).read_text(encoding="utf-8"), name


def test_the_account_choice_is_kept_in_the_address_and_never_in_the_browser():
    for rel in ("app.js", "state/address.js", "services/practice-service.js"):
        text = (NEXT / rel).read_text(encoding="utf-8")
        assert not re.search(r"localStorage|sessionStorage|document\.cookie|indexedDB|\bcaches\b|window\.name", text), rel
    app = (NEXT / "app.js").read_text(encoding="utf-8")
    assert "new Date" not in app
    assert app.count("Address.keep(") == 1 and app.count("function applyAddress(hash)") == 1
    assert app.count("applyAddress(") == 2, "the account is set in one place, from the address, at a page change"
    assert len(re.findall(r"(?<![\w.])account = ", app)) == 2 and "var account = LIVE, rawAccount = LIVE;" in app and "account = next; rawAccount = addressAccount(hash);" in app


def test_the_practice_service_is_in_the_hard_form_with_three_reads_and_the_nine_sends_each_written_once():
    texts = _next_texts()
    svc = texts[PRACTICE_SERVICE]
    assert HARD_SERVICE.match(PRACTICE_SERVICE) and _hard_problems(texts) == [] and _practice_problems(texts) == []
    outside, inside, bad = _screener_block(PRACTICE_SERVICE, svc)
    assert bad == [] and "function link(name, nodePath)" in inside and "function publish(name, api)" in inside
    assert not re.search(r"\bwindow\b|\bdocument\b|\bIDEV\b|\bglobalThis\b|\bself\b|\brequire\b|\bmodule\b", outside), "outside the block it never names the window"
    assert re.findall(r"\bApi\s*\.\s*\w+", svc) == ["Api.practiceGet"] * 3 + ["Api.practicePost"] * 9 and svc.count('Api.practiceGet("/api/state")') == 1
    # the three reads: the state, and two that take one checked stock code, encoded, after a literal address
    assert re.findall(r'practiceGet\("([^"]*)"([^;]*);', svc) == [("/api/state", ")"), ("/api/size?ticker=", " + U.enc(s))"), ("/api/lookup?ticker=", " + U.enc(s))")]
    assert svc.count("var s = symbolOf(ticker); return s === null ? U.refuse() : Api.practiceGet(") == 2 and svc.count("var SYMBOL = /^[A-Z0-9][A-Z0-9&._-]{0,19}$/;") == 1
    # the nine sends: each hands the client the body it was given, to one literal address, and does nothing else
    sends = re.findall(r'^      (\w+): function \(body\) \{ return Api\.practicePost\("([^"]+)", body\); \},?$', svc, flags=re.M)
    assert sends == list(zip(["order", "cancel", "close", "stop", "sellPreview", "sell", "copyGroww", "resetToGroww", "reset"], PRACTICE_PATHS))
    code = "\n".join(line for line in svc.split("\n") if not line.strip().startswith("//"))
    assert not re.search(r"\bpost\b", code, re.I) and "settingsPost" not in svc and not re.search(r"\bApi\s*\.\s*(?:get|post|replayGet|replayPost|create)\b", svc), "it calls the two practice methods and no other"
    assert ('publish("PracticeService", Object.freeze({state: api.state, size: api.size, lookup: api.lookup, order: api.order, cancel: api.cancel, close: api.close, stop: api.stop,\n'
            '    sellPreview: api.sellPreview, sell: api.sell, copyGroww: api.copyGroww, resetToGroww: api.resetToGroww, reset: api.reset, create: create}));') in svc
    for line in ("var a = arguments;", "var k = Object.keys(Api);", "var f = [Api].filter(function (x) { return x; });", "function f(...a) {}",
                 'Api.practiceGet("/api/" + what);', "var read = Api.practiceGet;", 'var p = "/api/order";', 'Api.practicePost("/api/dismiss", {});', "var t = `x`;"):
        assert _post_problems({**texts, PRACTICE_SERVICE: svc + "\n" + line + "\n"}) != [], line
    # the shell reaches the practice account through this service alone
    app = texts["app.js"]
    assert app.count('var Practice = lib("PracticeService", "./services/practice-service.js");') == 1 and app.count("Practice.") == 1
    assert app.count("makePracticeState({load: function () { return Practice.state(); }, now: shellClock, account: currentAccount})") == 1
    # ... and the practice sections (task 6), which are handed it when the Portfolio page makes them; no other page names it
    # (task 7) the AI research page reads one thing through it in the Practice view, the look-up of one stock, written once in its registration
    assert sorted(k for k, t in texts.items() if "PracticeService" in t) == ["app.js", "pages/practice.js", "pages/research.js", PRACTICE_SERVICE]
    research = texts["pages/research.js"]
    # (stage 9b, part 2, task 8) and a second read, the practice account's suggested size of one stock, for the position size tool in the Practice view: two reads, each written
    # once in its registration, and no send (the paper order of a card goes through the practice sections' own order path, never through this file)
    assert research.count("PracticeService") == 4 and research.count("I.PracticeService ? I.PracticeService.lookup(t) : Promise.reject(") == 1 \
        and research.count("I.PracticeService ? I.PracticeService.size(t) : Promise.reject(") == 1, "research.js names the look-up and the size and nothing else of the service"
    assert sorted(set(re.findall(r"PracticeService\.(\w+)", research))) == ["lookup", "size"]


# ---- the review's bypasses (tests/hard_scan_cases.json: [name, kind, code], read by the Node harness too): each must fail on the health service, on a health page file and on a Screener page file ----
HARD_CASES = json.loads((Path(__file__).parent / "hard_scan_cases.json").read_text(encoding="utf-8"))
HARD_REQUIRED = ("S1", "S2", "S3", "S5", "S7", "P1", "P2", "P6", "M1b", "N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8")   # the nine the review named and the eight of the final review; the others are tried too and reported


def _hard_variants(base, kind, code):
    """The same bypass applied to: the health service, the settings service, a health page file, a Settings page file and a Screener page file (each a clean stub, so a case can only fail on its own lines)."""
    blk, out = (code if kind == "page-block+outside" else ("", code))
    out_files = {}
    for name, svc, mark in (("the health service", HEALTH_SERVICE, "  function create(Api) {\n"), ("the settings service", SETTINGS_SERVICE, "  function create(Base) {\n")):
        assert mark in base[svc]
        out_files[name] = {**base, svc: base[svc].replace(mark, mark + (blk + "\n" if blk else "") + out + "\n", 1)}
    for name, rel in (("a health page file", "pages/health.js"), ("a Settings page file", "pages/settings-x.js"), ("a Screener page file", "pages/screener-x.js")):
        stub = HEALTH_STUB.replace("  //#endregion registration", (blk + "\n" if blk else "") + "  //#endregion registration").replace('  publish("HealthStub"', out + '\n  publish("HealthStub"')
        out_files[name] = {**base, "pages/health.js": HEALTH_STUB, rel: stub}
    return out_files


def test_the_reviews_bypasses_fail_on_the_health_service_the_settings_service_and_a_page_of_each():
    base = _next_texts()
    assert _post_problems(base) == []
    assert _post_problems({**base, "pages/health.js": HEALTH_STUB, "pages/screener-x.js": HEALTH_STUB, "pages/settings-x.js": HEALTH_STUB}) == [], "the clean stubs are clean"
    named = {c[0].split(" ")[0]: c for c in HARD_CASES}
    assert all(k in named for k in HARD_REQUIRED)
    missed = []
    for name, kind, code in HARD_CASES:
        for where, files in _hard_variants(base, kind, code).items():
            if _post_problems(files) == []:
                missed.append(f"{name} on {where}")
    assert [m for m in missed if m.split(" ")[0] in HARD_REQUIRED] == [], missed
    assert missed == [], f"not every bypass fails: {missed}"


def test_the_hard_rules_name_what_they_ban_and_leave_ordinary_code_alone():
    base = _next_texts()
    stub = {**base, "pages/health.js": HEALTH_STUB}

    def page(line):
        return {**stub, "pages/health.js": HEALTH_STUB.replace('  publish("HealthStub"', line + '\n  publish("HealthStub"')}
    for bad in ("var t = `x`;", "// a comment with a backtick ` in it", "var n = \"\\u0061\";", "var n = \"\\x61\";", "var a = arguments;", "var v = Object.values(x);", "var v = Object.entries(x);", "var v = Object.getOwnPropertyNames(x);"):
        assert _post_problems(page(bad)) != [], bad
    for bad in ("var v = Object.keys(x);", "var f = Array.from(x);", "var f = x.find(function () {});", "var f = x.filter(function () {});", "var g = [...x];", "function f(...a) {}"):
        assert _post_problems({**stub, HEALTH_SERVICE: base[HEALTH_SERVICE] + "\n" + bad + "\n"}) != [], bad + " (service)"
    for ok in ("var v = Object.keys(x);", "var f = Array.from(x);", "var s = 'a unicode word: u0061';", "var r = x.filter(function (y) { return y; });", "// a comment about Object keys"):
        assert _post_problems(page(ok)) == [], ok
    # in the block, the word IDEV only on the exact lines of the registration
    blocky = HEALTH_STUB.replace("  //#endregion registration", "    var z = window.IDEV;\n  //#endregion registration")
    assert _post_problems({**stub, "pages/health.js": blocky}) != []


# ---- The research tools (stage 9c): the seventh list of sending addresses ------------------------------------------------------------------------------
def test_the_tool_sends_under_next_are_exactly_the_four_and_only_two_files_name_them():
    texts = _next_texts()
    assert _tool_problems(texts) == [] and _post_problems(texts) == []
    api, svc = texts[API_CLIENT], texts[TOOL_SERVICE]
    assert _tool_list_problems(api) == [] and re.findall(r'"([^"]+)"', TOOL_LIST.findall(api)[0]) == TOOL_PATHS
    assert not set(TOOL_PATHS) & set(POST_PATHS + SETTINGS_PATHS + PRACTICE_PATHS + RESEARCH_PATHS + ASK_PATHS), "no path is shared with another list"
    for path in TOOL_PATHS:
        assert sorted(k for k, t in texts.items() if re.search(re.escape(path) + r"(?![A-Za-z0-9_\-])", t)) == sorted(TOOL_FILES), path
        assert api.count(f'"{path}"') == 1 and svc.count(f'"{path}"') == 1, path
    assert sorted(k for k, t in texts.items() if "toolPost" in t) == sorted(TOOL_FILES)
    for name in TOOL_STARTS:
        assert sorted(k for k, t in texts.items() if name in t) == sorted([TOOL_SERVICE, TOOL_PAGE]), name


TOOL_CASES = [   # (file, one line added, the rule it must fail on; None: it must pass)
    (TOOL_SERVICE, "// a run reads public prices", None),
    ("pages/overview.js", 'var a = "/api/screens-x", b = "/api/screen-x";', None),
    (TOOL_SERVICE, 'Api.toolPost("/api/order", choices);', "toolPost is not one of the four allowed calls"),
    (TOOL_SERVICE, 'Api.toolPost("/api/screen", {universe: "NIFTY50"});', "toolPost is not one of the four allowed calls"),
    (TOOL_SERVICE, 'Api.toolPost("/api/screen?x=1", choices);', "toolPost is not one of the four allowed calls"),
    (TOOL_SERVICE, 'Api.toolPost(path, choices);', "toolPost is not one of the four allowed calls"),
    (TOOL_SERVICE, 'var send = Api.toolPost;', "toolPost is not one of the four allowed calls"),
    (TOOL_SERVICE, 'Api.toolPost("/api/screen", choices);', "needs exactly one Api.toolPost of each"),
    (TOOL_SERVICE, 'Api.toolPost("/api/" + "screen", choices);', "a route built from pieces"),
    (TOOL_SERVICE, 'Api.researchPost("/x", choices);', "uses another sending method"),
    (TOOL_SERVICE, 'Api.practicePost("/x", choices);', "uses another sending method"),
    (TOOL_SERVICE, 'Api.askPost("x");', "uses another sending method"),
    (TOOL_SERVICE, "// GET /api/signal-lab", "other than as one of the four calls"),
    (TOOL_SERVICE, "var u = `x`;", "a backtick or an escaped letter"),
    ("pages/strategy.js", 'Api.toolPost("/api/screen", choices);', "names toolPost"),
    (TOOL_PAGE, 'var u = "/api/backtest";', "names /api/backtest"),
    (TOOL_PAGE, "// toolPost", "names toolPost"),
    ("pages/overview.js", "Service.runScreen({});", "names runScreen"),
    ("app.js", "Service.runDeals({});", "names runDeals"),
    (API_CLIENT, 'var again = "/api/signal-lab";', "outside the TOOL_POSTS list"),
    (API_CLIENT, "var send = base.toolPost;", "toolPost is used other than as its definition and its export"),
    (API_CLIENT, 'TOOL_POSTS.push("/api/order");', "TOOL_POSTS used other than as .indexOf("),
    (API_CLIENT, 'var TOOL_POSTS = Object.freeze(["/api/screen"]);', "needs exactly one `var TOOL_POSTS"),
]
TOOL_EDITS = [   # (what is changed in the client, to what)
    ('    "/api/backtest"\n', '    "/api/backtest",\n    "/api/order"\n'), ('    "/api/screen",\n', ""), ("var TOOL_POSTS = Object.freeze([", "var TOOL_POSTS = (["),
    ("wholeIn(v, 5, 100)", "wholeIn(v, 5, 1000)"), ("wholeIn(v, 3, 50)", "wholeIn(v, 1, 50)"), ("wholeIn(v, 30, 1500)", "wholeIn(v, 1, 9999)"), ("v <= 500", "v <= 5000"),
    ("if (Reflect.ownKeys(b).length !== names.length) return null;", ""), ("if (!fields[names[i]](v)) return null;", ""), ("var text = toolBody(path, body);", "var text = JSON.stringify(body);"),
    ("if (!okToolPost(path) || !okPath(path))", "if (!okPath(path))"), ('"NIFTYSMALLCAP250"]', '"NIFTYSMALLCAP250", "HOLDINGS"]'),
]


def test_the_tool_scan_fails_on_every_way_round_the_seventh_list():
    base = _next_texts()
    for rel, line, rule in TOOL_CASES:
        problems = _post_problems({**base, rel: base[rel] + "\n" + line + "\n"})
        assert problems == [] if rule is None else any(rule in p for p in problems), (rel, line, rule, problems[:3])
    for old, new in TOOL_EDITS:
        edited = base[API_CLIENT].replace(old, new)
        assert edited != base[API_CLIENT] and any("TOOL_POSTS" in p or "toolPost" in p for p in _tool_list_problems(edited)), (old, new)
