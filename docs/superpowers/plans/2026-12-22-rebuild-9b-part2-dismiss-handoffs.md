# Rebuild Stage 9b, Part 2: Dismiss and Restore, Paper Buy on a Card, the Hand-offs, Position Size and Trade Cost

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: planned 2026-12-22, after Part 1 was built and merged (PR #108). Tasks 1 to 4 are built (the client, the engine boundary test, the fixtures, the models) and Tasks 5 to 8 are built (Dismiss and Restore, the paper order of a card, the hand-offs, position size and trade cost: see "Found while building (Tasks 5 to 8)"); Task 9 (the pictures, the folder, the roadmap) is built (see "Found while building (Task 9)"). Part 2 is built, not approved: the owner has not looked at the pages (`docs/design/rebuild/stage9b-2/`). The calls below are mine; the owner can change any of them before or during the build.

**Goal:** the second of stage 9b's four parts (`2026-12-22-rebuild-9b-practice-side.md`): the things on today's dashboard that sit between research and the practice order. After it, the old page has nothing in this area that the new shell lacks.

| What | Where it lands | Sends |
|---|---|---|
| Dismiss and Restore of a recommendation | AI research, on each card and in the "Dismissed" list | `/api/dismiss`, `/api/restore` |
| Paper buy / Paper sell on a card | AI research, Practice view only | `/demo/api/order` (already in `PRACTICE_POSTS`) |
| Hand-offs that fill the paper order | From the stock drawer, the look-up card and a position-size result, to Portfolio's practice order form | Nothing |
| Position size | AI research, under the look-up | Nothing (a read) |
| Trade cost | AI research, beside position size | Nothing (a read) |

**Architecture, tech stack, task checks, house style:** as Part 1. Services are the only files that name engine routes; pure models turn answers into words; pages draw. `ui.py` is not changed.

**Sources:** the three surveys made for Part 1 (the old page's sections 8 and 9; the server's routes for dismiss, restore, size, costs; the shell) and audit rows for recommendations, calculators and hand-offs.

---

## What today's dashboard does (checked 2026-12-22)

- **Dismiss** (`POST /api/dismiss {index}`) and **Restore** (`POST /api/restore {index}`) work on both the Live and the Demo address and write the *same* `state.json`: there is one list. Neither is refused under the kill switch. A bad index answers HTTP 200 with `{ok: false}`. No confirmation; Restore shows "Restored."
- **The index is a position in a list**, not an id. The list is cut to its newest 500, and a Live "Forget seen deals" reset rewrites it, so an index read a minute ago can point at a different recommendation.
- **Paper buy / Paper sell** is drawn on the Demo page only, for a buy or sell call with a suggested amount, not dismissed, when the account is a paper account. It sends `{symbol, side, notional}` to the practice order route after a browser confirm, with the same filter-warning second question as the paper order form.
- **Hand-offs** only fill the form: the stock page's Practice buy and Practice sell, a position-size result's "Use in paper order", and address parameters (`?buy=`, `?sell=`). None of them sends an order. On the Live page they move the browser to the Demo page.
- **Position size** (`GET /api/size?ticker=`) sizes on the account behind the address: on the Live address with real orders on, that is the real Groww account (a read; it can build the Groww connection). **Trade cost** (`GET /api/costs?amount=`) is the same on both.

## Found while building (Tasks 1 to 4, 2026-12-22)

- **Tasks 1 to 4 are built; nothing is drawn yet.** `RESEARCH_POSTS` and `researchPost` in the client; `dismiss`, `restore`, `size` and `costs` in `services/research-service.js`; both source scans with 78 cases (`tests/research_scan_cases.json`) and 48 edits of the client (`tests/research_scan_edits.json`); `tests/test_next_research_sends_safety.py` (16 tests on the real handler with real orders on); `tests/fixtures/next/research-sends.json` from `tests/next_research_sends_answers.py`; the model parts in `pages/research-model.js` and the new `pages/tools-model.js`, 25 harness checks (`tests/next_tools_harness.js`). No page uses any of it until Tasks 5 to 8.
- **A dismiss does not leave "every other byte the same".** `State.save` rewrites the whole of `state.json` (the same content, in the engine's own layout) and keeps the file it replaced as `state.json.bak`. What is true, and tested: the parsed file differs in the `dismissed` mark of that one recommendation and in nothing else, and the bytes are exactly the engine's own writing of that state. A dismiss sets `"dismissed": true`; a restore removes the key.
- **The engine takes more than a whole number.** The handler runs Python's `int()` over the index, so `"1"`, `1.9` and `true` all name recommendation 1. `null`, a list or an object answers HTTP 500 (not 400); no index, or text that is not a number, answers 400. A second dismiss of the same recommendation answers `ok: true`; a restore of one that is not dismissed answers `ok: false`. The client sends only `{"index": <a whole number from 0 up>}`, built from the number itself.
- **The position size has three kinds of "no".** With no price the engine answers 200 with `qty: 0` and its `reason` ("no price or equity"). When the price is above the most it puts in one stock it answers 200 with `qty: 0`, its `basis` and no reason: the model says "The engine sized no shares." A stock it has no price for is a 400 with its words ("No price known for … yet").
- **The index hazard is real and is recorded as a test:** with 500 stored, one more recommendation makes the same number name the next recommendation, and the engine answers `ok: true` for the wrong one.
- **The paper button asks two things of the practice state, not one:** the engine marks the account as paper (`account.paper`) and names its local paper broker (`settings.broker`, the test today's page and the practice portfolio's Close use). It also needs the state to be the practice side's own (`page: "demo"`), so a Live state never produces a button.
- **"Sized on" in the Live view** reads `settings.mode` of the Live state: "live" is the real Groww account; "paper" or "recommend" is the practice account (with real orders off the Live address has no other account); anything else, or a state that is not the Live page's, reads "which account that is could not be read".
- **Only services may name the two reads.** `/api/size` and `/api/costs` are refused by the scans in every file outside `services/`.

## Found while building (Tasks 5 to 8, 2026-12-23)

- **Tasks 5 to 8 are built; Task 9 is not.** `pages/research.js` (Dismiss, Restore, the paper button), `pages/practice.js` (the order path shared out, the hand-off), `pages/research-stock.js` (the links), the new `pages/research-tools.js` (the two tools), styles in `research.css` and `practice.css`. 29 page checks in the new `tests/next_research_sends_harness.js` (run under two time zones and the 2031 clock), six source tests in `tests/test_next_research.py`, two in `tests/test_next_practice_page_safety.py`.
- **The Live baseline was not regenerated.** Each new part is drawn only when its own way out is handed to the page (the two sends and a fresh read; the order path; the tools model). The older rigs hand in none, so `tests/next_context_live_baseline.json` and `tests/next_portfolio_live_baseline.json` still hold byte for byte: that is the proof that nothing else on the Live page changed. In the browser every part is handed in. One consequence: the old line "Dismiss and restore stay on the current dashboard for now." is still in the model and is drawn only by a page with no sends (no browser page); it can go when the baseline is next remade.
- **The fresh read is the shell's own** (`App.state({fresh: true})`), so the header and the other pages get the same answer and a dismiss costs two state reads (before and after). When the read before the send fails, nothing is sent: "Nothing was sent: the list could not be read just now."
- **A button's number is read as digits only.** The first version read the attribute with `Number()`, so an empty attribute named recommendation 0; the harness caught it. A forged press for a card that is not drawn, a wrong kind or an odd number sends and reads nothing.
- **One dismiss at a time holds across page changes.** The mark of the request that is out is kept outside the page, per research service (as the practice sections do): a page drawn while one is out has its buttons off and says "A request is out. Wait for its answer."
- **The paper order of a card is the practice form's own path.** `practice.js` builds both in one function (`orderSpec`) and `create()` returns an `orders` part (start, stop, place, view) with no sections; the AI research page gets it from `PracticePage.orders()` in the Practice view only. So the confirmation, the filter question, the stopped state, "Not known" and the one-at-a-time mark are literally the same code, and a practice request out on Portfolio locks the card buttons too. While a paper request or its confirmation is open, Dismiss and Restore on the page are off as well.
- **The lead line of the recommendations changes in the Practice view** when a paper button is drawn: "Nothing on this page places a real order. A paper order uses practice money only, and asks you to confirm first." (The old line said nothing on the page places an order, which would be false there.)
- **`state/address.js` did not need a change.** `parse` and `replace` (which already keeps the account) were enough. The form takes `buy`, `sell` and `shares` out of the address whether or not they could be used, so a bad link does not stay in the address bar. A hand-off does not look the stock up (drawing still asks nothing but the account's own read); the cursor goes to the amount or shares box after the shell's own focus move.
- **The stock drawer had no read-only footer to reword** (that line is on today's page and on the Screener). The drawer now has one: "This panel only reads. Practice buy and Practice sell open the practice order form with this stock filled in. Nothing is sent from here."
- **"Position size" on the look-up card fills the box and moves the focus to "Work out size"; it does not ask.** On the Live address with real orders on, a size read can build the Groww connection, so the read stays one explicit press.
- **In the offline sample (`--demo`) the Live state says `page: "demo"`,** so a Live-view size there reads "Sized on the Live account: which account that is could not be read." Correct by the model's rule (it claims nothing it cannot read), but worth the owner's eye; the real Live address says `page: "live"`.
- Looked at in a real browser (the offline sample, 1280 and 390 px, dark theme): the cards with Dismiss, a dismiss and its restore, the Dismissed list opening, both tools with a result and with a refused input, the look-up card's links and Position size, the drawer's links and last line, "Use in paper order" filling the form with the PRACTICE chip showing, a refresh filling nothing, a bad link, the paper buttons, the dialog and a filled paper buy, the practice size. Nothing scrolled sideways and no control was under 44 px. Not looked at: "the list changed", "Not known", the stopped state, the filter question, 1024 and 768 px, the light theme (the harness covers the first four).

## Found while building (Task 9, 2026-12-23)

- **`node tools/next_check.js --stage9b2`** drives fifteen states at 1440, 1024, 768 and 390 px from the fixtures (60 pages) and, with `--shots`, writes 48 pictures (4.4 MB) to `docs/design/rebuild/stage9b-2/`. Its README lists each picture, what is checked, what was not seen in a browser and the oddities. `tests/test_next_stage9b2_folder.py` holds the folder and the tool together; `tests/test_next_shots_guard.py` has the new folder in every byte-for-byte comparison and a real narrowed run of its own.
- **Every send is one the state was meant to make.** A POST is answered only at an address of the client's own `RESEARCH_POSTS` (Live side) or `PRACTICE_POSTS` (under `/demo`) and only when the state has an answer for it; path and body are compared. In the whole run: one dismiss, one restore, one practice order.
- **The hand-off links were followed in the browser** ("Use in paper order", the drawer's "Practice sell", the address itself): Portfolio in Practice with the badge, the form filled once, the cursor in the box, the parameters gone from the address, the drawer closed, nothing sent; a refresh fills nothing.
- **No page defect was found** at 1024 and 768 px or in the states not looked at before ("the list changed", the stopped state). There is no light theme to look at: the new shell is dark only (`color-scheme: dark`).
- **The stage 6 browser check had gone stale** when Tasks 5 to 8 changed AI research: `--stage6` failed with 254 lines, all from five of its own assumptions (the page has four sections, no control beyond the look-up's, no link, the old "Dismiss and restore stay on the current dashboard" line, every drawer link leaves the site). Those five now allow exactly what Part 2 added, by selector; nothing else in that mode changed and it passes again. The stage 6 pictures were not remade.
- **Not driven in a browser:** "Not known", "Not changed: the list had moved", the filter question from a card, a paper sell confirmed, a dismiss in the Practice view, a size on the real Groww account, a real dashboard. The Node harness covers the first five.

## Calls made

**P1. One list, one address.** Dismiss and Restore always go to the Live address, in both views, through a fifth frozen list in `api-client.js` (`RESEARCH_POSTS`: the two paths) and a `researchPost` method that can form nothing else. In the Practice view the card says the list is shared: "Hides it in Live and Practice."

**P2. No confirmation, but never the wrong card.** As today there is no dialog: a dismissed card moves to the "Dismissed" list with its Restore button beside it, so the undo is in view. Because the index is only a position, the page reads the state fresh immediately before sending and sends only if that index still holds the same recommendation (same stock and same time made). If not: nothing is sent and the card says "The list changed. It has been read again." An `{ok: false}` answer reads "Not changed: the list had moved." One send at a time; never re-sent; an unanswered send reads "Not known" and the list is read again. (An id-based route in the engine would close the last gap; that is an engine change and the owner's call.)

**P3. Paper buy on a card only where a practice order can be placed.** The button is drawn only in the Practice view, only when the practice state says the account is a paper account, for a buy or sell call with a suggested amount, not dismissed. It uses Part 1's order path unchanged: the in-page confirmation ending "Practice account only; Groww is never touched.", the filter-warning second question, the stopped state, one send at a time. In the Live view the card has no order button of any kind (approvals stay on Deals and orders).

**P4. A hand-off is a link that fills a form.** The practice order form on Portfolio reads `buy=SYM`, `sell=SYM` and `shares=N` from the address (`#portfolio?account=practice&buy=SYM`), fills itself once, removes those parameters so a refresh does not repeat it, puts the cursor in the amount or shares box, and says "Form filled for SYM. Nothing is sent until you press Place paper buy and confirm." A stock code that does not match the engine's pattern, or a share count that is not a whole positive number, fills nothing. The buttons that lead there ("Practice buy", "Practice sell", "Use in paper order") are plain links, so from the Live view they switch to Practice in the open, with the PRACTICE chip showing on arrival.

**P5. Position size follows the view; it never mixes accounts.** In the Practice view it reads the practice address and says "Sized on the practice account". In the Live view it reads the Live address and says which account that is, from the Live state. The result shows only what the engine sends (shares, amount, price, stop, the reason when it will not size, the round-trip cost). "Use in paper order" is offered in both views and always leads to the practice form (P4).

**P6. Both tools live on AI research,** under the look-up, because sizing starts from a stock. The look-up card gets a "Position size" button that fills the tool. (Today's page keeps them in a calculators card; the audit suggested System health, which is about the real agent. This is the call most worth the owner's eye.)

## Tasks

### Task 1: The client and the services

**Files:** `services/api-client.js`, `services/research-service.js`, `services/practice-service.js`, both source scans (`tests/test_next_shell.py`, `tests/next_shell_harness.js`), the scan cases.

- [x] `RESEARCH_POSTS` (frozen: `/api/dismiss`, `/api/restore`) and `researchPost(path, body)`; it refuses any other path, any practice path, and any body whose `index` is not a whole number from 0 up.
- [x] `ResearchService.dismiss(index)`, `.restore(index)`, `.size(ticker)` (Live address), `.costs(amount)`; `PracticeService.size` exists already.
- [x] Scan cases: neither new method can reach a settings, practice or order address; no page file names a route.

### Task 2: The engine boundary test

**Files:** new `tests/test_next_research_sends_safety.py`.

- [x] On the real handler with real orders on and a stand-in broker whose order methods raise: dismiss and restore change only the `dismissed` flag of one recommendation in `state.json` (every other byte the same); a bad index answers `{ok: false}` and changes nothing; neither is refused under the kill switch; neither places, cancels or reads an order.
- [x] `/api/size` and `/api/costs` on both addresses place nothing and write nothing.

### Task 3: Fixtures

**Files:** `tests/next_research_answers.py` (or the existing builder for the research fixtures), `tests/fixtures/next/`.

- [x] Built by the engine's own code: dismiss ok, restore ok, bad index; size (a result, "will not size" with its reason, an unknown stock); costs.

### Task 4: The models

**Files:** `pages/research-model.js`, new `pages/tools-model.js`, their harness and test files.

- [x] Dismiss and Restore: the "same recommendation?" check (P2), the outcome sentences, the shared-list sentence.
- [x] Paper button: when it is offered and its label, from the engine's own fields; the order body.
- [x] Size and cost: words for each answer; nothing is worked out in the page. The hand-off address for a stock and a share count.

### Task 5: Dismiss and Restore on the page (built 2026-12-23)

**Files:** `pages/research.js`, styles, harness.

- [x] Dismiss on each open card; the "Dismissed (N)" list with Restore on each row; P2's fresh read and match before each send; busy and not-known states; Live markup of everything else unchanged.

### Task 6: Paper buy and Paper sell on a card (built 2026-12-23)

**Files:** `pages/research.js`, `pages/practice.js` (the order sender is shared out, not copied), harness, `tests/test_next_practice_page_safety.py`.

- [x] Practice view only (P3). A forged press in the Live view does nothing. The send can only be `PracticeService.order`.

### Task 7: The hand-offs (built 2026-12-23)

**Files:** `state/address.js`, `pages/practice.js`, `pages/research-stock.js`, harness.

- [x] The form reads `buy`, `sell`, `shares` once and removes them (P4); bad values fill nothing.
- [x] "Practice buy" and "Practice sell" links in the stock drawer and on the look-up card. The drawer keeps its read-only footer, reworded to say the two links only open the practice form.

### Task 8: Position size and trade cost (built 2026-12-23)

**Files:** new `pages/research-tools.js`, `pages/research.js`, styles, harness.

- [x] The two tools (P5, P6); "Position size" on the look-up card fills the tool; "Use in paper order" on a result.

### Task 9: Pictures, the folder and the roadmap (built 2026-12-23)

**Files:** `tools/next_check.js` (`--stage9b2`), `tests/test_next_shots_guard.py`, new folder test, `docs/design/rebuild/stage9b-2/`, the roadmap.

- [x] Each state at 1440, 1024, 768 and 390: a card with Dismiss; the dismissed list; "the list changed"; a card with Paper buy and its dialog; the filled form after a hand-off; size (result, will not size); cost. README with "Known limits"; nothing approved. (Built 2026-12-23; "after a restore" and the stopped state are pictured at 1440 and 390 only.)
- [ ] The owner looks at the pages before the roadmap says more than "Built".

## What Part 2 does not do

Search, the Ask bar and voice, including the palette's "Practice buy" (Part 3); the rest of the stock page and foreign look-ups, so the "View only" note for US, UK and Japan stocks comes with them (Part 4); any change to `ui.py`; an id-based dismiss route.
