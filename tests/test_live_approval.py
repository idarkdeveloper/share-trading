"""The wiring of live approvals: the settings, which mode is on, the offer message, the hook after a recommendation, and the
Telegram buttons (Review, Place, Reject). Fakes only: no network, no Telegram, no Groww, no real order."""
import threading
from datetime import timedelta
from types import SimpleNamespace

import pytest

from trading_agent import live_approval as la
from trading_agent.config import load_settings
from trading_agent.live_offers import Refused
from trading_agent.telegram_bot import CommandBot

from .test_live_offers import MON_10, make, rec
from .test_telegram_bot import CHAT, FakeAPI, tap


# ------------------------------------------------------------------------------------------ settings and mode
def test_the_settings_default_to_off_and_read_the_env(tmp_path):
    s = load_settings(dotenv=None)
    assert s.live_approval is False and s.live_approval_ttl_min == 30 and s.live_approval_budget == 100_000
    env = tmp_path / ".env"
    env.write_text("LIVE_APPROVAL=true\nLIVE_APPROVAL_TTL_MIN=20\nLIVE_APPROVAL_BUDGET=250000\n")
    s2 = load_settings(env)
    assert (s2.live_approval, s2.live_approval_ttl_min, s2.live_approval_budget) == (True, 20.0, 250000.0)


def test_mode_is_off_then_dry_then_live_only_with_both_switches(tmp_path):
    st = SimpleNamespace(live_approval=False, groww_live_orders=True, state_dir=tmp_path)
    assert la.effective_mode(st) is None
    st.live_approval = True
    assert la.effective_mode(st) == "dry"                                  # on, but not enabled: practice only
    la.set_live_enabled(tmp_path, True)
    assert la.effective_mode(st) == "live"
    st.groww_live_orders = False                                           # the real-orders switch is separate and wins
    assert la.effective_mode(st) == "dry"
    st.groww_live_orders = True
    la.set_live_enabled(tmp_path, False)
    assert la.effective_mode(st) == "dry"
    assert la.read_switch(tmp_path)["first_enabled_at"]


# ------------------------------------------------------------------------------------------ the offer message
def test_the_offer_message_has_buttons_that_fit_telegram_and_no_secret(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec(notional=7_600))
    st = SimpleNamespace(dashboard_url="https://agent.example.ts.net", allowed_hosts=None)
    subject, plain, html, buttons = la.offer_message(st, o, approved_today=2)
    assert subject == f"[OFFER] BUY ITC #{o['code']}"
    assert "REAL BUY OFFER" in html and "Approved today: 2" in html and "https://agent.example.ts.net/#approvals" in html
    row = buttons["inline_keyboard"][0]
    assert [b["callback_data"] for b in row] == [f"lo:{o['id']}:rv", f"lo:{o['id']}:rj"]
    assert all(len(b["callback_data"].encode()) <= 64 for b in row)
    assert "place" not in " ".join(b["callback_data"] for b in row)       # no button on the offer itself places anything
    assert o["id"] not in plain and o["id"] not in html


def test_the_hook_sends_an_offer_and_never_raises(tmp_path, monkeypatch):
    w, a = make(tmp_path)
    sent = []
    notifier = SimpleNamespace(send=lambda subject, body, **kw: sent.append((subject, kw)))
    st = SimpleNamespace(dashboard_url="", allowed_hosts=None)
    monkeypatch.setattr(la, "approvals_for", lambda settings: a)
    o = la.offer_for_recommendation(st, rec(notional=7_600), notifier)
    assert o and sent[0][0].startswith("[OFFER] BUY ITC") and sent[0][1]["telegram_button"]["inline_keyboard"]
    assert w.placed == []                                                  # making an offer places nothing
    assert la.offer_for_recommendation(st, rec(notional=7_600), notifier) is None      # the same offer is already open
    monkeypatch.setattr(la, "approvals_for", lambda settings: (_ for _ in ()).throw(RuntimeError("boom")))
    assert la.offer_for_recommendation(st, rec(), notifier) is None
    monkeypatch.setattr(la, "approvals_for", lambda settings: None)
    assert la.offer_for_recommendation(st, rec(), notifier) is None
    assert len(sent) == 1


def test_the_agents_recommendation_sender_calls_the_hook_only_when_switched_on():
    import inspect

    from trading_agent import agent
    src = inspect.getsource(agent)
    assert 'getattr(ctx.settings, "live_approval", False)' in src and "offer_for_recommendation" in src
    assert src.index("offer_for_recommendation") > src.index("delivered = send_with_html(ctx.notifier, subject, body")


# ------------------------------------------------------------------------------------------ Telegram buttons
@pytest.fixture
def bot(tmp_path, monkeypatch):
    w, a = make(tmp_path, ddpi_confirmed=True)
    api = FakeAPI()
    st = SimpleNamespace(telegram_chat_id=CHAT, state_dir=tmp_path, telegram_bot_token="t")
    b = CommandBot(st, app=None, api=api)
    b.spawn = lambda fn: fn()                                              # run the order at once, in the test
    monkeypatch.setattr(b, "_approvals", lambda: a)
    return SimpleNamespace(bot=b, api=api, w=w, a=a)


def calls(api, method):
    return [p for m, p in api.calls if m == method]


def test_review_shows_the_checks_and_a_place_button(bot):
    o = bot.a.make_offer(rec(notional=7_600))
    bot.bot.handle(tap(f"lo:{o['id']}:rv"))
    text = bot.api.texts()[-1]
    assert "REVIEW REAL BUY" in text and "✅ halt" in text and "✅ price" in text and "ITC" in text
    kb = bot.api.sent()[-1]["reply_markup"]["inline_keyboard"][0]
    assert [b["callback_data"] for b in kb] == [f"lo:{o['id']}:pl", f"lo:{o['id']}:rj"]
    assert bot.w.placed == []                                              # a review places nothing


def test_review_of_a_blocked_offer_has_no_place_button(bot):
    o = bot.a.make_offer(rec())
    bot.w.halt = "HALT is set"
    bot.bot.handle(tap(f"lo:{o['id']}:rv"))
    kb = bot.api.sent()[-1]["reply_markup"]["inline_keyboard"][0]
    assert [b["callback_data"] for b in kb] == [f"lo:{o['id']}:rj"] and "❌ halt" in bot.api.texts()[-1]


def test_place_sends_one_order_and_a_second_tap_is_refused(bot):
    o = bot.a.make_offer(rec(notional=7_600))
    bot.bot.handle(tap(f"lo:{o['id']}:pl"))
    assert bot.w.placed == [("ITC", "buy", 18, o["id"])] and "filled" in bot.w.sent[-1]
    bot.bot.handle(tap(f"lo:{o['id']}:pl", uid=51))
    assert len(bot.w.placed) == 1 and any("already done" in t for t in bot.api.texts())


def test_reject_closes_the_offer(bot):
    o = bot.a.make_offer(rec())
    bot.bot.handle(tap(f"lo:{o['id']}:rj"))
    assert bot.a.book.get(o["id"])["status"] == "rejected" and "Rejected offer" in bot.api.texts()[-1]
    bot.bot.handle(tap(f"lo:{o['id']}:pl", uid=51))
    assert bot.w.placed == []


def test_only_your_chat_can_press_the_buttons(bot):
    o = bot.a.make_offer(rec())
    bot.bot.handle(tap(f"lo:{o['id']}:pl", chat="999", uid=60))             # another chat
    bot.bot.handle(tap(f"lo:{o['id']}:pl", sender="999", uid=61))           # another sender in your chat
    assert bot.w.placed == [] and bot.a.book.get(o["id"])["status"] == "pending"


def test_an_expired_or_refused_place_says_why_and_places_nothing(bot):
    o = bot.a.make_offer(rec())
    bot.w.now = MON_10 + timedelta(minutes=45)
    bot.bot.handle(tap(f"lo:{o['id']}:pl"))
    assert bot.w.placed == [] and any("Not placed" in t and "expired" in t for t in bot.api.texts())


def test_switched_off_the_buttons_say_so(tmp_path, monkeypatch):
    api = FakeAPI()
    b = CommandBot(SimpleNamespace(telegram_chat_id=CHAT, state_dir=tmp_path, telegram_bot_token="t"), app=None, api=api)
    monkeypatch.setattr(b, "_approvals", lambda: None)
    b.handle(tap("lo:abcdef123456:pl"))
    assert any(p.get("text") == "Live approvals are switched off." for m, p in api.calls if m == "answerCallbackQuery")


def test_the_bot_runs_the_order_off_the_polling_thread_by_default(tmp_path):
    b = CommandBot(SimpleNamespace(telegram_chat_id=CHAT, state_dir=tmp_path, telegram_bot_token="t"), app=None, api=FakeAPI())
    done = threading.Event()
    b.spawn(done.set)
    assert done.wait(2)


# ------------------------------------------------------------------------------------------ the real wiring, end to end, on practice
def test_the_real_wiring_runs_a_practice_buy_and_sell_end_to_end(settings, monkeypatch):
    """build_deps with its real parts (filters, bands, kill switch, the practice broker, the notifier call) in dry mode; only the
    clock, the price source and the notifier are replaced. Nothing here can reach Groww: dry mode never builds a Groww client."""
    import trading_agent.runner as runner
    sent = []
    monkeypatch.setattr(runner, "free_prices", lambda s: (lambda sym: 420.0))
    monkeypatch.setattr(runner, "cached_notifier", lambda s: (lambda: SimpleNamespace(send=lambda subject, body, **kw: sent.append((subject, body, kw)))))
    monkeypatch.setattr(runner, "make_groww", lambda *a, **k: (_ for _ in ()).throw(AssertionError("Groww was reached in a practice run")))
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    settings.live_approval, settings.groww_live_orders, settings.auto_trade, settings.market = True, False, False, "in"
    settings.live_approval_ttl_min, settings.live_approval_budget = 30.0, 100_000.0
    ap = la.approvals_for(settings)
    assert ap is not None and ap.mode == "dry"
    ap.deps.now = lambda: MON_10
    ap.deps.market_open = lambda n: True
    o = ap.make_offer(rec(ticker="ITC", notional=7_600))
    with pytest.raises(Refused, match="Review the offer first"):          # the real wiring is strict: review comes first
        ap.approve(o["id"], "app")
    assert ap.review(o["id"])["ok"]
    done = ap.approve(o["id"], "app")
    assert done["status"] == "done" and done["filled"] == 18 and ap.book.ledger("dry")["ITC"]["qty"] == 18
    assert sent and sent[-1][0].startswith("[ORDER] PRACTICE BUY 18") and "filled" in sent[-1][1]
    assert not (settings.state_dir / "state.json").exists()                  # a practice run writes no live order history
    ap.deps.now = lambda: MON_10 + timedelta(minutes=40)
    s = ap.make_offer(rec(action="sell", ticker="ITC", notional=0))
    ap.review(s["id"])
    assert ap.approve(s["id"], "telegram")["status"] == "done" and ap.book.ledger("dry") == {}


def test_placing_in_telegram_without_a_review_is_refused(tmp_path, monkeypatch):
    w, a = make(tmp_path, require_review=True)
    api = FakeAPI()
    b = CommandBot(SimpleNamespace(telegram_chat_id=CHAT, state_dir=tmp_path, telegram_bot_token="t"), app=None, api=api)
    b.spawn = lambda fn: fn()
    monkeypatch.setattr(b, "_approvals", lambda: a)
    o = a.make_offer(rec())
    b.handle(tap(f"lo:{o['id']}:pl"))
    assert w.placed == [] and any("Review the offer first" in t for t in api.texts())
    b.handle(tap(f"lo:{o['id']}:rv", uid=51))
    b.handle(tap(f"lo:{o['id']}:pl", uid=52))
    assert len(w.placed) == 1


def test_an_order_that_may_have_reached_groww_is_never_called_not_placed_in_telegram(bot):
    from trading_agent.broker import OrderOutcomeUnknown
    o = bot.a.make_offer(rec(notional=7_600))
    bot.w.fail_with = OrderOutcomeUnknown("AP-ABCDEF123456", TimeoutError("x"))
    bot.bot.handle(tap(f"lo:{o['id']}:pl"))
    assert bot.a.book.get(o["id"])["status"] == "unknown"
    assert len(bot.w.sent) == 1 and "outcome NOT KNOWN" in bot.w.sent[0]       # the one message is the engine's
    assert not any("Not placed" in t for t in bot.api.texts())
    bot.w.fail_with = None
    bot.bot.handle(tap(f"lo:{o['id']}:pl", uid=51))                             # a second press
    assert bot.w.placed == [] and len(bot.w.sent) == 1
    last = bot.api.texts()[-1]
    assert "outcome is not known" in last and "Not placed" not in last
    bot.bot.handle(tap(f"lo:{o['id']}:rj", uid=52))                              # reject says the same
    assert bot.a.book.get(o["id"])["status"] == "unknown"


def test_an_ordinary_refusal_that_mentions_groww_is_still_not_placed_in_telegram(bot):
    o = bot.a.make_offer(rec())
    bot.w.halt = "Groww is not reachable: HALT is set"
    bot.bot.handle(tap(f"lo:{o['id']}:pl"))
    last = bot.api.texts()[-1]
    assert last.startswith("Not placed: ") and "Groww is not reachable" in last
    from trading_agent.live_offers import UNKNOWN_SENTENCE
    assert last != UNKNOWN_SENTENCE and bot.w.placed == []


def _raising_after(bot, status):
    o = bot.a.make_offer(rec(notional=7_600))

    def approve(oid, via):
        if status is not None:
            bot.a.book.update(oid, ("pending",), status=status, reference="AP-" + oid.upper())
        raise TimeoutError("the offers file is locked")
    bot.a.approve = approve                           # type: ignore[method-assign]
    bot.bot.handle(tap(f"lo:{o['id']}:pl"))
    return o


@pytest.mark.parametrize("status", ["executing", "unknown", "placed", "done"])
def test_an_exception_after_the_claim_is_not_worded_not_placed(bot, status):
    o = _raising_after(bot, status)
    last = bot.api.texts()[-1]
    assert "Not placed" not in last and "Check Groww now" in last, last
    if status == "executing":   # the order was sent and the engine could not write the result: counted, with its reference
        assert "could not record it" in last and "still counted" in last and "AP-" + o["id"].upper() in last
    else:
        assert f"Outcome not known for offer #{o['code']} (TimeoutError). The order may have reached Groww." in last


def test_an_exception_before_the_claim_keeps_not_placed(bot):
    _raising_after(bot, None)
    last = bot.api.texts()[-1]
    assert last.startswith("Not placed: TimeoutError: ") and "locked" in last


def test_an_exception_when_the_offer_cannot_even_be_read_is_not_worded_not_placed(bot):
    o = bot.a.make_offer(rec())

    def approve(oid, via):
        raise TimeoutError("x")

    def get(oid):
        raise OSError("unreadable")
    bot.a.approve = approve                           # type: ignore[method-assign]
    bot.a.book.get = get                              # type: ignore[method-assign]
    bot.bot.handle(tap(f"lo:{o['id']}:pl"))
    assert "Not placed" not in bot.api.texts()[-1] and "Check Groww now" in bot.api.texts()[-1]


@pytest.mark.parametrize("status, words", [("executing", "being placed right now"), ("placed", "placed and open at Groww")])
def test_a_second_press_on_an_order_that_is_being_placed_or_is_open_is_not_worded_not_placed(bot, status, words):
    o = bot.a.make_offer(rec(notional=7_600))
    bot.a.book.update(o["id"], ("pending",), status=status)
    bot.bot.handle(tap(f"lo:{o['id']}:pl"))
    last = bot.api.texts()[-1]
    assert words in last and "Not placed" not in last and bot.w.placed == []
