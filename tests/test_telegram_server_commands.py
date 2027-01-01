"""/health, /restart and /monthly on Telegram: what they say, that nothing happens without a confirm from the owner, and that the
one setting they can save is MONTHLY_REPORT. Stand-ins for Telegram and the server; the settings files are invented."""
import json
from datetime import datetime, timedelta

import pytest

from trading_agent import monthly_switch, self_update, telegram_bot
from trading_agent.config import parse_dotenv
from trading_agent.telegram_bot import CONFIRM_TTL_S
from trading_agent.timezones import IST

from .test_telegram_bot import FakeAPI, FakeUpdater, answers, msg, s, tap, ubot  # noqa: F401 - s is the settings fixture

ENV = "# my settings\nMARKET=in\nSOME_KEY=abc=def\nAUTO_TRADE=false\n"


class Server(FakeUpdater):
    def __init__(self, repo, how="started"):
        super().__init__(how=how)
        self.repo = repo
        self.enabled = ["trading-agent-watch", "trading-agent-dashboard"]

    def services(self):
        return list(self.enabled)

    def request_restart(self, by):
        self.calls.append(("restart", by))
        return self.how

    def status(self):
        return "Running code: 939465b The server <updates> itself (11 Dec 18:33)\nLast run: never\nLast update: 11 Dec 18:40 (a to b)"


@pytest.fixture
def rig(s, tmp_path, monkeypatch):  # noqa: F811
    repo = tmp_path / "repo"
    repo.mkdir()
    (repo / ".env").write_text(ENV, encoding="utf-8")
    up, api = Server(repo), FakeAPI()
    api.batches.clear()
    b = ubot(s, api, up, monkeypatch)
    b.env, b.up = repo / ".env", up
    b.uid = 100

    def say(*updates):
        for u in updates:
            b.uid += 1
            api.batches.append([{**u, "update_id": b.uid}])
            b.poll_once()
        return api.texts()[-1]
    b.say = say
    return b


def buttons(b):
    row = b.api.sent()[-1]["reply_markup"]["inline_keyboard"][0]
    return row[0]["callback_data"], row[1]["callback_data"]


def alive(s, **kw):  # noqa: F811
    (s.state_dir / "watch_alive.json").write_text(json.dumps({"at": datetime.now(IST).isoformat(), "last_error": None, **kw}), encoding="utf-8")


# -- /health ---------------------------------------------------------------------------------------------------------------------
def test_health_says_in_short_that_all_is_well(rig, s):  # noqa: F811
    alive(s)
    text = rig.say(msg("/health"))
    assert text.startswith("<b>✅ All is well</b>") and "✅ Watch: running" in text and "✅ Dashboard: running" in text
    assert "➖ Phone API: not switched on" in text and "➖ Phone bridge: not switched on" in text
    assert "Version: 939465b The server &lt;updates&gt; itself" in text and "Last update: 11 Dec 18:40" in text and "Last run" not in text
    assert "GB free" in text and "Monthly report: off" in text and rig.up.calls == [] and "reply_markup" not in rig.api.sent()[-1]


def test_health_points_at_what_is_wrong(rig, s):  # noqa: F811
    assert "⚠️ The watch has not reported yet" in rig.say(msg("/health"))
    alive(s)
    rig.up.states["trading-agent-dashboard"] = "failed"
    rig.up.enabled.append("trading-agent-app-api")
    text = rig.say(msg("/health"))
    assert text.startswith("<b>⚠️ Something needs a look</b>") and "❌ Dashboard: NOT running (failed)" in text
    assert "❌ Phone API: NOT running (inactive)" in text
    rig.up.states["trading-agent-dashboard"], rig.up.enabled = "active", []
    alive(s, at=(datetime.now(IST) - timedelta(minutes=6)).isoformat())
    assert "❌ The watch last worked at" in rig.say(msg("/health"))
    alive(s, last_error="NSEError: <503>")
    assert "NSEError: &lt;503&gt;" in rig.say(msg("/health"))
    alive(s)
    (s.state_dir / "HALT").write_text("stopped by me", encoding="utf-8")
    text = rig.say(msg("/health"))
    assert "⛔" in text and text.startswith("<b>⚠️")


# -- /restart --------------------------------------------------------------------------------------------------------------------
def test_restart_happens_once_and_only_after_the_owner_confirms(rig):
    ask = rig.say(msg("/restart"))
    assert ask.startswith("🔄 <b>Restart the watch and the dashboard?</b>") and "market hours" not in ask and rig.up.calls == []
    go, no = buttons(rig)
    rig.say(tap("ask_confirm:forged"), tap(go, chat="999"), tap(go, sender="777"))
    assert rig.up.calls == []
    assert "Restart started" in rig.say(tap(go)) and rig.up.calls == [("restart", "Telegram")]
    rig.say(tap(go))
    assert len(rig.up.calls) == 1 and answers(rig.api)[-1].startswith("Nothing to confirm")


def test_restart_cancel_expiry_market_hours_and_the_other_answers(rig, monkeypatch):
    rig.say(msg("/restart"))
    go, no = buttons(rig)
    assert rig.say(tap(no)) == "Cancelled: nothing was changed."
    rig.say(tap(go), msg("/restart"))
    rig.t[0] += CONFIRM_TTL_S
    assert rig.say(tap(buttons(rig)[0])) == "Expired: nothing was changed. Send /restart again." and rig.up.calls == []
    monkeypatch.setattr(self_update, "quiet_hours", lambda now: True)
    assert "⚠️ It is market hours" in rig.say(msg("/restart"))
    for how, starts in (("queued", "🔄 <b>Restart queued.</b>"), ("not_installed", "⚠️ Nothing was restarted")):
        rig.up.how = how
        rig.say(msg("/restart"))
        assert rig.say(tap(buttons(rig)[0])).startswith(starts)


def test_restart_waits_for_an_order_that_is_being_placed(rig, s, monkeypatch):  # noqa: F811
    offers = {}
    monkeypatch.setattr("trading_agent.live_offers.OfferBook.load", lambda self: {"offers": offers})
    rig.say(msg("/restart"))
    go = buttons(rig)[0]
    offers["a"] = {"status": "executing", "approved_at": datetime.now(IST).isoformat()}    # approved after the question
    assert rig.say(tap(go)) == rig.ORDER_RUNNING and rig.say(msg("/restart")) == rig.ORDER_RUNNING and rig.up.calls == []
    offers["a"]["approved_at"] = (datetime.now(IST) - timedelta(minutes=11)).isoformat()    # stuck long ago: no reason to wait
    assert "Restart the watch" in rig.say(msg("/restart"))
    offers["a"] = {"status": "placed"}
    assert "Restart the watch" in rig.say(msg("/restart"))


# -- /monthly --------------------------------------------------------------------------------------------------------------------
def test_monthly_saves_one_setting_after_a_confirm_and_the_running_watch_follows(rig, s):  # noqa: F811
    s.monthly_report = False
    assert rig.say(msg("/monthly")).startswith("The monthly report message is off. Send /monthly on")
    assert rig.say(msg("/monthly on GROWW_LIVE_ORDERS=true")).startswith("The monthly report message is off.")
    ask = rig.say(msg("/monthly on"))
    assert "Switch the monthly report message on?" in ask and rig.env.read_text() == ENV and s.monthly_report is False
    assert "message is on" in rig.say(tap(buttons(rig)[0]))
    assert rig.env.read_text() == ENV + "MONTHLY_REPORT=true\n" and s.monthly_report is True and rig.up.calls == []
    assert rig.say(msg("/monthly on")) == "The monthly report message is already on. Nothing was changed."
    rig.say(msg("/monthly off"))
    assert rig.say(tap(buttons(rig)[1])).startswith("Cancelled") and s.monthly_report is True
    rig.say(msg("/monthly off"))
    assert "message is off" in rig.say(tap(buttons(rig)[0]))
    assert rig.env.read_text() == ENV + "MONTHLY_REPORT=false\n" and s.monthly_report is False


def test_monthly_says_so_when_it_cannot_save(rig, s):  # noqa: F811
    s.monthly_report = False
    rig.say(msg("/monthly on"))
    go = buttons(rig)[0]
    rig.env.unlink()
    assert "was not found, so nothing was saved" in rig.say(tap(go)) and s.monthly_report is False and not rig.env.exists()


def test_a_confirm_for_one_thing_never_does_another(rig, s):  # noqa: F811
    s.monthly_report = False
    rig.say(msg("/restart"))
    nonce = buttons(rig)[0].split(":")[1]
    rig.say(tap(f"ok:{nonce}"), tap(f"halt_confirm:{nonce}"), tap(f"upd_confirm:{nonce}"))
    assert rig.up.calls == [] and rig.env.read_text() == ENV and not (s.state_dir / "HALT").exists()


def test_text_after_the_commands_is_never_run_and_unknown_commands_do_nothing(rig):
    for line in ("/run rm -rf x", "/sh ls", "printf x | sudo tee -a .env"):
        rig.say(msg("/monthly"), msg(line))
    assert rig.up.calls == [] and rig.env.read_text() == ENV and not rig.asks


# -- the switch itself -----------------------------------------------------------------------------------------------------------
def test_the_switch_changes_its_own_line_only_even_when_it_is_there_twice(tmp_path):
    env = tmp_path / ".env"
    env.write_text("MONTHLY_REPORT=false\n" + ENV + "MONTHLY_REPORT=true\n", encoding="utf-8")
    assert monthly_switch.saved(env) is False                       # the loader takes the first line of a name
    monthly_switch.save(env, True)
    assert monthly_switch.saved(env) is True
    now = parse_dotenv(env.read_text())
    assert now.pop("MONTHLY_REPORT") == "true" and now == parse_dotenv(ENV) and env.read_text().count("false") == 1


def test_the_switch_writes_nothing_while_automatic_real_trading_is_armed(tmp_path, monkeypatch):
    env = tmp_path / ".env"
    env.write_text(ENV, encoding="utf-8")
    monkeypatch.setattr(monthly_switch, "save_needs_word", lambda text: True)
    with pytest.raises(ValueError, match="Nothing was saved"):
        monthly_switch.save(env, True)
    assert env.read_text() == ENV


def test_telegram_can_save_no_other_setting():
    """The bot names the switch and nothing else that writes settings (test_stage9_phone_side_scan refuses the dashboard's save)."""
    assert monthly_switch.KEY == "MONTHLY_REPORT"
    assert monthly_switch.save.__code__.co_varnames[:monthly_switch.save.__code__.co_argcount] == ("env_path", "on")
    for name in ("/health:", "/restart:", "/monthly on"):
        assert name in telegram_bot.HELP
