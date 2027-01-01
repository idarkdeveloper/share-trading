"""Telegram commands, step 1: read commands and PRACTICE orders, from one chat only.

The watch service long-polls the bot (``getUpdates``, outbound only) on its own thread and answers only
TELEGRAM_CHAT_ID; every other chat is ignored and logged without its text. The update offset is saved before an
update is handled, so a restart never replays a command (an order is at most once).

Commands: /help /status /lookup /size /portfolio /brief /stops, and /buy /sell in the PRACTICE account only. An order
is never placed by the command itself: it shows an inline Confirm / Cancel; the callback must come from the same chat
and carry the one-time nonce of a confirmation still under 2 minutes old, and a second tap does nothing. The order then
goes through the dashboard's own practice path (App.demo.paper_order): Indian filters (a flagged buy is held back;
there is no override here), price bands, the collar time rule, the day brake and HALT all apply.

/lookup answers with four buttons: Size (1%), Stops and Chart answer for that company, Practice Buy only shows the
/buy line to send (it never places anything). /chart sends a picture of the last 3 months (daily candles, 20/50-day
EMAs, your cost and stop). The daily brief carries Portfolio / Stops / Status buttons that run those read commands. /halt is the emergency kill switch: it asks first, and only a tap on ENGAGE HALT
within 60 seconds (a one-time nonce, from the same chat and person) engages it, through the dashboard's own kill switch
(state/HALT, the watch stops, an alert). /halt is never rate-limited. Releasing HALT is not possible from Telegram.

/server says what code the server runs, how its services and the self-update are, open files and free disk. /update asks
GitHub whether a newer version has passed its checks; if so it shows what would be installed and asks first, and only a tap
on Update now within 2 minutes (a one-time nonce, same chat and person) asks for the update. The update never runs inside
this process: it is handed to the server's own update unit (self_update.request_update), because restarting the watch would
stop it half way.

/health is the short form of /server in plain words. /restart asks first and then hands a restart of the watch and the dashboard to
the same update unit; it is refused while a real order is being placed. /monthly on or off asks first and saves that one setting
(monthly_switch: it can write no other); the running watch follows it at once, without a restart.

Typed commands have no path to a live order: every typed call goes to the Demo app, whose settings force GROWW_LIVE_ORDERS off
and whose broker must be the practice account (checked again before each order), whatever GROWW_LIVE_ORDERS says. The one path
to a real order from the chat is a live offer the agent sends here: its Review and Place buttons go to the live approvals, which
place it only when real orders are enabled and automatic trading is off (live_approval, live_offers). Read commands
follow the dashboard's Groww market-hours rules and never force a Groww login. Replies are HTML-escaped and kept under
Telegram's 4096 characters; 20 commands a minute at most. The bot token is never logged.
"""

from __future__ import annotations

import html
import json
import logging
import os
import re
import secrets
import shutil
import socket
import threading
import time
from collections import deque
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Callable

import requests

from . import monthly_switch, self_update
from .notify import add_log_secret, redact
from .offer_costs import cost_text
from .state import atomic_write
from .timezones import IST

log = logging.getLogger(__name__)

STATE_FILE = "telegram_commands.json"
LEASE_FILE = "telegram_commands.lock"
LEASE_S = 120.0            # a poller that has not renewed its lease this long is gone; another may take over
CONFIRM_TTL_S = 120.0      # an order confirmation expires after 2 minutes
HALT_TTL_S = 60.0          # a /halt confirmation expires after 60 seconds
RATE_PER_MIN = 20
PLACING_S = 600.0          # /restart waits for an order being placed, unless it has been stuck in that state this long
WATCH_STALE_S = 300.0      # /health: a watch that has not written its alive file this long is not working
LOW_DISK_GB = 1.0
POLL_TIMEOUT_S = 25
LIMIT = 4000               # Telegram allows 4096 characters per message
BACKOFF_S = (5, 15, 60)
STATUS_REAL_OFFERS = "Telegram: typed commands are practice only. Real orders offered here can be placed with Review and Place."
STATUS_NO_REAL_OFFERS = "Telegram: typed commands are practice only. No real order can be placed here now."

HELP = ("<b>Commands</b>. The typed /buy and /sell commands use the practice account only. When real orders are enabled, a real order the "
        "agent offers you here can be placed with its Review and Place buttons. "
        "Use the company's name or its NSE code: <i>tata steel</i> or <i>TATASTEEL</i>.\n"
        "/lookup NAME: price, momentum, 200-day average, stop, news and what it means\n"
        "/chart NAME: 3 months of daily candles with the 20/50-day EMAs, your cost and stop\n"
        "/size NAME [risk% max%]: shares, cost, stop and charges (practice account)\n"
        "/portfolio: the practice account and your Groww holdings\n"
        "/stops: practice stops and the GTT stop-losses at Groww\n"
        "/brief: the morning brief now\n"
        "/status: live orders, kill switch, day brake\n"
        "/server: the code the server runs, its services, the self-update, open files and disk\n"
        "/health: is everything running, in short\n"
        "/restart: restart the watch and the dashboard, after you confirm\n"
        "/monthly on or /monthly off: the monthly report message, after you confirm\n"
        "/update: install the newest version from GitHub, if its checks passed and after you confirm\n"
        "/halt: emergency kill switch (stops the watch and all trading, after you confirm)\n"
        "/buy NAME QTY or /buy NAME ₹AMOUNT: a PRACTICE buy, after you confirm\n"
        "/sell NAME QTY: a PRACTICE sell, after you confirm")

# shown by Telegram when you type "/" (setMyCommands, sent when the poller starts)
COMMANDS = [{"command": "lookup", "description": "Look up a company: price, trend, stop, news (name or code)"},
            {"command": "chart", "description": "Price chart: 3 months daily, EMAs, cost and stop (name or code)"},
            {"command": "size", "description": "Position size: NAME [risk% max%]"},
            {"command": "buy", "description": "PRACTICE buy: NAME QTY or NAME ₹AMOUNT (you confirm)"},
            {"command": "sell", "description": "PRACTICE sell: NAME QTY (you confirm)"},
            {"command": "portfolio", "description": "Practice account and Groww holdings"},
            {"command": "stops", "description": "Practice stops and GTT stop-losses"},
            {"command": "brief", "description": "The morning brief now"},
            {"command": "status", "description": "Live orders, kill switch, day brake"},
            {"command": "server", "description": "Server: code version, services, self-update, disk"},
            {"command": "health", "description": "Is everything running? Version and free disk"},
            {"command": "restart", "description": "Restart the watch and the dashboard (you confirm)"},
            {"command": "monthly", "description": "Monthly report message: on or off (you confirm)"},
            {"command": "update", "description": "Install the newest version from GitHub (you confirm)"},
            {"command": "halt", "description": "Emergency kill switch: stop watch and trading"},
            {"command": "help", "description": "What the bot can do"}]
NAMED = ("lookup", "chart", "size", "buy", "sell")   # commands that take a company name or code
UNIT_NAMES = {"trading-agent-watch": "watch", "trading-agent-dashboard": "dashboard", "trading-agent-app-api": "phone API",
              "trading-agent-app-actions": "phone actions", "trading-agent-app-bridge": "phone bridge"}
GO = {"portfolio", "stops", "status"}   # the read commands the brief's buttons may run (go:<command>)
CHART_RANGE = "3M"
MAX_CHOICES = 5
TICKER_RE = re.compile(r"[A-Z0-9][A-Z0-9&_-]{0,19}(?:\.BO)?")   # an NSE code (M&M, BAJAJ-AUTO) or a BSE-only XYZ.BO
BSE_RE = re.compile(r"[A-Z0-9][A-Z0-9&_-]{0,19}\.BO")


def bse_only(ticker: str) -> bool:
    """A BSE-only stock (no NSE listing), tracked as <code>.BO: information only, never bought."""
    return bool(BSE_RE.fullmatch(str(ticker or "").upper()))


def lookup_buttons(ticker: str) -> dict[str, Any] | None:
    """The /lookup reply's buttons; None for a code that cannot ride in callback data."""
    if not TICKER_RE.fullmatch(ticker or ""):
        return None
    if bse_only(ticker):   # not tradable here: no sizing and no buy, only what is information
        return {"inline_keyboard": [[{"text": "🛡️ Stops", "callback_data": f"st:{ticker}"},
                                     {"text": "📈 Chart", "callback_data": f"ch:{ticker}"}]]}
    return {"inline_keyboard": [[{"text": "📏 Size (1%)", "callback_data": f"sz:{ticker}:1"},
                                 {"text": "🛡️ Stops", "callback_data": f"st:{ticker}"}],
                                [{"text": "📈 Chart", "callback_data": f"ch:{ticker}"},
                                 {"text": "🟢 Practice Buy", "callback_data": f"by:{ticker}"}]]}


def e(v: Any) -> str:
    """HTML-escape anything for a Telegram HTML message."""
    return html.escape(str(v), quote=False)


def fit(text: str, limit: int = LIMIT) -> str:
    """Cut a reply to Telegram's limit at a line end (never inside a tag or an entity)."""
    if len(text) <= limit:
        return text
    cut = text.rfind("\n", 0, limit - 20)
    return (text[:cut] if cut > 0 else text[:limit - 20].rsplit(" ", 1)[0]) + "\n…"


def inr(v: Any, d: int = 0) -> str:
    from .takeaway import _money
    return _money(v, d)


def pct(v: Any, d: int = 1) -> str:
    return "n/a" if v is None else f"{'+' if v >= 0 else ''}{v * 100:.{d}f}%"


def short_name(name: str | None) -> str:
    return re.sub(r"\s+(Limited|Ltd\.?)$", "", str(name or "").strip(), flags=re.I)


def label(symbol: str, name: str | None) -> str:
    """'Tata Steel (TATASTEEL)', escaped; just the code when the name is unknown."""
    n = short_name(name)
    return f"{e(n)} ({e(symbol)})" if n and n.upper() != symbol.upper() else e(symbol)


class TelegramError(RuntimeError):
    pass


class TelegramAPI:
    """The few Bot API methods the commands need. Errors are raised with the token removed."""

    def __init__(self, token: str, session: requests.Session | None = None):
        self.token = token
        self.session = session or requests.Session()
        add_log_secret(token)

    def call(self, method: str, payload: dict[str, Any], timeout: float = 10.0) -> Any:
        try:
            r = self.session.post(f"https://api.telegram.org/bot{self.token}/{method}", json=payload, timeout=timeout + 10)
            data = r.json()
        except Exception as ex:  # noqa: BLE001
            raise TelegramError(redact(f"{method}: {type(ex).__name__}: {ex}", self.token)) from None
        if not isinstance(data, dict) or not data.get("ok"):
            desc = data.get("description") if isinstance(data, dict) else data
            raise TelegramError(redact(f"{method}: {desc}", self.token))
        return data.get("result")

    def upload(self, method: str, payload: dict[str, Any], files: dict[str, tuple[str, bytes, str]],
               timeout: float = 30.0) -> Any:
        """A multipart call (sendPhoto with the picture's bytes). Same errors as ``call``."""
        try:
            r = self.session.post(f"https://api.telegram.org/bot{self.token}/{method}",
                                  data={k: v if isinstance(v, str) else json.dumps(v) for k, v in payload.items()},
                                  files=files, timeout=timeout)
            data = r.json()
        except Exception as ex:  # noqa: BLE001
            raise TelegramError(redact(f"{method}: {type(ex).__name__}: {ex}", self.token)) from None
        if not isinstance(data, dict) or not data.get("ok"):
            desc = data.get("description") if isinstance(data, dict) else data
            raise TelegramError(redact(f"{method}: {desc}", self.token))
        return data.get("result")


# --------------------------------------------------------------------------- #
# the poller lease: one poller per state directory, across processes
# --------------------------------------------------------------------------- #
def take_lease(state_dir: Path, owner: str, now: float | None = None) -> bool:
    """Take or renew the poller lease (state/telegram_commands.lock). Two pollers would steal each other's updates
    (Telegram answers 409), so only the holder polls; a lease not renewed for LEASE_S is free."""
    path = Path(state_dir) / LEASE_FILE
    now = time.time() if now is None else now
    try:
        cur = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        cur = None
    if isinstance(cur, dict) and cur.get("owner") != owner and now - float(cur.get("at") or 0) < LEASE_S:
        return False
    atomic_write(path, json.dumps({"owner": owner, "at": now}))
    return True


# --------------------------------------------------------------------------- #
# the bot
# --------------------------------------------------------------------------- #
class CommandBot:
    """``app`` is the dashboard's App (the Live one); every command uses its Demo child (``app.demo``)."""

    def __init__(self, settings: Any, app: Any, api: TelegramAPI, *, clock: Callable[[], float] = time.time,
                 updater: Callable[[], Any] | None = None):
        self.settings = settings
        self.app = app
        self.api = api
        self.clock = clock
        self.updater = updater   # () -> self_update.Updater; None: the one for this checkout
        self.chat = str(settings.telegram_chat_id or "").strip()
        self.path = Path(settings.state_dir) / STATE_FILE
        self.pending: dict[str, dict[str, Any]] = {}   # order confirmations, by nonce
        self.picks: dict[str, dict[str, Any]] = {}     # "Did you mean…" choices, by nonce
        self.halts: dict[str, dict[str, Any]] = {}     # /halt confirmations, by nonce
        self.updates: dict[str, dict[str, Any]] = {}   # /update confirmations, by nonce
        self.asks: dict[str, dict[str, Any]] = {}      # /restart and /monthly confirmations, by nonce
        self._rate: deque[float] = deque()
        self._rate_warned = 0.0

    # -- state ---------------------------------------------------------------------------------------
    def load(self) -> dict[str, Any]:
        try:
            d = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        return d if isinstance(d, dict) else {}

    def _save(self, **changes: Any) -> None:
        d = self.load()
        d.update(changes)
        atomic_write(self.path, json.dumps(d))

    @property
    def practice(self) -> Any:
        return self.app.demo

    # -- polling ---------------------------------------------------------------------------------------
    def poll_once(self, timeout: int = POLL_TIMEOUT_S) -> int:
        """One getUpdates round; handles what came. Returns the number of updates. Raises TelegramError."""
        offset = int(self.load().get("offset") or 0)
        updates = self.api.call("getUpdates", {"offset": offset, "timeout": timeout,
                                               "allowed_updates": ["message", "callback_query"]}, timeout=timeout)
        n = 0
        for u in updates or []:
            uid = int(u.get("update_id") or 0)
            # saved first: a crash while handling never replays this update (an order is placed at most once)
            self._save(offset=max(offset, uid + 1))
            offset = max(offset, uid + 1)
            n += 1
            try:
                self.handle(u)
            except Exception:  # noqa: BLE001 - one bad update never stops the poller
                log.exception("telegram command failed")
        self._save(last_poll_at=datetime.now(IST).isoformat(timespec="seconds"), last_error=None,
                   handled=int(self.load().get("handled") or 0) + n)
        return n

    def handle(self, u: dict[str, Any]) -> None:
        if "callback_query" in u:
            self.on_callback(u["callback_query"])
            return
        msg = u.get("message") or {}
        chat = str((msg.get("chat") or {}).get("id") or "")
        sender = str((msg.get("from") or {}).get("id") or "")
        if not chat or chat != self.chat or sender != self.chat:   # a private chat: the sender is the chat
            log.info("telegram: ignored an update from another chat or sender (%s)", chat or "unknown")
            return
        text = str(msg.get("text") or "").strip()
        if not text.startswith("/"):
            return
        parts = text.split()
        cmd = parts[0][1:].split("@", 1)[0].lower()
        args = parts[1:]
        if cmd == "halt":   # the emergency stop is never rate-limited
            self._guard(cmd, lambda: self.cmd_halt(args))
            return
        if not self._allow():
            if self.clock() - self._rate_warned > 60:
                self._rate_warned = self.clock()
                self.reply("Too many commands: wait a minute.")
            return
        plain = {"help": self.cmd_help, "start": self.cmd_help, "status": self.cmd_status,
                 "portfolio": self.cmd_portfolio, "brief": self.cmd_brief, "stops": self.cmd_stops,
                 "server": self.cmd_server, "update": self.cmd_update,
                 "health": self.cmd_health, "restart": self.cmd_restart, "monthly": self.cmd_monthly}
        if cmd not in plain and cmd not in NAMED:
            self.reply(f"Unknown command /{e(cmd)}. /help lists them.")
            return
        self._guard(cmd, lambda: plain[cmd](args) if cmd in plain else self._named(cmd, args))

    def _guard(self, cmd: str, fn: Callable[[], Any]) -> None:
        try:
            fn()
        except Exception as ex:  # noqa: BLE001 - every command answers, even when it fails
            log.warning("telegram /%s failed: %s", cmd, redact(ex, self.api.token))
            self.reply(f"/{e(cmd)} failed: {e(type(ex).__name__)}: {e(redact(ex, self.api.token))[:300]}")

    # -- company names -----------------------------------------------------------------------------------
    USAGE = {"lookup": "/lookup NAME (a company name or NSE code)",
             "chart": "/chart NAME (a company name or NSE code)",
             "size": "/size NAME [risk% max%], e.g. /size tata steel 1 10",
             "buy": "/buy NAME QTY or /buy NAME ₹AMOUNT (practice account only)",
             "sell": "/sell NAME QTY (practice account only)"}

    def _split(self, cmd: str, args: list[str]) -> tuple[str, list[str]] | str:
        """(the company words, the numbers after them), or the usage text. Names of any length: the numbers are
        read from the end (/size: up to two; /buy and /sell: the last word)."""
        args = list(args)
        if cmd in ("lookup", "chart"):
            rest: list[str] = []
        elif cmd == "size":
            rest = []
            while args and len(rest) < 2 and re.fullmatch(r"\d+(?:\.\d+)?%?", args[-1]):
                rest.insert(0, args.pop())
        else:
            if len(args) < 2:
                return self.USAGE[cmd]
            rest = [args.pop()]
        if not args:
            return self.USAGE[cmd]
        return " ".join(args), rest

    def _names(self) -> Any | None:
        try:
            return getattr(self.practice, "names", None)
        except Exception:  # noqa: BLE001
            return None

    def _table(self) -> dict[str, str]:
        n = self._names()
        try:
            return n._nse_names() if n is not None else {}
        except Exception:  # noqa: BLE001
            return {}

    def name_of(self, symbol: str) -> str | None:
        sym = symbol.upper()
        name = self._table().get(sym)
        if name or not bse_only(sym):
            return name
        n = self._names()   # a BSE-only code is not in NSE's list: the Groww instrument list may know it
        try:
            got = n.lookup([sym.removesuffix(".BO")]) if n is not None else {}
            return (got.get(sym.removesuffix(".BO")) or {}).get("name")
        except Exception:  # noqa: BLE001
            return None

    def _named(self, cmd: str, args: list[str]) -> None:
        got = self._split(cmd, args)
        if isinstance(got, str):
            self.reply(f"Usage: {e(got)}")
            return
        text, rest = got
        if cmd in ("buy", "sell") and not re.fullmatch(r"(?:₹|rs\.?|inr)?\d+(?:\.\d+)?", rest[-1].replace(",", ""), re.I):
            self.reply(f"Usage: {e(self.USAGE[cmd])}")   # a bad quantity is caught before any company is chosen
            return
        target = self._pick(cmd, text, rest)
        if target is not None:
            self._run(cmd, rest, target)

    def _pick(self, cmd: str, text: str, rest: list[str]) -> tuple[str, str | None] | None:
        """The one company ``text`` means, or None after asking which (several match) or suggesting names (none)."""
        table = self._table()
        names = self._names()
        raw = text.strip()
        if bse_only(raw):   # a BSE-only code: not in NSE's list, taken as typed
            return raw.upper(), self.name_of(raw)
        if not table or names is None:   # no name list (offline): the dashboard's own resolve
            return self.practice.resolve(raw)
        if raw.upper() in table:
            return raw.upper(), table[raw.upper()]
        hits = names.search(raw, limit=8)
        if hits:
            top = hits[0]["score"]
            if top >= 60 and sum(1 for h in hits if h["score"] == top) == 1:
                return hits[0]["symbol"], hits[0]["name"]
            self._offer(cmd, rest, [(h["symbol"], h["name"]) for h in hits[:MAX_CHOICES]],
                        f"“{e(raw)}” matches several companies. Which one?")
            return None
        close = self._closest(raw, table)
        if close:
            self._offer(cmd, rest, close, f"No company is called “{e(raw)}”. Did you mean:")
        else:
            self.reply(f"No NSE company matches “{e(raw)}”. Try the company's name or its NSE code.")
        return None

    @staticmethod
    def _closest(raw: str, table: dict[str, str]) -> list[tuple[str, str]]:
        import difflib

        from .instruments import CompanyNames
        q = CompanyNames._norm(raw)
        by_name: dict[str, str] = {}
        for sym, name in table.items():
            by_name.setdefault(CompanyNames._norm(name), sym)
        out: list[tuple[str, str]] = []
        for n in difflib.get_close_matches(q, list(by_name), n=MAX_CHOICES, cutoff=0.6):
            out.append((by_name[n], table[by_name[n]]))
        for sym in difflib.get_close_matches(raw.upper().replace(" ", ""), list(table), n=MAX_CHOICES, cutoff=0.75):
            if all(sym != o[0] for o in out):
                out.append((sym, table[sym]))
        return out[:MAX_CHOICES]

    def _offer(self, cmd: str, rest: list[str], choices: list[tuple[str, str]], text: str) -> None:
        nonce = secrets.token_urlsafe(9)
        self.picks = {k: v for k, v in self.picks.items() if self.clock() - v["at"] < CONFIRM_TTL_S}
        self.picks[nonce] = {"chat": self.chat, "cmd": cmd, "rest": rest, "choices": choices, "at": self.clock()}
        rows = [[{"text": f"{short_name(n)} ({sym})"[:60], "callback_data": f"pk:{nonce}:{i}"}]
                for i, (sym, n) in enumerate(choices)]
        self.reply(f"{text}\n(for /{e(cmd)}{(' ' + e(' '.join(rest))) if rest else ''})", {"inline_keyboard": rows})

    def _run(self, cmd: str, rest: list[str], target: tuple[str, str | None]) -> None:
        if cmd == "lookup":
            self.cmd_lookup(target)
        elif cmd == "chart":
            self.cmd_chart(target)
        elif cmd == "size":
            self.cmd_size(target, rest)
        else:
            self.cmd_order(cmd, target, rest)

    def _allow(self) -> bool:
        now = self.clock()
        while self._rate and now - self._rate[0] >= 60:
            self._rate.popleft()
        if len(self._rate) >= RATE_PER_MIN:
            return False
        self._rate.append(now)
        return True

    def reply(self, text: str, markup: dict[str, Any] | None = None) -> Any:
        payload: dict[str, Any] = {"chat_id": self.chat, "text": fit(text), "parse_mode": "HTML",
                                   "disable_web_page_preview": True}
        if markup:
            payload["reply_markup"] = markup
        return self.api.call("sendMessage", payload)

    # -- read commands ---------------------------------------------------------------------------------
    def cmd_help(self, args: list[str]) -> None:
        self.reply(HELP)

    def cmd_status(self, args: list[str]) -> None:
        from . import day_brake, killswitch
        from .live_approval import effective_mode   # the condition the chat's Review and Place buttons are built from (_offer_tap)
        s = self.settings
        live = bool(s.groww_live_orders and s.use_groww)
        lines = [f"<b>Status</b> · {datetime.now(IST):%d %b %H:%M} IST",
                 ("LIVE · real Groww account · live orders ON (the agent/watch can trade)" if live
                  else "LIVE · your real Groww account · live orders OFF"),
                 STATUS_REAL_OFFERS if effective_mode(s) == "live" and not getattr(s, "auto_trade", False) else STATUS_NO_REAL_OFFERS,
                 e(killswitch.reason(s.state_dir) or "Kill switch: not halted."),
                 e(day_brake.reason(s.state_dir) or "Day brake: off.")]
        self.reply("\n".join(lines))

    def cmd_lookup(self, target: tuple[str, str | None]) -> None:
        from .takeaway import lookup_takeaway
        app = self.practice
        r = app.lookup(target[0])
        r["name"] = r.get("name") or target[1]
        try:
            r["news"] = app.news_for_ticker(r["ticker"])
        except Exception:  # noqa: BLE001
            r["news"] = {"items": []}
        m = r.get("momentum") or {}
        hist = r.get("history") or []
        ma200 = next((h.get("ma200") for h in reversed(hist) if h.get("ma200")), None)
        lines = [f"<b>{label(r['ticker'], r.get('name'))}</b>",
                 f"Price {inr(r.get('price'), 2)}" if r.get("price") else "Price unavailable"]
        if m.get("error"):
            lines.append(f"Momentum unavailable: {e(m['error'])}")
        else:
            lines.append(f"Momentum: 1m {pct(m.get('ret_1m'))} · 3m {pct(m.get('ret_3m'))} · 6m {pct(m.get('ret_6m'))}")
        if ma200:
            lines.append(f"200-day average {inr(ma200, 2)} ({'above' if m.get('above_200dma') else 'below'} it)")
        pos = r.get("position")
        if pos and pos.get("stop"):
            lines.append(f"Your practice stop: {inr(pos['stop'], 2)} ({e(pos.get('stop_label') or 'trailing')})")
        else:
            try:
                q = app.size_quote(r["ticker"])
                if q.get("stop"):
                    lines.append(f"Suggested stop: {inr(q['stop'], 2)} ({e(q.get('basis') or 'trailing')})")
            except Exception:  # noqa: BLE001
                pass
        if r.get("filter_flags"):
            lines.append("Filters: " + e("; ".join(r["filter_flags"])))
        items = (r.get("news") or {}).get("items") or []
        if items:
            lines.append("<b>Recent news</b>")
            lines += [f"• {e(str(n.get('title') or '')[:140])} ({e(n.get('source') or '')})" for n in items[:3]]
        note = lookup_takeaway(r, None, None)
        if note:
            lines.append("<b>What this means</b>\n" + e(note))
        self.reply("\n".join(lines), lookup_buttons(str(r["ticker"])))

    def cmd_chart(self, target: tuple[str, str | None]) -> None:
        """3 months of daily candles as a picture, from the dashboard's own candles (the lookup's price source)."""
        from .charts import stock_daily_png
        ticker, name = target
        data = self.practice.candles(ticker, CHART_RANGE)
        who = label(ticker, name)
        png = stock_daily_png(f"{short_name(name) + ' (' + ticker + ')' if name else ticker} · 3 months, daily", data)
        if png is None:
            self.reply(f"{who}: no chart ({e(data.get('error') or 'no price history')}).")
            return
        bars = data["bars"]
        first, last = float(bars[0]["close"]), float(bars[-1]["close"])
        caption = (f"📈 <b>{who}</b> · close {inr(last, 2)} ({pct(last / first - 1 if first else None)} over 3 months)"
                   + (f"\nYour cost {inr(data['position']['cost'], 2)} · stop {inr(data['position']['stop'], 2)}"
                      if (data.get("position") or {}).get("cost") and (data.get("position") or {}).get("stop") else ""))
        self.api.upload("sendPhoto", {"chat_id": self.chat, "caption": caption[:1000], "parse_mode": "HTML"},
                        {"photo": (f"{ticker}.png", png, "image/png")})

    def cmd_size(self, target: tuple[str, str | None], rest: list[str]) -> None:
        nums = [a.rstrip("%") for a in rest[:2]]
        risk = float(nums[0]) if nums else 1.0
        cap = float(nums[1]) if len(nums) > 1 else 10.0
        if not (0 < risk <= 5 and 0 < cap <= 100):
            self.reply("Risk must be above 0 and at most 5%; the cap above 0 and at most 100%.")
            return
        ticker, name = target
        q = self.practice.size_quote(ticker, risk_pct=risk, max_pct=cap)
        if not q.get("qty"):
            self.reply(f"{label(ticker, name)}: no position size ({e(q.get('reason') or 'too small for one share')}).")
            return
        rt = q.get("round_trip_cost") or {}
        lines = [f"<b>{label(ticker, name or q.get('name'))}</b> · practice account {inr(q.get('equity'))}",
                 f"{q['qty']} shares × {inr(q['price'], 2)} = {inr(q['notional'])} (risk {risk:g}%, cap {cap:g}%)",
                 f"Stop {inr(q['stop'], 2)} ({e(q.get('basis') or '')})"]
        if rt:
            lines.append(f"Round-trip charges about {inr(rt.get('charges', rt.get('total')), 2)}")
        self.reply("\n".join(lines))

    def _groww_portfolio(self) -> dict[str, Any]:
        """The dashboard's read: Groww's market-hours rules, never forced (no login is forced from Telegram)."""
        try:
            return self.app.my_portfolio()
        except Exception as ex:  # noqa: BLE001
            return {"error": f"{type(ex).__name__}: {ex}"}

    def cmd_portfolio(self, args: list[str]) -> None:
        pb = self.practice.practice_broker
        acct = pb.account()
        lines = [f"<b>Practice account</b> · cash {inr(acct.cash)} · value {inr(acct.equity)}"]
        for p in sorted(pb.positions(), key=lambda p: p.symbol)[:25]:
            px = p.current_price
            pl = (px / p.avg_entry_price - 1) if px and p.avg_entry_price else None
            lines.append(f"• {label(p.symbol, self.name_of(p.symbol))} {p.qty:g} @ {inr(p.avg_entry_price, 2)} → "
                         f"{inr(px, 2) if px else 'n/a'} ({pct(pl)})")
        g = self._groww_portfolio()
        if g.get("linked") is False:
            lines.append("Groww: not linked.")
        elif g.get("holdings"):
            when = g.get("reason") if g.get("source") == "saved" else "live"
            lines.append(f"<b>Groww</b> ({e(when)}) · value {inr(g.get('value'))} · P/L {inr(g.get('pl'))} ({pct(g.get('pl_pct'))})")
            for h in sorted(g["holdings"], key=lambda h: -(h.get("value") or 0))[:15]:
                sym = str(h.get("symbol") or "")
                lines.append(f"• {label(sym, h.get('name') or self.name_of(sym))} {h.get('qty')} @ {inr(h.get('avg_price'), 2)} → "
                             f"{inr(h.get('price'), 2) if h.get('price') else 'n/a'}")
        elif g.get("error"):
            lines.append(f"Groww: unavailable ({e(str(g['error'])[:200])}).")
        self.reply("\n".join(lines))

    def _stop_lines(self, only: str | None = None) -> tuple[list[str], list[str]]:
        """(practice stop lines, GTT stop-loss lines), for every position or just ``only``."""
        from .risk import position_stop
        from .state import State
        pb = self.practice.practice_broker
        practice: list[str] = []
        for p in sorted((p for p in pb.positions() if only is None or p.symbol == only), key=lambda p: p.symbol)[:25]:
            bars: list[dict[str, Any]] = []
            if (p.stop_type or "trailing") == "trailing":
                try:
                    bars = self.app.prices.history(p.symbol, "1y")
                except Exception:  # noqa: BLE001
                    bars = []
            st = position_stop(p, bars)
            who = label(p.symbol, self.name_of(p.symbol))
            if st["level"] is None:
                practice.append(f"• {who}: no stop-loss")
            elif p.current_price:
                practice.append(f"• {who}: {e(st['label'])} stop {inr(st['level'], 2)}, "
                                f"{(1 - st['level'] / p.current_price) * 100:.1f}% below {inr(p.current_price, 2)}")
            else:
                practice.append(f"• {who}: {e(st['label'])} stop {inr(st['level'], 2)}")
        gtt = State(Path(self.settings.state_dir) / "state.json").data.get("gtt_stops") or {}
        rows = [(sym, r) for sym, r in sorted(gtt.items()) if only is None or sym == only][:25]
        groww = [f"• {label(sym, self.name_of(sym))} qty {e(r.get('qty'))} trigger {inr(r.get('trigger'), 2)} ({e(r.get('status') or '')})"
                 for sym, r in rows]
        return practice, groww

    def cmd_stops(self, args: list[str]) -> None:
        practice, groww = self._stop_lines()
        lines = ["<b>Practice stops</b>", *(practice or ["No practice positions."])]
        if groww:
            lines += ["<b>GTT stop-losses at Groww</b>", *groww]
        self.reply("\n".join(lines))

    def stops_for(self, ticker: str) -> None:
        """The 🛡️ Stops button: this company's practice stop and GTT stop-loss, or the stop the sizing would use."""
        name = self.name_of(ticker)
        practice, groww = self._stop_lines(ticker)
        lines = [f"🛡️ <b>Stops · {label(ticker, name)}</b>"]
        lines += [*practice, *(["<b>GTT stop-loss at Groww</b>", *groww] if groww else [])]
        if not practice and not groww:
            lines.append("Not held in the practice account and no GTT stop-loss at Groww.")
            try:
                q = self.practice.size_quote(ticker)
                if q.get("stop"):
                    lines.append(f"Suggested stop: {inr(q['stop'], 2)} ({e(q.get('basis') or 'trailing')})")
            except Exception:  # noqa: BLE001
                pass
        self.reply("\n".join(lines))

    def cmd_brief(self, args: list[str]) -> None:
        from .telegram_brief import telegram_brief
        self.reply("Building the morning brief…")
        email = self.app.digest_email("morning", groww=self._groww_portfolio)
        b = telegram_brief(email, getattr(self.settings, "allowed_hosts", None), commands=True)
        self.reply(b["html"], b.get("button"))

    # -- the emergency stop ----------------------------------------------------------------------------
    def cmd_halt(self, args: list[str]) -> None:
        """Ask before engaging the kill switch: ENGAGE HALT / Cancel, a one-time nonce good for 60 seconds."""
        from . import killswitch
        now = self.clock()
        self.halts = {k: v for k, v in self.halts.items() if now - v["at"] < HALT_TTL_S}
        nonce = secrets.token_urlsafe(9)
        self.halts[nonce] = {"chat": self.chat, "at": now}
        already = killswitch.reason(self.settings.state_dir)
        text = ("⛔ <b>Emergency stop</b>\n"
                + (f"{e(already)}\nEngaging again re-runs the stop steps.\n" if already else "")
                + "This engages the kill switch: it writes state/HALT, stops the watch, blocks every order path "
                "(live and practice) and sends an alert. Release it from the dashboard or the CLI; Telegram cannot.\n"
                "Confirm within 60 seconds.")
        self.reply(text, {"inline_keyboard": [[{"text": "⛔ ENGAGE HALT", "callback_data": f"halt_confirm:{nonce}"},
                                               {"text": "Cancel", "callback_data": f"no:{nonce}"}]]})

    def _halt_tap(self, cid: Any, msg: dict[str, Any], verb: str, nonce: str) -> None:
        h = self.halts.pop(nonce, None)   # one-time: a second tap finds nothing
        if h is None or h.get("chat") != self.chat:
            self._answer(cid, "Nothing to confirm (already done, cancelled or unknown).")
            return
        self._clear_buttons(msg)
        if verb != "halt_confirm":
            self._answer(cid, "Cancelled.")
            self.reply("Cancelled: the kill switch was not engaged.")
            return
        if self.clock() - h["at"] >= HALT_TTL_S:
            self._answer(cid, "Expired: not engaged.")
            self.reply("Expired: the kill switch was not engaged. Send /halt again.")
            return
        self._answer(cid, "Engaging the kill switch…")
        try:
            r = self.app.kill_switch("HALT", by="telegram")
        except Exception as ex:  # noqa: BLE001 - say so: the user must know the stop did not happen
            log.warning("telegram /halt failed: %s", redact(ex, self.api.token))
            self.reply(f"⚠️ The kill switch was NOT engaged: {e(type(ex).__name__)}: {e(redact(ex, self.api.token))[:300]}\n"
                       "Use the dashboard or the CLI (kill-switch).")
            return
        self.reply(f"⛔ <b>HALT engaged</b>\n{e(r.get('summary') or '')}".rstrip())

    # -- the server and its updates -----------------------------------------------------------------------
    def _updater(self) -> Any:
        return self.updater() if self.updater is not None else self_update.default_updater(Path(self.settings.state_dir))

    def cmd_server(self, args: list[str]) -> None:
        """What the server runs and how it is. Read-only."""
        from . import fdwatch
        up = self._updater()
        units = up.unit_states()
        timer = units.pop(self_update.UPDATE_TIMER, "unknown")
        lines = [f"<b>Server</b> · {datetime.now(IST):%d %b %H:%M} IST", e(up.status()),
                 "Services: " + " · ".join(f"{UNIT_NAMES.get(u, u)} {e(st)}" for u, st in units.items()),
                 ("Self-update timer: on (looks every 15 minutes, not on weekdays 08:00 to 16:30)" if timer == "active"
                  else f"Self-update timer: not running ({e(timer)}); the server only updates when asked")]
        try:
            alive = json.loads((Path(self.settings.state_dir) / "watch_alive.json").read_text(encoding="utf-8"))
            done = str(alive.get("tick_finished") or "")[11:16]
            lines.append(f"Watch: last check finished {e(done) or 'not yet'}, "
                         + (f"it reported: {e(str(alive['last_error'])[:200])}" if alive.get("last_error") else "no error"))
        except (OSError, ValueError, AttributeError):
            pass
        extra = []
        n, soft = fdwatch.count(), fdwatch.limits()[0]
        if n is not None:
            extra.append(f"Open files: {n}" + (f" of {soft}" if soft else ""))
        try:
            extra.append(f"Disk: {shutil.disk_usage(self.settings.state_dir).free / 1e9:.1f} GB free")
        except OSError:
            pass
        if extra:
            lines.append(" · ".join(extra))
        lines.append("/update installs a newer version, if there is one, after you confirm.")
        self.reply("\n".join(lines))

    UPDATE_SAYS = {"up_to_date": "✅ The server is up to date: {d}.",
                   "waiting_ci": "⏳ A newer version is on GitHub, but its checks have not passed yet ({d}). Send /update again in a "
                                 "few minutes; the server also takes it by itself once they pass.",
                   "ci_failed": "❌ The newest version failed its checks, so there is nothing to install ({d}).",
                   "refused": "⚠️ The server cannot update. {d}",
                   "skipped": "↩️ Nothing to install: {d}.",
                   "fetch_failed": "⚠️ The server could not reach GitHub ({d}).",
                   "busy": "⏳ An update is running right now. A [SERVER] message follows when it is done."}

    def cmd_update(self, args: list[str]) -> None:
        """Look for a newer version that passed its checks; if there is one, show it and ask before installing."""
        self.reply("Checking GitHub…")
        out = self._updater().run_once(force=True, dry_run=True)   # changes nothing and sends nothing
        if out.result != "would_update":
            say = self.UPDATE_SAYS.get(out.result, "⚠️ No update ({r}): {d}")
            self.reply(say.format(d=e(out.detail), r=e(out.result)))
            return
        f = out.facts
        old, new = str(f.get("old") or "")[:7], str(f.get("new") or "")[:7]
        services = [UNIT_NAMES.get(u, u) for u in f.get("services") or []]
        now = self.clock()
        self.updates = {k: v for k, v in self.updates.items() if now - v["at"] < CONFIRM_TTL_S}
        nonce = secrets.token_urlsafe(9)
        self.updates[nonce] = {"chat": self.chat, "at": now, "new": new}
        files = int(f.get("files") or 0)
        lines = ["⬆️ <b>Update ready</b>", f"{e(old)} → {e(new)}: {e(f.get('subject') or '')}",
                 f"{files} file{'s' if files != 1 else ''} changed" + (", with new requirements to install" if f.get("requirements") else "")
                 + ". Its checks passed on GitHub.",
                 ("Installing it restarts the " + " and the ".join(services) + " (a few seconds each)" if services
                  else "No service was found here to restart")
                 + f". If they do not come up, the server goes back to {e(old)} by itself."]
        if self_update.quiet_hours(datetime.now(IST)):
            lines.append("⚠️ It is market hours: alerts and stop checks pause for those seconds.")
        lines.append("Confirm within 2 minutes.")
        self.reply("\n".join(lines), {"inline_keyboard": [[{"text": "⬆️ Update now", "callback_data": f"upd_confirm:{nonce}"},
                                                           {"text": "Cancel", "callback_data": f"no:{nonce}"}]]})

    def _update_tap(self, cid: Any, msg: dict[str, Any], verb: str, nonce: str) -> None:
        u = self.updates.pop(nonce, None)   # one-time: a second tap finds nothing
        if u is None or u.get("chat") != self.chat:
            self._answer(cid, "Nothing to confirm (already done, cancelled or unknown).")
            return
        self._clear_buttons(msg)
        if verb != "upd_confirm":
            self._answer(cid, "Cancelled.")
            self.reply("Cancelled: nothing was installed.")
            return
        if self.clock() - u["at"] >= CONFIRM_TTL_S:
            self._answer(cid, "Expired: nothing installed.")
            self.reply("Expired: nothing was installed. Send /update again.")
            return
        self._answer(cid, "Starting the update…")
        try:
            how = self._updater().request_update("Telegram")
        except Exception as ex:  # noqa: BLE001 - say so: the user must know nothing was started
            log.warning("telegram /update failed: %s", redact(ex, self.api.token))
            self.reply(f"⚠️ The update was NOT started: {e(type(ex).__name__)}: {e(redact(ex, self.api.token))[:300]}")
            return
        if how == "started":
            self.reply(f"⬆️ <b>Update to {e(u['new'])} started.</b> It takes about a minute. A [SERVER] message follows: "
                       "updated, or back on the old version.")
        elif how == "queued":
            self.reply(f"⬆️ <b>Update to {e(u['new'])} queued.</b> The server's timer takes it within 15 minutes, market hours "
                       "included, and a [SERVER] message follows. For /update to start at once, run the installer again on "
                       "the server: <code>sudo bash deploy/install-self-update.sh</code>")
        else:
            self.reply("⚠️ Nothing was started: the server's self-update timer is off and this install cannot start an "
                       "update from Telegram. On the server: <code>sudo bash deploy/install-self-update.sh</code>")

    # -- /health, /restart and /monthly ------------------------------------------------------------------
    def cmd_health(self, args: list[str]) -> None:
        """Is everything running, in plain words. Read-only."""
        from . import killswitch
        up = self._updater()
        states, on = up.unit_states(), up.services()
        bad = False
        lines = []
        for u in self_update.SERVICES:
            name = UNIT_NAMES[u]
            name = name[0].upper() + name[1:]
            if states.get(u) == "active":
                lines.append(f"✅ {name}: running")
            elif u in on or u in self_update.RESTARTABLE:
                bad = True
                lines.append(f"❌ {name}: NOT running ({e(states.get(u, 'unknown'))})")
            else:
                lines.append(f"➖ {name}: not switched on")
        try:
            alive = json.loads((Path(self.settings.state_dir) / "watch_alive.json").read_text(encoding="utf-8"))
            at = datetime.fromisoformat(str(alive["at"]))
            at = at if at.tzinfo else at.replace(tzinfo=IST)
            if (self._now() - at).total_seconds() > WATCH_STALE_S:
                bad = True
                lines.append(f"❌ The watch last worked at {at.astimezone(IST):%d %b %H:%M}")
            elif alive.get("last_error"):
                bad = True
                lines.append(f"⚠️ The watch's last check reported: {e(str(alive['last_error'])[:200])}")
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            bad = True
            lines.append("⚠️ The watch has not reported yet")
        halted = killswitch.reason(self.settings.state_dir)
        if halted:
            bad = True
            lines.append(f"⛔ {e(halted)}")
        try:
            free = shutil.disk_usage(self.settings.state_dir).free / 1e9
            bad = bad or free < LOW_DISK_GB
            lines.append(f"{'⚠️ ' if free < LOW_DISK_GB else ''}Disk: {free:.1f} GB free")
        except OSError:
            pass
        said = up.status().splitlines()
        lines += [e(ln.replace("Running code:", "Version:")) for ln in said if ln.startswith(("Running code:", "Last update:"))]
        lines.append(f"Monthly report: {'on' if self.settings.monthly_report else 'off'}")
        self.reply("\n".join([f"<b>{'⚠️ Something needs a look' if bad else '✅ All is well'}</b> · {self._now():%d %b %H:%M} IST", *lines]))

    def _now(self) -> datetime:
        return datetime.now(IST)

    def _ask(self, what: str, text: str, button: str) -> None:
        now = self.clock()
        self.asks = {k: v for k, v in self.asks.items() if now - v["at"] < CONFIRM_TTL_S}
        nonce = secrets.token_urlsafe(9)
        self.asks[nonce] = {"chat": self.chat, "at": now, "what": what}
        self.reply(text + "\nConfirm within 2 minutes.", {"inline_keyboard": [[{"text": button, "callback_data": f"ask_confirm:{nonce}"},
                                                                              {"text": "Cancel", "callback_data": f"no:{nonce}"}]]})

    def _order_being_placed(self) -> bool:
        """Is an approved order on its way to the broker right now? A restart would cut that off. An offers file that cannot be
        read does not block the restart: no order can be placed from it either."""
        from .live_offers import OfferBook
        try:
            offers = list(OfferBook(Path(self.settings.state_dir)).load()["offers"].values())
        except Exception:  # noqa: BLE001
            return False
        for o in offers:
            if o.get("status") != "executing":
                continue
            try:
                at = datetime.fromisoformat(str(o.get("approved_at")))
                if self._now() - (at if at.tzinfo else at.replace(tzinfo=IST)) > timedelta(seconds=PLACING_S):
                    continue
            except ValueError:
                pass
            return True
        return False

    ORDER_RUNNING = "⏳ An order is being placed right now, so nothing was restarted. Wait a few minutes, then send /restart again."

    def cmd_restart(self, args: list[str]) -> None:
        if self._order_being_placed():
            self.reply(self.ORDER_RUNNING)
            return
        text = ("🔄 <b>Restart the watch and the dashboard?</b>\nEach is away for a few seconds. No setting, order or share is changed, "
                "and a kill switch that is on stays on.")
        if self_update.quiet_hours(self._now()):
            text += "\n⚠️ It is market hours: alerts and stop checks pause for those seconds."
        self._ask("restart", text, "🔄 Restart")

    def cmd_monthly(self, args: list[str]) -> None:
        word = args[0].lower() if len(args) == 1 else ""
        running = bool(self.settings.monthly_report)
        if word not in ("on", "off"):
            self.reply(f"The monthly report message is {'on' if running else 'off'}. Send /monthly on or /monthly off to change it.")
            return
        want = word == "on"
        if running == want and monthly_switch.saved(self._env_path()) == want:
            self.reply(f"The monthly report message is already {word}. Nothing was changed.")
            return
        self._ask(f"monthly_{word}", "📅 <b>Switch the monthly report message on?</b>\nOn the first trading day of each month at 10:00 a "
                  "reminder asks you to import your Groww reports; your result follows after the import. It only sends messages." if want
                  else "📅 <b>Switch the monthly report message off?</b>\nNo reminder and no report is sent until you switch it on again.",
                  "Switch on" if want else "Switch off")

    def _env_path(self) -> Path:
        return Path(self._updater().repo) / ".env"

    def _ask_tap(self, cid: Any, msg: dict[str, Any], verb: str, nonce: str) -> None:
        a = self.asks.pop(nonce, None)   # one-time: a second tap finds nothing
        if a is None or a.get("chat") != self.chat:
            self._answer(cid, "Nothing to confirm (already done, cancelled or unknown).")
            return
        self._clear_buttons(msg)
        cmd = "restart" if a["what"] == "restart" else "monthly"
        if verb != "ask_confirm":
            self._answer(cid, "Cancelled.")
            self.reply("Cancelled: nothing was changed.")
            return
        if self.clock() - a["at"] >= CONFIRM_TTL_S:
            self._answer(cid, "Expired: nothing changed.")
            self.reply(f"Expired: nothing was changed. Send /{cmd} again.")
            return
        self._answer(cid, "Working…")
        self._guard(cmd, self._restart if cmd == "restart" else lambda: self._set_monthly(a["what"] == "monthly_on"))

    def _restart(self) -> None:
        if self._order_being_placed():   # approved since the question was asked
            self.reply(self.ORDER_RUNNING)
            return
        how = self._updater().request_restart("Telegram")
        self.reply({"started": "🔄 <b>Restart started.</b> A [SERVER] message follows in about a minute and says how it went.",
                    "queued": "🔄 <b>Restart queued.</b> The server does it within 15 minutes and a [SERVER] message follows."}.get(
                        how, "⚠️ Nothing was restarted: this install cannot start it from Telegram. On the server: "
                             "<code>sudo bash deploy/install-self-update.sh</code>"))

    def _set_monthly(self, on: bool) -> None:
        monthly_switch.save(self._env_path(), on)
        self.settings.monthly_report = on   # the watch shares this object, so it follows at once
        self.reply("📅 <b>The monthly report message is on.</b> The reminder comes at 10:00 on a trading day, or in a few minutes if one "
                   "is already due." if on else "📅 <b>The monthly report message is off.</b>")

    # -- the /lookup buttons -----------------------------------------------------------------------------
    def _lookup_tap(self, cid: Any, verb: str, rest: str) -> None:
        """sz:<TICKER>:<RISK>, st:<TICKER>, ch:<TICKER>, by:<TICKER>. Read-only (no order), so no nonce; rate-limited like a command."""
        ticker, _, risk = rest.partition(":")
        if not TICKER_RE.fullmatch(ticker) or (verb == "sz") != bool(risk) or (risk and not re.fullmatch(r"\d+(?:\.\d+)?", risk)):
            self._answer(cid, "Unknown button.")
            return
        if not self._allow():
            self._answer(cid, "Too many commands: wait a minute.")
            return
        self._answer(cid, {"sz": f"Size at {risk}% risk", "st": "Stops", "ch": "Drawing the chart…", "by": "Practice buy"}[verb])
        target = (ticker, self.name_of(ticker))
        if verb == "sz":
            self._guard("size", lambda: self.cmd_size(target, [risk]))
        elif verb == "st":
            self._guard("stops", lambda: self.stops_for(ticker))
        elif verb == "ch":
            self._guard("chart", lambda: self.cmd_chart(target))
        else:   # never places anything: it shows the command to send, which then asks to confirm as usual
            self.reply(f"🟢 Practice buy of {label(*target)}: send\n<code>/buy {e(ticker)} QTY</code>\n"
                       f"or <code>/buy {e(ticker)} ₹AMOUNT</code>\n(you confirm before anything is placed)")

    def _go_tap(self, cid: Any, cmd: str) -> None:
        """The daily brief's buttons: go:portfolio, go:stops, go:status. Read commands only; rate-limited."""
        if cmd not in GO:
            self._answer(cid, "Unknown button.")
            return
        if not self._allow():
            self._answer(cid, "Too many commands: wait a minute.")
            return
        self._answer(cid, f"/{cmd}")
        run = {"portfolio": self.cmd_portfolio, "stops": self.cmd_stops, "status": self.cmd_status}[cmd]
        self._guard(cmd, lambda: run([]))

    # -- practice orders -------------------------------------------------------------------------------
    def cmd_order(self, side: str, target: tuple[str, str | None], rest: list[str]) -> None:
        from . import killswitch
        halted = killswitch.reason(self.settings.state_dir, f"place a practice {side}")
        if halted:
            self.reply(e(halted))
            return
        raw = rest[-1].replace(",", "") if rest else ""
        amount = qty = None
        m = re.fullmatch(r"(?:₹|rs\.?|inr)?(\d+(?:\.\d+)?)", raw, re.I)
        if m is None:
            self.reply(f"Usage: {e(self.USAGE[side])}")
            return
        if raw[0].isdigit():
            qty = float(m.group(1))
            if not qty.is_integer() or qty < 1:
                self.reply("The quantity must be a whole number of shares.")
                return
        elif side == "buy":
            amount = float(m.group(1))
        else:
            self.reply("Sell a number of shares: /sell NAME QTY.")
            return
        ticker, name = target
        who = label(ticker, name)
        if side == "buy" and bse_only(ticker):   # said before any confirmation, not after the tap
            from .broker import BSE_ONLY_MESSAGE
            self.reply(f"{who}: {e(BSE_ONLY_MESSAGE)}.")
            return
        try:
            price = float(self.practice.practice_broker.latest_price(ticker))
        except Exception as ex:  # noqa: BLE001
            self.reply(f"{who}: no price ({e(type(ex).__name__)}). Nothing placed.")
            return
        est_qty = qty if qty is not None else float(int((amount or 0) // price))
        nonce = secrets.token_urlsafe(9)
        self.pending = {k: v for k, v in self.pending.items() if self.clock() - v["at"] < CONFIRM_TTL_S}
        self.pending[nonce] = {"chat": self.chat, "side": side, "symbol": ticker, "name": name, "qty": qty,
                               "amount": amount, "at": self.clock()}
        text = (f"<b>PRACTICE {side.upper()}</b> {int(est_qty)} × {who} at about {inr(price, 2)} = {inr(est_qty * price)} "
                f"plus charges.\nCompany: <b>{who}</b>. Is that the one you meant?\n"
                "Practice money only. Confirm within 2 minutes.")
        self.reply(text, {"inline_keyboard": [[{"text": "Confirm", "callback_data": f"ok:{nonce}"},
                                               {"text": "Cancel", "callback_data": f"no:{nonce}"}]]})

    def on_callback(self, cq: dict[str, Any]) -> None:
        msg = cq.get("message") or {}
        chat = str((msg.get("chat") or {}).get("id") or "")
        sender = str((cq.get("from") or {}).get("id") or "")
        cid = cq.get("id")
        if not chat or chat != self.chat or sender != self.chat:   # only you can confirm, never another group member
            log.info("telegram: ignored a button press from another chat or sender (%s)", chat or "unknown")
            return
        data = str(cq.get("data") or "")
        verb, _, nonce = data.partition(":")
        if verb == "pk":
            self._picked(cid, msg, nonce)
            return
        if verb in ("sz", "st", "ch", "by"):
            self._lookup_tap(cid, verb, nonce)
            return
        if verb == "go":
            self._go_tap(cid, nonce)
            return
        if verb == "lo":
            self._offer_tap(cid, msg, nonce)
            return
        if verb == "halt_confirm" or (verb == "no" and nonce in self.halts):
            self._halt_tap(cid, msg, verb, nonce)
            return
        if verb == "upd_confirm" or (verb == "no" and nonce in self.updates):
            self._update_tap(cid, msg, verb, nonce)
            return
        if verb == "ask_confirm" or (verb == "no" and nonce in self.asks):
            self._ask_tap(cid, msg, verb, nonce)
            return
        p = self.pending.pop(nonce, None)   # one-time: a second tap finds nothing
        if p is None or p.get("chat") != chat:
            self._answer(cid, "Nothing to confirm (already done, cancelled or unknown).")
            return
        self._clear_buttons(msg)
        if self.clock() - p["at"] >= CONFIRM_TTL_S:
            self._answer(cid, "Expired: nothing placed.")
            self.reply(f"Expired: the practice {e(p['side'])} of {label(p['symbol'], p.get('name'))} was not placed.")
            return
        if verb != "ok":
            self._answer(cid, "Cancelled.")
            self.reply(f"Cancelled: practice {e(p['side'])} of {label(p['symbol'], p.get('name'))}.")
            return
        self._answer(cid, "Placing the practice order…")
        self.reply(self.place(p))

    # -- live approvals: lo:<offer id>:rv (review), pl (place the real order), rj (reject) --------------------------
    def _approvals(self) -> Any:
        from .live_approval import approvals_for
        return approvals_for(self.settings)

    def spawn(self, fn: Callable[[], Any]) -> None:
        """Run ``fn`` off the polling thread (an order can wait up to two minutes for its fill). Tests run it at once."""
        threading.Thread(target=fn, daemon=True, name="approved-order").start()

    def _offer_tap(self, cid: Any, msg: dict[str, Any], data: str) -> None:
        from .live_offers import Refused
        oid, _, action = data.partition(":")
        try:
            ap = self._approvals()
        except Exception as ex:  # noqa: BLE001
            log.warning("telegram: approvals unavailable: %s", ex)
            ap = None
        if ap is None:
            self._answer(cid, "Live approvals are switched off.")
            return
        if action == "rj":
            try:
                o = ap.reject(oid, "telegram")
            except Refused as ex:
                self._answer(cid, str(ex)[:150])
                return
            self._clear_buttons(msg)
            self._answer(cid, "Rejected.")
            self.reply(f"Rejected offer #{e(o['code'])}: nothing placed.")
            return
        if action == "rv":
            try:
                r = ap.review(oid)
            except Refused as ex:
                self._answer(cid, str(ex)[:150])
                return
            self._answer(cid, "Reviewing…")
            self.reply(self._review_text(r), self._review_buttons(r))
            return
        if action == "pl":
            self._clear_buttons(msg)
            self._answer(cid, "Placing…")

            def run() -> None:
                try:
                    ap.approve(oid, "telegram")   # the result (placed, filled, refused by the broker) is sent by the approvals
                except Refused as r:
                    from .live_offers import UNKNOWN_SENTENCE
                    # a second press on an offer whose outcome is not known: say that, never "Not placed"
                    if str(r) == UNKNOWN_SENTENCE:
                        self.reply(e(r))
                    elif str(r).startswith("This offer is already executing"):   # a second press while the first is being placed
                        self.reply("This offer is being placed right now. Wait for its result; nothing more was sent.")
                    elif str(r).startswith("This offer is already placed"):
                        self.reply("This offer's order is placed and open at Groww; nothing more was sent.")
                    else:
                        self.reply(f"Not placed: {e(r)}")
                except Exception as ex:  # noqa: BLE001
                    log.exception("approved order failed")
                    self.reply(self._after_exception(ap, oid, ex))
            self.spawn(run)
            return
        self._answer(cid, "Unknown button.")

    @staticmethod
    def _after_exception(ap: Any, oid: str, ex: Exception) -> str:
        """What to say when ``approve`` raised something that is not a refusal. Only an offer still ``pending`` was never claimed, so only
        then is "Not placed" true. Once it was claimed the order may have reached Groww: say that, never "Not placed"."""
        name = e(type(ex).__name__)
        try:
            offer = ap.book.get(oid)
        except Exception:  # noqa: BLE001 - not even readable: not known either
            offer = {"status": "unknown", "code": oid[:4].upper()}
        if offer is None or offer.get("status") == "pending":
            return f"Not placed: {name}: {e(str(ex)[:200])}"
        code = e(offer.get("code") or oid[:4].upper())
        if offer.get("status") == "executing":   # the order was sent and the engine then could not write the result
            ref = e(offer.get("reference") or "AP-" + str(oid).upper())
            return (f"Offer #{code} ({name}): the order was sent to Groww but the engine could not record it. It is still counted. "
                    f"Check Groww now (reference {ref}).")
        return f"Outcome not known for offer #{code} ({name}). The order may have reached Groww. Check Groww now."

    @staticmethod
    def _review_text(r: dict[str, Any]) -> str:
        o = r["offer"]
        dry = o["mode"] == "dry"
        lines = [f"<b>REVIEW {'PRACTICE ' if dry else 'REAL '}{e(o['side']).upper()} #{e(o['code'])}</b>",
                 f"{e(o['side']).upper()} {o['qty']} × <b>{e(o['symbol'])}</b>: price now {inr(r['price'], 2)} (offer {inr(o['ref_price'], 2)}), "
                 f"about {inr(o['qty'] * r['price'])}"]
        cost = cost_text(o)
        if cost:
            lines.append(e(cost))
        if "cash" in r:
            lines.append(f"Cash {inr(r['cash'])} · budget {inr(r['budget']['budget'])}")
        lines += [f"{'✅' if ok else '❌'} {e(name)}: {e(text)}" for name, ok, text in r["checks"]]
        lines.append("Tap below to " + ("run it on the practice account." if dry else "send a REAL order to Groww.")
                     if r["ok"] else "Not possible now: see the ❌ lines.")
        return "\n".join(lines)

    @staticmethod
    def _review_buttons(r: dict[str, Any]) -> dict[str, Any]:
        oid = r["offer"]["id"]
        row = [{"text": "✅ Place " + ("practice" if r["offer"]["mode"] == "dry" else "REAL") + " order", "callback_data": f"lo:{oid}:pl"}] if r["ok"] else []
        return {"inline_keyboard": [row + [{"text": "✖ Reject", "callback_data": f"lo:{oid}:rj"}]]}

    def _picked(self, cid: Any, msg: dict[str, Any], data: str) -> None:
        """A "Did you mean…" button: run the same command for the chosen company (one-time, 2 minutes)."""
        nonce, _, idx = data.partition(":")
        p = self.picks.pop(nonce, None)
        if p is None or p.get("chat") != self.chat:
            self._answer(cid, "Nothing to choose (already chosen or unknown).")
            return
        self._clear_buttons(msg)
        if self.clock() - p["at"] >= CONFIRM_TTL_S:
            self._answer(cid, "Expired: send the command again.")
            return
        try:
            sym, name = p["choices"][int(idx)]
        except (ValueError, IndexError):
            self._answer(cid, "Unknown choice.")
            return
        self._answer(cid, f"{short_name(name)} ({sym})"[:60])
        self._guard(p["cmd"], lambda: self._run(p["cmd"], p["rest"], (sym, name)))

    def place(self, p: dict[str, Any]) -> str:
        """The confirmed order, through the dashboard's practice path. Returns the reply text."""
        from .broker import LocalPaperBroker
        from .ui import Busy, FilterWarning
        app = self.practice
        if not isinstance(getattr(app, "broker", None), LocalPaperBroker) or getattr(app.settings, "groww_live_orders", False):
            return "Refused: typed /buy and /sell place practice orders only, and the practice account is not available."
        try:
            o = app.paper_order(p["symbol"], p["side"], notional=p.get("amount"), qty=p.get("qty"))
        except FilterWarning as ex:
            return f"Held back by the Indian-market filters (no override from Telegram): {e(ex)}"
        except (PermissionError, ValueError, LookupError, Busy) as ex:
            return f"Refused: {e(ex)}"
        return (f"<b>Practice {e(o['side']).upper()}</b> {o['qty']:g} × {label(o['symbol'], p.get('name'))} at "
                f"{inr(o['filled_avg_price'], 2)} = {inr(o['notional'])}, charges {inr(o.get('fees'), 2)}.")

    def _answer(self, cid: Any, text: str) -> None:
        if cid:
            try:
                self.api.call("answerCallbackQuery", {"callback_query_id": cid, "text": text[:190]})
            except TelegramError as ex:
                log.info("telegram: answerCallbackQuery failed: %s", ex)

    def _clear_buttons(self, msg: dict[str, Any]) -> None:
        if msg.get("message_id"):
            try:
                self.api.call("editMessageReplyMarkup", {"chat_id": self.chat, "message_id": msg["message_id"],
                                                          "reply_markup": {"inline_keyboard": []}})
            except TelegramError as ex:
                log.info("telegram: could not remove the buttons: %s", ex)

    # -- the loop ----------------------------------------------------------------------------------------
    def register_commands(self) -> bool:
        """setMyCommands: Telegram then lists the commands with their descriptions when you type "/". Never raises."""
        try:
            self.api.call("setMyCommands", {"commands": COMMANDS})
            return True
        except TelegramError as ex:
            log.info("telegram: could not register the command list: %s", ex)
            return False

    def run(self, stop: threading.Event) -> None:
        owner = f"{socket.gethostname()}:{os.getpid()}:{threading.get_ident()}"
        fails = 0
        warned_lease = False
        registered = False
        while not stop.is_set():
            if not take_lease(self.settings.state_dir, owner):
                if not warned_lease:
                    log.warning("telegram commands: another process is polling the bot; this one waits")
                    warned_lease = True
                stop.wait(30)
                continue
            if not registered:
                registered = self.register_commands()
            try:
                self.poll_once()
                fails = 0
            except Exception as ex:  # noqa: BLE001 - never dies; backs off
                from . import health
                msg = redact(f"{type(ex).__name__}: {ex}", self.api.token)
                self._save(last_error=msg, last_error_at=datetime.now(IST).isoformat(timespec="seconds"))
                health.note_run(self.settings.state_dir, "telegram_commands", ok=False, error=msg)
                stop.wait(BACKOFF_S[min(fails, len(BACKOFF_S) - 1)])
                fails += 1


def private_chat(chat_id: Any) -> bool:
    """A private chat with one person: a positive numeric id (groups and channels are negative, or @names)."""
    return bool(re.fullmatch(r"[1-9]\d*", str(chat_id or "").strip()))


def commands_configured(settings: Any) -> bool:
    """TELEGRAM_COMMANDS=true with a bot token and a PRIVATE chat id: commands are never taken from a group or a
    channel, where other members could run them or confirm an order."""
    return bool(getattr(settings, "telegram_commands", False) and settings.telegram_bot_token
                and private_chat(settings.telegram_chat_id))


def start(settings: Any, app_fn: Callable[[], Any] | None = None) -> threading.Event | None:
    """Start the poller thread when TELEGRAM_COMMANDS=true (and a bot token and chat id are set). Returns the Event
    that stops it, or None when it is off."""
    if not commands_configured(settings):
        if getattr(settings, "telegram_commands", False) and settings.telegram_chat_id and not private_chat(settings.telegram_chat_id):
            log.warning("TELEGRAM_COMMANDS is on but TELEGRAM_CHAT_ID is a group or channel: commands stay off "
                        "(they are only taken from your private chat with the bot)")
        return None

    def make_app() -> Any:
        from .runner import free_prices
        from .ui import App
        return App(settings, dotenv=None, prices=free_prices(settings))
    stop = threading.Event()

    def run() -> None:
        try:
            bot = CommandBot(settings, (app_fn or make_app)(), TelegramAPI(settings.telegram_bot_token))
            bot.run(stop)
        except Exception:  # noqa: BLE001
            log.exception("telegram commands stopped")
    threading.Thread(target=run, daemon=True, name="telegram-commands").start()
    log.info("Telegram commands on: answering your private chat (typed /buy and /sell are practice only)")
    return stop
