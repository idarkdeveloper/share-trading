"""The monthly report: the owner's shares against the same money in the Nifty 50 fund. Every share and figure is invented."""

from __future__ import annotations

import json
from datetime import date

import pytest

from trading_agent import monthly_report as mr
from trading_agent.costs import IndianDeliveryCosts

TODAY = date(2027, 2, 3)
FUND = {"2026-10-01": 100.0, "2026-11-02": 110.0, "2026-12-01": 120.0, "2026-12-31": 120.0, "2027-01-29": 125.0}


def lot(name, buy, paid, end, got, **kw):
    return {"name": name, "isin": "INE" + name, "qty": 1.0, "buy_date": buy, "buy_value": paid, "end_date": end, "end_value": got,
            "pnl": got - paid, "intraday": False, **kw}


def pnl(realised=(), held=(), charges=0.0, frm="2026-10-01", to="2027-01-31", **kw):
    return {"from": frm, "to": to, "realised": list(realised), "unrealised": list(held), "charges": {}, "charges_total": charges,
            "realised_pnl": sum(x["pnl"] for x in realised), "unrealised_pnl": sum(x["pnl"] for x in held), **kw}


def dividends(rows=(), frm="2026-10-01", to="2027-01-31"):
    return {"from": frm, "to": to, "rows": [{"ex_date": d, "amount": a, "company": "X", "isin": "I"} for d, a in rows]}


# ALPHA is bought once and sold in two parts; BRAVO is still held
PART_SOLD = pnl([lot("ALPHA", "2026-10-01", 10_000.0, "2026-11-02", 12_000.0), lot("ALPHA", "2026-10-01", 10_000.0, "2026-12-01", 11_000.0)],
                [lot("BRAVO", "2026-11-02", 22_000.0, "2027-01-31", 20_000.0)], charges=150.0)


def build(p=PART_SOLD, div=None, series=FUND, months=None, today=TODAY):
    data = {"pnl": p, **({"dividends": div} if div is not None else {})}
    return mr.build(data, series, months or {}, today)


def test_a_part_sale_and_a_share_still_held_match_the_hand_worked_answer():
    r = build(div=dividends([("2026-12-10", 300.0)]))
    # fund: 10,000 at 100 -> 110 = +1,000; 10,000 at 100 -> 120 = +2,000; 22,000 at 110 -> 125 = +3,000
    c = IndianDeliveryCosts(stt_pct=0.0)
    cost = c.charges("buy", 20_000) + c.charges("buy", 22_000) + c.charges("sell", 11_000) + c.charges("sell", 12_000)
    assert r["state"] == "ready" and r["yours"] == 2_000 + 1_000 - 2_000 - 150 + 300 == 1_150
    assert r["fund_charges"] == pytest.approx(cost, abs=0.005) and r["fund"] == pytest.approx(6_000 - cost, abs=0.005)
    assert r["lead"] == pytest.approx(1_150 - 6_000 + cost, abs=0.011)
    assert r["helped"] == [] and r["hurt"] == [{"name": "BRAVO", "lead": -5_000.0}]     # ALPHA: +1,000 and -1,000, exactly level
    assert (r["from"], r["to"], r["as_of"], r["month_end"]) == ("2026-10-01", "2027-01-31", "2027-01-31", True)


def test_a_share_that_rose_less_than_the_fund_is_named_as_hurting():
    r = build(pnl(held=[lot("SLOW", "2026-10-01", 1_000.0, "2027-01-31", 1_050.0), lot("FAST", "2026-10-01", 1_000.0, "2027-01-31", 1_600.0)]))
    assert r["helped"] == [{"name": "FAST", "lead": 350.0}] and r["hurt"] == [{"name": "SLOW", "lead": -200.0}]


def test_the_shares_add_up_to_the_total_before_charges_and_dividends():
    p = pnl([lot("A", "2026-10-01", 5_000.0, "2026-12-01", 4_321.0)], [lot("B", "2026-11-02", 7_777.0, "2027-01-31", 9_999.0)], charges=61.0)
    r = build(p, div=dividends([("2026-12-10", 42.0)]))
    names = sum(s["lead"] for s in r["helped"] + r["hurt"])
    assert names == pytest.approx(r["lead"] + r["charges"] - r["dividends"] - r["fund_charges"], abs=0.03)


def test_buying_only_the_fund_is_level_before_charges():
    r = build(pnl([lot("F", "2026-10-01", 10_000.0, "2026-12-01", 12_000.0)], [lot("F", "2026-11-02", 11_000.0, "2027-01-31", 12_500.0)]))
    assert r["helped"] == r["hurt"] == [] and r["lead"] == pytest.approx(r["fund_charges"], abs=0.01)


def test_a_same_day_trade_puts_nothing_into_the_fund():
    r = build(pnl([lot("DAY", "2026-10-01", 9_000.0, "2026-10-01", 9_100.0, intraday=True)], charges=40.0))
    assert (r["yours"], r["fund"], r["fund_charges"], r["lead"]) == (60.0, 0.0, 0.0, 60.0)


def test_a_holding_is_large_only_above_the_limit():
    held = [lot(n, "2026-10-01", 100.0, "2027-01-31", v) for n, v in (("A", 1_000.0), ("B", 1_001.0), ("C", 7_999.0))]
    assert [(s["name"], s["share"]) for s in build(pnl(held=held))["large"]] == [("C", 0.7999), ("B", 0.1001)]


# ---- no total rather than a wrong one ----------------------------------------------------------------------------------------------
@pytest.mark.parametrize("p, series, words", [
    (pnl(held=[lot("A", "2026-10-01", 1.0, "2026-12-31", 2.0)], to="2026-12-31"), FUND, "stops on 31 Dec 2026. Import one that runs to 31 Jan 2027"),
    (pnl(held=[lot("A", "2026-10-01", 1.0, "2027-01-31", 2.0)], frm="2026-11-01"), FUND, "before the reports start on 1 Nov 2026"),
    ({**PART_SOLD, "gaps": [{"from": "2026-11-05", "to": "2026-11-20"}]}, FUND, "No report covers 5 Nov 2026 to 20 Nov 2026"),
    (PART_SOLD, {}, "No Nifty 50 fund price for 1 Oct 2026 and 3 other days"),
    (PART_SOLD, {**FUND, "2026-10-01": float("nan")}, "No Nifty 50 fund price for 1 Oct 2026."),
    (PART_SOLD, {k: v for k, v in FUND.items() if k < "2027"}, "No Nifty 50 fund price for 31 Jan 2027."),
    ({**PART_SOLD, "to": None}, FUND, "does not say which dates"),
])
def test_what_is_missing_is_said_and_no_total_is_given(p, series, words):
    r = build(p, series=series)
    assert r["state"] == "waiting" and words in " ".join(r["why"]) and not {"lead", "yours", "fund"} & set(r)
    assert "No total yet" in mr.as_text(r)


def test_while_it_waits_the_last_saved_month_is_still_shown():
    saved = {"2026-12": {"to": "2026-12-31", "lead": -5_100.0, "with_dividends": True}}
    r = build({**PART_SOLD, "to": "2026-12-31"}, months=saved)
    assert r["last"] == {"to": "2026-12-31", "lead": -5_100.0} and "to 31 Dec 2026: ₹5,100 behind the fund." in mr.as_text(r)


def test_dividends_that_are_missing_or_old_are_said_beside_the_total():
    assert "import the Dividend Report" in build()["notes"][0] and build()["dividends"] == 0
    old = build(div=dividends([("2026-12-10", 5.0)], to="2026-12-31"))
    assert old["state"] == "ready" and "only to 31 Dec 2026" in old["notes"][0] and old["dividends"] == 5.0
    assert "before 1 Dec 2026" in build(div=dividends(frm="2026-12-01"))["notes"][0]
    assert build(div=dividends([("2026-09-30", 9.0), ("2027-02-01", 9.0)]))["dividends"] == 0       # before the first buy, after the end


def test_a_report_whose_own_profit_does_not_match_its_trades_says_so():
    assert any("differs from its trades by ₹1,000" in n for n in build({**PART_SOLD, "realised_pnl": 4_000.0})["notes"])


# ---- the month ---------------------------------------------------------------------------------------------------------------------
def test_the_month_is_the_change_since_the_last_saved_month(tmp_path):
    dec = build({**PART_SOLD, "to": "2026-12-31", "unrealised": [lot("BRAVO", "2026-11-02", 22_000.0, "2026-12-31", 21_000.0)]}, today=date(2027, 1, 4))
    assert dec["month"] is None and dec["months"] == 1 and mr.record(tmp_path, dec) and not mr.record(tmp_path, dec)
    jan = build(months=mr.load_months(tmp_path))
    assert jan["month"] == {"since": "2026-12-31", "before": dec["lead"], "change": round(jan["lead"] - dec["lead"], 2)}
    assert mr.record(tmp_path, jan) and list(mr.load_months(tmp_path)) == ["2026-12", "2027-01"]
    again = build(months=mr.load_months(tmp_path))
    assert again["month"] == jan["month"] and again["months"] == 2                            # its own row is never the one before
    assert "₹" in mr.as_text(jan) and "Since 31 Dec 2026:" in mr.as_text(jan)


def test_no_month_when_the_dividends_were_counted_in_only_one_of_the_two():
    saved = {"2026-12": {"to": "2026-12-31", "lead": 0.0, "with_dividends": False}}
    assert build(div=dividends(), months=saved)["month"] is None and build(months=saved)["month"] is not None


def test_a_report_that_stops_mid_month_has_a_total_but_is_not_saved_as_a_month(tmp_path):
    r = build({**PART_SOLD, "to": "2027-02-02"})
    assert r["state"] == "ready" and r["month"] is None and r["months"] == 0 and not mr.record(tmp_path, r)
    assert not mr.record(tmp_path, None) and not mr.record(tmp_path, build(series={})) and not list(tmp_path.iterdir())


def test_after_twelve_months_the_warning_about_short_records_goes():
    saved = {f"2026-{m:02d}": {"to": mr.month_end(date(2026, m, 1)).isoformat(), "lead": 0.0, "with_dividends": False} for m in range(2, 13)}
    full = build(months=saved)
    assert full["months"] == 12 and not full["few_months"] and "proves nothing" not in mr.as_text(full)
    assert "proves nothing" in mr.as_text(build())


def test_a_damaged_months_file_is_treated_as_empty(tmp_path):
    for text in ("", "[]", '{"months": 3}', '{"months": {"2026-12": 1}}', '{"months": {"2026-12": {"to": "x", "lead": 1}}}'):
        (tmp_path / mr.MONTHS_FILE).write_text(text, encoding="utf-8")
        assert mr.load_months(tmp_path) == {}


def test_nothing_is_built_without_a_report_and_the_answer_is_plain_json():
    assert mr.build({}, FUND, {}, TODAY) is None and "import it first" in mr.as_text(None)
    json.dumps(build(), allow_nan=False)


def test_month_end_handles_leap_february_and_december():
    assert [mr.month_end(date(*d)) for d in ((2028, 2, 1), (2027, 2, 28), (2026, 12, 31))] == [date(2028, 2, 29), date(2027, 2, 28), date(2026, 12, 31)]


# ---- the command and the server -------------------------------------------------------------------------------------------------------
class _Prices:
    def __init__(self, fail=False):
        self.fail = fail

    def history(self, sym, rng):
        if self.fail:
            raise RuntimeError("offline")
        assert sym == "NIFTYBEES"
        return [{"date": d, "close": 1.0, "adj_close": v} for d, v in FUND.items()] + [{"date": "2027-02-01", "close": None}]


def test_the_fund_prices_are_the_dividend_adjusted_ones_and_a_failure_is_an_empty_list():
    assert mr.fund_series(_Prices()) == FUND and mr.fund_series(_Prices(fail=True)) == {}


def test_the_command_prints_the_report_and_keeps_the_month(tmp_path, monkeypatch, capsys):
    from argparse import Namespace
    from types import SimpleNamespace

    from trading_agent import cli
    from trading_agent import groww_reports as gr
    monkeypatch.setattr(cli, "_settings", lambda args: SimpleNamespace(state_dir=tmp_path))
    monkeypatch.setattr("trading_agent.runner.free_prices", lambda settings: _Prices())
    monkeypatch.setattr(mr, "today_ist", lambda: TODAY)
    assert cli.cmd_monthly_report(Namespace()) == 0 and "import it first" in capsys.readouterr().out
    gr.save(tmp_path, "pnl", PART_SOLD)
    assert cli.cmd_monthly_report(Namespace()) == 0
    out = capsys.readouterr().out
    assert "to 31 Jan 2027" in out and "behind the fund" in out and "Hurt most: BRAVO −₹5,000" in out and "ALPHA +" not in out
    assert list(mr.load_months(tmp_path)) == ["2027-01"]
