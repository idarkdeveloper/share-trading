"""A money file that cannot be read is never treated as 'nothing there': the approvals file, the budget file and the day-brake
file each fail closed for buys, are never overwritten, are said once to the owner, and are shown. Fakes only."""
import json
import os
from datetime import datetime
from types import SimpleNamespace

import pytest

from trading_agent import day_brake, state
from trading_agent import live_approval as la
from trading_agent import live_offers as lo
from trading_agent.live_offers import BudgetUnreadable, Refused
from trading_agent.timezones import IST

from .test_live_offers import MON_10, make, rec

NOW = MON_10


class Notes:
    def __init__(self):
        self.sent = []

    def send(self, subject, body, **kw):
        self.sent.append((subject, body))
        return ["x"]


def ready(tmp_path, **kw):
    w, a = make(tmp_path, ddpi_confirmed=True, **kw)
    return w, a, SimpleNamespace(state_dir=tmp_path, live_approval=True, live_approval_budget=100_000.0)


# ---------------------------------------------------------------- I4a: the budget file
BAD = [("truncated", '{"budget": 20'), ("not_json", "<html>"), ("list", "[1]"), ("empty", ""), ("zero_budget", '{"budget": 0}'),
       ("negative", '{"budget": -5}'), ("text_budget", '{"budget": "lots"}'), ("nan", '{"budget": NaN}'), ("pct_zero", '{"budget": 20000, "max_order_pct": 0}'),
       ("pct_over", '{"budget": 20000, "max_order_pct": 50}'), ("pct_text", '{"budget": 20000, "max_order_pct": "x"}'),
       ("bool", '{"budget": true}'), ("raise_bad", '{"budget": 20000, "pending_raise": {"amount": "x", "effective_at": "now"}}'),
       ("raise_list", '{"budget": 20000, "pending_raise": [1]}')]


@pytest.mark.parametrize("name, text", BAD, ids=[b[0] for b in BAD])
def test_a_damaged_budget_file_turns_buys_off_and_is_never_overwritten_or_replaced_by_the_default(tmp_path, name, text):
    w, a, s = ready(tmp_path)
    path = tmp_path / lo.BUDGET_FILE
    path.write_text(text)
    with pytest.raises(BudgetUnreadable) as ei:
        lo.read_budget(tmp_path, NOW)
    assert "The budget file could not be read; buys are off until it is repaired:" in str(ei.value) and str(path) in str(ei.value)
    with pytest.raises(Refused, match="budget file could not be read"):
        a.make_offer(rec(ticker="ITC", notional=5_000))                       # a buy: refused with the sentence
    for call in (lambda: lo.set_budget(tmp_path, 10_000, NOW), lambda: lo.set_max_order_pct(tmp_path, 10, NOW)):
        with pytest.raises(BudgetUnreadable):
            call()
    assert path.read_text() == text                                            # never overwritten


def test_the_owners_lowered_budget_is_not_replaced_by_the_default_when_the_file_is_damaged(tmp_path):
    w, a, s = ready(tmp_path)
    lo.set_budget(tmp_path, 20_000, NOW)
    lo.set_max_order_pct(tmp_path, 5, NOW)
    assert a.budget()["budget"] == 20_000 and a.budget()["max_order"] == 1_000
    (tmp_path / lo.BUDGET_FILE).write_text('{"budget": 20000, "max_order_pct": ')
    b = a.budget()
    assert b["budget"] == 0.0 and b["max_order"] == 0.0 and "could not be read" in b["unreadable"]       # never ₹1,00,000 / ₹20,000
    with pytest.raises(Refused):
        a.make_offer(rec(notional=900))


def test_a_missing_budget_file_is_a_fresh_install_and_uses_the_starting_budget(tmp_path):
    w, a, s = ready(tmp_path)
    assert not (tmp_path / lo.BUDGET_FILE).exists()
    b = a.budget()
    assert b["budget"] == 100_000.0 and b["max_order"] == 20_000.0 and "unreadable" not in b
    w2, a2 = make(tmp_path / "x", default_budget=50_000)
    assert a2.budget()["budget"] == 50_000.0


def test_sells_and_the_review_of_a_sell_still_work_with_a_damaged_budget_file(tmp_path):
    w, a, s = ready(tmp_path)
    a.book.apply_fill("live", "ITC", "buy", 40, 100.0)
    offer = a.make_offer(rec(action="sell", ticker="ITC", notional=0))
    (tmp_path / lo.BUDGET_FILE).write_text("garbage")
    r = a.review(offer["id"])
    assert r["ok"] is True and any(c[0] == "per-order limit" and c[1] for c in r["checks"])
    assert a.approve(offer["id"], "app")["status"] == "done" and a.book.ledger("live") == {}


def test_the_review_of_a_buy_says_the_budget_file_is_the_reason(tmp_path):
    w, a, s = ready(tmp_path)
    offer = a.make_offer(rec(notional=5_000))
    (tmp_path / lo.BUDGET_FILE).write_text("garbage")
    r = a.review(offer["id"])
    failed = [c for c in r["checks"] if not c[1]]
    assert r["ok"] is False and any("budget file could not be read" in c[2] for c in failed)
    with pytest.raises(Refused, match="budget file could not be read"):
        a.approve(offer["id"], "app")
    assert a.summary()["buys_off"].startswith("The budget file could not be read") and "unreadable" not in a.summary()


# ---------------------------------------------------------------- I4b: the day-brake file
@pytest.mark.parametrize("text", ['{"brake": ', "<html>", "[1, 2]", "", "7"])
def test_a_damaged_day_brake_file_counts_as_the_brake_on_for_buys(tmp_path, text):
    (tmp_path / day_brake.FILE).write_text(text)
    why = day_brake.reason(tmp_path, NOW)
    assert why and "could not be read" in why and str(tmp_path / day_brake.FILE) in why and "no new buys" in why
    assert day_brake.active(tmp_path, NOW) is None                                # (the readers of the record itself are unchanged)


def test_a_missing_or_good_day_brake_file_is_no_brake(tmp_path):
    assert day_brake.reason(tmp_path, NOW) is None
    (tmp_path / day_brake.FILE).write_text("{}")
    assert day_brake.reason(tmp_path, NOW) is None


def test_the_day_brake_check_reaches_the_buy_filter_of_the_approvals(settings):
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    (settings.state_dir / day_brake.FILE).write_text("garbage")
    deps = la.build_deps(settings, "dry")
    assert "day brake: its file could not be read" in (deps.buy_block("ITC") or "")


# ---------------------------------------------------------------- I3: said once, shown, backed up
def _damage_offers(tmp_path, text="{not json"):
    (tmp_path / lo.OFFERS_FILE).write_text(text)


def test_a_damaged_file_is_said_once_until_it_changes(tmp_path):
    w, a, s = ready(tmp_path)
    notes = Notes()
    _damage_offers(tmp_path)
    for _ in range(3):
        found = la.alert_damaged_files(s, notes)
    assert len(found) == 1 and len(notes.sent) == 1
    subject, body = notes.sent[0]
    assert "approvals file could not be read" in subject and "The approvals file could not be read; approvals are off until it is repaired:" in body
    assert str(tmp_path / lo.OFFERS_FILE) in body and "Nothing was overwritten" in body
    _damage_offers(tmp_path, "{different damage")
    la.alert_damaged_files(s, notes)
    assert len(notes.sent) == 2
    (tmp_path / lo.OFFERS_FILE).write_text(json.dumps({"offers": {}, "ledger": {}}))
    assert la.alert_damaged_files(s, notes) == [] and len(notes.sent) == 2


def test_each_kind_of_damaged_money_file_is_said_once(tmp_path):
    w, a, s = ready(tmp_path)
    notes = Notes()
    _damage_offers(tmp_path)
    (tmp_path / lo.BUDGET_FILE).write_text("garbage")
    (tmp_path / day_brake.FILE).write_text("garbage")
    for _ in range(2):
        la.alert_damaged_files(s, notes)
    assert sorted(x[0] for x in notes.sent) == sorted(["[APPROVALS] the approvals file could not be read",
                                                       "[APPROVALS] the budget file could not be read",
                                                       "[APPROVALS] the day brake file could not be read"])


def test_the_watch_says_it_once_per_damage_not_every_tick(settings, monkeypatch):
    from trading_agent.watch import Watcher
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    settings.live_approval = True
    (settings.state_dir / lo.OFFERS_FILE).write_text("{broken")
    calls = []
    monkeypatch.setattr(la, "alert_damaged_files", lambda s, n: calls.append(1) or [])
    w = Watcher(settings, notifier=Notes())
    for _ in range(2):
        w.tick(force=True)
    assert len(calls) == 2                                   # checked every tick (cheap); the once-only rule is in alert_damaged_files


def test_a_refused_offer_because_of_a_damaged_file_says_so_once_through_the_normal_channel(tmp_path, monkeypatch):
    w, a, s = ready(tmp_path)
    _damage_offers(tmp_path)
    notes = Notes()
    monkeypatch.setattr(la, "approvals_for", lambda settings, mode=None, groww=None: a)
    recm = {"action": "buy", "ticker": "ITC", "suggested_notional_usd": 5_000, "headline": "h", "confidence": "high"}
    for _ in range(3):
        assert la.offer_for_recommendation(s, recm, notes) is None
    assert len(notes.sent) == 1 and "could not be read" in notes.sent[0][1]


def test_the_owner_sees_the_sentence_on_the_dashboard_state_the_phone_feed_and_the_pages(tmp_path):
    w, a, s = ready(tmp_path)
    _damage_offers(tmp_path)
    st = la.api_state(s, a)
    assert st["on"] is True and st["approvals_error"].startswith("The approvals file could not be read; approvals are off") and st["open"] == []
    assert st["remaining"] == 0
    # an undamaged file adds no key (the shape is otherwise unchanged)
    (tmp_path / lo.OFFERS_FILE).write_text(json.dumps({"offers": {}, "ledger": {}}))
    assert "approvals_error" not in la.api_state(s, a)
    html = (la.Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    assert "${APR.approvals_error ? `<div" in html and 'role="alert"' in html
    model = (la.Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "next" / "pages" / "approvals-model.js").read_text(encoding="utf-8")
    assert "ap.approvals_error" in model


def test_the_phone_feed_carries_the_damaged_file_sentence_and_nothing_extra_otherwise(tmp_path, monkeypatch):
    from trading_agent import app_views
    seen = {}

    class V(app_views.Views):
        def __init__(self):
            pass

        def _as_of(self, now):
            return "x"

        def _put(self, name, doc):
            seen["doc"] = doc
    monkeypatch.setattr(la, "api_state", lambda s: {"on": True, "mode": "live", "budget": {}, "remaining": 0, "open": [], "recent": [],
                                                    "approvals_error": "The approvals file could not be read; approvals are off until it is repaired: x"})
    v = V()
    v.settings = SimpleNamespace()
    v._tl = SimpleNamespace()
    v.write_offers()
    assert seen["doc"]["approvals_error"].startswith("The approvals file could not be read")
    monkeypatch.setattr(la, "api_state", lambda s: {"on": True, "mode": "live", "budget": {}, "remaining": 1, "open": [], "recent": []})
    v.write_offers()
    assert "approvals_error" not in seen["doc"]


def test_the_last_good_copy_is_kept_on_every_save_and_never_restored_automatically(tmp_path):
    w, a, s = ready(tmp_path)
    o = a.make_offer(rec(notional=5_000))
    path, bak = tmp_path / lo.OFFERS_FILE, tmp_path / (lo.OFFERS_FILE + ".bak")
    assert not bak.exists()                                        # nothing existed before the first write
    a.reject(o["id"], "app")
    assert bak.exists()
    assert json.loads(bak.read_text())["offers"][o["id"]]["status"] == "pending"          # the copy before the last save
    good = path.read_text()
    path.write_text("{broken")
    with pytest.raises(Refused):
        a.make_offer(rec(ticker="TCS", notional=2_500))
    assert path.read_text() == "{broken" and json.loads(bak.read_text())["offers"][o["id"]]["status"] == "pending"   # nothing restored, nothing lost
    assert good != "{broken"


def test_the_approvals_file_is_synced_to_disk_before_it_replaces_the_old_one(tmp_path, monkeypatch):
    synced = []
    real = os.fsync
    monkeypatch.setattr(state.os, "fsync", lambda fd: synced.append(fd) or real(fd))
    state.atomic_write(tmp_path / lo.OFFERS_FILE, "{}")
    assert len(synced) == 1
    state.atomic_write(tmp_path / "other.json", "{}")
    assert len(synced) == 1                                        # no change for any other file


def test_offer_outcome_list_on_a_damaged_file_says_so_and_changes_nothing(tmp_path, monkeypatch, capsys):
    from trading_agent import cli
    w, a, s = ready(tmp_path)
    _damage_offers(tmp_path, "{broken")
    monkeypatch.chdir(tmp_path.parent)
    monkeypatch.setenv("STATE_DIR", str(tmp_path))
    monkeypatch.setattr(la, "approvals_for", lambda settings, mode=None, groww=None: a)
    assert cli.main(["offer-outcome", "--list"]) == 1
    assert "approvals file could not be read" in capsys.readouterr().out
    assert (tmp_path / lo.OFFERS_FILE).read_text() == "{broken"
    assert datetime.now(IST) is not None
