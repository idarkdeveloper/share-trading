"""The Settings page (stage 9, part C), task 13: the sending side of the new shell, through a Node harness (fakes for the network, no browser): the Api client's third
frozen list (`settingsPost`, seven exact paths) and the settings service (each card sends its own keys only; the typed words only when the caller passes them)."""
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
    r = subprocess.run([node, str(HERE / "next_settings_harness.js")], capture_output=True, text=True, encoding="utf-8", env=env)
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    return out


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_settings_client_list_and_service_in_node_harness(tz):
    """The Api client's third list and the service's checks, in two zones: nothing in either may depend on the browser's own."""
    out = _run_harness(tz)
    assert out["n"] >= 20
