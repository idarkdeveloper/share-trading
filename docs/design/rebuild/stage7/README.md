# Stage 7 screenshots: Strategy lab

Made by `node tools/next_check.js --stage7 --shots`. As in stages 5 and 6 the tool starts the offline sample dashboard only to serve the page files; every `/api/`
answer is served from the invented fixtures in `tests/fixtures/next/` through `page.route` (`strategy-accounts.json`, `strategy-backtest.json`,
`strategy-tools.json`, each built by the engine's own code from invented input by `tests/next_strategy_answers.py`), and the clock is fixed at 15 Dec 2026,
10:30 IST. Every name and figure is invented (`SAMPLE-A` to `SAMPLE-T`, "Sample Investor One"). `node tools/next_check.js --stage7` (no `--shots`) checks and
writes nothing. With `--shots` the tool replaces the `.jpg` files in this folder and nothing else: it refuses `STAGE7_SHOTS` paths inside the stage 1 to 6
folders, clears only `.jpg` files directly in its own folder, writes JPEG only (quality 45) and fails if the total is 7 MB or more
(`tests/test_next_shots_guard.py` proves another stage's folder is byte-identical after a run; `tests/test_next_stage7_folder.py` that this folder holds only
`.jpg` files and this README).

`strategy-<state>-<width>.jpg`, full page. 16 files, about 5.6 MB. The three to look at first: `strategy-full-1440.jpg`, `strategy-backtest-running-1440.jpg`,
`strategy-signal-1440.jpg`.

## What each picture shows

| state | what it shows | widths |
|---|---|---|
| `full` | every section filled from ONE engine world (every tool run on one server): friction gate, settings, paper accounts with their chart, the portfolio backtest and its luck check, the signal lab, the factor screen (quality overlay), the investor deals backtest | 1440, 1024, 768, 480 |
| `address` | `#strategy?h=60&acct=model`: the Prediction model account and the 60-day horizon come back from the address | 1440 |
| `all-empty` | the forward test is running but no research tool has run since the dashboard started: each result section says so and where to run it | 1440 |
| `tripped` | the friction gate reads Failed: tripped, with the checks as OK, Warning or Not applicable yet | 1440 |
| `backtest-running` | an earlier portfolio backtest is kept; a new run is going ("The result below is from the run at 09:00 IST; a new run started 09:05 IST: ..."); a failed screen shows its own failure line | 1440 |
| `old` | an older portfolio result: no index fund, no price index row, compared with NIFTYBEES alone | 1440 |
| `backtest-failed-luck` | a noisy run whose luck check the engine says is "no edge" (Failed), with a real share of resamples ending in a loss | 1440 |
| `signal` | the signal lab: horizon tabs, verdict words with a mark, odds after all tries, t-statistics; the factor screen and deals backtest empty | 1440 |
| `deals-backtest` | the deals backtest: headline table open, the per-investor and by-who tables closed, "Each deal" opened | 1440 |
| `tools-failed` | the signal lab and the deals backtest failed after earlier good runs: the failure line sits above the kept results | 1440 |
| `failing` | the state read is fine, the paper-accounts route answers 500: only that section fails, with a retry | 1440 |
| `refreshfailed` | a paper-accounts refresh failed after a good read: the earlier figures stay, marked with the time of the read | 1440 |
| `hostile` | engine text with markup in an unreadable account's error: shown as text | 1440 |

States that run in the check but have no picture: `live`, `new`, `unreadable`, `falling`, `empty`, `backtest` (could be luck), `backtest-pit`,
`backtest-novalidation`, `signal-pit`, `screen`, `screen-quality`, `deals-one`, `deals-unpriced`, `tools-running`, `first-run` (the engine just started and the first signal lab is going: the empty slot says "Running now ... Its result appears here when it finishes.").

## What the check asserts

Everything stages 5 and 6 assert (no request without a fixture, none but a same-origin GET, no "Loading..." that never ends, no "NaN", "undefined" or "null",
no sideways page scroll, a scroll cue on a table wider than its box, contrast at least 4.5:1, focus outlines, 44 px targets, no duplicate id), plus:

- Read-only: no POST of any kind, no route outside the allow-list (`/api/backtest`, `/api/screen`, `/api/factor-backtest`, `/api/signal-lab`, `/api/jobs` have no fixture on purpose), no Run, Start, Execute, Enable or Apply button, nothing in browser storage, no link but a pick that goes to the research stock drawer.
- Every section is filled from the state read: a section with no result is an empty state, never a placeholder; the gate and the accounts table never disagree about whether the forward test has started (each state pairs the state answer with the paper answer of the same files).
- Every verdict cell has its mark (a tick, a cross, dots or a dash) and a Failed word is never in the profit colour; the friction checks read OK, Warning or Not applicable yet, never Passed or Failed.
- The signal table's order is Signal, Verdict, Odds after all tries (after charges), t-statistic, spread, beat-the-index share, rank correlation; the signal table and the accounts table are not cut by an inner scroll and the screen table is not cut either, at 1440; the verdict, status and key columns are fully inside their box at 1440, 1024 and 768.
- A list of eight section buttons at the top (at least 44 px, no anchors, no address change); Enter on one moves focus to the section's heading and scrolls it to the top.
- The t-statistic bars, the per-investor and by-who tables, "Each deal", the friction rebalances table and the luck check's detail blocks are closed by default with a one-line summary.
- The failing state's retry asks only for the paper accounts; with no account started the accounts table has only Account, Status and About.
- The stage 7 run names the state and width when a flow cannot continue (a missing control) instead of stopping on a bare timeout; Loading… anywhere on the page fails it.
- Dates and times come from the page's clock, and a time label made with no clock fails the Node harnesses (`Format.requireClock`: only an explicit `null` means "no clock: the full date"). `tests/test_next_date_independence.py` runs every Node harness with the real date moved to 2031; `tests/test_next_clock_guard.py` scans the page files and rejects a `Format.ist` call with one argument, `new Date()`, `Date()`, `Date.now()` and `.format()` with no argument outside the lines that hand a page its clock. Together they show that no label reads the real clock; they do not prove that every call site passes the clock the page owns (a call that passes the wrong number is not caught).

## Not built in this stage, and why

- **Run buttons for the four research tools** (portfolio backtest, signal lab, factor screen, deals backtest): the owner decided on 2026-12-16 that the Strategy lab is read-only now and that the buttons are a separate step to build before stage 10. The four research POST routes and `/api/jobs` are not called; the POST allow-list stays six paths.
- **The leakage test, the sealed holdout and the overfitting check:** they run only from the server's command line and no route serves them; the page says so.
- **The deals histogram after charges, the "What this means" paragraphs, the paper accounts' return-since-start chart:** today's page works them out in the browser; the frontend rules forbid that and the engine does not supply them.
- **The Monte Carlo fan:** the engine does serve it (`monte_carlo.fan`: per month the 5, 25, 50, 75 and 95 percent growth of 1, and `actual`), so it needs no engine change; it is not drawn yet (the chart component draws one line and one comparison line, not five bands). The loss-limit share would need an engine change: the result carries the drawdown histogram but not the share.
- **Export JSON and Open in Screener:** left out. The audit listed them as candidates to drop; it is the plan's owner decision 3, and the Screener page (stage 8) has the factor-screen preset.
- **The reasons screen rows were excluded:** the engine drops them from the result.
- **Which horizon the by-who table uses:** the engine counts it at `horizons[-1]` of the request and does not send the request's order, so the page says "at the run's last horizon" and names the days only when the run had one horizon.

## Not built, no step named yet

- **The Monte Carlo fan chart:** the engine supplies `monte_carlo.fan`; drawing it needs a chart component with several bands (the chart panel draws one line and one comparison line). The loss-limit share would need an engine change.
- **Run buttons for the four research tools** have a step (before stage 10); they are listed above.

## The owner's decisions built in

- The Strategy lab is **read-only** for now (above).
- Friction checks are shown as OK, Warning and Not applicable yet, not as research verdicts (2026-12-16).
- Results live only in the dashboard's memory and vanish when the engine restarts; the empty states say so, and say which market the screen and the deals backtest were cleared for (the signal lab and the portfolio backtest survive a market switch).
