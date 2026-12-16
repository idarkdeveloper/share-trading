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
import random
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
from tests.next_research_answers import _book_files, _settings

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


# Every state answer is paired with the paper-accounts answer of the SAME engine world: one state directory, read twice (App.snapshot and App.paper_accounts), so the
# forward test is started in both or in neither. The page tests and `--stage7` use this table; a test checks each pair.
WORLDS = {"empty": ("state_empty", "paper_none"), "new": ("state_forward_new", "paper_new"), "clear": ("state_forward_clear", "paper"),
          "tripped": ("state_forward_tripped", "paper_tripped"), "falling": ("state_forward_falling", "paper_falling"),
          "unreadable": ("state_forward_unreadable", "paper_unreadable"), "hostile": ("state_forward_hostile", "paper_hostile")}


def build_accounts(root: Path) -> dict[str, Any]:
    root = Path(root)
    out: dict[str, Any] = {}

    def world(name: str) -> Path:
        return root / name

    def keep(name: str) -> None:
        state_key, paper_key = WORLDS[name]
        out[state_key], out[paper_key] = _snapshot(world(name)), _paper(world(name))

    keep("empty")   # no forward file and nothing run
    # a forward account that has run once: the first rebalance builds the portfolio, so the gate is not armed
    run_account(world("new"), name=None, stock_step=0.012, fund_step=0.003, weeks=1)
    _paper_refs_file(world("new"))
    keep("new")
    # three months, the stocks rising more than the fund: armed and clear; the model account started too, one account file unreadable, three not started; the screen reported
    # the price-band and Indian buy filters as applied at the first rebalance
    c = world("clear")
    run_account(c, name=None, stock_step=0.012, fund_step=0.003, weeks=9, with_members=True, shift_each_month=1, applied=True)
    run_account(c, name="model_niftymidcap150", stock_step=0.006, fund_step=0.003, weeks=9, shift_each_month=2)
    _paper_refs_file(c)
    _bad_file(c, "resmom_niftymidcap150", "{ not json either")
    keep("clear")
    # three months, the fund rising and the stocks flat: armed, and tripped because there is no return above the fund to pay the charges
    run_account(world("tripped"), name=None, stock_step=0.0, fund_step=0.01, weeks=9)
    _paper_refs_file(world("tripped"))
    keep("tripped")
    # three months, everything falling (the stocks faster than the fund) against a Nifty 50 that also fell: a negative return, worst fall and gap, and the gate tripped
    f = world("falling")
    run_account(f, name=None, stock_step=-0.02, fund_step=-0.004, weeks=9)
    run_account(f, name="model_niftymidcap150", stock_step=-0.008, fund_step=-0.004, weeks=9, shift_each_month=2)
    _paper_refs_file(f, step=-0.003)
    keep("falling")
    _bad_file(world("unreadable"), "niftymidcap150", "{ this is not json")
    keep("unreadable")
    _hostile_file(world("hostile"), "niftymidcap150")
    _hostile_file(world("hostile"), "resmom_niftymidcap150")
    keep("hostile")
    out["paper_failed"] = {"__error": {"status": 500, "message": "OSError: the forward folder could not be read (fixture)"}}   # a failed read of the route, the state read being fine
    return out


# =============== the portfolio backtest and its luck checks (strategy-backtest.json) ======================================================
import threading as _threading
import time as _time

from trading_agent import bands as _bands_mod, factor_backtest as _fb, indian_filters as _filters_mod, index_history as _ih, screen as _screen_mod
from trading_agent.membership import Membership

TICK0 = datetime(2026, 12, 15, 9, 0, 0, tzinfo=IST)   # the first moment of the build clock: every record time is TICK0 plus whole seconds


class _TickClock:
    """ui._now for the builder: each call is one second after the last, so every record time is the same on any day and any machine."""

    def __init__(self, start: datetime) -> None:
        self.t, self.lock = start, _threading.Lock()

    def __call__(self) -> str:
        with self.lock:
            self.t += timedelta(seconds=1)
            return self.t.astimezone(ui_mod.timezone.utc).isoformat(timespec="seconds")


def _daily_bars(start: date, days: int, daily: float, phase: float, base: float = 100.0, swing: float = 0.12) -> list[dict[str, Any]]:
    out = []
    for i in range(days):
        c = round(base * (1 + daily) ** i * (1 + swing * math.sin(0.012 * i + phase) + 0.45 * swing * math.sin(0.37 * i + 2 * phase)), 4)   # a drift under two swings of its own, so there are falling months
        out.append({"date": (start + timedelta(days=i)).isoformat(), "open": c, "high": c, "low": c, "close": c, "adj_close": c, "volume": 500_000})
    return out


class _Research:
    """The fake price source the research tools read: invented bars to 14 Dec 2026 (three years), a drift of its own per symbol. `hold_after` makes every
    history call after that many wait for `release`, so a run can be held part-way through reading (the engine's own progress line is then in `running_jobs`)."""
    START = date(2023, 12, 1)
    DAYS = 1110
    DRIFT = {"NIFTYBEES": 0.0004, "MID150BEES": 0.0005, "^NSEI": 0.0003}

    def __init__(self, noise: float = 0.0, boost: float = 0.0) -> None:
        self.boost = boost
        self.calls, self.hold_after, self.release, self.lock, self.noise = 0, None, _threading.Event(), _threading.Lock(), noise

    def history(self, sym: str, rng: str) -> list[dict[str, Any]]:
        bars = self._bars(sym, rng)
        if self.noise:   # a day-to-day noise of its own per symbol (seeded by the name, so identical on every run): the signals then predict only a little
            gen = random.Random(sym)
            for b in bars:
                b["close"] = b["adj_close"] = b["open"] = b["high"] = b["low"] = round(b["close"] * (1 + gen.gauss(0, self.noise)), 4)
        return bars

    def _bars(self, sym: str, rng: str) -> list[dict[str, Any]]:
        with self.lock:
            self.calls += 1
            n = self.calls
        if self.hold_after is not None and n > self.hold_after:
            self.release.wait(30)
        if sym == "SAMPLE-V":
            raise RuntimeError("no price history (invented)")
        if sym in self.DRIFT:
            return _daily_bars(self.START, self.DAYS, self.DRIFT[sym], 0.5, swing=0.05)
        i = SYMBOLS.index(sym) if sym in SYMBOLS else 21
        return _daily_bars(self.START, self.DAYS, 0.0005 + self.boost + 0.00008 * (i % 7), 0.8 * i, 50.0 + 10 * i)


MEMBERS = [{"symbol": s, "name": f"Sample Company {s[-1]}", "industry": "Sample Industry"} for s in SYMBOLS]


def _app(root: Path, data: Any | None = None) -> App:
    root.mkdir(parents=True, exist_ok=True)
    app = App(_settings(root), broker=LocalPaperBroker(root / "pb.json", starting_cash=1000, price_fn=lambda x: 1.0), data=data, dotenv=None)
    app.demo_trades = None
    return app


def _stamp(job: Any, seconds: int) -> Any:
    """A Job's own start time comes from the real clock (its field default is bound when the class is made): set it to the build clock's second."""
    job.started_at = (TICK0 + timedelta(seconds=seconds)).astimezone(ui_mod.timezone.utc).isoformat(timespec="seconds")
    return job


def _wait(job: Any) -> None:
    for _ in range(3000):
        if job.finished_at:
            return
        _time.sleep(0.01)
    raise AssertionError("the job did not finish")


def _wait_message(job: Any, text: str) -> None:
    for _ in range(3000):
        if job.message == text:
            return
        _time.sleep(0.01)
    raise AssertionError(f"the job never said {text!r}: {job.message!r}")


def _cut(app: App) -> dict[str, Any]:
    with mock.patch.object(App, "deals", lambda self: []), mock.patch.object(App, "holidays", None):
        snap = app.snapshot()
    out = {k: snap[k] for k in KEEP}
    out["settings"] = {k: snap["settings"][k] for k in SETTINGS_KEEP}
    out["now"] = NOW.astimezone(ui_mod.timezone.utc).isoformat(timespec="seconds")   # the page's own "now"; the record times stay the build clock's
    return out


def _membership() -> Membership:
    """An invented point-in-time membership: SAMPLE-S replaced SAMPLE-U before the first rebalance, and SAMPLE-T replaced SAMPLE-V in March 2026 (SAMPLE-V has no price
    history); the warning text carries markup, as an engine-passed text might."""
    return Membership(frozenset(SYMBOLS), [("2024-11-29", ("SAMPLE-S",), ("SAMPLE-U",)), ("2026-03-31", ("SAMPLE-T",), ("SAMPLE-V",))], source="invented",
                      warnings=["2 inconsistencies remain in the rebuilt history <b>(invented)</b>, the latest at 2026-03-31."])


def _run_factor(root: Path, *, pit: bool, validation: bool = True, hold: bool = False, years: int = 2, noise: float = 0.0, boost: float = 0.0) -> tuple[dict[str, Any], dict[str, Any]]:
    """The state answer and the paper-accounts answer of one engine world: the forward and model accounts started over three months (the `clear` world of build_accounts), then
    the portfolio backtest run on the same server."""
    c = root
    run_account(c, name=None, stock_step=0.012, fund_step=0.003, weeks=9, with_members=True, shift_each_month=1, applied=True)
    run_account(c, name="model_niftymidcap150", stock_step=0.006, fund_step=0.003, weeks=9, shift_each_month=2)
    _paper_refs_file(c)
    app = _app(root)
    research = _Research(noise, boost)
    clock = _TickClock(TICK0)
    delisted = {"SAMPLE-V": "delisted in 2026 <img src=x onerror=alert(1)> (invented)"}
    patches = [mock.patch.object(ui_mod, "_now", clock), mock.patch.object(App, "research_prices", property(lambda self: research)),
               mock.patch.object(_screen_mod, "load_universe", lambda u, *a, **k: list(MEMBERS)),
               mock.patch.object(_ih, "point_in_time", lambda *a, **k: _membership() if pit else None), mock.patch.object(_fb, "DELISTED", delisted),
               mock.patch.object(_bands_mod, "book_for", lambda s: _bands_mod.BandBook(Path(s.state_dir), now_fn=lambda: NOW)),
               mock.patch.object(_filters_mod, "filters_for", lambda s, **k: _filters_mod.FilterBook(Path(s.state_dir), now_fn=lambda: NOW))]
    if not validation:
        patches.append(mock.patch.object(_fb, "validate_factor_backtest", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("validation exploded (invented)"))))
    for p in patches:
        p.start()
    try:
        if hold:   # an earlier good result, an earlier good screen, a failed screen, then a second run held part-way through reading
            job = _stamp(app.start_factor_backtest("NIFTYMIDCAP150", 5, 2), 0)
            _wait(job)
            _wait(_stamp(app.start_screen("NIFTYMIDCAP150", 10), 10))
            with mock.patch.object(_screen_mod, "load_universe", lambda u, *a, **k: (_ for _ in ()).throw(ValueError("the member list could not be read <b>(invented)</b>"))):
                _wait(_stamp(app.start_screen("NIFTYMIDCAP150", 10), 20))
            research.calls, research.hold_after = 0, 6   # the benchmark and the first five stocks are read; the rest wait
            held = app.start_factor_backtest("NIFTYMIDCAP150", 5, 2)
            _wait_message(held, "Reading history 5 of 22 stocks")
            _stamp(held, 300)
            snap = _cut(app)
            paper = app.paper_accounts()
            research.release.set()
            _wait(held)
            return snap, json.loads(json.dumps(paper))
        job = _stamp(app.start_factor_backtest("NIFTYMIDCAP150", 5, years), 0)
        _wait(job)
        snap = _cut(app)
        assert job.ok is True or not validation, job.message
        return snap, app.paper_accounts()
    finally:
        for p in reversed(patches):
            p.stop()


def _month_dates(n: int) -> list[str]:
    out, y, m = [], 2021, 1
    for _ in range(n):
        out.append(f"{y}-{m:02d}-01")
        m += 1
        if m > 12:
            y, m = y + 1, 1
    return out


def _validation(edge: float, spread: float, months: int = 72) -> dict[str, Any]:
    """`validate_factor_backtest` itself over invented monthly curves (rupees from 80,000): a fund curve, and for each portfolio size 10, 20 and 30 a strategy curve that
    is the fund's month plus `edge` plus a wobble of its own. The engine's own `_verdict` gives the word."""
    from trading_agent.factor_backtest import validate_factor_backtest
    dates = _month_dates(months)
    fund = [80_000.0]
    strat = {t: [80_000.0] for t in (10, 20, 30)}
    for i in range(1, months):
        fr = 0.008 + 0.03 * math.sin(1.7 * i + 0.3)
        fund.append(round(fund[-1] * (1 + fr), 2))
        for t, ph in ((10, 0.0), (20, 1.1), (30, 2.2)):
            strat[t].append(round(strat[t][-1] * (1 + fr + edge + spread * math.sin(2.3 * i + ph)), 2))
    base = {"dates": dates, "strategy": strat[20], "benchmark": fund, "index_fund": fund, "index_fund_symbol": "MID150BEES", "benchmark_symbol": "NIFTYBEES"}
    return validate_factor_backtest(lambda t: {"dates": dates, "strategy": strat[t]}, 20, base=base, universe="NIFTYMIDCAP150")


def build_backtest(root: Path) -> dict[str, Any]:
    root = Path(root)
    out: dict[str, Any] = {}
    out["validation_skill"] = _validation(0.012, 0.01)       # likely skill
    out["validation_luck"] = _validation(0.002, 0.02)        # could be luck
    out["validation_noedge"] = _validation(-0.004, 0.02)     # no edge
    out["validation_short"] = _validation(0.002, 0.02, 6)    # five monthly returns: too few to resample, the engine answers monte_carlo None
    for state_key, paper_key, name, kw in (("state_factor", "paper_factor", "factor", {"pit": False}), ("state_factor_pit", "paper_factor_pit", "pit", {"pit": True}),
                                           ("state_factor_novalidation", "paper_factor_novalidation", "novalidation", {"pit": False, "validation": False}),
                                           ("state_running", "paper_running", "running", {"pit": True, "hold": True}),
                                           # the same run over other invented prices, each with the validation the engine itself computed for it: a stronger drift gives the engine's
                                           # "could be luck" (24 months, sizes 5, 10, 20, 30), a noisy one gives "no edge" with a real share of resamples that end in a loss
                                           ("state_factor_luck", "paper_factor_luck", "luck", {"pit": False, "noise": 0.03, "boost": 0.0006}),
                                           ("state_factor_noisy", "paper_factor_noisy", "noisy", {"pit": False, "noise": 0.08})):
        out[state_key], out[paper_key] = _run_factor(root / name, **kw)
    out["state_factor_old"] = _old_result(out["state_factor"])
    return out


def _old_result(state: dict[str, Any]) -> dict[str, Any]:
    """An older result of the same run: the engine of that time had no index fund and no price index, so its comparison is NIFTYBEES alone. The validation is the engine's own
    `validate_factor_backtest` over that base (the other sizes are the run's curve with a small wobble of its own)."""
    import copy

    from trading_agent.factor_backtest import validate_factor_backtest
    st = copy.deepcopy(state)
    f = st["factor_backtest"]
    f["index_fund"] = f["index_fund_symbol"] = None
    f["stats"].pop("index_fund", None)
    f["stats"].pop("price_index", None)
    f["price_index_symbol"] = None

    def variant(top: int) -> dict[str, Any]:
        curve, out = f["strategy"], [f["strategy"][0]]
        for i in range(1, len(curve)):
            out.append(round(out[-1] * (curve[i] / curve[i - 1] + 0.004 * math.sin(2.3 * i + 0.3 * top)), 2))
        return {"dates": f["dates"], "strategy": out}
    f["validation"] = validate_factor_backtest(variant, f["top"], (10, 20, 30), base=f, universe=f["universe"])
    return st


# =============== the signal lab, the factor screen and the investor deals backtest (strategy-tools.json) =====================================
import contextlib as _contextlib

from trading_agent import fundamentals as _fund_mod, signal_lab as _sl
from trading_agent.fundamentals import parse_summary
from trading_agent.quiver import DisclosedTrade

SCREEN_MEMBERS = [{"symbol": s, "name": f"Sample Company {s[-1]}", "industry": "Sample Bank" if s == "SAMPLE-D" else "Sample Industry"} for s in SYMBOLS]
SCREEN_MEMBERS[4] = {**SCREEN_MEMBERS[4], "name": "Sample Company E <b>Holdings</b>"}   # a company name with markup: the engine passes the universe's names through to the screen's rows
INVESTORS = ["Sample Investor One", "Sample Investor Two"]


class _FakeFundamentals:
    """The provider the quality screen reads (YahooFundamentals.get): invented quoteSummary results through the engine's own `parse_summary`.
    SAMPLE-H loses money (EPS below zero, so ROE is negative and the engine excludes it); SAMPLE-D is a bank (its debt is not counted); SAMPLE-K has no data."""

    def __init__(self, *a: Any, **k: Any) -> None:
        pass

    def get(self, symbol: str) -> dict[str, Any]:
        i = SYMBOLS.index(symbol) if symbol in SYMBOLS else 0
        if symbol == "SAMPLE-K":
            return {"error": "RuntimeError: no data (invented)"}
        raw = lambda v: {"raw": v}   # noqa: E731
        result = {"financialData": {"debtToEquity": raw(40.0 + 9 * i), "earningsGrowth": raw(0.04 + 0.01 * (i % 6))},
                  "defaultKeyStatistics": {"trailingEps": raw(-2.0 if symbol == "SAMPLE-H" else 3.0 + 0.4 * (i % 5)), "bookValue": raw(20.0 + i), "priceToBook": raw(2.0 + 0.1 * i)},
                  "summaryDetail": {"trailingPE": raw(14.0 + i)}, "quoteType": {"quoteType": "EQUITY"}}
        return parse_summary(result)


def _deal(inv: str, ticker: str, side: str, day: str, size: str, source: str = "bulk") -> DisclosedTrade:
    return DisclosedTrade(source, inv, ticker, side, day, day, size, {}, "NSE")


def _deals(late: bool = False) -> list[DisclosedTrade]:
    """Invented NSE deals of two followed investors: buys and sells in 2025 and 2026 (the later ones have no 60-day outcome yet); `late` puts every deal after the last price bar."""
    if late:
        return [_deal(INVESTORS[0], "SAMPLE-A", "Purchase", "2026-12-20", "1000 sh @ ₹100"), _deal(INVESTORS[1], "SAMPLE-C", "Sale", "2026-12-21", "500 sh @ ₹210")]
    rows = []
    syms = SYMBOLS[:18]
    for k, sym in enumerate(syms):
        day = (date(2025, 3, 3) + timedelta(days=37 * k)).isoformat()
        rows.append(_deal(INVESTORS[k % 2], sym, "Purchase", day, f"{1000 + 100 * k} sh @ ₹{100 + 10 * k}" + (" <i>big</i>" if k == 3 else "")))
    for k, sym in enumerate(SYMBOLS[12:18]):
        day = (date(2025, 6, 2) + timedelta(days=45 * k)).isoformat()
        rows.append(_deal(INVESTORS[(k + 1) % 2], sym, "Sale", day, f"{400 + 50 * k} sh @ ₹{200 + 10 * k}"))
    rows += [_deal(INVESTORS[0], "SAMPLE-B", "Purchase", "2026-11-20", "800 sh @ ₹120"), _deal(INVESTORS[1], "SAMPLE-A", "Purchase", "2026-12-08", "900 sh @ ₹115")]   # too recent for the longer horizons
    return rows


class _FakeData:
    def __init__(self, deals: list[DisclosedTrade]) -> None:
        self.deals = deals

    def trades_for_investors(self, names: list[str], source: str, **kw: Any) -> list[DisclosedTrade]:
        return [d for d in self.deals if d.investor in names]


@_contextlib.contextmanager
def _tools_server(root: Path, deals: list[DisclosedTrade] | None = None, *, pit: bool = False, validation: bool = True):
    """An App over the clear world (forward and model accounts started) with the invented price source, universe, books and clock patched in."""
    c = root
    run_account(c, name=None, stock_step=0.012, fund_step=0.003, weeks=9, with_members=True, shift_each_month=1, applied=True)
    run_account(c, name="model_niftymidcap150", stock_step=0.006, fund_step=0.003, weeks=9, shift_each_month=2)
    _paper_refs_file(c)
    _bad_file(c, "resmom_niftymidcap150", "{ not json either")
    _book_files(c)
    app = _app(root, _FakeData(deals) if deals is not None else None)
    research = _Research(noise=0.03)
    clock = _TickClock(TICK0)
    members = lambda u, *a, **k: [dict(m) for m in SCREEN_MEMBERS]   # noqa: E731
    patches = [mock.patch.object(ui_mod, "_now", clock), mock.patch.object(App, "research_prices", property(lambda self: research)),
               mock.patch.object(_screen_mod, "load_universe", members), mock.patch.object(_ih, "point_in_time", lambda *a, **k: _membership() if pit else None),
               mock.patch.object(_bands_mod, "book_for", lambda s: _bands_mod.BandBook(Path(s.state_dir), now_fn=lambda: NOW)),
               mock.patch.object(_filters_mod, "filters_for", lambda s, **k: _filters_mod.FilterBook(Path(s.state_dir), now_fn=lambda: NOW)),
               mock.patch.object(_fund_mod, "YahooFundamentals", _FakeFundamentals)]
    for p in patches:
        p.start()
    try:
        yield app, research, clock
    finally:
        for p in reversed(patches):
            p.stop()


def _verdict_cases() -> dict[str, Any]:
    """`signal_lab._summarise` itself over invented lists, one per verdict word (cost 0.0055 a round trip, 12.6 periods a year)."""
    wobble = [0.03, -0.02, 0.025, -0.015, 0.02, -0.01, 0.03, -0.02, 0.01, 0.02, -0.01, 0.015]
    cost = 0.0055

    def make(shift: float, spread_mean: float) -> dict[str, Any]:
        ics = [shift + w for w in wobble]
        spreads = [spread_mean + w / 4 for w in wobble]
        return _sl._summarise(ics, spreads, [0.55 + w for w in wobble], [0.55] * 12, [0.5] * 12, cost, 12.6)

    return {"predictive": make(0.06, 0.02), "could be luck": make(0.007, 0.02), "too small to trade": make(0.05, 0.001), "reversed": make(-0.06, -0.01),
            "no edge": make(0.0, 0.0), "not enough data": _sl._summarise([0.1, 0.2], [0.01, 0.02], [0.5, 0.5], [0.5, 0.5], [0.5, 0.5], cost, 12.6)}


def build_tools(root: Path) -> dict[str, Any]:
    root = Path(root)
    out: dict[str, Any] = {"signal_verdicts": _verdict_cases()}
    with _tools_server(root / "signals", None) as (app, research, clock):
        job = _stamp(app.start_signal_lab("NIFTY50", 2, [5, 20, 60]), 0)
        _wait(job)
        assert job.ok is True, job.message
        out["state_signals"] = _cut(app)
    with _tools_server(root / "signals_pit", None, pit=True) as (app, research, clock):
        _wait(_stamp(app.start_signal_lab("NIFTY50", 2, [5, 20, 60]), 0))
        out["state_signals_pit"] = _cut(app)
    with _tools_server(root / "screen", None) as (app, research, clock):
        _wait(_stamp(app.start_screen("NIFTYMIDCAP150", 10), 0))
        out["state_screen"] = _cut(app)
    with _tools_server(root / "screen_quality", None) as (app, research, clock):
        _wait(_stamp(app.start_screen("NIFTYMIDCAP150", 20, quality=True), 0))
        out["state_screen_quality"] = _cut(app)
    with _tools_server(root / "deals_one", _deals()) as (app, research, clock):
        _wait(_stamp(app.start_backtest("Sample Investor One", 365, (5, 20, 60), 55.0), 0))
        out["state_deals_one"] = _cut(app)
    with _tools_server(root / "deals_all", _deals()) as (app, research, clock):
        _wait(_stamp(app.start_backtest("All followed", 365, (5, 20, 60), 55.0), 0))
        out["state_deals_all"] = _cut(app)
    with _tools_server(root / "deals_unpriced", _deals(late=True)) as (app, research, clock):
        _wait(_stamp(app.start_backtest("Sample Investor One", 365, (5, 20, 60), 55.0), 0))
        out["state_deals_unpriced"] = _cut(app)
    with _tools_server(root / "failed", _deals()) as (app, research, clock):   # three good results, then the signal lab and the deals backtest fail
        _wait(_stamp(app.start_screen("NIFTYMIDCAP150", 10), 0))
        _wait(_stamp(app.start_signal_lab("NIFTY50", 2, [5, 20, 60]), 10))
        _wait(_stamp(app.start_backtest("Sample Investor One", 365, (5, 20, 60), 55.0), 20))
        with mock.patch.object(_sl, "run_signal_lab", lambda *a, **k: (_ for _ in ()).throw(ValueError("not enough benchmark history for the signal lab <b>(invented)</b>"))):
            _wait(_stamp(app.start_signal_lab("NIFTY50", 2, [5, 20, 60]), 30))
        with mock.patch.object(ui_mod, "fetch_followed", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("the deal source did not answer (invented)"))):
            _wait(_stamp(app.start_backtest("Sample Investor One", 365, (5, 20, 60), 55.0), 40))
        out["state_tools_failed"] = _cut(app)
    with _tools_server(root / "running", _deals()) as (app, research, clock):   # three good results, then a signal lab held part-way (the dashboard gives it no progress function)
        _wait(_stamp(app.start_screen("NIFTYMIDCAP150", 10), 0))
        _wait(_stamp(app.start_signal_lab("NIFTY50", 2, [5, 20, 60]), 10))
        _wait(_stamp(app.start_backtest("Sample Investor One", 365, (5, 20, 60), 55.0), 20))
        research.calls, research.hold_after = 0, 3
        held = _stamp(app.start_signal_lab("NIFTY50", 2, [5, 20, 60]), 300)
        for _ in range(3000):
            if research.calls > 3:
                break
            _time.sleep(0.01)
        out["state_tools_running"] = _cut(app)
        research.release.set()
        _wait(held)
    with _tools_server(root / "firstrun", _deals()) as (app, research, clock):   # the engine just started: no result of any tool, and the first signal lab is held part-way
        research.calls, research.hold_after = 0, 3
        held = _stamp(app.start_signal_lab("NIFTY50", 2, [5, 20, 60]), 300)
        for _ in range(3000):
            if research.calls > 3:
                break
            _time.sleep(0.01)
        out["state_tools_firstrun"] = _cut(app)
        research.release.set()
        _wait(held)
    with _tools_server(root / "full", _deals()) as (app, research, clock):   # every tool run on one server, the portfolio backtest first: one engine world for the whole page
        with mock.patch.object(_fb, "DELISTED", {"SAMPLE-V": "delisted in 2026 (invented)"}):
            _wait(_stamp(app.start_factor_backtest("NIFTYMIDCAP150", 5, 2), 0))
        _wait(_stamp(app.start_screen("NIFTYMIDCAP150", 20, quality=True, value=True), 10))
        _wait(_stamp(app.start_signal_lab("NIFTY50", 2, [5, 20, 60]), 20))
        _wait(_stamp(app.start_backtest("All followed", 365, (5, 20, 60), 55.0), 30))
        out["state_full"] = _cut(app)
    return out
