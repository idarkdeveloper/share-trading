"""The page services and the page loader (stage 5) through a Node harness: fakes for the network, no browser, no DOM."""
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

from tests.next_fixture_compare import assert_same

import pytest

from trading_agent import report_analysis

HERE = Path(__file__).parent


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_page_services_and_loader_in_node_harness(tz):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_pages_harness.js")], capture_output=True, text=True, encoding="utf-8",
                       env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 150


# ---- the fixtures under tests/fixtures/next ----------------------------------------------------------------------------------
FIXTURES = sorted((HERE / "fixtures" / "next").glob("*.json"))
SYMBOL = re.compile(r"^SAMPLE-[A-Z]$")
COMPANY = re.compile(r"^Sample Company [A-Z]$")
INVESTOR = re.compile(r"^Sample Investor [A-Za-z]+$")
NAME_KEYS = {"symbol": SYMBOL, "ticker": SYMBOL, "investor": INVESTOR, "watch_investor": INVESTOR}


def _walk(node, path=()):
    """Every (path, key, value) in a JSON value."""
    if isinstance(node, dict):
        for k, v in node.items():
            yield path, k, v
            yield from _walk(v, path + (k,))
    elif isinstance(node, list):
        for i, v in enumerate(node):
            yield from _walk(v, path + (i,))


def _strings(node):
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for k, v in node.items():
            yield k
            yield from _strings(v)
    elif isinstance(node, list):
        for v in node:
            yield from _strings(v)


def _load(p):
    return json.loads(p.read_text(encoding="utf-8"))


SCREENER_MARKUP = r"( <img src=x onerror=alert\(1\)>)?"
SCREENER_SYMBOL = re.compile(r"^(SAMPLE-[A-Z]|SAMPLEUS[A-Z]?\.US)$")
SCREENER_COMPANY = re.compile(r"^Sample Company [A-Z]" + SCREENER_MARKUP + "$")
SCREENER_INDUSTRY = re.compile(r"^Sample (Industry|Sector) (One|Two)$|^Sample Industry <img src=x onerror=alert\(1\)>$")
SCREENER_INVESTOR = re.compile(r"^Sample Investor One" + SCREENER_MARKUP + "$")


def _screener_names(path, key, value):
    """The names in tests/fixtures/next/screener.json: the symbols (SAMPLE-A to SAMPLE-F, SAMPLE-X, SAMPLEUS.US), the companies, the industries and the followed investors
    are invented; the one markup string is the one the page must show as text. The market block's own currency sign is the engine's."""
    if "market" in path[-1:] and key in ("symbol", "code"):   # the market block (screener_markets.market_info): the currency sign and the market's own code
        assert value in ("$", "£", "¥", "US", "UK", "JP"), value
    elif key in ("symbol", "code") and value not in ("", None):
        assert isinstance(value, str) and SCREENER_SYMBOL.match(value), f"screener.json: {key}={value!r}"
    elif key == "name" and "rows" in path:
        assert isinstance(value, str) and SCREENER_COMPANY.match(value), f"screener.json: name={value!r}"
    elif key in ("industry", "tv_sector", "tv_industry") and value not in ("", None):
        assert isinstance(value, str) and SCREENER_INDUSTRY.match(value), f"screener.json: {key}={value!r}"
    elif key == "deal_who":
        assert all(SCREENER_INVESTOR.match(v) for v in value), f"screener.json: deal_who={value!r}"


STOCK_PAGE_FOREIGN = {"SAMPLEUS.US": "Sample US Company", "SAMPLEUK.L": "Sample UK Company", "SAMPLEJP.T": "Sample Japan Company"}   # stage 9b, part 4: one invented listing under each of the engine's three endings


def _stock_page_names(path, key, value):
    """The names in tests/fixtures/next/stock-page.json: an Indian code is SAMPLE-A to SAMPLE-F; the three invented foreign listings (and one invented US fund) only in the answers
    about them; the companies, the fund, the sector and the industry are invented."""
    foreign = path[:1] in (("stock_us",), ("stock_uk",), ("stock_jp",), ("candles_us",), ("search_us",), ("search_uk",), ("search_jp",))
    if key in ("ticker", "symbol"):
        assert value in ({*STOCK_PAGE_FOREIGN, "SAMPLEUSB.US"} if foreign else {f"SAMPLE-{c}" for c in "ABCDEF"}), f"stock-page.json: {path} {key}={value!r}"
    elif key == "yahoo_symbol":
        assert re.fullmatch(r"SAMPLE-[A-F]\.(NS|BO)|SAMPLEUS|SAMPLEUK\.L|SAMPLEJP\.T", value), f"stock-page.json: {key}={value!r}"
    elif key == "name" and value is not None:
        assert value.split(" · ")[0] in {*STOCK_PAGE_FOREIGN.values(), "Sample US Fund", "Sample Index Fund F"} or COMPANY.match(value), f"stock-page.json: {key}={value!r}"
    elif key in ("sector", "industry", "nse_industry") and value is not None:
        assert value in ("Sample Sector", "Sample Industry"), f"stock-page.json: {key}={value!r}"


def test_every_fixture_holds_only_invented_names_and_no_outside_address():
    from trading_agent.factor_backtest import INDEX_FUNDS
    assert {p.name for p in FIXTURES} >= {"overview-live.json", "overview-saved.json", "overview-unlinked.json", "portfolio-live.json", "portfolio-saved.json",
                                          "portfolio-cooldown.json", "portfolio-error.json", "portfolio-analysis.json", "portfolio-reports.json", "deals-approvals.json", "deals-feeds.json",
                                          "strategy-accounts.json", "strategy-backtest.json", "strategy-tools.json", "replay-home.json", "replay-trial.json", "replay-tools.json", "screener.json", "health.json", "settings.json", "practice-state.json", "practice-answers.json", "stock-page.json"}
    for p in FIXTURES:
        data = _load(p)
        for path, key, value in _walk(data):
            if p.name == "screener.json":
                _screener_names(path, key, value)
                continue
            if p.name == "stock-page.json":
                _stock_page_names(path, key, value)
                continue
            if key == "ticker" and value == "PORTFOLIO" and p.name == "research.json" and path[:2] == ("state", "recommendations"):
                continue   # the engine's own word for a general note (agent.py send_recommendation), allowed in a stored recommendation record only
            if key == "ticker" and p.name == "ask.json" and (path, value) in ((("stock_foreign", "args"), "SAMPLEUS.US"), (("stock_as_typed", "args"), "ZZQQ")):
                continue   # stage 9b, part 3: the two answers of the question box that open a code no Indian list holds, each in its own answer only: an invented US listing under the engine's own suffix, and one unknown word the engine takes as a code as typed
            if key in NAME_KEYS and value not in ("", None) and not ("benchmarks" in path and value in {sym for sym, _ in report_analysis.BENCHMARKS}) and not ("comparison" in path and value in set(INDEX_FUNDS.values()) | {"NIFTYBEES"}) and not ("scorecard" in path and "nifty" in path and value in set(INDEX_FUNDS.values()) | {"NIFTYBEES"}) and not (key == "investor" and value == "All followed" and path and path[-1] in ("summary", "result")):   # the engine's own label for a backtest of every followed investor (App.start_backtest), under a backtest's summary (and the job record that holds it) only   # the comparison of a luck check names the universe's own index fund (factor_backtest.INDEX_FUNDS) or NIFTYBEES, public funds of the engine's own   # a benchmark is a public index fund the engine names (report_analysis.BENCHMARKS), not a holding
                assert isinstance(value, str) and NAME_KEYS[key].match(value), f"{p.name}: {key}={value!r}"
            if key == "investors" or (key == "who" and isinstance(value, list)):   # a deal's `who` is a list of followed names; an insider row's `who` is the engine's role word ("Director")
                if p.name == "settings.json" and path[:1] == ("state_hostile",):   # the one followed name that carries markup on purpose (the hostile-text state of the Settings page), in that state only
                    value = [v for v in value if v != "<img src=x onerror=alert(1)>"]
                assert all(INVESTOR.match(v) for v in value), f"{p.name}: {key}={value!r}"
            if key == "name" and "holdings" in path:
                assert COMPANY.match(value), f"{p.name}: holding name {value!r}"
            if key == "company" or (key == "name" and path and path[-1] == "items"):
                assert COMPANY.match(value), f"{p.name}: company {value!r}"
        for s in _strings(data):
            if p.name == "settings.json":   # the engine's own refusal of a bad alert address gives an example; that one sentence is the only address-shaped text allowed, in this file only
                s = s.replace("for example you@example.com", "for example <an address>")
            assert not re.search(r"\S+@\S+\.\S+", s), f"{p.name}: an address-like string {s!r}"
            for m in re.finditer(r"https?://[^\s\"']*", s):
                host = m.group(0).split("//", 1)[1].split("/")[0]
                assert host == "example.invalid" or host.endswith(".example.invalid"), f"{p.name}: {m.group(0)}"


class _Cfg:   # the one setting the health functions read from a settings object
    def __init__(self, state_dir):
        self.state_dir = state_dir


class _WeekdayCal:
    def is_trading_day(self, d):
        return d.weekday() < 5


def test_fixture_shapes_are_the_engines_shapes(tmp_path):
    from datetime import datetime

    from trading_agent import health, integration, regime, runner, safety
    from trading_agent.broker import Account
    from trading_agent.live_approval import PUBLIC_FIELDS
    from trading_agent.quiver import DisclosedTrade
    from trading_agent.timezones import IST

    now = datetime(2026, 12, 15, 10, 30, tzinfo=IST)
    live, saved, unlinked = (_load(HERE / "fixtures" / "next" / f"overview-{n}.json") for n in ("live", "saved", "unlinked"))
    rows = [{"symbol": h["symbol"], "name": h["name"], "exchange": h["exchange"], "kind": h["kind"], "maturity": h["maturity"], "qty": h["qty"],
             "sellable_qty": h["sellable_qty"], "avg_price": h["avg_price"], "price": h["price"]} for h in live["holdings"]["holdings"]]
    want = runner._assemble(rows, live["holdings"]["at"])
    for k in want:   # the engine's own totals and rows, to the last digit
        assert live["holdings"][k] == want[k] or k == "holdings", k
    assert [{k: v for k, v in h.items() if k != "price_src"} for h in live["holdings"]["holdings"]] == want["holdings"]
    assert saved["holdings"]["source"] == "saved" and saved["holdings"]["age_trading_days"] == runner.trading_days_old(saved["holdings"]["saved_at"], now)
    assert unlinked["holdings"] == {"linked": False}
    assert set(live["regime"]) == set(regime.compute_regime({})) | {"errors"} and set(live["regime"]["markets"]) == set(regime.SYMBOLS)
    assert set(live["equity"]) == {"days"} and all(set(d) == {"day", "value", "invested"} for d in live["equity"]["days"])
    (tmp_path / safety.WATCH_FILE).write_text("{}", encoding="utf-8")
    assert set(live["freshness"]) == set(safety.freshness(tmp_path, now)) | {"watch_status"} and set(live["freshness"]["watch"]) == set(safety.watch_info(tmp_path, now, True))
    assert set(live["freshness"]["watch_status"]) == set(health.watch_status(_Cfg(tmp_path), now))
    assert set(live["integration"]["line"]) == set(integration.status_line(tmp_path, now))
    row = health._row("x", "X", [], now=now)
    assert all(set(s) == set(row) for s in live["health"]["sources"]) and set(live["health"]["counts"]) == set(health.STATUS_ORDER)
    for fx in (live, saved, unlinked):   # the engine's own figures: the check's counts and line, the watch status, and needs_you
        assert fx["health"]["needs_you"] == sum(fx["health"]["counts"][k] for k in health.NEEDS_YOU)
        assert fx["integration"]["counts"] == integration.step_counts(fx["integration"]["last"]) and fx["integration"]["unreadable"] is False
        (tmp_path / integration.RESULT_FILE).write_text(json.dumps(fx["integration"]["last"]), encoding="utf-8")
        assert_same(fx["integration"]["line"], integration.status_line(tmp_path, now))
        (tmp_path / safety.WATCH_FILE).write_text(json.dumps({k: fx["freshness"]["watch"][k] for k in ("at", "every", "last_error", "tick_finished")}), encoding="utf-8")
        assert_same(fx["freshness"]["watch_status"], health.watch_status(_Cfg(tmp_path), now, _WeekdayCal()))
    for fx in (live, saved, unlinked):   # the counts are the sources' own statuses
        counted = {k: sum(1 for s in fx["health"]["sources"] if s["status"] == k) for k in health.STATUS_ORDER}
        assert counted == fx["health"]["counts"]
    assert live["health"]["counts"]["failing"] == 1
    st = live["state"]
    assert set(st["account"]) == set(Account(0.0, 0.0).to_dict())
    assert set(st["deals"][0]) == (set(DisclosedTrade("a", "b", "c", "d", "e", "f", "g", {}).to_dict()) - {"raw"}) | {"status", "client_type", "who"}
    assert set(st["recommendations"][0]) == {"at", "action", "ticker", "headline", "rationale", "confidence", "suggested_notional_usd", "currency", "investor", "index"}
    from trading_agent import forward_telemetry
    assert set(st["forward"]["telemetry"]["gate"]) == set(forward_telemetry.telemetry({}, 0.0)["gate"])
    assert set(live["approvals"]["open"][0]) == set(PUBLIC_FIELDS) | {"remark"}
    assert unlinked["approvals"]["__error"]["status"] == 403 and unlinked["state"]["page"] == "demo"
    assert saved["approvals"] == {"on": False}


PF = HERE / "fixtures" / "next"
PF_POSITIONS = [{"symbol": "SAMPLE-A", "qty": 100, "stop": 95.0}, {"symbol": "SAMPLE-B", "qty": 50, "stop": 180.0},
                {"symbol": "SAMPLE-C", "qty": 10, "stop": 450.0}, {"symbol": "SAMPLE-E", "qty": 5, "stop": 900.0}]


def _pf_gtt(now):
    from datetime import timedelta, timezone
    at = (now - timedelta(hours=2)).astimezone(timezone.utc).isoformat(timespec="seconds")
    return {s: {"smart_order_id": f"sample-gtt-{i}", "trigger": t, "limit": t - 1, "qty": q, "status": "ACTIVE", "last_error": None, "updated_at": at}
            for i, (s, t, q) in enumerate((("SAMPLE-A", 95.0, 100), ("SAMPLE-C", 450.0, 10), ("SAMPLE-E", 900.0, 5)), 1)}


def test_portfolio_fixture_shapes_are_the_engines_shapes(tmp_path):
    from datetime import datetime

    from trading_agent import equity_history, runner, safety
    from trading_agent.candles import build_candles
    from trading_agent.groww import _block_message
    from trading_agent.timezones import IST

    now = datetime(2026, 12, 15, 10, 30, tzinfo=IST)
    live, saved, cool, error = (_load(PF / f"portfolio-{n}.json") for n in ("live", "saved", "cooldown", "error"))
    assert set(live) == set(saved) == set(cool) == set(error) == {"holdings", "state", "freshness", "equity", "candles"}
    for fx in (live, saved, cool):   # the rows and totals are runner._assemble's own, to the last digit
        rows = [{k: h[k] for k in ("symbol", "name", "exchange", "kind", "maturity")} | {"qty": h["qty"], "sellable_qty": h["sellable_qty"], "avg_price": h["avg_price"],
                "price": h["price"]} for h in fx["holdings"]["holdings"]]
        want = runner._assemble(rows, fx["holdings"]["at"])
        for k in want:
            assert fx["holdings"][k] == want[k] or k == "holdings", k
        assert [{k: v for k, v in h.items() if k != "price_src"} for h in fx["holdings"]["holdings"]] == want["holdings"]
    h = live["holdings"]
    assert len(h["holdings"]) == 5 and h["unpriced"] == ["SAMPLE-C"] and [x for x in h["holdings"] if x["price"] is None][0]["value"] is None
    assert {"cash", "cash_as_of", "prices_as_of", "bands", "filter_flags", "corp_actions", "corp_actions_note"} <= set(h)
    s, c = saved["holdings"], cool["holdings"]
    base = {"source", "saved_at", "reason", "prices", "age_trading_days", "linked", "cash", "cash_as_of", "bands", "filter_flags", "corp_actions", "corp_actions_note"}
    # the off-hours saved copy (read_groww_portfolio: window closed, the one off-hours read spent): market_closed, the engine's text, no cool-down
    assert s["source"] == "saved" and s["market_closed"] is True and s["age_trading_days"] == runner.trading_days_old(s["saved_at"], now) == 3
    assert s["reason"] == "market closed \u2014 Groww is read again at the next open" and "blocked_until" not in s and "cooldown_until" not in s
    assert s["prices"] == "yahoo (delayed)" and s["cash"] is None and base <= set(s)
    # the saved copy served because Groww refused the token (_from_snapshot with the failure text and blocked_until; App adds cooldown_until): no market_closed
    assert c["source"] == "saved" and "market_closed" not in c and c["age_trading_days"] == 3
    assert c["reason"] == _block_message(429, datetime.fromisoformat(c["blocked_until"]), now, None) and c["cooldown_until"] == c["blocked_until"] and base <= set(c)
    assert set(c) - set(s) == {"blocked_until", "cooldown_until"} and set(s) - set(c) == {"market_closed"}
    e = error["holdings"]
    assert set(e) == {"linked", "error", "blocked_until", "cooldown_until"} and e["linked"] is True and "holdings" not in e
    until = datetime.fromisoformat(e["blocked_until"])
    assert e["error"] == _block_message(429, until, now, None)
    # the stop column's source: the protection map the dashboard sends, rebuilt by the engine from the same invented inputs
    (tmp_path / safety.WATCH_FILE).write_text(json.dumps({"at": "2026-12-15T10:29:30+05:30", "every": 60, "last_error": None,
                                                           "tick_finished": "2026-12-15T10:29:31+05:30"}), encoding="utf-8")
    want_prot = safety.protection_map(PF_POSITIONS, _pf_gtt(now), live_orders=True, watch=safety.watch_info(tmp_path, now, True))
    assert live["state"]["protection"] == want_prot and set(want_prot) == {"live_orders", "default", "by_symbol"}
    assert {p["kind"] for p in want_prot["by_symbol"].values()} == {"gtt", "server"} and want_prot["default"]["kind"] == "none"
    assert set(live["state"]) == {"now", "page", "settings", "connections", "protection", "live_orders", "halt"} and live["state"]["page"] == "live"
    # the value history: equity_history.read_days writes exactly {day, value, invested}
    for day, value, invested in ((d["day"], d["value"], d["invested"]) for d in live["equity"]["days"]):
        equity_history.record_day(tmp_path, day, value, invested)
    assert equity_history.read_days(tmp_path) == live["equity"]["days"] and set(live["equity"]) == {"days"}
    # the candles: the engine's own answer for the symbol, 1M range
    for sym, ans in live["candles"].items():
        bars = [{"date": b["time"], "open": b["open"], "high": b["high"], "low": b["low"], "close": b["close"], "volume": b["volume"]} for b in ans["bars"]]
        assert ans == build_candles(sym, "1M", bars, None), sym
    assert live["candles"]["SAMPLE-C"]["bars"] == [] and live["candles"]["SAMPLE-C"]["error"] == "price history unavailable"
    assert set(live["freshness"]) == {"prices"} and set(live["freshness"]["prices"]) == {"last_close", "bar_at"}


def test_the_off_hours_saved_state_fixture_is_the_engines_freshness_and_value_history(tmp_path):
    """offhours-saved.json: what the browser check serves beside the off-hours saved copy of portfolio-saved.json, so the header reads a closed
    market (not "NSE open") and the value history ends at the saved copy's own value (ui.py writes it under the last close's date)."""
    from datetime import datetime

    from trading_agent import equity_history, safety
    from trading_agent.timezones import IST

    fx = _load(PF / "offhours-saved.json")
    saved = _load(PF / "portfolio-saved.json")["holdings"]
    fr = fx["freshness"]
    now = datetime.fromisoformat(fr["now"]).astimezone(IST)
    assert now.date().isoformat() == "2026-12-15" and safety.market_open(now) is False and fr["market_open"] is False
    assert fr["prices"]["last_close"] == safety.last_close(now).isoformat() == "2026-12-14T15:30:00+05:30"
    assert datetime.fromisoformat(saved["saved_at"]) < datetime.fromisoformat(fr["prices"]["last_close"]) and saved["market_closed"] is True
    assert set(fr) == set(safety.freshness(tmp_path, now)) | {"watch_status"} and set(fr["watch"]) == set(safety.watch_info(tmp_path, now, False)) and fr["watch"]["level"] == "idle"
    from trading_agent import health
    (tmp_path / safety.WATCH_FILE).write_text(json.dumps({k: fr["watch"][k] for k in ("at", "every", "last_error", "tick_finished")}), encoding="utf-8")
    assert_same(fr["watch_status"], health.watch_status(_Cfg(tmp_path), now, _WeekdayCal()))
    assert fr["watch_status"]["status"] == "late" and fr["watch_status"]["text"].startswith("No heartbeat since 14 Dec 15:29 IST")   # 17 hours old before the open
    days = fx["equity"]["days"]
    for d in days:
        equity_history.record_day(tmp_path, d["day"], d["value"], d["invested"])
    assert equity_history.read_days(tmp_path) == days   # the engine's own file shape
    assert days[-1] == {"day": "2026-12-14", "value": saved["value"], "invested": saved["invested"]}   # the saved copy's value, under the last close's date
    assert {d["invested"] for d in days} == {saved["invested"]}
    assert set(fx) == {"freshness", "equity"}


def test_the_doubted_stop_fixture_is_the_engines_protection_map(tmp_path):
    """portfolio-doubted-stop.json: the same holdings as portfolio-live, but SAMPLE-A's GTT covers only half the shares and SAMPLE-E's carries a
    GTT problem, built by safety.protection_map from invented input. The browser check swaps it into the live state."""
    from datetime import datetime

    from trading_agent import safety
    from trading_agent.timezones import IST

    now = datetime(2026, 12, 15, 10, 30, tzinfo=IST)
    live, doubted = _load(PF / "portfolio-live.json"), _load(PF / "portfolio-doubted-stop.json")
    gtt = _pf_gtt(now)
    gtt["SAMPLE-A"] = {**gtt["SAMPLE-A"], "qty": 50}
    gtt["SAMPLE-E"] = {**gtt["SAMPLE-E"], "last_error": "refused the modify"}
    (tmp_path / safety.WATCH_FILE).write_text(json.dumps({"at": "2026-12-15T10:29:30+05:30", "every": 60, "last_error": None,
                                                           "tick_finished": "2026-12-15T10:29:31+05:30"}), encoding="utf-8")
    assert doubted == {"protection": safety.protection_map(PF_POSITIONS, gtt, live_orders=True, watch=safety.watch_info(tmp_path, now, True))}
    by, was = doubted["protection"]["by_symbol"], live["state"]["protection"]["by_symbol"]
    assert by["SAMPLE-A"]["text"].endswith("covers 50 of 100 shares \u00b7 updated 2026-12-15 03:00 UTC") and by["SAMPLE-A"]["tone"] == "warn"
    assert by["SAMPLE-E"]["tone"] == "solid" and by["SAMPLE-E"]["warning"] == "GTT problem: refused the modify"
    assert {k: v for k, v in by.items() if k not in ("SAMPLE-A", "SAMPLE-E")} == {k: v for k, v in was.items() if k not in ("SAMPLE-A", "SAMPLE-E")}


def test_the_stop_doubts_the_page_shows_are_the_engines_own_words():
    from trading_agent import safety

    ok = {"level": "ok", "age_s": 5}
    gtt = {"smart_order_id": "s1", "trigger": 95.0, "qty": 100, "status": "ACTIVE"}
    solid = safety.protection({**gtt, "last_error": "refused the modify"}, 95.0, live_orders=True, watch=ok, qty=100)
    assert (solid["kind"], solid["tone"], solid["warning"]) == ("gtt", "solid", "GTT problem: refused the modify")   # solid, yet doubted
    unconfirmed = safety.protection({**gtt, "status": "WEIRD"}, 95.0, live_orders=True, watch=ok, qty=100)
    assert unconfirmed["tone"] == "warn" and unconfirmed["text"].endswith("status WEIRD is unconfirmed")
    partial = safety.protection({**gtt, "qty": 5}, 95.0, live_orders=True, watch=ok, qty=10)
    assert partial["tone"] == "warn" and partial["text"].endswith("covers 5 of 10 shares")
    dead = safety.protection({**gtt, "status": "CANCELLED", "last_error": "cancel failed"}, None, live_orders=True, watch=ok, qty=100)
    assert (dead["kind"], dead["warning"]) == ("none", "GTT problem: cancel failed")
    unseen = safety.protection(None, 180.0, live_orders=True, watch={"level": "unseen", "age_s": None}, qty=1)
    assert unseen["kind"] == "server" and unseen["text"].endswith("watch service not seen")


def test_integration_and_approvals_top_levels_are_what_the_engine_returns(settings):
    from trading_agent import live_approval
    from trading_agent.broker import LocalPaperBroker
    from trading_agent.ui import App
    live = json.loads((HERE / "fixtures" / "next" / "overview-live.json").read_text(encoding="utf-8"))
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    app = App(settings, broker=LocalPaperBroker(settings.state_dir / "pb.json", starting_cash=1000, price_fn=lambda x: 1.0), dotenv=None)
    assert set(live["integration"]) == set(app.integration())
    settings.live_approval = True
    assert set(live["approvals"]) == set(live_approval.api_state(settings))


def test_deal_sizes_in_the_fixtures_are_forms_the_engine_writes():
    # The size text comes from the sources' own normalisers (nse._norm_deal / _norm_insider, bse, quiver, deal_events); the fixtures' deals were
    # built by calling those. There is no pure function to run backwards, so this pins the forms they write: "N sh", "N sh @ ₹P", "N sh (₹V)",
    # "N sh @ P" (US, no rupee sign), a dollar range, merged "a + b" parts, or empty.
    form = re.compile(r"^(\d[\d,]* sh( @ ₹[\d.,]+| @ [\d.]+| \(₹[\d.,]+\))?|\$[\d,]+ - \$[\d,]+|)$")
    for p in [f for f in FIXTURES if f.name.startswith("overview-")]:
        for deal in _load(p)["state"]["deals"]:
            assert all(form.match(part) for part in deal["size"].split(" + ")), f"{p.name}: {deal['size']!r}"


# ---- the Overview's status items: one horizontal, wrapping row, label above its pill -------------------------------------------
def _rule(css: str, selector: str) -> str:
    bare = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    hits = [body for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", bare) if selector in [x.strip() for x in sel.split(",")]]
    assert hits, selector
    return " ".join(hits)


def test_status_items_sit_in_one_wrapping_row_with_the_label_above_the_pill():
    css = (HERE.parent / "trading_agent/ui/next/styles/pages.css").read_text(encoding="utf-8")
    row = _rule(css, ".ov-status-list")
    assert re.search(r"flex-direction:\s*row\b", row) and re.search(r"flex-wrap:\s*wrap\b", row), row
    item = _rule(css, ".ov-status-list li")
    assert re.search(r"flex-direction:\s*column\b", item) and not re.search(r"justify-content:\s*space-between", item), item


# ---- the Portfolio's second half: allocation, news, returns, dividends, realised profit and the report import -----------------------------
def test_allocation_news_and_report_fixtures_are_what_the_engine_builds(tmp_path):
    """The two fixture files are rebuilt from the engine's own functions (portfolio_analysis.analyse, App.portfolio_news,
    report_analysis, groww_reports, App.import_groww_report) over invented input and must match to the last digit."""
    from tests import next_portfolio_answers as built
    want = built.build(tmp_path)
    for name, body in want.items():
        assert_same(_load(PF / f"{name}.json"), json.loads(json.dumps(body)), name)


def test_the_report_import_limit_is_inside_what_the_engine_accepts():
    """The page refuses a file before sending it; its limit must be one the engine would not refuse in turn: a decoded report of at most
    groww_reports.MAX_REPORT_BYTES, sent as base64 inside a body of at most REPORT_POST_BYTES (so about 3 MB, not the plan's 10 MB)."""
    from trading_agent import groww_reports as gr
    from trading_agent.ui import REPORT_POST_BYTES
    src = (HERE.parent / "trading_agent/ui/next/pages/portfolio-model.js").read_text(encoding="utf-8")
    m = re.search(r"MAX_IMPORT_BYTES\s*=\s*([\d_*\s]+);", src)
    assert m, "MAX_IMPORT_BYTES is not set in portfolio-model.js"
    limit = eval(m.group(1).replace("_", ""), {"__builtins__": {}})  # noqa: S307 - a literal like 3 * 1000 * 1000 from our own file
    assert 0 < limit <= gr.MAX_REPORT_BYTES
    body = 4 * ((limit + 2) // 3) + len('{"name":"","data":""}') + 200   # base64, the JSON around it and a 200-character name
    assert body <= REPORT_POST_BYTES


def test_the_import_refusals_the_page_shows_are_the_engines_words(tmp_path):
    from tests import next_portfolio_answers as built
    refused = _load(PF / "portfolio-reports.json")["import_refused"]
    assert refused["not_a_report"]["__error"]["message"] == "report.pdf: send Groww's Dividend Report (PDF) or Stocks P&L report (xlsx)"
    assert refused["broken"]["__error"]["message"] == "the file did not arrive intact; try again"
    assert built.build(tmp_path)["portfolio-reports"]["import_refused"] == refused
