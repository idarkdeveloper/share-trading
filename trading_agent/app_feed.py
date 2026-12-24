"""The feed the phone app reads: the portfolio as one small JSON file, rebuilt while the market is live.

Read-only. ``AppFeed.tick`` is called by the watch service; it reads Groww only inside the Groww window (through the
injected ``read_fn``), writes ``state/app/app_feed.json`` at most once per ``settings.app_feed_every_s``, and never raises.
When the read fails or the account is not linked, the last good feed stays and only ``error`` is set."""

from __future__ import annotations

import json
import logging
import math
import os
import re
import secrets
import time as time_mod
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any, Callable

from . import groww_hours
from .timezones import IST

log = logging.getLogger(__name__)

FEED_FILE = "app_feed.json"
HISTORY_FILE = "app_value_history.json"
BRIEF_FILE = "digest_brief.json"   # the written summary of the last daily email, kept by the digest scheduler for the phone
APP_DIR = "app"   # the web server's own folder: it is the only part of state/ that service can see
# the view files the bridge writes into it and the read process serves (stage 2); names only, so the read process needs no engine code
MODE_FILE = "mode.json"
OFFERS_FILE = "offers.json"
IDEAS_FILE = "ideas.json"
PRACTICE_FILE = "practice.json"
SYSTEM_FILE = "system.json"
COMPANIES_FILE = "companies.json"
DAYS_FILE = "days.json"
OUTLOOK_FILE = "outlook.json"
STOCKS_DIR = "stocks"   # stocks/<SYMBOL>.json
SCREENS_DIR = "screens"   # screens/<UNIVERSE>.json, written only when the phone asks for one
REPLAYS_FILE = "replays.json"
SCREEN_UNIVERSES = ("NIFTY50", "NIFTY100", "NIFTY200", "NIFTY500", "NIFTYMIDCAP150", "NIFTYSMALLCAP250", "HOLDINGS", "DEALS",
                    "SP500_US", "FTSE100_UK", "TOPIX100_JP",   # these three are view only (screener_markets.UNIVERSES)
                    "ALL")   # every share in NSE's daily file: yesterday's close, few columns (app_views._all_shares)
SYMBOL_PATTERN = r"[A-Z0-9][A-Z0-9&._-]{0,19}"   # the only share codes that become file names (fullmatch, upper-case ASCII)


def app_dir(state_dir: Path) -> Path:
    return Path(state_dir) / APP_DIR


def load_feed(state_dir: Path) -> dict[str, Any] | None:
    try:
        data = json.loads((app_dir(state_dir) / FEED_FILE).read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


MAX_TEXT = 200
_URL = re.compile(r"[A-Za-z][A-Za-z0-9+.-]*://\S+")
_PATH = re.compile(r"(?<![\w/.:-])/[\w.~@+-]+(?:/[\w.~@+-]*)*|[A-Za-z]:\\\S*")
_HOST = re.compile(r"\b(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}\b")
_EXCHANGE_SYMBOL = re.compile(r"[A-Z0-9_-]+\.(?:NS|BO)")   # a share code such as SAMPLEA.BO is not a host name
_BEARER = re.compile(r"(?i)\bbearer\s+\S+")
_AUTH_BASIC = re.compile(r"(?i)\bauthorization\s*[:=]\s*basic\s+\S+")   # the header itself: whatever follows "Basic" is the credential
_BASIC = re.compile(r"(?i)\bbasic\s+([A-Za-z0-9+/=]{16,})(?![A-Za-z0-9+/=])")   # "Basic " and a base64-looking string
_EMAIL = re.compile(r"\S*@\S+")
_IPV4 = re.compile(r"(?<![\w.])\d{1,3}(?:\.\d{1,3}){3}(?![\w.])")
_IPV6 = re.compile(r"(?<![\w:])(?:[0-9A-Fa-f:]*::[0-9A-Fa-f:]*|(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4})(?![\w:])")
_NAMED = re.compile(r"(?i)\b([\w-]*(?:key|token|secret|password|authorization)[\w-]*)\s*([:=])\s*(\S+)")   # name, separator, value
_NAME_SPACE = re.compile(r"(?i)\b(?:[\w-]*(?:key|secret|password)|token)\s+(\S+)")                      # name, space, value
_UPPER_NAME = re.compile(r"\b[A-Z][A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD)[A-Z0-9_]*\S*(?: \S+)?")   # GROWW_API_KEY zzz, FAKEKEY-abc
_OPAQUE = re.compile(r"[A-Za-z0-9_+/=.-]{24,}")
# "Type: message" of an unexpected exception: the prefix must look like an exception class (ends in Error, Exception, Warning,
# Interrupt or Exit), is a CapWords name with a lower-case letter in it (ReadTimeout) or is a dotted class path (module.path.ClassName). An ordinary "SAMPLEA: upper circuit band hit" is NOT one.
_TYPED = re.compile(r"((?:[A-Za-z_]\w*\.)*(?:[A-Za-z_]\w*(?:Error|Exception|Warning|Interrupt|Exit)|(?=\w*[a-z])[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+)"
                    r"|(?:[A-Za-z_]\w*\.)+[A-Z][a-z]\w*): ")


def _opaque(word: str) -> bool:
    return any(c.isdigit() for c in word) or (word != word.lower() and word != word.upper() and "-" not in word)


def _credential_like(value: str) -> bool:
    """A value that looks like a secret: 12 or more characters with a digit or both letter cases (it has no spaces), or
    a shorter one that has a digit and is six or more characters (``hunter2``). A word such as ``valid`` is not one."""
    mixed = any(c.islower() for c in value) and any(c.isupper() for c in value)
    digit = any(c.isdigit() for c in value)
    return (len(value) >= 12 and (digit or mixed)) or (len(value) >= 6 and digit) or len(value) >= 20


_ALWAYS_HIDDEN_NAMES = ("secret", "password", "passwd", "authorization")   # whatever follows them is never ordinary words


def _named_value(m: "re.Match[str]") -> str:
    """``name=value`` is always an assignment, so it is hidden, and so is anything after a ``secret``, ``password`` or
    ``authorization`` name. After a ``token`` or ``key`` name with a colon the value is hidden only when it looks like a
    secret (``Groww token: valid until 15:30`` is a sentence)."""
    name, sep, value = m.group(1).lower(), m.group(2), m.group(3)
    return "[hidden]" if sep == "=" or any(w in name for w in _ALWAYS_HIDDEN_NAMES) or _credential_like(value) else m.group(0)


def _basic_credentials(m: "re.Match[str]") -> str:
    """``Basic <base64>`` is hidden when the string has a digit, a ``+ / =``, or two capitals among lower-case letters (an
    ordinary long word such as ``Internationalization`` is not hidden)."""
    value = m.group(1)
    looks = (any(c.isdigit() for c in value) or any(c in "+/=" for c in value)
             or (sum(c.isupper() for c in value) >= 2 and any(c.islower() for c in value)))
    return "[hidden]" if looks else m.group(0)


def _value_follows(m: "re.Match[str]") -> str:
    """After a bare ``token`` or ``... key`` word a value is hidden only when it looks like one (a digit in it, or long)."""
    value = m.group(1)
    return "[hidden]" if (len(value) >= 20 or (len(value) >= 6 and any(c.isdigit() for c in value))) else m.group(0)


def _type_or_text(text: str, limit: int) -> str:
    m = _TYPED.match(text)
    return m.group(1) if m else text[:limit]


def clean_text(text: str, limit: int = MAX_TEXT) -> str:
    """Free text made safe for the phone: only the type of an unexpected error (``ValueError: message``; an ordinary
    ``SAMPLEA: sentence`` keeps its sentence), nothing that looks like
    an address, e-mail, path, host name, bearer token, key, secret or long opaque string, at most ``limit`` characters.
    Plain sentences survive unchanged. (The dashboard's redaction list is imported when this runs: only the processes that
    write these files ever call it, never the read-only API.)"""
    from .health import _REDACTIONS
    t = re.sub(r"\s+", " ", _type_or_text(str(text), max(limit, 200))).strip()
    for pattern, replacement in _REDACTIONS:   # the dashboard's own redactions, except its "key or token followed by anything" rule
        if "authorization" not in pattern.pattern:   # (it blanks "token cool-down"; _NAMED and _NAME_SPACE below are narrower)
            t = pattern.sub(replacement, t)
    t = _URL.sub("[url]", t)
    t = _BEARER.sub("[hidden]", t)
    t = _AUTH_BASIC.sub("[hidden]", t)
    t = _BASIC.sub(_basic_credentials, t)
    t = _NAMED.sub(_named_value, t)
    t = _UPPER_NAME.sub("[hidden]", t)
    t = _NAME_SPACE.sub(_value_follows, t)
    t = _EMAIL.sub("[hidden]", t)
    t = _IPV4.sub("[host]", _IPV6.sub("[host]", t))
    t = _PATH.sub("[path]", t)
    t = _HOST.sub(lambda m: m.group(0) if _EXCHANGE_SYMBOL.fullmatch(m.group(0)) else "[host]", t)
    t = _OPAQUE.sub(lambda m: "[hidden]" if _opaque(m.group(0)) else m.group(0), t)
    return t[:limit]


def scrub_error(text: str) -> str:
    """The runner's text for an unexpected exception is ``Type: message`` and the message can carry a URL or key, so only
    the type is kept. Any other text is cleaned the same way as every free text the phone sees (``clean_text``): a plain
    sentence (the deliberate refusals: cool-down, not linked) stays exactly as it is; one in which something had to be
    removed is shown with a fixed ``Error: `` label in front of what is left."""
    text = str(text)
    m = _TYPED.match(text)
    if m:
        return m.group(1)
    one_line = re.sub(r"\s+", " ", text).strip()[:400]
    cleaned = clean_text(text, limit=400)
    return cleaned if cleaned == one_line else f"Error: {cleaned}"


def _finite(v: Any) -> Any:
    """NaN and infinity become None everywhere, so the file is always standard JSON for the phone."""
    if isinstance(v, float) and not math.isfinite(v):
        return None
    if isinstance(v, dict):
        return {k: _finite(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_finite(x) for x in v]
    return v


def _tmp_path(path: Path) -> Path:
    """A temporary name beside ``path`` that nobody can predict (so it cannot be planted in advance)."""
    return path.with_name(f"{path.name}.{secrets.token_hex(8)}.tmp")


def _fsync_folder(folder: Path) -> None:
    """Best effort: makes the rename itself durable. Not possible on every platform, and the file is already in place."""
    if os.name == "nt":
        return
    try:
        fd = os.open(folder, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass
    finally:
        os.close(fd)


def _write_private(path: Path, body: Any, *, indent: int | None = 2) -> None:
    """Owner-only from the moment the file exists, then swapped in (as runner.save_groww_snapshot does). The temporary
    file is created new (never through a link), flushed to disk, renamed over ``path``, and the folder is flushed too."""
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    tmp = _tmp_path(path)
    made = False
    try:
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)
        made = True
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(json.dumps(body, indent=indent))
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
        made = False
    finally:
        if made:
            tmp.unlink(missing_ok=True)
    _fsync_folder(path.parent)


RECORD_AFTER = time(15, 35)
_RANGE_DAYS = {"1m": 31, "3m": 92, "1y": 366}


def _rows(state_dir: Path) -> list[dict[str, Any]]:
    try:
        data = json.loads((app_dir(state_dir) / HISTORY_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [r for r in data if isinstance(r, dict) and _good_date(r.get("date")) and _is_number(r.get("value"))]         if isinstance(data, list) else []


def _saved_days(state_dir: Path) -> list[dict[str, Any]]:
    """The dashboard's own daily figures, as the bridge copied them (this process may not read the original)."""
    try:
        days = json.loads((app_dir(state_dir) / DAYS_FILE).read_text(encoding="utf-8")).get("days") or []
    except (OSError, ValueError, AttributeError):
        return []
    return [d for d in days if isinstance(d, dict) and _good_date(d.get("day")) and _is_number(d.get("value"))]         if isinstance(days, list) else []


def _is_number(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _good_date(v: Any) -> bool:
    try:
        date.fromisoformat(v)
        return True
    except (TypeError, ValueError):
        return False


def record_daily_value(state_dir: Path, feed: dict[str, Any], session: date) -> bool:
    """One row per session date; a second call for the same date replaces it."""
    if not _is_number(feed.get("value")):
        return False   # a live read with no value must not erase the day's good row
    try:
        key = session.isoformat()
        rows = [r for r in _rows(state_dir) if r["date"] != key]
        rows.append({"date": key, "value": feed.get("value"), "cash": feed.get("cash")})
        _write_private(app_dir(state_dir) / HISTORY_FILE, sorted(rows, key=lambda r: r["date"]))
        return True
    except Exception as e:  # noqa: BLE001
        log.warning("could not record the daily value (%s)", type(e).__name__)
        return False


def load_history(state_dir: Path, range_: str) -> list[dict[str, Any]]:
    """Oldest first; ``range_`` is 1m|3m|1y|all, counted back from the newest row. A day the dashboard also saved carries
    the money ``invested`` that day; a day only the dashboard saved is added."""
    by_day = {r["date"]: r for r in _rows(state_dir)}
    for s in _saved_days(state_dir):
        row = by_day.setdefault(s["day"], {"date": s["day"], "value": s["value"], "cash": None})
        if _is_number(s.get("invested")):
            row["invested"] = s["invested"]
    rows = sorted(by_day.values(), key=lambda r: r["date"])
    days = _RANGE_DAYS.get(range_)
    if days and rows:
        cut = (date.fromisoformat(rows[-1]["date"]) - timedelta(days=days)).isoformat()
        rows = [r for r in rows if r["date"] > cut]
    return rows


class AppFeed:
    def __init__(self, settings: Any, read_fn: Callable[[], dict[str, Any]], cash_fn: Callable[[], float | None],
                 prev_close_fn: Callable[[str], float | None], trend_fn: Callable[[str], list[float]],
                 holidays: Any | None = None):
        self.settings = settings
        self.read_fn = read_fn
        self.cash_fn = cash_fn
        self.prev_close_fn = prev_close_fn
        self.trend_fn = trend_fn
        self.holidays = holidays
        self._last: datetime | None = None
        self._miss: dict[str, float] = {}   # symbol -> when Yahoo last said it has no data (not asked again for a day)

    def _path(self) -> Path:
        return app_dir(self.settings.state_dir) / FEED_FILE

    def _yahoo_skip(self, h: dict[str, Any]) -> bool:
        """Holdings Yahoo cannot serve under NSE codes: bonds and funds, BSE-listed names, and any symbol that answered
        "no data" within the last day (retried once a day). Skipped quietly; the feed fields stay empty as before."""
        sym = str(h["symbol"])
        if (h.get("kind") or "equity") != "equity" or str(h.get("exchange") or "").upper() == "BSE" or "." in sym:
            return True
        t = self._miss.get(sym)
        return t is not None and time_mod.monotonic() - t < 86400

    def _holding(self, h: dict[str, Any]) -> dict[str, Any]:
        sym, qty, price = h["symbol"], h["qty"], h.get("price")
        day = day_pct = None
        trend: list[float] = []
        if self._yahoo_skip(h):
            log.debug("no Yahoo trend or previous close for %s (not an NSE equity, or known to have no data)", sym)
            return {"symbol": sym, "name": h.get("name"), "qty": qty, "avg_price": h.get("avg_price"), "price": price,
                    "value": h.get("value"), "pl": h.get("pl"), "pl_pct": h.get("pl_pct"),
                    "day_change": None, "day_change_pct": None, "trend": []}
        try:
            prev = self.prev_close_fn(sym)
            if prev and price is not None:
                day, day_pct = round((price - prev) * qty, 2), price / prev - 1
        except Exception as e:  # noqa: BLE001 - one bad quote must not hide the rest
            self._remember_miss(sym, e)
            log.warning("no previous close for %s (%s)", sym, type(e).__name__)
        try:
            trend = list(self.trend_fn(sym))[-30:]   # the contract: at most 30 closes, oldest first
        except Exception as e:  # noqa: BLE001
            self._remember_miss(sym, e)
            log.warning("no trend for %s (%s)", sym, type(e).__name__)
            trend = []
        return {"symbol": sym, "name": h.get("name"), "qty": qty, "avg_price": h.get("avg_price"), "price": price,
                "value": h.get("value"), "pl": h.get("pl"), "pl_pct": h.get("pl_pct"),
                "day_change": day, "day_change_pct": day_pct, "trend": trend}

    def _remember_miss(self, sym: str, e: BaseException) -> None:
        if "404" in str(e) or "has no data" in str(e):
            self._miss[sym] = time_mod.monotonic()

    def _cash(self) -> float | None:
        try:
            return self.cash_fn()
        except Exception as e:  # noqa: BLE001
            log.warning("could not read the cash balance (%s)", type(e).__name__)
            return None

    def _timing(self, now: datetime) -> dict[str, Any]:
        """What the API needs to tell "closed" from "stale": the end of today's Groww window and the feed interval."""
        end = datetime.combine(now.date(), groww_hours.window_bounds(self.settings)[1], tzinfo=IST)
        return {"window_end": end.isoformat(timespec="seconds"),
                "every_s": int(getattr(self.settings, "app_feed_every_s", 300))}

    def _build(self, out: dict[str, Any], now: datetime) -> dict[str, Any]:
        rows = [self._holding(h) for h in out.get("holdings") or []]
        with_day = [r for r in rows if r["day_change"] is not None]
        day = round(sum(r["day_change"] for r in with_day), 2) if with_day else None
        base = sum(r["price"] * r["qty"] - r["day_change"] for r in with_day)   # yesterday's value, no division
        as_of, error = now, None
        if out.get("source") == "saved":   # the live read failed: the runner's reason, and the snapshot's real age
            error = scrub_error(str(out.get("reason") or "Groww could not be read"))
            try:
                saved = datetime.fromisoformat(str(out.get("saved_at")))
                as_of = saved if saved.tzinfo else saved.replace(tzinfo=IST)
            except ValueError:
                pass
        return {"as_of": as_of.isoformat(timespec="seconds"), "age_s": 0, "stale": False, **self._timing(now),
                "market_closed": bool(out.get("market_closed")), "source": out.get("source") or "groww",
                "cash": self._cash() if (out.get("source") or "groww") == "groww" else None,  # no second Groww call in an outage
                "value": out.get("value"), "invested": out.get("invested"),
                "pl": out.get("pl"), "pl_pct": out.get("pl_pct"),
                "day_change": day, "day_change_pct": day / base if day is not None and base else None,
                "holdings": rows, "unpriced": list(out.get("unpriced") or []), "error": error}

    def _failed(self, text: str, now: datetime) -> dict[str, Any]:
        """The last good feed with only ``error`` changed (an empty feed when there is none yet)."""
        feed = load_feed(self.settings.state_dir) or {
            "as_of": now.isoformat(timespec="seconds"), "age_s": 0, "stale": True, "market_closed": False,
            "source": "none", "cash": None, "value": None, "invested": None, "pl": None, "pl_pct": None,
            "day_change": None, "day_change_pct": None, "holdings": [], "unpriced": [], "error": None}
        feed.update(self._timing(now), error=scrub_error(text))
        return feed

    def tick(self, now: datetime | None = None) -> dict[str, Any] | None:
        try:
            now = (now or groww_hours.now_ist()).astimezone(IST)
            cal = self.holidays if self.holidays is not None else groww_hours.default_calendar(self.settings)
            if not groww_hours.window_open(self.settings, now, cal):
                return None
            every = float(getattr(self.settings, "app_feed_every_s", 60))
            if self._last is not None and (now - self._last).total_seconds() < every:
                return None
            self._last = now
            try:
                out = self.read_fn()
                err = None if out.get("linked") and not out.get("error") else (
                    str(out.get("error") or "Groww is not linked"))
            except Exception as e:  # noqa: BLE001 - the text may carry secrets, so only the type is kept
                log.warning("app feed read failed (%s)", type(e).__name__)
                out, err = {}, f"read failed ({type(e).__name__})"
            feed = self._failed(err, now) if err else self._build(out, now)
            feed = _finite(feed)
            _write_private(self._path(), feed)
            if not err and feed["source"] == "groww" and now.time() >= RECORD_AFTER:
                record_daily_value(self.settings.state_dir, feed, now.date())
            return feed
        except Exception as e:  # noqa: BLE001 - never stops the watch
            log.warning("app feed tick failed (%s)", type(e).__name__)
            return None
