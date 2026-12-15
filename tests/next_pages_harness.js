// Drives the page services and the page loader in trading_agent/ui/next/ under Node, with fakes for the network.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_pages.py.
const assert = require("assert");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const PortfolioService = require(path.join(dir, "services", "portfolio-service.js"));
const MarketService = require(path.join(dir, "services", "market-service.js"));
const Loader = require(path.join(dir, "state", "loader.js"));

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
  await S.holdings(); await S.holdings({refresh: true}); await S.candles("M&M"); await S.refreshFromGroww(); await S.importReport("d.pdf", "QUJD");
  assert.deepStrictEqual(calls, [["GET", "/api/my-portfolio"], ["GET", "/api/my-portfolio?refresh=1"], ["GET", "/api/candles?ticker=M%26M&range=1M"],
    ["POST", "/api/groww/refresh", {}], ["POST", "/api/groww-report", {name: "d.pdf", data: "QUJD"}]]);
});
check("portfolio service: the read routes, one GET each, and refresh only when exactly true", async () => {
  const r = rig(), S = PortfolioService.create(r.Api);
  await S.equityHistory(); await S.sectors(); await S.analysis(); await S.news(); await S.reports();
  for (const o of [undefined, null, {}, {refresh: false}, {refresh: 1}, {refresh: "1"}, "refresh", []]) await S.holdings(o);
  assert.deepStrictEqual(r.calls.slice(0, 5), [["GET", "/api/equity-history"], ["GET", "/api/portfolio-sectors"], ["GET", "/api/portfolio-analysis"],
    ["GET", "/api/portfolio-news"], ["GET", "/api/groww-reports"]]);
  assert.ok(r.calls.slice(5).every((c) => c[0] === "GET" && c[1] === "/api/my-portfolio"), JSON.stringify(r.calls.slice(5)));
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
  for (const s of ["SAMPLE-A", "M&M", "A.B", "a_b", "A".repeat(20), "7"]) await S.candles(s);
  assert.deepStrictEqual(r.calls.map((c) => c[1]), ["SAMPLE-A", "M%26M", "A.B", "a_b", "A".repeat(20), "7"].map((s) => "/api/candles?ticker=" + s + "&range=1M"));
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
  for (const m of ["holdings", "equityHistory", "sectors", "analysis", "news", "reports", "candles", "refreshFromGroww", "importReport"]) assert.strictEqual(typeof PortfolioService[m], "function", m);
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

check("fixtures: asResults makes Loader results, and a failed route becomes {ok: false, status, message}", () => {
  const r = asResults(fx("overview-unlinked"));
  assert.strictEqual(r.approvals.ok, false); assert.strictEqual(r.approvals.status, 403); assert.ok(/Live page/.test(r.approvals.message));
  assert.deepStrictEqual(r.holdings, {ok: true, data: {linked: false}});
  assert.deepStrictEqual(Object.keys(r).sort(), ["approvals", "equity", "freshness", "health", "holdings", "integration", "regime", "state"]);
  for (const n of ["live", "saved", "unlinked"]) for (const [k, v] of Object.entries(asResults(fx("overview-" + n)))) assert.ok(v.ok === true || v.ok === false, n + "." + k);
});

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
