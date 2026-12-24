"""The Run buttons of the Strategy lab (stage 9c): the Node harness over the real page, and the words about the old dashboard that are left in the new shell."""
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).parent
NEXT = HERE.parent / "trading_agent" / "ui" / "next"


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_the_run_buttons_in_node_harness(tz):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_strategy_run_harness.js")], capture_output=True, text=True, encoding="utf-8", env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 20


def test_nothing_in_the_new_shell_sends_a_person_back_to_the_current_dashboard():
    """Every page can now do what it used to point elsewhere for. What is left is a comment on where the last-visit marker comes from, never a sentence on a page."""
    left = {}
    for f in sorted(NEXT.rglob("*")):
        if f.is_file() and f.suffix in {".js", ".css", ".html"} and "vendor" not in f.parts:
            for line in f.read_text(encoding="utf-8").splitlines():
                if "current dashboard" in line or "Research tab" in line:
                    left.setdefault(f.relative_to(NEXT).as_posix(), []).append(line.strip())
    assert set(left) <= {"state/last-visit.js", "styles/layout.css"}, left
    assert all(line.startswith(("//", "/*", "*")) for lines in left.values() for line in lines), left
