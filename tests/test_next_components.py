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
    names = ["format", "markets", "icons", "status-badge", "freshness", "metric-card", "mode-banner", "empty-state", "analysis-card", "risk-panel", "data-table", "filter-bar",
             "confirmation-dialog", "detail-drawer", "toast", "chart-panel", "candle-chart", "fan-chart", "bar-list", "sparkline", "section", "file-save"]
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


def test_the_shells_rule_for_a_foreign_stock_is_the_engines(tmp_path):
    """components/markets.js copies trading_agent/markets.py: the endings, the names, exchanges and currencies, what a typed code becomes, and the engine's own note."""
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    from trading_agent import markets as M
    codes = ["AAPL.US", " aapl.us ", "VOD.L", "7203.T", "SAMPLE-A", "SAMPLE.BO", "SAMPLE.NS", "US", ".US", ".L", ".T", " .t ", "A.B.US", "BRK.B", "X.USA", "", "  ", "M&M", "aapl"]
    picks = ["US", "UK", "JP", "IN", "us", "", "XX", None]
    src = (f"const M = require({json.dumps(str(HERE.parent / 'trading_agent/ui/next/components/markets.js'))});"
           f"const codes = {json.dumps(codes)}, picks = {json.dumps(picks)};"
           "console.log(JSON.stringify({keys: M.KEYS, info: M.KEYS.map(M.info), note: M.NOTE, of: codes.map(M.of), qualify: codes.map((c) => picks.map((p) => M.qualify(c, p)))}));")
    got = json.loads(subprocess.run([node, "-e", src], capture_output=True, text=True, encoding="utf-8", timeout=60, check=True).stdout)
    assert got["keys"] == list(M.MARKETS)
    assert got["info"] == [{"market": k, "suffix": m["suffix"], "name": m["name"], "exchange": m["exchange"], "currency": m["currency"]} for k, m in M.MARKETS.items()]
    assert got["note"] == M.VIEW_ONLY_NOTE
    assert got["of"] == [M.foreign_market(c) for c in codes]
    assert got["qualify"] == [[M.qualify(c, p) for p in picks] for c in codes]


def test_the_rule_for_a_foreign_stock_is_written_once_and_loads_before_the_services():
    nxt = HERE.parent / "trading_agent/ui/next"
    html = (nxt / "index.html").read_text(encoding="utf-8")
    assert html.count('src="/next/static/components/markets.js"') == 1
    assert html.index("components/markets.js") < html.index("services/service-util.js")
    src = (nxt / "components/markets.js").read_text(encoding="utf-8")
    assert src.count("//#region registration") == 1 and 'publish("Markets", Object.freeze({' in src
    for banned in ("/api/", "/demo", "fetch(", "localStorage", "sessionStorage", "document", "new Date"):
        assert banned not in src, banned
    import re
    for f in nxt.rglob("*.js"):   # no other file decides by an ending of its own (the Screener's model only leaves the ending out of a code it draws under a market's name)
        if f.name not in ("markets.js", "screener-model.js"):
            assert not re.search(r"""US\|L\|T|["']\.(?:US|L|T)["']""", f.read_text(encoding="utf-8")), f.name


def test_the_icons_are_filled_material_shapes_with_their_licence_beside_the_other_vendored_files():
    """The same Material Icons as the phone app: one filled drawing for each of the eight pages and each tile, no outline stroke, no colour of its own."""
    import re
    ui = HERE.parent / "trading_agent/ui"
    src = (ui / "next/components/icons.js").read_text(encoding="utf-8")
    paths = dict(re.findall(r"^    ([a-z]+): '(<.*>)',?$", src, flags=re.M))
    assert set(paths) == {"overview", "portfolio", "deals", "research", "strategy", "replay", "screener", "health", "value", "change", "cash", "holdings", "practice"}
    for key, markup in paths.items():
        assert re.fullmatch(r'(?:<(?:path|circle)(?: (?:d|cx|cy|r)="[^"<>]+")+/>)+', markup), key
    assert 'fill="currentColor"' in src and "stroke" not in src
    assert "Apache License" in (ui / "vendor/material-icons.LICENSE").read_text(encoding="utf-8")
