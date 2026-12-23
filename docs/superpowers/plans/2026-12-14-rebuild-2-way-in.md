# Rebuild Stage 2: The Phone's Way In Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The server side the Android app needs: new read routes, a keyless process that accepts six kinds of request, a bridge service that carries them out through the existing engine, and pairing with a fingerprint-protected key.

**Architecture:** Three processes. `app_api` (exists) stays GET-only and serves files from `state/app/`. `app_actions` (new) authenticates a device and can only write a request file. `app_bridge` (new) runs with the engine's settings, writes the view files, reads requests about once a second, calls the existing `killswitch.engage` and `Approvals.review/approve/reject`, and writes results. The two phone-facing processes import no engine code and never see `.env`.

**Tech Stack:** Python 3.15 standard library (`http.server`, `hmac`, `secrets`, `json`), `cryptography` for ECDSA P-256 verification (bridge only), `segno` for the terminal pairing code (CLI only), pytest with fakes, systemd.

**Spec:** `docs/superpowers/specs/2026-12-14-idev25-rebuild-design.md` (sections "The way in for the phone", "Modes", "Approve, step by step", "Stop").

> **As built (2026-12-14).** This plan is now a record of what was built, brought to the code as it stands; the code and the
> runbook (section 18) are the authority where they differ from a line written before the build. What changed on the way, and
> why: a Stop is never refused for age and has its own folder (`requests/stop`) and its own rate allowance; the phone's key is
> stored unconfirmed and the owner confirms it on the server by typing the code from the PHONE's own screen
> (`app-device confirm`), after which `pair-again` gives the device a NEW secret; the approval signature is version 2 and covers the mode,
> buy or sell, the share and the quantity as well as the offer, the code and the time; a review whose checks fail issues no
> code; the pairing link carries both service addresses (`server=` for the actions service, `api=` for the read service) and
> the phone reaches both over plain `http` on the server's Tailscale address; both services cap connections (48 in all, 8 per
> address) and give each request 10 seconds. The history (reviews, fix rounds, accepted risks) is in the build ledger kept in
> the working folder `.superpowers/sdd/2026-12-14-rebuild-2-way-in/` (`progress.md` and the task reports; it is not part of the repository).

## Global Constraints

- `app_api.py` and `app_actions.py` import nothing from `config`, `runner`, `groww`, `broker`, `ui`, `live_offers`, `live_approval`, `killswitch` or `cli`, directly or through another module. They read no `.env`.
- `app_api.py` answers GET only. `app_actions.py` answers POST only, on exactly `/v1/stop`, `/v1/review`, `/v1/approve`, `/v1/reject`, `/v1/pair`, `/v1/lookup`.
- The bridge never logs in to Groww. It never calls `App.my_portfolio`, `App.refresh_from_groww`, `App.groww_test`, `App.snapshot` or `App.lookup`, and never reads `App.broker`, `App.paper_only` or `App.holding` (the audit showed each of these builds the broker, which can ask Groww for a login token: `docs/design/rebuild/audit/README.md`).
- A request older than 60 seconds (by the time the actions process stamped on it) is answered "This request is too old. Try again." and not acted on, except a Stop, which is never refused for age: a late Stop is carried out and its answer says it came late. Each request id is accepted once.
- A review code is valid for 120 seconds, for one offer, one device, one use, and only in the approvals mode, with the device key and for the order (mode, side, share, quantity) it was reviewed with. A review whose checks fail, or of an offer that is no longer pending, issues no code.
- The pairing window is 600 seconds from `app-device add` (or `app-device pair-again`).
- Approval is recorded as `via="phone"`. Stop is recorded as `by="phone:<device name>"`.
- The kill switch cannot be released through any of this.
- Secrets, tokens, keys and reply bodies never appear in logs, results or error text. Errors shown to the phone are the engine's own refusal sentences or one of the fixed strings in this plan.
- Tests use fakes only: a fake `Approvals`, a fake clock, temporary folders. No network.
- Do not run the full suite on the server; run it locally and in CI. `ruff`, `mypy` and `pytest` stay green.
- Times are IST in files the phone reads (`trading_agent.timezones.IST`), UTC inside requests.

## Review Focus

1. A request file half-written when the bridge reads it. Expectation: it is skipped this pass and read on the next, never treated as garbage and deleted. Task 1.
2. The bridge restarting between review and approve. Expectation: the code is gone, approve is refused with "Review this order again.", and nothing is placed. Task 5.
3. Two approve requests for one offer in the same second (double tap, or phone and Telegram together). Expectation: one order; the other gets the engine's "already" sentence. Task 5.
4. The server's clock and the phone's clock differing by a few minutes. Expectation: the 60-second rule uses the time the actions process stamped, not the phone's; the phone's time inside the signed message is checked only to be within 5 minutes. Task 2 and Task 5.
5. A full disk or an unwritable `requests/` folder. Expectation: the actions process answers 503 with "The server cannot take requests right now." and the phone never sees a request id that will not be answered. Task 2.

---

### Task 1: The request and result files

**Files:**
- Create: `trading_agent/app_requests.py`
- Test: `tests/test_app_requests.py`

**Interfaces:**
- Consumes: `app_feed.app_dir(state_dir) -> Path`, `app_feed._write_private(path, body)`.
- Produces:
  - `KINDS = ("stop", "review", "approve", "reject", "pair", "lookup")`, `MAX_AGE_S = 60`, `REQUESTS_DIR = "requests"`, `RESULTS_DIR = "results"`, `KEEP_RESULTS_S = 3600`.
  - `new_request(kind: str, device: str, args: dict[str, Any], now: datetime) -> dict[str, Any]` returns `{"id": <32 hex>, "kind", "device", "at": <UTC ISO seconds>, "args"}`; raises `ValueError` for an unknown kind, a device name that is not 1 to 64 printable characters without white space at either end (`app_auth.add_device` allows 1 to 40, so every name it accepts passes), or args that are not a flat dict of str, int, float, bool or None with at most 8 keys (names of 1 to 32 characters), whole numbers below 2**53 and 512 characters per value.
  - `write_request(state_dir: Path, req: dict[str, Any]) -> Path` writes `requests/<id>.json` atomically (temporary name, then rename), mode 0600, in a folder that is owner-only and not a link. A Stop is written into the sub-folder `requests/stop/` instead, which holds Stop requests only.
  - `read_pending(state_dir: Path, now: datetime, stats: dict | None = None) -> list[dict[str, Any]]` returns well-formed requests oldest first and removes each file it returns. It reads `requests/stop/` first and fully, then at most 500 of the newest other files, looks at no more than 50,000 directory entries a pass, and reads no file over 64 KiB. In `requests/stop/` a file with its final name that is not a well-formed Stop (bad JSON, another kind, another id, too big) is deleted AT ONCE and never returned; a file that merely cannot be opened right now (permission, too many open files) is never deleted. Elsewhere a file that does not parse is left alone if it is under 5 seconds old and deleted otherwise; any file whose name is not `<32 hex>.json` is junk, removed after 5 seconds (the writer's own temporary name after 60 seconds); links, folders and pipes are never followed or removed, only counted in `stats`. A request older than `MAX_AGE_S` is removed and returned with `"expired": True`. `count_pending(state_dir, limit)` counts the entries of `requests/` (not the Stop folder), no further than `limit`.
  - `write_result(state_dir: Path, req_id: str, body: dict[str, Any]) -> None` writes `results/<id>.json`.
  - `load_result(state_dir: Path, req_id: str) -> dict[str, Any] | None`; `None` for an id that is not 32 hex characters or has no file.
  - `sweep_results(state_dir: Path, now: datetime) -> int` deletes results older than `KEEP_RESULTS_S`.

- [ ] **Step 1: Write the failing tests**

```python
from datetime import datetime, timedelta, timezone
import json, os
import pytest
from trading_agent import app_requests as rq
from trading_agent.app_feed import app_dir

NOW = datetime(2026, 12, 14, 8, 0, 0, tzinfo=timezone.utc)

def test_round_trip_oldest_first_and_removed(tmp_path):
    a = rq.new_request("stop", "pixel", {}, NOW)
    b = rq.new_request("reject", "pixel", {"offer": "a1b2c3d4e5f6"}, NOW + timedelta(seconds=1))
    rq.write_request(tmp_path, b); rq.write_request(tmp_path, a)
    got = rq.read_pending(tmp_path, NOW + timedelta(seconds=2))
    assert [g["id"] for g in got] == [a["id"], b["id"]] and not any(g.get("expired") for g in got)
    assert rq.read_pending(tmp_path, NOW + timedelta(seconds=3)) == []

def test_old_requests_come_back_marked_expired(tmp_path):
    rq.write_request(tmp_path, rq.new_request("approve", "pixel", {"offer": "a1b2c3d4e5f6"}, NOW))
    assert rq.read_pending(tmp_path, NOW + timedelta(seconds=61))[0]["expired"] is True

def test_a_half_written_file_waits_then_goes(tmp_path):
    d = app_dir(tmp_path) / rq.REQUESTS_DIR; d.mkdir(parents=True)
    p = d / ("a" * 32 + ".json"); p.write_text('{"id": "a')
    assert rq.read_pending(tmp_path, NOW) == [] and p.exists()
    old = (datetime.now(timezone.utc) - timedelta(seconds=10)).timestamp(); os.utime(p, (old, old))
    assert rq.read_pending(tmp_path, NOW) == [] and not p.exists()

@pytest.mark.parametrize("kind,device,args", [("release", "p", {}), ("stop", "", {}), ("stop", "p", {"a": {"b": 1}}),
                                              ("stop", "p", {"a": "x" * 513}), ("stop", "p", {str(i): i for i in range(9)})])
def test_bad_requests_are_refused(kind, device, args):
    with pytest.raises(ValueError):
        rq.new_request(kind, device, args, NOW)

def test_results(tmp_path):
    rq.write_result(tmp_path, "b" * 32, {"ok": True})
    assert rq.load_result(tmp_path, "b" * 32) == {"ok": True}
    for bad in ("../x", "b" * 31, "B" * 32, "", "b" * 32 + ".json"):
        assert rq.load_result(tmp_path, bad) is None
    assert (app_dir(tmp_path) / rq.RESULTS_DIR / ("b" * 32 + ".json")).stat().st_mode & 0o077 == 0

def test_files_other_than_32_hex_json_are_ignored(tmp_path):
    d = app_dir(tmp_path) / rq.REQUESTS_DIR; d.mkdir(parents=True)
    (d / "notes.txt").write_text("x"); (d / "short.json").write_text(json.dumps({"id": "short"}))
    assert rq.read_pending(tmp_path, NOW) == [] and (d / "notes.txt").exists()
```

- [ ] **Step 2: Run them and see them fail**

Run: `python -m pytest tests/test_app_requests.py -q`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `app_requests.py`** with the interface above. It imports only the standard library and `app_feed`.

- [ ] **Step 4: Run them and see them pass**

Run: `python -m pytest tests/test_app_requests.py -q`
Expected: all pass (the file has grown well past these first six tests: caps, folder modes, junk rules, the Stop folder).

- [ ] **Step 5: Commit**

```bash
git add trading_agent/app_requests.py tests/test_app_requests.py
git commit -m "phone way in: request and result files"
```

### Task 2: The actions process

**Files:**
- Create: `trading_agent/app_actions.py`
- Modify: `trading_agent/cli.py` (a subcommand `app-actions`, registered the way `app-api` is, and added to `HALT_ALLOWED`)
- Test: `tests/test_app_actions.py`

**Interfaces:**
- Consumes: `app_auth.Authenticator(state_dir).check(secret, client) -> tuple[str | None, int]`, `app_requests.new_request`, `app_requests.write_request`.
- Produces: `make_server(state_dir: Path, host: str, port: int, authenticator: Authenticator | None = None, clock: Callable[[], datetime] | None = None, *, deadline_s=10.0, max_connections=48, max_per_address=8) -> ThreadingHTTPServer`; `add_arguments(p)`; `main(argv: list[str] | None = None) -> int`; default port `8789`, host from `APP_ACTIONS_HOST` (default `127.0.0.1`).
- HTTP contract: `POST /v1/<kind>` with `Authorization: Bearer <secret>` and a JSON object body of at most 4096 bytes. Answers `202 {"request": "<id>"}`. Body fields by kind: `stop` `{"cancel_gtt": bool}`; `review` `{"offer": str}`; `approve` `{"offer": str, "code": str, "at": str, "sig": str}`; `reject` `{"offer": str}`; `pair` `{"pubkey": str}`; `lookup` `{"symbol": str}`. Unknown fields are a 400. Errors: 400 `{"error": "bad request"}` (also for a chunked body, a repeated length, a content type other than `application/json`), 401 `{"error": "unauthorised"}` (no other detail), 404 for any other path, 405 for any other method (body not read), 411 when there is no `Content-Length`, 413 over 4096 bytes, 429 from the authenticator (`{"error": "too many requests"}`: only callers with a WRONG secret count toward the lock-out, so wrong guesses cannot lock the owner out; a Stop has its own allowance of 10 a minute per device, apart from everything else), 503 `{"error": "The server cannot take requests right now."}` when the file cannot be written, and also, for everything except a Stop, when more than 200 requests are already waiting (the bridge is stopped or flooded). Limits: the whole request must arrive within 10 seconds, at most 48 connections at once and at most 8 from one address; an extra connection is closed at once.

- [ ] **Step 1: Write the failing tests**

Model the server fixture on `tests/test_app_api.py` (`Api` class), adding a `post(path, body, secret)` helper.

```python
def test_each_kind_writes_one_request_with_the_device_name(act, tmp_path):
    status, body, _ = act.post("/v1/reject", {"offer": "a1b2c3d4e5f6"}, act.secret)
    assert status == 202 and len(body["request"]) == 32
    got = rq.read_pending(tmp_path, datetime.now(timezone.utc))
    assert [(g["kind"], g["device"], g["args"]) for g in got] == [("reject", "pixel", {"offer": "a1b2c3d4e5f6"})]

def test_the_request_time_is_the_servers_not_the_phones(act, tmp_path):
    act.post("/v1/approve", {"offer": "a1b2c3d4e5f6", "code": "c", "at": "1999-01-01T00:00:00Z", "sig": "s"}, act.secret)
    got = rq.read_pending(tmp_path, datetime.now(timezone.utc))[0]
    assert got["at"].startswith(str(datetime.now(timezone.utc).year)) and got["args"]["at"] == "1999-01-01T00:00:00Z"

@pytest.mark.parametrize("path,body", [("/v1/stop", {"cancel_gtt": "yes"}), ("/v1/review", {}), ("/v1/review", {"offer": 5}),
    ("/v1/approve", {"offer": "a1b2c3d4e5f6"}), ("/v1/reject", {"offer": "a1b2c3d4e5f6", "extra": 1}), ("/v1/pair", {"pubkey": ""}),
    ("/v1/lookup", {"symbol": "a b"}), ("/v1/lookup", {"symbol": "../x"})])
def test_bad_bodies_are_400_and_write_nothing(act, tmp_path, path, body):
    assert act.post(path, body, act.secret)[0] == 400
    assert rq.read_pending(tmp_path, datetime.now(timezone.utc)) == []

def test_no_secret_wrong_secret_other_paths_and_methods(act, tmp_path):
    assert act.post("/v1/stop", {"cancel_gtt": False}, None)[0] == 401
    assert act.post("/v1/stop", {"cancel_gtt": False}, "wrong")[0] == 401
    assert act.post("/v1/release", {}, act.secret)[0] == 404
    assert act.post("/v1/portfolio", {}, act.secret)[0] == 404
    assert act.request("GET", "/v1/stop", act.secret)[0] == 405
    assert rq.read_pending(tmp_path, datetime.now(timezone.utc)) == []

def test_too_large_a_body_is_413_and_unread(act):
    assert act.post_raw("/v1/pair", b"x" * 5000, act.secret)[0] == 413

def test_an_unwritable_folder_is_503_with_the_fixed_sentence(act, tmp_path, monkeypatch):
    monkeypatch.setattr(rq, "write_request", lambda *a, **k: (_ for _ in ()).throw(OSError("disk full /secret/path")))
    status, body, _ = act.post("/v1/stop", {"cancel_gtt": False}, act.secret)
    assert status == 503 and body == {"error": "The server cannot take requests right now."}

def test_the_module_imports_no_engine_code():
    code = "import sys, trading_agent.app_actions; bad = [m for m in sys.modules if m.startswith('trading_agent.') and m.split('.')[1] in {'config','runner','groww','broker','ui','live_offers','live_approval','killswitch','cli'}]; print(bad)"
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, cwd=ROOT)
    assert out.stdout.strip() == "[]", out.stdout + out.stderr
```

Add the same import test for `trading_agent.app_api` if `tests/test_app_api.py` does not already have one.

- [ ] **Step 2: Run them and see them fail**

Run: `python -m pytest tests/test_app_actions.py -q`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `app_actions.py` and the `app-actions` subcommand**

Follow `app_api.py`'s server set-up (request timeout, header limits, no request logging of headers). Validation: `offer` is the offer's id: exactly 12 lower-case hex characters (`^[0-9a-f]{12}$`); the phone shows the 4-character code and sends the id; `symbol` matches `^[A-Z0-9][A-Z0-9&._-]{0,19}$` after upper-casing; `code`, `sig`, `pubkey` are non-empty strings of at most 512 characters; `at` is a non-empty string; `cancel_gtt` is a bool.

- [ ] **Step 4: Run them and see them pass**

Run: `python -m pytest tests/test_app_actions.py tests/test_app_api.py -q`
Expected: pass.

- [ ] **Step 5: Commit**

```bash
git add trading_agent/app_actions.py trading_agent/cli.py tests/test_app_actions.py
git commit -m "phone way in: the actions process (six POST routes, writes a request file and nothing else)"
```

### Task 3: Device keys and pairing

**Files:**
- Create: `trading_agent/app_keys.py`
- Modify: `trading_agent/app_auth.py` (`add_device`, `list_devices`, `revoke`, `_load`; new `set_pubkey`, `pubkey_of`)
- Modify: `trading_agent/cli.py` (`cmd_app_device`), `requirements.txt` (`cryptography>=42,<51`, `segno>=1.6,<2`)
- Test: `tests/test_app_keys.py`, `tests/test_app_auth.py`

**Interfaces:**
- Produces (`app_keys`, used by the bridge only): `approval_message(offer_id: str, code: str, at: str, *, mode: str, side: str, symbol: str, qty: int) -> bytes` returning `f"idev25-approve|v2|{offer_id}|{code}|{at}|{mode}|{side}|{symbol}|{qty}".encode()` (mode `dry`/`live`, side `buy`/`sell`, every field printable ASCII without `|`, qty a positive whole number; the signature covers what is being bought, not only which offer; the bridge puts the four order fields in the review answer as `"sign"` and rebuilds the message from the offer book when it verifies); `verify_approval(pubkey_b64: str, offer_id: str, code: str, at: str, sig_b64: str, *, mode: str, side: str, symbol: str, qty: int) -> bool` (ECDSA P-256 with SHA-256, DER signature, public key as base64 of DER SubjectPublicKeyInfo; `False` for anything malformed, never an exception); `valid_pubkey(pubkey_b64: str) -> bool` (parses and is P-256); `fingerprint(pubkey_b64: str) -> str` (the first 16 hex characters of SHA-256 over the DER bytes, in groups of four: `"3f9a 77c1 0b2e 55d0"`).
- Produces (`app_auth`): `PAIR_WINDOW_S = 600`; `add_device(state_dir, name, now: datetime | None = None) -> str` also stores `"pair_until"` (UTC ISO); `set_pubkey(state_dir: Path, name: str, pubkey_b64: str, now: datetime, requested_at: datetime | None = None) -> str` returns `"stored"`, or the refusal `"no such device"`, `"already paired"`, `"pairing window closed"` or `"invalid key"` (checked in that order; `requested_at`, the server's own stamp on the request, must not be earlier than the moment the window opened, so a request accepted with the OLD secret just before `pair-again` cannot land in the new window); a stored key is NOT confirmed; `pubkey_of(state_dir: Path, name: str) -> str | None`; `approver_key_of(state_dir, name) -> str | None` (the key only when the owner has confirmed it: the one key an approval may be checked against); `confirm_key(state_dir, name, fingerprint_text, fingerprint_fn) -> str` ("confirmed", "no such device", "no key yet" or "the fingerprint does not match"); `reopen_pairing(state_dir, name, now) -> str | None` (forgets the key and its confirmation, opens a new window and returns a NEW secret); `check_device_name(name)` (1 to 40 printable characters, no white space at either end); `list_devices` rows gain `"pubkey": str | None` and `"confirmed": bool`. `app_auth` must not import `app_keys` or `cryptography` (the phone-facing processes import `app_auth`).
- CLI: `app-device add NAME [--server URL] [--api URL]` prints the secret as today, then a terminal QR of `idev25://pair?name=<name>&secret=<secret>&server=<actions url>&api=<read url>` when `--server` is given (`--api` is the read service's address and, left out, is the `--server` address on port 8788), then "Pair within 10 minutes." An address that is not `http` to a Tailscale address (100.64.0.0/10 or fd7a:115c:a1e0::/48) is accepted with one warning line. `app-device list` prints `name  (added DATE)  key 3f9a 77c1 0b2e 55d0 (confirmed)` or `(NOT confirmed: cannot approve)`, or `no key yet`. `app-device confirm NAME CODE...` confirms the key when the owner types the code shown on the PHONE's own screen. `app-device pair-again NAME [--server URL] [--api URL]` reopens the window, clears the key and gives the device a NEW secret (the old one stops working at once). `app-device revoke NAME|--all`.

- [ ] **Step 1: Write the failing tests**

```python
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import hashes, serialization
import base64

def _key():
    k = ec.generate_private_key(ec.SECP256R1())
    pub = base64.b64encode(k.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).decode()
    return k, pub

def _sign(k, offer, code, at, **what):   # what: mode, side, symbol, qty (defaults: dry, buy, SAMPLEA, 2)
    return base64.b64encode(k.sign(app_keys.approval_message(offer, code, at, **{"mode": "dry", "side": "buy", "symbol": "SAMPLEA", "qty": 2, **what}), ec.ECDSA(hashes.SHA256()))).decode()

def test_a_good_signature_verifies_and_any_change_breaks_it():
    k, pub = _key(); sig = _sign(k, "a1b2c3d4e5f6", "code1", "2026-12-14T08:00:00Z")
    assert app_keys.verify_approval(pub, "a1b2c3d4e5f6", "code1", "2026-12-14T08:00:00Z", sig)
    assert not app_keys.verify_approval(pub, "a1b2c3d4e5f7", "code1", "2026-12-14T08:00:00Z", sig)
    assert not app_keys.verify_approval(pub, "a1b2c3d4e5f6", "code2", "2026-12-14T08:00:00Z", sig)
    assert not app_keys.verify_approval(pub, "a1b2c3d4e5f6", "code1", "2026-12-14T08:00:01Z", sig)
    assert not app_keys.verify_approval(_key()[1], "a1b2c3d4e5f6", "code1", "2026-12-14T08:00:00Z", sig)

@pytest.mark.parametrize("pub,sig", [("", "x"), ("not base64!", "x"), ("AAAA", "AAAA"), (None, None)])
def test_garbage_is_false_not_an_error(pub, sig):
    assert app_keys.verify_approval(pub, "a1b2c3d4e5f6", "c", "t", sig) is False

def test_only_p256_keys_are_valid():
    other = ec.generate_private_key(ec.SECP384R1()).public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
    assert not app_keys.valid_pubkey(base64.b64encode(other).decode()) and app_keys.valid_pubkey(_key()[1])

def test_fingerprint_shape():
    assert re.fullmatch(r"([0-9a-f]{4} ){3}[0-9a-f]{4}", app_keys.fingerprint(_key()[1]))

def test_pairing_window_and_one_key_per_device(tmp_path):
    t0 = datetime(2026, 12, 14, 8, 0, tzinfo=timezone.utc)
    app_auth.add_device(tmp_path, "pixel", now=t0)
    assert app_auth.pubkey_of(tmp_path, "pixel") is None
    assert app_auth.set_pubkey(tmp_path, "nobody", "PUB", t0) == "no such device"
    assert app_auth.set_pubkey(tmp_path, "pixel", "PUB", t0 + timedelta(seconds=601)) == "pairing window closed"
    assert app_auth.set_pubkey(tmp_path, "pixel", "PUB", t0 + timedelta(seconds=599)) == "stored"
    assert app_auth.set_pubkey(tmp_path, "pixel", "OTHER", t0 + timedelta(seconds=10)) == "already paired"
    assert app_auth.pubkey_of(tmp_path, "pixel") == "PUB"

def test_devices_from_before_this_change_still_log_in_and_cannot_pair(tmp_path):
    # a row with no pair_until, as stage 1 of the October plan wrote it
    ...  # write [{"name","hash","created"}] by hand, assert Authenticator accepts the secret and set_pubkey says "pairing window closed"

def test_revoke_removes_the_key(tmp_path): ...
def test_app_auth_does_not_import_cryptography(): ...   # the subprocess pattern from Task 2
```

Fill the three `...` bodies in the same style; each has one clear assertion named by the test.

- [ ] **Step 2: Run them and see them fail**

Run: `python -m pytest tests/test_app_keys.py tests/test_app_auth.py -q`
Expected: FAIL.

- [ ] **Step 3: Implement** `app_keys.py`, the `app_auth` changes and the CLI changes. `_load` keeps accepting rows without `pair_until` or `pubkey`.

- [ ] **Step 4: Run them and see them pass**

Run: `python -m pytest tests/test_app_keys.py tests/test_app_auth.py tests/test_app_api.py -q`
Expected: pass.

- [ ] **Step 5: Commit**

```bash
git add trading_agent/app_keys.py trading_agent/app_auth.py trading_agent/cli.py requirements.txt tests/test_app_keys.py tests/test_app_auth.py
git commit -m "phone way in: a fingerprint-protected key per device, stored inside a ten-minute pairing window"
```

### Task 4: The view files and the new read routes

**Files:**
- Create: `trading_agent/app_views.py`
- Modify: `trading_agent/app_api.py` (routes), `trading_agent/app_feed.py` (file-name constants only)
- Test: `tests/test_app_views.py`, `tests/test_app_api.py`

**Interfaces:**
- Consumes: `ui.App(settings, dotenv=None)` and ONLY these of its read methods: `deals()`, `paper_accounts()`, `health()`, `orders()`, `names()`, `stock(ticker)`. Not `snapshot()` and not `lookup(ticker)`: both build the broker (`snapshot` reads `self.broker`; `lookup` reaches it through `latest_price`, `holding` and `paper_only`). Before using any other `App` method, read it and everything it calls and confirm it never touches `self.broker`.
- Consumes, for what `snapshot` would have supplied: recommendations and runs from `State(settings.state_dir / "state.json")` (read how `App.snapshot` builds its `recommendations` and `runs` lists and reuse the same helper functions, not the method); the practice portfolio from `App.practice_broker` (a `LocalPaperBroker` on a local file; confirm it makes no Groww call).
- Consumes: `live_approval.api_state(settings)`, `live_approval.effective_mode(settings)`; `killswitch.status(state_dir)`; `config.decode_dotenv` and `config.persisted_flags` on the bytes of the real `.env` (the bridge is started with the path of the same `.env` the watch loads and only ever reads it; the `App` it builds has `dotenv=None`, so the `App`'s own persisted flags would come from memory and are not used).
- `deals()` and `names()` are not route handlers, so `docs/design/rebuild/audit/api.md` has no field list for them: read the methods for their return shapes. For the others, confirm the shape in `api.md`.
- Produces (`app_views`):
  - `mode_badge(*, auto_trade: bool, real_orders: bool, approvals: str | None, halt: dict[str, Any] | None) -> dict[str, str]` returning `{"badge", "text"}` with the seven texts of the spec's "Modes" table, first match in the table's order; `auto_trade` and `real_orders` are the saved-file flags (`config.persisted_flags` returns `(real_orders, auto_trade)`); `approvals` is `None`, `"dry"` or `"live"`. As built, the stopped row is `{"badge": "stopped", "text": app_views.STOPPED_TEXT}`: the server sends the badge word `stopped` and the same sentence the laptop shows ("All trading is stopped. Only python -m trading_agent kill-switch --release, run on the server, undoes this."); the phone shows the word STOPPED as the badge label and the server's sentence beneath it. Live approvals reported by the engine outrank the practice row (the order of the laptop shell).
  - `class Views: __init__(self, settings: Any, app: Any, *, clock: Callable[[], datetime])`; `write_mode() -> dict`, `write_offers() -> dict`, `write_ideas() -> dict`, `write_practice() -> dict`, `write_system() -> dict`, `write_companies() -> int`, `write_stock(symbol: str) -> dict`, `write_all(now) -> list[str]` (the names written; one failing view is recorded in that view's file as `{"as_of", "error": <scrubbed>}` and does not stop the others).
  - Files, all under `state/app/`: `mode.json`, `offers.json`, `ideas.json`, `practice.json`, `system.json`, `companies.json`, `stocks/<SYMBOL>.json`. Every object file has `"as_of"` (IST ISO seconds).
  - `mode.json`: `{"as_of", "badge", "text", "halted": {"at", "by"} | null, "can_approve": bool, "dry_run": bool}`.
  - `offers.json`: `{"as_of", "on": bool, "mode", "budget": {...}, "remaining", "open": [public offer], "recent": [public offer]}` from `api_state`; offers carry exactly `live_approval.PUBLIC_FIELDS` (including `id`, which the phone sends, and `code`, the 4-character code it shows) plus `remark` (cleaned, at most 200 characters); never `nonce`, `order`, `token`, `secret`, `history`, `review_code`, `sig` or `pubkey`.
  - `ideas.json`: `{"as_of", "recommendations": [{"index", "symbol", "action", "summary", "at", "checks": [{"name", "ok", "text"}], "order_state", "dismissed": bool}], "deals": [...], "insider": [...], "funds": [...]}`.
  - `stocks/<SYMBOL>.json`: `{"as_of", "symbol", "name", "price", "prev_close", "candles": {"1w": [...], "1m": [...], "1y": [...]}, "holding": {...} | null, "claude": {...} | null, "deals": [...], "offer": <offer id> | null}`.
- Produces (`app_api` routes, all GET, all authenticated like `/v1/portfolio`): `/v1/mode`, `/v1/offers`, `/v1/ideas`, `/v1/practice`, `/v1/system` serve their file with `age_s` added; `/v1/stock?symbol=X` serves `stocks/X.json` or `404 {"error": "not stored", "lookup": true}`; `/v1/search?q=` returns `{"matches": [{"symbol", "name"}]}`, at most 20, prefix matches on symbol first, then contains-matches on name, case-insensitive, `q` trimmed and capped at 40 characters, empty `q` gives an empty list; `/v1/requests/<id>` serves a result, `404 {"error": "not ready"}` when none. A missing view file is `503 {"error": "no data yet"}`.

- [ ] **Step 1: Write the failing tests for `mode_badge`**

```python
@pytest.mark.parametrize("kw,badge,text", [
    (dict(auto_trade=False, real_orders=False, approvals=None, halt=None), "recommend", "Recommendations only: no orders"),
    (dict(auto_trade=False, real_orders=True, approvals=None, halt=None), "recommend-live", "Recommendations only: real orders are switched on, nothing places them"),
    (dict(auto_trade=True, real_orders=False, approvals=None, halt=None), "practice", "Practice: the agent trades practice money"),
    (dict(auto_trade=True, real_orders=False, approvals="dry", halt=None), "practice", "Practice: the agent trades practice money"),
    (dict(auto_trade=False, real_orders=False, approvals="dry", halt=None), "dry", "Dry run: approvals go to practice"),
    (dict(auto_trade=False, real_orders=True, approvals="dry", halt=None), "dry", "Dry run: approvals go to practice"),
    (dict(auto_trade=False, real_orders=True, approvals="live", halt=None), "approve", "Real orders: you approve each"),
    (dict(auto_trade=True, real_orders=True, approvals=None, halt=None), "auto", "Real orders: the agent places them itself"),
    (dict(auto_trade=True, real_orders=True, approvals="live", halt=None), "auto", "Real orders: the agent places them itself"),
    (dict(auto_trade=False, real_orders=True, approvals="live", halt={"at": "x", "by": "y"}), "stopped", app_views.STOPPED_TEXT),
    (dict(auto_trade=True, real_orders=True, approvals=None, halt={"at": "x", "by": "y"}), "stopped", app_views.STOPPED_TEXT),
    # approvals reported by the engine outrank the practice row, whatever the saved flags say (the order of the laptop shell)
    (dict(auto_trade=True, real_orders=False, approvals="live", halt=None), "approve", "Real orders: you approve each"),
    (dict(auto_trade=False, real_orders=False, approvals="live", halt=None), "approve", "Real orders: you approve each"),
    (dict(auto_trade=False, real_orders=True, approvals="weird", halt=None), "approve", "Real orders: you approve each"),
])
def test_mode_badge(kw, badge, text):
    assert app_views.mode_badge(**kw) == {"badge": badge, "text": text}
```

- [ ] **Step 2: Write the failing tests for `Views` with a fake `App`**

A `FakeApp` class in the test file records every attribute access in `self.called` and returns small fixed dicts for the read methods above. Tests:

```python
def test_write_all_writes_every_view_with_as_of(tmp_path): ...       # names == ["mode","offers","ideas","practice","system","companies"]
def test_one_failing_view_does_not_stop_the_others(tmp_path): ...    # FakeApp.deals raises; ideas.json has "error", system.json is normal
def test_the_error_text_is_scrubbed(tmp_path): ...                   # an exception carrying "Bearer abc.def" and a URL; neither appears in the file
def test_views_never_touch_groww_methods(tmp_path):
    v.write_all(NOW); v.write_stock("ITC")
    assert not {"my_portfolio", "refresh_from_groww", "groww_test", "paper_order", "kill_switch", "update_settings",
                "save_settings", "snapshot", "lookup", "broker", "paper_only", "holding"} & set(app.called)

def test_no_view_and_no_lookup_reaches_the_groww_login(tmp_path, monkeypatch):
    # a REAL ui.App on settings that carry a Groww API key and secret (fake values), not the FakeApp
    from trading_agent import runner
    def boom(*a, **k): raise AssertionError("the bridge reached the Groww login")
    monkeypatch.setattr(runner, "make_groww", boom); monkeypatch.setattr(runner, "resolve_groww_token", boom)
    # also patch the names ui.py imported, if it imported them directly
    v = Views(settings_with_groww_keys, ui.App(settings_with_groww_keys, dotenv=None), clock=lambda: NOW)
    v.write_all(NOW); v.write_stock("ITC")      # must not raise, and no view file may hold an "error" caused by boom
def test_offers_carry_only_public_fields(tmp_path): ...              # a fake offer with "nonce" and "order" keys; neither is in offers.json, and id and code are
def test_stock_files_are_written_for_held_offered_and_recommended(tmp_path): ...
def test_a_symbol_that_is_not_a_safe_file_name_is_refused(tmp_path):
    for bad in ("../x", "A/B", "", "a b", "X" * 21):
        with pytest.raises(ValueError):
            v.write_stock(bad)
```

- [ ] **Step 3: Write the failing route tests** in `tests/test_app_api.py`

```python
def test_new_routes_serve_their_files_and_need_the_secret(api, state): ...   # each of the five; 401 without a secret
def test_a_missing_view_is_503_no_data_yet(api): ...
def test_stock_not_stored_says_lookup(api):
    assert api.get("/v1/stock?symbol=ZZZ", SECRET)[:2] == (404, {"error": "not stored", "lookup": True})
def test_stock_symbol_cannot_leave_the_folder(api):
    for bad in ("../app_devices", "..%2Fapp_devices", "A/B", ""):
        assert api.get(f"/v1/stock?symbol={bad}", SECRET)[0] in (400, 404)
def test_search_orders_symbol_prefix_first_and_caps_at_20(api, state): ...
def test_result_route(api, state): ...                                        # 404 "not ready", then the body once written
def test_post_is_still_405_on_every_route(api): ...
```

- [ ] **Step 4: Run them and see them fail**

Run: `python -m pytest tests/test_app_views.py tests/test_app_api.py -q`
Expected: FAIL.

- [ ] **Step 5: Implement `app_views.py` and the routes**

`app_views.py` may import engine modules; `app_api.py` may not import `app_views` (it reads files by the name constants, which live in `app_feed.py`). Use `app_feed.scrub_error` for error text and `app_feed._write_private` for every file.

- [ ] **Step 6: Run them and see them pass**

Run: `python -m pytest tests/test_app_views.py tests/test_app_api.py tests/test_app_actions.py -q`
Expected: pass, including both import tests.

- [ ] **Step 7: Commit**

```bash
git add trading_agent/app_views.py trading_agent/app_api.py trading_agent/app_feed.py tests/test_app_views.py tests/test_app_api.py
git commit -m "phone way in: view files written from the dashboard's own figures, and read routes for them"
```

### Task 5: The bridge

**Files:**
- Create: `trading_agent/app_bridge.py`
- Modify: `trading_agent/cli.py` (subcommand `app-bridge`, in `HALT_ALLOWED`)
- Test: `tests/test_app_bridge.py`

**Interfaces:**
- Consumes: Tasks 1, 3, 4; `killswitch.engage(settings, *, by, cancel_gtt, broker_fn, notifier)`, `killswitch.summary(report)`, `killswitch.status(state_dir)`; `live_approval.approvals_for(settings) -> Approvals | None`, `app_views._public_offer(offer)`; `Approvals.review(offer_id) -> {"offer", "price", "cash", "ok", "checks", "budget"}`, `Approvals.approve(offer_id, via)`, `Approvals.reject(offer_id, via)`, `live_offers.Refused`; `runner.make_groww(settings, halt_ok=True)`, `runner.make_notifier(settings)`.
- Produces: `class Bridge: __init__(self, settings: Any, views: Views, *, approvals_fn: Callable[[], Any | None], engage_fn: Callable[..., dict[str, Any]], clock: Callable[[], datetime], log_path: Path | None = None)`; `handle(req: dict[str, Any]) -> dict[str, Any]`; `tick() -> int` (requests handled); `run_forever(every_s: float = 1.0, views_every_s: float = 60.0) -> None`; `CODE_TTL_S = 120`; `SIG_SKEW_S = 300`; `LOG_FILE = "app_requests.jsonl"` (in `state/`, not `state/app/`).
- Result bodies (what `/v1/requests/<id>` serves), always with `"kind"` and `"done_at"`:
  - success: `{"ok": true, ...}`; refusal: `{"ok": false, "refused": "<sentence>"}`.
  - `stop` → `{"ok": true, "summary": <killswitch.summary>, "halt": {"at", "by"}}`.
  - `review` → `{"ok": <all checks passed>, "offer", "price", "cash", "checks", "budget", "can_approve", "sign": {"mode", "side", "symbol", "qty"}, "code": <token>, "code_expires_in": 120}`; no `code` (and no `code_expires_in`) when the device has no confirmed key or its mode cannot approve, or when `ok` is false or the offer is not pending; the answer then carries `"cannot_approve": <plain sentence>` ("This order cannot be approved right now." for a failed check or a finished offer; "Confirm this phone on the server: app-device confirm <name> <the code on this screen>" for an unconfirmed key).
  - `approve` → `{"ok": true, "offer": <public offer>}`.
  - `reject` → `{"ok": true, "offer": <public offer>}`.
  - `pair` → `{"ok": true, "fingerprint": "…"}`.
  - `lookup` → `{"ok": true, "symbol"}` after `views.write_stock`.
- Fixed sentences (every one the three modules `app_bridge.py`, `app_actions.py` and `app_api.py` say, alphabetical; the engine's own refusals, for example "No price for SAMPLEA right now: nothing placed.", pass through word for word after cleaning):
  - Phone-facing refusals and notes: "Already stopped."; "Live approvals are switched off."; "No such offer."; "Not known whether the order reached Groww. Check the Groww app now. It will not be sent again."; "Review this order again."; "Stopped. This request arrived late."; "That is not a share this app can look up."; "That key is not valid."; "The approval could not be verified."; "the approvals file could not be read: orders of unknown outcome cannot be listed: CHECK THE GROWW APP"; "The order did not go through. Check the Groww app before doing anything else."; "The pairing time has passed. Run app-device pair-again on the server."; "The server could not do that."; "The server is busy. Try again."; "The server's settings changed. Try again in a minute."; "This order cannot be approved right now."; "This phone cannot approve yet. Confirm it on the server."; "This phone cannot approve yet. Pair it on the server."; "This phone is already paired."; "This request is too old. Try again."; "Too many look-ups. Try again in a few minutes."; "Trading could not be stopped from here. Run python -m trading_agent kill-switch on the server."; "Trading is stopped, but cancelling open orders at Groww may not have finished. Open orders may remain: check the Groww app."; "Unknown request.".
  - Lines of a Stop's summary: "a separate watch service idles from its next tick"; "could not reach Groww or list its orders: CHECK THE GROWW APP FOR OPEN ORDERS"; "GTT records not updated; the next GTT sync finds these GTTs cancelled at Groww".
  - HTTP answers of the two services (`{"error": ...}`): "bad request"; "headers too large"; "http version not supported"; "length required"; "method not allowed"; "no data yet"; "not found"; "not ready"; "not stored" (with `"lookup": true`); "request too large"; "request too long"; "The server cannot take requests right now."; "too many requests"; "unauthorised".

- [ ] **Step 1: Write the failing tests**

`FakeApprovals` records calls and returns canned offers; `engage` is a recording fake; the clock is a mutable fake. Keys come from the helper in `tests/test_app_keys.py` (move `_key` and `_sign` into `tests/conftest.py`).

```python
def test_stop_engages_once_with_the_device_named(b):
    r = b.handle(req("stop", {"cancel_gtt": True}))
    assert r["ok"] and b.engaged == [{"by": "phone:pixel", "cancel_gtt": True}]

def test_review_returns_a_code_then_approve_with_a_good_signature_places_once(b, key):
    code = b.handle(req("review", {"offer": "a1b2c3d4e5f6"}))["code"]
    at = iso(b.now()); r = b.handle(req("approve", {"offer": "a1b2c3d4e5f6", "code": code, "at": at, "sig": sign(key, "a1b2c3d4e5f6", code, at)}))
    assert r["ok"] and b.approvals.approved == [("a1b2c3d4e5f6", "phone")]
    again = b.handle(req("approve", {"offer": "a1b2c3d4e5f6", "code": code, "at": at, "sig": sign(key, "a1b2c3d4e5f6", code, at)}))
    assert again == refused("Review this order again.") and len(b.approvals.approved) == 1

@pytest.mark.parametrize("change", ["other_offer", "other_device", "expired_code", "no_code", "bad_sig", "old_at", "future_at", "other_key"])
def test_approve_is_refused_and_nothing_is_placed(b, key, change): ...
    # other_offer/other_device/expired_code/no_code -> "Review this order again."; bad_sig/old_at/future_at/other_key -> "The approval could not be verified."
    # in every case b.approvals.approved == []

def test_a_device_without_a_key_gets_no_code_and_cannot_approve(b_nokey):
    assert "code" not in b_nokey.handle(req("review", {"offer": "a1b2c3d4e5f6"}))
    assert b_nokey.handle(req("approve", {...})) == refused("This phone cannot approve yet. Pair it on the server.")

def test_a_restart_forgets_codes(b, key, make_bridge):
    code = b.handle(req("review", {"offer": "a1b2c3d4e5f6"}))["code"]
    b2 = make_bridge(); at = iso(b2.now())
    assert b2.handle(req("approve", {"offer": "a1b2c3d4e5f6", "code": code, "at": at, "sig": sign(key, "a1b2c3d4e5f6", code, at)})) == refused("Review this order again.")

def test_engine_refusals_pass_through(b, key): ...          # FakeApprovals.approve raises Refused("The price moved more than 1%."); that sentence is the result
def test_reject_needs_no_code(b): ...
def test_approvals_off(b_off): ...                          # approvals_fn returns None -> "Live approvals are switched off." for review, approve, reject
def test_expired_requests_are_answered_not_run(b): ...      # {"expired": True, kind "stop"} -> "This request is too old. Try again."; nothing engaged
def test_a_request_id_is_handled_once(b): ...               # the same dict passed to handle twice; the second is "Unknown request." and nothing runs twice
def test_pair_stores_a_valid_key_and_reports_the_fingerprint(b_nokey, key): ...
def test_pair_refuses_a_non_p256_key(b_nokey): ...
def test_lookup_writes_the_stock_file(b): ...
def test_two_approves_in_one_tick_place_one_order(b, key): ...   # both requests written, one tick(); approved has one entry; the other result is a refusal
def test_tick_writes_a_result_for_every_request_and_logs_without_secrets(b, tmp_path):
    # the log line has id, kind, device, at, ok; it has no "sig", "code", "pubkey" or "secret"
    ...
def test_an_exception_in_one_request_is_a_refusal_and_the_next_still_runs(b): ...   # "The server could not do that." and no traceback text in the result
def test_stop_and_reject_work_while_halted(b_halted): ...   # halt file present: stop re-engages (already: true), reject succeeds, approve is the engine's refusal
```

Fill each `...` in the style shown: one behaviour, the exact sentence, and the assertion that nothing extra ran.

- [ ] **Step 2: Run them and see them fail**

Run: `python -m pytest tests/test_app_bridge.py -q`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `app_bridge.py`**

Codes live in memory: `{code: (offer_id, device, mode, key, expires_at, sign)}`, removed on use or expiry (and when the device pairs again). The time inside the signed message (`args["at"]`) must parse as UTC and be within `SIG_SKEW_S` of the bridge clock. Handled ids are remembered for 10 minutes. `run_forever` calls `tick()` every `every_s`, `views.write_all` every `views_every_s`, `write_mode` and `write_offers` after every handled request, and `app_requests.sweep_results` hourly; it catches and logs every exception so the loop never dies. The `app-bridge` subcommand loads settings as `cmd_ui` does, builds `ui.App(settings)` without serving, and wires the real `approvals_for`, `killswitch.engage` (with `broker_fn=lambda: make_groww(settings, halt_ok=True)` and `notifier=make_notifier(settings)`).

- [ ] **Step 4: Run them and see them pass**

Run: `python -m pytest tests/test_app_bridge.py -q`
Expected: pass.

- [ ] **Step 5: Commit**

```bash
git add trading_agent/app_bridge.py trading_agent/cli.py tests/test_app_bridge.py tests/conftest.py
git commit -m "phone way in: the bridge carries out stop, review, approve, reject, pair and look-up through the engine"
```

### Task 6: End to end against the practice broker, the units and the runbook

**Files:**
- Create: `deploy/systemd/trading-agent-app-actions.service`, `deploy/systemd/trading-agent-app-bridge.service`
- Create: `tests/test_app_way_in.py`
- Modify: `docs/runbook.md` (a new section 18 after section 17), `.env.example` (`APP_ACTIONS_HOST`), `deploy/install-self-update.sh` (restart the two new units if enabled, the way it treats `trading-agent-app-api`)

**Interfaces:**
- Consumes: everything above; the dry-run wiring used by `tests/test_live_approval.py` (find its fixture that builds a real `Approvals` in `dry` mode on fakes and reuse it).

- [ ] **Step 1: Write the failing end-to-end test**

```python
def test_phone_review_and_approve_reach_the_practice_account(tmp_path, dry_approvals, key):
    # real app_actions server + real app_api server + real Bridge on a real dry-mode Approvals with fake prices
    # 1. pair: POST /v1/pair, tick, GET /v1/requests/<id> -> fingerprint
    # 2. make an offer through dry_approvals.make_offer(...)
    # 3. GET /v1/offers shows it open
    # 4. POST /v1/review, tick, result has code and every check ok
    # 5. POST /v1/approve signed, tick, result ok; the dry practice account holds the shares; a second approve is refused
    # 6. POST /v1/stop, tick; GET /v1/mode -> badge "stopped"; POST /v1/review for a new offer -> the engine's halt refusal
    ...

def test_neither_phone_facing_process_can_read_dotenv_or_import_groww(): ...   # the two subprocess import tests, plus: no "dotenv", ".env" or "load_settings" in either file's source
```

- [ ] **Step 2: Run and see it fail, then make it pass**

Run: `python -m pytest tests/test_app_way_in.py -q`
Expected after fixes: pass. Any failure here is a wiring bug in Tasks 2 to 5; fix it there with a unit test, not here.

- [ ] **Step 3: Write the two unit files**

`trading-agent-app-actions.service`: copy `trading-agent-app-api.service` and change the description, `ExecStart` (`python -m trading_agent.app_actions --state-dir /opt/trading-agent/state`), `Environment=APP_ACTIONS_HOST=127.0.0.1`, and add `BindPaths=/opt/trading-agent/state/app/requests` so that one folder is writable and the rest of `state/app` stays read-only. `trading-agent-app-bridge.service`: copy `trading-agent-dashboard.service` and change the description and `ExecStart` (`python -m trading_agent app-bridge`); it listens on no port.

- [ ] **Step 4: Write the runbook section 18, "Phone app: stop and approve"**

Steps: create `state/app/requests` and `state/app/results` owned by `agent`, mode 0700; install and verify both units (`systemd-analyze verify`, `systemd-analyze security`); prove the isolation of the actions process the way section 17 step 5 does for the API (it cannot list `/opt/trading-agent/.env`, cannot write outside `requests`); pair a phone (`app-device add NAME --server http://100.x.y.z:8789`, plain `http` to the server's Tailscale address; the code carries the read address too; then the owner types the code shown on the PHONE's own screen with `app-device confirm`); a dry-run approval; what to do if a phone is lost (`app-device revoke`); that release is `kill-switch --release` on the server only.

- [ ] **Step 5: Run everything**

Run: `python -m ruff check . && python -m mypy && python -m pytest -q -n auto`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add deploy/systemd docs/runbook.md .env.example deploy/install-self-update.sh tests/test_app_way_in.py
git commit -m "phone way in: end-to-end test on the practice broker, service units and runbook"
```

### Task 7: Security review before it is switched on

- [ ] **Step 1: Run a security review of the branch**

Use the `security-review` skill (or `backend-design:security-reviewer`) over `app_requests.py`, `app_actions.py`, `app_keys.py`, `app_auth.py`, `app_views.py`, `app_bridge.py`, the route changes in `app_api.py` and the two unit files. Ask it specifically about: path handling for request ids and stock symbols; what a compromised actions process can cause (it can forge every kind except a valid `approve`; pairing is limited by the window and one key per device); replay of a signed approval; timing of secret comparison; anything secret reaching a log or a result.

- [ ] **Step 2: Fix every finding that is real, with a test first, and commit each**

- [ ] **Step 3: Report to the owner**

What was built, the review's findings and what was done about each, and the runbook steps they need to run on the server. Nothing is enabled on the server by this plan.
