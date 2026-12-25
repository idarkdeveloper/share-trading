# Result: the 3-month outlook test, Oct 2007 – Sep 2026 (run once, 25 Dec 2026)

Plan: `preregistered-outlook-2026-12-25.md` (commit f9e6246), committed before the data was downloaded. The data gate
passed first; the measures were run once and are spent. Data: 5,055 NSE daily files (3 Jul 2006 – 24 Dec 2026),
3,811 symbols, 7.7 million bars, 9 dividends skipped.

## Output, verbatim

```
DATA GATE (pre-registered; checked before any measure is computed):
  [ok] daily files in every year 2007-2025 >= 235 (thinnest 2009: 242)
  [ok] split and bonus ratios read >= 98% (99.0%)
  [ok] Large, Mid and Small with >= 50 ranked shares in >= 95% of months (Large 100%, Mid 100%, Small 100%)
THE 3-MONTH OUTLOOK TEST, run once (docs/research/preregistered-outlook-2026-12-25.md): 228 month starts, 2007-10-01 to 2026-09-01, 3397 shares seen. Each call is judged 63 sessions later against the middle share of its group.
  group    side    calls    right   avg excess      t   thirds (first, middle, last)      verdict
  Large    better   4404   51.7%       +0.2%   +0.3   -1.0%, +0.7%, +1.0%              fail
  Large    worse    4404   55.0%       -1.2%   -1.2   +0.4%, -3.8%, -0.3%              fail
  Mid      better   6518   54.1%       +1.7%   +2.2   +0.7%, +2.9%, +1.5%              PASS
  Mid      worse    6518   57.7%       -2.3%   -2.7   -3.0%, -3.1%, -0.8%              PASS
  Small    better  10812   55.0%       +1.9%   +2.5   +1.4%, +2.7%, +1.5%              PASS
  Small    worse   10812   58.3%       -3.1%   -4.6   -2.8%, -4.4%, -2.2%              PASS
  Smaller  better  13194   54.4%       +2.3%   +5.7   +3.2%, +2.4%, +1.4%              PASS
  Smaller  worse   13194   58.4%       -4.1%   -7.9   -5.9%, -3.7%, -2.8%              PASS
  Information only, never a verdict:
    Large: 228 months, 99 shares a month; 54% of 'better' calls rose, 53% of 'worse' calls fell; with the trend filter: better right 52.5% of 4114, worse right 54.3% of 3383; 55 share-months stopped trading (30% haircut).
      better minus worse by year: 2007 +6%, 2008 -2%, 2009 -27%, 2010 +8%, 2011 +7%, 2012 +1%, 2013 +3%, 2014 -3%, 2015 +9%, 2016 -2%, 2017 +2%, 2018 +9%, 2019 +14%, 2020 -7%, 2021 +5%, 2022 -1%, 2023 +7%, 2024 +4%, 2025 -0%, 2026 -1%
    Mid: 228 months, 145 shares a month; 56% of 'better' calls rose, 54% of 'worse' calls fell; with the trend filter: better right 54.9% of 5941, worse right 56.2% of 4957; 130 share-months stopped trading (30% haircut).
      better minus worse by year: 2007 +11%, 2008 +3%, 2009 -18%, 2010 +7%, 2011 +11%, 2012 +8%, 2013 +9%, 2014 +4%, 2015 +7%, 2016 -1%, 2017 +9%, 2018 +6%, 2019 +11%, 2020 -1%, 2021 +8%, 2022 +3%, 2023 +5%, 2024 -0%, 2025 +1%, 2026 +3%
    Small: 228 months, 239 shares a month; 56% of 'better' calls rose, 56% of 'worse' calls fell; with the trend filter: better right 55.9% of 9660, worse right 57.6% of 8223; 481 share-months stopped trading (30% haircut).
      better minus worse by year: 2007 +7%, 2008 +4%, 2009 -16%, 2010 +9%, 2011 +12%, 2012 +9%, 2013 +7%, 2014 +7%, 2015 +6%, 2016 +4%, 2017 +9%, 2018 +9%, 2019 +11%, 2020 -6%, 2021 +6%, 2022 +3%, 2023 +9%, 2024 +3%, 2025 +2%, 2026 +6%
    Smaller: 163 months, 407 shares a month; 53% of 'better' calls rose, 56% of 'worse' calls fell; with the trend filter: better right 54.9% of 11301, worse right 58.9% of 9780; 1313 share-months stopped trading (30% haircut).
      better minus worse by year: 2010 +7%, 2011 +12%, 2014 +17%, 2015 +3%, 2016 +10%, 2017 +8%, 2018 +10%, 2019 +11%, 2020 -1%, 2021 +5%, 2022 +6%, 2023 +3%, 2024 +6%, 2025 +4%, 2026 +3%
  Split-like one-day moves with no record, among ranked shares: 71.
  A forecast test, not a trading test: no charges, no tax. Groups are by traded value, not company value.
```

## Reading

- **Six of eight verdicts passed. Both Large verdicts failed.**
- **Large (the 100 most traded): no reliable forecast.** The "better" list was right 51.7% of the time, a coin toss,
  and went the wrong way in the first third of the years. The "worse" list was right 55.0% of the time but its
  average was not steady enough (t −1.2) and one third went the wrong way. Under the plan the app says "no reliable
  forecast" for this group and the idea is not retried.
- **Mid, Small and Smaller: both sides passed.** A "better" call beat the middle share of its group 54–55 times in
  100; a "worse" call lagged it 58 times in 100. That is an edge, and a small one: about 45 of every 100 "better" calls
  were wrong.
- **The "worse" list is the stronger half** in every group (57.7–58.4% against 54.1–55.0%). For a delivery investor it
  is a warning list for shares already held, not something to trade.
- **"Better" does not mean "will rise".** Only 53–56% of "better" calls rose at all over the 63 sessions. The test is
  about doing better than similar shares, not about going up.
- **It fails badly in sharp rebounds.** In 2009 the ranking was upside down in every group it covers (better minus
  worse −16% to −27%), and again in 2020 (−1% to −7%): after a crash the most beaten-down shares bounce hardest. The
  app must say so whenever the market has just fallen hard.
- **The edge has shrunk.** In Mid and Smaller the last third of the years is the weakest (Mid worse −0.8% against −3%
  before; Smaller better +1.4% against +3.2%). It still has the right sign in every third.
- **Smaller covers 163 of the 228 months**: before 2010 and in 2012–2013 too few shares outside the top 500 traded
  ₹1 crore a day.
- **Data caution:** 71 split-like one-day moves among ranked shares have no split or bonus record (the India test had
  14 real ones in 8½ years). Against about 200,000 share-months they cannot move a hit rate, but they were not
  classified one by one here.

## What follows

- The app may show a "likely better" and a "likely worse" list for **Mid, Small and Smaller**, each with its measured
  hit rate and the words that many single calls will be wrong; **Large** shows "no reliable forecast".
- The groups are by traded value, not company value, and the app must say so.
- This was a forecast test with no charges or tax. It says nothing about what a portfolio built on the lists would
  earn. Nothing here changes the live rules, the forward test or any order check.
