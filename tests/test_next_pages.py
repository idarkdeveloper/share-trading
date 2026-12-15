"""The page services and the page loader (stage 5) through a Node harness: fakes for the network, no browser, no DOM."""
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).parent


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_page_services_and_loader_in_node_harness(tz):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_pages_harness.js")], capture_output=True, text=True, encoding="utf-8",
                       env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 10


# ---- the fixtures under tests/fixtures/next ----------------------------------------------------------------------------------
FIXTURES = sorted((HERE / "fixtures" / "next").glob("*.json"))
SYMBOL = re.compile(r"^SAMPLE-[A-Z]$")
COMPANY = re.compile(r"^Sample Company [A-Z]$")
INVESTOR = re.compile(r"^Sample Investor [A-Za-z]+$")
NAME_KEYS = {"symbol": SYMBOL, "ticker": SYMBOL, "investor": INVESTOR, "watch_investor": INVESTOR}


def _walk(node, path=()):
    """Every (path, key, value) in a JSON value."""
    if isinstance(node, dict):
        for k, v in node.items():
            yield path, k, v
            yield from _walk(v, path + (k,))
    elif isinstance(node, list):
        for i, v in enumerate(node):
            yield from _walk(v, path + (i,))


def _strings(node):
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for k, v in node.items():
            yield k
            yield from _strings(v)
    elif isinstance(node, list):
        for v in node:
            yield from _strings(v)


def _load(p):
    return json.loads(p.read_text(encoding="utf-8"))


def test_every_fixture_holds_only_invented_names_and_no_outside_address():
    assert {p.name for p in FIXTURES} >= {"overview-live.json", "overview-saved.json", "overview-unlinked.json"}
    for p in FIXTURES:
        data = _load(p)
        for path, key, value in _walk(data):
            if key in NAME_KEYS and value not in ("", None):
                assert isinstance(value, str) and NAME_KEYS[key].match(value), f"{p.name}: {key}={value!r}"
            if key in ("investors", "who"):
                assert all(INVESTOR.match(v) for v in value), f"{p.name}: {key}={value!r}"
            if key == "name" and "holdings" in path:
                assert COMPANY.match(value), f"{p.name}: holding name {value!r}"
        for s in _strings(data):
            assert not re.search(r"\S+@\S+\.\S+", s), f"{p.name}: an address-like string {s!r}"
            for m in re.finditer(r"https?://[^\s\"']*", s):
                host = m.group(0).split("//", 1)[1].split("/")[0]
                assert host == "example.invalid" or host.endswith(".example.invalid"), f"{p.name}: {m.group(0)}"


def test_fixture_shapes_are_the_engines_shapes(tmp_path):
    from datetime import datetime

    from trading_agent import health, integration, regime, runner, safety
    from trading_agent.broker import Account
    from trading_agent.live_approval import PUBLIC_FIELDS
    from trading_agent.quiver import DisclosedTrade
    from trading_agent.timezones import IST

    now = datetime(2026, 12, 15, 10, 30, tzinfo=IST)
    live, saved, unlinked = (_load(HERE / "fixtures" / "next" / f"overview-{n}.json") for n in ("live", "saved", "unlinked"))
    rows = [{"symbol": h["symbol"], "name": h["name"], "exchange": h["exchange"], "kind": h["kind"], "maturity": h["maturity"], "qty": h["qty"],
             "sellable_qty": h["sellable_qty"], "avg_price": h["avg_price"], "price": h["price"]} for h in live["holdings"]["holdings"]]
    want = runner._assemble(rows, live["holdings"]["at"])
    for k in want:   # the engine's own totals and rows, to the last digit
        assert live["holdings"][k] == want[k] or k == "holdings", k
    assert [{k: v for k, v in h.items() if k != "price_src"} for h in live["holdings"]["holdings"]] == want["holdings"]
    assert saved["holdings"]["source"] == "saved" and saved["holdings"]["age_trading_days"] == runner.trading_days_old(saved["holdings"]["saved_at"], now)
    assert unlinked["holdings"] == {"linked": False}
    assert set(live["regime"]) == set(regime.compute_regime({})) | {"errors"} and set(live["regime"]["markets"]) == set(regime.SYMBOLS)
    assert set(live["equity"]) == {"days"} and all(set(d) == {"day", "value", "invested"} for d in live["equity"]["days"])
    (tmp_path / safety.WATCH_FILE).write_text("{}", encoding="utf-8")
    assert set(live["freshness"]) == set(safety.freshness(tmp_path, now)) and set(live["freshness"]["watch"]) == set(safety.watch_info(tmp_path, now, True))
    assert set(live["integration"]["line"]) == set(integration.status_line(tmp_path, now))
    row = health._row("x", "X", [], now=now)
    assert all(set(s) == set(row) for s in live["health"]["sources"]) and set(live["health"]["counts"]) == set(health.STATUS_ORDER)
    for fx in (live, saved, unlinked):   # the counts are the sources' own statuses
        counted = {k: sum(1 for s in fx["health"]["sources"] if s["status"] == k) for k in health.STATUS_ORDER}
        assert counted == fx["health"]["counts"]
    assert live["health"]["counts"]["failing"] == 1
    st = live["state"]
    assert set(st["account"]) == set(Account(0.0, 0.0).to_dict())
    assert set(st["deals"][0]) == (set(DisclosedTrade("a", "b", "c", "d", "e", "f", "g", {}).to_dict()) - {"raw"}) | {"status", "client_type", "who"}
    assert set(st["recommendations"][0]) == {"at", "action", "ticker", "headline", "rationale", "confidence", "suggested_notional_usd", "currency", "investor", "index"}
    from trading_agent import forward_telemetry
    assert set(st["forward"]["telemetry"]["gate"]) == set(forward_telemetry.telemetry({}, 0.0)["gate"])
    assert set(live["approvals"]["open"][0]) == set(PUBLIC_FIELDS) | {"remark"}
    assert unlinked["approvals"]["__error"]["status"] == 403 and unlinked["state"]["page"] == "demo"
    assert saved["approvals"] == {"on": False}


def test_integration_and_approvals_top_levels_are_what_the_engine_returns(settings):
    from trading_agent import live_approval
    from trading_agent.broker import LocalPaperBroker
    from trading_agent.ui import App
    live = json.loads((HERE / "fixtures" / "next" / "overview-live.json").read_text(encoding="utf-8"))
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    app = App(settings, broker=LocalPaperBroker(settings.state_dir / "pb.json", starting_cash=1000, price_fn=lambda x: 1.0), dotenv=None)
    assert set(live["integration"]) == set(app.integration())
    settings.live_approval = True
    assert set(live["approvals"]) == set(live_approval.api_state(settings))


def test_deal_sizes_in_the_fixtures_are_forms_the_engine_writes():
    # The size text comes from the sources' own normalisers (nse._norm_deal / _norm_insider, bse, quiver, deal_events); the fixtures' deals were
    # built by calling those. There is no pure function to run backwards, so this pins the forms they write: "N sh", "N sh @ ₹P", "N sh (₹V)",
    # "N sh @ P" (US, no rupee sign), a dollar range, merged "a + b" parts, or empty.
    form = re.compile(r"^(\d[\d,]* sh( @ ₹[\d.,]+| @ [\d.]+| \(₹[\d.,]+\))?|\$[\d,]+ - \$[\d,]+|)$")
    for p in FIXTURES:
        for deal in _load(p)["state"]["deals"]:
            assert all(form.match(part) for part in deal["size"].split(" + ")), f"{p.name}: {deal['size']!r}"


# ---- the Overview's status items: one horizontal, wrapping row, label above its pill -------------------------------------------
def _rule(css: str, selector: str) -> str:
    bare = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    hits = [body for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", bare) if selector in [x.strip() for x in sel.split(",")]]
    assert hits, selector
    return " ".join(hits)


def test_status_items_sit_in_one_wrapping_row_with_the_label_above_the_pill():
    css = (HERE.parent / "trading_agent/ui/next/styles/pages.css").read_text(encoding="utf-8")
    row = _rule(css, ".ov-status-list")
    assert re.search(r"flex-direction:\s*row\b", row) and re.search(r"flex-wrap:\s*wrap\b", row), row
    item = _rule(css, ".ov-status-list li")
    assert re.search(r"flex-direction:\s*column\b", item) and not re.search(r"justify-content:\s*space-between", item), item
