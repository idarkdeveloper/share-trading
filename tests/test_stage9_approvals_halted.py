"""Stage 9, D1: while trading is stopped (the kill switch), real-order approvals cannot be enabled and neither the budget nor the
per-order limit can be raised; disabling and lowering still work. The refusals are inside the engine functions, so every caller is
covered. Fakes only: no Groww client is ever built, no network, no real order."""
import json

import pytest

from trading_agent import killswitch
from trading_agent import live_approval as la
from trading_agent import live_offers as lo

from .test_live_approval_api import live  # noqa: F401  (a fixture: a Live app over HTTP with fake approvals)
from .test_live_offers import MON_10
from .test_ui import _get, _post, two_pages  # noqa: F401  (a fixture the `live` one needs)

GREEN = {"green": True, "criteria": [{"name": "x", "ok": True, "text": "fine"}]}


@pytest.fixture
def armed(live, monkeypatch):  # noqa: F811
    """Every condition for Enable met except the stop: a green card, live orders on, automatic trading off."""
    base, app, settings, w, ap = live
    import trading_agent.groww as groww
    import trading_agent.runner as runner

    def boom(*a, **k):
        raise AssertionError("a Groww client was built")
    monkeypatch.setattr(groww.GrowwBroker, "__init__", boom)
    monkeypatch.setattr(runner, "make_groww", boom)
    monkeypatch.setattr(la, "scorecard_for", lambda s, now=None: GREEN)
    settings.groww_live_orders, settings.auto_trade = True, False
    return base, app, settings, w, ap


def _halt(settings):
    killswitch.engage(settings, by="test", broker_fn=lambda: None)


def _bytes(settings, name):
    p = settings.state_dir / name
    return p.read_bytes() if p.exists() else None


def _files(settings):
    return {n: _bytes(settings, n) for n in (la.SWITCH_FILE, lo.BUDGET_FILE)}


def test_enable_is_refused_while_stopped_and_the_switch_file_is_unchanged(armed):
    base, app, settings, w, ap = armed
    before = _files(settings)
    _halt(settings)
    code, err = _post(base + "/api/approvals/enable", {"enabled": True, "confirm": "ENABLE"})
    assert code == 403 and "HALT is set" in err["error"] and "enable real orders" in err["error"]
    assert _files(settings) == before and la.read_switch(settings.state_dir).get("live_enabled") is not True


def test_enable_works_when_not_stopped_with_the_same_conditions(armed):
    base, app, settings, w, ap = armed
    code, r = _post(base + "/api/approvals/enable", {"enabled": True, "confirm": "ENABLE"})
    assert code == 200 and r["live_enabled"] is True


def test_the_stop_comes_before_the_other_enable_checks_and_the_word(armed):
    base, app, settings, w, ap = armed
    _halt(settings)
    for body in ({"enabled": True}, {"enabled": True, "confirm": "no"}, {"enabled": True, "confirm": " enable "}):
        assert _post(base + "/api/approvals/enable", body)[0] == 403
    settings.auto_trade = True                                            # even a request that would fail anyway says why it is stopped
    assert _post(base + "/api/approvals/enable", {"enabled": True, "confirm": "ENABLE"})[0] == 403


def test_disable_still_works_while_stopped(armed):
    base, app, settings, w, ap = armed
    assert _post(base + "/api/approvals/enable", {"enabled": True, "confirm": "ENABLE"})[0] == 200
    _halt(settings)
    code, r = _post(base + "/api/approvals/enable", {"enabled": False})
    assert code == 200 and r["live_enabled"] is False and la.read_switch(settings.state_dir).get("live_enabled") is False
    assert _post(base + "/api/approvals/enable", {"enabled": False})[0] == 200        # and again


def test_a_budget_raise_is_refused_while_stopped_even_with_RAISE(armed):
    base, app, settings, w, ap = armed
    _post(base + "/api/approvals/budget", {"budget": 80_000})              # a budget file exists
    before = _bytes(settings, lo.BUDGET_FILE)
    _halt(settings)
    for body in ({"budget": 200_000}, {"budget": 200_000, "confirm": "RAISE"}, {"budget": 80_000.5, "confirm": "raise"}):
        code, err = _post(base + "/api/approvals/budget", body)
        assert code == 403 and "HALT is set" in err["error"] and "raise the approvals budget" in err["error"]
    assert _bytes(settings, lo.BUDGET_FILE) == before and b"pending_raise\": {" not in before


def test_a_budget_raise_while_stopped_creates_no_file_on_a_fresh_install(armed):
    base, app, settings, w, ap = armed
    assert _bytes(settings, lo.BUDGET_FILE) is None
    _halt(settings)
    assert _post(base + "/api/approvals/budget", {"budget": 200_000, "confirm": "RAISE"})[0] == 403
    assert _bytes(settings, lo.BUDGET_FILE) is None


def test_lowering_the_budget_and_cancelling_a_waiting_raise_work_while_stopped(armed):
    base, app, settings, w, ap = armed
    code, r = _post(base + "/api/approvals/budget", {"budget": 200_000, "confirm": "RAISE"})
    assert code == 200 and r["applied"] is False and r["budget"]["pending_raise"]["amount"] == 200_000
    _halt(settings)
    code, r = _post(base + "/api/approvals/budget", {"budget": 100_000})            # the current budget: cancels the wait
    assert code == 200 and r["applied"] is True and r["budget"]["pending_raise"] is None and r["budget"]["budget"] == 100_000
    code, r = _post(base + "/api/approvals/budget", {"budget": 40_000})
    assert code == 200 and r["budget"]["budget"] == 40_000


def test_raising_the_per_order_limit_is_refused_while_stopped_and_lowering_works(armed):
    base, app, settings, w, ap = armed
    assert _post(base + "/api/approvals/max-order", {"pct": 10})[0] == 200
    before = _bytes(settings, lo.BUDGET_FILE)
    _halt(settings)
    for body in ({"pct": 15}, {"pct": 15, "confirm": "RAISE"}, {"pct": 10.01, "confirm": "RAISE"}):
        code, err = _post(base + "/api/approvals/max-order", body)
        assert code == 403 and "HALT is set" in err["error"] and "raise the per-order limit" in err["error"]
    assert _bytes(settings, lo.BUDGET_FILE) == before
    assert _post(base + "/api/approvals/max-order", {"pct": 5})[1]["budget"]["max_order_pct"] == 5
    assert _post(base + "/api/approvals/max-order", {"pct": 5})[0] == 200           # equal: allowed


def test_cancelling_a_waiting_per_order_raise_works_while_stopped(armed):
    base, app, settings, w, ap = armed
    _post(base + "/api/approvals/max-order", {"pct": 10})
    code, r = _post(base + "/api/approvals/max-order", {"pct": 15, "confirm": "RAISE"})
    assert code == 200 and r["budget"]["pending_max_order_raise"]["pct"] == 15
    _halt(settings)
    code, r = _post(base + "/api/approvals/max-order", {"pct": 10})
    assert code == 200 and r["budget"]["pending_max_order_raise"] is None and r["budget"]["max_order_pct"] == 10


def test_the_refusals_hold_for_a_direct_call(armed):
    base, app, settings, w, ap = armed
    la.api_max_order(settings, 10)
    _halt(settings)
    with pytest.raises(killswitch.Halted):
        la.api_enable(settings, True, "ENABLE", scorecard=GREEN)
    with pytest.raises(killswitch.Halted):
        la.api_budget(settings, 500_000, "RAISE")
    with pytest.raises(killswitch.Halted):
        la.api_max_order(settings, 15, "RAISE")
    assert issubclass(killswitch.Halted, PermissionError)
    # and the lowering calls do not
    assert la.api_enable(settings, False)["live_enabled"] is False
    assert la.api_budget(settings, 50_000)["applied"] is True
    assert la.api_max_order(settings, 5)["budget"]["max_order_pct"] == 5


def test_the_checks_use_the_settings_state_folder_not_the_clock_or_the_page(armed):
    base, app, settings, w, ap = armed
    la.api_max_order(settings, 10)
    _halt(settings)
    with pytest.raises(killswitch.Halted):
        la.api_budget(settings, 500_000, "RAISE", now=MON_10)
    with pytest.raises(killswitch.Halted):
        la.api_max_order(settings, 15, "RAISE", now=MON_10)


@pytest.mark.parametrize("how", ["garbage", "empty", "not_json_object", "directory", "bad_utf8"])
def test_an_unreadable_halt_file_counts_as_stopped(armed, how):
    base, app, settings, w, ap = armed
    _post(base + "/api/approvals/budget", {"budget": 80_000})
    _post(base + "/api/approvals/max-order", {"pct": 10})
    p = killswitch.path(settings.state_dir)
    p.parent.mkdir(parents=True, exist_ok=True)
    if how == "directory":
        p.mkdir()
    else:
        p.write_bytes({"garbage": b"{{{", "empty": b"", "not_json_object": b"[1]", "bad_utf8": b"\xff\xfe\x00"}[how])
    before = _files(settings)
    assert _post(base + "/api/approvals/enable", {"enabled": True, "confirm": "ENABLE"})[0] == 403
    assert _post(base + "/api/approvals/budget", {"budget": 500_000, "confirm": "RAISE"})[0] == 403
    assert _post(base + "/api/approvals/max-order", {"pct": 20, "confirm": "RAISE"})[0] == 403
    assert _files(settings) == before
    assert _post(base + "/api/approvals/budget", {"budget": 70_000})[0] == 200       # lowering is still allowed


def test_after_the_release_everything_works_again(armed):
    base, app, settings, w, ap = armed
    _halt(settings)
    assert _post(base + "/api/approvals/budget", {"budget": 200_000, "confirm": "RAISE"})[0] == 403
    _post(base + "/api/approvals/max-order", {"pct": 10})
    killswitch.path(settings.state_dir).unlink()
    assert _post(base + "/api/approvals/budget", {"budget": 200_000, "confirm": "RAISE"})[0] == 200


def test_reading_the_state_while_stopped_cancels_a_waiting_raise_and_says_so(armed):
    """D8 (owner, 2026-12-19): this used to check that the raise stayed waiting during a stop. Now a stop cancels it: the read never
    fails, the budget is unchanged, nothing is raised or lowered, and the state carries the plain note."""
    base, app, settings, w, ap = armed
    _post(base + "/api/approvals/budget", {"budget": 200_000, "confirm": "RAISE"})
    _halt(settings)
    code, st = _get(base + "/api/approvals")
    assert code == 200 and st["budget"]["pending_raise"] is None and st["budget"]["budget"] == 100_000
    assert "cancelled" in st["budget"]["raise_cancelled_note"] and "Ask again after release." in st["budget"]["raise_cancelled_note"]


def test_nothing_changes_when_not_stopped(armed):
    base, app, settings, w, ap = armed
    code, r = _post(base + "/api/approvals/budget", {"budget": 200_000, "confirm": "RAISE"})
    assert code == 200 and r["applied"] is False
    assert _post(base + "/api/approvals/budget", {"budget": 60_000})[1]["applied"] is True
    assert _post(base + "/api/approvals/max-order", {"pct": 10})[0] == 200


def test_the_halt_routes_list_is_unchanged_because_lowering_must_stay_possible():
    from trading_agent import ui
    for p in ("/api/approvals/enable", "/api/approvals/budget", "/api/approvals/max-order"):
        assert p not in ui.HALT_REFUSED_POSTS


def test_the_phone_and_chat_surfaces_never_call_these_functions():
    """The phone bridge, the phone services, Telegram and the command line do not enable, raise or lower anything here."""
    from pathlib import Path
    root = Path(la.__file__).parent
    names = ("api_enable", "api_budget", "api_max_order", "set_budget", "set_max_order_pct", "set_live_enabled")
    for f in [*root.glob("app_*.py"), root / "telegram_bot.py", root / "cli.py"]:
        text = f.read_text(encoding="utf-8")
        assert not [n for n in names if n in text], f.name


def test_json_files_are_valid_after_every_allowed_change_while_stopped(armed):
    base, app, settings, w, ap = armed
    _halt(settings)
    _post(base + "/api/approvals/budget", {"budget": 90_000})
    _post(base + "/api/approvals/max-order", {"pct": 8})
    d = json.loads(_bytes(settings, lo.BUDGET_FILE))
    assert d["budget"] == 90_000 and d["max_order_pct"] == 8
