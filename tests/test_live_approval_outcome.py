"""Finding out what happened to an approved order whose outcome is not known: the real wiring (the look-up, the watch's call,
the owner's command). Everything is a fake: a Groww client on a recording session that can only be asked, no network, no key.
The central proof: no resolution path ever sends a write request to Groww."""
import json
from datetime import timedelta
from types import SimpleNamespace

import pytest
import requests

from trading_agent import cli, live_approval as la
from trading_agent.broker import OrderOutcomeUnknown
from trading_agent.groww import GrowwBroker
from trading_agent.watch import Watcher

from .conftest import Seq
from .test_groww_live import ok, routes
from .test_groww_outcome import NotJSON, StatusSession
from .test_live_offers import make, rec

OID = "a1b2c3d4e5f6"
REF = "AP-A1B2C3D4E5F6"
NO_ORDER = {"status": "FAILURE", "error": {"code": "GA004", "message": "no such order"}}


def broker(sess):
    return GrowwBroker("tok", session=sess, live_orders=True, sleep=lambda s: None)


def lookup_session(answer):
    return StatusSession(routes({("GET", "/order/status/reference/"): answer,
                                 ("GET", "/order/status/GFOUND"): ok({"groww_order_id": "GFOUND", "order_status": "EXECUTED",
                                                                      "filled_quantity": 47}),
                                 ("GET", "/order/detail/GFOUND"): ok({"groww_order_id": "GFOUND", "average_fill_price": 419.5,
                                                                      "filled_quantity": 47})}))


def unknown_offer_in(settings, **kw):
    """A live offer on file whose outcome is not known; the engine's own world, written to the settings' state folder."""
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    w, a = make(settings.state_dir, ddpi_confirmed=True)
    o = a.make_offer(rec(notional=20_000))
    w.fail_with = OrderOutcomeUnknown(la.approved_reference(o["id"]), requests.ReadTimeout("x"))
    done = a.approve(o["id"], "app")
    w.sent.clear()
    return w, a, done


def reads_only(sess):
    return sess.writes() == [] and all(c[0] == "GET" for c in sess.calls)


def test_the_lookup_only_reads(settings):
    sess = lookup_session(ok({"groww_order_id": "GFOUND", "order_status": "OPEN"}))
    deps = la.build_deps(settings, "live", groww=broker(sess))
    out = deps.lookup(OID)
    assert [c[1].rsplit("/", 1)[-1] for c in sess.calls] == [REF] and "/order/status/reference/" in sess.calls[0][1]
    assert out["groww_order_id"] == "GFOUND" and out["status"] == "open"
    assert reads_only(sess)
    filled = la.build_deps(settings, "live", groww=broker(lookup_session(ok({"groww_order_id": "G", "order_status": "EXECUTED"}))))
    assert filled.lookup(OID)["status"] == "filled"
    none = la.build_deps(settings, "live", groww=broker(lookup_session(ok({}))))
    assert none.lookup(OID) == {}


def test_the_look_up_says_nothing_when_groww_has_no_such_order_and_raises_when_it_cannot_answer(settings):
    sess = lookup_session(NO_ORDER)
    deps = la.build_deps(settings, "live", groww=broker(sess))
    with pytest.raises(Exception):
        deps.lookup(OID)                       # the engine counts an error as a look-up that found nothing
    assert reads_only(sess)


def test_practice_has_no_lookup(settings):
    assert la.build_deps(settings, "dry").lookup is None
    assert la.build_deps(settings, "live", groww=broker(lookup_session(ok({})))).lookup is not None


def test_a_given_client_is_the_one_used_and_none_is_built(settings, monkeypatch):
    import trading_agent.runner as runner
    monkeypatch.setattr(runner, "make_groww", lambda *a, **k: (_ for _ in ()).throw(AssertionError("a new client was built")))
    sess = lookup_session(ok({}))
    la.build_deps(settings, "live", groww=broker(sess)).lookup(OID)
    assert len(sess.calls) == 1


def test_resolve_outstanding_builds_nothing_without_an_unknown_live_offer(settings, monkeypatch):
    monkeypatch.setattr(la, "approvals_for", lambda *a, **k: pytest.fail("approvals were built"))
    assert la.resolve_outstanding(settings, object()) == 0                 # no offers file at all
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    w, a = make(settings.state_dir)
    o = a.make_offer(rec())
    assert la.resolve_outstanding(settings, object()) == 0                 # a pending offer
    a.approve(o["id"], "app")
    assert la.resolve_outstanding(settings, object()) == 0                 # a done one


def test_resolve_outstanding_never_raises(settings, monkeypatch):
    unknown_offer_in(settings)
    monkeypatch.setattr(la, "approvals_for", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom")))
    assert la.resolve_outstanding(settings, object()) == 0


@pytest.mark.parametrize("answer", [
    ok({"groww_order_id": "GFOUND", "order_status": "EXECUTED", "filled_quantity": 47}),
    ok({"groww_order_id": "GFOUND", "order_status": "OPEN"}),
    ok({"groww_order_id": "GFOUND", "order_status": "REJECTED"}),
    NO_ORDER, ok({}), (503, {}), (500, NO_ORDER), (404, {}), NotJSON(502), NotJSON(200),
    requests.Timeout("t"), requests.ConnectionError("c"), ValueError("v"),
    Seq(requests.Timeout("t"), ok({"groww_order_id": "GFOUND", "order_status": "OPEN"}))])
def test_no_resolution_ever_sends_a_write_request(settings, monkeypatch, answer):
    """Every kind of answer and error of the look-up, through the watch's path, forced as often as the engine allows:
    only GET requests, never a POST (no order, no cancel, no modify)."""
    w, a, done = unknown_offer_in(settings)
    sess = lookup_session(answer)
    b = broker(sess)
    monkeypatch.setattr(la, "build_deps", _with_fake_world(w, la.build_deps))
    for _ in range(4):
        la.resolve_outstanding(settings, b)
        w.now += timedelta(seconds=61)
    ap = la.approvals_for(settings, mode="live", groww=b)
    ap.resolve_unknown(force=True)
    assert reads_only(sess), [c[:2] for c in sess.calls if c[0] != "GET"]
    assert not any("/order/create" in c[1] or "/order/cancel" in c[1] or "/order/modify" in c[1] for c in sess.calls)


def _with_fake_world(w, real_build):
    """The real deps (the real look-up and status on the given client) with the engine's fake clock and fake outside world."""
    def build(settings, mode, groww=None):
        real = real_build(settings, mode, groww)
        fake = w.deps()
        return type(real)(**{**fake.__dict__, "lookup": real.lookup, "status": real.status})
    return build


def test_found_through_the_real_lookup_fills_the_ledger_once(settings, monkeypatch):
    w, a, done = unknown_offer_in(settings)
    sess = lookup_session(ok({"groww_order_id": "GFOUND", "order_status": "OPEN"}))
    monkeypatch.setattr(la, "build_deps", _with_fake_world(w, la.build_deps))
    assert la.resolve_outstanding(settings, broker(sess)) == 0
    o = a.book.get(done["id"])
    assert o["status"] == "done" and o["filled"] == 47 and a.book.ledger("live")["ITC"]["qty"] == 47
    assert len(w.sent) == 1 and "found at Groww: filled" in w.sent[0] and reads_only(sess)
    assert la.resolve_outstanding(settings, broker(sess)) == 0 and len(w.sent) == 1


# ------------------------------------------------------------------------------------------ the watch
def test_the_watch_passes_its_own_client(settings, monkeypatch):
    sess = lookup_session(ok({}))
    b = broker(sess)
    seen = []
    monkeypatch.setattr(la, "resolve_outstanding", lambda s, br: seen.append((s, br)) or 3)
    w = Watcher(settings, broker=b)
    out = w.sync_live()
    assert seen == [(settings, b)] and out["approvals"] == 3


def test_a_failing_resolution_never_stops_the_watch_sync(settings, monkeypatch):
    monkeypatch.setattr(la, "resolve_outstanding", lambda s, br: (_ for _ in ()).throw(KeyError("x")))
    out = Watcher(settings, broker=broker(lookup_session(ok({})))).sync_live()
    assert out["approvals_error"] == "KeyError" and "gtt" in out


def test_the_watch_does_not_look_anything_up_on_paper_or_when_paused(settings, monkeypatch):
    monkeypatch.setattr(la, "resolve_outstanding", lambda s, br: pytest.fail("resolved"))
    from trading_agent.broker import LocalPaperBroker
    assert Watcher(settings, broker=LocalPaperBroker(settings.state_dir.parent / "pb.json")).sync_live() is None
    sess = lookup_session(ok({}))
    assert Watcher(settings, broker=GrowwBroker("tok", session=sess, live_orders=False)).sync_live() is None
    assert sess.calls == []


def test_sync_live_end_to_end_resolves_with_the_watchs_client_and_keeps_the_order_record(settings):
    w, a, done = unknown_offer_in(settings)
    sess = lookup_session(ok({"groww_order_id": "GFOUND", "order_status": "OPEN"}))
    sess.table[("GET", "/order/status/GFOUND")] = ok({"groww_order_id": "GFOUND", "order_status": "OPEN", "filled_quantity": 0})
    wt = Watcher(settings, broker=broker(sess))
    out = wt.sync_live()
    assert out["approvals"] == 0 and a.book.get(done["id"])["status"] == "placed"
    state = json.loads((settings.state_dir / "state.json").read_text())
    assert any(o.get("groww_order_id") == "GFOUND" for o in state["live_orders"])      # the watch's own save did not undo it
    assert sess.writes() == []


def test_the_watch_idles_while_halted_and_no_look_up_happens(settings):
    unknown_offer_in(settings)
    sess = lookup_session(ok({"groww_order_id": "GFOUND", "order_status": "OPEN"}))
    (settings.state_dir / "HALT").write_text(json.dumps({"at": "2026-12-14T10:00:00+05:30", "by": "test"}))
    info = Watcher(settings, broker=broker(sess)).tick(force=True)
    assert info.get("skipped") is True and sess.calls == []


def test_the_engine_makes_no_look_up_while_halted_even_if_asked(settings):
    unknown_offer_in(settings)
    sess = lookup_session(ok({}))
    (settings.state_dir / "HALT").write_text(json.dumps({"at": "2026-12-14T10:00:00+05:30", "by": "test"}))
    assert la.resolve_outstanding(settings, broker(sess)) == 0 and sess.calls == []


# ------------------------------------------------------------------------------------------ the owner's command
@pytest.fixture
def cmdline(settings, monkeypatch, capsys):
    """cli.main on the settings' state folder, with the engine's fake outside world behind approvals_for."""
    monkeypatch.chdir(settings.state_dir.parent)
    monkeypatch.setenv("STATE_DIR", str(settings.state_dir))
    monkeypatch.setenv("GROWW_LIVE_ORDERS", "true")
    w, a, done = unknown_offer_in(settings)
    monkeypatch.setattr(la, "approvals_for", lambda s, mode=None, groww=None: a)

    def run(*argv):
        capsys.readouterr()
        code = cli.main(["offer-outcome", *argv])
        cap = capsys.readouterr()
        return code, cap.out + cap.err
    return SimpleNamespace(run=run, w=w, a=a, done=done, dir=settings.state_dir)


def audit(c):
    p = c.dir / "offer_outcome.log"
    return p.read_text().splitlines() if p.exists() else []


def test_offer_outcome_by_code_and_by_id_looks_up_and_changes_nothing_else(cmdline):
    c = cmdline
    code, out = c.run(c.done["code"])
    assert code == 0 and "Still outcome not known" in out and c.a.book.get(c.done["id"])["status"] == "unknown"
    assert len(c.w.lookup_calls) == 1
    code, out = c.run(c.done["id"])
    assert code == 0 and len(c.w.lookup_calls) == 2
    code, out = c.run(c.done["code"].lower())
    assert code == 0
    assert c.w.placed == [] and c.w.sent == []
    assert len(audit(c)) == 3 and all("still unknown" in x for x in audit(c))


def test_offer_outcome_finding_it_resolves_it(cmdline):
    c = cmdline
    c.w.lookups[c.done["id"]] = found_filled()
    code, out = c.run(c.done["code"])
    assert code == 0 and "done" in out and c.a.book.ledger("live")["ITC"]["qty"] == 47 and len(c.w.sent) == 1
    code, out = c.run(c.done["code"])                                   # twice: nothing more happens
    assert code == 1 and "unknown outcome" in out and len(c.w.sent) == 1 and c.a.book.ledger("live")["ITC"]["qty"] == 47


def found_filled():
    return {"groww_order_id": "GFOUND1", "order_status": "EXECUTED", "status": "filled", "filled_quantity": 47,
            "average_fill_price": 419.5}


def test_not_placed_marks_it_when_the_look_up_finds_nothing(cmdline):
    c = cmdline
    code, out = c.run(c.done["code"], "--not-placed")
    assert code == 0 and "marked NOT placed" in out and c.a.book.get(c.done["id"])["status"] == "failed"
    assert c.a.book.in_flight("live") == 0 and len(c.w.sent) == 1 and "NOT placed" in c.w.sent[0]
    assert audit(c)[-1].endswith("marked not placed") and len(audit(c)) == 1
    code, out = c.run(c.done["code"], "--not-placed")                   # idempotent
    assert code == 1 and len(c.w.sent) == 1 and len(audit(c)) == 1


def test_a_failed_look_up_is_said_so_and_marking_needs_without_lookup(cmdline):
    c = cmdline
    c.w.lookup_error = requests.ConnectionError("down")
    code, out = c.run(c.done["code"])
    assert code == 0 and "The look-up failed (ConnectionError)" in out and "no order with reference" not in out
    assert "Check the Groww app before marking" in out
    for argv in (("--not-placed",), ("--placed", "5", "420")):
        code, out = c.run(c.done["code"], *argv)
        assert code == 1 and "Nothing was changed" in out and "--without-lookup" in out
        assert c.a.book.get(c.done["id"])["status"] == "unknown"
    code, out = c.run(c.done["code"], "--not-placed", "--without-lookup")
    assert code == 0 and c.a.book.get(c.done["id"])["status"] == "failed"


def test_without_lookup_also_lets_placed_through_and_a_true_not_found_needs_no_flag(cmdline):
    c = cmdline
    c.w.lookup_error = requests.Timeout("t")
    code, out = c.run(c.done["code"], "--placed", "5", "420", "--without-lookup")
    assert code == 0 and c.a.book.get(c.done["id"])["status"] == "done"


def test_a_mismatching_or_unusable_answer_is_not_a_not_found(cmdline):
    c = cmdline
    c.w.lookups[c.done["id"]] = {**found_filled(), "trading_symbol": "TCS"}
    code, out = c.run(c.done["code"], "--not-placed")
    assert code == 1 and "does not match this offer" in out and "--without-lookup" in out
    assert c.a.book.get(c.done["id"])["status"] == "unknown"


def test_placed_far_from_the_offers_price_needs_price_checked(cmdline):
    c = cmdline
    far = str(round(c.done["ref_price"] * 1.5, 2))
    code, out = c.run(c.done["code"], "--placed", "5", far)
    assert code == 1 and "--price-checked" in out and c.a.book.get(c.done["id"])["status"] == "unknown"
    code, out = c.run(c.done["code"], "--placed", "5", far, "--price-checked")
    assert code == 0 and c.a.book.get(c.done["id"])["status"] == "done"


def test_not_placed_refuses_when_groww_has_the_order_and_resolves_it_instead(cmdline):
    c = cmdline
    c.w.lookups[c.done["id"]] = found_filled()
    code, out = c.run(c.done["code"], "--not-placed")
    assert code == 0 and "done" in out and c.a.book.get(c.done["id"])["status"] == "done"
    assert c.a.book.ledger("live")["ITC"]["qty"] == 47 and "NOT placed" not in " ".join(c.w.sent)


def test_placed_records_what_the_owner_says_and_sends_nothing(cmdline):
    c = cmdline
    code, out = c.run(c.done["code"], "--placed", "47", "420.5")
    assert code == 0 and "recorded as placed by you" in out and "Nothing was sent to Groww" in out
    o = c.a.book.get(c.done["id"])
    assert o["status"] == "done" and o["filled"] == 47 and c.a.book.ledger("live")["ITC"]["cost"] == round(47 * 420.5, 2)
    assert c.w.placed == [] and audit(c)[-1].split(" ", 1)[1] == f"offer {c.done['code']} recorded as placed"   # no amounts in it
    code, out = c.run(c.done["code"], "--placed", "47", "420.5")
    assert code == 1 and c.a.book.ledger("live")["ITC"]["qty"] == 47


@pytest.mark.parametrize("qty, price", [("0", "400"), ("1.5", "400"), ("9999", "400"), ("5", "0"), ("5", "-1"), ("nan", "400"), ("5", "inf")])
def test_placed_refuses_a_bad_quantity_or_price(cmdline, qty, price):
    c = cmdline
    code, out = c.run(c.done["code"], "--placed", qty, price)
    assert code == 1 and "Nothing was changed" in out and c.a.book.get(c.done["id"])["status"] == "unknown"
    assert c.a.book.ledger("live") == {}


def test_placed_and_not_placed_cannot_be_asked_together(cmdline, capsys):
    c = cmdline
    with pytest.raises(SystemExit):
        cli.main(["offer-outcome", c.done["code"], "--not-placed", "--placed", "1", "400"])
    assert c.a.book.get(c.done["id"])["status"] == "unknown"


def test_the_command_refuses_an_unknown_code_an_offer_that_is_not_unknown_and_two_matches(cmdline):
    c = cmdline
    code, out = c.run("ZZZZ")
    assert code == 1 and "No offer with code or id ZZZZ" in out
    pending = c.a.make_offer(rec(ticker="TCS", notional=5_000))
    code, out = c.run(pending["code"], "--not-placed")
    assert code == 1 and c.a.book.get(pending["id"])["status"] == "pending"
    code, out = c.run("a")
    assert code == 1                                                        # not an exact match of a code or id
    # two unknown offers with the same code: ask for the id
    c.a.book.update(pending["id"], None, status="unknown", code=c.done["code"], reference="AP-X")
    code, out = c.run(c.done["code"], "--not-placed")
    assert code == 1 and "2 offers have code" in out and "12-character id" in out
    assert c.a.book.get(c.done["id"])["status"] == "unknown" and c.a.book.get(pending["id"])["status"] == "unknown"
    code, out = c.run(c.done["id"], "--not-placed")
    assert code == 0 and c.a.book.get(c.done["id"])["status"] == "failed" and c.a.book.get(pending["id"])["status"] == "unknown"


def test_the_command_never_touches_a_practice_offer(cmdline):
    c = cmdline
    from .test_live_offers import World
    dry = World()
    d = lo_approvals(c, dry)
    o = d.make_offer(rec(ticker="TCS", notional=5_000))
    d.book.update(o["id"], None, status="unknown", reference="AP-X", code="DRY1")
    code, out = c.run("DRY1", "--not-placed")
    assert code == 1 and "No offer with code or id DRY1" in out
    assert c.a.book.get(o["id"])["status"] == "unknown" and c.w.lookup_calls == []


def lo_approvals(c, world):
    from trading_agent.live_offers import Approvals
    return Approvals(c.dir, world.deps(), mode="dry", live_orders=True, require_review=False)


def test_the_command_is_refused_under_the_kill_switch(cmdline):
    c = cmdline
    (c.dir / "HALT").write_text(json.dumps({"at": "2026-12-14T10:00:00+05:30", "by": "test"}))
    for argv in ((c.done["code"],), (c.done["code"], "--not-placed"), (c.done["code"], "--placed", "1", "400")):
        code, out = c.run(*argv)
        assert code == 1 and "HALT is set" in out
    assert c.w.lookup_calls == [] and c.a.book.get(c.done["id"])["status"] == "unknown" and audit(c) == []


def test_the_command_exists_only_on_the_command_line():
    import inspect
    from trading_agent import app_actions, app_api, app_bridge, telegram_bot, ui
    assert "offer-outcome" not in cli.HALT_ALLOWED
    for mod in (app_actions, app_api, app_bridge, telegram_bot, ui):
        src = inspect.getsource(mod)
        for word in ("mark_not_placed", "mark_placed", "offer_outcome", "offer-outcome", "resolve_unknown"):
            assert word not in src, (mod.__name__, word)
    live_src = inspect.getsource(la)
    assert "mark_not_placed" not in live_src and "mark_placed" not in live_src


def test_the_audit_line_holds_no_secret_or_figure(cmdline, settings):
    c = cmdline
    c.run(c.done["code"])
    line = audit(c)[0]
    body = line.split(" ", 1)[1]                      # after the time stamp
    assert body == f"offer {c.done['code']} look-up: still unknown"


# ------------------------------------------------------------------------------------------ the review's reproductions, through the real client
def _resolve(settings, monkeypatch, w, sess):
    monkeypatch.setattr(la, "build_deps", _with_fake_world(w, la.build_deps))
    return la.resolve_outstanding(settings, broker(sess))


def test_a_status_read_that_times_out_does_not_erase_a_found_fill(settings, monkeypatch):
    w, a, done = unknown_offer_in(settings)
    sess = lookup_session(ok({"groww_order_id": "GFOUND", "order_status": "EXECUTED", "filled_quantity": 47}))
    sess.table[("GET", "/order/status/GFOUND")] = requests.Timeout("t")
    _resolve(settings, monkeypatch, w, sess)
    o = a.book.get(done["id"])
    assert o["status"] == "unknown" and a.book.ledger("live") == {} and w.sent == [] and reads_only(sess)
    w.now += timedelta(seconds=61)                                                  # the read works the next minute
    sess.table[("GET", "/order/status/GFOUND")] = ok({"groww_order_id": "GFOUND", "order_status": "EXECUTED", "filled_quantity": 47})
    _resolve(settings, monkeypatch, w, sess)
    assert a.book.get(done["id"])["status"] == "done" and a.book.ledger("live")["ITC"]["qty"] == 47


def test_a_rejected_order_with_a_failed_status_read_is_not_turned_into_placed(settings, monkeypatch):
    w, a, done = unknown_offer_in(settings)
    sess = lookup_session(ok({"groww_order_id": "GFOUND", "order_status": "REJECTED"}))
    sess.table[("GET", "/order/status/GFOUND")] = requests.ConnectionError("c")
    _resolve(settings, monkeypatch, w, sess)
    assert a.book.get(done["id"])["status"] == "unknown" and w.sent == []


def test_a_found_open_part_filled_order_keeps_its_rest_in_the_budget_through_the_real_client(settings, monkeypatch):
    w, a, done = unknown_offer_in(settings)
    before = a.book.in_flight("live")
    sess = lookup_session(ok({"groww_order_id": "GFOUND", "order_status": "OPEN"}))
    sess.table[("GET", "/order/status/GFOUND")] = ok({"groww_order_id": "GFOUND", "order_status": "OPEN", "filled_quantity": 7})
    sess.table[("GET", "/order/detail/GFOUND")] = ok({"groww_order_id": "GFOUND", "average_fill_price": 420.0, "filled_quantity": 7})
    _resolve(settings, monkeypatch, w, sess)
    o = a.book.get(done["id"])
    assert o["status"] == "placed" and o["filled"] == 7
    assert a.book.used("live") + a.book.in_flight("live") >= before - 7 * done["ref_price"] + 7 * 420.0 - 1


def test_another_order_returned_for_the_reference_is_never_recorded(settings, monkeypatch):
    w, a, done = unknown_offer_in(settings)
    wrong = {"groww_order_id": "GFOUND", "order_status": "EXECUTED", "trading_symbol": "TCS", "transaction_type": "SELL",
             "order_reference_id": "AP-ZZZZZZZZZZZZ", "filled_quantity": 500}
    sess = lookup_session(ok(wrong))
    sess.table[("GET", "/order/status/GFOUND")] = ok(wrong)
    sess.table[("GET", "/order/detail/GFOUND")] = ok({"groww_order_id": "GFOUND", "average_fill_price": 3000.0, "filled_quantity": 500})
    _resolve(settings, monkeypatch, w, sess)
    assert a.book.get(done["id"])["status"] == "unknown" and a.book.ledger("live") == {}
    assert len(w.sent) == 1 and "does not match this offer" in w.sent[0]


def test_groww_saying_404_is_a_not_found_but_other_errors_are_errors(settings):
    from trading_agent.groww import GrowwAPIError
    deps_404 = la.build_deps(settings, "live", groww=broker(lookup_session((404, NO_ORDER))))
    assert deps_404.lookup(OID) == {}
    for answer in ((500, NO_ORDER), (429, NO_ORDER), requests.Timeout("t")):
        with pytest.raises(Exception):
            la.build_deps(settings, "live", groww=broker(lookup_session(answer))).lookup(OID)
    assert GrowwAPIError  # imported for the 404 case above


def test_resolution_runs_after_the_stop_loss_sync_and_looks_up_one_offer_per_tick(settings, monkeypatch):
    order = []
    monkeypatch.setattr("trading_agent.live.locked_gtt_sync", lambda *a, **k: order.append("gtt") or [])
    monkeypatch.setattr(la, "resolve_outstanding", lambda s, b: order.append("resolve") or 0)
    Watcher(settings, broker=broker(lookup_session(ok({})))).sync_live()
    assert order == ["gtt", "resolve"]


def test_resolve_outstanding_looks_up_at_most_one_offer_per_call(settings, monkeypatch):
    w, a, done = unknown_offer_in(settings)
    w.prices["INFY"] = 1500.0
    o2 = a.make_offer(rec(ticker="INFY", notional=3_000))
    w.fail_with = OrderOutcomeUnknown(la.approved_reference(o2["id"]), requests.ReadTimeout("x"))
    a.approve(o2["id"], "app")
    sess = lookup_session(NO_ORDER)
    monkeypatch.setattr(la, "build_deps", _with_fake_world(w, la.build_deps))
    la.resolve_outstanding(settings, broker(sess))
    assert len([c for c in sess.calls if "/order/status/reference/" in c[1]]) == 1


# ------------------------------------------------------------------------------------------ placed orders: the watch and the owner
def _placed_in(settings):
    from .test_live_offers import make as mk
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    w, a = mk(settings.state_dir, ddpi_confirmed=True)
    w.order_status = "open"
    o = a.make_offer(rec(notional=20_000))
    done = a.approve(o["id"], "app")
    assert done["status"] == "placed"
    w.sent.clear()
    return w, a, done


def test_the_watch_reconciles_a_placed_order_with_its_own_client_read_only(settings, monkeypatch):
    w, a, done = _placed_in(settings)
    gid = done["order"]["groww_order_id"]
    sess = lookup_session(ok({}))
    sess.table[("GET", f"/order/status/{gid}")] = ok({"groww_order_id": gid, "order_status": "EXECUTED", "filled_quantity": done["qty"]})
    sess.table[("GET", f"/order/detail/{gid}")] = ok({"groww_order_id": gid, "average_fill_price": 421.0, "filled_quantity": done["qty"]})
    monkeypatch.setattr(la, "build_deps", _with_fake_world(w, la.build_deps))
    w.now += timedelta(seconds=61)
    assert la.resolve_outstanding(settings, broker(sess)) == 1
    o = a.book.get(done["id"])
    assert o["status"] == "done" and a.book.ledger("live")["ITC"]["qty"] == done["qty"] and len(w.sent) == 1 and reads_only(sess)
    assert la.resolve_outstanding(settings, broker(sess)) == 0


def test_an_unknown_lookup_has_the_slot_and_a_placed_read_waits_for_the_next_tick(settings, monkeypatch):
    w, a, done = _placed_in(settings)
    w.prices["TCS"] = 2500.0
    o2 = a.make_offer(rec(ticker="TCS", notional=5_000))
    w.fail_with = OrderOutcomeUnknown(la.approved_reference(o2["id"]), requests.ReadTimeout("x"))
    a.approve(o2["id"], "app")
    sess = lookup_session(NO_ORDER)
    gid = done["order"]["groww_order_id"]
    sess.table[("GET", f"/order/status/{gid}")] = ok({"groww_order_id": gid, "order_status": "OPEN", "filled_quantity": 0})
    monkeypatch.setattr(la, "build_deps", _with_fake_world(w, la.build_deps))
    w.now += timedelta(seconds=61)
    la.resolve_outstanding(settings, broker(sess))        # one read per tick: the never-read placed order goes first
    assert any(f"/order/status/{gid}" in c[1] for c in sess.calls) and not any("/order/status/reference/" in c[1] for c in sess.calls)
    w.now += timedelta(seconds=61)
    la.resolve_outstanding(settings, broker(sess))        # now the unknown look-up has the slot
    assert len([c for c in sess.calls if "/order/status/reference/" in c[1]]) == 1
    for _ in range(4):                                    # a long run of unknown look-ups never starves the placed order
        w.now += timedelta(seconds=61)
        la.resolve_outstanding(settings, broker(sess))
    assert len([c for c in sess.calls if f"/order/status/{gid}" in c[1]]) >= 2
    assert reads_only(sess)


def test_the_watchs_failed_order_email_is_recognised_from_state_json(settings):
    w, a, done = _placed_in(settings)
    deps = la.build_deps(settings, "live", groww=broker(lookup_session(ok({}))))
    gid = done["order"]["groww_order_id"]
    import json as _json
    sp = settings.state_dir / "state.json"
    sp.write_text(_json.dumps({"live_orders": [{"groww_order_id": gid, "status": "open"}]}))
    assert deps.told_failure(done) is False
    sp.write_text(_json.dumps({"live_orders": [{"groww_order_id": gid, "status": "failed"}]}))
    assert deps.told_failure(done) is True and deps.told_failure({"order": {}}) is False


def test_a_recommendation_blocked_by_an_open_order_is_noted_once_a_day_and_shown(settings, monkeypatch):
    w, a, done = _placed_in(settings)
    sent = []

    class N:
        def send(self, subject, body, **kw):
            sent.append((subject, body))
    monkeypatch.setattr(la, "approvals_for", lambda s, mode=None, groww=None: a)
    recm = {"action": "buy", "ticker": "ITC", "suggested_notional_usd": 5_000, "headline": "h", "confidence": "high"}
    assert la.offer_for_recommendation(settings, recm, N()) is None
    assert la.offer_for_recommendation(settings, recm, N()) is None
    assert len(sent) == 1 and f"(#{done['code']})" in sent[0][1] and "placed and not fully filled" in sent[0][1]


def test_offer_outcome_accepts_a_placed_offer_and_lists_what_is_outstanding(cmdline_placed):
    c = cmdline_placed
    code, out = c.run("--list")
    assert code == 0 and f"#{c.done['code']}" in out and "placed" in out and "1 live offer(s)" in out
    c.w.statuses[c.gid] = {"status": "open", "order_status": "OPEN", "filled_quantity": 0}
    code, out = c.run(c.done["code"])
    assert code == 0 and "still open" in out
    c.w.statuses[c.gid] = {"status": "filled", "order_status": "EXECUTED", "filled_quantity": c.done["qty"], "average_fill_price": 421.0}
    code, out = c.run(c.done["code"])
    assert code == 0 and "done" in out and c.a.book.get(c.done["id"])["status"] == "done"
    code, out = c.run("--list")
    assert "Nothing needs resolving" in out


def test_offer_outcome_not_placed_on_a_placed_offer_follows_the_same_rules(cmdline_placed):
    c = cmdline_placed
    c.w.statuses[c.gid] = {"status": "open", "order_status": "OPEN", "filled_quantity": 0}
    code, out = c.run(c.done["code"], "--not-placed")
    assert code == 1 and "Groww has this order" in out and c.a.book.get(c.done["id"])["status"] == "placed"
    c.w.statuses[c.gid] = {"status": "open", "order_status": None, "filled_quantity": 0}
    code, out = c.run(c.done["code"], "--not-placed")
    assert code == 1 and "--without-lookup" in out
    code, out = c.run(c.done["code"], "--not-placed", "--without-lookup")
    assert code == 0 and c.a.book.get(c.done["id"])["status"] == "failed"


def test_offer_outcome_placed_records_the_final_fill_of_a_placed_offer(cmdline_placed):
    c = cmdline_placed
    c.w.statuses[c.gid] = {"status": "open", "order_status": None, "filled_quantity": 0}
    code, out = c.run(c.done["code"], "--placed", str(c.done["qty"]), "420", "--without-lookup")
    assert code == 0 and c.a.book.get(c.done["id"])["status"] == "done" and c.a.book.ledger("live")["ITC"]["qty"] == c.done["qty"]


@pytest.fixture
def cmdline_placed(settings, monkeypatch, capsys):
    monkeypatch.chdir(settings.state_dir.parent)
    monkeypatch.setenv("STATE_DIR", str(settings.state_dir))
    monkeypatch.setenv("GROWW_LIVE_ORDERS", "true")
    w, a, done = _placed_in(settings)
    monkeypatch.setattr(la, "approvals_for", lambda s, mode=None, groww=None: a)

    def run(*argv):
        capsys.readouterr()
        code = cli.main(["offer-outcome", *argv])
        cap = capsys.readouterr()
        return code, cap.out + cap.err
    return SimpleNamespace(run=run, w=w, a=a, done=done, gid=done["order"]["groww_order_id"], dir=settings.state_dir)


def test_a_placed_order_is_read_on_a_tick_when_the_unknown_look_up_is_not_due(settings, monkeypatch):
    w, a, done = _placed_in(settings)
    w.prices["TCS"] = 2500.0
    o2 = a.make_offer(rec(ticker="TCS", notional=5_000))
    w.fail_with = OrderOutcomeUnknown(la.approved_reference(o2["id"]), requests.ReadTimeout("x"))
    a.approve(o2["id"], "app")
    gid = done["order"]["groww_order_id"]
    sess = lookup_session(NO_ORDER)
    sess.table[("GET", f"/order/status/{gid}")] = ok({"groww_order_id": gid, "order_status": "OPEN", "filled_quantity": 0})
    monkeypatch.setattr(la, "build_deps", _with_fake_world(w, la.build_deps))
    w.now += timedelta(seconds=61)
    la.resolve_outstanding(settings, broker(sess))        # the never-read placed order goes first
    w.now += timedelta(seconds=61)
    la.resolve_outstanding(settings, broker(sess))        # the unknown look-up has this tick
    n_status = len([c for c in sess.calls if f"/order/status/{gid}" in c[1]])
    w.now += timedelta(seconds=30)                        # the unknown look-up is not due (30 s), the placed order was read 91 s ago: not stale, but due
    la.resolve_outstanding(settings, broker(sess))
    assert len([c for c in sess.calls if f"/order/status/{gid}" in c[1]]) == n_status + 1


def test_the_kill_look_up_result_is_shown_only_while_halted(settings):
    import json as _json
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    (settings.state_dir / "kill_lookups.json").write_text(_json.dumps({"at": "x", "summary": "s"}))
    from trading_agent import killswitch as ks
    assert la._kill_lookups(settings) == {}
    (settings.state_dir / "HALT").write_text(_json.dumps({"at": "2026-12-14T10:00:00+05:30", "by": "t"}))
    assert la._kill_lookups(settings) == {"kill_lookups": {"at": "x", "summary": "s"}} and ks.status(settings.state_dir)
