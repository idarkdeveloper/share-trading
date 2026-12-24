"""The research services and the AI research page (stage 6) through a Node harness: fakes for the network, no browser, no DOM.
The fixture `tests/fixtures/next/research.json` is rebuilt here from the engine's own code and compared to the last digit."""
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

from tests.next_fixture_compare import assert_same

import pytest

HERE = Path(__file__).parent
FIXTURE = HERE / "fixtures" / "next" / "research.json"
NEXT = HERE.parent / "trading_agent" / "ui" / "next"


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_research_services_and_page_in_node_harness(tz):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_research_harness.js")], capture_output=True, text=True, encoding="utf-8",
                       env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 95


def _fx():
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def test_research_fixture_is_what_the_engine_builds(tmp_path):
    """The saved file is rebuilt from App.snapshot over a state file written by State, and score_recommendations over invented bars, to the last digit."""
    from tests import next_research_answers as built
    want = built.build(tmp_path)["research"]
    assert_same(_fx(), json.loads(json.dumps(want)))


def test_research_fixture_shapes_are_the_engines_shapes(tmp_path):
    from trading_agent.quiver import DisclosedTrade
    from trading_agent.scorecard import HORIZONS, score_recommendations
    fx = _fx()
    st = fx["state"]
    assert set(st) == {"now", "page", "settings", "connections", "halt", "deals", "recommendations", "runs"} and st["page"] == "live" and st["halt"] is None
    assert set(st["deals"][0]) == (set(DisclosedTrade("a", "b", "c", "d", "e", "f", "g", {}).to_dict()) - {"raw"}) | {"status", "client_type", "who"}
    # the recommendation record is built inline by the agent's send_recommendation tool; `at` is added by State.record_recommendation, `index` and `dismissed` by the dashboard
    base = {"at", "action", "ticker", "headline", "rationale", "confidence", "suggested_notional_usd", "currency", "investor", "index"}
    assert all(set(r) in (base, base | {"dismissed"}) for r in st["recommendations"])
    assert [r["index"] for r in st["recommendations"]] == sorted((r["index"] for r in st["recommendations"]), reverse=True)   # newest first
    assert sum(1 for r in st["recommendations"] if r.get("dismissed")) == 1
    assert {r["action"] for r in st["recommendations"]} == {"buy", "sell", "watch", "hold"} and any(r["ticker"] == "PORTFOLIO" for r in st["recommendations"])
    assert any("<img" in r["rationale"] for r in st["recommendations"])
    assert any("<i>" in d["size"] for d in st["deals"]) and any("<i>" in str(r.get("model")) for r in st["runs"]) and any("<script>" in str(r["error"]) for r in fx["scorecard"]["rows"])   # hostile engine text in a deal, a run and an error
    early = [d for d in st["deals"] if d["transaction_date"] < "2026-09-01" and d["ticker"] == "SAMPLE-A"]
    assert early and any(d["transaction_date"] > "2026-09-05" and d["ticker"] == "SAMPLE-A" for d in st["deals"])   # a deal before the first SAMPLE-A call and some after
    assert [r["at"] for r in st["runs"]] == sorted((r["at"] for r in st["runs"]), reverse=True)   # newest first
    shapes = {frozenset(k for k in r if k != "at") for r in st["runs"]}
    full = frozenset({"new_trades", "recommendations", "orders", "model", "refusal", "fallback_used", "stop", "usage"})
    assert shapes == {frozenset({"new_trades", "baseline"}), frozenset({"new_trades", "skipped"}), frozenset({"new_trades", "dry_run"}), full}
    assert {r["stop"] for r in st["runs"] if "stop" in r} == {"end_turn", "refusal", "step_limit", "max_tokens"}
    assert any(r["usage"]["cost_usd"] is None for r in st["runs"] if "usage" in r) and any(isinstance(r["usage"]["cost_usd"], float) for r in st["runs"] if "usage" in r)   # an unknown model has no cost, a priced one has
    assert all(set(r["usage"]) == {"requests", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "cost_usd"} for r in st["runs"] if "usage" in r)
    assert fx["approvals"] == {"on": False}
    # the scorecard: the engine's own key sets, tried on one invented recommendation
    class Bars:
        def history(self, sym, rng):
            return [{"date": f"2026-01-{d:02d}", "close": 100.0 + d, "adj_close": 100.0 + d, "volume": 1} for d in range(1, 29)]
    probe = score_recommendations([{"at": "2026-01-01T04:00:00+00:00", "action": "buy", "ticker": "SAMPLE-A", "confidence": "low", "headline": "h", "investor": ""}], Bars(), horizons=HORIZONS)
    sc = fx["scorecard"]
    assert set(sc) == {"summary", "rows"} and set(sc["summary"]) == set(probe["summary"]) - {"by_benchmark"} | {"by_benchmark"}
    keys = set(probe["rows"][0]) | {"benchmark_note"}
    assert all(set(r) <= keys and set(probe["rows"][0]) - {"error", "benchmark_note"} <= set(r) | {"cost", "entry_date", "entry_price"} for r in sc["rows"] if not r["error"] or r["returns"])
    assert set(sc["summary"]["horizons"]) == set(HORIZONS) and sc["summary"]["per_universe"] is True and sc["summary"]["benchmark"] == "own index fund"
    by = sc["summary"]["by_action"]
    assert set(by) == {"buy", "sell", "watch", "hold"} and all(set(h) == {"5", "20", "60"} for h in by.values())
    assert all(set(v) >= {"n", "mean_excess", "median_excess"} for h in by.values() for v in h.values())
    assert all("hit_rate" not in v for a in ("watch", "hold") for v in by[a].values())   # watch and hold are reported, not scored
    # the states the track record must show
    rows = {(r["ticker"], r["action"], r["at"][:10]): r for r in sc["rows"]}
    below = rows[("SAMPLE-B", "buy", "2026-11-10")]
    assert below["returns"]["20"] > 0 and below["excess"]["20"] > 0 and below["correct"]["20"] is False and below["correct"]["60"] is None   # beat its index, not its cost: wrong
    assert rows[("SAMPLE-A", "buy", "2026-09-01")]["correct"] == {"5": True, "20": True, "60": True}
    assert rows[("SAMPLE-C", "sell", "2026-09-03")]["correct"]["20"] is True and rows[("SAMPLE-C", "sell", "2026-09-03")]["excess"]["20"] < 0
    assert all(v is None for v in rows[("SAMPLE-D", "watch", "2026-09-04")]["correct"].values())
    assert rows[("SAMPLE-E", "buy", "2026-12-10")]["error"] is None and all(v is None for v in rows[("SAMPLE-E", "buy", "2026-12-10")]["excess"].values())   # too recent
    assert rows[("SAMPLE-F", "buy", "2026-09-10")]["error"].startswith("RuntimeError: ")                                                                     # its history raised
    assert rows[("SAMPLE-C", "sell", "2026-12-14")]["error"] == "no trading day after the recommendation yet"
    import inspect
    import re
    assert "no trading day after the recommendation yet" in inspect.getsource(score_recommendations)   # the engine's own words, which the page reads as "too recent"
    assert re.search(r'TOO_RECENT_ERROR = "no trading day after the recommendation yet"', (NEXT / "pages" / "research-model.js").read_text(encoding="utf-8"))
    assert 'PORTFOLIO' in (NEXT.parent.parent / "agent.py").read_text(encoding="utf-8") and "offer_for_recommendation" in (NEXT.parent.parent / "agent.py").read_text(encoding="utf-8")
    assert not any(r["ticker"] == "PORTFOLIO" for r in sc["rows"])   # a general note is not scored
    assert fx["scorecard_empty"]["rows"] == [] and fx["scorecard_empty"]["summary"]["recommendations"] == 0 and fx["state_empty"]["recommendations"] == [] and fx["state_empty"]["runs"] == []


def test_the_builder_never_builds_a_groww_broker_or_reads_the_network(tmp_path, monkeypatch):
    """A guard on the builder itself: any attempt to open a socket or to make a Groww broker fails the build."""
    import socket

    def refuse(*a, **k):
        raise AssertionError("the research builder reached for the network")
    monkeypatch.setattr(socket.socket, "connect", refuse)
    from trading_agent import runner
    monkeypatch.setattr(runner, "make_broker", lambda *a, **k: (_ for _ in ()).throw(AssertionError("the research builder made a broker")))
    from tests import next_research_answers as built
    assert built.build(tmp_path / "again")["research"]["approvals"] == {"on": False}
    src = (HERE / "next_research_answers.py").read_text(encoding="utf-8")
    assert not re.search(r"""broker\s*=\s*["']groww|make_broker|build_deps""", src)


def test_the_page_reads_only_and_stays_within_its_files():
    page = (NEXT / "pages" / "research.js").read_text(encoding="utf-8")
    model = (NEXT / "pages" / "research-model.js").read_text(encoding="utf-8")
    perm = (NEXT / "pages" / "permission.js").read_text(encoding="utf-8")
    for name, text in (("research.js", page), ("research-model.js", model), ("permission.js", perm)):
        code = "\n".join(line.split("//")[0] for line in text.splitlines())
        for banned in (".post(", "fetch(", "XMLHttpRequest", "localStorage", "sessionStorage", "document.cookie", "eval(", "new Function", "/api/", "Paper trading only"):
            assert banned not in code, f"{name} holds {banned!r}"
    assert "Execute" not in page and "Buy now" not in page and "Paper buy" not in page
    html = (NEXT / "index.html").read_text(encoding="utf-8")
    assert html.index("pages/permission.js") < html.index("pages/overview-model.js") < html.index("pages/research-model.js") < html.index("pages/research.js")


# ---- part 2: the stock look-up and the stock drawer ---------------------------------------------------------------------------------
STOCK = HERE / "fixtures" / "next" / "research-stock.json"


def _stock():
    return json.loads(STOCK.read_text(encoding="utf-8"))


def test_research_stock_fixture_is_what_the_engine_builds(tmp_path):
    """Rebuilt from App.search / App.lookup / App.announcements, the stock service, candles.build_candles, news.news_for and the two books' view(symbol)."""
    from tests import next_research_answers as built
    assert_same(_stock(), json.loads(json.dumps(built.build(tmp_path)["research-stock"])))


def test_research_stock_fixture_shapes_are_the_engines_shapes(tmp_path):
    from trading_agent import big_money, insider_watch, news, nse
    from trading_agent.candles import build_candles
    from trading_agent.quiver import DisclosedTrade
    fx = _stock()
    assert all(set(o) == {"symbol", "name", "score"} for k in ("search", "search_one") for o in fx[k]) and fx["search_none"] == []
    base = {"ticker", "name", "momentum", "matched_from", "momentum_summary", "announcements", "announcements_error", "price", "band", "band_note", "band_skip",
            "filter_flags", "filter_block", "filter_reasons", "filters_note"}   # App.lookup for an Indian stock, minus the year of closes the page does not read
    assert set(fx["lookup"]) == base | {"position"} and set(fx["lookup_band"]) == base == set(fx["lookup_unpriced"])
    assert fx["lookup"]["position"].keys() == {"qty", "avg_entry_price", "stop", "stop_type", "stop_label", "paper"} and fx["lookup"]["position"]["paper"] is True
    assert fx["lookup"]["price"] == 112.5 and fx["lookup_unpriced"]["price"] is None and fx["lookup_band"]["band_skip"] is True and fx["lookup_band"]["filter_block"] is True
    assert {"ret_1m", "ret_3m", "ret_6m", "ret_12m", "ret_12_1", "pct_from_52w_high", "above_200dma", "verdict", "as_of"} <= set(fx["lookup"]["momentum"])
    assert fx["lookup"]["momentum"]["above_200dma"] is True and fx["lookup_band"]["momentum"]["above_200dma"] is None and fx["lookup_band"]["momentum"]["ret_6m"] is None
    assert fx["lookup_band"]["filters_note"].startswith("filter data unavailable")
    st = fx["stock"]
    assert set(st) == {"ticker", "exchange", "name", "fund", "price", "week52", "fundamentals", "fetched_at", "error", "errors"} and isinstance(st["fetched_at"], float)
    assert set(st["price"]) == {"last", "open", "prev_close", "day_low", "day_high", "volume", "change", "change_pct", "at"}
    assert {"market_cap_text", "pe", "industry_pe", "pb", "eps", "roe", "dividend_yield", "debt_to_equity", "book_value", "face_value"} <= set(st["fundamentals"])
    assert set(fx["candles"]["6M"]) == set(build_candles("SAMPLE-A", "6M", [], None)) - {"error"} and all(set(b) == {"time", "open", "high", "low", "close", "volume"} for b in fx["candles"]["6M"]["bars"])
    assert fx["candles_empty"]["error"] == "price history unavailable" and fx["candles_empty"]["bars"] == []
    assert fx["news"]["items"] and all(set(i) == {"id", "title", "link", "source", "published", "sentiment", "event", "confidence"} for i in fx["news"]["items"])
    assert any(i["link"].startswith("javascript:") for i in fx["news"]["items"]) and all(i["link"].startswith(("http://news.example.invalid", "https://news.example.invalid", "javascript:")) for i in fx["news"]["items"])
    assert set(fx["news"]) == {"items", "errors", "tagger", "ticker"}
    row = nse._norm_announcement({})
    assert all(set(a) == set(row) for a in fx["announcements"]["announcements"]) and set(fx["announcements"]) == {"ticker", "exchange", "announcements", "error"}
    assert [a["file"] for a in fx["announcements"]["announcements"]] == ["https://nsearchives.example.invalid/corp/sample-a-board.pdf", "//evil.example/redirect.pdf", ""]
    assert fx["announcements"]["announcements"][0]["at"] == "2026-12-12 17:45:02"   # NSE's own text, no zone
    assert fx["announcements_error"]["announcements"] == [] and fx["announcements_error"]["error"]
    ins = insider_watch.compact(DisclosedTrade("insider", "x", "SAMPLE-A", "Purchase", "2026-12-10", "2026-12-11", "1 sh (₹1)", {}))
    assert ins is not None and all(set(t) == set(ins) for t in fx["insider_for"]["trades"]) and set(fx["insider_for"]) == {"updated", "days", "error", "min_value", "symbol", "trades"} and fx["insider_empty"]["trades"] == []
    fund = big_money.compact(DisclosedTrade("bulk", "Sample Mutual Fund One", "SAMPLE-A", "Purchase", "2026-12-09", "2026-12-09", "1 sh @ ₹1", {}, "NSE"))
    assert fund is not None and all(set(t) == set(fund) for t in fx["funds_for"]["trades"]) and {t["exchange"] for t in fx["funds_for"]["trades"]} == {"NSE", "BSE"}
    # the engine's error shapes: a failed Yahoo read, a failed feed, a feed that failed in part, and a book kept from an earlier read with the latest error beside it
    assert fx["stock_error"]["error"].startswith("RuntimeError: ") and all(v is None for v in fx["stock_error"]["price"].values()) and fx["stock_error"]["fundamentals"] is None
    assert fx["news_error"]["items"] == [] and fx["news_error"]["errors"] and set(fx["news_error"]) == set(fx["news"])
    assert len(fx["news_partial"]["items"]) == 1 and fx["news_partial"]["errors"]
    assert fx["insider_error"]["error"] and len(fx["insider_error"]["trades"]) == 1 and set(fx["insider_error"]) == set(fx["insider_for"])
    assert set(news.news_for("S", "n", type("F", (), {"fetch_company": staticmethod(lambda s, n: ([], []))})(), type("T", (), {"name": "none"})(), None)) == {"items", "errors", "tagger"}


def test_the_stock_drawer_and_lookup_are_wired_and_read_only():
    html = (NEXT / "index.html").read_text(encoding="utf-8")
    order = ["pages/research-model.js", "pages/stock-model.js", "pages/research-stock.js", "pages/research.js"]
    assert [html.index(o) for o in order] == sorted(html.index(o) for o in order) and "styles/research.css" in html
    css = (NEXT / "styles" / "research.css").read_text(encoding="utf-8")
    assert not re.search(r"#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(", css), "fills come from the tokens"
    stock = (NEXT / "pages" / "research-stock.js").read_text(encoding="utf-8")
    assert stock.count("Research.lookup(") == 1   # the look-up is sent from one place only: the explicit submit


# ---- stage 9b, part 2: dismiss and restore, the position size and the trade cost -------------------------------------------------------
SENDS = HERE / "fixtures" / "next" / "research-sends.json"


def _sends():
    return json.loads(SENDS.read_text(encoding="utf-8"))


def test_the_research_sends_fixture_is_what_the_engine_builds(tmp_path):
    """Rebuilt by sending the same requests to the real handler over a real App on invented input, to the last digit. The build itself fails on any Groww client, any broker
    or notifier the engine tries to make and any connection that leaves this machine."""
    from tests import next_research_sends_answers as built
    assert_same(_sends(), built.build(tmp_path))


def test_the_research_sends_builder_asks_the_live_address_and_guards_itself():
    src = (HERE / "next_research_sends_answers.py").read_text(encoding="utf-8")
    assert not re.search(r"""broker\s*=\s*["']groww|groww_live_orders\s*=\s*True|use_groww|build_deps|requests\.|urlopen""", src)
    for wire in ('boom("groww.GrowwBroker")', 'boom("runner.make_broker")', 'boom("ui.make_broker")', "with guarded()", "assert_no_trips()"):
        assert wire in src, wire
    code = "\n".join(line.split("#")[0] for line in src.splitlines())
    assert '"/demo' not in code, "every answer is asked of the Live address, as the shell asks it"
    assert sorted(set(re.findall(r'(?:post|get)\("(/api/[a-z]+)', code))) == ["/api/costs", "/api/dismiss", "/api/restore", "/api/size"]


def test_the_research_sends_fixture_shapes_are_the_engines_shapes():
    import inspect
    from trading_agent import costs, risk, ui
    from trading_agent.state import State
    from tests import next_research_sends_answers as built
    fx = _sends()
    assert set(fx) == {"state", "state_dismissed", "state_restored", "dismiss_ok", "dismiss_again", "restore_ok", "restore_not_dismissed", "dismiss_bad_index", "restore_bad_index",
                       "dismiss_no_index", "size_ok", "size_zero", "size_will_not", "size_unknown", "size_no_ticker", "costs_ok", "costs_small", "costs_zero", "costs_not_a_number"}
    # the two sends: the engine answers {"ok": true} or {"ok": false} and nothing else; a body with no index is the handler's 400
    post = inspect.getsource(ui.make_handler)
    assert 'self._json({"ok": app.dismiss(int(body["index"]))})' in post and 'self._json({"ok": app.restore(int(body["index"]))})' in post
    assert fx["dismiss_ok"] == fx["dismiss_again"] == fx["restore_ok"] == {"ok": True}
    assert fx["restore_not_dismissed"] == fx["dismiss_bad_index"] == fx["restore_bad_index"] == {"ok": False}
    assert fx["dismiss_no_index"] == {"__error": {"status": 400, "message": "'index'"}}
    # the three states: the Live page's, with every recommendation numbered by the engine, newest first; a dismiss changes one mark and a restore takes it away again
    snapshot = inspect.getsource(ui.App.snapshot)
    for name in ("state", "state_dismissed", "state_restored"):
        st = fx[name]
        assert set(st) == set(built.STATE_KEEP) and set(st["settings"]) == set(built.SETTINGS_KEEP) and all(f'"{k}":' in snapshot for k in built.STATE_KEEP + built.SETTINGS_KEEP), name
        assert st["page"] == "live" and st["live_orders"] is False and st["settings"]["mode"] == "recommend" and st["account"]["paper"] is True, name
        assert [r["index"] for r in st["recommendations"]] == list(range(len(built.RECS) - 1, -1, -1)), name
        for r in st["recommendations"]:
            stored = built.RECS[r["index"]]
            assert {k: v for k, v in r.items() if k not in ("index", "dismissed")} == stored and set(r) - set(stored) <= {"index", "dismissed"}, (name, r["index"])
    marks = {name: {r["index"] for r in fx[name]["recommendations"] if r.get("dismissed") is True} for name in ("state", "state_dismissed", "state_restored")}
    assert marks == {"state": {built.DISMISSED}, "state_dismissed": {built.DISMISSED, built.TO_DISMISS}, "state_restored": {built.DISMISSED}}
    assert all("dismissed" not in r or r["dismissed"] is True for name in marks for r in fx[name]["recommendations"]), "the engine writes the mark as true and removes the key on a restore"
    assert fx["state_restored"] == fx["state"]
    assert "recs[index][\"dismissed\"] = True" in inspect.getsource(State.dismiss_recommendation) and 'recs[index].pop("dismissed", None)' in inspect.getsource(State.restore_recommendation)
    kinds = {(r["action"], r["suggested_notional_usd"] > 0, r.get("dismissed") is True) for r in fx["state"]["recommendations"]}
    assert {("buy", True, False), ("sell", True, False), ("buy", False, False), ("sell", False, False), ("buy", True, True), ("watch", False, False)} <= kinds
    # the size: risk.position_size plus what App.size_quote adds; the round-trip cost is costs.cost_quote_for
    sized = set(risk.position_size(100000.0, 250.0, 6.0)) | {"ticker", "equity", "name"}
    quote = costs.cost_quote_for("in", 1000.0)
    assert set(fx["size_ok"]) == sized | {"round_trip_cost"} and set(fx["size_ok"]["round_trip_cost"]) == set(quote) and fx["size_ok"]["qty"] > 0
    assert set(fx["size_zero"]) == sized and fx["size_zero"]["qty"] == 0 and fx["size_zero"]["notional"] == 0.0 and "reason" not in fx["size_zero"], "no shares, and no reason: the price is above the cap"
    assert set(fx["size_will_not"]) == set(risk.position_size(100000.0, 0.0, None)) | {"ticker", "equity", "name"} == {"qty", "notional", "reason", "ticker", "equity", "name"}
    assert fx["size_will_not"]["reason"] == risk.position_size(100000.0, 0.0, None)["reason"] == "no price or equity" and fx["size_will_not"]["qty"] == 0
    assert fx["size_unknown"]["__error"]["status"] == 400 and built.UNKNOWN in fx["size_unknown"]["__error"]["message"]
    assert fx["size_no_ticker"] == {"__error": {"status": 400, "message": "ticker required"}} and 'raise ValueError("ticker required")' in post
    # the trade cost
    assert set(fx["costs_ok"]) == set(fx["costs_small"]) == set(quote) and fx["costs_ok"]["model"] == "india_delivery" and fx["costs_ok"]["amount"] == 25000.0
    breakdown = set(costs.cost_model_for("in").breakdown("buy", 1000.0))
    assert set(fx["costs_ok"]["buy"]) == set(fx["costs_ok"]["sell"]) == breakdown and {"charges", "slippage", "total"} <= breakdown
    assert fx["costs_zero"] == {"__error": {"status": 400, "message": "amount must be positive"}} and 'raise ValueError("amount must be positive")' in inspect.getsource(costs.cost_quote_for)
    assert fx["costs_not_a_number"]["__error"]["status"] == 400


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_the_part_2_models_in_node_harness(tz):
    """Task 4: the dismiss, restore and paper-button parts of the research model and the whole tools model (position size, trade cost, the hand-offs), on the fixtures above.
    No browser, no DOM, no network. (tests/test_next_date_independence.py runs the same harness with the date moved to 2031.)"""
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_tools_harness.js")], capture_output=True, text=True, encoding="utf-8", env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 25


def test_the_tools_model_is_loaded_once_before_the_pages_that_will_use_it_and_names_no_address():
    html = (NEXT / "index.html").read_text(encoding="utf-8")
    assert html.count('src="/next/static/pages/tools-model.js"') == 1
    at = html.index
    assert at("components/format.js") < at("state/address.js") < at("pages/practice-model.js") < at("pages/tools-model.js") < at("pages/practice.js") < at("pages/research-model.js") < at("pages/research.js")
    model = (NEXT / "pages" / "tools-model.js").read_text(encoding="utf-8")
    assert model.count("//#region registration") == 1 and model.count("//#endregion registration") == 1 and 'publish("ToolsModel", Object.freeze({' in model
    for banned in ("/api/", "/demo", "fetch(", "XMLHttpRequest", "localStorage", "sessionStorage", "document.cookie", "eval(", "new Function", "new Date", "Date.now", "Paper trading only"):
        assert banned not in model, banned
    # the sentences of part 2 are written once each, in the two models
    research = (NEXT / "pages" / "research-model.js").read_text(encoding="utf-8")
    for words in ('"Hides it in Live and Practice."', '"The list changed. It has been read again."', '"Not changed: the list had moved."', '"Not known: the list is being read again."', '"Restored."'):
        assert research.count(words) == 1, words
    for words in ('"Sized on the practice account"', '"Sized on the real Groww account"', '"Use in paper order"', '"Practice buy"', '"Practice sell"'):
        assert model.count(words) == 1, words
    texts = {f.relative_to(NEXT).as_posix(): f.read_text(encoding="utf-8") for f in NEXT.rglob("*.js")}
    # (tasks 5 to 8) the pages that use it: the practice order form reads a hand-off with it, the AI research page hands it to its look-up and drawer, and the tools draw from it
    assert sorted(k for k, t in texts.items() if re.search(r"(?<![A-Za-z])ToolsModel\b", t)) == ["pages/practice.js", "pages/research-tools.js", "pages/research.js", "pages/tools-model.js"]
    assert texts["pages/research.js"].count("ToolsModel") == 1 and "Tools: I.ToolsModel," in texts["pages/research.js"]


# ---- stage 9b, part 2, tasks 5 to 8: what a person sees (Dismiss and Restore, the paper order of a card, the hand-offs, the two tools) -------------
@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_the_part_2_pages_in_node_harness(tz):
    """The real pages, models, services and client over a document model and a fake fetch: a dismiss is sent once after a fresh read and a match, a moved list sends nothing,
    an unanswered send is not known and never repeated; the paper order of a card exists in Practice only and goes through the practice order path; a hand-off fills the
    form once and cleans the address; the size follows the view; refused inputs ask nothing. (tests/test_next_date_independence.py runs it with the date moved to 2031.)"""
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_research_sends_harness.js")], capture_output=True, text=True, encoding="utf-8", env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 29


def _js(text):
    """The source without its comments."""
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    return "\n".join(re.sub(r"(^|\s)//.*$", r"\1", line) for line in text.splitlines())


def test_the_research_page_sends_a_dismiss_in_one_place_after_the_fresh_read_and_the_match():
    page = (NEXT / "pages" / "research.js").read_text(encoding="utf-8")
    code = _js(page)
    assert code.count("Research.dismiss(") == 1 and code.count("Research.restore(") == 1 and len(re.findall(r"\bResearch\.(?:dismiss|restore)\b", code)) == 4, \
        "each is called once (the other two mentions only ask whether the service has them)"
    assert code.count("try { p = Promise.resolve(kind === \"restore\" ? Research.restore(index) : Research.dismiss(index)); } catch (e) { p = Promise.reject(e); }") == 1
    send = code[code.index("function sendFor(kind, index) {"):code.index("function paperFor(index) {")]
    assert "Research.dismiss(" in send and "Research.restore(" in send
    # the order inside it: the lock, the card as drawn, the mark, the fresh read, the two reasons to send nothing, and only then the request
    marks = ["if (!alive || !canSend || locked() ||", "var c = cardAt(index, kind === \"restore\");", "mark.out = {index: index, kind: kind, owner: mine};", "readFresh().then(function (fresh) {",
             "if (!here()) { mark.out = null; tell(null); return; }", "if (fresh === null) {", "if (!Model.sameRecommendation(c, fresh)) { done(Model.listChanged(), fresh); return; }", "Research.dismiss(index)"]
    at = [send.index(m) for m in marks]
    assert at == sorted(at), "nothing is sent before the fresh read and the model's match"
    assert len(re.findall(r"mark\.out = (?!null)", code)) == 1 and "function locked() { var v = paperView(); return mark.out !== null || (v !== null && v.locked === true); }" in code
    assert "deps.freshState()" in code and code.count("deps.freshState(") == 1 and "Model.dismissOutcome(" in send and "Model.restoreOutcome(" in send and "Model.LIST_UNREAD" in send
    # nothing can repeat the send by itself: the only timer is the page's regular READ of the state, and no loop or retry stands around the request
    assert not re.search(r"\bsetTimeout\b|\brequestAnimationFrame\b|\bwhile\s*\(|\bresend\b", send) and "retry" not in send
    assert code.count("deps.setInterval(") == 1 and "cycleState(false)" in code[code.index("deps.setInterval("):code.index("deps.setInterval(") + 120]
    # no browser box, no confirmation of its own, no address
    assert not re.search(r"(?<![\w.])(?:confirm|alert|prompt)\s*\(", code) and "/api/" not in page and "/demo" not in page
    assert "numberOf(sd.getAttribute(\"data-index\"))" in code and 'function numberOf(text) { return typeof text === "string" && /^[0-9]{1,15}$/.test(text) ? Number(text) : null; }' in code, \
        "a button's number is digits only: an empty or odd attribute is never 0"


def test_the_paper_order_of_a_card_goes_through_the_practice_order_path_and_exists_in_practice_only():
    page = (NEXT / "pages" / "research.js").read_text(encoding="utf-8")
    code = _js(page)
    assert code.count("paper.place(") == 1 and code.count("deps.paper(") == 1 and "PracticeService.order" not in page and ".order(" not in code, "the page has no order call of its own"
    paper = code[code.index("function paperFor(index) {"):code.index("function onPaper() {")]
    assert paper.index("if (!alive || !practiceView || !paper || locked() ||") < paper.index("var c = cardAt(index, false), b = c ? paperOf(c) : null;") < paper.index('paper.place("card:" + index, b.body);')
    assert "if (!practiceView || !paper || typeof c.index !== \"number\") return null;" in code and "var b = Model.paperButton(c, practiceRes), v = paperView();" in code, \
        "the button and its body are the model's, from the practice state alone"
    assert code.count("if (practiceView && typeof deps.paper === \"function\") {") == 1, "the order path is made only while Practice is the account shown"
    assert code.count("deps.practiceState(") == 1 and "if (!practiceView || !paper || typeof deps.practiceState !== \"function\") return Promise.resolve();" in code, "and the practice state is read only then"
    # what the registration hands over, and nothing wider: two reads of the practice service, the shell's two shared reads, the order path
    reg = page[page.index("I.App.register(\"research\""):]
    assert sorted(set(re.findall(r"I\.PracticeService\.(\w+)\(", reg))) == ["lookup", "size"] and sorted(set(re.findall(r"I\.PracticePage\.(\w+)\(", reg))) == ["orders"]
    assert sorted(set(re.findall(r"I\.App\.(\w+)\(", reg))) == ["account", "practiceState", "register", "state", "stateData"]
    assert "freshState: function () { return I.App.state({fresh: true}); }" in reg


def test_the_tools_file_only_reads_is_in_the_hard_form_and_is_loaded_once_before_the_page():
    html = (NEXT / "index.html").read_text(encoding="utf-8")
    assert html.count('src="/next/static/pages/research-tools.js"') == 1
    at = html.index
    assert at("pages/tools-model.js") < at("pages/research-stock.js") < at("pages/research-tools.js") < at("pages/research.js")
    src = (NEXT / "pages" / "research-tools.js").read_text(encoding="utf-8")
    assert src.count("//#region registration") == 1 and src.count("//#endregion registration") == 1 and 'publish("ResearchTools", Object.freeze({' in src
    m = re.search(r"//#region registration\n(.*?)//#endregion registration", src, flags=re.S)
    outside = _js(src.replace(m.group(0), ""))
    assert not re.search(r"\bwindow\b|\bdocument\b|\bIDEV\b|\bglobalThis\b|\brequire\b|\bmodule\b|\bnavigator\b|\blocation\b|\bhistory\b", outside)
    for banned in ("/api/", "/demo", "fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket", ".post(", "Post(", "Api.", "localStorage", "sessionStorage", "document.cookie", "eval(", "new Function", "new Date", "Date.now",
                   "innerHTML", "<form", ".submit(", "setTimeout", "setInterval", "dismiss", "restore", ".order(", "Paper trading only", "`"):
        assert banned not in src, banned
    assert re.findall(r'\blink\("(\w+)"', outside) == ["Section", "Format", "ToolsModel"] and sorted(set(re.findall(r"\b(\w+Service)\b", src))) == []
    # the two reads, each asked in one place and only from a press; the practice size is the handed-in read and the Live one is never its stand-in
    assert outside.count("Research.size(") == 1 and outside.count("Research.costs(") == 1 and outside.count("deps.practiceSize(") == 1 and sorted(set(re.findall(r"\bResearch\.(\w+)", outside))) == ["costs", "size"]
    assert "return read(size, function () { return practice ? deps.practiceSize(sym) : Research.size(sym); }, paintSize);" in outside
    assert outside.index("if (sym === null) { size.note = Tools.BAD_SYMBOL;") < outside.index("if (practice && typeof deps.practiceSize !== \"function\") { size.note = Tools.NO_PRACTICE_SIZE;") < outside.index("return read(size,")
    assert outside.index("if (amount === null) { cost.note = Tools.BAD_AMOUNT;") < outside.index("return read(cost,")
    assert sorted(set(re.findall(r"\b(askSize|askCost)\(\)", outside))) == ["askCost", "askSize"] and len(re.findall(r"\baskSize\(\)", outside)) == 3 and len(re.findall(r"\baskCost\(\)", outside)) == 3, \
        "each is defined once and called from a press and from Enter, nowhere else"
    # nothing is worked out: no arithmetic on a figure (the only operators are the sequence number's)
    bare = re.sub(r'"(?:[^"\\]|\\.)*"|\'(?:[^\'\\]|\\.)*\'', '""', outside)
    assert not re.search(r"[^=!<>+]\s[*/-]\s|\bMath\.|toFixed|parseFloat|parseInt", bare), "arithmetic in research-tools.js"
    assert sorted(set(re.findall(r"(\+\+\w+|\w+\+\+)", bare))) == ["++seq", "seq++"]
    # everything drawn from an answer is escaped; the links are the model's own addresses
    assert 'function esc(v) { return F.esc(F.shown(v)); }' in outside and 'href="\' + F.esc(m.handoff) + \'"' in outside and "esc(Tools.USE_IN_ORDER)" in outside
    assert not re.search(r"\+ (?:m|r|d|a|size|cost)\.[\w.]+ \+", outside.replace("m.total + \" (\" + m.totalRate + \")\"", "").replace("m.charges + (m.chargesRate !== null ? \" (\" + m.chargesRate + \")\" : \"\")", "").replace('"Working out a size for " + size.symbol + "…"', "")), \
        "(those three are joined into text that esc() or said() then escapes)"


def test_the_hand_off_links_and_the_new_controls_are_thumb_sized_and_use_tokens_only():
    css = (NEXT / "styles" / "research.css").read_text(encoding="utf-8")
    bare = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    assert not re.search(r"#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|gradient|url\(|@import|!important", bare)
    assert re.search(r"\.rs-link \{[^}]*min-height: 44px; min-width: 44px;[^}]*text-decoration: underline", bare) and ".rs-link:focus-visible { outline: 2px solid var(--accent)" in bare
    stock = (NEXT / "pages" / "research-stock.js").read_text(encoding="utf-8")
    assert stock.count('class="rs-link"') == 2 and "target=" not in stock[stock.index("function handoffLinks("):stock.index("// ---- the look-up card")], "the two links open in place"
    assert "Tools.handoff(\"buy\", code)" in stock and "Tools.handoff(\"sell\", code)" in stock and "/api/" not in stock.replace("GET /api/lookup", "").replace("GET /api/search", ""), "the addresses are the model's"
    assert stock.count("Research.lookup(") == 1 and ".post(" not in stock and "dismiss(" not in stock and ".order(" not in stock, "the look-up and the drawer still only read"
    # the buttons of a card are the shell's .ov-button (44 px, with a focus ring)
    page = (NEXT / "pages" / "research.js").read_text(encoding="utf-8")
    assert page.count('<button type="button" class="ov-button" data-rs-send="') == 1 and page.count('<button type="button" class="ov-button rs-paper" data-rs-paper="') == 1



# ---- whose holding the look-up answers with --------------------------------------------------------------------------------------------
def test_the_lookup_position_is_the_practice_account_s_and_a_real_broker_gives_none(tmp_path):
    """`position` in /api/lookup: with a paper account behind the Live address it is that account's holding, marked paper; with a real broker there (a stand-in that holds the
    same stock) there is no position at all; the practice side answers with the practice account's own holding either way."""
    import sys
    sys.path.insert(0, str(HERE))
    try:
        import next_research_answers as built
    finally:
        sys.path.pop(0)
    from trading_agent.broker import LocalPaperBroker, Position
    from trading_agent.ui import App

    class Prices:
        def history(self, sym, rng):
            return []

        def latest_price(self, sym):
            return 100.0

    class RealBroker:
        name = "a real broker (stand-in)"

        def positions(self):
            return [Position("SAMPLE-A", 7, 90.0)]

        def latest_price(self, sym):
            return 100.0

    paper = LocalPaperBroker(tmp_path / "pb.json", starting_cash=10_000, price_fn=lambda s: 100.0)
    paper.submit_order("SAMPLE-A", "buy", qty=3)
    settings = built._settings(tmp_path / "state")
    on_paper = App(settings, broker=paper, dotenv=None, prices=Prices())
    held = on_paper.holding("SAMPLE-A")
    assert on_paper.paper_only and held is not None and held["qty"] == 3 and held["paper"] is True
    on_real = App(settings, broker=RealBroker(), dotenv=None, prices=Prices())
    on_real._practice = paper
    assert not on_real.paper_only and on_real.holding("SAMPLE-A") is None
    held = on_real.demo.holding("SAMPLE-A")
    assert held is not None and held["qty"] == 3 and held["paper"] is True
