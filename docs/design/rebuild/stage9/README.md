# Stage 9 (Part B) screenshots: System health in the new shell

Made by `node tools/next_check.js --stage9 --shots`. As in stages 5 to 8b the tool starts the offline sample dashboard only to serve the page files; every `/api/` answer is served from
`tests/fixtures/next/health.json` through `page.route`. That file was built by the real engine over fakes (no network, no broker, no Groww keys): `tests/next_health_answers.py`; three states
(`failed_reads`, `unknown_status`, `fields_missing`) are hand-made from it and say so. Every name and figure is invented (`SAMPLE-A`, "(invented)"); no key, account figure or real company is in any
picture. The clock is fixed at 15 Dec 2026, 11:00 IST (20:00 IST for `closed_seen` and `closed_dead`), and the browser's own time zone is set to New York to show that every time is still IST.

Without `--shots` the same command checks and writes nothing. With `--shots` it replaces the `health-*.jpg` files in this folder and nothing else: it refuses a `STAGE9_SHOTS` path inside any
stage's folder or inside the repository, clears only `health-*.jpg` directly in its own folder, takes the pictures at twice the pixel density (JPEG, quality 34, the top of a long page: at
most 1900 CSS pixels) and fails if the total is 6 MB or more (`tests/test_next_shots_guard.py` proves another stage's folder is byte-identical after a real run;
`tests/test_next_stage9_folder.py` that this folder holds exactly these pictures and this README).

`health-<state>-<width>.jpg`: 25 files, 5.91 MB. The four to look at first: `health-unknown-1440.jpg`, `health-closed_dead-1440.jpg`, `health-canary_skipped-1440.jpg`,
`health-halted-1440.jpg`. This stage is built and awaits the owner's look; nothing here has been looked at by the owner yet.

## What each picture shows

| state | what it shows | widths |
|---|---|---|
| `healthy` | everything fine: "Needs you: 0", watch service OK, pre-market check 11 passed 1 skipped with its twelve steps, the OK and Not configured source groups folded ("OK · 17 sources"), Groww logins 0 of 150 | 1440, 1024, 390 |
| `halted` | trading stopped: "Needs you: 0" in the caution look with "Not counted in this number: trading is stopped.", the Stopped banner in the engine's own words with the release command, the cancelled waiting raise; the shell shows "Stopped" | 1440, 768, 390 |
| `day_brake` | the day brake is on (the live account fell 3.8%): banner and the "not counted" line, never the clear look | 1440 |
| `damaged_money` | a money file is damaged: the engine's own sentence that buys are off | 1440 |
| `unknown` | no heartbeat from the watch service: "Unknown", needs you, never "not seen" | 1440 |
| `unreadable` | a heartbeat and a pre-market result that cannot be read: "File unreadable" (never "not run yet") | 1440 |
| `canary_failed` | the pre-market check failed: the failed step, the buy hold reason | 1440 |
| `flag_left` | a passing pre-market result today but the failure record of an earlier check could not be removed: the engine's pre-market row reads OK and "Needs you: 0", yet new buys are held. The top box is in the loss look with "Not counted in this number: buys are held (pre-market check)." and never clear; the pre-market section says "Buys are held"; the OK group that holds the paused source is open, not folded | 1440 |
| `canary_skipped` | seven passed, five skipped: skipped steps are said as skipped, never counted as passed | 1440 |
| `logins_stopped` | Groww token requests at the stop level: the meter, the level, and "Not counted in this number: Groww token requests have stopped for today." | 1440 |
| `nothing_recorded` | a machine with nothing recorded yet: most sources Unknown or Late, "Needs you: 16", pre-market check "not run yet", Groww not set up | 1440, 390 |
| `failed_reads` | the three reads of the page failed (500): "Needs you: Not available", each section says "Could not load this." with the engine's reason and its own Try again | 1440, 390 |
| `hostile` | engine text full of markup: it stays text, no element is made | 1440 |
| `failing` | eleven sources failing (NSE back-off): the Failing group open and first, the folded OK and Not configured groups after it | 1440 |
| `closed_dead` | after the close, no heartbeat for six hours: "Late", "No heartbeat since 14:00 IST (6 h ago)" | 1440 |
| `closed_seen` | after the close, the watch service seen two minutes ago: "Last seen 19:58 IST" | 1440 |
| `unknown_status` | a status word this page has never seen (a newer engine): "Unknown (quarantined)", open and first, never fine | 1440 |
| `fold_open` | the OK source group opened from the keyboard (Tab to its summary, Enter): all 17 sources in the group; the picture starts at the Data sources section | 1440, 390 |

## What the check asserts (`--stage9`)

Every one of the 33 states (31 and, since fix round B1, `flag_left` and `calendar_missing`) at 1440 and 390 px, 13 of them (healthy, halted, day brake known and unknown, damaged money, unknown watch, unreadable, canary failed, logins stopped, nothing recorded,
failed reads, hostile text, unknown status) also at 1024 and 768 px, then nine flows (the fold at two widths; the later failure of each of the five reads in turn). The run takes about two minutes.

- Request log (strict, every state and flow): any request that is not a same-origin GET fails; so does any request other than a GET of the shell's own files, the shell's own reads (state,
  approvals, freshness, search) and the four health reads (`/api/health`, `/api/freshness`, `/api/integration`, `/api/approvals`); so does a GET with no fixture. In the flows the reads of every
  minute are counted and fail above the documented figure (below).
- Content, every state: the Stop control is on the screen (the shell's "Stopped" when already stopped); the top box never has the profit look (tone, state or colour) beside a banner or a "not counted"
  line, nor when the engine's number is not a count above nothing; "Nothing needs you" (and its cousins) never appears; no control reads like an order (the existing order-word rule; no engine sentence
  is allowed to hold one; nothing is listed); the page makes only a fixed list of tags and no inline handler, style, link or form; hostile text is on the page as text and makes no element; every time
  ends in IST with the browser in New York (the engine's own sentences that carry a time without a zone are listed exactly in `H9_ENGINE_TIMES`); every status chip has a word and a symbol; the live
  region is exactly one `role=status` `aria-live=polite`; the engine's `needs_you` is the number at the top; every source the engine sent is on the page, and the fold's summary says the same count;
  the folds' summaries are native, at least 44 px, reached by Tab with a visible outline and opened and shut by Enter. The shell's rules stay: no sideways scroll, no console error, Tab
  reachability with a visible outline, 44 px targets, contrast at least 4.5:1.
- Added in fix round B1 (every state): the top box is never clear while the engine says buys are held by the pre-market check; nothing that needs attention (failing, unreadable, unknown, late, an unrecognised word, a source with a back-off) is ever inside a closed fold; "NSE is open." or "NSE is closed." is on the page only when the engine says its saved holiday list was read (`calendar.known`), and is always there when it did.
- Flows: a poll after 60 seconds with a changed answer (the "Needs you" number changes: exactly one announcement; a poll that changes nothing: none; the number back: one more); a hidden tab (no reads in
  four minutes, one read of each when it is shown, polling goes on); leaving the page (no reads of its own for three minutes; coming back reads once); a failed read (its own section says why with its own
  Try again, nothing else fails, no read by itself in two minutes, Try again makes exactly one read, and a failure after a good read keeps the old answer with the time it was read and how long ago);
  Refresh (one read of each); approvals off, as `{on: false}` and as the practice page's 403 (one fixed line, no error, no announcement); the state read failing ("Whether trading is stopped is not
  known", never the clear look; Try again makes one read); each of the five reads (state, approvals, pre-market check, freshness, health report) failing AFTER a good one: the last good number stays, is marked (the health number with when it was read and how long ago), the top box is never clear and the page says "Whether trading is stopped is not known since 11:00 IST." (and the matching lines for the others); the policy flow (below); a fold opened from the keyboard that survives two polls (focus stays on its summary) and one shut that stays shut.
- Function coverage: Chromium's own JS coverage is measured over the whole run and the run fails if any function of `pages/health.js`, `pages/health-view.js` or `pages/health-model.js` was never
  called. Last run: 175 of 175 functions called (health.js 91/91, health-view.js 33/33, health-model.js 51/51); 95.6% of the source's bytes ran. A partial run (`STAGE9_ONLY`) does not apply the rule and
  never prints the OK line (it prints PARTIAL RUN and exits 3).

## What the page reads, and how often

Four GETs through `IDEV.HealthService` (the only file that names the routes): `/api/health`, `/api/freshness`, `/api/integration`, `/api/approvals`; plus the shell's shared read of `/api/state`
(the stop and the day brake). It sends nothing: no POST, no new sending address; it uses no AI and no paid service and never reads Groww.

- While the tab is shown: 4 GETs a minute (health, freshness, integration, approvals), once on opening, once on returning to a hidden tab and once for each Refresh. Freshness and approvals are also read by
  the shell's own header every minute, so those two paths are seen twice a minute; the state comes through the shell's shared read (normally nothing extra, at worst one extra a minute). The
  documented ceiling the check enforces for any 60 seconds: health 1, integration 1, freshness 2, approvals 2, state 2, and 6 for the four health paths together.
- Zero while the tab is hidden and after the page is left. A read that failed is never read again by the page itself: only Try again and Refresh read it.
- Owner's decision D4 as built: "Unknown" and "unreadable" come from the engine and are counted by the engine in "Needs you"; the page never works out a status itself; the watch service stays on the
  page after the close as "Last seen"; a status file that cannot be read says so; skipped pre-market steps are shown and counted as skipped ("7 passed, 5 skipped"); there is no live "does the Groww token
  work" check (the page says only the saved token's times are known). The engine's number does not count a stop, the day brake, a damaged money file or the Groww level, so the page says so in a line
  under it and never gives the clear look while one of them holds.
- Display only: the OK and Not configured source groups are folded (native `<details>`, "OK · 17 sources"); a group that needs attention (failing, unreadable, unknown, late, any unrecognised word)
  is always open and comes first in the engine's order. No source is left out of the count.

## The Content-Security-Policy of /next (fix round B1)

The server sends one policy with every answer under `/next` (the page, its files, its not-found and refusal answers, whatever the method) and with nothing else: not the old dashboard, `/demo`, `/replay`,
`/screener`, the API or the shared static files (`tests/test_next_csp.py` pins this on the real handler). The exact text:

`default-src 'none'; script-src 'self'; style-src 'self' 'sha256-3pRED1tOXas1FXFoPb9TGCjmYe9XQsmO9OV23khV2nY='; style-src-attr 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'`

No inline script, no `eval`, no `Function`, nothing sent to another host (picture, font or request), no form posted, no frame, no plug-in. The shell needed two things beyond the plain text, found by running every
browser check with the policy on: the one `<style>` element the chart library makes for its attribution logo (allowed by its hash; a test checks the hash against the vendored file) and the `style="width:NN%"`
attributes of the shared bar list on the Portfolio and Gallery pages (`style-src-attr 'unsafe-inline'`: a style attribute cannot run script, and every address it could name is held by `img-src` and `font-src`).
Every browser check (plain, `--stage5`, `--stage6`, `--stage7`, `--stage8`, `--stage8b`, `--stage9`) now fails on any `securitypolicyviolation` event or "Refused to ..." console line and prints
"Content-Security-Policy: 0 violation(s) in N page(s)". The `--stage9` policy flow runs the final review's attacks as the page's own code and sees each blocked: code built at run time (`Function`, `Function.call`,
`eval`), a form made from pieces and posted, pictures from another host (by script and by markup) and an inline event handler. (Code run through DevTools is exempt from the eval rule, so the flow serves the
attack as a script file of this server's own origin.)

## Known limits

- Fakes only: real NSE, Yahoo and Groww answers and timings were not checked: every picture and every flow is fed from fixtures the engine built over fakes.
- The page is read-only. The "Run the pre-market check" button comes with Settings (Part C); until then a failed pre-market check can be cleared only from the old Health tab or the command line.
- The engine's "needs you" number does not count a stop, the day brake, damaged money files or the Groww level; the page says so beside the number rather than changing the number.
- Reading the approvals state is not free of effects (engine behaviour, the owner's decisions): it applies a waiting raise whose time has come and, while trading is stopped, cancels a waiting raise
  (and saves a note saying so). In practice mode the same read prices the practice account over the network, at most once every 5 minutes.
- The health reads use only the saved NSE holiday list (they never ask NSE for it); a damaged saved list counts weekdays only.
- The Health page cannot show the watch service's in-memory Groww login refusal: it lives in that process and is not saved anywhere the page can read.
- Scans of the page's source are a first line only: text scans cannot be complete. The browser check's request log and its function coverage rule are the real backstop, and only for the paths the
  check drives.
- A second Refresh in the same minute says the same words ("Updated at 11:00 IST.") and the live region does not repeat an identical message, so a screen reader may say nothing the second time.
- Settings, Order mode: the engine has no field for "the saved file is armed under SOME reading". A file that is armed under neither reading (AUTO_TRADE on only in one reading, the Groww login only in the other) is still asked for the word REAL on a save. That errs towards asking; no logic was invented to say otherwise.
- The old Health tab stays until stage 10.
- Checked at phone width (390 px: no sideways scroll, 44 px controls, nothing cut off), but the shell's own menu and header are not phone-friendly: on a phone the menu sits above the page and pushes it down.
- JPEG quality 34 blurs small type a little; a picture of a long page shows its top part only.
- The holiday list: the page says "NSE is open." only when the engine says the saved list was read (`calendar.known`, a non-empty mapping of days; a list of any age counts, as the reports have always used it). Without it
  the page says "NSE open (weekdays only: the saved NSE holiday list is missing or could not be read)." in the engine's own words. The field is reporting only: nothing that decides (the buy block, the overdue note,
  the watch tick, the Groww window, the scheduler) reads it, and tests pin their answers and the hash of their source.
- Not changed, found in the final review (the same before this stage): a saved holiday list that holds `null` or a number makes the watch service's own cached calendar raise a TypeError, while the health reads,
  which have their own reporting calendar, count weekdays and say "weekday open".
- A source with a back-off keeps its whole group open (an OK group with one paused source shows all its sources), and a number that came from a health report that failed to be read again is marked with when it was read.
- A send hidden behind a date or a click that the browser check never makes is not caught by the text scans or by the function-coverage rule. The Content-Security-Policy is the run-time backstop for the classes it
  names (a form posted, a picture or request to another host, code built at run time, an inline handler), not for a read of another path of this same server: for that only the request log of the paths the check drives
  and the text scans stand.
- The policy allows inline style attributes (see above): a hostile style could move or hide things on the page but cannot run code or reach another host.
