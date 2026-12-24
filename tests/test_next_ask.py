"""Search, Ask and voice (stage 9b, part 3), tasks 3 and 4: the fixture the engine builds, and the pure model that words it (pages/ask-model.js) in its Node harness."""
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
FIXTURES = HERE / "fixtures" / "next"
ASK = FIXTURES / "ask.json"
INVENTED = {f"SAMPLE-{c}" for c in "ABCDEFGH"} | {"SAMPLEUS.US", "ZZQQ"}   # the only stock codes an answer of the fixture may name


def _fx():
    return json.loads(ASK.read_text(encoding="utf-8"))


def _answers(fx):
    """Every answer of a question in the fixture, with its name."""
    out = []
    for k, v in fx.items():
        if isinstance(v, dict) and isinstance(v.get("intent"), str):
            out.append((k, v))
        elif k in ("tabs", "tabs_by_model"):
            out += [(f"{k}.{t}", a) for t, a in v.items()]
    return out


def _walk(v, path=""):
    """(path, the key it stands under or None, text) for every text of a JSON value, and (path, "{key}", name) for every key."""
    if isinstance(v, str):
        yield path, None, v
    elif isinstance(v, list):
        for i, x in enumerate(v):
            yield from _walk(x, f"{path}[{i}]")
    elif isinstance(v, dict):
        for k, x in v.items():
            yield f"{path}.{k}", "{key}", k
            for p, inner, s in _walk(x, f"{path}.{k}"):
                yield p, (k if inner is None else inner), s


# ---- task 3: the fixture --------------------------------------------------------------------------------------------------------------
def test_the_ask_fixture_is_what_the_engine_builds(tmp_path):
    """Rebuilt by sending the same requests to the real handler over a real App on invented input, to the last character. The build itself fails on any Groww client, any
    broker or notifier the engine tries to make, the Claude client and any connection that leaves this machine."""
    from tests import next_ask_answers as built
    assert_same(_fx(), built.build(tmp_path))


def test_the_ask_builder_asks_through_the_real_handler_and_guards_itself():
    src = (HERE / "next_ask_answers.py").read_text(encoding="utf-8")
    assert not re.search(r"""broker\s*=\s*["']groww|groww_live_orders\s*=\s*True|use_groww|build_deps|requests\.|urlopen""", src)
    for wire in ('boom("groww.GrowwBroker")', 'boom("runner.make_broker")', 'boom("ui.make_broker")', "with guarded()", "assert_no_trips()"):
        assert wire in src, wire
    code = "\n".join(line.split("#")[0] for line in src.splitlines())
    assert sorted(set(re.findall(r'"(/api/[a-z/]+)', code))) == ["/api/ask", "/api/news/today", "/api/search"], "the three routes of this part and no other"
    assert code.count('side + "/api/ask"') == 1 and code.count('side="/demo"') >= 4, "a question is asked of the Live address, and of the practice one where the answer differs"
    assert not re.search(r"(?i)api[_-]?key\s*=|token\s*=|secret\s*=|password", code), "no key of any kind is set"
    # what is stood in is the outside world and nothing of the engine's own wording
    for composed in ("ask_mod.interpret", "compose_portfolio", "compose_market", "compose_deals", "compose_ideas", "speech_parts(", "def interpret", "def _finish"):
        assert composed not in code, composed


def test_the_ask_fixture_shapes_are_the_engines_shapes():
    import inspect
    from trading_agent import ask, ui
    from tests import next_ask_answers as built
    fx = _fx()
    answers = _answers(fx)
    assert len(fx) == 64 and len(answers) >= 55
    # every answer of a question: the engine's four keys, and facts and loading where it adds them
    for name, a in answers:
        assert {"intent", "args", "say", "via"} <= set(a) <= {"intent", "args", "say", "via", "facts", "loading"}, name
        assert a["intent"] in set(ask.INTENTS) | {"refused", "unknown"} and a["via"] in ("rules", "ollama") and isinstance(a["say"], str) and a["say"], name
        for f in a.get("facts", []):
            assert {"label", "value", "tone"} <= set(f) <= {"label", "value", "tone", "long"} and f["tone"] in ("", "pos", "neg"), (name, f)
    assert {a["intent"] for _, a in answers} == set(ask.INTENTS) | {"refused", "unknown"}, "one of every kind"
    assert len(ask.INTENTS) == 12
    # the engine's own sentences, word for word
    assert fx["refused"]["say"] == fx["refused_on_page"]["say"] == ask.REFUSAL == "I can suggest ideas and open pages, but I do not place orders."
    hint = f"{ask.HINT} {ask.CAN}"
    assert fx["unknown"]["say"] == fx["unknown_injection"]["say"] == fx["model_not_allowed"]["say"] == fx["model_absent"]["say"] == hint
    assert fx["unknown_company"]["say"] == f'I could not find a company called "zzqq corporation". {hint}'
    assert fx["unknown"]["via"] == "rules" and fx["model_absent"]["via"] == "ollama", "recorded: 'not understood' says ollama when the model was asked for, even if none was there"
    assert fx["too_long"] == {"__error": {"status": 400, "message": f"say or type at most {ask.MAX_TEXT} characters"}}
    assert fx["too_many"] == {"__error": {"status": 429, "message": "Too many questions in a minute; wait a little."}}
    assert fx["switched_off"] == {"__error": {"status": 403, "message": "Ask is switched off (ASK_ENABLED=false)"}}
    assert fx["news_too_many"] == {"__error": {"status": 429, "message": "Too many news requests in a minute; wait a little."}}
    src = inspect.getsource(ui.App.ask) + inspect.getsource(ui.App.news_today)
    for words in ("Ask is switched off (ASK_ENABLED=false)", "Too many questions in a minute; wait a little.", "Too many news requests in a minute; wait a little."):
        assert words in src, words
    # a stock: the engine's own resolving, from the invented list; at most three alternatives; the foreign one under the engine's suffix
    assert fx["stock"]["args"] == {"ticker": "SAMPLE-A", "name": "Sample Company A", "alternatives": [{"symbol": f"SAMPLE-{c}", "name": f"Sample Company {c}"} for c in "BCD"]}
    assert fx["stock_foreign"]["args"]["ticker"] == "SAMPLEUS.US" and fx["stock_as_typed"]["args"] == {"ticker": "ZZQQ", "name": "", "alternatives": []}
    assert [fx[k]["intent"] for k in ("page_details", "page_chart", "page_size", "page_news")] == ["open_stock", "open_chart", "open_size", "news_today"]
    assert all(fx[k]["args"]["ticker"] == "SAMPLE-D" for k in ("page_details", "page_chart", "page_size", "page_news"))
    # the pages: every name the engine's list holds comes out of the rules or the model, and "portfolio" and "practice" never do (the engine turns them into live and demo)
    tabs = {a["args"]["tab"] for name, a in answers if a["intent"] == "open_tab"}
    assert tabs == set(ask.TABS) - set(ask.TAB_ALIAS) == {"live", "replay", "demo", "screener", "research", "health", "paper accounts", "tools", "deals"}
    assert ask.TAB_ALIAS == {"portfolio": "live", "practice": "demo"} and fx["tab_practice_word"]["args"] == {"tab": "paper accounts"}
    assert all(a["via"] == "ollama" for a in fx["tabs_by_model"].values()) and all(a["via"] == "rules" for a in fx["tabs"].values())
    # the portfolio: the two addresses answer about different accounts, and the practice one holds no figure of the real one
    live, practice = fx["portfolio_live"], fx["portfolio_practice"]
    assert live["args"] == practice["args"] == {"topic": "summary", "open": False} and fx["portfolio_live_open"]["args"]["open"] is True and fx["portfolio_practice_open"]["args"]["open"] is True
    assert "practice" in practice["say"] and "practice" not in live["say"] and [f["label"] for f in practice["facts"]][:3] == ["Today", "Profit and loss", "Practice equity"]
    told = json.dumps(practice, ensure_ascii=False)
    assert not [figure for figure in ("5,500", "5,600", "₹150", "10:50 IST", "2.8") if figure in told]
    assert fx["model_portfolio"]["say"] == "Holdings value is 5,500 rupees. Prices as of 10:50 IST, delayed." and "9,99,99,999" not in json.dumps(fx, ensure_ascii=False), "a figure the model wrote is never in an answer"
    assert fx["portfolio_not_loaded"]["facts"] == [] and "has not loaded yet" in fx["portfolio_not_loaded"]["say"]
    # the market, the top stocks, the deals
    assert fx["market_open"]["facts"][0] == {"label": "NSE", "value": "Open", "tone": "pos"} and fx["market_closed"]["facts"][0] == {"label": "NSE", "value": "Closed", "tone": "neg"}
    assert fx["top_loading"]["loading"] is True and fx["top_loading"]["facts"] == [] and fx["top_ready"]["loading"] is False and len(fx["top_ready"]["facts"]) == 3
    assert [f["label"] for f in fx["top_ready"]["facts"]] == ["SAMPLE-A · Sample Company A", "SAMPLE-C · Sample Company C", "SAMPLE-B · Sample Company B"], "ranked by the Screener's own score, by the engine"
    assert all(f.get("long") is True for f in fx["deals"]["facts"]) and fx["deals_none"]["facts"] == []
    # the search: the engine's rows (it adds its own score to each), at most eight
    for k in ("search_matches", "search_one", "search_code"):
        assert fx[k] and all(set(r) == {"symbol", "name", "score"} for r in fx[k]), k
    assert len(fx["search_matches"]) == 8 and fx["search_none"] == [] and fx["search_one_letter"] == [] and "limit: int = 8" in inspect.getsource(ui.App.search)
    # today's news
    news_src = inspect.getsource(ui.App._news_today)
    for k in ("news_items", "news_one_stock", "news_market_note", "news_last_day", "news_none"):
        assert set(fx[k]) == {"scope", "items", "note", "as_of", "speech", "speech_parts"}, k
        assert all(f'"{key}":' in news_src for key in fx[k]), k
        for it in fx[k]["items"]:
            assert set(it) == {"symbol", "name", "title", "tag", "source", "time_ist", "published", "link"} and it["tag"] in ("positive", "negative", "neutral"), (k, it)
            assert it["link"] == "" or it["link"].startswith(("https://", "http://")), "the engine keeps a link only when it is a web address"
    assert fx["news_items"]["note"] is None and len(fx["news_items"]["items"]) == 3 and built.MARKUP in fx["news_items"]["items"][2]["title"]
    assert fx["news_market_note"]["note"] == "Market headlines are not available here; these are the news on your holdings." and fx["news_market_note"]["items"] == fx["news_items"]["items"]
    assert fx["news_last_day"]["note"] == "Nothing is dated today yet; these are from the last 24 hours." and fx["news_none"]["note"] == "No news items found." and fx["news_none"]["items"] == []
    assert fx["news_items"]["speech_parts"] == ask.speech_parts(fx["news_items"]["items"], "today's", None) and fx["news_items"]["speech"] == " ".join(fx["news_items"]["speech_parts"])
    assert built.MARKUP not in fx["news_items"]["speech"], "what is read aloud holds no markup"


def test_no_fixture_holds_a_key_shaped_string_the_groww_broker_as_a_settings_broker_or_a_real_companys_figures():
    keyish = re.compile(r"sk-ant-|sk-[A-Za-z0-9]{16,}|\bre_[A-Za-z0-9]{16,}|eyJ[A-Za-z0-9_\-]{10,}\.|Bearer\s+[A-Za-z0-9._\-]{8,}|\bAKIA[0-9A-Z]{12,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-|"
                        r"-----BEGIN [A-Z ]*PRIVATE KEY|\b[0-9]{8,10}:[A-Za-z0-9_\-]{30,}\b|\b[A-Fa-f0-9]{32,}\b|\b[A-Za-z0-9+/_\-]{40,}={0,2}")
    for sample in ("sk-ant-api03-abc", "sk-" + "a1B2" * 6, "re_" + "x9" * 10, "eyJhbGciOiJIUzI1NiJ9.e30.x", "Bearer abcdefgh1234", "AKIA" + "A1" * 8, "123456789:" + "aB3_" * 9, "ab" * 20, "Zm9v" * 12):
        assert keyish.search(sample), sample
    for plain in ("SAMPLE-A · Sample Company A", "Sample Investor One", "2026-12-15T05:30:00+00:00", "https://example.invalid/b-1", "sample-not-a-token", "I did not understand that."):
        assert not keyish.search(plain), plain
    gb = re.compile("(?i)[\"']?bro" + "ker[\"']?\\s*[=:]\\s*[\"']gro" + "ww")
    files = sorted(FIXTURES.glob("*.json"))
    assert len(files) >= 25 and ASK in files
    for f in files:
        text = f.read_text(encoding="utf-8")
        assert not gb.search(text), f"{f.name}: a settings broker with the Groww name"
        for path, key, s in _walk(json.loads(text)):
            if key == "id" and re.fullmatch(r"[0-9a-f]{40}", s):   # a headline's own id (a hash of its title and time), in the research stock fixture
                continue
            assert not keyish.search(s), (f.name, path, s[:40])
    # the fixture of this part: no key name that could hold a secret, and every stock an answer names is an invented one
    fx = _fx()
    names = [s for _, key, s in _walk(fx) if key == "{key}"]
    assert not [n for n in names if re.search(r"(?i)token|secret|api_?key|password|totp|authori[sz]ation|cookie", n)]
    for path, key, s in _walk(fx):
        if key in ("symbol", "ticker"):
            assert s in INVENTED, (path, s)
    # and every word of it that is written like a stock code (three or more capitals, digits, & . -) is an invented code or one of a few plain words: so no figure in it
    # can be a real company's. (The engine's own hint sentences name three real companies in ordinary words, as examples of what to type; they carry no figure.)
    plain = {"ASK", "BUY", "SELL", "ENABLED", "INR", "USD", "IST", "NSE", "NASDAQ", "S&P", "VIX"}
    seen = set()
    for path, key, s in _walk(fx):
        if key == "{key}":
            continue
        for token in re.findall(r"(?<![A-Za-z0-9&\-.])[A-Z][A-Z0-9&.\-]{2,}(?![A-Za-z0-9\-])", s):
            token = token.rstrip(".")
            seen.add(token)
            assert token in INVENTED or token in plain or token == "SAMPLEUS", (path, token)
    assert INVENTED <= seen | {"SAMPLEUS.US"} and len(seen) >= 15
    hint = [s for _, key, s in _walk(fx) if key == "say" and "Tata Motors" in s]
    assert hint and all(not re.search(r"\d", s.split("I can answer")[0].replace("I could not find", "")) for s in hint), "the engine's example sentences carry no figure"


# ---- task 4: the model ------------------------------------------------------------------------------------------------------------------
@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_the_ask_model_in_node_harness(tz):
    """The search rows, a share's three links, the question checks, the answer table, today's news and the parts of voice that need no browser, on the fixture above.
    No browser, no DOM, no network. (tests/test_next_date_independence.py runs the same harness with the date moved to 2031.)"""
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, str(HERE / "next_ask_harness.js")], capture_output=True, text=True, encoding="utf-8", env={**os.environ, "TZ": tz})
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    assert out["n"] >= 29


def test_the_ask_harness_is_one_of_the_harnesses_run_with_the_date_moved_to_2031():
    from tests import test_next_date_independence as moved
    assert "next_ask_harness.js" in moved.HARNESSES


def test_the_ask_model_and_service_are_loaded_once_before_the_pages_that_will_use_them_and_the_model_names_no_address():
    html = (NEXT / "index.html").read_text(encoding="utf-8")
    assert html.count('src="/next/static/pages/ask-model.js"') == 1 and html.count('src="/next/static/services/ask-service.js"') == 1
    at = html.index
    assert at("services/api-client.js") < at("services/practice-service.js") < at("services/ask-service.js") < at("state/address.js") < at("app.js") < at("pages/tools-model.js") < at("pages/ask-model.js") < at("pages/practice.js")
    model = (NEXT / "pages" / "ask-model.js").read_text(encoding="utf-8")
    assert model.count("//#region registration") == 1 and model.count("//#endregion registration") == 1 and 'publish("AskModel", Object.freeze({' in model
    for banned in ("/api/", "/demo", "fetch(", "XMLHttpRequest", "localStorage", "sessionStorage", "document.cookie", "eval(", "new Function", "new Date", "Date.now", "askPost", "AskService", "PracticeService",
                   "practicePost", "ApprovalsService", "settingsPost", "researchPost", "Claude", "₹"):
        assert banned not in model, banned
    assert "not in the new dashboard yet" not in model, "US, UK and Japan stocks have a page now (part 4, task 9)"
    # the sentences the plan fixes are written once each, in the model
    for words in ('"Search a share or page, or ask"', '"Share search is unavailable right now."', '"No answer came in time. Asking only reads, so nothing was changed. You can ask again."',
                  '"About today, not the replay day."', '"A local model read this sentence. The figures are the engine\'s own."',
                  '"This browser has no speech input. Type your question."', '"No on-device English voice was found, so answers are text only."', '"Live account"', '"Practice account"', '"Not it?"',
                  '"Open stock page"', '"Position size"', '"Practice buy"', '"Read aloud"', '"Stop reading"', '"Asking…"'):
        assert model.count(words) == 1, words
    assert model.count("Chrome sends it to Google") == 1 and model.count("This dashboard never receives the sound: it sends only the words, to your own engine.") == 1
    # who names what, now that the dialog, the answer panel and voice are built (tasks 5 to 7; until then no page named either): the model, by the three files that draw its
    # words; the question service, by the dialog (its one send) and the panel (its one read of the news), and by no other page, model or shell script
    texts = {f.relative_to(NEXT).as_posix(): f.read_text(encoding="utf-8") for f in NEXT.rglob("*.js")}
    assert sorted(k for k, t in texts.items() if re.search(r"(?<![A-Za-z])AskModel\b", t)) == ["pages/ask-model.js", "pages/ask-panel.js", "pages/palette.js", "pages/voice.js"]
    assert sorted(k for k, t in texts.items() if re.search(r"(?<![A-Za-z])AskService\b", t)) == ["pages/ask-panel.js", "pages/palette.js", "services/ask-service.js"]
    for name in ("voice.js", "ask-panel.js", "palette.js"):
        assert (NEXT / "pages" / name).exists() and html.count(f'src="/next/static/pages/{name}"') == 1, name
    assert at("pages/ask-model.js") < at("pages/voice.js") < at("pages/ask-panel.js") < at("pages/palette.js") < at("pages/practice.js"), "each after what it uses"
    assert at("services/research-service.js") < at("pages/palette.js") and at("components/confirmation-dialog.js") < at("pages/palette.js")
    tag = re.search(r'<button[^>]*id="search"[^>]*>', html).group(0)
    assert "disabled" not in tag and tag == '<button id="search" type="button" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K">', "the header's Search button is a working one now"
