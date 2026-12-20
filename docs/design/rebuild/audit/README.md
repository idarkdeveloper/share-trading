# Audit of the current dashboard: what you need to know

This page summarises four lists in this folder: `api.md` (the routes), `features.md`, `controls.md` and `safety.md`. Open a list only for detail. A "route" is one address the dashboard answers, such as `/api/state`. A "control" is a button, box, menu or switch on a page. Baseline screenshots of the current screens are in `docs/design/rebuild/baseline/`. Nothing was built or removed, except the one change under "Changed during the audit". Terms used below: the kill switch is the file `state/HALT` that stops all trading when set; `AUTO_TRADE` is the setting that lets the agent place orders by itself; `.env` is the settings file the agent and dashboard read; Docker is a way of running the services in sealed containers.

## The counts

- Routes: 61 rows in `api.md`.
- Features: 107 rows in `features.md`, covering 103 different names (four features, such as Look up a stock, appear once for the main page and once for Replay). Each has a destination; nothing is dropped.
- Controls in the three page files: 193 have an `id` (a name the page can find them by): 144 on the main page, 27 on Replay, 22 on Screener. 101 have no `id`: 85, 11 and 5. That is 294 (stage 9 added the main page's `f-off-word` and `apr-confirm-pct`, and one more control without an `id`). Separately, `controls.md` lists 31 more that scripts create while the page runs (such as the search palette, the Ask bar, the stock page, and some on Replay and Screener).
- Safety rules: 66 in `safety.md`, S1 to S66 (stage 9 added S61 to S66: stopped means no new risk, the word `OFF`, the approvals while stopped, the alert address checks, honest health, and the phone side gaining no settings power).
- Screenshots: 18, which is nine views at two widths: the main page's seven tabs, Replay and Screener.

## Things the design's table does not name

Each has been given a home, which the rebuild must confirm.

- What needs you today, and Since your last visit: Overview.
- The Stop at Groww column on each holding: Portfolio. The design lists the Stop-losses at Groww setting, not the column.
- The Demo banner, Copy into practice account, What if I sell? and the practice stop editor: Deals and orders, with the practice portfolio.
- Order history notes (Why, Worst dip, Exit) and the Trades or All orders switch: Deals and orders.
- The friction banner (warns when the practice Forward test account trades too expensively to trust; home: Strategy lab) and the integration check banner (home: System health). Both must show on every destination.
- The stock page overlay, the Look up card and their practice Buy and Sell hand-offs: AI research.
- Deal filter chips and the investor filter, remembered in this browser and in the address: Deals and orders.
- Screener's stock details drawer, saved views and TradingView column setting: Screener.
- Replay's Scorecard, Deals you could have followed, blind-ticker test line and hindsight warning: Replay.
- The footer disclaimer: its words "Paper trading only." are hidden when the saved settings have real orders on or the page mode is live, so the new screens must not show them when real orders can be on: Shell.
- Page loader, poll stamp, command palette, installable-app files, auto refresh and the Live and Demo switch: Shell (what every screen shares). The Ask bar and voice: AI research.
- Settings text size, layout (tabs or one page) and row density: System health, under Appearance. The design names only Appearance.
- Routes no page calls: `/api/jobs`, `/api/orders` and `/api/quote`. A search of `trading_agent/ui/` finds no call; `/api/quote` appears only in a code comment. The stage 2 plan's bridge does read the method behind `/api/orders`. Also, `/api/freshness` is called by the main page (Live and Demo) only, not by every page.

## Candidates to drop

Nothing is dropped without you. These look little used or duplicated.

- The Layout switch (Tabs or One page), with its bottom bar and section list: three ways to move around one page.
- Export JSON on the Factor screen and on the Investor deals backtest. No other page reads the files.
- The Open in Screener link on the Factor screen. Screener already has the factor-screen preset.
- Telegram commands (typed /buy and /sell are practice only; a real order offered in the chat can be placed there with Review and Place) and the heartbeat URL (an address the agent pings to show it is alive). You set them here but the server runs them.
- The offline sample dashboard (`ui --demo`), a second Demo page kept for screenshots and tests.
- In Replay: Auto-sell at my trailing stops, and Ask Claude about this day. Claude's answers about a past date may use hindsight.
- The three routes above that no page calls.

## Rules that only the browser enforces

For these three, the server would accept the action if a different screen sent it. If the new screens forgot the rule (S54, which used to be on this list, is now guarded by the server: see the next section):

- S45, the command palette never sends an order. A new search bar could post a practice order to `/demo` (the Live page refuses). The harm is a surprise practice order, never a real one.
- S46, browser confirms. A stray click would place a practice order or close a whole practice position. "Forget seen deals" would erase the seen deals, recommendation history and Live account curve with no way back. A Replay sell-all would sell everything at the day's close. Ending a Replay would make it read-only for good. None touches real money.
- S47, in-page confirm panels. One click would sell the practice position, wipe the practice account and copy your Groww holdings over it, or reset it to starting cash and delete its saved orders. Practice only.

## Safeguards the server now guards (S54)

- S54, safeguards that Settings can change with one save. Moving one to its less safe position would remove a safeguard on real orders. Before stage 9 the server did not check this; now it asks for the typed word `OFF` for each of these moves and refuses them while trading is stopped (S61, S62): the four buy filters (price band; ASM/GSM, the exchange's extra-surveillance lists; results blackout, no buying just before results; pledges, shares pledged by promoters), the integration check (a daily test that Groww and the data work) and the two Groww stop and sell settings (`GROWW_GTT_STOPS`, `GROWW_SELL_T1`). Switching the market to US removes all the Indian filters and the integration check. Ticking `GROWW_DDPI_CONFIRMED` (you have given Groww the sell authority, DDPI) removes the check before a real sell. The server needs the word `REAL` for any save that leaves automatic real trading on, which includes the save that switches it on; the word `OFF` is now also needed for the safeguard moves above (S62). The word `REAL` is the one rule here that can touch real money.

## Safety rules with no test, or a test that covers only part

No test: S15, S17, S19, S21 (routes the kill switch should refuse; one generic check does it, but no test posts to them while halted), S28 (nothing else can release the kill switch), S42 (guard that dashboard orders only go to the practice simulator), S43 (filter warning and override on a practice buy), S46 (the browser confirms).

Test covers only part, as each row says:

- S11: the report import is tested by calling the method, not through a web request (HTTP).
- S13: the `/demo` refusal is tested; the offline-sample refusal is read from code.
- S14: settings and isolation are tested, not the kill switch on the sample.
- S32: the budget cut-down at offer time has no test of its own.
- S47: only the sell confirm text, not the two resets.
- S53: the test uses a stand-in for the buy blocks, so the real wiring is untested.
- S54: the Windows reading of a file is covered by the pure judge's tests, not by running a watch on Windows.
- S64, S65, S66: see their rows (text checks only; one current behaviour awaiting your decision (skipped steps count as a pass); the phone scan proves absence of names only).
- S56: covers the response headers and the font list, not the other fixed file lists.
- S60: checks the state the practice page reports, not an attempted order.

## Where the audit contradicts the design

The design is `docs/superpowers/specs/2026-12-14-idev25-rebuild-design.md`.

1. **How the mode is worked out.** The design's Modes table (lines 175 to 182) has six badges and says the text comes from `live_approval.effective_mode` and the halt file (lines 184 to 185, "near line 937"). The dashboard's state function (`App.snapshot()`) gives only three values: `live` when real orders and the Groww broker are on, else `paper` when `AUTO_TRADE` is on, else `recommend` (`trading_agent/ui.py` lines 947 to 952). Real orders on with `AUTO_TRADE` off and approvals off is `live` there, but "Recommendations only" in the design (line 177). Its mode value never says dry run (the Approvals card has its own practice-run state, labelled "PRACTICE RUN", `index.html` near line 880, which that mode value does not carry) and the halt state is a separate `halt` field (`ui.py` line 1028).
2. **The bridge and Groww.** The design says the bridge (the new background service that prepares the phone's files) never logs in to Groww, answers look-ups from the free price source and stored data, and has a test that it calls nothing that logs in (lines 319 to 325 and 334 to 336). The design names no methods, but the stage 2 plan lists the dashboard functions the bridge will call, and two of them reach Groww (`docs/superpowers/plans/2026-12-14-rebuild-2-way-in.md` line 297):
   - `snapshot()` reads `self.broker` (`ui.py` line 909). That goes through `make_broker`, `make_groww` and `resolve_groww_token` (`trading_agent/runner.py` lines 224 to 230, 95 to 96 and 60 to 81). When the login is by API key and secret, or by TOTP (a code made from a shared secret), it can ask Groww for a new login token once the saved one has expired, even with real orders off. A ready-made `GROWW_ACCESS_TOKEN` in the settings avoids this (`runner.py` lines 72 to 73). Each token counts against Groww's daily login limit. Under the kill switch no token is requested (`runner.py` lines 69 to 71).
   - `lookup()` builds the same broker: `self.broker.latest_price(ticker)` (`ui.py` line 1267) and `self.holding()` (`ui.py` lines 1281 and 1352 to 1353).
   So the plan contradicts the design, and must be corrected before stage 2 is built. `api.md` calls `/api/state` read only, true of what it changes. Also, `deals()` and `names()` on the plan's list are not the handler of any route, so `api.md` has no field list for them.
3. **"The frontend never writes the live-order switches" (design line 277).** The dashboard never writes `GROWW_LIVE_ORDERS` (S40). It does write `AUTO_TRADE`, which with real orders on makes the agent place real orders itself (S52, guarded by the word `REAL`), and it has an Enable button for real approved orders (S24, S38). If those count as live-order switches, the design is wrong about the current dashboard and must say whether the new one keeps them.

## What the design does not say

These are gaps, not contradictions.

- **The Holdings tab.** The dashboard now has seven tabs, Holdings the newest (`features.md` line 13). The design lists sections, not tabs (lines 253 to 262), and every Holdings card has a home in Portfolio. Nothing is lost.
- **Confirmation before a safeguard is switched off.** The design's "Rules for every laptop screen" (lines 267 to 279) asks for none, and its "no settings changes from the phone" (line 42) is a non-goal, not a claim that laptop Settings are safe. Since stage 9 the server asks for the typed word `OFF` and refuses such a move while trading is stopped (`safety.md` S54, S61, S62).

## Changed during the audit

One product change was made: you approved fixing the Order mode setting in Settings (`safety.md` row S52; `docs/runbook.md`, section 3, the safety switches table). As built, the rule is stricter than first described, and this was reported to you.

- Any Settings save that leaves automatic real trading on needs you to type `REAL`: turning it on, and every other change while it stays on. A save that changes nothing, or turns it off, needs no word. Without the word nothing is saved.
- A failed or refused save can no longer erase the settings file. The new file is written aside and swapped in whole, so on failure the old one stays as it was.
- Limits. The check reads only the `.env` file the dashboard uses, not values set in the service's own environment or the `--auto-trade` flag. Under Docker the dashboard has no `.env`, so a save never reaches the agent. The dashboard and agent must share one `.env`, and a change applies at the next agent start. It covers Groww only. The save lock covers one running dashboard, so a hand edit or a second dashboard at the same moment is not covered. A save replaces the file, so its owner can change and any second name pointing at the same file (a hard link) stops pointing at it. A settings file that is not in the standard text encoding (UTF-8) is refused.

## Questions only you can answer

Answered on 2026-12-14: question 1, yes, the new dashboard keeps both controls, guarded as today; question 2, no, the phone's bridge does not use the Groww login. The other questions are still open.

1. Should the new dashboard still be able to switch on automatic real trading (`AUTO_TRADE`) and to press Enable for real approved orders? The design says the frontend never writes the live-order switches, but the current one does both. Answer, switch by switch:
   - Automatic real trading: if the new Settings screen leaves it out, it can still be switched on by editing `.env` by hand or with the `--auto-trade` option when the agent starts.
   - Enable: if the new Approvals screen leaves it out, the dashboard's Enable card is the only supported way to switch real approved orders on today (it checks the paper scorecard and the typed word ENABLE). Editing `"live_enabled": true` into `state/live_approval.json` by hand also switches them on, when `LIVE_APPROVAL` and `GROWW_LIVE_ORDERS` are on, and skips those checks. Either a new command is written first, or the new screen keeps the control.
2. May the phone's bridge use the Groww login (through `snapshot` and `lookup`), or must it avoid those functions? Answer: the stage 2 design, and how fresh the phone's figures can be.
3. May any "candidate to drop" go, and which? Answer: those features get no new screen and the rebuild shrinks; otherwise all 103 named features are rebuilt.
4. When automatic real trading is off, should the new Settings ask you to confirm before switching off a safeguard (S54)? Answered yes in stage 9: the typed word `OFF`, checked by the server (S62).
5. Should the kill switch also refuse Enable, raising the budget and the per-order limit (S24)? Answered yes in stage 9: all three are refused while halted (S63).
