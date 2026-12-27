"""The view files the phone reads: written by the bridge, served by ``app_api``.

Everything here is built from local files and the dashboard's own read helpers, and never reaches Groww: no login, no
token, no broker. The ``App`` methods used are only ``deals``, ``paper_accounts``, ``health``, ``orders``, ``names`` and
``stock`` (plus its free ``prices`` source for the candles). Each of those was read to the end: none touches the
dashboard's broker. ``App.snapshot`` and ``App.lookup`` are never called, because they build it. The practice account is
read straight from its own file (``state/paper_broker.json``), because the dashboard's ``practice_broker`` builds a
Groww client when Groww is linked. See ``docs/superpowers/plans/2026-12-14-rebuild-2-way-in.md``, Task 4.

Files, all under ``state/app/`` and all written through ``app_feed._write_private``: ``mode.json``, ``offers.json``,
``ideas.json``, ``practice.json``, ``system.json``, ``companies.json`` and ``stocks/<SYMBOL>.json``. Every object has
``as_of`` (IST, whole seconds). A view that fails is replaced by ``{"as_of", "error"}`` holding only the exception's
type name, never its text; the others are still written.

Unlike ``app_api`` this module may import engine code; ``app_api`` reads these files by the names in ``app_feed``."""

from __future__ import annotations

import json
import logging
import math
import os
import re
import stat
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Callable

from . import app_feed, equity_history, groww_hours, killswitch, live_approval
from .app_feed import clean_text as _clean_text
from .config import decode_dotenv, persisted_flags
from .investors import INSTITUTION, classify_client
from .quiver import followed_names
from .markets import foreign_market
from .runner import load_groww_snapshot
from .safety import market_open
from .state import State
from .timezones import IST

log = logging.getLogger(__name__)

SYMBOL = re.compile(app_feed.SYMBOL_PATTERN)
MAX_STOCK_FILES = 500        # stocks/ never holds more files than this
MAX_PASS_STOCKS = 60         # shares written ahead of time in one pass
LOOKUP_KEEP = timedelta(hours=24)   # a share written for a look-up request stays this long
COMPANIES_RETRY = timedelta(minutes=15)   # an empty company list is asked for again at most this often
MAX_RECS = 100
MAX_DEALS = 300
MAX_ORDERS = 50
RECENT_RECS_FOR_STOCKS = 30
_FAILURES = (Exception, SystemExit)   # make_data_source ends in SystemExit when a data key is missing: not the bridge's end
_FORBIDDEN_KEYS = frozenset({"nonce", "order", "token", "secret", "history", "review_code", "sig", "pubkey"})   # never in offers.json
_ORDER_ID_KEYS = frozenset({"groww_order_id", "order_reference_id", "reference_id", "smart_order_id", "order_id", "reference"})
_SCALARS = (str, int, float, bool)
_PLAIN_KEY = re.compile(r"[A-Za-z0-9_.&-]{1,40}")

# the texts of the laptop's badge (trading_agent/ui/next/app.js); a test checks every one is there byte for byte
STOPPED_TEXT = "All trading is stopped. Only python -m trading_agent kill-switch --release, run on the server, undoes this."
UNKNOWN_TEXT = "Mode not known: could not read the engine"
SETTINGS_CHANGED_TEXT = "Mode not known: settings changed, restarting"


def mode_badge(*, auto_trade: bool, real_orders: bool, approvals: str | None, halt: dict[str, Any] | None) -> dict[str, str]:
    """The badge and its words, in the order the laptop shell works them out (``modeFrom`` in app.js). ``auto_trade`` and
    ``real_orders`` are the saved-file flags and count only when exactly True; ``approvals`` is None, "dry" or "live"
    (anything else is read the riskier way); ``halt`` is the kill switch's record or None."""
    auto, real = auto_trade is True, real_orders is True
    if isinstance(halt, dict):
        return {"badge": "stopped", "text": STOPPED_TEXT}
    if auto and real:
        return {"badge": "auto", "text": "Real orders: the agent places them itself"}
    if approvals is not None and approvals != "dry":   # outranks practice: approvals come from the running engine, flags from the file
        return {"badge": "approve", "text": "Real orders: you approve each"}
    if auto:
        return {"badge": "practice", "text": "Practice: the agent trades practice money"}
    if approvals == "dry":
        return {"badge": "dry", "text": "Dry run: approvals go to practice"}
    if real:
        return {"badge": "recommend-live", "text": "Recommendations only: real orders are switched on, nothing places them"}
    return {"badge": "recommend", "text": "Recommendations only: no orders"}


def safe_symbol(symbol: Any) -> str:
    """``symbol`` if it is a safe file name for ``stocks/``: upper-case letters, digits and & . _ - only, 1 to 20 of them,
    not starting with a dot. Raises ValueError otherwise."""
    if not isinstance(symbol, str) or SYMBOL.fullmatch(symbol) is None or symbol.startswith(".") or symbol in (".", ".."):
        raise ValueError("not a share code that can be a file name")
    return symbol


def _scrub(e: BaseException) -> str:
    """Only the type of the exception: its text can carry a URL, a key or a path."""
    return app_feed.scrub_error(f"{type(e).__name__}: {e}")


def _num(v: Any) -> float | None:
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) else None


def _plain(d: Any) -> dict[str, Any]:
    """The plain (text, number, true/false, empty) values of a dict; nothing nested."""
    return {str(k): v for k, v in d.items() if v is None or isinstance(v, _SCALARS)} if isinstance(d, dict) else {}


def _parse_time(text: Any) -> datetime | None:
    try:
        dt = datetime.fromisoformat(str(text))
    except ValueError:
        return None
    return dt if dt.tzinfo else None


def _scrub_tree(value: Any, key: str = "") -> Any:
    """``value`` with every text cleaned (``_clean_text``), Groww order ids cut to their last 4 characters, at any depth.
    A dict key that is not a short plain name (or that the cleaning would change) is dropped with its value."""
    if isinstance(value, dict):
        return {str(k): _scrub_tree(v, str(k).lower()) for k, v in value.items()
                if _PLAIN_KEY.fullmatch(str(k)) and _clean_text(str(k)) == str(k)}
    if isinstance(value, (list, tuple)):
        return [_scrub_tree(v, key) for v in value]
    if isinstance(value, str):
        return ("..." + value[-4:]) if key in _ORDER_ID_KEYS else _clean_text(value)
    return value


def _foreign_names(raw: dict[str, Any], clean: dict[str, Any]) -> dict[str, Any]:
    """The cleaned row with its share code and company name put back when they are only that: ``AAPL.US`` and ``Amazon.com`` look
    like host names and would be blanked. A code must be one of a foreign market's own; a name may hold no address or path."""
    code, name = raw.get("symbol"), raw.get("name")
    out = dict(clean)
    if isinstance(code, str) and SYMBOL.fullmatch(code) and foreign_market(code):
        out["symbol"] = code
    if isinstance(name, str) and re.fullmatch(r"[^/\\@:]{1,80}", name):
        out["name"] = name
    return out


def _public_offer(offer: Any) -> dict[str, Any]:
    """Exactly ``PUBLIC_FIELDS`` (the id the phone sends, the short code it shows) and a cleaned remark; plain values only."""
    out: dict[str, Any] = {}
    for key in (*live_approval.PUBLIC_FIELDS, "remark"):
        value = offer.get(key) if isinstance(offer, dict) else None
        if key in _FORBIDDEN_KEYS or not (value is None or isinstance(value, _SCALARS)):
            value = None
        out[key] = _clean_text(value) if key in ("error", "remark") and isinstance(value, str) else value
    return out


def _checks(raw: Any) -> list[dict[str, Any]]:
    rows = raw if isinstance(raw, list) else []
    return [{"name": c["name"], "ok": c["ok"], "text": c["text"]} for c in rows
            if isinstance(c, dict) and isinstance(c.get("name"), str) and isinstance(c.get("ok"), bool)
            and isinstance(c.get("text"), str)][:20]


def _text(v: Any, limit: int = 300) -> str | None:
    return v[:limit] if isinstance(v, str) else None


MOOD_TTL_S = 900         # the market mood, like the dashboard's own regime tile
NEWS_TTL_S = 1800        # holdings news: each read asks every holding's feed, so not often
MAX_SCREEN_ROWS = 600
MAX_ALL_ROWS = 4000      # the "ALL" list: every share in NSE's daily file (about 2,200)
ODD_JUMP = 0.35          # a close this far from the day before is a split or bonus the file does not adjust for
OUTLOOK_NEWS_SHARES = 12       # of each list: the rows the phone shows before "Show all"
OUTLOOK_NEWS_ROUND_S = 900     # a round of reading and labelling, at most this often
OUTLOOK_NEWS_FRESH_S = 6 * 3600   # a share's news is read again after this
OUTLOOK_NEWS_BUDGET_S = 120.0
OUTLOOK_EVERY_S = 3600   # how often NSE is asked for a newer daily file, and after a failed try
MAX_REPLAYS = 12
RACE_POINTS = 120        # points of a replay's value curve kept for the phone
SLOW_TTL_S = 1800        # the sector split and the index closes are read at most this often
RECORD_TTL_S = 6 * 3600   # scoring every past call is slow and changes once a day
ANNOUNCEMENTS_TTL_S = 1800   # NSE is asked for a share's announcements at most this often, however often a pass runs


def _rows(v: Any, limit: int) -> list[dict[str, Any]]:
    return [_plain(r) for r in v if isinstance(r, dict)][:limit] if isinstance(v, list) else []


def _stock_research(st: Any) -> dict[str, Any]:
    """The research the dashboard's stock page has already fetched for this share (the day's range, valuation, results,
    the business, who owns it, the indicators), as plain cleaned values for the phone. Read-only: it adds no request and
    carries no link. A part the page could not read is simply empty."""
    if not isinstance(st, dict):
        return {}

    def part(key: str) -> dict[str, Any]:
        v = st.get(key)
        return v if isinstance(v, dict) else {}
    price, fin, about, sh, week = part("price"), part("financials"), part("about"), part("shareholding"), part("week52")
    raw_growth = fin.get("growth")
    growth: dict[str, Any] = raw_growth if isinstance(raw_growth, dict) else {}
    n = st.get("industry_pe_n")
    summary = about.get("summary")
    out = _scrub_tree({
        "day": {"open": _num(price.get("open")), "low": _num(price.get("day_low")), "high": _num(price.get("day_high")),
                "volume": _num(price.get("volume"))},
        "week52": {"low": _num(week.get("low")), "high": _num(week.get("high"))},
        "circuit": _plain(part("circuit")),
        "fundamentals": _plain(part("fundamentals")),
        "industry_pe_n": n if isinstance(n, int) and not isinstance(n, bool) else None,
        "financials": {"quarterly": _rows(fin.get("quarterly"), 8), "yearly": _rows(fin.get("yearly"), 8),
                       "growth": {k: _plain(growth.get(k)) for k in ("revenue", "profit")}},
        "about": {"summary": None, "sector": _text(about.get("sector"), 80),
                  "industry": _text(about.get("industry"), 80), "nse_industry": _text(about.get("nse_industry"), 80)},
        "shareholding": {"state": _text(sh.get("state"), 20), "quarters": _rows(sh.get("quarters"), 5)},
        "technicals": _plain(part("technicals")),
        "source": _text(st.get("source"), 60),
    })
    # the business description is long: cleaned like every text, but allowed its length
    out["about"]["summary"] = _clean_text(summary, limit=2000) if isinstance(summary, str) and summary.strip() else None
    return out


class Views:
    """``app`` is the dashboard's ``ui.App`` (built with ``dotenv=None``) or a stand-in with the same read methods.
    ``dotenv`` is the path of the real ``.env``: it is only read, and only for the two saved flags of the badge.

    ``write_all`` and a look-up (``write_stock`` from another thread) may run at the same time. Either can take minutes when
    the free sources hang (NSE timeouts run to 120 s), so the bridge runs them on a worker thread and never on the path that
    answers Stop. A file written by a look-up during a pass is not pruned by that pass."""

    FILES = {"mode": app_feed.MODE_FILE, "offers": app_feed.OFFERS_FILE, "ideas": app_feed.IDEAS_FILE,
             "practice": app_feed.PRACTICE_FILE, "system": app_feed.SYSTEM_FILE, "companies": app_feed.COMPANIES_FILE,
             "replays": app_feed.REPLAYS_FILE, "days": app_feed.DAYS_FILE, "outlook": app_feed.OUTLOOK_FILE}

    def __init__(self, settings: Any, app: Any, *, clock: Callable[[], datetime], dotenv: Path | None = None):
        self.settings = settings
        self.app = app
        self.clock = clock
        self.dotenv = Path(dotenv) if dotenv is not None else None
        self.settings_changed = False   # set by the bridge when .env changed under it: the mode is then not known
        self._looked_up: dict[str, datetime] = {}   # share -> when a look-up request had its file written
        self._companies_tried: datetime | None = None   # when the last company-list fetch came back empty
        self._lock = threading.Lock()   # guards _looked_up (and so what a pass prunes); never held while a source is read
        self._tl = threading.local()    # per thread: whether it runs a pass, and that pass's offers (api_state)
        self._mode_lock = threading.Lock()   # one writer of mode.json at a time, each reading the kill switch inside the lock
        self._ann: dict[str, tuple[datetime, list[dict[str, Any]]]] = {}   # share -> (when read, its announcements)
        self._memo: dict[str, tuple[datetime, Any]] = {}   # a slow read -> (when, its answer): see _cached
        self._reading: set[str] = set()   # slow reads running on their own thread right now
        self._news_notes: dict[str, tuple[datetime, dict[str, Any] | None]] = {}   # outlook news: share -> (read at, note)
        self._context: Any | None = None  # the market-regime reader, built on first use
        self._spawn: Callable[[Callable[[], None]], None] = lambda fn: threading.Thread(target=fn, daemon=True).start()

    # -- helpers --------------------------------------------------------------------------------------------------
    def _app_dir(self) -> Path:
        return app_feed.app_dir(self.settings.state_dir)

    def _as_of(self, now: datetime | None) -> str:
        return (now or self.clock()).astimezone(IST).isoformat(timespec="seconds")

    def _put(self, name: str, doc: dict[str, Any]) -> None:
        app_feed._write_private(self._app_dir() / name, app_feed._finite(doc))

    def _stocks_dir(self, *, create: bool) -> Path | None:
        """``state/app/stocks``, owner-only. Raises OSError when it is a link or not a folder; None when absent and not asked for."""
        folder = self._app_dir() / app_feed.STOCKS_DIR
        try:
            st = os.lstat(folder)
        except FileNotFoundError:
            if not create:
                return None
            self._app_dir().mkdir(mode=0o700, parents=True, exist_ok=True)
            try:
                folder.mkdir(mode=0o700)
            except FileExistsError:
                pass
            st = os.lstat(folder)
        if not stat.S_ISDIR(st.st_mode):
            raise NotADirectoryError("stocks is not a plain folder")
        if create and os.name != "nt":
            os.chmod(folder, 0o700)
        return folder

    def _paper_file(self) -> dict[str, Any]:
        """The practice account's own file, read as it is (nothing is built, nothing is written). {} when there is none;
        raises ValueError when it is not a JSON object."""
        try:
            data = json.loads((Path(self.settings.state_dir) / "paper_broker.json").read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}
        if not isinstance(data, dict):
            raise ValueError("the practice file is not an object")
        return data

    def _paper_positions(self) -> dict[str, Any]:
        """The practice positions, or {} when the file is missing, unreadable or the wrong shape (a share file must not depend on it)."""
        try:
            pos = self._paper_file().get("positions")
        except (OSError, ValueError):
            return {}
        return pos if isinstance(pos, dict) else {}

    def _state(self) -> State:
        return State(Path(self.settings.state_dir) / "state.json")

    # -- mode -----------------------------------------------------------------------------------------------------
    def write_mode(self, now: datetime | None = None) -> dict[str, Any]:
        """Writes ``mode.json``. The kill switch is read and the file written under one lock, so a write that started
        before a Stop (and read "not halted") can never land after the write that says "stopped"."""
        with self._mode_lock:
            return self._write_mode(now)

    def _write_mode(self, now: datetime | None) -> dict[str, Any]:
        as_of = self._as_of(now)
        error: str | None = None
        try:
            halt = killswitch.status(self.settings.state_dir)   # first: a stopped engine says STOPPED whatever else fails
            if self.settings_changed and not isinstance(halt, dict):
                changed: dict[str, Any] = {"as_of": as_of, "badge": "unknown", "text": SETTINGS_CHANGED_TEXT, "halted": None,
                                           "can_approve": False, "dry_run": False}
                self._put(app_feed.MODE_FILE, changed)
                return changed
            try:
                if self.dotenv is None:
                    raise FileNotFoundError("no .env path given")
                real, auto = persisted_flags(decode_dotenv(self.dotenv.read_bytes()))
                approvals = live_approval.effective_mode(self.settings)
            except _FAILURES as e:
                if not isinstance(halt, dict):
                    raise
                real, auto, approvals, error = False, False, None, _scrub(e)
            badge = mode_badge(auto_trade=auto, real_orders=real, approvals=approvals, halt=halt)
            stopped = badge["badge"] == "stopped"
            doc: dict[str, Any] = {
                "as_of": as_of, **badge,
                "halted": {"at": halt.get("at"), "by": halt.get("by")} if stopped and isinstance(halt, dict) else None,
                "can_approve": badge["badge"] in ("approve", "dry"),
                "dry_run": badge["badge"] == "dry"}
            if error:
                doc["error"] = error
        except _FAILURES as e:   # never a calm badge when the engine could not be read
            doc = {"as_of": as_of, "badge": "unknown", "text": UNKNOWN_TEXT, "halted": None, "can_approve": False,
                   "dry_run": False, "error": _scrub(e)}
        self._put(app_feed.MODE_FILE, doc)
        return doc

    # -- offers ---------------------------------------------------------------------------------------------------
    def write_offers(self, now: datetime | None = None) -> dict[str, Any]:
        state = live_approval.api_state(self.settings)   # files and the free price source only; never a Groww client
        self._tl.offers = state if isinstance(state, dict) else {"on": False}
        offers = self._tl.offers
        on = offers.get("on") is True
        doc: dict[str, Any] = {
            "as_of": self._as_of(now), "on": on,
            "mode": _text(offers.get("mode")) if on else None,
            "budget": _plain(offers.get("budget")) if on else None,
            "remaining": _num(offers.get("remaining")) if on else None,
            "open": [_public_offer(o) for o in offers.get("open") or []] if on else [],
            "recent": [_public_offer(o) for o in offers.get("recent") or []] if on else []}
        if isinstance(offers.get("approvals_error"), str) and offers["approvals_error"]:   # only when a money file is damaged
            doc["approvals_error"] = _text(offers["approvals_error"])
        if isinstance(offers.get("buys_off"), str) and offers["buys_off"]:   # only while a budget or day-brake file is damaged
            doc["buys_off"] = _text(offers["buys_off"])
        self._put(app_feed.OFFERS_FILE, doc)
        return doc

    def _offer_state(self) -> dict[str, Any]:
        """This pass's offers, or (for a look-up outside a pass) a fresh read; {} when they cannot be read."""
        if getattr(self._tl, "offers", None) is None:
            try:
                state = live_approval.api_state(self.settings)
            except _FAILURES:
                return {}
            self._tl.offers = state if isinstance(state, dict) else {}
        return self._tl.offers if self._tl.offers.get("on") is True else {}

    def _all_offers(self) -> list[dict[str, Any]]:
        state = self._offer_state()
        return [o for o in (state.get("open") or []) + (state.get("recent") or []) if isinstance(o, dict)]

    def _order_state(self, rec: dict[str, Any]) -> str | None:
        """The status of the newest offer for this share and side made since the recommendation, else None."""
        symbol, side, at = str(rec.get("ticker") or "").upper(), rec.get("action"), _parse_time(rec.get("at"))
        best: tuple[str, str] | None = None
        for o in self._all_offers():
            created = o.get("created_at")
            if str(o.get("symbol") or "").upper() != symbol or o.get("side") != side or not isinstance(created, str):
                continue
            made = _parse_time(created)
            if at is not None and made is not None and made < at:
                continue
            if isinstance(o.get("status"), str) and (best is None or created > best[0]):
                best = (created, o["status"])
        return best[1] if best else None

    # -- ideas ----------------------------------------------------------------------------------------------------
    def _deal_row(self, trade: Any, seen: Any) -> dict[str, Any]:
        d = trade.to_dict()
        d.pop("raw", None)
        d["status"] = "new" if trade.key not in seen else "analysed"
        d["client_type"] = classify_client(trade.investor, trade.source)
        d["who"] = followed_names(trade.investor, self.settings.investors)
        return d

    def _brief(self) -> dict[str, Any] | None:
        """What the digest scheduler kept from the last daily emails, cleaned like every text the phone sees: the written
        summary with which email it topped and who wrote it, and the rule-made parts of the emails' data (the morning's
        market mood, screen ideas and holdings to watch; the evening's news on your holdings). None when there is
        nothing. Read-only."""
        try:
            raw = json.loads((Path(self.settings.state_dir) / app_feed.BRIEF_FILE).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        if not isinstance(raw, dict):
            return None
        summary, kind = raw.get("summary"), raw.get("kind")
        has_summary = isinstance(summary, str) and bool(summary.strip())
        out: dict[str, Any] = {"kind": kind if kind in ("morning", "evening") else None, "day": _text(raw.get("day"), 10),
                               "writer": _text(raw.get("writer"), 20),
                               "summary": _clean_text(str(summary), limit=1200) if has_summary else None}
        for name in ("morning", "evening"):
            part = raw.get(f"{name}_data")
            if isinstance(part, dict) and part:
                out[name] = _scrub_tree(part)
        return out if has_summary or "morning" in out or "evening" in out else None

    def _cached(self, key: str, ttl_s: float, now: datetime | None, read: Callable[[], Any], *, background: bool = False) -> Any:
        """``read()``, asked for at most every ``ttl_s`` however often a pass runs. A failed read keeps the last answer
        (None before the first), so one slow or broken source never empties the phone's page. With ``background`` a
        read that can take many seconds runs on its own thread and the pass gets the last answer meanwhile, so it
        never holds up the views the phone approves orders from."""
        when = now or self.clock()
        with self._lock:
            hit = self._memo.get(key)
            if hit is not None and 0 <= (when - hit[0]).total_seconds() < ttl_s:
                return hit[1]
            if background:
                if key in self._reading:
                    return hit[1] if hit is not None else None
                self._reading.add(key)

        def run() -> Any:
            try:
                value = read()
            except _FAILURES as e:
                log.warning("%s for the phone unavailable (%s)", key, type(e).__name__)
                return hit[1] if hit is not None else None
            finally:
                with self._lock:
                    self._reading.discard(key)
            with self._lock:
                self._memo[key] = (when, value)
            return value
        if not background:
            return run()
        self._spawn(run)
        with self._lock:   # a read that finished at once (the tests' own spawn) is already here
            hit = self._memo.get(key)
        return hit[1] if hit is not None else None

    def _mood(self) -> dict[str, Any] | None:
        """The market mood right now, by the same rules as the morning email's (digest._mood): the regime from index
        prices, and whether those rules pause new buys. Prices only; no model writes any of it."""
        if self._context is None:
            ctx = getattr(self.app, "context", None)
            if ctx is None:
                from .price_archive import archive_for
                from .prices import YahooPrices
                from .regime import GlobalContext
                ctx = GlobalContext(YahooPrices(suffix="", cache_dir=Path(self.settings.state_dir) / "cache", cache_ttl=900,
                                                archive=archive_for(self.settings)))
            self._context = ctx
        r = self._context.fetch()
        if not isinstance(r, dict) or not r.get("regime"):
            return None
        nifty = (r.get("markets") or {}).get("nifty50") or {}
        below, down = nifty.get("above_200dma") is False, r.get("trend") == "down"
        risk_off = r.get("regime") == "risk_off"
        why = [w for on, w in ((risk_off, "the market regime is risk-off"), (below, "Nifty is below its 200-day average"),
                               (down, "Nifty is in a downtrend")) if on]
        return _scrub_tree({"read_at": self._as_of(None), "regime": _text(r.get("regime"), 20), "score": r.get("score"), "trend": _text(r.get("trend"), 20),
                            "summary": _clean_text(r.get("summary") or "", limit=500), "no_new_buys": bool(risk_off or below or down),
                            "why": why, "nifty": {"last": _num(nifty.get("last")), "ret_1d": _num(nifty.get("ret_1d")),
                                                  "above_200dma": nifty.get("above_200dma")}})

    def _news(self) -> dict[str, Any] | None:
        """Today's tagged headlines on the shares you hold, from the dashboard's own news reader (saved holdings, public
        feeds, the tags the alerts already made). No link is passed on: the phone shows the headline and its source."""
        got = self.app.news_today("portfolio", None, "phone-feed")
        if not isinstance(got, dict):
            return None
        keep = ("symbol", "name", "title", "source", "time_ist", "published")
        rows = [{**{k: r.get(k) for k in keep}, "sentiment": r.get("tag")} for r in (got.get("items") or [])[:20]
                if isinstance(r, dict)]
        for r in rows:   # some publishers are named by their address, which the scrubber blanks: no name is better than "[host]"
            if "[" in str(_scrub_tree(r["source"])):
                r["source"] = None
        return _scrub_tree({"items": rows, "note": got.get("note"), "as_of": got.get("as_of"), "read_at": self._as_of(None)})

    def _returns(self) -> dict[str, Any] | None:
        """What the imported Groww reports say, as the dashboard works it out: the yearly return (XIRR) beside index funds given
        the same money, realised profit, charges and dividends. Totals and company names only: no trade, date of one or
        account detail is passed on. None until a report is imported. The reports themselves are imported on the dashboard."""
        got = self.app.groww_reports()
        if not isinstance(got, dict) or not (got.get("pnl") or got.get("dividends")):
            return None
        pnl, div, ret = (got.get(k) if isinstance(got.get(k), dict) else None for k in ("pnl", "dividends", "returns"))
        out: dict[str, Any] = {"pnl": None, "dividends": None, "xirr": None, "skipped": got.get("skipped") or []}
        if pnl:
            out["pnl"] = {k: pnl.get(k) for k in ("from", "to", "realised", "unrealised", "charges_total", "charges", "split", "held_cost",
                                                  "held_value", "imported_at", "first_buy", "gaps", "sales_missing_before")}
        if div:
            out["dividends"] = {k: div.get(k) for k in ("total", "count", "from", "to", "quarters", "stocks", "imported_at")}
            out["dividends"]["by_stock"] = [{k: s.get(k) for k in ("company", "amount", "count")} for s in div.get("by_stock") or []]
        if ret and ret.get("available"):
            out["xirr"] = {k: ret.get(k) for k in ("xirr", "from", "to", "days", "dividends", "with_dividends")}
            out["xirr"]["benchmarks"] = [{k: b.get(k) for k in ("label", "xirr", "gap")} for b in ret.get("benchmarks") or []]
        return _scrub_tree(out)

    def _analysis(self) -> dict[str, Any] | None:
        """Your holdings by asset class, market-cap size and sector: the dashboard's own grouping, over the holdings the
        engine last saved for the phone (never a Groww call). The lists of which share is which come from NSE."""
        from .portfolio_analysis import analyse
        feed = app_feed.load_feed(self.settings.state_dir) or {}
        rows = []
        for h in feed.get("holdings") or []:
            if not isinstance(h, dict) or not h.get("symbol"):
                continue
            qty, avg = _num(h.get("qty")), _num(h.get("avg_price"))
            rows.append({"symbol": str(h["symbol"]), "kind": h.get("kind"), "value": _num(h.get("value")),
                         "invested": qty * avg if qty is not None and avg is not None else None})
        if not rows:
            return None
        sectors = (self.app.portfolio_sectors() or {}).get("sectors") or {}
        got = analyse(rows, caps=self.app._cap_classes(), sectors=sectors if isinstance(sectors, dict) else {})
        keep = ("name", "count", "current", "invested", "share_current", "share_invested")
        return _scrub_tree({**{k: [{f: r.get(f) for f in keep} for r in got.get(k) or []][:20] for k in ("asset", "cap", "sector")},
                            "caps_known": bool(got.get("caps_known")), "sectors_known": bool(got.get("sectors_known"))})

    def _nifty(self) -> list[dict[str, Any]] | None:
        """NIFTY 50's daily closes for the last year, for the phone to draw beside the portfolio's value."""
        bars = self.app.prices.history_ohlc("^NSEI", "1y")
        out = [{"date": str(b.get("date"))[:10], "close": round(c, 2)} for b in bars if isinstance(b, dict)
               for c in [_num(b.get("close"))] if c is not None and c > 0]
        return out[-260:] or None

    def _stops(self) -> list[dict[str, Any]]:
        """The stop-losses the engine last recorded at Groww (state.json), as it saved them. Read-only: the phone can look
        at a stop, never set, move or cancel one."""
        gtt = self._state().data.get("gtt_stops")
        return [{"symbol": str(sym)[:20], "qty": _num(r.get("qty")), "trigger": _num(r.get("trigger")),
                 "status": _text(r.get("status"), 40)}
                for sym, r in sorted((gtt if isinstance(gtt, dict) else {}).items()) if isinstance(r, dict)][:50]

    def _track_record(self) -> dict[str, Any] | None:
        """How Claude's past calls did against their index fund: the dashboard's own scorecard, as its summary only."""
        got = self.app.scorecard()
        s = got.get("summary") if isinstance(got, dict) else None
        if not isinstance(s, dict):
            return None
        raw_by = s.get("by_action")
        by: dict[str, Any] = raw_by if isinstance(raw_by, dict) else {}
        return _scrub_tree({"recommendations": s.get("recommendations"), "pending": s.get("pending"),
                            "benchmark": _text(s.get("benchmark"), 40), "horizons": s.get("horizons"),
                            "by_action": {str(a): {str(h): _plain(v) for h, v in hs.items()} for a, hs in by.items()
                                          if isinstance(hs, dict)}})

    def write_ideas(self, now: datetime | None = None) -> dict[str, Any]:
        st = self._state()
        seen = st.data.get("seen") or {}
        recs = [(i, r) for i, r in enumerate(st.data.get("recommendations") or []) if isinstance(r, dict)]
        rows = [{"index": i, "symbol": str(r.get("ticker") or ""), "action": _text(r.get("action"), 20),
                 "summary": _text(r.get("headline")), "at": _text(r.get("at"), 40), "checks": _checks(r.get("checks")),
                 "order_state": self._order_state(r), "dismissed": r.get("dismissed") is True}
                for i, r in reversed(recs[-MAX_RECS:])]
        deals = [self._deal_row(t, seen) for t in list(self.app.deals())[:MAX_DEALS]]
        regular = [d for d in deals if d["source"] != "insider"]
        doc = {"as_of": self._as_of(now), "recommendations": rows, "deals": regular,
               "insider": [d for d in deals if d["source"] == "insider"],
               "funds": [d for d in regular if d["client_type"] == INSTITUTION], "brief": self._brief(),
               "analysis": self._cached("analysis", SLOW_TTL_S, now, self._analysis, background=True),
               "nifty": self._cached("nifty", SLOW_TTL_S, now, self._nifty, background=True),
               "track_record": self._cached("track record", RECORD_TTL_S, now, self._track_record, background=True),
               "mood": self._cached("mood", MOOD_TTL_S, now, self._mood, background=True),
               "news": self._cached("news", NEWS_TTL_S, now, self._news, background=True),
               "returns": self._cached("returns", SLOW_TTL_S, now, self._returns, background=True)}
        try:
            doc["stops"] = self._stops()
        except _FAILURES:
            doc["stops"] = []
        self._put(app_feed.IDEAS_FILE, doc)
        return doc

    # -- practice -------------------------------------------------------------------------------------------------
    def write_practice(self, now: datetime | None = None) -> dict[str, Any]:
        d = self._paper_file()
        start = _num(d.get("starting_cash")) if d else None
        start = start if start is not None else float(self.settings.paper_starting_cash)
        cash = _num(d.get("cash")) if d else None
        cash = cash if cash is not None else start
        prices: dict[str, Any] = d["prices"] if isinstance(d.get("prices"), dict) else {}
        positions, total = [], cash
        nse_day, nse = self._nse_closes()
        stored = from_nse = unpriced = False
        if not isinstance(d.get("positions") or {}, dict):
            raise ValueError("the practice positions are not an object")
        for symbol, p in sorted((d.get("positions") or {}).items()):
            if not isinstance(p, dict):
                continue
            qty, avg = _num(p.get("qty")), _num(p.get("avg_entry_price"))
            if qty is None or avg is None:
                continue
            price = _num(prices.get(symbol))
            if price is not None:
                stored = True
            else:   # the engine keeps a price only for what it last looked at: then NSE's last close, or none at all
                bar = nse.get(symbol)
                price = _num(bar[3]) if isinstance(bar, list) and len(bar) > 3 else None
                from_nse, unpriced = from_nse or price is not None, unpriced or price is None
            total += qty * (price or 0)
            stop = _plain(p.get("stop")) if isinstance(p.get("stop"), dict) else None
            positions.append({"symbol": symbol, "qty": p["qty"], "avg_price": avg, "price": price,
                              "value": round(qty * price, 2) if price is not None else None,
                              "pl": round((price - avg) * qty, 2) if price is not None else None,
                              "pl_pct": round(price / avg - 1, 4) if avg and price is not None else None, "stop": stop})
        orders = [{"symbol": o.get("symbol"), "side": o.get("side"), "qty": o.get("qty"), "price": o.get("filled_avg_price"),
                   "at": o.get("filled_at"), "status": o.get("status")}
                  for o in reversed(d.get("orders") or []) if isinstance(o, dict)][:20]
        doc = {"as_of": self._as_of(now), "started": bool(d), "since": _text(d.get("created_at"), 40),
               "cash": round(cash, 2), "starting_cash": round(start, 2),
               "value": None if unpriced else round(total, 2), "pl": None if unpriced else round(total - start, 2),
               "pl_pct": round(total / start - 1, 4) if start and not unpriced else None,
               "fees_paid": _num(d.get("fees_paid")), "positions": positions, "waiting": self._practice_waiting(),
               "orders": [{k: (v if v is None or isinstance(v, _SCALARS) else None) for k, v in o.items()} for o in orders],
               "priced_at": min((t for t in (self._file_time(d) if stored or not from_nse else None,   # the older one
                                            f"{nse_day}T15:30:00+05:30" if from_nse else None) if t), default=None),
               "equity": self._practice_days(), "accounts": _scrub_tree(self.app.paper_accounts())}
        self._put(app_feed.PRACTICE_FILE, doc)
        return doc

    def _practice_waiting(self) -> list[dict[str, Any]]:
        """Practice orders still waiting for their price (practice_limits), oldest first."""
        from .practice_limits import LimitBook
        return [{**_plain({k: o.get(k) for k in ("id", "symbol", "side", "qty", "limit", "placed_at", "validity")}),
                 "stop": _plain(o.get("stop")) or None}
                for o in LimitBook(self.settings.state_dir).orders() if o.get("status") == "open"]

    def _practice_days(self) -> list[dict[str, Any]]:
        """The practice account's value at the end of each day the engine recorded it, oldest first (the last 400)."""
        days: dict[str, float] = {}
        try:
            points = self._state().data.get("practice_equity") or []
        except _FAILURES:
            return []
        for p in points:
            at, value = (p.get("at"), _num(p.get("equity"))) if isinstance(p, dict) else (None, None)
            if isinstance(at, str) and len(at) >= 10 and value is not None:
                days[at[:10]] = value   # the day's last point
        return [{"date": d, "value": v} for d, v in sorted(days.items())][-400:]

    def _nse_closes(self) -> tuple[str, dict[str, Any]]:
        """(day, {symbol: [open, high, low, close, volume]}) of the newest NSE daily file on disk, or ("", {})."""
        for path in sorted((Path(self.settings.state_dir) / "cache" / "nse_bhav").glob("????-??-??.json"), reverse=True)[:3]:
            try:
                book = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if isinstance(book, dict) and book:
                return path.stem, book
        return "", {}

    def _file_time(self, d: dict[str, Any]) -> str | None:
        """When the stored prices were last saved: the practice file's own modification time (IST), None without a file."""
        if not d:
            return None
        try:
            mtime = os.stat(Path(self.settings.state_dir) / "paper_broker.json").st_mtime
        except OSError:
            return None
        return datetime.fromtimestamp(mtime, IST).isoformat(timespec="seconds")

    # -- system ---------------------------------------------------------------------------------------------------
    def write_system(self, now: datetime | None = None) -> dict[str, Any]:
        doc = {"as_of": self._as_of(now),
               "health": _scrub_tree(self.app.health()),
               "orders": _scrub_tree([_plain(o) for o in list(self.app.orders(MAX_ORDERS))[:MAX_ORDERS]])}
        self._put(app_feed.SYSTEM_FILE, doc)
        return doc

    # -- companies ------------------------------------------------------------------------------------------------
    def write_days(self, now: datetime | None = None) -> None:
        """The dashboard's saved value and money invested per trading day, for the phone's portfolio graph."""
        self._put(app_feed.DAYS_FILE, {"as_of": self._as_of(now), "days": equity_history.read_days(self.settings.state_dir)})

    def write_outlook(self, now: datetime | None = None) -> None:
        """The 3-month outlook lists (``outlook``), worked out once a day behind the pass. Off without APP_OUTLOOK. NSE is
        asked at most once an hour, after a failure too."""
        if not getattr(self.settings, "app_outlook", False):
            self._put(app_feed.OUTLOOK_FILE, {"as_of": self._as_of(now), "off": True})
            return
        from . import outlook
        when = now or self.clock()
        with self._lock:
            hit = self._memo.get("outlook")

        def read() -> dict[str, Any]:
            last = hit[1] if hit and isinstance(hit[1], dict) and hit[1].get("groups") else None
            try:
                return outlook.build(Path(self.settings.state_dir), when, last=last)
            except _FAILURES as e:   # kept as the answer, so NSE is asked again in an hour and not on every pass
                log.warning("outlook for the phone unavailable (%s)", type(e).__name__)
                return last or {"failed": type(e).__name__}
        got = self._cached("outlook", OUTLOOK_EVERY_S, now, read, background=True)
        if not isinstance(got, dict) or not got.get("groups"):
            self._put(app_feed.OUTLOOK_FILE, {"as_of": self._as_of(now), "pending": True})
            return
        held = self.app._held_symbols()
        names = self.app.names._nse_names() if self.app.names is not None else {}
        # the week's headlines on the shares the phone shows first, as the news reader's own tagger labelled them
        first = [(r["symbol"], names.get(r["symbol"]) or "") for d in got["groups"].values() for side in ("better", "worse")
                 for r in d[side][:OUTLOOK_NEWS_SHARES]]
        news = self._outlook_news(first, when)

        def row(r: dict[str, Any], side: str) -> dict[str, Any]:
            n = news.get(r["symbol"])
            good, bad = (n["good"], n["bad"]) if n else (0, 0)
            against = bad >= 2 and bad > good if side == "better" else good >= 2 and good > bad
            return {**r, "name": names.get(r["symbol"]) or "", "held": r["symbol"] in held or None, "news": n,
                    "news_against": against or None}
        groups = {g: {**d, **{side: [row(r, side) for r in d[side]] for side in ("better", "worse")}}
                  for g, d in got["groups"].items()}
        self._put(app_feed.OUTLOOK_FILE, _scrub_tree({**got, "groups": groups, "as_of": self._as_of(now)}))

    def _outlook_news(self, wanted: list[tuple[str, str]], now: datetime) -> dict[str, dict[str, Any]]:
        """{symbol: {good, bad, latest, latest_tone}} from the last 7 days' headlines on ``wanted`` shares. A share with
        no dated headline in those days is left out.

        Read behind the pass, in rounds: each round fetches and labels one share after another, here on this round's own
        thread, until its time budget is spent; the shares it did not reach come first in the next round, and a share
        read less than OUTLOOK_NEWS_FRESH_S ago is not read again. A share whose news could not be read at all (errors
        and no headline) keeps the note it had and does not count as read. (The news reader's own background labelling runs one
        job at a time for the whole process, so asking it for many shares at once would label about one.)

        Only the local model labels here (``news.local_tagger``), or nothing does and the saved labels are read: Claude
        is never called from this, whatever NEWS_TAGGER says."""
        svc = getattr(self.app, "news", None)
        if svc is None or not wanted:
            return {}

        def read() -> dict[str, dict[str, Any]]:
            from .news import local_tagger, news_for
            tagger = local_tagger(self.settings, getattr(svc, "session", None))
            with self._lock:
                notes = {s: v for s, v in self._news_notes.items() if s in {w[0] for w in wanted}}
            started = time.monotonic()
            for sym, name in sorted(wanted, key=lambda w: notes[w[0]][0].timestamp() if w[0] in notes else 0.0):
                hit = notes.get(sym)
                if hit is not None and 0 <= (now - hit[0]).total_seconds() < OUTLOOK_NEWS_FRESH_S:
                    continue
                if time.monotonic() - started > OUTLOOK_NEWS_BUDGET_S:
                    break   # the rest come first next round
                got = news_for(sym, name or None, svc.feed, tagger, svc.log)   # never raises
                items = got.get("items") or []
                if not items and got.get("errors"):
                    continue   # the news source is down, not quiet: the note it had stays, and it is tried again next round
                good = bad = 0
                latest: tuple[datetime, str, Any] | None = None
                for it in items:
                    try:
                        at = datetime.fromisoformat(str(it.get("published")))
                    except ValueError:
                        continue
                    at = at if at.tzinfo else at.replace(tzinfo=IST)
                    if not timedelta(0) <= now - at <= timedelta(days=7):
                        continue
                    tone = it.get("sentiment")
                    good, bad = good + (tone == "positive"), bad + (tone == "negative")
                    if latest is None or at > latest[0]:
                        latest = (at, str(it.get("title") or "")[:160], tone if tone in ("positive", "negative") else "neutral")
                notes[sym] = (now, None if latest is None else
                              {"good": good, "bad": bad, "latest": latest[1], "latest_tone": latest[2]})
            with self._lock:
                self._news_notes = notes
            return {s: n for s, (_, n) in notes.items() if n is not None}
        got = self._cached("outlook_news", OUTLOOK_NEWS_ROUND_S, now, read, background=True)
        return got if isinstance(got, dict) else {}

    def write_companies(self, now: datetime | None = None) -> int:
        names = self.app.names
        when = now or self.clock()
        last = self._companies_tried
        if names is not None and getattr(names, "_nse", None) == {} and (last is None or when - last >= COMPANIES_RETRY):
            names._nse = None   # an earlier failed fetch must not disable the list until a restart: ask again (rarely)
        fetching = names is not None and getattr(names, "_nse", None) is None
        table = names._nse_names() if names is not None else {}   # NSE's list of companies, kept on disk for most of a day
        if fetching and not table:
            self._companies_tried = when
        rows = sorted(({"symbol": s, "name": n} for s, n in table.items()
                       if isinstance(s, str) and isinstance(n, str) and s and n), key=lambda r: r["symbol"])
        if not rows:
            raise LookupError("no company list")
        self._put(app_feed.COMPANIES_FILE, {"as_of": self._as_of(now), "companies": rows})
        return len(rows)

    # -- one share ------------------------------------------------------------------------------------------------
    def _candles(self, code: str) -> dict[str, list[dict[str, Any]]]:
        def rows_of(get: Any, when: str = "date", size: int = 10) -> list[dict[str, Any]]:
            try:
                bars = get()
            except _FAILURES:
                bars = []
            rows = []
            for b in bars if isinstance(bars, list) else []:
                if not isinstance(b, dict):
                    continue
                o, h, lo, c, v = (_num(b.get(k)) for k in ("open", "high", "low", "close", "volume"))
                if c is None or o is None or h is None or lo is None:
                    continue
                rows.append({"d": str(b.get(when))[:size], "o": round(o, 2), "h": round(h, 2), "l": round(lo, 2),
                             "c": round(c, 2), "v": v})
            return rows
        prices = self.app.prices
        rows = rows_of(lambda: prices.history_ohlc(code, "1y"))
        # the last session in 5-minute bars ("2026-12-24T09:15", India time); delayed like every free price here
        day = rows_of(lambda: prices.history_intraday(code, "5m", "1d"), "ts", 16)
        day = [r for r in day if r["d"][:10] == day[-1]["d"][:10]]
        months: dict[str, dict[str, Any]] = {}   # every year there is, one bar a month: a day's bars would be megabytes
        for r in rows_of(lambda: prices.history_ohlc(code, "max", ttl=86400.0)):
            m = months.get(r["d"][:7])
            if m is None:
                months[r["d"][:7]] = dict(r)
            else:
                m.update(d=r["d"], h=max(m["h"], r["h"]), l=min(m["l"], r["l"]), c=r["c"],
                         v=None if m["v"] is None or r["v"] is None else m["v"] + r["v"])
        return {"1d": day, "1w": rows[-5:], "1m": rows[-22:], "1y": rows[-252:], "max": list(months.values())}

    def _holding(self, code: str) -> dict[str, Any] | None:
        snap = load_groww_snapshot(self.settings)   # the saved holdings file: no login, no call
        for h in (snap or {}).get("holdings", []):
            if str(h.get("symbol")).upper() == code:
                return {"qty": h["qty"], "avg_price": h["avg_price"], "source": "saved", "saved_at": snap["saved_at"] if snap else None}
        p = self._paper_positions().get(code)
        if isinstance(p, dict) and _num(p.get("qty")) is not None and _num(p.get("avg_entry_price")) is not None:
            return {"qty": p["qty"], "avg_price": p["avg_entry_price"], "source": "practice", "saved_at": None}
        return None

    def _claude(self, code: str) -> dict[str, Any] | None:
        try:
            recs = self._state().data.get("recommendations") or []
        except (OSError, ValueError):
            return None
        for r in reversed(recs):
            if isinstance(r, dict) and str(r.get("ticker") or "").upper() == code:
                return {"action": _text(r.get("action"), 20), "summary": _text(r.get("headline")),
                        "confidence": _text(r.get("confidence"), 20), "at": _text(r.get("at"), 40)}
        return None

    def _deals_for(self, code: str) -> list[dict[str, Any]]:
        try:
            seen = self._state().data.get("seen") or {}
            return [self._deal_row(t, seen) for t in self.app.deals() if str(t.ticker).upper() == code][:20]
        except _FAILURES:
            return []

    def _momentum(self, code: str) -> dict[str, Any] | None:
        """The engine's own momentum figures and verdict (strong / neutral / weak) for the share, or None."""
        try:
            m = self.app.momentum.stats(code)
        except _FAILURES:
            return None
        if not isinstance(m, dict) or m.get("error"):
            return None
        above = m.get("above_200dma")
        return {**{k: _num(m.get(k)) for k in ("ret_1m", "ret_3m", "ret_6m", "ret_12m", "ret_12_1", "ma200",
                                                "pct_from_52w_high")},
                "above_200dma": above if isinstance(above, bool) else None, "verdict": _text(m.get("verdict"), 20),
                "as_of": _text(str(m.get("as_of") or "")[:10], 10) or None}

    def _dividends(self, code: str) -> list[dict[str, Any]] | None:
        """The last dividends per share by ex-date, newest first (the free price source's, so adjusted for later splits
        and bonuses). An empty list is "none in ten years"; None is "could not be read"."""
        try:
            got = self.app.prices.dividends(code, "10y")
        except _FAILURES:
            return None
        rows: list[dict[str, Any]] = []
        for d in got if isinstance(got, list) else []:
            day, amount = (str(d.get("date"))[:10], _num(d.get("amount"))) if isinstance(d, dict) else ("", None)
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", day) and amount is not None and amount > 0:
                rows.append({"date": day, "amount": round(amount, 4)})
        return sorted(rows, key=lambda r: str(r["date"]), reverse=True)[:12]

    def _announcements(self, code: str, now: datetime | None) -> list[dict[str, Any]]:
        """The share's latest exchange announcements (when, kind, text; no file link), read at most every
        ANNOUNCEMENTS_TTL_S. A failed read keeps what was read before. A pass over many shares never waits for the
        exchange: it takes what ``_refresh_announcements`` has read; a look-up of one share reads it here."""
        when = now or self.clock()
        if getattr(self._tl, "in_pass", False):
            with self._lock:
                known = self._ann.get(code)
            return known[1] if known is not None else []
        return self._read_announcements(code, when)

    def _refresh_announcements(self, codes: list[str], when: datetime) -> None:
        """Reads the shares' announcements one after another on one thread of their own; one run at a time."""
        with self._lock:
            if "announcements" in self._reading:
                return
            self._reading.add("announcements")

        def run() -> None:
            try:
                for code in codes:
                    self._read_announcements(code, when)
            finally:
                with self._lock:
                    self._reading.discard("announcements")
        self._spawn(run)

    def _read_announcements(self, code: str, when: datetime) -> list[dict[str, Any]]:
        with self._lock:
            hit = self._ann.get(code)
        if hit is not None and 0 <= (when - hit[0]).total_seconds() < ANNOUNCEMENTS_TTL_S:
            return hit[1]
        try:
            got = self.app.announcements(code)
            raw = got.get("announcements") if isinstance(got, dict) else None
            rows = [{"at": _text(r.get("at"), 40), "category": _clean_text(_text(r.get("category"), 120) or ""),
                     "text": _clean_text(_text(r.get("text"), 600) or "", limit=600)}
                    for r in (raw if isinstance(raw, list) else []) if isinstance(r, dict)][:8]
        except _FAILURES:
            return hit[1] if hit is not None else []
        with self._lock:
            self._ann[code] = (when, rows)
            if len(self._ann) > 400:   # look-ups of many shares must not grow this for ever
                for old in sorted(self._ann, key=lambda k: self._ann[k][0])[:100]:
                    del self._ann[old]
        return rows

    @staticmethod
    def _price_time(st: Any) -> str | None:
        block = st.get("price") if isinstance(st, dict) else None
        try:
            at = datetime.fromisoformat(str(block.get("at"))) if isinstance(block, dict) else None
        except ValueError:
            return None
        return at.astimezone(IST).isoformat(timespec="seconds") if at is not None and at.tzinfo is not None else None

    def _market_closed(self, now: datetime | None) -> bool | None:
        """Whether NSE is shut right now (nights, weekends and its holidays); None when that cannot be told."""
        try:
            return not market_open((now or self.clock()).astimezone(IST), groww_hours.default_calendar(self.settings))
        except _FAILURES as e:
            log.warning("market hours unavailable (%s)", type(e).__name__)
            return None

    def _stock_doc(self, code: str, now: datetime | None) -> dict[str, Any]:
        name = price = prev = error = None
        st: Any = None
        try:
            st = self.app.stock(code)
            block = st.get("price") if isinstance(st.get("price"), dict) else {}
            name, price, prev = _text(st.get("name")), _num(block.get("last")), _num(block.get("prev_close"))
            if st.get("error"):
                error = app_feed.scrub_error(str(st["error"]))
        except _FAILURES as e:
            error = _scrub(e)
        offer = next((o.get("id") for o in (self._offer_state().get("open") or [])
                      if isinstance(o, dict) and str(o.get("symbol") or "").upper() == code), None)
        doc: dict[str, Any] = {"as_of": self._as_of(now), "symbol": code, "name": name, "price": price, "prev_close": prev,
                               "candles": self._candles(code), "holding": self._holding(code), "claude": self._claude(code),
                               "deals": self._deals_for(code), "offer": offer if isinstance(offer, str) else None}
        doc.update(_stock_research(st))
        # when the price traded and whether the exchange is open now: without them the phone cannot tell Friday's price from today's
        doc["price_at"] = self._price_time(st) if price is not None else None
        doc["market_closed"] = self._market_closed(now)
        doc["momentum"] = self._momentum(code)
        doc["announcements"] = self._announcements(code, now)
        doc["dividends"] = self._dividends(code)
        if error:
            doc["error"] = error
        return doc

    def _put_stock(self, code: str, doc: dict[str, Any]) -> None:
        folder = self._stocks_dir(create=True)
        assert folder is not None
        path = folder / f"{code}.json"
        if path.resolve().parent != folder.resolve():
            raise ValueError("not inside the stocks folder")
        app_feed._write_private(path, app_feed._finite(doc))

    def write_stock(self, symbol: str, now: datetime | None = None) -> dict[str, Any]:
        """One share's file. Raises ValueError for a code that is not a safe file name. Outside a pass this is a look-up:
        the file stays for a day."""
        code = safe_symbol(symbol)
        when = now or self.clock()
        if not getattr(self._tl, "in_pass", False):
            self._tl.offers = None   # a look-up reads the offers fresh, never the ones an earlier look-up on this thread saw
            with self._lock:   # recorded before the file exists, so a pass pruning meanwhile keeps it
                self._looked_up[code] = when
        doc = self._stock_doc(code, when)
        self._put_stock(code, doc)
        return doc

    def _wanted_stocks(self) -> list[str]:
        """Shares held (saved holdings, then the practice account), offered, then recommended lately; at most MAX_PASS_STOCKS."""
        found: list[str] = []
        snap = load_groww_snapshot(self.settings)
        found += [str(h.get("symbol")).upper() for h in (snap or {}).get("holdings", [])]
        found += [str(s).upper() for s in self._paper_positions()]
        found += [str(o.get("symbol") or "").upper() for o in self._all_offers()]
        try:
            recs = self._state().data.get("recommendations") or []
        except (OSError, ValueError):
            recs = []
        found += [str(r.get("ticker") or "").upper() for r in reversed(recs[-RECENT_RECS_FOR_STOCKS:]) if isinstance(r, dict)]
        out: list[str] = []
        for s in found:
            if SYMBOL.fullmatch(s) and s not in out:
                out.append(s)
        return out[:MAX_PASS_STOCKS]

    def write_stocks(self, now: datetime | None = None) -> list[str]:
        """The files of every share wanted ahead of time; one that fails does not stop the others."""
        when = now or self.clock()
        wrote: list[str] = []
        self._stocks_dir(create=True)   # always there, owner-only, even when nothing is wanted yet
        codes = self._wanted_stocks()
        if getattr(self._tl, "in_pass", False):
            self._refresh_announcements(codes, when)
        for code in codes:
            try:
                self._put_stock(code, self._stock_doc(code, when))
                wrote.append(code)
            except _FAILURES as e:
                log.warning("stock file not written (%s)", type(e).__name__)
        return wrote

    def _prune_stocks(self, current: set[str], now: datetime) -> None:
        """Keeps this pass's shares and look-ups under a day old; removes the rest, then the oldest files over the cap."""
        with self._lock:   # held for the whole scan: a look-up that records itself after this waits, and then writes after it
            self._looked_up = {s: t for s, t in self._looked_up.items() if now - t < LOOKUP_KEEP}
            self._prune_locked(current | set(self._looked_up), current)

    def _prune_locked(self, keep: set[str], current: set[str]) -> None:
        folder = self._stocks_dir(create=False)
        if folder is None:
            return
        kept: list[tuple[float, Path, str]] = []
        for entry in os.scandir(folder):
            code = entry.name[:-5] if entry.name.endswith(".json") else ""
            if not code or SYMBOL.fullmatch(code) is None or entry.is_dir(follow_symlinks=False):
                continue   # not one of ours
            try:
                if code in keep:
                    kept.append((entry.stat(follow_symlinks=False).st_mtime, Path(entry.path), code))
                else:
                    os.unlink(entry.path)
            except OSError:
                continue
        for _, path, code in sorted(kept)[:max(0, len(kept) - MAX_STOCK_FILES)]:
            if code not in current:
                try:
                    os.unlink(path)
                except OSError:
                    pass

    # -- the screener, one universe at a time, only when the phone asks ---------------------------------------------
    SCREEN_FIELDS = ("symbol", "name", "industry", "price", "chg_1d", "ret_1w", "ret_1m", "ret_6m", "ret_1y", "market_cap_cr",
                     "pe", "div_yield", "pct_from_high", "above_200", "rsi", "rel_volume", "mom_score", "mom_eligible",
                     "held", "deal", "turnover_cr")

    def _all_shares(self) -> dict[str, Any]:
        """Every NSE share, from the exchange's own daily files the breadth job keeps: the last close, the change over a day,
        a week and a month, and the day's turnover. No request here, and nothing the files do not hold."""
        folder = Path(self.settings.state_dir) / "cache" / "nse_bhav"
        days = sorted(folder.glob("????-??-??.json"))[-23:] if folder.is_dir() else []
        books: list[tuple[str, dict[str, Any]]] = []
        for path in days:
            try:
                book = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if isinstance(book, dict) and book:
                books.append((path.stem, book))
        if not books:
            return {"rows": [], "total": 0, "pending": 0, "error": "The server has no NSE daily file yet. It is saved each evening."}
        names = self.app.names._nse_names() if self.app.names is not None else {}
        held = self.app._held_symbols()
        day, last = books[-1]
        rows = []
        for sym, bar in sorted(last.items()):
            if SYMBOL.fullmatch(sym) is None or not isinstance(bar, list) or len(bar) < 5 or not _num(bar[3]):
                continue
            closes = [_num(b[sym][3]) if isinstance(b.get(sym), list) and len(b[sym]) > 3 else None for _, b in books]

            def change(back: int, closes: list[float | None] = closes) -> float | None:
                part = closes[-back - 1:]
                if len(part) <= back or any(not c for c in part):
                    return None
                if any(abs(b / a - 1) > ODD_JUMP for a, b in zip(part, part[1:])):   # type: ignore[operator]
                    return None
                return round((part[-1] / part[0] - 1) * 100, 2)   # type: ignore[operator]   # in percent, as the screener sends it
            rows.append({"symbol": sym, "name": names.get(sym) or "", "price": bar[3], "chg_1d": change(1), "ret_1w": change(5),
                         "ret_1m": change(21), "turnover_cr": round(bar[3] * (_num(bar[4]) or 0) / 1e7, 2), "held": sym in held or None})
        return {"rows": rows, "total": len(rows), "pending": 0, "as_of": day}

    def write_screen(self, universe: str, now: datetime | None = None) -> dict[str, Any]:
        """One universe's screen, as the dashboard's screener has it right now: the rows it has, and how many shares it
        is still fetching (``pending``; the phone asks again until that is 0). Raises ValueError for a name that is not
        one of the fixed universes. Public market data and saved holdings only; nothing here is a recommendation."""
        if universe not in app_feed.SCREEN_UNIVERSES:
            raise ValueError("not a screener universe")
        everything = universe == "ALL"
        got = self._all_shares() if everything else self.app.screener_data(universe)
        try:
            caps = {} if isinstance(got.get("market"), dict) else self.app._cap_classes()
        except _FAILURES:
            caps = {}
        # a size list that could not be read would make its shares look "outside the top 500": then no size is sent at all
        sized = {"large", "mid", "small"} <= set(caps.values())
        rows = [{k: r.get(k) for k in self.SCREEN_FIELDS} | ({"cap": caps.get(r.get("symbol"))} if sized else {})
                for r in (got.get("rows") or [])[:MAX_ALL_ROWS if everything else MAX_SCREEN_ROWS] if isinstance(r, dict)]
        if everything:   # most columns are not in the daily file: leave them out rather than send 2,000 rows of nulls
            rows = [{k: v for k, v in r.items() if v is not None} for r in rows]
        market = got.get("market") if isinstance(got.get("market"), dict) else None   # a foreign list says which market it is
        doc = {"as_of": self._as_of(now), "universe": universe, "total": got.get("total"), "pending": got.get("pending"),
               "loading": bool(got.get("loading")), "error": _text(got.get("error"), 200) if got.get("error") else None,
               "prices_as_of": _text(got.get("as_of"), 10),
               "market": ({k: market.get(k) for k in ("code", "name", "index", "symbol", "dec", "open", "local")} | {"view_only": True}
                          if market else None),
               "rows": [_foreign_names(r, clean) for r, clean in zip(rows, _scrub_tree(rows), strict=True)] if market else _scrub_tree(rows)}
        folder = self._app_dir() / app_feed.SCREENS_DIR
        self._app_dir().mkdir(mode=0o700, parents=True, exist_ok=True)
        if folder.is_symlink():
            raise NotADirectoryError("screens is not a plain folder")
        folder.mkdir(mode=0o700, exist_ok=True)
        if got.get("pending"):   # the engine has just started on this list: the saved one stays on the page until half is in
            try:
                saved = json.loads((folder / f"{universe}.json").read_text(encoding="utf-8"))
                if len(rows) * 2 < len(saved["rows"]):
                    doc = {**saved, "pending": doc["pending"], "loading": doc["loading"], "error": doc["error"]}
            except (OSError, ValueError, KeyError, TypeError):
                pass
        app_feed._write_private(folder / f"{universe}.json", app_feed._finite(doc))
        return doc

    # -- replays, to look at ------------------------------------------------------------------------------------
    def write_replays(self, now: datetime | None = None) -> dict[str, Any]:
        """The replays saved on the server, newest first, read from their own files as they are: each one's dates, its
        three value curves (you, the agent, the index fund), what each holds, and the scorecard of one that has ended.
        Nothing is loaded, stepped or changed: starting and playing a replay stays on the dashboard."""
        from .replay.trial import PORTFOLIOS, list_trials
        root = Path(self.settings.state_dir) / "replay"
        out: list[dict[str, Any]] = []
        for row in list_trials(root)[:MAX_REPLAYS]:
            slug = str(row.get("slug") or "")
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", slug):
                continue
            try:
                d = json.loads((root / slug / "trial.json").read_text(encoding="utf-8"))
                eq = [p for p in d.get("equity") or [] if isinstance(p, dict)]
                step = max(1, -(-len(eq) // RACE_POINTS))
                pts = eq[::step] + ([eq[-1]] if eq and (len(eq) - 1) % step else [])
                cash = float(d["cash"])
                tiles: dict[str, Any] = {}
                for w in PORTFOLIOS:
                    vals = [float(p[w]) for p in eq if _num(p.get(w)) is not None]
                    peak, worst = (vals[0] if vals else 0.0), 0.0
                    for v in vals:
                        peak = max(peak, v)
                        worst = min(worst, v / peak - 1) if peak else worst
                    tiles[w] = {"value": vals[-1], "return": vals[-1] / cash - 1, "worst_fall": worst} if vals and cash else None
                card = d.get("scorecard") if d.get("ended") and isinstance(d.get("scorecard"), dict) else None
                keep = ("final", "return", "cagr", "max_drawdown", "charges", "trades", "hit_rate")
                out.append({"slug": slug, "name": _text(d.get("name"), 80), "start": _text(d.get("start"), 10),
                            "clock": _text(d.get("clock"), 10), "universe": _text(d.get("universe"), 30),
                            "ended": _text(d.get("ended"), 10) if d.get("ended") else None, "cash": cash, "tiles": tiles,
                            "race": {"dates": [_text(p.get("date"), 10) for p in pts],
                                     **{w: [_num(p.get(w)) for p in pts] for w in PORTFOLIOS}},
                            "holdings": {w: self._replay_holdings(root / slug / f"{w}.json") for w in ("you", "agent")},
                            "scorecard": {w: {k: _num(card[w].get(k)) for k in keep} for w in PORTFOLIOS
                                          if isinstance(card.get(w), dict)} if card else None})
            except (OSError, ValueError, KeyError, TypeError, IndexError, ZeroDivisionError):
                continue   # unreadable or half-written: leave it out
        doc = {"as_of": self._as_of(now), "replays": _scrub_tree(out)}
        self._put(app_feed.REPLAYS_FILE, doc)
        return doc

    @staticmethod
    def _replay_holdings(path: Path) -> list[dict[str, Any]]:
        try:
            pos = json.loads(path.read_text(encoding="utf-8")).get("positions") or {}
        except (OSError, ValueError, AttributeError):
            return []
        rows = [{"symbol": str(s)[:20], "qty": _num(p.get("qty"))} for s, p in sorted(pos.items())
                if isinstance(p, dict) and (_num(p.get("qty")) or 0) > 0]
        return rows[:60]

    # -- everything -----------------------------------------------------------------------------------------------
    def _record_failure(self, name: str, e: BaseException, now: datetime) -> None:
        """Replaces the view's file by ``{"as_of", "error"}`` (the company list keeps its last good file instead)."""
        if name == "companies":   # keep serving the last good list
            try:
                kept = json.loads((self._app_dir() / app_feed.COMPANIES_FILE).read_text(encoding="utf-8"))
                if isinstance(kept, dict) and kept.get("companies"):
                    return
            except (OSError, ValueError):
                pass
        self._put(self.FILES[name], {"as_of": self._as_of(now), "error": _scrub(e)})

    def write_all(self, now: datetime | None = None) -> list[str]:
        """Every view, then the share files. Returns the views written (a failed one is written as its error note)."""
        when = now or self.clock()
        self._tl.offers, self._tl.in_pass = None, True
        names: list[str] = []
        try:
            for name, write in (("mode", self.write_mode), ("offers", self.write_offers), ("ideas", self.write_ideas),
                                ("practice", self.write_practice), ("system", self.write_system),
                                ("companies", self.write_companies), ("replays", self.write_replays), ("days", self.write_days),
                                ("outlook", self.write_outlook)):
                try:
                    write(when)
                except _FAILURES as e:
                    log.warning("view %s failed (%s)", name, type(e).__name__)
                    try:
                        self._record_failure(name, e, when)
                    except OSError as oe:
                        log.warning("view %s could not be written (%s)", name, type(oe).__name__)
                        continue
                names.append(name)
            try:
                wrote = self.write_stocks(when)
                self._prune_stocks(set(wrote), when)
            except _FAILURES as e:
                log.warning("stock files failed (%s)", type(e).__name__)
        finally:
            self._tl.offers, self._tl.in_pass = None, False
        return names
