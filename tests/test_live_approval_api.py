"""The dashboard side of live approvals: the API functions, the routes on a Live app, the refusal on the demo page and under
the kill switch. Fakes only (the same World as test_live_offers): no network, no Groww, no real order."""
import time

import pytest

from trading_agent import killswitch
from trading_agent import live_approval as la

from .test_live_offers import make, rec
from .test_ui import _get, _post, two_pages  # noqa: F401  (a fixture: a Live app over HTTP)


@pytest.fixture
def live(two_pages, tmp_path, monkeypatch):
    base, app, fake, settings = two_pages
    w, ap = make(settings.state_dir, mode="live", ddpi_confirmed=True)
    monkeypatch.setattr(la, "approvals_for", lambda s, mode=None: ap)
    monkeypatch.setattr(la, "effective_mode", lambda s: "live" if getattr(s, "live_approval", False) else None)
    settings.live_approval = True
    return base, app, settings, w, ap


def test_off_means_the_page_hides_the_card(two_pages):
    base, app, fake, settings = two_pages
    assert _get(base + "/api/approvals") == (200, {"on": False})
    assert _post(base + "/api/approvals/approve", {"id": "x"})[0] == 400


def test_state_review_approve_and_the_second_press(live):
    base, app, settings, w, ap = live
    o = ap.make_offer(rec(notional=7_600))
    st = _get(base + "/api/approvals")[1]
    assert st["on"] and st["mode"] == "live" and st["open"][0]["id"] == o["id"] and st["budget"]["budget"] == 100_000
    code, r = _post(base + "/api/approvals/review", {"id": o["id"]})
    assert code == 200 and r["ok"] and {c["name"] for c in r["checks"]} >= {"halt", "price", "budget"} and w.placed == []
    code, res = _post(base + "/api/approvals/approve", {"id": o["id"]})
    assert code == 200 and res["offer"]["status"] == "done" and len(w.placed) == 1
    code, err = _post(base + "/api/approvals/approve", {"id": o["id"]})                 # the other channel pressed too
    assert code == 400 and "already done" in err["error"] and len(w.placed) == 1
    st = _get(base + "/api/approvals")[1]
    assert st["positions"]["ITC"]["qty"] == 18 and st["used"] == 7_560.0 and st["approved_today"] == 1


def test_a_slow_order_comes_back_as_started(live):
    base, app, settings, w, ap = live
    o = ap.make_offer(rec())
    w.gate.clear()
    r = la.api_approve(settings, o["id"], ap, wait=0.2)
    assert r == {"started": True}
    w.gate.set()
    for _ in range(200):
        if (ap.book.get(o["id"]) or {}).get("status") == "done":
            break
        time.sleep(0.02)
    assert len(w.placed) == 1 and ap.book.get(o["id"])["status"] == "done"


def test_reject_budget_and_per_order_limit(live):
    base, app, settings, w, ap = live
    o = ap.make_offer(rec())
    assert _post(base + "/api/approvals/reject", {"id": o["id"]})[1]["offer"]["status"] == "rejected"
    assert _post(base + "/api/approvals/reject", {"id": o["id"]})[0] == 400
    code, err = _post(base + "/api/approvals/budget", {"budget": 200_000})
    assert code == 400 and "RAISE" in err["error"]
    code, r = _post(base + "/api/approvals/budget", {"budget": 200_000, "confirm": "raise"})
    assert code == 200 and r["applied"] is False and r["budget"]["budget"] == 100_000 and r["budget"]["pending_raise"]["amount"] == 200_000
    code, r = _post(base + "/api/approvals/budget", {"budget": 60_000})
    assert r["applied"] is True and r["budget"]["budget"] == 60_000 and r["budget"]["pending_raise"] is None
    assert _post(base + "/api/approvals/budget", {"budget": "abc"})[0] == 400
    assert _post(base + "/api/approvals/max-order", {"pct": 25})[0] == 400
    assert _post(base + "/api/approvals/max-order", {"pct": 10})[1]["budget"]["max_order"] == 6_000


def test_the_demo_page_can_never_approve_anything(live):
    base, app, settings, w, ap = live
    o = ap.make_offer(rec())
    assert _get(base + "/demo/api/approvals")[0] == 403
    assert _post(base + "/demo/api/approvals/approve", {"id": o["id"]})[0] == 403
    assert w.placed == []


def test_the_kill_switch_refuses_approving(live):
    base, app, settings, w, ap = live
    o = ap.make_offer(rec())
    killswitch.engage(settings, by="test", broker_fn=lambda: None)
    code, err = _post(base + "/api/approvals/approve", {"id": o["id"]})
    assert code == 403 and "HALT" in err["error"] and w.placed == []
    assert _post(base + "/api/approvals/reject", {"id": o["id"]})[0] == 200          # rejecting stays possible


def test_the_page_has_the_card_and_the_two_step_buttons():
    from pathlib import Path
    html = (Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    assert 'id="approvals-card"' in html and 'data-apr="review"' in html and 'data-apr="approve"' in html
    assert html.count('data-apr="approve"') == 1 and "rv && rv.ok" in html                    # Place shows only after a Review that passed
    assert 'if(b.dataset.apr){ aprClick(b); return; }' in html and "RAISE" in html


def test_enable_over_http_refuses_while_the_scorecard_is_not_green(live):
    base, app, settings, w, ap = live
    code, err = _post(base + "/api/approvals/enable", {"enabled": True, "confirm": "ENABLE"})
    assert code == 400 and "not green yet" in err["error"]
    assert la.read_switch(settings.state_dir).get("live_enabled") is not True
    assert _post(base + "/api/approvals/enable", {"enabled": False})[0] == 200


def test_an_order_that_may_have_reached_groww_is_unknown_on_every_dashboard_route(live):
    from trading_agent.broker import OrderOutcomeUnknown
    base, app, settings, w, ap = live
    o = ap.make_offer(rec(notional=7_600))
    w.fail_with = OrderOutcomeUnknown("AP-ABCDEF123456", TimeoutError("x"))
    code, res = _post(base + "/api/approvals/approve", {"id": o["id"]})
    assert code == 200 and res["started"] is False and res["offer"]["status"] == "unknown"
    assert "may have reached Groww" in res["offer"]["error"]
    w.fail_with = None
    code, err = _post(base + "/api/approvals/approve", {"id": o["id"]})        # the other channel pressed too
    assert code == 400 and "outcome is not known" in err["error"] and "NOT placed" not in err["error"] and w.placed == []
    st = _get(base + "/api/approvals")[1]
    assert st["recent"][0]["status"] == "unknown" and st["open"] == [] and st["positions"] == {}
    code, r = _post(base + "/api/approvals/review", {"id": o["id"]})
    assert code == 200 and r["ok"] is False and [c["ok"] for c in r["checks"]] == [False]
    assert _post(base + "/api/approvals/reject", {"id": o["id"]})[0] == 400


def test_the_legacy_page_words_an_unknown_order_and_never_says_done():
    from pathlib import Path
    html = (Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    assert 'unknown: "outcome NOT KNOWN: check Groww"' in html
    assert 'r.offer.status === "unknown" ? "Outcome not known: the order may have reached Groww. Check Groww now. It will not be sent again."' in html
