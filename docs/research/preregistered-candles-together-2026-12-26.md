# Pre-registered test: do two or three candle signals together say more than one? (26 Dec 2026)

**Status: draft.** The rules become fixed when the owner merges this file, and only then may code for them be run on
real prices. That merge commit is the proof of time. After it, nothing here may be changed; a change means a new test
with a new date.

## Why

The first candle test (`result-candles-2026-12-25.md`) found that none of six single patterns is real. The owner asked
whether **two or three used together** make a difference. That test said nothing about it.

Two things are meant by "together", and both are tested: **several signals that agree** within a few days, and the
textbook **three-candle patterns**.

## What is already known

- The single patterns were right 48.9% to 51.5% of the time over 5 sessions. The largest average excess was 0.08%,
  against a cost of 0.805%. Signals that say nothing alone rarely say much together. **The honest expectation is that
  most or all of these eight fail.**
- Published tests of three-candle patterns disagree. Caginalp and Laurent (1998) reported strong results for eight of
  them on S&P 500 shares, 1992–1996. A South African study that used the same method found one of eight that worked
  overall, and no gain after fees. (The first test's rules named the 1998 study as one on "other markets"; it was on US
  shares.)
- **These years of prices are no longer fresh.** The first test read the same candles and the same 5-session outcomes,
  and its result is known. No combination below has been counted or measured. Because of this, the bar here is higher,
  and a pass on these years is only a **candidate** (see "What the result means").

## Unchanged from the first test

`preregistered-candles-2026-12-25.md` applies word for word for: the data (3 Jul 2006 to 24 Dec 2026), the adjustment,
broken bars, the size groups (top 500), the outcome (**open of session `d + 1` to close of session `d + 5`**), the
could-not-trade rule, the 30% haircut, clipping, the first signal date (1 Oct 2007) and the four single shapes
(`bulletin.classify_candle`).

## The eight patterns

`d` is the last session of the pattern: the day it is complete. The **stretch** is the run of sessions the pattern is
looked for in, ending on `d`. The **move before** is the return from the close of the 11th good bar before the stretch to
the close of the last bar before it (10 bars, dividend-adjusted).

**Signals that agree** (stretch: 5 sessions, `d - 4` to `d`)

The bullish shapes are bullish engulfing, hammer and doji. The bearish shapes are bearish engulfing, shooting star and doji.

| # | Pattern | In the stretch | Move before | Expected next |
|---|---|---|---|---|
| 1 | Two bullish signals | at least 2 different bullish shapes, one of them on `d` | a fall | better |
| 2 | Three bullish signals | all 3 bullish shapes, one of them on `d` | a fall | better |
| 3 | Two bearish signals | at least 2 different bearish shapes, one of them on `d` | a rise | worse |
| 4 | Three bearish signals | all 3 bearish shapes, one of them on `d` | a rise | worse |

Two shapes on the same candle count as two. Every case of pattern 2 is also a case of pattern 1, and the same for 4 and 3.

**Three-candle patterns** (stretch: 3 sessions, `d - 2` to `d`)

A candle is **long** when its body is at least 50% of its range. Green closed above its open; red closed below it.

| # | Pattern | The three candles | Move before | Expected next |
|---|---|---|---|---|
| 5 | Morning star | long red; then a body at most 30% of the first one's, lying wholly at or below the middle of the first body; then long green that closes above the middle of the first body | a fall | better |
| 6 | Three white soldiers | three long greens; the second and third each open inside the body before (edges included) and close above the close before; each upper shadow is at most 25% of the range | a fall | better |
| 7 | Evening star | the mirror image of 5 | a rise | worse |
| 8 | Three black crows | the mirror image of 6 (lower shadows) | a rise | worse |

Many books also ask for price gaps around the star. Liquid NSE shares rarely leave them, so none is asked for here.

- **No double counting:** a share that met the same pattern on any of the 4 sessions before `d` is not counted again on `d`.
- **Readable shares:** a share, whether a signal or a comparison, needs a good bar on `d` and on each of the 5 sessions
  before it, and 11 good bars before the stretch.

## The comparison

Several candles contain a move of their own: three white soldiers are three days of rising prices. The comparison must
have made the same move, or the test would only measure that.

Each signal is compared with **20 other shares** from the same day and size group that show none of the four single shapes
on `d` and are not a signal of any of the eight patterns that day. They are the 20 nearest on **two** moves, measured over
the signal's own stretch:

1. the move before the stretch;
2. the move during it: the close of the last bar before the stretch to the close of `d`.

Each move is turned into a rank among all readable shares in the group that day (equal moves share the average rank).
The distance is the sum of the two rank differences. Ties go by symbol. With fewer than 20 such shares the signal is
left out and counted.

**Hit** and **excess** are as in the first test: against the median, and the mean, of the 20.

## Pass rules

All three size groups together, one verdict per pattern. A pattern is a **candidate** when all of these hold:

- hit rate at least **52%**;
- average monthly excess in the expected direction, with t at least **3.0** in that direction (Newey–West, 1 lag). With
  the first test, 14 patterns have now been tried on these years; the 5% level shared between 14 is 2.9, rounded up;
- average excess in the expected direction in **each third** of the months;
- at least **120** months with 10 or more signals. Fewer fails, as "too few to say". The three-signal patterns may fail
  this way.

It is also **large enough to matter** when its average excess, in the expected direction, is larger than one buy and one
sell of ₹25,000: **0.805%**. Tax is not included.

## Checks before any result is seen

**On made-up prices, in the tests:** the eight rules pick out hand-drawn candles and reject near misses; a planted edge
is found; pure chance passes nothing; a plain 3-day rise that carries on or turns back, with no candle effect, is not
credited to three white soldiers; and no number from session `d + 1` or later changes which signals are picked, other
than the could-not-trade rule.

**Data gate:** the first test's four checks, at the same levels. If one fails, the run stops and shows no results. It may
be fixed only by mending data, described in an addendum committed before the re-gate.

## What the result means

- **Candidate and large enough to matter:** not shown in the app as a signal yet. It earns one more test, with rules
  written first, on sessions **after 24 Dec 2026** only. Until that passes, it is an idea, not a finding.
- **Candidate but too small:** recorded as "too small to cover the cost of trading". Nothing more.
- **Not a candidate:** closed. It is not retried with another shape, stretch, move, horizon or group.
- In every case: no order, no change to the live rules, the ranking, Outlook or the forward test.

## Reported as information only (never used for a verdict)

- the same measures 1 and 20 sessions after the pattern, by size group and by calendar year;
- how many signals rose, or fell, at all;
- each pattern against all readable shares in its group that day;
- the counts: signals, repeats not counted, days that could not be traded, signals without 20 comparisons, haircuts.

A good-looking number here is not a finding.

## Not tested

Patterns joined with volume, support lines, moving averages, news or Outlook; other multi-candle patterns; candles
shorter or longer than a day. Nothing may be said about them from this result.

## Running it

- `python -m trading_agent.research_candles_together <data folder>`, once, on the laptop that holds the outlook test's
  data. Not on the server. The code refuses a second run.
- The output is committed to `docs/research/result-candles-together-2026-12-26.md`, pass or fail.

## Not allowed

- Changing any number above after the owner has merged it.
- Looking at any measure before the gate passes, or running the measures more than once.
- Quoting another horizon, group or shape as if it had been the test.
- Combining signals in further ways on these years until something passes.
