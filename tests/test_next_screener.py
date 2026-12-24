"""The Screener page (stage 8b): the read-only service of the new shell (task 1) and the pure model over fixtures the real screener built with fakes (task 2),
through a Node harness (fakes for the network, no browser). Later tasks add the page's checks to this file."""
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).parent


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_screener_service_and_model_in_node_harness(tz):
    """The service checks of task 1 and the pure model's checks of task 2, in two zones: nothing in either may depend on the browser's own."""
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_screener_harness.js")], capture_output=True, text=True, encoding="utf-8",
                       env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 90


# ---- task 2: the fixtures the real screener builds with fakes, and the pure model's harness ---------------------------------------------------------------
import re
import socket

from tests.next_fixture_compare import assert_same

FIXTURE = HERE / "fixtures" / "next" / "screener.json"
KEYS = {"first", "pending", "complete", "stale", "dead", "holdings", "holdings_empty", "us", "uk_dead", "tv_backoff", "tv_refused", "tv_off", "sample", "bad", "failed"}
PAYLOAD_KEYS = {"universe", "count", "total", "pending", "loading", "error", "as_of", "generated_at", "source", "tv", "rows", "filters_note"}


def _saved():
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def test_screener_fixture_is_what_the_engine_builds(tmp_path):
    """The saved file is rebuilt through ScreenerService and App.screener_data over fakes, with fixed clocks and a list held on an Event, to the last digit."""
    from tests import next_screener_answers as built
    want = built.build(tmp_path)
    assert set(want) == KEYS
    assert_same(_saved(), json.loads(json.dumps(want)))


def test_the_screener_fixture_does_not_depend_on_the_date_it_is_built_on(tmp_path, monkeypatch):
    """Every time in the fixture comes from the clock the builder fixes: rebuild it while the engine's modules see 3 March 2031 as today."""
    import datetime as dt
    import sys

    class Later(dt.datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2031, 3, 3, 3, 3, 3, tzinfo=tz) if tz else cls(2031, 3, 3, 3, 3, 3)

        @classmethod
        def today(cls):
            return cls(2031, 3, 3)

    class LaterDate(dt.date):
        @classmethod
        def today(cls):
            return cls(2031, 3, 3)
    from tests import next_screener_answers as built
    for name, mod in list(sys.modules.items()):
        if name.startswith("trading_agent") and getattr(mod, "datetime", None) is dt.datetime:
            monkeypatch.setattr(mod, "datetime", Later)
        if name.startswith("trading_agent") and getattr(mod, "date", None) is dt.date:
            monkeypatch.setattr(mod, "date", LaterDate)
    monkeypatch.setattr("time.time", lambda: 1_900_000_000.0)
    assert_same(_saved(), json.loads(json.dumps(built.build(tmp_path))))


def test_screener_shapes_are_the_engines(tmp_path):
    """An answer's keys are `_payload`'s, a row's keys are `_rows`' (India and another market), and the market block is `market_info`'s."""
    import inspect

    from trading_agent import screener as sc
    from trading_agent.screener_markets import market_info
    from tests.next_screener_answers import NOW
    saved = _saved()
    src = inspect.getsource(sc.ScreenerService._payload)
    assert set(re.findall(r'"([a-z_]+)":', src)) >= PAYLOAD_KEYS - {"rows", "filters_note"} and "filters_note" in src
    for k in ("first", "pending", "complete", "stale", "dead", "holdings", "holdings_empty", "tv_backoff", "tv_refused", "tv_off"):
        assert set(saved[k]) == PAYLOAD_KEYS, k
    for k in ("us", "uk_dead"):
        assert set(saved[k]) == PAYLOAD_KEYS | {"market"}, k
        assert saved[k]["market"] == json.loads(json.dumps(market_info(saved[k]["universe"], now=NOW)))
    row_src = inspect.getsource(sc.ScreenerService._rows)
    base = set(re.findall(r'"([a-z_0-9]+)":', row_src.split("row: dict")[1].split("if m.get(\"code\")")[0]))
    assert base >= {"symbol", "name", "industry", "price", "mom_score", "mom_eligible", "held", "deal", "deal_who", "as_of", "ready", "spark", "error"}
    extra_in = {"filter_flags", "filter_block", "filter_note"}
    extra_tv = {"tv_summary", "tv_summary_label", "tv_sector", "tv_industry", "tv_eps_growth"}
    for r in saved["complete"]["rows"]:
        assert set(r) == base | extra_in | extra_tv, (r["symbol"], set(r) ^ (base | extra_in | extra_tv))
    for r in saved["tv_off"]["rows"]:
        assert set(r) == base | extra_in, r["symbol"]
    for r in saved["us"]["rows"]:
        assert set(r) == base | {"code", "currency"} and r["symbol"] == r["code"], r["symbol"]   # the market's own currency (from the bars) and the code the list gave
    assert set(saved["sample"]) == {"universe", "count", "pending", "loading", "rows", "as_of", "source", "tv", "error"}   # the offline sample: no total, generated_at or filters_note


def test_the_score_changes_while_the_list_loads():
    """The fact D4 rests on: the engine's score is relative to the stocks loaded so far, so every loaded stock's score moves when the last one arrives."""
    saved = _saved()
    p = {r["symbol"]: r["mom_score"] for r in saved["pending"]["rows"] if r["mom_score"] is not None}
    c = {r["symbol"]: r["mom_score"] for r in saved["complete"]["rows"]}
    assert len(p) == 4 and set(p) < set(c)
    assert all(p[s] != c[s] for s in p), (p, {s: c[s] for s in p})
    assert saved["pending"]["pending"] > 0 and saved["complete"]["pending"] == 0 and saved["complete"]["loading"] is False


def test_the_fixture_holds_every_state_it_names():
    saved = _saved()
    assert saved["first"]["loading"] is True and saved["first"]["rows"] == [] and saved["first"]["pending"] == 1
    p = saved["pending"]
    assert p["pending"] > 0 and p["loading"] is False and p["total"] == 6 and p["count"] == 6
    assert sum(1 for r in p["rows"] if r["price"] is not None) == 4 and [r["symbol"] for r in p["rows"] if r["error"]] == ["SAMPLE-X"]
    assert p["rows"][-1]["symbol"] == "SAMPLE-E" and p["rows"][-1]["price"] is None   # the held stock
    c = saved["complete"]
    assert c["pending"] == 0 and c["as_of"] == "2026-12-14" and c["generated_at"] == "2026-12-15T05:00:00+00:00"
    assert [r["error"] for r in c["rows"] if r["error"]] == ["LookupError: Yahoo has no price history for SAMPLE-X (sample)"]
    assert any(r["pe"] is None and r["price"] is not None for r in c["rows"]), "one stock has no P/E"
    assert [r["filter_flags"] for r in c["rows"] if r["filter_flags"]] == ["ASM Stage 1"] and any(r["band"] == "5%" for r in c["rows"])
    assert c["filters_note"].startswith("filter data unavailable") and c["tv"] == {"state": "on", "until": None}
    assert {r["tv_summary_label"] for r in c["rows"] if r.get("tv_summary_label")} >= {"Strong buy", "Buy", "Sell", "Strong sell"}   # the engine says it; the page must leave it out
    assert saved["stale"]["as_of"] == "2025-09-26" and saved["stale"]["generated_at"] == c["generated_at"]
    d = saved["dead"]
    assert d["error"] == "ConnectionError: NSE did not answer (sample)" and d["loading"] is False and d["rows"] == [] and d["pending"] == 0
    assert [r["symbol"] for r in saved["holdings"]["rows"]] == ["SAMPLE-A", "SAMPLE-C"] and all(r["held"] for r in saved["holdings"]["rows"])
    assert saved["holdings_empty"]["rows"] == [] and saved["holdings_empty"]["error"] is None and saved["holdings_empty"]["pending"] == 0
    assert "deals" not in saved and "deals_empty" not in saved, "the followed-investors list is no longer on the Screener (owner, 18 Dec 2026); the per-row deal flag stays in `complete`"
    assert [r["symbol"] for r in c["rows"] if r.get("deal") is True] == ["SAMPLE-C"]
    assert saved["us"]["market"]["code"] == "US" and saved["us"]["rows"] and all("band" in r for r in saved["us"]["rows"])
    assert saved["uk_dead"]["error"].startswith("ConnectionError:") and saved["uk_dead"]["rows"] == [] and saved["uk_dead"]["market"]["code"] == "UK"
    assert saved["tv_backoff"]["tv"]["state"] == "backoff" and saved["tv_backoff"]["tv"]["until"] == "2026-12-16T05:00:00+00:00"
    assert saved["tv_refused"]["tv"] == {"state": "refused_server", "until": None} and saved["tv_off"]["tv"] == {"state": "off", "until": None}
    assert not any(k.startswith("tv_") for r in saved["tv_off"]["rows"] for k in r)
    assert saved["sample"]["error"] == "The screener needs live market data, which the offline sample does not use."
    assert saved["bad"]["__error"]["status"] == 400 and saved["bad"]["__error"]["message"].startswith("universe must be one of NIFTY50")
    assert saved["failed"]["__error"]["status"] == 500
    markup = "<img src=x onerror=alert(1)>"
    deals_who = [w for r in c["rows"] for w in r["deal_who"]]
    assert any(markup in r["name"] for r in c["rows"]) and any(markup in r["industry"] for r in c["rows"]) and any(markup in w for w in deals_who)


def test_the_builder_never_builds_a_broker_or_reads_the_network(tmp_path, monkeypatch):
    """Sockets and requests are refused, the Groww broker cannot be built, and the builder's own text names neither a sleep nor that broker."""
    import requests

    import trading_agent.groww as g
    import trading_agent.runner as runner

    def refuse(*a, **k):
        raise AssertionError("the builder reached the network or a broker")
    real_connect, real_connect_ex, tried = socket.socket.connect, socket.socket.connect_ex, []

    def only_loopback(real):
        def guarded(self, address):   # the one connection the builder may make is its own request to the real handler it starts on 127.0.0.1
            tried.append(address)
            if not (isinstance(address, tuple) and address[0] == "127.0.0.1"):
                refuse()
            return real(self, address)
        return guarded
    monkeypatch.setattr(socket.socket, "connect", only_loopback(real_connect))
    monkeypatch.setattr(socket.socket, "connect_ex", only_loopback(real_connect_ex))
    monkeypatch.setattr(requests.Session, "request", refuse)
    monkeypatch.setattr(g.GrowwBroker, "__init__", refuse)
    monkeypatch.setattr(runner, "make_groww", refuse)
    from tests import next_screener_answers as built
    assert set(built.build(tmp_path)) == KEYS
    assert tried and all(a[0] == "127.0.0.1" for a in tried), tried   # only the handler of its own
    text = (HERE / "next_screener_answers.py").read_text(encoding="utf-8")
    assert "time.sleep" not in text and "groww" not in text.lower(), "no sleep and no mention of the real-money broker in the builder"


def test_the_builder_holds_its_answers_on_an_event_and_never_polls():
    text = (HERE / "next_screener_answers.py").read_text(encoding="utf-8")
    assert "threading.Event" in text and ".wait(" in text and "monotonic" not in text and "perf_counter" not in text


def test_the_model_is_pure_and_leaves_the_summary_out():
    """The model names no storage, network, DOM, clock or sending helper, and never builds a Summary word."""
    src = (HERE.parent / "trading_agent" / "ui" / "next" / "pages" / "screener-model.js").read_text(encoding="utf-8")
    code = re.sub(r"//.*", "", src)
    for word in ("localStorage", "sessionStorage", "document", "window.location", "Date.now", "new Date()", "fetch", "XMLHttpRequest", "tv_summary"):
        assert not re.search(r"\b" + re.escape(word) + r"\b" if word[0].isalpha() else re.escape(word), code), word
    assert "Strong buy" not in src and "Strong sell" not in src


# ---- review round: a run narrowed to some Screener states is never reported as the real check -----------------------------------------------------------------
def _finish(env: dict, problems: list) -> dict:
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    script = f"const c = require('./tools/next_check.js'); console.log(JSON.stringify(c.finish({json.dumps(env)}, {json.dumps(problems)})));"
    r = subprocess.run([node, "-e", script], capture_output=True, text=True, encoding="utf-8", cwd=HERE.parent)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def test_a_partial_screener_run_never_prints_the_final_ok_line():
    whole = _finish({}, [])
    assert whole["code"] == 0 and whole["text"].startswith("OK: no sideways scroll")
    part = _finish({"SCREENER_ONLY": "complete,drawer"}, [])
    assert part["code"] != 0 and part["text"].startswith("PARTIAL RUN") and "complete,drawer" in part["text"] and "NOT the full check" in part["text"]
    assert not part["text"].startswith("OK") and "OK:" not in part["text"]
    assert _finish({"SCREENER_ONLY": "complete"}, ["a problem"])["code"] == 1   # a problem is a failure whatever the run


def test_every_switch_that_narrows_the_browser_check_makes_a_loud_partial_run_and_never_the_ok_line():
    switches = sorted(set(re.findall(r"process\.env\.([A-Z0-9_]*_ONLY)\b", (HERE.parent / "tools" / "next_check.js").read_text(encoding="utf-8"))))
    assert switches == ["SCREENER_ONLY", "STAGE8B_ONLY", "STAGE8_ONLY", "STAGE9B2_ONLY", "STAGE9B3_ONLY", "STAGE9B4_ONLY", "STAGE9B_ONLY", "STAGE9C_ONLY", "STAGE9S_ONLY", "STAGE9_ONLY"], f"a new *_ONLY switch needs a line in finish(): {switches}"
    for name in switches:
        part = _finish({name: "complete,drawer"}, [])
        assert part["code"] == 3, (name, part)
        assert part["text"].startswith("PARTIAL RUN") and name in part["text"] and "complete,drawer" in part["text"] and "NOT the full check" in part["text"], (name, part)
        assert "OK:" not in part["text"] and not part["text"].startswith("OK"), (name, part)
        assert _finish({name: "complete"}, ["a problem"])["code"] == 1, name   # a problem is a failure whatever the run
        assert _finish({name: ""}, [])["code"] == 0, name   # a switch that is set to nothing narrows nothing
    assert _finish({"UNRELATED_ONLY": "x"}, [])["code"] == 0   # only the switches this tool reads count


def _node_json(expr: str):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, "-e", f"const c = require('./tools/next_check.js'); console.log(JSON.stringify({expr}));"], capture_output=True, text=True, encoding="utf-8", cwd=HERE.parent)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def test_the_browser_checks_rating_words_catch_a_badge_a_footnote_and_a_csv_cell_and_pass_the_three_honest_texts():
    def bad(text):
        return _node_json(f"c.ratingProblems([{{where: 'x', text: {json.dumps(text)}}}])")
    for text in ["Sell", "Buy", "Strong buy", "Strong sell", "Neutral", "sell", " BUY ", "Hold", "TradingView says Buy for most of these. Returns include dividends.",
                 "Rated sell by the screen", "Followed investors' buys and a Buy", "Followed investors' sells",
                 "Followed investors' buys", "Followed investors' recent buys"]:
        assert bad(text), text
    for text in ["Filter data unavailable: promoter pledges (buys are held back only by the other rules)",
                 "Bought by a followed investor", "Held", "My holdings", "nothing is bought or sold", "Returns include dividends. This page only reads market data: nothing here places an order."]:
        assert bad(text) == [], text
    assert _node_json("c.csvCells('\"# Nifty 50 \u00b7 x\"\\r\\nStock,Name,Note\\r\\nA,\"Sell, now\",Buy\\r\\n')") == ["# Nifty 50 \u00b7 x", "Stock", "Name", "Note", "A", "Sell, now", "Buy"]
    assert _node_json("c.ratingProblems(c.csvCells('Stock,Note\\r\\nA,Sell\\r\\n').map((x) => ({where: 'cell', text: x})))") != []


def test_phone_rules_of_the_screener_table_are_in_the_css_and_the_browser_check_looks_at_phone_widths():
    """Plain text checks (no browser): the 600 px rules cap the Stock column and make a swipe stop on a whole column, and --stage8b looks at 390 and 412 px."""
    css = (HERE.parent / "trading_agent" / "ui" / "next" / "styles" / "screener.css").read_text(encoding="utf-8")
    phone = css[css.index("@media (max-width: 600px)"):]
    for rule in ("38cqw", "scroll-snap-type: x mandatory", "scroll-snap-align: start", "text-overflow: ellipsis"):
        assert rule in phone, rule
    assert "white-space: nowrap; min-width: max-content" in css
    tool = (HERE.parent / "tools" / "next_check.js").read_text(encoding="utf-8")
    assert "[390, 844], [412, 915]" in tool and "stickyClipProblems" in tool and "scPhoneTableCheck" in tool
    for state in ("complete", "filling", "failed-refresh", "filters", "big-list", "drawer", "stopped-drawer", "typing"):
        assert f"'{state}': [390" in tool.replace(f"{state}: [390", f"'{state}': [390") or f"{state}: [390" in tool, state
    html = (HERE.parent / "trading_agent" / "ui" / "next" / "pages" / "screener-table.js").read_text(encoding="utf-8")
    assert 'class="sc-sym" title=' in html and "sc-badges" in html
