# Phone Web App, Stage 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An installable web app (PWA) for the Android phone that shows the owner's live Groww cash and holdings from the already-merged read-only app service, served by that same service over Tailscale HTTPS.

**Architecture:** `app_api` gains a fixed list of static page files (public inside the tailnet, no data) and a trusted-proxy rule for the client address; the data routes and their device-secret login are unchanged. The front end is plain HTML/CSS/JS with no build step, no CDN and no third-party script; its testable logic lives in one pure module checked with `node --test`.

**Tech Stack:** Python 3.15 stdlib (`http.server`, `ipaddress`), pytest; browser JavaScript (ES modules), `node --test` (Node is already used by this repo's tests); `tailscale serve` for HTTPS.

**Spec:** `docs/superpowers/specs/2026-10-18-phone-app-design.md` (section "Amendment 2026-10-19: web app first")

## Global Constraints

- Read-only: no order, no setting change, no write route. `GROWW_LIVE_ORDERS` and `AUTO_TRADE` untouched.
- The page files contain no account data and no secret. The device secret is typed by the owner into the page and kept only in the phone browser's storage.
- No build tools, no CDN, no third-party script or font; every asset is served by `app_api` itself. Content-Security-Policy `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`, plus `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. No inline `<script>`, no inline event handlers.
- Static routes: exact names only (a fixed table), GET only, no directory listing, no path traversal. A non-GET request is 405 as before; any other path keeps the old rule (401 before anything else without a valid secret).
- `app_api` must still not import (at import time) `trading_agent.groww`, `.broker`, `.config`, `.runner` or `.ui`, and never reads `.env`. Nothing is written to disk by the API.
- `tailscale serve` is the HTTPS front; the service then listens on 127.0.0.1 only. The client address for lockout and rate limit is the last `X-Forwarded-For` entry, trusted only when the TCP peer is 127.0.0.1 or ::1 and the value parses as an IP address.
- Android Chrome is the target. Times are shown in IST. Money uses Indian digit grouping (₹1,84,250.60).
- Tests use fakes only; no real keys; the owner's real secret is never printed in the chat. Do not run the full suite; run the named files plus ruff and mypy.

## Review Focus

1. **Path tricks on the static routes** (`/../x`, `/%2e%2e/x`, `//x`, `/app.js/`, `/app.js?x=1`, a very long path, a NUL byte): none may read any other file or leak a stack trace; unknown paths without a secret still get 401. (Task 1)
2. **Forged `X-Forwarded-For`** from a non-proxy peer, or garbage in it (`unknown`, a hostname, an empty value, a very long list): must be ignored and the real peer used. (Task 1)
3. **Page script cannot be injected into**: values from the server (symbol names, error text) are inserted with `textContent`, never `innerHTML`. (Tasks 2, 3)
4. **Empty portfolio, `null` price/cash/day change, a feed with `stale` true, a server 503/401/429, phone offline**: the page never shows `NaN`, `undefined` or a blank screen; it shows "-", an empty state or a banner. (Tasks 2, 3)
5. **The service worker never caches `/v1/*`** (account data) and never serves a stale page shell forever after an update. (Task 4)

---

### Task 1: Static pages, security headers and the trusted-proxy client address in `app_api`

**Files:**
- Modify: `trading_agent/app_api.py`
- Create: `trading_agent/webapp/index.html` (minimal placeholder: a `<title>` and an empty `<main id="app">`; Task 2 fills it in)
- Test: `tests/test_app_web.py`

**Interfaces:**
- Consumes: the existing `make_server(state_dir, host, port, ...)`, `Handler`, `_send`, `auth.check(secret, client)`.
- Produces: `WEB_DIR = Path(__file__).parent / "webapp"`; `WEB_FILES: dict[str, tuple[str, str]]` mapping the URL path to (file name, content type) with exactly: `"/"` -> `("index.html", "text/html; charset=utf-8")`, `"/app.js"` and `"/logic.js"` -> JavaScript (`text/javascript; charset=utf-8`), `"/style.css"` -> `text/css; charset=utf-8`, `"/manifest.webmanifest"` -> `application/manifest+json`, `"/sw.js"` -> JavaScript, `"/icon-192.png"` and `"/icon-512.png"` -> `image/png`, `"/icon.svg"` -> `image/svg+xml`; `client_address(peer: str, forwarded: str | None) -> str` (module-level, pure); `make_server` takes an optional `web_dir: Path | None = None` (tests pass a temp folder).

- [ ] **Step 1: Write the failing tests** in `tests/test_app_web.py` (real server on port 0 in a thread, a temp state folder and a temp web dir with tiny files, `urllib`): `test_pages_need_no_secret_and_carry_the_security_headers` (200, exact content type, CSP/nosniff/referrer headers, `Cache-Control: no-cache`), `test_a_missing_file_in_the_table_is_404_not_a_crash`, `test_only_the_table_is_served` (paths `/index.html`, `/webapp/app.js`, `/../x`, `/%2e%2e/x`, `//x`, `/app.js/`, `/app.js%00`, a 5000-character path -> never the file; without a secret they are 401), `test_query_string_on_a_page_is_ignored` (`/app.js?v=3` serves `/app.js`), `test_data_routes_still_need_the_secret` (`/v1/portfolio` without a secret is 401), `test_non_get_on_a_page_is_405`, `test_page_responses_are_not_logged_with_a_secret` (access log lines carry method, path, status only), and for `client_address`: `test_forwarded_address_is_used_only_from_a_loopback_peer` (`("127.0.0.1", "100.64.0.9") -> "100.64.0.9"`; `("100.64.0.5", "100.64.0.9") -> "100.64.0.5"`), `test_the_last_forwarded_entry_wins` (`"1.2.3.4, 100.64.0.9"` -> `100.64.0.9`), `test_garbage_forwarded_values_fall_back_to_the_peer` (`"unknown"`, `""`, `"a.b.c"`, `"999.1.1.1"`, a 5000-character string).
- [ ] **Step 2: Run** `python -m pytest tests/test_app_web.py -q -p no:cacheprovider`. Expected: FAIL (names missing).
- [ ] **Step 3: Implement** `WEB_DIR`, `WEB_FILES`, `client_address` and the page branch in `do_GET`: strip the query and fragment, look the path up in `WEB_FILES` BEFORE authentication, read the file fresh from `web_dir` (no caching in memory), send it with the headers above; every other path goes through the existing authentication then routing. Use `client_address(self.client_address[0], self.headers.get("X-Forwarded-For"))` wherever the existing code passes the client to `auth.check` and to the access log. One line on the approach for the file read: open by the table's file name only (never a name derived from the request).
- [ ] **Step 4: Run** the new file plus `tests/test_app_api.py`, `tests/test_app_auth.py`, `tests/test_app_feed.py`; ruff and mypy. Expected: all pass and clean. Also run `tests/test_app_api.py::test_import_graph*` (the existing import-rule test) and confirm it still passes.
- [ ] **Step 5: Commit** `git add trading_agent/app_api.py trading_agent/webapp/index.html tests/test_app_web.py && git commit -m "feat: app-api serves the web app's page files and trusts the proxy's forwarded address"`.

### Task 2: The page's pure logic module and the connect screen

**Files:**
- Create: `trading_agent/webapp/logic.js`, `trading_agent/webapp/style.css`, `tests/js/logic.test.mjs`, `tests/test_webapp_logic.py`
- Modify: `trading_agent/webapp/index.html`, create `trading_agent/webapp/app.js` (connect screen only in this task)

**Interfaces:**
- Produces in `logic.js` (ES module, named exports, no DOM access): `fmtMoney(n: number | null, opts?: {sign?: boolean}) -> string` (Indian grouping with ₹, two decimals, `"-"` for null/NaN, an explicit +/− sign when `sign`), `fmtPct(x: number | null) -> string` (`"+7.2%"` style, one decimal, `"-"` for null), `pnlClass(n: number | null) -> "gain" | "loss" | "flat"`, `ageText(seconds: number | null) -> string` (`"just now"`, `"5 min ago"`, `"3 h ago"`, `"2 days ago"`, `"-"`), `bannerFor({feed, fetchedAtMs, nowMs, online, error}) -> {kind: "none"|"offline"|"closed"|"stale"|"error"|"nodata", text: string}`, `sparkPath(values: (number|null)[], w: number, h: number) -> string` (an SVG path `d` string, `""` for fewer than 2 numbers, null gaps skipped, flat series drawn mid-height), `areaPath(points: {value:number}[], w: number, h: number) -> {line: string, area: string}`, `normalizeAddress(text: string) -> string | null` (accepts `https://host` or `http://100.x.y.z:8788`, strips a trailing slash and spaces, returns null otherwise).
- `app.js` (connect screen): `loadConnection()`/`saveConnection(address, secret)`/`clearConnection()` over `localStorage` (every access in try/catch; works without storage), a form with two fields (server address, secret as `type=password`, autocomplete off), a "Test connection" button calling `GET <address>/v1/health` with `Authorization: Bearer <secret>`, results shown with `textContent` only; the secret is never put in the DOM after saving, never logged, never put in a URL.

- [ ] **Step 1: Write the failing tests** `tests/js/logic.test.mjs` with `node:test` and `assert`: `fmtMoney(184250.6)` is `"₹1,84,250.60"`, `fmtMoney(1234567.891)` is `"₹12,34,567.89"`, `fmtMoney(-999.5, {sign:true})` is `"−₹999.50"` (a real minus sign U+2212), `fmtMoney(null)`, `fmtMoney(NaN)` and `fmtMoney(undefined)` are `"-"`, `fmtMoney(0)` is `"₹0.00"`; `fmtPct(0.0724)` is `"+7.2%"`, `fmtPct(-0.0333)` is `"−3.3%"`; `pnlClass`; `ageText(10)` `"just now"`, `ageText(300)` `"5 min ago"`, `ageText(7200)` `"2 h ago"`, `ageText(null)` `"-"`; `bannerFor` for each kind (offline wins over everything; `feed.market_closed` -> closed with the age text; `feed.stale` -> stale; `error` text passed through for kind error; no feed and no cache -> nodata); `sparkPath([1,2,3], 100, 20)` starts with `"M"`, has two `L`, stays inside the box, `sparkPath([5])` and `sparkPath([])` are `""`, `sparkPath([3,3,3],100,20)` is a horizontal line at mid height, null gaps are skipped; `areaPath` closes the area (`Z`); `normalizeAddress` accepts the two forms and rejects `javascript:alert(1)`, `ftp://x`, `""`, a string with spaces inside. `tests/test_webapp_logic.py` runs `node --test tests/js/logic.test.mjs` with `subprocess` and asserts the exit code is 0 (skip if `node` is missing, the way `tests/test_takeaway.py` finds node).
- [ ] **Step 2: Run** `python -m pytest tests/test_webapp_logic.py -q -p no:cacheprovider`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `logic.js`, then `style.css` (dark theme as CSS variables: background near-black, slightly lighter cards, green `--gain`, red `--loss`, one soft blue accent, a system sans-serif stack, large tabular numbers, safe-area padding for the phone, `prefers-reduced-motion` respected, no external font), `index.html` (viewport meta, `theme-color`, link to the manifest, `<script type="module" src="/app.js">`, a `<main id="app">` shell) and the connect screen in `app.js`. Values from the network or storage are inserted only with `textContent` (a test in `tests/test_app_web.py`-style Python scans `app.js` and `logic.js` for `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write` and `eval(` and fails if any appears).
- [ ] **Step 4: Run** `python -m pytest tests/test_webapp_logic.py tests/test_app_web.py -q -p no:cacheprovider` and `node --test tests/js/logic.test.mjs`; ruff and mypy. Expected: pass.
- [ ] **Step 5: Commit** `feat: web app logic module, theme and connect screen`.

### Task 3: The portfolio screen

**Files:**
- Modify: `trading_agent/webapp/app.js`, `trading_agent/webapp/style.css`, `trading_agent/webapp/index.html`
- Test: `tests/js/logic.test.mjs` (extend), `tests/test_webapp_logic.py`

**Interfaces:**
- Consumes: Task 2's `logic.js`; the server contract (`GET /v1/portfolio`, `GET /v1/history?range=1m|3m|1y|all`) exactly as in `docs/superpowers/plans/2026-10-18-phone-app-stage1.md` ("Contract between server and app").
- Produces in `logic.js`: `summarize(feed) -> {value, dayChange, dayChangePct, cash, invested, pl, plPct, holdings: [{symbol, name, qty, price, value, pl, plPct, dayChange, dayChangePct, trend}]}` (all numbers `number|null`, never NaN; a missing `holdings` is `[]`), `rangeLabel(range)`, `pickRange(points, range)` for local re-cutting when the history is fewer than two points.
- Behaviour in `app.js`: show the cached answer from `localStorage` at once (key `portfolio-cache` with `fetchedAtMs`), then fetch fresh with a 10 s `AbortController` timeout; show: connection dot and "as of" age, total value (large), today's change, cash, invested, total P/L, a value chart with chips 1M / 3M / 1Y / All (history fetched per chip, drawn from `areaPath`), then the holdings list (symbol, name, quantity, price, P/L %, a `sparkPath` trend, coloured by sign); a refresh button and automatic refresh every 60 s while the page is visible (`visibilitychange`); a 401 returns to the connect screen and says the secret was refused; 429/503/network errors keep the old figures and show a banner from `bannerFor`; fewer than two history points shows "History builds up day by day"; empty holdings show "No holdings yet". Cash `null` shows "-".

- [ ] **Step 1: Write the failing tests:** `summarize` with the full contract example, with `holdings: []`, with every nullable field `null`, with strings where numbers are expected (they become `null`); `pickRange` cases; a Python test that renders nothing but checks `app.js` references only the three data routes and never `localStorage.setItem` with the secret key anywhere except in the connection code path (a string scan).
- [ ] **Step 2: Run** `node --test tests/js/logic.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `summarize`, `pickRange`, then the screen in `app.js` and its styles.
- [ ] **Step 4: Run** `node --test tests/js/logic.test.mjs`, `python -m pytest tests/test_webapp_logic.py tests/test_app_web.py -q -p no:cacheprovider`, ruff and mypy. Expected: pass. Then open the page against a local `app_api` serving a fake feed in a temp folder and check by eye that it renders (report what you saw; do not use real data).
- [ ] **Step 5: Commit** `feat: web app portfolio screen`.

### Task 4: Installable web app (manifest, icons, service worker)

**Files:**
- Create: `trading_agent/webapp/manifest.webmanifest`, `trading_agent/webapp/sw.js`, `trading_agent/webapp/icon.svg`, `trading_agent/webapp/icon-192.png`, `trading_agent/webapp/icon-512.png`
- Modify: `trading_agent/webapp/app.js` (register the worker), `trading_agent/app_api.py` only if a table entry is missing
- Test: `tests/test_app_web.py`

**Interfaces:**
- Produces: a manifest (`name` "Trading Agent", `short_name` "Agent", `start_url` "/", `display` "standalone", `background_color`/`theme_color` the dark colour, icons 192 and 512 PNG plus the SVG); `sw.js` with a versioned cache name (`shell-v1`) that precaches exactly the page files in `WEB_FILES`, serves them cache-first with a background update, and for any request whose path starts with `/v1/` does nothing at all (no `respondWith`, so the network answers and nothing is cached); old cache versions are deleted on `activate`.
- PNG icons are made with a small stdlib script (`zlib`, `struct`) committed as `tools/make_icons.py` (a rounded dark square with a green rising line); the PNG files are committed too.

- [ ] **Step 1: Write the failing tests:** the manifest parses as JSON and has the required fields and icon files that exist in `WEB_FILES`; every icon file is a valid PNG of the stated size (read the header); `sw.js` contains the `/v1/` pass-through rule (string check) and the precache list equals the keys of `WEB_FILES`; the server serves `/sw.js` with `Cache-Control: no-cache` and `Service-Worker-Allowed` not widened; `index.html` links the manifest and has the viewport and theme-color metas.
- [ ] **Step 2: Run** the new tests. Expected: FAIL.
- [ ] **Step 3: Implement** the files and the registration (`navigator.serviceWorker.register("/sw.js")` inside a feature check and try/catch).
- [ ] **Step 4: Run** `python -m pytest tests/test_app_web.py tests/test_webapp_logic.py tests/test_app_api.py -q -p no:cacheprovider`; ruff and mypy. Expected: pass.
- [ ] **Step 5: Commit** `feat: web app manifest, icons and offline shell`.

### Task 5: Rollout (owner approves each step; the owner types the secret)

**Files:**
- Modify: `docs/runbook.md` (section 17: add "17b. Web app over HTTPS")

- [ ] **Step 1:** Write the section: the owner switches on "HTTPS certificates" in the Tailscale admin page; on the server: `sudo tailscale serve --bg --https=443 http://127.0.0.1:8788` and `tailscale serve status`; set `APP_API_HOST` back to `127.0.0.1` by editing the server's drop-in `tailscale.conf` (keep `After=tailscaled.service`), restart the service; the page address is `https://trading-agent.<tailnet>.ts.net`; the owner creates the secret in their own terminal, opens the address in Android Chrome, enters the secret on the connect screen, then Chrome menu > Install app; revoking a lost phone; a note that the secret is kept in the browser storage and why orders will not ship on it.
- [ ] **Step 2 (after the owner merges and says go):** update the server, apply the steps above, check `curl -s https://trading-agent.<tailnet>.ts.net/` returns the page and `/v1/health` without a secret is 401, check that the service still sees only its three folders (the runbook's nsenter check), and that nothing listens on the Tailscale address any more except through `tailscale serve`.
- [ ] **Step 3: Commit** `docs: web app rollout steps`.
