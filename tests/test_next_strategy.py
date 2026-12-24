"""The Strategy lab (stage 7), task 1: its one service, the accounts fixtures and the scans, through a Node harness (fakes for the network, no browser).
`tests/fixtures/next/strategy-accounts.json` is rebuilt here from the engine's own code and compared to the last digit."""
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

from tests.next_fixture_compare import assert_same

import pytest

HERE = Path(__file__).parent
FIXTURE = HERE / "fixtures" / "next" / "strategy-accounts.json"
NEXT = HERE.parent / "trading_agent" / "ui" / "next"


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_strategy_services_and_page_in_node_harness(tz):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_strategy_harness.js")], capture_output=True, text=True, encoding="utf-8",
                       env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 85


def _fx():
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def test_strategy_accounts_fixture_is_what_the_engine_builds(tmp_path):
    """The saved file is rebuilt from App.snapshot and App.paper_accounts over files ForwardTest wrote, with a fixed clock and invented prices, to the last digit."""
    from tests import next_strategy_answers as built
    want = built.build_accounts(tmp_path)
    assert_same(_fx(), json.loads(json.dumps(want)))
    assert {k for pair in built.WORLDS.values() for k in pair} | {"paper_failed"} == set(want)   # every answer belongs to a world; one answer is a failed read of the route
    assert set(want) == {"state_empty", "state_forward_new", "state_forward_clear", "state_forward_tripped", "state_forward_unreadable", "state_forward_hostile", "state_forward_falling",
                         "paper", "paper_hostile", "paper_falling", "paper_none", "paper_failed", "paper_new", "paper_tripped", "paper_unreadable"}


def test_the_accounts_fixture_does_not_depend_on_the_date_it_is_built_on(tmp_path, monkeypatch):
    """Every time in the fixtures comes from the clock the builder passes in, so a rebuild is the same on any day. Proof: rebuild it on another date (the engine's
    modules see 3 March 2031 as today, `time.time` too) and compare with the saved file; the forward test's own default clock is made to fail as well."""
    import datetime as dt
    import sys
    import time

    from tests import next_strategy_answers as built   # before the walk below, so that the engine modules it uses are loaded and patched whatever ran first
    from trading_agent import forward

    class Later(dt.datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2031, 3, 3, 3, 3, 3, tzinfo=tz) if tz else cls(2031, 3, 3, 3, 3, 3)

        @classmethod
        def today(cls):
            return cls(2031, 3, 3)

    patched = 0
    for name, mod in list(sys.modules.items()):
        if name.startswith("trading_agent") and getattr(mod, "datetime", None) is dt.datetime:
            monkeypatch.setattr(mod, "datetime", Later)
            patched += 1
    assert patched >= 10   # the engine's modules really were walked
    monkeypatch.setattr(time, "time", lambda: 1_930_000_000.0)

    def no_clock(*a, **k):
        raise AssertionError("the accounts builder read the forward test's default clock")
    monkeypatch.setattr(forward, "_now", no_clock)
    assert built.NOW.isoformat() == "2026-12-15T10:30:00+05:30"
    got = built.build_accounts(tmp_path)
    assert_same(_fx(), json.loads(json.dumps(got)))
    assert_same(_fxb(), json.loads(json.dumps(built.build_backtest(tmp_path / "bt"))))   # the portfolio backtest records are also made from the build clock alone
    assert_same(_fxt(), json.loads(json.dumps(built.build_tools(tmp_path / "tl"))))   # and the signal lab, the screen and the deals backtest
    assert max(p["date"] for p in got["state_forward_clear"]["forward"]["history"]) == "2026-12-14" and "2031" not in json.dumps(got)


def test_the_strategy_builder_never_builds_a_groww_broker_or_reads_the_network(tmp_path, monkeypatch):
    """A guard on the builder itself: any attempt to open a socket or to make a Groww broker fails the build."""
    import socket

    def refuse(*a, **k):
        raise AssertionError("the strategy builder reached for the network")
    monkeypatch.setattr(socket.socket, "connect", refuse)
    from trading_agent import runner
    monkeypatch.setattr(runner, "make_broker", lambda *a, **k: (_ for _ in ()).throw(AssertionError("the strategy builder made a broker")))
    from tests import next_strategy_answers as built
    assert built.build_accounts(tmp_path / "again")["paper_failed"]["__error"]["status"] == 500
    assert built.build_backtest(tmp_path / "again2")["state_running"]["running_jobs"][0]["kind"] == "factor_backtest"
    assert built.build_tools(tmp_path / "again3")["state_tools_running"]["running_jobs"][0]["kind"] == "signal_lab"
    src = (HERE / "next_strategy_answers.py").read_text(encoding="utf-8")
    assert not re.search(r"""broker\s*=\s*["']groww|make_broker|build_deps""", src)


def test_strategy_accounts_shapes_are_the_engines_shapes(tmp_path):
    from trading_agent import forward_telemetry, paper_refs
    from trading_agent.forward import ForwardTest
    from trading_agent.ui import App
    from tests import next_strategy_answers as built
    fx = _fx()
    # a started account row: exactly what App.paper_accounts writes (ui.py), whose values come from ForwardTest.summary over the same file
    probe_dir = tmp_path / "probe"
    built.run_account(probe_dir, name=None, stock_step=0.01, fund_step=0.002, weeks=3)
    summary = ForwardTest(probe_dir, universe="NIFTYMIDCAP150", price_fn=None).summary()
    started_keys = {"key", "title", "about", "started", "since", "benchmark", "capital", "days", "top", "value", "strategy_return", "benchmark_return", "gap",
                    "strategy_max_drawdown", "benchmark_max_drawdown", "charges_paid", "rebalances", "last_rebalance", "holdings", "history", "refs"}
    waiting_keys, error_keys = {"key", "title", "about", "started"}, {"key", "title", "about", "started", "error"}
    assert started_keys - {"key", "title", "about", "started", "since", "value", "holdings", "history", "refs"} <= set(summary)
    by = {a["key"]: a for a in fx["paper"]["accounts"]}
    assert [a["key"] for a in fx["paper"]["accounts"]] == [k for k, *_ in App.PAPER_ACCOUNTS] == ["forward", "model", "resmom", "top10", "brake", "cluster"]
    assert set(by["forward"]) == set(by["model"]) == started_keys
    assert set(by["resmom"]) == error_keys and by["resmom"]["started"] is False and by["resmom"]["error"].startswith("JSONDecodeError: ")
    assert all(set(by[k]) == waiting_keys for k in ("top10", "brake", "cluster"))
    assert [(a["title"], a["about"]) for a in fx["paper"]["accounts"]] == [(t, w) for _, _, t, w in App.PAPER_ACCOUNTS]
    assert fx["paper"]["universe"] == "NIFTYMIDCAP150" and set(fx["paper"]) == {"universe", "accounts"}
    assert all(set(a) == waiting_keys for a in fx["paper_none"]["accounts"]) and [a["key"] for a in fx["paper_none"]["accounts"]] == list(by)
    f = by["forward"]
    assert set(f["holdings"][0]) == {"symbol", "qty", "avg", "price", "value", "weight", "pl"} == set(summary["holdings"][0]) and len(f["holdings"]) <= 25
    assert all(set(p) == {"date", "equity", "bench"} for p in f["history"]) and f["value"] == f["history"][-1]["equity"] and f["since"] == f["history"][0]["date"]
    probe_line = paper_refs.lines_for({"2026-10-19": 100.0}, 6.0, start="2026-10-19", end="2026-10-20", strategy_return=0.01)[0]
    assert [r["key"] for r in f["refs"]] == ["nifty50", "cash"] and all(set(r) == set(probe_line) for r in f["refs"])
    assert "refs" in by["model"] and "6% a year assumed" in f["refs"][1]["note"]
    assert {a["symbol"] for a in f["holdings"]} <= {f"SAMPLE-{c}" for c in "ABCDEFGHIJKLMNOPQRST"}
    # every account starts with Practice starting cash and keeps it (forward_schedule, model_paper, top10_paper pass settings.paper_starting_cash as `capital`)
    cash = fx["state_forward_clear"]["settings"]["paper_starting_cash"]
    assert cash == 80_000 and f["capital"] == by["model"]["capital"] == cash and all(fx[k]["forward"]["capital"] == cash for k in ("state_forward_new", "state_forward_clear", "state_forward_tripped", "state_forward_falling"))
    assert all(a["capital"] == cash for k in ("paper", "paper_falling") for a in fx[k]["accounts"] if a["started"])
    # the screen reported the filters as applied only in the clear state: the engine records the day at the first rebalance, and leaves the field empty before that
    assert fx["state_forward_clear"]["forward"]["band_filter_since"] == fx["state_forward_clear"]["forward"]["indian_filters_since"] == "2026-10-19"
    assert fx["state_forward_tripped"]["forward"]["band_filter_since"] is None and fx["state_forward_new"]["forward"]["indian_filters_since"] is None
    # the monthly rebalance count the gate uses is telemetry.rebalances_after_start; the account's own `rebalances` also counts the build
    for k in ("state_forward_new", "state_forward_clear", "state_forward_tripped", "state_forward_falling"):
        fw = fx[k]["forward"]
        assert fw["rebalances"] == fw["telemetry"]["rebalances_after_start"] + 1, k
    # the falling states are built by the engine from falling invented prices: negative return, gap and worst fall
    fall = fx["state_forward_falling"]["forward"]
    assert fall["strategy_return"] < 0 and fall["strategy_max_drawdown"] < 0 and fall["gap"] < 0 and fall["telemetry"]["gate"]["tripped"] is True
    assert all(a["strategy_return"] < 0 and a["strategy_max_drawdown"] < 0 and a["gap"] < 0 and all(r["gap"] < 0 for r in a["refs"]) for a in fx["paper_falling"]["accounts"] if a["started"])
    # the three unreadable forms: an account row with only an error, a failed read, a hostile error text the engine quotes from the file
    assert fx["paper_failed"] == {"__error": {"status": 500, "message": "OSError: the forward folder could not be read (fixture)"}}
    assert "<img src=x onerror=alert(1)>" in {a["key"]: a for a in fx["paper_hostile"]["accounts"]}["resmom"]["error"]
    assert "<img src=x onerror=alert(1)>" in fx["state_forward_hostile"]["forward"]["error"]
    assert set(fx["state_forward_unreadable"]["forward"]) == {"error"} and "JSONDecodeError" not in fx["state_forward_unreadable"]["forward"]["error"]   # the forward summary keeps str(e), without the class name
    # the states of the state read: the keys the page needs, and the forward block's own keys
    keep = {"now", "page", "settings", "halt", "forward", "backtest", "screen", "factor_backtest", "signal_lab", "running_jobs", "jobs", "costs"}
    settings_keep = {"market", "currency", "paper_starting_cash", "price_band_filter", "asm_gsm_filter", "results_blackout_filter", "pledge_filter", "real_orders_persisted", "auto_trade_persisted"}
    for k, st in fx.items():
        if k.startswith("state_"):
            assert set(st) == keep and set(st["settings"]) == settings_keep and st["page"] == "live" and st["halt"] is None, k
            assert st["costs"]["model"] == "india_delivery" and set(st["costs"]["examples"]) == {"10000", "25000", "100000"}, k
            assert all(st[r] is None for r in ("backtest", "screen", "factor_backtest", "signal_lab")) and st["running_jobs"] == [] and st["jobs"] == [], k
    assert fx["state_empty"]["forward"] is None
    for k in ("state_forward_new", "state_forward_clear", "state_forward_tripped"):
        fw = fx[k]["forward"]
        assert set(summary) <= set(fw) and set(fw["telemetry"]) == set(forward_telemetry.telemetry({}, 0.0)) and fw["universe"] == "NIFTYMIDCAP150" and fw["benchmark"] == "MID150BEES"
        assert fw["rules"]["floor"] == 0.25 and fw["rules"]["buffer"] == 35 and re.fullmatch(r"\d{4}-\d{2}", fw["last_rebalance"])
        tel = fw["telemetry"]
        assert [c["name"] for c in tel["checks"]] == [c["name"] for c in forward_telemetry.telemetry({}, 0.0)["checks"]]
        assert all(set(c) == {"name", "value", "target", "status", "text"} and c["status"] in {"ok", "warn", "n/a"} for c in tel["checks"]), k
        assert all(set(p) == {"date", "build", "turnover", "charges", "active_share"} for p in tel["per_rebalance"]) and set(tel["gate"]) == {"armed", "tripped", "threshold", "text"}
    assert fx["state_forward_new"]["forward"]["telemetry"]["gate"]["armed"] is False and fx["state_forward_new"]["forward"]["telemetry"]["gate"]["tripped"] is False
    clear, tripped = fx["state_forward_clear"]["forward"]["telemetry"], fx["state_forward_tripped"]["forward"]["telemetry"]
    assert clear["gate"] == {"armed": True, "tripped": False, "threshold": 0.2, "text": clear["gate"]["text"]} and clear["gate"]["text"].startswith("Friction gate clear")
    assert tripped["gate"]["tripped"] is True and tripped["gate"]["armed"] is True and tripped["charge_share"] is None and tripped["gross_excess"] < 0
    assert fx["state_forward_clear"]["forward"]["strategy_return"] > fx["state_forward_clear"]["forward"]["benchmark_return"]   # the stocks rose more than the fund
    assert fx["state_forward_tripped"]["forward"]["benchmark_return"] > fx["state_forward_tripped"]["forward"]["strategy_return"]   # the fund rose, the stocks did not
    assert any(c["status"] == "warn" for c in tripped["checks"]) and any(c["status"] == "ok" for c in clear["checks"])
    assert [r["build"] for r in clear["per_rebalance"]] == [True, False, False] and len(fx["state_forward_new"]["forward"]["telemetry"]["per_rebalance"]) == 1


FIXTURE_BT = HERE / "fixtures" / "next" / "strategy-backtest.json"


def _fxb():
    return json.loads(FIXTURE_BT.read_text(encoding="utf-8"))


def test_strategy_backtest_fixture_is_what_the_engine_builds(tmp_path):
    """Rebuilt from App.start_factor_backtest (run_factor_backtest and validate_factor_backtest over an invented price source), a held second run, and validate_factor_backtest
    over invented monthly curves, to the last digit."""
    from tests import next_strategy_answers as built
    assert_same(_fxb(), json.loads(json.dumps(built.build_backtest(tmp_path))))
    from trading_agent.ui import App
    assert [a["key"] for a in _fxb()["paper_factor"]["accounts"]] == [k for k, *_ in App.PAPER_ACCOUNTS]


def test_strategy_backtest_shapes_are_the_engines_shapes():
    from trading_agent.factor_backtest import run_factor_backtest
    from trading_agent.validation import monte_carlo
    from tests import next_strategy_answers as built
    fx = _fxb()
    assert set(fx) == {"validation_skill", "validation_luck", "validation_noedge", "validation_short", "state_factor", "state_factor_pit", "state_factor_novalidation", "state_running",
                       "paper_factor", "paper_factor_pit", "paper_factor_novalidation", "paper_running", "state_factor_luck", "paper_factor_luck", "state_factor_noisy", "paper_factor_noisy", "state_factor_old"}
    probe = run_factor_backtest(built.MEMBERS, built._Research(), top=5, years=2, capital=80_000.0, index_fund="MID150BEES")
    for k in ("state_factor", "state_factor_pit", "state_factor_novalidation", "state_running", "state_factor_luck", "state_factor_noisy"):
        st = fx[k]
        assert set(st) == {"now", "page", "settings", "halt", "forward", "backtest", "screen", "factor_backtest", "signal_lab", "running_jobs", "jobs", "costs"}, k
        assert set(st["factor_backtest"]) == set(probe) | {"at", "universe", "validation"}, k
        assert st["factor_backtest"]["universe"] == "NIFTYMIDCAP150" and st["factor_backtest"]["capital"] == 80_000 == st["factor_backtest"]["strategy"][0], k
        assert st["backtest"] is None and st["signal_lab"] is None and st["now"] == "2026-12-15T05:00:00+00:00", k
    v = fx["state_factor"]["factor_backtest"]["validation"]
    for name in ("validation_skill", "validation_luck", "validation_noedge", "validation_short"):
        w = fx[name]
        assert set(w) == set(v) == {"walk_forward", "deflated_sharpe", "monte_carlo", "comparison", "verdict", "summary"}, name
        assert set(w["walk_forward"]) == {"candidates", "years", "oos_return", "fund_return", "beat_years", "full_years", "used_years"}
        assert all(set(y) == {"year", "chosen_top", "return", "fund_return", "missing", "partial"} for y in w["walk_forward"]["years"])
        assert set(w["deflated_sharpe"]) == {"probability", "sharpe", "threshold", "trials", "periods"} and set(w["comparison"]) == {"symbol", "kind", "note"}
    assert {fx[k]["verdict"] for k in ("validation_skill", "validation_luck", "validation_noedge")} == {"likely skill", "could be luck", "no edge"}
    assert fx["validation_short"]["monte_carlo"] is None and set(fx["validation_luck"]["monte_carlo"]) == set(monte_carlo([0.01, -0.02, 0.03, 0.01, -0.01, 0.02, 0.0]))
    # the states the page must show
    assert fx["state_factor"]["factor_backtest"]["point_in_time"] is False and fx["state_factor"]["factor_backtest"]["validation"] is not None
    assert fx["state_factor_pit"]["factor_backtest"]["point_in_time"] is True and fx["state_factor_pit"]["factor_backtest"]["former_members"] == ["SAMPLE-V"]
    assert "<b>" in fx["state_factor_pit"]["factor_backtest"]["caveat"] and "<img" in fx["state_factor_pit"]["factor_backtest"]["missing_history"][0]["why"]
    assert fx["state_factor_novalidation"]["factor_backtest"]["validation"] is None
    run = fx["state_running"]
    assert [j["kind"] for j in run["jobs"]] == ["factor_backtest", "screen", "screen", "factor_backtest"] and [j["ok"] for j in run["jobs"]] == [True, True, False, None]   # oldest first
    assert [j["id"] for j in run["jobs"]] == [1, 2, 3, 4] and run["jobs"][3]["finished_at"] is None and run["jobs"][2]["message"].startswith("ValueError: ")
    assert [(j["kind"], j["message"]) for j in run["running_jobs"]] == [("factor_backtest", "Reading history 5 of 22 stocks")] and set(run["running_jobs"][0]) == {"id", "kind", "label", "started_at", "message"}
    assert run["factor_backtest"] is not None and run["factor_backtest"]["at"] < run["running_jobs"][0]["started_at"]   # the kept result is older than the run in progress
    assert run["screen"] is not None


FIXTURE_TOOLS = HERE / "fixtures" / "next" / "strategy-tools.json"


def _fxt():
    return json.loads(FIXTURE_TOOLS.read_text(encoding="utf-8"))


def test_strategy_tools_fixture_is_what_the_engine_builds(tmp_path):
    """Rebuilt from App.start_signal_lab, App.start_screen, App.start_backtest (and signal_lab._summarise for the verdict words) over invented prices, deals and fundamentals."""
    from tests import next_strategy_answers as built
    assert_same(_fxt(), json.loads(json.dumps(built.build_tools(tmp_path))))


def test_strategy_tools_shapes_are_the_engines_shapes():
    from trading_agent import signal_lab
    from trading_agent.screen import run_screen
    from tests import next_strategy_answers as built
    fx = _fxt()
    assert set(fx) == {"signal_verdicts", "state_signals", "state_signals_pit", "state_screen", "state_screen_quality", "state_deals_one", "state_deals_all", "state_deals_unpriced", "state_tools_failed", "state_tools_running", "state_full", "state_tools_firstrun"}
    assert set(fx["signal_verdicts"]) == {"predictive", "could be luck", "too small to trade", "reversed", "no edge", "not enough data"} and all(w == v["verdict"] for w, v in fx["signal_verdicts"].items())
    assert set(fx["signal_verdicts"]["not enough data"]) == {"periods", "verdict"} and {"periods", "ic", "t_stat", "top_minus_bottom", "top_beats_index_share", "verdict"} <= set(fx["signal_verdicts"]["predictive"])
    cost = fx["state_signals"]["signal_lab"]["round_trip_cost"]
    assert fx["signal_verdicts"]["too small to trade"]["top_minus_bottom"] > 0 and fx["signal_verdicts"]["too small to trade"]["top_minus_bottom"] <= cost   # a positive spread that does not beat the charges
    sl = fx["state_signals"]["signal_lab"]
    keys = {"trials", "universe_size", "with_history", "start", "end", "horizons", "benchmark_symbol", "round_trip_cost", "point_in_time", "signals", "results", "model_weights", "index_timing", "summary", "membership_source", "membership_warnings"}
    assert set(sl) == keys | {"at", "universe", "years"} and sl["horizons"] == [5, 20, 60] and set(sl["results"]) == {"5", "20", "60"} and set(sl["signals"]) == set(signal_lab.SIGNALS) | {signal_lab.MODEL}
    assert set(sl["index_timing"]["20"]) == {"above", "below", "difference", "t_stat"} and sl["point_in_time"] is False and fx["state_signals_pit"]["signal_lab"]["point_in_time"] is True
    assert fx["state_signals_pit"]["signal_lab"]["membership_warnings"] and "<b>" in fx["state_signals_pit"]["signal_lab"]["membership_warnings"][0]
    words = {r["verdict"] for res in sl["results"].values() for r in res.values()}
    assert {"predictive", "reversed", "no edge", "not enough data"} <= words and any(set(r) == {"periods", "verdict"} for res in sl["results"].values() for r in res.values())   # a thin summary is among the engine's own
    sc = fx["state_screen"]["screen"]
    probe = run_screen(built.SCREEN_MEMBERS, built._Research(), top=5)
    assert set(sc) == (set(probe) - {"all"}) | {"at", "universe"} and all(r["eligible"] for r in sc["top"]) and sc["bands_applied"] is True and sc["filters_applied"] is True
    q = fx["state_screen_quality"]["screen"]
    assert q["fundamentals"]["excluded"] >= 1 and set(q["fundamentals"]) == {"quality", "value", "source", "missing", "excluded"} and {"roe", "debt_to_equity", "pe", "financial", "no_fundamentals"} <= set(q["top"][0])
    assert any(r["symbol"] == "SAMPLE-D" and r["financial"] is True for r in q["top"]) and any("<b>" in r["name"] for r in q["top"]) and not any("excluded" in r for r in q["top"])
    for k in ("state_deals_one", "state_deals_all", "state_deals_unpriced"):
        bt = fx[k]["backtest"]
        assert set(bt) == {"at", "days", "summary", "outcomes"} and set(bt["summary"]) >= {"investor", "benchmark", "cost_bps", "deals", "priced", "by_side", "by_client_type"} and bt["days"] == 365 and bt["summary"]["cost_bps"] == 55.0, k
    one, allf, un = (fx[k]["backtest"] for k in ("state_deals_one", "state_deals_all", "state_deals_unpriced"))
    assert one["summary"]["investor"] == "Sample Investor One" and "investors" not in one["summary"] and allf["summary"]["investor"] == "All followed" and set(allf["summary"]["investors"]) == set(built.INVESTORS)
    assert un["summary"]["priced"] == 0 and all(o["error"] for o in un["outcomes"]) and any("<i>" in o["size"] for o in allf["outcomes"]) and len(allf["outcomes"]) == 26
    o = allf["outcomes"][0]
    assert set(o) == {"source", "investor", "ticker", "transaction", "transaction_date", "report_date", "size", "exchange", "key", "client_type", "entry_date", "entry_price", "returns", "excess", "error"} and set(o["excess"]) == {"5", "20", "60"}
    failed, running = fx["state_tools_failed"], fx["state_tools_running"]
    assert [(j["kind"], j["ok"]) for j in failed["jobs"]] == [("screen", True), ("signal_lab", True), ("backtest", True), ("signal_lab", False), ("backtest", False)] and failed["jobs"][3]["message"].startswith("ValueError: ")
    assert failed["signal_lab"] is not None and failed["backtest"] is not None and failed["screen"] is not None   # the earlier results are still there beside the failures
    assert [(j["kind"], j["message"]) for j in running["running_jobs"]] == [("signal_lab", "")] and running["signal_lab"] is not None and running["jobs"][-1]["ok"] is None
    # every tools state is the clear world (forward and model started): it pairs with the accounts fixture's `paper`
    clear, paper = _fx()["state_forward_clear"]["forward"], _fx()["paper"]["accounts"][0]
    for k in ("state_signals", "state_screen", "state_deals_all", "state_tools_failed", "state_tools_running"):
        assert fx[k]["forward"]["strategy_return"] == clear["strategy_return"] == paper["strategy_return"], k


def test_every_state_answer_is_paired_with_the_paper_answer_of_the_same_world():
    """One engine world, read twice: the forward test is started in both the state's `forward` and the paper accounts' `forward` row, or in neither, with the same figures."""
    from tests import next_strategy_answers as built
    fx, bt = _fx(), _fxb()
    for state_key, paper_key in built.WORLDS.values():
        st, row = fx[state_key]["forward"], fx[paper_key]["accounts"][0]
        assert row["key"] == "forward"
        if st is None:
            assert row["started"] is False and "error" not in row, state_key
        elif "error" in st:
            assert row["started"] is False and "error" in row, state_key
        else:
            assert row["started"] is True and row["strategy_return"] == st["strategy_return"] and row["capital"] == st["capital"] and row["charges_paid"] == st["charges_paid"], state_key
    for name in ("factor", "factor_pit", "factor_novalidation", "running", "factor_luck", "factor_noisy"):
        st, row = bt["state_" + name]["forward"], bt["paper_" + name]["accounts"][0]
        assert row["started"] is True and row["strategy_return"] == st["strategy_return"], name
    # the pairs the harness and the browser check use are the same list
    harness = (HERE / "next_strategy_harness.js").read_text(encoding="utf-8")
    listed = re.search(r"const WORLDS = (\[\[.*?\]\]);", harness).group(1)
    assert json.loads(listed) == [list(v) for v in built.WORLDS.values()]


def test_the_paper_accounts_read_is_named_in_the_strategy_service_alone():
    """The page's one new read: `/api/paper-accounts` appears once under next/, in the strategy service, and nowhere is it posted."""
    hits = {f.relative_to(NEXT).as_posix(): f.read_text(encoding="utf-8").count("/api/paper-accounts") for f in NEXT.rglob("*") if f.suffix in (".js", ".html", ".css")}
    assert {k: v for k, v in hits.items() if v} == {"services/strategy-service.js": 1}
    html = (NEXT / "index.html").read_text(encoding="utf-8")
    assert html.index("services/research-service.js") < html.index("services/strategy-service.js") < html.index("state/loader.js")
    src = (NEXT / "services" / "strategy-service.js").read_text(encoding="utf-8")
    assert re.findall(r'Api\.(get|post)\("([^"]+)"', src) == [("get", "/api/paper-accounts")]


def test_the_strategy_page_reads_only_and_stays_within_its_files():
    page = (NEXT / "pages" / "strategy.js").read_text(encoding="utf-8")
    model = (NEXT / "pages" / "strategy-model.js").read_text(encoding="utf-8")
    css = (NEXT / "styles" / "strategy.css").read_text(encoding="utf-8")
    more = {f: (NEXT / "pages" / f).read_text(encoding="utf-8") for f in ("strategy-backtest-model.js", "strategy-tools-model.js", "strategy-results.js", "strategy-run-model.js", "strategy-run.js")}
    for name, text in (("strategy.js", page), ("strategy-model.js", model), *more.items()):
        code = "\n".join(line for line in text.splitlines() if not line.strip().startswith("//"))
        for banned in (".post(", "fetch(", "XMLHttpRequest", "localStorage", "sessionStorage", "document.cookie", "eval(", "new Function", "/api/", "Paper trading only", "liveSeen"):
            assert banned not in code, f"{name} holds {banned!r}"
        assert not re.search(r">\s*(Run|Start|Execute|Enable|Apply)\b", code), name   # no button text that starts a tool
    assert "Research results, not recommendations and not orders. A run here only reads prices and replaces a result." in page
    html = (NEXT / "index.html").read_text(encoding="utf-8")
    order = ["pages/research.js", "pages/strategy-model.js", "pages/strategy-backtest-model.js", "pages/strategy-tools-model.js", "pages/strategy-results.js", "pages/strategy-run-model.js", "pages/strategy-run.js", "pages/strategy.js", "pages/gallery.js"]
    assert [html.index(o) for o in order] == sorted(html.index(o) for o in order) and "styles/strategy.css" in html
    assert not re.search(r"#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|url\(|@import", css), "fills come from the tokens, nothing is fetched"


def test_a_file_is_made_in_two_places_and_the_saving_file_names_no_route():
    texts = {f.relative_to(NEXT).as_posix(): f.read_text(encoding="utf-8") for f in NEXT.rglob("*.js") if "vendor" not in f.parts}
    assert sorted(k for k, t in texts.items() if "createObjectURL" in t) == ["components/file-save.js", "pages/screener.js"]
    for name in ("components/file-save.js", "components/fan-chart.js"):
        text = texts[name]
        for banned in ("/api/", "/demo", "fetch", "XMLHttpRequest", "sendBeacon", "post", "localStorage", "sessionStorage", "document.cookie", "new Date", "http", "style=", "eval("):
            assert banned not in text, (name, banned)


def test_every_world_the_browser_check_draws_is_one_engine_world():
    """The check's `full` and `address` pictures are one server where every tool ran (strategy-tools.json `state_full`) beside the paper answer of the same files; the
    portfolio backtest pictures are runs whose luck check the engine computed for that very run (same months, same sizes), never a check stitched from another."""
    full, paper = _fxt()["state_full"], _fx()["paper"]
    assert all(full[k] is not None for k in ("factor_backtest", "screen", "signal_lab", "backtest")) and full["running_jobs"] == []
    assert [j["kind"] for j in full["jobs"]] == ["factor_backtest", "screen", "signal_lab", "backtest"] and all(j["ok"] for j in full["jobs"])
    assert paper["accounts"][0]["started"] is True and paper["accounts"][0]["strategy_return"] == full["forward"]["strategy_return"]
    first = _fxt()["state_tools_firstrun"]   # the engine just started: no result of any tool, the first signal lab going
    assert all(first[k] is None for k in ("factor_backtest", "screen", "signal_lab", "backtest")) and [j["kind"] for j in first["running_jobs"]] == ["signal_lab"] and [j["finished_at"] for j in first["jobs"]] == [None]
    assert paper["accounts"][0]["strategy_return"] == first["forward"]["strategy_return"]
    bt = _fxb()
    for k in ("state_factor", "state_factor_luck", "state_factor_noisy", "state_factor_old"):
        f = bt[k]["factor_backtest"]
        assert f["months"] == 24 and f["validation"]["walk_forward"]["candidates"] == [5, 10, 20, 30] and f["validation"]["deflated_sharpe"]["periods"] == f["months"], k   # one run, one check
    assert [bt[k]["factor_backtest"]["validation"]["verdict"] for k in ("state_factor", "state_factor_luck", "state_factor_noisy")] == ["no edge", "could be luck", "no edge"]
    assert bt["state_factor_noisy"]["factor_backtest"]["validation"]["monte_carlo"]["loss_probability"] > 0.05   # a loss share that is not zero
    old = bt["state_factor_old"]["factor_backtest"]
    assert old["index_fund"] is None and "index_fund" not in old["stats"] and old["validation"]["comparison"]["symbol"] == "NIFTYBEES"
