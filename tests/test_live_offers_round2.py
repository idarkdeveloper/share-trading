"""Fix round 2: what counts as 'Groww has no such order', a status read of zero never stands in for a real figure, and the
guards the review found untested."""

import pytest
import requests

from trading_agent import live_approval as la
from trading_agent.live_offers import Deps

from .test_live_approval_outcome import lookup_session, broker, unknown_offer_in  # noqa: F401
from .test_groww_live import ok
from .test_groww_outcome import NotJSON
from .test_live_offers import make, rec
from .test_live_offers_fixround import failed_read  # noqa: F401
from .test_live_offers_unknown import found, unknown_offer

OID = "a1b2c3d4e5f6"

# ---------------------------------------------------------------- I1: only a 404 or an empty payload is 'not found'
EMPTY = [(404, {}), ok(None), ok({}), ok([]), {}]
UNREADABLE = [ok({"order_status": "EXECUTED", "filled_quantity": 47, "order_reference_id": "AP-A1B2C3D4E5F6"}),
              ok([{"groww_order_id": "G1", "order_status": "OPEN"}]), ok("EXECUTED"), ok({"groww_order_id": ""}),
              ok({"groww_order_id": None, "order_status": "REJECTED"}), ok({"groww_order_id": 0}), ok({"weird": 1}),
              ok({"order": {"groww_order_id": "G1"}}), ok(123)]


@pytest.mark.parametrize("answer", EMPTY, ids=[str(i) for i in range(len(EMPTY))])
def test_an_empty_answer_or_a_404_is_not_found(settings, answer):
    assert la.build_deps(settings, "live", groww=broker(lookup_session(answer))).lookup(OID) == {}


@pytest.mark.parametrize("answer", UNREADABLE, ids=[str(i) for i in range(len(UNREADABLE))])
def test_any_other_answer_without_a_usable_order_id_is_not_a_not_found(settings, answer):
    out = la.build_deps(settings, "live", groww=broker(lookup_session(answer))).lookup(OID)
    assert out != {} and out.get("unreadable")                      # the engine reads this as 'the answer could not be read'


def test_a_non_json_success_answer_is_an_error_not_a_not_found(settings):
    with pytest.raises(Exception):
        la.build_deps(settings, "live", groww=broker(lookup_session(NotJSON(200)))).lookup(OID)


def test_the_engine_calls_an_unreadable_answer_incomplete_never_not_found(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    for answer in ({"unreadable": "no order id", "order_status": "EXECUTED"}, {"unreadable": "list"}):
        w.lookups[done["id"]] = answer
        a.resolve_unknown(force=True)
        assert a.results[done["id"]]["kind"] == "incomplete" and "could not be read" in a.results[done["id"]]["detail"]
    w.lookups[done["id"]] = {}
    a.resolve_unknown(force=True)
    assert a.results[done["id"]]["kind"] == "not_found"
    assert a.book.get(done["id"])["status"] == "unknown"


def test_the_cli_says_the_answer_could_not_be_read_and_needs_without_lookup(settings, monkeypatch, capsys):
    from trading_agent import cli
    monkeypatch.chdir(settings.state_dir.parent)
    monkeypatch.setenv("STATE_DIR", str(settings.state_dir))
    w, a, done = unknown_offer_in(settings)
    w.lookups[done["id"]] = {"unreadable": "no order id", "order_status": "EXECUTED"}
    monkeypatch.setattr(la, "approvals_for", lambda s, mode=None, groww=None: a)
    code = cli.main(["offer-outcome", done["code"], "--not-placed"])
    out = capsys.readouterr().out
    assert code == 1 and "could not be read" in out and "no order with" not in out and "--without-lookup" in out
    assert a.book.get(done["id"])["status"] == "unknown"
    assert cli.main(["offer-outcome", done["code"], "--not-placed", "--without-lookup"]) == 0
    assert a.book.get(done["id"])["status"] == "failed"


# ---------------------------------------------------------------- M5: guards that had no test
def test_an_order_that_reads_executed_with_nothing_filled_does_not_free_the_budget(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = {**found("filled"), "filled_quantity": 0}
    w.statuses["GFOUND1"] = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": 0, "average_fill_price": 419.5}
    a.resolve_unknown()
    assert a.book.get(done["id"])["status"] == "unknown" and a.book.in_flight("live") == done["est_value"] and a.book.ledger("live") == {}


@pytest.mark.parametrize("filled", [48, 60, 94, 95])
def test_a_fill_between_the_quantity_and_twice_the_quantity_is_not_recorded(tmp_path, filled):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = {**found("filled"), "filled_quantity": filled}
    w.statuses["GFOUND1"] = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": filled, "average_fill_price": 419.5}
    a.resolve_unknown()
    assert a.book.get(done["id"])["status"] == "unknown" and a.book.ledger("live") == {}


def test_a_zero_from_a_partial_status_read_does_not_stand_in_for_the_found_quantity(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = found("filled")
    w.statuses["GFOUND1"] = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": 0.0, "average_fill_price": None}
    a.resolve_unknown()
    o = a.book.get(done["id"])
    assert o["status"] == "done" and o["filled"] == 47 and a.book.ledger("live")["ITC"]["qty"] == 47
    assert o.get("mismatch_alerted_at") is None and len(w.sent) == 1 and "does not match" not in w.sent[0]


def test_a_status_read_with_a_real_larger_fill_still_wins_over_an_older_smaller_one(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = found("open")
    w.statuses["GFOUND1"] = {"status": "open", "order_status": "OPEN", "filled_quantity": 7, "average_fill_price": 420.0}
    a.resolve_unknown()
    assert a.book.get(done["id"])["filled"] == 7


def test_reconcile_of_a_part_filled_placed_offer_adds_only_what_is_new(tmp_path):
    w, a, done = unknown_offer(tmp_path)
    w.lookups[done["id"]] = found("open")
    w.statuses["GFOUND1"] = {"status": "open", "order_status": "OPEN", "filled_quantity": 7, "average_fill_price": 420.0}
    a.resolve_unknown()
    assert a.book.ledger("live")["ITC"]["qty"] == 7
    w.statuses["GFOUND1"] = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": 47, "average_fill_price": 419.0}
    a.book.update(done["id"], ("placed",), order={"groww_order_id": "GFOUND1"})
    assert a.reconcile_placed(force=True) == 1
    led = a.book.ledger("live")["ITC"]
    assert led["qty"] == 47 and led["cost"] == pytest.approx(47 * 419.0, abs=0.02)   # the total is the cumulative quantity times the cumulative average


# ---------------------------------------------------------------- M6: no second, non-atomic fill; a loud alert instead
def test_a_result_that_cannot_be_written_because_the_offer_moved_on_alerts_and_fills_nothing(tmp_path):
    w, a = make(tmp_path)
    o = a.make_offer(rec(notional=7_600))
    real = a.deps.place

    def place(offer, qty, ref):
        a.book.update(offer["id"], ("executing",), status="unknown", reference="AP-X")        # another process, meanwhile
        return real(offer, qty, ref)
    a.deps = Deps(**{**a.deps.__dict__, "place": place})
    a.approve(o["id"], "app")
    assert a.book.get(o["id"])["status"] == "unknown" and a.book.ledger("live") == {}          # no second, non-atomic fill
    assert len(w.sent) == 1 and "could not be recorded" in w.sent[0] and "Check Groww now" in w.sent[0]
    assert a.book.in_flight("live") == a.book.get(o["id"])["est_value"]                         # still counted


@pytest.mark.parametrize("answer", [(500, {}), (429, {}), (403, {}), (503, {})])
def test_other_http_errors_are_errors_not_a_not_found(settings, answer):
    with pytest.raises(requests.HTTPError):
        la.build_deps(settings, "live", groww=broker(lookup_session(answer))).lookup(OID)
