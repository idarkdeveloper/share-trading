"""Limits shared by the two phone-facing servers (``app_api`` and ``app_actions``): standard library only.

Both run before any secret is checked, so a stranger on the network can open connections. Two defences:

* an absolute deadline: the request line, headers and body must all arrive within ``DEADLINE_S`` of the connection
  being taken up, however often a client drips a byte (the per-read timeout alone never fires for a client that keeps
  sending); then the socket is closed;
* a cap on simultaneous connections (``MAX_CONNECTIONS``, below the unit's TasksMax=64): one more is closed at once and
  no thread is started for it, so a flood of idle sockets cannot use up the threads the owner's Stop needs."""

from __future__ import annotations

import io
import logging
import socket
import sys
import threading
import time
from http.server import ThreadingHTTPServer
from socketserver import StreamRequestHandler
from typing import Any

log = logging.getLogger(__name__)

DEADLINE_S = 10.0
MAX_CONNECTIONS = 48


class _DeadlineReader(io.RawIOBase):
    """Reads a socket, each read waiting no longer than the per-read timeout nor than what is left of the deadline."""

    def __init__(self, sock: socket.socket, deadline: float, per_read: float | None) -> None:
        self._sock, self._deadline, self._per_read = sock, deadline, per_read

    def readable(self) -> bool:
        return True

    def readinto(self, b: Any) -> int:
        left = self._deadline - time.monotonic()
        if left <= 0:
            raise TimeoutError("request deadline passed")
        self._sock.settimeout(left if self._per_read is None else min(self._per_read, left))
        try:
            return self._sock.recv_into(b)
        finally:
            try:
                self._sock.settimeout(self._per_read)   # the reply is written with the usual timeout
            except OSError:
                pass


class DeadlineMixin(StreamRequestHandler):
    """Put before ``BaseHTTPRequestHandler``: every read of the request is bounded by one absolute deadline."""

    deadline_s: float = DEADLINE_S

    def setup(self) -> None:
        born = time.monotonic()
        super().setup()
        old = self.rfile
        self.rfile = io.BufferedReader(_DeadlineReader(self.connection, born + self.deadline_s, self.timeout))
        old.close()   # it holds a reference to the socket that would keep it open


class LimitedServer(ThreadingHTTPServer):
    """A threading server that serves at most ``max_connections`` connections at once."""

    daemon_threads = True

    def __init__(self, *args: Any, max_connections: int = MAX_CONNECTIONS, **kwargs: Any) -> None:
        self._slots = threading.BoundedSemaphore(max_connections)
        super().__init__(*args, **kwargs)

    def process_request(self, request: Any, client_address: Any) -> None:
        if not self._slots.acquire(blocking=False):
            self.shutdown_request(request)   # closed at once; no thread waits on it
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self._slots.release()
            raise

    def process_request_thread(self, request: Any, client_address: Any) -> None:
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._slots.release()

    def handle_error(self, request: Any, client_address: Any) -> None:
        """The standard hook prints a full traceback (exception text included) to stderr: log the type name only."""
        exc = sys.exc_info()[1]
        log.error("phone server: unhandled %s", type(exc).__name__)
