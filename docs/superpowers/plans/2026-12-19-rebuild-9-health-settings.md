# Rebuild Stage 9: Laptop System health and Settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The System health destination of the new laptop shell at `/next`, with Settings inside it (spec "Destinations", line 343; "Calls I made" 11). First the engine is made stricter where the owner asked (Part A): while trading is stopped the server refuses every change that would let more money be traded, switching a safeguard to its less safe position needs the typed word `OFF` checked by the server, the health report says "unknown" and "unreadable" in its own words instead of looking fine, alert addresses are checked, and the runbook loses the owner's personal details. Then the read-only System health page (Part B). Then the Settings page (Part C): the real-order controls move to it with the same typed words and server checks as today, each on its own card with its own Save, and every other setting the old Settings dialog has, sent only to a third, separate, frozen list of seven sending addresses.

**Architecture:** Part A changes engine files (`ui.py`, `config.py`, `live_approval.py`, `health.py`, `integration.py`, `groww_logins.py`) with tests first, and the old page (`trading_agent/ui/index.html`) only as much as it needs to keep working until stage 10. Parts B and C use the same three layers as stages 5 to 8b: *services* are the only files that name engine routes; pure *models* turn the engine's answers into view models (words, tones, "Not available") and are tested in Node, under two time zones, against fixtures the real engine built with fakes; *pages* draw them with the stage 1 to 8b components. The health page only reads. The Settings page sends through a new `Api.settingsPost`, which accepts only the seven paths of a new frozen `SETTINGS_POSTS` list; the six-path `POST_PATHS` list and Replay's lists do not change.

**Tech Stack:** Python 3 (the engine, pytest), ES2020 JavaScript with no build step (IIFE modules setting `window.IDEV.<Name>` and `module.exports`), Node harnesses run from pytest, Python fixture builders that call the real engine with fakes, Playwright for the browser checks (never needed by a pytest).

**Spec:** `docs/superpowers/specs/2026-12-14-idev25-rebuild-design.md` ("Destinations": line 343, System health = data health, Groww logins today, live checks, kill switch, and Settings; "Rules for every laptop screen": lines 362 to 378, the frontend can never write `GROWW_LIVE_ORDERS`, Order mode and the Enable card guarded exactly as today, no easier route, "Paper trading only" never shown when real orders can be on; "Calls I made" 4 and 11). Roadmap: `docs/superpowers/plans/2026-12-14-rebuild-roadmap.md` row 9 (line 17), the owner's decision 1 (lines 69 to 72: Order mode and Enable are left for stage 9). Audit: `docs/design/rebuild/audit/features.md` rows 23, 86 to 101; `docs/design/rebuild/audit/safety.md` S9, S13 to S28, S32 to S40, S46, S49 to S54. House style: `docs/superpowers/plans/2026-12-18-rebuild-8b-screener.md` and `docs/superpowers/plans/2026-12-16-rebuild-8-replay.md` (this plan follows their form).

**Depends on:** stage 8b finished (it supplies `--stage8b` of `tools/next_check.js`, its `shotsPlan` guard and phone widths, `tests/next_fixture_compare.py`, `Format.requireClock`, `tests/test_next_clock_guard.py`, the safety-test rig of `tests/test_next_replay_safety.py` and `tests/test_next_screener_safety.py`).

**Three parts, built, reviewed and pushed on their own, in this order:** Part A (Tasks 1 to 8) engine; Part B (Tasks 9 to 12) System health; Part C (Tasks 13 to 20) Settings. Part B needs Part A's health fields. Part C needs Part A's server rules. Each part ends with its own full-suite run and roadmap line.

**Not in this plan:** position size and trade cost (audit `features.md` rows 84 and 85 put them on System health; they move to stage 9b, see "Calls made"); the practice side, practice starting cash and the Demo resets (stage 9b); the search palette, Ask bar and voice (stage 9b); releasing the kill switch (command line only, for ever); removing the old dashboard (stage 10). Nothing here touches `/replay/api/`, `/api/screener`, an order route, `/api/kill-switch`'s behaviour or the phone's services.

---

## How today's pages were checked (2026-12-19)

Before this plan was written, today's Health tab and Settings dialog were run on the real dashboard handler with fakes (scratch, not committed: `/tmp/claude-0/s/773156493417/scratchpad/health-settings-today/`, scripts `run.py`, `probes.py`, results `results.json`, `probes.json`, screenshots `A1-*` to `J1-*`). Every claim below was then checked against the code; where the report and the code disagree, the code wins and the difference is listed in "Where the report did not match the code".

What the run and the code show:

- `HALT_REFUSED_POSTS` (`trading_agent/ui.py:107-110`) holds ten routes; it does not hold `/api/settings`, `/api/approvals/enable`, `/api/approvals/budget` or `/api/approvals/max-order`. In the run, with `state/HALT` written: enabling real orders answered 200 `{"live_enabled": true, "mode": "live"}`, a budget change and a per-order change answered 200, and a settings save answered 200.
- The eight safeguard settings (`EDITABLE_ENV_KEYS`, `ui.py:124-127`, `149`, `152-154`) are coerced to true or false and written (`ui.py:2334-2337`) with no check of their own; the run switched the four buy filters and the pre-market check off in one save (`probes.json` "all four buy filters + integration_check off": 200). Only while the saved file is armed (automatic real trading) does a save need `REAL` (`ui.py:2378-2393`).
- `NOTIFY_EMAIL_TO` and `NOTIFY_WEBHOOK_URL` take the generic branch (`ui.py:2367-2373`): stripped and checked to be one line only (`_check_env_value`, `ui.py:2953-2965`). The run saved `not-an-email` and an `http://` webhook (200).
- The words: `REAL` is compared exactly (`ui.py:2391`), `HALT` exactly (`ui.py:1844`); `ENABLE` and `RAISE` are trimmed and upper-cased first (`live_approval.py:524`, `455`). The run accepted `" enable "` and `"raise"`.
- The old page's one Save (`trading_agent/ui/index.html:2522-2535`) sends every field of the dialog (secret fields only when typed; TradingView only when allowed). The budget box is `type="number" min="1" step="1000"` (`index.html:905`), so 1,00,000 is not a valid step and the browser blocks it.
- Health (`trading_agent/health.py`): a missing or unreadable watch heartbeat is "not configured" (`health.py:585`, `safety.py:83-99`); outside market hours the watch row is "ok" whatever its age (`safety.py:102-103`), and the old page's chip then shows only the last close (`trading_agent/ui/common.js:612-614`); an unreadable pre-market result reads "not run yet" (`integration.py:379-384`, `535-536`, `health.py:576`); skipped steps are left out of the "n/m" count (`integration.py:387-390`) while counting as passed for the run's `ok` (`integration.py:177-178`, `369`).

## Where the report did not match the code

1. **Skipped pre-market steps.** The report says skipped steps are counted as passed in the summary. The summary (`counts`, `integration.py:387-390`) leaves them out of both numbers, so "Integration: ok 08:35 · 2/2" hides five skipped steps; it does not add them to "passed". What does treat a skipped step as passed is the run's own `ok` (`integration.py:178`, `369`), which clears the buy block (`integration.py:521-522`). This plan fixes the summary (shown and counted as skipped) and leaves the run's `ok` as it is (see "Found while planning, not changed").
2. **Two of the eight safeguards weaken by being switched ON, not off.** `GROWW_SELL_T1=true` lets live sells include T1 shares (`config.py:357`, `.env.example:118-120`) and `GROWW_DDPI_CONFIRMED=true` silences the daily "sells may be rejected" warning (`config.py:353`, `.env.example:101-104`); the audit says the same (`safety.md` S36, S54). "Switching a safeguard off" in this plan means moving it to its less safe position, which for these two is `true`.
3. **Personal details in the runbook.** The report names about lines 24, 108 and 119. The server address appears 12 times in `docs/runbook.md` (lines 24, 108, 149, 163, 209, 235, 281, 282, 288, 289, 306, 373); the Windows user name is in the key path on line 24; the email address is on line 119. The same address is the default of `deploy/windows/open-server-dashboard.ps1:9` and `deploy/windows/update-server.ps1:9`, and the user name is in `docs/superpowers/plans/2026-10-09-replay-and-demo.md:2415`.
4. **The per-order limit has no RAISE word and no wait today.** The owner's D2 says "RAISE to raise, 10-minute delay as today" for the budget and the per-order limit. Only the budget has them (`live_approval.py:444-458`, `live_offers.py:251-269`); the per-order limit is set at once, capped at 20 % (`live_approval.py:461-470`, `live_offers.py:272-282`, `HARD_MAX_ORDER_PCT`, line 42). This plan keeps the per-order limit as today and asks the owner (open question 2).
5. **`/demo/api/integration/run` is not Live-only.** The run started the real pre-market check from the Demo address (`probes.json` "/demo integration/run": 202). Not in the report's summary; recorded under "Found while planning, not changed".

## The owner's decisions (2026-12-19)

The owner answered "Do what you recommend". Recorded here in plain words; everything in this plan is built on them.

**D1. Stopped means no new risk.** While trading is stopped (the kill switch is on), the server refuses: enabling real-order approvals, raising the budget, raising the per-order limit, and switching automatic trading on. Lowering a limit, disabling, or switching something off stays allowed while stopped.

The exact rule for a Settings save while stopped (my design, kept simple and fail-safe): a save is refused when what it would write **switches automatic trading on** or **moves any safeguard to its less safe position** (D3's list, judged exactly as the OFF word is judged). Every other save is allowed while stopped: switching automatic trading off, switching a safeguard on, alerts, Telegram, investors, daily emails. Reasoning: these are the only two kinds of settings change that let the agent take more risk, and the server already works out both for its typed-word checks, so the rule adds no new way of reading the file. It errs towards refusing: the file is read the two ways the watch might read it (as on Linux, and with names in any case as on Windows), and a change counts if either reading shows it; a stop file that cannot be read still counts as stopped (`killswitch.status`, `killswitch.py:67-84`). A save that writes nothing new is never refused. The words REAL and OFF still apply on top.

**D2. The real-order controls move to Settings, guarded exactly as today.** Order mode (type `REAL`, exact), Enable real orders (type `ENABLE`, a green paper scorecard and every condition the server checks today), the budget (type `RAISE` to raise; a raise waits 10 minutes) and the per-order limit, each on its own card with its own Save; never one Save shared with unrelated switches. No easier route than today: nothing is filled in for you, the typed word is never kept after its dialog closes, the server checks everything again, a page that is out of date cannot skip a word (the server judges the saved file, not what the page thinks), and the Stop button is inside every dialog. `GROWW_LIVE_ORDERS` stays impossible to change from any dashboard. "Paper trading only" is never shown when real orders can be on.

**D8. Stop cancels a waiting raise (2026-12-19, "Yes").** While trading is stopped (HALT is there; a stop file that cannot be read counts as on), a waiting raise of the budget or of the per-order limit is never applied. When the budget is read during a stop, any waiting raise, due or not, is cancelled under the budget lock and a plain note is saved ("A waiting raise to ₹X was cancelled at <time> IST because trading was stopped. Ask again after release.", and one for the per-order limit); `/api/approvals` carries them as `budget.raise_cancelled_note` and `budget.max_order_raise_cancelled_note` (null when none) until the owner next sets that limit. The kill switch also cancels a waiting raise when it is engaged and when it is released (best effort; on Stop it runs last, after HALT is written, the watch is stopped, resting orders are cancelled at Groww, the token is deleted, the alert is sent and any look-ups are done, so it can never delay a stop; it never fails the stop, and it waits at most one second in total for the budget's two locks together plus the time of one small write, a bound a test holds it to; on release it runs just before HALT is removed, because it only acts while HALT is on; its report flag `raises_cancelled` is true only if the cancelled state was saved). A stop never raises or lowers a limit, a damaged budget file behaves as before (buys off, sells allowed), and after release nothing is restored. The one hole: a stop and a release with no read of the budget in between and both hooks failing leaves the raise waiting (S63).

**D9. A damaged pre-market failure file blocks buys (2026-12-19, "Yes").** `canary_failed.json` that is there but cannot be used (a folder, no permission, not UTF-8, not JSON, empty, a list, an object without `steps`) holds automated buys exactly as a sound record does (The flag, sound or damaged, holds: the agent's own automated buys (its order tool, whether the account behind it is the practice account, paper or real), real Groww buys and approved offers; it never holds a sell. It does NOT hold a buy you place yourself on the practice account (the dashboard's practice form and Telegram go through `runner.practice_gate`, which checks only the stop, the day brake and the early opening window)), with the reason "the pre-market failure record could not be read; buys are held until the pre-market check passes again or the file is repaired". A passing run removes it like a sound one; a folder or a file that cannot be removed keeps the block and the reason says it must be repaired by hand; the watch tick and `mark_overdue` never crash on it. Health reports the row as unreadable (also for `{}`).

**D10. The Groww login log fails safe (2026-12-19, "Yes").** A login log that exists but cannot be read (a folder, no permission, not UTF-8) stops every token request with a plain reason (`GrowwTokenUnavailable`, the same kind of answer as the 145-a-day stop: no crash, the agent keeps working without Groww data); a missing log still means zero. A request that cannot be written down is never sent: the log is probed for appending before the request, and if a write fails afterwards no further request goes out in that process. Paper and the local broker never reach this code.

**D3. Switching a safeguard to its less safe position needs a typed word the server checks.** The word is **`OFF`**, matched exactly (capitals, no spaces, no trimming), sent as its own field `confirm_off`. Moving a safeguard to its safe position needs nothing. Why `OFF`: it says plainly what the save does; it is not one of `REAL`, `ENABLE`, `RAISE` or `HALT`, so no word can stand in for another; it is short enough to type in a dialog; and it is matched exactly, like the two words that already guard the most dangerous changes (`REAL`, `HALT`). The server's switch parser accepts the lower-case word "off" as a value meaning false (`ui.py:2903`); that is a different field and cannot count as the word (a test proves `confirm_off: "off"`, `" OFF"` and `"Off"` are refused). The safeguards and their safe position:

| Setting | Safe position | Default | What it guards |
|---|---|---|---|
| `PRICE_BAND_FILTER` | on (`true`) | on | no buy of stocks with a 2 % or 5 % price band |
| `ASM_GSM_FILTER` | on | on | no buy of stocks on NSE's surveillance lists |
| `RESULTS_BLACKOUT_FILTER` | on | on | no new buy with results due within 5 trading days |
| `PLEDGE_FILTER` | on | on | no buy when promoter pledges are high or rising |
| `INTEGRATION_CHECK` | on | on | the pre-market check and its buy block |
| `GROWW_GTT_STOPS` | on | off | a stop-loss kept at Groww for each live holding |
| `GROWW_SELL_T1` | off (`false`) | off | live sells use free demat shares only (no T1, no short-delivery risk) |
| `GROWW_DDPI_CONFIRMED` | off (`false`) | off | the daily warning that live sells may be rejected without DDPI |

The old dashboard keeps working until stage 10 with the smallest change: its Settings dialog gains one labelled box "Type OFF to switch a safeguard off", cleared each time the dialog opens and sent only when something is typed in it; when the server answers that the word is needed, the box gets the focus. Its single Save still sends every field; the server judges the change against the saved file, not the presence of a field, so an unrelated save (say, a new email time) with the filters left as they are needs no word.

**D4. Health says what it does not know.** An explicit "Unknown" state supplied by the engine (the page never works out a status itself), counted under "needs you"; the watch service stays on the page after the market closes, shown as "last seen" with its age; a status file that cannot be read is reported as unreadable, never as "not run yet"; skipped pre-market steps are shown and counted as skipped, never as passed (for example "2 passed, 5 skipped"). No live "does the Groww token work" check (it would need a Groww call): the page says that only the saved token's times are known.

**D5. Personal details leave the runbook.** The server address, the Windows user name, the key path and the email address in `docs/runbook.md` become placeholders, and a test keeps them out of the documents.

**Also done in this stage on my recommendation (covered by "Do what you recommend"):** the budget box takes round numbers (the new page; and the old page's `step` bug, a one-word fix); `NOTIFY_EMAIL_TO` and `NOTIFY_WEBHOOK_URL` are checked by the server (https only for the webhook, a plausible address for the email; a value already saved is never judged again, so a file with an old bad value still loads and saves); "Forget seen deals" gets a real confirmation on the new page that says what it clears.

---

**D6 (2026-12-19, the owner's answer to open question 2).** Raising the per-order limit needs the typed word RAISE and takes effect after 10 minutes, exactly like raising the budget (same word check, same wait, same "waiting raise" shown and cancellable, refused while stopped per D1). Lowering it stays immediate and needs nothing. This is an engine change in `live_approval` and `/api/approvals/max-order`, built in Task 3; the old dashboard gets the matching RAISE box in Task 6; the new page's card (Task 16) uses the typed word instead of a plain confirmation. Where Task 3, 6 or 16 below says the per-order limit "stays as today", D6 overrules it.

**D7 (2026-12-19, the owner's answer to open question 1).** The two Windows helper scripts (`deploy/windows/open-server-dashboard.ps1`, `update-server.ps1`) no longer carry the server address as a built-in default. They read it from a setting kept on the owner's PC (an environment variable, set once), and stop with a plain sentence saying how to set it when it is missing. The runbook gets the one-time step. Built in Task 7, whose test then also covers `deploy/`.

## Rules

These are standing rules for every task. They are copied as given.

- No real keys, account figures, holdings or people's names in code, tests, docs or logs; fakes only in tests (invented names: `SAMPLE-A` to `SAMPLE-F`, "Sample Company A", "Sample Investor One").
- The phone never holds Groww keys and never calls Groww; the phone bridge (`trading_agent/app_bridge.py`) and the phone services (`app_actions.py`, `app_api.py`, `app_views.py`) gain no new settings power.
- The kill switch cannot be released from the phone or the new dashboard (command line only).
- Never weaken a safety control.
- The frontend never calculates a financial figure or a status the engine supplies; a missing number shows "Not available". Empty optional text renders nothing.
- No "Execute" or "Enable Trading" one-click order controls; no control that reads like a real order.
- Never show "Paper trading only" when real orders can be on.
- Stop always reachable, including inside every dialog.
- One request per confirmed press; nothing is auto-retried; an answer that did not arrive says so and re-reads.
- Never call the real AI or network in builds or reviews; never run anything with broker `groww`; scripts strip `*_proxy` variables; the tests' network guard stays as it is.
- Do not run the full suite on the server. In the container, one full-suite run at the end of each part, from a clean `git archive` export: `timeout 900 python -m pytest -q -n auto --deselect tests/test_ops.py::test_ten_check_errors_give_no_fail_a_raising_tick_gives_one_and_a_clean_tick_gives_ok`.
- No pytest may require Playwright to pass (CI has none).
- Every commit ends with the two trailer lines given by the coordinator.
- Never amend, never force-push; implementers do not push.
- Never run `--shots` into another stage's folder.

## Global Constraints

- **Part A** changes only `trading_agent/ui.py`, `trading_agent/config.py`, `trading_agent/live_approval.py`, `trading_agent/health.py`, `trading_agent/integration.py`, `trading_agent/groww_logins.py`, `trading_agent/ui/index.html` (the lines Task 6 names), `docs/`, `tests/`. It does not change `killswitch.py`, `live_offers.py`, `safety.py` (its `watch_info` levels drive the old strip and the protection map, `ui.py:1080-1087`), any `app_*.py`, `telegram_bot.py`, `cli.py`, `runner.py` or `groww.py`.
- **Parts B and C** change only `trading_agent/ui/next/`, `tools/`, `tests/` and `docs/`. New page code lives in new files; `app.js` and `index.html` get only script and stylesheet tags; `services/api-client.js` gets only Task 13's third list.
- The six-path `POST_PATHS` (`api-client.js:19-26`) and Replay's `REPLAY_ACTIONS`, `REPLAY_CREATE`, `REPLAY_READ` (`api-client.js:29-35`) do not change. The health page sends nothing. The Settings page sends only through `IDEV.SettingsService` and `Api.settingsPost`.
- The frontend never calculates a financial figure or a status. Allowed: picking, counting rows, comparing an engine figure with a number you typed (is the new budget above the engine's current budget), choosing words from the engine's own flags. Not allowed: a health status, a "needs you" total the engine did not send, a sum, a ratio, a percentage of the budget.
- Every engine text (source names, errors, the halt sentence, step details, offer and scorecard texts, digest subject and text, investor names) is escaped by every render function. No `<form>`, no `fetch` outside the Api client, no inline script or handler, no browser storage, no request to another host, no outside link, no `<iframe>`.
- Each section loads and fails on its own ("Could not load this. Try again." with `button[data-retry="<id>"]`); one `Loader` per read and a generation number per render; an answer that lands after `leave()` or after a newer read draws nothing. Sections are `data-section="<id>"`.
- Times: zoned engine times shown with `Format.ist(at, deps.now())`; days with `Format.day`. No label reads the real clock (`tests/test_next_clock_guard.py`).
- Fixtures are built by calling the real engine with fakes, hold invented names only, show only states the engine can produce, are timing-independent (a fixed `now`, never a sleep) and are rebuilt and compared by a test with `tests/next_fixture_compare.py`.

## Engine facts

Read from the code on 2026-12-19. Line numbers are before Part A.

1. `POST /api/settings` → `App.save_settings` (`ui.py:2286-2294`) → `_update_settings_locked` (`ui.py:2296-2426`) under `_ENV_LOCK` (`ui.py:116`). Only keys of `EDITABLE_ENV_KEYS` (`ui.py:118-155`) are read; others are ignored. Live page only (`_on_live_page`, `ui.py:312-314`, 403 on `/demo`). The REAL rule: if the exact bytes it would write are armed under either reading (`save_needs_word`, `config.py:38-43`; `armed`, `config.py:83-86`), the body must carry `confirm_real == "REAL"` (`ui.py:2391-2393`), else 400 "Real Groww orders are switched on, so this would let the agent place real orders by itself. Type REAL to confirm, or keep Recommendations only." Bytes identical to the file need no word and write nothing (`ui.py:2389-2390`). The offline sample (`dotenv=None`) judges memory (`_arms_in_memory`, `ui.py:2428-2432`). Answer `{"ok": true, "applied": {ENV_KEY: value}}` plus `"warning"` when memory failed after the write (`ui.py:2422-2426`).
2. Switches are parsed by `_bool_setting` (`ui.py:2906-2918`: true/false, 1/0, and the words true, false, 1, 0, yes, no, on, off; anything else 400). Telegram token, chat and heartbeat are parsed by `parse_telegram_token`, `parse_telegram_chat`, `parse_heartbeat_url` (`config.py:190-199` for the last: https only, never echoed). The page receives secrets only as `telegram_token_set`, `telegram_chat_set`, `heartbeat_set`; it receives `notify_email_to` and `notify_webhook_url` in clear (`ui.py:1016-1020`).
3. `GET /api/state` (`ui.py:3211`, `App.snapshot`, `ui.py:922-1059`): `settings` (`ui.py:1009-1035`, memory values plus `real_orders_persisted` and `auto_trade_persisted` read from the saved file, `ui.py:975`, `2434-2445`), `connections` (`ui.py:1037-1045`), `halt` (`ui.py:1057`, `1070-1073`: null or `{at, by, cancel_gtt, text}`), `day_brake` (`ui.py:1058`, `1061-1068`: null, or the record, with `unknown: true` when the brake cannot be measured), `live_orders`.
4. `GET /api/approvals` (`ui.py:3221`, `live_approval.api_state`, `live_approval.py:376-397`): `{"on": false}` when `LIVE_APPROVAL` is off; else `{on, mode ("dry"|"live"), live_enabled, scorecard (dry only: {green, criteria: [{name, ok, text}], …}), live_orders_flag, auto_trade, budget {budget, max_order_pct, max_order, pending_raise: null|{amount, effective_at}}, used, remaining, approved_today, open, recent, positions}` plus `approvals_error`, `buys_off`, `kill_lookups` when they apply. Live page only (`_approvals_page`, `ui.py:1541-1543`).
5. `POST /api/approvals/enable` `{enabled, confirm}` → `api_enable` (`live_approval.py:507-527`): disabling always allowed; enabling needs approvals on, `AUTO_TRADE` off in memory, `GROWW_LIVE_ORDERS` on, the scorecard green, and `confirm` trimmed and upper-cased equal to `ENABLE`; every refusal a 400. `POST /api/approvals/budget` `{budget, confirm}` → `api_budget` (`live_approval.py:444-458`): a raise needs `RAISE` (trimmed, upper-cased) and waits `RAISE_DELAY_S = 600` (`live_offers.py:43`, `251-269`); an amount at or below the current budget applies at once and clears a waiting raise (`live_offers.py:261-264`). `POST /api/approvals/max-order` `{pct}` → `api_max_order` (`live_approval.py:461-470`): above 0 and at most 20 (`HARD_MAX_ORDER_PCT`, `live_offers.py:42`), at once, no word. A damaged budget file raises `BudgetUnreadable` (`live_offers.py:200-207`, `223-234`).
6. The kill switch: `POST /api/kill-switch` `{confirm: "HALT"}` exact (`ui.py:1838-1850`); `killswitch.status` (`killswitch.py:67-84`: anything at `state/HALT` counts, unreadable included), `killswitch.reason(state_dir, what)` (`killswitch.py:86`), `killswitch.refuse` raises `Halted` (`killswitch.py:59`, `96-100`), a `PermissionError`, answered 403 by `_post` (`ui.py:3544-3545`). `HALT_REFUSED_POSTS` is checked before dispatch (`ui.py:3462-3463`). Release: `python -m trading_agent kill-switch --release` only (`safety.md` S28).
7. `GET /api/health` → `health.report` (`health.py:276-379`): `{at, sources: [row], counts: {status: n}, groww: groww_panel, halt, note}`; a row is `{id, name, feeds, status, status_text, last_success, age, rows, schedule, delay, backoff, error, detail}` (`_row`, `health.py:173-195`); statuses `failing, late, ok, off` (`STATUS_ORDER`, `STATUS_TEXT`, `health.py:34-35`); files are read by `_read_json` (`health.py:226-230`), which answers None for a missing and an unreadable file alike. Watch row `health.py:579-590`; canary row `health.py:561-576`; Groww row and panel `health.py:531-558`, `594-617`. Reads files only.
8. `GET /api/freshness` → `safety.freshness` (`safety.py:115-133`); `watch_info` levels `ok, warn, bad, idle, unseen` (`safety.py:92-112`). `GET /api/integration` → `App.integration` (`ui.py:1105-1113`): `{enabled, running, canary (buy block reason or null), line (status_line), last (the stored result)}`; a result is `{at, last_trading_day, steps: [{name, ok, ms, detail, skipped?}], ok}` (`integration.py:176-181`, `369`). `POST /api/integration/run` → `App.run_integration` (`ui.py:1115-1135`: a background thread, one at a time, real read-only network requests and, with `INTEGRATION_CLAUDE=true`, one tiny paid Claude call; answer 202 `{started, running}`); in `HALT_REFUSED_POSTS`.
9. `POST /api/digest/preview` `{kind: "morning"|"evening", summary}` → `App.digest_preview` (`ui.py:2712-2720`): builds the email as it would be sent now and sends nothing; `summary: true` may use Ollama or Claude (paid); one at a time (`Busy`, 409). Answer `{subject, text, html, writer}`.
10. `POST /api/reset` → `App.reset` (`ui.py:2041-2065`): on the Live page deletes `state.json` (the seen deals, the recommendations history, the Live account curve) and keeps the practice curve and fills; in `HALT_REFUSED_POSTS`. `POST /api/groww-test` → `App.groww_test` (`ui.py:2751-2780`): resolves a Groww token (may log in) and reads holdings and account; in `HALT_REFUSED_POSTS`.
11. The Groww login counter: `groww_logins.summary` (`groww_logins.py:112-124`: `{since, sent, ok, refused, errors, limit (150), warn_at (100), red_at (140), stop_at (145), level, resets_at, last}`); `read` skips unreadable lines and answers `[]` for a file it cannot open (`groww_logins.py:80-95`).
12. Who else uses these: the phone's system feed passes `App.health()` through, scrubbed (`app_views.py:385-389`); Telegram has `/halt` and read commands, no settings, enable or budget command (`telegram_bot.py:83-90`, `635-677`); the command line has no command for enable, budget or settings (`cli.py:2675-3030`); `app_bridge.py` engages the kill switch and approves, never saves settings (no file under `trading_agent/app_*.py` names `save_settings`, `api_enable`, `set_budget`, `set_max_order_pct` or `set_live_enabled`; checked with a text search).

**Shell facts.** `services/api-client.js` (`create`, lines 61-117; frozen export line 120) offers `get`, `post` (six paths), `replayGet`, `replayPost`. `IDEV.ConfirmationDialog.open({title, body, rows, typed?, confirmLabel, emergency?})` resolves true only on a confirm, compares `typed` exactly, sets every string with `textContent`, and carries the shell's Stop unless `emergency: false` (`confirmation-dialog.js:1-35`, `76-99`). `IDEV.App.stateData({fresh: true} | {maxAgeMs})` (`app.js:139-186`); `IDEV.App.shellView()` (`app.js:72-74`); `modeFrom` (`app.js:110-120`); System health is the eighth destination (`app.js:19-28`) and draws "Not built yet" today (`app.js:488-491`). The approvals service already reads `GET /api/approvals` (`services/approvals-service.js`). `services/market-service.js` reads `/api/freshness`, `/api/integration`, `/api/health` for the Overview.

## Review Focus

1. **Stopped means no new risk (D1).** Every one of the four refusals is in the engine, holds for every caller, and leaves files byte-identical; every lowering and disabling still works while stopped. Tasks 2, 3.
2. **The OFF word (D3).** Exact match only; judged from the saved bytes under both readings; never needed for an unchanged or a safer save; the old page's single Save keeps working. Tasks 1, 2, 6.
3. **Health honesty (D4).** "unknown" and "unreadable" come from the engine and are counted under "needs you"; nothing looks fine because a file is missing or broken; skipped steps are counted as skipped. Tasks 5, 10, 11.
4. **The third sending list.** Exactly seven paths, exact match, reachable only from the Settings files; each path reaches only its own engine method; nothing else can call `settingsPost`. Task 13.
5. **No easier route to real orders (D2).** Nothing pre-filled, no word kept, the server's word and conditions always decide, a stale page asks again instead of resending, Stop inside every dialog, `GROWW_LIVE_ORDERS` never in a request. Tasks 14 to 17.
6. **Hostile text** in every engine string, and the old page still working. Every task with a fixture; Task 6.

---

# Part A: the engine (Tasks 1 to 8)

**Part A task checks** (the last steps of every Part A task): `python -m pytest tests/test_stage9_settings_guards.py tests/test_stage9_approvals_halted.py tests/test_stage9_health.py tests/test_stage9_old_page.py tests/test_docs_private_details.py tests/test_ui.py tests/test_live_approval_api.py tests/test_live_approval.py tests/test_live_offers.py tests/test_killswitch.py tests/test_health.py tests/test_integration.py tests/test_canary.py tests/test_safety.py tests/test_groww_liveprep.py tests/test_groww_logins.py tests/test_rebuild_audit.py tests/test_next_pages.py tests/test_outcome_docs.py tests/test_phone_docs.py tests/test_app_views.py -q` (files that do not exist yet are left out until their task creates them); `python -m ruff check .`; `python -m mypy`; the same pytest command on a clean export of the commit (`d=$(mktemp -d) && git archive HEAD | tar -x -C "$d"`, run there). Expected: all pass. The full suite runs only in Task 8.

### Task 1: The pure judge: which saves switch automatic trading on or move a safeguard to its less safe position

**Read first:** "The owner's decisions" D1 and D3 (the table of eight), "Engine facts" 1 and 2, `config.py:14-92` (`parse_dotenv`, `fold_keys`, `save_needs_word`, `persisted_flags`, `armed`, `_bool`).

**Files:**
- Modify: `trading_agent/config.py`
- Create: `tests/test_stage9_settings_guards.py`

**Interfaces** (all pure, in `config.py`, beside `save_needs_word`):
- `SAFEGUARDS`: an ordered, read-only mapping (a `MappingProxyType` over a dict) `{ENV_KEY: Safeguard(setting, safe, default, label, guards)}` for the eight rows of D3's table, where `setting` is the `EDITABLE_ENV_KEYS` name (`price_band_filter` …), `safe` the boolean of the safe position, `default` the loader's default (`config.py:605-610`, `638-641`, `667`), `label` a short noun ("the price-band filter", "the ASM/GSM filter", "the results blackout", "the pledge filter", "the pre-market check", "GTT stop-losses at Groww", "the T1 guard", "the DDPI warning") and `guards` the sentence of the table's last column.
- `MARKET_GUARD = "the Indian buy filters and the pre-market check (switching the market to US)"`: `MARKET` moving from `in` to `us` is judged as a weakening too (see "Calls made"); the loader's default market is the one `load_settings` uses.
- `def safeguard_states(text: str) -> dict[str, bool | None]`: for each key, `True` when the safeguard is in its safe position under both readings (`parse_dotenv(text)` and `fold_keys(parse_dotenv(text))`, a missing or empty value meaning the default), `False` when it is in its less safe position under both, `None` when the two readings disagree.
- `def judge_save(before_text: str, after_text: str) -> Judged` with `Judged(auto_on: bool, weakened: tuple[str, ...])`: `auto_on` is true when `AUTO_TRADE` is on under either reading of `after_text` and not on under both readings of `before_text`; `weakened` lists, in table order, each key (and `"MARKET"`) whose position is less safe under either reading of `after_text` and not certainly less safe (under both readings) in `before_text`. The caller passes only texts that differ (Task 2); for identical texts the result is `Judged(False, ())` anyway.
- `def judge_memory(settings, applied: dict[str, str]) -> Judged`: the same rule for the offline sample (no `.env`), from `settings` attributes before and the `applied` values after.

- [ ] **Step 1: Write the failing tests** in `tests/test_stage9_settings_guards.py` (pure, no server):
  - `test_each_safeguard_has_its_safe_position_and_the_loaders_default`: the eight keys are exactly the D3 table; `safe` is False for exactly `GROWW_SELL_T1` and `GROWW_DDPI_CONFIRMED`; each `default` equals what `load_settings` gives for an empty `.env` (load it in a temp folder with the network guard on and every `*_proxy` removed).
  - `test_turning_a_filter_off_is_a_weakening_and_on_is_not`: for each key, before = empty text, after = the less safe value → `weakened == (key,)`; the reverse → `()`.
  - `test_t1_and_ddpi_weaken_when_switched_on`: `GROWW_SELL_T1=true` and `GROWW_DDPI_CONFIRMED=true` are weakenings; `=false` is not.
  - `test_a_file_already_weak_under_both_readings_is_not_weakened_again`: before `PRICE_BAND_FILTER=false`, after `PRICE_BAND_FILTER=false\nBSE_DEALS=false` → `()` (this is what lets the old page's single Save keep working).
  - `test_either_reading_counts`: before empty; after `price_band_filter=false` (lower case: off on Windows only) → weakened; before `PRICE_BAND_FILTER=true\nprice_band_filter=false` (mixed) and after the same plus another line → weakened (not certainly weak before).
  - `test_auto_on`: before `AUTO_TRADE=false`, after `AUTO_TRADE=true` → `auto_on`; after `auto_trade=true` only → `auto_on`; before `AUTO_TRADE=true` (both readings) and after the same plus a line → not `auto_on`; turning it off → not.
  - `test_market_in_to_us_is_a_weakening`: before `MARKET=in` (and before empty, the default), after `MARKET=us` → `"MARKET"` in `weakened`; us to in → not.
  - `test_safeguard_states_three_answers`: `True`, `False` and `None` for a mixed file.
  - `test_judge_memory_matches_judge_save`: for every key, the memory form gives the same answer as the file form on equivalent inputs.
  - Mutation cases the tests must kill (write each as a short comment above its test): `any` and `all` swapped in either direction; `GROWW_SELL_T1` given `safe=True`; the default ignored for a missing value; a key dropped from `SAFEGUARDS`.
- [ ] **Step 2: Run and see it fail.** Run: `python -m pytest tests/test_stage9_settings_guards.py -q`. Expected: FAIL (no `SAFEGUARDS`, `judge_save`).
- [ ] **Step 3: Implement** in `config.py` only. No server change yet.
- [ ] **Step 4: Run the Part A task checks.** Expected: pass.
- [ ] **Step 5: Commit.** `git commit -m "engine: a pure judge of a settings save: does it switch automatic trading on, and which safeguards does it move to their less safe position, read both ways the watch may read the file"` (with the two trailer lines given by the coordinator).

### Task 2: `/api/settings`: refused while stopped (D1), the OFF word (D3), a word-needed answer the page can read, and the saved safeguard states

**Read first:** D1 (the exact rule), D3, "Engine facts" 1, 3, 6, Task 1's interfaces, `ui.py:2296-2426`, `ui.py:3544-3558`.

**Files:**
- Modify: `trading_agent/ui.py`, `tests/test_stage9_settings_guards.py`, and the existing tests listed in Step 4
- Modify: `docs/design/rebuild/audit/safety.md` (S52, S54 and new rows S61, S62)

**Interfaces:**
- `class NeedsWord(ValueError)` in `ui.py` with `word: str` ("REAL" or "OFF"). `_post` catches it before the generic `ValueError` branch (`ui.py:3554`) and answers 400 `{"error": str(e), "needs_word": e.word}`. The REAL refusal becomes `NeedsWord(<today's exact sentence>, "REAL")`, so its text is unchanged for the old page (`index.html` matches `startsWith("Real Groww orders are switched on")`).
- `OFF_WORD = "OFF"` beside `AUTO_TRADE_REAL_WORD` (`ui.py:113`).
- In `_update_settings_locked`, after the bytes are planned (`ui.py:2383-2390`) and before the REAL check, in this order:
  1. `judged = judge_save(before_text, after_text) if written else Judged(False, ())` (memory: `judge_memory` when `target is None`).
  2. **D1:** if `killswitch.status(st.state_dir) is not None` and (`judged.auto_on` or `judged.weakened`): raise `killswitch.Halted(killswitch.reason(st.state_dir, what))` with `what` = "switch automatic trading on" and/or "switch off " + the labels joined with ", " (so the 403 reads "HALT is set since … : refusing to switch off the price-band filter. Release with: python -m trading_agent kill-switch --release").
  3. The REAL check as today, raising `NeedsWord`.
  4. **D3:** if `judged.weakened` and `changes.get("confirm_off") != OFF_WORD`: raise `NeedsWord("This save switches off " + labels + ". Type OFF to confirm, or leave them on.", "OFF")`.
  5. The write, as today.
  Nothing is written and memory is untouched on every refusal (the existing `ops` list runs only after the write).
- `App.snapshot()["settings"]` gains `"safeguards_persisted": [{"env": KEY, "setting": name, "label": ..., "guards": ..., "on_value": safe, "on": safeguard_states(text)[KEY]}]` in table order, read from the saved file in the same read as `_persisted_orders` (`ui.py:975`, `2434-2445`); an unreadable file gives `"on": null` for every row (the page then shows "Not known"). The offline sample answers from memory.

- [ ] **Step 1: Write the failing tests** in `tests/test_stage9_settings_guards.py`, over the real handler (the `server` fixture and `_post`, `_live_env`, `_env_text` helpers of `tests/test_ui.py`, imported, not copied):
  - `test_a_safeguard_off_needs_the_exact_word`: `{"price_band_filter": False}` → 400 with `needs_word == "OFF"`, the file and memory unchanged; with `confirm_off` `"off"`, `" OFF"`, `"Off"`, `"OFF "`, `"REAL"`, `True` → the same 400; with `"OFF"` → 200 and `PRICE_BAND_FILTER=false` in the file.
  - `test_switching_a_safeguard_on_needs_nothing` (for each of the eight, from its less safe position).
  - `test_the_word_is_judged_from_the_file_not_the_request`: with `PRICE_BAND_FILTER=false` already saved, `{"price_band_filter": False, "bse_deals": False}` → 200 without the word.
  - `test_the_old_pages_whole_save_needs_no_word_for_an_unrelated_change`: the exact body the old page builds (`index.html:2524`) from a snapshot, with only `digest_morning` changed → 200 without `confirm_off`; the same body with `pledge_filter` unticked → 400 `OFF`.
  - `test_while_stopped_automatic_trading_cannot_be_switched_on`: `state/HALT` written; `{"auto_trade": True, "confirm_real": "REAL"}` on a file not armed and on a file armed → 403 with the kill switch's sentence; `.env` byte-identical; `{"auto_trade": False}` → 200.
  - `test_while_stopped_no_safeguard_can_be_switched_off_even_with_the_word`: each of the eight with `confirm_off: "OFF"` → 403; switching one on → 200; `{"market": "us", "confirm_off": "OFF"}` → 403.
  - `test_while_stopped_other_saves_still_work`: email time, investors, Telegram alerts → 200.
  - `test_an_unreadable_halt_file_counts_as_stopped` (write bytes that are not UTF-8 at `state/HALT`).
  - `test_a_save_that_writes_nothing_is_never_refused_while_stopped`.
  - `test_needs_word_reaches_the_page`: the 400 JSON carries `needs_word` for REAL and for OFF, and nothing else changes in the answer shape.
  - `test_both_words_when_both_are_needed`: an armed file, `{"pledge_filter": False}` → first 400 `REAL`; with `confirm_real` only → 400 `OFF`; with both → 200.
  - `test_the_snapshot_reports_the_saved_safeguards`: memory says the filter is on while the file says off → `safeguards_persisted` row `on: false`; a mixed file → `null`; an unreadable file → every `on` null and `/api/state` still 200.
  - `test_the_offline_sample_judges_memory`.
  - Mutation cases to kill: the halted check moved after the write; `confirm_off` compared after `.strip()` or `.upper()`; `written` ignored; the D1 check reading memory instead of the file.
- [ ] **Step 2: Run and see it fail.** Run: `python -m pytest tests/test_stage9_settings_guards.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement** as the interfaces say.
- [ ] **Step 4: Update the existing tests this changes, and only as said:**
  - `tests/test_ui.py::test_while_the_file_is_armed_every_save_needs_the_word` (`tests/test_ui.py:2390-2401`): the `{"price_band_filter": False}` case now needs both words; its second POST carries `confirm_off: "OFF"` too, and a new assertion checks the first 400's `needs_word == "REAL"`.
  - `tests/test_ui.py::test_while_not_armed_every_save_works_without_the_word` (`2426-2434`): the `{"price_band_filter": False}` case carries `confirm_off: "OFF"`; a new case asserts it is 400 without it.
  - `tests/test_ui.py::test_a_turn_off_answered_ok_is_not_overwritten_by_a_save_paused_between_its_check_and_its_write` (`2740-2779`) and `::test_two_hundred_concurrent_with_word_saves_and_turn_offs_always_end_off` (`2781-2814`): the body `{"price_band_filter": …, "confirm_real": "REAL"}` gains `"confirm_off": "OFF"` (their point is the lock, not the word).
  - `tests/test_integration.py::test_settings_defaults_and_the_validated_writer` (`tests/test_integration.py:415-424`): `update_settings({"integration_check": False, …})` gains `"confirm_off": "OFF"`; a new assertion that without it `NeedsWord` is raised.
  - `tests/test_groww_liveprep.py::test_settings_post_writes_both_env_lines` (`tests/test_groww_liveprep.py:354-363`): the body gains `"confirm_off": "OFF"` (both switches are weakenings, see "Where the report did not match the code" 2).
  - Any other test that saves one of the eight to its less safe position: find them with `grep -rnE "(price_band_filter|asm_gsm_filter|results_blackout_filter|pledge_filter|integration_check|groww_gtt_stops)\"?: *(False|\"false\")|groww_(sell_t1|ddpi_confirmed)\"?: *(True|\"true\")" tests`; each gets the word, never a weaker assertion.
- [ ] **Step 5: Write the audit rows.** In `docs/design/rebuild/audit/safety.md`: S54's "Browser only" becomes "Server", its text says the OFF rule and names `tests/test_stage9_settings_guards.py`; S52 gains "answered with `needs_word`"; new S61 "While HALT is set, a Settings save that switches automatic trading on or moves a safeguard to its less safe position is refused with 403; every other save is allowed" and S62 "Moving a safeguard to its less safe position needs `confirm_off` equal to `OFF` (exact)", each with its test (the row format `tests/test_rebuild_audit.py:149-156` checks).
- [ ] **Step 6: Run the Part A task checks.** Expected: pass.
- [ ] **Step 7: Commit.** `git commit -m "engine: a settings save is refused while stopped when it would switch automatic trading on or a safeguard off; switching a safeguard off needs the exact word OFF; the page is told which word is needed and sees the saved safeguards"`

**What the other surfaces see after this task:** the old dashboard gets a 403 toast with the kill switch's sentence for a refused save while stopped, and a 400 toast "This save switches off … Type OFF …" until Task 6 gives it the box; its REAL flow is unchanged (same sentence). Telegram, the command line and the phone bridge: nothing (none of them saves settings; editing `.env` by hand on the server is unchanged and is the owner's own route, see Known limits).

### Task 3: Approvals while stopped (D1): no Enable, no raise of the budget or the per-order limit

**Read first:** D1, "Engine facts" 4 to 6, `live_approval.py:444-527`, `live_offers.py:223-282`.

**Files:**
- Modify: `trading_agent/live_approval.py`
- Create: `tests/test_stage9_approvals_halted.py`
- Modify: `docs/design/rebuild/audit/safety.md` (S24, S33, S34, S38; new S63)

**Interfaces** (inside the engine functions, so every caller is covered, not only the dashboard route):
- `api_enable`: after the `if not enabled:` branch (disabling stays always allowed) and before every other check: `killswitch.refuse(settings.state_dir, "enable real orders")`.
- `api_budget`: after the amount is parsed and `cur` read: if `amount > cur["budget"]`: `killswitch.refuse(settings.state_dir, "raise the approvals budget")`, before the RAISE word check. An amount at or below the current budget is allowed while stopped (it also clears a waiting raise, as today, `live_offers.py:261-264`).
- `api_max_order`: parse `pct`; read the current `max_order_pct` with `read_budget`; if `pct > current`: `killswitch.refuse(settings.state_dir, "raise the per-order limit")`. Lower or equal: allowed.
- `Halted` is a `PermissionError`: the dashboard answers 403 (`ui.py:3544-3545`).

- [ ] **Step 1: Write the failing tests** in `tests/test_stage9_approvals_halted.py` (the `live` fixture of `tests/test_live_approval_api.py`; `la.scorecard_for` replaced by a green fake, as its tests do; `GROWW_LIVE_ORDERS` on in memory; no Groww client is built: `GrowwBroker.__init__` and `runner.make_groww` patched to fail the test):
  - `test_enable_is_refused_while_stopped_and_the_switch_file_is_unchanged`: HALT written; every other condition met and `ENABLE` typed → 403 with the kill switch's sentence; the bytes of `live_approval.json` (or its absence) unchanged.
  - `test_disable_still_works_while_stopped`.
  - `test_a_budget_raise_is_refused_while_stopped_even_with_RAISE` (403; `live_budget.json` byte-identical; no `pending_raise` written).
  - `test_lowering_the_budget_and_cancelling_a_waiting_raise_work_while_stopped`: a raise made before the stop is waiting; posting the current budget → 200 and `pending_raise` null.
  - `test_raising_the_per_order_limit_is_refused_while_stopped_and_lowering_works` (from 10 to 15 → 403; 10 to 5 → 200; 10 to 10 → 200).
  - `test_the_refusals_hold_for_a_direct_call` (call `api_enable`, `api_budget`, `api_max_order` directly: `Halted`).
  - `test_an_unreadable_halt_file_counts_as_stopped`.
  - `test_nothing_changes_when_not_stopped`: today's tests in `tests/test_live_approval_api.py` still pass unchanged (`test_reject_budget_and_per_order_limit`, `test_enable_over_http_refuses_while_the_scorecard_is_not_green`).
- [ ] **Step 2: Run and see it fail.** Run: `python -m pytest tests/test_stage9_approvals_halted.py -q`. Expected: FAIL (today all three answer 200 while stopped; `probes.json` "halted").
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Write the audit rows.** S24's "Not refused under HALT, on purpose" list loses enable, budget and max-order raises; new S63 "While HALT is set, enabling real orders, raising the budget and raising the per-order limit are refused with 403 by the engine functions themselves; disabling and lowering are allowed" with the test names.
- [ ] **Step 5: Run the Part A task checks.** Expected: pass (`tests/test_rebuild_audit.py::test_every_halt_refused_route_is_in_the_safety_list` is unaffected: `HALT_REFUSED_POSTS` does not change, because lowering and disabling must stay possible).
- [ ] **Step 6: Commit.** `git commit -m "engine: while trading is stopped, real orders cannot be enabled and the approvals budget and per-order limit cannot be raised; disabling and lowering still work"`

**What the other surfaces see:** the old dashboard's Approvals card shows the server's 403 sentence as a toast on Enable or a raise while stopped; its Save of budget and per-order (which posts the current budget too) still works while stopped when nothing is raised. Telegram: unchanged (it has no enable or budget command; its approve button is already refused while stopped, `safety.md` S24). Command line: unchanged (no such command). Phone bridge: unchanged (it never calls these functions; Task 8 adds a source scan that keeps it so).

### Task 4: The alert addresses are checked by the server

**Read first:** "Engine facts" 1 and 2; `ui.py:2328-2333`, `2367-2373`; `config.py:190-199` (`parse_heartbeat_url`, the model to copy).

**Files:**
- Modify: `trading_agent/config.py`, `trading_agent/ui.py`
- Modify: `tests/test_stage9_settings_guards.py`

**Interfaces:**
- `config.parse_notify_email(value) -> str | None`: empty (or only spaces) clears it (None); else one address: at most 254 characters, exactly one `@`, a non-empty local part without spaces, `,`, `;`, `<`, `>` or quotes, and a domain with a dot and a final label of at least two letters. ValueError "NOTIFY_EMAIL_TO must be one email address, for example you@example.com".
- `config.parse_notify_webhook(value) -> str | None`: empty clears it; else `https` scheme, a host, no whitespace, no user or password in the address. ValueError "NOTIFY_WEBHOOK_URL must be an https address (the path is kept secret, so it is not repeated here)", never echoing the value.
- In `_update_settings_locked`, `notify_email_to` and `notify_webhook_url` get their own branch: when the stripped value equals the value in memory (`st.notify_email_to or ""`, `st.notify_webhook_url or ""`), it is accepted as it is (an old saved value is never judged again, so the old page's whole-dialog Save keeps working with it); otherwise it goes through its parser.

- [ ] **Step 1: Write the failing tests:** `not-an-email`, `a@b`, `a@@b.com`, `a b@example.com`, an address whose last part is one letter refused; `you@example.com`, `first.last+tag@mail.example.org` accepted; `http://hooks.example.invalid/x`, `ftp://…`, `https://user:pw@hooks.example.invalid/x`, `https://hooks.example.invalid/a b` refused and the error never contains the value; `https://hooks.example.invalid/x` accepted; `""` clears both; with `NOTIFY_EMAIL_TO=not-an-email` already saved, a save of another field that re-sends it unchanged → 200 and `/api/state` still loads; a save that changes it to another bad value → 400.
- [ ] **Step 2: Run and see it fail,** then implement.
- [ ] **Step 3: Run the Part A task checks.** Expected: pass (`tests/test_ui.py::test_settings_persist_to_env` posts `me@example.com`: still accepted).
- [ ] **Step 4: Commit.** `git commit -m "engine: the alert email must be one plausible address and the webhook an https address; a value already saved is never judged again"`

### Task 5: Health says unknown and unreadable, keeps the watch after the close, and counts skipped steps (D4)

**Read first:** D4, "Engine facts" 7, 8, 11; `health.py:34-35`, `173-195`, `226-230`, `373-379`, `531-617`; `integration.py:379-400`, `477-491`, `531-559`; `safety.py:83-112`; `groww_logins.py:80-124`.

**Files:**
- Modify: `trading_agent/health.py`, `trading_agent/integration.py`, `trading_agent/groww_logins.py`, `trading_agent/ui.py` (`App.integration` only)
- Create: `tests/test_stage9_health.py`
- Modify: `tests/test_health.py`, `tests/test_integration.py`, `tests/test_canary.py`, `tests/fixtures/next/overview-live.json`, `overview-saved.json`, `overview-unlinked.json` (the two new count keys, 0), `tests/test_next_pages.py` (only if its shape test needs the new keys named)

**Interfaces:**
- `health.STATUS_ORDER = {"failing": 0, "unreadable": 1, "unknown": 2, "late": 3, "ok": 4, "off": 5}`; `STATUS_TEXT` adds `"unreadable": "file unreadable"`, `"unknown": "unknown"`. `_row(..., unknown: str | None = None, unreadable: str | None = None)`: precedence `off`, then `unreadable`, `failing`, `unknown`, `late`, `ok`; an unreadable row's `error` is "<file name> could not be read" (no content), an unknown row's `delay` is the `unknown` sentence. Row keys do not change.
- `health._load(path) -> tuple[Any, str | None]`: `(data, None)`; `(None, None)` when the file does not exist; `(None, "unreadable")` when it exists but cannot be read, is not UTF-8, is not JSON, or is not the expected shape. Used by every row that reads one state file: watch (`watch_alive.json`), canary (`integration_result` file, through `integration.load_result_state`), Groww snapshot, `price_bands.json`, `indian_filters.json`, `corporate_actions.json`, `cache/nse_clearing_holidays.json`, `flows.json`, `breadth.json`, `telegram_commands.json`, and `source_runs.json` (an unreadable runs file makes every row that depends only on it `unreadable`).
- `report()` adds a top-level `"needs_you": failing + unreadable + unknown + late` (an engine figure; `counts` keeps exactly the `STATUS_ORDER` keys, so the shape test `tests/test_next_pages.py:140-143` still compares like with like).
- Watch row: no heartbeat file → `unknown` "No heartbeat from the watch service on this machine: it has not run here, or its file is gone." (configured, never `off`); unreadable → `unreadable`; market open → as today; market closed → `last_success` and `age` as today, and `late` with delay "No heartbeat since <time IST> (<age>). The watch service also runs outside market hours (emails, evening data)." when the age is above the red threshold of `safety.thresholds(every)`; else `ok` with detail "Market closed. Last seen <time IST> (<age>)." `safety.watch_info` and its levels do not change.
- `integration.load_result_state(state_dir) -> tuple[dict | None, str | None]` (`None`/`"unreadable"` as `_load`); `load_result` keeps its answer for a sound or missing file, and (decided in fix round 2, on purpose) now treats a DAMAGED result (a step that is not an object, nesting too deep to read, not JSON, not UTF-8, a folder) as no result at all, failing closed: with live orders on after 09:10 buys are blocked and `mark_overdue` writes the failure flag. It never allows a buy the old code refused (`tests/test_stage9_result_fail_closed.py`). `load_flag` is not changed. `integration.step_counts(result) -> {"passed", "failed", "skipped"}`; `counts` stays for its callers. `status_line`: unreadable → `{"level": "bad", "text": "Integration: result file unreadable", …}`; the text becomes "Integration: ok 08:35 · 2 passed, 5 skipped" (or "· 6 passed" with none skipped; "failed … · 1 failed, 1 passed, 5 skipped"). `format_result`'s last line and `premarket_line` use the same words ("Pre-market check: ok: 2 passed, 5 skipped"). The run's own `ok` is not changed.
- `App.integration()` adds `"counts": step_counts(last)` (null without a result) and `"unreadable": true|false`.
- Canary row: unreadable → `unreadable`; detail "2 passed, 5 skipped" from `step_counts`; "not run yet" only when the file does not exist.
- `groww_logins.summary` adds `"unreadable": bool` (the log exists but cannot be opened or decoded; today a decode error escapes `read`) and `"skipped_lines": int`; the Groww row is `unreadable` when the log is.
- `groww_panel`'s `token` gains no live check; `note` gains "Only the saved token's times are known here: this page never asks Groww whether the token still works."

- [ ] **Step 1: Write the failing tests** in `tests/test_stage9_health.py` (a temp state folder, `report(settings, now, holidays=FakeCalendar)`; `now` fixed on a trading day at 11:00 IST and on the same day at 20:00 IST):
  - missing heartbeat → watch `unknown`, counted in `counts["unknown"]` and `needs_you`; garbage bytes (`b"\xff\xfe"`, `b"{"`, `b"[]"`) → `unreadable`;
  - market closed, heartbeat 6 hours old → `late` with "No heartbeat since"; 2 minutes old → `ok` with "Last seen"; `safety.freshness(...)["watch"]["level"]` still `idle` in both (unchanged);
  - canary: no file → `late`, detail "not run yet"; garbage → `unreadable`; two passed and five skipped → detail "2 passed, 5 skipped" and `status_line` text "Integration: ok 08:35 · 2 passed, 5 skipped";
  - each listed state file, garbage → its row `unreadable`, never `ok` or `off`;
  - an unreadable login log → `groww.logins.unreadable` true and the Groww row `unreadable`; a log with one bad line → `skipped_lines == 1`;
  - `needs_you` equals the sum of the four counts for every case; `counts` keys equal `STATUS_ORDER`;
  - redaction (`safety.md` S49) still applies to every new text.
- [ ] **Step 2: Run and see it fail,** then implement.
- [ ] **Step 3: Update the existing tests this changes:** `tests/test_health.py:154` (a never-seen watch was `off`, now `unknown`), `:194` and `:328` (the `rank` dict gains the two statuses), `:109` (rows still `off` when not configured: unchanged); `tests/test_integration.py:396-408` and `:456` (the new line words); `tests/test_canary.py:123-134` ("Pre-market check: ok: 9 passed"); the three overview fixtures gain `"unreadable": 0, "unknown": 0` in `health.counts` and a `"needs_you"` matching their rows. Nothing is weakened: each changed assertion states the new exact words.
- [ ] **Step 4: Run the Part A task checks.** Expected: pass.
- [ ] **Step 5: Commit.** `git commit -m "engine: health reports unknown and unreadable in its own words and counts them as needing you, keeps the watch service after the close as last seen, and counts skipped pre-market steps as skipped"`

**What the other surfaces see:** the old Health tab shows the two new status words in a neutral pill until Task 6 colours them; its tab badge still counts failing only (unchanged). The new Overview's "Data sources" chip counts failing and late only until Task 11 (Part B) reads `needs_you`. The phone's system feed passes the new statuses and texts through, scrubbed (`app_views.py:385-389`); the Android app on `claude/android-look` must show an unknown status word as text (follow-up noted in the roadmap, not built here). Telegram's morning email and `/status` show the new pre-market words.

### Task 6: The old dashboard keeps working until stage 10

**Read first:** D3 (the old page's box), "How today's pages were checked", `index.html:380-461` (the Settings dialog), `index.html:2483-2544` (opening, Save, reset), `index.html:898-935` (Approvals card), `index.html:721-749` (Health tab).

**Files:**
- Modify: `trading_agent/ui/index.html`
- Create: `tests/test_stage9_old_page.py`

**Changes (and nothing else):**
1. In the footer row of the dialog (`index.html:461`), before Save: `<div class="field" id="off-field"><label for="f-off-word">Type OFF to switch a safeguard off</label><input id="f-off-word" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false"><div class="sub">Needed only when this save switches off a buy filter, the pre-market check or GTT stop-losses, or allows T1 sells or the DDPI confirmation.</div></div>`.
2. When the dialog opens (`index.html:2483-2510`): `$("f-off-word").value = "";`.
3. In the Save handler (`index.html:2522-2535`): `if($("f-off-word").value) body.confirm_off = $("f-off-word").value;` (sent as typed; the server compares exactly); in the `catch`, `if(String(e.message || "").startsWith("This save switches off")) $("f-off-word").focus();`.
4. The budget box (`index.html:905`): `step="1000"` becomes `step="1"`.
5. `HL_PILL` (`index.html:721`) gains `unknown: "warn", unreadable: "bad"`.

- [ ] **Step 1: Write the failing source tests** in `tests/test_stage9_old_page.py` (no browser, like `tests/test_ui.py:2905-2936`): the labelled box exists once; it is cleared on open and sent only when non-empty; the focus line matches the server's sentence prefix (read the prefix from the engine's own message so a change in either fails the test); the budget box is `min="1" step="1"`; `HL_PILL` names the two statuses; nothing else in `index.html` changed (compare a hash of the file with these five edits reverted).
- [ ] **Step 2: Run and see it fail,** then edit.
- [ ] **Step 3: Run the Part A task checks** and `node tools/next_check.js` (the old pages are served unchanged otherwise). Expected: pass.
- [ ] **Step 4: Commit.** `git commit -m "old page: a labelled OFF box for switching a safeguard off, round budgets allowed, the new health words coloured; nothing else changes before stage 10"`

### Task 7: Personal details out of the documents (D5)

**Read first:** D5, "Where the report did not match the code" 3.

**Files:**
- Modify: `docs/runbook.md`, `docs/superpowers/plans/2026-10-09-replay-and-demo.md` (line 2415 only)
- Create: `tests/test_docs_private_details.py`

**Changes:** in `docs/runbook.md`, every occurrence of the server's real public address becomes `<server-ip>` (12 places), with one sentence where it is first used (line 24): "`<server-ip>` is your server's reserved public address (Oracle console, Networking, Reserved public IPs); it is also the address registered with Groww." the real Windows user name in the key path becomes `<you>`, so the path reads `C:\Users\<you>\.ssh\oracle_agent`; the email on line 119 becomes `you@example.com`; the example public address on line 480 becomes `203.0.113.10:443` (a documentation address; it is only an example of a leak). In the old plan (`2026-10-09-replay-and-demo.md`), the same Windows user name becomes `<you>`. The two Windows scripts (`deploy/windows/*.ps1`) are not changed here (open question 1).

- [ ] **Step 1: Write the failing test** `tests/test_docs_private_details.py` over every git-tracked `*.md` under `docs/` and `README.md` (`git ls-files`; skip when git is missing, never fail for it): (a) no IPv4 address outside 127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 100.64.0.0/10 (Tailscale examples), 0.0.0.0, and the documentation ranges 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24 (`ipaddress` module; a four-number run with a part above 255 is not an address); (b) no `C:\Users\<name>` except `<you>`; (c) no email address outside `example.com`, `example.org`, `example.invalid`, `yourdomain.com` (and its subdomains), `resend.dev`, `anthropic.com`. The test names the file and line of each hit.
- [ ] **Step 2: Run and see it fail** (it lists the 12 runbook lines, line 119, line 480 and the old plan), then edit the two documents.
- [ ] **Step 3: Run the Part A task checks** (the runbook doc tests `tests/test_outcome_docs.py` and `tests/test_phone_docs.py` must still pass). Expected: pass.
- [ ] **Step 4: Commit.** `git commit -m "docs: the runbook uses placeholders for the server address, the Windows user name and the email address, and a test keeps such details out of the documents"`

### Task 8: Part A close: runbook words, the phone-side scan, the full suite, the roadmap

**Files:**
- Modify: `docs/runbook.md` (the safety switches table, `docs/runbook.md:100-110`, and section 8's approvals text, `docs/runbook.md:1140-1156`), `docs/superpowers/plans/2026-12-14-rebuild-roadmap.md` (row 9)
- Modify: `tests/test_stage9_approvals_halted.py` (the phone-side scan)

- [ ] **Step 1: The phone side gains nothing.** Add `test_the_phone_side_has_no_settings_or_approval_limit_power`: the text of `trading_agent/app_bridge.py`, `app_actions.py`, `app_api.py`, `app_views.py`, `app_requests.py`, `app_http.py` names none of `save_settings`, `update_settings`, `api_enable`, `api_budget`, `api_max_order`, `set_live_enabled`, `set_budget`, `set_max_order_pct`, `confirm_off`, `/api/settings`; the action service's route list is still exactly its six (read from its own source, as `tests/test_app_actions.py` does, if such a list exists; otherwise from `app_actions.py`'s route table).
- [ ] **Step 2: The runbook says the new rules** in plain words: the OFF word (which switches, exact capitals, only when switching to the less safe position, judged from the saved file), what is refused while stopped and what still works, and "Cancel the waiting raise" (post the current budget). `tests/test_outcome_docs.py`-style: add `test_the_runbook_names_the_stage9_rules` to `tests/test_stage9_settings_guards.py`, built from the engine's own sentences (`OFF_WORD`, the NeedsWord sentence prefix, the `Halted` sentence's "refusing to").
- [ ] **Step 3: Run everything once.** `python -m ruff check . && python -m mypy && timeout 900 python -m pytest -q -n auto --deselect tests/test_ops.py::test_ten_check_errors_give_no_fail_a_raising_tick_gives_one_and_a_clean_tick_gives_ok`, on a clean export. Expected: all pass. (No browser check for the engine part: `node tools/next_check.js` and `--stage5` to `--stage8b` are run once and must still pass, because the Overview reads `/api/health`.)
- [ ] **Step 4: Update the roadmap.** Row 9 becomes `9 | [Laptop: System health and Settings](2026-12-19-rebuild-9-health-settings.md) | Part A (engine) built: while stopped no Enable, no raise, no automatic trading on, no safeguard off (owner decision D1, 2026-12-19); the word OFF for a safeguard off (D3); health unknown and unreadable (D4); runbook placeholders (D5). Parts B and C to build | Stages 0, 1, 8b | Cloud session`. Add under "Engine changes the owner asked for outside the stages" nothing (these are stage 9's). Add a line under the roadmap's stage 3 and 4 note: "The phone's system feed now carries the health statuses unknown and unreadable (stage 9 Part A); the Android app shows any status word as text."
- [ ] **Step 5: Commit.** `git commit -m "docs: the runbook says what stopping refuses and what the word OFF guards; the phone side is checked to gain no settings power; roadmap row 9 records the engine part"`
- [ ] **Step 6: Part A is ready for review and push** (by the coordinator, not the implementer).

---

# Part B: the System health page (Tasks 9 to 12)

**Part B task checks:** `python -m pytest tests/test_next_health.py tests/test_next_health_safety.py tests/test_stage9_health.py tests/test_health.py tests/test_next_pages.py tests/test_next_shell.py tests/test_next_components.py tests/test_next_tokens.py tests/test_next_clock_guard.py tests/test_next_date_independence.py tests/test_next_screener.py tests/test_next_screener_safety.py tests/test_next_replay_safety.py -q` (the Node harnesses run under `TZ=America/New_York` and `TZ=Asia/Kolkata`); the same command as uid 65534 (`setpriv --reuid 65534 --regid 65534 --clear-groups`, run from the repository); `python -m ruff check .`; `python -m mypy`; `node tools/next_check.js`, `--stage5`, `--stage6`, `--stage7`, `--stage8`, `--stage8b` (and `--stage9` once Task 12 adds it). Run all of it twice: on the working tree and on a clean export. Expected: all pass; each `next_check` exits 0 and writes nothing without `--shots`.

### Task 9: The health service and the read-only scan rules

**Read first:** "Engine facts" 3, 4, 7, 8; "Shell facts"; the screener rules in `tests/test_next_shell.py:307-323` (the pattern to copy).

**Files:**
- Create: `trading_agent/ui/next/services/health-service.js`, `tests/next_health_harness.js`, `tests/test_next_health.py`, `tests/test_next_health_safety.py`
- Modify: `trading_agent/ui/next/index.html` (script after `screener-service.js`), `tests/test_next_shell.py`, `tests/next_shell_harness.js` (rules, mutation cases, script order), `tests/test_next_date_independence.py` (harness list)

**Interfaces:**
- `IDEV.HealthService` (`create(Api)` for tests): `health()`, `freshness()`, `integration()`, `approvals()`, each one `Api.get` of `/api/health`, `/api/freshness`, `/api/integration`, `/api/approvals`; nothing cached or retried; no other method. Halt and day brake come from `IDEV.App.stateData({maxAgeMs: 20000})` (the shell's shared read), never a second `/api/state` read.
- Scan rules (both languages): no file `pages/health*.js` contains `post(`, `settingsPost`, `replayPost`, `replayGet`, `Api.`, `fetch`, `/api/`, `localStorage`, `sessionStorage`, `document.cookie`, `<form`, `<iframe`; `health-service.js` calls only `Api.get(` with those four literal paths.

- [ ] **Step 1: Write the failing safety test** `tests/test_next_health_safety.py` (the `Rig` and `_forbid` of `tests/test_next_screener_safety.py`, `FORBIDDEN_APP_METHODS` imported from `tests/test_next_replay_safety.py`): each of the four GETs is answered 200 by its `App` method (spies) and by nothing in `FORBIDDEN_APP_METHODS` (`approvals` is called with `"state"` only: the spy checks the argument), `GrowwBroker.__init__`, `runner.make_groww`, `killswitch.engage`, `anthropic.Anthropic.__init__` never fire; with `state/HALT` written all four still answer 200; the bytes of `.env`, the approvals files and `state.json` are unchanged.
- [ ] **Step 2: Write the failing harness checks:** the service's keys are exactly the four; each makes exactly one `GET` of its path.
- [ ] **Step 3: Extend both scans** with the rules above; mutation cases that must fail: `Api.post(` in `health-service.js`; `"/api/health"` in `pages/health.js`; `settingsPost(` in a health page file; `"/api/" + "health"`.
- [ ] **Step 4: Run and see it fail,** then implement the service and its tag.
- [ ] **Step 5: Run the Part B task checks.** Expected: pass.
- [ ] **Step 6: Commit.** `git commit -m "next: the System health page's read-only service and scan rules that keep its files from sending anything"`

### Task 10: Fixtures from the real engine, and the pure health model

**Read first:** D4; "Engine facts" 3, 4, 7, 8, 11; Task 5's interfaces.

**Files:**
- Create: `tests/next_health_answers.py`, `tests/fixtures/next/health.json`, `trading_agent/ui/next/pages/health-model.js`
- Modify: `trading_agent/ui/next/index.html`, `tests/next_health_harness.js`, `tests/test_next_health.py`, `tests/test_next_pages.py` (invented-names list), `tests/next_shell_harness.js`, `tests/fixtures/next/README.md`

**Interfaces:**
- `tests/next_health_answers.py`: `NOW = datetime(2026, 12, 15, 11, 0, tzinfo=IST)` (a Tuesday, market open) and `EVENING = 20:00` the same day; `build(root) -> dict`. Each state writes its own files into its own folder and takes every answer through the real code: `health.report(settings, now, holidays=FakeCalendar(...))`, `safety.freshness`, `App.integration()` with `app.clock` fixed, `App.approvals("state")` with `LIVE_APPROVAL` on and `live_approval.scorecard_for` replaced by a fake, `App.snapshot()` cut to `{now, halt, day_brake, live_orders, settings: {real_orders_persisted, auto_trade_persisted}}` (as `tests/next_strategy_answers.py:277-281`) with `ui._now` patched. No network, no Groww, no AI (the trip-wires of Task 9 on during the build).
- Fixture keys (each `{health, freshness, integration, approvals, state}`, `__error` for a failed read): `healthy`, `late`, `failing` (NSE back-off), `unknown` (no heartbeat), `unreadable` (garbage heartbeat and pre-market result), `closed_seen` (20:00, heartbeat 2 min old), `closed_dead` (20:00, heartbeat 6 h old), `halted`, `day_brake`, `day_brake_unknown`, `damaged_money` (a broken `live_budget.json`: `buys_off`), `canary_failed`, `canary_skipped` (2 passed, 5 skipped), `logins_amber`, `logins_red`, `logins_stopped`, `cooldown`, `token_expired`, `nothing_recorded` (an empty state folder), `failed_reads` (every read `__error` 500), `hostile` (an error text and a step detail carrying `<img src=x onerror=alert(1)>`).
- `IDEV.HealthModel` (pure):
  - `summary(health, freshness, state) -> {state, needsYou: string, tone, lines: [string]}`: "Needs you: <needs_you>" from the engine's `needs_you`, "Not available" when missing; never a number the model adds up.
  - `banners(state, approvals, health) -> [{tone, text}]`: the halt sentence (`halt.text`) with "Only python -m trading_agent kill-switch --release, run on the server, undoes this."; the day brake (on, or "cannot be measured: counted as on" from `unknown`); `approvals_error` and `buys_off` as the engine wrote them.
  - `sources(health) -> {groups: [{status, title, rows}]}` in the engine's order (`sources` is already sorted, `health.py:373`), each row `{name, status: status_text, tone, lines}` with `tone` a fixed table from the engine's `status` (failing, unreadable: loss; unknown, late: warning; ok: profit; off: none); an unrecognised status reads as its own `status_text` with the warning tone (never "ok").
  - `watch(health, freshness, now) -> {title, status, lines}`: the watch row's own words and "Last seen <Format.ist(last_success)> (<age>)" whenever `last_success` is set, whatever the market.
  - `canary(integration, health, now) -> {line, counts: "2 passed, 5 skipped"|"Not available", steps: [{name, word: "passed"|"failed"|"skipped", detail}], block}`: `word` from each step's own `skipped` and `ok`; `block` the engine's `canary` reason; "Run it again from Settings, Tools" as a link `#health?tab=settings&card=tools` (sends nothing).
  - `groww(health, now) -> {sent, limit, level, meter: {value, max, low, high}|null, token: [lines], cooldown, last: [rows], note}`: every number is the engine's; the meter takes `sent`, `limit`, `warn_at`, `red_at` as given (a `<meter>` element draws it; no percentage is shown); `unreadable` says "The login log could not be read: the count below may be too low."; the token lines say "Saved token created <…>, expires <…> (from the saved file). This page cannot tell whether Groww still accepts it; it never logs in to Groww."
- [ ] **Step 1: Write the builder and the failing fixture tests** in `tests/test_next_health.py`: rebuild and `assert_same`; shapes equal the engine's (`set(row) == set(health._row(...))`, counts keys equal `STATUS_ORDER`); `needs_you` equals the sum of the four counts in every state; the builder never builds a Groww broker or opens a socket; `health.json` in the invented-names test.
- [ ] **Step 2: Write the failing harness checks:** `unknown` and `unreadable` are never drawn with the profit tone and are listed first after failing; `closed_dead` shows "No heartbeat since" and "Last seen"; `canary_skipped` reads "2 passed, 5 skipped" and each skipped step says "skipped"; `nothing_recorded` gives no "ok" line that the engine did not send; a missing `needs_you` reads "Not available"; `hostile` survives as text; no output holds "NaN", "undefined", "null", "Paper trading only".
- [ ] **Step 3: Run and see it fail,** then implement `health-model.js`, its tag and the README entry.
- [ ] **Step 4: Run the Part B task checks.** Expected: pass.
- [ ] **Step 5: Commit.** `git commit -m "next: System health fixtures built by the real engine with fakes, and the pure health model: the engine's statuses and counts, unknown and unreadable never shown as fine"`

### Task 11: The System health page, its polling, and the Overview chip

**Files:**
- Create: `trading_agent/ui/next/pages/health.js`, `trading_agent/ui/next/styles/health.css`
- Modify: `trading_agent/ui/next/index.html`, `trading_agent/ui/next/pages/overview-model.js` (`sourcesChip`, lines 145-152, and the "needs you" chip, lines 177-178), `tests/next_health_harness.js`, `tests/test_next_health.py`, `tests/next_pages_harness.js`, `tests/test_next_pages.py`, `tests/next_shell_harness.js`

**Interfaces:**
- `IDEV.HealthPage.create(deps: {Health, Model, Loader, Address, App, doc, win, now, setInterval, clearInterval, hidden}) -> {render(el), leave()}` registered as `health`, replacing "Not built yet". With `tab=settings` in the address it hands over to `IDEV.SettingsPage` (Part C; until then the Settings tab reads "Settings is built in Part C of stage 9." and sends nothing). Tabs: `button[data-tab="health"]`, `button[data-tab="settings"]` with `aria-selected`, kept in the address.
- Sections in order: `hl-summary` (needs you, the banners), `hl-watch`, `hl-canary`, `hl-sources` (every row, grouped by status, failing first), `hl-groww` (the login meter, token lines, cool-down, last requests), `hl-note` (the engine's `note`). Refresh button reads all four once. While visible, everything is read again every 60 seconds (`App.makePoller`, stopped while hidden, on `leave()`); a failed read keeps the last answer with "Could not refresh at <time>. Try again." and a Retry; never retried by itself.
- Overview: `sourcesChip` uses the engine's `needs_you` ("<n> need you", loss tone when `failing` or `unreadable` > 0, warning otherwise, "None need you" only when `needs_you === 0`); the "needs you today" chip links to `#health` with the same words. Its tests change accordingly (the old words "None failing" go).
- [ ] **Step 1: Write the failing page checks** (fake root, fake service from the fixtures, fake timers): each fixture state draws its own words; `halted` shows the halt sentence and the release line; `day_brake_unknown` says it counts as on; `damaged_money` shows the engine's `buys_off`; a 60-second tick makes exactly four reads; a hidden tab makes none; a failed read is not retried; the Settings tab writes `tab=settings` and sends nothing; no `<form>`, `<iframe>` or storage; the header's Stop button is untouched.
- [ ] **Step 2: Run and see it fail,** then implement (tokens only; dense: 12 px padding, 32 px rows; the meter labelled "Groww token requests today: <sent> of <limit>").
- [ ] **Step 3: Run the Part B task checks.** Expected: pass.
- [ ] **Step 4: Commit.** `git commit -m "next: the System health page: what needs you, the watch service as last seen, the pre-market check with skipped steps, every source, Groww logins; the Overview counts what needs you from the engine"`

### Task 12: Part B close: the browser check, pictures, README, full suite, roadmap

**Files:**
- Modify: `tools/next_check.js`, `tests/test_next_shots_guard.py`, `docs/superpowers/plans/2026-12-14-rebuild-roadmap.md` (row 9)
- Create: `docs/design/rebuild/stage9/README.md`, `tests/test_next_stage9_folder.py`

- [ ] **Step 1: Extend the check:** `node tools/next_check.js [--shots] --stage9`, built like `--stage8b` (strict request rules; `OUT9 = docs/design/rebuild/stage9`, `STAGE9_FILES = /^health-[^/\\]*\.jpg$/`, `STAGE9_SHOTS` for a scratch folder; `shotsPlan` refuses every other stage's folder for `--stage9` and `stage9` for every other flag; two stage flags at once are refused). Every `/api/` GET is answered from `health.json` through `page.route`; any POST, PUT or DELETE fails the run, as does a GET without a fixture or another origin. States: every fixture key; widths 1440 for all, `healthy` and `unknown` also at 1024, 768, 412 and 390 (the phone rules of `--stage8b`: no text cut off or under another box, no sideways page scroll). Fail on "NaN", "undefined", "null", "Paper trading only", an `unknown` or `unreadable` row drawn with the profit tone, the mode badge missing, a section still loading after 5 s, contrast below 4.5:1, a target under 44 px, duplicate ids. Request-log assertions: one read each on open; four more after 60 s; none while hidden; none after leaving.
- [ ] **Step 2: Run it,** then `--shots`: exit 0; pictures `health-<state>-<width>.jpg` (quality 32) under 6 MB together.
- [ ] **Step 3: Guard the folder** (`tests/test_next_stage9_folder.py` as `tests/test_next_stage8b_folder.py`) and the shots guard pairs.
- [ ] **Step 4: Write `docs/design/rebuild/stage9/README.md`:** how the pictures are made, the states, what the check asserts, and **Known limits**: nothing here checks whether Groww accepts the token (only the saved token's times); the login count is this machine's log only; the watch row knows only its heartbeat file; a run with skipped pre-market steps still counts as passing for the buy block (engine rule, unchanged); the old Health tab stays until **stage 10**; the phone app shows the new statuses as words only after its own update.
- [ ] **Step 5: Run everything once** (the full suite command of the Rules, on a clean export).
- [ ] **Step 6: Roadmap** row 9: "Parts A and B built (System health awaiting the owner's look; browser check --stage9, N pictures in docs/design/rebuild/stage9/). Part C to build". Commit: `git commit -m "next: browser check and pictures for System health"`.
- [ ] **Step 7: Show the owner** `health-unknown-1440.jpg`, `health-closed_dead-1440.jpg`, `health-canary_skipped-1440.jpg`, `health-halted-1440.jpg` and ask whether the page says what they need to know.

---

# Part C: the Settings page (Tasks 13 to 20)

**Part C task checks:** the Part B command plus `tests/test_next_settings.py tests/test_next_settings_safety.py tests/test_stage9_settings_guards.py tests/test_stage9_approvals_halted.py tests/test_live_approval_api.py`; as uid 65534; ruff; mypy; every `next_check` mode including `--stage9` (and `--stage9s` once Task 20 adds it); twice (tree and clean export). The full suite runs only in Task 20.

### The seven sending addresses (the third list)

Proposed paths, one by one:

| Path | Decision | Why |
|---|---|---|
| `/api/settings` | **Yes** | Every card but Enable, budget and the tools saves through it; the server judges REAL, OFF, stopped and every value (Tasks 2, 4). |
| `/api/approvals/enable` | **Yes** | D2: Enable and "Back to the practice run" move here; the server checks ENABLE, the scorecard, the flags and the stop (Task 3). |
| `/api/approvals/budget` | **Yes** | D2: the budget card; RAISE and the 10-minute wait at the server; no raise while stopped. |
| `/api/approvals/max-order` | **Yes** | D2: the per-order limit; capped at 20 % by the server; no raise while stopped. |
| `/api/integration/run` | **Yes** | The only way, besides the command line, to clear a failed pre-market check once its cause is fixed (new buys stay paused until a check passes, `integration.py:457-474`). Read-only requests; refused while stopped (`HALT_REFUSED_POSTS`); one at a time. Behind a confirmation that says it makes live reads and, with the Claude step on, one tiny paid call. |
| `/api/digest/preview` | **Yes, rules only** | The Daily emails card's preview; nothing is sent to anyone. The service always sends `summary: false`, so no Ollama or Claude call can be made from the new page; only the subject and the plain text are shown (never the HTML, so no frame). |
| `/api/reset` | **Yes** | "Forget seen deals", behind a confirmation that says exactly what it deletes and that it cannot be undone; refused while stopped by the server. |
| `/api/groww-test` | **No** | It may log in to Groww (a token request counted against the 150 a day) only to say "connected". The command line `python -m trading_agent groww-check` does this and more; the Health page shows the saved token's times; Portfolio's refresh already reads Groww when asked. One fewer way to reach Groww. |

### Task 13: The settings allow-list, `settingsPost`, the service, the scans, and the engine-boundary safety tests

**Read first:** the table above, "Engine facts" 1, 4 to 6, 8 to 10, `api-client.js` (all of it), `tests/test_next_shell.py:223-291` (the six-path and replay scans to copy), `tests/test_next_replay_safety.py:31-35`, `152-166`.

**Files:**
- Modify: `trading_agent/ui/next/services/api-client.js`, `trading_agent/ui/next/index.html`, `tests/test_next_shell.py`, `tests/next_shell_harness.js`, `tests/test_next_date_independence.py`
- Create: `trading_agent/ui/next/services/settings-service.js`, `tests/test_next_settings_safety.py`, `tests/next_settings_harness.js`, `tests/test_next_settings.py`

**Interfaces:**
- In `api-client.js`, beside the other two lists, nothing else changed:

```js
// Settings (stage 9): its own frozen list, apart from the six and from Replay's. A settings change goes only to one of these
// seven exact paths (exact match: no trimming, no case change, no decoding, no query). Only services/settings-service.js calls it.
var SETTINGS_POSTS = Object.freeze([
  "/api/settings",
  "/api/approvals/enable",
  "/api/approvals/budget",
  "/api/approvals/max-order",
  "/api/integration/run",
  "/api/digest/preview",
  "/api/reset"
]);
```

  `create()` returns `settingsPost(path, body)`: only a path in `SETTINGS_POSTS` (`indexOf`, exact), a plain-object body, the same `send` (same-origin, no redirect, no cache, the limit). Its failure is `{status, message, needsWord}` where `needsWord` is `"REAL"` or `"OFF"` exactly when the engine's JSON carries that `needs_word`, else null. The frozen export gains `settingsPost`. `post` still refuses all seven (none is in `POST_PATHS`).
- `IDEV.SettingsService` (`create(Api)`; default uses `IDEV.Api`):
  - `save(card, changes, words)`: `card` one of `order`, `safeguards`, `alerts`, `watch`, `emails`, `checks`; `CARD_KEYS` (frozen) gives each card its keys only: `order: [auto_trade]`; `safeguards: [price_band_filter, asm_gsm_filter, results_blackout_filter, pledge_filter, integration_check, groww_gtt_stops, groww_sell_t1, groww_ddpi_confirmed]`; `alerts: [notify_email_to, notify_webhook_url, heartbeat_url, telegram_bot_token, telegram_chat_id, telegram_alerts, telegram_commands]`; `watch: [watch_investors, watch_source, bse_deals, flows_breadth, tradingview_screener]`; `emails: [digest_morning_on, digest_evening_on, digest_morning, digest_evening, digest_writer, digest_bulletin, digest_charts]`; `checks: [integration_claude]`. A key outside the card's list, or a value of the wrong type, refuses with `{status: 0, …}` and sends nothing. `words` may hold only `{real: true}` and `{off: true}`, which add `confirm_real: "REAL"` and `confirm_off: "OFF"`; the words are constants in this file, sent only when the caller passes `true` after a confirmed dialog. `groww_live_orders`, `market`, `paper_starting_cash`, `forward_start`, `allowed_hosts`, `watch_investor` can never be sent.
  - `enable({typed: true})` → `{enabled: true, confirm: "ENABLE"}`; `disable()` → `{enabled: false}`; `budget(amount, {raise: bool})` (`amount` a whole number ≥ 1) → `{budget, confirm?: "RAISE"}`; `maxOrder(pct)` (a number > 0 and ≤ 20) → `{pct}`; `runCheck()` → `{}`; `preview(kind)` (`morning`|`evening`) → `{kind, summary: false}` with a 60-second limit; `forget()` → `{}`. No other method; nothing cached or retried.
- Scans (both languages): `SETTINGS_POSTS` defined once, frozen, exactly the seven, used only as `.indexOf(`; `settingsPost` and the seven literals appear only in `api-client.js` and `settings-service.js` (comments included); in the service every call is `Api.settingsPost(` with one of the seven literals; `SettingsService` is named only in `settings-service.js`, `pages/settings*.js` and `pages/health.js` (which only passes it on); no file `pages/settings*.js` contains `fetch`, `Api.`, `/api/`, `post(`, `replayPost`, storage, `<form`, `<iframe`; the word literals `"REAL"`, `"OFF"`, `"ENABLE"`, `"RAISE"` appear in the Settings files only in `settings-service.js` (the sent constants) and as the `typed:` option of a dialog in `pages/settings*.js`; no Settings file names `groww_live_orders` or `GROWW_LIVE_ORDERS`. Every existing rule stays.

- [ ] **Step 1: Write the failing safety tests** in `tests/test_next_settings_safety.py` (the real handler on 127.0.0.1, the `Rig` and `_forbid` of the earlier stages, with each path's own method left unpatched and spied):
  - `test_the_clients_settings_list_is_exactly_seven_engine_routes`: parse `SETTINGS_POSTS`; each is a `_post` branch of `ui.py` (read the source), none is in `POST_PATHS`, `/api/groww-test` is not in it.
  - `test_each_settings_post_reaches_only_its_own_method`: one POST per path with a valid body; each reached its own `App` method (`save_settings`, `approvals` with `enable`/`budget`/`max-order`, `run_integration` with `integration.run_and_record` replaced by a fake, `digest_preview`, `reset`) and nothing else in `FORBIDDEN_APP_METHODS`; `GrowwBroker.__init__`, `runner.make_groww`, `killswitch.engage`, `killswitch.release`, `anthropic.Anthropic.__init__` never fire; `preview` with `summary: false` builds no AI writer.
  - `test_while_stopped_the_settings_paths_refuse_exactly_what_the_owner_decided`: HALT written; Enable, a raise, a per-order raise, `auto_trade` on, a safeguard off, run check and forget → 403; disable, lower, a safe save, a preview → 200.
  - `test_groww_live_orders_cannot_be_written_through_any_settings_path`: `{"groww_live_orders": true}` and `{"GROWW_LIVE_ORDERS": "true"}` on every path change no file.
- [ ] **Step 2: Write the failing harness checks:** the seven forms send; near misses send nothing (`/api/settings/`, `/api/Settings`, `/api/settings?x=1`, `/api/approvals/enable/`, `/api/groww-test`, `/api/kill-switch`, `/api/approvals/approve`, `//evil.example/api/settings`, `/api/reset ` with a space, an encoded slash); `post` refuses the seven; `replayPost` refuses the seven; `needsWord` is `"REAL"` or `"OFF"` only for those exact strings (`"real"`, `"OFF "`, `1` give null); the service: a key of another card sends nothing; `words` other than `{real: true}`/`{off: true}` sends nothing; `preview` always sends `summary: false`; `budget(100000.5)` and `maxOrder(21)` send nothing.
- [ ] **Step 3: Extend both scans,** mutation cases that must fail: an eighth path; the list not frozen; written twice; `"/api/settings"` in `pages/overview.js`; `settingsPost(` in `pages/deals.js`; `Api.settingsPost("/api/groww-test"`; `"/api/" + "reset"`; `"REAL"` in `pages/settings-model.js` outside `typed:`; `groww_live_orders` in the service.
- [ ] **Step 4: Run and see it fail,** then implement.
- [ ] **Step 5: Run the Part C task checks.** Expected: pass.
- [ ] **Step 6: Commit.** `git commit -m "next: a third, separate frozen list of the seven settings sending addresses, the settings service that sends each card's own keys only, both scans, and tests that each address reaches only its own engine method"`

### Task 14: Fixtures from the real engine, and the pure settings model

**Read first:** D1 to D3, "Engine facts" 1 to 5, 8 to 10, Task 2's `safeguards_persisted`, Task 13's service.

**Files:**
- Create: `tests/next_settings_answers.py`, `tests/fixtures/next/settings.json`, `trading_agent/ui/next/pages/settings-model.js`
- Modify: `trading_agent/ui/next/index.html`, `tests/next_settings_harness.js`, `tests/test_next_settings.py`, `tests/test_next_pages.py`, `tests/next_shell_harness.js`, `tests/fixtures/next/README.md`

**Interfaces:**
- `tests/next_settings_answers.py`: `NOW` as Task 10; an `App(settings, dotenv=<tmp>/.env)` with a local broker (never `groww`); `.env` texts written per state; `live_approval.scorecard_for` replaced by fakes (green or not); every POST answer taken through the real handler on 127.0.0.1 with the trip-wires of Task 13. Keys: `state_plain` (recommendations only, real orders off), `state_real_off` (real orders on in the file, automatic off), `state_armed` (both on), `state_halted`, `state_mixed` (a safeguard that reads differently on Windows: `on: null`), `state_unreadable_env`, `state_bad_email` (an old bad `NOTIFY_EMAIL_TO`); `appr_off`, `appr_dry_not_green`, `appr_dry_green_no_flag`, `appr_dry_green`, `appr_live`, `appr_pending_raise`, `appr_damaged_budget`; answers `save_ok`, `save_needs_real`, `save_needs_off`, `save_halted_auto`, `save_halted_off`, `save_bad_email`, `save_bad_webhook`, `save_warning` (file saved, memory not), `enable_ok`, `enable_not_green`, `enable_auto_on`, `enable_flag_off`, `enable_halted`, `disable_ok`, `budget_lower`, `budget_raise_no_word`, `budget_raise_ok` (pending), `budget_halted`, `max_ok`, `max_over_20`, `max_halted`, `run_started`, `run_running`, `run_halted`, `preview_morning` (offline sample: the engine's own "not available" sections), `preview_busy`, `forget_ok`, `forget_halted`; `__error` 500 and a timeout marker for the page tests. One investor name and one engine error carry the hostile markup.
- `IDEV.SettingsModel` (pure):
  - `orderMode(state, view) -> {current, options: [{value, label, sub}], needsReal: boolean, disabled: {auto: string|null}, note}`: the automatic option's label from the engine's flags: with `real_orders_persisted` "Automatic: the agent places REAL orders on Groww by itself" (never "Paper trading"), else "Automatic practice: the agent trades practice money"; `needsReal` when the save would leave the file armed (`real_orders_persisted` and choosing automatic, or already armed); `disabled.auto` "Trading is stopped. Switching automatic trading on is refused until it is released on the server." when halted.
  - `enableCard(approvals, view) -> {state: "off"|"dry"|"live"|"error", criteria, canEnable, why, liveLine}`: `canEnable` only when the engine says `on`, `mode === "dry"`, `scorecard.green === true`, `live_orders_flag === true`, `auto_trade === false` and not halted; `why` the first unmet one in the engine's own words; `off` reads "Live approvals are switched off (LIVE_APPROVAL=false in .env). Turn them on in .env on the server, then restart the watch and the dashboard."
  - `budgetCard(approvals, view, typed: {budget, pct}) -> {budget, maxOrder, pct, pending, budgetCheck: {ok, raise: boolean, amount|null, message}, pctCheck: {ok, raise: boolean, pct|null, message}, cancelRaise: boolean}`: amounts as the engine sent them (`Format.inr`); `parseRupees(text)` accepts digits with Indian or Western commas and spaces ("1,00,000", "100,000", "100000"), whole rupees only, ≥ 1; `raise` by comparing the typed number with the engine's `budget.budget` (a comparison, allowed); `pending` "Raise to <amount> takes effect at <IST>"; `cancelRaise` true when a raise is waiting (sends the current budget); raising off while halted.
  - `safeguards(state, view, picked) -> {rows: [{env, label, guards, on: true|false|null, word}], changes, needsOff, needsReal, disabledOff}`: rows from `safeguards_persisted` only (never memory); `on: null` reads "Not known (the file reads differently on Windows and Linux)"; `changes` maps only the switches the person changed to the engine's `on_value` or its opposite; `needsOff` when any change moves a row from `on: true` or `null` to off; switching off disabled while halted.
  - `alerts`, `watch`, `emails`, `checks` view models: secrets as "Saved" / "Not set" and a replace box (never shown back); "Remove" sends `""`; the webhook is shown as "A webhook is saved" only, never its address; investors one per line, sent as a comma list (as the old page, `index.html:2524`); `digest_morning`/`evening` as `HH:MM`; TradingView off and explained when `tradingview_allowed === false`.
  - `readOnly(state) -> [{label, value, how}]`: real orders (`GROWW_LIVE_ORDERS`, from `connections.groww_live_orders`, ".env only: GROWW_LIVE_ORDERS=true, then restart the watch and the dashboard; no dashboard can change it"), market, broker, Groww keys present, Claude key present, email sender present, practice starting cash ("changed in stage 9b"), the kill switch ("released only by python -m trading_agent kill-switch --release on the server").
  - `dialogFor(kind, view) -> {title, body, rows, typed|null, confirmLabel}` for every guarded send (Tasks 15 to 19 list them); `typed` is `"REAL"`, `"OFF"`, `"ENABLE"`, `"RAISE"` or null; never a default value.
  - `outcome(answer|failure) -> {tone, text, reread: boolean, askWord: "REAL"|"OFF"|null}`: the engine's words; `status 0` with a timeout "The answer did not arrive in time. The change may have been saved; the page reads the engine again." and `reread`; `needsWord` turns into `askWord` (a new dialog, never an automatic resend).
- [ ] **Step 1: Write the builder and the failing fixture tests** (rebuild-and-compare; `safeguards_persisted` rows match `config.SAFEGUARDS`; every POST answer's JSON is the handler's own; the builder never builds a Groww broker or opens a socket).
- [ ] **Step 2: Write the failing harness checks:** the automatic option never reads "Paper trading" when `real_orders_persisted`; `parseRupees` cases (including "1,00,000" → 100000, "100000.5", "-5", "1e5", "" refused); a raise is said from the engine's budget, not a guess; `state_halted` disables exactly auto on, Enable, raises, safeguards off, run check and forget, and nothing else; `state_mixed` shows "Not known" and needs OFF to switch it off; no dialog model has a `value` or a default for the typed box; every text survives hostile markup; no output holds "NaN", "undefined", "null", "Paper trading only".
- [ ] **Step 3: Run and see it fail,** then implement.
- [ ] **Step 4: Run the Part C task checks.** Expected: pass.
- [ ] **Step 5: Commit.** `git commit -m "next: Settings fixtures built by the real engine with fakes, and the pure settings model: each card from the engine's own flags, the words a save needs, what stopping turns off"`

### The guarded send (every card's Save in Tasks 15 to 19 follows it)

1. The press disables the card's Save (visibly) and reads `IDEV.App.stateData({fresh: true})` and, for the approvals cards, `GET /api/approvals` once more.
2. The model is rebuilt from that fresh read. If the change is no longer possible (stopped meanwhile, approvals switched off, the engine's budget changed), nothing is sent and the card says why.
3. If a word is needed, `ConfirmationDialog.open(dialogFor(...))` with `typed` the word; the box starts empty; the dialog carries the shell's Stop; Cancel, Escape and leaving send nothing. Two words (an armed file and a safeguard off) are asked in two dialogs, OFF first, before anything is sent. A Save that needs no word still opens a dialog only where the card says so.
4. Exactly one request through the service. The words are passed as `true` flags and turned into the constants by the service; nothing typed is kept by the page after the dialog closes.
5. The answer: success shows the engine's words, then the page reads `/api/state` (and `/api/approvals`) again and redraws. A refusal shows the engine's words. A `needsWord` answer (the file changed under the page) says "The engine asks for <word>: the saved settings are not what this page showed." and redraws from a fresh read; the person presses Save again; nothing is resent by itself. A timeout says it may have been saved and re-reads; never resent.

### Task 15: The Order mode card and the Enable real orders card

**Files:**
- Create: `trading_agent/ui/next/pages/settings.js` (the view, the tabs' Settings side, the guarded send), `trading_agent/ui/next/pages/settings-orders.js`, `trading_agent/ui/next/styles/settings.css`
- Modify: `trading_agent/ui/next/pages/health.js` (hand-over to `IDEV.SettingsPage`), `trading_agent/ui/next/index.html`, `tests/next_settings_harness.js`, `tests/test_next_settings.py`, `tests/next_shell_harness.js`

**Interfaces:**
- `IDEV.SettingsPage.create(deps: {Settings, Model, Loader, Address, Dialog, Toast, App, Approvals, doc, win, now}) -> {render(el), leave()}`; sections `st-order`, `st-enable`, `st-budget`, `st-safeguards`, `st-alerts`, `st-watch`, `st-emails`, `st-tools`, `st-appearance`, `st-readonly`, each its own card with its own Save; `card=<id>` in the address scrolls to one.
- **Order mode** sends `{auto_trade}` (+ `confirm_real`). Choosing automatic opens a dialog every time: title "Let the agent trade by itself?"; with real orders on in the saved file: body "The agent will place REAL orders on Groww by itself, without asking you, until you switch this off. The watch service starts doing it at its next start.", rows Real orders (saved file), Automatic trading now, typed `REAL`, confirm label "Let the agent place real orders"; without: body "The agent will trade practice money by itself.", no typed word (the server asks none). Choosing Recommendations only sends at once (a safer change) with the REAL word only when the file stays armed (S52). Stopped: automatic is disabled with the model's reason; Recommendations only works.
- **Enable real orders** shows the engine's scorecard criteria, the mode, "After this, Place sends real orders to Groww, still only after your Review and Place." Enable opens: title "Enable real orders?", rows Mode now, Scorecard, GROWW_LIVE_ORDERS, Automatic trading, typed `ENABLE`, confirm label "Enable real orders"; sends `enable`. "Back to the practice run" (live mode) opens a plain confirmation and sends `disable`. Stopped: Enable disabled with the reason; Back works.
- [ ] **Step 1: Write the failing checks** (fake service, fake dialog that records its options, the fixtures): the REAL dialog has an empty box and `typed: "REAL"`; Cancel sends nothing; confirm sends exactly `{auto_trade: true, confirm_real: "REAL"}` once; a second press while it is out sends nothing; `save_needs_real` (the file changed) shows the engine's words and sends nothing more; `state_halted` disables automatic and Enable and keeps Back; Enable is off unless `canEnable`; `enable_not_green` shows the engine's criteria text; the dialog options never contain a pre-filled value; the typed word is not in the DOM after the dialog closes; the shell's Stop is inside every dialog (`emergency` not false); the words "Paper trading only" never appear; `GROWW_LIVE_ORDERS` is shown read-only with its `.env` line.
- [ ] **Step 2: Run and see it fail,** then implement.
- [ ] **Step 3: Run the Part C task checks.** Expected: pass.
- [ ] **Step 4: Commit.** `git commit -m "next: Order mode and Enable real orders on their own Settings cards, with the same words and server checks as today, a fresh read before every send, and Stop inside every dialog"`

### Task 16: The budget and per-order limit card

**Files:**
- Modify: `trading_agent/ui/next/pages/settings-orders.js`, `tests/next_settings_harness.js`, `tests/test_next_settings.py`

**Interfaces:**
- Shows "At work <used> of a <budget> budget · <remaining> free · one order at most <max_order> (<max_order_pct> %)" (the engine's figures), a waiting raise with its time and a "Cancel the waiting raise" button, `approvals_error` and `buys_off` as the engine wrote them. Two boxes, each with its own Save: the budget (`type="text" inputmode="numeric"`, empty at first, the engine's figure beside it, any whole number, round numbers welcome) and the per-order limit (a number above 0 and at most 20).
- Budget Save: a lower or equal amount opens a plain confirmation (rows: now, new) and sends `budget(amount)`; a higher amount opens title "Raise the budget?", body "The most real money the offers may have at work rises to <new>. It takes effect 10 minutes after you confirm.", typed `RAISE`, and sends `budget(amount, {raise: true})`. Cancel the waiting raise sends `budget(current)` after a plain confirmation. Per-order Save: lower or equal sends after a plain confirmation; higher opens a plain confirmation that says "takes effect at once" (the server asks no word today; open question 2).
- Stopped: raising either is disabled with the reason; lowering and cancelling work.
- [ ] **Step 1: Write the failing checks:** "1,00,000" saves 100000; the budget Save never sends the per-order limit and the per-order Save never sends the budget (so a per-order change can no longer cancel a waiting raise, as the old card's one Save does, `index.html:917-918`); a raise sends exactly one `budget` with `confirm: "RAISE"` after the dialog; `budget_raise_ok` shows the engine's time; `max_over_20` shows the engine's words; `appr_damaged_budget` shows them and keeps the Saves off; `state_halted` keeps lowering on.
- [ ] **Step 2: Run and see it fail,** then implement.
- [ ] **Step 3: Run the Part C task checks.** Expected: pass.
- [ ] **Step 4: Commit.** `git commit -m "next: the budget and the per-order limit, each with its own Save: round numbers, RAISE for a raise, cancel a waiting raise, no raise while stopped"`

### Task 17: The Safeguards card

**Files:**
- Create: `trading_agent/ui/next/pages/settings-safeguards.js`
- Modify: `trading_agent/ui/next/index.html`, `tests/next_settings_harness.js`, `tests/test_next_settings.py`, `tests/next_shell_harness.js`

**Interfaces:**
- One row per `safeguards_persisted` entry: the label, what it guards, "On (protects)" / "Off" / "Not known", a switch (`button[aria-pressed]`, the safe position labelled as such for every row, including the T1 guard and the DDPI warning). Save sends only the rows the person changed, through `save("safeguards", changes, words)`. A change that switches any row off opens title "Switch off <labels>?", body naming each and what it stops guarding, typed `OFF`, confirm label "Switch off"; an armed file adds the REAL dialog after it. Switching on sends after a plain confirmation (no word). GTT stop-losses' row adds the engine's own note that it places real stop-loss orders at Groww while real orders are on (`snapshot.live_orders`).
- Stopped: switching off disabled with the reason; switching on works.
- [ ] **Step 1: Write the failing checks:** unrelated cards never send a safeguard key; switching two off sends both in one request with `confirm_off: "OFF"` after one dialog; switching one on sends no word; `state_mixed` needs OFF; `save_needs_off` (the file changed) asks again only after a new press; the T1 row's off position sends `groww_sell_t1: true` (the engine's `on_value` is false) and the DDPI row likewise; nothing is drawn from memory values.
- [ ] **Step 2: Run and see it fail,** then implement.
- [ ] **Step 3: Run the Part C task checks.** Expected: pass.
- [ ] **Step 4: Commit.** `git commit -m "next: the Safeguards card: the saved position of each safeguard, OFF typed to switch any off, nothing needed to switch one on, nothing off while stopped"`

### Task 18: Alerts and Telegram, Watch list and sources, Daily emails, Appearance

**Files:**
- Create: `trading_agent/ui/next/pages/settings-general.js`
- Modify: `trading_agent/ui/next/index.html`, `trading_agent/ui/next/styles/settings.css`, `tests/next_settings_harness.js`, `tests/test_next_settings.py`, `tests/next_shell_harness.js`

**Interfaces** (each card one Save, its own keys only, the REAL word when the file is armed, no other word):
- **Alerts and Telegram:** email (shown, checked by the server: `save_bad_email` shows its words), webhook ("A webhook is saved" / "No webhook", a replace box, Remove), heartbeat URL and the Telegram token and chat id (Saved / Not set, a replace box, Remove; never shown), Telegram alerts and commands switches. An old bad saved email is shown as saved and does not block another card.
- **Watch list and sources:** investors (one per line, at most 10 as the engine allows), disclosures source (the engine's choices for the market, `WATCH_SOURCES`, `ui.py:2900`), BSE deals, FII/DII flows, TradingView columns (off and explained when not allowed).
- **Daily emails:** morning and evening on and times (IST), summary writer, bulletin, charts; "Preview morning" and "Preview evening" send `preview(kind)` once each (no paid summary; a line says so), show the engine's subject and plain text in a `<pre>`, `preview_busy` shows the engine's words.
- **Appearance:** text size (normal, large) and table density (comfortable, compact) as classes on `.shell` for this tab only; a line says "This look lasts until you reload or close this tab. It is not saved anywhere." Sends nothing.
- Stopped: all of these work (the server allows them).
- [ ] **Step 1: Write the failing checks:** each card's request holds its own keys only; a secret is never drawn back; Remove sends `""`; `save_warning` shows the engine's warning; the preview request is `{kind, summary: false}` and no `<iframe>` is drawn; appearance sends nothing and writes no storage.
- [ ] **Step 2: Run and see it fail,** then implement.
- [ ] **Step 3: Run the Part C task checks.** Expected: pass.
- [ ] **Step 4: Commit.** `git commit -m "next: alerts and Telegram, the watch list and sources, daily emails with a free preview, and appearance for this tab, each card saving its own settings only"`

### Task 19: Tools, read-only settings, connections

**Files:**
- Create: `trading_agent/ui/next/pages/settings-tools.js`
- Modify: `trading_agent/ui/next/index.html`, `tests/next_settings_harness.js`, `tests/test_next_settings.py`, `tests/next_shell_harness.js`

**Interfaces:**
- **Tools:** "Include one tiny Claude call in the pre-market check" (`checks` card, its own Save). "Run the pre-market check now" opens title "Run the pre-market check now?", body "It reads NSE, BSE, Yahoo and, with a saved token, Groww (read only, no new login), and, if the Claude step is on, makes one tiny paid Claude call. If a check fails, new automatic buys are paused until a check passes. With real orders on, from 09:10 on a trading day new automatic buys also wait until a check has passed that day.", sends `runCheck()` once; the card then reads `/api/integration` every 3 seconds while `running` and stops when it is not (as the old page, `index.html:776`), showing each step as passed, failed or skipped with the engine's counts. "Forget seen deals" opens title "Forget seen deals?", body "This deletes the list of deals already seen, the recommendations made so far and the Live account curve. The practice account and its curve are kept. It cannot be undone.", confirm label "Forget seen deals", sends `forget()` once. Both are disabled while stopped with the reason (the server refuses them).
- **Read-only:** the model's `readOnly` rows, each with how to change it (the `.env` line or the command); "Test Groww connection" is not offered: "Use python -m trading_agent groww-check on the server (it may use one Groww login)."
- **Connections:** Claude, Groww, data source, prices, from `snapshot.connections` as words.
- [ ] **Step 1: Write the failing checks:** Cancel sends nothing; one confirmed press sends one request; the run's poll stops when `running` is false, on `leave()` and while hidden; `run_halted` and `forget_halted` show the engine's words; no control on the page reads "Execute", "Enable trading", "Test Groww".
- [ ] **Step 2: Run and see it fail,** then implement.
- [ ] **Step 3: Run the Part C task checks.** Expected: pass.
- [ ] **Step 4: Commit.** `git commit -m "next: Settings tools: run the pre-market check and forget seen deals behind confirmations, the settings only the server's file or command can change, and the connections"`

### Task 20: Part C close: the browser check, pictures, README, full suite, roadmap

**Files:**
- Modify: `tools/next_check.js`, `tests/test_next_shots_guard.py`, `docs/superpowers/plans/2026-12-14-rebuild-roadmap.md` (row 9), `docs/design/rebuild/audit/safety.md` (S46: the new page's confirmations)
- Create: `docs/design/rebuild/stage9s/README.md`, `tests/test_next_stage9s_folder.py`

- [ ] **Step 1: Extend the check:** `node tools/next_check.js [--shots] --stage9s` (`OUT9S = docs/design/rebuild/stage9s`, `STAGE9S_FILES = /^settings-[^/\\]*\.jpg$/`, `STAGE9S_SHOTS`; the same `shotsPlan` refusals both ways with every other stage). GETs from `settings.json`; POSTs: only the seven paths, answered from the fixtures and recorded; any other POST, a GET without a fixture or another origin fails the run; the Stop button is pressed only inside one dialog of a flow that answers the kill switch from a fixture, to prove it is there and reachable, and that flow asserts the settings request was never sent. States: `plain`, `real_off`, `armed`, `halted`, `mixed`, `appr_off`, `appr_dry_green`, `appr_live`, `pending_raise`, `damaged_budget`, `bad_email`, `hostile`; widths 1440 for all, `plain` and `halted` also at 1024, 768, 412 and 390. Flows with request-log assertions: Order mode to automatic with real orders on: the dialog's box is empty; Cancel → no POST; typed "real" → confirm stays off; "REAL" → exactly one `/api/settings` with `{auto_trade: true, confirm_real: "REAL"}`; after it closes, "REAL" is nowhere in the DOM. The same for Enable (`ENABLE`), a budget raise (`RAISE`, "1,00,000"), a safeguard off (`OFF`). A stale page: the fixture answers `needs_word` → no second POST until a new press. Halted: every refused control is disabled with its reason and makes no request when clicked. Forget seen deals: the dialog's text names what it deletes; one POST. Fail on "Paper trading only", "Execute", "Enable trading", "NaN", "undefined", "null", a `<form>`, `<iframe>`, browser storage, `groww_live_orders` in any request body, contrast, targets, duplicate ids, sideways scroll, text cut off at the phone widths.
- [ ] **Step 2: Run it,** then `--shots`: pictures `settings-<state>-<width>.jpg` and `settings-<dialog>-confirm-1440.jpg` for the four typed words, under 6 MB.
- [ ] **Step 3: Guard the folder** and the shots pairs.
- [ ] **Step 4: Write `docs/design/rebuild/stage9s/README.md`** with **Known limits:** the server's file is what counts: a hand edit of `.env` on the server needs no word and is not seen until the next save or restart; the running watch reads `.env` only at its next start; a raise confirmed before Stop still takes effect at its time (cancel it on the card); appearance is kept for the tab only; `/api/state` still carries the webhook address in clear until **stage 10** removes the old page (the new page never draws it); the old Settings dialog stays until stage 10 with its own OFF box; the Groww connection test is command-line only; position size and trade cost are stage 9b; the pictures cannot show a real Groww, NSE or email.
  - *Note, 2026-12-20:* two of the limits named in this step are no longer true. `/api/state` now says only whether a webhook is saved (`notify_webhook_set`), and the answer to a settings save says `saved` or `removed` for a secret, never the value. The old page's webhook box now works like its token box. The stage 9s README no longer lists them. The text above is left as it was written.
- [ ] **Step 5: Run everything once** (the full suite on a clean export).
- [ ] **Step 6: Roadmap** row 9: "Built; awaiting the owner's look. Settings on a third frozen list of seven sending addresses; the real-order controls on their own cards with today's words; while stopped no Enable, raise, automatic trading or safeguard off (D1, 2026-12-19); OFF for a safeguard off (D3); browser checks --stage9 and --stage9s". Commit: `git commit -m "next: browser check and pictures for Settings"`.
- [ ] **Step 7: Show the owner** `settings-plain-1440.jpg`, `settings-halted-1440.jpg`, `settings-real-confirm-1440.jpg`, `settings-off-confirm-1440.jpg`, and ask whether Settings looks and behaves as they expect.

---

## Every old control and field, and where it goes

| Today (old Settings dialog, Health tab, Approvals card) | New place |
|---|---|
| Health tab: list, sub line, Refresh, Read more, tab count | `hl-sources`, `hl-summary` ("needs you" from the engine), Refresh (Task 11) |
| Groww logins: counter, token, cool-down, last requests, note | `hl-groww` (Task 11) |
| Canary banner, integration line and steps | `hl-canary` and the summary banners (Task 11); Run now in Settings, Tools (Task 19) |
| Kill switch card (type HALT, cancel GTT box, report) | The shell's Stop (header and every dialog; no GTT cancelling from the new dashboard, as since stage 1) |
| Appearance: theme, rows, text size, layout | `st-appearance`: text size and rows for this tab; theme and layout left out (the new shell has one look and one layout) |
| Profile: market, practice starting cash | Read-only rows (market: `.env`; practice cash: stage 9b) |
| Profile: Order mode radios, REAL box, the disabled "Live orders on Groww" row | `st-order` (Task 15); `GROWW_LIVE_ORDERS` read-only row |
| Profile: connections, Test Groww connection | `st-readonly` connections (Task 19); the test: command line only |
| Investors, disclosures, BSE deals, flows | `st-watch` (Task 18) |
| Buy filters (four) | `st-safeguards` (Task 17) |
| Email, webhook, heartbeat | `st-alerts` (Task 18) |
| Telegram token, chat, alerts, commands | `st-alerts` (Task 18) |
| Daily emails, writer, bulletin, charts, previews with the AI option | `st-emails` (Task 18), previews rules-only |
| Stop-losses at Groww: GTT, DDPI, T1 | `st-safeguards` (Task 17) |
| Screener: TradingView columns | `st-watch` (Task 18) |
| Live checks: morning check, Claude call, Run, steps | `st-safeguards` (the check), `st-tools` (Claude call, Run, steps) |
| Forget seen deals (browser `confirm()`) | `st-tools` with the shell's confirmation (Task 19) |
| Save changes (one Save for everything) | One Save per card |
| Approvals card: Enable form, Back to the practice run | `st-enable` (Task 15) |
| Approvals card: Budget and limits (one Save, `step="1000"`) | `st-budget`, two Saves, round numbers (Task 16) |
| Approvals card: offers, Review, Place, Reject | Deals and orders (stage 6), unchanged |

## Calls made in the plan (the owner can overrule each)

- **`MARKET` from `in` to `us` is treated as a safeguard switched off** (the OFF word; refused while stopped), because it switches off the four Indian filters and the pre-market check at once (`safety.md` S54). The new page shows the market read-only.
- **The safe position of `GROWW_SELL_T1` and `GROWW_DDPI_CONFIRMED` is `false`**: switching them on needs OFF. GTT stop-losses switched on needs nothing (D3), although they place real stop-loss orders at Groww while real orders are on; the card says so.
- **The page sends only what a card changed**, and each card sends only its own keys; the old page's habit of sending everything is not copied.
- **The saved file, not memory, draws the safeguards** (`safeguards_persisted`), because the server judges the file.
- **`/api/groww-test` is not on the new page**; the command line keeps it.
- **Previews are rules-only** from the new page (no paid summary) and show the plain text, never the email's HTML.
- **A raise confirmed before Stop is cancelled by the engine (D8)**: the card shows the engine's note (`raise_cancelled_note`, `max_order_raise_cancelled_note`); "Cancel the waiting raise" stays allowed while stopped, because it lowers.
- **Position size and trade cost move to stage 9b**: `/api/size` on the Live page reads the account and the price through the dashboard's broker (`ui.py:2470-2488`), which with Groww linked can ask Groww for a login token; it needs its own look together with the paper order it feeds.
- **Appearance is kept for the tab only**, because the new shell keeps nothing in the browser; a saved choice would need an engine store.
- **The new page's typed boxes are exact for every word**, including ENABLE and RAISE, which the server still accepts trimmed and in any case (unchanged).
- **Health is read every 60 seconds** while visible; the pre-market run every 3 seconds while it runs.
- **Overview's chip now counts what needs you** from the engine's `needs_you`.

## Found while planning, not changed in this stage

- A pre-market run whose steps were skipped counts as passing for the buy block (`integration.py:177-178`, `369`, `521-522`); the skipped steps are ones with nothing to check (Groww outside its window or with no token, BSE off, the Claude step off).
- An unreadable Groww login log used to read as no logins for the 145-a-day stop; the owner decided on 2026-12-19 (D10) that it stops requests instead.
- `/demo/api/integration/run` starts the real pre-market check (it is not Live-only); it is read-only and refused while stopped.
- Public investors' names are used as examples across the documents and tests; D5 covered personal details only.
- Found during the build of Part A and decided by the owner on 2026-12-19 (D9): an unreadable `canary_failed.json` now blocks buys.
- Found during the build of Part A and decided by the owner on 2026-12-19 (D10): a Groww login log that cannot be read now stops every token request.
- Found in the final review of Part B, not changed (the same before this stage): a saved NSE holiday list that holds `null` or a number makes the watch service's own cached calendar (`watch._CachedCalendar` over `NSEHolidays.peek_trading_day`) raise a TypeError, while the health reads, which have their own reporting calendar, count weekdays and say "weekday open" (since fix round B1 the two reports also say `calendar: {known: false}` and the page says "NSE open (weekdays only: ...)").

## Open questions for the owner

None. Both questions asked on 2026-12-19 were answered "Yes" and are recorded as D6 and D7.
