# Rebuild Stage 6: Laptop Deals and orders, and AI research Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two more pages in the new laptop shell at `/next`. "Deals and orders" puts the offers that wait for the owner at the top, then the order history, the disclosed deals, and promoter and fund buying. "AI research" shows the agent's recommendations with its own reasons, their track record, recent runs, and a stock look-up. Approving an offer is guarded at least as strictly as on today's dashboard, and never more easily.

**Architecture:** The same three layers as stage 5. A *service* makes the existing `/api/*` calls through `IDEV.Api`. A pure *model* turns the answers into a view model (text formatted, tones chosen, missing values marked, buttons on or off with a reason) and is tested in Node against fixtures the engine itself built. A *page* draws the model with the stage 1 and 5 components and wires the actions. The only new POSTs are three approval routes, all in one new service file. No server code changes.

**Tech Stack:** ES2020 JavaScript with no build step (IIFE modules setting `window.IDEV.<Name>` and `module.exports`), the components and tokens under `trading_agent/ui/next/`, Node harnesses run from pytest, Python fixture builders that call the engine, Playwright for the browser check.

**Spec:** `docs/superpowers/specs/2026-12-14-idev25-rebuild-design.md` ("The look", laptop table; "Destinations"; "Rules for every laptop screen"; "Freshness and missing data"). Feature rows: `docs/design/rebuild/audit/features.md` (homes Deals and orders, AI research). Routes: `docs/design/rebuild/audit/api.md`. Safety rows: `docs/design/rebuild/audit/safety.md` (S24, S29 to S39, S53, S57 to S59). House style and conventions: `docs/superpowers/plans/2026-12-15-rebuild-5-overview-portfolio.md` and its ledger `.superpowers/sdd/2026-12-15-rebuild-5-overview-portfolio/`.

**Depends on:** stage 5 finished, its Task 6 included (the fixture-fed mode of `tools/next_check.js`).

## Global Constraints

- The old dashboard (`/`, `/demo`, `/replay`, `/screener`) is not changed. Only files under `trading_agent/ui/next/`, `tools/`, `tests/` and `docs/` change. `trading_agent/ui.py` and every other engine file are not changed.
- The frontend never calculates a financial figure. Allowed: picking, sorting, counting rows, comparing a value with a limit, scaling a bar, and turning the engine's epoch seconds into milliseconds for `Format.ist`. Not allowed: quantity × price, deal value, win rate, unrealised totals, returns from a price history, any sum of money.
- Units come from "Engine facts": `pl_pct`, regime and momentum returns, scorecard excess and hit rate, `change_pct`, `roe`, `dividend_yield` are fractions; a trade's `pct` and a worst dip's `pct` are already percentages.
- A missing or non-finite number reads "Not available", never 0, "NaN" or blank. Engine text is escaped by every render function. Confidence is the engine's word (`low`, `medium`, `high`); no score or percentage is ever made up.
- Every list of disclosed deals carries the words "Inputs to research, not recommendations."
- Times are IST through `Format.ist`; a missing, naive or impossible time reads "time not known" and is never shown as fresh.
- Each section loads and fails on its own: "Could not load this. Try again." with `button[data-retry="<id>"]`. One `Loader` per section and a generation number per render (stage 5 conventions), so a late or older answer never draws. Sections are `data-section="<id>"`; inside a Section use `state: "empty"`, never EmptyState.
- A toast shows the server's own words only for a `{status: number, message}` failure; anything else reads "Could not load this."
- Outside links: only `http:` and `https:`, `target="_blank"`, `rel="noopener noreferrer"`; any other link is dropped and the text stays. No request to any other server.
- Browser storage: only the existing last-visit marker (`IDEV.LastVisit`, read only in this stage). The deal filters and the trades or all-orders choice live in the address, never in storage.
- POST allow-list after this stage, and no others: `app.js` → `"/api/kill-switch"`; `services/portfolio-service.js` → `"/api/groww/refresh"`, `"/api/groww-report"`; `services/approvals-service.js` → `"/api/approvals/review"`, `"/api/approvals/approve"`, `"/api/approvals/reject"`. The raw-word scan stays as strict as stage 5 left it.
- Not built in this stage, and no easier route to them: the Enable card (typed ENABLE, green scorecard), Order mode (typed REAL), "Back to the practice run", the budget and per-order limit, any setting. `/api/settings` stays forbidden. The kill switch cannot be released from this dashboard.
- The words "Paper trading only" are never shown. A practice (dry-run) offer is always labelled practice, a real offer always REAL, on the offer and in the confirmation.
- Fixtures are built by calling engine functions (`tests/next_deals_answers.py`, `tests/next_research_answers.py`), hold invented names only (`SAMPLE-A`, "Sample Company A", "Sample Investor One"), and show only states the engine can produce; a test rebuilds them and compares. No builder or test runs the engine with broker `groww`; scripts strip `*_proxy` variables; the tests' network guard stays as it is.
- New files under `trading_agent/ui/next/state/` need `git add -f` (`.gitignore` has `state/`).
- The Live and Practice switch is a Shell item in the spec (destinations table, Shell row), not this stage. These pages read the Live dashboard's routes.

**Task checks** (the last steps of every task): `python -m pytest tests/test_next_deals.py tests/test_next_research.py tests/test_next_pages.py tests/test_next_shell.py tests/test_next_components.py tests/test_next_tokens.py -q` (runs the Node harnesses under `TZ=America/New_York` and `TZ=Asia/Kolkata`), the same command as an unprivileged user (uid 65534), `python -m ruff check .`, `python -m mypy`, `node tools/next_check.js`. Expected: all pass; `next_check` exits 0.

## Engine facts

Every route, field and unit the tasks use, read from the code. Where a task needs something the engine does not supply, the task omits it.

**Approvals**
1. `GET /api/approvals` is `App.approvals("state")` (`ui.py:3221`, `1545-1553`) → `live_approval.api_state` (`live_approval.py:215-233`): `on, mode, live_enabled, scorecard, live_orders_flag, auto_trade, budget, used, remaining, approved_today, open, recent, positions`; `{"on": false}` when approvals are off (`216-221`). Live page only: `/demo` and the offline sample answer 403 "approvals are on the Live page only" (`ui.py:1541-1543`).
2. `mode` is `"dry"` (practice account `live_approval_dry.json`) or `"live"` (real Groww orders) (`live_approval.py:47-53`). `scorecard` is filled only in dry mode (`225-229`; it reads free prices, cached 5 minutes).
3. Each offer has `PUBLIC_FIELDS` plus `remark`: `id, code, side, symbol, qty, ref_price, est_value, status, mode, created_at, expires_at, headline, confidence, filled, fill_price, error, approved_via, approved_at` (`live_approval.py:198-205`). `id` is 12 hex characters, `code` its first 4 in capitals (`live_offers.py:385-386`). `est_value` is the engine's qty × ref_price. `expires_at` is the earlier of creation + `LIVE_APPROVAL_TTL_MIN` (30) and 15:15 IST (`383-384`). `headline` and `confidence` are copied from the recommendation; an offer names no recommendation index (`386-391`).
4. `open` holds only offers of the current mode that are `pending` and not yet past `expires_at`, oldest first; `recent` the non-pending ones, newest first, at most 15; `positions` is `{symbol: {qty, cost}}` held through offers (`live_offers.py:592-605`, `218-236`). So an open list never mixes modes.
5. Offer statuses: `pending`, `executing` (claimed, placing), `placed` (not filled yet), `done`, `failed` (not placed), `rejected`, `expired` (`live_offers.py:193-216`, `475-496`, `525-551`). `done` with `filled` 0 is "placed but nothing filled" (`632-646`).
6. `POST /api/approvals/review {id}` → `api_review` (`live_approval.py:236-243`) → `Approvals.review` (`live_offers.py:455-473`): `offer, price, cash, ok, checks [{name, ok, text}], budget`. It is not read-only: it expires a due offer and stamps `reviewed_at` even when checks fail, which also satisfies the review rule for the Telegram button. A non-pending offer gets one check `status` and `cash` null. Not refused under the kill switch (`ui.py:108-110`).
7. The check names and texts are the engine's (`live_offers.py:406-453`): `mode, switches, halt, lifetime, market, price, per-order limit`, then for a buy `market filters, budget, cash`, for a sell `bought here` and, live only, `free shares, DDPI`. The mode texts are `_mode_problem`'s (`395-404`).
8. `POST /api/approvals/approve {id}` → `api_approve` (`live_approval.py:246-269`): runs in the background and waits 4 seconds; answers `{"started": true}` alone when slow, else `{"started": false, "offer"}`. It refuses unless the offer was reviewed, is pending, is in the current mode and passes every check again (`live_offers.py:498-523`), claims it once under a lock and never retries a failed order (`193-216`, `525-536`). Refused with 403 under the kill switch (`ui.py:108-110`, `3462-3463`).
9. `POST /api/approvals/reject {id}` → `api_reject` (`live_approval.py:272-277`): no broker call; works under the kill switch; a second reject is refused "This offer is already rejected." (`live_offers.py:490-496`).
10. Approvals refuse while `AUTO_TRADE` is on: `_gate` (`live_offers.py:309-313`) makes the `switches` check fail.
11. Errors: a `ValueError` (every refusal) is 400 `{"error": text}`, a `PermissionError` (kill switch, wrong page) 403, anything else 500 (`ui.py:3540-3558`).
12. Routes this stage does not call: `budget`, `max-order`, `enable` (Enable and Disable share it) (`live_approval.py:280-363`); `budget`, `max-order` and `enable` are not refused under the kill switch (safety S24).

**What can reach Groww**
13. In live mode Review reads the price and the cash from Groww (`live_approval.py:84-103`) through `make_groww` → `resolve_groww_token` (`runner.py:60-81`, `89-99`): with an API key and secret or TOTP, an expired token makes a new login request, which counts against Groww's daily limit. Under the kill switch the token is refused, so a live Review fails with a 500, not a check.
14. In live mode Approve places a real DAY limit order at Groww with reference `AP-<ID>` (`live_approval.py:62-66`, `113-118`). In dry mode it fills on the practice account; no Groww call.
15. `GET /api/lookup` reads the price with `self.broker.latest_price` (`ui.py:1296`); `App.broker` (`ui.py:340-352`) is `make_broker` (`runner.py:224-237`), which builds a Groww client whenever Groww is set up (`use_groww`, shown to the page as `state.connections.groww`), real orders or not (without real orders it is the practice account's price source), and may request a token once per day. `/api/candles` (`ui.py:1457`, `1379-1382`) and `/api/state` itself (`ui.py:938`) go through the same cached broker; the shell has polled `/api/state` since stage 1.
16. No other route this stage reads touches Groww: `/api/approvals` (state), `/api/insider`, `/api/big-money`, `/api/trade-worst`, `/api/scorecard`, `/api/search`, `/api/stock`, `/api/announcements` read files, NSE or the free price source. **Corrected after review:** `/api/news` is not free. The handler (`ui.py:3331-3339`) calls `App.news_for_ticker` (`ui.py:1174-1191`) with `background=True`, which runs `news.news_for` (`news.py:602-640`), and that starts `_tag_in_background` (`news.py:580-599`) on every untagged headline whenever the tagger resolves to something other than `none`; with `NEWS_TAGGER=claude` (`make_tagger`, `news.py:416-423`; `ClaudeTagger`, `news.py:395-413`) each read can therefore make paid Claude calls. `/api/state` does not say which tagger is set (`news_tagger` is not in `snapshot()['settings']`), so the AI research drawer reads the news only when the person presses Show news.

**Orders and trades**
17. On the Live page `state.orders` is `App.orders`: only the real orders in `state.json` `live_orders`, newest first, 50 at most, each with `live: true`, `at`, `filled_avg_price` and the engine's `notional` (`ui.py:2863-2888`). Approved dry-run fills are not in it; they are in the approvals `recent` list.
18. A live order keeps `ORDER_FIELDS` (`live.py:27-29`); `status` is `filled`, `failed`, `open` or `partial` (`groww.py:162-169`, `1087-1088`; `live.py:53-55`); `remark` or `error` says why it failed.
19. `state.trade_view` (`ui.py:995`) is `trades.trade_view` (`trades.py:70-140`): trades `{kind open|closed, symbol, qty, buy_at, buy_px, sell_at, sell_px, now_px, net, pct, fees, reason, live, key, why {text}, exit {text}}` and `summary {realised, unrealised, unrealised_known, charges, orders, closed, open}`. `pct` is a percentage (`net / cost * 100`). An open trade has `now_px`, `net` and `pct` only when a position carried `current_price`. Live fills carry no fees, so `charges` is null on Live (`trades.py:45-47`, `139`).
20. `GET /api/trade-worst` → `{worst: {trade key: {ok, px, pct, on, never} | {ok: false, why}}, as_of}`, at most 25 stocks, kept 5 minutes (`ui.py:1631-1660`, `trade_notes.py:116-160`); `pct` is a percentage.

**Deals, insiders, funds**
21. `state.deals` (`ui.py:927-935`) are `DisclosedTrade.to_dict` without `raw` (`quiver.py:20-49`: `source, investor, ticker, transaction, transaction_date, report_date, size, exchange, key`) plus `status` (`new` = not analysed yet, `analysed`), `client_type`, `who`. `size` is text; there is no numeric value field, so today's size filter (deal value buckets, `index.html:959-962`) would need browser arithmetic.
22. `GET /api/insider` (`ui.py:3263-3270`) → `insider_watch` view (`insider_watch.py:231-239`): `updated` (zoned ISO), `days`, `error`, `min_value`, `notable [{symbol, company, person, who, value, qty, trades, first, last, avg_price}]` (`112-132`; `value` and `avg_price` summed by the engine).
23. `GET /api/big-money` (`ui.py:3255-3262`) → `big_money` view (`big_money.py:185-192`): the same top level, `notable [{symbol, company, client, side, value, qty, deals, first, last, exchanges, avg_price}]` (`67-88`). With `?symbol=` both answer `{symbol, trades}` instead (rows of `compact`, `insider_watch.py:64-69`, `big_money.py:56-60`).

**Recommendations, runs, track record**
24. `state.recommendations` is newest first with `index` (`ui.py:973`): `at, action (buy|sell|hold|watch), ticker, headline, rationale, confidence, suggested_notional_usd, currency, investor` (`agent.py:351-356`, `state.py:203-205`), `dismissed` when hidden (`state.py:209-222`). `suggested_notional_usd` is in the account currency (rupees in India) despite its name (`agent.py:336-337`).
25. A buy is recorded only if the bands and filters did not refuse it at that moment (`agent.py:344-350`), but no field records the result: the buy-filter line stays "Not available".
26. `POST /api/dismiss` and `/api/restore` exist (`ui.py:3521-3524`); not on this stage's allow-list.
27. `state.runs` is newest first, the last 60 (`ui.py:1049`); a run is `at` plus one of: `{new_trades, baseline}`, `{new_trades, skipped}`, `{new_trades, dry_run}`, or `{new_trades, recommendations, orders, model, refusal, fallback_used, stop, usage}` (`runner.py:576-617`); `usage.cost_usd` is the engine's cost. Today's quiet-run rule is `common.js:26-27`.
28. `GET /api/scorecard` (`ui.py:2490-2502`) → `scorecard.score_recommendations` (`scorecard.py:168-280`): rows `{index, at, ticker, action, confidence, headline, investor, dismissed, returns, excess, correct, r, benchmark, error}` keyed by horizon `"5"`, `"20"`, `"60"` (`35`); `excess` and `returns` are fractions; `correct` is true, false or null (watch, hold, too recent). `summary {recommendations, horizons, benchmark, per_universe, by_action {action: {h: {n, mean_excess, median_excess, hit_rate, n_r, expectancy_r, avg_win_r, avg_loss_r}}}, pending, …}`; `hit_rate` and `mean_excess` are fractions (`137-165`). A buy counts as right only above its round-trip cost. It reads price history, so it can take seconds.

**Look up and the stock page**
29. `/api/lookup` (`ui.py:3276-3288`, `1273-1324`): `ticker, name, momentum, matched_from, momentum_summary, announcements, price, history, position, band, band_note, band_skip, filter_flags, filter_block, filter_reasons, filters_note`. `momentum` (`momentum.py:60-87`): `ret_1m … ret_12m, ret_12_1, pct_from_52w_high` fractions, `above_200dma`, `verdict` (strong, neutral, weak, insufficient), `as_of`. Name or code at most 80 characters (`ui.py:3060`).
30. `/api/stock` (`stockpage.py:355-398`): `price {last, open, prev_close, day_low, day_high, volume, change, change_pct}` (`change_pct` a fraction, `108-129`), `week52 {low, high}`, `fundamentals {market_cap_text, pe, industry_pe, pb, eps, roe, dividend_yield, debt_to_equity, book_value, face_value}` (`213-240`; `roe` and `dividend_yield` fractions, `fundamentals.py:62-65`), `fetched_at` in epoch seconds, `errors`.
31. `/api/announcements` items are `{id, symbol, company, at, category, text, file}` (`nse.py:137-146`); `at` is NSE's own text with no zone, so it is shown as written. `/api/news` items carry `title, link, source, published` (zoned) (`news.py:113-114`, `ui.py:1174-1191`). `/api/search` answers `[{symbol, name}]` from the stored list (`ui.py:1193-1201`).

**Today's page and the shell**
32. Today's Approvals card (`index.html:848-945`): Review first; "Place REAL order" or "Place practice order" appears only after a Review that passed and is one click with no confirmation; Reject is one click; the card shows side, quantity, symbol, `#code`, offer price, value, valid-until time, headline, each check with a mark, price now and cash; the pill says "LIVE · real money" or "PRACTICE RUN"; it reloads every 20 seconds.
33. The shell's `IDEV.Api` accepts only `/api/…` paths (`services/api-client.js:8-13`), so the practice page's `/demo/api/…` cannot be read yet. `App.route` matches the whole hash (`app.js:33-39`), so `#deals?x=1` reads as Overview today.

## Review Focus

1. **An offer runs out while the owner reads it**, or the Review is more than 2 minutes old: Place turns off with the reason and nothing is sent; Reject still works. Task 2 (model test at `expires_at` and at review + 120 001 ms), Task 3 (dialog left open past expiry).
2. **Approve gets no answer** (timeout, network drop): the offer reads "Unknown: checking", the page re-reads the offers and never sends the approval again. Task 3.
3. **Trading is stopped, AUTO_TRADE is on, or the state cannot be read** while an offer is open: Review and Place are off with the reason; Reject still works. Task 2.
4. **Hostile engine text and links** (markup in a headline, rationale, deal party or announcement; `javascript:` or `//host` links): shown as text, links dropped. Tasks 4, 5 and 6.
5. **Something changes while the confirmation is open** (a poll shows the kill switch, the mode changed, the offer left the open list): after the dialog closes the page checks again against the newest answer and sends nothing. Task 3.

---

### Task 1: Services, the POST allow-list and filters in the address

**Files:**
- Create: `trading_agent/ui/next/services/approvals-service.js`, `trading_agent/ui/next/services/deals-service.js`, `trading_agent/ui/next/services/research-service.js`, `trading_agent/ui/next/state/address.js`, `tests/next_deals_harness.js`, `tests/test_next_deals.py`, `tests/next_research_harness.js`, `tests/test_next_research.py`
- Modify: `trading_agent/ui/next/index.html` (scripts after `market-service.js`), `trading_agent/ui/next/app.js` (`route`), `tests/next_shell_harness.js`, `tests/test_next_shell.py` (allow-list, banned words, script order)

**Interfaces:**
- Consumes: `IDEV.Api.get(path)`, `IDEV.Api.post(path, body)` (reject `{status, message}`).
- Produces (each method one call, no retry, no cache; a bad argument rejects with `{status: 0, message: "Could not load this."}` and sends nothing; `create(Api)` for tests, a default instance on `IDEV.Api`):
  - `IDEV.ApprovalsService`: `state()` GET `/api/approvals`; `review(id)`, `approve(id)`, `reject(id)` POST `"/api/approvals/review"`, `"/api/approvals/approve"`, `"/api/approvals/reject"` with body `{id}`; `id` must match `/^[0-9a-f]{12}$/` (fact 3).
  - `IDEV.DealsService`: `insider()` `/api/insider`, `funds()` `/api/big-money`, `tradeWorst()` `/api/trade-worst`, `insiderFor(symbol)` `/api/insider?symbol=<enc>`, `fundsFor(symbol)` `/api/big-money?symbol=<enc>`; symbol must match the engine's `/^[A-Z0-9&.\-]{1,20}$/` after `toUpperCase()` (`ui.py:3257`).
  - `IDEV.ResearchService`: `scorecard()` `/api/scorecard`; `search(q)` `/api/search?q=<enc>` (1 to 80 characters after trimming); `lookup(text)` `/api/lookup?ticker=<enc>` (1 to 80 printable characters); `stock(t)` `/api/stock?ticker=<enc>&exchange=NSE`; `candles(t, range)` `/api/candles?ticker=<enc>&range=<range>` with range one of `1M`, `6M`, `1Y`; `news(t)` `/api/news?ticker=<enc>`; `announcements(t)` `/api/announcements?ticker=<enc>&exchange=NSE`; `t` must match `/^[A-Z0-9&.^=-]{1,25}$/` (`ui.py:3304`).
  - `IDEV.Address`: `parse(hash: string) -> {page: string, params: {[key]: string}}`; `build(page: string, params: object) -> string` (`"#deals?side=Sell&view=all"`, keys `[a-z]{1,12}`, at most 8, values at most 80 characters, encoded, empty values left out, keys sorted); `replace(page, params, history)` calls `history.replaceState(null, "", build(page, params))`, so no `hashchange` fires.
  - `IDEV.App.route("#deals?side=Sell") === "deals"` (the part after `?` is ignored for routing; everything else unchanged).

- [ ] **Step 1: Write the failing checks** in `tests/next_deals_harness.js` (fake `Api` recording calls, as stage 5's `rig()`):

```js
check("approvals service: one GET and three POSTs, the exact literals, body {id}", async () => {
  const r = rig(), S = ApprovalsService.create(r.Api), id = "0a1b2c3d4e5f";
  await S.state(); await S.review(id); await S.approve(id); await S.reject(id);
  assert.deepStrictEqual(r.calls, [["GET", "/api/approvals"], ["POST", "/api/approvals/review", {id}], ["POST", "/api/approvals/approve", {id}], ["POST", "/api/approvals/reject", {id}]]);
});
check("approvals service refuses a bad id and sends nothing", async () => {
  const r = rig(), S = ApprovalsService.create(r.Api);
  for (const bad of ["", "0A1B2C3D4E5F", "0a1b2c3d4e5", "../approve", null, 12, {id: "0a1b2c3d4e5f"}])
    await assert.rejects(() => S.approve(bad), (e) => e.status === 0);
  assert.deepStrictEqual(r.calls, []);
});
check("address: parse and build round-trip, hostile values stay values", () => {
  assert.deepStrictEqual(Address.parse("#deals?side=Sell&investor=Sample%20Investor%20One"), {page: "deals", params: {investor: "Sample Investor One", side: "Sell"}});
  assert.strictEqual(Address.build("deals", {side: "Sell", x: "", "&a": "b", stock: "<i>&="}), "#deals?side=Sell&stock=%3Ci%3E%26%3D");
  assert.strictEqual(App.route("#deals?side=Sell"), "deals"); assert.strictEqual(App.route("#nope?x=1"), "overview");
});
```

and in `tests/next_research_harness.js` the matching route checks for `IDEV.ResearchService` and `IDEV.DealsService` (including `candles("SAMPLE-A", "5Y")` and `lookup("x".repeat(81))` refused with no call). `tests/test_next_deals.py` and `tests/test_next_research.py` run their harness under the two time zones and skip when `node` is absent, exactly as `tests/test_next_pages.py` does.
- [ ] **Step 2: Run and see it fail.** Run: `python -m pytest tests/test_next_deals.py tests/test_next_research.py -q`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement** the four modules and the `route` change; add the scripts to `index.html` and to the script-order lists.
- [ ] **Step 4: Change the allow-list** in both scans (`POST_ALLOW` in `tests/test_next_shell.py`, its twin in `tests/next_shell_harness.js`): add `services/approvals-service.js` with the three literals. Replace the blanket ban on `/api/approvals/` with: the text `/api/approvals/` may appear only in `services/approvals-service.js`, and only as one of the three literals. Banned anywhere under `next/` (comments included): `/api/settings`, `/api/approvals/budget`, `/api/approvals/max-order`, `/api/approvals/enable`, `/api/approvals/state`, `/api/dismiss`, `/api/restore`, `/api/ask`, `/api/reset`, `/api/practice/`, `/api/order"`, `/api/order/`, `/demo/api`. New mutation cases (each must fail the scan, in both languages): an approval literal in a page file; `/api/approvals/enable` in the service; a fourth literal in the service; `"/api/approvals/" + action`; the review literal with single quotes; `/api/dismiss` named in a comment; `post("/api/approvals/approve"` in `app.js`.
- [ ] **Step 5: Run the task checks.** Expected: pass.
- [ ] **Step 6: Commit** (`git add -f` for `state/address.js`). `git commit -m "next: services for deals, orders, approvals and research, three approval POSTs on the allow-list, filters in the address"`

### Task 2: The approvals model, the confirmation's rows and the approvals fixtures

**Files:**
- Create: `trading_agent/ui/next/pages/approvals-model.js`, `tests/next_deals_answers.py`, `tests/fixtures/next/deals-approvals.json`
- Modify: `trading_agent/ui/next/components/confirmation-dialog.js`, `trading_agent/ui/next/styles/components.css`, `trading_agent/ui/next/pages/gallery.js`, `trading_agent/ui/next/index.html`, `tests/next_components_harness.js`, `tests/next_deals_harness.js`, `tests/test_next_deals.py`, `tests/fixtures/next/README.md`

**Interfaces:**
- Consumes: `IDEV.Format`. The model reads `state.halt` and the approvals answer itself; it does not use the shell's `App.interpret`.
- Produces:
  - `IDEV.ConfirmationDialog.open({…, rows?: Array<{label: string, value: string}>})`: rows drawn as a `<dl class="dialog-rows">` between the body and the typed-word box, every label and value set with `textContent`; rows that are not two non-empty strings are skipped; at most 12. Without `rows` nothing changes.
  - `IDEV.ApprovalsModel.REVIEW_MAX_AGE_MS = 120000`.
  - `IDEV.ApprovalsModel.build(raw: {approvals, state}, now: number, local: {reviews: {[id]: {at: number, answer: object}}, busy: {[id]: "review"|"approve"|"reject"}, unknown: {[id]: true}}) -> view` where `raw` entries are Loader results and `view` is:
    - `state: "ready"|"empty"|"error"`, `message?`;
    - `mode: {word: "Practice run"|"Real money", tone: "warning"|"loss", line: string}` (`mode === "dry"` is practice; any other value reads as real, the stricter way);
    - `blocked: string|null`: the reason Review and Place are off for every offer (kill switch, `auto_trade === true`, state not loaded);
    - `budget: Array<{label, value}>` (Budget, At work, Free, One order at most, Approved today, and a pending raise with its time), and `budgetNote: "Change the budget and the per-order limit on the current dashboard."`;
    - `offers: Array<{id, code, title, modeWord: "Practice"|"REAL", modeTone, price, value, until, expired: boolean, headline, confidence, made, review: null | {when, priceNow, cash, ok, stale, checks: Array<{name, ok, text}>}, status: {word, tone}, actions: {review, place, reject}}>` with each action `{enabled: boolean, reason: string}` and `place.label` "Place practice order" or "Place REAL order";
    - `recent: Array<{when, title, code, modeWord, status: {word, tone}, detail}>`, `held: Array<{symbol, qty, cost}>`, `scorecard: null | {word, rows: Array<{name, ok, text}>, note: "Switching real orders on stays on the current dashboard."}`.
  - `IDEV.ApprovalsModel.confirmation(offer, review, approvals, now) -> {title, body, rows, typed: string|null, confirmLabel}`.
  - `IDEV.ApprovalsModel.stillAllowed(view, id) -> {ok: boolean, reason: string}` (Place's rule on a fresh view).
  - `IDEV.ApprovalsModel.outcome(answer: object|null, error: object|null) -> {kind: "done"|"placing"|"refused"|"unknown", text: string, tone: string}`.

Rules the model fixes (each has a check in Step 2):
- Status words use the spec's order states: pending "Awaiting approval"; a review in flight "Pending checks"; a review with a failed check "Blocked: <first failed check's text>"; `executing` "Submitted: placing"; `placed` "Submitted: placed, not filled yet"; `done` with `filled > 0` "Confirmed: filled <filled> × <fill_price>" (and "part: <filled> of <qty>" when fewer); `done` with nothing filled "Submitted: placed but nothing filled"; `failed` "Rejected by the broker: NOT placed" plus `error`; `rejected` "Rejected: nothing placed"; `expired` "Expired: nothing placed"; any other word "Unknown: <word>"; the page's own no-answer case "Unknown: checking".
- Review is on when: nothing is `blocked`, the offer is not expired, no action is busy for it, it is not unknown. In live mode the button's helper line reads "Review reads the price and your cash from Groww now." (fact 13).
- Place is on only when: Review is on, a review answer for this offer exists with `ok === true`, it is less than `REVIEW_MAX_AGE_MS` old, its `offer.mode` equals the approvals `mode`, the offer is in `open`, and no approve is busy anywhere on the page. Each "off" carries its reason; a mode mismatch uses the engine's own sentence from `_mode_problem`.
- Reject is on for every open offer that is not busy and not unknown, also when stopped or with AUTO_TRADE on (fact 9).
- `expired` is true when `now >= expires_at` or `expires_at` is not a zoned time (fails closed).
- `confirmation`: practice: title "Place a practice order?", body "The order goes to the practice account for approvals, not to Groww. No real money moves.", `typed: null`, label "Place practice order". Real: title "Place a REAL order at Groww?", body "This sends a real DAY limit order to Groww. The engine checks every rule again first. This page cannot undo it.", `typed: offer.code`, label "Place REAL order". Rows: Mode, Order ("BUY 12 × SAMPLE-A"), Offer ("#" + code), Price at review (with its time), Price in the offer, Value in the offer ("about " + `est_value`), Cash at review, Budget free (`remaining`), Checks ("All <n> passed at <time>"), Valid until. Every value is an engine field, formatted.
- `outcome`: `{started: true}` "Placing the order. The result follows here and in Telegram."; `{started: false, offer}` the status word of that offer; a `{status >= 400, message}` failure "refused" with the server's words; status 0 or no answer "unknown": "No answer from the engine. This page is checking the offer and will not send it again."

- [ ] **Step 1: Write the fixture builder** `tests/next_deals_answers.py` with `build(state_dir) -> {"deals-approvals": {...}}`, using `live_offers.Approvals` with fake `Deps` (the pattern of `tests/test_live_offers.py`; clock fixed at 2026-12-15 10:30 IST) and the API functions with `approvals=` passed. Keys, each a state the engine produces:
  - `off`: `api_state` with approvals off (`{"on": false}`); `demo`: `{"__error": {"status": 403, "message": "approvals are on the Live page only"}}`.
  - `dry`: `api_state` of a dry book after: a pending buy of `SAMPLE-A`; a buy of `SAMPLE-B` reviewed and approved (filled), then a pending sell of `SAMPLE-B` (held through offers); a rejected buy of `SAMPLE-C`; an expired buy of `SAMPLE-D`; a buy of `SAMPLE-E` whose place raised (failed). Its `scorecard` key is set from `paper_gate.scorecard` with a fake equity function (not green), because `api_state` leaves it null when `approvals=` is passed (`live_approval.py:225`).
  - `live`: a live book (`live_orders=True`) with one pending buy and one `placed` (the fake place answers an open order).
  - `auto`: the `dry` book read with `auto_trade=True` (the owner switched AUTO_TRADE on with an offer open).
  - `review_ok`, `review_blocked` (price moved 2 percent), `review_gone` (the rejected offer), `review_live_ok`, `review_auto` (the `switches` check failed).
  - `approve_done` (`started: false`), `approve_started` (`wait` short, the fake place held on an event, then released), `approve_unreviewed` and `reject_twice` as `__error` 400 with the engine's words, `approve_halted` as `__error` 403 with `killswitch.reason(state_dir, "use /api/approvals/approve")` after a stop engaged with fakes (as `tests/test_killswitch.py` does).
  - `state_live` and `state_halted`: `/api/state` subsets `{now, page, halt, settings: {real_orders_persisted, auto_trade_persisted}, connections}`; `halt` is `App._halt()`'s shape (`ui.py:1070-1073`).
  Add `test_deals_approvals_fixture_is_what_the_engine_builds(tmp_path)` (rebuild and compare, as `test_allocation_news_and_report_fixtures_are_what_the_engine_builds`), `test_the_mode_sentences_on_the_page_are_the_engines` (each `_mode_problem` text appears verbatim in `approvals-model.js`), and add the new file to the invented-names test's list.
- [ ] **Step 2: Write the failing checks** in `tests/next_deals_harness.js` and `tests/next_components_harness.js`:

`res(v)` turns one fixture entry into a Loader result the way stage 5's `asResults` does (`__error` becomes `{ok: false, status, message}`).

```js
const A = (fxName, stateName) => ({approvals: res(fx("deals-approvals")[fxName]), state: res(fx("deals-approvals")[stateName || "state_live"])});
check("dry offer: Review on, Place off until a passing review, then on, then off after two minutes", () => {
  const raw = A("dry"), id = raw.approvals.data.open[0].id, ans = fx("deals-approvals").review_ok;
  let v = ApprovalsModel.build(raw, NOW, {reviews: {}, busy: {}, unknown: {}});
  assert.ok(v.offers[0].actions.review.enabled); assert.strictEqual(v.offers[0].actions.place.enabled, false); assert.strictEqual(v.offers[0].modeWord, "Practice");
  v = ApprovalsModel.build(raw, NOW, {reviews: {[id]: {at: NOW, answer: ans}}, busy: {}, unknown: {}});
  assert.ok(v.offers[0].actions.place.enabled); assert.strictEqual(v.offers[0].actions.place.label, "Place practice order");
  v = ApprovalsModel.build(raw, NOW + 120001, {reviews: {[id]: {at: NOW, answer: ans}}, busy: {}, unknown: {}});
  assert.strictEqual(v.offers[0].actions.place.enabled, false); assert.match(v.offers[0].actions.place.reason, /Review again/);
});
check("stopped, AUTO_TRADE on, or state not loaded: Review and Place off, Reject on", () => {
  for (const raw of [A("dry", "state_halted"), A("auto"), {approvals: A("dry").approvals, state: {ok: false, status: 500, message: "x"}}]) {
    const o = ApprovalsModel.build(raw, NOW, {reviews: {}, busy: {}, unknown: {}}).offers[0];
    assert.strictEqual(o.actions.review.enabled, false); assert.strictEqual(o.actions.place.enabled, false); assert.ok(o.actions.reject.enabled);
  }
});
check("a real offer's confirmation needs its own code typed and says REAL", () => {
  const raw = A("live"), o = raw.approvals.data.open[0], c = ApprovalsModel.confirmation(o, fx("deals-approvals").review_live_ok, raw.approvals.data, NOW);
  assert.strictEqual(c.typed, o.code); assert.match(c.title, /REAL/); assert.ok(c.rows.some((r) => r.label === "Mode" && /REAL/.test(r.value)));
});
check("the expiry time passes: Place and Review off, Reject on", () => { /* now = Date.parse(open[0].expires_at) */ });
check("a dry review held when approvals turned real: Place off with the engine's sentence", () => { /* review_ok + A("live") with the dry id */ });
```

Also: `review_blocked` gives status "Blocked: the price moved …" and Place off; every `recent` status in `dry` and `live` gets its word; `off` is `empty`, `demo` 403 on a demo page is `empty` "Approvals are on the Live page only.", a 403 on a live page and a 500 are `error`; `outcome` for the four answers; no string in any view contains "Paper trading only"; a fixture value turned into a string (`est_value: "12"`) reads "Not available". In the components harness: `rows` drawn with `textContent` (a hostile value stays text), bad rows skipped, 13 rows give 12, no `rows` gives the old markup.
- [ ] **Step 3: Run and see it fail.** Run: `python -m pytest tests/test_next_deals.py tests/test_next_components.py -q`. Expected: FAIL, module not found and the rows checks fail.
- [ ] **Step 4: Implement** `approvals-model.js` and the `rows` option (styles from tokens only; one gallery example with rows and a typed code).
- [ ] **Step 5: Run the task checks.** Expected: pass.
- [ ] **Step 6: Commit.** `git commit -m "next: the approvals model (order states, Review and Place rules, the REAL confirmation) on fixtures the engine built"`

### Task 3: Deals and orders, part 1: the approvals section and its actions

**Files:**
- Create: `trading_agent/ui/next/pages/deals.js`
- Modify: `trading_agent/ui/next/app.js` (the nav count), `trading_agent/ui/next/index.html`, `trading_agent/ui/next/styles/pages.css`, `tests/next_deals_harness.js`, `tests/next_shell_harness.js`

**Interfaces:**
- Consumes: Task 1 `ApprovalsService`, `Loader`; Task 2 `ApprovalsModel`, the dialog's `rows`; `MarketService.state()`; stage 5 `Section`, `StatusBadge`, `Toast`, `Format`; `IDEV.App.register`.
- Produces:
  - `IDEV.DealsPage.create(deps: {Approvals, Market, Deals, Loader, ApprovalsModel, DealsModel (added in Task 4), Dialog, Toast, Format, Address, doc, win, history, now, setInterval, clearInterval, setTimeout, clearTimeout}) -> {render(el), leave()}`, registered as `deals`. Slots, in order: `dl-approvals` (full width, first), then `dl-orders`, `dl-deals`, `dl-insider`, `dl-funds` (drawn as "Loading…" placeholders until Task 4).
  - `app.js` passes `{deals: view.offers}` to `navHtml` when it is a whole number of 1 or more, so the sidebar shows the waiting count.

- [ ] **Step 1: Write the failing page checks** (fake root, fake services, fake dialog, fake timers, as stage 5's `rig2`):
  - render draws `dl-approvals` first; each offer shows its mode word, `#code`, title, valid-until and the engine's headline; Review, Place, Reject are `<button type="button" data-action="…" data-id="…">`.
  - Review: one `review(id)` call; the offer reads "Pending checks" and its buttons are off while in flight; a second click sends nothing; the answer is kept in memory only (no storage call).
  - Place opens `Dialog.open` with exactly `ApprovalsModel.confirmation(...)`; the dialog resolving `false` sends nothing.
  - The dialog resolves `true`, but while it was open a poll brought `state_halted`, or the offer left `open`, or the mode changed, or the clock passed `expires_at` or the review's 2 minutes: nothing is sent and a toast says "Nothing was sent: <reason>".
  - The section shows "Read at <time>" from the page's clock when the answer arrived (the approvals answer carries no time of its own), and each review its own time.
  - The dialog resolves `true` on a still-allowed offer: `approve(id)` is called exactly once; every Place button on the page is off until it settles.
  - `approve_started`: the offer reads "Submitted: placing"; the page re-reads `/api/approvals` every 5 seconds until the offer leaves `open`, then every 20 seconds again; `approve` is never called again.
  - A rejection with status 0: the offer reads "Unknown: checking", Place never comes back for that id, and a "Check status" button calls `Approvals.state()` only.
  - A 400 or 403 rejection: a loss toast with the server's words (`approve_unreviewed`, `approve_halted`); the review is dropped, so Place needs a new Review.
  - Reject opens a dialog with no typed word ("Reject this offer? Nothing is placed."); on `true` one `reject(id)`; toast "Rejected. Nothing was placed."
  - The section reloads every 20 seconds only while shown and visible; `leave()` clears every timer and cancels every load; a review or approve answer that lands after `leave()` draws nothing and is not kept.
  - The live mode line and the Review helper line (fact 13) are shown only when `mode` is not `"dry"`.
  - Shell: the nav shows "1" on Deals and orders when one offer waits, nothing at 0.
- [ ] **Step 2: Run and see it fail.** Run: `python -m pytest tests/test_next_deals.py tests/test_next_shell.py -q`. Expected: FAIL, `pages/deals.js` not found.
- [ ] **Step 3: Implement** `deals.js` (approvals section: the mode line, the budget lines read-only with `budgetNote`, offers as rows with their checks after a review, `recent` and `held` in a fold, the read-only scorecard in dry mode), register it, add the nav count.
- [ ] **Step 4: Run the task checks.** Expected: pass.
- [ ] **Step 5: Commit.** `git commit -m "next: Deals and orders: offers that wait for you, with Review, a confirmed Place and Reject, never sent twice"`

### Task 4: Deals and orders, part 2: order history, disclosed deals, promoter and fund buying

**Files:**
- Create: `trading_agent/ui/next/pages/deals-model.js`, `tests/fixtures/next/deals-feeds.json`
- Modify: `trading_agent/ui/next/pages/deals.js`, `trading_agent/ui/next/components/format.js`, `trading_agent/ui/next/styles/pages.css`, `trading_agent/ui/next/styles/tables.css`, `tests/next_deals_answers.py`, `tests/test_next_deals.py`, `tests/next_deals_harness.js`, `tests/next_components_harness.js`, `tests/fixtures/next/README.md`

**Interfaces:**
- Consumes: Task 1 `DealsService`, `Address`; Task 3's page; stage 1 and 5 `DataTable`, `FilterBar`, `Section`, `StatusBadge`, `MetricCard`, `Format`.
- Produces:
  - `IDEV.Format.signed(v, "percent")`: `v` is already a percentage; `3.2` gives `{text: "▲ +3.20%", tone: "profit"}`, `-0.5` gives `"▼ −0.50%"`, `0` gives `"0.00%"` flat.
  - `IDEV.DealsModel.orders(raw: {state, worst}, view: "trades"|"all") -> {state, message?, note: "Real orders at Groww · IST", summary: Array<{label, value, sub?}>, columns, rows}`. Summary: "Realised" (`summary.realised`), "Unrealised" (`summary.unrealised` only when `unrealised_known` is true, else "Not available"), "Charges" (`summary.charges`, null reads "Not reported by Groww"), "Trades" (`closed + open` as counts, "N closed, M open"). Trades columns: Date, Stock, Qty, Buy price, Sold or now, Profit or loss (`net` and `pct` with `"percent"`), Status ("Open" or "Closed · stop-loss|manual"), Notes ("Why" `why.text`, "Worst dip" from `worst`, "Exit" `exit.text`). Worst dip: `never` "never below your buy price"; ok "<pct as percent> (<px> on <day>)"; `ok: false` "Not available" with `why` as its title. All-orders columns: Time, Order (side word with arrow, symbol, qty), Price (`filled_avg_price`), Value (`notional`), Charges (`fees`), Status: `filled` "Confirmed", `partial` "Confirmed: part filled (<filled_quantity> of <qty>)", `open` "Submitted", `failed` "Rejected" plus `remark` or `error`, anything else "Unknown: <word> · reference <order_reference_id or groww_order_id>". No row offers a resend.
  - `IDEV.DealsModel.deals(raw: {state}, filters: {investor?, side?, exchange?, stock?, date?, analysis?}) -> {state, message?, note: "Inputs to research, not recommendations.", options, groups: Array<{day, label, rows}>, total, shown}`; a row `{key, symbol, investor, who, side: {word, tone}, size, source, exchange, date, analysis}`. `size` is the engine's text as written ("Not available" when empty); `transaction` "Purchase" is Buy ▲, "Sale" is Sell ▼, any other word is shown as written in a muted badge. Date choices "Last 2 days", "Last 7 days", "Older than 7 days" count IST calendar days from `transaction_date` to `state.now`'s IST day (today and yesterday are the last 2 days). No size filter (fact 21).
  - `IDEV.DealsModel.insider(raw: {insider}, all: boolean)` and `IDEV.DealsModel.funds(raw: {funds}, side: "all"|"buy"|"sell", all: boolean) -> {state, message?, line, stale: string|null, rows, more: {shown, total}}`: top 10 unless `all`; `line` "Buys of <min_value> or more · last <days> days · updated <time>"; `error` with `updated` gives `stale` "The last update failed: <error>. These rows are from <time>."; `error` without `updated` is `empty` with the engine's error; no `updated` is `empty` "No data yet: the watch service reads these every 15 minutes."
  - Page sections: `dl-orders` (Trades or All orders toggle, kept as `view=all` in the address), `dl-deals` (FilterBar; filters kept in the address with `Address.replace`, read back on render; 20 rows, then "Show 20 more"), `dl-insider`, `dl-funds` (All, Buys, Sales). Each symbol is a link to `#research?stock=<symbol>`.

- [ ] **Step 1: Extend the builder** with `deals-feeds.json`, built by the engine: `state` (`{now, page, settings: {investors, watch_investor}, deals, orders, trade_view, halt}`) where `orders` is `App.orders` over a `state.json` whose `live_orders` were written with `live.record_order` (a filled buy and a filled sell of `SAMPLE-A` making a closed trade, a filled buy of `SAMPLE-B` still held, an `open` order, a `partial` one and a `record_order_error` failure), `trade_view` is `trades.trade_view` over those with one position carrying `current_price`, and the deals come from the engine's normalisers (stage 5's way) including an insider row whose `transaction` is a raw code and one with an empty size; `worst` is `App.trade_worst` over a fake price service (one never-below, one dip, one with no history); `insider` and `funds` are the books' `view()` over invented rows written to the books' files (`notable` with 12 rows so "Show all" appears); `insider_failed` a book with `updated` and `error`. Add the rebuild-and-compare test and the invented-names list entry.
- [ ] **Step 2: Write the failing checks:** `orders` trades: the closed trade's profit reads `Format.signed(t.pct, "percent").text` (never 100 times that), the held trade without `now_px` reads "Not available" in Sold or now and Profit or loss, Charges reads "Not reported by Groww", the failed order is "Rejected" with the engine's error, a made-up status word gives "Unknown: …" with the reference; `summary.realised` turned into a string reads "Not available"; `deals`: sizes are byte-for-byte the fixture's, the raw-code transaction keeps its word, each filter narrows rows, the date boundary (yesterday is in "Last 2 days", two days ago is not), `note` present; `insider`/`funds`: top 10 then all 12, side tabs, `insider_failed` gives `stale`; a headline, party or company holding `<img src=x onerror=alert(1)>` comes out escaped in the page html. Page: opening `#deals?side=Sell&view=all` draws filtered deals and the all-orders view with no extra request; a filter change calls `history.replaceState` with `Address.build` and redraws without a request; `tradeWorst()` is asked once, after the trades table first drew, and its failure only leaves out the Worst dip notes; each section's retry reloads only that section. Components harness: the three `"percent"` cases.
- [ ] **Step 3: Run and see it fail,** then implement `deals-model.js`, the `"percent"` kind and the four sections.
- [ ] **Step 4: Run the task checks.** Expected: pass.
- [ ] **Step 5: Commit.** `git commit -m "next: Deals and orders: order history with notes, disclosed deals with filters in the address, promoter and fund buying"`

### Task 5: AI research, part 1: recommendations, track record, recent runs

**Files:**
- Create: `trading_agent/ui/next/pages/research-model.js`, `trading_agent/ui/next/pages/research.js`, `trading_agent/ui/next/pages/permission.js`, `tests/next_research_answers.py`, `tests/fixtures/next/research.json`
- Modify: `trading_agent/ui/next/pages/overview-model.js` (uses `permission.js`, unchanged behaviour), `trading_agent/ui/next/index.html`, `trading_agent/ui/next/styles/pages.css`, `tests/next_research_harness.js`, `tests/test_next_research.py`, `tests/fixtures/next/README.md`

**Interfaces:**
- Consumes: Task 1 `ResearchService`, `Loader`; `MarketService.state()`, `.approvals()`; `IDEV.LastVisit.read()`; stage 1 and 5 `AnalysisCard`, `Section`, `DataTable`, `StatusBadge`, `Format`.
- Produces:
  - `IDEV.Permission.text(stateResult, approvalsResult) -> string`: the permission line the Overview's latest cards show today, moved out of `overview-model.js` so both pages use one copy (the Overview's checks stay green unchanged).
  - `IDEV.ResearchModel.recommendations(raw: {state, approvals}, lastVisit: object|null) -> {state, message?, cards, dismissed, dismissedNote: "Dismiss and restore stay on the current dashboard for now."}`. A card is the `AnalysisCard` input `{symbol, call, reason, confidence, filters: null, permission, order: "No order linked"}` plus `{why: rationale, made, isNew, size, sources}`: `call` the action in capitals, `reason` the headline, `confidence` the engine's word or missing, `size` "Suggested size <suggested_notional_usd>" in rupees when `currency` is `INR`, the number and the currency code otherwise, left out when 0; `isNew` when `at` is later than the marker's `at`; `sources`: "Prompted by <investor>'s deal" when `investor` is set, and each `state.deals` row with the same ticker as "<investor> · <transaction> · <size> · <date>" (inputs to research). The PORTFOLIO note is a card with no symbol link.
  - `IDEV.ResearchModel.track(raw: {scorecard}) -> {state, message?, headline, table, calls}`: `headline` "<right> of <scored> scored calls right at 20 days · <n> calls in all" (counts only); `table` rows from `summary.by_action` (Call, After, N, Mean vs index as signed fraction, Right as `hit_rate` fraction or "Not scored", Expectancy "+0.40R" or "Not available"); `calls` per row with the three horizons' `excess` ("Pending" when null) and a verdict in the spec's research words, judged at the longest horizon with a true or false: true "Passed: right at <h> days", false "Failed: wrong at <h> days" (never green, whatever the return), watch or hold "Not evaluated: watch or hold", an `error` "Not evaluated: <error>", none yet "Incomplete: too recent".
  - `IDEV.ResearchModel.runs(raw: {state}) -> {state, rows}`: newest first; quiet runs (the rule of `common.js:26-27`) folded into one `{type: "group", count, from, to, runs}`; a run row `{when, found: "N new deals"|"nothing new", what, cost}` where `what` is "baseline: recorded as seen, not analysed", "skipped", "dry run", or "<recommendations> recommendations · <orders> orders · <model>" plus "refused", "fallback used", "hit step limit", "reply cut short" as the record says; `cost` "$<usage.cost_usd>" with three decimals, else left out.
  - `IDEV.ResearchPage.create(deps) -> {render(el), leave()}`, registered as `research`, sections `rs-recs`, `rs-track` (Refresh button, off while a request is open), `rs-runs` (fold buttons with `aria-expanded`), and an empty slot `rs-lookup` for Task 6. The page reloads `state` every 60 seconds while shown and visible; the scorecard loads once on render and on Refresh only.

- [ ] **Step 1: Write the builder** `tests/next_research_answers.py` → `research.json`: `state` subset `{now, page, settings, connections, halt, deals, recommendations, runs}` with recommendations stored by `State.record_recommendation` (buy, sell, watch, hold, a PORTFOLIO note, one dismissed with `dismiss_recommendation`, one with markup in its rationale), runs by `State.record_run` with the five shapes of fact 27 (usage from the engine's usage class); `approvals` `{"on": false}`; `scorecard` from `score_recommendations` over a fake price source with: a buy right at 20 days, a buy with a positive excess below its cost (so wrong), a sell, a watch, one too recent, one whose history raises; `scorecard_empty` with no recommendations. Rebuild-and-compare test and the invented-names entry.
- [ ] **Step 2: Write the failing checks:** the five things on every card are separate, `filters` null renders "Not available", confidence "medium" is shown as the engine's word and no card holds a number for confidence; `isNew` against a marker; a rationale with markup is escaped; the dismissed one is only in `dismissed`; the size is `₹25,000` for 25000 INR; `track`: the below-cost buy is "Failed: wrong at 20 days" with a positive `returns` value present, the too-recent call "Incomplete: too recent", the error row "Not evaluated: …", `mean_excess` 0.0123 reads "▲ +1.23%", `scorecard_empty` is `empty`; `runs`: five quiet runs in a row are one group of 5, the baseline row's words, the cost "$0.012"; page: Refresh calls `scorecard()` once and is off while it runs, a 500 marks only `rs-track`, a late scorecard after `leave()` draws nothing, the Overview's checks still pass.
- [ ] **Step 3: Run and see it fail,** then implement `permission.js`, `research-model.js`, `research.js`.
- [ ] **Step 4: Run the task checks.** Expected: pass.
- [ ] **Step 5: Commit.** `git commit -m "next: AI research: recommendations with their own reasons and sources, the track record in research words, recent runs"`

### Task 6: AI research, part 2: look up a stock and the stock drawer

**Files:**
- Create: `trading_agent/ui/next/pages/stock-model.js`, `tests/fixtures/next/research-stock.json`
- Modify: `trading_agent/ui/next/pages/research.js`, `trading_agent/ui/next/styles/pages.css`, `tests/next_research_answers.py`, `tests/test_next_research.py`, `tests/next_research_harness.js`, `tests/fixtures/next/README.md`

**Interfaces:**
- Consumes: Task 1 `ResearchService` and `DealsService.insiderFor/fundsFor`, `Address`; Task 5's page; stage 1 `DetailDrawer`, `ChartPanel`, `Section`, `Format`.
- Produces:
  - `IDEV.StockModel.safeLink(url: string) -> string|null` (`http:` and `https:` with a host only).
  - `IDEV.StockModel.card(lookupResult, state) -> {state, message?, symbol, name, matched, price, momentum: {word, summary, rows: Array<{label, value}>}, band, filters: {flags, reasons, note}, held, grow: string|null}`: `price` the engine's `price` ("Not available" when null); `summary` is `momentum_summary` as written; rows are `ret_1m`, `ret_3m`, `ret_6m`, `ret_12m`, `ret_12_1` and `pct_from_52w_high` as signed fractions and "Above the 200-day average" yes, no or Not available; `grow` is "With Groww set up, this price is read through Groww, which can use one of Groww's daily logins." when `state.connections.groww === true` (fact 15), else null. No checklist score and no verdict of the page's own.
  - `IDEV.StockModel.drawer(raw: {stock, candles, news, announcements, insider, funds}) -> {title, price: Array<{label, value}>, asOf, figures: Array<{label, value}>, news, announcements, insider, funds}`, each part with its own `state`; `asOf` from `fetched_at` × 1000; figures: Market cap (`market_cap_text`), P/E, Industry P/E, P/B, EPS, ROE (fraction), Dividend yield (fraction), Debt to equity, Book value, Face value, 52-week low and high. Announcements show `at` as written and keep `file` only through `safeLink`. News show `published` through `Format.ist` and `link` through `safeLink`.
  - On the page: `rs-lookup` holds a labelled search box; suggestions from `search(q)` after 250 ms and 2 characters, as a listbox with arrow keys and Enter; a newer query's answer wins; choosing one calls `lookup(symbol)` and draws the card with an "Open stock page" button. The drawer opens with `DetailDrawer.open`, loads its six parts separately (chart ranges 1M, 6M, 1Y, default 6M) and fails part by part. `#research?stock=SAMPLE-A` (from Deals rows) opens the drawer for that symbol; closing it removes the parameter with `Address.replace`.

- [ ] **Step 1: Extend the builder** with `research-stock.json`: `search` from `App.search` over an invented names list; `lookup` from `App.lookup` on an App with a practice broker and fake price, momentum and data sources (one held symbol, one with a band, one with filter reasons); `lookup_unpriced` (`price` null); `stock` from the stock service over a fake source (and its foreign-free shape only); `candles` from `candles.build_candles`; `news` items with `example.invalid` links plus one `javascript:` link; `announcements` from `nse._norm_announcement` over invented rows (one `file` on `example.invalid`, one `//evil.example`); `insider_for` and `funds_for` from the books' `view(symbol)`. Rebuild-and-compare test; a test that `App.lookup`'s keys on the fake App equal the fixture's.
- [ ] **Step 2: Write the failing checks:** `safeLink` for `https://x.example.invalid/a`, `http://x.example.invalid`, `javascript:alert(1)`, `//evil.example`, `data:text/html,x`, `""`; the card's returns are the engine's fractions formatted (0.052 reads "▲ +5.20%"), `lookup_unpriced` reads "Not available", `grow` appears only with `connections.groww` true; the drawer's `asOf` is a real IST time from epoch seconds; an announcement's `at` is shown verbatim; a failed `news` marks only the news part; page: two quick queries draw only the second's suggestions, Enter on a suggestion calls `lookup` once, opening the drawer then leaving the page closes it and cancels its loads, `#research?stock=SAMPLE-A` opens it, outside links carry `rel="noopener noreferrer"` and `target="_blank"`.
- [ ] **Step 3: Run and see it fail,** then implement `stock-model.js` and the page parts.
- [ ] **Step 4: Run the task checks.** Expected: pass.
- [ ] **Step 5: Commit.** `git commit -m "next: AI research: look up a stock and the stock drawer (price, chart, key figures, news, announcements, insider and fund deals)"`

### Task 7: The browser check, screenshots and the owner's look

**Files:**
- Modify: `tools/next_check.js`, `docs/design/rebuild/stage1/README.md` (one line pointing to stage 6's folder), `docs/superpowers/plans/2026-12-14-rebuild-roadmap.md` (row 6 status)
- Create: `docs/design/rebuild/stage6/README.md`

**Interfaces:**
- Consumes: the fixtures of Tasks 2 to 6 and the two pages.
- Produces: `node tools/next_check.js [--shots] --stage6`, built like stage 5's fixture mode: GET routes the two pages call are answered from the fixtures through `page.route`; the one POST answered is `/api/approvals/review`, from `review_ok` or `review_live_ok`, inside the browser (nothing reaches a server). Any other POST (approve and reject included), any GET without a fixture, and any request to another origin fail the run.

- [ ] **Step 1: Extend the check.** States: `deals-dry`, `deals-live`, `deals-off`, `deals-halted`, `research`, at 1440, 1024 and 768 px. Fail the run on: a section still "Loading…" after 5 seconds; "NaN", "undefined", "null" or "Paper trading only" in the page text; sideways scroll; a table wider than its box without the scroll cue; any existing check (focus outline, contrast, duplicate id). Flows: on `deals-dry` press Review on the first offer, see Place turn on, press it, check the dialog lists the rows and says Practice, press Cancel, and check no approve request was made; on `deals-live` the same, and check Confirm stays disabled until the offer's code is typed exactly, then Cancel; on `deals-halted` check Review and Place are disabled and Reject is not; on `research` open the drawer from the look-up and close it with Escape, focus returning to the button.
- [ ] **Step 2: Run it.** Run: `node tools/next_check.js --stage6`, then `node tools/next_check.js --stage6 --shots`. Expected: exit 0 and 17 JPEG files (quality 70) in `docs/design/rebuild/stage6/`: the 15 page states and widths, `deals-confirm-live-1440.jpg` and `research-drawer-1440.jpg`. The plain `node tools/next_check.js` still passes and writes nothing.
- [ ] **Step 3: Run everything.** Run: `python -m ruff check . && python -m mypy && python -m pytest -q -n auto`. Expected: all pass.
- [ ] **Step 4: Update the roadmap** row 6 to "Built; look pending the owner" and commit. `git commit -m "next: browser check and screenshots for Deals and orders and AI research"`
- [ ] **Step 5: Show the owner** `deals-dry-1440.jpg`, `deals-confirm-live-1440.jpg` and `research-1440.jpg`, and ask whether the two pages show what they expect and whether the approval guard is the one they want, before stage 7 starts.

## Needs owner decision

None of these needs a server change. Each is left out of this stage until the owner says where it goes.

1. **The practice side of Deals and orders.** The practice portfolio, paper order, waiting orders, sold by stop-loss, the Demo banner and its two resets, "Copy into practice account", "What if I sell?", the practice stop editor, the "Paper buy" button on a recommendation and the look-up's practice hand-offs all live on the practice page. They need the practice page's `/demo/api/…` reads (the shell's client refuses them today, fact 33) and nine practice POSTs (`/api/order`, `/api/order/cancel`, `/api/stop`, `/api/close`, `/api/practice/copy-groww`, `/api/practice/sell-preview`, `/api/practice/sell`, `/api/practice/reset-to-groww`, `/api/reset`), none of which may be added now. Together with the Live and Practice switch (a Shell item) they fit one later stage; the owner says which.
2. **Dismiss and restore** (`/api/dismiss`, `/api/restore`). They cannot place an order but are POSTs outside this stage's list. Until decided, the dismissed list is read-only with a line pointing to the current dashboard.
3. **The budget, the per-order limit and "Back to the practice run".** Today's Approvals card has them. Raising the budget lets more real money be at work (typed RAISE, 10 minutes' wait). "Back to the practice run" is safe, but it uses the same route as Enable (`/api/approvals/enable`), and the scan cannot tell the two apart by their path. Shown read-only here; stage 9 with Enable, or earlier.
4. **The Ask bar and voice** (`POST /api/ask`, read-only, local interpreter). It is not a research trigger, and its answers name today's tabs. Not in this stage.
5. **Parts of today's stock page left out:** financials, shareholding, technicals, similar stocks, the NSE or BSE switch, and US, UK and Japan stocks in the look-up.
6. **The roadmap and this plan disagree on Enable.** The roadmap's owner decision 1 says Order mode and Enable "belong to stages 6 (Approvals) and 9 (Settings)". This plan follows the instruction that both stay out of stage 6 and go to stage 9; the roadmap line needs the owner's confirmation.

## Calls made in this plan (the owner can overrule each)

- **A real approval needs the offer's 4-character code typed** in a confirmation that lists the mode, the order, the price and time of the review, the value, the cash and the checks. A practice approval needs a confirmation with no typed word. Reject needs a confirmation with no typed word. Today's page has none of these, so each is stricter, never easier.
- **A review older than 2 minutes must be repeated before Place** (the phone's one-time code lasts 2 minutes too).
- **While trading is stopped or AUTO_TRADE is on, Review is off as well as Place**; Reject stays on. The engine refuses approval then, and a live Review would fail or reach Groww for nothing.
- **One approval at a time on the page.** No order is ever re-sent by this page; an unanswered approval reads "Unknown: checking".
- **Today's deal size filter, win rate, unrealised total and the look-up's checklist score are not shown:** each is worked out in today's browser, not by the engine. The engine's own figures and words replace them where they exist.
- **Deal filters are kept in the address only**, not in this browser's storage as today, because only the last-visit marker may be stored.
- **A recommendation still shows "No order linked" and buy filters "Not available"** (facts 3, 25), as on the Overview.
- **Run rows show the cost but not a token total**, which today's page adds up in the browser.
