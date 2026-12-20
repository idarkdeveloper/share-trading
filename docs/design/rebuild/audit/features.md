# Audit: features of the current dashboard

Sources: `trading_agent/ui/index.html` (the Live and Demo dashboard, with its scripts `common.js`, `palette.js`, `ask.js`, `voice.js` and `stockpage.js`), `trading_agent/ui/replay.html` with `replay.js`, and `trading_agent/ui/screener.html` with `screener.js`. A test (`tests/test_rebuild_audit.py`) fails when any `h2` or `h3` heading in those three pages, including headings written by JavaScript template strings, is missing from this file.

## How to read the table

- Feature: the heading exactly as the page shows it, or a plain name for something with no heading (the command palette, voice, auto refresh and so on).
- Pages: where it shows. Live is `/`. Demo is `/demo` (practice money on real market data) and also the offline sample dashboard (`ui --demo`), which is its own Demo page. Replay is `/replay`. Screener is `/screener`. The Live page and the Demo page are the same `index.html`; `document.body.dataset.mode` ("live" or "demo") decides what shows. The Demo page sets `data-api="/demo"`, so `api()` in `common.js` sends its `/api/` calls under `/demo`.
- What it does: one line, from the code.
- Routes it calls: the routes named in `api.md`, found by reading the script that draws the feature (the `api(` helper and the element ids). `state` in a cell means the feature is drawn from the shared `/api/state` poll, not a call of its own. `/replay/api/...` routes belong to the Replay page and are not in `api.md`.
- New destination: one of the eight destinations in the design, or `Shell` for something every screen uses. Nothing is dropped.

The Live page has seven workspace tabs (`WORKSPACES` in `index.html`): Overview, Holdings, Deals &amp; orders, Research, Paper accounts, Tools and Health. Holdings is the newest. The Practice portfolio, My Groww portfolio and Portfolio analysis cards are on it. The Overview keeps the value chart, what needs you and the recommendations.

## Features

| Feature | Pages | What it does | Routes it calls | New destination |
|---|---|---|---|---|
| Page links Portfolio, Replay, Screener | Live, Demo, Replay, Screener | The header links between the three pages; Portfolio points at `/demo` when you are on the Demo page | none | Shell |
| Live and Demo switch (Portfolio account) | Live, Demo | Two-button switch in the header that moves between the real Groww account and the practice account; the last choice is kept in this browser and `/` opens it | none | Shell |
| Mode strip | Live, Demo, Replay | A coloured line under the header that says LIVE, DEMO or REPLAY, whether live orders are on, and whether the kill switch or the day brake is set | `/api/state` | Shell |
| Demo banner and reset buttons | Demo | Banner saying practice money on real data (or offline sample), with Reset to practice cash only, Reset to my Groww portfolio and a confirm step | `/api/reset`, `/api/practice/reset-to-groww` | Deals and orders |
| Integration canary banner | Live, Demo | Red notice that new buys are paused when the daily live-services check failed; sells and stops still work | `/api/integration` | System health |
| Friction banner | Live, Demo | Notice when the Forward test account trades too expensively to trust | state | Strategy lab |
| Workspace tabs | Live, Demo | The seven tabs, with arrow-key movement, a new-deals count on Deals &amp; orders and, on Health, the engine's count of sources that need you (failing, unreadable, unknown or late) | `/api/health` | Shell |
| Section list and phone bottom bar | Live, Demo | A grouped list of section links (desktop) and a bottom tab bar (phone) that jump to a tab or a card | none | Shell |
| Address and deep links | Live, Demo | The address names the tab, the section, the open stock and the investor filter; `?stock=SYM`, `?lookup=`, `?size=`, `?chart=`, `?buy=`, `?sell=` and `?settings=appearance` open that view | none | Shell |
| Auto refresh | Live, Demo | State every 30 s while NSE is open (else 60 s), Groww holdings about every 62 s, freshness and integration every 60 s, health every 120 s, deals and funds every 5 min, approvals every 20 s; none while the tab is hidden; catch-up when the tab returns | `/api/state`, `/api/my-portfolio`, `/api/freshness`, `/api/integration`, `/api/health`, `/api/insider`, `/api/big-money`, `/api/approvals` | Shell |
| Page loader | Live, Demo | First-load progress card with real steps (deals, jobs and settings, then the portfolio) | `/api/state`, `/api/my-portfolio` | Shell |
| Toasts | Live, Demo, Replay, Screener | The small message at the bottom for results and errors | none | Shell |
| Command palette | Live, Demo, Replay, Screener | Ctrl+K or Cmd+K search of stocks and commands: go to a page, tab or section, theme, open a held stock, look up, size, chart, practice buy, refresh data, read the news; never sends an order | `/api/search` | Shell |
| Ask bar and voice | Live, Demo, Replay, Screener | Bottom bar "Ask about your market" (typed or spoken) that turns a sentence into one read-only action, or reads today's news aloud with words lit up; the same bar sits in the Look up card; speech uses the browser | `/api/ask`, `/api/news/today` | AI research |
| Theme switch | Live, Demo, Replay, Screener | Dark, Light or Auto, kept in this browser; the gear on Replay and Screener opens the Live Settings on Appearance | none | Shell |
| Company suggestions | Live, Demo, Replay | Dropdown of matching companies under every ticker box (India, and US, UK, Japan on the Look up market picker) | `/api/search` | Shell |
| Installable app files | Live, Demo, Replay, Screener | `manifest.webmanifest`, the icons and `sw.js` make the page installable; the service worker keeps static files only, never any `/api/` answer, and shows an offline page | none | Shell |
| What needs you today | Live, Demo | Chips for open recommendations, holdings down 10 percent or more (Live), offers waiting for approval, data sources that need you (the engine's count: failing, unreadable, unknown or late) and a tripped friction gate; each jumps to its card | state, `/api/my-portfolio`, `/api/approvals`, `/api/health` | Overview |
| Approvals | Live | Card shown only when live approvals are on: offers of real buys and sells you approve yourself, Review checks, Place, Reject, day budget, largest order (a raise of either needs the word RAISE and waits 10 minutes, shown with a Cancel for the largest order) and the enable switch (refused while trading is stopped, as is a raise). Until you press Enable it is in the practice run (dry run) state: the pill reads PRACTICE RUN and orders go to a practice account; the paper scorecard (green or not green yet, with each check) is shown, and the Enable form (type ENABLE) appears only when the scorecard is green and `GROWW_LIVE_ORDERS` is on. Never on the Demo page | `/api/approvals`, `/api/approvals/review`, `/api/approvals/approve`, `/api/approvals/reject`, `/api/approvals/budget`, `/api/approvals/max-order`, `/api/approvals/enable` | Deals and orders |
| Portfolio value | Live, Demo | Headline value and change over the equity chart: Groww holdings against saved closes (Live), or the practice account since start (Demo), with one plain sentence quoting the market regime | `/api/my-portfolio`, `/api/equity-history`, state | Overview |
| Allocation by sector | Live, Demo | Donut and legend of holdings by sector, with the small ones folded into Other | `/api/portfolio-sectors` | Portfolio |
| Summary tiles | Live, Demo | Live: Today, Cash, Holdings. Demo: Practice equity, Cash available, Open positions, Model | `/api/my-portfolio`, state | Overview |
| Live stamp and status line | Live, Demo | "Checked" time of the last run, price source note and the last-check text beside the gear | state | Overview |
| Global context and Why? | Live, Demo | Market regime chip (risk on, off or neutral, with score), the reasons, the guidance, a row of market readings (Nifty, S&P, Nasdaq futures, Nikkei, VIX, USD/INR, Brent) and a refresh button | state, `/api/regime` | Overview |
| Freshness chip | Live, Demo | Pill that says how fresh the data is (market open, live orders, NSE degraded, last price bar, deals age) | `/api/freshness` | Overview |
| Integration chip | Live, Demo | Pill with the result of the daily live-services check | `/api/integration` | Overview |
| Poll stamp | Live, Demo | "checked HH:MM" or "updates paused" after three failed polls in a row | `/api/freshness`, `/api/integration`, `/api/health` | Shell |
| The footer disclaimer | Live, Demo | The line at the foot of the page. The words "Paper trading only." (`foot-paper`) are hidden when the saved settings have real orders on (`real_orders_persisted`) or the page mode is live (`mode`); the rest of the line (bulk-deal client names can be brokers acting for someone else; not financial advice) always shows | none (it uses the state already loaded) | Shell |
| Since your last visit | Live, Demo | Counts of new deals, new recommendations and practice stops hit since a marker kept in this browser, with Mark all seen | state | Overview |
| Investors followed line | Live, Demo | Who the agent follows, with a toggle that lists them, and the count of new disclosures and recommendations | state | Overview |
| Recommendations | Live, Demo | Claude's buy, sell and watch calls newest first with Why, a NEW badge, Dismiss, a Dismissed list with restore, and on Demo a Paper buy or sell button | state, `/api/dismiss`, `/api/restore`, `/api/order` | AI research |
| Practice portfolio | Demo | Practice account stats, tax note, positions table with trailing, fixed or percent stops that you edit, Close, and a What if I sell? preview and Sell | state, `/api/stop`, `/api/close`, `/api/practice/sell-preview`, `/api/practice/sell` | Deals and orders |
| Paper order | Demo | Buy or sell by amount or shares, Market or Limit, validity, stop choice, Suggest size, a live price line, a confirm step when a buy filter objects; never touches Groww | `/api/order`, `/api/lookup`, `/api/size` | Deals and orders |
| Waiting orders | Demo | Practice limit orders still waiting, with Cancel; checked every minute in market hours | state, `/api/order/cancel` | Deals and orders |
| Sold by stop-loss | Demo | Practice sales that a stop made, with the total after charges | state | Deals and orders |
| My Groww portfolio | Live, Demo | Real holdings table (30-day sparkline, shares, buy price, price, today, value, profit and loss, and the Stop column on Live), stats, Refresh, Refresh from Groww (Live, with a cool-down), and on Demo a Copy into practice account with a confirm step; Demo shows the same real holdings | `/api/my-portfolio`, `/api/candles`, `/api/groww/refresh`, `/api/practice/copy-groww`, state | Portfolio |
| Stop at Groww column | Live | Per holding, whether a GTT stop-loss is protecting it, with a warning when not | state | Portfolio |
| Profit / loss by holding | Live, Demo | Bars of profit or loss for each holding (the practice account on Demo) | `/api/my-portfolio`, state | Portfolio |
| Portfolio analysis | Live | Card with a Current or Invested toggle and Import reports; hidden on Demo and when holdings are not loaded | `/api/portfolio-analysis` | Portfolio |
| Asset allocation | Live | Holdings by asset class, with value, invested, profit and loss and share | `/api/portfolio-analysis` | Portfolio |
| Market cap | Live | Holdings by large, mid, small cap | `/api/portfolio-analysis` | Portfolio |
| Sector allocation | Live | Holdings by NSE industry, at most six named sectors and Others | `/api/portfolio-analysis` | Portfolio |
| News on your holdings | Live | Newest headline for up to five holdings, tagged | `/api/portfolio-news` | Portfolio |
| Returns (XIRR) | Live | Money-weighted return of the imported Groww reports against index funds | `/api/groww-reports` | Portfolio |
| Dividends | Live | Dividends from the imported Dividend Report | `/api/groww-reports` | Portfolio |
| Realised profit and charges | Live | Realised and unrealised profit from the imported Stocks P&L report, with charges | `/api/groww-reports` | Portfolio |
| Import reports | Live | Upload a Groww Dividend Report (PDF) or Stocks P&L report (xlsx); the server keeps rows only | `/api/groww-report` | Portfolio |
| Disclosed deals | Live, Demo | Table of NSE and BSE bulk and block deals, grouped by day, with New marks, investor chips, an Add filter popover (side, exchange, stock, size, date) and Show 10 more | state | Deals and orders |
| Promoter and director buying | Live, Demo | Open-market insider buys over a size, top 10 with Show all | `/api/insider` | Deals and orders |
| Funds buying and selling | Live, Demo | Institutions' bulk and block deals over a size, with All, Buys and Sales and Show all | `/api/big-money` | Deals and orders |
| Order history | Live, Demo | Trades (one row per trade) or All orders, summary figures, notes Why, Worst dip and Exit, Show more; real Groww orders on Live, practice fills on Demo | state, `/api/trade-worst` | Deals and orders |
| Recent runs | Live, Demo | Each check by the watch service with what it found, the Claude cost, and quiet checks folded into one line | state | AI research |
| Claude's track record | Live, Demo | Every recommendation scored against the index after cost once it has 5 trading days, with Refresh | `/api/scorecard` | AI research |
| Factor screen | Live, Demo | Ranks an index by 12-1 momentum, 6 month return, volatility, 200-day average and liquidity, optional quality and value, Export JSON, and a link to the Screener | `/api/screen`, state | Strategy lab |
| Backtest the screen as a portfolio | Live, Demo | Monthly rebalance into the top stocks with real Indian charges against NIFTY 50 and an equal-weight hold | `/api/factor-backtest`, state | Strategy lab |
| Signal lab | Live, Demo | Tests 12 common signals and a learning model for how well each predicted the next move | `/api/signal-lab`, state | Strategy lab |
| How strongly each signal predicted (t-statistic) | Live, Demo | Result table of the Signal lab, per horizon | `/api/signal-lab`, state | Strategy lab |
| Investor deals backtest | Live, Demo | Replays the disclosed deals of a chosen investor (or all followed) with entry at the next close, after cost, with Export JSON | `/api/backtest`, state | Strategy lab |
| Per investor (buys after cost, sells vs index; longest horizon) | Live, Demo | Result table of the deals backtest, per investor | `/api/backtest`, state | Strategy lab |
| Each deal's excess return, longest horizon | Live, Demo | Histogram of every deal's excess return in the deals backtest | `/api/backtest`, state | Strategy lab |
| Is it skill or luck? | Live, Demo | Plain verdict box in the deals backtest on whether the result beats chance | `/api/backtest`, state | Strategy lab |
| Paper accounts | Live, Demo | The server's practice accounts side by side with a chart, value, return against benchmark, drawdown, charges and holdings; read only | `/api/paper-accounts` | Strategy lab |
| Friction gate | Live, Demo | Does the Forward test account trade cheaply enough to trust: trading cost telemetry and a tripped state | state | Strategy lab |
| Look up a stock | Live, Demo | Search by ticker or company in India, US, UK or Japan; card with price, the agent's checklist, a chart, the quote panel and Open full view | `/api/lookup`, `/api/search`, `/api/candles` | AI research |
| Stock page overlay | Live, Demo | Full-screen drawer (also inside the Look up card) with Overview, Technicals and News tabs, an NSE or BSE switch, candles with indicators, fundamentals, financials, shareholding, similar stocks, announcements, news, insider and fund activity, and Practice buy or sell hand-offs that only fill a form | `/api/lookup`, `/api/stock`, `/api/candles`, `/api/news`, `/api/announcements`, `/api/insider`, `/api/big-money` | AI research |
| Position size | Live, Demo | Shares so a 2 times ATR move costs your chosen risk, with a stop level, and on Demo Use in paper order | `/api/size` | System health |
| Trade cost | Live, Demo | Round-trip charges for an amount: brokerage, STT, exchange, SEBI, stamp duty, GST and DP | `/api/costs` | System health |
| Kill switch | Live, Demo | Type HALT, optionally cancel GTT stop-losses, then stop all trading; shows the report; release is only on the server. On Demo the server answers 403 | `/api/kill-switch`, `/api/health` | System health |
| Data health | Live, Demo | Every data source, those that need you first (failing, then unreadable, unknown and late), with last success, rows, lateness, back-off and last error; the engine's `needs_you` count; the watch service stays after the close as "last seen"; skipped pre-market steps counted as skipped; Refresh | `/api/health` | System health |
| Groww logins today | Live, Demo | Token requests sent today against the limit, token age and cool-down, and the recent requests | `/api/health` | System health |
| Last requests | Live, Demo | The list of the most recent Groww token requests (the heading reads Last N requests) | `/api/health` | System health |
| Settings dialog | Live, Demo | Gear in the header; the Demo page keeps only Appearance (the offline sample keeps all), and the status pills at the top show the mode, broker, Claude and running jobs | state | System health |
| Appearance | Live, Demo | Theme, Table rows (comfortable or compact), Text size (normal or large) and Layout (tabs or one page), kept in this browser | none | System health |
| Profile | Live | Market, practice starting cash, order mode, the connections list and Test Groww connection | `/api/settings`, `/api/groww-test`, state | System health |
| Investors | Live | Investors to follow, disclosure source, BSE deals and FII/DII flows switches | `/api/settings` | System health |
| Buy filters | Live | Skip price-band stocks, ASM or GSM stocks, results due soon, and high promoter pledges | `/api/settings` | System health |
| Email &amp; alerts | Live | Email recommendations, webhook and heartbeat URL | `/api/settings` | System health |
| Telegram | Live | Bot token, chat id, alerts and Telegram commands (typed orders practice only) | `/api/settings` | System health |
| Daily emails | Live | Morning and evening emails, times, summary writer, bulletin and chart options, and Preview morning and Preview evening in a frame | `/api/settings`, `/api/digest/preview` | System health |
| Stop-losses at Groww | Live | Keep a GTT stop-loss for each live holding, DDPI confirmation and T1 shares | `/api/settings` | Portfolio |
| Screener | Live | The Settings switch that adds TradingView columns to the screener (unofficial) | `/api/settings` | Screener |
| Live checks | Live | Morning check of live services, an optional tiny Claude call, Run integration check with its steps | `/api/settings`, `/api/integration`, `/api/integration/run` | System health |
| Forget seen deals | Live | Footer button that clears the seen deals and recommendations (the practice account is kept) | `/api/reset` | System health |
| Stock screener | Screener | Table of stocks for a market with sort, columns, a count line and the freshness of the data | `/api/screener` | Screener |
| Markets and universes | Screener | India, US, UK and Japan tabs, an index picker, and a market-open status | `/api/screener` | Screener |
| Presets | Screener | Seven built-in views (momentum leaders, near 52-week high, oversold above 200-day, high dividend, unusual volume, and two for the Indian market only: followed investors' buys and exclude flagged, which are hidden on the US, UK and Japan tabs) and your own saved views, kept in this browser | `/api/screener` | Screener |
| Filters | Screener | A filter sheet with name or ticker search, filter chips, + Add filter (numbers, text, yes or no), Clear all and Save view | `/api/screener` | Screener |
| Row density and columns | Screener | Comfortable or compact rows, default or All columns, and a sort bar for the phone card layout | `/api/screener` | Screener |
| Export CSV | Screener | Downloads the rows as shown | `/api/screener` | Screener |
| Stock details drawer | Screener | Row click opens a drawer with prev and next through the filtered rows and an Open in Look up link | `/api/screener` | Screener |
| Your replays | Replay | Table of saved replays with You, Agent and Nifty returns, and Open | `/replay/api/meta`, `/replay/api/trials` | Replay |
| New replay | Replay | Start a replay on a past date with practice money, an index, how many stocks the agent holds and the dividend choice; runs as a background job | `/replay/api/meta`, `/replay/api/trials`, `/replay/api/job/{id}` | Replay |
| Replay controls | Replay | Back to all replays, +1 week, +1 month, +1 year, End replay | `/replay/api/trial/{slug}`, `/replay/api/trial/{slug}/step`, `/replay/api/trial/{slug}/end` | Replay |
| Race tiles | Replay | Value and return of You, the agent and the Nifty | `/replay/api/trial/{slug}` | Replay |
| The race | Replay | Line chart of the three portfolios over the replay | `/replay/api/trial/{slug}` | Replay |
| Replay summary | Replay | Plain-English summary from the first step, titled Final summary after the end, with a You against Agent holdings table | `/replay/api/trial/{slug}` | Replay |
| Scorecard | Replay | After the end: return, a year figure, drawdown, trades, charges and best and worst for each side, plus What happened next | `/replay/api/trial/{slug}` | Replay |
| Deals you could have followed | Replay | After the end: what following the followed investors' buys would have returned | `/replay/api/trial/{slug}/deals-summary` | Replay |
| Your portfolio | Replay | Replay holdings with trailing stops and Sell | `/replay/api/trial/{slug}`, `/replay/api/trial/{slug}/order` | Replay |
| Order on | Replay | Buy or sell at the replay day's close with a price line and Auto-sell at my trailing stops | `/replay/api/trial/{slug}/order`, `/replay/api/trial/{slug}/auto-stop`, `/replay/api/trial/{slug}/lookup` | Replay |
| Disclosed deals | Replay | Only deals public on the replay date, with an investor filter; a click fills the order form | `/replay/api/trial/{slug}/deals` | Replay |
| Agent's picks as of today | Replay | The momentum screen's picks on the replay date | `/replay/api/trial/{slug}` | Replay |
| Tools as of today | Replay | Run the signal lab or factor backtest using data only up to the replay date | `/replay/api/trial/{slug}/tool`, `/replay/api/trial/{slug}/tools` | Replay |
| Look up a stock | Replay | Momentum, price, announcements and news as they stood on the replay date | `/replay/api/trial/{slug}/lookup`, `/replay/api/trial/{slug}/news` | Replay |
| Position size | Replay | Sizing against the replay equity and prices | `/replay/api/trial/{slug}/size` | Replay |
| Trade cost | Replay | Charges for an amount as the replay deducts them | `/replay/api/trial/{slug}/cost` | Replay |
| Ask Claude about this day | Replay | Asks Claude about the replay day, with a hindsight warning and the blind-ticker test verdict | `/replay/api/trial/{slug}/ask` | Replay |

## Not in the design's table

These are on the current pages and the design's destination table does not name them. Each has a home above; they need a decision from the rebuild.

- What needs you today and Since your last visit: no row in the spec; they sit on Overview.
- The Stop at Groww column and the Stop-losses at Groww setting: the spec lists Stop-losses at Groww under Portfolio; the column is the same idea on each holding.
- Demo banner, Copy into practice account, What if I sell? and the practice stop editor: the spec names the practice portfolio only, so these go with it under Deals and orders.
- Order history notes (Why, Worst dip, Exit) and the Trades or All orders switch.
- Friction banner and canary banner: warnings that must show on every destination, not only where they live today.
- Stock page overlay, Look up card and the Practice buy and sell hand-offs from it.
- Deal filter chips and the investor filter, kept in this browser and in the address.
- Screener's stock details drawer, saved views and the TradingView column setting.
- Replay's Scorecard, Deals you could have followed, the blind-ticker test line and the hindsight warning.
- Page loader, poll stamp, command palette, Ask bar and voice, installable-app files, auto refresh and the Live and Demo switch: no destination in the spec; they are the shell.
- Settings text size and layout (tabs or one page) and the density choice: only Appearance is named in the spec.
- The footer disclaimer: the words "Paper trading only." are hidden when the saved settings have real orders on or the page mode is live. It uses the state already loaded and needs a home (Shell).
- Routes the pages never call: `/api/jobs`, `/api/orders` and `/api/quote` have no caller in the three pages or their scripts (the quote panel figures arrive through `/api/lookup`). `/api/freshness` is called by the Live and Demo page only, not by every page.

## Candidates to drop, for the owner

Nothing is dropped. These look little used or duplicated; the owner decides.

- Layout switch (Tabs or One page) and the matching bottom bar and section list: three ways to move around one page.
- Export JSON on the Factor screen and the Investor deals backtest: no other page reads the files.
- Open in Screener link on the Factor screen: the Screener already has the factor-screen preset.
- Telegram commands (typed /buy and /sell are practice only; a real order offered in the chat can be placed there with Review and Place) and the heartbeat URL: set here but run by the server, not the page.
- Offline sample dashboard (`ui --demo`): a second Demo page with its own practice account; kept for screenshots and tests.
- Replay Auto-sell at my trailing stops and Ask Claude about this day: Claude's answers on past dates may use hindsight.
