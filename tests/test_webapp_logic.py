"""The phone web app's pure logic runs under node (tests/js); its files obey the page's safety rules."""
import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "trading_agent" / "webapp"


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_node_unit_tests_pass():
    r = subprocess.run(["node", "--test", "tests/js/*.test.mjs"], cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stdout + r.stderr


@pytest.mark.parametrize("name", ["app.js", "logic.js"])
def test_scripts_never_use_html_injecting_apis(name):
    text = (WEB / name).read_text(encoding="utf-8")
    for bad in ("innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function"):
        assert bad not in text, f"{name} uses {bad}"


def test_page_has_no_inline_script_style_or_handlers():
    html = (WEB / "index.html").read_text(encoding="utf-8")
    assert not re.search(r"<script(?![^>]*\bsrc=)", html)
    assert "<style" not in html and "style=" not in html
    assert not re.search(r"\son\w+\s*=", html)
    assert '<script type="module" src="/app.js">' in html and '<main id="app">' in html


def test_scripts_log_nothing_and_keep_the_secret_out_of_urls():
    text = (WEB / "app.js").read_text(encoding="utf-8")
    assert "console." not in text
    assert not re.search(r"(fetch|location)[^\n]*secret", text)
