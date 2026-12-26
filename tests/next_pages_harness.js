// Drives the page services and the page loader in trading_agent/ui/next/ under Node, with fakes for the network.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_pages.py.
const assert = require("assert");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const PortfolioService = require(path.join(dir, "services", "portfolio-service.js"));
const MarketService = require(path.join(dir, "services", "market-service.js"));
const Loader = require(path.join(dir, "state", "loader.js"));
const OverviewModel = require(path.join(dir, "pages", "overview-model.js"));
const LastVisit = require(path.join(dir, "state", "last-visit.js"));
const OverviewPage = require(path.join(dir, "pages", "overview.js"));
const Format = require(path.join(dir, "components", "format.js"));
Format.requireClock(true);   // a time label made with no clock (undefined) fails the harness; only an explicit null means "no clock: the full date"
const PortfolioPage = require(path.join(dir, "pages", "portfolio.js"));
const PortfolioModel = require(path.join(dir, "pages", "portfolio-model.js"));
const HoldingsFreshness = require(path.join(dir, "pages", "holdings-freshness.js"));
const RangePick = require(path.join(dir, "pages", "range-pick.js"));

const failures = []; let n = 0;
const pending = [];
function check(name, fn) { n++; pending.push({name, fn}); }

// Every check has a time limit, so one that never settles is reported by name instead of Node exiting silently.
const LIMIT_MS = 5000;
let finished = false;
process.on("exit", () => { if (!finished) { failures.push("harness stopped before every check finished (a check never settled)"); console.log(JSON.stringify({n, failures})); process.exitCode = 1; } });
function withLimit(p) {
  let timer;
  const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("did not finish within " + LIMIT_MS + " ms")), LIMIT_MS); });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}
const later = (ms, v) => new Promise((res) => setTimeout(() => res(v), ms));
function deferred() { let res, rej; const p = new Promise((a, b) => { res = a; rej = b; }); return {p, res, rej}; }
function rig() {
  const calls = [];
  return {calls, Api: {get: (p) => (calls.push(["GET", p]), Promise.resolve({})), post: (p, b) => (calls.push(["POST", p, b]), Promise.resolve({}))}};
}
const GENERIC = {status: 0, message: "Could not load this."};

check("portfolio service asks the audited routes", async () => {
  const calls = []; const Api = {get: p => (calls.push(["GET", p]), Promise.resolve({})), post: (p, b) => (calls.push(["POST", p, b]), Promise.resolve({}))};
  const S = PortfolioService.create(Api);
  await S.holdings(); await S.holdings({refresh: true}); await S.candles("SAMPLE-A&B"); await S.refreshFromGroww(); await S.importReport("d.pdf", "QUJD");
  assert.deepStrictEqual(calls, [["GET", "/api/my-portfolio"], ["GET", "/api/my-portfolio?refresh=1"], ["GET", "/api/candles?ticker=SAMPLE-A%26B&range=1M"],
    ["POST", "/api/groww/refresh", {}], ["POST", "/api/groww-report", {name: "d.pdf", data: "QUJD"}]]);
});
check("portfolio service: the read routes, one GET each, and refresh only when exactly true", async () => {
  const r = rig(), S = PortfolioService.create(r.Api);
  await S.equityHistory(); await S.analysis(); await S.news(); await S.reports();
  for (const o of [undefined, null, {}, {refresh: false}, {refresh: 1}, {refresh: "1"}, "refresh", []]) await S.holdings(o);
  assert.deepStrictEqual(r.calls.slice(0, 4), [["GET", "/api/equity-history"], ["GET", "/api/portfolio-analysis"],
    ["GET", "/api/portfolio-news"], ["GET", "/api/groww-reports"]]);
  assert.strictEqual(PortfolioService.sectors, undefined);   // the page reads the sector list from /api/portfolio-analysis
  assert.ok(r.calls.slice(4).every((c) => c[0] === "GET" && c[1] === "/api/my-portfolio"), JSON.stringify(r.calls.slice(4)));
});
check("portfolio service returns the server's answer and its rejection untouched", async () => {
  const S = PortfolioService.create({get: () => Promise.resolve({linked: true}), post: () => Promise.reject({status: 409, message: "cool-down"})});
  assert.deepStrictEqual(await S.holdings(), {linked: true});
  await assert.rejects(() => S.refreshFromGroww(), (e) => e.status === 409 && e.message === "cool-down");
});
check("candles refuses anything that is not a short plain symbol, and sends nothing", async () => {
  const r = rig(), S = PortfolioService.create(r.Api);
  const bad = [undefined, null, 5, {}, [], "", " ", ".", "..", "-", "__", "._-", "...",  "A B", "a/b", "../x", "A?x=1", "A#b", "A%26B", "x\u0000", "<b>", "é", "A".repeat(21), "a\nb", "A,B", "A;B", "A:B", "A@B"];
  for (const s of bad) await assert.rejects(() => S.candles(s), (e) => e.status === 0 && e.message === "Could not load this.", JSON.stringify(s));
  assert.deepStrictEqual(r.calls, []);
  for (const s of ["SAMPLE-A", "SAMPLE-A&B", "A.B", "a_b", "A".repeat(20), "7"]) await S.candles(s);
  assert.deepStrictEqual(r.calls.map((c) => c[1]), ["SAMPLE-A", "SAMPLE-A%26B", "A.B", "a_b", "A".repeat(20), "7"].map((s) => "/api/candles?ticker=" + s + "&range=1M"));
});
check("refresh is honoured only when exactly true: refresh 1 or \"yes\" adds nothing", async () => {
  const r = rig(), P = PortfolioService.create(r.Api), M = MarketService.create(r.Api);
  await M.regime({refresh: 1}); await M.regime({refresh: "yes"}); await P.holdings({refresh: "yes"}); await P.holdings({refresh: 1});
  assert.deepStrictEqual(r.calls.map((c) => c[1]), ["/api/regime", "/api/regime", "/api/my-portfolio", "/api/my-portfolio"]);
});
check("importReport refuses a bad name or an empty body and sends nothing", async () => {
  const r = rig(), S = PortfolioService.create(r.Api);
  for (const [a, b] of [[undefined, "QQ"], ["", "QQ"], [5, "QQ"], ["x".repeat(201), "QQ"], ["d.pdf", ""], ["d.pdf", undefined], ["d.pdf", 5], ["d.pdf", null], [null, null]])
    await assert.rejects(() => S.importReport(a, b), (e) => e.status === 0 && e.message === "Could not load this.", JSON.stringify([a, b]));
  assert.deepStrictEqual(r.calls, []);
  await S.importReport("x".repeat(200), "QQ"); assert.strictEqual(r.calls.length, 1);
});
check("market service asks the audited routes, GET only", async () => {
  const r = rig(), S = MarketService.create(r.Api);
  await S.state(); await S.regime(); await S.regime({refresh: true}); await S.freshness(); await S.integration(); await S.health(); await S.approvals();
  assert.deepStrictEqual(r.calls, [["GET", "/api/state"], ["GET", "/api/regime"], ["GET", "/api/regime?refresh=1"], ["GET", "/api/freshness"],
    ["GET", "/api/integration"], ["GET", "/api/health"], ["GET", "/api/approvals"]]);
});
check("the default instances use the real Api client and keep create for tests", () => {
  for (const S of [PortfolioService, MarketService]) assert.strictEqual(typeof S.create, "function");
  for (const m of ["holdings", "equityHistory", "analysis", "news", "reports", "candles", "refreshFromGroww", "importReport"]) assert.strictEqual(typeof PortfolioService[m], "function", m);
  for (const m of ["state", "regime", "freshness", "integration", "health", "approvals"]) assert.strictEqual(typeof MarketService[m], "function", m);
});

check("loader: one failing part does not fail the rest, and a cancelled load resolves null", async () => {
  const L = Loader.create();
  const r = await L.load({a: () => Promise.resolve(1), b: () => Promise.reject({status: 429, message: "slow down"})});
  assert.deepStrictEqual(r, {a: {ok: true, data: 1}, b: {ok: false, status: 429, message: "slow down"}});
  const p = L.load({a: () => new Promise(res => setTimeout(() => res(1), 20))}); L.cancel(); assert.strictEqual(await p, null);
  const older = L.load({a: () => new Promise(res => setTimeout(() => res("old"), 30))}); const newer = L.load({a: () => Promise.resolve("new")});
  assert.strictEqual(await older, null); assert.deepStrictEqual(await newer, {a: {ok: true, data: "new"}});
});
check("loader: odd rejections and throws become the plain sentence, with no exception object or stack", async () => {
  const L = Loader.create();
  const boom = new Error("secret path /srv/x"); boom.stack = "STACK";
  const r = await L.load({
    sync: () => { throw boom; }, err: () => Promise.reject(boom), str: () => Promise.reject("oops"), nul: () => Promise.reject(null), undef: () => Promise.reject(undefined),
    nomsg: () => Promise.reject({status: 500}), nostatus: () => Promise.reject({message: "hi"}), emptymsg: () => Promise.reject({status: 502, message: "  "}),
    nummsg: () => Promise.reject({status: 500, message: 7}), nan: () => Promise.reject({status: NaN, message: "x"}), notfn: 5, nonpromise: () => 7});
  assert.deepStrictEqual(r.sync, {ok: false, ...GENERIC}); assert.deepStrictEqual(r.err, {ok: false, ...GENERIC});
  assert.deepStrictEqual(r.str, {ok: false, ...GENERIC}); assert.deepStrictEqual(r.nul, {ok: false, ...GENERIC}); assert.deepStrictEqual(r.undef, {ok: false, ...GENERIC});
  assert.deepStrictEqual(r.nomsg, {ok: false, status: 500, message: "Could not load this."}); assert.deepStrictEqual(r.nostatus, {ok: false, ...GENERIC});
  assert.deepStrictEqual(r.emptymsg, {ok: false, status: 502, message: "Could not load this."}); assert.deepStrictEqual(r.nummsg, {ok: false, status: 500, message: "Could not load this."});
  assert.deepStrictEqual(r.nan, {ok: false, ...GENERIC}); assert.deepStrictEqual(r.notfn, {ok: false, ...GENERIC}); assert.deepStrictEqual(r.nonpromise, {ok: true, data: 7});
  assert.ok(!JSON.stringify(r).includes("secret") && !JSON.stringify(r).includes("STACK"));
});
check("loader: a rejection whose status or message getter throws, or a revoked proxy, becomes the plain sentence and never hangs or crashes", async () => {
  const trap = {get status() { throw new Error("no"); }, message: "x"}, trap2 = {status: 500, get message() { throw new Error("no"); }};
  const rev = Proxy.revocable({}, {}); rev.revoke();
  const seen = []; const onRej = (e) => seen.push(e); process.on("unhandledRejection", onRej);
  const L = Loader.create(), r = await L.load({a: () => Promise.reject(trap), b: () => Promise.reject(trap2), c: () => Promise.reject(rev.proxy), d: () => { throw trap; }});
  await later(5); process.off("unhandledRejection", onRej);
  assert.deepStrictEqual(r, {a: {ok: false, ...GENERIC}, b: {ok: false, ...GENERIC}, c: {ok: false, ...GENERIC}, d: {ok: false, ...GENERIC}});
  assert.deepStrictEqual(seen, []);
});
check("loader: a server message is cut to 200 characters", async () => {
  const L = Loader.create(), r = await L.load({a: () => Promise.reject({status: 500, message: "x".repeat(500)})});
  assert.strictEqual(r.a.message.length, 200);
});
check("loader: no parts resolves {} and the parts all start together", async () => {
  const L = Loader.create();
  assert.deepStrictEqual(await L.load({}), {}); assert.deepStrictEqual(await L.load(), {}); assert.deepStrictEqual(await L.load(null), {});
  const started = []; const a = deferred(), b = deferred();
  const p = L.load({a: () => (started.push("a"), a.p), b: () => (started.push("b"), b.p)});
  assert.deepStrictEqual(started, ["a", "b"]);   // both calls were made before either answered
  b.res(2); a.res(1);
  assert.deepStrictEqual(await p, {a: {ok: true, data: 1}, b: {ok: true, data: 2}});
});
check("loader: a part that never settles does not stop a cancel, and a late answer after cancel draws nothing", async () => {
  const L = Loader.create(), never = new Promise(() => {}), late = deferred();
  const p = L.load({a: () => Promise.resolve(1), b: () => never});
  await later(5); L.cancel(); assert.strictEqual(await p, null);
  const q = L.load({a: () => late.p}); L.cancel(); late.res("x"); assert.strictEqual(await q, null);
  const r = await L.load({a: () => Promise.resolve("again")}); assert.deepStrictEqual(r, {a: {ok: true, data: "again"}});   // usable after a cancel
});
check("loader: an older load that settles after a newer one resolves null; the newer keeps its figures", async () => {
  const L = Loader.create(), slow = deferred(), fast = deferred();
  const older = L.load({a: () => slow.p}); const newer = L.load({a: () => fast.p});
  fast.res("new"); assert.deepStrictEqual(await newer, {a: {ok: true, data: "new"}});
  slow.res("old"); assert.strictEqual(await older, null);
  const third = L.load({a: () => Promise.resolve(3)}); assert.deepStrictEqual(await third, {a: {ok: true, data: 3}});
});
check("loader: cancel with nothing running is harmless, and two loaders do not affect each other", async () => {
  const L = Loader.create(), M = Loader.create();
  assert.doesNotThrow(() => { L.cancel(); L.cancel(); });
  const p = L.load({a: () => later(10, 1)}), q = M.load({a: () => later(10, 2)}); M.cancel();
  assert.deepStrictEqual(await p, {a: {ok: true, data: 1}}); assert.strictEqual(await q, null);
});
check("loader: a part name like __proto__ is an ordinary key", async () => {
  const L = Loader.create(), r = await L.load(JSON.parse('{"__proto__": 1}'));
  assert.deepStrictEqual(Object.keys(r), ["__proto__"]); assert.strictEqual(Object.getPrototypeOf(r), Object.prototype);
});


// ---- fixtures: one JSON file holds every route's answer; {"__error": {status, message}} is a route that failed -------------------------
const fs = require("fs");
const FIXTURE_DIR = path.join(__dirname, "fixtures", "next");
const fx = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, name + ".json"), "utf8"));
function asResults(fixture) {
  const out = {};
  for (const k of Object.keys(fixture)) {
    const v = fixture[k];
    out[k] = v !== null && typeof v === "object" && Object.prototype.hasOwnProperty.call(v, "__error")
      ? {ok: false, status: v.__error.status, message: v.__error.message} : {ok: true, data: v};
  }
  return out;
}
const NOW = Date.parse("2026-12-15T05:00:00Z");   // the fixtures' "now"
const K = fx("overview-live").state.deals.map((d) => d.key);   // the fixtures' deal keys

check("fixtures: asResults makes Loader results, and a failed route becomes {ok: false, status, message}", () => {
  const r = asResults(fx("overview-unlinked"));
  assert.strictEqual(r.approvals.ok, false); assert.strictEqual(r.approvals.status, 403); assert.ok(/Live page/.test(r.approvals.message));
  assert.deepStrictEqual(r.holdings, {ok: true, data: {linked: false}});
  assert.deepStrictEqual(Object.keys(r).sort(), ["approvals", "equity", "freshness", "health", "holdings", "integration", "regime", "state"]);
  for (const n of ["live", "saved", "unlinked"]) for (const [k, v] of Object.entries(asResults(fx("overview-" + n)))) assert.ok(v.ok === true || v.ok === false, n + "." + k);
});

check("fixtures: the Portfolio fixtures hold the routes the Portfolio model reads", () => {
  for (const n of ["live", "saved", "cooldown", "error"]) {
    const r = asResults(fx("portfolio-" + n));
    assert.deepStrictEqual(Object.keys(r).sort(), ["candles", "equity", "freshness", "holdings", "state"]); assert.ok(Object.values(r).every((v) => v.ok === true));
  }
  assert.strictEqual(fx("portfolio-live").holdings.holdings.length, 5); assert.strictEqual(fx("portfolio-error").holdings.holdings, undefined);
});
check("shared modules: the Overview uses the one freshness rule and the one range pick, nothing is copied", () => {
  assert.strictEqual(OverviewModel.pick, RangePick.pick); assert.strictEqual(OverviewModel.RANGES, RangePick.RANGES);
  const d = fx("overview-saved").holdings, fr = fx("overview-saved").freshness;
  const a = HoldingsFreshness.assess(d, fr, NOW); assert.strictEqual(a.fresh.state, "stale"); assert.strictEqual(a.fresh.why, "saved figures, 2 trading days old");
  assert.strictEqual(a.saved, true); assert.strictEqual(a.closedCopy, false);
  assert.strictEqual(HoldingsFreshness.assess(fx("overview-live").holdings, fx("overview-live").freshness, NOW).fresh.state, "fresh");
});

// ---- the Overview model ------------------------------------------------------------------------------------------------------
const live = () => asResults(fx("overview-live"));
const build = (raw, lv) => OverviewModel.build(raw, NOW, lv === undefined ? null : lv);
const everyString = (v, f) => { if (typeof v === "string") f(v); else if (v && typeof v === "object") Object.values(v).forEach((x) => everyString(x, f)); };

check("overview model: live read", () => {
  const m = build(live());
  assert.strictEqual(m.headline.state, "ready"); assert.strictEqual(m.headline.freshness.state, "fresh");
  assert.strictEqual(m.headline.value.text, "₹24,800"); assert.strictEqual(m.headline.change.text, "▼ −₹200 (▼ −0.80%)"); assert.strictEqual(m.headline.change.tone, "loss");
  assert.deepStrictEqual(m.tiles.map((t) => t.label), ["Portfolio value", "Profit or loss", "Cash", "Holdings", "Deals to analyse", "Practice account"]);
  assert.deepStrictEqual(m.tiles.map((t) => t.value), ["₹24,800", "▼ −₹200", "₹50,000", "3", "2", "₹10,00,000"]); assert.strictEqual(m.tiles[1].sub, "▼ −0.80% on holdings with a price"); assert.strictEqual(m.tiles[2].sub, "As of 10:25 IST");
  assert.deepStrictEqual(m.tiles.map((t) => t.icon), ["value", "change", "cash", "holdings", "deals", "practice"]); assert.strictEqual(m.tiles[4].sub, "Inputs to research"); assert.strictEqual(m.tiles[1].tone, "loss");
  assert.strictEqual(m.tiles[0].freshness.state, "fresh"); assert.ok(!JSON.stringify(m).includes("Today"));
  assert.deepStrictEqual(m.needsYou.map((n) => n.href), ["#research", "#portfolio", "#deals", "#health"]);
  assert.deepStrictEqual(m.needsYou.map((n) => n.text), ["1 recommendation to look at", "1 holding is down 10% or more", "1 order is waiting for your approval", "1 data source needs you"]);   // the engine's own needs_you (the Task 11 change: it was a recount of the failing rows)
  assert.strictEqual(m.needsNote, null);
  assert.strictEqual(m.latest.length, 1);
  const c = m.latest[0];
  assert.ok("confidence" in c && "filters" in c && "permission" in c && "order" in c);
  assert.strictEqual(c.symbol, "SAMPLE-A"); assert.strictEqual(c.confidence, "medium"); assert.strictEqual(c.filters, null); assert.strictEqual(c.order, "No order linked");
  assert.strictEqual(c.permission, "Needs your approval"); assert.strictEqual(c.call, "Buy");
  assert.deepStrictEqual(m.chart.points.map((p) => [p.t, p.v]).slice(0, 2), [["2026-12-09", 24000], ["2026-12-10", 24500]]);
  assert.deepStrictEqual(m.investors.names, ["Sample Investor One", "Sample Investor Two"]);
  for (const k of ["headline", "needs", "since", "chart", "regime", "status", "investors", "latest"]) assert.ok(["ready", "empty", "error", "hidden"].includes(m.states[k]), k);
  assert.strictEqual(m.states.since, "hidden"); assert.strictEqual(m.states.headline, "ready");
});
check("overview model: saved snapshot is stale and says so", () => {
  const m = build(asResults(fx("overview-saved")));
  assert.strictEqual(m.headline.freshness.state, "stale"); assert.ok(/saved/i.test(m.headline.sentence) && /2 trading days/.test(m.headline.sentence));
  assert.strictEqual(m.headline.freshness.why, "saved figures, 2 trading days old"); assert.strictEqual(m.headline.freshness.asOf, "2026-12-11T15:45:00+05:30");
  assert.strictEqual(m.tiles[0].value, "₹24,800"); assert.strictEqual(m.tiles[0].freshness.state, "stale");
  const one = asResults(fx("overview-saved")); one.holdings.data.age_trading_days = 1;
  assert.strictEqual(build(one).headline.freshness.why, "saved figures, 1 trading day old");
  for (const bad of [undefined, null, "2", -1, 1.5, NaN]) { const r = asResults(fx("overview-saved")); r.holdings.data.age_trading_days = bad; assert.strictEqual(build(r).headline.freshness.why, "saved figures, age not known", String(bad)); assert.strictEqual(build(r).headline.freshness.state, "stale"); }
  const nt = asResults(fx("overview-saved")); nt.holdings.data.saved_at = "2026-12-11T15:45:00"; assert.strictEqual(build(nt).headline.freshness.state, "stale");
});
check("overview model: not linked, and approvals refused", () => {
  const m = build(asResults(fx("overview-unlinked")));
  assert.strictEqual(m.headline.state, "empty"); assert.ok(!JSON.stringify(m).includes("₹0")); assert.ok(m.needsYou.every((n) => n.href !== "#deals"));
  assert.strictEqual(m.needsNote, null); assert.ok(m.needsYou.some((n) => n.href === "#health"));   // a 403 on the demo page is "off", not a failure
  assert.deepStrictEqual(m.tiles.map((t) => t.value), ["Not available", "Not available", "Not available", "Not available", "2", "₹10,00,000"]); assert.strictEqual(m.tiles[0].sub, "Groww is not linked");
  const nd = asResults(fx("overview-unlinked")); nd.state.data.page = "live";
  assert.ok(/Could not check: approvals/.test(build(nd).needsNote));   // anywhere else a 403 is a failure
});
check("overview model: a failed part marks only its own section", () => {
  const raw = live(); raw.regime = {ok: false, status: 500, message: "x"};
  const m = build(raw); assert.strictEqual(m.regime.state, "error"); assert.strictEqual(m.states.regime, "error"); assert.strictEqual(m.headline.state, "ready");
  for (const [k, sec] of [["holdings", "headline"], ["equity", "chart"], ["state", "latest"]]) {
    const r = live(); r[k] = {ok: false, status: 429, message: "slow down"}; const mm = build(r);
    assert.strictEqual(mm.states[sec], "error", k);
    for (const other of ["chart", "regime", "status"]) if (other !== sec && !(k === "state" && other === "regime")) assert.notStrictEqual(mm.states[other], "error", k + " -> " + other);
  }
  const r = live(); r.holdings = {ok: false, status: 500, message: "x"}; assert.ok(/Could not check: holdings/.test(build(r).needsNote)); assert.ok(build(r).needsYou.every((n) => n.href !== "#portfolio"));
});
check("overview model: no figure is invented", () => {
  const raw = live(); delete raw.holdings.data.value; raw.holdings.data.pl = "12";
  const m = build(raw); assert.strictEqual(m.headline.value.text, "Not available"); assert.strictEqual(m.tiles[0].value, "Not available"); assert.strictEqual(m.headline.change.text, "Not available"); assert.strictEqual(m.tiles[1].value, "Not available");
  for (const bad of [null, "5", NaN, Infinity, {}, [], true]) { const r = live(); r.holdings.data.value = bad; r.holdings.data.pl_pct = bad; const x = build(r);
    assert.strictEqual(x.headline.value.text, "Not available"); assert.strictEqual(x.tiles[0].value, "Not available"); assert.ok(!/NaN|undefined|null|₹0\b/.test(JSON.stringify(x.headline)), JSON.stringify(x.headline)); }
  const r2 = live(); r2.state.data.account.equity = "9"; assert.strictEqual(build(r2).tiles[5].value, "Not available");
});
check("overview model: everything unpriced, and no holdings at all, are never rupees zero", () => {
  const r = live(); r.holdings.data.holdings.forEach((h) => { h.price = null; h.value = null; h.pl = null; h.pl_pct = null; }); r.holdings.data.value = 0; r.holdings.data.pl = 0; r.holdings.data.pl_pct = null; r.holdings.data.unpriced = ["SAMPLE-A", "SAMPLE-B", "SAMPLE-C"];
  const m = build(r); assert.strictEqual(m.headline.value.text, "Not available"); assert.strictEqual(m.headline.change.text, "Not available"); assert.ok(/3 holdings have no price/.test(m.headline.sentence)); assert.ok(!JSON.stringify(m.headline).includes("₹0"));
  const some = live(); some.holdings.data.unpriced = ["SAMPLE-C"]; assert.ok(/1 holding has no price/.test(build(some).headline.sentence)); assert.strictEqual(build(some).headline.value.text, "₹24,800");
  const e = live(); e.holdings.data.holdings = []; e.holdings.data.unpriced = []; e.holdings.data.value = 0; const em = build(e);
  assert.strictEqual(em.headline.state, "empty"); assert.strictEqual(em.headline.message, "No holdings"); assert.ok(!JSON.stringify(em.headline).includes("₹0")); assert.strictEqual(em.tiles[3].value, "0");
  const err = live(); err.holdings.data = {linked: true, error: "Groww refused the login; no holdings are saved yet"}; const x = build(err);
  assert.strictEqual(x.headline.state, "empty"); assert.strictEqual(x.headline.freshness.state, "unavailable"); assert.ok(/refused/.test(x.headline.message));
});
check("overview model: down 10 percent or more is a comparison on the engine's own fraction", () => {
  for (const [v, n] of [[-0.10, 1], [-0.1000001, 1], [-0.0999, 0], [-12, 1], [null, 0], ["-0.5", 0], [NaN, 0], [-Infinity, 0], [undefined, 0]]) {
    const r = live(); r.holdings.data.holdings.forEach((h) => { h.pl_pct = 0; }); r.holdings.data.holdings[0].pl_pct = v;
    const down = build(r).needsYou.filter((x) => x.href === "#portfolio").length; assert.strictEqual(down, n, String(v));
  }
  const two = live(); two.holdings.data.holdings.forEach((h) => { h.pl_pct = -0.5; }); assert.strictEqual(build(two).needsYou.find((x) => x.href === "#portfolio").text, "3 holdings are down 10% or more");
  const sv = asResults(fx("overview-saved")); assert.ok(/saved figures/.test(build(sv).needsYou.find((x) => x.href === "#portfolio").text));
});
check("overview model: the chips are honest about what could not be checked, and hidden only when all is read and clear", () => {
  const clear = live(); clear.state.data.recommendations = []; clear.holdings.data.holdings.forEach((h) => { h.pl_pct = 0; }); clear.approvals.data.open = []; clear.health.data.counts.failing = 0; clear.health.data.needs_you = 0; clear.health.data.sources[0].status = "ok";
  const m = build(clear); assert.deepStrictEqual(m.needsYou, []); assert.strictEqual(m.needsNote, null); assert.strictEqual(m.states.needs, "hidden");
  clear.health = {ok: false, status: 500, message: "x"}; clear.approvals = {ok: false, status: 500, message: "x"};
  const n = build(clear); assert.strictEqual(n.states.needs, "ready"); assert.strictEqual(n.needsNote, "Could not check: approvals, data sources");
  const g = live(); g.state.data.forward.telemetry.gate.tripped = true; assert.strictEqual(build(g).needsYou.at(-1).text, "The friction gate has tripped"); assert.strictEqual(build(g).needsYou.at(-1).href, "#strategy");
  const old = live(); old.state.data.recommendations[0].at = "2026-12-01T05:00:00+00:00"; assert.ok(build(old).needsYou.every((x) => x.href !== "#research"));
  const un = live(); un.health.data.needs_you = 2; un.health.data.counts.failing = 0; un.health.data.counts.unknown = 2; assert.strictEqual(build(un).needsYou.at(-1).text, "2 data sources need you", "unknown rows need you too: the engine's count, not a recount of the failing ones");
  const gone = live(); delete gone.health.data.needs_you; assert.ok(build(gone).needsYou.every((x) => x.href !== "#health") && build(gone).needsNote === "Could not check: data sources", "no needs_you in the answer: nothing is worked out from the counts");
  const w = live(); w.state.data.recommendations.push({...w.state.data.recommendations[0], index: 7, action: "watch"}, {...w.state.data.recommendations[0], index: 8}); assert.strictEqual(build(w).needsYou[0].text, "2 recommendations to look at");
});
check("overview model: the regime panel", () => {
  const m = build(live());
  assert.strictEqual(m.regime.state, "ready"); assert.strictEqual(m.regime.label, "Risk on"); assert.strictEqual(m.regime.tone, "profit"); assert.strictEqual(m.regime.score, "+3");
  assert.deepStrictEqual(m.regime.reasons, ["Nifty above 200-day MA", "S&P 500 +0.2% over 5 days", "India VIX 14.0 (calm)"]); assert.ok(/Normal sizing/.test(m.regime.guidance));
  assert.deepStrictEqual(m.regime.readings[0], {label: "Nifty 50", text: "24,180 · ▲ +0.08% 1 day", tone: "profit"});
  assert.strictEqual(m.regime.readings.length, 7);
  for (const [v, label, tone] of [["risk_off", "Risk off", "loss"], ["neutral", "Neutral", "none"], ["weird", "Not known", "none"], [undefined, "Not known", "none"], [5, "Not known", "none"]]) {
    const r = live(); r.regime.data.regime = v; const x = build(r).regime; assert.strictEqual(x.label, label); assert.strictEqual(x.tone, tone);
  }
  const r = live(); r.regime.data.score = "high"; assert.strictEqual(build(r).regime.score, "Not available"); r.regime.data.score = -2; assert.strictEqual(build(r).regime.score, "−2");
  const bad = live(); bad.regime.data = {error: "boom"}; assert.strictEqual(build(bad).regime.state, "error");
  const part = live(); delete part.regime.data.markets.brent; part.regime.data.markets.nikkei.ret_1d = null; const rd = build(part).regime.readings;
  assert.strictEqual(rd.length, 6); assert.strictEqual(rd.find((x) => x.label === "Nikkei").text, "38,290 · Not available");
  assert.strictEqual(m.regime.asOfLine, "Previous close · 14 Dec 2026");
});
check("overview model: the regime readings say which day they are from", () => {
  const r = live(); r.regime.data.markets.sp500.as_of = "2026-12-11"; assert.strictEqual(build(r).regime.asOfLine, "Previous close · oldest from 11 Dec 2026");
  const a = live(); a.regime.data.markets.nikkei.as_of = null; assert.strictEqual(build(a).regime.asOfLine, "Previous close · date not known");
  for (const bad of ["2026-02-30", "garbage", 5, ""]) { const b = live(); b.regime.data.markets.nikkei.as_of = bad; assert.strictEqual(build(b).regime.asOfLine, "Previous close · date not known", String(bad)); }
  const n = live(); n.regime.data.markets = {}; assert.strictEqual(build(n).regime.asOfLine, "Previous close · date not known");
});
check("overview model: saved figures are fresh only when saved at or after the engine's own last close", () => {
  // freshness.prices.last_close in the fixture is 2026-12-14T15:30 IST. The engine's rule (groww_hours.snapshot_covers): saved >= last_close.
  const mk = (o, fresh) => { const r = asResults(fx("overview-saved")); Object.assign(r.holdings.data, o); if (fresh !== undefined) r.freshness = fresh; return build(r).headline; };
  let h = mk({age_trading_days: 0, market_closed: true, saved_at: "2026-12-15T09:00:00+05:30"}); assert.strictEqual(h.freshness.state, "fresh"); assert.strictEqual(h.freshness.why, "from today's close"); assert.ok(/saved/i.test(h.sentence));
  h = mk({age_trading_days: 1, market_closed: true, saved_at: "2026-12-14T15:30:00+05:30"}); assert.strictEqual(h.freshness.state, "fresh"); assert.strictEqual(h.freshness.why, "from the last close");   // exactly at the close counts (>=)
  h = mk({age_trading_days: 0, market_closed: true, saved_at: "2026-12-14T15:29:59+05:30"}); assert.strictEqual(h.freshness.state, "stale"); assert.strictEqual(h.freshness.why, "holdings saved 14 Dec, 15:29 IST, before the last close");
  h = mk({age_trading_days: 2, market_closed: true, saved_at: "2026-12-11T15:45:00+05:30"}); assert.strictEqual(h.freshness.state, "stale"); assert.strictEqual(h.freshness.why, "saved figures, 2 trading days old");
  h = mk({age_trading_days: 0, market_closed: false, saved_at: "2026-12-15T09:00:00+05:30"}); assert.strictEqual(h.freshness.state, "stale"); assert.ok(/^holdings saved /.test(h.freshness.why));   // Groww unreadable while the market is open
  // viewed 17:30 IST the same day after a 10:00 save: last close is today 15:30, the copy predates it
  const today = {ok: true, data: {...fx("overview-saved").freshness, prices: {last_close: "2026-12-15T15:30:00+05:30", bar_at: "2026-12-15"}}};
  h = mk({age_trading_days: 0, market_closed: true, saved_at: "2026-12-15T10:00:00+05:30"}, today); assert.strictEqual(h.freshness.state, "stale"); assert.ok(/before the last close/.test(h.freshness.why));
  // Friday 11:00 copy viewed on Sunday: last close is Friday 15:30
  const fri = {ok: true, data: {...fx("overview-saved").freshness, prices: {last_close: "2026-12-11T15:30:00+05:30", bar_at: "2026-12-11"}}};
  h = mk({age_trading_days: 0, market_closed: true, saved_at: "2026-12-11T11:00:00+05:30"}, fri); assert.strictEqual(h.freshness.state, "stale");
  h = mk({age_trading_days: 0, market_closed: true, saved_at: "2026-12-11T15:45:00+05:30"}, fri); assert.strictEqual(h.freshness.state, "fresh");
  for (const bad of [{ok: false, status: 500, message: "x"}, undefined, {ok: true, data: {}}, {ok: true, data: {prices: {last_close: null}}}, {ok: true, data: {prices: {last_close: "garbage"}}}, {ok: true, data: {prices: {last_close: "2026-12-14T15:30:00"}}}]) {
    const r = asResults(fx("overview-saved")); Object.assign(r.holdings.data, {age_trading_days: 0, market_closed: true, saved_at: "2026-12-15T09:00:00+05:30"}); if (bad === undefined) delete r.freshness; else r.freshness = bad;
    const x = build(r).headline.freshness; assert.strictEqual(x.state, "stale", JSON.stringify(bad)); assert.strictEqual(x.why, "holdings saved 09:00 IST");
  }
  const m = asResults(fx("overview-saved")); Object.assign(m.holdings.data, {age_trading_days: 0, market_closed: true, saved_at: "garbage"}); assert.strictEqual(build(m).headline.freshness.state, "stale");
  const r = asResults(fx("overview-saved")); assert.ok(/prices: yahoo \(delayed\)/.test(build(r).headline.sentence)); r.holdings.data.prices = "groww"; assert.ok(/prices: groww/.test(build(r).headline.sentence) && !/yahoo/i.test(build(r).headline.sentence));
  delete r.holdings.data.prices; assert.ok(!/prices:/.test(build(r).headline.sentence) && !/yahoo/i.test(build(r).headline.sentence));
});
check("overview model: a stale tile carries the short freshness only, the full reason stays in the headline", () => {
  const m = build(asResults(fx("overview-saved"))); assert.strictEqual(m.tiles[0].freshness.state, "stale"); assert.ok(!("why" in m.tiles[0].freshness) || !m.tiles[0].freshness.why, JSON.stringify(m.tiles[0].freshness));
  assert.strictEqual(m.headline.freshness.why, "saved figures, 2 trading days old"); assert.ok(/2 trading days old/.test(m.headline.sentence));
});
check("overview model: the profit-or-loss tile shows the engine's pl alone, its percentage and 'on holdings' in the sub-line", () => {
  const t = (f) => { const r = live(); f(r); return build(r).tiles[1]; };
  assert.deepStrictEqual([t(() => {}).label, t(() => {}).value, t(() => {}).sub, t(() => {}).tone], ["Profit or loss", "▼ −₹200", "▼ −0.80% on holdings with a price", "loss"]);
  const g = t((r) => { r.holdings.data.pl = 150; r.holdings.data.pl_pct = 0.012; }); assert.deepStrictEqual([g.value, g.sub, g.tone], ["▲ +₹150", "▲ +1.20% on holdings with a price", "profit"]);
  const np = t((r) => { delete r.holdings.data.pl_pct; }); assert.strictEqual(np.value, "▼ −₹200"); assert.ok(!/NaN|undefined|null/.test(np.sub) && /^on holdings with a price$/.test(np.sub), np.sub);
  const nv = t((r) => { delete r.holdings.data.pl; }); assert.strictEqual(nv.value, "Not available"); assert.ok(!nv.value.includes("("));
  assert.ok(!/\n|\r/.test(t(() => {}).value + t(() => {}).sub));
});
check("overview model: a saved copy of age 0 never says '0 trading days old'", () => {
  const mk = (o, fresh) => { const r = asResults(fx("overview-saved")); Object.assign(r.holdings.data, o); if (fresh !== undefined) r.freshness = fresh; return build(r).headline; };
  let h = mk({age_trading_days: 0, market_closed: true, saved_at: "2026-12-14T15:29:59+05:30"});
  assert.ok(!/0 trading days/.test(h.sentence) && !/0 trading days/.test(h.freshness.why), h.sentence);
  assert.ok(h.sentence.startsWith("Holdings saved 14 Dec, 15:29 IST, before the last close. Not a live read."), h.sentence); assert.ok(/prices: yahoo \(delayed\)/i.test(h.sentence), h.sentence);
  h = mk({age_trading_days: 0, market_closed: false, saved_at: "2026-12-15T09:00:00+05:30"}); assert.ok(!/0 trading days/.test(h.sentence) && /^Holdings saved 09:00 IST\. Not a live read\./.test(h.sentence) && !/before the last close/.test(h.sentence), h.sentence);
  h = mk({age_trading_days: 2, market_closed: true, saved_at: "2026-12-11T15:45:00+05:30"}); assert.ok(/2 trading days old/.test(h.sentence), h.sentence);
});
check("overview model: a saved_at later than now is never fresh", () => {
  const mk = (o) => { const r = asResults(fx("overview-saved")); Object.assign(r.holdings.data, o); return build(r).headline; };
  for (const age of [0, 1, 3]) {
    const h = mk({age_trading_days: age, market_closed: true, saved_at: "2026-12-15T11:00:00+05:30"});   // now is 10:30 IST
    assert.strictEqual(h.freshness.state, "stale", String(age)); assert.strictEqual(h.freshness.why, "holdings saved 11:00 IST", String(age)); assert.ok(/^Holdings saved 11:00 IST\. Not a live read\./.test(h.sentence), h.sentence);
  }
  const ok = mk({age_trading_days: 0, market_closed: true, saved_at: "2026-12-15T10:30:00+05:30"}); assert.strictEqual(ok.freshness.state, "fresh");   // exactly now is not later than now
});
check("overview model: cash of 0 is shown as ₹0, not as missing", () => {
  const r = live(); r.holdings.data.cash = 0; const c = build(r).tiles[2]; assert.strictEqual(c.value, "₹0"); assert.strictEqual(c.sub, "As of 10:25 IST");
});
check("overview model: a size without a rupee sign carries the deal's own source as a small tag", () => {
  const rows = build(live()).investors.rows; const by = (sym) => rows.find((x) => x.symbol === sym);
  assert.strictEqual(by("SAMPLE-A").sourceTag, null); assert.strictEqual(by("SAMPLE-D").sourceTag, null);   // sizes with ₹
  assert.strictEqual(by("SAMPLE-B").sourceTag, "congress"); assert.strictEqual(by("SAMPLE-C").sourceTag, "insider");   // "$1,001 - $15,000", "100 sh @ 12.5"
  const x = live(); delete x.state.data.deals[2].source; assert.strictEqual(build(x).investors.rows.find((r) => r.symbol === "SAMPLE-B").sourceTag, null);
  const y = live(); y.state.data.deals[2].size = ""; assert.strictEqual(build(y).investors.rows.find((r) => r.symbol === "SAMPLE-B").sourceTag, null);   // no size, no tag
  const z = live(); z.state.data.deals[2].source = "<img>"; assert.strictEqual(build(z).investors.rows.find((r) => r.symbol === "SAMPLE-B").sourceTag, "<img>");
});
check("overview model: a friction gate that could not be read is named in the could-not-check line", () => {
  const r = live(); r.state.data.forward = {error: "forward file unreadable"}; assert.ok(/Could not check: friction gate$/.test(build(r).needsNote), build(r).needsNote);
  const n = live(); n.state.data.forward = null; assert.strictEqual(build(n).needsNote, null);
  const x = live(); x.approvals = {ok: false, status: 500, message: "x"}; x.state.data.forward = {error: "e"}; assert.strictEqual(build(x).needsNote, "Could not check: approvals, friction gate");
});
check("overview model: the Cash tile is the engine's cash, with its time, and never invented", () => {
  const cash = (f) => { const r = live(); f(r); return build(r).tiles[2]; };
  assert.deepStrictEqual([cash(() => {}).value, cash(() => {}).sub], ["₹50,000", "As of 10:25 IST"]);
  assert.deepStrictEqual([cash((r) => { delete r.holdings.data.cash; }).value, cash((r) => { delete r.holdings.data.cash; }).sub], ["Not available", "Not supplied"]);
  for (const bad of [null, "50000", NaN, {}, true]) assert.strictEqual(cash((r) => { r.holdings.data.cash = bad; }).value, "Not available", String(bad));
  assert.strictEqual(cash((r) => { r.holdings.data.cash_as_of = null; }).sub, ""); assert.strictEqual(cash((r) => { r.holdings.data.cash_as_of = "garbage"; }).sub, "");
  const saved = build(asResults(fx("overview-saved"))).tiles[2]; assert.deepStrictEqual([saved.value, saved.sub], ["Not available", "Not supplied"]);
  assert.strictEqual(build(asResults(fx("overview-unlinked"))).tiles[2].sub, "Groww is not linked");
  assert.strictEqual(cash((r) => { r.holdings = {ok: false, status: 500, message: "x"}; }).value, "Not available");
});
check("overview model: the sentence under the tiles is short and quotes no market summary", () => {
  const m = build(live()); assert.strictEqual(m.headline.sentence, "Read from Groww at 10:29 IST."); assert.ok(!/Market:|risk-on/i.test(JSON.stringify(m.headline)));
});
check("overview model: investor activity rows come from the deals, newest first, at most 8, with the engine's size text untouched", () => {
  const m = build(live()), rows = m.investors.rows;
  assert.deepStrictEqual(rows.map((r) => r.symbol), ["SAMPLE-A", "SAMPLE-D", "SAMPLE-B", "SAMPLE-C", "SAMPLE-E"]);
  assert.deepStrictEqual(rows[0], {investor: "Sample Investor One", symbol: "SAMPLE-A", action: {word: "Buy", kind: "ok"}, size: "1000 sh @ ₹100", sourceTag: null, date: "12 Dec 2026", analysis: "Not analysed yet"});
  assert.deepStrictEqual(rows.map((r) => r.size), ["1000 sh @ ₹100", "500 sh (₹25000)", "$1,001 - $15,000", "100 sh @ 12.5", "Not available"]);
  assert.deepStrictEqual(rows[1].action, {word: "Sell", kind: "bad"}); assert.strictEqual(rows[1].analysis, "Analysed");
  for (const r of rows) assert.ok(!("quantity" in r) && !("price" in r));   // no number is read out of the size text
  assert.strictEqual(m.investors.line, "Following: Sample Investor One, Sample Investor Two"); assert.strictEqual(m.states.investors, "ready"); assert.strictEqual(m.investors.total, 5);
  const merged = live(); merged.state.data.deals[0].size = "500 sh + 200 sh (₹10000)"; assert.strictEqual(build(merged).investors.rows[0].size, "500 sh + 200 sh (₹10000)");
  for (const [v, want] of [["", "Not available"], ["   ", "Not available"], [null, "Not available"], [undefined, "Not available"], [5, "Not available"], ["100 sh @ None", "100 sh @ None"], ["100 sh @ ₹0", "100 sh @ ₹0"]]) { const x = live(); x.state.data.deals[0].size = v; assert.strictEqual(build(x).investors.rows[0].size, want, String(v)); }
  const st = live(); st.state.data.deals[0].status = "queued"; assert.strictEqual(build(st).investors.rows[0].analysis, "queued"); delete st.state.data.deals[0].status; assert.strictEqual(build(st).investors.rows[0].analysis, "Not available");
  const many = live(); many.state.data.deals = Array.from({length: 12}, (_, i) => ({ticker: "SAMPLE-A", investor: "Sample Investor One", transaction: "Purchase", transaction_date: "2026-12-" + String(i + 1).padStart(2, "0"), size: "1 sh", status: "analysed", key: "k" + i}));
  assert.strictEqual(build(many).investors.rows.length, 8); assert.strictEqual(build(many).investors.rows[0].date, "12 Dec 2026"); assert.strictEqual(build(many).investors.total, 12);
  const odd = live(); odd.state.data.deals = [{ticker: "SAMPLE-A", transaction: "Purchase", transaction_date: "2026-02-30", size: "5 sh @ x", status: "weird"}, {transaction_date: "2026-12-01"}];
  const o = build(odd).investors.rows; assert.strictEqual(o[0].date, "1 Dec 2026"); assert.strictEqual(o[0].symbol, "Not available"); assert.strictEqual(o[1].date, "Not available"); assert.strictEqual(o[1].size, "5 sh @ x"); assert.strictEqual(o[1].analysis, "weird");
  const none = live(); none.state.data.deals = []; assert.strictEqual(build(none).states.investors, "empty"); assert.strictEqual(build(none).investors.message, "No disclosed deals yet.");
  const dup = live(); dup.state.data.settings.investors = ["Sample Investor One", "Sample Investor One"]; assert.strictEqual(build(dup).investors.line, "Following: Sample Investor One");
  const d = live(); d.state = {ok: false, status: 500, message: "x"}; assert.strictEqual(build(d).tiles[4].value, "Not available"); assert.strictEqual(build(d).states.investors, "error");
});
check("overview model: a range only picks saved days by date", () => {
  const pts = [["2025-11-01", 1], ["2026-11-10", 2], ["2026-12-01", 3], ["2026-12-09", 4], ["2026-12-14", 5]].map(([t, v]) => ({t, v}));
  const days = (r) => OverviewModel.pick(pts, r, NOW).map((p) => p.t);
  assert.deepStrictEqual(days("1W"), ["2026-12-09", "2026-12-14"]); assert.deepStrictEqual(days("1M"), ["2026-12-01", "2026-12-09", "2026-12-14"]);
  assert.deepStrictEqual(days("1Y"), ["2026-11-10", "2026-12-01", "2026-12-09", "2026-12-14"]); assert.strictEqual(days("All").length, 5); assert.strictEqual(days("nonsense").length, 5);
  // the rule: a range keeps the days from (today in IST minus 7, 30 or 365 days) onward; the boundary day itself is INCLUDED
  const edge = [{t: "2026-12-07", v: 1}, {t: "2026-12-08", v: 2}, {t: "2026-12-09", v: 3}];
  assert.deepStrictEqual(OverviewModel.pick(edge, "1W", NOW).map((p) => p.t), ["2026-12-08", "2026-12-09"]);
  assert.deepStrictEqual(OverviewModel.pick([{t: "2026-11-14", v: 1}, {t: "2026-11-15", v: 2}, {t: "2026-12-14", v: 3}], "1M", NOW).map((p) => p.t), ["2026-11-15", "2026-12-14"]);
  assert.deepStrictEqual(OverviewModel.pick([{t: "2025-12-14", v: 1}, {t: "2025-12-15", v: 2}, {t: "2026-12-14", v: 3}], "1Y", NOW).map((p) => p.t), ["2025-12-15", "2026-12-14"]);
  assert.deepStrictEqual(OverviewModel.pick([{t: "2026-12-14", v: 1}], "1M", NOW), []); assert.deepStrictEqual(OverviewModel.pick([{t: "2026-12-14", v: 1}], "All", NOW), []);
  assert.deepStrictEqual(OverviewModel.pick(null, "1M", NOW), []); assert.deepStrictEqual(OverviewModel.RANGES, ["1W", "1M", "1Y", "All"]);
  for (const p of OverviewModel.pick(pts, "1W", NOW)) assert.ok(pts.includes(p));   // the same points, never new values
});
check("overview model: the tile counts deals the agent has not analysed yet, and says what it counts", () => {
  const m = build(live()); assert.strictEqual(m.tiles[4].label, "Deals to analyse"); assert.strictEqual(m.tiles[4].value, "2"); assert.strictEqual(m.tiles[4].sub, "Inputs to research");
  assert.ok(!JSON.stringify(m.tiles).includes("New deals"));
});
check("overview model: linked but unreadable holdings never read 'No holdings' on a tile; each reason has its own words", () => {
  const subs = (m) => m.tiles.slice(0, 4).map((t) => t.sub);
  const err = live(); err.holdings.data = fx("portfolio-error").holdings;   // linked, Groww refused the login, no holdings list
  const e = build(err); assert.strictEqual(e.headline.state, "empty");
  assert.deepStrictEqual(subs(e), Array(4).fill("Could not read Groww"));
  assert.ok(!JSON.stringify(e.tiles).includes("No holdings"), JSON.stringify(e.tiles));
  const nl = live(); nl.holdings.data = {linked: false}; assert.deepStrictEqual(subs(build(nl)), Array(4).fill("Groww is not linked"));
  const none = live(); none.holdings.data.holdings = []; none.holdings.data.unpriced = []; assert.deepStrictEqual(subs(build(none)).slice(0, 2), ["No holdings", "No holdings"]);
  const down = live(); down.holdings = {ok: false, status: 500, message: "x"}; assert.deepStrictEqual(subs(build(down)), Array(4).fill("Could not load this"));
  const odd = live(); odd.holdings.data = {linked: true}; assert.deepStrictEqual(subs(build(odd)), Array(4).fill("Could not load this"));   // no list and no engine words: a load failure
});
check("overview and portfolio tiles read the same for the same answer (one shared module)", () => {
  const same = (mutate) => {
    const o = live(), p = pfLive(); o.holdings = p.holdings; mutate(o.holdings.data);
    const ov = build(o), pm = pfm({holdings: o.holdings, state: p.state, freshness: p.freshness});
    return {ov, pm, change: [ov.tiles[1].sub, pm.stats[2].sub], cash: [[ov.tiles[2].value, ov.tiles[2].sub], [pm.stats[3].value, pm.stats[3].sub]], unpriced: [ov.tiles[3].sub, pm.stats[0].sub]};
  };
  let r = same(() => {});
  assert.deepStrictEqual(r.change, ["▲ +2.67% on holdings with a price", "▲ +2.67% on holdings with a price"]); assert.deepStrictEqual(r.cash[0], r.cash[1]); assert.deepStrictEqual(r.unpriced, ["1 without a price", "1 without a price"]);
  assert.ok(!/ · /.test(r.change[0]));
  r = same((d) => { d.cash = null; d.cash_as_of = null; }); assert.deepStrictEqual(r.cash[0], r.cash[1]); assert.strictEqual(r.cash[0][1], "Not supplied");
  r = same((d) => { d.cash_as_of = null; }); assert.deepStrictEqual(r.cash[0], r.cash[1]); assert.strictEqual(r.cash[0][1], "");
  r = same((d) => { d.unpriced = []; }); assert.strictEqual(r.unpriced[0], r.unpriced[1]); assert.strictEqual(r.unpriced[0], "1 without a price");   // the row with no value still counts when the engine's list is empty
  r = same((d) => { d.holdings[0].value = null; d.holdings[1].value = null; }); assert.deepStrictEqual(r.unpriced, ["3 without a price", "3 without a price"]);   // larger of the engine's list (1) and rows with no value (3)
  r = same((d) => { delete d.pl_pct; }); assert.deepStrictEqual(r.change, ["on holdings with a price", "on holdings with a price"]);
  r = same((d) => { d.holdings.forEach((h) => { h.value = null; h.price = null; }); d.unpriced = d.holdings.map((h) => h.symbol); }); assert.deepStrictEqual(r.change, ["", ""]);
  const src = (f) => require("fs").readFileSync(path.join(dir, "pages", f), "utf8");
  for (const f of ["overview-model.js", "portfolio-model.js"]) assert.ok(!/on holdings with a price|without a price|"As of /.test(src(f).split("\n").filter((l) => !l.trim().startsWith("//")).join("\n")), f + " still spells a shared tile line itself");
});
check("overview model: a pre-market run in which nothing was checked shows the engine's words and a red chip, never green", () => {
  const o = live(), nc = fx("health").canary_nothing_checked.integration; o.integration = {ok: true, data: nc};
  const chip = build(o).status.find((x) => x.label === "Integration check"); assert.strictEqual(nc.line.text, "Integration: nothing checked 08:35 · 0 passed, 12 skipped", "the engine's words");
  assert.deepStrictEqual([chip.text, chip.tone], [nc.line.text, "loss"]); assert.ok(!/\bok\b/.test(chip.text));
});
check("overview model: the status strip", () => {
  const m = build(live()); const by = Object.fromEntries(m.status.map((s) => [s.label, s]));
  assert.deepStrictEqual(m.status.map((s) => s.label), ["Market data", "Integration check", "Data sources"]);
  assert.ok(/watch/i.test(by["Market data"].text)); assert.strictEqual(by["Market data"].tone, "profit");
  assert.strictEqual(by["Integration check"].text, "Integration: ok 08:35 · 2 passed"); assert.strictEqual(by["Integration check"].tone, "profit");
  assert.strictEqual(by["Data sources"].text, "1 needs you"); assert.strictEqual(by["Data sources"].tone, "loss");   // the engine's needs_you
  const src = (mut) => { const x = live(); mut(x.health.data); return build(x).status[2]; };
  assert.deepStrictEqual(src((h) => { h.needs_you = 0; }), {label: "Data sources", text: "None need you", tone: "profit"});
  assert.deepStrictEqual(src((h) => { h.needs_you = 3; h.counts = {failing: 0, unreadable: 0, unknown: 2, late: 1, ok: 4, off: 0}; }), {label: "Data sources", text: "3 need you", tone: "warning"}, "unknown and late alone: warning, never 'none'");
  assert.strictEqual(src((h) => { h.needs_you = 2; h.counts = {failing: 0, unreadable: 2, unknown: 0, late: 0, ok: 4, off: 0}; }).tone, "loss", "unreadable is as serious as failing");
  for (const bad of [undefined, null, "0", -1, 1.5, NaN]) assert.deepStrictEqual(src((h) => { if (bad === undefined) delete h.needs_you; else h.needs_you = bad; }), {label: "Data sources", text: "Not available", tone: "none"}, "needs_you " + String(bad) + ": 'None need you' is never said");
  const r = live(); r.freshness.data.market_open = false; assert.ok(/close/i.test(build(r).status[0].text)); assert.strictEqual(build(r).status[0].tone, "profit");   // the watch service was seen: the engine's sentence, plus the last close
  const wsx = (mut, open) => { const x = live(); x.freshness.data.market_open = open !== false; mut(x.freshness.data); return build(x).status[0]; };
  assert.deepStrictEqual(wsx((f) => { f.watch_status = {status: "unknown", status_text: "unknown", text: "No heartbeat from the watch service on this machine: it has not run here, or its file is gone.", last_seen: null, age: null, age_s: null, needs_you: true}; }), {label: "Market data", text: "No heartbeat from the watch service on this machine: it has not run here, or its file is gone.", tone: "warning"}, "a missing heartbeat is unknown, never 'not seen' and never fine");
  assert.strictEqual(wsx((f) => { f.watch_status = {status: "unreadable", status_text: "file unreadable", text: "watch_alive.json could not be read.", needs_you: true}; }).tone, "loss");
  assert.strictEqual(wsx((f) => { f.watch_status = {status: "late", text: "No heartbeat since 14:00 IST (6 h ago).", needs_you: true}; }, false).tone, "warning", "after the close the watch service is still judged by the engine (the old chip showed only the close)");
  assert.ok(/^No heartbeat since 14:00 IST \(6 h ago\)\. Prices from .* close\.$/.test(wsx((f) => { f.watch_status = {status: "late", text: "No heartbeat since 14:00 IST (6 h ago).", needs_you: true}; }, false).text));
  assert.deepStrictEqual(wsx((f) => { f.watch_status = {status: "paused", text: "Watch service paused by the engine.", needs_you: true}; }), {label: "Market data", text: "Watch service paused by the engine.", tone: "warning"}, "a status word the page has never seen is a warning");
  assert.deepStrictEqual(wsx((f) => { delete f.watch_status; }), {label: "Market data", text: "Watch service: Not available", tone: "none"}, "no watch_status in the answer: nothing is said about the watch service");
  assert.strictEqual(wsx((f) => { f.nse_degraded = true; }).tone, "warning");
  const w = live(); w.freshness.data.watch_status = {status: "failing", text: "No heartbeat since 10:14 IST (15 min ago).", needs_you: true}; assert.strictEqual(build(w).status[0].tone, "loss"); assert.ok(/15 min/.test(build(w).status[0].text));
  const f = live(); f.integration = {ok: false, status: 500, message: "x"}; assert.strictEqual(build(f).status[1].text, "Not available"); assert.strictEqual(build(f).states.status, "ready");
  const all = live(); for (const k of ["freshness", "integration", "health"]) all[k] = {ok: false, status: 500, message: "x"}; assert.strictEqual(build(all).states.status, "error");
});
check("overview model: practice account only when it is the practice account", () => {
  for (const [acc, val] of [[{paper: false, currency: "INR", equity: 5, cash: 1}, "Not available"], [{paper: true, currency: "USD", equity: 5, cash: 1}, "Not available"], [{paper: "true", currency: "INR", equity: 5}, "Not available"], [undefined, "Not available"]]) {
    const r = live(); r.state.data.account = acc; const t = build(r).tiles[5]; assert.strictEqual(t.value, val); assert.strictEqual(t.sub, "Shown on the practice page");
  }
});
check("overview model: the permission line comes from the engine's mode and is never guessed", () => {
  const want = {recommend: "No order is placed in this mode", practice: "Practice order only", dry: "Needs your approval", auto: "The agent may place it"};
  const r = live(); r.approvals.data.on = false; assert.strictEqual(build(r).latest[0].permission, "No order is placed in this mode");
  const a = live(); a.state.data.settings.auto_trade_persisted = true; a.approvals.data.on = false; assert.strictEqual(build(a).latest[0].permission, "Practice order only");
  const au = live(); au.state.data.settings.auto_trade_persisted = true; au.state.data.settings.real_orders_persisted = true; au.approvals.data.on = false; assert.strictEqual(build(au).latest[0].permission, "The agent may place it");
  const h = live(); h.state.data.halt = {at: "x"}; assert.strictEqual(build(h).latest[0].permission, "Trading is stopped");
  const nk = live(); nk.approvals = {ok: false, status: 500, message: "x"}; assert.strictEqual(build(nk).latest[0].permission, "Not known");
  const nd = asResults(fx("overview-unlinked")); nd.state.data.recommendations = live().state.data.recommendations; assert.strictEqual(build(nd).latest[0].permission, "No order is placed in this mode");
  assert.ok(want);
});
check("overview model: the latest cards keep the five things apart", () => {
  const r = live(); r.state.data.recommendations = [1, 2, 3, 4, 5].map((i) => ({at: "2026-12-1" + i + "T05:00:00+00:00", action: "buy", ticker: "SAMPLE-" + "ABCDE"[i - 1], headline: "h", rationale: "why " + i, confidence: i === 2 ? undefined : "high", index: i}));
  const m = build(r); assert.deepStrictEqual(m.latest.map((c) => c.symbol), ["SAMPLE-E", "SAMPLE-D", "SAMPLE-C"]);
  const two = build({...r, state: {ok: true, data: {...r.state.data, recommendations: [{...r.state.data.recommendations[1]}]}}}); assert.strictEqual(two.latest[0].confidence, null);
  for (const c of m.latest) { assert.strictEqual(c.filters, null); assert.strictEqual(c.order, "No order linked"); }
  const dis = live(); dis.state.data.recommendations = [{...dis.state.data.recommendations[0], dismissed: true}]; assert.strictEqual(build(dis).states.latest, "empty");
});
check("overview model: since the last visit counts only what is newer than the marker", () => {
  assert.strictEqual(build(live(), null).sinceLastVisit, null);
  const lv = {at: "2026-12-14T00:00:00+00:00", deals: [K[0]]};
  const r = live(); r.state.data.stop_fills = [{at: "2026-12-14T10:00:00+00:00"}, {at: "2026-12-13T10:00:00+00:00"}, {at: "bad"}];
  const m = build(r, lv); assert.deepStrictEqual(m.sinceLastVisit, {deals: 4, recommendations: 1, stops: 1, since: lv.at}); assert.strictEqual(m.states.since, "ready");
  assert.strictEqual(m.marker.at, "2026-12-15T05:00:00+00:00"); assert.deepStrictEqual(m.marker.deals, [K[0], K[1], K[2], K[3], K[4]]);
  const all = build(live(), {at: "2026-12-16T00:00:00+00:00", deals: [K[0], K[1], K[2], K[3], K[4]]}); assert.strictEqual(all.states.since, "hidden");
  assert.strictEqual(build(live(), {at: "garbage", deals: []}).sinceLastVisit, null);
  const many = live(); many.state.data.deals = Array.from({length: 600}, (_, i) => ({key: "k" + i})); assert.strictEqual(build(many).marker.deals.length, 500);
  assert.strictEqual(build(many).marker.deals[499], "k599");
  const fail = live(); fail.state = {ok: false, status: 500, message: "x"}; assert.strictEqual(build(fail, lv).states.since, "error");
});
check("overview model: never says Paper trading only, never prints a missing value as NaN, undefined or null", () => {
  for (const n of ["live", "saved", "unlinked"]) { const m = build(asResults(fx("overview-" + n)), {at: "2026-12-14T00:00:00+00:00", deals: []});
    everyString(m, (s) => { assert.ok(!/Paper trading only/i.test(s), s); assert.ok(!/\b(NaN|undefined|null)\b/.test(s), s); }); }
  const broken = {}; for (const k of ["state", "holdings", "equity", "regime", "freshness", "integration", "health", "approvals"]) broken[k] = {ok: true, data: {}};
  const m = build(broken); everyString(m, (s) => assert.ok(!/\b(NaN|undefined|null)\b/.test(s), s));
  const none = {}; for (const k of ["state", "holdings", "equity", "regime", "freshness", "integration", "health", "approvals"]) none[k] = {ok: false, status: 0, message: "Could not load this."};
  const e = build(none); assert.ok(Object.values(e.states).every((v) => ["error", "hidden", "empty", "ready"].includes(v)), JSON.stringify(e.states)); everyString(e, (s) => assert.ok(!/\b(NaN|undefined|null)\b/.test(s), s));
  const weird = build({}); assert.ok(weird.states.headline === "error"); assert.strictEqual(e.states.needs, "ready"); assert.ok(/^Could not check: /.test(e.needsNote)); assert.deepStrictEqual(e.needsYou, []);
  const hostile = live(); hostile.state.data.recommendations[0].ticker = "<b>x</b>"; assert.strictEqual(build(hostile).latest[0].symbol, "<b>x</b>");   // the model keeps text as given; every render escapes
});
check("overview model: the fixtures are not changed by building", () => {
  const raw = live(), before = JSON.stringify(raw); build(raw, {at: "2026-12-14T00:00:00+00:00", deals: []}); assert.strictEqual(JSON.stringify(raw), before);
});

// ---- the last-visit marker ------------------------------------------------------------------------------------------------------
function memStore(init) { const m = new Map(Object.entries(init || {})); const s = {m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }}; return s; }
check("last visit: the old dashboard's key and shape, read tolerantly", () => {
  const good = {at: "2026-12-14T00:00:00+00:00", deals: ["a", "b"]};
  assert.deepStrictEqual(LastVisit.create(memStore({liveSeen: JSON.stringify(good)})).read(), good);
  const bad = [undefined, "", "not json", "null", "[]", "5", '"x"', "{}", '{"at": 5, "deals": []}', '{"at": "x", "deals": "a"}', '{"at": "", "deals": []}', '{"at":"x","deals":[1,2]}', "x".repeat(10 * 1024 * 1024)];
  for (const v of bad) assert.strictEqual(LastVisit.create(memStore(v === undefined ? {} : {liveSeen: v})).read(), null, String(v).slice(0, 20));
  assert.strictEqual(LastVisit.create({getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); }}).read(), null);
  assert.strictEqual(LastVisit.create(null).read(), null); assert.strictEqual(LastVisit.read(), null);   // no localStorage under Node
  assert.strictEqual(LastVisit.create(memStore({liveSeen: JSON.stringify({at: "x", deals: Array.from({length: 900}, (_, i) => "k" + i)})})).read().deals.length, 500);
});
check("last visit: exists() tells a value that is there but not usable from nothing at all", () => {
  assert.strictEqual(LastVisit.create(memStore()).exists(), false); assert.strictEqual(LastVisit.create(memStore({liveSeen: "x".repeat(300000)})).exists(), true);
  assert.strictEqual(LastVisit.create(memStore({liveSeen: "not json"})).exists(), true); assert.strictEqual(LastVisit.create({getItem() { throw new Error("no"); }}).exists(), true);   // unknown: do not overwrite
  assert.strictEqual(LastVisit.create(null).exists(), true);
});
check("last visit: mark writes only {at, deals} under liveSeen, and never throws", () => {
  const st = memStore(), lv = LastVisit.create(st);
  lv.mark({at: "2026-12-15T05:00:00+00:00", deals: ["a"], holdings: [{symbol: "SAMPLE-A"}], extra: 1});
  assert.deepStrictEqual([...st.m.keys()], ["liveSeen"]); assert.deepStrictEqual(JSON.parse(st.m.get("liveSeen")), {at: "2026-12-15T05:00:00+00:00", deals: ["a"]});
  for (const bad of [null, undefined, 5, "x", {}, {at: 5, deals: []}, {at: "x", deals: "a"}, {at: "x", deals: [1]}, {at: "", deals: []}]) { const s2 = memStore(); LastVisit.create(s2).mark(bad); assert.strictEqual(s2.m.size, 0, JSON.stringify(bad)); }
  assert.doesNotThrow(() => LastVisit.create({getItem() { return null; }, setItem() { throw new Error("full"); }}).mark({at: "x", deals: []}));
  lv.mark({at: "x", deals: Array.from({length: 700}, (_, i) => "k" + i)}); assert.strictEqual(JSON.parse(st.m.get("liveSeen")).deals.length, 500);
  assert.strictEqual(JSON.parse(st.m.get("liveSeen")).deals[499], "k699");
});

// ---- the Overview page, driven with a fake element, fake services, fake timers ---------------------------------------------------
const SECTIONS = {headline: "ov-headline", needs: "ov-needs", since: "ov-since", chart: "ov-chart", regime: "ov-regime", status: "ov-status", investors: "ov-investors", latest: "ov-latest"};
function fakeRoot() {
  const root = {listeners: {}, adds: 0, removes: 0, slots: {}, writes: {}, focused: []};
  const names = [...Object.keys(SECTIONS), "tiles"];
  root.addEventListener = (t, f) => { root.adds++; (root.listeners[t] = root.listeners[t] || []).push(f); };
  root.removeEventListener = (t, f) => { root.removes++; root.listeners[t] = (root.listeners[t] || []).filter((x) => x !== f); };
  root.fire = (t, target) => (root.listeners[t] || []).slice().forEach((f) => f({type: t, target}));
  let html = "";
  Object.defineProperty(root, "innerHTML", {get: () => html, set: (v) => { html = String(v); names.forEach((n) => { root.slots[n] = mkSlot(n); }); }});
  function mkSlot(n) {
    let h = ""; const slot = {mount: {innerHTML: ""}};
    root.writes[n] = 0;
    Object.defineProperty(slot, "innerHTML", {get: () => h, set: (v) => { h = String(v); root.writes[n]++; }});
    slot.querySelector = (sel) => (/data-chart-mount/.test(sel) && /data-chart-mount/.test(h) ? slot.mount : sel === "h2" && /<h2[^>]*tabindex="-1"/.test(h) ? {focus: () => { root.focused.push(n); }} : null);
    return slot;
  }
  root.querySelector = (sel) => { const m = /\[data-slot="([a-z]+)"\]/.exec(sel); return m ? root.slots[m[1]] || null : null; };
  root.html = (n) => root.slots[n].innerHTML.replace(/<wbr>/g, "");   // optional break points in figures are tested on the Metric itself
  root.clickRetry = (id) => root.fire("click", {closest: (sel) => (sel.indexOf("data-retry") >= 0 ? {getAttribute: (a) => (a === "data-retry" ? id : null)} : null)});
  root.clickAction = (name) => root.fire("click", {closest: (sel) => (sel.indexOf("data-action") >= 0 ? {getAttribute: (a) => (a === "data-action" ? name : null)} : null)});
  return root;
}
function fakeTarget() {
  const t = {listeners: {}, adds: 0, removes: 0, hidden: false};
  t.addEventListener = (n, f) => { t.adds++; (t.listeners[n] = t.listeners[n] || []).push(f); };
  t.removeEventListener = (n, f) => { t.removes++; t.listeners[n] = (t.listeners[n] || []).filter((x) => x !== f); };
  t.fire = (n) => (t.listeners[n] || []).slice().forEach((f) => f({type: n}));
  t.live = () => Object.values(t.listeners).reduce((a, l) => a + l.length, 0);
  return t;
}
function rig2(fixtureName, over) {
  const fxd = fx(fixtureName || "overview-live"), calls = [], gates = {}, counts = {};
  const route = (key, name, extra) => (arg) => {
    calls.push(extra ? [name, arg] : [name]); counts[name] = (counts[name] || 0) + 1;
    const run = () => { const v = fxd[key]; return v && v.__error ? Promise.reject({status: v.__error.status, message: v.__error.message}) : Promise.resolve(JSON.parse(JSON.stringify(v))); };
    return gates[name] ? gates[name].p.then(run) : run();
  };
  const Market = {state: route("state", "state"), regime: route("regime", "regime", true), freshness: route("freshness", "freshness"), integration: route("integration", "integration"),
    health: route("health", "health"), approvals: route("approvals", "approvals")};
  const Portfolio = {holdings: route("holdings", "holdings"), equityHistory: route("equity", "equity")};
  Object.assign(Market, over && over.Market); Object.assign(Portfolio, over && over.Portfolio);
  const timers = {fns: [], cleared: 0}, doc = fakeTarget(), win = fakeTarget(), marks = [], chart = {mounts: 0, updates: 0, destroys: 0, last: null};
  let stored = over && over.lastVisit !== undefined ? over.lastVisit : null;
  const deps = {Market, Portfolio, Loader, Model: OverviewModel, Format, doc, win, now: () => NOW,
    LastVisit: {read: () => stored, exists: () => (over && over.hasValue === true) || stored !== null, mark: (m) => { marks.push(m); stored = m; }},
    ChartPanel: {mount: (el, o) => { chart.mounts++; chart.last = o; return {update: () => { chart.updates++; }, destroy: () => { chart.destroys++; }}; }},
    setInterval: (f, ms) => { timers.fns.push({f, ms, on: true}); return timers.fns.length; }, clearInterval: (id) => { if (timers.fns[id - 1] && timers.fns[id - 1].on) { timers.fns[id - 1].on = false; timers.cleared++; } }};
  return {deps, calls, gates, counts, timers, doc, win, marks, chart, root: fakeRoot(), page: OverviewPage.create(deps), setStored: (v) => { stored = v; }};
}
const settle = () => new Promise((r) => setTimeout(r, 15));
const SLOT_KEYS = Object.keys(SECTIONS);

check("overview page: first paint is loading everywhere, then every section settles on its own", async () => {
  const r = rig2(); const done = r.page.render(r.root);
  for (const k of SLOT_KEYS) { assert.ok(r.root.html(k).includes('data-section="' + SECTIONS[k] + '"') && r.root.html(k).includes('data-state="loading"'), k); }
  await done;
  for (const [k, state] of Object.entries({headline: "line", needs: "ready", since: null, chart: "ready", regime: "ready", status: "ready", investors: "ready", latest: "ready"})) {
    if (state === null) { assert.strictEqual(r.root.html(k), "", k); continue; }
    if (state === "line") { assert.ok(r.root.html(k).includes("Read from Groww at 10:29 IST.") && !r.root.html(k).includes("data-section")); continue; }
    assert.ok(r.root.html(k).includes('data-section="' + SECTIONS[k] + '"') && r.root.html(k).includes('data-state="' + state + '"'), k + ": " + r.root.html(k).slice(0, 160));
  }
  assert.ok(/analysis-asof">As of 07:30 IST</.test(r.root.html("latest")), "the latest cards carry the page's clock: the short form for today, not a full date");
  const tiles = r.root.html("tiles").replace(/<wbr>/g, "");   // the figure's optional break points are tested on the Metric itself
  assert.ok(tiles.includes("₹24,800") && tiles.includes("Profit or loss") && tiles.replace(/<[^>]*>/g, "").includes("▼ −₹200") && tiles.includes('<span class="nb">▼ −</span>₹200') && tiles.includes("▼ −0.80%") && tiles.includes("on holdings") && !tiles.includes("▼ −₹200 (") && /Fresh/.test(tiles) && tiles.includes("Deals to analyse") && tiles.includes("Inputs to research") && tiles.includes("Practice account") && !tiles.includes("Today"));
  assert.strictEqual((tiles.match(/<article class="metric/g) || []).length, 6); assert.strictEqual((tiles.match(/<svg class="icon"/g) || []).length, 6); assert.ok(tiles.includes("₹50,000") && tiles.includes("As of 10:25 IST"));
  assert.ok(r.root.html("investors").includes("Disclosed deals are inputs to research, not recommendations.") && r.root.html("investors").includes("SAMPLE-D") && r.root.html("investors").includes("500 sh (₹25000)") && r.root.html("investors").includes("$1,001 - $15,000 <span class=\"ov-tag\">congress</span>") && !r.root.html("investors").includes("₹100 <span") && r.root.html("investors").includes("<th scope=\"col\">Analysis</th>") && !/Quantity|Disclosed price/.test(r.root.html("investors")) && r.root.html("investors").includes('href="#deals">View all →') && r.root.html("investors").includes("Following: Sample Investor One"));
  assert.ok(r.root.html("latest").includes("analysis-compact") && r.root.html("latest").includes('href="#research">View all →') && !r.root.html("latest").includes("Claude's call"));
  assert.ok(r.root.html("needs").includes('href="#research"') && r.root.html("needs").includes("1 holding is down 10% or more"));
  assert.ok(r.root.html("regime").includes("Risk on") && r.root.html("regime").includes('data-action="regime-refresh"'));
  assert.ok(r.root.html("latest").includes("SAMPLE-A") && r.root.html("latest").includes("No order linked") && r.root.html("latest").includes("Needs your approval"));
  assert.ok(r.root.html("status").includes("1 needs you") && r.root.html("investors").includes("Sample Investor One"));
  assert.strictEqual(r.chart.mounts, 1); assert.deepStrictEqual(r.chart.last.points.length, 5);
  assert.deepStrictEqual(Object.fromEntries(Object.entries(r.counts)), {state: 1, holdings: 1, equity: 1, regime: 1, freshness: 1, integration: 1, health: 1, approvals: 1});
  r.page.leave();
});
check("overview page: a failed part shows its own error with a retry that reloads only that part", async () => {
  const bad = fx("overview-live"); bad.regime = {__error: {status: 500, message: "x"}}; const r = rig2(); r.deps.Market.regime = () => { r.counts.regime = (r.counts.regime || 0) + 1; return Promise.reject({status: 500, message: "x"}); };
  await r.page.render(r.root);
  assert.ok(r.root.html("regime").includes('data-state="error"') && r.root.html("regime").includes("Could not load this. Try again.") && r.root.html("regime").includes('data-retry="ov-regime"'));
  assert.ok(r.root.html("headline").includes("ov-line"));   // the headline does not read the regime
  const before = {...r.root.writes}, callsBefore = r.calls.length; r.root.clickRetry("ov-regime"); r.root.clickRetry("ov-nonsense"); r.root.clickRetry("ov-regime\" x");
  assert.ok(r.root.html("regime").includes('data-state="loading"')); await settle();
  assert.strictEqual(r.counts.regime, 2); assert.deepStrictEqual(r.calls.slice(callsBefore).map((c) => c[0]), []);   // the regime stub above is not logged
  for (const k of SLOT_KEYS) if (k !== "regime") assert.strictEqual(r.root.writes[k], before[k], "slot " + k + " was redrawn");
  assert.ok(r.root.html("regime").includes('data-state="error"')); r.page.leave();
  const h = rig2(); h.deps.Portfolio.holdings = () => Promise.reject({status: 500, message: "x"}); await h.page.render(h.root);
  assert.ok(h.root.html("headline").includes('data-state="error"') && /Not available/.test(h.root.html("tiles")) && h.root.html("regime").includes('data-state="ready"') && h.root.html("chart").includes('data-state="ready"')); h.page.leave();
});
check("overview page: retry brings the part back, and only its calls are made", async () => {
  let fail = true; const r = rig2(null, {Portfolio: {equityHistory: () => (fail ? Promise.reject({status: 500, message: "x"}) : Promise.resolve({days: [{day: "2026-12-14", value: 1}]}))}});
  await r.page.render(r.root); assert.ok(r.root.html("chart").includes('data-state="error"')); assert.strictEqual(r.chart.mounts, 0);
  fail = false; const n = r.calls.length; r.root.clickRetry("ov-chart"); await settle();
  assert.deepStrictEqual(r.calls.slice(n), []); assert.ok(r.root.html("chart").includes('data-state="ready"')); assert.strictEqual(r.chart.mounts, 1); r.page.leave();
});
check("overview page: leave cancels the loads, destroys the chart, and a late answer draws nothing", async () => {
  const r = rig2(); r.gates.holdings = deferred(); r.gates.regime = deferred();
  const done = r.page.render(r.root); await settle(); const writes = JSON.stringify(r.root.writes);
  r.page.leave(); r.gates.holdings.res(); r.gates.regime.res(); await done; await settle();
  assert.strictEqual(JSON.stringify(r.root.writes), writes); assert.strictEqual(r.timers.fns.filter((t) => t.on).length, 0);
  const r2 = rig2(); await r2.page.render(r2.root); assert.strictEqual(r2.chart.mounts, 1); r2.page.leave(); assert.strictEqual(r2.chart.destroys, 1);
  assert.strictEqual(r2.root.listeners.click.length, 0); assert.strictEqual(r2.doc.live(), 0); assert.strictEqual(r2.win.live(), 0);
  const r3 = rig2(); await r3.page.render(r3.root); r3.gates.state = deferred(); r3.root.clickRetry("ov-latest"); const w = r3.root.writes.latest; r3.page.leave(); r3.gates.state.res(); await settle(); assert.strictEqual(r3.root.writes.latest, w);
  assert.doesNotThrow(() => { r3.page.leave(); r3.page.leave(); });
});
check("overview page: nothing survives 50 renders and leaves", async () => {
  const r = rig2();
  for (let i = 0; i < 50; i++) { r.root = fakeRoot(); await r.page.render(r.root); assert.strictEqual(r.root.listeners.click.length, 1); r.page.leave(); assert.strictEqual(r.root.listeners.click.length, 0); }
  assert.strictEqual(r.doc.live(), 0); assert.strictEqual(r.win.live(), 0); assert.strictEqual(r.timers.fns.filter((t) => t.on).length, 0); assert.strictEqual(r.doc.adds, r.doc.removes); assert.strictEqual(r.win.adds, r.win.removes);
  const root = fakeRoot(); await r.page.render(root); const root2 = fakeRoot(); await r.page.render(root2);   // a second render without a leave tidies the first
  assert.strictEqual(root.listeners.click.length, 0); assert.strictEqual(root2.listeners.click.length, 1); assert.strictEqual(r.timers.fns.filter((t) => t.on).length, 1); r.page.leave();
});
check("overview page: refreshes every 60 s while shown and visible, never overlapping, and stops when hidden", async () => {
  const r = rig2(); await r.page.render(r.root); const t = r.timers.fns[0]; assert.strictEqual(t.ms, 60000); assert.strictEqual(r.timers.fns.length, 1);
  const n = r.counts.state; t.f(); await settle(); assert.strictEqual(r.counts.state, n + 1);
  assert.ok(!r.root.html("headline").includes('data-state="loading"'), "a refresh keeps the figures on screen");
  r.gates.state = deferred(); t.f(); await settle(); const m = r.counts.state; assert.strictEqual(m, n + 2); t.f(); t.f(); await settle(); assert.strictEqual(r.counts.state, m); r.gates.state.res(); await settle();
  r.doc.hidden = true; const k = r.counts.state; t.f(); await settle(); assert.strictEqual(r.counts.state, k);
  r.doc.fire("visibilitychange"); assert.strictEqual(t.on, false); r.doc.hidden = false; r.doc.fire("visibilitychange"); await settle(); assert.ok(r.counts.state > k); assert.strictEqual(r.timers.fns.filter((x) => x.on).length, 1);
  r.page.leave();
});
check("overview page: a leave in the middle of a load does not let later refreshes overlap", async () => {
  const r = rig2(); const g1 = deferred(); r.gates.state = g1; const first = r.page.render(r.root); await settle();
  r.page.leave(); r.gates.state = null; const root2 = fakeRoot(); await r.page.render(root2);   // the second render settles on its own
  g1.res(); await first; await settle();   // the cancelled loads of the first render answer now
  const t = r.timers.fns.filter((x) => x.on)[0]; assert.ok(t); r.gates.state = deferred(); const n = r.counts.state;
  t.f(); await settle(); t.f(); t.f(); await settle(); assert.strictEqual(r.counts.state, n + 1, "a refresh is still open: no second one may start");
  r.gates.state.res(); await settle(); t.f(); await settle(); assert.strictEqual(r.counts.state, n + 2); r.page.leave();
});
check("overview page: an older answer never overwrites a newer one", async () => {
  const r = rig2(); r.gates.equity = deferred(); const done = r.page.render(r.root); await settle();
  const old = r.gates.equity; r.gates.equity = null; r.root.clickRetry("ov-chart"); await settle(); assert.ok(r.root.html("chart").includes('data-state="ready"'));
  const w = r.root.writes.chart; old.res(); await done; await settle();   // the first load's equity answer would arrive after the retry's; it must not draw or remount
  assert.strictEqual(r.root.writes.chart, w); assert.strictEqual(r.chart.mounts, 1); r.page.leave();
});
check("overview page: after a retry, the regime Refresh or Mark all seen, focus lands on a section heading, not on the page body", async () => {
  const r = rig2(null, {lastVisit: {at: "2026-12-14T00:00:00+00:00", deals: []}}); await r.page.render(r.root); assert.deepStrictEqual(r.root.focused, []);
  r.root.clickRetry("ov-chart"); await settle(); assert.ok(r.root.focused.includes("chart"), JSON.stringify(r.root.focused));
  r.root.focused.length = 0; r.root.clickAction("regime-refresh"); await settle(); assert.ok(r.root.focused.length >= 1 && r.root.focused.every((n) => n === "regime"), JSON.stringify(r.root.focused));
  r.root.focused.length = 0; r.root.clickAction("mark-seen"); assert.strictEqual(r.root.focused.length, 1); assert.ok(r.root.focused[0] !== "since");
  assert.ok(/<h2 tabindex="-1" id="section-ov-regime-title"/.test(r.root.html("regime"))); r.page.leave();
});
check("overview page: Mark all seen stores the model's marker and hides the section", async () => {
  const lv = {at: "2026-12-14T00:00:00+00:00", deals: [K[0]]}; const r = rig2(null, {lastVisit: lv}); await r.page.render(r.root);
  assert.ok(r.root.html("since").includes('data-state="ready"') && r.root.html("since").includes("4 new disclosed deals") && /Input to research/.test(r.root.html("since")) && r.root.html("since").includes('data-action="mark-seen"'));
  assert.ok(r.root.html("since").includes("Since 14 Dec, 05:30 IST") && !r.root.html("since").includes("14 Dec 2026"), "the since line is made from the page's clock");
  r.root.clickAction("mark-seen"); assert.strictEqual(r.marks.length, 1); assert.deepStrictEqual(r.marks[0], {at: "2026-12-15T05:00:00+00:00", deals: [K[0], K[1], K[2], K[3], K[4]]}); assert.strictEqual(r.root.html("since"), "");
  r.root.clickAction("mark-seen"); assert.strictEqual(r.marks.length, 1); r.page.leave();
});
check("overview page: a browser with no marker gets one when the tab is hidden or the page is left, once", async () => {
  const r = rig2(); await r.page.render(r.root); assert.strictEqual(r.marks.length, 0); assert.strictEqual(r.root.html("since"), "");
  r.doc.hidden = true; r.doc.fire("visibilitychange"); assert.strictEqual(r.marks.length, 1); r.win.fire("pagehide"); assert.strictEqual(r.marks.length, 1);
  const r2 = rig2(null, {lastVisit: {at: "2026-12-14T00:00:00+00:00", deals: []}}); await r2.page.render(r2.root); r2.win.fire("pagehide"); assert.strictEqual(r2.marks.length, 0); r2.page.leave(); r.page.leave();
});
check("overview page: a marker that exists but cannot be read is never overwritten by the automatic seed", async () => {
  const r = rig2(null, {hasValue: true}); await r.page.render(r.root); r.doc.hidden = true; r.doc.fire("visibilitychange"); r.win.fire("pagehide"); assert.strictEqual(r.marks.length, 0); r.page.leave();
});
check("overview page: the regime panel says which day its readings are from", async () => {
  const r = rig2(); await r.page.render(r.root); assert.ok(r.root.html("regime").includes("Previous close · 14 Dec 2026")); r.page.leave();
});
check("overview page: the regime Refresh asks once, is off while it runs, and a failure shows the error sentence", async () => {
  const r = rig2(); await r.page.render(r.root); r.gates.regime = deferred(); const n = r.calls.filter((c) => c[0] === "regime").length;
  r.root.clickAction("regime-refresh"); r.root.clickAction("regime-refresh");
  assert.deepStrictEqual(r.calls.filter((c) => c[0] === "regime").slice(n), [["regime", {refresh: true}]]);
  assert.ok(/<button[^>]*data-action="regime-refresh"[^>]*disabled/.test(r.root.html("regime")), r.root.html("regime")); r.gates.regime.res(); await settle();
  assert.ok(!/disabled/.test(r.root.html("regime")) && r.root.html("regime").includes("Risk on"));
  r.deps.Market.regime = (o) => { r.calls.push(["regime", o]); return Promise.reject({status: 429, message: "slow down"}); };
  r.root.clickAction("regime-refresh"); await settle(); assert.ok(r.root.html("regime").includes('data-state="error"') && r.root.html("regime").includes("Could not load this. Try again.") && !/Refreshing/.test(r.root.html("regime")));
  assert.ok(r.root.html("headline").includes("ov-line")); r.page.leave();
});
check("overview page: saved figures read as stale, an unlinked account as one plain empty state", async () => {
  const s = rig2("overview-saved"); await s.page.render(s.root);
  assert.ok(s.root.html("tiles").includes('data-state="stale"') && /Stale · from 11 Dec, 15:45 IST<\/span>/.test(s.root.html("tiles")) && !/trading days old/.test(s.root.html("tiles")) && !/Fresh/.test(s.root.html("tiles")));   // the tile is short, the full reason is in the line under the tiles
  assert.ok(/Holdings saved/.test(s.root.html("headline")) && /2 trading days old/.test(s.root.html("headline"))); s.page.leave();
  const u = rig2("overview-unlinked"); await u.page.render(u.root);
  assert.ok(u.root.html("headline").includes('data-state="empty"') && u.root.html("headline").includes("Groww is not linked") && !u.root.html("headline").includes("₹0")); assert.ok(!/waiting for your approval/.test(u.root.html("needs")));
  assert.ok(u.root.html("tiles").includes("Not available") && u.root.html("tiles").includes("Groww is not linked")); u.page.leave();
});
check("overview page: engine text is escaped, and nothing prints NaN, undefined or null", async () => {
  const EVIL = '<img src=x onerror=alert(1)>';
  const r = rig2(null, {Market: {state: () => { const d = fx("overview-live").state; d.recommendations[0].headline = EVIL; d.recommendations[0].ticker = EVIL; d.settings.investors = [EVIL]; d.deals[0].investor = EVIL; d.deals[0].ticker = EVIL; d.deals[0].transaction = EVIL; return Promise.resolve(d); },
    regime: () => { const d = fx("overview-live").regime; d.guidance = EVIL; d.signals = [EVIL]; d.summary = EVIL; d.markets.nifty50.label = EVIL; return Promise.resolve(d); }}});
  await r.page.render(r.root);
  for (const k of [...SLOT_KEYS, "tiles"]) { assert.ok(!r.root.html(k).includes("<img"), k); assert.ok(!/NaN|undefined|\bnull\b/.test(r.root.html(k)), k); }
  assert.ok(r.root.html("latest").includes("&lt;img")); assert.ok(r.root.html("regime").includes("&lt;img")); assert.ok(r.root.html("investors").includes("&lt;img")); r.page.leave();
});
check("overview page: the chart's ranges are 1W, 1M, 1Y and All, default 1M, and a range only picks days", async () => {
  const r = rig2(); await r.page.render(r.root); const o = r.chart.last;
  assert.deepStrictEqual(o.ranges, ["1W", "1M", "1Y", "All"]); assert.strictEqual(o.range, "1M"); assert.ok(!o.title); assert.ok(r.root.html("chart").includes("Portfolio performance"));
  let got = null; const mk = r.deps.ChartPanel.mount; r.deps.ChartPanel.mount = (el, opts) => { const h = mk(el, opts); return {update: (p) => { got = p; h.update(p); }, destroy: h.destroy}; };
  const r2 = rig2(null, {Portfolio: {equityHistory: () => Promise.resolve({days: [{day: "2026-10-01", value: 1}, {day: "2026-12-14", value: 2}]})}}); r2.deps.ChartPanel.mount = r.deps.ChartPanel.mount;
  await r2.page.render(r2.root); assert.strictEqual(r.chart.last.points.length, 0);   // one day in the last month: the chart's own empty state
  r.chart.last.onRange("All"); assert.deepStrictEqual(got.map((p) => p.t), ["2026-10-01", "2026-12-14"]); r.chart.last.onRange("1W"); assert.deepStrictEqual(got, []);
  r.page.leave(); r2.page.leave();
});
check("overview page: the chart is made once and updated, and goes when the section stops being ready", async () => {
  const r = rig2(); await r.page.render(r.root); r.root.slots.chart.mount.innerHTML = "x"; r.timers.fns[0].f(); await settle(); assert.strictEqual(r.chart.mounts, 1); assert.strictEqual(r.chart.updates, 1);
  r.deps.Portfolio.equityHistory = () => Promise.reject({status: 500, message: "x"}); r.timers.fns[0].f(); await settle();
  assert.strictEqual(r.chart.destroys, 1); assert.ok(r.root.html("chart").includes('data-state="error"')); r.page.leave(); assert.strictEqual(r.chart.destroys, 1);
});

// ---- the Portfolio model ---------------------------------------------------------------------------------------------------------
const pfLive = () => asResults(fx("portfolio-live"));
const pfSaved = () => asResults(fx("portfolio-saved"));
const pfErr = () => asResults(fx("portfolio-error"));
const pfm = (raw) => PortfolioModel.holdings(raw, NOW);
const pstop = (m) => Object.fromEntries(m.rows.map((r) => [r.symbol, r.stop.text]));

check("portfolio model: live read", () => {
  const m = pfm(pfLive());
  assert.strictEqual(m.state, "ready"); assert.strictEqual(m.kind, "ok"); assert.strictEqual(m.freshness.state, "fresh");
  assert.deepStrictEqual(m.stats.map((s) => s.label), ["Value of holdings", "Invested", "Profit or loss", "Cash"]);
  assert.deepStrictEqual(m.stats.map((s) => s.value), ["₹30,800", "₹35,000", "▲ +₹800", "₹50,000"]);   // the engine's own value, invested, pl and cash
  assert.strictEqual(m.stats[2].sub, "▲ +2.67% on holdings with a price"); assert.strictEqual(m.stats[2].tone, "profit"); assert.strictEqual(m.stats[3].sub, "As of 10:25 IST");
  assert.strictEqual(m.rows.length, 5); assert.strictEqual(m.unpricedLine, "1 holding has no price right now.");
  assert.strictEqual(m.stats[0].sub, "1 without a price");
  const np = m.rows.find((r) => r.symbol === "SAMPLE-C"); assert.strictEqual(np.price, "Not available"); assert.strictEqual(np.value, "Not available"); assert.strictEqual(np.plValue, null);
  assert.strictEqual(np.pl.text, "Not available"); assert.strictEqual(np.plPct, "Not available"); assert.strictEqual(np.buy, "₹500"); assert.strictEqual(np.shares, "10");
  assert.deepStrictEqual([...new Set(m.rows.map((r) => r.stop.text))].sort(), ["No stop-loss", "Protected"]);
  assert.deepStrictEqual(pstop(m), {"SAMPLE-A": "Protected", "SAMPLE-B": "No stop-loss", "SAMPLE-C": "Protected", "SAMPLE-D": "No stop-loss", "SAMPLE-E": "Protected"});
  assert.deepStrictEqual(m.rows.map((r) => [r.symbol, r.stop.tone]), [["SAMPLE-A", "profit"], ["SAMPLE-B", "warning"], ["SAMPLE-D", "warning"], ["SAMPLE-C", "profit"], ["SAMPLE-E", "profit"]]);
  const a = m.rows.find((r) => r.symbol === "SAMPLE-A");
  assert.deepStrictEqual([a.symbol, a.name, a.shares, a.buy, a.price, a.value, a.pl.text, a.pl.tone, a.plPct], ["SAMPLE-A", "Sample Company A", "100", "₹100", "₹110", "₹11,000", "▲ +₹1,000", "profit", "▲ +10.00%"]);
  assert.strictEqual(m.rows.find((r) => r.symbol === "SAMPLE-B").pl.text, "▼ −₹1,200"); assert.strictEqual(m.rows.find((r) => r.symbol === "SAMPLE-B").plPct, "▼ −12.00%");
  assert.ok(m.rows.every((r) => /^[▲▼]/.test(r.pl.text) || r.pl.text === "Not available" || r.pl.tone === "flat"));
  assert.strictEqual(m.rows.find((r) => r.symbol === "SAMPLE-E").pl.tone, "flat");
  assert.deepStrictEqual(m.stopSummary, {known: true, protected: 3, none: 2, unknown: 0, line: "3 protected · 2 without a stop-loss"});
  assert.strictEqual(m.canRefreshFromGroww, true); assert.strictEqual(m.refreshReason, null); assert.strictEqual(m.cooldown, null);
  assert.ok(/^Read from Groww at 10:29 IST\./.test(m.line), m.line);
  assert.ok(!/Today/.test(JSON.stringify(m)));
});
check("portfolio model: the off-hours saved copy is stale, says how old, reads no stop, and cash only when the engine's feed supplied it", () => {
  const m = pfm(pfSaved());
  assert.strictEqual(m.freshness.state, "stale"); assert.ok(/3 trading days/.test(m.freshness.why), m.freshness.why); assert.ok(/3 trading days old, not a live read/.test(m.line), m.line);
  assert.ok(/market closed/.test(m.line)); assert.strictEqual(m.stats[3].value, "Not available"); assert.strictEqual(m.stats[3].sub, "Not supplied");
  assert.ok(m.rows.every((r) => r.stop.text === "Not known" && r.stop.tone === "none"));
  assert.deepStrictEqual(m.stopSummary, {known: false, protected: null, none: null, unknown: null, line: "Stop-loss status is not known for saved figures."});
  assert.ok(!/0 protected|protected · /.test(JSON.stringify(m.stopSummary)));
  assert.strictEqual(m.cooldown, null); assert.strictEqual(m.canRefreshFromGroww, true);   // no cool-down: the owner may ask Groww outside its window
  assert.strictEqual(m.stats[0].freshness.state, "stale"); assert.ok(!m.stats[0].freshness.why);
  const feed = pfSaved(); feed.holdings.data.cash = 1234; feed.holdings.data.cash_as_of = "2026-12-15T09:00:00+05:30";   // the engine adds the feed's cash to a saved answer too
  assert.deepStrictEqual([pfm(feed).stats[3].value, pfm(feed).stats[3].sub], ["₹1,234", "As of 09:00 IST"]);
});
check("portfolio model: a saved copy served because Groww refused the token carries the cool-down and cannot refresh", () => {
  const m = pfm(asResults(fx("portfolio-cooldown")));
  assert.strictEqual(m.freshness.state, "stale"); assert.ok(/Groww refused a new login token/.test(m.line));
  assert.strictEqual(m.canRefreshFromGroww, false); assert.strictEqual(m.refreshReason, "Groww asked us to wait until 12:30 IST.");
  assert.deepStrictEqual(m.cooldown, {until: "2026-12-15T12:30:00+05:30", text: "Groww asked us to wait until 12:30 IST."});
  assert.ok(m.rows.every((r) => r.stop.text === "Not known"));
});
check("portfolio model: Groww error is one plain reason with no rows and no figures", () => {
  const m = pfm(pfErr());
  assert.strictEqual(m.state, "error"); assert.strictEqual(m.kind, "groww"); assert.strictEqual(m.rows.length, 0); assert.ok(m.message.includes("Groww refused a new login token"), m.message);
  assert.ok(m.cooldown && m.canRefreshFromGroww === false); assert.strictEqual(m.freshness.state, "unavailable");
  assert.ok(m.stats.every((s) => s.value === "Not available")); assert.ok(!JSON.stringify(m).includes("₹0")); assert.strictEqual(m.unpricedLine, null);
  assert.deepStrictEqual(PortfolioModel.plBars(m.rows).rows, []);
});
check("portfolio model: not linked, no holdings, and a failed route", () => {
  const u = pfLive(); u.holdings = {ok: true, data: {linked: false}};
  let m = pfm(u); assert.strictEqual(m.state, "empty"); assert.strictEqual(m.kind, "unlinked"); assert.ok(/not linked/.test(m.message)); assert.strictEqual(m.rows.length, 0);
  assert.ok(m.stats.every((s) => s.value === "Not available")); assert.strictEqual(m.canRefreshFromGroww, false); assert.strictEqual(m.refreshReason, "Groww is not linked.");
  const e = pfLive(); e.holdings.data.holdings = []; e.holdings.data.unpriced = []; e.holdings.data.value = 0; e.holdings.data.invested = 0; e.holdings.data.pl = 0;
  m = pfm(e); assert.strictEqual(m.state, "empty"); assert.strictEqual(m.kind, "none"); assert.strictEqual(m.message, "No holdings"); assert.ok(!JSON.stringify(m).includes("₹0")); assert.strictEqual(m.unpricedLine, null);
  const f = pfLive(); f.holdings = {ok: false, status: 500, message: "x"};
  m = pfm(f); assert.strictEqual(m.state, "error"); assert.strictEqual(m.kind, "load"); assert.strictEqual(m.message, "Could not load this. Try again."); assert.strictEqual(m.rows.length, 0);
  assert.strictEqual(m.canRefreshFromGroww, false); assert.ok(m.refreshReason);
  for (const bad of [undefined, null, {}, {ok: true}, {ok: true, data: null}, {ok: true, data: []}, {ok: true, data: {linked: true}}]) { const r = pfLive(); r.holdings = bad; assert.strictEqual(pfm(r).state, "error", JSON.stringify(bad)); }
  assert.strictEqual(PortfolioModel.holdings(null, NOW).state, "error");
});
check("portfolio model: a halted engine, a practice page or an unreadable page cannot refresh from Groww", () => {
  const h = pfLive(); h.state.data.halt = {at: "x", by: "y"}; let m = pfm(h); assert.strictEqual(m.canRefreshFromGroww, false); assert.strictEqual(m.refreshReason, "Trading is stopped.");
  const d = pfLive(); d.state.data.page = "demo"; m = pfm(d); assert.strictEqual(m.canRefreshFromGroww, false); assert.strictEqual(m.refreshReason, "Only on the Live page.");
  for (const page of [undefined, null, "Live", "", 5]) { const r = pfLive(); r.state.data.page = page; assert.strictEqual(pfm(r).canRefreshFromGroww, false, String(page)); }
  const x = pfLive(); x.state = {ok: false, status: 500, message: "x"}; m = pfm(x); assert.strictEqual(m.canRefreshFromGroww, false); assert.ok(m.refreshReason); assert.strictEqual(m.state, "ready");   // the table still draws
  assert.ok(m.rows.every((r) => r.stop.text === "Not known")); assert.strictEqual(m.stopSummary.known, false);
  const c = pfLive(); c.holdings.data.cooldown_until = "2026-12-15T12:30:00+05:30"; m = pfm(c); assert.strictEqual(m.canRefreshFromGroww, false); assert.strictEqual(m.cooldown.until, "2026-12-15T12:30:00+05:30");
  const past = pfLive(); past.holdings.data.cooldown_until = "2026-12-15T09:00:00+05:30"; assert.strictEqual(pfm(past).canRefreshFromGroww, true); assert.strictEqual(pfm(past).cooldown, null);
  const bl = pfLive(); bl.holdings.data.blocked_until = "2026-12-15T11:00:00+05:30"; m = pfm(bl); assert.strictEqual(m.canRefreshFromGroww, false); assert.strictEqual(m.refreshReason, "Groww asked us to wait until 11:00 IST.");
  const junk = pfLive(); junk.holdings.data.cooldown_until = "garbage"; assert.strictEqual(pfm(junk).canRefreshFromGroww, true);
});
check("portfolio model: the stop column is the engine's own protection field, three words, and nothing else", () => {
  const prot = (f) => { const r = pfLive(); f(r.state.data.protection, r); return pstop(pfm(r)); };
  assert.strictEqual(prot((p) => { p.by_symbol["SAMPLE-A"].tone = "warn"; })["SAMPLE-A"], "Not known");   // a GTT the engine itself doubts is not called protected
  assert.strictEqual(prot((p) => { p.by_symbol["SAMPLE-A"].kind = "server"; })["SAMPLE-A"], "No stop-loss");
  assert.strictEqual(prot((p) => { p.by_symbol["SAMPLE-A"] = {kind: "none", tone: "neutral", text: "Not protected (live orders off — stop is advisory)", warning: null}; })["SAMPLE-A"], "No stop-loss");
  for (const odd of [{kind: "weird", tone: "solid"}, {kind: "gtt"}, null, "x", 5, []]) assert.strictEqual(prot((p) => { p.by_symbol["SAMPLE-A"] = odd; })["SAMPLE-A"], "Not known", JSON.stringify(odd));
  assert.strictEqual(prot((p) => { delete p.by_symbol["SAMPLE-D"]; p.default = {kind: "gtt", tone: "solid"}; })["SAMPLE-D"], "Protected");   // a holding with no entry of its own falls back to the engine's default
  assert.strictEqual(prot((p) => { p.default = null; })["SAMPLE-D"], "Not known");
  const lower = pfLive(); lower.holdings.data.holdings[0].symbol = "sample-a"; assert.strictEqual(pstop(pfm(lower))["sample-a"], "Protected");   // the map is keyed in capitals
  for (const none of [null, undefined, "x", [], 5]) { const r = pfLive(); r.state.data.protection = none; const m = pfm(r); assert.ok(m.rows.every((x) => x.stop.text === "Not known"), String(none)); assert.strictEqual(m.stopSummary.known, false); assert.ok(!/0 protected/.test(m.stopSummary.line)); }
  const d = pfLive(); d.state.data.page = "demo"; assert.ok(pfm(d).rows.every((x) => x.stop.text === "Not known"));
  const partial = pfLive(); partial.state.data.protection.by_symbol["SAMPLE-A"].tone = "warn"; assert.strictEqual(pfm(partial).stopSummary.line, "2 protected · 2 without a stop-loss · 1 not known");
  const allNo = pfLive(); allNo.state.data.protection = {live_orders: true, default: {kind: "none", tone: "bad", text: "No stop set: nothing sells this holding", warning: null}, by_symbol: {}};
  const mn = pfm(allNo); assert.strictEqual(mn.stopSummary.line, "0 protected · 5 without a stop-loss"); assert.strictEqual(mn.stopSummary.known, true);   // 0 is said only when the engine did report
  const why = pfm(pfLive()).rows[0].stop.why; assert.ok(/GTT at Groww/.test(why), why);
});
check("portfolio model: the stop-losses setting is read-only and says where to change it", () => {
  const line = (f) => { const r = pfLive(); f(r.state.data); return pfm(r).stopSetting; };
  const on = line(() => {}); assert.strictEqual(on.on, true); assert.ok(on.line.endsWith("Change this on the Settings page."), on.line); assert.ok(/are on/.test(on.line));
  const idle = line((s) => { s.connections.groww_gtt_active = false; }); assert.strictEqual(idle.on, true); assert.ok(/switched on but not active/.test(idle.line)); assert.ok(idle.line.endsWith("Change this on the Settings page."));
  const off = line((s) => { s.settings.groww_gtt_stops = false; }); assert.strictEqual(off.on, false); assert.ok(/are off/.test(off.line));
  for (const bad of [undefined, null, "true", 1]) { const x = line((s) => { s.settings.groww_gtt_stops = bad; }); assert.strictEqual(x.on, null, String(bad)); assert.ok(/could not be read/.test(x.line)); assert.ok(x.line.endsWith("Change this on the Settings page.")); }
  const miss = pfLive(); miss.state = {ok: false, status: 500, message: "x"}; assert.strictEqual(pfm(miss).stopSetting.on, null); assert.ok(pfm(miss).stopSetting.line.endsWith("Change this on the Settings page."));
});
check("portfolio model: the stop-losses card never says a stop is kept when holdings are not linked or could not be read", () => {
  const SW = "Change this on the Settings page.";
  const kept = /is kept for each live holding/;
  const nl = pfLive(); nl.holdings.data = {linked: false}; const a = pfm(nl).stopSetting;
  assert.strictEqual(a.on, true); assert.strictEqual(a.line, "Stop-losses at Groww are switched on, but Groww is not linked, so none can be kept there. " + SW); assert.ok(!kept.test(a.line));
  const er = pfErr(); er.state = pfLive().state; const b = pfm(er).stopSetting;
  assert.strictEqual(b.line, "Stop-losses at Groww are switched on; whether they are in place could not be checked. " + SW); assert.ok(!kept.test(b.line));
  const ld = pfLive(); ld.holdings = {ok: false, status: 500, message: "x"}; assert.strictEqual(pfm(ld).stopSetting.line, b.line);
  const odd = pfLive(); odd.holdings.data = {linked: true}; assert.strictEqual(pfm(odd).stopSetting.line, b.line);
  for (const mk of [() => { const r = pfLive(); r.holdings.data = {linked: false}; return r; }, () => { const r = pfErr(); r.state = pfLive().state; return r; }, () => { const r = pfLive(); r.holdings = {ok: false, status: 500, message: "x"}; return r; }]) {
    const r = mk(); r.state.data.settings.groww_gtt_stops = false; assert.strictEqual(pfm(r).stopSetting.line, "Stop-losses at Groww are off. " + SW);   // off keeps today's wording
    const m = mk(); m.state.data.connections.groww_gtt_active = false; assert.ok(!kept.test(pfm(m).stopSetting.line) && !/switched on but not active/.test(pfm(m).stopSetting.line));
    const u = mk(); u.state = {ok: false, status: 500, message: "x"}; assert.ok(/could not be read/.test(pfm(u).stopSetting.line));
  }
  assert.ok(kept.test(pfm(pfLive()).stopSetting.line) && kept.test(pfm(pfSaved()).stopSetting.line));   // a real read, or a saved copy, still says it
});
check("portfolio model: a holding with a missing or odd field shows Not available in that cell and is never dropped", () => {
  const r = pfLive(); const row = r.holdings.data.holdings[0];
  row.price = null; row.value = null; row.pl = null; row.pl_pct = null; row.avg_price = "100"; row.qty = NaN; row.name = null;
  const m = pfm(r); const a = m.rows.find((x) => x.symbol === "SAMPLE-A");
  assert.deepStrictEqual([a.price, a.value, a.pl.text, a.plPct, a.buy, a.shares, a.name], Array(7).fill("Not available")); assert.strictEqual(m.rows.length, 5);
  assert.deepStrictEqual([a.priceNum, a.valueNum, a.plValue, a.buyNum, a.sharesNum], [null, null, null, null, null]);
  for (const bad of ["12", NaN, Infinity, {}, [], true]) { const x = pfLive(); x.holdings.data.holdings[1].value = bad; x.holdings.data.holdings[1].pl = bad; assert.strictEqual(pfm(x).rows.find((q) => q.symbol === "SAMPLE-B").value, "Not available", String(bad)); }
  const j = JSON.stringify(m); assert.ok(!/NaN|undefined|\bnull\b/.test(j.replace(/"[a-zA-Z]*":null/g, "")), j.slice(0, 400));
  const odd = pfLive(); odd.holdings.data.holdings.push(null, 5, "x", [], {symbol: 7}); assert.strictEqual(pfm(odd).rows.length, 6);   // junk entries are skipped, the one object with no usable symbol stays as a row
  assert.strictEqual(pfm(odd).rows[5].symbol, "Not available");
});
check("portfolio model: every money figure is the engine's field, nothing is added up, multiplied or divided here", () => {
  const r = pfLive(); r.holdings.data.value = 99999; r.holdings.data.invested = 12345; r.holdings.data.pl = -777; r.holdings.data.pl_pct = -0.5; r.holdings.data.cash = 1;
  const m = pfm(r); assert.deepStrictEqual(m.stats.map((s) => s.value), ["₹99,999", "₹12,345", "▼ −₹777", "₹1"]); assert.strictEqual(m.stats[2].sub, "▼ −50.00% on holdings with a price");
  const q = pfLive(); const a = q.holdings.data.holdings[0]; a.qty = 1; a.price = 7; a.avg_price = 3; a.value = 11000; a.pl = 1000; a.pl_pct = 0.1;   // the row's own value, not qty times price
  const x = pfm(q).rows.find((y) => y.symbol === "SAMPLE-A"); assert.deepStrictEqual([x.value, x.pl.text, x.plPct, x.price, x.buy], ["₹11,000", "▲ +₹1,000", "▲ +10.00%", "₹7", "₹3"]);
  const src = require("fs").readFileSync(path.join(dir, "pages", "portfolio-model.js"), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n").replace(/"[^"\n]*"/g, '""');
  for (const bad of [/\.reduce\s*\(/, /\bMath\.(round|floor|ceil|abs|min|max|pow|sqrt)\b[^;]*\b(value|pl|invested|price|avg_price|qty|cash)\b/, /\.(value|pl|invested|price|avg_price|qty|cash)\s*[-+*\/]\s*[\w.]*\.?(value|pl|invested|price|avg_price|qty|cash)\b/, /\b(value|pl|invested|price|avg_price|qty|cash|plValue)\s*\*\s*\d/])
    assert.ok(!bad.test(src), String(bad));
});
check("portfolio model: nothing priced means the value is Not available, never rupees zero, and the line says how many", () => {
  const r = pfLive(); r.holdings.data.holdings.forEach((h) => { h.price = null; h.value = null; h.pl = null; h.pl_pct = null; }); r.holdings.data.value = 0; r.holdings.data.pl = 0; r.holdings.data.pl_pct = null; r.holdings.data.unpriced = r.holdings.data.holdings.map((h) => h.symbol);
  const m = pfm(r); assert.strictEqual(m.state, "ready"); assert.strictEqual(m.stats[0].value, "Not available"); assert.strictEqual(m.stats[2].value, "Not available"); assert.strictEqual(m.stats[2].sub, "");
  assert.strictEqual(m.unpricedLine, "5 holdings have no price right now."); assert.ok(!JSON.stringify(m.stats[0]).includes("₹0")); assert.ok(!JSON.stringify(m.stats[2]).includes("₹0"));
  assert.strictEqual(m.stats[1].value, "₹35,000");   // the engine's invested still counts every holding
  const one = pfm(pfLive()); assert.strictEqual(one.unpricedLine, "1 holding has no price right now.");
  const none = pfLive(); none.holdings.data.unpriced = []; none.holdings.data.holdings.forEach((h) => { if (h.value === null) h.price = 1; h.value = h.value === null ? 5 : h.value; });
  assert.strictEqual(pfm(none).unpricedLine, null);
  const rows = pfLive(); rows.holdings.data.unpriced = []; assert.strictEqual(pfm(rows).unpricedLine, "1 holding has no price right now.");   // a row without a value counts even if the list is empty
});
check("portfolio model: profit or loss by holding is diverging, the largest loss first, unpriced last as Not available", () => {
  const m = pfm(pfLive()), b = PortfolioModel.plBars(m.rows);
  assert.strictEqual(b.diverging, true); assert.deepStrictEqual(b.rows.map((x) => x.label), ["SAMPLE-B", "SAMPLE-E", "SAMPLE-A", "SAMPLE-D", "SAMPLE-C"]);
  assert.deepStrictEqual(b.rows.map((x) => x.value), [-1200, 0, 1000, 1000, null]); assert.deepStrictEqual(b.rows.map((x) => x.text), ["▼ −₹1,200", "₹0", "▲ +₹1,000", "▲ +₹1,000", "Not available"]);
  assert.ok(b.caption && b.empty); assert.deepStrictEqual(PortfolioModel.plBars(null).rows, []);
  const rows = m.rows.slice(); PortfolioModel.plBars(rows); assert.deepStrictEqual(rows.map((r) => r.symbol), m.rows.map((r) => r.symbol));
});
check("portfolio model: the value chart takes the engine's saved days, and an invested tab only when the engine saved invested", () => {
  const c = PortfolioModel.chart(pfLive().equity, NOW);
  assert.strictEqual(c.state, "ready"); assert.deepStrictEqual(c.tabs.map((t) => t.id), ["value", "invested"]); assert.deepStrictEqual(c.tabs.map((t) => t.label), ["Value", "Invested vs value"]);
  assert.deepStrictEqual(c.points.slice(0, 2), [{t: "2026-11-20", v: 24000}, {t: "2026-11-27", v: 24500}]); assert.strictEqual(c.points.length, 7);
  assert.deepStrictEqual(c.invested.slice(0, 1), [{t: "2026-11-20", v: 25000}]); assert.ok(/every holding/.test(c.investedNote) && /with a price/.test(c.investedNote));
  const none = pfLive().equity; none.data.days.forEach((d) => { d.invested = null; }); const n = PortfolioModel.chart(none, NOW);
  assert.deepStrictEqual(n.tabs.map((t) => t.id), ["value"]); assert.strictEqual(n.invested, null); assert.strictEqual(n.state, "ready");
  const one = pfLive().equity; one.data.days.forEach((d, i) => { if (i > 0) d.invested = null; }); assert.deepStrictEqual(PortfolioModel.chart(one, NOW).tabs.map((t) => t.id), ["value"]);   // one day is not a line
  const e = PortfolioModel.chart({ok: true, data: {days: []}}, NOW); assert.strictEqual(e.state, "empty"); assert.strictEqual(e.message, "No value history yet"); assert.deepStrictEqual(e.points, []);
  const nl = PortfolioModel.chart({ok: true, data: {days: []}}, NOW, "unlinked"); assert.strictEqual(nl.state, "empty"); assert.strictEqual(nl.message, "Groww is not linked");   // the reason, not "no history yet"
  for (const k of ["ok", "none", "groww", "load", undefined]) assert.strictEqual(PortfolioModel.chart({ok: true, data: {days: []}}, NOW, k).message, "No value history yet", String(k));
  assert.strictEqual(PortfolioModel.chart(pfLive().equity, NOW, "unlinked").state, "ready");   // saved days are still drawn
  for (const bad of [{ok: false, status: 500, message: "x"}, undefined, null, {ok: true, data: {}}, {ok: true, data: {days: "x"}}]) { const x = PortfolioModel.chart(bad, NOW); assert.strictEqual(x.state, "error", JSON.stringify(bad)); assert.strictEqual(x.message, "Could not load this. Try again."); }
  const odd = pfLive().equity; odd.data.days.push({day: "2026-12-15", value: "9", invested: 5}, {day: 5, value: 1}, null, {day: "2026-12-16", value: NaN}); assert.strictEqual(PortfolioModel.chart(odd, NOW).points.length, 7);
  assert.ok(!/NaN|undefined/.test(JSON.stringify(c)));
});
check("portfolio model: the range pick is the shared one, and building changes nothing it was given", () => {
  assert.strictEqual(PortfolioModel.pick, RangePick.pick); assert.strictEqual(PortfolioModel.RANGES, RangePick.RANGES);
  const raw = pfLive(), before = JSON.stringify(raw); pfm(raw); PortfolioModel.chart(raw.equity, NOW); PortfolioModel.plBars(pfm(raw).rows); assert.strictEqual(JSON.stringify(raw), before);
  const sv = pfSaved(), b2 = JSON.stringify(sv); pfm(sv); assert.strictEqual(JSON.stringify(sv), b2);
});
check("portfolio model: a saved copy is fresh only by the Overview's rule (the one shared function), and a copy saved later than now never is", () => {
  const mk = (o) => { const r = pfSaved(); Object.assign(r.holdings.data, o); return pfm(r).freshness; };
  assert.strictEqual(mk({age_trading_days: 0, market_closed: true, saved_at: "2026-12-14T15:45:00+05:30"}).state, "fresh");
  assert.strictEqual(mk({age_trading_days: 0, market_closed: true, saved_at: "2026-12-14T15:29:00+05:30"}).state, "stale");   // before the engine's last close
  assert.strictEqual(mk({age_trading_days: 0, market_closed: false, saved_at: "2026-12-15T09:00:00+05:30"}).state, "stale");
  assert.strictEqual(mk({age_trading_days: 0, market_closed: true, saved_at: "2026-12-15T11:00:00+05:30"}).state, "stale");   // later than now
  const nofr = pfSaved(); Object.assign(nofr.holdings.data, {age_trading_days: 0, market_closed: true, saved_at: "2026-12-14T15:45:00+05:30"}); nofr.freshness = {ok: false, status: 500, message: "x"}; assert.strictEqual(pfm(nofr).freshness.state, "stale");
  const live = pfLive(); live.holdings.data.at = "garbage"; assert.strictEqual(pfm(live).freshness.state, "unverified");
});
check("portfolio model: nothing prints NaN, undefined or null, and engine text is passed on as plain text", () => {
  for (const raw of [pfLive(), pfSaved(), pfErr()]) { const m = pfm(raw); everyString(m, (t) => assert.ok(!/NaN|undefined|^null$/.test(t), t)); }
  const evil = pfLive(); evil.holdings.data.holdings[0].name = "<img src=x onerror=alert(1)>"; evil.holdings.data.holdings[0].symbol = "<b>"; assert.strictEqual(pfm(evil).rows.find((r) => r.symbol === "<b>").name, "<img src=x onerror=alert(1)>");
});

// ---- the Portfolio page, driven with a fake element, fake services, fake timers --------------------------------------------------
const PF_SLOTS = ["pf-line", "pf-tiles", "pf-realised", "pf-chart", "pf-stops", "pf-actions", "pf-holdings", "pf-pl", "pf-allocation", "pf-news", "pf-returns", "pf-dividends", "pf-realised-card", "pf-import"];
function pfRoot() {
  const root = {listeners: {}, adds: 0, removes: 0, slots: {}, writes: {}, focused: [], sparkSets: []};
  root.addEventListener = (t, f) => { root.adds++; (root.listeners[t] = root.listeners[t] || []).push(f); };
  root.removeEventListener = (t, f) => { root.removes++; root.listeners[t] = (root.listeners[t] || []).filter((x) => x !== f); };
  root.fire = (t, target) => (root.listeners[t] || []).slice().forEach((f) => f({type: t, target}));
  let html = "";
  Object.defineProperty(root, "innerHTML", {get: () => html, set: (v) => { html = String(v); PF_SLOTS.forEach((n) => { root.slots[n] = mkSlot(n); }); }});
  function mkSlot(n) {
    let h = ""; const slot = {mount: {innerHTML: ""}};
    root.writes[n] = 0;
    Object.defineProperty(slot, "innerHTML", {get: () => h, set: (v) => { h = String(v); root.writes[n]++; }});
    slot.querySelector = (sel) => {
      if (/data-chart-mount/.test(sel)) return /data-chart-mount/.test(h) ? slot.mount : null;
      if (sel === "h2") return /<h2[^>]*tabindex="-1"/.test(h) ? {focus: () => { root.focused.push(n); }} : null;
      const sp = /data-spark="(\d+)"/.exec(sel); if (sp) return new RegExp('data-spark="' + sp[1] + '"').test(h) ? {set innerHTML(v) { root.sparkSets.push([+sp[1], v]); }} : null;
      return null;
    };
    return slot;
  }
  root.querySelector = (sel) => { const m = /\[data-slot="([a-z-]+)"\]/.exec(sel); return m ? root.slots[m[1]] || null : null; };
  root.html = (n) => root.slots[n].innerHTML.replace(/<wbr>/g, "");   // optional break points in figures are tested on the Metric itself
  const btn = (attr, val) => ({closest: (sel) => (sel.indexOf(attr) >= 0 ? {getAttribute: (a) => (a === attr ? val : null)} : null)});
  root.clickRetry = (id) => root.fire("click", btn("data-retry", id));
  root.clickAction = (name) => root.fire("click", btn("data-action", name));
  root.clickSort = (key) => root.fire("click", btn("data-sort-key", key));
  root.clickTab = (id) => root.fire("click", btn("data-tab", id));
  root.clickBasis = (b) => root.fire("click", btn("data-basis", b));
  root.chooseFile = (file) => { const input = {files: file ? [file] : [], value: "C:\\fakepath\\" + (file ? file.name : ""), getAttribute: (a) => (a === "data-import-file" ? "" : null), closest: () => null}; root.fire("change", input); return input; };
  return root;
}
function pfRig(fixtureName, over) {
  const fxd = fx(fixtureName || "portfolio-live"), calls = [], gates = {}, counts = {};
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const route = (key, name, extra) => (arg) => {
    calls.push(extra ? [name, arg] : [name]); counts[name] = (counts[name] || 0) + 1;
    const run = () => { const v = fxd[key]; return v && v.__error ? Promise.reject({status: v.__error.status, message: v.__error.message}) : Promise.resolve(clone(v)); };
    return gates[name] ? gates[name].p.then(run) : run();
  };
  const cand = {inflight: 0, max: 0, asked: [], gate: null};
  const fxa = fx("portfolio-analysis"), fxr = fx("portfolio-reports"), pick = (o) => (over && over.answers && over.answers[o.k]) || o.d;
  const answer = (src, name, key) => (arg) => {
    calls.push([name]); counts[name] = (counts[name] || 0) + 1;
    const run = () => { const p = pick({k: name, d: key}), v = typeof p === "string" ? src[p] : p; return v && v.__error ? Promise.reject({status: v.__error.status, message: v.__error.message}) : Promise.resolve(clone(v)); };
    return gates[name] ? gates[name].p.then(run) : run();
  };
  const imports = [];
  const Portfolio = {holdings: route("holdings", "holdings", true), equityHistory: route("equity", "equity"),
    analysis: answer(fxa, "analysis", "analysis"), news: answer(fxa, "news", "news"), reports: answer(fxr, "reports", "reports"),
    importReport: (name, b64) => { imports.push([name, b64]); counts.importReport = (counts.importReport || 0) + 1; return gates.importReport ? gates.importReport.p : Promise.resolve(clone(fxr.import_pnl)); },
    candles: (sym) => { cand.asked.push(sym); cand.inflight++; cand.max = Math.max(cand.max, cand.inflight);
      const fin = (f) => (v) => { cand.inflight--; return f(v); };
      const run = () => (fxd.candles && fxd.candles[sym] ? Promise.resolve(clone(fxd.candles[sym])) : Promise.reject({status: 500, message: "x"}));
      return (cand.gate ? cand.gate.p.then(run) : run()).then(fin((v) => v), (e) => { cand.inflight--; throw e; }); },
    refreshFromGroww: () => { calls.push(["groww"]); counts.groww = (counts.groww || 0) + 1; return gates.groww ? gates.groww.p : Promise.resolve(clone(fxd.holdings)); }};
  const Market = {state: route("state", "state"), freshness: route("freshness", "freshness")};
  Object.assign(Market, over && over.Market); Object.assign(Portfolio, over && over.Portfolio);
  const win = fakeTarget(), chart = {mounts: 0, updates: [], destroys: 0, last: null}, toasts = [];
  const deps = {Market, Portfolio, Loader, Model: PortfolioModel, win, now: () => NOW,
    ChartPanel: {mount: (el, o) => { chart.mounts++; chart.last = o; return {update: (p, c) => { chart.updates.push([p, c]); }, destroy: () => { chart.destroys++; }}; }},
    Toast: {show: (t, tone) => { toasts.push([t, tone]); }}};
  return {deps, calls, gates, counts, win, chart, toasts, cand, imports, root: pfRoot(), page: PortfolioPage.create(deps)};
}
const symOrder = (html) => [...html.matchAll(/class="pf-sym">([^<]*)</g)].map((m) => m[1]);

check("portfolio page: the second half lives in portfolio-reports.js, and the byte-to-text helper is called binaryString", () => {
  const R = require(path.join(dir, "pages", "portfolio-reports.js")); assert.strictEqual(typeof R.create, "function");
  const read = (f) => require("fs").readFileSync(path.join(dir, "pages", f), "utf8");
  assert.ok(/function binaryString/.test(read("portfolio-reports.js")) && !/base64Of/.test(read("portfolio.js") + read("portfolio-reports.js")));
  assert.ok(!/function (allocationBody|newsBody|returnsBody|dividendsBody|realisedBody|importBody)/.test(read("portfolio.js")) && /function (allocationBody|newsBody|returnsBody|dividendsBody|realisedBody|importBody)/.test(read("portfolio-reports.js")));
  assert.ok(/pages\/portfolio-reports\.js[\s\S]*pages\/portfolio\.js/.test(read("../index.html")), "the shell loads portfolio-reports.js before portfolio.js");
});
check("portfolio page: first paint is loading, then every section settles with the holdings table, chart, stops card and refresh card", async () => {
  const r = pfRig(); const done = r.page.render(r.root);
  for (const id of ["pf-holdings", "pf-pl", "pf-chart", "pf-stops"]) assert.ok(r.root.html(id).includes('data-state="loading"'), id);
  await done; await settle();
  for (const id of ["pf-holdings", "pf-pl", "pf-chart", "pf-stops", "pf-actions"]) assert.ok(r.root.html(id).includes('data-state="ready"') && r.root.html(id).includes('data-section="' + id + '"'), id);
  assert.ok(r.root.innerHTML.includes('data-slot="pf-realised"') && /Realised profit/.test(r.root.html("pf-realised")));   // Task 5's tile slot
  const t = r.root.html("pf-holdings");
  assert.deepStrictEqual([...t.matchAll(/<th scope="col"[^>]*>(?:<button[^>]*>)?([^<]*)/g)].map((m) => m[1].trim()), ["Symbol", "Name", "Stop at Groww", "30 days", "Shares", "Buy price", "Price", "Value", "Profit or loss"]);
  assert.deepStrictEqual(symOrder(t), ["SAMPLE-A", "SAMPLE-B", "SAMPLE-D", "SAMPLE-E", "SAMPLE-C"]);   // value, largest first; the unpriced one last
  assert.ok(t.includes('aria-sort="descending"') && /1 holding has no price right now/.test(r.root.html("pf-line")) && /Fresh/.test(r.root.html("pf-line")));
  assert.ok(/Value of holdings/.test(r.root.html("pf-tiles")) && /₹30,800/.test(r.root.html("pf-tiles")) && /Cash/.test(r.root.html("pf-tiles")));
  assert.ok(r.root.html("pf-pl").includes("bar-list") && r.root.html("pf-pl").includes('data-diverging="true"'));
  assert.ok(/Protected/.test(t) && /No stop-loss/.test(t)); assert.ok(!/Today/.test(t) && !/Share of portfolio/.test(t));
  assert.strictEqual(r.chart.mounts, 1); assert.deepStrictEqual(r.chart.last.ranges, ["1W", "1M", "1Y", "All"]); assert.strictEqual(r.chart.last.range, "1M");
  r.page.leave();
});
check("portfolio page: the stop-losses card counts the engine's own field, reads the setting and offers no control to change it", async () => {
  const r = pfRig(); await r.page.render(r.root); await settle(); const h = r.root.html("pf-stops");
  assert.ok(h.includes("3 protected · 2 without a stop-loss") && h.includes("Change this on the Settings page.") && !/<button|<input|<select|<form/.test(h), h);
  r.page.leave();
  const s = pfRig("portfolio-saved"); await s.page.render(s.root); await settle(); const sh = s.root.html("pf-stops");
  assert.ok(!/\d+ protected/.test(sh) && /not known for saved figures/.test(sh)); assert.ok(!/Protected/.test(s.root.html("pf-holdings")) && !/₹0\b/.test(s.root.html("pf-tiles")));
  assert.ok(/Stale/.test(s.root.html("pf-line")) && /3 trading days old, not a live read/.test(s.root.html("pf-line"))); s.page.leave();
});
check("portfolio page: sparklines are asked at most four at a time, each failure reads No chart, and nothing is asked after leaving", async () => {
  const r = pfRig(); r.cand.gate = deferred(); await r.page.render(r.root); await settle();
  assert.strictEqual(r.cand.asked.length, 4); assert.strictEqual(r.cand.max, 4); assert.deepStrictEqual(r.cand.asked, ["SAMPLE-A", "SAMPLE-B", "SAMPLE-D", "SAMPLE-C"]);
  r.cand.gate.res(); await settle(); await settle();
  assert.strictEqual(r.cand.asked.length, 5); assert.ok(r.cand.max <= 4);
  const sets = r.root.sparkSets; assert.strictEqual(sets.length, 5);
  const byIdx = Object.fromEntries(sets); const rows = PortfolioModel.holdings(asResults(fx("portfolio-live")), NOW).rows;
  const idx = (sym) => rows.findIndex((x) => x.symbol === sym);
  assert.ok(byIdx[idx("SAMPLE-A")].includes("<svg") && byIdx[idx("SAMPLE-A")].includes("polyline")); assert.ok(byIdx[idx("SAMPLE-C")].includes("No chart"));   // the engine's own "price history unavailable"
  r.root.clickSort("symbol"); assert.strictEqual(r.cand.asked.length, 5);   // sorting asks for nothing again
  assert.ok(r.root.html("pf-holdings").includes("<svg"));   // and the drawn lines stay
  r.page.leave();
  const q = pfRig(); q.cand.gate = deferred(); await q.page.render(q.root); await settle(); const n = q.cand.asked.length; q.page.leave(); q.cand.gate.res(); await settle(); await settle();
  assert.strictEqual(q.cand.asked.length, n); assert.strictEqual(q.root.sparkSets.length, 0);
  const f = pfRig(null, {Portfolio: {candles: () => Promise.reject({status: 429, message: "slow"})}}); await f.page.render(f.root); await settle();
  assert.ok(f.root.sparkSets.length === 5 && f.root.sparkSets.every((x) => x[1].includes("No chart"))); f.page.leave();
});
check("portfolio page: a symbol the service refuses reads No chart and sends no request", async () => {
  const gets = []; const S = PortfolioService.create({get: (p) => (gets.push(p), Promise.resolve({bars: []})), post: () => Promise.reject(new Error("no"))});
  const r = pfRig(null, {Portfolio: {candles: S.candles, holdings: () => { const d = fx("portfolio-live").holdings; d.holdings[0].symbol = "A B"; d.holdings[1].symbol = "../x"; return Promise.resolve(d); }}});
  await r.page.render(r.root); await settle();
  assert.ok(!gets.some((g) => /A%20B|\.\./.test(g)), JSON.stringify(gets)); assert.strictEqual(gets.length, 3);
  assert.ok(r.root.sparkSets.filter((x) => x[1].includes("No chart")).length === 5); r.page.leave();
});
check("portfolio page: numeric columns sort numerically (largest first on the first press), missing values stay last in both directions", async () => {
  const r = pfRig(); await r.page.render(r.root); await settle();
  r.root.clickSort("plValue"); assert.deepStrictEqual(symOrder(r.root.html("pf-holdings")), ["SAMPLE-A", "SAMPLE-D", "SAMPLE-E", "SAMPLE-B", "SAMPLE-C"]);   // 1000, 1000, 0, -1200, missing
  r.root.clickSort("plValue"); assert.deepStrictEqual(symOrder(r.root.html("pf-holdings")), ["SAMPLE-B", "SAMPLE-E", "SAMPLE-A", "SAMPLE-D", "SAMPLE-C"]); assert.ok(r.root.html("pf-holdings").includes('aria-sort="ascending"'));
  r.root.clickSort("priceNum"); assert.strictEqual(symOrder(r.root.html("pf-holdings")).at(-1), "SAMPLE-C"); r.root.clickSort("priceNum"); assert.strictEqual(symOrder(r.root.html("pf-holdings")).at(-1), "SAMPLE-C");
  r.root.clickSort("sharesNum"); assert.deepStrictEqual(symOrder(r.root.html("pf-holdings")).slice(0, 2), ["SAMPLE-A", "SAMPLE-B"]);   // 100, 50 (not "100" < "50" as text)
  r.root.clickSort("symbol"); assert.deepStrictEqual(symOrder(r.root.html("pf-holdings")), ["SAMPLE-A", "SAMPLE-B", "SAMPLE-C", "SAMPLE-D", "SAMPLE-E"]);
  r.root.clickSort("nonsense"); r.root.clickSort(null); assert.ok(r.root.html("pf-holdings").includes("SAMPLE-A")); r.page.leave();
});
check("portfolio page: Refresh asks for a fresh read once, is off while it runs, and Refresh from Groww is never part of it", async () => {
  const r = pfRig(); await r.page.render(r.root); await settle(); r.calls.length = 0; r.gates.holdings = deferred();
  r.root.clickAction("refresh"); r.root.clickAction("refresh"); r.root.clickAction("refresh-groww"); await settle();
  assert.deepStrictEqual(r.calls.filter((c) => c[0] === "holdings"), [["holdings", {refresh: true}]]); assert.strictEqual(r.counts.groww, undefined);
  assert.ok(/data-action="refresh"[^>]*disabled/.test(r.root.html("pf-actions")) && /data-action="refresh-groww"[^>]*disabled/.test(r.root.html("pf-actions")) && /Refreshing/.test(r.root.html("pf-actions")));
  r.gates.holdings.res(); await settle(); await settle();
  assert.ok(!/data-action="refresh"[^>]*disabled/.test(r.root.html("pf-actions"))); assert.ok(r.root.focused.includes("pf-actions")); r.page.leave();
});
check("portfolio page: Refresh from Groww is a button that is off, with its reason, when the engine is halted, cooling down or on a practice page", async () => {
  const cases = [["Trading is stopped.", (d) => { d.state.halt = {at: "x", by: "y"}; }], ["Groww asked us to wait until 12:30 IST.", (d) => { d.holdings.cooldown_until = "2026-12-15T12:30:00+05:30"; }], ["Only on the Live page.", (d) => { d.state.page = "demo"; }]];
  for (const [why, mut] of cases) {
    const r = pfRig(null, {Portfolio: {holdings: () => { const d = fx("portfolio-live"); mut(d); return Promise.resolve(d.holdings); }}, Market: {state: () => { const d = fx("portfolio-live"); mut(d); return Promise.resolve(d.state); }}});
    await r.page.render(r.root); await settle(); const h = r.root.html("pf-actions");
    assert.ok(/<button[^>]*data-action="refresh-groww"[^>]*disabled/.test(h), h); assert.ok(h.includes(why), why + " :: " + h);
    r.root.clickAction("refresh-groww"); await settle(); assert.strictEqual(r.counts.groww, undefined); r.page.leave();
  }
});
check("portfolio page: Refresh from Groww sends one request per press, is off while it runs, and redraws from the answer", async () => {
  const r = pfRig(); await r.page.render(r.root); await settle(); assert.ok(!/data-action="refresh-groww"[^>]*disabled/.test(r.root.html("pf-actions")));
  r.gates.groww = deferred(); r.root.clickAction("refresh-groww"); r.root.clickAction("refresh-groww"); r.root.clickAction("refresh"); await settle();
  assert.strictEqual(r.counts.groww, 1); assert.ok(/data-action="refresh-groww"[^>]*disabled/.test(r.root.html("pf-actions")) && /Reading Groww/.test(r.root.html("pf-actions")));
  const ans = fx("portfolio-live").holdings; ans.value = 77777; ans.at = "2026-12-15T05:00:00+00:00"; r.gates.groww.res(ans); await settle();
  assert.ok(r.root.html("pf-tiles").includes("₹77,777")); assert.ok(!/disabled/.test(r.root.html("pf-actions").replace(/data-action="refresh-groww"/, ""))); assert.strictEqual(r.counts.groww, 1); assert.deepStrictEqual(r.toasts, []);
  assert.ok(r.root.focused.includes("pf-actions")); r.page.leave();
});
check("portfolio page: a refused Refresh from Groww shows the server's own message in a loss toast and the button comes back", async () => {
  for (const [status, message] of [[409, "Groww is cooling down after a refused login; try again after 12:30 IST."], [403, "That works on the Live page only."], [0, "Could not reach the engine."]]) {
    const r = pfRig(); await r.page.render(r.root); await settle(); const before = r.root.html("pf-tiles");
    r.gates.groww = deferred(); r.root.clickAction("refresh-groww"); r.gates.groww.rej({status, message}); await settle();
    assert.deepStrictEqual(r.toasts, [[message, "loss"]]); assert.ok(!/data-action="refresh-groww"[^>]*disabled/.test(r.root.html("pf-actions"))); assert.strictEqual(r.root.html("pf-tiles"), before); assert.strictEqual(r.counts.groww, 1);
    r.root.clickAction("refresh-groww"); assert.strictEqual(r.counts.groww, 2, "pressed again by the owner, not retried by the page"); r.page.leave();
  }
  const odd = pfRig(); await odd.page.render(odd.root); await settle(); odd.gates.groww = deferred(); odd.root.clickAction("refresh-groww"); odd.gates.groww.rej(new Error("secret path /srv/x")); await settle();
  assert.deepStrictEqual(odd.toasts, [["Could not load this.", "loss"]]); odd.page.leave();   // an exception object is not the server's answer: no text of it is shown
});
check("portfolio page: a late answer, including the Groww refresh's, never draws after leaving or over a newer load", async () => {
  const r = pfRig(); await r.page.render(r.root); await settle(); r.gates.groww = deferred(); r.root.clickAction("refresh-groww"); const w = JSON.stringify(r.root.writes); r.page.leave(); r.gates.groww.res(fx("portfolio-live").holdings); await settle();
  assert.strictEqual(JSON.stringify(r.root.writes), w); assert.deepStrictEqual(r.toasts, []);
  const f = pfRig(); await f.page.render(f.root); await settle(); f.gates.groww = deferred(); f.root.clickAction("refresh-groww"); f.page.leave(); f.gates.groww.rej({status: 409, message: "late"}); await settle(); assert.deepStrictEqual(f.toasts, []);
  const g = pfRig(); g.gates.holdings = deferred(); g.gates.chart = undefined; const d = g.page.render(g.root); await settle(); const w2 = JSON.stringify(g.root.writes); g.page.leave(); g.gates.holdings.res(); await d; await settle();
  assert.strictEqual(JSON.stringify(g.root.writes), w2);
  const n = pfRig(); await n.page.render(n.root); await settle(); n.gates.groww = deferred(); n.root.clickAction("refresh-groww"); n.root.clickRetry("pf-holdings"); await settle();   // a newer load drew while the request was out
  const newer = n.root.html("pf-tiles"); const ans = fx("portfolio-live").holdings; ans.value = 1234; n.gates.groww.res(ans); await settle(); assert.strictEqual(n.root.html("pf-tiles"), newer); assert.ok(!/data-action="refresh-groww"[^>]*disabled/.test(n.root.html("pf-actions"))); n.page.leave();
});
check("portfolio page: a failing route marks only its own sections, with a retry that reloads only them", async () => {
  const r = pfRig(null, {Portfolio: {holdings: () => Promise.reject({status: 500, message: "x"})}}); await r.page.render(r.root); await settle();
  for (const id of ["pf-holdings", "pf-pl", "pf-stops"]) assert.ok(r.root.html(id).includes('data-state="error"') && r.root.html(id).includes("Could not load this. Try again.") && r.root.html(id).includes('data-retry="' + id + '"'), id);
  assert.ok(r.root.html("pf-chart").includes('data-state="ready"')); assert.ok(r.root.html("pf-tiles").includes("Not available") && !r.root.html("pf-tiles").includes("₹0"));
  assert.ok(/data-action="refresh-groww"[^>]*disabled/.test(r.root.html("pf-actions")) && /could not be loaded/.test(r.root.html("pf-actions")));
  r.deps.Portfolio.holdings = (o) => { r.calls.push(["holdings", o]); return Promise.resolve(fx("portfolio-live").holdings); }; r.calls.length = 0;
  r.root.clickRetry("pf-holdings"); await settle(); assert.deepStrictEqual(r.calls.map((c) => c[0]).sort(), ["analysis", "freshness", "holdings", "news", "state"]); assert.strictEqual(r.counts.equity, 1);   // the allocation and news follow a new holdings read
  assert.ok(r.root.html("pf-holdings").includes('data-state="ready"') && r.root.focused.includes("pf-holdings")); r.page.leave();
  const c = pfRig(null, {Portfolio: {equityHistory: () => Promise.reject({status: 429, message: "x"})}}); await c.page.render(c.root); await settle();
  assert.ok(c.root.html("pf-chart").includes('data-state="error"') && c.root.html("pf-holdings").includes('data-state="ready"')); c.page.leave();
  const s = pfRig(null, {Market: {state: () => Promise.reject({status: 500, message: "x"})}}); await s.page.render(s.root); await settle();
  assert.ok(s.root.html("pf-holdings").includes('data-state="ready"') && !/Protected/.test(s.root.html("pf-holdings")) && /Not known/.test(s.root.html("pf-holdings"))); s.page.leave();
});
check("portfolio page: Groww not linked, or an error, is one plain reason in every section, with no table and no zero", async () => {
  for (const [name, text] of [["portfolio-error", "Groww refused a new login token"]]) {
    const r = pfRig(name); await r.page.render(r.root); await settle();
    for (const id of ["pf-holdings", "pf-pl"]) assert.ok(r.root.html(id).includes('data-state="empty"') && r.root.html(id).includes(text), id);
    assert.ok(!r.root.html("pf-holdings").includes("<table") && !r.root.html("pf-tiles").includes("₹0") && !/Protected/.test(r.root.html("pf-holdings")));
    assert.ok(/Groww asked us to wait until 12:30 IST\./.test(r.root.html("pf-actions")) && /data-action="refresh-groww"[^>]*disabled/.test(r.root.html("pf-actions")));
    assert.strictEqual(r.cand.asked.length, 0); r.page.leave();
  }
  const u = pfRig(null, {Portfolio: {holdings: () => Promise.resolve({linked: false}), equityHistory: () => Promise.resolve({days: []})}}); await u.page.render(u.root); await settle();
  assert.ok(u.root.html("pf-chart").includes("Groww is not linked") && u.root.html("pf-chart").includes('data-state="empty"') && !u.root.html("pf-chart").includes("No value history yet"));
  const late = pfRig(null, {Portfolio: {equityHistory: () => Promise.resolve({days: []}), holdings: () => later(30, {linked: false})}}); await late.page.render(late.root); await settle();   // the chart answered first
  assert.ok(late.root.html("pf-chart").includes("Groww is not linked") && !late.root.html("pf-chart").includes("No value history yet")); late.page.leave();
  assert.ok(u.root.html("pf-holdings").includes("Groww is not linked") && !u.root.html("pf-holdings").includes("<table") && /Groww is not linked/.test(u.root.html("pf-actions"))); u.page.leave();
  const e = pfRig(null, {Portfolio: {holdings: () => Promise.resolve({...fx("portfolio-live").holdings, holdings: [], unpriced: []})}}); await e.page.render(e.root); await settle();
  assert.ok(e.root.html("pf-holdings").includes("No holdings") && !e.root.html("pf-tiles").includes("₹0")); e.page.leave();
});
check("portfolio page: an unpriced holding shows Not available in its cells, the line counts them, and everything unpriced never reads rupees zero", async () => {
  const r = pfRig(); await r.page.render(r.root); await settle(); const row = r.root.html("pf-holdings").split("<tr>").find((x) => x.includes("SAMPLE-C"));
  assert.strictEqual((row.match(/Not available/g) || []).length >= 4, true, row); assert.ok(!/₹0\b/.test(row)); r.page.leave();
  const all = pfRig(null, {Portfolio: {holdings: () => { const d = fx("portfolio-live").holdings; d.holdings.forEach((h) => { h.price = null; h.value = null; h.pl = null; h.pl_pct = null; }); d.value = 0; d.pl = 0; d.pl_pct = null; d.unpriced = d.holdings.map((h) => h.symbol); return Promise.resolve(d); }}});
  await all.page.render(all.root); await settle(); assert.ok(/5 holdings have no price right now/.test(all.root.html("pf-line"))); assert.ok(!/₹0\b/.test(all.root.html("pf-tiles") + all.root.html("pf-pl"))); assert.ok(/Value of holdings<\/span><\/div><div class="metric-value">Not available/.test(all.root.html("pf-tiles"))); all.page.leave();
});
check("portfolio page: the chart tabs are Value and Invested vs value, the second only with the engine's invested, and a tab only changes what is drawn", async () => {
  const r = pfRig(); await r.page.render(r.root); await settle();
  assert.ok(/data-tab="value"[^>]*aria-pressed="true"/.test(r.root.html("pf-chart")) && /data-tab="invested"[^>]*aria-pressed="false"/.test(r.root.html("pf-chart")) && /Invested vs value/.test(r.root.html("pf-chart")));
  assert.strictEqual(r.chart.last.compare, null); assert.strictEqual(r.chart.last.points.length, 7);   // 1M reaches back to 15 Nov, so all seven saved days
  r.root.clickTab("invested"); await settle(); assert.strictEqual(r.chart.mounts, 2); assert.strictEqual(r.chart.destroys, 1); assert.ok(r.chart.last.compare && r.chart.last.compare.length === r.chart.last.points.length);
  assert.ok(/aria-pressed="true"[^>]*>Invested vs value/.test(r.root.html("pf-chart")) && /every holding/.test(r.root.html("pf-chart")));
  r.chart.last.onRange("1W"); assert.deepStrictEqual(r.chart.updates.at(-1)[0].map((p) => p.t), ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-14"]); assert.strictEqual(r.chart.updates.at(-1)[1].length, 4);
  r.root.clickTab("value"); await settle(); assert.strictEqual(r.chart.last.compare, null); r.root.clickTab("nonsense"); r.root.clickTab(null); r.page.leave();
  const n = pfRig(null, {Portfolio: {equityHistory: () => Promise.resolve({days: fx("portfolio-live").equity.days.map((d) => ({...d, invested: null}))})}}); await n.page.render(n.root); await settle();
  assert.ok(!/data-tab/.test(n.root.html("pf-chart"))); n.page.leave();
  const e = pfRig(null, {Portfolio: {equityHistory: () => Promise.resolve({days: []})}}); await e.page.render(e.root); await settle(); assert.ok(e.root.html("pf-chart").includes("No value history yet") && e.chart.mounts === 0); e.page.leave();
});
check("portfolio page: leaving removes every listener and the chart, and nothing survives 50 renders", async () => {
  const r = pfRig(); await r.page.render(r.root); await settle(); assert.strictEqual(r.root.listeners.click.length, 1); r.page.leave();
  assert.strictEqual(r.root.listeners.click.length, 0); assert.strictEqual(r.root.listeners.scroll.length, 0); assert.strictEqual(r.win.live(), 0); assert.strictEqual(r.chart.destroys, 1); assert.doesNotThrow(() => { r.page.leave(); r.page.leave(); });
  for (let i = 0; i < 50; i++) { r.root = pfRoot(); await r.page.render(r.root); assert.strictEqual(r.root.listeners.click.length, 1); r.page.leave(); assert.strictEqual(r.root.listeners.click.length, 0); }
  assert.strictEqual(r.win.live(), 0); assert.strictEqual(r.win.adds, r.win.removes); assert.strictEqual(r.chart.mounts, r.chart.destroys);
  const a = pfRoot(), b = pfRoot(); await r.page.render(a); await r.page.render(b); assert.strictEqual(a.listeners.click.length, 0); assert.strictEqual(b.listeners.click.length, 1); r.page.leave();
});
check("portfolio page: engine text is escaped, nothing prints NaN, undefined or null, and the page has no settings control", async () => {
  const EVIL = "<img src=x onerror=alert(1)>";
  const r = pfRig(null, {Portfolio: {holdings: () => { const d = fx("portfolio-live").holdings; d.holdings[0].name = EVIL; d.holdings[1].symbol = EVIL; d.reason = EVIL; return Promise.resolve(d); }},
    Market: {state: () => { const d = fx("portfolio-live").state; d.protection.by_symbol["SAMPLE-A"].text = EVIL; return Promise.resolve(d); }}});
  await r.page.render(r.root); await settle();
  for (const k of PF_SLOTS.filter((x) => x !== "pf-realised")) { assert.ok(!r.root.html(k).includes("<img"), k); assert.ok(!/NaN|undefined|\bnull\b/.test(r.root.html(k)), k); }
  assert.ok(r.root.html("pf-holdings").includes("&lt;img")); r.page.leave();
  const src = require("fs").readFileSync(path.join(dir, "pages", "portfolio.js"), "utf8") + require("fs").readFileSync(path.join(dir, "pages", "portfolio-reports.js"), "utf8"); assert.ok(!/\/api\/settings|localStorage|sessionStorage|<form|<select/.test(src) && (src.match(/<input/g) || []).length === 1);
  assert.ok(!/Execute|Place order|Buy now|Sell now/i.test(src));
});

// ---- fix round 1: the engine's doubts about a stop, the sparkline limit across a refresh, the range pick's IST day ----------------------------------------
const ENGINE_STOPS = {   // safety.protection's own outputs (tests/test_next_pages.py pins these against the engine)
  solid_warning: {kind: "gtt", tone: "solid", text: "GTT at Groww ₹95.00 (#s1)", warning: "GTT problem: refused the modify"},
  unconfirmed: {kind: "gtt", tone: "warn", text: "GTT at Groww ₹95.00 (#s1) · status WEIRD is unconfirmed", warning: null},
  partial: {kind: "gtt", tone: "warn", text: "GTT at Groww ₹95.00 (#s1) · covers 5 of 10 shares", warning: null},
  dead_warning: {kind: "none", tone: "bad", text: "No stop set: nothing sells this holding", warning: "GTT problem: cancel failed"},
  server_unseen: {kind: "server", tone: "bad", text: "Server stop ₹180.00: alert only, nothing sells automatically (needs the watch service running) · watch service not seen", warning: null}};
const withStop = (p, sym) => { const r = pfLive(); r.state.data.protection.by_symbol[sym || "SAMPLE-A"] = p; return r; };
check("portfolio model: a GTT the engine doubts is never Protected, is kept out of the count, and its words are in the row", () => {
  let m = pfm(withStop(ENGINE_STOPS.solid_warning)); let a = m.rows.find((r) => r.symbol === "SAMPLE-A");
  assert.deepStrictEqual([a.stop.text, a.stop.tone, a.stop.details], ["Not known", "none", ["GTT problem: refused the modify"]]); assert.strictEqual(m.stopSummary.line, "2 protected · 2 without a stop-loss · 1 not known");
  a = pfm(withStop(ENGINE_STOPS.unconfirmed)).rows.find((r) => r.symbol === "SAMPLE-A"); assert.deepStrictEqual([a.stop.text, a.stop.details], ["Not known", ["status WEIRD is unconfirmed"]]);
  a = pfm(withStop(ENGINE_STOPS.partial)).rows.find((r) => r.symbol === "SAMPLE-A"); assert.deepStrictEqual([a.stop.text, a.stop.details], ["Not known", ["covers 5 of 10 shares"]]);
  a = pfm(withStop(ENGINE_STOPS.dead_warning)).rows.find((r) => r.symbol === "SAMPLE-A"); assert.deepStrictEqual([a.stop.text, a.stop.tone, a.stop.details], ["No stop-loss", "warning", ["GTT problem: cancel failed"]]);
  a = pfm(withStop(ENGINE_STOPS.server_unseen)).rows.find((r) => r.symbol === "SAMPLE-A"); assert.deepStrictEqual([a.stop.text, a.stop.details], ["No stop-loss", []]);
  const both = {kind: "gtt", tone: "warn", text: "GTT at Groww ₹95.00 (#s1) · status X is unconfirmed · covers 5 of 10 shares · updated 2026-12-15 03:00 UTC", warning: "GTT problem: y"};
  assert.deepStrictEqual(pfm(withStop(both)).rows.find((r) => r.symbol === "SAMPLE-A").stop.details, ["status X is unconfirmed", "covers 5 of 10 shares", "GTT problem: y"]);
  assert.deepStrictEqual(pfm(pfLive()).rows.find((r) => r.symbol === "SAMPLE-A").stop.details, []);   // a clean GTT has nothing to add
  for (const w of ["", "  ", null, 5]) assert.strictEqual(pfm(withStop({...ENGINE_STOPS.solid_warning, warning: w})).rows.find((r) => r.symbol === "SAMPLE-A").stop.text, "Protected", String(w));   // a blank warning is not a doubt
});
check("portfolio page: the engine's doubt about a stop is a visible line in the cell, not only a tooltip", async () => {
  for (const key of ["solid_warning", "unconfirmed", "partial"]) {
    const r = pfRig(null, {Market: {state: () => { const d = fx("portfolio-live").state; d.protection.by_symbol["SAMPLE-A"] = ENGINE_STOPS[key]; return Promise.resolve(d); }}}); await r.page.render(r.root); await settle();
    const row = r.root.html("pf-holdings").split("<tr>").find((x) => x.includes(">SAMPLE-A<")); const want = {solid_warning: "GTT problem: refused the modify", unconfirmed: "status WEIRD is unconfirmed", partial: "covers 5 of 10 shares"}[key];
    assert.ok(/pf-stop" data-tone="none"[^>]*>Not known<\/span><div class="pf-stop-detail">/.test(row) && row.includes('<div class="pf-stop-detail">' + want + "</div>"), row);
    assert.ok(!/Protected/.test(row)); assert.ok(r.root.html("pf-stops").includes("2 protected · 2 without a stop-loss · 1 not known")); r.page.leave();
  }
});
check("portfolio page: at most four sparkline requests are in flight even across a Refresh, and an answer from before it never draws", async () => {
  const held = []; let inflight = 0, max = 0;
  const r = pfRig(null, {Portfolio: {candles: (sym) => { inflight++; max = Math.max(max, inflight); const d = deferred(); held.push({sym, d}); return d.p.finally(() => { inflight--; }); }}});
  await r.page.render(r.root); await settle(); assert.strictEqual(held.length, 4);
  r.root.clickAction("refresh"); await settle(); await settle();   // a refresh redraws the table while four are still held open
  assert.strictEqual(held.length, 4); assert.ok(max <= 4, "max " + max);
  const stale = {bars: [{close: 999}, {close: 1}]};   // falling; the later answers rise, so the two drawings differ
  const staleHtml = Spark_html(stale);
  held.slice(0, 4).forEach((h) => h.d.res(stale)); await settle(); await settle();
  assert.ok(max <= 4, "max " + max); assert.ok(!r.root.sparkSets.some((x) => x[1] === staleHtml), "an answer from before the refresh was drawn");
  for (let i = 0; i < 6; i++) { held.slice(4).filter((h) => !h.done).forEach((h) => { h.done = true; h.d.res({bars: [{close: 5}, {close: 6}]}); }); await settle(); await settle(); }
  assert.ok(max <= 4, "max " + max); assert.ok(r.root.sparkSets.length === 5 && r.root.sparkSets.every((x) => x[1] !== staleHtml), "drawn " + r.root.sparkSets.length); r.page.leave();
});
function Spark_html(ans) { return require(path.join(dir, "components", "sparkline.js")).html({values: ans.bars.map((b) => b.close), label: "SAMPLE-A, last 30 days"}); }
check("range pick: the day boundary is India's, not UTC's, so removing the IST shift fails", () => {
  const late = Date.parse("2026-12-15T20:00:00Z");   // 01:30 IST on 16 December
  const pts = ["2026-12-08", "2026-12-09", "2026-12-10"].map((t, i) => ({t, v: i}));
  assert.deepStrictEqual(RangePick.pick(pts, "1W", late).map((p) => p.t), ["2026-12-09", "2026-12-10"]);   // 16 Dec minus 7 days is 9 Dec; a UTC day (15 Dec) would keep 8 Dec
  assert.deepStrictEqual(RangePick.pick(pts, "1W", Date.parse("2026-12-15T10:00:00Z")).map((p) => p.t), ["2026-12-08", "2026-12-09", "2026-12-10"]);
});
check("portfolio page: the tile sub-lines carry no separator dot that could be left alone at the end of a wrapped line", async () => {
  const m = pfm(pfLive()); for (const t of m.stats) assert.ok(!/ · | ·$|^· /.test(t.sub), t.sub);
});


// ---- Task 5: allocation, news, returns, dividends, realised profit and the report import ------------------------------------------------------
const FA = fx("portfolio-analysis"), FR = fx("portfolio-reports");
const res = (d) => (d && d.__error ? {ok: false, status: d.__error.status, message: d.__error.message} : {ok: true, data: d});
const an = (key, basis) => PortfolioModel.analysis({analysis: res(FA[key || "analysis"])}, basis || "current");
const rep = (key) => PortfolioModel.reports({reports: res(FR[key || "reports"])}, NOW);
const rowsOf = (list) => list.rows.map((r) => r.label + "|" + r.text);

check("analysis model: both bases are the engine's own shares and amounts, never worked out here", () => {
  const c = an(), i = an(null, "invested");
  assert.strictEqual(c.state, "ready"); assert.strictEqual(c.basis, "current");
  assert.deepStrictEqual(rowsOf(c.asset), ["Stocks · 5 holdings|100.00% · ₹35,800"]);
  assert.deepStrictEqual(rowsOf(c.cap), ["Large cap · 2 stocks|55.31% · ₹19,800", "Mid cap · 1 stock|16.76% · ₹6,000", "Small cap · 0 stocks|0.00% · ₹0", "Other · 2 stocks|27.93% · ₹10,000"]);
  assert.deepStrictEqual(rowsOf(c.sector), ["Financial Services · 2 stocks|41.34% · ₹14,800", "Information Technology · 1 stock|30.73% · ₹11,000", "Others · 2 stocks|27.93% · ₹10,000"]);
  assert.deepStrictEqual(rowsOf(i.cap), ["Large cap · 2 stocks|57.14% · ₹20,000", "Mid cap · 1 stock|14.29% · ₹5,000", "Small cap · 0 stocks|0.00% · ₹0", "Other · 2 stocks|28.57% · ₹10,000"]);
  assert.strictEqual(i.basis, "invested"); assert.strictEqual(an(null, "nonsense").basis, "current");
  assert.ok(c.cap.rows[0].value === FA.analysis.cap[0].share_current && i.cap.rows[0].value === FA.analysis.cap[0].share_invested);
  assert.ok(c.notes.some((n) => /Counted at what you paid \(no price yet\): SAMPLE-C\./.test(n)));
  assert.strictEqual(c.asOf, FA.analysis.as_of);
});
check("analysis model: unavailable is an empty state with the engine's message; a failed route is the plain error; gaps are said", () => {
  const u = an("analysis_unavailable"); assert.strictEqual(u.state, "empty"); assert.strictEqual(u.message, "I could not read your portfolio: Groww is not linked.");
  const e = PortfolioModel.analysis({analysis: {ok: false, status: 500, message: "boom"}}, "current"); assert.strictEqual(e.state, "error"); assert.strictEqual(e.message, "Could not load this. Try again.");
  assert.strictEqual(PortfolioModel.analysis({analysis: {ok: true, data: {available: true}}}, "current").state, "error");
  const g = an("analysis_debt_and_gaps"); assert.deepStrictEqual(g.asset.rows.map((r) => r.label), ["Stocks · 5 holdings", "Debt · 1 holding"]);
  assert.ok(g.notes.some((n) => /market-cap lists could not be read/.test(n)) && g.notes.some((n) => /sector list could not be read/.test(n)));
});
check("analysis model: at most six named sectors are listed and the rest are counted, the engine's Others row kept", () => {
  const m = an("analysis_many_sectors"); assert.strictEqual(m.sector.rows.length, 6);
  assert.deepStrictEqual(m.sector.rows.map((r) => r.label.split(" · ")[0]), ["Sector One", "Sector Two", "Sector Three", "Sector Four", "Sector Five", "Sector Six"]);
  assert.ok(m.notes.some((n) => /six largest sectors; 3 more are not listed/.test(n)));
  const d = JSON.parse(JSON.stringify(FA.analysis_many_sectors)); d.sector.push({name: "Others", count: 1, current: 1, invested: 1, pl: 0, share_current: 0.001, share_invested: 0.001});
  const o = PortfolioModel.analysis({analysis: {ok: true, data: d}}, "current"); assert.strictEqual(o.sector.rows.length, 7); assert.ok(/^Others/.test(o.sector.rows[6].label));
});
check("analysis model: a missing share or amount reads Not available, never 0", () => {
  const d = JSON.parse(JSON.stringify(FA.analysis)); d.cap[0].share_current = null; d.cap[0].current = null;
  const m = PortfolioModel.analysis({analysis: {ok: true, data: d}}, "current"); assert.ok(/Not available/.test(m.cap.rows[0].text) && !/^0/.test(m.cap.rows[0].text));
});
check("news model: engine items with their change, the safe link kept, unsafe ones dropped, and the rate-limit answer is the plain error", () => {
  const m = PortfolioModel.news({news: res(FA.news)}, NOW); assert.strictEqual(m.state, "ready"); assert.strictEqual(m.items.length, 3);
  const a = m.items[0]; assert.deepStrictEqual([a.symbol, a.tag, a.source, a.time, a.href, a.change.text, a.change.tone], ["SAMPLE-A", "positive", "Sample Wire", "14:20 IST", "https://example.invalid/news/a1", "▲ +10.00%", "profit"]);
  assert.strictEqual(m.items[1].href, null); assert.strictEqual(m.items[1].change.text, "▼ −2.22%"); assert.strictEqual(m.items[2].change.text, "Not available"); assert.strictEqual(m.items[2].href, "http://example.invalid/news/d1");
  const mk = (link) => { const d = JSON.parse(JSON.stringify(FA.news)); d.items[0].link = link; return PortfolioModel.news({news: res(d)}, NOW).items[0].href; };
  for (const bad of ["javascript:alert(1)", "//evil.example/x", "data:text/html,x", "https://", " https://x.test/a", "ftp://x.test", "vbscript:x", "/relative", "https://a b.test", "https://good.example@evil.example/x", null, 5]) assert.strictEqual(mk(bad), null, String(bad));
  assert.strictEqual(mk("HTTPS://example.invalid/a?b=1#c"), "HTTPS://example.invalid/a?b=1#c");
  const e = PortfolioModel.news({news: res(FA.news_rate_limited)}, NOW); assert.strictEqual(e.state, "error"); assert.strictEqual(e.message, "Could not load this. Try again.");
  const z = PortfolioModel.news({news: res(FA.news_empty)}, NOW); assert.strictEqual(z.state, "empty"); assert.strictEqual(z.message, "No news items found.");
  const bt = JSON.parse(JSON.stringify(FA.news)); bt.items[0].published = "garbage"; assert.strictEqual(PortfolioModel.news({news: res(bt)}, NOW).items[0].time, "time not known");
});
check("reports model: returns, dividends and realised profit are the engine's figures; every empty state names the report to import", () => {
  const m = rep();
  assert.strictEqual(m.returns.state, "ready"); assert.strictEqual(m.returns.headline.text, "▲ +72.26%"); assert.strictEqual(m.returns.headline.tone, "profit");
  assert.deepStrictEqual(m.returns.rows.map((r) => [r.label, r.xirr.text, r.gap.text]), [["Nifty 50", "▲ +3.38%", "▲ +68.87 pts ahead"], ["Nifty Midcap 150", "▲ +5.81%", "▲ +66.44 pts ahead"]]);
  assert.strictEqual(m.returns.period, "1 May 2025 to 10 Dec 2026"); assert.strictEqual(m.returns.bought, "₹5,000"); assert.deepStrictEqual(m.skipped, ["Nifty Smallcap 250"]);
  assert.ok(/Nifty Smallcap 250/.test(m.returns.skipped));
  assert.strictEqual(m.dividends.state, "ready"); assert.strictEqual(m.dividends.total, "₹1,700"); assert.ok(/4 payments from 3 stocks/.test(m.dividends.line));
  assert.deepStrictEqual(rowsOf(m.dividends.quarters), ["Oct – Dec 2026|₹750", "Jul – Sep 2026|₹0", "Apr – Jun 2026|₹500", "Jan – Mar 2026|₹450"]);
  assert.deepStrictEqual(m.dividends.top.map((t) => [t.company, t.amount]), [["Sample Company A", "₹950"], ["Sample Company B", "₹500"], ["Sample Company D", "₹250"]]);
  const r = m.realised; assert.strictEqual(r.state, "ready"); assert.strictEqual(r.stats.realised.text, "▲ +₹1,000"); assert.strictEqual(r.stats.realised.tone, "profit");
  assert.deepStrictEqual(r.stats.split.map((x) => [x.name, x.lots, x.pnl.text]), [["Over a year", 2, "▲ +₹950"], ["Intraday", 1, "▲ +₹50"]]);
  assert.strictEqual(r.charges.total, "₹39"); assert.deepStrictEqual(r.charges.rows.map((c) => c.name + " " + c.amount), ["Brokerage ₹20", "STT ₹15", "Total GST ₹4"]);
  assert.ok(/1 lot, cost ₹2,000, now ₹3,000/.test(r.stats.held)); assert.strictEqual(r.tile.value, "▲ +₹1,000"); assert.ok(/1 Apr 2025 to 10 Dec 2026/.test(r.tile.sub));
  const e = rep("reports_empty");
  assert.ok(e.returns.state === "empty" && /Stocks P&L report/.test(e.returns.message)); assert.ok(e.dividends.state === "empty" && /Dividend Report/.test(e.dividends.message));
  assert.ok(e.realised.state === "empty" && /Stocks P&L report/.test(e.realised.message)); assert.strictEqual(e.realised.tile.value, "Not available");
  assert.ok(/Dividend Report/.test(rep("reports_pnl_only").dividends.message) && rep("reports_dividends_only").dividends.state === "ready" && /Stocks P&L/.test(rep("reports_dividends_only").returns.message));
  const n = rep("reports_no_return"); assert.ok(n.returns.state === "empty" && /could not be worked out/.test(n.returns.message) && n.realised.state === "ready");
  const f = PortfolioModel.reports({reports: {ok: false, status: 500, message: "x"}}, NOW);
  for (const k of ["returns", "dividends", "realised"]) assert.ok(f[k].state === "error" && f[k].message === "Could not load this. Try again.", k);
  assert.strictEqual(f.realised.tile.value, "Not available");
  const nr = JSON.parse(JSON.stringify(FR.reports)); nr.pnl.realised = null; const q = PortfolioModel.reports({reports: res(nr)}, NOW);
  assert.strictEqual(q.realised.stats.realised.text, "Not available"); assert.strictEqual(q.realised.tile.value, "Not available");
});
const withMonthly = (m) => { const d = JSON.parse(JSON.stringify(FR.reports)); d.monthly = m; return d; };
const MONTHLY = {state: "ready", from: "2026-10-01", to: "2027-01-31", as_of: "2027-02-02", fund_label: "Nifty 50", yours: 18400, fund: 21900, lead: -3500, charges: 1150, dividends: 820, notes: ["A <b>note</b>."],
  month: {since: "2026-12-31", before: -5100, change: 1600}, helped: [{name: "ALPHA", lead: 4200}], hurt: [{name: "<img src=x>", lead: -6300}], large: [{name: "ALPHA", share: 0.24}], months: 2, few_months: true};
check("reports: the monthly comparison is the engine's own figures, in words", () => {
  const m = rep("reports").returns.monthly; assert.strictEqual(m.state, "ready"); assert.strictEqual(m.headline.text, "₹3,566 ahead of the fund"); assert.strictEqual(m.month, null); assert.strictEqual(m.to, "10 Dec 2026");
  const x = PortfolioModel.reports({reports: res(withMonthly(MONTHLY))}, NOW).returns.monthly;
  assert.deepStrictEqual([x.headline.text, x.headline.tone, x.month.since, x.month.change.text, x.month.change.tone], ["₹3,500 behind the fund", "loss", "31 Dec 2026", "₹1,600 better", "profit"]);
  assert.ok(x.notes.some((n) => /priced on 2 Feb 2027/.test(n)) && x.notes.some((n) => /proves nothing/.test(n)));
  const level = PortfolioModel.reports({reports: res(withMonthly(Object.assign({}, MONTHLY, {lead: 0, month: {since: "2026-12-31", change: 0}})))}, NOW).returns.monthly;
  assert.deepStrictEqual([level.headline.text, level.month.change.text], ["Level with the fund", "no change"]);
  assert.strictEqual(PortfolioModel.reports({reports: res(withMonthly(undefined))}, NOW).returns.monthly, null);   // an engine from before this
});
check("portfolio page: the return card shows the comparison in rupees, or what is missing and no figure", async () => {
  const ready = withMonthly(MONTHLY); const waiting = withMonthly({state: "waiting", why: ["The report stops <i>early</i>."], last: {to: "2026-12-31", lead: -5100}});
  const show = async (k) => { const r = pfRig(null, {answers: {reports: k}}); await r.page.render(r.root); await settle(); await settle(); const h = r.root.html("pf-returns"); r.page.leave(); return h; };
  const a = await show(ready);
  assert.ok(/In rupees, after charges/.test(a) && /₹3,500 behind the fund/.test(a) && /24% of your shares/.test(a) && /Helped: ALPHA/.test(a) && /Information only/.test(a));
  assert.ok(!a.includes("<img") && !a.includes("<b>note") && /A &lt;b&gt;note/.test(a) && !/NaN|undefined|\bnull\b/.test(a));
  const w = await show(waiting);
  assert.ok(/No total yet/.test(w) && /&lt;i&gt;early/.test(w) && /Last complete month, to 31 Dec 2026: ₹5,100 behind the fund\./.test(w) && !/Same money in the/.test(w));
  assert.ok(!/In rupees/.test(await show(withMonthly(null))));
});
check("importCheck: type by the name's end (any case), 1 byte to the engine's limit, and its three sentences", () => {
  const C = PortfolioModel.importCheck, T = "Choose a Groww report: a PDF or an Excel file.", E = "That file is empty.", B = "That file is too large (3 MB at most).";
  assert.strictEqual(C({name: "d.PDF", size: 100}), null); assert.strictEqual(C({name: "p.xlsx", size: 1}), null); assert.strictEqual(C({name: "p.XLSX", size: 3000000}), null);
  assert.strictEqual(C({name: "x.exe", size: 100}), T); assert.strictEqual(C({name: "x.pdf.exe", size: 100}), T); assert.strictEqual(C({name: "pdf", size: 100}), T); assert.strictEqual(C({name: "", size: 5}), T);
  assert.strictEqual(C({name: "d.pdf", size: 0}), E); assert.strictEqual(C({name: "d.pdf", size: 3000001}), B); assert.strictEqual(C({name: "d.pdf", size: 10 * 1024 * 1024 + 1}), B);
  for (const bad of [null, undefined, {}, {name: 5, size: 1}, {name: "a.pdf", size: NaN}, {name: "a.pdf", size: "5"}, {name: "a.pdf", size: -1}, {name: "a.pdf", size: Infinity}]) assert.ok(typeof C(bad) === "string", JSON.stringify(bad));
});
check("importResult: the toast is built from the engine's counts and total, never from the file", () => {
  assert.strictEqual(PortfolioModel.importResult(FR.import_pnl), "Profit and loss report imported: 4 lots.");
  assert.strictEqual(PortfolioModel.importResult(FR.import_dividends), "Dividend report imported: 4 payments, ₹1,700.");
  assert.ok(/do not add up to the report's total/.test(PortfolioModel.importResult({...FR.import_dividends, check: false})));
  for (const odd of [null, {}, {ok: true}, {kind: "pnl", lots: "x"}, "text"]) assert.strictEqual(PortfolioModel.importResult(odd), "Report imported.");
});
check("Format.pct: a fraction as a plain percentage, missing as Not available", () => {
  assert.strictEqual(Format.pct(0.5531), "55.31%"); assert.strictEqual(Format.pct(0), "0.00%"); assert.strictEqual(Format.pct(null), "Not available"); assert.strictEqual(Format.pct(NaN), "Not available"); assert.strictEqual(Format.pct("0.5"), "Not available");
  assert.strictEqual(Format.pct(-0.5), "\u221250.00%"); assert.strictEqual(Format.pct(-0.00001), "0.00%"); assert.strictEqual(Format.pct(Infinity), "Not available"); assert.strictEqual(Format.pct(-Infinity), "Not available"); assert.strictEqual(Format.pct(undefined), "Not available");
});

// ---- the Portfolio page, second half ----------------------------------------------------------------------------------------------------------
const SECOND = ["pf-allocation", "pf-news", "pf-returns", "pf-dividends", "pf-realised-card", "pf-import"];
check("portfolio page: allocation, news, returns, dividends, realised and import all draw, and the realised tile fills its slot", async () => {
  const r = pfRig(); const done = r.page.render(r.root);
  for (const id of ["pf-allocation", "pf-news", "pf-returns", "pf-dividends"]) assert.ok(r.root.html(id).includes('data-state="loading"'), id);
  await done; await settle(); await settle();
  for (const id of SECOND) assert.ok(r.root.html(id).includes('data-state="ready"') && r.root.html(id).includes('data-section="' + (id === "pf-realised-card" ? "pf-realised" : id) + '"'), id + ": " + r.root.html(id).slice(0, 200));
  assert.ok(/Large cap/.test(r.root.html("pf-allocation")) && /55\.31%/.test(r.root.html("pf-allocation")) && /data-basis="current"[^>]*aria-pressed="true"/.test(r.root.html("pf-allocation")));
  assert.ok(/Realised profit/.test(r.root.html("pf-realised")) && /▲ \+<\/span>₹1,000/.test(r.root.html("pf-realised")));
  assert.ok(/input to your research, not a recommendation/.test(r.root.html("pf-news")));
  assert.ok(/72\.26%/.test(r.root.html("pf-returns")) && /₹1,700/.test(r.root.html("pf-dividends")) && /Over a year/.test(r.root.html("pf-realised-card")));
  r.page.leave();
});
check("portfolio page: the Current and Invested toggle redraws from the answer already held, with no new request", async () => {
  const r = pfRig(); await r.page.render(r.root); await settle(); await settle(); const before = r.counts.analysis;
  r.root.clickBasis("invested"); assert.strictEqual(r.counts.analysis, before);
  assert.ok(/57\.14%/.test(r.root.html("pf-allocation")) && !/55\.31%/.test(r.root.html("pf-allocation")) && /data-basis="invested"[^>]*aria-pressed="true"/.test(r.root.html("pf-allocation")));
  r.root.clickBasis("current"); assert.ok(/55\.31%/.test(r.root.html("pf-allocation"))); r.root.clickBasis("bogus"); assert.ok(/55\.31%/.test(r.root.html("pf-allocation")));
  assert.strictEqual(r.counts.analysis, before); r.page.leave();
});
check("portfolio page: allocation unavailable is one plain empty state with the engine's reason and no retry", async () => {
  const r = pfRig(null, {answers: {analysis: "analysis_unavailable"}}); await r.page.render(r.root); await settle(); await settle();
  const h = r.root.html("pf-allocation"); assert.ok(h.includes('data-state="empty"') && h.includes("I could not read your portfolio: Groww is not linked.") && !/data-retry/.test(h)); r.page.leave();
});
check("portfolio page: a failing news route (429) marks only the news section, which retries alone", async () => {
  const r = pfRig(null, {answers: {news: "news_rate_limited"}}); await r.page.render(r.root); await settle(); await settle();
  const h = r.root.html("pf-news"); assert.ok(h.includes('data-state="error"') && h.includes("Could not load this. Try again.") && h.includes('data-retry="pf-news"') && !/Too many news/.test(h));
  for (const id of ["pf-allocation", "pf-returns", "pf-dividends", "pf-holdings", "pf-chart"]) assert.ok(r.root.html(id).includes('data-state="ready"'), id);
  const c = {...r.counts}; r.root.clickRetry("pf-news"); await settle(); await settle();
  assert.strictEqual(r.counts.news, c.news + 1); assert.strictEqual(r.counts.analysis, c.analysis); assert.strictEqual(r.counts.reports, c.reports); assert.strictEqual(r.counts.holdings, c.holdings); r.page.leave();
});
check("portfolio page: analysis 500 and a reports timeout each fail their own sections alone", async () => {
  const r = pfRig(null, {Portfolio: {analysis: () => Promise.reject({status: 500, message: "boom"}), reports: () => Promise.reject({status: 0, message: "The engine did not answer in time."})}});
  await r.page.render(r.root); await settle(); await settle();
  for (const id of ["pf-allocation", "pf-returns", "pf-dividends", "pf-realised-card"]) assert.ok(r.root.html(id).includes('data-state="error"') && r.root.html(id).includes("Could not load this. Try again.") && /data-retry="pf-/.test(r.root.html(id)), id);
  assert.ok(/Not available/.test(r.root.html("pf-realised")) && !/boom|did not answer/.test(r.root.html("pf-allocation") + r.root.html("pf-returns")));
  for (const id of ["pf-news", "pf-holdings", "pf-chart"]) assert.ok(r.root.html(id).includes('data-state="ready"'), id); r.page.leave();
});
check("portfolio page: a late answer after leaving, or an older one after a newer load, never draws", async () => {
  const r = pfRig(); r.gates.news = deferred(); r.gates.reports = deferred(); r.page.render(r.root); await settle();
  const w = r.root.writes["pf-news"], w2 = r.root.writes["pf-returns"]; r.page.leave(); r.gates.news.res(); r.gates.reports.res(); await settle(); await settle();
  assert.strictEqual(r.root.writes["pf-news"], w); assert.strictEqual(r.root.writes["pf-returns"], w2);
  // an older answer that arrives after a newer load is resolved with DIFFERENT (stale) data, so drawing it would show
  const stale = JSON.parse(JSON.stringify(FA.news)); stale.items[0].title = "STALE TITLE"; const gate = deferred(); let calls = 0;
  const q = pfRig(null, {Portfolio: {news: () => (++calls === 2 ? gate.p : Promise.resolve(JSON.parse(JSON.stringify(FA.news))))}});
  await q.page.render(q.root); await settle(); await settle(); q.root.clickRetry("pf-news"); await settle();   // call 2 is held open
  q.root.clickRetry("pf-news"); await settle(); await settle(); assert.ok(/Sample Company A opens a new plant/.test(q.root.html("pf-news")));   // call 3 (newer) has drawn
  gate.res(stale); await settle(); await settle(); assert.ok(!/STALE TITLE/.test(q.root.html("pf-news")), "an older answer overwrote a newer one"); q.page.leave();
});
check("portfolio page: news links open in a new tab safely, an unsafe link is plain text, and engine text is escaped", async () => {
  const d = JSON.parse(JSON.stringify(FA.news)); d.items[1].link = "javascript:alert(1)"; d.items[0].title = "<img src=x onerror=alert(1)>"; d.items[2].source = '"><script>'; d.note = "<b>note</b>";
  const r = pfRig(null, {Portfolio: {news: () => Promise.resolve(d)}}); await r.page.render(r.root); await settle(); await settle();
  const h = r.root.html("pf-news"); const anchors = [...h.matchAll(/<a [^>]*>/g)].map((m) => m[0]);
  assert.strictEqual(anchors.length, 2); assert.ok(anchors.every((a) => /target="_blank"/.test(a) && /rel="noopener noreferrer"/.test(a) && /href="https?:\/\//.test(a)), anchors.join("|"));
  assert.ok(!/javascript:/.test(h) && !h.includes("<img") && !h.includes("<script") && !h.includes("<b>note")); assert.ok(h.includes("&lt;img")); assert.ok(/Sample Company B reports a lower quarter/.test(h)); r.page.leave();
});
check("portfolio page: with nothing imported each report section says which report to import", async () => {
  const r = pfRig(null, {answers: {reports: "reports_empty"}}); await r.page.render(r.root); await settle(); await settle();
  assert.ok(r.root.html("pf-returns").includes('data-state="empty"') && /Stocks P&amp;L report/.test(r.root.html("pf-returns")));
  assert.ok(/Dividend Report/.test(r.root.html("pf-dividends")) && /Stocks P&amp;L report/.test(r.root.html("pf-realised-card")) && /Not available/.test(r.root.html("pf-realised")) && !/₹0\b/.test(r.root.html("pf-realised"))); r.page.leave();
});
const file = (name, size, text) => ({name, size, arrayBuffer: () => Promise.resolve(new TextEncoder().encode(text || "hello").buffer)});
check("portfolio page: a file that fails the check shows its sentence and sends nothing", async () => {
  const r = pfRig(); await r.page.render(r.root); await settle(); await settle();
  r.root.chooseFile(file("notes.exe", 10)); await settle(); assert.ok(/Choose a Groww report: a PDF or an Excel file\./.test(r.root.html("pf-import")));
  r.root.chooseFile(file("a.pdf", 0)); await settle(); assert.ok(/That file is empty\./.test(r.root.html("pf-import")));
  r.root.chooseFile(file("a.pdf", 3000001)); await settle(); assert.ok(/too large \(3 MB at most\)/.test(r.root.html("pf-import")));
  r.root.chooseFile(null); await settle(); assert.strictEqual(r.imports.length, 0); assert.deepStrictEqual(r.toasts, []); r.page.leave();
});
check("portfolio page: a good file is read as base64, sent once under a neutral name, off while in flight, then reports reload and the toast is the engine's counts", async () => {
  const r = pfRig(); await r.page.render(r.root); await settle(); await settle(); r.gates.importReport = deferred(); const rc = r.counts.reports;
  const input = r.root.chooseFile(file("Client_1234567890_pnl.XLSX", 5, "ABC")); await settle();
  assert.strictEqual(input.value, ""); assert.strictEqual(r.imports.length, 1); assert.deepStrictEqual(r.imports[0], ["report.xlsx", "QUJD"]);
  const h = r.root.html("pf-import"); assert.ok(/data-action="choose-report"[^>]*disabled/.test(h) && /data-import-file[^>]*disabled|disabled[^>]*data-import-file/.test(h));
  r.root.chooseFile(file("again.pdf", 5)); r.root.clickAction("choose-report"); await settle(); assert.strictEqual(r.imports.length, 1);
  r.gates.importReport.res(JSON.parse(JSON.stringify(FR.import_pnl))); await settle(); await settle(); await settle();
  assert.deepStrictEqual(r.toasts, [["Profit and loss report imported: 4 lots.", "profit"]]); assert.strictEqual(r.counts.reports, rc + 1);
  assert.ok(!/disabled/.test(r.root.html("pf-import").replace(/<h2[^>]*>/, ""))); assert.ok(!r.toasts.some((t) => /1234567890|ABC/.test(t[0])));
  r.page.leave();
});
check("portfolio page: a refused import shows the engine's own reason (inline and in a toast), no file name, and a non-engine failure is the plain sentence", async () => {
  const msg = FR.import_refused.not_a_report.__error.message, r = pfRig(); await r.page.render(r.root); await settle(); await settle();
  r.deps.Portfolio.importReport = () => { r.imports.push(1); return Promise.reject({status: 400, message: msg}); };
  r.root.chooseFile(file("Client_1234567890.pdf", 5)); await settle(); await settle();
  assert.deepStrictEqual(r.toasts, [[msg, "loss"]]); assert.ok(r.root.html("pf-import").includes("Groww&#39;s Dividend Report") || r.root.html("pf-import").includes("Dividend Report (PDF)"));
  assert.ok(!/1234567890/.test(r.root.html("pf-import") + JSON.stringify(r.toasts))); assert.ok(!/disabled/.test(r.root.html("pf-import").replace(/<h2[^>]*>/, "")));
  r.deps.Portfolio.importReport = () => Promise.reject(new Error("secret file contents 9999")); r.root.chooseFile(file("a.pdf", 5)); await settle(); await settle();
  assert.deepStrictEqual(r.toasts[1], ["Could not load this.", "loss"]); assert.ok(!/9999/.test(r.root.html("pf-import")));
  r.deps.Portfolio.importReport = () => Promise.reject({status: 0, message: "<b>x</b>"}); r.root.chooseFile(file("a.pdf", 5)); await settle(); await settle(); assert.ok(!r.root.html("pf-import").includes("<b>x"));
  r.page.leave();
});
check("portfolio page: leaving during an import draws and toasts nothing, and a second file cannot start", async () => {
  const r = pfRig(); await r.page.render(r.root); await settle(); await settle(); r.gates.importReport = deferred(); r.root.chooseFile(file("a.pdf", 5)); await settle();
  r.page.leave(); r.gates.importReport.res(JSON.parse(JSON.stringify(FR.import_pnl))); await settle(); await settle(); assert.deepStrictEqual(r.toasts, []);
  const q = pfRig(); await q.page.render(q.root); await settle(); await settle(); q.gates.importReport = deferred(); q.root.chooseFile(file("a.pdf", 5)); q.root.chooseFile(file("b.pdf", 5)); await settle(); assert.strictEqual(q.imports.length, 1); q.page.leave();
});
check("portfolio page: the second half adds no form, no settings call, no outside request and no storage", () => {
  const src = require("fs").readFileSync(path.join(dir, "pages", "portfolio.js"), "utf8") + require("fs").readFileSync(path.join(dir, "pages", "portfolio-reports.js"), "utf8") + require("fs").readFileSync(path.join(dir, "pages", "portfolio-model.js"), "utf8");
  assert.ok(!/<form|XMLHttpRequest|\bfetch\b|sendBeacon|localStorage|sessionStorage|\/api\/settings|https?:\/\/[a-z]/i.test(src.replace(/\/\/.*$/gm, "").replace(/\^https\?:\\\/\\\/[^\n]*/g, "")));
});


// ---- fix round 1: load order, reloads, the allocation's own freshness, day change, tiles, small gaps ---------------------------------------------
const ORDER = (calls) => calls.map((c) => c[0]).filter((n) => ["holdings", "analysis", "news", "groww"].indexOf(n) >= 0);
check("portfolio page: analysis and news are asked only after the holdings answer has settled", async () => {
  const r = pfRig(); r.gates.holdings = deferred(); const done = r.page.render(r.root); await settle(); await settle();
  assert.deepStrictEqual(ORDER(r.calls), ["holdings"]); r.gates.holdings.res(); await done; await settle();
  assert.deepStrictEqual(ORDER(r.calls), ["holdings", "analysis", "news"]); r.page.leave();
  const e = pfRig(null, {Portfolio: {holdings: () => Promise.reject({status: 500, message: "x"})}}); await e.page.render(e.root); await settle(); assert.deepStrictEqual(ORDER(e.calls).slice(0, 1), ["analysis"]); e.page.leave();   // a failed holdings read still lets them try
});
check("portfolio page: the engine's 'not loaded yet' answer is shown with a retry button, and retry asks the analysis again alone", async () => {
  const r = pfRig(null, {answers: {analysis: "analysis_not_loaded"}}); await r.page.render(r.root); await settle(); await settle();
  const h = r.root.html("pf-allocation"); assert.ok(/Your portfolio has not loaded yet\./.test(h) && h.includes('data-retry="pf-allocation"'), h);
  const c = {...r.counts}; r.root.clickRetry("pf-allocation"); await settle(); await settle(); assert.strictEqual(r.counts.analysis, c.analysis + 1); assert.strictEqual(r.counts.holdings, c.holdings); assert.strictEqual(r.counts.news, c.news); r.page.leave();
});
check("portfolio page: Refresh and a good Refresh from Groww reload the allocation and the news", async () => {
  const r = pfRig(); await r.page.render(r.root); await settle(); await settle(); let c = {...r.counts};
  r.root.clickAction("refresh"); await settle(); await settle(); await settle();
  assert.strictEqual(r.counts.analysis, c.analysis + 1); assert.strictEqual(r.counts.news, c.news + 1);
  const i = ORDER(r.calls).lastIndexOf("holdings"); assert.deepStrictEqual(ORDER(r.calls).slice(i), ["holdings", "analysis", "news"]);
  c = {...r.counts}; r.root.clickAction("refresh-groww"); await settle(); await settle(); await settle();
  assert.strictEqual(r.counts.groww, 1); assert.strictEqual(r.counts.analysis, c.analysis + 1); assert.strictEqual(r.counts.news, c.news + 1);
  const e = pfRig(null, {Portfolio: {refreshFromGroww: () => Promise.reject({status: 409, message: "cool"})}}); await e.page.render(e.root); await settle(); await settle(); const k = {...e.counts};
  e.root.clickAction("refresh-groww"); await settle(); await settle(); assert.strictEqual(e.counts.analysis, k.analysis); assert.strictEqual(e.counts.news, k.news);   // a failed read reloads nothing
  r.page.leave(); e.page.leave();
});
check("allocationFreshness: fresh only when the analysis's own as-of is the holdings' as-of; otherwise stale or not verified", () => {
  const hm = pfm(pfLive()), AF = PortfolioModel.allocationFreshness, A = fx("portfolio-analysis").analysis.as_of;
  assert.strictEqual(hm.asOf, "2026-12-15T04:59:00+00:00"); assert.deepStrictEqual(AF(A, hm), {state: "fresh", asOf: A});
  const newer = JSON.parse(JSON.stringify(pfLive().holdings.data)); newer.prices_as_of = "2026-12-15T05:00:00+00:00"; newer.at = "2026-12-15T05:00:00+00:00";
  const hn = pfm({...pfLive(), holdings: {ok: true, data: newer}}); const old = AF(A, hn);
  assert.strictEqual(old.state, "stale"); assert.strictEqual(old.asOf, A); assert.ok(/older than the holdings/.test(old.why));
  assert.strictEqual(AF("2026-12-15T05:01:00+00:00", hm).state, "unverified");   // newer than the holdings it should match: not verified
  assert.strictEqual(AF(null, hm).state, "unverified"); assert.strictEqual(AF("garbage", hm).state, "unverified"); assert.strictEqual(AF(A, null).state, "unverified");
  const sv = pfm(pfSaved()); const s = AF(A, sv); assert.strictEqual(s.state, "stale"); assert.ok(/saved figures/.test(s.why));
});
check("portfolio page: after a refresh the holdings are fresh but the allocation is not 'Fresh' until its own reload lands", async () => {
  let n = 0; const gate = deferred(), newer = (d) => { d.at = "2026-12-15T05:00:00+00:00"; d.prices_as_of = d.at; return d; };
  const r = pfRig(null, {Portfolio: {holdings: () => { n++; const d = fx("portfolio-live").holdings; return Promise.resolve(n > 1 ? newer(d) : d); },
    analysis: () => (n > 1 ? gate.p : Promise.resolve(fx("portfolio-analysis").analysis))}});
  await r.page.render(r.root); await settle(); await settle(); assert.ok(/data-state="fresh"/.test(r.root.html("pf-allocation")), r.root.html("pf-allocation").slice(0, 300));
  r.root.clickAction("refresh"); await settle(); await settle(); await settle();
  assert.ok(/data-state="fresh"/.test(r.root.html("pf-line")));   // the holdings are fresh
  const h = r.root.html("pf-allocation"); assert.ok(h.includes('data-state="ready"') && !/data-state="fresh"/.test(h) && /data-state="stale"/.test(h) && /older than the holdings/.test(h), h.slice(0, 400));
  const a = fx("portfolio-analysis").analysis; a.as_of = "2026-12-15T05:00:00+00:00"; gate.res(a); await settle(); await settle();
  assert.ok(/data-state="fresh"/.test(r.root.html("pf-allocation")) && /as of 10:30 IST/.test(r.root.html("pf-allocation"))); r.page.leave();
});
check("portfolio page: a late analysis from before a refresh never draws over the newer one", async () => {
  let n = 0; const first = deferred(); const stale = fx("portfolio-analysis").analysis; stale.cap[0].name = "STALE CAP";
  const r = pfRig(null, {Portfolio: {analysis: () => (++n === 1 ? first.p : Promise.resolve(fx("portfolio-analysis").analysis))}});
  r.page.render(r.root); await settle(); await settle(); r.root.clickAction("refresh"); await settle(); await settle(); await settle();
  assert.ok(/Large cap/.test(r.root.html("pf-allocation"))); first.res(stale); await settle(); await settle(); assert.ok(!/STALE CAP/.test(r.root.html("pf-allocation"))); r.page.leave();
});
check("portfolio page: the day change is labelled Day change and is hidden unless the holdings are a fresh live read", async () => {
  const r = pfRig(); await r.page.render(r.root); await settle(); await settle(); const h = r.root.html("pf-news");
  assert.ok(/Day change ▲ \+10\.00%/.test(h) && !/Today/.test(h)); r.page.leave();
  const s = pfRig("portfolio-saved"); await s.page.render(s.root); await settle(); await settle(); const sh = s.root.html("pf-news");
  assert.ok(!/Day change ▲|Day change ▼|Today/.test(sh) && /Sample Company A opens a new plant/.test(sh) && /not shown/i.test(sh), sh); s.page.leave();
  const m = PortfolioModel.news({news: res(FA.news)}, NOW, {hideChange: true}); assert.ok(m.items.every((i) => i.change === null) && m.changeHidden === true);
});
check("portfolio page: with_dividends false says nothing about dividends included, and a missing import time says so", async () => {
  const d = JSON.parse(JSON.stringify(FR.reports)); d.returns.with_dividends = false; d.pnl.imported_at = null; d.dividends.imported_at = "garbage";
  const r = pfRig(null, {Portfolio: {reports: () => Promise.resolve(d)}}); await r.page.render(r.root); await settle(); await settle();
  assert.ok(/before charges/.test(r.root.html("pf-returns")) && !/dividends included/.test(r.root.html("pf-returns")));
  for (const id of ["pf-returns", "pf-dividends", "pf-realised-card"]) assert.ok(/Import time not known\./.test(r.root.html(id)), id);
  const t = pfRig(); await t.page.render(t.root); await settle(); await settle(); assert.ok(/dividends included/.test(t.root.html("pf-returns")) && /Imported 12 Dec, 15:00 IST/.test(t.root.html("pf-returns"))); r.page.leave(); t.page.leave();
});
check("portfolio page: under the Invested basis the six largest sectors are picked again, by the invested shares", async () => {
  const m = an("analysis_many_sectors", "invested"); assert.deepStrictEqual(m.sector.rows.map((r) => r.label.split(" · ")[0]), ["Sector Nine", "Sector Eight", "Sector Seven", "Sector Six", "Sector Five", "Sector Four"]);
  assert.ok(m.notes.some((n) => /3 more are not listed/.test(n)));
  const r = pfRig(null, {answers: {analysis: "analysis_many_sectors"}}); await r.page.render(r.root); await settle(); await settle();
  assert.ok(/Sector One/.test(r.root.html("pf-allocation")) && !/Sector Nine/.test(r.root.html("pf-allocation")));
  r.root.clickBasis("invested"); assert.ok(/Sector Nine/.test(r.root.html("pf-allocation")) && !/Sector One\b/.test(r.root.html("pf-allocation"))); r.page.leave();
});
check("analysis model: the engine's not-loaded answer asks for a retry; an unavailable one does not", () => {
  assert.strictEqual(an("analysis_not_loaded").retry, true); assert.strictEqual(an("analysis_not_loaded").state, "empty"); assert.ok(!an("analysis_unavailable").retry);
});
check("metric tiles: a figure may break only after its sign and at its group commas, never mid-number", () => {
  const Metric = require(path.join(dir, "components", "metric-card.js"));
  const h = Metric.html({label: "Realised profit", value: "▼ −₹1,23,45,67,890.50", tone: "loss"});
  assert.ok(h.includes('<span class="nb">▼ −</span>₹1,<wbr>23,<wbr>45,<wbr>67,<wbr>890.50'), h);
  assert.ok(!/<wbr>[^<]*<wbr>[^<]{0,1}<\/div>/.test(h)); assert.ok(!Metric.html({label: "x", value: "<b>1,2</b>"}).includes("<b>"));
  assert.ok(!Metric.html({label: "x", value: "Not available"}).includes("<wbr>"));
});

check("clock: the overview's market chip, the portfolio's news and reports and the allocation are made from the page's clock (a short time today, the day on another day)", async () => {
  const raw = live(); raw.freshness.data.market_open = false;
  const chip = (now) => OverviewModel.build(raw, now, null).status[0].text;
  assert.strictEqual(chip(NOW), "Watch service seen 10:29 IST (0 min ago). Prices from 14 Dec, 15:30 IST close."); assert.strictEqual(chip(Date.parse("2026-12-14T12:00:00Z")), "Watch service seen 10:29 IST (0 min ago). Prices from 15:30 IST close.");   // the engine's own sentence, then the last close, both from the page's clock
  const n = (now) => PortfolioModel.news({news: res(FA.news)}, now).items[0].time, first = FA.news.items[0].published;
  assert.strictEqual(n(NOW), Format.ist(first, NOW)); assert.notStrictEqual(n(NOW), n(NOW + 3 * 86400000), "the clock decides");
  assert.strictEqual(n(Date.parse(first)), Format.ist(first, Date.parse(first)));
  const rp = (now) => JSON.stringify(PortfolioModel.reports({reports: res(FR.reports)}, now)); assert.ok(/Imported /.test(rp(NOW)) && rp(NOW) !== rp(NOW + 60 * 86400000), "the reports' import time is made from the page's clock");
  const r = pfRig(); await r.page.render(r.root); await settle(); await settle(); await settle();
  const news = r.root.html("pf-news"), at = PortfolioModel.news({news: res(FA.news)}, NOW).asOf, want = "Fresh · as of " + Format.ist(at, NOW);
  assert.ok(news.includes(want) && !/Fresh · as of \d+ \w+ 20\d\d,/.test(news), "the news freshness is made from the page's clock: " + want); r.page.leave();
});

// ==== the Overview in the Practice context (stage 9b, part 1, task 7) ==========================================================================================================
// The real page over the document model (tests/next_context_rigs.js); the practice account is read through the real practice service and shell client over a fake `fetch`.
const CTX = require("./next_context_rigs.js");
const CTX_BASE = JSON.parse(fs.readFileSync(path.join(__dirname, "next_context_live_baseline.json"), "utf8"));
const ctxOnly = (prefix) => Object.fromEntries(Object.entries(CTX_BASE).filter(([k]) => k.indexOf(prefix + "-") === 0));
const PSTATE = fx("practice-state");
const rupees = (text) => text.match(/₹[\d,]+(?:\.\d+)?/g) || [];
async function ovPractice(fixtureName, o) {
  const kit = CTX.practiceKit(dir, o), r = CTX.overviewRig(dir, fixtureName || "overview-live", {account: kit.account, practiceState: kit.practiceState});
  r.kit = kit; r.slot = (name) => r.root.querySelector('[data-slot="' + name + '"]');
  r.tiles = () => r.slot("tiles").querySelectorAll(".metric").map((t) => [t.querySelector(".metric-label").textContent, t.querySelector(".metric-value").textContent, (t.querySelector(".metric-sub") || {textContent: ""}).textContent]);
  await r.page.render(r.root); await CTX.settle();
  return r;
}
check("overview, Live: the markup for every fixture is byte for byte what it was before the Practice context was added, with and without the new parts handed in", async () => {
  assert.deepStrictEqual(Object.keys(ctxOnly("overview")), ["overview-live", "overview-saved", "overview-unlinked"]);
  assert.deepStrictEqual(await CTX.liveMarkup(dir, undefined, "overview"), ctxOnly("overview"));
  const never = () => { throw new Error("the practice account was read in Live"); };
  assert.deepStrictEqual(await CTX.liveMarkup(dir, {account: () => "live", practiceState: never}, "overview"), ctxOnly("overview"));
  assert.deepStrictEqual(await CTX.liveMarkup(dir, {account: () => "Practice", practiceState: never}, "overview"), ctxOnly("overview"), "only the exact word is Practice");
});
check("overview, Practice: the money tiles are the practice account's own fields, each labelled practice; the real account's value, profit or loss, cash and holdings tiles are not drawn", async () => {
  const r = await ovPractice(), a = PSTATE.full.account, perf = PSTATE.full.performance;
  assert.deepStrictEqual(r.tiles(), [
    ["Practice account", Format.inr(a.equity), "Practice money, not real"], ["Practice cash", Format.inr(a.cash), "Practice money, not real"],
    ["Practice profit or loss", Format.signed(perf.pnl, "inr").text, Format.signed(perf.pnl_pct, "percent").text + " since start, charges included"],
    ["Practice positions", String(PSTATE.full.positions.length), "Practice money, not real"], ["Deals to analyse", "2", "Inputs to research"]]);
  assert.deepStrictEqual(r.tiles().slice(0, 3).map((t) => t[1]), ["₹1,02,204.77", "₹94,505.77", "▲ +₹884.77"]);
  // every tile that shows money says Practice in its own label
  for (const t of r.slot("tiles").querySelectorAll(".metric")) if (/₹/.test(t.textContent)) assert.ok(/^Practice /.test(t.querySelector(".metric-label").textContent), t.textContent);
  assert.strictEqual(r.slot("headline").textContent, "Practice account. Read at 11:00 IST. Practice account only; Groww is never touched.");
  // nothing of the real account's money is in the tiles or the line: the fixture's Live figures are ₹24,800 (value), ₹200 (loss), ₹50,000 (cash) and ₹10,00,000 (the Live state's own account)
  const top = r.slot("tiles").textContent + r.slot("headline").textContent;
  for (const live of ["24,800", "₹200", "50,000", "10,00,000", "Portfolio value", "Read from Groww", "on holdings with a price"]) assert.ok(!top.includes(live), live);
  assert.strictEqual(r.root.querySelector(".ov-page").getAttribute("data-account"), "practice");
  const note = r.root.querySelector(".practice-notice").textContent;
  assert.ok(note.includes("the tiles show the practice account") && note.includes("Portfolio performance is Live only") && note.includes("the same in Live and Practice"), note);
  assert.ok(!/Paper trading only/i.test(r.root.textContent));
});
check("overview, Practice: no figure is a sum or a comparison of the two accounts: every rupee amount on the page is one field of one account, and the tiles hold only practice fields", async () => {
  const r = await ovPractice(), p = PSTATE.full, live = r.fixture;
  const practiceFields = [p.account.equity, p.account.cash, p.performance.pnl].map((v) => Format.inr(Math.abs(v)));
  for (const amount of rupees(r.slot("tiles").textContent + r.slot("headline").textContent)) assert.ok(practiceFields.includes(amount), amount + " is not a field of the practice state");
  // the sums and differences a mixing page would show appear nowhere
  const mixes = [];
  for (const x of [p.account.equity, p.account.cash, p.performance.pnl]) for (const y of [live.holdings.value, live.holdings.pl, live.holdings.cash, live.state.account.equity, live.state.account.cash]) if (typeof y === "number") mixes.push(x + y, x - y, y - x);
  const all = r.root.textContent.replace(/<wbr>/g, "");
  for (const m of mixes) assert.ok(!all.includes(Format.inr(Math.abs(m))), "a figure mixing the two accounts is shown: " + m);
  assert.ok(!/total of both|both accounts|Live and practice together|combined/i.test(all));
  // no tile, row or sentence holds a practice figure beside a Live one: the practice figures live in the tiles alone
  for (const name of ["needs", "chart", "regime", "investors", "latest", "status", "since"]) for (const f of practiceFields) assert.ok(!r.slot(name).textContent.includes(f), name + " repeats a practice figure");
});
check("overview, Practice: Portfolio performance says Live only in its heading; a chip about the real account says Live account and leads to the Live view; the shared sections are drawn exactly as in Live", async () => {
  const r = await ovPractice(), liveRig = CTX.overviewRig(dir, "overview-live"); await liveRig.page.render(liveRig.root); await CTX.settle();
  const slotOf = (rig, name) => rig.root.querySelector('[data-slot="' + name + '"]');
  assert.strictEqual(r.slot("chart").querySelector("h2").textContent, "Portfolio performance · Live only");
  assert.strictEqual(slotOf(liveRig, "chart").querySelector("h2").textContent, "Portfolio performance");
  for (const shared of ["regime", "investors", "latest", "status"]) assert.strictEqual(r.slot(shared).innerHTML, slotOf(liveRig, shared).innerHTML, shared + " is the same in both accounts");
  assert.deepStrictEqual(r.slot("needs").querySelectorAll("a.ov-chip").map((c) => [c.textContent, c.getAttribute("href")]), [
    ["1 recommendation to look at →", "#research"], ["Live account: 1 holding is down 10% or more →", "#portfolio?account=live"],
    ["Live account: 1 order is waiting for your approval →", "#deals?account=live"], ["1 data source needs you →", "#health"]]);
  assert.deepStrictEqual(slotOf(liveRig, "needs").querySelectorAll("a.ov-chip").map((c) => c.getAttribute("href")), ["#research", "#portfolio", "#deals", "#health"]);
  // the shell leaves a link that names an account as it is written, so the chip really opens the Live view
  const App = require(path.join(dir, "app.js"));
  assert.strictEqual(App.carriedHash("#deals?account=live", "practice"), null); assert.strictEqual(App.accountFor("#deals?account=live"), "live");
  assert.strictEqual(App.carriedHash("#research", "practice"), "#research?account=practice");
  liveRig.page.leave(); r.page.leave();
});
check("overview, Practice: 'practice stops hit' counts the practice account's own stop sales, not the Live state's list", async () => {
  const r = await ovPractice();   // the Live fixture's state has no stop fills; the practice state has one, after the last visit
  assert.ok(r.slot("since").textContent.includes("1 practice stop hit"), r.slot("since").textContent);
  const liveRig = CTX.overviewRig(dir, "overview-live"); await liveRig.page.render(liveRig.root); await CTX.settle();
  assert.ok(!liveRig.root.querySelector('[data-slot="since"]').textContent.includes("practice stop"));
  // the model: the Live state's own list is left out, a practice state that did not load counts none, and the Live result is not changed
  const liveState = {ok: true, data: {stop_fills: [{at: "2026-12-15T04:00:00+00:00"}, {at: "2026-12-15T04:10:00+00:00"}], now: "x"}};
  assert.deepStrictEqual(OverviewModel.withPracticeStops(liveState, {ok: true, data: {stop_fills: [{at: "a"}]}}).data.stop_fills, [{at: "a"}]);
  assert.deepStrictEqual(OverviewModel.withPracticeStops(liveState, {ok: false, status: 0}).data.stop_fills, []);
  assert.strictEqual(liveState.data.stop_fills.length, 2);
  const failed = {ok: false, status: 500, message: "x"}; assert.strictEqual(OverviewModel.withPracticeStops(failed, {ok: true, data: {}}), failed);
  liveRig.page.leave(); r.page.leave();
});
check("overview, Practice: the page asks the practice side for its state once and the Live side for reads only; nothing is sent, and no request goes to a Live sending address", async () => {
  const r = await ovPractice();
  assert.deepStrictEqual(r.kit.calls, [{method: "GET", url: "/demo/api/state"}]);
  assert.deepStrictEqual(r.calls.slice().sort(), ["approvals", "equity", "freshness", "health", "holdings", "integration", "regime", "state"], "the page's own services are all reads");
  assert.strictEqual(r.root.querySelectorAll("button").filter((b) => !["regime-refresh", "mark-seen"].includes(b.getAttribute("data-action")) && !b.hasAttribute("data-retry")).length, 0, "no control but the two reads the page has in Live");
  r.page.leave();
});
check("overview, Practice: a practice state that does not load shows no practice figure and no Live one in its place; the retry asks the practice side again", async () => {
  const kit = CTX.practiceKit(dir); kit.st.status = 500;
  const r = CTX.overviewRig(dir, "overview-live", {account: kit.account, practiceState: kit.practiceState}); await r.page.render(r.root); await CTX.settle();
  const slot = (name) => r.root.querySelector('[data-slot="' + name + '"]');
  const tiles = slot("tiles").querySelectorAll(".metric").map((t) => [t.querySelector(".metric-label").textContent, t.querySelector(".metric-value").textContent, t.querySelector(".metric-sub").textContent]);
  assert.deepStrictEqual(tiles.slice(0, 4), ["Practice account", "Practice cash", "Practice profit or loss", "Practice positions"].map((l) => [l, "Not available", "Could not load the practice account"]));
  assert.ok(!/₹/.test(slot("tiles").textContent), "no money at all: the real account's figures are never shown in their place");
  assert.strictEqual(slot("headline").querySelector("h2").textContent, "Practice account"); assert.ok(slot("headline").querySelector('button[data-retry="ov-headline"]'));
  kit.st.status = 200; slot("headline").querySelector("button[data-retry]").click(); await CTX.settle();
  assert.strictEqual(kit.calls.filter((c) => c.url === "/demo/api/state").length, 2);
  assert.ok(slot("tiles").textContent.includes("₹1,02,204.77") && slot("headline").textContent.includes("Practice account only; Groww is never touched."));
  r.page.leave();
});
check("overview, Practice: an account the engine does not mark as the practice one is never shown as practice money; hostile text in the practice state is not markup", () => {
  const res = (d) => ({ok: true, data: d}), live = res(fx("overview-live").state);
  for (const paper of [false, undefined, null, "true", 1]) {
    const st = CTX.clone(PSTATE.full); st.account.paper = paper;
    const v = OverviewModel.practiceView({practice: res(st), state: live}, NOW);
    assert.deepStrictEqual(v.tiles.slice(0, 4).map((t) => [t.value, t.sub]), [["Not available", "Not supplied"], ["Not available", "Not supplied"], ["Not available", "Not supplied"], ["Not available", "Not supplied"]], String(paper));
  }
  const odd = CTX.clone(PSTATE.full); odd.account.equity = "<img src=x onerror=alert(1)>"; odd.account.cash = null; odd.performance = {pnl: "9", pnl_pct: {}}; odd.positions = "five"; odd.now = "<b>now</b>";
  const v = OverviewModel.practiceView({practice: res(odd), state: live}, NOW);
  assert.deepStrictEqual(v.tiles.slice(0, 4).map((t) => t.value), ["Not available", "Not available", "Not available", "Not available"], "a figure that is not a number is never shown, and nothing is worked out from the others");
  assert.strictEqual(v.line, "Practice account. Practice account only; Groww is never touched.", "a time that is not a time is left out");
  assert.strictEqual(OverviewModel.practiceView({practice: {ok: false, status: 0}, state: live}, NOW).state, "error");
  assert.strictEqual(OverviewModel.practiceView(null, NOW).state, "error");
  // the model reads fields and counts rows: the source holds no arithmetic on a money figure
  const src = fs.readFileSync(path.join(dir, "pages", "overview-model.js"), "utf8"), body = src.slice(src.indexOf("function practiceView("), src.indexOf("function withPracticeStops("));
  assert.ok(body.length > 400 && !/[^=!<>+\-]\s[+\-*\/]\s(?:a|perf|p)\./.test(body) && !/reduce\(|Math\./.test(body), "no sum, difference, product or ratio of account figures");
});
check("overview: the page is drawn again when the account changes, and going back to Live gives the Live markup byte for byte", async () => {
  const kit = CTX.practiceKit(dir), r = CTX.overviewRig(dir, "overview-live", {account: kit.account, practiceState: kit.practiceState});
  kit.env.account = "live"; await r.page.render(r.root); await CTX.settle();
  assert.deepStrictEqual(CTX.mark(CTX.markupOf(r)), CTX_BASE["overview-live"]); assert.deepStrictEqual(kit.calls, [], "Live asks the practice side nothing");
  kit.env.account = "practice"; r.page.leave(); await r.page.render(r.root); await CTX.settle();
  assert.strictEqual(r.root.querySelector('[data-slot="tiles"] .metric-label').textContent, "Practice account"); assert.strictEqual(kit.calls.length, 1);
  kit.env.account = "live"; r.page.leave(); await r.page.render(r.root); await CTX.settle();
  assert.deepStrictEqual(CTX.mark(CTX.markupOf(r)), CTX_BASE["overview-live"], "nothing of the Practice view is left behind");
  assert.ok(!r.root.textContent.includes("Practice cash") && !r.root.querySelector(".practice-notice"));
  r.page.leave();
});

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
