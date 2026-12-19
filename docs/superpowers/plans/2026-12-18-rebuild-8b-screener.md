# Rebuild Stage 8b: Laptop Screener in the new shell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Screener destination of the new laptop shell at `/next`: the existing stock screener (`trading_agent/ui/screener.html`, `trading_agent/ui/screener.js`, served at `/screener`, its data from `GET /api/screener`) drawn in the new shell, with the engine's behaviour unchanged. You pick a market (India, US, UK, Japan) and a list, the table fills in as the engine fetches the stocks, you narrow it with presets, filters and a name search, sort it, open one stock's details, go on to that stock's page in AI research, and export what you see as CSV. The page only reads: it sends nothing, so nothing on it can reach an order, an approval, a setting, the budget or the kill switch.

**Architecture:** The same three layers as stages 5 to 8a. One *service* (`services/screener-service.js`) is the only file that names `/api/screener`; it uses the Api client's existing `get` (no new sending list, D1). Pure *models* turn the engine's answer into view models (words, tones, "Not available") and are tested in Node against fixtures the real `ScreenerService` and the real `App.screener_data` built with fakes. *Pages* draw them with the stage 1 to 8a components. No server code changes.

**Tech Stack:** ES2020 JavaScript with no build step (IIFE modules setting `window.IDEV.<Name>` and `module.exports`), the components and tokens under `trading_agent/ui/next/`, Node harnesses run from pytest, a Python fixture builder that calls `trading_agent/screener.py` and `App.screener_data` with fakes, Playwright for the browser check.

**Spec:** `docs/superpowers/specs/2026-12-14-idev25-rebuild-design.md` ("Destinations": line 342, Screener = the existing screener in the new shell: markets, saved views, presets, filters, columns, CSV; line 354, the stock details drawer, saved views and the TradingView column setting; "Rules for every laptop screen"). Audit: `docs/design/rebuild/audit/features.md` rows 99 and 102 to 108, `controls.md` lines 242 to 273 and 319 to 354, `api.md` line 53. House style: `docs/superpowers/plans/2026-12-16-rebuild-8-replay.md` (this plan follows its form), `docs/design/rebuild/stage8/README.md`.

**Depends on:** stage 8a finished (it supplies the `--stage8` mode of `tools/next_check.js` and its `shotsPlan` guard, `tests/next_fixture_compare.py`, `Format.requireClock`, `tests/test_next_clock_guard.py`, the stage 8 safety-test pattern `tests/test_next_replay_safety.py`).

**Not in this plan:** the TradingView switch itself (it is a setting, `/api/settings`, stage 9); the search palette, Ask bar and voice (stage 9b); the Factor screen run (Strategy lab, read-only since stage 7). Nothing here touches `/api/screen`, `/api/settings` or `/replay/api/`.

---

## How today's Screener was checked (2026-12-18)

Before this plan was written, today's page was run on the real dashboard handler (`ui.make_server(App(...))`, in-process, 127.0.0.1 only) with fakes: a fake price source and fundamentals over invented symbols `SAMPLE-A` to `SAMPLE-F` and `SAMPLE-X` (whose price read fails), one stock held on an event until released, a dead Nifty 100 list, fake US, UK (dead) and Japan (dead) lists, a fake TradingView source switched on, fake buy filters (one ASM flag), a fake price-band book, one invented followed-investor buy, and a saved Groww holdings file and practice account file with invented holdings. Every `*_proxy` variable was removed; sockets and `requests` were blocked except to 127.0.0.1 (attempts recorded). Trip-wires raised and recorded on: every `App` method `_post` dispatches to (the 25 names of `FORBIDDEN_APP_METHODS` in `tests/test_next_replay_safety.py`), `GrowwBroker.__init__`, `runner.make_groww`, `runner.read_groww_portfolio`, `killswitch.engage`, `killswitch.release`, `agent.make_client` and `anthropic.Anthropic.__init__`. Playwright (Chromium, 1440 × 900, device scale 1; a second context at 390 × 844; a third with the browser clock fixed at 25 Dec 2026 11:00 IST) walked every control: market tabs, the list picker, every preset, + Add filter (a valid and an invalid value), search, Save view, density, All columns, a row's details drawer with previous and next, Export CSV, the dead lists, a reload with `state/HALT` written, and Ctrl K. Every request was recorded (method, path, body).

What the run showed:

- **The page sends nothing.** 60 browser requests: `GET /api/screener` 15 times, `GET /api/search` once (Ctrl K), the rest static files. No POST, PUT or DELETE; no request to another host. No trip-wire fired. `POST /api/screener` answers 404 (`{"error": "not found"}`).
- **It works the same while trading is stopped.** With `state/HALT` written, `GET /api/screener` answered 200 and the page looked the same; it shows no mode, no STOPPED and no Stop button at all.
- **Five things are wrong or misleading today** (each is carried into "Added from the run of today's page" below): the momentum score changes while the list is still loading (SAMPLE-A 2.61 then 3.10, SAMPLE-C -1.60 then -1.24, once the held stock arrived); "NSE open" is worked out by the browser and was shown on 25 December, a market holiday; the "updated" time is the browser's own zone without saying so ("updated 04:06" in a New York browser at 14:36 IST); the date of the prices is shown without any warning when it is old ("latest price bar 2025-09-26" on 18 Dec 2026) and is the newest date of any row; and the TradingView "Summary" column says "Strong buy", "Buy", "Sell", "Strong sell" in the table and in the CSV. Also: a stock whose price read failed shows "n/a" everywhere with no reason; the details drawer shows a "low" and "high" the browser works out; the Ctrl K box on this page offers "Practice buy" for a stock (it opens the old practice order form, which you confirm there).

Screenshots of the run (scratch, not committed): `/tmp/claude-0/s/773156493417/scratchpad/screener-today/` (`01-open-pending.png` to `16-palette-practice-buy-from-screener.png`, with `requests.json` and `notes.json`).

## Decisions for the owner

Each is built as recommended unless the owner says otherwise before Task 1. Each is said first in plain words, then exactly.

### D1. The new page sends nothing: no new sending list

**In plain words.** Today's Screener only reads. In the run it sent nothing but reads, and the server has no sending address for it at all (sending to it gives "not found"). So the new page needs no permission to send anything. I recommend no third list of sending addresses: the six-address list (Stop, two Groww calls, three approval calls) and Replay's seven stay exactly as they are, and a test proves the Screener's files cannot call either. An empty list would only be a place where an address could later be added without anyone noticing.

**Exactly.**
- The only route the page uses is `GET /api/screener?universe=<KEY>` (`ui.py:3341-3346` → `App.screener_data`, `ui.py:846-873`). `ui.py` has no `/api/screener` POST branch (run: 404; existing test `tests/test_screener.py::test_the_page_is_read_only_the_endpoint_has_no_post`). `Api.get` already accepts the path (`api-client.js` `SAFE`, line 16), so `api-client.js` does not change.
- `App.screener_data` reads saved files only for "held" and "bought" (`_held_symbols`, `ui.py:498-514`: the saved Groww snapshot `groww_holdings.json` and the practice account file, "never a call to Groww"; `deal_buyers` over `App.deals()`), and hands the rest to `ScreenerService.snapshot` (`screener.py:182-208`), which only reads market data ("Nothing here touches a broker", `screener.py:1-7`). No file under `screener.py`, `screener_markets.py`, `tvscreener.py` or `screen.py` names Groww, `anthropic`, `claude` or `make_client` (checked with a text search).
- Enforced (Task 1): the text `/api/screener` may appear only in `services/screener-service.js` (and in comments of `api-client.js` and the scans); the Screener's page files (`pages/screener*.js`) may not contain `post(`, `replayPost`, `replayGet`, `Api.` or `fetch`; `screener-service.js` may call only `Api.get(` and only with `"/api/screener?universe=" + key` where `key` is checked against the engine's list first. A Python test runs the real handler with trip-wires (as `tests/test_next_replay_safety.py` does) and proves every read the client can make reaches only `App.screener_data`.

**Recommendation:** no new sending addresses, no third list.

### D2. Nothing costs money; big lists download a lot, so a big list loads on a press

**In plain words.** Nothing on the Screener uses the AI or any paid service: in the run the AI trip-wire never fired, and none of the screener code can reach it. What it does do is download: the first time a list is opened, the server fetches two years of prices and the company figures for every stock in it from Yahoo (minutes for a big list), the list itself from NSE (or Wikipedia and JPX for the US, UK and Japan), and, if you switched it on, columns from TradingView (an unofficial source). Each list you open starts its own download in the background and there is no overall limit: opening six lists in a row ran six downloads at once. I recommend that the small lists (Nifty 50, My holdings, Followed investors' recent buys) load as soon as you choose them, as today, and the big ones (100 stocks or more) load only when you press "Load this list", with a line saying how many stocks and that the first load takes minutes. No paid-call box is needed.

**Exactly.**
- Downloads (read): Yahoo daily history (`prices.history(symbol, "2y")`, `screener.py:352-359`) and Yahoo fundamentals (`screener.py:361-368`, cached a day on disk) for each member; the NSE constituent CSV (`screen.py:26-51`); US, UK, Japan lists from Wikipedia and JPX (`screener_markets.py:36-42`); TradingView's scanner when the setting is on and the role is not `server` (`tvscreener.py:1-17`, once per list per 15 minutes, 24-hour back-off on any error); the followed investors' deals when the dashboard holds none yet, inside the request (`ui.py:869` → `App.deals`, `ui.py:876-890`; run: the first `screener_data` call with no deals made one deal fetch inside the call).
- Limits that exist: per list at most 3 price reads and 2 fundamentals reads at once, paced 0.1 s (India) or 0.15 s jittered (other markets) (`screener.py:116-117`, `screener_markets.py:253-255`); one fill per list (`_ensure_fill`, `screener.py:298-305`); a failed stock retried after 5 minutes, a dead list after 60 seconds (`screener.py:38-40`). Limit that does not exist: across lists. Run (`concur.py`, fakes): six `snapshot` calls for six Indian lists left six `screener-<KEY>` threads alive and 18 price reads in flight at once.
- Big lists: `NIFTY100`, `NIFTY200`, `NIFTY500`, `NIFTYMIDCAP150`, `NIFTYSMALLCAP250`, `SP500_US`, `FTSE100_UK`, `TOPIX100_JP` (sizes are the lists' names, a fixed table in the model, not a figure from the engine). Choosing one draws "Load Nifty 500 (about 500 stocks). The first load fetches prices and company figures from Yahoo and takes several minutes; nothing is bought or sold." and a button `data-action="load-list"`; one press sends one `GET`. An address that names a big list (`#screener?u=NIFTY500`) shows the same button; it does not load by itself. `NIFTY50`, `HOLDINGS`, `DEALS` load on choice.
- While the shown list is loading, the page asks again every 3 seconds (as today, `screener.js` `load`, line 607, 3000 ms), stops when the tab is hidden (`App.makeVisibility`), stops when you leave the page or choose another list, and never asks for a list you are not looking at. The server's fill of a list you left goes on (Known limits).

**Recommendation:** as above. The alternative, "load on choice like today", is one condition in `ScreenerModel.needsPress`.

### D3. While trading is stopped

**In plain words.** The stop switch stops the agent trading real money. The Screener never trades, and the server keeps answering it while trading is stopped (in the run it answered normally with the stop file written). I recommend that the Screener keeps working then, that the header shows STOPPED as on every page, and that the page adds one line saying so. The Stop button stays in the header and inside the details drawer.

**Exactly.** `ui.py` checks HALT only for the POSTs in `HALT_REFUSED_POSTS` (`ui.py:107-110`) inside `_post`; `do_GET` has no HALT check, and the background fill (`screener.py:314-350`) does not read `state/HALT`. When `IDEV.App.shellView()` says halted, `sc-head` shows "Trading is stopped for the real account. The Screener only reads market data, so it still works." No control is turned off for the halt.

**Recommendation:** as above.

### D4. What I recommend not carrying over from today's Screener

**In plain words.** A few things on today's page are worked out by the browser instead of the engine, say something that is not true, or read like advice to buy. I recommend leaving them out or replacing them, as listed. Nothing is dropped silently: "Every old control and field" below says where each one goes.

| Today | Why not | Instead |
|---|---|---|
| "NSE open · 14:36 IST" beside the market tabs (`screener.js` `nseOpen`, lines 64-75, used at 321) | The browser works it out from its own clock and knows no holidays; the run showed "NSE open" on 25 December | The shell header's engine status (`app.js:296-303`, `freshness.market_open`, which uses the holiday list). Other markets: the engine's `market.open`, `market.local`, `market.ist` as words, with "weekdays only, no holiday list" (`screener_markets.py:42`) |
| "updated 04:06" (`screener.js` `renderFresh`, line 452) | The browser's own zone, unnamed; the run showed New York time | `Format.ist(generated_at, now)` ("updated 14:36 IST") |
| "latest price bar 2025-09-26" with no warning (`renderFresh`) | Old data looks current; it is the newest date of any row, so one fresh stock hides old ones | "Prices up to <Format.day(as_of)>" and, when the list's `as_of` is before the day of `generated_at` by more than 4 calendar days, the warning "These prices are from <day>, more than a few days old." (a date comparison, not a figure); each stock's own `as_of` in the details drawer |
| "Summary (TV)" column: Strong buy / Buy / Neutral / Sell / Strong sell, a default column when TradingView is on, also in the CSV (`screener.js` COLS, `tvscreener.py` `summary_label`) | Reads like a recommendation to buy or sell, from an unofficial source, next to the agent's own figures | Left out of the table, the filters, the drawer and the CSV. Sector (TV), Industry (TV) and EPS growth (TV) stay, labelled "from TradingView, unofficial" |
| Momentum score, "Passes factor screen" and the "Momentum leaders" order while the list is still loading | The score is relative to the stocks loaded so far (`score_universe` z-scores, `screen.py:88-100`), so it moves as stocks arrive (run: 2.61 then 3.10) | "Not available until the whole list has loaded" while `pending > 0` or `loading`; the column heading "Momentum score in this list"; the preset waits for the full list the same way |
| The drawer's "60 days · low ₹340 high ₹399" and the green or red colour of the sparkline and chart (`screener.js` lines 278-284, 539-545) | Worked out by the browser | `IDEV.Sparkline` of `spark` (draws the stored closes, no low, high or colour by direction), "Last 60 closing prices" in words; the figures beside it are the engine's fields |
| The ticker link and "Open in Look up" to the old dashboard (`/?lookup=SYM`), and Ctrl K's "Practice buy" on this page (`palette.js` `routeStockOp`, lines 40-54) | Leave the new shell; a buy command on a research page | "Open stock page" to `#research?stock=SYM` (D5); no buy, sell or practice command anywhere on the page |
| Saved views and the page's state in browser storage (`ta_screener_state`, `ta_screener_presets`; run: both written on Save view) | The shell keeps no browser storage | The view in the address (D6) |
| Phone cards, the phone filter sheet, the Sort bar and the density switch | The laptop shell's table; the phone belongs to the Android app (spec "Widths") | One table with the shell's density; below 1024 px it scrolls inside its box with the scroll cue |
| A market tab clears every filter and the preset without saying so (`switchMarket`, line 329: `st.filters = []`) | Filters vanish silently | Switching market keeps the filters that still apply and says "Filters on Indian-only columns were removed: <names>" |
| A failed stock that shows "n/a" everywhere (`row.error` is never shown) | Looks like Yahoo had no figure | The row says "Could not be read" and the drawer shows the engine's `error` text |

**Recommendation:** leave these out as listed.

### D5. Where a Screener result may lead

**In plain words.** A row opens a small details panel with that stock's screener figures. From there, the only way on is "Open stock page", which opens the stock page the AI research page already has (price chart, figures, news, announcements, insider and fund deals). Never straight to an order, a practice order, an approval or a watch list. For US, UK and Japan stocks the stock page does not exist yet (it reads NSE only), so there is no link; the panel says so.

**Exactly.** The drawer (`IDEV.DetailDrawer.open`, with the shell's Stop) shows the row's engine fields only. Its one action is a link `<a href="#research?stock=SYM">Open stock page</a>` (`research-stock.js:7`, `268-302`: the research page opens its drawer from the address and reads only GETs) for rows of `NIFTY*`, `HOLDINGS` and `DEALS` whose symbol passes `ResearchService.validSymbol`; for other markets "The stock page covers NSE stocks only." No button or link on the page says buy, sell, order, trade, invest, add or watch; the browser check fails on any such word in a control.

**Recommendation:** as above.

### D6. Saved views live in the address

**In plain words.** Today your saved views are kept inside one browser, so they are lost if you clear it and are not on your other computer. The new shell keeps nothing in the browser. I recommend that the list, preset, filters, search and sort are all written in the page's address, so a view is saved by bookmarking it and can be sent to yourself. Today's saved views stay on today's page until it is removed in stage 10; they cannot be read by the new page.

**Exactly.** `#screener?u=<KEY>&p=<preset>&f=<filters>&q=<search>&s=<key>.<asc|desc>&c=all` through `IDEV.Address` (keys of 1 to 12 lower-case letters, at most 8 pairs, values at most 80 characters, `state/address.js:1-6`). `f` is `<col>.<op>.<value>[.<value2>]` joined by `~`, at most 4 filters (more are refused with "At most 4 filters fit in the address"); every part is checked against the column catalogue and anything unknown is dropped, never kept. Saving a view with a name (today's Save view) is not built (an engine-side store would need a sending address and a settings change: not in this stage).

**Recommendation:** as above. The alternative, engine-side named views, is a later stage with its own sending address and the owner's decision then.

### D7. CSV export stays, with the engine's figures only

**In plain words.** The spec keeps "Export CSV". I recommend keeping it: it saves the rows you see as a file on your computer and sends nothing anywhere. It carries the engine's figures as given, says at the top which list, source and time they are from, and leaves out the TradingView "Summary" words.

**Exactly.** A `Blob` download built by the pure `ScreenerModel.csv(view, answer)`: first line `# <list title> · <source> · prices up to <as_of> · updated <Format.ist(generated_at)>`, then today's header and rows for the visible columns in the shown order and sort, the numbers as the engine sent them (percent numbers stay percent numbers, the header says "%"), the formula guard of today (`screener.js` `csvCell`: a text cell starting `= + - @` tab or CR gets a leading apostrophe). File name `screener-<key>-<generated_at day>.csv` (the engine's day, not the browser's clock). Off while the list is empty or loading.

**Recommendation:** as above.

### D8. Overlap with the Strategy lab's Factor screen and with AI research

**In plain words.** The Strategy lab already shows the Factor screen: the result of the agent's own momentum ranking run on a whole list, with its date. The Screener's "Momentum score" uses the same formula but over the stocks the Screener has loaded, without the optional quality and value parts, so the two numbers for one stock can differ. I recommend keeping both but saying so: the Screener's column is called "Momentum score in this list", the "Momentum leaders" preset says it is not the Factor screen and names the Strategy lab, and the Screener gets no button to run the Factor screen. The stock page is not built again: the Screener links to AI research's.

**Exactly.** Factor screen: `state.screen` drawn read-only by `pages/strategy-tools-model.js:85-109` and `strategy-results.js:132-147` (the job `screen`, `ui.py:1805-1835`, a research kind, `ui.py:374`, started by `POST /api/screen`, which is banned under `next/` since stage 7). Screener score: `screener.py:238-242` (`score_universe(stats, min_turnover=TURNOVER_FLOOR)` over the cached rows). Preset note: "Passes the factor screen's trend and liquidity rules, best momentum score in this list first. This is not the Factor screen's own run: that is in the Strategy lab." The Ask bar's "top stocks" answer reads the same screener tables (`ui.py:658-690`); it is stage 9b.

**Recommendation:** as above.

### D9. The old `/screener` page

It stays exactly as it is until stage 10 removes the old dashboard. Both pages read the same server tables (one `ScreenerService` per dashboard, shared by Live and Demo, `ui.py:470-492`), so a list loaded on one is ready on the other. No change.

---

## Rules

These are standing rules for every task. They are copied as given.

- No real keys, account figures, holdings or people's names in code, tests or docs (fixtures use invented sample names).
- The frontend never calculates a financial figure the engine supplies; a missing number shows "Not available". Empty optional text renders nothing.
- Never invent scores.
- No one-click order controls, and no control that reads like a real order.
- Never show "Paper trading only" when real orders can be on.
- The kill switch cannot be released from the page.
- Stop always reachable, including inside dialogs and drawers.
- Never weaken a safety control.
- One request per confirmed press; nothing is auto-retried; an unknown outcome says so and re-reads.
- A refused job is never followed.
- Controls are visibly disabled while busy.
- Builders verify on a clean `git archive` export.
- Do not run the full suite more than once per task.
- Commit trailers exactly `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_01WwSXqcpAVbyaCKHTKZcsQW`.
- Never amend pushed commits, never push, never publish artifacts.
- Never run `--shots` into another stage's folder.

## Global Constraints

- Only files under `trading_agent/ui/next/`, `tools/`, `tests/` and `docs/` change. `trading_agent/ui.py`, `trading_agent/screener.py`, `screener_markets.py`, `tvscreener.py`, `screen.py`, every other engine file and the old pages (`/`, `/demo`, `/replay`, `/screener`, their scripts) are not changed. New page code lives in new files; `app.js` and `index.html` get only script and stylesheet tags.
- The page sends nothing (D1). Every read goes through `IDEV.ScreenerService`. `POST_PATHS`, `REPLAY_ACTIONS` and `REPLAY_CREATE` are unchanged.
- The frontend never calculates a financial figure. Allowed: picking, sorting, filtering by comparing an engine figure with a number you typed, counting rows ("3 of 6 stocks match"), comparing two dates (the old-prices warning), choosing which engine series to draw, a unit change of the engine's figure for display (a screener percent number `1.5` shown as "+1.50%", see "Units"). Not allowed: sums, averages, ratios, returns, the low or high of a series, a direction colour from two prices, a score.
- Units come from "Engine facts". The screener's percent fields are percent numbers, not fractions (`screener.py:12-14`): they are shown by `ScreenerModel.pctPoints(v, {signed})`, never by `Format.pct` or `Format.signed(v, "pct")` (which expect fractions and would show 100 times too much). A missing or non-finite number reads "Not available", never 0, "n/a", "NaN", "null" or blank. Engine text (names, industries, investor names, filter flags and notes, error words, the market note) is escaped by every render function.
- No `<form>`, no `fetch` outside the Api client, no inline script or handler, no browser storage, no request to another host, no outside link.
- Each section loads and fails on its own ("Could not load this. Try again." with `button[data-retry="<id>"]`); one `Loader` per read and a generation number per render; an answer that lands after `leave()`, after another list was chosen, or after a newer read draws nothing. Sections are `data-section="<id>"`.
- Times: `generated_at` is shown with `Format.ist(at, deps.now())`; `as_of` is a day, shown with `Format.day`. No label reads the real clock (`tests/test_next_clock_guard.py`).
- The words "Paper trading only" are never shown. The kill switch cannot be released from this page. The header's Stop button and the drawer's own Stop stay reachable on every view.
- Fixtures are built by calling `ScreenerService` and `App.screener_data` with fakes (`tests/next_screener_answers.py`), hold invented names only (`SAMPLE-A` to `SAMPLE-F`, `SAMPLE-X`, "Sample Company A", "Sample Investor One", `SAMPLEUS.US`), and show only states the engine can produce; every captured answer is timing-independent (a held stock waits on a `threading.Event` the builder sets, never a sleep; `generated_at` and the market clock are fixed); a test rebuilds them and compares with `tests/next_fixture_compare.py`. No builder or test runs the engine with broker `groww`; scripts strip `*_proxy` variables; the tests' network guard stays as it is.

**Task checks** (the last steps of every task): `python -m pytest tests/test_next_screener.py tests/test_next_screener_safety.py tests/test_screener.py tests/test_screener_page.py tests/test_next_replay.py tests/test_next_replay_safety.py tests/test_next_strategy.py tests/test_next_research.py tests/test_next_deals.py tests/test_next_pages.py tests/test_next_shell.py tests/test_next_components.py tests/test_next_tokens.py tests/test_next_clock_guard.py tests/test_next_date_independence.py -q` (the Node harnesses run under `TZ=America/New_York` and `TZ=Asia/Kolkata`); the same command as uid 65534 (`setpriv --reuid 65534 --regid 65534 --clear-groups`, run from the repository); `python -m ruff check .`; `python -m mypy`; `node tools/next_check.js`, `node tools/next_check.js --stage5`, `--stage6`, `--stage7`, `--stage8` (and `--stage8b` once Task 6 adds it). Run all of it twice: on the working tree, and on a clean export of the commit (`d=$(mktemp -d) && git archive HEAD | tar -x -C "$d"`, run there). Expected: all pass; each `next_check` exits 0 and writes nothing without `--shots`. Run the full suite only in Task 6, once.

## Engine facts

Every route, field and unit the tasks use, read from the code (and seen in the run).

1. `GET /api/screener?universe=<text>` (`ui.py:3341-3346`): `<text>` goes through `universe_key` (`screener.py:46-50`: upper-case, spaces removed; one of the six index lists `NIFTY50`, `NIFTY100`, `NIFTY200`, `NIFTY500`, `NIFTYMIDCAP150`, `NIFTYSMALLCAP250` (`screen.py:26-33`), `HOLDINGS`, `DEALS`, `SP500_US`, `FTSE100_UK`, `TOPIX100_JP`). Missing `universe` is `NIFTY50`. Unknown: 400 `{"error": "universe must be one of NIFTY50, NIFTY100, NIFTY200, NIFTY500, NIFTYMIDCAP150, NIFTYSMALLCAP250, SP500_US, FTSE100_UK, TOPIX100_JP, HOLDINGS, DEALS"}` (run). Same-origin and Host rules as every GET (403 cross-site, 421 foreign Host; `tests/test_screener.py::test_page_and_script_are_served_and_the_host_guard_applies`). There is no POST (404). `/demo/api/screener` answers the same tables (`ui.py:470-476`).
2. The answer (`ScreenerService._payload`, `screener.py:222-236`): `{universe, count, total, pending, loading, error, as_of, generated_at, source, tv: {state, until}, rows, filters_note}`, plus `market` for `SP500_US`, `FTSE100_UK`, `TOPIX100_JP` (`screener_markets.market_info`, `screener_markets.py:66-76`: `{code, name, index, symbol, locale, dec, open, tz, local, ist, benchmark, pence_note, note}`). `count` rows held now, `total` members, `pending` members still missing a price or company figures, `loading` true while the list itself is not here yet, `error` the list's failure (`"<ExceptionName>: <text>"`, retried after 60 s on the next read) or null, `as_of` the newest price day of any row (a day) or null, `generated_at` zoned ISO to the second (UTC), `source` "Prices and fundamentals from Yahoo Finance, delayed" (`screener.py:41`), `tv.state` one of `off`, `on`, `backoff` (with `until`, zoned ISO), `refused_server` (`tvscreener.py:116-126`), `filters_note` null or e.g. "filter data unavailable: promoter pledges (buys are held back only by the other rules)" (`indian_filters.py:468-472`).
   - The offline sample (`ui --demo`) answers `{universe, count: 0, pending: 0, loading: false, rows: [], as_of: null, source: "", tv: {state: "off", until: null}, error: "The screener needs live market data, which the offline sample does not use."}` with no `total`, `generated_at` or `filters_note` (`ui.py:857-864`): a missing key is "Not available" or nothing, never an error.
3. A row (`screener.py:254-296`): `symbol, name, industry, price, chg_1d, ret_1w, ret_1m, ret_6m, ret_1y, ret_12_1, volume, rel_volume, market_cap_cr, pe, div_yield, pct_from_high, above_200, rsi, atr_pct, avg_turnover_cr, mom_score, mom_eligible, band, held, deal, deal_who, as_of, ready, spark, error`; `code` when the list gave one; `currency`, `pence_assumed` for other markets; `filter_flags`, `filter_block`, `filter_note` when the buy filters are known (India); `tv_summary, tv_summary_label, tv_sector, tv_industry, tv_eps_growth` when TradingView answered. `mom_score` is rounded to 2 places by the engine, null when the stock is not scored; `error` is the stock's price-read failure (`"<ExceptionName>: <text>"`) or null; `ready` is true when both price and company figures are in.
4. Units (`screener.py:12-14`, `compute_metrics` 60-94, `fundamentals_fields` 97-108): **percent numbers** (1.5 means 1.5%): `chg_1d, ret_1w, ret_1m, ret_6m, ret_1y, ret_12_1, pct_from_high, div_yield, atr_pct, tv_eps_growth`. Rupees (or the market's own currency, `market.symbol`): `price`, `spark[]` (the last 60 closes, oldest first). Rupees crore: `market_cap_cr`, `avg_turnover_cr` (a day). Plain: `volume` (shares), `rel_volume` (times), `pe`, `rsi` (0 to 100), `mom_score`. Words: `band` (e.g. "5%", "no band", null), `filter_flags`. Days: `as_of`.
5. Market-only columns: `band`, `filter_flags`, `filter_block`, `held`, `deal`, `market_cap_cr`, `avg_turnover_cr` are India only (`screener.js` `INDIA_ONLY`); other markets have none of them (`screener_markets.py:11-13`).
6. Background: every read may start or continue the list's fill (`snapshot`, `screener.py:182-208`); figures are refreshed after 30 minutes, company figures after a day, a failed stock after 5 minutes (`screener.py:35-40`); nothing is saved by the page. Saved on the server's disk by the engine: the company-figures cache `state/cache/fundamentals/<SYM>.json` (`fundamentals.py:78`, `170`), the other markets' caches under `state/cache/screener_<us|uk|jp>/` (`screener_markets.py:248-253`), the TradingView back-off `state/tradingview_backoff.json` (`tvscreener.py` `BACKOFF_FILE`). Price history is held in memory (`research_prices`, `ui.py:516-522`). Restarting the dashboard empties the tables.

**Shell facts.** `Api.get(path)` accepts `/api/screener?universe=NIFTY50` today (`api-client.js:16`, `BAD` at line 17). `IDEV.DetailDrawer.open({title, html, className, onClose})` carries the shell's Stop (`detail-drawer.js:1-9`). `IDEV.Sparkline.html({points, label})` draws only finite values, no figures (`sparkline.js:1-2`). `IDEV.DataTable` sorts and filters without touching the caller's rows and writes "Not available" for missing values (`data-table.js:1-2`). The header already shows "NSE open" or "NSE closed" from `freshness.market_open` (`app.js:296-303`). `IDEV.Address.parse/build/replace` (`state/address.js`). The research page opens its stock drawer from `#research?stock=SYM` (`research-stock.js:302`).

## Every old control and field, and where it goes

Nothing is dropped silently. "Left out" rows are D4.

| Today (`screener.html` / `screener.js`) | New place |
|---|---|
| Header brand, Portfolio / Replay / Screener links, `btn-palette` Search, `lastcheck`, `btn-settings` gear, Ask bar and voice | Shell side navigation and header (search, Ask and voice are later stages; settings stage 9) |
| `data-market` India / US / UK / Japan tabs with their exchanges | `sc-head` market buttons (`button[data-market]`, `aria-pressed`) |
| `sc-mstatus` NSE open / closed (browser clock) | Left out (D4): the header's engine status; other markets: `market.note` and "Open now" / "Closed now (<local> <city>, <ist> IST)" from `market` |
| `sc-universe` list picker | `sc-head` select (`select[data-field="universe"]`), the lists of the chosen market; big lists need a press (D2) |
| `sc-title`, `sc-count` "N of M stocks match" | `sc-head` title and count (a row count, allowed) |
| Presets: All, Momentum leaders, Near 52-week high, Oversold above 200-day, High dividend, Unusual volume, Followed investors' buys (switches to `DEALS`), Exclude flagged; counts on each; the preset note | `sc-presets`, same seven with today's filters and sorts (`screener.js` lines 149-164), counts only once the list has fully loaded, the notes as today except Momentum leaders (D8) |
| Saved views (`sc-save`, `sc-savename`, `sc-saveok`, Delete) kept in browser storage | Left out (D6): the view is in the address |
| `sc-q` search by name or ticker | `sc-filters` search box (`input[data-field="q"]`), kept in the address |
| `sc-addbtn` + Add filter popover (`af-col`, `af-ops`, `af-val`, `af-val2`, `af-bool`, `af-cancel`, Add filter), the invalid-value toast | `sc-filters` "Add filter" row: column, comparison, value(s), Add; inline message "Enter a number (or text) for this filter", no `<form>` |
| Filter chips with ×, `sc-clear` Clear all | `sc-filters` chips (`button[data-remove="<i>"]`), Clear all |
| `data-density`, `sc-sortbar`, `sc-sortkey`, `sc-sortdir`, phone cards, the filter sheet | Left out (D4) |
| `sc-allcols` All columns / Fewer columns | `sc-table` toggle (`button[data-action="columns"]`, `aria-pressed`), kept in the address (`c=all`) |
| Column headings sort, a second press flips | `sc-table` headings (DataTable sort), kept in the address |
| Table: Stock (+ Held, Bought badges, name · industry), 30-day sparkline, the default and all columns, "n/a" | `sc-table`, the same columns but Summary (TV); badges as words "Held", "Bought by a followed investor"; `IDEV.Sparkline` of the last 30 closes of `spark`; "Not available"; a failed stock "Could not be read" |
| `sc-export`, `sc-export2` Export CSV | `sc-table` "Export CSV" (D7) |
| `sc-fresh` source · latest price bar · updated | `sc-table` freshness line (D4) |
| `sc-status` loading progress, `sc-notes` (pending count, list error, filters note, TradingView paused or refused) | `sc-head` progress line ("<pending> of <total> stocks still being fetched; the table fills in as they arrive.", the engine's `error`, `filters_note`, the TradingView line) |
| `sc-presetnote`, `sc-market` (other markets' note, open or closed, pence note, benchmark) | `sc-presets` note; `sc-head` market line from `market` |
| Footer "Click a row for details… This page is read-only: nothing here places an order." | `sc-table` footnote: "Returns include dividends. A figure Yahoo has not given shows Not available and never matches a filter. This page only reads market data: nothing here places an order." |
| Drawer (`sc-drawer`, `data-dr` prev / next / close, "i of N", price and today's change, 60-day chart with low and high, returns, the stats, the followed-investor line, Open in Look up) | `IDEV.DetailDrawer` (Task 5): prev / next / close, the engine's figures, the sparkline without low and high (D4), the followed-investor line, "Open stock page" (D5) |
| Enter or Space on a row, Escape order, focus trap | DataTable row activation and the drawer's own keys |
| `toast` | `IDEV.Toast` (server words only for a `{status, message}` failure) |
| `load` poll every 3 s while pending, 15 s hidden, 10 s after a failure | Task 4 poller: 3 s while the shown list is loading, stopped while hidden; a failed read keeps the last rows with "Could not refresh at <time>. Try again." and a Retry (no automatic retry) |
| TradingView switch (`f-tv` in Settings) | Not here: Settings (stage 9); the page states the engine's `tv.state` in words |

## Review Focus

1. **The page sends nothing.** No file of the page names a POST helper; the only route is `GET /api/screener`; the real handler with trip-wires proves every read reaches only `App.screener_data`. Task 1.
2. **Figures.** Every figure shown is an engine field in its own unit; percent numbers never pass through `Format.pct`; no low, high, direction colour or score is made in the browser; "Not available" for null; no "NaN". Tasks 2 to 5.
3. **Loading honestly.** While `pending > 0` or `loading` the momentum score, its preset and the preset counts say they are waiting; a dead list says the engine's words; a stale `as_of` is said; a failed stock says so. Tasks 3, 4.
4. **Nothing reads like advice to buy.** No Summary (TV); no buy, sell, order, practice or watch control; the only way on is the stock page. Tasks 3, 5, 6.
5. **Polling.** Only the shown list is read; a newer list or `leave()` wins; nothing is read while the tab is hidden; a failed read is never retried by itself; big lists load on a press. Task 4.
6. **Hostile text** (markup in a company name, an industry, an investor name, a filter flag, an error, the address): shown as text, dropped from the address. Every task with a fixture.

---

### Task 1: The screener service, the read-only scan rules, and the engine-boundary safety tests

**Files:**
- Create: `trading_agent/ui/next/services/screener-service.js`, `tests/test_next_screener_safety.py`, `tests/next_screener_harness.js`, `tests/test_next_screener.py`
- Modify: `trading_agent/ui/next/index.html` (script after `replay-service.js`), `tests/test_next_shell.py`, `tests/next_shell_harness.js` (rules, mutation cases, script order), `tests/test_next_date_independence.py` (harness list, if it is a list)

**Interfaces:**
- `IDEV.ScreenerService` (`create(Api)` for tests; the default uses `IDEV.Api`): `UNIVERSES` (frozen, the eleven keys in today's order, `screener.js` `UNIVERSES`), `MARKETS` (frozen `[{id: "IN", label: "India", exchange: "NSE · BSE", lists: [...]}, {id: "US", …}, {id: "UK", …}, {id: "JP", …}]` as `screener.js` `MARKET_TABS`), `read(key) -> Promise<answer>`: refuses with `{status: 0, message: "That is not a list the Screener knows."}` and sends nothing unless `key` is exactly one of `UNIVERSES`; else `Api.get("/api/screener?universe=" + key)` with a 30-second limit (`Api.create({timeoutMs: 30000})`, as `research-service.js` does for the scorecard: the first read of a dynamic list may fetch the deals inside the request). No other method. Nothing is cached or retried.
- The scans (both languages): `/api/screener` may appear only in `services/screener-service.js` (comments of the Api client and of the scans excepted); in `screener-service.js` the only call is `Api.get("/api/screener?universe=" + ` and the file contains none of `post(`, `replayPost`, `replayGet`, `fetch`; no file `pages/screener*.js` contains `post(`, `replayPost`, `replayGet`, `Api.`, `fetch`, `/api/`, `localStorage`, `sessionStorage`, `document.cookie` or `<form`. Every existing rule stays (`POST_PATHS`, `REPLAY_ACTIONS`, `BANNED`, `BANNED_ORDER`, `BANNED_SCREEN`, `BANNED_JOIN`, the `post` rule, `NETWORK`, no `<form>`).

- [ ] **Step 1: Write the failing safety tests** in `tests/test_next_screener_safety.py` (a `ScreenerService` with the fakes of `tests/test_screener.py` (`FakePrices`, `FakeFunds`, `make_service`) over invented symbols, put on `app._screener` and on `app._screener_foreign["SP500_US"]` (`meta=lambda k: market_info(k, now=NOW)`), `app._deals` an invented followed-investor buy with `app._deals_at = time.time()`; the real handler on `ThreadingHTTPServer` at 127.0.0.1 as `tests/test_next_replay_safety.py`'s `Rig`; `FORBIDDEN_APP_METHODS` imported from `tests/test_next_replay_safety.py`, not copied):
  - `test_the_screener_route_has_no_post_and_reads_only_screener_data`: `POST /api/screener` and `/demo/api/screener` answer 404; `GET /api/screener?universe=<K>` for each of the eleven keys (and `/demo/api/screener?universe=NIFTY50`) is answered 200 by a spy on `App.screener_data` and by nothing else.
  - `test_every_screener_read_reaches_nothing_that_trades`: with `_forbid(monkeypatch)` (the stage 8a helper, plus `runner.read_groww_portfolio`, `killswitch.release`, `agent.make_client`, `anthropic.Anthropic.__init__`), every list read until `pending == 0`; snapshot of the bytes of `.env`, the approvals file, the practice account file, `groww_holdings.json` before and after: byte-identical; no new file outside `state/cache/`.
  - `test_screener_reads_are_answered_while_trading_is_stopped`: with `state/HALT` written, every list still answers 200 with rows (pins D3's fact); no trip-wire fires.
  - `test_the_screener_never_calls_claude`: `anthropic.Anthropic.__init__` counted: zero after every read.
- [ ] **Step 2: Write the failing harness checks** in `tests/next_screener_harness.js` (the `check`, `rig` and `fakeFetch` helpers of `tests/next_replay_harness.js`):

```js
check("screener service: one exact read, the list checked before any request", async () => {
  const f = fakeFetch(), S = ScreenerService.create(Api.create({fetch: f}));
  await S.read("NIFTY50");
  for (const k of ["nifty50", "NIFTY50 ", "SENSEX", "NIFTY50&x=1", "../state", "", null, "HOLDINGS/x"])
    await assert.rejects(() => S.read(k), (e) => e.status === 0);
  assert.deepStrictEqual(f.calls.map((c) => [c.init.method, c.path]), [["GET", "/api/screener?universe=NIFTY50"]]);
});
check("the screener service has no sending method", () => {
  assert.deepStrictEqual(Object.keys(ScreenerService.create(Api)).sort(), ["MARKETS", "UNIVERSES", "read"]);
});
```

- [ ] **Step 3: Extend both scans** with the rules above. New mutation cases (each must fail the scan in both languages): `Api.post("/api/screener"` in `screener-service.js`; `"/api/screener"` in `pages/screener.js`; `IDEV.Api.get(` in `pages/screener-table.js`; `replayPost(` in a screener page file; `localStorage` in `pages/screener-model.js`; `"/api/" + "screener"` (the pieces rule). Cases that must pass: `/api/screener` in a comment of `api-client.js`; `/api/screener?universe=` in `screener-service.js`.
- [ ] **Step 4: Run and see it fail.** Run: `python -m pytest tests/test_next_screener_safety.py tests/test_next_screener.py tests/test_next_shell.py -q`. Expected: FAIL (no service; the new mutation cases pass the old scan). The engine-side assertions may pass before the client exists; the harness checks must fail.
- [ ] **Step 5: Implement** the service, its script tag and its place in the script-order lists; `tests/test_next_screener.py` runs the harness in both zones (`assert out["n"] >= 2` for now).
- [ ] **Step 6: Run the task checks.** Expected: pass.
- [ ] **Step 7: Commit.** `git commit -m "next: the Screener's read-only service, scan rules that keep its files from sending anything, and tests that a screener read reaches only the screener on the real handler"`

### Task 2: Fixtures from the real engine, and the pure screener model

**Files:**
- Create: `tests/next_screener_answers.py`, `tests/fixtures/next/screener.json`, `trading_agent/ui/next/pages/screener-model.js`
- Modify: `trading_agent/ui/next/index.html`, `tests/next_screener_harness.js`, `tests/test_next_screener.py`, `tests/test_next_pages.py` (invented-names list), `tests/next_shell_harness.js` (script order), `tests/fixtures/next/README.md`

**Interfaces:**
- `tests/next_screener_answers.py`: `NOW = datetime(2026, 12, 15, 10, 30, tzinfo=IST)`; `build(root) -> dict`. It builds `App(settings, dotenv=None)` with `settings.market = "in"`, `settings.state_dir = root`, `settings.investors = ["Sample Investor One"]`, `app.clock = lambda: NOW` (so `deal_buyers`' day is fixed, `ui.py:868-869`), seeded `groww_holdings.json` and the practice account file with invented holdings (`SAMPLE-A`, `SAMPLE-C`), `app._deals` one invented buy of `SAMPLE-C` by "Sample Investor One" three days before `NOW` and `app._deals_at = time.time()`; `app._screener` a real `ScreenerService` over fakes (prices: bars dated so the last bar is `2026-12-14`; one stock's `history` waits on a `threading.Event` the builder sets; `SAMPLE-X` raises `LookupError`; fundamentals: one stock with no P/E; `load_universe`: `NIFTY100` raises `ConnectionError("NSE did not answer (sample)")`), `bands=` a fake book (one "5%"), `filters=` a fake book whose `check` flags one stock "ASM Stage 1" and whose `note` is the engine's wording, `tv=` a fake with `status()` and `fetch()` built with the real `tvscreener.summary_label` (so the Summary words exist in the fixture and the page is proven to leave them out), `pace=0`, `sleep=lambda s: None`, `clock=` a fixed epoch; `app._screener_foreign[...]` likewise with `meta=lambda k: market_info(k, now=NOW)` and one dead list. `trading_agent.screener.datetime` is patched to a subclass whose `now()` returns `NOW` (`_payload` stamps `generated_at`, `screener.py:228`). Every answer is taken through `App.screener_data(key)` (the real path, so shapes and words are the engine's); the 400 through the real handler; fills are waited on with `ScreenerService.wait()`, never by sleeping.
- Fixture keys in `screener.json` (`__error` marks a failed read as in stage 6): `first` (list not here yet: `loading` true, `pending` 1, no rows), `pending` (four rows priced, one held on the event, `SAMPLE-X` failed, company figures part-filled: `pending > 0`, `mom_score` set on the loaded rows), `complete` (the same list after the event is set and the fill waited: every `mom_score` different from `pending`'s, which pins D4), `stale` (the same list with the fake bars ending `2025-09-26`), `dead` (`NIFTY100`: `error` "ConnectionError: NSE did not answer (sample)", `loading` false), `holdings`, `holdings_empty` (no saved holdings), `deals`, `us` (with `market`), `uk_dead`, `tv_backoff` (`tv.state` "backoff" with `until`), `tv_refused` (`refused_server`), `tv_off` (no `tv_*` fields), `sample` (the offline sample's answer, built by `ui.sample_app`), `bad` (`__error` 400 with the engine's words), `failed` (`__error` 500). One company name, one industry and the investor name in `deals` carry `<img src=x onerror=alert(1)>`.
- `IDEV.ScreenerModel` (pure, no DOM):
  - `COLUMNS` (frozen): today's `COLS` (`screener.js` lines 13-44) without `tv_summary_label`, each `{key, label, short, type: "stock"|"text"|"num"|"pct"|"bool", dec, tone, tip, def, india, tv}`; `mom_score` labelled "Momentum score in this list", `mom_eligible` "Passes the factor screen's rules".
  - `pctPoints(v, {signed, dec}) -> string`: `1.5` → "+1.50%" (signed) or "1.50%"; null, non-finite or out of range → "Not available"; the minus sign is `Format`'s.
  - `cell(col, row, market) -> {text, tone}`: by type; `price` with the market's currency symbol and decimals (`market.symbol`, `market.dec`; India "₹", 2); `market_cap_cr` "₹1,50,000 cr" through `Format.number`; booleans "Yes" / "No"; tone from the sign of a `tone` column only (the sign of the engine's own figure, not a comparison of two prices).
  - `head(answer, now) -> {state, title, count, progress, notes: [string], warning: string|null, fresh}`: `state` one of `loading`, `ready`, `failed`, `empty`, `sample`; `progress` "<pending> of <total> stocks still being fetched; the table fills in as they arrive." or "Loading the stock list…" or null; `notes` the engine's `error` (when rows exist), `filters_note` (first letter upper-cased, full stop), the TradingView line ("TradingView columns are off. They are switched on in Settings." / "TradingView columns paused until <Format.ist(until)> (TradingView said no or did not answer)." / "TradingView columns are never used on the server."); `fresh` "<source>; prices up to <Format.day(as_of)>; updated <Format.ist(generated_at, now)>" with "Not available" parts when missing; `warning` the old-prices sentence (D4) when `as_of` is more than 4 calendar days before the day of `generated_at` in IST.
  - `complete(answer) -> boolean`: `pending === 0 && loading === false && !error` (exact `=== 0`; a missing `pending` is not complete).
  - `rows(answer, view) -> {rows, matched, total}`: filters and search (today's `passes` and `matchesQuery`, `screener.js` lines 86-108: a missing value never passes), then sort (today's `sortRows`, missing last); while not `complete`, `mom_score` and `mom_eligible` read "Not available until the whole list has loaded" and a filter or sort on them is held (the rows are shown unsorted by them and the line says so).
  - `presets(answer, market) -> Array<{id, label, note, count: number|null, list?}>`: today's seven (`screener.js` lines 149-164), the two India-only ones absent on other markets; `count` null while not `complete` or when the preset switches list; Momentum leaders' note as D8.
  - `view` from and to the address: `fromAddress(params) -> view` and `toAddress(view) -> params` (D6), every part checked against `COLUMNS`, the operators of its type and `ScreenerService.UNIVERSES`; markup or an unknown key is dropped.
  - `needsPress(key, answer) -> boolean` (D2): true for the big lists until an answer with rows or an error has been read for that list on this page.
  - `csv(view, answer, now) -> {name, text}` (D7).
  - `drawer(row, answer, rows, index) -> {title, position: "i of N", price, change, figures: Array<{label, value}>, deal: string|null, asOf, error: string|null, spark: Array<number>, link: string|null, linkNote: string|null}` (Task 5 uses it).

- [ ] **Step 1: Write the builder and the failing fixture tests** in `tests/test_next_screener.py`: `test_screener_fixture_is_what_the_engine_builds(tmp_path)` (rebuild and `assert_same`); `test_screener_shapes_are_the_engines` (the answer keys equal `_payload`'s; a row's keys equal `_rows`' for India and for `us`); `test_the_score_changes_while_the_list_loads` (`pending` and `complete` give different `mom_score` for the same stock: the fact D4 rests on); `test_the_builder_never_builds_a_groww_broker_or_reads_the_network(tmp_path, monkeypatch)` (socket `connect` refused, `GrowwBroker.__init__` refused, `requests.Session.request` refused, no `groww` text in the builder); the builder holds no `time.sleep`; add `screener.json` to `test_every_fixture_holds_only_invented_names_and_no_outside_address`.
- [ ] **Step 2: Write the failing harness checks:**

```js
check("percent numbers are not fractions", () => {
  const r = fx().complete.rows.find((x) => x.symbol === "SAMPLE-A");
  assert.strictEqual(ScreenerModel.pctPoints(r.ret_1y, {signed: true}), (r.ret_1y > 0 ? "+" : "") + r.ret_1y.toFixed(2) + "%");
  assert.strictEqual(ScreenerModel.pctPoints(null), "Not available");
});
check("the momentum score waits for the whole list", () => {
  const m = ScreenerModel.rows(fx().pending, {});
  assert.ok(m.rows.every((r) => r.cells.mom_score.text === "Not available until the whole list has loaded"));
  assert.ok(ScreenerModel.presets(fx().pending, "IN").every((p) => p.count === null));
});
check("no Summary (TV) anywhere, even when the engine sent it", () => {
  assert.ok(!ScreenerModel.COLUMNS.some((c) => c.key === "tv_summary_label" || c.key === "tv_summary"));
  assert.ok(!JSON.stringify(ScreenerModel.csv({}, fx().complete, NOW).text).match(/Strong buy|\bBuy\b|\bSell\b/));
});
check("old prices are said", () => { assert.match(ScreenerModel.head(fx().stale, NOW).warning, /more than a few days old/); });
```

  Also: `failed`, `bad`, `dead`, `sample` and `holdings_empty` give their own states and the engine's words; a missing `total` or `generated_at` reads "Not available"; `fresh` names IST; markup in a name, industry and investor survives as text in every view model (escaped only when drawn); the address round-trips a view and drops `f=pe.gt.<b>x</b>`, a fifth filter, `u=SENSEX` and `s=unknown.asc`; India-only columns, filters and presets are absent for `us`; `needsPress("NIFTY500", null)` true, `needsPress("NIFTY50", null)` false; no output holds "NaN", "undefined", "null" or "n/a".
- [ ] **Step 3: Run and see it fail,** then implement `screener-model.js`, its tag and the README entry.
- [ ] **Step 4: Run the task checks.** Expected: pass.
- [ ] **Step 5: Commit.** `git commit -m "next: Screener fixtures built by the real screener with fakes, and its pure model: percent numbers, honest loading, no TradingView buy or sell words, the view in the address"`

### Task 3: The page: markets, lists, presets, filters and the table

**Files:**
- Create: `trading_agent/ui/next/pages/screener.js`, `trading_agent/ui/next/pages/screener-table.js`, `trading_agent/ui/next/styles/screener.css`
- Modify: `trading_agent/ui/next/index.html`, `tests/next_screener_harness.js`, `tests/test_next_screener.py`, `tests/test_next_pages.py`, `tests/next_shell_harness.js`

**Interfaces:**
- `IDEV.ScreenerPage.create(deps: {Screener, Model, Loader, Address, Drawer, Toast, App, doc, win, history, now, setTimeout, clearTimeout, setInterval, clearInterval, hidden}) -> {render(el), leave()}` registered as `screener`, replacing the stage 1 empty destination. Sections in order: `sc-head` (market buttons, list select, the Load button for a big list, title and count, progress line, notes, the old-prices warning, the D3 stopped line, the other market's line), `sc-presets`, `sc-filters` (search, Add filter row, chips, Clear all), `sc-table` (the table, All columns, Export CSV, the freshness line, the footnote).
- The view (`screener.js`) owns the one read: `read(key)` through a `Loader` with a generation number; `screener-table.js` draws from the view model and gets a frozen `ctx` of reads-only data and `ctx.change(viewPatch)` (a filter, a sort, a preset, columns, a list, a market), which the view checks with `Model.fromAddress(Model.toAddress(...))`, writes to the address with `Address.replace`, and redraws. No section holds the service.
- Rows draw with `IDEV.DataTable` (sticky Stock column, the scroll cue, sort by heading, the row activates with Enter or Space or a click, `data-symbol`). Badges as text chips: "Held", "Bought by a followed investor"; a failed stock "Could not be read". The 30-day sparkline is `IDEV.Sparkline.html({points: spark.slice(-30), label: "Last 30 closing prices of <symbol>"})`.
- While the read is in flight or the shown list is loading: the list select, market buttons and Load button stay usable (choosing another list cancels the old read: a newer read wins); Export CSV is disabled with `aria-disabled="true"` and the visible disabled style.

- [ ] **Step 1: Write the failing page checks** (fake root, fake service from the fixtures, fake timers): the page draws `complete`; the count reads "6 of 6 stocks match"; a preset sets its filters and sort and writes `p=` to the address; Followed investors' buys switches to `DEALS`; Add filter with "abc" for a number column shows "Enter a number (or text) for this filter" and adds nothing; chips remove; Clear all; search; All columns; a heading sorts and a second press flips; `pending` shows the progress line and "Not available until the whole list has loaded"; `dead` shows the engine's words; `stale` shows the warning; `us` hides the India-only columns and presets and shows the market line; `holdings_empty` says "No stocks in this list."; `sample` shows the engine's sentence; the `failed` read shows "Could not load this. Try again." with `button[data-retry="sc-table"]`, and Retry makes exactly one read; `state_halted` (the shared state with HALT, from the `state_halted` key of `tests/fixtures/next/replay-trial.json`) shows the stopped line and every control stays on; markup is escaped in every section; no `<form>`, no storage; no button or link text matching `/\b(buy|sell|order|trade|invest|watch|practice)\b/i` (the words inside "Followed investors' buys" and "Bought by a followed investor" are allowed only as the exact preset and badge text).
- [ ] **Step 2: Run and see it fail,** then implement `screener.js`, `screener-table.js`, `screener.css` from tokens only (dense: 12 px panel padding, 32 px rows, tabular figures, the Stock column sticky), their tags.
- [ ] **Step 3: Run the task checks.** Expected: pass.
- [ ] **Step 4: Commit.** `git commit -m "next: the Screener in the new shell: markets, lists, presets, filters and the table, in the engine's figures, with honest loading and the view kept in the address"`

### Task 4: Reading while the list fills: the poller, big lists on a press, failures

**Files:**
- Modify: `trading_agent/ui/next/pages/screener.js`, `tests/next_screener_harness.js`, `tests/test_next_screener.py`

**Interfaces:**
- Polling uses `IDEV.App.makePoller({tick, every: 3000, setInterval, clearInterval})` and `IDEV.App.makeVisibility({hidden, refresh, start, stop})`: it runs only while the shown list's last answer is not `complete` and has no `error`; one read at a time (a tick while a read is in flight does nothing); stopped by `leave()`, by choosing another list or market, and while the tab is hidden (coming back reads once at once and restarts it). A failed read stops the poller, keeps the last rows on screen with "Could not refresh at <Format.ist(at, now)>. The figures are from the read before." and a Retry button; nothing is read again until Retry is pressed (no automatic retry, unlike today's 10 seconds). A read that answers for a list other than the one now shown (`answer.universe !== key`) is dropped.
- Big lists (D2): choosing one draws the Load button and reads nothing; one press sends exactly one read and disables the button (`disabled`, visible) until that read answers; a second press while it is in flight sends nothing.

- [ ] **Step 1: Write the failing checks:**

```js
check("only the shown list is read, every 3 seconds, and only while it fills", async () => {
  const p = page({answers: [fx().pending, fx().pending, fx().complete]});
  await p.open("#screener?u=NIFTY50"); timers.advance(3000); timers.advance(3000); timers.advance(9000);
  assert.deepStrictEqual(p.reads, ["NIFTY50", "NIFTY50", "NIFTY50"]);
});
check("a big list waits for a press; one press, one read", async () => {
  const p = page({answers: [fx().first]}); await p.open("#screener?u=NIFTY500");
  assert.deepStrictEqual(p.reads, []); await p.click('[data-action="load-list"]'); await p.click('[data-action="load-list"]');
  assert.deepStrictEqual(p.reads, ["NIFTY500"]);
});
check("a failed read is never retried by the page", async () => { /* … failed, advance 60 s, reads unchanged; Retry → one read … */ });
check("leaving, another list, or a hidden tab stops the reads", async () => { /* … */ });
```

  Also: a late answer for the old list after choosing another draws nothing; `dead` stops the poller and says the engine's words with a Retry; coming back from hidden reads once.
- [ ] **Step 2: Run and see it fail,** then implement.
- [ ] **Step 3: Run the task checks.** Expected: pass.
- [ ] **Step 4: Commit.** `git commit -m "next: the Screener reads only the list on screen while it fills, loads big lists on a press, and never retries a failed read by itself"`

### Task 5: The stock details drawer, the way on to the stock page, and CSV

**Files:**
- Create: `trading_agent/ui/next/pages/screener-drawer.js`
- Modify: `trading_agent/ui/next/pages/screener.js`, `trading_agent/ui/next/pages/screener-model.js` (the `drawer` and `csv` parts if not done), `trading_agent/ui/next/index.html`, `trading_agent/ui/next/styles/screener.css`, `tests/next_screener_harness.js`, `tests/test_next_screener.py`, `tests/next_shell_harness.js`

**Interfaces:**
- Activating a row opens `IDEV.DetailDrawer.open({title: symbol, html, className: "sc-drawer", onClose})` with `ScreenerModel.drawer(...)`: "i of N" in the filtered and sorted order, previous and next (`button[data-step="-1"|"1"]`, off at the ends), price with the market's currency and today's change (`chg_1d`), the sparkline of `spark` labelled "Last 60 closing prices", "Prices up to <Format.day(row.as_of)>", the returns (1W, 1M, 6M, 1Y, 12-1) and figures (market cap and band for India only, P/E, dividend yield, volume, relative volume, from 52-week high, RSI, ATR, above 200-day, momentum score in this list (or the waiting words), passes the factor screen's rules, buy filters and their `filter_note`), the followed-investor line "Bought in a disclosed deal in the last 30 days by <deal_who joined>. A disclosed deal is an input to research, not a recommendation." (spec "Rules for every laptop screen"), the engine's `error` when set, then the one way on (D5). The drawer keeps the selected stock in the address (`sel=`) with `Address.replace`, and closing removes it only while the address still names that stock.
- Export CSV: `Model.csv(view, answer, now)`; a `Blob` and a temporary `<a download>` clicked once and removed; nothing is sent.

- [ ] **Step 1: Write the failing checks:** the drawer's figures are the row's fields through `cell` (for SAMPLE-A every value equals `Model.cell(col, row)`); no "low", "high" or a figure absent from the row appears in the drawer text; the sparkline is drawn from `spark` and has no tone class; "Open stock page" is `#research?stock=SAMPLE-A` for India and absent for `us` with "The stock page covers NSE stocks only."; a symbol that fails `ResearchService.validSymbol` gets no link; previous and next walk the filtered order and stop at the ends; Escape closes and focus returns to the row; the drawer holds the shell's Stop; the drawer holds no button or link with buy, sell, order, practice or watch; the CSV's first line names the list, the source and IST, its rows are the shown rows in the shown order with the engine's numbers, a name starting "=" gets the apostrophe, no Summary words; Export is off while loading.
- [ ] **Step 2: Run and see it fail,** then implement.
- [ ] **Step 3: Run the task checks.** Expected: pass.
- [ ] **Step 4: Commit.** `git commit -m "next: the Screener's stock details in the shell's drawer with the engine's figures, the way on to the stock page in AI research, and CSV of the rows shown"`

### Task 6: The browser check, the pictures, the README, the full suite and the roadmap

**Files:**
- Modify: `tools/next_check.js`, `tests/test_next_shots_guard.py`, `docs/superpowers/plans/2026-12-14-rebuild-roadmap.md` (row 8b)
- Create: `docs/design/rebuild/stage8b/README.md`, `tests/test_next_stage8b_folder.py`

**Interfaces:**
- `node tools/next_check.js [--shots] --stage8b`, built like `--stage8`: `OUT8B = docs/design/rebuild/stage8b`, `STAGE8B_FILES = /^screener-[^/\\]*\.jpg$/`, `STAGE8B_SHOTS` for a scratch folder outside the repository, `shotsPlan` refusing every other stage's folder (stage 1, 5, 6, 7, 8) for `--stage8b` and refusing `stage8b` for every other flag; two stage flags at once are refused. `/api/state`, `/api/approvals`, `/api/freshness`, `/api/search` (not called) and every `/api/screener` read are answered from the fixtures through `page.route`. **Any POST, PUT or DELETE fails the run**, as does a GET without a fixture and any request to another origin. The Stop button is never pressed.

- [ ] **Step 1: Extend the check.** States: `complete` (Nifty 50), `pending` (the progress line, the waiting momentum score), `big-list` (Nifty 500 with the Load button, no read made), `dead`, `stale`, `failed-refresh` (rows kept, "Could not refresh", Retry), `holdings`, `deals` (Bought badge, the followed-investor line), `us`, `uk-dead`, `filters` (a preset plus two filters and a search from the address), `all-columns` (TradingView sector, industry, EPS growth; no Summary), `drawer`, `drawer-us`, `stopped` (header STOPPED and the stopped line), `sample`, `hostile`. Widths: `complete` at 1440, 1024 and 768; the rest at 1440. Fail the run on: a section still "Loading…" after 5 seconds; "NaN", "undefined", "null", "n/a" or "Paper trading only" in the page text; "Strong buy", "Strong sell" or a cell reading exactly "Buy" or "Sell"; any control whose text matches `/\b(buy|sell|order|trade|practice|watch)\b/i` other than the exact preset "Followed investors' buys"; a link to anything but `#research?stock=` or a shell destination; sideways page scroll; a table wider than its box without the scroll cue; anything in browser storage; a `<form>`; the mode badge missing; every existing check (contrast at least 4.5:1, focus outlines, 44 px targets, duplicate ids). Request-log assertions: `big-list` makes no `/api/screener` read until the press and exactly one after; `pending` makes one read every 3 seconds and none after `complete`; `failed-refresh` makes no second read without Retry; `dead` makes no read after the error; leaving to another page makes none; on every state zero non-GET requests. Flows: choose a preset, add a filter, remove it, sort, open a row's drawer, next, Escape (focus back on the row), "Open stock page" lands on `#research?stock=SAMPLE-A` with no request but the research page's own GETs; Export CSV downloads a file whose first line names the list.
- [ ] **Step 2: Run it.** Run: `node tools/next_check.js --stage8b`, then `node tools/next_check.js --stage8b --shots`. Expected: exit 0 and 19 JPEG files (quality 32) in `docs/design/rebuild/stage8b/` (the 17 states, `complete` at three widths), together under 6 MB. The plain run and `--stage5`, `--stage6`, `--stage7`, `--stage8` still pass and write nothing.
- [ ] **Step 3: Guard the folder.** `tests/test_next_stage8b_folder.py` (as `tests/test_next_stage8_folder.py`): exactly the expected `screener-<state>-<width>.jpg` and `README.md`, real JPEGs, under 6 MB; the README names every picture and the Known limits phrases ("real prices", "stage 10", "no overall limit", "restart", "TradingView", "address"). `tests/test_next_shots_guard.py`: a stage 8b run leaves the other stages' folders byte-identical, clears only `screener-*.jpg`, and every pair of stage flags in the plan table includes `--stage8b` (into stage 8, stage 8 into stage 8b, `../stage8`, the repository root, a new folder in the repository).
- [ ] **Step 4: Write `docs/design/rebuild/stage8b/README.md`** in the stage 8 README's form: how the pictures are made (the offline sample dashboard serving the page files only, every answer from `screener.json` built by the real `ScreenerService` and `App.screener_data` with fakes by `tests/next_screener_answers.py`, the clock fixed at 15 Dec 2026, 10:30 IST, invented names only), a table of states and widths, what the check asserts, and **Known limits**: nothing was run against real prices, real lists or TradingView; opening a list starts a server download that goes on after you leave the list or the page, and there is **no overall limit across lists** at the server (D2; only per list); the old `/screener` page stays until **stage 10**, shares the same server tables and keeps its saved views in its own browser storage, which the new page cannot read; views are kept in the **address** only (bookmark them; there are no named saved views); the server's tables are in memory and empty after a **restart** (the first read after a restart loads again); the momentum score is relative to the list and waits for the whole list; **TradingView** columns come from an unofficial source, their Summary is left out, and the switch is in Settings (stage 9); other markets' open or closed status knows weekdays only, no holidays; the stock page covers NSE stocks only, so US, UK and Japan rows have no way on; a dead list is asked again only when Retry is pressed; the pictures cannot show a real first load of a big list (minutes) or Yahoo's own delays. Then the calls made: the one route and its eleven lists.
- [ ] **Step 5: Run everything once.** Run: `python -m ruff check . && python -m mypy && timeout 900 python -m pytest -q -n auto --deselect tests/test_ops.py::test_ten_check_errors_give_no_fail_a_raising_tick_gives_one_and_a_clean_tick_gives_ok`, on the tree and on a clean export. Expected: all pass.
- [ ] **Step 6: Update the roadmap.** Row 8b becomes `8b | [Laptop: Screener in the new shell](2026-12-18-rebuild-8b-screener.md) | Built; awaiting the owner's look. Read only: no new sending addresses (owner decision D1, <date>); big lists on a press (D2); browser check --stage8b, 19 pictures in docs/design/rebuild/stage8b/ | Stages 0, 1, 8a | Cloud session`. Commit. `git commit -m "next: browser check and pictures for the Screener in the new shell"`
- [ ] **Step 7: Show the owner** `screener-complete-1440.jpg`, `screener-pending-1440.jpg`, `screener-drawer-1440.jpg` and `screener-stopped-1440.jpg`, and ask whether the Screener looks and behaves as they expect.

## Calls made in this plan (the owner can overrule each)

- **One read with a 30-second limit** (`ScreenerService.read`), because the first read of `HOLDINGS` or `DEALS` may fetch the deals inside the request (`ui.py:869`, `876-890`).
- **Polling every 3 seconds while the shown list fills**, as today; no automatic retry after a failure (today retries after 10 seconds).
- **The 30-day sparkline in the table and the 60-close line in the drawer** are drawn from `spark` as stored, with no colour by direction and no low or high.
- **The old-prices warning** at more than 4 calendar days between `as_of` and the day of `generated_at` (a weekend and a holiday fit inside it).
- **At most 4 filters** in the address.
- **Filters and sorts run in the browser** on the engine's rows (as today; comparing a figure with a typed number is allowed).

## The owner's decisions

Not yet given. The owner answers D1 to D8 before Task 1; until then each is built as recommended. Record the answers here with the date, as the Replay plan does.

## Added from the run of today's page (binding on every task)

The run (trip-wires on Groww, real orders, approvals, settings, the budget, the kill switch and the AI; none fired; only GETs were sent) found these in today's page. The new page must not repeat them:

1. The momentum score, "Passes the factor screen", the Momentum leaders order and every preset count wait until the whole list has loaded: while stocks are still arriving the engine's score is relative to the stocks loaded so far and changes (run: SAMPLE-A 2.61 then 3.10).
2. Whether NSE is open is never worked out in the browser: it comes from the engine (the header), which knows holidays. Today's page said "NSE open" on 25 December.
3. Every time says its zone (IST, from the engine's `generated_at`); the browser's own zone is never used. Today's "updated 04:06" was New York time.
4. The day of the prices is always shown, and old prices are said in words. Today "latest price bar 2025-09-26" was shown plainly on 18 Dec 2026, and it is the newest day of any row; the drawer shows each stock's own day.
5. No buy or sell words from TradingView (or anywhere): the Summary (TV) column is left out of the table, the filters, the drawer and the CSV.
6. A stock whose price could not be read says so ("Could not be read", the engine's words in the drawer), instead of "n/a" everywhere.
7. No figure the browser works out: no low or high of the price line, no colour from the first and last price.
8. No hand-off to an order, a practice order or the old dashboard: the only way on is the stock page in AI research (Ctrl K on today's page offers "Practice buy").
9. The page sends nothing, and a list that has not been asked for is not read: big lists load on one press, one read per press, the button off while it is out, and no read is retried by the page.

## The owner's decisions (2026-12-18)

Asked the four open questions with the recommendations, the owner answered "Do it":

- The TradingView "Strong buy / Buy / Sell / Strong sell" Summary column is left out, on the page and in the CSV.
- No named saved views and no browser storage: the current view lives in the page address and is saved by bookmarking.
- A list of 100 stocks or more loads only on a "Load this list" press that says how many stocks and that the first load
  takes minutes; smaller lists load when chosen.
- A row leads to the details panel and from there only to "Open stock page" in AI research (Indian stocks only); never to
  an order or a practice order.

Everything listed under "What I will do unless you say otherwise" in the hand-over stands: the page sends nothing; it keeps
working while trading is stopped with Stop and the mode badge visible; market status comes from the engine; times in IST;
a warning when prices are more than 4 days old; the engine's reason shown for a stock that failed to load; the momentum
score hidden until the whole list has loaded and labelled "Momentum score in this list"; both the Screener and the Strategy
lab's Factor screen are kept and the Screener points to the Strategy lab; the CSV keeps the engine's figures only.

- 2026-12-18: the followed-investors list and preset are removed from the new Screener; nothing added in their place.
