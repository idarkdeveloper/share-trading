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


# -- fix round 1: one address cannot hold the whole cap --------------------------------------------------------------------------
def _can_bind_second_loopback():
    try:
        s = socket.socket()
        s.bind(("127.0.0.2", 0))
        s.close()
        return True
    except OSError:
        return False


def _stop_from_second_address(port, secret):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=2, source_address=("127.0.0.2", 0))
    try:
        c.request("POST", "/v1/stop", body=STOP, headers={"Authorization": f"Bearer {secret}", "Content-Type": "application/json"})
        r = c.getresponse()
        r.read()
        return r.status
    except OSError:
        return None
    finally:
        c.close()


def test_the_default_per_address_cap_is_eight_below_the_total():
    from trading_agent import app_http
    assert app_http.MAX_PER_ADDRESS == 8 < app_http.MAX_CONNECTIONS == 48


@pytest.mark.skipif(not _can_bind_second_loopback(), reason="this machine cannot bind 127.0.0.2")
def test_forty_eight_reconnecting_slow_clients_from_one_address_leave_the_stops_from_another_address_through(servers, tmp_path):
    secrets_ = [add_device(tmp_path, f"phone{i}") for i in range(100)]      # (one Stop a minute per device is the limit: use many)
    s = servers(app_actions, deadline_s=0.4)
    quit_ = threading.Event()

    def dripper():
        while not quit_.is_set():
            try:
                c = socket.create_connection(("127.0.0.1", s.port), timeout=1)
            except OSError:
                continue
            try:
                for _ in range(40):
                    if quit_.is_set():
                        break
                    c.sendall(b"P")
                    time.sleep(0.02)
            except OSError:
                pass
            finally:
                c.close()
    threads = [threading.Thread(target=dripper, daemon=True) for _ in range(48)]
    for t in threads:
        t.start()
    try:
        time.sleep(0.3)
        started = time.monotonic()
        answers = [_stop_from_second_address(s.port, sec) for sec in secrets_]
        took = time.monotonic() - started
    finally:
        quit_.set()
        for t in threads:
            t.join(5)
    assert sum(1 for a in answers if a == 202) >= 95, answers.count(202)
    assert took < 100 * 2


def test_the_ninth_connection_from_one_address_is_closed_at_once_and_a_slot_is_given_back(servers, tmp_path):
    s = servers(app_api, deadline_s=1.0, max_per_address=3)
    idle = _idle(s.port, 3)
    try:
        extra = socket.create_connection(("127.0.0.1", s.port), timeout=3)
        try:
            assert _closed_at_once(extra)
        finally:
            extra.close()
        idle[0].close()
        time.sleep(0.3)
        again = socket.create_connection(("127.0.0.1", s.port), timeout=3)
        try:
            again.settimeout(0.3)
            with pytest.raises(TimeoutError):   # accepted and waiting, not closed
                again.recv(1)
        finally:
            again.close()
    finally:
        for c in idle:
            c.close()
    assert s.server._per_address.get("127.0.0.1", 0) <= 3


def test_a_client_that_vanishes_before_the_answer_is_not_an_unhandled_error(servers, tmp_path, caplog):
    secret = add_device(tmp_path, "pixel")
    s = servers(app_actions)
    caplog.set_level(logging.DEBUG)
    for _ in range(10):
        c = socket.create_connection(("127.0.0.1", s.port), timeout=3)
        c.sendall(b"POST /v1/stop HTTP/1.1\r\nAuthorization: Bearer " + secret.encode() +
                  b"\r\nContent-Type: application/json\r\nContent-Length: 18\r\n\r\n" + STOP)
        c.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, b"\x01\x00\x00\x00\x00\x00\x00\x00")   # reset at once
        c.close()
    time.sleep(0.3)
    assert "unhandled" not in caplog.text and "unexpected" not in caplog.text


@pytest.mark.skipif(not _can_bind_second_loopback(), reason="this machine cannot bind 127.0.0.2")
def test_forty_eight_idle_connections_from_one_address_cannot_shut_out_another_address(servers, tmp_path):
    secret = add_device(tmp_path, "pixel")
    s = servers(app_actions, deadline_s=5.0)
    idle = []
    try:
        for _ in range(48):
            try:
                idle.append(socket.create_connection(("127.0.0.1", s.port), timeout=3))
            except OSError:
                pass
        time.sleep(0.3)
        assert _stop_from_second_address(s.port, secret) == 202     # the 48 slots were never all theirs
    finally:
        for c in idle:
            c.close()


def test_the_actions_servers_send_path_swallows_a_vanished_client_without_an_unhandled_error(servers, tmp_path, caplog):
    add_device(tmp_path, "pixel")
    s = servers(app_actions)
    caplog.set_level(logging.DEBUG)
    handlers = []
    real_send = s.server.RequestHandlerClass._send

    def send_to_a_dead_socket(self, status, body):
        handlers.append(status)
        class Gone:             # the client is gone: every write fails
            def write(self, data):
                raise BrokenPipeError("client went away")

            def flush(self):    # (the real socket writer is unbuffered: its flush does nothing)
                pass

            closed = False

            def close(self):
                pass
        self.wfile = Gone()
        return real_send(self, status, body)
    s.server.RequestHandlerClass._send = send_to_a_dead_socket
    try:
        c = socket.create_connection(("127.0.0.1", s.port), timeout=3)   # a bad request line: the answer comes from send_error,
        c.sendall(b"NOT-HTTP\r\n\r\n")                                  # outside do_POST's own OSError guard
        c.settimeout(3)
        try:
            while c.recv(4096):
                pass
        except OSError:
            pass
        c.close()
        time.sleep(0.3)
    finally:
        s.server.RequestHandlerClass._send = real_send
    assert handlers and "unhandled" not in caplog.text and "unexpected" not in caplog.text


# -- final fix wave: a refused connection gives back the per-address count it took -------------------------------------------
class _Sock:
    """What the server hands ``shutdown_request``: only closing is asked of it."""

    def __init__(self):
        self.closed = 0

    def shutdown(self, how):
        pass

    def close(self):
        self.closed += 1


def test_a_connection_refused_for_the_global_cap_gives_back_its_address_count(tmp_path):
    import socketserver

    from trading_agent.app_http import LimitedServer

    served = threading.Event()

    class Handler(socketserver.BaseRequestHandler):
        def handle(self):
            served.set()

    srv = LimitedServer(("127.0.0.1", 0), Handler, max_connections=2, max_per_address=8)
    try:
        assert srv._slots.acquire(blocking=False) and srv._slots.acquire(blocking=False)   # the global cap is full
        refused = [_Sock() for _ in range(1000)]
        for sock in refused:
            srv.process_request(sock, ("10.9.8.7", 5000))
        assert all(s.closed == 1 for s in refused)          # every one was closed at once
        assert srv._per_address == {}                       # ... and none of them still counts against that address
        srv._slots.release()                                # the cap frees up
        a, b = socket.socketpair()
        try:
            srv.process_request(a, ("10.9.8.7", 5001))      # the same address can connect once
            assert served.wait(5)
        finally:
            a.close()
            b.close()
        deadline = time.monotonic() + 5
        while srv._per_address and time.monotonic() < deadline:
            time.sleep(0.01)
        assert srv._per_address == {}                       # and its count and its slot come back when it ends
        assert srv._slots.acquire(blocking=False)           # (one slot was free: the served connection gave it back)
    finally:
        srv.server_close()


def test_a_connection_refused_for_the_address_cap_does_not_take_a_global_slot(tmp_path):
    from trading_agent.app_http import LimitedServer

    srv = LimitedServer(("127.0.0.1", 0), lambda *a, **k: None, max_connections=2, max_per_address=1)
    try:
        assert srv._take_address("10.1.1.1")      # one connection from this address is already in
        s = _Sock()
        srv.process_request(s, ("10.1.1.1", 1))
        assert s.closed == 1 and srv._per_address == {"10.1.1.1": 1}
        assert srv._slots.acquire(blocking=False) and srv._slots.acquire(blocking=False)   # both global slots are still free
    finally:
        srv.server_close()
