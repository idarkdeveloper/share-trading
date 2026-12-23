"""The practice side's answers (stage 9b, part 1, task 4), built by the engine's own code from invented input. `build(root)` returns the contents of the two fixture files,
`practice-state.json` and `practice-answers.json`; tests/test_next_practice.py compares them with the saved files, so a fixture cannot drift from the code.

Every answer here is ONE request through the real server handler (`ui.make_server`) on 127.0.0.1, sent to the practice address (`/demo/api/...`) of a real `App` whose practice
account is a `LocalPaperBroker` on a temp folder: the status and the JSON are what the page would get. A refusal is stored as `{"__error": {"status", "message", ...}}` with
the extra fields the engine sends beside `error` (`filter_warning`, `needs_confirm`, `copied_on`). What is invented: the prices (a table changed by hand), the price bars, the
company names, the buy-filter and price-band lists (written with the engine's own `BandBook.save` and `FilterBook.store`), and the Groww holdings read (the engine's own
`runner._assemble` over invented rows, in place of `read_groww_portfolio`). The practice stop sale and the limit fill are made by the engine's own checker
(`stops.PracticeStopChecker.check_once`), called once by hand, never started as a thread.

Nothing here touches the network or Groww: the settings name the local broker and hold no Groww key, the real `GrowwBroker` and the real holdings read are trip-wires, and
the build runs inside the settings builder's guard (no connection or name look-up leaves this machine). Every name is invented: SAMPLE-A to SAMPLE-H.

The clocks are set by hand: the account opens on 10 Jun 2025, most orders are placed on Mon 14 Dec 2026, and the answers are read on Tue 15 Dec 2026 (the market open);
the ids the engine would draw at random are counted from a fixed start, so a rebuild gives the same file."""

from __future__ import annotations

import contextlib
import dataclasses
import http.client
import json
import threading
import types
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from unittest import mock

from trading_agent import bands as bands_mod
from trading_agent import broker as broker_mod
from trading_agent import indian_filters as filters_mod
from trading_agent import practice_limits as limits_mod
from trading_agent import runner
from trading_agent import state as state_mod
from trading_agent import ui as ui_mod
from trading_agent.broker import LocalPaperBroker
from trading_agent.costs import cost_model_for
from trading_agent.instruments import CompanyNames
from trading_agent.momentum import MomentumScreen
from trading_agent.stops import PracticeStopChecker
from trading_agent.timezones import IST
from trading_agent.ui import App, make_server
from tests.next_research_answers import _settings
from tests.next_settings_answers import assert_no_trips, boom, guarded

OPENED = datetime(2025, 6, 10, 10, 0, tzinfo=IST)     # the practice account opens, and its oldest position is bought (more than a year before NOW)
MONDAY = datetime(2026, 12, 14, 10, 0, tzinfo=IST)    # most of the orders are placed
NOW = datetime(2026, 12, 15, 11, 0, tzinfo=IST)       # Tuesday 15 Dec 2026, 11:00 IST: the market is open; every answer is read now
START_CASH = 100_000.0
NAMES = {f"SAMPLE-{c}": f"Sample Company {c}" for c in "ABCDEFGH"}
PRICES = {"SAMPLE-A": 250.0, "SAMPLE-B": 100.0, "SAMPLE-C": 400.0, "SAMPLE-D": 150.0, "SAMPLE-E": 75.0, "SAMPLE-F": 60.0, "SAMPLE-G": 80.0, "SAMPLE-H": 40.0}
FOREIGN = "SAMPLEUS.US"   # an invented code with the engine's own US suffix: only ever sent, never stored in a fixture
# The Groww holdings the copy reads (invented): two priced, one of them ticked "held more than a year" by the person, and one with no market price (skipped by the engine).
GROWW_ROWS = [{"symbol": "SAMPLE-E", "name": "Sample Company E", "exchange": "NSE", "kind": "equity", "qty": 8, "sellable_qty": 8, "avg_price": 70.0, "price": 75.0},
              {"symbol": "SAMPLE-F", "name": "Sample Company F", "exchange": "NSE", "kind": "equity", "qty": 12, "sellable_qty": 12, "avg_price": 65.0, "price": 60.0},
              {"symbol": "SAMPLE-H", "name": "Sample Company H", "exchange": "NSE", "kind": "equity", "qty": 3, "sellable_qty": 3, "avg_price": 45.0, "price": None}]
STATE_KEEP = ("now", "page", "halt", "live_orders", "settings", "connections", "account", "positions", "performance", "open_totals", "bands", "broker_error", "practice_tax", "copy_info",
              "limit_orders", "stop_sells", "stop_fills", "orders")
SETTINGS_KEEP = ("market", "currency", "broker", "mode", "auto_trade", "real_orders_persisted", "auto_trade_persisted", "paper_starting_cash", "demo")
LOOKUP_DROP = ("history", "momentum")   # a year of closes and the momentum figures: the look-up card's, not the order form's


def _utc(d: datetime) -> str:
    return d.astimezone(timezone.utc).isoformat(timespec="seconds")


class _Prices:
    """The free price source (Yahoo in the real app): the table above, changed by hand, and invented bars; nothing is downloaded."""

    def __init__(self) -> None:
        self.table = dict(PRICES)

    def __call__(self, symbol: str) -> float:
        return self.table[str(symbol).upper()]

    def latest_price(self, symbol: str) -> float:
        return self(symbol)

    def history(self, symbol: str, range_: str = "2y") -> list[dict[str, Any]]:
        p = PRICES.get(str(symbol).upper(), 100.0)
        d0 = datetime(2026, 2, 18)
        return [{"date": (d0 + timedelta(days=i)).date().isoformat(), "open": p - 1, "close": p - 3 + (i % 5), "adj_close": p - 3 + (i % 5), "high": p + 2, "low": p - 4,
                 "volume": 1000 + i} for i in range(300)]


class _Data:
    def trades_for_investor(self, investor: str, source: str, **kw: Any) -> list[Any]:
        return []


class _FixedDatetime(datetime):
    FIXED = NOW

    @classmethod
    def now(cls, tz: Any = None) -> Any:   # type: ignore[override]
        return cls.FIXED.astimezone(tz) if tz is not None else cls.FIXED.replace(tzinfo=None)


class _Ids:
    """`uuid.uuid4()` for the broker and the waiting-orders book: counted, so an order's id is the same at every build."""

    def __init__(self) -> None:
        self.n = 0x5A0000000000

    def uuid4(self) -> Any:
        self.n += 0x1F3A5C7E9
        return types.SimpleNamespace(hex=f"{self.n:032x}"[-12:] + "0" * 20)


def _names() -> CompanyNames:
    nm = CompanyNames(Path("/nonexistent-cache"))
    nm._nse, nm._groww, nm._face = dict(NAMES), {}, {}   # preloaded: the real resolve code over invented names, no network
    return nm


def _books(sd: Path) -> None:
    """The lists the engine's buy checks read, written by the engine's own stores: SAMPLE-H is in the 5% price band (a buy is refused outright), SAMPLE-G is under graded
    surveillance (a practice buy is held back with a question)."""
    day = NOW.replace(hour=9, minute=0)
    bands_mod.BandBook(sd).save({"SAMPLE-A": 20, "SAMPLE-G": 20, "SAMPLE-H": 5}, day.date())
    fb = filters_mod.FilterBook(sd, now_fn=lambda: NOW)
    fb.store("asm", {}, day.date(), day)
    fb.store("gsm", {"SAMPLE-G": "GSM Stage 2"}, day.date(), day)
    fb.store("results", {}, day.date(), day)
    fb.store("pledge", {}, day.date(), day)


class World:
    """One state folder, one armed-or-not `App` with its practice account, one hand-set clock, and the real handler serving it."""

    def __init__(self, root: Path, name: str) -> None:
        self.sd = root / name
        self.settings = dataclasses.replace(_settings(self.sd), paper_starting_cash=START_CASH)
        self.now = OPENED
        self.prices = _Prices()
        self.groww: dict[str, Any] = {"linked": False}    # what the holdings read answers (see `holdings`)
        _books(self.sd)
        with self.patched():
            pb = LocalPaperBroker(self.sd / "paper_broker.json", starting_cash=START_CASH, price_fn=self.prices, currency="INR", whole_shares=True,
                                  cost_model=cost_model_for("in"), now_fn=lambda: _utc(self.now))
        self.broker = pb
        self.app = App(self.settings, broker=pb, data=_Data(), dotenv=None, prices=self.prices)
        self.app.clock = lambda: self.now
        self.app.momentum = MomentumScreen(self.prices)
        self.app._names = _names()
        self.srv = make_server(self.app, "127.0.0.1", 0)
        self.port = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def close(self) -> None:
        self.srv.shutdown()
        self.srv.server_close()

    def at(self, when: datetime) -> None:
        self.now = when

    def holdings(self, rows: list[dict[str, Any]] | None = None, *, error: str | None = None) -> None:
        """What Groww "answers" from now on: these rows through the engine's own assembly, or a read that failed with `error`."""
        self.groww = {"linked": True, "error": error} if error else runner._assemble([dict(r) for r in (rows or [])], _utc(self.now))

    @contextlib.contextmanager
    def patched(self) -> Any:
        """The patches every request of this world runs under (the handler's threads see them: they are on the classes and the modules)."""
        with contextlib.ExitStack() as stack:
            _FixedDatetime.FIXED = self.now
            stack.enter_context(mock.patch.object(ui_mod, "_now", lambda: _utc(self.now)))
            stack.enter_context(mock.patch.object(broker_mod, "_utc_now", lambda: _utc(self.now)))
            stack.enter_context(mock.patch.object(state_mod, "datetime", _FixedDatetime))     # the practice curve's points carry the build clock
            stack.enter_context(mock.patch.object(ui_mod, "read_groww_portfolio", lambda settings, prices, stamp="", **k: dict(self.groww)))
            stack.enter_context(mock.patch.object(bands_mod, "book_for", lambda s: bands_mod.BandBook(Path(s.state_dir), now_fn=lambda: self.now)))
            stack.enter_context(mock.patch.object(filters_mod, "filters_for", lambda s, **k: filters_mod.FilterBook(Path(s.state_dir), now_fn=lambda: self.now)))
            stack.enter_context(mock.patch.object(App, "holidays", None))
            stack.enter_context(mock.patch.object(App, "deals", lambda self: []))
            stack.enter_context(mock.patch.object(ui_mod, "make_notifier", boom("ui.make_notifier")))
            yield

    # -- one request through the real handler -------------------------------------------------------------------------------------------
    def request(self, method: str, path: str, body: dict[str, Any] | None = None) -> tuple[int, Any]:
        with self.patched():
            c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=30)
            try:
                h = {"Origin": f"http://127.0.0.1:{self.port}", "Accept": "application/json"}
                data = None
                if method == "POST":
                    h["Content-Type"] = "application/json"
                    data = json.dumps(body if body is not None else {}).encode()
                c.request(method, path, body=data, headers=h)
                r = c.getresponse()
                return r.status, json.loads(r.read().decode("utf-8"))
            finally:
                c.close()

    def post(self, path: str, body: dict[str, Any] | None = None) -> Any:
        """The answer of a practice POST: its JSON when it was carried out, the `__error` form when it was refused."""
        return _shape(*self.request("POST", "/demo" + path, body))

    def ok(self, path: str, body: dict[str, Any] | None = None) -> Any:
        out = self.post(path, body)
        assert "__error" not in out, (path, body, out)
        return out

    def refused(self, path: str, body: dict[str, Any] | None, status: int) -> Any:
        out = self.post(path, body)
        assert out.get("__error", {}).get("status") == status, (path, body, out)
        return out

    def get(self, path: str) -> Any:
        return _shape(*self.request("GET", "/demo" + path))

    def state(self) -> dict[str, Any]:
        snap = self.get("/api/state")
        assert "__error" not in snap and snap["page"] == "demo", snap
        out = {k: snap[k] for k in STATE_KEEP}
        out["settings"] = {k: snap["settings"][k] for k in SETTINGS_KEEP}
        return out

    def check(self) -> list[dict[str, Any]]:
        """One pass of the engine's own practice checker (waiting limit orders first, then the stops), as its thread runs it each minute. Called by hand: no thread."""
        with self.patched():
            demo = self.app.demo
            checker = PracticeStopChecker(lambda: self.app.practice_broker, self.sd / "state.json", bars_fn=lambda sym: self.prices.history(sym, "1y"), holidays=None,
                                          now_fn=lambda: self.now, after_fill=demo._record_equity, enabled_fn=lambda: True, limits=demo.limit_book)
            return checker.check_once(self.now)

    def halt(self) -> None:
        """The kill switch's own file, written by hand (the real `killswitch.engage` is a trip-wire here)."""
        (self.sd / "HALT").write_text(json.dumps({"at": (self.now - timedelta(minutes=25)).isoformat(timespec="seconds"), "by": "dashboard", "cancel_gtt": False}),
                                      encoding="utf-8")


def _shape(status: int, body: Any) -> Any:
    if status == 200:
        return body
    extra = {k: v for k, v in body.items() if k != "error"}
    return {"__error": {"status": status, "message": body["error"], **extra}}


def _main(root: Path, ids: _Ids) -> tuple[dict[str, Any], dict[str, Any]]:
    """The practice account with something of everything: positions of each stop type, two copied from Groww, waiting orders in each state, a sale made by a stop, a
    practice sale with a tax estimate. Returns (the state, the answers collected on the way)."""
    a: dict[str, Any] = {}
    w = World(root, "main")
    try:
        # 10 Jun 2025: the oldest position, with a percent stop given at the buy
        a["order_filled_stop"] = w.ok("/api/order", {"symbol": "SAMPLE-D", "side": "buy", "notional": None, "qty": 20, "stop_type": "percent", "stop_value": 10})
        # Mon 14 Dec 2026
        w.at(MONDAY)
        a["order_filled"] = w.ok("/api/order", {"symbol": "SAMPLE-A", "side": "buy", "notional": None, "qty": 10})                      # no stop sent: it trails
        a["order_filled_amount"] = w.ok("/api/order", {"symbol": "SAMPLE-B", "side": "buy", "notional": 500, "qty": None})             # an amount: five whole shares
        w.ok("/api/order", {"symbol": "SAMPLE-C", "side": "buy", "notional": None, "qty": 4, "stop_type": "fixed", "stop_value": 380})
        w.ok("/api/order", {"symbol": "SAMPLE-B", "side": "buy", "notional": None, "qty": 3, "limit_price": 90, "validity": "day"})      # a day order: it runs out at the close
        # Tue 15 Dec 2026, 10:00: the market is open
        w.at(NOW.replace(hour=10, minute=0))
        a["stop_saved"] = w.ok("/api/stop", {"symbol": "SAMPLE-B", "type": "fixed", "value": 90})
        w.holdings(GROWW_ROWS)
        a["copy_ok"] = w.ok("/api/practice/copy-groww", {"confirm_again": False, "held_over_year": {"SAMPLE-F": True}})
        a["copy_needs_confirm"] = w.refused("/api/practice/copy-groww", {"confirm_again": False, "held_over_year": {}}, 409)
        a["order_waiting"] = w.ok("/api/order", {"symbol": "SAMPLE-A", "side": "buy", "notional": 5000, "qty": None, "limit_price": 240, "validity": "gtc",
                                                  "stop_type": "percent", "stop_value": 8})
        w.ok("/api/order", {"symbol": "SAMPLE-B", "side": "buy", "notional": None, "qty": 2, "limit_price": 98, "validity": "gtc"})     # the price reaches it below: filled
        cancel_me = w.ok("/api/order", {"symbol": "SAMPLE-A", "side": "sell", "notional": None, "qty": 5, "limit_price": 300, "validity": "day"})
        a["order_waiting_sell"] = cancel_me
        w.ok("/api/order", {"symbol": "SAMPLE-C", "side": "buy", "notional": 900000, "qty": None, "limit_price": 399, "validity": "gtc"})   # more than the cash: it keeps waiting, with the reason
        a["cancel_ok"] = w.ok("/api/order/cancel", {"id": cancel_me["order"]["id"]})
        a["cancel_twice"] = w.refused("/api/order/cancel", {"id": cancel_me["order"]["id"]}, 400)
        a["cancel_unknown"] = w.refused("/api/order/cancel", {"id": "ffffffffff"}, 400)
        # 10:05: SAMPLE-B falls to its limit and SAMPLE-C through its stop (SAMPLE-A and SAMPLE-D have risen); one pass of the checker fills the one and sells the other
        w.at(NOW.replace(hour=10, minute=5))
        w.prices.table.update({"SAMPLE-A": 300.0, "SAMPLE-B": 97.0, "SAMPLE-C": 375.0, "SAMPLE-D": 180.0})
        fills = w.check()
        assert [f["symbol"] for f in fills] == ["SAMPLE-C"], fills
        # 11:00: what selling would mean, then one practice sale
        w.at(NOW)
        a["preview_short"] = w.ok("/api/practice/sell-preview", {"symbol": "SAMPLE-A", "qty": 4, "held_over_year": None, "source": "practice"})
        a["preview_long"] = w.ok("/api/practice/sell-preview", {"symbol": "SAMPLE-D", "qty": 5, "held_over_year": None, "source": "practice"})
        a["preview_loss"] = w.ok("/api/practice/sell-preview", {"symbol": "SAMPLE-F", "qty": None, "held_over_year": None, "source": "practice"})
        a["preview_groww"] = w.ok("/api/practice/sell-preview", {"symbol": "SAMPLE-E", "qty": 8, "held_over_year": None, "source": "groww"})
        a["preview_too_many"] = w.refused("/api/practice/sell-preview", {"symbol": "SAMPLE-A", "qty": 11, "held_over_year": None, "source": "practice"}, 400)
        a["sell_ok"] = w.ok("/api/practice/sell", {"symbol": "SAMPLE-D", "qty": 5, "held_over_year": None})
        a["size"] = w.get("/api/size?ticker=SAMPLE-A")
        look = w.get("/api/lookup?ticker=SAMPLE-A")
        a["lookup"] = {k: v for k, v in look.items() if k not in LOOKUP_DROP}
        held_back = w.get("/api/lookup?ticker=SAMPLE-G")
        a["lookup_filter"] = {k: v for k, v in held_back.items() if k not in LOOKUP_DROP}
        state = w.state()
        # after the state is read: answers that would change it
        a["copy_again_ok"] = w.ok("/api/practice/copy-groww", {"confirm_again": True, "held_over_year": {}})
        a["sell_capped"] = w.ok("/api/practice/sell", {"symbol": "SAMPLE-B", "qty": 50, "held_over_year": None})
        a["close_ok"] = w.ok("/api/close", {"symbol": "SAMPLE-A"})
        a["reset_groww_ok"] = w.ok("/api/practice/reset-to-groww", {})
        a["reset_ok"] = w.ok("/api/reset", {})
    finally:
        w.close()
    return state, a


def _refusals(root: Path) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    """A fresh practice account: its empty state, then every refusal the practice side can meet (and the one buy the person lets through). Returns (the empty state, the
    state while trading is stopped, the answers)."""
    a: dict[str, Any] = {}
    w = World(root, "fresh")
    try:
        w.at(NOW)
        empty = w.state()
        a["order_no_amount"] = w.refused("/api/order", {"symbol": "SAMPLE-A", "side": "buy", "notional": None, "qty": None}, 400)
        a["order_foreign"] = w.refused("/api/order", {"symbol": FOREIGN, "side": "buy", "notional": None, "qty": 1}, 400)
        a["order_band"] = w.refused("/api/order", {"symbol": "SAMPLE-H", "side": "buy", "notional": None, "qty": 5}, 400)
        band_look = w.get("/api/lookup?ticker=SAMPLE-H")   # what the order form reads when that ticker's box is left (the browser check of stage 9b types it)
        a["lookup_band"] = {k: v for k, v in band_look.items() if k not in LOOKUP_DROP}
        a["order_filter_warning"] = w.refused("/api/order", {"symbol": "SAMPLE-G", "side": "buy", "notional": None, "qty": 5}, 409)
        a["order_filter_override"] = w.ok("/api/order", {"symbol": "SAMPLE-G", "side": "buy", "notional": None, "qty": 5, "override_filters": True})
        a["order_sell_not_held"] = w.refused("/api/order", {"symbol": "SAMPLE-A", "side": "sell", "notional": None, "qty": 2, "limit_price": 300, "validity": "day"}, 400)
        a["order_no_cash"] = w.refused("/api/order", {"symbol": "SAMPLE-C", "side": "buy", "notional": None, "qty": 1000}, 400)
        a["close_not_held"] = w.refused("/api/close", {"symbol": "SAMPLE-A"}, 400)
        a["stop_not_held"] = w.refused("/api/stop", {"symbol": "SAMPLE-A", "type": "trailing"}, 400)
        a["sell_not_held"] = w.refused("/api/practice/sell", {"symbol": "SAMPLE-E", "qty": 2, "held_over_year": None}, 400)
        a["copy_unlinked"] = w.refused("/api/practice/copy-groww", {"confirm_again": False, "held_over_year": {}}, 400)
        w.holdings(error="Groww did not answer in time (invented)")
        a["copy_no_answer"] = w.refused("/api/practice/copy-groww", {"confirm_again": False, "held_over_year": {}}, 400)
        a["reset_groww_no_answer"] = w.refused("/api/practice/reset-to-groww", {}, 400)
        w.holdings(GROWW_ROWS)
        a["preview_groww_only"] = w.ok("/api/practice/sell-preview", {"symbol": "SAMPLE-E", "qty": 3, "held_over_year": None, "source": "groww"})   # held at Groww, not in practice
        # a percent stop that would sell at once: on the stop editor, and on a buy that adds to the position
        w.ok("/api/order", {"symbol": "SAMPLE-A", "side": "buy", "notional": None, "qty": 10, "stop_type": "percent", "stop_value": 10})
        w.prices.table["SAMPLE-A"] = 220.0
        a["stop_at_once"] = w.refused("/api/stop", {"symbol": "SAMPLE-A", "type": "percent", "value": 5}, 400)
        a["stop_fixed_at_once"] = w.refused("/api/stop", {"symbol": "SAMPLE-A", "type": "fixed", "value": 230}, 400)
        a["order_topup_at_once"] = w.refused("/api/order", {"symbol": "SAMPLE-A", "side": "buy", "notional": None, "qty": 1}, 400)
        # the same order on the Live address: the engine's own words
        status, body = w.request("POST", "/api/order", {"symbol": "SAMPLE-A", "side": "buy", "notional": None, "qty": 1})
        a["order_live_address"] = _shape(status, body)
        assert status == 403, body
        # trading is stopped: order, close, practice sell, both copies and the reset are refused; cancel, stop and the preview are not
        waiting = w.ok("/api/order", {"symbol": "SAMPLE-B", "side": "buy", "notional": None, "qty": 2, "limit_price": 50, "validity": "gtc"})
        w.halt()
        halted = w.state()
        a["halted_order"] = w.refused("/api/order", {"symbol": "SAMPLE-B", "side": "buy", "notional": None, "qty": 1}, 403)
        a["halted_close"] = w.refused("/api/close", {"symbol": "SAMPLE-A"}, 403)
        a["halted_sell"] = w.refused("/api/practice/sell", {"symbol": "SAMPLE-A", "qty": 1, "held_over_year": None}, 403)
        a["halted_copy"] = w.refused("/api/practice/copy-groww", {"confirm_again": False, "held_over_year": {}}, 403)
        a["halted_reset_groww"] = w.refused("/api/practice/reset-to-groww", {}, 403)
        a["halted_reset"] = w.refused("/api/reset", {}, 403)
        a["halted_cancel_ok"] = w.ok("/api/order/cancel", {"id": waiting["order"]["id"]})
        a["halted_stop_ok"] = w.ok("/api/stop", {"symbol": "SAMPLE-A", "type": "none"})
    finally:
        w.close()
    return empty, halted, a


def build(root: Path) -> dict[str, dict[str, Any]]:
    """{"practice-state": {...}, "practice-answers": {...}}: the two fixture files' contents, built under the empty directory `root`."""
    import trading_agent.groww as groww
    ids = _Ids()
    fake_uuid = types.SimpleNamespace(uuid4=ids.uuid4)
    with guarded(), mock.patch.object(broker_mod, "uuid", fake_uuid), mock.patch.object(limits_mod, "uuid", fake_uuid), \
            mock.patch.object(groww, "GrowwBroker", boom("groww.GrowwBroker")), mock.patch.object(runner, "make_broker", boom("runner.make_broker")), \
            mock.patch.object(ui_mod, "make_broker", boom("ui.make_broker")):
        state, main = _main(Path(root), ids)
        empty, halted, refusals = _refusals(Path(root))
    assert_no_trips()
    answers = {**main, **refusals}
    assert len(answers) == len(main) + len(refusals)
    return json.loads(json.dumps({"practice-state": {"full": state, "empty": empty, "halted": halted}, "practice-answers": answers}))


if __name__ == "__main__":   # python -m tests.next_practice_answers: rebuild the two fixture files (only when the engine's words or shapes changed on purpose)
    import tempfile
    out_dir = Path(__file__).parent / "fixtures" / "next"
    with tempfile.TemporaryDirectory() as tmp:
        for name, data in build(Path(tmp)).items():
            (out_dir / f"{name}.json").write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
            print("wrote", name)
