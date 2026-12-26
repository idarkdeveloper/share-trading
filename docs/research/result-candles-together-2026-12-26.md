# Result: candle signals together (run once, 26 Dec 2026)

Plan: `preregistered-candles-together-2026-12-26.md`. Run once, on the laptop that holds the outlook test's data, with
`python -m trading_agent.research_candles_together <data folder>` on master at c478bc8. Nothing in the code, the rules
or any number was changed. The command wrote nothing to the error stream and ended with exit status 0. The output
below is complete and word for word.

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
CANDLE SIGNALS TOGETHER, run once (docs/research/preregistered-candles-together-2026-12-26.md): signals 2007-10 to 2026-12. Each is judged from the next open to the close 5 sessions after the pattern, against 20 similar shares that made the same moves.
  pattern                 expected  signals  months    right   avg excess      t   thirds (first, middle, last)      verdict
  two bullish signals     better      33010     231   50.1%       +0.01%   +0.5   +0.04%, -0.02%, +0.02%            not a candidate
  three bullish signals   better       2281     113   49.6%       -0.16%   -1.3   +0.19%, -0.43%, -0.25%            too few to say
  two bearish signals     worse       57258     231   50.3%       -0.03%   -1.4   -0.03%, -0.09%, +0.03%            not a candidate
  three bearish signals   worse        7266     218   50.7%       +0.09%   +1.2   +0.09%, +0.04%, +0.14%            not a candidate
  morning star            better       9173     229   47.9%       -0.17%   -2.7   -0.23%, -0.16%, -0.12%            not a candidate
  three white soldiers    better        361       1   47.6%       +0.06%    n/a                                     too few to say
  evening star            worse        7309     220   50.6%       -0.13%   -1.7   -0.29%, -0.02%, -0.07%            not a candidate
  three black crows       worse        4076     177   50.0%       -0.09%   -1.0   -0.00%, +0.00%, -0.26%            not a candidate
  Cost of one buy and one sell of Rs 25,000: 0.805%. No tax. These years were used before: a candidate must pass again on sessions after 24 Dec 2026.
  Information only, never a verdict:
    two bullish signals: 46.9% rose at all; against all shares in the group +0.01%; after 1 right 51.1%, excess +0.04%, t +3.1; after 20 right 50.2%, excess +0.05%, t +0.7
      by size: Large right 50.2% of 6282, excess +0.04%, t +0.7; Mid right 50.4% of 9661, excess +0.05%, t +1.0; Small right 49.9% of 17067, excess -0.02%, t -0.4
      by year: 2007 -0.3%, 2008 +0.3%, 2009 +0.0%, 2010 +0.2%, 2011 +0.0%, 2012 -0.0%, 2013 -0.1%, 2014 +0.1%, 2015 -0.3%, 2016 +0.1%, 2017 +0.1%, 2018 -0.1%, 2019 +0.1%, 2020 +0.0%, 2021 -0.2%, 2022 -0.1%, 2023 +0.1%, 2024 +0.1%, 2025 -0.0%, 2026 +0.1%
    three bullish signals: 45.9% rose at all; against all shares in the group -0.16%; after 1 right 52.6%, excess +0.11%, t +2.0; after 20 right 49.9%, excess -0.64%, t -2.8
      by size: Large right 46.9% of 388, excess +0.00%, t n/a; Mid right 47.4% of 624, excess +0.25%, t n/a; Small right 51.5% of 1269, excess -0.01%, t -0.1
      by year: 2007 -0.9%, 2008 +0.4%, 2009 +0.6%, 2010 +0.2%, 2011 -0.3%, 2012 +0.7%, 2013 -0.1%, 2014 -1.8%, 2015 +0.2%, 2016 -0.0%, 2017 +0.2%, 2018 -0.2%, 2019 -0.6%, 2020 -3.7%, 2021 -0.6%, 2022 +0.1%, 2023 -0.3%, 2024 -0.0%, 2025 +0.0%, 2026 -0.6%
    two bearish signals: 48.0% rose at all; against all shares in the group +0.07%; after 1 right 50.7%, excess -0.05%, t -3.7; after 20 right 50.3%, excess +0.01%, t +0.2
      by size: Large right 50.3% of 10331, excess +0.01%, t +0.3; Mid right 50.1% of 17282, excess -0.07%, t -1.9; Small right 50.4% of 29645, excess -0.02%, t -0.6
      by year: 2007 +0.1%, 2008 -0.1%, 2009 +0.0%, 2010 -0.0%, 2011 -0.1%, 2012 -0.1%, 2013 -0.0%, 2014 -0.1%, 2015 -0.1%, 2016 -0.1%, 2017 -0.0%, 2018 -0.2%, 2019 -0.1%, 2020 -0.0%, 2021 +0.0%, 2022 +0.1%, 2023 +0.0%, 2024 -0.1%, 2025 +0.1%, 2026 +0.1%
    three bearish signals: 47.8% rose at all; against all shares in the group +0.20%; after 1 right 51.0%, excess -0.03%, t -1.3; after 20 right 50.8%, excess +0.02%, t +0.1
      by size: Large right 51.6% of 895, excess +0.81%, t +3.3; Mid right 48.9% of 1957, excess +0.08%, t +0.5; Small right 51.3% of 4414, excess -0.00%, t -0.0
      by year: 2007 +0.8%, 2008 +0.3%, 2009 -0.5%, 2010 -0.1%, 2011 +0.3%, 2012 +0.1%, 2013 +0.2%, 2014 +0.0%, 2015 +0.3%, 2016 -0.2%, 2017 +0.3%, 2018 +0.0%, 2019 -0.4%, 2020 -0.1%, 2021 +0.4%, 2022 +0.1%, 2023 +0.2%, 2024 -0.1%, 2025 +0.1%, 2026 +0.5%
    morning star: 49.0% rose at all; against all shares in the group -0.15%; after 1 right 47.1%, excess -0.08%, t -2.5; after 20 right 47.6%, excess -0.44%, t -3.2
      by size: Large right 47.5% of 2197, excess -0.39%, t -2.4; Mid right 47.6% of 2861, excess -0.06%, t -0.5; Small right 48.3% of 4115, excess -0.16%, t -1.5
      by year: 2007 -1.1%, 2008 -0.6%, 2009 -0.5%, 2010 +0.1%, 2011 +0.1%, 2012 -0.3%, 2013 -0.1%, 2014 +0.1%, 2015 -0.1%, 2016 -0.3%, 2017 -0.0%, 2018 -0.3%, 2019 -0.6%, 2020 -0.1%, 2021 -0.6%, 2022 +0.2%, 2023 +0.1%, 2024 -0.1%, 2025 +0.0%, 2026 -0.2%
    three white soldiers: 48.2% rose at all; against all shares in the group -0.37%; after 1 right 57.1%, excess +0.52%, t n/a; after 20 right 52.1%, excess +0.47%, t n/a
      by size: Large right 40.6% of 96, excess +0.00%, t n/a; Mid right 51.4% of 105, excess +0.00%, t n/a; Small right 49.4% of 160, excess +0.00%, t n/a
      by year: 2013 +0.1%
    evening star: 47.8% rose at all; against all shares in the group +0.00%; after 1 right 50.0%, excess -0.05%, t -1.8; after 20 right 49.9%, excess +0.10%, t +0.8
      by size: Large right 51.7% of 2002, excess -0.18%, t -1.3; Mid right 51.0% of 2306, excess -0.13%, t -1.0; Small right 49.6% of 3001, excess +0.12%, t +0.9
      by year: 2007 -0.2%, 2008 -0.3%, 2009 -1.0%, 2010 +0.1%, 2011 -0.5%, 2012 -0.1%, 2013 -0.1%, 2014 -0.5%, 2015 +0.1%, 2016 +0.3%, 2017 -0.3%, 2018 -0.3%, 2019 +0.1%, 2020 +0.7%, 2021 -0.5%, 2022 -0.2%, 2023 +0.3%, 2024 +0.1%, 2025 +0.2%, 2026 -0.4%
    three black crows: 46.6% rose at all; against all shares in the group -0.04%; after 1 right 52.3%, excess -0.08%, t -1.7; after 20 right 50.7%, excess -0.03%, t -0.2
      by size: Large right 49.5% of 664, excess +0.10%, t +0.1; Mid right 50.0% of 1157, excess -0.21%, t -0.8; Small right 50.0% of 2255, excess -0.17%, t -1.2
      by year: 2007 -0.3%, 2008 -0.6%, 2009 +0.2%, 2010 -0.1%, 2011 +0.5%, 2012 -0.4%, 2013 +0.5%, 2014 +0.3%, 2015 -0.7%, 2016 -0.2%, 2017 +0.5%, 2018 +0.1%, 2019 +0.5%, 2020 -0.4%, 2021 -0.1%, 2022 -0.6%, 2023 -0.2%, 2024 -0.5%, 2025 +0.1%, 2026 -0.1%
  120734 signals counted; left out: 61958 repeats, 163 that could not be traded the next day, 0 without 20 comparison shares. 91 took the 30% haircut. 0 broken bars dropped.
```
