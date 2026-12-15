# Rebuild Stage 5: Laptop Overview and Portfolio Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The first two real pages of the new laptop shell at `/next`: Overview and Portfolio, showing the Live dashboard's own figures.

**Architecture:** Each page is three small layers. A *service* module makes the existing `/api/*` calls through `IDEV.Api`. A pure *model* module turns the raw answers into a view model (text already formatted, tones chosen, missing values marked) and is tested in Node with invented fixtures. A *page* module renders the model with the stage 1 components and wires the few actions. No server code changes: every figure comes from a route that exists today.

**Tech Stack:** ES2020 JavaScript with no build step (IIFE modules setting `window.IDEV.<Name>` and `module.exports`), the stage 1 components and tokens under `trading_agent/ui/next/`, Node harnesses run from pytest, Playwright for the browser check.

**Spec:** `docs/superpowers/specs/2026-12-14-idev25-rebuild-design.md` (sections "The laptop dashboard", "Rules for every laptop screen", "Freshness and missing data"). Feature list: `docs/design/rebuild/audit/features.md` (rows whose home is Overview or Portfolio). Route fields: `docs/design/rebuild/audit/api.md`. How the current page draws each feature: `trading_agent/ui/index.html` and `trading_agent/ui/common.js` (read them for field meanings; do not copy their markup or styles).

## Global Constraints

- The old dashboard at `/`, `/demo`, `/replay` and `/screener` is not changed. No file outside `trading_agent/ui/next/`, `tools/`, `tests/` and `docs/` changes. `trading_agent/ui.py` is not changed.
- The frontend never calculates a financial figure the engine supplies: totals, profit and loss, percentages, shares of the whole, returns and XIRR are read from the answers. The only arithmetic allowed is picking, sorting, counting rows and scaling a bar's width from numbers the engine gave.
- A missing or non-finite number shows "Not available" (`Format.shown` and the Format formatters); never 0, "NaN" or an empty cell. Text from the engine is escaped by every render function.
- Every gain or loss carries a sign or arrow; every status carries its word; colour is never the only signal. Text contrast at least 4.5 to 1. Token values are those of the 2026-12-15 restyle (the spec's "The look", laptop table).
- Times are IST through `Format.ist`. A time that is missing, naive or impossible reads "time not known" and is never shown as fresh.
- The four freshness states (fresh, stale, unavailable, time not verified) are shown with the Freshness component wherever a figure has an age.
- The words "Paper trading only" are never shown when real orders can be on. A disclosed deal is labelled an input to research, not a recommendation.
- Pages read the Live dashboard's data (the `/api/*` routes without the `/demo` prefix). The Live and Practice switch is stage 6 work.
- POST routes the shell may call after this stage, and no others: `/api/kill-switch` (stage 1, unchanged), `/api/groww/refresh`, `/api/groww-report`. `/api/settings` is NOT called in this stage: the stop-losses setting is shown read-only with the sentence "Change this in Settings on the current dashboard." until stage 9.
- Nothing is put in browser storage except the "last visit" marker (a time and three counts; no secret, no holdings).
- No network requests except to this server. `ruff`, `mypy` and the full `pytest` suite stay green; Node tests skip when `node` is absent.
- Sample and test data is invented (symbols such as `SAMPLE-A`, round figures). No real holdings, account figures, company or people's names.

## Review Focus

1. Groww cannot be read and the answer is the saved snapshot (`source`, `saved_at`, `reason`, `age_trading_days`): the page must say the figures are saved ones and how old, in the stale state, never present them as live. Task 2 and Task 4.
2. Groww is not linked (`linked: false`), or linked with an `error`: every Portfolio section shows one plain empty state with the reason; nothing shows 0 holdings worth ₹0. Task 4.
3. A holding with no price (`unpriced`) or a null field: its row shows "Not available" in that cell and is excluded from nothing silently; the headline says how many holdings are unpriced. Task 4.
4. One route failing (429 on news, 500 on analysis, a timeout): that section alone shows "Could not load this. Try again." with a retry button; the rest of the page stays. Task 3 and Task 5.
5. A slow answer arriving after the owner has left the page, or an older refresh arriving after a newer one: it must not draw into another page or overwrite newer figures. Task 1.

---

### Task 1: Services, the page loader and the POST allow-list

**Files:**
- Create: `trading_agent/ui/next/services/portfolio-service.js`, `trading_agent/ui/next/services/market-service.js`, `trading_agent/ui/next/state/loader.js`
- Modify: `trading_agent/ui/next/index.html` (script tags before `app.js`), `tests/next_shell_harness.js`, `tests/test_next_shell.py`
- Test: `tests/next_pages_harness.js`, `tests/test_next_pages.py`

**Interfaces:**
- Consumes: `IDEV.Api.get(path) -> Promise<any>`, `IDEV.Api.post(path, body) -> Promise<any>` (reject with `{status, message}`).
- Produces:
  - `IDEV.PortfolioService`: `holdings({refresh?: boolean}) -> Promise` (`/api/my-portfolio`, `?refresh=1` when asked), `equityHistory()` (`/api/equity-history`), `sectors()` (`/api/portfolio-sectors`), `analysis()` (`/api/portfolio-analysis`), `news()` (`/api/portfolio-news`), `reports()` (`/api/groww-reports`), `candles(symbol: string) -> Promise` (`/api/candles?ticker=<encoded>&range=1M`), `refreshFromGroww() -> Promise` (POST `/api/groww/refresh`, body `{}`), `importReport(name: string, base64: string) -> Promise` (POST `/api/groww-report`, body `{name, data}`).
  - `IDEV.MarketService`: `state()` (`/api/state`), `regime({refresh?: boolean})` (`/api/regime`), `freshness()` (`/api/freshness`), `integration()` (`/api/integration`), `health()` (`/api/health`), `approvals()` (`/api/approvals`).
  - `IDEV.Loader.create() -> {load(parts: {[name]: () => Promise}) -> Promise<{[name]: {ok: true, data} | {ok: false, status, message}}>, cancel()}`: runs the parts together, never rejects, and resolves to `null` if `cancel()` was called or a newer `load` started first.
- Both harness files export nothing; `tests/test_next_pages.py` runs `tests/next_pages_harness.js` under `TZ=America/New_York` and `TZ=Asia/Kolkata` and skips when `node` is absent, as `tests/test_next_components.py` does.

- [ ] **Step 1: Write the failing checks** in `tests/next_pages_harness.js` (a fake `Api` records calls):

```js
check("portfolio service asks the audited routes", async () => {
  const calls = []; const Api = {get: p => (calls.push(["GET", p]), Promise.resolve({})), post: (p, b) => (calls.push(["POST", p, b]), Promise.resolve({}))};
  const S = PortfolioService.create(Api);
  await S.holdings(); await S.holdings({refresh: true}); await S.candles("M&M"); await S.refreshFromGroww(); await S.importReport("d.pdf", "QUJD");
  assert.deepStrictEqual(calls, [["GET", "/api/my-portfolio"], ["GET", "/api/my-portfolio?refresh=1"], ["GET", "/api/candles?ticker=M%26M&range=1M"],
    ["POST", "/api/groww/refresh", {}], ["POST", "/api/groww-report", {name: "d.pdf", data: "QUJD"}]]);
});
check("loader: one failing part does not fail the rest, and a cancelled load resolves null", async () => {
  const L = Loader.create();
  const r = await L.load({a: () => Promise.resolve(1), b: () => Promise.reject({status: 429, message: "slow down"})});
  assert.deepStrictEqual(r, {a: {ok: true, data: 1}, b: {ok: false, status: 429, message: "slow down"}});
  const p = L.load({a: () => new Promise(res => setTimeout(() => res(1), 20))}); L.cancel(); assert.strictEqual(await p, null);
  const older = L.load({a: () => new Promise(res => setTimeout(() => res("old"), 30))}); const newer = L.load({a: () => Promise.resolve("new")});
  assert.strictEqual(await older, null); assert.deepStrictEqual(await newer, {a: {ok: true, data: "new"}});
});
```

Each service exposes `create(Api)` for tests and a default instance bound to `IDEV.Api` in the browser. A part that throws synchronously, or rejects with something that is not `{status, message}`, becomes `{ok: false, status: 0, message: "Could not load this."}`.

- [ ] **Step 2: Run and see it fail.** Run: `python -m pytest tests/test_next_pages.py -q`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement the three modules** and add them to `index.html`.
- [ ] **Step 4: Replace the stage 1 "only POST is the stop flow" source scans** (`tests/next_shell_harness.js` and `tests/test_next_shell.py`) with an allow-list: across every `.js` file under `next/`, the string literals passed to `post(` are exactly `"/api/kill-switch"` (in `app.js` only), `"/api/groww/refresh"` and `"/api/groww-report"` (in `services/portfolio-service.js` only); `"/api/settings"` and `"/api/approvals/"` appear nowhere under `next/`.
- [ ] **Step 5: Run and see it pass.** Run: `python -m pytest tests/test_next_pages.py tests/test_next_shell.py -q`. Expected: pass.
- [ ] **Step 6: Commit.** `git commit -m "next: services for the Live figures, a loader that cannot draw stale answers, and the POST allow-list"`

### Task 2: Three small components the pages need

**Files:**
- Create: `trading_agent/ui/next/components/bar-list.js`, `trading_agent/ui/next/components/sparkline.js`, `trading_agent/ui/next/components/section.js`
- Modify: `trading_agent/ui/next/styles/components.css`, `trading_agent/ui/next/index.html`, `trading_agent/ui/next/pages/gallery.js`, `tests/next_components_harness.js`

**Interfaces:**
- Consumes: `IDEV.Format` (`esc`, `shown`, `number`), `IDEV.EmptyState.html`, `IDEV.Freshness.html`.
- Produces:
  - `IDEV.BarList.html({caption: string, rows: Array<{label: string, text: string, value: number|null, tone?: "profit"|"loss"|"none"}>, diverging?: boolean, empty?: string}) -> string`: one row per item with its label, its already-formatted `text`, and a bar whose width is `|value| / max|value|` of the box (0 for a missing value, which also shows "Not available" as its text). With `diverging`, negative values grow left from a centre line and carry the loss tone, positive ones grow right with the profit tone; `tone` on a row is ignored when `diverging` is set. Rendered as a `<ul>` with the caption as its label; each bar is `aria-hidden` because the text carries the figure.
  - `IDEV.Sparkline.html({values: Array<number|null>, label: string}) -> string`: an inline `<svg role="img" aria-label="…">` 96 by 28 with one polyline through the finite values in order (gaps skipped), the stroke taken from `currentColor`; fewer than two finite values returns a `<span class="spark-none">` with the text "No chart".
  - `IDEV.Section.html({id: string, title: string, state: "loading"|"ready"|"empty"|"error", body?: string, message?: string, freshness?: object, retry?: boolean}) -> string`: a glass panel with an `<h2>`, the Freshness line when given, and for `loading` the words "Loading…", for `empty` an `EmptyState` with `message`, for `error` the sentence `message` (default "Could not load this. Try again.") and, when `retry`, a `<button data-retry="<id>">Try again</button>`. `body` is trusted HTML built by component functions; `title`, `message` and `id` are escaped (and `id` must match `[a-z0-9-]{1,40}`, else the section renders with id `section`).

- [ ] **Step 1: Add the failing checks** to `tests/next_components_harness.js`: escaping of every text field with `<img src=x onerror=alert(1)>`; a missing `value` shows "Not available" and a zero-width bar; `diverging` puts `data-side="left"` on a negative row and `data-tone="loss"`; `Sparkline` with `[1, null, 3]` has two points, with `[5]` returns "No chart", and never emits `NaN` in the `points` attribute; `Section` with each of the four states, a hostile `id`, and `retry`.
- [ ] **Step 2: Run and see it fail.** Run: `python -m pytest tests/test_next_components.py -q`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement** the three components and their styles (tokens only; no background on `.glass`), add them to `index.html` and one example of each to the gallery.
- [ ] **Step 4: Run and see it pass.** Run: `python -m pytest tests/test_next_components.py tests/test_next_tokens.py -q`. Expected: pass.
- [ ] **Step 5: Commit.** `git commit -m "next: bar list, sparkline and section components"`

### Task 3: Overview

**Files:**
- Create: `trading_agent/ui/next/pages/overview-model.js`, `trading_agent/ui/next/pages/overview.js`, `trading_agent/ui/next/state/last-visit.js`, `tests/fixtures/next/overview-live.json`, `tests/fixtures/next/overview-saved.json`, `tests/fixtures/next/overview-unlinked.json`
- Modify: `trading_agent/ui/next/index.html`, `trading_agent/ui/next/styles/layout.css`, `tests/next_pages_harness.js`

**Interfaces:**
- Consumes: Task 1 services and `Loader`; Task 2 `Section`; stage 1 `MetricCard`, `ChartPanel`, `StatusBadge`, `AnalysisCard`, `Freshness`, `EmptyState`, `Format`; `IDEV.App.register(id, {render(el), leave()})`.
- Produces:
  - `IDEV.OverviewModel.build(raw: {state, holdings, equity, regime, freshness, integration, health, approvals}, now: number, lastVisit: object|null) -> model`, where each `raw` entry is a Loader result (`{ok, data}` or `{ok: false, …}`) and `model` is:
    - `headline: {state: "ready"|"empty"|"error", message?, value: {text}, change: {text, tone}, sentence: string, freshness: {state, asOf, why?}}`
    - `tiles: Array<{label, value, sub?, tone?}>` in this order: "Today", "Cash", "Holdings", "Practice account"
    - `chart: {state, points: Array<{t, v}>}`
    - `regime: {state, label, tone, score: string, reasons: string[], guidance: string, readings: Array<{label, text, tone}>}`
    - `status: Array<{label, text, tone}>` for the data-freshness pill, the integration check and the count of failing data sources
    - `needsYou: Array<{text, href}>` (open recommendations → `#research`; holdings down 10 percent or more → `#portfolio`; offers waiting → `#deals`; failing data sources → `#health`; a tripped friction gate → `#strategy`), empty when nothing needs the owner
    - `sinceLastVisit: {deals: number, recommendations: number, stops: number, since: string} | null`
    - `investors: {names: string[], line: string}`
    - `latest: Array<AnalysisCard input>` (at most three newest recommendations from `state`, each with the five separate things: call, confidence, filters, permission, order state)
  - `IDEV.LastVisit.read() -> object|null`, `IDEV.LastVisit.mark(counts: object, now: number) -> void`, using the same `localStorage` key and shape the current dashboard uses for "Since your last visit" (find it in `trading_agent/ui/index.html` or `common.js`), so both dashboards agree; any storage error or a malformed value reads as `null`.
  - The page registered as `overview`.

- [ ] **Step 1: Write the three fixtures** from the field lists in `api.md` and the real shapes in `trading_agent/ui.py` (`App.snapshot`, `App.my_portfolio`, `App.equity_history`), with invented symbols and round figures: `overview-live.json` (Groww read now, three holdings, one down 12 percent, one open recommendation, one waiting offer, one failing source), `overview-saved.json` (Groww could not be read: the saved snapshot with `source`, `saved_at`, `reason`, `age_trading_days: 2`), `overview-unlinked.json` (`linked: false`; `/api/approvals` rejected with status 403).
- [ ] **Step 2: Write the failing model checks** in `tests/next_pages_harness.js`:

```js
check("overview model: live read", () => {
  const m = OverviewModel.build(asResults(fx("overview-live")), NOW, null);
  assert.strictEqual(m.headline.state, "ready"); assert.strictEqual(m.headline.freshness.state, "fresh");
  assert.deepStrictEqual(m.tiles.map(t => t.label), ["Today", "Cash", "Holdings", "Practice account"]);
  assert.deepStrictEqual(m.needsYou.map(n => n.href), ["#research", "#portfolio", "#deals", "#health"]);
  assert.strictEqual(m.latest.length, 1); assert.ok("confidence" in m.latest[0] && "filters" in m.latest[0] && "permission" in m.latest[0] && "order" in m.latest[0]);
});
check("overview model: saved snapshot is stale and says so", () => {
  const m = OverviewModel.build(asResults(fx("overview-saved")), NOW, null);
  assert.strictEqual(m.headline.freshness.state, "stale"); assert.ok(/saved/i.test(m.headline.sentence) && /2 trading days/.test(m.headline.sentence));
});
check("overview model: not linked, and approvals refused", () => {
  const m = OverviewModel.build(asResults(fx("overview-unlinked")), NOW, null);
  assert.strictEqual(m.headline.state, "empty"); assert.ok(!JSON.stringify(m).includes("₹0")); assert.ok(m.needsYou.every(n => n.href !== "#deals"));
});
check("overview model: a failed part marks only its own section", () => {
  const raw = asResults(fx("overview-live")); raw.regime = {ok: false, status: 500, message: "x"};
  const m = OverviewModel.build(raw, NOW, null); assert.strictEqual(m.regime.state, "error"); assert.strictEqual(m.headline.state, "ready");
});
check("overview model: no figure is invented", () => {
  const raw = asResults(fx("overview-live")); delete raw.holdings.data.value; raw.holdings.data.pl = "12";
  const m = OverviewModel.build(raw, NOW, null); assert.strictEqual(m.headline.value.text, "Not available"); assert.strictEqual(m.tiles[0].value, "Not available");
});
```

Add checks that `sinceLastVisit` is `null` with no marker and counts only items newer than the marker, and that the model never contains the string "Paper trading only".
- [ ] **Step 3: Run and see it fail.** Run: `python -m pytest tests/test_next_pages.py -q`. Expected: FAIL.
- [ ] **Step 4: Implement `overview-model.js` and `last-visit.js`.** Holdings down 10 percent or more are those whose own `pl_pct` field is `<= -10`. The headline sentence quotes the regime's `summary`. Read the current page's code for which `state` fields hold recommendations, the practice account value, the investors followed and the friction gate.
- [ ] **Step 5: Write the failing page checks** (a fake element and fake services): the page renders one `Section` per model part with ids `ov-headline`, `ov-needs`, `ov-since`, `ov-chart`, `ov-regime`, `ov-status`, `ov-investors`, `ov-latest`; clicking a `data-retry` button reloads only that part; `leave()` cancels the loader and destroys the chart; a load that resolves after `leave()` draws nothing; "Mark all seen" calls `LastVisit.mark` and hides the section; the regime Refresh button calls `MarketService.regime({refresh: true})` once and is disabled while it runs.
- [ ] **Step 6: Implement `overview.js`** (layout: headline and tiles across the top, chart beside the regime panel, the rest below; one column under 1024 px) and register it. The page refreshes every 60 seconds while shown and visible, like the shell's own refresh.
- [ ] **Step 7: Run and see it pass.** Run: `python -m pytest tests/test_next_pages.py tests/test_next_shell.py -q`. Expected: pass.
- [ ] **Step 8: Commit.** `git commit -m "next: the Overview page (value, what needs you, regime, status, Claude's latest)"`

### Task 4: Portfolio — holdings, stops and the two refreshes

**Files:**
- Create: `trading_agent/ui/next/pages/portfolio-model.js`, `trading_agent/ui/next/pages/portfolio.js`, `tests/fixtures/next/portfolio-live.json`, `tests/fixtures/next/portfolio-saved.json`, `tests/fixtures/next/portfolio-error.json`
- Modify: `trading_agent/ui/next/index.html`, `trading_agent/ui/next/styles/tables.css`, `tests/next_pages_harness.js`

**Interfaces:**
- Consumes: Task 1 services and `Loader`; Task 2 `BarList`, `Sparkline`, `Section`; stage 1 `DataTable`, `MetricCard`, `StatusBadge`, `Freshness`, `Toast`, `Format`.
- Produces:
  - `IDEV.PortfolioModel.holdings(raw: {holdings, state, sectors}, now: number) -> {state: "ready"|"empty"|"error", message?, freshness, stats: Array<{label, value, tone?}>, unpricedLine: string|null, rows: Array<{symbol, name, shares, buy, price, today: {text, tone}, value, pl: {text, tone}, plValue: number|null, stop: {text, tone}, sector}>, stopSetting: {on: boolean|null, line: string}, cooldown: {until: string}|null, canRefreshFromGroww: boolean}`.
    - `stats`, in order: "Value", "Invested", "Profit or loss", "Cash".
    - `stop` per holding: "Protected" (profit tone), "No stop-loss" (warning tone) or "Not known" (no tone), read from the same `state` fields the current page's "Stop" column uses.
    - `canRefreshFromGroww` is false when the engine is halted (`state.halt` is an object), when `cooldown` is set, or when `state.page` is not `"live"`.
  - `IDEV.PortfolioModel.plBars(rows) -> BarList input` (diverging, by `plValue`, largest loss first).
  - The page registered as `portfolio`, with section ids `pf-holdings`, `pf-pl`.

- [ ] **Step 1: Write the fixtures** (invented): `portfolio-live.json` (five holdings; one with `price: null` listed in `unpriced`; one with no stop; `cash` and `cash_as_of`; `prices_as_of`), `portfolio-saved.json` (saved snapshot, `age_trading_days: 3`, `market_closed: true`), `portfolio-error.json` (`linked: true`, `error`, `blocked_until`).
- [ ] **Step 2: Write the failing model checks:**

```js
check("portfolio model: live", () => {
  const m = PortfolioModel.holdings(asResults(fx("portfolio-live")), NOW);
  assert.deepStrictEqual(m.stats.map(s => s.label), ["Value", "Invested", "Profit or loss", "Cash"]);
  assert.strictEqual(m.rows.length, 5); assert.strictEqual(m.unpricedLine, "1 holding has no price right now.");
  const np = m.rows.find(r => r.symbol === "SAMPLE-C"); assert.strictEqual(np.price, "Not available"); assert.strictEqual(np.value, "Not available"); assert.strictEqual(np.plValue, null);
  assert.deepStrictEqual([...new Set(m.rows.map(r => r.stop.text))].sort(), ["No stop-loss", "Protected"]);
  assert.ok(m.rows.every(r => /^[▲▼]|^Not available$|^0/.test(r.pl.text) || r.pl.tone === "flat"));
});
check("portfolio model: saved snapshot", () => { const m = PortfolioModel.holdings(asResults(fx("portfolio-saved")), NOW);
  assert.strictEqual(m.freshness.state, "stale"); assert.ok(/3 trading days/.test(m.freshness.why)); });
check("portfolio model: Groww error", () => { const m = PortfolioModel.holdings(asResults(fx("portfolio-error")), NOW);
  assert.strictEqual(m.state, "error"); assert.strictEqual(m.rows.length, 0); assert.ok(m.cooldown && m.canRefreshFromGroww === false); });
check("portfolio model: halted engine cannot refresh from Groww", () => { const raw = asResults(fx("portfolio-live")); raw.state.data.halt = {at: "x", by: "y"};
  assert.strictEqual(PortfolioModel.holdings(raw, NOW).canRefreshFromGroww, false); });
```

- [ ] **Step 3: Run and see it fail,** then implement `portfolio-model.js`.
- [ ] **Step 4: Write the failing page checks:** the holdings table has the columns Symbol, Name, 30 days, Shares, Buy price, Price, Today, Value, Profit or loss, Stop at Groww, with numeric columns sorting numerically and missing values last; each row's sparkline is filled from `PortfolioService.candles(symbol)` after the table is drawn, at most four requests at a time, and a failed one shows "No chart"; "Refresh" calls `holdings({refresh: true})`; "Refresh from Groww" is a `<button>` that is disabled with a reason line when `canRefreshFromGroww` is false, calls `refreshFromGroww()` once, is disabled while in flight, shows the server's message in a loss toast on failure (409 during a cool-down, 403 on a practice page) and redraws from the answer on success; the stop-losses setting is one read-only line ending "Change this in Settings on the current dashboard."; `leave()` cancels everything in flight.
- [ ] **Step 5: Implement `portfolio.js`** for the holdings and profit-or-loss sections, register it, and run: `python -m pytest tests/test_next_pages.py -q`. Expected: pass.
- [ ] **Step 6: Commit.** `git commit -m "next: the Portfolio page (holdings, stops at Groww, profit or loss by holding, the two refreshes)"`

### Task 5: Portfolio — allocation, news, returns and report import

**Files:**
- Modify: `trading_agent/ui/next/pages/portfolio-model.js`, `trading_agent/ui/next/pages/portfolio.js`, `tests/next_pages_harness.js`
- Create: `tests/fixtures/next/portfolio-analysis.json`, `tests/fixtures/next/portfolio-reports.json`

**Interfaces:**
- Consumes: Task 4's page and model; Task 2 `BarList`, `Section`; stage 1 `DataTable`, `MetricCard`, `ConfirmationDialog`, `Toast`.
- Produces:
  - `IDEV.PortfolioModel.analysis(raw: {analysis}, basis: "current"|"invested") -> {state, message?, asOf, asset: BarList input, cap: BarList input, sector: BarList input}` (shares of the whole are the engine's own percentages for the chosen basis; at most six named sectors and "Others", as the engine returns them).
  - `IDEV.PortfolioModel.news(raw: {news}) -> {state, message?, items: Array<{symbol, title, tag, source, time, href: string|null}>, note}`; `href` is kept only for `https:` or `http:` links, else `null`.
  - `IDEV.PortfolioModel.reports(raw: {reports}) -> {returns: {state, rows}, dividends: {state, total, rows}, realised: {state, stats, charges}, skipped: string[]}`.
  - `IDEV.PortfolioModel.importCheck(file: {name: string, size: number}) -> string|null`: `null` when the name ends in `.pdf` or `.xlsx` (any case) and the size is between 1 byte and 10 MB; otherwise one of "Choose a Groww report: a PDF or an Excel file.", "That file is empty.", "That file is too large (10 MB at most).".
  - Section ids added to the page: `pf-allocation`, `pf-news`, `pf-returns`, `pf-dividends`, `pf-realised`, `pf-import`.

- [ ] **Step 1: Write the two fixtures** from `App.portfolio_analysis`, `portfolio_analysis.analyse`, `App.portfolio_news` and `App.groww_reports` in the engine code (invented values), including `available: false` with a `message`, an empty `items` with a `note`, and a `skipped` list.
- [ ] **Step 2: Write the failing checks:** `analysis` for both bases, and `available: false` gives `state: "empty"` with the engine's message; news items with `javascript:` and `//evil.example` links get `href: null`, and a 429 gives `state: "error"` with "Too many requests. Try again in a minute."; `reports` with no imports gives three empty states that each say which report to import; `importCheck` for `"d.PDF"`, `"p.xlsx"`, `"x.exe"`, size 0 and size 10 MB + 1; the page's Current or Invested toggle redraws without a new request; choosing a file that fails `importCheck` shows its sentence and sends nothing; a good file is read as base64, sent once with `importReport(name, base64)`, the button is disabled while in flight, success shows a toast built from the engine's answer and reloads `reports`, failure shows the server's message; news links open in a new tab with `rel="noopener noreferrer"`.
- [ ] **Step 3: Run and see it fail,** implement, and run: `python -m pytest tests/test_next_pages.py -q`. Expected: pass.
- [ ] **Step 4: Commit.** `git commit -m "next: Portfolio allocation, news on holdings, returns, dividends, realised profit and report import"`

### Task 6: The browser check, screenshots and the owner's look

**Files:**
- Modify: `tools/next_check.js`, `docs/design/rebuild/stage1/README.md` (one line pointing to stage 5's folder)
- Create: `docs/design/rebuild/stage5/README.md`, `tests/fixtures/next/README.md`

**Interfaces:**
- Consumes: the fixtures of Tasks 3 to 5 and the pages.
- Produces: `node tools/next_check.js [--shots] [--stage5]`; with `--stage5` it serves the fixtures to the page through `page.route` for the GET routes the two pages call (so the pages are full of invented figures), runs every existing check on `#overview` and `#portfolio` at 1440, 1024 and 768 px in three data states (live, saved snapshot, not linked), and with `--shots` writes `docs/design/rebuild/stage5/<page>-<state>-<width>.jpg` (18 files, JPEG quality 70).

- [ ] **Step 1: Extend the check.** The fixture mode must fail the run on: any request to a route that has no fixture (so a page cannot silently call something new); any non-GET request; a section left in "Loading…" after 5 seconds; the strings "NaN", "undefined", "null" or "Paper trading only" in the page text; a table wider than its box without the scroll cue; the page scrolling sideways. The Portfolio check also tabs to "Refresh from Groww" and "Import" and asserts both are reachable and have a visible outline, without pressing them.
- [ ] **Step 2: Run it.** Run: `node tools/next_check.js --stage5` then `node tools/next_check.js --stage5 --shots`. Expected: exit code 0 and 18 screenshots; the plain `node tools/next_check.js` run still passes and writes nothing.
- [ ] **Step 3: Run everything.** Run: `python -m ruff check . && python -m mypy && python -m pytest -q -n auto`. Expected: all pass.
- [ ] **Step 4: Commit.** `git commit -m "next: browser check and screenshots for Overview and Portfolio"`
- [ ] **Step 5: Show the owner** `overview-live-1440.jpg` and `portfolio-live-1440.jpg` and ask whether the two pages show what they expect before stage 6 starts.

## Calls made in this plan (the owner can overrule each)

- The two pages show the Live dashboard's figures. The Live and Practice switch, and the practice account's own page, come in stage 6 with Deals and orders.
- The stop-losses setting is shown but not changed here. Changing it saves the settings file, which is guarded by the typed word REAL when the agent trades real money by itself; that belongs with the rest of Settings in stage 9.
- Allocation is drawn as labelled bars, not a donut: every share is readable as text and the bars need no colour key.
- "Copy into practice account" stays with the practice portfolio in stage 6, as the design's list says.
