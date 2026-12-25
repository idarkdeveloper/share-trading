# Pre-registered test: do candle patterns say anything about the next week? (25 Dec 2026)

**Status: draft.** The rules become fixed when the owner merges this file, and only then may code for them be run on
real prices. That merge commit is the proof of time. After it, nothing here may be changed; a change means a new test
with a new date.

## Why

The owner asked whether candles can be read to predict the trend. The evening email already names patterns (engulfing,
hammer, shooting star, doji) by fixed rules, as information only, and the project has never measured them.

The question: **after a candle pattern, does a share do better or worse over the next 5 sessions than similar shares
that had made the same move but showed no pattern?** The second half matters. Shares that have just fallen often bounce
a little anyway, and a bounce that comes without the hammer as well is not the hammer's doing.

## What is already known

- Published tests on large US and Japanese shares (Marshall, Young and Rose 2006; Marshall, Young and Cahan 2008) found
  no value in candle patterns. A few on other markets (such as Caginalp and Laurent 1998) found some. **The honest
  expectation is that most or all of the six fail.**
- The daily files for these years are already downloaded, and their closing prices were used by the 3-month outlook
  test. The project's readers have only ever kept the close, volume, value and ISIN from them: the opens, highs and lows
  have not been read, and no pattern has been counted on them.

## Data

The outlook test's sources, adjustment, two mends and fund exclusion, unchanged
(`preregistered-outlook-2026-12-25.md`): NSE's daily files, **3 Jul 2006 to 24 Dec 2026**, EQ series. New here:

- The **open, high and low** are read from the same rows. A bar is broken, and dropped, when a price is missing or not
  above 0, or when the open or close is outside the low-high range. Broken bars are counted.
- **Shapes** are read from prices adjusted for splits and bonuses only. **Returns** also adjust for dividends; an open is
  adjusted by the same factor as that day's close.
- NSE's official close is the average price of the last half hour, not the last trade. A chart that uses the last
  trade can show a slightly different candle.

## Which shares

At each month's first session, the outlook test's size groups from the sessions before it: **Large** (the 100 most
traded), **Mid** (101–250) and **Small** (251–500). A share keeps its group for the month. Shares outside the top 500
are left out: their opening prices are too thin to trust.

## The patterns

The shapes are the app's own (`bulletin.classify_candle`), unchanged. `d` is the session of the pattern.

- **Doji:** the body is at most 10% of the day's range.
- **Hammer:** the body is more than 10% of the range, the lower shadow is at least twice the body and the upper shadow is
  at most 10% of the range. **Shooting star:** the mirror image.
- **Engulfing:** the body covers the body of the candle before it, which had the opposite colour and was smaller.

Textbooks read each as a **turn**, so each needs a move before it. The **move before** is the return from the close of
the share's 11th bar before `d` to the close of its last bar before `d` (10 bars).

| # | Pattern | Move before | Expected next |
|---|---|---|---|
| 1 | Bullish engulfing | a fall | better |
| 2 | Hammer | a fall | better |
| 3 | Doji | a fall | better |
| 4 | Bearish engulfing | a rise | worse |
| 5 | Shooting star | a rise | worse |
| 6 | Doji | a rise | worse |

A share, whether a signal or a comparison, needs a good bar on session `d`, on the session just before it, and 11 good bars
before `d`.

## The outcome

- A candle is only known once the day is over, so the outcome starts at the **open of session `d + 1`** and ends at the
  **close of session `d + 5`**.
- A share with no trade on `d + 1`, or with one single price all that day (locked at its limit), could not be bought
  or sold. It is left out, both as a signal and as a comparison, and counted.
- With no trade on `d + 5`, the last traded close before it is used. If the share does not trade again within 21
  sessions after `d + 5`, it takes the project's 30% haircut. If the data ends first, there is no haircut.
- Signals run from **1 Oct 2007** to the last session with 5 complete sessions after it.

## The comparison

Each signal is compared with **20 other shares**: same day, same size group, none of the four shapes on that day
(whatever the move before it), and the move before closest to the signal's own. Ties go by symbol. With fewer than 20
such shares the signal is left out and counted.

- **Hit:** the signal's return is above (patterns 1–3) or below (4–6) the **median** return of its 20.
- **Excess:** the signal's return minus the **mean** return of its 20. Before this, returns are clipped at the 1st and
  99th percentile of all returns in that group on that day.

## Measures, for each of the six

All three size groups together, one verdict per pattern:

1. **Hit rate** over all signals.
2. **Excess by month:** the mean excess of the month's signals; every month counts the same. Months with fewer than 10
   signals are left out. The average over the months, and its t-statistic with Newey–West errors (1 lag, because a
   signal late in a month is still open early in the next).

## Pass rules

A pattern is **real** when all three hold:

- hit rate at least **52%**;
- average monthly excess in the expected direction, with t at least **2.7** in that direction. Six patterns are tried at
  once, so the usual 2.0 would let luck through too often; 2.7 is the 5% level shared between six;
- average excess in the expected direction in **each third** of the months (first, middle, last).

A pattern with fewer than 120 counted months fails, as "too few to say".

A real pattern is also **worth acting on** when its average excess, in the expected direction, is larger than the cost of
one buy and one sell of ₹25,000: **0.805%** (`costs.IndianDeliveryCosts`: today's charges plus 0.15% slippage each
way). Tax is not included.

## Checks before any result is seen

**On made-up prices, in the tests:** the six rules pick out hand-drawn candles correctly; a planted edge is found; pure
chance passes nothing; and no number from session `d + 1` or later can change which signals are picked, other than the
could-not-trade rule.

**Data gate.** The run stops, printing the gate and no results, if any of these fail:

1. every full calendar year 2007–2025 has at least **235** daily files;
2. at least **98%** of split and bonus records in the window have a ratio read;
3. at least **99.5%** of the top-500 shares' bars are good (not broken);
4. at least **90%** of signals find their 20 comparison shares.

A failed gate may be fixed only by mending data, described in an addendum committed before the re-gate.

## What the result means

- **Real and worth acting on:** the app may show the pattern on a share's page with its measured hit rate and the words
  that many single signals will be wrong. Patterns 4–6 are a warning for shares already held, nothing more: a delivery
  investor cannot profit from a fall.
- **Real but not worth acting on:** the app may show the hit rate, with the words "too small to cover the cost of
  trading".
- **Not real:** the pattern stays as a name only, and wherever the app explains it, it says "tested on NSE shares: no
  reliable signal". It is not retried with another shape, move, horizon or group.
- In every case: no order, no change to the live rules, the ranking, Outlook or the forward test.

## Reported as information only (never used for a verdict)

- the same measures 1 and 20 sessions after the pattern;
- each size group alone, and results by calendar year;
- how many signals rose, or fell, at all;
- each pattern against **all** shares in its group that day, to show how much is just the bounce after a move;
- the counts of signals, broken bars, locked days, signals without 20 comparisons and haircuts.

A good-looking number here is not a finding. It may only suggest a new test, on data from after today.

## Not tested

Marubozu, patterns of three or more candles, candles shorter or longer than a day, and patterns joined with volume,
support lines or Outlook. Nothing may be said about them from this result.

## Running it

- `python -m trading_agent.research_candles <data folder>`, once, on the laptop that holds the outlook test's data. Not
  on the server. The code refuses a second run.
- The output is committed to `docs/research/result-candles-2026-12-25.md`, pass or fail.

## Not allowed

- Changing any number above after the owner has merged it.
- Looking at any measure before the gate passes, or running the measures more than once.
- Quoting another horizon, group or shape as if it had been the test.
