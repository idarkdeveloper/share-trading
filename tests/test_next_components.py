"""The display components (figures, freshness, mode, analysis, risk) through a Node harness: no browser, no DOM."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).parent


def test_components_in_node_harness():
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_components_harness.js")], capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 9


def test_components_are_linked_in_order_and_the_stylesheet_never_restyles_glass():
    html = (HERE.parent / "trading_agent/ui/next/index.html").read_text(encoding="utf-8")
    names = ["format", "status-badge", "freshness", "metric-card", "mode-banner", "empty-state", "analysis-card", "risk-panel"]
    pos = [html.index(f"/next/static/components/{n}.js") for n in names]
    assert pos == sorted(pos) and pos[-1] < html.index("/next/static/app.js")
    assert html.index("styles/layout.css") < html.index("styles/components.css")
    css = (HERE.parent / "trading_agent/ui/next/styles/components.css").read_text(encoding="utf-8")
    import re
    for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", re.sub(r"/\*.*?\*/", "", css, flags=re.S)):
        if "glass" in sel:
            assert "background" not in body and "backdrop-filter" not in body, sel
