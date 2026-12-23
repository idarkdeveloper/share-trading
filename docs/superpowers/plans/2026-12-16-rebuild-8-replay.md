# Rebuild Stage 8a: Laptop Replay in the new shell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Replay destination of the new laptop shell at `/next`: the existing replay (`trading_agent/ui/replay.html`, `trading_agent/ui/replay.js`, served at `/replay` with its data under `/replay/api/`) drawn in the new shell, with the engine's behaviour unchanged. You start a practice portfolio on a past date, step it forward, trade it at the replay day's close, race the agent's rules and the index fund, run the two research tools as of the replay date, ask Claude about the day, and end the replay to see the Scorecard, "What happened next" and "Deals you could have followed". The shell says plainly that this is Replay, with a labelled badge and a tinted edge. Nothing on the page can reach a real order, an approval, a setting or the kill switch.

**Architecture:** The same three layers as stages 5 to 7. One *service* (`services/replay-service.js`) is the only file that names `/replay/api/`; it calls a new, separate, frozen replay allow-list inside `services/api-client.js` (the six-path POST list stays exactly as it is). Pure *models* turn the engine's answers into view models (words, tones, "Not available") and are tested in Node against fixtures the real replay engine built with fakes. *Pages* draw them with the stage 1 to 7 components. No server code changes.

**Tech Stack:** ES2020 JavaScript with no build step (IIFE modules setting `window.IDEV.<Name>` and `module.exports`), the components and tokens under `trading_agent/ui/next/`, Node harnesses run from pytest, Python fixture builders that call the replay engine (`trading_agent/replay/`) with fakes, Playwright for the browser check.

**Spec:** `docs/superpowers/specs/2026-12-14-idev25-rebuild-design.md` ("Shell": line 329, Live, Practice and Replay told apart by a labelled badge and a tinted edge, never by colour alone; "Destinations": line 341, Replay = the existing replay in the new shell, behaviour unchanged; line 355, Replay keeps the Scorecard, "Deals you could have followed", the blind-ticker test line and the hindsight warning; "Rules for every laptop screen"). Audit: `docs/design/rebuild/audit/features.md` rows 109 to 125, `controls.md` lines 202 to 240 and 319 to 326, `safety.md` S3, S4, S5, S46, S55. House style: `docs/superpowers/plans/2026-12-16-rebuild-7-strategy-lab.md`, `docs/superpowers/plans/2026-12-15-rebuild-6-deals-orders-research.md`, `docs/design/rebuild/stage7/README.md`.

**Depends on:** stage 7 finished (it supplies the `--stage7` mode of `tools/next_check.js`, `tests/next_fixture_compare.py`, `Format.requireClock` and `tests/test_next_clock_guard.py`).

**Not in this plan:** the Screener destination. It is stage 8b, a separate later plan; nothing here touches `/screener`, `screener.js` or `/api/screener`.

---

## Decisions for the owner

Each is built as recommended unless the owner says otherwise before Task 1. Each is said first in plain words, then exactly.

### D1. Letting the new page change a replay (the narrowest safe widening of the shell's sending rule)

**In plain words.** Today the new dashboard may send changes to only six places (Stop, two Groww calls, three approval calls). Replay cannot work without sending changes: starting a replay, moving it forward, buying or selling inside it, ending it. These changes only touch the replay's own practice files. I read the engine: Replay uses its own simulated broker, never Groww, and nothing in it can place a real order. I recommend a second, separate list of exactly seven replay addresses, kept apart from the six, checked the same strict way, and tests that prove none of the seven can reach an order, an approval, a setting or the stop switch.

**Exactly.** The replay router (`trading_agent/replay/web.py:515-580`, `ReplayApp.route`) accepts these seven POSTs and no others:

| Path | What it does at the engine | Answer |
|---|---|---|
| `/replay/api/trials` | Start a replay: a background job of kind `replay_create` (`web.py:195-208`); writes `state/replay/<slug>/` | 202, the job |
| `/replay/api/trial/<slug>/step` | Move the replay forward a week, month or year: a job of kind `replay_step` (`web.py:210-221`, `engine.py:73-140`) | 202, the job |
| `/replay/api/trial/<slug>/tool` | Run the signal lab or the factor backtest on data up to the replay date: a job of kind `replay_tool` (`web.py:368-392`); result kept in memory | 202, the job |
| `/replay/api/trial/<slug>/order` | A practice buy or sell inside the replay at the replay day's close (`web.py:223-237`, `trial.py:242-255`) | 200 |
| `/replay/api/trial/<slug>/auto-stop` | Turn "auto-sell at my trailing stops" on or off for this replay (`web.py:239-249`) | 200 |
| `/replay/api/trial/<slug>/end` | End the replay: read-only for good, the Scorecard is written (`web.py:251-258`, `scorecard.py:end_trial`) | 200, the snapshot |
| `/replay/api/trial/<slug>/ask` | One paid call to Claude about the replay day (`web.py:337-354`, `claude.py:89-99`); see D3 | 200 |

What I found in the code, with places:
- **Practice broker only.** `trial.py:1-6` ("Nothing here can reach a real broker"); every portfolio is a `LocalPaperBroker` over `state/replay/<slug>/{you,agent,nifty}.json` (`trial.py:19`, `109-114`). A replay order goes to `self.you.submit_order` (`trial.py:255`); stops and dividend reinvestment use `trial.broker(who)` (`engine.py:31-42`, `65`). No file under `trading_agent/replay/` names Groww, `GrowwBroker` or `groww_live_orders` (checked with a text search). `tests/test_replay_web.py::test_replay_never_builds_a_groww_broker` already covers an order and a snapshot.
- **The server sends every `/replay/api/` POST to the replay router and nowhere else.** `ui.py:3446-3453`: `do_POST` checks the same-origin and JSON rules (S4, S5), then `if path.startswith("/replay/api/")` calls `self._replay("POST")` (`ui.py:3109-3120`, which calls `app.replay.route`) and returns. Order, approval, settings and kill-switch handling live in `_post` (`ui.py:3455` onward), which a replay path never reaches.
- **Paid AI.** Only `ask` calls Claude (`web.py:342-354` → `agent.make_client`, `agent.py:631-635`, → `claude.request_view`, `claude.py:78-86`, one forced tool, "no orders" in its own docstring, `claude.py:1`). It needs `ANTHROPIC_API_KEY` (403 "Ask Claude needs ANTHROPIC_API_KEY in .env" without it, `web.py:342-343`). No rate limit or spending cap applies to it (the dashboard's `RateLimited` covers `/api/ask` and `/api/news` only, `ui.py:567`, `761`). The two replay tools call no AI (`web.py:374-391`: `run_signal_lab` and `run_factor_backtest` on clocked prices). The blind-ticker test is a command-line run (`blind.py:492` onward); the page only reads its saved verdict (`web.py:494`, `blind.py:427-451`).
- **Network.** Replay reads Yahoo prices through a shared cached source (`web.py:61-66`), NSE index membership when a universe is first built (`trial.py:33-44`), NSE announcements (`web.py:72-74`, `264-272`), NSE/BSE deals through the dashboard's data source (`web.py:76-78`, `591-601`), and Yahoo again for "What happened next" after an end (`scorecard.py:what_happened_next`). The first `/replay/api/` request builds `ReplayApp`, which, 20 seconds later, starts a background warm-up that loads ten years of history for every universe (`web.py:88-89`, `94-120`; `REPLAY_WARM=false` turns it off). The old page already triggers this; the new page triggers it the same way.
- **Kill switch.** The seven replay POSTs are not in `HALT_REFUSED_POSTS` (`ui.py:107-110`) and the replay branch runs before the HALT check in `_post`, so they are accepted while trading is stopped. See D4.

How it is enforced (Task 1):
- `services/api-client.js` keeps `POST_PATHS` exactly as it is and gains, beside it, `REPLAY_CREATE = "/replay/api/trials"` and `REPLAY_ACTIONS = Object.freeze(["step", "order", "auto-stop", "end", "ask", "tool"])`, with a slug rule copied from the engine (`/^[a-z0-9-]{1,40}$/`, `web.py:31`). A replay POST is accepted only when the path is exactly `REPLAY_CREATE` or exactly `"/replay/api/trial/" + slug + "/" + action` with a valid slug and a listed action: no query, no slash on the end, no encoding, no other host. Replay reads get their own exact pattern (below). Nothing else under `/replay/` is reachable.
- Both text scans (`tests/test_next_shell.py` and `tests/next_shell_harness.js`) learn the new list: the text `replay/api` may appear only in `api-client.js` and `services/replay-service.js`; `replayPost` may be called only from `services/replay-service.js`, and only with one of the seven forms; `REPLAY_ACTIONS` must be exactly the six words in one frozen list.
- A Python test reads `ReplayApp.route`'s own source and checks that its POST actions are exactly `REPLAY_ACTIONS` plus `/replay/api/trials`, so a new engine POST cannot become reachable, or an old one stay listed, unseen.
- A Python test runs the real HTTP handler over a `ReplayApp` with fakes, sends every path the client accepts, and proves each one reached `ReplayApp.route` and nothing else: the order, approval, settings, kill-switch and practice handlers are patched to fail the test if called; `.env`, the HALT record, the approvals state and the practice account files are byte-identical afterwards; `GrowwBroker.__init__` fails the test if called; Claude is called only by `ask`.

**Recommendation:** yes, all seven. Ask Claude is built in its own task (Task 7) so it can be left out without touching the rest.

### D2. How the shell says "Replay"

**In plain words.** While you are on the Replay page, the header shows a second badge next to the trading mode, in words: "Replay · past prices · practice money · nothing here reaches Groww", and once a replay is open, its replay date. The edge of the page gets a violet line. The real trading mode badge stays exactly as it is, because the agent may still be trading for real elsewhere; the Replay badge never replaces it and never says "Paper trading only".

**Exactly.** `app.js` gains a pure `contextFor(routeId) -> null | {id: "replay", text}`; `show()` sets `data-context="replay"` on `.shell` (and removes it on every other page) and paints a new `<span id="context">` in `.head-left` after `#mode`. The replay page may add the day through `IDEV.App.setContextDay(isoDay|null)` ("Replay · replay date 15 Mar 2021 · past prices · practice money · nothing here reaches Groww"). The edge is a 4 px `border-left` on `.content` in a new token `--replay: #C3B1FF` (checked at least 4.5:1 on `--ground`, `--panel` and `--panel-2`; the badge text uses it too, so the word, not the colour, carries the meaning).

**Recommendation:** these words and this colour. The owner may pick other words; the rule that the engine's own mode badge stays beside it is not optional.

### D3. Asking Claude costs money: a confirmation for each press

**In plain words.** "Ask Claude about this day" sends one paid request to Anthropic with the server's key every time it is pressed. Today's page sends it on one click. I recommend a confirmation box that says it is a paid call and that the answer may use hindsight. The two replay tools (signal lab, factor backtest) do not use AI and cost nothing but server time, so they get no paid-call box.

**Exactly.** The `pages/permission.js` file of the AI research page is not a cost gate: it is the one-line order-permission statement on a recommendation ("Needs your approval", "Practice order only"). The right tool is `IDEV.ConfirmationDialog.open` with no typed word: title "Ask Claude about <replay day>?", body "This sends one request to Claude with the server's Anthropic key. Each press is a paid call. Claude was trained on data after most replay dates, so its answer may use hindsight.", rows Replay, Replay date, Stock looked up (or "None"), Asks so far in this replay (`claude_presses`), confirm label "Ask Claude (paid call)". Cancel sends nothing. The button is off without `claude_ready`, once the replay has ended, and while a request is in flight; a request that times out is never resent.

**Recommendation:** the confirmation as above. If the owner prefers, Task 7 is simply not built and the page shows Claude's earlier answers with the hindsight warning and the blind-ticker line, read-only.

### D4. While trading is stopped, and while a job is running

**In plain words.** The stop switch stops the agent trading real money. Replay never trades real money, and the server keeps accepting replay changes while trading is stopped, so I recommend that Replay keeps working then, with a line that says so. The Stop button stays in the header and inside every confirmation box. The server allows one replay start or step at a time and refuses it while any other job runs; the page shows the server's own reason and never retries by itself.

**Exactly.**
- Stopped: the header shows STOPPED as on every page; the replay page adds, above its controls, "Trading is stopped for the real account. Replay uses practice money and past prices only, so it still works." No replay control is turned off for the halt. (The alternative, turning every replay control off while stopped, is stricter and page-only; the owner may choose it, it is one condition in `ReplayModel.controls`.)
- Jobs (`ui.py:366-375`, `384-403`, `405-417`, `430-448`): `replay_create` and `replay_step` are exclusive (run alone, refused while any job runs); `replay_tool` is a research kind (side by side with other research jobs, one per kind, at most 3, refused while an exclusive one runs). A refusal is answered 202 with `ok: false`, `finished_at` set and the reason in `message` (for example "A replay step is still running (started 09:05 UTC); try again when it finishes.") and is never recorded, so its `id` is the id the next real job will get: the page never polls a refused job. A replay action that finds the replay busy answers 409 `{"error": "<Who> is running for this replay; try again when it finishes."}` (`web.py:146-159`). The page shows these words as written, turns its own step and end buttons off while its own job runs, and offers a Retry button; it never retries a POST.
- A running job seen in the shared state (`IDEV.App.stateData({maxAgeMs: 60000}).running_jobs`, kinds `replay_create`, `replay_step`, `replay_tool`) is shown as "Running now, started <IST>: <message>" so a page reloaded in the middle of a step says why the replay answers 409.

**Recommendation:** Replay keeps working while trading is stopped; jobs as above.

### D5. What I recommend not carrying over from today's Replay page

**In plain words.** A few things on today's page are worked out by the browser instead of the engine, or are easier to misclick than the new rules allow. I recommend leaving them out, or replacing them, as listed. Nothing is dropped silently: the full list of controls and fields, and where each one goes, is in "Every old control and field" below.

| Today | Why not | Instead |
|---|---|---|
| "What this means" boxes on the look-up, position size and both tools (`replay.js:285`, `329`, `371-380`, `common.js` takeaways) | Written by the browser from figures it works out | The engine's own text: `momentum_summary`, the size `basis` or `reason`, each tool's `text` |
| Your portfolio's Invested, Value now, Profit / loss and P&L % on open positions, the per-row Invested and P&L %, the Total row (`replay.js:91-97`, `99-107`) | Sums and ratios the browser works out | Account total (`you.equity`) and cash (`you.cash`); per row the engine's `market_value`, `unrealized_pl`, and P&L % from `summary.table[].you.pl_pct` when the engine supplies it, else "Not available" |
| "Claude's N buy/sell calls: M went the way it said" (`replay.js:151-154`) | A score the browser makes up | The engine's graded rows as a table (`scorecard.claude`: date, action, stock, return to the end date), labelled "may include hindsight" |
| Deal markers drawn by hand on the look-up chart's picture (`replay.js:200-217`) | Draws on the chart library's own picture with its own scale; fragile | The same deals as a list under the chart ("public by <replay day> only") |
| The investor filter kept in browser storage (`replay.js:163-165`) | The shell keeps no browser storage | The filter in the address (`#replay?r=<slug>&inv=<name>`) |
| Sell on a holding row behind the browser's `confirm()` (`replay.js:398-402`), Place with no confirmation (`replay.js:261-268`), End behind `confirm()` (`replay.js:253-256`) | One-click order controls and browser boxes | Every one opens the shell's confirmation dialog (rows, Cancel sends nothing, Stop inside) |
| The price line under the order box showing the day's change (`replay.js:349-352`, `TA.priceLine`) | The change is worked out in the browser | The replay day's close from the look-up (`price`), labelled "close on <replay day>" |
| `<form>` elements | The shell's scan bans forms (`NETWORK` in `tests/test_next_shell.py`) | Inputs and buttons; Enter in a box presses its button |
| Search palette, Ask bar, voice, theme and Settings gear on the Replay header | Shell items (later stages) | The shell's header |

**Recommendation:** leave these out as listed.

### D6. The old `/replay` page

It stays exactly as it is until stage 10 removes the old dashboard. The new page reads and writes the same replays, so a replay started on one shows on the other. No change.

---

## Rules

These are standing rules for every task. They are copied as given.

- No real keys, account figures, holdings or people's names in code, tests or docs (fixtures use invented sample names).
- The frontend never calculates a financial figure the engine supplies; a missing number shows "Not available".
- Never invent scores.
- No one-click order controls.
- Never show "Paper trading only" when real orders can be on.
- The kill switch cannot be released from the page.
- Stop always reachable.
- Never weaken a safety control.
- Builders verify on a clean `git archive` export.
- Do not run the full suite more than once per task.
- Commit trailers exactly `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_01WwSXqcpAVbyaCKHTKZcsQW`.
- Never amend pushed commits, never push, never publish artifacts.

## Global Constraints

- Only files under `trading_agent/ui/next/`, `tools/`, `tests/` and `docs/` change. `trading_agent/ui.py`, everything under `trading_agent/replay/`, every other engine file and the old pages (`/`, `/demo`, `/replay`, `/screener`) are not changed. New page code lives in new files; `app.js` and `index.html` get only the additive lines Task 2 names (the context badge) and script and stylesheet tags.
- The frontend never calculates a financial figure. Allowed: picking, sorting, counting rows (for example "N trading days since the start" is `race.dates.length - 1`), comparing a value with a limit (a price at or under its trailing stop gets the loss tone; whether a replay spans at least 365 days, to decide whether the engine's `cagr` is shown), choosing which engine series to draw, turning basis points into the words "X bps". Not allowed: sums of money, returns, P&L percentages, averages, counts of calls that "went the right way".
- Units come from "Engine facts". A missing or non-finite number reads "Not available", never 0, "NaN", "null" or blank. Engine text (replay names, company names, investor names, Claude's words, announcement text, error messages, job messages) is escaped by every render function. No score, probability or confidence is made up; Claude's `confidence` is shown as the engine's word.
- Every action that changes a replay goes through `IDEV.ReplayService` and the replay allow-list (D1). The six-path `POST_PATHS` list is unchanged. A POST is never retried by the page; a POST that timed out says "The answer did not arrive in time; it may still have been done." and reloads the replay.
- No `<form>`, no `fetch` outside the Api client, no inline script or handler, no browser storage, no request to another host. The only outside links are NSE announcement files, passed through `pages/stock-model.js` `safeLink` (exported), opened with `rel="noopener noreferrer"`.
- Each section loads and fails on its own ("Could not load this. Try again." with `button[data-retry="<id>"]`), one `Loader` per section and a generation number per render; an answer that lands after `leave()` or after a newer render draws nothing. Sections are `data-section="<id>"`.
- Times: replay days are date-only strings shown with `Format.day`; job times are zoned and shown with `Format.ist(at, deps.now())`. No label reads the real clock (`tests/test_next_clock_guard.py`).
- The words "Paper trading only" are never shown. The kill switch cannot be released from this page. The header's Stop button and the dialog's own Stop stay reachable on every view.
- Fixtures are built by calling the replay engine with fakes (`tests/next_replay_answers.py`), hold invented names only (`SAMPLE-A` to `SAMPLE-E`, "Sample Company A", "Sample Investor One", replay names "Sample replay one" and so on), and show only states the engine can produce; a test rebuilds them and compares with `tests/next_fixture_compare.py`. No builder or test runs the engine with broker `groww`; scripts strip `*_proxy` variables; the tests' network guard stays as it is.

**Task checks** (the last steps of every task): `python -m pytest tests/test_next_replay.py tests/test_next_replay_safety.py tests/test_next_strategy.py tests/test_next_research.py tests/test_next_deals.py tests/test_next_pages.py tests/test_next_shell.py tests/test_next_components.py tests/test_next_tokens.py tests/test_next_clock_guard.py tests/test_next_date_independence.py tests/test_replay_web.py -q` (the Node harnesses run under `TZ=America/New_York` and `TZ=Asia/Kolkata`); the same command as uid 65534 (`setpriv --reuid 65534 --regid 65534 --clear-groups`, run from the repository); `python -m ruff check .`; `python -m mypy`; `node tools/next_check.js`, `node tools/next_check.js --stage5`, `--stage6`, `--stage7` (and `--stage8` once Task 8 adds it). Run all of it twice: on the working tree, and on a clean export of the commit (`d=$(mktemp -d) && git archive HEAD | tar -x -C "$d"`, run there). Expected: all pass; each `next_check` exits 0. Run the full suite only in Task 8, once.

## Engine facts

Every route, field and unit the tasks use, read from the code.

**Routes** (`replay/web.py:515-580`; the server passes the query as `{key: first value}` and the body as parsed JSON, `ui.py:3109-3120`). Errors are `{"error": text}`: 400 for `ValueError`, `LookupError`, `KeyError` and a body that is not an object; 403 `PermissionError` (Ask without a key); 404 unknown slug or route; 409 replay busy; 500 `"<Name>: <text>"` (`web.py:570-580`). An oversized POST answers 400 (S55). A cross-site GET is refused 403 (`ui.py:3413`, S3); a POST must be JSON and same-origin (S4, S5).

1. `GET /replay/api/meta` → `{earliest: "2021-01-04", today, universes: [6 names], claude_ready: bool}` (`web.py:522-524`; `clock.py:16`; `trial.py:24-25`).
2. `GET /replay/api/trials` → `[{slug, name, start, clock, universe, ended, you, agent, nifty}]`, newest replay date first; `you`, `agent`, `nifty` are fractions since the start or null; an unreadable replay is left out (`trial.py` `list_trials`).
3. `POST /replay/api/trials` body `{name, start, cash, universe, top, dividends}` → 202 job (fact 5). On the job: success `result: {slug}`, `message: "Replay <name> started on <start>"`; failures are `ValueError` words as written, e.g. "a replay called <slug> already exists", "pick a start date in the past", "start on or after 2021-01-04: index membership history begins in 2021", "practice money must be at least ₹10,000", "the agent's number of stocks must be between 1 and 30" (`trial.py` `Trial.create`, `_slug`).
4. `GET /replay/api/job/<id>` → the job, or 404 `{"error": "no such job"}`. It returns any job of the process (a Strategy lab job too), so the page checks `kind` (`web.py:527-530`).
5. A job is `{id, kind, started_at, finished_at, ok, message, result}` (`ui.py:203-214`), times zoned ISO to the second; `ok` is null while running. A job failure's message is `str(e)` for `ValueError` and `LookupError`, else `"<Name>: <text>"` (`ui.py:436-445`).
6. `GET /replay/api/trial/<slug>` → the snapshot (`web.py:447-498`): `trial {name, slug, start, clock, universe, benchmark, top, dividends ("reinvest"|"cash"), auto_stop, ended (null or a day), cash}`, `race {dates, you, agent, nifty}` (rupees per trading day), `tiles {you|agent|nifty: {value (rupees), return (fraction), worst_fall (fraction, 0 or below)}}`, `you {cash, equity, positions: [Position.to_dict() + last_trade, stop, suspended]}` (`broker.py:86-101`: `symbol, qty, avg_entry_price, current_price, market_value, unrealized_pl, high_water, sellable_qty, stop_type, stop_value, source, opened_at, copied_at, held_over_year`), `agent {holdings: [{symbol, qty, value, weight (fraction or null)}], last_rebalance, next_rebalance ("YYYY-MM")}`, `summary` (null before the second point; else `{title, as_of, ended, lines: [{label, text}], bottom, table: [{symbol, you, agent}]}`, each side `{symbol, qty, value, pl, pl_pct}` or null, `summary.py:54-60`, `70-224`), `picks` (null or `{date, rows: [{symbol, name, ret_12_1, ret_6m, above_200dma, last_close, verdict}], will_buy, will_sell}`), `stops` (last 20 `{date, who, symbol, qty, price, stop}` or `{…, error}`), `claude` (`[{date, summary, recommendations: [{action, ticker, headline, rationale, confidence}], model, hindsight: true}]`), `claude_presses`, `claude_ready`, `blind_test` (null or `{file, run_at, model, verdict, cases, stance_flips, mean_abs_confidence_gap, net_flips, net_gap, noise_flips, mean_noise_gap, possible_hindsight, hindsight_signature_cases, scored_cases, partial}`, `blind.py:427-451`), `scorecard` (only once ended: `{you|agent|nifty: {final, return, cagr, max_drawdown, charges, trades, dividends, best, worst, hit_rate}, claude: [{date, action, ticker, return}]}`, `scorecard.py`), `next` (only once ended: `{dates, you, agent, nifty}` in rupees, or `{error}`), `universes`. Reading a snapshot of an ended replay reads prices up to today (`web.py:508-512`) and can take seconds.
7. `POST …/step` body `{by: "week"|"month"|"year"}` → 202 job `replay_step`; progress messages "rebalancing the agent on <day>" and "<day>: n of N trading days"; success `message` "Moved to <to>: <days> trading days, <r> rebalance(s), <s> stop(s)" plus " (stopped at today's date)" when capped; `result {from, to, days, rebalances, stops, dividends}`. Failures: "this replay has ended; it is read-only", "the replay is already at <day>", "RuntimeError: Price data could not be loaded for <sym>: …; nothing was changed — try again". The whole step is one transaction (`trial.py` `transaction`).
8. `POST …/order` body `{symbol, side: "buy"|"sell", notional?|qty?}` → 200 `{ok: true, order: {id, symbol, side, qty, filled_avg_price, notional, fees, status: "filled", filled_at, …}}` (`broker.py:555-562`); refused 400 with the engine's words ("this replay has ended; it is read-only", "<SYM> last traded <day>: it is suspended or delisted on the replay date", the clocked listing error).
9. `POST …/auto-stop` body `{on}` (true when `on` is `true`, `"true"`, `1` or `"on"`) → `{ok: true, auto_stop}`; 400 once ended.
10. `POST …/end` (empty body) → 200, the snapshot of the ended replay. Ending twice returns the same scorecard (`scorecard.py` `end_trial`).
11. `POST …/ask` body `{ticker?}` → 200 the new entry `{date, summary, recommendations, model, hindsight: true}`; 403 without a key; 400 once ended; may take as long as Claude takes (the Anthropic client's default timeout; `make_client` sets none).
12. `POST …/tool` body `{kind: "signal_lab"|"factor_backtest", years}` → 202 job `replay_tool`, success message "<kind with spaces> as of <day> finished"; 400 "kind must be signal_lab or factor_backtest". `GET …/tools` → `{signal_lab?|factor_backtest?: {date, years, text, result}}`, only results made on the current replay day; memory only, lost on restart (`web.py:394-400`).
13. `GET …/lookup?ticker=<t>&news=0|1` → `{ticker, name: null, today, announcements, announcements_error, announcements_pending, history: [{d, c, ma200}] (last 252 days, ma200 null for the first 199), price, momentum, momentum_summary, position?: {qty, avg_entry_price, stop}}`. `GET …/news?ticker=<t>` → `{ticker, today, announcements (8 at most: {at, category, text, file}), announcements_error}`; the first download of a company can take half a minute (`web.py:264-272`).
14. `GET …/deals?days=<n>&ticker=<t>?` → `{today, days (1..120), ticker, investors, available, deals: [deal_row], errors, note}`; a row is `{key, reported, traded, side ("buy"|"sell"|"other"), ticker, name, exchange, kind, who, client_type, followed: [names], qty, price, value}` (`deals.py:226-231`). Not under the replay lock; may download from NSE.
15. `GET …/deals-summary` → (ended replays only; 400 before) `{deals, priced, start, end, followed, rows: [{ticker, who, reported, entry, ret, bench}], text, errors}` plus `mean_return, mean_bench, hit_rate` when priced; `text` is the engine's sentence starting "Deals you could have followed: " (`deals.py:252-299`).
16. `GET …/size?ticker=<t>&risk_pct=<1>&max_pct=<10>` → `position_size` (`risk.py`: `qty, notional, price, atr, atr_pct, max_notional, stop, basis` or `{qty: 0, notional: 0.0, reason}`) plus `ticker, name_today, equity, today`, `warning?`, `round_trip_cost?` (fact 17). `GET …/cost?amount=<a>` → `cost_quote_for("in", amount)`: `{amount, buy {brokerage, stt, exchange, sebi, stamp_duty, dp_charge, gst, …}, sell {…}, charges, charges_bps, slippage_bps_one_way, total, total_bps, model}`.
17. Units. Fractions: `you`/`agent`/`nifty` in the list, `tiles.*.return`, `tiles.*.worst_fall`, `weight`, `pl_pct`, `ret_12_1`, `ret_6m`, `momentum.ret_*`, `scorecard.*.return|cagr|max_drawdown|hit_rate`, `scorecard.claude[].return`, `atr_pct`, deals-summary `ret`, `bench`, `mean_return`, `mean_bench`, `hit_rate`. Rupees: `cash`, `race.*`, `next.*`, `tiles.*.value`, `you.cash|equity`, every price, value, P&L, stop, `final`, `charges`, `dividends`, `best.pnl`, `worst.pnl`, order `filled_avg_price|notional|fees`, size `price|atr|notional|max_notional|stop|equity`, cost items, `charges`, `total`. Basis points: `charges_bps`, `total_bps`, `slippage_bps_one_way`. Plain: `qty`, `trades`, `days`, `top`, `claude_presses`, blind-test counts and gaps (points).

**Shell facts.** `services/api-client.js` accepts only paths that start `/api/` (`SAFE`, line 11), so every `/replay/api/` call is refused today, GETs included; the replay allow-list adds its own exact patterns. `Api.create({timeoutMs})` gives a client with another limit (as `research-service.js` does for the scorecard). `IDEV.ConfirmationDialog.open({title, body, rows, typed?, confirmLabel})` resolves true or false once; it carries the shell's Stop (`app.js:424`). `IDEV.ChartPanel.mount(el, {title, points, compare})` draws one line and one dashed line (`chart-panel.js:94-150`); the race needs three, so Task 2 adds named lines.

## Every old control and field, and where it goes

Nothing is dropped silently. "Left out" rows are D5.

| Today (`replay.html` / `replay.js`) | New place |
|---|---|
| Header brand, Portfolio / Replay / Screener links | Shell side navigation |
| `btn-palette` Search, `lastcheck`, `btn-settings` gear | Shell header (search arrives in a later stage; settings in stage 9) |
| Mode strip "REPLAY · past data only · practice money" with the date; `subtitle` | The Replay context badge (D2), with the replay day once one is open |
| `banner`: replay name, universe vs benchmark, start, dividends, ended | Replay header line (Task 4), `data-section="rp-head"` |
| Your replays table: Name (link) + ended pill + universe, Started, Replay date, You, Agent, Nifty, Open | `rp-list` table (Task 3); returns `Format.signed(v, "pct")`, null "Not available"; Open sets `#replay?r=<slug>` |
| "No replays yet. Start one below." | `rp-list` empty state, same words |
| New replay: `n-name`, `n-start` (min `earliest`, max `today`), `n-cash` (≥ 10000, step 1000, default 100000), `n-universe` (from meta, default NIFTYMIDCAP150), `n-top` (1 to 30, default 10), `n-div` (reinvest / cash), `n-submit`, `n-status`, the explanatory text with the earliest date | `rp-new` (Task 3), same fields, limits, defaults and words; no `<form>` |
| `b-home` "← All replays" | Button back to `#replay` (Task 4) |
| `data-step` +1 week, +1 month, +1 year; `step-status` | Step buttons and progress line (Task 4) |
| `b-end` End replay (browser confirm) | End replay with the shell's confirmation (Task 4) |
| `race-tiles` (value, return, worst fall) | `rp-tiles` MetricCards (Task 4) |
| `race-chart` with the Start line, `race-sub` | `rp-race` ChartPanel with three named lines; "₹X each on <start>" under it (the Start line is said in words) (Task 4) |
| `summary` (title, as of, lines, bottom, holdings you vs agent) | `rp-summary` (Task 4) |
| `scorecard` (per side: return, final, a year when ≥ 365 days, worst fall, trades, charges, dividends, best and worst, % of stocks that made money) and the dividends note | `rp-score` (Task 4); "% of stocks that made money" is the engine's `hit_rate` |
| Claude's graded-call count | Left out; the graded rows as a table (D5) |
| "What happened next" chart or its error | `rp-next` (Task 4) |
| `deals-summary` "Deals you could have followed" and its errors | `rp-followed` (Task 4) |
| Your portfolio stats and table, `data-sell` Sell, the suspended pill, stop in the loss tone | `rp-you` (Task 5); sums left out (D5); Sell becomes "Sell all…" with the confirmation |
| Order form: `ro-date`, `ro-symbol` (suggestions, price line), Buy/Sell, `ro-amount`, `ro-qty`, Place, the fill note | `rp-order` (Task 5); Place opens the confirmation |
| `ro-autostop` checkbox | `rp-order` switch (Task 5); turning it on asks first |
| Disclosed deals: `dl-filter` chips, `dl-sub`, table (Reported, Side, Stock + name, Shares, Price, Value, Exchange, Who, Client type), `dl-note`, click a stock to look up and fill the order box | `rp-deals` (Task 5); filter in the address |
| Agent's picks: `pk-sub`, table (Stock + name, 12-1 mom., 6 m, Agent: buys next rebalance / holds), `data-copy` Copy, will-sell line, agent holdings line | `rp-picks` (Task 5); Copy fills the order box only |
| Tools as of today: `tl-years` (1 to 5, default 3), Run signal lab, Run factor backtest, results (title, What this means, text) | `rp-tools` (Task 6); What this means left out (D5) |
| Look up a stock: `rl-ticker`, Check, result (ticker, price, momentum pill, summary, Position size button, chart with 200-day average and your cost and stop, deal markers and list, NSE announcements with pending and error) | `rp-lookup` (Task 6); markers become a list (D5); your cost and stop are figures beside the chart |
| Position size: `rz-ticker`, `rz-risk` (0.1 to 5, default 1), `rz-max` (1 to 50, default 10), Size it, result (name today, equity, price, ATR and ATR %, shares, position, stop, max position, round-trip cost, basis, as of, warning), Use on order | `rp-size` (Task 6) |
| Trade cost: `rc-amount` (default 25000), Calculate, result (each charge buy / sell, charges round trip with bps, slippage, total with bps, break-even line), Use on order | `rp-cost` (Task 6) |
| Ask Claude: `ask-btn`, `ask-note` (N asks / needs key), the hindsight callout, `blind-verdict` line, `ask-result` list (date · may include hindsight, summary, each call with action, stock, confidence, headline, rationale) | `rp-claude` read-only (Task 6); the Ask button (Task 7) |
| `suggest` company dropdown (`/api/search`) under the three ticker boxes | `IDEV.ResearchService.search` suggestions (Task 5) |
| `toast` | `IDEV.Toast` (server words only for a `{status, message}` failure) |
| `waitJob` (1 s polls, "Lost contact with the dashboard; reload the page" after 5 failures) | `IDEV.ReplayJobs.watch` (Task 3), same timing and words |
| `#<slug>` addresses | `#replay?r=<slug>` (`IDEV.Address`) |

## Review Focus

1. **Nothing reaches outside Replay.** No path but the seven POSTs and the replay reads can be sent; the server routes each to `ReplayApp.route`; a near-miss (`/replay/api/trial/x/order/`, `…/ORDER`, `…/order?x=1`, `/replay/api/trial/../order`, `/replay/api/trial/a%2fb/order`, `/api/order`) sends nothing. Task 1.
2. **No one-click order.** Place, Sell all and End open the confirmation; Cancel and Escape send nothing; a dialog closed by leaving the page sends nothing; the page re-reads the snapshot before it posts and sends nothing if the replay ended or its day moved meanwhile. Tasks 4, 5.
3. **Jobs.** A refused job is never polled; a 409 shows the engine's words and a Retry; a step started from another tab shows as running; leaving the page stops every poll; a timed-out POST is never resent. Tasks 3, 4, 6.
4. **Figures.** Every figure shown is an engine field; nothing the browser adds up is shown; "Not available" for null; no "NaN". Tasks 3 to 6.
5. **Hostile text** (markup in a replay name, a company name, an investor name, Claude's words, an announcement, an error): shown as text. Every task with a fixture.
6. **The shell's mode stays honest.** The Replay badge never replaces the engine's mode badge; "Paper trading only" never appears; STOPPED still shows on the replay page. Task 2.

---

### Task 1: The replay allow-list, the service, both scans, and the engine-boundary safety tests

**Files:**
- Create: `trading_agent/ui/next/services/replay-service.js`, `tests/test_next_replay_safety.py`, `tests/next_replay_harness.js`, `tests/test_next_replay.py`
- Modify: `trading_agent/ui/next/services/api-client.js`, `trading_agent/ui/next/index.html` (script after `strategy-service.js`), `tests/test_next_shell.py`, `tests/next_shell_harness.js` (rules, mutation cases, script order), `tests/test_next_date_independence.py` (harness list, if it is a list)

**Interfaces:**
- Produces in `api-client.js` (beside `POST_PATHS`, which does not change):

```js
// Replay (stage 8): its own frozen list, apart from the six. A replay POST goes only to "/replay/api/trials" or to
// "/replay/api/trial/<slug>/<action>" with the engine's slug rule (replay/web.py _SLUG) and one of these actions. Exact match only.
var REPLAY_CREATE = "/replay/api/trials";
var REPLAY_ACTIONS = Object.freeze(["step", "order", "auto-stop", "end", "ask", "tool"]);
var REPLAY_SLUG = /^[a-z0-9-]{1,40}$/;
var REPLAY_READ = /^\/replay\/api\/(?:meta|trials|job\/[1-9][0-9]{0,8}|trial\/[a-z0-9-]{1,40}(?:\/(?:lookup|news|deals|deals-summary|size|cost|tools))?)(?:\?[A-Za-z0-9_\-.=&%,]*)?$/;
```

  `create()` returns, beside `get` and `post`, `replayGet(path)` (only `REPLAY_READ` paths that also pass `BAD`) and `replayPost(path, body)` (only `REPLAY_CREATE` exactly, or `"/replay/api/trial/" + slug + "/" + action` where splitting the rest gives a slug passing `REPLAY_SLUG` and an action in `REPLAY_ACTIONS`, and nothing else). Both use the same `send` (same-origin, no redirect, no cache, the time limit, `{status, message}` failures). A refused path rejects with status 0 and sends nothing. The frozen export gains `replayGet`, `replayPost`.
- `IDEV.ReplayService` (`create(Api)` for tests; the default uses `IDEV.Api`): `meta()`, `trials()`, `job(id)`, `trial(slug)`, `lookup(slug, ticker, {news: false})`, `news(slug, ticker)`, `deals(slug, {days: 30, ticker?})`, `dealsSummary(slug)`, `size(slug, ticker, riskPct, maxPct)`, `cost(slug, amount)`, `tools(slug)`; `start(body)` (starts a replay; `create(Api)` stays the factory only), `step(slug, by)`, `order(slug, {symbol, side, notional?|qty?})`, `autoStop(slug, on)`, `end(slug)`, `ask(slug, ticker|null)`, `tool(slug, kind, years)`. Each checks its arguments first (slug by the engine's rule, ticker by the engine's `check_ticker` rule `^[A-Z0-9&.\-]{1,20}$` not starting with ".", `by` in week/month/year, `side` buy/sell, `kind` signal_lab/factor_backtest, `years` a whole number 1 to 5, exactly one of `notional` and `qty`, finite and above 0) and refuses with `{status: 0, message}` without a request. Bodies hold only the named fields. Time limits: `trial` 30 s, `lookup` 30 s, `news`, `deals`, `dealsSummary` 60 s, `order`, `autoStop`, `end` 30 s, `ask` 120 s, the rest the client's 15 s.
- The scans (both languages): `replay/api` may appear only in `services/api-client.js` and `services/replay-service.js`; in `replay-service.js` every `replayPost` is `Api.replayPost(` followed by either `"/replay/api/trials"` or `"/replay/api/trial/" + s + "/<action>"` with `<action>` one of the six words; `replayPost` appears in no other file; `REPLAY_ACTIONS` appears once in `api-client.js` as one frozen list of exactly the six words. Every existing rule stays (the six-path list, `BANNED`, `BANNED_ORDER`, `BANNED_SCREEN`, `BANNED_JOIN`, the `post` rule, `NETWORK`, no `<form>`).

- [ ] **Step 1: Write the failing safety tests** in `tests/test_next_replay_safety.py` (fakes from `tests/replay_fakes.py`, invented symbols, a `ReplayApp` with `source=`, `universe_factory=`, `news_client=`, `client_factory=` a fake Anthropic client, `deals_fetcher=` a fake, `today_fn=lambda: "2026-10-09"`, `screen_fn=top_by_6m`; `REPLAY_WARM` never reached because `source` is passed):
  - `test_the_clients_replay_actions_are_exactly_the_engines_post_routes`: read `ReplayApp.route`'s source (`inspect.getsource`), collect `method == "POST" and action == "<a>"` and `method == "POST" and path == "<p>"`; assert the actions equal the six words parsed from `api-client.js`'s `REPLAY_ACTIONS` and the path equals `REPLAY_CREATE`.
  - `test_every_replay_post_the_client_accepts_reaches_the_replay_router_and_nothing_else`: serve `ui.make_handler(app)` on `ThreadingHTTPServer` at 127.0.0.1 (as `tests/test_next_shell.py`'s `shell_server`), wrap `ReplayApp.route` in a spy; patch to raise `AssertionError`: `GrowwBroker.__init__`, `App.halted`, and every `App` method `_post` dispatches to for `/api/order`, `/api/close`, `/api/practice/*`, `/api/approvals/*`, `/api/settings`, `/api/kill-switch`, `/api/reset` (read their names from `ui.py:3455` onward and list them in the test); snapshot the bytes of `.env` (none), the HALT record, the approvals state file and the practice account file before. POST, with JSON and a same-origin `Origin`, each of: `/replay/api/trials`, and `/replay/api/trial/<slug>/<action>` for all six actions with valid bodies on a created replay (end last, ask with the fake client). Assert each got the router's own answer (202 or 200), the spy saw the exact path, and every snapshot is byte-identical after. New files exist only under `state/replay/`.
  - `test_only_ask_calls_claude`: `claude.request_view` wrapped in a counter: zero after create, step, tool, order, auto-stop, end and every GET route; one after ask.
  - `test_replay_actions_are_accepted_while_trading_is_stopped_and_place_no_real_order`: with the HALT record written, a replay order and a step are accepted (this pins D4's fact); `GrowwBroker.__init__` never called.
- [ ] **Step 2: Write the failing harness checks** in `tests/next_replay_harness.js` (the `check`, `rig` and `fakeFetch` helpers of `tests/next_strategy_harness.js`):

```js
check("replay posts: the seven forms only, anything else sends nothing", async () => {
  const f = fakeFetch(), A = Api.create({fetch: f});
  for (const a of ["step", "order", "auto-stop", "end", "ask", "tool"]) await A.replayPost("/replay/api/trial/sample-one/" + a, {});
  await A.replayPost("/replay/api/trials", {});
  assert.strictEqual(f.calls.length, 7);
  for (const p of ["/replay/api/trial/sample-one/order/", "/replay/api/trial/sample-one/ORDER", "/replay/api/trial/sample-one/order?x=1",
                   "/replay/api/trial/../order", "/replay/api/trial/a%2fb/order", "/replay/api/trial/Sample/order", "/replay/api/trial/" + "a".repeat(41) + "/order",
                   "/replay/api/trial/sample-one/lookup", "/replay/api/job/1", "/api/order", "/api/kill-switch", "/api/approvals/approve", "/api/settings",
                   "//evil.example/replay/api/trials", "http://x/replay/api/trials", "/replay/api/trials/", " /replay/api/trials", "/replay/api/trial/sample-one/step\n"])
    await assert.rejects(() => A.replayPost(p, {}), (e) => e.status === 0);
  assert.strictEqual(f.calls.length, 7);
});
check("the six-path list is untouched and refuses replay paths", async () => {
  const f = fakeFetch(), A = Api.create({fetch: f});
  await assert.rejects(() => A.post("/replay/api/trials", {}), (e) => e.status === 0);
  await assert.rejects(() => A.get("/replay/api/meta"), (e) => e.status === 0);
  assert.strictEqual(f.calls.length, 0);
});
check("replay service: exact literals, arguments checked before any request", async () => {
  const r = rig(), S = ReplayService.create(r.Api);
  await S.step("sample-one", "month");
  await assert.rejects(() => S.step("Sample One", "month"), (e) => e.status === 0);
  await assert.rejects(() => S.order("sample-one", {symbol: "SAMPLE-A", side: "buy", notional: 1000, qty: 2}), (e) => e.status === 0);
  await assert.rejects(() => S.tool("sample-one", "screen", 3), (e) => e.status === 0);
  assert.deepStrictEqual(r.calls, [["POST", "/replay/api/trial/sample-one/step", {by: "month"}]]);
});
```

  Also: every read the service makes matches `REPLAY_READ`; a ticker with `/`, `..`, a space or 21 characters is refused; `lookup` sends `news=0`; `deals` without a ticker sends `days=30` only.
- [ ] **Step 3: Extend both scans** with the replay rules above. New mutation cases (each must fail the scan in both languages): `Api.replayPost("/replay/api/trial/" + s + "/settings"` in `replay-service.js`; `replayPost(` in a page file; `"/replay/api/trials"` in `app.js`; a seventh word added to `REPLAY_ACTIONS`; `REPLAY_ACTIONS` not frozen; a second `REPLAY_ACTIONS` list; `"/replay/api/" + action` (a route built from pieces); `fetch("/replay/api/trials"` in the service. One case that must pass: `/replay/api/trials` named in a comment in `replay-service.js`.
- [ ] **Step 4: Run and see it fail.** Run: `python -m pytest tests/test_next_replay_safety.py tests/test_next_replay.py tests/test_next_shell.py -q`. Expected: FAIL (no `REPLAY_ACTIONS`, no service; the new mutation cases pass the old scan). The engine-side assertions of the safety tests (router reached, files unchanged, Claude only on ask) may pass before the client exists; the test that compares with `api-client.js` must fail.
- [ ] **Step 5: Implement** the allow-list, `replay-service.js`, its script tag and its place in the script-order lists; `tests/test_next_replay.py` runs the harness in both zones (`assert out["n"] >= 8` for now).
- [ ] **Step 6: Run the task checks.** Expected: pass.
- [ ] **Step 7: Commit.** `git commit -m "next: a separate frozen allow-list for the seven replay POSTs and its reads, the replay service, both scans, and tests that a replay POST reaches only the replay router"`

### Task 2: The Replay context badge and tinted edge; named lines in the chart panel

**Files:**
- Modify: `trading_agent/ui/next/app.js`, `trading_agent/ui/next/index.html` (`<span id="context"></span>` after `#mode`), `trading_agent/ui/next/styles/tokens.css` (`--replay`), `trading_agent/ui/next/styles/layout.css`, `trading_agent/ui/next/components/chart-panel.js`, `trading_agent/ui/next/pages/gallery.js` (a three-line example), `tests/next_shell_harness.js`, `tests/test_next_shell.py`, `tests/test_next_tokens.py` (the new token's value and contrast), `tests/next_components_harness.js`, `tests/test_next_components.py`

**Interfaces:**
- `IDEV.App.contextFor(routeId, day|null) -> null | {id: "replay", text}`: null for every page but `replay`; text "Replay · past prices · practice money · nothing here reaches Groww", or with a day "Replay · replay date <Format.day(day)> · past prices · practice money · nothing here reaches Groww" (a day that is not `YYYY-MM-DD` is ignored).
- `IDEV.App.setContextDay(day|null)`: the replay page calls it after each snapshot and with null on `leave()`; repaints the badge only.
- `show()` sets `.shell[data-context="replay"]` on the replay route and removes it elsewhere; `#context` holds `<span class="chip context-badge" data-context="replay">` + text, or nothing. The mode badge (`#mode`) is drawn exactly as before.
- `ChartPanel.mount(el, {title, points, compare, lines?})`: `lines` is an optional array of at most 3 `{label, points, style: "solid"|"dashed"|"dotted"}`; when given, `points` and `compare` are ignored; each line is drawn with its own style and the panel shows a legend in words (label and a sample of the line); the aria-label describes each line by its label. Without `lines` nothing changes.

- [ ] **Step 1: Write the failing checks.** Shell harness: `contextFor("replay", null).text` as above; `contextFor("overview")` null; `contextFor("replay", "<b>x</b>")` ignores the day; the painted header on `#replay` holds both the mode badge text the engine gave and the Replay text; on a halted state it holds "STOPPED" and the Replay text; nowhere "Paper trading only". `tests/test_next_shell.py`: `#context` exists in `/next` and is not inside `#mode`; the Stop button tag is unchanged. Tokens: `--replay` is `#C3B1FF` and at least 4.5:1 on `--ground`, `--panel`, `--panel-2`. Components: `lines` with three series gives three series to the fake chart library, the legend has three labels as text, markup in a label is escaped, a fourth line is dropped, `lines: []` reads "No data to chart".
- [ ] **Step 2: Run and see it fail.** Run: `python -m pytest tests/test_next_shell.py tests/test_next_components.py tests/test_next_tokens.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.** `layout.css`: `.shell[data-context="replay"] .content { border-left: 4px solid var(--replay); }` and the badge in `var(--replay)` text on the panel. No other page changes.
- [ ] **Step 4: Run the task checks.** Expected: pass. `node tools/next_check.js` still passes (the gallery's three-line chart draws).
- [ ] **Step 5: Commit.** `git commit -m "next: the shell says Replay in words beside the engine's mode, with a tinted edge; the chart panel can draw up to three named lines"`

### Task 3: The replay list, New replay and the job poller

**Files:**
- Create: `tests/next_replay_answers.py`, `tests/fixtures/next/replay-home.json`, `trading_agent/ui/next/pages/replay-jobs.js`, `trading_agent/ui/next/pages/replay-model.js`, `trading_agent/ui/next/pages/replay.js`, `trading_agent/ui/next/styles/replay.css`
- Modify: `trading_agent/ui/next/index.html`, `tests/next_replay_harness.js`, `tests/test_next_replay.py`, `tests/test_next_pages.py` (invented-names list), `tests/next_shell_harness.js` (script order), `tests/fixtures/next/README.md`

**Interfaces:**
- `tests/next_replay_answers.py`: `NOW = datetime(2026, 12, 15, 10, 30, IST)`, `TODAY = "2026-10-09"`; `make(root) -> (App, ReplayApp)` builds `App(settings, dotenv=None)` with `settings.market = "in"`, `settings.state_dir = root`, `settings.investors = ["Sample Investor One", "Sample Investor Two"]`, `settings.anthropic_api_key` set to the invented string `"fake-key-for-tests"` only where a state needs `claude_ready` true, `App.names` patched to a fake that resolves "Sample Company A" to `SAMPLE-A`; a `ReplayApp` with a `FakeSource` (the `path()` helper of `tests/replay_fakes.py`) over `SAMPLE-A` to `SAMPLE-E`, `^NSEI`, `MID150BEES`, `NIFTYBEES`; `FakeUniverse(symbols=SAMPLE-A..E)` with names "Sample Company A" to "Sample Company E"; `screen_fn=top_by_6m`; `today_fn=lambda: TODAY`; a fake news client and deals fetcher; `ui._now` patched to stamp jobs from `NOW`; `trading_agent.broker.uuid.uuid4` patched to a counter so order ids are stable. Every answer is taken through `ReplayApp.route(method, path, query, body)` (the real router, so shapes and error words are the engine's), jobs waited on by `finished_at`. `build_home(root) -> dict`.
- Fixture keys in `replay-home.json` (`__error` marks a failed read as in stage 6): `meta`, `meta_ready`, `trials_none` (`[]`), `trials` (three replays: one fresh, one stepped, one ended; one name carries `<img src=x onerror=alert(1)>`), `trials_failed` (`__error` 500), `create_job` (the 202 job, running), `create_done` (finished, `result.slug`), `create_failed` (finished, `ok: false`, "a replay called sample-replay-one already exists"), `create_refused` (202 with `ok: false` because a step was held running on an event in the fake screen, the engine's refusal words), `create_bad_start` ("pick a start date in the past"), `job_missing` (`__error` 404 "no such job").
- `IDEV.ReplayJobs.watch({job, kind, read: (id) => Promise, setTimeout, clearTimeout, every: 1000, maxFailures: 5, onProgress(text)}) -> {done: Promise<job>, cancel()}`: resolves at once with `job` when `job.ok === false` or `finished_at` is set (never reads); otherwise reads every `every` ms, calls `onProgress(message || "Working…")`, resolves when `finished_at` is set; a read whose `kind` is not `kind` resolves `{ok: false, message: "The job the page was following is not this one; reload the replay."}`; after `maxFailures` failed reads in a row resolves `{ok: false, message: "Lost contact with the dashboard; reload the page"}`; `cancel()` stops it and the promise never resolves.
- `IDEV.ReplayModel.list(trialsResult) -> {state, message?, rows: Array<{slug, name, universe, ended: boolean, start, clock, you, agent, nifty}>}` with dates by `Format.day` and returns `Format.signed(v, "pct")` (null "Not available"); `IDEV.ReplayModel.newForm(metaResult) -> {state, earliest, today, universes, defaults: {cash: 100000, universe: "NIFTYMIDCAP150", top: 10, dividends: "reinvest"}, note}` where `note` is today's sentence with the earliest day ("On the start date, all three get the same money: you pick stocks, the agent buys the momentum screen's top picks and rebalances monthly, and the Nifty line buys the index fund and holds. Nothing after the replay date is shown until you end the replay. Earliest start: <day>, where the record of index members begins."); `IDEV.ReplayModel.createBody(fields) -> {ok: true, body} | {ok: false, message}` (name 1 to 40 characters after trimming; start a `YYYY-MM-DD` between `earliest` and the day before `today`; cash a number ≥ 10000; top a whole number 1 to 30; universe one of `universes`; dividends reinvest or cash; the engine checks again).
- `IDEV.ReplayPage.create(deps: {Replay, Loader, Model, Jobs, Address, Dialog, Toast, State, doc, win, history, now, setTimeout, clearTimeout}) -> {render(el), leave()}` registered as `replay`. Without `r` in the address: sections `rp-list` and `rp-new`. With `r` (a slug passing the engine's rule) it hands over to the trial view (Task 4); an `r` that fails the rule is ignored. Start replay: one press calls `IDEV.ReplayService.start`, keeps the button off, shows the job's progress, then sets `#replay?r=<slug>` with `Address.replace` and renders; a refused or failed job shows the engine's words in `n-status` and as a toast and leaves the fields as typed.

- [ ] **Step 1: Write the builder and the failing fixture tests** in `tests/test_next_replay.py`: `test_replay_home_fixture_is_what_the_engine_builds(tmp_path)` (rebuild and `assert_same`); `test_replay_home_shapes_are_the_engines` (the job keys equal `Job.to_dict()`'s; a list row's keys equal `list_trials`'); `test_the_replay_builder_never_builds_a_groww_broker_or_reads_the_network(tmp_path, monkeypatch)` (socket `connect` refused, `runner.make_broker` refused, `GrowwBroker.__init__` refused, no `groww` text in the builder, `REPLAY_WARM` thread never started: `threading.Thread` named `replay-warm` refused); add `replay-home.json` to `test_every_fixture_holds_only_invented_names_and_no_outside_address` (replay names match `^Sample replay [a-z]+$` or carry the markup variant).
- [ ] **Step 2: Write the failing harness checks:**

```js
check("a refused job is never polled", async () => {
  const reads = []; const w = ReplayJobs.watch({job: fx("home").create_refused, kind: "replay_create", read: (id) => (reads.push(id), Promise.resolve({})), setTimeout: fakeTimers.set, clearTimeout: fakeTimers.clear});
  const j = await w.done; assert.strictEqual(j.ok, false); fakeTimers.runAll(); assert.deepStrictEqual(reads, []);
});
check("five failed reads in a row: the old page's words", async () => { /* … resolves "Lost contact with the dashboard; reload the page" … */ });
check("list: the engine's fractions, Not available for null, markup escaped by the page", () => {
  const m = ReplayModel.list(res(fx("home").trials));
  assert.strictEqual(m.rows[0].you, Format.signed(fx("home").trials[0].you, "pct").text);
  assert.ok(!JSON.stringify(m).includes("NaN"));
});
```

  Page checks (fake root, fake services, fake timers): the list and the form draw; Start with an empty name shows "Give the replay a name" and sends nothing; Start sends exactly one `start` (`IDEV.ReplayService.start`) with the six fields; a second press while the job runs sends nothing; on `create_done` the address becomes `Address.build("replay", {r: "sample-replay-one"})`; on `create_refused` the engine's words show and no job read is made; `leave()` cancels the poll; no `<form>` in the page html; no storage; no button text matching `/^(run|execute|enable|apply)\b/i` other than the two tool buttons of Task 6 (which say "Run signal lab", "Run factor backtest", as today; the allowed list is exact).
- [ ] **Step 3: Run and see it fail,** then implement `replay-jobs.js`, `replay-model.js`, `replay.js` (list and form only), `replay.css` from tokens only (dense: 12 px panel padding, 32 px rows, tabular figures), their tags, and the README entry. The empty Replay destination from stage 1 is replaced.
- [ ] **Step 4: Run the task checks.** Expected: pass.
- [ ] **Step 5: Commit.** `git commit -m "next: Replay list and New replay in the new shell, with the engine's own job words and a poller that never follows a refused job"`

### Task 4: An open replay: controls, race, summary, Scorecard, What happened next, Deals you could have followed

**Files:**
- Create: `tests/fixtures/next/replay-trial.json`, `trading_agent/ui/next/pages/replay-trial-model.js`, `trading_agent/ui/next/pages/replay-trial.js`
- Modify: `tests/next_replay_answers.py` (`build_trial(root)`), `trading_agent/ui/next/pages/replay.js`, `trading_agent/ui/next/index.html`, `trading_agent/ui/next/styles/replay.css`, `tests/next_replay_harness.js`, `tests/test_next_replay.py`, `tests/test_next_pages.py`, `tests/next_shell_harness.js`, `tests/fixtures/next/README.md`

**Interfaces:**
- Fixture keys in `replay-trial.json` (each through `ReplayApp.route`): `fresh` (just created: one race point, `summary` null, `picks` set), `stepped` (two monthly steps, one practice buy and one sell, a stop by the agent, `summary` with lines and table, one Claude entry from the fake client, a `blind_test` read from a saved report built with `blind.save_report(root, {...verdict(invented results)...})`), `stepped_suspended` (a holding whose last trade is more than 7 days before the replay day), `ended` (stepped then ended: `scorecard` with `claude` graded rows, `next` series), `ended_offline` (the ended replay reopened by a second `ReplayApp` whose source raises `LookupError` for days after the end: `next` is `{error}`), `ended_long` (a replay that spans at least 365 days, so the year figure shows), `busy` (`__error` 409, the engine's words, made by holding a step on an event), `missing` (`__error` 404 "no such replay"), `step_job`, `step_running` (a running job with a progress message), `step_done`, `step_failed` (the price-load `RuntimeError` from a fake source that fails one symbol), `step_ended_refused` (400 words on an ended replay), `end_answer` (the snapshot `end` returns), `followed` (deals-summary of `ended` with priced deals from the fake fetcher), `followed_none` (no followed buys public), `followed_not_ended` (`__error` 400 "deals you could have followed are worked out when the replay ends"), `state_running` (`App.snapshot()` cut as in stage 7, with a `replay_step` in `running_jobs`), `state_halted` (the same with the HALT record written). One company name, the replay name and one Claude summary carry the markup.
- `IDEV.ReplayTrialModel.head(snap) -> {title, line, ended: boolean, day}`: line "<universe> vs <benchmark> · started <day> · dividends reinvested|taken as cash" (+ " · ended <day>").
- `IDEV.ReplayTrialModel.controls(snap, ctx: {ownJob: boolean, halted: boolean}) -> {step: {disabled, why?}, end: {disabled, why?}, stoppedLine: string|null, daysLine}`: step and end off when ended or while this page's own job runs; `stoppedLine` the D4 sentence when `halted`; `daysLine` "<race.dates.length - 1> trading days since the start".
- `IDEV.ReplayTrialModel.tiles(snap) -> Array<{label, value, sub, tone}>`: You, "Agent (rules)", "Nifty (<benchmark>)"; `value` `Format.inr(tiles.w.value)`; `sub` `Format.signed(return, "pct")` + " · worst fall " + `Format.pct(worst_fall)` or "no fall yet" when 0; tone from the sign of `return`.
- `IDEV.ReplayTrialModel.race(snap) -> {title, lines: [{label, points, style}], note}`: You solid, "Agent" dashed, benchmark dotted, over `race.dates`, as stored; `note` "₹<cash> each on <start>"; empty "The race chart starts after the first step." when one point.
- `IDEV.ReplayTrialModel.summary(snap) -> null | {title, asOf, lines: [{label, text}], bottom, table: Array<{symbol, you: {qty, value, pl}|null, agent: …}>}` with `pl` "<signed inr> (<signed pct>)" when `pl_pct` is a number; "Neither portfolio holds any stock right now." when the table is empty.
- `IDEV.ReplayTrialModel.scorecard(snap) -> null | {period, note, cols: Array<{who, ret, final, year: string|null, worst, trades, charges, dividends, best, worst, hit}>, graded: Array<{date, action, ticker, ret}>}`: `year` is `Format.signed(cagr, "pct") + " a year"` only when the replay spans at least 365 days (from `trial.start` to `trial.ended`, by date strings), else null; best and worst only for You and the agent, "only <sym> <pnl>" when they are the same stock; `hit` "<pct> of stocks made money" from `hit_rate`; `note` " · dividends credited before tax" when dividends are cash; `graded` labelled "may include hindsight".
- `IDEV.ReplayTrialModel.next(snap) -> null | {error} | {lines, note: "Each portfolio held unchanged from the end of the replay to today."}`.
- `IDEV.ReplayTrialModel.followed(result) -> {state, text, errors}`: the engine's `text` without its "Deals you could have followed: " lead (the heading says it), its `errors` joined.
- The trial view (`replay-trial.js`, used by `replay.js` when `r` is set): sections in order `rp-head` (back to all replays, the three step buttons, End replay, progress line, the D4 stopped line, a running job from `State({maxAgeMs: 60000}).running_jobs` of a replay kind), `rp-tiles`, `rp-race`, `rp-summary`, `rp-score`, `rp-next`, `rp-followed`, then the slots `rp-you`, `rp-order`, `rp-deals`, `rp-picks`, `rp-tools`, `rp-lookup`, `rp-size`, `rp-cost`, `rp-claude` filled by Tasks 5 and 6 through `IDEV.ReplaySections` (an array of `{id, title, draw(snap, ctx) -> {state, message?, body}, load?}` as stage 7's hook; absent means "Not on this page yet"). A step: one press posts `step`, every step and end button off, the progress line follows the job, then the snapshot is read again; a refused or failed step shows the engine's words. End: `Dialog.open({title: "End this replay?", body: "It becomes read-only for good: no more steps, orders or questions. The Scorecard and What happened next are shown, using prices after the replay date.", rows: [Replay, Replay date, Started], confirmLabel: "End replay"})`; false sends nothing; true re-reads the snapshot first and sends nothing if it has ended or its day changed meanwhile, else posts `end` and draws the answer. A 409 on the snapshot shows the engine's words with a Retry. `setContextDay(trial.clock)` after each snapshot.

- [ ] **Step 1: Extend the builder** with `build_trial(root)`; rebuild-and-compare, shape tests (`set(stepped)` equals the snapshot keys `ReplayApp._snapshot` writes; `scorecard.you` keys equal `scorecard._card`'s), the invented-names entry.
- [ ] **Step 2: Write the failing checks:**

```js
check("tiles and scorecard are the engine's figures; a year figure only after 365 days", () => {
  const s = fx("trial").ended, t = ReplayTrialModel.tiles(s);
  assert.strictEqual(t[0].value, Format.inr(s.tiles.you.value));
  assert.strictEqual(ReplayTrialModel.scorecard(s).cols[0].year, null);
  assert.ok(ReplayTrialModel.scorecard(fx("trial").ended_long).cols[0].year.endsWith(" a year"));
});
check("End asks first; Cancel sends nothing; an ended-meanwhile replay sends nothing", async () => { /* … */ });
check("a step: one POST, buttons off while it runs, the job's progress shown, the snapshot read again", async () => { /* … */ });
check("a refused step shows the engine's words and is never polled", async () => { /* … */ });
```

  Also: `next` with `{error}` shows the error and no chart; `followed_not_ended` is never asked for (the page asks for deals-summary only when `trial.ended`); `busy` shows the engine's 409 words with `button[data-retry="rp-head"]`; `state_halted` shows the stopped line and the step buttons stay on; the race has three lines named You, Agent and the benchmark; markup in the replay name and in a Claude summary is escaped; leaving the page cancels the poll and `setContextDay(null)` is called.
- [ ] **Step 3: Run and see it fail,** then implement.
- [ ] **Step 4: Run the task checks.** Expected: pass.
- [ ] **Step 5: Commit.** `git commit -m "next: an open replay: steps, End with a confirmation, the race, the summary, the Scorecard, What happened next and Deals you could have followed, all in the engine's figures"`

### Task 5: Your portfolio, the practice order, Sell all, auto-sell, the agent's picks and the disclosed deals

**Files:**
- Create: `trading_agent/ui/next/pages/replay-desk-model.js`, `trading_agent/ui/next/pages/replay-desk.js`
- Modify: `tests/next_replay_answers.py` (keys added to `replay-trial.json`), `tests/fixtures/next/replay-trial.json`, `trading_agent/ui/next/index.html`, `trading_agent/ui/next/styles/replay.css`, `tests/next_replay_harness.js`, `tests/test_next_replay.py`, `tests/next_shell_harness.js`, `tests/fixtures/next/README.md`

**Interfaces:**
- New fixture keys: `order_buy`, `order_sell` (the 200 answers), `order_refused_suspended` (400), `order_refused_ended` (400), `autostop_on`, `autostop_ended` (400), `deals` (30 days, two investors, one sell, one deal with no price), `deals_none` (no followed deals public), `deals_unavailable` (`available: false` with the engine's note), `deals_failed` (`__error` 500), `lookup_price` (`lookup?news=0` for the order box's price line).
- `IDEV.ReplayDeskModel.you(snap) -> {state, account: {total, cash}, rows: Array<{symbol, suspended: string|null, qty, buy, price, value, pl, plPct, stop, stopHit: boolean, sellable: boolean}>}`: every figure an engine field (`avg_entry_price`, `current_price`, `market_value`, `unrealized_pl`, `stop`); `plPct` from `summary.table[symbol].you.pl_pct`, else "Not available"; `suspended` "suspended: last traded <day>"; `stopHit` when `current_price <= stop` (both numbers); `sellable` false once ended. Empty: "No stocks yet. Look one up, copy one of the agent's picks, or type a ticker below."
- `IDEV.ReplayDeskModel.orderCheck(fields, snap) -> {ok: true, body} | {ok: false, message}`: symbol by the ticker rule, side buy or sell, shares a whole number above 0 or amount a number above 0 (shares win when both are typed, as today), "Enter an amount or a number of shares" otherwise, refused once ended.
- `IDEV.ReplayDeskModel.orderConfirmation(body, snap, priceResult) -> {title, body, rows, confirmLabel}`: title "Place a practice order in this replay?"; body "It fills at the close of <replay day>, whole shares, with Indian delivery charges taken. Practice money inside this replay only: it is never sent to Groww."; rows Replay, Replay date, Order ("BUY 12 × SAMPLE-A" or "BUY ₹25,000 of SAMPLE-A"), "Close on <day>" (the look-up's `price`, else "Not available"), Your cash in this replay (`you.cash`); confirm label "Place practice order". Sell all: the same dialog with `{side: "sell", qty: position.qty}` and title "Sell all <qty> <symbol> in this replay?".
- `IDEV.ReplayDeskModel.picks(snap) -> {state, sub, rows: Array<{symbol, name, r12_1, r6m, agent: "buys next rebalance"|"holds"}>, willSell: string|null, holds: string}`.
- `IDEV.ReplayDeskModel.deals(result, inv: string|null) -> {state, message?, sub, filters: Array<{name, on}>, rows, note}`: `inv` used only when it is one of `investors`; rows filtered by `followed` containing it; side words BUY, SELL, TRADE; Shares, Price and Value "Not available" when null; `note` the engine's `errors` joined, else "Only deals that were public on the replay date are listed: nothing reported later. Choose a stock to look it up and fill the order box (you still press Place)."; `available: false` shows the engine's `note`.
- The desk sections (registered into `IDEV.ReplaySections`): `rp-you` (Sell all… per row), `rp-order` (stock box with company suggestions from `IDEV.ResearchService.search`, the replay day's close under it from `lookup(slug, t, {news: false})`, Buy / Sell, Amount, Shares, Place, the auto-sell switch, the fill note), `rp-deals` (filter buttons `button[data-inv]`, kept with `Address.replace("replay", {r, inv})`), `rp-picks` (Copy fills the order box as a buy and focuses Amount). Place and Sell all: `Dialog.open(orderConfirmation(...))`; false sends nothing; true re-reads the snapshot and sends nothing if the replay ended or its day changed; then one `order`; on 200 a toast "Bought|Sold <qty> <symbol> at <filled_avg_price>" from the engine's order, the boxes cleared, the snapshot read again; on failure the engine's words. Auto-sell on: `Dialog.open({title: "Auto-sell at your trailing stops?", body: "During each step, any position of yours at or below its trailing stop is sold at that day's close. Practice money inside this replay only.", confirmLabel: "Turn on"})`; off: no dialog; the switch shows the engine's answer, not the click.

- [ ] **Step 1: Extend the builder and the fixture tests** (rebuild-and-compare; the order answer's keys equal `LocalPaperBroker.submit_order`'s).
- [ ] **Step 2: Write the failing checks:**

```js
check("Place opens the confirmation; Cancel sends nothing; one confirmed press sends one order", async () => {
  const p = page({dialog: [false, true]}); await p.typeOrder({symbol: "SAMPLE-A", side: "buy", qty: "3"});
  await p.click('[data-action="place"]'); assert.strictEqual(p.posts.length, 0);
  await p.click('[data-action="place"]'); assert.deepStrictEqual(p.posts, [["order", "sample-replay-one", {symbol: "SAMPLE-A", side: "buy", qty: 3}]]);
});
check("no figure the browser adds up", () => {
  const m = ReplayDeskModel.you(fx("trial").stepped);
  assert.ok(!("invested" in m.account) && !("total" in m.rows[0] && m.rows[0].total !== undefined));
  assert.strictEqual(m.account.total, Format.inr(fx("trial").stepped.you.equity));
});
check("the investor filter comes from the address only when it is one of the engine's investors", () => { /* inv=<b>x</b> ignored */ });
```

  Also: Sell all opens a dialog naming the quantity; nothing is sent on Escape; a click on a deal's stock fills the order box (and a buy deal sets Buy) and asks the look-up, sends no order; Copy sends nothing; order controls are absent once ended; `order_refused_suspended` shows the engine's words; the auto-sell switch asks only when turning on; markup in a company name, an investor name and an error is escaped; no `confirm(` call anywhere in the page files.
- [ ] **Step 3: Run and see it fail,** then implement.
- [ ] **Step 4: Run the task checks.** Expected: pass.
- [ ] **Step 5: Commit.** `git commit -m "next: Replay practice desk: your holdings in the engine's figures, a practice order and Sell all behind a confirmation, auto-sell, the agent's picks and the deals public on the day"`

### Task 6: Look-up, position size, trade cost, the two tools, and Claude's earlier answers (read-only)

**Files:**
- Create: `tests/fixtures/next/replay-tools.json`, `trading_agent/ui/next/pages/replay-tools-model.js`, `trading_agent/ui/next/pages/replay-tools.js`
- Modify: `tests/next_replay_answers.py` (`build_tools(root)`), `trading_agent/ui/next/index.html`, `trading_agent/ui/next/styles/replay.css`, `tests/next_replay_harness.js`, `tests/test_next_replay.py`, `tests/test_next_pages.py`, `tests/next_shell_harness.js`, `tests/fixtures/next/README.md`

**Interfaces:**
- Fixture keys: `lookup` (news=0, with `position`), `lookup_unlisted` (a symbol before its listing: the clocked `LookupError` words in `momentum_summary`), `lookup_bad` (`__error` 400 the `check_ticker` words), `news` (announcements from the fake client, one `file` under `https://example.invalid/`, one with a `javascript:` file, one with markup), `news_error`, `deals_stock` (90 days, one stock), `size`, `size_warning` (suspended), `size_zero` (`{qty: 0, reason}`), `size_bad` (`__error` 400 "risk % and max position % must be between 0 and 100"), `cost`, `cost_bad`, `tool_job`, `tool_done_signal`, `tool_done_factor`, `tool_refused` (refused while an exclusive job runs), `tools` (both results on the current day), `tools_none` (`{}`), `claude_none`, `claude_two` (two entries), `blind_partial` (a partial saved report: verdict "… (partial, 2 of 5 cases)").
- `IDEV.ReplayToolsModel.lookup(result, newsResult|null, dealsResult|null) -> {state, message?, ticker, price, verdict, summary, chart: {title, lines}, position: null|{cost, stop}, news: {state, items: Array<{at, category, text, link}>, note}, deals: {state, rows, note}}`: chart lines "Price" solid and "200-day average" dashed from `history`, as stored; `price` `Format.inr`; `verdict` the engine's word + " momentum"; `summary` the engine's `momentum_summary`; news items through `IDEV.StockModel.safeLink` (already exported, `stock-model.js:40-44`, `192`); pending news "Loading NSE announcements… the first look-up of a company takes up to half a minute."; none "none in the 60 days before the replay date" or the engine's `announcements_error`; deals "public by <day> only".
- `IDEV.ReplayToolsModel.size(result) -> {state, message?, warning, rows: Array<{label, value}>, basis, useOnOrder: null|{symbol, qty}}`: rows Name today, Your equity, Price, ATR(14) (with `atr_pct`), Shares, Position, Stop, Max position, Round-trip cost ("<total> (<total_bps> bps)"); `basis` `basis` or `reason` + " · as of <day>"; `useOnOrder` null when ended, `qty` 0 or a warning.
- `IDEV.ReplayToolsModel.cost(result) -> {rows: Array<{label, buy, sell}>, charges, total, slippage, breakEven}`: Brokerage, STT, Exchange, SEBI fee, Stamp duty, DP charge, GST; `charges` "<inr> (<charges_bps> bps)"; `total` "<inr> (<total_bps> bps)"; `slippage` "+ slippage <n> bps a side"; `breakEven` "A trade must gain at least <total_bps / 100 with 2 decimals>% just to break even." (a unit change of the engine's figure).
- `IDEV.ReplayToolsModel.tools(result) -> {state, items: Array<{title, text}>}`: title "Signal lab|Factor backtest as of <day>, <years> years"; `text` the engine's `text` in a `<pre>`; empty "Run a tool to see how the strategies looked with the data available on the replay date."
- `IDEV.ReplayToolsModel.claude(snap) -> {ready, note, warning, blind: string|null, answers: Array<{date, summary, calls: Array<{action, ticker, confidence, line}>}>}`: `note` "<n> ask(s) in this replay" or "Needs ANTHROPIC_API_KEY in .env"; `warning` exactly "Claude was trained on data after most replay dates, so an answer here may use hindsight. Its replay record is shown for interest only and is never a reason to trust it with real money."; `blind` today's sentence ("Blind-ticker test (<run day>, <cases> cases): <verdict>. Claude was asked the same question with the company hidden; …", the two branches of `replay.js:125` comparing `noise_flips` with `stance_flips`, every number as the engine wrote it), null when `blind_test` is null; each answer headed "<day> · may include hindsight".
- Sections `rp-tools` (years box 1 to 5, "Run signal lab", "Run factor backtest": one press posts `tool`, both off while that job runs, progress "Loading up to five years of prices before the replay date…" then the job's messages, then `tools` read again; refused words shown, never polled), `rp-lookup` (box with suggestions, Check, the result; Position size fills the size box and sizes), `rp-size` (Use on order fills the order box with the symbol and shares, sets Buy; sends nothing), `rp-cost` (Use on order fills the amount; sends nothing), `rp-claude` (warning, blind line, answers; no Ask button yet).

- [ ] **Step 1: Extend the builder** (`build_tools`) and the fixture tests (rebuild-and-compare; `tools.signal_lab` keys equal what `ReplayApp.tool` stores; `blind_partial` built by `blind.save_report` with `complete: False`).
- [ ] **Step 2: Write the failing checks:** the hindsight sentence appears verbatim on every replay view (fresh, stepped, ended, no key) and the blind line whenever `blind_test` is set; a `javascript:` announcement file gives text with no link; no "What this means" text anywhere; the tool buttons are off while their job runs and a refused tool is never polled; `size_zero` shows the engine's reason and no Use on order; `lookup_unlisted` shows the engine's words and an empty chart; the news call is made only after the look-up answered and only for the latest typed stock (a newer look-up wins); markup in an announcement and in Claude's words is escaped.
- [ ] **Step 3: Run and see it fail,** then implement.
- [ ] **Step 4: Run the task checks.** Expected: pass.
- [ ] **Step 5: Commit.** `git commit -m "next: Replay look-up, position size, trade cost and the two tools as of the replay date; Claude's earlier answers with the hindsight warning and the blind-ticker line"`

### Task 7: Ask Claude about this day (one paid call per confirmed press)

Built only if the owner agrees to D3. Without it, the page is complete and read-only for Claude.

**Files:**
- Modify: `tests/next_replay_answers.py` (keys added to `replay-tools.json`), `tests/fixtures/next/replay-tools.json`, `trading_agent/ui/next/pages/replay-tools-model.js`, `trading_agent/ui/next/pages/replay-tools.js`, `tests/next_replay_harness.js`, `tests/test_next_replay.py`

**Interfaces:**
- Fixture keys: `ask_answer` (the fake client's tool-use answer through the real `claude.ask`), `ask_no_key` (`__error` 403 "Ask Claude needs ANTHROPIC_API_KEY in .env"), `ask_ended` (`__error` 400), `ask_busy` (`__error` 409).
- `IDEV.ReplayToolsModel.askConfirmation(snap, ticker|null) -> {title, body, rows, confirmLabel}` exactly as D3.
- In `rp-claude`: "Ask Claude" (`data-action="ask"`), off when `claude_ready` is false, when ended, and while a request is in flight. Press: `Dialog.open(askConfirmation(...))`; false sends nothing; true sends one `ask` with the looked-up stock or null; on 200 the snapshot is read again (the answer appears at the top with "may include hindsight"); on a timeout "The answer did not arrive in time. Claude may still have answered, and the call may have been charged; the replay is read again in a moment." and the snapshot is read again once, never the ask.

- [ ] **Step 1: Extend the builder and fixture tests.**
- [ ] **Step 2: Write the failing checks:** Cancel and Escape send nothing; one confirmed press sends exactly one ask; a second press during the request sends nothing; a timeout never resends; the dialog says "paid call" and "hindsight"; the button is absent or off without a key and once ended; `ask_busy` shows the engine's 409 words.
- [ ] **Step 3: Run and see it fail,** then implement.
- [ ] **Step 4: Run the task checks.** Expected: pass.
- [ ] **Step 5: Commit.** `git commit -m "next: Ask Claude about the replay day, one paid call per confirmed press, never resent"`

### Task 8: The browser check, the pictures, the README and the roadmap

**Files:**
- Modify: `tools/next_check.js`, `tests/test_next_shots_guard.py`, `docs/superpowers/plans/2026-12-14-rebuild-roadmap.md` (row 8)
- Create: `docs/design/rebuild/stage8/README.md`, `tests/test_next_stage8_folder.py`

**Interfaces:**
- `node tools/next_check.js [--shots] --stage8`, built like `--stage7`: `OUT8 = docs/design/rebuild/stage8`, `STAGE8_FILES = /^replay-[^/\\]*\.jpg$/`, `STAGE8_SHOTS` for a scratch folder, `shotsPlan` refusing every other stage's folder (four now plus stage 1). `/api/state`, `/api/approvals`, `/api/freshness`, `/api/search` and every `/replay/api/` GET are answered from the fixtures through `page.route`. POST: only the replay POSTs a flow below presses are answered (from the fixtures) and recorded; any other POST, any `/api/` POST, a GET without a fixture and any request to another origin fail the run. The Stop button is never pressed.

- [ ] **Step 1: Extend the check.** States: `list` (three replays), `list-empty`, `new-refused`, `fresh`, `stepped`, `running` (a step job in progress), `busy` (409), `ended`, `ended-offline`, `tools` (look-up with news and deals, size, cost, both tools), `stopped` (`state_halted`: header STOPPED and the Replay badge), `nokey` (Ask off, "Needs ANTHROPIC_API_KEY in .env"), `hostile`. Widths: `stepped` at 1440, 1024, 768 and 480; the rest at 1440. Fail the run on: a section still "Loading…" after 5 seconds; "NaN", "undefined", "null" or "Paper trading only" in the page text; the mode badge missing or replaced on any replay view; the Replay badge missing on any replay view or present on any other page; the hindsight sentence missing on a replay view; sideways page scroll; a table wider than its box without the scroll cue; anything in browser storage; a `<form>`; every existing check (contrast at least 4.5:1, focus outlines, 44 px targets, duplicate ids). Flows: on `list` start a replay (the create job, polled to done, opens it); on `stepped` press +1 month and see the progress line, the buttons off, then the new day; press Place with shares typed, see the dialog rows and "never sent to Groww", press Cancel and check no POST was recorded, then Confirm and check exactly one `/order` POST; press End, Cancel, no POST; on `stepped` with a key press Ask, Cancel, no POST (and, if Task 7 is built, Confirm, one `/ask`); open a confirmation and check its Stop button is present; on `new-refused` check no `/replay/api/job/` read was made.
- [ ] **Step 2: Run it.** Run: `node tools/next_check.js --stage8`, then `node tools/next_check.js --stage8 --shots`. Expected: exit 0 and 18 JPEG files (quality 45) in `docs/design/rebuild/stage8/` (the 16 page states and widths, `replay-order-confirm-1440.jpg` and `replay-ask-confirm-1440.jpg`), together under 6 MB. The plain run and `--stage5`, `--stage6`, `--stage7` still pass and write nothing.
- [ ] **Step 3: Guard the folder.** `tests/test_next_stage8_folder.py`: only `.jpg` files and `README.md`, under 6 MB. `tests/test_next_shots_guard.py`: a stage 8 run leaves the other stages' folders byte-identical and clears only `replay-*.jpg`.
- [ ] **Step 4: Write `docs/design/rebuild/stage8/README.md`** in the stage 7 README's form: how the pictures are made (offline sample dashboard serving the page files only, every answer from `replay-home.json`, `replay-trial.json`, `replay-tools.json`, built by the replay engine with fakes by `tests/next_replay_answers.py`, the clock fixed at 15 Dec 2026, 10:30 IST, invented names only), a table of states and widths, what the check asserts, and **Known limits**: the old `/replay` page stays until stage 10 and both read the same replays; replay POSTs are accepted at the server while trading is stopped (D4); Ask Claude has no spending cap at the server (D3); the first replay request starts the engine's ten-year price warm-up after 20 seconds (`REPLAY_WARM`); tool results are kept in memory and vanish on a restart; a refused job's id is the next real job's id, which is why the page never polls it; the browser-computed figures, deal markers and "What this means" boxes left out (D5); search, Ask bar and voice are not on this page (later stages); the Screener is stage 8b; the pictures cannot show the 20-second warm-up or real network delays. Then the calls made: every route above and the seven POSTs.
- [ ] **Step 5: Run everything once.** Run: `python -m ruff check . && python -m mypy && timeout 900 python -m pytest -q -n auto --deselect tests/test_ops.py::test_ten_check_errors_give_no_fail_a_raising_tick_gives_one_and_a_clean_tick_gives_ok`, on the tree and on a clean export. Expected: all pass.
- [ ] **Step 6: Update the roadmap.** Row 8 becomes two rows: `8a | [Laptop: Replay in the new shell](2026-12-16-rebuild-8-replay.md) | Built; look pending the owner. Replay POSTs on their own frozen list of seven (owner decision D1, <date>) | Stages 0, 1, 7 | Cloud session` and `8b | Laptop: Screener in the new shell | Not written | Stages 0 and 1 | Cloud session`. Commit. `git commit -m "next: browser check and pictures for Replay in the new shell"`
- [ ] **Step 7: Show the owner** `replay-stepped-1440.jpg`, `replay-ended-1440.jpg`, `replay-order-confirm-1440.jpg` and `replay-stopped-1440.jpg`, and ask whether Replay looks and behaves as they expect.

## Calls made in this plan (the owner can overrule each)

- **Replay reads go through their own exact pattern** in the Api client, not through `/api/`; the replay page never reads `/api/state` itself (it asks `IDEV.App.stateData({maxAgeMs: 60000})` for running jobs and the halt only).
- **Longer time limits** for the slow replay reads and POSTs (fact list in Task 1), because the engine downloads NSE files and calls Claude inside those requests; a POST that times out is never resent.
- **The race and What happened next draw the engine's rupee curves as stored**, three named lines; the Start line is said in words.
- **The Scorecard's year figure** shows only when the replay spans at least 365 days, as today.
- **The investor filter lives in the address** (`inv`), the open replay in `r`.
- **Steps and the two tools get no confirmation** (as today): they change only the replay's practice files or a memory-only result, and a step is the page's main action. Place, Sell all, End, turning auto-sell on and Ask each get one.

## The owner's decisions (2026-12-16)

The owner answered "Yes" to the three recommendations after today's Replay page was run with fakes:

- **D1:** exactly the seven replay sending addresses are allowed, in their own frozen list. Nothing else.
- **D3:** Ask Claude is kept, behind a confirmation that says "paid call", "may use hindsight" and names the exact share
  that will be sent (or says that none is sent). One call per confirmed press, never resent.
- **D4:** Replay keeps working while trading is stopped; the Stop button and the real mode badge stay visible, and a line
  says Replay is practice only.

## Added from the run of today's page (binding on every task)

The run (trip-wires on Groww, real orders, approvals, settings and Stop; none fired) found these in today's page. The new
page must not repeat them:

1. A practice order, Sell all, turning auto-sell ON and End each need the shell's confirmation box. Enter in the amount
   box never places an order.
2. When the replay day changes, the look-up, position size, trade cost results and the price under the order box are
   cleared. Every one of them shows the replay day it was computed for. "Use on order" is not offered from a result of
   another day.
3. A refused job is never followed. Two refusals and the next real job can share one id, and the job route returns jobs
   of any kind: check `ok: false` and `finished_at` on the answer first, and check `kind` on every poll. A 409 ("a step
   is running") is shown in the server's words and never retried by the page.
4. The deals summary of an ended replay is requested once per ended replay, not on every redraw.
5. The tools are off on an ended replay (the server would accept them; the page does not send them).
6. The Ask confirmation shows exactly the ticker in the request body. While an Ask is in flight the page's other replay
   controls are off (the server holds the replay's lock for as long as the AI takes).
