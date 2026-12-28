"""The practice side of the new laptop dashboard (stage 9b, part 1): the fixtures the engine builds (task 4) and the pure view model on them (task 5, through a Node harness:
no browser, no DOM, no network). Invented names only."""
import inspect
import json
import os
import re
import shutil
import subprocess
from datetime import datetime
from pathlib import Path

import pytest

from tests.next_fixture_compare import assert_same

HERE = Path(__file__).parent
NEXT = HERE.parent / "trading_agent" / "ui" / "next"
MODEL = NEXT / "pages" / "practice-model.js"
FIXTURES = {"practice-state": HERE / "fixtures" / "next" / "practice-state.json", "practice-answers": HERE / "fixtures" / "next" / "practice-answers.json"}


def _fx(name):
    return json.loads(FIXTURES[name].read_text(encoding="utf-8"))


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_practice_model_in_node_harness(tz):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_practice_harness.js")], capture_output=True, text=True, encoding="utf-8", env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 37


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_practice_page_in_node_harness(tz):
    """The practice sections themselves (task 6): the real page, model, service and client over a document model and a fake fetch. Each of the nine sends end to end, one send at a
    time, never sent again, the engine's second questions, stopped, leaving, hostile text, and the Portfolio page in Live (byte for byte as before) and in Practice."""
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_practice_page_harness.js")], capture_output=True, text=True, encoding="utf-8", env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 34


def test_the_live_portfolio_baseline_is_a_fingerprint_for_each_portfolio_fixture_and_nothing_else():
    """tests/next_portfolio_live_baseline.json holds the size and SHA-256 of the Live Portfolio page's markup for each fixture, made from the page as it was before the practice
    sections were added (`node tests/next_practice_page_harness.js --baseline <that next/ folder>`). The page harness compares today's Live markup with it.
    Made again when the icons became Material Icons: icons.js was the only file of next/ that differed."""
    base = json.loads((HERE / "next_portfolio_live_baseline.json").read_text(encoding="utf-8"))
    assert list(base) == ["portfolio-live", "portfolio-saved", "portfolio-cooldown", "portfolio-error", "portfolio-doubted-stop"]
    for name, mark in base.items():
        assert (HERE / "fixtures" / "next" / (name + ".json")).exists(), name
        assert set(mark) == {"bytes", "sha256"} and isinstance(mark["bytes"], int) and mark["bytes"] > 5000 and re.fullmatch(r"[0-9a-f]{64}", mark["sha256"]), name
    assert len({m["sha256"] for m in base.values()}) == len(base), "five different pages"
    harness = (HERE / "next_practice_page_harness.js").read_text(encoding="utf-8")
    assert "assert.deepStrictEqual(await liveMarkup(dir), BASELINE" in harness and "writeFile" not in harness, "the harness compares with the file and never rewrites it"


def test_the_live_baseline_of_the_other_pages_is_a_fingerprint_per_case_and_nothing_else():
    """tests/next_context_live_baseline.json holds the size and SHA-256 of the Live markup of the Overview, Deals and orders and AI research pages, made from the pages as they
    were before task 7 gave them a Practice view (`node tests/next_context_rigs.js --baseline <that next/ folder>`). Each page's own harness compares today's Live markup
    with it, and none of them rewrites it. Made again when the icons became Material Icons: icons.js was the only file of next/ that differed."""
    base = json.loads((HERE / "next_context_live_baseline.json").read_text(encoding="utf-8"))
    assert list(base) == ["overview-live", "overview-saved", "overview-unlinked", "deals-dry", "deals-live", "deals-off", "research-full", "research-empty", "research-lookup"]
    for name, mark in base.items():
        assert set(mark) == {"bytes", "sha256"} and isinstance(mark["bytes"], int) and mark["bytes"] > 1500 and re.fullmatch(r"[0-9a-f]{64}", mark["sha256"]), name
    assert len({m["sha256"] for m in base.values()}) == len(base), "nine different pages"
    rigs = (HERE / "next_context_rigs.js").read_text(encoding="utf-8")
    assert "writeFile" not in rigs and "fetch(" not in rigs.replace("const fetch = (url, init)", "").replace("create({fetch})", ""), "the rigs write no file and call no network"
    for harness, page in (("next_pages_harness.js", "overview"), ("next_deals_harness.js", "deals"), ("next_research_harness.js", "research")):
        text = (HERE / harness).read_text(encoding="utf-8")
        assert 'assert.deepStrictEqual(await CTX.liveMarkup(dir, undefined, "%s"), ctxOnly("%s"));' % (page, page) in text and "writeFile" not in text, harness


# ---- the fixtures (task 4): built by the engine's own code through the real handler, and checked against it -------------------------------
def test_the_practice_fixtures_are_what_the_engine_builds(tmp_path):
    """Both saved files are rebuilt by sending the same requests to the real handler over a real practice account on invented input, to the last digit. The build itself
    fails on any Groww client, any broker made by the engine, any notifier and any connection that leaves this machine."""
    from tests import next_practice_answers as built
    want = built.build(tmp_path)
    assert set(want) == set(FIXTURES)
    for name in FIXTURES:
        assert_same(_fx(name), want[name])


def test_the_builder_names_no_groww_broker_and_guards_itself():
    src = (HERE / "next_practice_answers.py").read_text(encoding="utf-8")
    assert not re.search(r"""broker\s*=\s*["']groww|groww_live_orders\s*=\s*True|use_groww|build_deps|requests\.|urlopen""", src)
    for wire in ('boom("groww.GrowwBroker")', 'boom("runner.make_broker")', 'boom("ui.make_broker")', 'boom("ui.make_notifier")', "with guarded()", "assert_no_trips()"):
        assert wire in src, wire
    assert "/demo" in src and src.count('"/demo" + path') == 2, "every practice answer is asked of the practice address"


def test_the_practice_state_shapes_are_the_engines_shapes(tmp_path):
    from trading_agent import stops, taxes
    from trading_agent.broker import Account, LocalPaperBroker, Position
    from trading_agent.practice_limits import LimitBook
    from trading_agent.timezones import IST
    from trading_agent.ui import App
    from tests import next_practice_answers as built
    fx = _fx("practice-state")
    assert set(fx) == {"full", "empty", "halted"}
    snapshot = inspect.getsource(App.snapshot)
    broker = LocalPaperBroker(tmp_path / "pb.json", starting_cash=1000, price_fn=lambda s: 10.0)
    order = broker.submit_order("SAMPLE-A", "buy", qty=1)
    now = datetime(2026, 12, 15, 11, 0, tzinfo=IST)
    book = LimitBook(tmp_path, now_fn=lambda: now)
    waiting = book.add("SAMPLE-A", "buy", 5, qty=1)
    fill = stops.record_stop_fill(tmp_path / "state.json", {**order, "filled_at": now.isoformat()}, {"level": 9.0, "type": "fixed"})
    position = set(Position("SAMPLE-A", 1, 1.0).to_dict()) | {"gtt", "stop", "stop_label"}   # what App.snapshot adds to each position
    sale = set(re.findall(r'"(\w+)"', re.search(r"keys = \((.*?)\)", inspect.getsource(App.stop_sells), re.S).group(1)))
    assert sale == {"symbol", "qty", "filled_avg_price", "filled_at", "avg_entry_price", "realised_pl", "fees", "stop_level", "stop_type", "long_term"}
    for name, st in fx.items():
        assert set(st) == set(built.STATE_KEEP), name
        assert all(f'"{k}":' in snapshot for k in built.STATE_KEEP), "every kept key is one App.snapshot writes"
        assert set(st["settings"]) == set(built.SETTINGS_KEEP) and all(f'"{k}":' in snapshot for k in built.SETTINGS_KEEP), name
        assert st["page"] == "demo" and st["live_orders"] is False and st["settings"]["real_orders_persisted"] is False and st["settings"]["mode"] != "live", name
        assert st["settings"]["broker"] == LocalPaperBroker.name and st["broker_error"] is None, name
        assert set(st["account"]) == set(Account(1.0, 1.0).to_dict()), name
        assert set(st["performance"]) == set(broker.performance()), name
        assert set(st["practice_tax"]) == set(taxes.fy_summary([], now)) and st["practice_tax"]["disclaimer"] == taxes.DISCLAIMER, name
        assert set(st["copy_info"]) == {"held", "copied_on"}, name
        for p in st["positions"]:
            assert set(p) == position, (name, p["symbol"])
        for o in st["limit_orders"]:
            extra = {"open": {"note"}, "filled": {"closed_at", "fill_qty", "fill_price", "note"}}.get(o["status"], {"closed_at"})
            assert set(waiting) <= set(o) <= set(waiting) | extra, (name, o)
        for o in st["stop_sells"]:
            assert set(o) == sale, name
        for f in st["stop_fills"]:
            assert set(f) == set(fill), name
        for o in st["orders"]:
            assert set(order) | {"at"} <= set(o), name
    assert fx["empty"]["positions"] == [] and fx["empty"]["orders"] == [] and fx["empty"]["limit_orders"] == [] and fx["empty"]["stop_sells"] == [] and fx["empty"]["stop_fills"] == []
    assert fx["empty"]["copy_info"] == {"held": 0, "copied_on": None} and fx["empty"]["halt"] is None and fx["full"]["halt"] is None
    assert set(fx["halted"]["halt"]) == {"at", "by", "cancel_gtt", "text"} and fx["halted"]["halt"]["text"].startswith("HALT is set")


def test_the_practice_state_holds_every_case_the_page_draws():
    full = _fx("practice-state")["full"]
    by = {p["symbol"]: p for p in full["positions"]}
    assert {p["stop_type"] for p in full["positions"]} == {"trailing", "fixed", "percent", "none"}
    assert {p["stop_label"] for p in full["positions"]} == {"trailing", "fixed", "−10% from buy", "none"}
    assert [p["stop"] is None for p in full["positions"]] == [p["stop_type"] == "none" for p in full["positions"]]
    copied = [p for p in full["positions"] if p["source"] == "groww"]
    assert {p["symbol"] for p in copied} == {"SAMPLE-E", "SAMPLE-F"} and all(p["copied_at"] and p["stop_type"] == "none" for p in copied)
    assert by["SAMPLE-F"]["held_over_year"] is True and by["SAMPLE-E"]["held_over_year"] is False
    assert by["SAMPLE-D"]["opened_at"].startswith("2025-06-10") and by["SAMPLE-D"]["source"] is None, "one position bought more than a year before the answers were read"
    assert full["copy_info"] == {"held": 2, "copied_on": "15 Dec 2026"} and full["performance"]["copied_in"] > 0
    assert [o["status"] for o in full["limit_orders"]] == ["open", "open", "filled", "cancelled", "expired"]
    assert [bool(o.get("note")) for o in full["limit_orders"]] == [False, True, False, False, False], "one waiting order carries the engine's reason for not filling yet"
    assert {o["validity"] for o in full["limit_orders"]} == {"day", "gtc"} and {o["side"] for o in full["limit_orders"]} == {"buy", "sell"}
    assert any(o["qty"] is None and o["notional"] for o in full["limit_orders"]) and any(o["notional"] is None and o["qty"] for o in full["limit_orders"])
    assert len(full["stop_sells"]) == 1 and full["stop_sells"][0]["symbol"] == "SAMPLE-C" and full["stop_fills"][0]["symbol"] == "SAMPLE-C"
    assert [o for o in full["orders"] if o.get("stop_hit")] and [o for o in full["orders"] if o.get("limit_order")] and [o for o in full["orders"] if o.get("sold_from") == "practice"]
    tax = full["practice_tax"]
    assert tax["sales"] == 2 and tax["st_loss"] < 0 < tax["lt_gain"]
    # the totals are the engine's own: the account's value is its cash plus what its positions are worth (so a page that shows them adds nothing)
    assert full["account"]["equity"] == pytest.approx(full["account"]["cash"] + sum(p["market_value"] for p in full["positions"]))
    assert full["performance"]["equity"] == full["account"]["equity"] and full["performance"]["cash"] == full["account"]["cash"]
    assert "invested" not in full["account"] and "invested" not in full["performance"] and all("invested" not in p for p in full["positions"]), \
        "the engine sends no invested figure: the model shows Not available rather than work one out"


def test_the_practice_answers_are_the_engines_shapes_and_words():
    from trading_agent import killswitch, markets, risk, taxes
    from trading_agent.ui import App
    a = _fx("practice-answers")
    errors = {k: v["__error"] for k, v in a.items() if "__error" in v}
    good = {k: v for k, v in a.items() if "__error" not in v}
    assert len(errors) == 26 and len(good) == 26
    # -- what was carried out
    filled = {"id", "symbol", "side", "qty", "filled_avg_price", "notional", "fees", "status", "filled_at"}
    for k in ("order_filled", "order_filled_stop", "order_filled_amount", "order_filter_override"):
        assert set(a[k]) == {"ok", "order"} and set(a[k]["order"]) == filled and a[k]["order"]["status"] == "filled", k
    for k in ("order_waiting", "order_waiting_sell"):
        o = a[k]["order"]
        assert set(a[k]) == {"ok", "order"} and set(o) == {"id", "symbol", "side", "limit", "qty", "notional", "validity", "stop", "status", "placed_at", "day", "pending", "last_price"}, k
        assert o["pending"] is True and o["status"] == "open" and (o["qty"] is None) != (o["notional"] is None), k
    assert a["order_waiting"]["order"]["stop"] == {"type": "percent", "value": 8.0} and a["order_waiting"]["order"]["validity"] == "gtc"
    for k in ("cancel_ok", "halted_cancel_ok"):
        assert set(a[k]) == {"ok", "order"} and a[k]["order"]["status"] == "cancelled" and "closed_at" in a[k]["order"] and "pending" not in a[k]["order"], k
    assert a["stop_saved"] == {"ok": True, "stop": {"type": "fixed", "value": 90.0}} and a["halted_stop_ok"] == {"ok": True, "stop": {"type": "none", "value": None}}
    assert set(a["close_ok"]) == {"ok", "order"} and set(a["close_ok"]["order"]) == filled | {"avg_entry_price", "realised_pl", "long_term"} and a["close_ok"]["order"]["side"] == "sell"
    for k in ("sell_ok", "sell_capped"):
        assert set(a[k]) == {"ok", "order", "proceeds", "message"} and a[k]["order"]["sold_from"] == "practice" and a[k]["message"].startswith("Practice sale: "), k
        assert set(a[k]["order"]) == filled | {"avg_entry_price", "realised_pl", "long_term", "tax_estimate", "tax_saved", "tax_fy", "sold_from"}, k
    assert a["sell_capped"]["message"].endswith("(capped at the 7 you hold in practice)") and a["sell_capped"]["order"]["qty"] == 7
    copy = {"ok", "added", "merged", "cost", "value", "at", "skipped", "message"}
    for k in ("copy_ok", "copy_again_ok", "reset_groww_ok"):
        assert set(a[k]) == copy and a[k]["skipped"] == [{"symbol": "SAMPLE-H", "reason": "no market price"}], k
        assert a[k]["message"].endswith("Practice cash is unchanged and Groww was not touched."), k
    assert a["copy_ok"]["added"] == ["SAMPLE-F", "SAMPLE-E"] and a["copy_again_ok"]["merged"] == ["SAMPLE-F", "SAMPLE-E"] and a["copy_again_ok"]["added"] == []
    assert a["reset_groww_ok"]["message"].startswith("Practice account reset to ₹1,00,000 cash plus a fresh copy of your Groww holdings.")
    assert a["reset_ok"] == {"ok": True, "removed": ["paper_broker.json"]}
    preview = set(re.findall(r'"(\w+)":', inspect.getsource(App.sell_preview).split('return {"symbol": sym')[1])) | {"symbol"}
    previews = ("preview_short", "preview_long", "preview_loss", "preview_groww", "preview_groww_only")
    for k in previews:
        assert set(a[k]) == preview and a[k]["disclaimer"] == taxes.DISCLAIMER and set(a[k]["tax"]) >= {"fy", "term", "gain", "estimate", "tax_saved", "disclaimer"}, k
    assert [a[k]["long_term"] for k in previews] == [False, True, True, False, False] and [a[k]["basis"] for k in previews] == ["practice", "practice", "practice", "groww", "groww"]
    assert a["preview_short"]["tax"]["estimate"] > 0 and a["preview_short"]["tax_text"].startswith("Short term: ") and a["preview_long"]["tax_text"].startswith("Long term: ")
    assert a["preview_loss"]["realised_pl"] < 0 and a["preview_loss"]["held_over_year"] is True and a["preview_loss"]["tax_text"].startswith("A loss, so no tax on this sale.")
    assert a["preview_groww"]["in_practice"] is True and a["preview_groww"]["practice_qty"] == 8 and a["preview_groww"]["practice_note"].startswith("Priced on your Groww holding.")
    assert a["preview_groww_only"]["in_practice"] is False and a["preview_groww_only"]["practice_qty"] is None and a["preview_groww_only"]["practice_note"] is None
    assert set(a["size"]) == {"qty", "notional", "price", "atr", "atr_pct", "max_notional", "stop", "basis", "ticker", "equity", "name", "round_trip_cost"}
    assert all(f'"{k}"' in inspect.getsource(risk.position_size) for k in ("qty", "notional", "price", "atr", "atr_pct", "max_notional", "stop", "basis"))
    lookup_src = inspect.getsource(App.lookup)
    for k in ("lookup", "lookup_filter", "lookup_band"):
        assert set(a[k]) - {"position"} == {"ticker", "name", "matched_from", "momentum_summary", "announcements", "announcements_error", "price", "band", "band_note", "band_skip", "filter_flags",
                                         "filter_block", "filter_reasons", "filters_note"} and all(f'"{x}"' in lookup_src for x in a[k]), k
    assert set(a["lookup"]["position"]) == {"qty", "avg_entry_price", "stop", "stop_type", "stop_label", "paper"} and a["lookup"]["position"]["paper"] is True and "position" not in a["lookup_filter"] and a["lookup_filter"]["filter_block"] is True
    assert "position" not in a["lookup_band"] and a["lookup_band"]["band_skip"] is True and a["lookup_band"]["ticker"] == "SAMPLE-H"   # the stock the price-band refusal is about
    assert markets.info("SAMPLEUS.US")["view_only"] is True and "view_only" not in a["lookup"], "the engine marks a US, UK or Japan look-up view_only; an Indian one carries no such key"
    # -- what was refused: the status, the engine's own words, and the flags it sends beside them
    assert {k: e["status"] for k, e in errors.items() if e["status"] != 400} == {
        "copy_needs_confirm": 409, "order_filter_warning": 409, "order_live_address": 403, "halted_order": 403, "halted_close": 403, "halted_sell": 403, "halted_copy": 403,
        "halted_reset_groww": 403, "halted_reset": 403}
    assert {k: set(e) - {"status", "message"} for k, e in errors.items() if set(e) != {"status", "message"}} == {"copy_needs_confirm": {"needs_confirm", "copied_on"}, "order_filter_warning": {"filter_warning"}}
    assert errors["order_filter_warning"]["filter_warning"] is True and errors["order_filter_warning"]["message"].endswith(". The agent would not buy it; place the practice buy anyway?")
    assert errors["copy_needs_confirm"] == {"status": 409, "message": "Already copied on 15 Dec 2026; copy again adds the holdings again?", "needs_confirm": True, "copied_on": "15 Dec 2026"}
    assert errors["order_foreign"]["message"] == markets.VIEW_ONLY_NOTE and errors["stop_at_once"]["message"] == risk.AT_ONCE and errors["stop_fixed_at_once"]["message"] == risk.AT_ONCE
    assert errors["order_topup_at_once"]["message"].endswith("so it would sell at once. Choose a smaller stop percentage or another stop type")
    assert errors["order_no_amount"]["message"] == "enter an amount or a quantity" and errors["order_band"]["message"].startswith("SAMPLE-H: price band 5%")
    assert errors["order_sell_not_held"]["message"] == "the practice account holds no SAMPLE-A to sell" and errors["close_not_held"]["message"] == "no open position in SAMPLE-A"
    assert errors["sell_not_held"]["message"] == "SAMPLE-E is not in the practice account; copy your portfolio first" and errors["preview_too_many"]["message"] == "You hold 10 SAMPLE-A; you can't sell 11."
    assert errors["copy_no_answer"]["message"].startswith("Groww didn't answer: ") and errors["reset_groww_no_answer"]["message"] == errors["copy_no_answer"]["message"]
    assert errors["copy_unlinked"]["message"].startswith("Groww isn't linked") and errors["order_live_address"]["message"] == "practice orders are placed on the Demo page"
    from trading_agent import ui
    halted = {k: e["message"] for k, e in errors.items() if k.startswith("halted_")}
    paths = {m.split("refusing to use ")[1].split(".")[0] for m in halted.values()}
    assert paths <= set(ui.HALT_REFUSED_POSTS) and paths == {"/api/order", "/api/close", "/api/practice/sell", "/api/practice/copy-groww", "/api/practice/reset-to-groww", "/api/reset"}
    assert all(m.startswith("HALT is set since 15 Dec 10:35 IST (kill switch, by dashboard): refusing to use ") and m.endswith("Release with: " + killswitch.RELEASE_HINT) for m in halted.values())
    assert "/api/order/cancel" not in ui.HALT_REFUSED_POSTS and "/api/stop" not in ui.HALT_REFUSED_POSTS and "/api/practice/sell-preview" not in ui.HALT_REFUSED_POSTS


# ---- the model file (task 5) -------------------------------------------------------------------------------------------------------------
def test_the_model_is_a_pure_file_loaded_before_the_pages_that_will_use_it():
    src = MODEL.read_text(encoding="utf-8")
    code = "\n".join(line for line in src.split("\n") if not line.strip().startswith("//"))
    assert not re.search(r"\bfetch\(|XMLHttpRequest|localStorage|sessionStorage|document\.|innerHTML|Date\.now\(\)|new Date\(|\.post\(|practicePost|practiceGet", code)
    assert "/api" not in src and "/demo" not in src, "the model names no engine address, in code or in a comment"
    assert "paper trading only" not in src.lower()
    assert src.count("//#region registration") == 1 and src.count("//#endregion registration") == 1 and 'publish("PracticeModel"' in src
    html = (NEXT / "index.html").read_text(encoding="utf-8")
    assert html.count('src="/next/static/pages/practice-model.js"') == 1
    at = html.index("/next/static/pages/practice-model.js")
    assert html.index("/next/static/components/format.js") < html.index("/next/static/state/address.js") < html.index("/next/static/app.js") < at, "after what it uses"
    assert at < html.index("/next/static/pages/deals-sections.js") < html.index("/next/static/pages/deals.js"), "a model loads before the pages"
    assert not (NEXT / "pages" / "practice.js").exists() or html.index("/next/static/pages/practice.js") > at
    assert "PracticeModel" not in (NEXT / "services" / "practice-service.js").read_text(encoding="utf-8"), "the service knows nothing of the model"


def test_the_kept_sentences_are_todays_pages_own_words():
    """Word for word from the dashboard the new one replaces (while that file is still here: stage 10 removes it, and this test with it)."""
    old, stock = HERE.parent / "trading_agent" / "ui" / "index.html", HERE.parent / "trading_agent" / "ui" / "stockpage.js"
    if not old.exists() or not stock.exists():
        pytest.skip("the old dashboard is gone")
    page, src = old.read_text(encoding="utf-8") + stock.read_text(encoding="utf-8"), MODEL.read_text(encoding="utf-8")
    kept = ["Fills at the latest price, charges deducted. Never touches your real Groww account.",
            "Practice stops are checked every minute in market hours while the dashboard is running; prices may be delayed.",
            "Practice account only; Groww is never touched.", "This preview trades nothing.", "View only: no orders for US, UK or Japan stocks.",
            "Your deals and recommendations stay, and Groww is not touched.",
            "Practice cash stays as it is, and Groww is not touched. Copied holdings have no stop-loss; set one per stock with Edit stop.",
            "A stop sells the whole holding at the latest price once it is at or below the stop; the price can be a little under the stop when it gaps down. Practice money only.",
            "Buys only at your limit or lower. If the price is higher now, the order waits and is checked every minute in market hours.",
            "Sells only at your limit or higher. If the price is lower now, the order waits and is checked every minute in market hours.",
            "Applies to a buy. A stock you already hold keeps its stop unless you change this.", "Nothing will sell this automatically.",
            "Checked every minute in market hours while the dashboard runs", "Enter a ticker", "Enter an amount or a number of shares", "Enter your limit price", "Enter the stop price",
            "Enter how many percent below your buy price", "Practice order cancelled", "Sell the whole paper position in ", "Yes, sell in practice", "Yes, reset", "Yes, copy",
            "Copy your portfolio first", "Sold by stop-loss", "Waiting orders", "Priced on your Groww holding", "Priced on your practice position", "No practice trades yet."]
    for sentence in kept:
        assert sentence in page, f"not in today's page: {sentence}"
        assert sentence in src, f"not in the model: {sentence}"
