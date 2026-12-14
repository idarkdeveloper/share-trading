"""The phone's way in, end to end: the real actions server, the real read server and the real bridge on the real
``Approvals`` in practice (dry) mode, with only the outside world replaced.

What is real: both HTTP servers (127.0.0.1, port 0), the authenticator with two devices, the request and result files, the
bridge with its engine thread and views worker, ``ui.App``, ``Views``, ``killswitch.engage``, ``Approvals`` with its practice
broker and ``OfferBook``. What is not: prices (a fake price source), the notifier, the clock the engine reads (set to a Monday
10:00 IST), and the network: every Groww builder is booby-trapped and every socket that is not loopback is refused, for the
whole test. The bridge is driven with explicit ``tick()`` calls. All names, symbols, figures and keys are invented; the keys are
throwaway and never written to the repository."""

import ast
import dataclasses
import http.client
import json
import re
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest

from trading_agent import app_actions, app_api, app_auth, app_bridge, app_feed, app_keys, cli, killswitch
from trading_agent import live_approval as la
from trading_agent.live_offers import OfferBook

from .conftest import SIGNED, _key, _sign
from .test_app_actions import ENGINE
from .test_app_views import GROWW_BUILDERS
from .test_live_offers import MON_10, rec

ROOT = Path(__file__).resolve().parent.parent
T0 = datetime(2026, 12, 14, 4, 30, 0, tzinfo=timezone.utc)      # 10:00 IST on a Monday: the same moment as MON_10
OFF = "Live approvals are switched off."
REVIEW_AGAIN = "Review this order again."
PRICE = 10.4


class Clock:
    def __init__(self, t: datetime = T0):
        self.t = t

    def __call__(self) -> datetime:
        return self.t


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _loopback(host: Any) -> bool:
    return str(host) in ("127.0.0.1", "localhost", "::1", "")


@pytest.fixture
def outside_world(monkeypatch):
    """Every Groww builder raises (and is noted); every socket that is not loopback raises (and is noted); no notifier, no
    price source. The cached-token file handle is let through: the engine's Stop deletes that file, as the dashboard's does."""
    import requests

    from trading_agent import groww, runner, ui
    hits: list[str] = []
    hosts: list[str] = []

    def boom_for(name):
        def boom(*a, **k):
            hits.append(name)
            raise AssertionError(f"the way in reached {name}")
        return boom
    token_cache, token_class = runner.token_cache, groww.TokenCache
    for mod, names in ((runner, GROWW_BUILDERS["runner"]), (ui, GROWW_BUILDERS["ui"]), (groww, GROWW_BUILDERS["groww"])):
        for n in names:
            if hasattr(mod, n):
                monkeypatch.setattr(mod, n, boom_for(f"{mod.__name__}.{n}"))
    monkeypatch.setattr(runner, "token_cache", token_cache)
    monkeypatch.setattr(groww, "TokenCache", token_class)

    def refuse(where):
        hosts.append(str(where))
        raise ConnectionError("no network in tests")
    real_connect, real_getaddrinfo, real_create = socket.socket.connect, socket.getaddrinfo, socket.create_connection

    def connect(self, addr):
        if self.family == getattr(socket, "AF_UNIX", None) or (isinstance(addr, tuple) and _loopback(addr[0])):
            return real_connect(self, addr)
        return refuse(addr)

    def getaddrinfo(host, *a, **k):
        return real_getaddrinfo(host, *a, **k) if _loopback(host) else refuse(host)

    def create_connection(addr, *a, **k):
        return real_create(addr, *a, **k) if _loopback(addr[0]) else refuse(addr[0])
    monkeypatch.setattr(socket.socket, "connect", connect)
    monkeypatch.setattr(socket, "getaddrinfo", getaddrinfo)
    monkeypatch.setattr(socket, "create_connection", create_connection)
    monkeypatch.setattr(requests.sessions.Session, "request", lambda self, method, url, *a, **k: refuse(url))
    monkeypatch.setattr(urllib.request, "urlopen", lambda url, *a, **k: refuse(getattr(url, "full_url", url)))
    monkeypatch.setattr(runner, "free_prices", lambda s: (lambda sym: PRICE))
    monkeypatch.setattr(runner, "cached_notifier", lambda s: (lambda: type("N", (), {"send": staticmethod(lambda *a, **k: None)})()))

    real_build = la.build_deps

    def build_deps(settings, mode):
        deps = real_build(settings, mode)
        deps.now = lambda: MON_10                      # the engine's own clock and market window (a Monday, 10:00 IST)
        deps.market_open = lambda n: True
        return deps
    monkeypatch.setattr(la, "build_deps", build_deps)
    return SimpleHits(hits, hosts)


class SimpleHits:
    """What the outside world was asked for. The engine's own free public-data reads (the NSE lists) may be attempted and are
    refused; the Groww login and every Groww address may not be touched at all."""

    def __init__(self, hits: list[str], hosts: list[str]):
        self.hits, self.hosts = hits, hosts

    def assert_clean(self) -> None:
        assert self.hits == [], self.hits
        assert not [h for h in self.hosts if "groww" in h.lower()], self.hosts


class Phone:
    """One device: its secret, its throwaway key, and a way to talk to the two servers."""

    def __init__(self, name: str, secret: str, key: Any, pub: str, way: "WayIn"):
        self.name, self.secret, self.key, self.pub, self.way = name, secret, key, pub, way
        self.signs: dict[str, dict[str, Any]] = {}   # offer id -> the "sign" block of the last review answer

    def _call(self, port: int, method: str, path: str, body: Any = None) -> tuple[int, Any]:
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        try:
            headers = {"Authorization": f"Bearer {self.secret}"}
            data = None
            if body is not None:
                data = json.dumps(body).encode("utf-8")
                headers.update({"Content-Type": "application/json", "Content-Length": str(len(data))})
            c.request(method, path, body=data, headers=headers)
            r = c.getresponse()
            raw = r.read()
            return r.status, (json.loads(raw) if raw else None)
        finally:
            c.close()

    def get(self, path: str) -> tuple[int, Any]:
        return self._call(self.way.api_port, "GET", path)

    def post(self, kind: str, body: dict[str, Any]) -> str:
        status, out = self._call(self.way.actions_port, "POST", f"/v1/{kind}", body)
        assert status == 202, (status, out)
        self.way.posted += 1
        return out["request"]

    def answer(self, rid: str) -> tuple[int, Any]:
        """Lets the bridge do one pass, then asks for the result the way the app does (a short, bounded loop)."""
        self.way.bridge.tick()
        assert self.way.bridge.drain(30)
        status, body = 404, None
        for _ in range(50):
            status, body = self.get(f"/v1/requests/{rid}")
            if status == 200:
                break
            time.sleep(0.02)
        return status, body

    def confirm(self) -> None:
        """The owner types the fingerprint the phone shows on the server: the one command that lets this key approve."""
        assert cli.main(["app-device", "--state-dir", str(self.way.state), "confirm", self.name,
                         app_keys.fingerprint(self.pub).replace(" ", "")]) == 0

    def ask(self, kind: str, body: dict[str, Any]) -> dict[str, Any]:
        status, out = self.answer(self.post(kind, body))
        assert status == 200, (status, out)
        if kind == "review" and isinstance(out.get("sign"), dict):
            self.signs[body["offer"]] = out["sign"]
        return out

    def approve_body(self, offer: str, code: str, key: Any = None) -> dict[str, Any]:
        """What the phone sends: it signs the order exactly as the review answer's "sign" block gave it."""
        at = iso(self.way.clock())
        what = self.signs.get(offer, SIGNED)
        return {"offer": offer, "code": code, "at": at, "sig": _sign(key or self.key, offer, code, at, **what)}


class WayIn:
    def __init__(self, settings, tmp_path: Path, *, approvals: bool):
        self.live = dataclasses.replace(
            settings, market="in", data_source="nse", broker="groww", groww_exchange="NSE", groww_api_key="FAKEKEY-not-real",
            groww_api_secret="FAKESECRET-not-real", groww_live_orders=False, live_approval=approvals,
            state_dir=tmp_path / "realstate")
        self.state = self.live.state_dir
        self.state.mkdir(parents=True)
        self.dotenv = tmp_path / "dotenv"
        self.dotenv.write_text("AUTO_TRADE=false\nGROWW_LIVE_ORDERS=false\n", encoding="utf-8")
        self.clock = Clock()
        self.posted = 0
        self.secrets: dict[str, str] = {name: app_auth.add_device(self.state, name, T0) for name in ("pixel", "other")}
        self.keys = {name: _key() for name in self.secrets}
        counter = iter(range(0, 10 ** 9, 2))                     # two "seconds" per check: nobody is rate limited
        self.actions = app_actions.make_server(self.state, "127.0.0.1", 0, app_auth.Authenticator(self.state, lambda: next(counter) * 1.0),
                                               self.clock)
        counter2 = iter(range(0, 10 ** 9, 2))
        self.api = app_api.make_server(self.state, "127.0.0.1", 0, app_auth.Authenticator(self.state, lambda: next(counter2) * 1.0),
                                       self.clock)
        self.actions_port, self.api_port = self.actions.server_address[1], self.api.server_address[1]
        self.threads = [threading.Thread(target=s.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
                        for s in (self.actions, self.api)]
        for t in self.threads:
            t.start()
        self.bridge = app_bridge.build(self.live, dotenv=self.dotenv, clock=self.clock)
        self.phones = {n: Phone(n, self.secrets[n], self.keys[n][0], self.keys[n][1], self) for n in self.secrets}

    def close(self) -> None:
        for s in (self.actions, self.api):
            s.shutdown()
            s.server_close()
        for t in self.threads:
            t.join(5)
        self.bridge.close()

    def approvals(self):
        ap = la.approvals_for(self.live)
        assert ap is not None
        return ap

    def make_offer(self, symbol: str) -> str:
        return self.approvals().make_offer(rec(ticker=symbol, notional=1_000))["id"]

    def log_text(self) -> str:
        path = self.state / app_bridge.LOG_FILE
        return path.read_text(encoding="utf-8") if path.exists() else ""

    def settle(self) -> None:
        assert self.bridge.drain(30)


@pytest.fixture
def way(settings, tmp_path, outside_world):
    w = WayIn(settings, tmp_path, approvals=True)
    yield w
    w.close()


@pytest.fixture
def way_off(settings, tmp_path, outside_world):
    w = WayIn(settings, tmp_path, approvals=False)
    yield w
    w.close()


def test_the_phone_pairs_reviews_approves_looks_up_and_stops_against_the_practice_account(way, outside_world, capsys):
    a, b = way.phones["pixel"], way.phones["other"]
    o1, o2, o3, o4 = (way.make_offer(s) for s in ("SAMPLEB", "SAMPLEC", "SAMPLED", "SAMPLEE"))
    sent_codes, sent_sigs = [], []

    # 1. pair: the fingerprint the app shows is the one the server's own list shows
    paired = a.ask("pair", {"pubkey": a.pub})
    assert paired["ok"] is True and re.fullmatch(r"([0-9a-f]{4} ){3}[0-9a-f]{4}", paired["fingerprint"])
    assert b.ask("pair", {"pubkey": b.pub})["ok"] is True
    assert cli.main(["app-device", "--state-dir", str(way.state), "list"]) == 0
    listing = capsys.readouterr().out
    assert "pixel  (added" in listing and f"key {paired['fingerprint']}" in listing
    assert "key " + app_keys.fingerprint(b.pub) in listing
    assert listing.count("(NOT confirmed: cannot approve)") == 2     # a new key can read, reject and stop, nothing more
    unconfirmed = a.ask("review", {"offer": o1})
    assert unconfirmed["ok"] is True and "code" not in unconfirmed and unconfirmed["cannot_approve"].startswith("Confirm this phone")
    assert a.ask("approve", a.approve_body(o1, "not-a-code"))["refused"] == "This phone cannot approve yet. Confirm it on the server."
    a.confirm()
    b.confirm()
    assert cli.main(["app-device", "--state-dir", str(way.state), "list"]) == 0
    assert capsys.readouterr().out.count("(confirmed)") == 2

    # 2. the offer is on the phone's list, with its id and short code
    way.bridge.refresh_all()
    way.settle()
    status, offers = a.get("/v1/offers")
    assert status == 200 and offers["on"] is True and offers["mode"] == "dry"
    mine = {o["id"]: o for o in offers["open"]}
    assert set(mine) == {o1, o2, o3, o4} and all(re.fullmatch(r"[A-Z0-9]{4}", o["code"]) for o in mine.values())
    status, mode = a.get("/v1/mode")
    assert status == 200 and mode["badge"] == "dry" and mode["can_approve"] is True

    # 3. review: a code, and every check ok
    review = a.ask("review", {"offer": o1})
    assert review["ok"] is True and review["offer"]["id"] == o1 and review["can_approve"] is True
    assert review["checks"] and all(c["ok"] for c in review["checks"]) and review["code_expires_in"] == 120
    code = review["code"]
    sent_codes.append(code)
    book_offer = OfferBook(way.state).get(o1)
    assert review["sign"] == {"mode": book_offer["mode"], "side": book_offer["side"], "symbol": "SAMPLEB", "qty": book_offer["qty"]}

    # 4. approve, signed over (offer id, code, time): the practice account holds the shares, the offer is done
    body = a.approve_body(o1, code)
    sent_sigs.append(body["sig"])
    approved = a.ask("approve", body)
    assert approved["ok"] is True and approved["offer"]["status"] == "done"
    held = way.approvals().book.ledger("dry")
    assert set(held) == {"SAMPLEB"} and held["SAMPLEB"]["qty"] > 0
    status, offers = a.get("/v1/offers")
    assert o1 not in {o["id"] for o in offers["open"]} and {o["id"]: o["status"] for o in offers["recent"]}[o1] == "done"
    assert OfferBook(way.state).get(o1)["approved_via"] == "phone"

    # 5. the same approve again is refused, and nothing more is bought
    again = a.ask("approve", a.approve_body(o1, code))
    assert again["ok"] is False and again["refused"] == REVIEW_AGAIN
    assert way.approvals().book.ledger("dry")["SAMPLEB"]["qty"] == held["SAMPLEB"]["qty"]

    # 6. another device cannot read this device's results, nor approve with this device's code
    rid = a.post("review", {"offer": o2})
    status, review2 = a.answer(rid)
    assert status == 200 and "code" in review2
    sent_codes.append(review2["code"])
    assert b.answer(rid)[0] == 404                                   # for anyone else: exactly "not ready"
    assert b.get(f"/v1/requests/{rid}") == (404, {"error": "not ready"})
    stolen = b.approve_body(o2, review2["code"])
    sent_sigs.append(stolen["sig"])
    refused = b.ask("approve", stolen)
    assert refused["ok"] is False and refused["refused"] == REVIEW_AGAIN
    assert "SAMPLEC" not in way.approvals().book.ledger("dry")

    # 7. a look-up writes a stock file from the fake prices
    looked = a.ask("lookup", {"symbol": "SAMPLEA"})
    assert looked["ok"] is True
    status, stock = a.get("/v1/stock?symbol=SAMPLEA")
    assert status == 200 and stock, (status, stock)
    assert (app_feed.app_dir(way.state) / "stocks" / "SAMPLEA.json").exists()

    # 8. stop: HALT is written, the badge says stopped, a later review gets the engine's own halt refusal, reject still works
    stopped = a.ask("stop", {"cancel_gtt": False})
    assert stopped["ok"] is True and killswitch.status(way.state)["by"] == "phone:pixel"
    way.settle()
    status, mode = b.get("/v1/mode")
    assert status == 200 and mode["badge"] == "stopped" and mode["can_approve"] is False
    after = a.ask("review", {"offer": o3})
    halted = json.dumps(after)
    assert "code" not in after and after["ok"] is False and "HALT" in halted, after
    rejected = a.ask("reject", {"offer": o4})
    assert rejected["ok"] is True and OfferBook(way.state).get(o4)["status"] == "rejected"

    # 9. nothing released the kill switch, and nothing outside reached Groww or the network
    assert killswitch.status(way.state) is not None
    outside_world.assert_clean()

    # 10. the request log: one line per request, and no secret, code, signature or key anywhere in it
    text = way.log_text()
    lines = [json.loads(line) for line in text.splitlines()]
    assert len(lines) == way.posted == 13 and len({line["id"] for line in lines}) == 13
    assert {line["kind"] for line in lines} == {"pair", "review", "approve", "lookup", "stop", "reject"}
    for needle in [*way.secrets.values(), *sent_codes, *sent_sigs, a.pub, b.pub, o1, o2]:
        assert needle not in text, needle


def _wire_sign(key, offer: str, code: str, at: str, sign: dict[str, Any]) -> str:
    """What the phone sends as ``sig``, built by hand from the literal wire format (not through app_keys), so a change of the
    message layout on either side shows up here."""
    import base64

    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec
    message = ("idev25-approve|v2|" + "|".join([offer, code, at, sign["mode"], sign["side"], sign["symbol"], str(sign["qty"])])).encode()
    return base64.b64encode(key.sign(message, ec.ECDSA(hashes.SHA256()))).decode()


def test_the_signature_check_is_really_wired_a_wrong_key_a_wrong_time_and_a_used_code_all_fail(way, outside_world):
    a, b = way.phones["pixel"], way.phones["other"]
    o1, o2 = way.make_offer("SAMPLEB"), way.make_offer("SAMPLEC")
    assert a.ask("pair", {"pubkey": a.pub})["ok"] is True and b.ask("pair", {"pubkey": b.pub})["ok"] is True
    a.confirm()
    b.confirm()
    unverified = "The approval could not be verified."
    # a correct signature, built by hand, is accepted (so the refusals below are about the signature and nothing else)
    code0 = a.ask("review", {"offer": o2})["code"]
    at0 = iso(way.clock())
    ok = a.ask("approve", {"offer": o2, "code": code0, "at": at0, "sig": _wire_sign(a.key, o2, code0, at0, a.signs[o2])})
    assert ok["ok"] is True and set(way.approvals().book.ledger("dry")) == {"SAMPLEC"}
    # device A reviews, the signature is made with device B's key: refused, nothing bought
    code = a.ask("review", {"offer": o1})["code"]
    at = iso(way.clock())
    wrong = a.ask("approve", {"offer": o1, "code": code, "at": at, "sig": _wire_sign(b.key, o1, code, at, a.signs[o1])})
    assert wrong["ok"] is False and wrong["refused"] == unverified
    assert set(way.approvals().book.ledger("dry")) == {"SAMPLEC"}
    # the same code with a correct signature afterwards: the failed attempt used the code up
    retry = a.ask("approve", {"offer": o1, "code": code, "at": at, "sig": _wire_sign(a.key, o1, code, at, a.signs[o1])})
    assert retry["ok"] is False and retry["refused"] == REVIEW_AGAIN
    # a signature over a different time than the one sent
    code2 = a.ask("review", {"offer": o1})["code"]
    other_at = iso(way.clock() + timedelta(seconds=1))
    late = a.ask("approve", {"offer": o1, "code": code2, "at": at, "sig": _wire_sign(a.key, o1, code2, other_at, a.signs[o1])})
    assert late["ok"] is False and late["refused"] == unverified
    assert set(way.approvals().book.ledger("dry")) == {"SAMPLEC"} and OfferBook(way.state).get(o1)["status"] == "pending"
    outside_world.assert_clean()


def test_with_approvals_off_review_approve_and_reject_say_so_and_stop_still_works(way_off, outside_world):
    a = way_off.phones["pixel"]
    assert a.ask("pair", {"pubkey": a.pub})["ok"] is True
    a.confirm()
    way_off.bridge.refresh_all()
    way_off.settle()
    status, offers = a.get("/v1/offers")
    assert status == 200 and offers["on"] is False and offers["open"] == []
    for kind, body in (("review", {"offer": "a1b2c3d4e5f6"}), ("reject", {"offer": "a1b2c3d4e5f6"}),
                       ("approve", a.approve_body("a1b2c3d4e5f6", "not-a-code"))):
        out = a.ask(kind, body)
        assert out["ok"] is False and out["refused"] == OFF, kind
    stopped = a.ask("stop", {"cancel_gtt": False})
    assert stopped["ok"] is True and killswitch.status(way_off.state)["by"] == "phone:pixel"
    way_off.settle()
    assert a.get("/v1/mode")[1]["badge"] == "stopped"
    outside_world.assert_clean()
    assert len(way_off.log_text().splitlines()) == way_off.posted == 5


def test_the_two_phone_facing_programs_read_no_env_file_and_import_no_engine_crypto_or_qr_code():
    for name in ("app_api.py", "app_actions.py"):
        source = (ROOT / "trading_agent" / name).read_text(encoding="utf-8")
        for word in ("dotenv", "load_settings", "import config", "from .config"):
            assert word not in source, (name, word)
        assert re.search(r"\.env(?![A-Za-z_])", source) is None, name      # the file name ".env" ("os.environ" is not it)
        tree = ast.parse(source)
        imported = {n.module for n in ast.walk(tree) if isinstance(n, ast.ImportFrom) and n.module} | \
                   {a.name for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
        assert not imported & {"cryptography", "segno", "dotenv"}, (name, imported)
    for module in ("trading_agent.app_api", "trading_agent.app_actions"):
        code = ("import sys; sys.path.insert(0, sys.argv[1]); import " + module + "; "
                f"bad = [m for m in sys.modules if (m.startswith('trading_agent.') and m.split('.')[1] in {ENGINE}) "
                "or m.split('.')[0] in ('cryptography', 'segno', 'dotenv')]; assert not bad, bad")
        r = subprocess.run([sys.executable, "-I", "-c", code, str(ROOT)], capture_output=True, text=True, timeout=60)
        assert r.returncode == 0, (module, r.stderr)


def test_the_two_servers_answer_only_their_own_methods_and_routes(way):
    a = way.phones["pixel"]
    assert a._call(way.api_port, "POST", "/v1/stop", {"cancel_gtt": False})[0] == 405
    assert a._call(way.actions_port, "GET", "/v1/mode")[0] == 405
    assert a._call(way.actions_port, "POST", "/v1/release", {})[0] == 404
    assert a._call(way.actions_port, "POST", "/v1/unhalt", {})[0] == 404
