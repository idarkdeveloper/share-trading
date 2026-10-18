import http.client
import threading

import pytest

from trading_agent import app_api
from trading_agent.app_api import client_address
from trading_agent.app_auth import add_device

CSP = ("default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; "
       "base-uri 'none'; frame-ancestors 'none'; form-action 'none'")


class Site:
    def __init__(self, state, web):
        self.server = app_api.make_server(state, "127.0.0.1", 0, web_dir=web)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def fetch(self, path, method="GET"):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.putrequest(method, path, skip_accept_encoding=True)
        c.endheaders()
        r = c.getresponse()
        out = r.status, r.read(), r
        c.close()
        return out


@pytest.fixture
def site(tmp_path):
    web = tmp_path / "web"
    web.mkdir()
    (web / "index.html").write_text("<title>t</title>", encoding="utf-8")
    (web / "app.js").write_text("console.log(1)", encoding="utf-8")
    (web / "secret.txt").write_text("not served", encoding="utf-8")
    state = tmp_path / "state"
    s = Site(state, web)
    s.secret = add_device(state, "phone")
    yield s
    s.server.shutdown()
    s.server.server_close()


def test_pages_need_no_secret_and_carry_the_security_headers(site):
    status, body, r = site.fetch("/app.js")
    assert (status, body) == (200, b"console.log(1)")
    assert r.getheader("Content-Type") == "text/javascript; charset=utf-8"
    assert r.getheader("Content-Security-Policy") == CSP
    assert r.getheader("X-Content-Type-Options") == "nosniff"
    assert r.getheader("Referrer-Policy") == "no-referrer"
    assert r.getheader("Cache-Control") == "no-cache"
    status, body, r = site.fetch("/")
    assert status == 200 and r.getheader("Content-Type") == "text/html; charset=utf-8" and b"<title>" in body


def test_a_missing_file_in_the_table_is_404_not_a_crash(site):
    status, body, _ = site.fetch("/style.css")
    assert status == 404 and b"error" in body
    assert site.fetch("/app.js")[0] == 200   # still serving


@pytest.mark.parametrize("path", ["/index.html", "/webapp/app.js", "/../x", "/%2e%2e/x", "//x", "/app.js/",
                                  "/app.js%00", "/secret.txt", "/package.json", "/%61pp.js", "/" + "a" * 5000])
def test_only_the_table_is_served(site, path):
    status, body, _ = site.fetch(path)
    assert status == 401 and b"console.log" not in body and b"not served" not in body


def test_query_string_on_a_page_is_ignored(site):
    assert site.fetch("/app.js?v=3")[:2] == (200, b"console.log(1)")
    assert site.fetch("/app.js#frag")[:2] == (200, b"console.log(1)")


def test_data_routes_still_need_the_secret(site):
    status, _, r = site.fetch("/v1/portfolio")
    assert status == 401 and r.getheader("Cache-Control") == "no-store"


def test_non_get_on_a_page_is_405(site):
    for method in ("POST", "PUT", "DELETE"):
        assert site.fetch("/app.js", method)[0] == 405


def test_page_responses_are_not_logged_with_a_secret(site, caplog):
    with caplog.at_level("DEBUG"):
        site.fetch("/app.js?token=abc")
    assert "GET /app.js 200" in caplog.text and "abc" not in caplog.text and site.secret not in caplog.text


def test_forwarded_address_is_used_only_from_a_loopback_peer():
    assert client_address("127.0.0.1", "100.64.0.9") == "100.64.0.9"
    assert client_address("::1", "100.64.0.9") == "100.64.0.9"
    assert client_address("100.64.0.5", "100.64.0.9") == "100.64.0.5"
    assert client_address("127.0.0.1", None) == "127.0.0.1"


def test_the_last_forwarded_entry_wins():
    assert client_address("127.0.0.1", "1.2.3.4, 100.64.0.9") == "100.64.0.9"


@pytest.mark.parametrize("forwarded", ["unknown", "", "a.b.c", "999.1.1.1", "1" * 5000, "100.64.0.9,"])
def test_garbage_forwarded_values_fall_back_to_the_peer(forwarded):
    assert client_address("127.0.0.1", forwarded) == "127.0.0.1"
