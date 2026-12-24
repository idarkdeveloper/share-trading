# Pre-registered test: a 3-month outlook for every NSE share, by size (25 Dec 2026)

Written and committed **before** the price data for this test was downloaded. Until this commit only three daily
files were read (3 Jul 2006, 1 Apr 2016, 23 Dec 2026), one month of corporate actions and the symbol-change file, to
check that NSE answers. The commit time is the proof. Nothing in this file may be changed after the data is built; a
change means a new test with a new date.

## Why

The owner asked what the app was meant to do from the start: say which shares are likely to do **better** and which
**worse** over the next 3 to 4 months, across the whole market and for large, mid and small companies separately. The
agent today only reacts to a followed investor's disclosed deal, and the forward test only ranks the Midcap 150.

Before any screen is built, this test asks one question: **does the project's own ranking, unchanged, tell better
shares from worse ones over the next 63 sessions, in each size group?** Where it does not, the app must say "no
reliable forecast" for that group.

## What is already known (so nobody reads this as a fresh discovery)

- The ranking (`screen.score_universe`) was chosen on the Midcap 150 over Oct 2020 – Sep 2025, as a top-20 portfolio.
- The same ranking, as a portfolio on a top-500 universe, beat its benchmark over Oct 2007 – Mar 2016
  (`result-india-2007-2016.md`) but failed that test's worst-fall rule.
- So a pass for the **better** side among mid-sized and top-500 shares is partly expected.
- New here, never looked at in this project: the **worse** side, the split by size, shares outside the top 500, the
  hit rate of single calls and the 63-session horizon.

## Data

Exactly the India test's sources and adjustment, with a longer window:

- **Prices:** every NSE daily file for each Monday to Friday from **3 Jul 2006** to **24 Dec 2026**
  (`research_india.fetch_bhav`: the legacy file to 5 Jul 2024, the UDiFF file after). EQ series only. A day with no
  file is a holiday. Special weekend sessions are not loaded.
- **Symbols:** mapped to today's with NSE's `symbolchange.csv` and `index_history.EXTRA_RENAMES`.
- **Adjustment:** `research_india.parse_actions` on NSE's corporate actions for the same dates. Splits and bonuses
  adjust the close and the volume; cash dividends also adjust `adj_close`; a dividend over 30% of the price is skipped.
  The two mends of the India test are applied (ENGINERSIN 2010-05-06 ×5, SUNTV 2007-07-23 ×4). Rights, demergers and
  schemes are not adjusted.
- **Funds excluded:** an ISIN starting `INF` in any file, or the India test's name pattern.

## Size groups, point in time

At each month's first session `t`, from the sessions before it:

- a share counts when it traded on at least 100 of the last 126 sessions and on one of the last 5, and is not a fund;
- shares are ranked by average daily traded value over those 126 sessions;
- **Large** = ranks 1–100, **Mid** = 101–250, **Small** = 251–500, **Smaller** = below 500 with an average of at
  least ₹1 crore a day.

**Caveat, stated now:** the groups are by how much a share *trades*, not by company value. The daily files carry no
share counts, so there is no honest company value for past years. The app must use this same rule and say so.

## The ranking

`screen.score_universe`, unchanged: z(12-1 momentum) + 0.5 z(6-month return) − 0.5 z(60-day volatility), from bars up
to session `t − 1`, with the z-scores taken **inside each size group**. No trend filter, no liquidity filter beyond the
group rule. A share without 253 bars is not ranked. A group with fewer than 50 ranked shares in a month is skipped
that month.

- **Likely better** = the top fifth of the group by score.
- **Likely worse** = the bottom fifth.

## The outcome

- Total return (`adj_close`) from the close of session `t` to the close of session `t + 63`, using the share's last
  traded close on or before each.
- A share whose last trade is more than 21 sessions before `t + 63` has stopped trading: its return takes the
  project's 30% delisting haircut (`survivorship.DELIST_HAIRCUT`). Counted and reported.
- **Relative outcome** = the share's return minus the median return of all ranked shares in its group that month.
- Calls are made at every month start from **1 Oct 2007** to the last one whose 63 sessions are complete.

This is a forecast test, not a trading test: no charges, no tax, no portfolio. A delivery investor cannot profit
from the "worse" list except by not holding those shares.

## Measures, for each group

1. **Hit rate, better:** the share of "likely better" calls whose relative outcome was above 0.
2. **Hit rate, worse:** the share of "likely worse" calls whose relative outcome was below 0.
3. **Excess, by month:** the mean return of the list minus the mean return of the whole group, with each month's
   returns clipped at that group's 1st and 99th percentile. Its average over the months, and its t-statistic with
   Newey–West errors (3 lags, because 63-session outcomes overlap).

## Data gate (checked before any measure is computed)

The run stops, printing the gate and no results, if any of these fail:

1. every full calendar year 2007–2025 has at least **235** daily files;
2. at least **98%** of split and bonus records dated in the window have a ratio read;
3. Large, Mid and Small each have at least 50 ranked shares in at least **95%** of the months.

A failed gate may be fixed only by mending data, described in an addendum committed before the re-gate.

## Pass rules

Each group has two verdicts, eight in all. One fixed ranking, nothing tuned.

**The better side passes** when all three hold:
- hit rate at least **52%**;
- average monthly excess above 0, with t at least **2.0**;
- average excess above 0 in **each third** of the months (first, middle, last).

**The worse side passes** when all three hold:
- hit rate at least **52%**;
- average monthly excess below 0, with t at most **−2.0**;
- average excess below 0 in each third of the months.

## What the result means

- **A side passes:** the app may show that list for that group, always with its measured hit rate ("right about 55
  times in 100") and the words that many single calls will be wrong.
- **A side fails:** the app shows "no reliable forecast" there. The idea is not retried with another horizon, cut-off,
  group rule or score.
- Nothing here changes the live rules, the forward test or any order check. The outlook never places an order.

## Reported as information only (never used for a verdict)

- the share of "better" calls that rose at all, and of "worse" calls that fell;
- the same lists with the trend filter (better: above the 200-day average; worse: below it);
- results by calendar year, and the count of haircut exits and of split-like moves with no record.

## Running it

- `python -m trading_agent.research_outlook <data folder>`, once, on the laptop. Not on the server.
- The output is committed to `docs/research/result-outlook-2026-12-25.md`, pass or fail.

## Not allowed

- Changing any number above after the data is built.
- Looking at any measure before the gate passes, or running the measures more than once.
- Quoting a second run, another horizon or another group rule after seeing the result.
