"""The Strategy lab's answers (the friction gate and the six paper accounts), built by the engine's own code from invented input.
`build_accounts(root)` returns the contents of `tests/fixtures/next/strategy-accounts.json`; tests/test_next_strategy.py rebuilds
it and compares it with the saved file, so a fixture cannot drift from the code.

What is built, and by what:
  - `state_*`: `App.snapshot()` itself on an App over a practice broker (`dotenv=None`, `ui._now` patched to NOW), cut to the keys the page
    reads. The forward account's file is written by `ForwardTest(...).run(screen_fn)` with a fixed clock and invented prices
    (the pattern of tests/test_ui.py::test_paper_accounts_tab_lists_all_six_and_the_forward_card_reads_its_own_file).
  - `paper*`: `App.paper_accounts()` over the same kind of files (the forward and the model account started, `state/paper_references.json`
    written with invented NIFTYBEES closes, an unreadable file for one account).
No broker named "groww" is ever built, nothing touches the network, and the clock of every record is passed in, so a rebuild is
identical on any day. Every name is invented: SAMPLE-A to SAMPLE-T.

What the engine does not supply, so nothing is invented here: a holding has no company name (`ForwardTest.summary` gives symbol, qty, avg,
price, value, weight, pl). The markup the fixture carries is in the places the engine passes text through: the error text of an unreadable
account file (`str(e)` of an exception that quotes the file's own value) and the `hostile` variants built from it."""

from __future__ import annotations

import json
import math
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any
from unittest import mock

from trading_agent import ui as ui_mod
from trading_agent import paper_refs
from trading_agent.broker import LocalPaperBroker
from trading_agent.costs import cost_model_for
from trading_agent.forward import ForwardTest
from trading_agent.timezones import IST
from trading_agent.ui import App
from tests.next_research_answers import _settings

NOW = datetime(2026, 12, 15, 10, 30, tzinfo=IST)   # 15 Dec 2026, 10:30 IST: the clock of every state; fixtures never read the real date
KEEP = ("now", "page", "settings", "halt", "forward", "backtest", "screen", "factor_backtest", "signal_lab", "running_jobs", "jobs", "costs")
SETTINGS_KEEP = ("market", "currency", "paper_starting_cash", "price_band_filter", "asm_gsm_filter", "results_blackout_filter", "pledge_filter",
                 "real_orders_persisted", "auto_trade_persisted")
MARKUP = "<img src=x onerror=alert(1)>"
SYMBOLS = [f"SAMPLE-{c}" for c in "ABCDEFGHIJKLMNOPQRST"]
FUND = "MID150BEES"                         # the index fund of the Midcap 150, the forward test's benchmark (factor_backtest.INDEX_FUNDS)
# the Mondays the paper accounts are run: the first run of a month rebalances (19 Oct, 2 Nov, 7 Dec), the others only record the day's point
RUN_DAYS = [date(2026, 10, 19) + timedelta(days=7 * i) for i in range(9)]   # 19 Oct .. 14 Dec 2026
CAPITAL = 80_000.0   # every paper account starts with settings.paper_starting_cash (forward_schedule, model_paper, top10_paper pass it as `capital`); the builder's settings carry the same 80,000
TOP = 10


def _at(day: date) -> datetime:
    return datetime(day.year, day.month, day.day, 16, 0, tzinfo=IST)   # after the 15:40 close, as the server's own run is


def _price(sym: str, week: int, stock_step: float, fund_step: float) -> float:
    """An invented close: the fund drifts by fund_step a week, each stock by stock_step plus a small steady difference of its own."""
    if sym == FUND:
        return round(200.0 * (1 + fund_step) ** week * (1 + 0.004 * math.sin(0.9 * week)), 4)
    i = SYMBOLS.index(sym)
    wobble = 1 + 0.012 * math.sin(1.3 * week + i)   # a steady drift with a weekly wobble, as a real price has, so the curve has falls
    return round((50.0 + 10 * i) * (1 + stock_step + 0.0004 * (i % 5 - 2)) ** week * wobble, 4)


def _screen_fn(month_shift: dict[str, int], with_members: bool, applied: bool) -> Any:
    """The screen's answer as the forward run reads it: the top names, and (with members) every index member with its rank."""
    def fn() -> dict[str, Any]:
        shift = month_shift["n"]
        order = SYMBOLS[shift:] + SYMBOLS[:shift]
        out: dict[str, Any] = {"top": [{"symbol": s} for s in order[:TOP]], "eligible": len(order)}
        if applied:   # the screen reports the price-band and Indian buy filters as applied: the forward test then records the day it first saw them (forward.run)
            out["bands_applied"] = out["filters_applied"] = True
        if with_members:
            out["all"] = [{"symbol": s, "eligible": True} for s in order]
        return out
    return fn


def run_account(root: Path, *, name: str | None, stock_step: float, fund_step: float, weeks: int, with_members: bool = False,
                shift_each_month: int = 0, force_costs: bool = True, applied: bool = False) -> None:
    """Write one account's file the way the server's after-close run does: one `ForwardTest.run` a week with the clock and the prices passed in."""
    week = {"i": 0}
    clock = {"d": RUN_DAYS[0]}
    shift = {"n": 0}

    def price(sym: str) -> float:
        return _price(sym, week["i"], stock_step, fund_step)

    ft = ForwardTest(root, universe="NIFTYMIDCAP150", top=TOP, capital=CAPITAL, price_fn=price, cost_model=cost_model_for("in") if force_costs else None,
                     now=lambda: _at(clock["d"]), name=name)
    fn = _screen_fn(shift, with_members, applied)
    last_month = None
    for i, d in enumerate(RUN_DAYS[:weeks]):
        week["i"], clock["d"] = i, d
        if last_month is not None and d.month != last_month:
            shift["n"] += shift_each_month   # a new month, a new ranking
        last_month = d.month
        ft.run(fn)


def _paper_refs_file(root: Path, step: float = 0.004) -> None:
    """The invented NIFTYBEES closes the after-close run stores (paper_refs.update writes this file): a weekly close from before the first run to the last."""
    series = {(date(2026, 10, 16) + timedelta(days=7 * i)).isoformat(): round(100.0 * (1 + step) ** i, 4) for i in range(10)}
    paper_refs.path_for(root).write_text(json.dumps({paper_refs.SYMBOL: series}), encoding="utf-8")


def _snapshot(root: Path) -> dict[str, Any]:
    app = App(_settings(root), broker=LocalPaperBroker(root / "pb.json", starting_cash=1000, price_fn=lambda x: 1.0), dotenv=None)
    app.demo_trades = None   # the Live page
    with mock.patch.object(App, "deals", lambda self: []), mock.patch.object(App, "holidays", None), \
            mock.patch.object(ui_mod, "_now", lambda: NOW.astimezone(ui_mod.timezone.utc).isoformat(timespec="seconds")):
        snap = app.snapshot()
    out = {k: snap[k] for k in KEEP}
    out["settings"] = {k: snap["settings"][k] for k in SETTINGS_KEEP}
    return out


def _paper(root: Path) -> dict[str, Any]:
    app = App(_settings(root), broker=LocalPaperBroker(root / "pb.json", starting_cash=1000, price_fn=lambda x: 1.0), dotenv=None)
    app.demo_trades = None
    return app.paper_accounts()


def _bad_file(root: Path, name: str, text: str) -> None:
    (root / "forward").mkdir(parents=True, exist_ok=True)
    (root / "forward" / f"{name}.json").write_text(text, encoding="utf-8")


def _hostile_file(root: Path, name: str) -> None:
    """A file that is valid JSON but whose capital is text: the engine's own error then quotes it (ValueError: could not convert string to float: '...')."""
    _bad_file(root, name, json.dumps({"universe": "NIFTYMIDCAP150", "top": 10, "capital": MARKUP, "history": [], "rebalances": []}))


def build_accounts(root: Path) -> dict[str, Any]:
    root = Path(root)
    out: dict[str, Any] = {}
    out["state_empty"] = _snapshot(root / "empty")
    # a forward account that has run once: the first rebalance builds the portfolio, so the gate is not armed
    run_account(root / "new", name=None, stock_step=0.012, fund_step=0.003, weeks=1)
    out["state_forward_new"] = _snapshot(root / "new")
    # three months, the stocks rising more than the fund: armed and clear
    run_account(root / "clear", name=None, stock_step=0.012, fund_step=0.003, weeks=9, with_members=True, shift_each_month=1, applied=True)
    out["state_forward_clear"] = _snapshot(root / "clear")
    # three months, the fund rising and the stocks flat: armed, and tripped because there is no return above the fund to pay the charges
    run_account(root / "tripped", name=None, stock_step=0.0, fund_step=0.01, weeks=9)
    out["state_forward_tripped"] = _snapshot(root / "tripped")
    # three months, everything falling (the stocks faster than the fund): a negative return, a negative worst fall, a negative gap, and the gate tripped
    run_account(root / "falling", name=None, stock_step=-0.02, fund_step=-0.004, weeks=9)
    out["state_forward_falling"] = _snapshot(root / "falling")
    _bad_file(root / "unreadable", "niftymidcap150", "{ this is not json")
    out["state_forward_unreadable"] = _snapshot(root / "unreadable")
    _hostile_file(root / "hostile", "niftymidcap150")
    out["state_forward_hostile"] = _snapshot(root / "hostile")

    # the six paper accounts: forward and model started over the three months, one file unreadable, three not started
    p = root / "paper"
    run_account(p, name=None, stock_step=0.012, fund_step=0.003, weeks=9, with_members=True, shift_each_month=1)
    run_account(p, name="model_niftymidcap150", stock_step=0.006, fund_step=0.003, weeks=9, shift_each_month=2)
    _paper_refs_file(p)
    _bad_file(p, "resmom_niftymidcap150", "{ not json either")
    out["paper"] = _paper(p)
    ph = root / "paper_hostile"
    run_account(ph, name=None, stock_step=0.012, fund_step=0.003, weeks=3)
    _hostile_file(ph, "resmom_niftymidcap150")
    out["paper_hostile"] = _paper(ph)
    pf = root / "paper_falling"   # the same two accounts started, both falling, against a Nifty 50 that also fell
    run_account(pf, name=None, stock_step=-0.02, fund_step=-0.004, weeks=9)
    run_account(pf, name="model_niftymidcap150", stock_step=-0.008, fund_step=-0.004, weeks=9, shift_each_month=2)
    _paper_refs_file(pf, step=-0.003)
    out["paper_falling"] = _paper(pf)
    out["paper_none"] = _paper(root / "paper_none")
    out["paper_failed"] = {"__error": {"status": 500, "message": "OSError: the forward folder could not be read (fixture)"}}
    return out
