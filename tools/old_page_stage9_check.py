#!/usr/bin/env python
"""Browser check of the OLD dashboard (trading_agent/ui/index.html) against the REAL dashboard handler, with fakes only.

Stage 9 changed the server's rules (a typed word OFF for switching a safeguard off or the market to US, refusals while trading is
stopped, a typed word RAISE and a 10-minute wait for the per-order limit). This starts the real handler (``ui.App`` +
``make_server``) on a free local port with a fake Groww client, a fake approvals book and a throwaway state folder, then drives the
real page with Playwright (tools/old_page_stage9_check.js). No network leaves this machine (any connection that is not to
127.0.0.1 is refused here), no AI, no broker, no real order. Run:  python tools/old_page_stage9_check.py [--shots DIR]
Needs Node with Playwright and a browser; it is NOT run by pytest."""
from __future__ import annotations

import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
for k in [k for k in os.environ if k.lower().endswith("_proxy")]:
    del os.environ[k]
os.environ["REPLAY_WARM"] = "false"

_real_connect = socket.socket.connect
_real_connect_ex = socket.socket.connect_ex
_real_sendto = socket.socket.sendto


def _is_local(address: object) -> bool:
    host = address[0] if isinstance(address, tuple) else address
    return host in ("127.0.0.1", "::1", "localhost")


def _local_only(self, address, *a, **k):
    if not _is_local(address):
        raise OSError(f"the check does not use the network: {address[0] if isinstance(address, tuple) else address}")
    return _real_connect(self, address, *a, **k)


def _local_only_ex(self, address, *a, **k):          # connect_ex and UDP sendto reach the network without connect(): same rule
    if not _is_local(address):
        raise OSError(f"the check does not use the network: {address[0] if isinstance(address, tuple) else address}")
    return _real_connect_ex(self, address, *a, **k)


def _local_only_sendto(self, data, *args):          # sendto(data, address) or sendto(data, flags, address)
    if not args or not _is_local(args[-1]):
        raise OSError("the check does not use the network (a datagram to a host that is not this computer)")
    return _real_sendto(self, data, *args)


socket.socket.connect = _local_only   # type: ignore[method-assign]
socket.socket.connect_ex = _local_only_ex   # type: ignore[method-assign]
socket.socket.sendto = _local_only_sendto   # type: ignore[method-assign]

from tests.test_live_offers import make  # noqa: E402
from tests.test_ui import _FakeData, _FakeGroww  # noqa: E402
from trading_agent import live_approval as la  # noqa: E402
from trading_agent import runner  # noqa: E402
from trading_agent.config import Settings  # noqa: E402
from trading_agent.ui import App, make_server  # noqa: E402


HOOK = "https://hooks.example.invalid/SECRET-PATH-123"   # a saved webhook (a fake): the page must never show it back


def build(state: Path) -> tuple[str, object, object]:
    settings = Settings(
        anthropic_api_key="test", claude_model="claude-opus-5-5", market="in", data_source="nse", broker="local",
        quiver_api_key="qk", groww_access_token="tok", groww_api_key=None, groww_api_secret=None, groww_totp_secret=None,
        groww_live_orders=True, groww_exchange="NSE", alpaca_key_id=None, alpaca_secret=None,
        alpaca_base_url="https://paper-api.alpaca.markets", watch_investor="Sample Investor One", watch_source="deals",
        paper_starting_cash=80_000, auto_trade=False, resend_api_key=None, notify_email_to=None, notify_email_from="x <a@b.c>",
        notify_webhook_url=HOOK, state_dir=state)
    state.mkdir(parents=True, exist_ok=True)
    (state / ".env").write_text(f"MARKET=in\nGROWW_ACCESS_TOKEN=tok\nGROWW_LIVE_ORDERS=true\nAUTO_TRADE=false\nNOTIFY_WEBHOOK_URL={HOOK}\n", encoding="utf-8")
    fake = _FakeGroww()
    runner.make_groww = lambda s, price_fn=None: fake   # type: ignore[assignment]
    App.holidays = property(lambda self: None)           # type: ignore[assignment,method-assign]
    # The broker stays "local" (never "groww"). What the page needs from "real orders are on" is patched in at the two places the app
    # asks: its own "live orders on" answer, and the memory flag that picks the page's mode. The saved .env still says real orders are on,
    # which is what the server's REAL and OFF rules read. No Groww client of any kind is built (make_groww above is a fake).
    App._live_orders_on = lambda self: True              # type: ignore[assignment,method-assign]
    app = App(settings, broker=fake, data=_FakeData([]), dotenv=state / ".env")
    app._switch_market = lambda market: setattr(settings, "market", market)   # type: ignore[method-assign]  # no data or price rebuild: nothing to fetch, and the broker stays local
    w, ap = make(state, mode="live", ddpi_confirmed=True)
    settings.live_approval = True
    la.approvals_for = lambda s, mode=None: ap           # type: ignore[assignment]
    la.effective_mode = lambda s: "live"                 # type: ignore[assignment]
    srv = make_server(app, "127.0.0.1", 0)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{srv.server_address[1]}", srv, app


def main() -> int:
    shots = None
    if "--shots" in sys.argv:
        shots = Path(sys.argv[sys.argv.index("--shots") + 1]).resolve()
        shots.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="old-page-check-"))
    try:
        base, srv, app = build(work / "state")
        with mock.patch.dict(os.environ, {"NODE_PATH": subprocess.run(["npm", "root", "-g"], capture_output=True, text=True).stdout.strip()}):
            cmd = ["node", str(ROOT / "tools" / "old_page_stage9_check.js"), base, str(work / "state")] + ([str(shots)] if shots else [])
            rc = subprocess.run(cmd, cwd=ROOT).returncode
        srv.shutdown()
        srv.server_close()
        return rc
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
