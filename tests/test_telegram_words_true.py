"""The words about what Telegram can do are true: the typed /buy and /sell are practice only, and when real orders are enabled a real
order the agent offers in the chat can be placed with its Review and Place buttons. Words only: no command, button or guard is touched
here. Fakes only; no network."""
from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from tests.test_telegram_bot import FakeAPI, app, bot, msg, s  # noqa: F401
from trading_agent import live_approval, telegram_bot
from trading_agent.live_approval import effective_mode

ROOT = Path(telegram_bot.__file__).parent
HELP_HEAD = ("<b>Commands</b>. The typed /buy and /sell commands use the practice account only. When real orders are enabled, a real order the "
             "agent offers you here can be placed with its Review and Place buttons.")
STATUS_REAL = "Telegram: typed commands are practice only. Real orders offered here can be placed with Review and Place."
STATUS_NONE = "Telegram: typed commands are practice only. No real order can be placed here now."


def test_help_says_what_the_typed_commands_and_the_buttons_can_do():
    assert telegram_bot.HELP.startswith(HELP_HEAD)
    assert "nothing here places a live order" not in telegram_bot.HELP and "practice account only;" not in telegram_bot.HELP
    assert "/buy NAME QTY" in telegram_bot.HELP and "/halt:" in telegram_bot.HELP and "/update:" in telegram_bot.HELP


def _status(s, app, switch):   # noqa: F811
    """The /status text for one setting of the three things that decide whether the chat's buttons can place a real order."""
    s.state_dir.mkdir(parents=True, exist_ok=True)
    (s.state_dir / live_approval.SWITCH_FILE).write_text(json.dumps({"live_enabled": switch}))
    api = FakeAPI([])
    b = bot(s, app, api)
    b.cmd_status([])
    return api.texts()[-1]


@pytest.mark.parametrize("approvals", [False, True])
@pytest.mark.parametrize("real_flag", [False, True])
@pytest.mark.parametrize("switch", [False, True])
def test_status_follows_the_condition_the_offer_buttons_use(s, app, approvals, real_flag, switch):  # noqa: F811
    s.live_approval, s.groww_live_orders = approvals, real_flag
    text = _status(s, app, switch)
    can_place = effective_mode(s) == "live"                  # what _offer_tap's approvals_for(...) is built from
    assert can_place == (approvals and real_flag and switch)
    assert (STATUS_REAL in text) is can_place and (STATUS_NONE in text) is (not can_place), text
    assert "practice account only (never live orders)" not in text


def test_no_text_the_chat_or_the_page_shows_still_says_never_a_live_order():
    bad = re.compile(r"nothing here places a live order|practice account only \(never live orders\)|no command can place a real order|"
                     r"Telegram commands \(practice only\)|Telegram commands \(practice\)")
    for path in (ROOT / "telegram_bot.py", ROOT / "health.py", ROOT / "ui" / "index.html", ROOT / "ui.py", ROOT / "config.py"):
        for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            assert not bad.search(line), f"{path.name}:{n}: {line.strip()[:160]}"


def test_the_old_dashboard_says_what_the_chat_can_do():
    html = (ROOT / "ui" / "index.html").read_text(encoding="utf-8")
    assert 'for="f-tg-cmd" style="color:var(--ink)">Telegram commands</label>' in html
    assert ("Typed /buy and /sell are practice only. When real orders are enabled, a real order offered in the chat can be placed there "
            "with Review and Place.") in html


def test_status_never_says_a_real_order_can_be_placed_while_automatic_trading_is_on(s, app):  # noqa: F811
    """With AUTO_TRADE on the approvals refuse every Place (live_offers._gate: one way to place orders, not two), so the chat must
    not say a real order can be placed there."""
    s.live_approval, s.groww_live_orders, s.auto_trade = True, True, True
    text = _status(s, app, True)
    assert effective_mode(s) == "live"
    assert STATUS_NONE in text and STATUS_REAL not in text, text


def test_the_bot_file_nowhere_says_there_is_no_path_to_a_live_order():
    src = (ROOT / "telegram_bot.py").read_text(encoding="utf-8")
    assert "There is no path to a live order" not in src and "Telegram never places a real order" not in src
    assert "Review and Place buttons" in (telegram_bot.__doc__ or "")
