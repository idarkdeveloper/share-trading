# Audit of the current dashboard: what you need to know

This page is the short version of four lists in this folder: `api.md` (the routes), `features.md`, `controls.md` and `safety.md`. Read this page first. Open a list only when you want the detail. A "route" is one address the dashboard answers, such as `/api/state`. A "control" is a button, box, menu or switch on a page. Baseline screenshots of the current screens are in `docs/design/rebuild/baseline/`.

Nothing was built or removed. One product change was made, described under "Changed during the audit".

## The counts

- Routes: 61 rows in `api.md`.
- Features: 105 rows in `features.md`. Each has a destination in the new design. Nothing is dropped.
- Controls: 191 have an `id` (a name the page can find them by): 142 on the main page, 27 on Replay, 22 on Screener. A further 100 have no `id`: 84, 11 and 5 on the same three pages. Together that is 291.
- Safety rules: 60 in `safety.md`, numbered S1 to S60.
- Screenshots: 18 in `docs/design/rebuild/baseline/`. That is nine views at two widths. The nine views are the main page's seven tabs, Replay and Screener.

## Things the design's table does not name

The design's table of destinations does not mention these. Each has been given a home, which the rebuild must confirm.

- What needs you today, and Since your last visit: Overview.
- The Stop at Groww column and the Stop-losses at Groww setting: Portfolio. The design lists the setting but not the column on each holding.
- The Demo banner, Copy into practice account, What if I sell? and the practice stop editor: Deals and orders, with the practice portfolio.
- Order history notes (Why, Worst dip, Exit) and the Trades or All orders switch: Deals and orders.
- The friction banner (warns when the Forward test account trades too expensively to trust; home: Strategy lab) and the integration check banner (home: System health). Both must show on every destination, not only where they live today.
- The stock page overlay, the Look up card and the practice Buy and Sell hand-offs from them: AI research.
- Deal filter chips and the investor filter, which the page remembers in this browser and in the address: Deals and orders.
- Screener's stock details drawer, saved views and the TradingView column setting: Screener.
- Replay's Scorecard, Deals you could have followed, the blind-ticker test line and the hindsight warning: Replay.
- Page loader, poll stamp, command palette, Ask bar and voice, installable-app files, auto refresh and the Live and Demo switch: Shell (what every screen shares), except the Ask bar and voice, which go to AI research.
- Settings text size, layout (tabs or one page) and row density: System health, under Appearance. The design names only Appearance.

## Candidates to drop

Nothing is dropped without you. These look little used or duplicated.

- The Layout switch (Tabs or One page), with its bottom bar and section list. It is three ways to move around one page.
- Export JSON on the Factor screen and on the Investor deals backtest. No other page reads those files.
- The Open in Screener link on the Factor screen. Screener already has the factor-screen preset.
- Telegram commands (practice only) and the heartbeat URL. You set them here, but the server runs them, not the page.
- The offline sample dashboard (`ui --demo`). It is a second Demo page kept for screenshots and tests.
- In Replay: Auto-sell at my trailing stops, and Ask Claude about this day. Claude's answers about a past date may use hindsight.
- Three routes that no page calls: `/api/jobs`, `/api/orders` and `/api/quote`. A search of `trading_agent/ui/` finds no call to any of them. `/api/quote` appears only in a code comment, because the quote figures arrive through `/api/lookup`. The stage 2 plan's bridge does read `App.orders()`, the method behind `/api/orders`.

## Rules that only the browser enforces

For these four rules the server would accept the action if a different screen sent it. If the new screens forgot a rule, this is what would happen.

- S45, the command palette never sends an order. Nothing on the server stops a new search bar from posting a practice order. The Live page refuses practice orders, but `/demo` accepts them. The harm is a surprise practice order. No real order is possible this way.
- S46, browser confirms. The server accepts all of these on the first request. Without the confirm: a stray click places a practice order or closes a whole practice position; "Forget seen deals" erases the seen deals, the recommendation history and the Live account curve with no way back; a Replay sell-all sells everything at the day's close; ending a Replay makes it read-only for good. None touches real money.
- S47, in-page confirm panels. Without them one click would sell the practice position, wipe the practice account and copy your Groww holdings over it, or reset the practice account to starting cash and delete its saved orders. Practice only.
- S54, safeguards that Settings can switch off. These settings can be turned off with a single save: the four buy filters (price band, ASM or GSM, results blackout, pledges), the integration check, Groww DDPI confirmed, the two Groww stop and sell settings (`GROWW_GTT_STOPS` and `GROWW_SELL_T1`), and the market. Switching the market to US also switches off all Indian filters and the integration check. If the new Settings had no warning, one click would remove a safeguard for real orders. The server only asks for the word `REAL` when automatic real trading is already on. This is the one rule here that can touch real money.

## Safety rules with no test, or only a partial test

- No test at all: S15, S17, S19 and S21 (four routes the kill switch should refuse; a generic check does the work, but no test posts to them while halted), S28 (nothing else can release the kill switch), S42 (the paper-simulator guard on dashboard orders), S43 (the filter warning and its override on a practice buy) and S46 (the browser confirms).
- Partial test: S47 (the test covers the sell confirm only, not the two resets), S54 (the test shows only that one Groww setting can be written and the live-orders switch cannot), S53 (the test uses a stand-in for the buy blocks, so the real wiring is untested), S56 (covers the response headers and the font list, not the other fixed file lists), S13 (the Demo refusal is tested, the offline-sample refusal is read from code) and S14 (settings and isolation are tested, not the kill switch on the sample).

## Where the audit contradicts the design

The design is `docs/superpowers/specs/2026-12-14-idev25-rebuild-design.md`.

1. **The Holdings tab.** The dashboard now has seven tabs, and Holdings is the newest (`features.md` line 13; the baseline README says the same). The design never mentions it (the destinations table is lines 253 to 262). The cards on it already have homes in Portfolio, so nothing is lost. The design should name the tab so nobody looks for it.
2. **How the mode is worked out.** The design's Modes table (lines 175 to 182) has six badges, and says the bridge works the text out from `live_approval.effective_mode` and the halt file. `App.snapshot()` works out only three: `live` when real orders and the Groww broker are both on, else `paper` when `AUTO_TRADE` is on, else `recommend` (`trading_agent/ui.py` lines 947 to 952). So with real orders on and `AUTO_TRADE` off, the dashboard says live, while the design's table calls that "Recommendations only" (line 177) if approvals are off. The dashboard never says "dry run", and keeps the halt state in a separate `halt` field (`ui.py` line 1028). The design's pointer to "near line 937" is now lines 947 to 952. The badge must be built from `effective_mode` and the halt file, not copied from `snapshot()`.
3. **The bridge's list of `App` read methods.** The design names none (lines 322 to 325: "a fixed list of its read methods"). The stage 2 plan names eight: `snapshot`, `deals`, `paper_accounts`, `health`, `orders`, `names`, `stock`, `lookup` (`docs/superpowers/plans/2026-12-14-rebuild-2-way-in.md` line 297). `api.md` lists six as route handlers. `deals` and `names` are not the handler of any route, so the audit has no field list for them. Also, `snapshot()` builds the broker (`ui.py` line 909), and its own comment says that "can fail (e.g. Groww refusing a token)". That is a Groww call, yet the design says the bridge never logs in to Groww (lines 319 to 321) and that a test proves it. `api.md` line 18 calls `/api/state` "Read only", which is true of what it changes but hides the Groww call.
4. **"Settings stay on the laptop" (design line 42).** The design treats this as the safe place. `safety.md` rule S54 shows that the laptop Settings can switch off the buy filters, the integration check and other safeguards with one save and no check on the server, unless automatic real trading is already on (S52). The design asks for no confirmation. Rule S54 asks for one.
5. **"Never writes the live-order switches" (design line 277).** The dashboard never writes `GROWW_LIVE_ORDERS` (S40). It does write `AUTO_TRADE`, which, when real orders are on, makes the agent place real orders itself. It is guarded by the word `REAL` (S52). If "live-order switches" is meant to include `AUTO_TRADE`, the design is wrong. If not, the design should say so.

## Changed during the audit

One product change was made, with your approval: a guard on Order mode in Settings (`safety.md` row S52; `docs/runbook.md` line 104).

- Any Settings save that leaves automatic real trading on needs you to type `REAL`. That covers turning it on, and every other change while it stays on. A save that changes nothing, or that turns automatic trading off, needs no word. Without the word, nothing at all is saved.
- A failed or refused save can no longer erase the settings file. The new file is written aside and swapped in whole. If the save fails, the old file stays exactly as it was.
- Its limits, plainly. The check reads only the `.env` file the dashboard uses. It does not see values set elsewhere, such as the service's own environment, or the `--auto-trade` flag. Under Docker, the dashboard has no `.env`, so a Settings save never reaches the agent. The dashboard and the agent must use the same `.env`. A saved change applies at the next agent start. It covers Groww only.

## Questions only you can answer

1. May any of the "candidates to drop" go, and which? If yes, those features get no new screen and the rebuild shrinks. If no, all 105 features are rebuilt.
2. When automatic real trading is off, should the new Settings still ask you to confirm before it switches off a safeguard (S54)? If yes, every switch listed under S54 gets a warning and a confirm. If no, the old behaviour stays, with only labels as protection.
3. Should the rules with no test (S15, S17, S19, S21, S28, S42, S43, S46) get tests before the rebuild starts? If yes, they become a first task and the new screens can be checked against them. If no, a change in the rebuild could weaken them unseen.
4. Should the kill switch also refuse Enable, raising the budget and changing the per-order limit (S24)? Today they all work while halted, though real orders still stop. If yes, the three routes join the refused list. If no, they keep working while halted.
