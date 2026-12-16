"""Fix round 5: small closures from the re-review."""
import json
import threading
from datetime import timedelta

import pytest

from trading_agent import killswitch
from trading_agent import live_approval as la
from trading_agent import live_offers as lo
from trading_agent.live_offers import Refused

from .test_live_offers import make, rec
from .test_live_offers_placed import GID, _placed
from .test_live_offers_unknown import found, unknown_offer


# ---------------------------------------------------------------- 1: a missing figure on an unknown offer's look-up is incomplete
def test_a_cancelled_order_found_for_an_unknown_offer_without_a_filled_figure_changes_nothing(tmp_path):
    for word in ("CANCELLED", "REJECTED", "EXPIRED"):
        w, a, done = unknown_offer(tmp_path / word)
        w.lookups[done["id"]] = {**found("failed"), "order_status": word}
        w.statuses["GFOUND1"] = {"status": "failed", "order_status": word, "filled_quantity": 0.0, "filled_quantity_missing": True}
        a.resolve_unknown()
        assert a.book.get(done["id"])["status"] == "unknown" and w.sent == [] and a.results[done["id"]]["kind"] == "incomplete", word
        assert a.book.in_flight("live") == done["est_value"]
        w.now += timedelta(seconds=61)
        w.statuses["GFOUND1"] = {"status": "failed", "order_status": word, "filled_quantity": 0.0}        # an explicit 0: a definite answer
        a.resolve_unknown()
        assert a.book.get(done["id"])["status"] == "failed", word


def test_a_found_answer_with_no_filled_figure_at_all_and_no_status_read_is_incomplete_when_it_says_cancelled(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    a.deps = lo.Deps(**{**a.deps.__dict__, "status": None})
    w.lookups[done["id"]] = {"groww_order_id": "GFOUND1", "order_status": "CANCELLED", "status": "failed"}
    a.resolve_unknown()
    assert a.book.get(done["id"])["status"] == "unknown" and a.results[done["id"]]["kind"] == "incomplete"


def test_a_filled_answer_whose_status_read_lost_its_figure_still_resolves_from_the_first_answer(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = found("filled")
    w.statuses["GFOUND1"] = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": 0.0, "filled_quantity_missing": True,
                             "average_fill_price": None}
    a.resolve_unknown()
    assert a.book.get(done["id"])["status"] == "done" and a.book.get(done["id"])["filled"] == 47


# ---------------------------------------------------------------- 2: --without-lookup never overrides an answer Groww gave
@pytest.fixture
def cli_placed(tmp_path, monkeypatch, capsys):
    from trading_agent import cli
    w, a, done = _placed(tmp_path)
    monkeypatch.chdir(tmp_path.parent)
    monkeypatch.setenv("STATE_DIR", str(tmp_path))
    monkeypatch.setattr(la, "approvals_for", lambda s, mode=None, groww=None: a)

    def run(*argv):
        capsys.readouterr()
        code = cli.main(["offer-outcome", done["code"], *argv])
        out = capsys.readouterr()
        return code, out.out + out.err
    return w, a, done, run


def test_without_lookup_does_not_override_a_read_that_showed_the_order_open(cli_placed):
    w, a, done, run = cli_placed
    w.statuses[GID(done)] = {"status": "open", "order_status": "OPEN", "filled_quantity": 0}
    for argv in (["--not-placed"], ["--not-placed", "--without-lookup"]):
        code, out = run(*argv)
        assert code == 1 and "cannot be marked not placed" in out and a.book.get(done["id"])["status"] == "placed", argv


def test_without_lookup_says_plainly_that_nothing_was_checked_at_groww(cli_placed):
    w, a, done, run = cli_placed
    w.statuses[GID(done)] = {"status": "open", "order_status": None, "filled_quantity": 0}
    code, out = run("--not-placed", "--without-lookup")
    assert code == 0 and "Nothing was checked at Groww for this order: you said you checked the Groww app yourself" in out
    assert a.book.get(done["id"])["status"] == "failed"


def test_without_lookup_is_refused_when_the_order_has_a_fill_in_the_ledger(cli_placed):
    w, a, done, run = cli_placed
    a.book.settle(done["id"], ("placed",), ("live", "ITC", "buy", 0, 0), cumulative=(5, 420.0), status="placed")
    w.statuses[GID(done)] = {"status": "open", "order_status": None, "filled_quantity": 0}
    code, out = run("--not-placed", "--without-lookup")
    assert code == 1 and "already filled" in out and a.book.get(done["id"])["status"] == "placed"


# ---------------------------------------------------------------- 3: a stop's identity is a token fixed at engage
def _settings(tmp_path):
    from .test_fixround4 import _live_settings
    return _live_settings(tmp_path)


def test_a_stop_has_a_token_beside_the_halt_record_that_differs_for_every_new_stop_and_is_kept_by_a_re_engage(tmp_path):
    from .test_killswitch import AT
    s = _settings(tmp_path)
    killswitch.engage(s, by="x", now=AT)
    first = killswitch.stop_token(tmp_path)
    killswitch.engage(s, by="y", now=AT)
    assert killswitch.stop_token(tmp_path) == first and "token" not in killswitch.status(tmp_path)    # the HALT record's shape is unchanged
    killswitch.release(s, by="x", now=AT)
    assert killswitch.stop_token(tmp_path) is None
    killswitch.engage(s, by="x", now=AT)
    second = killswitch.stop_token(tmp_path)
    assert second != first and len(second) >= 16


def test_an_old_look_up_thread_never_adopts_a_new_stop_made_in_the_same_second(tmp_path, monkeypatch):
    from trading_agent.groww import GrowwBroker

    from .test_killswitch import AT, Notes, _by_reference, _Session, _unknown_offer, groww_routes, ok
    s = _settings(tmp_path)
    _unknown_offer(s)
    routes = groww_routes()
    routes[("GET", "/order/list")] = ok({"order_list": []})
    routes[("GET", "/order/status/reference/")] = _by_reference("OPEN")
    sess = _Session(routes, tmp_path)
    notes = Notes()
    real = killswitch._finish_lookups
    go = threading.Event()
    monkeypatch.setattr(killswitch, "_finish_lookups", lambda *a, **k: (go.wait(10), real(*a, **k))[1])
    killswitch.engage(s, by="x", broker_fn=lambda: GrowwBroker("tok", session=sess, live_orders=True), notifier=notes, now=AT, defer_lookups=True)
    killswitch.release(s, by="x", notifier=notes, now=AT)
    killswitch.engage(s, by="x", now=AT)                                    # a new stop at the very same second
    go.set()
    killswitch.wait_lookups()
    assert not [c for c in sess.calls if c[0] == "POST" and c[1].endswith("/order/cancel") and "GREF1" in json.dumps(c[2])]
    assert not [c for c in sess.calls if "/order/status/reference/" in c[1]] and killswitch.lookup_result(tmp_path) is None


def test_the_released_alert_says_what_was_cancelled_before_the_release(tmp_path, monkeypatch):
    from trading_agent.groww import GrowwBroker

    from .test_killswitch import AT, Notes, _by_reference, _open_row, _Session, _unknown_offer, groww_routes, ok
    s = _settings(tmp_path)
    _unknown_offer(s)
    routes = groww_routes()
    routes[("GET", "/order/list")] = ok({"order_list": [_open_row("TA-AAA111", "G71")]})
    routes[("GET", "/order/status/reference/")] = _by_reference("OPEN")
    sess = _Session(routes, tmp_path)
    notes = Notes()
    real = killswitch._finish_lookups
    go = threading.Event()
    monkeypatch.setattr(killswitch, "_finish_lookups", lambda *a, **k: (go.wait(10), real(*a, **k))[1])
    killswitch.engage(s, by="x", broker_fn=lambda: GrowwBroker("tok", session=sess, live_orders=True), notifier=notes, now=AT, defer_lookups=True)
    killswitch.release(s, by="x", notifier=notes, now=AT)
    go.set()
    killswitch.wait_lookups()
    body = notes.sent[-1][1]
    assert notes.sent[-1][0] == "[HALT] orders of unknown outcome were not looked up"
    assert "nothing was cancelled" not in body and "Cancelled before the release" in body and "HDFCBANK" in body and "G71" not in body.replace("(id G71", "")


def test_the_released_alert_with_nothing_cancelled_says_none(tmp_path, monkeypatch):
    from trading_agent.groww import GrowwBroker

    from .test_killswitch import AT, Notes, _by_reference, _Session, _unknown_offer, groww_routes, ok
    s = _settings(tmp_path)
    _unknown_offer(s)
    routes = groww_routes()
    routes[("GET", "/order/list")] = ok({"order_list": []})
    routes[("GET", "/order/status/reference/")] = _by_reference("OPEN")
    notes = Notes()
    real = killswitch._finish_lookups
    go = threading.Event()
    monkeypatch.setattr(killswitch, "_finish_lookups", lambda *a, **k: (go.wait(10), real(*a, **k))[1])
    killswitch.engage(s, by="x", broker_fn=lambda: GrowwBroker("tok", session=_Session(routes, tmp_path), live_orders=True), notifier=notes, now=AT,
                      defer_lookups=True)
    killswitch.release(s, by="x", notifier=notes, now=AT)
    go.set()
    killswitch.wait_lookups()
    assert "Cancelled before the release: none" in notes.sent[-1][1]


# ---------------------------------------------------------------- 4: the owner's quantity is below what the engine already holds
def test_an_owners_final_quantity_below_what_the_engine_already_holds_says_so(tmp_path):
    w, a, done = _placed(tmp_path)
    a.book.settle(done["id"], ("placed",), ("live", "ITC", "buy", 0, 0), cumulative=(12, 420.0), status="placed")
    real_check = a._owner_may_act

    def stale(oid, *args, **kw):          # the owner's command read the offer before the watch booked 12
        out = dict(real_check(oid, *args, **kw))
        out["filled"] = 0
        return out
    a._owner_may_act = stale              # type: ignore[method-assign]
    with pytest.raises(Refused) as e:
        a.mark_placed(done["id"], 5, 420.0, "cli")
    assert str(e.value) == "The engine already holds a larger fill of 12 for this order; nothing was changed."
    assert a.book.get(done["id"])["status"] == "placed" and a.book.ledger("live")["ITC"]["qty"] == 12


# ---------------------------------------------------------------- 5: the unused reconcile() is gone
def test_the_unwired_reconcile_is_gone_and_the_hardened_one_is_what_exists(tmp_path):
    w, a = make(tmp_path)
    assert not hasattr(a, "reconcile") and hasattr(a, "reconcile_placed")
    assert rec is not None
