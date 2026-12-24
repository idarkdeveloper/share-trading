# Stage 9b (Part 4) screenshots: the rest of the stock page, US, UK and Japan stocks, the fan and the two files

Made by `node tools/next_check.js --stage9b4 --shots`. As in Parts 1 to 3 the tool starts the offline sample dashboard only to serve the page files; every answer is served through `page.route`.
The stock pages, the chart series, the labelled headlines and the US, UK and Japan searches come from `tests/fixtures/next/stock-page.json` (built by the real engine over invented input:
`tests/next_stock_answers.py`). The announcements, insider trades, fund deals and the Indian look-up come from `research-stock.json`, the holdings from `portfolio-live.json`, the backtest
results from `strategy-backtest.json` and `strategy-tools.json`. Every name and figure is invented (`SAMPLE-A`, `SAMPLEUS.US`, `Sample Company A`, `Example Wire`); no key, account figure,
real holding, person or address is in any picture. The clock is fixed at 15 Dec 2026, 11:00 IST and the browser's own time zone is New York.

One answer is put together in the tool and not by the engine: the look-up of a US stock (`s9b4ForeignLookup`). It has the keys the engine's own foreign look-up has, with the trend figures of the
Indian look-up and the names, market and price of the US stock page. So the card in `foreign-card` shows the right parts, not a real engine's figures for one stock.

Without `--shots` the same command checks and writes nothing. With `--shots` it replaces the `part4-*.jpg` files in this folder and nothing else (it refuses a `STAGE9B4_SHOTS` path inside any
stage's folder or inside the repository, and fails if the total is 6 MB or more; `tests/test_next_shots_guard.py` proves another stage's folder is byte-identical after a real run;
`tests/test_next_stage9b4_folder.py` that this folder holds exactly these pictures and this README). JPEG quality 45, at normal density.

`part4-<state>-<width>.jpg`: 72 files, 4.3 MB. The four to look at first: `part4-stock-1440.jpg`, `part4-candles-390.jpg`, `part4-us-390.jpg`, `part4-fan-1440.jpg`.
This part is built and awaits the owner's look. Nothing here is approved by the owner yet.

## What each picture shows

The first five rows are the whole drawer in one tall picture: the window is made as tall as the drawer's content for the picture only. On a real screen the drawer scrolls.

| name | what it shows | widths |
|---|---|---|
| `stock` | the full page of an Indian company, NSE, with the news read: practice links, the exchange buttons, price, holding (not read), chart, key figures, performance, technicals, financials, shareholding, similar stocks, about, news with one label, announcements, insider trades, fund deals | 1440, 1024, 768, 390 |
| `fund` | a fund: the company sections are left out and one line says why | 1440, 1024, 768, 390 |
| `us` | a US stock: market, exchange, "Prices in USD", "View only", its sections with dollar prices, the news, and the line that names what is not shown | 1440, 1024, 768, 390 |
| `uk` | a UK stock priced in pence whose company reports in euros: both are said | 1440, 1024, 768, 390 |
| `jp` | a Japan stock in yen, with a 200-day average that is not available | 1440, 1024, 768, 390 |
| `bse` | BSE pressed: the titles that depend on the exchange end in "BSE" (the window with the drawer open) | 1440, 1024, 768, 390 |
| `part-failed` | the technicals could not be read: that section gives the reason, the others stay | 1440, 1024, 768, 390 |
| `holding` | "Show my holding" pressed: shares, average price, value, profit or loss, return, and the time of the read | 1440, 1024, 768, 390 |
| `pick-search` | the search dialog with Japan pressed and "sample" typed: one share of Tokyo | 1440, 1024, 768, 390 |
| `search-step` | the second step of that share: one link, "Open stock page", and the view-only line | 1440, 1024, 768, 390 |
| `day` | the chart section at 1D: the session in India time, with the previous close as a dashed line | 1440, 1024, 768, 390 |
| `candles` | the chart section with Candles and every indicator on: averages, Bollinger, volume, RSI, MACD, and the text line that names each | 1440, 1024, 768, 390 |
| `pick-lookup` | the look-up on AI research with US pressed and "sampleus" typed: two suggestions | 1440, 1024, 768, 390 |
| `foreign-card` | the card of the US stock: no size, no practice link, no recommendation; "View only" and one link | 1440, 1024, 768, 390 |
| `fan` | the Strategy lab's "Resampled ranges" opened: the fan, its legend, the table of the last month, the bars of the worst falls | 1440, 1024, 768, 390 |
| `no-fan` | an older result with no resampled months: the same section with nothing drawn in the fan's place | 1440, 1024, 768, 390 |
| `export-screen` | the factor screen after "Export JSON": "Saved as screen-NIFTYMIDCAP150.json." beside "Open in Screener" | 1440, 1024, 768, 390 |
| `export-deals` | the investor deals backtest after "Export JSON": "Saved as backtest-All-followed.json." | 1440, 1024, 768, 390 |

## What the check asserts (`--stage9b4`)

Nineteen states, each at 1440, 1024, 768 and 390 px (76 pages; the run takes about five minutes). Four have no picture: `late` (BSE is pressed while
the NSE answer is still out; when it arrives it is not drawn), `similar` (a similar stock opens its own page and changes the address; Back returns), `not_held` (one press, "You do not hold this in
Groww.") and `practice` (the Practice view has no holding section and no market buttons).

In every state, as in every stage: no sideways scroll, no console error, contrast at least 4.5:1, 44 px targets, Tab reaches every control with a visible outline, no duplicate id, no `NaN`,
`undefined`, `null`, no browser storage, no Content-Security-Policy violation (0 in a passing run). The same rules are run again inside the open drawer: it fits, Tab stays in it and reaches
every control, no text is cut off, a table wider than its box has a cue at its edge.

**Requests.** Only GETs are answered; any other method, any other origin, any address without a fixture and any practice read outside the Practice view's own fail the run. Each state names the
reads it may cause, with their parameters, and the two lists are compared exactly. So:

- opening a stock reads the stock, the chart, the announcements, the insider trades and the fund deals once each, and no news and no holding;
- the holding is read zero times on opening, once after one press and twice after two;
- BSE reads three things again, and going back to NSE inside a minute reads nothing;
- choosing candles or an indicator reads nothing, and saving a file reads nothing;
- a US, UK or Japan stock causes no size, holding, practice, announcements, insider or fund read.

**No rupee sign.** On each US, UK and Japan drawer, on the US card and on the search step of a Japan share the check reads the drawn text, the labels and the words the chart paints on its canvas,
and fails on a rupee sign. It also fails if a control there leads to a size, an order or the practice account.

**The two files.** Chromium really saves both. Each is read back from the disk: the name is exact, there is no byte-order mark, and the content is the engine's own result. "Open in Screener" is
followed: it opens the same list with the Momentum leaders preset.

**The market buttons.** India is pressed on opening. The picked market is the only pressed button and does not look like the others (its colours are compared).

## Not shown and not checked

- A real Groww account. The holding is a fixture; whether a press uses one of Groww's daily logins was not seen.
- Real Yahoo, NSE, BSE or news answers. Every answer is a fixture.
- The Screener's figures after "Open in Screener": a list of 150 stocks waits for its own "Load" button, which the check does not press.
- 1W, 1M, 3M, 1Y, 5Y and All: the buttons are there, only 1D is pressed here. The Node harnesses cover the rest.
- The look-up card of a UK or a Japan stock, and the search step of a US or a UK share.
- Other browsers: Firefox, Safari, Edge, a real phone.
- A screen reader. Roles, labels, Tab order and focus were checked as markup and behaviour. How they are spoken was not heard.
- A light theme: the new shell has none.

## Known limits and oddities

Found by this check or in these pictures, and fixed:

- "Export JSON" of the investor deals saved nothing when the factor screen was on the page too: the first section took the press. Each section now answers its own button only.
- The insider trades and fund deals tables were cut at the drawer's edge with no cue that they scroll.
- The change in money broke inside its brackets, and the figures of a similar stock stood above its name.
- On 1D the line was red when the last price was under the day's first price, even when the stock was up from yesterday. The owner chose (2026-12-24) to compare it with the previous close, as the price section does (`day`). The other ranges are coloured as before, by their first price.

Left as they are:

- Following a link to a similar stock and coming back reads the first stock again. The page is drawn again at each address, so the copy kept for a minute is gone.
- The lowest price on the axis of `day` is cut in half, and the lowest one of `candles` touches the line under it. The chart library places them.
- The price axis of the plain line chart has figures without a currency sign, for an Indian stock too. The candles have the sign.
- The volume of a US, UK or Japan stock is grouped the Indian way (6,54,321).
- "PRICE TIME: time not known" on the card of a US stock: the engine's look-up sends no time for a foreign price.
- `part-failed` shows the engine's own words, "RuntimeError: ...", as today's page does.
- In `no-fan` the words "Not available" stand twice under the heading without saying of what, and "too few monthly returns to resample" is said of a result whose luck checks never ran.
- The headlines on the US, UK and Japan pages name Sample Company A, and their three charts are one series: the fixture has one set for all. The chart of `fund` is that of `stock`, so it does not match the fund's price.
- The volume bars of `candles` are all as tall as each other, because the invented volumes are nearly equal.
- The Overview's "Investor activity" table is wider than its box on a phone with no cue at its edge. It is older than this part, and this check leaves it out by name.
- The MACD and its signal can read the same to two decimals while the words say "Above" or "Below its signal line": the words come from the unrounded figures.
- A fund's insider trades and fund deals are read on opening and then not shown: that it is a fund is known only when the stock answer comes.
- Two texts hold markup on purpose (`<img src=x onerror=alert(1)>`, `<b>Markup</b>`). The pictures show them drawn as text.
- Checked in Chromium only.
