"""The System health page (stage 9, part B): the read-only service of the new shell (task 9) and, later, the pure model over fixtures the real engine built
with fakes (task 10), through a Node harness (fakes for the network, no browser)."""
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).parent


def _run_harness(tz, check_only=None):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    env = {**os.environ, "TZ": tz}
    if check_only:
        env["CHECK_ONLY"] = check_only
    r = subprocess.run([node, str(HERE / "next_health_harness.js")], capture_output=True, text=True, encoding="utf-8", env=env)
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    return out


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_health_service_and_model_in_node_harness(tz):
    """The service checks of task 9 (and the pure model's checks of task 10), in two zones: nothing in either may depend on the browser's own."""
    out = _run_harness(tz)
    assert out["n"] >= 7
