"""Automatic trading with real money cannot be switched on from the dashboard by accident: with GROWW_LIVE_ORDERS=true and
Groww as the broker, AUTO_TRADE=true needs the typed words REAL MONEY, the page says so, and start-up warns."""
import json
import logging
import shutil
import subprocess
from pathlib import Path

import pytest

from trading_agent import runner, safety
from trading_agent.ui import App

from .test_ui import _post, server  # noqa: F401  (fixture)

NODE = shutil.which("node")
HARNESS = Path(__file__).resolve().parent / "ui_mode_harness.js"
PAPER_TEXT = "Claude places simulated orders, max 10% of equity each, whole shares."


def _app(settings, *, live):
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    env = settings.state_dir / ".env"
    env.write_bytes(b"# keep\nAUTO_TRADE=false\n")
    if live:
        settings.market, settings.broker, settings.groww_live_orders = "in", "groww", True
    return App(settings, dotenv=env), env


@pytest.mark.parametrize("extra", [{}, {"auto_trade_confirm": ""}, {"auto_trade_confirm": "real money"},
                                   {"auto_trade_confirm": "ENABLE"}, {"auto_trade_confirm": True}])
def test_auto_trade_is_refused_without_the_typed_words_when_orders_are_real(settings, extra):
    app, env = _app(settings, live=True)
    before = env.read_bytes()
    with pytest.raises(ValueError) as e:
        app.update_settings({"auto_trade": True, "paper_starting_cash": 1234, **extra})
    msg = str(e.value)
    assert "REAL orders" in msg and "real money" in msg and "Type REAL MONEY" in msg
    assert settings.auto_trade is False and env.read_bytes() == before   # nothing else in the request was applied either
    assert settings.paper_starting_cash != 1234


def test_auto_trade_is_accepted_with_the_typed_words(settings):
    app, env = _app(settings, live=True)
    assert safety.AUTO_REAL_WORD == "REAL MONEY"
    assert app.update_settings({"auto_trade": True, "auto_trade_confirm": "REAL MONEY"}) == {"AUTO_TRADE": "true"}
    assert settings.auto_trade is True and b"AUTO_TRADE=true" in env.read_bytes()
    assert b"auto_trade_confirm" not in env.read_bytes().lower() and b"REAL MONEY" not in env.read_bytes()


def test_no_words_needed_when_live_orders_are_off(settings):
    app, env = _app(settings, live=False)
    assert app.update_settings({"auto_trade": True}) == {"AUTO_TRADE": "true"} and settings.auto_trade is True


def test_no_words_needed_when_the_flag_is_on_but_the_broker_is_not_groww(settings):
    app, env = _app(settings, live=False)
    settings.groww_live_orders = True   # broker is the local paper account: nothing can reach Groww
    assert app.update_settings({"auto_trade": "true"}) == {"AUTO_TRADE": "true"}


def test_saving_again_or_switching_off_needs_no_words(settings):
    app, env = _app(settings, live=True)
    settings.auto_trade = True   # set by hand in .env
    assert app.update_settings({"auto_trade": True, "paper_starting_cash": 5000})["AUTO_TRADE"] == "true"   # no change: other settings still save
    assert app.update_settings({"auto_trade": False}) == {"AUTO_TRADE": "false"} and settings.auto_trade is False
    with pytest.raises(ValueError, match="REAL orders"):
        app.update_settings({"auto_trade": True})   # and back on is a change again


def test_the_settings_api_answers_400_with_the_plain_refusal(server):  # noqa: F811
    base, app = server
    app.demo_trades = None   # the real app, not the sample
    app.settings.broker, app.settings.groww_live_orders = "groww", True
    status, body = _post(base + "/api/settings", {"auto_trade": True})
    assert status == 400 and "REAL orders" in body["error"] and app.settings.auto_trade is False
    status, body = _post(base + "/api/settings", {"auto_trade": True, "auto_trade_confirm": "REAL MONEY"})
    assert status == 200 and body["applied"] == {"AUTO_TRADE": "true"}


# -- the other order of events: AUTO_TRADE already true, GROWW_LIVE_ORDERS set to true in .env later ---------------------

def test_auto_real_warning_only_when_the_agent_would_trade_real_money(settings):
    assert safety.auto_real_warning(settings) is None
    settings.auto_trade = True
    assert safety.auto_real_warning(settings) is None            # paper
    settings.groww_live_orders = True
    assert safety.auto_real_warning(settings) is None            # flag on, broker local
    settings.broker = "groww"
    text = safety.auto_real_warning(settings)
    assert text and "AUTO_TRADE=true" in text and "GROWW_LIVE_ORDERS=true" in text and "REAL" in text and "by itself" in text
    settings.auto_trade = False
    assert safety.auto_real_warning(settings) is None            # live orders with approvals or by hand: not automatic


def test_building_the_live_broker_warns_when_auto_trade_is_on(settings, monkeypatch, caplog):
    settings.market, settings.broker, settings.groww_live_orders, settings.auto_trade = "in", "groww", True, True
    fake = object()
    monkeypatch.setattr(runner, "make_groww", lambda *a, **k: fake)
    with caplog.at_level(logging.WARNING):
        assert runner.make_broker(settings, price_fn=lambda s: 1.0) is fake
    assert safety.auto_real_warning(settings) in caplog.text
    caplog.clear()
    settings.auto_trade = False
    with caplog.at_level(logging.WARNING):
        runner.make_broker(settings, price_fn=lambda s: 1.0)
    assert "by itself" not in caplog.text


def test_the_dashboard_prints_the_warning_at_start(settings, monkeypatch, capsys):
    from trading_agent import ui
    settings.market, settings.broker, settings.groww_live_orders, settings.auto_trade = "in", "groww", True, True

    class Stop(Exception):
        pass

    def no_server(*a, **k):
        raise Stop
    monkeypatch.setattr(ui, "make_server", no_server)
    monkeypatch.setattr(ui.App, "start_research_warm", lambda self: None)
    monkeypatch.setattr(ui.App, "ensure_stop_checker", lambda self: None)
    with pytest.raises(Stop):
        ui.serve(settings, open_browser=False)
    assert safety.auto_real_warning(settings) in capsys.readouterr().err


# -- the page ---------------------------------------------------------------------------------------------------------

def _harness(*args):
    r = subprocess.run([NODE, str(HARNESS), "live", *args], capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr + r.stdout
    return json.loads(r.stdout)


@pytest.mark.skipif(NODE is None, reason="node not installed")
def test_page_says_paper_trading_while_live_orders_are_off():
    out = _harness()
    assert out["order_mode_label"] == "Paper trading" and out["order_mode_sub"] == PAPER_TEXT
    assert out["order_mode_confirm_hidden"] is True


@pytest.mark.skipif(NODE is None, reason="node not installed")
def test_page_says_real_money_and_asks_for_the_words_when_live_orders_are_on():
    out = _harness("liveorders")
    label, sub = out["order_mode_label"], out["order_mode_sub"]
    assert "Paper" not in label and '<span class="pill bad"' in label and "REAL MONEY</span>" in label
    assert "simulated" not in sub and "real orders on Groww" in sub and "by itself" in sub and "Type REAL MONEY" in sub
    assert out["order_mode_confirm_hidden"] is False


@pytest.mark.skipif(NODE is None, reason="node not installed")
def test_page_says_it_is_on_when_both_switches_are_already_set():
    out = _harness("autolive")
    label, sub = out["order_mode_label"], out["order_mode_sub"]
    assert "Paper" not in label and "REAL MONEY</span>" in label
    assert sub.startswith("ON NOW") and "real orders on Groww" in sub and "Recommendations only" in sub
    assert out["order_mode_confirm_hidden"] is True   # nothing to confirm: it is already on


def test_page_markup_and_the_save_carry_the_confirmation():
    html = (Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    group = html.split('aria-label="Order mode"')[1].split('id="conns"')[0]
    assert 'id="m-paper-label"' in group and 'id="m-paper-sub"' in group and PAPER_TEXT in group
    assert 'id="m-auto-confirm" hidden' in group and 'id="f-auto-word"' in group and "Type REAL MONEY" in group
    assert group.count("REAL MONEY</span>") == 1   # the static pill is the disabled Groww option's; the other is painted
    assert 'body.auto_trade_confirm = $("f-auto-word").value' in html
