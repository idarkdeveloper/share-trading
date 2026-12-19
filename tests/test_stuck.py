"""An offer stuck 'being placed' (executing): the owner's command, and the kill-switch alert wording when a look-up thread stands down."""
import threading
from datetime import timedelta

import pytest

from trading_agent import killswitch
from trading_agent import live_approval as la
from trading_agent import live_offers as lo
from trading_agent.live_offers import Deps, Refused

from .test_live_offers import make, rec


def _executing(tmp_path, **kw):
    w, a = make(tmp_path, ddpi_confirmed=True, **kw)
    o = a.make_offer(rec(notional=7_600))
    claimed, _ = a.book.claim(o["id"], "app", lo._iso(w.now))
    return w, a, claimed


def test_an_offer_older_than_15_minutes_moves_to_unknown_keeps_counting_and_tells_once(tmp_path):
    w, a, o = _executing(tmp_path)
    w.now += timedelta(minutes=15, seconds=1)
    done = a.mark_stuck(o["id"], "cli")
    assert done["status"] == "unknown" and done["reference"] == "AP-" + o["id"].upper() and done["lookups"] == 0
    assert a.book.in_flight("live") == o["est_value"] and a.book.ledger("live") == {} and len(w.sent) == 1 and "outcome NOT KNOWN" in w.sent[0]
    with pytest.raises(Refused, match="already unknown|outcome is not known|not being placed"):
        a.mark_stuck(o["id"], "cli")
    assert len(w.sent) == 1 and w.placed == [] and w.lookup_calls == []          # it never talks to Groww


def test_a_younger_offer_is_refused_with_the_time_left_and_nothing_changes(tmp_path):
    w, a, o = _executing(tmp_path)
    w.now += timedelta(minutes=10)
    with pytest.raises(Refused) as e:
        a.mark_stuck(o["id"], "cli")
    assert "10 minutes" in str(e.value) and "5 more minutes" in str(e.value) and a.book.get(o["id"])["status"] == "executing"
    w.now += timedelta(minutes=5)                                                 # exactly 15 minutes: still "not more than"
    with pytest.raises(Refused):
        a.mark_stuck(o["id"], "cli")


@pytest.mark.parametrize("bad", [None, "", "not a time", 12, "2026-12-14T10:00:00"])   # the last has no time zone
def test_no_usable_claim_time_means_a_refusal_that_says_why(tmp_path, bad):
    w, a, o = _executing(tmp_path)
    a.book.update(o["id"], ("executing",), approved_at=bad)
    w.now += timedelta(hours=2)
    with pytest.raises(Refused, match="no usable claim time"):
        a.mark_stuck(o["id"], "cli")
    assert a.book.get(o["id"])["status"] == "executing"


@pytest.mark.parametrize("status", ["pending", "placed", "done", "failed", "unknown"])
def test_only_an_executing_offer_can_be_marked(tmp_path, status):
    w, a, o = _executing(tmp_path)
    a.book.update(o["id"], None, status=status)
    w.now += timedelta(hours=1)
    with pytest.raises(Refused, match=f"now {status}"):
        a.mark_stuck(o["id"], "cli")
    assert a.book.get(o["id"])["status"] == status


def test_it_works_while_halted_and_never_for_a_practice_offer(tmp_path):
    w, a, o = _executing(tmp_path)
    w.now += timedelta(hours=1)
    w.halt = "HALT is set"
    assert a.mark_stuck(o["id"], "cli")["status"] == "unknown"
    w2, a2, o2 = _executing(tmp_path / "d")
    d = lo.Approvals(tmp_path / "d", w2.deps(), mode="dry", live_orders=True, require_review=False)
    w2.now += timedelta(hours=1)
    with pytest.raises(Refused, match="No such offer"):
        d.mark_stuck(o2["id"], "cli")


def _race(tmp_path, command_first):
    """The approve path finishes its order while the owner's command runs; both orders."""
    w, a = make(tmp_path, ddpi_confirmed=True)
    o = a.make_offer(rec(notional=7_600))
    entered, release = threading.Event(), threading.Event()
    real = a.deps.place

    def place(offer, qty, ref):
        entered.set()
        assert release.wait(10)
        return real(offer, qty, ref)
    a.deps = Deps(**{**a.deps.__dict__, "place": place})
    out = {}
    t = threading.Thread(target=lambda: out.update(r=a.approve(o["id"], "app")))
    t.start()
    assert entered.wait(10)
    w.now += timedelta(minutes=16)
    other = lo.Approvals(tmp_path, w.deps(), mode="live", live_orders=True, require_review=False, ddpi_confirmed=True)
    if command_first:
        other.mark_stuck(o["id"], "cli")
        release.set()
        t.join(10)
    else:
        release.set()
        t.join(10)
        with pytest.raises(Refused, match="now done"):
            other.mark_stuck(o["id"], "cli")
    return w, a, o


def test_the_command_winning_the_race_leaves_unknown_and_the_approve_path_neither_weakens_it_nor_books_a_fill(tmp_path):
    w, a, o = _race(tmp_path, True)
    got = a.book.get(o["id"])
    assert got["status"] == "unknown" and a.book.ledger("live") == {} and (got.get("filled") or 0) == 0
    assert a.book.in_flight("live") == o["est_value"]
    assert any("could not be recorded" in m for m in w.sent)                    # the owner is told to check Groww


def test_the_approve_path_finishing_first_makes_the_command_change_nothing(tmp_path):
    w, a, o = _race(tmp_path, False)
    got = a.book.get(o["id"])
    assert got["status"] == "done" and a.book.ledger("live")["ITC"]["qty"] == got["filled"]


@pytest.mark.parametrize("round_", range(15))
def test_the_race_in_both_orders_never_double_books(tmp_path, round_):
    for first in (True, False):
        w, a, o = _race(tmp_path / str(first), first)
        led = a.book.ledger("live").get("ITC", {}).get("qty", 0)
        assert led in (0, a.book.get(o["id"]).get("filled") or 0) and led <= o["qty"]


# ---------------------------------------------------------------- the CLI
@pytest.fixture
def cmd(tmp_path, monkeypatch, capsys):
    from trading_agent import cli
    w, a, o = _executing(tmp_path)
    monkeypatch.chdir(tmp_path.parent)
    monkeypatch.setenv("STATE_DIR", str(tmp_path))
    monkeypatch.setattr(la, "approvals_for", lambda s, mode=None, groww=None: a)

    def run(*argv):
        capsys.readouterr()
        code = cli.main(["offer-outcome", *argv])
        out = capsys.readouterr()
        return code, out.out + out.err
    return w, a, o, run


def test_the_cli_lists_executing_offers_with_their_age_and_whether_stuck_applies(cmd):
    w, a, o, run = cmd
    w.now += timedelta(minutes=7)
    code, out = run("--list")
    assert code == 0 and f"#{o['code']}" in out and "executing" in out and "7 minutes" in out and "younger than 15 minutes" in out
    w.now += timedelta(minutes=10)
    code, out = run("--list")
    assert "17 minutes" in out and "old enough for --stuck" in out


def test_the_cli_stuck_command_refuses_the_young_and_moves_the_old_and_says_what_happens_next(cmd):
    w, a, o, run = cmd
    w.now += timedelta(minutes=3)
    code, out = run(o["code"], "--stuck")
    assert code == 1 and "12 more minutes" in out and a.book.get(o["id"])["status"] == "executing"
    w.now += timedelta(minutes=13)
    code, out = run(o["code"], "--stuck")
    assert code == 0 and "outcome not known" in out and "looks it up" in out and a.book.get(o["id"])["status"] == "unknown"
    code, out = run(o["code"], "--stuck")
    assert code == 1 and a.book.get(o["id"])["status"] == "unknown"


def test_stuck_cannot_be_combined_with_the_other_commands(cmd, capsys):
    w, a, o, run = cmd
    with pytest.raises(SystemExit):
        run(o["code"], "--stuck", "--not-placed")
    assert a.book.get(o["id"])["status"] == "executing"


def test_after_stuck_the_existing_machinery_takes_over(cmd):
    w, a, o, run = cmd
    w.now += timedelta(minutes=16)
    run(o["code"], "--stuck")
    w.lookups[o["id"]] = {"groww_order_id": "GX", "order_status": "EXECUTED", "status": "filled", "filled_quantity": o["qty"],
                          "average_fill_price": 419.0}
    code, out = run(o["code"])
    assert code == 0 and a.book.get(o["id"])["status"] == "done" and a.book.ledger("live")["ITC"]["qty"] == o["qty"]


# ---------------------------------------------------------------- B: the kill-switch alert says the truth about why it stood down
def _settings(tmp_path):
    from .test_fixround4 import _live_settings
    return _live_settings(tmp_path)


def _run_deferred(tmp_path, monkeypatch, between):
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
    between(s, AT)
    go.set()
    killswitch.wait_lookups()
    return notes, sess


def test_when_the_stop_is_replaced_by_another_the_alert_says_trading_is_still_stopped(tmp_path, monkeypatch):
    def between(s, at):
        killswitch.release(s, by="x", now=at)
        killswitch.engage(s, by="y", now=at)
    notes, sess = _run_deferred(tmp_path, monkeypatch, between)
    subject, body = notes.sent[-1]
    assert "still stopped" in body and "released" not in body.lower().replace("not released", "") and "Check the Groww app" in body
    assert not [c for c in sess.calls if "/order/status/reference/" in c[1]]


def test_when_the_token_file_is_gone_but_the_stop_is_on_it_does_not_say_released(tmp_path, monkeypatch):
    def between(s, at):
        (tmp_path / killswitch.TOKEN_FILE).unlink()
    notes, sess = _run_deferred(tmp_path, monkeypatch, between)
    body = notes.sent[-1][1]
    assert "still stopped" in body and "was released" not in body


def test_only_a_real_release_says_released(tmp_path, monkeypatch):
    notes, sess = _run_deferred(tmp_path, monkeypatch, lambda s, at: killswitch.release(s, by="x", now=at))
    assert "Trading was released before the look-ups finished" in notes.sent[-1][1] and "still stopped" not in notes.sent[-1][1]


def test_if_the_token_file_cannot_be_written_the_stop_time_is_the_identity_and_the_look_ups_still_run(tmp_path, monkeypatch):
    from trading_agent.groww import GrowwBroker

    from .test_killswitch import AT, Notes, _by_reference, _Session, _unknown_offer, groww_routes, ok
    s = _settings(tmp_path)
    _unknown_offer(s)
    real_write = killswitch.atomic_write

    def write(path, text):
        if str(path).endswith(killswitch.TOKEN_FILE):
            raise OSError("read-only")
        return real_write(path, text)
    monkeypatch.setattr(killswitch, "atomic_write", write)
    routes = groww_routes()
    routes[("GET", "/order/list")] = ok({"order_list": []})
    routes[("GET", "/order/status/reference/")] = _by_reference("OPEN")
    sess = _Session(routes, tmp_path)
    notes = Notes()
    killswitch.engage(s, by="x", broker_fn=lambda: GrowwBroker("tok", session=sess, live_orders=True), notifier=notes, now=AT, defer_lookups=True)
    killswitch.wait_lookups()
    assert [c for c in sess.calls if "/order/status/reference/" in c[1]] and "Cancelled order" in notes.sent[-1][1]
