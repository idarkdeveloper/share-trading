"""Task 7, commit 1: the two phone-facing servers cannot be starved or used to lock the owner out of Stop.
Real sockets on loopback, short injected limits; nothing leaves the machine."""
import http.client
import json
import logging
import socket
import threading
import time
from datetime import datetime, timezone

import pytest

from trading_agent import app_actions, app_api, app_feed
from trading_agent.app_auth import add_device

STOP = json.dumps({"cancel_gtt": False}).encode()
REJECT = json.dumps({"offer": "a1b2c3d4e5f6"}).encode()


class Srv:
    def __init__(self, module, state, **kw):
        self.module = module
        self.server = module.make_server(state, "127.0.0.1", 0, **kw)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=lambda: self.server.serve_forever(poll_interval=0.01), daemon=True)
        self.thread.start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(5)

    def call(self, method, path, secret, body=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            h = {"Authorization": f"Bearer {secret}"} if secret is not None else {}
            if body is not None:
                h["Content-Type"] = "application/json"
            c.request(method, path, body=body, headers=h)
            r = c.getresponse()
            r.read()
            return r.status
        finally:
            c.close()

    def stop(self, secret):
        return self.call("POST", "/v1/stop", secret, STOP)


@pytest.fixture
def servers(tmp_path):
    made = []

    def make(module, **kw):
        s = Srv(module, tmp_path, **kw)
        made.append(s)
        return s
    yield make
    for s in made:
        s.close()


def _mode(tmp_path):
    d = app_feed.app_dir(tmp_path)
    d.mkdir(parents=True, exist_ok=True)
    (d / app_feed.MODE_FILE).write_text(json.dumps({"as_of": datetime.now(timezone.utc).isoformat()}), encoding="utf-8")


def test_actions_five_wrong_secrets_cannot_lock_the_owner_out_of_stop(servers, tmp_path):
    secret = add_device(tmp_path, "pixel")
    s = servers(app_actions)
    for _ in range(5):
        assert s.stop("wrong") == 401
    assert s.stop(secret) == 202
    assert s.call("POST", "/v1/reject", secret, REJECT) == 202
    assert s.stop("wrong") == 429   # the failing caller is the one locked out


def test_api_five_wrong_secrets_cannot_lock_the_owner_out_of_reading(servers, tmp_path):
    secret = add_device(tmp_path, "pixel")
    _mode(tmp_path)
    s = servers(app_api)
    for _ in range(5):
        assert s.call("GET", "/v1/mode", "wrong") == 401
    assert s.call("GET", "/v1/mode", secret) == 200
    assert s.call("GET", "/v1/mode", "wrong") == 429


def test_sixty_rejects_do_not_block_stop_and_the_eleventh_stop_in_a_minute_is_refused(servers, tmp_path):
    secret = add_device(tmp_path, "pixel")
    s = servers(app_actions)
    for _ in range(60):
        assert s.call("POST", "/v1/reject", secret, REJECT) == 202
    assert s.call("POST", "/v1/reject", secret, REJECT) == 429
    for _ in range(10):
        assert s.stop(secret) == 202
    assert s.stop(secret) == 429


def _drip(port, total_s, gap=0.05):
    """A client that sends one byte every ``gap`` seconds; returns how long until the server closed it (or total_s)."""
    c = socket.create_connection(("127.0.0.1", port), timeout=2)
    started = time.monotonic()
    try:
        for ch in b"POST /v1/stop HTTP/1.1\r\nX-Pad: " + b"a" * 400:
            if time.monotonic() - started > total_s:
                return total_s
            try:
                c.sendall(bytes([ch]))
            except OSError:
                return time.monotonic() - started
            time.sleep(gap)
        return total_s
    finally:
        c.close()


@pytest.mark.parametrize("module", [app_actions, app_api])
def test_a_slow_drip_is_cut_at_the_absolute_deadline(servers, tmp_path, module):
    add_device(tmp_path, "pixel")
    s = servers(module, deadline_s=0.6)   # the per-recv timeout (15 s) never fires: the bytes keep coming
    took = _drip(s.port, 5.0)
    assert 0.3 <= took < 2.0


def _idle(port, n):
    socks = [socket.create_connection(("127.0.0.1", port), timeout=3) for _ in range(n)]
    time.sleep(0.2)   # let the server accept them all
    return socks


def _closed_at_once(sock):
    sock.settimeout(1.0)
    try:
        return sock.recv(1) == b""
    except (ConnectionError, TimeoutError):
        return False


@pytest.mark.parametrize("module", [app_actions, app_api])
def test_the_connection_cap_closes_the_extra_one_at_once_and_stop_works_after_the_idle_ones_are_cut(servers, tmp_path, module):
    secret = add_device(tmp_path, "pixel")
    _mode(tmp_path)
    s = servers(module, max_connections=3, deadline_s=1.0)
    idle = _idle(s.port, 3)
    try:
        extra = socket.create_connection(("127.0.0.1", s.port), timeout=3)
        try:
            started = time.monotonic()
            assert _closed_at_once(extra)
            assert time.monotonic() - started < 0.5
        finally:
            extra.close()
        time.sleep(1.3)   # the idle sockets pass the deadline and are cut
        assert all(_closed_at_once(c) for c in idle)
    finally:
        for c in idle:
            c.close()
    if module is app_actions:
        assert s.stop(secret) == 202
    else:
        assert s.call("GET", "/v1/mode", secret) == 200


def test_the_default_limits_are_below_the_units_task_limit():
    from trading_agent import app_http
    assert app_http.MAX_CONNECTIONS == 48 and app_http.DEADLINE_S == 10.0
    assert app_http.MAX_CONNECTIONS < 64   # TasksMax=64 in the unit files


def test_every_slot_is_given_back_when_a_connection_ends(servers, tmp_path):
    secret = add_device(tmp_path, "pixel")
    s = servers(app_actions, max_connections=2)
    for _ in range(10):   # more requests than slots, one after another
        assert s.stop(secret) in (202, 429)
    assert s.call("POST", "/v1/reject", secret, REJECT) == 202


def test_api_log_line_holds_only_fixed_words_never_client_bytes(servers, tmp_path, caplog):
    secret = add_device(tmp_path, "pixel")
    s = servers(app_api)
    caplog.set_level(logging.INFO, logger="trading_agent.app_api")
    c = socket.create_connection(("127.0.0.1", s.port), timeout=3)
    c.sendall(b"GET /v1/mo\x1b[31mde\rX HTTP/1.1\r\nAuthorization: Bearer " + secret.encode() + b"\r\n\r\n")
    c.settimeout(3)
    while c.recv(4096):
        pass
    c.close()
    c = socket.create_connection(("127.0.0.1", s.port), timeout=3)
    c.sendall(b"BREW\x1b[1m /v1/mode HTTP/1.1\r\n\r\n")
    c.settimeout(3)
    while c.recv(4096):
        pass
    c.close()
    assert s.call("GET", "/v1/mode", secret) in (200, 503)
    time.sleep(0.2)
    text = "\n".join(r.getMessage() for r in caplog.records)
    assert "\x1b" not in text and "\r" not in text and "BREW" not in text and "31m" not in text
    assert " other " in text   # the unknown route is named by a fixed word
    assert "GET /v1/mode " in text   # a real route and method are still named
