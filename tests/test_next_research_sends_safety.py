"""Dismiss and restore, the position size and the trade cost (stage 9b, part 2), task 2: the engine boundary of the new shell's fifth, separate list of sending addresses.

The Api client may send a change to the recommendations list to exactly two addresses (`RESEARCH_POSTS` in services/api-client.js), always on the Live address, with the one
body `{"index": <a whole number from 0 up>}`; and the research service reads the position size and the trade cost. These tests run the REAL server handler
(`ui.make_server`) over a real `App` on a temp state folder whose settings are ARMED (the rig of tests/test_next_practice_safety.py: Groww is the broker, real orders are
on, every notifier channel is set, and in one variant the agent trades by itself). Groww itself is a stand-in class whose every method that places, changes or cancels an
order or a GTT records itself and raises. They prove that a dismiss and a restore change one thing, the `dismissed` mark of one recommendation in state.json, on either
address (there is one list); that a number outside the list answers `{"ok": false}` and changes nothing; that neither is refused while trading is stopped; that neither
reaches a broker, an order, an approval, a setting or the kill switch; and that the two reads place nothing and write nothing to state.json on either address.

One test records the hazard the page must guard against: the number is a place in a list the engine cuts to its newest 500, so after one more recommendation is stored the
same number names a different recommendation. That is why the page reads the list again and compares the stock and the time before it sends.
No network (any request through `requests` or `urllib` fails the test), no key, no AI, fixed clocks. Invented names only."""
from __future__ import annotations

import inspect
import json
import re

import pytest

from trading_agent import live_offers as lo
from trading_agent import ui as ui_mod
from trading_agent.state import State
from trading_agent.ui import App

from .test_next_replay_safety import FORBIDDEN_APP_METHODS
from .test_next_practice_safety import API_CLIENT, GROWW_READS, LIVE_STATE, PRICE_READS, PRICES, START_CASH, Rig, _changed, _client_lists, _halt

SIDES = ["", "/demo"]   # the Live address and the practice one: the engine takes a dismiss and a restore on both, and writes the same file
TWO = {"/api/dismiss": "dismiss", "/api/restore": "restore"}   # each address with the App method it must reach
# What the real agent keeps in state.json, with six recommendations (the newest last, as the engine stores them); number 4 was dismissed earlier.
RECS = [{"ticker": f"SAMPLE{c}", "action": a, "headline": f"Sample headline {c}", "rationale": "Sample reason", "confidence": "medium", "suggested_notional_usd": n,
         "currency": "INR", "investor": "", "at": f"2026-12-{d:02d}T10:00:00+00:00"}
        for c, a, n, d in (("A", "buy", 5000.0, 1), ("B", "sell", 4000.0, 2), ("C", "buy", 0.0, 3), ("A", "sell", 0.0, 4), ("B", "buy", 3000.0, 5), ("C", "watch", 0.0, 8))]
RECS[4]["dismissed"] = True
STATE = {**LIVE_STATE, "recommendations": RECS}
NEVER = {".env", "live_approval.json", lo.BUDGET_FILE, lo.OFFERS_FILE, "HALT", "paper_broker.json"}   # files neither send may ever write
STATE_FILES = {"state.json", "state.json.bak"}   # writing state.json keeps the file it replaces as state.json.bak (state.py): the two always travel together


def _text(state):
    """state.json exactly as the engine writes it (`State.save`)."""
    return json.dumps(state, indent=2)


@pytest.fixture
def make_rig(settings, monkeypatch):
    made = []

    def make(auto_trade=False, state=None):
        r = Rig(settings, monkeypatch, auto_trade=auto_trade)
        (r.state / "state.json").write_text(_text(STATE if state is None else state), encoding="utf-8")
        made.append(r)
        return r
    yield make
    for r in made:
        r.close()


@pytest.fixture
def rig(make_rig):
    return make_rig()


def _raw(rig):
    return (rig.state / "state.json").read_bytes()


def _with_mark(state, index, dismissed):
    """`state` with one recommendation's mark set (the engine writes `"dismissed": true`) or taken away (it removes the key), and nothing else touched."""
    out = json.loads(json.dumps(state))
    if dismissed:
        out["recommendations"][index]["dismissed"] = True
    else:
        out["recommendations"][index].pop("dismissed", None)
    return out


# -- 1. the client's list is two engine routes ---------------------------------------------------------------------------------------
def test_the_clients_research_list_is_exactly_the_two_engine_routes_and_neither_is_refused_while_stopped(rig):
    lists = _client_lists()
    assert lists["RESEARCH_POSTS"] == list(TWO) == ["/api/dismiss", "/api/restore"]
    for other in ("POST_PATHS", "SETTINGS_POSTS", "PRACTICE_POSTS"):
        assert not set(lists["RESEARCH_POSTS"]) & set(lists[other]), other
    src = inspect.getsource(ui_mod.make_handler)
    src = src[src.index("def _post(self"):]   # the POST handler's branches only
    branches = set(re.findall(r'(?:if|elif) path == "([^"]+)":', src))
    for path, method in TWO.items():
        assert path in branches and hasattr(App, method), path
        assert path not in ui_mod.HALT_REFUSED_POSTS, path
    assert 'self._json({"ok": app.dismiss(int(body["index"]))})' in src and 'self._json({"ok": app.restore(int(body["index"]))})' in src
    # the client sends them to the Live address as they are: its research method puts nothing in front of the path
    text = API_CLIENT.read_text(encoding="utf-8")
    assert text.count('return sendChecked(path, {method: "POST", headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: JSON.stringify({index: index})});') == 1
    # and the real handler answers each one on both addresses
    for side in SIDES:
        for path in TWO:
            status, answer = rig.post(side + path, {"index": 99})
            assert status == 200 and answer == {"ok": False}, (side, path, status, answer)
    assert rig.hits == []


# -- 2. armed server: a dismiss and a restore change one mark and nothing else ---------------------------------------------------------
@pytest.mark.parametrize("auto_trade", [False, True], ids=["real orders on", "real orders on and automatic trading on"])
@pytest.mark.parametrize("side", SIDES, ids=["the Live address", "the practice address"])
def test_on_an_armed_server_a_dismiss_and_a_restore_change_only_the_mark_of_one_recommendation(make_rig, monkeypatch, side, auto_trade):
    rig = make_rig(auto_trade=auto_trade)
    page = "demo" if side else "live"
    assert _raw(rig) == _text(STATE).encode()
    rig.trip_handlers(monkeypatch, own=list(TWO.values()))   # every other POST handler is a trip-wire; which of the two ran is read from the record of calls
    for path, index, expected in (("/api/dismiss", 1, _with_mark(STATE, 1, True)),                       # an open one is dismissed
                                  ("/api/restore", 4, _with_mark(_with_mark(STATE, 1, True), 4, False)),   # the one dismissed earlier is restored
                                  ("/api/restore", 1, _with_mark(STATE, 4, False))):                      # and the first is restored again
        method = TWO[path]
        before, files_before = rig.state_json(), rig.files()
        del rig.calls[:]
        status, answer = rig.post(side + path, {"index": index})
        assert status == 200 and answer == {"ok": True}, (side, path, status, answer)
        after = rig.state_json()
        # the parsed file: every key and every other recommendation is what it was; the one recommendation differs in the mark alone
        assert after == expected, (side, path)
        assert {k for k in set(before) | set(after) if before.get(k) != after.get(k)} == {"recommendations"}
        assert [i for i, (a, b) in enumerate(zip(before["recommendations"], after["recommendations"])) if a != b] == [index]
        was, now = before["recommendations"][index], after["recommendations"][index]
        assert {k: v for k, v in was.items() if k != "dismissed"} == {k: v for k, v in now.items() if k != "dismissed"}
        assert now.get("dismissed") is (True if method == "dismiss" else None) and ("dismissed" in now) is (method == "dismiss")
        # the bytes: exactly the engine's own writing of that state, so nothing was reordered, dropped or added
        assert _raw(rig) == _text(expected).encode(), (side, path)
        # the files: state.json and the copy of what it replaced, and nothing of the agent's, the approvals', the stop's or the practice account's
        changed = _changed(files_before, rig.files())
        assert STATE_FILES <= changed and not changed & NEVER, (side, path, changed)
        assert (rig.state / "state.json.bak").read_bytes() == _text(before).encode(), "the kept copy is the file as it was"
        # its own handler on the app of that address, and no other route's handler on either app
        assert (method, page) in rig.calls, (side, path, rig.calls)
        reached = {c[0] for c in rig.calls if c[0] in set(FORBIDDEN_APP_METHODS)} - {"halted"}
        assert reached == {method}, reached
        # no broker: no Groww client that can place an order was built, nothing was read from Groww, no order method was called
        assert rig.live_clients() == [] and rig.groww_reads == [] and rig.hits == [], (rig.groww_reads, rig.hits)
    assert rig.practice()["positions"].keys() == {"SAMPLEB"} and rig.practice()["cash"] < START_CASH, "the practice account is as it was seeded"
    # what each side shows afterwards: one list, the same on both
    status, live = rig.get("/api/state")
    status2, demo = rig.get("/demo/api/state")
    assert status == status2 == 200 and live["recommendations"] == demo["recommendations"]
    assert {r["index"] for r in live["recommendations"] if r.get("dismissed")} == set()


def test_a_dismiss_on_one_address_is_seen_on_the_other_because_there_is_one_list(rig):
    status, answer = rig.post("/demo/api/dismiss", {"index": 0})
    assert status == 200 and answer == {"ok": True}
    status, live = rig.get("/api/state")
    assert [r["index"] for r in live["recommendations"] if r.get("dismissed")] == [4, 0], "dismissed under the practice address, hidden on the Live page too"
    status, answer = rig.post("/api/restore", {"index": 0})
    assert status == 200 and answer == {"ok": True}
    status, demo = rig.get("/demo/api/state")
    assert [r["index"] for r in demo["recommendations"] if r.get("dismissed")] == [4]
    assert rig.state_json() == STATE and rig.hits == []   # (reading the Live state of an armed server builds the Groww client: that is the read, not the dismiss)


# -- 3. a number outside the list, and what cannot be undone ----------------------------------------------------------------------------
@pytest.mark.parametrize("side", SIDES, ids=["the Live address", "the practice address"])
def test_a_bad_index_answers_ok_false_with_status_200_and_changes_nothing(rig, monkeypatch, side):
    rig.trip_handlers(monkeypatch, own=["dismiss", "restore"])
    raw, files = _raw(rig), rig.files()
    for path in TWO:
        for index in (len(RECS), 99, 500, -1, -7, 10 ** 12):
            status, answer = rig.post(side + path, {"index": index})
            assert status == 200 and answer == {"ok": False}, (side, path, index, status, answer)
            assert _raw(rig) == raw, (side, path, index)
    # a restore of a recommendation that is not dismissed is "not ok" too, and writes nothing
    for index in (0, 1, 2, 3, 5):
        status, answer = rig.post(side + "/api/restore", {"index": index})
        assert status == 200 and answer == {"ok": False} and _raw(rig) == raw, (side, index)
    # a body with no index, or text that is not a number, is the handler's own 400; null, a list or an object is its 500 (Python's int() raises a TypeError the handler
    # does not word). Either way it is an error, never "ok", and nothing is written. (The shell's client sends none of these.)
    for body, want in (({}, 400), ({"idx": 1}, 400), ({"index": "abc"}, 400), ({"index": None}, 500), ({"index": [1]}, 500), ({"index": {"n": 1}}, 500)):
        for path in TWO:
            status, answer = rig.post(side + path, body)
            assert status == want and set(answer) == {"error"}, (side, path, body, status, answer)
            assert _raw(rig) == raw, (side, path, body)
    assert _changed(files, rig.files()) == set(), "no file of the state folder was written"
    assert rig.live_clients() == [] and rig.groww_reads == [] and rig.hits == []


def test_the_engine_itself_takes_a_number_written_as_text_or_with_a_fraction_which_is_why_the_client_sends_whole_numbers_only(rig):
    """Recorded, not relied on: the handler runs Python's `int()` over what it is given, so `"1"`, `1.9` and `true` all name recommendation 1. The shell's client refuses
    every body but `{"index": <a whole number from 0 up>}` before anything is sent (tests/next_shell_harness.js), so none of these ever leaves the page."""
    for body in ({"index": "1"}, {"index": 1.9}, {"index": True}):
        status, answer = rig.post("/api/dismiss", body)
        assert status == 200 and answer == {"ok": True}, body
        assert rig.state_json() == _with_mark(STATE, 1, True), body
        status, answer = rig.post("/api/restore", {"index": 1})
        assert status == 200 and answer == {"ok": True} and rig.state_json() == STATE
    assert rig.hits == []


def test_a_second_dismiss_of_the_same_recommendation_says_ok_and_leaves_the_mark(rig):
    for _ in range(2):
        status, answer = rig.post("/api/dismiss", {"index": 2})
        assert status == 200 and answer == {"ok": True}
        assert rig.state_json() == _with_mark(STATE, 2, True)
    assert rig.hits == []


# -- 4. while trading is stopped ------------------------------------------------------------------------------------------------------------
@pytest.mark.parametrize("side", SIDES, ids=["the Live address", "the practice address"])
def test_while_trading_is_stopped_a_dismiss_and_a_restore_still_work_and_the_stop_is_untouched(rig, monkeypatch, side):
    _halt(rig)
    halt = (rig.state / "HALT").read_bytes()
    rig.trip_handlers(monkeypatch, own=["dismiss", "restore"])
    status, answer = rig.post(side + "/api/order", {"symbol": "SAMPLEA", "side": "buy", "qty": 1})
    assert status == 403, "the rig really is stopped: an order is refused on either address"
    status, answer = rig.post(side + "/api/dismiss", {"index": 0})
    assert status == 200 and answer == {"ok": True} and rig.state_json() == _with_mark(STATE, 0, True)
    status, answer = rig.post(side + "/api/restore", {"index": 0})
    assert status == 200 and answer == {"ok": True} and rig.state_json() == STATE
    status, answer = rig.post(side + "/api/dismiss", {"index": 99})
    assert status == 200 and answer == {"ok": False}
    assert (rig.state / "HALT").read_bytes() == halt, "the stop is as it was: neither send engages or releases it"
    assert rig.live_clients() == [] and rig.groww_reads == [] and rig.hits == []


# -- 5. the hazard: the number is a place in a list that moves --------------------------------------------------------------------------------
def test_the_index_is_a_place_in_a_list_cut_to_500_so_one_more_recommendation_makes_the_same_number_name_another(make_rig):
    """What the page must guard against. state.json holds the newest 500 recommendations (`State.record_recommendation`). The page reads the list and holds the number of
    the one it shows; the agent then stores one more, the oldest is cut, and every number now names the recommendation that came after it. A dismiss sent with the old
    number hides a different recommendation, and the engine says ok. So the page reads the list again right before it sends, and sends only when that number still holds
    the same stock made at the same time (`ResearchModel.sameRecommendation`)."""
    assert "[-500:]" in inspect.getsource(State.record_recommendation)
    full = [{"ticker": "SAMPLEA" if i % 2 else "SAMPLEB", "action": "watch", "headline": f"Sample headline {i}", "rationale": "Sample reason", "confidence": "low",
             "suggested_notional_usd": 0.0, "currency": "INR", "investor": "", "at": f"2026-11-{1 + i // 24:02d}T{i % 24:02d}:00:00+00:00"} for i in range(500)]
    rig = make_rig(state={**LIVE_STATE, "recommendations": full})
    status, seen = rig.get("/api/state")
    assert status == 200 and len(seen["recommendations"]) == 500 and [r["index"] for r in seen["recommendations"]] == list(range(499, -1, -1))
    shown = next(r for r in seen["recommendations"] if r["index"] == 10)   # the card the person is looking at
    assert shown["headline"] == "Sample headline 10"
    # the agent stores one more (its own code), as it does whenever a check finds a deal
    st = State(rig.state / "state.json")
    st.record_recommendation({"ticker": "SAMPLEC", "action": "buy", "headline": "Sample headline new", "rationale": "Sample reason", "confidence": "high",
                              "suggested_notional_usd": 1000.0, "currency": "INR", "investor": ""})
    st.save()
    # the old number, sent as it was read
    status, answer = rig.post("/api/dismiss", {"index": shown["index"]})
    assert status == 200 and answer == {"ok": True}, "the engine cannot tell: it says ok"
    status, now = rig.get("/api/state")
    assert len(now["recommendations"]) == 500, "still 500: the oldest was cut"
    hidden = [r for r in now["recommendations"] if r.get("dismissed")]
    assert len(hidden) == 1 and hidden[0]["index"] == 10
    assert hidden[0]["headline"] == "Sample headline 11" and hidden[0]["at"] != shown["at"], "a different recommendation was hidden"
    assert hidden[0]["ticker"] != shown["ticker"], "of a different stock"
    moved = next(r for r in now["recommendations"] if r["headline"] == shown["headline"])
    assert moved["index"] == 9 and moved["at"] == shown["at"] and not moved.get("dismissed"), "the one the person meant is one place down, and still open"
    # the identity the page compares before it sends tells the two apart
    at_old_number = next(r for r in now["recommendations"] if r["index"] == shown["index"])
    assert (at_old_number["ticker"], at_old_number["at"]) != (shown["ticker"], shown["at"])
    assert rig.hits == []


# -- 6. the two reads: the position size and the trade cost -------------------------------------------------------------------------------
@pytest.mark.parametrize("auto_trade", [False, True], ids=["real orders on", "real orders on and automatic trading on"])
def test_the_size_and_the_costs_on_both_addresses_place_nothing_and_leave_state_json_byte_for_byte(make_rig, monkeypatch, auto_trade):
    rig = make_rig(auto_trade=auto_trade)
    rig.trip_handlers(monkeypatch)   # every POST handler is a trip-wire: a read must reach none of them
    raw, files = _raw(rig), rig.files()
    practice = (rig.state / "paper_broker.json").read_bytes()

    def untouched(what):
        assert _raw(rig) == raw, what + ": state.json changed"
        assert (rig.state / "paper_broker.json").read_bytes() == practice, what + ": the practice account changed"
        changed = _changed(files, rig.files())
        assert not changed & (NEVER | STATE_FILES), (what, changed)
        assert rig.hits == [], (what, rig.hits)   # no order, GTT, cancel or raw request on any Groww client, no notifier, no AI, no kill switch, no approvals call

    # the practice address: sized on the practice account; Groww is asked for a price at most, on a client that cannot place an order
    status, size = rig.get("/demo/api/size?ticker=SAMPLEA")
    assert status == 200 and size["ticker"] == "SAMPLEA" and size["qty"] > 0 and size["price"] == PRICES["SAMPLEA"]
    assert START_CASH * 0.99 < size["equity"] < START_CASH and set(size["round_trip_cost"]) >= {"total", "total_bps"}
    assert rig.live_clients() == [] and {name for _, name in rig.groww_reads} <= PRICE_READS, rig.groww_reads
    untouched("the size on the practice address")
    status, costs = rig.get("/demo/api/costs?amount=25000")
    assert status == 200 and costs["amount"] == 25000.0 and costs["model"] == "india_delivery" and costs["total"] > 0
    untouched("the costs on the practice address")
    # the Live address of an armed server: sized on the REAL account, read through the client that could place orders. It is still only a read.
    del rig.groww_reads[:]
    status, live_size = rig.get("/api/size?ticker=SAMPLEA")
    assert status == 200 and live_size["ticker"] == "SAMPLEA" and live_size["equity"] == 500000.0, "the real account's value, not the practice account's"
    assert len(rig.live_clients()) == 1 and (True, "account") in rig.groww_reads
    assert {name for _, name in rig.groww_reads} <= set(GROWW_READS) and {name for live, name in rig.groww_reads if live} <= {"account", "latest_price", "ltp_many", "ltp_strict"}, rig.groww_reads
    untouched("the size on the Live address")
    del rig.groww_reads[:]
    status, live_costs = rig.get("/api/costs?amount=25000")
    assert status == 200 and live_costs == costs, "the trade cost is the same on both addresses"
    assert rig.groww_reads == [], "the trade cost reads no broker at all"
    untouched("the costs on the Live address")
    # refusals are refusals of a read: nothing is placed or written by them either
    for path, words in (("/api/size", "ticker required"), ("/demo/api/size", "ticker required"), ("/api/costs?amount=0", "amount must be positive"),
                        ("/demo/api/costs?amount=-5", "amount must be positive"), ("/api/costs", "amount must be positive")):
        status, answer = rig.get(path)
        assert status == 400 and answer == {"error": words}, (path, status, answer)
    untouched("the refused reads")
    assert not [c for c in rig.calls if c[0] in set(FORBIDDEN_APP_METHODS) - {"halted"}], "no POST handler ran"


def test_a_get_on_either_research_address_does_nothing(rig, monkeypatch):
    rig.trip_handlers(monkeypatch)
    raw, files = _raw(rig), rig.files()
    for side in SIDES:
        for path in TWO:
            status, answer = rig.get(side + path + "?index=0")
            assert status == 404 and answer == {"error": "not found"}, (side, path, status, answer)
    assert _raw(rig) == raw and _changed(files, rig.files()) == set() and rig.hits == [] and rig.live_clients() == []
