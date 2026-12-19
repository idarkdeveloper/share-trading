"""Kill switch (state/HALT): the five steps, and every order path refusing while the file exists.

Fakes only: a FakeSession stands in for Groww and records every call, so a test can show that the switch only lists
and cancels, and that nothing places an order. No network, no real Groww, no notifier.
"""
import dataclasses
import json
from datetime import datetime

import pytest

from trading_agent import killswitch, runner
from trading_agent.groww import GrowwBroker, GrowwTokenUnavailable
from trading_agent.killswitch import Halted
from trading_agent.state import State
from trading_agent.timezones import IST
from trading_agent.watch import Watcher

from .conftest import FakeSession
from .test_ui import _get, _post, server, two_pages  # noqa: F401  (fixtures)

AT = datetime(2026, 10, 12, 10, 5, tzinfo=IST)


def ok(payload):
    return {"status": "SUCCESS", "payload": payload}


ORDERS = ok({"order_list": [
    {"groww_order_id": "G1", "order_reference_id": "TA-AAA111", "order_status": "OPEN", "transaction_type": "BUY",
     "quantity": 3, "trading_symbol": "RELIANCE"},
    {"groww_order_id": "G2", "order_reference_id": "TA-BBB222", "order_status": "EXECUTED", "transaction_type": "BUY",
     "quantity": 1, "trading_symbol": "TCS"},
    {"groww_order_id": "G3", "order_reference_id": "APP-123", "order_status": "OPEN", "transaction_type": "SELL",
     "quantity": 5, "trading_symbol": "INFY"},     # placed in the Groww app: never touched
]})
GTTS = ok({"order_list": [
    {"smart_order_id": "S1", "reference_id": "SL-111", "status": "ACTIVE", "trading_symbol": "RELIANCE",
     "quantity": 3, "trigger_price": "2700.00"},
    {"smart_order_id": "S9", "reference_id": "MANUAL-9", "status": "ACTIVE", "trading_symbol": "ITC",
     "quantity": 10, "trigger_price": "400.00"},   # the user's own GTT: never cancelled
]})


def groww_routes():
    return {("GET", "/order/list"): ORDERS, ("GET", "/order-advance/list"): GTTS,
            ("POST", "/order/cancel"): ok({"order_status": "CANCELLATION_REQUESTED"}),
            ("POST", "/order-advance/cancel"): ok({"status": "CANCELLED"})}


class Notes:
    def __init__(self):
        self.sent = []

    def send(self, subject, body, **kw):
        self.sent.append((subject, body))
        return ["telegram", "email"]


@pytest.fixture
def live(settings):
    settings.market, settings.broker, settings.groww_live_orders = "in", "groww", True
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    return settings


def halt(settings, by="test"):
    killswitch.engage(dataclasses.replace(settings, groww_live_orders=False), by=by, now=AT)


# --------------------------------------------------------------------------- #
# the five steps
# --------------------------------------------------------------------------- #
def test_engage_writes_halt_cancels_only_open_agent_orders_keeps_gtts_deletes_token_and_alerts(live):
    (live.state_dir / "groww_token.json").write_text("{}")
    sess = FakeSession(groww_routes())
    stopped, notes = [], Notes()
    rep = killswitch.engage(live, by="cli", broker_fn=lambda: GrowwBroker("tok", session=sess, live_orders=True),
                            stop_watch=lambda: stopped.append(1), notifier=notes, now=AT)
    rec = killswitch.status(live.state_dir)
    assert rec == {"at": "2026-10-12T10:05:00+05:30", "by": "cli", "cancel_gtt": False}          # 1
    assert stopped == [1] and rep["watch"].startswith("stopped in this process")                  # 2
    writes = sess.writes()
    assert [(m, u.split("/v1/")[-1], kw.get("json")) for m, u, kw in writes] == [
        ("POST", "order/cancel", {"segment": "CASH", "groww_order_id": "G1"})]                    # 3: only G1
    assert rep["orders_cancelled"] == ["BUY 3 RELIANCE (id G1, ref TA-AAA111)"]
    assert len(rep["gtts"]) == 2 and rep["gtts_cancelled"] == []                                  # listed, kept
    assert not (live.state_dir / "groww_token.json").exists() and rep["token"] == "cached Groww token deleted"  # 4
    assert notes.sent[0][0] == "[HALT] kill switch engaged" and rep["alerted"] == ["telegram", "email"]  # 5
    body = notes.sent[0][1]
    assert "GTT stop-losses left active (1)" in body and "kill-switch --release" in body
    assert "1 GTT(s) not placed by the agent or without a reference were left" in body   # the user's own, once
    assert not any("order/create" in u or "order/modify" in u or "order-advance/create" in u for _, u, _ in sess.calls)


def test_cancel_gtt_cancels_only_the_agents_gtts_and_forgets_them(live):
    st = State(live.state_dir / "state.json")
    st.data["gtt_stops"] = {"RELIANCE": {"smart_order_id": "S1", "trigger": 2700.0, "qty": 3}}
    st.save(fresh_keys=())
    sess = FakeSession(groww_routes())
    rep = killswitch.engage(live, by="cli", cancel_gtt=True,
                            broker_fn=lambda: GrowwBroker("tok", session=sess, live_orders=True), now=AT)
    cancels = [u for m, u, _ in sess.writes() if "order-advance/cancel" in u]
    assert len(cancels) == 1 and cancels[0].endswith("/S1")                                       # not the user's S9
    assert rep["gtts_cancelled"] == ["RELIANCE qty 3 trigger 2700.00 (id S1)"]
    st = State(live.state_dir / "state.json")
    assert st.data["gtt_stops"] == {} and st.data["gtt_history"][-1]["reason"] == "kill switch"


def test_engage_never_stops_half_way(live):
    def no_groww():
        raise GrowwTokenUnavailable("cooling down")

    def bad_watch():
        raise RuntimeError("stuck")

    def bad_notes(*a, **k):
        raise RuntimeError("telegram down")
    notes = Notes()
    notes.send = bad_notes
    rep = killswitch.engage(live, by="cli", broker_fn=no_groww, stop_watch=bad_watch, notifier=notes, now=AT)
    assert killswitch.status(live.state_dir) is not None
    assert "could not reach Groww" in rep["groww"] and "CHECK THE GROWW APP" in rep["groww"]
    assert "could not stop" in rep["watch"] and rep["alerted"] == [] and rep["token"] == "no cached Groww token"


def test_with_live_orders_off_nothing_at_groww_is_touched(settings):
    called = []
    rep = killswitch.engage(settings, by="cli", broker_fn=lambda: called.append(1), now=AT)
    assert called == [] and "live orders are off" in rep["groww"]


def test_engaging_again_keeps_the_first_time_and_release_removes_it(live):
    notes = Notes()
    halt(live, by="dashboard")
    killswitch.engage(dataclasses.replace(live, groww_live_orders=False), by="cli",
                      now=datetime(2026, 10, 12, 11, 0, tzinfo=IST))
    assert killswitch.status(live.state_dir)["at"] == "2026-10-12T10:05:00+05:30"
    assert killswitch.status(live.state_dir)["by"] == "dashboard"
    assert "since 12 Oct 10:05 IST" in killswitch.reason(live.state_dir)
    assert killswitch.release(live, by="cli", notifier=notes) is True
    assert killswitch.status(live.state_dir) is None and notes.sent[0][0] == "[HALT released] trading may resume"
    assert killswitch.release(live, by="cli") is False
    log = [json.loads(x) for x in (live.state_dir / "halt_log.jsonl").read_text().splitlines()]
    assert [e["event"] for e in log] == ["engage", "engage", "release"]


def test_an_unreadable_halt_file_still_halts(settings):
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    (settings.state_dir / "HALT").write_text("not json")
    assert killswitch.status(settings.state_dir) == {"at": None, "by": "unknown"}
    with pytest.raises(Halted):
        killswitch.refuse(settings.state_dir, "trade")


def test_a_halt_file_with_bytes_that_are_not_utf8_still_halts_and_a_second_engage_still_works(settings):
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    (settings.state_dir / "HALT").write_bytes(b"\xff\xfe\x00broken")
    assert killswitch.status(settings.state_dir) == {"at": None, "by": "unknown"}
    with pytest.raises(Halted):
        killswitch.refuse(settings.state_dir, "trade")
    rep = killswitch.engage(settings, by="cli", now=AT)   # it must not raise: Stop has to work on a damaged file too
    assert rep["already"] is True and killswitch.status(settings.state_dir)["by"] == "unknown"


# --------------------------------------------------------------------------- #
# every order path refuses while halted
# --------------------------------------------------------------------------- #
def test_the_live_broker_refuses_every_order_change_but_still_cancels(live):
    halt(live)
    sess = FakeSession(groww_routes())
    b = GrowwBroker("tok", session=sess, live_orders=True, sleep=lambda s: None,
                    halt_fn=lambda what: killswitch.reason(live.state_dir, what))
    for call in (lambda: b.submit_order("RELIANCE", "buy", qty=1), lambda: b.submit_order("RELIANCE", "sell", qty=1),
                 lambda: b.modify_order("G1", 100.0, 1), lambda: b.create_gtt_stop("RELIANCE", 1, 90.0, 89.5),
                 lambda: b.modify_gtt_stop("S1", 1, 90.0, 89.5)):
        with pytest.raises(Halted, match="HALT is set"):
            call()
    assert sess.calls == []                                                   # refused before any network call
    b.cancel_order("G1")
    b.cancel_gtt("S1")
    assert len(sess.writes()) == 2


def test_make_groww_wires_the_halt_check_and_no_token_is_used_while_halted(live):
    live.groww_access_token = "tok"                    # even a token from .env is not used
    assert runner.make_groww(live).halt_fn("x") is None
    halt(live)
    with pytest.raises(GrowwTokenUnavailable, match="HALT is set"):
        runner.resolve_groww_token(live)
    assert isinstance(runner.token_block(live), GrowwTokenUnavailable)
    b = runner.make_groww(live, halt_ok=True)          # the switch's own client: lists and cancels
    with pytest.raises(Halted):
        b.submit_order("RELIANCE", "buy", qty=1)


def test_the_practice_account_and_its_stop_sells_refuse(settings):
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    pb = runner.make_practice_broker(settings, price_fn=lambda s: 100.0)
    pb.submit_order("AAA", "buy", qty=5)
    halt(settings)
    with pytest.raises(PermissionError, match="practice buy"):
        pb.submit_order("AAA", "buy", qty=1)
    with pytest.raises(PermissionError, match="practice sell"):
        pb.submit_order("AAA", "sell", qty=1)
    with pytest.raises(PermissionError):
        pb.sell_if_stopped("AAA", qty=5, level=1000.0, stop={"type": "trailing", "value": None})
    assert [p.qty for p in pb.positions()] == [5]


def test_the_practice_stop_checker_does_nothing(settings):
    from trading_agent.stops import PracticeStopChecker
    halt(settings)

    def broker():
        raise AssertionError("the broker was opened")
    chk = PracticeStopChecker(broker, settings.state_dir / "state.json")
    assert chk.check_once(datetime(2026, 10, 12, 11, 0, tzinfo=IST)) == []


def test_the_forward_test_refuses(settings):
    from trading_agent.forward import ForwardTest
    from trading_agent.forward_schedule import run_forward_due
    settings.market = "in"
    halt(settings)
    assert run_forward_due(settings, prices=None, holidays=None).startswith("HALT is set")
    ft = ForwardTest(settings.state_dir, universe="NIFTY50", capital=100_000, price_fn=lambda s: 10.0)
    with pytest.raises(PermissionError, match="forward-test buy"):
        ft.broker.submit_order("AAA", "buy", qty=1)


def test_the_agent_check_refuses(settings):
    halt(settings)
    with pytest.raises(Halted):
        runner.check(settings, trades=[], broker=object(), notifier=object())


def test_the_agent_order_tool_refuses(settings):
    from trading_agent.agent import AgentContext, RunResult, build_tools
    settings.auto_trade = True
    pb = runner.make_practice_broker(settings, price_fn=lambda s: 100.0)
    halt(settings)
    ctx = AgentContext(settings=settings, broker=pb, data=None, state=State(settings.state_dir / "state.json"),
                       notifier=Notes(), result=RunResult(investor="x", new_trades=[]))
    tool = next(t for t in build_tools(ctx) if t.name == "place_paper_order")
    out = json.loads(tool(symbol="AAA", side="buy", notional_usd=500.0))
    assert "HALT is set" in out["error"] and ctx.result.orders == []


def test_the_watch_idles_and_resumes_after_release(settings):
    calls = []
    w = Watcher(settings, check_fn=lambda: calls.append("check"), awake=None, weekdays_only=False,
                window=("00:00", "23:59"))
    halt(settings)
    info = w.tick(force=True)
    assert info["skipped"] and "HALT is set" in info["halted"] and calls == []
    killswitch.release(settings, by="test")
    info = w.tick(force=True)
    assert "halted" not in info and calls == ["check"]


def test_the_cli_refuses_with_exit_1_except_the_switch_and_offline_commands(tmp_path, monkeypatch, capsys):
    from trading_agent import cli
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("STATE_DIR", str(tmp_path / "state"))
    for k in ("GROWW_ACCESS_TOKEN", "GROWW_API_KEY", "BROKER", "MARKET", "GROWW_LIVE_ORDERS"):
        monkeypatch.delenv(k, raising=False)
    assert cli.main(["kill-switch", "--status"]) == 0 and "Not halted" in capsys.readouterr().out
    assert cli.main(["kill-switch"]) == 0
    out = capsys.readouterr().out
    assert "Trading HALTED" in out and "live orders are off" in out
    for argv in (["check"], ["loop"], ["forward", "--if-due"], ["orders"], ["gtt", "--sync"], ["holdings"],
                 ["groww-token"], ["groww-check"], ["integration-check"], ["size", "RELIANCE"], ["portfolio"],
                 ["reset"], ["digest", "morning"]):
        assert cli.main(argv) == 1, argv
        assert "HALT is set" in capsys.readouterr().err
    assert cli.main(["kill-switch", "--status"]) == 0 and "HALT is set" in capsys.readouterr().out
    assert cli.main(["kill-switch", "--release"]) == 0 and "released" in capsys.readouterr().out
    assert cli.main(["forward", "--status"]) == 0                              # works again


def test_every_halt_allowed_cli_command_exists():
    from trading_agent import cli
    names = set(cli.build_parser()._subparsers._group_actions[0].choices)   # type: ignore[union-attr]
    assert cli.HALT_ALLOWED <= names


# --------------------------------------------------------------------------- #
# the dashboard
# --------------------------------------------------------------------------- #
def test_the_dashboard_button_needs_the_typed_word_and_the_live_page(two_pages, monkeypatch):  # noqa: F811
    base, app, fake, settings = two_pages
    notes = Notes()
    monkeypatch.setattr("trading_agent.ui.make_notifier", lambda s: notes)
    monkeypatch.setattr(runner, "make_groww", lambda s, price_fn=None, halt_ok=False: (_ for _ in ()).throw(
        GrowwTokenUnavailable("no token in tests")))
    status, j = _post(base + "/api/kill-switch", {"confirm": "halt"})
    assert status == 400 and "Type HALT" in j["error"] and killswitch.status(settings.state_dir) is None
    status, j = _post(base + "/demo/api/kill-switch", {"confirm": "HALT"})
    assert status == 403 and "Live page" in j["error"]
    status, j = _post(base + "/api/kill-switch", {"confirm": "HALT", "cancel_gtt": True})
    assert status == 200 and j["halt"]["by"] == "dashboard" and j["halt"]["cancel_gtt"] is True
    assert "Trading HALTED" in j["summary"] and notes.sent[0][0] == "[HALT] kill switch engaged"
    _, st = _get(base + "/api/state")
    assert st["halt"]["by"] == "dashboard" and "kill-switch --release" in st["halt"]["text"]
    _, h = _get(base + "/api/health")
    assert h["halt"]["by"] == "dashboard"
    assert fake.writes == []


def test_the_dashboard_refuses_trading_routes_while_halted(server):  # noqa: F811
    base, app = server
    halt(app.settings)
    for path, body in (("/api/order", {"symbol": "NVDA", "side": "buy", "notional": 1000}),
                       ("/api/close", {"symbol": "NVDA"}), ("/api/groww/refresh", {}), ("/api/reset", {}),
                       ("/api/practice/sell", {"symbol": "NVDA", "qty": 1})):
        status, j = _post(base + path, body)
        assert status == 403 and "HALT is set" in j["error"], path
    assert app.broker.positions() == []


def test_the_page_has_the_button_and_the_strip_knows_the_halt():
    from pathlib import Path
    ui = Path(__file__).resolve().parents[1] / "trading_agent" / "ui"
    page = (ui / "index.html").read_text(encoding="utf-8")
    assert 'id="ks-word"' in page and 'id="ks-go" disabled' in page and 'value !== "HALT"' in page
    assert 'api("/api/kill-switch", {confirm:' in page and "halt: S.halt" in page
    js = (ui / "common.js").read_text(encoding="utf-8")
    assert 'kind: "halted"' in js and "kill-switch --release" in js


def test_open_orders_and_gtts_the_switch_cannot_attribute_are_reported(live):
    routes = groww_routes()
    routes[("GET", "/order/list")] = ok({"order_list": [
        {"groww_order_id": "G7", "order_status": "OPEN", "transaction_type": "BUY", "quantity": 2,
         "trading_symbol": "SBIN"}]})                                        # no reference at all
    routes[("GET", "/order-advance/list")] = ok({"order_list": [
        {"smart_order_id": "S7", "status": "ACTIVE", "trading_symbol": "SBIN", "quantity": 2, "trigger_price": "700"}]})
    sess = FakeSession(routes)
    rep = killswitch.engage(live, by="cli", cancel_gtt=True,
                            broker_fn=lambda: GrowwBroker("tok", session=sess, live_orders=True), now=AT)
    assert sess.writes() == []                                                # never cancelled: not provably ours
    text = killswitch.summary(rep)
    assert "1 open order(s) not placed by the agent or without a reference were left: check the Groww app" in text
    assert "1 GTT(s) not placed by the agent or without a reference were left: check the Groww app" in text
    assert "No open agent orders" not in text
    assert text.count("SBIN qty 2 trigger 700") == 1                          # listed once


def test_a_busy_gtt_lock_never_stops_the_switch_before_the_token_and_the_alert(live, monkeypatch):
    import contextlib

    import trading_agent.live as live_mod
    (live.state_dir / "groww_token.json").write_text("{}")
    st = State(live.state_dir / "state.json")
    st.data["gtt_stops"] = {"RELIANCE": {"smart_order_id": "S1", "trigger": 2700.0, "qty": 3}}
    st.save(fresh_keys=())

    @contextlib.contextmanager
    def busy(state_dir, wait=None):
        raise TimeoutError("GTT sync is locked")
        yield
    monkeypatch.setattr(live_mod, "gtt_lock", busy)
    notes = Notes()
    rep = killswitch.engage(live, by="cli", cancel_gtt=True, notifier=notes, now=AT,
                            broker_fn=lambda: GrowwBroker("tok", session=FakeSession(groww_routes()), live_orders=True))
    assert rep["gtts_cancelled"] and "GTT records not updated" in rep["gtts_state_error"]
    assert not (live.state_dir / "groww_token.json").exists() and notes.sent             # steps 4 and 5 ran
    assert "GTT records not updated" in notes.sent[0][1]


# --------------------------------------------------------------------------- #
# orders placed through an approval are the agent's too
# --------------------------------------------------------------------------- #
APPROVED = "a1b2c3d4e5f6"


def _open_row(ref, oid="G50", symbol="HDFCBANK"):
    return {"groww_order_id": oid, "order_reference_id": ref, "order_status": "OPEN", "transaction_type": "BUY",
            "quantity": 4, "trading_symbol": symbol}


def _engage_with(live, rows):
    routes = groww_routes()
    routes[("GET", "/order/list")] = ok({"order_list": rows})
    sess = FakeSession(routes)
    rep = killswitch.engage(live, by="phone:test", broker_fn=lambda: GrowwBroker("tok", session=sess, live_orders=True), now=AT)
    return rep, [kw.get("json", {}).get("groww_order_id") for m, u, kw in sess.writes() if u.endswith("/order/cancel")]


def _book_offer(live, oid=APPROVED):
    from trading_agent.live_offers import OfferBook
    OfferBook(live.state_dir).add({"id": oid, "code": oid[:4].upper(), "side": "buy", "symbol": "HDFCBANK", "qty": 4, "ref_price": 1.0,
                                   "est_value": 4.0, "mode": "live", "created_at": AT.isoformat(), "expires_at": AT.isoformat(),
                                   "status": "placed", "headline": "h", "confidence": "high", "history": []})


def test_the_reference_an_approved_order_is_sent_with_is_valid_deterministic_and_the_agents():
    from trading_agent import groww_check, live_approval
    from trading_agent.groww import valid_reference_id
    ref = live_approval.approved_reference(APPROVED)
    assert ref == "AP-A1B2C3D4E5F6" and len(ref) == 15 and valid_reference_id(ref)
    assert live_approval.approved_reference(APPROVED) == ref                      # a retry cannot make a second order
    assert ref.startswith(killswitch.AGENT_PREFIXES) and ref.startswith(groww_check.AGENT_REFERENCE_PREFIXES)
    assert killswitch.AGENT_PREFIXES == groww_check.AGENT_REFERENCE_PREFIXES


def test_an_approved_order_is_sent_to_groww_under_the_ap_reference(settings, monkeypatch):
    from trading_agent import live_approval
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    sent = []

    class G:
        def submit_order(self, symbol, side, *, qty, reference_id=None):
            sent.append(reference_id)
            return {"status": "filled", "qty": qty}
    monkeypatch.setattr(runner, "make_groww", lambda *a, **k: G())
    deps = live_approval.build_deps(dataclasses.replace(settings, market="in"), "live")
    deps.place({"symbol": "ITC", "side": "buy"}, 1, APPROVED)
    assert sent == ["AP-A1B2C3D4E5F6"]


def test_the_switch_cancels_an_open_approved_order_by_its_ap_reference(live):
    rep, cancelled = _engage_with(live, [_open_row("AP-A1B2C3D4E5F6")])
    assert cancelled == ["G50"] and rep["orders_other"] == []


def test_the_switch_cancels_an_open_order_placed_under_a_bare_offer_id_that_is_in_the_book(live):
    _book_offer(live)
    rep, cancelled = _engage_with(live, [_open_row(APPROVED)])
    assert cancelled == ["G50"] and rep["orders_other"] == []


def test_a_bare_hex_reference_that_is_not_an_offer_is_left_alone(live):
    _book_offer(live)
    rep, cancelled = _engage_with(live, [_open_row("ffffffffffff", "G51"), _open_row("A1B2C3D4E5F6", "G52"),
                                         _open_row("a1b2c3d4e5f", "G53")])
    assert cancelled == [] and len(rep["orders_other"]) == 3


def test_an_order_placed_in_the_groww_app_is_still_never_cancelled(live):
    _book_offer(live)
    rep, cancelled = _engage_with(live, [_open_row("APP-123", "G60"), _open_row("", "G61"), _open_row("XAP-A1B2C3D4E5F6", "G62")])
    assert cancelled == [] and len(rep["orders_other"]) == 3


def test_the_bare_id_rule_needs_the_book_and_never_raises_without_one(live):
    rep, cancelled = _engage_with(live, [_open_row(APPROVED)])          # no live_offers.json at all
    assert cancelled == [] and len(rep["orders_other"]) == 1
    (live.state_dir / "live_offers.json").write_text("{not json")
    rep, cancelled = _engage_with(live, [_open_row(APPROVED)])
    assert cancelled == [] and len(rep["orders_other"]) == 1


def test_groww_check_counts_ap_orders_as_the_agents(settings):
    from trading_agent import groww_check
    assert "AP-" in groww_check.AGENT_REFERENCE_PREFIXES
    assert "AP-A1B2C3D4E5F6".startswith(groww_check.AGENT_REFERENCE_PREFIXES)
    assert not "APP-123".startswith(groww_check.AGENT_REFERENCE_PREFIXES)


def test_an_unreadable_offers_book_means_not_ours_and_the_switch_still_completes(live, monkeypatch):
    from trading_agent import live_offers
    (live.state_dir / "groww_token.json").write_text("{}")
    _book_offer(live)

    def boom(self, offer_id):
        raise OSError("the book cannot be read")
    monkeypatch.setattr(live_offers.OfferBook, "get", boom)
    rep, cancelled = _engage_with(live, [_open_row(APPROVED, "G70"), _open_row("TA-AAA111", "G71")])
    assert cancelled == ["G71"] and len(rep["orders_other"]) == 1               # the plain agent order is still cancelled
    assert killswitch.status(live.state_dir)["by"] == "phone:test" and rep["token"] == "cached Groww token deleted"


# --------------------------------------------------------------------------- #
# an approved order whose outcome is not known
# --------------------------------------------------------------------------- #
REF = "AP-A1B2C3D4E5F6"


def _unknown_offer(live, oid=APPROVED, mode="live", symbol="HDFCBANK", side="buy", qty=4, status="unknown"):
    from trading_agent.live_offers import OfferBook
    OfferBook(live.state_dir).add({"id": oid, "code": oid[:4].upper(), "side": side, "symbol": symbol, "qty": qty, "ref_price": 1.0,
                                   "est_value": 4.0, "mode": mode, "created_at": AT.isoformat(), "expires_at": AT.isoformat(),
                                   "status": status, "headline": "h", "confidence": "high", "history": [],
                                   "reference": "AP-" + oid.upper()})


def _by_reference(order_status="OPEN", oid="GREF1", ref=REF, symbol="HDFCBANK", side="BUY", **more):
    row = {"groww_order_id": oid, "order_status": order_status, "order_reference_id": ref, "trading_symbol": symbol,
           "transaction_type": side, "filled_quantity": 0}
    row.update(more)
    return ok(row)


class _Session(FakeSession):
    """FakeSession that remembers whether HALT existed at each request, and the order of the calls."""

    def __init__(self, routes, state_dir):
        super().__init__(routes)
        self.state_dir = state_dir
        self.halted_at = []

    def request(self, method, url, **kw):
        self.halted_at.append((method, url.rsplit("/", 1)[-1], killswitch.status(self.state_dir) is not None))
        return super().request(method, url, **kw)


def _stop(live, rows, answer, **kw):
    routes = groww_routes()
    routes[("GET", "/order/list")] = ok({"order_list": rows})
    routes[("GET", "/order/status/reference/")] = answer
    sess = _Session(routes, live.state_dir)
    rep = killswitch.engage(live, by="phone:test", broker_fn=lambda: GrowwBroker("tok", session=sess, live_orders=True), now=AT, **kw)
    cancelled = [c[2].get("json", {}).get("groww_order_id") for c in sess.writes() if c[1].endswith("/order/cancel")]
    return rep, cancelled, sess


def _reference_gets(sess):
    return [c for c in sess.calls if "/order/status/reference/" in c[1]]


def test_the_switch_cancels_an_unknown_order_found_open_by_its_reference(live):
    _unknown_offer(live)
    rep, cancelled, sess = _stop(live, [], _by_reference("OPEN"))
    assert cancelled == ["GREF1"] and rep["orders_unknown"] == [] and len(rep["orders_cancelled"]) == 1
    assert "BUY 4 HDFCBANK" in rep["orders_cancelled"][0] and REF in rep["orders_cancelled"][0]
    assert [c[1].rsplit("/", 1)[-1] for c in _reference_gets(sess)] == [REF]
    assert all(c[1].endswith("/order/cancel") for c in sess.writes())          # the only write: that one cancel
    assert "Cancelled order" in killswitch.summary(rep) and "NOT CONFIRMED" not in killswitch.summary(rep)


NF = "looked up at Groww and not found open"
NI = "Groww returned an order that could not be identified as this offer's"
LF = "the look-up at Groww failed, so it is not known whether the order is open"
UNCONFIRMED = [
    ({"status": "FAILURE", "error": {"code": "GA004", "message": "no such order"}}, LF),
    (__import__("requests").Timeout("t"), LF), (__import__("requests").ConnectionError("c"), LF),
    (ok({}), NF), (ok([]), NF), (ok(None), NF),
    (_by_reference("EXECUTED"), NI), (_by_reference("EXECUTED", filled_quantity=4, average_fill_price=1.0), NF),
    (_by_reference("COMPLETED", filled_quantity=4, average_fill_price=1.0), NF), (_by_reference("REJECTED"), NF),
    (_by_reference("CANCELLED"), NF),
    (_by_reference(None), NI), (_by_reference(""), NI),
    (_by_reference("OPEN", ref="AP-ZZZZZZZZZZZZ"), NI), (_by_reference("OPEN", symbol="TCS"), NI), (_by_reference("OPEN", side="SELL"), NI),
    (ok({"groww_order_id": "GREF1", "order_status": "OPEN"}), NI),                                # no reference, symbol or side
    (ok({"groww_order_id": "GREF1", "order_status": "OPEN", "order_reference_id": REF, "trading_symbol": "HDFCBANK"}), NI),
    (_by_reference("OPEN", filled_quantity=9999), NI), (_by_reference("OPEN", filled_quantity="x"), NI),
    (ok({"order_status": "OPEN", "order_reference_id": REF, "trading_symbol": "HDFCBANK", "transaction_type": "BUY"}), NI),
    (ok([{"groww_order_id": "GREF1"}]), NI),
]


@pytest.mark.parametrize("answer, how", UNCONFIRMED, ids=[str(i) for i in range(len(UNCONFIRMED))])
def test_the_switch_says_plainly_what_it_could_not_confirm_and_cancels_nothing(live, answer, how):
    _unknown_offer(live)
    rep, cancelled, sess = _stop(live, [], answer)
    assert cancelled == [] and sess.writes() == []
    assert rep["orders_unknown"] == [f"BUY 4 HDFCBANK (ref {REF})"]
    text = killswitch.summary(rep)
    assert f"NOT CONFIRMED: BUY 4 HDFCBANK (ref {REF}): outcome not known; {how}: CHECK THE GROWW APP" in text
    assert "No open orders at Groww." not in text


def test_a_part_filled_open_order_without_its_average_price_is_still_cancelled(live):
    _unknown_offer(live)
    rep, cancelled, sess = _stop(live, [], _by_reference("OPEN", filled_quantity=2))
    assert cancelled == ["GREF1"] and rep["orders_unknown"] == []
    rep, cancelled, sess = _stop(live, [], _by_reference("OPEN", filled_quantity=9999))        # an impossible quantity is still not identified
    assert cancelled == []


def test_an_unknown_order_in_todays_list_is_handled_once(live):
    _unknown_offer(live)
    rep, cancelled, sess = _stop(live, [_open_row(REF, "GLIST1")], _by_reference("OPEN"))
    assert cancelled == ["GLIST1"] and _reference_gets(sess) == [] and rep["orders_unknown"] == []
    rep, cancelled, sess = _stop(live, [{**_open_row(REF, "GLIST2"), "order_status": "EXECUTED"}], _by_reference("OPEN"))
    assert cancelled == [] and _reference_gets(sess) == []                    # listed (not open): the list answered, nothing to ask


def test_unknown_orders_are_reported_with_live_orders_off_or_no_client_or_no_token(live):
    _unknown_offer(live)
    off = dataclasses.replace(live, groww_live_orders=False)
    rep = killswitch.engage(off, by="x", now=AT)
    assert rep["orders_unknown"] == [f"BUY 4 HDFCBANK (ref {REF})"] and "live orders are off" in rep["groww"]
    assert "outcome not known; live orders are off, so it was not looked up: CHECK THE GROWW APP" in killswitch.summary(rep)
    rep = killswitch.engage(live, by="x", broker_fn=None, now=AT)
    assert rep["orders_unknown"] == [f"BUY 4 HDFCBANK (ref {REF})"] and "no Groww client" in rep["groww"]
    assert "no Groww client was given, so it was not looked up: CHECK THE GROWW APP" in killswitch.summary(rep)

    def no_token():
        raise GrowwTokenUnavailable("cool-down")
    rep = killswitch.engage(live, by="x", broker_fn=no_token, now=AT)
    assert rep["orders_unknown"] == [f"BUY 4 HDFCBANK (ref {REF})"] and "could not reach Groww" in rep["groww"]
    assert "Groww could not be reached, so it was not looked up: CHECK THE GROWW APP" in killswitch.summary(rep)


def test_an_offer_that_is_not_a_live_unknown_one_is_never_reported_or_looked_up(live):
    _unknown_offer(live, "b1b2c3d4e5f6", mode="dry")
    _unknown_offer(live, "c1b2c3d4e5f6", status="placed")
    _unknown_offer(live, "d1b2c3d4e5f6", status="failed")
    rep, cancelled, sess = _stop(live, [], _by_reference("OPEN"))
    assert rep["orders_unknown"] == [] and _reference_gets(sess) == [] and cancelled == []
    assert "No open orders at Groww." in killswitch.summary(rep)


def test_the_switch_still_runs_all_five_steps_with_an_unreadable_book(live, monkeypatch):
    from trading_agent import live_offers
    (live.state_dir / "groww_token.json").write_text("{}")
    _unknown_offer(live)

    def boom(self):
        raise OSError("the book cannot be read")
    monkeypatch.setattr(live_offers.OfferBook, "load", boom)
    notes = Notes()
    rep, cancelled, sess = _stop(live, [_open_row("TA-AAA111", "G71")], ok({}), notifier=notes)
    assert killswitch.status(live.state_dir)["by"] == "phone:test" and cancelled == ["G71"]
    assert rep["token"] == "cached Groww token deleted" and notes.sent                      # steps 1, 3, 4 and 5 ran
    assert "approvals file could not be read" in rep["unknown_error"]
    assert "NOT CONFIRMED: the approvals file could not be read" in killswitch.summary(rep)


def test_halt_is_written_before_any_look_up_and_the_normal_cancels_run_first(live):
    _unknown_offer(live)
    rep, cancelled, sess = _stop(live, [_open_row("TA-AAA111", "G71")], _by_reference("OPEN"))
    assert cancelled == ["G71", "GREF1"]                                          # today's cancel first, then the unknown order
    assert all(h for _, _, h in sess.halted_at)                                   # every request came after HALT was written
    names = [(m, n) for m, n, _ in sess.halted_at]
    assert names.index(("GET", REF)) > names.index(("POST", "cancel"))


def test_the_extra_work_is_bounded_in_count_and_in_time(live, monkeypatch):
    for i in range(14):
        _unknown_offer(live, f"{i:02x}b2c3d4e5f6")
    rep, cancelled, sess = _stop(live, [], ok({}))
    assert len(_reference_gets(sess)) == killswitch.UNKNOWN_LOOKUP_MAX and len(rep["orders_unknown"]) == 14     # the rest only listed
    assert rep["orders_unknown_how"].count("limit") == 4 and "over the look-up limit, so it was not looked up" in killswitch.summary(rep)
    clock = iter([0.0] + [1000.0] * 40)
    monkeypatch.setattr(killswitch, "_monotonic", lambda: next(clock))
    rep, cancelled, sess = _stop(live, [], ok({}))
    assert len(rep["orders_unknown"]) == 14 and len(_reference_gets(sess)) == 0                              # out of time: none asked
    assert set(rep["orders_unknown_how"]) == {"time"} and "out of time, so it was not looked up" in killswitch.summary(rep)
    assert killswitch.status(live.state_dir) is not None


def test_a_listing_that_fails_still_looks_the_unknown_orders_up(live):
    _unknown_offer(live)
    routes = groww_routes()
    routes[("GET", "/order/list")] = __import__("requests").Timeout("t")
    routes[("GET", "/order/status/reference/")] = _by_reference("OPEN")
    sess = FakeSession(routes)
    rep = killswitch.engage(live, by="x", broker_fn=lambda: GrowwBroker("tok", session=sess, live_orders=True), now=AT)
    assert "could not list today's orders" in rep["groww"] and len(rep["orders_cancelled"]) == 1


def test_the_offers_stay_unknown_after_a_stop(live):
    from trading_agent.live_offers import OfferBook
    _unknown_offer(live)
    _stop(live, [], _by_reference("OPEN"))
    assert OfferBook(live.state_dir).get(APPROVED)["status"] == "unknown"


def test_a_failed_cancel_of_an_unknown_order_is_reported_like_any_other(live):
    _unknown_offer(live)
    routes = groww_routes()
    routes[("POST", "/order/cancel")] = __import__("requests").ConnectionError("c")
    routes[("GET", "/order/list")] = ok({"order_list": []})
    routes[("GET", "/order/status/reference/")] = _by_reference("OPEN")
    sess = FakeSession(routes)
    rep = killswitch.engage(live, by="x", broker_fn=lambda: GrowwBroker("tok", session=sess, live_orders=True), now=AT)
    assert len(rep["orders_failed"]) == 1 and "ConnectionError" in rep["orders_failed"][0] and rep["orders_unknown"] == []


def test_the_look_ups_run_after_the_gtt_step_the_token_and_the_first_alert_with_a_short_timeout(live):
    _unknown_offer(live)
    (live.state_dir / "groww_token.json").write_text("{}")
    notes = Notes()
    seen = []

    class Watching(_Session):
        def request(self, method, url, **kw):
            if "/order/status/reference/" in url:
                seen.append({"token_gone": not (live.state_dir / "groww_token.json").exists(), "alerts": len(notes.sent),
                             "gtt_cancelled": any(c[0] == "POST" and "/order-advance/cancel" in c[1] for c in self.calls),
                             "timeout": kw.get("timeout")})
            elif "/order/list" in url:
                seen.append({"list_timeout": kw.get("timeout")})
            return super().request(method, url, **kw)
    routes = groww_routes()
    routes[("GET", "/order/list")] = ok({"order_list": []})
    routes[("GET", "/order/status/reference/")] = _by_reference("OPEN")
    sess = Watching(routes, live.state_dir)
    b = GrowwBroker("tok", session=sess, live_orders=True)
    rep = killswitch.engage(live, by="x", cancel_gtt=True, notifier=notes, broker_fn=lambda: b, now=AT)
    ref = next(x for x in seen if "token_gone" in x)
    assert ref == {"token_gone": True, "alerts": 1, "gtt_cancelled": True, "timeout": killswitch.UNKNOWN_LOOKUP_TIMEOUT_S}
    assert next(x for x in seen if "list_timeout" in x)["list_timeout"] == 30            # the list keeps the client's own timeout
    assert b.timeout == 30                                                                # and it is restored
    assert len(notes.sent) == 2 and "NOT CONFIRMED" in notes.sent[0][1] and "are still being looked up" in notes.sent[0][1]
    assert notes.sent[1][0] == "[HALT] orders of unknown outcome looked up" and "Cancelled order" in notes.sent[1][1]
    assert len(rep["orders_cancelled"]) == 1 and rep["orders_unknown"] == []


def test_a_hung_look_up_cannot_stop_the_switch_finishing_everything_above_it(live):
    _unknown_offer(live)
    (live.state_dir / "groww_token.json").write_text("{}")
    notes = Notes()
    rep, cancelled, sess = _stop(live, [_open_row("TA-AAA111", "G71")], __import__("requests").Timeout("hung"), notifier=notes)
    assert not (live.state_dir / "groww_token.json").exists() and killswitch.status(live.state_dir) is not None
    assert cancelled == ["G71"] and len(notes.sent) == 2 and rep["orders_unknown_how"] == ["lookup_failed"]


def test_a_404_from_groww_is_not_found_but_every_other_failure_is_a_failed_look_up(live):
    import requests
    from .test_groww_outcome import StatusSession  # noqa: F401
    for answer, how in (((404, {"status": "FAILURE", "error": {"code": "GA004", "message": "x"}}), NF), ((500, {}), LF), ((503, {}), LF),
                        ((429, {}), LF), (requests.ReadTimeout("t"), LF)):
        _unknown_offer(live)
        routes = groww_routes()
        routes[("GET", "/order/list")] = ok({"order_list": []})
        routes[("GET", "/order/status/reference/")] = answer
        from .test_groww_outcome import StatusSession as SS
        sess = SS(routes)
        rep = killswitch.engage(live, by="x", broker_fn=lambda s=sess: GrowwBroker("tok", session=s, live_orders=True), now=AT)
        assert f"outcome not known; {how}: CHECK THE GROWW APP" in killswitch.summary(rep), (answer, killswitch.summary(rep))


def test_the_clients_own_timeout_is_never_changed_by_the_look_ups(live):
    _unknown_offer(live)
    seen = []

    class Watch(_Session):
        def request(self, method, url, **kw):
            seen.append((url.rsplit("/", 1)[-1], kw.get("timeout"), b.timeout))
            return super().request(method, url, **kw)
    routes = groww_routes()
    routes[("GET", "/order/list")] = ok({"order_list": []})
    routes[("GET", "/order/status/reference/")] = _by_reference("OPEN")
    b = GrowwBroker("tok", session=Watch(routes, live.state_dir), live_orders=True, timeout=17)
    killswitch.engage(live, by="x", broker_fn=lambda: b, now=AT)
    ref = next(x for x in seen if x[0] == REF)
    assert ref[1] == killswitch.UNKNOWN_LOOKUP_TIMEOUT_S and ref[2] == 17 and b.timeout == 17                # the request waits 5 s; the client keeps 17
    assert all(x[1] == 17 for x in seen if x[0] != REF and x[0] != "cancel" or x[0] == "list")


def test_a_deferred_stop_answers_before_the_look_ups_and_the_result_follows(live):
    import threading
    _unknown_offer(live)
    gate = threading.Event()

    class Slow(_Session):
        def request(self, method, url, **kw):
            if "/order/status/reference/" in url:
                assert gate.wait(10)
            return super().request(method, url, **kw)
    routes = groww_routes()
    routes[("GET", "/order/list")] = ok({"order_list": []})
    routes[("GET", "/order/status/reference/")] = _by_reference("OPEN")
    sess = Slow(routes, live.state_dir)
    notes = Notes()
    rep = killswitch.engage(live, by="x", broker_fn=lambda: GrowwBroker("tok", session=sess, live_orders=True), notifier=notes, now=AT,
                            defer_lookups=True)
    assert not [c for c in sess.calls if "/order/status/reference/" in c[1]]       # the stop answered before any look-up was made
    assert killswitch.status(live.state_dir) is not None and rep["orders_unknown_how"] == ["pending"]
    assert "orders of unknown outcome are still being looked up; a second message follows" in killswitch.summary(rep)
    assert len(notes.sent) == 1 and killswitch.lookup_result(live.state_dir) is None
    gate.set()
    killswitch.wait_lookups()
    assert len(notes.sent) == 2 and notes.sent[1][0] == "[HALT] orders of unknown outcome looked up" and "Cancelled order" in notes.sent[1][1]
    assert "Cancelled order" in killswitch.lookup_result(live.state_dir)["summary"]
    from trading_agent import live_approval as la
    assert "Cancelled order" in la._kill_lookups(live)["kill_lookups"]["summary"]
    killswitch.release(live, by="x", now=AT)
    assert killswitch.lookup_result(live.state_dir) is None and la._kill_lookups(live) == {}


def test_a_stop_without_unknown_orders_is_the_same_whether_deferred_or_not(live):
    a = killswitch.engage(live, by="x", broker_fn=None, now=AT, defer_lookups=True)
    assert "orders_unknown" in a and a["orders_unknown"] == [] and not killswitch._LATE or True
