# Rebuild Stage 9b: the Practice Side, Dismiss and Restore, Ask, and the Rest of the Stock Page

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: the owner answered the three open questions on 2026-12-22 (see "The owner's decisions"). Part 1 is being built task by task. Written 2026-12-22.

**Goal:** Everything the roadmap assigned to stage 9b (`2026-12-14-rebuild-roadmap.md`, "Assigned to stage 9b"), so that stage 10 can remove the old dashboard without losing a feature. Four parts, built, reviewed and pushed on their own, in this order:

| Part | What | Sends |
|---|---|---|
| 1 | **The practice side.** The Live and Practice switch, the PRACTICE badge and tinted edge, the Demo banner and its two resets, the practice portfolio (stats, tax line, positions, stop editor, Close, "What if I sell?"), the paper order, waiting orders, "Sold by stop-loss", "Copy into practice account" | Nine practice addresses, only ever under `/demo/api/` |
| 2 | **Dismiss and Restore** of a recommendation; the Paper buy button on a card; the hand-offs that fill the paper order (look-up, stock page, position size); position size and trade cost | Two addresses (dismiss, restore); the hand-offs send nothing |
| 3 | **Search (the command palette), the Ask bar and voice** | One address (`/api/ask`), on the Live side or under `/demo` by the view |
| 4 | **The rest of the stock page** (financials, shareholding, technicals, similar stocks, the NSE or BSE switch, US, UK and Japan look-ups) and the two Strategy lab leftovers (the owner said build both, D3) | Nothing |

This document plans Part 1 in full. Parts 2 to 4 get their task lists when the part before them is built, as stages 5 to 9 did. Part 2 is planned in [2026-12-22-rebuild-9b-part2-dismiss-handoffs.md](2026-12-22-rebuild-9b-part2-dismiss-handoffs.md) and is built, not approved (2026-12-23; pictures in `docs/design/rebuild/stage9b-2/`). Part 3 is planned in [2026-12-23-rebuild-9b-part3-search-ask-voice.md](2026-12-23-rebuild-9b-part3-search-ask-voice.md) and is built, not approved (2026-12-23; pictures in `docs/design/rebuild/stage9b-3/`); the owner answered its three decisions. Part 4 is planned in [2026-12-23-rebuild-9b-part4-stock-page-strategy.md](2026-12-23-rebuild-9b-part4-stock-page-strategy.md) and is not started (2026-12-23); it has two open decisions for the owner.

**Architecture:** the same three layers as stages 5 to 9. *Services* are the only files that name engine routes; pure *models* turn the engine's answers into words; *pages* draw them with the stage 1 components. Part 1 adds a fourth frozen list to `services/api-client.js`, `PRACTICE_POSTS`, with two new methods, `practiceGet` and `practicePost`. They are the only code that can form an address under `/demo/api/`, and they can form nothing else. `ui.py` is not changed.

**Tech stack, task checks, house style:** as the stage 9 plan (`2026-12-19-rebuild-9-health-settings.md`).

**Spec:** `docs/superpowers/specs/2026-12-14-idev25-rebuild-design.md`: Shell (lines 326 to 330: Live, Practice and Replay are told apart by a labelled badge and a tinted edge, never by colour alone); destinations table (336 to 344: paper order, practice portfolio and waiting orders on Deals and orders; the switch on the Shell); audit homes (350 to 353); rules for every laptop screen (362 to 378); anti-goal line 59 (real and practice money never in one total). Audit: `features.md` rows 20, 22, 49 to 54, 84, 85; `safety.md` S3, S5, S12, S14, S16 to S20, S23 to S25, S41 to S47, S60.

---

## How today's practice side was checked (2026-12-22)

Three read-only surveys of the code at `origin/master` c624d65 (scratch, not committed). Every claim below has a line reference in `trading_agent/ui.py` unless another file is named. The code was read; the routes were not exercised. Task 1 exercises them.

1. **No practice route can reach a real order, on either address.** On the Live address, order and close are refused 403 before any broker read (`_practice_orders_only`, 1939 to 1946); stop (2030), cancel (1935) and the four `/api/practice/` routes (`_demo_only`, 351 to 354) likewise. On the Demo address the handler swaps to `app.demo` (3299 to 3304, 3578 to 3581): a child built with `groww_live_orders=False`, no notifier keys and no `.env` (326 to 342), whose broker is always the `LocalPaperBroker` (360 to 386). `paper_only` (406 to 408) is a second guard.
2. **The Demo address shares the Live state file.** The child keeps `state_dir`: one `state.json`, one `state/HALT`. So the kill switch refuses order, close, practice sell, copy, reset to Groww and reset on the Demo address too (`HALT_REFUSED_POSTS`, 117 to 119); it does not refuse cancel, stop, sell preview, dismiss or restore.
3. **`/api/reset` is one path with two meanings.** On the Live address it deletes `state.json` ("Forget seen deals", 2102 to 2126). Under `/demo` it starts the practice account over. The shell already allows the Live one (`SETTINGS_POSTS`).
4. **The Demo state never says real orders are on.** `/demo/api/state` always answers `real_orders_persisted: false`, `live_orders: false`, and a `settings.mode` that is never "live" (1018 to 1024, 1098, 1122 to 1124).
5. **The server asks no confirmation** for order, close, practice sell or either reset (S45 to S47 are browser-only), and has no guard against a double press. A filter-held buy answers 409 `filter_warning` unless `override_filters` is JSON `true`; the price-band refusal is a hard 400. A second copy answers 409 `needs_confirm` unless `confirm_again` is sent.
6. **"What if I sell?" writes one thing.** A non-null `held_over_year` in a preview is saved on the practice position (2232 to 2233).
7. **`/api/size` and `/api/lookup` on the Live address read through the real Groww broker** when real orders are on (2578 to 2595, 1334). Under `/demo` they read the practice account.
8. **The new shell cannot name any of this today.** `IDEV.Api` accepts only paths that start `/api/`, and `tests/test_next_shell.py` (200 to 215) with its Node twin bans `/demo/api`, `/api/order`, `/api/practice/`, `/api/dismiss`, `/api/restore` and `/api/ask` as text anywhere under `trading_agent/ui/next/`.
9. **Today's page:** one file serves `/` and `/demo`; `api()` adds the `data-api` prefix. The switch stores `ta.portfolioMode` and moves between `/` and `/demo`. The order form, Close and the recommendation's Paper buy use the browser's own confirm box; the resets, the copy and Sell use an inline question. No button has a busy state.

## Found while planning, not changed

- **The Live "Forget seen deals" deletes the whole of `state.json`** and writes back only the practice curve and the practice stop fills. The file also holds the GTT stop records (`state.py` `GTT_KEYS`) and the real order history. Read from the code, not exercised. Raised with the owner as its own task; this plan does not touch it.
- A dismiss on the Demo address hides the recommendation on the Live page too (one file). Kept as today.
- `practice/sell` caps a too-large quantity silently where the preview refuses it. Kept; the new page never sends more than the preview showed.

## Found while building (Tasks 1 and 2, 2026-12-22)

- **Finding 1, corrected.** The practice account's broker is the `LocalPaperBroker`, but it is not true that no Groww client is built for it: `runner.make_practice_broker` builds a read-only one (`live_orders=False`) for prices while the Groww window is open, and the two copies read holdings through a read-only client of their own. `tests/test_next_practice_safety.py` asserts that every Groww client a practice request builds is read-only and that only price and holdings reads happen on it.
- A practice copy also writes files about the real portfolio (`groww_holdings.json`, `equity_history.json`, the price archive), and writing the practice curve writes `state.json.bak`. Nothing reaches Groww.
- With Groww as the broker and no credentials at all, `/demo/api/practice/copy-groww` dropped the connection with no answer (seen once by the test's author, cause not confirmed, no test). The page treats an answer that does not arrive as "Not known" (C5).
- `practicePost` on a client with no `fetch` rejects without `notSent`; the page reads that as "Not known", which is the safe side.
- Task 8 is built: `node tools/next_check.js --stage9b` (20 states, 62 pictures in `docs/design/rebuild/stage9b/`). The check found two defects in the pages, both fixed with the smallest change: the practice tables scrolled inside their box with no cue at the right edge (at 1440 px the Close button of a position is out of view), so `pages/practice.js` now sets `data-more="right"` as the other pages do; and the two links in the Deals page's Live-only line were 16 px tall, so `.practice-notice a` is a 44 px target. One answer was added through the builder (`lookup_band`, the look-up of the stock the price band refuses). Seen in the pictures, not changed: at 390 px a waiting order's "Waiting" wraps beside its note, and the Stop-loss list cuts its longest label; the header's "As of" (the Live fixture, 10:30) differs from the practice line's (11:00) because the fixtures were built at different minutes.
- Task 7 is built: Overview, Deals and orders and AI research are "mixed"; Strategy lab and Screener are the new kind "shared"; System health stays "live-only"; Replay never takes the choice. Overview's money tiles are the practice account's, read from the practice state, and never fall back to Live figures; its performance chart is marked Live only. On Deals, the approvals and the order history are not drawn, read or timed in Practice (this differs from call C3, which had the history show practice fills: the practice account's orders stay on Portfolio). On AI research the look-up reads `/demo/api/lookup` and so takes an NSE code only. Live markup is byte-identical (`tests/next_context_live_baseline.json`). Left as is: Screener's "Held" mark is the engine's union of saved Groww holdings and the practice account; Strategy lab's six paper accounts sit under "not account money"; the header offer banner's Review link lands on Deals' Live-only line. Found, not changed: on the Live address with real orders on, the look-up card says "The practice account holds…" for what is the real holding (`stock-model.js`, older than this stage). (Checked later: with a real broker `/api/lookup` answers no `position`, so this could not show; the card now words the holding from the engine's own mark, `position.paper`.) Not checked in a browser: the look-up pressed in Practice, a failed practice read, widths 1024 and 768, the light theme.
- Task 6 is built: `pages/practice.js` draws the practice sections inside the Portfolio destination when the account is Practice (no ninth destination); the Live-only sections stay, each marked "Live only"; the Live markup is byte-identical (`tests/next_portfolio_live_baseline.json`). Cancel, Save stop and the sale preview have no confirmation, as today. "Stopped" comes from the Live state the shell already reads. The copy confirmations name no count of holdings, because counting would need a Live read. Not pressed in a real browser: the two copies, the two 409 questions, the stopped state.
- Tasks 4 and 5 are built: `tests/next_practice_answers.py` (every fixture is one request through the real handler to `/demo/api/...`), `pages/practice-model.js`, 35 harness checks.
- **Totals, added 2026-12-22 at the owner's request (after Part 1 merged).** `LocalPaperBroker.open_totals()` supplies invested, value now and open profit or loss (with its percentage), and the state carries it as `open_totals` for a paper account only. It reuses the positions the state already read, so no price is read a second time. If any position has no price, value and profit or loss are None and the page says "Not available" with the count; today's page counts such a position as zero, which shows a false loss. The page shows the three as tiles and still adds nothing up. Per-row invested and the stop-sales total are still not supplied. The note below describes the state before this change.
- **The engine sends no totals for three of today's four stats.** `account` and `performance` carry equity, cash, `pnl` and `pnl_pct` only: no invested total, value-now total, open profit-or-loss total, per-row invested amount or stop-sales total. Today's page adds them up in the browser. The model marks them `supplied: false`; the page (Task 6) shows only the figures the engine supplies (account total, cash, since start, each row's value and profit or loss) and does not add anything up. Engine totals would be a `ui.py` change and are the owner's call.
- **The client drops the engine's flags on a refusal** (`filter_warning`, `needs_confirm`, `copied_on`): a failure reaches the page as `{status, message}`. The model reads the flags when present and otherwise recognises the engine's sentence. Task 6 makes `practicePost` carry those three flags.
- An Indian look-up has no `view_only` key; only a foreign one has it. Waiting orders can carry `note`, `fill_qty` and `fill_price`. The engine's filter sentence already ends with the question.
- Task 3 is built: the switch, the `PRACTICE · practice money only` chip, the edge (`--practice: #EE82D8`), `App.practiceState()` through a read-only `services/practice-service.js`, and a notice on every page that has no practice view yet ("This page shows your Live account. Its practice view is not built yet."; System health: "Live only: this page controls or reports on the real agent."). `Address.replace` keeps the account when a page rewrites its own address, so the address never says Live under a PRACTICE chip.
- Task 1 is built: `PRACTICE_POSTS`, `practicePost`, `practiceGet`, both source scans, 120 scan cases. Task 2 is built: 31 tests on the real handler with real orders on.

## Calls made (the owner can change any of them)

**C1. One shell, two contexts.** The header gets a two-button switch, Live and Practice. Practice is a *context* of the same shell at `/next`, like Replay: a labelled `PRACTICE` chip and a tinted edge (a new token, `--practice`, checked at 4.5 to 1 like every ink). There is no second page and no `/demo/next`. The choice lives in the address (`#deals?account=practice`), never in storage, so a link or a refresh says which account it shows.

**C2. The mode badge always comes from the Live state.** In the Practice context the header still shows the real mode (for example "Real orders: you approve each") beside the `PRACTICE` chip. Nothing is ever derived from the Demo state about real orders (finding 4).

**C3. In the Practice context, sections show practice money or say they are Live only.** Overview's value, chart and tiles, Portfolio's profit and loss by holding, order history and the recommendations read the practice state. Approvals, the Groww holdings table's Stop column, portfolio analysis, System health and Settings are unchanged and keep their "Live page only" words. Real and practice money are never added together and never share a table (spec anti-goal, line 59).

**C4. Every practice send has a confirmation in the page; none needs a typed word.** The shell's own dialog (`ConfirmationDialog`) replaces the browser's confirm box. Each dialog says in words that it is the practice account and that Groww is not touched, and carries the Stop button like every other dialog. Cancel a waiting order and Save a stop have no confirmation, as today.

**C5. One send at a time, never re-sent.** While a practice request is in flight its button is disabled and reads "Sending…". An answer that does not arrive reads "Not known: check the practice portfolio", and the page reads the state again; it never sends the order a second time (the rule the approvals page already follows).

**C6. The practice reset can only go to the practice side.** `practicePost("/api/reset")` is sent to `/demo/api/reset` by construction; the Live `settingsPost("/api/reset")` is untouched. A test proves neither method can reach the other's address, and a test on the real handler proves a practice reset leaves `state.json` byte-identical.

**C7. Words.** The safety-bearing sentences of today's page are kept word for word (listed in Task 5). "Paper trading only" is never shown (spec line 377); the practice words are "Practice account only; Groww is never touched."

**C8. Position size for the paper order reads the practice account** (`practiceGet("/api/size…")`), never the Live address (finding 7). Position size and trade cost as tools of their own are Part 2.

## The owner's decisions (2026-12-22)

**D1. One dashboard with a Live and Practice switch** (C1 stands). No separate Practice page.

**D2. In the Practice context the Live-only sections stay visible with their "Live only" note** (C3 stands), "with practice sell": the Groww holdings rows keep "What if I sell?" in the Practice context, as on today's Demo page (the preview priced from the Groww holding, `source: "groww"`, and the practice Sell only for what the practice account holds).

**D3. Build both Strategy lab leftovers in Part 4:** the Monte Carlo fan chart, and Export JSON with Open in Screener.

---

## Part 1 tasks

### Task 1: The practice client, and the fences around it (built 2026-12-22)

**Files:** `trading_agent/ui/next/services/api-client.js`, `tests/test_next_shell.py`, `tests/next_shell_harness.js`, new `tests/practice_scan_cases.json`.

- [ ] Tests first. `PRACTICE_POSTS` is frozen and holds exactly nine paths, written once: `/api/order`, `/api/order/cancel`, `/api/close`, `/api/stop`, `/api/practice/sell-preview`, `/api/practice/sell`, `/api/practice/copy-groww`, `/api/practice/reset-to-groww`, `/api/reset`.
- [ ] `practicePost(path, body)`: exact match in the list, a plain object body, then sends to `"/demo" + path`. `practiceGet(path)`: an `okPath` `/api/` path, sent to `"/demo" + path`. The prefix is one constant, used on two lines. A refusal before sending is `{status: 0, message: REFUSED, notSent: true}`.
- [ ] Bypass cases, each must be refused without a request: a path that already starts `/demo`, `//`, `..`, encoded slashes, a trailing space, another case, an array body, a path from another list (`/api/settings`, `/api/kill-switch`, `/api/approvals/approve`), and each of the nine through `post` and `settingsPost` (only `/api/reset` may pass `settingsPost`, to the Live address).
- [ ] Source scan (Python and Node twins): `/demo` may appear under `trading_agent/ui/next/` only in `api-client.js`; the nine paths may appear only in `api-client.js` and in the one new `practice-service.js`, each as `practicePost("<literal>"`; the pinned counts of sending addresses are updated.

### Task 2: The engine boundary test (built 2026-12-22)

**Files:** new `tests/test_next_practice_safety.py`, in the style of `tests/test_next_settings_safety.py`.

- [ ] The real handler (`ui.make_server`) over a real `App` on a temp state dir with `groww_live_orders=True`, `use_groww=True`, a fake Groww client that fails the test if any order method is called, and trip-wires on the approvals, settings and kill-switch methods.
- [ ] The client's nine equal the engine's practice routes. Each practice POST reaches only its own method on the child app; none reaches the Groww client, a real-order entry point, `/api/approvals/…`, `/api/settings` or the kill switch.
- [ ] The same nine sent to the Live address answer 403, except `/api/reset`, which is covered by the settings safety test.
- [ ] While stopped: order, close, practice sell, copy, reset to Groww and reset are refused; cancel, stop and sell preview are not (finding 2).
- [ ] A practice reset leaves `state.json` byte-identical (C6). A dismiss is not on this list.

### Task 3: The switch, the chip and the edge (built 2026-12-22)

**Files:** `app.js`, `index.html`, `styles/tokens.css`, `styles/layout.css`, `state/address.js`, their tests.

- [ ] `contextFor` gains `practice` beside `replay`; the chip reads `PRACTICE · practice money only`; `data-context="practice"` on `.shell`; token `--practice` added to `EXPECTED` and `INKS`.
- [ ] The switch is two real buttons with `aria-pressed`, keyboard as today (arrows, Space, Enter). It changes `account=` in the address and nothing else. Replay ignores it.
- [ ] `App.practiceState()`: one shared `/demo/api/state` read, separate from `App.state()`; the mode badge keeps reading the Live one (C2). A test feeds a Demo state that says "no real orders" beside a Live state that is armed and expects the armed badge.

### Task 4: Fixtures (built 2026-12-22)

**Files:** new `tests/next_practice_answers.py`, `tests/fixtures/next/practice-*.json`.

- [ ] Built by the engine's own code with fakes and invented names: a practice state with positions of each stop type, a waiting limit order, a stop-loss sale, a tax line, `copy_info`; each POST's answer; each refusal (403 while stopped, 409 `filter_warning`, 409 `needs_confirm`, 400 price band, 400 not held).

### Task 5: The practice model (built 2026-12-22)

**Files:** new `pages/practice-model.js`, harness `tests/next_practice_harness.js`.

- [ ] Pure. Positions with stop words ("Trailing stop ₹…", "No stop: nothing will sell this automatically"); the four stats; the tax line with the engine's disclaimer; waiting orders; stop-loss sales with the engine's totals. No money figure is worked out in the page; a missing value reads "Not available".
- [ ] The confirmation texts (C4), each ending "Practice account only; Groww is never touched.", and the kept sentences: "Fills at the latest price, charges deducted. Never touches your real Groww account."; "Practice stops are checked every minute in market hours while the dashboard is running; prices may be delayed."; "This preview trades nothing."; "View only: no orders for US, UK or Japan stocks."; both reset questions ending "Your deals and recommendations stay, and Groww is not touched."
- [ ] The order form's rules as data: amount or shares, never both; a limit needs a price; a stop only on a buy; the filter warning's second question carries the server's sentence unchanged.
- [ ] Outcomes (C5): filled, waiting, refused with the server's reason, not known.

### Task 6: The practice page parts (built 2026-12-22)

**Files:** new `services/practice-service.js`, `pages/practice.js`, `styles/practice.css`; `pages/deals.js` (two new slots, shown only in the Practice context); `index.html` script order.

- [ ] The Demo banner with its two resets; the practice portfolio with the stop editor, Close and "What if I sell?" (preview first; Sell stays disabled until a preview for the same shares has arrived; `held_over_year` is sent only when the tick was changed, finding 6); the paper order; waiting orders with Cancel; Sold by stop-loss; Copy into practice account with the second question on 409.
- [ ] One request in flight per control (C5). Every engine text is escaped. Narrow widths stack; nothing scrolls sideways outside a table's own box.

### Task 7: The other destinations in the Practice context (built 2026-12-22)

**Files:** `pages/overview*.js`, `pages/portfolio*.js`, `pages/deals-sections.js`, `pages/research*.js`.

- [ ] C3, section by section, each with a test that a Practice figure is labelled practice and that no total mixes the two accounts.

### Task 8: Pictures, the folder and the roadmap (built 2026-12-22)

**Files:** `tools/next_check.js` (`--stage9b`), `tests/test_next_shots_guard.py`, new `tests/test_next_stage9b_folder.py`, `docs/design/rebuild/stage9b/`, the roadmap.

- [x] Each state at 1440, 1024, 768 and 390: empty account, positions, each dialog, a waiting order, a refused buy, stopped, not known. The README lists them with "Known limits" and says nothing is approved.
- [ ] The owner looks at the pages before the roadmap says more than "Built".

## What Part 1 does not do

Dismiss and Restore, Paper buy on a card, every hand-off, position size and trade cost as their own tools (Part 2); search, Ask and voice (Part 3); the stock page parts (Part 4); practice starting cash, which stays the read-only row Settings already shows; the offline sample's own reset words; releasing the kill switch; anything under `/replay/api/`; any change to `ui.py`.
