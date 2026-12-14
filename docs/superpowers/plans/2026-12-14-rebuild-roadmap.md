# idev25 rebuild: the build plans

Design: `docs/superpowers/specs/2026-12-14-idev25-rebuild-design.md` (approved by the owner on 2026-12-14).

| Stage | Plan | Status | Needs | Where it can be built |
|---|---|---|---|---|
| 0 | [Audit](2026-12-14-rebuild-0-audit.md) | Written | Nothing | Cloud session |
| 1 | [The look and the laptop shell](2026-12-14-rebuild-1-look-and-shell.md) | Written | Stage 0's route list for Task 6 | Cloud session |
| 2 | [The phone's way in](2026-12-14-rebuild-2-way-in.md) | Written | Stage 0's route list for Task 4 | Cloud session; the owner runs the server steps |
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
