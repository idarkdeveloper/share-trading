"""The Deals and orders page's approval answers, built by the engine's own code from invented input. `build(state_dir)` returns the
fixture file's contents; tests/test_next_deals.py compares them with the saved `tests/fixtures/next/deals-approvals.json`, so a
fixture cannot drift from the code. Offers are made, reviewed, approved and rejected by `live_offers.Approvals` with fake outside
dependencies (a price table, a cash figure, a place function, a clock set by hand) and read back through `live_approval`'s own API
functions (`api_state`, `api_review`, `api_approve`, `api_reject`). Nothing here touches the network or Groww, and no broker named
"groww" is ever built: the real `build_deps` is never called. Every name is invented: SAMPLE-A to SAMPLE-E.

The clock is 2026-12-15 10:30 IST (a Tuesday, the market open); the offers' ids are fixed so a rebuild gives the same file."""

from __future__ import annotations

import dataclasses
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator
from unittest import mock

from trading_agent import killswitch, paper_gate
from trading_agent import live_approval as la
from trading_agent import live_offers as lo
from trading_agent.broker import LocalPaperBroker
from trading_agent.config import Settings
from trading_agent.live_offers import Approvals, Deps
from trading_agent.timezones import IST
from trading_agent.ui import App

NOW = datetime(2026, 12, 15, 10, 30, tzinfo=IST)
PRICES = {"SAMPLE-A": 250.0, "SAMPLE-B": 100.0, "SAMPLE-C": 400.0, "SAMPLE-D": 150.0, "SAMPLE-E": 75.0}
# ids the engine would draw at random (12 hex characters, the code is the first four in capitals), fixed here
IDS = {"dry": ["7c4d1e90a2b3", "9e10f4b7c5d6", "b5c6a7d8e9f0", "0f3a9c27d1b8", "d2e8c0a6b4f1", "a1b2c3d4e5f6", "e7f8091a2b3c"],
       "live": ["3b9a0c71e2d4", "c8d7e6f5a4b3"],
       "gone": ["5a6b7c8d9e0f"], "twice": ["1f2e3d4c5b6a"], "unrev": ["2c3d4e5f6a7b"], "done": ["4e5f6a7b8c9d"], "slow": ["6a7b8c9d0e1f"]}


class World:
    """The outside world by hand: a clock, prices, cash, and a place function that can fail or be held."""

    def __init__(self, now: datetime = NOW, mode: str = "dry") -> None:
        self.now = now
        self.mode = mode
        self.prices = dict(PRICES)
        self.cash = 100_000.0
        self.fail: set[str] = set()          # symbols whose place raises
        self.open_orders = False             # place answers an order that is not filled yet
        self.gate = threading.Event()        # lets a check hold the order inside place()
        self.gate.set()

    def deps(self) -> Deps:
        def place(offer: dict[str, Any], qty: int, ref: str) -> dict[str, Any]:
            self.gate.wait(5)
            if offer["symbol"] in self.fail:
                raise RuntimeError("the practice account refused the order (invented)")
            px = self.prices[offer["symbol"]]
            if self.open_orders:
                return {"status": "open", "groww_order_id": f"GSAMPLE{ref[:4]}", "order_reference_id": f"AP-{ref.upper()}",
                        "filled_quantity": 0, "limit_price": px, "qty": qty}
            return {"status": "filled", "groww_order_id": f"GSAMPLE{ref[:4]}", "order_reference_id": f"AP-{ref.upper()}",
                    "filled_quantity": qty, "average_fill_price": px, "qty": qty}
        return Deps(now=lambda: self.now, price=lambda s: self.prices.get(s, 0.0), cash=lambda: self.cash, sellable=lambda s: 10 ** 9,
                    buy_block=lambda s: None, halted=lambda: None, market_open=lambda n: True, place=place,
                    record=lambda o, order: None, send=lambda html: None, status=None)


@contextmanager
def _ids(which: str) -> Iterator[None]:
    """The engine's `secrets.token_hex(6)` answers the next id of the list."""
    it = iter(IDS[which])
    with mock.patch.object(lo.secrets, "token_hex", lambda n=6: next(it)):
        yield


def _settings(root: Path, **kw: Any) -> Settings:
    root.mkdir(parents=True, exist_ok=True)
    base = Settings(anthropic_api_key="test", claude_model="m", market="in", data_source="nse", broker="local", quiver_api_key="qk",
                    groww_access_token=None, groww_api_key=None, groww_api_secret=None, groww_totp_secret=None, groww_live_orders=False,
                    groww_exchange="NSE", alpaca_key_id=None, alpaca_secret=None, alpaca_base_url="https://paper-api.alpaca.markets",
                    watch_investor="Sample Investor One", watch_source="deals", paper_starting_cash=80_000, auto_trade=False, resend_api_key=None,
                    notify_email_to=None, notify_email_from="x <a@b.c>", notify_webhook_url=None, state_dir=root)
    return dataclasses.replace(base, **kw)


def _rec(action: str, ticker: str, notional: float, headline: str, confidence: str = "medium") -> dict[str, Any]:
    return {"action": action, "ticker": ticker, "suggested_notional_usd": notional, "headline": headline, "confidence": confidence}


def _at(w: World, hh: int, mm: int) -> None:
    w.now = datetime(2026, 12, 15, hh, mm, tzinfo=IST)


def _ap(root: Path, w: World, **kw: Any) -> Approvals:
    return Approvals(root, w.deps(), mode=w.mode, **kw)


def _dry_book(root: Path) -> tuple[World, Approvals, Settings]:
    """A practice book that holds every state a practice offer has: pending (not reviewed), done, rejected, expired, failed."""
    w = World()
    ap = _ap(root, w, live_orders=False)
    s = _settings(root)
    with _ids("dry"):
        _at(w, 9, 50)
        ap.make_offer(_rec("buy", "SAMPLE-D", 3000, "Sample Investor One bought SAMPLE-D"))              # expires 10:20, left to expire
        _at(w, 10, 0)
        b = ap.make_offer(_rec("buy", "SAMPLE-B", 2000, "Sample Investor Two bought SAMPLE-B", "high"))
        la.api_review(s, b["id"], ap)
        la.api_approve(s, b["id"], ap)                                                                    # filled on the practice account
        _at(w, 10, 1)
        c = ap.make_offer(_rec("buy", "SAMPLE-C", 4000, "Sample Investor One bought SAMPLE-C", "low"))
        la.api_reject(s, c["id"], ap)
        _at(w, 10, 5)
        e = ap.make_offer(_rec("buy", "SAMPLE-E", 1500, "Sample Investor One bought SAMPLE-E"))
        la.api_review(s, e["id"], ap)
        w.fail.add("SAMPLE-E")
        la.api_approve(s, e["id"], ap)                                                                    # the practice place raised: failed
        w.fail.clear()
        _at(w, 10, 25)
        ap.expire()                                                                                       # SAMPLE-D runs out
        _at(w, 10, 26)
        ap.make_offer(_rec("buy", "SAMPLE-A", 3000, "Sample Investor One bought SAMPLE-A; you hold none"))   # pending, never reviewed
        _at(w, 10, 27)
        ap.make_offer(_rec("sell", "SAMPLE-B", 0, "Sample Investor Two sold part of SAMPLE-B"))          # held through offers
        _at(w, 10, 30)
    return w, ap, s


def _scorecard(root: Path) -> dict[str, Any]:
    return paper_gate.scorecard(root, NOW, equity_fn=lambda: 99_950.0, start_cash=100_000.0, refs={}, gate=None)


def _live_book(root: Path) -> tuple[World, Approvals, Settings]:
    w = World(mode="live")
    s = _settings(root, groww_live_orders=True)
    la.set_live_enabled(root, True, NOW, by="sample")
    ap = _ap(root, w, live_orders=True, ddpi_confirmed=True)
    with _ids("live"):
        _at(w, 10, 0)
        b = ap.make_offer(_rec("buy", "SAMPLE-B", 2000, "Sample Investor Two bought SAMPLE-B", "high"))
        la.api_review(s, b["id"], ap)
        w.open_orders = True
        la.api_approve(s, b["id"], ap)                                                                    # placed, not filled yet
        w.open_orders = False
        _at(w, 10, 20)
        ap.make_offer(_rec("buy", "SAMPLE-A", 3000, "Sample Investor One bought SAMPLE-A"))
        _at(w, 10, 30)
    return w, ap, s


def _one_offer(root: Path, which: str, symbol: str = "SAMPLE-A", notional: float = 3000) -> tuple[World, Approvals, Settings, dict[str, Any]]:
    w = World()
    ap = _ap(root, w, live_orders=False)
    with _ids(which):
        _at(w, 10, 20)
        o = ap.make_offer(_rec("buy", symbol, notional, "Sample Investor One bought " + symbol))
        _at(w, 10, 30)
    return w, ap, _settings(root), o


def _demo_refusal(root: Path) -> dict[str, Any]:
    app = App(_settings(root, live_approval=True), broker=LocalPaperBroker(root / "pb.json", starting_cash=1000, price_fn=lambda x: 1.0), dotenv=None)
    app.demo_trades = []   # the Demo page
    try:
        app.approvals("state")
    except PermissionError as e:
        return {"__error": {"status": 403, "message": str(e)}}
    raise AssertionError("the Demo page answered an approvals read")


def _refused(call: Any) -> dict[str, Any]:
    try:
        call()
    except ValueError as e:
        return {"__error": {"status": 400, "message": str(e)}}
    raise AssertionError("the engine did not refuse")


def _stopped(root: Path) -> tuple[Settings, dict[str, Any]]:
    """A stop engaged with fakes (the live-order flag off: nothing at Groww is touched), as tests/test_killswitch.py does."""
    s = _settings(root)
    killswitch.engage(s, by="sample", now=NOW - timedelta(minutes=5))
    return s, {**killswitch.status(root), "text": killswitch.reason(root)}


def _state(halt: dict[str, Any] | None, connections: dict[str, Any]) -> dict[str, Any]:
    return {"now": NOW.astimezone(timezone.utc).isoformat(timespec="seconds"), "page": "live", "halt": halt,
            "settings": {"auto_trade": False, "real_orders_persisted": False, "auto_trade_persisted": False}, "connections": connections}


CONNECTIONS = {"claude": True, "groww": False, "groww_credentials": False, "groww_live_orders": False, "groww_gtt_active": False, "data": "nse", "prices": "yahoo"}


def build(root: Path) -> dict[str, dict[str, Any]]:
    """{"deals-approvals": {...}}: the fixture file's contents, built under the empty directory `root`."""
    out: dict[str, Any] = {}
    out["off"] = la.api_state(_settings(root / "off"))
    out["demo"] = _demo_refusal(root / "demo")

    w, ap, s = _dry_book(root / "dry")
    dry = la.api_state(s, ap)
    dry["scorecard"] = _scorecard(root / "dry")            # api_state leaves it null when approvals= is passed (live_approval.py:225)
    out["dry"] = dry
    first = dry["open"][0]["id"]

    s_auto = dataclasses.replace(s, auto_trade=True)
    ap_auto = Approvals(root / "dry", w.deps(), mode="dry", live_orders=False, auto_trade=True)
    out["auto"] = {**la.api_state(s_auto, ap_auto), "scorecard": dry["scorecard"]}

    out["review_ok"] = la.api_review(s, first, ap)
    w.prices["SAMPLE-A"] = 255.0                             # the price moved 2 percent since the offer
    out["review_blocked"] = la.api_review(s, first, ap)
    w.prices["SAMPLE-A"] = 250.0
    out["review_auto"] = la.api_review(s_auto, first, ap_auto)
    rejected = next(o["id"] for o in dry["recent"] if o["status"] == "rejected")
    out["review_gone"] = la.api_review(s, rejected, ap)

    wl, apl, sl = _live_book(root / "live")
    live = la.api_state(sl, apl)
    out["live"] = live
    out["review_live_ok"] = la.api_review(sl, live["open"][0]["id"], apl)

    w2, ap2, s2, o2 = _one_offer(root / "done", "done")
    la.api_review(s2, o2["id"], ap2)
    out["approve_done"] = la.api_approve(s2, o2["id"], ap2)

    w3, ap3, s3, o3 = _one_offer(root / "slow", "slow")
    la.api_review(s3, o3["id"], ap3)
    w3.gate.clear()                                          # the practice place is held, so the answer is "started"
    out["approve_started"] = la.api_approve(s3, o3["id"], ap3, wait=0.05)
    w3.gate.set()
    for _ in range(200):                                     # let the held order finish before the directory is read again
        if ap3.book.get(o3["id"])["status"] != "executing":
            break
        time.sleep(0.02)

    w4, ap4, s4, o4 = _one_offer(root / "unrev", "unrev")
    out["approve_unreviewed"] = _refused(lambda: la.api_approve(s4, o4["id"], ap4, wait=2.0))

    w5, ap5, s5, o5 = _one_offer(root / "twice", "twice")
    la.api_reject(s5, o5["id"], ap5)
    out["reject_twice"] = _refused(lambda: la.api_reject(s5, o5["id"], ap5))

    s6, halt = _stopped(root / "halt")
    out["approve_halted"] = {"__error": {"status": 403, "message": killswitch.reason(root / "halt", "use /api/approvals/approve")}}
    out["state_halted"] = _state(halt, CONNECTIONS)
    out["state_live"] = _state(None, CONNECTIONS)

    s_raise = dataclasses.replace(s, live_approval=True)     # the owner asked on the current dashboard for a bigger budget: it takes effect in 10 minutes
    la.api_budget(s_raise, 150_000, "RAISE", NOW)
    out["dry_raise"] = {**la.api_state(s, ap), "scorecard": dry["scorecard"]}
    return {"deals-approvals": out}
