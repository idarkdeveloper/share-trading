# Stage 9b (Part 1) screenshots: the practice side in the new shell

Made by `node tools/next_check.js --stage9b --shots`. As in the earlier stages the tool starts the offline sample dashboard only to serve the page files; every answer is served through `page.route`.
The practice account's answers come from `tests/fixtures/next/practice-state.json` and `tests/fixtures/next/practice-answers.json` (built by the real engine over fakes: `tests/next_practice_answers.py`,
every answer one request through the real handler to `/demo/api/...`); the Live reads of the page a picture is drawn in come from the fixtures of that page's own stage. Every name and figure is
invented (`SAMPLE-A` to `SAMPLE-H`, `Sample Company A`); no key, account figure, holding, person or address is in any picture. The clock is fixed at 15 Dec 2026, 11:00 IST and the browser's own
time zone is New York. The header's "As of 10:30 IST" is the Live fixture's own time; the practice line says 11:00 because the two fixture files were built at different minutes.

Without `--shots` the same command checks and writes nothing. With `--shots` it replaces the `practice-*.jpg` files in this folder and nothing else (it refuses a `STAGE9B_SHOTS` path inside any
stage's folder or inside the repository, and fails if the total is 6 MB or more; `tests/test_next_shots_guard.py` proves another stage's folder is byte-identical after a real run;
`tests/test_next_stage9b_folder.py` that this folder holds exactly these pictures and this README). Whole pages are at normal density, JPEG quality 20 (small text is soft; the check, not the
picture, is the proof); a confirmation is the window with the box open, JPEG quality 60.

`practice-<state>-<width>.jpg`: 62 files, 5.8 MB. The four to look at first: `practice-positions-1440.jpg`, `practice-positions-390.jpg`, `practice-buy-confirm-1440.jpg`,
`practice-stopped-1440.jpg`. This part is built and awaits the owner's look. Nothing here is approved by the owner yet.

## What each picture shows

The first fourteen rows are the Portfolio page with Practice chosen (`#portfolio?account=practice`): the practice account's six sections first, then the sections about the real account, each marked
"Live only".

| name | what it shows | widths |
|---|---|---|
| `empty` | a new practice account: ₹1,00,000 cash, "No practice trades yet. Place a paper order below.", no waiting orders, nothing sold by a stop-loss | 1440, 1024, 768, 390 |
| `positions` | the six account tiles (account total, cash, since start; then invested, value now and open profit or loss, each the engine's own `open_totals` figure); an account with five positions, one of each stop type (percent, trailing, fixed, none) and two copied from Groww; the tax line; five waiting-order rows (waiting, waiting with the engine's reason, filled, cancelled, expired); one stop-loss sale | 1440, 1024, 768, 390 |
| `waiting` | a limit buy was placed (SAMPLE-A, ₹5,000 at ₹240 or lower, until cancelled, 8% stop) and the engine answered that it waits: "Order waiting: buy SAMPLE-A at ₹240 or lower (now ₹250)"; the order is the first row of Waiting orders | 1440, 1024, 768, 390 |
| `refused` | a buy the engine refused (SAMPLE-H, the price band): its own words under the button, unchanged | 1440, 1024, 768, 390 |
| `stopped` | the kill switch is on: the header reads Stopped; the paper order, Close, the copy and both resets are off, each section with the reason in words; Cancel, Edit stop and What if I sell? stay on | 1440, 1024, 768, 390 |
| `not-known` | a buy whose request got no answer: "Not known: check the practice portfolio"; the account was read again and nothing was sent a second time | 1440, 1024, 768, 390 |
| `buy-confirm` | the confirmation of a paper buy (10 SAMPLE-A at the market price); nothing has been sent | 1440, 1024, 768, 390 |
| `filter-confirm` | the second question: the engine's filters hold SAMPLE-G back (its sentence, unchanged) and the page asks whether to place the practice buy anyway | 1440, 1024, 768, 390 |
| `close-confirm` | Close the whole position in SAMPLE-A | 1440, 1024, 768, 390 |
| `sell-confirm` | "What if I sell?" for SAMPLE-F with its preview behind, then Sell 12 in practice | 1440, 1024, 768, 390 |
| `reset-confirm` | Reset the practice account to its starting cash, no positions | 1440, 1024, 768, 390 |
| `reset-groww-confirm` | Reset to match Groww: the starting cash plus a fresh copy of the Groww holdings | 1440, 1024, 768, 390 |
| `copy-confirm` | Copy the Groww holdings into the practice account | 1440, 1024, 768, 390 |
| `copy-again-confirm` | the second question: the engine says a copy was already made on 15 Dec 2026 and the page asks whether to copy again | 1440, 1024, 768, 390 |
| `overview` | Overview in the Practice view: the money tiles are the practice account's; the performance chart is marked Live only | 1440 |
| `deals` | Deals and orders in the Practice view: the approvals and the order history are not drawn; the line says where they are | 1440 |
| `research` | AI research in the Practice view | 1440 |
| `strategy` | Strategy lab in the Practice view: "Same in Live and Practice" | 1440 |
| `screener` | Screener in the Practice view: "Same in Live and Practice" | 1440 |
| `health` | System health in the Practice view: "Live only: this page controls or reports on the real agent." | 1440 |

## What the check asserts (`--stage9b`)

Twenty states: the fourteen Portfolio states at 1440, 1024, 768 and 390 px and the six other destinations at 1440 px (62 pages; the run takes about two minutes). In every state: the
`PRACTICE · practice money only` badge and the tinted edge are there and the engine's own mode badge stays beside them, the switch shows Practice as pressed, the address keeps `account=practice`,
the tab's title says Practice; no sideways scroll of the page, no console error, contrast at least 4.5:1, 44 px targets, Tab reaches every control with a visible outline, no duplicate id, no
`NaN`, `undefined`, `null` or "Paper trading only", no browser storage. Every browser context is watched for Content-Security-Policy violations and Chromium's "Refused to" lines (0 in a passing run).

Every confirmation: exactly the expected box is open, its text ends with "Practice account only; Groww is never touched.", its rows name the practice account, it asks for no typed word, it has
Confirm, Cancel and Stop, it fits the screen, and Tab stays inside it.

Request rules: any request to another origin, any GET without a fixture, any GET under `/demo/` other than the three practice reads (state, look-up, suggested size), any method other than GET and
POST, any POST to a Live `/api/...` address and any POST outside the nine addresses of the client's frozen `PRACTICE_POSTS` list (read from `services/api-client.js` at run time) fail the run and
are aborted. Every POST is recorded with its body and answered from a fixture; the one exception is the `not-known` state, whose order is dropped on purpose. Each state's POSTs are compared with
the list it was meant to send: none before a confirmation is confirmed, one order for `waiting`, `refused`, `not-known` and `filter-confirm`, one preview for `sell-confirm`, one copy for `copy-again-confirm`.

Portfolio states also: all six practice sections in order and ready, the Live-only line, a table wider than its box says so at its right edge. `stopped`: the five kinds of send on the page are
off, Cancel, Edit stop and What if I sell? are on, three sections give the reason in words. After an answer (`waiting`, `refused`, `not-known`): the engine's words in the result line, the practice
state read again, no control left on "Sending…".

What it does not drive: a confirmed close, sale, copy or reset (their answers are checked in the Node harness and in Python against the real handler); Cancel of a waiting order and Save stop in a
browser; the Sell button of an open preview while stopped; the look-up on AI research; a failed practice read; the light theme; a screen reader; Firefox or Safari.

## Known limits

- The invested, value-now and open profit-or-loss tiles show the engine's own `open_totals` (made by `LocalPaperBroker.open_totals()` from the positions the state already read); the page adds nothing up. When a position has no price the engine sends no value and no profit or loss, and those two tiles read "Not available" with "n of m positions have no price"; no picture here shows that state (the Node harness checks it). An engine that sends no `open_totals` gets no tile for them.
- Still not supplied by the engine, so not shown: each row's invested amount (the positions table has no Invested column) and the total of the stop-loss sales.
- Order history is not shown in Practice: the practice account's orders are on the Portfolio page (waiting orders, stop-loss sales); Deals and orders keeps its history and approvals for the Live view.
- The look-up on AI research in the Practice view takes an NSE code only (it reads the practice side's own look-up).
- The copy buttons and both second questions are shown from fixtures, not a real Groww: no picture and no check here has pressed a copy against a linked account. The copy confirmations name no count of holdings, because counting would need a Live read.
- Checked in Chromium only.
- Cancel of a waiting order and Save stop have no confirmation, as on today's page.
- "Stopped" comes from the Live state the header already reads; the practice account shares the same state folder.
- At 390 px the Stop-loss list of the order form cuts its longest label (the browser's own box), and a waiting order's status wraps beside the engine's note.
- At 1440 px the positions table is wider than its box (the Close button is reached by scrolling the table sideways; the right edge says so).
- There was no real screen reader in any check; the page was checked for roles, labels, Tab order and focus only.
