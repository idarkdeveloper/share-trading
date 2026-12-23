# Stage 8b screenshots: the Screener in the new shell

Made by `node tools/next_check.js --stage8b --shots`. As in stages 5 to 8 the tool starts the offline sample dashboard only to serve the page files; every `/api/` answer is served from
invented fixtures in `tests/fixtures/next/` through `page.route`: the stock tables come from `screener.json`, built by the real `ScreenerService` and the real `App.screener_data` over
fakes (`tests/next_screener_answers.py`), and the shell's own reads from the Overview fixture. The clock is fixed at 15 Dec 2026, 10:30 IST. Every name and figure is invented (`SAMPLE-A`
to `SAMPLE-X`, "Sample Company A", "Sample Investor One", `SAMPLEUS.US`); no key, account figure or real company is in any picture. The engine fixture keeps markup in two names and an
investor's name on purpose; the pictures show plain sample names instead, except `hostile`, which shows the markup staying text.

`node tools/next_check.js --stage8b` (no `--shots`) checks and writes nothing. With `--shots` the tool replaces the `screener-*.jpg` files in this folder and nothing else: it refuses a
`STAGE8B_SHOTS` path inside any stage's folder or inside the repository, clears only `screener-*.jpg` directly in its own folder, takes the pictures at twice the pixel density, writes
JPEG only (quality 32) and fails if the total is 6 MB or more (`tests/test_next_shots_guard.py` proves another stage's folder is byte-identical after a real run;
`tests/test_next_stage8b_folder.py` that this folder holds exactly these pictures and this README).

`screener-<state>-<width>.jpg`, full page. 32 files, 5.47 MB. The four to look at first: `screener-complete-1440.jpg`, `screener-filling-1440.jpg`, `screener-drawer-1440.jpg`,
`screener-stopped-1440.jpg`. This stage is built and awaits the owner's look; nothing here has been looked at by the owner yet.

## What each picture shows

| state | what it shows | widths |
|---|---|---|
| `complete` | Nifty 50 complete: six stocks, the list's figures, Held and Could not be read badges, presets with counts, the table with its scroll cue | 1440, 1024, 768, 390 |
| `filling` | the list still filling: "6 of 6 stocks still being fetched", the momentum score and preset counts held back, one read every 3 seconds | 1440 |
| `typing` | a person typing in the search box and the filter value while the list is still filling; reads land between the letters and no letter is lost | 1440 |
| `stale` | prices from 26 Sep 2025: "These prices are from 26 Sep 2025, more than a few days old." | 1440 |
| `big-list` | Nifty 500 chosen: "Load Nifty 500 (about 500 stocks)", "takes several minutes", the Load this list button, no row, nothing read | 1440 |
| `big-list-loaded` | the same list after one press of Load this list: one read, rows drawn, the button gone | 1440 |
| `failed-refresh` | a refresh that failed: the last rows stay, "Could not refresh at ... IST", one Retry, no read by itself | 1440, 390 |
| `read-failed` | the first read failed (500): "Could not load this. Try again." and one Retry | 1440 |
| `dead` | a list the engine could not get (Nifty 100, after the press): the engine's words, Retry, never read again by itself | 1440 |
| `holdings` | My holdings: two stocks, both marked Held | 1440 |
| `holdings-empty` | My holdings with nothing saved: "No holdings are saved, so there is nothing to list." | 1440 |
| `us` | S&P 500 after the press: view-only, prices delayed, "Closed now", no India-only columns | 1440 |
| `filters` | a view from the address: a preset, a filter, a search and a sort, with All columns (TradingView sector, industry, EPS growth; no Summary) | 1440, 768 |
| `presets` | the High dividend preset pressed on the complete list | 1440 |
| `sorted` | sorted by one-year return, highest first, from the address | 1440 |
| `search` | a name search from the address narrowing the rows | 1440 |
| `drawer` | a row's details in the shell's drawer: Stop all trading and Close in its header, Previous/Next, the 60 closes line, every figure, Open stock page (at 390 the drawer is the full width of the phone) | 1440, 768, 390 |
| `drawer-us` | details of a US stock: no stock page, "The stock page covers NSE stocks only." | 1440 |
| `drawer-leaves` | after the stock whose details were open left the list on a new read: the drawer closed itself, focus on the table heading, the live line says so | 1440 |
| `export` | Export CSV on the complete list (the file is read back by the check; the picture is the page the press is made on) | 1440 |
| `stopped` | trading stopped: header STOPPED, "Trading is stopped for the real account. The Screener only reads market data, so it still works." | 1440 |
| `stopped-drawer` | details open while trading is stopped: the drawer offers no Stop (there is nothing left to stop) and the header's Stop is off and says Stopped | 1440 |
| `address` | a view with preset, filter, search and sort after a reload, Back and Forward (the picture is taken after Back) | 1440 |
| `sample` | the offline sample dashboard's own answer: the Screener needs live market data | 1440 |
| `hostile` | markup in an engine name and industry shown as plain text (the only picture that keeps it) | 1440 |

Every state is also checked at 1024 and 768 (and 1440) even where no picture is kept at that width, to keep the folder under 6 MB. Eight states are also checked at 390 px (a phone), and `complete` and `failed-refresh` at 412 px too: complete, filling, failed-refresh, filters, big-list, drawer, stopped-drawer and typing. A fixed drawer is drawn in a full-page picture at the
height of the screen the tool used, so it can sit part-way down the picture.

## The owner's four decisions, as built (2026-12-18)

1. **The Summary column is gone.** TradingView's "Strong buy / Buy / Neutral / Sell / Strong sell" is in no table, filter, drawer or CSV. The check fails the run if "Strong buy", "Strong sell" or
   a Summary heading appears anywhere in the page's markup, and if a cell reads exactly Buy, Sell or Neutral. TradingView's sector, industry and EPS growth stay, under All columns.
2. **No saved views, nothing in the browser.** The view (list, preset, filters, search, sort, columns, the open stock) lives in the page address; bookmark it. The check proves the view comes
   back after a reload, Back and Forward, and that browser storage and cookies hold nothing.
3. **Big lists load on a press.** A list of 100 stocks or more (Nifty 100/200/500, Midcap 150, Smallcap 250, S&P 500, FTSE 100, TOPIX 100) says how many stocks and that the first load takes
   minutes, and reads only after one press of Load this list; the check fails the run if any such list is read before the press (also after a reload of its address) or if a press makes more
   than one read.
4. **A row leads to the details, and from there only to "Open stock page".** No link to an order, a practice order or the old dashboard; the check lists every link and control and fails on
   any other. US, UK and Japan stocks have no way on and say why.

## The owner's later decision (2026-12-18)

The followed-investors list and preset are removed from the new Screener, and nothing is added in their place. The List control has ten lists (no "Followed investors' recent buys"), there are six presets (no "Followed investors' buys"), and an address naming `DEALS` or that preset (for example `#screener?u=DEALS`) falls back to the default list like any unknown one, with no read of `DEALS` (the service refuses the key and sends nothing). The engine still supports the `DEALS` list and the old dashboard is unchanged. The per-row badge "Bought by a followed investor", the hidden "Deal" column and the drawer's line naming who bought are kept as they were: they are engine data about a stock, and the owner was asked only about the list and the preset. The check has one state with no picture for this, `deals-address` (it opens `#screener?p=followed&u=DEALS`, fails the run if anything but the Nifty 50 is read or if the address still names `DEALS`), and every state fails if the List control or the presets still offer a followed-investors choice.

## What the check asserts

Every state at 1440, 1024 and 768 px (and the eight phone states at 390, two of them at 412):

- **no text cut off:** at three sideways positions (0, the middle, the far end) no cell or heading text leaves its own cell on either side, no cell overflows itself, and at scroll 0 every cell's text starts right of the Stock column's edge; on a phone also the Stock column cap (at most 42%), two whole columns plus the start of a third at scroll 0, and a swipe ending on a whole column;
- the checks every stage runs: no sideways page scroll, no console error or failed request, every control reachable by Tab with a visible outline, contrast at least 4.5:1, touch targets at least 44 px, no duplicate id, the Skip link first;
- Stop is visible in every state (and offered inside the drawer, fully on screen and at least 44 px, whenever trading is not already stopped); with the drawer open every control in it is at least 44 px, shows an outline when Tab reaches it, Tab stays inside it, and the text still has the contrast;
- no "Loading…" left, no "NaN", "undefined", "null", "n/a" or "Paper trading only", no table cell wrapped to a sliver, a scroll cue on a table wider than its box, no `<form>`, no image or script made from engine text, the four sections in order;
- **the request log**: any request that is not a GET fails the run; so does any GET other than the shell's own files, the shell's own reads (state, approvals, freshness, search) and `/api/screener?universe=<KEY>` with exactly that one parameter, where KEY is the list the address on screen names at that moment and (for a list of 100 or more stocks) only after the press. While a flow has left the page on purpose (the stock page, Overview) only that page's fixtures answer, and a GET with no fixture fails;
- no control text that reads like an order: buy, sell, trade, execute, order, practice, watch, invest (any form) fails, with no exception (the two followed-investors labels that were allowed are gone). This covers every button, link, field, select and title in the page and in the open drawer;
- request counts over time: a filling list is read every 3 seconds and never after it is whole or after the page is left; a failed refresh keeps its rows and makes no read until Retry, then exactly one; a dead list is not read again by itself; a preset, filter, sort, search, column change and the drawer send no read;
- flows: a preset, a bad and a good filter, a heading pressed twice, the search; Enter and Space on a row open the drawer, Next walks the rows, Escape closes it and gives focus back to the row, "Open stock page" lands on `#research?stock=SAMPLE-A` and the Screener reads nothing more; a stock that leaves the list while its drawer is open closes it, focus goes to the table heading and the live line says so; the address survives a reload, Back, Forward, leaving for Overview and coming back, and reopens the details of the stock it names; typing in the search box and the filter value while the list is still filling loses no letter; Export CSV downloads a file whose first line names the list and sends nothing.

## Changes this check made to the page

- A badge in the Stock column ("Bought by a followed investor") was cut to "..." at 1440 and 1024 px because the cell did not wrap; it now wraps and a badge keeps its words on one line (`styles/screener.css`).
- **Text cut off under the Stock column on a phone (owner's phone picture, 18 Dec).** The Stock column is sticky and, with its badges ("Held", "Bought by a followed investor", "Could not be read") on one line, took about two thirds of a phone's table box (220 of 340 px at 390 px). The other columns scroll under it, and a sideways swipe stopped anywhere, so a heading ("Rel. vol" read "el. vol") or a cell ("Not available" read "lable") was cut in two by the Stock column. Measured in Chromium at 390, 412, 768, 1024 and 1440 px on `complete` and `failed-refresh`, **no cell or heading text ever left its own box and nothing sat under the Stock column at scroll 0**: the earlier check at scroll 0 (commit 94c653a) could not see this, because the cut only exists after the person has scrolled. At 390 px before the fix: Stock column 65% of the box, no data column wholly beside it, and a swipe that stopped with `ret_1y` or `pe` half under it. Fix (`styles/screener.css`, `pages/screener-table.js`): every cell and heading is `nowrap` with `min-width: max-content` (a column is never narrower than its text); at 600 px and narrower the Stock column is capped at 38% of the box (symbol on the first line, cut with "..." and the full symbol in `title`; the badges on a second line inside the cap, wrapping, all words kept), the other columns are tighter, the sparkline smaller, and the table box snaps sideways (`scroll-snap-type: x mandatory`) so a swipe ends with a whole column beside the Stock column. After: 38% at 390 and 412 px, two whole columns (30 days, Price) and the start of the third beside the Stock column at scroll 0, and no column partly under it after a swipe to 40% or 80% of the way (at the very end of the table the left-over column may still be partly under it). `--stage8b` asserts all of this (`stickyClipProblems`, `scPhoneTableCheck` in `tools/next_check.js`). The wide "Not available until the whole list has loaded" cells and long headings are held below the room beside the Stock column on a phone (the heading goes onto two lines), or a swipe could not stop on their edge.
- After a stock left the list the table heading could not take focus (a heading needs a tabindex to receive it from a script), so focus fell to the page body; the heading now gets `tabindex="-1"` first (`pages/screener.js`, with a test in the harness).

## Known limits

Plain words about what this check does and does not show.

- **The new dashboard is designed for the laptop; only the Screener has been checked at phone width (390 and 412 px).** At 390 px the shared shell (side menu, header, the approval banner) is not restyled by this stage: the side menu is a full-width block of eight links above everything (about 500 px tall), and the header's title, mode badge, search box and Stop wrap onto several lines, so the Screener begins well down the first screen. Nothing in the shell scrolls the page sideways and its controls pass the 44 px rule, but it is not laid out for a phone. The phone checks assert only inside the Screener's own area (plus Stop being visible and the page not scrolling sideways); the other pages have not been looked at on a phone.
- **A swipe to the very end of the table can leave one column partly under the Stock column** (the table's end is not a column edge); the check allows exactly one there and requires the last column to be wholly in view.

- **Nothing was run against real prices, real lists or TradingView.** Every answer here is from fixtures the screener built with fakes. The real answers and timings of Yahoo, NSE, Wikipedia, JPX and TradingView are not verified here: a first load of a big list takes minutes in real life and the check cannot show that, nor Yahoo's own delays, rate limits or odd answers.
- **A read for a list you have just left cannot be cancelled at the server.** Opening a list starts a download on the server that goes on after you leave the list or the page, and there is **no overall limit** across lists: only per list (three price reads and two company-figure reads at once). Opening several big lists in a row can run several downloads at once. The page only stops asking and ignores a late answer.
- **The old Screener page stays until stage 10.** It shares the same server tables and keeps its saved views in its own browser storage, which the new page cannot read; those views are not carried over.
- **Views live in the address only.** There are no named saved views; bookmark the address. The address holds at most four filters.
- **The server's tables are in memory and empty after a restart:** the first read after a restart loads again (and a big list needs its press again).
- **The scan rules are text rules backed by a runtime backstop in tests.** The tests that keep the page from sending (no `post(`, `fetch` or `Api.` in the page files, one named route) read the files as text, and a second test runs the real handler with trip-wires on every sending method to prove the reads the client can make reach only the Screener's read. A text rule can be got round by an author who tries; the backstop is what catches a read that was not meant.
  - **The scan rules are text rules.** They read the files as text, with a fixed list of banned words (including the ways found in review to reach the window from an element or an event, a string given to a timer, and form markup in pieces) and an exact list of the few bracket reads allowed. A determined author can still write something none of the words names.
  - **The Node backstop only catches what the tests run.** The document model's window throws on sending, but only code a test actually reaches is covered.
  - **The browser check's request log is the real backstop, and only on the paths it drives.** Every state it opens is held to same-origin GETs of the shell's files, the shell's own reads and the one list on screen; a send on a path no state drives would not be seen.
  - **Partial-run switches never print OK.** `SCREENER_ONLY`, `STAGE8_ONLY` and `STAGE8B_ONLY` end in a loud `PARTIAL RUN` line and exit 3, never the normal OK line; a test reads the tool for every `*_ONLY` it uses.
- **A fact about the existing engine, recorded for the owner:** a web form cannot reach Stop. The server refuses every POST whose Content-Type is not `application/json` (a form post sent as `text/plain` or form-encoded gets 415) before any handler runs, so a plain web form cannot reach Stop or any other POST route (`tests/test_safety.py` proves it for the kill switch). Script on the same page that sets the JSON content type still can, which is why the page scans and the browser request log exist. Stop only stops trading; it cannot place an order. The engine was not touched in this stage.
- **The momentum score is relative to the list** and waits for the whole list to load; it is shown as "Not available until the whole list has loaded" while stocks arrive, and the preset counts wait the same way.
- **TradingView columns come from an unofficial source.** They are off unless switched on in Settings (stage 9), never used on the server, and back off for a day after any error. Their Summary is left out. The pictures show the columns as the engine built them with a fake source.
- **Other markets' open or closed status knows weekdays only, no holidays** (the engine's own limit); India's status is the header's, which does know holidays.
- **The stock page covers NSE stocks only,** so US, UK and Japan rows have no way on.
- **A dead list is asked again only when Retry is pressed;** and no read is repeated by the page after a failure (today's page retried after 10 seconds).
- **The table starts low on the page at 1440.** The head, presets and filters come before it, so at 1440 the table's heading row sits about 800 px down the page, at the bottom of a 900 px-tall window, and the first rows need a scroll; the table has no page of its own yet.
- **No buy or sell word is allowed in any control, and no rating word anywhere in the page's text.** Any buy or sell word in a control fails the run, and so does any rating word (buy, buys, sell, sells, hold, neutral, Strong buy, Strong sell) in any visible text, attribute, style text or CSV cell of the page and the drawer, apart from exactly one text: the engine's note "Filter data unavailable: promoter pledges (buys are held back only by the other rules)". The per-row badge "Bought by a followed investor" is not a control and holds no rating word.
- **Trading stopped:** the Screener keeps working (the server answers reads while the stop file exists) and says so in one line; the drawer then has no Stop button of its own because the header's Stop is already off, and the check asserts that instead.
- **The pictures are not the whole check.** They show 25 states (32 files); a long ended list, 480 px and a TradingView backoff, refusal or off state are not pictured (the model's harness covers them over the same fixture). A toast is dismissed before a picture; JPEG quality 32 blurs small type a little; the drawer sits at the screen's height in a full-page picture.

## The calls made

The page makes one kind of request: `GET /api/screener?universe=<KEY>`, through `IDEV.ScreenerService` (the only file that names the route), with `KEY` one of ten lists (the engine still has an eleventh, `DEALS`; the page does not offer or read it, and the service refuses it): `NIFTY50`, `NIFTY100`,
`NIFTY200`, `NIFTY500`, `NIFTYMIDCAP150`, `NIFTYSMALLCAP250`, `HOLDINGS`, `SP500_US`, `FTSE100_UK`, `TOPIX100_JP`. It sends nothing: no new sending address, and the six-address
and Replay lists are unchanged. It uses no AI and no paid service. It never reads Groww: the lists made from saved state read only the saved files.
