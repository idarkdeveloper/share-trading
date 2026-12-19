"""Fix round B1 (F3): `GET /api/freshness` and `GET /api/health` carry `calendar: {"known": bool, "text": str}`: whether the saved NSE holiday list used for the report
could be read. A missing or damaged list counts weekdays (as before); the page must not say "NSE is open." as a fact then. Real handler over a real `App`, fakes only.
That no trading decision changed is the other file (tests/test_stage9_calendar_decisions.py)."""
from __future__ import annotations

import dataclasses
import json
import os

import pytest

from trading_agent import holidays

from .test_next_health_safety import NOW, Rig

CASES = {"valid": True, "stale": True, "missing": False, "null": False, "num": False, "list": False, "text": False, "badjson": False, "empty": False}
CONTENT = {"valid": json.dumps({"2026-12-25": "Sample holiday"}), "stale": json.dumps({"2026-12-25": "Sample holiday"}), "null": "null", "num": "7", "list": '["x"]',
           "text": '"text"', "badjson": "{not json", "empty": "{}"}


@pytest.mark.parametrize("case", list(CASES))
def test_both_reports_say_whether_the_saved_holiday_list_was_read(settings, monkeypatch, no_real_network, case):
    s2 = dataclasses.replace(settings, state_dir=settings.state_dir / case)
    r = Rig(s2, monkeypatch, holiday_cache=False)
    try:
        if case != "missing":
            (r.state / "cache").mkdir(exist_ok=True)
            f = r.state / "cache" / "nse_holidays.json"
            f.write_text(CONTENT[case], encoding="utf-8")
            if case == "stale":
                os.utime(f, (NOW.timestamp() - 30 * 86400, NOW.timestamp() - 30 * 86400))
        for path in ("/api/freshness", "/api/health"):
            status, answer = r.request("GET", path)
            assert status == 200, (case, path, answer)
            assert set(answer["calendar"]) == {"known", "text"}, (case, path)
            assert answer["calendar"]["known"] is CASES[case], (case, path, answer["calendar"])
            assert answer["calendar"]["text"] == (holidays.KNOWN_TEXT if CASES[case] else holidays.UNKNOWN_TEXT)
        assert [a for a in no_real_network.attempted if a[0] not in ("127.0.0.1", "::1")] == [], "no read asked another machine"
    finally:
        r.close()


def test_the_unknown_sentence_is_plain_and_says_what_is_counted():
    assert holidays.UNKNOWN_TEXT.startswith("weekdays only:") and "holiday list" in holidays.UNKNOWN_TEXT
    assert holidays.list_known(None) == {"known": False, "text": holidays.UNKNOWN_TEXT}


def test_a_list_loaded_in_memory_counts_and_nothing_is_fetched_or_written(tmp_path, no_real_network):
    h = holidays.NSEHolidays(cache_dir=tmp_path / "cache")
    h._days = {"2026-12-25": "Sample holiday"}
    assert holidays.list_known(h)["known"] is True
    h._days = {}
    assert holidays.list_known(h)["known"] is False
    h._days = None
    assert holidays.list_known(h)["known"] is False and not (tmp_path / "cache").exists(), "reading the field writes nothing"
    assert no_real_network.attempted == []
