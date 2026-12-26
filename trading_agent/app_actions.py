"""The phone's way in for actions: nine POST routes that authenticate a device and write a request file, nothing else.

``POST /v1/stop | review | approve | reject | pair | lookup | practice | ask | research`` with ``Authorization: Bearer <device secret>`` and a small JSON
object. The reply is ``202 {"request": "<id>"}`` once the request file is safely on disk; the bridge service (a different
process, with the engine's settings) reads the file and carries it out. This process imports no engine code (no config,
runner, Groww, broker, ui, offers, approval, kill switch or cli), reads no environment file and has no way to place an order or
release the kill switch. The only environment variable it reads is ``APP_ACTIONS_HOST``.

If the ``state/app`` folder cannot be made or written the process still starts, and answers 503 with a fixed sentence,
so the unit stays up and the phone is told the truth. Every check fails fast with nothing written; the order is
method, path, device secret, body size, content type, body shape, field values. Nothing from a request (secret, offer,
code, signature, key, query string) is logged or echoed."""

from __future__ import annotations

import argparse
import ipaddress
import json
import logging
import os
import re
import sys
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable

from . import app_feed, app_requests
from .app_auth import Authenticator
from .app_http import DEADLINE_S, MAX_CONNECTIONS, MAX_PER_ADDRESS, DeadlineMixin, LimitedServer

log = logging.getLogger(__name__)

DEFAULT_PORT = 8789
REQUEST_TIMEOUT_S = 15   # a client that stalls cannot hold a thread (this runs before authentication)
MAX_BODY = 4096
MAX_TEXT = 512
MAX_AT = 64
ROUTES = {f"/v1/{k}": k for k in app_requests.KINDS}
UNAVAILABLE = "The server cannot take requests right now."
_ERRORS = {400: "bad request", 405: "method not allowed", 411: "length required", 413: "request too large",
           414: "request too long", 431: "headers too large", 505: "http version not supported"}
_METHODS = {"GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"}
_OFFER = re.compile(r"[0-9a-f]{12}")   # an offer's id (secrets.token_hex(6)); its 4-letter code is only shown, never sent
_SYMBOL = re.compile(r"[A-Z0-9][A-Z0-9&._-]{0,19}")
_LENGTH = re.compile(r"[0-9]{1,18}")
_WAITING = re.compile(r"[0-9a-f]{10}")   # a waiting practice order's id (practice_limits)
_STOPS = ("trailing", "fixed", "percent", "none")   # risk.STOP_TYPES
_BUY_EXTRAS = {"stop_type", "stop_value", "limit"}   # optional, practice buys only: a stop-loss, and a price to wait for
_FIELDS = {"stop": {"cancel_gtt"}, "review": {"offer"}, "approve": {"offer", "code", "at", "sig"}, "reject": {"offer"},
           "pair": {"pubkey"}, "lookup": {"symbol"}, "practice": {"side", "symbol", "qty", "anyway"},
           "ask": {"question", "symbol"}}
MAX_QUESTION = 500
MAX_SAY = 300   # ask.MAX_TEXT
MAX_RUPEES = 1e9
MAX_QTY = 1_000_000
_TOP, _YEARS, _DAYS = (10, 15, 20, 30), (2, 3, 4, 5), (90, 180, 365)
_FACTOR_LISTS = ("NIFTY50", "NIFTY100", "NIFTY200")   # not NIFTY500: it runs beside Stop, in a service with 1 GB


def _pairs(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in pairs:
        if k in out:
            raise ValueError("duplicate key")
        out[k] = v
    return out


def _no_constant(name: str) -> Any:
    raise ValueError("NaN and Infinity are not JSON")


def _text(value: Any, limit: int) -> str | None:
    """Printable ASCII of 1 to ``limit`` characters with no leading or trailing space, else None."""
    if (isinstance(value, str) and 0 < len(value) <= limit and value.isascii() and value.isprintable()
            and value == value.strip()):
        return value
    return None


def _share(value: Any) -> str | None:
    if not isinstance(value, str) or not value.isascii():   # before upper(): "ı".upper() is a plain "I"
        return None
    value = value.upper()
    return value if _SYMBOL.fullmatch(value) else None


def _number(value: Any, low: float, high: float) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and low <= value <= high


def _tool_args(kind: str, body: Any) -> dict[str, Any] | None:
    """A practice order, a question for Claude or a research tool: every field checked, nothing else let through."""
    if not isinstance(body, dict):
        return None
    if kind == "practice":
        if set(body) == {"cancel"}:   # take back a practice order that is still waiting for its price
            wid = body["cancel"]
            return {"cancel": wid} if isinstance(wid, str) and _WAITING.fullmatch(wid) else None
        if not _FIELDS[kind] <= set(body) <= _FIELDS[kind] | _BUY_EXTRAS:
            return None
        sym, qty, stop = _share(body["symbol"]), body["qty"], body.get("stop_type")
        ok = (body["side"] in ("buy", "sell") and sym and isinstance(qty, int)
              and _number(qty, 1, MAX_QTY) and isinstance(body["anyway"], bool)
              and (body["side"] == "buy" or set(body) == _FIELDS[kind])
              and ("stop_type" not in body or (isinstance(stop, str) and stop in _STOPS))
              and ("stop_value" in body) == (stop in ("fixed", "percent"))   # a value with these two, and only with them
              and ("stop_value" not in body or _number(body["stop_value"], 0.01, MAX_RUPEES))
              and ("limit" not in body or _number(body["limit"], 0.01, MAX_RUPEES)))
        return ({"side": body["side"], "symbol": sym, "qty": qty, "anyway": body["anyway"],
                 **{k: body[k] for k in sorted(_BUY_EXTRAS) if k in body}} if ok else None)
    if kind == "ask":
        q, sym = body.get("question"), body.get("symbol")
        if not isinstance(q, str):
            return None
        ok = (set(body) == _FIELDS[kind] and 0 < len(q.strip()) <= MAX_QUESTION and q.isprintable()
              and (sym is None or _share(sym) is not None))
        return {"question": q.strip(), "symbol": _share(sym) if sym is not None else None} if ok else None
    tool, keys = body.get("tool"), set(body) - {"tool"}
    if tool == "size" and keys == {"symbol", "amount", "risk"}:
        sym = _share(body["symbol"])
        if sym and _number(body["amount"], 1, MAX_RUPEES) and _number(body["risk"], 0.1, 10):
            return {"tool": tool, "symbol": sym, "amount": body["amount"], "risk": body["risk"]}
    elif tool == "say" and keys == {"text"}:   # a spoken or typed sentence for the free assistant (ask.py)
        text = body["text"]
        if isinstance(text, str) and 0 < len(text.strip()) <= MAX_SAY and text.isprintable():
            return {"tool": tool, "text": text.strip()}
    elif tool == "costs" and keys == {"amount"}:
        if _number(body["amount"], 1, MAX_RUPEES):
            return {"tool": tool, "amount": body["amount"]}
    elif tool == "factor" and keys == {"start", "universe", "top", "years"}:
        if (isinstance(body["start"], bool) and body["universe"] in _FACTOR_LISTS and body["top"] in _TOP
                and body["years"] in _YEARS):
            return {"tool": tool, **{k: body[k] for k in ("start", "universe", "top", "years")}}
    elif tool == "deals" and keys == {"start", "days"}:
        if isinstance(body["start"], bool) and body["days"] in _DAYS:
            return {"tool": tool, "start": body["start"], "days": body["days"]}
    return None


def _args(kind: str, body: Any) -> dict[str, Any] | None:
    """The request's args, or None when the body is not exactly this kind's fields with valid values."""
    if kind in ("practice", "ask", "research"):
        return _tool_args(kind, body)
    if kind == "lookup" and isinstance(body, dict) and set(body) == {"screen"}:   # one screener universe, not one share
        return {"screen": body["screen"]} if body["screen"] in app_feed.SCREEN_UNIVERSES else None
    if not isinstance(body, dict) or set(body) != _FIELDS[kind]:
        return None
    if kind == "stop":
        return {"cancel_gtt": body["cancel_gtt"]} if isinstance(body["cancel_gtt"], bool) else None
    if kind == "lookup":
        sym = body["symbol"]
        if not isinstance(sym, str) or not sym.isascii():   # before upper(): "ı".upper() is a plain "I"
            return None
        sym = sym.upper()
        return {"symbol": sym} if _SYMBOL.fullmatch(sym) else None
    if kind == "pair":
        key = _text(body["pubkey"], MAX_TEXT)
        return {"pubkey": key} if key else None
    offer = body["offer"]
    if not isinstance(offer, str) or not _OFFER.fullmatch(offer):
        return None
    if kind in ("review", "reject"):
        return {"offer": offer}
    code, at, sig = _text(body["code"], MAX_TEXT), _text(body["at"], MAX_AT), _text(body["sig"], MAX_TEXT)
    return {"offer": offer, "code": code, "at": at, "sig": sig} if code and at and sig else None


def _parse(raw: bytes) -> Any:
    """The JSON value, or raises ValueError (bad UTF-8, bad JSON, duplicate keys, NaN/Infinity, absurd nesting)."""
    try:
        return json.loads(raw.decode("utf-8"), object_pairs_hook=_pairs, parse_constant=_no_constant)
    except RecursionError:
        raise ValueError("too deep") from None


def make_handler(state_dir: Path, auth: Authenticator, clock: Callable[[], datetime],
                 deadline_s: float = DEADLINE_S) -> type[BaseHTTPRequestHandler]:
    class Handler(DeadlineMixin, BaseHTTPRequestHandler):
        server_version = "app-actions"
        sys_version = ""
        device: str | None = None
        timeout = REQUEST_TIMEOUT_S
        _answered = False

        def _send(self, status: int, body: Any) -> None:
            self._answered = True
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

        def _fail(self, status: int) -> None:
            self.close_connection = True
            self._send(status, {"error": _ERRORS.get(status, "error")})

        def send_error(self, code: int, message: str | None = None, explain: str | None = None) -> None:
            # every error (bad request line, unknown method, oversized header) is JSON, never an HTML page
            self._fail(405 if code == 501 else code)

        def _target(self) -> str:
            """The request target exactly as the client sent it. (``self.path`` is not enough: the standard library
            turns a leading ``//`` into ``/`` before we see it, which would let ``//v1/stop`` through.)"""
            parts = getattr(self, "requestline", "").split(" ")
            return parts[1] if len(parts) == 3 else ""

        def _secret(self) -> str | None:
            given = self.headers.get_all("Authorization") or []
            if len(given) != 1:   # two Authorization headers: no secret (the same 401 as none at all)
                return None
            scheme, _, token = given[0].partition(" ")
            return token.strip() if scheme.lower() == "bearer" else None

        def _body(self) -> bytes | None:
            """The body (at most MAX_BODY bytes), or None after the refusal has been sent."""
            if self.headers.get("Transfer-Encoding") is not None:
                self._fail(400)
                return None
            lengths = self.headers.get_all("Content-Length") or []
            if not lengths:
                self._fail(411)
                return None
            text = lengths[0].strip() if len(lengths) == 1 else ""
            if _LENGTH.fullmatch(text) is None:   # ASCII digits only: not "+5", "-5", " 5" or other scripts' digits
                self._fail(400)
                return None
            if int(text) > MAX_BODY:
                self._fail(413)
                return None
            raw = self.rfile.read(int(text))
            if len(raw) != int(text):   # the client hung up before sending what it promised
                self._fail(400)
                return None
            return raw

        def do_POST(self) -> None:
            self.close_connection = True
            try:
                self._post()
            except OSError:   # the client went away or stalled past the timeout: nothing to say, nothing written
                pass
            except Exception as e:  # noqa: BLE001 - whatever it was, the phone gets the fixed sentence and the log the type only
                log.error("app-actions: unexpected %s", type(e).__name__)
                try:
                    if not self.wfile.closed and not self._answered:
                        self._send(503, {"error": UNAVAILABLE})
                except OSError:
                    pass

        def _post(self) -> None:
            kind = ROUTES.get(self._target())
            if kind is None:
                self._send(404, {"error": "not found"})
                return
            name, status = auth.check(self._secret(), self.client_address[0], stop=kind == "stop")
            if status != 200:   # decide on the status, never on the name
                self._send(status, {"error": "unauthorised" if status == 401 else "too many requests"})
                return
            self.device = name
            raw = self._body()
            if raw is None:
                return
            types = self.headers.get_all("Content-Type") or []
            if len(types) != 1 or types[0].partition(";")[0].strip().lower() != "application/json":
                self._fail(400)
                return
            try:
                args = _args(kind, _parse(raw))
            except ValueError:
                args = None
            if args is None:
                self._fail(400)
                return
            if kind != "stop" and app_requests.count_pending(state_dir, app_requests.MAX_PENDING + 1) > app_requests.MAX_PENDING:
                self._send(503, {"error": UNAVAILABLE})   # a backlog (the bridge is stopped or flooded): only a Stop is still taken
                return
            try:
                req = app_requests.new_request(kind, name or "", args, clock())
                app_requests.write_request(state_dir, req)
            except (OSError, ValueError):   # full disk, unwritable folder, or a device name the request rules refuse
                self._send(503, {"error": UNAVAILABLE})
                return
            self._send(202, {"request": req["id"]})

        def _refuse(self) -> None:   # the body is deliberately never read
            self._fail(405)

        do_GET = do_PUT = do_DELETE = do_PATCH = do_HEAD = do_OPTIONS = _refuse

        def log_request(self, code: Any = "-", size: Any = "-") -> None:
            # method and route are looked up in fixed sets, so nothing the client typed is ever written
            method = self.command if self.command in _METHODS else "-"
            log.info("%s %s %s %s", method, ROUTES.get(self._target(), "-"), code, self.device or "-")

        def log_message(self, fmt: str, *args: Any) -> None:   # protocol errors can echo request text: say nothing
            pass

    Handler.deadline_s = deadline_s
    return Handler


def make_server(state_dir: Path, host: str, port: int, authenticator: Authenticator | None = None,
                clock: Callable[[], datetime] | None = None, *, deadline_s: float = DEADLINE_S,
                max_connections: int = MAX_CONNECTIONS, max_per_address: int = MAX_PER_ADDRESS) -> ThreadingHTTPServer:
    state_dir = Path(state_dir)
    server = LimitedServer(
        (host, port),
        make_handler(state_dir, authenticator or Authenticator(state_dir), clock or (lambda: datetime.now(timezone.utc)),
                     deadline_s),
        max_connections=max_connections, max_per_address=max_per_address)
    return server


def serve(state_dir: Path, host: str, port: int) -> None:
    server = make_server(state_dir, host, port)
    log.info("app-actions listening on %s:%s (writes request files only)", host, server.server_address[1])
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


def add_arguments(p: argparse.ArgumentParser) -> None:
    """The options, shared with ``python -m trading_agent app-actions`` (cli) so there is one copy."""
    p.add_argument("--state-dir", default="state", help="the state folder (default: state)")
    p.add_argument("--host", default=os.environ.get("APP_ACTIONS_HOST") or "127.0.0.1")
    p.add_argument("--port", type=int, help=f"default: {DEFAULT_PORT}")


def _is_loopback(host: str) -> bool:
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def run(args: argparse.Namespace) -> int:
    if not _is_loopback(args.host):
        print("Listening beyond this machine: put this behind Tailscale only.", file=sys.stderr)
    port = args.port if args.port is not None else DEFAULT_PORT
    try:
        serve(Path(args.state_dir), args.host, port)
    except (OSError, OverflowError) as e:   # port in use, bad address: one line, no traceback
        print(f"app-actions cannot listen on {args.host}:{port} ({type(e).__name__})", file=sys.stderr)
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    """The service's entry point (``python -m trading_agent.app_actions``): it never imports cli, config or Groww code."""
    p = argparse.ArgumentParser(prog="python -m trading_agent.app_actions",
                                description="the phone app's actions API (writes request files only)")
    add_arguments(p)
    return run(p.parse_args(argv))


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    raise SystemExit(main())
