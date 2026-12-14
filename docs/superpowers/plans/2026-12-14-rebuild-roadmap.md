# idev25 rebuild: the build plans

Design: `docs/superpowers/specs/2026-12-14-idev25-rebuild-design.md` (approved by the owner on 2026-12-14).

| Stage | Plan | Status | Needs | Where it can be built |
|---|---|---|---|---|
| 0 | [Audit](2026-12-14-rebuild-0-audit.md) | Written | Nothing | Cloud session |
| 1 | [The look and the laptop shell](2026-12-14-rebuild-1-look-and-shell.md) | Written; needs the corrections below before building | Stage 0's route list for Task 6 | Cloud session |
| 2 | [The phone's way in](2026-12-14-rebuild-2-way-in.md) | Written; needs the corrections below before building | Stage 0's route list for Task 4 | Cloud session; the owner runs the server steps |
| 3 | [Android app, look only](2026-12-14-rebuild-3-android-look.md) | Written | Stage 2 | The owner's Windows PC and phone |
| 4 | [Android app, stop and approve](2026-12-14-rebuild-4-android-stop-approve.md) | Written | Stages 2 and 3 | The owner's Windows PC and phone |
| 5 | Laptop: Overview and Portfolio | Not written | Stages 0 and 1 | Cloud session |
| 6 | Laptop: Deals and orders, AI research | Not written | Stages 0 and 1 | Cloud session |
| 7 | Laptop: Strategy lab | Not written | Stages 0 and 1 | Cloud session |
| 8 | Laptop: Replay and Screener in the new shell | Not written | Stages 0 and 1 | Cloud session |
| 9 | Laptop: System health and Settings | Not written | Stages 0 and 1 | Cloud session |
| 10 | Swap, then remove the old dashboard | Not written | Stages 5 to 9 | Cloud session; the owner runs the server steps |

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

- The glass is a little darker and bluer than the mockups (`rgba(40,62,104,0.45)`, blue light at 0.40, loss colour
  `#FF9A9A`). Measured, the drawn values left muted and loss text below the 4.5 to 1 readability rule at the brightest
  spot.
- The bridge does not move code out of `ui.py`. It builds the dashboard's own `App` object without the web server
  and calls a fixed list of its read methods.
- Pairing has a ten-minute window per device.
- Two small packages are added on the server: `cryptography` (to check the phone's signature) and `segno` (to print
  the pairing code in the terminal).

## Corrections the audit requires (pending)

The audit (`docs/design/rebuild/audit/`) found places where the design and the stage plans disagree with the current
dashboard. The design and the stage 1 to 4 plans are not edited yet; each item below says where. Stages 1 and 2 must
not be built until their items are settled. Line numbers are those of the files as they stand now.

- Stage 2 plan, `docs/superpowers/plans/2026-12-14-rebuild-2-way-in.md` line 297 (the "Consumes" line that lists the
  `App` read methods for the bridge):
  - `snapshot()` and `lookup(ticker)` can ask Groww for a login token. `snapshot` reads `self.broker`
    (`App.snapshot` in `trading_agent/ui.py`); `lookup` reaches the broker through `latest_price`, `holding` and
    `paper_only`. The design says the bridge never logs in to Groww, so the plan contradicts it. Waits for the owner's
    answer to question 2 of the audit summary (may the bridge use the Groww login?).
  - `deals()` and `names()` on that line are not route handlers, so `api.md` has no field list for them.
  - The bridge builds `ui.App(settings, dotenv=None)`. With no `.env` the dashboard's saved-settings flags
    (`real_orders_persisted`, `auto_trade_persisted`) fall back to the dashboard's memory (`App._persisted_orders`).
- Design, `docs/superpowers/specs/2026-12-14-idev25-rebuild-design.md`, "Modes" (heading line 171, table lines 175 to
  182, source sentence lines 184 and 185):
  - The dashboard's mode value (`settings.mode` in `/api/state`, from `App.snapshot`) has three values: `live`,
    `paper` and `recommend`. Real orders on with `AUTO_TRADE` off reads `live` there, which the table calls
    "Recommendations only".
  - It never carries the dry run; that is the Approvals card's practice-run state (`/api/approvals/state`).
  - Halt is a separate `halt` field.
  - The badge must say whether it uses the dashboard's memory (`auto_trade`, `mode`) or the saved settings
    (`auto_trade_persisted`, `real_orders_persisted`).
  - Line 185 cites "`ui.py` near line 937"; name `App.snapshot` instead.
- Design, line 277 ("the frontend never writes the live-order switches"): today the dashboard writes `AUTO_TRADE`
  (guarded by the word REAL, safety S52) and has the Enable card (S38). Waits for the owner's answer to question 1 of
  the audit summary (`docs/design/rebuild/audit/README.md`).
- Design, destination table (lines 252 to 262): the items under "Not in the design's table" in
  `docs/design/rebuild/audit/features.md` (the section starting at line 127) need destinations there, and so does the footer rule: the
  words "Paper trading only." are hidden when real orders can be on (S52, `features.md` row "The footer disclaimer").
- Stage 1 plan, `docs/superpowers/plans/2026-12-14-rebuild-1-look-and-shell.md`, the `modeFrom` signature (line 428),
  its test (lines 433 to 440) and the note on line 448:
  - It assumes `mode` and `auto_trade` are top-level fields of `/api/state`; they are under `settings`.
  - It assumes `mode` is `live` only when approvals are live; in the dashboard it is `live` whenever real orders and
    a Groww login are on, with approvals on or off.
- Existing code, not part of this branch, for the owner to decide: `/api/close` on the Live page reads the real
  broker's positions before it refuses (`App.close_position`, `trading_agent/ui.py` line 1982), so it can answer 400
  "no open position" before the 403 (safety S41).
