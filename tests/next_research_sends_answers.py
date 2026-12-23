"""The answers of AI research's two sends and two tool reads (stage 9b, part 2, task 3), built by the engine's own code from invented input. `build(root)` returns the
contents of the fixture file `research-sends.json`; tests/test_next_research.py compares it with the saved file, so the fixture cannot drift from the code.

Every answer here is ONE request through the real server handler (`ui.make_server`) on 127.0.0.1 of a real `App` over a temp state folder: the status and the JSON are what
the page would get. The world is the practice builder's own (`tests/next_practice_answers.World`: a local practice account, invented prices and bars, invented company names,
hand-set clocks, counted order ids). The recommendations are stored by the engine's own `State.record_recommendation` (the time of each is passed in, so a rebuild is
identical) and one is dismissed by `State.dismiss_recommendation`, as the agent's tool and the dashboard would have stored them. A refusal is stored as
`{"__error": {"status", "message"}}`.

The dismiss, the restore and the two reads are sent to the Live address, as the new shell sends them. The Live app of this world has no Groww key and real orders off, so
its account is the practice account: the size answers are the engine's real answers, sized on that account. Nothing here touches the network or Groww: the real
`GrowwBroker`, every broker and notifier the engine could build and every connection that leaves this machine are trip-wires. Every name is invented: SAMPLE-A to SAMPLE-H."""

from __future__ import annotations

import json
import types
from pathlib import Path
from typing import Any
from unittest import mock

from trading_agent import broker as broker_mod
from trading_agent import practice_limits as limits_mod
from trading_agent import runner
from trading_agent import ui as ui_mod
from trading_agent.state import State
from tests.next_practice_answers import NOW, World, _Ids, _shape
from tests.next_settings_answers import assert_no_trips, boom, guarded

STATE_KEEP = ("now", "page", "halt", "live_orders", "settings", "account", "recommendations")
SETTINGS_KEEP = ("market", "currency", "broker", "mode", "auto_trade", "real_orders_persisted", "auto_trade_persisted")
UNKNOWN = "SAMPLE-Z"    # a stock code the invented price table does not hold: only ever sent, never stored as a symbol
PRICEY = "SAMPLE-C"     # its price is raised above the most the engine will put in one stock, so the engine sizes no shares
NO_PRICE = "SAMPLE-H"   # its price is set to nothing, so the engine will not size and says why

# The recommendations the agent's own tool would have stored (agent.py send_recommendation), oldest first, with the time each was made. A buy and a sell with a suggested
# amount, a buy and a sell without one (the tool stores 0.0), a buy with an amount that the owner dismissed and a watch note. (The engine's general note, on PORTFOLIO, is in
# research.json.)
RECS: list[dict[str, Any]] = [
    {"at": "2026-12-01T04:00:00+00:00", "action": "buy", "ticker": "SAMPLE-A", "headline": "Sample Investor One bought SAMPLE-A", "rationale": "An invented reason.",
     "confidence": "high", "suggested_notional_usd": 25000.0, "currency": "INR", "investor": "Sample Investor One"},
    {"at": "2026-12-02T04:00:00+00:00", "action": "sell", "ticker": "SAMPLE-D", "headline": "Sample Investor Two sold SAMPLE-D", "rationale": "An invented reason.",
     "confidence": "medium", "suggested_notional_usd": 15000.0, "currency": "INR", "investor": "Sample Investor Two"},
    {"at": "2026-12-03T04:00:00+00:00", "action": "buy", "ticker": "SAMPLE-B", "headline": "Sample Investor One bought SAMPLE-B", "rationale": "An invented reason. No size was suggested.",
     "confidence": "low", "suggested_notional_usd": 0.0, "currency": "INR", "investor": "Sample Investor One"},
    {"at": "2026-12-04T04:00:00+00:00", "action": "sell", "ticker": "SAMPLE-A", "headline": "Sample Investor Two sold SAMPLE-A", "rationale": "An invented reason. No size was suggested.",
     "confidence": "low", "suggested_notional_usd": 0.0, "currency": "INR", "investor": "Sample Investor Two"},
    {"at": "2026-12-05T04:00:00+00:00", "action": "buy", "ticker": "SAMPLE-E", "headline": "Sample Investor Two bought SAMPLE-E", "rationale": "An invented reason. Dismissed by the owner.",
     "confidence": "medium", "suggested_notional_usd": 30000.0, "currency": "INR", "investor": "Sample Investor Two"},
    {"at": "2026-12-08T04:00:00+00:00", "action": "watch", "ticker": "SAMPLE-F", "headline": "SAMPLE-F is worth watching", "rationale": "An invented reason. Nothing to do yet.",
     "confidence": "low", "suggested_notional_usd": 0.0, "currency": "INR", "investor": ""},
]
DISMISSED = 4    # SAMPLE-E's buy was dismissed before the page was opened
TO_DISMISS = 1   # SAMPLE-D's sell: dismissed and restored by the requests below
FAR = 99         # no recommendation has this number


def _write_state(sd: Path) -> None:
    st = State(sd / "state.json")
    for r in RECS:
        st.record_recommendation(dict(r))
    st.dismiss_recommendation(DISMISSED)
    st.save(fresh_keys=())


def _state(w: World) -> dict[str, Any]:
    status, snap = w.request("GET", "/api/state")
    assert status == 200 and snap["page"] == "live", (status, snap.get("page"))
    out = {k: snap[k] for k in STATE_KEEP}
    out["settings"] = {k: snap["settings"][k] for k in SETTINGS_KEEP}
    return out


def _answers(root: Path) -> dict[str, Any]:
    a: dict[str, Any] = {}
    w = World(root, "sends")
    try:
        w.at(NOW)
        _write_state(w.sd)

        def post(path: str, body: dict[str, Any]) -> Any:
            return _shape(*w.request("POST", path, body))

        def get(path: str) -> Any:
            return _shape(*w.request("GET", path))

        a["state"] = _state(w)
        # the hiding of one recommendation and its undo, each on the Live address, and the list read again after each
        a["dismiss_ok"] = post("/api/dismiss", {"index": TO_DISMISS})
        a["state_dismissed"] = _state(w)
        a["dismiss_again"] = post("/api/dismiss", {"index": TO_DISMISS})          # already dismissed: the engine sets the mark again and says ok
        a["restore_ok"] = post("/api/restore", {"index": TO_DISMISS})
        a["state_restored"] = _state(w)
        a["restore_not_dismissed"] = post("/api/restore", {"index": TO_DISMISS})  # nothing to undo: the engine says not ok
        a["dismiss_bad_index"] = post("/api/dismiss", {"index": FAR})
        a["restore_bad_index"] = post("/api/restore", {"index": FAR})
        a["dismiss_no_index"] = post("/api/dismiss", {})
        assert a["state_restored"] == a["state"], "a dismiss and its restore leave the list as it was"
        # the position size, on the Live address: a result; no shares (the price is above the most the engine puts in one stock); will not size (no price); a stock it does not know
        a["size_ok"] = get("/api/size?ticker=SAMPLE-A")
        w.prices.table[PRICEY] = 60000.0
        a["size_zero"] = get("/api/size?ticker=" + PRICEY)
        w.prices.table[NO_PRICE] = 0.0
        a["size_will_not"] = get("/api/size?ticker=" + NO_PRICE)
        a["size_unknown"] = get("/api/size?ticker=" + UNKNOWN)
        a["size_no_ticker"] = get("/api/size")
        # the trade cost
        a["costs_ok"] = get("/api/costs?amount=25000")
        a["costs_small"] = get("/api/costs?amount=500")
        a["costs_zero"] = get("/api/costs?amount=0")
        a["costs_not_a_number"] = get("/api/costs?amount=abc")
    finally:
        w.close()
    return a


def build(root: Path) -> dict[str, Any]:
    """The contents of `research-sends.json`, built under the empty directory `root`."""
    import trading_agent.groww as groww
    ids = _Ids()
    fake_uuid = types.SimpleNamespace(uuid4=ids.uuid4)
    with guarded(), mock.patch.object(broker_mod, "uuid", fake_uuid), mock.patch.object(limits_mod, "uuid", fake_uuid), \
            mock.patch.object(groww, "GrowwBroker", boom("groww.GrowwBroker")), mock.patch.object(runner, "make_broker", boom("runner.make_broker")), \
            mock.patch.object(ui_mod, "make_broker", boom("ui.make_broker")):
        answers = _answers(Path(root))
    assert_no_trips()
    return json.loads(json.dumps(answers))


if __name__ == "__main__":   # python -m tests.next_research_sends_answers: rebuild the fixture file (only when the engine's words or shapes changed on purpose)
    import tempfile
    out = Path(__file__).parent / "fixtures" / "next" / "research-sends.json"
    with tempfile.TemporaryDirectory() as tmp:
        out.write_text(json.dumps(build(Path(tmp)), indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
        print("wrote", out.name)
