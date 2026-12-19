# Stage 6 screenshots: Deals and orders, and AI research

Made by `node tools/next_check.js --stage6 --shots`. As in stage 5 the tool starts the offline sample dashboard only to serve the page files;
every `/api/` answer is served from the invented fixtures in `tests/fixtures/next/` through `page.route` (see "How `--stage6` uses the fixtures" in
that folder's README), and the clock is fixed at 15 Dec 2026, 10:30 IST. Every name and figure is invented (`SAMPLE-A`, "Sample Investor One").
`node tools/next_check.js --stage6` (no `--shots`) checks and writes nothing. Running the tool with `--shots` replaces every `.jpg` here.

`<page>-<state>-<width>.jpg`, JPEG quality 55. Full-page pictures, except the three dialog and drawer pictures, which show the window.
26 files, under 6.5 MB (JPEG quality 55). The three to look at first: `deals-dry-1440.jpg`, `deals-confirm-real-1440.jpg`, `research-live-1440.jpg`.

## Deals and orders

| state | what it shows | widths |
|---|---|---|
| `dry` | practice account, two offers waiting, none reviewed (Place is off with its reason), then the order history, the disclosed deals and the two closed books | 1440, 1024, 768, 480 |
| `real` | real-orders book, one offer reviewed and passed: "REAL" on the offer and on "Place REAL order", the note that Review may log in to Groww | 1440, 1024, 768 |
| `stopped` | the kill switch is on: Review and Place off with the reason, Reject still on | 1440 |
| `autotrade` | AUTO_TRADE is on: Review and Place off with the engine's reason, Reject on | 1440 |
| `off` | approvals switched off: one plain line, the other sections unchanged | 1440 |
| `unknown` | Approve got no answer: "Unknown: checking", Place and Reject off, "Check status", nothing sent again | 1440 |
| `refused` | the engine refused the approval (400): its words as the Result, and a new Review is offered | 1440 |
| `filtered` | `#deals?side=Sell&view=all&date=Last 7 days`: the filters and the all-orders view come back from the address | 1440 |
| `failing` | the promoter-buying book answers 500: only that section says "Could not load this" with a retry | 1440 |
| `confirm-real` | the REAL confirmation: the rows, the 4-character code box (three characters typed, Confirm off) and "Stop all trading" | 1440 (window) |
| `confirm-dry` | the practice confirmation: no typed word, "Stop all trading" | 1440 (window) |

The `keys` and `full` states run in the check but have no picture (the first repeats `real`, the second repeats `dry`).

## AI research

| state | what it shows | widths |
|---|---|---|
| `live` | look-up box, recommendation cards with the engine's reasons, the track record and each call's verdict, recent runs with a folded quiet group | 1440, 1024, 768, 480 |
| `empty` | nothing recommended, nothing scored, no runs: one plain line each | 1440 |
| `failing` | the scorecard answers 500: only the track record fails, with its retry | 1440 |
| `refreshfailed` | a refresh failed after a good read: the earlier figures stay, marked with the time of the read | 1440 |
| `lookup` | after Enter on a suggestion: the look-up card (price, momentum, band, practice holding) | 1440 |
| `drawer` | the stock drawer opened from the card, "Stop all trading" in its header (window) | 1440 |
| `partfailing` | the drawer scrolled to its News part, which failed alone while the others are ready (window) | 1440 |

## What the check asserts

Everything stage 5's check asserts (no request without a fixture, none but a same-origin GET, no "Loading..." after 5 seconds, no "NaN", "undefined",
"null" or "Paper trading only", no sideways page scroll, no table wider than its box without the scroll cue, no tile figure with a line under 3
characters, contrast at least 4.5:1, focus outlines, 44 px touch targets, no duplicate id), plus:

- Every POST is answered by the tool itself and counted. Only Review is allowed everywhere; one Approve is allowed in `unknown` and `refused` only, and
  none anywhere else; a Reject, the kill switch, any other path, a second Approve or any other host fails the run.
- A practice (dry-run) approvals slot never contains "REAL", before or after a Review. In a real state the offer, the Place button and the dialog title all say REAL.
- Place is off before a Review, and in the stopped, unknown and AUTO_TRADE states; Review is also off in stopped and AUTO_TRADE, Reject stays on.
- The typed-code dialog keeps Confirm off for an empty, lower-case, space-padded or shortened code and turns it on only for the exact code; Escape cancels and nothing is approved.
- "Stop all trading" is present, fully on screen, not covered and at least 44 px in both confirmations and in the stock drawer (also after scrolling and resizing it), at every width run.
- `/api/lookup` is never asked on load, while typing or from an address (only on a press, Enter or a chosen suggestion); `/api/news` is not asked until "Show news" is pressed.
- The Buy/Sell cell and the badges (Pledge) never break onto two lines; the key column of every table and the Verdict column are fully visible at 1440, 1024 and 768; the Trades table does not scroll sideways at 768 or wider.
- Nothing is in browser storage; Back from the drawer goes to the page before it; an outside link is http(s) with `target` and `rel`, a `javascript:` or `//host` link is dropped; engine markup shows as text.
- The run fails if the picture count is not 26 or they total more than 6.5 MB.

## Not built in this stage, and why

- **The practice side** (the Live and Practice switch, the `/demo` pages): the shell's `IDEV.Api` takes `/api/` paths only, and the switch is a Shell item.
- **Dismiss and restore** of a recommendation: the POSTs are not on this stage's allow-list; the page says they stay on the current dashboard.
- **Ask** (the question box): it does not send to a paid model (`ask.py` tries its rules first, then a local model, and refuses anything about orders); it is a separate feature with its own box and voice input, not part of these reading pages.
- **Budget and per-order limit changes, Enable, Order mode (typed REAL), "Back to the practice run"**: each leads towards real orders or changes a limit; they stay on the current dashboard with their guards, and `/api/settings` stays forbidden here. Stage 9 (Settings) is where they come, pending the owner's confirmation (roadmap note of 2026-12-15).
- **Foreign look-ups (US, UK, Japan)**: the search reads the stored NSE list only.
- **A checklist score or buy verdict in the look-up**: the engine supplies none; the old page works one out in the browser, which the frontend rules forbid.

## The owner's decisions built in

- A **real order needs the offer's own 4-character code typed** (stricter than today's one click), after a Review that passed; a practice order is confirmed without a typed word and is always labelled practice.
- After a **definite refusal** the page shows the engine's words and offers a try-again (a new Review); after **no answer** it says "Unknown: checking", never sends the approval again, and reads the offer back.
- **News is read only on request**: `/api/news` may start a paid headline tagger at the engine, so the stock drawer waits for "Show news".
- **Known and left as it is (fails safe):** an offer the engine refused is offered a new Review only when the read after the refusal shows it waiting and nothing
  is executing. If another offer was executing at that moment, the refused offer is not reopened until the page is reloaded; it never reopens by itself later.
- **An Unknown ends** only on a read that began after its answer: when the recent list shows the offer done, failed, rejected or expired, or when the offer is in
  neither list and the page clock is 5 minutes past the offer's own expiry (the lists are capped and filtered by mode, so absence alone proves nothing; with no expiry
  ever seen it never ends that way). A read that began before the answer ends nothing. Until then every Place stays off. The 5-second reading stops after 2 minutes per Unknown; the
  page then reads at the normal interval and still says "Unknown".

## Not built, no stage named yet

- **Practice side:** the Demo banner and its resets, the practice portfolio, the paper order, waiting orders, and "sold by stop-loss".
- **Ask bar and voice.**
- **Dismiss and Restore** of a recommendation.
- **Paper buy and look-up hand-offs** (from a look-up or a card to a practice order).
- **Stock-page parts:** financials, shareholding, technicals, similar stocks, the NSE/BSE switch, and foreign look-ups (US, UK, Japan).

The same list is in the roadmap under "Not yet assigned to a stage"; the owner decides where each goes before stage 10.
- **The Stop registration is first-wins** and `app.js` makes it when the page starts, after the chart library has run. So the chart library is scanned (it must not name
  `setEmergency`, `getEmergency`, `ConfirmationDialog` or `IDEV`) and `index.html` may load no other script from outside `/next/static/`.

## Known limits after the last review (2026-12-15)

- **An "Unknown" result can clear while the engine is still working on the order, in rare cases.** The page ends an Unknown when the engine no
  longer lists the offer and the page's own clock is more than five minutes past the offer's expiry. The engine's approvals answer carries no
  clock of its own, so a computer clock that is ahead, or a very slow Groww (minutes of timeouts before the engine claims the order), can end
  it early. Nothing can be sent twice because of this: Place on that offer never comes back, and the engine claims an offer once, under a lock,
  re-checking the budget. What is lost is the warning. Closing it fully needs the engine to send its own time with the approvals answer.
- **After a stop request that fails or is not confirmed**, the header says "Not known whether the stop went through: checking the engine" and
  the Stop button stays off until the read that follows has settled. Nothing read before the attempt is shown as "running" again.
- **A confirmed stop** can be ended on screen only by an answer whose read began after the stop was confirmed. An answer that carries no read
  number never ends it.
