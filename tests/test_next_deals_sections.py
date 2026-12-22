"""The Deals and orders page, part 2 (stage 6, task 4): order history, disclosed deals, promoter and fund buying, through a Node harness with fakes for
the network and a hand-made DOM. The fixture `tests/fixtures/next/deals-feeds.json` is rebuilt here from the engine's own code and compared to the last
digit."""
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

from tests.next_fixture_compare import assert_same

import pytest

HERE = Path(__file__).parent
FIXTURE = HERE / "fixtures" / "next" / "deals-feeds.json"
NEXT = HERE.parent / "trading_agent" / "ui" / "next"
SECTION_FILES = ("deals-model.js", "deals-sections.js")


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_deals_sections_in_node_harness(tz):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_deals_sections_harness.js")], capture_output=True, text=True, encoding="utf-8", env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 40


def _fx():
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def test_deals_feeds_fixture_is_what_the_engine_builds(tmp_path):
    """The saved file is rebuilt from live.record_order and App.snapshot / App.trade_worst, the exchanges' normalisers, and the books' own view()."""
    from tests import next_deals_feeds_answers as built
    want = built.build(tmp_path)["deals-feeds"]
    assert_same(_fx(), json.loads(json.dumps(want)))


def test_deals_feeds_fixture_shapes_are_the_engines_shapes(tmp_path):
    from trading_agent import big_money, insider_watch, live, trades
    from trading_agent.big_money import BigMoneyBook
    from trading_agent.insider_watch import InsiderBook
    from trading_agent.quiver import DisclosedTrade
    fx = _fx()
    st = fx["state"]
    assert set(st) == {"now", "page", "settings", "halt", "deals", "deals_error", "orders", "trade_view"} and st["page"] == "live" and st["halt"] is None
    # deals: DisclosedTrade.to_dict without raw, plus the three keys App.snapshot adds
    want = (set(DisclosedTrade("a", "b", "c", "d", "e", "f", "g", {}).to_dict()) - {"raw"}) | {"status", "client_type", "who"}
    assert all(set(d) == want for d in st["deals"])
    # orders: App.orders keeps ORDER_FIELDS (those the order has) plus live, at, filled_avg_price and notional
    extra = {"live", "at", "filled_avg_price", "notional"}
    assert all(o["live"] is True and set(o) <= set(live.ORDER_FIELDS) | extra and extra <= set(o) for o in st["orders"])
    assert all("fees" not in o for o in st["orders"])   # a real order record has no charges: the page says so in words
    assert [o["at"] for o in st["orders"]] == sorted((o["at"] for o in st["orders"]), reverse=True)   # newest first
    # trades: the keys trade_view writes, and its summary
    probe = trades.trade_view([{"side": "buy", "live": True, "filled_quantity": 1, "average_fill_price": 1.0, "placed_at": "2026-01-01T10:00:00+05:30", "symbol": "X"},
                               {"side": "sell", "live": True, "filled_quantity": 1, "average_fill_price": 2.0, "placed_at": "2026-01-02T10:00:00+05:30", "symbol": "X"},
                               {"side": "buy", "live": True, "filled_quantity": 1, "average_fill_price": 2.0, "placed_at": "2026-01-03T10:00:00+05:30", "symbol": "Y"}], [])
    assert all(set(t) == set(probe["trades"][0]) for t in st["trade_view"]["trades"]) and set(st["trade_view"]["summary"]) == set(probe["summary"])
    assert {t["kind"] for t in st["trade_view"]["trades"]} == {"open", "closed"}
    closed = [t for t in st["trade_view"]["trades"] if t["kind"] == "closed"]
    assert len(closed) == 2 and {t["symbol"] for t in closed} == {"SAMPLE-A", "SAMPLE-C"} and any(t["net"] < 0 for t in closed) and any(t["net"] > 0 for t in closed)
    for t in closed:   # pct is a percentage, net / cost * 100 (trades.py): a 12.5 percent gain is 12.5, never 0.125
        assert abs(t["pct"] - t["net"] / (t["buy_px"] * t["qty"]) * 100) < 0.01, t
    held = [t for t in st["trade_view"]["trades"] if t["kind"] == "open"]
    assert any(t["now_px"] is not None for t in held) and any(t["now_px"] is None and t["net"] is None and t["pct"] is None for t in held)   # one held with a price, one without
    assert st["trade_view"]["summary"]["unrealised_known"] is False and fx["state_priced"]["trade_view"]["summary"]["unrealised_known"] is True
    assert st["trade_view"]["summary"]["charges"] is None   # live fills carry no charges (trades.py: fees None)
    # the states of the order list: every status the engine's record_order can store
    assert {o["status"] for o in st["orders"]} == {"filled", "open", "partial", "failed"}
    assert any(o["order_reference_id"].startswith("err-") and not o.get("groww_order_id") for o in st["orders"])   # record_order_error: no Groww order id
    # the worst dips: a key per trade the engine looked up, in trade_worst's three answers
    w = fx["worst"]["worst"]
    assert set(w) <= {t["key"] for t in st["trade_view"]["trades"]} and {tuple(sorted(v)) for v in w.values()} == {("never", "ok", "on", "pct", "px"), ("ok", "why")}
    assert any(v.get("never") is True for v in w.values()) and any(v.get("ok") and v["never"] is False and v["pct"] < 0 for v in w.values()) and any(v["ok"] is False for v in w.values())
    # deals: sizes the exchanges' normalisers write, a raw code kept, an empty size, hostile text
    assert any(d["transaction"] == "Pledge" for d in st["deals"]) and any(d["size"] == "" for d in st["deals"]) and any("<i>" in d["size"] for d in st["deals"])
    assert {d["exchange"] for d in st["deals"]} == {"NSE", "BSE"} and {d["status"] for d in st["deals"]} == {"new", "analysed"}
    assert len({d["key"] for d in st["deals"]}) == len(st["deals"]) and fx["state_deals_failed"]["deals_error"] and st["deals_error"] is None
    # the books: the keys of view(), of notable_buys / notable and of their rows
    for name, book, rowkeys in (("insider", InsiderBook(tmp_path / "i"), insider_watch), ("funds", BigMoneyBook(tmp_path / "f"), big_money)):
        top = set(book.view())
        for key in ([name] if name == "insider" else ["funds"]):
            for v in (fx[key], fx[key + "_failed"]):
                assert set(v) == top and v["updated"] and v["notable"]
        assert rowkeys is not None
    assert set(fx["insider"]["notable"][0]) == {"symbol", "company", "person", "who", "value", "qty", "trades", "first", "last", "avg_price"}
    assert set(fx["funds"]["notable"][0]) == {"symbol", "company", "client", "side", "value", "qty", "deals", "first", "last", "exchanges", "avg_price"}
    assert len(fx["insider"]["notable"]) >= 12 and len(fx["funds"]["notable"]) >= 12 and {r["side"] for r in fx["funds"]["notable"]} == {"buy", "sell"}
    assert fx["insider_failed"]["updated"] and fx["insider_failed"]["error"] and fx["insider_nodata"]["updated"] is None and fx["insider_nodata"]["error"] is None
    assert fx["insider_error_only"]["updated"] is None and fx["insider_error_only"]["error"] and fx["insider_quiet"]["notable"] == [] and fx["insider_quiet"]["updated"]
    assert any(len(r["exchanges"]) > 1 and r["deals"] > 1 for r in fx["funds"]["notable"])
    assert any("<b>" in r["person"] for r in fx["insider"]["notable"]) and any("<img" in o.get("remark", "") for o in fx["state"]["orders"]) and any("<b>" in r["client"] for r in fx["funds"]["notable"])


def test_deals_feeds_fixture_holds_only_invented_names_and_no_outside_address():
    fx = _fx()
    text = json.dumps(fx, ensure_ascii=False)
    assert not re.search(r"https?:|www\.", text)
    for m in re.findall(r"SAMPLE-[A-Z]\b", text):
        assert re.fullmatch(r"SAMPLE-[A-F]", m), m

    def walk(node, path=()):
        if isinstance(node, dict):
            for k, v in node.items():
                yield path, k, v
                yield from walk(v, path + (k,))
        elif isinstance(node, list):
            for i, v in enumerate(node):
                yield from walk(v, path + (i,))
    names = {"symbol": r"SAMPLE-[A-F]", "ticker": r"SAMPLE-[A-F]", "investor": r"Sample Investor (One|Two)", "watch_investor": r"Sample Investor (One|Two)",
             "company": r"Sample Company ([A-F]|<img src=x onerror=alert\(1\)>)", "person": r"Sample Insider [A-Za-z<>/ ]+", "client": r"Sample (Mutual Fund|Insurance Company|Pension Fund) [A-Za-z<>/ ]+"}
    seen = set()
    for _, key, value in walk(fx):
        if key in names and value not in (None, ""):
            assert isinstance(value, str) and re.fullmatch(names[key], value), f"{key}={value!r}"
            seen.add(key)
        if key in ("investors", "who") and isinstance(value, list):
            assert all(re.fullmatch(r"Sample Investor (One|Two)", v) for v in value), value
    assert seen == set(names)


def test_the_deal_sizes_in_the_fixture_are_forms_the_exchanges_normalisers_write():
    # nse._norm_deal / bse.to_trade: "N sh @ ₹P" (or "N sh"); nse._norm_insider: "N sh (₹V)"; quiver._norm_congress: an empty range. The hostile one is the qty text.
    form = re.compile(r"^(\d[\d,]* sh( @ ₹[\d.,]+( <i>big</i>)?| \(₹[\d.,]+\))?|)$")
    for d in _fx()["state"]["deals"]:
        assert form.match(d["size"]), d["size"]


def test_the_builder_never_builds_a_groww_broker_or_reads_the_network(tmp_path, monkeypatch):
    """A guard on the builder itself: any attempt to open a socket or to make a Groww broker fails the build."""
    import socket

    def refuse(*a, **k):
        raise AssertionError("the deals builder reached for the network")
    monkeypatch.setattr(socket.socket, "connect", refuse)
    from trading_agent import runner
    monkeypatch.setattr(runner, "make_broker", lambda *a, **k: (_ for _ in ()).throw(AssertionError("the deals builder made a broker")))
    from tests import next_deals_feeds_answers as built
    assert built.build(tmp_path / "again")["deals-feeds"]["state"]["page"] == "live"
    src = (HERE / "next_deals_feeds_answers.py").read_text(encoding="utf-8")
    assert not re.search(r"""broker\s*=\s*["']groww|make_broker|build_deps""", src)


def test_a_trade_pct_and_a_worst_dip_pct_are_percentages_in_the_engine():
    """The two traps of the plan: both are already percentages (trades.py `net / cost * 100`; trade_notes.worst_fall `(px / buy - 1) * 100`), unlike pl_pct."""
    from trading_agent import trade_notes, trades
    t = trades.trade_view([{"side": "buy", "live": True, "filled_quantity": 10, "average_fill_price": 100.0, "placed_at": "2026-01-01T10:00:00+05:30", "symbol": "X"},
                           {"side": "sell", "live": True, "filled_quantity": 10, "average_fill_price": 110.0, "placed_at": "2026-01-05T10:00:00+05:30", "symbol": "X"}], [])
    assert t["trades"][0]["pct"] == 10.0
    bars = [{"date": f"2026-01-{d:02d}", "low": 90.0 if d == 3 else 99.0, "close": 100.0, "open": 100.0, "high": 101.0, "volume": 1} for d in range(1, 8)]
    w = trade_notes.worst_fall(100.0, "2026-01-01T10:00:00+05:30", bars, end_at="2026-01-05T10:00:00+05:30", end_px=110.0)
    assert w["ok"] and w["pct"] == -10.0 and w["on"] == "2026-01-03"


def test_the_order_status_words_are_the_ones_the_engine_stores():
    src = (NEXT / "pages" / "deals-model.js").read_text(encoding="utf-8")
    eng = (HERE.parent / "trading_agent" / "live.py").read_text(encoding="utf-8")
    assert '"partial"' in eng and '"failed"' in eng
    for word in ("Confirmed", "Confirmed: part filled", "Submitted", "Rejected", "Unknown: ", " · reference ", "Not reported by Groww", "Inputs to research, not recommendations.",
                 "Real orders at Groww · IST", "No data yet: the watch service reads these every 15 minutes.", "never below your buy price"):
        assert word in src, word
    for status in ("filled", "partial", "open", "failed"):
        assert f'"{status}"' in src, status
    assert "Paper trading only" not in src


def test_the_sections_only_read_and_add_no_route_no_storage_and_no_order_control():
    for name in SECTION_FILES:
        text = (NEXT / "pages" / name).read_text(encoding="utf-8")
        code = "\n".join(line.split("//")[0] for line in text.splitlines())
        for banned in (".post(", "fetch(", "XMLHttpRequest", "localStorage", "sessionStorage", "document.cookie", "eval(", "new Function", "/api/", "Paper trading only", "innerHTML = "
                       if name == "deals-model.js" else "@@", "sendBeacon", "WebSocket", "EventSource", "target=\"_blank\"", "javascript:"):
            assert banned not in code, f"{name} holds {banned!r}"
        assert not re.search(r"\b(Execute|Paper buy|Buy now|Copy|Approve)\b", code), name
    html = (NEXT / "index.html").read_text(encoding="utf-8")
    assert html.index("pages/deals-model.js") < html.index("pages/deals-sections.js") < html.index("pages/deals.js")
    assert "styles/deals.css" in html
    # the style sheet sets no colour of its own: every fill and every text colour comes from a token
    css = re.sub(r"/\*.*?\*/", "", (NEXT / "styles" / "deals.css").read_text(encoding="utf-8"), flags=re.S)
    assert not re.search(r"#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(", css)
    assert "text-transform: uppercase" in css and "var(--mono)" in css


def test_the_hook_in_deals_js_is_a_few_lines_and_changes_no_approvals_function():
    """deals.js (the approvals) is frozen: this part adds one variable, one mount call after the slots are drawn, one leave call at the start of teardown and
    one dependency in the browser registration. Stage 9b (task 7) adds a second mount call, in the Practice view only, which mounts the sections without the order history."""
    page = (NEXT / "pages" / "deals.js").read_text(encoding="utf-8")
    assert page.count("deps.Sections") == 6 and page.count("sections.leave()") == 1 and page.count("Sections: I.DealsSections") == 1
    assert page.count("deps.Sections.mount(el, {") == 2 and page.count("clearInterval: deps.clearInterval, orders: false});") == 1, "one mount per view; only the Practice one leaves the order history out"
    assert page.index("function renderPractice(el)") > page.index("function render(el)") and page.count("return renderPractice(el);") == 1
    assert page.index("deps.Sections.mount") > page.index("el.innerHTML = '<div class=\"dl-page\">'")
    assert "/api/" not in page and ".post(" not in page.replace("Approvals.post", "")


def test_an_insider_rows_who_is_one_of_the_engines_role_words():
    from trading_agent import insider_watch
    words = {insider_watch.who({"category": c}) for c in ("Promoter", "Promoter Group", "Director", "Key Managerial Personnel", "")}
    assert words == {"Promoter", "Director", "Key manager", "Insider"}
    assert {r["who"] for r in _fx()["insider"]["notable"]} <= words


def test_the_sections_have_no_staleness_rule_of_their_own():
    """The engine defines none and the watch sleeps at night (it only refreshes the books in its own hours): only the book's own `error` says it is stale."""
    src = (NEXT / "pages" / "deals-model.js").read_text(encoding="utf-8")
    assert "LATE_AFTER" not in src and "WATCH_EVERY" not in src and "older than the watch" not in src
