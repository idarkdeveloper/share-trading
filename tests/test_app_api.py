import http.client
import json
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from trading_agent import app_api, app_feed
from trading_agent.app_auth import Authenticator, add_device

ROOT = Path(__file__).resolve().parent.parent


def _feed(age_s=17, closed=False, **extra):
    as_of = (datetime.now(timezone.utc) - timedelta(seconds=age_s)).astimezone().isoformat()
    return {"as_of": as_of, "age_s": 0, "stale": False, "market_closed": closed, "source": "groww", "cash": 10.0,
            "value": 1000.0, "holdings": [], "unpriced": [], "error": None, **extra}


class Api:
    def __init__(self, state, auth=None):
        self.state = state
        self.server = app_api.make_server(state, "127.0.0.1", 0, auth)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def get(self, path, secret=None, method="GET", headers=None):
        h = dict(headers or {})
        if secret is not None:
            h["Authorization"] = f"Bearer {secret}"
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", method=method, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, json.loads(r.read()), r.headers
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"null"), e.headers

    def raw(self, authorization: bytes | None, path="/v1/health"):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.putrequest("GET", path)
        if authorization is not None:
            c.putheader("Authorization", authorization)
        c.endheaders()
        r = c.getresponse()
        status, body = r.status, r.read()
        c.close()
        return status, body


@pytest.fixture
def api(tmp_path):
    a = Api(tmp_path)
    a.secret = add_device(tmp_path, "phone")
    yield a
    a.server.shutdown()
    a.server.server_close()


def _put(state, name, text):
    d = app_feed.app_dir(state)
    d.mkdir(parents=True, exist_ok=True)
    (d / name).write_text(text, encoding="utf-8")


def _write_feed(state, feed):
    _put(state, app_feed.FEED_FILE, json.dumps(feed))


def test_health_and_portfolio_with_a_valid_secret(api):
    _write_feed(api.state, _feed(age_s=17))
    status, body, headers = api.get("/v1/health", api.secret)
    assert status == 200 and body["ok"] is True and 15 <= body["feed_age_s"] <= 30
    assert headers["Cache-Control"] == "no-store" and headers["Content-Type"] == "application/json"
    status, body, _ = api.get("/v1/portfolio", api.secret)
    assert status == 200 and body["value"] == 1000.0 and body["source"] == "groww"
    assert 15 <= body["age_s"] <= 30 and body["stale"] is False


def test_no_or_wrong_secret_is_401_with_no_detail(api):
    _write_feed(api.state, _feed())
    for path in ("/v1/portfolio", "/v1/nope"):   # an unknown path must not leak to an unauthenticated caller
        for secret in (None, "wrong"):
            status, body, _ = api.get(path, secret)
            assert (status, body) == (401, {"error": "unauthorised"})


def test_odd_authorization_headers_are_401_and_never_raise(api):
    # a fresh server per header: five failures from one address would lock it out (429), which is tested elsewhere
    for value in (b"", b"Bearer", b"Bearer ", b"Basic " + api.secret.encode(), b"Bearer " + b"x" * 30000,
                  "Bearer caf\xe9\xff".encode("latin-1"), b"Bearer " + api.secret.encode() + b" extra"):
        fresh = Api(api.state)
        status, body = fresh.raw(value)
        fresh.server.shutdown()
        fresh.server.server_close()
        assert status == 401 and json.loads(body) == {"error": "unauthorised"}, value[:20]
    assert api.raw(None)[0] == 401
    assert api.get("/v1/health", api.secret)[0] == 200   # still serving


def test_every_method_but_get_is_405_and_writes_nothing(api):
    before = sorted(p.name for p in api.state.iterdir())
    for method in ("POST", "PUT", "DELETE", "PATCH"):
        for secret in (api.secret, None):
            status, body, _ = api.get("/v1/portfolio", secret, method=method)
            assert (status, body) == (405, {"error": "method not allowed"})
    for method in ("HEAD", "OPTIONS"):
        c = http.client.HTTPConnection("127.0.0.1", api.port, timeout=5)
        c.request(method, "/v1/portfolio")
        assert c.getresponse().status == 405
        c.close()
    assert sorted(p.name for p in api.state.iterdir()) == before


def test_405_never_reads_the_body(api):
    # a declared body that is never sent would hang a handler that read it; the 405 comes back at once
    c = http.client.HTTPConnection("127.0.0.1", api.port, timeout=5)
    c.putrequest("POST", "/v1/portfolio")
    c.putheader("Content-Length", "1000000")
    c.endheaders()
    assert c.getresponse().status == 405
    c.close()


def test_unknown_path_is_404(api):
    assert api.get("/v1/orders", api.secret)[:2] == (404, {"error": "not found"})
    assert api.get("/", api.secret)[0] == 404


def test_no_feed_yet_is_503(api):
    assert api.get("/v1/portfolio", api.secret)[:2] == (503, {"error": "no data yet"})
    status, body, _ = api.get("/v1/health", api.secret)
    assert status == 200 and body == {"ok": True, "feed_age_s": None}
    for skeleton in ({"source": "none", "holdings": []}, {"as_of": "garbage"}, {"as_of": "2026-10-19T10:00:00"}):
        _write_feed(api.state, skeleton)
        assert api.get("/v1/portfolio", api.secret)[0] == 503


def test_stale_flag_and_age_s(api):
    _write_feed(api.state, _feed(age_s=900))
    body = api.get("/v1/portfolio", api.secret)[1]
    assert body["stale"] is True and body["age_s"] >= 900
    _write_feed(api.state, _feed(age_s=900, closed=True))
    assert api.get("/v1/portfolio", api.secret)[1]["stale"] is False   # closed market: old is normal
    _write_feed(api.state, _feed(age_s=500))
    assert api.get("/v1/portfolio", api.secret)[1]["stale"] is False


def test_history_ranges(api):
    rows = [{"date": (datetime(2026, 10, 19) - timedelta(days=d)).date().isoformat(), "value": float(d), "cash": None}
            for d in (400, 200, 60, 10, 0)]
    _put(api.state, app_feed.HISTORY_FILE, json.dumps(rows))
    counts = {r: len(api.get(f"/v1/history?range={r}", api.secret)[1]["points"]) for r in ("1m", "3m", "1y", "all")}
    assert counts == {"1m": 2, "3m": 3, "1y": 4, "all": 5}
    pts = api.get("/v1/history?range=all", api.secret)[1]["points"]
    assert [p["date"] for p in pts] == sorted(p["date"] for p in pts)


def test_bad_range_falls_back_to_1m(api):
    rows = [{"date": d, "value": 1.0, "cash": None} for d in ("2026-05-01", "2026-10-18", "2026-10-19")]
    _put(api.state, app_feed.HISTORY_FILE, json.dumps(rows))
    for q in ("", "?range=bogus", "?range=", "?range=1m&range=all"):
        assert len(api.get(f"/v1/history{q}", api.secret)[1]["points"]) == 2


def test_lockout_returns_429(tmp_path):
    a = Api(tmp_path, Authenticator(tmp_path))
    secret = add_device(tmp_path, "phone")
    try:
        codes = [a.get("/v1/health", "wrong")[0] for _ in range(5)]
        assert codes == [401] * 5
        assert a.get("/v1/health", "wrong")[0] == 429
        assert a.get("/v1/health", secret)[0] == 200   # a good secret is never locked out (task 7)
    finally:
        a.server.shutdown()
        a.server.server_close()


def test_secret_is_never_logged(api, caplog):
    _write_feed(api.state, _feed())
    with caplog.at_level("DEBUG"):
        api.get("/v1/portfolio", api.secret)
        api.get("/v1/portfolio", "sekrit-wrong")
    text = caplog.text
    assert "GET /v1/portfolio 200 phone" in text and "401" in text
    assert api.secret not in text and "sekrit-wrong" not in text and "Bearer" not in text


def test_module_imports_no_groww_broker_config_runner_or_ui():
    code = ("import sys; sys.path.insert(0, sys.argv[1]); import trading_agent.app_api; "
            "bad = [m for m in ('trading_agent.groww', 'trading_agent.broker', 'trading_agent.config', "
            "'trading_agent.runner', 'trading_agent.ui') if m in sys.modules]; "
            "assert not bad, bad")
    r = subprocess.run([sys.executable, "-I", "-c", code, str(ROOT)], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr


def test_runs_without_any_env_file(tmp_path):
    # a clean folder with no .env: the server starts, answers, and a clean import graph is all it needs
    code = ("import sys, json, threading, urllib.request, pathlib; sys.path.insert(0, sys.argv[1]); "
            "from trading_agent import app_api, app_auth; st = pathlib.Path(sys.argv[2]); "
            "s = app_auth.add_device(st, 'p'); srv = app_api.make_server(st, '127.0.0.1', 0); "
            "threading.Thread(target=srv.serve_forever, daemon=True).start(); "
            "rq = urllib.request.Request(f'http://127.0.0.1:{srv.server_address[1]}/v1/health', "
            "headers={'Authorization': 'Bearer ' + s}); "
            "print(json.loads(urllib.request.urlopen(rq).read())['ok'])")
    cwd = tmp_path / "empty"
    cwd.mkdir()
    r = subprocess.run([sys.executable, "-I", "-c", code, str(ROOT), str(tmp_path / "state")], cwd=cwd,
                       capture_output=True, text=True, timeout=60)
    assert r.returncode == 0 and r.stdout.strip() == "True", r.stderr
    assert not (cwd / ".env").exists()


def test_the_writers_empty_feed_is_503_not_data(api):
    # exactly what AppFeed._failed writes when Groww fails before any good feed exists
    empty = {"as_of": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"), "age_s": 0, "stale": True,
             "market_closed": False, "source": "none", "cash": None, "value": None, "invested": None, "pl": None,
             "pl_pct": None, "day_change": None, "day_change_pct": None, "holdings": [], "unpriced": [],
             "error": "Groww is down"}
    _write_feed(api.state, empty)
    assert api.get("/v1/portfolio", api.secret)[:2] == (503, {"error": "no data yet"})
    assert api.get("/v1/health", api.secret)[1] == {"ok": True, "feed_age_s": None}


def _raw_exchange(api, payload: bytes):
    import socket
    with socket.create_connection(("127.0.0.1", api.port), timeout=5) as s:
        s.sendall(payload)
        chunks = []
        while chunk := s.recv(4096):
            chunks.append(chunk)
    data = b"".join(chunks)
    if not data.startswith(b"HTTP/"):
        # Up to Python 3.12 the standard library answers a request line it cannot parse (a bad version, plain
        # garbage) in the old HTTP/0.9 form: the body alone, with no status line or headers. Newer Pythons send a
        # full response. Either way the body must be our JSON error.
        return None, json.loads(data)
    head, _, body = data.partition(b"\r\n\r\n")
    return int(head.split(b" ")[1]), json.loads(body)


def test_malformed_requests_get_a_json_error_and_no_traceback(api, capfd):
    for payload in (b"GET /v1/x HTTP/9.9\r\n\r\n", b"GARBAGE\r\n\r\n", b"GET /" + b"a" * 70000 + b" HTTP/1.1\r\n\r\n"):
        status, body = _raw_exchange(api, payload)
        assert status in (None, 400, 414, 505) and "error" in body and len(body["error"]) < 40   # None: HTTP/0.9 reply
    assert _raw_exchange(api, b"GET / HTTP/1.1\r\n\r\n")[0] == 401   # still serving
    assert "Traceback" not in capfd.readouterr().err


def test_unknown_method_is_405_json(api):
    assert _raw_exchange(api, b"FOO /v1/portfolio HTTP/1.1\r\n\r\n") == (405, {"error": "method not allowed"})


def test_oversized_header_is_json(api):
    status, body = _raw_exchange(api, b"GET / HTTP/1.1\r\nX: " + b"a" * 70000 + b"\r\n\r\n")
    assert status == 431 and body == {"error": "headers too large"}


def test_a_silent_client_is_dropped_after_the_timeout(tmp_path, monkeypatch):
    import socket
    monkeypatch.setattr(app_api, "REQUEST_TIMEOUT_S", 0.3)
    a = Api(tmp_path)
    try:
        with socket.create_connection(("127.0.0.1", a.port), timeout=5) as s:
            assert s.recv(10) == b""   # the server hung up on us instead of waiting forever
    finally:
        a.server.shutdown()
        a.server.server_close()


def test_bad_port_env_only_hurts_app_api(tmp_path, monkeypatch, capsys):
    from trading_agent import cli
    monkeypatch.setenv("APP_API_PORT", "abc")
    assert cli.main(["app-device", "--state-dir", str(tmp_path), "list"]) == 0
    assert cli.main(["app-api", "--state-dir", str(tmp_path)]) == 1
    assert "APP_API_PORT" in capsys.readouterr().err


# ------------------------------------------------------------------- final review fixes

MON = datetime(2026, 6, 8, 10, 30, tzinfo=app_feed.IST)   # a Monday inside the Groww window (ends 16:00)


def _real_feed(state, at=MON, every=300, read=None):
    """A feed written by the real AppFeed from the runner's live-read shape (which has NO market_closed key)."""
    from types import SimpleNamespace

    class Weekdays:
        def is_trading_day(self, d):
            return d.weekday() < 5
    live = {"linked": True, "at": "x", "invested": 1500.0, "value": 1600.0, "pl": 100.0, "pl_pct": 0.06,
            "unpriced": [], "holdings": [{"symbol": "X", "name": None, "qty": 10, "avg_price": 150.0, "price": 160.0,
                                          "value": 1600.0, "pl": 100.0, "pl_pct": 0.06}]}
    settings = SimpleNamespace(state_dir=state, app_feed_every_s=every, groww_window_start="08:30",
                               groww_window_end="16:00")
    feed = app_feed.AppFeed(settings, lambda: read or live, lambda: 1.0, lambda s: 155.0, lambda s: [],
                            holidays=Weekdays()).tick(at)
    assert feed is not None and "market_closed" not in (read or live)
    return feed


def test_evening_after_the_window_is_closed_not_stale(tmp_path):
    _real_feed(tmp_path, at=MON.replace(hour=15, minute=59))
    body, _ = app_api._fresh_feed(tmp_path, now=MON.replace(hour=21))
    assert body["market_closed"] is True and body["stale"] is False
    body, _ = app_api._fresh_feed(tmp_path, now=MON + timedelta(days=5))   # Saturday
    assert body["market_closed"] is True and body["stale"] is False


@pytest.mark.parametrize("every,stale", [(300, True), (900, False)])
def test_inside_the_window_stale_is_two_feed_intervals(tmp_path, every, stale):
    _real_feed(tmp_path, every=every)
    body, age = app_api._fresh_feed(tmp_path, now=MON + timedelta(seconds=700))
    assert age == 700 and body["market_closed"] is False and body["stale"] is stale
    assert "window_end" not in body and "every_s" not in body   # not in the phone contract


def test_without_window_end_or_every_s_the_old_rules_apply(tmp_path):
    _write_feed(tmp_path, _feed(age_s=700))   # an older feed file: neither key
    body, _ = app_api._fresh_feed(tmp_path)
    assert body["stale"] is True and body["market_closed"] is False
    _write_feed(tmp_path, _feed(age_s=700, closed=True, window_end="garbage", every_s="x"))
    assert app_api._fresh_feed(tmp_path)[0]["stale"] is False


def test_a_saved_snapshot_after_a_failed_read_is_stale_inside_the_window(tmp_path):
    saved = {"linked": True, "source": "saved", "saved_at": "2026-06-05T15:40:00+05:30", "invested": 1500.0,
             "value": 1600.0, "pl": 100.0, "pl_pct": 0.06, "unpriced": [], "holdings": [],
             "reason": "ReadTimeout: HTTPSConnectionPool(host='api.groww.in'): token=FAKETOKEN123"}
    _real_feed(tmp_path, read=saved)
    body, age = app_api._fresh_feed(tmp_path, now=MON + timedelta(seconds=10))
    assert body["stale"] is True and body["error"] == "ReadTimeout" and age > 2 * 86400
    assert "FAKETOKEN123" not in json.dumps(body)


def test_a_query_string_never_reaches_the_log(api, caplog):
    _write_feed(api.state, _feed())
    with caplog.at_level("DEBUG"):
        api.get("/v1/history?range=1m&key=QUERYSECRET", api.secret)
        api.get("/v1/portfolio?QUERYSECRET#frag", api.secret)
    assert "GET /v1/history 200 phone" in caplog.text and "QUERYSECRET" not in caplog.text


def test_entry_point_imports_no_cli_groww_broker_config_runner_or_ui():
    code = ("import sys, runpy; sys.path.insert(0, sys.argv[1]); sys.argv = ['app_api', '--help']\n"
            "try:\n    runpy.run_module('trading_agent.app_api', run_name='__main__')\n"
            "except SystemExit as e:\n    assert e.code == 0, e.code\n"
            "bad = [m for m in ('trading_agent.cli', 'trading_agent.groww', 'trading_agent.broker', "
            "'trading_agent.config', 'trading_agent.runner', 'trading_agent.ui') if m in sys.modules]\n"
            "assert not bad, bad")
    r = subprocess.run([sys.executable, "-I", "-c", code, str(ROOT)], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    assert "--state-dir" in r.stdout and "--port" in r.stdout


def test_entry_point_bad_port_env_is_one_clean_line(monkeypatch, capsys):
    monkeypatch.setenv("APP_API_PORT", "abc")
    assert app_api.main(["--state-dir", "nowhere"]) == 1
    err = capsys.readouterr().err
    assert "APP_API_PORT" in err and "Traceback" not in err and len(err.strip().splitlines()) == 1


def test_systemd_unit_shows_the_service_only_its_own_files():
    # a text test: systemd cannot run on this PC, so the namespace itself is proved at rollout (runbook section 17)
    unit = (ROOT / "deploy" / "systemd" / "trading-agent-app-api.service").read_text(encoding="utf-8")
    lines = [ln.strip() for ln in unit.splitlines() if ln.strip() and not ln.lstrip().startswith("#")]
    assert "ExecStart=/opt/trading-agent/.venv/bin/python -m trading_agent.app_api --state-dir /opt/trading-agent/state" in lines
    for line in ("TemporaryFileSystem=/opt/trading-agent:ro",
                 "BindReadOnlyPaths=/opt/trading-agent/.venv /opt/trading-agent/trading_agent /opt/trading-agent/state/app",
                 "PrivateTmp=true", "ProtectHome=tmpfs",
                 "BindReadOnlyPaths=/home/agent/.local/share/uv/python", "NoNewPrivileges=true", "ProtectSystem=strict", "User=agent",
                 "WorkingDirectory=/opt/trading-agent", "Environment=PYTHONDONTWRITEBYTECODE=1",
                 "Environment=APP_API_HOST=127.0.0.1", "Environment=TZ=Asia/Kolkata"):
        assert line in lines
    assert [ln for ln in lines if ln.startswith("InaccessiblePaths")] == ["InaccessiblePaths=/opt/trading-agent/state/app/requests"]
    assert not [ln for ln in lines if ln.startswith("ReadOnlyPaths")]
    assert not [ln for ln in lines if ".env" in ln or "groww_token" in ln]
    assert "ProtectHome=true" not in lines   # true would hide the uv-managed interpreter: the unit fails with 203/EXEC
    assert "# After=tailscaled.service" in unit


# -- the view routes (stage 2, task 4) ---------------------------------------------------------------------------------
VIEW_ROUTES = {"/v1/mode": app_feed.MODE_FILE, "/v1/offers": app_feed.OFFERS_FILE, "/v1/ideas": app_feed.IDEAS_FILE,
               "/v1/practice": app_feed.PRACTICE_FILE, "/v1/system": app_feed.SYSTEM_FILE}


def _as_of(age_s=0):
    return (datetime.now(timezone.utc) - timedelta(seconds=age_s)).astimezone().isoformat(timespec="seconds")


def test_new_routes_serve_their_files_and_need_the_secret(api, state=None):
    for route, name in VIEW_ROUTES.items():
        _put(api.state, name, json.dumps({"as_of": _as_of(30), "marker": name}))
        status, body, headers = api.get(route, api.secret)
        assert status == 200 and body["marker"] == name and 28 <= body["age_s"] <= 40, route
        assert headers["Cache-Control"] == "no-store"


def test_every_new_route_wants_the_secret(tmp_path):
    for i, route in enumerate(list(VIEW_ROUTES) + ["/v1/stock?symbol=A", "/v1/search?q=a", "/v1/requests/" + "a" * 32]):
        a = Api(tmp_path / f"s{i}")     # one server each: five wrong tries from one address lock it out
        try:
            add_device(tmp_path / f"s{i}", "phone")
            assert a.get(route)[:2] == (401, {"error": "unauthorised"})
            assert a.get(route, "wrong-secret")[:2] == (401, {"error": "unauthorised"})
        finally:
            a.server.shutdown()
            a.server.server_close()


def test_a_missing_view_is_503_no_data_yet(api):
    for route in VIEW_ROUTES:
        assert api.get(route, api.secret)[:2] == (503, {"error": "no data yet"})


@pytest.mark.parametrize("content", ["{not json", "[1, 2]", "", "null", "\u0000"])
def test_an_unreadable_or_odd_view_file_is_503(api, content):
    _put(api.state, app_feed.MODE_FILE, content)
    assert api.get("/v1/mode", api.secret)[:2] == (503, {"error": "no data yet"})



def test_the_screener_serves_only_a_fixed_universe_and_says_when_one_is_not_stored(api):
    folder = app_feed.app_dir(api.state) / app_feed.SCREENS_DIR
    assert api.get("/v1/screener?universe=NIFTY50", api.secret)[:2] == (404, {"error": "not stored", "lookup": True})
    folder.mkdir(parents=True)
    (folder / "NIFTY50.json").write_text(json.dumps({"as_of": "2026-12-12T09:00:00+05:30", "universe": "NIFTY50", "pending": 0,
                                                     "rows": [{"symbol": "SAMPLEA"}]}), encoding="utf-8")
    status, body, _ = api.get("/v1/screener?universe=NIFTY50", api.secret)
    assert status == 200 and body["rows"] == [{"symbol": "SAMPLEA"}]
    (folder / "SECRET.json").write_text(json.dumps({"as_of": "x", "leak": "LEAK"}), encoding="utf-8")
    for bad in ("/v1/screener", "/v1/screener?universe=SECRET", "/v1/screener?universe=../mode", "/v1/screener?universe=nifty50",
                "/v1/screener?universe=NIFTY50&x=1", "/v1/screener?universe=NIFTY50&universe=NIFTY100"):
        status, body, _ = api.get(bad, api.secret)
        assert status == 400 and "LEAK" not in json.dumps(body), bad
    assert api.get("/v1/screener?universe=NIFTY50", "wrong-secret")[0] == 401


def test_a_view_that_is_a_link_is_503_and_never_followed(api, tmp_path):
    secret_file = tmp_path / "outside.json"
    secret_file.write_text(json.dumps({"as_of": _as_of(), "leak": "LEAK"}))
    app = app_feed.app_dir(api.state)
    app.mkdir(parents=True, exist_ok=True)
    (app / app_feed.MODE_FILE).symlink_to(secret_file)
    status, body, _ = api.get("/v1/mode", api.secret)
    assert status == 503 and "LEAK" not in json.dumps(body)


def test_a_view_without_a_usable_as_of_has_no_age(api):
    _put(api.state, app_feed.MODE_FILE, json.dumps({"as_of": "yesterday-ish", "x": 1}))
    status, body, _ = api.get("/v1/mode", api.secret)
    assert status == 200 and body["age_s"] is None and body["x"] == 1


def _stock_file(state, symbol, **extra):
    d = app_feed.app_dir(state) / app_feed.STOCKS_DIR
    d.mkdir(parents=True, exist_ok=True)
    (d / f"{symbol}.json").write_text(json.dumps({"as_of": _as_of(5), "symbol": symbol, **extra}), encoding="utf-8")


def test_stock_serves_its_file_and_upper_cases_ascii(api):
    _stock_file(api.state, "SAMPLEA", price=12.5)
    _stock_file(api.state, "M&M", price=1.0)
    for q in ("symbol=SAMPLEA", "symbol=samplea", "symbol=SamplEA"):
        status, body, _ = api.get(f"/v1/stock?{q}", api.secret)
        assert status == 200 and body["price"] == 12.5 and body["age_s"] is not None
    assert api.get("/v1/stock?symbol=m%26m", api.secret)[1]["price"] == 1.0


def test_stock_not_stored_says_lookup(api):
    assert api.get("/v1/stock?symbol=ZZZ", api.secret)[:2] == (404, {"error": "not stored", "lookup": True})


def test_stock_symbol_cannot_leave_the_folder(api):
    _put(api.state, "other.json", json.dumps({"as_of": _as_of(), "leak": "LEAK"}))
    for bad in ("../other", "..%2Fother", "..%2F..%2Fother", "%2e%2e%2fother", "A/B", "", "..", ".", ".hidden", "A%00B", "A%20B", "X" * 21, "a%5Cb"):
        status, body, _ = api.get(f"/v1/stock?symbol={bad}", api.secret)
        assert status in (400, 404) and "LEAK" not in json.dumps(body), bad


@pytest.mark.parametrize("query", ["", "symbol=", "symbol=A&symbol=B", "symbol=A&x=1", "x=1", "SYMBOL=A", "symbol=%C3%9F",
                                   "symbol=%E2%84%AAA", "symbol=A&symbol="])
def test_stock_wants_exactly_one_ascii_symbol_and_nothing_else(api, query):
    _stock_file(api.state, "A")
    assert api.get(f"/v1/stock?{query}", api.secret)[:2] == (400, {"error": "bad request"})


def test_stock_file_that_is_unreadable_is_503_not_a_lookup(api):
    d = app_feed.app_dir(api.state) / app_feed.STOCKS_DIR
    d.mkdir(parents=True)
    (d / "BAD.json").write_text("{nope")
    assert api.get("/v1/stock?symbol=BAD", api.secret)[:2] == (503, {"error": "no data yet"})


def _companies(state, rows, **extra):
    _put(state, app_feed.COMPANIES_FILE, json.dumps({"as_of": _as_of(), "companies": rows, **extra}))


def _names(n):
    return [{"symbol": f"AB{i:03d}", "name": f"Name {i}", "isin": "X", "price": 1} for i in range(n)]


def test_search_orders_symbol_prefix_first_and_caps_at_20(api):
    rows = [{"symbol": "ZETA", "name": "Alpha Zeta Limited"}, {"symbol": "ALPHA1", "name": "Other Co"},
            {"symbol": "MIDX", "name": "The ALPHAbet Company"}, {"symbol": "ALPHA2", "name": "Second"}]
    _companies(api.state, rows)
    status, body, _ = api.get("/v1/search?q=alpha", api.secret)
    assert status == 200
    assert body == {"matches": [{"symbol": "ALPHA1", "name": "Other Co"}, {"symbol": "ALPHA2", "name": "Second"},
                                {"symbol": "ZETA", "name": "Alpha Zeta Limited"},
                                {"symbol": "MIDX", "name": "The ALPHAbet Company"}]}
    _companies(api.state, _names(80))
    assert len(api.get("/v1/search?q=ab", api.secret)[1]["matches"]) == 20
    # a name match is found even when no symbol matches, and nothing but symbol and name is returned
    found = api.get("/v1/search?q=name%205", api.secret)[1]["matches"]
    assert found[0] == {"symbol": "AB005", "name": "Name 5"} and len(found) == 11
    assert all(set(m) == {"symbol", "name"} for m in api.get("/v1/search?q=name", api.secret)[1]["matches"])


def test_search_trims_caps_and_handles_empty(api):
    _companies(api.state, [{"symbol": "ALPHA1", "name": "Other Co"}, {"symbol": "B", "name": "x" * 60}])
    for q in ("", "%20%20", "+"):
        assert api.get(f"/v1/search?q={q}", api.secret)[:2] == (200, {"matches": []})
    assert api.get("/v1/search?q=%20alpha%20", api.secret)[1]["matches"][0]["symbol"] == "ALPHA1"
    # 40 characters are kept: a longer query matches the name only up to its 40th character
    assert api.get("/v1/search?q=" + "x" * 40, api.secret)[1]["matches"][0]["symbol"] == "B"
    assert api.get("/v1/search?q=" + "x" * 40 + "yyyyyyyy", api.secret)[1]["matches"][0]["symbol"] == "B"


def test_search_without_a_company_file_is_503_and_bad_files_too(api):
    assert api.get("/v1/search?q=a", api.secret)[:2] == (503, {"error": "no data yet"})
    _put(api.state, app_feed.COMPANIES_FILE, "{nope")
    assert api.get("/v1/search?q=a", api.secret)[:2] == (503, {"error": "no data yet"})
    _put(api.state, app_feed.COMPANIES_FILE, json.dumps({"as_of": _as_of(), "error": "RuntimeError"}))
    assert api.get("/v1/search?q=a", api.secret)[:2] == (503, {"error": "no data yet"})


def test_search_skips_malformed_rows_and_odd_queries_are_400(api):
    _companies(api.state, ["junk", {"symbol": 5, "name": "a"}, {"symbol": "OK", "name": None}, {"symbol": "ALPHA", "name": "Real"}])
    assert api.get("/v1/search?q=al", api.secret)[1] == {"matches": [{"symbol": "ALPHA", "name": "Real"}]}
    for q in ("q=a&q=b", "q=a&x=1", "x=1"):
        assert api.get(f"/v1/search?{q}", api.secret)[:2] == (400, {"error": "bad request"})


def _result(state, rid, body):
    from trading_agent import app_requests
    app_requests.write_result(state, rid, body)


def test_result_route(api):
    rid = "a" * 32
    assert api.get(f"/v1/requests/{rid}", api.secret)[:2] == (404, {"error": "not ready"})
    _result(api.state, rid, {"device": "phone", "status": "done", "text": "ok"})
    status, body, _ = api.get(f"/v1/requests/{rid}", api.secret)
    assert status == 200 and body == {"status": "done", "text": "ok"}    # the device name is not served back
    assert api.get(f"/v1/requests/{rid}")[0] == 401


def test_a_result_is_served_only_to_the_device_that_asked(api):
    other = add_device(api.state, "tablet")
    rid = "b" * 32
    _result(api.state, rid, {"device": "phone", "code": "ONE-DEVICE-CODE"})
    assert api.get(f"/v1/requests/{rid}", other)[:2] == (404, {"error": "not ready"})
    absent = api.get(f"/v1/requests/{'c' * 32}", other)
    assert absent[:2] == (404, {"error": "not ready"})
    # no difference at all between "somebody else's" and "none": same status, body and headers that matter
    assert api.get(f"/v1/requests/{rid}", other)[1] == absent[1]
    assert api.get(f"/v1/requests/{rid}", api.secret)[1] == {"code": "ONE-DEVICE-CODE"}
    for bad_body in ({"code": "x"}, {"device": None, "code": "x"}, {"device": 5, "code": "x"}, {"device": "Phone", "code": "x"}):
        rid2 = "d" * 32
        _result(api.state, rid2, bad_body)
        assert api.get(f"/v1/requests/{rid2}", api.secret)[:2] == (404, {"error": "not ready"}), bad_body


@pytest.mark.parametrize("rid", ["A" * 32, "a" * 31, "a" * 33, "../x", "g" * 32, "a" * 32 + "/", "%61" * 32, "a" * 32 + ".json", ""])
def test_a_request_id_must_be_32_lower_case_hex(api, rid):
    status, body, _ = api.get(f"/v1/requests/{rid}", api.secret)
    assert status == 404 and body in ({"error": "not found"}, {"error": "not ready"}) and "id" not in body


def test_post_is_still_405_on_every_route(api):
    routes = list(VIEW_ROUTES) + ["/v1/stock?symbol=A", "/v1/search?q=a", "/v1/requests/" + "a" * 32,
                                  "/v1/health", "/v1/portfolio", "/v1/history"]
    for route in routes:
        for method in ("POST", "PUT", "DELETE", "PATCH"):
            assert api.get(route, api.secret, method=method)[:2] == (405, {"error": "method not allowed"}), (route, method)
        assert api.get(route, method="POST")[0] == 405     # even without a secret, as before


@pytest.mark.parametrize("path", ["//v1/mode", "//v1/health", "/v1/mode/", "/v1//mode", "/V1/mode", "/v1/Mode", "/v1/mode%2F",
                                  "/v1/%6dode", "/v1/mode;x", "/v1/mode#x", "///v1/mode", "/v1/modes", "/v1/search/", "/v1/stock/",
                                  "/v1/requests", "/v1/requests/", "/v1/requests//" + "a" * 32, "//v1/requests/" + "a" * 32])
def test_path_matching_is_exact(api, path):
    _put(api.state, app_feed.MODE_FILE, json.dumps({"as_of": _as_of()}))
    _write_feed(api.state, _feed())
    c = http.client.HTTPConnection("127.0.0.1", api.port, timeout=5)
    c.putrequest("GET", path, skip_host=False)
    c.putheader("Authorization", f"Bearer {api.secret}")
    c.endheaders()
    r = c.getresponse()
    body = r.read()
    c.close()
    assert r.status == 404 and json.loads(body) == {"error": "not found"}


def test_view_routes_refuse_any_query_string(api):
    _put(api.state, app_feed.MODE_FILE, json.dumps({"as_of": _as_of()}))
    for route in VIEW_ROUTES:
        assert api.get(route + "?x=1", api.secret)[:2] == (400, {"error": "bad request"})
        assert api.get(route + "?", api.secret)[:2] == (400, {"error": "bad request"})


def test_new_routes_log_no_query_and_no_symbol(api, caplog):
    _stock_file(api.state, "SAMPLEA")
    with caplog.at_level("DEBUG"):
        api.get("/v1/stock?symbol=SAMPLEA&k=QUERYSECRET", api.secret)
        api.get("/v1/search?q=QUERYSECRET", api.secret)
        api.get("/v1/requests/" + "e" * 32, api.secret)
    assert "QUERYSECRET" not in caplog.text and "e" * 32 not in caplog.text and api.secret not in caplog.text


def test_the_module_still_imports_nothing_from_the_engine_or_the_views():
    code = ("import sys; sys.path.insert(0, sys.argv[1]); import trading_agent.app_api; "
            "bad = [m for m in ('trading_agent.app_views', 'trading_agent.config', 'trading_agent.runner', 'trading_agent.groww', "
            "'trading_agent.broker', 'trading_agent.ui', 'trading_agent.live_offers', 'trading_agent.live_approval', "
            "'trading_agent.killswitch', 'trading_agent.cli') if m in sys.modules]; assert not bad, bad")
    r = subprocess.run([sys.executable, "-I", "-c", code, str(ROOT)], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr


def test_the_symbol_rule_is_the_same_in_the_views_and_the_api():
    from trading_agent import app_views
    assert app_views.SYMBOL.pattern == app_feed.SYMBOL_PATTERN


def test_stock_reads_its_file_once(api, monkeypatch):
    _stock_file(api.state, "SAMPLEA", price=1.0)
    calls = []
    real = app_api._read_json_object
    monkeypatch.setattr(app_api, "_read_json_object", lambda p: (calls.append(p), real(p))[1])
    assert api.get("/v1/stock?symbol=SAMPLEA", api.secret)[0] == 200
    assert len(calls) == 1


def test_search_finds_a_company_by_part_of_its_name_best_first():
    from trading_agent.app_api import _match
    rows = [{"symbol": "TATAMOTORS", "name": "Tata Motors Limited"}, {"symbol": "TATAMTRDVR", "name": "Tata Motors Limited DVR"},
            {"symbol": "TCS", "name": "Tata Consultancy Services Limited"}, {"symbol": "HDFCBANK", "name": "HDFC Bank Limited"},
            {"symbol": "MOTHERSON", "name": "Samvardhana Motherson International Limited"}, {"symbol": "ITC", "name": "ITC Limited"},
            {"symbol": "ITCHOTELS", "name": "ITC Hotels Limited"}]
    find = lambda q: [m["symbol"] for m in _match(rows, q)]   # noqa: E731
    assert find("tata mot") == ["TATAMOTORS", "TATAMTRDVR"]            # each typed word starts a word of the name
    assert find("hdfc bank") == ["HDFCBANK"] and find("hdfc bank ltd") == ["HDFCBANK"]
    assert find("itc") == ["ITC", "ITCHOTELS"]                         # the code itself comes first
    assert find("tata motors") == ["TATAMOTORS", "TATAMTRDVR"]         # the whole name, then one that starts with it
    assert find("consultancy") == ["TCS"] and find("mot") == ["MOTHERSON", "TATAMOTORS", "TATAMTRDVR"]
    assert find("zzz") == [] and find("(") == []


def test_the_company_list_is_made_ready_once_for_each_file_not_for_each_search(api, monkeypatch):
    from trading_agent import app_api
    _put(api.state, app_feed.COMPANIES_FILE, json.dumps({"as_of": _as_of(), "companies": [
        {"symbol": "TATAMOTORS", "name": "Tata Motors Limited"}, {"symbol": "TCS", "name": "Tata Consultancy Services Limited"}]}))
    made = []
    real = app_api._ready
    monkeypatch.setattr(app_api, "_ready", lambda rows: made.append(1) or real(rows))
    for q in ("ta", "tat", "tata", "tata%20mot"):
        assert api.get(f"/v1/search?q={q}", api.secret)[1]["matches"][0]["symbol"] == "TATAMOTORS"
    assert len(made) == 1
    _put(api.state, app_feed.COMPANIES_FILE, json.dumps({"as_of": _as_of(), "companies": [
        {"symbol": "NEWCO", "name": "Tata New Company Limited"}]}))
    assert [m["symbol"] for m in api.get("/v1/search?q=tata", api.secret)[1]["matches"]] == ["NEWCO"]
    assert len(made) == 2                                              # a new file is read again


def test_quotes_answers_many_shares_in_one_request_without_their_tables(api):
    folder = app_feed.app_dir(api.state) / app_feed.STOCKS_DIR
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "SAMPLEA.json").write_text(json.dumps({"as_of": _as_of(), "symbol": "SAMPLEA", "name": "Sample A", "price": 101.5,
                                                    "prev_close": 100.0, "price_at": _as_of(), "candles": {"1y": [1, 2]},
                                                    "news": [{"title": "x"}]}), encoding="utf-8")
    status, body, _ = api.get("/v1/quotes?symbols=SAMPLEA,samplez", api.secret)
    assert status == 200 and body["quotes"]["SAMPLEZ"] is None
    q = body["quotes"]["SAMPLEA"]
    assert (q["name"], q["price"], q["prev_close"]) == ("Sample A", 101.5, 100.0) and "age_s" in q
    assert "candles" not in q and "news" not in q
    for bad in ("", "symbols=", "symbols=../x", "symbols=A,,B", "symbols=" + ",".join(f"S{i}" for i in range(61)), "symbols=A&x=1"):
        assert api.get(f"/v1/quotes?{bad}", api.secret)[0] == 400, bad
    assert api.get("/v1/quotes?symbols=SAMPLEA")[0] == 401
