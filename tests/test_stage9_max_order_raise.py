"""Stage 9, D6: raising the per-order limit needs the typed word RAISE and takes effect after the same 10 minutes as a budget raise,
shown in the state and cancellable; lowering is immediate and needs nothing. The cap of 20 % of the budget holds at request time
and again when the wait ends. Fakes only."""
import json
from datetime import timedelta

import pytest

from trading_agent import live_approval as la
from trading_agent import live_offers as lo
from trading_agent.live_offers import BudgetUnreadable

from .test_live_approval_api import live  # noqa: F401
from .test_live_offers import MON_10, make, rec
from .test_ui import _get, _post, two_pages  # noqa: F401

NOW = MON_10


class S:
    """The little the api functions read from the settings."""

    def __init__(self, d):
        self.state_dir, self.live_approval_budget, self.live_approval = d, 100_000.0, True
        self.groww_live_orders, self.auto_trade = True, False


@pytest.fixture
def s(tmp_path, monkeypatch):
    monkeypatch.setattr(la, "effective_mode", lambda st: "live")
    return S(tmp_path)


def _file(s_):
    return json.loads((s_.state_dir / lo.BUDGET_FILE).read_text())


def _raw(s_):
    p = s_.state_dir / lo.BUDGET_FILE
    return p.read_bytes() if p.exists() else None


def test_a_raise_without_the_word_is_refused_and_writes_nothing(s):
    la.api_max_order(s, 10, None, now=NOW)
    before = _raw(s)
    for word in (None, "", "   ", "RAIS", "RAISED", "ENABLE", "REAL", "OFF", "HALT", "no", 0, False, [], {}):
        with pytest.raises(ValueError, match="RAISE"):
            la.api_max_order(s, 15, word, now=NOW)
    assert _raw(s) == before


def test_the_word_is_compared_exactly_as_the_budgets_word_is(s):
    """Same acceptance rule as the budget: trimmed and upper-cased, nothing else."""
    for i, word in enumerate(("RAISE", "raise", " Raise ", "\tRAISE\n")):
        la.api_max_order(s, 10, None, now=NOW)
        r = la.api_max_order(s, 12 + i, word, now=NOW)
        assert r["applied"] is False
        la.api_budget(s, 100_000, None, now=NOW)         # the budget's own word rule is untouched
    for word in ("RAISE", "raise", " Raise "):
        assert la.api_budget(s, 100_000 + 1, word, now=NOW)["applied"] is False
        la.api_budget(s, 100_000, None, now=NOW)
    for word in (None, "RAIS", "RAISED", "ENABLE"):
        with pytest.raises(ValueError, match="RAISE"):
            la.api_budget(s, 200_000, word, now=NOW)


def test_a_raise_waits_ten_minutes_and_shows_in_the_state(s):
    la.api_max_order(s, 10, None, now=NOW)
    r = la.api_max_order(s, 15, "RAISE", now=NOW)
    at = (NOW + timedelta(seconds=lo.RAISE_DELAY_S)).isoformat(timespec="seconds")
    assert r["applied"] is False and r["effective_at"] == at
    b = r["budget"]
    assert b["max_order_pct"] == 10 and b["max_order"] == 10_000          # nothing changed yet
    assert b["pending_max_order_raise"] == {"pct": 15.0, "effective_at": at, "max_order": 15_000.0}
    assert b["pending_raise"] is None                                      # the budget's own waiting raise is separate
    b = lo.read_budget(s.state_dir, NOW + timedelta(seconds=599))
    assert b["max_order_pct"] == 10 and b["pending_max_order_raise"]["pct"] == 15
    b = lo.read_budget(s.state_dir, NOW + timedelta(seconds=600))
    assert b["max_order_pct"] == 15 and b["max_order"] == 15_000 and b["pending_max_order_raise"] is None
    assert _file(s)["max_order_pct"] == 15 and _file(s)["pending_max_order_raise"] is None      # saved when it came due


def test_a_waiting_raise_does_not_change_what_an_offer_may_be(tmp_path):
    w, a = make(tmp_path)
    lo.set_max_order_pct(tmp_path, 10, w.now)
    lo.set_max_order_pct(tmp_path, 20, w.now)                              # a raise: waits
    o = a.make_offer(rec(notional=90_000))
    assert o["est_value"] <= 10_000
    a.reject(o["id"], "test")
    w.now = w.now + timedelta(seconds=601)
    assert a.make_offer(rec(notional=90_000))["est_value"] > 10_000


def test_lowering_is_immediate_needs_no_word_and_clears_a_waiting_raise(s):
    la.api_max_order(s, 10, None, now=NOW)
    la.api_max_order(s, 15, "RAISE", now=NOW)
    r = la.api_max_order(s, 8, None, now=NOW)
    assert r["applied"] is True and r["effective_at"] is None
    assert r["budget"]["max_order_pct"] == 8 and r["budget"]["pending_max_order_raise"] is None
    la.api_max_order(s, 15, "RAISE", now=NOW)
    r = la.api_max_order(s, 8, None, now=NOW)                              # the same value: cancels the wait
    assert r["budget"]["pending_max_order_raise"] is None and r["budget"]["max_order_pct"] == 8
    assert lo.read_budget(s.state_dir, NOW + timedelta(hours=1))["max_order_pct"] == 8     # the cancelled raise never lands


def test_a_second_raise_replaces_the_first_and_restarts_the_wait(s):
    la.api_max_order(s, 10, None, now=NOW)
    la.api_max_order(s, 15, "RAISE", now=NOW)
    later = NOW + timedelta(seconds=300)
    la.api_max_order(s, 12, "RAISE", now=later)
    b = lo.read_budget(s.state_dir, NOW + timedelta(seconds=700))
    assert b["max_order_pct"] == 10 and b["pending_max_order_raise"]["pct"] == 12
    assert lo.read_budget(s.state_dir, later + timedelta(seconds=600))["max_order_pct"] == 12


@pytest.mark.parametrize("pct", [20.0001, 21, 25, 100, 1e9, float("inf")])
def test_above_the_cap_is_refused_at_request_time_with_or_without_the_word(s, pct):
    la.api_max_order(s, 10, None, now=NOW)
    before = _raw(s)
    for word in (None, "RAISE"):
        with pytest.raises(ValueError, match="at most 20"):
            la.api_max_order(s, pct, word, now=NOW)
    assert _raw(s) == before


@pytest.mark.parametrize("pct", [0, -1, -0.0, "abc", "", None, float("nan"), [], {}])
def test_nonsense_is_refused_and_writes_nothing(s, pct):
    la.api_max_order(s, 10, None, now=NOW)
    before = _raw(s)
    with pytest.raises(ValueError):
        la.api_max_order(s, pct, "RAISE", now=NOW)
    assert _raw(s) == before


def test_exactly_the_cap_is_allowed_as_a_raise(s):
    la.api_max_order(s, 10, None, now=NOW)
    assert la.api_max_order(s, 20, "RAISE", now=NOW)["budget"]["pending_max_order_raise"]["pct"] == 20


def test_a_lowered_budget_means_the_raise_lands_inside_the_cap_of_the_new_budget(s):
    la.api_max_order(s, 10, None, now=NOW)
    la.api_max_order(s, 20, "RAISE", now=NOW)
    la.api_budget(s, 30_000, None, now=NOW)                                # the budget is lowered meanwhile
    b = lo.read_budget(s.state_dir, NOW + timedelta(seconds=601))
    assert b["max_order_pct"] == 20 and b["budget"] == 30_000
    assert b["max_order"] == 6_000 and b["max_order"] <= b["budget"] * lo.HARD_MAX_ORDER_PCT / 100


def test_the_cap_is_checked_again_when_the_wait_ends_and_the_state_says_so(s):
    la.api_max_order(s, 10, None, now=NOW)
    d = _file(s)
    d["pending_max_order_raise"] = {"pct": 50, "effective_at": (NOW + timedelta(seconds=5)).isoformat()}   # an edited file
    (s.state_dir / lo.BUDGET_FILE).write_text(json.dumps(d))
    assert lo.read_budget(s.state_dir, NOW)["max_order_pct"] == 10 and lo.read_budget(s.state_dir, NOW)["max_order"] == 10_000
    b = lo.read_budget(s.state_dir, NOW + timedelta(seconds=6))
    assert b["max_order_pct"] == 20 and b["max_order"] == 20_000           # never above the cap
    assert "50" in b["max_order_raise_note"] and "20" in b["max_order_raise_note"] and "cap" in b["max_order_raise_note"].lower()
    assert lo.read_budget(s.state_dir, NOW + timedelta(seconds=7))["max_order_raise_note"] == b["max_order_raise_note"]   # kept, saved
    la.api_max_order(s, 5, None, now=NOW + timedelta(seconds=8))
    assert lo.read_budget(s.state_dir, NOW + timedelta(seconds=9))["max_order_raise_note"] is None     # the next change clears it


def test_a_lower_cap_than_the_waiting_raise_wins_when_the_wait_ends(s, monkeypatch):
    la.api_max_order(s, 10, None, now=NOW)
    la.api_max_order(s, 20, "RAISE", now=NOW)
    monkeypatch.setattr(lo, "HARD_MAX_ORDER_PCT", 15.0)                    # the cap came down meanwhile
    b = lo.read_budget(s.state_dir, NOW + timedelta(seconds=601))
    assert b["max_order_pct"] == 15 and b["max_order_raise_note"]


def test_a_file_from_before_this_change_still_reads(s):
    (s.state_dir / lo.BUDGET_FILE).write_text(json.dumps({"budget": 50_000, "max_order_pct": 10, "pending_raise": None}))
    b = lo.read_budget(s.state_dir, NOW)
    assert b["pending_max_order_raise"] is None and b["max_order_raise_note"] is None and b["max_order"] == 5_000
    (s.state_dir / lo.BUDGET_FILE).write_text(json.dumps({"budget": 50_000}))
    assert lo.read_budget(s.state_dir, NOW)["pending_max_order_raise"] is None


BAD = [("string", '{"budget": 20000, "pending_max_order_raise": "x"}'),
       ("list", '{"budget": 20000, "pending_max_order_raise": [1]}'),
       ("no_pct", '{"budget": 20000, "pending_max_order_raise": {"effective_at": "2026-12-14T10:10:00+05:30"}}'),
       ("pct_text", '{"budget": 20000, "pending_max_order_raise": {"pct": "x", "effective_at": "2026-12-14T10:10:00+05:30"}}'),
       ("pct_zero", '{"budget": 20000, "pending_max_order_raise": {"pct": 0, "effective_at": "2026-12-14T10:10:00+05:30"}}'),
       ("pct_negative", '{"budget": 20000, "pending_max_order_raise": {"pct": -3, "effective_at": "2026-12-14T10:10:00+05:30"}}'),
       ("pct_nan", '{"budget": 20000, "pending_max_order_raise": {"pct": NaN, "effective_at": "2026-12-14T10:10:00+05:30"}}'),
       ("no_time", '{"budget": 20000, "pending_max_order_raise": {"pct": 15}}'),
       ("bad_time", '{"budget": 20000, "pending_max_order_raise": {"pct": 15, "effective_at": "soon"}}'),
       ("truncated", '{"budget": 20000, "pending_max_order_raise": {"pct": 15, "effective_')]


@pytest.mark.parametrize("name, text", BAD, ids=[b[0] for b in BAD])
def test_a_damaged_waiting_raise_fails_closed_like_the_budget_file(tmp_path, name, text):
    w, a = make(tmp_path)
    path = tmp_path / lo.BUDGET_FILE
    path.write_text(text)
    with pytest.raises(BudgetUnreadable):
        lo.read_budget(tmp_path, NOW)
    with pytest.raises(lo.Refused, match="budget file could not be read"):
        a.make_offer(rec(notional=5_000))
    for call in (lambda: lo.set_budget(tmp_path, 10_000, NOW), lambda: lo.set_max_order_pct(tmp_path, 10, NOW),
                 lambda: lo.set_max_order_pct(tmp_path, 20, NOW)):
        with pytest.raises(BudgetUnreadable):
            call()
    assert path.read_text() == text                                         # never overwritten
    assert a.budget()["max_order"] == 0.0 and a.budget()["unreadable"]


def test_the_budgets_own_waiting_raise_and_this_one_do_not_disturb_each_other(s):
    la.api_max_order(s, 10, None, now=NOW)
    la.api_budget(s, 200_000, "RAISE", now=NOW)
    la.api_max_order(s, 15, "RAISE", now=NOW)
    b = lo.read_budget(s.state_dir, NOW)
    assert b["pending_raise"]["amount"] == 200_000 and b["pending_max_order_raise"]["pct"] == 15
    la.api_budget(s, 100_000, None, now=NOW)                                # cancel the budget's raise only
    b = lo.read_budget(s.state_dir, NOW)
    assert b["pending_raise"] is None and b["pending_max_order_raise"]["pct"] == 15
    la.api_budget(s, 200_000, "RAISE", now=NOW)
    la.api_max_order(s, 10, None, now=NOW)                                  # cancel this one only
    b = lo.read_budget(s.state_dir, NOW)
    assert b["pending_raise"]["amount"] == 200_000 and b["pending_max_order_raise"] is None
    b = lo.read_budget(s.state_dir, NOW + timedelta(seconds=601))           # both land when due
    assert b["budget"] == 200_000 and b["max_order_pct"] == 10


def test_set_max_order_pct_itself_waits_for_a_raise_so_no_caller_can_skip_it(tmp_path):
    lo.set_max_order_pct(tmp_path, 10, NOW)
    r = lo.set_max_order_pct(tmp_path, 15, NOW)
    assert r["applied"] is False and lo.read_budget(tmp_path, NOW)["max_order_pct"] == 10
    r = lo.set_max_order_pct(tmp_path, 5, NOW)
    assert r["applied"] is True and lo.read_budget(tmp_path, NOW)["max_order_pct"] == 5


def test_over_http_the_word_the_wait_the_state_and_the_cancel(live):  # noqa: F811
    base, app, settings, w, ap = live
    assert _post(base + "/api/approvals/max-order", {"pct": 10})[0] == 200
    code, err = _post(base + "/api/approvals/max-order", {"pct": 15})
    assert code == 400 and "RAISE" in err["error"] and "10 minutes" in err["error"]
    code, r = _post(base + "/api/approvals/max-order", {"pct": 15, "confirm": "RAISE"})
    assert code == 200 and r["applied"] is False and r["effective_at"] and r["budget"]["max_order_pct"] == 10
    st = _get(base + "/api/approvals")[1]
    assert st["budget"]["pending_max_order_raise"]["pct"] == 15 and st["budget"]["max_order_pct"] == 10
    assert st["budget"]["pending_max_order_raise"]["effective_at"] == r["effective_at"]
    code, r = _post(base + "/api/approvals/max-order", {"pct": 10})
    assert code == 200 and r["applied"] is True
    assert _get(base + "/api/approvals")[1]["budget"]["pending_max_order_raise"] is None
    assert _post(base + "/api/approvals/max-order", {"pct": 25, "confirm": "RAISE"})[0] == 400


def test_the_demo_page_still_cannot_reach_it(live):  # noqa: F811
    base, app, settings, w, ap = live
    assert _post(base + "/demo/api/approvals/max-order", {"pct": 5})[0] == 403


def test_an_unreadable_budget_file_refuses_the_request_and_is_not_touched(live):  # noqa: F811
    base, app, settings, w, ap = live
    p = settings.state_dir / lo.BUDGET_FILE
    p.write_text("{not json")
    for body in ({"pct": 5}, {"pct": 15, "confirm": "RAISE"}):
        assert _post(base + "/api/approvals/max-order", body)[0] == 400
    assert p.read_text() == "{not json"
