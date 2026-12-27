"""The bridge: carries out what the phone asked for, through the engine's own functions, and writes the answer.

The phone-facing process (``app_actions``) only writes a small request file. This service runs with the engine's settings,
reads those files about once a second and does one of six things: stop (``killswitch.engage``), review / approve / reject
(``Approvals.review`` / ``approve`` / ``reject``), pair (store the device's public key) or look up a share. It writes
``state/app/results/<id>.json`` for the phone, and the view files (``app_views``) so the phone can look.

What the bridge never does, on any path: release the kill switch (no code here removes or rewrites ``state/HALT``; only
``engage`` writes it), weaken or skip an engine check (it calls the same functions the dashboard calls and passes their
refusals on word for word), or log a code, signature, key or secret. Reading and look-ups never reach the Groww login (the
views are built from files and the free price sources). Stop and real approvals go through the engine's own functions,
which use Groww exactly as the dashboard's Stop and Approve do, and only when real orders are switched on.

Approving a real order needs, in this order: approvals on; a stored P-256 key for the device that the owner has confirmed on the
server (``app-device confirm``: a key a phone has just paired is stored unconfirmed and can only read, reject and stop); a review code that this device
got for this offer in the last two minutes (used up by the attempt, whatever its outcome); a phone time within five minutes
of ours; and a valid signature over (offer, code, phone time and the order's mode, side, share and quantity, rebuilt from the offer book). Only then is ``Approvals.approve(offer, via="phone")`` called,
once, and the engine checks everything again. Codes live in memory only, so a restart forgets them.

Each pass reads at most ``app_requests.MAX_PER_PASS`` request files (the newest by file time) and removes junk from the requests
folder. A Stop that comes within a minute of a full engage, with the stop file still there, is answered "Already stopped." from that
engage's report instead of running the engine again (a Stop that also asks for the GTTs to be cancelled is never swallowed). After
every Stop the phone's badge file is rewritten at once, under the views' own lock. Every module a request can import is imported
when the bridge is built (``_PRELOAD``), so a code update cannot put new files under a running old bridge.

Threads: ``tick`` reads the request files and handles stop and pair right there, stop first, so a Stop is never held up and never
refused for age (a late one is engaged and says so). Review, approve and reject run one at a time on a dedicated engine thread
(an approved buy can wait minutes for its fill), look-ups and the slow views on one views worker; each has a small bounded queue.
The engine calls are serialised; a Stop deliberately does not wait for them (the HALT file it writes first makes the approval's own
checks refuse).

Shutdown never abandons an approval: the engine thread is not a daemon. When the loop is told to end (SIGTERM, ``stop()``) it stops
taking review/approve/reject (queued ones are answered "busy"), keeps ticking so that a Stop request is still carried out, and waits
for the one engine call that is in flight to finish and write its result, for up to ``SHUTDOWN_WAIT_S`` (the buy timeout plus two
minutes; ``Bridge`` computes it from ``settings.buy_timeout_s``). The service unit therefore needs ``TimeoutStopSec`` at least
``SHUTDOWN_WAIT_S`` seconds. If the wait runs out, one line says an approval was still in flight and the offer must be checked in
the Groww app. The engine thread is not a daemon, so the process itself ends only when that call returns, or when the service manager
kills it after ``TimeoutStopSec``: set the unit's ``TimeoutStopSec`` to ``SHUTDOWN_WAIT_S`` plus 30 seconds or more. The bridge's own
SIGTERM/SIGINT handler stays installed until shutdown is completely over (a second signal is noted and ignored), so only SIGKILL
ends the process early.
"""

from __future__ import annotations

import hashlib
import importlib
import json
import logging
import math
import os
import re
import secrets
import signal
import stat
import threading
import time
from collections import OrderedDict, deque
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable

from . import app_auth, app_feed, app_keys, app_requests, app_views, killswitch, live_approval
from .app_views import _clean_text, _plain, _public_offer
from .killswitch import UNKNOWN_HOW
from .live_offers import PRICE_MOVE_PCT, Refused
from .timezones import IST

log = logging.getLogger(__name__)

CODE_TTL_S = 120                 # a review code is good for this long, for one offer, one device, one use
SIG_SKEW_S = 300                 # the phone's own time inside the signed message must be this close to ours
CANNOT_APPROVE_NOW = "This order cannot be approved right now."
LOG_FILE = "app_requests.jsonl"  # in state/, not state/app/: the phone-facing processes cannot see it
LOG_ROTATE_BYTES = 2_621_440     # at this size the log is renamed to <name>.1: the two files together stay under 5 MB
HANDLED_KEEP_S = 600             # a request id is remembered this long, so it is accepted once
MAX_HANDLED = 10_000
MAX_CODES = 20                   # live review codes in all; the oldest is dropped first
LOOKUPS_PER_WINDOW = 20          # per device
LOOKUP_WINDOW_S = 600
LOOKUP_BUDGET_S = 60             # a look-up that has waited this long for the worker is answered "busy"
TOOLS_AT_ONCE = 3                # practice orders, questions and research running side by side
QUEUE_MAX = 8                    # look-ups waiting for the worker
ENGINE_QUEUE_MAX = 8             # review / approve / reject waiting for the engine thread
MAX_ROWS = 50                    # rows of one list shown in a stop summary
STOP_COALESCE_S = 60.0           # a Stop this soon after a full engage (stop file still there) is answered, not repeated
ALREADY_STOPPED = "Already stopped."
LATE_STOP = "Stopped. This request arrived late."
SWEEP_EVERY_S = 3600
SHUTDOWN_WAIT_S = 240.0          # default wait for an approval in flight at shutdown: the buy timeout (120 s) plus 120 s
SHUTDOWN_EXTRA_S = 120.0
SUMMARY_MAX = 4000
EXIT_SETTINGS_CHANGED = 75       # run_forever's result when it ended because .env changed (EX_TEMPFAIL): the unit starts it again
POLL_S = 0.2                     # how often the loop looks for a signal while it pauses
JOIN_S = 5.0                     # how long closing waits for the worker (it may be inside a slow source)

OFF = "Live approvals are switched off."
REVIEW_AGAIN = "Review this order again."
UNVERIFIED = "The approval could not be verified."
NO_KEY = "This phone cannot approve yet. Pair it on the server."
CONFIRM_FIRST = "This phone cannot approve yet. Confirm it on the server."
TOO_OLD = "This request is too old. Try again."
UNKNOWN = "Unknown request."
COULD_NOT = "The server could not do that."
SETTINGS_CHANGED = "The server's settings changed. Try again in a minute."
BUSY = "The server is busy. Try again."
NOT_A_SHARE = "That is not a share this app can look up."
TOO_MANY_LOOKUPS = "Too many look-ups. Try again in a few minutes."
BAD_KEY = "That key is not valid."
ALREADY_PAIRED = "This phone is already paired."
PAIR_CLOSED = "The pairing time has passed. Run app-device pair-again on the server."
STOP_FAILED = "Trading could not be stopped from here. Run python -m trading_agent kill-switch on the server."
STOPPED_UNSURE = ("Trading is stopped, but cancelling open orders at Groww may not have finished. Open orders may remain: "
                  "check the Groww app.")
ORDER_FAILED = "The order did not go through. Check the Groww app before doing anything else."
ORDER_UNKNOWN = "Not known whether the order reached Groww. Check the Groww app now. It will not be sent again."
UNKNOWN_FILE = "the approvals file could not be read: orders of unknown outcome cannot be listed: CHECK THE GROWW APP"
GROWW_TROUBLE = "could not reach Groww or list its orders: CHECK THE GROWW APP FOR OPEN ORDERS"
WATCH_NOTE = "a separate watch service idles from its next tick"
GTT_STATE = "GTT records not updated; the next GTT sync finds these GTTs cancelled at Groww"
_SYMBOL = re.compile(app_feed.SYMBOL_PATTERN)
_AT = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?(?:Z|\+00:00)")
_FAILED_LINE = re.compile(r"^(.*?\((?:id|ref)[^)]*\))")
_IDS = re.compile(r"\s*\((?:id|ref)[^)]*\)")
_PAIR_REFUSALS = {"already paired": ALREADY_PAIRED, "pairing window closed": PAIR_CLOSED, "invalid key": BAD_KEY,
                  "no such device": UNKNOWN}
_FAILURES = (Exception, SystemExit)   # an engine call that ends in SystemExit must not end the bridge


def _refuse(sentence: str) -> dict[str, Any]:
    return {"ok": False, "refused": sentence}


def _refusal(e: BaseException) -> dict[str, Any]:
    """The engine's own sentence for a ``Refused``, word for word (it is plain words), but cleaned like every free text before
    it goes into a result or the request log: nothing that looks like an address, key, path or token gets through."""
    return _refuse(app_feed.clean_text(str(e), limit=400))


def _num(v: Any) -> float | None:
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) else None


def _phone_time(text: Any) -> datetime | None:
    """The phone's own time as a UTC datetime: ``...Z`` or ``...+00:00`` only, never naive, never another zone."""
    if not isinstance(text, str) or _AT.fullmatch(text) is None:
        return None
    try:
        return datetime.fromisoformat(re.sub(r"(\.[0-9]{6})[0-9]+", r"\1", text[:-1] + "+00:00" if text.endswith("Z") else text))
    except ValueError:
        return None


def _limit_bound(offer: Any, mode: Any, settings: Any) -> float | None:
    """The worst price approving this offer now can lead to: the highest for a buy, the lowest for a sell. An approval is
    refused when the price is more than PRICE_MOVE_PCT from the offer's, and a real order's limit is MAX_SLIPPAGE_PCT beyond the
    price when it is sent (a practice order fills at the price itself). Rounded away from the owner's good side."""
    ref = offer.get("ref_price") if isinstance(offer, dict) else None
    side = offer.get("side") if isinstance(offer, dict) else None
    if isinstance(ref, bool) or not isinstance(ref, (int, float)) or not ref > 0 or side not in ("buy", "sell"):
        return None
    slip = float(getattr(settings, "max_slippage_pct", 0.5) or 0.0) if mode == "live" else 0.0
    sign = 1 if side == "buy" else -1
    paise = ref * (1 + sign * PRICE_MOVE_PCT / 100) * (1 + sign * slip / 100) * 100
    return (math.ceil(paise - 1e-6) if side == "buy" else math.floor(paise + 1e-6)) / 100


def _sign_fields(offer: Any) -> dict[str, Any] | None:
    """The four things the phone's signature covers, from an offer as the offer book holds it: ``{"mode", "side", "symbol",
    "qty"}``, or None when the offer is not something the phone can sign (a mode or side it does not know, a symbol with
    characters the message cannot carry, a quantity that is not a positive whole number). No code is issued for such an offer."""
    if not isinstance(offer, dict):
        return None
    qty = offer.get("qty")
    if isinstance(qty, float) and qty.is_integer():
        qty = int(qty)
    fields: dict[str, Any] = {"mode": offer.get("mode"), "side": offer.get("side"), "symbol": offer.get("symbol"), "qty": qty}
    try:
        app_keys.approval_message("x", "x", "x", **fields)   # the message's own rules decide what can be signed
    except (ValueError, TypeError):
        return None
    return fields


def _server_stamp(text: Any) -> datetime | None:
    """Parses the SERVER's own stamp on a request (``...+00:00``, whole seconds; the actions process wrote it, not the phone), or None.
    The phone's own time inside a signed approval is read by ``_phone_time``."""
    try:
        dt = datetime.fromisoformat(text) if isinstance(text, str) else None
        return dt if dt is not None and dt.tzinfo is not None else None
    except ValueError:
        return None


def _line(text: Any) -> str:
    """One line from the stop report with the Groww ids removed and anything that looks private cleaned."""
    return _clean_text(_IDS.sub("", str(text)))[:120]


def _failed_line(text: Any) -> str:
    """``<line>: <exception type>: <message>`` becomes just ``<line>``; a line that does not look so is not shown at all."""
    m = _FAILED_LINE.match(str(text))
    return _line(m.group(1)) if m else "an order"


def _safe_report(rep: Any) -> dict[str, Any]:
    """The engine's stop report with every free-text part that could carry an exception message, a path or an id replaced
    by fixed words. ``killswitch.summary`` of this report is what the phone is shown."""
    rep = rep if isinstance(rep, dict) else {}
    groww = rep.get("groww")
    if isinstance(groww, str) and groww.startswith("live orders are off"):
        groww = "live orders are off: no agent order can be open at Groww, nothing to cancel"
    elif isinstance(groww, str) and groww.startswith("no Groww client given"):
        groww = "no Groww client given: check the Groww app for open orders"
    elif groww:
        groww = GROWW_TROUBLE
    token = str(rep.get("token") or "")
    token = ("cached Groww token deleted" if token.startswith("cached Groww token deleted")
             else "no cached Groww token" if token.startswith("no cached Groww token") else "could not delete the cached token")

    def many(key: str, one: Callable[[Any], str]) -> list[str]:
        rows = rep.get(key)
        if not isinstance(rows, list):
            return []
        shown = [one(x) for x in rows[:MAX_ROWS]]
        return shown + ([f"and {len(rows) - MAX_ROWS} more"] if len(rows) > MAX_ROWS else [])
    out: dict[str, Any] = {
        "halted_at": rep.get("halted_at") if isinstance(rep.get("halted_at"), str) else None,
        "by": _clean_text(str(rep.get("by") or "unknown"))[:64], "already": bool(rep.get("already")), "watch": WATCH_NOTE,
        "groww": groww or None, "token": token, "alerted": [],
        "gtts_error": "could not list GTTs" if rep.get("gtts_error") else None,
        "gtts_state_error": GTT_STATE if rep.get("gtts_state_error") else None}
    for key in ("orders_cancelled", "orders_other", "orders_unknown", "gtts", "gtts_cancelled", "gtts_other"):
        out[key] = many(key, _line)
    out["unknown_error"] = UNKNOWN_FILE if rep.get("unknown_error") else None
    hows = rep.get("orders_unknown_how")
    out["orders_unknown_how"] = [h if isinstance(h, str) and h in UNKNOWN_HOW else "not_found_open"
                                 for h in (hows if isinstance(hows, list) else [])][:MAX_ROWS]
    for key in ("orders_failed", "gtts_failed"):
        out[key] = many(key, _failed_line)
    return out


def _clean_engage(report: Any) -> bool:
    """True when the engine's stop report shows nothing left undone: no order or GTT failed to cancel, GTTs could be listed and their
    records updated, Groww needed no cancelling (live orders off) or was reached (no "could not ..." text), the cached token was
    dealt with and this process's watch was stopped. Anything else means a further Stop must run the engine again."""
    if not isinstance(report, dict):
        return False
    if report.get("orders_failed") or report.get("gtts_failed") or report.get("gtts_error") or report.get("gtts_state_error"):
        return False
    if report.get("orders_unknown") or report.get("unknown_error"):   # an order that may be open was not confirmed: Stop again
        return False
    groww = report.get("groww")
    if groww and not str(groww).startswith("live orders are off"):
        return False
    token = str(report.get("token") or "")
    if not token.startswith(("cached Groww token deleted", "no cached Groww token")):
        return False
    return "could not" not in str(report.get("watch") or "")


def _stop_summary(report: dict[str, Any]) -> str:
    """The engine's own summary of the sanitised report, with one line (after the first) that always says how many open
    orders could not be cancelled, so a long list cut to ``MAX_ROWS`` rows never hides the count."""
    lines = killswitch.summary(_safe_report(report)).split("\n")
    failed, other = report.get("orders_failed"), report.get("orders_other")
    if report.get("groww") and not str(report.get("groww")).startswith(("live orders are off", "no Groww client given")):
        count = "unknown (Groww could not be reached), check the Groww app"
    else:
        count = str(len(failed) if isinstance(failed, list) else 0)
    extra = f" Open orders not placed by the agent and left alone: {len(other)}." if isinstance(other, list) and other else ""
    unconfirmed = report.get("orders_unknown")
    if isinstance(unconfirmed, list) and unconfirmed:
        extra += f" Orders not confirmed (outcome not known): {len(unconfirmed)}."
    lines.insert(1, f"Open orders that could not be cancelled: {count}.{extra}")
    return "\n".join(lines)


class _Lookup:
    """One look-up (or one review / approve / reject for the engine thread) waiting or running. Whoever finishes it first (its
    thread, the 60-second look-up watchdog or closing) answers it; the others find it done."""

    def __init__(self, req: dict[str, Any], symbol: str, created: datetime, deliver: Callable[[dict[str, Any]], None]):
        self.req, self.symbol, self.created, self.deliver = req, symbol, created, deliver
        self.screen = False   # True: ``symbol`` is a screener universe, not a share
        self._claim = threading.Lock()
        self.done = False

    def claim(self) -> bool:
        with self._claim:
            if self.done:
                return False
            self.done = True
            return True


class Bridge:
    def __init__(self, settings: Any, views: Any, *, approvals_fn: Callable[[], Any | None],
                 engage_fn: Callable[..., dict[str, Any]], clock: Callable[[], datetime], log_path: Path | None = None,
                 monotonic: Callable[[], float] = time.monotonic, shutdown_wait_s: float | None = None,
                 env_path: Path | None = None, stat_fn: Callable[[Path], Any] = os.stat,
                 notify_fn: Callable[[str, str], Any] | None = None, tools: Any = None):
        self.settings, self.views = settings, views
        self._tools = tools                                  # app_tools.Tools: practice orders, Ask Claude, research; None: refused
        self._tools_running, self._tools_lock = 0, threading.Lock()
        self._notify_fn = notify_fn   # (subject, body): the notifier the dashboard's Stop uses (Telegram / email)
        # The settings were read once, at start. If the .env file the owner edits no longer has the bytes it had then, this
        # bridge is working from stale settings (it could go on placing real orders after the owner switched them off): it
        # refuses review and approve from that moment, shows an unknown mode, and ends itself so the service manager starts
        # it again with the new settings. The check is one stat per pass; the file is read only when the stat changed.
        self._env_path = Path(env_path) if env_path is not None else None
        self._stat = stat_fn
        self._env_stat: tuple[Any, ...] | None = None
        self._env_digest: str | None = None
        self._settings_changed = False
        self._env_lock = threading.Lock()   # guards the four attributes above: tick and the engine thread both check
        self.exit_status = 0
        if self._env_path is not None:
            self._env_stat, self._env_digest = self._env_state()
        buy = getattr(settings, "buy_timeout_s", None)
        self._shutdown_wait = float(shutdown_wait_s if shutdown_wait_s is not None
                                    else buy + SHUTDOWN_EXTRA_S if isinstance(buy, (int, float)) and buy > 0 else SHUTDOWN_WAIT_S)
        self._odd_logged: tuple[int, float] | None = None
        # (monotonic time, cancel_gtt, answer, the stop file's "at") of the last CLEAN engage
        self._last_stop: tuple[float, bool, dict[str, Any], str] | None = None
        self._current: tuple[str, str] | None = None   # (kind, request id) of the engine call in flight
        self._warned = False                           # the "approval still in flight" line is logged once
        self._mono = monotonic                      # lifetimes of codes and handled ids: a wall clock that jumps cannot stretch them
        self.state_dir = Path(settings.state_dir)
        self._approvals_fn, self._engage_fn, self.clock = approvals_fn, engage_fn, clock
        self._log_path = Path(log_path) if log_path is not None else self.state_dir / LOG_FILE
        self._engine = threading.Lock()             # every Approvals call (the engine thread, or handle() directly): never two at once
        self._lock = threading.Lock()               # guards _codes, _handled and _lookup_times
        self._log_lock = threading.Lock()
        # code -> (offer, device, approvals mode, key, expires, what the phone was shown: mode, side, symbol, qty)
        self._codes: OrderedDict[str, tuple[str, str, str, str, float, dict[str, Any]]] = OrderedDict()
        self._handled: dict[str, float] = {}
        self._lookup_times: dict[str, deque[datetime]] = {}
        self._cv = threading.Condition()            # guards everything below, and wakes the worker
        self._jobs: deque[_Lookup] = deque()
        self._ejobs: deque[_Lookup] = deque()
        self._open: set[_Lookup] = set()
        self._want_pass = self._want_refresh = self._busy = self._ebusy = self._closing = False
        self._worker: threading.Thread | None = None
        self._eworker: threading.Thread | None = None
        self._stop = threading.Event()              # set only by ``stop()`` and by the loop itself, never by a signal handler
        self._signalled = False                     # what the signal handler sets: a plain attribute, no lock

    def now(self) -> datetime:
        return self.clock()

    # -- stale settings ---------------------------------------------------------------------------------------------
    def _env_state(self) -> tuple[tuple[Any, ...] | None, str | None]:
        """(stat key, digest of the bytes) of the .env file; (None, None) when it does not exist or cannot be read."""
        try:
            st = self._stat(self._env_path)   # type: ignore[arg-type]
        except OSError:
            return None, None
        key = (st.st_mtime_ns, st.st_size, st.st_ino)
        try:
            return key, hashlib.sha256(Path(self._env_path).read_bytes()).hexdigest()   # type: ignore[arg-type]
        except OSError:
            return key, "unreadable"

    def _check_env(self) -> None:
        with self._env_lock:
            self._check_env_locked()

    def _check_env_locked(self) -> None:
        if self._env_path is None or self._settings_changed:
            return
        try:
            st = self._stat(self._env_path)
            key: tuple[Any, ...] | None = (st.st_mtime_ns, st.st_size, st.st_ino)
        except OSError:
            key = None
        if key == self._env_stat:
            return
        if key is None:
            digest = None
        else:
            try:
                digest = hashlib.sha256(Path(self._env_path).read_bytes()).hexdigest()
            except OSError:
                digest = "unreadable"
        if digest == self._env_digest:
            self._env_stat = key   # touched, same bytes
            return
        self._settings_changed = True
        log.warning("the settings file changed: review and approve are refused and the bridge restarts itself")
        try:
            self.views.settings_changed = True
            self.views.write_mode()
        except _FAILURES as e:  # noqa: BLE001 - the refusal does not depend on the file being written
            log.warning("mode file not rewritten (%s)", type(e).__name__)

    # -- the common rules -------------------------------------------------------------------------------------------
    def _remember(self, rid: str, mono: float) -> bool:
        """Notes a request id; False when it was already seen in the last ``HANDLED_KEEP_S`` seconds."""
        with self._lock:
            for old in [i for i, t in self._handled.items() if mono - t > HANDLED_KEEP_S]:
                del self._handled[old]
            if rid in self._handled:
                return False
            self._handled[rid] = mono
            while len(self._handled) > MAX_HANDLED:
                del self._handled[next(iter(self._handled))]
            return True

    def _seen(self, rid: str) -> bool:
        with self._lock:
            return rid in self._handled

    def _dispatch(self, req: dict[str, Any], deliver: Callable[[dict[str, Any]], None],
                  queued: bool) -> dict[str, Any] | _Lookup:
        """The result body, or the queued job (whose body ``deliver`` receives later). Order: too old, seen before, device no
        longer registered, then the kind. A stop is never too old: a late stop only makes things safer, so it is engaged and
        the result says it came late. With ``queued`` review / approve / reject go to the engine thread; otherwise they run now."""
        now, kind, device = self.now(), req["kind"], req["device"]
        fresh = self._remember(req["id"], self._mono())
        late = req.get("expired") is True
        if late and kind != "stop":
            return _refuse(TOO_OLD)
        if not fresh:
            return _refuse(UNKNOWN)
        if device not in {d["name"] for d in app_auth.list_devices(self.state_dir)}:
            return _refuse(UNKNOWN)
        args = req["args"] if isinstance(req.get("args"), dict) else {}
        if kind == "stop":
            return self._stop_all(device, args, late)
        if kind in ("review", "approve", "reject"):
            if queued:
                return self._enqueue_engine(req, device, args, deliver)
            return self._engine_call(kind, device, args, now)
        if kind == "pair":
            return self._pair(device, args, now, _server_stamp(req.get("at")))
        if kind == "lookup":
            return self._lookup(req, device, args, now, deliver)
        if kind in ("practice", "ask", "research") and self._tools is not None:
            return self._tool(req, args, deliver)
        return _refuse(UNKNOWN)

    def _engine_call(self, kind: str, device: str, args: dict[str, Any], now: datetime) -> dict[str, Any]:
        if device not in {d["name"] for d in app_auth.list_devices(self.state_dir)}:   # revoked while the job waited
            return _refuse(UNKNOWN)
        if kind in ("review", "approve"):
            self._check_env()   # fresh, as the job starts: it may have been read from the files before the change
            if self._settings_changed:
                return _refuse(SETTINGS_CHANGED)   # nothing is placed and no code is issued from stale settings
        if kind == "review":
            return self._review(device, args, now)
        if kind == "approve":
            # An approve already past the check above is finished normally: it was authorised under the old settings, and
            # the engine reads nothing again once it holds its Approvals.
            return self._approve(device, args, now)
        return self._reject(args)

    def _run(self, req: dict[str, Any], deliver: Callable[[dict[str, Any]], None], queued: bool = False) -> _Lookup | None:
        """Handles one request; ``deliver`` gets the body exactly once (at once, or from a worker thread for a queued job)."""
        try:
            out = self._dispatch(req, deliver, queued)
        except _FAILURES as e:  # noqa: BLE001 - one bad request never stops the next; only the type is logged
            log.warning("request %s failed (%s)", req.get("kind"), type(e).__name__)
            out = _refuse(COULD_NOT)
        if isinstance(out, _Lookup):
            return out
        deliver(out)
        return None

    def handle(self, req: dict[str, Any]) -> dict[str, Any]:
        """Runs one request now and returns its result (with ``kind``, ``device`` and ``done_at``). It writes no result
        file; ``tick`` does. A look-up waits here for the worker, up to ``LOOKUP_BUDGET_S``."""
        box: list[dict[str, Any]] = []
        done = threading.Event()

        def deliver(body: dict[str, Any]) -> None:
            box.append(self._finalise(req, body))
            done.set()
        job = self._run(req, deliver)   # inline: only a look-up comes back as a job
        if job is not None and not done.wait(LOOKUP_BUDGET_S):
            self._finish_lookup(job, _refuse(BUSY))
        return box[0]

    def tick(self) -> int:
        """Reads the pending request files; stop requests first, and a stop (and a pair) is carried out right here, never
        behind anything. Review, approve and reject are queued for the engine thread and look-ups for the views worker, so
        nothing a slow call does can make a later request too old. Returns how many were read."""
        self._check_env()
        stats: dict[str, int] = {}
        reqs = app_requests.read_pending(self.state_dir, self.now(), stats)   # at most 500 files, the newest; junk removed
        self._note_odd_entries(stats.get("left_alone", 0))
        reqs.sort(key=lambda r: r["kind"] != "stop")   # stable: the rest stay oldest first
        for req in reqs:
            try:
                self._run(req, self._publisher(req, dup=self._seen(req["id"])), queued=True)
            except _FAILURES as e:  # noqa: BLE001 - whatever happened to this one, the next still runs
                log.warning("request %s was not answered (%s)", req.get("kind"), type(e).__name__)
        self._expire_lookups(self.now())
        return len(reqs)

    def _note_odd_entries(self, count: int) -> None:
        """Entries in the requests folder that are not plain files are never touched; say so when the number changes, and
        otherwise at most every ten minutes. Names are never logged."""
        mono = self._mono()
        last = self._odd_logged
        if count and (last is None or last[0] != count or mono - last[1] >= 600):
            self._odd_logged = (count, mono)
            log.warning("%d entries in the requests folder are not plain files and were left alone", count)
        elif not count:
            self._odd_logged = None

    def _publisher(self, req: dict[str, Any], *, dup: bool) -> Callable[[dict[str, Any]], None]:
        def deliver(body: dict[str, Any]) -> None:
            final = self._finalise(req, body)
            if dup:   # the same id again: the first answer stays, nothing is overwritten
                return
            try:
                app_requests.write_result(self.state_dir, req["id"], final)
            except Exception as e:  # noqa: BLE001 - the next request still runs; only the type is logged
                log.warning("result not written (%s)", type(e).__name__)
                if not isinstance(e, OSError):   # a result the file rules refuse: say at least that it could not be done
                    try:
                        app_requests.write_result(self.state_dir, req["id"], {**_refuse(COULD_NOT), "kind": final["kind"],
                                                                              "device": final["device"], "done_at": final["done_at"]})
                    except Exception as e2:  # noqa: BLE001
                        log.warning("result not written (%s)", type(e2).__name__)
        return deliver

    def _finalise(self, req: dict[str, Any], body: dict[str, Any]) -> dict[str, Any]:
        out = {**body, "kind": req["kind"], "device": req["device"],
               "done_at": self.now().astimezone(IST).isoformat(timespec="seconds")}
        self._log_line(req, out)
        return out

    # -- the log ---------------------------------------------------------------------------------------------------
    def _log_line(self, req: dict[str, Any], out: dict[str, Any]) -> None:
        """One line per request: id, kind, device, times, ok and (for a refusal) its sentence. Never arguments, codes,
        signatures, keys, secrets or exception text."""
        rec: dict[str, Any] = {"id": req["id"], "kind": req["kind"], "device": req["device"], "at": req["at"],
                               "done_at": out["done_at"], "ok": out.get("ok") is True}
        if not rec["ok"]:
            rec["refused"] = str(out.get("refused") or "")[:200]
        line = (json.dumps(rec) + "\n").encode("utf-8")
        flags = os.O_WRONLY | os.O_APPEND | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0)
        try:
            with self._log_lock:
                try:
                    st = os.lstat(self._log_path)   # never follow a link: only a plain file is rotated
                    if stat.S_ISREG(st.st_mode) and st.st_size >= LOG_ROTATE_BYTES:
                        os.chmod(self._log_path, 0o600)
                        os.replace(self._log_path, self._log_path.with_name(self._log_path.name + ".1"))
                except FileNotFoundError:
                    pass
                fd = os.open(self._log_path, flags, 0o600)
                try:
                    os.write(fd, line)
                finally:
                    os.close(fd)
        except OSError as e:
            log.warning("request log not written (%s)", type(e).__name__)

    # -- stop ------------------------------------------------------------------------------------------------------
    def _halt_status(self) -> tuple[bool, dict[str, Any] | None]:
        """(readable, the HALT record or None). A status that raises is "state unknown", never an answer."""
        try:
            return True, killswitch.status(self.state_dir)
        except _FAILURES as e:  # noqa: BLE001
            log.warning("stop: the halt state could not be read (%s)", type(e).__name__)
            return False, None

    def _stop_all(self, device: str, args: dict[str, Any], late: bool = False) -> dict[str, Any]:
        """Never takes the engine lock and never waits for a worker: a Stop must not queue behind an approval. Running while an
        approve is in flight is safe: ``engage`` writes the HALT file first, and from then on the approve's own checks
        (``Deps.halted``) and the broker's ``halt_fn`` refuse to place anything, while the kill switch cancels what is open.

        A Stop that comes within ``STOP_COALESCE_S`` of a full engage, while HALT is still there, is answered from that
        engage's (already cleaned) answer with "Already stopped." and does not run the engine again: twenty presses do not mean
        twenty Groww logins, order listings and alerts. A Stop that also asks for the GTTs to be cancelled when the earlier one
        did not is never swallowed, and a Stop with no HALT file always engages."""
        cancel = args.get("cancel_gtt") is True
        readable, halt_now = self._halt_status()
        before = halt_now is not None
        last = self._last_stop
        if (halt_now is not None and last is not None and self._mono() - last[0] < STOP_COALESCE_S and (last[1] or not cancel)
                and halt_now.get("at") == last[3]):   # the SAME stop file this engage wrote, not one made again by another path
            return self._stop_answer({**last[2], "already": True}, late, again=True)
        report: Any = None
        try:
            report = self._engage_fn(by=f"phone:{device}", cancel_gtt=cancel)
        except _FAILURES as e:  # noqa: BLE001 - the halt file decides what is true, whatever step failed
            log.warning("stop: the engine raised (%s)", type(e).__name__)
        self._write_mode_now()   # the badge must be right at once, whatever the views worker is doing
        self._request_refresh()
        readable, halt = self._halt_status()   # a fresh look: this is what the answer rests on
        if halt is None:   # never say stopped unless the file is there
            return _refuse(STOP_FAILED)
        summary = (_stop_summary(report) if isinstance(report, dict) else STOPPED_UNSURE)
        at, by = halt.get("at"), halt.get("by")
        body = {"ok": True, "already": before, "summary": summary[:SUMMARY_MAX],
                "halt": {"at": at if isinstance(at, str) else None, "by": _clean_text(str(by or "unknown"))[:64]}}
        if _clean_engage(report) and isinstance(at, str):   # only an engage with nothing left undone is remembered
            with self._lock:
                self._last_stop = (self._mono(), cancel, body, at)
        return self._stop_answer(body, late)

    @staticmethod
    def _stop_answer(body: dict[str, Any], late: bool, again: bool = False) -> dict[str, Any]:
        out = dict(body)
        summary = str(out.get("summary") or "")
        if again:
            summary = f"{ALREADY_STOPPED}\n{summary}"
        if late:
            summary = f"{LATE_STOP}\n{summary}"
            out["late"] = True
        out["summary"] = summary[:SUMMARY_MAX]
        return out

    def _write_mode_now(self) -> None:
        """Rewrites mode.json right after a Stop (file-only work, under the views' own lock): a failure is only logged."""
        try:
            self.views.write_mode()
        except _FAILURES as e:  # noqa: BLE001 - the Stop stands whether or not the badge file was written
            log.warning("mode file not rewritten after the stop (%s)", type(e).__name__)

    # -- review ----------------------------------------------------------------------------------------------------
    def _approvals(self) -> Any | None:
        return self._approvals_fn()

    def _mode_can_approve(self) -> bool:
        try:
            doc = self.views.write_mode()
        except _FAILURES as e:  # noqa: BLE001 - not knowing the mode means no code
            log.warning("mode not readable for a review (%s)", type(e).__name__)
            return False
        return isinstance(doc, dict) and doc.get("can_approve") is True

    def _can_approve(self, key: Any) -> bool:
        """``key`` is the device's CONFIRMED key (``app_auth.approver_key_of``) or None."""
        return isinstance(key, str) and app_keys.valid_pubkey(key) and self._mode_can_approve()

    def _new_code(self, offer: str, device: str, mode: str, key: str, sign: dict[str, Any]) -> str:
        """A code for this offer and device, tied to the approvals mode, the device's key and the order (mode, side, symbol,
        quantity) it was reviewed with."""
        code, mono = secrets.token_urlsafe(24), self._mono()
        with self._lock:
            self._drop_expired_codes(mono)
            for old, rec in list(self._codes.items()):
                if rec[0] == offer and rec[1] == device:
                    del self._codes[old]
            self._codes[code] = (offer, device, mode, key, mono + CODE_TTL_S, dict(sign))
            while len(self._codes) > MAX_CODES:
                self._codes.popitem(last=False)
        return code

    def _drop_expired_codes(self, mono: float) -> None:
        for old in [c for c, rec in self._codes.items() if mono >= rec[4]]:
            del self._codes[old]

    def _drop_device_codes(self, device: str) -> None:
        with self._lock:
            for old in [c for c, rec in self._codes.items() if rec[1] == device]:
                del self._codes[old]

    def _take_code(self, code: Any, device: str) -> tuple[str, str, str, str, dict[str, Any]] | None:
        """Uses the code up. (offer, device, mode, key, order) it was made with, or None when there is no such live code. A code
        that belongs to another device is not touched (None): somebody else's attempt must not burn the owner's code."""
        if not isinstance(code, str):
            return None
        with self._lock:
            entry = self._codes.get(code)
            if entry is None or entry[1] != device:
                return None
            del self._codes[code]
        return (*entry[:4], entry[5]) if entry is not None and self._mono() < entry[4] else None

    def _review(self, device: str, args: dict[str, Any], now: datetime) -> dict[str, Any]:
        offer = args.get("offer")
        with self._engine:
            ap = self._approvals()
            if ap is None:
                return _refuse(OFF)
            if not isinstance(offer, str):
                return _refuse("No such offer.")
            try:
                r = ap.review(offer)
            except Refused as e:
                return _refusal(e)
        checks = []
        for c in (r.get("checks") or [])[:20]:
            name, ok, text = c
            checks.append({"name": _clean_text(str(name))[:40], "ok": bool(ok), "text": _clean_text(str(text))})
        key = app_auth.approver_key_of(self.state_dir, device)   # only a key the owner confirmed on the server may approve
        can = self._can_approve(key)
        body: dict[str, Any] = {"ok": bool(r.get("ok")), "offer": _public_offer(r.get("offer")), "price": _num(r.get("price")),
                                "cash": _num(r.get("cash")), "checks": checks, "budget": _plain(r.get("budget")), "can_approve": can}
        mode = getattr(ap, "mode", None)
        bound = _limit_bound(r.get("offer"), mode, self.settings)
        if bound is not None:
            body["limit_bound"] = bound   # shown only: nothing is decided by it here or on the phone
        sign = _sign_fields(r.get("offer"))
        if sign is not None:
            body["sign"] = sign   # exactly what the phone signs, from the offer book as it is now
        shown = body["offer"]
        approvable = bool(r.get("ok")) and isinstance(shown, dict) and shown.get("status") == "pending"
        if not approvable:
            body["cannot_approve"] = CANNOT_APPROVE_NOW   # a failed check, or an offer that is no longer open: no code is issued
        elif can and isinstance(key, str) and isinstance(mode, str) and sign is not None:
            body["code"] = self._new_code(offer, device, mode, key, sign)
            body["code_expires_in"] = CODE_TTL_S
        elif key is None and app_auth.pubkey_of(self.state_dir, device) is not None:
            body["cannot_approve"] = f"Confirm this phone on the server: app-device confirm {device} <the code on this screen>"
        return body

    # -- approve ---------------------------------------------------------------------------------------------------
    def _approve(self, device: str, args: dict[str, Any], now: datetime) -> dict[str, Any]:
        with self._engine:
            ap = self._approvals()
            if ap is None:
                return _refuse(OFF)
            try:   # defence in depth, before the code is touched: the engine would refuse too, but the code must not be burned
                halted = killswitch.reason(self.state_dir, "place an approved order")
            except _FAILURES as e:  # noqa: BLE001
                log.warning("approve: the halt state could not be read (%s)", type(e).__name__)
                return _refuse(COULD_NOT)
            if halted:
                return _refuse(halted[:400])
            key = app_auth.approver_key_of(self.state_dir, device)
            if key is None and app_auth.pubkey_of(self.state_dir, device) is not None:
                return _refuse(CONFIRM_FIRST)   # a key is stored, but the owner has not confirmed it on the server
            if not (isinstance(key, str) and app_keys.valid_pubkey(key)):
                return _refuse(NO_KEY)
            offer, code, at, sig = args.get("offer"), args.get("code"), args.get("at"), args.get("sig")
            held = self._take_code(code, device)   # used up here: a failed attempt needs a new review
            # the code must be for this offer and device, in the approvals mode (practice or real) and with the key it was
            # reviewed with: a switch of mode or a new key means the person has not seen what would now happen
            if held is None or held[:4] != (offer, device, getattr(ap, "mode", None), key):
                return _refuse(REVIEW_AGAIN)
            # what the phone is signing is read from the offer book NOW, never from the request: if the offer is no longer the
            # order that was reviewed, the person has not seen what would now happen
            current = _sign_fields(self._book_offer(ap, offer))
            if current is None or current != held[4]:
                return _refuse(REVIEW_AGAIN)
            phone = _phone_time(at)
            if phone is None or abs((now - phone).total_seconds()) > SIG_SKEW_S or not isinstance(sig, str):
                return _refuse(UNVERIFIED)
            if not (isinstance(offer, str) and isinstance(code, str) and isinstance(at, str)
                    and app_keys.verify_approval(key, offer, code, at, sig, **current)):
                return _refuse(UNVERIFIED)
            try:
                placed = ap.approve(offer, via="phone")
            except Refused as e:
                self._request_refresh()
                return _refusal(e)
            except _FAILURES as e:
                # Anything else raised after the offer was claimed may have come after the order was sent: it is not a refusal.
                # Only an offer still pending (never claimed) is a plain failure; one that cannot be read is not known either.
                log.warning("approve: the engine raised (%s)", type(e).__name__)
                cur = self._book_offer(ap, offer)
                if isinstance(cur, dict) and cur.get("status") == "pending":
                    raise
                self._request_refresh()
                return {"ok": False, "unknown": ORDER_UNKNOWN, "offer": _public_offer(cur if isinstance(cur, dict) else {"id": offer})}
        self._request_refresh()
        public = _public_offer(placed)
        if public.get("status") == "failed":
            return {**_refuse(ORDER_FAILED), "offer": public}
        if public.get("status") == "unknown":   # the order may have gone: neither a success nor "did not go through"
            return {"ok": False, "unknown": ORDER_UNKNOWN, "offer": public}
        return {"ok": True, "offer": public}

    @staticmethod
    def _book_offer(ap: Any, offer: Any) -> Any:
        try:
            return ap.book.get(offer)
        except _FAILURES:
            return None

    def _reject(self, args: dict[str, Any]) -> dict[str, Any]:
        offer = args.get("offer")
        with self._engine:
            ap = self._approvals()
            if ap is None:
                return _refuse(OFF)
            if not isinstance(offer, str):
                return _refuse("No such offer.")
            try:
                rejected = ap.reject(offer, via="phone")
            except Refused as e:
                return _refusal(e)
        self._request_refresh()
        return {"ok": True, "offer": _public_offer(rejected)}

    # -- pair ------------------------------------------------------------------------------------------------------
    def _pair(self, device: str, args: dict[str, Any], now: datetime, stamped: datetime | None = None) -> dict[str, Any]:
        key = args.get("pubkey")
        if not isinstance(key, str) or not app_keys.valid_pubkey(key):
            return _refuse(BAD_KEY)
        stored = app_auth.set_pubkey(self.state_dir, device, key, now, stamped)
        if stored != "stored":
            return _refuse(_PAIR_REFUSALS.get(stored, COULD_NOT))
        self._drop_device_codes(device)   # a new key: no code reviewed before it may be used
        fingerprint = app_keys.fingerprint(key)
        self._announce_pairing(device, fingerprint)
        return {"ok": True, "fingerprint": fingerprint}

    def _announce_pairing(self, device: str, fingerprint: str) -> None:
        """Every new phone key is logged (device name and fingerprint, nothing else) and sent to the owner through the notifier
        Stop uses, so a key the owner did not add is noticed. Sent from a short thread, so a slow notifier never holds up a
        Stop; a failure is only logged and never fails the pairing."""
        log.info("a phone key was added for %s: %s", device, fingerprint)
        if self._notify_fn is None:
            return
        notify = self._notify_fn
        subject = f"[PHONE KEY] a phone key was added for {device}"
        body = (f"A phone key was added for {device}: {fingerprint} (compare with the phone; confirm only with the code from the "
                f"phone's screen). If this was not you, run app-device revoke {device}.")

        def send() -> None:
            try:
                notify(subject, body)
            except _FAILURES as e:  # noqa: BLE001 - the pairing stands whatever the notifier does; only the type is logged
                log.warning("the new-key message was not sent (%s)", type(e).__name__)
        threading.Thread(target=send, name="app-bridge-notify", daemon=True).start()

    # -- the engine thread ----------------------------------------------------------------------------------------
    def _enqueue_engine(self, req: dict[str, Any], device: str, args: dict[str, Any],
                        deliver: Callable[[dict[str, Any]], None]) -> dict[str, Any] | _Lookup:
        job = _Lookup(req, "", self.now(), deliver)
        with self._cv:
            if self._closing or len(self._ejobs) >= ENGINE_QUEUE_MAX:
                return _refuse(BUSY)
            self._ejobs.append(job)
            self._open.add(job)
            if self._eworker is None:
                self._eworker = threading.Thread(target=self._ework, name="app-bridge-engine")   # not a daemon: exit waits for an approval in flight
                self._eworker.start()
            self._cv.notify_all()
        return job

    def _ework(self) -> None:
        """Review, approve and reject, one at a time. They may take minutes (an approved buy waits for its fill), which is
        why a Stop is never handled here."""
        while True:
            with self._cv:
                while not self._ejobs and not self._closing:
                    self._cv.wait()
                if self._closing:
                    return
                job = self._ejobs.popleft()
                if job.done:   # already answered (busy): it must never run
                    self._cv.notify_all()
                    continue
                self._ebusy = True
                self._current = (job.req["kind"], job.req["id"])
            try:
                req = job.req
                try:
                    body = self._engine_call(req["kind"], req["device"], req["args"] if isinstance(req.get("args"), dict) else {},
                                             self.now())
                except _FAILURES as e:  # noqa: BLE001 - the thread never dies; only the type is logged
                    log.warning("request %s failed (%s)", req.get("kind"), type(e).__name__)
                    body = _refuse(COULD_NOT)
                self._finish_lookup(job, body)
            except _FAILURES as e:  # noqa: BLE001
                log.warning("engine thread: answer not delivered (%s)", type(e).__name__)
            finally:
                with self._cv:
                    self._ebusy, self._current = False, None
                    self._cv.notify_all()

    # -- look-ups --------------------------------------------------------------------------------------------------
    def _lookup(self, req: dict[str, Any], device: str, args: dict[str, Any], now: datetime,
                deliver: Callable[[dict[str, Any]], None]) -> dict[str, Any] | _Lookup:
        screen = args.get("screen")   # a look-up of one screener universe instead of one share: same queue, same limits
        symbol = screen if screen is not None else args.get("symbol")
        if screen is not None and screen not in app_feed.SCREEN_UNIVERSES:
            return _refuse(NOT_A_SHARE)
        if not (isinstance(symbol, str) and symbol.isascii() and _SYMBOL.fullmatch(symbol)):
            return _refuse(NOT_A_SHARE)
        with self._lock:
            times = self._lookup_times.setdefault(device, deque())
            while times and (now - times[0]).total_seconds() >= LOOKUP_WINDOW_S:
                times.popleft()
            if len(times) >= LOOKUPS_PER_WINDOW:
                return _refuse(TOO_MANY_LOOKUPS)
        job = _Lookup(req, symbol, now, deliver)
        job.screen = screen is not None
        with self._cv:
            if self._closing or len(self._jobs) >= QUEUE_MAX:
                return _refuse(BUSY)
            self._jobs.append(job)
            self._open.add(job)
            self._start_worker()
            self._cv.notify_all()
        with self._lock:
            self._lookup_times[device].append(now)
        return job

    def _tool(self, req: dict[str, Any], args: dict[str, Any], deliver: Callable[[dict[str, Any]], None]) -> dict[str, Any] | _Lookup:
        """On a thread of its own, so a question that takes a minute holds up no look-up, no approval and no Stop."""
        with self._tools_lock:
            if self._closing or self._tools_running >= TOOLS_AT_ONCE:
                return _refuse(BUSY)
            self._tools_running += 1
        job = _Lookup(req, "", self.now(), deliver)

        def run() -> None:
            try:
                body = self._tools.run(req["kind"], args)
            except _FAILURES as e:  # noqa: BLE001 - only the type is logged
                log.warning("%s failed (%s)", req["kind"], type(e).__name__)
                body = _refuse(COULD_NOT)
            finally:
                with self._tools_lock:
                    self._tools_running -= 1
            self._finish_lookup(job, body)
        threading.Thread(target=run, name="app-bridge-tool", daemon=True).start()
        return job

    def _finish_lookup(self, job: _Lookup, body: dict[str, Any]) -> None:
        if job.claim():
            with self._cv:
                self._open.discard(job)
            job.deliver(body)

    def _expire_lookups(self, now: datetime) -> None:
        """A look-up still waiting after ``LOOKUP_BUDGET_S`` is answered busy; the worker's late answer is then ignored."""
        with self._cv:
            late = [j for j in self._open if j.req["kind"] == "lookup" and (now - j.created).total_seconds() > LOOKUP_BUDGET_S]
        for job in late:
            self._finish_lookup(job, _refuse(BUSY))

    def _run_lookup(self, job: _Lookup) -> None:
        if job.done:
            return
        try:
            body: dict[str, Any]
            if job.screen:
                self.views.write_screen(job.symbol)
                body = {"ok": True, "screen": job.symbol}
            else:
                self.views.write_stock(job.symbol)
                body = {"ok": True, "symbol": job.symbol}
        except ValueError:
            body = _refuse(NOT_A_SHARE)
        except _FAILURES as e:  # noqa: BLE001
            log.warning("look-up failed (%s)", type(e).__name__)
            body = _refuse(COULD_NOT)
        self._finish_lookup(job, body)

    # -- the worker --------------------------------------------------------------------------------------------------
    def _start_worker(self) -> None:
        """With ``self._cv`` held."""
        if self._worker is None and not self._closing:
            self._worker = threading.Thread(target=self._work, name="app-bridge-worker", daemon=True)
            self._worker.start()

    def refresh_all(self) -> None:
        """Asks the worker for a full pass of every view (several requests become one)."""
        with self._cv:
            if not self._closing:
                self._want_pass = True
                self._start_worker()
                self._cv.notify_all()

    def _request_refresh(self) -> None:
        """Asks the worker to rewrite the mode and the offers (several requests become one)."""
        with self._cv:
            if not self._closing:
                self._want_refresh = True
                self._start_worker()
                self._cv.notify_all()

    def _work(self) -> None:
        while True:
            with self._cv:
                while not (self._jobs or self._want_pass or self._want_refresh) and not self._closing:
                    self._cv.wait()
                if self._closing:
                    return
                job: _Lookup | None = None
                if self._jobs:
                    what, job = "lookup", self._jobs.popleft()
                elif self._want_pass:
                    what, self._want_pass, self._want_refresh = "pass", False, False
                else:
                    what, self._want_refresh = "refresh", False
                self._busy = True
            try:
                if job is not None:
                    self._run_lookup(job)
                elif what == "pass":
                    self.views.write_all()
                else:
                    for write in (self.views.write_mode, self.views.write_offers):
                        try:
                            write()
                        except _FAILURES as e:  # noqa: BLE001
                            log.warning("view refresh failed (%s)", type(e).__name__)
            except _FAILURES as e:  # noqa: BLE001 - the worker never dies
                log.warning("view work %s failed (%s)", what, type(e).__name__)
            finally:
                with self._cv:
                    self._busy = False
                    self._cv.notify_all()

    def drain(self, timeout: float = 10.0, which: str = "all") -> bool:
        """Waits until the threads have nothing queued and are idle (``which``: "all", "engine" or "views"). False on timeout."""
        def idle() -> bool:
            engine = not (self._ejobs or self._ebusy)
            views = not (self._jobs or self._want_pass or self._want_refresh or self._busy)
            return (engine or which == "views") and (views or which == "engine")
        with self._cv:
            return self._cv.wait_for(idle, timeout)

    def _begin_closing(self) -> list[_Lookup]:
        """No new engine or view work from here on; the engine jobs that have not started are taken off the queue."""
        with self._cv:
            self._closing = True
            queued = list(self._ejobs)
            self._ejobs.clear()
            self._cv.notify_all()
        return queued

    def close(self, engine_wait: float | None = None) -> None:
        """Answers queued engine jobs and open look-ups "busy", stops the views worker (a few seconds' wait) and waits for an
        engine call in flight (up to ``engine_wait``, by default the shutdown wait). Safe to repeat."""
        queued = self._begin_closing()
        with self._cv:
            views, engine, self._worker, self._eworker = self._worker, self._eworker, None, None
            open_jobs = [j for j in self._open if j.req["kind"] == "lookup"]
        for job in queued + open_jobs:
            self._finish_lookup(job, _refuse(BUSY))
        if views is not None and views is not threading.current_thread():
            views.join(JOIN_S)
            if views.is_alive():
                log.warning("the view worker is still inside a slow source; leaving it")
        if engine is not None and engine is not threading.current_thread():
            engine.join(self._shutdown_wait if engine_wait is None else engine_wait)
            if engine.is_alive():
                self._warn_in_flight()

    def _warn_in_flight(self) -> None:
        if self._warned:
            return
        self._warned = True
        cur = self._current
        log.error("an approval was still in flight at exit (%s, request %s): check the offer in the Groww app",
                  cur[0] if cur else "?", cur[1] if cur else "?")

    def _wait_for_engine(self, every_s: float) -> bool:
        """At shutdown: while an engine call is in flight, keep handling requests (so a Stop still works; everything else is
        answered busy now) until it has finished and written its result (True), or the shutdown wait has run out (False, and the
        warning is logged once)."""
        deadline = time.monotonic() + self._shutdown_wait
        while time.monotonic() < deadline:
            with self._cv:
                if not self._ebusy:
                    return True
            try:
                self.tick()
            except (*_FAILURES, KeyboardInterrupt) as e:  # noqa: BLE001 - nothing may break this wait but its end
                log.warning("bridge pass failed (%s)", type(e).__name__)
            with self._cv:
                self._cv.wait_for(lambda: not self._ebusy, min(every_s, max(0.0, deadline - time.monotonic())))
        self._warn_in_flight()
        return False

    # -- the loop --------------------------------------------------------------------------------------------------
    def stop(self) -> None:
        """Ends ``run_forever`` after the current pass (what SIGTERM does)."""
        self._stop.set()

    def _on_signal(self, signum: int, frame: Any) -> None:
        # Only a plain flag. A handler runs on the main thread between two bytecodes, possibly while that thread is inside
        # ``Event.wait`` holding the Event's own lock, which ``Event.set`` would then wait for for ever. The loop sees the flag
        # within ``POLL_S`` and sets the Event itself.
        self._signalled = True

    def _stopping(self) -> bool:
        if self._signalled:
            self._stop.set()
        return self._stop.is_set()

    def _pause(self, seconds: float) -> None:
        """Waits up to ``seconds`` for ``stop()``, in slices short enough to notice a signal promptly."""
        deadline = time.monotonic() + seconds
        while not self._stopping():
            left = deadline - time.monotonic()
            if left <= 0:
                return
            self._stop.wait(min(POLL_S, left))

    def run_forever(self, every_s: float = 1.0, views_every_s: float = 60.0) -> int:
        """Handles requests every ``every_s`` seconds, asks for every view every ``views_every_s`` seconds and sweeps old
        results hourly. Nothing a pass raises ends it. The first SIGTERM or SIGINT starts a clean shutdown (see the module
        docstring); later ones are ignored until it is over."""
        previous: dict[int, Any] = {}
        if threading.current_thread() is threading.main_thread():
            for sig in (signal.SIGTERM, signal.SIGINT):
                try:
                    previous[sig] = signal.signal(sig, self._on_signal)
                except (ValueError, OSError):
                    pass
        next_views = next_sweep = None
        try:
            while not self._stopping():
                try:
                    self.tick()
                    if self._settings_changed:
                        self._stop.set()   # a graceful shutdown follows, exactly as for SIGTERM
                        break
                    now = self.now()
                    if next_views is None or now >= next_views:
                        self.refresh_all()
                        next_views = now + timedelta(seconds=views_every_s)
                    if next_sweep is None or now >= next_sweep:
                        app_requests.sweep_results(self.state_dir, now)
                        next_sweep = now + timedelta(seconds=SWEEP_EVERY_S)
                except _FAILURES as e:  # noqa: BLE001 - the loop never dies; only the type is logged
                    log.warning("bridge pass failed (%s)", type(e).__name__)
                self._pause(every_s)
        finally:
            # our own handler stays installed through the wait and the close: a further SIGTERM or SIGINT is only noted
            try:
                for job in self._begin_closing():
                    self._finish_lookup(job, _refuse(BUSY))
                finished = self._wait_for_engine(every_s)
                self.close(engine_wait=None if finished else JOIN_S)
            finally:
                for signum, old in previous.items():
                    if old is not None:
                        signal.signal(signum, old)
        self.exit_status = EXIT_SETTINGS_CHANGED if self._settings_changed else 0
        return self.exit_status


# -- the real wiring ------------------------------------------------------------------------------------------------
# Every module a request kind or one views pass can import later is imported when the bridge is built. Without this a module
# would be met for the first time hours after the start, and if an update had replaced the code files in between (the bridge
# only restarts when the update's own step does) it would be loaded from NEW files into an OLD running process. Measured by
# running each request kind and a full views pass on a fresh interpreter (tests/test_app_bridge.py checks it stays so).
# That run has no network, so what only a successful read imports (bulletin, claude_tools, fundamentals, index_history,
# price_archive, quote) was found by reading the code.
_PRELOAD = ("report_analysis", "monthly_report", "offer_costs",
            "ask", "backtest", "bands", "bse", "bse_announcements", "bulletin", "claude_tools", "collar", "day_brake",
            "equity_history", "factor_backtest", "filing_time", "forward", "forward_schedule", "forward_telemetry", "fundamentals", "groww",
            "groww_logins", "groww_reports", "health", "history_cache", "index_history", "indian_filters", "instruments", "integration",
            "markets", "membership", "news", "nse", "outlook", "paper_gate", "portfolio_analysis", "practice_limits", "price_archive", "quote", "replay",
            "replay.clock", "replay.trial", "research_india", "research_outlook", "research_replication", "runner", "scorecard", "screen", "screener", "screener_markets", "self_update",
            "telegram_bot", "tvscreener")


def _preload() -> None:
    for name in _PRELOAD:
        importlib.import_module(f"{__package__}.{name}")


def _engage_for(settings: Any) -> Callable[..., dict[str, Any]]:
    """The dashboard's Stop, exactly: the same engine function with the same client and notifier."""
    from .runner import make_groww, make_notifier   # at build time, not when the first Stop arrives

    def engage(*, by: str, cancel_gtt: bool) -> dict[str, Any]:
        return killswitch.engage(settings, by=by, cancel_gtt=cancel_gtt,
                                 broker_fn=lambda: make_groww(settings, halt_ok=True), notifier=make_notifier(settings),
                                 defer_lookups=True)   # the answer goes out once the stop is on disk and the usual steps are done
    return engage


def build(settings: Any, *, dotenv: Path | None = None, clock: Callable[[], datetime] | None = None) -> Bridge:
    """The bridge with the engine behind it. ``dotenv`` is the ``.env`` the watch loads (read for two saved flags only).
    Approvals are built afresh for every request, as the dashboard does."""
    _preload()
    from .app_tools import Tools
    from .runner import make_notifier
    from .ui import App   # imported here: only the dashboard's read helpers are used, and no web server is started
    clock = clock or (lambda: datetime.now(timezone.utc))
    views = app_views.Views(settings, App(settings, dotenv=None), clock=clock, dotenv=dotenv)

    def notify(subject: str, body: str) -> Any:
        return make_notifier(settings).send(subject, body)
    return Bridge(settings, views, approvals_fn=lambda: live_approval.approvals_for(settings),
                  engage_fn=_engage_for(settings), clock=clock, env_path=dotenv, notify_fn=notify,
                  tools=Tools(settings, views))
