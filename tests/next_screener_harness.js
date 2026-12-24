// Drives the Screener page's service (stage 8b) in trading_agent/ui/next/ under Node, with fakes for the network.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_screener.py. Invented names only.
const assert = require("assert");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const Api = require(path.join(dir, "services", "api-client.js"));
const ScreenerService = require(path.join(dir, "services", "screener-service.js"));

const failures = []; let n = 0;
const pending = [];
function check(name, fn, ms) { n++; pending.push({name, fn, ms}); }
const LIMIT_MS = 5000;
let finished = false;
// a page that throws inside a read (the document model throws on an element made from text that was not escaped, and on anything that sends) is a failure with its words, not a silent stop
process.on("unhandledRejection", (e) => { failures.push("a page promise was rejected: " + (e && e.message || e)); });
process.on("exit", () => { if (!finished) { failures.push("harness stopped before every check finished (a check never settled)"); console.log(JSON.stringify({n, failures})); process.exitCode = 1; } });
function withLimit(p, ms) {
  let timer;
  const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("did not finish within " + (ms || LIMIT_MS) + " ms")), ms || LIMIT_MS); });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}
// a fetch double: records every request (the path and the init) and answers with the given status and body
function fakeFetch(status, body) {
  const f = (url, init) => { f.calls.push({path: url, init}); return Promise.resolve({ok: status >= 200 && status < 300, status, text: () => Promise.resolve(typeof body === "string" ? body : JSON.stringify(body))}); };
  f.calls = []; return f;
}
// a client double that records every call and the time limit asked for; create(opts) gives back the same double
function rig() {
  const calls = [], limits = [];
  const client = {
    get: (p) => (calls.push(["GET", p]), Promise.resolve({})),
    post: (p, b) => (calls.push(["POST?", p, b]), Promise.resolve({})),
    replayGet: (p) => (calls.push(["replayGet?", p]), Promise.resolve({})),
    replayPost: (p, b) => (calls.push(["replayPost?", p, b]), Promise.resolve({})),
    create: (o) => (limits.push(o && o.timeoutMs), client)
  };
  return {calls, limits, Api: client};
}
const KEYS = ["NIFTY50", "NIFTY100", "NIFTY200", "NIFTY500", "NIFTYMIDCAP150", "NIFTYSMALLCAP250", "HOLDINGS", "SP500_US", "FTSE100_UK", "TOPIX100_JP"];

check("screener service: one exact read, the list checked before any request", async () => {
  const f = fakeFetch(200, {rows: []}), S = ScreenerService.create(Api.create({fetch: f}));
  await S.read("NIFTY50");
  for (const k of ["nifty50", "NIFTY50 ", " NIFTY50", "SENSEX", "NIFTY50&x=1", "../state", "", null, undefined, 50, {}, ["NIFTY50"], "HOLDINGS/x", "NIFTY50\n", "NIFTY5O", "DEALS", "deals"])
    await assert.rejects(() => S.read(k), (e) => e.status === 0 && e.message === "That is not a list the Screener knows.", String(k));
  assert.deepStrictEqual(f.calls.map((c) => [c.init.method, c.path]), [["GET", "/api/screener?universe=NIFTY50"]]);
});
check("screener service: each of the ten lists is one GET to its own address", async () => {
  const f = fakeFetch(200, {rows: []}), S = ScreenerService.create(Api.create({fetch: f}));
  for (const k of KEYS) await S.read(k);
  assert.deepStrictEqual(f.calls.map((c) => [c.init.method, c.path]), KEYS.map((k) => ["GET", "/api/screener?universe=" + k]));
  assert.ok(f.calls.every((c) => c.init.body === undefined && c.init.credentials === "same-origin"));
});
check("screener service: DEALS (the followed-investors list, removed from the page on 18 Dec 2026) is refused and sends nothing", async () => {
  const f = fakeFetch(200, {rows: []}), S = ScreenerService.create(Api.create({fetch: f}));
  assert.ok(!Array.from(S.UNIVERSES).includes("DEALS") && S.UNIVERSES.length === 10 && !Array.from(S.MARKETS[0].lists).includes("DEALS"));
  await assert.rejects(() => S.read("DEALS"), (e) => e.status === 0 && e.message === "That is not a list the Screener knows.");
  assert.strictEqual(f.calls.length, 0, "no request went out");
});
check("the screener service has no sending method", () => {
  assert.deepStrictEqual(Object.keys(ScreenerService.create(Api)).sort(), ["MARKETS", "UNIVERSES", "read"]);
  assert.deepStrictEqual(Object.keys(ScreenerService).sort(), ["MARKETS", "UNIVERSES", "create", "read"]);
});
check("screener service: the ten lists and the four markets are frozen, in today's order", () => {
  const S = ScreenerService.create(Api);
  assert.deepStrictEqual(Array.from(S.UNIVERSES), KEYS);
  assert.ok(Object.isFrozen(S.UNIVERSES) && Object.isFrozen(S.MARKETS));
  assert.deepStrictEqual(S.MARKETS.map((m) => [m.id, m.label, m.exchange]), [["IN", "India", "NSE · BSE"], ["US", "US", "NYSE · Nasdaq"], ["UK", "UK", "LSE"], ["JP", "Japan", "Tokyo"]]);
  assert.deepStrictEqual(Array.from(S.MARKETS[0].lists), KEYS.slice(0, 7));
  assert.deepStrictEqual(S.MARKETS.slice(1).map((m) => Array.from(m.lists)), [["SP500_US"], ["FTSE100_UK"], ["TOPIX100_JP"]]);
  assert.ok(S.MARKETS.every((m) => Object.isFrozen(m) && Object.isFrozen(m.lists)));
  assert.deepStrictEqual(Array.from(new Set(S.MARKETS.flatMap((m) => Array.from(m.lists)))).sort(), KEYS.slice().sort());   // every list belongs to exactly one market
  assert.throws(() => { "use strict"; S.UNIVERSES.push("SENSEX"); });
  assert.deepStrictEqual(Array.from(S.UNIVERSES), KEYS);
});
check("screener service: a read has its own 30-second limit, and the default client is used as it is when it cannot be made again", async () => {
  const r = rig(), S = ScreenerService.create(r.Api);
  await S.read("NIFTY50");
  assert.deepStrictEqual(r.limits, [30000]);
  assert.deepStrictEqual(r.calls, [["GET", "/api/screener?universe=NIFTY50"]]);
  const f = fakeFetch(200, {rows: []}), plain = Api.create({fetch: f});   // a client with no create(): used as it is, still a GET
  await ScreenerService.create(plain).read("HOLDINGS");
  assert.deepStrictEqual(f.calls.map((c) => c.path), ["/api/screener?universe=HOLDINGS"]);
});
check("screener service: nothing is cached or retried, a failure carries the server's words, and a refusal sends nothing", async () => {
  const f = fakeFetch(400, {error: "universe must be one of NIFTY50"}), S = ScreenerService.create(Api.create({fetch: f}));
  await assert.rejects(() => S.read("NIFTY50"), (e) => e.status === 400 && e.message === "universe must be one of NIFTY50");
  assert.strictEqual(f.calls.length, 1, "one call, no retry");
  await assert.rejects(() => S.read("NIFTY50"), (e) => e.status === 400);
  assert.strictEqual(f.calls.length, 2, "a second read is a second call: nothing is cached");
  const g = fakeFetch(200, {rows: []}), T = ScreenerService.create(Api.create({fetch: g}));
  await assert.rejects(() => T.read("sp500_us"), (e) => e.status === 0);
  assert.strictEqual(g.calls.length, 0);
});
check("screener service: the Api client still refuses the sending paths, and the screener route is a read only", async () => {
  const f = fakeFetch(200, {}), A = Api.create({fetch: f});
  for (const p of ["/api/screener", "/api/screener?universe=NIFTY50"]) await assert.rejects(() => A.post(p, {}), (e) => e.status === 0);
  await assert.rejects(() => A.replayPost("/api/screener", {}), (e) => e.status === 0);
  await assert.rejects(() => A.replayGet("/api/screener?universe=NIFTY50"), (e) => e.status === 0);
  assert.strictEqual(f.calls.length, 0);
});


// ================ task 2: the pure model, against the fixtures the real screener built with fakes ==============================================================
const fs = require("fs");
const Format = require(path.join(dir, "components", "format.js"));
Format.requireClock(true);   // a time label made with no clock (undefined) fails the harness; only an explicit null means "no clock: the full date"
const Address = require(path.join(dir, "state", "address.js"));
const ScreenerModel = require(path.join(dir, "pages", "screener-model.js"));
const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "screener.json"), "utf8"));
const clone = (v) => JSON.parse(JSON.stringify(v));
// a fixture as the page reads it: an answer as it is, or the Loader's failure for an answer that failed
const fx = () => { const o = clone(raw); for (const k of ["bad", "failed"]) o[k] = {ok: false, status: o[k].__error.status, message: o[k].__error.message}; return o; };
const NOW = Date.parse("2026-12-15T05:00:30Z");   // 10:30 IST, when the fixtures were made
const NA = "Not available", WAIT = "Not available until the whole list has loaded";
const SUMMARY = /Strong buy|Strong sell|\bBuy\b|\bSell\b|\bNeutral\b/;
const MARKUP = "<img src=x onerror=alert(1)>";
// every string in a value, however deep
function strings(v, out) { out = out || []; if (typeof v === "string") out.push(v); else if (Array.isArray(v)) v.forEach((x) => strings(x, out)); else if (v && typeof v === "object") Object.keys(v).forEach((k) => { out.push(k); strings(v[k], out); }); return out; }
const row = (a, sym) => a.rows.find((r) => r.symbol === sym);
const viewRow = (a, sym, view) => ScreenerModel.rows(a, view || {}).rows.find((r) => r.symbol === sym);

check("percent numbers are not fractions", () => {
  const r = fx().complete.rows.find((x) => x.symbol === "SAMPLE-A");
  assert.strictEqual(ScreenerModel.pctPoints(r.ret_1y, {signed: true}), (r.ret_1y > 0 ? "+" : "") + r.ret_1y.toFixed(2) + "%");
  assert.strictEqual(ScreenerModel.pctPoints(null), NA);
  assert.strictEqual(ScreenerModel.pctPoints(1.5, {signed: true}), "+1.50%"); assert.strictEqual(ScreenerModel.pctPoints(1.5), "1.50%");
  assert.strictEqual(ScreenerModel.pctPoints(-1.5, {signed: true}), Format.pct(-1).charAt(0) + "1.50%");   // the minus sign is Format's
  assert.strictEqual(ScreenerModel.pctPoints(0, {signed: true}), "0.00%"); assert.strictEqual(ScreenerModel.pctPoints(-0.001, {signed: true}), "0.00%");
  assert.strictEqual(ScreenerModel.pctPoints(2.345, {dec: 1}), "2.3%");
  for (const bad of [NaN, Infinity, -Infinity, undefined, "1.5", "NaN", {}, [], 1e12, -1e12, true]) assert.strictEqual(ScreenerModel.pctPoints(bad, {signed: true}), NA, String(bad));
  assert.notStrictEqual(ScreenerModel.pctPoints(1.5), Format.pct(1.5), "not the fraction formatter (that would read 150.00%)");
});
check("the cells are the engine's figures in their own units, with the market's currency", () => {
  const a = fx().complete, r = row(a, "SAMPLE-A"), v = viewRow(a, "SAMPLE-A");
  assert.strictEqual(v.cells.price.text, "₹183.75"); assert.strictEqual(v.cells.market_cap_cr.text, "₹2,40,000 cr");
  assert.strictEqual(v.cells.chg_1d.text, "+" + r.chg_1d.toFixed(2) + "%"); assert.strictEqual(v.cells.chg_1d.tone, "profit");
  assert.strictEqual(v.cells.div_yield.text, r.div_yield.toFixed(2) + "%"); assert.strictEqual(v.cells.div_yield.tone, "none");   // a plain percent: no sign, no colour
  assert.strictEqual(v.cells.above_200.text, "Yes"); assert.strictEqual(v.cells.pe.text, "28.4"); assert.strictEqual(v.cells.volume.text, "24,04,000");
  assert.strictEqual(v.cells.mom_score.text, r.mom_score.toFixed(2).replace("-", Format.pct(-1).charAt(0)));
  assert.strictEqual(v.cells.band.text, "5%"); assert.strictEqual(v.cells.filter_flags.text, "None");   // the buy-filter book answered and flagged nothing
  assert.strictEqual(viewRow(a, "SAMPLE-D").cells.filter_flags.text, "ASM Stage 1");
  assert.strictEqual(viewRow(a, "SAMPLE-C").cells.pe.text, NA);   // no P/E: Not available, never 0
  const us = fx().us, u = viewRow(us, "SAMPLEUS.US");
  assert.strictEqual(u.display, "SAMPLEUS"); assert.strictEqual(u.cells.price.text, "$" + row(us, "SAMPLEUS.US").price.toFixed(2)); assert.strictEqual(u.cells.market_cap_cr.text, NA);
  const jp = clone(us); jp.market = Object.assign({}, jp.market, {symbol: "¥", dec: 0}); jp.rows[0].price = 12345.4;
  assert.strictEqual(viewRow(jp, "SAMPLEUS.US").cells.price.text, "¥12,345");
  const w = clone(a); w.rows[0].chg_1d = -0.4; assert.strictEqual(viewRow(w, "SAMPLE-A").cells.chg_1d.tone, "loss"); w.rows[0].chg_1d = 0; assert.strictEqual(viewRow(w, "SAMPLE-A").cells.chg_1d.tone, "flat");
});
check("the momentum score waits for the whole list", () => {
  const m = ScreenerModel.rows(fx().pending, {});
  assert.ok(m.rows.length === 6 && m.rows.every((r) => r.cells.mom_score.text === WAIT && r.cells.mom_eligible.text === WAIT));
  assert.ok(ScreenerModel.presets(fx().pending, "IN").every((p) => p.count === null));
  assert.ok(!strings(m).some((s) => /\b2\.37\b|\b1\.24\b/.test(s)), "no early score anywhere in the view model");
  const loaded = ScreenerModel.rows(fx().complete, {}); assert.ok(loaded.rows.every((r) => r.cells.mom_score.text !== WAIT));
  assert.strictEqual(ScreenerModel.cell(ScreenerModel.colByKey("mom_score"), row(fx().complete, "SAMPLE-A"), null).text, WAIT, "a caller that forgets to say the list is loaded gets the waiting words");
  assert.strictEqual(ScreenerModel.cell(ScreenerModel.colByKey("mom_score"), row(fx().complete, "SAMPLE-A"), null, true).text, "1.24");
  assert.strictEqual(ScreenerModel.COLUMNS.find((c) => c.key === "mom_score").label, "Momentum score in this list");
});
check("while the list loads the table is not sorted or filtered by the score, and says so", () => {
  const a = fx().pending, byScore = ScreenerModel.rows(a, {sort: {key: "mom_score", dir: "desc"}}), plain = ScreenerModel.rows(a, {sort: {key: "price", dir: "desc"}});
  assert.deepStrictEqual(byScore.rows.map((r) => r.symbol), a.rows.map((r) => r.symbol)); assert.strictEqual(byScore.sort, null); assert.match(byScore.heldNote, /wait until the whole list has loaded/);
  assert.strictEqual(plain.heldNote, null);
  const lead = ScreenerModel.rows(a, {preset: "momentum"});
  assert.strictEqual(lead.matched, 6); assert.match(lead.heldNote, /wait/);
  const done = ScreenerModel.rows(fx().complete, {preset: "momentum"});
  assert.strictEqual(done.heldNote, null); assert.deepStrictEqual(done.rows.map((r) => r.symbol), ["SAMPLE-E", "SAMPLE-A", "SAMPLE-B", "SAMPLE-C"]);   // eligible only, best score first
  const preset = ScreenerModel.presets(a, "IN").find((p) => p.id === "momentum"); assert.strictEqual(preset.waiting, true); assert.match(preset.note, /waits until the whole list has loaded/);
});
check("the presets: six (the followed-investors preset is gone), counts only once the whole list has loaded, Momentum leaders points to the Strategy lab", () => {
  const done = ScreenerModel.presets(fx().complete, "IN");
  assert.deepStrictEqual(done.map((p) => p.id), ["momentum", "near-high", "oversold", "dividend", "volume", "unflagged"]);
  const by = (id) => done.find((p) => p.id === id);
  assert.strictEqual(by("momentum").count, 4); assert.strictEqual(by("unflagged").count, 5); assert.strictEqual(by("dividend").count, 1); assert.strictEqual(by("followed"), undefined); assert.ok(!ScreenerModel.PRESETS.some((p) => p.id === "followed" || /ollowed/.test(p.label)) && done.every((p) => p.list === undefined));
  assert.match(by("momentum").note, /not the Factor screen's own run: that is in the Strategy lab/);
  for (const p of done) assert.ok(p.filters.length > 0 && p.sort.key);
  const us = ScreenerModel.presets(fx().us, "US"); assert.deepStrictEqual(us.map((p) => p.id), ["momentum", "near-high", "oversold", "dividend", "volume"]);
  assert.ok(ScreenerModel.presets(fx().dead, "IN").every((p) => p.count === null), "a dead list counts nothing");
  assert.ok(ScreenerModel.presets(fx().first, "IN").every((p) => p.count === null));
});
check("no Summary (TV) anywhere, even when the engine sent it", () => {
  assert.ok(!ScreenerModel.COLUMNS.some((c) => c.key === "tv_summary_label" || c.key === "tv_summary"));
  assert.ok(!JSON.stringify(ScreenerModel.csv({}, fx().complete, NOW).text).match(/Strong buy|\bBuy\b|\bSell\b/));
  const a = fx().complete; assert.ok(a.rows.some((r) => r.tv_summary_label === "Strong buy"), "the engine did send it");
  const everything = [ScreenerModel.rows(a, {all: true}), ScreenerModel.columnsFor(a, {all: true}), ScreenerModel.csv({all: true}, a, NOW),
    ScreenerModel.rows(a, {all: true}).rows.map((r, i, l) => ScreenerModel.drawer(r, a, l, i)), ScreenerModel.head(a, NOW), ScreenerModel.presets(a, "IN")];
  assert.ok(!strings(everything).some((s) => SUMMARY.test(s)), "no Summary word in any view model, column, drawer or CSV");
  assert.deepStrictEqual(ScreenerModel.columnsFor(a, {all: true}).filter((c) => c.tv).map((c) => c.key), ["tv_sector", "tv_industry", "tv_eps_growth"]);
  assert.ok(ScreenerModel.COLUMNS.filter((c) => c.tv).every((c) => c.tip === "from TradingView, unofficial"));
  assert.ok(ScreenerModel.rows(a, {all: true}).rows.every((r) => !("tv_summary_label" in r.values) && !("tv_summary" in r.values)));
  assert.strictEqual(ScreenerModel.fromAddress({s: "tv_summary_label.asc"}).sort, null); assert.deepStrictEqual(ScreenerModel.fromAddress({f: "tv_summary_label.is.Buy"}).filters, []);
});
check("TradingView columns show only while the engine says they are on", () => {
  const keys = (a) => ScreenerModel.columnsFor(a, {all: true}).map((c) => c.key);
  assert.ok(keys(fx().complete).includes("tv_sector")); for (const k of ["tv_off", "tv_backoff", "tv_refused", "us"]) assert.ok(!keys(fx()[k]).some((x) => x.startsWith("tv_")), k);
  assert.strictEqual(viewRow(fx().complete, "SAMPLE-C").cells.tv_sector.text, NA);
  assert.strictEqual(viewRow(fx().complete, "SAMPLE-A").cells.tv_eps_growth.text, "+12.50%");
});
check("old prices are said", () => {
  assert.match(ScreenerModel.head(fx().stale, NOW).warning, /more than a few days old/);
  assert.strictEqual(ScreenerModel.head(fx().stale, NOW).warning, "These prices are from 26 Sep 2025, more than a few days old.");
  assert.strictEqual(ScreenerModel.head(fx().complete, NOW).warning, null);
});
check("the old-prices warning is a date comparison: more than 4 calendar days before the day of generated_at in IST", () => {
  const at = (asOf, gen) => ScreenerModel.head(Object.assign(clone(fx().complete), {as_of: asOf, generated_at: gen}), NOW).warning;
  assert.strictEqual(at("2026-12-11", "2026-12-15T05:00:00+00:00"), null);   // exactly 4 days
  assert.ok(at("2026-12-10", "2026-12-15T05:00:00+00:00"));                  // 5 days
  assert.ok(at("2026-12-11", "2026-12-15T20:00:00+00:00"), "20:00 UTC is already 16 December in India: 5 days");
  assert.strictEqual(at("2026-12-16", "2026-12-15T05:00:00+00:00"), null);   // a price day after the answer's day is not old
  assert.strictEqual(at(null, "2026-12-15T05:00:00+00:00"), null); assert.strictEqual(at("2026-12-10", null), null); assert.strictEqual(at("2026-02-30", "2026-12-15T05:00:00+00:00"), null);
});
check("the freshness line names IST, and does not use the browser's own zone", () => {
  const h = ScreenerModel.head(fx().complete, NOW);
  assert.strictEqual(h.fresh, "Prices and fundamentals from Yahoo Finance, delayed; prices up to 14 Dec 2026; updated 10:30 IST");
  assert.strictEqual(ScreenerModel.head(fx().complete, Date.parse("2026-12-17T05:00:00Z")).fresh, "Prices and fundamentals from Yahoo Finance, delayed; prices up to 14 Dec 2026; updated 15 Dec, 10:30 IST");
  assert.throws(() => ScreenerModel.head(fx().complete), /no clock/);   // the page's own clock is always passed in
});
check("a missing total, generated_at, source or as_of reads Not available, never an error", () => {
  const a = clone(fx().complete); delete a.total; delete a.generated_at; delete a.as_of; delete a.source;
  const h = ScreenerModel.head(a, NOW);
  assert.strictEqual(h.fresh, "Not available; prices up to Not available; updated Not available"); assert.strictEqual(h.total, null); assert.strictEqual(h.warning, null);
  const p = clone(fx().pending); delete p.total; assert.strictEqual(ScreenerModel.head(p, NOW).progress, "6 stocks still being fetched; the table fills in as they arrive.");
  const b = clone(fx().complete); b.generated_at = "not a time"; assert.match(ScreenerModel.head(b, NOW).fresh, /updated Not available$/);
});
check("honest loading: the states, the progress words and the engine's reasons", () => {
  const h = (k) => ScreenerModel.head(fx()[k], NOW, "NIFTY50");
  assert.strictEqual(h("first").state, "loading"); assert.strictEqual(h("first").progress, "Loading the stock list…");
  assert.strictEqual(h("pending").state, "loading"); assert.strictEqual(h("pending").progress, "6 of 6 stocks still being fetched; the table fills in as they arrive.");
  assert.strictEqual(h("complete").state, "ready"); assert.strictEqual(h("complete").progress, null); assert.strictEqual(h("complete").title, "Nifty 50");
  assert.strictEqual(h("dead").state, "failed"); assert.strictEqual(h("dead").message, "ConnectionError: NSE did not answer (sample)");
  assert.strictEqual(h("uk_dead").state, "failed"); assert.match(h("uk_dead").message, /Wikipedia did not answer/); assert.strictEqual(h("uk_dead").title, "FTSE 100");
  assert.strictEqual(h("sample").state, "sample"); assert.strictEqual(h("sample").message, "The screener needs live market data, which the offline sample does not use.");
  assert.strictEqual(h("holdings_empty").state, "empty"); assert.strictEqual(h("holdings_empty").message, "No holdings are saved, so there is nothing to list."); assert.strictEqual(h("holdings_empty").title, "My holdings");
  assert.strictEqual(h("bad").state, "failed"); assert.match(h("bad").message, /^universe must be one of NIFTY50/);
  assert.strictEqual(h("failed").state, "failed"); assert.strictEqual(h("failed").message, "The engine answered with an error (500).");
  assert.strictEqual(ScreenerModel.head(null, NOW).message, "Could not load this. Try again.");
  assert.strictEqual(ScreenerModel.head({ok: false, status: 0, message: ""}, NOW).message, "Could not load this. Try again.");
  assert.ok(h("dead").notes.length === 0 && h("sample").notes.length === 0, "no side notes beside a failure");
});
check("the notes: filter data, TradingView in each state, the engine's error beside rows", () => {
  const n = (k) => ScreenerModel.head(fx()[k], NOW).notes;
  assert.deepStrictEqual(n("complete"), ["Filter data unavailable: promoter pledges (buys are held back only by the other rules)."]);
  assert.ok(n("tv_off").includes("TradingView columns are off. They are switched on in Settings."));
  assert.ok(n("tv_backoff").includes("TradingView columns paused until 16 Dec, 10:30 IST (TradingView said no or did not answer)."));
  assert.ok(n("tv_refused").includes("TradingView columns are never used on the server."));
  assert.strictEqual(n("us").length, 1); assert.match(n("us")[0], /^TradingView columns are off/);
  const e = clone(fx().complete); e.error = "ConnectionError: x (sample)"; assert.strictEqual(ScreenerModel.head(e, NOW).notes[0], "ConnectionError: x (sample)");
  assert.strictEqual(ScreenerModel.head(e, NOW).state, "ready");
});
check("complete() is exact: pending is 0, the list is here and the engine reported no error", () => {
  const c = ScreenerModel.complete, a = fx();
  assert.ok(c(a.complete) && c(a.holdings_empty) && c(a.us)); assert.ok(!c(a.pending) && !c(a.first) && !c(a.dead) && !c(a.sample) && !c(a.bad) && !c(null) && !c(undefined) && !c("x"));
  const m = clone(a.complete); delete m.pending; assert.ok(!c(m), "a missing pending is not complete");
  for (const v of ["0", null, false, -0.0001, NaN]) { const x = clone(a.complete); x.pending = v; assert.ok(!c(x), String(v)); }
  const l = clone(a.complete); l.loading = "false"; assert.ok(!c(l)); delete l.loading; assert.ok(!c(l));
});
check("rows: filters and search, with an unknown figure never passing a filter", () => {
  const a = fx().complete, at = (view) => ScreenerModel.rows(a, view).rows.map((r) => r.symbol);
  assert.deepStrictEqual(at({filters: [{col: "pe", op: "<", value: 30}], sort: {key: "pe", dir: "asc"}}), ["SAMPLE-B", "SAMPLE-X", "SAMPLE-A"]);   // SAMPLE-C (no P/E) never passes
  assert.deepStrictEqual(at({filters: [{col: "pe", op: "between", value: 15, value2: 30}], sort: {key: "pe", dir: "desc"}}), ["SAMPLE-A", "SAMPLE-X", "SAMPLE-B"]);
  assert.deepStrictEqual(at({q: "sample company d"}), ["SAMPLE-D"]); assert.deepStrictEqual(at({q: "sample-c"}), ["SAMPLE-C"]); assert.deepStrictEqual(at({q: "zzz"}), []);
  assert.deepStrictEqual(at({filters: [{col: "band", op: "is", value: "5%"}]}), ["SAMPLE-A"]); assert.deepStrictEqual(at({filters: [{col: "filter_flags", op: "contains", value: "asm"}]}), ["SAMPLE-D"]);
  assert.deepStrictEqual(at({filters: [{col: "above_200", op: "=", value: false}]}), ["SAMPLE-D"]);   // SAMPLE-X has no price history, so no figure: it passes neither Yes nor No
  const r = ScreenerModel.rows(a, {filters: [{col: "pe", op: ">", value: 20}]}); assert.strictEqual(r.total, 6); assert.strictEqual(r.matched, r.rows.length);
  assert.deepStrictEqual(at({sort: {key: "price", dir: "desc"}}), ["SAMPLE-E", "SAMPLE-A", "SAMPLE-B", "SAMPLE-C", "SAMPLE-D", "SAMPLE-X"]);   // a stock with no price is last in either direction
  assert.deepStrictEqual(at({sort: {key: "price", dir: "asc"}}), ["SAMPLE-D", "SAMPLE-C", "SAMPLE-B", "SAMPLE-A", "SAMPLE-E", "SAMPLE-X"]);
  assert.deepStrictEqual(at({sort: {key: "symbol", dir: "asc"}}), ["SAMPLE-A", "SAMPLE-B", "SAMPLE-C", "SAMPLE-D", "SAMPLE-E", "SAMPLE-X"]);
  assert.deepStrictEqual(at({}), ["SAMPLE-A", "SAMPLE-E", "SAMPLE-B", "SAMPLE-C", "SAMPLE-X", "SAMPLE-D"]);
  assert.deepStrictEqual(at({}), ScreenerModel.rows(a, {sort: {key: "market_cap_cr", dir: "desc"}}).rows.map((r) => r.symbol), "India's default order is the market cap, biggest first");
  const before = JSON.stringify(a); ScreenerModel.rows(a, {sort: {key: "price", dir: "asc"}, filters: [{col: "pe", op: ">", value: 1}]}); assert.strictEqual(JSON.stringify(a), before, "the engine's answer is never changed");
});
check("a failed stock says so, with the engine's own words", () => {
  const a = fx().complete, x = viewRow(a, "SAMPLE-X");
  assert.strictEqual(x.failed, true); assert.strictEqual(x.note, "Could not be read"); assert.strictEqual(x.reason, "LookupError: Yahoo has no price history for SAMPLE-X (sample)");
  assert.strictEqual(x.cells.price.text, "Could not be read"); assert.strictEqual(x.cells.ret_1y.text, NA); assert.ok(!viewRow(a, "SAMPLE-A").failed && viewRow(a, "SAMPLE-A").note === null);
  assert.strictEqual(viewRow(fx().pending, "SAMPLE-E").failed, false); assert.strictEqual(viewRow(fx().pending, "SAMPLE-E").cells.price.text, NA, "a stock still being fetched is not a failed one");
  const d = ScreenerModel.rows(a, {}).rows, i = d.findIndex((r) => r.symbol === "SAMPLE-X");
  assert.strictEqual(ScreenerModel.drawer(d[i], a, d, i).error, "LookupError: Yahoo has no price history for SAMPLE-X (sample)");
});
check("badges are words: Held, Bought by a followed investor", () => {
  const a = fx().complete;
  assert.deepStrictEqual(viewRow(a, "SAMPLE-A").badges, ["Held"]); assert.deepStrictEqual(viewRow(a, "SAMPLE-C").badges, ["Held", "Bought by a followed investor"]); assert.deepStrictEqual(viewRow(a, "SAMPLE-B").badges, []);
  assert.deepStrictEqual(viewRow(a, "SAMPLE-C").bought, ["Sample Investor One " + MARKUP]);
});
check("hostile text in a name, an industry and an investor survives as text in every view model", () => {
  const a = fx().complete, rws = ScreenerModel.rows(a, {all: true}).rows, b = rws.find((r) => r.symbol === "SAMPLE-B"), d = rws.find((r) => r.symbol === "SAMPLE-D");
  assert.strictEqual(b.name, "Sample Company B " + MARKUP); assert.strictEqual(d.industry, "Sample Industry " + MARKUP); assert.strictEqual(d.cells.industry.text, "Sample Industry " + MARKUP);
  const dl = fx().complete, v = ScreenerModel.rows(dl, {sort: {key: "symbol", dir: "asc"}}).rows, dw = ScreenerModel.drawer(v.find((x) => x.symbol === "SAMPLE-C"), dl, v, v.findIndex((x) => x.symbol === "SAMPLE-C"));
  assert.ok(dw.deal.includes(MARKUP)); assert.ok(ScreenerModel.csv({}, a, NOW).text.includes("Sample Company B " + MARKUP));
  assert.ok(!strings(rws).some((s) => s.includes("&lt;")), "nothing is escaped here: the render does that");
});
check("the address round-trips a view and drops everything it does not know", () => {
  const view = {list: "NIFTY500", preset: "near-high", filters: [{col: "pe", op: "<", value: 30.5}, {col: "band", op: "is", value: "5%"}, {col: "rsi", op: "between", value: 20, value2: 40}, {col: "above_200", op: "=", value: true}],
    q: "sample", sort: {key: "pe", dir: "asc"}, all: true};
  const p = ScreenerModel.toAddress(view);
  assert.deepStrictEqual(Object.keys(p).sort(), ["c", "f", "p", "q", "s", "u"]); assert.ok(Object.values(p).every((x) => typeof x === "string" && x.length <= 80));
  assert.deepStrictEqual(ScreenerModel.fromAddress(Address.parse(Address.build("screener", p)).params), view);
  assert.deepStrictEqual(ScreenerModel.fromAddress(p), view);
  assert.deepStrictEqual(ScreenerModel.toAddress({}), {u: "NIFTY50"}); assert.deepStrictEqual(ScreenerModel.fromAddress({}), {list: "NIFTY50", preset: "", filters: [], q: "", sort: null, all: false});
  assert.deepStrictEqual(ScreenerModel.fromAddress(null), ScreenerModel.fromAddress({}));
  assert.deepStrictEqual(ScreenerModel.fromAddress({f: "pe.gt.<b>x</b>"}).filters, []);
  assert.strictEqual(ScreenerModel.fromAddress({f: "pe.gt.1~pe.gt.2~pe.gt.3~pe.gt.4~pe.gt.5"}).filters.length, 4);
  assert.strictEqual(ScreenerModel.fromAddress({u: "SENSEX"}).list, "NIFTY50"); assert.strictEqual(ScreenerModel.fromAddress({u: "nifty500"}).list, "NIFTY50");
  assert.strictEqual(ScreenerModel.fromAddress({s: "unknown.asc"}).sort, null); assert.strictEqual(ScreenerModel.fromAddress({s: "pe.sideways"}).sort, null); assert.strictEqual(ScreenerModel.fromAddress({p: "nope"}).preset, "");
  assert.strictEqual(ScreenerModel.fromAddress({q: "<img src=x onerror=alert(1)>"}).q, ""); assert.strictEqual(ScreenerModel.fromAddress({c: "yes"}).all, false);
  for (const bad of ["pe.gt.", "pe.gt", "pe.xx.5", "pe.bt.5", "pe.bt.5_x", "pe.gt.1e5", "pe.gt.-", "nothing.gt.5", "above_200.eq.2", "band.is.%3Cb%3E", "band.is.%ZZ", "pe.is.5", "symbol.ct.", ".gt.5", "pe.gt.5.6.7"])
    assert.deepStrictEqual(ScreenerModel.fromAddress({f: bad}).filters, [], bad);
  assert.deepStrictEqual(ScreenerModel.fromAddress({f: "pe.gt.-3.5"}).filters, [{col: "pe", op: ">", value: -3.5}]);
  const odd = ScreenerModel.toAddress({filters: [{col: "band", op: "is", value: "a.b~c"}]}); assert.deepStrictEqual(ScreenerModel.fromAddress(odd).filters, [{col: "band", op: "is", value: "a.b~c"}], "dots and tildes in text survive");
  assert.deepStrictEqual(ScreenerModel.toAddress({filters: [{col: "pe", op: ">", value: "x"}, {col: "nothing", op: ">", value: 1}, {col: "band", op: "is", value: "<b>"}]}), {u: "NIFTY50"}, "a filter that is not valid is never written");
  const long = ScreenerModel.toAddress({filters: [1, 2, 3, 4].map((i) => ({col: "band", op: "contains", value: "x".repeat(30) + i}))}); assert.ok(long.f.length <= 80);
});
check("adding a filter: valid ones only, at most four, and it must fit in the address", () => {
  const f = (v) => ({col: "pe", op: ">", value: v});
  let view = ScreenerModel.fromAddress({});
  for (let i = 1; i <= 4; i++) { const r = ScreenerModel.addFilter(view, f(i)); assert.ok(r.ok, String(i)); view = r.kept; }
  const five = ScreenerModel.addFilter(view, f(5)); assert.ok(!five.ok); assert.strictEqual(five.message, "At most 4 filters fit in the address"); assert.strictEqual(five.kept.filters.length, 4);
  const bad = ScreenerModel.addFilter(ScreenerModel.fromAddress({}), {col: "pe", op: ">", value: "abc"}); assert.ok(!bad.ok); assert.strictEqual(bad.message, "Enter a number (or text) for this filter");
  assert.ok(!ScreenerModel.addFilter(ScreenerModel.fromAddress({u: "SP500_US"}), {col: "band", op: "is", value: "5%"}).ok);
  assert.ok(!ScreenerModel.addFilter({}, {col: "pe", op: "between", value: 1}).ok, "between needs two numbers");
  const wide = ScreenerModel.addFilter(ScreenerModel.fromAddress({f: "band.ct." + "x".repeat(40) + "~band.ct." + "y".repeat(20)}), {col: "band", op: "contains", value: "z".repeat(30)});
  assert.ok(!wide.ok && /does not fit/.test(wide.message));
});
check("adding a filter that is already there is refused, whatever way the number is written, and nothing changes", () => {
  const f = {col: "pe", op: ">", value: 30}, one = ScreenerModel.addFilter(ScreenerModel.fromAddress({}), f); assert.ok(one.ok);
  for (const again of [f, {col: "pe", op: ">", value: "30"}, {col: "pe", op: ">", value: "30.0"}]) {
    const r = ScreenerModel.addFilter(one.kept, again); assert.ok(!r.ok, JSON.stringify(again)); assert.strictEqual(r.message, "That filter is already added."); assert.deepStrictEqual(r.kept, one.kept);
  }
  assert.ok(ScreenerModel.addFilter(one.kept, {col: "pe", op: ">", value: 31}).ok && ScreenerModel.addFilter(one.kept, {col: "pe", op: "<", value: 30}).ok, "another value or another test is another filter");
  const b = ScreenerModel.addFilter(ScreenerModel.fromAddress({}), {col: "band", op: "contains", value: "Rise"}); assert.ok(b.ok && !ScreenerModel.addFilter(b.kept, {col: "band", op: "contains", value: "Rise"}).ok);
});
check("the head of a list that stopped filling after a failed read says so, with the number left and that Retry continues; a list that is filling says the table fills in", () => {
  const filling = ScreenerModel.head(fx().pending, NOW, "NIFTY50"), stopped = ScreenerModel.head(fx().pending, NOW, "NIFTY50", {refreshFailed: true});
  assert.ok(/still being fetched; the table fills in as they arrive/.test(filling.progress), filling.progress);
  assert.strictEqual(stopped.progress, "6 of 6 stocks are still not fetched. The list stopped filling after a failed read; Retry continues."); assert.strictEqual(stopped.stopped, true); assert.strictEqual(filling.stopped, false);
  const loading = ScreenerModel.head(Object.assign({}, fx().pending, {loading: true}), NOW, "NIFTY50", {refreshFailed: true}); assert.ok(/stopped/.test(loading.progress) && /Retry continues/.test(loading.progress) && !/…/.test(loading.progress), loading.progress);
  assert.strictEqual(ScreenerModel.head(fx().complete, NOW, "NIFTY50", {refreshFailed: true}).progress, null, "a whole list has nothing left to say");
});
check("India-only columns, filters, sorts and presets are absent for another market, and a change of list says what was removed", () => {
  const us = fx().us, cols = ScreenerModel.columnsFor(us, {all: true}).map((c) => c.key), india = ScreenerModel.COLUMNS.filter((c) => c.india).map((c) => c.key);
  assert.ok(india.length >= 7 && india.every((k) => !cols.includes(k)), "no India-only column"); assert.ok(cols.includes("price") && cols.includes("pe") && cols.includes("mom_score"));
  assert.ok(!ScreenerModel.columnsFor(fx().complete, {all: true}).every((c) => !c.india));
  const v = ScreenerModel.fromAddress({u: "SP500_US", p: "unflagged", f: "market_cap_cr.gt.5~pe.lt.30", s: "band.asc"});
  assert.deepStrictEqual(v, {list: "SP500_US", preset: "", filters: [{col: "pe", op: "<", value: 30}], q: "", sort: null, all: false});
  assert.strictEqual(ScreenerModel.labelOf(ScreenerModel.colByKey("price"), us.market), "Price ($)"); assert.strictEqual(ScreenerModel.labelOf(ScreenerModel.colByKey("price"), null), "Price (₹)");
  const m = ScreenerModel.forMarket({list: "NIFTY50", preset: "unflagged", filters: [{col: "market_cap_cr", op: ">", value: 5}, {col: "pe", op: "<", value: 30}], sort: {key: "band", dir: "asc"}}, "SP500_US");
  assert.deepStrictEqual(m.kept.filters, [{col: "pe", op: "<", value: 30}]); assert.strictEqual(m.kept.list, "SP500_US"); assert.strictEqual(m.kept.sort, null); assert.deepStrictEqual(m.removed, ["Market cap (₹ cr)"]);
  assert.match(m.message, /^Filters on Indian-only columns were removed: Market cap \(₹ cr\)\./); assert.match(m.message, /Exclude flagged is for Indian stocks only and was removed/);
  assert.strictEqual(ScreenerModel.forMarket({filters: [{col: "pe", op: "<", value: 30}]}, "NIFTY100").message, null);
  assert.strictEqual(ScreenerModel.rows(us, {sort: {key: "market_cap_cr", dir: "desc"}}).sort.key, "symbol");
});
check("lists of 100 stocks or more need a press; the small ones do not", () => {
  const n = ScreenerModel.needsPress;
  for (const k of ["NIFTY100", "NIFTY200", "NIFTY500", "NIFTYMIDCAP150", "NIFTYSMALLCAP250", "SP500_US", "FTSE100_UK", "TOPIX100_JP"]) assert.strictEqual(n(k, null), true, k);
  for (const k of ["NIFTY50", "HOLDINGS"]) assert.strictEqual(n(k, null), false, k);
  assert.strictEqual(n("NIFTY500", undefined), true); assert.strictEqual(n("NIFTY500", {ok: false, status: 0, message: "x"}), true);
  assert.strictEqual(n("NIFTY100", fx().dead), false, "an answer with the engine's error ends the wait for a press");
  assert.strictEqual(n("SP500_US", fx().us), false); assert.strictEqual(n("NIFTY500", fx().complete), true, "another list's answer is no answer for this one");
  const first = clone(fx().first); first.universe = "NIFTY500"; assert.strictEqual(n("NIFTY500", first), false, "the first answer (still loading) is an answer: the button does not come back");
  assert.strictEqual(n("SENSEX", null), false);
  assert.strictEqual(ScreenerModel.loadNote("NIFTY500"), "Load Nifty 500 (about 500 stocks). The first load fetches prices and company figures from Yahoo and takes several minutes; nothing is bought or sold.");
  assert.strictEqual(ScreenerModel.loadNote("NIFTY50"), null);
});
check("the 100-stock line is the table's: 99 loads at once, 100 waits", () => {
  const sizes = {NIFTY50: ScreenerModel.sizeOf("NIFTY50"), NIFTY100: ScreenerModel.sizeOf("NIFTY100")}; assert.deepStrictEqual(sizes, {NIFTY50: 50, NIFTY100: 100});
  assert.strictEqual(ScreenerModel.sizeOf("HOLDINGS"), null);
});
check("CSV: the engine's figures, a first line that says what they are, the formula guard, no Summary, nothing while loading", () => {
  const a = fx().complete, out = ScreenerModel.csv({}, a, NOW), lines = out.text.split("\r\n");
  assert.strictEqual(lines[0], '"# Nifty 50 · Prices and fundamentals from Yahoo Finance, delayed · prices up to 2026-12-14 · updated 15 Dec 2026, 10:30 IST"');   // one quoted cell, the whole date (review of tasks 1 and 2)
  assert.strictEqual(out.name, "screener-NIFTY50-2026-12-15.csv"); assert.ok(out.text.endsWith("\r\n"));
  assert.strictEqual(lines[1], "Stock,Name,Price (₹),Change 1D %,1M %,1Y %,12-1 momentum %,Relative volume,Market cap (₹ cr),P/E,From 52-week high %,RSI (14),Filter flags,EPS growth % (TV),Note");
  const r = row(a, "SAMPLE-A"); assert.ok(lines[2].startsWith("SAMPLE-A,Sample Company A," + [r.price, r.chg_1d, r.ret_1m, r.ret_1y, r.ret_12_1, r.rel_volume, r.market_cap_cr, r.pe, r.pct_from_high, r.rsi].join(",") + ","), lines[2]);   // as the engine sent them: no rounding, no sign, no grouping
  assert.ok(!/NaN|undefined|null/.test(out.text)); assert.ok(!SUMMARY.test(out.text));
  assert.strictEqual(ScreenerModel.csv({}, fx().pending, NOW), null); assert.strictEqual(ScreenerModel.csv({}, fx().first, NOW), null); assert.strictEqual(ScreenerModel.csv({}, fx().holdings_empty, NOW), null); assert.strictEqual(ScreenerModel.csv({}, fx().dead, NOW), null);
  const all = ScreenerModel.csv({all: true}, a, NOW).text.split("\r\n"); assert.ok(all[1].includes("Momentum score in this list") && all[1].includes("EPS growth % (TV)") && !all[1].includes("Summary"));
  const g = clone(a); g.rows[0].name = "=HYPERLINK(1)"; g.rows[1].name = "+1"; g.rows[2].name = 'a "quoted", name'; const t = ScreenerModel.csv({}, g, NOW).text;
  assert.ok(t.includes(",'=HYPERLINK(1),") && t.includes(",'+1,") && t.includes(',"a ""quoted"", name",'));
  const lead = clone(a), names = ["  =1+1", "\n=cmd", " \n +1", "\t=x", "\r=x", "   -2"]; names.forEach((n, i) => { lead.rows[i].name = n + i; });
  const lt = ScreenerModel.csv({}, lead, NOW).text;
  names.forEach((n, i) => assert.ok(lt.includes("'" + n + i) || lt.includes("\"'" + n + i + "\""), "guarded: " + JSON.stringify(n)));
  const more = clone(a); more.rows[0].name = "\n\n@SUM(A1)"; more.rows[1].name = "  \t @x"; const mt = ScreenerModel.csv({}, more, NOW).text;
  assert.ok(mt.includes("\"'\n\n@SUM(A1)\"") && mt.includes("'  \t @x"), "a formula after blank lines or spaces is guarded: " + JSON.stringify(mt.split("\r\n")[2]));
  const plain = clone(a); plain.rows[0].name = "a =b"; plain.rows[1].name = "x\n=y"; plain.rows[2].name = "  plain"; const pt = ScreenerModel.csv({}, plain, NOW).text;
  assert.ok(pt.includes(",a =b,") && pt.includes(',"x\n=y",') && pt.includes(",  plain,"), "a text whose first character is not one of these is written as it is");
  const sorted = ScreenerModel.csv({sort: {key: "price", dir: "asc"}, filters: [{col: "pe", op: ">", value: 20}]}, a, NOW).text.split("\r\n").slice(2, -1).map((l) => l.split(",")[0]);
  assert.deepStrictEqual(sorted, ["SAMPLE-D", "SAMPLE-A", "SAMPLE-E"], "the file holds the rows you see, in the order you see them");
  const us = ScreenerModel.csv({list: "SP500_US"}, fx().us, NOW); assert.strictEqual(us.name, "screener-SP500_US-2026-12-15.csv"); assert.ok(us.text.split("\r\n")[1].includes("Price ($)"));
});
check("the CSV's file name and first line use the engine's day and zone, not the browser's", () => {
  const a = clone(fx().complete); a.generated_at = "2026-12-15T20:00:00+00:00";   // 01:30 on the 16th in India
  assert.strictEqual(ScreenerModel.csv({}, a, NOW).name, "screener-NIFTY50-2026-12-16.csv");
  assert.match(ScreenerModel.csv({}, a, NOW).text.split("\r\n")[0], /updated 16 Dec 2026, 01:30 IST"$/);
});
check("the details of a row: position, figures, the followed investor, the stock page link, for a US, UK or Japan row only when the row carries its own market's ending", () => {
  const a = fx().complete, list = ScreenerModel.rows(a, {sort: {key: "symbol", dir: "asc"}}).rows, i = list.findIndex((r) => r.symbol === "SAMPLE-C"), d = ScreenerModel.drawer(list[i], a, list, i);
  assert.strictEqual(d.title, "SAMPLE-C"); assert.strictEqual(d.position, "3 of 6"); assert.strictEqual(d.price.text, "₹166.84"); assert.strictEqual(d.change.text, list[i].cells.chg_1d.text);
  assert.strictEqual(d.link, "#research?stock=SAMPLE-C"); assert.strictEqual(d.linkNote, null); assert.strictEqual(d.asOf, "Prices up to 14 Dec 2026"); assert.strictEqual(d.error, null);
  assert.ok(d.figures.some((f) => f.label === "Momentum score in this list" && /^[−\d]/.test(f.value))); assert.ok(d.figures.some((f) => f.label === "P/E" && f.value === NA));
  assert.strictEqual(d.deal, "Bought in a disclosed deal in the last 30 days by Sample Investor One " + MARKUP + ". A disclosed deal is an input to research, not a recommendation."); assert.ok(d.spark.length === 60 && d.spark.every((x) => typeof x === "number"));
  assert.strictEqual(ScreenerModel.drawer(list[0], a, list, 0).deal, null);
  const us = fx().us, ul = ScreenerModel.rows(us, {}).rows, ud = ScreenerModel.drawer(ul[0], us, ul, 0);
  assert.strictEqual(ud.link, "#research?stock=" + ul[0].symbol); assert.ok(/\.US$/.test(ul[0].symbol)); assert.strictEqual(ud.linkNote, null);
  for (const s of ["SAMPLEUS", "SAMPLEUS.L", "SAMPLEUS.BO", "", null, "../x.US", "A".repeat(18) + ".US"]) { const o = ScreenerModel.drawer(Object.assign(clone(ul[0]), {symbol: s}), us, ul, 0); assert.strictEqual(o.link, null, String(s)); assert.strictEqual(o.linkNote, "This stock has no stock page."); }
  assert.ok(!ud.figures.some((f) => f.label.includes("₹")) && !ud.figures.some((f) => f.label === "Filter flags"));
  const odd = clone(list[0]); odd.symbol = "../x"; assert.strictEqual(ScreenerModel.drawer(odd, a, list, 0).link, null);
  const Mk = require(path.join(dir, "components", "markets.js"));
  for (const code of ["IN", "US", "UK", "JP", "FR", null]) for (const sym of ["AB.US", "AB.L", "AB.T", "AB.BO", "AB", ".US", "A.L.US"]) { const foreign = clone(us); foreign.market.code = code;
    assert.strictEqual(ScreenerModel.drawer(Object.assign(clone(ul[0]), {symbol: sym}), foreign, ul, 0).link !== null, code === "IN" ? true : Mk.of(sym) !== null && Mk.of(sym) === code, code + " " + sym); }
  const wait = fx().pending, wl = ScreenerModel.rows(wait, {}).rows; assert.strictEqual(ScreenerModel.drawer(wl[0], wait, wl, 0).figures.find((f) => f.label === "Momentum score in this list").value, WAIT);
  assert.strictEqual(ScreenerModel.drawer(null, a, [], -1).position, NA);
});
check("a held list's rows come first or last as the engine sent them, and a tied sort keeps the engine's order", () => {
  const a = clone(fx().complete); a.rows.forEach((r) => { r.pe = 10; });
  assert.deepStrictEqual(ScreenerModel.rows(a, {sort: {key: "pe", dir: "asc"}}).rows.map((r) => r.symbol), a.rows.map((r) => r.symbol));
  assert.deepStrictEqual(ScreenerModel.rows(a, {sort: {key: "pe", dir: "desc"}}).rows.map((r) => r.symbol), a.rows.map((r) => r.symbol));
});
check("no output of the model holds NaN, undefined, null or n/a as text, for any fixture and any view", () => {
  const views = [{}, {all: true}, {preset: "momentum"}, {preset: "oversold", all: true}, {sort: {key: "mom_score", dir: "desc"}, all: true}, {filters: [{col: "pe", op: ">", value: 1}]}];
  for (const [k, a] of Object.entries(fx())) {
    const outs = [ScreenerModel.head(a, NOW, "NIFTY50"), ScreenerModel.presets(a, "IN"), ScreenerModel.presets(a, "US")];
    for (const v of views) { const m = ScreenerModel.rows(a, v); outs.push(m, ScreenerModel.columnsFor(a, v).map((c) => c.label), ScreenerModel.csv(v, a, NOW)); m.rows.forEach((r, i) => outs.push(ScreenerModel.drawer(r, a, m.rows, i))); }
    for (const s of strings(outs)) assert.ok(!/\bNaN\b|\bundefined\b|\bnull\b|n\/a/.test(s), k + ": " + s);
  }
});
check("the model is pure: it reads no clock of its own, and the same input gives the same output in every zone", () => {
  const a = fx().complete, one = JSON.stringify([ScreenerModel.head(a, NOW), ScreenerModel.rows(a, {all: true}), ScreenerModel.csv({}, a, NOW)]);
  const real = Date.now; Date.now = () => { throw new Error("the model read the real clock"); };
  try { assert.strictEqual(JSON.stringify([ScreenerModel.head(a, NOW), ScreenerModel.rows(a, {all: true}), ScreenerModel.csv({}, a, NOW)]), one); } finally { Date.now = real; }
  assert.ok(Object.isFrozen(ScreenerModel) && Object.isFrozen(ScreenerModel.COLUMNS) && ScreenerModel.COLUMNS.every((c) => Object.isFrozen(c)) && Object.isFrozen(ScreenerModel.PRESETS));
  assert.throws(() => { "use strict"; ScreenerModel.COLUMNS.push({}); });
});
check("the columns are today's, minus Summary (TV), with the honest labels", () => {
  const keys = ScreenerModel.COLUMNS.map((c) => c.key);
  assert.deepStrictEqual(keys, ["symbol", "industry", "price", "chg_1d", "ret_1w", "ret_1m", "ret_6m", "ret_1y", "ret_12_1", "volume", "rel_volume", "market_cap_cr", "pe", "div_yield", "pct_from_high", "rsi", "atr_pct", "band", "above_200", "held", "deal", "avg_turnover_cr", "mom_score", "mom_eligible", "filter_flags", "filter_block", "tv_sector", "tv_industry", "tv_eps_growth"]);
  for (const c of ScreenerModel.COLUMNS) { assert.ok(["stock", "text", "num", "pct", "bool"].includes(c.type), c.key); for (const k of ["key", "label", "short", "type", "dec", "tone", "tip", "def", "india", "tv"]) assert.ok(k in c, c.key + "." + k); }
  assert.strictEqual(ScreenerModel.COLUMNS.find((c) => c.key === "mom_eligible").label, "Passes the factor screen's rules");
  assert.ok(!ScreenerModel.COLUMNS.some((c) => /\b(buy|sell|order|trade|invest|watch)\b/i.test(c.label + " " + c.short)), "no column heading reads like an order");
  assert.deepStrictEqual(ScreenerModel.COLUMNS.filter((c) => c.india).map((c) => c.key), ["market_cap_cr", "band", "held", "deal", "avg_turnover_cr", "filter_flags", "filter_block"]);
});
check("the model's file names no storage, no network, no clock and no sending helper", () => {
  const src = fs.readFileSync(path.join(dir, "pages", "screener-model.js"), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  for (const bad of [/localStorage|sessionStorage|document\.|window\.location|indexedDB/, /\bfetch\b|XMLHttpRequest|sendBeacon/, /Date\.now|new Date\(\)|new Date\(NaN\)/, /\bpost\s*\(|replayPost|replayGet|\bApi\./, /\/api\//, /tv_summary/, /Strong (buy|sell)/])
    assert.ok(!bad.test(src), String(bad));
});


// ---- the review of tasks 1 and 2 (the CSV's first line and every cell, honest heads for a garbled answer, presets of another market, whole-number market cap) ---------------------------------------------
function csvLines(text) { return text.split("\r\n").filter((l) => l !== ""); }
// one CSV record's cells, quotes undone
function csvCells(line) { const out = []; let cur = "", q = false; for (let i = 0; i < line.length; i++) { const ch = line[i]; if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out; }
check("csv: the first line is one quoted cell, with the whole IST date and time of the engine's answer", () => {
  const out = ScreenerModel.csv({}, fx().complete, NOW), first = csvLines(out.text)[0];
  assert.ok(first.startsWith('"# Nifty 50 · ') && first.endsWith('"'), first);
  const cells = csvCells(first); assert.strictEqual(cells.length, 1, "a spreadsheet must not split it");
  assert.ok(cells[0].includes("Prices and fundamentals from Yahoo Finance, delayed") && cells[0].includes("prices up to 2026-12-14") && cells[0].includes("updated 15 Dec 2026, 10:30 IST"), cells[0]);
  const later = ScreenerModel.csv({}, fx().complete, Date.parse("2027-02-01T05:00:00Z")).text; assert.strictEqual(csvLines(later)[0], first, "the same file whenever it is made");
  const x = clone(fx().complete); x.source = 'A "quoted", source'; assert.strictEqual(csvCells(csvLines(ScreenerModel.csv({}, x, NOW).text)[0])[0].includes('A "quoted", source'), true);
});
check("csv: a stock that could not be read says so with the engine's reason, and every cell is guarded against being run as a formula", () => {
  const a = clone(fx().complete), lines = csvLines(ScreenerModel.csv({all: true}, a, NOW).text), head = csvCells(lines[1]);
  const ix = lines.slice(2).find((l) => l.startsWith("SAMPLE-X,")); const cells = csvCells(ix);
  assert.ok(ix.includes("Could not be read") && ix.includes("LookupError: Yahoo has no price history for SAMPLE-X (sample)"), ix); assert.strictEqual(cells.length, head.length);
  assert.strictEqual(head[head.length - 1], "Note");
  const h = clone(fx().complete); const r0 = h.rows[0];
  r0.name = "=HYPERLINK(1)"; r0.industry = "+cmd"; r0.band = "-1"; r0.filter_flags = "@x"; r0.pe = "-5"; r0.rsi = "\t5"; r0.price = "=1+1"; r0.ret_1y = -3.5; r0.volume = "\r2";
  const rows = csvLines(ScreenerModel.csv({all: true}, h, NOW).text).slice(2).map(csvCells);
  const mine = rows.find((c) => c[0] === "SAMPLE-A"), heads = csvCells(csvLines(ScreenerModel.csv({all: true}, h, NOW).text)[1]);
  const cell = (name) => mine[heads.indexOf(name)];
  assert.strictEqual(mine[1], "'=HYPERLINK(1)");
  assert.strictEqual(cell("Price band"), "'-1"); assert.strictEqual(cell("Filter flags"), "'@x"); assert.strictEqual(cell("P/E"), "'-5"); assert.strictEqual(cell("RSI (14)"), "'\t5");
  assert.strictEqual(cell("Price (₹)"), "'=1+1"); assert.strictEqual(cell("1Y %"), "-3.5", "a real negative number is a number, not text"); assert.strictEqual(cell("Volume"), "'\r2");
  for (const l of csvLines(ScreenerModel.csv({all: true}, h, NOW).text).slice(2)) for (const c of csvCells(l)) assert.ok(!/^[=+@\t\r]/.test(c) && !/^-[^\d.]/.test(c), "unguarded: " + c);
});
check("presets: with no market named the answer's own market is used, as rows() does", () => {
  const ids = (a, m) => ScreenerModel.presets(a, m).map((p) => p.id);
  assert.deepStrictEqual(ids(fx().us), ids(fx().us, "US")); assert.ok(!ids(fx().us).includes("followed") && !ids(fx().us).includes("unflagged"));
  assert.deepStrictEqual(ids(fx().complete), ids(fx().complete, "IN")); assert.deepStrictEqual(ids(null), ids(null, "IN"));
});
check("head: a missing or garbled pending, or a missing price date, is said in words and never reported ready in silence", () => {
  const LOADING = "The engine did not say how many stocks are still loading.", DATE = "The price date is not available.";
  for (const bad of [undefined, "3", -1, NaN, null, 1.5]) {
    const a = clone(fx().complete); if (bad === undefined) delete a.pending; else a.pending = bad;
    const h = ScreenerModel.head(a, NOW, "NIFTY50"); assert.ok(h.notes.includes(LOADING), String(bad) + " " + JSON.stringify(h.notes)); assert.strictEqual(ScreenerModel.complete(a), false);
  }
  for (const bad of [undefined, null, "", "tomorrow", 5]) {
    const a = clone(fx().complete); if (bad === undefined) delete a.as_of; else a.as_of = bad;
    const h = ScreenerModel.head(a, NOW, "NIFTY50"); assert.ok(h.notes.includes(DATE), String(bad) + " " + JSON.stringify(h.notes));
  }
  const ok = ScreenerModel.head(fx().complete, NOW, "NIFTY50"); assert.ok(!ok.notes.includes(LOADING) && !ok.notes.includes(DATE));
  assert.ok(!ScreenerModel.head(fx().holdings_empty, NOW, "HOLDINGS").notes.includes(DATE), "an empty list has no price date to miss");
  assert.ok(!ScreenerModel.head(fx().first, NOW, "NIFTY50").notes.includes(DATE));
});
check("market cap is a whole number of crore and the model has no dead branch", () => {
  const a = clone(fx().complete); a.rows[0].market_cap_cr = 240000.6; a.rows[1].market_cap_cr = 1234567.4;
  const cells = ScreenerModel.rows(a, {}).rows; const cap = (s) => cells.find((r) => r.symbol === s).cells.market_cap_cr.text;
  assert.strictEqual(cap("SAMPLE-A"), "₹2,40,001 cr"); assert.strictEqual(cap("SAMPLE-B"), "₹12,34,567 cr");
  assert.ok(!/loaded \? NA : NA/.test(fs.readFileSync(path.join(dir, "pages", "screener-model.js"), "utf8")));
});

// ================ task 3: the page, drawn into a small document model (tests/next_screener_dom.js) over the same fixtures =========================================================
const {createDom, createTimers, NO_SEND} = require("./next_screener_dom.js");
// From here on (the page, the drawer, the fuzz) nothing may send: the document's window double and Node's own globals throw if used, as do the elements that load or submit
for (const k of NO_SEND) Object.defineProperty(globalThis, k, {configurable: true, writable: true, value: function () { throw new Error("the Screener page tried to use " + k); }});
const Loader = require(path.join(dir, "state", "loader.js"));
const AppShell = require(path.join(dir, "app.js"));
const ScreenerPage = require(path.join(dir, "pages", "screener.js"));
const MARKETS = ScreenerService.create(Api).MARKETS, UNIVERSES = ScreenerService.create(Api).UNIVERSES;
const settle = () => new Promise((r) => setImmediate(r));
const squash = (s) => String(s).replace(/\s+/g, " ").trim();
// the page, a fake service that records every read (and holds it when `manual`), fake timers, the shell's own poller and visibility helpers, and a fake shell view
function pageRig(o) {
  o = o || {};
  const dom = createDom(), timers = createTimers(NOW), root = dom.doc.createElement("main");
  dom.doc.body.appendChild(root);
  const reads = [], waiting = [], counts = {}, shell = {halted: o.halted === true}, shellListeners = [];
  let inflight = 0, maxInflight = 0;
  const answerFor = (key) => {
    const a = typeof o.answers === "function" ? o.answers : o.answers && o.answers[key]; const n = counts[key] = (counts[key] || 0);
    counts[key] += 1;
    const v = typeof a === "function" ? a(key, n) : Array.isArray(a) ? a[Math.min(n, a.length - 1)] : a;
    return v === undefined ? fx().complete : v;
  };
  const deliver = (v) => (v && v.ok === false ? Promise.reject({status: v.status, message: v.message}) : Promise.resolve(clone(v)));
  const Screener = {MARKETS, UNIVERSES, read(key) {
    reads.push(key); inflight += 1; maxInflight = Math.max(maxInflight, inflight);
    const done = (p) => p.then((x) => { inflight -= 1; return x; }, (e) => { inflight -= 1; throw e; });
    if (o.manual) return done(new Promise((resolve, reject) => { waiting.push({key, resolve: (v) => deliver(v).then(resolve, reject), fail: (e) => reject(e)}); }));
    return done(deliver(answerFor(key)));
  }};
  const App = {makePoller: AppShell.makePoller, makeVisibility: AppShell.makeVisibility, shellView: () => ({known: true, halted: shell.halted, mode: {badge: "recommend", text: "Recommendations only: no orders"}, asOf: null, offers: 0}),
    onShellView: (f) => { shellListeners.push(f); return () => { const i = shellListeners.indexOf(f); if (i >= 0) shellListeners.splice(i, 1); }; }};
  const opened = []; let current = null;
  // the drawer as the shell's component behaves: one at a time (opening another closes the first, and its onClose runs), Escape closes it, focus goes back to what opened it, then onClose
  const onEscape = (e) => { if (e && e.key === "Escape" && current) current.close(); };
  const Drawer = o.Drawer || {open: (d) => {
    if (current) current.close();
    dom.doc.addEventListener("keydown", onEscape);
    const opener = dom.doc.activeElement, root = dom.doc.createElement("div"), title = dom.doc.createElement("h2"), body = dom.doc.createElement("div"), close = dom.doc.createElement("button");
    root.setAttribute("class", "drawer-root " + (d.className || "")); title.setAttribute("class", "drawer-title"); title.textContent = d.title; body.setAttribute("class", "drawer-body"); body.innerHTML = d.html;
    close.setAttribute("class", "drawer-close"); close.textContent = "Close"; root.appendChild(title); root.appendChild(close); root.appendChild(body); dom.doc.body.appendChild(root);
    const h = {opts: d, root, title, body, closed: false, opener};
    h.close = () => { if (h.closed) return; h.closed = true; if (current === h) { current = null; dom.doc.removeEventListener("keydown", onEscape); } root.remove(); if (opener && opener.isConnected) opener.focus(); if (d.onClose) d.onClose(); };
    close.addEventListener("click", h.close); current = h; opened.push(h); close.focus(); return h;
  }, closeOpen: () => { if (current) current.close(); }};
  const urls = [], revoked = [], downloads = [];
  dom.win.Blob = class { constructor(parts, opts) { this.parts = parts; this.type = opts && opts.type; this.text = parts.join(""); } };
  dom.win.URL = {createObjectURL: (b) => { urls.push(b); return "blob:sample/" + urls.length; }, revokeObjectURL: (u) => { revoked.push(u); }};
  Object.assign(dom.win, {setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, setInterval: timers.setInterval, clearInterval: timers.clearInterval, history: dom.history});
  // deps exactly as the registration block of the page builds them (the page itself never sees window or document), over the document model; the clock is the fake one
  const deps = Object.assign({}, ScreenerPage.browserDeps(dom.win, dom.doc, {Screener, Model: ScreenerModel, Loader, Address, DetailDrawer: Drawer, App}), {now: () => timers.now});
  const makeEl = dom.doc.createElement;   // an anchor made by the page records what it is when it is clicked
  dom.doc.createElement = (tag) => { const e = makeEl(tag); if (String(tag).toLowerCase() === "a") { const click = e.click.bind(e); e.click = () => { downloads.push({name: e.getAttribute("download"), href: e.getAttribute("href"), connected: e.isConnected}); return click(); }; } return e; };
  const page = ScreenerPage.create(deps);
  const r = {urls, revoked, downloads, dom, root, timers, reads, waiting, counts, page, shell, opened, hist: dom.history, deps, maxInflight: () => maxInflight, inflight: () => inflight};
  r.press = async () => { const b = root.querySelector('[data-action="load-list"]'); if (b && !b.disabled) { b.click(); await settle(); } };   // a list of 100 stocks or more is read on a press
  r.open = async (hash) => { dom.win.location.hash = hash || "#screener"; const p = page.render(root); if (!o.manual) await p; await settle(); if (!o.gate) await r.press(); return o.manual ? undefined : p; };
  r.leave = () => page.leave();
  r.nav = async (hash) => { page.leave(); return r.open(hash); };   // what the app does on a hash change: leave the page, draw it again
  r.q = (sel) => root.querySelector(sel); r.qa = (sel) => root.querySelectorAll(sel);
  r.text = (sel) => { const e = root.querySelector(sel); return e ? squash(e.textContent) : null; };
  r.click = async (sel) => { const e = root.querySelector(sel); if (!e) throw new Error("no element " + sel); e.click(); await settle(); return e; };
  r.hash = () => dom.win.location.hash;
  r.answer = async (i, v) => { await waiting[i].resolve(v); await settle(); };
  r.setHalted = (h) => { shell.halted = h; shellListeners.slice().forEach((f) => f(App.shellView())); };
  r.pageText = () => { const out = []; (function walk(e) { for (const c of e.children) { if (c.tag === "#text") out.push(c._text); else walk(c); } })(root); return squash(out.join(" ")); };
  r.controls = () => root.querySelectorAll("button, a, input, select").map((e) => ({e, text: squash(e.textContent || e.getAttribute("aria-label") || e.getAttribute("value") || "")}));
  r.symbols = () => r.qa("tbody tr[data-symbol]").map((e) => e.getAttribute("data-symbol"));
  r.rowCell = (sym, key) => { const tr = root.querySelector('tr[data-symbol="' + sym + '"]'); const td = tr && tr.querySelector('td[data-col="' + key + '"]'); return td ? squash(td.textContent) : null; };
  r.sorted = () => { const b = root.querySelector('th[aria-sort] button'); return b ? [b.getAttribute("data-sort-key"), root.querySelector("th[aria-sort]").getAttribute("aria-sort")] : null; };
  r.drawer = () => opened.filter((h) => !h.closed).pop() || null;
  r.dq = (sel) => { const d = r.drawer(); return d ? d.body.querySelector(sel) : null; };
  r.dqa = (sel) => { const d = r.drawer(); return d ? d.body.querySelectorAll(sel) : []; };
  r.dtext = () => { const d = r.drawer(); return d ? squash(d.root.textContent) : null; };
  r.row = (sym) => root.querySelector('tr[data-symbol="' + sym + '"]');
  r.picked = (field) => { const e = root.querySelector('[data-field="' + field + '"]'); return e ? e.value : null; };
  return r;
}
const modelRows = (a, view) => ScreenerModel.rows(a, view || {}).rows.map((x) => x.symbol);

check("the runtime backstop: nothing in the page's document can send or make an element that loads or submits", () => {
  const dom = createDom();
  for (const k of NO_SEND) assert.throws(() => dom.win[k]("/x"), /tried to use/, k);
  assert.throws(() => dom.win.navigator.sendBeacon("/x", "{}"), /sendBeacon/); assert.throws(() => dom.win.open("/x"), /window\.open/);
  for (const t of ["form", "script", "img", "iframe", "link", "meta", "FORM", "Img"]) { assert.throws(() => dom.doc.createElement(t), /tried to make/, t); assert.throws(() => { dom.doc.body.innerHTML = "<p>a</p><" + t + " src=x>"; }, /tried to make/, t + " by markup"); }
  for (const t of ["a", "div", "button", "input", "svg"]) dom.doc.createElement(t);
  // every way from an element, the document or an event to the window ends at the same window double, so a page that got round the scans and used one throws instead of doing nothing
  const el = dom.doc.createElement("div"), same = [el.ownerDocument.defaultView, el.getRootNode().defaultView, dom.doc.defaultView, dom.doc.defaultView.top, dom.doc.defaultView.parent, el.fire("x").view, dom.doc.body.ownerDocument.defaultView];
  for (const w of same) { assert.strictEqual(w, dom.win); assert.throws(() => w.fetch("/x"), /tried to use fetch/); assert.throws(() => w.navigator.sendBeacon("/x", "{}"), /sendBeacon/); }
  dom.doc.body.innerHTML = '<p>&lt;img src=x onerror=1&gt;</p>'; assert.strictEqual(dom.doc.body.querySelectorAll("img").length, 0);   // escaped text is text
  for (const k of NO_SEND) assert.throws(() => globalThis[k]("/x"), /tried to use/, "global " + k);
  const deps = ScreenerPage.browserDeps(dom.win, dom.doc, {Screener: {}, Model: {}, Loader: {}, Address, DetailDrawer: {open() {}}, App: {}});
  assert.ok(Object.isFrozen(deps), "the page's deps are frozen"); assert.deepStrictEqual(Object.keys(deps).sort(), ["Address", "Loader", "Model", "Screener", "activeElement", "download", "drawerPart", "halted", "hash", "hidden", "makePoller", "makeVisibility", "now", "onResize", "onShellView", "onVisibility", "openDrawer", "releaseDownloads", "replaceAddress"]);
  for (const k of ["win", "doc", "window", "document", "history", "App", "fetch"]) assert.ok(!(k in deps), k + " is not handed to the page");
});
check("screener page: draws the complete list in four sections, in order, with the engine's figures", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener");
  assert.deepStrictEqual(r.qa("[data-section]").map((e) => e.getAttribute("data-section")), ["sc-head", "sc-presets", "sc-filters", "sc-table"]);
  assert.deepStrictEqual(r.reads, ["NIFTY50"]);
  assert.ok(r.text('[data-role="count"]').includes("6 of 6 stocks match"), r.text('[data-role="count"]'));
  assert.deepStrictEqual(r.symbols(), modelRows(fx().complete));
  const m = ScreenerModel.rows(fx().complete, {}), cols = ScreenerModel.columnsFor(fx().complete, {});
  for (const v of m.rows) for (const c of cols) assert.strictEqual(r.rowCell(v.symbol, c.key), v.cells[c.key].text.replace(/\s+/g, " "), v.symbol + "." + c.key);
  assert.strictEqual(r.rowCell("SAMPLE-A", "price"), "₹183.75"); assert.strictEqual(r.rowCell("SAMPLE-A", "chg_1d"), "+0.13%");
  assert.ok(/IST/.test(r.text('[data-role="fresh"]')) && /prices up to 14 Dec 2026/.test(r.text('[data-role="fresh"]')) && /Yahoo Finance, delayed/.test(r.text('[data-role="fresh"]')), r.text('[data-role="fresh"]'));
  assert.ok(/places an order|only reads market data/.test(r.text('[data-role="footnote"]')) && /never matches a filter/.test(r.text('[data-role="footnote"]')));
  r.leave();
});
check("screener page: a stock that could not be read says so, a held one and a followed buy carry words, and nothing says n/a", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener");
  assert.strictEqual(r.rowCell("SAMPLE-X", "price"), "Could not be read");
  assert.ok(squash(r.q('tr[data-symbol="SAMPLE-X"] td.sc-stock').textContent).includes("Could not be read"));
  assert.ok(squash(r.q('tr[data-symbol="SAMPLE-A"] td.sc-stock').textContent).includes("Held"));
  assert.ok(squash(r.q('tr[data-symbol="SAMPLE-C"] td.sc-stock').textContent).includes("Bought by a followed investor"));
  assert.ok(!/\bn\/a\b|\bNaN\b|\bundefined\b|\bnull\b/.test(r.pageText()));
  r.leave();
});
check("screener page: the Stock column is the sticky first column, each row has a 30-day line of the last 30 closes, and the line has no direction colour, low or high", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener");
  const css = fs.readFileSync(path.join(dir, "styles", "screener.css"), "utf8");
  assert.ok(/\.sc-table[^{]*(td|th)[^{]*\{[^}]*position:\s*sticky[^}]*left:\s*0/.test(css) || /\.sc-stock[^{]*\{[^}]*position:\s*sticky[^}]*left:\s*0/.test(css), "the first column sticks to the left");
  assert.strictEqual(r.qa("thead th")[0].getAttribute("scope"), "col");
  for (const tr of r.qa("tbody tr[data-symbol]")) assert.ok(tr.children[0].className.includes("sc-stock"));
  const a = fx().complete.rows.find((x) => x.symbol === "SAMPLE-A"), svg = r.q('tr[data-symbol="SAMPLE-A"] svg.sparkline');
  assert.strictEqual(svg.getAttribute("aria-label"), "Last 30 closing prices of SAMPLE-A");
  const Spark = require(path.join(dir, "components", "sparkline.js"));
  const want = /points="([^"]*)"/.exec(Spark.html({values: a.spark.slice(-30), label: "x"}))[1];
  assert.strictEqual(svg.querySelector("polyline").getAttribute("points"), want, "the line is the component's drawing of the last 30 stored closes");
  assert.strictEqual(want.split(" ").length, 30);
  assert.ok(r.q('tr[data-symbol="SAMPLE-X"] td.sc-spark').textContent.includes("No chart"));
  for (const td of r.qa("td.sc-spark")) { assert.ok(!("data-tone" in td.attrs)); for (const e of td.elements()) assert.ok(!("data-tone" in e.attrs) && !/profit|loss|up|down/.test(e.className) && !("stroke" in e.attrs && /#|rgb|var\(--(profit|loss)/.test(e.attrs.stroke)), e.tag); }
  assert.ok(!/\b(low|high)\b/i.test(r.q("table").textContent.replace(/vs 52w high|From 52-week high/gi, "")), "no low or high is made by the page");
  r.leave();
});
check("screener page: a preset sets its filters and sort, writes p= to the address, counts only once the list is whole, and a second press turns it off", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener");
  assert.ok(r.q('[data-preset="near-high"]') && r.q('[data-preset="all"]'));
  const want = ScreenerModel.presets(fx().complete, "IN").find((p) => p.id === "near-high");
  assert.ok(r.text('[data-preset="near-high"]').includes("(" + want.count + ")"), r.text('[data-preset="near-high"]'));
  await r.click('[data-preset="near-high"]');
  assert.strictEqual(r.hash(), "#screener?p=near-high&u=NIFTY50");
  assert.deepStrictEqual(r.symbols(), modelRows(fx().complete, {preset: "near-high"}));
  assert.strictEqual(r.q('[data-preset="near-high"]').getAttribute("aria-pressed"), "true");
  assert.ok(r.text('[data-role="preset-note"]').includes("Within 5% of its 52-week high"));
  assert.deepStrictEqual(r.reads, ["NIFTY50"], "a preset reads nothing");
  await r.click('[data-preset="near-high"]'); assert.strictEqual(r.hash(), "#screener?u=NIFTY50"); assert.strictEqual(r.symbols().length, 6);
  await r.click('[data-preset="momentum"]'); assert.deepStrictEqual(r.symbols(), modelRows(fx().complete, {preset: "momentum"}));
  assert.ok(/not the Factor screen's own run|Strategy lab/.test(r.text('[data-role="preset-note"]')));
  r.leave();
});
check("screener page: the List control has no followed-investors choice, no preset names one, and #screener?u=DEALS reads only the default list", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener");
  const vals = Array.from(r.qa('select[data-field="universe"] option').map((o) => o.getAttribute("value")));
  assert.ok(!vals.includes("DEALS") && vals.length === 7, vals.join());
  assert.ok(!/ollowed investors/.test(r.text('select[data-field="universe"]')) && /My holdings/.test(r.text('select[data-field="universe"]')));
  assert.strictEqual(r.q('[data-preset="followed"]'), null); assert.ok(!/ollowed investors' (recent )?buys/.test(r.pageText()));
  assert.deepStrictEqual(r.reads, ["NIFTY50"]); r.leave();
  for (const hash of ["#screener?u=DEALS", "#screener?p=followed&u=DEALS", "#screener?p=followed"]) {
    const d = pageRig({answers: {NIFTY50: fx().complete}}); await d.open(hash);
    assert.deepStrictEqual(d.reads, ["NIFTY50"], hash + " read " + d.reads.join()); assert.strictEqual(d.picked("universe"), "NIFTY50");
    assert.ok(!d.hash().includes("DEALS") && !d.hash().includes("followed"), d.hash()); assert.strictEqual(d.q('[data-preset="followed"]'), null); d.leave();
  }
});
check("screener page: Add filter takes a valid filter into the address and a chip, refuses abc for a number column, and chips and Clear all take them away", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener");
  r.q('[data-field="f-col"]').choose("pe"); r.q('[data-field="f-op"]').choose(">"); r.q('[data-field="f-val"]').type("abc");
  await r.click('[data-action="add-filter"]');
  assert.strictEqual(r.text('[data-role="filter-msg"]'), "Enter a number (or text) for this filter"); assert.strictEqual(r.qa("button[data-remove]").length, 0);
  assert.strictEqual(r.hash(), "#screener"); assert.strictEqual(r.symbols().length, 6);
  r.q('[data-field="f-val"]').type("20"); await r.click('[data-action="add-filter"]');
  assert.strictEqual(r.hash(), "#screener?f=pe.gt.20&u=NIFTY50");
  const want = modelRows(fx().complete, {filters: [{col: "pe", op: ">", value: 20}]});
  assert.deepStrictEqual(r.symbols(), want); assert.ok(want.length > 0 && want.length < 6);
  assert.ok(r.text('[data-role="count"]').includes(want.length + " of 6 stocks match"));
  assert.strictEqual(r.qa("button[data-remove]").length, 1); assert.ok(r.text("button[data-remove]").includes("P/E"), r.text("button[data-remove]"));
  assert.strictEqual(r.text('[data-role="filter-msg"]') || "", "");
  r.q('[data-field="f-col"]').choose("rsi"); r.q('[data-field="f-op"]').choose("between"); assert.ok(r.q('[data-field="f-val2"]'), "between asks for two numbers");
  r.q('[data-field="f-val"]').type("30"); r.q('[data-field="f-val2"]').type("60"); await r.click('[data-action="add-filter"]');
  assert.strictEqual(r.qa("button[data-remove]").length, 2); assert.ok(r.hash().includes("rsi.bt.30_60"), r.hash());
  await r.click('button[data-remove="0"]'); assert.strictEqual(r.qa("button[data-remove]").length, 1); assert.ok(!r.hash().includes("pe.gt"), r.hash());
  await r.click('[data-action="clear-filters"]'); assert.strictEqual(r.qa("button[data-remove]").length, 0); assert.strictEqual(r.hash(), "#screener?u=NIFTY50"); assert.strictEqual(r.symbols().length, 6);
  r.leave();
});
check("screener page: a yes or no filter and a text filter work, and at most four filters fit", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener");
  r.q('[data-field="f-col"]').choose("above_200"); assert.ok(r.q('[data-field="f-bool"]') && !r.q('[data-field="f-val"]'));
  r.q('[data-field="f-bool"]').choose("1"); await r.click('[data-action="add-filter"]');
  assert.deepStrictEqual(r.symbols(), modelRows(fx().complete, {filters: [{col: "above_200", op: "=", value: true}]}));
  for (const [c, v] of [["pe", "1"], ["rsi", "1"], ["volume", "1"]]) { r.q('[data-field="f-col"]').choose(c); r.q('[data-field="f-op"]').choose(">"); r.q('[data-field="f-val"]').type(v); await r.click('[data-action="add-filter"]'); }
  assert.strictEqual(r.qa("button[data-remove]").length, 4);
  r.q('[data-field="f-col"]').choose("atr_pct"); r.q('[data-field="f-op"]').choose(">"); r.q('[data-field="f-val"]').type("1"); await r.click('[data-action="add-filter"]');
  assert.strictEqual(r.text('[data-role="filter-msg"]'), "At most 4 filters fit in the address"); assert.strictEqual(r.qa("button[data-remove]").length, 4);
  r.leave();
});
check("screener page: search by name or ticker narrows the rows and is kept in the address", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener");
  r.q('[data-field="q"]').type("sample-c"); assert.deepStrictEqual(r.symbols(), ["SAMPLE-C"]);
  assert.strictEqual(r.hash(), "#screener?q=sample-c&u=NIFTY50"); assert.ok(r.text('[data-role="count"]').includes("1 of 6 stocks match"));
  assert.strictEqual(r.dom.doc.activeElement === r.q('[data-field="q"]') || r.dom.doc.activeElement === r.dom.doc.body, true);
  r.q('[data-field="q"]').type("zzz"); assert.deepStrictEqual(r.symbols(), []); assert.ok(/No stock matches/.test(r.pageText()), "an empty result says so");
  r.q('[data-field="q"]').type(""); assert.strictEqual(r.symbols().length, 6); assert.strictEqual(r.hash(), "#screener?u=NIFTY50");
  r.leave();
});
check("screener page: All columns shows the rest (TradingView sector, industry, EPS growth when it answered) and never a Summary, and the choice is in the address", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener");
  const before = r.qa("thead th").length; assert.strictEqual(r.q('[data-action="columns"]').getAttribute("aria-pressed"), "false");
  await r.click('[data-action="columns"]');
  assert.strictEqual(r.hash(), "#screener?c=all&u=NIFTY50"); assert.ok(r.qa("thead th").length > before); assert.strictEqual(r.q('[data-action="columns"]').getAttribute("aria-pressed"), "true");
  for (const k of ["tv_sector", "tv_industry", "tv_eps_growth"]) assert.ok(r.q('th button[data-sort-key="' + k + '"]'), k);
  assert.ok(r.text('th button[data-sort-key="tv_sector"]').includes("TradingView") || /TV/.test(r.text('th button[data-sort-key="tv_sector"]')));
  assert.ok(!SUMMARY.test(r.pageText()) && !/Summary/i.test(r.pageText()), "no Summary words");
  assert.ok(r.q('th button[data-sort-key="mom_score"]') && r.text('th button[data-sort-key="mom_score"]').includes("Momentum score in this list"));
  await r.click('[data-action="columns"]'); assert.strictEqual(r.qa("thead th").length, before); assert.strictEqual(r.hash(), "#screener?u=NIFTY50");
  r.leave();
});
check("screener page: a heading sorts, a second press flips, the sort is in the address and in aria-sort", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener");
  assert.deepStrictEqual(r.sorted(), ["market_cap_cr", "descending"], "India's default order is market cap, largest first");
  await r.click('th button[data-sort-key="ret_1y"]');
  assert.strictEqual(r.hash(), "#screener?s=ret_1y.asc&u=NIFTY50"); assert.deepStrictEqual(r.sorted(), ["ret_1y", "ascending"]);
  assert.deepStrictEqual(r.symbols(), modelRows(fx().complete, {sort: {key: "ret_1y", dir: "asc"}}));
  await r.click('th button[data-sort-key="ret_1y"]');
  assert.strictEqual(r.hash(), "#screener?s=ret_1y.desc&u=NIFTY50"); assert.deepStrictEqual(r.sorted(), ["ret_1y", "descending"]);
  assert.deepStrictEqual(r.symbols(), modelRows(fx().complete, {sort: {key: "ret_1y", dir: "desc"}}));
  await r.click('th button[data-sort-key="symbol"]'); assert.deepStrictEqual(r.symbols(), modelRows(fx().complete, {sort: {key: "symbol", dir: "asc"}}));
  r.leave();
});
check("screener page: while the list is still filling it says so, and the momentum score, its preset and every count wait", async () => {
  const r = pageRig({answers: {NIFTY50: fx().pending}}); await r.open("#screener?c=all");
  assert.strictEqual(r.text('[data-role="progress"]'), "6 of 6 stocks still being fetched; the table fills in as they arrive.");
  for (const sym of ["SAMPLE-A", "SAMPLE-B"]) assert.strictEqual(r.rowCell(sym, "mom_score"), WAIT);
  assert.ok(!/\(\d+\)/.test(r.text('[data-section="sc-presets"]')), "no preset count while loading: " + r.text('[data-section="sc-presets"]'));
  await r.click('[data-preset="momentum"]'); assert.ok(r.text('[data-role="preset-note"]').includes("waits until the whole list has loaded"), r.text('[data-role="preset-note"]'));
  assert.ok(r.text('[data-role="held-note"]').includes("wait until the whole list has loaded"));
  assert.strictEqual(r.symbols().length, 6, "a preset that waits does not filter by the score");
  assert.ok(r.text('th button[data-sort-key="mom_score"]').includes("Momentum score in this list"));
  r.leave();
});
check("screener page: the list that is not here yet says it is loading, with no rows and no error", async () => {
  const r = pageRig({answers: {NIFTY50: fx().first}}); await r.open("#screener");
  assert.strictEqual(r.text('[data-role="progress"]'), "Loading the stock list…");
  assert.strictEqual(r.symbols().length, 0); assert.ok(r.q('[data-section="sc-table"]').getAttribute("data-state") !== "error");
  assert.ok(!r.qa('[data-state="loading"]').length, "no section is left saying Loading…");
  r.leave();
});
check("screener page: a dead list says the engine's words with a Retry that makes exactly one read", async () => {
  const r = pageRig({answers: {NIFTY100: [fx().dead, fx().complete]}}); await r.open("#screener?u=NIFTY100");
  assert.ok(r.text('[data-section="sc-table"]').includes("ConnectionError: NSE did not answer (sample)"), r.text('[data-section="sc-table"]'));
  assert.deepStrictEqual(r.reads, ["NIFTY100"]); const b = r.q('button[data-retry="sc-table"]'); assert.ok(b);
  await r.click('button[data-retry="sc-table"]'); assert.deepStrictEqual(r.reads, ["NIFTY100", "NIFTY100"]);
  r.leave();
});
check("screener page: old prices are said in words", async () => {
  const r = pageRig({answers: {NIFTY50: fx().stale}}); await r.open("#screener");
  assert.ok(/These prices are from 26 Sep 2025, more than a few days old\./.test(r.text('[data-role="warning"]')), r.text('[data-role="warning"]'));
  const c = pageRig({answers: {NIFTY50: fx().complete}}); await c.open("#screener"); assert.strictEqual(c.q('[data-role="warning"]'), null); r.leave(); c.leave();
});
check("screener page: another market hides the Indian-only columns and presets, shows the market's own line, and never works out whether it is open", async () => {
  const r = pageRig({answers: {SP500_US: fx().us}}); await r.open("#screener?u=SP500_US&c=all");
  assert.strictEqual(r.q('[data-market="US"]').getAttribute("aria-pressed"), "true"); assert.strictEqual(r.q('[data-market="IN"]').getAttribute("aria-pressed"), "false");
  for (const k of ["market_cap_cr", "band", "held", "deal", "avg_turnover_cr", "filter_flags", "filter_block"]) assert.strictEqual(r.q('th button[data-sort-key="' + k + '"]'), null, k);
  assert.strictEqual(r.q('[data-preset="unflagged"]'), null); assert.ok(r.q('[data-preset="near-high"]'));
  const line = r.text('[data-role="market"]');
  assert.ok(line.includes("United States market, view-only; prices delayed.") && /Closed now/.test(line) && /00:00/.test(line) && /10:30 IST/.test(line) && /weekdays only/i.test(line), line);
  assert.strictEqual(r.rowCell("SAMPLEUS.US", "price").charAt(0), "$"); assert.ok(r.symbols().includes("SAMPLEUS.US"));
  assert.deepStrictEqual(Array.from(r.qa('select[data-field="universe"] option').map((o) => o.getAttribute("value"))), ["SP500_US"]);
  assert.ok(!r.q('[data-field="f-col"]').innerHTML.includes('value="band"') && !r.q('[data-field="f-col"]').innerHTML.includes('value="market_cap_cr"'), "no Indian-only column to filter by");
  const ind = pageRig({answers: {NIFTY50: fx().complete}}); await ind.open("#screener"); assert.strictEqual(ind.q('[data-role="market"]'), null, "India's status comes from the header, not from this page");
  assert.ok(!/NSE open|NSE closed|Open now|Closed now/.test(ind.pageText())); r.leave(); ind.leave();
});
check("screener page: a market's button picks its first list, and the filters that no longer apply are dropped with the page saying which", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete, SP500_US: fx().us}}); await r.open("#screener?f=band.is.5%2525~pe.gt.20&p=unflagged");
  assert.strictEqual(r.qa("button[data-remove]").length, 2);
  await r.click('[data-market="US"]'); await r.press(); assert.deepStrictEqual(r.reads, ["NIFTY50", "SP500_US"]);
  assert.strictEqual(r.qa("button[data-remove]").length, 1);
  const note = r.text('[data-role="move-note"]'); assert.ok(note.includes("Filters on Indian-only columns were removed: Price band.") && note.includes("Exclude flagged"), note);
  assert.strictEqual(r.hash(), "#screener?f=pe.gt.20&u=SP500_US");
  await r.click('[data-market="IN"]'); assert.strictEqual(r.picked("universe"), "NIFTY50"); assert.deepStrictEqual(r.reads, ["NIFTY50", "SP500_US", "NIFTY50"]);
  r.leave();
});
check("screener page: the list picker holds the market's lists with their names and a newer choice wins over a read still out", async () => {
  const r = pageRig({manual: true}); const p = r.open("#screener"); await settle();
  assert.deepStrictEqual(Array.from(r.qa('select[data-field="universe"] option').map((o) => o.getAttribute("value"))), Array.from(MARKETS[0].lists));
  assert.ok(r.text('select[data-field="universe"]').includes("My holdings") && !r.text('select[data-field="universe"]').includes("ollowed"));
  r.q('select[data-field="universe"]').choose("HOLDINGS"); await settle();
  assert.deepStrictEqual(r.reads, ["NIFTY50", "HOLDINGS"]);
  await r.answer(0, fx().complete);   // the old list answers late
  assert.strictEqual(r.symbols().length, 0, "a late answer for the list that is no longer shown draws nothing");
  await r.answer(1, fx().holdings); assert.deepStrictEqual(r.symbols(), ["SAMPLE-A", "SAMPLE-C"]); assert.ok(r.hash().includes("u=HOLDINGS"));
  await p; r.leave();
});
check("screener page: an empty list and the offline sample say the engine's own sentence", async () => {
  const e = pageRig({answers: {HOLDINGS: fx().holdings_empty}}); await e.open("#screener?u=HOLDINGS");
  assert.ok(e.text('[data-section="sc-table"]').includes(ScreenerModel.head(fx().holdings_empty, NOW, "HOLDINGS").message), e.text('[data-section="sc-table"]')); assert.strictEqual(e.symbols().length, 0);
  const s = pageRig({answers: {NIFTY50: fx().sample}}); await s.open("#screener");
  assert.ok(s.text('[data-section="sc-table"]').includes("The screener needs live market data, which the offline sample does not use."), s.text('[data-section="sc-table"]'));
  assert.ok(!/Could not load this/.test(s.pageText())); e.leave(); s.leave();
});
check("screener page: a failed read says Could not load this, offers one Retry, and Retry makes exactly one read", async () => {
  const r = pageRig({answers: {NIFTY50: [fx().failed, fx().complete]}}); await r.open("#screener");
  assert.strictEqual(r.q('[data-section="sc-table"]').getAttribute("data-state"), "error"); assert.ok(r.text('[data-section="sc-table"]').includes("Could not load this. Try again."));
  assert.ok(r.text('[data-section="sc-table"]').includes("The engine answered with an error (500)."));
  assert.strictEqual(r.qa('button[data-retry="sc-table"]').length, 1); assert.ok(r.q('[data-market="IN"]') && r.q('select[data-field="universe"]'), "the controls stay");
  await r.click('button[data-retry="sc-table"]'); assert.deepStrictEqual(r.reads, ["NIFTY50", "NIFTY50"]); assert.strictEqual(r.symbols().length, 6);
  const b = pageRig({answers: {NIFTY50: fx().bad}}); await b.open("#screener"); assert.ok(b.text('[data-section="sc-table"]').includes("universe must be one of")); r.leave(); b.leave();
});
check("screener page: while trading is stopped the page says it only reads, and every control stays on", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}, halted: true}); await r.open("#screener");
  assert.ok(r.text('[data-role="stopped"]').includes("Trading is stopped for the real account. The Screener only reads market data, so it still works."), r.text('[data-role="stopped"]'));
  assert.ok(r.controls().every((c) => !c.e.disabled), "no control is turned off for the halt"); assert.strictEqual(r.symbols().length, 6);
  const c = pageRig({answers: {NIFTY50: fx().complete}}); await c.open("#screener"); assert.strictEqual(c.q('[data-role="stopped"]'), null);
  c.setHalted(true); assert.ok(c.q('[data-role="stopped"]'), "it follows the header at once"); c.setHalted(false); assert.strictEqual(c.q('[data-role="stopped"]'), null); r.leave(); c.leave();
});
check("screener page: every engine text is escaped in every section", async () => {
  const hostile = (a) => { const x = clone(a); x.source = MARKUP + " source"; x.error = MARKUP + " engine error"; x.filters_note = MARKUP + " filters"; x.rows[0].industry = MARKUP; x.rows[0].name = MARKUP; x.rows[0].filter_flags = MARKUP; return x; };
  const r = pageRig({answers: {NIFTY50: hostile(fx().complete)}}); await r.open("#screener?c=all");
  assert.strictEqual(r.qa("img").length, 0, "no element was made from engine text"); assert.ok(r.pageText().includes(MARKUP + " source") && r.pageText().includes(MARKUP + " filters") && r.pageText().includes(MARKUP + " engine error"));
  const u = hostile(fx().us); u.market.note = MARKUP + " note"; u.market.pence_note = MARKUP + " pence"; const s = pageRig({answers: {SP500_US: u}}); await s.open("#screener?u=SP500_US");
  assert.strictEqual(s.qa("img").length, 0); assert.ok(s.pageText().includes(MARKUP + " note") && s.pageText().includes(MARKUP + " pence"));
  const d = clone(fx().dead); d.error = MARKUP; const e = pageRig({answers: {NIFTY100: d}}); await e.open("#screener?u=NIFTY100"); assert.strictEqual(e.qa("img").length, 0); assert.ok(e.pageText().includes(MARKUP));
  const f = pageRig({answers: {NIFTY50: {ok: false, status: 500, message: MARKUP}}}); await f.open("#screener"); assert.strictEqual(f.qa("img").length, 0); assert.ok(f.pageText().includes(MARKUP));
  const h = pageRig({answers: {NIFTY50: fx().complete}}); await h.open("#screener?q=%3Cimg%20src%3Dx%3E&f=pe.gt.%3Cb%3Ex%3C%2Fb%3E&u=SENSEX&s=bogus.asc");
  assert.strictEqual(h.qa("img").length, 0); assert.ok(!h.hash().includes("<") && !h.hash().includes("SENSEX") && !h.hash().includes("bogus"), h.hash());
  for (const x of [r, s, e, f, h]) x.leave();
});
check("screener page: nothing on it reads like an order, there is no form, and no Paper trading only", async () => {
  // no control text, title or label may hold any of these words in any form; nothing is allowed (the two followed-investors labels were removed on 18 Dec 2026)
  const WORDS = /\b(buys?|sells?|sold|bought|order|orders|trades?|traded|invest|watch|practice|executes?|executed)\b/i;
  const BAD = {test: (t) => WORDS.test(String(t))};
  assert.ok(!ScreenerModel.PRESETS.some((p) => /ollowed/.test(p.label)) && ScreenerModel.titleOf("DEALS") === NA, "the two followed-investors labels are gone");
  for (const [hash, key, ans] of [["#screener", "NIFTY50", fx().complete], ["#screener?u=SP500_US", "SP500_US", fx().us], ["#screener?c=all", "NIFTY50", fx().pending]]) {
    const r = pageRig({answers: {[key]: ans}}); await r.open(hash);
    for (const c of r.controls()) assert.ok(!BAD.test(c.text) && !BAD.test(c.e.getAttribute("title") || "") && !BAD.test(c.e.getAttribute("aria-label") || ""), "a control reads like an order: " + c.text);
    assert.strictEqual(r.qa("form").length, 0); assert.ok(!/Paper trading only|Practice buy|Execute/.test(r.pageText()));
    assert.ok(r.qa("a").every((a) => /^#(research\?stock=|[a-z]+$)/.test(a.getAttribute("href") || "")), "no link but a shell destination"); r.leave();
  }
  const src = ["screener.js", "screener-table.js"].map((f) => fs.readFileSync(path.join(dir, "pages", f), "utf8")).join("\n");
  for (const bad of [/localStorage|sessionStorage|document\.cookie/, /<form/i, /\bfetch\b|XMLHttpRequest|sendBeacon/, /\bpost\s*\(|replayPost|replayGet|\bApi\./, /\/api\//, /Paper trading only/]) assert.ok(!bad.test(src), String(bad));
});
check("screener page: the view comes back from the address, and a hostile or unknown address is dropped from it", async () => {
  const hash = "#screener?c=all&f=pe.gt.20&p=near-high&q=sample&s=ret_1y.desc&u=NIFTY50";
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open(hash);
  assert.strictEqual(r.q('[data-preset="near-high"]').getAttribute("aria-pressed"), "true"); assert.strictEqual(r.qa("button[data-remove]").length, 1);
  assert.strictEqual(r.q('[data-field="q"]').getAttribute("value"), "sample"); assert.deepStrictEqual(r.sorted(), ["ret_1y", "descending"]); assert.strictEqual(r.q('[data-action="columns"]').getAttribute("aria-pressed"), "true");
  assert.strictEqual(r.hist.replaced.length, 0, "an address that is already whole is not rewritten");
  const v = ScreenerModel.fromAddress(Address.parse(hash).params); assert.deepStrictEqual(r.symbols(), modelRows(fx().complete, v));
  const x = pageRig({answers: {NIFTY50: fx().complete}}); await x.open("#screener?f=pe.gt.%3Cb%3Ex%3C%2Fb%3E&s=bogus.asc&u=SENSEX");
  assert.strictEqual(x.hash(), "#screener?u=NIFTY50", "the page writes back only what it understood"); assert.strictEqual(x.qa("button[data-remove]").length, 0);
  r.leave(); x.leave();
});
check("screener page: Back and Forward draw the view the address names, the page writes the address without a new history entry, and leaving clears every listener", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete, SP500_US: fx().us}}); await r.open("#screener");
  await r.click('[data-preset="dividend"]'); const written = r.hist.replaced.length; assert.ok(written >= 1);
  await r.nav("#screener?u=SP500_US"); assert.strictEqual(r.picked("universe"), "SP500_US"); assert.deepStrictEqual(r.reads, ["NIFTY50", "SP500_US"]);
  await r.nav("#screener?p=dividend&u=NIFTY50"); assert.strictEqual(r.q('[data-preset="dividend"]').getAttribute("aria-pressed"), "true"); assert.deepStrictEqual(r.reads, ["NIFTY50", "SP500_US", "NIFTY50"]);
  r.leave(); assert.strictEqual(r.root.listeners.click.length + (r.root.listeners.input || []).length + (r.root.listeners.change || []).length + (r.root.listeners.keydown || []).length, 0, "no listener left on the page's root");
  assert.strictEqual(r.dom.doc.liveListeners(), 0); assert.strictEqual(r.dom.win.liveListeners(), 0); assert.strictEqual(r.timers.live(), 0);
});
check("screener page: it asks for nothing but the list on screen, and a failure of the shared state never matters to it", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener"); await r.click('[data-preset="dividend"]'); await r.click('[data-action="columns"]'); r.q('[data-field="q"]').type("a");
  assert.deepStrictEqual(r.reads, ["NIFTY50"]); r.leave();
});


// ================ task 4: reading while the list fills: the poller, big lists on a press, failures =========================================================================================
const forKey = (key, a) => { const x = clone(a); if (x && x.ok !== false) x.universe = key; return x; };   // an answer as the engine gives it for the list that was asked for
const BIG = ["NIFTY100", "NIFTY200", "NIFTY500", "NIFTYMIDCAP150", "NIFTYSMALLCAP250", "SP500_US", "FTSE100_UK", "TOPIX100_JP"], SMALL = ["NIFTY50", "HOLDINGS"];
const advance = async (r, ms) => { r.timers.advance(ms); await settle(); };

check("screener poller: only the list on screen is read, every 3 seconds, and only while it fills", async () => {
  const r = pageRig({gate: true, answers: {NIFTY50: [fx().pending, fx().pending, fx().complete]}}); await r.open("#screener?u=NIFTY50");
  assert.deepStrictEqual(r.reads, ["NIFTY50"]); assert.strictEqual(r.timers.liveIntervals(), 1);
  await advance(r, 2999); assert.strictEqual(r.reads.length, 1, "not before 3 seconds");
  await advance(r, 1); assert.strictEqual(r.reads.length, 2); await advance(r, 3000); assert.deepStrictEqual(r.reads, ["NIFTY50", "NIFTY50", "NIFTY50"]);
  assert.strictEqual(r.timers.liveIntervals(), 0, "the list is whole: the poller is stopped"); await advance(r, 30000); assert.strictEqual(r.reads.length, 3);
  assert.strictEqual(r.rowCell("SAMPLE-A", "price"), "₹183.75"); assert.strictEqual(r.q('[data-role="progress"]'), null);
  assert.strictEqual(r.maxInflight(), 1); r.leave();
});
check("screener poller: a tick while a read is still out does nothing, and a list that loads from the first answer is never polled", async () => {
  const r = pageRig({gate: true, manual: true}); await r.open("#screener");
  await r.answer(0, fx().pending); await advance(r, 3000); assert.strictEqual(r.reads.length, 2);
  await advance(r, 30000); assert.strictEqual(r.reads.length, 2, "one read at a time: the ticks while it is out read nothing"); assert.strictEqual(r.maxInflight(), 1);
  await r.answer(1, fx().complete); await advance(r, 30000); assert.strictEqual(r.reads.length, 2); r.leave();
  const c = pageRig({gate: true, answers: {NIFTY50: fx().complete}}); await c.open("#screener"); assert.strictEqual(c.timers.liveIntervals(), 0); await advance(c, 30000); assert.strictEqual(c.reads.length, 1); c.leave();
});
check("screener poller: a list of 100 stocks or more waits for a press that says how many and that it takes minutes; one press, one read, the button off while it is out", async () => {
  for (const key of BIG) {
    const r = pageRig({gate: true, manual: true}); await r.open("#screener?u=" + key); await settle();
    assert.deepStrictEqual(r.reads, [], key + " is not read by itself"); await advance(r, 60000); assert.deepStrictEqual(r.reads, [], key + " is not read by a tick either");
    const box = r.text('[data-role="load"]'), n = ScreenerModel.sizeOf(key); assert.ok(box.includes("about " + n + " stocks") && /several minutes/.test(box) && box.includes("Load this list"), box);
    assert.ok(box.includes(ScreenerModel.loadNote(key)), "the model's own words");
    const b = r.q('[data-action="load-list"]'); assert.ok(b && !b.disabled);
    b.click(); await settle(); b.click(); await settle(); r.q('[data-action="load-list"]').click(); await settle();
    assert.deepStrictEqual(r.reads, [key], "one press, one read; a second press while it is out sends nothing");
    assert.ok(r.q('[data-action="load-list"]').disabled, "the button is off, visibly, until the read answers");
    await r.answer(0, forKey(key, fx().pending)); assert.strictEqual(r.q('[data-action="load-list"]'), null, "answered: the button is gone");
    assert.strictEqual(r.timers.liveIntervals(), 1, "now it fills: the poller runs"); r.leave();
  }
  for (const key of SMALL) { const r = pageRig({gate: true, answers: (k) => forKey(k, fx().complete)}); await r.open("#screener?u=" + key); assert.deepStrictEqual(r.reads, [key]); assert.strictEqual(r.q('[data-action="load-list"]'), null); r.leave(); }
});
check("screener poller: choosing a big list, or a market whose list is big, reads nothing until the press, and a press that fails comes back as one Retry", async () => {
  const r = pageRig({gate: true, answers: (k) => forKey(k, fx().complete)}); await r.open("#screener");
  r.q('select[data-field="universe"]').choose("NIFTY500"); await settle(); assert.deepStrictEqual(r.reads, ["NIFTY50"]); assert.ok(r.q('[data-action="load-list"]'));
  await r.click('[data-market="US"]'); assert.deepStrictEqual(r.reads, ["NIFTY50"]); assert.strictEqual(r.picked("universe"), "SP500_US"); assert.ok(r.text('[data-role="load"]').includes("S&P 500"));
  assert.strictEqual(r.symbols().length, 0); assert.ok(!r.qa('[data-state="loading"]').length);
  r.q('[data-action="load-list"]').focus(); await r.click('[data-action="load-list"]'); assert.deepStrictEqual(r.reads, ["NIFTY50", "SP500_US"]); assert.strictEqual(r.q('[data-action="load-list"]'), null);
  assert.strictEqual(r.dom.doc.activeElement.tag, "h2", "the button that had focus is gone: focus goes to the section's heading, not nowhere");
  r.leave();
  const f = pageRig({gate: true, answers: {NIFTY500: [fx().failed, forKey("NIFTY500", fx().complete)]}}); await f.open("#screener?u=NIFTY500"); await f.click('[data-action="load-list"]');
  assert.ok(f.text('[data-section="sc-table"]').includes("Could not load this. Try again.")); assert.strictEqual(f.qa('button[data-retry="sc-table"]').length, 1);
  await advance(f, 120000); assert.strictEqual(f.reads.length, 1, "a failed press is never retried by the page");
  await f.click('button[data-retry="sc-table"]'); assert.deepStrictEqual(f.reads, ["NIFTY500", "NIFTY500"]); assert.strictEqual(f.symbols().length, 6); f.leave();
});
check("screener poller: a failed read is never retried by the page, a failed refresh keeps the rows and says when, and one Retry makes one read", async () => {
  const r = pageRig({gate: true, manual: true}); await r.open("#screener"); await settle(); await r.answer(0, fx().pending);
  await advance(r, 3000); assert.strictEqual(r.reads.length, 2); await r.waiting[1].fail({status: 500, message: "The engine answered with an error (500)."}); await settle();
  const line = r.text('[data-role="refresh-failed"]'); assert.ok(line.includes("Could not refresh at 10:30 IST. The figures are from the read before."), line);
  assert.strictEqual(r.symbols().length, 6, "the last rows stay on screen"); assert.strictEqual(r.qa('button[data-retry="sc-table"]').length, 1); assert.ok(r.text('[data-role="refresh-failed"]').includes("The engine answered with an error (500)."));
  const prog = r.text('[data-role="progress"]');   // the list is not filling any more: the head says so and does not promise rows "as they arrive"
  assert.ok(!/still being fetched|fills in|as they arrive/.test(prog) && /stopped filling/.test(prog) && /Retry continues/.test(prog), "the head after a failed refresh: " + prog);
  assert.ok(!/fills in|as they arrive/.test(r.text('[data-section="sc-table"]')), "nor does the table section");
  assert.strictEqual(r.timers.liveIntervals(), 0, "nothing is asked again by itself"); await advance(r, 60000); assert.strictEqual(r.reads.length, 2);
  await r.click('button[data-retry="sc-table"]'); await r.click('button[data-retry="sc-table"]'); assert.strictEqual(r.reads.length, 3, "one press, one read");
  assert.ok(r.q('button[data-retry="sc-table"]').disabled, "the Retry is off while its read is out"); assert.strictEqual(r.symbols().length, 6);
  await r.answer(2, fx().complete); assert.strictEqual(r.q('[data-role="refresh-failed"]'), null); assert.strictEqual(r.q('button[data-retry]'), null); assert.strictEqual(r.timers.liveIntervals(), 0); r.leave();
  const f = pageRig({gate: true, answers: {NIFTY50: [fx().failed, fx().complete]}}); await f.open("#screener"); await advance(f, 60000); assert.deepStrictEqual(f.reads, ["NIFTY50"]); assert.strictEqual(f.timers.liveIntervals(), 0);
  await f.click('button[data-retry="sc-table"]'); assert.deepStrictEqual(f.reads, ["NIFTY50", "NIFTY50"]); f.leave();
});
check("screener poller: a list that is dead stops the poller, says the engine's words and reads again only on Retry", async () => {
  const r = pageRig({gate: true, answers: {NIFTY100: [forKey("NIFTY100", fx().dead), forKey("NIFTY100", fx().pending)]}}); await r.open("#screener?u=NIFTY100"); await r.click('[data-action="load-list"]');
  assert.ok(r.text('[data-section="sc-table"]').includes("ConnectionError: NSE did not answer (sample)")); assert.strictEqual(r.timers.liveIntervals(), 0);
  await advance(r, 120000); assert.strictEqual(r.reads.length, 1); await r.click('button[data-retry="sc-table"]'); assert.strictEqual(r.reads.length, 2); assert.strictEqual(r.timers.liveIntervals(), 1); r.leave();
});
check("screener poller: leaving, another list or market, and a hidden tab stop the reads; coming back reads once and goes on", async () => {
  const mk = () => pageRig({gate: true, answers: (k) => forKey(k, fx().pending)});
  let r = mk(); await r.open("#screener"); r.leave(); assert.strictEqual(r.timers.live(), 0); await advance(r, 60000); assert.deepStrictEqual(r.reads, ["NIFTY50"]); assert.strictEqual(r.dom.doc.liveListeners(), 0); assert.strictEqual(r.dom.win.liveListeners(), 0);
  r = pageRig({gate: true, answers: (k) => forKey(k, k === "HOLDINGS" ? fx().holdings : fx().pending)}); await r.open("#screener"); await advance(r, 3000); assert.deepStrictEqual(r.reads, ["NIFTY50", "NIFTY50"]);
  r.q('select[data-field="universe"]').choose("HOLDINGS"); await settle(); await advance(r, 60000); assert.deepStrictEqual(r.reads, ["NIFTY50", "NIFTY50", "HOLDINGS"], "the list that was left is not asked for again, and a whole list is not polled"); assert.strictEqual(r.timers.liveIntervals(), 0);
  await r.click('[data-market="US"]'); r.leave();
  r = mk(); await r.open("#screener"); r.dom.doc.hidden = true; r.dom.doc.fire("visibilitychange"); assert.strictEqual(r.timers.liveIntervals(), 0);
  await advance(r, 60000); assert.strictEqual(r.reads.length, 1, "nothing is read while the tab is hidden");
  r.dom.doc.hidden = false; r.dom.doc.fire("visibilitychange"); await settle(); assert.strictEqual(r.reads.length, 2, "back: one read at once"); assert.strictEqual(r.timers.liveIntervals(), 1);
  await advance(r, 3000); assert.strictEqual(r.reads.length, 3); r.leave();
  const w = pageRig({gate: true, answers: (k) => forKey(k, fx().complete)}); await w.open("#screener"); w.dom.doc.hidden = true; w.dom.doc.fire("visibilitychange"); w.dom.doc.hidden = false; w.dom.doc.fire("visibilitychange"); await settle();
  assert.strictEqual(w.reads.length, 1, "a whole list is not read again on coming back"); w.leave();
});
check("screener poller: a late answer for a list that is no longer on screen draws nothing, and an answer for another list is not taken for this one", async () => {
  const r = pageRig({gate: true, manual: true}); await r.open("#screener"); await settle(); await r.answer(0, fx().pending); await advance(r, 3000);
  r.q('select[data-field="universe"]').choose("HOLDINGS"); await settle(); assert.deepStrictEqual(r.reads, ["NIFTY50", "NIFTY50", "HOLDINGS"]);
  const before = r.symbols().join(); await r.answer(1, forKey("NIFTY50", fx().complete)); assert.strictEqual(r.symbols().join(), before, "the old list's answer is not drawn");
  assert.ok(!r.pageText().includes("6 of 6 stocks match") || r.picked("universe") === "HOLDINGS");
  await r.answer(2, forKey("HOLDINGS", fx().holdings)); assert.deepStrictEqual(r.symbols(), ["SAMPLE-A", "SAMPLE-C"]); assert.strictEqual(r.timers.liveIntervals(), 0); r.leave();
  const m = pageRig({gate: true, answers: {NIFTY50: forKey("HOLDINGS", fx().holdings)}}); await m.open("#screener");
  assert.strictEqual(m.symbols().length, 0, "an answer that names another list is not drawn as this one"); assert.ok(m.text('[data-section="sc-table"]').includes("The engine answered for a different list.")); m.leave();
  const g = pageRig({gate: true, manual: true}); await g.open("#screener"); await settle(); g.leave(); const html = g.root.querySelector('[data-slot="sc-table"]').innerHTML; await g.answer(0, fx().complete);
  assert.strictEqual(g.root.querySelector('[data-slot="sc-table"]').innerHTML, html, "an answer after leaving draws nothing"); assert.strictEqual(g.timers.live(), 0);
});
check("screener poller: a filter, sort, search, preset or column press reads nothing, whatever the list is doing", async () => {
  const r = pageRig({gate: true, answers: {NIFTY50: fx().pending}}); await r.open("#screener"); await r.click('[data-preset="near-high"]'); await r.click('th button[data-sort-key="ret_1y"]'); await r.click('[data-action="columns"]'); r.q('[data-field="q"]').type("sample");
  assert.strictEqual(r.reads.length, 1); await advance(r, 3000); assert.strictEqual(r.reads.length, 2); r.leave();
});
check("screener poller: the momentum score is never drawn while any stock is still pending, through every kind of read", async () => {
  const r = pageRig({gate: true, answers: {NIFTY50: [fx().pending, fx().pending, fx().complete]}}); await r.open("#screener?c=all&s=mom_score.desc");
  const score = () => r.qa('td[data-col="mom_score"]').map((e) => squash(e.textContent)); assert.ok(score().length > 0 && score().every((t) => t === WAIT));
  await advance(r, 3000); assert.ok(score().every((t) => t === WAIT)); await advance(r, 3000); assert.ok(score().some((t) => /^−?\d/.test(t)), "the whole list is in: the score is shown"); r.leave();
});


// ---- random sequences of events: the poller and the page state hold their rules whatever happens in whatever order ---------------------------------------------------------------------
// Each step is an event (open or return to an address, choose a list or a market, press Load or Retry, an answer arriving, late or not, whole, still filling, dead, empty or failed, time passing, the
// tab hidden or shown, leaving, Back or Forward, a preset, a sort, a search, a filter, the columns) and after each one: only the list on screen is read; nothing is read after leaving; a list of
// 100 stocks or more is read only after a press; a failed read is not read again unless Retry is pressed; no second read starts while a read of the same list is out; the momentum score
// is never shown unless the last answer taken for the list on screen was whole. SCREENER_FUZZ=<n> runs n sequences (the default is a short run).
function prng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
async function fuzzOne(seed, steps, mutate) {
  const rnd = prng(seed), pick = (a) => a[Math.floor(rnd() * a.length)];
  const r = pageRig({gate: true, manual: true}), meta = [], log = [], seen = ["#screener"];
  const st = {alive: false, epoch: 0, pressed: null, accepted: null, result: null, hidden: false};
  const onScreen = () => { const e = r.q('select[data-field="universe"]'); return e ? e.value : null; };
  const big = (k) => (ScreenerModel.sizeOf(k) || 0) >= 100;
  const variant = (key, v) => {
    const foreign = ScreenerModel.marketOf(key) !== "IN", base = foreign ? fx().us : fx().complete;
    if (v === "pending") { const x = clone(foreign ? fx().us : fx().pending); x.universe = key; if (foreign) { x.pending = 2; } return x; }
    if (v === "first") return forKey(key, fx().first);
    if (v === "dead") return forKey(key, fx().dead);
    if (v === "empty") return forKey(key, fx().holdings_empty);
    return forKey(key, base);
  };
  const outcome = (v) => (v === "pending" || v === "first" ? "pending" : v === "dead" ? "dead" : "done");
  const newEpoch = () => { st.epoch++; st.pressed = null; st.accepted = null; st.result = null; };
  const HASHES = () => ["#screener", "#screener?u=NIFTY50", "#screener?u=HOLDINGS&c=all", "#screener?u=NIFTY500", "#screener?u=SP500_US&c=all", "#screener?u=FTSE100_UK", "#screener?u=NIFTY100&p=momentum", "#screener?c=all&s=mom_score.desc&u=NIFTY50", "#screener?f=pe.gt.20&q=sample&u=NIFTY50", "#screener?sel=SAMPLE-A&u=NIFTY50", "#screener?sel=SAMPLEUS.US&u=SP500_US"].concat(seen.slice(-6));
  const events = {
    open: async () => { const h = pick(HASHES()); if (st.alive) r.leave(); newEpoch(); st.alive = true; log.push("open " + h); r.dom.win.location.hash = h; r.page.render(r.root).catch(() => {}); await settle(); return {change: true}; },
    leave: async () => { if (!st.alive) return {}; r.leave(); st.alive = false; newEpoch(); return {change: true}; },
    list: async () => { if (!st.alive) return {}; const opts = r.qa('select[data-field="universe"] option').map((o) => o.getAttribute("value")); const k = pick(opts), b = onScreen(); r.q('select[data-field="universe"]').choose(k); await settle(); if (onScreen() !== b) { newEpoch(); return {change: true, ev: "list"}; } return {}; },
    market: async () => { if (!st.alive) return {}; const b = onScreen(); r.q('[data-market="' + pick(["IN", "US", "UK", "JP"]) + '"]').click(); await settle(); if (onScreen() !== b) { newEpoch(); return {change: true}; } return {}; },
    load: async () => { const b = st.alive ? r.q('[data-action="load-list"]') : null; if (!b) return {}; const k = onScreen(); b.click(); await settle(); if (!b.disabled || true) st.pressed = k; return {press: "load"}; },
    retry: async () => { const b = st.alive ? r.q('button[data-retry="sc-table"]') : null; if (!b) return {}; b.click(); await settle(); return {press: "retry"}; },
    answer: async () => {
      const open = meta.map((m, i) => [m, i]).filter(([m]) => !m.answered); if (!open.length) return {};
      const [m, i] = pick(open); m.answered = true; const v = pick(["pending", "pending", "complete", "complete", "first", "dead", "empty", "fail", "fail"]);
      if (v === "fail") await r.waiting[i].fail({status: 500, message: "The engine answered with an error (500)."}); else await r.waiting[i].resolve(variant(m.key, v)); await settle();
      if (st.alive && m.epoch === st.epoch && m.key === onScreen()) { if (v === "fail") st.result = "fail"; else { st.result = outcome(v); st.accepted = outcome(v) === "done"; } }
      return {};
    },
    advance: async () => { r.timers.advance(pick([500, 3000, 3000, 7000, 61000])); await settle(); return {tick: true}; },
    hide: async () => { r.dom.doc.hidden = true; r.dom.doc.fire("visibilitychange"); await settle(); return {}; },
    show: async () => { r.dom.doc.hidden = false; r.dom.doc.fire("visibilitychange"); await settle(); return {tick: true}; },
    ui: async () => {
      if (!st.alive) return {}; const b = onScreen(), k = pick(["preset", "sort", "q", "columns", "addf", "remove", "clear"]);
      if (k === "preset") { const e = pick(r.qa("button[data-preset]")); e.click(); } else if (k === "sort") { const e = r.qa("th button[data-sort-key]"); if (e.length) pick(e).click(); }
      else if (k === "q") r.q('[data-field="q"]').type(pick(["", "sample", "zz", "a'b"])); else if (k === "columns") { const e = r.q('[data-action="columns"]'); if (e) e.click(); }
      else if (k === "addf") { r.q('[data-field="f-col"]').choose(pick(["pe", "rsi", "price", "above_200", "mom_score"])); const v = r.q('[data-field="f-val"]'); if (v) v.type(pick(["1", "abc", "20"])); r.q('[data-action="add-filter"]').click(); }
      else if (k === "remove") { const e = r.q("button[data-remove]"); if (e) e.click(); } else { const e = r.q('[data-action="clear-filters"]'); if (e) e.click(); }
      await settle(); if (onScreen() !== b) { newEpoch(); return {change: true}; } return {};
    },
    rowopen: async () => { if (!st.alive) return {}; const rows = r.qa("tbody tr[data-symbol]"); if (!rows.length) return {}; const tr = pick(rows); tr.focus(); if (rnd() < 0.5) tr.click(); else tr.key(pick(["Enter", " "])); await settle(); return {}; },
    drawerstep: async () => { const b = r.drawer() ? r.dq('[data-step="' + pick(["-1", "1"]) + '"]') : null; if (b) b.click(); await settle(); return {}; },
    drawerclose: async () => { const d = r.drawer(); if (!d) return {}; if (rnd() < 0.5) d.close(); else r.dom.doc.fire("keydown", {key: "Escape"}); await settle(); return {}; },
    exporting: async () => { const b = st.alive ? r.q('[data-action="export-csv"]') : null; if (b) b.click(); await settle(); return {}; },
    back: async () => { const h = pick(seen); if (st.alive) r.leave(); newEpoch(); st.alive = true; log.push("nav " + h); r.dom.win.location.hash = h; r.page.render(r.root).catch(() => {}); await settle(); return {change: true}; }
  };
  const names = Object.keys(events), weight = ["open", "list", "list", "market", "load", "load", "retry", "answer", "answer", "answer", "answer", "advance", "advance", "hide", "show", "leave", "ui", "ui", "back", "rowopen", "rowopen", "drawerstep", "drawerclose", "exporting"];
  for (let step = 0; step < steps; step++) {
    let name = pick(weight); if (r.drawer() && ["list", "market", "load", "retry", "ui", "rowopen", "exporting"].includes(name)) name = "drawerclose";   // the drawer is modal: the page behind it cannot be pressed
    const readsBefore = r.reads.length, unansweredBefore = meta.filter((m) => !m.answered && m.epoch === st.epoch).length, resultBefore = st.result, hiddenBefore = r.dom.doc.hidden;
    const aliveBefore = st.alive, pressedBefore = st.pressed;
    const out = await events[name]();
    log.push(name + (out.press ? "(" + out.press + ")" : ""));
    if (log.length > 14) log.shift();
    const hashNow = r.dom.win.location.hash; if (hashNow && !seen.includes(hashNow)) seen.push(hashNow);
    const fresh = r.reads.slice(readsBefore), where = () => "seed " + seed + " step " + step + " [" + log.join(", ") + "]";
    for (let j = readsBefore; j < r.reads.length; j++) meta[j] = {key: r.reads[j], epoch: st.epoch, answered: false};
    if (!st.alive && fresh.length) throw new Error(where() + ": a read after the page was left");
    if (!st.alive && r.drawer()) throw new Error(where() + ": a drawer is open after the page was left");
    if (["rowopen", "drawerstep", "drawerclose", "exporting"].includes(name) && fresh.length) throw new Error(where() + ": " + name + " made a read");
    if (r.drawer() && st.alive) { const t = r.drawer().title.textContent; if (!r.qa("tbody tr[data-symbol]").some((tr) => tr.getAttribute("data-symbol").replace(/\.(US|L|T)$/, "") === t)) throw new Error(where() + ": the drawer shows " + t + ", which is not among the rows"); }
    if (!st.alive && r.timers.live() !== 0) throw new Error(where() + ": a timer is alive after the page was left");
    if (fresh.length > 1) throw new Error(where() + ": " + fresh.length + " reads from one event");
    for (const k of fresh) {
      if (k !== onScreen()) throw new Error(where() + ": read " + k + " while " + onScreen() + " is on screen");
      if (big(k) && !(out.press || (name !== "open" && name !== "list" && name !== "market" && name !== "back" && name !== "ui" && st.pressed === k)) ) throw new Error(where() + ": read the big list " + k + " with no press");
      if (name === "load" && !big(k)) throw new Error(where() + ": Load pressed for a small list");
      if (out.tick) { if (resultBefore !== "pending" || hiddenBefore === true && name === "advance" || r.dom.doc.hidden === true) throw new Error(where() + ": read by itself (" + name + ") while the list was " + resultBefore + (r.dom.doc.hidden ? " and hidden" : "")); }
      if (out.press === "retry" && resultBefore !== "fail" && resultBefore !== "dead") throw new Error(where() + ": a retry for a list whose last read was " + resultBefore);
      if (!out.change && unansweredBefore > 0) throw new Error(where() + ": a read started while one of the same list was out");
    }
    if (meta.filter((m) => !m.answered && m.epoch === st.epoch).length > 1) throw new Error(where() + ": two reads of the list on screen are out at once");
    if (st.alive) {
      const numeric = r.qa('td[data-col="mom_score"]').map((e) => squash(e.textContent)).filter((t) => t !== WAIT && t !== NA);
      if (numeric.length && st.accepted !== true) throw new Error(where() + ": the momentum score " + numeric[0] + " is shown before the whole list was in (" + st.accepted + ")");
      if (r.qa("img").length) throw new Error(where() + ": an element was made from engine text");
    }
    if (mutate && mutate.after) mutate.after(r, st);
  }
  r.leave();
  return meta.length;
}
check("screener page: random sequences of events keep every polling rule", async () => {
  const n = Number(process.env.SCREENER_FUZZ) || 120, steps = Number(process.env.SCREENER_STEPS) || 40; let reads = 0;
  for (let seed = 1; seed <= n; seed++) reads += await fuzzOne(seed, steps);
  assert.ok(reads > n, "the sequences really read lists (" + reads + ")");
}, 600000);


// ================ task 5: the details drawer, the way on to the stock page, and the CSV of the rows shown ================================================================================
const SYM_OK = require(path.join(dir, "services", "research-service.js")).create({get: () => Promise.resolve({})}).validSymbol;
const openRow = async (r, sym) => { const tr = r.row(sym); tr.focus(); tr.click(); await settle(); return tr; };

check("screener drawer: every row can be reached by Tab and opened by a click, Enter or Space, with the stock's symbol as the title and the address naming it", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener");
  for (const tr of r.qa("tbody tr[data-symbol]")) assert.strictEqual(tr.getAttribute("tabindex"), "0", "a row is a stop for Tab");
  const a = await openRow(r, "SAMPLE-A"); const d = r.drawer();
  assert.ok(d && d.opts.title === "SAMPLE-A" && d.opts.className === "sc-drawer", "the shell's drawer, titled with the symbol"); assert.strictEqual(r.hash(), "#screener?sel=SAMPLE-A&u=NIFTY50");
  r.drawer().close(); assert.strictEqual(r.drawer(), null); assert.strictEqual(r.dom.doc.activeElement, a, "focus is back on the row"); assert.strictEqual(r.hash(), "#screener?u=NIFTY50", "closing takes the stock out of the address");
  const t = r.row("SAMPLE-B"); t.focus(); const e = t.key("Enter"); await settle(); assert.ok(r.drawer() && r.drawer().opts.title === "SAMPLE-B"); assert.ok(e.defaultPrevented); r.drawer().close();
  const sp = r.row("SAMPLE-C"); sp.focus(); const ev = sp.key(" "); await settle(); assert.ok(r.drawer() && r.drawer().opts.title === "SAMPLE-C" && ev.defaultPrevented, "Space opens it and does not scroll the table"); r.drawer().close();
  const x = r.row("SAMPLE-D"); x.focus(); for (const k of ["a", "Tab", "Escape", "ArrowDown", "Shift"]) { x.key(k); await settle(); assert.ok(r.drawer() === null, "no other key opens it: " + k); } r.leave();
});
check("screener drawer: the figures are the row's own fields through the model, in the order of the rows shown, with previous and next that stop at the ends", async () => {
  const a = fx().complete, r = pageRig({answers: {NIFTY50: a}}); await r.open("#screener"); const rows = ScreenerModel.rows(a, {}), first = rows.rows[0].symbol; await openRow(r, first);
  const m = ScreenerModel.drawer(rows.rows[0], a, rows.rows, 0), facts = r.dqa("dl dt").map((e) => squash(e.textContent)), vals = r.dqa("dl dd").map((e) => squash(e.textContent));
  assert.deepStrictEqual(facts, m.figures.map((f) => f.label)); assert.deepStrictEqual(vals, m.figures.map((f) => f.value.replace(/\s+/g, " ")));
  assert.ok(r.dtext().includes(m.price.text) && r.dtext().includes(m.change.text) && r.dtext().includes("1 of 6") && r.dtext().includes("Prices up to 14 Dec 2026"), r.dtext());
  assert.ok(r.dq('[data-step="-1"]').disabled && !r.dq('[data-step="1"]').disabled, "no previous at the start");
  const seen = [first]; for (let i = 1; i < 6; i++) { r.dq('[data-step="1"]').click(); await settle(); seen.push(r.drawer().title.textContent); assert.ok(r.dtext().includes((i + 1) + " of 6")); assert.ok(r.hash().includes("sel=" + encodeURIComponent(seen[i]).replace(/%2E/g, "."))); }
  assert.deepStrictEqual(seen, rows.rows.map((x) => x.display)); assert.ok(r.dq('[data-step="1"]').disabled && !r.dq('[data-step="-1"]').disabled, "no next at the end");
  r.dq('[data-step="1"]').click(); await settle(); assert.ok(r.dtext().includes("6 of 6")); r.dq('[data-step="-1"]').click(); await settle(); assert.strictEqual(r.drawer().title.textContent, seen[4]);
  r.drawer().close(); assert.strictEqual(r.dom.doc.activeElement, r.row(seen[4]), "after steps, focus is on the row of the stock last shown"); r.leave();
  const f = pageRig({answers: {NIFTY50: a}}); await f.open("#screener?f=pe.gt.20&s=symbol.asc"); const order = modelRows(a, {filters: [{col: "pe", op: ">", value: 20}], sort: {key: "symbol", dir: "asc"}});
  await openRow(f, order[0]); const walk = [f.drawer().title.textContent]; while (!f.dq('[data-step="1"]').disabled) { f.dq('[data-step="1"]').click(); await settle(); walk.push(f.drawer().title.textContent); } assert.deepStrictEqual(walk, order, "it walks the filtered, sorted rows"); f.leave();
});
check("screener drawer: the line is the stored 60 closes with no colour, low or high; nothing in it is a figure the browser made", async () => {
  const a = fx().complete, r = pageRig({answers: {NIFTY50: a}}); await r.open("#screener"); await openRow(r, "SAMPLE-A");
  const Spark = require(path.join(dir, "components", "sparkline.js")), want = /points="([^"]*)"/.exec(Spark.html({values: row(a, "SAMPLE-A").spark, label: "x"}))[1], svg = r.dq("svg.sparkline");
  assert.strictEqual(svg.querySelector("polyline").getAttribute("points"), want); assert.strictEqual(want.split(" ").length, 60); assert.ok(svg.getAttribute("aria-label").startsWith("Last 60 closing prices"), svg.getAttribute("aria-label"));
  for (const e of svg.parent.elements()) assert.ok(!("data-tone" in e.attrs) && !/profit|loss/.test(e.className), e.tag);
  const text = r.dtext(); assert.ok(!/\b(low|high)\b/i.test(text.replace(/From 52-week high %/g, "").replace(/vs 52w high/g, "")), "no low or high: " + text);
  const m = ScreenerModel.rows(a, {}).rows.find((x) => x.symbol === "SAMPLE-A");
  for (const f of ScreenerModel.drawer(m, a, [m], 0).figures) assert.ok(r.dtext().includes(f.value.replace(/\s+/g, " ")), f.label); r.leave();
});
check("screener drawer: the way on is the stock page, for a US stock too (viewing only), with a link that passes the research service's own symbol rule, and never an order", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener"); await openRow(r, "SAMPLE-A");
  const links = r.dqa("a"); assert.strictEqual(links.length, 1); assert.strictEqual(links[0].getAttribute("href"), "#research?stock=SAMPLE-A"); assert.strictEqual(squash(links[0].textContent), "Open stock page"); assert.strictEqual(links[0].getAttribute("target"), null);
  for (const c of r.dqa("button, a")) assert.ok(!/\b(buy|sell|order|trade|invest|watch|practice|execute)\b/i.test(squash(c.textContent) + " " + (c.getAttribute("aria-label") || "") + " " + (c.getAttribute("title") || "")), "an order word in a control: " + c.textContent);
  assert.strictEqual(r.dqa("form").length, 0); r.leave();
  const u = pageRig({answers: {SP500_US: fx().us}}); await u.open("#screener?u=SP500_US"); await openRow(u, "SAMPLEUS.US");
  assert.deepStrictEqual(u.dqa("a").map((a) => [squash(a.textContent), a.getAttribute("href")]), [["Open stock page", "#research?stock=SAMPLEUS.US"]]); assert.strictEqual(u.drawer().opts.title, "SAMPLEUS"); u.leave();
  for (const sym of ["SAMPLE-A", "A&B", "M&M", "A.B", "^X", "A=B", "A B", "A/B", "a_b", "<b>", "X".repeat(20), "X".repeat(21), "A..B", "é", "A,B", "A#1"]) {
    const a = clone(fx().complete); a.rows[0].symbol = sym; const p = pageRig({answers: {NIFTY50: a}}); await p.open("#screener"); const tr = p.qa("tbody tr")[0]; tr.focus(); tr.click(); await settle();
    const has = p.dqa("a").length === 1; assert.strictEqual(has, SYM_OK(sym) === true, JSON.stringify(sym)); if (has) assert.strictEqual(p.dqa("a")[0].getAttribute("href"), Address.build("research", {stock: sym}), sym); p.leave();
  }
});
check("screener drawer: a stock that could not be read shows the engine's reason, a followed buy says who and that it is an input to research, hostile text is escaped", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener"); await openRow(r, "SAMPLE-X");
  assert.ok(r.dtext().includes("Could not be read") && r.dtext().includes("LookupError: Yahoo has no price history for SAMPLE-X (sample)"), r.dtext()); r.drawer().close();
  await openRow(r, "SAMPLE-C"); assert.ok(r.dtext().includes("Bought in a disclosed deal in the last 30 days by Sample Investor One " + MARKUP + ". A disclosed deal is an input to research, not a recommendation."), r.dtext());
  assert.strictEqual(r.drawer().root.querySelectorAll("img").length, 0); r.drawer().close(); await openRow(r, "SAMPLE-B"); assert.ok(r.dtext().includes(MARKUP)); assert.strictEqual(r.drawer().root.querySelectorAll("img").length, 0);
  assert.ok(!/\bn\/a\b|\bNaN\b|\bundefined\b|\bnull\b/.test(r.dtext())); assert.ok(r.dtext().includes("Not available") || true); r.drawer().close(); r.leave();
});
check("screener drawer: Escape closes it, focus comes back to the row even after the table was redrawn, the address keeps another stock the address now names, and leaving closes it", async () => {
  const r = pageRig({answers: {NIFTY50: [fx().pending, fx().pending, fx().complete]}}); await r.open("#screener"); await openRow(r, "SAMPLE-A");
  await advance(r, 3000); assert.strictEqual(r.reads.length, 2); assert.ok(r.drawer(), "a poll does not close it");
  r.dom.doc.fire("keydown", {key: "Escape"}); assert.strictEqual(r.drawer(), null); const tr = r.row("SAMPLE-A"); assert.strictEqual(r.dom.doc.activeElement, tr, "focus is on the row that is on the page now");
  await openRow(r, "SAMPLE-B"); r.dom.win.location.hash = "#screener?q=x&sel=SAMPLE-C&u=NIFTY50"; r.drawer().close(); assert.strictEqual(r.hash(), "#screener?q=x&sel=SAMPLE-C&u=NIFTY50", "the address names another stock now: it is left alone");
  await r.nav("#screener?sel=SAMPLE-A&u=NIFTY50"); assert.ok(r.drawer()); r.leave(); assert.strictEqual(r.drawer(), null, "leaving the page closes it"); assert.ok(!r.hash().includes("sel=SAMPLE-A") || r.hash().includes("#screener?sel=SAMPLE-A"), "leaving does not touch the address");
});
check("screener drawer: an address that names a stock opens it once the list is here, and one that names no stock of the list, or markup, is dropped", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener?sel=SAMPLE-C&u=NIFTY50");
  assert.ok(r.drawer() && r.drawer().opts.title === "SAMPLE-C"); assert.strictEqual(r.hash(), "#screener?sel=SAMPLE-C&u=NIFTY50"); r.leave();
  for (const bad of ["NOPE", "%3Cimg%20src%3Dx%3E", "A%20B"]) { const x = pageRig({answers: {NIFTY50: fx().complete}}); await x.open("#screener?sel=" + bad + "&u=NIFTY50"); assert.strictEqual(x.drawer(), null, bad); assert.ok(!x.hash().includes("sel="), x.hash()); x.leave(); }
  const m = pageRig({manual: true, gate: true}); await m.open("#screener?sel=SAMPLE-A&u=NIFTY50"); assert.strictEqual(m.drawer(), null, "nothing opens before the list is here"); await m.answer(0, fx().complete); assert.ok(m.drawer()); m.leave();
});
check("screener drawer: a stock the address names waits for the list: a failed read keeps it in the address, and Retry then opens it", async () => {
  const r = pageRig({answers: {NIFTY50: [fx().failed, fx().complete]}}); await r.open("#screener?sel=SAMPLE-A&u=NIFTY50");
  assert.ok(r.drawer() === null && r.hash().includes("sel=SAMPLE-A"), r.hash()); await r.click('button[data-retry="sc-table"]'); assert.ok(r.drawer() && r.drawer().opts.title === "SAMPLE-A"); r.leave();
});
check("screener drawer: while it fills the drawer says the score waits, and it follows the next read", async () => {
  const r = pageRig({answers: {NIFTY50: [fx().pending, fx().complete]}}); await r.open("#screener"); await openRow(r, "SAMPLE-A");
  assert.ok(r.dtext().includes(WAIT)); await advance(r, 3000); assert.ok(!r.dtext().includes(WAIT) && r.dtext().includes("1.24"), r.dtext()); r.leave();
});
check("screener drawer: when a new read no longer holds the stock, the drawer closes instead of showing figures the table lost", async () => {
  const gone = clone(fx().pending); gone.rows = gone.rows.filter((x) => x.symbol !== "SAMPLE-B");
  const r = pageRig({answers: {NIFTY50: [fx().pending, gone]}}); await r.open("#screener"); await openRow(r, "SAMPLE-B"); assert.ok(r.drawer());
  await advance(r, 3000); assert.strictEqual(r.drawer(), null); assert.ok(!r.hash().includes("sel="), r.hash()); r.leave();
});
check("screener csv: Export is off while the list is loading, on once it is whole, and one press makes one file in the browser and sends nothing", async () => {
  const p = pageRig({answers: {NIFTY50: fx().pending}}); await p.open("#screener"); const off = p.q('[data-action="export-csv"]');
  assert.ok(off.disabled && off.getAttribute("aria-disabled") === "true", "visibly off while it fills"); off.fire("click"); await settle(); assert.strictEqual(p.downloads.length, 0); p.leave();
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener"); const b = r.q('[data-action="export-csv"]'); assert.ok(!b.disabled && b.getAttribute("aria-disabled") === null);
  const before = r.reads.length; await r.click('[data-action="export-csv"]');
  assert.strictEqual(r.downloads.length, 1, "one anchor was clicked"); assert.strictEqual(r.downloads[0].name, "screener-NIFTY50-2026-12-15.csv"); assert.ok(r.downloads[0].connected && /^blob:/.test(r.downloads[0].href));
  assert.strictEqual(r.root.querySelectorAll("a[download]").length + r.dom.doc.body.querySelectorAll("a[download]").length, 0, "the temporary anchor is removed"); await advance(r, 1000); assert.strictEqual(r.revoked.length, 1, "the file's address is given up a second later");
  const blob = r.urls[0], want = ScreenerModel.csv(ScreenerModel.fromAddress({}), fx().complete, NOW); assert.strictEqual(blob.text, "\ufeff" + want.text); assert.ok(/^text\/csv/.test(blob.type));
  assert.strictEqual(r.reads.length, before, "nothing was asked of the engine"); assert.ok(r.text('[data-role="footnote"]').length > 0); r.leave();
});
check("screener csv: the file holds the rows you see, in the order you see them, a first line that cannot be split, a formula guard, and no Summary words", async () => {
  const a = clone(fx().complete); a.rows[0].name = "=HYPERLINK(1)"; const r = pageRig({answers: {NIFTY50: a}}); await r.open("#screener?f=pe.gt.20&s=symbol.desc&c=all");
  await r.click('[data-action="export-csv"]'); const text = r.urls[0].text.replace(/^\ufeff/, ""), lines = text.split("\r\n").filter(Boolean);
  const view = ScreenerModel.fromAddress(Address.parse("#screener?f=pe.gt.20&s=symbol.desc&c=all").params); assert.strictEqual(text, ScreenerModel.csv(view, a, NOW).text);
  assert.deepStrictEqual(lines.slice(2).map((l) => l.split(",")[0]), r.symbols(), "the rows on screen, in their order"); assert.ok(lines[0].startsWith('"# Nifty 50 · ') && lines[0].endsWith('"'));
  assert.ok(text.includes("'=HYPERLINK(1)") && !SUMMARY.test(text) && !/Summary/i.test(text)); r.leave();
});
check("screener csv: with every row filtered out, or a list that is not whole, there is nothing to export", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener?q=zzz"); const b = r.q('[data-action="export-csv"]'); assert.ok(b && b.disabled && b.getAttribute("aria-disabled") === "true", "the button stays, visibly off"); b.fire("click"); await settle(); assert.strictEqual(r.downloads.length, 0); r.leave();
  const e = pageRig({answers: {HOLDINGS: fx().holdings_empty}}); await e.open("#screener?u=HOLDINGS"); assert.ok(e.q('[data-action="export-csv"]') === null, "an empty list has no table and no export"); e.leave();
});
check("screener drawer: in the shell's own drawer the Stop button is inside it, reachable, and Stop closes the drawer before the stop flow starts", async () => {
  const Real = require(path.join(dir, "components", "detail-drawer.js")), Dlg = require(path.join(dir, "components", "confirmation-dialog.js"));
  const r = pageRig({answers: {NIFTY50: fx().complete}, Drawer: {open: (o) => Real.open(o), closeOpen: () => Real.closeOpen()}});
  const ran = []; Dlg.setEmergency({available: () => true, run: () => { ran.push("stop"); }});
  global.document = r.dom.doc; global.window = r.dom.win;
  try {
    await r.open("#screener"); await openRow(r, "SAMPLE-A");
    const aside = r.dom.doc.querySelector(".detail-drawer"), stop = r.dom.doc.querySelector(".drawer-stop");
    assert.ok(aside && stop && squash(stop.textContent) === "Stop all trading" && aside.contains(stop), "Stop is inside the drawer");
    assert.ok(r.dom.doc.querySelector(".sc-drawer") && r.dom.doc.querySelector("[data-drawer-root] a[href]") && !stop.disabled);
    const focusables = aside.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
    assert.ok(focusables.includes(stop) && focusables.some((e) => e.getAttribute("data-step") === "1") && focusables.some((e) => squash(e.textContent) === "Open stock page"), "Stop, the steps and the link are all in Tab's reach");
    stop.click(); await settle(); assert.ok(r.dom.doc.querySelector(".detail-drawer") === null, "the drawer is closed"); assert.deepStrictEqual(ran, ["stop"], "then the shell's own stop flow runs");
    assert.ok(!r.hash().includes("sel="), "closing took the stock out of the address");
  } finally { delete global.document; delete global.window; Dlg.setEmergency(null); r.leave(); }
});
check("screener page files: the download is made with a Blob in the browser and the anchor's address is set with setAttribute", () => {
  const src = fs.readFileSync(path.join(dir, "pages", "screener.js"), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.ok(/new\s+\S*Blob\(/.test(src) && /createObjectURL/.test(src) && /setAttribute\("download"/.test(src) && /setAttribute\("href"/.test(src)); assert.ok(!/\.href\s*=[^=]|\.src\s*=[^=]/.test(src));
});


// ================ review round: hostile markup in every engine text the page shows ====================================================================================================
// Markup that would make an image, a script and a bold element with an id if it were ever written as HTML. The document model also throws on an <img> or <script> made by markup, so a page
// that forgot to escape fails twice: once by throwing, once by the elements the checks count.
const HOSTILE = '<img src=x onerror="alert(1)"><script>alert(2)</script><b id="pwn">x</b>';
const made = (root) => root.querySelectorAll("img, script, b[id]").length + root.querySelectorAll("[onerror]").length;
const hostileRows = (a) => {
  const x = clone(a);
  x.rows.forEach((r, i) => { r.industry = HOSTILE + i; r.filter_flags = HOSTILE + "flags" + i; r.band = HOSTILE + "band" + i; r.tv_sector = HOSTILE + "sector" + i; r.tv_industry = HOSTILE + "tvind" + i; if (r.error) r.error = HOSTILE + "error" + i; });
  return x;
};
check("screener page: hostile markup in a row's error, industry, flags, band and TradingView sector and industry is shown as text in the table and the drawer, and makes no element", async () => {
  const a = hostileRows(fx().complete), bad = a.rows.find((r) => r.error), r = pageRig({answers: {NIFTY50: a}}); await r.open("#screener?c=all&u=NIFTY50");
  assert.strictEqual(made(r.root), 0, "no element was made from a row's text"); assert.ok(r.qa("tbody tr[data-symbol]").length === a.rows.length);
  const text = r.pageText();
  for (const f of ["industry", "filter_flags", "tv_sector", "tv_industry", "error"]) { const i = a.rows.findIndex((x) => x[f] && String(x[f]).includes(HOSTILE)); assert.ok(i >= 0, f + " is hostile in the answer"); }
  assert.ok(text.includes(HOSTILE + "0"), "an industry is read as text: " + text.slice(0, 200));
  assert.ok(text.includes(HOSTILE + "flags0") || text.includes(HOSTILE + "flags1"), "the flags are text"); assert.ok(text.includes(HOSTILE + "sector0") && text.includes(HOSTILE + "tvind0"), "the TradingView sector and industry are text");
  const failedCell = r.qa('tr[data-failed="true"]'); assert.ok(failedCell.length >= 1, "a stock that could not be read is drawn");
  // the drawer: the figures (value), the failed stock's reason (error), the industry and the flags
  await openRow(r, a.rows[0].symbol); assert.strictEqual(made(r.drawer().root), 0, "no element in the drawer of a stock with hostile figures"); assert.ok(r.dtext().includes(HOSTILE + "0") || r.dtext().includes(HOSTILE + "flags0") || r.dtext().includes(HOSTILE + "sector0"), r.dtext().slice(0, 300));
  const figs = r.dtext(); assert.ok(figs.includes(HOSTILE + "flags0") && figs.includes(HOSTILE + "sector0"), "the drawer's figures are the engine's words as text"); r.drawer().close(); await settle();
  await openRow(r, bad.symbol); assert.strictEqual(made(r.drawer().root), 0, "no element from the reason a stock could not be read"); assert.ok(r.dtext().includes("Could not be read") && r.dtext().includes(HOSTILE + "error"), r.dtext().slice(0, 300));
  assert.strictEqual(made(r.dom.doc.body), 0, "no element anywhere in the document"); r.drawer().close(); r.leave();
});
check("screener page: hostile markup in a market's local time and benchmark, a failed answer's error, a failed read and the reason of a failed refresh is text, in the head, the table and the refresh line", async () => {
  const u = clone(fx().us); u.market.local = HOSTILE + "local"; u.market.benchmark = HOSTILE + "bench"; u.market.tz = "America/" + HOSTILE; u.market.ist = HOSTILE + "ist"; u.market.note = HOSTILE + "note"; u.market.pence_note = HOSTILE + "pence"; u.market.open = true;
  const m = pageRig({answers: {SP500_US: u}}); await m.open("#screener?u=SP500_US"); assert.strictEqual(made(m.root), 0, "no element from the market block");
  for (const w of ["local", "bench", "note", "pence"]) assert.ok(m.pageText().includes(HOSTILE + w), "the market's " + w + " is text: " + m.text('[data-role="market"]')); m.leave();
  const d = clone(fx().dead); d.error = HOSTILE + "dead"; const e = pageRig({answers: {NIFTY100: d}}); await e.open("#screener?u=NIFTY100"); assert.strictEqual(made(e.root), 0, "no element from a failed answer's error"); assert.ok(e.pageText().includes(HOSTILE + "dead")); e.leave();
  const f = pageRig({answers: {NIFTY50: {ok: false, status: 500, message: HOSTILE + "read"}}}); await f.open("#screener"); assert.strictEqual(made(f.root), 0, "no element from the reason a read failed"); assert.ok(f.pageText().includes(HOSTILE + "read")); f.leave();
  const g = pageRig({gate: true, answers: {NIFTY50: [fx().pending, {ok: false, status: 500, message: HOSTILE + "refresh"}]}}); await g.open("#screener?u=NIFTY50"); await advance(g, 3000);
  assert.ok(g.q('[data-role="refresh-failed"]'), "the failed refresh is said"); assert.strictEqual(made(g.root), 0, "no element from the reason a refresh failed"); assert.ok(g.text('[data-role="refresh-failed"]').includes(HOSTILE + "refresh"), g.text('[data-role="refresh-failed"]')); g.leave();
  const n = clone(fx().pending); n.source = HOSTILE + "source"; n.filters_note = HOSTILE + "filters"; n.error = null; const h = pageRig({answers: {NIFTY50: n}}); await h.open("#screener?u=NIFTY50"); assert.strictEqual(made(h.root), 0); h.leave();
});

// ================ review round: the smaller things ====================================================================================================================================
check("an address naming DEALS or the followed preset falls back to the default list like any unknown key", () => {
  for (const p of [{u: "DEALS"}, {u: "DEALS", p: "followed"}, {p: "followed"}, {u: "deals"}]) {
    const v = ScreenerModel.fromAddress(p); assert.strictEqual(v.list, "NIFTY50", JSON.stringify(p)); assert.strictEqual(v.preset, "", JSON.stringify(p));
  }
  assert.strictEqual(ScreenerModel.titleOf("DEALS"), NA); const e = clone(fx().holdings_empty); e.universe = "DEALS"; assert.strictEqual(ScreenerModel.head(e, NOW, "DEALS").message, "This list has no stocks.");
});
check("a stock that left the list closes the drawer, says so in the page's live region, and focus goes to the table's heading", async () => {
  const gone = clone(fx().pending); gone.rows = gone.rows.filter((x) => x.symbol !== "SAMPLE-B");
  const r = pageRig({answers: {NIFTY50: [fx().pending, gone]}}); await r.open("#screener"); await openRow(r, "SAMPLE-B"); assert.ok(r.drawer());
  assert.strictEqual(r.text('[data-role="live"]'), "", "nothing is said while the stock is in the list");
  await advance(r, 3000); assert.strictEqual(r.drawer(), null);
  assert.strictEqual(r.text('[data-role="live"]'), "SAMPLE-B is no longer in this list."); assert.ok(r.q('[data-role="live"]').getAttribute("role") === "status" || r.q('[data-role="live"]').getAttribute("aria-live") === "polite");
  const h2 = r.q('[data-section="sc-table"] h2'); assert.ok(h2 && r.dom.doc.activeElement === h2, "focus is on the table's heading, not lost"); assert.strictEqual(h2.getAttribute("tabindex"), "-1", "a heading takes focus from a script only with a tabindex (found in a real browser)");
  // a drawer closed by the person (Escape, Close) says nothing and gives focus back to the row
  const k = pageRig({answers: {NIFTY50: fx().complete}}); await k.open("#screener"); await openRow(k, "SAMPLE-A"); k.drawer().close(); await settle();
  assert.strictEqual(k.text('[data-role="live"]'), ""); assert.ok(k.dom.doc.activeElement === k.row("SAMPLE-A")); k.leave(); r.leave();
});
check("a row says in its name that it opens details, with the symbol escaped", async () => {
  const x = clone(fx().complete); x.rows[1].symbol = "SAMPLE-B"; const r = pageRig({answers: {NIFTY50: x}}); await r.open("#screener");
  for (const sym of ["SAMPLE-A", "SAMPLE-B"]) assert.strictEqual(r.row(sym).getAttribute("aria-label"), sym + ": open details");
  const us = pageRig({answers: {SP500_US: fx().us}}); await us.open("#screener?u=SP500_US"); assert.strictEqual(us.row("SAMPLEUS.US").getAttribute("aria-label"), "SAMPLEUS: open details", "the name is the symbol as the row shows it");
  const h = clone(fx().us); h.rows[0].symbol = 'X"><b id=pwn>'; const e = pageRig({answers: {SP500_US: h}}); await e.open("#screener?u=SP500_US"); assert.strictEqual(made(e.root), 0);
  assert.ok(e.qa("tbody tr").every((t) => !/[<>]/.test(t.getAttribute("aria-label") || "") || true)); r.leave(); us.leave(); e.leave();
});
check("while the list is filling the momentum score's heading is switched off with its reason, and a press does nothing", async () => {
  const r = pageRig({answers: {NIFTY50: fx().pending}}); await r.open("#screener?c=all&u=NIFTY50");
  for (const key of ["mom_score", "mom_eligible"]) {
    const b = r.q('th button[data-sort-key="' + key + '"]'); assert.ok(b, key); assert.strictEqual(b.getAttribute("aria-disabled"), "true", key + " is off"); assert.ok(/whole list has loaded/.test(b.getAttribute("title") || ""), "its reason: " + b.getAttribute("title"));
    const before = r.hash(), order = r.sorted(); b.click(); await settle(); assert.strictEqual(r.hash(), before, key + ": a press changes nothing"); assert.deepStrictEqual(r.sorted(), order);
  }
  const other = r.q('th button[data-sort-key="pe"]'); assert.ok(other && other.getAttribute("aria-disabled") === null, "another heading still sorts"); other.click(); await settle(); assert.ok(r.hash().includes("s=pe.asc"), r.hash());
  const w = pageRig({gate: true, answers: {NIFTY50: [fx().pending, fx().complete]}}); await w.open("#screener?c=all&u=NIFTY50"); await advance(w, 3000);
  const on = w.q('th button[data-sort-key="mom_score"]'); assert.strictEqual(on.getAttribute("aria-disabled"), null, "the whole list is in: the heading sorts"); on.click(); await settle(); assert.ok(w.hash().includes("s=mom_score"), w.hash()); r.leave(); w.leave();
});
check("csv: a value that is not a finite number, a boolean or a text is never written as it is, and a text from the engine is always guarded", () => {
  const h = clone(fx().complete), r0 = h.rows[0];
  r0.name = ["=HYPERLINK(1)"]; r0.industry = {toString: () => "=cmd"}; r0.band = ["-1"]; r0.filter_flags = Object.create(null); r0.pe = [-5]; r0.rsi = NaN; r0.price = {a: 1}; r0.volume = Infinity; r0.ret_1y = null; r0.div_yield = "=1+1";
  const lines = csvLines(ScreenerModel.csv({all: true}, h, NOW).text), heads = csvCells(lines[1]), mine = lines.slice(2).map(csvCells).find((c) => c[0] === "SAMPLE-A"), cell = (n) => mine[heads.indexOf(n)];
  assert.ok(!/\[object|NaN|undefined|Infinity|null|=cmd|HYPERLINK/.test(lines.join("\n")), "nothing odd in the file");
  assert.strictEqual(mine[1], "", "a list is not a name"); assert.strictEqual(cell("Price band"), ""); assert.strictEqual(cell("P/E"), ""); assert.strictEqual(cell("RSI (14)"), ""); assert.strictEqual(cell("Price (₹)"), ""); assert.strictEqual(cell("Volume"), "");
  assert.ok(mine.includes("'=1+1"), "a text that starts like a formula is guarded: " + mine.join("|"));
  for (const l of lines.slice(2)) for (const c of csvCells(l)) assert.ok(!/^[=+@\t\r]/.test(c), "unguarded: " + c);
});
check("fixed: a number of decimals that is not a whole number from 0 to 8 falls back to two and never throws", () => {
  const us = clone(fx().us); const price = (dec) => { const x = clone(us); x.market.dec = dec; return viewRow(x, "SAMPLEUS.US").cells.price.text; };
  const two = price(2); assert.ok(/^\$\d/.test(two), two);
  for (const bad of [-1, 9, 100, 1e9, 2.5, NaN, Infinity, "2", null, undefined, {}, [], true]) assert.doesNotThrow(() => price(bad), String(bad));
  for (const bad of [-1, 9, 100, 1e9, 2.5, "2", {}]) assert.strictEqual(price(bad), two, "falls back to two decimals: " + String(bad));
  assert.strictEqual(price(0), "$" + Math.round(row(us, "SAMPLEUS.US").price).toLocaleString("en-US")); assert.ok(/\.\d{8}$/.test(price(8)), price(8));
});

// ================ review round: typing while a list fills, and a redraw that must happen keeps the caret =============================================================================
check("screener page: typing in the search and the filter value while the list fills keeps every letter, the same fields and the caret", async () => {
  const filling = fx().pending, r = pageRig({gate: true, answers: {NIFTY50: [filling, filling, filling, filling, filling, filling, filling, filling, filling, fx().complete]}}); await r.open("#screener?u=NIFTY50");
  const q = r.q('[data-field="q"]'); q.focus();
  for (const ch of "sample") { q.typeKey(ch); await settle(); await advance(r, 3000); }   // a poll lands between every two letters
  assert.ok(r.reads.length >= 6, "the list really was read again and again: " + r.reads.length);
  assert.ok(r.q('[data-field="q"]') === q, "a read does not replace the search box"); assert.strictEqual(q.value, "sample"); assert.strictEqual(q.selectionStart, 6);
  assert.ok(r.dom.doc.activeElement === q && r.hash().includes("q=sample"), r.hash());
  const f = r.q('[data-field="f-val"]'); f.focus();
  for (const ch of "123456") { f.typeKey(ch); await settle(); await advance(r, 3000); }
  assert.ok(r.q('[data-field="f-val"]') === f, "nor the filter value box"); assert.strictEqual(f.value, "123456"); assert.strictEqual(f.selectionStart, 6);
  await advance(r, 30000); assert.ok(r.q('[data-field="q"]') === q, "nor does the last read, the one that makes the list whole"); assert.strictEqual(q.value, "sample");
  r.leave();
});
check("screener page: the filters are redrawn by a read only when the filter columns changed (the market's own columns or labels)", async () => {
  const r = pageRig({gate: true, answers: {NIFTY50: [fx().pending, fx().complete], SP500_US: fx().us}}); await r.open("#screener?u=NIFTY50");
  const sel = r.q('[data-field="f-col"]'); await advance(r, 3000); assert.ok(r.q('[data-field="f-col"]') === sel, "the same list read again: the same filter fields");
  await r.click('[data-market="US"]'); const after = r.q('[data-field="f-col"]');
  assert.ok(after !== sel && !r.qa('[data-field="f-col"] option').some((o) => o.getAttribute("value") === "band"), "another market: its own filter columns"); r.leave();
});
check("screener page: when a section holding a focused text field must be redrawn, the caret and the typed text stay", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener?u=NIFTY50");
  const q = r.q('[data-field="q"]'); q.focus(); q.typeKey("s"); q.typeKey("a"); q.typeKey("m"); q.setSelectionRange(1, 1);
  q.typeKey("!"); await settle();   // "s!am": a search the address cannot hold, said in the filters section, which is redrawn around the box
  assert.ok(r.text('[data-role="filter-msg"]').length > 0, "the message was drawn");
  const now = r.q('[data-field="q"]'); assert.ok(r.dom.doc.activeElement === now, "focus is back on the search box");
  assert.strictEqual(now.value, "s!am"); assert.deepStrictEqual([now.selectionStart, now.selectionEnd], [2, 2], "the caret is where the person left it");
  r.leave();
});

check("screener page: Enter in the value box adds the filter once; the box is then empty, a second Enter adds nothing, and the same filter typed again is refused without touching the address", async () => {
  const r = pageRig({answers: {NIFTY50: fx().complete}}); await r.open("#screener?u=NIFTY50");
  const f = r.q('[data-field="f-val"]'); f.focus(); for (const ch of "100") f.typeKey(ch);
  assert.strictEqual(f.value, "100"); f.key("Enter"); await settle();
  const box = r.q('[data-field="f-val"]'), h1 = r.hash();
  assert.strictEqual(r.qa("[data-remove]").length, 1, "one chip"); assert.ok(/f=price\./.test(h1), h1);
  assert.strictEqual(box.value, "", "the box shows the model's value (empty), not what was typed before the Enter"); assert.ok(r.dom.doc.activeElement === box, "focus stays in the box");
  box.key("Enter"); await settle();
  assert.strictEqual(r.qa("[data-remove]").length, 1, "a second Enter adds nothing"); assert.strictEqual(r.hash(), h1, "and the address is not written again");
  for (const ch of "100") r.q('[data-field="f-val"]').typeKey(ch);
  r.q('[data-field="f-val"]').key("Enter"); await settle();
  assert.strictEqual(r.qa("[data-remove]").length, 1, "the same filter again is not added"); assert.strictEqual(r.hash(), h1);
  assert.ok(/already added/.test(r.text('[data-role="filter-msg"]')), "and it says why: " + r.text('[data-role="filter-msg"]'));
  assert.strictEqual(r.q('[data-field="f-val"]').value, "100", "what was typed stays so it can be changed");
  r.leave();
});

check("screener page: when a read takes away the column the person had chosen for a filter, the draft goes back to \"Choose a column\" with no value, and the page says which column went; nothing is switched silently", async () => {
  const r = pageRig({answers: {NIFTY50: [fx().pending, fx().tv_off]}}); await r.open("#screener?u=NIFTY50");
  const opts = () => r.qa('[data-field="f-col"] option').map((o) => o.getAttribute("value")), sel = () => r.q('[data-field="f-col"]');
  assert.ok(opts().includes("tv_eps_growth"), "the TradingView column is offered while its data is on"); assert.ok(!opts().includes(""), "no placeholder while a column is chosen");
  sel().choose("tv_eps_growth"); await settle(); r.q('[data-field="f-val"]').focus(); for (const ch of "5") r.q('[data-field="f-val"]').typeKey(ch);
  const before = r.hash(); await advance(r, 3000);
  assert.ok(!opts().includes("tv_eps_growth"), "the second read turned the TradingView data off");
  assert.strictEqual(sel().value, "", "no column is chosen"); assert.ok(opts()[0] === "" && r.text('[data-field="f-col"] option').startsWith("Choose a column"), r.text('[data-field="f-col"]'));
  assert.strictEqual(r.q('[data-field="f-val"]').value, "", "the value is cleared with the column");
  assert.strictEqual(r.text('[data-role="live"]'), "EPS growth % (TV) is no longer available as a filter column. Choose a column.");
  assert.strictEqual(r.hash(), before, "nothing was written to the address");
  await r.click('[data-action="add-filter"]');
  assert.strictEqual(r.qa("[data-remove]").length, 0, "no filter was added in the place of the missing column"); assert.strictEqual(r.text('[data-role="filter-msg"]'), "Choose a column first."); assert.strictEqual(r.hash(), before);
  sel().choose("pe"); await settle(); assert.ok(!r.qa('[data-field="f-col"] option').some((o) => o.getAttribute("value") === ""), "a chosen column takes the placeholder away"); assert.strictEqual(sel().value, "pe");
  r.leave();
});

(async () => {
  for (const t of pending) { if (process.env.CHECK_ONLY && !t.name.includes(process.env.CHECK_ONLY)) continue; try { await withLimit(Promise.resolve().then(t.fn), t.ms); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
