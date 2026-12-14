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

ROOT = Path(__file__).resolve().parents[1]
NEXT = ROOT / "trading_agent" / "ui" / "next"


@pytest.fixture
def two_pages(settings, sample_rows):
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
                "/next/static/" + "a" * 5000, "", "/", "/static/app.js"):
        assert ui.next_file(bad) is None, bad


def test_next_file_allow_list_holds_only_real_css_js_html_files():
    allowed = {p for p in ("/next/static/app.js", "/next/static/index.html", "/next/static/styles/layout.css",
                           "/next/static/styles/tokens.css") if ui.next_file(p)}
    assert len(allowed) == 4
    for f in NEXT.rglob("*"):
        if f.is_file():
            rel = "/next/static/" + f.relative_to(NEXT).as_posix()
            assert (ui.next_file(rel) is not None) == (f.suffix in (".css", ".js", ".html")), rel


def test_the_shell_page_names_all_eight_destinations(two_pages):
    status, r, body = _get(two_pages, "/next")
    assert status == 200 and 'data-shell="idev25"' in body
    assert r.getheader("Content-Type") == "text/html; charset=utf-8"
    for script in ("app.js", "styles/tokens.css", "styles/layout.css"):
        assert f"/next/static/{script}" in body
    for tag in ("<nav", "<header", "<main", "<h1", "<button"):
        assert tag in body
    assert "http://" not in body and "https://" not in body
    for d in ("overview", "portfolio", "deals", "research", "strategy", "replay", "screener", "health"):
        assert d in (NEXT / "app.js").read_text(encoding="utf-8")
    assert _get(two_pages, "/next/")[0] == 200


def test_next_files_get_the_security_headers_the_host_check_and_a_404_for_the_rest(two_pages):
    for path, ctype in (("/next", "text/html"), ("/next/static/app.js", "text/javascript"),
                        ("/next/static/styles/tokens.css", "text/css")):
        status, r, _ = _get(two_pages, path)
        assert status == 200 and r.getheader("Content-Type").startswith(ctype)
        assert r.getheader("X-Content-Type-Options") == "nosniff" and r.getheader("X-Frame-Options") == "DENY"
        assert r.getheader("Referrer-Policy") == "same-origin" and r.getheader("Cache-Control") == "no-cache"
        assert _get(two_pages, path, host="evil.example")[0] == 421
    for bad in ("/next/static/../ui.py", "/next/static/..%2f..%2fconfig.py", "/next/static/%2e%2e/%2e%2e/pyproject.toml",
                "/next/static/.env", "/next/static/nope.css", "/next/static/styles/", "/nextish", "/next/static/app.js%00.py",
                "/next/static/" + "a" * 20000, "/next/static/styles%5ctokens.css"):
        status, r, body = _get(two_pages, bad)
        assert status in (404, 400, 414), (bad, status)
        assert "def " not in body and "[project]" not in body
        if status == 404:
            assert r.getheader("X-Content-Type-Options") == "nosniff"
    assert _get(two_pages, "/next/static/app.js?x=1")[0] == 200   # a query string is not part of the path


def test_the_old_pages_are_untouched(two_pages):
    for p in ("/", "/demo", "/replay", "/screener"):
        status, _, body = _get(two_pages, p)
        assert status == 200 and 'data-shell="idev25"' not in body, p
    assert _get(two_pages, "/static/nocturne.css")[0] == 200


def test_router_and_nav_in_node_harness():
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(Path(__file__).parent / "next_shell_harness.js")], capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 3
