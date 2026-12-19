#!/usr/bin/env python
"""Browser check of the OLD dashboard's health words against the REAL dashboard handler, with fakes only.

Stage 9 (Task 5) made the engine say "unknown" and "unreadable" in /api/health, /api/freshness and /api/integration, and count skipped
pre-market steps as skipped. This starts the real handler (``ui.App`` + ``make_server``) on a free local port with a fake Groww client and a
throwaway state folder, writes the state files the engine reads (a missing, a good, a hostile and an unreadable heartbeat, pre-market
results with skipped steps, garbage source records and login log), and drives the real page with Playwright (tools/old_page_health_check.js).
No network leaves this machine (a connection that is not to 127.0.0.1 is refused here), no AI, no broker, no order.
Run:  python tools/old_page_health_check.py [--shots DIR]      Needs Node with Playwright and a browser; NOT run by pytest."""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))
from old_page_stage9_check import build  # noqa: E402  (also strips *_proxy, sets REPLAY_WARM=false and refuses non-local connections)


def main() -> int:
    shots = None
    if "--shots" in sys.argv:
        shots = Path(sys.argv[sys.argv.index("--shots") + 1]).resolve()
        shots.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="old-page-health-"))
    try:
        base, srv, app = build(work / "state")
        with mock.patch.dict(os.environ, {"NODE_PATH": subprocess.run(["npm", "root", "-g"], capture_output=True, text=True).stdout.strip()}):
            cmd = ["node", str(ROOT / "tools" / "old_page_health_check.js"), base, str(work / "state")] + ([str(shots)] if shots else [])
            rc = subprocess.run(cmd, cwd=ROOT).returncode
        srv.shutdown()
        srv.server_close()
        return rc
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
