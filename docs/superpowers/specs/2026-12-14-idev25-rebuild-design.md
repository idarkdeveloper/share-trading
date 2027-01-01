# idev25 rebuild: new screens on the existing engine

Status: approved by the owner on 2026-12-14. Stage 0 (audit), stage 1 (the look and the laptop shell) and stage 2
(the phone's way in) are built; stage 2 is not switched on. What is built and what is pending is in
`docs/superpowers/plans/2026-12-14-rebuild-roadmap.md`. Written 2026-12-14.

Mockups (sample figures only): the canvas "Phone app look options" in the owner's Claude artifacts, bottom two
rows marked CHOSEN. Flat previews for the builder are in this repository:
`docs/design/rebuild/phone-chosen-look.jpg` and `docs/design/rebuild/laptop-overview.jpg` (both kept as history: they show
the midnight-blue look the owner replaced on 2026-12-15). They were rendered with a
fallback font and without the real blur, so they show layout and colour, not the final finish.

This document replaces the look and screen list of `2026-10-18-phone-app-design.md`. That document's server facts,
its Tailscale decision and its "the phone never holds Groww keys" rule still stand. Where the two disagree, this one
wins.

## Intent

The owner wants the app's screens rebuilt from a blank page: a true Android app for the phone and a redesigned
dashboard for the laptop, both with one modern look. The reason: the engine is trusted and well tested, but the
dashboard has grown into one very large page that was not designed as a whole, and the phone app designed in October
was never finished. The owner is usually away from the laptop and wants to see the money, act on a waiting order and
stop everything from the phone.

The engine does not change. Every trading rule, safety check, research method and test stays as it is.

## Goals

1. **Two looks, one set of rules:** a flat dark-teal workspace with a sidebar on the laptop, and frosted cards on a
   rose-glow dark ground with a floating dock on the phone (see "The look"). They no longer share tokens, but they
   share every safety and honesty rule.
2. **Android app that can look, stop and approve from the first release:** portfolio, ideas, practice accounts,
   stock pages, search and ask; the kill switch; review, place and reject of orders the agent has offered, with a
   fingerprint.
3. **Laptop dashboard reorganised into eight destinations** that hold every feature the current dashboard has. No
   feature is lost.
4. **One secured way in for the phone**, where reading is separated from the three things that change something.
5. **The old dashboard keeps working until the new one covers it**, then it is removed.

## Non-goals

- No change to the trading engine, research code, order code, safety checks, Telegram bot or emails, except one
  link added to the offer alert (described below).
- No new order types. The phone cannot type in an order. It can only act on an offer the agent made
  (`live_offers.py`), exactly as Telegram and the Approvals card do today.
- No settings changes from the phone. Settings stay on the laptop.
- No releasing the kill switch from the phone or the new dashboard. Stopping is allowed everywhere; starting again
  stays the server's own command (`kill-switch --release`), as now. Telegram and the current dashboard cannot
  release it either, and that does not change.
- No iPhone app, no Play Store release, no public internet address.
- No phone push notifications in this project (see "Calls I made").
- Hindi commands and the US, UK and Japan displays from the October list are not in this project.

## Anti-goals

- Anything that makes the Groww account or the money less safe than today, even if the app works. A feature that
  needs a weaker lock is dropped.
- A screen that shows a real order as placed before the engine confirms it.
- Real and practice money added into one total, or shown without saying which is which.
- A figure with no "as of" time, or a stale figure that looks live.
- Glass that makes a number hard to read.

## Constraints

- The server is the Oracle machine described in the October document: 2 ARM cores, about 10 GB free memory. The
  services are `trading-agent-watch`, `trading-agent-dashboard` and `trading-agent-app-api`.
- The phone reaches the server over Tailscale only.
- The Android app is built on the owner's Windows PC with Flutter. It cannot be built, run or seen from a cloud
  session, so every phone check in the plan is a step the owner runs.
- The Groww daily login cap and market-hours window are never worked around.
- Tests use fakes only. No real keys in code, tests, logs or chat.
- CI runs `ruff`, `mypy` and `pytest` on Python 3.15. The JavaScript harnesses in `tests/*.js` run under Node from
  pytest. All of it stays green at every stage.

## Decisions made by the owner (2026-12-14)

- New screens on the existing engine. The engine is not rewritten.
- A true Android app plus a redesigned laptop dashboard (not one web app for both).
- The phone may look, stop and approve from day one.
- Card style: glass. Navigation on the phone: floating dock, no tab bar. Palette: midnight blue.
  (Changed by the owner on 2026-12-15, see "The look": the laptop is flat dark teal, the phone is rose glow on near-black with a rose accent.)
- The pasted "idev25 product design and frontend architecture blueprint" is a reference for the laptop: its eight
  destinations, component list, freshness states, five separate concepts and safety rules are adopted here.
- This session produces the design and the build plans only. No product code.

## Approaches considered

### What kind of app (the owner picked B)

| | Approach | Trade-off |
|---|---|---|
| A | One web app, installed on the phone's home screen, replacing the dashboard and the unfinished Android app | One codebase, testable in a cloud session. Less native feel; I recommended it. |
| **B** | **A true Android app plus a redesigned laptop dashboard** | **Best phone feel. Two apps to keep in step; the Android part can only be checked by the owner.** |
| C | Android app only, dashboard retired | Simplest to use. Research, backtest and replay tables are poor on a phone. |

### How the phone's stop and approve reach the engine (my pick: A; the owner has not been asked)

Today `app_api.py` is read-only by construction: it reads two files, never loads `.env` and imports no Groww code.
Stop and approve need a way to change something without giving that process the keys.

| | Approach | Trade-off |
|---|---|---|
| **A** | **Request files.** A phone-facing process writes a small request file (stop, review, approve, reject, pair or look up a share) into `state/app/requests/`. A new small service that holds engine access, the bridge, picks it up within about a second, runs the existing code (`killswitch.engage`, `Approvals.review/approve/reject`) and writes a result file the API hands back. | **The phone-facing processes still hold no keys and cannot reach any other route. A break-in there can only ask for those few things, and each is checked again by the engine. Costs: one new small service and a second or so of delay.** |
| B | The phone API forwards three fixed routes to the dashboard on `127.0.0.1:8787` | Least new code and an instant answer. But the phone-facing process can then open a connection to a service whose other routes change settings and practice accounts, protected only by a list in code. The dashboard must also be running. |
| C | The phone talks to the dashboard directly, with a login added | One server to maintain. Every dashboard write route becomes reachable from the phone's network path. Rejected in October for this reason. |

### Laptop frontend technology (my pick: A)

| | Approach | Trade-off |
|---|---|---|
| **A** | **Modular plain JavaScript and CSS, no build step**, as the blueprint proposes | **Matches what exists (`common.js`, the Node harnesses, vendored chart library). Nothing new to install on the server.** |
| B | A framework with a build step (React and Vite) | Better component tooling. Adds Node to the deploy and CI, and rewrites the test harnesses, for a single-user app. |

## The look

Changed by the owner on 2026-12-15 (was: glass panels on midnight blue). The laptop is now flat dark teal; the phone has
its own look (second table). The two no longer share tokens. Both are written once as named tokens (CSS variables on the
laptop, a Dart theme on the phone).

### Laptop: a flat, dense, technical workspace

The owner chose a desktop trading-workspace style (reference pictures, TAO.bot on Behance) in place of glass: a very dark
teal-navy ground; panels that are flat and barely lighter than the ground, separated by hairline 1 px outlines; nearly square
corners; no blur, no glow, no background lights; small upper-case letter-spaced labels in a monospace face; figures in
tabular mono; one cool cyan-teal accent used sparingly; dense rows; charts with thin lines and faint grids. The feel is
copied, not their brand, layout or features. Final values, as built and measured on 2026-12-15 (the panel steps were raised
once after review so panels read apart from the ground without turning grey; `tests/test_next_tokens.py` pins them and
measures every ink on the ground, the panel and the raised panel):

| Token | Value | Use |
|---|---|---|
| Ground | `#061016` (one flat colour, no lights) | Page background |
| Panel | `#0B1C24` (1.10:1 against the ground) | Cards, sections, sidebar, header (the kept names `--glass` and the class `.glass` point here) |
| Panel 2 | `#112A34` (1.17:1 above the panel) | Raised or nested: table header, inputs, dialog, drawer, toast (`--glass-dense`, `--solid`) |
| Edge | `rgba(126,170,190,0.28)` (1.7:1 against the panel) | Hairline outline of every panel and row |
| Edge strong | `rgba(126,170,190,0.45)` | Dialog, drawer, buttons, inputs |
| Text | `#E6F0F4` | Primary text (15.0:1 on the panel) |
| Muted | `#9DB4BF` | Labels and secondary text (6.9:1 on panel 2) |
| Accent | `#7AD7EE` | Active item, links, focus ring (9.1:1 or more) |
| Action | `#2B6577`, hover `#357A8F`, with `#FFFFFF` text | Primary button (6.5:1, hover 4.8:1) |
| Profit / Loss / Warning | `#5FE0AC` / `#FF9A9A` / `#F8C257` | Gains and passed checks / losses and the Stop control / mode badge, late data |
| Radius | 6 px panels, 4 px pills, inputs and buttons | |
| Blur | 0 (there is none) | |

- **Type:** body and headings Inter 13 px; page title 20 px; section titles 13 px upper-case mono; key figures 20 px mono;
  labels, table headers and tags 11 px upper-case, letter-spacing 0.08em, mono
  (`ui-monospace, "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace`); every figure tabular.
- **Density:** panels padded 12 to 14 px, gaps 10 to 12 px, table rows 32 px. Controls stay at least 44 px.
- **Shape as well as colour:** every gain or loss carries a sign or arrow; every status carries its word.
- **Rules:** text at least 4.5 to 1 on every surface it sits on (measured by the test and by `tools/next_check.js` from the
  real computed colours); a visible focus ring on every control; no animation; a panel inside a panel keeps only its hairline;
  panel fills use only the panel tokens (`tokens.css` defines them, and a test fails any hard-coded colour in a background
  declaration elsewhere). The Stop button is a loss-coloured hairline and text, filled on hover or focus.

### Phone: frosted cards on a rose glow

> **Owner's decision, 2026-12-15 (phone build):** the owner chose a stronger rose glow (0.60 at the top) and a rose accent (`#C0436A`, accent text `#F4A6BC`) in place of the violet first written here (`#7C4DFF`, `#B9A2FF`, glow 0.35). Values above are copied from `app/lib/theme/tokens.dart` on `claude/android-look`. Measured on the bare glow top over the ground: main text 5.56:1 (passes); muted 3.35, accent text 3.33, profit 3.85, loss 3.12, warning 3.88 (all fail), which is why rule 1a stands: only the large primary figure, in the main text colour, sits directly on the glow.

Changed by the owner on 2026-12-15 (was: midnight-blue glass matching the laptop). The laptop is now flat dark teal; the two
no longer share tokens. The owner chose a second reference (Vaulta AI on Behance): a near-black ground with a warm
rose-to-mauve glow rising from the top of the screen, soft frosted cards on top of it, large light figures, a rose accent
and a floating dock. These values are the starting point: the builder must adjust them until text is at least 4.5 to 1 on
its real backdrop (the glow, then the card over it) and report the final values.

| Token | Value | Use |
|---|---|---|
| Ground | `#0B0A0D` | Screen background |
| Glow | one static vertical gradient from the top: `rgba(214,128,140,0.60)` through `rgba(122,62,92,0.40)` to transparent at about 55% of the screen height; no animation | Behind the top of every screen |
| Card (frosted) | `rgba(38,30,38,0.62)`, blur 18, edge `rgba(255,225,232,0.18)` | Cards and panels |
| Dense card | `rgba(20,16,20,0.86)`, same blur and edge | Money and safety panels (see below) |
| Solid fallback | `#1B161B` | "Reduce effects" and reduced transparency |
| Text | `#F6EEF0` | Primary text |
| Muted | `#C9B8BF` | Labels and secondary text |
| Accent | rose `#C0436A` with `#FFFFFF` on it (4.94:1) | Buttons, the waiting-order banner, the active dock item (action = accent) |
| Accent text | `#F4A6BC` | Accent-coloured TEXT on cards (links, active labels); the builder must measure it on the card over the glow |
| Profit / Loss / Warning | `#5FE0AC` / `#FF9A9A` / `#F8C257` | As before |
| Radius | 22 | Cards |

- **Type:** Inter (already shipped in `ui/fonts`), tabular figures for every number. Phone sizes: 38 px for the total,
  16 px headings, 14 px body, 12 px labels; the large figures are light in weight.
- **Shape as well as colour:** every gain or loss carries a sign or arrow; every status carries its word. Pills and the dock are full pills.
- **Frosted-card rules (to keep the look readable):**
  1. Text must reach 4.5 to 1 against the brightest part of the glow behind it, on a card and on the bare ground. The
     plan's own test step checks this (including accent-coloured text and white on the accent button) and the builder
     adjusts values until it holds. A review measured the first draft: white on `#9B6CFF` was 3.51:1, and accent text, muted,
     profit, loss and warning failed on the bare glow top.
  1a. No text sits directly on the bare glow except the large primary figure, in the `text` colour. Everything else sits on a card.
  2. The Approve screen, the kill-switch confirmation and any panel that states an amount of real money use the dense card.
  3. At most one blurred layer over another. No frosted card on table rows.
  4. A "Reduce effects" setting, and the phone's own reduce-transparency setting, swap the frosted cards for solid `#1B161B`
     panels.
  5. No animated background. The glow does not move.
  6. The four-item dock (Home, Ideas, Practice, More), the mode badge sentences from the server and every safety and
     honesty rule are unchanged.

## The phone app

Flutter, Android only, in a new top-level `app/` folder. Screen width 360 to 430 px. Touch targets at least 44 px.

### Moving around

- **Floating dock** at the bottom of the four main screens: Home, Ideas, Practice, More. The active item shows its
  name; the others are icons with spoken labels for screen readers.
- **Stop** and the **mode badge** sit at the top of every screen, the dock screens and the pages under them.
- **Search** is a button in the header of the dock screens. It finds shares and companies; typed or spoken
  questions go to the same place (see "Search and ask").
- A waiting order is not a dock item. It appears as the banner on Home, as a count on the Ideas icon, and opens
  from the Telegram alert.

### Screens

| Screen | Shows | Actions |
|---|---|---|
| **Home** | Groww total, today's change, returns, "as of" time; the waiting-order banner; holdings as cards; Claude's latest recommendations with a small trend line | Open a holding, an idea or the waiting order; pull to refresh the stored figures |
| **Ideas** | One feed: Claude's recommendations (with the checks that allowed or blocked each), disclosed deals, promoter and fund buying. Filter by kind. | Open a share; open a waiting order |
| **Practice** | The practice portfolio and the paper accounts (forward test, residual momentum, top-10 and the others in `/api/paper-accounts`), each clearly marked "practice money" | Look only |
| **More** | Data health (failing sources first), Groww login count, order history, the kill-switch state, app settings (Reduce effects, lock timeout), about | Engage the kill switch |
| **Stock** | Price, range buttons (1D, 1W, 1M, 1Y, Max), chart, what you hold, Claude's view, deals and insider activity for that share | Open the waiting order for that share if there is one |
| **Approve** | The offer: side, share, quantity, limit, fresh price with its time, order value, cash after, budget left, each safety check with pass or fail, Claude's reason, expiry countdown | Reject; Place real order (fingerprint) |
| **Order result** | Placed, filled, cancelled unfilled, refused (with the reason) or unknown | If unknown: "Check status", which looks the order up by its reference. Never "try again". |
| **Stop** | What stopping does, in five plain lines | Hold to stop (see "Stop") |
| **Search and ask** | Results as you type; answers as cards | Open a share, the portfolio, the news |
| **Pairing** | First run: scan a code shown by the server's command line | Pair this phone |

### Modes

The badge at the top always states one of these. The first row that applies wins.

| Badge | When |
|---|---|
| "STOPPED", with the server's sentence beneath it (see the note below the table) | The halt file exists. |
| "Real orders: the agent places them itself" (in the loss colour) | Automatic trading on and real orders on. Approvals do not run in this state (`live_offers` refuses to run beside automatic trading), so the Approve screen is never offered. |
| "Practice: the agent trades practice money" | Automatic trading on, real orders off. |
| "Real orders: you approve each" | Approvals on and enabled for real. |
| "Dry run: approvals go to practice" | Approvals on, not yet enabled for real. |
| "Recommendations only: real orders are switched on, nothing places them" (in the warning colour) | Automatic trading off, approvals off, real orders on. |
| "Recommendations only: no orders" | Everything off. |

The stopped row, as built: the server sends the badge word `stopped` and its own sentence, the same one the laptop shows ("All trading is stopped. Only python -m trading_agent kill-switch --release, run on the server, undoes this."). The phone shows the word STOPPED as the badge label and that sentence beneath it.

Built order differs in one place: live approvals reported by the engine outrank the practice row, because approvals are judged from the dashboard's own running settings and the approvals switch, while the two flags are read from the saved file; the row is taken whenever approvals are on and the mode is not exactly "dry", whatever the flags say; when they disagree the badge shows the riskier reading (2026-12-14).

What each word means here, and where it is read from:

- **Automatic trading** and **real orders** are judged from the saved settings file, because that is what the watch
  service loads when it starts and the watch is what places orders. The project's own functions do this
  (`config.persisted_flags` on the file's text): real orders are on when `GROWW_LIVE_ORDERS` is on and the broker is
  Groww; automatic trading is `AUTO_TRADE`. The dashboard's own memory can differ from the file until a restart, so
  it is not used for the badge.
- **Approvals** come from `live_approval.effective_mode` (off, dry or live).
- **Stopped** comes from `killswitch.status`.
- The current dashboard's own mode word (`settings.mode` from `App.snapshot`: `live`, `paper` or `recommend`) is not
  the badge. It says `live` whenever real orders and a Groww login are on in memory, it never says dry run, and
  stopped is a separate field.

The bridge works the badge out on the server and writes it to a file. The phone shows that text and never works it
out for itself. The laptop works it out in the page from `/api/state` (`settings.real_orders_persisted`,
`settings.auto_trade_persisted`, `halt`) and `/api/approvals` (`on`, `mode`). In dry run, the Approve button reads
"Place practice order" and the screen says so in words.

### Approve, step by step

1. The agent makes an offer and sends its Telegram alert as now. The alert gains a link that opens the app on that
   offer. Telegram buttons accept only web links, so the link is
   `http://<the paired read address>:8788/open/offer/<offer id>`: a route of the read service, on the server's Tailscale
   address, plain `http` inside the tailnet (no `*.ts.net` name and no `tailscale serve` for the phone services). Android
   cannot verify app links for a private address, so the link shows a one-line page with an "Open in the app" button
   (the owner's decision on how the app takes the link directly is part of stage 4). **Stage 4 work, not built yet:** the
   `/open/offer/<id>` route and the Telegram button do not exist in the code today.
2. Opening the offer asks the engine for a **review**: fresh price, fresh checks, a one-time code for this offer
   (only for a phone whose key the owner has confirmed on the server). The answer also names the four things the
   signature will cover, as a `sign` block taken from the offer book at that moment: mode (`dry` or `live`), side,
   share and quantity. The screen shows all of it with the time, and shows those four values next to what the offers
   list said; if they disagree the app refuses to sign.
3. "Place real order" is enabled only if every check passed and the offer has not expired. Pressing it asks for the
   fingerprint.
4. The fingerprint unlocks a key held in the phone's secure hardware. The app signs
   `idev25-approve|v2|<offer id>|<code>|<time>|<mode>|<side>|<symbol>|<qty>` with it and sends the request (offer id,
   code, time, signature; nothing else). The signature therefore covers what is being bought, so a taken-over
   read service cannot show one order and have another signed.
5. The bridge reads the offer from the offer book again and refuses with "Review this order again." (the code is used
   up) if its mode, side, share or quantity differs from what the review gave. It then verifies the signature over the
   message it rebuilds from the book's own values, never from anything the phone sent, and runs the existing `Approvals.approve(offer_id, via="phone")`, which
   re-checks everything and claims the offer once. (`"app"` is already what the dashboard records, so the phone
   gets its own word and the offer history stays clear.) The app shows "Sending…" and then the engine's answer.
6. If no answer comes within 15 seconds the app shows "Unknown: checking" and keeps asking for the offer's state.
   It never sends the approval again.

Reject is one tap and a confirm, with no fingerprint: rejecting can only make things safer.

### Stop

Stop is reachable in one tap from every screen. It opens a sheet that says what will happen and has a
hold-for-two-seconds button. No fingerprint and no typed word: speed matters more here, and stopping only makes
things safer. The request carries the same meaning as typing HALT on the dashboard. The sheet has the dashboard's
own extra choice, "Also cancel stop-loss orders at Groww", off by default. The app then shows STOPPED everywhere
and says that starting again is done on the server.

After a stop the app still works for looking: the bridge keeps running, so the mode, the offers (which can still be
rejected) and the stored figures are served. The watch service is stopped by the kill switch, so the portfolio
figures age and are marked Stale with the reason "stopped".

### Search and ask

Search by name or symbol uses the stored company list. Typed or spoken commands are read-only and limited to the
October list: show a share, show the news, show the portfolio, show cash, show the practice accounts. Speech is
turned into text on the phone; the server only ever receives text. A command that asks to buy, sell or change
anything is answered with "This app cannot do that from a command."

### Freshness and missing data

Every figure block carries one of four states, in words and colour: **Fresh** (with its time), **Stale** (old
figure, original time, why), **Unavailable** (the source failed; nothing is substituted), **Unknown** (no verified
time; never shown as live). The app opens instantly on its last saved answer, marked with its time. Zero and "not
available" are shown differently. Outside market hours the app says "Market closed: figures from the close".

## The laptop dashboard

Plain JavaScript and CSS served by the existing `ui.py`, built beside the old dashboard and swapped in at the end.
Widths from 1024 px up are the target; below that the sidebar collapses and panels stack, so it stays usable on a
tablet, but the phone's job belongs to the Android app.

### Shell

- **Bar of the eight pages** (since 2026-12-24, asked for by the owner: it floats over the bottom edge, all eight in one row; it was a sidebar. On a phone, since 2027-01-01, one row too: the first four pages and More, which opens the other four) with the eight destinations and a count on any that need attention.
- **Header:** page title, mode badge, "as of" line, search (Ctrl K, the existing command palette kept and extended
  to investors and saved screens), Stop.
- **Waiting-order banner** under the header on every page while an offer is pending.
- Live, Practice (the `/demo` page) and Replay are told apart by a labelled badge and a tinted edge on the shell,
  never by colour alone.

### Destinations, and where every current feature goes

| Destination | Holds (current dashboard sections) |
|---|---|
| **Overview** | Portfolio value, today's change, cash, practice account value, performance chart, market regime, data and research status, investor activity, Claude's latest |
| **Portfolio** | My Groww portfolio, profit and loss by holding, allocation by sector, asset allocation, market cap, sector allocation, news on your holdings, returns (XIRR), dividends, realised profit and charges, Groww reports, stop-losses at Groww |
| **Deals and orders** | Disclosed deals, promoter and director buying, funds buying and selling, Approvals, waiting orders, order history, paper order, practice portfolio |
| **AI research** | Recommendations (with dismissed and restore), Claude's track record, look up a stock, ask, recent runs |
| **Strategy lab** | Factor screen, backtest the screen as a portfolio, signal lab, investor deals backtest, paper accounts, friction gate, plus a Validation view that gathers the leakage, holdout, trial-count and overfitting results the research code already produces |
| **Replay** | The existing replay (`replay.html`, `replay.js`) in the new shell, behaviour unchanged |
| **Screener** | The existing screener (`screener.html`, `screener.js`) in the new shell: markets, saved views, presets, filters, columns, CSV |
| **System health** | Data health, Groww logins today, live checks, kill switch, position size and trade cost tools, and Settings (profile, investors, buy filters, email and alerts, Telegram, daily emails, appearance including text size, layout and density) |
| **Shell** (on every destination) | The mode badge, the Live and Practice switch, search (the command palette), the Ask bar and voice, the page loader and the "updated" stamp, automatic refresh, the installable-app files, the friction and canary warning banners, and the footer |

The audit (`docs/design/rebuild/audit/features.md`) found features this table did not name. Their homes:

- **Overview:** "What needs you today" and "Since your last visit".
- **Portfolio:** the "Stop at Groww" column on each holding, beside the stop-losses setting.
- **Deals and orders:** the Demo banner, "Copy into practice account", "What if I sell?" and the practice stop
  editor (all with the practice portfolio); order history notes (Why, Worst dip, Exit) and the Trades or All orders
  switch; the deal filter chips and the investor filter, which stay remembered in the browser and the address.
- **AI research:** the stock page overlay and the Look up card, with their hand-offs to a practice buy or sell.
- **Screener:** the stock details drawer, saved views and the TradingView column setting.
- **Replay:** the Scorecard, "Deals you could have followed", the blind-ticker test line and the hindsight warning.
- Three routes no page calls (`/api/jobs`, `/api/orders`, `/api/quote`) get no screen; whether to remove them is
  the owner's call.

The first task of the build was an audit that checks this table against the real page (see "Build order"). If the
audit finds a feature this table misses, it gets a home before any screen is built.

### Rules for every laptop screen

- A recommendation shows five separate things, never merged: Claude's call, Claude's confidence (only if the
  engine supplies one; never invented), whether the buy filters allow it, whether an order is permitted, and the
  order's actual state.
- A disclosed deal is labelled as an input to research, not as a recommendation.
- A research result shows Passed, Failed, Incomplete, Not evaluated or Rejected. A failed check is never green
  because returns are positive.
- Order states are: Proposed, Pending checks, Blocked (with reason), Awaiting approval, Submitted, Confirmed,
  Rejected, Unknown. Unknown triggers a status check by order reference, never a resend.
- The frontend never calculates a financial figure the engine can supply and stores no secret in the browser. It
  can never write `GROWW_LIVE_ORDERS`. Two controls that lead to real orders exist on today's dashboard: Order mode
  (`AUTO_TRADE`, which needs the typed word REAL whenever the saved result is automatic real trading) and the Enable
  card for approvals (the typed word ENABLE and a green scorecard). The owner decided on 2026-12-14 that the new
  screens keep both controls, guarded exactly as today, and add no easier route.
- The words "Paper trading only" are never shown when real orders can be on.
- The four freshness states apply as on the phone. Times are IST.

### Components

MetricCard, DataTable (sort, filter, sticky header, horizontal scroll in its own box), StatusBadge, ModeBanner,
ChartPanel (the vendored Lightweight Charts), FilterBar, DetailDrawer, AnalysisCard, RiskPanel,
ConfirmationDialog, EmptyState, FreshnessIndicator, Toast. Each is one file with one job and a Node test.

### Files (target layout; the builder may adjust names)

`trading_agent/ui/next/` with `index.html`, `styles/` (tokens, layout, components, tables, charts), `components/`,
`pages/` (one per destination), `services/` (one thin module per group of existing `/api/*` routes), `state/`.
The services call the routes that exist today. A new server route is added only when a screen needs data no route
supplies, and it is read-only unless this document names it.

## The way in for the phone

### Reading

`app_api.py` keeps its rule: GET only, a fixed list of routes, no `.env`, no Groww code, a read-only view of
`state/app/`. It gains read routes for the new screens. Each serves a file from `state/app/`, as `/v1/portfolio`
does today.

| Route | Serves |
|---|---|
| `/v1/portfolio`, `/v1/history`, `/v1/health` | As today |
| `/v1/mode` | The mode badge text and the halt state |
| `/v1/ideas` | Recommendations with their checks, deals, insider and fund activity |
| `/v1/practice` | The practice portfolio and paper accounts |
| `/v1/system` | Data health, Groww login count, order history |
| `/v1/stock?symbol=` | Price, candles, holding, Claude's view and deals for one share. Written ahead of time for every share held, offered or in the ideas feed. Any other share is fetched by a look-up request (below). |
| `/v1/search?q=` | Company matches, filtered by the read process from one stored list of names and symbols |
| `/v1/offers` | Pending offers and the result of recent ones |
| `/v1/requests/<id>` | The result of a request (below) |

Who writes the files:

- The portfolio feed stays where it is, in the watch service (`app_feed.py`), inside the Groww window, so the
  login cap is untouched.
- Everything else is written by the **bridge**, a new small service (`trading-agent-app-bridge`) that runs with
  the engine's settings, like the dashboard does. It runs at all hours and under the kill switch. It never logs in
  to Groww for a feed file: it uses stored snapshots and the free price source. Under the kill switch it reads
  and writes files only.
- The bridge uses the same functions the dashboard uses for the same figures, so the two cannot disagree. It
  does this by building the dashboard's own `App` object (`ui.py`) without the web server and calling a fixed list
  of its read methods. No code is moved out of `ui.py`.
- The audit found that two of the dashboard's read methods are not safe for this: `App.snapshot` and `App.lookup`
  both build the broker, and with a Groww login by API key that can ask Groww for a new login token. The bridge
  must not call either. What they would have supplied comes from elsewhere: recommendations and runs from the saved
  state file, the practice portfolio from the practice account's own file, and a share's page from `App.stock`,
  which uses the free price source. A test replaces the Groww login code with one that fails the test if it is ever
  reached, then runs every view and every look-up.
- The owner decided on 2026-12-14 that the bridge never reaches the Groww login for anything the phone reads or looks up; Stop and real approvals go through the engine's own functions, which use Groww exactly as the dashboard's Stop and Approve do, and only when real orders are switched on.

### Changing something

A second small process, `trading-agent-app-actions`, accepts exactly six POST routes: `/v1/stop`, `/v1/review`,
`/v1/approve`, `/v1/reject`, `/v1/pair` and `/v1/lookup`. It also holds no keys and imports no Groww code. Its
only power is to write a request file into `state/app/requests/`. Keeping it apart from the read process means the
read process stays provably unable to write.

`/v1/lookup` asks for the stock file of a share that was not written ahead of time. It changes nothing; it is a
request only because the read process may not write and may not reach the network. The bridge answers it from the
free price source and stored data. It keeps the stock file for 24 hours, allows each device 20 look-ups in 10 minutes
and has one waiting line of 8 look-ups; a look-up that finds the line full is answered "The server is busy. Try again."

The bridge checks the requests folder about once a second and:

1. verifies the request (below);
2. runs the existing engine function;
3. writes the result where `/v1/requests/<id>` can serve it;
4. records who asked, what and when in an append-only log.

A request older than 60 seconds (by the time the actions process stamped on it) is answered "This request is too old. Try again." and not acted on, except a Stop, which is never refused for age: a late Stop is carried out and the answer says it came late. Each request id is accepted once.

### Who is allowed

- **Pairing:** `python -m trading_agent app-device add <name>` on the server shows the new device secret once, as
  it does today, now also as a code the phone can scan (it carries both service addresses: `server=` for the actions service on port 8789 and `api=` for the read service on port 8788, both on the server's Tailscale address), and opens a ten-minute pairing window for that device. The phone stores the secret, creates a key pair inside its
  secure hardware (a key that can only be used after a fingerprint) and sends the public half through `/v1/pair`.
  The bridge stores it only if that device has no key yet and its pairing window is still open. A newly stored key is
  **not yet trusted**: the app computes the fingerprint (16 hex characters) ITSELF from its own key (SHA-256 over the key's
  DER bytes), shows only that value, and warns in red if the server's pair answer carries a different one (a taken-over
  server could otherwise show a false code). The owner types the code from the PHONE's screen, never one read from the server, with
  `app-device confirm <name> <fingerprint>`, which succeeds only if all 16 characters match. `app-device list` shows
  "(confirmed)" or "(NOT confirmed: cannot approve)". Until a key is stored and confirmed, the device can look, stop and
  reject, and cannot approve (a review still returns the offer and checks, with no code and a plain
  `cannot_approve` instruction). Every new key also sends the owner a Telegram or email message, so a key added by
  someone else is noticed. `app-device pair-again` gives the device a new secret as well as forgetting its key.
- **Every request** carries the device secret, checked in constant time, with the existing rate limit and lockout.
- **Review** needs the device secret. It returns the fresh figures and a one-time code tied to that offer, valid
  for two minutes.
- **Approve** needs the device secret and a signature, made with the fingerprint-protected key the owner has confirmed,
  over the offer id, the one-time code, the time and the order's mode, side, share and quantity. A copied device secret alone cannot approve.
- **Stop and reject** need only the device secret.
- **Removing a phone:** `app-device revoke` (the existing command) removes its secret and, now, its key. Lost phone: remove it, then nothing it
  holds works.
- Everything the engine already enforces still applies after these checks: the budget, the per-order limit, the
  price move limit, the buy filters, the market window, the kill switch, one order per offer.

### The laptop

The dashboard keeps its current protection (bound to the machine's own address, with the Host and Origin check, and
reached from elsewhere only through Tailscale). I am not adding a login to it in this project; see "Calls I made".

## Build order

Each stage ends with something the owner can see, all tests green and the old screens still working. Each gets its
own build plan.

| Stage | What | Shown to the owner |
|---|---|---|
| 0 | **Audit.** Four lists made from the real code: every feature and its new home; every `/api/*` call with its fields and handler; every button, filter, dialog and chart; every safety rule the screens depend on. Baseline screenshots of every current tab. | The four lists |
| 1 | **The look.** Tokens, type, the glass rules measured for contrast, the component set, the laptop shell with empty destinations. | The shell in the browser |
| 2 | **The way in.** New read routes and feed files; the actions process; the bridge service; pairing with the hardware key; systemd units; all against fakes. | A command-line demo against the practice broker |
| 3 | **Android app, look only.** Pairing, Home, Ideas, Practice, More, Stock, Search. | The app on the owner's phone |
| 4 | **Android app, stop and approve.** Stop, Approve, Order result, the Telegram link. Used in dry run for at least a week before real orders. | A dry-run approval from the phone |
| 5 | **Laptop: Overview and Portfolio.** | Two pages at `/next` |
| 6 | **Laptop: Deals and orders, AI research.** | |
| 7 | **Laptop: Strategy lab.** | |
| 8 | **Laptop: Replay and Screener in the new shell.** | |
| 9 | **Laptop: System health and Settings.** | |
| 10 | **Swap.** The new dashboard becomes `/`; the old one stays at `/classic` for one release, then is deleted with its stylesheet and tests. Guide, runbook and README screenshots updated. | |

Stages 3 and 4 need the owner's PC and phone. Stages 5 to 9 can be built and checked in a cloud session with a
browser. The two tracks do not depend on each other after stage 2, so either can go first.

## Testing

- The existing Python suite and JavaScript harnesses pass before and after every stage.
- The way in: fakes for the broker, the clock and the files. Cases include a wrong or missing secret, a missing or
  wrong signature, a reused one-time code, a reused request id, an old request, an expired offer, a moved price,
  each limit, the kill switch engaged, two approvals racing for one offer, a request the reader does not
  recognise, and proof that neither phone-facing process can import Groww code or read `.env`.
- Laptop: a Node test per component and per service module; a check per page at 1440, 1024 and 768 px that
  nothing scrolls sideways; contrast measured for text on glass; keyboard reach and focus for every control;
  screenshots compared with the stage's approved ones.
- Phone: Flutter unit and widget tests with a fake server; the approve flow tested for no answer, refusal, double
  tap and expiry. Checks on the real phone are a written list the owner runs.
- A security review of stage 2 and of stage 4 before either is switched on.

## Calls I made (the owner has not agreed to these; each can be overruled)

1. **Request files for stop and approve** (approach A above), not forwarding to the dashboard. They are handled by
   a new bridge service and not by the watch service, because the kill switch stops the watch, and the phone must
   still show the state and reject offers after a stop.
2. **A fingerprint-protected hardware key signs each approval.** A fingerprint prompt that the server cannot verify
   would be decoration.
3. **Stop needs a two-second hold and no fingerprint. Reject needs no fingerprint.**
4. **The kill switch cannot be released from the phone or the new dashboard.** It stays a command on the server.
5. **No phone push notifications.** The Telegram alert that exists today is the signal, and it gains a link that
   opens the app (a one-time Android setting makes the link open the app directly). Push needs a Google service or
   a self-hosted relay, which is a separate decision.
6. **No login added to the laptop dashboard.** It stays reachable only on the machine itself or over Tailscale.
   Earlier in this conversation I said the way in would get "a proper login"; for the phone it does (secret plus
   hardware key). For the laptop I judge Tailscale plus the existing checks enough for one owner, and a login is a
   small later addition if the owner wants it.
7. **Plain JavaScript on the laptop**, no framework.
8. **Dense cards on money and safety panels, and a "Reduce effects" switch** on the phone, so the owner's frosted-card
   choice never costs readability.
9. **Action colour:** the laptop's muted steel-teal `#2B6577` and the phone's rose accent, each chosen so that white text
   passes the contrast rule (was `#2563EB`, in place of the blueprint's `#3B82F6`, until 2026-12-15).
10. **Approve is not in the dock.** A waiting order is shown on Home, on the Ideas icon and in the Telegram link.
11. **Eight laptop destinations**, with Settings inside System health, and the tools (position size, trade cost)
    there too.
12. **English only** on the phone for now.
13. **The phone app starts from an empty `app/` folder.** The repository holds no Flutter code from October.
14. **`AUTO_TRADE` with live orders is shown, not hidden:** a red badge says the agent places real orders itself,
    and approvals are not offered, as the engine already rules.
15. **Phone approvals are recorded as `via="phone"`**, apart from the dashboard's `"app"`.

## Left to the builder

- File and module names, and how the feed files are split.
- The exact request and result file format, as long as the rules under "Changing something" hold.
- The Flutter packages for charts, secure storage, biometrics and speech.
- How blur is drawn on the phone, as long as the glass rules and a smooth scroll hold.
- Page-level layout details not shown in the mockups, following the tokens and components.
