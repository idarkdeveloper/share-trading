# idev25 rebuild: the build plans

Design: `docs/superpowers/specs/2026-12-14-idev25-rebuild-design.md` (approved by the owner on 2026-12-14).

| Stage | Plan | Status | Needs | Where it can be built |
|---|---|---|---|---|
| 0 | [Audit](2026-12-14-rebuild-0-audit.md) | Done: `docs/design/rebuild/audit/` | Nothing | Cloud session |
| 1 | [The look and the laptop shell](2026-12-14-rebuild-1-look-and-shell.md) | Built; look approved by the owner (2026-12-14) | Stage 0's route list for Task 6 | Cloud session |
| 2 | [The phone's way in](2026-12-14-rebuild-2-way-in.md) | Built; not switched on; checks on the server pending (runbook section 18) | Stage 0's route list for Task 4 | Cloud session; the owner runs the server steps |
| 3 | [Android app, look only](2026-12-14-rebuild-3-android-look.md) | Built on `claude/android-look`; a real phone not yet paired | Stage 2 | The owner's Windows PC and phone |
| 4 | [Android app, stop and approve](2026-12-14-rebuild-4-android-stop-approve.md) | Written | Stages 2 and 3 | The owner's Windows PC and phone |
| 5 | [Laptop: Overview and Portfolio](2026-12-15-rebuild-5-overview-portfolio.md) | Built; the owner approved the pages (2026-12-15) | Stages 0 and 1 | Cloud session |
| 6 | [Laptop: Deals and orders, AI research](2026-12-15-rebuild-6-deals-orders-research.md) | Built; the owner approved the pages (2026-12-15) | Stages 0 and 1 | Cloud session |
| 7 | [Laptop: Strategy lab](2026-12-16-rebuild-7-strategy-lab.md) | Built; the owner approved the page (2026-12-16). Read-only: the Run buttons for the four research tools are a separate step to build before stage 10 (the owner's decision, 2026-12-16) | Stages 0 and 1 | Cloud session |
| 8a | [Laptop: Replay in the new shell](2026-12-16-rebuild-8-replay.md) | Built; the owner approved the page (2026-12-21). Replay POSTs on their own frozen list of seven (owner decision D1, 2026-12-16); Ask Claude behind a paid-call confirmation (D3); browser check `--stage8`, 27 pictures in `docs/design/rebuild/stage8/` | Stages 0 and 1 | Cloud session |
| 8b | [Laptop: Screener in the new shell](2026-12-18-rebuild-8b-screener.md) | Built; the owner approved the page (2026-12-19), after the followed-investors list and preset were removed and the phone layout fixed. Read only: no new sending addresses (owner decision D1, 2026-12-18); big lists on a press (D2); browser check --stage8b, 32 pictures in docs/design/rebuild/stage8b/ | Stages 0, 1, 8a | Cloud session |
| 9 | [Laptop: System health and Settings](2026-12-19-rebuild-9-health-settings.md) | Built; the owner approved the pages (2026-12-21). Settings on a third frozen list of seven sending addresses; the real-order controls on their own cards with today's words; while stopped no Enable, raise, automatic trading or safeguard off (D1, 2026-12-19); OFF for a safeguard off (D3); browser checks --stage9 and --stage9s | Stages 0 and 1 | Cloud session |
| 9b | [Laptop: the practice side, the Ask bar, dismiss and restore, the rest of the stock page](2026-12-22-rebuild-9b-practice-side.md) | Part 1 (the practice side): Built (2026-12-22); not approved, the owner has not looked at it yet (`docs/design/rebuild/stage9b/`). Part 2 (dismiss and restore, the paper order of a card, the hand-offs, position size and trade cost): Built (2026-12-23), not approved, the owner has not looked at it yet ([plan](2026-12-22-rebuild-9b-part2-dismiss-handoffs.md), `docs/design/rebuild/stage9b-2/`); Part 3 (search, Ask and voice): Built (2026-12-23), not approved, the owner has not looked at it yet ([plan](2026-12-23-rebuild-9b-part3-search-ask-voice.md), `docs/design/rebuild/stage9b-3/`); its three decisions were answered by the owner on 2026-12-23 (voice: both; search: shares and pages; Ask follows the Practice view). Part 4 (the rest of the stock page, US, UK and Japan stocks, the fan chart, Export JSON and Open in Screener): Built (2026-12-24), not approved, the owner has not looked at it yet ([plan](2026-12-23-rebuild-9b-part4-stock-page-strategy.md), `docs/design/rebuild/stage9b-4/`) | Stages 6 and 9 | Cloud session |
| 9c | [Laptop: the Run buttons of the four research tools](2026-12-24-rebuild-9c-research-run-buttons.md) | Planned (2026-12-24); nothing built | Stages 7 and 9b | Cloud session |
| 10 | Swap, then remove the old dashboard | Not written | Stages 5 to 9 | Cloud session; the owner runs the server steps |

Stage 9, decided by the owner on 2026-12-19 (plan decisions D8, D9, D10; safety rules S51, S63, S65): Stop cancels a waiting raise of the approvals budget or per-order limit; a pre-market failure file that cannot be read blocks buys; a Groww login log that cannot be read stops token requests. One question about stage 9 is still open: a pre-market run whose steps were all skipped still counts as a pass for the buy block.

The phone's system feed now carries the health statuses `unknown` and `unreadable` and the engine's `needs_you` count (stage 9 Part A; a test shows they pass through the feed's scrubber). The Android app is not in this repository, so how it shows them has not been checked.

## Why stages 5 to 10 have no plan yet

A plan names exact routes, response fields and controls. For the laptop pages those come from the four lists stage 0
produces (`docs/design/rebuild/audit/`). Writing the page plans before the audit would mean guessing field names for
about fifty routes, and a wrong guess in a plan is worse than no plan. Each of stages 5 to 9 gets its plan as soon as
stage 0 is done; stage 10's plan is written when stage 9 is.

## Order

Stage 0 first. Then stage 1 and stage 2 in either order (they do not depend on each other). After stage 2 the phone
track (3, then 4) and the laptop track (5 to 9) are independent. Stage 4 ends with at least a week in dry run before
the owner decides about real orders.

## What changed in the design while planning

- Changed by the owner on 2026-12-15: the laptop is now flat dark teal (see the spec's "The look") and the phone has its own
  look, rose glow on near-black with frosted cards and a violet accent. The two no longer share tokens. The note below
  describes the stage 1 glass and is kept as history.
- (History) The glass is a little darker and bluer than the mockups (`rgba(40,62,104,0.45)`, blue light at 0.40, loss colour
  `#FF9A9A`). Measured, the drawn values left muted and loss text below the 4.5 to 1 readability rule at the brightest
  spot.
- The bridge does not move code out of `ui.py`. It builds the dashboard's own `App` object without the web server
  and calls a fixed list of its read methods.
- Pairing has a ten-minute window per device.
- Two small packages are added on the server: `cryptography` (to check the phone's signature) and `segno` (to print
  the pairing code in the terminal).

## Corrections made after the audit

The audit (`docs/design/rebuild/audit/`) found places where the design and the stage plans disagreed with the
current dashboard. These were corrected on 2026-12-14:

- **Design, "Modes":** rewritten. Seven badge texts, first match wins. Automatic trading and real orders are judged
  from the saved settings file (what the watch loads), not from the dashboard's memory. The dashboard's own mode word
  (`live`, `paper`, `recommend`) is not the badge. A new text covers real orders on with nothing placing them.
- **Design, destination table:** a Shell row, and a home for every feature the audit found the table had missed.
- **Design, rules for every laptop screen:** the frontend can never write `GROWW_LIVE_ORDERS`; the Order mode
  control and the Enable card stay exactly as guarded today until the owner decides (below); "Paper trading only" is
  never shown when real orders can be on.
- **Design and stage 2 plan, the phone's bridge:** it must not call `App.snapshot` or `App.lookup` (both build the
  broker and can ask Groww for a login token). The plan now names the methods it may call, where the rest of the
  data comes from, and a test that fails if the Groww login is ever reached. It reads the saved-settings flags from
  the real `.env` with `config.persisted_flags`.
- **Stage 1 and 2 plans, the badge:** `modeFrom` and `mode_badge` take the saved-file flags
  (`real_orders_persisted`, `auto_trade_persisted`), with the corrected field locations and the seven texts.

## The owner's decisions (2026-12-14)

1. **The new dashboard keeps both controls that lead to real orders:** Order mode (automatic trading, guarded by
   the typed word REAL) and the Enable card for real approvals (the typed word ENABLE and a green scorecard). They
   stay guarded exactly as today, and no easier route is added. They belong to stages 6 (Approvals) and 9 (Settings).
   2026-12-15: stage 6 built approvals only; Order mode and Enable are left for stage 9, pending the owner's confirmation.
2. **The phone's bridge never reaches the Groww login for anything the phone reads or looks up.** Stop and real approvals go
   through the engine's own functions, which use Groww exactly as the dashboard's Stop and Approve do, and only when real orders
   are switched on. Stage 2 is built as its plan now says: no `App.snapshot`, no `App.lookup`, and a test that fails if the
   Groww login is reached for a view or a look-up.

## Build decisions (2026-12-14)

These are the build controller's decisions, made while building stage 2 and recorded here so the later plans agree with the
code. They are not the owner's decisions above, and the owner can change any of them.

1. **Addresses.** The phone talks to two services on the server's Tailscale address, over plain HTTP inside the tailnet: the
   read service at `http://100.x.y.z:8788` and the actions service at `http://100.x.y.z:8789`. The pairing link carries both
   (`server=` for the actions service, `api=` for the read service; the server command takes `--api` and, left out, derives it
   from `--server` by changing the port to 8788). There is no `*.ts.net` name and no `tailscale serve` for these two ports.
   Stage 3's `parsePairLink` reads both fields, requires both hosts to be inside 100.64.0.0/10 or fd7a:115c:a1e0::/48, and
   accepts a device name of at most 40 characters (the server's rule: 1 to 40 ordinary characters).
2. **Links from Telegram to an offer.** The link is `http://<the paired read address>:8788/open/offer/<12-hex id>`; the route
   lives on the read service. The app's `offerIdFromLink` accepts it only when the host and port equal the paired READ address.
   The route, the `APP_LINK_BASE` setting and the Telegram button are not built yet: they are stage 4 work (stage 4 plan, Task 4).
3. **The stopped badge.** The server sends the badge word `stopped` and its own sentence (the one the laptop shows,
   `app_views.STOPPED_TEXT`). The phone shows the word STOPPED as the badge label and the server's sentence beneath it.
4. **The owner confirms a new phone key on the server** by typing the code shown on the PHONE's own screen
   (`app-device confirm`); until then the phone can look, reject and stop, and cannot approve.

## Assigned to stage 9b (owner's decision, 2026-12-15: they need a home before stage 10)

Stage 6 left these out. They are built in stage 9b, before the old dashboard is removed:

- **Practice side:** the Demo banner and its resets, the practice portfolio, the paper order, waiting orders, and "sold by stop-loss".
- **Ask bar and voice.**
- **Dismiss and Restore** of a recommendation.
- **Paper buy and look-up hand-offs** (from a look-up or a card to a practice order).
- **Stock-page parts:** financials, shareholding, technicals, similar stocks, the NSE/BSE switch, and foreign look-ups (US, UK, Japan).
- **Strategy lab, left out of stage 7 (2026-12-16):** the Monte Carlo fan chart (the engine already supplies `monte_carlo.fan`; it needs a multi-band chart component; the loss-limit share would need an engine change) and Export JSON / Open in Screener (the plan's owner decision 3; the Screener has the factor-screen preset). The owner decides where each goes before stage 10.

## Engine changes the owner asked for outside the stages

- **2026-12-15: a Groww timeout while placing is recorded as "check Groww", not "NOT placed".** Today the engine marks any error from the place
  call as failed and says the order was not placed, although a request that timed out may have reached Groww. Plan: [2026-12-16-engine-place-outcome-unknown.md](2026-12-16-engine-place-outcome-unknown.md), approved by the owner on 2026-12-16; built (engine tasks 1 to 5, reviewed); the runbook (section 8, "If an order's outcome is not known") says what to do, and its "Before relying on this" list must be done once with one real order before real approvals are switched on. The owner has not asked for the other engine change raised with it (a two-minute limit on
  the age of a review, enforced by the engine).
