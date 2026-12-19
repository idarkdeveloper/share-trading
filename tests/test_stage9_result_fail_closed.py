"""Stage 9 fix round 2 (M2): ``integration.load_result`` treats a DAMAGED result (a step that is not an object, nesting too deep to read,
a file that is not JSON, a folder, ...) as NO result. With live orders on after 09:10 that blocks buys and ``mark_overdue`` writes the
failure flag. This is deliberate (fail closed). Proof: for every damaged case below, the new ``buy_block`` is at least as strict as the
one the old ``load_result`` gave, and no case that was refused before is allowed now. ``load_flag`` is not touched here (D9 is its own change). Fakes only."""
import json
from datetime import datetime
from pathlib import Path
from typing import Any

import pytest

from trading_agent import integration as ig
from trading_agent.timezones import IST

MON_0930 = datetime(2026, 12, 14, 9, 30, tzinfo=IST)
MON_0900 = datetime(2026, 12, 14, 9, 0, tzinfo=IST)
SAT = datetime(2026, 12, 19, 11, 0, tzinfo=IST)


class S:
    def __init__(self, d: Path, live: bool = True):
        self.state_dir = d
        self.integration_check = True
        self.market = "in"
        self.groww_live_orders = live


def _old_load_result(state_dir: Path) -> dict[str, Any] | None:
    """The function as it was before Stage 9 (kept here so the comparison does not depend on the current code)."""
    try:
        data = json.loads(ig.result_path(state_dir).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) and isinstance(data.get("steps"), list) else None


OK_RES = {"at": MON_0930.replace(hour=8, minute=35).isoformat(), "ok": True, "last_trading_day": "2026-12-11",
          "steps": [{"name": "a", "ok": True, "ms": 1, "detail": ""}, {"name": "b", "ok": True, "skipped": True, "ms": 0, "detail": ""}]}
DEEP = "[" * 100000 + "]" * 100000
DAMAGED: dict[str, Any] = {
    "step_is_a_number": json.dumps({**OK_RES, "steps": [1, {"name": "a", "ok": True, "ms": 1, "detail": ""}]}),
    "step_is_text": json.dumps({**OK_RES, "steps": ["a"]}),
    "step_is_null": json.dumps({**OK_RES, "steps": [None]}),
    "step_is_a_list": json.dumps({**OK_RES, "steps": [[]]}),
    "steps_not_a_list": json.dumps({**OK_RES, "steps": {}}),
    "no_steps": json.dumps({k: v for k, v in OK_RES.items() if k != "steps"}),
    "empty_file": "",
    "not_json": "{nope",
    "a_list": "[]",
    "not_utf8": b"\xff\xfe{}",
    "deeply_nested": DEEP,
    "deeply_nested_inside": '{"ok": true, "at": "%s", "steps": [], "x": %s}' % (OK_RES["at"], DEEP),
    "a_folder": "DIR",
}
FLAGS: dict[str, Any] = {"noflag": None, "flag": json.dumps({"steps": ["x"], "at": "t"}), "flag_garbage": "{x", "flag_empty": ""}


def _put(p: Path, v: Any) -> None:
    if v is None:
        return
    if v == "DIR":
        p.mkdir()
    else:
        p.write_bytes(v if isinstance(v, bytes) else v.encode())


def _state(tmp: Path, name: str, result: Any, flag: Any) -> Path:
    d = tmp / name
    d.mkdir()
    _put(d / ig.RESULT_FILE, result)
    _put(d / ig.FLAG_FILE, flag)
    return d


def _old_buy_block(monkeypatch, settings, now):
    with monkeypatch.context() as m:
        m.setattr(ig, "load_result", _old_load_result)
        try:
            return ("ok", ig.buy_block(settings, now))
        except BaseException as e:           # the old code could crash on a deeply nested file: a crash is not an allowed buy
            return ("crash", type(e).__name__)


@pytest.mark.parametrize("case", sorted(DAMAGED))
def test_a_damaged_result_reads_as_no_result(tmp_path, case):
    d = _state(tmp_path, "s", DAMAGED[case], None)
    assert ig.load_result(d) is None
    assert ig.load_result_state(d)[0] is None


@pytest.mark.parametrize("case", sorted(DAMAGED))
def test_with_live_orders_on_after_0910_a_damaged_result_blocks_buys_and_marks_the_check_overdue(tmp_path, case):
    d = _state(tmp_path, "s", DAMAGED[case], None)
    assert ig.buy_block(S(d), MON_0930) == "pre-market check has not passed today"
    assert ig.mark_overdue(S(d), None, MON_0930) is True
    assert ig.load_flag(d) is not None                       # the failure flag was written


@pytest.mark.parametrize("case", sorted(DAMAGED))
def test_the_new_block_is_at_least_as_strict_as_the_old_one_in_every_case(tmp_path, monkeypatch, case):
    """Table: every damaged result x every flag state x live on/off x 09:30 / 09:00 / Saturday. Wherever the old code refused a buy, the
    new code refuses it too (same reason text); where the old code crashed, the new code gives an answer; and it never allows a buy
    that the old code refused."""
    n = 0
    for fk, fv in FLAGS.items():
        for live in (True, False):
            for nk, now in (("0930", MON_0930), ("0900", MON_0900), ("sat", SAT)):
                d = _state(tmp_path, f"{case}-{fk}-{live}-{nk}", DAMAGED[case], fv)
                kind, old = _old_buy_block(monkeypatch, S(d, live), now)
                new = ig.buy_block(S(d, live), now)
                if kind == "ok" and old is not None:
                    assert new == old, (case, fk, live, nk)               # refused before: refused now, for the same reason
                n += 1
    assert n == len(FLAGS) * 2 * 3


def test_the_good_result_is_unchanged_and_the_only_cases_that_became_stricter_are_the_damaged_ones(tmp_path, monkeypatch):
    d = _state(tmp_path, "good", json.dumps(OK_RES), None)
    assert ig.buy_block(S(d), MON_0930) is None and _old_buy_block(monkeypatch, S(d), MON_0930) == ("ok", None)
    d2 = _state(tmp_path, "nodict", DAMAGED["step_is_a_number"], None)
    assert _old_buy_block(monkeypatch, S(d2), MON_0930) == ("ok", None)       # the old code let this buy through
    assert ig.buy_block(S(d2), MON_0930) is not None                          # the new one does not (deliberate)
    d3 = _state(tmp_path, "deep", DAMAGED["deeply_nested"], None)
    assert _old_buy_block(monkeypatch, S(d3), MON_0930)[0] == "crash"          # the old code crashed here
    assert ig.buy_block(S(d3), MON_0930) is not None


def test_paper_and_the_weekend_and_before_0910_are_not_blocked_by_a_damaged_result(tmp_path):
    d = _state(tmp_path, "s", DAMAGED["step_is_a_number"], None)
    assert ig.buy_block(S(d, live=False), MON_0930) is None
    assert ig.buy_block(S(d), SAT) is None
    assert ig.buy_block(S(d), MON_0900) is None


def test_a_damaged_flag_file_now_blocks_buys_see_the_damaged_flag_tests(tmp_path):
    """Round 2 had this as "out of scope, a damaged flag does not block buys"; the owner decided (D9, 2026-12-19) that it blocks.
    The full set of cases is in tests/test_stage9_damaged_flag.py."""
    d = _state(tmp_path, "s", json.dumps(OK_RES), "{garbage")
    assert ig.load_flag(d) is None                           # load_flag still answers "no sound record" ...
    assert ig.buy_block(S(d), MON_0930) == ig.DAMAGED_FLAG_TEXT        # ... but buy_block holds the buys
