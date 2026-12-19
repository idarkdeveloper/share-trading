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
    assert judge_save(mixed, mixed + "BSE_DEALS=false\n").weakened == ("PRICE_BAND_FILTER",)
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
    # on before under one reading only: not certainly on, so a save that keeps it counts as switching it on
    before = "auto_trade=true\nAUTO_TRADE=false\n"
    assert judge_save(before, before + "X=1\n").auto_on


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
