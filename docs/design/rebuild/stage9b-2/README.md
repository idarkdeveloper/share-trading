# Stage 9b (Part 2) screenshots: Dismiss and Restore, the paper order of a card, the hand-offs, position size and trade cost

Made by `node tools/next_check.js --stage9b2 --shots`. As in Part 1 the tool starts the offline sample dashboard only to serve the page files; every answer is served through `page.route`.
The recommendations, the answers of a dismiss and a restore, the position sizes and the trade costs come from `tests/fixtures/next/research-sends.json` (built by the real engine over fakes:
`tests/next_research_sends_answers.py`); the rest of the Live state (runs, deals, connections) and the other Live reads of AI research are the stage 6 fixtures; the practice account's answers are
Part 1's (`practice-state.json`, `practice-answers.json`). Every name and figure is invented (`SAMPLE-A` to `SAMPLE-H`, `Sample Company A`, `Sample Investor One`); no key, account figure, holding,
person or address is in any picture. The clock is fixed at 15 Dec 2026, 11:00 IST and the browser's own time zone is New York.

Without `--shots` the same command checks and writes nothing. With `--shots` it replaces the `part2-*.jpg` files in this folder and nothing else (it refuses a `STAGE9B2_SHOTS` path inside any
stage's folder or inside the repository, and fails if the total is 6 MB or more; `tests/test_next_shots_guard.py` proves another stage's folder is byte-identical after a real run;
`tests/test_next_stage9b2_folder.py` that this folder holds exactly these pictures and this README). A page picture is the top of the page down to the part the state is about (the track record
and the recent runs below it are stage 6's and did not change), at normal density, JPEG quality 40; a confirmation or the stock drawer is the window with it open, JPEG quality 60.

`part2-<state>-<width>.jpg`: 48 files, 4.4 MB. The four to look at first: `part2-dismissed-1440.jpg`, `part2-tools-1440.jpg`, `part2-paper-390.jpg`, `part2-handoff-390.jpg`.
This part is built and awaits the owner's look. Nothing here is approved by the owner yet.

## What each picture shows

The first nine rows are AI research in the Live view (`#research`), the next three AI research in the Practice view (`#research?account=practice`), the last the practice order form on Portfolio.

| name | what it shows | widths |
|---|---|---|
| `cards` | the recommendations as the page opens: one Dismiss on each open card, the "Dismissed (1)" list closed under them; no order button of any kind | 1440, 1024, 768, 390 |
| `dismissed` | after Dismiss on SAMPLE-D (the sell call of 2 Dec): "Dismissed." above the cards, the card gone from the list, and the Dismissed list open with Restore on SAMPLE-D and SAMPLE-E | 1440, 1024, 768, 390 |
| `restored` | after Restore on SAMPLE-D: "Restored.", the card back among the open ones with its Dismiss, the Dismissed list (now 1) still open | 1440, 390 |
| `list-changed` | the list moved between the drawing and the press (one more recommendation arrived, so every number names the next one): nothing was sent, "The list changed. It has been read again." and the fresh list | 1440, 1024, 768, 390 |
| `lookup` | the look-up card of SAMPLE-A with "Open stock page", the "Position size" button, the two links "Practice buy" and "Practice sell" and the line that they only open the practice order form | 1440, 1024, 768, 390 |
| `drawer` | the stock drawer opened from that card: "Practice buy" and "Practice sell" at its top (the window as it opens; the drawer's last line, "This panel only reads. …", is below the fold and is checked, not pictured) | 1440, 1024, 768, 390 |
| `tools` | both tools with a result: "Position size" on the look-up card filled the box, then "Work out size" gave 40 shares of SAMPLE-A with "Use in paper order"; the trade cost of ₹25,000 with the engine's table of charges | 1440, 1024, 768, 390 |
| `tools-refused` | both tools with an input the page refuses: a stock code outside the engine's pattern and an amount of 0. Each says why; nothing was asked of the engine | 1440, 1024, 768, 390 |
| `tools-none` | the engine will not size SAMPLE-H ("no price or equity", its own words, and no "Use in paper order"); the trade cost of ₹500 | 1440, 1024, 768, 390 |
| `paper` | the Practice view: "Paper sell ₹15,000" and "Paper buy ₹25,000" on the two cards with a suggested amount, "Hides it in Live and Practice." beside each Dismiss, the changed lead line, and a position size read from the practice account ("Sized on the practice account.") | 1440, 1024, 768, 390 |
| `paper-confirm` | the confirmation of the paper buy of a card (SAMPLE-A for ₹25,000 at the market price); nothing has been sent | 1440, 1024, 768, 390 |
| `paper-stopped` | the kill switch is on: both paper buttons are off and the section says why in words; Dismiss stays on (the engine does not refuse it under the stop) | 1440, 390 |
| `handoff` | the practice order form after a hand-off (`#portfolio?account=practice&buy=SAMPLE-A&shares=40`): SAMPLE-A, Buy, Shares, 40, the cursor in the shares box and "Form filled for SAMPLE-A. Nothing is sent until you press Place paper buy and confirm." | 1440, 1024, 768, 390 |

## What the check asserts (`--stage9b2`)

Fifteen states, each at 1440, 1024, 768 and 390 px (60 pages; the run takes about two minutes): the twelve above (the drawer is pictured inside `lookup`) and three with no picture: `tools_unknown`
(a stock the engine has no price for: its own words from a 400 answer; then SAMPLE-C, "The engine sized no shares."), `paper_filled` (the one confirmed run: the paper buy of a card is confirmed
and exactly one order goes to the practice address with the body `{symbol: SAMPLE-A, side: buy, notional: 25000}`) and `handoff_bad` (a hand-off whose share count is 1.5 fills nothing and leaves
the address clean). In every state, as in every stage: no sideways scroll of the page, no console error beyond the ones `--stage9b` tolerates, contrast at least 4.5:1, 44 px targets (the hand-off
links included), Tab reaches every control with a visible outline, no duplicate id, no `NaN`, `undefined`, `null`, no browser storage, no Content-Security-Policy violation (0 in a passing run).

Request rules: any request to another origin, any GET without a fixture, any GET under `/demo/` other than the three practice reads, any method other than GET and POST fail the run. A POST is
accepted only when the state was meant to send it: on the Live side only at one of the two addresses of the client's frozen `RESEARCH_POSTS` list, under `/demo` only at one of the nine of
`PRACTICE_POSTS` (both read from `services/api-client.js` at run time). Each state's POSTs are compared, path and body, with the list it was meant to send: `/api/dismiss {index: 1}` for
`dismissed`, `/api/restore {index: 1}` for `restored`, the one practice order for `paper_filled`, nothing anywhere else. The position-size and trade-cost reads each state made are compared the
same way (none in `tools-refused`; none by "Position size" on the look-up card until "Work out size" is pressed), and the Live view asks nothing of the practice side.

Also: the PRACTICE badge and tinted edge only in the Practice view; a paper button only there, and only on the two cards with a suggested amount; the confirmation's text is exactly "Paper buy
SAMPLE-A for ₹25,000 at the market price? Practice account only; Groww is never touched.", it names the practice account, asks for no typed word, has Confirm, Cancel and Stop, fits the screen
and keeps Tab inside; after a dismiss or a restore the result line, the buttons on screen and the open Dismissed list; every link on the page is a hand-off that stays in this window. A hand-off
link is followed three times per width without a picture: "Use in paper order" (from `tools`), the drawer's "Practice sell" (from `lookup`) and the address of `handoff`. Each arrives on Portfolio
with the PRACTICE badge, the form filled once, the cursor in the amount or shares box, the hand-off's parameters gone from the address, the drawer closed, nothing sent and no look-up asked; a
refresh fills nothing again.

What it does not drive: "Not known" (a dismiss, a restore or a paper order with no answer), "Not changed: the list had moved" (the engine answers `ok: false`), the filter question of a paper buy
from a card, a paper sell confirmed, a dismiss in the Practice view, a second page instance while a request is out, a position size on the real Groww account (real orders on), the look-up in the
Practice view, the news part of the drawer. The Node harness (`tests/next_research_sends_harness.js`) covers the first five.

## Not seen in a browser

- A real dashboard: every picture and every check is fed from fixtures. The offline sample (`--demo`) was looked at by the builder of Tasks 5 to 8 at 1280 and 390 px, not by this check.
- A light theme: the new shell has none (`html { color-scheme: dark; }`), so there is nothing to look at.
- Firefox, Safari, a real phone, a screen reader.
- The states listed under "What it does not drive".

## Known limits and oddities

- In the offline sample (`--demo`) the Live address's state says `page: "demo"`, so a Live-view position size there reads "Sized on the Live account: which account that is could not be read." That is the model's rule (it claims nothing it cannot read) and the real Live address says `page: "live"`; the fixtures here do too, so the pictures read "Sized on the practice account: real orders are off."
- Dismiss and Restore name a recommendation by its place in the engine's list. The page reads the list afresh before each send and sends only when the place still holds the same recommendation (`list-changed`); the moment between that read and the send is not closed. An id-based route in the engine would close it.
- The look-up card and the size result come from two fixture files built at different times, so `tools` shows SAMPLE-A at ₹112.50 on the card and ₹250 in the size. A real engine gives one price.
- `paper_filled` is answered with Part 1's fixture of a filled amount order, which is for SAMPLE-B: the result line is the engine's answer as sent ("Done: Filled 5 SAMPLE-B @ ₹100, charges ₹6.49"). It has no picture for that reason.
- The size box keeps what was typed (`sample-h`); the result names the stock as the engine did (`SAMPLE-H`).
- "no price or equity" is the engine's own reason, shown unchanged.
- In the Live view the look-up card can say what the practice account holds (the stage 6 fixture's own line); the page adds nothing to it.
- The position size and trade cost sit under the look-up on AI research (call P6 of the plan). This is the placement most worth the owner's eye.
- Checked in Chromium only. There was no real screen reader in any check; the page was checked for roles, labels, Tab order and focus only.
