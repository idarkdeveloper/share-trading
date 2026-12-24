import ast
import http.client
import json
import re
import socket
import subprocess
import sys
import threading
from datetime import datetime, timezone
from pathlib import Path

import pytest

from trading_agent import app_actions, app_feed
from trading_agent import app_requests as rq
from trading_agent.app_auth import Authenticator, add_device

ROOT = Path(__file__).resolve().parent.parent
T0 = datetime(2026, 12, 14, 9, 30, 0, tzinfo=timezone.utc)
NOW_FN = lambda: datetime.now(timezone.utc)   # noqa: E731
ENGINE = "{'config','runner','groww','broker','ui','live_offers','live_approval','killswitch','cli'}"


class Act:
    def __init__(self, state, auth=None, clock=None):
        self.state = state
        self.clock_value = T0
        self.server = app_actions.make_server(state, "127.0.0.1", 0, auth, clock or (lambda: self.clock_value))
        self.port = self.server.server_address[1]
        threading.Thread(target=lambda: self.server.serve_forever(poll_interval=0.01), daemon=True).start()

    def request(self, method, path, secret=None, body=None, headers=None, content_type="application/json"):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            c.putrequest(method, path, skip_accept_encoding=True)
            h = dict(headers or {})
            if secret is not None:
                h["Authorization"] = f"Bearer {secret}"
            if body is not None:
                if content_type is not None:
                    h["Content-Type"] = content_type
                h["Content-Length"] = str(len(body))
            for k, v in h.items():
                c.putheader(k, v)
            c.endheaders(body)
            r = c.getresponse()
            raw = r.read()
            return r.status, (json.loads(raw) if raw else None), r.headers
        finally:
            c.close()

    def post(self, path, body, secret, **kw):
        return self.request("POST", path, secret, json.dumps(body).encode("utf-8"), **kw)

    def post_raw(self, path, raw, secret, **kw):
        return self.request("POST", path, secret, raw, **kw)

    def pending(self):
        return rq.read_pending(self.state, T0)

    def files(self):
        d = self.state / "app" / "requests"
        return sorted(p.name for p in d.rglob("*") if p.is_file()) if d.exists() else []


def _close(a):
    a.server.shutdown()
    a.server.server_close()


@pytest.fixture
def act(tmp_path):
    a = Act(tmp_path)
    a.secret = add_device(tmp_path, "pixel")
    yield a
    _close(a)


def test_each_kind_writes_one_request_with_the_device_name(act, tmp_path):
    status, body, _ = act.post("/v1/reject", {"offer": "a1b2c3d4e5f6"}, act.secret)
    assert status == 202 and len(body["request"]) == 32 and list(body) == ["request"]
    got = rq.read_pending(tmp_path, datetime.now(timezone.utc))
    assert [(g["kind"], g["device"], g["args"]) for g in got] == [("reject", "pixel", {"offer": "a1b2c3d4e5f6"})]
    assert got[0]["id"] == body["request"]


@pytest.mark.parametrize("kind,body,args", [
    ("stop", {"cancel_gtt": True}, {"cancel_gtt": True}),
    ("stop", {"cancel_gtt": False}, {"cancel_gtt": False}),
    ("review", {"offer": "a1b2c3d4e5f6"}, {"offer": "a1b2c3d4e5f6"}),
    ("approve", {"offer": "a1b2c3d4e5f6", "code": "c0de", "at": "2026-12-14T09:30:00Z", "sig": "c2ln"},
     {"offer": "a1b2c3d4e5f6", "code": "c0de", "at": "2026-12-14T09:30:00Z", "sig": "c2ln"}),
    ("pair", {"pubkey": "MFkw"}, {"pubkey": "MFkw"}),
    ("lookup", {"symbol": "tcs"}, {"symbol": "TCS"}),
    ("lookup", {"symbol": "M&M.NS"}, {"symbol": "M&M.NS"}),
    ("lookup", {"screen": "NIFTY50"}, {"screen": "NIFTY50"}),   # one fixed screener universe instead of one share
    ("lookup", {"screen": "HOLDINGS"}, {"screen": "HOLDINGS"}),
    ("lookup", {"screen": "SP500_US"}, {"screen": "SP500_US"}),
])
def test_every_kind_accepts_its_own_fields(act, kind, body, args):
    status, resp, _ = act.post(f"/v1/{kind}", body, act.secret)
    assert status == 202
    [got] = act.pending()
    assert (got["kind"], got["args"], got["id"]) == (kind, args, resp["request"])


def test_the_request_time_is_the_servers_not_the_phones(act, tmp_path):
    act.post("/v1/approve", {"offer": "a1b2c3d4e5f6", "code": "c", "at": "1999-01-01T00:00:00Z", "sig": "s"}, act.secret)
    got = rq.read_pending(tmp_path, datetime.now(timezone.utc))[0]
    assert got["at"].startswith(str(datetime.now(timezone.utc).year)) and got["args"]["at"] == "1999-01-01T00:00:00Z"
    assert got["at"] == T0.isoformat()   # exactly the injected server clock


@pytest.mark.parametrize("path,body", [("/v1/stop", {"cancel_gtt": "yes"}), ("/v1/review", {}), ("/v1/review", {"offer": 5}),
    ("/v1/approve", {"offer": "a1b2c3d4e5f6"}), ("/v1/reject", {"offer": "a1b2c3d4e5f6", "extra": 1}), ("/v1/pair", {"pubkey": ""}),
    ("/v1/lookup", {"symbol": "a b"}), ("/v1/lookup", {"symbol": "../x"}),
    ("/v1/lookup", {"screen": "TCS"}), ("/v1/lookup", {"screen": "nifty50"}), ("/v1/lookup", {"screen": "../mode"}),
    ("/v1/lookup", {"screen": ["NIFTY50"]}), ("/v1/lookup", {"screen": "NIFTY50", "symbol": "TCS"}),
    ("/v1/review", {"screen": "NIFTY50"})])
def test_bad_bodies_are_400_and_write_nothing(act, tmp_path, path, body):
    assert act.post(path, body, act.secret)[0] == 400
    assert rq.read_pending(tmp_path, datetime.now(timezone.utc)) == []


GOOD_APPROVE = {"offer": "a1b2c3d4e5f6", "code": "c", "at": "2026-12-14T09:30:00Z", "sig": "s"}


@pytest.mark.parametrize("path,body", [
    ("/v1/stop", {"cancel_gtt": 1}), ("/v1/stop", {"cancel_gtt": 0}), ("/v1/stop", {"cancel_gtt": None}),
    ("/v1/stop", {"cancel_gtt": [True]}), ("/v1/stop", {}), ("/v1/stop", {"cancel_gtt": True, "x": 1}),
    ("/v1/review", {"offer": "A1B2C3D4E5F6"}), ("/v1/review", {"offer": "a1b2"}), ("/v1/review", {"offer": "a" * 13}),
    ("/v1/review", {"offer": "a1b2c3d4e5f6\n"}), ("/v1/review", {"offer": ["a1b2c3d4e5f6"]}), ("/v1/review", {"offer": None}),
    ("/v1/review", {"offer": "a" * 11}), ("/v1/review", {"offer": "a1b2c3d4e5f\u0662"}), ("/v1/review", {"offer": "a1b2c3d4e5g6"}), ("/v1/review", {"offer": "K7Q2"}),
    ("/v1/reject", {"offer": {"a": 1}}),
    ("/v1/approve", {**GOOD_APPROVE, "code": ""}), ("/v1/approve", {**GOOD_APPROVE, "sig": ""}),
    ("/v1/approve", {**GOOD_APPROVE, "at": ""}), ("/v1/approve", {**GOOD_APPROVE, "code": "c" * 513}),
    ("/v1/approve", {**GOOD_APPROVE, "sig": "s" * 513}), ("/v1/approve", {**GOOD_APPROVE, "at": "a" * 65}),
    ("/v1/approve", {**GOOD_APPROVE, "code": "caf\u00e9"}), ("/v1/approve", {**GOOD_APPROVE, "sig": "a\tb"}),
    ("/v1/approve", {**GOOD_APPROVE, "at": "x\x7f"}), ("/v1/approve", {**GOOD_APPROVE, "code": 12}),
    ("/v1/approve", {**GOOD_APPROVE, "extra": "x"}),
    ("/v1/pair", {"pubkey": "k" * 513}), ("/v1/pair", {"pubkey": "k\nk"}), ("/v1/pair", {"pubkey": "\u00e9"}),
    ("/v1/pair", {"pubkey": 5}), ("/v1/pair", {}),
    ("/v1/lookup", {"symbol": ""}), ("/v1/lookup", {"symbol": "&AB"}), ("/v1/lookup", {"symbol": "A" * 21}),
    ("/v1/lookup", {"symbol": "\u0131bm"}),   # dotless i upper-cases to a plain I: must not pass as ASCII
    ("/v1/lookup", {"symbol": "A\n"}), ("/v1/lookup", {"symbol": 7}),
])
def test_field_validation_edges_are_400(act, path, body):
    status, resp, _ = act.post(path, body, act.secret)
    assert (status, resp) == (400, {"error": "bad request"})
    assert act.files() == []


def test_field_limits_that_pass(act):
    assert act.post("/v1/approve", {"offer": "a" * 12, "code": "c" * 512, "at": "a" * 64, "sig": "s" * 512}, act.secret)[0] == 202
    assert act.post("/v1/lookup", {"symbol": "a" + "b" * 19}, act.secret)[0] == 202
    assert act.post("/v1/pair", {"pubkey": "k" * 512}, act.secret)[0] == 202
    assert act.post("/v1/review", {"offer": "ab12cd34ef56"}, act.secret)[0] == 202


@pytest.mark.parametrize("raw", [
    b"", b"null", b"[]", b'"x"', b"5", b"true", b"{", b'{"offer": "a1b2c3d4e5f6",}', b"\xef\xbb\xbf" + b'{"offer": "a1b2c3d4e5f6"}',
    b'{"offer": "a1b2c3d4e5f6", "offer": "a1b2c3d4e5f7"}', b'{"cancel_gtt": NaN}', b'{"offer": "\xff\xfe"}',
    b'{"offer": Infinity}', b'{"offer": {"a": {"b": 1}}}', b"[" * 3000, b"{" * 2000,
])
def test_a_body_that_is_not_one_json_object_is_400(act, raw):
    assert act.post_raw("/v1/review", raw, act.secret)[0] == 400
    assert act.files() == []


def test_duplicate_keys_never_slip_through_with_the_last_value(act):
    raw = b'{"cancel_gtt": true, "cancel_gtt": false}'
    assert act.post_raw("/v1/stop", raw, act.secret)[0] == 400 and act.files() == []


def test_content_type_must_be_json(act):
    body = json.dumps({"offer": "a1b2c3d4e5f6"}).encode()
    for ct in ("text/plain", "application/x-www-form-urlencoded", "application/jsonx", "", None):
        assert act.post_raw("/v1/review", body, act.secret, content_type=ct)[0] == 400, ct
    assert act.files() == []
    assert act.post_raw("/v1/review", body, act.secret, content_type="application/json; charset=utf-8")[0] == 202
    assert act.post_raw("/v1/review", body, act.secret, content_type="Application/JSON")[0] == 202


def test_content_length_rules(act):
    # missing: 411; garbage: 400; chunked: refused; the body is never read beyond 4096 bytes
    for payload, want in [
        (b"POST /v1/review HTTP/1.1\r\nAuthorization: Bearer %s\r\nContent-Type: application/json\r\n\r\n", 411),
        (b"POST /v1/review HTTP/1.1\r\nAuthorization: Bearer %s\r\nContent-Type: application/json\r\nContent-Length: abc\r\n\r\n", 400),
        (b"POST /v1/review HTTP/1.1\r\nAuthorization: Bearer %s\r\nContent-Type: application/json\r\nContent-Length: -5\r\n\r\n", 400),
        (b"POST /v1/review HTTP/1.1\r\nAuthorization: Bearer %s\r\nContent-Type: application/json\r\nContent-Length: +5\r\n\r\n", 400),
        (b"POST /v1/review HTTP/1.1\r\nAuthorization: Bearer %s\r\nContent-Type: application/json\r\nContent-Length: 5\r\nContent-Length: 5\r\n\r\n", 400),
        (b"POST /v1/review HTTP/1.1\r\nAuthorization: Bearer %s\r\nContent-Type: application/json\r\nContent-Length: 4097\r\n\r\n", 413),
        (b"POST /v1/review HTTP/1.1\r\nAuthorization: Bearer %s\r\nContent-Type: application/json\r\nContent-Length: 99999999999\r\n\r\n", 413),
        (b"POST /v1/review HTTP/1.1\r\nAuthorization: Bearer %s\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n"
         b"1a\r\n" + b'{"offer": "a1b2c3d4e5f6"}' + b"\r\n0\r\n\r\n", 400),
    ]:
        status, body = _raw_exchange(act, payload.replace(b"%s", act.secret.encode()))
        assert status == want and body.get("error"), (payload, status)
    assert act.files() == []


def _raw_exchange(act, payload: bytes):
    with socket.create_connection(("127.0.0.1", act.port), timeout=5) as s:
        s.sendall(payload)
        chunks = []
        try:
            while chunk := s.recv(4096):
                chunks.append(chunk)
        except ConnectionResetError:
            pass
    data = b"".join(chunks)
    if not data.startswith(b"HTTP/"):
        return None, json.loads(data)
    head, _, body = data.partition(b"\r\n\r\n")
    return int(head.split(b" ")[1]), json.loads(body or b"{}")


def test_no_secret_wrong_secret_other_paths_and_methods(act, tmp_path):
    assert act.post("/v1/stop", {"cancel_gtt": False}, None)[0] == 401
    assert act.post("/v1/stop", {"cancel_gtt": False}, "wrong")[0] == 401
    assert act.post("/v1/release", {}, act.secret)[0] == 404
    assert act.post("/v1/portfolio", {}, act.secret)[0] == 404
    assert act.request("GET", "/v1/stop", act.secret)[0] == 405
    assert rq.read_pending(tmp_path, datetime.now(timezone.utc)) == []


def test_401_has_no_detail_and_looks_the_same_for_good_and_bad_bodies(act):
    good = act.post("/v1/review", {"offer": "a1b2c3d4e5f6"}, "wrong")
    bad = act.post_raw("/v1/review", b"not json", "wrong", content_type="text/plain")
    assert good[:2] == bad[:2] == (401, {"error": "unauthorised"})
    assert act.files() == []


@pytest.mark.parametrize("path", ["/v1/stop/", "/v1/stop?x=1", "/v1/STOP", "/v1/%73top", "//v1/stop", "/v1/stop/../pair",
                                  "/v1/stop#f", "v1/stop", "/", "/v1", "/v1/", "/v1/stop ", "/V1/stop", "/v1/stop%00",
                                  "/v1/pair/x", "/v1/lookups", "/v1/s", "/v2/stop", "/v1/release", "/v1/rev?iew"])
def test_only_the_six_exact_paths_exist(act, path):
    c = socket.create_connection(("127.0.0.1", act.port), timeout=5)
    body = b'{"cancel_gtt": false}'
    c.sendall(f"POST {path.replace(' ', '%20')} HTTP/1.1\r\nAuthorization: Bearer {act.secret}\r\n"
              f"Content-Type: application/json\r\nContent-Length: {len(body)}\r\n\r\n".encode() + body)
    data = b""
    try:
        while chunk := c.recv(4096):
            data += chunk
    finally:
        c.close()
    assert data.split(b" ")[1] == b"404", data
    assert act.files() == []


def test_the_six_exact_paths_work_and_nothing_else_writes(act):
    for kind, body in [("stop", {"cancel_gtt": True}), ("review", {"offer": "ab12cd34ef56"}), ("reject", {"offer": "ab12cd34ef56"}),
                       ("pair", {"pubkey": "k"}), ("lookup", {"symbol": "TCS"}), ("approve", GOOD_APPROVE)]:
        assert act.post(f"/v1/{kind}", body, act.secret)[0] == 202, kind
    assert sorted(r["kind"] for r in act.pending()) == ["approve", "lookup", "pair", "reject", "review", "stop"]


@pytest.mark.parametrize("method", ["GET", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS", "FOO", "TRACE", "CONNECT"])
def test_other_methods_are_405_and_the_body_is_not_read(act, method):
    body = b'{"offer": "a1b2c3d4e5f6"}'
    payload = (f"{method} /v1/review HTTP/1.1\r\nAuthorization: Bearer {act.secret}\r\nContent-Type: application/json\r\n"
               f"Content-Length: {len(body)}\r\n\r\n").encode() + body
    status, resp = _raw_exchange(act, payload) if method != "HEAD" else (act.request("HEAD", "/v1/review", act.secret)[0], None)
    assert status == 405
    assert act.files() == []


def test_a_405_does_not_wait_for_a_body_that_never_comes(act):
    # Content-Length says 50 but nothing follows: if the server tried to read it, this would hang until the timeout
    payload = f"PUT /v1/review HTTP/1.1\r\nAuthorization: Bearer {act.secret}\r\nContent-Length: 50\r\n\r\n".encode()
    with socket.create_connection(("127.0.0.1", act.port), timeout=5) as s:
        s.sendall(payload)
        assert s.recv(64).startswith(b"HTTP/1.")


def test_too_large_a_body_is_413_and_unread(act):
    assert act.post_raw("/v1/pair", b"x" * 5000, act.secret)[0] == 413
    assert act.files() == []


def test_a_body_of_exactly_4096_bytes_is_read_but_still_judged_on_content(act):
    pad = json.dumps({"pubkey": "k", "p": "x" * 4000}).encode()
    assert len(pad) < 4096
    assert act.post_raw("/v1/pair", pad, act.secret)[0] == 400   # unknown field, not 413
    raw = b" " * (4096 - len(b'{"pubkey": "k"}')) + b'{"pubkey": "k"}'
    assert len(raw) == 4096 and act.post_raw("/v1/pair", raw, act.secret)[0] == 202


def test_an_unwritable_folder_is_503_with_the_fixed_sentence(act, tmp_path, monkeypatch):
    monkeypatch.setattr(rq, "write_request", lambda *a, **k: (_ for _ in ()).throw(OSError("disk full /secret/path")))
    status, body, _ = act.post("/v1/stop", {"cancel_gtt": False}, act.secret)
    assert status == 503 and body == {"error": "The server cannot take requests right now."}


def test_a_real_unwritable_requests_folder_is_503_and_leaves_nothing(act, tmp_path):
    (tmp_path / "app").mkdir(parents=True, exist_ok=True)
    (tmp_path / "app" / "requests").write_text("a file where the folder should be", encoding="utf-8")
    status, body, headers = act.post("/v1/review", {"offer": "a1b2c3d4e5f6"}, act.secret)
    assert (status, body) == (503, {"error": "The server cannot take requests right now."})
    assert not re.search(r"[0-9a-f]{32}", json.dumps(body)) and "Cache-Control" in headers
    assert (tmp_path / "app" / "requests").read_text(encoding="utf-8") == "a file where the folder should be"


def test_a_full_disk_leaves_no_file_and_no_id_in_the_answer(act, tmp_path, monkeypatch):
    import os
    real_replace = os.replace
    monkeypatch.setattr(os, "replace", lambda *a, **k: (_ for _ in ()).throw(OSError(28, "No space left on device")))
    status, body, _ = act.post("/v1/stop", {"cancel_gtt": False}, act.secret)
    assert (status, body) == (503, {"error": "The server cannot take requests right now."})
    monkeypatch.setattr(os, "replace", real_replace)
    assert act.files() == []


def test_a_write_that_raises_value_error_is_also_503(act, monkeypatch):
    monkeypatch.setattr(rq, "write_request", lambda *a, **k: (_ for _ in ()).throw(ValueError("shape /secret")))
    assert act.post("/v1/stop", {"cancel_gtt": False}, act.secret)[:2] == (503, {"error": "The server cannot take requests right now."})


@pytest.mark.parametrize("name", ["x" * 65, "pixel ", " pixel", "tab\tname", "bell\x07"])
def test_a_device_name_the_request_rules_refuse_is_503_not_500(tmp_path, name):
    add_device(tmp_path, "pixel")
    secret = add_device(tmp_path, "temporary")
    path = app_feed.app_dir(tmp_path) / "app_devices.json"   # a name stored before the 40-character rule existed
    rows = json.loads(path.read_text(encoding="utf-8"))
    rows[-1]["name"] = name
    path.write_text(json.dumps(rows), encoding="utf-8")
    a = Act(tmp_path)
    try:
        status, body, _ = a.post("/v1/stop", {"cancel_gtt": False}, secret)
        assert (status, body) == (503, {"error": "The server cannot take requests right now."})
        assert a.files() == []
    finally:
        _close(a)


def test_the_device_name_comes_from_the_authenticator_never_the_body_or_headers(act, tmp_path):
    other = add_device(tmp_path, "tablet")
    act.request("POST", "/v1/review", act.secret, json.dumps({"offer": "ab12cd34ef56"}).encode(),
                headers={"X-Device": "tablet", "X-Forwarded-For": "tablet"})
    assert act.post("/v1/review", {"offer": "ab12cd34ef56", "device": "tablet"}, act.secret)[0] == 400
    act.post("/v1/review", {"offer": "cd12ef34ab56"}, other)
    assert sorted((r["args"]["offer"], r["device"]) for r in act.pending()) == [("ab12cd34ef56", "pixel"), ("cd12ef34ab56", "tablet")]


def test_responses_are_json_no_store_with_a_minimal_banner(act):
    for status, body, headers in (act.post("/v1/review", {"offer": "ab12cd34ef56"}, act.secret), act.post("/v1/review", {}, act.secret),
                                  act.post("/v1/review", {}, None), act.post("/v1/nope", {}, act.secret),
                                  act.request("GET", "/v1/review", act.secret)):
        assert headers["Content-Type"] == "application/json" and headers["Cache-Control"] == "no-store"
        assert headers["Server"].strip() == "app-actions" and isinstance(body, dict)
        assert headers["Connection"] == "close"


def test_a_429_from_the_authenticator_is_passed_on_and_writes_nothing(tmp_path):
    now = [1000.0]
    auth = Authenticator(tmp_path, clock=lambda: now[0])
    secret = add_device(tmp_path, "pixel")
    a = Act(tmp_path, auth)
    try:
        for _ in range(60):
            assert a.post("/v1/review", {"offer": "ab12cd34ef56"}, secret)[0] == 202
        status, body, _ = a.post("/v1/review", {"offer": "ab12cd34ef56"}, secret)
        assert (status, body) == (429, {"error": "too many requests"})
        assert len(a.files()) == 60
    finally:
        _close(a)


def test_failed_logins_lock_the_client_out(tmp_path):
    a = Act(tmp_path)
    secret = add_device(tmp_path, "pixel")
    try:
        assert [a.post("/v1/review", {"offer": "ab12cd34ef56"}, "wrong")[0] for _ in range(5)] == [401] * 5
        assert a.post("/v1/review", {"offer": "ab12cd34ef56"}, "wrong")[0] == 429
        assert a.post("/v1/review", {"offer": "ab12cd34ef56"}, secret)[0] == 202   # a good secret is never locked out
    finally:
        _close(a)


def test_two_simultaneous_requests_make_two_distinct_files(act):
    results = []
    barrier = threading.Barrier(8)

    def go(i):
        barrier.wait()
        results.append(act.post("/v1/review", {"offer": f"{i:012x}"}, act.secret))

    threads = [threading.Thread(target=go, args=(i,)) for i in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(10)
    assert sorted(r[0] for r in results) == [202] * 8
    ids = {r[1]["request"] for r in results}
    assert len(ids) == 8 and len(act.files()) == 8
    assert sorted(r["args"]["offer"] for r in act.pending()) == [f"{i:012x}" for i in range(8)]


def test_a_stalled_client_cannot_block_others_and_is_dropped(tmp_path, monkeypatch):
    monkeypatch.setattr(app_actions, "REQUEST_TIMEOUT_S", 0.2)
    a = Act(tmp_path)
    secret = add_device(tmp_path, "pixel")
    try:
        stalled = socket.create_connection(("127.0.0.1", a.port), timeout=5)
        stalled.sendall(b"POST /v1/review HTTP/1.1\r\nHost: x\r\n")   # headers never finished
        body_stall = socket.create_connection(("127.0.0.1", a.port), timeout=5)
        body_stall.sendall(f"POST /v1/review HTTP/1.1\r\nAuthorization: Bearer {secret}\r\nContent-Type: application/json\r\n"
                           "Content-Length: 30\r\n\r\n{\"offer\"".encode())   # promised 30 bytes, sent 8
        assert a.post("/v1/review", {"offer": "ab12cd34ef56"}, secret)[0] == 202   # others are served meanwhile
        assert stalled.recv(10) == b""      # dropped after the timeout
        assert body_stall.recv(10) in (b"", )   # dropped too, no answer, nothing written for it
        stalled.close()
        body_stall.close()
        assert [r["args"] for r in a.pending()] == [{"offer": "ab12cd34ef56"}]
    finally:
        _close(a)


def test_logs_never_hold_secrets_codes_signatures_keys_or_ids(act, caplog):
    code, sig, pub, offer, at = "CODE-9f3a1x", "SIGNATURE-b64zz", "PUBKEY-b64qq", "0f9e8d7c6b5a", "2031-02-03T04:05:06Z"
    with caplog.at_level("DEBUG"):
        s1 = act.post("/v1/approve", {"offer": offer, "code": code, "at": at, "sig": sig}, act.secret)
        act.post("/v1/pair", {"pubkey": pub}, act.secret)
        act.post("/v1/approve", {"offer": offer, "code": code, "at": at, "sig": sig, "x": "BADFIELD"}, act.secret)
        act.post("/v1/approve", {"offer": offer, "code": code, "at": at, "sig": sig}, "wrongsecret-ZQ")
        act.post("/v1/lookup?symbol=QUERYSECRET", {"symbol": "TCS"}, act.secret)
        act.post("/v1/review", {"offer": offer}, act.secret, content_type="text/plain")
        act.request("FOO", "/v1/approve/" + offer, act.secret)
    text = caplog.text
    assert "POST approve 202 pixel" in text and "401" in text and "400" in text
    for needle in (act.secret, "wrongsecret-ZQ", code, sig, pub, offer, at, "BADFIELD", "QUERYSECRET", "Bearer", s1[1]["request"]):
        assert needle not in text, needle


def test_the_module_imports_no_engine_code():
    code = ("import sys, trading_agent.app_actions; bad = [m for m in sys.modules if m.startswith('trading_agent.') and "
            f"m.split('.')[1] in {ENGINE}]; print(bad)")
    out = subprocess.run([sys.executable, "-I", "-c", "import sys; sys.path.insert(0, sys.argv[1]); " + code, str(ROOT)],
                         capture_output=True, text=True, cwd=ROOT, timeout=60)
    assert out.stdout.strip() == "[]", out.stdout + out.stderr


def test_the_entry_point_imports_no_engine_code_and_cli_is_not_pulled_in():
    code = ("import sys, runpy; sys.path.insert(0, sys.argv[1]); sys.argv = ['app_actions', '--help']\n"
            "try:\n    runpy.run_module('trading_agent.app_actions', run_name='__main__')\n"
            "except SystemExit as e:\n    assert e.code == 0, e.code\n"
            f"bad = [m for m in sys.modules if m.startswith('trading_agent.') and m.split('.')[1] in {ENGINE}]\n"
            "assert not bad, bad")
    r = subprocess.run([sys.executable, "-I", "-c", code, str(ROOT)], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    assert "--state-dir" in r.stdout and "--port" in r.stdout


def test_app_api_imports_no_engine_code_either():
    code = ("import sys; sys.path.insert(0, sys.argv[1]); import trading_agent.app_api; "
            f"bad = [m for m in sys.modules if m.startswith('trading_agent.') and m.split('.')[1] in {ENGINE}]; "
            "assert not bad, bad")
    r = subprocess.run([sys.executable, "-I", "-c", code, str(ROOT)], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr


def test_the_module_reads_only_its_own_environment_variables():
    text = (ROOT / "trading_agent" / "app_actions.py").read_text(encoding="utf-8")
    assert sorted(set(re.findall(r"environ(?:\.get)?\W+[\"'](\w+)[\"']", text))) == ["APP_ACTIONS_HOST"]
    tree = ast.parse(text)
    assert "getenv" not in {n.attr for n in ast.walk(tree) if isinstance(n, ast.Attribute)}
    assert not [n.value for n in ast.walk(tree) if isinstance(n, ast.Constant) and isinstance(n.value, str)
                and n.value != ast.get_docstring(tree, clean=False) and ".env" in n.value]


def test_the_server_starts_and_answers_503_when_the_app_folder_cannot_be_made(tmp_path):
    blocker = tmp_path / "state"
    blocker.write_text("a file where the state folder should be", encoding="utf-8")
    secret_state = tmp_path / "auth"
    secret = add_device(secret_state, "pixel")
    a = Act(blocker, Authenticator(secret_state))
    try:
        assert a.post("/v1/stop", {"cancel_gtt": False}, secret)[:2] == (503, {"error": "The server cannot take requests right now."})
    finally:
        _close(a)


def test_a_bad_host_or_port_is_one_clean_line(monkeypatch, capsys):
    assert app_actions.main(["--state-dir", "nowhere", "--port", "99999"]) == 1
    err = capsys.readouterr().err
    assert "Traceback" not in err and len(err.strip().splitlines()) == 1


def test_default_port_and_host(monkeypatch):
    monkeypatch.delenv("APP_ACTIONS_HOST", raising=False)
    p = app_actions.argparse.ArgumentParser()
    app_actions.add_arguments(p)
    a = p.parse_args([])
    assert (a.host, a.port, a.state_dir) == ("127.0.0.1", None, "state") and app_actions.DEFAULT_PORT == 8789
    monkeypatch.setenv("APP_ACTIONS_HOST", "127.0.0.2")
    p = app_actions.argparse.ArgumentParser()
    app_actions.add_arguments(p)
    assert p.parse_args([]).host == "127.0.0.2"


def test_the_cli_registers_app_actions_and_allows_it_under_halt(tmp_path, monkeypatch):
    from trading_agent import cli
    assert "app-actions" in cli.HALT_ALLOWED and "app-api" in cli.HALT_ALLOWED
    names = set(cli.build_parser()._subparsers._group_actions[0].choices)   # type: ignore[union-attr]
    assert "app-actions" in names
    args = cli.build_parser().parse_args(["app-actions", "--state-dir", str(tmp_path), "--port", "0"])
    assert args.command == "app-actions" and args.func is cli.cmd_app_actions

    seen = {}
    monkeypatch.setattr(app_actions, "serve", lambda state, host, port: seen.update(state=state, host=host, port=port))
    assert cli.main(["app-actions", "--state-dir", str(tmp_path), "--port", "0"]) == 0
    assert seen == {"state": tmp_path, "host": "127.0.0.1", "port": 0}


def test_a_bad_port_env_is_not_read(monkeypatch, tmp_path):
    monkeypatch.setenv("APP_ACTIONS_PORT", "abc")   # not a setting of this process: ignored
    seen = {}
    monkeypatch.setattr(app_actions, "serve", lambda state, host, port: seen.update(port=port))
    assert app_actions.main(["--state-dir", str(tmp_path)]) == 0 and seen["port"] == 8789


# ------------------------------------------------------------------- hardening round

MARK = "MARKER-7731-secretish"


def _no_trace(capfd, caplog):
    out = capfd.readouterr()
    for text in (out.err, out.out, caplog.text):
        assert MARK not in text and "Traceback" not in text, text


@pytest.mark.parametrize("target,exc", [("write", RuntimeError), ("auth", KeyError), ("new", ZeroDivisionError)])
def test_an_unexpected_exception_is_the_fixed_503_with_no_trace(tmp_path, monkeypatch, capfd, caplog, target, exc):
    secret = add_device(tmp_path, "pixel")
    auth = Authenticator(tmp_path)
    a = Act(tmp_path, auth)
    boom = lambda *x, **k: (_ for _ in ()).throw(exc(MARK))   # noqa: E731
    if target == "write":
        monkeypatch.setattr(rq, "write_request", boom)
    elif target == "auth":
        monkeypatch.setattr(auth, "check", boom)
    else:
        monkeypatch.setattr(rq, "new_request", boom)
    try:
        with caplog.at_level("DEBUG"):
            status, body, _ = a.post("/v1/stop", {"cancel_gtt": False}, secret)
        assert (status, body) == (503, {"error": "The server cannot take requests right now."})
        assert a.files() == []
    finally:
        _close(a)
    _no_trace(capfd, caplog)


def test_the_servers_own_error_hook_names_only_the_exception_type(act, capfd, caplog):
    with caplog.at_level("DEBUG"):
        try:
            raise RuntimeError(MARK)
        except RuntimeError:
            act.server.handle_error(None, ("127.0.0.1", 1))
    _no_trace(capfd, caplog)
    assert "RuntimeError" in caplog.text


def test_a_body_shorter_than_content_length_is_400_and_writes_nothing(act):
    payload = (f"POST /v1/review HTTP/1.1\r\nAuthorization: Bearer {act.secret}\r\nContent-Type: application/json\r\n"
               "Content-Length: 40\r\n\r\n").encode() + b'{"offer": "ab12cd34ef56"}'   # 15 of the promised 40, then half-close
    with socket.create_connection(("127.0.0.1", act.port), timeout=5) as s:
        s.sendall(payload)
        s.shutdown(socket.SHUT_WR)
        data = s.recv(4096)
    assert data.split(b" ")[1] == b"400" and act.files() == []


def test_duplicate_authorization_is_the_same_401_and_duplicate_content_type_is_400(act):
    body = b'{"offer": "ab12cd34ef56"}'
    head = f"POST /v1/review HTTP/1.1\r\nContent-Length: {len(body)}\r\n"
    auth = f"Authorization: Bearer {act.secret}\r\n"
    ctype = "Content-Type: application/json\r\n"
    s401, b401 = _raw_exchange(act, (head + auth + auth + ctype + "\r\n").encode() + body)
    s_none, b_none = _raw_exchange(act, (head + ctype + "\r\n").encode() + body)
    assert (s401, b401) == (s_none, b_none) == (401, {"error": "unauthorised"})
    assert _raw_exchange(act, (head + auth + ctype + ctype + "\r\n").encode() + body)[0] == 400
    assert act.files() == []


@pytest.mark.parametrize("path,body", [
    ("/v1/approve", {**GOOD_APPROVE, "code": " c"}), ("/v1/approve", {**GOOD_APPROVE, "code": "c "}),
    ("/v1/approve", {**GOOD_APPROVE, "sig": " "}), ("/v1/approve", {**GOOD_APPROVE, "at": " 2026 "}),
    ("/v1/pair", {"pubkey": " k"}), ("/v1/pair", {"pubkey": "k "}), ("/v1/pair", {"pubkey": "   "}),
    ("/v1/review", {"offer": " ab12cd34ef56"}), ("/v1/review", {"offer": "ab12cd34ef56 "}), ("/v1/lookup", {"symbol": " TCS"}),
    ("/v1/lookup", {"symbol": "TCS "}), ("/v1/lookup", {"symbol": " "}),
])
def test_text_fields_with_edge_whitespace_are_400(act, path, body):
    assert act.post(path, body, act.secret)[0] == 400 and act.files() == []


def test_a_text_field_with_inner_spaces_is_still_fine(act):
    assert act.post("/v1/pair", {"pubkey": "a b"}, act.secret)[0] == 202


@pytest.mark.parametrize("host,warns", [("127.0.0.1", False), ("::1", False), ("localhost", False), ("127.0.0.2", False),
                                        ("0.0.0.0", True), ("100.64.0.5", True), ("192.168.1.2", True), ("::", True),
                                        ("example.com", True)])
def test_a_host_beyond_loopback_gets_one_warning_line_and_still_starts(tmp_path, monkeypatch, capsys, host, warns):
    seen = {}
    monkeypatch.setattr(app_actions, "serve", lambda state, h, port: seen.update(host=h))
    assert app_actions.main(["--state-dir", str(tmp_path), "--host", host]) == 0 and seen["host"] == host
    err = capsys.readouterr().err
    assert (err.strip() == "Listening beyond this machine: put this behind Tailscale only.") if warns else err == ""


# -- task 7, commit 4: the pending folder is bounded --------------------------------------------------------------------------
def _fill(state, n):
    d = state / "app" / "requests"
    d.mkdir(parents=True, exist_ok=True)
    for i in range(n):
        (d / f"waiting{i}.dat").write_text("x")


def test_with_more_than_200_requests_waiting_every_kind_but_stop_gets_the_fixed_503(act, tmp_path):
    _fill(tmp_path, 201)
    bodies = {"reject": {"offer": "a1b2c3d4e5f6"}, "review": {"offer": "a1b2c3d4e5f6"}, "pair": {"pubkey": "AAAA"},
              "lookup": {"symbol": "ITC"},
              "approve": {"offer": "a1b2c3d4e5f6", "code": "c", "at": "2026-12-14T09:00:00Z", "sig": "s"}}
    for kind, body in bodies.items():
        status, out, _ = act.post(f"/v1/{kind}", body, act.secret)
        assert (status, out) == (503, {"error": app_actions.UNAVAILABLE}), kind
    status, out, _ = act.post("/v1/stop", {"cancel_gtt": False}, act.secret)
    assert status == 202 and len(out["request"]) == 32     # a Stop is always accepted


def test_with_exactly_200_waiting_a_request_is_still_taken(act, tmp_path):
    _fill(tmp_path, 200)
    assert act.post("/v1/reject", {"offer": "a1b2c3d4e5f6"}, act.secret)[0] == 202
    assert act.post("/v1/reject", {"offer": "a1b2c3d4e5f6"}, act.secret)[0] == 503   # now 201 are waiting


def test_the_bounded_folder_check_never_lets_a_bad_request_through_either(act, tmp_path):
    _fill(tmp_path, 201)
    assert act.post("/v1/stop", {"cancel_gtt": "yes"}, act.secret)[0] == 400   # validation still comes first
    assert act.post("/v1/reject", {"offer": "a1b2c3d4e5f6"}, "wrong")[0] == 401
