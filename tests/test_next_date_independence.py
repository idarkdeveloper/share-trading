"""Every Node harness of the new laptop dashboard must pass with the real date moved far forward: no label may read the real clock (it must use the clock it is given)."""
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).parent
HARNESSES = sorted(p.name for p in HERE.glob("next_*_harness.js"))


def test_the_harness_list_is_not_empty():
    assert len(HARNESSES) >= 7 and {"next_pages_harness.js", "next_strategy_harness.js", "next_health_harness.js", "next_health_page_harness.js", "next_settings_harness.js"} <= set(HARNESSES)


@pytest.mark.parametrize("name", HARNESSES)
def test_a_harness_passes_with_the_date_moved_to_2031(name):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, "-r", str(HERE / "node_fake_date.js"), str(HERE / name)], capture_output=True, text=True, encoding="utf-8",
                       env={**os.environ, "TZ": "Asia/Kolkata", "NODE_OPTIONS": ""})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
