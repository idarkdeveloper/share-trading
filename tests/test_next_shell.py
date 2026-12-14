"""The /next shell: the allow-listed static route, the page markup, the old pages untouched, and the hash router
through a Node harness (no browser, no DOM)."""
import http.client
import json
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


def test_search_has_no_handler_yet_so_it_is_disabled_and_says_so(shell_server):
    import re
    body = _get(shell_server, "/next")[2]
    tag = re.search(r'<button[^>]*id="search"[^>]*>', body).group(0)
    assert re.search(r"\bdisabled\b", tag) and 'title="Search arrives in a later step"' in tag and 'type="button"' in tag
    assert "Ctrl K" not in body and "Ctrl+K" not in body
    assert "search" not in (NEXT / "app.js").read_text(encoding="utf-8").lower().replace("research", "")   # no handler to wire yet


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
    order = ["components/format.js", "components/toast.js", "components/chart-panel.js", "services/api-client.js", "app.js", "pages/gallery.js"]
    pos = [body.index("/next/static/" + n) for n in order]
    assert pos == sorted(pos)
    for n in ("services/api-client.js", "pages/gallery.js"):
        status, r, text = _get(shell_server, "/next/static/" + n)
        assert status == 200 and r.getheader("Content-Type").startswith("text/javascript") and "IDEV" in text
    assert 'href="#gallery"' not in _get(shell_server, "/next/static/app.js")[2]   # the gallery is not in the nav


def test_the_shell_reads_state_with_get_only_and_the_one_post_is_the_kill_switch():
    """The stop flow is the only code that may POST, and only to the kill-switch route (the Node harness scans the same)."""
    import re
    texts = {f.relative_to(NEXT).as_posix(): f.read_text(encoding="utf-8") for f in NEXT.rglob("*.js")}
    assert [k for k, t in texts.items() if "/api/kill-switch" in t] == ["app.js"]
    assert [k for k, t in texts.items() if re.search(r"\bApi\.post\(", t)] == ["app.js"]
    assert not [k for k, t in texts.items() if re.search(r"/api/approvals/\w", t)]
    assert [k for k, t in texts.items() if re.search(r"\bfetch\b", t)] == ["services/api-client.js"]   # the only code that touches the network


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
