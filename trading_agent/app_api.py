"""Read-only HTTP API for the phone app: GET only, on exactly these routes: /v1/health, /v1/portfolio, /v1/history,
/v1/mode, /v1/offers, /v1/ideas, /v1/practice, /v1/system, /v1/stock, /v1/search and /v1/requests/<id>.

It reads files the watch service and the bridge write (the feed, the daily value history, the view files, request
results) and the device-secret file; it writes nothing, reads no environment file and imports no Groww, broker, config, runner, ui
or engine code (the bridge's ``app_views`` writes the view files; this module only knows their names). Every method but
GET is refused with 405 without its body being read."""

from __future__ import annotations

import argparse
import json
import logging
import math
import os
import re
import stat
import sys
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qs

from . import app_feed
from .app_auth import Authenticator
from .app_feed import load_feed, load_history
from .live_prices import load_live, with_live_feed
from .app_http import DEADLINE_S, MAX_CONNECTIONS, MAX_PER_ADDRESS, DeadlineMixin, LimitedServer
from .app_requests import load_result

log = logging.getLogger(__name__)

DEFAULT_EVERY_S = 300   # the feed interval when an older feed file does not say; stale is two intervals old
RANGES = ("1m", "3m", "1y", "all")
REQUEST_TIMEOUT_S = 15   # a client that sends nothing cannot hold a thread (this runs before authentication)
MAX_VIEW_BYTES = 8 * 1024 * 1024   # the largest view file read (the list of company names is the biggest)
MAX_MATCHES = 20
MAX_QUOTES = 60
MAX_QUERY_CHARS = 40
VIEW_ROUTES = {"/v1/mode": app_feed.MODE_FILE, "/v1/offers": app_feed.OFFERS_FILE, "/v1/ideas": app_feed.IDEAS_FILE,
               "/v1/practice": app_feed.PRACTICE_FILE, "/v1/system": app_feed.SYSTEM_FILE,
               "/v1/replays": app_feed.REPLAYS_FILE, "/v1/outlook": app_feed.OUTLOOK_FILE}
_SYMBOL = re.compile(app_feed.SYMBOL_PATTERN)
_REQUEST_ID = re.compile(r"[0-9a-f]{32}")
_NOT_READY = {"error": "not ready"}
_NO_DATA = {"error": "no data yet"}
_METHODS = {"GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"}
_ROUTES = {"/v1/health", "/v1/portfolio", "/v1/history", "/v1/stock", "/v1/quotes", "/v1/search", "/v1/screener", *VIEW_ROUTES}
_ERRORS = {400: "bad request", 405: "method not allowed", 414: "request too long", 431: "headers too large",
           505: "http version not supported"}


def _parse_aware(text: Any) -> datetime | None:
    try:
        dt = datetime.fromisoformat(str(text))
    except ValueError:
        return None
    return dt if dt.tzinfo else None


def _fresh_feed(state_dir: Path, now: datetime | None = None) -> tuple[dict[str, Any], int] | None:
    """The feed with age_s / stale / market_closed worked out now, or None when there is no usable feed (no data
    yet). Closed: the writer said so, or the day's Groww window (``window_end``) is over; old figures are then normal."""
    feed = load_feed(state_dir)
    try:
        as_of = datetime.fromisoformat(feed["as_of"]) if feed else None
    except (KeyError, TypeError, ValueError):
        as_of = None
    value = feed.get("value") if feed else None
    # the writer's empty "no data yet" feed (source "none", no value) is not data: 503, as with no file
    if (feed is None or as_of is None or as_of.tzinfo is None or feed.get("source") not in ("groww", "saved")
            or isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value)):
        return None
    now = now or datetime.now(timezone.utc)
    feed = with_live_feed(feed, load_live(state_dir, now))
    as_of = datetime.fromisoformat(feed["as_of"])
    age = max(0, int((now - as_of).total_seconds()))
    end = _parse_aware(feed.get("window_end"))
    closed = feed.get("market_closed") is True or (end is not None and now > end)
    every = feed.get("every_s")
    every = every if isinstance(every, int) and not isinstance(every, bool) and every > 0 else DEFAULT_EVERY_S
    body = {k: v for k, v in feed.items() if k not in ("window_end", "every_s")}   # not in the phone contract
    return {**body, "age_s": age, "stale": age > 2 * every and not closed, "market_closed": closed}, age


def _read_json_object(path: Path) -> dict[str, Any] | None:
    """The JSON object in ``path``. Raises FileNotFoundError when there is no such file; any other trouble (a link, not a
    plain file, too big, not JSON, not an object) gives None. A link is never followed."""
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    try:
        fd = os.open(path, flags)
    except FileNotFoundError:
        raise
    except OSError:
        return None
    try:
        with os.fdopen(fd, "rb") as f:
            if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
                return None
            raw = f.read(MAX_VIEW_BYTES + 1)
        if len(raw) > MAX_VIEW_BYTES:
            return None
        data = json.loads(raw.decode("utf-8"))
    except (OSError, ValueError, RecursionError):
        return None
    return data if isinstance(data, dict) else None


def _aged(doc: dict[str, Any], now: datetime | None = None) -> dict[str, Any]:
    """``doc`` with ``age_s`` (seconds since its ``as_of``; None when that cannot be read) added."""
    as_of = _parse_aware(doc.get("as_of"))
    age = max(0, int(((now or datetime.now(timezone.utc)) - as_of).total_seconds())) if as_of else None
    return {**doc, "age_s": age}


def _view(path: Path, now: datetime | None = None) -> tuple[int, dict[str, Any]]:
    """A view file with ``age_s`` added, as (status, body); 503 "no data yet" when it is missing or unreadable."""
    try:
        doc = _read_json_object(path)
    except FileNotFoundError:
        return 503, _NO_DATA
    return (200, _aged(doc, now)) if doc is not None else (503, _NO_DATA)


def _one_param(query: str, name: str) -> str | None:
    """The value of the one parameter ``name``; None when the query holds anything else, or ``name`` more than once."""
    try:
        params = parse_qs(query, keep_blank_values=True, max_num_fields=8)
    except ValueError:
        return None
    values = params.get(name)
    if set(params) != {name} or values is None or len(values) != 1:
        return None
    return values[0]


def _symbol(query: str) -> str | None:
    """The share code of ``?symbol=``: exactly one parameter, upper-cased (ASCII only), and a safe file name; else None."""
    raw = _one_param(query, "symbol")
    if raw is None or not raw.isascii():
        return None
    code = raw.upper()
    return code if _SYMBOL.fullmatch(code) and not code.startswith(".") else None


def _match(rows: Any, text: str) -> list[dict[str, str]]:
    """Up to MAX_MATCHES {symbol, name}, best first, scored as the dashboard's search is (``instruments.search``): the
    code itself, the whole name, a code that starts with the text, a name that starts with it, every typed word starting
    a word of the name ("tata mot", "hdfc bank"), then the text anywhere in the name."""
    return _match_ready(_ready(rows), text)


def _ready(rows: Any) -> list[tuple[str, str, str, str, str]]:
    """The company list made ready to search, once per file and not once per keystroke: (code, name, CODE, the name as
    people type it with a space in front of every word, the name in lower case)."""
    clean = [(r["symbol"], r["name"]) for r in rows if isinstance(r, dict) and isinstance(r.get("symbol"), str)
             and isinstance(r.get("name"), str)] if isinstance(rows, list) else []
    return [(s, n, s.upper(), " " + _norm_name(n), n.lower()) for s, n in clean]


def _match_ready(ready: list[tuple[str, str, str, str, str]], text: str) -> list[dict[str, str]]:
    code, plain = text.upper().replace(" ", ""), text.lower()
    q = _norm_name(text)
    starts = [" " + w for w in q.split()]   # a typed word must start a word of the name: plain text search, no pattern
    scored = []
    for k, (s, n, upper, name, lower) in enumerate(ready):
        if upper == code:
            score = 100
        elif q and name == " " + q:
            score = 95
        elif upper.startswith(code):
            score = 80
        elif q and name.startswith(" " + q):
            score = 75
        elif starts and all(w in name for w in starts):
            score = 60
        elif plain in lower:
            score = 40
        else:
            continue
        scored.append((-score, k, s, n))
    return [{"symbol": s, "name": n} for _, _, s, n in sorted(scored)[:MAX_MATCHES]]


def _norm_name(text: str) -> str:
    """A company name as people type it: lower case, no punctuation, none of the words every name carries."""
    t = re.sub(r"[^a-z0-9& ]+", " ", text.lower())
    t = re.sub(r"\b(limited|ltd|the|india|of|and|co|company|corporation|corp)\b", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def make_handler(state_dir: Path, auth: Authenticator, clock: Callable[[], datetime] | None = None,
                 deadline_s: float = DEADLINE_S) -> type[BaseHTTPRequestHandler]:
    companies: dict[tuple[int, int], list[tuple[str, str, str, str, str]]] = {}   # the search list, kept ready (see _search)

    class Handler(DeadlineMixin, BaseHTTPRequestHandler):
        server_version = "app-api"
        sys_version = ""
        device: str | None = None
        timeout = REQUEST_TIMEOUT_S

        def _send(self, status: int, body: Any) -> None:
            data = json.dumps(body).encode("utf-8")
            try:
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "no-store")
                self.send_header("Connection", "close")   # an unread body must not be taken for the next request
                self.end_headers()
                self.wfile.write(data)
            except OSError:   # the client went away (BrokenPipe, reset, timeout): nothing to say, and not an error of ours
                self.close_connection = True

        def send_error(self, code: int, message: str | None = None, explain: str | None = None) -> None:
            # every error (bad request line, unknown method, oversized header) is JSON, never an HTML page
            code = 405 if code == 501 else code   # a method we have no handler for is just "not GET"
            self.close_connection = True
            self._send(code, {"error": _ERRORS.get(code, "error")})

        def _secret(self) -> str | None:
            scheme, _, token = (self.headers.get("Authorization") or "").partition(" ")
            return token.strip() if scheme.lower() == "bearer" else None

        def _target(self) -> str:
            """The request target exactly as the client sent it. (``self.path`` is not enough: since Python 3.12 the
            standard library turns a leading ``//`` into ``/`` before we see it, which would let ``//v1/mode`` through.)"""
            parts = getattr(self, "requestline", "").split(" ")
            return parts[1] if len(parts) == 3 else ""

        def _now(self) -> datetime:
            return clock() if clock else datetime.now(timezone.utc)

        def do_GET(self) -> None:
            name, status = auth.check(self._secret(), self.client_address[0])
            if status != 200:   # decide on the status, never on the name
                self._send(status, {"error": "unauthorised" if status == 401 else "too many requests"})
                return
            self.device = name
            target = self._target()
            path, _, query = target.partition("?")
            if path == "/v1/health":
                fresh = _fresh_feed(state_dir)
                self._send(200, {"ok": True, "feed_age_s": fresh[1] if fresh else None})
            elif path == "/v1/portfolio":
                fresh = _fresh_feed(state_dir)
                self._send(200, fresh[0]) if fresh else self._send(503, {"error": "no data yet"})
            elif path == "/v1/history":
                rng = (parse_qs(query).get("range") or ["1m"])[0]
                self._send(200, {"points": load_history(state_dir, rng if rng in RANGES else "1m")})
            elif path in VIEW_ROUTES:
                if "?" in target:   # these routes take no parameters
                    self._send(400, {"error": "bad request"})
                    return
                self._send(*_view(app_feed.app_dir(state_dir) / VIEW_ROUTES[path], self._now()))
            elif path == "/v1/quotes":
                self._quotes(query)
            elif path == "/v1/stock":
                self._stock(query)
            elif path == "/v1/search":
                self._search(query)
            elif path == "/v1/screener":
                self._screen(query)
            elif path.startswith("/v1/requests/"):
                self._result(path[len("/v1/requests/"):], name)
            else:
                self._send(404, {"error": "not found"})

        def _stock(self, query: str) -> None:
            code = _symbol(query)
            if code is None:
                self._send(400, {"error": "bad request"})
                return
            folder = app_feed.app_dir(state_dir) / app_feed.STOCKS_DIR
            path = folder / f"{code}.json"
            if path.resolve().parent != folder.resolve():   # belt and braces: the pattern already rules this out
                self._send(400, {"error": "bad request"})
                return
            if folder.is_symlink():   # the folder is the bridge's own; a link in its place is never followed
                self._send(503, _NO_DATA)
                return
            try:
                doc = _read_json_object(path)   # read once: a file removed meanwhile is simply not stored
            except FileNotFoundError:
                self._send(404, {"error": "not stored", "lookup": True})
                return
            self._send(200, _aged(doc, self._now())) if doc is not None else self._send(503, _NO_DATA)

        def _screen(self, query: str) -> None:
            """One universe's screen as the bridge last wrote it. Only the fixed universe names become a file name; a
            universe never asked for is 404 with ``lookup``, which tells the phone to ask the bridge for it."""
            name = _one_param(query, "universe")
            if name not in app_feed.SCREEN_UNIVERSES:
                self._send(400, {"error": "bad request"})
                return
            folder = app_feed.app_dir(state_dir) / app_feed.SCREENS_DIR
            if folder.is_symlink():   # the folder is the bridge's own; a link in its place is never followed
                self._send(503, _NO_DATA)
                return
            try:
                doc = _read_json_object(folder / f"{name}.json")
            except FileNotFoundError:
                self._send(404, {"error": "not stored", "lookup": True})
                return
            self._send(200, _aged(doc, self._now())) if doc is not None else self._send(503, _NO_DATA)

        def _search(self, query: str) -> None:
            raw = _one_param(query, "q")
            if raw is None:
                self._send(400, {"error": "bad request"})
                return
            text = raw.strip()[:MAX_QUERY_CHARS].strip()
            path = app_feed.app_dir(state_dir) / app_feed.COMPANIES_FILE
            try:
                st = os.lstat(path)
                stamp: tuple[int, int] | None = (st.st_mtime_ns, st.st_size)
            except OSError:
                stamp = None
            ready = companies.get(stamp) if stamp else None
            if ready is None and stamp:   # read and made ready once for each version of the file, not for each keystroke
                try:
                    doc = _read_json_object(path)
                except FileNotFoundError:
                    doc = None
                rows = doc.get("companies") if doc else None
                if isinstance(rows, list):
                    ready = _ready(rows)
                    companies.clear()
                    companies[stamp] = ready
            if ready is None:   # no list yet, an unreadable one, or the bridge's error note
                self._send(503, _NO_DATA)
                return
            self._send(200, {"matches": _match_ready(ready, text) if text else []})

        def _quotes(self, query: str) -> None:
            """The few figures a list row needs for up to MAX_QUOTES shares in ONE answer (a watchlist no longer asks
            once for every share): each stored share's own page with its lists and tables left out; null when not stored."""
            raw = _one_param(query, "symbols")
            codes = raw.upper().split(",") if raw is not None and raw.isascii() else []
            if not codes or len(codes) > MAX_QUOTES or any(not _SYMBOL.fullmatch(c) or c.startswith(".") for c in codes):
                self._send(400, {"error": "bad request"})
                return
            folder = app_feed.app_dir(state_dir) / app_feed.STOCKS_DIR
            if folder.is_symlink():
                self._send(503, _NO_DATA)
                return
            out: dict[str, Any] = {}
            for code in dict.fromkeys(codes):
                try:
                    doc = _read_json_object(folder / f"{code}.json")
                except FileNotFoundError:
                    doc = None
                out[code] = ({k: v for k, v in _aged(doc, self._now()).items() if not isinstance(v, (list, dict))}
                             if doc is not None else None)
            self._send(200, {"as_of": self._now().isoformat(timespec="seconds"), "quotes": out})

        def _result(self, request_id: str, device: str | None) -> None:
            """A result goes only to the device that made the request: for anyone else it is exactly "not ready"."""
            if _REQUEST_ID.fullmatch(request_id) is None:
                self._send(404, {"error": "not found"})
                return
            body = load_result(state_dir, request_id)
            if body is None or device is None or body.get("device") != device:
                self._send(404, _NOT_READY)
                return
            self._send(200, {k: v for k, v in body.items() if k != "device"})

        def _refuse(self) -> None:   # the body is deliberately never read
            self._send(405, {"error": "method not allowed"})

        do_POST = do_PUT = do_DELETE = do_PATCH = do_HEAD = do_OPTIONS = _refuse

        def log_request(self, code: Any = "-", size: Any = "-") -> None:
            # method and route come from fixed sets: nothing the client typed (no path, no query) is ever written
            method = self.command if self.command in _METHODS else "OTHER"
            path = self._target().partition("?")[0]
            route = ("/v1/requests/<id>" if path.startswith("/v1/requests/")
                     else path if path in _ROUTES else "other")
            log.info("%s %s %s %s", method, route, code, self.device or "-")

        def log_message(self, fmt: str, *args: Any) -> None:   # protocol errors can echo request text: say nothing
            pass

    Handler.deadline_s = deadline_s
    return Handler


def make_server(state_dir: Path, host: str, port: int, authenticator: Authenticator | None = None,
                clock: Callable[[], datetime] | None = None, *, deadline_s: float = DEADLINE_S,
                max_connections: int = MAX_CONNECTIONS, max_per_address: int = MAX_PER_ADDRESS) -> ThreadingHTTPServer:
    state_dir = Path(state_dir)
    return LimitedServer((host, port), make_handler(state_dir, authenticator or Authenticator(state_dir), clock, deadline_s),
                         max_connections=max_connections, max_per_address=max_per_address)


def serve(state_dir: Path, host: str, port: int) -> None:
    server = make_server(state_dir, host, port)
    log.info("app-api listening on %s:%s (read-only)", host, server.server_address[1])
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


def add_arguments(p: argparse.ArgumentParser) -> None:
    """The options, shared with ``python -m trading_agent app-api`` (cli) so there is one copy."""
    p.add_argument("--state-dir", default="state", help="the state folder (default: state)")
    p.add_argument("--host", default=os.environ.get("APP_API_HOST") or "127.0.0.1")
    p.add_argument("--port", type=int, help="default: env APP_API_PORT else 8788")


def run(args: argparse.Namespace) -> int:
    try:
        port = args.port if args.port is not None else int(os.environ.get("APP_API_PORT") or 8788)
    except ValueError:
        print("APP_API_PORT must be a whole number", file=sys.stderr)
        return 1
    serve(Path(args.state_dir), args.host, port)
    return 0


def main(argv: list[str] | None = None) -> int:
    """The service's entry point (``python -m trading_agent.app_api``): it never imports cli, config or Groww code."""
    p = argparse.ArgumentParser(prog="python -m trading_agent.app_api", description="the read-only phone app API")
    add_arguments(p)
    return run(p.parse_args(argv))


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    raise SystemExit(main())
