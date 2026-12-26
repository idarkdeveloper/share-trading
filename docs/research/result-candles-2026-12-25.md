# Result: the candle pattern test (run once, 26 Dec 2026)

Plan: `preregistered-candles-2026-12-25.md`. Run once, on the laptop that holds the outlook test's data, with
`python -m trading_agent.research_candles <data folder>` on master at b9b2031. Nothing in the code, the rules or any
number was changed. The command wrote nothing to the error stream and ended with exit status 0. The output below is
complete and word for word.

## Output, verbatim

```
5055 daily files, 2006-07-03 to 2026-12-24
3811 symbols, 7699018 bars, 9 dividends skipped
  read up to 2008-07
  read up to 2010-07
  read up to 2012-07
  read up to 2014-07
  read up to 2016-07
  read up to 2018-07
  read up to 2020-07
  read up to 2022-07
  read up to 2024-07
  read up to 2026-07
DATA GATE (pre-registered; checked before any measure is shown):
  [ok] daily files in every year 2007-2025 >= 235 (thinnest 2009: 242)
  [ok] split and bonus ratios read >= 98% (99.0%)
  [ok] good bars among the top 500 >= 99.5% (100.00%)
  [ok] signals with 20 comparison shares >= 90% (100.0%)
THE CANDLE PATTERN TEST, run once (docs/research/preregistered-candles-2026-12-25.md): signals 2007-10 to 2026-12. Each is judged from the next open to the close 5 sessions after the pattern, against 20 similar shares without one.
  pattern                          expected  signals  months    right   avg excess      t   thirds (first, middle, last)      verdict
  bullish engulfing after a fall   better      41909     231   48.9%       -0.08%   -2.4   -0.02%, -0.09%, -0.12%            not real
  hammer after a fall              better      15386     231   51.5%       +0.08%   +1.5   +0.07%, +0.10%, +0.07%            not real
  doji after a fall                better     131790     231   49.9%       -0.00%   -0.1   +0.02%, +0.01%, -0.04%            not real
  bearish engulfing after a rise   worse       81896     231   50.2%       -0.04%   -1.6   -0.14%, -0.02%, +0.05%            not real
  shooting star after a rise       worse       28296     231   50.9%       -0.07%   -1.8   -0.05%, -0.20%, +0.05%            not real
  doji after a rise                worse      135171     231   49.6%       +0.06%   +3.3   +0.06%, +0.06%, +0.06%            not real
  Cost of one buy and one sell of Rs 25,000: 0.805%. No tax.
  Information only, never a verdict:
    bullish engulfing after a fall: 46.8% rose at all; against all shares in the group -0.05%; after 1 right 49.9%, excess +0.00%, t +0.2; after 20 right 49.6%, excess -0.06%, t -0.8
      by size: Large right 47.9% of 8260, excess -0.08%, t -1.2; Mid right 49.1% of 12453, excess -0.07%, t -1.3; Small right 49.1% of 21196, excess -0.06%, t -1.4
      by year: 2007 -0.2%, 2008 +0.3%, 2009 -0.4%, 2010 -0.2%, 2011 -0.1%, 2012 +0.1%, 2013 +0.1%, 2014 -0.0%, 2015 -0.2%, 2016 -0.1%, 2017 -0.1%, 2018 -0.3%, 2019 +0.2%, 2020 -0.1%, 2021 -0.2%, 2022 -0.1%, 2023 -0.2%, 2024 -0.2%, 2025 -0.0%, 2026 -0.0%
    hammer after a fall: 48.1% rose at all; against all shares in the group +0.10%; after 1 right 52.7%, excess +0.09%, t +3.9; after 20 right 50.9%, excess -0.09%, t -0.8
      by size: Large right 52.5% of 2979, excess +0.19%, t +2.0; Mid right 50.6% of 4513, excess +0.03%, t +0.4; Small right 51.7% of 7894, excess +0.14%, t +1.9
      by year: 2007 -0.2%, 2008 +0.1%, 2009 -0.3%, 2010 +0.6%, 2011 +0.4%, 2012 -0.2%, 2013 -0.1%, 2014 +0.1%, 2015 -0.2%, 2016 +0.3%, 2017 +0.2%, 2018 -0.1%, 2019 +0.3%, 2020 -0.0%, 2021 +0.3%, 2022 +0.2%, 2023 -0.1%, 2024 +0.2%, 2025 -0.0%, 2026 +0.1%
    doji after a fall: 47.4% rose at all; against all shares in the group +0.01%; after 1 right 50.6%, excess +0.03%, t +3.5; after 20 right 49.6%, excess -0.10%, t -2.4
      by size: Large right 49.4% of 23691, excess -0.09%, t -2.5; Mid right 50.0% of 38639, excess -0.00%, t -0.1; Small right 50.1% of 69460, excess +0.03%, t +1.0
      by year: 2007 +0.0%, 2008 +0.0%, 2009 +0.0%, 2010 +0.0%, 2011 +0.0%, 2012 +0.1%, 2013 -0.1%, 2014 +0.1%, 2015 -0.0%, 2016 -0.0%, 2017 +0.2%, 2018 -0.0%, 2019 -0.2%, 2020 +0.2%, 2021 -0.1%, 2022 -0.0%, 2023 -0.1%, 2024 +0.0%, 2025 -0.0%, 2026 -0.1%
    bearish engulfing after a rise: 47.3% rose at all; against all shares in the group +0.03%; after 1 right 51.2%, excess -0.11%, t -8.5; after 20 right 50.2%, excess +0.00%, t +0.1
      by size: Large right 50.1% of 16893, excess -0.05%, t -1.3; Mid right 49.9% of 25580, excess -0.01%, t -0.3; Small right 50.3% of 39423, excess -0.06%, t -1.7
      by year: 2007 -0.1%, 2008 -0.3%, 2009 -0.1%, 2010 -0.2%, 2011 -0.1%, 2012 -0.1%, 2013 -0.0%, 2014 -0.1%, 2015 -0.1%, 2016 -0.1%, 2017 -0.0%, 2018 -0.0%, 2019 +0.1%, 2020 -0.0%, 2021 +0.0%, 2022 +0.1%, 2023 -0.1%, 2024 +0.0%, 2025 +0.1%, 2026 +0.2%
    shooting star after a rise: 46.4% rose at all; against all shares in the group +0.00%; after 1 right 51.9%, excess -0.08%, t -4.7; after 20 right 50.4%, excess +0.04%, t +0.5
      by size: Large right 49.3% of 3606, excess +0.01%, t +0.1; Mid right 50.4% of 7462, excess -0.09%, t -1.3; Small right 51.4% of 17228, excess -0.07%, t -1.5
      by year: 2007 +0.1%, 2008 -0.3%, 2009 +0.3%, 2010 +0.1%, 2011 -0.3%, 2012 -0.1%, 2013 -0.0%, 2014 -0.3%, 2015 -0.0%, 2016 -0.1%, 2017 -0.1%, 2018 -0.4%, 2019 -0.1%, 2020 -0.2%, 2021 -0.2%, 2022 +0.1%, 2023 -0.1%, 2024 +0.2%, 2025 -0.1%, 2026 +0.4%
    doji after a rise: 47.8% rose at all; against all shares in the group +0.10%; after 1 right 49.8%, excess +0.01%, t +1.5; after 20 right 49.7%, excess +0.09%, t +2.3
      by size: Large right 49.6% of 26009, excess +0.03%, t +0.5; Mid right 49.7% of 40920, excess +0.08%, t +2.3; Small right 49.6% of 68242, excess +0.06%, t +2.3
      by year: 2007 -0.0%, 2008 +0.3%, 2009 +0.0%, 2010 +0.0%, 2011 +0.0%, 2012 -0.1%, 2013 +0.1%, 2014 +0.0%, 2015 +0.1%, 2016 +0.0%, 2017 -0.0%, 2018 -0.0%, 2019 +0.1%, 2020 +0.1%, 2021 +0.2%, 2022 -0.0%, 2023 +0.1%, 2024 -0.0%, 2025 +0.0%, 2026 -0.1%
  434448 signals counted; left out: 816 that could not be traded the next day, 0 without 20 comparison shares. 300 took the 30% haircut. 0 broken bars dropped.
```
