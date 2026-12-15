"""The AI research page's answers (recommendations, track record, recent runs), built by the engine's own code from invented input.
`build(root)` returns the fixture file's contents; tests/test_next_research.py compares them with the saved
`tests/fixtures/next/research.json`, so a fixture cannot drift from the code.

What is built, and by what:
  - `state`: `App.snapshot()` itself over a state file written by `State.record_recommendation`, `State.dismiss_recommendation`,
    `State.record_run` and `State.mark_seen` (the clock of each record is passed in, so a rebuild is identical), with the followed
    investors' deals supplied through `App.deals` as `DisclosedTrade` objects. Only the keys the page reads are kept.
  - `approvals`: `App.approvals("state")` with approvals switched off, which answers `{"on": false}`.
  - `scorecard`: `scorecard.score_recommendations` over those same stored recommendations, with the cost model and the benchmark rule
    `App.scorecard` uses, a fake price source of invented bars, and fake index membership. Nothing touches the network or a broker, and
    no broker named "groww" is ever built.
Every name is invented: SAMPLE-A to SAMPLE-F, "Sample Investor One"."""

from __future__ import annotations

import dataclasses
import math
from types import SimpleNamespace
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from unittest import mock

from trading_agent import ui as ui_mod
from trading_agent.agent import PRICES_PER_MTOK, Usage
from trading_agent.broker import LocalPaperBroker
from trading_agent.config import Settings
from trading_agent.costs import cost_model_for
from trading_agent.quiver import DisclosedTrade
from trading_agent.scorecard import score_recommendations
from trading_agent.state import State
from trading_agent.ui import App

NOW = datetime(2026, 12, 15, 10, 30, tzinfo=timezone(timedelta(hours=5, minutes=30)))   # 15 Dec 2026, 10:30 IST
MODEL = "sample-model"                       # priced for this fixture through the engine's own price table (see _runs)
MODEL_B = "sample-model-b <i>unpriced</i>"   # not in the table, so the engine's cost for it is None; markup in an engine-written text
KEEP = ("now", "page", "settings", "connections", "halt", "deals", "recommendations", "runs")
SETTINGS_KEEP = ("market", "currency", "watch_investor", "investors", "auto_trade", "real_orders_persisted", "auto_trade_persisted")
MARKUP = "<img src=x onerror=alert(1)> Sample reason with <b>markup</b> & a quote \" and an apostrophe '."

# ---- the recommendations the agent's own tool would have stored (agent.py send_recommendation), with the time each was made --------
RECS: list[dict[str, Any]] = [
    {"at": "2026-09-01T04:00:00+00:00", "action": "buy", "ticker": "SAMPLE-A", "headline": "Sample Investor One bought SAMPLE-A; you hold none",
     "rationale": "An invented reason. The deal is large against the usual size, the price is above its 200-day average and the sector is steady. The risk is a broad fall.",
     "confidence": "high", "suggested_notional_usd": 25000.0, "currency": "INR", "investor": "Sample Investor One"},
    {"at": "2026-09-03T04:00:00+00:00", "action": "sell", "ticker": "SAMPLE-C", "headline": "Sample Investor Two sold SAMPLE-C; you hold some",
     "rationale": "An invented reason. The seller has cut the position twice this quarter.", "confidence": "medium", "suggested_notional_usd": 15000.0,
     "currency": "INR", "investor": "Sample Investor Two"},
    {"at": "2026-09-04T04:00:00+00:00", "action": "watch", "ticker": "SAMPLE-D", "headline": "SAMPLE-D is worth watching",
     "rationale": "An invented reason. Nothing to do yet.", "confidence": "low", "suggested_notional_usd": 0.0, "currency": "INR", "investor": ""},
    {"at": "2026-09-05T04:00:00+00:00", "action": "hold", "ticker": "SAMPLE-A", "headline": "Keep SAMPLE-A",
     "rationale": "An invented reason. The thesis has not changed.", "confidence": "medium", "suggested_notional_usd": 0.0, "currency": "INR", "investor": ""},
    {"at": "2026-09-10T04:00:00+00:00", "action": "buy", "ticker": "SAMPLE-F", "headline": "Sample Investor One bought SAMPLE-F",
     "rationale": "An invented reason. Its price history cannot be read, so it cannot be scored.", "confidence": "low", "suggested_notional_usd": 10000.0,
     "currency": "INR", "investor": "Sample Investor One"},
    {"at": "2026-11-10T04:00:00+00:00", "action": "buy", "ticker": "SAMPLE-B", "headline": "Sample Investor One bought SAMPLE-B",
     "rationale": "An invented reason. A small buy, kept small on purpose.", "confidence": "medium", "suggested_notional_usd": 20000.0,
     "currency": "INR", "investor": "Sample Investor One"},
    {"at": "2026-12-10T04:00:00+00:00", "action": "buy", "ticker": "SAMPLE-E", "headline": "Sample Investor Two bought SAMPLE-E <b>today</b>",
     "rationale": MARKUP, "confidence": "medium", "suggested_notional_usd": 30000.0, "currency": "INR", "investor": "Sample Investor Two"},
    {"at": "2026-12-12T04:00:00+00:00", "action": "watch", "ticker": "PORTFOLIO", "headline": "A general note on the whole portfolio",
     "rationale": "An invented general note: the book is concentrated in two names.", "confidence": "medium", "suggested_notional_usd": 0.0, "currency": "INR", "investor": ""},
    {"at": "2026-12-14T04:00:00+00:00", "action": "sell", "ticker": "SAMPLE-C", "headline": "Sample Investor Two sold more SAMPLE-C",
     "rationale": "An invented reason. Made after the last price bar, so no trading day follows it yet.", "confidence": "medium", "suggested_notional_usd": 12000.0,
     "currency": "INR", "investor": "Sample Investor Two"},
]
DISMISSED = 2   # SAMPLE-D's watch note was dismissed by the owner

# ---- runs, oldest first, as the runner's own record_run calls store them; usage is what agent.Usage computes ---------------------------
def _usage(model: str, scale: int) -> dict[str, Any]:
    u = Usage()
    for _ in range(3):
        u.add(model, SimpleNamespace(input_tokens=7000 * scale, output_tokens=600 * scale, cache_read_input_tokens=3000 * scale, cache_creation_input_tokens=400 * scale))
    return u.to_dict()


def _runs() -> list[dict[str, Any]]:
    with mock.patch.dict(PRICES_PER_MTOK, {MODEL: (2.0, 10.0, 0.2)}):   # an invented price for an invented model, through the engine's own cost code
        priced, big, unpriced = _usage(MODEL, 1), _usage(MODEL, 4), _usage(MODEL_B, 1)
    return [
        {"at": "2026-12-14T03:30:00+00:00", "new_trades": 3, "baseline": True},
        *({"at": f"2026-12-14T0{4 + i}:30:00+00:00", "new_trades": 0, "skipped": True} for i in range(5)),
        {"at": "2026-12-14T09:30:00+00:00", "new_trades": 2, "dry_run": True},
        {"at": "2026-12-14T10:30:00+00:00", "new_trades": 2, "recommendations": 2, "orders": 0, "model": MODEL, "refusal": False, "fallback_used": False,
         "stop": "end_turn", "usage": priced},
        {"at": "2026-12-14T11:30:00+00:00", "new_trades": 1, "recommendations": 0, "orders": 1, "model": MODEL_B, "refusal": True, "fallback_used": True,
         "stop": "refusal", "usage": unpriced},
        {"at": "2026-12-15T02:30:00+00:00", "new_trades": 1, "recommendations": 1, "orders": 0, "model": MODEL, "refusal": False, "fallback_used": False,
         "stop": "step_limit", "usage": big},
        {"at": "2026-12-15T03:30:00+00:00", "new_trades": 0, "skipped": True},
        {"at": "2026-12-15T04:30:00+00:00", "new_trades": 1, "recommendations": 1, "orders": 0, "model": MODEL, "refusal": False, "fallback_used": False,
         "stop": "max_tokens", "usage": priced},
    ]


# ---- deals the followed investors made ---------------------------------------------------------------------------------------------
DEALS: list[DisclosedTrade] = [
    DisclosedTrade("bulk", "Sample Investor One", "SAMPLE-A", "Purchase", "2026-12-12", "2026-12-12", "1000 sh @ ₹100", {}, "NSE"),
    DisclosedTrade("insider", "Sample Investor Two", "SAMPLE-E", "Sale", "2026-12-12", "2026-12-13", "500 sh (₹25000)", {}, "NSE"),
    DisclosedTrade("bulk", "Sample Investor One", "SAMPLE-A", "Purchase", "2026-11-20", "2026-11-20", "400 sh @ ₹98", {}, "NSE"),
    DisclosedTrade("bulk", "Sample Investor One", "SAMPLE-A", "Purchase", "2026-08-28", "2026-08-29", "800 sh @ ₹95 <i>big</i>", {}, "NSE"),   # before the first SAMPLE-A call
]


# ---- fake outside world --------------------------------------------------------------------------------------------------------------
def _bars(start: str, days: int, daily: float, phase: float = 0.0, base: float = 100.0) -> list[dict[str, Any]]:
    d0 = date.fromisoformat(start)
    px = [round(base * (1 + daily) ** i * (1 + 0.008 * math.sin(1.9 * i + phase)), 4) for i in range(days)]   # a steady drift with a daily wobble, as a real price has
    return [{"date": (d0 + timedelta(days=i)).isoformat(), "close": p, "adj_close": p, "volume": 1000} for i, p in enumerate(px)]


class _Prices:
    """Invented price bars to 14 Dec 2026. SAMPLE-A runs far ahead of its fund, SAMPLE-B a hair ahead (less than the round-trip cost),
    SAMPLE-C behind it; SAMPLE-F's history cannot be read."""
    DAILY = {"NIFTYBEES": 0.0005, "MID150BEES": 0.0004, "SAMPLE-A": 0.0030, "SAMPLE-B": 0.00060, "SAMPLE-C": 0.0001, "SAMPLE-D": 0.0006, "SAMPLE-E": 0.0007}

    def history(self, sym: str, rng: str) -> list[dict[str, Any]]:
        if sym == "SAMPLE-F":
            raise RuntimeError("no price history (invented) <script>x</script>")
        return _bars("2026-07-01", 167, self.DAILY[sym], phase=len(sym) + ord(sym[-1]) % 7)


class _Membership:
    def __init__(self, members: set[str]) -> None:
        self._m, self.known_since, self.warnings = members, "2000-01-01", []

    def members_on(self, day: str) -> set[str]:
        return self._m


def _memberships() -> dict[str, Any]:
    large = {"SAMPLE-A", "SAMPLE-B", "SAMPLE-C", "SAMPLE-E", "SAMPLE-F"}
    return {"NIFTY50": _Membership(large), "NIFTY100": _Membership(large), "NIFTYMIDCAP150": _Membership({"SAMPLE-D"}), "NIFTYSMALLCAP250": _Membership(set())}


def _settings(root: Path) -> Settings:
    root.mkdir(parents=True, exist_ok=True)
    base = Settings(anthropic_api_key="test", claude_model="m", market="in", data_source="nse", broker="local", quiver_api_key="qk",
                    groww_access_token=None, groww_api_key=None, groww_api_secret=None, groww_totp_secret=None, groww_live_orders=False,
                    groww_exchange="NSE", alpaca_key_id=None, alpaca_secret=None, alpaca_base_url="https://paper-api.alpaca.markets",
                    watch_investor="Sample Investor One", watch_source="deals", paper_starting_cash=80_000, auto_trade=False, resend_api_key=None,
                    notify_email_to=None, notify_email_from="x <a@b.c>", notify_webhook_url=None, state_dir=root)
    return dataclasses.replace(base, watch_investors=["Sample Investor One", "Sample Investor Two"])


def _write_state(root: Path, recs: list[dict[str, Any]], runs: list[dict[str, Any]], seen: list[DisclosedTrade]) -> None:
    st = State(root / "state.json")
    for r in recs:
        st.record_recommendation(dict(r))
    if recs:
        st.dismiss_recommendation(DISMISSED)
    for r in runs:
        st.record_run(dict(r))
    st.mark_seen(seen)
    st.save(fresh_keys=())


def _snapshot(root: Path, recs: list[dict[str, Any]], runs: list[dict[str, Any]], deals: list[DisclosedTrade], seen: list[DisclosedTrade]) -> dict[str, Any]:
    s = _settings(root)
    _write_state(root, recs, runs, seen)
    app = App(s, broker=LocalPaperBroker(root / "pb.json", starting_cash=1000, price_fn=lambda x: 1.0), dotenv=None)
    app.demo_trades = None   # the Live page
    with mock.patch.object(App, "deals", lambda self: list(deals)), mock.patch.object(App, "holidays", None), \
            mock.patch.object(ui_mod, "_now", lambda: NOW.astimezone(timezone.utc).isoformat(timespec="seconds")):
        snap = app.snapshot()
    out = {k: snap[k] for k in KEEP}
    out["settings"] = {k: snap["settings"][k] for k in SETTINGS_KEEP}
    return out


def _scorecard(root: Path, recs: list[dict[str, Any]]) -> dict[str, Any]:
    _write_state(root, recs, [], [])
    stored = State(root / "state.json").data.get("recommendations", [])
    cm = cost_model_for("in")   # the same two lines App.scorecard has
    return score_recommendations(stored, _Prices(), benchmark="^NSEI", cost_model=cm if hasattr(cm, "round_trip") else None, memberships=_memberships() if stored else None)


def _approvals_off(root: Path) -> dict[str, Any]:
    app = App(_settings(root), broker=LocalPaperBroker(root / "pb.json", starting_cash=1000, price_fn=lambda x: 1.0), dotenv=None)
    app.demo_trades = None
    return app.approvals("state")


def build(root: Path) -> dict[str, Any]:
    root = Path(root)
    out: dict[str, Any] = {}
    out["state"] = _snapshot(root / "state", RECS, _runs(), DEALS, DEALS[1:2])
    out["state_empty"] = _snapshot(root / "state_empty", [], [], [], [])
    out["approvals"] = _approvals_off(root / "approvals")
    out["scorecard"] = _scorecard(root / "scorecard", RECS)
    out["scorecard_empty"] = _scorecard(root / "scorecard_empty", [])
    return {"research": out}
