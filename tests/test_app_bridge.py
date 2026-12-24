"""The bridge: carries out the phone's six kinds of request through the engine's own functions.

Fakes and temporary folders only: a fake ``Approvals`` that records its calls, a recording ``engage``, a fake ``Views``, a
clock that is set by hand. No Groww, no network, no real ``state/`` or ``.env``. Threads are driven with events, never with
timing. All names, symbols, figures and keys here are invented; the keys are throwaway and never written to the repository."""

import base64
import dataclasses
import json
import os
import re
import secrets
import signal
import stat
import subprocess
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec, utils

from trading_agent import app_auth, app_bridge, app_feed, app_keys, app_requests, killswitch
from trading_agent.live_offers import Refused

from .conftest import SIGNED, _b64, _key, _sign

ROOT = Path(__file__).resolve().parent.parent
T0 = datetime(2026, 12, 14, 4, 30, 0, tzinfo=timezone.utc)
OFFER = "a1b2c3d4e5f6"
OTHER_OFFER = "b1b2c3d4e5f6"
P256_ORDER = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551
SECRET_TEXT = "secret-boom-xyz"          # put inside exceptions: it must never reach a result, a log line or the phone
OFF = "Live approvals are switched off."
REVIEW_AGAIN = "Review this order again."
UNVERIFIED = "The approval could not be verified."
NO_KEY = "This phone cannot approve yet. Pair it on the server."
TOO_OLD = "This request is too old. Try again."
UNKNOWN = "Unknown request."
COULD_NOT = "The server could not do that."
BUSY = "The server is busy. Try again."
NOT_A_SHARE = "That is not a share this app can look up."


class Clock:
    def __init__(self, t: datetime = T0):
        self.t = t

    def __call__(self) -> datetime:
        return self.t

    def advance(self, seconds: float) -> None:
        self.t += timedelta(seconds=seconds)


def iso(dt: datetime) -> str:
    """The phone's own time, as it signs it."""
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def req(kind: str, args: dict[str, Any] | None = None, *, device: str = "pixel", at: datetime = T0, id: str | None = None,
        **extra: Any) -> dict[str, Any]:
    """A request as ``app_requests.read_pending`` hands it over."""
    r = {"id": id or secrets.token_hex(16), "kind": kind, "device": device,
         "at": at.astimezone(timezone.utc).replace(microsecond=0).isoformat(), "args": dict(args or {})}
    r.update(extra)
    return r


def refused(r: dict[str, Any], sentence: str) -> bool:
    return r.get("ok") is False and r.get("refused") == sentence


def halt_file(state_dir: Path, by: str = "terminal") -> None:
    state_dir.mkdir(parents=True, exist_ok=True)
    killswitch.path(state_dir).write_text(json.dumps({"at": "2026-12-14T09:00:00+05:30", "by": by, "cancel_gtt": False}))


# -- fakes ----------------------------------------------------------------------------------------------------------
class FakeApprovals:
    """What ``Approvals`` does as far as the bridge can see: it records every call, refuses with the engine's sentences."""

    def __init__(self, state_dir: Path, order: list[str]):
        self.state_dir, self.order = state_dir, order
        self.calls: list[tuple[str, str]] = []
        self.approved: list[tuple[str, str]] = []
        self.rejected: list[tuple[str, str]] = []
        self.offers = {o: self._offer(o) for o in (OFFER, OTHER_OFFER)}
        self.book = SimpleNamespace(get=lambda oid: self.offers.get(oid))      # what the real Approvals exposes as ``book``
        self.approve_error: Exception | None = None
        self.mode = "dry"
        self.approve_threads: list[str] = []
        self.in_approve: threading.Event | None = None      # set when an approve has started
        self.hold_approve: threading.Event | None = None    # an approve waits here until the test lets it go
        self.hold_after_check = False                       # wait after the halt check (the engine has decided, then the order is placed)
        self.review_checks: list[Any] = [("price", True, "10.50 now against 10.40 in the offer (0.96% moved)")]

    @staticmethod
    def _offer(oid: str) -> dict[str, Any]:
        return {"id": oid, "code": oid[:4].upper(), "side": "buy", "symbol": "SAMPLEA", "qty": 2, "ref_price": 10.4,
                "est_value": 20.8, "status": "pending", "mode": "dry", "created_at": "2026-12-14T10:00:00+05:30",
                "expires_at": "2026-12-14T10:30:00+05:30", "headline": "Sample", "confidence": "high", "filled": None,
                "fill_price": None, "error": None, "approved_via": None, "approved_at": None,
                "order": {"groww_order_id": "GMK1234567890", "remark": "r"}, "history": [{"what": "created"}], "nonce": "n"}

    def _note(self, what: str, oid: str) -> None:
        self.calls.append((what, oid))
        self.order.append(what)

    def review(self, oid: str) -> dict[str, Any]:
        self._note("review", oid)
        o = self.offers.get(oid)
        if o is None:
            raise Refused("No such offer.")
        return {"offer": o, "price": 10.5, "cash": 5000.0, "ok": all(c[1] for c in self.review_checks),
                "checks": list(self.review_checks),
                "budget": {"budget": 100000.0, "max_order_pct": 20.0, "max_order": 20000.0, "pending_raise": None}}

    def approve(self, oid: str, via: str) -> dict[str, Any]:
        self._note("approve", oid)
        self.approve_threads.append(threading.current_thread().name)
        if self.in_approve is not None:
            self.in_approve.set()
        if self.hold_approve is not None and not self.hold_after_check:
            assert self.hold_approve.wait(10)
        if self.approve_error:
            raise self.approve_error
        o = self.offers.get(oid)
        if o is None:
            raise Refused("No such offer.")
        halted = killswitch.reason(self.state_dir, "place an approved order")
        if halted:
            raise Refused(halted)
        if o["status"] != "pending":
            raise Refused(f"This offer is already {o['status']}.")
        if self.hold_approve is not None and self.hold_after_check:
            assert self.hold_approve.wait(10)
        o["status"], o["approved_via"] = "done", via
        self.approved.append((oid, via))
        return o

    def reject(self, oid: str, via: str) -> dict[str, Any]:
        self._note("reject", oid)
        o = self.offers.get(oid)
        if o is None:
            raise Refused("No such offer.")
        if o["status"] != "pending":
            raise Refused(f"This offer is already {o['status']}.")
        o["status"] = "rejected"
        self.rejected.append((oid, via))
        return o


class FakeViews:
    """``Views`` as far as the bridge can see. ``block_all`` / ``block_stock`` hold the worker inside a source."""

    def __init__(self, state_dir: Path):
        self.state_dir = state_dir
        self.calls: list[tuple[str, Any]] = []
        self.guard = threading.Lock()
        self.can_approve = True
        self.block_all: threading.Event | None = None
        self.block_stock: threading.Event | None = None
        self.entered_all, self.entered_stock = threading.Event(), threading.Event()
        self.fail_all = False
        self.mode_error: Exception | None = None

    def _note(self, name: str, arg: Any = None) -> None:
        with self.guard:
            self.calls.append((name, arg))

    def count(self, name: str) -> int:
        with self.guard:
            return sum(1 for n, _ in self.calls if n == name)

    def write_all(self, now: Any = None) -> list[str]:
        self._note("all")
        self.entered_all.set()
        if self.block_all is not None:
            assert self.block_all.wait(10)
        if self.fail_all:
            raise RuntimeError(SECRET_TEXT)
        return []

    def write_mode(self, now: Any = None) -> dict[str, Any]:
        self._note("mode")
        if self.mode_error:
            raise self.mode_error
        return {"badge": "approve", "can_approve": self.can_approve and killswitch.status(self.state_dir) is None}

    def write_offers(self, now: Any = None) -> dict[str, Any]:
        self._note("offers")
        return {"on": True}

    def write_screen(self, universe: str, now: Any = None) -> dict[str, Any]:
        self._note("screen", universe)
        return {"universe": universe}

    def write_stock(self, symbol: str, now: Any = None) -> dict[str, Any]:
        self._note("stock", symbol)
        self.entered_stock.set()
        if self.block_stock is not None:
            assert self.block_stock.wait(10)
        if symbol == "BADCODE":
            raise ValueError("not a share code")
        if symbol == "BOOM":
            raise RuntimeError(SECRET_TEXT)
        folder = app_feed.app_dir(self.state_dir) / "stocks"
        folder.mkdir(parents=True, exist_ok=True)
        (folder / f"{symbol}.json").write_text(json.dumps({"symbol": symbol}))
        return {"symbol": symbol}


class Engage:
    """A recording stand-in for ``killswitch.engage`` (as the bridge calls it: keyword arguments only)."""

    def __init__(self, state_dir: Path, order: list[str]):
        self.state_dir, self.order = state_dir, order
        self.calls: list[dict[str, Any]] = []
        self.mode = "ok"              # ok | ok_without_file | raise_after_halt | raise_before_halt | system_exit_after_halt
        self.report: dict[str, Any] | None = None

    @staticmethod
    def clean_report(by: str, already: bool = False) -> dict[str, Any]:
        return {"halted_at": "2026-12-14T09:00:00+05:30", "by": by, "already": already,
                "watch": "a separate watch service idles from its next tick", "orders_cancelled": [], "orders_failed": [],
                "orders_other": [], "gtts": [], "gtts_cancelled": [], "gtts_failed": [], "gtts_other": [],
                "groww": "live orders are off: no agent order can be open at Groww, nothing to cancel",
                "token": "no cached Groww token", "alerted": []}

    def __call__(self, **kw: Any) -> dict[str, Any]:
        self.calls.append(dict(kw))
        self.order.append("engage")
        if self.mode == "raise_before_halt":
            raise OSError(f"disk full at {self.state_dir}/HALT {SECRET_TEXT}")
        prev = killswitch.status(self.state_dir)
        if prev is None and self.mode != "ok_without_file":
            halt_file(self.state_dir, kw["by"])
        if self.mode == "raise_after_halt":
            raise RuntimeError(SECRET_TEXT)
        if self.mode == "system_exit_after_halt":
            raise SystemExit(SECRET_TEXT)
        return self.report if self.report is not None else self.clean_report(kw["by"], prev is not None)


class Notices:
    """A fake notifier: records (subject, body); ``wait(n)`` blocks until n messages arrived (they are sent from a thread)."""

    def __init__(self) -> None:
        self.sent: list[tuple[str, str]] = []
        self.error: Exception | None = None
        self._cv = threading.Condition()

    def __call__(self, subject: str, body: str) -> None:
        with self._cv:
            self.sent.append((subject, body))
            self._cv.notify_all()
        if self.error is not None:
            raise self.error

    def wait(self, n: int = 1, timeout: float = 5.0) -> bool:
        with self._cv:
            return self._cv.wait_for(lambda: len(self.sent) >= n, timeout)


class Rig(app_bridge.Bridge):
    """The bridge with its fakes within reach (the plan's tests read ``b.approvals``, ``b.engaged`` and ``b.now()``)."""
    approvals: FakeApprovals
    views_fake: FakeViews
    engage_fake: Engage
    clock_fake: Clock
    state_dir: Path
    notices: Notices

    @property
    def engaged(self) -> list[dict[str, Any]]:
        return [{"by": c["by"], "cancel_gtt": c["cancel_gtt"]} for c in self.engage_fake.calls]


@pytest.fixture
def keys():
    return {"pixel": _key(), "other": _key()}


@pytest.fixture
def key(keys):
    return keys["pixel"][0]


@pytest.fixture
def other_key(keys):
    return keys["other"][0]


@pytest.fixture
def make_bridge(settings, keys):
    """``make(**options)`` builds a bridge on the settings' state folder, with the devices ``pixel`` and ``other`` (paired),
    and ``nokey`` (added, pairing window open, no key). Every bridge made is closed afterwards."""
    state = settings.state_dir
    state.mkdir(parents=True, exist_ok=True)
    made: list[Rig] = []
    first = {"done": False}

    def make(*, approvals: bool = True, clock: Clock | None = None, order: list[str] | None = None,
             shutdown_wait_s: float | None = None, env_path: Path | None = None, stat_fn: Any = None,
             notify_fn: Any = None) -> Rig:
        clock = clock or Clock()
        if not first["done"]:
            first["done"] = True
            for name in ("pixel", "other", "nokey"):
                app_auth.add_device(state, name, T0)
            for name in ("pixel", "other"):
                assert app_auth.set_pubkey(state, name, keys[name][1], T0) == "stored"
                assert app_auth.confirm_key(state, name, app_keys.fingerprint(keys[name][1]), app_keys.fingerprint) == "confirmed"
        order = [] if order is None else order
        notices = Notices()
        fake = FakeApprovals(state, order)
        views, engage = FakeViews(state), Engage(state, order)
        b = Rig(settings, views, approvals_fn=(lambda: fake) if approvals else (lambda: None), engage_fn=engage, clock=clock,
                monotonic=lambda: clock.t.timestamp(), shutdown_wait_s=shutdown_wait_s,
                env_path=env_path, **({"stat_fn": stat_fn} if stat_fn else {}), notify_fn=notify_fn or notices)
        b.notices = notices
        b.approvals, b.views_fake, b.engage_fake, b.clock_fake, b.state_dir = fake, views, engage, clock, state
        made.append(b)
        return b
    yield make
    for b in made:
        b.close()


@pytest.fixture
def b(make_bridge):
    return make_bridge()


@pytest.fixture
def b_off(make_bridge):
    return make_bridge(approvals=False)


def run_tick(b: Rig) -> int:
    """One tick, then wait for the engine thread to finish what the tick handed it (the views worker is not waited for)."""
    n = b.tick()
    assert b.drain(10, which="engine")
    return n


def put(b: Rig, kind: str, args: dict[str, Any] | None = None, *, device: str = "pixel") -> str:
    """Writes a real request file, stamped with the bridge's clock, as the actions process would."""
    r = app_requests.new_request(kind, device, args or {}, b.now())
    app_requests.write_request(b.state_dir, r)
    return r["id"]


def result(b: Rig, rid: str) -> dict[str, Any]:
    out = app_requests.load_result(b.state_dir, rid)
    assert out is not None, "no result was written"
    return out


def review_code(b: Rig, offer: str = OFFER, device: str = "pixel") -> str:
    r = b.handle(req("review", {"offer": offer}, device=device, at=b.now()))
    assert r["ok"] is True and "code" in r, r
    return r["code"]


def approve_req(b: Rig, key, code: str, offer: str = OFFER, device: str = "pixel") -> dict[str, Any]:
    at = iso(b.now())
    return req("approve", {"offer": offer, "code": code, "at": at, "sig": _sign(key, offer, code, at)}, device=device, at=b.now())


# -- stop -----------------------------------------------------------------------------------------------------------
def test_stop_engages_once_with_the_device_named(b):
    r = b.handle(req("stop", {"cancel_gtt": True}))
    assert r["ok"] and b.engaged == [{"by": "phone:pixel", "cancel_gtt": True}]
    assert r["kind"] == "stop" and r["device"] == "pixel" and r["halt"] == {"at": "2026-12-14T09:00:00+05:30", "by": "phone:pixel"}
    assert "Trading HALTED" in r["summary"] and isinstance(r["done_at"], str) and r["done_at"].endswith("+05:30")
    assert killswitch.status(b.state_dir)["by"] == "phone:pixel"


@pytest.mark.parametrize("args,expected", [({"cancel_gtt": False}, False), ({}, False), ({"cancel_gtt": "yes"}, False),
                                           ({"cancel_gtt": 1}, False), ({"cancel_gtt": True}, True)])
def test_cancel_gtt_is_only_ever_a_real_true(b, args, expected):
    b.handle(req("stop", args))
    assert b.engaged == [{"by": "phone:pixel", "cancel_gtt": expected}]


def test_stop_works_when_already_halted_and_says_so(b):
    halt_file(b.state_dir, "terminal")
    r = b.handle(req("stop", {"cancel_gtt": False}))
    assert r["ok"] is True and r["already"] is True and len(b.engaged) == 1
    assert r["halt"]["by"] == "terminal"                      # the first stop keeps its name, as the engine does


def test_a_stop_that_fails_after_the_halt_file_is_written_still_says_stopped_and_that_orders_may_remain(b):
    for mode in ("raise_after_halt", "system_exit_after_halt"):
        b.engage_fake.mode = mode
        killswitch.path(b.state_dir).unlink(missing_ok=True)
        r = b.handle(req("stop", {"cancel_gtt": False}))
        assert r["ok"] is True and r["halt"]["by"] == "phone:pixel"
        assert "stopped" in r["summary"].lower() and "open orders may remain" in r["summary"].lower()
        assert "Groww app" in r["summary"] and SECRET_TEXT not in json.dumps(r)


def test_a_stop_that_fails_before_the_halt_file_exists_never_says_stopped(b):
    b.engage_fake.mode = "raise_before_halt"
    r = b.handle(req("stop", {"cancel_gtt": False}))
    assert r["ok"] is False and "halt" not in r and "summary" not in r
    assert r["refused"] == "Trading could not be stopped from here. Run python -m trading_agent kill-switch on the server."
    assert not killswitch.path(b.state_dir).exists() and SECRET_TEXT not in json.dumps(r) and str(b.state_dir) not in json.dumps(r)


def test_a_stop_whose_engage_reports_success_but_leaves_no_halt_file_is_not_called_stopped(b):
    b.engage_fake.mode = "ok_without_file"
    r = b.handle(req("stop", {"cancel_gtt": False}))
    assert r["ok"] is False and "halt" not in r and "summary" not in r


def test_the_stop_summary_has_no_exception_text_path_id_or_secret(b):
    nasty = f"RuntimeError: {SECRET_TEXT} at /home/idev/state/groww_token.json via https://api.example.org/x FAKEKEY-abc"
    rep = Engage.clean_report("phone:pixel")
    rep.update(groww=f"could not reach Groww ({nasty}): CHECK THE GROWW APP FOR OPEN ORDERS",
               watch=f"could not stop this process's watch ({nasty})",
               token="could not delete the cached token ([Errno 13] Permission denied: '/home/idev/state/groww_token.json')",
               orders_cancelled=["BUY 3 SAMPLEA (id GMK1111111111, ref TA-abc)"],
               orders_failed=[f"SELL 1 SAMPLEB (id GMK2222222222, ref VT-def): {nasty}"],
               orders_other=["BUY 9 SAMPLEC (id GMK3333333333, ref none)"],
               gtts=["SAMPLEA qty 3 trigger 9.5 (id GTT44444)"], gtts_failed=[f"SAMPLEA qty 3 trigger 9.5 (id GTT44444): {nasty}"],
               gtts_error=f"could not list GTTs ({nasty})", gtts_state_error=f"GTT records not updated ({nasty}); the next GTT sync")
    b.engage_fake.report = rep
    r = b.handle(req("stop", {"cancel_gtt": True}))
    text = json.dumps(r)
    for bad in (SECRET_TEXT, "/home/idev", "api.example.org", "FAKEKEY", "GMK1111111111", "GMK2222222222", "GMK3333333333",
                "GTT44444", "Errno", "RuntimeError", "Permission denied"):
        assert bad not in text, bad
    assert r["ok"] is True and "Trading HALTED" in r["summary"] and "GROWW APP" in r["summary"].upper()
    assert "SAMPLEA" in r["summary"] and len(r["summary"]) <= 4000


def test_a_stop_is_never_refused_for_age_of_the_phone_clock_or_missing_approvals(b_off):
    r = b_off.handle(req("stop", {"cancel_gtt": False}))
    assert r["ok"] is True and len(b_off.engaged) == 1                   # stop does not need approvals, a key or a code


# -- review ---------------------------------------------------------------------------------------------------------
def test_review_returns_a_code_then_approve_with_a_good_signature_places_once(b, key):
    code = b.handle(req("review", {"offer": OFFER}))["code"]
    at = iso(b.now())
    r = b.handle(req("approve", {"offer": OFFER, "code": code, "at": at, "sig": _sign(key, OFFER, code, at)}))
    assert r["ok"] and b.approvals.approved == [(OFFER, "phone")]
    assert r["offer"]["id"] == OFFER and r["offer"]["status"] == "done" and r["kind"] == "approve"
    again = b.handle(req("approve", {"offer": OFFER, "code": code, "at": at, "sig": _sign(key, OFFER, code, at)}))
    assert refused(again, REVIEW_AGAIN) and len(b.approvals.approved) == 1


def test_the_review_result_carries_the_figures_and_a_code(b):
    r = b.handle(req("review", {"offer": OFFER}))
    assert r["ok"] is True and r["kind"] == "review" and r["device"] == "pixel" and r["code_expires_in"] == app_bridge.CODE_TTL_S == 120
    assert r["price"] == 10.5 and r["cash"] == 5000.0 and r["offer"]["id"] == OFFER and r["offer"]["code"] == "A1B2"
    assert r["checks"] == [{"name": "price", "ok": True, "text": "10.50 now against 10.40 in the offer (0.96% moved)"}]
    assert r["budget"] == {"budget": 100000.0, "max_order_pct": 20.0, "max_order": 20000.0, "pending_raise": None}
    assert re.fullmatch(r"[A-Za-z0-9_-]{32}", r["code"]) and "|" not in r["code"]
    for private in ('"order"', '"history"', '"nonce"', "groww_order_id", "GMK1234567890"):
        assert private not in json.dumps(r), private
    assert b.approvals.calls == [("review", OFFER)]


def test_a_failed_check_is_still_a_review_but_says_not_ok(b):
    b.approvals.review_checks = [("price", False, "the price moved 2.0% (limit 1%): ask for a new offer")]
    r = b.handle(req("review", {"offer": OFFER}))
    assert r["ok"] is False and r["checks"][0]["ok"] is False and "refused" not in r


def test_check_texts_from_the_engine_are_cleaned(b):
    b.approvals.review_checks = [("halt", False, "HALT is set (by /home/idev/x) token=abc123 from api.groww.in")]
    text = json.dumps(b.handle(req("review", {"offer": OFFER})))
    for bad in ("/home/idev", "abc123", "api.groww.in"):
        assert bad not in text


@pytest.mark.parametrize("why", ["no_key", "mode_cannot_approve", "mode_unreadable", "mode_not_exactly_true", "bad_stored_key"])
def test_a_device_that_cannot_approve_gets_the_review_but_no_code(b, why):
    device = "pixel"
    if why == "no_key":
        device = "nokey"
    elif why == "mode_cannot_approve":
        b.views_fake.can_approve = False
    elif why == "mode_unreadable":
        b.views_fake.mode_error = RuntimeError(SECRET_TEXT)
    elif why == "mode_not_exactly_true":
        b.views_fake.write_mode = lambda now=None: {"can_approve": "yes"}      # type: ignore[method-assign]
    elif why == "bad_stored_key":
        with app_auth._locked(b.state_dir):
            rows = app_auth._load(b.state_dir, strict=True)
            next(r for r in rows if r["name"] == "pixel")["pubkey"] = "AAAA"
            app_auth._save(b.state_dir, rows)
    r = b.handle(req("review", {"offer": OFFER}, device=device))
    assert r["ok"] is True and "code" not in r and "code_expires_in" not in r and r["offer"]["id"] == OFFER
    assert b.approvals.calls == [("review", OFFER)]


def test_a_device_without_a_key_gets_no_code_and_cannot_approve(b, key):
    assert "code" not in b.handle(req("review", {"offer": OFFER}, device="nokey"))
    r = b.handle(req("approve", {"offer": OFFER, "code": "x" * 32, "at": iso(b.now()), "sig": "AAAA"}, device="nokey"))
    assert refused(r, NO_KEY) and b.approvals.approved == [] and ("approve", OFFER) not in b.approvals.calls


def test_a_review_the_engine_refuses_passes_its_sentence_and_makes_no_code(b):
    r = b.handle(req("review", {"offer": "ffffffffffff"}))
    assert refused(r, "No such offer.") and "code" not in r


def test_a_new_review_replaces_the_old_code_for_that_device_and_offer(b, key):
    first = review_code(b)
    second = review_code(b)
    assert first != second
    assert refused(b.handle(approve_req(b, key, first)), REVIEW_AGAIN) and b.approvals.approved == []
    assert b.handle(approve_req(b, key, second))["ok"] is True


def test_two_devices_reviewing_the_same_offer_each_hold_a_code(b, key, other_key):
    mine, theirs = review_code(b), review_code(b, device="other")
    assert mine != theirs
    assert b.handle(approve_req(b, other_key, theirs, device="other"))["ok"] is True
    assert refused(b.handle(approve_req(b, key, mine)), "This offer is already done.")      # the engine's own sentence


def test_at_most_twenty_codes_are_live_and_the_oldest_goes_first(b, key):
    ids = [f"{i:012x}" for i in range(1, 26)]
    for i in ids:
        b.approvals.offers[i] = FakeApprovals._offer(i)
    codes = {i: review_code(b, i) for i in ids}
    assert refused(b.handle(approve_req(b, key, codes[ids[0]], ids[0])), REVIEW_AGAIN)          # dropped (the first five went)
    assert refused(b.handle(approve_req(b, key, codes[ids[4]], ids[4])), REVIEW_AGAIN)
    assert b.handle(approve_req(b, key, codes[ids[-1]], ids[-1]))["ok"] is True                 # the newest still works
    assert b.handle(approve_req(b, key, codes[ids[5]], ids[5]))["ok"] is True                   # and the 20th newest


def test_the_code_lives_for_120_seconds(b, key):
    code = review_code(b)
    b.clock_fake.advance(119)
    assert b.handle(approve_req(b, key, code))["ok"] is True
    code2 = review_code(b, OTHER_OFFER)
    b.clock_fake.advance(120)
    assert refused(b.handle(approve_req(b, key, code2, OTHER_OFFER)), REVIEW_AGAIN)


# -- approve --------------------------------------------------------------------------------------------------------
@pytest.mark.parametrize("change", ["other_offer", "other_device", "expired_code", "no_code", "bad_sig", "old_at", "future_at",
                                    "other_key"])
def test_approve_is_refused_and_nothing_is_placed(b, key, other_key, change):
    code = review_code(b)
    offer, device, signer, sig_for = OFFER, "pixel", key, (OFFER, code)
    if change == "expired_code":
        b.clock_fake.advance(121)
    at = iso(b.now())
    if change == "other_offer":
        offer = OTHER_OFFER
        sig_for = (offer, code)
    elif change == "other_device":
        device, signer = "other", other_key
    elif change == "no_code":
        code = "no-such-code"
        sig_for = (OFFER, code)
    elif change == "bad_sig":
        sig_for = (OFFER, "a-different-code")
    elif change == "old_at":
        at = iso(b.now() - timedelta(seconds=app_bridge.SIG_SKEW_S + 1))
    elif change == "future_at":
        at = iso(b.now() + timedelta(seconds=app_bridge.SIG_SKEW_S + 1))
    elif change == "other_key":
        signer = other_key
    r = b.handle(req("approve", {"offer": offer, "code": code, "at": at, "sig": _sign(signer, sig_for[0], sig_for[1], at)},
                     device=device))
    expected = REVIEW_AGAIN if change in ("other_offer", "other_device", "expired_code", "no_code") else UNVERIFIED
    assert refused(r, expected), r
    assert b.approvals.approved == [] and not [c for c in b.approvals.calls if c[0] == "approve"]


def test_a_failed_attempt_still_uses_up_the_code(b, key, other_key):
    code = review_code(b)
    at = iso(b.now())
    bad = req("approve", {"offer": OFFER, "code": code, "at": at, "sig": _sign(other_key, OFFER, code, at)})
    assert refused(b.handle(bad), UNVERIFIED)
    assert refused(b.handle(approve_req(b, key, code)), REVIEW_AGAIN)          # a right signature now needs a new review
    assert b.approvals.approved == []


def test_the_code_is_used_up_even_when_the_engine_refuses(b, key):
    code = review_code(b)
    b.approvals.offers[OFFER]["status"] = "expired"
    r = b.handle(approve_req(b, key, code))
    assert refused(r, "This offer is already expired.")
    b.approvals.offers[OFFER]["status"] = "pending"
    assert refused(b.handle(approve_req(b, key, code)), REVIEW_AGAIN) and b.approvals.approved == []


def test_the_second_form_of_a_signature_cannot_approve_again(b, key):
    """ECDSA has two valid signatures for one message (s and n-s): replay protection is the one-use code, not the bytes."""
    code = review_code(b)
    at = iso(b.now())
    sig = base64.b64decode(_sign(key, OFFER, code, at))
    r_, s_ = utils.decode_dss_signature(sig)
    twin = _b64(utils.encode_dss_signature(r_, P256_ORDER - s_))
    assert app_keys.verify_approval(app_auth.pubkey_of(b.state_dir, "pixel"), OFFER, code, at, twin, **SIGNED) is True   # a real second form
    assert b.handle(req("approve", {"offer": OFFER, "code": code, "at": at, "sig": _b64(sig)}))["ok"] is True
    second = req("approve", {"offer": OFFER, "code": code, "at": at, "sig": twin})
    assert refused(b.handle(second), REVIEW_AGAIN) and b.approvals.approved == [(OFFER, "phone")]


@pytest.mark.parametrize("drop,expected", [("code", REVIEW_AGAIN), ("sig", UNVERIFIED), ("at", UNVERIFIED), ("offer", REVIEW_AGAIN)])
def test_an_approve_with_a_missing_field_is_refused(b, key, drop, expected):
    r = approve_req(b, key, review_code(b))
    del r["args"][drop]
    out = b.handle(r)
    assert refused(out, expected) and b.approvals.approved == []


@pytest.mark.parametrize("field", ["code", "sig", "at", "offer"])
@pytest.mark.parametrize("value", [5, None, ["x"], True, {"a": 1}])
def test_an_approve_with_a_field_of_the_wrong_type_is_refused(b, key, field, value):
    r = approve_req(b, key, review_code(b))
    r["args"][field] = value
    out = b.handle(r)
    assert out["ok"] is False and out["refused"] in (REVIEW_AGAIN, UNVERIFIED) and b.approvals.approved == []


@pytest.mark.parametrize("at", ["not a time", "2026-12-14T04:30:00", "2026-12-14", "2026-12-14T10:00:00+05:30", "", "20261214T043000Z"])
def test_a_phone_time_that_is_not_a_utc_time_is_not_verified(b, key, at):
    code = review_code(b)
    out = b.handle(req("approve", {"offer": OFFER, "code": code, "at": at, "sig": _sign(key, OFFER, code, at) if at else "x"}))
    assert refused(out, UNVERIFIED) and b.approvals.approved == []


def test_the_phone_time_may_be_written_with_z_or_plus_zero(b, key):
    code = review_code(b)
    at = b.now().replace(microsecond=0).isoformat()          # ...+00:00
    out = b.handle(req("approve", {"offer": OFFER, "code": code, "at": at, "sig": _sign(key, OFFER, code, at)}))
    assert out["ok"] is True


def test_the_skew_rule_uses_the_bridge_clock_not_the_requests_stamp(b, key):
    """The actions process stamps the request; the phone's own time is only checked to be within five minutes of ours."""
    code = review_code(b)
    at = iso(b.now() + timedelta(seconds=app_bridge.SIG_SKEW_S))
    out = b.handle(req("approve", {"offer": OFFER, "code": code, "at": at, "sig": _sign(key, OFFER, code, at)},
                       at=b.now() - timedelta(seconds=50)))         # the request's own stamp is 50 s old: still fine
    assert out["ok"] is True


def test_engine_refusals_pass_through(b, key):
    code = review_code(b)
    b.approvals.approve_error = Refused("The price moved more than 1%.")
    assert refused(b.handle(approve_req(b, key, code)), "The price moved more than 1%.")


def test_an_unexpected_error_in_the_engine_is_a_plain_refusal_with_no_text_from_it(b, key, caplog):
    code = review_code(b)
    b.approvals.approve_error = RuntimeError(f"{SECRET_TEXT} /home/idev/x")
    with caplog.at_level("DEBUG"):
        out = b.handle(approve_req(b, key, code))
    assert refused(out, COULD_NOT) and SECRET_TEXT not in json.dumps(out) and SECRET_TEXT not in caplog.text
    assert "RuntimeError" in caplog.text


def test_a_failed_order_is_not_reported_as_a_success(b, key):
    code = review_code(b)
    real = b.approvals.approve

    def failing(oid, via):
        o = real(oid, via)
        o.update(status="failed", error=f"RuntimeError: {SECRET_TEXT} at /home/idev/x")
        return o
    b.approvals.approve = failing                       # type: ignore[method-assign]
    out = b.handle(approve_req(b, key, code))
    assert out["ok"] is False and "Groww app" in out["refused"] and out["offer"]["status"] == "failed"
    assert SECRET_TEXT not in json.dumps(out) and "/home/idev" not in json.dumps(out)


def test_an_order_whose_outcome_is_not_known_is_neither_a_success_nor_a_failure(b, key):
    """The engine's offer is 'unknown': the order may have reached Groww. The phone is never told ok:true (placed) and never
    'did not go through' (not placed): it gets the engine's own 'not known' sentence."""
    code = review_code(b)
    real = b.approvals.approve

    def unknown(oid, via):
        o = real(oid, via)
        o.update(status="unknown", error="The order may have reached Groww (ReadTimeout). Reference AP-ABCDEF123456.")
        return o
    b.approvals.approve = unknown                        # type: ignore[method-assign]
    out = b.handle(approve_req(b, key, code))
    assert out["ok"] is False and out["unknown"] == app_bridge.ORDER_UNKNOWN and "refused" not in out
    assert out["offer"]["status"] == "unknown"
    assert app_bridge.ORDER_FAILED not in json.dumps(out) and "NOT placed" not in json.dumps(out)


def test_a_restart_forgets_codes(b, key, make_bridge):
    code = review_code(b)
    b2 = make_bridge(clock=b.clock_fake)
    assert refused(b2.handle(approve_req(b2, key, code)), REVIEW_AGAIN)
    assert b2.approvals.approved == [] and b.approvals.approved == []


def test_approvals_off(b_off, key):
    assert refused(b_off.handle(req("review", {"offer": OFFER})), OFF)
    assert refused(b_off.handle(req("approve", {"offer": OFFER, "code": "c", "at": iso(b_off.now()), "sig": "s"})), OFF)
    assert refused(b_off.handle(req("reject", {"offer": OFFER})), OFF)


def test_approve_does_not_even_look_at_the_code_when_approvals_are_off_or_there_is_no_key(b_off, b, key):
    code = review_code(b)
    out = b_off.handle(approve_req(b_off, key, code))
    assert refused(out, OFF)
    assert not b_off.approvals.calls


# -- reject ---------------------------------------------------------------------------------------------------------
def test_reject_needs_no_code_and_no_key(b):
    r = b.handle(req("reject", {"offer": OFFER}, device="nokey"))
    assert r["ok"] is True and r["offer"]["status"] == "rejected" and b.approvals.rejected == [(OFFER, "phone")]


def test_a_reject_the_engine_refuses_passes_its_sentence(b):
    b.approvals.offers[OFFER]["status"] = "done"
    assert refused(b.handle(req("reject", {"offer": OFFER})), "This offer is already done.")
    assert refused(b.handle(req("reject", {"offer": "ffffffffffff"})), "No such offer.")


# -- the common rules ------------------------------------------------------------------------------------------------
@pytest.mark.parametrize("kind,args", [("review", {"offer": OFFER}), ("approve", {"offer": OFFER}),
                                       ("reject", {"offer": OFFER}), ("pair", {"pubkey": "x"}), ("lookup", {"symbol": "SAMPLEA"})])
def test_expired_requests_are_answered_not_run(b, kind, args):
    r = b.handle(req(kind, args, expired=True, at=b.now() - timedelta(seconds=61)))
    assert refused(r, TOO_OLD) and r["kind"] == kind
    assert b.engaged == [] and b.approvals.calls == [] and b.views_fake.calls == []
    assert app_auth.pubkey_of(b.state_dir, "nokey") is None


def test_the_order_of_the_common_checks(b):
    gone = req("reject", {"offer": OFFER}, device="nobody", expired=True)
    assert refused(b.handle(gone), TOO_OLD)                              # expired first
    seen = req("stop", {"cancel_gtt": False}, device="nobody")
    assert refused(b.handle(seen), UNKNOWN)                              # then an unregistered device
    ok = req("reject", {"offer": OFFER})
    assert b.handle(ok)["ok"] is True
    assert refused(b.handle(ok), UNKNOWN)                                # an id seen before


def test_a_request_id_is_handled_once(b):
    r = req("stop", {"cancel_gtt": False})
    assert b.handle(r)["ok"] is True
    assert refused(b.handle(r), UNKNOWN) and len(b.engaged) == 1


@pytest.mark.parametrize("kind,args", [("stop", {"cancel_gtt": True}), ("review", {"offer": OFFER}), ("approve", {"offer": OFFER}),
                                       ("reject", {"offer": OFFER}), ("pair", {"pubkey": "x"}), ("lookup", {"symbol": "SAMPLEA"})])
def test_a_device_that_is_no_longer_registered_is_unknown(b, kind, args):
    app_auth.revoke(b.state_dir, "pixel")
    r = b.handle(req(kind, args))
    assert refused(r, UNKNOWN)
    assert b.engaged == [] and b.approvals.calls == [] and b.views_fake.calls == []


def test_a_revoked_device_loses_a_code_it_already_holds(b, key):
    code = review_code(b)
    app_auth.revoke(b.state_dir, "pixel")
    assert refused(b.handle(approve_req(b, key, code)), UNKNOWN) and b.approvals.approved == []


def test_a_request_of_an_unknown_kind_is_refused(b):
    assert refused(b.handle(req("stop", {"cancel_gtt": True}) | {"kind": "release"}), UNKNOWN)
    assert b.engaged == []


# -- pair -----------------------------------------------------------------------------------------------------------
def test_pair_stores_a_valid_key_and_reports_the_fingerprint(b, keys):
    _, pub = _key()
    r = b.handle(req("pair", {"pubkey": pub}, device="nokey"))
    assert r["ok"] is True and r["fingerprint"] == app_keys.fingerprint(pub) and r["kind"] == "pair"
    assert app_auth.pubkey_of(b.state_dir, "nokey") == pub
    assert pub not in json.dumps(r)


def test_pair_refuses_a_non_p256_key_and_garbage(b):
    other = ec.generate_private_key(ec.SECP384R1()).public_key().public_bytes(
        serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
    for bad in (_b64(other), "AAAA", "not base64!", "", 5, None):
        assert refused(b.handle(req("pair", {"pubkey": bad}, device="nokey")), "That key is not valid."), bad
    assert app_auth.pubkey_of(b.state_dir, "nokey") is None


def test_pair_twice_is_refused_and_keeps_the_first_key(b):
    _, first = _key()
    _, second = _key()
    assert b.handle(req("pair", {"pubkey": first}, device="nokey"))["ok"]
    assert refused(b.handle(req("pair", {"pubkey": second}, device="nokey")), "This phone is already paired.")
    assert app_auth.pubkey_of(b.state_dir, "nokey") == first


def test_pair_after_the_window_is_refused_with_the_way_to_reopen_it(b):
    b.clock_fake.advance(app_auth.PAIR_WINDOW_S + 1)
    _, pub = _key()
    r = b.handle(req("pair", {"pubkey": pub}, device="nokey", at=b.now()))
    assert refused(r, "The pairing time has passed. Run app-device pair-again on the server.")
    assert app_auth.pubkey_of(b.state_dir, "nokey") is None


def confirm(b, name, pub):
    assert app_auth.confirm_key(b.state_dir, name, app_keys.fingerprint(pub), app_keys.fingerprint) == "confirmed"


def test_a_paired_key_then_works_for_approving_once_the_owner_has_confirmed_it(b):
    k, pub = _key()
    assert b.handle(req("pair", {"pubkey": pub}, device="nokey"))["ok"]
    confirm(b, "nokey", pub)
    code = review_code(b, device="nokey")
    assert b.handle(approve_req(b, k, code, device="nokey"))["ok"] is True


# -- lookup ---------------------------------------------------------------------------------------------------------
def test_lookup_writes_the_stock_file(b):
    r = b.handle(req("lookup", {"symbol": "SAMPLEA"}))
    assert r["ok"] is True and r["symbol"] == "SAMPLEA" and r["kind"] == "lookup"
    assert (app_feed.app_dir(b.state_dir) / "stocks" / "SAMPLEA.json").exists() and b.views_fake.calls.count(("stock", "SAMPLEA")) == 1


def test_a_screen_lookup_asks_for_one_fixed_universe_and_shares_the_lookup_limit(b):
    r = b.handle(req("lookup", {"screen": "NIFTY50"}))
    assert r["ok"] is True and r["screen"] == "NIFTY50" and "symbol" not in r
    assert b.views_fake.calls.count(("screen", "NIFTY50")) == 1 and b.views_fake.count("stock") == 0
    for bad in ("SAMPLEA", "nifty50", "../x", "", 5, ["NIFTY50"], {"a": 1}):
        assert refused(b.handle(req("lookup", {"screen": bad})), NOT_A_SHARE), bad
        assert refused(b.handle(req("lookup", {"screen": bad, "symbol": "SAMPLEA"})), NOT_A_SHARE), bad   # never falls back
    assert b.views_fake.count("screen") == 1 and b.views_fake.count("stock") == 0
    for _ in range(app_bridge.LOOKUPS_PER_WINDOW - 1):
        assert b.handle(req("lookup", {"screen": "HOLDINGS"}))["ok"] is True
    assert refused(b.handle(req("lookup", {"screen": "HOLDINGS"})), "Too many look-ups. Try again in a few minutes.")


@pytest.mark.parametrize("symbol", ["sample", "A B", "../x", "X" * 21, "", 5, None, "É", ".A", "A/B", "A\n", ["A"]])
def test_a_symbol_that_is_not_a_share_code_is_refused_before_any_source_is_asked(b, symbol):
    assert refused(b.handle(req("lookup", {"symbol": symbol})), NOT_A_SHARE)
    assert b.views_fake.count("stock") == 0


def test_a_lookup_the_views_refuse_or_fail_on_is_a_plain_refusal(b, caplog):
    assert refused(b.handle(req("lookup", {"symbol": "BADCODE"})), NOT_A_SHARE)
    with caplog.at_level("DEBUG"):
        out = b.handle(req("lookup", {"symbol": "BOOM"}))
    assert refused(out, COULD_NOT) and SECRET_TEXT not in json.dumps(out) and SECRET_TEXT not in caplog.text


def test_twenty_lookups_in_ten_minutes_per_device(b):
    for i in range(app_bridge.LOOKUPS_PER_WINDOW):
        assert b.handle(req("lookup", {"symbol": f"SYM{i}"}))["ok"] is True
    over = b.handle(req("lookup", {"symbol": "ONEMORE"}))
    assert refused(over, "Too many look-ups. Try again in a few minutes.") and b.views_fake.count("stock") == 20
    assert b.handle(req("lookup", {"symbol": "SYMX"}, device="other"))["ok"] is True       # per device
    b.clock_fake.advance(app_bridge.LOOKUP_WINDOW_S + 1)
    assert b.handle(req("lookup", {"symbol": "ONEMORE"}, at=b.now()))["ok"] is True


def test_lookups_wait_on_the_worker_and_a_full_queue_is_refused_as_busy(b):
    gate = threading.Event()
    b.views_fake.block_stock = gate
    first = put(b, "lookup", {"symbol": "FIRST"})
    run_tick(b)
    assert b.views_fake.entered_stock.wait(10)                    # the worker is now inside the first look-up
    ids = [put(b, "lookup", {"symbol": f"Q{i}"}) for i in range(app_bridge.QUEUE_MAX + 4)]
    run_tick(b)
    busy = [i for i in ids if app_requests.load_result(b.state_dir, i) is not None]
    assert len(busy) == 4 and all(refused(result(b, i), BUSY) for i in busy)
    assert app_requests.load_result(b.state_dir, first) is None   # still waiting for its source
    gate.set()
    assert b.drain(10)
    assert result(b, first)["ok"] is True
    assert sum(1 for i in ids if result(b, i).get("ok") is True) == app_bridge.QUEUE_MAX


def test_a_lookup_that_waits_over_sixty_seconds_is_answered_busy_and_not_overwritten(b):
    gate = threading.Event()
    b.views_fake.block_stock = gate
    rid = put(b, "lookup", {"symbol": "SLOW"})
    run_tick(b)
    assert b.views_fake.entered_stock.wait(10)
    b.clock_fake.advance(app_bridge.LOOKUP_BUDGET_S - 1)
    run_tick(b)
    assert app_requests.load_result(b.state_dir, rid) is None
    b.clock_fake.advance(2)
    run_tick(b)
    assert refused(result(b, rid), BUSY)
    gate.set()
    assert b.drain(10)
    assert refused(result(b, rid), BUSY)                          # the late file does not turn it into a success


# -- tick: files, order, logging -------------------------------------------------------------------------------------
def test_tick_writes_a_result_for_every_request_with_device_kind_and_time(b):
    ids = {put(b, "reject", {"offer": OFFER}): "reject", put(b, "review", {"offer": OTHER_OFFER}): "review",
           put(b, "stop", {"cancel_gtt": False}): "stop"}
    assert run_tick(b) == 3
    for rid, kind in ids.items():
        r = result(b, rid)
        assert r["kind"] == kind and r["device"] == "pixel" and r["done_at"].endswith("+05:30") and "ok" in r
    assert run_tick(b) == 0


def test_an_expired_request_file_gets_an_answer_and_runs_nothing(b):
    rid = put(b, "reject", {"offer": OFFER})
    b.clock_fake.advance(app_requests.MAX_AGE_S + 1)
    assert run_tick(b) == 1
    assert refused(result(b, rid), TOO_OLD) and b.approvals.calls == []


def test_an_expired_stop_is_still_engaged_and_says_it_came_late(b):
    rid = put(b, "stop", {"cancel_gtt": False})
    b.clock_fake.advance(app_requests.MAX_AGE_S + 30)
    assert run_tick(b) == 1
    r = result(b, rid)
    assert r["ok"] is True and r["late"] is True and r["summary"].startswith("Stopped. This request arrived late.")
    assert len(b.engaged) == 1 and killswitch.status(b.state_dir) is not None


def test_an_expired_stop_is_still_handled_once_and_for_a_registered_device_only(b):
    r = req("stop", {"cancel_gtt": False}, expired=True)
    assert b.handle(r)["ok"] is True
    assert refused(b.handle(r), UNKNOWN) and len(b.engaged) == 1
    assert refused(b.handle(req("stop", {"cancel_gtt": False}, device="nobody", expired=True)), UNKNOWN)
    assert len(b.engaged) == 1


def test_a_stop_while_an_approval_is_in_flight_is_engaged_at_once(b, key):
    code = review_code(b)
    b.approvals.in_approve, b.approvals.hold_approve = threading.Event(), threading.Event()
    app_id = put(b, "approve", dict(approve_req(b, key, code)["args"]))
    b.tick()
    assert b.approvals.in_approve.wait(10)                            # the engine thread is now inside approve and stays there
    stop = put(b, "stop", {"cancel_gtt": False})
    assert b.tick() == 1
    r = result(b, stop)                                               # engaged and answered while the approve is still blocked
    assert r["ok"] is True and len(b.engaged) == 1 and not b.approvals.hold_approve.is_set()
    assert app_requests.load_result(b.state_dir, app_id) is None
    b.approvals.hold_approve.set()
    assert b.drain(10, which="engine")


def test_a_stop_that_waited_behind_a_slow_approval_in_the_old_design_is_not_expired_now(b, key):
    """Even a Stop read 61 seconds after it was stamped (an approval ran long) is engaged, not refused."""
    code = review_code(b)
    b.approvals.in_approve, b.approvals.hold_approve = threading.Event(), threading.Event()
    put(b, "approve", dict(approve_req(b, key, code)["args"]))
    b.tick()
    assert b.approvals.in_approve.wait(10)
    stop = put(b, "stop", {"cancel_gtt": False})
    b.clock_fake.advance(app_requests.MAX_AGE_S + 5)
    b.tick()
    assert result(b, stop)["late"] is True and len(b.engaged) == 1
    b.approvals.hold_approve.set()
    assert b.drain(10, which="engine")


def test_review_approve_and_reject_run_on_the_engine_thread_not_the_tick(b, key):
    code = review_code(b)
    put(b, "approve", dict(approve_req(b, key, code)["args"]))
    run_tick(b)
    assert b.approvals.approve_threads == ["app-bridge-engine"] and b.approvals.approved == [(OFFER, "phone")]


def test_a_full_engine_queue_is_refused_as_busy(b):
    b.approvals.in_approve, b.approvals.hold_approve = threading.Event(), threading.Event()
    real_review = b.approvals.review
    gate = threading.Event()
    b.approvals.review = lambda oid: (gate.wait(10), real_review(oid))[1]            # type: ignore[method-assign]
    first = put(b, "review", {"offer": OFFER})
    b.tick()
    ids = [put(b, "review", {"offer": OFFER}) for _ in range(app_bridge.ENGINE_QUEUE_MAX + 3)]
    b.tick()
    busy = [i for i in ids if app_requests.load_result(b.state_dir, i) is not None]
    assert 2 <= len(busy) <= 4 and all(refused(result(b, i), BUSY) for i in busy)
    gate.set()
    assert b.drain(10, which="engine") and result(b, first)["ok"] is True


def test_an_exception_on_the_engine_thread_does_not_kill_it(b):
    b.approvals.review = lambda oid: (_ for _ in ()).throw(RuntimeError(SECRET_TEXT))    # type: ignore[method-assign]
    bad = put(b, "review", {"offer": OFFER})
    run_tick(b)
    assert refused(result(b, bad), COULD_NOT) and SECRET_TEXT not in json.dumps(result(b, bad))
    b.approvals.review = FakeApprovals.review.__get__(b.approvals)                    # type: ignore[method-assign]
    good = put(b, "review", {"offer": OFFER})
    run_tick(b)
    assert result(b, good)["ok"] is True


def test_closing_joins_both_threads(make_bridge):
    b = make_bridge()
    rid = put(b, "review", {"offer": OFFER})
    b.tick()
    b.refresh_all()
    assert b.drain(10)
    workers = [b._worker, b._eworker]
    assert all(w is not None and w.is_alive() for w in workers)
    b.close()
    assert not any(w.is_alive() for w in workers if w) and b._worker is None and b._eworker is None
    assert app_requests.load_result(b.state_dir, rid) is not None


def test_a_stop_is_handled_before_everything_else_in_the_same_tick(make_bridge):
    order: list[str] = []
    b = make_bridge(order=order)
    put(b, "reject", {"offer": OFFER})
    put(b, "review", {"offer": OTHER_OFFER})
    put(b, "lookup", {"symbol": "SAMPLEA"})
    put(b, "stop", {"cancel_gtt": False})
    run_tick(b)
    assert order[0] == "engage" and sorted(order[1:]) == ["reject", "review"]


def test_the_same_request_file_written_again_is_not_run_and_does_not_replace_the_answer(b):
    r = app_requests.new_request("reject", "pixel", {"offer": OFFER}, b.now())
    app_requests.write_request(b.state_dir, r)
    run_tick(b)
    first = (app_requests.RESULTS_DIR, json.dumps(result(b, r["id"]), sort_keys=True))
    b.approvals.offers[OFFER]["status"] = "pending"
    app_requests.write_request(b.state_dir, r)
    assert run_tick(b) == 1
    assert b.approvals.rejected == [(OFFER, "phone")] and json.dumps(result(b, r["id"]), sort_keys=True) == first[1]


def test_two_approves_in_one_tick_place_one_order(b, key, other_key):
    mine, theirs = review_code(b), review_code(b, device="other")
    at = iso(b.now())
    a1 = app_requests.new_request("approve", "pixel", {"offer": OFFER, "code": mine, "at": at, "sig": _sign(key, OFFER, mine, at)}, b.now())
    a2 = app_requests.new_request("approve", "other", {"offer": OFFER, "code": theirs, "at": at, "sig": _sign(other_key, OFFER, theirs, at)}, b.now())
    for r in (a1, a2):
        app_requests.write_request(b.state_dir, r)
    assert run_tick(b) == 2
    assert b.approvals.approved == [(OFFER, "phone")]
    results = [result(b, a1["id"]), result(b, a2["id"])]
    assert sorted(r["ok"] for r in results) == [False, True]
    assert [r["refused"] for r in results if not r["ok"]] == ["This offer is already done."]


def test_a_double_tap_with_one_code_places_one_order(b, key):
    code = review_code(b)
    at = iso(b.now())
    body = {"offer": OFFER, "code": code, "at": at, "sig": _sign(key, OFFER, code, at)}
    ids = [put(b, "approve", body), put(b, "approve", body)]
    assert run_tick(b) == 2
    assert b.approvals.approved == [(OFFER, "phone")]
    assert sorted(result(b, i)["ok"] for i in ids) == [False, True]
    assert [result(b, i)["refused"] for i in ids if not result(b, i)["ok"]] == [REVIEW_AGAIN]


def test_an_exception_in_one_request_is_a_refusal_and_the_next_still_runs(b, caplog):
    b.engage_fake.mode = "raise_before_halt"
    stop, rej = put(b, "stop", {"cancel_gtt": False}), put(b, "reject", {"offer": OFFER})
    b.approvals.reject = lambda *a: (_ for _ in ()).throw(RuntimeError(SECRET_TEXT))          # type: ignore[method-assign]
    nxt = put(b, "review", {"offer": OTHER_OFFER})
    with caplog.at_level("DEBUG"):
        assert run_tick(b) == 3
    assert refused(result(b, rej), COULD_NOT) and result(b, nxt)["ok"] is True and result(b, stop)["ok"] is False
    blob = json.dumps([result(b, i) for i in (stop, rej, nxt)]) + caplog.text + (b.state_dir / app_bridge.LOG_FILE).read_text()
    assert SECRET_TEXT not in blob and "Traceback" not in blob and str(b.state_dir) not in json.dumps(result(b, rej))


def test_the_log_has_no_secret_and_is_private(b, key, tmp_path):
    code = review_code(b)
    at = iso(b.now())
    sig = _sign(key, OFFER, code, at)
    put(b, "approve", {"offer": OFFER, "code": code, "at": at, "sig": sig})
    put(b, "pair", {"pubkey": "AAAA"}, device="nokey")
    put(b, "reject", {"offer": OTHER_OFFER})
    run_tick(b)
    path = b.state_dir / app_bridge.LOG_FILE
    text = path.read_text()
    lines = [json.loads(x) for x in text.splitlines()]
    assert len(lines) >= 3 and app_bridge.LOG_FILE == "app_requests.jsonl" and path.parent == b.state_dir
    for ln in lines:
        assert set(ln) <= {"id", "kind", "device", "at", "done_at", "ok", "refused"} and {"id", "kind", "device", "at", "ok"} <= set(ln)
    for bad in (code, sig, "AAAA", OFFER, "pubkey", "secret", "args"):
        assert bad not in text, bad
    assert any(ln["kind"] == "pair" and ln["ok"] is False and ln["refused"] == "That key is not valid." for ln in lines)
    if os.name != "nt":
        assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert not (app_feed.app_dir(b.state_dir) / app_bridge.LOG_FILE).exists()                 # not in the phone's folder


def test_the_log_is_rotated_so_it_cannot_grow_without_end(b):
    path = b.state_dir / app_bridge.LOG_FILE
    path.write_bytes(b"x" * (app_bridge.LOG_ROTATE_BYTES + 10))
    b.handle(req("reject", {"offer": OFFER}))
    put(b, "reject", {"offer": OTHER_OFFER})
    run_tick(b)
    rotated = path.with_name(path.name + ".1")
    assert rotated.exists() and path.stat().st_size < 10_000
    assert path.stat().st_size + rotated.stat().st_size <= 5 * 1024 * 1024
    if os.name != "nt":
        assert stat.S_IMODE(path.stat().st_mode) == 0o600 and stat.S_IMODE(rotated.stat().st_mode) == 0o600


def test_a_log_that_cannot_be_written_never_stops_the_work(b):
    (b.state_dir / app_bridge.LOG_FILE).mkdir()                      # a folder where the file should be
    rid = put(b, "reject", {"offer": OFFER})
    assert run_tick(b) == 1 and result(b, rid)["ok"] is True


def test_results_never_hold_a_signature_key_secret_path_or_exception_text(b, key, tmp_path):
    k, pub = _key()
    code = review_code(b)
    at = iso(b.now())
    sig = _sign(key, OFFER, code, at)
    ids = [put(b, "approve", {"offer": OFFER, "code": code, "at": at, "sig": sig}), put(b, "pair", {"pubkey": pub}, device="nokey"),
           put(b, "lookup", {"symbol": "SAMPLEA"}), put(b, "stop", {"cancel_gtt": True}), put(b, "reject", {"offer": OTHER_OFFER})]
    run_tick(b)
    assert b.drain(10)
    blob = json.dumps([result(b, i) for i in ids])
    for bad in (sig, pub, code, str(tmp_path), "Traceback", "secret", "pubkey"):
        assert bad not in blob, bad


@pytest.mark.parametrize("error", [OSError("disk full"), ValueError("too big"), TypeError(SECRET_TEXT)])
def test_a_result_that_cannot_be_written_does_not_stop_the_next(b, monkeypatch, error, caplog):
    real = app_requests.write_result
    calls = []

    def flaky(state_dir, rid, body):
        calls.append(rid)
        if len(calls) == 1:
            raise error
        return real(state_dir, rid, body)
    monkeypatch.setattr(app_requests, "write_result", flaky)
    ids = [put(b, "reject", {"offer": OFFER}), put(b, "review", {"offer": OTHER_OFFER})]
    with caplog.at_level("DEBUG"):
        assert run_tick(b) == 2
    answered = [app_requests.load_result(b.state_dir, i) for i in ids]
    assert sum(r is not None for r in answered) >= 1 and len(calls) in (2, 3)
    assert SECRET_TEXT not in caplog.text and type(error).__name__ in caplog.text
    if not isinstance(error, OSError):                                # the phone is at least told it could not be done
        assert [r for r in answered if r is not None and r.get("refused") == COULD_NOT] or all(r is not None for r in answered)


def test_a_request_the_bridge_itself_trips_over_does_not_lose_the_rest(b, monkeypatch):
    real = b._finalise
    seen = []

    def finalise(req, body):
        seen.append(req["id"])
        if len(seen) == 1:
            raise KeyError(SECRET_TEXT)
        return real(req, body)
    monkeypatch.setattr(b, "_finalise", finalise)
    ids = [put(b, "reject", {"offer": OFFER}), put(b, "review", {"offer": OTHER_OFFER})]
    assert run_tick(b) == 2
    assert sum(app_requests.load_result(b.state_dir, i) is not None for i in ids) == 1


def test_a_stored_key_that_is_not_a_key_cannot_approve(b, key):
    code = review_code(b)
    with app_auth._locked(b.state_dir):
        rows = app_auth._load(b.state_dir, strict=True)
        next(r for r in rows if r["name"] == "pixel")["pubkey"] = "AAAA"
        app_auth._save(b.state_dir, rows)
    assert refused(b.handle(approve_req(b, key, code)), NO_KEY) and b.approvals.approved == []


# -- halted --------------------------------------------------------------------------------------------------------
def test_stop_and_reject_work_while_halted(b):
    halt_file(b.state_dir)
    r = b.handle(req("stop", {"cancel_gtt": False}))
    assert r["ok"] is True and r["already"] is True
    assert b.handle(req("reject", {"offer": OFFER}))["ok"] is True


def test_approve_while_halted_is_the_engines_refusal(b, key):
    code = review_code(b)
    halt_file(b.state_dir)
    out = b.handle(approve_req(b, key, code))
    assert out["ok"] is False and out["refused"].startswith("HALT is set") and b.approvals.approved == []


def test_no_review_code_is_made_while_halted(b):
    halt_file(b.state_dir)
    r = b.handle(req("review", {"offer": OFFER}))
    assert r["ok"] is True and "code" not in r


def test_no_request_kind_removes_the_halt_file(b, key):
    code = review_code(b)
    halt_file(b.state_dir)
    before = killswitch.path(b.state_dir).read_bytes()
    _, pub = _key()
    for kind, args, dev in (("stop", {"cancel_gtt": True}, "pixel"), ("review", {"offer": OFFER}, "pixel"),
                            ("reject", {"offer": OFFER}, "pixel"), ("pair", {"pubkey": pub}, "nokey"),
                            ("lookup", {"symbol": "SAMPLEA"}, "pixel"), ("release", {}, "pixel"), ("unhalt", {}, "pixel")):
        b.handle(req(kind, args, device=dev))
        assert killswitch.path(b.state_dir).read_bytes() == before, kind
    b.handle(approve_req(b, key, code))
    assert killswitch.path(b.state_dir).read_bytes() == before
    for _ in range(3):
        put(b, "stop", {"cancel_gtt": False})
    run_tick(b)
    assert killswitch.path(b.state_dir).read_bytes() == before


def _code_lines(path: Path) -> list[str]:
    """The module's lines that are code: no comments, and no docstring or other text in triple quotes."""
    text = re.sub(r'""".*?"""', "", path.read_text(encoding="utf-8"), flags=re.S)
    return [ln for ln in text.splitlines() if not ln.lstrip().startswith("#")]


def test_nothing_in_the_bridge_can_release_the_kill_switch():
    code = _code_lines(ROOT / "trading_agent" / "app_bridge.py")
    assert [ln for ln in code if "release" in ln.lower()] == []                  # only comments and docstrings may say it
    assert [ln for ln in code if "killswitch.path" in ln or "HALT" in ln or ".unlink(" in ln] == []
    assert sorted({m for ln in code for m in re.findall(r"killswitch\.(\w+)", ln)}) == ["engage", "reason", "status", "summary"]   # reason: the read-only halt sentence


def test_the_bridge_never_names_a_groww_entry_point_or_a_web_server():
    code = "\n".join(_code_lines(ROOT / "trading_agent" / "app_bridge.py"))
    for word in ("make_groww", "resolve_groww_token", "make_broker", "practice_broker", ".snapshot(", ".lookup(", ".broker",
                 "paper_only", ".holding(", "my_portfolio", "refresh_from_groww", "groww_test", ".candles(", "http.server",
                 "serve_forever", "make_server", "socket", "urlopen", "import requests"):
        if word == "make_groww":
            continue                         # named once, inside the wiring function, exactly as the dashboard's Stop names it
        assert word not in code, word
    assert code.count("make_groww") == 2     # the import and the one call, both inside _engage_for


# -- threads -------------------------------------------------------------------------------------------------------
def test_a_stop_is_answered_at_once_while_the_worker_is_stuck_in_a_slow_source(b):
    gate = threading.Event()
    b.views_fake.block_all = gate
    b.refresh_all()
    assert b.views_fake.entered_all.wait(10)                         # the worker is inside write_all and stays there
    rid = put(b, "stop", {"cancel_gtt": False})
    assert run_tick(b) == 1
    r = result(b, rid)                                               # written before the tick returned, worker still blocked
    assert r["ok"] is True and len(b.engaged) == 1 and not gate.is_set()
    other = put(b, "reject", {"offer": OFFER})
    run_tick(b)
    assert result(b, other)["ok"] is True
    gate.set()
    assert b.drain(10)


def test_mode_and_offer_refreshes_after_requests_are_coalesced_on_the_worker(b):
    gate = threading.Event()
    b.views_fake.block_all = gate
    b.refresh_all()
    assert b.views_fake.entered_all.wait(10)
    for _ in range(5):
        put(b, "reject", {"offer": OTHER_OFFER})
    run_tick(b)
    assert b.views_fake.count("offers") == 0                         # nothing ran while the worker was stuck
    gate.set()
    assert b.drain(10)
    assert b.views_fake.count("offers") == 1


def test_the_worker_survives_a_view_that_raises(b):
    b.views_fake.fail_all = True
    b.refresh_all()
    assert b.drain(10) and b.views_fake.count("all") == 1
    rid = put(b, "lookup", {"symbol": "SAMPLEA"})
    run_tick(b)
    assert b.drain(10) and result(b, rid)["ok"] is True


def test_review_and_reject_are_never_running_at_the_same_time(b):
    inside, overlap = [], []
    guard = threading.Lock()

    def slow(real):
        def run(*a, **k):
            with guard:
                inside.append(1)
                if len(inside) > 1:
                    overlap.append(1)
            time.sleep(0.03)                                         # long enough for another thread to walk in
            try:
                return real(*a, **k)
            finally:
                with guard:
                    inside.pop()
        return run
    b.approvals.review = slow(b.approvals.review)                    # type: ignore[method-assign]
    b.approvals.reject = slow(b.approvals.reject)                    # type: ignore[method-assign]
    threads = [threading.Thread(target=b.handle, args=(req("review", {"offer": OFFER}),)),
               threading.Thread(target=b.handle, args=(req("reject", {"offer": OTHER_OFFER}),)),
               threading.Thread(target=b.handle, args=(req("review", {"offer": OTHER_OFFER}),))]
    for t in threads:
        t.start()
    for t in threads:
        t.join(10)
    assert overlap == [] and not any(t.is_alive() for t in threads)
    assert len(b.approvals.calls) == 3


def test_close_stops_the_worker_and_leaves_no_thread(make_bridge):
    before = {t.ident for t in threading.enumerate()}
    b = make_bridge()
    b.refresh_all()
    assert b.drain(10)
    b.close()
    b.close()                                                         # twice is fine
    assert {t.ident for t in threading.enumerate()} <= before


# -- run_forever -----------------------------------------------------------------------------------------------------
def _run_in_thread(b: Rig, **kw: Any) -> threading.Thread:
    t = threading.Thread(target=b.run_forever, kwargs=dict(every_s=0.01, **kw), daemon=True)
    t.start()
    return t


def count_ticks(b: Rig):
    """Wraps ``b.tick`` so a test can wait for the loop to have gone round ``k`` more times. Returns that waiter."""
    cond, n, real = threading.Condition(), [0], b.tick

    def tick():
        try:
            return real()
        finally:
            with cond:
                n[0] += 1
                cond.notify_all()
    b.tick = tick                                                    # type: ignore[method-assign]

    def wait(k: int) -> bool:
        with cond:
            target = n[0] + k
            return cond.wait_for(lambda: n[0] >= target, 10)
    return wait


def test_the_loop_survives_a_tick_that_raises_and_keeps_going(b, caplog):
    calls, ok = [], threading.Event()
    real = b.tick

    def tick():
        calls.append(1)
        if len(calls) == 1:
            raise RuntimeError(SECRET_TEXT)
        if len(calls) >= 3:
            ok.set()
        return real()
    b.tick = tick                                                    # type: ignore[method-assign]
    with caplog.at_level("DEBUG"):
        t = _run_in_thread(b)
        assert ok.wait(10)
        b.stop()
        t.join(10)
    assert not t.is_alive() and "RuntimeError" in caplog.text and SECRET_TEXT not in caplog.text


def test_the_loop_handles_requests_it_finds(b):
    wait = count_ticks(b)
    rid = put(b, "reject", {"offer": OFFER})
    t = _run_in_thread(b)
    assert wait(3)
    b.stop()
    t.join(10)
    assert result(b, rid)["ok"] is True and not t.is_alive()


def test_the_loop_runs_a_view_pass_at_once_and_then_at_the_interval(b):
    wait = count_ticks(b)
    t = _run_in_thread(b, views_every_s=60.0)
    assert b.views_fake.entered_all.wait(10) and b.drain(10)
    assert b.views_fake.count("all") == 1
    b.clock_fake.advance(59)
    assert wait(3) and b.drain(10) and b.views_fake.count("all") == 1
    b.clock_fake.advance(2)
    assert wait(3) and b.drain(10)
    b.stop()
    t.join(10)
    assert b.views_fake.count("all") == 2 and not t.is_alive()


def test_the_loop_sweeps_old_results_about_once_an_hour(b, monkeypatch):
    swept = []
    monkeypatch.setattr(app_requests, "sweep_results", lambda state, now: swept.append(now) or 0)
    wait = count_ticks(b)
    t = _run_in_thread(b)
    assert wait(3) and len(swept) == 1                                # once at the start, not every second
    b.clock_fake.advance(3599)
    assert wait(3) and len(swept) == 1
    b.clock_fake.advance(2)
    assert wait(3) and len(swept) == 2
    b.stop()
    t.join(10)
    assert not t.is_alive()


def test_sigterm_ends_the_loop_cleanly_and_the_old_handler_comes_back(b):
    if threading.current_thread() is not threading.main_thread():
        pytest.skip("signals are only handled in the main thread")
    seen = []

    def before(signum, frame):
        seen.append("the handler that was there ran")
    previous = signal.signal(signal.SIGTERM, before)
    try:
        calls, real = [], b.tick

        def tick():
            calls.append(1)
            if len(calls) == 2:
                os.kill(os.getpid(), signal.SIGTERM)                  # by now the loop's own handler is in place
            return real()
        b.tick = tick                                                # type: ignore[method-assign]
        b.refresh_all()
        b.run_forever(every_s=0.01)                                  # returns because the signal sets the stop flag
        assert seen == [] and len(calls) >= 2
        assert signal.getsignal(signal.SIGTERM) is before
        assert b._worker is None                                      # the worker was closed (and joined) on the way out
    finally:
        signal.signal(signal.SIGTERM, previous)


def test_a_stop_flag_set_before_the_loop_starts_still_ends_it(b):
    b.stop()
    t = _run_in_thread(b)
    t.join(10)
    assert not t.is_alive()


# -- the command line ------------------------------------------------------------------------------------------------
def test_the_cli_registers_app_bridge_and_allows_it_under_halt(settings, tmp_path, monkeypatch):
    from trading_agent import cli
    assert "app-bridge" in cli.HALT_ALLOWED
    names = set(cli.build_parser()._subparsers._group_actions[0].choices)   # type: ignore[union-attr]
    assert "app-bridge" in names
    args = cli.build_parser().parse_args(["app-bridge"])
    assert args.command == "app-bridge" and args.func is cli.cmd_app_bridge
    seen: dict[str, Any] = {}

    class FakeBridge:
        def run_forever(self) -> int:
            seen["ran"] = True
            return seen.get("status", 0)

    def build(s, **kw):
        seen.update(settings=s, **kw)
        return FakeBridge()
    monkeypatch.setattr(cli, "_settings", lambda a: settings)
    monkeypatch.setattr(app_bridge, "build", build)
    halt_file(settings.state_dir)                                    # the command must run under the kill switch
    assert cli.main(["app-bridge"]) == 0
    assert seen["ran"] is True and seen["settings"] is settings and seen["dotenv"] == Path(".env")


def test_the_cli_loads_settings_the_way_the_dashboard_does():
    text = (ROOT / "trading_agent" / "cli.py").read_text(encoding="utf-8")
    body = text[text.index("def cmd_app_bridge"):]
    body = body[:body.index("\ndef ", 10)]
    assert "_settings(args)" in body and "serve(" not in body and "make_server" not in body


# -- the real wiring, with Groww and the network watched ---------------------------------------------------------------
def _live_settings(settings, tmp_path, *, live_orders: bool, approvals: bool):
    return dataclasses.replace(
        settings, market="in", data_source="nse", broker="groww", groww_exchange="NSE",
        groww_api_key="FAKEKEY-not-real", groww_api_secret="FAKESECRET-not-real", groww_live_orders=live_orders,
        live_approval=approvals, state_dir=tmp_path / "realstate")


class FakeGroww:
    def __init__(self):
        self.calls: list[str] = []

    def order_list(self, page, size):
        self.calls.append("order_list")
        return []

    def gtt_list(self):
        self.calls.append("gtt_list")
        return []

    def cancel_order(self, oid):
        raise AssertionError("nothing was open")

    cancel_gtt = cancel_order


def _watched(monkeypatch):
    """Test_app_views' watcher: every way to a Groww client or token records itself and raises, every socket records its
    host. The cached-token file handle is let through: the engine's Stop step 4 deletes that file, as the dashboard's does."""
    from trading_agent import groww, runner

    from .test_app_views import _watch_groww
    token_cache, token_class = runner.token_cache, groww.TokenCache
    hits, hosts = _watch_groww(monkeypatch)
    monkeypatch.setattr(runner, "token_cache", token_cache)
    monkeypatch.setattr(groww, "TokenCache", token_class)
    return hits, hosts


def _wiring_env(tmp_path):
    env = tmp_path / "dotenv"
    env.write_text("AUTO_TRADE=false\nGROWW_LIVE_ORDERS=true\nGROWW_API_KEY=FAKEKEY-not-real\nGROWW_API_SECRET=FAKESECRET-not-real\n",
                   encoding="utf-8")
    return env


@pytest.mark.parametrize("approvals", [False, True])
def test_the_real_wiring_never_reaches_the_groww_login_for_stop_review_reject_pair_and_lookup(settings, tmp_path, monkeypatch, approvals):
    from trading_agent import runner
    from trading_agent.live_offers import OfferBook

    from .test_app_views import AS_OF
    live = _live_settings(settings, tmp_path, live_orders=False, approvals=approvals)
    assert live.use_groww and live.has_groww_credentials
    hits, hosts = _watched(monkeypatch)
    monkeypatch.setattr(runner, "free_prices", lambda s: (lambda sym: 10.4))      # a price, so a review has something to read
    from trading_agent import live_offers
    monkeypatch.setattr(live_offers.Approvals, "_window", lambda self, now, side: None)   # the market is open (a review with a failed check gets no code)
    live.state_dir.mkdir(parents=True)
    OfferBook(live.state_dir).add({"id": OFFER, "code": "A1B2", "side": "buy", "symbol": "SAMPLEB", "qty": 1, "ref_price": 10.4,
                                   "est_value": 10.4, "mode": "dry", "created_at": AS_OF, "expires_at": "2031-01-01T00:00:00+05:30",
                                   "status": "pending", "headline": "h", "confidence": "high", "history": []})
    clock = Clock()
    for name in ("pixel", "nokey"):
        app_auth.add_device(live.state_dir, name, T0)
    k, pub = _key()
    assert app_auth.set_pubkey(live.state_dir, "pixel", pub, T0) == "stored"
    assert app_auth.confirm_key(live.state_dir, "pixel", app_keys.fingerprint(pub), app_keys.fingerprint) == "confirmed"
    bridge = app_bridge.build(live, dotenv=_wiring_env(tmp_path), clock=clock)
    try:
        _, pair_key = _key()
        first = [put_to(live.state_dir, clock, "review", {"offer": OFFER}), put_to(live.state_dir, clock, "reject", {"offer": "ffffffffffff"}),
                 put_to(live.state_dir, clock, "pair", {"pubkey": pair_key}, device="nokey"),
                 put_to(live.state_dir, clock, "lookup", {"symbol": "ITC"})]
        assert bridge.tick() == 4
        assert bridge.drain(30)
        stop = put_to(live.state_dir, clock, "stop", {"cancel_gtt": False})
        assert bridge.tick() == 1 and bridge.drain(30)
        out = [app_requests.load_result(live.state_dir, i) for i in first + [stop]]
    finally:
        bridge.close()
    assert hits == [], hits
    assert not [h for h in hosts if "groww" in h.lower()], hosts
    review, reject, pair, lookup, stopped = out
    assert all(r is not None for r in out)
    assert stopped["ok"] is True and killswitch.status(live.state_dir)["by"] == "phone:pixel"
    assert pair["ok"] is True and lookup["ok"] is True and (app_feed.app_dir(live.state_dir) / "stocks" / "ITC.json").exists()
    if approvals:
        assert "code" in review and review["can_approve"] is True and review["offer"]["id"] == OFFER
        assert review["ok"] is True
        assert [c["ok"] for c in review["checks"] if c["name"] in ("halt", "price", "cash")] == [True, True, True]
        assert refused(reject, "No such offer.")
    else:
        assert refused(review, OFF) and refused(reject, OFF)
    blob = json.dumps(out) + "".join(p.read_text(encoding="utf-8") for p in app_feed.app_dir(live.state_dir).rglob("*.json"))
    for bad in ("AssertionError", "FAKEKEY", "FAKESECRET", "api.groww.in", str(tmp_path)):
        assert bad not in blob, bad


def put_to(state_dir: Path, clock: Clock, kind: str, args: dict[str, Any], device: str = "pixel") -> str:
    r = app_requests.new_request(kind, device, args, clock())
    app_requests.write_request(state_dir, r)
    return r["id"]


def test_with_real_orders_on_a_stop_reaches_only_the_one_client_the_dashboards_stop_reaches(settings, tmp_path, monkeypatch):
    from trading_agent import runner
    live = _live_settings(settings, tmp_path, live_orders=True, approvals=True)
    hits, hosts = _watched(monkeypatch)
    fake, made = FakeGroww(), []

    def make_groww(s, price_fn=None, *, force=False, halt_ok=False):
        made.append({"settings": s, "halt_ok": halt_ok, "force": force})
        return fake
    monkeypatch.setattr(runner, "make_groww", make_groww)
    live.state_dir.mkdir(parents=True)
    app_auth.add_device(live.state_dir, "pixel", T0)
    clock = Clock()
    bridge = app_bridge.build(live, dotenv=_wiring_env(tmp_path), clock=clock)
    try:
        rid = put_to(live.state_dir, clock, "stop", {"cancel_gtt": True})
        assert bridge.tick() == 1
        assert bridge.drain(30)
        r = app_requests.load_result(live.state_dir, rid)
    finally:
        bridge.close()
    assert hits == [] and not [h for h in hosts if "groww" in h.lower()]
    assert len(made) == 1 and made[0]["halt_ok"] is True and made[0]["force"] is False and made[0]["settings"] is live
    assert fake.calls == ["order_list", "gtt_list"]
    assert r["ok"] is True and r["halt"]["by"] == "phone:pixel" and killswitch.status(live.state_dir) is not None


def test_a_stop_that_cannot_reach_groww_still_stops_and_says_orders_may_remain(settings, tmp_path, monkeypatch):
    from trading_agent import runner
    live = _live_settings(settings, tmp_path, live_orders=True, approvals=True)
    _watched(monkeypatch)

    def make_groww(s, price_fn=None, *, force=False, halt_ok=False):
        raise RuntimeError(f"{SECRET_TEXT} https://api.example.org/token")
    monkeypatch.setattr(runner, "make_groww", make_groww)
    live.state_dir.mkdir(parents=True)
    app_auth.add_device(live.state_dir, "pixel", T0)
    clock = Clock()
    bridge = app_bridge.build(live, dotenv=_wiring_env(tmp_path), clock=clock)
    try:
        rid = put_to(live.state_dir, clock, "stop", {"cancel_gtt": False})
        bridge.tick()
        r = app_requests.load_result(live.state_dir, rid)
    finally:
        bridge.close()
    assert r["ok"] is True and killswitch.status(live.state_dir) is not None
    assert "GROWW APP" in r["summary"].upper() and SECRET_TEXT not in json.dumps(r) and "example.org" not in json.dumps(r)


def test_the_wiring_asks_the_engine_for_a_fresh_approvals_object_each_time(settings, tmp_path, monkeypatch):
    from trading_agent import live_approval
    live = _live_settings(settings, tmp_path, live_orders=False, approvals=True)
    live.state_dir.mkdir(parents=True)
    made = []
    monkeypatch.setattr(live_approval, "approvals_for", lambda s, **kw: made.append(s) or None)
    bridge = app_bridge.build(live, dotenv=None, clock=Clock())
    try:
        assert bridge._approvals_fn() is None and bridge._approvals_fn() is None
    finally:
        bridge.close()
    assert made == [live, live]


def test_the_module_imports_without_a_web_server_or_the_network():
    code = ("import sys; sys.path.insert(0, %r); import trading_agent.app_bridge as m; "
            "bad = [n for n in ('http.server', 'socketserver') if n in sys.modules]; print(bad)") % str(ROOT)
    out = subprocess.run([sys.executable, "-I", "-c", code], capture_output=True, text=True, timeout=120)
    assert out.returncode == 0, out.stderr
    assert out.stdout.strip() == "[]"


# -- fix round 1 -----------------------------------------------------------------------------------------------------
@pytest.mark.parametrize("reviewed,now", [("dry", "live"), ("live", "dry")])
def test_a_code_is_only_good_in_the_mode_it_was_reviewed_in(b, key, reviewed, now):
    b.approvals.mode = reviewed
    code = review_code(b)
    b.approvals.mode = now
    assert refused(b.handle(approve_req(b, key, code)), REVIEW_AGAIN) and b.approvals.approved == []
    b.approvals.mode = reviewed                                       # the code was used up by the attempt
    assert refused(b.handle(approve_req(b, key, code)), REVIEW_AGAIN) and b.approvals.approved == []
    assert b.handle(approve_req(b, key, review_code(b)))["ok"] is True


def test_a_new_pairing_drops_the_devices_codes(b, key, keys):
    code = review_code(b)
    other_code = review_code(b, device="other")
    new_key, new_pub = _key()
    assert app_auth.reopen_pairing(b.state_dir, "pixel", b.now())
    assert b.handle(req("pair", {"pubkey": new_pub}))["ok"] is True
    confirm(b, "pixel", new_pub)
    assert refused(b.handle(approve_req(b, new_key, code)), REVIEW_AGAIN) and b.approvals.approved == []
    assert b.handle(approve_req(b, keys["other"][0], other_code, device="other"))["ok"] is True      # others keep theirs


def test_a_code_does_not_survive_a_change_of_the_stored_key_made_elsewhere(b, key):
    code = review_code(b)
    new_key, new_pub = _key()
    assert app_auth.reopen_pairing(b.state_dir, "pixel", b.now())
    assert app_auth.set_pubkey(b.state_dir, "pixel", new_pub, b.now()) == "stored"       # not through the bridge
    confirm(b, "pixel", new_pub)
    assert refused(b.handle(approve_req(b, new_key, code)), REVIEW_AGAIN) and b.approvals.approved == []


def test_a_long_stop_report_never_hides_how_many_orders_were_not_cancelled(b):
    rep = Engage.clean_report("phone:pixel")
    rep["groww"] = None
    rep["orders_failed"] = [f"SELL 1 SAMPLE{i} (id GMK{i:010d}, ref VT-{i}): RuntimeError: x" for i in range(60)]
    rep["orders_other"] = [f"BUY 1 OTHER{i} (id GMK9{i:09d}, ref none)" for i in range(55)]
    b.engage_fake.report = rep
    text = b.handle(req("stop", {"cancel_gtt": False}))["summary"]
    assert "Open orders that could not be cancelled: 60." in text and "left alone: 55" in text
    assert "and 10 more" in text and "GMK" not in text
    assert text.splitlines()[1].startswith("Open orders that could not be cancelled")


def test_the_count_is_unknown_not_zero_when_groww_could_not_be_listed(b):
    rep = Engage.clean_report("phone:pixel")
    rep["groww"] = "could not list today's orders (RuntimeError: x): CHECK THE GROWW APP"
    b.engage_fake.report = rep
    text = b.handle(req("stop", {"cancel_gtt": False}))["summary"]
    assert "could not be cancelled: unknown" in text and "check the groww app" in text.lower()


def test_a_clean_stop_says_zero(b):
    assert "could not be cancelled: 0." in b.handle(req("stop", {"cancel_gtt": False}))["summary"]


@pytest.mark.skipif(os.name == "nt", reason="links")
def test_a_log_that_is_a_link_is_never_followed_or_rotated(b, tmp_path):
    victim = tmp_path / "victim.txt"
    victim.write_bytes(b"x" * (app_bridge.LOG_ROTATE_BYTES + 5))
    victim.chmod(0o644)
    (b.state_dir / app_bridge.LOG_FILE).symlink_to(victim)
    rid = put(b, "reject", {"offer": OFFER})
    assert run_tick(b) == 1 and result(b, rid)["ok"] is True
    assert victim.stat().st_size == app_bridge.LOG_ROTATE_BYTES + 5 and stat.S_IMODE(victim.stat().st_mode) == 0o644
    assert (b.state_dir / app_bridge.LOG_FILE).is_symlink() and not (b.state_dir / (app_bridge.LOG_FILE + ".1")).exists()


def test_a_stop_is_first_even_when_it_is_the_newest_request(b):
    """The files are read oldest first; only the stop-first rule can put the newest request (the stop) at the front."""
    order: list[str] = []
    b.approvals.order = order
    b.engage_fake.order = order
    old = b.now() - timedelta(seconds=20)
    for kind, args in (("reject", {"offer": OFFER}), ("review", {"offer": OTHER_OFFER})):
        app_requests.write_request(b.state_dir, app_requests.new_request(kind, "pixel", args, old))
    app_requests.write_request(b.state_dir, app_requests.new_request("stop", "pixel", {"cancel_gtt": False}, b.now()))
    b.tick()
    assert order[0] == "engage"
    assert b.drain(10, which="engine")


def test_only_a_review_result_ever_carries_a_code(b, key):
    code = review_code(b)
    assert "code" in b.handle(req("review", {"offer": OTHER_OFFER}))        # (before the stop: a halted engine makes no code)
    _, pub = _key()
    got = [b.handle(req("stop", {"cancel_gtt": False})), b.handle(approve_req(b, key, code)),
           b.handle(req("reject", {"offer": OTHER_OFFER})), b.handle(req("pair", {"pubkey": pub}, device="nokey")),
           b.handle(req("lookup", {"symbol": "SAMPLEA"})), b.handle(req("approve", {"offer": OFFER, "code": "x", "at": "y", "sig": "z"}))]
    for r in got:
        assert "code" not in r and "code_expires_in" not in r, r


def test_a_request_id_is_remembered_up_to_the_documented_capacity(b):
    first = req("reject", {"offer": OFFER})
    assert b.handle(first)["ok"] is True
    assert app_bridge.MAX_HANDLED == 10_000                                  # the documented capacity
    for i in range(9_999):
        assert b._remember(f"{i:032x}", b._mono())
    assert refused(b.handle(first), UNKNOWN) and len(b.approvals.rejected) == 1


def test_codes_and_handled_ids_follow_the_monotonic_clock_not_the_wall_clock(b, key):
    code = review_code(b)
    b.clock_fake.advance(-3600)                                      # the wall clock jumps back an hour (a monotonic one does not)
    b._mono = lambda: b.clock_fake.t.timestamp() + 7200 + 121        # ... while 121 s really went by
    assert refused(b.handle(approve_req(b, key, code)), REVIEW_AGAIN) and b.approvals.approved == []


def test_the_signature_time_check_keeps_the_wall_clock(b, key):
    code = review_code(b)
    b._mono = lambda: b.clock_fake.t.timestamp() + 10                # a monotonic clock that is somewhere else entirely
    assert b.handle(approve_req(b, key, code))["ok"] is True


def test_the_default_clock_for_lifetimes_is_monotonic(settings):
    b = app_bridge.Bridge(settings, FakeViews(settings.state_dir), approvals_fn=lambda: None, engage_fn=lambda **k: {}, clock=Clock())
    assert b._mono is time.monotonic
    b.close()


# -- fix round 2: shutdown never abandons an approval -----------------------------------------------------------------
def _hold_an_approval(b: Rig, key) -> tuple[str, threading.Event]:
    code = review_code(b)
    b.approvals.in_approve, hold = threading.Event(), threading.Event()
    b.approvals.hold_approve = hold
    return put(b, "approve", dict(approve_req(b, key, code)["args"])), hold


def _wait_for_result(b: Rig, rid: str) -> dict[str, Any]:
    for _ in range(500):
        r = app_requests.load_result(b.state_dir, rid)
        if r is not None:
            return r
        time.sleep(0.01)
    raise AssertionError("no result")


def test_the_engine_thread_is_not_a_daemon(b):
    put(b, "review", {"offer": OFFER})
    run_tick(b)
    assert b._eworker is not None and b._eworker.daemon is False


def test_shutdown_waits_for_the_approval_in_flight_and_writes_its_result(b, key):
    rid, hold = _hold_an_approval(b, key)
    t = _run_in_thread(b)
    assert b.approvals.in_approve.wait(10)                          # the engine thread is inside approve
    b.stop()
    t.join(0.2)
    assert t.is_alive() and app_requests.load_result(b.state_dir, rid) is None      # run_forever has NOT returned
    hold.set()
    t.join(10)
    assert not t.is_alive()
    assert result(b, rid)["ok"] is True and b.approvals.approved == [(OFFER, "phone")]    # placed once, result written first


def test_a_stop_arriving_during_the_shutdown_wait_is_still_carried_out(b, key):
    rid, hold = _hold_an_approval(b, key)
    t = _run_in_thread(b)
    assert b.approvals.in_approve.wait(10)
    b.stop()
    t.join(0.1)
    assert t.is_alive()
    stop, late_review = put(b, "stop", {"cancel_gtt": False}), put(b, "review", {"offer": OFFER})
    assert _wait_for_result(b, stop)["ok"] is True and len(b.engaged) == 1        # engaged while the approve is still held
    assert refused(_wait_for_result(b, late_review), BUSY)                          # no new engine work is taken
    assert t.is_alive() and not hold.is_set()
    hold.set()
    t.join(10)
    assert not t.is_alive()
    assert result(b, rid)["refused"].startswith("HALT is set") and b.approvals.approved == []   # the engine's own halt check refused it


def test_when_the_wait_runs_out_one_line_says_an_approval_was_in_flight(make_bridge, key, caplog, monkeypatch):
    monkeypatch.setattr(app_bridge, "JOIN_S", 0.05)
    b = make_bridge(shutdown_wait_s=0.1)
    rid, hold = _hold_an_approval(b, key)
    t = _run_in_thread(b)
    assert b.approvals.in_approve.wait(10)
    with caplog.at_level("ERROR"):
        b.stop()
        t.join(10)
    assert not t.is_alive()                                           # it gave up waiting, loudly
    lines = [r.getMessage() for r in caplog.records if "still in flight" in r.getMessage()]
    assert lines and "Groww app" in lines[0] and "approve" in lines[0] and SECRET_TEXT not in lines[0]
    assert app_requests.load_result(b.state_dir, rid) is None
    hold.set()                                                        # let the engine thread end so nothing outlives the test
    assert b.drain(10, which="engine")


def test_the_default_wait_follows_the_buy_timeout(settings):
    views = FakeViews(settings.state_dir)
    made = []
    for s in (settings, dataclasses.replace(settings, buy_timeout_s=300), SimpleNamespace(state_dir=settings.state_dir)):
        made.append(app_bridge.Bridge(s, views, approvals_fn=lambda: None, engage_fn=lambda **k: {}, clock=Clock()))
    assert [m._shutdown_wait for m in made] == [240.0, 420.0, app_bridge.SHUTDOWN_WAIT_S]
    assert app_bridge.SHUTDOWN_WAIT_S == 240.0 and "TimeoutStopSec" in (app_bridge.__doc__ or "")


def test_a_job_that_was_answered_busy_before_it_started_never_runs(b, key):
    approve_args = dict(approve_req(b, key, review_code(b))["args"])
    gate = threading.Event()
    real_review = b.approvals.review
    b.approvals.review = lambda oid: (gate.wait(10), real_review(oid))[1]            # type: ignore[method-assign]
    put(b, "review", {"offer": OTHER_OFFER})
    b.tick()
    queued = put(b, "approve", approve_args)
    b.tick()
    with b._cv:
        job = next(j for j in b._ejobs if j.req["id"] == queued)
    b._finish_lookup(job, {"ok": False, "refused": BUSY})
    gate.set()
    assert b.drain(10, which="engine")
    assert refused(result(b, queued), BUSY) and b.approvals.approved == [] and ("approve", OFFER) not in b.approvals.calls


def test_a_device_revoked_while_its_job_waited_gets_unknown_and_nothing_runs(b):
    gate = threading.Event()
    real_review = b.approvals.review
    b.approvals.review = lambda oid: (gate.wait(10), real_review(oid))[1]            # type: ignore[method-assign]
    first = put(b, "review", {"offer": OFFER})
    b.tick()
    waiting = [put(b, "review", {"offer": OTHER_OFFER}), put(b, "reject", {"offer": OTHER_OFFER}),
               put(b, "approve", {"offer": OFFER, "code": "x", "at": iso(b.now()), "sig": "y"})]
    b.tick()
    app_auth.revoke(b.state_dir, "pixel")
    gate.set()
    assert b.drain(10, which="engine")
    assert all(refused(result(b, i), UNKNOWN) for i in waiting)
    assert [c for c in b.approvals.calls if c[1] == OTHER_OFFER] == [] and b.approvals.rejected == []
    assert app_requests.load_result(b.state_dir, first) is not None


def test_closing_answers_queued_engine_jobs_busy_and_never_runs_them(b):
    gate = threading.Event()
    real_review = b.approvals.review
    b.approvals.review = lambda oid: (gate.wait(10), real_review(oid))[1]            # type: ignore[method-assign]
    running = put(b, "review", {"offer": OFFER})
    b.tick()
    queued = [put(b, "reject", {"offer": OFFER}), put(b, "reject", {"offer": OTHER_OFFER})]
    b.tick()
    closer = threading.Thread(target=b.close)
    closer.start()
    for i in queued:
        assert refused(_wait_for_result(b, i), BUSY)               # answered while the review in flight is still blocked
    assert closer.is_alive()                                      # close waits for the engine call in flight
    gate.set()
    closer.join(10)
    assert not closer.is_alive() and result(b, running)["ok"] is True
    assert b.approvals.rejected == []


def test_a_handled_id_is_refused_inside_its_lifetime_and_forgotten_after_it(b):
    """Inside HANDLED_KEEP_S the id is "Unknown request.". Beyond it the id is forgotten, which is safe: ids are 128 random bits and
    every request file is deleted when it is read, so the same file cannot come back; an old file would be "too old" anyway."""
    first = req("reject", {"offer": OFFER})
    assert b.handle(first)["ok"] is True
    b.clock_fake.advance(app_bridge.HANDLED_KEEP_S)
    assert refused(b.handle(first), UNKNOWN)
    b.clock_fake.advance(2)
    again = b.handle(first)
    assert again.get("refused") != UNKNOWN                          # forgotten (the offer is simply "already rejected")


# -- fix round 3: signals during shutdown ----------------------------------------------------------------------------------
def test_more_signals_during_the_shutdown_wait_do_not_abandon_the_approval(b, key):
    """run_forever runs on the main thread (as in production); the signals are sent from inside the loop with os.kill, so the
    bridge's own handler really receives them. Skipped where the harness does not own the main thread."""
    if threading.current_thread() is not threading.main_thread():
        pytest.skip("signals are only handled in the main thread")
    b.approvals.hold_after_check = True
    rid, hold = _hold_an_approval(b, key)
    seen = []

    def before(signum, frame):
        seen.append(signum)
    old_term, old_int = signal.signal(signal.SIGTERM, before), signal.signal(signal.SIGINT, before)
    state: dict[str, Any] = {"n": 0, "stop": None, "alive_at_release": None}
    real = b.tick

    def tick():
        state["n"] += 1
        n = state["n"]
        if n == 2:
            assert b.approvals.in_approve.wait(10)
            os.kill(os.getpid(), signal.SIGTERM)                       # the first signal starts the shutdown
        elif state["n"] > 2 and state["stop"] is None:
            os.kill(os.getpid(), signal.SIGTERM)                       # a second SIGTERM and a SIGINT: noted, ignored
            os.kill(os.getpid(), signal.SIGINT)
            state["stop"] = put(b, "stop", {"cancel_gtt": False})
        elif state["stop"] is not None and not hold.is_set():
            if app_requests.load_result(b.state_dir, state["stop"]) is not None:
                state["alive_at_release"] = app_requests.load_result(b.state_dir, rid) is None
                hold.set()
        return real()
    b.tick = tick                                                      # type: ignore[method-assign]
    try:
        b.run_forever(every_s=0.01)
        assert state["alive_at_release"] is True                       # the loop was still waiting, and handling a Stop
        assert result(b, state["stop"])["ok"] is True and len(b.engaged) == 1
        assert result(b, rid)["ok"] is True and b.approvals.approved == [(OFFER, "phone")]
        assert seen == []                                              # none of the signals reached the old handlers
        assert signal.getsignal(signal.SIGTERM) is before and signal.getsignal(signal.SIGINT) is before
    finally:
        signal.signal(signal.SIGTERM, old_term)
        signal.signal(signal.SIGINT, old_int)


@pytest.mark.parametrize("sig", [signal.SIGTERM, signal.SIGINT])
def test_a_signal_before_any_shutdown_starts_a_normal_one(b, sig):
    if threading.current_thread() is not threading.main_thread():
        pytest.skip("signals are only handled in the main thread")
    seen = []

    def before(signum, frame):
        seen.append(signum)
    old = signal.signal(sig, before)
    try:
        calls, real = [], b.tick

        def tick():
            calls.append(1)
            if len(calls) == 2:
                os.kill(os.getpid(), sig)
            return real()
        b.tick = tick                                                  # type: ignore[method-assign]
        b.run_forever(every_s=0.01)
        assert seen == [] and signal.getsignal(sig) is before and b._eworker is None
    finally:
        signal.signal(sig, old)


def test_a_keyboard_interrupt_cannot_break_the_shutdown_wait(b, key):
    b.approvals.hold_after_check = True
    rid, hold = _hold_an_approval(b, key)
    t = _run_in_thread(b)
    assert b.approvals.in_approve.wait(10)
    real, raised = b.tick, []

    def tick():
        if not raised:
            raised.append(1)
            raise KeyboardInterrupt
        return real()
    b.tick = tick                                                      # type: ignore[method-assign]
    b.stop()
    t.join(0.2)
    assert t.is_alive() and raised                                     # the interrupt was swallowed and the wait goes on
    hold.set()
    t.join(10)
    assert not t.is_alive() and result(b, rid)["ok"] is True


def test_the_in_flight_line_is_logged_once_and_close_does_not_wait_again(make_bridge, key, caplog, monkeypatch):
    monkeypatch.setattr(app_bridge, "JOIN_S", 0.05)
    b = make_bridge(shutdown_wait_s=30.0)                              # a wait that, if close() used it again, would hang the test
    b._shutdown_wait = 0.1
    rid, hold = _hold_an_approval(b, key)
    t = _run_in_thread(b)
    assert b.approvals.in_approve.wait(10)
    with caplog.at_level("ERROR"):
        b.stop()
        t.join(5)
    assert not t.is_alive()
    assert len([r for r in caplog.records if "still in flight" in r.getMessage()]) == 1
    hold.set()
    assert b.drain(10, which="engine")


def test_look_ups_still_queued_at_close_are_answered_busy_and_never_run(b):
    gate = threading.Event()
    b.views_fake.block_stock = gate
    running = put(b, "lookup", {"symbol": "FIRST"})
    b.tick()
    assert b.views_fake.entered_stock.wait(10)
    queued = [put(b, "lookup", {"symbol": f"Q{i}"}) for i in range(3)]
    b.tick()
    closer = threading.Thread(target=b.close)
    closer.start()
    for i in queued + [running]:
        assert refused(_wait_for_result(b, i), BUSY)
    gate.set()
    closer.join(10)
    assert not closer.is_alive()
    assert [a for n, a in b.views_fake.calls if n == "stock"] == ["FIRST"]


# -- task 6 carry-over: the signal handler must not touch a lock the main thread may hold ------------------------------------
def test_the_signal_handler_does_not_call_event_set(b):
    """A signal handler runs on the main thread between two bytecodes, possibly while that thread is inside ``Event.wait``
    holding the Event's own (non-re-entrant) lock. ``Event.set`` would then wait for itself for ever."""
    class Spy:
        def __init__(self, real):
            self.real, self.sets = real, 0

        def set(self):
            self.sets += 1
            self.real.set()

        def __getattr__(self, name):
            return getattr(self.real, name)
    spy = Spy(b._stop)
    b._stop = spy                                                       # type: ignore[assignment]
    b._on_signal(signal.SIGTERM, None)
    b._on_signal(signal.SIGINT, None)
    assert spy.sets == 0


def test_the_signal_handler_does_not_block_while_the_stop_events_lock_is_held(b):
    done = threading.Event()
    with b._stop._cond:                                                 # the state the main thread is in when it sits in Event.wait
        t = threading.Thread(target=lambda: (b._on_signal(signal.SIGTERM, None), done.set()), daemon=True)
        t.start()
        assert done.wait(2), "the handler waited for the Event's lock"
    t.join(2)


@pytest.mark.parametrize("how", ["signal", "stop"])
def test_the_loop_notices_a_signal_within_a_fraction_of_a_second_even_with_a_long_pause(b, how):
    t = threading.Thread(target=b.run_forever, kwargs=dict(every_s=30.0), daemon=True)
    t.start()
    ticks = count_ticks(b)
    ticks(1)                                                            # the loop is now in its 30 second pause
    started = time.monotonic()
    b._on_signal(signal.SIGTERM, None) if how == "signal" else b.stop()
    t.join(5)
    assert not t.is_alive() and time.monotonic() - started < 2.0


# -- task 6 carry-over: the two shutdown limits ---------------------------------------------------------------------------------
def test_after_the_wait_runs_out_close_joins_the_engine_thread_only_briefly(make_bridge, key, monkeypatch):
    monkeypatch.setattr(app_bridge, "JOIN_S", 0.05)
    b = make_bridge(shutdown_wait_s=0.1)
    rid, hold = _hold_an_approval(b, key)
    t = _run_in_thread(b)
    assert b.approvals.in_approve.wait(10)
    engine = b._eworker
    assert engine is not None
    joins, real_join = [], engine.join
    engine.join = lambda timeout=None: (joins.append(timeout), real_join(timeout))[1]     # type: ignore[method-assign]
    b.stop()
    t.join(10)
    assert not t.is_alive()
    assert joins == [app_bridge.JOIN_S]                                 # not the full shutdown wait a second time
    hold.set()
    assert b.drain(10, which="engine")


def test_wait_for_engine_says_whether_the_call_finished(make_bridge, key):
    b = make_bridge(shutdown_wait_s=0.1)
    rid, hold = _hold_an_approval(b, key)
    b.tick()
    assert b.approvals.in_approve.wait(10)
    assert b._wait_for_engine(0.01) is False                            # still held when the wait ran out
    hold.set()
    assert b.drain(10, which="engine")
    assert b._wait_for_engine(0.01) is True


# -- task 6 fix round 1: the .env changed under a running bridge -----------------------------------------------------------
SETTINGS_CHANGED = "The server's settings changed. Try again in a minute."


@pytest.fixture
def env(tmp_path):
    path = tmp_path / "dotenv-for-bridge"
    path.write_text("LIVE_APPROVAL=true\nGROWW_LIVE_ORDERS=false\n", encoding="utf-8")
    return path


def test_a_changed_env_file_refuses_review_and_approve_but_not_stop_reject_pair_or_lookup(make_bridge, env, key):
    b = make_bridge(env_path=env)
    code = review_code(b)                                              # a code issued before the change
    env.write_text("LIVE_APPROVAL=false\n", encoding="utf-8")
    rid_a = put(b, "approve", dict(approve_req(b, key, code)["args"]))
    rid_r = put(b, "review", {"offer": OFFER})
    run_tick(b)
    assert refused(result(b, rid_a), SETTINGS_CHANGED) and refused(result(b, rid_r), SETTINGS_CHANGED)
    assert "code" not in result(b, rid_r) and b.approvals.approved == []
    others = [put(b, "reject", {"offer": OTHER_OFFER}), put(b, "pair", {"pubkey": _key()[1]}, device="nokey"),
              put(b, "lookup", {"symbol": "SAMPLEA"}), put(b, "stop", {"cancel_gtt": False})]
    b.tick()
    assert b.drain(10)
    assert [result(b, i).get("refused") for i in others] == [None] * 4 and len(b.engaged) == 1
    assert b.approvals.rejected == [(OTHER_OFFER, "phone")]


def test_an_approve_already_inside_the_engine_when_the_file_changes_finishes_and_the_loop_then_exits_with_75(make_bridge, env, key):
    b = make_bridge(env_path=env)
    b.approvals.hold_after_check = True
    rid, hold = _hold_an_approval(b, key)
    box: list[Any] = []
    t = threading.Thread(target=lambda: box.append(b.run_forever(every_s=0.01)), daemon=True)
    t.start()
    assert b.approvals.in_approve.wait(10)                             # authorised under the old settings, inside the engine
    env.write_text("LIVE_APPROVAL=false\n", encoding="utf-8")
    t.join(0.3)
    assert t.is_alive() and app_requests.load_result(b.state_dir, rid) is None      # it is waiting for the order, not abandoning it
    hold.set()
    t.join(10)
    assert not t.is_alive() and box == [app_bridge.EXIT_SETTINGS_CHANGED] == [75]
    assert result(b, rid)["ok"] is True and b.approvals.approved == [(OFFER, "phone")]


def test_a_loop_that_saw_no_change_returns_zero(b):
    t = _run_in_thread(b)
    b.stop()
    t.join(5)
    assert not t.is_alive() and b.exit_status == 0


def test_the_command_passes_the_exit_status_on(monkeypatch, settings):
    from trading_agent import cli

    class FakeBridge:
        def run_forever(self) -> int:
            return 75
    monkeypatch.setattr(cli, "_settings", lambda a: settings)
    monkeypatch.setattr(app_bridge, "build", lambda s, **kw: FakeBridge())
    assert cli.main(["app-bridge"]) == 75


def test_touching_the_file_without_changing_its_bytes_does_not_trigger(make_bridge, env):
    b = make_bridge(env_path=env)
    b.tick()
    os.utime(env, (1_000_000_000, 1_000_000_000))
    b.tick()
    assert b._settings_changed is False
    env.write_text("LIVE_APPROVAL=true\nGROWW_LIVE_ORDERS=false\n", encoding="utf-8")      # rewritten with the same bytes
    b.tick()
    assert b._settings_changed is False
    env.write_text("LIVE_APPROVAL=true\nGROWW_LIVE_ORDERS=true\n", encoding="utf-8")
    b.tick()
    assert b._settings_changed is True


def test_a_file_that_disappears_triggers_and_a_file_missing_from_the_start_is_its_own_state(make_bridge, env, tmp_path):
    b = make_bridge(env_path=env)
    env.unlink()
    b.tick()
    assert b._settings_changed is True
    gone = tmp_path / "never-there"
    c = make_bridge(env_path=gone)
    c.tick()
    c.tick()
    assert c._settings_changed is False                                # missing at the start and still missing: unchanged
    gone.write_text("LIVE_APPROVAL=true\n", encoding="utf-8")
    c.tick()
    assert c._settings_changed is True


def test_the_check_costs_one_stat_per_pass_and_reads_the_file_only_when_the_stat_changed(make_bridge, env, monkeypatch):
    calls: list[Any] = []

    def spy(path):
        calls.append(path)
        return os.stat(path)
    b = make_bridge(env_path=env, stat_fn=spy)
    n = len(calls)
    reads: list[Any] = []
    real_read = Path.read_bytes
    monkeypatch.setattr(Path, "read_bytes", lambda self: (reads.append(self), real_read(self))[1])
    for _ in range(3):
        b.tick()
    assert len(calls) - n == 3 and reads == []
    env.write_text("LIVE_APPROVAL=false\n", encoding="utf-8")
    b.tick()
    assert len(calls) - n == 4 and reads == [env]


def test_a_stop_still_works_and_the_mode_file_says_unknown_after_the_change(settings, tmp_path, monkeypatch):
    from trading_agent import runner

    live = _live_settings(settings, tmp_path, live_orders=False, approvals=True)
    _watched(monkeypatch)
    monkeypatch.setattr(runner, "free_prices", lambda s: (lambda sym: 10.4))
    live.state_dir.mkdir(parents=True)
    dotenv = _wiring_env(tmp_path)
    app_auth.add_device(live.state_dir, "pixel", T0)
    clock = Clock()
    bridge = app_bridge.build(live, dotenv=dotenv, clock=clock)
    try:
        dotenv.write_text("AUTO_TRADE=false\nGROWW_LIVE_ORDERS=false\n", encoding="utf-8")
        rid = put_to(live.state_dir, clock, "review", {"offer": "ffffffffffff"})
        bridge.tick()
        assert bridge.drain(30)
        assert refused(app_requests.load_result(live.state_dir, rid), SETTINGS_CHANGED)
        mode = json.loads((app_feed.app_dir(live.state_dir) / app_feed.MODE_FILE).read_text(encoding="utf-8"))
        assert mode["badge"] == "unknown" and mode["text"] == "Mode not known: settings changed, restarting"
        assert mode["can_approve"] is False
        bridge.views.write_mode()                                      # a later pass must not repaint a calm badge
        mode = json.loads((app_feed.app_dir(live.state_dir) / app_feed.MODE_FILE).read_text(encoding="utf-8"))
        assert mode["badge"] == "unknown"
        stop = put_to(live.state_dir, clock, "stop", {"cancel_gtt": False})
        bridge.tick()
        assert app_requests.load_result(live.state_dir, stop)["ok"] is True
    finally:
        bridge.close()


# -- task 6 polish: a fresh check when a job starts, and the unreadable file ------------------------------------------------------
def test_a_job_read_before_the_env_changed_but_started_after_is_refused_and_places_nothing(make_bridge, env, key):
    b = make_bridge(env_path=env)
    code = review_code(b)
    first = put(b, "review", {"offer": OTHER_OFFER})
    gate, entered = threading.Event(), threading.Event()
    real_review = b.approvals.review
    b.approvals.review = lambda oid: (entered.set(), gate.wait(10), real_review(oid))[2]      # type: ignore[method-assign]
    b.tick()                                                         # reads the review; the engine thread is now held inside it
    assert entered.wait(10)
    rid = put(b, "approve", dict(approve_req(b, key, code)["args"]))
    b.tick()                                                         # the approve is read (file unchanged) and queued behind the review
    env.write_text("LIVE_APPROVAL=false\n", encoding="utf-8")        # changed AFTER tick read it, BEFORE the engine starts it
    gate.set()
    assert b.drain(10, which="engine")
    assert refused(result(b, rid), SETTINGS_CHANGED) and b.approvals.approved == []
    assert b._settings_changed is True and result(b, first)["ok"] is True      # the review already inside the engine finished


def test_a_file_whose_stat_changed_and_cannot_be_read_counts_as_changed_and_the_loop_exits_with_75(make_bridge, env, monkeypatch):
    b = make_bridge(env_path=env)
    env.write_text("LIVE_APPROVAL=false\n", encoding="utf-8")        # the stat key changes
    real = Path.read_bytes

    def deny(self):
        if self == env:
            raise PermissionError("no")
        return real(self)
    monkeypatch.setattr(Path, "read_bytes", deny)
    box: list[Any] = []
    t = threading.Thread(target=lambda: box.append(b.run_forever(every_s=0.01)), daemon=True)
    t.start()
    t.join(10)
    assert not t.is_alive() and box == [75] and b._settings_changed is True


# -- task 7, commit 2: a new phone key cannot approve until the owner confirms it on the server -----------------------------
CONFIRM_FIRST = "This phone cannot approve yet. Confirm it on the server."


def test_an_unconfirmed_key_gets_the_offer_and_checks_but_no_code_and_a_plain_instruction(b):
    _, pub = _key()
    assert b.handle(req("pair", {"pubkey": pub}, device="nokey"))["ok"]
    r = b.handle(req("review", {"offer": OFFER}, device="nokey", at=b.now()))
    assert r["ok"] is True and r["offer"]["id"] == OFFER and r["checks"] and r["price"] == 10.5
    assert "code" not in r and r["can_approve"] is False
    assert r["cannot_approve"] == "Confirm this phone on the server: app-device confirm nokey <the code on this screen>"
    assert b.views_fake.can_approve is True   # the engine-mode rule (mode.json) is untouched by this


def test_a_confirmed_phone_has_no_cannot_approve_field_and_a_phone_with_no_key_does_not_get_the_confirm_text(b):
    r = b.handle(req("review", {"offer": OFFER}, at=b.now()))
    assert "cannot_approve" not in r and "code" in r
    r = b.handle(req("review", {"offer": OFFER}, device="nokey", at=b.now()))
    assert "code" not in r and "cannot_approve" not in r and r["can_approve"] is False


def test_the_attack_an_attacker_who_pairs_first_never_gets_a_code_and_cannot_approve(b):
    attacker, pub = _key()
    assert b.handle(req("pair", {"pubkey": pub}, device="nokey"))["ok"]   # the attacker holds the device's secret and pairs first
    r = b.handle(req("review", {"offer": OFFER}, device="nokey", at=b.now()))
    assert "code" not in r
    for guess in ("whatever", secrets.token_urlsafe(24)):
        assert refused(b.handle(approve_req(b, attacker, guess, device="nokey")), CONFIRM_FIRST)
    assert b.approvals.approved == [] and ("approve", OFFER) not in b.approvals.calls


def test_the_owner_confirming_the_wrong_fingerprint_is_refused_and_nothing_changes(b):
    _, pub = _key()
    assert b.handle(req("pair", {"pubkey": pub}, device="nokey"))["ok"]
    _, other_pub = _key()
    assert app_auth.confirm_key(b.state_dir, "nokey", app_keys.fingerprint(other_pub), app_keys.fingerprint) \
        == "the fingerprint does not match"
    assert "code" not in b.handle(req("review", {"offer": OFFER}, device="nokey", at=b.now()))


def test_after_pair_again_the_old_secret_is_dead_the_real_phone_pairs_and_the_right_fingerprint_unlocks_approving(b):
    secret = app_auth.add_device(b.state_dir, "fresh", T0)
    attacker, apub = _key()
    assert b.handle(req("pair", {"pubkey": apub}, device="fresh"))["ok"]
    new_secret = app_auth.reopen_pairing(b.state_dir, "fresh", b.now())
    assert new_secret and app_auth.Authenticator(b.state_dir).check(secret, "c") == (None, 401)   # the attacker's secret is dead
    assert app_auth.Authenticator(b.state_dir).check(new_secret, "c") == ("fresh", 200)
    phone, ppub = _key()
    assert b.handle(req("pair", {"pubkey": ppub}, device="fresh", at=b.now()))["ok"]
    assert "code" not in b.handle(req("review", {"offer": OFFER}, device="fresh", at=b.now()))
    assert app_auth.confirm_key(b.state_dir, "fresh", app_keys.fingerprint(apub), app_keys.fingerprint) \
        == "the fingerprint does not match"   # the attacker's fingerprint no longer matches anything
    confirm(b, "fresh", ppub)
    code = review_code(b, device="fresh")
    assert b.handle(approve_req(b, attacker, code, device="fresh"))["refused"] == UNVERIFIED   # only the phone's own key signs
    code = review_code(b, device="fresh")
    assert b.handle(approve_req(b, phone, code, device="fresh"))["ok"] is True and b.approvals.approved == [(OFFER, "phone")]


def test_a_key_stored_before_this_change_cannot_approve_until_confirmed(b, keys):
    with app_auth._locked(b.state_dir):
        rows = app_auth._load(b.state_dir, strict=True)
        for r in rows:
            r.pop("confirmed", None)
        app_auth._save(b.state_dir, rows)
    r = b.handle(req("review", {"offer": OFFER}, at=b.now()))
    assert "code" not in r and r["cannot_approve"].startswith("Confirm this phone on the server")
    confirm(b, "pixel", keys["pixel"][1])
    assert "code" in b.handle(req("review", {"offer": OFFER}, at=b.now()))


def test_a_code_issued_before_the_confirmation_was_removed_cannot_be_used(b, key, keys):
    code = review_code(b)
    assert app_auth.reopen_pairing(b.state_dir, "pixel", b.now())   # the key and its confirmation are gone
    assert refused(b.handle(approve_req(b, key, code)), NO_KEY) and b.approvals.approved == []


def test_every_new_key_is_logged_and_sent_through_the_notifier_with_nothing_else(b, caplog):
    k, pub = _key()
    with caplog.at_level("INFO"):
        r = b.handle(req("pair", {"pubkey": pub}, device="nokey"))
    fp = app_keys.fingerprint(pub)
    assert b.notices.wait(1)
    (subject, body), = b.notices.sent
    assert body == (f"A phone key was added for nokey: {fp} (compare with the phone; confirm only with the code from the phone's "
                    "screen). If this was not you, run app-device revoke nokey.")
    assert "nokey" in subject
    assert pub not in subject + body and pub not in caplog.text and pub not in json.dumps(r)
    assert f"a phone key was added for nokey: {fp}" in caplog.text


def test_a_refused_pairing_sends_nothing(b):
    _, pub = _key()
    assert b.handle(req("pair", {"pubkey": pub}, device="nokey"))["ok"]
    assert b.notices.wait(1)
    assert refused(b.handle(req("pair", {"pubkey": pub}, device="nokey")), "This phone is already paired.")
    assert refused(b.handle(req("pair", {"pubkey": "AAAA"}, device="other")), "That key is not valid.")
    time.sleep(0.1)
    assert len(b.notices.sent) == 1


def test_a_notifier_that_fails_never_fails_the_pairing(make_bridge, caplog):
    nb = make_bridge()
    nb.notices.error = RuntimeError(SECRET_TEXT)
    _, pub = _key()
    with caplog.at_level("DEBUG"):
        r = nb.handle(req("pair", {"pubkey": pub}, device="nokey"))
        assert nb.notices.wait(1)
        time.sleep(0.2)
    assert r["ok"] is True and app_auth.pubkey_of(nb.state_dir, "nokey") == pub
    assert SECRET_TEXT not in caplog.text and "RuntimeError" in caplog.text


def test_a_slow_notifier_does_not_hold_up_the_bridge(make_bridge):
    gate = threading.Event()

    def slow(subject, body):
        assert gate.wait(10)
    nb = make_bridge(notify_fn=slow)
    _, pub = _key()
    started = time.monotonic()
    assert nb.handle(req("pair", {"pubkey": pub}, device="nokey"))["ok"] is True
    assert time.monotonic() - started < 3
    gate.set()


# -- task 7, commit 3: the signature covers what is being bought --------------------------------------------------------------
def sign_block(b, offer=OFFER):
    o = b.approvals.offers[offer]
    return {"mode": o["mode"], "side": o["side"], "symbol": o["symbol"], "qty": o["qty"]}


def test_the_price_bound_covers_the_allowed_move_and_the_limit_margin_and_is_rounded_the_safe_way():
    s = SimpleNamespace(max_slippage_pct=0.5)
    buy, sell = {"side": "buy", "ref_price": 100.0}, {"side": "sell", "ref_price": 100.0}
    assert app_bridge._limit_bound(buy, "live", s) == 101.51 and app_bridge._limit_bound(sell, "live", s) == 98.5
    assert app_bridge._limit_bound(buy, "dry", s) == 101.0 and app_bridge._limit_bound(sell, "dry", s) == 99.0
    assert app_bridge._limit_bound(buy, "live", SimpleNamespace(max_slippage_pct=5)) == 106.05   # the server's own setting
    for odd in (None, {}, {"side": "hold", "ref_price": 1.0}, {"side": "buy", "ref_price": None}, {"side": "buy", "ref_price": 0},
                {"side": "buy", "ref_price": float("nan")}, {"side": "buy", "ref_price": "5"}):
        assert app_bridge._limit_bound(odd, "live", s) is None


def test_review_names_exactly_the_four_signed_fields_from_the_offer_book(b):
    r = b.handle(req("review", {"offer": OFFER}, at=b.now()))
    assert r["sign"] == {"mode": "dry", "side": "buy", "symbol": "SAMPLEA", "qty": 2} and list(r["sign"]) == ["mode", "side", "symbol", "qty"]
    b.approvals.offers[OTHER_OFFER].update(side="sell", symbol="M&M-BE", qty=96.0, mode="live")
    r = b.handle(req("review", {"offer": OTHER_OFFER}, at=b.now()))
    assert r["sign"] == {"mode": "live", "side": "sell", "symbol": "M&M-BE", "qty": 96} and isinstance(r["sign"]["qty"], int)


def test_a_review_with_a_state_the_phone_cannot_sign_gives_no_code(b):
    for bad in ({"qty": 0}, {"qty": 2.5}, {"qty": "2"}, {"side": "Buy"}, {"mode": "paper"}, {"symbol": "A|B"}, {"symbol": ""}):
        b.approvals.offers[OFFER] = {**b.approvals._offer(OFFER), **bad}
        r = b.handle(req("review", {"offer": OFFER}, at=b.now()))
        assert "code" not in r and "sign" not in r, bad


def test_the_phone_signs_what_the_review_said_and_the_order_goes_through(b, key):
    code = review_code(b)
    r = b.handle(approve_req(b, key, code))
    assert r["ok"] is True and b.approvals.approved == [(OFFER, "phone")]


def test_the_attack_a_signature_for_another_order_under_this_offers_id_is_refused(b, key):
    # the book says BUY 96 of B; a taken-over read service showed "BUY 10 of A" and the owner signed that
    b.approvals.offers[OFFER].update(side="buy", symbol="SAMPLEB", qty=96)
    code = review_code(b)
    at = iso(b.now())
    shown = {"mode": "dry", "side": "buy", "symbol": "SAMPLEA", "qty": 10}
    r = req("approve", {"offer": OFFER, "code": code, "at": at, "sig": _sign(key, OFFER, code, at, **shown)}, at=b.now())
    assert refused(b.handle(r), UNVERIFIED) and b.approvals.approved == []
    code = review_code(b)   # and the honest signature over the book's own values works
    assert b.handle(approve_req(b, key, code, ))["refused"] == UNVERIFIED   # approve_req signs the default fake order: still wrong
    code = review_code(b)
    at = iso(b.now())
    good = {"offer": OFFER, "code": code, "at": at, "sig": _sign(key, OFFER, code, at, **sign_block(b))}
    assert b.handle(req("approve", good, at=b.now()))["ok"] is True


@pytest.mark.parametrize("change", [{"qty": 3}, {"side": "sell"}, {"symbol": "SAMPLEB"}, {"mode": "live"}])
def test_an_offer_that_changed_after_the_review_needs_a_new_review_and_uses_up_the_code(b, key, change):
    code = review_code(b)
    b.approvals.offers[OFFER].update(change)
    assert refused(b.handle(approve_req(b, key, code)), REVIEW_AGAIN) and b.approvals.approved == []
    b.approvals.offers[OFFER] = b.approvals._offer(OFFER)
    assert refused(b.handle(approve_req(b, key, code)), REVIEW_AGAIN)   # the code was consumed by the attempt
    assert b.handle(approve_req(b, key, review_code(b)))["ok"] is True


def test_an_offer_that_vanished_after_the_review_is_refused(b, key):
    code = review_code(b)
    del b.approvals.offers[OFFER]
    assert refused(b.handle(approve_req(b, key, code)), REVIEW_AGAIN) and b.approvals.approved == []


def test_the_signature_is_checked_against_the_message_rebuilt_from_the_book_never_from_the_request(b, key, monkeypatch):
    seen = []
    real = app_keys.verify_approval
    monkeypatch.setattr(app_keys, "verify_approval", lambda *a, **k: seen.append((a, k)) or real(*a, **k))
    code = review_code(b)
    body = approve_req(b, key, code)
    body["args"].update(mode="live", side="sell", symbol="EVIL", qty=1)   # extra fields the phone might send are never read
    assert b.handle(body)["ok"] is True
    (args, kwargs), = seen
    assert kwargs == {"mode": "dry", "side": "buy", "symbol": "SAMPLEA", "qty": 2}


def test_the_old_message_without_the_order_is_no_longer_accepted(b, key):
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec as _ec
    code = review_code(b)
    at = iso(b.now())
    v1 = _b64(key.sign(f"idev25-approve|{OFFER}|{code}|{at}".encode(), _ec.ECDSA(hashes.SHA256())))
    r = req("approve", {"offer": OFFER, "code": code, "at": at, "sig": v1}, at=b.now())
    assert refused(b.handle(r), UNVERIFIED) and b.approvals.approved == []


# -- task 7, commit 4: Stop is prompt, honest and cheap ---------------------------------------------------------------------
def real_views_bridge(settings, tmp_path, *, clock=None):
    """A bridge on the REAL ``app_views.Views`` (a stand-in dashboard, a tiny .env), so mode.json is a real file."""
    from trading_agent import app_views
    clock = clock or Clock()
    state = settings.state_dir
    state.mkdir(parents=True, exist_ok=True)
    env = tmp_path / "dotenv"
    env.write_text("AUTO_TRADE=false\nGROWW_LIVE_ORDERS=false\n", encoding="utf-8")
    order: list[str] = []
    views = app_views.Views(settings, SimpleNamespace(), clock=clock, dotenv=env)
    engage = Engage(state, order)
    bridge = app_bridge.Bridge(settings, views, approvals_fn=lambda: FakeApprovals(state, order), engage_fn=engage, clock=clock,
                               monotonic=lambda: clock.t.timestamp())
    app_auth.add_device(state, "pixel", T0)
    return bridge, views, engage, state, clock


def read_mode(state):
    return json.loads((app_feed.app_dir(state) / app_feed.MODE_FILE).read_text(encoding="utf-8"))


def test_after_a_stop_mode_json_says_stopped_before_the_tick_returns_even_with_the_worker_busy(settings, tmp_path, monkeypatch):
    bridge, views, engage, state, clock = real_views_bridge(settings, tmp_path)
    gate, inside = threading.Event(), threading.Event()
    real_write_all = views.write_all

    def blocked_pass(now=None):
        inside.set()
        assert gate.wait(10)   # the views worker sits inside a slow source
        return real_write_all(now)
    monkeypatch.setattr(views, "write_all", blocked_pass)
    try:
        views.write_mode()
        assert read_mode(state)["badge"] != "stopped"
        bridge.refresh_all()
        assert inside.wait(10)
        rid = put_to(state, clock, "stop", {"cancel_gtt": False})
        assert bridge.tick() == 1
        assert read_mode(state)["badge"] == "stopped" and read_mode(state)["can_approve"] is False   # no waiting for the worker
        assert app_requests.load_result(state, rid)["ok"] is True
    finally:
        gate.set()
        bridge.close()


def test_a_mode_write_that_read_not_halted_earlier_cannot_land_after_stopped(settings, tmp_path, monkeypatch):
    from trading_agent import app_views
    bridge, views, engage, state, clock = real_views_bridge(settings, tmp_path)
    older_read_halt, release_older, contended = threading.Event(), threading.Event(), threading.Event()

    class SpyLock:
        """The mode lock, noting when somebody has to wait for it."""
        def __init__(self):
            self._l = threading.Lock()

        def __enter__(self):
            if not self._l.acquire(blocking=False):
                contended.set()
                self._l.acquire()
            return self

        def __exit__(self, *a):
            self._l.release()

    views._mode_lock = SpyLock()
    real_flags = app_views.persisted_flags

    def slow_flags(*a, **k):   # the older write: it has read "not halted" and now waits inside its own work
        older_read_halt.set()
        assert release_older.wait(10)
        return real_flags(*a, **k)
    monkeypatch.setattr(app_views, "persisted_flags", slow_flags)
    older = threading.Thread(target=views.write_mode)
    older.start()
    assert older_read_halt.wait(10)
    put_to(state, clock, "stop", {"cancel_gtt": False})
    stopper = threading.Thread(target=bridge.tick)
    stopper.start()
    assert contended.wait(10)   # the Stop's own mode write is waiting for the older one
    release_older.set()
    older.join(10)
    stopper.join(10)
    bridge.close()
    assert not older.is_alive() and not stopper.is_alive()
    assert read_mode(state)["badge"] == "stopped"


def test_a_mode_file_that_cannot_be_written_after_stop_does_not_change_the_stop_answer(settings, tmp_path, monkeypatch):
    bridge, views, engage, state, clock = real_views_bridge(settings, tmp_path)

    def boom(now=None):
        raise OSError(SECRET_TEXT)
    monkeypatch.setattr(views, "write_mode", boom)
    try:
        r = bridge.handle(req("stop", {"cancel_gtt": False}))
        assert r["ok"] is True and killswitch.status(state) is not None and SECRET_TEXT not in json.dumps(r)
    finally:
        bridge.close()


def test_a_halt_state_that_cannot_be_read_does_not_stop_engage_and_the_answer_comes_from_a_fresh_status(b, monkeypatch):
    real = killswitch.status
    calls = []

    def flaky(state_dir):
        calls.append(1)
        if len(calls) == 1:
            raise ValueError("invalid bytes")   # the first read fails; engage and the later reads work
        return real(state_dir)
    monkeypatch.setattr(app_bridge.killswitch, "status", flaky)
    r = b.handle(req("stop", {"cancel_gtt": False}))
    assert len(b.engaged) == 1 and r["ok"] is True and r["already"] is False and r["halt"]["by"] == "phone:pixel"


def test_if_the_state_is_still_unreadable_afterwards_the_answer_never_claims_it_stopped(b, monkeypatch):
    def always(state_dir):
        raise ValueError("invalid bytes")
    monkeypatch.setattr(app_bridge.killswitch, "status", always)
    r = b.handle(req("stop", {"cancel_gtt": False}))
    assert len(b.engaged) == 1 and r["ok"] is False and "kill-switch" in r["refused"]


def test_a_halt_file_with_invalid_bytes_counts_as_halted_and_a_stop_still_engages(b, tmp_path):
    killswitch.path(b.state_dir).write_bytes(b"\xff\xfe\x00 not utf-8")
    assert killswitch.status(b.state_dir) == {"at": None, "by": "unknown"}
    r = b.handle(req("stop", {"cancel_gtt": False}))
    assert r["ok"] is True and r["already"] is True and len(b.engaged) == 1


def test_twenty_stops_in_ten_seconds_engage_once_and_the_rest_are_answered_from_the_first(b):
    first = b.handle(req("stop", {"cancel_gtt": False}))
    assert first["ok"] is True and len(b.engaged) == 1 and "Already stopped." not in first["summary"]
    for i in range(19):
        b.clock_fake.advance(0.5)
        r = b.handle(req("stop", {"cancel_gtt": False}))
        assert r["ok"] is True and r["already"] is True and r["summary"].startswith("Already stopped.")
        assert r["halt"] == first["halt"]
    assert len(b.engaged) == 1


def test_a_stop_after_sixty_seconds_engages_again(b):
    b.handle(req("stop", {"cancel_gtt": False}))
    b.clock_fake.advance(59)
    b.handle(req("stop", {"cancel_gtt": False}))
    assert len(b.engaged) == 1
    b.clock_fake.advance(2)
    b.handle(req("stop", {"cancel_gtt": False}))
    assert len(b.engaged) == 2


def test_when_the_halt_file_is_gone_the_next_stop_always_engages(b):
    b.handle(req("stop", {"cancel_gtt": False}))
    killswitch.path(b.state_dir).unlink()
    r = b.handle(req("stop", {"cancel_gtt": False}))
    assert len(b.engaged) == 2 and r["ok"] is True and r["already"] is False and "Already stopped." not in r["summary"]


def test_a_stop_that_also_asks_for_the_gtts_to_be_cancelled_is_never_swallowed(b):
    b.handle(req("stop", {"cancel_gtt": False}))
    b.handle(req("stop", {"cancel_gtt": True}))
    assert [c["cancel_gtt"] for c in b.engaged] == [False, True]
    b.handle(req("stop", {"cancel_gtt": False}))   # the GTTs were already asked for: nothing more to do
    assert len(b.engaged) == 2


def test_a_stop_whose_engage_raised_is_not_remembered_as_done(b):
    b.engage_fake.mode = "raise_after_halt"
    b.handle(req("stop", {"cancel_gtt": False}))
    b.engage_fake.mode = "ok"
    b.handle(req("stop", {"cancel_gtt": False}))
    assert len(b.engaged) == 2


def test_the_coalesced_answer_carries_no_new_engine_work(b):
    b.handle(req("stop", {"cancel_gtt": False}))
    order_before = list(b.engage_fake.order)
    b.handle(req("stop", {"cancel_gtt": False}))
    assert b.engage_fake.order == order_before


def test_a_wrong_device_cannot_burn_the_owners_code(b, key, other_key):
    code = review_code(b)   # pixel's
    attempt = approve_req(b, other_key, code, device="other")
    assert refused(b.handle(attempt), REVIEW_AGAIN)
    assert b.handle(approve_req(b, key, code))["ok"] is True   # still valid for its owner


def test_a_second_device_reviewing_the_same_offer_does_not_replace_the_first_devices_code(b, key, other_key):
    code_a = review_code(b)
    code_b = review_code(b, device="other")
    assert code_a != code_b
    assert b.handle(approve_req(b, other_key, code_b, device="other"))["ok"] is True
    b.approvals.offers[OFFER]["status"] = "pending"
    assert b.handle(approve_req(b, key, code_a))["ok"] is True   # the first device's code still works


def test_approve_while_halted_is_refused_before_the_code_is_taken(b, key):
    code = review_code(b)
    halt_file(b.state_dir)
    r = b.handle(approve_req(b, key, code))
    assert r["ok"] is False and "HALT is set" in r["refused"] and b.approvals.approved == []
    assert ("approve", OFFER) not in b.approvals.calls   # the engine was not even asked
    killswitch.path(b.state_dir).unlink()   # the test's own removal of the file (the phone cannot do this)
    assert b.handle(approve_req(b, key, code))["ok"] is True   # the code was not used up by the refusal


def test_approve_with_an_unreadable_halt_state_is_refused_not_guessed(b, key, monkeypatch):
    code = review_code(b)

    def boom(state_dir, what=""):
        raise OSError(SECRET_TEXT)
    monkeypatch.setattr(app_bridge.killswitch, "reason", boom)
    r = b.handle(approve_req(b, key, code))
    assert refused(r, COULD_NOT) and b.approvals.approved == [] and SECRET_TEXT not in json.dumps(r)


def _age_file(path, b, seconds):
    t = b.now().timestamp() - seconds
    os.utime(path, (t, t))


def test_a_pass_removes_two_thousand_junk_files_from_the_requests_folder(b):
    d = app_feed.app_dir(b.state_dir) / "requests"
    d.mkdir(parents=True, exist_ok=True)
    for i in range(2000):
        (d / f"junk{i}.bin").write_bytes(b"x")
        _age_file(d / f"junk{i}.bin", b, 10)
    rid = put(b, "reject", {"offer": OFFER})
    assert run_tick(b) == 1
    assert [p.name for p in d.iterdir()] == []
    assert result(b, rid)["ok"] is True


def test_with_twenty_thousand_valid_files_one_pass_reads_five_hundred_and_a_stop_among_them_is_engaged_first(b):
    d = app_feed.app_dir(b.state_dir) / "requests"
    stop = put(b, "stop", {"cancel_gtt": False})          # written FIRST (the oldest of all); a Stop has its own folder
    for p in (d / "stop").iterdir():
        _age_file(p, b, 50)
    for _ in range(20_000):
        r = app_requests.new_request("reject", "pixel", {"offer": OFFER}, b.now())
        path = d / f"{r['id']}.json"
        path.write_text(json.dumps(r))
        _age_file(path, b, 1)
    n = b.tick()
    assert n == 501 and len(b.engaged) == 1 and b.engage_fake.order[0] == "engage"   # the stop was found and engaged in the first pass
    assert app_requests.load_result(b.state_dir, stop)["ok"] is True
    assert sum(1 for _ in os.scandir(d)) == 20_000 - 500 + 1       # (+1: the stop folder)
    assert b.drain(30)


def test_entries_that_cannot_be_removed_are_counted_and_the_pass_goes_on(b, caplog):
    d = app_feed.app_dir(b.state_dir) / "requests"
    d.mkdir(parents=True, exist_ok=True)
    (d / "weird-dir").mkdir()
    (d / "weird-link").symlink_to(b.state_dir)
    rid = put(b, "reject", {"offer": OFFER})
    with caplog.at_level("WARNING"):
        assert run_tick(b) == 1
    assert (d / "weird-dir").is_dir() and (d / "weird-link").is_symlink() and result(b, rid)["ok"]
    assert "2 entries" in caplog.text and "weird" not in caplog.text


# the sentences the engine's review / approve / reject really raise (live_offers.py), with a symbol and numbers filled in
ENGINE_SENTENCES = [
    "No such offer.", "This offer is already rejected.", "This offer is already done.", "This offer is already expired.",
    "Review the offer first (the final price, cash and every check), then approve it.",
    "No price for SAMPLEA right now: nothing placed.", "This offer is no longer available.",
    "GROWW_LIVE_ORDERS is off: real orders are disabled.",
    "HALT is set since 14 Dec 09:00 IST (kill switch, by phone:pixel): refusing to place an approved order. Release with: "
    "python -m trading_agent kill-switch --release",
    "Today's budget is used up: 1,000.00 of 1,000.00 (this order would be 20.80).",
    "The price moved 3.2% since the offer was made (10.40 then, 10.74 now): review it again.",
    "The market is closed: orders go out from 09:15 to 15:30 IST on trading days.",
]
HOSTILE_REFUSALS = ["boom https://broker.example.test/api?key=KEY123456789", "failed: Bearer abcdefabcdefabcdefabcdefabcd",
                    "token=SUPERSECRETVALUE1 was refused", "read /opt/trading-agent/.env failed for me@example.test"]


@pytest.mark.parametrize("sentence", ENGINE_SENTENCES)
@pytest.mark.parametrize("kind", ["review", "reject", "approve"])
def test_the_engines_own_sentences_pass_through_intact(b, key, sentence, kind):
    if kind == "review":
        b.approvals.review = lambda oid: (_ for _ in ()).throw(Refused(sentence))
        r = b.handle(req("review", {"offer": OFFER}, at=b.now()))
    elif kind == "reject":
        b.approvals.reject = lambda oid, via: (_ for _ in ()).throw(Refused(sentence))
        r = b.handle(req("reject", {"offer": OFFER}))
    else:
        code = review_code(b)
        b.approvals.approve_error = Refused(sentence)
        r = b.handle(approve_req(b, key, code))
    assert refused(r, sentence)


@pytest.mark.parametrize("text", HOSTILE_REFUSALS)
@pytest.mark.parametrize("kind", ["review", "reject", "approve"])
def test_a_hostile_refusal_text_is_cleaned_in_the_result_and_the_log(b, key, text, kind):
    if kind == "review":
        b.approvals.review = lambda oid: (_ for _ in ()).throw(Refused(text))
        rid = put(b, "review", {"offer": OFFER})
    elif kind == "reject":
        b.approvals.reject = lambda oid, via: (_ for _ in ()).throw(Refused(text))
        rid = put(b, "reject", {"offer": OFFER})
    else:
        code = review_code(b)
        b.approvals.approve_error = Refused(text)
        r = approve_req(b, key, code)
        rid = put(b, "approve", r["args"])
    assert run_tick(b) == 1
    out = result(b, rid)
    log_text = (b.state_dir / app_bridge.LOG_FILE).read_text(encoding="utf-8")
    for bad in ("example.test", "KEY123456789", "abcdefabcdef", "SUPERSECRETVALUE1", "/opt/trading-agent", "me@"):
        assert bad not in json.dumps(out) and bad not in log_text, bad
    assert out["ok"] is False and out["refused"]


# -- task 7, commit 4: no module is first imported after the start ---------------------------------------------------------
_NO_LATE_IMPORTS = r'''
import base64, os, socket, sys, tempfile
from datetime import datetime, timezone
from pathlib import Path
for k in list(os.environ):                      # the sandbox's own proxy is on loopback: nothing may find a way out through it
    if "proxy" in k.lower():
        del os.environ[k]
sys.path.insert(0, sys.argv[1])
live = sys.argv[2] == "live"
import requests.adapters
http_attempts = []
def refuse(self, request, **kw):
    http_attempts.append(1)
    raise requests.ConnectionError("blocked")
requests.adapters.HTTPAdapter.send = refuse
real_connect = socket.socket.connect
def connect(self, address):
    if not (isinstance(address, tuple) and address[0] in ("127.0.0.1", "::1", "localhost")):
        raise OSError("blocked")
    return real_connect(self, address)
socket.socket.connect = connect
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from trading_agent import app_auth, app_bridge, app_keys, app_requests
from trading_agent.config import Settings
tmp = Path(tempfile.mkdtemp(prefix="nolate-"))
settings = Settings(
    anthropic_api_key="test", claude_model="claude-opus-5-5", market="in", data_source="nse", broker="groww", quiver_api_key="qk",
    groww_access_token=None, groww_api_key="FAKEKEY-not-real", groww_api_secret="FAKESECRET-not-real", groww_totp_secret=None,
    groww_live_orders=live, groww_exchange="NSE", alpaca_key_id=None, alpaca_secret=None,
    alpaca_base_url="https://paper-api.alpaca.markets", watch_investor="x", watch_source="congress", paper_starting_cash=80_000,
    auto_trade=False, resend_api_key=None, notify_email_to=None, notify_email_from="x <a@b.c>", notify_webhook_url=None,
    state_dir=tmp / "state", live_approval=True)
settings.state_dir.mkdir()
env = tmp / "dotenv"
env.write_text(f"AUTO_TRADE=false\nGROWW_LIVE_ORDERS={'true' if live else 'false'}\n", encoding="utf-8")
bridge = app_bridge.build(settings, dotenv=env)
assert "trading_agent.groww" in sys.modules and "trading_agent.runner" in sys.modules, "the stop path is not loaded at build"
start = set(sys.modules)
bridge.views._spawn = lambda fn: fn()          # the background reads run here and now, so what they import is seen
app_auth.add_device(settings.state_dir, "pixel")
pub = base64.b64encode(ec.generate_private_key(ec.SECP256R1()).public_key().public_bytes(
    serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).decode()
def put(kind, args):
    app_requests.write_request(settings.state_dir, app_requests.new_request(kind, "pixel", args, datetime.now(timezone.utc)))
put("pair", {"pubkey": pub})
bridge.tick(); bridge.drain(60)
assert app_auth.confirm_key(settings.state_dir, "pixel", app_keys.fingerprint(pub), app_keys.fingerprint) == "confirmed"
for kind, args in (("review", {"offer": "a1b2c3d4e5f6"}), ("reject", {"offer": "a1b2c3d4e5f6"}), ("lookup", {"symbol": "ITC"}),
                   ("lookup", {"screen": "NIFTY50"}), ("lookup", {"screen": "HOLDINGS"}), ("lookup", {"screen": "DEALS"}),
                   ("lookup", {"screen": "SP500_US"}), ("lookup", {"screen": "FTSE100_UK"}), ("lookup", {"screen": "TOPIX100_JP"}),
                   ("approve", {"offer": "a1b2c3d4e5f6", "code": "c", "at": "2026-12-14T09:00:00Z", "sig": "s"}),
                   ("stop", {"cancel_gtt": True})):
    put(kind, args)
    bridge.tick(); bridge.drain(60)
bridge.refresh_all(); bridge.drain(120)
bridge.close()
late = sorted(m for m in sys.modules if m.startswith("trading_agent") and m not in start)
print("LATE:" + ",".join(late))
print("HTTP:" + str(len(http_attempts)))
'''


@pytest.mark.parametrize("mode", ["dry", "live"])
def test_no_trading_agent_module_is_first_imported_after_the_bridge_is_built(mode, tmp_path):
    """A fresh interpreter: build, then one request of every kind (a Stop with real orders on reaches ``make_groww``, whose
    login is blocked here) and a full views pass. Whatever they import must already be loaded."""
    script = tmp_path / "late_imports.py"
    script.write_text(_NO_LATE_IMPORTS, encoding="utf-8")
    r = subprocess.run([sys.executable, str(script), str(ROOT), mode], capture_output=True, text=True, timeout=240,
                       cwd=tmp_path, env={k: v for k, v in os.environ.items() if "proxy" not in k.lower()})
    assert r.returncode == 0, r.stderr[-2000:]
    line = next(ln for ln in r.stdout.splitlines() if ln.startswith("LATE:"))
    assert line == "LATE:", line



def test_a_pair_request_stamped_before_the_new_window_opened_is_refused(b):
    app_auth.add_device(b.state_dir, "late", T0)
    b.clock_fake.advance(3600)
    assert app_auth.reopen_pairing(b.state_dir, "late", b.now())   # the owner ran pair-again now
    _, pub = _key()
    old = req("pair", {"pubkey": pub}, device="late", at=b.now() - timedelta(seconds=30))   # accepted with the OLD secret earlier
    assert refused(b.handle(old), "The pairing time has passed. Run app-device pair-again on the server.")
    assert app_auth.pubkey_of(b.state_dir, "late") is None and b.notices.sent == []
    assert b.handle(req("pair", {"pubkey": pub}, device="late", at=b.now()))["ok"] is True


# -- fix round 1: a Stop is never swallowed ------------------------------------------------------------------------------------
@pytest.mark.parametrize("change", [
    {"groww": "could not reach Groww (GrowwTokenUnavailable: x): CHECK THE GROWW APP FOR OPEN ORDERS"},
    {"groww": "could not list today's orders (OSError: x): CHECK THE GROWW APP"},
    {"groww": "no Groww client given: check the Groww app for open orders"},
    {"orders_failed": ["SELL 1 SAMPLEA (id GMK1, ref VT-1): RuntimeError: x"]},
    {"gtts_failed": ["SAMPLEA qty 1 trigger 9 (id S1): RuntimeError: x"]},
    {"gtts_error": "could not list GTTs (OSError: x)"},
    {"gtts_state_error": "GTT records not updated (OSError: x)"},
    {"token": "could not delete the cached token (x)"},
    {"watch": "could not stop this process's watch (RuntimeError: x); a separate watch service idles from its next tick"},
])
def test_an_engage_that_left_something_undone_is_never_remembered_so_the_next_stop_runs_again(b, change):
    b.engage_fake.report = {**Engage.clean_report("phone:pixel"), **change}
    b.handle(req("stop", {"cancel_gtt": False}))
    b.clock_fake.advance(5)
    b.engage_fake.report = None
    b.handle(req("stop", {"cancel_gtt": False}))
    assert len(b.engaged) == 2


def test_a_stop_file_made_again_by_another_path_is_not_the_one_that_was_answered_for(b):
    b.handle(req("stop", {"cancel_gtt": False}))
    killswitch.path(b.state_dir).unlink()
    killswitch.path(b.state_dir).write_text(json.dumps({"at": "2026-12-14T12:00:00+05:30", "by": "terminal", "cancel_gtt": False}))
    b.clock_fake.advance(5)
    r = b.handle(req("stop", {"cancel_gtt": False}))
    assert len(b.engaged) == 2 and not r["summary"].startswith("Already stopped.")


def test_twenty_stops_after_a_clean_engage_run_it_once_and_the_same_stop_file_keeps_them_answered(b):
    for _ in range(20):
        b.handle(req("stop", {"cancel_gtt": False}))
        b.clock_fake.advance(0.5)
    assert len(b.engaged) == 1


def test_a_reject_put_into_the_stop_folder_is_removed_and_never_carried_out(b):
    sd = app_feed.app_dir(b.state_dir) / "requests" / "stop"
    sd.mkdir(parents=True, exist_ok=True)
    r = app_requests.new_request("reject", "pixel", {"offer": OFFER}, b.now())
    (sd / f"{r['id']}.json").write_text(json.dumps(r))
    assert run_tick(b) == 0
    assert b.approvals.rejected == [] and list(sd.iterdir()) == [] and app_requests.load_result(b.state_dir, r["id"]) is None


def test_twenty_thousand_non_stop_files_in_the_stop_folder_and_the_owners_stop_written_first_engage_it_in_the_first_pass(b):
    stop = put(b, "stop", {"cancel_gtt": False})
    sd = app_feed.app_dir(b.state_dir) / "requests" / "stop"
    for p in sd.iterdir():
        _age_file(p, b, 50)
    for _ in range(20_000):
        r = app_requests.new_request("reject", "pixel", {"offer": OFFER}, b.now())
        path = sd / f"{r['id']}.json"
        path.write_text(json.dumps(r))
        _age_file(path, b, 1)
    assert b.tick() == 1 and len(b.engaged) == 1
    assert app_requests.load_result(b.state_dir, stop)["ok"] is True
    assert list(sd.iterdir()) == [] and b.approvals.rejected == []


# -- final fix wave: a review of an order that cannot be approved issues no code -----------------------------------------------
CANNOT_APPROVE_NOW = "This order cannot be approved right now."


def test_a_review_with_a_failed_check_gives_no_code_and_says_so_plainly(b, key):
    b.approvals.review_checks = [("price", True, "10.50 now against 10.40 in the offer (0.96% moved)"),
                                 ("market", False, "The market is closed: offers are valid only while it is open.")]
    r = b.handle(req("review", {"offer": OFFER}))
    assert r["ok"] is False and "code" not in r and "code_expires_in" not in r
    assert r["cannot_approve"] == CANNOT_APPROVE_NOW
    assert r["offer"]["id"] == OFFER and [c["ok"] for c in r["checks"]] == [True, False]
    assert r["checks"][1]["text"] == "The market is closed: offers are valid only while it is open."
    # nothing was remembered: no signature, however good, approves from this review
    at = iso(b.now())
    assert refused(b.handle(req("approve", {"offer": OFFER, "code": "x" * 32, "at": at, "sig": _sign(key, OFFER, "x" * 32, at)})), REVIEW_AGAIN)
    assert b.approvals.approved == []


@pytest.mark.parametrize("status", ["done", "expired", "rejected", "executing", "placed", "failed"])
def test_a_review_of_an_offer_that_is_not_pending_gives_no_code(b, status):
    b.approvals.offers[OFFER]["status"] = status
    r = b.handle(req("review", {"offer": OFFER}))   # (the fake engine says ok: the bridge looks at the offer too)
    assert "code" not in r and r["cannot_approve"] == CANNOT_APPROVE_NOW and r["offer"]["status"] == status
    assert r["offer"]["id"] == OFFER and r["checks"]


def test_a_passing_review_of_a_pending_offer_still_gets_a_code_and_no_cannot_approve_text(b, key):
    r = b.handle(req("review", {"offer": OFFER}))
    assert r["ok"] is True and "code" in r and "cannot_approve" not in r
    assert b.handle(approve_req(b, key, r["code"]))["ok"] is True


def test_a_failed_review_does_not_replace_an_earlier_good_code(b, key):
    code = review_code(b)
    b.approvals.review_checks = [("price", False, "the price moved 3.2% (limit 2%): ask for a new offer")]
    assert "code" not in b.handle(req("review", {"offer": OFFER}))
    b.approvals.review_checks = [("price", True, "ok")]
    assert b.handle(approve_req(b, key, code))["ok"] is True   # the earlier code is untouched; the approve re-checks everything


def test_a_stop_with_an_unconfirmed_order_is_not_clean_and_says_so(b):
    rep = Engage.clean_report("phone:pixel")
    rep["orders_unknown"] = ["BUY 4 SAMPLEA (ref AP-A1B2C3D4E5F6)"]
    rep["orders_unknown_how"] = ["not_found_open"]
    b.engage_fake.report = rep
    r = b.handle(req("stop", {"cancel_gtt": False}))
    assert r["ok"] is True
    assert ("NOT CONFIRMED: BUY 4 SAMPLEA: outcome not known; looked up at Groww and not found open: CHECK THE GROWW APP") in r["summary"]
    assert "AP-A1B2C3D4E5F6" not in r["summary"]                   # the phone never shows a reference or an id (its cleaning rule)
    assert "Orders not confirmed (outcome not known): 1." in r["summary"] and "No open orders at Groww." not in r["summary"]
    b.clock_fake.advance(0.5)
    b.handle(req("stop", {"cancel_gtt": False}))                # a further Stop runs the engine again
    assert len(b.engaged) == 2


def test_a_stop_whose_approvals_file_could_not_be_read_is_not_clean_either(b):
    rep = Engage.clean_report("phone:pixel")
    rep["unknown_error"] = f"the approvals file could not be read at /home/idev/state: {SECRET_TEXT}"
    b.engage_fake.report = rep
    r = b.handle(req("stop", {"cancel_gtt": False}))
    assert "approvals file could not be read: orders of unknown outcome cannot be listed" in r["summary"]
    assert SECRET_TEXT not in json.dumps(r) and "/home/idev" not in json.dumps(r)
    b.clock_fake.advance(0.5)
    b.handle(req("stop", {"cancel_gtt": False}))
    assert len(b.engaged) == 2


def test_a_clean_stop_with_no_unconfirmed_order_is_still_remembered(b):
    b.handle(req("stop", {"cancel_gtt": False}))
    b.clock_fake.advance(0.5)
    b.handle(req("stop", {"cancel_gtt": False}))
    assert len(b.engaged) == 1


def test_an_order_found_after_it_was_marked_not_placed_carries_its_note_through_the_phones_answer(b, key):
    code = review_code(b)
    real = b.approvals.approve

    def late(oid, via):
        o = real(oid, via)
        o.update(status="done", filled=5, fill_price=10.0, error="Found at Groww after it was marked not placed. Check Groww now.")
        return o
    b.approvals.approve = late                       # type: ignore[method-assign]
    out = b.handle(approve_req(b, key, code))
    assert out["ok"] is True and out["offer"]["status"] == "done"
    assert out["offer"]["error"] == "Found at Groww after it was marked not placed. Check Groww now."


def test_a_hostile_reason_in_the_stop_report_never_reaches_the_phone(b):
    rep = Engage.clean_report("phone:pixel")
    rep["orders_unknown"] = ["BUY 4 SAMPLEA (ref AP-A1B2C3D4E5F6)"]
    rep["orders_unknown_how"] = [f"{SECRET_TEXT} /home/idev/x"]
    b.engage_fake.report = rep
    r = b.handle(req("stop", {"cancel_gtt": False}))
    assert "NOT CONFIRMED: BUY 4 SAMPLEA: outcome not known; looked up at Groww and not found open" in r["summary"]
    assert SECRET_TEXT not in json.dumps(r) and "/home/idev" not in json.dumps(r)


def test_an_exception_after_the_order_was_claimed_is_the_unknown_answer_never_a_plain_refusal(b, key):
    for status in ("executing", "unknown", "placed", "done"):
        code = review_code(b)
        real = b.approvals.approve

        def sent_then_boom(oid, via, _real=real, _status=status):
            _real(oid, via)
            b.approvals.offers[oid]["status"] = _status
            raise RuntimeError(f"{SECRET_TEXT} the result could not be written")
        b.approvals.approve = sent_then_boom              # type: ignore[method-assign]
        out = b.handle(approve_req(b, key, code))
        assert out["ok"] is False and out["unknown"] == app_bridge.ORDER_UNKNOWN and "refused" not in out, (status, out)
        assert out["offer"]["status"] == status and SECRET_TEXT not in json.dumps(out)
        b.approvals.approve = real                        # type: ignore[method-assign]
        b.approvals.offers[OFFER]["status"] = "pending"


def test_an_exception_before_the_claim_is_still_a_plain_refusal(b, key):
    code = review_code(b)
    b.approvals.approve_error = RuntimeError("boom")
    out = b.handle(approve_req(b, key, code))
    assert out["ok"] is False and out["refused"] == COULD_NOT and "unknown" not in out


def test_an_exception_when_the_offer_cannot_be_read_afterwards_is_unknown_not_refused(b, key):
    code = review_code(b)

    real_get = b.approvals.book.get
    state = {"after": False}

    def boom(oid, via):
        state["after"] = True
        raise RuntimeError("boom")

    def unreadable(oid):
        if state["after"]:
            raise OSError("unreadable")
        return real_get(oid)
    b.approvals.approve = boom                            # type: ignore[method-assign]
    b.approvals.book.get = unreadable                     # type: ignore[method-assign]
    out = b.handle(approve_req(b, key, code))
    assert out["ok"] is False and out["unknown"] == app_bridge.ORDER_UNKNOWN and "refused" not in out
