# Rebuild Stage 9c: the Run Buttons of the Four Research Tools

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: built 2026-12-24 (PR #120), not approved: the owner has not looked yet. Planned the same day, after stage 9b was built and merged (PR #112). The calls below (R1 to R12) are mine; the owner can change any of them. No decision is open.

**Goal:** the owner can start the four research tools from the Strategy lab of the new shell (`/next#strategy`). Today the page only shows their results, and a run is started from the old dashboard, which stage 10 removes. The owner asked for this as a separate step before stage 10 (2026-12-16, roadmap row 7).

| Tool | Section of the page | Address | What the owner chooses |
|---|---|---|---|
| Factor screen | Factor screen | `/api/screen` | Index list, how many stocks (5 to 100), add quality, add value |
| Portfolio backtest and its luck checks | Portfolio backtest | `/api/factor-backtest` | Index list, years (2, 4, 5, 9), how many to hold (3 to 50) |
| Signal lab | Signal lab | `/api/signal-lab` | Index list, years (3, 5, 9) |
| Investor deals backtest | Investor deals backtest | `/api/backtest` | Investor (all followed, one followed, or another name), days back (30 to 1500), horizons, cost for a buy and a sale |

**What a run can and cannot do.** It reads public prices and lists, writes price caches and replaces the last result of that tool. It places no order, changes no setting and does not touch Groww or the practice account. A tool still runs while trading is stopped, as today.

**Architecture, tech stack, task checks, house style:** as stage 9b. Services are the only files naming engine routes; pure models; pages draw; IIFE modules on `window.IDEV`; no build step; strict CSP; colours only from `styles/tokens.css`; dark theme only; no `new Date()`; nothing kept in the browser; engine text escaped and shown as given; no `.py` change under `trading_agent`; no test sets a broker to the Groww name; invented names in every fixture and picture. Merging is only on the owner's "Merge it".

## Facts from the code (read at master dd75902; nothing was run)

1. The four routes are in `ui.py` `_post` (about lines 3634 to 3668). Each answers 202 with the job: `{id, kind, started_at, finished_at, ok, message, result}`. The work runs in a thread, so the answer comes at once.
2. **A refusal is also a 202.** When the tool cannot start, the answer has `ok: false` and the reason in `message`. A page that looks only at the status would say "started" when nothing did.
3. One run of each kind at a time, at most three tools together, and none while a replay is being created or stepped (`_refusal`). The other way round too: creating or stepping a replay is refused while a tool runs.
4. `running_jobs` in `/api/state` gives each running job's id, kind, start and progress line; `jobs` gives the last five jobs. The Strategy lab already turns these into "Running now" and "The last run failed" (`strategy-model.js` `jobLine`).
5. The result is stored before the job leaves `running_jobs`, and `/api/state` reads "busy" before the results, so an answer that no longer lists the job already carries its result.
6. Results live in the dashboard's memory only. A restart or `/update` loses them and any run in progress, and job numbers start again at 1.
7. The engine checks years, top and horizons for the portfolio backtest and the signal lab. It does **not** limit days, horizons or cost for the investor deals backtest, nor `top` for the screen. The limits in the table are those of today's forms.
8. The portfolio backtest and the signal lab work for the Indian market only and say so in a refusal. Changing the market clears the screen and the deals result.
9. None of the four is in `HALT_REFUSED_POSTS`.
10. Today's page takes the portfolio backtest's list from the factor screen's picker. Nothing on the button says so.

## Calls made in this plan

- **R1. A seventh frozen list.** `api-client.js` gets `TOOL_POSTS`, the four exact addresses, and `toolPost()`. The other six lists do not change. It is sent to the Live address only: nothing puts the practice prefix in front of it. Only the strategy service uses it.
- **R2. The body is built from checked values,** never passed on from the page. Each tool has its exact fields and limits, and anything else is refused before it is sent, with `notSent: true`.
- **R3. One confirmation per run.** It names the tool and the choices, says the run can take several minutes, reads outside price sources, replaces the last result (with that result's time) and holds back a replay step until it ends. No typed word: nothing here moves money.
- **R4. The choices sit in a closed fold, "Run again" (or "Run it" when there is no result),** under each section's heading, so results stay first on the page. The button is inside the fold.
- **R5. The portfolio backtest has its own index list,** beside its button (fact 10).
- **R6. Horizons.** The signal lab sends 5, 20 and 60, as today. The deals backtest offers a text field for up to five whole numbers of days from 1 to 250.
- **R7. While a tool runs its button is off** and says "Running". The engine's own refusal is shown word for word if another window started it first.
- **R8. No automatic second try.** If no answer comes, the page says it does not know whether the run started and reads the state again. The button stays off until that read has answered.
- **R9. Progress every 10 seconds** while one of the four runs and the tab is visible, through the shell's shared read of the state; otherwise every 60 seconds as now.
- **R10. The end is said once,** by a toast and the section's own line, for runs started on this page. A run is known by its number and its start time together (fact 6). A run that vanished with a restart reads "The dashboard restarted, so this run was lost."
- **R11. The choices last while the page is open.** They are not kept in the browser or in the address. They start from today's defaults: NIFTY200 and 20 for the screen; NIFTY200, 5 years and 20 for the portfolio backtest; NIFTY50 and 5 years for the signal lab; all followed, 365 days, 5/20/60 and 50 bps for the deals.
- **R12. The page never proposes a run or a better setting.** Trying many settings until one looks good is how luck gets mistaken for skill, so the confirmation of the portfolio backtest says: "Each extra try makes a lucky result more likely."

## Tasks

### Task 1: the sending list and the engine boundary
Files: `services/api-client.js`; `tests/test_next_strategy_sends_safety.py` (new); the client harness.
- [x] Failing tests first: `toolPost()` sends to the four exact addresses and refuses every near miss (slash, query, case, encoding, practice prefix, every address of the other six lists). The other methods refuse the four.
- [x] Run the real server handler on an armed test rig (as `test_next_research_sends_safety.py` does): each start reaches no broker, order, approval, setting or kill switch, and changes neither the state file nor the practice account. No network: the tools' price and list reads are stand-ins.
- [x] Prove fact 2 (refused with 202), fact 3 (same kind, a fourth tool, a replay step) and fact 9 (allowed while stopped).

### Task 2: the service
Files: `services/strategy-service.js`; its harness.
- [x] `runScreen`, `runFactorBacktest`, `runSignalLab`, `runDeals`: exact fields, whole numbers, the limits above, the six index lists by name; an investor name of 1 to 80 characters once trimmed.
- [x] One result shape: `{started: true, id, startedAt}` or `{started: false, message}`; an answer that fits neither counts as not known.
- [x] Correct the file's opening comment, which says the page only reads.

### Task 3: the model
Files: `pages/strategy-run-model.js` (new); a harness.
- [x] Fields, defaults and messages for each tool; the words of each confirmation; the button's state from `running_jobs`.
- [x] Follow a started run by number and start time: running, done, failed, lost in a restart, or dropped from the list of five while its result is there.
- [x] The followed investors come from the state. An empty list leaves "another name" only.

### Task 4: the page
Files: `pages/strategy-run.js` (new), `pages/strategy.js`, `pages/strategy-results.js`, `styles/strategy.css`, `index.html` of the shell.
- [x] The four folds, labels on every field, 44 px targets, errors beside the field, focus kept through a repaint, typed values kept while results refresh.
- [x] The confirmation, one request per press, the refusal in the engine's words, "not known" (R8), the toast at the end (R10).
- [x] The 10-second read starts and stops as R9 says, stops when the page is left, and never runs twice.
- [x] The lead line now reads: "Research results, not recommendations and not orders. A run here only reads prices and replaces a result."

### Task 5: words that send the owner to the old dashboard
These must be right before stage 10 removes it.
- [x] Strategy lab: the empty results and "To run it again, use the Research tab on the current dashboard" now point to the fold; "Not on this page yet" goes if nothing uses it.
- [x] Settings already has its page in the new shell. Check each of these and point it there: the Strategy lab's settings note, `approvals-model.js` (budget, per-order limit, switching real orders on), `portfolio-model.js` (stop-losses at Groww).
- [x] Check whether `research-model.js` (dismiss and restore) and `replay.js` still show their "current dashboard" lines. Remove what no longer applies.
- [x] A test lists every "current dashboard" left in the shell's files, with its reason. Only the words change; a baseline that holds one of them is updated by name.

### Task 6: browser check, pictures, roadmap
Files: `tools/next_check.js` (`--stage9c`), `docs/design/rebuild/stage9c/`, the folder and shots tests, the roadmap.
- [x] At 1440, 1024, 768 and 390 px: each fold open, a field error, the confirmation, running, refused, not known, failed, done, and stopped trading.
- [x] Opening the page, opening a fold, changing a field and Cancel send nothing. A confirmed press sends exactly one POST with the exact body. Every other address fails the run.
- [x] The older modes run again, `--stage7` first: its "GET only" rule still holds because it presses no Run button.
- [x] README with "Known limits". The roadmap says "Built, not approved" until the owner has looked.

## What this stage does not do

- No new tool, and no engine change. The missing limits of fact 7 stay in the page and the service.
- No leakage test, sealed holdout, overfitting check or trial log. They run from the command line only and need a new server route.
- No run from the phone app.
- No run on a timer, and none started by the page itself.
- `research-batch4` stays off the server, and the friction gate is left as it is.

## Not verified

- How long each tool takes on the owner's server. The engine's notes say seconds to several minutes.
- Real Yahoo, NSE or press-release answers: every check uses stand-ins.
