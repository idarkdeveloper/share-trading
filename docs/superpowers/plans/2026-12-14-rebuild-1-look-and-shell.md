# Rebuild Stage 1: The Look and the Laptop Shell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The new visual language as tested tokens, the full component set, and an empty eight-destination laptop shell served at `/next` beside the old dashboard.

**Architecture:** Plain CSS and JavaScript under `trading_agent/ui/next/`, served by the existing `ui.py` through one new allow-listed static route. Each component is one file that exports pure functions returning HTML strings (testable in Node, the pattern `palette.js` uses) plus a small `mount` that touches the DOM. Tokens live in one CSS file and a pytest computes contrast from it.

**Tech Stack:** CSS custom properties, ES2020 JavaScript with no build step and no framework, Node for harness tests run from pytest, the vendored Lightweight Charts already in `trading_agent/ui/vendor/`, Inter from `trading_agent/ui/fonts/`.

**Spec:** `docs/superpowers/specs/2026-12-14-idev25-rebuild-design.md` (sections "The look", "The laptop dashboard", "Build order" stage 1). Mockup: `docs/design/rebuild/laptop-overview.jpg`.

## Global Constraints

- The old dashboard at `/`, `/demo`, `/replay` and `/screener` is not changed and keeps passing its tests.
- Historical note: these are the stage 1 glass values. Changed by the owner on 2026-12-15 (was: glass panels on midnight blue); the laptop's values are now those in the spec's "The look" (flat dark teal), and the tasks below are left as written.
- Token values, exactly (as of stage 1): ground `#0C1322`; lights blue `rgba(59,130,246,0.40)`, teal `rgba(73,214,160,0.26)`, indigo `rgba(99,102,241,0.34)`; glass `rgba(40,62,104,0.45)`; dense glass `rgba(13,21,38,0.80)`; edge `rgba(190,212,245,0.26)`; blur `18px`; solid fallback `#182438`; text `#EDF3FB`; muted `#B4C2D6`; action `#2563EB`; profit `#5FE0AC`; loss `#FF9A9A`; warning `#F8C257`; card radius `18px`.
- Type: Inter, `font-variant-numeric: tabular-nums` on every number. Page title 24 px, key figures 26 px, body 14 px, labels 12 px.
- Text contrast is at least 4.5 to 1 on glass and on the bare ground at the brightest point of each light.
- At most one blurred layer over another. No glass on table rows. No animated background.
- Every gain or loss carries a sign or arrow; every status carries its word.
- No network requests except to this server. No secrets in browser storage.
- Controls are real `<button>`, `<a href>`, `<input>` with `<label>`; every one is reachable by keyboard with a visible focus ring; touch targets are at least 44 px.
- The eight destinations, in order: Overview, Portfolio, Deals and orders, AI research, Strategy lab, Replay, Screener, System health. Their hash ids: `overview`, `portfolio`, `deals`, `research`, `strategy`, `replay`, `screener`, `health`.
- Every JavaScript file is an IIFE that sets `window.IDEV.<Name>` in a browser and `module.exports` in Node.
- `ruff`, `mypy` and the full `pytest` suite stay green. Node tests skip when `node` is absent, as the existing ones do.

## Review Focus

1. Text from the engine containing `<`, `&` or quotes (a company name, a headline) must be escaped by every component. Task 3 pins it for each render function.
2. A missing number (`null`, `undefined`, `NaN`) must show as "Not available", never as `0`, `NaN` or an empty cell. Task 3 and Task 4.
3. A browser without `backdrop-filter`, or with "reduce transparency" set, must get solid panels, not unreadable see-through ones. Task 1.
4. An unknown or empty hash (`#`, `#nope`, `#settings`) must land on Overview, not a blank page. Task 2.
5. A table wider than the window must scroll inside its own box; the page must never scroll sideways at 1440, 1024 or 768 px. Task 6.

---

### Task 1: Tokens and the contrast test

**Files:**
- Create: `trading_agent/ui/next/styles/tokens.css`
- Create: `tests/test_next_tokens.py`

**Interfaces:**
- Produces: CSS custom properties `--ground`, `--light-blue`, `--light-teal`, `--light-indigo`, `--glass`, `--glass-dense`, `--edge`, `--blur`, `--solid`, `--text`, `--muted`, `--action`, `--on-action`, `--profit`, `--loss`, `--warning`, `--radius`, `--font`. Classes `.glass`, `.glass-dense`. Attribute `data-effects="reduced"` on `<html>` switches both classes to `--solid`.

- [ ] **Step 1: Write the failing tests**

```python
import re
from pathlib import Path

CSS = Path(__file__).resolve().parent.parent / "trading_agent/ui/next/styles/tokens.css"

def _tokens() -> dict[str, str]:
    root = re.search(r":root\s*\{(.*?)\}", CSS.read_text(encoding="utf-8"), flags=re.S).group(1)
    return {k: v.strip() for k, v in re.findall(r"(--[a-z-]+)\s*:\s*([^;]+);", root)}

def _rgba(v: str) -> tuple[float, float, float, float]:
    if v.startswith("#"):
        return (*[int(v[i:i + 2], 16) for i in (1, 3, 5)], 1.0)
    r, g, b, *a = [float(x) for x in re.findall(r"[\d.]+", v)]
    return r, g, b, (a[0] if a else 1.0)

def _over(top, bottom):
    a = top[3]
    return tuple(top[i] * a + bottom[i] * (1 - a) for i in range(3)) + (1.0,)

def _lum(c):
    f = lambda v: v / 255 / 12.92 if v / 255 <= 0.03928 else ((v / 255 + 0.055) / 1.055) ** 2.4
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])

def _contrast(a, b):
    hi, lo = sorted((_lum(a), _lum(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)

def test_token_values_match_the_design():
    t = _tokens()
    assert t["--ground"].upper() == "#0C1322" and t["--action"].upper() == "#2563EB"
    assert t["--glass"].replace(" ", "") == "rgba(40,62,104,0.45)"
    assert t["--glass-dense"].replace(" ", "") == "rgba(13,21,38,0.80)"
    assert t["--loss"].upper() == "#FF9A9A" and t["--blur"] == "18px" and t["--radius"] == "18px"

def test_text_is_readable_on_glass_and_on_the_bare_ground_at_every_light():
    t = _tokens()
    ground = _rgba(t["--ground"])
    for light in ("--light-blue", "--light-teal", "--light-indigo"):
        bare = _over(_rgba(t[light]), ground)
        for surface in (bare, _over(_rgba(t["--glass"]), bare), _over(_rgba(t["--glass-dense"]), bare)):
            for ink in ("--text", "--muted", "--profit", "--loss", "--warning"):
                assert _contrast(_rgba(t[ink]), surface) >= 4.5, (light, ink)

def test_action_and_solid_fallback_are_readable():
    t = _tokens()
    assert _contrast(_rgba(t["--on-action"]), _rgba(t["--action"])) >= 4.5
    for ink in ("--text", "--muted", "--profit", "--loss", "--warning"):
        assert _contrast(_rgba(t[ink]), _rgba(t["--solid"])) >= 4.5

def test_glass_falls_back_to_solid():
    css = CSS.read_text(encoding="utf-8")
    assert '[data-effects="reduced"]' in css
    assert "@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))" in css
    assert "prefers-reduced-transparency" in css
```

- [ ] **Step 2: Run them and see them fail**

Run: `python -m pytest tests/test_next_tokens.py -q`
Expected: FAIL, file not found.

- [ ] **Step 3: Write `tokens.css`**

`:root` with the properties above and the exact values from Global Constraints (`--on-action: #FFFFFF`). `body` background is `--ground` under three `radial-gradient` layers using the light tokens (blue at 12% 6%, teal at 95% 48%, indigo at 20% 100%, each fading to transparent by about 45%), `background-attachment: fixed`. `.glass` and `.glass-dense` set background, 1 px `--edge` border, `--radius`, and `backdrop-filter: blur(var(--blur))` with the `-webkit-` form. The three fallbacks (the attribute, the `@supports not` block, the `prefers-reduced-transparency: reduce` media query) set both classes to `background: var(--solid)` and remove the blur. `@font-face` for Inter points at `/fonts/inter-latin.woff2` and `/fonts/inter-latin-ext.woff2`.

- [ ] **Step 4: Run the tests and see them pass**

Run: `python -m pytest tests/test_next_tokens.py -q`
Expected: 4 passed.

- [ ] **Step 5: Commit**

```bash
git add trading_agent/ui/next/styles/tokens.css tests/test_next_tokens.py
git commit -m "next: the look as tokens, with a test that keeps text readable on glass"
```

### Task 2: Serve `/next` and the shell with its router

**Files:**
- Create: `trading_agent/ui/next/index.html`, `trading_agent/ui/next/styles/layout.css`, `trading_agent/ui/next/app.js`
- Modify: `trading_agent/ui.py` (the GET handler near the `/replay` and `/screener` branches; a new module-level `NEXT_DIR` and `next_file(path: str) -> tuple[Path, str] | None`)
- Modify: `pyproject.toml` (package data, if `ui/*` files are listed there) 
- Create: `tests/test_next_shell.py`, `tests/next_shell_harness.js`

**Interfaces:**
- Produces (Python): `ui.next_file(path: str) -> tuple[Path, str] | None`: for `/next` or `/next/` the index page; for `/next/static/<rel>` a file under `trading_agent/ui/next/` whose suffix is `.css`, `.js` or `.html`; `None` for anything else, any path with `..`, a backslash, a NUL or a leading dot segment. The second item is the content type.
- Produces (JS, `window.IDEV.App`): `DESTINATIONS: Array<{id: string, label: string}>` (the eight, in order); `route(hash: string) -> string` (a destination id, `"overview"` for anything unknown); `navHtml(active: string, counts: Record<string, number>) -> string`; `register(id: string, page: {title: string, render(el: HTMLElement): void})`; `start(): void`.

- [ ] **Step 1: Write the failing Python tests**

```python
from trading_agent import ui

def test_next_file_serves_only_the_next_folder():
    assert ui.next_file("/next")[1].startswith("text/html")
    assert ui.next_file("/next/")[0].name == "index.html"
    assert ui.next_file("/next/static/styles/tokens.css")[1].startswith("text/css")
    assert ui.next_file("/next/static/app.js")[1].startswith("text/javascript")
    for bad in ("/next/static/../ui.py", "/next/static/..%2f..%2fconfig.py", "/next/static/.env",
                "/next/static/styles\\tokens.css", "/next/static/nope.css", "/next/static/app.py",
                "/next/static/styles/", "/nextish"):
        assert ui.next_file(bad) is None, bad

def test_the_shell_page_names_all_eight_destinations(two_pages):
    status, body = two_pages.get("/next")          # the fixture used by tests/test_live_approval_api.py
    assert status == 200 and 'data-shell="idev25"' in body
    for script in ("app.js", "styles/tokens.css", "styles/layout.css"):
        assert f"/next/static/{script}" in body

def test_the_old_pages_are_untouched(two_pages):
    assert two_pages.get("/")[0] == 200 and two_pages.get("/demo")[0] == 200
```

If `two_pages` does not expose `.get(path) -> (status, text)`, add that helper to its fixture in `tests/conftest.py` and say so in the commit.

- [ ] **Step 2: Write the failing Node harness, `tests/next_shell_harness.js`**

It follows `tests/palette_harness.js` (a `check(name, fn)` helper, prints `{"n": …, "failures": […]}`):

```js
const A = require(path.join(__dirname, "..", "trading_agent", "ui", "next", "app.js"));
check("eight destinations in order", () => assert.deepStrictEqual(A.DESTINATIONS.map(d => d.id),
  ["overview", "portfolio", "deals", "research", "strategy", "replay", "screener", "health"]));
check("route", () => {
  assert.strictEqual(A.route("#deals"), "deals");
  for (const bad of ["", "#", "#nope", "#settings", "#deals/x", "#<script>", null, undefined]) assert.strictEqual(A.route(bad), "overview", String(bad));
});
check("nav marks the active item and shows counts", () => {
  const h = A.navHtml("deals", {deals: 1, research: 3});
  assert.strictEqual((h.match(/aria-current="page"/g) || []).length, 1);
  assert.ok(/href="#deals"[^>]*aria-current="page"/.test(h));
  assert.ok(h.includes(">1<") && h.includes(">3<"));
  assert.strictEqual((h.match(/<a /g) || []).length, 8);
});
```

Add to `tests/test_next_shell.py` a test that runs it the way `tests/test_palette.py` runs its harness and asserts `failures == []` and `n >= 3`.

- [ ] **Step 3: Run both and see them fail**

Run: `python -m pytest tests/test_next_shell.py -q`
Expected: FAIL, `next_file` and `app.js` do not exist.

- [ ] **Step 4: Implement**

`ui.next_file` as specified; call it in the GET handler before the 404, after the existing Host check, sending the file with `Cache-Control: no-cache`. `index.html`: `<body data-shell="idev25">` with a `<nav id="nav" class="glass">`, a `<header>` holding `<h1 id="title">`, `<span id="mode">`, `<span id="asof">`, a search `<button id="search">` labelled "Search a share, investor or page · Ctrl K" and `<button id="stop">Stop</button>`, an empty `<div id="banner">`, and `<main id="page">`. `layout.css`: the sidebar and main as a wrapping flex row (sidebar `flex: 1 1 220px; max-width: 260px`, main `flex: 999 1 560px; min-width: 0`), so below about 800 px the sidebar stacks above. `app.js`: the interface above; `start()` renders the nav, listens for `hashchange`, sets `document.title` to `"<label> · idev25"`, and renders the registered page or an "Not built yet" empty state for a destination with none.

- [ ] **Step 5: Run the tests and see them pass**

Run: `python -m pytest tests/test_next_shell.py -q`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add trading_agent/ui/next trading_agent/ui.py tests/test_next_shell.py tests/next_shell_harness.js tests/conftest.py pyproject.toml
git commit -m "next: the laptop shell with eight destinations, served at /next beside the old dashboard"
```

### Task 3: Display components

**Files:**
- Create: `trading_agent/ui/next/components/format.js`, `status-badge.js`, `freshness.js`, `metric-card.js`, `mode-banner.js`, `empty-state.js`, `analysis-card.js`, `risk-panel.js`
- Create: `trading_agent/ui/next/styles/components.css`
- Create: `tests/next_components_harness.js`, `tests/test_next_components.py`

**Interfaces:**
- Produces (`IDEV.Format`): `esc(v: any) -> string` (HTML-escapes `& < > " '`); `inr(v: number|null) -> string` (Indian grouping, `₹12,48,300`; `"Not available"` for null, undefined, NaN, non-finite); `signed(v: number|null, kind: "inr"|"pct") -> {text: string, tone: "profit"|"loss"|"flat"|"none"}` (`▲ +₹8,420`, `▼ −₹1,150`, `0` is flat with no arrow, missing is `{text: "Not available", tone: "none"}`); `ist(iso: string|null) -> string` (`13:42 IST`, or `12 Dec, 15:35 IST` when not today, `"time not known"` for missing or unparsable).
- Produces: `IDEV.StatusBadge.html(kind: string, text: string) -> string` where kind is one of `ok`, `warn`, `bad`, `info`, `muted`; unknown kinds render as `muted`.
- Produces: `IDEV.Freshness.html({state: "fresh"|"stale"|"unavailable"|"unknown", asOf?: string, why?: string}) -> string`. Exact words: `Fresh · as of <time>`; `Stale · from <time> · <why>`; `Unavailable · <why>`; `Time not verified`.
- Produces: `IDEV.MetricCard.html({label, value, sub?, tone?, freshness?}) -> string`.
- Produces: `IDEV.ModeBanner.html({badge: "recommend"|"recommend-live"|"practice"|"dry"|"approve"|"auto"|"stopped", text: string}) -> string`; `auto` and `stopped` use the loss tone, the others the warning tone; the text is shown as given.
- Produces: `IDEV.EmptyState.html({title, body, action?: {label, href}}) -> string`.
- Produces: `IDEV.AnalysisCard.html({symbol, call, confidence?, reason, filters: {ok: boolean, text: string}, permission: string, order: string, asOf?}) -> string`: five labelled rows in this order: `Claude's call`, `Confidence`, `Buy filters`, `Permission`, `Order`. With no `confidence`, the row reads `Not supplied`.
- Produces: `IDEV.RiskPanel.html({rows: Array<{label, value, state: "passed"|"failed"|"incomplete"|"not-evaluated"|"rejected"}>}) -> string`. Exact state words: `Passed`, `Failed`, `Incomplete`, `Not evaluated`, `Rejected`. Only `passed` uses the profit tone.

- [ ] **Step 1: Write the failing harness, `tests/next_components_harness.js`**

```js
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next", "components");
const F = require(path.join(dir, "format.js")), Fresh = require(path.join(dir, "freshness.js"));
const Card = require(path.join(dir, "metric-card.js")), Mode = require(path.join(dir, "mode-banner.js"));
const Ana = require(path.join(dir, "analysis-card.js")), Risk = require(path.join(dir, "risk-panel.js"));
const Badge = require(path.join(dir, "status-badge.js")), Empty = require(path.join(dir, "empty-state.js"));
const EVIL = `<img src=x onerror=1>&"'`;

check("inr", () => {
  assert.strictEqual(F.inr(1248300), "₹12,48,300");
  assert.strictEqual(F.inr(421.1), "₹421.10");
  assert.strictEqual(F.inr(0), "₹0");
  for (const v of [null, undefined, NaN, Infinity, "abc"]) assert.strictEqual(F.inr(v), "Not available");
});
check("signed", () => {
  assert.deepStrictEqual(F.signed(8420, "inr"), {text: "▲ +₹8,420", tone: "profit"});
  assert.deepStrictEqual(F.signed(-1150, "inr"), {text: "▼ −₹1,150", tone: "loss"});
  assert.deepStrictEqual(F.signed(0.0068, "pct"), {text: "▲ +0.68%", tone: "profit"});
  assert.strictEqual(F.signed(0, "inr").tone, "flat");
  assert.deepStrictEqual(F.signed(null, "inr"), {text: "Not available", tone: "none"});
});
check("ist", () => {
  assert.strictEqual(F.ist(null), "time not known");
  assert.strictEqual(F.ist("garbage"), "time not known");
  assert.ok(/IST$/.test(F.ist("2026-12-14T13:42:00+05:30")));
});
check("freshness words", () => {
  assert.ok(Fresh.html({state: "fresh", asOf: "2026-12-14T13:42:00+05:30"}).includes("Fresh · as of"));
  assert.ok(Fresh.html({state: "stale", asOf: "2026-12-14T09:00:00+05:30", why: "stopped"}).includes("· stopped"));
  assert.ok(Fresh.html({state: "unavailable", why: "NSE did not answer"}).includes("Unavailable · NSE did not answer"));
  assert.ok(Fresh.html({state: "unknown"}).includes("Time not verified"));
  assert.ok(Fresh.html({state: "bogus"}).includes("Time not verified"));
});
check("everything escapes engine text", () => {
  const outs = [Badge.html("ok", EVIL), Fresh.html({state: "stale", why: EVIL}), Card.html({label: EVIL, value: EVIL, sub: EVIL}),
    Mode.html({badge: "approve", text: EVIL}), Empty.html({title: EVIL, body: EVIL, action: {label: EVIL, href: "#x"}}),
    Ana.html({symbol: EVIL, call: EVIL, reason: EVIL, filters: {ok: true, text: EVIL}, permission: EVIL, order: EVIL}),
    Risk.html({rows: [{label: EVIL, value: EVIL, state: "passed"}]})];
  for (const o of outs) { assert.ok(!o.includes("<img"), o); assert.ok(o.includes("&lt;img")); }
});
check("an action link cannot be a script", () => assert.ok(!Empty.html({title: "t", body: "b", action: {label: "x", href: "javascript:alert(1)"}}).includes("javascript:")));
check("analysis card keeps the five ideas apart", () => {
  const h = Ana.html({symbol: "ITC", call: "BUY", reason: "r", filters: {ok: true, text: "Passed"}, permission: "Needs your approval", order: "Offered, not placed"});
  const order = ["Claude's call", "Confidence", "Buy filters", "Permission", "Order"].map(l => h.indexOf(l));
  assert.ok(order.every((v, i) => v > -1 && (i === 0 || v > order[i - 1])));
  assert.ok(h.includes("Not supplied"));
});
check("a failed check is never the profit tone", () => {
  const h = Risk.html({rows: [{label: "Leakage", value: "x", state: "failed"}, {label: "Holdout", value: "", state: "not-evaluated"}]});
  assert.ok(h.includes("Failed") && h.includes("Not evaluated") && !h.includes('data-tone="profit"'));
});
check("mode tones", () => {
  assert.ok(Mode.html({badge: "auto", text: "t"}).includes('data-tone="loss"'));
  assert.ok(Mode.html({badge: "stopped", text: "t"}).includes('data-tone="loss"'));
  assert.ok(Mode.html({badge: "approve", text: "t"}).includes('data-tone="warning"'));
});
```

`tests/test_next_components.py` runs it and asserts `failures == []` and `n >= 9`.

- [ ] **Step 2: Run it and see it fail**

Run: `python -m pytest tests/test_next_components.py -q`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement the eight files and `components.css`**

Each `html` function builds its string with `Format.esc` on every value that came from a caller. Tone is carried as `data-tone="profit|loss|warning|flat|none"` and styled in `components.css` from the tokens; state words are always present as text. `EmptyState` accepts only an `href` that starts with `#` or `/`.

- [ ] **Step 4: Run the tests and see them pass**

Run: `python -m pytest tests/test_next_components.py -q`
Expected: pass.

- [ ] **Step 5: Commit**

```bash
git add trading_agent/ui/next/components trading_agent/ui/next/styles/components.css tests/next_components_harness.js tests/test_next_components.py
git commit -m "next: display components (figures, freshness, mode, analysis, risk) that escape and never invent a number"
```

### Task 4: DataTable and FilterBar

**Files:**
- Create: `trading_agent/ui/next/components/data-table.js`, `filter-bar.js`, `trading_agent/ui/next/styles/tables.css`
- Modify: `tests/next_components_harness.js`

**Interfaces:**
- Consumes: `IDEV.Format`.
- Produces: `IDEV.DataTable.sortRows(rows: object[], key: string, dir: "asc"|"desc", type: "text"|"number"|"date") -> object[]` (a new array; missing values always last, in both directions; stable); `filterRows(rows, filters: Record<string, string>) -> object[]` (case-insensitive contains on the named fields; an empty filter value is ignored); `html({columns: Array<{key, label, type, align?, format?: (v, row) => string}>, rows, sort?: {key, dir}, caption: string, empty: string}) -> string` (a `<div class="table-box">` with `overflow-x: auto` holding a `<table>` with a `<caption>`, `<th scope="col">` with `aria-sort` on the sorted column and a `<button>` inside each sortable header; with no rows it renders the `empty` text in one full-width cell); `mount(el, options) -> {update(rows)}`.
- Produces: `IDEV.FilterBar.html({fields: Array<{key, label, kind: "text"|"select", options?: string[]}>, values: Record<string, string>}) -> string` (each control has a `<label for>`), `mount(el, options, onChange: (values) => void)`.

- [ ] **Step 1: Add the failing checks to the harness**

```js
const T = require(path.join(dir, "data-table.js"));
const rows = [{s: "ITC", q: 420000, d: "2026-12-14"}, {s: "infy", q: null, d: "2026-12-12"}, {s: "Tata", q: 90000, d: null}];
check("sort numbers with missing last both ways", () => {
  assert.deepStrictEqual(T.sortRows(rows, "q", "asc", "number").map(r => r.s), ["Tata", "ITC", "infy"]);
  assert.deepStrictEqual(T.sortRows(rows, "q", "desc", "number").map(r => r.s), ["ITC", "Tata", "infy"]);
  assert.deepStrictEqual(T.sortRows(rows, "s", "asc", "text").map(r => r.s), ["infy", "ITC", "Tata"]);
  assert.deepStrictEqual(T.sortRows(rows, "d", "desc", "date").map(r => r.s), ["ITC", "infy", "Tata"]);
  assert.strictEqual(rows[0].s, "ITC");                      // the input is not reordered
});
check("filter", () => {
  assert.deepStrictEqual(T.filterRows(rows, {s: "t"}).map(r => r.s), ["ITC", "Tata"]);
  assert.strictEqual(T.filterRows(rows, {s: ""}).length, 3);
  assert.strictEqual(T.filterRows(rows, {nope: "x"}).length, 0);
});
check("table markup", () => {
  const h = T.html({columns: [{key: "s", label: "Share", type: "text"}, {key: "q", label: "Quantity", type: "number", align: "right"}], rows, sort: {key: "q", dir: "desc"}, caption: "Deals", empty: "No deals"});
  assert.ok(h.includes('class="table-box"') && h.includes("<caption>Deals</caption>") && h.includes('aria-sort="descending"'));
  assert.ok(h.includes("Not available"));                    // the null quantity
  assert.ok(T.html({columns: [{key: "s", label: "S", type: "text"}], rows: [], caption: "c", empty: "No deals yet"}).includes("No deals yet"));
  assert.ok(!T.html({columns: [{key: "s", label: "S", type: "text"}], rows: [{s: EVIL}], caption: "c", empty: "e"}).includes("<img"));
});
```

- [ ] **Step 2: Run and see it fail**

Run: `python -m pytest tests/test_next_components.py -q`
Expected: FAIL, `data-table.js` not found.

- [ ] **Step 3: Implement both components and `tables.css`**

Number cells use `Format.inr` only when the column's `format` says so; otherwise a number is printed with Indian grouping and a missing value as "Not available". `tables.css`: sticky header inside `.table-box`, row dividers from `--edge`, no glass on rows.

- [ ] **Step 4: Run and see it pass**

Run: `python -m pytest tests/test_next_components.py -q`
Expected: pass.

- [ ] **Step 5: Commit**

```bash
git add trading_agent/ui/next/components/data-table.js trading_agent/ui/next/components/filter-bar.js trading_agent/ui/next/styles/tables.css tests/next_components_harness.js
git commit -m "next: the data table and filter bar"
```

### Task 5: Dialog, drawer, toast and chart panel

**Files:**
- Create: `trading_agent/ui/next/components/confirmation-dialog.js`, `detail-drawer.js`, `toast.js`, `chart-panel.js`, `trading_agent/ui/next/styles/charts.css`
- Modify: `tests/next_components_harness.js`

**Interfaces:**
- Produces: `IDEV.ConfirmationDialog.model({title, body, confirmLabel, typed?: string}) -> {canConfirm(input: string) -> boolean}` (with `typed`, only the exact word enables confirm; without it, always true) and `open(options) -> Promise<boolean>` (a native `<dialog>` with dense glass; focus starts on Cancel; Escape resolves false).
- Produces: `IDEV.DetailDrawer.open({title, html}) -> {close()}` (a right-side dense-glass panel, focus trapped, Escape closes, focus returns to the opener).
- Produces: `IDEV.Toast.show(text: string, tone?: "info"|"profit"|"loss")` (an `aria-live="polite"` region; text set with `textContent`).
- Produces: `IDEV.ChartPanel.series(points: Array<{t: string, v: number|null}>) -> Array<{time: number, value: number}>` (drops missing or non-finite values, sorts by time, removes duplicate times keeping the last); `describe(points) -> string` (a sentence for screen readers: first and last value, direction; `"No data to chart"` when empty); `mount(el, {title, points, ranges: string[], range: string, onRange})` using `LightweightCharts` from `/static/lightweight-charts.js`.

- [ ] **Step 1: Add the failing checks**

```js
const D = require(path.join(dir, "confirmation-dialog.js")), C = require(path.join(dir, "chart-panel.js"));
check("typed word gates confirm", () => {
  const m = D.model({title: "Stop", body: "b", confirmLabel: "Stop all trading", typed: "HALT"});
  assert.strictEqual(m.canConfirm("HALT"), true);
  for (const v of ["", "halt", "HALT ", " HALT", "HALTT", null]) assert.strictEqual(m.canConfirm(v), false, String(v));
  assert.strictEqual(D.model({title: "t", body: "b", confirmLabel: "OK"}).canConfirm(""), true);
});
check("chart series drops bad points and orders by time", () => {
  const s = C.series([{t: "2026-12-12", v: 2}, {t: "2026-12-10", v: 1}, {t: "2026-12-11", v: null}, {t: "2026-12-12", v: 3}, {t: "bad", v: 4}, {t: "2026-12-13", v: NaN}]);
  assert.deepStrictEqual(s.map(p => p.value), [1, 3]);
  assert.ok(s[0].time < s[1].time);
  assert.strictEqual(C.describe([]), "No data to chart");
  assert.ok(/ris/i.test(C.describe([{t: "2026-12-10", v: 1}, {t: "2026-12-12", v: 3}])));
});
```

- [ ] **Step 2: Run and see it fail**

Run: `python -m pytest tests/test_next_components.py -q`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement the four components and `charts.css`**

The chart uses the profit colour for a rising series and the loss colour for a falling one, a faint grid from `--edge`, and sets `role="img"` with `aria-label` from `describe`.

- [ ] **Step 4: Run and see it pass**

Run: `python -m pytest tests/test_next_components.py -q`
Expected: pass.

- [ ] **Step 5: Commit**

```bash
git add trading_agent/ui/next/components trading_agent/ui/next/styles/charts.css tests/next_components_harness.js
git commit -m "next: dialog, drawer, toast and chart panel"
```

### Task 6: Shell wired to the engine's state, and the browser check

**Files:**
- Create: `trading_agent/ui/next/services/api-client.js`, `trading_agent/ui/next/pages/gallery.js`, `tools/next_check.js`
- Modify: `trading_agent/ui/next/index.html`, `trading_agent/ui/next/app.js`
- Modify: `tests/next_shell_harness.js`

**Interfaces:**
- Consumes: the route list in `docs/design/rebuild/audit/api.md` (stage 0) for the exact fields of `/api/state`, `/api/kill-switch` and `/api/approvals/state`.
- Produces: `IDEV.Api.get(path: string) -> Promise<any>` and `IDEV.Api.post(path: string, body: object) -> Promise<any>` (same-origin only: a path not starting with `/api/` rejects; a non-2xx answer rejects with `{status, message}` taken from the server's JSON `error` field); `IDEV.App.modeFrom(settings: object, halt: object|null, approvals: object) -> {badge, text}` using the seven badge texts in the spec's "Modes" table, first match in the table's order. `settings` is the `settings` object inside `/api/state` (not the top level); the function reads only `settings.real_orders_persisted` and `settings.auto_trade_persisted` (the saved file's flags), never `settings.mode` or `settings.auto_trade` (the dashboard's memory). `halt` is the top-level `halt` of `/api/state` (null, or an object with `at`, `by`, `cancel_gtt`, `text`). `approvals` is the answer of `GET /api/approvals` (`on`, `mode` of `dry` or `live`); on the Demo page that route answers 403, which counts as approvals off.

- [ ] **Step 1: Add the failing checks**

```js
check("modeFrom", () => {
  const S = (real, auto) => ({real_orders_persisted: real, auto_trade_persisted: auto, mode: "live", auto_trade: true});   // mode and auto_trade (memory) must be ignored
  assert.deepStrictEqual(A.modeFrom(S(false, false), null, {on: false}), {badge: "recommend", text: "Recommendations only: no orders"});
  assert.deepStrictEqual(A.modeFrom(S(true, false), null, {on: false}), {badge: "recommend-live", text: "Recommendations only: real orders are switched on, nothing places them"});
  assert.strictEqual(A.modeFrom(S(false, true), null, {on: false}).text, "Practice: the agent trades practice money");
  assert.strictEqual(A.modeFrom(S(false, true), null, {on: true, mode: "dry"}).badge, "practice");
  assert.strictEqual(A.modeFrom(S(true, false), null, {on: true, mode: "dry"}).text, "Dry run: approvals go to practice");
  assert.strictEqual(A.modeFrom(S(true, false), null, {on: true, mode: "live"}).text, "Real orders: you approve each");
  assert.deepStrictEqual(A.modeFrom(S(true, true), null, {on: false}), {badge: "auto", text: "Real orders: the agent places them itself"});
  assert.strictEqual(A.modeFrom(S(true, true), null, {on: true, mode: "live"}).badge, "auto");
  assert.strictEqual(A.modeFrom(S(true, false), {at: "x", by: "y", text: "t"}, {on: true, mode: "live"}).badge, "stopped");
  assert.strictEqual(A.modeFrom(S(true, true), {at: "x", by: "y"}, {on: false}).badge, "stopped");
  assert.strictEqual(A.modeFrom({}, null, {}).badge, "recommend");            // missing fields read as off
  assert.strictEqual(A.modeFrom(undefined, null, undefined).badge, "recommend");
});
check("api client refuses other hosts", async () => {
  const Api = require(path.join(__dirname, "..", "trading_agent", "ui", "next", "services", "api-client.js"));
  for (const p of ["https://evil.example/api/x", "//evil.example/api/x", "/static/x", "api/state"]) await assert.rejects(() => Api.get(p));
});
```

The field names above are those recorded in `docs/design/rebuild/audit/api.md` (the `/api/state`, `/api/kill-switch` and `/api/approvals` rows). Read those rows before writing the code. `ModeBanner` (Task 3) must accept the badge `recommend-live` and draw it in the warning tone; add that case to Task 3's "mode tones" check.

- [ ] **Step 2: Run and see it fail**

Run: `python -m pytest tests/test_next_shell.py -q`
Expected: FAIL, `modeFrom` not defined.

- [ ] **Step 3: Implement**

`api-client.js` as specified. `app.js` `start()` now loads the state, the halt status and the approvals state, renders `ModeBanner` into `#mode`, shows the waiting-order banner in `#banner` when an offer is open (linking to `#deals`), and wires `#stop` to `ConfirmationDialog` with `typed: "HALT"` and then the existing kill-switch route. It refreshes every 60 seconds and on tab focus. `pages/gallery.js` registers a page at `#gallery` (not in the nav) that renders every component with sample values, including the missing-value and escape cases; it is the page the owner looks at for this stage.

- [ ] **Step 4: Write and run `tools/next_check.js`**

A Playwright script that opens `/next#gallery` and each of the eight destinations on `python -m trading_agent ui --demo` at 1440, 1024 and 768 px and fails if: `document.documentElement.scrollWidth > innerWidth`; any console error; any button, link or input is not reachable with Tab; any focused control has no visible outline; any text node inside `.glass` computes to a contrast under 4.5 against its panel colour. It saves a screenshot of each into `docs/design/rebuild/stage1/`.

Run: `python -m trading_agent ui --demo` and `node tools/next_check.js`
Expected: exit code 0, 27 screenshots.

- [ ] **Step 5: Run everything and commit**

Run: `python -m ruff check . && python -m mypy && python -m pytest -q -n auto`
Expected: all pass.

```bash
git add trading_agent/ui/next tools/next_check.js tests/next_shell_harness.js docs/design/rebuild/stage1
git commit -m "next: the shell shows the engine's mode and stop, with a component gallery and a browser check"
```

- [ ] **Step 6: Show the owner**

Send the stage 1 screenshots of `#gallery` and `#overview` at 1440 px and ask whether the look matches what they chose before stage 5 starts.
