"""The Settings page (stage 9, part C), task 13: the sending side of the new shell, through a Node harness (fakes for the network, no browser): the Api client's third
frozen list (`settingsPost`, seven exact paths) and the settings service (each card sends its own keys only; the typed words only when the caller passes them)."""
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).parent


def _run_harness(tz, check_only=None):
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    env = {**os.environ, "TZ": tz}
    if check_only:
        env["CHECK_ONLY"] = check_only
    r = subprocess.run([node, str(HERE / "next_settings_harness.js")], capture_output=True, text=True, encoding="utf-8", env=env)
    assert r.returncode == 0, r.stderr + r.stdout
    out = json.loads(r.stdout)
    assert out["failures"] == [], out["failures"]
    return out


@pytest.mark.parametrize("tz", ["America/New_York", "Asia/Kolkata"])
def test_settings_client_list_and_service_in_node_harness(tz):
    """The Api client's third list and the service's checks, in two zones: nothing in either may depend on the browser's own."""
    out = _run_harness(tz)
    assert out["n"] >= 90


# ---- task 14: the fixtures the real engine builds with fakes, and the pure model's harness -----------------------------------------------------------------
import re

from tests.next_fixture_compare import assert_same

FIXTURE = HERE / "fixtures" / "next" / "settings.json"
STATES = {"state_plain", "state_real_off", "state_armed", "state_halted", "state_mixed", "state_unreadable_env", "state_bad_email", "state_alerts_set", "state_hostile", "state_halted_hostile", "state_auto_mixed", "state_auto_mixed_halted"}
APPROVALS = {"appr_off", "appr_dry_not_green", "appr_dry_green_no_flag", "appr_dry_green", "appr_live", "appr_pending_raise", "appr_halted_cancelled", "appr_damaged_budget", "appr_in_use", "appr_damaged_offers", "appr_hostile"}
ANSWERS = {"save_ok", "save_needs_real", "save_needs_off", "save_off_ok", "save_halted_auto", "save_halted_off", "save_halted_lower", "save_halted_hostile", "save_bad_email", "save_bad_webhook", "save_warning", "save_mixed_auto_off", "save_mixed_halted_auto_off", "save_mixed_alert_needs_real", "save_halted_safeguard_back_on", "save_halted_mixed_safeguard_off", "save_secrets_ok", "save_secrets_removed",
           "enable_ok", "enable_no_word", "enable_not_green", "enable_auto_on", "enable_flag_off", "enable_halted", "disable_ok", "disable_halted", "budget_lower", "budget_raise_no_word", "budget_raise_ok",
           "budget_halted", "budget_lower_halted", "max_ok", "max_raise_ok", "max_raise_no_word", "max_over_20", "max_halted", "run_started", "run_running", "run_halted", "preview_morning", "preview_busy", "forget_ok", "forget_halted"}
INTEGRATIONS = {"integ_never", "integ_passed", "integ_failed", "integ_nothing_checked", "integ_nothing_checked_live", "integ_zero_passed_one_failed", "integ_step_without_ok", "integ_skipped_not_ok", "integ_running", "integ_unreadable", "integ_off", "integ_hostile"}   # GET /api/integration, built by the engine
VARIANTS = {"failed_read", "timed_out"}   # the two that are not read from the engine (each says so in `__variant`)
KEYS = STATES | APPROVALS | ANSWERS | INTEGRATIONS | VARIANTS


def _saved():
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def _trip(monkeypatch):
    """The trip-wires, on while the builder runs: no Groww client, no AI client, no kill switch engaged or released, nothing that trades. Each hit is also written to the builder's own
    list (`built.TRIPS`) before it raises, so an `except Exception` in the engine cannot swallow it."""
    import anthropic

    import trading_agent.agent as agent
    import trading_agent.groww as groww
    import trading_agent.killswitch as killswitch
    import trading_agent.runner as runner
    from tests.next_settings_answers import boom
    monkeypatch.setattr(groww.GrowwBroker, "__init__", boom("GrowwBroker.__init__"))
    monkeypatch.setattr(runner, "make_groww", boom("runner.make_groww"))
    monkeypatch.setattr(runner, "read_groww_portfolio", boom("runner.read_groww_portfolio"))
    monkeypatch.setattr(killswitch, "engage", boom("killswitch.engage"))
    monkeypatch.setattr(killswitch, "release", boom("killswitch.release"))
    monkeypatch.setattr(agent, "make_client", boom("agent.make_client"))
    monkeypatch.setattr(anthropic.Anthropic, "__init__", boom("anthropic.Anthropic.__init__"))


def test_settings_fixture_is_what_the_engine_builds(tmp_path, monkeypatch, no_real_network):
    """The saved file is rebuilt through the engine's own answers (and the real handler, on 127.0.0.1) over fakes, with fixed clocks and nothing waited on, to the last digit; the builder
    never builds a Groww client, calls the AI, touches the kill switch or opens a socket that leaves this machine."""
    from tests import next_settings_answers as built
    _trip(monkeypatch)
    want = built.build(tmp_path)
    assert built.TRIPS == [], built.TRIPS
    assert set(want) == KEYS
    assert_same(_saved(), json.loads(json.dumps(want)))
    assert no_real_network.refused == [], no_real_network.refused   # (a request to the builder's own handler is a loopback connect to a port this process bound: allowed, and not refused)


def test_the_settings_fixture_does_not_depend_on_the_date_it_is_built_on(tmp_path, monkeypatch):
    """Every time in the fixture comes from the clock the builder fixes: rebuild it while the engine's modules see 3 March 2031 as today."""
    import datetime as dt
    import sys

    class Same(type):   # the engine asks `isinstance(x, datetime)` / `isinstance(x, date)` of real values: the stand-ins must answer as the real classes do
        def __instancecheck__(cls, obj):
            return isinstance(obj, cls.__mro__[1])

    class Later(dt.datetime, metaclass=Same):
        @classmethod
        def now(cls, tz=None):
            return cls(2031, 3, 3, 3, 3, 3, tzinfo=tz) if tz else cls(2031, 3, 3, 3, 3, 3)

    class LaterDate(dt.date, metaclass=Same):
        @classmethod
        def today(cls):
            return cls(2031, 3, 3)
    from tests import next_settings_answers as built
    for name, mod in list(sys.modules.items()):
        if name.startswith("trading_agent") and getattr(mod, "datetime", None) is dt.datetime:
            monkeypatch.setattr(mod, "datetime", Later)
        if name.startswith("trading_agent") and getattr(mod, "date", None) is dt.date:
            monkeypatch.setattr(mod, "date", LaterDate)
    monkeypatch.setattr("time.time", lambda: 1_900_000_000.0)
    assert_same(_saved(), json.loads(json.dumps(built.build(tmp_path))))


def test_every_variant_says_it_is_hand_made_and_nothing_else_does():
    saved = _saved()
    assert {k for k, v in saved.items() if "__variant" in v} == VARIANTS
    assert all(isinstance(saved[k]["__variant"], str) and saved[k]["__variant"].startswith("hand-made") for k in VARIANTS)
    assert saved["failed_read"]["__error"]["status"] == 500 and saved["timed_out"]["__error"] == {"status": 0, "message": "The engine did not answer in time.", "timeout": True}


def test_the_saved_state_holds_the_engines_own_safeguard_rows():
    """Every state's `safeguards_persisted` has the engine's rows, in the engine's order, with its own labels, guards and safe values: `config.SAFEGUARDS`, not a copy in the model."""
    from trading_agent.config import SAFEGUARDS
    saved = _saved()
    for key in STATES:
        rows = saved[key]["settings"]["safeguards_persisted"]
        assert [(r["env"], r["setting"], r["label"], r["guards"], r["on_value"]) for r in rows] == [(env, sg.setting, sg.label, sg.guards, sg.safe) for env, sg in SAFEGUARDS.items()], key
        assert set(saved[key]) == {"now", "halt", "day_brake", "live_orders", "settings", "connections"}, key
    assert [r["on"] for r in saved["state_mixed"]["settings"]["safeguards_persisted"]][:2] == [None, True]
    assert all(r["on"] is None for r in saved["state_unreadable_env"]["settings"]["safeguards_persisted"])
    assert {r["env"]: r["on"] for r in saved["state_alerts_set"]["settings"]["safeguards_persisted"]} == {
        "PRICE_BAND_FILTER": False, "ASM_GSM_FILTER": True, "RESULTS_BLACKOUT_FILTER": True, "PLEDGE_FILTER": True, "INTEGRATION_CHECK": True, "GROWW_GTT_STOPS": False, "GROWW_SELL_T1": False, "GROWW_DDPI_CONFIRMED": True}


def test_each_state_holds_what_its_name_says():
    s = _saved()

    def flags(k):
        st = s[k]["settings"]
        return st["real_orders_persisted"], st["auto_trade_persisted"], st["mode"]
    assert flags("state_plain") == (False, False, "recommend") and s["state_plain"]["halt"] is None and s["state_plain"]["live_orders"] is False
    assert flags("state_real_off") == (True, False, "live") and s["state_real_off"]["live_orders"] is True
    assert flags("state_armed") == (True, True, "live")
    assert s["state_halted"]["halt"]["text"].startswith("HALT is set since 15 Dec 10:35 IST (kill switch, by dashboard).")
    assert s["state_alerts_set"]["settings"]["tradingview_allowed"] is False and s["state_plain"]["settings"]["tradingview_allowed"] is True
    assert s["state_alerts_set"]["settings"]["telegram_token_set"] is True and s["state_plain"]["settings"]["telegram_token_set"] is False
    assert s["state_bad_email"]["settings"]["notify_email_to"] == "not-an-email"
    # the engine says when the saved AUTO_TRADE lines disagree ("auto_trade_persisted" stays "on under both"); every other state says it does not
    assert [(k, s[k]["settings"]["auto_trade_mixed"]) for k in sorted(STATES) if s[k]["settings"]["auto_trade_mixed"]] == [("state_auto_mixed", True), ("state_auto_mixed_halted", True)]
    assert flags("state_auto_mixed") == (True, False, "live") and s["state_auto_mixed_halted"]["halt"]["text"].startswith("HALT is set")
    assert s["save_mixed_alert_needs_real"]["body"]["needs_word"] == "REAL" and s["save_halted_mixed_safeguard_off"]["body"]["error"].startswith("HALT is set")
    assert "<img src=x onerror=alert(1)>" in s["state_hostile"]["settings"]["investors"] and "<img src=x onerror=alert(1)>" in s["state_halted_hostile"]["halt"]["text"]
    # the approvals book
    assert s["appr_off"] == {"on": False}
    assert s["appr_dry_not_green"]["scorecard"]["green"] is False and s["appr_dry_not_green"]["live_orders_flag"] is True
    assert (s["appr_dry_green_no_flag"]["scorecard"]["green"], s["appr_dry_green_no_flag"]["live_orders_flag"]) == (True, False)
    assert (s["appr_dry_green"]["mode"], s["appr_dry_green"]["live_orders_flag"], s["appr_dry_green"]["auto_trade"], s["appr_dry_green"]["live_enabled"]) == ("dry", True, False, False)
    assert (s["appr_live"]["mode"], s["appr_live"]["live_enabled"], s["appr_live"]["scorecard"]) == ("live", True, None)
    assert s["appr_pending_raise"]["budget"]["pending_raise"]["amount"] == 90000 and s["appr_pending_raise"]["budget"]["pending_max_order_raise"]["pct"] == 8
    assert s["appr_halted_cancelled"]["budget"]["pending_raise"] is None and s["appr_halted_cancelled"]["budget"]["raise_cancelled_note"].startswith("A waiting raise to ₹90,000 was cancelled")
    assert s["appr_damaged_budget"]["budget"]["unreadable"].startswith("The budget file could not be read; buys are off until it is repaired: state/live_budget.json")


def test_no_fixture_holds_a_webhook_address_and_a_secret_save_answers_saved_or_removed():
    """The engine no longer hands a secret back: /api/state carries notify_webhook_set (no address), and the answer to a save says
    "saved" or "removed". Every fixture is checked: no key notify_webhook_url, no webhook-looking text, no typed fake."""
    import json
    raw = FIXTURE.read_text(encoding="utf-8")
    for fake in ("SECRET-PATH-123", "SECRET-PATH-456", "FAKE-TOKEN-abc", "987654321", "hooks.example.invalid", "beat.example.invalid"):
        assert fake not in raw, fake
    s = json.loads(raw)
    for name in STATES:
        assert "notify_webhook_url" not in s[name]["settings"] and isinstance(s[name]["settings"]["notify_webhook_set"], bool), name
    assert s["state_alerts_set"]["settings"]["notify_webhook_set"] is True and s["state_plain"]["settings"]["notify_webhook_set"] is False
    assert s["save_secrets_ok"]["body"]["applied"] == {"NOTIFY_WEBHOOK_URL": "saved", "HEARTBEAT_URL": "saved", "TELEGRAM_BOT_TOKEN": "saved", "TELEGRAM_CHAT_ID": "saved"}
    assert s["save_secrets_removed"]["body"]["applied"] == {"NOTIFY_WEBHOOK_URL": "removed", "HEARTBEAT_URL": "removed", "TELEGRAM_BOT_TOKEN": "removed", "TELEGRAM_CHAT_ID": "removed"}


def test_every_answer_is_the_real_handlers_own_status_and_body():
    s = _saved()
    want = {"save_ok": 200, "save_needs_real": 400, "save_needs_off": 400, "save_off_ok": 200, "save_halted_auto": 403, "save_halted_off": 403, "save_halted_lower": 200, "save_halted_hostile": 403, "save_bad_email": 400,
            "save_bad_webhook": 400, "save_warning": 200, "save_mixed_auto_off": 200, "save_mixed_halted_auto_off": 200, "save_mixed_alert_needs_real": 400, "save_halted_safeguard_back_on": 200, "save_halted_mixed_safeguard_off": 403, "save_secrets_ok": 200, "save_secrets_removed": 200, "enable_ok": 200, "enable_no_word": 400, "enable_not_green": 400, "enable_auto_on": 400, "enable_flag_off": 400, "enable_halted": 403, "disable_ok": 200,
            "disable_halted": 200, "budget_lower": 200, "budget_raise_no_word": 400, "budget_raise_ok": 200, "budget_halted": 403, "budget_lower_halted": 200, "max_ok": 200, "max_raise_ok": 200, "max_raise_no_word": 400, "max_over_20": 400,
            "max_halted": 403, "run_started": 202, "run_running": 202, "run_halted": 403, "preview_morning": 200, "preview_busy": 409, "forget_ok": 200, "forget_halted": 403}
    assert set(want) == ANSWERS
    for key, status in want.items():
        assert set(s[key]) == {"status", "body"} and s[key]["status"] == status, key
    assert s["save_needs_real"]["body"]["needs_word"] == "REAL" and s["save_needs_off"]["body"]["needs_word"] == "OFF"
    assert all("needs_word" not in v["body"] for k, v in s.items() if k in ANSWERS and k not in ("save_needs_real", "save_needs_off", "save_mixed_alert_needs_real"))
    # while stopped: the four refusals, and what stays allowed
    assert all(s[k]["body"]["error"].startswith("HALT is set since") for k in ("save_halted_auto", "save_halted_off", "enable_halted", "budget_halted", "max_halted", "run_halted", "forget_halted"))
    assert s["save_halted_lower"]["body"]["applied"] == {"AUTO_TRADE": "false"} and s["disable_halted"]["body"] == {"live_enabled": False, "mode": "dry"} and s["budget_lower_halted"]["body"]["applied"] is True
    assert s["enable_ok"]["body"] == {"live_enabled": True, "mode": "live"} and s["budget_raise_ok"]["body"]["applied"] is False and s["budget_raise_ok"]["body"]["effective_at"] == "2026-12-15T11:10:00+05:30"
    assert "OSError" in s["save_warning"]["body"]["warning"] and s["save_warning"]["body"]["ok"] is True
    assert s["preview_morning"]["body"]["text"].startswith("Today: what to buy and what to watch, Tue 15 Dec 2026") and "Unavailable" in s["preview_morning"]["body"]["text"]
    assert s["run_running"]["body"] == {"started": False, "running": True} and s["forget_ok"]["body"] == {"ok": True, "removed": ["seen deals", "recommendations", "past runs", "Live account curve"]}
    assert "<img src=x onerror=alert(1)>" in s["save_halted_hostile"]["body"]["error"]


def test_the_settings_fixture_holds_no_machine_path_no_key_and_no_address():
    text = FIXTURE.read_text(encoding="utf-8")
    assert not re.search(r"/tmp/|/home/|/root/|/var/|/Users/|[A-Za-z]:\\\\|pytest-of|tmp[a-z0-9_]{6,}", text), "a temp or machine path got into the fixture"
    assert "repaired: state/live_budget.json" in text, "the engine's own text, with the temp folder written as state"
    assert "sample-not-a-token" not in text and "sample-chat" not in text and "sample-api-key" not in text, "a saved token or key is never echoed by the engine"
    assert not re.search(r"(?<!you)\S+@\S+\.\S+", text.replace("you@example.com", "")), "no address (the engine's own example sentence is the one text that holds one)"
    for m in re.finditer(r"https?://[^\s\"']*", text):
        assert ".example.invalid/" in m.group(0) + "/", m.group(0)


def test_a_swallowed_trip_wire_is_still_found_after_the_build():
    """An `except Exception` in the engine can swallow the AssertionError a trip-wire raises, but the hit is recorded first and `build()` ends by asserting the list is empty."""
    from tests import next_settings_answers as built
    built.TRIPS.clear()
    try:
        built.boom("a Groww client")()
    except Exception:   # noqa: BLE001 - what an engine's broad except does
        pass
    assert built.TRIPS == ["a Groww client"]
    with pytest.raises(AssertionError, match="a Groww client"):
        built.assert_no_trips()
    built.TRIPS.clear()
    built.assert_no_trips()
    src = (HERE / "next_settings_answers.py").read_text(encoding="utf-8")
    assert "assert_no_trips()" in src.split("def build(", 1)[1], "build() ends with the assertion"
    assert src.count("TRIPS.append") >= 3 and "def boom(" in src
    assert "def boom(name" not in src.split("def guarded(", 1)[1], "the python -m guard uses the same recording trip-wire"


def test_a_trip_wire_that_fires_fails_the_build_and_is_never_an_answer():
    from tests import next_settings_answers as built

    def trip():
        raise AssertionError("the settings fixture builder reached something it must not")
    with pytest.raises(AssertionError):
        built._read(trip)
    assert built._read(lambda: 1 / 0)["__error"]["status"] == 500
    assert callable(built.guarded)


def test_the_builder_builds_no_groww_broker_and_no_engine_can_trade_through_it(tmp_path):
    """Every world's broker is the practice one (never "groww"), whatever the state says about real orders."""
    from tests import next_settings_answers as built
    w = built.World(tmp_path, "w", built.env_text(auto=True, real=True), real=True, auto_trade=True)
    assert type(w.app.broker).__name__ == "LocalPaperBroker" and w.settings.broker == "local"
    src = (HERE / "next_settings_answers.py").read_text(encoding="utf-8")
    b, g = "bro" + "ker", "gro" + "ww"   # (written in pieces: the scan of tests/ for the Groww broker reads this very file)
    assert not re.search(rf"(?i)\b{b}\b[\"']?\s*[=:]\s*[\"']{g}[\"']|{b}={g}", src)


def test_the_model_offers_the_engines_own_sources_and_writers():
    """The model's labels are this page's own words, but the VALUES it offers are held to the engine's own lists, so the two cannot drift."""
    from trading_agent import ui
    from trading_agent.config import DIGEST_WRITERS
    out = _run_harness("Asia/Kolkata")
    assert {k: sorted(v) for k, v in out["copies"]["sources"].items()} == {k: sorted(v) for k, v in ui.WATCH_SOURCES.items()}
    assert sorted(out["copies"]["writers"]) == sorted(DIGEST_WRITERS)


def test_the_watch_list_holds_the_most_names_the_engine_allows():
    """The watch list card says how many names it takes and refuses more before sending; the number is the engine's own, held here."""
    from trading_agent.config import MAX_INVESTORS
    assert _run_harness("Asia/Kolkata")["copies"]["maxInvestors"] == MAX_INVESTORS


def test_the_page_reads_a_typed_time_and_a_list_of_names_as_the_engine_does():
    """What the Daily emails boxes and the watch list accept is what the engine accepts, and what the page then sends reads the same way in the engine: one shared file of typed
    strings goes through config.parse_hhmm / config.parse_investors here and through the page's model in the Node harness. The page is stricter than the engine in exactly three ways, each
    flagged in the shared file and each asserted below:
      1. digits that are not 0-9 in a time (the engine reads Arabic-Indic or full-width digits; the page refuses them), flagged `pageStricter: "digits"`;
      2. a comma inside a name (the page sends a comma list, so a comma would split the name), flagged `comma`;
      3. a character that cannot be seen, in a time, a name, an email or a secret: a control character (U+0000 to U+001F, U+007F to U+009F, a newline only where it ends an investors line), U+FEFF,
         U+200B to U+200F, U+2028 to U+202F, U+2060, U+00AD, U+180E, U+2061 to U+2064, U+FE00 to U+FE0F, U+3164, U+115F, U+1160, U+E0000 to U+E007F (a tab is white space to the engine and to the page in a time and in a list of names; the email and the secrets still refuse it). The engine strips some of these (the control characters and U+0085, U+2028 to U+202F, as white space), keeps others inside a name (U+200B, U+FEFF,
         U+2060, U+007F) and refuses others in a time; a browser trims U+FEFF and does not trim U+0085 or U+001C to U+001F. The two readings differ, so the page refuses the text and sends nothing:
         flagged `pageStricter: "invisible"` (times) or `invisible` (names). The email and the secrets have no engine parser to compare with (the engine saves what it is given); the page refuses them the same way."""
    from trading_agent.config import MAX_INVESTORS, parse_hhmm, parse_investors
    cases = json.loads((HERE / "settings_input_cases.json").read_text(encoding="utf-8"))
    out = _run_harness("Asia/Kolkata")["copies"]
    assert [c["text"] for c in out["timeCases"]] == [c["text"] for c in cases["times"]]
    assert [c["text"] for c in out["investorCases"]] == [c["text"] for c in cases["investors"]]
    kinds = [c.get("pageStricter") for c in cases["times"]]
    assert set(kinds) == {None, "digits", "invisible"} and kinds.count("digits") >= 1 and kinds.count("invisible") >= 10 and kinds.count(None) >= 20
    for case, page in zip(cases["times"], out["timeCases"]):
        try:
            engine = parse_hhmm(case["text"])
        except ValueError:
            engine = None
        kind = case.get("pageStricter")
        if kind == "digits":
            assert engine is not None and page["page"] is None, case["text"]
            assert any(ord(ch) > 127 and ch.isdigit() for ch in case["text"]), "flagged only for digits that are not 0-9: " + repr(case["text"])
        elif kind == "invisible":
            assert page["page"] is None, case["text"]
            assert any(_unseen(ch, tab_ok=True) for ch in case["text"]), "flagged only for a character that cannot be seen: " + repr(case["text"])
        else:
            assert page["page"] == engine, (case["text"], page["page"], engine)
            assert not any(_unseen(ch, tab_ok=True) for ch in case["text"]), "an unflagged case holds no character that cannot be seen: " + repr(case["text"])
    assert sum(1 for c in cases["times"] if c.get("pageStricter") == "invisible" and _engine_reads_time(c["text"])) >= 4, "some of the unseen cases are ones the engine really does read: that is where the two differ"
    for case, page in zip(cases["investors"], out["investorCases"]):
        if case.get("invisible"):
            assert page["invisible"] is True and page["names"] == [] and page["tooMany"] is False and page["comma"] is False, case["text"]
            assert any(_unseen(ch, newline_ok=True, tab_ok=True) for ch in case["text"]), "flagged only for a character that cannot be seen: " + repr(case["text"])
            continue
        assert page["invisible"] is False and not any(_unseen(ch, newline_ok=True, tab_ok=True) for ch in case["text"]), case["text"]
        if case.get("comma"):
            assert page["comma"] is True, case["text"]
            continue
        assert page["comma"] is False, case["text"]
        try:
            names, error = parse_investors(case["text"]), None
        except ValueError as e:
            names, error = [], str(e)
        if error is None:
            assert page["names"] == names and page["tooMany"] is False, (case["text"], page, names)
            assert parse_investors(",".join(page["names"])) == names, "what the page sends reads the same in the engine"
        elif "at most" in error:
            assert page["tooMany"] is True and len(page["names"]) > MAX_INVESTORS, (case["text"], page)
        else:
            assert page["names"] == [] and page["tooMany"] is False, (case["text"], page)
    assert sum(1 for c in cases["investors"] if c.get("invisible")) >= 10


def _unseen(ch, newline_ok=False, tab_ok=False):
    """The characters the page refuses, written again here as numbers (the page's own list is in settings-model.js). A tab is white space to the engine, so a time and a list of names accept it (tab_ok)."""
    c = ord(ch)
    return ((c <= 31 and not (newline_ok and c == 10) and not (tab_ok and c == 9)) or 127 <= c <= 159 or c == 0xFEFF or 0x200B <= c <= 0x200F or 0x2028 <= c <= 0x202F or c == 0x2060
            or c in (0x00AD, 0x180E, 0x3164, 0x115F, 0x1160) or 0x2061 <= c <= 0x2064 or 0xFE00 <= c <= 0xFE0F or 0xE0000 <= c <= 0xE007F)


def _engine_reads_time(text):
    from trading_agent.config import parse_hhmm
    try:
        parse_hhmm(text)
    except ValueError:
        return False
    return True


def test_the_per_order_top_the_page_and_the_service_hold_is_the_engines():
    """The engine does not send its top for one order (a percent of the budget); the page's model and the service each hold one number, and both are held to the engine's own."""
    import re

    from trading_agent import live_offers
    nxt = HERE.parent / "trading_agent" / "ui" / "next"
    model = (nxt / "pages" / "settings-model.js").read_text(encoding="utf-8")
    service = (nxt / "services" / "settings-service.js").read_text(encoding="utf-8")
    assert [float(x) for x in re.findall(r"var PCT_CAP = ([\d.]+);", model)] == [live_offers.HARD_MAX_ORDER_PCT]
    assert [float(x) for x in re.findall(r"function percent\(v\) \{[^}]*v <= ([\d.]+)", service)] == [live_offers.HARD_MAX_ORDER_PCT]


def test_the_safeguards_card_writes_what_the_engine_judges_less_safe_and_names_the_stop_loss_row_the_engine_has():
    """The Safeguards card writes the row's own `on_value` to protect and its opposite to stop protecting; the engine must judge the opposite as a weakening (the word OFF) and `on_value` as none, for every safeguard,
    the two that are less safe switched ON included. The one row the page gives a real-orders note (`GTT_ROW`) is a safeguard the engine has, and the service's card keys are the engine's own settings names."""
    from trading_agent.config import SAFEGUARDS, judge_save
    for env, sg in SAFEGUARDS.items():
        protects, weakens = f"{env}={'true' if sg.safe else 'false'}\n", f"{env}={'false' if sg.safe else 'true'}\n"
        assert judge_save(protects, weakens).weakened == (env,), env
        assert judge_save(weakens, protects).weakened == (), env
    assert {env for env, sg in SAFEGUARDS.items() if sg.safe is False} == {"GROWW_SELL_T1", "GROWW_DDPI_CONFIRMED"}   # (the two the card says read the other way round)
    nxt = HERE.parent / "trading_agent" / "ui" / "next"
    model = (nxt / "pages" / "settings-model.js").read_text(encoding="utf-8")
    service = (nxt / "services" / "settings-service.js").read_text(encoding="utf-8")
    gtt = re.findall(r'var GTT_ROW = "([A-Z0-9_]+)";', model)
    assert gtt == ["GROWW_GTT_STOPS"] and gtt[0] in SAFEGUARDS and "stop-loss" in SAFEGUARDS[gtt[0]].guards
    keys = re.findall(r"safeguards: Object\.freeze\(\[([^\]]*)\]\)", service)
    assert len(keys) == 1 and re.findall(r'"([a-z0-9_]+)"', keys[0]) == [sg.setting for sg in SAFEGUARDS.values()]
