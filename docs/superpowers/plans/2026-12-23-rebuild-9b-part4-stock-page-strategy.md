# Rebuild Stage 9b, Part 4: the Rest of the Stock Page, US, UK and Japan Stocks, and Two Strategy Lab Leftovers

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: planned 2026-12-23, after Part 3 was built and merged (PR #111). Tasks 1 to 11 are built (2026-12-23) and Task 12 (2026-12-24); see the three "Found while building" lists. The owner has not looked at the pages yet. The calls below (R1 to R12) are mine; the owner can change any of them during the build. The owner has answered the two open decisions: D1, both candles and indicators; D2, yes, on a button press only.

**Goal:** the last of stage 9b's four parts (`2026-12-22-rebuild-9b-practice-side.md`). After it, today's dashboard has nothing in these areas that the new shell lacks, except what "What Part 4 does not do" lists.

| What | Where it lands | Sends |
|---|---|---|
| Performance, cash figures, financials, growth, about, shareholding, technicals, similar stocks, news labels | The stock drawer of AI research (`#research?stock=SYM`) | Nothing (reads the drawer already makes) |
| NSE or BSE switch, and all eight chart ranges | The same drawer | Nothing (reads) |
| Candles, volume and indicators (D1) | The chart of the same drawer | Nothing (the same read) |
| US, UK and Japan stocks, "View only" | A market picker in the look-up and in the header's search; the look-up card; the drawer | Nothing (reads) |
| Monte Carlo fan chart | Strategy lab, "Is it skill or luck?", in the "Resampled ranges" fold | Nothing (the state already read) |
| Export JSON | Strategy lab, Factor screen and Investor deals backtest | Nothing (a file made in the browser) |
| Open in Screener | Strategy lab, Factor screen | Nothing (a link inside the shell) |

**No new sending address.** The six frozen lists in `api-client.js` do not change.

**Architecture, tech stack, task checks, house style:** as Parts 1 to 3. Services are the only files naming engine routes; pure models; pages draw; IIFE modules on `window.IDEV`; no build step; strict CSP; colours only from `styles/tokens.css`; dark theme only; no `new Date()`; nothing kept in the browser; engine text escaped and shown as given; Live markup of existing pages byte-identical unless the plan names the change; no `ui.py` change; no test sets a broker to the Groww name; sample emails only on example.com; no API key anywhere. Merging is only on the owner's "Merge it".

**Sources:** `trading_agent/ui/stockpage.js`, `common.js` and `index.html` (today's page); `trading_agent/stockpage.py`, `markets.py`, `candles.py`, `validation.py` and the look-up, stock, candles, size and order parts of `ui.py`; the new shell's `research-stock.js`, `stock-model.js`, `research-service.js`, `tools-model.js`, `ask-model.js`, `palette.js`, `strategy-*.js`, `screener*.js`, `chart-panel.js`; the audit (`features.md` lines 72, 76, 82, 83, 34, 150; `controls.md` lines 65, 83, 85 to 87, 310 to 319; `safety.md` S45, S58); the spec (destinations table, "Rules for every laptop screen"). Read at master 04c8126. What was run and not only read is marked "(run)".

---

## The roadmap's list, item by item

| Roadmap, "Assigned to stage 9b" | Where |
|---|---|
| Demo banner and its resets, practice portfolio, paper order, waiting orders, "sold by stop-loss" | Built in Part 1 |
| Ask bar and voice | Built in Part 3 |
| Dismiss and Restore | Built in Part 2 |
| Paper buy and look-up hand-offs | Built in Part 2 |
| Financials, shareholding, similar stocks | Part 4, Tasks 5 and 6 |
| Technicals | Part 4, Tasks 5 and 6 (figures); Task 8 (drawn on the chart, D1) |
| NSE/BSE switch | Part 4, Tasks 2 and 7 |
| Foreign look-ups (US, UK, Japan) | Part 4, Tasks 1, 2, 5 and 9 |
| Monte Carlo fan chart | Part 4, Task 10 |
| The loss-limit share under the fan | Left out, because the engine sends counts and not the share: the page would have to work it out (R10) |
| Export JSON | Part 4, Task 11 |
| Open in Screener | Part 4, Task 11 |

## What today's stock page has, and what the new one has (checked 2026-12-23)

Old line numbers are `trading_agent/ui/stockpage.js` unless another file is named.

| Today's page | New shell | Part 4 |
|---|---|---|
| Name, code, last price, 1 day change (159 to 181) | Present (Price) | |
| Price band and buy filter pills in the header | On the look-up card, not in the drawer (the drawer does not call the look-up) | Stays so |
| NSE or BSE switch (546 to 552); a `.BO` code starts on BSE | Missing: `exchange=NSE` is written into the service | Build |
| Momentum word, summary and returns | Look-up card | Stays there |
| Your Groww holding (187 to 199) | Missing | D2 |
| Practice holding | Look-up card, one line | Stays there |
| Agent's checklist and "Insights" (61 to 116, 203) | Missing on purpose since stage 6 | Left out (R11) |
| Performance: day and 52-week range, open, previous close, volume, circuit limits (215 to 225) | Partly: no circuit limits, no range markers | Build |
| Fundamentals (226 to 238) | Present, except the two cash flows, the two market cap to cash ratios, the cash note and how many companies the industry P/E rests on | Build |
| Quarterly and yearly revenue and profit, growth table (239 to 269) | Missing | Build |
| About the company | Missing | Build |
| Shareholding by quarter (315 to 324) | Missing | Build |
| Similar stocks, up to five (325 to 330) | Missing | Build |
| Insider trades, fund deals | Present | |
| Technicals tab (360 to 382) | Missing | Build |
| News with labels, read as the page opens, asked again until labelled (386 to 432) | Present on a press, without labels | Labels, still on a press (R7) |
| NSE announcements; BSE filings on the switch | NSE only | Build BSE |
| Keyword chips on announcements | Missing | Left out (a guess made in the page) |
| Chart ranges 1D, 1W, 1M, 3M, 6M, 1Y, 5Y, All (`common.js` 695 to 1016) | 1M, 6M, 1Y | Build all |
| Candles, volume, averages, Bollinger bands, RSI, MACD | Missing (a line) | D1 |
| "Your cost" and "Stop" lines on the chart | Missing | Left out (R6) |
| Funds and ETFs hide company sections | Not handled | Build |
| US, UK and Japan stocks | Not handled (see the first finding) | Build |
| Position size, Practice buy and sell, Ask about this stock | Present (Parts 2 and 3) | |

## What the engine answers (checked 2026-12-23)

Line numbers are `trading_agent/ui.py` unless another file is named. Every route below is a GET, writes nothing to either account and calls no Claude, except where the table says so.

| Route | Fields asked for | Limits and refusals | Cost and work |
|---|---|---|---|
| `/api/stock` (3448, 1810) | `ticker`, `exchange` | Code `[A-Z0-9&.^=-]{1,25}`, else 400 "ticker required"; exchange not NSE or BSE: 400 "exchange must be NSE or BSE" (run) | Yahoo and NSE. Never a broker, never Claude (`stockpage.py`). Kept 5 minutes, 60 seconds if a part failed |
| `/api/candles` (3426, 1506) | `ticker`, `range`, `exchange` | Same code and exchange rules; 400 with the list of ranges for any other range (run) | Yahoo. No Claude |
| `/api/search` (3399, 1257) | `q`, `market` | `q` cut to 80 characters; `market` US, UK or JP asks Yahoo, anything else is India; 8 rows | Yahoo for foreign, kept 10 minutes |
| `/api/lookup` (3404, 1337, 1390) | `ticker` | 1 to 80 printable characters | An Indian code can use a Groww login; a foreign code reaches no broker |
| `/api/announcements` (3416, 1479) | `ticker`, `exchange` | As the look-up; any exchange but BSE is read as NSE | NSE or BSE. A foreign code: empty, with a sentence |
| `/api/news` (3459, 1238) | `ticker` | As the look-up | Can start paid Claude calls when `NEWS_TAGGER=claude`; free otherwise |
| `/api/size` (2582) | `ticker` | | Can build the Groww connection on the Live address. **Does not refuse a foreign code** |
| `/api/my-portfolio` (3365, 2699) | | | Can use a Groww login; kept one minute. Only for D2 |

- **An answer of `/api/stock`** holds `price`, `week52`, `circuit {state, band, lower, upper}`, `fundamentals`, `industry_pe_n`, `financials {quarterly, yearly, growth}`, `about`, `shareholding {state, message, quarters}`, `technicals`, `similar`, `fund`, `errors` (which parts failed, and why). One failed part does not fail the answer: a whole failure is still HTTP 200 with `error` set.
- **Statements:** up to five periods each, `{end, label, revenue_cr, profit_cr, revenue_change, profit_change}`; growth is one year and three years a year (`y1`, `cagr3`). The changes are the engine's own.
- **Shareholding** can answer "unavailable from NSE right now"; similar stocks need the NIFTY 500 list; the industry P/E needs three saved peers. Each is a normal answer, not an error.
- **Candles:** daily ranges carry `bars` and the engine's own `ema20`, `ema50`, `ma200`, `bb_upper`, `bb_mid`, `bb_lower`, `rsi14`, `macd`, `macd_signal`, `macd_hist` (run). 1D and 1W carry 5 and 30 minute bars with no indicators, `prev_close` and `session`; their times are numbers: seconds, already moved to India time. On BSE a note says to switch to NSE for the full history.
- **Time:** each Yahoo request may take 20 seconds (`prices.py` 78, `fundamentals.py` 76). The new client gives up at 15.
- **Live and Demo:** market data is the same on both addresses. The drawer reads the Live address in both views, as today. In the Practice view the look-up goes to `/demo` (Part 2). The offline sample has no `/api/stock` data ("the offline sample does not use market data") and no foreign search (run), so a real stock page cannot be seen in the sandbox.

**Foreign stocks**

- **Codes:** `AAPL.US` (US dollars, "NYSE / Nasdaq"), `VOD.L` (pence, "LSE"), `7203.T` (yen, "TSE"); `markets.py`. The engine finds the market from the ending alone. `exchange` must still be NSE or BSE, and is then ignored.
- **Sent:** name, price, momentum, a year of closes, chart and indicators, valuation, statements, about, technicals, news by company name, `currency`, `financial_currency`, `view_only: true` and the note "US, UK and Japan stocks are for viewing only: no orders, practice or real."
- **Not sent:** price band, buy filters, circuit limits (`none_foreign`), face value, shareholding, similar stocks, industry P/E, announcements, insider and fund deals, any holding.
- **Units:** amounts keep the field names `*_cr` (the value divided by one crore) but are in the stock's own currency. A London price is in pence; its market cap is in pounds; statements are in `financial_currency`.
- **What the engine itself refuses:** a practice order for a foreign code, 400 with the note (1959 to 1961; run on `/demo/api/order`), and a real offer (S58, `live_offers.py` 776 to 780). It does not refuse a position size.

**The two Strategy lab parts**

- **The fan needs nothing new from the engine.** `validation.py` 159 to 202 already sends `fan {p5, p25, p50, p75, p95, actual}`: full bands, not only end ranges, one value a month plus the start, as growth of 1 (run: 12 months gives 13 values starting at 1.0). It also sends `drawdown_hist` (how many reshuffles had a worst fall of each whole percent) and `actual_drawdown`. The saved test answers hold the same, 25 values for 24 months. With under 6 months there is no `monte_carlo`; results older than the fan lack `fan`.
- **Today's chart** (`index.html` 1955 to 2000) draws two bands (90% and the middle half), the median, this backtest, a histogram, and a loss-limit box kept in `localStorage`.
- **Export JSON today** (`index.html` 2225 to 2227) saves the last result exactly as the page holds it, `screen-<list>.json` and `backtest-<investor or "result">.json`. No route. With no result: "Run a screen first", "Run a backtest first". The audit found that no page reads the files.
- **"Open in Screener" hands nothing over.** It is a plain link to `/screener` (`index.html` 251).
- **The CSP allows both.** A file made from a `Blob` and saved by a `download` link is already used by the new Screener's Export CSV (`screener.js`, `download`), under the same `NEXT_CSP` (`ui.py` 91 to 92). The strategy files' scan (`tests/test_next_strategy.py` 314) does not ban the names it needs. The long Screener scan does, and pins its texts one by one, so the Screener's own copy is left alone.

## Found while planning

1. **The new shell already lets a foreign stock through, wrongly.** Typing `AAPL.US` in the look-up, or opening `#research?stock=AAPL.US`, is not refused. The card prints the dollar price with a rupee sign ("₹210.50"), the size tool accepts the code, and the practice link becomes `#portfolio?account=practice&buy=AAPL.US` (all three run against the real modules). No order can come of it: the practice form refuses after its look-up, and the engine refuses again. But a wrong currency is on screen today. **Task 1 fixes it before anything else is built**, and can be merged on its own.
2. **`/api/size` sizes a foreign price against rupee money** (run with a stand-in broker: 23 shares of a 210.5 dollar stock on a 1,00,000 rupee account, with a "stop"). It also asks the broker for the price, which on the Live address can be Groww. Today's page never offers it. The new shell must refuse before sending (R3). An engine refusal would be one line in `ui.py`; it is not needed here and is not planned.
3. **The engine writes "₹ ... Cr" as the market cap text of a foreign stock** (`stockpage.py` 86 and 236). The new drawer shows that text as given. For a foreign stock the text must not be used (R4).
4. **A failed foreign search looks like "no match".** `_foreign_search` answers an empty list on any error. The page cannot tell them apart, so its words must not claim there is no such stock (R2).
5. **A slow stock read is cut off at 15 seconds**, although the engine may take longer (see "Time"). R5.
6. **The spec's sentence about the page's sums decides three things here.** "The frontend never calculates a financial figure the engine can supply." So: the checklist, the loss-limit share and the old page's profit on a holding are not rebuilt as page sums.

## Calls made

**R1. One rule for "foreign", in one place.** A new pure file, `components/markets.js` (`IDEV.Markets`): the three endings, `of(code)`, `qualify(text, market)`, the market's name and currency, and the "View only" sentence. It copies `markets.py`, and a test compares the two. The Ask model's own pattern and the practice model's `foreign()` move onto it. It loads before the services.

**R2. The market picker is one control, in two places:** beside the look-up box and inside the header's search dialog. India, US, UK, Japan; four real buttons with `aria-pressed`. India is chosen every time the page or the dialog opens: nothing is remembered. With US, UK or Japan chosen, `search` sends `market`, and typed text without an ending gets it when "Look up" is pressed (`aapl` becomes `AAPL.US`). Suggestions still need two characters. Empty foreign list: "No match, or the search could not be reached. You can still look up the code." Pages in the search dialog match as before; a sentence still offers Ask.

**R3. View only is enforced in four layers, not only written.**
(a) `Tools.symbol` and `Tools.handoff` answer null for a foreign code, so no Practice buy, no Practice sell, no Position size button, and a typed one in the size box reads the "View only" sentence.
(b) `ResearchService.size` refuses a foreign code: nothing is sent.
(c) `Tools.readHandoff` refuses it, so an address made by hand fills no form.
(d) The practice form's existing refusal stays, and the engine's own is pinned by a test.
A foreign stock has no recommendation, so there is nothing to dismiss; the drawer has no such control for any stock. The drawer and the card carry the engine's note as given.

**R4. A foreign figure is shown in its own currency, or not at all.** `Format` gains `money(v, currency)` (₹, $, £, pence as "72.50p", ¥; any other code is written before the figure) and `large(crore, currency)`. The engine's crore figure is written out in full units with K, M, B or T: a fixed change of unit (one crore is ten million), no exchange rate and nothing added up. For London, market cap reads in pounds and prices in pence. Statements use `financial_currency` and say so when it differs. No currency known: "Not available", never a rupee sign. Nothing is ever converted to rupees. Indian figures keep `Format.inr`, unchanged.

**R5. Reads that can be slow get their own limit.** 45 seconds for `stock`, `candles` and `lookup`, 30 for the foreign `search`, through the client's existing `create({timeoutMs})`, as the scorecard and Ask do. Not re-sent; a failure keeps its "Try again".

**R6. The exchange switch is two buttons, NSE and BSE, in the drawer's price part.** A change reads the stock, the chart and the announcements again for that exchange; a late answer for the other one never draws. Insider trades and fund deals stay as they are. A `.BO` code opens on BSE with the switch off. Every part says which exchange it shows. The choice is not kept in the address. A foreign stock has no switch. The old "Your cost" and "Stop" lines are left out: the drawer reads the Live address in both views, and a practice cost drawn there would sit unlabelled beside real money.

**R7. Labels on news are the engine's, shown as given.** Sentiment, event and confidence appear as words beside the headline, with "Labels come from a language model and can be wrong." News is still read on a press only, because the read can cost money. The old page asks again by itself until labels arrive; here a "Read again" button appears while some are missing.

**R8. One scrolling drawer, no tabs.** The new parts are sections in the existing drawer. Order: price, chart, key figures, performance, technicals, financials, shareholding, similar, about, news, announcements, insider, funds. Each has its own loading, empty and error words; parts that come from one read fail together but say what is missing from the engine's `errors`. For a fund, the company sections are left out with one line, "A fund has no company figures." For a foreign stock, the India-only sections are left out with one line naming them. A similar stock opens its own drawer. Period and quarter choices are real buttons.

**R9. The chart keeps its line and gains the ranges.** 1D, 1W, 1M, 3M, 6M, 1Y, 5Y, All. `ChartPanel` learns number times only when a caller asks for them (`clock: "ist-seconds"`), so every existing chart draws as before. Range names are the engine's own. Whether candles are added is D1.

**R10. The fan is a small drawing of its own.** `ChartPanel` draws lines on dates and cannot draw bands on month numbers, so a new component, `components/fan-chart.js`, makes one SVG: the 5 to 95 band, the 25 to 75 band, the median, this backtest, and a month axis from "Start". Figures are the engine's growth of 1, not multiplied by 100. Bands and lines differ by pattern and legend, not by colour alone; a table beside it gives the last month of each line. The histogram is drawn from `drawdown_hist` as sent. Above both: "The same monthly returns in another order. It does not predict new returns." The loss-limit box is left out: its percentage is a sum the engine can do (`breach_share` exists in `validation.py`) but does not send, and its number was kept in the browser. A result with no `fan` keeps today's ranges and says so.

**R11. The old checklist and "Insights" are not rebuilt.** They are verdicts made in the browser ("Passes the rules", "Wait"), and stage 6 left them out for that reason (`docs/design/rebuild/stage6/README.md` line 65). The facts under them that the engine sends (momentum, 200-day average, price band, buy filters) are on the look-up card. The owner should know this ends with the old page in stage 10. Bringing it back properly means the engine working it out: an engine change with its own plan, not part of this one.

**R12. Export and Open in Screener.** "Export JSON" is drawn only when there is a result. It saves the engine's object as the page received it, indented, UTF-8, no byte-order mark. Names: `screen-<list>.json`, `backtest-<investor>.json`, with anything but letters, digits and hyphens in the name replaced by a hyphen. The saving code is one new file, `components/file-save.js`; it takes text, never an address. "Open in Screener" is a link to `#screener?u=<list>&p=momentum`, more than today's plain link: the same list with the "Momentum leaders" preset. Beside it: "The Screener's own figures, not this run." It is drawn only when the list is one the Screener has; a list of 100 or more still waits for the Screener's own press.

## Open decisions for the owner

**Answered by the owner on 2026-12-23: D1 yes, both (candles and the indicators), D2 yes, when a button is pressed ("Show my holding"). Both are the recommended choices, so Task 8 is built in full and the holding is read on a press only.**

**D1. On a stock's page, should the chart also offer candles and indicators, as the old one does?**
- **Yes, both (recommended).** A line to start with, and a Candles button that adds volume, moving averages, Bollinger bands, RSI and MACD. Nothing is lost when the old dashboard goes.
- **Candles and volume only.** A simpler chart; the indicators stay as figures in the Technicals section.
- **Line only.** The quickest to build; candles end when the old dashboard is removed.

Depends on it: Task 8 (built in full, in part, or not at all) and its pictures in Task 12.

**D2. On a stock's page, should you be able to see what you hold of it in Groww?**
- **Yes, when I press a button (recommended).** "Show my holding" gives shares, average price, value and profit. A press can use one of Groww's daily logins, so it never happens by itself.
- **Yes, always.** The same, read each time a stock page opens. It can use up logins sooner.
- **No.** Your holdings stay on the Portfolio page only.

Depends on it: one step of Task 6, one of Task 3, and one picture in Task 12.

## Tasks

Order: Task 1 first. Tasks 2 to 5 before 6 to 9. Tasks 10 and 11 depend on nothing and may go at any time. Task 12 last. Each task runs the checks of the stage 9 plan (ruff, the whole pytest suite, the Node harnesses under both time zones).

### Task 1: The foreign fence

**Files:** new `trading_agent/ui/next/components/markets.js`; `components/format.js`, `pages/tools-model.js`, `pages/stock-model.js`, `pages/research-stock.js`, `pages/ask-model.js`, `pages/practice-model.js`, `services/research-service.js`, `index.html`; `tests/test_next_components.py` (the list of components), `tests/next_components_harness.js`, `tests/next_tools_harness.js`, `tests/next_research_harness.js`, `tests/next_ask_harness.js`, `tests/next_practice_harness.js`.

- [x] Tests first, each failing on today's code: the card and the drawer for `AAPL.US`, `VOD.L` and `7203.T` hold no "₹", no `data-handoff`, no `data-size-for`; `Tools.symbol`, `handoff` and `readHandoff` answer null; `ResearchService.size("AAPL.US")` sends nothing.
- [x] `Markets` (R1), compared with `markets.py` by a Python test: endings, currencies, the note.
- [x] `Format.money` and `Format.large` (R4), with pence, a negative, zero, a missing currency and an unknown one.
- [x] The look-up card and the price, key figures and chart of the drawer use the stock's own currency. The engine's rupee market cap text is never drawn for a foreign stock.
- [x] Announcements, insider and fund deals are not asked for a foreign stock.
- [x] An Indian code draws byte for byte as before; `tests/next_context_live_baseline.json` is not remade.

### Task 2: The services

**Files:** `services/research-service.js`, `tests/next_research_harness.js`, `tests/test_next_shell.py`, `tests/next_shell_harness.js`, `tests/research_scan_cases.json`.

- [x] `stock(code, exchange)`, `candles(code, range, exchange)`, `announcements(code, exchange)`: exchange exactly `"NSE"` or `"BSE"`, absent means NSE; anything else is refused and nothing is sent. The eight ranges, and no other.
- [x] `search(text, market)`: market absent or exactly `US`, `UK`, `JP`. An Indian search sends the same address as today.
- [x] The longer limits (R5), and a test that the other reads keep 15 seconds.
- [x] Scan cases: the service still sends only Dismiss and Restore; no page file names a route.

### Task 3: The engine boundary test

**Files:** new `tests/test_next_stock_reads_safety.py`, in the style of `tests/test_next_research_sends_safety.py`.

- [x] The real handler with real orders on, a stand-in broker whose order methods raise, a stand-in data source, no network: every read of this part, for Indian, `.BO` and foreign codes, places nothing, writes nothing to `state.json`, builds no Claude client.
- [x] `/api/stock` and `/api/candles` never touch the Groww client; a foreign look-up reaches no broker.
- [x] `/demo/api/order` refuses each of the three endings with the engine's note, buy and sell.
- [x] A test that records, not approves, that `/api/size` answers a foreign code (finding 2), and that the shell cannot send it.
- [x] If D2 is yes: `/api/my-portfolio` reads only.

### Task 4: Fixtures

**Files:** new `tests/next_stock_answers.py`, `tests/fixtures/next/stock-page.json`; `tests/next_strategy_answers.py` only if a result without `fan` is missing.

- [x] Built by the engine's own `StockService`, `build_candles` and `build_intraday` over invented data and invented names, no network: a full Indian stock on NSE and BSE; a fund; shareholding unavailable; a part failed; a loss-making year; all three foreign markets, the London one reporting in another currency; daily and 5 minute candles; labelled, unlabelled and half-labelled news; foreign search with rows and empty.
- [x] The invented codes are added to the allowed list of `tests/test_next_pages.py` (67 to 101).

### Task 5: The models

**Files:** new `pages/stock-more-model.js` (performance, technicals, financials, shareholding, similar, about, news labels); `pages/stock-model.js`; new `tests/next_stock_harness.js` and `tests/test_next_stock.py`.

- [x] Pure. Every figure is a field of the engine through `Format`; missing reads "Not available"; the engine's `message`, `cash_note` and notes are kept as written.
- [x] Range markers are a position for drawing only: no figure is printed from them; none is drawn when a value is missing or outside.
- [x] The words "above its signal line" and "price above it" compare two figures of the same answer; no other reading is made.
- [x] Which sections a fund and a foreign stock have (R8), as data.
- [x] Number times of 1D and 1W, already in India time, are not moved a second time: checked with a bar at 09:15 under two browser time zones.

### Task 6: The new sections of the drawer

**Files:** new `pages/stock-sections.js`; `pages/research-stock.js`, `styles/research.css`, `index.html`, `tests/next_stock_harness.js`, `tests/test_next_research.py` (script order).

- [x] The sections of R8, handed in as `deps.More`, so the older rigs draw as before.
- [x] Financials with the quarterly or yearly choice; shareholding with the quarter choice; both as tables with bars, a loss marked in words.
- [x] A similar stock opens its drawer and changes the address; Back returns.
- [x] News labels and "Read again" (R7).
- [x] D2: "Show my holding" reads `PortfolioService` once per press and draws the engine's `qty`, `avg_price`, `value`, `pl`, `pl_pct` for the matching code, headed "Your Groww holding (read-only)"; Live view only; "You do not hold this in Groww." only when the read was good.
- [x] Nothing here sends; every engine text is escaped; outside links keep the http and https rule.

### Task 7: The exchange switch and the ranges

**Files:** `pages/research-stock.js`, `components/chart-panel.js`, `styles/research.css`, the harnesses.

- [x] R6, with the late-answer test in both directions; the one minute memory is kept per code and exchange.
- [x] The eight ranges and the clock option (R9); the engine's notes under the chart; the previous close named for 1D.
- [x] BSE announcements with the engine's sentence when BSE refused the server.
- [x] Every other chart of the shell draws the same (`tests/next_components_harness.js`).

### Task 8: Candles and indicators (only what D1 keeps)

**Files:** new `components/candle-chart.js`, `styles/charts.css`, `pages/research-stock.js`, `index.html`, `tests/test_next_components.py`, `tests/next_components_harness.js`.

- [x] The vendored chart library, already loaded; the engine's own series only, nothing worked out in the page. Colours read from the tokens.
- [x] Line or Candles; five on and off buttons (averages, Bollinger, RSI, MACD, volume) with `aria-pressed`, shown for candles; only volume for 1D and 1W, and a line that says why.
- [x] A text line gives the bar under the pointer, and the last bar otherwise; the chart has a described label. Up and down differ by more than colour (hollow and filled).
- [x] The library's attribution stays visible. Nothing is remembered. If the library is missing, the line chart's fallback is used.

### Task 9: US, UK and Japan stocks

**Files:** `pages/research-stock.js`, `pages/palette.js`, `pages/ask-model.js`, `pages/ask-panel.js`, `pages/screener-model.js`, `styles/research.css`, `styles/layout.css`; `tests/next_ask_harness.js` (142 to 144, 204 to 211), `tests/next_ask_page_harness.js` (316 to 321, 475 to 477, 763), `tests/test_next_ask.py` (213), `tests/next_screener_harness.js`.

- [x] The picker (R2) in both places. In the look-up it is handed in as `deps.Markets`, so the Live baseline holds without being remade.
- [x] The foreign card and drawer: market name, exchange, currency, "View only", the engine's note, the sections of R8.
- [x] "US, UK and Japan stock pages are not in the new dashboard yet." goes. A foreign share's second step in the search has one link, "Open stock page", and the note. An Ask answer about one opens its page. The pinned tests change with it, on purpose.
- [x] The Screener's drawer links to the page for foreign rows (`linkNote` today); its one pinned link text does not change. The mapping from the Screener's code to the engine's ending is taken from the row, never guessed: no ending, no link.
- [x] A test walks every control of the foreign card, drawer and search step: none leads to size, a practice order or an approval.

### Task 10: The fan chart

**Files:** new `components/fan-chart.js`; `pages/strategy-backtest-model.js`, `pages/strategy-results.js`, `styles/charts.css`, `styles/strategy.css`, `index.html`, `tests/test_next_components.py`, `tests/next_components_harness.js`, `tests/next_strategy_harness.js`.

- [x] R10. The model checks that all six lists have the same length, are numbers and start together; otherwise no fan, and the ranges stay.
- [x] No inline colour: classes and tokens only. Readable at 390 px. The legend names every band and line; the table gives the last month.
- [x] It adds no second chart of the library, so the attribution rule (`logoFree`) is untouched.
- [x] The section's markup changes only when a fan is there; a result without one is byte-identical.

### Task 11: Export JSON and Open in Screener

**Files:** new `components/file-save.js`; `pages/strategy-results.js`, `pages/strategy-tools-model.js`, `pages/strategy.js`, `index.html`; `tests/next_strategy_harness.js`, `tests/test_next_strategy.py`, `tests/test_next_components.py`.

- [x] R12. The saved text parses back to exactly the object of the state; the address of the file is released after use and when the page is left.
- [x] A source test: `createObjectURL` stands only in `file-save.js` and `screener.js`; `file-save.js` names no route and no sending word. `screener.js` and its scan are not touched.
- [x] A forged press with no result saves nothing. Names with quotes, slashes or a path give a safe file name.
- [x] The Screener link for each of the six lists opens that list with the preset (checked through `ScreenerModel.fromAddress`).
- [x] The page's lead line stays true: nothing here starts a run.

### Task 12: Pictures, the folder and the roadmap

**Files:** `tools/next_check.js` (`--stage9b4`), `tests/test_next_shots_guard.py`, new `tests/test_next_stage9b4_folder.py`, `tests/test_next_stage9b3_folder.py` (its block of the tool must now end where Part 4's begins), `docs/design/rebuild/stage9b-4/`, the roadmap.

- [x] Each state at 1440, 1024, 768 and 390: the full stock page; BSE; a fund; a failed part; 1D; candles with indicators (D1); the holding (D2); a US, a UK and a Japan stock; the picker in both places; the fan; an old result without it; the two exports and the link. A README with "Known limits"; nothing approved.
- [x] Every request recorded: GETs only, and for a foreign stock no size, no practice address, no announcements, insider or fund read. Both files are really saved in Chromium and read back.
- [x] The older modes `--stage6`, `--stage7`, `--stage8b` and `--stage9b3` are run again; an assumption this part makes stale is changed by selector and named here. Their pictures are not remade.
- [x] On every foreign page the check reads the drawn text and fails on a rupee sign.
- [ ] The owner looks at the pages before the roadmap says more than "Built".

## Found while building (Tasks 1 to 5)

1. **The practice form also sent a size read for a foreign code.** "Suggest a size" in the practice order form asked `/demo/api/size` before the form's own refusal. The plan did not list `pages/practice.js`; one line there now refuses first. So R3 has five layers.
2. **Task 3 was wrong about the chart.** "`/api/candles` never touches the Groww client" holds for a foreign code always, and for an Indian one only on the Live address with real orders on. The chart answer carries the practice holding of the stock, and to find it the engine prices every practice holding through its broker. With Groww set up, that is a price read at Groww (on a client that cannot place an order) on the Live address when real orders are off, and on the practice address always. It is today's behaviour and it places nothing. It is pinned as it is. Opening a chart can therefore use one of Groww's daily logins without a press.
3. **`/api/my-portfolio` is not a pure read.** It places nothing and leaves `state.json` alone, but it saves the holdings snapshot, the day's value and the price archive. The answer is kept for a minute: a second press inside it asks Groww nothing. Pinned as it is.
4. **The one year growth is never a trailing twelve months.** `growth_table` wants eight quarters for that, and `parse_periods` keeps five, so it always compares the last two yearly statements. Today's page heads the column "1Y (TTM)", which is not what it shows. The new model gives no such name; Task 6 should head it "1 year" and "3 years, a year".
5. **A foreign stock's shareholding answers "unavailable from NSE right now"**, as if it might come later. The section is left out for a foreign stock (R8), so the words are not shown.
6. **When Yahoo fails, the technicals, the shareholding and the similar stocks are often still there** (they come from the daily prices, NSE and the index lists). The model keeps them, each with its own reason when it failed. Price, key figures, performance, financials and about say why the page could not be read.
7. **"Read again" is not offered when no language model is set up** (`tagger` is `none`): reading again would add no label. R7 said "while some are missing". A line says why there are none.
8. **A fund has no key figures section** either, as on today's page: all but the 52-week range is empty, and that range is in Performance.
9. **No change to the Strategy lab's fixtures was needed:** `strategy-backtest.json` already holds a result without a fan (`state_factor_novalidation`).
10. **For Task 6:** `StockMoreModel.FOREIGN_LINE` names five sections, and `StockModel.MISSING` (drawn today) names three. When the new sections arrive, draw the first and drop the second.

## Found while building (Tasks 6 to 11)

1. **The exchange buttons stand above the Price section**, not inside one: they govern the price, the chart and the announcements. Each title that depends on them ends in "NSE" or "BSE". A code that ends in .BO has no buttons and one line that says BSE prices are shown.
2. **No market picker in the look-up while Practice is shown.** The practice look-up takes NSE codes only (its own rule). A US, UK or Japan page is still reached from the header's search there.
3. **The look-up of a code with a dot in it, such as BRK.B, gets no ending** (`Markets.qualify`, as `markets.py`). It is then looked up as an Indian code. As today; the suggestions give the right code.
4. **A question about the size of a US, UK or Japan stock opens no page by itself.** The answer carries the view-only line and one link, "Open stock page". A foreign stock among the "Not it?" links is no longer left out, since it has a page.
5. **The Screener's files may not name `components/markets.js`** (the scan in `tests/test_next_shell.py`), so the check that a row carries its own market's ending is written in `screener-model.js`, and a test compares it with the shell's rule. The sentence "The stock page covers NSE stocks only." is gone.
6. **R10 says a result without a fan "says so"; Task 10 says it is byte-identical.** Both cannot add a line, so the second holds: the fold keeps its title "Resampled ranges" and nothing is added.
7. **An investor deals run in which no deal could be priced has no Export button.** The section shows its empty line there; today's page exports it.
8. **The old legend's own percent change over the range is not drawn:** the page worked it out.
9. **The shell has one dark look.** With the browser asking for a light one the pages draw the same.
10. **`tools/next_check.js` was changed in four places** because of this part: the four market buttons are allowed on AI research, the Screener's US drawer has its one link, the scope line of the search dialog, and "Export JSON" and "Open in Screener" on the Strategy lab (stage 7). Stage 6 still draws the drawer from the older `research-stock.json`, which has few of the new sections: `--stage9b4` (Task 12) must draw them from `stock-page.json`.

## Risks, and what cannot be checked in the sandbox

- **Real Yahoo, NSE and BSE answers** are not reachable from the sample. Shapes come from the engine's own code over invented data; the first real stock page is the owner's.
- **How often a real stock page takes over 15 seconds** is not known. The 45 second limit follows from the engine's own limits, not from a measurement.
- **Whether BSE refuses the owner's server** is not known; the sentence for it is tested.
- **The drawer gets long.** Sections keep their order and headings; whether it needs folds at 390 px is decided on the pictures.
- **A foreign search sends what is typed to Yahoo**, as today's page does.
- **The engine empties its Strategy results on a restart**, so Export and the fan show only what was run since. As today.

## What Part 4 does not do

- **The agent's checklist and "Insights"** (R11), the loss-limit box and its share (R10), keyword chips on announcements, "Your cost" and "Stop" lines (R6), and the page's own profit sums: each is worked out in the browser today, or would sit unlabelled.
- **The Run buttons of the four research tools.** They are a separate step before stage 10 (the owner, 2026-12-16; roadmap row 7). Until then a result is started from today's dashboard.
- **Remembering** the chart's settings, the exchange or the market; reading news by itself; following prices live in the drawer.
- **Anything tradeable for a foreign stock**, conversion to rupees, other countries.
- **An engine change of any kind:** a refusal in `/api/size`, the rupee sign in the foreign market cap text, a search that says it failed, the loss-limit share. Each is noted above with what the shell does instead.
- **Replay's look-up**, the phone app, and removing the old dashboard (stage 10).

## Found while building (Task 12)

1. **"Export JSON" of the investor deals saved nothing** when the factor screen was on the page too: the first section took the press. Each section now answers its own button only (`pages/strategy-results.js`), with a test of the whole page.
2. **The drawer's wide tables had no cue at their edge** (insider trades, fund deals), as the pages' own tables have. `pages/research-stock.js` now sets it.
3. **Three small faults in the drawer** fixed in `styles/research.css` and `pages/research-stock.js`: the change in money broke inside its brackets, a similar stock's figures stood above its name, and its arrow could part from its figure.
4. **Back from a similar stock reads the first one again.** The page is drawn again at each address, so the copy kept for a minute is gone. Left as it is.
5. **The look-up answer of a foreign stock is not in a fixture.** The check puts it together (`s9b4ForeignLookup`).
6. **What the pictures show and this task left alone** is listed in `docs/design/rebuild/stage9b-4/README.md` under "Known limits and oddities".
