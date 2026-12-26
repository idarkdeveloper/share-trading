# Pre-registered test: does a tree model, with candles among its inputs, beat the Outlook ranking? (26 Dec 2026)

**Status: draft.** The rules become fixed when the owner merges this file, and only then may code for them be run on
real prices. That merge commit is the proof of time. After it, nothing here may be changed; a change means a new test
with a new date.

## Why

The owner asked whether an "AI predictor" built the usual way (a tree model on engineered price signals, validated
walking forward) would do better than what the app has.

A tree splits on one input and then on another, so it can find an effect that only shows when two things happen
together: a hammer **and** a fall, a doji **and** weak momentum. The Outlook ranking cannot: it adds three signals in
fixed proportions.

The question: **over the next 63 sessions, does a tree model's top and bottom fifth of each size group do better than
the Outlook ranking's top and bottom fifth, in months the model was never trained on?** And a second, smaller one:
**does giving this model the candle shapes add anything to its 63-session forecast?**

Whether two or three candle signals together say more than one was asked and answered by its own test
(`preregistered-candles-together-2026-12-26.md`, over 5 sessions). That test is locked. Nothing here reopens it: in
this plan "together" means only *inside this model, at 63 sessions*.

## What is already known (so nobody reads this as a fresh discovery)

- The Outlook ranking passed its own test for Mid, Small and Smaller and failed for Large
  (`result-outlook-2026-12-25.md`). Its three signals are among this model's inputs, so the model is expected to do
  about as well as the ranking. **The bar here is beating it, not matching it.**
- None of six single candle patterns was real over 5 sessions (`result-candles-2026-12-25.md`), and none of eight
  patterns of two or three signals together was a candidate (`result-candles-together-2026-12-26.md`).
- The project's own notes say every add-on to the basic rules has failed so far, the fitted straight-line model
  included. Published results on tree models for share returns are mixed. **The honest expectation is that the model
  does not beat the ranking by the margin asked for.**
- The writer of this plan has seen all three results above, including their information-only rows. The inputs below are a
  textbook list fixed before any tree was fitted on real prices; none was picked from those rows. No tree model has
  ever been fitted on this data in this project.

## Data

The outlook test's sources, adjustment, two mends and fund exclusion, unchanged
(`preregistered-outlook-2026-12-25.md`), with the opens, highs and lows read as the candle test read them
(`preregistered-candles-2026-12-25.md`): NSE's daily files, **3 Jul 2006 to 24 Dec 2026**, EQ series.

## Which shares, and when

Exactly the outlook test's: at each month's first session `t`, the four size groups from the sessions before it
(**Large**, **Mid**, **Small**, **Smaller**), and the shares in them with 253 bars. One row per share per month. A
group with fewer than 50 such shares in a month is skipped that month.

## What is predicted

For each row, where the share's return over the next 63 sessions stands among its own size group that month, from 0
(the worst) to 1 (the best). The return is the outlook test's outcome, unchanged: from the close of session `t` to the
close of `t + 63`, the last traded close on or before each, with the 30% haircut for a share that stopped trading.

## The inputs (23, fixed)

All from bars **before** session `t`. Each is turned into its standing within the share's size group that month (0 to
1), so a calm year and a wild year look alike to the model. An input that cannot be worked out is left empty; the
model handles empty values itself.

| # | Input |
|---|---|
| 1–3 | The ranking's own: 12-1 momentum, 6-month return, 60-day volatility |
| 4–6 | Return over the last 21, 63 and 5 bars |
| 7 | Distance below the 52-week high |
| 8 | Price against its 200-bar average |
| 9 | 20-day volatility |
| 10 | The largest one-day rise in the last 21 bars |
| 11 | Average daily traded value over 126 sessions (size inside the group) |
| 12 | Traded value of the last 5 sessions against the last 60 |
| 13 | RSI over 14 bars |
| 14–18 | **Candles:** in the last 5 bars, the number of bullish engulfings, bearish engulfings, hammers, shooting stars and dojis (`bulletin.classify_candle`, unchanged) |
| 19–21 | **Candles:** the last bar's body, upper shadow and lower shadow, each as a share of its range |
| 22 | **Candles:** the return over the 10 bars before the last one (the candle test's "move before") |
| 23 | The size group itself |

Inputs 14 to 22 are the **candle inputs**.

## The model (fixed, nothing tuned)

scikit-learn's `HistGradientBoostingRegressor`, one model for all four groups, with these settings and no others
tried: `learning_rate=0.05`, `max_iter=300`, `max_leaf_nodes=15`, `min_samples_leaf=200`, `l2_regularization=1.0`,
`early_stopping=False`, `random_state=20261226`. The library's version is printed with the result.

scikit-learn is not something the project uses today. Its version is fixed at **1.10.0**. It is installed on the
laptop for the run, and for the tests as "Checks before any result is seen" says. It is **never** added to
`requirements.txt`, which is what the server installs, and this test puts nothing on the server.

## Walking forward

- The model is fitted again at the start of each calendar year from **2011** to **2026**.
- Each fit uses every month whose 63 sessions had **ended at least 21 sessions before** that year's first session. No
  outcome that reaches into the year being predicted is ever seen in training.
- The fit for a year then scores every month of that year. Those scores are the only ones judged: **Jan 2011 to the
  last month with 63 complete sessions after it**. The months of 2007 to 2010 are training only.

## The lists

In each group and month, the **model's** better list is the top fifth by its score and its worse list the bottom
fifth, as in the outlook test. The **ranking's** lists are the Outlook's own, by `screen.score_universe`, on the same
shares and months. A second model, fitted the same way **without the candle inputs**, makes a third pair of lists.

## Measures, for each group and side

As the outlook test, over the judged months only:

1. **Hit rate:** the share of calls on the right side of the group's median return.
2. **Excess by month:** the list's mean return minus the whole group's, returns clipped at the group's 1st and 99th
   percentile that month; its average, and its t-statistic with Newey–West errors (3 lags).
3. **Against the ranking, by month:** the model list's excess minus the ranking list's excess in the same month
   (better side), or the ranking's minus the model's (worse side), so above 0 always means the model did better. Its
   average and the same t-statistic.

## Data gate (checked before any measure is shown)

The run stops, printing the gate and no results, if any of these fail:

1. every full calendar year 2007–2025 has at least **235** daily files;
2. at least **98%** of split and bonus records in the window have a ratio read;
3. at least **99.5%** of the top-500 shares' bars are good (not broken);
4. Large, Mid and Small each have at least 50 rows in at least **95%** of the judged months;
5. inputs 1 to 13 can be worked out for at least **95%** of all rows;
6. every yearly fit has at least **12,000** rows (the first, for 2011, has about 35 months of about 480 shares).

A failed gate may be fixed only by mending data, described in an addendum committed before the re-gate.

## Pass rules

Eight verdicts, one for each group and side. Eight are tried at once, so where the usual mark would be 2.0 it is
**2.7**, as in the candle test.

**For Mid, Small and Smaller, the model wins a side** when all hold:

- its own hit rate is at least **52%**, and its own average excess is in the right direction with t at least **2.0**
  (the outlook test's rule, on months it never trained on);
- against the ranking, its average is above 0 with t at least **2.7**;
- against the ranking, its average is above 0 in **each third** of the judged months.

**For Large**, where the ranking has no list to beat, **the model wins a side** when its hit rate is at
least **52%**, its average excess is in the right direction with t at least **2.7**, and in the right direction in
each third.

**The candle inputs add something to this model** when, with Mid, Small and Smaller taken together, the full model's better-minus-worse
return by month, less the no-candle model's, averages above 0 with t at least **2.7** and is above 0 in each third.
One verdict.

## Checks before any result is seen

**On made-up prices, in the tests:** an edge that only exists when two inputs occur together is planted and found by
the model and missed by the ranking; pure chance passes nothing; changing any price on or after session `t` changes
no input and no score for month `t`; and no fit ever includes a month whose 63 sessions reach into the year it
predicts.

**How those tests run on GitHub.** They fit real trees, so GitHub's machines need the library too:

- `scikit-learn==1.10.0` is added to **`requirements-dev.txt` only**, which GitHub's checks install and the server does
  not. It is never added to `requirements.txt`.
- Checked on 26 Dec 2026, before this line was written: version 1.10.0 installs and loads on Python 3.15 (tried on
  this laptop, where the estimator accepted the settings above), and ready-made packages for Python 3.15 on 64-bit
  Linux, which GitHub's checks use, exist for it and for everything it brings with it (numpy 2.5.5, scipy 1.18.1,
  joblib 1.6.0, threadpoolctl 3.8.0, narwhals 2.31.0, cloudpickle 3.1.3). Nothing has to be built from source.
- The test's code loads the library only inside the functions that fit a model, and it is left out of the phone
  service's start-up list, so no process on the server ever needs it.
- If a later check on GitHub cannot install that version, the tests are not skipped and the version is not changed
  quietly: the plan gets an addendum with the new fixed version before any run on real prices.

## What the result means

- **The model wins a side of a group:** that is a finding on years that
  have been used before, not a change. It earns the trial on new prices below, and nothing else.
- **It does not:** the Outlook stays as it is. The idea is not retried with other settings, inputs, another kind of
  model or another horizon.
- **The candle inputs add something to this model, or do not:** that is a statement about this model's 63-session
  forecast and nothing more. It may be written in the result as "in a tree model's 63-session forecast, candle shapes
  as inputs added (or did not add) this much".
- **What the app says about candle patterns does not depend on this test.** The six single patterns are decided by the
  first candle test and the eight patterns of two or three signals together by the second, each by its own locked
  rules. Whatever happens here, the app's wording about any of those fourteen patterns stays as those two results
  left it.
- In every case: no order, and no change to the live rules, the forward test or any order check.

## If the model wins: a trial beside the Outlook on new prices

A win above is on prices that this project has already studied three times. Before the owner is asked anything, the
winning model must also hold up on prices nobody has seen.

- **When it starts:** at the first session of the first month that begins after this test's result is merged. That
  session is the trial's start.
- **The model is frozen.** It is fitted once more, with the same inputs and settings, on every month whose 63 sessions
  ended at least 21 sessions before the trial's start, and is not fitted again during the trial.
- **For 12 monthly calls:** at the trial's start and at the first session of each of the 11 months after it, the frozen
  model's lists and the Outlook ranking's lists are made, **only for the sides that won**, and saved in the repository
  **before** their outcomes can be known. The commit times are the proof. The run is on the laptop; nothing is shown
  in the app and nothing is installed on the server.
- **Each call is judged after its 63 sessions**, by the measures above. The trial ends when the twelfth has been
  judged.
- **A side of a group that won passes the trial** when, over the 12 calls, the model's excess beat the ranking's in at
  least **9 of the 12** and on average, and the model's own hit rate was at least **52%**. For Large, where there is no
  ranking list: the model's excess was in the right direction in at least 9 of the 12 and on average, with the same
  hit rate.
- Twelve months cannot prove a small edge. The trial is there to catch a result that vanishes on new prices, which is
  the usual fate of one found on used years.
- **Only a side that passes the trial may be put to the owner** for a switch. A switch would put scikit-learn and a
  fitted model on the server, and needs its own plan and the owner's decision. A side that fails the trial is closed.
- If nothing won, there is no trial.

## Reported as information only (never used for a verdict)

- which inputs the model leaned on most (permutation importance on the judged months);
- each measure by calendar year;
- the no-candle model against the ranking;
- how many of the model's calls were also the ranking's;
- how often the candle inputs were among those the model leaned on;
- the counts of rows, skipped group-months, haircuts and empty inputs.

A good-looking number here is not a finding. It may only suggest a new test, on data from after today.

## Not tested

Candle patterns over a few days' horizon with a model (this test's horizon is 63 sessions), neural networks and
sequence models, news or results as inputs, and any trading rule built on the lists. Nothing may be said about them
from this result. Named patterns such as the morning star are not inputs here; they were tested by the second candle
test, whose result stands by itself. This is a forecast test, as the outlook
test was: no charges, no tax, no portfolio.

## Running it

- `python -m trading_agent.research_trees <data folder>`, once, on the laptop that holds the outlook test's data. Not
  on the server. The code refuses a second run.
- The output is committed to `docs/research/result-trees-2026-12-26.md`, pass or fail.

## Not allowed

- Changing any number, input or setting above after the owner has merged it.
- Fitting any tree model on these prices before the merge, or looking at any measure before the gate passes, or
  running the measures more than once.
- Quoting another setting, input list, horizon or group as if it had been the test.
- Using this result to change what the app says about any pattern of the two candle tests.
- Putting a winning model before the owner for a switch before its side has passed the trial on new prices.
- Adding scikit-learn to `requirements.txt`, or installing it on the server, under this plan.
