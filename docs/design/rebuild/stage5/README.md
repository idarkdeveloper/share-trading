# Stage 5 screenshots: Overview and Portfolio

Made by `node tools/next_check.js --stage5 --shots`. The tool starts the offline sample dashboard only to serve the page files; every
`/api/` answer the two pages (and the shell) ask for is served from the invented fixtures in `tests/fixtures/next/` through `page.route`,
and the clock is fixed at 15 Dec 2026, 10:30 IST (when the fixtures were made). The run fails on a request that has no fixture, on any
request that is not a same-origin GET, and on the other conditions listed at the top of the "Stage 5" block in `tools/next_check.js`.
Every figure, symbol and name in the pictures is invented (`SAMPLE-A`, `Sample Company A`, round numbers). Running the tool again overwrites them.
`node tools/next_check.js --stage5` (no `--shots`) checks and writes nothing.

`<page>-<state>-<width>.jpg`, JPEG quality 70, full page.

| state | what it shows | widths |
|---|---|---|
| `live` | Groww read just now; dry-run mode badge; one offer waiting | 1440, 1024, 768 |
| `saved` | Groww closed for the day (clock 08:30 IST, header "NSE closed"): the saved copy, 3 trading days old, value history ending at the copy's value; stop-loss status and day change not shown; allocation marked Stale | 1440, 1024, 768 |
| `notlinked` | Groww not linked: one plain reason per section, no figure of 0 | 1440, 1024, 768 |
| `cooldown` | Groww refused the login: the saved copy and the wait | 1440 |
| `error` (Overview) | Groww linked but refused the login and no copy is saved: every tile says "Could not read Groww", never "No holdings" | 1440 |
| `analysis-not-loaded` (Portfolio) | the engine's "Your portfolio has not loaded yet." in the Allocation | 1440 |
| `news-failing` (Portfolio) | the news route answers 429: only that section shows "Could not load this" with a retry | 1440 |
| `doubted-stop` (Portfolio) | one GTT covers half the shares, another has a GTT problem: both read "Not known", never "Protected" | 1440 |

That is 24 files: 18 for live, saved and not linked at three widths on two pages, and 6 more at 1440. The two to look at first are
`overview-live-1440.jpg` and `portfolio-live-1440.jpg`.

## The one change outside the plan's folders

`.gitignore` gained the line `!trading_agent/ui/next/state/`. The repository ignores every folder named `state` (the engine's runtime state
directory), which also hid the shell's `trading_agent/ui/next/state/` source folder (`loader.js`, `last-visit.js`), so those two files could not be
committed. The exception un-ignores that one source folder and nothing else.
