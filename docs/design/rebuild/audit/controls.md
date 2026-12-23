# Audit: controls of the current dashboard

Sources: the buttons, inputs, selects, text areas, forms, dialogs and details sections in `trading_agent/ui/index.html`, `trading_agent/ui/replay.html` and `trading_agent/ui/screener.html`. This includes the ones that sit inside JavaScript template strings in those files. The handlers were read in `index.html` (its inline script), `common.js`, `palette.js`, `ask.js`, `voice.js`, `stockpage.js`, `replay.js` and `screener.js`.

## How to read the tables

- Control id: the `id` attribute, in backticks. An id that is built with `${...}` in a template cannot be listed by name; those controls are counted in the "without an id" lines and described in the groups below them.
- Kind: button, input, select, textarea, form, dialog or details. An input can be a checkbox, a radio button, a number box and so on; the "what it does" cell says which.
- What it does: read from the handler, not guessed from the id. It names the route it calls (the routes are in `api.md`), any confirm step and any typed word. "Saved with the form" means the control has no handler of its own: its value is read when the form is sent. "Only a layout" means no script touches it.
- Feature it belongs to: the Feature name in `features.md`.
- Where a handler is in a cell, the file is `index.html` unless another file is named. This file gives no line numbers, because they move; each control is found by its id, `data-*` attribute, class or function name (search the file for that name).
- A page's shared header controls (palette button, settings gear) appear again on each page, because each page has its own copy.

## index.html

The Live page (`/`), the Demo page (`/demo`) and the offline sample dashboard (`ui --demo`) are all this one file; `MODE` and `SAMPLE` in its script hide or show controls. Where a control exists only in one mode the cell says so.

| Control id | Kind | What it does | Feature it belongs to |
|---|---|---|---|
| `btn-palette` | button | Opens the command palette (`palette.js`, same as Ctrl K) | Command palette |
| `pf-live` | button | Switches to the Live page; the choice is kept in this browser and the page reloads on the new address. No route | Live and Demo switch (Portfolio account) |
| `pf-practice` | button | Switches to the Demo page (practice account), same keep and reload. No route | Live and Demo switch (Portfolio account) |
| `btn-settings` | button | Opens the Settings dialog (`dlg`), filling it from state; on Demo it opens with Appearance only, and on the Live page before the first state load it also opens with Appearance only (the Order mode wording needs the state). `/?settings=appearance` clicks it for you | Settings dialog |
| `wst-overview` | button | Workspace tab: shows the Overview panel, keeps the tab in this browser and in the address. No route | Workspace tabs |
| `wst-holdings` | button | Workspace tab: Holdings panel | Workspace tabs |
| `wst-deals` | button | Workspace tab: Deals and orders panel (its label also carries the new-deals count) | Workspace tabs |
| `wst-research` | button | Workspace tab: Research panel | Workspace tabs |
| `wst-paper` | button | Workspace tab: Paper accounts panel; opening it loads `/api/paper-accounts` | Workspace tabs |
| `wst-tools` | button | Workspace tab: Tools panel | Workspace tabs |
| `wst-health` | button | Workspace tab: Health panel; opening it loads `/api/health` (its label carries the engine's `needs_you` count: failing, unreadable, unknown and late sources; hidden when it is 0) | Workspace tabs |
| `btn-demo-reset` | button | Demo only. Asks for confirmation (Yes, reset or Cancel), then `/api/reset` puts the practice account back to starting cash with no positions (on the offline sample, back to its sample data) | Demo banner and reset buttons |
| `btn-demo-reset-groww` | button | Demo only, not the offline sample. Asks for confirmation, then `/api/practice/reset-to-groww` resets practice to starting cash plus a copy of the real holdings at real buy prices | Demo banner and reset buttons |
| `btn-demo-yes` | button | The confirm step for both resets: sends `/api/reset` or `/api/practice/reset-to-groww` (whichever was asked), then refreshes state. Nothing is sent before this press | Demo banner and reset buttons |
| `btn-demo-no` | button | Cancels the reset question. No route | Demo banner and reset buttons |
| `apr-toggle` | button | Shows or hides the Approvals card body (Show or Hide). Only drawn when the card is quiet. No route | Approvals |
| `regime-why` | button | Opens or closes the reasons under the market regime chip. No route | Global context and Why? |
| `btn-regime` | button | Refresh: asks `/api/regime?refresh=1` for new market readings, then reloads state | Global context and Why? |
| `since-seen` | button | Mark all seen: stores the current marker in this browser and redraws the counts and the NEW badges. No route | Since your last visit |
| `inv-toggle` | button | Lists or hides the followed investors under Following N investors. No route | Investors followed line |
| `tk-form` | form | The practice order form. On submit asks the browser to confirm "Paper buy or sell ... at the market price or limit", then sends `/api/order`. If a buy filter objects, a second confirm resends with the filters overridden. Practice only, never Groww | Paper order |
| `tk-symbol` | input | Ticker or company box with suggestions (`/api/search`); typing shows the live price line from `/api/lookup`. Saved with the form | Paper order |
| `tk-amount` | input | Amount in rupees (a number box). Saved with the form; Suggest size clears it when it fills the shares box | Paper order |
| `tk-qty` | input | Number of shares. Saved with the form | Paper order |
| `tk-limit` | input | Limit price, shown only when Limit is chosen. Must be above zero or the form refuses. Saved with the form | Paper order |
| `tk-validity` | select | Today only or Until cancelled, shown only for Limit orders. Saved with the form | Paper order |
| `tk-stop` | select | Stop-loss kind for a buy (trailing, fixed, percent and others); sent only after you touch it. A fixed or percent stop needs the next box | Paper order |
| `tk-stop-value` | input | Stop price (fixed) or percent below buy price; shown only for those two kinds and required then | Paper order |
| `tk-size` | button | Suggest size: asks `/api/size` for the ticker and fills the shares box and a note | Paper order |
| `tk-submit` | button | Place paper order (the label follows Buy or Sell): submits `tk-form`, so the confirm step and `/api/order` above | Paper order |
| `mp-copy` | button | Demo only. Copy into practice account: shows a confirm line, nothing is sent yet | My Groww portfolio |
| `mp-refresh` | button | Refresh: reloads `/api/my-portfolio` | My Groww portfolio |
| `mp-groww-refresh` | button | Live only. Refresh from Groww: `/api/groww/refresh` reads holdings from Groww; disabled with a time while Groww is cooling down | My Groww portfolio |
| `copy-yes` | button | The confirm for the copy: `/api/practice/copy-groww` adds the priced real holdings to the practice account at real buy prices. If it was copied before, the server asks again and the line says so | My Groww portfolio |
| `copy-no` | button | Cancels the copy question. No route | My Groww portfolio |
| `an-import` | button | Import reports: opens the file picker (`an-file`) | Import reports |
| `an-file` | input | A file box (PDF or xlsx, up to 3 MB each). On choosing files it sends each one to `/api/groww-report` (the server keeps table rows only). Not an order, touches nothing at Groww | Import reports |
| `deal-add` | button | Add filter: opens the deal filter popover (`deal-pop`); Esc closes it. No route | Disclosed deals |
| `deals-more` | button | Show 10 more deals. No route (the deals are already in state) | Disclosed deals |
| `orders-more` | button | Show more orders (20 at a time). No route | Order history |
| `scd-run` | button | Refresh: asks `/api/scorecard`, which scores each recommendation against the index | Claude's track record |
| `sc-form` | form | The factor screen form. On submit sends the fields to `/api/screen`; the answer is a background job that the page polls through state | Factor screen |
| `sc-universe` | select | Index to rank. Saved with the form; the factor backtest form also reads this box | Factor screen |
| `sc-top` | input | How many top stocks to show (a number). Saved with the form | Factor screen |
| `sc-run` | button | Run the screen: submits `sc-form`. Disabled when the tool is switched off by the server | Factor screen |
| `sc-export` | button | Export JSON: downloads the last screen result; with none it says "Run a screen first". No route | Factor screen |
| `sc-quality` | input | Checkbox: add ROE, low debt and earnings growth to the screen. Saved with the form | Factor screen |
| `sc-value` | input | Checkbox: add earnings yield and book-to-price. Saved with the form | Factor screen |
| `fb-form` | form | The portfolio backtest form. On submit sends the universe (from `sc-universe`), years and top count to `/api/factor-backtest` as a background job | Backtest the screen as a portfolio |
| `fb-years` | select | Years of history (2, 4, 5 or 9). Read on submit | Backtest the screen as a portfolio |
| `fb-top` | input | How many top stocks to hold (3 to 50). Read on submit | Backtest the screen as a portfolio |
| `fb-run` | button | Run: submits `fb-form`. Disabled when the tool is switched off by the server | Backtest the screen as a portfolio |
| `sl-form` | form | The signal lab form. On submit sends universe, years and horizons 5, 20 and 60 to `/api/signal-lab` as a background job | Signal lab |
| `sl-universe` | select | Index to test. Read on submit | Signal lab |
| `sl-years` | select | Years of history (3, 5 or 9). Read on submit | Signal lab |
| `sl-run` | button | Run: submits `sl-form`. Disabled when the tool is switched off by the server | Signal lab |
| `bt-form` | form | The investor deals backtest form. On submit sends every field to `/api/backtest` as a background job; a typed name in `bt-other` replaces the picked investor | Investor deals backtest |
| `bt-investor` | select | The followed investors (filled from settings). Saved with the form | Investor deals backtest |
| `bt-other` | input | Another investor's name, for one that is not followed; if filled it wins over `bt-investor` | Investor deals backtest |
| `bt-days` | input | Days back (30 to 1500). Saved with the form | Investor deals backtest |
| `bt-h` | input | Horizons in days, a comma list such as 5,20,60. Saved with the form | Investor deals backtest |
| `bt-cost` | input | Round-trip cost in basis points; pre-filled once from the cost model in state. Saved with the form | Investor deals backtest |
| `bt-run` | button | Run backtest: submits `bt-form`. Disabled when the tool is switched off by the server | Investor deals backtest |
| `bt-export` | button | Export JSON: downloads the last backtest; with none it says "Run a backtest first". No route | Investor deals backtest |
| `pa-refresh` | button | Refresh: reloads `/api/paper-accounts` | Paper accounts |
| `lk-form` | form | The look-up form: on submit builds the full ticker for the chosen market and opens the stock card, which asks `/api/lookup` | Look up a stock |
| `lk-market` | select | India, US, UK or Japan. Changing it refreshes the suggestions in the ticker box | Look up a stock |
| `lk-ticker` | input | Ticker or company box with suggestions from `/api/search`; picking a suggestion opens the card at once | Look up a stock |
| `sz-form` | form | On submit asks `/api/size` with ticker, risk percent and max position percent and draws the sizing strip | Position size |
| `sz-ticker` | input | Stock box with suggestions (`/api/search`). Saved with the form | Position size |
| `sz-risk` | input | Risk per trade in percent (0.1 to 5). Read on submit | Position size |
| `sz-max` | input | Max position in percent (1 to 50). Read on submit | Position size |
| `cs-form` | form | On submit asks `/api/costs` for the amount and draws the charge table | Trade cost |
| `cs-amount` | input | Trade amount; also recalculates 300 ms after you stop typing | Trade cost |
| `ks-word` | input | Type HALT to confirm. The kill switch button stays disabled until the box holds exactly HALT | Kill switch |
| `ks-gtt` | input | Checkbox: also cancel the agent's GTT stop-losses. Sent as `cancel_gtt` with the halt | Kill switch |
| `ks-go` | button | Halts trading: sends `/api/kill-switch` with the typed word and the checkbox, shows the report, then reloads health and state. Disabled unless HALT is typed; on Demo the server answers 403 | Kill switch |
| `hl-refresh` | button | Refresh: reloads `/api/health` | Data health |
| `dlg` | dialog | The Settings dialog. Closed by Close, by Esc (the browser) or after a save | Settings dialog |
| `settings-form` | form | Save changes: sends every settings field to `/api/settings`, closes the dialog and reloads state. When the REAL word box (`m-real-word`) is shown, or the page's own check says the save would turn automatic real trading on, the word is required and is sent as `confirm_real`. If the server refuses with its REAL message ("Real Groww orders are switched on..."), the toast shows it and the word box is shown and focused. When the server answers `needs_word` equal to `OFF` the OFF box (`f-off-word`) is shown, empty and focused, with the server's sentence under it; the typed word is emptied and hidden after every failed save and every time the dialog opens, and `confirm_off` is sent only when something is typed. When the server refuses with 403 because trading is stopped (S61), its sentence is shown in a red note beside the Save (`set-stop-note`), followed by "Nothing was saved. While trading is stopped, automatic trading cannot be switched on and a safeguard cannot be switched off; untick that change to save the rest."; nothing is retried. A `warning` in the answer (a change saved but not applied in memory) is shown in the toast in place of "Saved". Changing the market is announced in the toast | Settings dialog |
| `btn-close` | button | Closes the Settings dialog without saving. No route | Settings dialog |
| `f-market` | select | India (NSE and Groww) or United States (paper). Saved with the form; changing it rebuilds the disclosure list | Profile |
| `f-cash` | input | Practice starting cash (a number); applies after a practice reset. Saved with the form | Profile |
| `m-reco` | input | Radio: Recommendations only (auto trade off). Saved with the form | Profile |
| `m-paper` | input | Radio: auto trade on. Reads "Paper trading" (simulated orders) normally; when the saved `.env` has real Groww orders on it reads "Automatic trading" with a REAL MONEY pill and says the orders are real. Saved with the form | Profile |
| `m-real-word` | input | Text box, shown when the saved `.env` has real Groww orders on and automatic trading is chosen (on before or not; with a note when it was already on), and opened if the server asks for the word: type REAL to confirm. Sent as `confirm_real`, never saved | Profile |
| `f-off-word` | input | Text box (label "Type OFF to switch a safeguard off") in a field that stays hidden until the server answers `needs_word` equal to `OFF` (a save that switches a buy filter, the pre-market check, GTT stop-losses off, allows T1 sells or the DDPI confirmation, or switches the market to US); then it is shown and focused with the server's sentence under it. Emptied and hidden each time the dialog opens and closed; sent as `confirm_off` only when something is typed, exactly as typed; never saved | Settings dialog |
| `m-live` | input | Radio, always disabled: Live orders on Groww (REAL MONEY). It cannot be chosen here; live orders are an environment setting on the server | Profile |
| `btn-groww-test` | button | Test Groww connection: `/api/groww-test`, result shown beside the button | Profile |
| `f-investors` | textarea | One investor name per line; sent as one comma list. Saved with the form | Investors |
| `f-source` | select | Disclosure source (bulk and block, insider and so on, or Congress for the US). Saved with the form | Investors |
| `f-bse` | input | Checkbox: include BSE deals. Saved with the form | Investors |
| `f-flows` | input | Checkbox: FII and DII flows. Saved with the form | Investors |
| `f-bands` | input | Checkbox: skip price-band stocks. Saved with the form | Buy filters |
| `f-asm` | input | Checkbox: skip ASM or GSM stocks. Saved with the form | Buy filters |
| `f-results` | input | Checkbox: skip stocks with results due soon. Saved with the form | Buy filters |
| `f-pledge` | input | Checkbox: skip high promoter pledges. Saved with the form | Buy filters |
| `f-email` | input | Email address for recommendations. Saved with the form | Email &amp; alerts |
| `f-webhook` | input | Webhook URL for alerts. Saved with the form | Email &amp; alerts |
| `f-hb` | input | Heartbeat URL, a password-style box; blank keeps the saved one, the word clear removes it. Saved with the form | Email &amp; alerts |
| `f-tg-token` | input | Telegram bot token, a password-style box; blank keeps the saved one, the word clear removes it. Saved with the form | Telegram |
| `f-tg-chat` | input | Telegram chat id; blank keeps the saved one, the word clear removes it. Saved with the form | Telegram |
| `f-tg-on` | input | Checkbox: Telegram alerts. Saved with the form | Telegram |
| `f-tg-cmd` | input | Checkbox: Telegram commands (typed /buy and /sell are practice only). Saved with the form | Telegram |
| `f-dg-am` | input | Checkbox: send the morning email. Saved with the form | Daily emails |
| `f-dg-am-t` | input | Time for the morning email (HH:MM). Saved with the form | Daily emails |
| `f-dg-pm` | input | Checkbox: send the evening email. Saved with the form | Daily emails |
| `f-dg-pm-t` | input | Time for the evening email. Saved with the form | Daily emails |
| `f-dg-writer` | select | Who writes the summary (Claude or rules only). Saved with the form | Daily emails |
| `f-dg-bul` | input | Checkbox: include the bulletin. Saved with the form | Daily emails |
| `f-dg-chart` | input | Checkbox: include charts. Saved with the form | Daily emails |
| `btn-dg-morning` | button | Preview morning: `/api/digest/preview` with kind morning, shown in the email preview dialog. Sends nothing | Daily emails |
| `btn-dg-evening` | button | Preview evening: `/api/digest/preview` with kind evening, shown in the email preview dialog. Sends nothing | Daily emails |
| `dg-summary` | input | Checkbox: build the preview with the written summary (sent as `summary`) | Daily emails |
| `f-gtt` | input | Checkbox: keep a GTT stop-loss for each live holding. Saved with the form; inactive unless live orders are on in the server environment | Stop-losses at Groww |
| `f-ddpi` | input | Checkbox: DDPI is confirmed. Saved with the form | Stop-losses at Groww |
| `f-t1` | input | Checkbox: sell T1 shares. Saved with the form | Stop-losses at Groww |
| `f-tv` | input | Checkbox: add TradingView columns to the screener (unofficial). Saved with the form | Screener |
| `f-integ` | input | Checkbox: run the morning check of the live services. Saved with the form | Live checks |
| `f-integ-claude` | input | Checkbox: include one tiny Claude call in the check. Saved with the form | Live checks |
| `btn-integ` | button | Run integration check: `/api/integration/run`, then polls `/api/integration` every 3 seconds while it runs | Live checks |
| `btn-reset` | button | Forget seen deals: asks the browser to confirm, then `/api/reset` clears seen deals, the recommendation history, the run history and the Live curve; the practice account, the real order history and the stop-loss records are kept | Forget seen deals |
| `dg-dlg` | dialog | The Email preview dialog holding the preview in a sandboxed frame | Daily emails |
| `dg-close` | button | Closes the email preview. No route | Daily emails |
| `sp-drawer` | dialog | The full-screen stock page overlay; a click on the dimmed area or the back button closes it | Stock page overlay |
| `sp-drawer-close` | button | Back to the dashboard: closes the stock overlay. No route | Stock page overlay |
| `dp-field` | select | In the deal filter popover: what to filter on (side, exchange, stock, size, date). Changing it clears the value | Disclosed deals |
| `dp-cancel` | button | Closes the deal filter popover. No route | Disclosed deals |
| `dp-add` | button | Adds the chosen filter chip and redraws the deals; disabled until a value is chosen. No route | Disclosed deals |
| `apr-enable` | form | Only drawn when the paper scorecard is green and live approvals are on. On submit sends `/api/approvals/enable` with the typed word | Approvals |
| `apr-enable-word` | input | Type ENABLE to switch on real orders. Sent as `confirm`; the server checks it | Approvals |
| `apr-form` | form | Saves the budget settings: `/api/approvals/budget`, then `/api/approvals/max-order` (only when the one-order box was changed). A higher budget or one-order limit takes effect after 10 minutes | Approvals |
| `apr-budget` | input | Day budget in rupees (a whole number; round numbers such as 1,00,000 are accepted, `step` is 1). Read on submit | Approvals |
| `apr-confirm` | input | Type RAISE, needed only when raising the budget. Sent as `confirm` | Approvals |
| `apr-confirm-pct` | input | Type RAISE, needed only when raising the one-order limit (it then takes effect after 10 minutes). Sent as `confirm` with `/api/approvals/max-order`; the per-order limit is sent only when its box was changed | Approvals |
| `apr-pct` | input | Largest single order as a percent of budget, up to 20. Read on submit | Approvals |
| `se-type` | select | Stop-loss kind in the practice stop editor (a row in the positions table). Changing it redraws the editor | Practice portfolio |
| `se-value` | input | Stop price or percent in the stop editor, shown for fixed and percent kinds. Sent when Save is pressed | Practice portfolio |
| `sp-qty` | input | Shares to sell in the What if I sell? panel; each change asks `/api/practice/sell-preview` again | Practice portfolio |
| `sp-held` | input | Checkbox: held more than a year (tax rate). Changing it re-runs the preview and is remembered for the sale | Practice portfolio |
| `mc-limit` | input | Loss limit in percent (1 to 95) for the stress test; kept in this browser and used to redraw the breach line. No route | Investor deals backtest |
| `sz-use` | button | Drawn only on Demo after a sizing: copies the ticker and shares into the paper order form and jumps to it. No route; you still press Place paper order | Position size |
| `ins-more` | button | Shows all insider buys or the top 10 again. No route | Promoter and director buying |
| `bm-more` | button | Shows all fund deals or the top 10 again. No route | Funds buying and selling |

index.html: 85 controls without an id

These 85 are found by script through a class, a `data-*` attribute, a tag name or their position. Most are drawn inside template strings, so the list below counts them as the scan does (a control inside a code comment is counted too: the comment that begins "the Research card's own <details> sections").

- By `data-*` attribute in the page text (static buttons):
  - `data-side` buy and sell, two buttons in the paper order form: switch Buy or Sell and relabel Place paper order. No route.
  - `data-ptype` market and limit, two buttons: switch Market or Limit, showing the limit and validity boxes. No route.
  - `data-basis` current and invested, two buttons: switch the Portfolio analysis basis, kept in this browser. No route.
  - `data-ov` trades and all, two buttons: switch Order history between Trades and All orders, kept in this browser. No route.
  - `data-ws-go` seven buttons, the phone bottom bar: each opens one workspace tab. No route.
  - `data-set-jump` ten chips in the Settings dialog: each scrolls the dialog to a section (appearance, profile, investors, filters, alerts, Telegram, emails, stops, screener, checks); on Demo only the appearance chip is shown. No route.
  - `data-theme-choice` dark, light and auto: set the theme, kept in this browser (`common.js`, the `theme` block). No route.
  - `data-density` comfortable and compact: set table row spacing, kept in this browser. No route.
  - `data-text` normal and large: set text size (a zoom of about 15 percent), kept in this browser. No route.
  - `data-layout` tabs and sections: set the page layout, kept in this browser. No route.
- By class (static):
  - Three `small` submit buttons of the Look up, Position size and Trade cost forms: Look up, Size it and Calculate. They submit `lk-form`, `sz-form` and `cs-form`; routes `/api/lookup`, `/api/size`, `/api/costs`.
  - `more-toggle`: opens or closes the Data health note. No route.
  - `primary` submit: Save changes, submits `settings-form` (`/api/settings`).
- By tag and position: three `details` cards with `data-anchor` screen, signal-lab and backtest (the `details class="card coll"` elements): the collapsible Factor screen, Signal lab and Investor deals backtest cards; the workspace jump opens them. No route. The one in the comment described above is not a real control.
- Drawn by the script (template strings), found by `data-*`:
  - `data-deal-filter` (drawn by `renderDealFilter`): the All chip and one chip per followed investor in the Disclosed deals filter. Toggles the filter, kept in this browser and in the address. No route.
  - `data-since-go` (`renderNeeds` and `renderSince`): the chips in What needs you today and Since your last visit; each jumps to a tab or section. No route.
  - `data-apr` approve, review, reject, disable and cancel-max (cancel-max, shown while a per-order raise waits: posts the current per-order percent to `/api/approvals/max-order`, which cancels the raise, no word needed) (`aprOfferRow` and `renderApprovals`), in Approvals. Review and approve: `/api/approvals/review` shows the checks. Place real or practice order: `/api/approvals/approve`, shown only after a passing review, never one step. Reject: `/api/approvals/reject`. Disable (back to the practice run): `/api/approvals/enable` with enabled false.
  - `data-dfil-remove` (`renderDealChips`): removes one deal filter chip. No route.
  - `data-dp-val` (`paintPop`): a value choice inside the deal filter popover. No route.
  - `data-order` (`renderRecs`): Paper buy or sell on a Demo recommendation. Asks the browser to confirm, then `/api/order`.
  - `data-dismiss` (`renderRecs`): `/api/dismiss` hides a recommendation. `data-restore` (`renderRecs`): `/api/restore` brings it back from the Dismissed list.
  - `data-run-key` (`renderRuns`): folds or unfolds a group of quiet checks in Recent runs. No route.
  - `data-close` (the holdings table in `render`): Close on a practice position. Asks the browser to confirm "Sell the whole paper position", then `/api/close`.
  - `data-stop-edit`, `data-stop-save`, `data-stop-cancel` (`stopBtn` and `stopEditorRow`): open the stop editor on a practice position, save with `/api/stop`, or cancel.
  - `data-sell-open` (`sellBtn`): What if I sell? on a practice or Groww holding, drawn on the Demo page only; opens the panel (the preview is `/api/practice/sell-preview`). `data-sell-confirm` (`sellActions`): moves to the confirm step. `data-sell-do`: Yes sell, sends `/api/practice/sell`. `data-sell-back` and `data-sell-close`: go back or close. A disabled button, "Copy your portfolio first", shows when no practice copy of a Groww holding exists.
  - `data-open-full` (`renderMyPortfolio`, `renderLookupCard`, `renderForeignCard`): Open full view; opens the stock page overlay (`/api/stock`, `/api/candles`, `/api/news` and others, see the scripts section).
  - `data-size-it` (`renderLookupCard`): Size it from the Look up card; fills `sz-ticker` and submits `sz-form`.
  - `data-h` (`renderSignalLab`): the horizon tabs of the Signal lab result (5, 20 or 60 days). No route.
  - `data-lo-cancel` (`renderLimitOrders`): Cancel on a waiting practice limit order, `/api/order/cancel`.
  - `data-bm-side` (`renderFunds`): All, Buys or Sales chips on Funds buying and selling. No route.
- Drawn by the script, found by class only: the submit buttons of `apr-enable` (Enable) and `apr-form` (Save) in Approvals, and the `details` sections `apr-recent`, `apr-gate`, `apr-settings` in Approvals, `rec-why` and `rec-dismissed` in Recommendations, `pa-more` in Paper accounts, and two plain `details class="sub"` sections (the dropped-stocks note and the index-change note, drawn in the factor backtest result). All only open or close text; no route.

## replay.html

| Control id | Kind | What it does | Feature it belongs to |
|---|---|---|---|
| `btn-palette` | button | Opens the command palette (`palette.js`, same as Ctrl K) | Command palette |
| `btn-settings` | button | Goes to `/?settings=appearance`, the Live page's Settings on Appearance (`common.js`, the settings button handler). No route | Theme switch |
| `new-form` | form | Start replay: sends the fields to `/replay/api/trials`, waits for the background job (`/replay/api/job/{id}`) and opens the new replay. No confirm | New replay |
| `n-name` | input | Name of the replay (required, up to 40 characters). Saved with the form | New replay |
| `n-start` | input | Start date (a date box limited to the earliest and today from `/replay/api/meta`). Saved with the form | New replay |
| `n-cash` | input | Practice money in rupees (at least 10000). Saved with the form | New replay |
| `n-universe` | select | Index the agent picks from; filled from `/replay/api/meta`. Saved with the form | New replay |
| `n-top` | input | How many stocks the agent holds (1 to 30). Saved with the form | New replay |
| `n-div` | select | Dividends: reinvest or take as cash. Saved with the form | New replay |
| `n-submit` | button | Start replay: submits `new-form`; disabled while the job runs | New replay |
| `b-home` | button | All replays: goes back to the list (clears the address hash). No route | Replay controls |
| `b-end` | button | End replay: asks the browser to confirm, then `/replay/api/trial/{slug}/end`; the replay becomes read-only and the scorecard shows | Replay controls |
| `ro-form` | form | Order on the replay day: sends `/replay/api/trial/{slug}/order` with symbol, side and amount or shares. Fills at the replay day's close. No confirm step for a buy; Place is the action. Disabled when the replay has ended | Order on |
| `ro-symbol` | input | Ticker or company box with suggestions and the price line (`/replay/api/trial/{slug}/lookup`). Saved with the form | Order on |
| `ro-amount` | input | Amount in rupees. Saved with the form; if shares are filled the shares win | Order on |
| `ro-qty` | input | Number of shares. Saved with the form | Order on |
| `ro-autostop` | input | Checkbox: auto-sell at my trailing stops. Sends `/replay/api/trial/{slug}/auto-stop` at once on change | Order on |
| `tl-years` | input | Years of history (1 to 5) for the tool buttons below. Read when a tool runs | Tools as of today |
| `rl-form` | form | On submit looks up the ticker as of the replay date (`/replay/api/trial/{slug}/lookup`, then `/replay/api/trial/{slug}/news`) | Look up a stock |
| `rl-ticker` | input | Ticker or company box with suggestions; picking one looks it up. Also read by Ask Claude | Look up a stock |
| `rz-form` | form | On submit asks `/replay/api/trial/{slug}/size` with ticker, risk and max percent | Position size |
| `rz-ticker` | input | Stock box with suggestions. Saved with the form | Position size |
| `rz-risk` | input | Risk per trade in percent of equity. Read on submit | Position size |
| `rz-max` | input | Max position in percent of equity. Read on submit | Position size |
| `rc-form` | form | On submit asks `/replay/api/trial/{slug}/cost` for the amount | Trade cost |
| `rc-amount` | input | Trade amount. Saved with the form | Trade cost |
| `ask-btn` | button | Ask Claude: `/replay/api/trial/{slug}/ask`, with the looked-up ticker if any; disabled without a Claude key or after the replay ends. The answer may use hindsight, and the page says so | Ask Claude about this day |

replay.html: 11 controls without an id

- By `data-*` attribute (static): `data-step` week, month and year: +1 week, +1 month, +1 year; each sends `/replay/api/trial/{slug}/step`, waits for the job, then reloads. Disabled once the replay ends (Replay controls).
- `data-side` buy and sell: the Buy and Sell switch in the order form; no route (Order on).
- `data-tool` signal_lab and factor_backtest: Run signal lab and Run factor backtest; send `/replay/api/trial/{slug}/tool` (a background job) and then load `/replay/api/trial/{slug}/tools` (Tools as of today).
- By class: the `primary small` submit: Place, submits `ro-form` (Order on). Three `small` submits: Look up, Size and Calculate, which submit `rl-form`, `rz-form` and `rc-form` (Look up a stock, Position size, Trade cost).
- Created by `replay.js` and found by `data-*` (not in the scan): see "Controls created by scripts".

## screener.html

| Control id | Kind | What it does | Feature it belongs to |
|---|---|---|---|
| `btn-palette` | button | Opens the command palette (`palette.js`, same as Ctrl K) | Command palette |
| `btn-settings` | button | Goes to `/?settings=appearance`, the Live page's Settings on Appearance (`common.js`, the settings button handler). No route | Theme switch |
| `sc-allcols` | button | All columns: toggles between the default and all columns, kept in this browser. No route | Row density and columns |
| `sc-export` | button | Export CSV: downloads the rows as shown (the visible columns, current sort and filters) as a file; disabled with no rows. No route | Export CSV |
| `sc-universe` | select | The index or universe to load; changing it clears the preset and loads `/api/screener?universe=` | Markets and universes |
| `sc-filtersbtn` | button | Filters (the phone's bottom sheet): opens or closes the filter sheet. No route | Filters |
| `sc-export2` | button | The phone's Export CSV icon: clicks `sc-export`. No route of its own | Export CSV |
| `sc-q` | input | Search by name or ticker; filters the loaded rows as you type. No route | Filters |
| `sc-addbtn` | button | + Add filter: opens or closes the add-filter popover (`sc-pop`). No route | Filters |
| `sc-clear` | button | Clear all: removes the filters and the search. Shown only when there is something to clear. No route | Filters |
| `sc-save` | button | Save view: reveals the name box. No route | Presets |
| `sc-savename` | input | Name for the view (up to 40 characters); Enter saves, Esc cancels | Presets |
| `sc-saveok` | button | Saves the current universe, filters and sort as a view in this browser (up to a fixed number). No route | Presets |
| `sc-sheet-close` | button | Closes the phone filter sheet. No route | Filters |
| `sc-sheet-show` | button | Show stocks: closes the sheet so the table shows. No route | Filters |
| `sc-sortkey` | select | The phone card layout's sort column. No route | Row density and columns |
| `sc-sortdir` | button | Flips the sort between ascending and descending. No route | Row density and columns |
| `sc-pop` | form | The add-filter popover. On submit checks the value is valid (else a toast says to enter a number) and adds the filter chip. No route | Filters |
| `af-col` | select | The column to filter on; changing it redraws the popover | Filters |
| `af-val` | input | The value to compare (a number or text) | Filters |
| `af-val2` | input | The second value, for a between filter | Filters |
| `af-cancel` | button | Closes the popover without adding. No route | Filters |

screener.html: 5 controls without an id

- By `data-*` attribute (static): `data-density` comfortable and compact: set the row spacing, kept in this browser (Row density and columns). `data-bool` yes and no: the Yes or No choice for a yes-or-no filter (Filters). No route for either.
- By class: the `sc-btn sc-accent` submit: Add filter, submits `sc-pop` (Filters).
- Created by `screener.js` and found by `data-*` or class (not in the scan): see "Controls created by scripts". The only route the page calls is `/api/screener`.

## Controls created by scripts

These controls are not written in the three HTML files, so the test does not scan them. They are the important ones; each is built in the file named. Row clicks and the like that are not buttons are left out.

### `palette.js` (the command palette, on every page)

| Control id | Kind | What it does | Feature it belongs to |
|---|---|---|---|
| `palette` | dialog | The search dialog, built the first time it opens. A click on the dimmed area closes it | Command palette |
| `pal-close` | button | Closes the palette (labelled Esc). No route | Command palette |
| `pal-input` | input | Search box (a combobox). Stock search asks `/api/search`; commands are matched in the page. Choosing a stock moves to a second step of actions (look up, size, chart, practice buy and so on) | Command palette |
| `pal-read-news` | button | Read the news chip: closes the palette and runs the Ask read-only action that reads today's news aloud (`/api/news/today`) | Ask bar and voice |
| `pal-mic` | button | Speak a command: starts the microphone where the browser supports it; the sentence goes through the same Ask as a typed one (`/api/ask`). Practice buy only opens the practice order form pre-filled; you still press Place and confirm | Ask bar and voice |

### `ask.js` (the small answer card used by the palette)

| Control id | Kind | What it does | Feature it belongs to |
|---|---|---|---|
| `ask-x` (class, no id) | button | Close: stops reading and hides the card. No route | Ask bar and voice |
| `data-ask` pause and stop (no id) | button | Pause or stop the spoken answer. No route | Ask bar and voice |
| `ask-alt` (class, no id) | button | Not it? Another match for the name that was heard; runs the same read-only action on that stock | Ask bar and voice |

### `voice.js` (the bottom Ask bar, and the one inside the Look up card)

| Control id | Kind | What it does | Feature it belongs to |
|---|---|---|---|
| `va-bar` (form, no id) | form | The bottom bar "Ask about your market" (and "Ask about TICKER" inside Look up). On submit sends the sentence to `/api/ask`, which returns one read-only action | Ask bar and voice |
| `va-input` (input, no id) | input | The question box, up to 300 characters; a second one sits in the answer card | Ask bar and voice |
| `va-mic` (button, no id) | button | Tap to talk, only where the browser has speech recognition. Space does the same | Ask bar and voice |
| `va-ic` Voice, Read answers aloud, Close (buttons, no id) | button | Open the voice menu (pick a voice and Test voice), mute or unmute spoken answers (kept in this browser), close the card | Ask bar and voice |
| `va-chip` (buttons, no id) | button | Follow-up chips under an answer, such as Play again | Ask bar and voice |
| `va-btn` Try again, Type instead (buttons, no id) | button | After an error: retry the last question, or switch to typing | Ask bar and voice |

### `stockpage.js` (the stock page overlay and the Look up card)

| Control id | Kind | What it does | Feature it belongs to |
|---|---|---|---|
| `data-tab` overview, technicals, news (no id) | button | The page's tabs; left and right arrow keys move along them | Stock page overlay |
| `data-exch` NSE and BSE (no id) | button | Switches the exchange and reloads `/api/stock` for that exchange | Stock page overlay |
| `data-practice` buy and sell (no id) | button | Practice buy or Practice sell: hands over to the host page, which opens the practice order form pre-filled (on another page it goes there). It sends no order | Stock page overlay |
| `data-fin-kind` quarterly and yearly, `data-fin-idx`, `data-sh-idx` (no id) | button | Financials and shareholding chips that change which figures show. No route | Stock page overlay |
| `data-open` (no id) | button | A similar stock in the list: loads that stock into the page | Stock page overlay |
| `data-range`, `data-mode`, `data-tog`, `data-exch` chips (`common.js`, the chart controls, no id) | button | The chart's range, mode and indicator chips; candles come from `/api/candles` | Stock page overlay |

### `replay.js` and `screener.js`

| Control id | Kind | What it does | Feature it belongs to |
|---|---|---|---|
| `data-open` (no id, `replay.js`) | button | Open on a row of Your replays: sets the address to that replay | Your replays |
| `data-sell` (no id, `replay.js`) | button | Sell on a replay holding: asks the browser to confirm "Sell all ... at the replay day's close", then `/replay/api/trial/{slug}/order` | Your portfolio |
| `data-copy` (no id, `replay.js`) | button | Copy on an agent pick: fills the order form with that stock as a buy | Agent's picks as of today |
| `data-deal-filter`, `data-deal-stock` (no id, `replay.js`) | button | Investor filter chips on the replay's deals, and a click on a deal that fills the order form | Disclosed deals |
| `rl-size` | button | Position size under a look-up result: fills `rz-ticker` and submits `rz-form` | Look up a stock |
| `rz-use` and `rc-use` | button | Use in order: copies the size or the amount into the order form. No route | Position size |
| `data-market` (no id, `screener.js`) | button | The India, US, UK and Japan tabs; switch the market and its universes | Markets and universes |
| `data-preset` and `data-del` (no id, `screener.js`) | button | A built-in or saved view chip, and Delete on a saved view | Presets |
| `data-op` (no id, `screener.js`) | button | The comparison choice in the add-filter popover (greater than, between and so on) | Filters |
| `data-sort` (no id, `screener.js`) | button | A column heading: sorts by it, a second press flips the direction | Row density and columns |
| `data-dr` prev, next and close (no id, `screener.js`) | button | The stock details drawer: previous, next and close | Stock details drawer |

## Keyboard shortcuts

| Keys | Where it works | What it does | Bound in |
|---|---|---|---|
| Ctrl K or Cmd K | Every page | Opens or closes the command palette | `palette.js`, the document `keydown` handler (Ctrl or Cmd with K) |
| Up and Down, Enter, Home and End, Backspace, Esc | In the palette | Move through results, choose, jump to first or last, step back out of the action step, close | `palette.js`, `onKey`; Esc is the browser's own dialog close |
| Tab and Shift Tab | In the palette | Keep focus inside the box and the close button | `palette.js`, `onTab` |
| Space | Every page with the Ask bar, when no field or button is focused and no dialog is open | Start or stop listening with the microphone | `voice.js`, the document `keydown` handler (Space) |
| Esc | Ask bar answer card | Close the card | `voice.js`, the answer card `keydown` handler and the document `keydown` handler |
| Esc | Palette answer card | Stop reading and hide the card | `ask.js`, the answer card `keydown` handler |
| Left and Right arrows | Live page workspace tabs | Move to the previous or next tab | `index.html`, the `keydown` handler on `ws-tabs` |
| Arrows, Space and Enter | Live and Demo switch in the header | Move between Live and Practice and choose it | `index.html`, the `keydown` handler on the `pf-switch` header switch |
| Esc | Live deal filter popover | Closes it and returns focus to Add filter | `index.html`, the document `keydown` handler beside `closePop` |
| Up and Down, Enter, Esc, Tab | Under every ticker box with suggestions | Move through suggestions, choose one, close the list | `common.js`, the `keydown` handler on the ticker box |
| Left and Right arrows | Stock page overlay tabs | Move between Overview, Technicals and News | `stockpage.js`, `onKey` |
| Enter and Space | Stock page overlay, a financials cell | Same as a click | `stockpage.js`, `onKey` |
| Enter and Space | Screener, a row or a card | Opens or closes that stock's details drawer | `screener.js`, the `keydown` handlers on `sc-cards` and `sc-rows` |
| Enter and Esc | Screener, the Name this view box | Enter saves the view, Esc cancels | `screener.js`, the `keydown` handler on `sc-savename` |
| Esc | Screener | Closes, in this order, the add-filter popover, the phone filter sheet, the details drawer | `screener.js`, the document `keydown` handler |
| Tab and Shift Tab | Screener filter sheet and details drawer | Keep focus inside while it is open | `screener.js`, the `keydown` handlers on `sc-sheet` and `sc-drawer` |
| Esc | Any dialog (Settings, Email preview, stock overlay) | The browser closes the open dialog | Native dialog behaviour, not bound in the scripts |

`replay.js` binds no keys of its own: on the Replay page only the shortcuts from `palette.js`, `voice.js` and `common.js` apply.
