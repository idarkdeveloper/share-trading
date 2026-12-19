"""Fix round B1 (F4): every answer the real server gives under /next carries one Content-Security-Policy (the new dashboard's page and files, its not-found and refusal
answers, whatever the method), and nothing else the server answers carries one: the old dashboard, /demo, /replay, /screener, the API, the shared static files and the
service worker are as they were. The browser side (no violation in any stage's check, and the three attacks of the final review blocked at run time) is `tools/next_check.js`
and `tools/next_csp_check.js` (they need Playwright, so no test here does). Real handler over a real `App`; fakes only, no network."""
from __future__ import annotations

import base64
import hashlib
import http.client
import re
import threading
from pathlib import Path

import pytest

from trading_agent import ui as ui_mod
from trading_agent.ui import App, make_server

EXPECTED = ("default-src 'none'; script-src 'self'; style-src 'self' 'sha256-3pRED1tOXas1FXFoPb9TGCjmYe9XQsmO9OV23khV2nY='; style-src-attr 'unsafe-inline'; "
            "img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'")


@pytest.fixture
def server(settings, monkeypatch):
    app = App(settings, dotenv=None)
    srv = make_server(app, "127.0.0.1", 0)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield srv.server_address[1]
    srv.shutdown()
    srv.server_close()


def _ask(port, method, path, body=None):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
    c.request(method, path, body=body, headers={"Content-Type": "application/json"} if body is not None else {})
    r = c.getresponse()
    r.read()
    csp = r.getheaders()
    c.close()
    return r.status, [v for k, v in csp if k.lower() == "content-security-policy"]


def test_the_policy_is_exactly_this_text():
    assert ui_mod.NEXT_CSP == EXPECTED
    assert "unsafe-eval" not in EXPECTED and "*" not in EXPECTED
    assert re.findall(r"[\w-]+-src(?:-\w+)? [^;]*'unsafe-inline'", EXPECTED) == ["style-src-attr 'unsafe-inline'"], "no unsafe-inline anywhere but for style attributes"
    assert not re.search(r"script-src[^;]*(unsafe|data:|blob:|https?:|\*)", EXPECTED)


def test_the_one_style_hash_is_that_of_the_chart_library_attribution_style():
    """The chart library builds one <style> element (for its attribution logo); the policy allows exactly that text by hash. A new vendored library with another text fails here."""
    text = (Path(ui_mod.__file__).parent / "ui" / "vendor" / "lightweight-charts.standalone.production.js").read_text(encoding="utf-8")
    styles = re.findall(r'\.innerText="(a#tv-attr-logo\{[^"]*)"', text)
    assert len(styles) == 1, styles
    digest = base64.b64encode(hashlib.sha256(styles[0].encode("utf-8")).digest()).decode()
    assert f"'sha256-{digest}'" in EXPECTED and EXPECTED.count("sha256-") == 1


def test_every_answer_under_next_carries_exactly_one_policy(server):
    ui_mod._next_allowed = None
    files = sorted(ui_mod._next_allow_list(ui_mod.NEXT_DIR))
    assert len(files) > 60 and "/next/static/index.html" in files
    paths = ["/next", "/next/", "/next?x=1", "/next/#health", "/next/static/nope.js", "/next/static/../app.js", "/next/api/state", "/next/static/", "/next/%2e%2e/x"] + files
    for path in paths:
        status, csp = _ask(server, "GET", path)
        assert csp == [EXPECTED], (path, status, csp)
    for path in ("/next", "/next/static/app.js"):   # a refusal and a method the server does not have answer under the same policy
        assert _ask(server, "POST", path, "{}")[1] == [EXPECTED], path
        assert _ask(server, "HEAD", path)[1] == [EXPECTED], path
        assert _ask(server, "DELETE", path)[1] == [EXPECTED], path
    assert _ask(server, "GET", "/next/static/index.html")[0] == 200


def test_no_other_answer_carries_a_policy(server):
    for path in ("/", "/index.html", "/demo", "/demo/", "/replay", "/replay/", "/screener", "/demo/screener", "/sw.js", "/manifest.webmanifest", "/static/common.js", "/static/colors.css",
                 "/api/state", "/api/health", "/api/freshness", "/demo/api/state", "/replay/api/trials", "/nextfoo", "/nex", "/next.js", "/api/next", "/icons/icon-192.png", "/missing"):
        status, csp = _ask(server, "GET", path)
        assert csp == [], (path, status, csp)
    for path in ("/api/kill-switch", "/nextfoo", "/demo/api/order"):
        assert _ask(server, "POST", path, "{}")[1] == [], path


def test_the_other_headers_are_still_sent_under_next(server):
    c = http.client.HTTPConnection("127.0.0.1", server, timeout=30)
    c.request("GET", "/next")
    r = c.getresponse()
    r.read()
    h = {k.lower(): v for k, v in r.getheaders()}
    c.close()
    assert h["x-content-type-options"] == "nosniff" and h["x-frame-options"] == "DENY" and h["referrer-policy"] == "same-origin" and h["cache-control"] == "no-cache"
