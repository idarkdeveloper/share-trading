"""The full stock drawer (stage 9b, part 4), tasks 4 and 5: the fixture the engine builds, and the pure models that word it (pages/stock-more-model.js and the chart part of
pages/stock-model.js) in their Node harness, under two browser time zones."""
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from tests.next_fixture_compare import assert_same

HERE = Path(__file__).parent
NEXT = HERE.parent / "trading_agent" / "ui" / "next"
STOCK_PAGE = HERE / "fixtures" / "next" / "stock-page.json"


def _fx():
    return json.loads(STOCK_PAGE.read_text(encoding="utf-8"))


# ---- task 4: the fixture --------------------------------------------------------------------------------------------------------------
def test_the_stock_page_fixture_is_what_the_engine_builds(tmp_path):
    from tests import next_stock_answers as built
    assert_same(_fx(), built.build(tmp_path))


def test_the_stock_page_builder_uses_the_engines_code_and_guards_itself():
    src = (HERE / "next_stock_answers.py").read_text(encoding="utf-8")
    assert not re.search(r"""broker\s*=\s*["']groww|groww_live_orders\s*=\s*True|build_deps|requests\.|urlopen|@""", src)
    for wire in ('boom("runner.make_broker")', 'boom("ui.make_broker")', "with guarded()", "assert_no_trips()"):
        assert wire in src, wire
    for used in ("sp.StockService(", "app.candles(", "news_mod.news_for(", "app.search("):
        assert used in src, used


def test_the_stock_page_fixture_holds_every_case_of_the_plan():
    from trading_agent import markets, stockpage
    fx = _fx()
    nse, bse = fx["stock_nse"], fx["stock_bse"]
    assert (nse["exchange"], bse["exchange"]) == ("NSE", "BSE") and nse["price"]["last"] != bse["price"]["last"] and len(nse["similar"]) == 4 and len(nse["financials"]["quarterly"]) == 5
    assert fx["stock_fund"]["fund"] is True and fx["stock_fund"]["shareholding"]["state"] == "unavailable" and fx["stock_fund"]["errors"] == {}
    assert fx["stock_no_holders"]["shareholding"]["message"] == stockpage.SHAREHOLDING_DOWN and set(fx["stock_no_holders"]["errors"]) == {"shareholding"}
    assert set(fx["stock_part_failed"]["errors"]) == {"technicals", "similar"} and fx["stock_part_failed"]["error"] is None
    assert [p["profit_cr"] < 0 for p in fx["stock_loss"]["financials"]["yearly"]] == [False, False, True, True]
    assert fx["stock_unread"]["error"] and fx["stock_unread"]["technicals"]["available"] is True and fx["stock_nothing"]["technicals"] == {"available": False}
    for k, market, currency, reports in (("stock_us", "US", "USD", "USD"), ("stock_uk", "UK", "GBp", "EUR"), ("stock_jp", "JP", "JPY", "JPY")):
        s = fx[k]
        assert (s["market"], s["currency"], s["financial_currency"], s["note"], s["view_only"]) == (market, currency, reports, markets.VIEW_ONLY_NOTE, True)
        assert s["fundamentals"]["market_cap_text"].startswith("₹"), "recorded: the engine words a foreign market cap in rupees, so the shell never shows that text"
    assert fx["candles_daily"]["intraday"] is False and fx["candles_day"]["interval"] == "5m" and fx["candles_week"]["interval"] == "30m" and fx["candles_daily"]["position"]["cost"] > 0
    assert [sum(i["sentiment"] is not None for i in fx[k]["items"]) for k in ("news_labelled", "news_half", "news_unlabelled")] == [3, 1, 0]
    assert fx["search_empty"] == [] and all(set(r) == {"symbol", "name"} for k in ("search_us", "search_uk", "search_jp") for r in fx[k])


def test_a_backtest_result_without_the_fan_of_a_luck_check_is_in_the_fixtures_already():
    """Task 10 draws nothing for one. It is there (`state_factor_novalidation`), so the Strategy lab's builder needed no change."""
    fx = json.loads((HERE / "fixtures" / "next" / "strategy-backtest.json").read_text(encoding="utf-8"))
    assert '"fan"' in json.dumps(fx["state_factor"]) and '"fan"' not in json.dumps(fx["state_factor_novalidation"])


# ---- task 5: the models ---------------------------------------------------------------------------------------------------------------
@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_the_stock_drawers_models(tz):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_stock_harness.js")], capture_output=True, text=True, encoding="utf-8", env={**os.environ, "TZ": tz}, timeout=120)
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["n"] >= 25 and out["failures"] == []


def test_the_further_model_is_pure_is_loaded_after_the_first_and_knows_the_engines_words():
    from trading_agent import news
    src = (NEXT / "pages" / "stock-more-model.js").read_text(encoding="utf-8")
    assert src.count("//#region registration") == 1 and src.count("//#endregion registration") == 1 and 'publish("StockMoreModel", Object.freeze({' in src
    outside = re.sub(r"//#region registration\n.*?//#endregion registration", "", src, flags=re.S)
    code = "\n".join(line.split("//")[0] for line in outside.splitlines())
    assert not re.search(r"\bwindow\b|\bdocument\b|\bfetch\b|localStorage|sessionStorage|innerHTML|new Date|/api/|setTimeout", code)
    html = (NEXT / "index.html").read_text(encoding="utf-8")
    at = [html.index(f"/next/static/pages/{n}.js") for n in ("holdings-freshness", "stock-model", "stock-more-model", "stock-sections", "research-stock", "research")]
    assert at == sorted(at)
    assert set(re.findall(r"(\w+): \"(?:profit|loss|flat)\"", src)) == set(news.SENTIMENTS), "a tone for each of the engine's three sentiments and no other"


# ---- tasks 6 to 9: the drawer, its exchange, its ranges, its candles, and the foreign stocks ------------------------------------------------
@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_the_stock_drawers_page(tz):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_stock_page_harness.js")], capture_output=True, text=True, encoding="utf-8", env={**os.environ, "TZ": tz}, timeout=120)
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["n"] >= 24 and out["failures"] == []


def test_the_new_drawer_files_read_and_keep_nothing():
    for rel in ("pages/stock-sections.js", "components/candle-chart.js"):
        src = (NEXT / rel).read_text(encoding="utf-8")
        assert src.count("//#region registration") == 1 and src.count("//#endregion registration") == 1, rel
        code = "\n".join(line.split(" //")[0] for line in re.sub(r"//#region registration\n.*?//#endregion registration", "", src, flags=re.S).splitlines() if not line.strip().startswith("//"))
        assert not re.search(r"\bwindow\b|\bdocument\b|\bfetch\b|localStorage|sessionStorage|new Date|/api/|Service\b| style=|#[0-9A-Fa-f]{3,8}\b", code), rel
    stock = (NEXT / "pages" / "research-stock.js").read_text(encoding="utf-8")
    assert stock.count("Portfolio.holdings()") == 1 and len(re.findall(r"\breadHolding\(", stock)) == 2, "the holding is read in one place, from the press"
    css = (NEXT / "styles" / "charts.css").read_text(encoding="utf-8")
    for line in ("ema50", "macd_signal", "ma200", "bb_mid"):
        assert f'data-line="{line}"' in css, line
