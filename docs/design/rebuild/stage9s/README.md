# Stage 9 (Part C) screenshots: Settings in the new shell

Made by `node tools/next_check.js --stage9s --shots`. As in the earlier stages the tool starts the offline sample dashboard only to serve the page files; every `/api/` answer is served from
`tests/fixtures/next/settings.json` (built by the real engine over fakes: `tests/next_settings_answers.py`) and `tests/fixtures/next/health.json` (the shell's own freshness read) through `page.route`.
Every name and figure is invented (`Sample Investor One`, `example.invalid`, "(invented)"); no key, account figure, holding, person, address or email is in any picture. The clock is fixed at 15 Dec 2026,
11:00 IST and the browser's own time zone is New York. The one answer that is not in a fixture file is the kill switch's, used in the Stop flow only (an invented `{ok: true, summary}` made by the tool).

Without `--shots` the same command checks and writes nothing. With `--shots` it replaces the `settings-*.jpg` files in this folder and nothing else (it refuses a `STAGE9S_SHOTS` path inside any stage's folder
or inside the repository, and fails if the total is 6 MB or more; `tests/test_next_shots_guard.py` proves another stage's folder is byte-identical after a real run; `tests/test_next_stage9s_folder.py`
that this folder holds exactly these pictures and this README). Pictures are whole pages at normal density, JPEG quality 20 (small text is soft; the check, not the picture, is the proof).

`settings-<state>-<width>.jpg` and `settings-<word>-confirm-1440.jpg`: 24 files, 5.2 MB. The four to look at first: `settings-plain-1440.jpg`, `settings-halted-1440.jpg`,
`settings-real-confirm-1440.jpg`, `settings-off-confirm-1440.jpg`. This stage is built and awaits the owner's look; nothing here has been looked at by the owner yet.

## What each picture shows

| name | what it shows | widths |
|---|---|---|
| `plain` | recommendations only, real orders off in the saved file, every safeguard on except the GTT stop-loss (off by default), approvals on the practice account, a passed pre-market result | 1440, 1024, 768, 412, 390 |
| `halted` | trading stopped: Stop reads "Stopped"; automatic trading, Enable, raising, switching a safeguard off, Run and Forget are off, each with its reason in words; lowering and switching a safeguard on stay on; the engine's note of a cancelled waiting raise | 1440, 1024, 768, 412, 390 |
| `real-off` | real orders on in the saved file, automatic trading off, the paper scorecard not green | 1440 |
| `armed` | real orders and automatic trading both on in the saved file (a save of any card asks for REAL) | 1440 |
| `mixed` | a safeguard written twice in the saved file in two cases that disagree: "not known", never a guess | 1440 |
| `appr-off` | approvals off | 1440 |
| `appr-dry-green` | green scorecard, real orders switched on in the file: Enable is available; a pre-market run that checked nothing | 1440 |
| `appr-live` | real orders enabled; a failed pre-market run | 1440 |
| `pending-raise` | a waiting raise of the budget and of the per-order limit, each with its time and a Cancel | 1440 |
| `damaged-budget` | the budget file cannot be read: buys are off, the engine's sentence; an unreadable pre-market result | 1440 |
| `bad-email` | an old saved alert address that is not an address (a saved value is never judged again) | 1440 |
| `hostile` | engine text full of markup: it stays text, no element is made | 1440 |
| `real-confirm` | Order mode to automatic with real orders on: the box empty, Confirm off, Stop inside | 1440 |
| `enable-confirm` | Enable real orders: type ENABLE | 1440 |
| `raise-confirm` | Raise the budget to 1,00,000: type RAISE, the 10-minute wait said | 1440 |
| `off-confirm` | Switch off the price-band filter: type OFF | 1440 |

## What the check asserts (`--stage9s`)

Thirteen states at 1440 px (`plain` and `halted` also at 1024, 768, 412 and 390), then the flows below. The run takes about two minutes. In every state: no sideways scroll, no console error,
contrast at least 4.5:1, 44 px targets, Tab reaches every control with a visible outline, no duplicate id, no `NaN`, `undefined`, `null`, "Paper trading only", "Execute" or "Enable trading", no
`<form>`, `<iframe>`, `<img>` or link in the page, no browser storage, all ten cards in order and ready, no element that clips its text or reaches past the screen. Every browser context is watched
for Content-Security-Policy violations (0 in a passing run).

Request rules (every state and flow): any GET without a fixture, with a query string, for a path other than the shell's four reads (state, approvals, freshness, the pre-market result) and the shell's
own files, any request to another origin, any method other than GET and POST, and any POST outside the seven frozen settings addresses fail the run; the kill switch is answered only in the Stop flow;
a request body that names `groww_live_orders` fails the run. Every POST is recorded with its body and answered from a fixture.

Flows (each in its own browser context):

- **REAL, ENABLE, RAISE, OFF** (at 1440 and at 390 px): the box starts empty; Confirm is off until the exact word (seven near-misses are tried: lower case, mixed case, a space either side, a letter short,
  a letter more, spaced letters); Escape sends nothing; the word and Cancel send nothing and leave the word nowhere; the next dialog's box is empty again; Stop is inside the dialog, on screen, at least 44 px and
  reachable by Tab, every control of the dialog is reached by Tab and none outside it; after Confirm exactly one request with exactly the body (`{auto_trade: true, confirm_real: "REAL"}`,
  `{enabled: true, confirm: "ENABLE"}`, `{budget: 100000, confirm: "RAISE"}`, `{price_band_filter: false, confirm_off: "OFF"}`), the word in no box afterwards, nothing sent again.
- **Per-order limit, cancel a waiting raise, Back to the practice run**: RAISE for 8 %, one request each.
- **Armed state**: a safe-looking Alerts save asks for REAL; one request `{notify_email_to, confirm_real: "REAL"}`.
- **Stale page**: the engine answers "needs REAL" to a save the page thought was plain: one request, nothing resent, the next press asks and sends nothing before the word.
- **Secrets**: four typed secrets are sent once and are in no box, text, attribute, storage or address afterwards; with a cancelled REAL dialog none remains either.
- **Stopped**: every refused control is off with its reason in words and makes no request when pressed; a raised budget cannot be saved; a lower budget goes (one confirmation, no word, no Stop button
  because trading is already stopped); switching the GTT stop-loss on goes; nothing else is sent.
- **Stop**: pressed inside the Order mode dialog (reached by Tab); the stop confirmation opens, no settings request has been sent, HALT typed, one `/api/kill-switch` request (answered by the tool), the
  header then reads stopped.
- **A request held** (leave and return): the controls and the box of its card and every other card's save stay off, one request only, still one after the answer; after it, every control that has nothing to do is off and Run and Forget are on.
- **Saved file unreadable**: Enable and both raises are off with the reason in words, a forced press sends nothing and opens nothing, lowering the budget goes; and a file that becomes unreadable while a confirmation (Enable, a budget raise, a per-order raise) is open sends nothing.
- **Telegram commands**: switching them on opens a confirmation that carries the sentence about real orders; Cancel sends nothing; a yes sends one request.
- **Phone**: under the Summary writer and the Disclosures source the chosen option's whole label is printed as wrapped text (checked at 412 and 390 px).
- **Tools**: Run asks, Cancel sends nothing, Confirm sends one request; the result is read at once and every 3 seconds while it runs (running, running, finished = 3 reads) and never again in the next minute;
  after leaving the page no read in a minute; a run that checked nothing reads "nothing checked" in the loss tone and nowhere "passed"; the sample email preview is one request; Forget seen deals names what it deletes, one request.
- **Appearance**: no request and no change to `localStorage`, `sessionStorage` or cookies.
- **Keyboard only** (1440 and 390): every card is reached with Tab and worked with Space or Enter (pick, Save, open and Escape a confirmation, type a value).
- Chromium's own function coverage of the seven Settings files is printed (about 92 % of the functions run; information, not a failure).

What it does not drive: a real save (the request is always answered by a fixture), the engine's own refusals (checked in Python), a second browser tab, a screen reader, Firefox or Safari, the old page.

## Known limits

- The server's file is what counts: a hand edit of `.env` on the server needs no word and is not seen until the next save or restart.
- The running watch reads `.env` only at its next start.
- A raise confirmed before Stop still takes effect at its time on the server (the engine cancels it when it is read during a stop, decision D8, but a raise that came due before any read is not undone); cancel it on the card.
- Appearance (text size, table rows) is kept for the tab only: it lasts until reload and is not saved anywhere. Large text uses CSS zoom (no effect on Firefox before 126).
- `/api/state` still carries the webhook address in clear until **stage 10** removes the old page; the new page never draws it. The engine's reply to a save repeats a typed secret back; both are visible in the browser's network log only, never on the page.
- The old Settings dialog stays until stage 10, with its own OFF box.
- The Groww connection test is command-line only.
- Position size and trade cost are stage 9b.
- The pictures cannot show a real Groww, NSE or email: everything is fixture data.
- A second browser tab is not coordinated: two browser tabs open on Settings do not see each other. The engine re-checks every save against its own file, so the later save is judged afresh.
- The header mode badge does not refresh the moment you save; it follows at the next read.
- Telegram commands can place a real order you review in the chat once real orders are enabled (the Review and Place buttons in the chat approve it). The page now says so on the card and in the confirmation of switching them on. The chat's own /help and /status texts and the old dashboard's help line still say the chat is for the practice account only; they are the engine's words and are not changed here. The old dashboard still switches Telegram commands on without this confirmation. With commands on, the chat can also install a checked update of the agent after you confirm there.
- The engine (changed 2026-12-20) judges a stored pre-market result by its steps: a result that says ok over a failed step reads failed, and one in which nothing was checked reads "nothing checked" (not a pass). The Tools card, System health and Overview all say it the same way.
- The page refuses text holding an invisible character, and is stricter than the engine in the ways the tie test lists.
- A real save with real orders armed was never exercised against the real engine in checks: the engine's side is tested in Python, the page's side with fixtures.
- There was no real screen reader in any check; the page was checked for roles, labels, Tab order and focus only.
