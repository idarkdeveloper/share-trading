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
const KEYS = ["NIFTY50", "NIFTY100", "NIFTY200", "NIFTY500", "NIFTYMIDCAP150", "NIFTYSMALLCAP250", "HOLDINGS", "DEALS", "SP500_US", "FTSE100_UK", "TOPIX100_JP"];

check("screener service: one exact read, the list checked before any request", async () => {
  const f = fakeFetch(200, {rows: []}), S = ScreenerService.create(Api.create({fetch: f}));
  await S.read("NIFTY50");
  for (const k of ["nifty50", "NIFTY50 ", " NIFTY50", "SENSEX", "NIFTY50&x=1", "../state", "", null, undefined, 50, {}, ["NIFTY50"], "HOLDINGS/x", "NIFTY50\n", "NIFTY5O"])
    await assert.rejects(() => S.read(k), (e) => e.status === 0 && e.message === "That is not a list the Screener knows.", String(k));
  assert.deepStrictEqual(f.calls.map((c) => [c.init.method, c.path]), [["GET", "/api/screener?universe=NIFTY50"]]);
});
check("screener service: each of the eleven lists is one GET to its own address", async () => {
  const f = fakeFetch(200, {rows: []}), S = ScreenerService.create(Api.create({fetch: f}));
  for (const k of KEYS) await S.read(k);
  assert.deepStrictEqual(f.calls.map((c) => [c.init.method, c.path]), KEYS.map((k) => ["GET", "/api/screener?universe=" + k]));
  assert.ok(f.calls.every((c) => c.init.body === undefined && c.init.credentials === "same-origin"));
});
check("the screener service has no sending method", () => {
  assert.deepStrictEqual(Object.keys(ScreenerService.create(Api)).sort(), ["MARKETS", "UNIVERSES", "read"]);
  assert.deepStrictEqual(Object.keys(ScreenerService).sort(), ["MARKETS", "UNIVERSES", "create", "read"]);
});
check("screener service: the eleven lists and the four markets are frozen, in today's order", () => {
  const S = ScreenerService.create(Api);
  assert.deepStrictEqual(Array.from(S.UNIVERSES), KEYS);
  assert.ok(Object.isFrozen(S.UNIVERSES) && Object.isFrozen(S.MARKETS));
  assert.deepStrictEqual(S.MARKETS.map((m) => [m.id, m.label, m.exchange]), [["IN", "India", "NSE · BSE"], ["US", "US", "NYSE · Nasdaq"], ["UK", "UK", "LSE"], ["JP", "Japan", "Tokyo"]]);
  assert.deepStrictEqual(Array.from(S.MARKETS[0].lists), KEYS.slice(0, 8));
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

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn), t.ms); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
