"""The Screener page (stage 8b), task 1: the read-only service of the new shell, through a Node harness (fakes for the network, no browser).
Later tasks add the fixtures built by the real screener and the page's pure model to this file."""
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).parent


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_screener_service_in_node_harness(tz):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_screener_harness.js")], capture_output=True, text=True, encoding="utf-8",
                       env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 2
