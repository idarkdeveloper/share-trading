"""The phone web app's pure logic runs under node (tests/js); its files obey the page's safety rules."""
import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "trading_agent" / "webapp"


SLOPPY = [r"\beval\s*\(", r"(?<![\w.])Function\s*\(", r"\bset(Timeout|Interval)\s*\(\s*[\"'`]",
          r"setAttribute\(\s*[\"'](on\w+|style|href|src)[\"']\s*,\s*(?![\"'])"]


def _node_major():
    node = shutil.which("node")
    if node is None:
        return None
    out = subprocess.run([node, "--version"], capture_output=True, text=True, check=False).stdout.strip()
    m = re.match(r"v(\d+)", out)
    return int(m.group(1)) if m else None


_NODE = _node_major()


@pytest.mark.skipif(_NODE is None or _NODE < 20, reason=f"needs node 20 or newer (found: {_NODE})")
def test_node_unit_tests_pass():
    files = sorted(str(p) for p in (ROOT / "tests" / "js").glob("*.test.mjs"))   # explicit files: old node has no globs
    assert files
    r = subprocess.run(["node", "--test", *files], cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stdout + r.stderr


def test_package_json_marks_the_scripts_as_modules_and_is_not_served():
    from trading_agent.app_api import WEB_FILES
    assert json.loads((WEB / "package.json").read_text(encoding="utf-8")) == {"type": "module"}
    assert "/package.json" not in WEB_FILES and all(name != "package.json" for name, _ in WEB_FILES.values())


@pytest.mark.parametrize("name", ["app.js", "logic.js"])
def test_scripts_never_use_html_injecting_apis(name):
    text = (WEB / name).read_text(encoding="utf-8")
    for bad in ("innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function"):
        assert bad not in text, f"{name} uses {bad}"
    for pattern in SLOPPY:
        assert not re.search(pattern, text), f"{name} matches {pattern}"


def test_scan_patterns_catch_the_bad_forms():
    bad = ["eval (x)", "Function('a')", "setTimeout('x()', 1)", "n.setAttribute('href', v)", "n.setAttribute(\"onclick\", f)"]
    assert all(any(re.search(p, b) for p in SLOPPY) for b in bad)
    assert not any(re.search(p, "setTimeout(() => 1, 5); el.setAttribute(k, v); x.setAttribute('type', 'a')") for p in SLOPPY)


def test_page_has_no_inline_script_style_or_handlers():
    html = (WEB / "index.html").read_text(encoding="utf-8")
    assert not re.search(r"<script(?![^>]*\bsrc=)", html)
    assert "<style" not in html and "style=" not in html
    assert not re.search(r"\son\w+\s*=", html)
    assert '<script type="module" src="/app.js">' in html and '<main id="app">' in html
    assert "<noscript>" in html


def test_scripts_log_nothing_and_keep_the_secret_out_of_urls():
    text = (WEB / "app.js").read_text(encoding="utf-8")
    assert "console." not in text
    assert not re.search(r"(fetch|location)[^\n]*secret", text)
