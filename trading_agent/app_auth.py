"""Device secrets and keys for BOTH phone services (the read service, ``app_api``, and the actions service, ``app_actions``).

A device secret is shown once by ``app-device add`` and stored only as a SHA-256 hash in ``state/app/app_devices.json``
(owner-only). ``Authenticator.check`` answers 200, 401 (no detail) or 429 (locked out / rate limited); both services use
it, and the actions service gives Stop its own rate bucket. The secret is never logged or put in a message. Each device
also has a ten-minute pairing window (``pair_until``) in which its phone stores one public key (``pubkey``) through the
bridge; a key is not a secret, the device secret is. A stored key may approve nothing until the owner confirms its
fingerprint on the server, typing the code from the phone's own screen (``confirm_key``). ``reopen_pairing`` (``app-device
pair-again``) forgets the key and gives the device a NEW secret. A device name is 1 to 40 ordinary characters
(``check_device_name``); a row stored under an older, looser rule keeps working for reads. In-memory counters only: a
restart forgets lockouts."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
from collections import deque
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Iterator

from .app_feed import _write_private, app_dir

try:
    import fcntl
except ImportError:   # not POSIX: writers are then not serialised (the server is Linux)
    fcntl = None   # type: ignore[assignment]

DEVICES_FILE = "app_devices.json"
LOCK_FILE = "app_devices.lock"
PAIR_WINDOW_S = 600
CLOCK_SLACK_S = 60   # how far before the window opened a clock may read
MAX_PUBKEY_CHARS = 200
FAIL_LIMIT, FAIL_WINDOW_S, LOCK_S = 5, 600, 900
RATE_LIMIT, RATE_WINDOW_S = 60, 60
STOP_RATE_LIMIT = 10   # Stop has its own bucket per device: nothing else a phone does can use it up
MAX_TRACKED = 10_000   # clients remembered for lockout; beyond this expired entries go, then the oldest
MAX_DEVICE_NAME_CHARS = 40   # app_requests allows up to 64 in a request file; every name accepted here passes that rule
NAME_RULE = "A device name is 1 to 40 ordinary characters with no space at the start or end."
_HEX64 = re.compile(r"[0-9a-f]{64}")


def check_device_name(name: Any) -> None:
    """Raise ValueError (with the owner's sentence) unless ``name`` is 1 to 40 printable characters with no control
    character and no space or other white space at either end. The request-file rule in ``app_requests`` is the same
    rule with 64 as the limit, so a name accepted here can always be written into a request."""
    if (not isinstance(name, str) or not 1 <= len(name) <= MAX_DEVICE_NAME_CHARS or not name.isprintable()
            or name != name.strip()):
        raise ValueError(NAME_RULE)


def _hash(secret: str) -> str:
    return hashlib.sha256(secret.encode("utf-8", errors="surrogatepass")).hexdigest()


def _text_or_none(value: Any) -> str | None:
    """A stored string field, or None when absent, empty or of the wrong type (such a row stays; it just has no key and
    a closed window)."""
    return value if isinstance(value, str) and value else None


def _stored_key(value: Any) -> str | None:
    ok = isinstance(value, str) and 0 < len(value) <= MAX_PUBKEY_CHARS and value.isascii() and value.isprintable()
    return value if ok else None


_CACHE_MIN_AGE_NS = 50_000_000   # a file this fresh is read again: a second write in the same clock tick must not be missed
_cache: dict[str, tuple[tuple[int, int, int], list[dict[str, Any]]]] = {}
_cache_lock = threading.Lock()


def _row(r: dict[str, Any]) -> dict[str, Any]:
    pubkey = _stored_key(r.get("pubkey"))
    # ``confirmed`` counts only as the boolean true, and only for a row that has a key: a key stored before this field
    # existed has never been confirmed by the owner
    return {"name": r["name"], "hash": r["hash"], "created": r["created"], "pair_until": _text_or_none(r.get("pair_until")),
            "pubkey": pubkey, "confirmed": pubkey is not None and r.get("confirmed") is True}


def _rows(data: Any) -> list[dict[str, Any]]:
    return [_row(r)
            for r in data if isinstance(r, dict) and isinstance(r.get("name"), str) and isinstance(r.get("hash"), str)
            and _HEX64.fullmatch(r["hash"]) is not None and isinstance(r.get("created"), str)]


def _load(state_dir: Path, *, strict: bool = False) -> list[dict[str, Any]]:
    """Well-formed rows only; a missing file is an empty list (nobody is accepted). ``strict`` (used before a write)
    raises when the file exists but cannot be read, is not JSON or is not a list, so it is never overwritten by
    mistake; a non-strict read of such a file accepts nobody. Rows written before pairing existed have no
    ``pair_until`` or ``pubkey``; they are returned with both as None. Non-strict reads (every request) are served
    from a cache of the parsed rows keyed by the file's (mtime, size, inode), so a flood of unauthenticated requests
    does not re-parse the file; any change to the file is seen on the next read (revoke takes effect at once)."""
    path = app_dir(state_dir) / DEVICES_FILE
    key = str(path)
    sig = None
    if not strict:
        try:
            st = path.stat()
            sig = (st.st_mtime_ns, st.st_size, st.st_ino)
        except OSError:
            sig = None
        if sig is not None:
            with _cache_lock:
                hit = _cache.get(key)
            if hit is not None and hit[0] == sig:
                return [dict(r) for r in hit[1]]
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []
    except OSError as e:
        if strict:
            raise RuntimeError(f"cannot read {DEVICES_FILE} ({type(e).__name__}); not changing it") from None
        return []
    except ValueError:
        if strict:
            raise RuntimeError(f"{DEVICES_FILE} is not valid JSON; not changing it") from None
        return []
    if not isinstance(data, list):
        if strict:
            raise RuntimeError(f"{DEVICES_FILE} is not a list; not changing it")
        return []
    rows = _rows(data)
    if sig is not None and time.time_ns() - sig[0] > _CACHE_MIN_AGE_NS:
        with _cache_lock:
            if len(_cache) > 64:
                _cache.clear()
            _cache[key] = (sig, [dict(r) for r in rows])
    return rows


@contextmanager
def _locked(state_dir: Path) -> Iterator[None]:
    """Every writer (this process's threads, the CLI, the bridge) takes this advisory lock around its whole
    read-modify-write, so none loses another's row. Where ``fcntl`` is missing (Windows) it does nothing; the server
    runs on Linux."""
    folder = app_dir(state_dir)
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd = os.open(folder / LOCK_FILE, os.O_RDWR | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0), 0o600)
    try:
        if fcntl is not None:
            fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)   # closing the descriptor releases the lock


def _save(state_dir: Path, rows: list[dict[str, Any]]) -> None:
    _write_private(app_dir(state_dir) / DEVICES_FILE, rows)


def _utc(now: datetime) -> datetime:
    if not isinstance(now, datetime) or now.tzinfo is None or now.utcoffset() is None:
        raise ValueError("now must be a timezone-aware datetime")
    return now.astimezone(timezone.utc)


def _window_end(now: datetime) -> str:
    return (_utc(now) + timedelta(seconds=PAIR_WINDOW_S)).isoformat()


def _window_open(pair_until: str | None, now: datetime) -> bool:
    """True only while ``now`` is inside the window that ends at a well-formed, timezone-aware ``pair_until``."""
    if pair_until is None:
        return False
    try:
        end = datetime.fromisoformat(pair_until)
    except ValueError:
        return False
    if end.tzinfo is None or end.utcoffset() is None:
        return False
    # an upper bound, and a lower one (a clock far behind must not keep a window open for ever)
    return end - timedelta(seconds=PAIR_WINDOW_S + CLOCK_SLACK_S) <= _utc(now) < end


def add_device(state_dir: Path, name: str, now: datetime | None = None) -> str:
    """New device; its ten-minute pairing window opens at ``now`` (default: the real time). The name must follow
    ``check_device_name``."""
    check_device_name(name)
    now = datetime.now(timezone.utc) if now is None else now
    window = _window_end(now)
    with _locked(state_dir):
        rows = _load(state_dir, strict=True)
        if any(r["name"] == name for r in rows):
            raise ValueError(f"a device named {name!r} already exists")
        secret = secrets.token_urlsafe(32)
        rows.append({"name": name, "hash": _hash(secret), "created": date.today().isoformat(),
                     "pair_until": window, "pubkey": None, "confirmed": False})
        _save(state_dir, rows)
    return secret


def set_pubkey(state_dir: Path, name: str, pubkey_b64: str, now: datetime, requested_at: datetime | None = None) -> str:
    """Store a device's public key once, inside its pairing window. Returns "stored" or a refusal: "no such device",
    "already paired", "pairing window closed" (checked in that order), or "invalid key". This module cannot check that
    the key is a P-256 key (it must not import ``cryptography``): the bridge calls ``app_keys.valid_pubkey`` first. It
    only keeps a string of 1-200 printable ASCII characters. A stored key closes the window. ``requested_at`` (the server's own stamp on
    the request, whole seconds) must not be earlier than the moment the current window opened (``pair_until`` minus the window length,
    one second of rounding allowed): a request that was accepted with a device's OLD secret just before ``pair-again`` must not land in
    the new window."""
    _utc(now)
    with _locked(state_dir):
        rows = _load(state_dir, strict=True)
        row = next((r for r in rows if r["name"] == name), None)
        if row is None:
            return "no such device"
        if row["pubkey"] is not None:
            return "already paired"
        if not _window_open(row["pair_until"], now):
            return "pairing window closed"
        if requested_at is not None:
            opened = datetime.fromisoformat(row["pair_until"]) - timedelta(seconds=PAIR_WINDOW_S)   # type: ignore[arg-type]
            if _utc(requested_at) + timedelta(seconds=1) < opened:
                return "pairing window closed"
        if not (isinstance(pubkey_b64, str) and 0 < len(pubkey_b64) <= MAX_PUBKEY_CHARS and pubkey_b64.isascii()
                and pubkey_b64.isprintable()):
            return "invalid key"
        row["pubkey"], row["pair_until"], row["confirmed"] = pubkey_b64, None, False   # the owner confirms it on the server
        _save(state_dir, rows)
        return "stored"


def pubkey_of(state_dir: Path, name: str) -> str | None:
    return next((r["pubkey"] for r in _load(state_dir) if r["name"] == name), None)


def approver_key_of(state_dir: Path, name: str) -> str | None:
    """The device's key, only when the owner has confirmed it on the server (``confirm_key``): the one key an approval
    may be checked against. A key that is stored but not confirmed can read, reject and stop, never approve."""
    return next((r["pubkey"] for r in _load(state_dir) if r["name"] == name and r["confirmed"]), None)


def _hex16(text: Any) -> str | None:
    """The sixteen hex characters of a fingerprint typed with or without spaces, in any case; None for anything else."""
    if not isinstance(text, str):
        return None
    flat = re.sub(r"\s+", "", text).lower()
    return flat if re.fullmatch(r"[0-9a-f]{16}", flat) else None


def confirm_key(state_dir: Path, name: str, fingerprint_text: str, fingerprint_fn: Callable[[str], str]) -> str:
    """``app-device confirm``: the owner read the fingerprint off the phone's screen and types it on the server. Returns
    "confirmed", "no such device", "no key yet" or "the fingerprint does not match". All sixteen hex characters are
    needed (spaces and case are ignored) and they are compared in constant time. ``fingerprint_fn`` (``app_keys.
    fingerprint``) is passed in because this module must not import ``cryptography``."""
    with _locked(state_dir):
        rows = _load(state_dir, strict=True)
        row = next((r for r in rows if r["name"] == name), None)
        if row is None:
            return "no such device"
        if row["pubkey"] is None:
            return "no key yet"
        given = _hex16(fingerprint_text)
        try:
            actual = _hex16(fingerprint_fn(row["pubkey"]))
        except Exception:  # noqa: BLE001 - a key that cannot be read can never be confirmed
            actual = None
        if given is None or actual is None or not hmac.compare_digest(given, actual):
            return "the fingerprint does not match"
        if not row["confirmed"]:
            row["confirmed"] = True
            _save(state_dir, rows)
        return "confirmed"


def reopen_pairing(state_dir: Path, name: str, now: datetime) -> str | None:
    """``app-device pair-again``: forget the device's key (and its confirmation), open a new window and give the device a
    NEW secret (the old one stops working at once). Returns the new secret, or None when there is no such device."""
    window = _window_end(now)
    with _locked(state_dir):
        rows = _load(state_dir, strict=True)
        row = next((r for r in rows if r["name"] == name), None)
        if row is None:
            return None
        secret = secrets.token_urlsafe(32)
        row["hash"] = _hash(secret)
        row["pubkey"], row["pair_until"], row["confirmed"] = None, window, False
        _save(state_dir, rows)
        return secret


def list_devices(state_dir: Path) -> list[dict[str, Any]]:
    return [{"name": r["name"], "created": r["created"], "pubkey": r["pubkey"], "confirmed": r["confirmed"]}
            for r in _load(state_dir)]


def revoke(state_dir: Path, name: str | None = None, *, all_: bool = False) -> int:
    with _locked(state_dir):
        rows = _load(state_dir, strict=True)
        keep = [] if all_ else [r for r in rows if r["name"] != name]
        if len(keep) != len(rows):
            _save(state_dir, keep)
        return len(rows) - len(keep)


class Authenticator:
    def __init__(self, state_dir: Path, clock: Callable[[], float] = time.time) -> None:
        self.state_dir = Path(state_dir)
        self.clock = clock
        self._lock = threading.Lock()
        self._fails: dict[str, deque[float]] = {}
        self._blocked: dict[str, float] = {}
        self._hits: dict[str, deque[float]] = {}
        self._stop_hits: dict[str, deque[float]] = {}

    def check(self, secret: str | None, client: str, *, stop: bool = False) -> tuple[str | None, int]:
        """(device name, 200), (None, 401) or (None, 429). The secret is matched FIRST: a request with a valid secret
        is never refused because of the per-address lockout (anyone on the network could otherwise lock the owner out
        of Stop by sending wrong secrets from a shared address). Only callers with a wrong secret are counted, and
        only they get the lockout's 429. A valid caller can still meet the per-device rate limit; ``stop=True`` uses
        Stop's own, separate bucket, so a flood of other requests cannot use up the owner's Stop."""
        now = self.clock()
        with self._lock:
            self._sweep(now)
            name = self._match(secret)
            if name is None:
                if self._blocked.get(client, 0) > now:
                    return None, 429
                fails = self._fails.setdefault(client, deque())
                fails.append(now)
                while fails and fails[0] <= now - FAIL_WINDOW_S:
                    fails.popleft()
                if len(fails) >= FAIL_LIMIT:
                    self._blocked[client] = now + LOCK_S
                    fails.clear()
                return None, 401
            hits = (self._stop_hits if stop else self._hits).setdefault(name, deque())
            while hits and hits[0] <= now - RATE_WINDOW_S:
                hits.popleft()
            if len(hits) >= (STOP_RATE_LIMIT if stop else RATE_LIMIT):
                return None, 429
            hits.append(now)
            return name, 200

    def _sweep(self, now: float) -> None:
        if max(len(self._fails), len(self._blocked)) <= MAX_TRACKED:
            return
        for c in [c for c, t in self._blocked.items() if t <= now]:
            del self._blocked[c]
        for c in [c for c, d in self._fails.items() if not d or d[-1] <= now - FAIL_WINDOW_S]:
            del self._fails[c]
        for d in (self._fails, self._blocked):
            while len(d) > MAX_TRACKED:
                del d[next(iter(d))]   # oldest first (dicts keep insertion order)

    def _match(self, secret: str | None) -> str | None:
        if not secret or not isinstance(secret, str):
            return None
        given, found = _hash(secret), None
        for r in _load(self.state_dir):   # no early exit: every row is compared
            if hmac.compare_digest(given, r["hash"]):
                found = r["name"]
        return found
