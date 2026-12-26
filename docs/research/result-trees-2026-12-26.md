# Result: the tree-model test (run once, 26 Dec 2026)

Plan: `preregistered-trees-2026-12-26.md`. Run once, on the laptop that holds the outlook test's data, with
`python -m trading_agent.research_trees C:/projects/outlook-data`.

- **Commit run:** master at `5d0e0a25ac2c992c59123716f5e5cd6173a87bcd` (it includes merge e9428b3). Nothing in the
  code, the rules or any number was changed.
- **Library:** scikit-learn 1.10.0, installed on this PC only with `pip install scikit-learn==1.10.0`. The run used
  the PC's default Python, 3.14.5, with numpy 2.5.3 and scipy 1.18.1.
- **Exit status: 0.** It was not captured directly: the watcher set up to record it wrote nothing. It is read from the
  program itself, whose last line returns 0 exactly when the data gate passed. The gate passed, the run printed its
  last line, it wrote its two result files, and the error stream was empty (0 bytes).
- The output below is complete and word for word.

## Output, verbatim

```
5055 daily files, 2006-07-03 to 2026-12-24
3811 symbols, 7699018 bars, 9 dividends skipped; scikit-learn 1.10.0
  read 24 of 228 months
  read 48 of 228 months
  read 72 of 228 months
  read 96 of 228 months
  read 120 of 228 months
  read 144 of 228 months
  read 168 of 228 months
  read 192 of 228 months
  read 216 of 228 months
  fitted and scored 2011: learned from 17803 rows
  fitted and scored 2012: learned from 24166 rows
  fitted and scored 2013: learned from 29989 rows
  fitted and scored 2014: learned from 35887 rows
  fitted and scored 2015: learned from 41985 rows
  fitted and scored 2016: learned from 50001 rows
  fitted and scored 2017: learned from 57969 rows
  fitted and scored 2018: learned from 67654 rows
  fitted and scored 2019: learned from 78387 rows
  fitted and scored 2020: learned from 86860 rows
  fitted and scored 2021: learned from 95399 rows
  fitted and scored 2022: learned from 105974 rows
  fitted and scored 2023: learned from 118305 rows
  fitted and scored 2024: learned from 130160 rows
  fitted and scored 2025: learned from 144678 rows
  fitted and scored 2026: learned from 160912 rows
DATA GATE (pre-registered; checked before any model is fitted):
  [ok] daily files in every year 2007-2025 >= 235 (thinnest 2009: 242)
  [ok] split and bonus ratios read >= 98% (99.0%)
  [ok] good bars among the top 500 >= 99.5% (100.00%)
  [ok] Large, Mid and Small with >= 50 rows in >= 95% of judged months (Large 100%, Mid 100%, Small 100%)
  [ok] inputs 1 to 13 known for >= 95% of rows (least: 12-1 momentum, 100.0%)
  [ok] every yearly fit has >= 12,000 rows (smallest 2011: 17,803)
THE TREE-MODEL TEST, run once (docs/research/preregistered-trees-2026-12-26.md): 189 months judged, 2011-01-03 to 2026-09-01, by 16 yearly fits. Each call is judged 63 sessions later, as in the outlook test.
  'against' is the model's list less the ranking's, turned so that above 0 always means the model did better.
  group    side    calls    right   avg excess      t   against      t   thirds of against (Large: of its own)   verdict
  Large    better   3666   52.7%       +0.5%   +0.9    -0.46%   -0.9   +0.67%, +0.70%, +0.02%                   does not win
  Large    worse    3666   55.6%       -1.5%   -1.8    -0.52%   -1.0   -1.52%, -3.05%, +0.20%                   does not win
  Mid      better   5434   55.4%       +1.2%   +2.2    -1.43%   -2.6   -1.97%, -1.77%, -0.55%                   does not win
  Mid      worse    5434   57.3%       -2.1%   -2.9    -0.45%   -1.2   -0.86%, -0.30%, -0.20%                   does not win
  Small    better   9024   56.4%       +2.0%   +4.3    -0.66%   -1.5   -0.85%, -0.44%, -0.69%                   does not win
  Small    worse    9024   58.8%       -3.6%   -7.3    +0.14%   +0.4   -0.14%, +0.91%, -0.34%                   does not win
  Smaller  better  12910   56.7%       +2.2%   +5.1    -0.12%   -0.3   -0.35%, -0.38%, +0.35%                   does not win
  Smaller  worse   12910   59.1%       -4.1%   -7.2    +0.09%   +0.2   -0.96%, +0.56%, +0.65%                   does not win
  The candle inputs, Mid, Small and Smaller together, 189 months: +0.01% a month, t +0.0, thirds +0.04%, -0.29%, +0.28%: do not add anything to this model.
  A win is on years used before: it earns the trial on new prices the plan describes, and nothing else.
  Information only, never a verdict:
    Large better: the ranking's list right 52.4%, excess +0.9%, t +1.5; the model without candles right 53.0%, excess +0.6%, against the ranking -0.34%, t -0.7; own thirds +0.7%, +0.7%, +0.0%; 28% of the model's calls were also the ranking's.
      by year (right, excess, against): 2011 54% +1.4% -0.7%, 2012 53% -0.3% -0.6%, 2013 56% +2.0% +0.1%, 2014 48% -2.3% -0.3%, 2015 61% +2.7% -0.8%, 2016 49% -0.3% +0.8%, 2017 47% -1.2% +0.1%, 2018 58% +2.4% -0.5%, 2019 58% +4.0% +0.9%, 2020 46% -2.5% +2.1%, 2021 53% +1.2% -1.9%, 2022 55% +1.6% +2.4%, 2023 46% -2.4% -7.9%, 2024 59% +2.0% -0.8%, 2025 54% +1.0% +2.0%, 2026 44% -2.6% -2.9%
    Large worse: the ranking's list right 55.8%, excess -2.0%, t -2.4; the model without candles right 55.5%, excess -1.4%, against the ranking -0.58%, t -1.0; own thirds -1.5%, -3.0%, +0.2%; 57% of the model's calls were also the ranking's.
      by year (right, excess, against): 2011 61% -2.8% -1.7%, 2012 55% -0.4% -0.1%, 2013 55% -2.3% +1.6%, 2014 57% +0.2% +0.8%, 2015 59% -3.0% -2.0%, 2016 49% +0.8% +0.2%, 2017 50% +0.6% -4.0%, 2018 64% -7.1% +1.4%, 2019 70% -13.0% +1.9%, 2020 45% +3.8% -1.5%, 2021 58% -0.7% -1.3%, 2022 59% -2.3% +2.8%, 2023 45% +4.8% -6.5%, 2024 59% -1.9% +0.2%, 2025 56% -1.7% +0.9%, 2026 45% +2.8% -1.3%
    Mid better: the ranking's list right 55.1%, excess +2.6%, t +4.5; the model without candles right 54.8%, excess +1.1%, against the ranking -1.58%, t -3.1; own thirds +1.7%, +1.4%, +0.6%; 35% of the model's calls were also the ranking's.
      by year (right, excess, against): 2011 55% +1.0% -3.6%, 2012 55% +1.4% -2.1%, 2013 59% +3.2% -2.3%, 2014 58% +1.1% -2.0%, 2015 53% +1.5% -1.9%, 2016 54% +1.1% +2.3%, 2017 56% +0.3% -5.8%, 2018 61% +4.5% +3.5%, 2019 61% +4.2% -0.3%, 2020 48% -3.0% -5.1%, 2021 58% +1.8% -3.2%, 2022 57% +2.2% +2.6%, 2023 50% -1.6% -5.1%, 2024 52% +0.3% +1.5%, 2025 54% +0.2% +0.3%, 2026 55% +1.0% -1.9%
    Mid worse: the ranking's list right 57.5%, excess -2.6%, t -3.2; the model without candles right 57.3%, excess -2.2%, against the ranking -0.37%, t -0.9; own thirds -3.1%, -2.0%, -1.2%; 60% of the model's calls were also the ranking's.
      by year (right, excess, against): 2011 60% -3.3% -3.5%, 2012 59% -3.4% -1.4%, 2013 62% -4.6% +0.7%, 2014 55% -0.2% -0.8%, 2015 61% -4.2% +0.6%, 2016 53% -0.8% +0.5%, 2017 55% -0.3% -2.4%, 2018 60% -4.1% -0.7%, 2019 64% -7.0% +0.3%, 2020 48% +1.7% +1.7%, 2021 57% -2.3% -0.8%, 2022 62% -4.3% +1.3%, 2023 50% +3.2% -4.4%, 2024 63% -3.7% +3.0%, 2025 57% -0.7% -0.9%, 2026 49% +0.6% -0.4%
    Small better: the ranking's list right 55.7%, excess +2.6%, t +4.8; the model without candles right 56.4%, excess +2.0%, against the ranking -0.65%, t -1.5; own thirds +2.7%, +1.6%, +1.5%; 40% of the model's calls were also the ranking's.
      by year (right, excess, against): 2011 62% +4.2% -1.5%, 2012 56% +1.7% -3.3%, 2013 62% +4.8% +0.9%, 2014 58% +1.8% +0.1%, 2015 57% +1.7% -0.9%, 2016 54% +2.1% +2.4%, 2017 52% +0.9% -4.1%, 2018 63% +4.2% +0.8%, 2019 62% +4.8% +0.2%, 2020 44% -3.6% -1.7%, 2021 55% +2.3% +0.4%, 2022 53% +1.4% +0.5%, 2023 53% -0.3% -5.3%, 2024 57% +2.2% +1.8%, 2025 55% +1.7% +1.3%, 2026 57% +1.7% -2.6%
    Small worse: the ranking's list right 58.5%, excess -3.5%, t -5.9; the model without candles right 58.6%, excess -3.5%, against the ranking +0.03%, t +0.1; own thirds -4.3%, -4.1%, -2.6%; 60% of the model's calls were also the ranking's.
      by year (right, excess, against): 2011 61% -4.7% -1.5%, 2012 59% -3.6% -0.6%, 2013 57% -4.3% +1.4%, 2014 62% -5.2% +0.2%, 2015 59% -2.3% -0.7%, 2016 66% -6.8% +3.0%, 2017 57% -3.4% -1.0%, 2018 64% -5.3% -0.3%, 2019 65% -7.3% +0.6%, 2020 50% +0.5% +3.3%, 2021 57% -3.4% -0.3%, 2022 56% -3.2% +0.8%, 2023 54% -0.8% -3.6%, 2024 61% -5.1% +2.2%, 2025 56% -1.6% -0.2%, 2026 54% -1.0% -1.2%
    Smaller better: the ranking's list right 54.3%, excess +2.4%, t +5.5; the model without candles right 56.7%, excess +2.2%, against the ranking -0.11%, t -0.3; own thirds +2.9%, +1.9%, +1.9%; 47% of the model's calls were also the ranking's.
      by year (right, excess, against): 2011 62% +3.4% +0.4%, 2014 64% +3.7% -3.7%, 2015 56% +2.7% +1.7%, 2016 55% +1.9% -1.5%, 2017 57% +2.0% -1.5%, 2018 65% +5.2% +1.7%, 2019 62% +4.2% +0.3%, 2020 50% -0.2% +0.1%, 2021 53% -0.1% -3.1%, 2022 58% +3.1% +2.3%, 2023 52% +0.7% -0.1%, 2024 59% +2.9% +0.8%, 2025 58% +2.2% +0.4%, 2026 54% +0.5% -1.0%
    Smaller worse: the ranking's list right 58.2%, excess -4.0%, t -7.3; the model without candles right 58.7%, excess -4.2%, against the ranking +0.20%, t +0.6; own thirds -4.9%, -4.2%, -3.2%; 64% of the model's calls were also the ranking's.
      by year (right, excess, against): 2011 58% -3.5% -5.4%, 2014 63% -5.3% -4.5%, 2015 55% -1.2% -1.1%, 2016 62% -6.8% +0.6%, 2017 62% -5.6% +1.0%, 2018 68% -6.3% +0.3%, 2019 66% -8.1% +1.1%, 2020 54% -2.2% +2.4%, 2021 53% -0.3% -2.2%, 2022 65% -6.9% +1.9%, 2023 56% -2.6% +0.3%, 2024 59% -3.8% +0.5%, 2025 58% -2.4% +0.6%, 2026 55% -2.2% +0.4%
    inputs by how much the forecast worsens without them (x 1,000,000): 60-day volatility 1040, below the 52-week high 553, 63-bar return 168, 5-bar return 120, size group 110, hammer 106, 12-1 momentum 81, traded value, 5 against 60 49, 20-day volatility 30, traded value 24, 10-bar move before 20, last upper shadow 11, last lower shadow 8, largest day in 21 bars 7, bearish engulfing 7, shooting star 0, doji 0, against the 200-bar average -1, last body -2, bullish engulfing -11, 21-bar return -16, RSI 14 -19, 6-month return -28
    years, of 16, with a candle input among the five that mattered most: bearish engulfing 2, hammer 7, shooting star 1, doji 1
  176380 rows, 156647 of them judged; 1979 took the 30% haircut. Group-months skipped (under 50 shares): Large 0, Mid 0, Small 0, Smaller 65.
  Empty inputs: last body 329, last upper shadow 329, last lower shadow 329.
  A forecast test, not a trading test: no charges, no tax. Groups are by traded value, not company value.
```
