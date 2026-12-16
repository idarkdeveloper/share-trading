"""Fix round 4: a fill is never counted twice, a damaged budget or brake file switches off buys only, and the smaller findings of the
independent review. Fakes only."""
import json
import threading
import time
from datetime import timedelta
from types import SimpleNamespace

import pytest

from trading_agent import day_brake, killswitch
from trading_agent import live_approval as la
from trading_agent import live_offers as lo
from trading_agent.live_offers import Approvals, Refused

from .test_live_offers import make, rec
from .test_live_offers_placed import GID, _placed

PART = {"status": "open", "order_status": "OPEN", "filled_quantity": 5, "average_fill_price": 420.0}
FULL = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": 18, "average_fill_price": 420.0}


def _second(tmp_path, w):
    return Approvals(tmp_path, w.deps(), mode="live", live_orders=True, require_review=False, ddpi_confirmed=True)


def _two_reads(tmp_path, answers):
    """The watch tick (a) and `offer-outcome` (b, forced) read Groww at the same moment and each gets its own answer."""
    w, a, done = _placed(tmp_path)
    gid = GID(done)
    b = _second(tmp_path, w)
    w.now += timedelta(seconds=61)
    barrier = threading.Barrier(2)

    def make_status(ans, slow):
        def status(order_id):
            assert order_id == gid
            barrier.wait(30)                     # both snapshots are taken before either answer is written
            if slow:
                time.sleep(0.2)
            return dict(ans)
        return status
    a.deps.status = make_status(answers[0], False)
    b.deps.status = make_status(answers[1], True)
    t1 = threading.Thread(target=lambda: a.reconcile_placed(force=True, only=done["id"]))   # both forced: neither can be skipped by the spacing
    t2 = threading.Thread(target=lambda: b.reconcile_placed(force=True, only=done["id"]))
    t1.start(); t2.start(); t1.join(); t2.join()
    return a, done


@pytest.mark.parametrize("round_", range(6))
def test_two_reads_of_the_same_part_fill_count_it_once(tmp_path, round_):
    a, done = _two_reads(tmp_path, (PART, PART))
    assert a.book.ledger("live")["ITC"]["qty"] == a.book.get(done["id"])["filled"] == 5


@pytest.mark.parametrize("round_", range(6))
def test_a_part_fill_and_the_completion_read_together_count_18_not_23(tmp_path, round_):
    a, done = _two_reads(tmp_path, (PART, FULL))
    assert a.book.ledger("live")["ITC"]["qty"] == 18 and a.book.get(done["id"])["status"] == "done"
    assert a.book.get(done["id"])["filled"] == 18


@pytest.mark.parametrize("round_", range(6))
def test_the_completion_read_first_and_the_part_fill_second_count_18(tmp_path, round_):
    a, done = _two_reads(tmp_path, (FULL, PART))
    assert a.book.ledger("live")["ITC"]["qty"] == 18 and a.book.get(done["id"])["status"] == "done"


@pytest.mark.parametrize("round_", range(6))
def test_the_owner_records_the_final_fill_while_the_watch_adds_a_part_fill(tmp_path, round_):
    w, a, done = _placed(tmp_path)
    gid = GID(done)
    owner = _second(tmp_path, w)
    w.statuses[gid] = dict(PART)
    fired = []
    real_now = owner.deps.now

    def now():       # mark_placed reads what is already filled first, builds its event, then settles: the watch lands in between
        if not fired:
            fired.append(1)
            w.now += timedelta(seconds=61)
            a.reconcile_placed(limit=1)
        return real_now()
    owner.deps.now = now
    owner.mark_placed(done["id"], 18, 420.0, "cli")
    assert a.book.ledger("live")["ITC"]["qty"] == 18 and a.book.get(done["id"])["filled"] == 18


def test_settle_given_the_cumulative_figure_adds_only_the_difference_and_never_lowers_it(tmp_path):
    w, a, done = _placed(tmp_path)
    for cum, expect in ((5, 5), (5, 5), (12, 12), (7, None), (18, 18)):
        out = a.book.settle(done["id"], ("placed",), ("live", "ITC", "buy", 0, 0), cumulative=(cum, 420.0), status="placed")
        if expect is None:
            assert out is None                                    # a smaller figure than the stored one is not written
        else:
            assert a.book.ledger("live")["ITC"]["qty"] == expect == a.book.get(done["id"])["filled"]


def test_each_new_slice_is_costed_so_that_the_total_is_the_cumulative_quantity_times_the_cumulative_average(tmp_path):
    w, a, done = _placed(tmp_path)
    a.book.settle(done["id"], ("placed",), ("live", "ITC", "buy", 0, 0), cumulative=(4, 100.0), status="placed")
    a.book.settle(done["id"], ("placed",), ("live", "ITC", "buy", 0, 0), cumulative=(10, 101.0), status="placed")
    row = a.book.ledger("live")["ITC"]
    assert row["qty"] == 10 and row["cost"] == pytest.approx(1010.0, abs=0.01)
    a.book.settle(done["id"], ("placed",), ("live", "ITC", "buy", 0, 0), cumulative=(18, 100.5), status="done")
    assert a.book.ledger("live")["ITC"]["cost"] == pytest.approx(18 * 100.5, abs=0.02)


def test_the_first_fill_of_a_normal_placement_is_costed_as_before(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec(notional=7_600))
    a.approve(o["id"], "app")
    assert a.book.ledger("live")["ITC"] == {"qty": 18, "cost": round(18 * 420.0, 2)}
    assert a.book.get(o["id"])["booked_cost"] == pytest.approx(18 * 420.0)


# ---------------------------------------------------------------- I2: a damaged budget or brake file switches off BUYS only
def _ready(tmp_path):
    w, a = make(tmp_path, ddpi_confirmed=True)
    return w, a, SimpleNamespace(state_dir=tmp_path, live_approval=True, live_approval_budget=100_000.0)


def test_a_damaged_budget_file_is_a_buys_off_reason_not_a_page_wide_error(tmp_path):
    w, a, s = _ready(tmp_path)
    (tmp_path / lo.BUDGET_FILE).write_text("garbage")
    st = la.api_state(s, a)
    assert "approvals_error" not in st and st["buys_off"].startswith("The budget file could not be read; buys are off until it is repaired:")
    assert a.summary().get("unreadable") is None


def test_a_damaged_day_brake_file_is_a_buys_off_reason_too_and_both_are_said(tmp_path):
    w, a, s = _ready(tmp_path)
    (tmp_path / day_brake.FILE).write_text("garbage")
    st = la.api_state(s, a)
    assert "approvals_error" not in st and "day brake: its file could not be read" in st["buys_off"]
    (tmp_path / lo.BUDGET_FILE).write_text("garbage")
    st = la.api_state(s, a)
    assert "budget file could not be read" in st["buys_off"] and "day brake: its file could not be read" in st["buys_off"]


def test_a_damaged_approvals_file_is_still_page_wide_and_an_undamaged_state_has_neither_key(tmp_path):
    w, a, s = _ready(tmp_path)
    assert "approvals_error" not in la.api_state(s, a) and "buys_off" not in la.api_state(s, a)
    (tmp_path / lo.OFFERS_FILE).write_text("{broken")
    st = la.api_state(s, a)
    assert st["approvals_error"].startswith("The approvals file could not be read") and "buys_off" not in st


def test_the_phone_feed_and_the_legacy_page_carry_the_buys_off_reason(tmp_path, monkeypatch):
    from trading_agent import app_views
    seen = {}

    class V(app_views.Views):
        def __init__(self):
            pass

        def _as_of(self, now):
            return "x"

        def _put(self, name, doc):
            seen["doc"] = doc
    base = {"on": True, "mode": "live", "budget": {}, "remaining": 1, "open": [], "recent": []}
    monkeypatch.setattr(la, "api_state", lambda s: {**base, "buys_off": "The budget file could not be read; buys are off until it is repaired: x"})
    v = V()
    v.settings = SimpleNamespace()
    v._tl = SimpleNamespace()
    v.write_offers()
    assert seen["doc"]["buys_off"].startswith("The budget file could not be read") and "approvals_error" not in seen["doc"]
    monkeypatch.setattr(la, "api_state", lambda s: base)
    v.write_offers()
    assert "buys_off" not in seen["doc"]
    html = (la.Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    assert "${APR.buys_off ? `<div" in html
    model = (la.Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "next" / "pages" / "approvals-model.js").read_text(encoding="utf-8")
    assert "ap.buys_off" in model and 'o.side === "buy"' in model


# ---------------------------------------------------------------- M1: evaluate never overwrites a damaged brake file
def test_the_day_brake_check_never_overwrites_a_damaged_file_and_the_brake_stays_on(tmp_path):
    p = tmp_path / day_brake.FILE
    p.write_text("{broken")
    settings = SimpleNamespace(state_dir=tmp_path, day_brake_pct=3.5)

    class B:
        def positions(self):      # holdings with no previous close: the check would write an "unknown" record
            return [SimpleNamespace(symbol="X", qty=10, current_price=100.0)]

        def available_cash(self):
            return 100.0
    now = lo.datetime(2026, 12, 14, 10, 0, tzinfo=lo.IST)
    for _ in range(2):
        assert day_brake.evaluate(settings, B(), lambda s: None, now) is None
    assert p.read_text() == "{broken" and "could not be read" in (day_brake.reason(tmp_path, now) or "")
    p.unlink()                                                  # repaired by the owner (moved away): the check works again
    assert day_brake.evaluate(settings, B(), lambda s: None, now)["unknown"] is True
    assert "cannot be measured" in (day_brake.reason(tmp_path, now) or "")


# ---------------------------------------------------------------- M2: --placed is refused while Groww shows the order open
def test_placed_is_refused_while_groww_shows_the_order_open_whatever_the_quantity(tmp_path):
    w, a, done = _placed(tmp_path)
    w.statuses[GID(done)] = dict(PART)
    a.reconcile_placed(force=True, only=done["id"])
    assert a.results[done["id"]]["kind"] == "open"
    with pytest.raises(Refused, match="still open at Groww"):
        a.mark_placed(done["id"], 5, 420.0, "cli")
    o = a.book.get(done["id"])
    assert o["status"] == "placed" and a.book.in_flight("live") > 0 and a.book.ledger("live")["ITC"]["qty"] == 5


def test_the_cli_says_why_placed_is_refused_while_the_order_is_open(tmp_path, monkeypatch, capsys):
    from trading_agent import cli
    w, a, done = _placed(tmp_path)
    w.statuses[GID(done)] = dict(PART)
    monkeypatch.chdir(tmp_path.parent)
    monkeypatch.setenv("STATE_DIR", str(tmp_path))
    monkeypatch.setattr(la, "approvals_for", lambda s, mode=None, groww=None: a)
    assert cli.main(["offer-outcome", done["code"], "--placed", "5", "420"]) == 1
    out = capsys.readouterr().out
    assert "still open at Groww" in out and "cannot be recorded" in out and a.book.get(done["id"])["status"] == "placed"


# ---------------------------------------------------------------- M6: a missing filled figure is not an explicit zero
def test_a_cancelled_order_whose_filled_figure_is_missing_is_not_marked_failed(tmp_path):
    w, a, done = _placed(tmp_path)
    w.now += timedelta(seconds=61)
    w.statuses[GID(done)] = {"status": "failed", "order_status": "CANCELLED", "filled_quantity": 0.0, "filled_quantity_missing": True}
    a.reconcile_placed()
    assert a.book.get(done["id"])["status"] == "placed" and w.sent == [] and a.results[done["id"]]["kind"] == "incomplete"
    w.now += timedelta(seconds=61)
    w.statuses[GID(done)] = {"status": "failed", "order_status": "CANCELLED", "filled_quantity": 0.0}
    a.reconcile_placed()
    assert a.book.get(done["id"])["status"] == "failed"                            # an explicit 0 is a definite answer


def test_the_status_read_flags_a_filled_figure_it_did_not_get():
    from trading_agent.groww import GrowwBroker
    from .conftest import FakeSession
    from .test_groww_live import ok
    sess = FakeSession({("GET", "/order/status/G1"): ok({"groww_order_id": "G1", "order_status": "CANCELLED"})})
    b = GrowwBroker("tok", session=sess, live_orders=True, sleep=lambda s: None)
    assert b.confirm_order("G1", tries=1)["filled_quantity_missing"] is True
    sess = FakeSession({("GET", "/order/status/G1"): ok({"groww_order_id": "G1", "order_status": "CANCELLED", "filled_quantity": 0})})
    b = GrowwBroker("tok", session=sess, live_orders=True, sleep=lambda s: None)
    assert b.confirm_order("G1", tries=1)["filled_quantity_missing"] is False


def test_a_zero_from_a_read_that_gave_no_figure_does_not_lower_a_found_quantity(tmp_path):
    from .test_live_offers_unknown import found, unknown_offer
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = found("filled")
    w.statuses["GFOUND1"] = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": 0.0, "filled_quantity_missing": True,
                             "average_fill_price": None}
    a.resolve_unknown()
    assert a.book.get(done["id"])["status"] == "done" and a.book.get(done["id"])["filled"] == 47


# ---------------------------------------------------------------- M4: the background look-ups after a release
def _live_settings(tmp_path):
    import dataclasses

    from .test_killswitch import AT  # noqa: F401
    from .conftest import Settings
    s = Settings(anthropic_api_key="t", claude_model="m", market="in", data_source="quiver", broker="groww", quiver_api_key="q",
                 groww_access_token=None, groww_api_key=None, groww_api_secret=None, groww_totp_secret=None, groww_live_orders=True,
                 groww_exchange="NSE", alpaca_key_id=None, alpaca_secret=None, alpaca_base_url="https://paper-api.alpaca.markets",
                 watch_investor="x", watch_source="congress", paper_starting_cash=1, auto_trade=False, resend_api_key=None,
                 notify_email_to=None, notify_email_from="x <a@b.c>", notify_webhook_url=None, state_dir=tmp_path)
    return dataclasses.replace(s)


def test_after_a_release_the_background_look_ups_cancel_nothing_and_write_no_result(tmp_path, monkeypatch):
    from trading_agent.groww import GrowwBroker
    from .test_killswitch import AT, Notes, _by_reference, _Session, _unknown_offer, groww_routes, ok
    s = _live_settings(tmp_path)
    _unknown_offer(s)
    gate = threading.Event()

    class Slow(_Session):
        def request(self, method, url, **kw):
            if "/order/status/reference/" in url:
                assert gate.wait(10)
            return super().request(method, url, **kw)
    routes = groww_routes()
    routes[("GET", "/order/list")] = ok({"order_list": []})
    routes[("GET", "/order/status/reference/")] = _by_reference("OPEN")
    sess = Slow(routes, tmp_path)
    notes = Notes()
    real = killswitch._finish_lookups
    go = threading.Event()
    monkeypatch.setattr(killswitch, "_finish_lookups", lambda *a, **k: (go.wait(10), real(*a, **k))[1])   # the thread starts after the release
    killswitch.engage(s, by="x", broker_fn=lambda: GrowwBroker("tok", session=sess, live_orders=True), notifier=notes, now=AT, defer_lookups=True)
    killswitch.release(s, by="x", notifier=notes, now=AT)
    go.set()
    gate.set()
    killswitch.wait_lookups()
    assert not [c for c in sess.calls if c[0] == "POST" and c[1].endswith("/order/cancel") and "GREF1" in json.dumps(c[2])]
    assert not [c for c in sess.calls if "/order/status/reference/" in c[1]]            # not even asked: trading had been released
    assert killswitch.lookup_result(tmp_path) is None
    assert any("not looked up" in n[1] or "released" in n[1] for n in notes.sent[2:])


def test_if_the_look_ups_themselves_fail_the_owner_is_told_and_a_result_is_kept(tmp_path, monkeypatch):
    from trading_agent.groww import GrowwBroker
    from .test_killswitch import AT, Notes, _by_reference, _Session, _unknown_offer, groww_routes, ok
    s = _live_settings(tmp_path)
    _unknown_offer(s)
    routes = groww_routes()
    routes[("GET", "/order/list")] = ok({"order_list": []})
    routes[("GET", "/order/status/reference/")] = _by_reference("OPEN")
    sess = _Session(routes, tmp_path)
    notes = Notes()
    monkeypatch.setattr(killswitch, "_settle_unknown", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom")))
    killswitch.engage(s, by="x", broker_fn=lambda: GrowwBroker("tok", session=sess, live_orders=True), notifier=notes, now=AT, defer_lookups=True)
    killswitch.wait_lookups()
    assert notes.sent[-1][0] == "[HALT] orders of unknown outcome looked up"
    assert "look-ups failed" in notes.sent[-1][1] and "Check the Groww app" in notes.sent[-1][1]
    assert "look-ups failed" in killswitch.lookup_result(tmp_path)["summary"]


def test_a_release_between_the_look_up_and_the_cancel_stops_the_cancel(tmp_path):
    from trading_agent.groww import GrowwBroker
    from .test_killswitch import AT, Notes, _by_reference, _Session, _unknown_offer, groww_routes, ok
    s = _live_settings(tmp_path)
    _unknown_offer(s)
    released = []

    class ReleaseInside(_Session):
        def request(self, method, url, **kw):
            out = super().request(method, url, **kw)
            if "/order/status/reference/" in url and not released:
                released.append(killswitch.release(s, by="x", now=AT))        # the owner releases while the answer is on its way
            return out
    routes = groww_routes()
    routes[("GET", "/order/list")] = ok({"order_list": []})
    routes[("GET", "/order/status/reference/")] = _by_reference("OPEN")
    sess = ReleaseInside(routes, tmp_path)
    notes = Notes()
    killswitch.engage(s, by="x", broker_fn=lambda: GrowwBroker("tok", session=sess, live_orders=True), notifier=notes, now=AT, defer_lookups=True)
    killswitch.wait_lookups()
    assert released == [True]
    assert not [c for c in sess.calls if c[0] == "POST" and c[1].endswith("/order/cancel") and "GREF1" in json.dumps(c[2])]
    assert killswitch.lookup_result(tmp_path) is None


def test_an_executed_read_with_no_filled_figure_is_incomplete_and_silent_not_a_mismatch_alert(tmp_path):
    w, a, done = _placed(tmp_path)
    w.now += timedelta(seconds=61)
    w.statuses[GID(done)] = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": 0.0, "filled_quantity_missing": True,
                             "average_fill_price": 420.0}
    a.reconcile_placed()
    assert a.results[done["id"]]["kind"] == "incomplete" and w.sent == [] and a.book.get(done["id"])["status"] == "placed"


def test_the_buys_off_banner_has_the_same_loss_class_as_the_approvals_banner():
    html = (la.Path(__file__).resolve().parents[1] / "trading_agent" / "ui" / "index.html").read_text(encoding="utf-8")
    assert '<div class="sub pl-loss" role="alert">${esc(APR.buys_off)}</div>' in html
    assert '<div class="sub pl-loss" role="alert">${esc(APR.approvals_error)}</div>' in html
