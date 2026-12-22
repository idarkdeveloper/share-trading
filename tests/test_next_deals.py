"""The deals services (stage 6) through a Node harness: fakes for the network, no browser, no DOM."""
import json
import os
import shutil
import subprocess
from pathlib import Path

from tests.next_fixture_compare import assert_same

import pytest

HERE = Path(__file__).parent


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_deals_services_in_node_harness(tz):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_deals_harness.js")], capture_output=True, text=True, encoding="utf-8",
                       env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 180


# ---- the approvals fixtures (stage 6, task 2): built by the engine's own code, and checked against it -------------------------------
FIXTURE = HERE / "fixtures" / "next" / "deals-approvals.json"
MODEL = HERE.parent / "trading_agent" / "ui" / "next" / "pages" / "approvals-model.js"


def _fx():
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def test_deals_approvals_fixture_is_what_the_engine_builds(tmp_path):
    """The saved file is rebuilt from live_offers.Approvals and live_approval's own API functions over invented input, to the last digit."""
    from tests import next_deals_answers as built
    want = built.build(tmp_path)["deals-approvals"]
    assert_same(_fx(), json.loads(json.dumps(want)))


def test_the_approvals_fixture_shapes_are_the_engines_shapes(tmp_path):
    from trading_agent import killswitch
    from trading_agent import live_approval as la
    from tests import next_deals_answers as built
    fx = _fx()
    top = set(la.api_state(built._settings(tmp_path / "s", live_approval=True), built._dry_book(tmp_path / "d")[1]))
    for k in ("dry", "auto", "live", "dry_raise"):
        assert set(fx[k]) == top, k
        for o in fx[k]["open"] + fx[k]["recent"]:
            assert set(o) == set(la.PUBLIC_FIELDS) | {"remark"}, k
    assert fx["off"] == {"on": False}
    assert fx["demo"]["__error"]["status"] == 403
    for k in ("review_ok", "review_blocked", "review_auto", "review_live_ok"):
        assert set(fx[k]) == {"offer", "price", "cash", "ok", "checks", "budget"}, k
        assert all(set(c) == {"name", "ok", "text"} for c in fx[k]["checks"]), k
    assert set(fx["review_gone"]) == {"offer", "price", "cash", "ok", "checks", "budget"} and fx["review_gone"]["cash"] is None
    assert set(fx["approve_done"]) == {"started", "offer"} and fx["approve_done"]["started"] is False
    assert fx["approve_started"] == {"started": True}
    assert {fx[k]["__error"]["status"] for k in ("approve_unreviewed", "reject_twice")} == {400} and fx["approve_halted"]["__error"]["status"] == 403
    assert fx["approve_halted"]["__error"]["message"].startswith(killswitch.reason(tmp_path / "none-set", "x") or "HALT is set")
    # the review time is NOT in what the engine tells the page: the model counts the page's own record of when the answer arrived
    assert "reviewed_at" not in la.PUBLIC_FIELDS and all("reviewed_at" not in fx[k]["offer"] for k in ("review_ok", "review_blocked", "review_live_ok"))


def test_the_approvals_fixtures_hold_every_state_the_engine_produces(tmp_path):
    fx = _fx()
    assert [o["status"] for o in fx["dry"]["open"]] == ["pending", "pending"] and {o["mode"] for o in fx["dry"]["open"] + fx["dry"]["recent"]} == {"dry"}
    assert {o["status"] for o in fx["dry"]["recent"]} == {"done", "rejected", "expired", "failed"}
    assert [(o["side"], o["symbol"]) for o in fx["dry"]["open"]] == [("buy", "SAMPLE-A"), ("sell", "SAMPLE-B")] and set(fx["dry"]["positions"]) == {"SAMPLE-B"}
    assert fx["dry"]["scorecard"]["green"] is False and fx["live"]["scorecard"] is None
    assert fx["live"]["mode"] == "live" and fx["live"]["live_enabled"] is True and fx["live"]["live_orders_flag"] is True
    assert [o["status"] for o in fx["live"]["open"]] == ["pending"] and [o["status"] for o in fx["live"]["recent"]] == ["placed"]
    assert fx["auto"]["auto_trade"] is True and fx["dry"]["auto_trade"] is False and fx["auto"]["open"] == fx["dry"]["open"]
    assert fx["review_ok"]["ok"] is True and fx["review_blocked"]["ok"] is False and fx["review_auto"]["ok"] is False
    assert [c["name"] for c in fx["review_blocked"]["checks"] if not c["ok"]] == ["price"] and [c["name"] for c in fx["review_auto"]["checks"] if not c["ok"]] == ["switches"]
    assert fx["review_ok"]["offer"]["id"] == fx["dry"]["open"][0]["id"] and fx["review_live_ok"]["offer"]["id"] == fx["live"]["open"][0]["id"]
    assert fx["state_halted"]["halt"]["text"].startswith("HALT is set") and fx["state_live"]["halt"] is None
    assert fx["state_auto"]["settings"]["auto_trade_persisted"] is True and fx["state_auto"]["settings"]["auto_trade"] is True and fx["state_live"]["settings"]["auto_trade_persisted"] is False   # the state beside the "auto" approvals, built by the engine with AUTO_TRADE on
    assert fx["dry_raise"]["budget"]["pending_raise"] == {"amount": 150000.0, "effective_at": "2026-12-15T10:40:00+05:30"}
    for o in fx["dry"]["open"] + fx["live"]["open"]:
        assert len(o["id"]) == 12 and o["code"] == o["id"][:4].upper() and o["code"].isalnum()


def test_the_halt_in_the_state_fixture_is_what_the_dashboard_writes(tmp_path):
    from tests import next_deals_answers as built
    from trading_agent.broker import LocalPaperBroker
    from trading_agent.ui import App
    s, halt = built._stopped(tmp_path / "h")
    app = App(s, broker=LocalPaperBroker(tmp_path / "pb.json", starting_cash=1000, price_fn=lambda x: 1.0), dotenv=None)
    assert app._halt() == halt == _fx()["state_halted"]["halt"] | {"at": halt["at"]} and set(halt) == {"at", "by", "cancel_gtt", "text"}


def test_the_mode_sentences_on_the_page_are_the_engines(tmp_path):
    """Each sentence of Approvals._mode_problem appears verbatim in the model, and the model's pairing of mode and sentence is the engine's."""
    from tests import next_deals_answers as built
    from trading_agent.live_offers import Approvals
    src = MODEL.read_text(encoding="utf-8")
    w = built.World()
    seen = set()
    for mine, theirs in (("live", "dry"), ("dry", "live"), ("live", None), ("dry", "paper")):
        ap = Approvals(tmp_path / mine, w.deps(), mode=mine, live_orders=True)
        text = ap._mode_problem({"mode": theirs})
        assert text and text in src, text
        seen.add(text)
    assert len(seen) == 3 and Approvals(tmp_path / "x", w.deps(), mode="dry")._mode_problem({"mode": "dry"}) is None


def test_the_check_words_the_page_shows_are_the_engines_own():
    """The model shows each check's `text` as the engine wrote it; it never writes one of its own. The one sentence it adds to a failed review
    is 'Blocked: ' and the engine's text."""
    src = MODEL.read_text(encoding="utf-8")
    fx = _fx()
    for k in ("review_blocked", "review_auto"):
        for c in fx[k]["checks"]:
            assert c["text"] not in src, c["text"]


def test_the_order_words_are_the_specs_and_the_engines_statuses_are_all_covered():
    import re
    src = MODEL.read_text(encoding="utf-8")
    for word in ("Awaiting approval", "Pending checks", "Blocked: ", "Submitted: placing", "Submitted: placed, not filled yet", "Confirmed: filled ", "Submitted: placed but nothing filled",
                 "Rejected by the broker: NOT placed", "Not placed in the practice account", "Rejected: nothing placed", "Expired: nothing placed", "Outcome not known: check Groww", "Unknown: ", "Unknown: checking",
                 "The engine did not say whether the order went.", "and in your messages"):
        assert word in src, word
    assert "Telegram" not in src and "No answer from the engine" not in src
    # the engine has no single list of statuses: they are the words assigned to an offer's `status` in live_offers.py
    eng = (HERE.parent / "trading_agent" / "live_offers.py").read_text(encoding="utf-8")
    found = set(re.findall(r'(?:status\s*=\s*|"status":\s*)"(\w+)"', eng)) | set(re.findall(r'"done" if .* else "(\w+)"', eng))
    assert found == {"pending", "executing", "placed", "done", "failed", "rejected", "expired", "unknown"}, found
    for status in found:
        assert re.search(rf'"{status}"', src), status
    assert "Paper trading only" not in src


def test_every_engine_refusal_of_approve_is_in_the_fixture_and_the_exception_case_is_the_engines(tmp_path):
    fx = _fx()
    refusals = fx["approve_refusals"]
    assert len(refusals) >= 17 and all(v["__error"]["status"] == 400 for v in refusals.values())
    assert len({v["__error"]["message"] for v in refusals.values()}) == len(refusals)
    err = fx["approve_exception"]["__error"]
    assert err["status"] == 400 and err["message"].startswith("PermissionError: ") and fx["approve_exception_offer"]["status"] == "executing"
    assert not fx["approve_exception_offer"]["filled"]   # the order went, the one write that records it failed, the engine said 400
    assert [o["status"] for o in fx["executing"]["recent"]] == ["executing"]
    assert fx["approve_halted"]["__error"]["status"] == 403 and fx["approve_halted"]["__error"]["message"].startswith("HALT is set since ")


def test_no_page_wording_could_pass_for_one_click_or_for_practice_when_real():
    src = MODEL.read_text(encoding="utf-8").lower()
    assert "one-click" not in src and "one click" not in src and "paper trading only" not in src
    assert "date.now" not in src and "new date()" not in src
