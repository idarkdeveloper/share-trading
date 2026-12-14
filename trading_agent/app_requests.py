"""Request and result files: how the phone-facing process hands work to the bridge and gets an answer back.

The actions process writes one small file per request into ``state/app/requests/``; the bridge reads them about once a
second, carries them out, and writes ``state/app/results/<id>.json`` for the phone to fetch. Files are written under a
temporary name and renamed, so a reader normally never sees half a file; if it does, the file is left for the next pass
(a file that stays unreadable for 5 seconds is deleted). No request or result content is ever logged.

This module imports only the standard library and ``app_feed``: the phone-facing process uses it and must not reach the
engine."""

from __future__ import annotations

import json
import math
import os
import re
import secrets
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from .app_feed import app_dir

KINDS = ("stop", "review", "approve", "reject", "pair", "lookup")
MAX_AGE_S = 60
REQUESTS_DIR = "requests"
RESULTS_DIR = "results"
KEEP_RESULTS_S = 3600

MAX_ARGS = 8
MAX_VALUE_CHARS = 512
GRACE_S = 5          # a file that does not parse yet is given this long to be finished
FUTURE_SLACK_S = 5   # a request stamped further ahead than this is not believable
_ID = re.compile(r"[0-9a-f]{32}")
_FILE = re.compile(r"[0-9a-f]{32}\.json")
_AT = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+00:00")
_KEYS = {"id", "kind", "device", "at", "args"}


def _aware(now: datetime) -> datetime:
    if not isinstance(now, datetime) or now.tzinfo is None or now.utcoffset() is None:
        raise ValueError("time must be a timezone-aware datetime")
    return now


def _is_id(value: Any) -> bool:
    return isinstance(value, str) and _ID.fullmatch(value) is not None


def _check_args(args: Any) -> None:
    if not isinstance(args, dict) or len(args) > MAX_ARGS:
        raise ValueError("args must be a flat dict of at most 8 keys")
    for k, v in args.items():
        if not isinstance(k, str) or len(k) > MAX_VALUE_CHARS:
            raise ValueError("args keys must be short strings")
        if v is None or isinstance(v, (bool, int)):
            continue
        if isinstance(v, float) and math.isfinite(v):
            continue
        if isinstance(v, str) and len(v) <= MAX_VALUE_CHARS:
            continue
        raise ValueError("args values must be short text, numbers, booleans or None")


def _check_kind_device(kind: Any, device: Any) -> None:
    if not isinstance(kind, str) or kind not in KINDS:
        raise ValueError("unknown request kind")
    if not isinstance(device, str) or not device.strip():
        raise ValueError("a request needs a device name")


def new_request(kind: str, device: str, args: dict[str, Any], now: datetime) -> dict[str, Any]:
    """A fresh request, stamped with the server's own clock (UTC, whole seconds)."""
    _aware(now)
    _check_kind_device(kind, device)
    _check_args(args)
    at = now.astimezone(timezone.utc).replace(microsecond=0).isoformat()
    return {"id": secrets.token_hex(16), "kind": kind, "device": device, "at": at, "args": dict(args)}


def _parse_at(at: Any) -> datetime:
    if not isinstance(at, str) or _AT.fullmatch(at) is None:
        raise ValueError("bad time")
    return datetime.fromisoformat(at)


def _check_request(req: Any, name_id: str | None = None) -> datetime:
    """Raises ValueError unless ``req`` is a well-formed request (and, if given, belongs to that file name)."""
    if not isinstance(req, dict) or set(req) != _KEYS:
        raise ValueError("bad shape")
    if not _is_id(req["id"]) or (name_id is not None and req["id"] != name_id):
        raise ValueError("bad id")
    _check_kind_device(req["kind"], req["device"])
    _check_args(req["args"])
    return _parse_at(req["at"])


def _write_atomic(path: Path, body: dict[str, Any]) -> None:
    """Temporary name in the same folder, flushed to disk, then renamed. Nothing is left behind on failure."""
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    try:
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(json.dumps(body))
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def write_request(state_dir: Path, req: dict[str, Any]) -> Path:
    """Raises OSError when the file cannot be written; no partial ``<id>.json`` is left."""
    _check_request(req)
    path = app_dir(state_dir) / REQUESTS_DIR / f"{req['id']}.json"
    _write_atomic(path, req)
    return path


def _read_regular(path: Path) -> bytes | None:
    """The file's bytes, or None when it is gone, is not a plain file, or cannot be read. Never follows a link."""
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    try:
        fd = os.open(path, flags)
    except OSError:
        return None
    try:
        with os.fdopen(fd, "rb") as f:
            return f.read(64 * 1024)
    except OSError:
        return None


def _plain_files(folder: Path) -> list[Path]:
    """Regular files (not links, not folders) directly inside ``folder`` named ``<32 hex>.json``."""
    try:
        entries = list(os.scandir(folder))
    except OSError:
        return []
    found = []
    for e in entries:
        try:
            if _FILE.fullmatch(e.name) and e.is_file(follow_symlinks=False):
                found.append(Path(e.path))
        except OSError:
            continue
    return found


def _mtime_age(path: Path, now: datetime) -> float | None:
    try:
        return now.timestamp() - os.lstat(path).st_mtime
    except OSError:
        return None


def _leave_or_delete(path: Path, now: datetime) -> None:
    """A file that is not a good request: kept for GRACE_S (it may still be being written), then removed."""
    age = _mtime_age(path, now)
    if age is not None and age >= GRACE_S:
        try:
            if path.is_file() and not path.is_symlink():
                path.unlink()
        except OSError:
            pass


def read_pending(state_dir: Path, now: datetime) -> list[dict[str, Any]]:
    """Well-formed requests, oldest first, each file removed as it is returned. One older than ``MAX_AGE_S`` (by the
    time the actions process stamped) comes back with ``"expired": True`` and must not be acted on. Never raises."""
    _aware(now)
    out: list[tuple[datetime, dict[str, Any]]] = []
    for path in _plain_files(app_dir(state_dir) / REQUESTS_DIR):
        raw = _read_regular(path)
        if raw is None:
            continue
        try:
            req = json.loads(raw.decode("utf-8"))
            at = _check_request(req, path.name[:-5])
            if at - now > timedelta(seconds=FUTURE_SLACK_S):
                raise ValueError("from the future")
        except (ValueError, RecursionError):
            _leave_or_delete(path, now)
            continue
        try:
            path.unlink()
        except FileNotFoundError:
            continue   # someone else took it
        except OSError:
            continue   # cannot remove it, so it would be run again: leave it for the next pass
        if (now - at).total_seconds() > MAX_AGE_S:
            req["expired"] = True
        out.append((at, req))
    out.sort(key=lambda p: (p[0], p[1]["id"]))
    return [r for _, r in out]


def write_result(state_dir: Path, req_id: str, body: dict[str, Any]) -> None:
    if not _is_id(req_id):
        raise ValueError("bad request id")
    _write_atomic(app_dir(state_dir) / RESULTS_DIR / f"{req_id}.json", body)


def load_result(state_dir: Path, req_id: str) -> dict[str, Any] | None:
    if not _is_id(req_id):
        return None
    raw = _read_regular(app_dir(state_dir) / RESULTS_DIR / f"{req_id}.json")
    if raw is None:
        return None
    try:
        data = json.loads(raw.decode("utf-8"))
    except (ValueError, RecursionError):
        return None
    return data if isinstance(data, dict) else None


def sweep_results(state_dir: Path, now: datetime) -> int:
    """Removes results more than ``KEEP_RESULTS_S`` old (by file time); returns how many."""
    _aware(now)
    n = 0
    for path in _plain_files(app_dir(state_dir) / RESULTS_DIR):
        age = _mtime_age(path, now)
        if age is not None and age > KEEP_RESULTS_S:
            try:
                path.unlink()
                n += 1
            except OSError:
                pass
    return n
