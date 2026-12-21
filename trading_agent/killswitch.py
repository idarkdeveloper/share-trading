"""Kill switch: one file, ``state/HALT``, stops every order path until ``kill-switch --release``.

``engage`` runs the spec's five steps in order and never stops half way:

1. write ``state/HALT`` (persistent; a restart keeps it),
2. stop the watch (the dashboard's own watch thread is stopped; a separate watch service sees the file at its next
   tick and idles: it stays alive, so systemd or Docker do not restart it in a loop, but runs nothing),
3. cancel every open agent order at Groww (reference TA-/VT-/SL-/AP-); GTT stop-losses are listed and, only with
   ``cancel_gtt``, cancelled too (by default they stay: they protect the holdings while everything else is stopped),
4. delete the cached Groww token (GROWW_ACCESS_TOKEN in .env cannot be deleted from here; the file blocks its use),
5. alert by Telegram and email through the existing notifier.

While the file exists: every order path refuses (live Groww orders and GTT changes, the practice account, the forward
test), the watch loop idles, no Groww token is requested and the CLI refuses with exit 1 (``kill-switch`` itself and
a few offline commands aside). Only ``kill-switch --release`` removes it. Cancelling is never refused: that is what
the switch is for.
"""

from __future__ import annotations

import json
import logging
import secrets
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from .state import atomic_write
from .timezones import IST

log = logging.getLogger(__name__)

FILE = "HALT"
LOG_FILE = "halt_log.jsonl"
AGENT_PREFIXES = ("TA-", "VT-", "SL-", "AP-")   # the agent's order references (groww_check.AGENT_REFERENCE_PREFIXES); AP- is an approved offer
ORDER_PAGES, ORDER_PAGE_SIZE = 5, 100
UNKNOWN_LOOKUP_MAX = 10          # orders of unknown outcome the switch looks up by reference (one look-up each); the rest are only listed
UNKNOWN_LOOKUP_BUDGET_S = 20.0   # and it stops starting look-ups after this long: the switch must never be slowed into failing
UNKNOWN_LOOKUP_TIMEOUT_S = 5.0   # one request of these look-ups waits this long at most (the client's own 30 s is for everything else)
# Why an order of unknown outcome is reported as not confirmed, and the words for it (S9 variants; each ends CHECK THE GROWW APP):
UNKNOWN_HOW = {
    "off": "live orders are off, so it was not looked up",
    "no_client": "no Groww client was given, so it was not looked up",
    "no_token": "Groww could not be reached, so it was not looked up",
    "limit": "over the look-up limit, so it was not looked up",
    "time": "out of time, so it was not looked up",
    "pending": "orders of unknown outcome are still being looked up; a second message follows",
    "released": "trading was released before it was looked up, so it was not looked up",
    "lookup_failed": "the look-up at Groww failed, so it is not known whether the order is open",
    "not_found_open": "looked up at Groww and not found open",
    "not_identified": "Groww returned an order that could not be identified as this offer's",
}
_monotonic = time.monotonic
RELEASE_HINT = "python -m trading_agent kill-switch --release"


class Halted(PermissionError):
    """An order path refused because ``state/HALT`` exists."""


def path(state_dir: Path) -> Path:
    return Path(state_dir) / FILE


def status(state_dir: Path | None) -> dict[str, Any] | None:
    """The HALT record ({"at", "by", "cancel_gtt"}), or None when trading is not halted. A file that cannot be read
    still halts: anything at that path counts."""
    if state_dir is None:
        return None
    p = path(state_dir)
    try:
        text = p.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None
    except (OSError, ValueError):   # unreadable, or bytes that are not UTF-8 (UnicodeDecodeError): still halted
        return {"at": None, "by": "unknown"}
    try:
        rec = json.loads(text)
    except ValueError:
        rec = None
    return rec if isinstance(rec, dict) else {"at": None, "by": "unknown"}


def reason(state_dir: Path | None, what: str = "") -> str | None:
    """The refusal text while halted, else None."""
    rec = status(state_dir)
    if rec is None:
        return None
    since = _when(rec.get("at"))
    return (f"HALT is set{f' since {since}' if since else ''} (kill switch, by {rec.get('by') or 'unknown'})"
            f"{f': refusing to {what}' if what else ''}. Release with: {RELEASE_HINT}")


def refuse(state_dir: Path | None, what: str) -> None:
    """Raise Halted while ``state/HALT`` exists."""
    text = reason(state_dir, what)
    if text:
        raise Halted(text)


def _when(at: Any) -> str:
    try:
        return datetime.fromisoformat(str(at)).astimezone(IST).strftime("%d %b %H:%M IST")
    except (TypeError, ValueError):
        return ""


def _log(state_dir: Path, rec: dict[str, Any]) -> None:
    try:
        with open(Path(state_dir) / LOG_FILE, "a", encoding="utf-8") as f:
            f.write(json.dumps(rec) + "\n")
    except OSError as e:
        log.warning("could not write the HALT log: %s", e)


# --------------------------------------------------------------------------- #
# Engage / release
# --------------------------------------------------------------------------- #
_LATE: list[threading.Thread] = []
LOOKUPS_FILE = "kill_lookups.json"
TOKEN_FILE = "HALT.token"   # beside HALT, not in it: the HALT record's shape (what the pages show) is unchanged


def stop_token(state_dir: Path | None) -> str | None:
    """The identity of the stop that is on now (a random string written when it was engaged), or None."""
    if state_dir is None:
        return None
    try:
        t = (Path(state_dir) / TOKEN_FILE).read_text(encoding="utf-8").strip()
    except OSError:
        return None
    return t or None


def _stop_token(state_dir: Path, *, new: bool) -> str:
    """A fresh token for a new stop; the existing one when engaging again while halted (kept, or created if it is missing)."""
    cur = None if new else stop_token(state_dir)
    if cur:
        return cur
    tok = secrets.token_hex(8)
    try:
        atomic_write(Path(state_dir) / TOKEN_FILE, tok)
    except OSError as e:
        log.warning("could not write the stop's identity: %s", e)
        return "at:" + str((status(state_dir) or {}).get("at"))   # the HALT record's own time, so the look-ups still run
    return tok


def lookup_result(state_dir: Path | None) -> dict[str, Any] | None:
    """What the look-ups of orders of unknown outcome found after the last stop ({"at", "summary"}), or None."""
    if state_dir is None:
        return None
    try:
        d = json.loads((Path(state_dir) / LOOKUPS_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return d if isinstance(d, dict) else None


def wait_lookups(timeout: float = 30.0) -> None:
    """Wait for the background look-ups of a deferred stop (tests, and a process that is about to exit)."""
    for t in list(_LATE):
        t.join(timeout)


def engage(settings: Any, *, by: str, cancel_gtt: bool = False, broker_fn: Callable[[], Any] | None = None,
           stop_watch: Callable[[], Any] | None = None, notifier: Any | None = None,
           now: datetime | None = None, defer_lookups: bool = False) -> dict[str, Any]:
    """Run the five steps; returns what each did. Steps 2-5 always run, whatever an earlier one hit.

    ``broker_fn()`` builds the live Groww client (it is only called with GROWW_LIVE_ORDERS on: with live orders off
    nothing at Groww can be an agent order). Engaging again while halted keeps the first time and re-runs 2-5."""
    state_dir = Path(settings.state_dir)
    at = (now or datetime.now(IST)).astimezone(IST)
    prev = status(state_dir)
    rec = {"at": (prev or {}).get("at") or at.isoformat(timespec="seconds"), "by": (prev or {}).get("by") or by,
           "cancel_gtt": bool(cancel_gtt)}
    atomic_write(path(state_dir), json.dumps(rec))                      # 1
    token = _stop_token(state_dir, new=prev is None)                    # this stop's identity (a new stop, even in the same second, has another)
    report: dict[str, Any] = {"halted_at": rec["at"], "by": rec["by"], "already": prev is not None}
    _log(state_dir, {"event": "engage", "at": at.isoformat(timespec="seconds"), "by": by, "cancel_gtt": bool(cancel_gtt)})

    report["raises_cancelled"] = False                                  # filled in after every stop step (the hook never delays a stop)
    report["watch"] = _stop_watch(stop_watch)                           # 2
    late: dict[str, Any] = {}
    report.update(_cancel_at_groww(settings, broker_fn, cancel_gtt, late))   # 3
    report["token"] = _delete_token(settings)                           # 4
    report["alerted"] = _alert(notifier, "[HALT] kill switch engaged", summary(report))   # 5
    if late.get("pending"):                                             # 6: last, so a slow Groww delays nothing above
        if defer_lookups:   # the answer goes out now (HALT is written and every step above is done); the look-ups follow
            t = threading.Thread(target=_finish_lookups, args=(state_dir, late, report, notifier, token), daemon=True,
                                 name="kill-lookups")
            _LATE.append(t)
            t.start()
        else:
            _settle_unknown(late["broker"], late["pending"], report)
            _alert(notifier, "[HALT] orders of unknown outcome looked up", summary(report))
    report["raises_cancelled"] = _cancel_waiting_raises(state_dir, at)  # LAST, after every stop step: best effort; the read of the budget cancels them too
    return report


def _finish_lookups(state_dir: Path, late: dict[str, Any], report: dict[str, Any], notifier: Any | None, stop: str | None = None) -> None:
    """Step 6 after the answer: the look-ups, on a copy of the report; the result goes out in the second alert and is kept for the
    next state read (``lookup_result``). It acts only while the SAME stop is still on: after a release it cancels nothing and
    writes no result. If the look-ups themselves fail, the owner is told so. Never raises."""
    def alive() -> bool:   # the SAME stop, by the token fixed when it was engaged (not when this thread started)
        rec = status(state_dir)
        if rec is None or stop is None:
            return False
        if stop.startswith("at:"):
            return rec.get("at") == stop[3:] and stop_token(state_dir) is None
        return stop_token(state_dir) == stop

    try:
        snap = {k: (list(v) if isinstance(v, list) else v) for k, v in report.items()}
        try:
            _settle_unknown(late["broker"], late["pending"], snap, alive)
            text = summary(snap)
        except Exception as e:  # noqa: BLE001
            log.warning("kill switch: the look-ups of unknown orders failed (%s)", type(e).__name__)
            text = ("The look-ups failed, so orders of unknown outcome were not confirmed. Check the Groww app for those orders: "
                    + "; ".join(report.get("orders_unknown") or []) + ".")
        if alive():
            try:
                atomic_write(Path(state_dir) / LOOKUPS_FILE, json.dumps({"at": datetime.now(IST).isoformat(timespec="seconds"), "summary": text}))
            except OSError as e:
                log.warning("could not write the look-up result: %s", e)
            _alert(notifier, "[HALT] orders of unknown outcome looked up", text)
        else:
            done = snap.get("orders_cancelled") or []
            cancelled = f"Cancelled before this stopped: {'; '.join(done) if done else 'none'}. "
            if status(state_dir) is None:   # only a real release says so
                _alert(notifier, "[HALT] orders of unknown outcome were not looked up",
                       "Trading was released before the look-ups finished, so nothing more was asked of Groww after that and nothing more was "
                       f"cancelled. Cancelled before the release: {'; '.join(done) if done else 'none'}. "
                       "Check the Groww app for orders of unknown outcome (python -m trading_agent offer-outcome --list).")
            else:   # HALT is still on: another stop replaced this one, or this stop's identity could not be read
                _alert(notifier, "[HALT] orders of unknown outcome were not looked up by this run",
                       "Trading is still stopped, but the look-ups of orders of uncertain outcome were not done by this run (they may be done by "
                       f"the other stop). {cancelled}Check the Groww app for those orders (python -m trading_agent offer-outcome --list).")
    except Exception as e:  # noqa: BLE001 - never raises
        log.warning("kill switch: the look-up thread failed (%s)", type(e).__name__)


def release(settings: Any, *, by: str, notifier: Any | None = None, now: datetime | None = None) -> bool:
    """Remove ``state/HALT``. True if it was there. Alerts like engaging does."""
    state_dir = Path(settings.state_dir)
    prev = status(state_dir)
    if prev is None:
        return False
    _cancel_waiting_raises(state_dir, (now or datetime.now(IST)).astimezone(IST))   # release is not a stop: it needs HALT still on, so it runs first
    try:
        path(state_dir).unlink()
    except FileNotFoundError:
        return False
    (state_dir / LOOKUPS_FILE).unlink(missing_ok=True)
    (state_dir / TOKEN_FILE).unlink(missing_ok=True)
    at = (now or datetime.now(IST)).astimezone(IST)
    _log(state_dir, {"event": "release", "at": at.isoformat(timespec="seconds"), "by": by})
    _alert(notifier, "[HALT released] trading may resume",
           f"The kill switch was released by {by} at {at:%d %b %H:%M IST} (it was set {_when(prev.get('at')) or 'earlier'}).\n"
           "Order paths, the watch and the CLI work again. GTT stop-losses cancelled by the switch are re-created "
           "by the next GTT sync; a new Groww token is requested when one is next needed.")
    return True


def _cancel_waiting_raises(state_dir: Path, at: datetime) -> bool:
    """Cancel a waiting budget or per-order raise now (S63). Best effort, and engage calls it after every stop step: a damaged, locked or
    missing budget file, or any error, leaves the stop exactly as it was. The read of the budget during the stop is the guarantee."""
    try:
        from .live_offers import cancel_waiting_raises
        return bool(cancel_waiting_raises(state_dir, at))
    except Exception as e:  # noqa: BLE001 - the switch must never fail to stop because of the budget file
        log.warning("kill switch: waiting raises were not cancelled here (%s)", type(e).__name__)
        return False


def _stop_watch(stop_watch: Callable[[], Any] | None) -> str:
    note = "a separate watch service idles from its next tick (it stays running and does nothing until released)"
    if stop_watch is None:
        return note
    try:
        stop_watch()
        return "stopped in this process; " + note
    except Exception as e:  # noqa: BLE001 - the remaining steps must still run
        return f"could not stop this process's watch ({type(e).__name__}: {e}); " + note


def _unknown_offers(settings: Any) -> list[dict[str, Any]]:
    """Live approved orders whose outcome is not known, from the offers file (a file read: no broker is built):
    ``{"offer", "reference", "line"}`` each. An unreadable file gives [] and a log line; it never raises."""
    try:
        from .live_offers import OfferBook
        offers = OfferBook(Path(settings.state_dir)).load()["offers"].values()
        out = []
        for o in offers:
            if o.get("mode") == "live" and o.get("status") == "unknown":
                ref = str(o.get("reference") or "AP-" + str(o["id"]).upper())
                out.append({"offer": o, "reference": ref, "line": f"{str(o['side']).upper()} {o['qty']} {o['symbol']} (ref {ref})"})
        return out
    except Exception as e:  # noqa: BLE001 - the switch never stops for the approvals file
        log.warning("kill switch: the approvals file could not be read (%s)", type(e).__name__)
        return [{"unreadable": True}]


def _cancel_at_groww(settings: Any, broker_fn: Callable[[], Any] | None, cancel_gtt: bool,
                     late: dict[str, Any] | None = None) -> dict[str, Any]:
    out: dict[str, Any] = {"orders_cancelled": [], "orders_failed": [], "orders_other": [], "gtts": [],
                           "gtts_cancelled": [], "gtts_failed": [], "gtts_other": [], "orders_unknown": [], "orders_unknown_how": []}
    unknown = _unknown_offers(settings)
    if any(u.get("unreadable") for u in unknown):
        out["unknown_error"] = "the approvals file could not be read: orders of unknown outcome cannot be listed: CHECK THE GROWW APP"
        unknown = [u for u in unknown if not u.get("unreadable")]
    if not (getattr(settings, "use_groww", False) and getattr(settings, "groww_live_orders", False)):
        out["groww"] = "live orders are off: no agent order can be open at Groww, nothing to cancel"
        _report_unknown(out, unknown, "off")
        return out
    if broker_fn is None:
        out["groww"] = "no Groww client given: check the Groww app for open orders"
        _report_unknown(out, unknown, "no_client")
        return out
    try:
        broker = broker_fn()
    except Exception as e:  # noqa: BLE001 - no token, cool-down, network: say so and carry on
        out["groww"] = f"could not reach Groww ({type(e).__name__}: {e}): CHECK THE GROWW APP FOR OPEN ORDERS"
        _report_unknown(out, unknown, "no_token")
        return out
    rows: list[dict[str, Any]] = []
    try:
        for page in range(ORDER_PAGES):
            got = broker.order_list(page, ORDER_PAGE_SIZE)
            rows += got
            if len(got) < ORDER_PAGE_SIZE:
                break
    except Exception as e:  # noqa: BLE001
        out["groww"] = f"could not list today's orders ({type(e).__name__}: {e}): CHECK THE GROWW APP"
    from .groww import classify_status
    for r in rows:
        ref = str(r.get("order_reference_id") or "")
        oid = r.get("groww_order_id")
        if classify_status(r.get("order_status")) != "open":
            continue
        line = f"{r.get('transaction_type')} {r.get('quantity')} {r.get('trading_symbol')} (id {oid}, ref {ref or 'none'})"
        if not oid or not (ref.startswith(AGENT_PREFIXES) or _approved_bare_id(settings, ref)):   # placed in the app, or no reference: never cancelled here
            out["orders_other"].append(line)
            continue
        try:
            broker.cancel_order(oid)
            out["orders_cancelled"].append(line)
        except Exception as e:  # noqa: BLE001 - one failure never stops the others
            out["orders_failed"].append(f"{line}: {type(e).__name__}: {e}")
    listed = {str(r.get("order_reference_id") or "") for r in rows}
    pending = [u for u in unknown if u["reference"] not in listed]   # today's list already showed (and handled) the others
    if pending and late is not None:
        _report_unknown(out, pending, "pending")     # looked up after the GTT step, the token and the alert (step 6 of engage)
        late["broker"], late["pending"] = broker, pending
    try:
        gtts = [g for g in broker.gtt_list() if str(g.get("status") or "ACTIVE").upper() == "ACTIVE"]
    except Exception as e:  # noqa: BLE001
        gtts = []
        out["gtts_error"] = f"could not list GTTs ({type(e).__name__}: {e})"
    gone: set[str] = set()
    for g in gtts:
        gid = g.get("smart_order_id")
        ref = str(g.get("reference_id") or "")
        line = f"{g.get('trading_symbol')} qty {g.get('quantity')} trigger {g.get('trigger_price')} (id {gid})"
        out["gtts"].append(line)
        if not gid or not ref.startswith(AGENT_PREFIXES):
            out["gtts_other"].append(line)
            continue
        if not cancel_gtt:
            continue
        try:
            broker.cancel_gtt(gid)
            out["gtts_cancelled"].append(line)
            gone.add(str(gid))
        except Exception as e:  # noqa: BLE001
            out["gtts_failed"].append(f"{line}: {type(e).__name__}: {e}")
    if gone:
        try:
            _forget_gtts(settings, gone)
        except Exception as e:  # noqa: BLE001 - a busy GTT lock never stops the switch before steps 4 and 5
            out["gtts_state_error"] = (f"GTT records not updated ({type(e).__name__}: {e}); the next GTT sync after "
                                       "the release finds these GTTs cancelled at Groww")
    return out


def _is_404(e: BaseException) -> bool:
    code = getattr(e, "http_status", None)
    if code is None:
        code = getattr(getattr(e, "response", None), "status_code", None)
    return code == 404


def _report_unknown(out: dict[str, Any], items: list[dict[str, Any]], how: str) -> None:
    for u in items:
        out["orders_unknown"].append(u["line"])
        out["orders_unknown_how"].append(how)


def _settle_unknown(broker: Any, pending: list[dict[str, Any]], out: dict[str, Any],
                    alive: Callable[[], bool] | None = None) -> None:
    """Orders of unknown outcome that today's list did not show: one look-up by reference each (read-only), bounded in count,
    in total time and per request. It cancels ONLY an order the answer positively identifies as that offer's own and open:
    this order id, the exact reference, the same symbol and side, a real status that reads open. Everything else is
    reported as NOT CONFIRMED, with what was and was not done. Never raises; never places anything. Updates ``out``."""
    from .groww import classify_status
    from .live_offers import check_found
    mine = {u["line"] for u in pending}
    keep = [(line, how) for line, how in zip(out["orders_unknown"], out["orders_unknown_how"]) if line not in mine]
    out["orders_unknown"], out["orders_unknown_how"] = [k[0] for k in keep], [k[1] for k in keep]
    started = _monotonic()
    looked = 0
    for u in pending:
        if alive is not None and not alive():   # trading was released while these waited: nothing more is asked or cancelled
            _report_unknown(out, [u], "released")
            continue
        if looked >= UNKNOWN_LOOKUP_MAX:
            _report_unknown(out, [u], "limit")
            continue
        if _monotonic() - started > UNKNOWN_LOOKUP_BUDGET_S:
            _report_unknown(out, [u], "time")
            continue
        looked += 1
        how = "not_found_open"
        try:
            found = broker.order_status_by_reference(u["reference"], timeout=UNKNOWN_LOOKUP_TIMEOUT_S)
            if isinstance(found, dict) and found.get("groww_order_id"):
                offer = {**u["offer"], "reference": u["reference"]}
                if check_found(offer, found, strict=True, need_price=False) is not None:
                    how = "not_identified"
                elif classify_status(found.get("order_status")) == "open" and (alive is None or alive()):
                    line = f"{u['line'].rsplit(' (ref', 1)[0]} (id {found['groww_order_id']}, ref {u['reference']})"
                    try:
                        broker.cancel_order(found["groww_order_id"])
                        out["orders_cancelled"].append(line)
                    except Exception as e:  # noqa: BLE001 - one failure never stops the others
                        out["orders_failed"].append(f"{line}: {type(e).__name__}: {e}")
                    continue
            elif isinstance(found, (dict, list)) and found:
                how = "not_identified"                 # an answer, but nothing that says which order it is
        except Exception as e:  # noqa: BLE001 - an answer that did not come is never "not open"
            log.warning("kill switch: look-up of an order of unknown outcome failed (%s)", type(e).__name__)
            if not _is_404(e):   # Groww saying 404 is "no such order"; a timeout, a 5xx or any other error is a failed look-up
                how = "lookup_failed"
        _report_unknown(out, [u], how)


def _approved_bare_id(settings: Any, ref: str) -> bool:
    """Orders approved before references carried the AP- prefix were sent with the bare offer id (12 lower-case hex). Such an
    order is the agent's only if that id is an offer in the approvals book (a file read: no broker is built)."""
    import re
    if not re.fullmatch(r"[0-9a-f]{12}", ref):
        return False
    try:
        from .live_offers import OfferBook
        return OfferBook(Path(settings.state_dir)).get(ref) is not None
    except Exception:  # noqa: BLE001 - an unreadable book means "not provably ours": the order is reported, not cancelled
        return False


def _forget_gtts(settings: Any, ids: set[str]) -> None:
    """GTTs the switch cancelled leave ``gtt_stops`` (moved to ``gtt_history``), so the sync after a release
    creates fresh ones instead of modifying cancelled ids."""
    from .live import GTT_KEYS, gtt_lock
    from .state import State
    with gtt_lock(settings.state_dir, wait=15.0):   # the switch never waits long: steps 4 and 5 must follow
        st = State(Path(settings.state_dir) / "state.json")
        stops = st.data.get("gtt_stops") or {}
        hist = st.data.setdefault("gtt_history", [])
        for sym in list(stops):
            if str(stops[sym].get("smart_order_id")) in ids:
                hist.append({**stops.pop(sym), "symbol": sym, "status": "CANCELLED",
                             "closed_at": datetime.now(IST).isoformat(timespec="seconds"), "reason": "kill switch"})
        st.data["gtt_history"] = hist[-200:]
        st.save_only(GTT_KEYS)


def _delete_token(settings: Any) -> str:
    from .runner import token_cache
    cache = token_cache(settings)
    existed = Path(cache.path).exists()
    try:
        cache.clear()
    except OSError as e:
        return f"could not delete the cached token ({e})"
    text = "cached Groww token deleted" if existed else "no cached Groww token"
    if getattr(settings, "groww_access_token", None):
        text += "; GROWW_ACCESS_TOKEN in .env is still set (remove it by hand) but is not used while halted"
    return text


def _alert(notifier: Any | None, subject: str, body: str) -> list[str]:
    if notifier is None:
        return []
    try:
        return list(notifier.send(subject, body) or [])
    except Exception as e:  # noqa: BLE001 - the switch must work with the alerts down
        log.warning("kill switch alert not delivered: %s", e)
        return []


def summary(report: dict[str, Any]) -> str:
    """Plain text for the alert and the CLI."""
    lines = [f"Trading HALTED (since {_when(report.get('halted_at')) or 'now'}, by {report.get('by')}).",
             f"Watch: {report.get('watch')}."]
    if report.get("groww"):
        lines.append(f"Groww: {report['groww']}.")
    for key, label in (("orders_cancelled", "Cancelled order"), ("orders_failed", "NOT cancelled"),
                       ("gtts_cancelled", "Cancelled GTT"), ("gtts_failed", "GTT NOT cancelled")):
        lines += [f"{label}: {x}" for x in report.get(key) or []]
    hows = report.get("orders_unknown_how") or []
    for n, x in enumerate(report.get("orders_unknown") or []):
        why = UNKNOWN_HOW.get(hows[n] if n < len(hows) else "", UNKNOWN_HOW["not_found_open"])
        lines.append(f"NOT CONFIRMED: {x}: outcome not known; {why}: CHECK THE GROWW APP")
    if report.get("unknown_error"):
        lines.append(f"NOT CONFIRMED: {report['unknown_error']}")
    if report.get("orders_other"):
        lines.append(f"{len(report['orders_other'])} open order(s) not placed by the agent or without a reference were "
                     "left: check the Groww app: " + "; ".join(report["orders_other"]))
    if report.get("gtts_other"):
        lines.append(f"{len(report['gtts_other'])} GTT(s) not placed by the agent or without a reference were left: "
                     "check the Groww app: " + "; ".join(report["gtts_other"]))
    if not report.get("groww"):
        if (not report.get("orders_cancelled") and not report.get("orders_failed") and not report.get("orders_other")
                and not report.get("orders_unknown")):
            lines.append("No open orders at Groww.")
        kept = [g for g in report.get("gtts") or []
                if g not in (report.get("gtts_cancelled") or []) and g not in (report.get("gtts_other") or [])]
        if kept:
            lines.append(f"GTT stop-losses left active ({len(kept)}): " + "; ".join(kept))
    if report.get("gtts_error"):
        lines.append(report["gtts_error"] + ".")
    if report.get("gtts_state_error"):
        lines.append(report["gtts_state_error"] + ".")
    lines.append(f"Token: {report.get('token')}.")
    lines.append(f"Release with: {RELEASE_HINT}")
    return "\n".join(lines)
