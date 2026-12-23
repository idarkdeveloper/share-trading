# Stage 8 screenshots: Replay in the new shell

Made by `node tools/next_check.js --stage8 --shots`. As in stages 5 to 7 the tool starts the offline sample dashboard only to serve the page files; every `/api/`
and `/replay/api/` answer is served from the invented fixtures in `tests/fixtures/next/` through `page.route` (`replay-home.json`, `replay-trial.json`,
`replay-tools.json`, each built by the replay engine's own code with fakes by `tests/next_replay_answers.py`, plus the Overview fixture for the shell's own reads),
and the clock is fixed at 15 Dec 2026, 10:30 IST. A POST is answered only when the state lists it, from the fixtures, and the state says exactly which POSTs it
expects. Every name and figure is invented (`SAMPLE-A` to `SAMPLE-E`, "Sample Company A", "Sample Investor One", "Sample replay one"); the fixtures keep one
markup-laden replay name and one markup-laden Claude summary on purpose, and the pictures show plain sample names instead (the `open-hostile` state, which has no
picture, checks the markup is shown as text). `node tools/next_check.js --stage8` (no `--shots`) checks and writes nothing. With `--shots` the tool replaces the
`replay-*.jpg` files in this folder and nothing else: it refuses `STAGE8_SHOTS` paths inside the stage 1, 5, 6, 7 or 8 folders or inside the repository, clears
only `replay-*.jpg` directly in its own folder, writes JPEG only (quality 32) and fails if the total is 6 MB or more (`tests/test_next_shots_guard.py` proves
another stage's folder is byte-identical after a real run; `tests/test_next_stage8_folder.py` that this folder holds exactly these pictures and this README).

`replay-<state>-<width>.jpg`, full page. 27 files, 5.7 MB. The four to look at first: `replay-open-stepped-1440.jpg`, `replay-ended-1440.jpg`,
`replay-order-confirm-1440.jpg`, `replay-open-stopped-1440.jpg`.

## What each picture shows

| state | what it shows | widths |
|---|---|---|
| `home-empty` | the home with no replays yet and the New replay form | 1440 |
| `home-list` | three replays in the list | 1440 |
| `home-new-filled` | New replay filled in (name, start date, practice money); nothing sent | 1440 |
| `home-start-refused` | Start pressed and the engine refused it (a step is running): its words are shown, the job is never read | 1440 |
| `home-start-unknown` | Start pressed, the answer could not be read: "may have started. Look for it in the list before starting another", the list read again, nothing resent | 1440 |
| `open-fresh` | an open replay on its first day, no holdings | 1440 |
| `open-stepped` | an open replay after steps: tiles, race chart, summary, your portfolio, the practice order box, deals, the agent's picks, the tools, look-up, position size, trade cost and Ask Claude | 1440, 1024, 768 |
| `open-step-running` | +1 month pressed: the progress line shows, every step button and End are off | 1440 |
| `open-409` | the server says a step is already running (409): its words are shown, nothing is retried | 1440 |
| `open-held` | a research-tool job is running on the server: every change on the page is held, the line says the job may be another replay's | 1440 |
| `open-stopped` | trading stopped: the header says STOPPED, the Replay badge stays, Replay keeps working and says it is practice only | 1440 |
| `desk-suspended` | a suspended holding: "Cannot be sold ..." and no Sell all | 1440 |
| `order-confirm` | Place practice order with shares typed: the confirmation (what is bought, the replay day, the close used, your cash, "nothing reaches Groww") | 1440 |
| `sellall-confirm` | Sell all for a holding: the confirmation | 1440 |
| `autosell-confirm` | turning auto-sell on: the confirmation | 1440 |
| `deals-filtered` | the deals under an investor filter taken from the address (`inv=`) | 1440 |
| `tools-open` | a look-up with its news and the stock's deals, a position size, a trade cost and the results of a tool run | 1440 |
| `tools-refused` | a tool refused by the engine (a start is running): its words are shown, the job is never followed | 1440 |
| `ask-confirm` | the Ask confirmation: "Paid call", "may use hindsight", the replay day, "Share sent: SAMPLE-A" | 1440 |
| `ask-awaiting` | the ask confirmed and out: an answer is awaited, every other control is off | 1440 |
| `ask-answer` | the answer on top, the hindsight words and the blind-ticker line, one ask counted | 1440 |
| `ask-unknown` | the answer could not be read: "may have been made and may have been charged", read once, nothing resent | 1440 |
| `ended` | an ended replay: the Scorecard, What happened next, Deals you could have followed, no controls | 1440, 1024, 768 |

States that run in the check but have no picture (to keep the folder under 6 MB): `open-reload-own-step` (reloaded in the middle of the replay's own step: the replay answers 409, the running line shows, and when the job ends the page shows the replay by itself), `home-start-ok` (the start job is polled to done and the new replay opens),
`open-hostile`, `order-placed` (Confirm sends exactly one `/order` POST), `ask-nokey` (Ask off, "Needs ANTHROPIC_API_KEY in .env"), `ended-offline`, `ended-long`,
`ended-tools` (reads still work on an ended replay, no tool button, no Use on order).

## What the check asserts

Every state at 1440, 1024 and 768 px:

- the checks every stage runs: no sideways page scroll, no console error or failed request, every control reachable by Tab with a visible outline, contrast at least 4.5:1, touch targets at least 44 px, no duplicate id, the Skip link first. While a confirmation is open the page behind it cannot be reached, so the box's own Confirm, Cancel and Stop buttons are Tabbed instead and Tab must stay inside it;
- no "Loading…" left after 5 seconds, no "NaN", "undefined", "null" or "Paper trading only", no table cell wrapped to a sliver (a line under 3 characters), a scroll cue on every table wider than its box, no `<form>`, nothing in browser storage, no image or script made from engine text;
- the Replay badge beside the engine's real mode badge on every Replay view (and on no other page), the Stop button present on every view (it is never pressed), the hindsight sentence on every open or ended replay, the order of sections;
- the request log: only the shell's own reads, same-origin replay reads on the page's own list, and exactly the POSTs the state expects; any other request fails the run. **No `ask` POST in any state except the one confirmed Ask, and exactly one there** (`ask-awaiting`, `ask-answer`, `ask-unknown`); `ask-confirm` opens the confirmation, presses Cancel and records none; Enter in the Ask box sends and opens nothing. A refused start or tool never reads its job;
- while a step runs or a job holds the page, every control of the later sections (Sell all, Place, auto-sell, both tools, the look-up, size, cost and Ask buttons and boxes) is disabled, not only inert (`open-step-running`, `open-held`); "Just received · Share sent: SAMPLE-A" stays after the replay is read again;
- flows: a refused start, an unreadable start, a finished start that opens the replay; a step with its progress line and the buttons off, then the new day; a 409 shown in the server's words and not retried; a held page; trading stopped; Place, Sell all and auto-sell each open a confirmation and Cancel sends nothing; Confirm sends exactly one order; the Ask flows above; focus returns to the Ask button after Cancel and to the answer's heading after an answer; the Ask section offers "Use SAMPLE-A from the look-up" after a look-up.

## Known limits

Plain words about what this check does and does not show.

- **Nothing was run against real prices, news, deals or the real AI.** Every answer in these pictures and in the check comes from fixtures the replay engine built with fakes. A real replay start downloads NSE files and takes longer; the check cannot show the engine's ten-year price warm-up (started 20 seconds after the first replay request unless `REPLAY_WARM` is off), real network delays or a real Claude answer.
- **Ask Claude is a paid call and the server has no spending cap on it.** The page asks for a confirmation each time and counts the asks sent from the page, but the count is per page only: it starts again on a reload and does not see other pages or other people. Anyone who can reach the dashboard can send the `ask` request without this page.
- **After the page gives up waiting, the server may still finish the call and charge it.** A timeout, a dropped connection or an unreadable answer says so ("may have been made and may have been charged"), the replay is read again once and nothing is resent. Only a refusal the engine makes before it calls Claude is not called charged: the 403 with the engine's own no-key words ("Ask Claude needs ANTHROPIC_API_KEY in .env"), a 409 (another job holds the replay), a 404, and the two 400s raised before the call (the replay has ended; the stock is not a ticker). Every other failure is called possibly charged, including any other 403 (a permission error while saving can happen after the paid call) and any other 400 or 5xx.
- **Any running replay job holds every replay page.** The server's state does not say which replay a job belongs to, so the page holds (every control in the later sections is disabled, a line names the job) for any running replay step or tool, and says the job may be another replay's. The page learns of the job from a state that can be up to a minute old, then reads the job itself every 5 seconds, so the hold ends within one poll of the job finishing; a hold may still show for up to a minute for a job that ended just before the page opened, until the first poll. When the hold ends the page reads the replay once by itself (a GET, nothing is sent): a page reloaded during its own step or tool, where the replay answers 409 because the job holds it, then shows the replay without a press, and a step's new day is shown. The "held but readable" state (the replay is drawn, its controls off) only happens when the running job belongs to another replay. A tool job that never finishes keeps the page locked, which is true, because the server holds the replay for it; reloading after the job is gone is the only way out.
- **Tool results live only in the server's memory** and are lost when the dashboard restarts; the page says so. A page open across a restart shows none.
- **A job number can in theory be reused:** after a restart (job numbers start at 1 again) or with the clock stepped back the server could hand out a number again. The page checks the job's kind, id and start time before it believes an answer: a number that now answers with another kind or another start time is another job and releases the hold, and a refused job is never followed. The check does not prove every such case.
- **The old `/replay` page stays until stage 10** and reads and changes the same replays. Both pages can be open at once; the second one to act gets the server's 409 if the first is mid-step.
- **Replay's seven sending addresses are on their own frozen list** (owner decision D1): `Api.replayPost` is still reachable on `window` by code running on the same page, locked only to those seven practice-only paths. A capability would not protect anything real: any script on the page could call `fetch` directly. The real protection for the paid call would be a server-side cap or a confirmation token, which this plan does not add.
- **Replay keeps working while trading is stopped** (owner decision D4): the server accepts replay requests even with the kill switch set; the header says STOPPED, the real mode badge and the Stop button stay, and a line says Replay is practice only.
- **The race chart can show a stray "2" tick** on its axis (reported in an earlier task, in the shared chart component); it is not fixed here and the check does not look for it.
- **Not built here:** the Screener is stage 8b and is not built; search, the Ask bar and voice are not on this page; the figures, deal markers and "What this means" boxes that today's page computes in the browser are left out, and the summary shows the engine's own lines.
- **The pictures are not the whole check.** They show 23 of the 31 states (27 files, most at 1440 only); the rest are asserted only. A very long replay name, a failing section and the 480 px width are not pictured (the plain run covers a long ended replay).
- **Picture details to be aware of:** the dialog pictures show the confirmation over the top of a dimmed page (the page is dimmed only as far as the screen was tall); a toast is dismissed before a picture is taken; JPEG quality 32 keeps the folder small and blurs small type a little.
