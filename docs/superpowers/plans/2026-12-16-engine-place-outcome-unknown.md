# Engine: "Outcome Not Known" When Groww Times Out on an Approved Order — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When Groww does not answer clearly while an approved order is being placed, the engine records "outcome not known", tells you to check Groww, and never says "NOT placed". It then looks the order up by its reference, read-only, and tells you what it found.

**Architecture:** The Groww client already knows the exact moment an order request leaves the machine. It now raises one new exception, `OrderOutcomeUnknown`, for every failure at or after that moment that is not a clear refusal. The approvals engine turns that exception into a new offer status, `unknown`, which counts as money at work everywhere and can never be placed again. The watch (and a new CLI command) look the order up by its `AP-<ID>` reference with a read-only call, at most once a minute and 30 times; a found order becomes `placed` or `done`; only you can mark it "not placed", from the server's command line.

**Tech Stack:** Python 3.15, `requests`, pytest with fakes (`tests/conftest.py` `FakeSession`, the `World` fake in `tests/test_live_offers.py`), Node harnesses for the laptop model.

**Spec:** the owner's request recorded in `docs/superpowers/plans/2026-12-14-rebuild-roadmap.md` (section "Engine changes the owner asked for outside the stages", the 2026-12-15 entry) and the "Decisions" section below, which settles questions 1 to 7 of that request.

## Global Constraints

- This is real-money code. No safety control is weakened. There is no new or easier route to a real order. The kill switch stays releasable only from the CLI.
- How orders are sent does not change: same request, same body, same reference `AP-<ID>`, same single retry inside `GrowwBroker._place`. Nothing in this plan sends an order. Resolution uses read-only GET calls only (`order/status/reference/…`, `order/status/…`, `order/detail/…`); the kill switch may also cancel, as it does today.
- When in doubt, `unknown`. A failure is `failed` only when the request certainly never left the machine or Groww clearly refused it (table below).
- An `unknown` offer is never reported as placed and never as not placed. It counts as money at work in every budget check, blocks a second order for the same offer and a new offer for the same stock and side, and is never pruned from the file.
- One message per event, sent only by the process whose compare-and-set won. No message is ever retried (`notify.py:196-199` already never resends an email after a timeout).
- The practice (dry-run) path is unchanged: the practice account never raises `OrderOutcomeUnknown`, has no look-up, and its failures read as today.
- The phone feed and the dashboard's `PUBLIC_FIELDS` are unchanged; the new status travels as a new value of `status` and the reference travels inside the existing `error` text.
- No real keys, account figures, holdings or people's names in code, tests, docs or logs. Tests use fakes only; the network guard in `tests/conftest.py` (`no_real_network`, line 170) stays as it is.
- The literal `status="unknown"` is written as a string in `live_offers.py` (the status-set tests read the file with a regular expression).
- `ruff`, `mypy` and the full suite stay green, also as an unprivileged user (uid 65534).

**Task checks** (the last steps of every task): `python -m pytest -q` (the full suite; it runs the Node harnesses), the same command as an unprivileged user (uid 65534), `python -m ruff check .`, `python -m mypy`. Expected: all pass.

## Review Focus

The failure modes that would cost money, most likely first. Each has its test in the owning task.

1. **A silent "not placed" that was placed.** The retry after a timeout is refused by Groww (for example a duplicate reference), or Groww answers 5xx, or something fails after Groww accepted the order. Expected: `unknown`, never `failed`, and no "NOT placed" anywhere. Task 1 (`test_a_refusal_of_the_retry_is_outcome_unknown`, `test_an_error_after_groww_accepted_is_outcome_unknown`), Task 5 (`test_an_exception_after_the_claim_is_not_worded_not_placed`).
2. **A double order.** An `unknown` offer is approved again from Telegram, the laptop or the phone, or resolution sends something. Expected: refused with the "may have reached Groww" sentence; no second POST; resolution makes no write call at all. Task 2 (`test_an_unknown_offer_is_never_placed_again`), Task 3 (`test_the_lookup_only_reads`).
3. **A budget under-count.** An `unknown` buy is left out of the claim, the review's budget line or the sizing, is pruned from the file, or drops out of view after a restart. Expected: it counts at its `est_value` everywhere and stays on file and on the Recent list. Task 2 (`test_an_unknown_buy_counts_against_the_budget_everywhere`, `test_an_unknown_offer_is_never_pruned`, `test_unknown_survives_a_restart`).
4. **A stuck offer with no way out.** Look-ups never work (endpoint changed, token blocked). Expected: other stocks can still be offered and approved; only the same stock and side is blocked; `offer-outcome <code> --not-placed` frees it. Task 3 (`test_one_unknown_offer_does_not_stop_other_trading`, `test_mark_not_placed_frees_the_budget_and_tells_once`).
5. **A login or request storm.** Groww is down or the token is in cool-down while an offer is `unknown`. Expected: at most one look-up per offer per 60 seconds and 30 in all, through the watch's existing client, none while halted or outside the Groww window. Task 3 (`test_lookups_are_spaced_and_stop_after_30_with_one_message`, `test_the_watch_uses_its_own_client_and_never_runs_while_halted`).

---

## Engine facts

Read from the code at commit `91173bf`. Line numbers are as of that commit.

**Offers and their statuses (`trading_agent/live_offers.py`)**
1. Statuses are assigned in place, there is no list: `pending` (`make_offer`, 388), `executing` (`claim`, 213), `placed` / `done` / `failed` (`_place`, 531, 537-539), `expired` (`_expire_if_due` 478, `expire` 485), `rejected` (`reject`, 492), `done` again in `reconcile` (574).
2. `OfferBook.update` is a compare-and-set under a file lock (179-191); `_locked` waits up to 10 s for the lock (57-62), so `update` can raise `TimeoutError`.
3. `_save` prunes the oldest offers past 300 (`KEEP_OFFERS`, 47) but never `pending`, `executing` or `placed` (161-168).
4. `claim` (193-216): `pending` → `executing` under the lock. For a buy it adds `used` (the ledger's cost) and `busy` = the `est_value` of other buys of the same mode in `executing` or `placed` and not filled (207-209), against `limit * 1.0001` (210). This is the only place in-flight money is counted.
5. `checks()` budget row counts `used + value` only, not in-flight buys (437-439). `make_offer` sizes from `budget - used` only (364-366).
6. `make_offer` refuses a second open offer for the same stock, side and mode only while the first is `pending` or `executing` (352-354).
7. `approve` (498-523) re-checks everything, then `claim`, then `_place`. A non-pending offer is refused "This offer is already <status>." (507; `claim` 203; `reject` 495). `review` of a non-pending offer shows one check `("status", False, "this offer is <status>")` (465-467).
8. `_place` (525-551): ANY exception from `deps.place` marks the offer `failed` with `error = "<Type>: <message>"` and sends `result_text`, which says "NOT placed" (529-534, 636-637). Nothing is retried. On success the status is `done` for a broker status `filled`/`partial`/`failed`, else `placed`; `failed` with nothing filled becomes `failed` (535-539); fills go to the ledger (544-545); `deps.record` writes the order history (546-549); one `_tell` (550).
9. `apply_fill` (218-236) and `used` (241-243): what "at work" means is the ledger's cost; `summary` (592-604) shows `used` and `remaining = budget - used`; `recent` is the non-pending offers, newest first, 15 at most (603).
10. `reconcile` (553-583) moves `placed` → `done` and fills the ledger, but nothing in `trading_agent/` calls it; only `tests/test_live_offers.py:305-313` does. So a `placed` offer is never updated today, and `result_text`'s "I will tell you when it is" (641) is not kept.
11. `Deps` (247-260): `place(offer, qty, reference id)`, `record`, `send`, optional `status` (order id → status). `_tell` swallows a failed send (585-589).
12. Practice: `paper_gate.scorecard` reads only `dry` offers with status `done` (`paper_gate.py:34-35`).

**The real wiring (`trading_agent/live_approval.py`)**
13. `approved_reference(offer_id)` = `"AP-" + offer_id.upper()` (62-66): 15 characters, one hyphen, the same for every attempt.
14. `build_deps` (69-143): the Groww client is built lazily per `build_deps` call (84-87); live `place` = `groww().submit_order(symbol, side, qty=qty, reference_id=approved_reference(ref))` (113-115); practice `place` = `LocalPaperBroker.submit_order` (116-118); `record` writes `state.json` `live_orders` with **no** notifier (120-129); `send` = one `notifier.send("[ORDER] <first line>", …)` (131-135); `status` = `confirm_order(id, tries=1)`, live only (137-143).
15. `approvals_for(settings, *, mode=None)` (146-152) builds deps for the given or effective mode.
16. `PUBLIC_FIELDS` (198-199) and `_public` (202-205) are what the laptop, the legacy dashboard and the phone see.
17. `api_approve` (246-269) runs `approve` on a thread named `approved-order`, waits 4 s, returns `{"started": true}` or `{"started": false, "offer"}`; any non-`Refused` exception becomes the 400 text `"<Type>: <message>"` (259-261).

**The Groww client (`trading_agent/groww.py`)**
18. `GrowwBroker` default timeout is 30 s per request (628, 677). `_req` (684-703): a JSON body with `status: FAILURE` raises `GrowwAPIError(message, status)` where `status` is the HTTP status if ≥ 400, else Groww's numeric code (692-697); a non-JSON body raises `HTTPError` via `raise_for_status` for 4xx/5xx, else a plain `RuntimeError` (689-691); a JSON body with an error status raises `requests.HTTPError` (698-702).
19. `submit_order` (980-1066), before any order request: `refuse_bse_only` (`ValueError`), `_require_live` (`Halted`, `LiveOrdersDisabled`, `WrongIP`, all `PermissionError`; 745-761), the buy gate and collar (`PermissionError`), `latest_price` (GET; `LookupError` or any `requests` error, 998), `sellable_qty` (GET, 1006), `tick_size` (errors swallowed), quantity and reference checks (`ValueError`, 1003-1026). Then `_place` (1035-1042); a sell's failure whose text mentions DDPI/e-DIS becomes `GrowwAuthorisationError` (1037-1042). After `_place` returns: building the order dict, `confirm_order`, `_cancel_if_unfilled`, the sell remark check (1043-1065); `confirm_order` (939-977) and `_cancel_if_unfilled` (1068-1096) swallow their own errors.
20. `_place` (1098-1112): POST `order/create`; on `requests.ConnectionError` or `requests.Timeout` only, it looks the order up by reference (`found.get("groww_order_id")` → return it) and otherwise POSTs once more with the same body and reference (1112). Every other exception propagates unchanged. An exception from the retry propagates unchanged too, so a retry refused by Groww (for example as a duplicate of the first, timed-out attempt) reaches `live_offers._place` as a plain refusal today.
21. Read-only look-ups that exist: `order_status(groww_order_id)` (930-931), **`order_status_by_reference(reference_id)` = GET `order/status/reference/<ref>` (933-934)**, `order_detail` (936-937), `order_list(page, page_size)` = today's orders (1121-1125). None of them calls `_require_live`. `classify_status` maps Groww's status to `filled` / `failed` / `open` (163-169; `EXECUTED`, `COMPLETED`, `DELIVERY_AWAITED` / `REJECTED`, `FAILED`, `CANCELLED`, 51-52). `cancel_order` (1127-1129) is never refused by the kill switch.
22. The tests assume Groww answers a reference it does not know with `{"status": "FAILURE", "error": {"code": "GA004", …}}` (`tests/test_groww_live.py:151`); that is a fake, not a verified Groww answer. `groww_check._cancel_if_placed` treats an answer without `groww_order_id` as "nothing was placed" and an exception as "check the Groww app" (`groww_check.py:108-128`); `live_test` checks that the reference look-up finds a real order (242-244).

**The kill switch (`trading_agent/killswitch.py`)**
23. `AGENT_PREFIXES = ("TA-", "VT-", "SL-", "AP-")` (34). `engage` (101-121) always runs five steps. `_cancel_at_groww` (154-220): returns early with a sentence when live orders are off (157-159), no client is given (160-162) or the client cannot be built (163-167); lists up to 5 pages of 100 of today's orders (168-176); cancels every **open** row whose reference starts with an agent prefix or is a bare offer id in the book (177-191); lists GTTs (192-220). It never looks at the offers book except for the bare-id rule (223-233). An order whose outcome is unknown is therefore cancelled only if it shows up open in that list; otherwise nothing is said about it. `summary` (277-305) is the alert text and what the CLI and the phone show.
24. While `state/HALT` exists the watch idles (`watch.py:726-733`), no token is requested, and the CLI refuses every command not in `HALT_ALLOWED` (`cli.py:622-642`).

**The watch and the order history**
25. `Watcher.sync_live` (`watch.py:520-539`) runs only with a live Groww broker inside the Groww window (`tick`, 787-789, 828-829); it calls `live.refresh_open_orders` (`live.py:98-110`), which re-reads `state.json` orders with status `open` and, through `record_order` with the watch's notifier, emails "Live Groww order did not go through" when one turns `failed` (`live.py:47-70`, 82-95).
26. The AUTO_TRADE path (`agent.py:529-534`) records any non-`ValueError`/`PermissionError` from `submit_order` as "[ORDER NOT_PLACED] … did not go through" (`live.record_order_error`, `live.py:73-79`). AUTO_TRADE and approvals never run together (`live_offers.py:309-311`).

**Messages**
27. Telegram Place button (`telegram_bot.py:941-952`): the result is sent by the approvals (`_tell`); a `Refused` is answered "Not placed: <reason>"; **any other exception is also answered "Not placed: <Type>: <message>"**, even when it happened after the claim.
28. Every approved-order message is one `notifier.send` with subject `[ORDER] <first line of result_text>` (`live_approval.py:131-135`). I could not find the commit of the earlier "three emails" fix; the rule this plan keeps is one `_tell` per status change, sent only after a successful compare-and-set.

**The phone's way in**
29. `app_views._public_offer` copies exactly `PUBLIC_FIELDS` plus `remark`; `error` and `remark` are cleaned with `_clean_text` (`app_views.py:125-133`); `write_offers` writes `offers.json` from `api_state` (264-277); `_order_state` passes an offer's `status` through to the Ideas feed (293-306).
30. `app_bridge._approve` (680-723): status `failed` → `{"ok": false, "refused": ORDER_FAILED, "offer"}` (721-722, text at 112); **any other status → `{"ok": true, "offer"}`** (723). A request that raises is answered `COULD_NOT` (426-433). `_safe_report` copies only named keys of the stop report (187-218); `_clean_engage` decides whether a later Stop must run the engine again (221-235).
31. Phone app (branch `origin/claude/android-look`): `app/lib/ideas/recommendation_card.dart:11-20` maps unrecognised states by capitalising them ("Unknown"). The stage 4 plan (`2026-12-14-rebuild-4-android-stop-approve.md:124-126`) turns any `ok: false` approve answer into "Not placed" with the sentence.

**The two dashboards**
32. Laptop model `trading_agent/ui/next/pages/approvals-model.js`: `orderStatus` (60-77) words each status; anything else is `"Unknown: <word>"`, tone warning (76). A non-pending offer has Review and Place off (178). The page-wide "an order is being placed" lock counts only `executing` in `recent` (280-281). `outcome` (344-374) maps a `started: false` answer by status; any status it does not know is the generic Unknown (372). `deals.js:293` ends the page's own "Unknown" only when the engine shows `done`, `failed`, `rejected` or `expired`.
33. Legacy dashboard `trading_agent/ui/index.html`: `aprStatus` (855) words each status and shows an unknown one raw; Recent rows show `error` (893); after Place the toast is `"Done: " + word` (938).

**Tests that pin today's behaviour**
34. `tests/test_live_offers.py:192-202` (any exception → `failed`, "NOT placed", not retried); `tests/test_groww_live.py:138-156` (timeout → look-up → one retry with the same reference); `tests/test_next_deals.py:119-133` and `tests/next_deals_harness.js:588-596` (the engine's status set is exactly seven words, and the model words each without "Unknown"); `tests/next_deals_harness.js:411-414` (failed wording); `tests/test_app_bridge.py:673-677` (failed → `ORDER_FAILED`) and 2934 (non-pending statuses get no review code); `tests/test_killswitch.py:398-470` (AP- cancelling, helpers `_engage_with`, `_open_row`, `_book_offer`).

---

## Decisions

**1. Representation: a new offer status `unknown`.**
Reason: every reader already branches on `status` (facts 3-9, 29-33); a flag on `failed` would be read as "not placed" by every one of them that is not changed, which is the bug. A new value fails closed where readers do not know it: the laptop shows "Unknown: …" with Place off (fact 32), the bridge's review issues no code for a non-pending offer (fact 30), `approve`/`claim`/`reject` refuse anything not `pending` (fact 7). Rejected: `failed` plus `outcome_unknown: true` (every reader would have to learn the flag, and missing one is silent).
What each reader does today with `unknown`, and the change:

| Reader | Today with `unknown` | Change (task) |
|---|---|---|
| `claim` budget (`live_offers.py:207-209`) | not counted: under-count | counted, via `OfferBook.placing` (2) |
| `checks()` budget row, `make_offer` sizing (437-439, 364-366) | not counted | counted with executing and placed buys (2) |
| `make_offer` duplicate guard (352-354) | not blocking | blocks the same stock, side, mode (2) |
| `_save` pruning (164) | can be pruned | never pruned (2) |
| `approve`, `claim`, `reject`, `review` sentences | "already unknown" | the fixed sentence S7 (2) |
| `summary.recent` (603) | can fall off after 15 newer offers | always listed first (2) |
| `result_text` (632-646) | falls to "placed but nothing filled" | S1 / S2 / S3 (2, 3) |
| `paper_gate` (dry `done` only) | ignores | none |
| kill switch (fact 23) | not looked at | looked up by reference, reported (4) |
| bridge approve answer (fact 30) | `ok: true`: reads as placed | `{"ok": false, "unknown": S5, "offer"}` (5) |
| bridge stop report (fact 30) | — | carries `orders_unknown`; not "clean" (4) |
| phone feed (fact 29) | passes `unknown` and `error` through | none (schema unchanged) |
| laptop model (fact 32) | "Unknown: unknown", Place off | word S4, `outcome` kind `unknown` (2, 5) |
| `deals.js` (fact 32) | page Unknown never ends | `unknown` ends the page's own Unknown: the engine now holds it (5) |
| legacy dashboard (fact 33) | raw "unknown"; toast "Done: unknown" | word S6 and toast S6b (5) |
| Telegram result (fact 28) | — | S1 (2) |
| Telegram Place exception (fact 27) | "Not placed: …" | S8 when the offer is no longer pending (5) |
| Android app (fact 31) | "Unknown" | follow-up for its own branch (below) |

The page-wide laptop lock (fact 32, 280-281) is **not** extended to `unknown`: the engine itself blocks the same offer and the same stock and side, and counts the money; locking every offer would let one stuck order stop all trading on the laptop.

**2. Which failures are `unknown`.** Decided where the request leaves the machine, in `GrowwBroker._place` and `submit_order`, because only there is it known whether the order request was sent; `live_offers` maps `OrderOutcomeUnknown` to `unknown` and everything else to `failed` exactly as today. Rejected: classifying by exception type in `live_offers` (a `requests.Timeout` from the price read before sending (fact 19) looks the same as one from `order/create`, so every price-read timeout would become a false alarm and a 30-minute look-up). The table is below.

**3. Resolution: yes, by a read-only look-up of `AP-<ID>`** (`order_status_by_reference`, `groww.py:933-934`), plus `order_status`/`order_detail` through the existing `deps.status` for the fill. It runs from the watch's `sync_live` (live broker, Groww window, never while halted), through the watch's own client (no new login), at most once per offer per 60 s and 30 times in all; any process may also run it once on demand with `offer-outcome <code>`. Found → the same code path a normal placement takes (`placed` or `done`, ledger, order history), one message. Not found or an error → stays `unknown`, one more look-up counted; after the 30th, one message (S2) and no more automatic look-ups. **Never automatic "not placed":** the tests' "not found" answer is a fake (fact 22) and a just-sent order may not be visible yet. Only you mark it, with `offer-outcome <code> --not-placed` on the server, which first does one more look-up and refuses if Groww has the order. No resolution from the dashboards or the phone (rejected: a button that frees budget would be an easier route than the CLI-only release of the kill switch). Rejected: using `order_list` (today's orders only; paging; heavier).

**4. The kill switch.** After today's list-and-cancel, it reads the offers book (a file read, like `_approved_bare_id`) for live `unknown` offers. One whose reference was in today's list is already handled. For each other one it does one `order_status_by_reference`: open with an id → `cancel_order` (reported as cancelled, or failed); anything else (not found, not open, error, no client, live orders off) → a line under the new key `orders_unknown`, printed as S9. The phone's stop answer shows these lines and a Stop with any of them is not "clean", so a further Stop runs the engine again.

**5. Wording.** Exact strings in the Wording table below. No message for an `unknown` offer contains "NOT placed" or "placed". One message per event: unknown (S1), found (S3), still not known after 30 look-ups (S2), marked not placed by you (failed branch with S10).

**6. Compatibility and restart.** New offer fields are internal and optional (`reference`, `lookups`, `last_lookup_at`, `gave_up_at`, `found_later`); older offers lack them and read with defaults. `PUBLIC_FIELDS`, `offers.json` and `/v1/offers` keep their keys; only a new `status` value appears. The bridge's approve answer gains a new shape for this case only. On restart an `unknown` offer stays `unknown`, keeps counting, and look-ups continue from the stored count. Rolling the code back while an offer is `unknown` would under-count it (old `claim` and `_save` do not know it): the runbook says to resolve every unknown offer before rolling back. The practice path is unchanged (no `OrderOutcomeUnknown`, `lookup` is `None`).

**7. Out of scope.** The two-minute review rule in the engine (not asked for). Any change to how orders are sent, their body, reference or the existing single retry. Any new retry of a place call. Wiring `Approvals.reconcile` for `placed` → `done` (fact 10; see "Needs owner decision"). The AUTO_TRADE path's wording (fact 26). Offers stuck in `executing` after a crash. The display figures `used`/`remaining`. The Android app's words (its own branch).

### Exception classification (what `GrowwBroker._place` / `submit_order` raise)

| Where and what | Classification | Why |
|---|---|---|
| Anything raised before `_place` is called (fact 19): `ValueError`, `PermissionError` (`Halted`, `LiveOrdersDisabled`, `WrongIP`, buy gate, collar), `LookupError` and any `requests` error from the price or free-share reads, building the client (`GrowwTokenUnavailable`) | `failed`, today's words | no order request was sent |
| First POST: `GrowwAPIError` (JSON `FAILURE`) with HTTP status < 500 or none | `failed` | Groww answered and refused |
| First POST: `requests.HTTPError` 400-499 except 408 and 409 (e.g. 400, 401, 403, 404, 422, 429) | `failed` | refused before processing |
| First POST: `GrowwAuthorisationError` for a sell (DDPI/e-DIS text in a refusal) | `failed` | Groww refused the sell |
| First POST: `GrowwAPIError` with HTTP ≥ 500 | `unknown` | server error: may be half processed |
| First POST: `requests.HTTPError` ≥ 500 (500, 502, 503, 504), 408 or 409 | `unknown` | a gateway or timeout answer, or a conflict that may be this very order |
| First POST: plain `RuntimeError` (a 2xx/3xx with a non-JSON body) | `unknown` | Groww answered success but unreadably |
| First POST: `requests.ConnectionError` or `requests.Timeout` (incl. `ReadTimeout`, `ConnectTimeout`, `SSLError`, `ProxyError`), then the look-up finds the order | placed (as today) | — |
| …the look-up does not find it, then the one retry (as today) succeeds | placed (as today) | — |
| …the retry raises **anything**, refusals included | `unknown` | the first attempt may have reached Groww; a refusal of the second says nothing about the first. `ConnectTimeout` is kept `unknown` too: through a proxy a connection can be made to the proxy and the request forwarded |
| First POST: any other `requests.RequestException` (`ChunkedEncodingError`, `ContentDecodingError`, …) or any other exception | `unknown` | an answer had started, or the cause is not known |
| After `_place` returned (the order dict, confirmation, buy wait, remark check) any exception | `unknown` | Groww accepted the order |

`OrderOutcomeUnknown` is never converted into `GrowwAuthorisationError`.

### Wording (exact strings; `{head}` is `result_text`'s existing head, e.g. `BUY 5 × SAMPLEA (#3F9A)`)

- **E1** — the offer's `error` when it becomes `unknown`: `The order may have reached Groww ({cause}). Reference {reference}.` (`{cause}` is the underlying exception's type name, e.g. `ReadTimeout`; no exception message, which can carry an address.)
- **S1** — Telegram/email when it becomes `unknown`: `<b>{head}: outcome NOT KNOWN.</b> The order may have reached Groww. Check Groww now for {SIDE} {qty} × {symbol} (reference {reference}). It will not be sent again. The engine looks it up at Groww and tells you what it finds.`
- **S2** — after the 30th look-up found nothing: `<b>{head}: outcome still NOT KNOWN</b> after {n} look-ups. Check Groww now (reference {reference}). If Groww has no such order, run on the server: python -m trading_agent offer-outcome {code} --not-placed; if it was placed: python -m trading_agent offer-outcome {code} --placed QTY PRICE` (fix round 1: both commands named).
- **S3** — found: the existing `placed`/`done` texts with `found at Groww: ` after `{head}: `; for `placed` the end is `Check Groww for the fill.` instead of `I will tell you when it is.` Example: `<b>{head}: found at Groww: filled</b> 5 × 420.00 = ₹2,100.`
- **S4** — laptop model word: `Outcome not known: check Groww` then `. ` and the offer's `error` when present; tone `warning`.
- **S5** — bridge approve answer key `unknown`: `Not known whether the order reached Groww. Check the Groww app now. It will not be sent again.`
- **S6** — legacy `aprStatus.unknown`: `outcome NOT KNOWN: check Groww`. **S6b** — legacy toast after Place: `Outcome not known: the order may have reached Groww. Check Groww now. It will not be sent again.`
- **S7** — `approve`, `claim`, `reject` refusal and the `review` status check for an `unknown` offer: `This offer's order may have reached Groww and its outcome is not known. Check Groww.` (the review check text is the same sentence).
- **S8** — Telegram Place when `approve` raised something other than `Refused` and the offer is no longer `pending`: `Outcome not known for offer #{code} ({Type}). The order may have reached Groww. Check Groww now.` When the offer is still `pending`, today's `Not placed: {Type}: {message}` stays (nothing was claimed).
- **S9** (fix round 2: variants, each ending `CHECK THE GROWW APP`) — kill switch summary line per `orders_unknown` entry: `NOT CONFIRMED: {SIDE} {qty} {symbol} (ref {reference}): outcome not known; {why}: CHECK THE GROWW APP`, where `{why}` is one of: `live orders are off, so it was not looked up` / `no Groww client was given, so it was not looked up` / `Groww could not be reached, so it was not looked up` / `over the look-up limit, so it was not looked up` / `out of time, so it was not looked up` / `orders of unknown outcome are still being looked up; a second message follows` (the answer and the first alert; the look-ups run after them, in the background for the dashboard and the phone; the second alert, `[HALT] orders of unknown outcome looked up`, has the result and is kept in `state/kill_lookups.json`, shown in the approvals state while halted) / `the look-up at Groww failed, so it is not known whether the order is open` / `trading was released before it was looked up, so it was not looked up` (after a release the background look-ups cancel nothing and write no result; the alert `[HALT] orders of unknown outcome were not looked up` says so; if the look-ups themselves fail the second alert reads `The look-ups failed, so orders of unknown outcome were not confirmed. Check the Groww app for those orders: …`) / `looked up at Groww and not found open` / `Groww returned an order that could not be identified as this offer's`. Unreadable offers file: `NOT CONFIRMED: the approvals file could not be read: orders of unknown outcome cannot be listed: CHECK THE GROWW APP`. The phone's cleaning removes `(ref …)`.
- **S10** — the `error` of an offer you marked: `You checked Groww and marked it not placed (offer-outcome). Its budget is free again.` (sent through the existing `failed` branch: `<b>{head}: NOT placed.</b> …`).
- **S11** (fix round 1) — an answer that is not this offer's: `<b>{head}: Groww returned an order that does not match this offer.</b> Check Groww now (reference {reference}). It was not recorded; the offer stays outcome not known.` Sent once per offer.
- **S12** (fix round 1) — the record of an unknown outcome could not be written (lock timeout): `<b>{head}: outcome NOT KNOWN</b> and the engine could not record it. Check Groww now for {SIDE} {qty} × {symbol} (reference {reference}). It will not be sent again.`
- **S13** (fix round 1) — found after the owner marked it not placed: `<b>{head}: found at Groww AFTER it was marked not placed.</b> Check Groww now (reference {reference}). ` and then the S3 text. An order the owner recorded as placed: `recorded by you: ` after `{head}: `.
- **S14** (fix round 1) — Groww's answer differs from what the owner recorded with `--placed`: `<b>{head}: Groww's answer differs from what you recorded.</b> You recorded {n} filled; Groww shows {status}, {m} filled (reference {reference}). Nothing was changed: check Groww now.` Sent once per offer.
- **S15** (fix round 1) — `offer-outcome` when a look-up did not answer: `The look-up failed ({Type}): Groww's answer is not known. Check the Groww app before marking.` (and, for `--not-placed` / `--placed`: `Nothing was changed. If you have checked the Groww app yourself, run the command again with --without-lookup.`); `--placed` with a price more than 20% from the offer's: `{price} is more than 20% away from the offer's price {ref}. If you have checked it in the Groww app, say so with --price-checked.`
- **S16** (fix round 3) — a placed order Groww shows finished with nothing filled: the offer's `error` and the message `<b>{head}: NOT placed.</b> Groww shows this order as {STATUS}, with nothing filled.`; one message (not sent again when the watch's own "did not go through" email already said it). Filled: the normal `filled` text.
- **S17** (fix round 3) — the guard: `An offer to {side} {symbol} is already open (#{code}): {state}.` where `{state}` is `waiting for approval` / `being placed right now` / `outcome not known: check Groww` / `placed and not fully filled yet`; the same sentence names it in a refused claim. A recommendation that could not become an offer for that reason: `[OFFER] no offer for {SIDE} {SYMBOL}` / `No offer was made for this recommendation: {sentence} Check Groww for that order; if it is finished the engine reconciles it within minutes, or resolve it with: python -m trading_agent offer-outcome <code>` (once per stock and side per day).
- **S18** (fix round 3) — damaged money files (once until the file changes; also the refusal text everywhere): `The approvals file could not be read; approvals are off until it is repaired: {path}`, `The budget file could not be read; buys are off until it is repaired: {path}`, `day brake: its file could not be read, so the brake counts as ON: no new buys until it is repaired: {path}`; the alert subject `[APPROVALS] the {approvals|budget|day brake} file could not be read` and body `{sentence}` + `Nothing was overwritten. Repair it or restore the last good copy (docs/runbook.md, section 8).`
- **S22** (fix round 5) — `--placed QTY` below what the engine already holds: `The engine already holds a larger fill of {N} for this order; nothing was changed.`; `--without-lookup` used after a look-up that did not answer: `Nothing was checked at Groww for this order: you said you checked the Groww app yourself (--without-lookup).`; the kill switch's alert after a release: `Trading was released before the look-ups finished, so nothing more was asked of Groww after that and nothing more was cancelled. Cancelled before the release: {lines or none}. Check the Groww app for orders of unknown outcome (python -m trading_agent offer-outcome --list).` (the stop has a random token in `state/HALT.token`, beside the HALT record; a new stop has another).
- **S23** (follow-up round) — `offer-outcome <code> --stuck`: `This offer has been being placed for {n} minutes. --stuck is only for one that has been being placed for more than 15 minutes ({m} more minutes). Nothing was changed.`; `This offer has no usable claim time, so it cannot be told how long it has been being placed. Nothing was changed.`; `This offer is now {status}, not being placed. Nothing was changed.`; success: `Offer #{code} moved from 'being placed' to 'outcome not known'. It keeps counting against the budget and blocking its stock and side. The engine now looks it up at Groww by its reference …`; `--list`: `being placed for {n} minutes: old enough for --stuck` / `younger than 15 minutes`. Kill switch, look-ups stand down while HALT is still on: `[HALT] orders of unknown outcome were not looked up by this run` / `Trading is still stopped, but the look-ups of orders of uncertain outcome were not done by this run (they may be done by the other stop). Cancelled before this stopped: {lines or none}. Check the Groww app for those orders (python -m trading_agent offer-outcome --list).`
- **S21** (fix round 4) — `--placed` while Groww shows the order open: `Groww shows this order as {STATUS}: it is still open at Groww, so a final fill cannot be recorded (the rest can still fill). Cancel it in the Groww app, or wait until it has finished.` A damaged budget or day-brake file: the same sentences as S18, shown as `buys_off` (buys only) on the pages, the phone feed and the legacy dashboard; only the approvals file is `approvals_error` (everything).
- **S19** (fix round 3) — Telegram: a second press on an offer being placed: `This offer is being placed right now. Wait for its result; nothing more was sent.`; on a placed one: `This offer's order is placed and open at Groww; nothing more was sent.`
- **S20** (fix round 3) — `offer-outcome` for a placed offer: `Offer #{code}: Groww shows the order as {STATUS}: it is still open. It stays counted. Cancel it in the Groww app if you do not want it.`, `Nothing was changed: Groww has this order, so it cannot be marked not placed.`, `{n} of it is already filled (it is in the ledger): record the final fill with --placed QTY PRICE instead.`, `At least {n} is already filled (it is in the ledger): the final quantity cannot be lower.`, `--list`: `The approvals file reads fine.` and `{n} live offer(s) unknown, placed or executing.` (+ ` Nothing needs resolving before a rollback.`).

---

## Files

- Modify `trading_agent/broker.py` — the neutral exception `OrderOutcomeUnknown` (imported by `groww.py` already, light to import from `live_offers.py`).
- Modify `trading_agent/groww.py` — `GrowwAPIError.http_status`, the classifier, `_place` and `submit_order` raising `OrderOutcomeUnknown`.
- Modify `trading_agent/live_offers.py` — the `unknown` status, accounting, sentences, messages, `resolve_unknown`, `mark_not_placed`.
- Modify `trading_agent/live_approval.py` — `lookup` dependency, client injection, `resolve_outstanding`.
- Modify `trading_agent/watch.py` — one call in `sync_live`.
- Modify `trading_agent/cli.py` — `offer-outcome`.
- Modify `trading_agent/killswitch.py`, `trading_agent/app_bridge.py`, `trading_agent/telegram_bot.py`, `trading_agent/ui/index.html`, `trading_agent/ui/next/pages/approvals-model.js`, `trading_agent/ui/next/pages/deals.js`.
- Modify `docs/runbook.md` (section 8), `docs/superpowers/plans/2026-12-14-rebuild-roadmap.md` (the 2026-12-15 entry points here).
- Tests: create `tests/test_groww_outcome.py`, `tests/test_live_offers_unknown.py`, `tests/test_live_approval_outcome.py`; modify `tests/test_killswitch.py`, `tests/test_app_bridge.py`, `tests/test_telegram_bot.py`, `tests/test_next_deals.py`, `tests/next_deals_harness.js`.

---

### Task 1: The Groww client says when the outcome is not known

**Files:**
- Modify: `trading_agent/broker.py`, `trading_agent/groww.py`
- Test: `tests/test_groww_outcome.py` (create)

**Interfaces:**
- Consumes: nothing new.
- Produces:
  - `broker.OrderOutcomeUnknown(RuntimeError)`: `__init__(self, reference: str, cause: BaseException | None = None)`; attributes `reference: str`, `cause_type: str` (`type(cause).__name__`, or `"unknown"`); `str(e)` = `f"order {reference} may have reached Groww; its outcome is not known ({cause_type})"`.
  - `groww.GrowwAPIError.__init__(self, message: str, status: int | None = None, *, http_status: int | None = None)`; `_req` passes the response's integer `status_code` as `http_status` (`status` keeps today's meaning).
  - `groww.may_have_reached_groww(e: BaseException) -> bool`: the first-POST rows of the table (True = `unknown`). `GrowwAPIError`: `http_status is not None and http_status >= 500`. `requests.HTTPError`: `e.response.status_code >= 500 or in (408, 409)`; no response → True. `GrowwAuthorisationError` → False. Any other `RuntimeError` → True. `requests.RequestException` not `HTTPError` → True. Anything else → True.
  - `GrowwBroker._place(body)` raises `OrderOutcomeUnknown(body["order_reference_id"], e)`: after a `ConnectionError`/`Timeout`, when the retry raises anything; otherwise when `may_have_reached_groww(e)`. Other errors propagate unchanged. Same requests in the same order as today.
  - `GrowwBroker.submit_order`: `except OrderOutcomeUnknown: raise` before the `(RuntimeError, requests.HTTPError)` authorisation branch; everything after `_place` returns runs inside `try/except Exception as e: raise OrderOutcomeUnknown(ref, e) from e`.

- [ ] **Step 1: Write the failing tests.** In `tests/test_groww_outcome.py`, a local `StatusSession(FakeSession)` whose route answer may be `(status, payload)` (a response with that `status_code` whose `raise_for_status` raises `requests.HTTPError(response=self)`) or the marker `NotJSON(status)` (whose `json()` raises `ValueError`); build the broker as `tests/test_groww_live.py:live_broker` does, `confirm=False` unless stated. Tests:
  - `test_a_timeout_then_a_timeout_on_the_retry_is_outcome_unknown` — `Seq(Timeout, Timeout)`, look-up FAILURE → `OrderOutcomeUnknown`, `.reference` equals the posted `order_reference_id`, exactly 2 POSTs.
  - `test_a_refusal_of_the_retry_is_outcome_unknown` — `Seq(Timeout, {"status": "FAILURE", "error": {"code": "GA001", "message": "duplicate order reference"}})` → `OrderOutcomeUnknown`, 2 POSTs.
  - `test_a_5xx_or_408_or_409_on_create_is_outcome_unknown_and_not_retried` — parametrized: `(503, FAILURE body)`, `(502, NotJSON)`, `(504, {})`, `(500, {})`, `(408, {})`, `(409, {})` → `OrderOutcomeUnknown`, 1 POST, no look-up.
  - `test_a_non_json_success_answer_is_outcome_unknown` — `NotJSON(200)` → `OrderOutcomeUnknown`.
  - `test_a_broken_answer_stream_is_outcome_unknown` — `requests.exceptions.ChunkedEncodingError` → `OrderOutcomeUnknown`, 1 POST.
  - `test_a_clear_refusal_is_raised_unchanged` — parametrized: `(200, FAILURE)`, `(400, FAILURE)`, `(401, {})`, `(403, {})`, `(422, {})`, `(429, {})` → the same exception type as today (`GrowwAPIError` or `requests.HTTPError`), not `OrderOutcomeUnknown`, 1 POST.
  - `test_errors_before_the_order_request_are_unchanged_and_nothing_is_posted` — parametrized: LTP route raises `Timeout`; `allowed_ip` set and `ip_fn` returns another address (`WrongIP`); `live_orders=False` (`LiveOrdersDisabled`); `halt_fn` returns a reason (`Halted`); `qty=0` (`ValueError`) → that type, `sess.writes() == []`.
  - `test_a_sell_whose_outcome_is_unknown_is_never_an_authorisation_error` — sell, `(503, FAILURE "DDPI authorisation required")` → `OrderOutcomeUnknown`, not `GrowwAuthorisationError`.
  - `test_a_sell_refusal_about_ddpi_is_still_an_authorisation_error` — `(400, FAILURE "DDPI authorisation required")` → `GrowwAuthorisationError`.
  - `test_an_error_after_groww_accepted_is_outcome_unknown` — create answers `ok([])` (a list: building the order dict fails) → `OrderOutcomeUnknown`, 1 POST.
  - `test_may_have_reached_groww_table` — the classifier on bare instances, one assert per table row.
- [ ] **Step 2: Run them and see them fail.** `python -m pytest tests/test_groww_outcome.py -q` → import error for `OrderOutcomeUnknown`, then failures.
- [ ] **Step 3: Implement** the Interfaces above. Do not change the order or count of requests, the body, the reference or the retry.
- [ ] **Step 4: Run them and see them pass,** with `tests/test_groww_live.py tests/test_groww_liveprep.py tests/test_groww_liveprep2.py tests/test_killswitch.py` (the existing retry test at `test_groww_live.py:138` must pass unchanged).
- [ ] **Step 5: Task checks.**
- [ ] **Step 6: Commit.** `git commit -m "groww: say 'outcome not known' when an order request may have reached Groww"`

### Task 2: The `unknown` status, the money it holds, and its message

**Files:**
- Modify: `trading_agent/live_offers.py`, `trading_agent/ui/next/pages/approvals-model.js` (one `orderStatus` line), `tests/test_next_deals.py` (status set at 130), `tests/next_deals_harness.js` (status set at 594; S4 cases next to 411-414)
- Test: `tests/test_live_offers_unknown.py` (create; reuse `World`, `make`, `rec` from `tests/test_live_offers.py`)

**Interfaces:**
- Consumes: `broker.OrderOutcomeUnknown` (Task 1).
- Produces:
  - `live_offers.IN_FLIGHT = ("executing", "placed", "unknown")`.
  - `OfferBook.placing(d: dict[str, Any], mode: str, exclude: str | None = None) -> float` (static): the summed `est_value` of buys of `mode` with status in `IN_FLIGHT` and no `filled`, except `exclude`. `OfferBook.in_flight(self, mode: str) -> float` = `placing(self.load(), mode)`.
  - `claim` uses `placing(d, o["mode"], o["id"])` in place of its inline sum (same refusal text). `checks()` budget row: `used + in_flight + value <= budget * 1.0001`; text unchanged when `in_flight == 0`, else `f"{_inr(used)} at work + {_inr(busy)} being placed or not known + {_inr(value)} against a budget of {_inr(b['budget'])}"`. `make_offer` room: `budget - used - in_flight`.
  - `make_offer` duplicate guard: status in `("pending", "executing", "unknown")`.
  - `_save` never prunes `"unknown"`.
  - `_already(status: str) -> str`: S7 for `"unknown"`, else `f"This offer is already {status}."`; used by `approve` (507), `claim` (203), `reject` (495); `review` uses S7 as the status check text for `unknown`.
  - `Approvals._place`: `except OrderOutcomeUnknown as e` before `except Exception`: `book.update(oid, ("executing",), status="unknown", reference=e.reference, error=E1, lookups=0, event={"at", "what": f"outcome not known: {e.cause_type}"})`, one `_tell`, no `record`, no `apply_fill`.
  - `Approvals._finish(self, offer: dict[str, Any], order: dict[str, Any], price: float, expect: tuple[str, ...], **extra: Any) -> dict[str, Any]`: lines 535-551 moved out of `_place` unchanged, with `expect` in place of `("executing",)` and `extra` written onto the offer; `_place` calls it with `("executing",)`. Task 3 calls it with `("unknown",)`.
  - `summary()["recent"]`: every `unknown` offer of the mode, newest first, then the other non-pending ones, newest first, 15 at most.
  - `result_text`: `unknown` → S1 (S2 when `gave_up_at` is set); `found_later` → S3 variants.
  - `approvals-model.js` `orderStatus`: `if (st === "unknown") return {word: "Outcome not known: check Groww" + (text(o.error) ? ". " + o.error : ""), tone: "warning"};`

- [ ] **Step 1: Write the failing tests** (`World.fail_with = OrderOutcomeUnknown("AP-…", requests.ReadTimeout("x"))`):
  - `test_a_timeout_while_placing_is_unknown_not_failed` — status `unknown`, `error` == E1 with `ReadTimeout`, `w.sent` has exactly one message, it contains `outcome NOT KNOWN` and the reference and not `NOT placed`; ledger empty; `w.recorded == []`.
  - `test_an_unknown_offer_is_never_placed_again` — `approve` again → `Refused` with S7; `reject` → `Refused` with S7; `review` → one check with S7; `w.placed` unchanged.
  - `test_an_unknown_buy_counts_against_the_budget_everywhere` — budget 1,00,000, one unknown buy of about ₹20,000: a new offer is sized to at most the remaining ₹80,000 less the ledger; the review's budget check fails when the new buy would pass ₹1,00,000 counting the unknown one, and its text names "being placed or not known"; `claim` refuses with today's text.
  - `test_an_unknown_offer_blocks_a_new_offer_for_the_same_stock_and_side_only` — same stock and side refused; same stock other side, and another stock, are offered.
  - `test_an_unknown_offer_is_never_pruned` — `monkeypatch.setattr(lo, "KEEP_OFFERS", 3)`, add 5 finished offers after it: still on file.
  - `test_an_unknown_offer_stays_on_the_recent_list` — 20 newer finished offers: it is `recent[0]`.
  - `test_unknown_survives_a_restart` — a new `Approvals` on the same folder: still `unknown`, still counted by `in_flight`.
  - `test_a_clear_refusal_is_still_failed_with_todays_words` — `fail_with = RuntimeError("Groww said no")`: as `test_live_offers.py:192-202`.
  - `test_practice_failures_are_unchanged` — `mode="dry"`, `fail_with = RuntimeError("x")`: `failed`, `PRACTICE` and `NOT placed` in the message.
  - Harness: `orderStatus({mode: "live", status: "unknown", error: "E1 text"})` → `{word: "Outcome not known: check Groww. E1 text", tone: "warning"}`; the status-set checks expect eight words including `unknown`.
- [ ] **Step 2: Run them and see them fail.** `python -m pytest tests/test_live_offers_unknown.py tests/test_next_deals.py -q`
- [ ] **Step 3: Implement** the Interfaces above. Write `status="unknown"` literally.
- [ ] **Step 4: Run them and see them pass,** with `tests/test_live_offers.py tests/test_live_approval.py tests/test_live_approval_api.py tests/test_app_feed.py tests/test_app_views.py`.
- [ ] **Step 5: Task checks.**
- [ ] **Step 6: Commit.** `git commit -m "approvals: an order that may have reached Groww is 'outcome not known', counts as money at work and is never sent again"`

### Task 3: Finding out, read-only, and your way out

**Files:**
- Modify: `trading_agent/live_offers.py`, `trading_agent/live_approval.py`, `trading_agent/watch.py`, `trading_agent/cli.py`
- Test: `tests/test_live_offers_unknown.py` (add), `tests/test_live_approval_outcome.py` (create)

**Interfaces:**
- Consumes: `_finish`, `IN_FLIGHT`, S1-S3 (Task 2); `order_status_by_reference`, `classify_status` (fact 21).
- Produces:
  - `Deps.lookup: Callable[[str], dict[str, Any]] | None = None` — offer id → Groww's order for reference `AP-<ID>` with `status` added (`classify_status`), or `{}` when the answer has no `groww_order_id`. Exceptions propagate.
  - `live_offers.MAX_LOOKUPS = 30`, `LOOKUP_GAP_S = 60.0`.
  - `Approvals.resolve_unknown(self, *, force: bool = False, only: str | None = None) -> int` — for each `unknown` offer of this mode (or only `only`): skip unless `force` or (`lookups < MAX_LOOKUPS` and at least `LOOKUP_GAP_S` since `last_lookup_at`); first a compare-and-set on `("unknown",)` that adds 1 to `lookups` and stamps `last_lookup_at` (skip if it fails); then `deps.lookup(id)`. Found: `order = {**found, **deps.status(found["groww_order_id"])}` when `deps.status` is set and does not raise, else `found`; `self._finish(offer, {**order, "symbol", "side", "qty"}, offer["ref_price"], ("unknown",), found_later=True)` (which records the order history, fills the ledger, tells once). Not found or an exception: if this look-up made `lookups == MAX_LOOKUPS`, a compare-and-set stamps `gave_up_at` and, if it won, one `_tell` (S2). Returns how many left `unknown`. Never calls `deps.place`; with `deps.lookup` None returns 0.
  - `Approvals.mark_not_placed(self, offer_id: str, via: str) -> dict[str, Any]` — `("unknown",)` → `failed`, `error` = S10, `resolved_by = via`, event; one `_tell`; `Refused(_already(status))` when not `unknown`.
  - `live_approval.build_deps(settings, mode, groww: Any | None = None)` — a given client is put in `holder["g"]` (no new client); live `lookup = lambda oid: …order_status_by_reference(approved_reference(oid))…`; practice `lookup=None`. `approvals_for(settings, *, mode=None, groww=None)` passes it on.
  - `live_approval.resolve_outstanding(settings: Any, broker: Any) -> int` — reads `OfferBook` only; returns 0 without building anything when no `live` offer is `unknown`; else `approvals_for(settings, mode="live", groww=broker).resolve_unknown()`. Never raises (logs the exception type).
  - `Watcher.sync_live`: after `refresh_open_orders`, `out["approvals"] = live_approval.resolve_outstanding(self.settings, self._broker)` inside its own `try/except Exception` that sets `out["approvals_error"]` to the type name.
  - CLI `offer-outcome ID_OR_CODE [--not-placed]` → `cmd_offer_outcome(args) -> int`. Finds the live offer by 12-character id or 4-character code among `unknown` offers (none or two → print why, exit 1). Builds `approvals_for(settings, mode="live")`. Always runs `resolve_unknown(force=True, only=id)` first and prints the outcome. Without `--not-placed` it stops there. With it, and the offer still `unknown`, calls `mark_not_placed(id, "cli")`. Not in `HALT_ALLOWED` (refused under the kill switch, like `orders --refresh`). Exit 0 on a printed outcome.

- [ ] **Step 1: Write the failing tests.** In `tests/test_live_offers_unknown.py` (`World` gains `lookups: dict[str, dict]`, `lookup_calls`, `lookup_error`):
  - `test_found_open_becomes_placed_records_it_and_tells_once` — status `placed`, `found_later`, one new message with `found at Groww: placed` and `Check Groww for the fill.`, `w.recorded` has it, `w.placed` unchanged.
  - `test_found_filled_becomes_done_and_fills_the_ledger_once` — ledger has the quantity once; a second `resolve_unknown` changes nothing and sends nothing.
  - `test_found_rejected_becomes_done_with_nothing_filled`.
  - `test_not_found_or_an_error_stays_unknown_and_counts` — `{}` then an exception: still `unknown`, `lookups == 2`, no message.
  - `test_lookups_are_spaced_and_stop_after_30_with_one_message` — two calls in the same minute make one look-up; advancing `w.now` a minute at a time, the 30th sends S2 once and the 31st minute makes no look-up; `force=True` still looks.
  - `test_two_resolvers_tell_once` — two `Approvals` on one folder resolve the same found offer: one message, ledger once.
  - `test_one_unknown_offer_does_not_stop_other_trading` — with one `unknown` buy of SAMPLEA outstanding, an offer for another stock is made, reviewed and approved.
  - `test_mark_not_placed_frees_the_budget_and_tells_once` — `failed`, `error` == S10, message has `NOT placed`, `in_flight` drops; a second call → `Refused`; a `pending` offer → `Refused`.
  - `test_practice_offers_are_never_looked_up` — `mode="dry"`: `resolve_unknown()` returns 0, no look-up.
  In `tests/test_live_approval_outcome.py` (a `GrowwBroker` on `FakeSession`, settings from `tests/conftest.py`):
  - `test_the_lookup_only_reads` — `build_deps(settings, "live", groww=broker).lookup("a1b2c3d4e5f6")` GETs `order/status/reference/AP-A1B2C3D4E5F6`; `sess.writes() == []`; an answer without `groww_order_id` → `{}`.
  - `test_resolve_outstanding_builds_nothing_without_an_unknown_live_offer` — `approvals_for` monkeypatched to fail the test if called.
  - `test_the_watch_uses_its_own_client_and_never_runs_while_halted` — `sync_live` passes `self._broker`; with `state/HALT` the tick idles and no look-up happens.
  - `test_offer_outcome_cli` — by code, by id, unknown code, two matching codes, an offer that is not `unknown`, `--not-placed` when Groww has the order (refuses to mark, resolves it as found), `--not-placed` when the look-up fails (marks it); and `kill-switch` engaged → exit 1 with the HALT sentence.
- [ ] **Step 2: Run them and see them fail.** `python -m pytest tests/test_live_offers_unknown.py tests/test_live_approval_outcome.py -q`
- [ ] **Step 3: Implement** the Interfaces above.
- [ ] **Step 4: Run them and see them pass,** with `tests/test_live_offers.py tests/test_killswitch.py tests/test_groww_live.py` (the watch tests in it).
- [ ] **Step 5: Task checks.**
- [ ] **Step 6: Commit.** `git commit -m "approvals: look an order of unknown outcome up by its AP reference, read-only, and 'offer-outcome' for the owner"`

### Task 4: The kill switch with an order of unknown outcome

**Files:**
- Modify: `trading_agent/killswitch.py`, `trading_agent/app_bridge.py`
- Test: `tests/test_killswitch.py`, `tests/test_app_bridge.py`

**Interfaces:**
- Consumes: offer fields `reference`, `status`, `mode`, `side`, `qty`, `symbol` (Task 2).
- Produces:
  - `killswitch._unknown_offers(settings) -> list[dict[str, Any]]` — live `unknown` offers from `OfferBook` as `{"reference", "line"}` with `line = f"{SIDE} {qty} {symbol} (ref {reference})"`; `reference` falls back to `"AP-" + id.upper()`; an unreadable book → `[]` and a log line (never raises).
  - `_cancel_at_groww` gains `out["orders_unknown"]: list[str]`. Each early return (live orders off, no client, client not built) first sets it to every unknown offer's `line`. After the order rows: an offer whose reference was among the rows is left alone; for each other one, `broker.order_status_by_reference(reference)`: `groww_order_id` present and `classify_status(order_status) == "open"` → `cancel_order` → `orders_cancelled` (or `orders_failed` with today's format); anything else, including an exception → `orders_unknown`.
  - `summary`: one S9 line per `orders_unknown` entry, after the "NOT cancelled" lines; "No open orders at Groww." is not printed while `orders_unknown` is non-empty.
  - `app_bridge._safe_report` copies `orders_unknown` with `many(key, _line)`; `_clean_engage` returns False when it is non-empty.

- [ ] **Step 1: Write the failing tests** (`_engage_with`, `_open_row`, `_book_offer` style; an offer written into the book with status `unknown`):
  - `test_the_switch_cancels_an_unknown_order_found_open_by_its_reference` — not in the list; the reference GET finds it open → cancelled, reported as cancelled.
  - `test_the_switch_says_plainly_what_it_could_not_confirm` — reference GET answers FAILURE, raises `Timeout`, or finds it `EXECUTED` → an S9 line each; no cancel call.
  - `test_an_unknown_order_in_todays_list_is_handled_once` — open in the list → cancelled once, no reference GET.
  - `test_unknown_orders_are_reported_with_live_orders_off_or_no_client` — both early returns carry S9 lines.
  - `test_the_switch_still_runs_all_five_steps_with_an_unreadable_book` — `OfferBook.load` raises: HALT written, token step and alert run.
  - In `tests/test_app_bridge.py`: `test_a_stop_with_an_unconfirmed_order_is_not_clean_and_says_so` — the phone's summary contains the S9 line and a second Stop runs the engine again.
- [ ] **Step 2: Run them and see them fail.** `python -m pytest tests/test_killswitch.py tests/test_app_bridge.py -q`
- [ ] **Step 3: Implement** the Interfaces above.
- [ ] **Step 4: Run them and see them pass.**
- [ ] **Step 5: Task checks.**
- [ ] **Step 6: Commit.** `git commit -m "kill switch: look up and cancel an order of unknown outcome by its reference, and say what it could not confirm"`

### Task 5: The words on every screen, and the runbook

**Files:**
- Modify: `trading_agent/app_bridge.py`, `trading_agent/telegram_bot.py`, `trading_agent/ui/index.html`, `trading_agent/ui/next/pages/approvals-model.js`, `trading_agent/ui/next/pages/deals.js`, `docs/runbook.md`, `docs/superpowers/plans/2026-12-14-rebuild-roadmap.md`
- Test: `tests/test_app_bridge.py`, `tests/test_telegram_bot.py`, `tests/test_next_deals.py`, `tests/next_deals_harness.js`, `tests/test_live_approval_api.py`

**Interfaces:**
- Consumes: the `unknown` status and S-strings (Task 2), `offer-outcome` (Task 3).
- Produces:
  - `app_bridge.ORDER_UNKNOWN` = S5; `_approve`: status `unknown` → `{"ok": False, "unknown": ORDER_UNKNOWN, "offer": public}` (no `refused` key).
  - `telegram_bot` Place handler: on a non-`Refused` exception, read `ap.book.get(oid)`; status still `pending` → today's text; otherwise S8.
  - `index.html`: `aprStatus.unknown` = S6; the toast after Place is S6b when `r.offer.status === "unknown"`.
  - `approvals-model.js` `outcome`: `o.status === "unknown"` → `{kind: "unknown", text: orderStatus(o).word, tone: "warning"}`.
  - `deals.js:293`: `final` also when `st === "unknown"` (the engine now holds the uncertainty; the offer can never be sent again).
  - `docs/runbook.md` section 8, a paragraph "If an order's outcome is not known": what the message means, check Groww for the side, quantity and stock at that time, the engine looks it up for about 30 minutes, `python -m trading_agent offer-outcome <code>` to look again and `--not-placed` once you have checked Groww, it is refused while the kill switch is on, it keeps counting against the budget until resolved, and resolve every unknown offer before rolling the server back to an older version. The roadmap's 2026-12-15 entry names this plan.

- [ ] **Step 1: Write the failing tests:**
  - `test_app_bridge.py`: `test_an_approve_of_unknown_outcome_is_neither_placed_nor_refused` — fake engine returns status `unknown`: `ok` is False, `unknown == ORDER_UNKNOWN`, no `refused` key. Add `"unknown"` to the parametrized statuses at 2934.
  - `test_telegram_bot.py`: `test_an_exception_after_the_claim_is_not_worded_not_placed` — fake `ap.approve` sets the offer to `executing` then raises `TimeoutError`: reply is S8, no "Not placed". `test_an_exception_before_the_claim_keeps_not_placed` — offer still `pending`: today's text.
  - `next_deals_harness.js`: `outcome({started: false, offer: {…, status: "unknown"}}, null)` → kind `unknown`, text starts "Outcome not known: check Groww"; deals page: a local Unknown ends on a read that shows the offer `unknown` in `recent`; another offer's Place stays on.
  - `test_next_deals.py`: the word list contains "Outcome not known: check Groww".
  - `test_live_approval_api.py`: `test_the_legacy_page_words_unknown` — `index.html` contains S6 and S6b.
- [ ] **Step 2: Run them and see them fail.** `python -m pytest tests/test_app_bridge.py tests/test_telegram_bot.py tests/test_next_deals.py tests/test_live_approval_api.py -q`
- [ ] **Step 3: Implement** the Interfaces above and write the runbook paragraph in the plain style of section 8.
- [ ] **Step 4: Run them and see them pass.** Then `grep -rn "NOT placed" trading_agent/` and check by eye that no line can be reached for an `unknown` offer.
- [ ] **Step 5: Task checks.**
- [ ] **Step 6: Commit.** `git commit -m "approvals: 'outcome not known: check Groww' on Telegram, both dashboards and the phone's answer; runbook"`

---

## Needs owner decision

1. **Automatic "not placed".** This plan never marks an order "not placed" by itself, even after 30 look-ups that find nothing; you run `offer-outcome <code> --not-placed` after checking Groww. Alternative: mark it automatically after, for example, the market close of the same day with nothing found. Not chosen, because Groww's "not found" answer has not been verified.
2. **When the look-up itself never works** and Groww shows the order was placed and filled, there is no command to record that; the offer stays `unknown` (counting its amount, blocking that stock and side) and the shares are sold in the Groww app, like older holdings. Do you want `offer-outcome <code> --placed <qty> <price>`?
3. **The AUTO_TRADE path** still says "[ORDER NOT_PLACED] … did not go through" for a timeout (fact 26). It is off and cannot run with approvals. Extend the same honesty to it?
4. **Offers stuck in `executing`** after a crash or power cut during placement (already possible today) stay so forever. Looking them up like `unknown` ones after, say, 10 minutes is possible but has a race with a placement that is still running; not done here.
5. **`placed` offers are never updated** after placement (fact 10): `reconcile` exists but is not wired, and wiring it would send a second message for an order the watch already emails about (fact 25). A separate, small change.
6. **The figures "at work" and "remaining"** on the dashboards and the phone stay the ledger only; the checks now count orders being placed or of unknown outcome. Show them in the figures too?
7. **The numbers:** 30 look-ups, one a minute (about half an hour). Change if you prefer.

## Follow-ups outside this plan

- AUTO_TRADE path honesty: the AUTO_TRADE path (`agent.py:529-534`) still records any error as "did not go through" (owner's decision 3: a follow-up).
- Groww's behaviour for a second `order/create` with the same `order_reference_id` is unverified; the existing single retry relies on it.
- The GTT stop-loss create has the same timeout-then-retry shape: a timeout can double a stop-loss.
- (Closed in fix rounds 3 and 5: the unwired `Approvals.reconcile` was removed; `reconcile_placed` is wired into the watch.)
- A way out for an offer stuck in `executing` after a crash or a failed write (no command yet; pending the owner's decision).
- The stale-lock breaking rule of the offers file (60 s) is unchanged and was not reviewed here.
- Android app (branch `claude/android-look`): `orderWords` should map `'unknown'` to "Not known: check Groww". The stage 4 plan must treat an approve answer with `unknown` (no `refused`) as its `unknown` state, never "Not placed", and its `checkStatus` must not take `unknown` as a final status.

## What could not be determined

- Groww's real answer to `order/status/reference/<ref>` for a reference it does not know, and whether it finds orders of earlier days.
- Whether Groww refuses a second `order/create` with the same `order_reference_id`, and with which status.
- Whether the reference is visible in the Groww app; S1 also names the side, quantity and stock so you can match by those.
- Which commit fixed the earlier "three emails" problem.

## Owner's decisions (2026-12-16)

The owner approved building this plan as written, with these answers to "Needs owner decision":

1. The engine never marks "not placed" by itself. Only the owner does, from the command line. (As planned.)
2. **Add** a command to record "it was placed" for when look-ups never work: `offer-outcome <code> --placed <qty> <price>`. It belongs to Task 3,
   is refused while the kill switch is on, takes a whole positive quantity no larger than the offer's and a positive price, records the fill
   through the same code a looked-up placement uses, and sends nothing to Groww.
3. The AUTO_TRADE path gets the same honesty as a **follow-up** after this change, not in it.
7. Look-up limits stay at one a minute and 30 in all.

Items 4, 5 and 6 (offers stuck in `executing`, wiring `reconcile`, the "at work" and "remaining" figures) are left as they are today.
