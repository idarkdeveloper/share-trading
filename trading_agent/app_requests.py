"""Request and result files: how the phone-facing process hands work to the bridge and gets an answer back.

The actions process writes one small file per request into ``state/app/requests/``; the bridge reads them about once a
second, carries them out, and writes ``state/app/results/<id>.json`` for the phone to fetch. Files are written under a
temporary name and renamed, so a reader normally never sees half a file; if it does, the file is left for the next pass.
Stop requests go into ``requests/stop/``, which holds Stops and nothing else: there a file with the final name that is not a
well-formed Stop (bad JSON, another kind, another id, too big) is deleted AT ONCE, while a file that merely cannot be opened right
now (permission, too many open files) is never deleted. Elsewhere in ``requests/`` a final-name file that does not parse is given
5 seconds and then deleted. The writer's own temporary file is removed after 60 seconds, in either folder. No request or result
content is ever logged.

This module imports only the standard library and ``app_feed``: the phone-facing process uses it and must not reach the
engine."""

from __future__ import annotations

import heapq
import itertools
import json
import math
import os
import re
import secrets
import stat
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from .app_feed import _write_private, app_dir

KINDS = ("stop", "review", "approve", "reject", "pair", "lookup", "practice", "ask", "research")
MAX_AGE_S = 60
REQUESTS_DIR = "requests"
STOP_DIR = "stop"   # requests/stop: Stop requests only; the bridge reads it fully and first every pass, whatever else is waiting
RESULTS_DIR = "results"
KEEP_RESULTS_S = 3600

MAX_ARGS = 8
MAX_VALUE_CHARS = 512
MAX_KEY_CHARS = 32
MAX_DEVICE_CHARS = 64   # app_auth.add_device allows 40 (the same rule, narrower): every name it accepts passes this one
MAX_INT = 2 ** 53   # numbers must be below this in size, so the phone and the bridge read the same value
MAX_FILE_BYTES = 64 * 1024   # the most that is ever read from, or written to, one request or result file
MAX_PENDING = 200    # more than this waiting in requests/: the actions process takes nothing but a Stop
MAX_PER_PASS = 500   # request files read in one pass (the newest by file time); the others wait for the next pass
MAX_SCAN = 50_000    # directory entries looked at in one pass
JUNK_AGE_S = 5       # a file with some other name is removed once it is this old
TMP_AGE_S = 60       # the writer's own temporary file (a write takes milliseconds) is removed once it is this old
GRACE_S = 5          # a file that does not parse yet is given this long to be finished
FUTURE_SLACK_S = 5   # a request stamped further ahead than this is not believable
_ID = re.compile(r"[0-9a-f]{32}")
_FILE = re.compile(r"[0-9a-f]{32}\.json")
_TMP = re.compile(r"[0-9a-f]{32}\.json\.[0-9a-f]{16}\.tmp")   # what ``app_feed._write_private`` names its temporary file
_AT = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\+00:00")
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
        if not isinstance(k, str) or not 1 <= len(k) <= MAX_KEY_CHARS:
            raise ValueError("args keys must be 1 to 32 characters")
        if v is None or isinstance(v, bool):
            continue
        if isinstance(v, int):
            if abs(v) >= MAX_INT:
                raise ValueError("args numbers are too large")
            continue
        if isinstance(v, float) and math.isfinite(v):
            continue
        if isinstance(v, str) and len(v) <= MAX_VALUE_CHARS:
            continue
        raise ValueError("args values must be short text, numbers, booleans or None")


def _check_kind_device(kind: Any, device: Any) -> None:
    if not isinstance(kind, str) or kind not in KINDS:
        raise ValueError("unknown request kind")
    if (not isinstance(device, str) or not 1 <= len(device) <= MAX_DEVICE_CHARS or not device.isprintable()
            or device != device.strip()):
        raise ValueError("a request needs a device name of 1 to 64 plain characters")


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


def _owned_folder(state_dir: Path, name: str, *, create: bool) -> Path:
    """``state/app/<name>`` (``name`` may be ``requests/stop``), made (when ``create``) and kept owner-only. Raises OSError if it
    is a link or not a folder."""
    app = app_dir(state_dir)
    folder = app / name
    if create:
        if "/" in name:   # the parent first, with the same checks
            _owned_folder(state_dir, name.rsplit("/", 1)[0], create=True)
        app.mkdir(mode=0o700, parents=True, exist_ok=True)
        try:
            os.lstat(folder)
        except FileNotFoundError:
            try:
                folder.mkdir(mode=0o700)
            except FileExistsError:   # another request made it a moment ago; the checks below still apply
                pass
    st = os.lstat(folder)
    if not stat.S_ISDIR(st.st_mode):
        raise NotADirectoryError(f"{name} is not a plain folder")
    if create and os.name != "nt":
        os.chmod(folder, 0o700)
    return folder


def _folder_or_none(state_dir: Path, name: str) -> Path | None:
    try:
        if "/" in name:   # every folder on the way must be a plain folder too
            _owned_folder(state_dir, name.rsplit("/", 1)[0], create=False)
        return _owned_folder(state_dir, name, create=False)
    except OSError:
        return None


def write_request(state_dir: Path, req: dict[str, Any]) -> Path:
    """Raises OSError when the file cannot be written; no partial ``<id>.json`` is left."""
    _check_request(req)
    where = f"{REQUESTS_DIR}/{STOP_DIR}" if req["kind"] == "stop" else REQUESTS_DIR
    path = _owned_folder(state_dir, where, create=True) / f"{req['id']}.json"
    _write_private(path, req, indent=None)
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
            if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
                return None
            return f.read(MAX_FILE_BYTES + 1)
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


def count_pending(state_dir: Path, limit: int) -> int:
    """How many entries ``requests/`` holds, counting no further than ``limit`` (so a flooded folder costs little to ask)."""
    folder = _folder_or_none(state_dir, REQUESTS_DIR)
    if folder is None:
        return 0
    try:
        with os.scandir(folder) as it:   # (the Stop folder is not a waiting request)
            return sum(1 for _ in itertools.islice((e for e in it if e.name != STOP_DIR), limit))
    except OSError:
        return 0


def _newest_files(folder: Path, now: datetime, stats: dict[str, int], skip: tuple[str, ...] = ()) -> list[Path]:
    """One look at ``requests/``: removes junk, returns at most ``MAX_PER_PASS`` request files, the newest by file time.

    Junk is a plain file whose name is neither ``<32 hex>.json`` nor the writer's temporary name, once it is ``JUNK_AGE_S`` old (the
    writer's own temporary file, once ``TMP_AGE_S`` old). Nothing is followed: an entry that is not a regular file (a link, a
    folder, a pipe) is left alone and only counted. At most ``MAX_SCAN`` entries are looked at."""
    valid: list[tuple[float, str]] = []
    stamp = now.timestamp()
    try:
        it = os.scandir(folder)
    except OSError:
        return []
    with it:
        for e in itertools.islice(it, MAX_SCAN):
            if e.name in skip:
                continue
            try:
                st = e.stat(follow_symlinks=False)
                regular = stat.S_ISREG(st.st_mode)
                if not regular:   # a link, folder or pipe is never followed, read or removed: only counted
                    stats["left_alone"] = stats.get("left_alone", 0) + 1
                    continue
                if _FILE.fullmatch(e.name):
                    valid.append((st.st_mtime, e.path))
                elif stamp - st.st_mtime >= (TMP_AGE_S if _TMP.fullmatch(e.name) else JUNK_AGE_S):
                    os.unlink(e.path)
                    stats["removed"] = stats.get("removed", 0) + 1
            except OSError:
                continue
    return [Path(p) for _, p in heapq.nlargest(MAX_PER_PASS, valid)]


def _genuine_stops(folder: Path, now: datetime, stats: dict[str, int]) -> list[Path]:
    """``requests/stop`` holds Stop requests and nothing else. Every file in it is checked: one that is not a well-formed request of
    kind exactly "stop" for its own file name (or is too big, or not JSON) is removed at once, counted as junk, never returned and
    never run. Only genuine Stops count toward the ``MAX_PER_PASS`` bound (the newest by file time), so filling the folder with
    other requests cannot push a Stop out; the pass stays bounded by ``MAX_SCAN`` entries. Links, folders and pipes are left
    alone and counted, as everywhere."""
    found: list[tuple[float, str]] = []
    try:
        it = os.scandir(folder)
    except OSError:
        return []
    with it:
        for e in itertools.islice(it, MAX_SCAN):
            try:
                st = e.stat(follow_symlinks=False)
                if not stat.S_ISREG(st.st_mode):
                    stats["left_alone"] = stats.get("left_alone", 0) + 1
                    continue
                genuine = False
                if _FILE.fullmatch(e.name):
                    raw = _read_regular(Path(e.path))
                    if raw is not None and len(raw) <= MAX_FILE_BYTES:
                        try:
                            req = json.loads(raw.decode("utf-8"))
                            _check_request(req, e.name[:-5])
                            genuine = req["kind"] == "stop"
                        except (ValueError, RecursionError):
                            genuine = False
                    elif raw is None:
                        continue   # gone or unreadable right now: leave it for the next pass
                if genuine:
                    found.append((st.st_mtime, e.path))
                elif _TMP.fullmatch(e.name) and stamp_age(now, st.st_mtime) < TMP_AGE_S:
                    continue   # the writer's temporary file, perhaps still being written
                elif not _TMP.fullmatch(e.name) and not _FILE.fullmatch(e.name) and stamp_age(now, st.st_mtime) < JUNK_AGE_S:
                    continue   # (any other name: the usual short grace)
                else:
                    os.unlink(e.path)
                    stats["removed"] = stats.get("removed", 0) + 1
            except OSError:
                continue
    return [Path(p) for _, p in heapq.nlargest(MAX_PER_PASS, found)]


def stamp_age(now: datetime, mtime: float) -> float:
    return now.timestamp() - mtime


def read_pending(state_dir: Path, now: datetime, stats: dict[str, int] | None = None) -> list[dict[str, Any]]:
    """Well-formed requests, oldest first, each file removed as it is returned. One older than ``MAX_AGE_S`` (by the
    time the actions process stamped) comes back with ``"expired": True`` and must not be acted on. At most ``MAX_PER_PASS``
    files are read in one call, the newest by file time (a Stop is always among the newest when it is read), and junk in the
    folder is removed (see ``_newest_files``); ``stats`` (if given) gets ``removed`` and ``left_alone`` counts. Never raises."""
    _aware(now)
    stats = stats if stats is not None else {}
    stats.setdefault("removed", 0)
    stats.setdefault("left_alone", 0)
    out: list[tuple[datetime, dict[str, Any]]] = []
    folder = _folder_or_none(state_dir, REQUESTS_DIR)
    stop_folder = _folder_or_none(state_dir, f"{REQUESTS_DIR}/{STOP_DIR}")
    # the Stop folder is read first and fully (at most MAX_PER_PASS files), then the rest of the newest files
    paths = (_genuine_stops(stop_folder, now, stats) if stop_folder else []) + (
        _newest_files(folder, now, stats, skip=(STOP_DIR,)) if folder else [])
    for path in paths:
        raw = _read_regular(path)
        if raw is None:
            continue
        try:
            if len(raw) > MAX_FILE_BYTES:
                raise ValueError("too big")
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
    if not isinstance(body, dict):
        raise ValueError("a result must be an object")
    try:
        text = json.dumps(body, allow_nan=False)
    except (TypeError, ValueError, RecursionError):
        raise ValueError("a result must be plain standard JSON") from None
    if len(text.encode("utf-8")) > MAX_FILE_BYTES:
        raise ValueError("result is too big")
    _write_private(_owned_folder(state_dir, RESULTS_DIR, create=True) / f"{req_id}.json", body, indent=None)


def load_result(state_dir: Path, req_id: str) -> dict[str, Any] | None:
    if not _is_id(req_id):
        return None
    folder = _folder_or_none(state_dir, RESULTS_DIR)
    raw = _read_regular(folder / f"{req_id}.json") if folder else None
    if raw is None or len(raw) > MAX_FILE_BYTES:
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
    folder = _folder_or_none(state_dir, RESULTS_DIR)
    for path in _plain_files(folder) if folder else []:
        age = _mtime_age(path, now)
        if age is not None and age > KEEP_RESULTS_S:
            try:
                path.unlink()
                n += 1
            except OSError:
                pass
    return n
