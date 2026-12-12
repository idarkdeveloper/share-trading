"""The paper-first gate and the Enable switch (paper_gate.py, live_approval.api_enable). Fakes only."""
import json
from datetime import timedelta
from types import SimpleNamespace

import pytest

from trading_agent import live_approval as la
from trading_agent import paper_gate as pg

from .test_live_offers import MON_10, World, make, rec


def practice_run(tmp_path, orders=20, days=29):
    """A practice run: ``orders`` practice orders filled, the first ``days`` days ago."""
    w = World()
    _, a = make(tmp_path, w, mode="dry", live_orders=False)
    w.now = MON_10 - timedelta(days=days)
    for i in range(orders):
        w.now = w.now.replace(hour=10, minute=5) + timedelta(days=(days // max(orders, 1)) if i else 0)
        sym = f"S{i:02d}"
        w.prices[sym] = 100.0
        a.approve(a.make_offer(rec(ticker=sym, notional=1_000))["id"], "app")
    return w, a


FUND = {"2026-11-12": 100.0, "2026-12-14": 101.0}          # +1.0% for the window


def card(tmp_path, eq, gate=None, **kw):
    return pg.scorecard(tmp_path, MON_10, equity_fn=lambda: eq, start_cash=100_000, refs=FUND, gate=gate, **kw)


def test_green_when_every_line_passes(tmp_path):
    practice_run(tmp_path)
    c = card(tmp_path, 101_500.0)                           # +1.5% after charges against the fund's +1.0%
    assert c["green"] is True and [x["name"] for x in c["criteria"]] == ["time", "orders", "result", "friction"]
    assert c["orders"] == 20 and round(c["return_pct"], 2) == 1.5 and round(c["fund_pct"], 2) == 1.0


@pytest.mark.parametrize("kw,which", [
    (dict(orders=19), "orders"),
    (dict(orders=20, days=20), "time"),
])
def test_not_green_when_too_few_orders_or_days(tmp_path, kw, which):
    practice_run(tmp_path, **kw)
    c = card(tmp_path, 101_500.0)
    assert c["green"] is False and not next(x for x in c["criteria"] if x["name"] == which)["ok"]


def test_not_green_when_it_trails_the_fund_or_the_data_is_missing_or_the_gate_trips(tmp_path):
    practice_run(tmp_path)
    assert card(tmp_path, 100_500.0)["green"] is False                                   # +0.5% against +1.0%
    assert card(tmp_path, None)["green"] is False                                        # no account value: not a pass
    assert pg.scorecard(tmp_path, MON_10, equity_fn=lambda: 101_500.0, start_cash=100_000, refs={})["green"] is False
    assert card(tmp_path, 101_500.0, gate={"tripped": True, "text": "charges too high"})["green"] is False
    assert card(tmp_path, 101_500.0, gate={"tripped": False})["green"] is True


def test_an_empty_run_is_not_green_and_a_raising_equity_function_is_not_a_pass(tmp_path):
    c = pg.scorecard(tmp_path, MON_10, equity_fn=lambda: (_ for _ in ()).throw(RuntimeError("no price")), start_cash=100_000, refs=FUND)
    assert c["green"] is False and c["since"] is None and c["orders"] == 0


# ------------------------------------------------------------------ the Enable switch
def settings(tmp_path, **kw):
    base = dict(live_approval=True, groww_live_orders=True, auto_trade=False, state_dir=tmp_path)
    base.update(kw)
    return SimpleNamespace(**base)


GREEN = {"green": True, "criteria": [{"name": "time", "ok": True, "text": "ok"}]}
RED = {"green": False, "criteria": [{"name": "orders", "ok": False, "text": "3 of 20 practice orders filled"}]}


def test_enable_needs_a_green_card_the_word_and_the_env_switches(tmp_path):
    s = settings(tmp_path)
    with pytest.raises(ValueError, match="not green yet: 3 of 20"):
        la.api_enable(s, True, "ENABLE", scorecard=RED)
    with pytest.raises(ValueError, match="type ENABLE"):
        la.api_enable(s, True, "yes", scorecard=GREEN)
    with pytest.raises(ValueError, match="GROWW_LIVE_ORDERS is off"):
        la.api_enable(settings(tmp_path, groww_live_orders=False), True, "ENABLE", scorecard=GREEN)
    with pytest.raises(ValueError, match="AUTO_TRADE is on"):
        la.api_enable(settings(tmp_path, auto_trade=True), True, "ENABLE", scorecard=GREEN)
    assert la.effective_mode(s) == "dry"
    r = la.api_enable(s, True, "enable", scorecard=GREEN)
    assert r == {"live_enabled": True, "mode": "live"} and la.effective_mode(s) == "live"


def test_disable_is_always_allowed_and_off_means_off(tmp_path):
    s = settings(tmp_path)
    la.api_enable(s, True, "ENABLE", scorecard=GREEN)
    assert la.api_enable(s, False) == {"live_enabled": False, "mode": "dry"}
    with pytest.raises(ValueError, match="switched off"):
        la.api_enable(settings(tmp_path, live_approval=False), True, "ENABLE", scorecard=GREEN)


def test_the_enable_route_is_on_the_live_page_and_the_card_has_the_form():
    from pathlib import Path
    root = Path(__file__).resolve().parents[1] / "trading_agent"
    html = (root / "ui" / "index.html").read_text(encoding="utf-8")
    assert 'id="apr-enable"' in html and "Type ENABLE" in html and 'data-apr="disable"' in html
    assert 'if action == "enable"' in (root / "ui.py").read_text(encoding="utf-8") or 'action == "enable"' in (root / "ui.py").read_text(encoding="utf-8")
