"""The display components (figures, freshness, mode, analysis, risk) through a Node harness: no browser, no DOM."""
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).parent


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_components_in_node_harness(tz):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_components_harness.js")], capture_output=True, text=True, encoding="utf-8",
                       env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 9


def test_components_are_linked_in_order_and_the_stylesheet_never_restyles_glass():
    html = (HERE.parent / "trading_agent/ui/next/index.html").read_text(encoding="utf-8")
    names = ["format", "icons", "status-badge", "freshness", "metric-card", "mode-banner", "empty-state", "analysis-card", "risk-panel", "data-table", "filter-bar",
             "confirmation-dialog", "detail-drawer", "toast", "chart-panel", "bar-list", "sparkline", "section"]
    pos = [html.index(f"/next/static/components/{n}.js") for n in names]
    assert pos == sorted(pos) and pos[-1] < html.index("/next/static/app.js")
    assert html.index("styles/layout.css") < html.index("styles/components.css") < html.index("styles/tables.css") < html.index("styles/charts.css") < html.index("styles/pages.css")
    import re
    for name in ("components", "tables", "charts", "pages"):
        css = (HERE.parent / f"trading_agent/ui/next/styles/{name}.css").read_text(encoding="utf-8")
        for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", re.sub(r"/\*.*?\*/", "", css, flags=re.S)):
            if "glass" in sel:
                assert "background" not in body and "backdrop-filter" not in body, (name, sel)


def test_a_toneless_metric_value_uses_the_text_colour():
    css = (HERE.parent / "trading_agent/ui/next/styles/components.css").read_text(encoding="utf-8")
    assert '.metric[data-tone="none"] .metric-value { color: var(--text); }' in css


def test_tables_css_uses_tokens_only_and_keeps_rows_flat():
    import re
    css = (HERE.parent / "trading_agent/ui/next/styles/tables.css").read_text(encoding="utf-8")
    bare = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    assert not re.findall(r"#[0-9A-Fa-f]{3,8}\b|rgba?\(", bare), "colours must come from the tokens"
    assert "backdrop-filter" not in bare and "animation" not in bare and "transition" not in bare
    for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", bare):
        if re.search(r"\b(tr|td|th|tbody)\b", sel):
            assert "background" not in body or "var(--" in body, sel   # no glass or blur on rows
    assert re.search(r"\.table-box\s*\{[^}]*overflow-x:\s*auto", bare)
    assert re.search(r"position:\s*sticky", bare)


def test_charts_css_uses_tokens_only_and_never_stacks_blur():
    import re
    css = (HERE.parent / "trading_agent/ui/next/styles/charts.css").read_text(encoding="utf-8")
    bare = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    assert not re.findall(r"#[0-9A-Fa-f]{3,8}\b|rgba?\(", bare), "colours must come from the tokens"
    assert "animation" not in bare and "transition" not in bare
    rules = re.findall(r"([^{}]+)\{([^{}]*)\}", bare)
    for sel, body in rules:
        if "backdrop" in sel:       # the dialog backdrop and the scrims are plain dim layers
            assert "blur" not in body, sel
        if "glass" in sel:
            assert "background" not in body
    blur = [sel.strip() for sel, body in rules if "backdrop-filter" in body and "blur" in body]
    assert blur == [], blur          # blur comes only from the .glass-dense class in tokens.css
    # glass backgrounds and blur belong to tokens.css alone: charts.css has no rule about [data-dialog-open] or the drawer's background
    assert not any("[data-dialog-open]" in sel for sel, _ in rules)
    assert not any(".detail-drawer" in sel and ("background" in body or "backdrop-filter" in body) for sel, body in rules)
    html = (HERE.parent / "trading_agent/ui/next/components/confirmation-dialog.js").read_text(encoding="utf-8")
    assert "confirm-dialog glass-dense" in html
    assert "detail-drawer glass-dense" in (HERE.parent / "trading_agent/ui/next/components/detail-drawer.js").read_text(encoding="utf-8")


def test_the_chart_library_is_the_vendored_one_the_server_really_serves():
    from trading_agent import ui
    html = (HERE.parent / "trading_agent/ui/next/index.html").read_text(encoding="utf-8")
    lib = '<script src="/static/lightweight-charts.js"></script>'
    assert lib in html and html.index(lib) < html.index("/next/static/components/chart-panel.js")
    assert "/static/lightweight-charts.js" in ui.STATIC_FILES
    assert "http://" not in html and "https://" not in html
    src = (HERE.parent / "trading_agent/ui/next/components/chart-panel.js").read_text(encoding="utf-8")
    assert "http://" not in src and "https://" not in src


def test_while_a_dialog_is_open_the_drawer_below_goes_solid_and_the_rule_lives_in_tokens_css():
    import re
    css = (HERE.parent / "trading_agent/ui/next/styles/tokens.css").read_text(encoding="utf-8")
    bare = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    rules = re.findall(r"([^{}]+)\{([^{}]*)\}", bare)
    hits = [(sel, body) for sel, body in rules if "[data-dialog-open]" in sel and ".detail-drawer" in sel]
    assert hits, "tokens.css must hold the one-blur-at-a-time rule for the drawer"
    for sel, body in hits:
        assert "background: var(--solid)" in body and "backdrop-filter: none" in body and "-webkit-backdrop-filter: none" in body
        assert "glass-dense" in sel   # specific enough to beat .glass-dense
