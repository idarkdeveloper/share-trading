// Drives the Replay page's Api client allow-list and its service in trading_agent/ui/next/ under Node, with fakes for the network.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_replay.py. Invented names only.
const assert = require("assert");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const Api = require(path.join(dir, "services", "api-client.js"));
const ReplayService = require(path.join(dir, "services", "replay-service.js"));

const failures = []; let n = 0;
const pending = [];
function check(name, fn) { n++; pending.push({name, fn}); }
const LIMIT_MS = 5000;
let finished = false;
process.on("exit", () => { if (!finished) { failures.push("harness stopped before every check finished (a check never settled)"); console.log(JSON.stringify({n, failures})); process.exitCode = 1; } });
function withLimit(p) {
  let timer;
  const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("did not finish within " + LIMIT_MS + " ms")), LIMIT_MS); });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}
// a client double that records every call; create(opts) records the time limit asked for and gives back the same double
function rig(answer) {
  const calls = [], limits = [];
  const client = {
    get: (p) => (calls.push(["GET?", p]), Promise.resolve({})),
    post: (p, b) => (calls.push(["POST?", p, b]), Promise.resolve({})),
    replayGet: (p) => (calls.push(["GET", p]), Promise.resolve(answer === undefined ? {} : answer)),
    replayPost: (p, b) => (calls.push(["POST", p, b]), Promise.resolve(answer === undefined ? {} : answer)),
    create: (o) => (limits.push(o && o.timeoutMs), client)
  };
  return {calls, limits, Api: client};
}
// a fetch double: records every request and answers with the given status and body
function fakeFetch(status, body) {
  const f = (url, opts) => { f.calls.push([url, opts]); return Promise.resolve({ok: status >= 200 && status < 300, status, text: () => Promise.resolve(typeof body === "string" ? body : JSON.stringify(body))}); };
  f.calls = []; return f;
}
const ACTIONS = ["step", "order", "auto-stop", "end", "ask", "tool"];
const refused = (e) => e && e.status === 0 && typeof e.message === "string" && e.message.length > 0;

check("replay posts: the seven forms only, anything else sends nothing", async () => {
  const f = fakeFetch(200, {ok: true}), A = Api.create({fetch: f});
  for (const a of ACTIONS) await A.replayPost("/replay/api/trial/sample-one/" + a, {});
  await A.replayPost("/replay/api/trials", {});
  assert.strictEqual(f.calls.length, 7);
  for (const p of ["/replay/api/trial/sample-one/order/", "/replay/api/trial/sample-one/ORDER", "/replay/api/trial/sample-one/order?x=1",
                   "/replay/api/trial/../order", "/replay/api/trial/a%2fb/order", "/replay/api/trial/Sample/order", "/replay/api/trial/" + "a".repeat(41) + "/order",
                   "/replay/api/trial/sample-one/lookup", "/replay/api/job/1", "/api/order", "/api/kill-switch", "/api/approvals/approve", "/api/settings",
                   "//evil.example/replay/api/trials", "http://x/replay/api/trials", "/replay/api/trials/", " /replay/api/trials", "/replay/api/trial/sample-one/step\n",
                   "/replay/api/trial//order", "/replay/api/trial/sample-one", "/replay/api/trial/sample-one/", "/replay/api/trial/sample-one/order/extra",
                   "/replay/api/trial/sample-one/order#x", "/replay/api/trial/sample-one/order\\", "/replay/api/trial/sample-one/orde", "/replay/api/trial/sample-one/orders",
                   "/replay/api/trials?x=1", "/replay/api/trials%00", "/replay/api/trial/-/", "/replay/api/trial/sample one/order", "replay/api/trials", "/replay/api", "/replay/api/",
                   "/replay/api/trial/sample-one/tools", "/replay/api/trial/sample-one/deals", "/replay/api/trial/sample-one/deals-summary", "/replay/api/meta", "/replay", "/replay/", "", null, undefined, 7, {}])
    await assert.rejects(() => A.replayPost(p, {}), refused, String(p));
  assert.strictEqual(f.calls.length, 7, "nothing more was sent");
  // the slug rule is the engine's: 1 to 40 of a-z 0-9 -
  await A.replayPost("/replay/api/trial/" + "a".repeat(40) + "/end", {}); await A.replayPost("/replay/api/trial/0-9/end", {});
  assert.strictEqual(f.calls.length, 9);
  await assert.rejects(() => A.replayPost("/replay/api/trial/sample-one/step", null), refused);
  await assert.rejects(() => A.replayPost("/replay/api/trial/sample-one/step", [1]), refused);
  await assert.rejects(() => A.replayPost("/replay/api/trial/sample-one/step", "x"), refused);
  assert.strictEqual(f.calls.length, 9);
});
check("replay posts: the request is the same-origin JSON POST the six-path posts make", async () => {
  const f = fakeFetch(202, {id: 3}), A = Api.create({fetch: f});
  assert.deepStrictEqual(await A.replayPost("/replay/api/trials", {name: "Sample replay one"}), {id: 3});
  const [url, init] = f.calls[0];
  assert.strictEqual(url, "/replay/api/trials"); assert.strictEqual(init.method, "POST"); assert.strictEqual(init.credentials, "same-origin");
  assert.strictEqual(init.redirect, "error"); assert.strictEqual(init.cache, "no-store"); assert.strictEqual(init.headers["Content-Type"], "application/json");
  assert.strictEqual(init.body, JSON.stringify({name: "Sample replay one"}));
});
check("replay posts: a failure is {status, message} with the server's own words, and is never retried", async () => {
  const f = fakeFetch(409, {error: "A replay step is running for this replay; try again when it finishes."}), A = Api.create({fetch: f});
  await assert.rejects(() => A.replayPost("/replay/api/trial/sample-one/step", {by: "week"}), (e) => e.status === 409 && e.message.startsWith("A replay step is running"));
  assert.strictEqual(f.calls.length, 1);
  const g = fakeFetch(500, "<html>"), B = Api.create({fetch: g});
  await assert.rejects(() => B.replayPost("/replay/api/trials", {}), (e) => e.status === 500 && /answered with an error \(500\)/.test(e.message));
  const slow = Api.create({fetch: () => new Promise(() => {}), timeoutMs: 20});
  await assert.rejects(() => slow.replayPost("/replay/api/trial/sample-one/ask", {}), (e) => e.status === 0 && /did not answer in time/.test(e.message));
});
check("replay reads: only the exact read patterns, and the six-path client refuses every replay address", async () => {
  const f = fakeFetch(200, {ok: 1}), A = Api.create({fetch: f});
  const good = ["/replay/api/meta", "/replay/api/trials", "/replay/api/job/12", "/replay/api/trial/sample-one", "/replay/api/trial/sample-one/lookup?ticker=SAMPLE-A&news=0",
                "/replay/api/trial/sample-one/news?ticker=SAMPLE-A", "/replay/api/trial/sample-one/deals?days=30", "/replay/api/trial/sample-one/deals-summary",
                "/replay/api/trial/sample-one/size?ticker=SAMPLE-A&risk_pct=1&max_pct=10", "/replay/api/trial/sample-one/cost?amount=25000", "/replay/api/trial/sample-one/tools"];
  for (const p of good) await A.replayGet(p);
  assert.strictEqual(f.calls.length, good.length);
  for (const [, init] of f.calls) assert.strictEqual(init.method, "GET");
  for (const p of ["/replay/api/trial/sample-one/order", "/replay/api/trial/sample-one/step", "/replay/api/trial/sample-one/end", "/replay/api/trial/sample-one/ask", "/replay/api/trial/sample-one/tool",
                   "/replay/api/trial/sample-one/auto-stop", "/replay/api/job/0", "/replay/api/job/01", "/replay/api/job/1234567890", "/replay/api/job/", "/replay/api/job/1/x", "/replay/api/trial/../meta",
                   "/replay/api/trial/a%2fb", "/replay/api/trial/sample-one/lookup?ticker=%2e%2e", "/replay/api/trial/sample-one/lookup?a=%2f", "/replay/api/trial/sample-one/lookup?ticker=a b",
                   "/replay/api/trial/sample-one/lookup?ticker=a#b", "/replay/api/trial/sample-one/lookup?ticker=a;b", "/replay/api/trial/Sample/lookup", "/replay/api/trial/sample-one/lookup/", "/replay/api/trials/",
                   "/replay/api/meta\n", "//replay/api/meta", "http://x/replay/api/meta", "/api/state", "/api/orders", "/api/approvals", "/replay/api/trial/sample-one/lookup?x=1\n", "/replay/api/trial/sample-one/lookup?ticker=%00"])
    await assert.rejects(() => A.replayGet(p), refused, p);
  assert.strictEqual(f.calls.length, good.length, "nothing more was sent");
  const g = fakeFetch(200, {}), B = Api.create({fetch: g});
  for (const p of good) { await assert.rejects(() => B.get(p), refused, "get " + p); await assert.rejects(() => B.post(p, {}), refused, "post " + p); }
  await assert.rejects(() => B.post("/replay/api/trials", {}), refused);
  assert.strictEqual(g.calls.length, 0);
});
check("the six-path list is untouched: the six still send, a seventh does not, and the replay list is not reachable from outside", async () => {
  const f = fakeFetch(200, {ok: true}), A = Api.create({fetch: f});
  for (const p of ["/api/kill-switch", "/api/groww/refresh", "/api/groww-report", "/api/approvals/review", "/api/approvals/approve", "/api/approvals/reject"]) await A.post(p, {});
  assert.strictEqual(f.calls.length, 6);
  for (const p of ["/api/order", "/api/settings", "/api/approvals/enable", "/api/kill-switch/", "/api/kill-switch?x=1", "/api/practice/sell", "/replay/api/trials"]) await assert.rejects(() => A.post(p, {}), refused, p);
  await assert.rejects(() => A.get("/replay/api/meta"), refused);
  assert.strictEqual(f.calls.length, 6);
  assert.ok(Object.isFrozen(Api) && Object.isFrozen(A));
  assert.deepStrictEqual(Object.keys(A).sort(), ["get", "post", "replayGet", "replayPost"]);
  assert.deepStrictEqual(Object.keys(Api).sort(), ["TIMEOUT_MS", "create", "get", "post", "replayGet", "replayPost"]);
  assert.strictEqual(Api.REPLAY_ACTIONS, undefined); assert.strictEqual(Api.POST_PATHS, undefined); assert.strictEqual(Api.REPLAY_CREATE, undefined);
});
check("replay service: exact literals, arguments checked before any request", async () => {
  const r = rig(), S = ReplayService.create(r.Api);
  await S.step("sample-one", "month");
  await assert.rejects(() => S.step("Sample One", "month"), refused);
  await assert.rejects(() => S.order("sample-one", {symbol: "SAMPLE-A", side: "buy", notional: 1000, qty: 2}), refused);
  await assert.rejects(() => S.tool("sample-one", "screen", 3), refused);
  assert.deepStrictEqual(r.calls, [["POST", "/replay/api/trial/sample-one/step", {by: "month"}]]);
});
check("replay service: the seven sends, each with the named fields only", async () => {
  const r = rig({id: 1}), S = ReplayService.create(r.Api);
  await S.start({name: "Sample replay one", start: "2021-03-15", cash: 100000, universe: "NIFTYMIDCAP150", top: 10, dividends: "reinvest", extra: "x", __proto__: {y: 1}});
  await S.step("sample-one", "week"); await S.step("sample-one", "year");
  await S.order("sample-one", {symbol: "sample-a", side: "buy", notional: 5000, price: 1, extra: 1});
  await S.order("sample-one", {symbol: "SAMPLE-B", side: "sell", qty: 3});
  await S.autoStop("sample-one", true); await S.autoStop("sample-one", false);
  await S.end("sample-one");
  await S.ask("sample-one", null); await S.ask("sample-one", "sample-c");
  await S.tool("sample-one", "signal_lab", 3); await S.tool("sample-one", "factor_backtest", 5);
  assert.deepStrictEqual(r.calls, [
    ["POST", "/replay/api/trials", {name: "Sample replay one", start: "2021-03-15", cash: 100000, universe: "NIFTYMIDCAP150", top: 10, dividends: "reinvest"}],
    ["POST", "/replay/api/trial/sample-one/step", {by: "week"}], ["POST", "/replay/api/trial/sample-one/step", {by: "year"}],
    ["POST", "/replay/api/trial/sample-one/order", {symbol: "SAMPLE-A", side: "buy", notional: 5000}],
    ["POST", "/replay/api/trial/sample-one/order", {symbol: "SAMPLE-B", side: "sell", qty: 3}],
    ["POST", "/replay/api/trial/sample-one/auto-stop", {on: true}], ["POST", "/replay/api/trial/sample-one/auto-stop", {on: false}],
    ["POST", "/replay/api/trial/sample-one/end", {}],
    ["POST", "/replay/api/trial/sample-one/ask", {}], ["POST", "/replay/api/trial/sample-one/ask", {ticker: "SAMPLE-C"}],
    ["POST", "/replay/api/trial/sample-one/tool", {kind: "signal_lab", years: 3}], ["POST", "/replay/api/trial/sample-one/tool", {kind: "factor_backtest", years: 5}]
  ]);
});
check("replay service: every bad argument is refused with {status: 0, message} and no request", async () => {
  const r = rig(), S = ReplayService.create(r.Api);
  const bad = [
    () => S.step("sample-one", "day"), () => S.step("sample-one", "Month"), () => S.step("sample-one", undefined), () => S.step("", "week"), () => S.step("a".repeat(41), "week"), () => S.step("a/b", "week"), () => S.step("..", "week"),
    () => S.order("sample-one", {symbol: "SAMPLE-A", side: "hold", qty: 1}), () => S.order("sample-one", {symbol: "SAMPLE-A", side: "buy"}), () => S.order("sample-one", {symbol: "SAMPLE-A", side: "buy", qty: 0}),
    () => S.order("sample-one", {symbol: "SAMPLE-A", side: "buy", qty: -1}), () => S.order("sample-one", {symbol: "SAMPLE-A", side: "buy", qty: NaN}), () => S.order("sample-one", {symbol: "SAMPLE-A", side: "buy", notional: Infinity}),
    () => S.order("sample-one", {symbol: "SAMPLE-A", side: "buy", notional: "100"}), () => S.order("sample-one", {symbol: "A/B", side: "buy", qty: 1}), () => S.order("sample-one", {symbol: ".A", side: "buy", qty: 1}),
    () => S.order("sample-one", {symbol: "A".repeat(21), side: "buy", qty: 1}), () => S.order("sample-one", {symbol: "A B", side: "buy", qty: 1}), () => S.order("sample-one", {symbol: "", side: "buy", qty: 1}),
    () => S.order("sample-one", null), () => S.order("sample-one", {symbol: "SAMPLE-A", side: "buy", qty: 1, notional: 1}),
    () => S.autoStop("sample-one", "on"), () => S.autoStop("sample-one", 1), () => S.autoStop("sample-one", undefined),
    () => S.ask("sample-one", "a/b"), () => S.ask("sample-one", ".."), () => S.ask("sample-one", "x".repeat(21)), () => S.ask("sample-one", 5),
    () => S.tool("sample-one", "signal_lab", 0), () => S.tool("sample-one", "signal_lab", 6), () => S.tool("sample-one", "signal_lab", 2.5), () => S.tool("sample-one", "signal_lab", "3"), () => S.tool("sample-one", "signal_lab", NaN),
    () => S.tool("sample-one", "Signal_Lab", 3), () => S.tool("sample-one", undefined, 3),
    () => S.start(null), () => S.start({name: 1, start: "2021-03-15", cash: 1, universe: "X", top: 1, dividends: "cash"}), () => S.start({name: "a", start: "2021-03-15", cash: NaN, universe: "X", top: 1, dividends: "cash"}),
    () => S.start({name: "a", start: "2021-03-15", cash: 1, universe: "X", top: 1.5, dividends: "cash"}), () => S.start({name: "a", start: "2021-03-15", cash: 1, universe: "X", top: 1, dividends: "all"}),
    () => S.end("Sample"), () => S.end(null),
    () => S.trial("Sample"), () => S.trial("a/b"), () => S.tools("../x"), () => S.dealsSummary("x y"),
    () => S.job(0), () => S.job(-1), () => S.job(1.5), () => S.job("1"), () => S.job(1e10), () => S.job(NaN),
    () => S.lookup("sample-one", "a/b"), () => S.lookup("sample-one", ".."), () => S.lookup("sample-one", "A".repeat(21)), () => S.lookup("sample-one", "A B"), () => S.lookup("sample-one", ""), () => S.lookup("sample-one", "a b c"),
    () => S.news("sample-one", "../../state"), () => S.news("sample-one", " "),
    () => S.deals("sample-one", {days: 0}), () => S.deals("sample-one", {days: 121}), () => S.deals("sample-one", {days: 1.5}), () => S.deals("sample-one", {days: 30, ticker: "a/b"}),
    () => S.size("sample-one", "a/b", 1, 10), () => S.size("sample-one", "SAMPLE-A", 0, 10), () => S.size("sample-one", "SAMPLE-A", 1, 101), () => S.size("sample-one", "SAMPLE-A", NaN, 10), () => S.size("sample-one", "SAMPLE-A", "1", 10),
    () => S.cost("sample-one", 0), () => S.cost("sample-one", -5), () => S.cost("sample-one", NaN), () => S.cost("sample-one", Infinity), () => S.cost("sample-one", 1e11), () => S.cost("sample-one", "25000")
  ];
  for (let i = 0; i < bad.length; i++) await assert.rejects(bad[i], refused, "bad #" + i + ": " + String(bad[i]));
  assert.deepStrictEqual(r.calls, []);
});
check("replay service: every read is an exact REPLAY_READ form, news is off by default, days default to 30, and a ticker with & is encoded", async () => {
  const r = rig(), S = ReplayService.create(r.Api);
  await S.meta(); await S.trials(); await S.job(7); await S.trial("sample-one");
  await S.lookup("sample-one", "sample-a"); await S.lookup("sample-one", "SAMPLE-A", {news: true}); await S.lookup("sample-one", "M&M", {news: false});
  await S.news("sample-one", "SAMPLE-A"); await S.deals("sample-one"); await S.deals("sample-one", {days: 90, ticker: "bajaj-auto"}); await S.deals("sample-one", {ticker: "M&M"});
  await S.dealsSummary("sample-one"); await S.size("sample-one", "SAMPLE-A", 1, 10); await S.size("sample-one", "SAMPLE-A", 0.5, 7.5); await S.cost("sample-one", 25000); await S.tools("sample-one");
  assert.deepStrictEqual(r.calls.map((c) => c[1]), [
    "/replay/api/meta", "/replay/api/trials", "/replay/api/job/7", "/replay/api/trial/sample-one",
    "/replay/api/trial/sample-one/lookup?ticker=SAMPLE-A&news=0", "/replay/api/trial/sample-one/lookup?ticker=SAMPLE-A&news=1", "/replay/api/trial/sample-one/lookup?ticker=M%26M&news=0",
    "/replay/api/trial/sample-one/news?ticker=SAMPLE-A", "/replay/api/trial/sample-one/deals?days=30", "/replay/api/trial/sample-one/deals?days=90&ticker=BAJAJ-AUTO", "/replay/api/trial/sample-one/deals?days=30&ticker=M%26M",
    "/replay/api/trial/sample-one/deals-summary", "/replay/api/trial/sample-one/size?ticker=SAMPLE-A&risk_pct=1&max_pct=10", "/replay/api/trial/sample-one/size?ticker=SAMPLE-A&risk_pct=0.5&max_pct=7.5",
    "/replay/api/trial/sample-one/cost?amount=25000", "/replay/api/trial/sample-one/tools"]);
  assert.ok(r.calls.every((c) => c[0] === "GET"), "reads only");
  // and every one of them passes the real client's pattern
  const f = fakeFetch(200, {}), real = ReplayService.create(Api.create({fetch: f}));
  await real.meta(); await real.trials(); await real.job(7); await real.trial("sample-one"); await real.lookup("sample-one", "M&M"); await real.deals("sample-one", {ticker: "M&M"}); await real.size("sample-one", "SAMPLE-A", 0.5, 7.5); await real.cost("sample-one", 25000);
  assert.strictEqual(f.calls.length, 8);
});
check("replay service: the time limits are 30 s for trial, lookup, order, auto-stop and end, 60 s for news, deals and the deals summary, 120 s for ask, 15 s for the rest", async () => {
  const r = rig(), S = ReplayService.create(r.Api), at = async (fn) => { r.limits.length = 0; await fn(); return r.limits.slice(); };
  assert.deepStrictEqual(await at(() => S.trial("sample-one")), [30000]);
  assert.deepStrictEqual(await at(() => S.lookup("sample-one", "SAMPLE-A")), [30000]);
  assert.deepStrictEqual(await at(() => S.news("sample-one", "SAMPLE-A")), [60000]);
  assert.deepStrictEqual(await at(() => S.deals("sample-one")), [60000]);
  assert.deepStrictEqual(await at(() => S.dealsSummary("sample-one")), [60000]);
  assert.deepStrictEqual(await at(() => S.order("sample-one", {symbol: "SAMPLE-A", side: "buy", qty: 1})), [30000]);
  assert.deepStrictEqual(await at(() => S.autoStop("sample-one", true)), [30000]);
  assert.deepStrictEqual(await at(() => S.end("sample-one")), [30000]);
  assert.deepStrictEqual(await at(() => S.ask("sample-one", null)), [120000]);
  for (const fn of [() => S.meta(), () => S.trials(), () => S.job(1), () => S.size("sample-one", "SAMPLE-A", 1, 10), () => S.cost("sample-one", 5), () => S.tools("sample-one"),
                    () => S.start({name: "a", start: "2021-03-15", cash: 1, universe: "X", top: 1, dividends: "cash"}), () => S.step("sample-one", "week"), () => S.tool("sample-one", "signal_lab", 3)])
    assert.deepStrictEqual(await at(fn), [], "the client's own 15 s: no other client is made");
});
check("replay service: it offers exactly these calls and the answer comes back as it is, with no retry", async () => {
  const S = ReplayService.create(rig().Api);
  assert.deepStrictEqual(Object.keys(S).sort(), ["ask", "autoStop", "cost", "deals", "dealsSummary", "end", "job", "lookup", "meta", "news", "order", "size", "start", "step", "tool", "tools", "trial", "trials"]);
  const answer = {id: 4, ok: null}, r = rig(answer), T = ReplayService.create(r.Api);
  assert.strictEqual(await T.step("sample-one", "week"), answer); assert.strictEqual(r.calls.length, 1);
  let calls = 0; const err = {status: 409, message: "A replay step is running for this replay; try again when it finishes."};
  const U = ReplayService.create({replayGet: () => (calls++, Promise.reject(err)), replayPost: () => (calls++, Promise.reject(err))});
  await assert.rejects(() => U.step("sample-one", "week"), (e) => e === err); await assert.rejects(() => U.trial("sample-one"), (e) => e === err);
  assert.strictEqual(calls, 2, "no retry");
});
check("replay service: the default instance uses the shell's own client", async () => {
  assert.strictEqual(typeof ReplayService.step, "function"); assert.strictEqual(typeof ReplayService.start, "function"); assert.strictEqual(typeof ReplayService.create, "function");
  assert.strictEqual(ReplayService.create(rig().Api).create, undefined, "create is the factory only");
  await assert.rejects(() => ReplayService.step("Sample", "week"), refused);
});

// ======================= task 3: the Replay home (the job poller, the model, the page) ==========================================================================
const fs = require("fs");
const Format = require(path.join(dir, "components", "format.js"));
Format.requireClock(true);   // a time label made with no clock (undefined) fails the harness; only an explicit null means "no clock: the full date"
const Loader = require(path.join(dir, "state", "loader.js"));
const Address = require(path.join(dir, "state", "address.js"));
const ReplayJobs = require(path.join(dir, "pages", "replay-jobs.js"));
const ReplayModel = require(path.join(dir, "pages", "replay-model.js"));
const ReplayPage = require(path.join(dir, "pages", "replay.js"));
const hx = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "replay-home.json"), "utf8"));
const clone = (v) => JSON.parse(JSON.stringify(v));
const NOW = Date.parse("2026-12-15T05:00:30Z");   // 10:30 IST, when the fixtures were made
const res = (v) => (v && v.__error ? {ok: false, status: v.__error.status, message: v.__error.message} : {ok: true, data: v});
const rejection = (v) => ({status: v.__error.status, message: v.__error.message});
const flush = () => new Promise((r) => setImmediate(r));
const flushN = async (k) => { for (let i = 0; i < (k || 6); i++) await flush(); };

// fake timers: a timer runs only when the test says so, so the poll's pace is a fact the test can read
function fakeTimers() {
  const q = []; let id = 0;
  return {q, set: (fn, ms) => { q.push({id: ++id, fn, ms, on: true}); return id; }, clear: (h) => { const t = q.find((x) => x.id === h); if (t) t.on = false; },
    live: () => q.filter((t) => t.on), next: async () => { const t = q.find((x) => x.on); if (!t) return false; t.on = false; t.fn(); await flushN(); return true; },
    runAll: async (max) => { let k = 0; while (k < (max || 60) && (await (async () => { const t = q.find((x) => x.on); if (!t) return false; t.on = false; t.fn(); await flushN(); return true; })())) k++; return k; }};
}
const FAILED_AWAY = "The job the page was following is not this one; reload the replay.", LOST = "Lost contact with the dashboard; reload the page";
function watchRig(job, answers, over) {
  const T = fakeTimers(), reads = [], progress = []; let i = 0;
  const read = (id) => { reads.push(id); const a = answers[Math.min(i++, answers.length - 1)]; return a instanceof Error || (a && a.__reject) ? Promise.reject(a.__reject || a) : Promise.resolve(a); };
  const w = ReplayJobs.watch(Object.assign({job, kind: "replay_create", read, setTimeout: T.set, clearTimeout: T.clear, onProgress: (t) => progress.push(t)}, over || {}));
  return {T, reads, progress, w};
}
const settled = (p) => Promise.race([p.then((v) => ({v})), new Promise((r) => setTimeout(() => r(null), 25))]);

// ---- the job poller ----------------------------------------------------------------------------------------------------------------------------------
check("a refused job is never polled", async () => {
  const reads = [];
  const w = ReplayJobs.watch({job: hx.create_refused, kind: "replay_create", read: (id) => (reads.push(id), Promise.resolve({})), setTimeout: setTimeout, clearTimeout: clearTimeout});
  const j = await w.done; assert.strictEqual(j.ok, false); assert.strictEqual(j.message, hx.create_refused.message); await flushN(); assert.deepStrictEqual(reads, []);
  const T = fakeTimers(); const w2 = ReplayJobs.watch({job: hx.create_refused, kind: "replay_create", read: (id) => (reads.push(id), Promise.resolve({})), setTimeout: T.set, clearTimeout: T.clear});
  await w2.done; assert.strictEqual(T.q.length, 0, "no timer is set for a refusal"); assert.deepStrictEqual(reads, []);
});
check("a job that is already finished is answered at once, with no read; a refusal is checked before the time it finished", async () => {
  for (const j of [hx.create_done, hx.create_failed, hx.create_bad_start, {id: 9, kind: "replay_create", ok: false, finished_at: null, message: "x"}, {id: 9, kind: "replay_create", ok: null, finished_at: "2026-12-15T03:30:20+00:00", message: "y"}]) {
    const r = watchRig(j, [{}]); const v = await r.w.done; assert.strictEqual(v, j, JSON.stringify(j)); assert.deepStrictEqual(r.reads, []); assert.strictEqual(r.T.q.length, 0);
  }
});
check("a running job is read until it finishes: the page's own progress words, one read at a time, 1 s apart", async () => {
  const run = hx.create_job, mid = Object.assign({}, run, {message: "Loading NIFTYMIDCAP150 membership and prices…"}), done = Object.assign({}, hx.create_done, {id: run.id, started_at: run.started_at});
  const r = watchRig(run, [mid, Object.assign({}, run, {message: ""}), done]);
  await flushN(); assert.deepStrictEqual(r.reads, [run.id], "the first read is at once"); assert.deepStrictEqual(r.progress, ["Loading NIFTYMIDCAP150 membership and prices…"]);
  assert.deepStrictEqual(r.T.live().map((t) => t.ms), [1000]);
  await r.T.next(); assert.deepStrictEqual(r.reads, [run.id, run.id]); assert.deepStrictEqual(r.progress, ["Loading NIFTYMIDCAP150 membership and prices…", "Working…"]);
  await r.T.next(); const v = await r.w.done; assert.strictEqual(v, done); assert.deepStrictEqual(r.reads, [run.id, run.id, run.id]); assert.strictEqual(r.T.live().length, 0);
  await flushN(); assert.strictEqual(r.T.q.length, 2, "no timer after the end");
});
check("a poll answer that is another job's is never reported: a different kind, a different id, a different start", async () => {
  const run = hx.create_job;
  for (const other of [Object.assign({}, hx.create_done, {id: run.id, kind: "replay_step"}), Object.assign({}, hx.create_done, {id: run.id, kind: "signal_lab"}), Object.assign({}, hx.create_done, {id: run.id + 1}),
                       Object.assign({}, hx.create_done, {id: run.id, started_at: "2026-12-15T03:31:59+00:00"}), Object.assign({}, hx.create_done, {id: String(run.id)}), Object.assign({}, hx.create_done, {id: run.id, kind: undefined}),
                       Object.assign({}, hx.create_failed, {id: run.id, kind: "replay_step"})]) {
    const r = watchRig(run, [other]); const v = await r.w.done;
    assert.deepStrictEqual(v, {ok: false, message: FAILED_AWAY}, JSON.stringify(other)); assert.notStrictEqual(v, other); assert.strictEqual(r.T.live().length, 0, "it stops"); assert.strictEqual(r.reads.length, 1);
  }
});
check("a poll answer that says ok false is a refusal and is never followed, whether or not it carries a finish time", async () => {
  const run = hx.create_job;
  const r = watchRig(run, [Object.assign({}, run, {ok: false, message: "x"})]); const v = await r.w.done; assert.strictEqual(v.ok, false); assert.strictEqual(v.message, "x"); assert.strictEqual(r.T.live().length, 0);
});
check("five failed reads in a row: the old page's words; a good read in between starts the count again; a failed read is tried again after 2 s", async () => {
  const run = hx.create_job, bad = {__reject: rejection(hx.job_missing)};
  const r = watchRig(run, [bad]); await flushN(); assert.deepStrictEqual(r.T.live().map((t) => t.ms), [2000]);
  for (let i = 0; i < 3; i++) await r.T.next(); assert.strictEqual(r.reads.length, 4); assert.strictEqual((await settled(r.w.done)), null, "four failures: still trying");
  await r.T.next(); assert.deepStrictEqual(await r.w.done, {ok: false, message: LOST}); assert.strictEqual(r.reads.length, 5); assert.strictEqual(r.T.live().length, 0);
  const mixed = watchRig(run, [bad, bad, bad, bad, run, bad, bad, bad, bad, run, Object.assign({}, hx.create_done, {id: run.id, started_at: run.started_at})]);
  await flushN(); await mixed.T.runAll(); const v = await mixed.w.done; assert.strictEqual(v.ok, true); assert.strictEqual(mixed.reads.length, 11);
  const odd = watchRig(run, [null, "x", [1], 5]); await flushN(); await odd.T.runAll(); assert.deepStrictEqual(await odd.w.done, {ok: false, message: LOST}, "an answer that is not a job counts as a failed read");
});
check("cancel(): no more reads, no timer left, the promise never settles, and an answer already on its way draws nothing and sets no timer", async () => {
  const run = hx.create_job; let landed; const T = fakeTimers(), reads = [];
  const w = ReplayJobs.watch({job: run, kind: "replay_create", read: (id) => { reads.push(id); return new Promise((r) => { landed = r; }); }, setTimeout: T.set, clearTimeout: T.clear, onProgress: () => { throw new Error("late progress"); }});
  await flushN(); assert.strictEqual(reads.length, 1); w.cancel(); landed(Object.assign({}, hx.create_done, {id: run.id, started_at: run.started_at})); await flushN();
  assert.strictEqual(T.live().length, 0); assert.strictEqual(await settled(w.done), null); assert.strictEqual(reads.length, 1);
  const r2 = watchRig(run, [run]); await flushN(); assert.strictEqual(r2.T.live().length, 1); r2.w.cancel(); assert.strictEqual(r2.T.live().length, 0); await r2.T.runAll(); assert.strictEqual(r2.reads.length, 1); assert.strictEqual(await settled(r2.w.done), null);
  const r3 = ReplayJobs.watch({job: hx.create_job, kind: "replay_create", read: () => new Promise(() => {}), setTimeout: T.set, clearTimeout: T.clear}); r3.cancel(); assert.strictEqual(await settled(r3.done), null, "cancelled before it answered: never settles");
});
check("the poller refuses what is not a job: no id, a wrong kind in the first answer, no read function", async () => {
  for (const j of [null, undefined, "x", [], {}, {kind: "replay_create"}, {id: 0, kind: "replay_create"}, {id: 1.5, kind: "replay_create"}, {id: 5, kind: "replay_step", ok: null}, {id: 5, ok: null}]) {
    const r = watchRig(j, [{}]); const v = await r.w.done; assert.strictEqual(v.ok, false, JSON.stringify(j)); assert.strictEqual(r.reads.length, 0); assert.strictEqual(r.T.q.length, 0);
  }
  const v = await ReplayJobs.watch({job: hx.create_job, kind: "replay_create", setTimeout: setTimeout, clearTimeout: clearTimeout}).done; assert.strictEqual(v.ok, false);
});
check("the poller, fuzzed: a few thousand random answer sequences never report another job's result, never read after an end, never read a refusal", async () => {
  let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff), pick = (a) => a[Math.floor(rnd() * a.length)];
  const KIND = "replay_create", T0 = "2026-12-15T03:30:19+00:00", foreign = new Set();
  const mk = (o) => { const j = Object.assign({id: 5, kind: KIND, started_at: T0, finished_at: null, ok: null, message: "m", result: null}, o); return j; };
  let ran = 0;
  for (let n = 0; n < 3000; n++) {
    // the job the page started: refused, finished, running, or the wrong kind
    const first = pick(["running", "running", "running", "running", "refused", "finished", "other-kind", "refused-no-finish"]);
    const job = first === "refused" ? mk({ok: false, finished_at: T0, message: "A replay step is still running"}) : first === "finished" ? mk({ok: pick([true, false]), finished_at: "2026-12-15T03:30:25+00:00", result: {slug: "sample-replay-one"}})
      : first === "other-kind" ? mk({kind: pick(["replay_step", "signal_lab", "replay_tool"])}) : first === "refused-no-finish" ? mk({ok: false}) : mk({});
    const len = 1 + Math.floor(rnd() * 9), answers = [];
    for (let k = 0; k < len; k++) {
      const c = pick(["mine-running", "mine-running", "mine-done", "mine-failed", "other-kind", "other-id", "other-start", "refused-same-id", "reject", "garbage"]);
      let a;
      if (c === "mine-running") a = mk({message: pick(["", "a", "<b>x</b>"])});
      else if (c === "mine-done") a = mk({ok: true, finished_at: "2026-12-15T03:31:00+00:00", result: {slug: "sample-replay-one"}});
      else if (c === "mine-failed") a = mk({ok: false, finished_at: "2026-12-15T03:31:00+00:00", message: "failed"});
      else if (c === "other-kind") { a = mk({kind: pick(["replay_step", "signal_lab", "backtest", "replay_tool", ""]), ok: pick([true, false, null]), finished_at: pick([null, "2026-12-15T03:31:00+00:00"])}); foreign.add(a); }
      else if (c === "other-id") { a = mk({id: pick([4, 6, 50, "5", null]), ok: pick([true, false, null]), finished_at: pick([null, "2026-12-15T03:31:00+00:00"])}); foreign.add(a); }
      else if (c === "other-start") { a = mk({started_at: pick(["2026-12-15T03:30:20+00:00", "2026-12-14T03:30:19+00:00", null, 5]), ok: pick([true, false, null]), finished_at: pick([null, "2026-12-15T03:31:00+00:00"])}); foreign.add(a); }
      else if (c === "refused-same-id") { a = mk({ok: false, finished_at: T0, started_at: T0, message: "A replay step is still running"}); }
      else if (c === "reject") a = {__reject: {status: pick([0, 404, 500]), message: "no such job"}};
      else a = pick([null, "x", [], 7, {}, {id: 5}]);
      answers.push(a);
    }
    const r = watchRig(job, answers); await flushN(3); await r.T.runAll(40);
    const v = await settled(r.w.done); ran++;
    // an end is always one of: the job's own finished answer, a refusal as given, or one of the poller's two own failures
    if (v === null) { assert.ok(r.T.live().length >= 0); continue; }
    const out = v.v, own = out && out.id === job.id && out.kind === KIND && out.started_at === job.started_at;
    assert.ok(own || out === job || (out.ok === false && (out.message === FAILED_AWAY || out.message === LOST || out === job)) , "reported something that is not this job: " + JSON.stringify([job, answers, out]));
    assert.ok(!foreign.has(out), "reported another job's answer: " + JSON.stringify(out));
    assert.ok(out !== job || job.kind === KIND, "reported the first answer of another kind of job");
    const readsAtEnd = r.reads.length; await r.T.runAll(10); await flushN(2); assert.strictEqual(r.reads.length, readsAtEnd, "a read after the end");
    if (job.ok === false || job.finished_at || job.kind !== KIND) assert.strictEqual(r.reads.length, 0, "a refusal or a finished job was read: " + JSON.stringify(job));
    if (r.reads.length > 0) assert.ok(r.reads.every((id) => id === job.id));
  }
  assert.strictEqual(ran, 3000);
});

// ---- the model ---------------------------------------------------------------------------------------------------------------------------------
check("list: the engine's fractions as the engine gave them, Not available for null, dates in words, the order the engine gave", () => {
  const m = ReplayModel.list(res(hx.trials));
  assert.strictEqual(m.state, "ready"); assert.deepStrictEqual(m.rows.map((r) => r.slug), hx.trials.map((t) => t.slug));
  assert.strictEqual(m.rows[1].you, Format.signed(hx.trials[1].you, "pct").text); assert.strictEqual(m.rows[1].agent, Format.signed(hx.trials[1].agent, "pct").text); assert.strictEqual(m.rows[1].nifty, Format.signed(hx.trials[1].nifty, "pct").text);
  assert.strictEqual(m.rows[1].agentTone, Format.signed(hx.trials[1].agent, "pct").tone); assert.strictEqual(m.rows[1].start, "15 Mar 2021"); assert.strictEqual(m.rows[1].clock, "15 Apr 2021");
  assert.deepStrictEqual(m.rows.map((r) => r.ended), [false, false, true]); assert.strictEqual(m.rows[2].endedOn, "1 Feb 2021");
  assert.strictEqual(m.rows[2].name, "<img src=x onerror=alert(1)>", "the model keeps the engine's text; the page escapes it");
  const holes = clone(hx.trials); holes[0].you = null; holes[0].agent = undefined; delete holes[0].nifty; holes[0].start = "x"; holes[0].clock = null;
  const h = ReplayModel.list(res(holes)).rows[0]; assert.deepStrictEqual([h.you, h.agent, h.nifty, h.start, h.clock], ["Not available", "Not available", "Not available", "Not available", "Not available"]); assert.strictEqual(h.youTone, "none");
  assert.ok(!JSON.stringify(ReplayModel.list(res(holes))).includes("NaN")); const nan = clone(hx.trials); nan[0].you = "nope"; nan[1].agent = Infinity; assert.strictEqual(ReplayModel.list(res(nan)).rows[0].you, "Not available");
});
check("list: no replay is the old page's words, a failed read and a non-list are errors, rows that cannot be opened are left out", () => {
  const none = ReplayModel.list(res(hx.trials_none)); assert.strictEqual(none.state, "empty"); assert.strictEqual(none.message, "No replays yet. Start one below."); assert.deepStrictEqual(none.rows, []);
  assert.strictEqual(ReplayModel.list(res(hx.trials_failed)).state, "error");
  for (const bad of [undefined, null, {ok: true, data: null}, {ok: true, data: {}}, {ok: true, data: "x"}, res({a: 1})]) assert.strictEqual(ReplayModel.list(bad).state, "error", JSON.stringify(bad));
  const mixed = ReplayModel.list(res([null, 5, "x", {slug: "Bad Slug", name: "x"}, {slug: "", name: "x"}, {name: "no slug"}, hx.trials[0]])); assert.deepStrictEqual(mixed.rows.map((r) => r.slug), [hx.trials[0].slug]);
  assert.strictEqual(ReplayModel.list(res([{slug: "x"}])).rows[0].name, "Not available");
});
check("newForm: the engine's limits, the earliest day in words, the last day a replay may start, the old page's defaults and sentence", () => {
  const f = ReplayModel.newForm(res(hx.meta));
  assert.strictEqual(f.state, "ready"); assert.strictEqual(f.earliest, "2021-01-04"); assert.strictEqual(f.today, "2026-10-09"); assert.strictEqual(f.lastStart, "2026-10-08"); assert.deepStrictEqual(f.universes, hx.meta.universes);
  assert.deepStrictEqual(f.defaults, {cash: 100000, universe: "NIFTYMIDCAP150", top: 10, dividends: "reinvest"});
  assert.deepStrictEqual(f.limits, {nameMax: 40, cashMin: 10000, cashMax: 1e12, topMin: 1, topMax: 30});
  assert.strictEqual(f.note, "On the start date, all three get the same money: you pick stocks, the agent buys the momentum screen's top picks and rebalances monthly, and the Nifty line buys the index fund and holds. Nothing after the replay date is shown until you end the replay. Earliest start: 4 Jan 2021, where the record of index members begins.");
  assert.strictEqual(ReplayModel.newForm(res(hx.meta_ready)).state, "ready");
  const odd = clone(hx.meta); odd.universes = ["NIFTY50"]; assert.strictEqual(ReplayModel.newForm(res(odd)).defaults.universe, "NIFTY50");
  const ny = clone(hx.meta); ny.today = "2026-03-01"; assert.strictEqual(ReplayModel.newForm(res(ny)).lastStart, "2026-02-28"); ny.today = "2024-03-01"; assert.strictEqual(ReplayModel.newForm(res(ny)).lastStart, "2024-02-29"); ny.today = "2027-01-01"; assert.strictEqual(ReplayModel.newForm(res(ny)).lastStart, "2026-12-31");
  for (const bad of [undefined, null, {ok: false, status: 500, message: "x"}, res({}), res({earliest: "x", today: "2026-10-09", universes: ["A"]}), res({earliest: "2021-01-04", today: "2026-02-30", universes: ["A"]}), res({earliest: "2021-01-04", today: "2026-10-09", universes: []}),
                     res({earliest: "2021-01-04", today: "2026-10-09", universes: [5]}), res({earliest: "2027-01-04", today: "2026-10-09", universes: ["A"]})]) assert.strictEqual(ReplayModel.newForm(bad).state, "error", JSON.stringify(bad));
});
check("createBody: the engine's checks first; one body with the six fields; the engine's own words where it has them; nothing is changed", () => {
  const form = ReplayModel.newForm(res(hx.meta)), good = {name: "  Sample replay one ", start: "2021-03-15", cash: "100000", universe: "NIFTYMIDCAP150", top: "10", dividends: "reinvest"}, snap = clone(good);
  const ok = ReplayModel.createBody(good, form); assert.deepStrictEqual(ok, {ok: true, body: {name: "Sample replay one", start: "2021-03-15", cash: 100000, universe: "NIFTYMIDCAP150", top: 10, dividends: "reinvest"}}); assert.deepStrictEqual(good, snap);
  assert.deepStrictEqual(Object.keys(ok.body), ["name", "start", "cash", "universe", "top", "dividends"]);
  const no = (over, text) => { const r = ReplayModel.createBody(Object.assign({}, good, over), form); assert.strictEqual(r.ok, false, JSON.stringify(over)); assert.ok(!("body" in r)); if (text) assert.strictEqual(r.message, text, JSON.stringify(over)); return r; };
  no({name: ""}, "Give the replay a name"); no({name: "   "}, "Give the replay a name"); no({name: undefined}, "Give the replay a name"); no({name: "!!!"}); no({name: "x".repeat(41)}); assert.strictEqual(ReplayModel.createBody(Object.assign({}, good, {name: "x".repeat(40)}), form).ok, true);
  no({start: ""}); no({start: "2021-02-30"}); no({start: "15/03/2021"}); no({start: "2021-3-5"}); no({start: "2021-01-03"}, "Start on or after 4 Jan 2021: the record of index members begins there.");
  no({start: "2026-10-09"}, "Pick a start date in the past"); no({start: "2027-01-01"}, "Pick a start date in the past"); assert.strictEqual(ReplayModel.createBody(Object.assign({}, good, {start: "2021-01-04"}), form).ok, true); assert.strictEqual(ReplayModel.createBody(Object.assign({}, good, {start: "2026-10-08"}), form).ok, true);
  no({cash: "9999"}, "Practice money must be at least ₹10,000"); no({cash: ""}); no({cash: "abc"}); no({cash: "1e5"}); no({cash: -5}); no({cash: NaN}); no({cash: Infinity}); assert.strictEqual(ReplayModel.createBody(Object.assign({}, good, {cash: 10000}), form).ok, true);
  no({top: "0"}, "The agent's number of stocks must be between 1 and 30"); no({top: "31"}); no({top: "2.5"}); no({top: ""}); no({top: "x"}); assert.strictEqual(ReplayModel.createBody(Object.assign({}, good, {top: "30"}), form).body.top, 30); assert.strictEqual(ReplayModel.createBody(Object.assign({}, good, {top: 1}), form).body.top, 1);
  no({universe: "NIFTY1000"}); no({universe: ""}); no({dividends: "maybe"}); no({dividends: undefined}); assert.strictEqual(ReplayModel.createBody(Object.assign({}, good, {dividends: "cash"}), form).body.dividends, "cash");
  assert.strictEqual(ReplayModel.createBody(null, form).ok, false); assert.strictEqual(ReplayModel.createBody(good, null).ok, false); assert.strictEqual(ReplayModel.createBody(good, {state: "error"}).ok, false);
});
check("notices: stopped says Replay still works; running replay jobs are named with their start in India time; other jobs are not", () => {
  assert.deepStrictEqual(ReplayModel.notices({halt: {at: "x"}, running_jobs: []}, NOW), {stopped: "Trading is stopped for the real account. Replay uses practice money and past prices only, so it still works.", running: []});
  assert.strictEqual(ReplayModel.notices({halt: null, running_jobs: []}, NOW).stopped, null); assert.strictEqual(ReplayModel.notices({}, NOW).stopped, null); assert.strictEqual(ReplayModel.notices(null, NOW).stopped, null);
  const n = ReplayModel.notices({halt: null, running_jobs: [{id: 4, kind: "replay_step", label: "A replay step", started_at: "2026-12-15T03:30:19+00:00", message: "<b>2021-04-01: 5 of 20 trading days</b>"}, {id: 5, kind: "factor_backtest", started_at: "2026-12-15T03:30:19+00:00", message: "x"}, {id: 6, kind: "replay_tool", started_at: "bad", message: ""}, {kind: "replay_create"}, null, 7]}, NOW);
  assert.deepStrictEqual(n.running, ["Running now, started 09:00 IST: <b>2021-04-01: 5 of 20 trading days</b>", "Running now, started time not known."]);
  assert.strictEqual(ReplayModel.notices({halt: [], running_jobs: "x"}, NOW).stopped, null); assert.deepStrictEqual(ReplayModel.notices({running_jobs: "x"}, NOW).running, []);
});

// ---- the page ----------------------------------------------------------------------------------------------------------------------------------
const SLOTS = ["rp-notice", "rp-list", "rp-new", "rp-trial"];
function fakeRoot() {
  const root = {listeners: {}, slots: {}, writes: {}, focused: [], fields: {}, status: {text: "", html: 0}, startBtn: {disabled: false}};
  root.addEventListener = (t, f) => { (root.listeners[t] = root.listeners[t] || []).push(f); };
  root.removeEventListener = (t, f) => { root.listeners[t] = (root.listeners[t] || []).filter((x) => x !== f); };
  root.fire = (t, target) => (root.listeners[t] || []).slice().forEach((f) => f({type: t, target}));
  let html = "";
  Object.defineProperty(root, "innerHTML", {get: () => html, set: (v) => { html = String(v); root.fields = {}; root.status = {text: "", html: 0, set textContent(v2) { this.text = v2; }, get textContent() { return this.text; }, set innerHTML(v2) { this.html++; this.text = v2; }}; root.startBtn = {disabled: false};
    SLOTS.forEach((n) => { root.slots[n] = mk(n); }); }});
  function mk(n) {
    let h = ""; const slot = {}; root.writes[n] = 0;
    Object.defineProperty(slot, "innerHTML", {get: () => h, set: (v) => { h = String(v); root.writes[n]++; if (n === "rp-new" && /data-field="name"/.test(h)) { root.fields = {}; ["name", "start", "cash", "universe", "top", "dividends"].forEach((k) => { const tag = (new RegExp('<(?:input|select)[^>]*data-field="' + k + '"[^>]*>')).exec(h), v2 = tag ? /\svalue="([^"]*)"/.exec(tag[0]) : null; root.fields[k] = {value: v2 ? v2[1] : ""}; }); root.status.text = ""; root.startBtn.disabled = /data-action="start"[^>]*\sdisabled/.test(h); } }});
    slot.querySelector = (sel) => (sel === "h2" && /<h2[^>]*tabindex="-1"/.test(h) ? {focus: () => { root.focused.push(n); }} : null);
    return slot;
  }
  root.querySelector = (sel) => { let m = /\[data-slot="([a-z-]+)"\]/.exec(sel); if (m) return root.slots[m[1]] || null; m = /^\[data-field="([a-z]+)"\]$/.exec(sel); if (m) return root.fields[m[1]] || null; if (sel === "[data-status]") return root.slots["rp-new"] && /data-status/.test(root.slots["rp-new"].innerHTML) ? root.status : null; if (sel === 'button[data-action="start"]') return root.slots["rp-new"] && /data-action="start"/.test(root.slots["rp-new"].innerHTML) ? root.startBtn : null; return null; };
  root.html = (n) => root.slots[n].innerHTML;
  const attr = (o) => (a) => (a in o ? o[a] : null);
  root.click = (sel, attrs, extra) => root.fire("click", Object.assign({closest: (s) => (s.indexOf(sel) >= 0 && s.indexOf("data-retry") < 0 || (sel.indexOf("data-retry") >= 0 && s.indexOf("data-retry") >= 0) ? Object.assign({getAttribute: attr(attrs || {})}, extra || {}) : null)}, {}));
  root.clickRetry = (id) => root.fire("click", {closest: (s) => (s.indexOf("data-retry") >= 0 ? {getAttribute: attr({"data-retry": id})} : null)});
  root.clickStart = () => root.fire("click", {closest: (s) => (s === 'button[data-action="start"]' ? {getAttribute: attr({"data-action": "start"}), disabled: root.startBtn.disabled} : null)});
  root.clickOpen = (slug) => root.fire("click", {closest: (s) => (s === "button[data-open]" ? {getAttribute: attr({"data-open": slug})} : null)});
  root.clickHome = () => root.fire("click", {closest: (s) => (s === 'button[data-action="home"]' ? {getAttribute: attr({"data-action": "home"})} : null)});
  root.press = (key, field) => { const ev = {type: "keydown", key, prevented: false, preventDefault() { this.prevented = true; }, target: {closest: (s) => (/data-field/.test(s) ? {getAttribute: attr({"data-field": field}), tagName: field === "universe" || field === "dividends" ? "SELECT" : "INPUT"} : null), tagName: field === "universe" || field === "dividends" ? "SELECT" : "INPUT"}}; (root.listeners.keydown || []).slice().forEach((f) => f(ev)); return ev; };
  return root;
}
function target() {
  const t = {listeners: {}, hidden: false}; t.addEventListener = (n, f) => { (t.listeners[n] = t.listeners[n] || []).push(f); };
  t.removeEventListener = (n, f) => { t.listeners[n] = (t.listeners[n] || []).filter((x) => x !== f); }; t.live = () => Object.values(t.listeners).reduce((a, l) => a + l.length, 0); return t;
}
function pageRig(over) {
  over = over || {};
  const calls = {meta: 0, trials: 0, job: [], start: [], state: 0, toasts: [], day: []}, T = fakeTimers(), gates = {}, win = target();
  win.location = {hash: over.hash || "#replay"};
  const hist = {replaced: [], replaceState(a, b, u) { this.replaced.push(u); win.location.hash = u; }};
  const take = (list, i) => (Array.isArray(list) ? list[Math.min(i, list.length - 1)] : list);
  const answer = (v) => (v && v.__error ? Promise.reject(rejection(v)) : Promise.resolve(clone(v)));
  const gate = (name) => { let go; const p = new Promise((r) => { go = r; }); gates[name] = {p, go}; return gates[name]; };
  const Replay = {
    meta: () => { calls.meta++; const run = () => answer(over.meta !== undefined ? take(over.meta, calls.meta - 1) : hx.meta); return gates.meta ? gates.meta.p.then(run) : run(); },
    trials: () => { calls.trials++; const run = () => answer(over.trials !== undefined ? take(over.trials, calls.trials - 1) : hx.trials); return gates.trials ? gates.trials.p.then(run) : run(); },
    job: (id) => { calls.job.push(id); const run = () => { const v = over.jobs !== undefined ? take(over.jobs, calls.job.length - 1) : hx.create_done; return v instanceof Error ? Promise.reject(v) : answer(v); }; return gates.job ? gates.job.p.then(run) : run(); },
    start: (body) => { calls.start.push(clone(body)); const run = () => { const v = over.start !== undefined ? take(over.start, calls.start.length - 1) : hx.create_done; return v && v.__reject ? Promise.reject(v.__reject) : answer(v); }; return gates.start ? gates.start.p.then(run) : run(); }
  };
  const deps = {Replay, Loader, Model: ReplayModel, Jobs: ReplayJobs, Address, Toast: {show: (t, tone) => calls.toasts.push([t, tone])}, TrialView: over.TrialView,
    State: () => { calls.state++; return over.state === undefined ? Promise.resolve({halt: null, running_jobs: []}) : over.state instanceof Error ? Promise.reject(over.state) : Promise.resolve(clone(over.state)); },
    setContextDay: (d) => calls.day.push(d), history: hist, doc: target(), win, now: () => NOW, setTimeout: T.set, clearTimeout: T.clear};
  return {deps, calls, T, gate, gates, win, hist, root: fakeRoot(), page: ReplayPage.create(deps)};
}
const strip = (h) => h.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ");
const typeIn = (r, o) => Object.keys(o).forEach((k) => { r.root.fields[k].value = o[k]; });
const GOOD = {name: "Sample replay one", start: "2021-03-15", cash: "100000", universe: "NIFTYMIDCAP150", top: "10", dividends: "reinvest"};

check("replay page: the list and the form draw, in their own sections, with the engine's limits and the old page's words", async () => {
  const r = pageRig(), done = r.page.render(r.root);
  for (const s of ["rp-list", "rp-new"]) assert.ok(r.root.html(s).includes('data-section="' + s + '"') && r.root.html(s).includes('data-state="loading"'), s);
  await done; await flushN();
  const list = r.root.html("rp-list"), form = r.root.html("rp-new"), t = strip(list);
  assert.ok(list.includes('data-state="ready"') && form.includes('data-state="ready"'));
  assert.deepStrictEqual(r.root.innerHTML.match(/data-slot="([a-z-]+)"/g).map((x) => x.slice(11, -1)), ["rp-notice", "rp-list", "rp-new"]);
  for (const w of ["Sample replay one", "Sample replay two", "NIFTY50", "NIFTYMIDCAP150", "15 Mar 2021", "15 Apr 2021", "ended", "Open"]) assert.ok(t.includes(w), w);
  assert.ok(!list.includes("<img src=x") && list.includes("&lt;img src=x onerror=alert(1)&gt;"), "the hostile name is text");
  assert.strictEqual((list.match(/<button[^>]*data-open="/g) || []).length, 3); assert.ok(list.includes('data-open="sample-replay-one"') && list.includes('data-open="img-src-x-onerror-alert-1"'));
  assert.ok(list.includes(Format.signed(hx.trials[1].agent, "pct").text) && list.includes('data-tone="profit"'));
  for (const w of ["Name", "Start date", "Practice money (₹)", "Agent picks from", "Agent holds (stocks)", "Dividends", "Reinvest (prices include dividends)", "Take as cash", "Start replay"]) assert.ok(strip(form).includes(w), w);
  assert.ok(/data-field="start"[^>]*min="2021-01-04"[^>]*max="2026-10-08"|data-field="start"[^>]*max="2026-10-08"[^>]*min="2021-01-04"/.test(form));
  assert.ok(/data-field="name"[^>]*maxlength="40"/.test(form) && /data-field="cash"[^>]*min="10000"/.test(form) && /data-field="top"[^>]*min="1"[^>]*max="30"|data-field="top"[^>]*max="30"[^>]*min="1"/.test(form));
  assert.ok(form.includes('<option value="NIFTYMIDCAP150" selected>') && hx.meta.universes.every((u) => form.includes('<option value="' + u + '"')));
  assert.ok(strip(form).includes("Earliest start: 4 Jan 2021, where the record of index members begins."));
  assert.ok(!/<form\b/i.test(r.root.innerHTML + list + form), "no form element"); assert.ok(!/<[a-z][^>]*\son[a-z]+\s*=/i.test((r.root.innerHTML + list + form).replace(/"[^"]*"/g, '""')), "no inline handler");
  assert.deepStrictEqual(r.calls.day, [null]); assert.strictEqual(r.calls.meta, 1); assert.strictEqual(r.calls.trials, 1);
  const buttons = (list + form).match(/<button[^>]*>([^<]*)<\/button>/g).map((b) => strip(b).trim()); assert.ok(buttons.every((b) => !/^(run|execute|enable|apply)\b/i.test(b)), buttons.join("|"));
  r.page.leave();
});
check("replay page: no replay yet, and a failed read, each in its own section; a retry reads only that section", async () => {
  const r = pageRig({trials: [hx.trials_none]}); await r.page.render(r.root); assert.ok(r.root.html("rp-list").includes('data-state="empty"') && strip(r.root.html("rp-list")).includes("No replays yet. Start one below.")); r.page.leave();
  const f = pageRig({trials: [hx.trials_failed, hx.trials], meta: hx.meta}); await f.page.render(f.root); await flushN();
  assert.ok(f.root.html("rp-list").includes('data-state="error"') && f.root.html("rp-list").includes('data-retry="rp-list"') && strip(f.root.html("rp-list")).includes("Could not load this. Try again."));
  assert.ok(f.root.html("rp-new").includes('data-state="ready"'), "the form does not fail with the list");
  const w = f.root.writes["rp-new"]; f.root.clickRetry("rp-list"); await flushN(); assert.strictEqual(f.calls.trials, 2); assert.strictEqual(f.calls.meta, 1); assert.strictEqual(f.root.writes["rp-new"], w, "the form was not redrawn");
  assert.ok(f.root.html("rp-list").includes('data-state="ready"')); f.page.leave();
  const m = pageRig({meta: [hx.job_missing, hx.meta]}); await m.page.render(m.root); await flushN(); assert.ok(m.root.html("rp-new").includes('data-state="error"') && m.root.html("rp-list").includes('data-state="ready"'));
  await m.root.clickStart(); await flushN(); assert.strictEqual(m.calls.start.length, 0, "no form, nothing sent"); m.root.clickRetry("rp-new"); await flushN(); assert.strictEqual(m.calls.meta, 2); assert.ok(m.root.html("rp-new").includes('data-state="ready"')); m.page.leave();
});
check("replay page: an answer that lands after leave() or after a newer read draws nothing", async () => {
  const r = pageRig(); const g = r.gate("trials"); const done = r.page.render(r.root); await flushN(); const w = r.root.writes["rp-list"]; r.page.leave(); g.go(); await done; await flushN(); assert.strictEqual(r.root.writes["rp-list"], w, "nothing drawn after leave");
  const s = pageRig({trials: [hx.trials, hx.trials_none]}); const g2 = s.gate("trials"); const d2 = s.page.render(s.root); await flushN(); g2.go(); await d2; await flushN(); assert.ok(s.root.html("rp-list").includes('data-state="ready"'));
  s.page.leave();
});
check("replay page: Start with an empty name says so and sends nothing; a bad field is said in the engine's words and sends nothing", async () => {
  const r = pageRig(); await r.page.render(r.root); await flushN();
  typeIn(r, GOOD); typeIn(r, {name: ""}); r.root.clickStart(); await flushN(); assert.strictEqual(r.calls.start.length, 0); assert.strictEqual(r.root.status.text, "Give the replay a name"); assert.deepStrictEqual(r.calls.toasts, []); assert.strictEqual(r.root.startBtn.disabled, false);
  typeIn(r, {name: "x", cash: "100"}); r.root.clickStart(); await flushN(); assert.strictEqual(r.root.status.text, "Practice money must be at least ₹10,000"); typeIn(r, {cash: "100000", start: "2026-10-09"}); r.root.clickStart(); await flushN();
  assert.strictEqual(r.root.status.text, "Pick a start date in the past"); assert.strictEqual(r.calls.start.length, 0); assert.strictEqual(r.calls.job.length, 0); r.page.leave();
});
check("replay page: Start sends exactly one start with the six fields; a second press, and Enter, while it runs send nothing; the button is off", async () => {
  const run = Object.assign({}, hx.create_job);
  const r = pageRig({start: run, jobs: [run, run, run]}); await r.page.render(r.root); await flushN(); typeIn(r, GOOD);
  r.root.clickStart(); await flushN(); assert.strictEqual(r.calls.start.length, 1); assert.deepStrictEqual(r.calls.start[0], {name: "Sample replay one", start: "2021-03-15", cash: 100000, universe: "NIFTYMIDCAP150", top: 10, dividends: "reinvest"});
  assert.strictEqual(r.root.startBtn.disabled, true); assert.strictEqual(r.calls.job.length, 1, "the job is read at once"); assert.strictEqual(r.root.status.text, run.message);
  r.root.clickStart(); r.root.press("Enter", "name"); r.root.clickStart(); await flushN(); assert.strictEqual(r.calls.start.length, 1, "no second start"); assert.deepStrictEqual(r.calls.toasts, []);
  await r.T.next(); assert.strictEqual(r.calls.job.length, 2); assert.strictEqual(r.calls.start.length, 1); r.page.leave();
  const e = pageRig(); await e.page.render(e.root); await flushN(); typeIn(e, GOOD); const ev = e.root.press("Enter", "name"); await flushN(); assert.strictEqual(e.calls.start.length, 1, "Enter in a box presses Start"); assert.ok(ev.prevented); e.page.leave();
});
check("replay page: while the start request itself is in flight, a second press sends nothing", async () => {
  const r = pageRig(); const g = r.gate("start"); await r.page.render(r.root); await flushN(); typeIn(r, GOOD); r.root.clickStart(); r.root.clickStart(); r.root.press("Enter", "top"); await flushN();
  assert.strictEqual(r.calls.start.length, 1); assert.strictEqual(r.root.startBtn.disabled, true); g.go(); await flushN(); assert.strictEqual(r.calls.start.length, 1); r.page.leave();
});
check("replay page: a finished start opens the replay: the address becomes #replay?r=<slug>, replaced, and the page hands over", async () => {
  const run = Object.assign({}, hx.create_job), fin = Object.assign({}, hx.create_done, {id: run.id, started_at: run.started_at});
  const seen = []; const TrialView = {render: (el, slug) => seen.push(["render", slug]), leave: () => seen.push(["leave"])};
  const r = pageRig({start: run, jobs: [fin], TrialView}); await r.page.render(r.root); await flushN(); typeIn(r, GOOD); r.root.clickStart(); await flushN();
  assert.deepStrictEqual(r.hist.replaced, [Address.build("replay", {r: "sample-replay-one"})]); assert.strictEqual(r.hist.replaced[0], "#replay?r=sample-replay-one"); assert.deepStrictEqual(seen, [["render", "sample-replay-one"]]);
  assert.strictEqual(r.calls.start.length, 1); assert.deepStrictEqual(r.calls.toasts, []); r.page.leave(); assert.deepStrictEqual(seen, [["render", "sample-replay-one"], ["leave"]]);
  const first = pageRig({start: hx.create_done, jobs: []}); await first.page.render(first.root); await flushN(); typeIn(first, GOOD); first.root.clickStart(); await flushN(); assert.strictEqual(first.calls.job.length, 0, "an answer that is already finished is not read again"); assert.strictEqual(first.hist.replaced[0], "#replay?r=sample-replay-one"); first.page.leave();
});
check("replay page: a refused start is never followed: the engine's words show, no job is read, the fields stay, the button is back", async () => {
  const r = pageRig({start: hx.create_refused}); await r.page.render(r.root); await flushN(); typeIn(r, GOOD); r.root.clickStart(); await flushN();
  assert.strictEqual(r.calls.job.length, 0); assert.strictEqual(r.T.q.length, 0); assert.strictEqual(r.root.status.text, hx.create_refused.message); assert.deepStrictEqual(r.calls.toasts, [[hx.create_refused.message, "warning"]]);
  assert.strictEqual(r.root.fields.name.value, "Sample replay one"); assert.strictEqual(r.root.startBtn.disabled, false); assert.deepStrictEqual(r.hist.replaced, []); assert.strictEqual(r.calls.start.length, 1, "not sent again");
  // two refusals and the next real job can share one id: the refusal is not followed, the real job is
  const real = Object.assign({}, hx.create_job, {id: hx.create_refused.id}), fin = Object.assign({}, hx.create_done, {id: real.id, started_at: real.started_at});
  const s = pageRig({start: [hx.create_refused, hx.create_refused, real], jobs: [fin]}); await s.page.render(s.root); await flushN(); typeIn(s, GOOD);
  s.root.clickStart(); await flushN(); s.root.clickStart(); await flushN(); assert.strictEqual(s.calls.job.length, 0); s.root.clickStart(); await flushN(); assert.deepStrictEqual(s.calls.job, [real.id]); assert.strictEqual(s.hist.replaced[0], "#replay?r=sample-replay-one");
  r.page.leave(); s.page.leave();
});
check("replay page: a start that fails says the engine's words and leaves the fields as typed; a request that is refused (409) is shown as written and never sent again", async () => {
  const run = Object.assign({}, hx.create_job), failed = Object.assign({}, hx.create_failed, {id: run.id, started_at: run.started_at});
  const r = pageRig({start: run, jobs: [failed]}); await r.page.render(r.root); await flushN(); typeIn(r, GOOD); r.root.clickStart(); await flushN();
  assert.strictEqual(r.root.status.text, "a replay called sample-replay-one already exists"); assert.deepStrictEqual(r.calls.toasts, [["a replay called sample-replay-one already exists", "warning"]]); assert.strictEqual(r.root.fields.name.value, "Sample replay one"); assert.strictEqual(r.root.startBtn.disabled, false); assert.deepStrictEqual(r.hist.replaced, []);
  const s = pageRig({start: {__reject: {status: 409, message: "A replay step is running for this replay; try again when it finishes."}}}); await s.page.render(s.root); await flushN(); typeIn(s, GOOD); s.root.clickStart(); await flushN();
  assert.strictEqual(s.root.status.text, "A replay step is running for this replay; try again when it finishes."); assert.strictEqual(s.calls.start.length, 1); await s.T.runAll(); assert.strictEqual(s.calls.start.length, 1, "nothing is retried"); assert.strictEqual(s.calls.job.length, 0); assert.strictEqual(s.root.startBtn.disabled, false);
  const bad = Object.assign({}, hx.create_done, {ok: true, result: {slug: "Bad Slug"}}); const t = pageRig({start: bad}); await t.page.render(t.root); await flushN(); typeIn(t, GOOD); t.root.clickStart(); await flushN(); assert.deepStrictEqual(t.hist.replaced, [], "a result with no usable name opens nothing"); assert.ok(t.root.status.text.length > 0);
  r.page.leave(); s.page.leave(); t.page.leave();
});
check("replay page: a start that timed out says so and reads the list again; it is never sent twice", async () => {
  const r = pageRig({start: {__reject: {status: 0, message: "The engine did not answer in time."}}}); await r.page.render(r.root); await flushN(); typeIn(r, GOOD); r.root.clickStart(); await flushN();
  assert.strictEqual(r.root.status.text, "The answer did not arrive in time; it may still have been done. Look for it in the list before starting another."); assert.strictEqual(r.calls.trials, 2, "the list is read again"); assert.strictEqual(r.calls.start.length, 1); await r.T.runAll(); assert.strictEqual(r.calls.start.length, 1);
  const o = pageRig({start: {__reject: {status: 0, message: "Could not reach the engine."}}}); await o.page.render(o.root); await flushN(); typeIn(o, GOOD); o.root.clickStart(); await flushN(); assert.strictEqual(o.root.status.text, "The dashboard could not be reached, so the replay may have started. Look for it in the list before starting another."); assert.strictEqual(o.calls.trials, 2, "an unknown outcome reads the list");
  r.page.leave(); o.page.leave();
});
check("replay page: a poll answer that is another job's stops the page with the poller's words; five lost reads say so; neither opens anything", async () => {
  const run = Object.assign({}, hx.create_job), other = Object.assign({}, hx.create_done, {id: run.id, kind: "replay_step"});
  const r = pageRig({start: run, jobs: [other]}); await r.page.render(r.root); await flushN(); typeIn(r, GOOD); r.root.clickStart(); await flushN();
  assert.strictEqual(r.root.status.text, "The job the page was following is not this one; reload the replay."); assert.deepStrictEqual(r.hist.replaced, []); assert.strictEqual(r.root.startBtn.disabled, false); assert.strictEqual(r.T.live().length, 0);
  const l = pageRig({start: run, jobs: [new Error("x")]}); await l.page.render(l.root); await flushN(); typeIn(l, GOOD); l.root.clickStart(); await flushN(); await l.T.runAll(); assert.strictEqual(l.root.status.text, "Lost contact with the dashboard; reload the page"); assert.strictEqual(l.calls.job.length, 5); assert.deepStrictEqual(l.hist.replaced, []);
  r.page.leave(); l.page.leave();
});
check("replay page: leave() cancels the poll, and a late answer draws and navigates nothing; leaving while the start is in flight sends no second start", async () => {
  const run = Object.assign({}, hx.create_job), fin = Object.assign({}, hx.create_done, {id: run.id, started_at: run.started_at});
  const r = pageRig({start: run, jobs: [run, fin]}); await r.page.render(r.root); await flushN(); typeIn(r, GOOD); r.root.clickStart(); await flushN(); assert.strictEqual(r.T.live().length, 1);
  r.page.leave(); assert.strictEqual(r.T.live().length, 0); await r.T.runAll(); assert.strictEqual(r.calls.job.length, 1, "no more reads"); assert.deepStrictEqual(r.hist.replaced, []);
  const g = pageRig(); const gs = g.gate("start"); await g.page.render(g.root); await flushN(); typeIn(g, GOOD); g.root.clickStart(); await flushN(); g.page.leave(); gs.go(); await flushN(); assert.strictEqual(g.calls.job.length, 0, "an answer after leave is not followed"); assert.deepStrictEqual(g.hist.replaced, []); assert.strictEqual(g.T.q.length, 0);
  const h = pageRig(); const hs = h.gate("start"); await h.page.render(h.root); await flushN(); typeIn(h, GOOD); h.root.clickStart(); await flushN(); h.page.leave(); await h.page.render(h.root); await flushN(); typeIn(h, GOOD); h.root.clickStart(); await flushN(); assert.strictEqual(h.calls.start.length, 1, "the first start is still in flight: no second one");
  hs.go(); await flushN(); h.root.clickStart(); await flushN(); assert.strictEqual(h.calls.start.length, 2, "once it has answered, a new press is a new start"); h.page.leave();
});
check("replay page: STOPPED and running jobs are said in words; no replay control is turned off for the halt; a failed state read draws no line and breaks nothing", async () => {
  const st = {halt: {at: "2026-12-15T09:00:00+05:30"}, running_jobs: [{id: 4, kind: "replay_step", started_at: "2026-12-15T03:30:19+00:00", message: "rebalancing the agent on 2021-04-01"}]};
  const r = pageRig({state: st}); await r.page.render(r.root); await flushN(); const t = strip(r.root.html("rp-notice"));
  assert.ok(t.includes("Trading is stopped for the real account. Replay uses practice money and past prices only, so it still works.")); assert.ok(t.includes("Running now, started 09:00 IST: rebalancing the agent on 2021-04-01"));
  assert.strictEqual(r.root.startBtn.disabled, false); assert.ok(!/disabled/.test(r.root.html("rp-new")) && !/disabled/.test(r.root.html("rp-list"))); typeIn(r, GOOD); r.root.clickStart(); await flushN(); assert.strictEqual(r.calls.start.length, 1, "Start still works while trading is stopped"); r.page.leave();
  const q = pageRig(); await q.page.render(q.root); await flushN(); assert.ok(!/stopped|Running now/.test(q.root.html("rp-notice"))); assert.ok(/Replay is practice only/.test(strip(q.root.innerHTML)), "the lead line says it"); q.page.leave();
  const f = pageRig({state: new Error("x")}); await f.page.render(f.root); await flushN(); assert.ok(f.root.html("rp-list").includes('data-state="ready"') && f.root.html("rp-new").includes('data-state="ready"')); assert.ok(!/stopped/.test(f.root.html("rp-notice"))); f.page.leave();
  assert.ok(!/Paper trading only/i.test(JSON.stringify([r.root.innerHTML, q.root.innerHTML])));
});
check("replay page: Open goes to #replay?r=<slug> by the address, so Back returns to the list; a bad address name is ignored", async () => {
  const r = pageRig(); await r.page.render(r.root); await flushN(); r.root.clickOpen("sample-replay-one"); assert.strictEqual(r.win.location.hash, "#replay?r=sample-replay-one"); assert.deepStrictEqual(r.hist.replaced, []); r.root.clickOpen("Bad Slug"); assert.strictEqual(r.win.location.hash, "#replay?r=sample-replay-one", "a name that fails the engine's rule opens nothing"); r.page.leave();
  const seen = []; const TrialView = {render: (el, slug) => seen.push(slug), leave: () => seen.push("leave")};
  const t = pageRig({hash: "#replay?r=sample-replay-one", TrialView}); await t.page.render(t.root); await flushN(); assert.deepStrictEqual(seen, ["sample-replay-one"]); assert.strictEqual(t.calls.trials, 0, "the list is not read for a replay"); assert.strictEqual(t.calls.meta, 0); t.page.leave(); assert.deepStrictEqual(seen, ["sample-replay-one", "leave"]);
  const b = pageRig({hash: "#replay?r=Bad%20Slug", TrialView}); await b.page.render(b.root); await flushN(); assert.deepStrictEqual(seen, ["sample-replay-one", "leave"], "an r that fails the rule is ignored"); assert.ok(b.root.html("rp-list").includes('data-state="ready"')); b.page.leave();
  const n = pageRig({hash: "#replay?r=sample-replay-one"}); await n.page.render(n.root); await flushN(); assert.ok(/data-section="rp-trial"/.test(n.root.innerHTML) && strip(n.root.innerHTML).includes("Not on this page yet")); assert.strictEqual(n.calls.trials, 0); n.root.clickHome(); assert.strictEqual(n.win.location.hash, "#replay"); n.page.leave();
});
check("replay page: engine text is shown as text, and the page holds no form, no storage, no network call, no inline handler and no 'Paper trading only'", async () => {
  const hostile = clone(hx.trials); hostile[0].name = '"><script>alert(1)</script>'; hostile[0].universe = "<b>U</b>";
  const run = Object.assign({}, hx.create_job, {message: "<img src=x onerror=alert(1)>"});
  const r = pageRig({trials: [hostile], start: run, jobs: [run]}); await r.page.render(r.root); await flushN(); const list = r.root.html("rp-list");
  assert.ok(!list.includes("<script") && !list.includes("<b>U") && list.includes("&lt;script&gt;")); typeIn(r, GOOD); r.root.clickStart(); await flushN(); assert.strictEqual(r.root.status.html, 0, "the progress is set as text"); assert.strictEqual(r.root.status.text, "<img src=x onerror=alert(1)>");
  r.page.leave();
  for (const f of ["replay.js", "replay-model.js", "replay-jobs.js"]) {
    const code = fs.readFileSync(path.join(dir, "pages", f), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    assert.ok(!/<form\b|\bfetch\b|XMLHttpRequest|localStorage|sessionStorage|document\.cookie|indexedDB|\.submit\(|Paper trading only/.test(code), f);
    assert.ok(!/replay\/api|replayPost|replayGet/.test(code), f + " names no engine address");
    assert.ok(!/Date\.now\(|new Date\(\)/.test(code.replace(/now:\s*function \(\) \{ return Date\.now\(\); \}/g, "")), f + " reads no clock of its own");
  }
});
check("replay page: the files that draw it exist under the shell's rules: css from tokens only, the script tags in order, the README entry", () => {
  const css = fs.readFileSync(path.join(dir, "styles", "replay.css"), "utf8"); assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(css), "no colour of its own"); assert.ok(/var\(--/.test(css));
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8"), order = ["pages/strategy.js", "pages/replay-jobs.js", "pages/replay-model.js", "pages/replay.js", "pages/gallery.js"].map((s) => html.indexOf("/next/static/" + s));
  assert.ok(order.every((i) => i >= 0) && order.slice().sort((a, b) => a - b).join() === order.join(), "script order: " + order.join()); assert.ok(html.includes("/next/static/styles/replay.css"));
  assert.ok(/replay-home\.json/.test(fs.readFileSync(path.join(__dirname, "fixtures", "next", "README.md"), "utf8")));
});

// ---- task 3 review follow-up: an unknown outcome, a stale answer, the messages and the hand-over ---------------------------------------------------------------
const FOLLOW = " Look for it in the list before starting another.";
check("replay page: a start whose outcome is not known (timeout, no contact, an unreadable 2xx, an answer that is not a job) says the replay may have started, reads the list again and sends nothing again", async () => {
  const cases = [["timeout", {__reject: {status: 0, message: "The engine did not answer in time."}}, "The answer did not arrive in time; it may still have been done." + FOLLOW],
    ["no contact", {__reject: {status: 0, message: "Could not reach the engine."}}, "The dashboard could not be reached, so the replay may have started." + FOLLOW],
    ["unreadable 200", {__reject: {status: 200, message: "The engine's answer could not be read."}}, "The dashboard's answer was not understood, so the replay may have started." + FOLLOW],
    ["unreadable 202", {__reject: {status: 202, message: "The engine's answer could not be read."}}, "The dashboard's answer was not understood, so the replay may have started." + FOLLOW],
    ["not a job", "x", "The dashboard's answer was not understood, so the replay may have started." + FOLLOW], ["empty", {}, "The dashboard's answer was not understood, so the replay may have started." + FOLLOW]];
  for (const [name, start, words] of cases) {
    const r = pageRig({start: start === "x" || (start && !start.__reject) ? {__plain: start} : start});
    if (start === "x" || (start && !start.__reject)) r.deps.Replay.start = (b) => { r.calls.start.push(clone(b)); return Promise.resolve(start); };
    await r.page.render(r.root); await flushN(); typeIn(r, GOOD); r.root.clickStart(); await flushN();
    assert.strictEqual(r.root.status.text, words, name); assert.strictEqual(r.calls.trials, 2, name + ": the list is read again"); assert.strictEqual(r.calls.start.length, 1); assert.deepStrictEqual(r.calls.job, [], name + ": nothing followed");
    await r.T.runAll(); assert.strictEqual(r.calls.start.length, 1, name + ": never resent"); assert.strictEqual(r.root.startBtn.disabled, false); r.page.leave();
  }
  const f = pageRig({start: {__reject: {status: 400, message: "pick a start date in the past"}}}); await f.page.render(f.root); await flushN(); typeIn(f, GOOD); f.root.clickStart(); await flushN();
  assert.strictEqual(f.root.status.text, "pick a start date in the past"); assert.strictEqual(f.calls.trials, 1, "a plain refusal is not an unknown outcome"); f.page.leave();
});
check("replay page: leave while the start is out, come back, the old answer lands: Start is on again, the list is read again, and Enter and the button share one guard", async () => {
  const r = pageRig(); const g = r.gate("start"); await r.page.render(r.root); await flushN(); typeIn(r, GOOD); r.root.clickStart(); await flushN(); r.page.leave();
  await r.page.render(r.root); await flushN(); typeIn(r, GOOD); assert.strictEqual(r.root.startBtn.disabled, true, "off while the old request has no answer");
  r.root.press("Enter", "name"); r.root.clickStart(); await flushN(); assert.strictEqual(r.calls.start.length, 1);
  const t0 = r.calls.trials; g.go(); await flushN(10); assert.strictEqual(r.root.startBtn.disabled, false, "the late answer lifts the hold"); assert.ok(r.calls.trials > t0, "the list is read again"); assert.strictEqual(r.calls.job.length, 0, "the old answer is not followed");
  typeIn(r, GOOD); r.root.press("Enter", "name"); await flushN(); assert.strictEqual(r.calls.start.length, 2, "now a press is a new start"); r.page.leave();
  // Enter on a disabled Start sends nothing, whatever the phase says
  const d = pageRig(); await d.page.render(d.root); await flushN(); typeIn(d, GOOD); d.root.startBtn.disabled = true; d.root.press("Enter", "name"); await flushN(); assert.strictEqual(d.calls.start.length, 0); d.page.leave();
});
check("replay page: the amount, the name and the limits are worded as the engine and the service really have them", () => {
  const form = ReplayModel.newForm(res(hx.meta)), good = {name: "Sample replay one", start: "2021-03-15", cash: "100000", universe: "NIFTYMIDCAP150", top: "10", dividends: "reinvest"};
  const no = (over) => ReplayModel.createBody(Object.assign({}, good, over), form);
  assert.strictEqual(no({cash: "2000000000000"}).message, "Practice money can be at most ₹" + Format.number(1e12)); assert.strictEqual(no({cash: 2e12}).message, "Practice money can be at most ₹" + Format.number(1e12)); assert.strictEqual(no({cash: "1000000000000"}).ok, true);
  assert.deepStrictEqual(no({cash: " 100000 "}), {ok: true, body: Object.assign({}, no({}).body, {cash: 100000})}); assert.strictEqual(no({cash: "  "}).ok, false); assert.strictEqual(no({cash: " 9999 "}).message, "Practice money must be at least ₹10,000");
  const m = no({name: "Äöü"}).message; assert.ok(/letter from A to Z or a digit/.test(m) && !/needs at least one letter or digit\./.test(m), m); assert.strictEqual(no({name: "Zoë é"}).ok, true); assert.strictEqual(no({name: "९९"}).ok, false);
  assert.strictEqual(no({name: "😀".repeat(21)}).ok, false, "42 units: the input's maxlength 40 counts units, so does the check"); assert.strictEqual(no({name: "😀".repeat(20) + "a".repeat(0) + "A"}).ok, false); assert.strictEqual(no({name: "A".repeat(40)}).ok, true); assert.strictEqual(no({name: "A".repeat(41)}).ok, false);
  assert.strictEqual(form.limits.cashMax, 1e12);
});
check("replay page: the open replay is looked up when the page draws, as a factory sharing the page's service, poller, loader, state, clock and timers; render's promise is returned; the instance lasts", async () => {
  const made = [], seen = []; let release;
  const factory = {create: (d) => { made.push(d); return {render: (el, slug) => { seen.push(["render", slug]); return new Promise((res) => { release = res; }); }, leave: () => seen.push(["leave"])}; }};
  const r = pageRig({hash: "#replay?r=sample-replay-one"}); assert.strictEqual(r.deps.TrialView, undefined); r.deps.TrialView = factory;   // set after the page was made: looked up at draw
  let settled = false; const p = r.page.render(r.root).then(() => { settled = true; }); await flushN(); assert.strictEqual(settled, false, "render's promise is the view's"); release(); await p; assert.strictEqual(settled, true);
  assert.strictEqual(made.length, 1); const d = made[0];
  for (const k of ["Replay", "Jobs", "Loader", "State", "now", "setTimeout", "clearTimeout", "setContextDay", "Address", "Toast", "win", "history"]) assert.strictEqual(d[k], r.deps[k], k + " is the page's own");
  r.page.leave(); r.win.location.hash = "#replay?r=sample-replay-two"; const p2 = r.page.render(r.root); await flushN(); release(); await p2; assert.strictEqual(made.length, 1, "one instance for the page's life"); assert.deepStrictEqual(seen, [["render", "sample-replay-one"], ["leave"], ["render", "sample-replay-two"]]);
  r.page.leave();
  // the older shape still works, and nothing registered says so in words
  const plain = []; const o = pageRig({hash: "#replay?r=sample-replay-one", TrialView: {render: (el, s) => plain.push(s), leave: () => plain.push("leave")}}); await o.page.render(o.root); assert.deepStrictEqual(plain, ["sample-replay-one"]); o.page.leave();
  const src = fs.readFileSync(path.join(dir, "pages", "replay.js"), "utf8"); assert.ok(/IDEV\.ReplayTrialView/.test(src) && !/TrialView:\s*I\.ReplayTrialView/.test(src), "looked up at draw, not once at load");
});
check("replay page: the lead line says nothing here reaches a real order", async () => {
  const r = pageRig(); await r.page.render(r.root); await flushN(); assert.ok(strip(r.root.innerHTML).includes("Nothing here reaches Groww, a real order, an approval or a setting.")); assert.ok(ReplayPage.LEAD.includes("a real order")); r.page.leave();
});

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
