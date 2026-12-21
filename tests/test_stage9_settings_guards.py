"""Stage 9, Part A, Task 1: the pure judge of a settings save.

Does a save switch automatic trading on, and which safeguards does it move to their less safe position? Judged from the
bytes of the .env text, read both ways the watch may read it (as on Linux, and with names in any case as on Windows).
No server, no network, no broker: fakes and text only.
"""

from __future__ import annotations

import os
from dataclasses import replace

import pytest

from trading_agent import config
from trading_agent.config import (MARKET_GUARD, SAFEGUARDS, Judged, judge_memory, judge_save, load_settings,
                                  safeguard_states)

KEYS = ("PRICE_BAND_FILTER", "ASM_GSM_FILTER", "RESULTS_BLACKOUT_FILTER", "PLEDGE_FILTER", "INTEGRATION_CHECK",
        "GROWW_GTT_STOPS", "GROWW_SELL_T1", "GROWW_DDPI_CONFIRMED")


def _safe(key: str) -> str:
    return "true" if SAFEGUARDS[key].safe else "false"


def _weak(key: str) -> str:
    return "false" if SAFEGUARDS[key].safe else "true"


@pytest.fixture(autouse=True)
def _clean_env(monkeypatch):
    for k in list(os.environ):
        if k.lower().endswith("_proxy"):
            monkeypatch.delenv(k, raising=False)
    for k in (*KEYS, "AUTO_TRADE", "MARKET"):
        monkeypatch.delenv(k, raising=False)


# Mutation killed: a key dropped from SAFEGUARDS, or a row renamed, changes this exact list.
def test_the_eight_safeguards_are_exactly_the_decided_table_in_order():
    assert tuple(SAFEGUARDS) == KEYS
    assert MARKET_GUARD.startswith("the Indian buy filters")


def test_the_table_is_read_only():
    with pytest.raises(TypeError):
        SAFEGUARDS["NEW"] = SAFEGUARDS["PRICE_BAND_FILTER"]  # type: ignore[index]
    with pytest.raises(Exception):
        SAFEGUARDS["PRICE_BAND_FILTER"].safe = False  # type: ignore[misc]


# Mutation killed: GROWW_SELL_T1 (or the DDPI warning) given safe=True; a default that is not the loader's.
def test_each_safeguard_has_its_safe_position_and_the_loaders_default(tmp_path):
    env = tmp_path / ".env"
    env.write_text("", encoding="utf-8")
    loaded = load_settings(env)
    from trading_agent.ui import EDITABLE_ENV_KEYS
    assert {k for k, v in SAFEGUARDS.items() if not v.safe} == {"GROWW_SELL_T1", "GROWW_DDPI_CONFIRMED"}
    for key, sg in SAFEGUARDS.items():
        assert EDITABLE_ENV_KEYS[sg.setting] == key
        assert getattr(loaded, sg.setting) is sg.default, key
        assert sg.label and sg.guards and isinstance(sg.safe, bool)


@pytest.mark.parametrize("key", KEYS)
def test_turning_a_filter_off_is_a_weakening_and_on_is_not(key):
    assert judge_save(f"{key}={_safe(key)}\n", f"{key}={_weak(key)}\n") == Judged(False, (key,))
    if SAFEGUARDS[key].default == SAFEGUARDS[key].safe:   # from the default (the safe position)
        assert judge_save("", f"{key}={_weak(key)}\n") == Judged(False, (key,))
    else:   # GTT stops: the default is the less safe position, so saying nothing is already weak
        assert judge_save("", f"{key}={_weak(key)}\n") == Judged(False, ())
    assert judge_save(f"{key}={_weak(key)}\n", f"{key}={_safe(key)}\n") == Judged(False, ())
    # the other way round, from the default
    assert judge_save("", f"{key}={_safe(key)}\n") == Judged(False, ())


def test_t1_and_ddpi_weaken_when_switched_on():
    assert judge_save("", "GROWW_SELL_T1=true\n").weakened == ("GROWW_SELL_T1",)
    assert judge_save("", "GROWW_DDPI_CONFIRMED=true\n").weakened == ("GROWW_DDPI_CONFIRMED",)
    assert judge_save("GROWW_SELL_T1=true\n", "GROWW_SELL_T1=false\n").weakened == ()
    assert judge_save("", "GROWW_SELL_T1=false\n").weakened == ()
    # the default of GTT stops is off, so saving it off is the default and not new
    assert judge_save("GROWW_GTT_STOPS=true\n", "GROWW_GTT_STOPS=false\n").weakened == ("GROWW_GTT_STOPS",)
    assert judge_save("", "GROWW_GTT_STOPS=false\n").weakened == ()


def test_weakened_comes_in_table_order_whatever_the_file_order():
    after = "GROWW_SELL_T1=true\nPLEDGE_FILTER=false\nPRICE_BAND_FILTER=false\n"
    assert judge_save("", after).weakened == ("PRICE_BAND_FILTER", "PLEDGE_FILTER", "GROWW_SELL_T1")


# The old page's single Save keeps working: a file already weak under both readings is not weakened again.
def test_a_file_already_weak_under_both_readings_is_not_weakened_again():
    assert judge_save("PRICE_BAND_FILTER=false\n", "PRICE_BAND_FILTER=false\nBSE_DEALS=false\n") == Judged(False, ())


# Mutation killed: any/all swapped in the "after" reading (would miss a save weak under one reading only).
def test_either_reading_of_the_after_text_counts():
    assert judge_save("", "price_band_filter=false\n").weakened == ("PRICE_BAND_FILTER",)  # off on Windows only
    assert judge_save("", "PRICE_BAND_FILTER=true\nprice_band_filter=false\n").weakened == ()  # first wins in both
    assert judge_save("", "price_band_filter=false\nPRICE_BAND_FILTER=true\n").weakened == ("PRICE_BAND_FILTER",)


# Mutation killed: any/all swapped in the "before" reading (a file only mixed before is not certainly weak).
def test_a_file_weak_under_one_reading_only_before_is_not_certainly_weak():
    mixed = "price_band_filter=false\nPRICE_BAND_FILTER=true\n"
    assert safeguard_states(mixed)["PRICE_BAND_FILTER"] is None
    # A file that stays mixed in the same way is not weakened by an unrelated save: under neither reading did the
    # safeguard move (found by the Task 14 review: otherwise a mixed file refuses every save while stopped, even
    # switching automatic trading off, against D1).
    assert judge_save(mixed, mixed + "BSE_DEALS=false\n").weakened == ()
    # ...but a save that makes EITHER reading less safe than that same reading was is still a weakening
    assert judge_save(mixed, "price_band_filter=false\nPRICE_BAND_FILTER=false\n").weakened == ("PRICE_BAND_FILTER",)
    assert judge_save("PRICE_BAND_FILTER=true\n", mixed).weakened == ("PRICE_BAND_FILTER",)
    assert judge_save(mixed, "PRICE_BAND_FILTER=true\n").weakened == ()   # made safe under both
    # the first line for a name wins in both readings, so this order is safe under both (not mixed)
    safe_first = "PRICE_BAND_FILTER=true\nprice_band_filter=false\n"
    assert safeguard_states(safe_first)["PRICE_BAND_FILTER"] is True
    assert judge_save(safe_first, safe_first + "X=1\n").weakened == ()


# Mutation killed: the default ignored for a missing or empty value.
def test_a_missing_or_empty_value_means_the_default():
    assert judge_save("PRICE_BAND_FILTER=\n", "PRICE_BAND_FILTER=false\n").weakened == ("PRICE_BAND_FILTER",)
    assert judge_save("", "PRICE_BAND_FILTER=\n").weakened == ()  # empty is the default (on)
    assert judge_save("GROWW_SELL_T1=\n", "GROWW_SELL_T1=true\n").weakened == ("GROWW_SELL_T1",)
    assert judge_save("", "GROWW_SELL_T1=\n").weakened == ()  # empty is the default (off)
    assert safeguard_states("")["GROWW_GTT_STOPS"] is False and safeguard_states("")["PLEDGE_FILTER"] is True


@pytest.mark.parametrize("value", ["false", "FALSE", "False", "0", "no", "off", "OFF", "nope", "garbage", " false ",
                                   '"false"', "'0'"])
def test_every_value_the_loader_reads_as_off_is_off(value):
    assert judge_save("", f"PRICE_BAND_FILTER={value}\n").weakened == ("PRICE_BAND_FILTER",)


@pytest.mark.parametrize("value", ["true", "TRUE", "1", "yes", "on", "On", '"true"'])
def test_every_value_the_loader_reads_as_on_is_on(value):
    assert judge_save("PRICE_BAND_FILTER=false\n", f"PRICE_BAND_FILTER={value}\n").weakened == ()
    assert judge_save("", f"GROWW_SELL_T1={value}\n").weakened == ("GROWW_SELL_T1",)


def test_the_text_is_read_as_the_loader_reads_it():
    # comments and lines without = are not settings; spaces around = and name are trimmed; CRLF lines; a BOM is the
    # caller's to remove (decode_dotenv does that), so none here
    assert judge_save("", "# PRICE_BAND_FILTER=false\nPRICE_BAND_FILTER\n").weakened == ()
    assert judge_save("", "  PRICE_BAND_FILTER = false  \r\nBSE_DEALS=true\r\n").weakened == ("PRICE_BAND_FILTER",)


def test_duplicate_keys_the_first_wins_as_the_loader_does():
    assert judge_save("", "PRICE_BAND_FILTER=false\nPRICE_BAND_FILTER=true\n").weakened == ("PRICE_BAND_FILTER",)
    assert judge_save("", "PRICE_BAND_FILTER=true\nPRICE_BAND_FILTER=false\n").weakened == ()


def test_one_moved_safe_and_another_moved_unsafe_in_one_save_reports_only_the_unsafe():
    before = "PRICE_BAND_FILTER=false\nPLEDGE_FILTER=true\n"
    after = "PRICE_BAND_FILTER=true\nPLEDGE_FILTER=false\n"
    assert judge_save(before, after) == Judged(False, ("PLEDGE_FILTER",))


def test_a_save_that_changes_nothing_judges_nothing():
    for text in ("", "AUTO_TRADE=true\nPRICE_BAND_FILTER=false\nMARKET=us\nGROWW_SELL_T1=true\n",
                 "price_band_filter=false\nPRICE_BAND_FILTER=true\n"):
        assert judge_save(text, text) == Judged(False, ())


# Mutation killed: any/all swapped for AUTO_TRADE in either text.
def test_auto_on():
    assert judge_save("AUTO_TRADE=false\n", "AUTO_TRADE=true\n").auto_on
    assert judge_save("", "AUTO_TRADE=true\n").auto_on
    assert judge_save("AUTO_TRADE=false\n", "auto_trade=true\n").auto_on  # on under the folded reading only
    assert not judge_save("AUTO_TRADE=true\n", "AUTO_TRADE=true\nBSE_DEALS=false\n").auto_on
    assert not judge_save("AUTO_TRADE=true\n", "AUTO_TRADE=false\n").auto_on
    assert not judge_save("AUTO_TRADE=false\n", "AUTO_TRADE=false\n").auto_on
    assert not judge_save("", "").auto_on
    # on before under one reading only: a save that leaves both readings as they were switches nothing on (each reading
    # is compared with itself), but switching on the reading that was off does
    before = "auto_trade=true\nAUTO_TRADE=false\n"
    assert not judge_save(before, before + "X=1\n").auto_on
    assert judge_save(before, "auto_trade=true\nAUTO_TRADE=true\n").auto_on


def test_auto_trade_values():
    for v in ("true", "1", "yes", "on", "TRUE"):
        assert judge_save("", f"AUTO_TRADE={v}\n").auto_on
    for v in ("false", "0", "no", "off", "", "maybe"):
        assert not judge_save("", f"AUTO_TRADE={v}\n").auto_on


def test_market_in_to_us_is_a_weakening():
    assert judge_save("MARKET=in\n", "MARKET=us\n").weakened == ("MARKET",)
    assert judge_save("", "MARKET=us\n").weakened == ("MARKET",)  # the default is in
    assert judge_save("", "MARKET=US\n").weakened == ("MARKET",)  # the loader lower-cases it
    assert judge_save("MARKET=us\n", "MARKET=in\n").weakened == ()
    assert judge_save("MARKET=us\n", "MARKET=us\nBSE_DEALS=true\n").weakened == ()
    assert judge_save("MARKET=us\n", "MARKET=\n").weakened == ()  # empty is in
    assert judge_save("", "market=us\n").weakened == ("MARKET",)  # on Windows only
    assert judge_save("MARKET=us\n", "").weakened == ()


def test_market_comes_last_in_weakened():
    assert judge_save("", "MARKET=us\nPRICE_BAND_FILTER=false\n").weakened == ("PRICE_BAND_FILTER", "MARKET")


def test_safeguard_states_three_answers():
    states = safeguard_states("PRICE_BAND_FILTER=false\nASM_GSM_FILTER=true\n"
                              "pledge_filter=false\nPLEDGE_FILTER=true\nGROWW_SELL_T1=true\n")
    assert states["PRICE_BAND_FILTER"] is False   # less safe under both
    assert states["ASM_GSM_FILTER"] is True       # safe under both
    assert states["PLEDGE_FILTER"] is None        # first value for the name differs by case: readings disagree
    assert states["GROWW_SELL_T1"] is False       # true is the less safe position of this one
    assert states["GROWW_DDPI_CONFIRMED"] is True  # missing: the default (off) is the safe position
    assert states["GROWW_GTT_STOPS"] is False      # missing: the default (off) is the less safe position
    assert tuple(states) == KEYS


def test_the_two_readings_in_the_mixed_example_really_differ():
    # the folded reading keeps the first line for a name across cases, the exact one only sees the exact name
    states = safeguard_states("PLEDGE_FILTER=true\nPLEDGE_FILTER2=x\npledge_filter=false\n")
    assert states["PLEDGE_FILTER"] is True  # both readings keep the first line
    states = safeguard_states("pledge_filter=false\n")
    assert states["PLEDGE_FILTER"] is None  # exact reading never sees it (default on), folded sees false


class _S:
    """A stand-in with only the attributes the judge reads."""

    def __init__(self, **kw):
        self.auto_trade = False
        self.market = "in"
        for key, sg in SAFEGUARDS.items():
            setattr(self, sg.setting, sg.safe)
        self.__dict__.update(kw)


@pytest.mark.parametrize("key", KEYS)
def test_memory_form_matches_file_form_for_every_key(key):
    sg = SAFEGUARDS[key]
    for before_safe in (True, False):
        for after_safe in (True, False):
            before_val = sg.safe if before_safe else (not sg.safe)
            after_val = sg.safe if after_safe else (not sg.safe)
            mem = judge_memory(_S(**{sg.setting: before_val}), {key: "true" if after_val else "false"})
            file = judge_save(f"{key}={'true' if before_val else 'false'}\n",
                              f"{key}={'true' if after_val else 'false'}\n")
            assert mem == file, (key, before_safe, after_safe)


def test_memory_form_auto_and_market_match_file_form():
    for b in (True, False):
        for a in (True, False):
            mem = judge_memory(_S(auto_trade=b), {"AUTO_TRADE": "true" if a else "false"})
            file = judge_save(f"AUTO_TRADE={'true' if b else 'false'}\n", f"AUTO_TRADE={'true' if a else 'false'}\n")
            assert mem == file
    for b in ("in", "us"):
        for a in ("in", "us"):
            assert judge_memory(_S(market=b), {"MARKET": a}) == judge_save(f"MARKET={b}\n", f"MARKET={a}\n")


def test_memory_form_ignores_what_is_not_in_the_save():
    assert judge_memory(_S(price_band_filter=False), {"BSE_DEALS": "true"}) == Judged(False, ())
    assert judge_memory(_S(), {}) == Judged(False, ())
    assert judge_memory(_S(), {"AUTO_TRADE": "true", "PLEDGE_FILTER": "false", "MARKET": "us"}) == \
        Judged(True, ("PLEDGE_FILTER", "MARKET"))


def test_judged_is_immutable_and_comparable():
    j = Judged(True, ("PLEDGE_FILTER",))
    with pytest.raises(Exception):
        j.auto_on = False  # type: ignore[misc]
    assert replace(j, auto_on=False) == Judged(False, ("PLEDGE_FILTER",))
    assert config.SAFEGUARDS is SAFEGUARDS


# =====================================================================================================================
# Task 2: POST /api/settings over the real handler (fakes only). Stopped means no new risk (D1); the word OFF (D3).
# =====================================================================================================================
import json  # noqa: E402
import threading  # noqa: E402

from tests.test_ui import (LIVE_ENV, REAL_ORDERS_REFUSAL, _env_text, _get, _live_env, _post,  # noqa: E402,F401
                           server)
from trading_agent import killswitch  # noqa: E402
from trading_agent.ui import App, make_server  # noqa: E402

OFF_REFUSAL_START = "This save switches off "
RELEASE_HINT = "Release with: python -m trading_agent kill-switch --release"
HALT_START = "HALT is set"


def _halt(app, raw: bytes | None = None):
    d = app.settings.state_dir
    d.mkdir(parents=True, exist_ok=True)
    (d / "HALT").write_bytes(raw if raw is not None else json.dumps(
        {"at": "2026-12-19T04:00:00+00:00", "by": "test", "cancel_gtt": False}).encode())


def _save(base, body):
    return _post(base + "/api/settings", body)


def _file_weak_text(key):
    return f"{key}={_weak(key)}\n"


@pytest.fixture
def offline_app(settings):
    app = App(settings, dotenv=None)
    srv = make_server(app, port=0)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    yield f"http://127.0.0.1:{srv.server_address[1]}", app
    srv.shutdown()
    srv.server_close()


def _memory(app, key):
    return getattr(app.settings, SAFEGUARDS[key].setting)


def _body(key, safe: bool):
    return {SAFEGUARDS[key].setting: SAFEGUARDS[key].safe if safe else not SAFEGUARDS[key].safe}


# ---- the word OFF -------------------------------------------------------------------------------------------------

# Mutation killed: confirm_off compared after .strip() or .upper() (" OFF", "off", "OFF " would pass).
@pytest.mark.parametrize("word", ["off", " OFF", "Off", "OFF ", "OFF\n", "\tOFF", "REAL", "ENABLE", "RAISE", "HALT",
                                  "", None, True, 1, ["OFF"], "ＯＦＦ", "0FF"])
def test_a_safeguard_off_needs_the_exact_word(server, word):
    base, app = server
    env = _live_env(app, text="MARKET=in\n")
    before = _env_text(env)
    body = {"price_band_filter": False}
    if word is not None:
        body["confirm_off"] = word
    status, j = _save(base, body)
    assert status == 400 and j["needs_word"] == "OFF", (word, j)
    assert j["error"].startswith(OFF_REFUSAL_START) and "Type OFF" in j["error"] and "the price-band filter" in j["error"]
    assert _env_text(env) == before and app.settings.price_band_filter is True


def test_the_exact_word_lets_it_through_and_is_not_written_to_the_file(server):
    base, app = server
    env = _live_env(app, text="MARKET=in\n")
    status, j = _save(base, {"price_band_filter": False, "confirm_off": "OFF"})
    assert status == 200 and j["applied"] == {"PRICE_BAND_FILTER": "false"}
    text = _env_text(env)
    assert "PRICE_BAND_FILTER=false" in text and "confirm_off" not in text.lower() and "=OFF" not in text
    assert app.settings.price_band_filter is False


@pytest.mark.parametrize("key", KEYS)
def test_every_safeguard_needs_the_word_to_reach_its_less_safe_position(server, key):
    base, app = server
    env = _live_env(app, text=f"MARKET=in\n{key}={_safe(key)}\n")
    setattr(app.settings, SAFEGUARDS[key].setting, SAFEGUARDS[key].safe)
    before = _env_text(env)
    status, j = _save(base, _body(key, safe=False))
    assert status == 400 and j["needs_word"] == "OFF" and SAFEGUARDS[key].label in j["error"], j
    assert _env_text(env) == before and _memory(app, key) is SAFEGUARDS[key].safe
    status, j = _save(base, {**_body(key, safe=False), "confirm_off": "OFF"})
    assert status == 200 and j["applied"] == {key: _weak(key)}
    assert _memory(app, key) is (not SAFEGUARDS[key].safe)


@pytest.mark.parametrize("key", KEYS)
def test_switching_a_safeguard_on_needs_nothing(server, key):
    base, app = server
    env = _live_env(app, text=f"MARKET=in\n{key}={_weak(key)}\n")
    setattr(app.settings, SAFEGUARDS[key].setting, not SAFEGUARDS[key].safe)
    status, j = _save(base, _body(key, safe=True))
    assert status == 200 and j["applied"] == {key: _safe(key)}, j
    assert f"{key}={_safe(key)}" in _env_text(env)


def test_market_to_us_needs_the_word(server):
    base, app = server
    env = _live_env(app, text="MARKET=in\n")
    before = _env_text(env)
    status, j = _save(base, {"market": "us"})
    assert status == 400 and j["needs_word"] == "OFF" and "switching the market to US" in j["error"]
    assert _env_text(env) == before and app.settings.market == "in"
    status, j = _save(base, {"market": "us", "confirm_off": "OFF"})
    assert status == 200 and app.settings.market == "us"
    status, j = _save(base, {"market": "in"})   # back to the safe market needs nothing
    assert status == 200 and app.settings.market == "in"


# Mutation killed: the word judged from the request (any safeguard key present) instead of the saved file.
def test_the_word_is_judged_from_the_file_not_the_request(server):
    base, app = server
    env = _live_env(app, text="MARKET=in\nPRICE_BAND_FILTER=false\n")
    app.settings.price_band_filter = False
    status, j = _save(base, {"price_band_filter": False, "bse_deals": False})
    assert status == 200, j
    assert "BSE_DEALS=false" in _env_text(env)


def test_a_save_that_moves_one_safeguard_safe_and_another_unsafe_needs_the_word_for_the_unsafe_one(server):
    base, app = server
    env = _live_env(app, text="MARKET=in\nPRICE_BAND_FILTER=false\nPLEDGE_FILTER=true\n")
    app.settings.price_band_filter = False
    before = _env_text(env)
    status, j = _save(base, {"price_band_filter": True, "pledge_filter": False})
    assert status == 400 and j["needs_word"] == "OFF" and "the pledge filter" in j["error"]
    assert "price-band" not in j["error"] and _env_text(env) == before and app.settings.price_band_filter is False
    status, j = _save(base, {"price_band_filter": True, "pledge_filter": False, "confirm_off": "OFF"})
    assert status == 200
    text = _env_text(env)
    assert "PRICE_BAND_FILTER=true" in text and "PLEDGE_FILTER=false" in text


def test_the_refusal_names_every_safeguard_it_would_switch_off(server):
    base, app = server
    _live_env(app, text="MARKET=in\n")
    status, j = _save(base, {"price_band_filter": False, "asm_gsm_filter": False, "groww_sell_t1": True})
    assert status == 400 and j["needs_word"] == "OFF"
    for label in ("the price-band filter", "the ASM/GSM filter", "the T1 guard"):
        assert label in j["error"]


def test_the_old_pages_whole_save_needs_no_word_for_an_unrelated_change(server):
    """The body the old page builds (every field of its dialog, from a snapshot): only an email time differs."""
    base, app = server
    _live_env(app, text="MARKET=in\n")
    _, st = _get(base + "/api/state")
    s = st["settings"]
    whole = {k: s[k] for k in ("bse_deals", "flows_breadth", "price_band_filter", "asm_gsm_filter",
                               "results_blackout_filter", "pledge_filter", "integration_check", "groww_gtt_stops",
                               "groww_ddpi_confirmed", "groww_sell_t1", "telegram_alerts", "telegram_commands",
                               "digest_morning_on", "digest_evening_on", "digest_writer", "digest_bulletin",
                               "digest_charts", "market", "integration_claude")}
    whole.update(digest_morning="07:30", digest_evening=s["digest_evening"], notify_email_to="a@example.com")
    status, j = _save(base, whole)
    assert status == 200, j
    status, j = _save(base, {**whole, "pledge_filter": False})   # the same body with one filter unticked
    assert status == 400 and j["needs_word"] == "OFF"


def test_a_save_that_writes_nothing_is_never_refused_even_while_stopped_and_never_needs_a_word(server):
    base, app = server
    env = _live_env(app, text="MARKET=in\nPRICE_BAND_FILTER=false\nAUTO_TRADE=false\n")
    app.settings.price_band_filter = False
    for halted in (False, True):
        if halted:
            _halt(app)
        data = env.read_bytes()
        status, j = _save(base, {"price_band_filter": False, "auto_trade": False})
        assert status == 200 and env.read_bytes() == data, (halted, j)
        status, j = _save(base, {})
        assert status == 200 and env.read_bytes() == data


# ---- the REAL word is not weakened, and the two words together ----------------------------------------------------

def test_needs_word_reaches_the_page_for_real_and_for_off_and_the_shape_is_otherwise_unchanged(server):
    base, app = server
    _live_env(app)
    status, j = _save(base, {"auto_trade": True})
    assert status == 400 and j == {"error": REAL_ORDERS_REFUSAL, "needs_word": "REAL"}
    status, j = _save(base, {"auto_trade": True, "confirm_real": "REAL", "price_band_filter": False})
    assert status == 400 and set(j) == {"error", "needs_word"} and j["needs_word"] == "OFF"
    status, j = _save(base, {"bse_deals": "maybe"})   # an ordinary 400 carries no needs_word
    assert status == 400 and set(j) == {"error"}


def test_both_words_when_both_are_needed(server):
    base, app = server
    env = _live_env(app, auto="true")
    data = env.read_bytes()
    body = {"pledge_filter": False}
    status, j = _save(base, body)
    assert status == 400 and j["needs_word"] == "REAL" and j["error"] == REAL_ORDERS_REFUSAL
    status, j = _save(base, {**body, "confirm_off": "OFF"})   # OFF alone does not stand in for REAL
    assert status == 400 and j["needs_word"] == "REAL"
    status, j = _save(base, {**body, "confirm_real": "REAL"})
    assert status == 400 and j["needs_word"] == "OFF"
    assert env.read_bytes() == data and app.settings.pledge_filter is True
    status, j = _save(base, {**body, "confirm_real": "REAL", "confirm_off": "OFF"})
    assert status == 200 and "PLEDGE_FILTER=false" in _env_text(env)


@pytest.mark.parametrize("real", ["real", " REAL", "REAL ", "", None, "OFF"])
def test_the_real_word_is_still_exact_when_off_is_given(server, real):
    base, app = server
    env = _live_env(app, auto="true")
    data = env.read_bytes()
    body = {"pledge_filter": False, "confirm_off": "OFF"}
    if real is not None:
        body["confirm_real"] = real
    status, j = _save(base, body)
    assert status == 400 and j["needs_word"] == "REAL" and env.read_bytes() == data


def test_a_save_that_only_arms_still_needs_real_not_off(server):
    base, app = server
    _live_env(app)
    status, j = _save(base, {"auto_trade": True, "confirm_off": "OFF"})
    assert status == 400 and j["needs_word"] == "REAL"


# ---- stopped means no new risk (D1) -------------------------------------------------------------------------------

def _assert_stopped_refusal(status, j, what):
    assert status == 403 and "needs_word" not in j, j
    assert j["error"].startswith(HALT_START) and f"refusing to {what}" in j["error"], j
    assert RELEASE_HINT in j["error"]





# Mutations killed: the halted check after the write; the check reading memory instead of the file; `written` ignored.
@pytest.mark.parametrize("armed_file", [False, True])
def test_while_stopped_automatic_trading_cannot_be_switched_on(server, armed_file):
    base, app = server
    env = _live_env(app, auto="false")
    if not armed_file:
        env = _live_env(app, text="MARKET=in\nAUTO_TRADE=false\n")
    _halt(app)
    before = env.read_bytes()
    for body in ({"auto_trade": True, "confirm_real": "REAL"}, {"auto_trade": True},
                 {"auto_trade": "on", "confirm_real": "REAL", "confirm_off": "OFF"}):
        status, j = _save(base, body)
        _assert_stopped_refusal(status, j, "switch automatic trading on")
        assert env.read_bytes() == before and app.settings.auto_trade is False
    status, j = _save(base, {"auto_trade": False})
    assert status == 200


def test_while_stopped_an_armed_file_that_is_already_on_can_be_switched_off(server):
    base, app = server
    env = _live_env(app, auto="true")
    _halt(app)
    status, j = _save(base, {"auto_trade": False, "confirm_real": "REAL"})
    assert status == 200 and "AUTO_TRADE=false" in _env_text(env) and app.settings.auto_trade is False


def test_the_halted_check_reads_the_file_not_memory(server):
    base, app = server
    env = _live_env(app, text="MARKET=in\nAUTO_TRADE=false\n")
    app.settings.auto_trade = True   # memory (stale) already says on; the file does not
    _halt(app)
    before = env.read_bytes()
    status, j = _save(base, {"auto_trade": True})
    _assert_stopped_refusal(status, j, "switch automatic trading on")
    assert env.read_bytes() == before


@pytest.mark.parametrize("key", KEYS)
def test_while_stopped_no_safeguard_can_be_switched_off_even_with_the_word(server, key):
    base, app = server
    env = _live_env(app, text=f"MARKET=in\n{key}={_safe(key)}\n")
    setattr(app.settings, SAFEGUARDS[key].setting, SAFEGUARDS[key].safe)
    _halt(app)
    before = env.read_bytes()
    for body in ({**_body(key, safe=False), "confirm_off": "OFF"}, _body(key, safe=False)):
        status, j = _save(base, body)
        _assert_stopped_refusal(status, j, "switch off " + SAFEGUARDS[key].label)
        assert env.read_bytes() == before and _memory(app, key) is SAFEGUARDS[key].safe
    status, j = _save(base, {"bse_deals": False})   # another save is allowed
    assert status == 200


@pytest.mark.parametrize("key", KEYS)
def test_while_stopped_switching_a_safeguard_on_is_allowed(server, key):
    base, app = server
    env = _live_env(app, text=f"MARKET=in\n{key}={_weak(key)}\n")
    setattr(app.settings, SAFEGUARDS[key].setting, not SAFEGUARDS[key].safe)
    _halt(app)
    status, j = _save(base, _body(key, safe=True))
    assert status == 200 and f"{key}={_safe(key)}" in _env_text(env)


def test_while_stopped_the_market_cannot_go_to_us_but_can_come_back(server):
    base, app = server
    env = _live_env(app, text="MARKET=in\n")
    _halt(app)
    before = env.read_bytes()
    status, j = _save(base, {"market": "us", "confirm_off": "OFF"})
    _assert_stopped_refusal(status, j, "switch off " + MARKET_GUARD)
    assert env.read_bytes() == before and app.settings.market == "in"
    _live_env(app, text="MARKET=us\n")
    app.settings.market = "us"
    status, j = _save(base, {"market": "in"})
    assert status == 200


def test_the_refusal_names_everything_a_stopped_save_would_do(server):
    base, app = server
    _live_env(app, text="MARKET=in\n")
    _halt(app)
    status, j = _save(base, {"auto_trade": True, "price_band_filter": False, "pledge_filter": False,
                             "confirm_real": "REAL", "confirm_off": "OFF"})
    _assert_stopped_refusal(status, j, "switch automatic trading on and switch off the price-band filter, the pledge filter")


def test_while_stopped_other_saves_still_work(server):
    base, app = server
    env = _live_env(app, text="MARKET=in\n")
    _halt(app)
    for body in ({"digest_morning": "07:45"}, {"watch_investors": ["SAMPLE-A", "SAMPLE-B"]},
                 {"telegram_alerts": True}, {"bse_deals": False}, {"notify_email_to": "a@example.com"},
                 {"digest_morning_on": False}, {"integration_claude": False}):
        status, j = _save(base, body)
        assert status == 200, (body, j)
    assert "DIGEST_MORNING=07:45" in _env_text(env) and "SAMPLE-A" in _env_text(env)


@pytest.mark.parametrize("raw", [b"\xff\xfe\x00\x80 not utf-8", b"", b"not json", b"[1, 2]", b'{"by": 3}'])
def test_an_unreadable_or_odd_halt_file_counts_as_stopped(server, raw):
    base, app = server
    env = _live_env(app, text="MARKET=in\n")
    _halt(app, raw)
    before = env.read_bytes()
    status, j = _save(base, {"price_band_filter": False, "confirm_off": "OFF"})
    assert status == 403 and j["error"].startswith(HALT_START), j
    assert env.read_bytes() == before


def test_a_halt_that_is_a_folder_or_cannot_be_read_counts_as_stopped(server):
    base, app = server
    env = _live_env(app, text="MARKET=in\n")
    (app.settings.state_dir / "HALT").mkdir()
    before = env.read_bytes()
    status, j = _save(base, {"auto_trade": True})
    assert status == 403 and j["error"].startswith(HALT_START)
    assert env.read_bytes() == before


def test_stopped_comes_before_the_words_halted_real_and_off_together(server):
    base, app = server
    env = _live_env(app, auto="true")
    _halt(app)
    before = env.read_bytes()
    for body in ({"pledge_filter": False}, {"pledge_filter": False, "confirm_real": "REAL"},
                 {"pledge_filter": False, "confirm_off": "OFF"},
                 {"pledge_filter": False, "confirm_real": "REAL", "confirm_off": "OFF"}):
        status, j = _save(base, body)
        assert status == 403 and j["error"].startswith(HALT_START), (body, j)
        assert env.read_bytes() == before


def test_while_stopped_a_save_that_needs_only_real_is_still_judged_by_the_real_word(server):
    base, app = server
    _live_env(app, auto="true")
    _halt(app)
    status, j = _save(base, {"bse_deals": False})   # lowers nothing, raises nothing; the file is armed
    assert status == 400 and j["needs_word"] == "REAL"
    status, j = _save(base, {"bse_deals": False, "confirm_real": "REAL"})
    assert status == 200


def test_a_release_makes_the_same_save_work_again(server):
    base, app = server
    _live_env(app, text="MARKET=in\n")
    _halt(app)
    status, _ = _save(base, {"price_band_filter": False, "confirm_off": "OFF"})
    assert status == 403
    (app.settings.state_dir / "HALT").unlink()
    status, _ = _save(base, {"price_band_filter": False, "confirm_off": "OFF"})
    assert status == 200


# ---- concurrent saves, under the existing lock --------------------------------------------------------------------

def test_concurrent_saves_while_stopped_never_let_a_weakening_through(server, monkeypatch):
    import trading_agent.ui as ui
    import time
    base, app = server
    env = _live_env(app, text="MARKET=in\n")
    _halt(app)
    monkeypatch.setattr(ui, "_between_check_and_write", lambda: time.sleep(0.0005))
    for i in range(60):
        env.write_text("MARKET=in\n", encoding="utf-8")
        start = threading.Barrier(3)
        results: dict = {}

        def run(name, body, start=start, results=results):
            start.wait(5)
            try:
                results[name] = app.save_settings(body)
            except Exception as e:  # noqa: BLE001 - reported below
                results[name] = e
        ts = [threading.Thread(target=run, args=("W", {"price_band_filter": False, "confirm_off": "OFF"})),
              threading.Thread(target=run, args=("A", {"auto_trade": True, "confirm_real": "REAL"})),
              threading.Thread(target=run, args=("O", {"bse_deals": bool(i % 2)}))]
        for t in ts:
            t.start()
        for t in ts:
            t.join(10)
        assert all(not t.is_alive() for t in ts), i
        assert isinstance(results["W"], killswitch.Halted) and isinstance(results["A"], killswitch.Halted), results
        assert results["O"]["ok"] is True
        text = env.read_text(encoding="utf-8")
        assert "PRICE_BAND_FILTER" not in text and "AUTO_TRADE" not in text, (i, text)


def test_concurrent_saves_without_the_word_never_write_a_weakening(server, monkeypatch):
    import trading_agent.ui as ui
    import time
    base, app = server
    env = _live_env(app, text="MARKET=in\n")
    monkeypatch.setattr(ui, "_between_check_and_write", lambda: time.sleep(0.0005))
    results: list = []
    lock = threading.Lock()

    def run(body):
        try:
            r: object = app.save_settings(body)
        except Exception as e:  # noqa: BLE001
            r = e
        with lock:
            results.append(r)
    ts = [threading.Thread(target=run, args=({"price_band_filter": False} if i % 2 else {"bse_deals": bool(i % 3)},))
          for i in range(24)]
    for t in ts:
        t.start()
    for t in ts:
        t.join(10)
    assert len(results) == 24
    weak = [r for r in results if isinstance(r, ValueError)]
    assert len(weak) == 12 and all(getattr(r, "word", None) == "OFF" for r in weak)
    assert "PRICE_BAND_FILTER" not in env.read_text(encoding="utf-8")


def test_a_halt_set_between_two_saves_is_seen_by_the_second(server):
    base, app = server
    _live_env(app, text="MARKET=in\n")
    assert _save(base, {"price_band_filter": False, "confirm_off": "OFF"})[0] == 200
    _save(base, {"price_band_filter": True})
    _halt(app)
    assert _save(base, {"price_band_filter": False, "confirm_off": "OFF"})[0] == 403


# ---- the snapshot shows the saved safeguards ----------------------------------------------------------------------

def test_the_snapshot_reports_the_saved_safeguards(server):
    base, app = server
    _live_env(app, text="MARKET=in\nPRICE_BAND_FILTER=false\nGROWW_SELL_T1=true\n"
                              "pledge_filter=false\nPLEDGE_FILTER=true\n")
    assert app.settings.price_band_filter is True   # memory says on; the file says off
    status, st = _get(base + "/api/state")
    assert status == 200
    rows = st["settings"]["safeguards_persisted"]
    assert [r["env"] for r in rows] == list(KEYS)
    by = {r["env"]: r for r in rows}
    for key, sg in SAFEGUARDS.items():
        r = by[key]
        assert r["setting"] == sg.setting and r["label"] == sg.label and r["guards"] == sg.guards
        assert r["on_value"] is sg.safe
    assert by["PRICE_BAND_FILTER"]["on"] is False      # the file, not memory
    assert by["PLEDGE_FILTER"]["on"] is None            # the two readings disagree
    assert by["GROWW_SELL_T1"]["on"] is False            # true is its less safe position
    assert by["GROWW_DDPI_CONFIRMED"]["on"] is True
    assert by["ASM_GSM_FILTER"]["on"] is True


def test_an_unreadable_settings_file_gives_unknown_for_every_row_and_the_state_still_loads(server):
    base, app = server
    env = _live_env(app, text="MARKET=in\n")
    env.unlink()
    env.mkdir()   # exists, cannot be read as a file
    status, st = _get(base + "/api/state")
    assert status == 200
    rows = st["settings"]["safeguards_persisted"]
    assert [r["env"] for r in rows] == list(KEYS) and all(r["on"] is None for r in rows)
    assert st["settings"]["real_orders_persisted"] in (True, False)   # as before: memory stands in


def test_a_missing_settings_file_reads_as_the_defaults(server):
    base, app = server
    env = _live_env(app, text="")
    env.unlink()
    status, st = _get(base + "/api/state")
    on = {r["env"]: r["on"] for r in st["settings"]["safeguards_persisted"]}
    assert on["PRICE_BAND_FILTER"] is True and on["GROWW_GTT_STOPS"] is False and on["GROWW_SELL_T1"] is True


# ---- the offline sample (no .env): memory is judged ---------------------------------------------------------------

def test_the_offline_sample_judges_memory(offline_app):
    base, app = offline_app
    status, j = _save(base, {"price_band_filter": False})
    assert status == 400 and j["needs_word"] == "OFF" and app.settings.price_band_filter is True
    status, j = _save(base, {"price_band_filter": False, "confirm_off": "off"})
    assert status == 400 and app.settings.price_band_filter is True
    status, j = _save(base, {"price_band_filter": False, "confirm_off": "OFF"})
    assert status == 200 and app.settings.price_band_filter is False
    status, j = _save(base, {"price_band_filter": False})   # memory already weak: not weakened again
    assert status == 200
    status, j = _save(base, {"price_band_filter": True})
    assert status == 200 and app.settings.price_band_filter is True
    status, st = _get(base + "/api/state")
    assert status == 200
    rows = {r["env"]: r["on"] for r in st["settings"]["safeguards_persisted"]}
    assert rows["PRICE_BAND_FILTER"] is True and rows["GROWW_SELL_T1"] is True and rows["GROWW_GTT_STOPS"] is False


def test_the_offline_sample_is_refused_while_stopped(offline_app):
    base, app = offline_app
    _halt(app)
    status, j = _save(base, {"price_band_filter": False, "confirm_off": "OFF"})
    assert status == 403 and j["error"].startswith(HALT_START) and app.settings.price_band_filter is True
    status, j = _save(base, {"auto_trade": True})
    assert status == 403 and app.settings.auto_trade is False
    status, j = _save(base, {"bse_deals": False})
    assert status == 200


# =====================================================================================================================
# Task 4: the alert addresses are checked by the server. A value already saved is never judged again.
# =====================================================================================================================
from trading_agent.config import parse_notify_email, parse_notify_webhook  # noqa: E402

BAD_EMAILS = ["not-an-email", "a@b", "a@@b.com", "a b@c.com", "x@y.c", "@example.com", "a@", "a@example.", "a@.example.com",
              "a@exa mple.com", "a@example..com", "a,b@example.com", "a;b@example.com", "<a@example.com>", "a<b@example.com",
              '"a"@example.com', "a'b@example.com", "a@example.c0m", "a@example.123", "a@b@example.com", "a@example.com b",
              "a@example.com,b@example.com", "a@example.com;b@example.com", "a@example.com\nb@example.com", "a\tb@example.com",
              ("a" * 250) + "@example.com", "a@" + ("b" * 60 + ".") * 5 + "com", "Name <a@example.com>"]
GOOD_EMAILS = ["you@example.com", "first.last+tag@mail.example.org", "A@Example.COM", "x@y.co", "a_b-c@sub.domain.example.net"]


@pytest.mark.parametrize("value", BAD_EMAILS)
def test_a_bad_email_is_refused_by_the_parser(value):
    with pytest.raises(ValueError, match="NOTIFY_EMAIL_TO must be one email address, for example you@example.com"):
        parse_notify_email(value)


@pytest.mark.parametrize("value", GOOD_EMAILS)
def test_a_plausible_email_is_accepted_and_kept_as_typed(value):
    assert parse_notify_email(value) == value
    assert parse_notify_email("  " + value + "  ") == value


@pytest.mark.parametrize("value", ["", "   ", None, "\t\n"])
def test_an_empty_email_clears_it(value):
    assert parse_notify_email(value) is None


BAD_HOOKS = ["http://hooks.example.invalid/x", "ftp://hooks.example.invalid/x", "https://user:pw@hooks.example.invalid/x",
             "https://user@hooks.example.invalid/x", "https://hooks.example.invalid/a b", "https://", "https:///x", "hooks.example.invalid/x",
             "//hooks.example.invalid/x", "javascript:alert(1)", "file:///etc/passwd", "https://hooks.example.invalid/x\nhttps://b.example.invalid",
             "https://hooks.example.invalid:notaport/x", " https://hooks.example.invalid/\tx", "https://:pw@hooks.example.invalid/x",
             "https://[::1/x"]


@pytest.mark.parametrize("value", BAD_HOOKS)
def test_a_bad_webhook_is_refused_and_the_error_never_shows_it(value):
    with pytest.raises(ValueError) as e:
        parse_notify_webhook(value)
    assert str(e.value) == ("NOTIFY_WEBHOOK_URL must be an https address (the path is kept secret, so it is not repeated here)")
    assert value.strip() not in str(e.value)


@pytest.mark.parametrize("value", ["https://hooks.example.invalid/x", "HTTPS://hooks.example.invalid/x", "https://hooks.example.invalid",
                                   "https://hooks.example.invalid:8443/a/b?c=d#e"])
def test_an_https_webhook_is_accepted(value):
    assert parse_notify_webhook(value) == value
    assert parse_notify_webhook(" " + value + " ") == value


@pytest.mark.parametrize("value", ["", "  ", None])
def test_an_empty_webhook_clears_it(value):
    assert parse_notify_webhook(value) is None


@pytest.mark.parametrize("value", BAD_EMAILS[:6] + ["a@b"])
def test_a_bad_email_over_the_server_is_a_400_and_saves_nothing(server, value):
    base, app = server
    env = _live_env(app, text="MARKET=in\n")
    data = env.read_bytes()
    status, j = _save(base, {"notify_email_to": value})
    assert status == 400 and "NOTIFY_EMAIL_TO must be one email address" in j["error"]
    assert env.read_bytes() == data and "NOTIFY_EMAIL_TO" not in env.read_text()


@pytest.mark.parametrize("value", ["http://hooks.example.invalid/x", "ftp://hooks.example.invalid/x",
                                   "https://user:pw@hooks.example.invalid/x", "https://hooks.example.invalid/a b"])
def test_a_bad_webhook_over_the_server_is_a_400_that_never_repeats_it_and_saves_nothing(server, value):
    base, app = server
    env = _live_env(app, text="MARKET=in\n")
    data = env.read_bytes()
    status, j = _save(base, {"notify_webhook_url": value})
    assert status == 400 and "NOTIFY_WEBHOOK_URL must be an https address" in j["error"]
    assert "hooks.example.invalid" not in json.dumps(j) and "pw" not in j["error"].split("secret")[0]
    assert env.read_bytes() == data


def test_good_values_are_saved_and_empty_clears_both(server):
    base, app = server
    env = _live_env(app, text="MARKET=in\n")
    status, j = _save(base, {"notify_email_to": " you@example.com ", "notify_webhook_url": "https://hooks.example.invalid/x"})
    assert status == 200 and j["applied"]["NOTIFY_EMAIL_TO"] == "you@example.com"
    assert app.settings.notify_email_to == "you@example.com" and app.settings.notify_webhook_url == "https://hooks.example.invalid/x"
    assert "NOTIFY_EMAIL_TO=you@example.com" in env.read_text()
    status, j = _save(base, {"notify_email_to": "", "notify_webhook_url": "   "})
    assert status == 200 and app.settings.notify_email_to is None and app.settings.notify_webhook_url is None


def test_an_old_bad_value_still_loads_and_an_unrelated_save_that_resends_it_works(server, monkeypatch):
    base, app = server
    env = _live_env(app, text="MARKET=in\nNOTIFY_EMAIL_TO=not-an-email\nNOTIFY_WEBHOOK_URL=http://old.example.invalid/x\n")
    app.settings.notify_email_to, app.settings.notify_webhook_url = "not-an-email", "http://old.example.invalid/x"
    for k in ("NOTIFY_EMAIL_TO", "NOTIFY_WEBHOOK_URL"):
        monkeypatch.delenv(k, raising=False)
    status, st = _get(base + "/api/state")                      # the dashboard still loads
    assert status == 200 and st["settings"]["notify_email_to"] == "not-an-email"
    s = st["settings"]
    assert "notify_webhook_url" not in s and s["notify_webhook_set"] is True       # the state says only that one is saved
    status, j = _save(base, {"notify_email_to": s["notify_email_to"], "notify_webhook_url": "http://old.example.invalid/x",
                             "digest_morning": "07:45"})        # a save that re-sends both unchanged (a client that still holds them)
    assert status == 200, j
    assert "NOTIFY_EMAIL_TO=not-an-email" in env.read_text() and "DIGEST_MORNING=07:45" in env.read_text()
    status, j = _save(base, {"notify_email_to": " not-an-email "})      # the same value, spaces only
    assert status == 200
    monkeypatch.setenv("NOTIFY_EMAIL_TO", "not-an-email")
    monkeypatch.setenv("NOTIFY_WEBHOOK_URL", "http://old.example.invalid/x")
    loaded = config.load_settings()                                     # the loader never judges either value
    assert loaded.notify_email_to == "not-an-email" and loaded.notify_webhook_url == "http://old.example.invalid/x"


def test_changing_an_old_bad_value_to_another_bad_one_is_refused(server):
    base, app = server
    env = _live_env(app, text="MARKET=in\nNOTIFY_EMAIL_TO=not-an-email\nNOTIFY_WEBHOOK_URL=http://old.example.invalid/x\n")
    app.settings.notify_email_to, app.settings.notify_webhook_url = "not-an-email", "http://old.example.invalid/x"
    data = env.read_bytes()
    assert _save(base, {"notify_email_to": "also-not"})[0] == 400
    assert _save(base, {"notify_email_to": "not-an-email2"})[0] == 400
    assert _save(base, {"notify_webhook_url": "http://other.example.invalid/x"})[0] == 400
    assert _save(base, {"notify_webhook_url": "http://old.example.invalid/x2"})[0] == 400
    assert env.read_bytes() == data
    status, j = _save(base, {"notify_email_to": "me@example.com", "notify_webhook_url": ""})   # fixing it works
    assert status == 200 and app.settings.notify_email_to == "me@example.com" and app.settings.notify_webhook_url is None


def test_the_unchanged_rule_compares_with_memory_not_with_what_the_request_claims(server):
    """A bad value is accepted only when it IS what is in memory now; with nothing in memory it is judged."""
    base, app = server
    _live_env(app, text="MARKET=in\n")
    app.settings.notify_email_to = None
    assert _save(base, {"notify_email_to": "not-an-email"})[0] == 400
    app.settings.notify_email_to = "other@example.com"
    assert _save(base, {"notify_email_to": "not-an-email"})[0] == 400


def test_a_value_that_is_not_text_is_still_refused(server):
    base, app = server
    _live_env(app, text="MARKET=in\n")
    for body in ({"notify_email_to": 5}, {"notify_email_to": ["a@example.com"]}, {"notify_webhook_url": {"a": 1}},
                 {"notify_webhook_url": True}):
        assert _save(base, body)[0] == 400
    assert _save(base, {"notify_email_to": None})[0] == 200


def test_the_demo_page_cannot_save_settings_at_all(offline_app):
    base, app = offline_app
    before = (app.settings.notify_email_to, app.settings.notify_webhook_url)
    assert _post(base + "/demo/api/settings", {"notify_email_to": "me@example.com"})[0] == 403
    assert (app.settings.notify_email_to, app.settings.notify_webhook_url) == before


# =====================================================================================================================
# Review fixes: the judgement is the union of the FILE and MEMORY (the Approve path builds its buy checks from memory),
# the stop is checked again just before the write, and a weakening the request does not name still needs the word.
# =====================================================================================================================

def test_memory_safe_file_weak_a_save_that_writes_nothing_cannot_move_memory_while_stopped(server):
    base, app = server
    env = _live_env(app, text="PRICE_BAND_FILTER=false\n")
    assert app.settings.price_band_filter is True
    _halt(app)
    data = env.read_bytes()
    status, j = _save(base, {"price_band_filter": False})
    assert status == 403 and j["error"].startswith(HALT_START) and app.settings.price_band_filter is True
    assert env.read_bytes() == data


def test_memory_safe_file_weak_needs_the_word_when_not_stopped(server):
    base, app = server
    env = _live_env(app, text="PRICE_BAND_FILTER=false\n")
    data = env.read_bytes()
    status, j = _save(base, {"price_band_filter": False})
    assert status == 400 and j["needs_word"] == "OFF" and app.settings.price_band_filter is True and env.read_bytes() == data
    status, j = _save(base, {"price_band_filter": False, "confirm_off": "off"})
    assert status == 400 and app.settings.price_band_filter is True
    status, j = _save(base, {"price_band_filter": False, "confirm_off": "OFF"})
    assert status == 200 and app.settings.price_band_filter is False and env.read_bytes() == data     # nothing new to write


def test_memory_only_weakening_next_to_a_real_write_still_needs_the_word(server):
    base, app = server
    _live_env(app, text="ASM_GSM_FILTER=false\n")
    status, j = _save(base, {"asm_gsm_filter": False, "bse_deals": False})
    assert status == 400 and j["needs_word"] == "OFF" and app.settings.asm_gsm_filter is True and app.settings.bse_deals is True


def test_memory_only_automatic_trading_on_is_refused_while_stopped(server):
    base, app = server
    env = _live_env(app, text="AUTO_TRADE=true\n")
    app.settings.auto_trade = False
    _halt(app)
    data = env.read_bytes()
    status, j = _save(base, {"auto_trade": True})
    assert status == 403 and app.settings.auto_trade is False and env.read_bytes() == data
    assert _save(base, {"auto_trade": False})[0] == 200          # switching it off is always allowed


def test_memory_only_market_us_is_refused_while_stopped_and_needs_the_word_otherwise(server):
    base, app = server
    env = _live_env(app, text="MARKET=us\n")
    app._switch_market = lambda m: setattr(app.settings, "market", m)    # no data or price rebuild: nothing to fetch
    _halt(app)
    status, j = _save(base, {"market": "us"})
    assert status == 403 and app.settings.market == "in"
    (app.settings.state_dir / "HALT").unlink()
    status, j = _save(base, {"market": "us"})
    assert status == 400 and j["needs_word"] == "OFF" and app.settings.market == "in"
    assert _save(base, {"market": "us", "confirm_off": "OFF"})[0] == 200 and env.read_text() == "MARKET=us\n"


def test_gtt_stops_on_in_memory_and_silent_in_the_file_needs_the_word_to_switch_off(server):
    base, app = server
    _live_env(app, text="MARKET=in\n")
    app.settings.groww_gtt_stops = True
    status, j = _save(base, {"groww_gtt_stops": False})
    assert status == 400 and j["needs_word"] == "OFF" and app.settings.groww_gtt_stops is True
    assert _save(base, {"groww_gtt_stops": False, "confirm_off": "OFF"})[0] == 200 and app.settings.groww_gtt_stops is False


def test_a_save_that_moves_nothing_in_file_or_memory_still_needs_nothing(server):
    base, app = server
    _live_env(app, text="PRICE_BAND_FILTER=false\nAUTO_TRADE=false\n")
    app.settings.price_band_filter = False                         # memory and file agree: already weak
    for halted in (False, True):
        if halted:
            _halt(app)
        assert _save(base, {"price_band_filter": False, "auto_trade": False})[0] == 200
        assert _save(base, {"price_band_filter": True})[0] == 200 and _save(base, {"price_band_filter": False, "confirm_off": "OFF"})[0] in (200, 403)
        app.settings.price_band_filter = False


def test_the_old_pages_whole_form_from_memory_still_needs_no_word(server):
    base, app = server
    _live_env(app, text="MARKET=in\nPRICE_BAND_FILTER=false\n")
    app.settings.price_band_filter = False
    _, st = _get(base + "/api/state")
    s = st["settings"]
    whole = {k: s[k] for k in ("bse_deals", "flows_breadth", "price_band_filter", "asm_gsm_filter", "results_blackout_filter",
                               "pledge_filter", "integration_check", "groww_gtt_stops", "groww_ddpi_confirmed", "groww_sell_t1",
                               "market", "integration_claude")}
    whole["digest_morning"] = "07:31"
    assert _save(base, whole)[0] == 200


def test_the_stop_is_checked_again_just_before_the_write(server, monkeypatch):
    import trading_agent.ui as ui
    base, app = server
    env = _live_env(app, text="MARKET=in\n")
    data = env.read_bytes()
    monkeypatch.setattr(ui, "_between_check_and_write", lambda: _halt(app))     # the kill switch is pressed in the gap
    status, j = _save(base, {"price_band_filter": False, "confirm_off": "OFF"})
    assert status == 403 and j["error"].startswith(HALT_START)
    assert env.read_bytes() == data and app.settings.price_band_filter is True
    status, j = _save(base, {"auto_trade": True, "confirm_real": "REAL"})
    assert status == 403 and env.read_bytes() == data and app.settings.auto_trade is False
    status, j = _save(base, {"digest_morning": "07:41"})                        # a save the stop does not refuse still goes through
    assert status == 200 and "DIGEST_MORNING=07:41" in env.read_text()


@pytest.mark.parametrize("prefix", [b"\xef\xbb\xbf\xef\xbb\xbf"])   # (one BOM, or none, already reads as weak/on: nothing moves)
def test_a_weakening_the_request_does_not_name_still_needs_the_word(server, prefix):
    base, app = server
    env = _live_env(app, text="MARKET=in\n")
    env.write_bytes(prefix + b"PRICE_BAND_FILTER=false\n")
    data = env.read_bytes()
    status, j = _save(base, {"bse_deals": False})
    assert status == 400 and j["needs_word"] == "OFF" and env.read_bytes() == data
    assert app.settings.bse_deals is True
    _halt(app)
    status, j = _save(base, {"bse_deals": False, "confirm_off": "OFF"})
    assert status == 403 and env.read_bytes() == data


@pytest.mark.parametrize("prefix", [b"\xef\xbb\xbf\xef\xbb\xbf"])   # (one BOM, or none, already reads as weak/on: nothing moves)
def test_an_unnamed_automatic_trading_on_is_refused_while_stopped(server, prefix):
    base, app = server
    env = _live_env(app, text="MARKET=in\n")
    env.write_bytes(prefix + b"AUTO_TRADE=true\n")
    data = env.read_bytes()
    _halt(app)
    status, j = _save(base, {"bse_deals": False})
    assert status == 403 and env.read_bytes() == data and app.settings.bse_deals is True


def test_a_save_is_judged_reading_by_reading_so_a_mixed_file_can_still_be_made_safer():
    """Each reading (exact, and names upper-cased as on Windows) is compared with ITSELF before the save. Nothing counts
    unless some reading gets less safe (or newly switches automatic trading on) than that same reading was."""
    mixed_auto = "auto_trade=true\nAUTO_TRADE=false\n"
    # unrelated save on a file whose AUTO_TRADE lines disagree: nothing switches on under either reading
    assert judge_save(mixed_auto, mixed_auto + "BSE_DEALS=false\n") == Judged(False, ())
    # switching it off under both readings: not an "on"
    assert judge_save(mixed_auto, "auto_trade=false\nAUTO_TRADE=false\n") == Judged(False, ())
    # switching it on under the reading where it was off IS an "on"
    assert judge_save(mixed_auto, "auto_trade=true\nAUTO_TRADE=true\n").auto_on is True
    assert judge_save("", "auto_trade=true\n").auto_on is True            # on for Windows only
    assert judge_save("AUTO_TRADE=true\n", "AUTO_TRADE=true\nBSE_DEALS=false\n").auto_on is False
    # a mixed safeguard does not stop another safeguard being switched back on, nor AUTO_TRADE off
    mixed = "price_band_filter=false\nPRICE_BAND_FILTER=true\n"
    assert judge_save(mixed + "ASM_GSM_FILTER=false\nAUTO_TRADE=true\n",
                      mixed + "ASM_GSM_FILTER=true\nAUTO_TRADE=false\n") == Judged(False, ())
    # swapping which reading is weak makes one reading less safe: still a weakening
    assert judge_save(mixed, "price_band_filter=true\nPRICE_BAND_FILTER=false\n").weakened == ("PRICE_BAND_FILTER",)
    # MARKET follows the same rule
    assert judge_save("market=us\nMARKET=in\n", "market=us\nMARKET=in\nBSE_DEALS=false\n").weakened == ()
    assert judge_save("MARKET=in\n", "market=us\nMARKET=in\n").weakened == ("MARKET",)   # us on Windows now
    assert judge_save("MARKET=in\n", "market=us\n").weakened == ("MARKET",)


def test_the_state_says_when_the_saved_auto_trade_lines_disagree():
    """``auto_trade_persisted`` is "on under both readings"; ``auto_trade_mixed`` tells a plain "off" from "the two
    readings disagree", so no page calls a file that is armed on one kind of machine "recommendations only"."""
    from trading_agent.config import auto_trade_mixed
    assert auto_trade_mixed("auto_trade=true\nAUTO_TRADE=false\n") is True
    assert auto_trade_mixed("AUTO_TRADE=false\nauto_trade=true\n") is False   # first line for the name wins: off in both
    assert auto_trade_mixed("auto_trade=true\n") is True                      # on for Windows only
    assert auto_trade_mixed("AUTO_TRADE=true\n") is False
    assert auto_trade_mixed("AUTO_TRADE=false\n") is False
    assert auto_trade_mixed("") is False


def _snapshot_mixed_flag(settings, dotenv):
    """``auto_trade_mixed`` as the real App's snapshot says it (no network: deals and holidays are faked out)."""
    from unittest import mock
    from trading_agent.ui import App
    app = App(settings, dotenv=dotenv)
    with mock.patch.object(App, "deals", lambda self: []), mock.patch.object(App, "holidays", None):
        snap = app.snapshot()
    return snap["settings"]["auto_trade_mixed"]


def test_the_snapshot_says_mixed_plain_or_not_known(settings, tmp_path):
    """Through the real App: lines that disagree -> true, a plain file -> false, a file that cannot be read -> null
    (not false: "not mixed" would be a claim), the offline sample (no .env) -> false."""
    mixed = tmp_path / "mixed.env"
    mixed.write_text("auto_trade=true\nAUTO_TRADE=false\n", encoding="utf-8")
    plain = tmp_path / "plain.env"
    plain.write_text("AUTO_TRADE=false\n", encoding="utf-8")
    unreadable = tmp_path / "folder.env"
    unreadable.mkdir()   # a folder: reading it fails
    assert _snapshot_mixed_flag(settings, mixed) is True
    assert _snapshot_mixed_flag(settings, plain) is False
    assert _snapshot_mixed_flag(settings, unreadable) is None
    assert _snapshot_mixed_flag(settings, None) is False


def test_nothing_but_the_snapshot_reads_the_mixed_flag():
    """Reporting only: no trading decision may read ``auto_trade_mixed`` (the engine judges the saved file itself)."""
    from pathlib import Path
    root = Path(config.__file__).parent
    users = sorted(str(p.relative_to(root)) for p in root.rglob("*.py") if "auto_trade_mixed" in p.read_text("utf-8"))
    assert users == ["config.py", "ui.py"]
    ui_text = (root / "ui.py").read_text("utf-8")
    assert ui_text.count('"auto_trade_mixed"') == 1   # the one snapshot key
