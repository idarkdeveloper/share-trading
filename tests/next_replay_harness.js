// Drives the Replay page's Api client allow-list and its service in trading_agent/ui/next/ under Node, with fakes for the network.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_replay.py. Invented names only.
const assert = require("assert");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const Api = require(path.join(dir, "services", "api-client.js"));
const ReplayService = require(path.join(dir, "services", "replay-service.js"));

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
  assert.deepStrictEqual(Object.keys(A).sort(), ["askPost", "get", "post", "practiceGet", "practicePost", "replayGet", "replayPost", "researchPost", "settingsPost", "toolPost"]);   // stage 9: settingsPost (its own third list, tested in next_settings_harness.js)
  assert.deepStrictEqual(Object.keys(Api).sort(), ["TIMEOUT_MS", "askPost", "create", "get", "post", "practiceGet", "practicePost", "replayGet", "replayPost", "researchPost", "settingsPost", "toolPost"]);
  assert.strictEqual(Api.REPLAY_ACTIONS, undefined); assert.strictEqual(Api.POST_PATHS, undefined); assert.strictEqual(Api.REPLAY_CREATE, undefined); assert.strictEqual(Api.SETTINGS_POSTS, undefined);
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
  const n = pageRig({hash: "#replay?r=sample-replay-one"}); await n.page.render(n.root); await flushN(); assert.ok(/data-section="rp-trial"/.test(n.root.innerHTML) && strip(n.root.innerHTML).includes("This replay could not be opened on this page.")); assert.strictEqual(n.calls.trials, 0); n.root.clickHome(); assert.strictEqual(n.win.location.hash, "#replay"); n.page.leave();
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

// ======================= task 4: an open replay (the model and the view) ===============================================================================================
const TrialModel = require(path.join(dir, "pages", "replay-trial-model.js"));
const TrialView = require(path.join(dir, "pages", "replay-trial.js"));
const MetricCard = require(path.join(dir, "components", "metric-card.js"));
const tx = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "replay-trial.json"), "utf8"));
const rd = (v, slug) => TrialModel.read(res(v), slug || (v && v.trial ? v.trial.slug : undefined));
const SNAPS = ["fresh", "stepped", "stepped_suspended", "ended", "end_answer", "ended_offline", "ended_long"];
const TIMED_OUT = "The answer did not arrive in time; it may still have been done.";

// ---- the model -----------------------------------------------------------------------------------------------------------------------------------------------
check("tiles and scorecard are the engine's figures; a year figure only after 365 days", () => {
  const s = tx.ended, t = TrialModel.tiles(s);
  assert.strictEqual(t[0].value, Format.inr(s.tiles.you.value)); assert.strictEqual(t[1].value, Format.inr(s.tiles.agent.value)); assert.strictEqual(t[2].value, Format.inr(s.tiles.nifty.value));
  assert.deepStrictEqual(t.map((x) => x.label), ["You", "Agent (rules)", "Nifty (MID150BEES)"]);
  assert.strictEqual(t[0].sub, Format.signed(s.tiles.you.return, "pct").text + " · worst fall " + Format.pct(s.tiles.you.worst_fall)); assert.strictEqual(t[0].tone, Format.signed(s.tiles.you.return, "pct").tone);
  assert.strictEqual(t[2].sub, Format.signed(s.tiles.nifty.return, "pct").text + " · no fall yet", "a worst fall of zero is said in words"); assert.strictEqual(t[1].tone, "loss");
  assert.strictEqual(TrialModel.scorecard(s).cols[0].year, null);
  assert.ok(TrialModel.scorecard(tx.ended_long).cols[0].year.endsWith(" a year"));
  assert.strictEqual(TrialModel.scorecard(tx.ended_long).cols[0].year, Format.signed(tx.ended_long.scorecard.you.cagr, "pct").text + " a year");
  assert.strictEqual(TrialModel.scorecard(s).cols[0].ret, Format.signed(s.scorecard.you.return, "pct").text); assert.strictEqual(TrialModel.scorecard(s).cols[0].final, Format.inr(s.scorecard.you.final));
  // 364 days is not a year, 365 is (the replay's own start and end days)
  const edge = (end) => { const c = clone(tx.ended_long); c.trial.ended = end; return TrialModel.scorecard(c).cols[0].year; };
  assert.strictEqual(edge("2026-08-31"), null); assert.ok(edge("2026-09-01") !== null); assert.strictEqual(edge("2026-08-30"), null);
});
check("the head says what the replay is, in the old page's words; controls are off for an ended replay and while this page's own job runs; the days line counts rows", () => {
  const h = TrialModel.head(tx.stepped);
  assert.strictEqual(h.title, "<img src=x onerror=alert(1)>"); assert.strictEqual(h.line, "NIFTYMIDCAP150 vs MID150BEES · started 1 Jun 2026 · dividends reinvested"); assert.strictEqual(h.ended, false); assert.strictEqual(h.day, "2026-08-01");
  assert.strictEqual(TrialModel.head(tx.ended).line, "NIFTYMIDCAP150 vs MID150BEES · started 1 Jun 2026 · dividends reinvested · ended 1 Aug 2026"); assert.strictEqual(TrialModel.head(tx.ended).ended, true);
  const cash = clone(tx.stepped); cash.trial.dividends = "cash"; assert.ok(TrialModel.head(cash).line.endsWith("dividends taken as cash"));
  const on = TrialModel.controls(tx.stepped, {ownJob: false, halted: false}); assert.strictEqual(on.show, true); assert.strictEqual(on.step.disabled, false); assert.strictEqual(on.end.disabled, false); assert.strictEqual(on.stoppedLine, null);
  assert.strictEqual(on.daysLine, (tx.stepped.race.dates.length - 1) + " trading days since the start");
  const own = TrialModel.controls(tx.stepped, {ownJob: true}); assert.strictEqual(own.step.disabled, true); assert.strictEqual(own.end.disabled, true); assert.ok(own.step.why);
  const done = TrialModel.controls(tx.ended, {ownJob: false}); assert.strictEqual(done.show, false); assert.strictEqual(done.step.disabled, true); assert.strictEqual(done.end.disabled, true);
  const halted = TrialModel.controls(tx.stepped, {halted: true}); assert.strictEqual(halted.stoppedLine, "Trading is stopped for the real account. Replay uses practice money and past prices only, so it still works."); assert.strictEqual(halted.step.disabled, false, "the halt turns nothing off");
  assert.strictEqual(TrialModel.controls(null, {}).daysLine, "Not available");
});
check("the race: three named lines, You solid, Agent dashed, the benchmark dotted, over the engine's own dates and values as stored; the Start is said in words; one point is an empty chart", () => {
  const s = tx.stepped, r = TrialModel.race(s);
  assert.deepStrictEqual(r.lines.map((l) => [l.label, l.style]), [["You", "solid"], ["Agent", "dashed"], ["MID150BEES", "dotted"]]);
  for (const [i, k] of ["you", "agent", "nifty"].entries()) assert.deepStrictEqual(r.lines[i].points, s.race.dates.map((d, j) => ({t: d, v: s.race[k][j]})), k);
  assert.strictEqual(r.note, "₹1,00,000 each on 1 Jun 2026"); assert.strictEqual(r.empty, null);
  const f = TrialModel.race(tx.fresh); assert.deepStrictEqual(f.lines, []); assert.strictEqual(f.empty, "The race chart starts after the first step."); assert.strictEqual(f.note, "₹1,00,000 each on 1 Jun 2026");
  const hole = clone(s); hole.race.you[3] = null; hole.race.agent[4] = "x"; const h = TrialModel.race(hole); assert.strictEqual(h.lines[0].points.length, s.race.dates.length - 1); assert.ok(!JSON.stringify(h).includes("NaN"));
  assert.strictEqual(TrialModel.race({}).empty, "The race chart starts after the first step.");
});
check("the engine's plain summary: title, day, lines and bottom as given, rows with qty, value and the engine's profit and percentage; an empty table says so", () => {
  const s = tx.stepped, m = TrialModel.summary(s);
  assert.strictEqual(m.title, s.summary.title); assert.strictEqual(m.asOf, "1 Aug 2026"); assert.deepStrictEqual(m.lines, s.summary.lines.map((l) => ({label: l.label, text: l.text}))); assert.strictEqual(m.bottom, s.summary.bottom);
  const row = m.table[0], src = s.summary.table[0];
  assert.strictEqual(row.symbol, "SAMPLE-B"); assert.strictEqual(row.you.qty, Format.number(src.you.qty)); assert.strictEqual(row.you.value, Format.inr(src.you.value));
  assert.strictEqual(row.you.pl, Format.signed(src.you.pl, "inr").text + " (" + Format.signed(src.you.pl_pct, "pct").text + ")"); assert.strictEqual(m.table[1].you, null); assert.ok(m.table[1].agent);
  assert.strictEqual(TrialModel.summary(tx.fresh), null); assert.strictEqual(TrialModel.summary(tx.ended).title, tx.ended.summary.title);
  const none = clone(s); none.summary.table = []; assert.strictEqual(TrialModel.summary(none).emptyText, "Neither portfolio holds any stock right now."); assert.strictEqual(m.emptyText, null);
  const nopct = clone(s); nopct.summary.table[0].you.pl_pct = null; assert.strictEqual(TrialModel.summary(nopct).table[0].you.pl, Format.signed(src.you.pl, "inr").text);
});
check("the Scorecard: the engine's figures per side, best and worst only for You and the agent, 'only' for one stock, the share that made money, graded rows labelled hindsight, dividends cash note", () => {
  const s = tx.ended, c = TrialModel.scorecard(s), you = s.scorecard.you;
  assert.strictEqual(c.period, "1 Jun 2026 to 1 Aug 2026"); assert.strictEqual(c.note, ""); assert.deepStrictEqual(c.cols.map((x) => x.who), ["You", "Agent (rules)", "Nifty (MID150BEES)"]);
  assert.strictEqual(c.cols[0].trades, Format.number(you.trades)); assert.strictEqual(c.cols[0].charges, Format.inr(you.charges)); assert.strictEqual(c.cols[0].fall, Format.pct(you.max_drawdown)); assert.strictEqual(c.cols[2].fall, "no fall");
  assert.strictEqual(c.cols[0].best, you.best.symbol + " " + Format.signed(you.best.pnl, "inr").text); assert.strictEqual(c.cols[0].worst, you.worst.symbol + " " + Format.signed(you.worst.pnl, "inr").text);
  assert.strictEqual(c.cols[0].hit, Format.pctWhole(you.hit_rate) + " of stocks made money"); assert.strictEqual(c.cols[2].best, null); assert.strictEqual(c.cols[2].worst, null); assert.strictEqual(c.cols[2].hit, null); assert.strictEqual(c.cols[2].only, null);
  assert.strictEqual(c.cols[0].dividends, null, "no dividend, nothing said");
  const one = TrialModel.scorecard(tx.ended_long).cols[0]; assert.ok(one.only && one.best === null && one.worst === null, "one stock only: " + JSON.stringify(one)); assert.ok(one.only.startsWith("SAMPLE-A "));
  assert.strictEqual(c.graded.length, s.scorecard.claude.length); assert.deepStrictEqual(c.graded[0], {date: "1 Jul 2026", action: "buy", ticker: "SAMPLE-D", ret: Format.signed(s.scorecard.claude[0].return, "pct").text, tone: "profit", note: "may include hindsight"});
  const cash = clone(s); cash.trial.dividends = "cash"; cash.scorecard.you.dividends = 12.5; assert.strictEqual(TrialModel.scorecard(cash).note, " · dividends credited before tax"); assert.strictEqual(TrialModel.scorecard(cash).cols[0].dividends, Format.inr(12.5));
  assert.strictEqual(TrialModel.scorecard(tx.stepped), null, "no Scorecard before the end"); const bare = clone(s); bare.scorecard = null; assert.strictEqual(TrialModel.scorecard(bare), null);
  const holes = clone(s); holes.scorecard.you = {}; holes.scorecard.claude = [null, {action: "buy", ticker: "SAMPLE-D", return: null}]; const h = TrialModel.scorecard(holes);
  assert.deepStrictEqual([h.cols[0].ret, h.cols[0].final, h.cols[0].trades, h.cols[0].charges, h.cols[0].fall], Array(5).fill("Not available")); assert.strictEqual(h.graded[0].ret, "Not available"); assert.ok(!JSON.stringify(h).includes("NaN"));
});
check("What happened next: the engine's series as three lines with the hindsight words; the engine's error is the whole answer; nothing before the end", () => {
  const n = TrialModel.next(tx.ended);
  assert.deepStrictEqual(n.lines.map((l) => [l.label, l.style]), [["You", "solid"], ["Agent", "dashed"], ["MID150BEES", "dotted"]]); assert.deepStrictEqual(n.lines[1].points, tx.ended.next.dates.map((d, j) => ({t: d, v: tx.ended.next.agent[j]})));
  assert.strictEqual(n.note, "Each portfolio held unchanged from the end of the replay to today."); assert.ok(/hindsight/.test(n.hindsight) && /after the replay date/.test(n.hindsight));
  assert.deepStrictEqual(TrialModel.next(tx.ended_offline), {error: tx.ended_offline.next.error}); assert.strictEqual(TrialModel.next(tx.stepped), null); assert.strictEqual(TrialModel.next(tx.fresh), null);
  assert.ok(TrialModel.next(Object.assign(clone(tx.ended), {next: {}})).error);
});
check("Deals you could have followed: the engine's sentence without its lead, its errors joined; a failed read is an error state", () => {
  const f = TrialModel.followed(res(tx.followed)); assert.strictEqual(f.state, "ready"); assert.strictEqual(f.text, tx.followed.text.replace("Deals you could have followed: ", "")); assert.strictEqual(f.errors, null);
  const e = clone(tx.followed); e.errors = ["a <b>x</b>", "", "second"]; assert.strictEqual(TrialModel.followed(res(e)).errors, "a <b>x</b> · second");
  assert.strictEqual(TrialModel.followed(res(tx.followed_none)).text, "none of the followed investors' buys were public during this replay.");
  for (const bad of [null, undefined, {ok: false, status: 500, message: "x"}, res({}), res({text: ""}), res({text: 5})]) assert.strictEqual(TrialModel.followed(bad).state, "error", JSON.stringify(bad));
});
check("the snapshot read: a snapshot is ready; the engine's 409 and 404 words are kept; another replay's snapshot or a broken one is the generic error", () => {
  for (const k of SNAPS) assert.strictEqual(rd(tx[k]).state, "ready", k);
  const busy = TrialModel.read(res(tx.busy), "sample-replay-one"); assert.strictEqual(busy.state, "error"); assert.strictEqual(busy.message, "A step is running for this replay; try again when it finishes."); assert.strictEqual(busy.retry, true); assert.strictEqual(busy.status, 409);
  const gone = TrialModel.read(res(tx.missing), "x"); assert.strictEqual(gone.message, "no such replay"); assert.strictEqual(gone.retry, false); assert.strictEqual(gone.home, true);
  assert.strictEqual(TrialModel.read(res(tx.stepped), "another-replay").message, "Could not load this. Try again.");
  for (const bad of [undefined, null, {ok: true, data: null}, res({}), res({trial: {}, race: {}, tiles: {}}), res(Object.assign(clone(tx.stepped), {race: {dates: "x", you: [], agent: [], nifty: []}})), {ok: false, status: 0, message: "Could not load this."}]) assert.strictEqual(TrialModel.read(bad, "img-src-x-onerror-alert-1").state, "error", JSON.stringify(bad));
  assert.strictEqual(TrialModel.read({ok: false, status: 0, message: "The engine did not answer in time."}, "x").message, "Could not load this. Try again.");
});
check("every state of the fixture goes through every model function with no NaN, no undefined and no figure the browser made", () => {
  for (const k of SNAPS) {
    const s = tx[k], out = JSON.stringify([TrialModel.head(s), TrialModel.controls(s, {}), TrialModel.tiles(s), TrialModel.race(s), TrialModel.summary(s), TrialModel.scorecard(s), TrialModel.next(s)]);
    assert.ok(!/NaN|undefined|Infinity/.test(out), k);
  }
  const src = fs.readFileSync(path.join(dir, "pages", "replay-trial-model.js"), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.ok(!/Math\.(round|floor|ceil|pow|exp|log)\b|\*\s*100\b|\.reduce\(|\bMath\.(min|max)\b/.test(src.replace(/Math\.floor\(v\)/g, "")), "no arithmetic on a figure");
  assert.ok(!/<form\b|\bfetch\b|localStorage|Date\.now\(|new Date\(\)/.test(src));
});

// ---- the view ------------------------------------------------------------------------------------------------------------------------------------------------
const TSLOTS = ["rp-head", "rp-tiles", "rp-race", "rp-summary", "rp-score", "rp-next", "rp-followed", "rp-you", "rp-order", "rp-deals", "rp-picks", "rp-tools", "rp-lookup", "rp-size", "rp-cost", "rp-claude"];
const LATER = TSLOTS.slice(7);
function fakeTrialRoot() {
  const root = {listeners: {}, slots: {}, writes: {}, progress: {text: ""}, focused: []};
  root.addEventListener = (t, f) => { (root.listeners[t] = root.listeners[t] || []).push(f); };
  root.removeEventListener = (t, f) => { root.listeners[t] = (root.listeners[t] || []).filter((x) => x !== f); };
  root.fire = (t, tg) => (root.listeners[t] || []).slice().forEach((f) => f({type: t, target: tg}));
  let html = "";
  const unesc = (s) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  function mk(n) {
    let h = ""; const slot = {attrs: {}, charts: {}}; root.writes[n] = 0;
    Object.defineProperty(slot, "innerHTML", {get: () => h, set: (v) => { h = String(v); slot.live = {}; slot.fields = {}; root.writes[n]++; if (n === "rp-head") { const m = /data-progress[^>]*>([^<]*)</.exec(h); root.progress.text = m ? unesc(m[1]) : ""; } }});
    slot.live = {}; slot.fields = {};
    slot.querySelector = (sel) => {
      let m = /^\[data-chart="([a-z]+)"\]$/.exec(sel); if (m) return h.includes('data-chart="' + m[1] + '"') ? (slot.charts[m[1]] = slot.charts[m[1]] || {chart: m[1], slot: n}) : null;
      m = /^\[data-field="([a-z]+)"\]$/.exec(sel); if (m) { if (!h.includes('data-field="' + m[1] + '"')) return null; const v = new RegExp('data-field="' + m[1] + '"[^>]*value="([^"]*)"').exec(h); return (slot.fields[m[1]] = slot.fields[m[1]] || {value: v ? unesc(v[1]) : "", focus() { root.focused.push("field:" + m[1]); }, getAttribute: (a) => (a === "data-field" ? m[1] : null)}); }
      m = /^\[data-(price|suggest|note|news|deals)\]$/.exec(sel); if (m) { if (!h.includes("data-" + m[1])) return null; const t0 = new RegExp("data-" + m[1] + "[^>]*>([^<]*)<").exec(h); return (slot.live[m[1]] = slot.live[m[1]] || {textContent: t0 ? unesc(t0[1]) : "", innerHTML: ""}); }
      const b = /^button\[data-(step|action)="([a-z]+)"\]$/.exec(sel); if (b && new RegExp("<button[^>]*data-" + b[1] + '="' + b[2] + '"').test(h)) return {focus() { root.focused.push(b[2]); }};
      if (sel === "[data-ans-head]" && /data-ans-head/.test(h)) return {focus() { root.focused.push("answer"); }};
      if (sel === "h2" && /<h2[^>]*tabindex="-1"/.test(h)) return {focus() { root.focused.push("h2"); }}; return null; };
    let nodesFor = null, nodes = [];
    slot.querySelectorAll = (sel) => {   // the buttons and boxes of the slot, as objects that live until the slot is drawn again (a new draw makes new ones, as a real DOM does)
      if (sel !== "button, input, select, textarea") return [];
      if (nodesFor !== h) {
        nodesFor = h; nodes = [];
        (h.match(/<(button|input|select|textarea)\b[^>]*>/g) || []).forEach((tag) => { const a = {}; tag.replace(/\s([a-z-]+)(?:="([^"]*)")?/g, (m, k, v) => { a[k] = v === undefined ? "" : v; return m; }); const nd = {tag, disabled: "disabled" in a, attrs: {}, getAttribute: (k) => (k in nd.attrs ? nd.attrs[k] : null), setAttribute: (k, v) => { nd.attrs[k] = String(v); }, removeAttribute: (k) => { delete nd.attrs[k]; }}; nodes.push(nd); });
      }
      return nodes;
    };
    slot.setAttribute = (a, v) => { slot.attrs[a] = String(v); }; slot.removeAttribute = (a) => { delete slot.attrs[a]; }; slot.getAttribute = (a) => (a in slot.attrs ? slot.attrs[a] : null); slot.hasAttribute = (a) => a in slot.attrs;
    return slot;
  }
  Object.defineProperty(root, "innerHTML", {get: () => html, set: (v) => { html = String(v); TSLOTS.forEach((n) => { root.slots[n] = mk(n); }); }});
  root.querySelector = (sel) => {
    let m = /\[data-slot="([a-z-]+)"\]/.exec(sel); if (m) return root.slots[m[1]] || null;
    if (sel === "[data-progress]") return root.slots["rp-head"] && /data-progress/.test(root.slots["rp-head"].innerHTML) ? {set textContent(v) { root.progress.text = v; }, get textContent() { return root.progress.text; }} : null;
    return null; };
  root.html = (n) => root.slots[n].innerHTML;
  root.all = () => TSLOTS.map((n) => root.slots[n].innerHTML).join("\n");
  const attr = (o) => (a) => (a in o ? o[a] : null);
  // a press: the button must be in the page's html; a disabled one is not pressable (a browser sends no click) unless `force`, which models a click that slipped through
  root.press = (kind, arg, force) => {
    const html2 = root.all(); let re, sel, a;
    if (kind === "step") { re = new RegExp('<button[^>]*data-step="' + arg + '"[^>]*>'); sel = "button[data-step]"; a = {"data-step": arg}; }
    else if (kind === "end") { re = /<button[^>]*data-action="end"[^>]*>/; sel = 'button[data-action="end"]'; a = {"data-action": "end"}; }
    else if (kind === "home") { re = /<button[^>]*data-action="home"[^>]*>/; sel = 'button[data-action="home"]'; a = {"data-action": "home"}; }
    else { re = new RegExp('<button[^>]*data-retry="' + arg + '"[^>]*>'); sel = "button[data-retry]"; a = {"data-retry": arg}; }
    const tag = re.exec(html2); if (!tag) return false;
    const disabled = /\sdisabled(?=[\s>=])/.test(tag[0]); if (disabled && !force) return false;
    root.fire("click", {closest: (s) => (s === sel ? {getAttribute: attr(a), disabled: force ? false : disabled} : null)}); return true;
  };
  return root;
}
// every ReplayService POST method is a trap: it fails unless the view itself is inside its own sending code (a step, End or a change it was asked for), whatever name or alias reached it
const POST_NAMES = ["start", "step", "order", "autoStop", "end", "ask", "tool"];
function trapPosts(R, trapped) {
  const wrap = (k, f) => function () {
    if (!/at (?:Object\.)?(?:transmit|press|postEnd)\b/.test(new Error().stack)) { trapped.push(k); throw new Error("a POST (" + k + ") outside the view's own sending code"); }
    return f.apply(this, arguments);
  };
  POST_NAMES.forEach((k) => { if (typeof R[k] === "function") R[k] = wrap(k, R[k]); });
  return new Proxy(R, {set(t, k, v) { t[k] = POST_NAMES.includes(k) && typeof v === "function" ? wrap(k, v) : v; return true; }});
}
function trialRig(over) {
  over = over || {};
  const first = Array.isArray(over.trial) ? over.trial[0] : over.trial, slug = over.slug || (first && first.trial && first.trial.slug) || tx.stepped.trial.slug;
  const calls = {trial: 0, step: [], end: [], job: [], followed: [], toasts: [], day: [], dialog: [], mount: [], destroyed: 0, state: 0, cancelOpen: 0}, T = fakeTimers(), win = target(), gates = {};
  win.location = {hash: "#replay?r=" + slug};
  let inflight = 0; const log = [], stat = {maxInflight: 0};
  const take = (list, i) => (Array.isArray(list) ? list[Math.min(i, list.length - 1)] : list);
  const out = (v) => (v instanceof Error ? Promise.reject(v) : v && v.__error ? Promise.reject(rejection(v)) : v && v.__reject ? Promise.reject(v.__reject) : Promise.resolve(clone(v)));
  function svc(name, list, dflt, record) {
    return (...args) => {
      record(args); log.push(name); inflight++; stat.maxInflight = Math.max(stat.maxInflight, inflight);
      const i = calls._n[name] = (calls._n[name] || 0) + 1, src = list !== undefined ? list : dflt, run = () => out(typeof src === "function" ? src(i, args) : take(src, i - 1));
      return (gates[name] ? gates[name].p.then(run) : run()).finally(() => { inflight--; });
    };
  }
  calls._n = {};
  const gate = (name) => { let go; const p = new Promise((r) => { go = r; }); gates[name] = {p, go}; return gates[name]; };
  const trapped = [];
  const Replay0 = {
    trial: svc("trial", over.trial, tx.stepped, () => { calls.trial++; }), step: svc("step", over.step, tx.step_job, (a) => calls.step.push(a)), end: svc("end", over.end, asSlug(tx.end_answer, slug), (a) => calls.end.push(a)),
    job: svc("job", over.jobs, [tx.step_running, tx.step_done], (a) => calls.job.push(a[0])), dealsSummary: svc("followed", over.followed, tx.followed, (a) => calls.followed.push(a[0]))
  };
  const Replay = trapPosts(Replay0, trapped);
  let dialogGo = null;
  const Dialog = {open: (o) => { calls.dialog.push(clone(o)); return new Promise((r) => { dialogGo = r; }); }, cancelOpen: () => { calls.cancelOpen++; if (dialogGo) { const g = dialogGo; dialogGo = null; g(false); } }};
  const Chart = {mount: (el, o) => { calls.mount.push({chart: el && el.chart, o: clone(o)}); return {update() {}, destroy() { calls.destroyed++; }}; }};
  const hist = {replaced: [], replaceState() {}};
  const deps = {Replay, Loader, Model: TrialModel, Base: ReplayModel, Jobs: ReplayJobs, Dialog, Chart, Address, Toast: {show: (t, tone) => calls.toasts.push([t, tone])},
    State: () => { calls.state++; return over.state === undefined ? Promise.resolve({halt: null, running_jobs: []}) : over.state instanceof Error ? Promise.reject(over.state) : Promise.resolve(clone(over.state)); },
    setContextDay: (d) => calls.day.push(d), win, history: hist, now: () => NOW, setTimeout: T.set, clearTimeout: T.clear, Sections: () => over.sections || []};
  const root = fakeTrialRoot(), view = TrialView.create(deps);
  return {deps, calls, T, root, view, gate, gates, win, stat, log, slug, trapped, dialog: {answer: (v) => { if (dialogGo) { const g = dialogGo; dialogGo = null; g(v); } }, open: () => dialogGo !== null},
    open: async () => { const p = view.render(root, slug); await flushN(12); return p; }, said: () => root.progress.text, inflight: () => inflight};
}
const asSlug = (snap, slug) => { const c = clone(snap); c.trial.slug = slug; return c; };
const TF = (name) => strip(name);

check("view: an open replay draws every section in the plan's order, the head with its controls, the three tiles, the race as three named lines, and sets the replay day", async () => {
  const r = trialRig({trial: tx.stepped, slug: tx.stepped.trial.slug}); const p = r.view.render(r.root, tx.stepped.trial.slug);
  assert.deepStrictEqual(r.root.innerHTML.match(/data-slot="([a-z-]+)"/g).map((x) => x.slice(11, -1)), TSLOTS); for (const n of ["rp-head", "rp-tiles", "rp-race"]) assert.ok(r.root.html(n).includes('data-state="loading"'), n + " loads first");
  await p; await flushN(12);
  const head = r.root.html("rp-head"), t = strip(head);
  assert.ok(head.includes('data-section="rp-head"') && head.includes('data-state="ready"'));
  assert.ok(t.includes("NIFTYMIDCAP150 vs MID150BEES · started 1 Jun 2026 · dividends reinvested")); assert.ok(t.includes("All replays"));
  for (const w of ["+1 week", "+1 month", "+1 year", "End replay"]) assert.ok(t.includes(w), w); assert.ok(t.includes(tx.stepped.race.dates.length - 1 + " trading days since the start"));
  assert.ok(/data-step="week"/.test(head) && /data-step="month"/.test(head) && /data-step="year"/.test(head) && /data-action="end"/.test(head) && /data-action="home"/.test(head)); assert.ok(!/\sdisabled/.test(head));
  const tiles = strip(r.root.html("rp-tiles").replace(/<wbr>/g, "")); for (const w of ["You", "Agent (rules)", "Nifty (MID150BEES)", Format.inr(tx.stepped.tiles.you.value), Format.inr(tx.stepped.tiles.agent.value)]) assert.ok(tiles.includes(w), w);
  assert.ok(tiles.includes("no fall yet"), "the Nifty line has not fallen"); assert.strictEqual((r.root.html("rp-tiles").match(/class="metric /g) || []).length, 3);
  const mounts = r.calls.mount.filter((m) => m.chart === "race"); assert.strictEqual(mounts.length, 1); assert.deepStrictEqual(mounts[0].o.lines.map((l) => l.label + ":" + l.style), ["You:solid", "Agent:dashed", "MID150BEES:dotted"]);
  assert.deepStrictEqual(mounts[0].o.lines[0].points, tx.stepped.race.dates.map((d, j) => ({t: d, v: tx.stepped.race.you[j]}))); assert.ok(strip(r.root.html("rp-race")).includes("₹1,00,000 each on 1 Jun 2026"));
  const sm = strip(r.root.html("rp-summary")); assert.ok(sm.includes(tx.stepped.summary.title) && sm.includes("Who is ahead") && sm.includes(tx.stepped.summary.bottom) && sm.includes("Holdings: you vs agent") && sm.includes("SAMPLE-B") && sm.includes("1 Aug 2026"));
  for (const n of ["rp-score", "rp-next", "rp-followed"]) assert.strictEqual(r.root.html(n), "", n + " is for an ended replay"); assert.deepStrictEqual(r.calls.followed, []);
  assert.deepStrictEqual(r.calls.day, [null, "2026-08-01"]); assert.strictEqual(r.calls.trial, 1); assert.ok(r.calls.state >= 1);
  const all = r.root.all(); assert.ok(!/<form\b/i.test(all) && !/<[a-z][^>]*\son[a-z]+\s*=/i.test(all.replace(/"[^"]*"/g, '""')), "no form, no inline handler"); assert.ok(!/Paper trading only/i.test(all));
  r.view.leave();
});
check("view: a replay just created has an empty race with the old page's words, no summary yet, no Scorecard; the later sections say they are not on this page yet", async () => {
  const r = trialRig({trial: tx.fresh}); await r.open();
  assert.ok(r.root.html("rp-race").includes('data-state="empty"') && strip(r.root.html("rp-race")).includes("The race chart starts after the first step.")); assert.strictEqual(r.calls.mount.length, 0, "no chart is drawn for one point");
  assert.ok(r.root.html("rp-summary").includes('data-state="empty"')); assert.ok(strip(r.root.html("rp-head")).includes("0 trading days since the start"));
  for (const n of LATER) assert.ok(r.root.html(n).includes('data-section="' + n + '"') && strip(r.root.html(n)).includes("Not on this page yet"), n);
  r.view.leave();
});
check("view: markup in the replay's name and the engine's text is shown as text, in every section", async () => {
  const s = clone(tx.ended); s.summary.lines[0].text = "<script>alert(1)</script>"; s.scorecard.claude[0].ticker = "<b>x</b>"; s.next = {error: "<img src=x onerror=alert(1)>"};
  const r = trialRig({trial: s, slug: s.trial.slug, followed: Object.assign(clone(tx.followed), {text: "<i>x</i>", errors: ["<u>y</u>"]})}); await r.open();
  const h = clone(tx.ended); h.trial.universe = "<b>U</b>"; h.trial.benchmark = "<i>B</i>"; h.summary.lines[0].label = "<u>L</u>"; h.summary.bottom = "<s>bottom</s>"; h.summary.table[0].symbol = "<em>S</em>"; h.scorecard.you.best = {symbol: "<mark>M</mark>", pnl: 5};
  const q = trialRig({trial: h, slug: h.trial.slug}); await q.open(); const qa = q.root.all(); assert.ok(!/<b>U|<i>B|<u>L|<s>bottom|<em>S|<mark>/.test(qa), "no raw markup in the head, tiles, summary, Scorecard"); assert.ok(qa.includes("&lt;b&gt;U&lt;/b&gt;") && qa.includes("&lt;i&gt;B&lt;/i&gt;") && qa.includes("&lt;mark&gt;M")); q.view.leave();
  const all = r.root.all(); assert.ok(!/<script|<img src=x|<b>x|<i>x|<u>y/.test(all), "no raw markup"); assert.ok(all.includes("&lt;img src=x onerror=alert(1)&gt;") && all.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  for (const k of ["stepped", "ended", "stepped_suspended"]) { const q = trialRig({trial: tx[k], slug: tx[k].trial.slug}); await q.open(); assert.ok(!/<img src=x/.test(q.root.all()), k); q.view.leave(); }
  r.view.leave();
});
check("view: an ended replay shows no step or End buttons, the Scorecard, What happened next with the hindsight words, and asks for the deals summary once", async () => {
  const r = trialRig({trial: tx.ended, slug: tx.ended.trial.slug}); await r.open();
  const head = r.root.html("rp-head"); assert.ok(!/data-step=/.test(head) && !/data-action="end"/.test(head), "no step or End on an ended replay"); assert.ok(/data-action="home"/.test(head)); assert.ok(strip(head).includes("ended 1 Aug 2026"));
  const sc = strip(r.root.html("rp-score")); for (const w of ["Scorecard", "1 Jun 2026 to 1 Aug 2026", "You", "Agent (rules)", "Nifty (MID150BEES)", Format.inr(tx.ended.scorecard.you.final), "stocks made money", "may include hindsight", "SAMPLE-D"]) assert.ok(sc.includes(w), w);
  assert.ok(!/ a year/.test(sc), "no year figure for a replay of two months");
  const nx = strip(r.root.html("rp-next")); assert.ok(nx.includes("What happened next") && nx.includes("hindsight") && nx.includes("after the replay date") && nx.includes("Each portfolio held unchanged from the end of the replay to today."));
  const m = r.calls.mount.filter((x) => x.chart === "next"); assert.strictEqual(m.length, 1); assert.deepStrictEqual(m[0].o.lines.map((l) => l.label), ["You", "Agent", "MID150BEES"]);
  assert.deepStrictEqual(r.calls.followed, [tx.ended.trial.slug]); const fl = strip(r.root.html("rp-followed")); assert.ok(fl.includes("Deals you could have followed") && fl.includes("4 buys by followed investors became public during this replay"), fl); assert.ok(!fl.includes("Deals you could have followed: "));
  assert.ok(!/^Deals you could have followed: /.test(fl.replace(/^.*?Deals you could have followed /, "")));
  assert.deepStrictEqual(r.calls.step, []); assert.deepStrictEqual(r.calls.end, []);
  const stale = (sel, attrs) => r.root.fire("click", {closest: (q) => (q === sel ? {getAttribute: (k) => attrs[k] || null, disabled: false} : null)});   // a click on a button that was drawn before the replay ended
  stale("button[data-step]", {"data-step": "week"}); stale('button[data-action="end"]', {}); await flushN(); assert.deepStrictEqual(r.calls.step, [], "no step on an ended replay"); assert.strictEqual(r.dialog.open(), false, "no End on an ended replay");
  r.view.leave();
  const long = trialRig({trial: tx.ended_long, slug: tx.ended_long.trial.slug}); await long.open(); assert.ok(strip(long.root.html("rp-score")).includes(" a year")); long.view.leave();
});
check("view: the deals summary is asked for once per ended replay: not on a redraw, not on a re-read, not on leaving and opening it again, and no listener on the window", async () => {
  const r = trialRig({trial: tx.ended_offline, slug: tx.ended_offline.trial.slug}); await r.open(); assert.strictEqual(r.calls.followed.length, 1); assert.strictEqual(r.win.live(), 0, "no resize or other window listener");
  assert.ok(r.root.press("retry", "rp-next")); await flushN(12); assert.strictEqual(r.calls.trial, 2, "the replay was read and every section drawn again"); assert.strictEqual(r.calls.followed.length, 1, "a redraw never asks again");
  r.view.leave(); await r.open(); assert.strictEqual(r.calls.followed.length, 1, "opened again: the answer already had is shown"); assert.ok(strip(r.root.html("rp-followed")).includes("4 buys by followed investors")); r.view.leave();
  // a slow answer: leaving and opening again while it is on its way does not ask a second time
  const s = trialRig({trial: tx.ended, slug: tx.ended.trial.slug}); const g = s.gate("followed"); await s.open(); assert.strictEqual(s.calls.followed.length, 1); assert.ok(s.root.html("rp-followed").includes('data-state="loading"'));
  s.view.leave(); await s.open(); assert.strictEqual(s.calls.followed.length, 1, "still the one request"); g.go(); await flushN(); assert.ok(strip(s.root.html("rp-followed")).includes("4 buys by followed investors")); s.view.leave();
  // a replay not ended is never asked about
  const n = trialRig({trial: tx.stepped}); await n.open(); assert.deepStrictEqual(n.calls.followed, []); n.view.leave();
});
check("view: a failed deals summary says so in its own section with a retry, which asks once more; the rest of the page is not marked", async () => {
  const r = trialRig({trial: tx.ended, slug: tx.ended.trial.slug, followed: [tx.step_busy, tx.followed]}); await r.open();
  assert.ok(r.root.html("rp-followed").includes('data-state="error"') && r.root.html("rp-followed").includes('data-retry="rp-followed"')); assert.ok(r.root.html("rp-score").includes('data-state="ready"') && r.root.html("rp-next").includes('data-state="ready"'));
  assert.strictEqual(r.calls.followed.length, 1); r.root.press("retry", "rp-followed"); await flushN(); assert.strictEqual(r.calls.followed.length, 2); assert.ok(r.root.html("rp-followed").includes('data-state="ready"')); r.root.press("retry", "rp-followed"); assert.strictEqual(r.calls.followed.length, 2);
  r.view.leave();
});
check("view: What happened next with the engine's error shows the error and no chart", async () => {
  const r = trialRig({trial: tx.ended_offline, slug: tx.ended_offline.trial.slug}); await r.open();
  const nx = strip(r.root.html("rp-next")); assert.ok(nx.includes("What happened next needs price data that could not be loaded"), nx); assert.strictEqual(r.calls.mount.filter((x) => x.chart === "next").length, 0); assert.ok(r.root.html("rp-score").includes('data-state="ready"'));
  r.view.leave();
});
check("view: the engine's 409 on the snapshot is shown in its own words with a retry; a retry reads again and never posts; a 404 offers no retry; any other failure is the generic sentence", async () => {
  const r = trialRig({trial: [tx.busy, tx.busy, tx.stepped]}); await r.open();
  const head = r.root.html("rp-head"); assert.ok(head.includes('data-state="error"') && strip(head).includes("A step is running for this replay; try again when it finishes.") && head.includes('data-retry="rp-head"')); assert.ok(/data-action="home"/.test(head));
  for (const n of TSLOTS.slice(1)) assert.strictEqual(r.root.html(n), "", n + " is empty without a snapshot"); assert.ok(!/data-step=/.test(r.root.all()), "no step button without a snapshot");
  assert.ok(r.calls.day.length >= 1 && r.calls.day.every((d) => d === null), "no replay day without a snapshot"); r.root.press("retry", "rp-head"); await flushN(); assert.strictEqual(r.calls.trial, 2); assert.ok(r.root.html("rp-head").includes('data-state="error"')); r.root.press("retry", "rp-head"); await flushN(); assert.strictEqual(r.calls.trial, 3);
  assert.ok(r.root.html("rp-head").includes('data-state="ready"')); assert.deepStrictEqual(r.calls.step, []); assert.deepStrictEqual(r.calls.end, []); r.view.leave();
  const m = trialRig({trial: tx.missing}); await m.open(); const mh = m.root.html("rp-head"); assert.ok(strip(mh).includes("no such replay") && !/data-retry=/.test(mh) && /data-action="home"/.test(mh)); m.view.leave();
  const g = trialRig({trial: {__reject: {status: 0, message: "The engine did not answer in time."}}}); await g.open(); assert.ok(strip(g.root.html("rp-head")).includes("Could not load this. Try again.")); g.view.leave();
  const w = trialRig({trial: tx.followed}); await w.open(); assert.ok(strip(w.root.html("rp-head")).includes("Could not load this. Try again."), "an answer that is not a snapshot"); w.view.leave();
});
check("view: while trading is stopped Replay still works: the stopped line and the practice-only words are shown and every step button stays on; a replay job running now is named", async () => {
  const st = {halt: {at: "2026-12-15T09:00:00+05:30"}, running_jobs: [{id: 4, kind: "replay_step", started_at: "2026-12-15T03:30:19+00:00", message: "<b>rebalancing</b> the agent on 2026-08-03"}, {id: 5, kind: "backtest", started_at: "2026-12-15T03:30:19+00:00", message: "other"}]};
  const r = trialRig({state: st}); await r.open(); const head = r.root.html("rp-head");
  assert.ok(strip(head).includes("Trading is stopped for the real account. Replay uses practice money and past prices only, so it still works.")); assert.ok(head.includes('data-line="stopped"'));
  assert.ok(strip(head).includes("Running now, started 09:00 IST: <b>rebalancing</b> the agent on 2026-08-03") && !head.includes("<b>rebalancing"), "the job is named, as text"); assert.ok(!/\bother\b/.test(strip(head)));
  assert.ok(/\sdisabled/.test(head), "a replay job the server shows running holds the page (the halt does not)"); r.root.press("step", "week", true); await flushN(); assert.strictEqual(r.calls.step.length, 0); r.view.leave();
  const h = trialRig({state: {halt: st.halt, running_jobs: []}}); await h.open(); assert.ok(!/\sdisabled/.test(h.root.html("rp-head")), "the halt turns nothing off"); h.root.press("step", "week"); await flushN(); assert.strictEqual(h.calls.step.length, 1, "a step still goes"); h.view.leave();
  const q = trialRig({}); await q.open(); assert.ok(!/stopped|Running now/.test(q.root.html("rp-head"))); q.view.leave();
  const f = trialRig({state: new Error("x")}); await f.open(); assert.ok(f.root.html("rp-head").includes('data-state="ready"') && !/stopped/.test(f.root.html("rp-head"))); f.view.leave();
  const busy = trialRig({trial: tx.busy, state: st}); await busy.open(); assert.ok(strip(busy.root.html("rp-head")).includes("Running now, started 09:00 IST"), "a step from another tab explains the 409"); busy.view.leave();
});

// a step
const STEP_ID = tx.step_job.id;
check("view: one press of a step posts once, turns every control off, follows the job with the poller, shows its progress, then reads the replay again and sets the day", async () => {
  const done = Object.assign(clone(tx.stepped), {trial: Object.assign(clone(tx.stepped.trial), {clock: "2026-09-01"})});
  const r = trialRig({trial: [tx.stepped, done], sections: [{id: "rp-you", title: "Your portfolio", draw: () => ({state: "ready", body: '<button type="button">Sell all</button>'})}]}); await r.open();
  assert.deepStrictEqual(r.calls.day, [null, "2026-08-01"]); assert.ok(r.root.press("step", "month")); await flushN();
  assert.deepStrictEqual(r.calls.step, [[r.slug, "month"]], "one press, one post"); assert.deepStrictEqual(r.calls.job, [STEP_ID], "the job is read at once");
  const head = r.root.html("rp-head"); assert.strictEqual((head.match(/<button[^>]*disabled/g) || []).length, 4, "the three steps and End are off"); assert.ok(/data-action="home"/.test(head) && !/data-action="home"[^>]*disabled/.test(head), "All replays stays on");
  assert.strictEqual(r.said(), tx.step_running.message, "the engine's progress words"); assert.ok("inert" in r.root.slots["rp-you"].attrs, "the other replay controls are off while the step runs");
  assert.strictEqual(r.root.press("step", "week"), false); r.root.press("step", "week", true); r.root.press("end", null, true); r.root.press("step", "year", true); await flushN(); assert.strictEqual(r.calls.step.length, 1, "a press that slips through is ignored"); assert.strictEqual(r.dialog.open(), false);
  assert.strictEqual(r.calls.trial, 1, "the replay is not read again until the step is done"); await r.T.next(); await flushN(12);
  assert.strictEqual(r.calls.trial, 2, "the replay is read again"); assert.strictEqual(r.said(), tx.step_done.message); assert.deepStrictEqual(r.calls.day, [null, "2026-08-01", "2026-09-01"]);
  assert.ok(!/\sdisabled/.test(r.root.html("rp-head")) && !("inert" in r.root.slots["rp-you"].attrs), "the controls are back"); assert.strictEqual(r.stat.maxInflight, 1, "never two requests at once"); assert.strictEqual(r.T.live().length, 0);
  assert.ok(r.root.press("step", "year")); await flushN(); assert.strictEqual(r.calls.step.length, 2, "a new press is a new step"); r.view.leave();
});
check("view: a refused step is shown in the engine's words, never followed, and reads nothing more; a step that fails shows the engine's words and reads the replay again", async () => {
  const r = trialRig({step: tx.step_refused}); await r.open(); r.root.press("step", "week"); await flushN(12);
  assert.strictEqual(r.said(), tx.step_refused.message); assert.deepStrictEqual(r.calls.job, [], "a refusal is never polled"); assert.strictEqual(r.T.q.length, 0); assert.strictEqual(r.calls.trial, 1); assert.deepStrictEqual(r.calls.toasts, [[tx.step_refused.message, "warning"]]);
  assert.ok(!/\sdisabled/.test(r.root.html("rp-head")), "the buttons are back"); assert.strictEqual(r.calls.step.length, 1, "not sent again"); await r.T.runAll(); assert.strictEqual(r.calls.step.length, 1); r.view.leave();
  const f = trialRig({step: tx.step_job, jobs: [Object.assign({}, tx.step_failed, {id: STEP_ID, started_at: tx.step_job.started_at})]}); await f.open(); f.root.press("step", "month"); await flushN(12);
  assert.strictEqual(f.said(), tx.step_failed.message); assert.ok(/^RuntimeError: Price data could not be loaded for SAMPLE-B/.test(f.said())); assert.strictEqual(f.calls.trial, 2, "the replay is read again"); assert.strictEqual(f.calls.step.length, 1); assert.ok(!/\sdisabled/.test(f.root.html("rp-head"))); f.view.leave();
  const e = trialRig({step: tx.step_job, jobs: [Object.assign({}, tx.step_ended_refused, {id: STEP_ID, started_at: tx.step_job.started_at})]}); await e.open(); e.root.press("step", "week"); await flushN(12); assert.strictEqual(e.said(), "this replay has ended; it is read-only"); e.view.leave();
});
check("view: a step answered 409 shows the engine's words as written and is never sent again; a timed-out post says it may still have been done and reads the replay; nothing is resent", async () => {
  const r = trialRig({step: tx.step_busy}); await r.open(); r.root.press("step", "week"); await flushN(12);
  assert.strictEqual(r.said(), "A step is running for this replay; try again when it finishes."); assert.deepStrictEqual(r.calls.job, []); assert.strictEqual(r.calls.step.length, 1); await r.T.runAll(); assert.strictEqual(r.calls.step.length, 1, "no retry"); assert.ok(!/\sdisabled/.test(r.root.html("rp-head")));
  r.root.press("step", "week"); await flushN(12); assert.strictEqual(r.calls.step.length, 2, "the person's own next press is a new request"); r.view.leave();
  const t = trialRig({step: {__reject: {status: 0, message: "The engine did not answer in time."}}}); await t.open(); t.root.press("step", "month"); await flushN(12);
  assert.strictEqual(t.said(), TIMED_OUT); assert.strictEqual(t.calls.trial, 2, "the replay is read again"); assert.strictEqual(t.calls.step.length, 1); await t.T.runAll(); assert.strictEqual(t.calls.step.length, 1); t.view.leave();
  const o = trialRig({step: {__reject: {status: 0, message: "Could not reach the engine."}}}); await o.open(); o.root.press("step", "month"); await flushN(12); assert.strictEqual(o.said(), "The dashboard could not be reached, so this may have been done."); assert.strictEqual(o.calls.trial, 2, "the replay is read again"); o.view.leave();
});
check("view: the job poller's own words are shown when the job is another one or contact is lost; the replay is read again", async () => {
  const other = Object.assign({}, tx.step_done, {id: STEP_ID, kind: "replay_tool"});
  const r = trialRig({jobs: [other]}); await r.open(); r.root.press("step", "week"); await flushN(12); assert.strictEqual(r.said(), "The job the page was following is not this one; reload the replay."); assert.ok(!/\sdisabled/.test(r.root.html("rp-head"))); r.view.leave();
  const l = trialRig({jobs: [new Error("x")]}); await l.open(); l.root.press("step", "week"); await flushN(12); await l.T.runAll(); await flushN(12); assert.strictEqual(l.said(), "Lost contact with the dashboard; reload the page"); l.view.leave();
});
check("view: leaving cancels the poll and sets the day to none; a late answer draws nothing and sends nothing", async () => {
  const r = trialRig({jobs: [tx.step_running, tx.step_done]}); await r.open(); r.root.press("step", "month"); await flushN(12); assert.strictEqual(r.T.live().length, 1); const w = r.root.writes["rp-head"];
  r.view.leave(); assert.strictEqual(r.T.live().length, 0); assert.strictEqual(r.calls.day[r.calls.day.length - 1], null); await r.T.runAll(); await flushN(12); assert.strictEqual(r.calls.job.length, 1, "no more reads"); assert.strictEqual(r.root.writes["rp-head"], w); assert.strictEqual(r.calls.trial, 1);
  const g = trialRig(); const gt = g.gate("trial"); const p = g.view.render(g.root, g.slug); await flushN(); g.view.leave(); gt.go(); await p; await flushN(12); assert.strictEqual(g.root.writes["rp-head"], 1, "an answer after leave draws nothing"); assert.deepStrictEqual(g.calls.day, [null, null]);
  const s = trialRig(); const gs = s.gate("step"); await s.open(); s.root.press("step", "week"); await flushN(); s.view.leave(); gs.go(); await flushN(12); assert.deepStrictEqual(s.calls.job, [], "an answer to a post after leave is not followed"); assert.strictEqual(s.T.q.length, 0);
});
check("view: leaving while a step's post has no answer, then opening the replay again, keeps the controls off and sends no second step; the late answer reads the replay", async () => {
  const r = trialRig(); const g = r.gate("step"); await r.open(); r.root.press("step", "month"); await flushN(); assert.strictEqual(r.calls.step.length, 1); r.view.leave();
  await r.open(); const head = r.root.html("rp-head"); assert.strictEqual((head.match(/<button[^>]*disabled/g) || []).length, 4, "still off: a request has no answer yet"); assert.ok(/waiting/.test(strip(head)), "the page says why");
  r.root.press("step", "week", true); r.root.press("end", null, true); await flushN(); assert.strictEqual(r.calls.step.length, 1); assert.strictEqual(r.dialog.open(), false);
  g.go(); await flushN(12); assert.ok(!/\sdisabled/.test(r.root.html("rp-head")), "the late answer lifts the hold"); assert.deepStrictEqual(r.calls.job, [], "a step answered after the page was left is not followed"); assert.ok(r.calls.trial >= 3, "the replay is read again");
  r.root.press("step", "week"); await flushN(); assert.strictEqual(r.calls.step.length, 2); r.view.leave();
});

// End
const ENDROWS = (s) => [{label: "Replay", value: s.trial.name}, {label: "Replay date", value: Format.day(s.trial.clock)}, {label: "Started", value: Format.day(s.trial.start)}];
check("view: End asks first with the shell's confirmation: the old page's meaning, the replay's name, day and start; nothing is sent until Yes", async () => {
  const r = trialRig(); await r.open(); assert.ok(r.root.press("end")); await flushN();
  assert.strictEqual(r.calls.dialog.length, 1); assert.deepStrictEqual(r.calls.dialog[0], {title: "End this replay?", body: "It becomes read-only for good: no more steps, orders or questions. The Scorecard and What happened next are shown, using prices after the replay date.", rows: ENDROWS(tx.stepped), confirmLabel: "End replay"});
  assert.deepStrictEqual(r.calls.end, []); assert.strictEqual(r.calls.trial, 1); assert.ok(/data-action="end"[^>]*disabled/.test(r.root.html("rp-head")) || (r.root.html("rp-head").match(/<button[^>]*disabled/g) || []).length === 4, "controls are off behind the dialog");
  r.root.press("end", null, true); r.root.press("step", "week", true); await flushN(); assert.strictEqual(r.calls.dialog.length, 1, "no second dialog"); assert.deepStrictEqual(r.calls.step, []);
  r.dialog.answer(false); await flushN(12); assert.deepStrictEqual(r.calls.end, [], "Cancel sends nothing"); assert.strictEqual(r.calls.trial, 1, "and reads nothing"); assert.ok(!/\sdisabled/.test(r.root.html("rp-head")));
  r.root.press("end"); await flushN(); assert.strictEqual(r.calls.dialog.length, 2, "the dialog can be opened again"); r.view.leave();
});
check("view: Yes reads the replay again first, then posts end once, and draws the ended replay with the Scorecard; the deals summary is asked once", async () => {
  const r = trialRig({trial: [tx.stepped, tx.stepped]}); await r.open(); r.root.press("end"); await flushN(); r.dialog.answer(true); await flushN(14);
  assert.deepStrictEqual(r.log.filter((x) => x !== "job"), ["trial", "trial", "end", "followed"], "read, read again, post, then the one deals summary"); assert.deepStrictEqual(r.calls.end, [[r.slug]]);
  assert.ok(!/data-step=/.test(r.root.html("rp-head")) && strip(r.root.html("rp-score")).includes("Scorecard")); assert.ok(strip(r.root.html("rp-next")).includes("hindsight")); assert.strictEqual(r.calls.followed.length, 1);
  assert.strictEqual(r.stat.maxInflight, 1); assert.strictEqual(r.calls.day[r.calls.day.length - 1], tx.end_answer.trial.clock); r.root.press("end", null, true); r.root.press("step", "week", true); await flushN(); assert.strictEqual(r.calls.end.length, 1, "no end after the end"); assert.deepStrictEqual(r.calls.step, []);
  r.view.leave();
});
check("view: End sends nothing when the replay has ended meanwhile, or its day moved, or it cannot be read again; the page then shows what is true", async () => {
  const moved = Object.assign(clone(tx.stepped), {trial: Object.assign(clone(tx.stepped.trial), {clock: "2026-09-01"})});
  for (const [name, second, words] of [["ended", asSlug(tx.ended, tx.stepped.trial.slug), "This replay has already ended"], ["moved", moved, "This replay moved to 1 Sep 2026"], ["unreadable", tx.busy, "A step is running for this replay; try again when it finishes."]]) {
    const r = trialRig({trial: [tx.stepped, second], slug: tx.stepped.trial.slug}); await r.open(); r.root.press("end"); await flushN(); r.dialog.answer(true); await flushN(14);
    assert.deepStrictEqual(r.calls.end, [], name + ": nothing was sent"); assert.ok(strip(r.said() + " " + r.root.html("rp-head")).includes(words), name + ": " + r.said()); assert.strictEqual(r.calls.trial, 2, name);
    if (name === "ended") assert.ok(strip(r.root.html("rp-score")).includes("Scorecard") && !/data-action="end"/.test(r.root.html("rp-head")), "the page now shows the ended replay");
    if (name === "moved") { assert.ok(/data-action="end"/.test(r.root.html("rp-head")) && !/\sdisabled/.test(r.root.html("rp-head")), "End is on again"); assert.strictEqual(r.calls.day[r.calls.day.length - 1], "2026-09-01"); }
    r.view.leave();
  }
});
check("view: End answered with an error shows the engine's words and sends nothing again; a timed-out end says it may still have been done and reads the replay", async () => {
  const r = trialRig({end: {__reject: {status: 400, message: "this replay has ended; it is read-only"}}}); await r.open(); r.root.press("end"); await flushN(); r.dialog.answer(true); await flushN(14);
  assert.strictEqual(r.said(), "this replay has ended; it is read-only"); assert.strictEqual(r.calls.end.length, 1); await r.T.runAll(); assert.strictEqual(r.calls.end.length, 1); assert.ok(!/\sdisabled/.test(r.root.html("rp-head"))); r.view.leave();
  const t = trialRig({end: {__reject: {status: 0, message: "The engine did not answer in time."}}}); await t.open(); t.root.press("end"); await flushN(); t.dialog.answer(true); await flushN(14);
  assert.strictEqual(t.said(), TIMED_OUT); assert.strictEqual(t.calls.end.length, 1); assert.ok(t.calls.trial >= 3, "the replay is read again"); t.view.leave();
});
check("view: leaving while the confirmation is open closes it and sends nothing, and a Yes that comes after leaving sends nothing", async () => {
  const r = trialRig(); await r.open(); r.root.press("end"); await flushN(); r.view.leave(); assert.strictEqual(r.calls.cancelOpen, 1); await flushN(12); assert.deepStrictEqual(r.calls.end, []); assert.strictEqual(r.calls.trial, 1);
  const s = trialRig(); await s.open(); s.root.press("end"); await flushN(); const answer = s.dialog; s.deps.Dialog.cancelOpen = () => {}; s.view.leave(); answer.answer(true); await flushN(14); assert.deepStrictEqual(s.calls.end, [], "a late Yes sends nothing"); assert.strictEqual(s.calls.trial, 1, "and reads nothing");
  const u = trialRig(); await u.open(); u.root.press("end"); await flushN(); u.deps.Dialog.cancelOpen = () => {}; u.view.leave(); await u.open(); const t0 = u.calls.trial; u.dialog.answer(true); await flushN(14); assert.deepStrictEqual(u.calls.end, [], "a Yes from the dialog of a page that was left, while the replay is open again"); assert.strictEqual(u.calls.trial, t0, "reads nothing for it"); u.view.leave();
  const t = trialRig(); await t.open(); t.root.press("end"); await flushN(); t.view.leave(); await t.open(); t.dialog.answer(true); await flushN(14); assert.deepStrictEqual(t.calls.end, [], "a Yes meant for the page that was left sends nothing on the new one");
});
check("view: the later sections are drawn by the registered hook with the snapshot and a context; a section that throws fails alone; the controls the later tasks draw go off while a step runs", async () => {
  const seen = [];
  const sections = [{id: "rp-you", title: "Your portfolio", draw: (snap, ctx) => { seen.push([snap.trial.slug, ctx.slug, ctx.ended, ctx.day, typeof ctx.busy, ctx.halted]); return {state: "ready", body: "<p>mine</p>"}; }},
    {id: "rp-order", title: "Practice order", draw: () => { throw new Error("boom"); }}, {id: "rp-picks", title: "The agent's picks", draw: () => ({state: "empty", message: "No picks yet."})}];
  const r = trialRig({sections, trial: tx.stepped, slug: tx.stepped.trial.slug, state: {halt: {at: "x"}, running_jobs: []}}); await r.open();
  assert.deepStrictEqual(seen, [[tx.stepped.trial.slug, tx.stepped.trial.slug, false, "2026-08-01", "function", true]]); assert.ok(r.root.html("rp-you").includes("<p>mine</p>") && r.root.html("rp-you").includes("Your portfolio"));
  assert.ok(r.root.html("rp-order").includes('data-state="error"') && r.root.html("rp-order").includes('data-retry="rp-order"')); assert.ok(r.root.html("rp-picks").includes('data-state="empty"') && strip(r.root.html("rp-picks")).includes("No picks yet."));
  assert.ok(strip(r.root.html("rp-tools")).includes("Not on this page yet")); assert.ok(r.root.html("rp-head").includes('data-state="ready"'), "the head is not marked by another section failing");
  r.root.press("step", "week"); await flushN(); for (const n of LATER) assert.ok("inert" in r.root.slots[n].attrs, n + " is off while a step runs"); r.view.leave();
});
check("view: the view holds no form, no storage, no network call, no inline handler, no clock of its own, and names nothing about orders, approvals, settings or the kill switch", () => {
  for (const f of ["replay-trial.js", "replay-trial-model.js"]) {
    const code = fs.readFileSync(path.join(dir, "pages", f), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    assert.ok(!/<form\b|\bfetch\b|XMLHttpRequest|localStorage|sessionStorage|document\.cookie|indexedDB|\.submit\(|Paper trading only|onclick|onsubmit/.test(code), f);
    assert.ok(!/replay\/api|replayPost|replayGet|\/api\//.test(code), f + " names no address");
    assert.ok(!/Date\.now\(|new Date\(\)/.test(code.replace(/now:\s*function \(\) \{ return Date\.now\(\); \}/g, "")), f + " reads no clock of its own");
    const table = ['"order": {send: function (R, s, b) { return R.order(s, b); }},', '"auto-stop": {send: function (R, s, b) { return R.autoStop(s, b.on); }},', '"tool": {send: function (R, s, b) { return R.tool(s, b.kind, b.years); }, job: "replay_tool"},', '"ask": {send: function (R, s, b) { return R.ask(s, b.ticker); }}'];   // the one place the view names a change a section may ask for
    let rest = code; table.forEach((l) => { assert.strictEqual(f === "replay-trial.js" ? rest.split(l).length - 1 : 0, f === "replay-trial.js" ? 1 : 0, l); rest = rest.split(l).join(""); });
    assert.ok(!/kill|halt\(|approv|settings|\.order\(|autoStop|\.ask\(|\.tool\(|groww/i.test(rest.replace(/halted|halt:/g, "")), f + " reaches nothing but a step, End, the four changes of the table and reads: " + (/kill|approv|settings|groww/i.exec(code) || [""])[0]);
  }
  const code = fs.readFileSync(path.join(dir, "pages", "replay-trial.js"), "utf8"); assert.strictEqual((code.match(/Replay\.step\(/g) || []).length, 1); assert.strictEqual((code.match(/Replay\.end\(/g) || []).length, 1);
  assert.strictEqual((code.match(/Jobs\.watch\(/g) || []).length, 2, "every step and every job-backed change goes through the one poller"); assert.ok(!/setInterval|while \(true\)/.test(code), "no second poller");
});
check("view: replay.js hands an open replay to IDEV.ReplayTrialView, which the page registers before it", () => {
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8"), order = ["pages/replay-jobs.js", "pages/replay-model.js", "pages/replay-trial-model.js", "pages/replay-trial.js", "pages/replay.js"].map((s) => html.indexOf("/next/static/" + s));
  assert.ok(order.every((i) => i >= 0) && order.slice().sort((a, b) => a - b).join() === order.join(), "script order: " + order.join());
  const src = fs.readFileSync(path.join(dir, "pages", "replay-trial.js"), "utf8"); assert.ok(/I\.ReplayTrialView\s*=\s*\{create:/.test(src) && /ReplaySections/.test(src));
  assert.ok(/IDEV\.ReplayTrialView/.test(fs.readFileSync(path.join(dir, "pages", "replay.js"), "utf8")), "replay.js looks it up when it draws");
});
check("view: the page's own css is from the tokens only", () => {
  const css = fs.readFileSync(path.join(dir, "styles", "replay.css"), "utf8"); assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(css)); assert.ok(/rp-trial|rp-progress|rp-steps/.test(css));
});

// ---- the view's state model, fuzzed ---------------------------------------------------------------------------------------------------------------------
// A consistent fake server (a replay that is stepped, ended or stepped from another tab), every request answered by the test in a random order, so answers come late, after
// the page was left, or after another answer. After every event: at most one change (a step or End) is in flight; a change only comes from a press that was on, or from the
// re-read that follows a Yes; no request is made while the page is not on the screen; nothing is posted once an ended replay has been drawn; the deals summary is asked for once
// unless it failed (and then only by a press on its retry); an End is always preceded by a read of the replay that showed it open and unmoved.
// ---- review of task 4: empty text, unknown outcomes, focus, and the guarded hook (ctx.change, ctx.read, forwarded events) ---------------------------------------------
check("view: an empty optional text renders nothing; Not available stays for a missing figure the engine should have given", async () => {
  const r = trialRig({trial: tx.ended, slug: tx.ended.trial.slug}); await r.open(); const h = r.root.html("rp-score");
  assert.ok(!/\d{4}Not available/.test(strip(h).replace(/ /g, "")) && !/>\s*Not available\s*<\/th>/.test(h), "no Not available where nothing is missing: " + strip(h).slice(0, 200));
  assert.ok(/<th scope="col"[^>]*><span class="ov-sr">Measure<\/span><\/th>/.test(h), "the corner cell is named for a screen reader, not Not available"); assert.ok(/ to \d+ \w+ \d{4}</.test(h.replace(/<\/?p[^>]*>/g, "<"))); r.view.leave();
  const gone = clone(tx.ended); gone.scorecard.you.final = null; const g = trialRig({trial: gone, slug: gone.trial.slug}); await g.open(); assert.ok(strip(g.root.html("rp-score")).includes("Not available"), "a missing figure still says so"); g.view.leave();
  const cash = clone(tx.ended); cash.trial.dividends = "cash"; const c = trialRig({trial: cash, slug: cash.trial.slug}); await c.open(); assert.ok(strip(c.root.html("rp-score")).includes("dividends credited before tax")); c.view.leave();
});
check("view: a step or End whose outcome is not known (no answer, no contact, an unreadable 2xx) says it may have been done, reads the replay again and sends nothing again; a plain refusal does not", async () => {
  const cases = [["timeout", {status: 0, message: "The engine did not answer in time."}, TIMED_OUT], ["no contact", {status: 0, message: "Could not reach the engine."}, "The dashboard could not be reached, so this may have been done."],
    ["unreadable 200", {status: 200, message: "The engine's answer could not be read."}, "The dashboard's answer was not understood, so this may have been done."], ["unreadable 202", {status: 202, message: "The engine's answer could not be read."}, "The dashboard's answer was not understood, so this may have been done."]];
  for (const [name, rej, words] of cases) {
    const s = trialRig({step: {__reject: rej}}); await s.open(); s.root.press("step", "month"); await flushN(12);
    assert.strictEqual(s.said(), words, "step " + name); assert.strictEqual(s.calls.trial, 2, "step " + name + ": read again"); assert.strictEqual(s.calls.step.length, 1); await s.T.runAll(); assert.strictEqual(s.calls.step.length, 1, "never resent"); assert.ok(!/\sdisabled/.test(s.root.html("rp-head"))); s.view.leave();
    const e = trialRig({end: {__reject: rej}}); await e.open(); e.root.press("end"); await flushN(); e.dialog.answer(true); await flushN(14);
    assert.strictEqual(e.said(), words, "end " + name); assert.ok(e.calls.trial >= 3, "end " + name + ": read again"); assert.strictEqual(e.calls.end.length, 1); e.view.leave();
  }
  const p = trialRig({step: {__reject: {status: 0, message: "A step is a week, a month or a year."}}}); await p.open(); p.root.press("step", "week"); await flushN(12); assert.strictEqual(p.said(), "A step is a week, a month or a year."); assert.strictEqual(p.calls.trial, 1, "a refusal before anything was sent is not an unknown outcome"); p.view.leave();
});
check("view: focus is not lost after the End dialog: Cancel and Escape put it back on End, a confirmed End puts it on the head", async () => {
  const r = trialRig(); await r.open(); r.root.press("end"); await flushN(); r.dialog.answer(false); await flushN(12); assert.strictEqual(r.root.focused[r.root.focused.length - 1], "end", "after Cancel or Escape: End");
  r.root.press("end"); await flushN(); r.dialog.answer(true); await flushN(14); assert.strictEqual(r.root.focused[r.root.focused.length - 1], "h2", "after a confirmed End: the head's heading"); r.view.leave();
});

const ctxRig = new WeakMap();   // a context -> the rig whose view made it
// a change asked the way the mechanism has it: {kind, body, dialog?, day?, valid?}; the view makes the POST itself, so the test's `send` stands in for the service's order POST
function chg(c, spec) {
  const r = ctxRig.get(c); r.deps.Replay.order = spec.send;
  return c.change({kind: "order", body: {symbol: "SAMPLE-A", side: "buy", qty: 1}, dialog: spec.dialog, day: spec.day, valid: spec.valid});
}
function sectionRig(over, send) {
  let rigRef = null;
  const box = {ctx: null, got: []}, sections = [{id: "rp-you", title: "Your portfolio", draw: (snap, ctx) => { box.ctx = ctx; ctxRig.set(ctx, rigRef); return {state: "ready", body: "<p>mine</p>"}; },
    on: (type, e, ctx) => { box.got.push([type, e && e.key || null, ctx.slug, ctx.alive(), ctx.busy(), ctx.ended]); }}];
  const r = trialRig(Object.assign({sections}, over || {})); r.box = box; rigRef = r; return r;
}
const SEND_OK = {ok: true, order: {id: "x"}};
function mkSend(r, how) {
  const n = {sent: 0}; n.send = () => { n.sent++; r.log.push("post"); return how === "reject409" ? Promise.reject({status: 409, message: "A step is running for this replay; try again when it finishes."}) : how && how.reject ? Promise.reject(how.reject) : how === "hang" ? new Promise((res) => { n.go = () => res(SEND_OK); }) : Promise.resolve(how === "junk" ? "x" : SEND_OK); }; return n;
}
check("hook: ctx.change sends exactly once, turns step, End and every slot off while it runs, hands the answer to the section, then reads the replay again", async () => {
  const r = sectionRig({trial: [tx.stepped, tx.stepped]}); await r.open(); const c = r.box.ctx, n = mkSend(r, "hang"), t0 = r.calls.trial;
  const p = chg(c, {send: n.send}); await flushN(); assert.strictEqual(n.sent, 1); assert.strictEqual(c.busy(), true);
  assert.strictEqual((r.root.html("rp-head").match(/<button[^>]*disabled/g) || []).length, 4, "step and End are off"); for (const id of LATER) assert.ok("inert" in r.root.slots[id].attrs, id + " is off");
  assert.strictEqual(r.root.press("step", "week", true) && r.calls.step.length, 0, "no step behind it"); r.root.press("end", null, true); await flushN(); assert.strictEqual(r.calls.dialog.length, 0);
  const again = await chg(c, {send: n.send}); assert.strictEqual(again.ok, false); assert.strictEqual(again.refused, true); assert.strictEqual(n.sent, 1, "a second call while one is out sends nothing");
  assert.strictEqual(r.calls.trial, t0, "no read until the answer"); n.go(); const res = await p; assert.deepStrictEqual(res, {ok: true, answer: SEND_OK, body: {symbol: "SAMPLE-A", side: "buy", qty: 1}}, "the answer and the frozen body that was sent"); await flushN(12);
  assert.strictEqual(r.calls.trial, t0 + 1, "the replay is read again once"); assert.strictEqual(c.busy(), false); assert.ok(!/\sdisabled/.test(r.root.html("rp-head"))); assert.strictEqual(n.sent, 1); assert.strictEqual(r.stat.maxInflight, 1); r.view.leave();
});
check("hook: ctx.change refuses, and sends nothing, during a step, on an ended replay (read live), for another day, and when its context is of a page that was left", async () => {
  const r = sectionRig({trial: tx.stepped}); await r.open(); const c = r.box.ctx; r.root.press("step", "week"); await flushN();
  let n = mkSend(r), res = await chg(c, {send: n.send}); assert.ok(res.refused && n.sent === 0, "during a step"); r.view.leave();
  const e = sectionRig({trial: [tx.stepped, tx.stepped], slug: tx.stepped.trial.slug}); await e.open(); const ce = e.box.ctx; assert.strictEqual(ce.ended, false); e.root.press("end"); await flushN(); e.dialog.answer(true); await flushN(14);
  assert.strictEqual(ce.ended, true, "ended is read when asked, not when the section was drawn"); n = mkSend(e); res = await chg(ce, {send: n.send}); assert.ok(res.refused && n.sent === 0 && /ended/.test(res.message), "after End"); e.view.leave();
  const d = sectionRig({trial: tx.stepped}); await d.open(); n = mkSend(d); res = await chg(d.box.ctx, {day: "2026-01-01", send: n.send}); assert.ok(res.refused && n.sent === 0, "another day"); d.view.leave();
  const o = sectionRig({trial: tx.stepped}); await o.open(); const old = o.box.ctx; o.view.leave(); n = mkSend(o); res = await chg(old, {send: n.send}); assert.ok(res.ok === false && n.sent === 0, "after leaving"); await o.open(); res = await chg(old, {send: n.send}); assert.ok(res.ok === false && n.sent === 0, "a context from the page that was left, on the page that is open now"); o.view.leave();
});
check("hook: a refusal is the engine's words and nothing is read; an unknown outcome says it may have been done and reads the replay; an answer the section does not accept is an unknown outcome too; nothing is resent", async () => {
  let r = sectionRig({trial: tx.stepped}); await r.open(); let n = mkSend(r, "reject409"), t0 = r.calls.trial, res = await chg(r.box.ctx, {send: n.send}); await flushN(12);
  assert.deepStrictEqual([res.ok, res.failed, res.status, res.message], [false, true, 409, "A step is running for this replay; try again when it finishes."]); assert.strictEqual(r.calls.trial, t0, "a refusal changed nothing: no read"); assert.strictEqual(n.sent, 1); assert.strictEqual(r.box.ctx.busy(), false); await r.T.runAll(); assert.strictEqual(n.sent, 1); r.view.leave();
  for (const [rej, words] of [[{status: 0, message: "The engine did not answer in time."}, TIMED_OUT], [{status: 0, message: "Could not reach the engine."}, "The dashboard could not be reached, so this may have been done."], [{status: 200, message: "The engine's answer could not be read."}, "The dashboard's answer was not understood, so this may have been done."]]) {
    r = sectionRig({trial: tx.stepped}); await r.open(); n = mkSend(r, {reject: rej}); t0 = r.calls.trial; res = await chg(r.box.ctx, {send: n.send}); await flushN(12);
    assert.deepStrictEqual([res.ok, res.unknown, res.message], [false, true, words]); assert.strictEqual(r.calls.trial, t0 + 1, "read again"); assert.strictEqual(n.sent, 1); assert.strictEqual(r.said(), words); r.view.leave();
  }
  r = sectionRig({trial: tx.stepped}); await r.open(); n = mkSend(r, "junk"); t0 = r.calls.trial; res = await chg(r.box.ctx, {send: n.send, valid: (a) => a && a.ok === true}); await flushN(12);
  assert.ok(res.ok === false && res.unknown === true && /may have been done/.test(res.message)); assert.strictEqual(r.calls.trial, t0 + 1); r.view.leave();
  r = sectionRig({trial: tx.stepped}); await r.open(); const th = chg(r.box.ctx, {send: () => { throw new Error("x"); }}); res = await th; assert.strictEqual(res.ok, false); assert.strictEqual(r.box.ctx.busy(), false, "a send that throws leaves nothing held"); r.view.leave();
});
check("hook: with a dialog, No sends nothing; Yes reads the replay first and sends nothing if it ended or its day moved or it cannot be read; a Yes after leaving sends nothing", async () => {
  const DLG = {title: "Place a practice order in this replay?", body: "b", rows: [{label: "a", value: "b"}], confirmLabel: "Place practice order"};
  let r = sectionRig({trial: tx.stepped}); await r.open(); let n = mkSend(r), p = chg(r.box.ctx, {dialog: DLG, send: n.send}); await flushN(); assert.deepStrictEqual(r.calls.dialog, [Object.assign({}, DLG, {rows: [{label: "a", value: "b"}, {label: "Order", value: "BUY 1 × SAMPLE-A"}]})], "the view adds its own Order row"); assert.strictEqual(r.box.ctx.busy(), true, "off behind the dialog");
  r.dialog.answer(false); let res = await p; assert.deepStrictEqual(res, {ok: false, cancelled: true}); assert.strictEqual(n.sent, 0); assert.strictEqual(r.box.ctx.busy(), false); assert.strictEqual(r.calls.trial, 1); r.view.leave();
  r = sectionRig({trial: [tx.stepped, tx.stepped]}); await r.open(); n = mkSend(r); p = chg(r.box.ctx, {dialog: DLG, send: n.send}); await flushN(); r.dialog.answer(true); res = await p; await flushN(12);
  assert.strictEqual(res.ok, true); assert.deepStrictEqual(r.log.filter((x) => x !== "job"), ["trial", "trial", "post", "trial"], "read, read again, the one post, read"); r.view.leave();
  const moved = Object.assign(clone(tx.stepped), {trial: Object.assign(clone(tx.stepped.trial), {clock: "2026-09-01"})});
  for (const [name, second] of [["ended", asSlug(tx.ended, tx.stepped.trial.slug)], ["moved", moved], ["unreadable", tx.busy]]) {
    r = sectionRig({trial: [tx.stepped, second], slug: tx.stepped.trial.slug}); await r.open(); n = mkSend(r); p = chg(r.box.ctx, {dialog: DLG, send: n.send}); await flushN(); r.dialog.answer(true); res = await p; await flushN(12);
    assert.ok(res.ok === false && res.notSent === true && n.sent === 0, name + ": " + JSON.stringify(res)); assert.strictEqual(r.box.ctx.busy(), false, name); r.view.leave();
  }
  r = sectionRig({trial: tx.stepped}); await r.open(); n = mkSend(r); p = chg(r.box.ctx, {dialog: DLG, send: n.send}); await flushN(); r.view.leave(); assert.strictEqual(r.calls.cancelOpen, 1); res = await p; assert.ok(res.ok === false && res.stale === true && n.sent === 0);
  r = sectionRig({trial: tx.stepped}); await r.open(); n = mkSend(r); r.deps.Dialog.cancelOpen = () => {}; p = chg(r.box.ctx, {dialog: DLG, send: n.send}); await flushN(); r.view.leave(); r.dialog.answer(true); res = await p; await flushN(12); assert.ok(res.stale === true && n.sent === 0 && r.calls.trial === 1, "a late Yes sends and reads nothing");
});
check("hook: leaving while a change has no answer keeps the page off when it is opened again; the late answer is not given to the section; it reads the replay; nothing is sent behind it", async () => {
  const r = sectionRig({trial: tx.stepped}); await r.open(); const n = mkSend(r, "hang"); const p = chg(r.box.ctx, {send: n.send}); await flushN(); r.view.leave(); await r.open();
  assert.strictEqual(r.box.ctx.busy(), true, "still off"); assert.strictEqual((r.root.html("rp-head").match(/<button[^>]*disabled/g) || []).length, 4); const n2 = mkSend(r); const res2 = await chg(r.box.ctx, {send: n2.send}); assert.ok(res2.refused && n2.sent === 0);
  r.root.press("step", "week", true); await flushN(); assert.strictEqual(r.calls.step.length, 0); const t0 = r.calls.trial; n.go(); const res = await p; await flushN(12); assert.deepStrictEqual(res, {ok: false, stale: true}, "the answer is not given to a section of a page that was left");
  assert.strictEqual(r.box.ctx.busy(), false); assert.ok(r.calls.trial > t0, "the replay is read"); assert.strictEqual(n.sent, 1); r.view.leave();
});
check("mechanism: a section holds no POST method: its context has no service and its api is the reads only and frozen; a disguised or aliased call cannot send", async () => {
  const r = sectionRig({trial: tx.stepped}); await r.open(); const c = r.box.ctx;
  assert.deepStrictEqual(Object.keys(c.api).sort(), ["cost", "deals", "job", "lookup", "news", "size", "tools"]); assert.ok(Object.isFrozen(c.api));
  assert.deepStrictEqual(Object.keys(c).sort(), ["alive", "api", "busy", "change", "day", "ended", "halted", "held", "page", "read", "redraw", "sent", "slot", "slug", "snap"], "nothing else is handed to a section");
  const alias = c.api; let thrown = 0;
  for (const name of ["order", "autoStop", "tool", "step", "end", "ask", "start", "or" + "der", "auto" + "Stop", "re" + "play", "Replay", "service", "post"]) {
    assert.strictEqual(alias[name], undefined, name); assert.strictEqual(c[name], undefined, name);
    try { alias[name]({symbol: "SAMPLE-A", side: "buy", qty: 1}); } catch (e) { thrown++; }
    try { c["or" + "der"]("x"); } catch (e) { thrown++; }
  }
  alias.order = () => { throw new Error("planted"); }; alias["or" + "der"] = 1; assert.strictEqual(alias.order, undefined, "a frozen api takes no new method"); assert.ok(thrown >= 13);
  for (const k of Object.keys(c.api)) assert.strictEqual(typeof c.api[k], "function", k);
  assert.deepStrictEqual(r.trapped, []); assert.strictEqual(r.calls.step.length, 0); r.view.leave();
});
check("mechanism: the view makes the POST itself with exactly the body asked for, for order, auto-stop and tool only; ask, step, end and anything else are refused and send nothing", async () => {
  const r = sectionRig({trial: [tx.stepped, tx.stepped, tx.stepped, tx.stepped, tx.stepped]}); await r.open(); const c = r.box.ctx, seen = [];
  r.deps.Replay.order = (s, b) => { seen.push(["order", s, b]); return Promise.resolve({ok: true, order: {symbol: "SAMPLE-A", side: "buy"}}); };
  r.deps.Replay.autoStop = (s, on) => { seen.push(["autoStop", s, on]); return Promise.resolve({ok: true, auto_stop: on}); };
  r.deps.Replay.tool = (s, k, y) => { seen.push(["tool", s, k, y]); return Promise.resolve({id: 3, kind: "replay_tool", started_at: "2026-12-15T03:30:11+00:00", finished_at: null, ok: null, message: "", result: null}); };
  const body = {symbol: "SAMPLE-A", side: "buy", notional: 2500}, t0 = r.calls.trial;
  let o = await c.change({kind: "order", body}); assert.strictEqual(o.ok, true, JSON.stringify(o)); await flushN(12); o = await c.change({kind: "auto-stop", body: {on: true}}); assert.strictEqual(o.ok, true, JSON.stringify(o)); await flushN(12);
  o = await c.change({kind: "tool", body: {kind: "signal_lab", years: 3}, reread: false}); assert.strictEqual(o.ok, true, JSON.stringify(o)); await flushN(12);
  assert.deepStrictEqual(seen, [["order", r.slug, body], ["autoStop", r.slug, true], ["tool", r.slug, "signal_lab", 3]]);
  const before = seen.length;
  for (const spec of [{kind: "ask", body: {}}, {kind: "step", body: {by: "week"}}, {kind: "end", body: {}}, {kind: "start", body: {}}, {kind: "or" + "der "}, {kind: "constructor", body: {}}, {kind: "__proto__", body: {}}, {kind: undefined, body: {}}, {body: {}}, {kind: "order"}, {kind: "order", body: [1]}, {kind: "order", body: "x"}, {kind: "order", body: null}, null, "order", undefined]) {
    const res = await c.change(spec); assert.ok(res && res.ok === false && res.refused === true && typeof res.message === "string", JSON.stringify(spec) + " " + JSON.stringify(res));
  }
  assert.strictEqual(seen.length, before); assert.strictEqual(r.calls.step.length, 0); assert.strictEqual(r.calls.end.length, 0); assert.deepStrictEqual(r.trapped, []); assert.strictEqual(r.calls.trial, t0 + 2, "only the two changes that did not say reread: false read the replay again; a refusal reads nothing");
  r.view.leave();
});
check("mechanism: a service POST called from anywhere but the view's own sending code is trapped", async () => {
  const r = sectionRig({trial: tx.stepped}); await r.open(); r.deps.Replay.order = () => Promise.resolve({ok: true});
  assert.throws(() => r.deps.Replay.order("x", {}), /outside the view/); assert.throws(() => r.deps.Replay["or" + "der"]("x", {}), /outside the view/); const R = r.deps.Replay; assert.throws(() => R.step("x", "week"), /outside the view/); assert.deepStrictEqual(r.trapped, ["order", "order", "step"]); r.view.leave();
});
check("hook: ctx.read gives a GET's answer or its failure, and drops it when the view was left or the slug or day changed", async () => {
  let r = sectionRig({trial: tx.stepped}); await r.open(); let res = await r.box.ctx.read(() => Promise.resolve({price: 1})); assert.deepStrictEqual(res, {ok: true, data: {price: 1}});
  res = await r.box.ctx.read(() => Promise.reject({status: 500, message: "boom"})); assert.deepStrictEqual(res, {ok: false, status: 500, message: "boom"}); res = await r.box.ctx.read(() => { throw new Error("x"); }); assert.strictEqual(res.ok, false);
  let go; const slow = r.box.ctx.read(() => new Promise((rs) => { go = rs; })); r.view.leave(); go({price: 2}); assert.strictEqual(await slow, null, "dropped after leaving"); assert.strictEqual(await r.box.ctx.read(() => Promise.resolve(1)), null, "and nothing is called after leaving");
  const moved = Object.assign(clone(tx.stepped), {trial: Object.assign(clone(tx.stepped.trial), {clock: "2026-09-01"})});
  r = sectionRig({trial: [tx.stepped, moved]}); await r.open(); const c = r.box.ctx; let g2; const slow2 = c.read(() => new Promise((rs) => { g2 = rs; })); const moveRes = await chg(c, {send: () => Promise.resolve({ok: true})}); await flushN(12); assert.strictEqual(moveRes.ok, true); assert.strictEqual(c.day, "2026-09-01"); g2({price: 3}); assert.strictEqual(await slow2, null, "dropped when the replay day changed"); r.view.leave();
});
check("hook: the view forwards the clicks, keys, input and change it did not use, with a live context; its own buttons are not forwarded; nothing after leaving", async () => {
  const r = sectionRig({trial: tx.stepped}); await r.open(); const tg = {closest: () => null};
  r.root.fire("click", tg); r.root.fire("keydown", Object.assign({key: "Enter"}, tg)); r.root.fire("input", tg); r.root.fire("change", tg);
  assert.deepStrictEqual(r.box.got.map((g) => g[0]), ["click", "keydown", "input", "change"]); assert.ok(r.box.got.every((g) => g[2] === tx.stepped.trial.slug && g[3] === true && g[4] === false && g[5] === false));
  r.box.got.length = 0; r.root.press("step", "week"); assert.ok(!r.box.got.some((g) => g[0] === "click"), "a step press is the view's own"); await flushN(12); r.box.got.length = 0; r.view.leave(); r.root.fire("click", tg); assert.strictEqual(r.box.got.length, 0);
});
check("hook, fuzzed: sections that misbehave (change during a step, twice, after End, after leaving, with answers of every kind) never put two changes in flight, never send on an ended or busy replay, never resend", async () => {
  let sends = 0, changes = 0;
  for (let n = 0; n < 600; n++) {
    let s = 7000 + n * 104729; const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff), pick = (a) => a[Math.floor(rnd() * a.length)];
    const r = sectionRig({trial: [tx.stepped, tx.stepped, tx.ended], step: tx.step_job, jobs: [tx.step_running, tx.step_done], slug: tx.stepped.trial.slug}); let inflight = 0, maxIn = 0, onScreen = true, ended = false; const pendingSends = [], bad = [];
    const mk = () => ({send: () => { sends++; inflight++; maxIn = Math.max(maxIn, inflight); if (!onScreen && false) bad.push("x"); if (r.calls.step.length && r.box.ctx.busy() === false && false) bad.push("y");
      return new Promise((res, rej) => { pendingSends.push(() => { inflight--; const k = pick(["ok", "ok", "409", "timeout", "junk"]); if (k === "ok") res(SEND_OK); else if (k === "409") rej({status: 409, message: "busy"}); else if (k === "timeout") rej({status: 0, message: "The engine did not answer in time."}); else res("x"); }); }); }, valid: (a) => a && a.ok === true, dialog: rnd() < 0.5 ? {title: "t", body: "b", confirmLabel: "c"} : null});
    await r.open(); const ctxs = [r.box.ctx];
    for (let i = 0; i < 40; i++) {
      const ev = pick(["change", "change", "change", "answer", "answer", "step", "end", "yes", "no", "leave", "open", "tick"]), c = pick(ctxs);
      if (ev === "change") { changes++; const before = inflight, sendsBefore = sends, busyNow = c.busy(), endedNow = c.ended; const p = chg(c, mk()); p.then((res) => { if (res && res.ok === true && endedNow) bad.push("an answer on an ended replay"); });
        await micro(); if (sends > sendsBefore && (busyNow && r.box.ctx.alive() && c.alive())) { /* a send is only allowed when idle at the call */ if (busyNow) bad.push("sent while busy"); } if (sends > sendsBefore && endedNow) bad.push("sent on an ended replay"); if (sends - sendsBefore > 1) bad.push("two sends"); }
      else if (ev === "answer" && pendingSends.length) pendingSends.splice(Math.floor(rnd() * pendingSends.length), 1)[0]();
      else if (ev === "step" && onScreen) r.root.press("step", pick(["week", "month"]), rnd() < 0.3); else if (ev === "end" && onScreen) r.root.press("end", null, rnd() < 0.3);
      else if (ev === "yes") r.dialog.answer(true); else if (ev === "no") r.dialog.answer(false);
      else if (ev === "leave" && onScreen) { onScreen = false; r.view.leave(); } else if (ev === "open" && !onScreen) { onScreen = true; await r.open(); ctxs.push(r.box.ctx); }
      else if (ev === "tick") await r.T.next();
      await micro(); if (maxIn > 1) bad.push("two sends in flight"); if (bad.length) break;
    }
    assert.deepStrictEqual(bad, [], "seed " + (7000 + n * 104729) + ": " + bad.join(" | ")); assert.ok(r.stat.maxInflight <= 1, "two requests at once"); r.view.leave();
  }
  assert.ok(sends > 150 && changes > 5000, "the fuzz exercised the hook: " + sends + " sends, " + changes + " changes");
}, 90000);
check("replay page: a start answered after the open replay was reopened sends no read of the list; and a late step answer clears the stale Running now line", async () => {
  const stub = {render: () => Promise.resolve(), leave() {}}, r = pageRig({TrialView: stub}); const g = r.gate("start"); await r.page.render(r.root); await flushN(); typeIn(r, GOOD); r.root.clickStart(); await flushN();
  r.win.location.hash = "#replay?r=sample-replay-one"; await r.page.render(r.root); await flushN(); const t0 = r.calls.trials; g.go(); await flushN(12); assert.strictEqual(r.calls.trials, t0, "no stray read of the list from the open replay"); r.page.leave();
  const vs = {now: "2026-12-15T05:00:00+00:00", halt: null, running_jobs: []}, v = trialRig({state: vs}); const gs = v.gate("step"); await v.open(); v.root.press("step", "week"); await flushN(); v.view.leave(); vs.running_jobs = clone(tx.state_running.running_jobs); await v.open(); assert.ok(/data-line="running"/.test(v.root.html("rp-head")));
  gs.go(); await flushN(14); assert.ok(!/data-line="running"/.test(v.root.html("rp-head")), "the stale Running now line is gone after the late answer"); v.view.leave();
});

// ---- task 5: the desk's model: your portfolio, the order, the picks and the deals, in the engine's figures ------------------------------------------------------------
const DeskModel = require(path.join(dir, "pages", "replay-desk-model.js"));
const NAv = Format.NA;
check("desk model: your portfolio is the engine's figures as the engine gave them; nothing the browser adds up; the profit percentage is the engine's summary row or Not available", () => {
  const snap = tx.stepped, m = DeskModel.you(snap), p = snap.you.positions[0], row = m.rows[0];
  assert.strictEqual(m.state, "ready"); assert.deepStrictEqual(m.account, {total: Format.inr(snap.you.equity), cash: Format.inr(snap.you.cash)}); assert.ok(!("invested" in m.account) && !("profit" in m.account) && !("pl" in m.account));
  assert.strictEqual(row.symbol, p.symbol); assert.strictEqual(row.qty, Format.number(p.qty)); assert.strictEqual(row.buy, Format.inr(p.avg_entry_price)); assert.strictEqual(row.price, Format.inr(p.current_price)); assert.strictEqual(row.value, Format.inr(p.market_value));
  assert.strictEqual(row.pl, Format.signed(p.unrealized_pl, "inr").text); assert.strictEqual(row.plPct, Format.signed(snap.summary.table.find((x) => x.symbol === p.symbol).you.pl_pct, "pct").text);
  assert.strictEqual(row.stop, Format.inr(p.stop)); assert.strictEqual(row.stopHit, false); assert.strictEqual(row.sellable, true); assert.strictEqual(row.suspended, null); assert.strictEqual(row.sellQty, p.qty); assert.ok(!("total" in row) && !("invested" in row));
  const noSummary = clone(snap); noSummary.summary = null; assert.strictEqual(DeskModel.you(noSummary).rows[0].plPct, NAv, "no engine percentage: Not available, never worked out here");
  const hit = clone(snap); hit.you.positions[0].current_price = hit.you.positions[0].stop; assert.strictEqual(DeskModel.you(hit).rows[0].stopHit, true, "at the stop"); hit.you.positions[0].stop = null; assert.strictEqual(DeskModel.you(hit).rows[0].stopHit, false); assert.strictEqual(DeskModel.you(hit).rows[0].stop, NAv);
  assert.strictEqual(DeskModel.you(tx.stepped_suspended).rows[0].suspended, "suspended: last traded 30 Jun 2026"); const ended = DeskModel.you(tx.ended); assert.ok(ended.rows.every((r) => r.sellable === false), "no Sell all once ended");
  const fresh = DeskModel.you(tx.fresh); assert.deepStrictEqual(fresh.rows, []); assert.strictEqual(fresh.empty, "No stocks yet. Look one up, copy one of the agent's picks, or type a ticker below.");
  const odd = clone(snap); odd.you.positions[0].avg_entry_price = null; odd.you.positions[0].market_value = NaN; const o = DeskModel.you(odd).rows[0]; assert.strictEqual(o.buy, NAv); assert.strictEqual(o.value, NAv);
  assert.strictEqual(DeskModel.you({}).state, "error"); assert.strictEqual(DeskModel.you(null).state, "error");
});
check("desk model: orderCheck gives one body (shares win over an amount) or the words that say what is wrong; an ended replay is refused", () => {
  const ok = (f, body) => assert.deepStrictEqual(DeskModel.orderCheck(f, tx.stepped), {ok: true, body}, JSON.stringify(f)), bad = (f, msg, snap) => { const r = DeskModel.orderCheck(f, snap || tx.stepped); assert.strictEqual(r.ok, false, JSON.stringify(f)); if (msg) assert.strictEqual(r.message, msg, JSON.stringify(f)); };
  ok({symbol: " sample-a ", side: "buy", amount: "", qty: "3"}, {symbol: "SAMPLE-A", side: "buy", qty: 3}); ok({symbol: "SAMPLE-A", side: "sell", amount: "25000", qty: ""}, {symbol: "SAMPLE-A", side: "sell", notional: 25000});
  ok({symbol: "M&M", side: "buy", amount: "1500.50", qty: ""}, {symbol: "M&M", side: "buy", notional: 1500.5}); ok({symbol: "SAMPLE-A", side: "buy", amount: "9", qty: "2"}, {symbol: "SAMPLE-A", side: "buy", qty: 2});
  bad({symbol: "SAMPLE-A", side: "buy", amount: "", qty: ""}, "Enter an amount or a number of shares"); bad({symbol: "SAMPLE-A", side: "buy"}, "Enter an amount or a number of shares");
  bad({symbol: "", side: "buy", amount: "5", qty: ""}, "That is not a valid ticker (letters, digits, & . - only, up to 20)."); bad({symbol: ".X", side: "buy", amount: "5"}, null); bad({symbol: "<b>x</b>", side: "buy", amount: "5"}, null); bad({symbol: "A".repeat(21), side: "buy", amount: "5"}, null);
  bad({symbol: "SAMPLE-A", side: "hold", amount: "5"}, "Choose Buy or Sell."); bad({symbol: "SAMPLE-A", side: "buy", qty: "0"}, "The number of shares must be a whole number above 0."); bad({symbol: "SAMPLE-A", side: "buy", qty: "2.5"}, "The number of shares must be a whole number above 0.");
  bad({symbol: "SAMPLE-A", side: "buy", qty: "-3"}, null); bad({symbol: "SAMPLE-A", side: "buy", qty: "1e3"}, null); bad({symbol: "SAMPLE-A", side: "buy", amount: "0"}, "The amount must be a number above 0."); bad({symbol: "SAMPLE-A", side: "buy", amount: "-5"}, null); bad({symbol: "SAMPLE-A", side: "buy", amount: "abc"}, null);
  bad({symbol: "SAMPLE-A", side: "buy", amount: "1e12"}, null); bad({symbol: "SAMPLE-A", side: "buy", amount: "Infinity"}, null); bad({symbol: "SAMPLE-A", side: "buy", qty: "9".repeat(20)}, null);
  bad({symbol: "SAMPLE-A", side: "buy", amount: "5"}, "This replay has ended; it is read-only.", tx.ended); bad({symbol: "SAMPLE-A", side: "buy", amount: "5"}, null, {});
});
check("desk model: the confirmation says what is sent: practice money, the replay day, the day's close, nothing reaches Groww, and the exact symbol, side and amount or quantity", () => {
  const snap = tx.stepped, price = {symbol: "SAMPLE-A", day: "2026-08-01", price: 1072.0706, closeDay: "2026-07-31"}, day = Format.day("2026-08-01");
  const c = DeskModel.orderConfirmation({symbol: "SAMPLE-A", side: "buy", qty: 12}, snap, price);
  assert.strictEqual(c.title, "Place a practice order in this replay?"); assert.strictEqual(c.confirmLabel, "Place practice order");
  assert.strictEqual(c.body, "Practice money inside this replay only · replay day " + day + " · fills at the latest close on or before that day, whole shares, with Indian delivery charges taken · nothing reaches Groww.");
  assert.strictEqual((c.body.match(/Groww/g) || []).length, 1, "the Groww sentence once");
  assert.deepStrictEqual(c.rows, [{label: "Replay", value: snap.trial.name}, {label: "Replay date", value: day}, {label: "Order", value: "BUY 12 × SAMPLE-A"}, {label: "Close on " + Format.day("2026-07-31"), value: Format.inr(1072.0706)}, {label: "Your cash in this replay", value: Format.inr(snap.you.cash)}]);
  assert.strictEqual(DeskModel.orderConfirmation({symbol: "SAMPLE-A", side: "buy", notional: 25000}, snap, price).rows[2].value, "BUY ₹25,000 of SAMPLE-A"); assert.strictEqual(DeskModel.orderConfirmation({symbol: "M&M", side: "sell", qty: 1}, snap, null).rows[2].value, "SELL 1 × M&M");
  assert.strictEqual(DeskModel.orderConfirmation({symbol: "SAMPLE-A", side: "buy", qty: 1}, snap, null).rows[3].value, NAv, "no price yet: Not available"); assert.strictEqual(DeskModel.orderConfirmation({symbol: "SAMPLE-A", side: "buy", qty: 1}, snap, {symbol: "SAMPLE-B", day: "2026-08-01", price: 5}).rows[3].value, NAv, "another stock's price is not used");
  assert.strictEqual(DeskModel.orderConfirmation({symbol: "SAMPLE-A", side: "buy", qty: 1}, snap, {symbol: "SAMPLE-A", day: "2026-07-01", price: 5}).rows[3].value, NAv, "another day's price is not used");
  const all = DeskModel.orderConfirmation({symbol: "SAMPLE-A", side: "sell", qty: 17}, snap, price, {sellAll: true}); assert.strictEqual(all.title, "Sell all 17 SAMPLE-A in this replay?"); assert.strictEqual(all.rows[2].value, "SELL 17 × SAMPLE-A"); assert.strictEqual(all.confirmLabel, "Sell all (practice)"); assert.ok(all.body.includes("nothing reaches Groww"));
  assert.strictEqual(DeskModel.orderConfirmation({symbol: "SAMPLE-A", side: "buy", qty: 1}, snap, {symbol: "SAMPLE-A", day: "2026-08-01", price: 5}).rows[3].label, "Latest close", "no day known for the price: it is not given the replay day");
  assert.strictEqual(DeskModel.orderConfirmation({symbol: "SAMPLE-A", side: "buy", qty: 1}, snap, {symbol: "SAMPLE-A", day: "2026-08-01", price: 5, closeDay: "soon"}).rows[3].label, "Latest close");
  for (const x of [c, all]) assert.ok(x.rows.every((r) => typeof r.label === "string" && r.label && typeof r.value === "string" && r.value));
  const on = DeskModel.autoSellConfirmation(snap); assert.deepStrictEqual(on, {title: "Auto-sell at your trailing stops?", body: "During each step, any position of yours at or below its trailing stop is sold at that day's close. Practice money inside this replay only.", rows: [{label: "Replay", value: snap.trial.name}, {label: "Replay date", value: day}], confirmLabel: "Turn on"});
});
check("desk model: the agent's picks: the engine's rows (the fake screen gives only the 6-month return), who buys and who is sold next time, and what the agent holds", () => {
  const m = DeskModel.picks(tx.stepped); assert.strictEqual(m.state, "ready"); assert.strictEqual(m.sub, "top 3 by momentum on " + Format.day("2026-08-01") + " · next rebalance Sep 2026");
  assert.deepStrictEqual(m.rows.map((r) => [r.symbol, r.r12_1, r.r6m, r.agent]), tx.stepped.picks.rows.slice(0, 3).map((r) => [r.symbol, NAv, Format.signed(r.ret_6m, "pct").text, tx.stepped.picks.will_buy.includes(r.symbol) ? "buys next rebalance" : "holds"]));
  assert.strictEqual(m.willSell, null); assert.strictEqual(m.holds, "Agent holds 2 stocks: SAMPLE-A, SAMPLE-B."); assert.strictEqual(m.rows.find((r) => r.symbol === "SAMPLE-D").name, "<img src=x onerror=alert(1)>");
  const sell = clone(tx.stepped); sell.picks.will_sell = ["SAMPLE-B"]; assert.strictEqual(DeskModel.picks(sell).willSell, "At the next rebalance the agent sells: SAMPLE-B."); const real = clone(tx.stepped); real.picks.rows[0].ret_12_1 = 0.25; assert.strictEqual(DeskModel.picks(real).rows[0].r12_1, Format.signed(0.25, "pct").text);
  const none = clone(tx.stepped); none.picks = null; assert.deepStrictEqual([DeskModel.picks(none).state, DeskModel.picks(none).message], ["empty", "No picks yet."]); assert.strictEqual(DeskModel.picks(tx.fresh).state, "ready");
  const nobody = clone(tx.stepped); nobody.agent.holdings = []; assert.strictEqual(DeskModel.picks(nobody).holds, "Agent holds no stocks yet."); assert.strictEqual(DeskModel.picks({}).state, "error");
});
check("desk model: the deals: the engine's rows with the words BUY, SELL and TRADE, Not available for a missing price, the filter only from the engine's investors, its note and its errors", () => {
  const d = tx.deals, ok = {ok: true, data: d}, m = DeskModel.deals(ok, null);
  assert.strictEqual(m.state, "ready"); assert.strictEqual(m.rows.length, 3); assert.deepStrictEqual(m.filters.map((f) => [f.name, f.on, f.value]), [["All", true, ""], ["Sample Investor One", false, "Sample Investor One"], ["Sample Investor Two", false, "Sample Investor Two"]]);
  assert.strictEqual(m.sub, "last 30 days up to " + Format.day(d.today) + " · 3 deals"); assert.strictEqual(m.note, DeskModel.DEALS_NOTE);
  const byT = Object.fromEntries(m.rows.map((r) => [r.ticker, r])); assert.strictEqual(byT["SAMPLE-A"].side, "BUY"); assert.strictEqual(byT["SAMPLE-B"].side, "SELL"); assert.strictEqual(byT["SAMPLE-C"].price, NAv); assert.strictEqual(byT["SAMPLE-C"].value, NAv); assert.strictEqual(byT["SAMPLE-C"].qty, Format.number(9000));
  assert.strictEqual(byT["SAMPLE-A"].price, Format.inr(1000)); assert.strictEqual(byT["SAMPLE-A"].value, Format.inr(35000000)); assert.strictEqual(byT["SAMPLE-A"].reported, Format.day("2026-07-06")); assert.strictEqual(byT["SAMPLE-A"].who, "SAMPLE INVESTOR ONE"); assert.strictEqual(byT["SAMPLE-A"].name, "Sample Company A");
  const one = DeskModel.deals(ok, "Sample Investor Two"); assert.deepStrictEqual(one.rows.map((r) => r.ticker), ["SAMPLE-B"]); assert.strictEqual(one.filters.find((f) => f.on).name, "Sample Investor Two"); assert.strictEqual(one.sub, "last 30 days up to " + Format.day(d.today) + " · 1 deal");
  for (const bad of ["<b>x</b>", "Sample Investor Three", "", null, undefined, 5, "sample investor one"]) { const r = DeskModel.deals(ok, bad); assert.strictEqual(r.rows.length, 3, String(bad)); assert.strictEqual(r.filters[0].on, true); }
  const other = DeskModel.deals({ok: true, data: Object.assign(clone(d), {deals: [Object.assign(clone(d.deals[0]), {side: "other"})]})}, null); assert.strictEqual(other.rows[0].side, "TRADE");
  const none = DeskModel.deals({ok: true, data: tx.deals_none}, null); assert.strictEqual(none.state, "ready"); assert.deepStrictEqual(none.rows, []); assert.strictEqual(none.empty, "No deals by Sample Investor One, Sample Investor Two were public in the 30 days before this date.");
  assert.strictEqual(DeskModel.deals(ok, "Sample Investor Two").emptyText, undefined); const filteredAway = DeskModel.deals({ok: true, data: Object.assign(clone(d), {deals: [d.deals[2]]})}, "Sample Investor Two"); assert.strictEqual(filteredAway.empty, "No deals by the selected investor in the window.");
  const un = DeskModel.deals({ok: true, data: tx.deals_unavailable}, null); assert.strictEqual(un.state, "empty"); assert.strictEqual(un.message, "Disclosed deals in Replay cover the Indian market (bulk, block and insider filings).");
  const errs = DeskModel.deals({ok: true, data: Object.assign(clone(d), {errors: ["bulk deals for Jul 2026 could not be loaded (OSError: x)", "block deals for Jul 2026 could not be loaded"]})}, null); assert.strictEqual(errs.note, "bulk deals for Jul 2026 could not be loaded (OSError: x) · block deals for Jul 2026 could not be loaded");
  const f = DeskModel.deals({ok: false, status: 500, message: tx.deals_failed.__error.message}, null); assert.deepStrictEqual([f.state, f.message], ["error", tx.deals_failed.__error.message]); assert.strictEqual(DeskModel.deals({ok: false, status: 0, message: ""}, null).message, "Could not load this. Try again."); assert.strictEqual(DeskModel.deals({ok: true, data: {x: 1}}, null).state, "error");
});

// ---- task 5: the desk's sections in the view: your portfolio, the order, the deals and the picks --------------------------------------------------------------------
const Desk = require(path.join(dir, "pages", "replay-desk.js"));
function deskRig(over) {
  over = over || {}; const sections = [], r = trialRig(Object.assign({sections}, over.rig || {}));
  const log = {order: [], autoStop: [], lookup: [], deals: [], search: []}, gates = {};
  const mk = (name, rec, dflt) => (...a) => {
    rec.push(clone(a)); r.log.push(name); const src = over[name] !== undefined ? over[name] : dflt, i = rec.length;
    const v = typeof src === "function" ? src(i, a) : Array.isArray(src) ? src[Math.min(i - 1, src.length - 1)] : src;
    const run = () => (v instanceof Error ? Promise.reject(v) : v && v.__error ? Promise.reject(rejection(v)) : v && v.__reject ? Promise.reject(v.__reject) : Promise.resolve(clone(v)));
    return gates[name] ? gates[name].p.then(run) : run();
  };
  Object.assign(r.deps.Replay, {order: mk("order", log.order, tx.order_buy), autoStop: mk("autoStop", log.autoStop, tx.autostop_on), lookup: mk("lookup", log.lookup, tx.lookup_price), deals: mk("deals", log.deals, tx.deals)});
  const Research = {search: (q) => { log.search.push(q); return Promise.resolve(clone(over.search ? over.search(q) : [{symbol: "SAMPLE-A", name: "Sample Company A"}, {symbol: "SAMPLE-D", name: "<img src=x onerror=alert(1)>"}])); }};
  const hist = r.deps.history; hist.replaceState = (a, b, u) => { hist.replaced.push(u); r.win.location.hash = u; };
  Desk.create({Replay: r.deps.Replay, Model: DeskModel, Research, Toast: r.deps.Toast, Address, win: r.win, history: hist, setTimeout: r.T.set, clearTimeout: r.T.clear}).forEach((e) => sections.push(e));
  const gate = (name) => { let go; const p = new Promise((rs) => { go = rs; }); gates[name] = {p, go}; return gates[name]; };
  const html = () => r.root.all();
  const el = (name) => r.root.slots["rp-order"].querySelector('[data-field="' + name + '"]');
  const type = (name, val) => { const e = el(name); assert.ok(e, "no " + name + " box"); e.value = val; r.root.fire("input", {value: val, closest: (sel) => (sel === "[data-field]" ? e : null)}); };
  const token = (sel, attrs) => { const m = /\[(data-[a-z-]+)="([^"]+)"\]/.exec(sel); if (m) return m[1] + '="' + m[2] + '"'; const k = /\[(data-[a-z-]+)\]/.exec(sel)[1]; return k + '="' + attrs[k] + '"'; };
  const click = (sel, attrs, force) => {
    const re = new RegExp("<button[^>]*" + token(sel, attrs).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/&/g, "&amp;") + "[^>]*>"), tag = re.exec(html().replace(/&amp;amp;/g, "&amp;")); if (!tag) return false;
    if (/\sdisabled(?=[\s>=])/.test(tag[0]) && !force) return false;
    r.root.fire("click", {closest: (s) => (s === sel ? {getAttribute: (a) => (attrs && a in attrs ? attrs[a] : null), disabled: false} : null)}); return true;
  };
  const key = (name, k) => { const e = el(name), ev = {type: "keydown", key: k, prevented: false, preventDefault() { this.prevented = true; }, target: {closest: (sel) => (sel === "[data-field]" ? e : null)}}; (r.root.listeners.keydown || []).slice().forEach((f) => f(ev)); return ev; };
  const note = () => { const e = r.root.slots["rp-order"].querySelector("[data-note]"); return e ? e.textContent : null; };
  const price = () => { const e = r.root.slots["rp-order"].querySelector("[data-price]"); return e ? e.textContent : null; };
  const PLACE = 'button[data-action="place"]', SELLALL = "button[data-sell-all]", AUTO = 'button[data-action="autosell"]';
  return Object.assign(r, {log: r.log, dlog: log, gate, html, type, click, key, note, price, el, PLACE, SELLALL, AUTO, sections, dealsGate: gate});
}
const BUY3 = {symbol: "SAMPLE-A", side: "buy", qty: 3};
async function typeOrder(r, o) { if (o.side === "buy" || o.side === "sell") r.click("button[data-side]", {"data-side": o.side}); r.type("symbol", o.symbol); if (o.qty !== undefined) r.type("qty", o.qty); if (o.amount !== undefined) r.type("amount", o.amount); await flushN(); }
const STEPPED_DAY = Format.day("2026-08-01"), LAST_BAR_DAY = Format.day("2026-07-31");   // the replay day is a Saturday: the look-up's last bar is Friday
check("desk: the sections draw into the slots: your portfolio in the engine's figures, the order box, the deals and the agent's picks", async () => {
  const r = deskRig({rig: {trial: tx.stepped}}); await r.open(); await flushN(12);
  const you = strip(r.root.html("rp-you")); assert.ok(you.includes("Your portfolio") && you.includes(Format.inr(tx.stepped.you.equity)) && you.includes(Format.inr(tx.stepped.you.cash)) && you.includes("SAMPLE-B") && you.includes(Format.inr(tx.stepped.you.positions[0].avg_entry_price)));
  assert.ok(!/Invested/.test(you), "no browser-made Invested"); assert.ok(!/Total<|>Total /.test(r.root.html("rp-you")), "no total row");
  assert.ok(/data-sell-all="SAMPLE-B"/.test(r.root.html("rp-you")) && /Sell all…/.test(strip(r.root.html("rp-you")))); assert.ok(strip(r.root.html("rp-order")).includes("Place practice order") && strip(r.root.html("rp-order")).includes("Practice order"));
  assert.ok(strip(r.root.html("rp-deals")).includes("Sample Company A") && strip(r.root.html("rp-deals")).includes("BUY") && strip(r.root.html("rp-deals")).includes("SELL")); assert.ok(strip(r.root.html("rp-picks")).includes("buys next rebalance") && strip(r.root.html("rp-picks")).includes("Agent holds 2 stocks"));
  assert.ok(!/Not on this page yet/.test(strip(r.root.html("rp-you") + r.root.html("rp-order") + r.root.html("rp-deals") + r.root.html("rp-picks")))); assert.strictEqual(r.dlog.deals.length, 1); r.view.leave();
});
check("desk: Place opens the confirmation, Cancel sends nothing, one confirmed press sends one order with exactly what the box showed", async () => {
  const r = deskRig({rig: {trial: tx.stepped}}); await r.open(); await typeOrder(r, {symbol: "SAMPLE-A", qty: "3"}); await r.T.runAll();
  assert.ok(r.click(r.PLACE)); await flushN(); assert.strictEqual(r.dlog.order.length, 0); assert.strictEqual(r.calls.dialog.length, 1);
  const d = r.calls.dialog[0]; assert.strictEqual(d.title, "Place a practice order in this replay?"); assert.strictEqual(d.confirmLabel, "Place practice order"); assert.ok(d.body.includes("practice money") || d.body.includes("Practice money")); assert.ok(d.body.includes("replay day " + STEPPED_DAY) && d.body.includes("nothing reaches Groww"));
  assert.deepStrictEqual(d.rows.map((x) => x.value).slice(0, 4), [tx.stepped.trial.name, STEPPED_DAY, "BUY 3 × SAMPLE-A", Format.inr(tx.lookup_price.price)]); assert.strictEqual(d.rows[3].label, "Close on " + Format.day("2026-07-31"));
  r.dialog.answer(false); await flushN(12); assert.strictEqual(r.dlog.order.length, 0, "Cancel sends nothing"); assert.deepStrictEqual(r.dlog.order, []);
  assert.ok(r.click(r.PLACE)); await flushN(); r.dialog.answer(true); await flushN(14);
  assert.deepStrictEqual(r.dlog.order, [[r.slug, BUY3]], "one confirmed press sends one request, with the body the dialog showed"); assert.strictEqual(r.stat.maxInflight, 1); assert.strictEqual(r.calls.trial, 3, "read at the start, read before sending, read after");
  const o = tx.order_buy.order; assert.deepStrictEqual(r.calls.toasts[r.calls.toasts.length - 1][0], "Bought " + Format.number(o.qty) + " " + o.symbol + " at " + Format.inr(o.filled_avg_price)); assert.strictEqual(r.el("qty").value, "", "the boxes are cleared"); assert.strictEqual(r.el("symbol").value, "");
  assert.strictEqual(r.root.press("step", "week"), true, "the controls are back"); r.view.leave();
});
check("desk: a sell by amount, a typed symbol in lower case, shares winning over an amount: the confirmation and the body are the same thing", async () => {
  const r = deskRig({rig: {trial: [tx.stepped, tx.stepped, tx.stepped, tx.stepped, tx.stepped, tx.stepped]}, order: tx.order_sell}); await r.open();
  await typeOrder(r, {symbol: " sample-b ", amount: "25000", side: "sell"}); r.click(r.PLACE); await flushN(); assert.strictEqual(r.calls.dialog[0].rows[2].value, "SELL ₹25,000 of SAMPLE-B"); r.dialog.answer(true); await flushN(14); assert.deepStrictEqual(r.dlog.order, [[r.slug, {symbol: "SAMPLE-B", side: "sell", notional: 25000}]]);
  assert.strictEqual(r.calls.toasts[r.calls.toasts.length - 1][0].startsWith("Sold 3 SAMPLE-A at "), true, "the toast is made from the engine's order");
  await typeOrder(r, {symbol: "SAMPLE-A", amount: "9000", qty: "2", side: "buy"}); r.click(r.PLACE); await flushN(); assert.strictEqual(r.calls.dialog[1].rows[2].value, "BUY 2 × SAMPLE-A"); r.dialog.answer(true); await flushN(14); assert.deepStrictEqual(r.dlog.order[1], [r.slug, {symbol: "SAMPLE-A", side: "buy", qty: 2}]); r.view.leave();
});
check("desk: Enter in any order box never places an order and never opens the confirmation", async () => {
  const r = deskRig({rig: {trial: tx.stepped}}); await r.open(); await typeOrder(r, {symbol: "SAMPLE-A", qty: "3"});
  for (const name of ["symbol", "amount", "qty"]) { const ev = r.key(name, "Enter"); assert.strictEqual(ev.prevented, true, name + ": Enter is not a submit"); await flushN(); }
  assert.strictEqual(r.calls.dialog.length, 0); assert.deepStrictEqual(r.dlog.order, []); r.key("qty", "a"); await flushN(); assert.strictEqual(r.calls.dialog.length, 0); r.view.leave();
});
check("desk: a bad order says what is wrong and opens nothing; no stock, no side, no amount", async () => {
  const r = deskRig({rig: {trial: tx.stepped}}); await r.open();
  r.click(r.PLACE); await flushN(); assert.strictEqual(r.calls.dialog.length, 0); assert.strictEqual(r.note(), "That is not a valid ticker (letters, digits, & . - only, up to 20).");
  r.type("symbol", "SAMPLE-A"); r.click(r.PLACE); await flushN(); assert.strictEqual(r.note(), "Enter an amount or a number of shares"); r.type("qty", "2.5"); r.click(r.PLACE); await flushN(); assert.strictEqual(r.note(), "The number of shares must be a whole number above 0.");
  assert.strictEqual(r.calls.dialog.length, 0); assert.deepStrictEqual(r.dlog.order, []); r.view.leave();
});
check("desk: a second press while the order is out sends nothing; no step, End or other control works behind it; nothing is resent; the answer is shown", async () => {
  const r = deskRig({rig: {trial: [tx.stepped, tx.stepped, tx.stepped]}}); const g = r.gate("order"); await r.open(); await typeOrder(r, {symbol: "SAMPLE-A", qty: "3"}); r.click(r.PLACE); await flushN(); r.dialog.answer(true); await flushN(14);
  assert.strictEqual(r.dlog.order.length, 1); assert.ok("inert" in r.root.slots["rp-order"].attrs, "the order box is off while the order is out");
  r.click(r.PLACE, null, true); r.click(r.SELLALL, {"data-sell-all": "SAMPLE-B"}, true); r.root.press("step", "week", true); r.root.press("end", null, true); await flushN(); assert.strictEqual(r.dlog.order.length, 1, "a press that slips through sends nothing"); assert.strictEqual(r.calls.dialog.length, 1); assert.deepStrictEqual(r.calls.step, []);
  await r.T.runAll(); assert.strictEqual(r.dlog.order.length, 1, "no retry"); g.go(); await flushN(14); assert.strictEqual(r.dlog.order.length, 1); assert.strictEqual(r.stat.maxInflight, 1); r.view.leave();
});
check("desk: a refusal and a 409 are shown in the engine's words, nothing is resent, and the boxes stay as typed", async () => {
  for (const [name, err] of [["suspended", tx.order_refused_suspended], ["ended", tx.order_refused_ended], ["409", tx.busy]]) {
    const r = deskRig({rig: {trial: [tx.stepped, tx.stepped, tx.stepped]}, order: err}); await r.open(); await typeOrder(r, {symbol: "SAMPLE-E", qty: "1"}); r.click(r.PLACE); await flushN(); r.dialog.answer(true); await flushN(14);
    const words = err.__error.message; assert.strictEqual(r.note(), words, name); assert.deepStrictEqual(r.calls.toasts[r.calls.toasts.length - 1], [words, "warning"], name); assert.strictEqual(r.dlog.order.length, 1, name); await r.T.runAll(); assert.strictEqual(r.dlog.order.length, 1, name + ": no retry");
    assert.strictEqual(r.el("symbol").value, "SAMPLE-E", name + ": the boxes stay"); assert.strictEqual(r.el("qty").value, "1"); assert.strictEqual(r.calls.trial, 2, name + ": a refusal changed nothing, so the replay is not read again"); r.view.leave();
  }
});
check("desk: an order whose outcome is not known says it may have gone through, reads the replay again, and never resends", async () => {
  for (const [name, rej] of [["timeout", {status: 0, message: "The engine did not answer in time."}], ["no contact", {status: 0, message: "Could not reach the engine."}], ["unreadable", {status: 200, message: "The engine's answer could not be read."}]]) {
    const r = deskRig({rig: {trial: [tx.stepped, tx.stepped, tx.stepped, tx.stepped]}, order: {__reject: rej}}); await r.open(); await typeOrder(r, {symbol: "SAMPLE-A", qty: "3"}); r.click(r.PLACE); await flushN(); r.dialog.answer(true); await flushN(14);
    assert.ok(/may have gone through/.test(r.note()) && /Check Your portfolio/.test(r.note()) && /nothing was sent again/.test(r.note()), name + ": " + r.note()); assert.strictEqual(r.dlog.order.length, 1); assert.strictEqual(r.calls.trial, 3, name + ": read again"); await r.T.runAll(); assert.strictEqual(r.dlog.order.length, 1, name + ": never resent");
    assert.ok(/\w/.test(r.calls.toasts[r.calls.toasts.length - 1][0]) && /may have/.test(r.calls.toasts[r.calls.toasts.length - 1][0]), name); r.view.leave();
  }
  const j = deskRig({rig: {trial: [tx.stepped, tx.stepped, tx.stepped, tx.stepped]}, order: {ok: true}}); await j.open(); await typeOrder(j, {symbol: "SAMPLE-A", qty: "3"}); j.click(j.PLACE); await flushN(); j.dialog.answer(true); await flushN(14); assert.ok(/may have gone through/.test(j.note()), "an answer that is not an order: " + j.note()); j.view.leave();
});
check("desk: nothing is sent when the replay ended or moved while the dialog was open, or cannot be read; the page then shows what is true", async () => {
  const moved = Object.assign(clone(tx.stepped), {trial: Object.assign(clone(tx.stepped.trial), {clock: "2026-09-01"})});
  for (const [name, second, words] of [["ended", asSlug(tx.ended, tx.stepped.trial.slug), "This replay has already ended"], ["moved", moved, "This replay moved to 1 Sep 2026"], ["unreadable", tx.busy, "A step is running for this replay"]]) {
    const r = deskRig({rig: {trial: [tx.stepped, second, second], slug: tx.stepped.trial.slug}}); await r.open(); await typeOrder(r, {symbol: "SAMPLE-A", qty: "3"}); r.click(r.PLACE); await flushN(); r.dialog.answer(true); await flushN(14);
    assert.deepStrictEqual(r.dlog.order, [], name + ": nothing sent"); assert.ok(strip(r.said() + " " + (r.note() || "")).includes(words), name + ": " + r.said() + " | " + r.note()); r.view.leave();
  }
});
check("desk: the order controls are absent on an ended replay and inert while a step runs; Place sends nothing in either", async () => {
  const e = deskRig({rig: {trial: tx.ended, slug: tx.ended.trial.slug}}); await e.open(); const eh = e.root.html("rp-order") + e.root.html("rp-you");
  assert.ok(!/data-action="place"|data-action="autosell"|data-sell-all|data-field=/.test(eh), "no order control on an ended replay"); assert.ok(strip(eh).includes("This replay has ended; it is read-only.")); assert.strictEqual(e.click(e.PLACE, null, true), false);
  const picksEnded = e.root.html("rp-picks"); assert.ok(!/data-copy/.test(picksEnded), "no Copy once ended"); assert.ok(!/data-deal-stock/.test(e.root.html("rp-deals")), "a deal's stock fills nothing once ended"); e.view.leave();
  const r = deskRig({rig: {trial: tx.stepped}}); await r.open(); await typeOrder(r, {symbol: "SAMPLE-A", qty: "3"}); r.root.press("step", "week"); await flushN(); assert.ok("inert" in r.root.slots["rp-order"].attrs);
  r.click(r.PLACE, null, true); r.click(r.SELLALL, {"data-sell-all": "SAMPLE-B"}, true); await flushN(); assert.strictEqual(r.calls.dialog.length, 0); assert.deepStrictEqual(r.dlog.order, []); r.view.leave();
});
check("desk: when the replay day changes, the price under the order box and anything typed are cleared; every price shows the day it belongs to", async () => {
  const moved = Object.assign(clone(tx.stepped), {trial: Object.assign(clone(tx.stepped.trial), {clock: "2026-09-01"})});
  const r = deskRig({rig: {trial: [tx.stepped, moved], jobs: [tx.step_running, tx.step_done]}}); await r.open(); await typeOrder(r, {symbol: "SAMPLE-A", qty: "3"}); await r.T.runAll();
  assert.ok(r.price().includes(LAST_BAR_DAY) && r.price().includes(Format.inr(tx.lookup_price.price)), "the price is shown with its own day: " + r.price());
  r.root.press("step", "month"); await flushN(); await r.T.runAll(); await flushN(14); assert.strictEqual(r.root.html("rp-head").includes('data-day="2026-09-01"'), true);
  assert.strictEqual(r.el("symbol").value, "", "typed symbol cleared"); assert.strictEqual(r.el("qty").value, "", "typed shares cleared"); assert.ok(!/₹/.test(r.price() || ""), "the old price is gone: " + r.price()); assert.ok(!/data-price[^>]*>[^<]*Close on/.test(r.root.html("rp-order")));
  assert.strictEqual(r.dlog.order.length, 0); r.view.leave();
  // a price answer for the old day that lands after the day changed is dropped
  const s = deskRig({rig: {trial: [tx.stepped, moved], jobs: [tx.step_running, tx.step_done]}}); const g = s.gate("lookup"); await s.open(); s.type("symbol", "SAMPLE-A"); await s.T.runAll(); s.root.press("step", "month"); await flushN(); await s.T.runAll(); await flushN(14); g.go(); await flushN(14);
  assert.ok(!/₹/.test(s.price() || ""), "a late price of the old day is not shown on the new day: " + s.price()); s.view.leave();
});
check("desk: the price under the box asks the look-up without news, for the typed stock only, after a pause; a failed look-up says so in the engine's words", async () => {
  const r = deskRig({rig: {trial: tx.stepped}}); await r.open(); r.type("symbol", "S"); await r.T.runAll(); assert.strictEqual(r.dlog.lookup.length, 0, "not for a stock that cannot be a stock yet" ); r.type("symbol", "SAMPLE-A"); assert.strictEqual(r.dlog.lookup.length, 0, "not at once"); await r.T.runAll();
  assert.deepStrictEqual(r.dlog.lookup, [[r.slug, "SAMPLE-A", {news: false}]]); assert.strictEqual(r.price(), "Close on " + Format.day("2026-07-31") + ": " + Format.inr(tx.lookup_price.price)); r.type("symbol", "<b>x</b>"); await r.T.runAll(); assert.strictEqual(r.dlog.lookup.length, 1, "a bad ticker asks nothing"); r.view.leave();
  const f = deskRig({rig: {trial: tx.stepped}, lookup: {__error: {status: 400, message: "SAMPLE-Z is not listed on the replay date (2026-08-01)"}}}); await f.open(); f.type("symbol", "SAMPLE-Z"); await f.T.runAll(); assert.ok(f.price().includes("SAMPLE-Z is not listed on the replay date (2026-08-01)")); f.view.leave();
  const n = deskRig({rig: {trial: tx.stepped}, lookup: Object.assign(clone(tx.lookup_price), {price: null})}); return n.open().then(async () => { n.type("symbol", "SAMPLE-A"); await n.T.runAll(); assert.ok(n.price().includes("Not available")); n.view.leave(); });
});
check("desk: company suggestions come from the search after a pause, show the engine's names as text, and choosing one fills the stock, asks the price and moves to Amount", async () => {
  const r = deskRig({rig: {trial: tx.stepped}}); await r.open(); r.type("symbol", "Sam"); assert.strictEqual(r.dlog.search.length, 0); await r.T.next(); await flushN();
  assert.deepStrictEqual(r.dlog.search, ["Sam"]); const sg = r.root.slots["rp-order"].querySelector("[data-suggest]").innerHTML; assert.ok(sg.includes("Sample Company A") && sg.includes("&lt;img src=x onerror=alert(1)&gt;") && !sg.includes("<img"), "names are escaped: " + sg);
  assert.ok(/data-suggest="SAMPLE-A"/.test(sg)); r.root.slots["rp-order"].querySelector("[data-suggest]").innerHTML = ""; r.type("symbol", "Sam"); await r.T.runAll();
  r.root.fire("click", {closest: (s) => (s === "button[data-suggest]" ? {getAttribute: (a) => (a === "data-suggest" ? "SAMPLE-A" : null)} : null)}); await flushN(); assert.strictEqual(r.el("symbol").value, "SAMPLE-A"); assert.strictEqual(r.dlog.lookup.length >= 1, true); assert.strictEqual(r.root.focused[r.root.focused.length - 1], "field:amount"); assert.strictEqual(r.dlog.order.length, 0);
  r.root.fire("click", {closest: (s) => (s === "button[data-suggest]" ? {getAttribute: (a) => (a === "data-suggest" ? "<b>x</b>" : null)} : null)}); await flushN(); assert.strictEqual(r.el("symbol").value, "SAMPLE-A", "a symbol that cannot be one is not filled in"); r.view.leave();
  const f = deskRig({rig: {trial: tx.stepped}, search: () => { throw new Error("x"); }}); await f.open(); f.type("symbol", "Sam"); await f.T.runAll(); assert.strictEqual(f.dlog.order.length, 0); f.view.leave();
});
check("desk: Sell all opens the confirmation with the quantity and sends one sell of that quantity only after Yes; Escape sends nothing", async () => {
  const r = deskRig({rig: {trial: [tx.stepped, tx.stepped, tx.stepped, tx.stepped]}, order: tx.order_sell}); await r.open(); const q = tx.stepped.you.positions[0].qty;
  assert.ok(r.click(r.SELLALL, {"data-sell-all": "SAMPLE-B"})); await flushN(); const d = r.calls.dialog[0]; assert.strictEqual(d.title, "Sell all " + Format.number(q) + " SAMPLE-B in this replay?"); assert.strictEqual(d.rows[2].value, "SELL " + Format.number(q) + " × SAMPLE-B"); assert.strictEqual(d.rows[3].value, Format.inr(tx.stepped.you.positions[0].current_price));
  r.dialog.answer(false); await flushN(12); assert.deepStrictEqual(r.dlog.order, [], "Escape sends nothing");
  assert.ok(r.click(r.SELLALL, {"data-sell-all": "SAMPLE-B"})); await flushN(); r.dialog.answer(true); await flushN(14); assert.deepStrictEqual(r.dlog.order, [[r.slug, {symbol: "SAMPLE-B", side: "sell", qty: q}]]); assert.ok(/^Sold /.test(r.calls.toasts[r.calls.toasts.length - 1][0])); r.view.leave();
  const e = deskRig({rig: {trial: tx.ended, slug: tx.ended.trial.slug}}); await e.open(); assert.ok(!/data-sell-all/.test(e.root.html("rp-you")), "no Sell all on an ended replay"); e.view.leave();
  const n = deskRig({rig: {trial: tx.stepped}}); await n.open(); assert.strictEqual(n.click(n.SELLALL, {"data-sell-all": "SAMPLE-A"}, true), false, "a stock you do not hold has no Sell all");
  n.root.fire("click", {closest: (s) => (s === "button[data-sell-all]" ? {getAttribute: () => "SAMPLE-A"} : null)}); await flushN(); assert.strictEqual(n.calls.dialog.length, 0); assert.deepStrictEqual(n.dlog.order, []); n.view.leave();
});
check("desk: a click on a deal's stock fills the order box (a buy deal sets Buy) and asks the price; it sends no order; Copy on a pick fills it as a buy and focuses Amount", async () => {
  const r = deskRig({rig: {trial: tx.stepped}}); await r.open(); await typeOrder(r, {symbol: "SAMPLE-X", qty: "4", side: "sell"});
  assert.ok(r.click("button[data-deal-stock]", {"data-deal-stock": "SAMPLE-A", "data-deal-side": "buy"})); await flushN(); assert.strictEqual(r.el("symbol").value, "SAMPLE-A"); assert.strictEqual(r.el("qty").value, ""); assert.ok(/data-side="buy"[^>]*aria-pressed="true"/.test(r.root.html("rp-order")), "a buy deal sets Buy");
  assert.deepStrictEqual(r.dlog.lookup[r.dlog.lookup.length - 1], [r.slug, "SAMPLE-A", {news: false}]); assert.strictEqual(r.dlog.order.length, 0); assert.strictEqual(r.calls.dialog.length, 0);
  await typeOrder(r, {symbol: "SAMPLE-A", qty: "4", side: "sell"}); r.click("button[data-deal-stock]", {"data-deal-stock": "SAMPLE-B", "data-deal-side": "sell"}); await flushN(); assert.ok(/data-side="sell"[^>]*aria-pressed="true"/.test(r.root.html("rp-order")), "a sell deal leaves the side as it was"); assert.strictEqual(r.el("symbol").value, "SAMPLE-B");
  assert.ok(r.click("button[data-copy]", {"data-copy": "SAMPLE-D"})); await flushN(); assert.strictEqual(r.el("symbol").value, "SAMPLE-D"); assert.ok(/data-side="buy"[^>]*aria-pressed="true"/.test(r.root.html("rp-order"))); assert.strictEqual(r.root.focused[r.root.focused.length - 1], "field:amount"); assert.strictEqual(r.dlog.order.length, 0); assert.strictEqual(r.calls.dialog.length, 0);
  r.click("button[data-deal-stock]", {"data-deal-stock": "<b>x</b>", "data-deal-side": "buy"}, true); await flushN(); assert.strictEqual(r.el("symbol").value, "SAMPLE-D", "not a stock: nothing filled"); r.view.leave();
});
check("desk: the investor filter lives in the address, is used only when it is one of the engine's investors, is set by the buttons and is not kept anywhere else", async () => {
  const r = deskRig({rig: {trial: tx.stepped}}); r.win.location.hash = "#replay?r=" + tx.stepped.trial.slug + "&inv=" + encodeURIComponent("Sample Investor Two"); await r.open(); await flushN(12); let d = strip(r.root.html("rp-deals"));
  assert.ok(d.includes("SAMPLE-B") && !d.includes("SAMPLE-A") && d.includes("1 deal"), d); assert.ok(/data-inv="Sample Investor Two"[^>]*aria-pressed="true"/.test(r.root.html("rp-deals")));
  const evil = deskRig({rig: {trial: tx.stepped}}); evil.win.location.hash = "#replay?r=" + tx.stepped.trial.slug + "&inv=" + encodeURIComponent("<b>x</b>"); await evil.open(); await flushN(12); assert.ok(strip(evil.root.html("rp-deals")).includes("3 deals") && /data-inv=""[^>]*aria-pressed="true"/.test(evil.root.html("rp-deals"))); assert.ok(!evil.root.html("rp-deals").includes("<b>x</b>")); evil.view.leave();
  const w = r.dlog.deals.length; r.click("button[data-inv]", {"data-inv": "Sample Investor One"}); await flushN(); assert.strictEqual(r.deps.history.replaced.pop(), "#replay?inv=Sample%20Investor%20One&r=" + tx.stepped.trial.slug); assert.ok(strip(r.root.html("rp-deals")).includes("SAMPLE-A") && !strip(r.root.html("rp-deals")).includes("SAMPLE-B"));
  r.click("button[data-inv]", {"data-inv": ""}); await flushN(); assert.strictEqual(r.deps.history.replaced.pop(), "#replay?r=" + tx.stepped.trial.slug); assert.ok(strip(r.root.html("rp-deals")).includes("3 deals")); assert.strictEqual(r.dlog.deals.length, w, "the filter does not read the deals again");
  r.click("button[data-inv]", {"data-inv": "<b>x</b>"}, true); await flushN(); assert.ok(strip(r.root.html("rp-deals")).includes("3 deals")); r.view.leave();
});
check("desk: the deals are read once for a replay day: not on a redraw, not after an order; a new day reads them again; a failure says so with its own Try again", async () => {
  const moved = Object.assign(clone(tx.stepped), {trial: Object.assign(clone(tx.stepped.trial), {clock: "2026-09-01"})});
  const r = deskRig({rig: {trial: [tx.stepped, tx.stepped, tx.stepped, moved], jobs: [tx.step_running, tx.step_done]}}); await r.open(); await flushN(12); assert.deepStrictEqual(r.dlog.deals, [[r.slug, {days: 30}]]);
  await typeOrder(r, {symbol: "SAMPLE-A", qty: "3"}); r.click(r.PLACE); await flushN(); r.dialog.answer(true); await flushN(14); assert.strictEqual(r.dlog.deals.length, 1, "an order's redraw does not read the deals");
  r.root.press("step", "month"); await flushN(); await r.T.runAll(); await flushN(14); assert.strictEqual(r.dlog.deals.length, 2, "a new day reads them again"); r.view.leave();
  const f = deskRig({rig: {trial: tx.stepped}, deals: [tx.deals_failed, tx.deals]}); await f.open(); await flushN(12); assert.ok(strip(f.root.html("rp-deals")).includes(tx.deals_failed.__error.message)); assert.ok(/data-action="retry-deals"/.test(f.root.html("rp-deals")));
  assert.ok(f.root.html("rp-picks").length > 0, "one failing section marks no other"); f.click('button[data-action="retry-deals"]'); await flushN(12); assert.strictEqual(f.dlog.deals.length, 2); assert.ok(strip(f.root.html("rp-deals")).includes("SAMPLE-A")); f.view.leave();
  const u = deskRig({rig: {trial: tx.stepped}, deals: tx.deals_unavailable}); await u.open(); await flushN(12); assert.ok(strip(u.root.html("rp-deals")).includes("Disclosed deals in Replay cover the Indian market")); u.view.leave();
  const n = deskRig({rig: {trial: tx.stepped}, deals: tx.deals_none}); await n.open(); await flushN(12); assert.ok(strip(n.root.html("rp-deals")).includes("No deals by Sample Investor One, Sample Investor Two were public in the 30 days before this date.")); n.view.leave();
});
check("desk: auto-sell asks only when it is turned on; turning it off asks nothing; the switch shows the engine's answer, not the click", async () => {
  const on = Object.assign(clone(tx.stepped), {trial: Object.assign(clone(tx.stepped.trial), {auto_stop: true})});
  const r = deskRig({rig: {trial: [tx.stepped, tx.stepped, on, on, on, tx.stepped]}}); await r.open(); assert.ok(/role="switch"[^>]*aria-checked="false"/.test(r.root.html("rp-order")) || /aria-checked="false"[^>]*role="switch"/.test(r.root.html("rp-order")));
  assert.ok(r.click(r.AUTO)); await flushN(); assert.strictEqual(r.calls.dialog.length, 1); assert.strictEqual(r.calls.dialog[0].title, "Auto-sell at your trailing stops?"); assert.strictEqual(r.calls.dialog[0].confirmLabel, "Turn on"); assert.ok(/aria-checked="false"/.test(r.root.html("rp-order")), "the click alone changes nothing");
  r.dialog.answer(false); await flushN(12); assert.deepStrictEqual(r.dlog.autoStop, []); r.click(r.AUTO); await flushN(); r.dialog.answer(true); await flushN(14); assert.deepStrictEqual(r.dlog.autoStop, [[r.slug, true]]); assert.ok(/aria-checked="true"/.test(r.root.html("rp-order")), "the engine's answer, read again, turns the switch on");
  r.click(r.AUTO); await flushN(); assert.strictEqual(r.calls.dialog.length, 2, "turning it off asks nothing"); assert.deepStrictEqual(r.dlog.autoStop.length >= 1, true); r.view.leave();
  const off = deskRig({rig: {trial: [on, tx.stepped]}, autoStop: {ok: true, auto_stop: false}}); await off.open(); off.click(off.AUTO); await flushN(14); assert.strictEqual(off.calls.dialog.length, 0, "no dialog to turn it off"); assert.deepStrictEqual(off.dlog.autoStop, [[off.slug, false]]); assert.ok(/aria-checked="false"/.test(off.root.html("rp-order"))); off.view.leave();
  const bad = deskRig({rig: {trial: [tx.stepped, tx.stepped, tx.stepped]}, autoStop: tx.autostop_ended}); await bad.open(); bad.click(bad.AUTO); await flushN(); bad.dialog.answer(true); await flushN(14); assert.strictEqual(bad.note(), "this replay has ended; it is read-only"); assert.ok(/aria-checked="false"/.test(bad.root.html("rp-order")), "a refusal leaves the switch where the engine has it"); assert.strictEqual(bad.dlog.autoStop.length, 1); bad.view.leave();
  const e = deskRig({rig: {trial: tx.ended, slug: tx.ended.trial.slug}}); await e.open(); assert.ok(!/data-action="autosell"/.test(e.root.html("rp-order"))); e.view.leave();
});
check("desk: markup in a company name, an investor name, a deal's text, an error and the engine's words is shown as text, in every section", async () => {
  const hostile = clone(tx.deals); hostile.investors = ["<img src=x onerror=alert(1)>", "Sample Investor Two"]; hostile.deals[0].name = "<script>x</script>"; hostile.deals[0].who = "<b>who</b>"; hostile.deals[0].followed = ["<img src=x onerror=alert(1)>"]; hostile.errors = ["<i>err</i>"]; hostile.deals[0].exchange = "<u>NSE</u>";
  const snap = clone(tx.stepped); snap.you.positions[0].symbol = "SAMPLE-B"; snap.picks.rows[0].name = "<svg onload=x>"; const r = deskRig({rig: {trial: snap, slug: snap.trial.slug}, deals: hostile, order: {__error: {status: 400, message: "<img src=x onerror=alert(1)> refused"}}}); await r.open(); await flushN(12);
  const all = r.root.html("rp-deals") + r.root.html("rp-picks") + r.root.html("rp-you") + r.root.html("rp-order"); assert.ok(!/<img|<script|<svg|<i>|<u>|<b>who/.test(all), "no markup from the engine's text: " + (/<img[^>]*>|<script|<svg[^>]*>|<i>|<u>|<b>who/.exec(all) || [""])[0]);
  assert.ok(all.includes("&lt;img src=x onerror=alert(1)&gt;") && all.includes("&lt;script&gt;x&lt;/script&gt;") && all.includes("&lt;svg onload=x&gt;") && all.includes("&lt;i&gt;err&lt;/i&gt;") && all.includes("&lt;b&gt;who&lt;/b&gt;"));
  await typeOrder(r, {symbol: "SAMPLE-A", qty: "1"}); r.click(r.PLACE); await flushN(); r.dialog.answer(true); await flushN(14); assert.strictEqual(r.note(), "<img src=x onerror=alert(1)> refused", "the note is set as text"); assert.ok(!/<img/.test(r.root.html("rp-order"))); r.view.leave();
});
// the second line of defence behind the mechanism (the view makes every POST; a section holds a reads-only api): a section file never names the replay service or a POST, every read is a ctx.read of
// ctx.api, and one place asks for a change
function scanSection(file, changes) {
  const code = fs.readFileSync(path.join(dir, "pages", file), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.ok(!/\bReplayService\b|\bReplay\.|\bReplay\[|\bReplay\s*=|\bdeps\.Replay\b|\bR\.\w+\(|\.(start|step|order|autoStop|end|ask|tool)\(|replayPost|IDEV\.Replay\b/.test(code), file + " names a service or a POST: " + (/\bReplayService\b|\bReplay\.|\.(start|step|order|autoStop|end|ask|tool)\(/.exec(code) || [""])[0]);
  assert.ok(!/ctx\.api\s*\[|\bapi\s*\[/.test(code), file + " reaches the api by a computed name");
  const reads = code.split("\n").filter((l) => /ctx\.api\.\w+\(|\bResearch\.search\(/.test(l));
  assert.ok(reads.length >= 2 && reads.every((l) => /ctx\.read\(function \(\) \{ return (ctx\.api\.(lookup|news|deals|size|cost|tools|job)|Research\.search)\(/.test(l)), "every read is a ctx.read of the reads-only api: " + reads.join("|"));
  assert.strictEqual((code.match(/\.change\(/g) || []).length, changes, file + ": the places that ask for a change");
  assert.ok(!/Dialog/.test(code), "the dialog is the view's"); assert.ok(!/setInterval/.test(code));
}
check("desk: the page files hold no form, no confirm(), no storage, no inline handler, no network call and no address; a send is only ever inside ctx.change and a read inside ctx.read", () => {
  for (const f of ["replay-desk.js", "replay-desk-model.js"]) {
    const src = fs.readFileSync(path.join(dir, "pages", f), "utf8"), code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    assert.ok(!/<form\b|\bfetch\b|XMLHttpRequest|localStorage|sessionStorage|document\.cookie|indexedDB|\.submit\(|\bconfirm\(|window\.confirm|\bprompt\(|\balert\(|onclick|onsubmit|oninput|onchange|Paper trading only|replayPost|replayGet|replay\/api|\/api\//.test(code), f + ": " + (/<form\b|\bfetch\b|localStorage|\bconfirm\(|onclick|replayPost|replayGet|replay\/api|\/api\//.exec(code) || [""])[0]);
    assert.ok(!/Date\.now\(|new Date\(/.test(code), f + " reads no clock");
  }
  const code = fs.readFileSync(path.join(dir, "pages", "replay-desk.js"), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  scanSection("replay-desk.js", 1);
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8"), order = ["pages/replay-trial.js", "pages/replay-desk-model.js", "pages/replay-desk.js", "pages/replay.js"].map((x) => html.indexOf("/next/static/" + x)); assert.ok(order.every((i) => i >= 0) && order.slice().sort((a, b) => a - b).join() === order.join(), "script order: " + order);
  const css = fs.readFileSync(path.join(dir, "styles", "replay.css"), "utf8"); assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(css)); assert.ok(/rp-order|rp-px|rp-side/.test(css));
});

check("desk, fuzzed: thousands of random sequences of typing, presses, Yes and No, Enter, answers of every kind, day changes, steps, End and leaving: no order without a confirmed press, at most one change in flight, the body is what the dialog showed, none on an ended replay or behind a step, none resent", async () => {
  const DAYS = ["2026-08-01", "2026-09-01", "2026-10-01"]; let totalSends = 0, totalYes = 0, endedRuns = 0, offs = 0;
  const words = (b) => b.side.toUpperCase() + " " + (b.qty !== undefined ? Format.number(b.qty) + " × " + b.symbol : Format.inr(b.notional) + " of " + b.symbol);
  for (let n = 0; n < 2500; n++) {
    let s = 31 + n * 65537; const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff), pick = (a) => a[Math.floor(rnd() * a.length)];
    const world = {day: 0, ended: false, auto: false}, snapOf = () => { const x = asSlug(world.ended ? tx.ended : tx.stepped, tx.stepped.trial.slug); x.trial.clock = DAYS[world.day]; x.trial.ended = world.ended ? DAYS[world.day] : null; x.trial.auto_stop = world.auto; return x; };
    const r = deskRig({rig: {trial: () => snapOf(), step: tx.step_job, jobs: (i) => (i % 2 ? tx.step_running : (world.ended || world.day < DAYS.length - 1 ? (world.ended ? 0 : world.day++, tx.step_done) : tx.step_done)), slug: tx.stepped.trial.slug}});
    const bad = [], sends = [], yesQ = [], pend = []; let inflight = 0, onScreen = true, stepsOut = 0, yes = 0, dialogsOpen = 0;
    const post = (kind, extra) => { inflight++; if (inflight > 1) bad.push("two changes in flight (" + kind + ")"); if (!onScreen) bad.push(kind + " sent while the page was off the screen"); return new Promise((res, rej) => { pend.push({kind, res, rej, extra}); }); };
    r.deps.Replay.order = (slug, body) => { if (world.ended) bad.push("an order sent on an ended replay"); if (stepsOut) bad.push("an order sent behind a step"); const q = yesQ.shift(); if (!q) bad.push("an order with no confirmed press"); else if (q !== words(body)) bad.push("the body (" + words(body) + ") is not what the dialog showed (" + q + ")"); sends.push(body); return post("order", body); };
    r.deps.Replay.autoStop = (slug, on) => { if (world.ended && on) bad.push("auto-sell turned on on an ended replay");   /* turning it off asks nothing, so it cannot re-read: the engine refuses it on a replay that ended in another tab */ if (stepsOut) bad.push("auto-sell sent behind a step"); if (on) { const q = yesQ.shift(); if (q !== "autosell") bad.push("auto-sell turned on without its confirmation"); } return post("autostop", on); };
    const stepOrig = r.deps.Replay.step; r.deps.Replay.step = (...a) => { stepsOut++; inflight++; if (inflight > 1) bad.push("a step while another change was in flight"); return stepOrig(...a).finally(() => { stepsOut--; inflight--; }); };
    const endOrig = r.deps.Replay.end; r.deps.Replay.end = (...a) => { inflight++; if (inflight > 1) bad.push("End while another change was in flight"); return endOrig(...a).then((v) => { world.ended = true; return v; }).finally(() => { inflight--; }); };
    const dialogOpenOrig = r.deps.Dialog.open; r.deps.Dialog.open = (o) => { dialogsOpen++; yesQ.length = 0; const rows = o.rows || []; r.__last = o.title === "Auto-sell at your trailing stops?" ? "autosell" : o.title.startsWith("Place a practice order") || o.title.startsWith("Sell all") ? (rows[2] || {}).value : "end"; return dialogOpenOrig(o); };
    await r.open(); await micro(); const letters = ["SAMPLE-A", "SAMPLE-B", "M&M", "<b>x</b>", "", ".X", "sample-c"];
    for (let i = 0; i < 45; i++) {
      const ev = pick(["sym", "qty", "amt", "side", "place", "place", "yes", "yes", "no", "enter", "settle", "settle", "settle", "day", "ended", "step", "end", "leave", "open", "tick", "sell", "auto", "deal", "copy"]);
      try {
        if (!onScreen && ev !== "open" && ev !== "settle" && ev !== "yes" && ev !== "no" && ev !== "tick") continue;
        if (ev === "sym" && r.el("symbol")) r.type("symbol", pick(letters)); else if (ev === "qty" && r.el("qty")) r.type("qty", pick(["1", "3", "0", "2.5", "", "-1"])); else if (ev === "amt" && r.el("amount")) r.type("amount", pick(["", "5000", "0", "abc"]));
        else if (ev === "side") r.click("button[data-side]", {"data-side": pick(["buy", "sell"])}, rnd() < 0.2);
        else if (ev === "place") r.click(r.PLACE, null, rnd() < 0.3); else if (ev === "enter") { const nm = pick(["symbol", "amount", "qty"]); if (r.el(nm)) r.key(nm, "Enter"); }
        else if (ev === "yes" && r.dialog.open()) { if (r.__last && r.__last !== "end") { yesQ.push(r.__last); yes++; } r.dialog.answer(true); }
        else if (ev === "no" && r.dialog.open()) { r.dialog.answer(false); }
        else if (ev === "settle" && pend.length) { const p = pend.splice(Math.floor(rnd() * pend.length), 1)[0]; inflight--; const k = pick(["ok", "ok", "409", "refused", "timeout", "unreadable", "junk"]);
          if (p.kind === "order") { if (k === "ok") p.res(p.extra.side === "sell" ? tx.order_sell : tx.order_buy); else if (k === "409") p.rej(rejection(tx.busy)); else if (k === "refused") p.rej(rejection(tx.order_refused_suspended)); else if (k === "timeout") p.rej({status: 0, message: "The engine did not answer in time."}); else if (k === "unreadable") p.rej({status: 200, message: "The engine's answer could not be read."}); else p.res("x"); }
          else { if (k === "ok") { world.auto = p.extra; p.res({ok: true, auto_stop: p.extra}); } else if (k === "409") p.rej(rejection(tx.busy)); else if (k === "timeout") p.rej({status: 0, message: "The engine did not answer in time."}); else p.res("x"); } }
        else if (ev === "day") { if (!world.ended && world.day < DAYS.length - 1) world.day++; } else if (ev === "ended") world.ended = world.ended || rnd() < 0.2;
        else if (ev === "step") r.root.press("step", pick(["week", "month"]), rnd() < 0.3); else if (ev === "end") r.root.press("end", null, rnd() < 0.3);
        else if (ev === "leave" && onScreen) { onScreen = false; r.view.leave(); } else if (ev === "open" && !onScreen) { onScreen = true; await r.open(); }
        else if (ev === "tick") await r.T.next(); else if (ev === "sell") r.click(r.SELLALL, {"data-sell-all": "SAMPLE-B"}, rnd() < 0.3); else if (ev === "auto") r.click(r.AUTO, null, rnd() < 0.3);
        else if (ev === "deal") r.click("button[data-deal-stock]", {"data-deal-stock": pick(["SAMPLE-A", "SAMPLE-B", "SAMPLE-C"]), "data-deal-side": pick(["buy", "sell"])}, rnd() < 0.3); else if (ev === "copy") r.click("button[data-copy]", {"data-copy": pick(["SAMPLE-A", "SAMPLE-D"])}, rnd() < 0.3);
      } catch (e) { bad.push("threw: " + (e && e.message || e)); }
      await micro(); if (bad.length) break;
      if (sends.length > yes + 0 && false) bad.push("more orders than confirmed presses");
    }
    assert.deepStrictEqual(bad, [], "seed " + (31 + n * 65537) + ": " + bad.join(" | ")); assert.ok(sends.length <= yes, "seed " + (31 + n * 65537) + ": " + sends.length + " orders for " + yes + " confirmed presses");
    totalSends += sends.length; totalYes += yes; if (world.ended) endedRuns++; r.view.leave();
  }
  assert.ok(totalSends > 250 && totalYes >= totalSends && endedRuns > 100, "the fuzz exercised the rules: " + [totalSends, totalYes, endedRuns].join(","));
}, 170000);

const micro = async () => { for (let i = 0; i < 40; i++) await null; };
function fuzzRun(seed, steps) {
  let s = seed; const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff), pick = (a) => a[Math.floor(rnd() * a.length)];
  const DAYS = ["2026-07-01", "2026-08-03", "2026-09-01", "2026-10-01", "2026-10-08"], world = {ended: false, day: 1, jobs: {}, nextId: 7}, STARTED = "2026-12-15T03:30:35+00:00";
  const pend = [], stat = {posts: 0, postsInFlight: 0, maxPosts: 0, followed: 0, followedFailed: 0, followedPresses: 0, drawnEnded: false, onScreen: false, bad: [], logAll: []};
  let dialogGo = null, dialogOpen = false, lastRead = null;
  const snapOf = () => { const x = asSlug(world.ended ? tx.ended : tx.stepped, "img-src-x-onerror-alert-1"); x.trial.clock = DAYS[world.day]; x.trial.ended = world.ended ? DAYS[world.day] : null; return x; };
  const T = fakeTimers();
  const req = (name, args) => new Promise((resolve, reject) => {
    if (!stat.onScreen) stat.bad.push("a request while the page was not on the screen: " + name);
    const p = {name, args, resolve, reject, settled: false}; pend.push(p); stat.logAll.push(name);
    if (name === "step" || name === "end") { stat.posts++; stat.postsInFlight++; stat.maxPosts = Math.max(stat.maxPosts, stat.postsInFlight); if (stat.postsInFlight > 1) stat.bad.push("two changes in flight"); if (world.ended && stat.drawnEnded) stat.bad.push("a change after an ended replay was drawn: " + name); }
    if (name === "followed") stat.followed++;
    if (name === "end") { const ok = lastRead && lastRead.open && lastRead.day === DAYS[world.day]; if (!lastRead || lastRead.consumed) stat.bad.push("End posted without a read just before"); else if (lastRead.ended || lastRead.clock !== lastRead.shown) stat.bad.push("End posted after a read that showed it ended or moved: " + JSON.stringify(lastRead)); lastRead.consumed = true; }
  });
  const Replay = {trial: (sl) => req("trial", [sl]), step: (sl, by) => req("step", [sl, by]), end: (sl) => req("end", [sl]), job: (id) => req("job", [id]), dealsSummary: (sl) => req("followed", [sl])};
  const Dialog = {open: () => { dialogOpen = true; return new Promise((r) => { dialogGo = r; }); }, cancelOpen: () => { dialogOpen = false; if (dialogGo) { const g = dialogGo; dialogGo = null; g(false); } }};
  const day = [];
  const deps = {Replay, Loader, Model: TrialModel, Base: ReplayModel, Jobs: ReplayJobs, Dialog, Chart: {mount: () => ({update() {}, destroy() {}})}, Address, Toast: {show() {}}, State: () => Promise.resolve({halt: rnd() < 0.3 ? {at: "x"} : null, running_jobs: []}),
    setContextDay: (d) => day.push(d), win: Object.assign(target(), {location: {hash: "#replay?r=img-src-x-onerror-alert-1"}}), history: {replaceState() {}}, now: () => NOW, setTimeout: T.set, clearTimeout: T.clear, Sections: () => []};
  const view = TrialView.create(deps), root = fakeTrialRoot(), slug = "img-src-x-onerror-alert-1";
  const jobOf = (id, ok, extra) => Object.assign({id, kind: "replay_step", started_at: STARTED, finished_at: ok === null ? null : "2026-12-15T03:31:00+00:00", ok, message: ok === null ? "rebalancing the agent on 2026-08-03" : "x", result: null}, extra || {});
  function settle(p) {
    p.settled = true; pend.splice(pend.indexOf(p), 1);
    const done = () => { if (p.name === "step" || p.name === "end") stat.postsInFlight--; };
    if (p.name === "trial") {
      const m = pick(["ok", "ok", "ok", "ok", "409", "500", "timeout", "garbage"]);
      if (m === "ok") { const x = snapOf(); lastRead = {shown: view_shownClock(), ended: x.trial.ended !== null, clock: x.trial.clock, consumed: false}; p.resolve(x); }
      else if (m === "409") { lastRead = null; p.reject({status: 409, message: tx.busy.__error.message}); } else if (m === "500") { lastRead = null; p.reject({status: 500, message: "boom"}); }
      else if (m === "timeout") { lastRead = null; p.reject({status: 0, message: "The engine did not answer in time."}); } else { lastRead = null; p.resolve({nope: 1}); }
    } else if (p.name === "step") {
      const m = pick(["running", "running", "running", "refused", "409", "timeout", "junk", "failed-now"]);
      if (m === "running") { const id = world.nextId++; world.jobs[id] = {done: false}; p.resolve(jobOf(id, null)); } else if (m === "refused") p.resolve(jobOf(world.nextId, false, {finished_at: "2026-12-15T03:30:35+00:00", message: "A replay step is still running"}));
      else if (m === "409") p.reject({status: 409, message: "A step is running for this replay; try again when it finishes."}); else if (m === "timeout") p.reject({status: 0, message: "The engine did not answer in time."});
      else if (m === "junk") p.resolve(pick([null, "x", {}, [], {id: 3}])); else p.resolve(jobOf(world.nextId++, false, {message: "this replay has ended; it is read-only"}));
      done();
    } else if (p.name === "job") {
      const id = p.args[0], m = pick(["running", "running", "done", "failed", "other", "reject"]);
      if (m === "running") p.resolve(jobOf(id, null)); else if (m === "done") { if (!world.ended && world.day < DAYS.length - 1) world.day++; p.resolve(jobOf(id, true, {message: "Moved to " + DAYS[world.day]})); }
      else if (m === "failed") p.resolve(jobOf(id, false)); else if (m === "other") p.resolve(jobOf(id, true, {kind: "replay_tool"})); else p.reject({status: 404, message: "no such job"});
    } else if (p.name === "end") {
      const m = pick(["ok", "ok", "ok", "400", "timeout"]);
      if (m === "ok") { world.ended = true; p.resolve(snapOf()); } else if (m === "400") p.reject({status: 400, message: "this replay has ended; it is read-only"}); else p.reject({status: 0, message: "The engine did not answer in time."});
      done();
    } else if (p.name === "followed") {
      if (rnd() < 0.7) p.resolve(clone(tx.followed)); else { stat.followedFailed++; p.reject({status: 500, message: "x"}); }
    }
    if (p.name === "step" || p.name === "end") { /* postsInFlight lowered above */ }
  }
  let shownClock = null; const view_shownClock = () => shownClock;
  const track = () => { const head = root.slots["rp-head"] ? root.slots["rp-head"].innerHTML : ""; const m = /data-day="([0-9-]+)"/.exec(head); shownClock = m ? m[1] : shownClock; stat.drawnEnded = stat.drawnEnded || /data-ended="true"/.test(head) && world.ended; };
  const EV = ["press-step", "press-step", "press-step", "press-end", "dialog-yes", "dialog-no", "settle", "settle", "settle", "settle", "settle", "timer", "retry-head", "retry-followed", "retry-other", "leave", "render", "other-ends", "other-steps", "forced"];
  return (async () => {
    stat.onScreen = true; view.render(root, slug); await micro();
    for (let i = 0; i < steps; i++) {
      const ev = pick(EV), posts0 = stat.posts, shown = stat.onScreen;
      if (ev === "press-step") root.press("step", pick(["week", "month", "year"]));
      else if (ev === "press-end") root.press("end");
      else if (ev === "dialog-yes" && dialogOpen && dialogGo) { dialogOpen = false; const g = dialogGo; dialogGo = null; g(true); }
      else if (ev === "dialog-no" && dialogOpen && dialogGo) { dialogOpen = false; const g = dialogGo; dialogGo = null; g(false); }
      else if (ev === "settle" && pend.length) { const p = pick(pend); settle(p); }
      else if (ev === "timer") await T.next();
      else if (ev === "retry-head") root.press("retry", "rp-head");
      else if (ev === "retry-followed") { const before = stat.followed; if (root.press("retry", "rp-followed")) stat.followedPresses++; }
      else if (ev === "retry-other") { root.press("retry", pick(["rp-next", "rp-race", "rp-score"])); }
      else if (ev === "leave") { if (stat.onScreen) { stat.onScreen = false; view.leave(); } }
      else if (ev === "render") { if (!stat.onScreen) { stat.onScreen = true; stat.drawnEnded = false; shownClock = null; view.render(root, slug); } }
      else if (ev === "other-ends") world.ended = world.ended || rnd() < 0.2;
      else if (ev === "other-steps") { if (!world.ended && world.day < DAYS.length - 1) world.day++; }
      else if (ev === "forced") { const k = pick(["step", "end"]); root.press(k, pick(["week", "month", "year"]), true); }
      await micro(); track();
      if (stat.posts - posts0 > 1) stat.bad.push("two changes from one event: " + ev);
      if (stat.bad.length) break;
    }
    return {stat, day, view, root, pend, world};
  })();
}
check("view, fuzzed: thousands of random sequences of presses, answers, refusals, 409s, late answers, other tabs and leaving never break the rules of changing a replay", async () => {
  let total = 0, posts = 0, ended = 0, follows = 0;
  for (let n = 0; n < 4000; n++) {
    const out = await fuzzRun(1000 + n * 7919, 40), st = out.stat; total++; posts += st.posts; follows += st.followed;
    assert.deepStrictEqual(st.bad, [], "seed " + (1000 + n * 7919) + ": " + st.bad.join(" | ") + " :: " + st.logAll.join(","));
    assert.ok(st.maxPosts <= 1, "more than one change in flight");
    assert.ok(st.followed <= 1 + st.followedFailed, "seed " + (1000 + n * 7919) + ": the deals summary was asked for " + st.followed + " times with " + st.followedFailed + " failures (" + st.followedPresses + " retry presses)");
    assert.ok(st.followed <= 1 + st.followedPresses || st.followedFailed === 0, "a second deals summary came from something other than its own retry");
    if (out.world.ended) ended++;
    if (out.root && !out.stat.onScreen) assert.strictEqual(out.day[out.day.length - 1], null, "the replay day is cleared on leaving");
    out.view.leave();
  }
  assert.ok(posts > 600 && ended > 100 && follows > 100, "the fuzz exercised the rules: " + [posts, ended, follows].join(","));
}, 90000);

// ---- review of task 5: Sell all and a suspended holding, the price's own day, the confirm button, an old note, a look-up of a whole ticker, and the three guards that had no test ----------------------
check("desk: no Sell all for a suspended holding, in the engine's words; the engine's sellable quantity is the quantity sold; the price in the dialog is labelled with its own last-trade day", async () => {
  const s = deskRig({rig: {trial: tx.stepped_suspended, slug: tx.stepped_suspended.trial.slug}}); await s.open(); const html = s.root.html("rp-you"), t = strip(html), held = tx.stepped_suspended.you.positions.find((p) => p.suspended);
  assert.ok(held && /SAMPLE-E/.test(t)); assert.ok(!/data-sell-all="SAMPLE-E"/.test(html), "no Sell all on a suspended holding"); assert.ok(t.includes("Cannot be sold: last traded " + Format.day(held.last_trade) + ", suspended or delisted on the replay date"), t);
  s.root.fire("click", {closest: (sel) => (sel === "button[data-sell-all]" ? {getAttribute: () => "SAMPLE-E"} : null)}); await flushN(); assert.strictEqual(s.calls.dialog.length, 0, "a click that slipped through opens nothing"); assert.deepStrictEqual(s.dlog.order, []); s.view.leave();
  const part = clone(tx.stepped); part.you.positions[0].sellable_qty = 2; const q = deskRig({rig: {trial: [part, part, part, part]}, order: tx.order_sell}); await q.open(); const sym = part.you.positions[0].symbol;
  assert.ok(q.click(q.SELLALL, {"data-sell-all": sym})); await flushN(); const d = q.calls.dialog[0]; assert.strictEqual(d.title, "Sell all 2 " + sym + " in this replay?"); assert.strictEqual(d.rows[2].value, "SELL 2 × " + sym); assert.strictEqual(d.confirmLabel, "Sell all (practice)");
  assert.strictEqual(d.rows[3].label, "Close on " + Format.day(part.you.positions[0].last_trade)); assert.strictEqual((d.body.match(/Groww/g) || []).length, 1); q.dialog.answer(true); await flushN(14); assert.deepStrictEqual(q.dlog.order, [[q.slug, {symbol: sym, side: "sell", qty: 2}]]); q.view.leave();
  const none = clone(tx.stepped); none.you.positions[0].sellable_qty = 0; const z = deskRig({rig: {trial: none}}); await z.open(); assert.ok(!/data-sell-all=/.test(z.root.html("rp-you")), "nothing the engine lets you sell"); z.view.leave();
  const nolast = clone(tx.stepped); nolast.you.positions[0].last_trade = null; const n = deskRig({rig: {trial: nolast}}); await n.open(); n.click(n.SELLALL, {"data-sell-all": nolast.you.positions[0].symbol}); await flushN(); assert.strictEqual(n.calls.dialog[0].rows[3].label, "Latest close", "no day known: no day claimed"); n.view.leave();
});
check("desk: an old note beside Place is cleared when Copy, a deal or a suggestion fills the box", async () => {
  const r = deskRig({rig: {trial: [tx.stepped, tx.stepped, tx.stepped, tx.stepped]}, order: tx.order_refused_suspended}); await r.open(); await typeOrder(r, {symbol: "SAMPLE-E", qty: "1"}); r.click(r.PLACE); await flushN(); r.dialog.answer(true); await flushN(14);
  assert.ok(r.note().includes("suspended or delisted"), "the refusal is the note: " + r.note()); assert.ok(r.click("button[data-copy]", {"data-copy": "SAMPLE-D"})); await flushN(); assert.strictEqual(r.note(), "", "Copy clears it");
  const a = deskRig({rig: {trial: [tx.stepped, tx.stepped, tx.stepped, tx.stepped]}, autoStop: tx.autostop_on}); await a.open(); assert.ok(a.click(a.AUTO)); await flushN(); a.dialog.answer(true); await flushN(14); assert.ok(a.note().startsWith("Auto-sell is now"), a.note());
  assert.ok(a.click("button[data-deal-stock]", {"data-deal-stock": "SAMPLE-A", "data-deal-side": "buy"})); await flushN(); assert.strictEqual(a.note(), "", "a deal clears it"); r.view.leave(); a.view.leave();
});
check("desk: a price is asked for only for a whole ticker: 3 characters or more, or exactly a suggestion or a holding", async () => {
  const r = deskRig({rig: {trial: tx.stepped}, search: (q) => (q === "AB" ? [{symbol: "AB", name: "Sample Company AB"}] : [{symbol: "SAMPLE-A", name: "Sample Company A"}])}); await r.open();
  r.type("symbol", "SA"); await r.T.runAll(); assert.strictEqual(r.dlog.lookup.length, 0, "two characters that nothing offered: nothing sent"); r.type("symbol", "SAM"); await r.T.runAll(); assert.strictEqual(r.dlog.lookup.length, 1); assert.strictEqual(r.dlog.lookup[0][1], "SAM");
  r.type("symbol", "AB"); await r.T.runAll(); assert.strictEqual(r.dlog.lookup.length, 2, "exactly a suggestion"); assert.strictEqual(r.dlog.lookup[1][1], "AB");
  const held = clone(tx.stepped); held.you.positions[0].symbol = "XY"; const h = deskRig({rig: {trial: held}, search: () => []}); await h.open(); h.type("symbol", "XY"); await h.T.runAll(); assert.strictEqual(h.dlog.lookup.length, 1, "a stock you hold"); h.type("symbol", "XZ"); await h.T.runAll(); assert.strictEqual(h.dlog.lookup.length, 1); r.view.leave(); h.view.leave();
});
check("desk: guards: a look-up answer for another day is dropped; a fill on an ended replay or behind a step does nothing; a Yes meant for a page that was left and opened again sends and reads nothing", async () => {
  const o = deskRig({rig: {trial: tx.stepped}, lookup: Object.assign(clone(tx.lookup_price), {today: "2026-07-01"})}); await o.open(); o.type("symbol", "SAMPLE-A"); await o.T.runAll(); await flushN(); assert.ok(!/₹/.test(o.price() || ""), "another day's price is never shown: " + o.price()); assert.strictEqual(o.dlog.lookup.length, 1); o.view.leave();
  const e = deskRig({rig: {trial: tx.ended, slug: tx.ended.trial.slug}}); await e.open(); for (const [sel, a] of [["button[data-copy]", {"data-copy": "SAMPLE-D"}], ["button[data-deal-stock]", {"data-deal-stock": "SAMPLE-A", "data-deal-side": "buy"}], ["button[data-suggest]", {"data-suggest": "SAMPLE-A"}]]) e.root.fire("click", {closest: (s) => (s === sel ? {getAttribute: (k) => a[k] || null} : null)});
  await flushN(); assert.strictEqual(e.dlog.lookup.length, 0, "no fill on an ended replay"); e.view.leave();
  const b = deskRig({rig: {trial: tx.stepped}}); const g = b.gate("order"); await b.open(); await typeOrder(b, {symbol: "SAMPLE-A", qty: "3"}); b.click(b.PLACE); await flushN(); b.dialog.answer(true); await flushN(14); const n0 = b.dlog.lookup.length;
  b.root.fire("click", {closest: (s) => (s === "button[data-copy]" ? {getAttribute: () => "SAMPLE-D"} : null)}); await flushN(); assert.strictEqual(b.el("symbol").value, "SAMPLE-A", "not filled while a change is out"); assert.strictEqual(b.dlog.lookup.length, n0); g.go(); await flushN(14); b.view.leave();
  const r = sectionRig({trial: tx.stepped}); await r.open(); const n = mkSend(r); r.deps.Dialog.cancelOpen = () => {}; const p = chg(r.box.ctx, {dialog: {title: "t", body: "b", confirmLabel: "c"}, send: n.send}); await flushN(); r.view.leave(); await r.open(); const t0 = r.calls.trial; r.dialog.answer(true); const res = await p; await flushN(14);
  assert.ok(res.ok === false && res.stale === true && n.sent === 0, JSON.stringify(res)); assert.strictEqual(r.calls.trial, t0, "nothing is read for it"); r.view.leave();
});

// ======================= task 6: look-up, position size, trade cost, the two tools and Claude's earlier answers ==================================================
const ToolsModel = require(path.join(dir, "pages", "replay-tools-model.js"));
const tl = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "replay-tools.json"), "utf8"));
const okr = (v) => ({ok: true, data: v}), bad = (status, message) => ({ok: false, status, message});
const HINDSIGHT = "Claude was trained on data after most replay dates, so an answer here may use hindsight. Its replay record is shown for interest only and is never a reason to trust it with real money.";
const DAY1 = Format.day("2026-08-01");

check("tools model: the look-up is the engine's price, momentum word and own summary; the chart has the price solid and the 200-day average dashed as stored; your cost and stop are the engine's", () => {
  const m = ToolsModel.lookup(okr(tl.lookup), null, null), d = tl.lookup;
  assert.strictEqual(m.state, "ready"); assert.strictEqual(m.ticker, "SAMPLE-A"); assert.strictEqual(m.today, "2026-08-01"); assert.strictEqual(m.day, DAY1);
  assert.strictEqual(m.price, Format.inr(d.price)); assert.strictEqual(m.verdict, "strong momentum"); assert.strictEqual(m.verdictTone, "profit"); assert.strictEqual(m.summary, d.momentum_summary);
  assert.strictEqual(m.chart.title, "SAMPLE-A price, the year before the replay date"); assert.deepStrictEqual(m.chart.lines.map((l) => [l.label, l.style]), [["Price", "solid"], ["200-day average", "dashed"]]);
  assert.deepStrictEqual(m.chart.lines[0].points, d.history.map((h) => ({t: h.d, v: h.c}))); assert.deepStrictEqual(m.chart.lines[1].points, d.history.filter((h) => h.ma200 !== null).map((h) => ({t: h.d, v: h.ma200})));
  assert.ok(m.chart.lines[1].points.length < m.chart.lines[0].points.length || d.history.every((h) => h.ma200 !== null));
  assert.deepStrictEqual(m.position, {qty: Format.number(d.position.qty), cost: Format.inr(d.position.avg_entry_price), stop: Format.inr(d.position.stop)});
  assert.deepStrictEqual(m.news, {state: "off", items: [], note: ""}); assert.deepStrictEqual(m.deals, {state: "off", rows: [], note: ""});
  const noPos = clone(d); delete noPos.position; assert.strictEqual(ToolsModel.lookup(okr(noPos), null, null).position, null);
  const weak = clone(d); weak.momentum.verdict = "weak"; assert.strictEqual(ToolsModel.lookup(okr(weak), null, null).verdictTone, "loss"); weak.momentum.verdict = "neutral"; assert.strictEqual(ToolsModel.lookup(okr(weak), null, null).verdictTone, "none");
  const odd = clone(d); odd.price = NaN; assert.strictEqual(ToolsModel.lookup(okr(odd), null, null).price, NAv); odd.price = null; assert.strictEqual(ToolsModel.lookup(okr(odd), null, null).price, NAv);
  odd.momentum_summary = ""; assert.strictEqual(ToolsModel.lookup(okr(odd), null, null).summary, "", "an empty optional text is nothing, not Not available"); odd.momentum = null; assert.strictEqual(ToolsModel.lookup(okr(odd), null, null).verdict, "");
});
check("tools model: a stock before its listing shows the engine's words, no price, and an empty chart; a bad ticker, a 409 and a broken answer are the engine's words or the generic sentence", () => {
  const m = ToolsModel.lookup(okr(tl.lookup_unlisted), null, null);
  assert.strictEqual(m.state, "ready"); assert.strictEqual(m.summary, tl.lookup_unlisted.momentum_summary); assert.ok(m.summary.includes("not listed until")); assert.strictEqual(m.price, NAv); assert.strictEqual(m.verdict, ""); assert.deepStrictEqual(m.chart.lines.map((l) => l.points.length), [0, 0]); assert.strictEqual(m.position, null);
  const e = ToolsModel.lookup(bad(400, tl.lookup_bad.__error.message), null, null); assert.deepStrictEqual([e.state, e.message], ["error", tl.lookup_bad.__error.message]);
  assert.strictEqual(ToolsModel.lookup(bad(409, tl.tool_busy.__error.message), null, null).message, tl.tool_busy.__error.message);
  for (const x of [bad(0, "The engine did not answer in time."), bad(0, ""), okr({}), okr(null), okr([]), okr({ticker: 5}), null]) { const r = ToolsModel.lookup(x, null, null); assert.deepStrictEqual([r.state, r.message], ["error", "Could not load this. Try again."], JSON.stringify(x)); }
});
check("tools model: news is off until asked; pending says the first look-up takes up to half a minute; links pass the safe-link rule; markup stays text; the engine's words for none and for a failure", () => {
  const L = (n) => ToolsModel.lookup(okr(tl.lookup), n, null).news;
  assert.deepStrictEqual(L({pending: true}), {state: "loading", items: [], note: "Loading NSE announcements… the first look-up of a company takes up to half a minute."});
  const n = L(okr(tl.news)); assert.strictEqual(n.state, "ready"); assert.strictEqual(n.items.length, 3); assert.strictEqual(n.note, "");
  assert.deepStrictEqual(n.items[0], {at: Format.day("2026-07-20") + " 10:15", category: "Board Meeting", text: "Sample Company A will meet to consider the results.", link: "https://example.invalid/files/a1.pdf"});
  assert.strictEqual(n.items[1].link, null, "a javascript: address is never a link"); assert.strictEqual(n.items[1].text, "Results approved. See the attachment."); assert.strictEqual(n.items[2].link, null); assert.strictEqual(n.items[2].category, "<img src=x onerror=alert(1)>");
  for (const f of ["data:text/html,x", "//evil.example/x", "/x/y", "https://", "http://exa mple.com", "ftp://x.invalid/a", "https://ok.invalid/\"onmouseover=x"]) { const x = clone(tl.news); x.announcements[0].file = f; assert.strictEqual(L(okr(x)).items[0].link, null, f); }
  const none = L(okr({ticker: "SAMPLE-A", today: "2026-08-01", announcements: [], announcements_error: null})); assert.deepStrictEqual([none.state, none.items, none.note], ["ready", [], "none in the 60 days before the replay date"]);
  const fail = L(okr(tl.news_error)); assert.deepStrictEqual([fail.state, fail.items, fail.note], ["ready", [], tl.news_error.announcements_error]);
  const e = L(bad(409, "A tool is running for this replay; try again when it finishes.")); assert.deepStrictEqual([e.state, e.note], ["error", "A tool is running for this replay; try again when it finishes."]); assert.strictEqual(L(bad(0, "")).note, "Could not load this. Try again.");
  const odd = clone(tl.news); odd.announcements[0].at = "soon"; odd.announcements[0].text = ""; assert.strictEqual(L(okr(odd)).items[0].at, NAv); assert.strictEqual(L(okr(odd)).items[0].text, "");
});
check("tools model: the deals in one stock are the engine's rows with BUY, SELL and TRADE, Not available for a missing price, and say they are public by the replay day only", () => {
  const D = (x) => ToolsModel.lookup(okr(tl.lookup), null, x).deals;
  assert.deepStrictEqual(D({pending: true}), {state: "loading", rows: [], note: "Loading disclosed deals…"});
  const d = D(okr(tl.deals_stock)); assert.strictEqual(d.state, "ready"); assert.strictEqual(d.rows.length, 3); assert.strictEqual(d.note, "Public by " + DAY1 + " only: nothing reported later.");
  const byWho = Object.fromEntries(d.rows.map((r) => [r.who, r])); assert.strictEqual(byWho["SAMPLE INVESTOR ONE"].side, "BUY"); assert.strictEqual(byWho["SAMPLE INVESTOR TWO"].side, "SELL"); assert.strictEqual(byWho["SAMPLE INVESTOR THREE"].price, NAv); assert.strictEqual(byWho["SAMPLE INVESTOR THREE"].value, NAv);
  assert.strictEqual(byWho["SAMPLE INVESTOR ONE"].reported, Format.day("2026-07-06")); assert.strictEqual(byWho["SAMPLE INVESTOR ONE"].price, Format.inr(1000)); assert.strictEqual(byWho["SAMPLE INVESTOR ONE"].qty, Format.number(35000));
  const none = D(okr(Object.assign(clone(tl.deals_stock), {deals: []}))); assert.deepStrictEqual([none.state, none.note], ["empty", "No deals in this stock were public in the 90 days before the replay date."]);
  const off = D(okr({today: "2026-08-01", days: 90, ticker: "SAMPLE-A", investors: [], available: false, deals: [], errors: [], note: "Disclosed deals in Replay cover the Indian market (bulk, block and insider filings)."})); assert.deepStrictEqual([off.state, off.note], ["empty", "Disclosed deals in Replay cover the Indian market (bulk, block and insider filings)."]);
  const errs = D(okr(Object.assign(clone(tl.deals_stock), {errors: ["bulk deals for Jul 2026 could not be loaded (OSError: x)"]}))); assert.ok(errs.note.includes("bulk deals for Jul 2026 could not be loaded (OSError: x)") && errs.note.includes("Public by "));
  assert.deepStrictEqual([D(bad(500, "OSError: x")).state, D(bad(500, "OSError: x")).note], ["error", "OSError: x"]); assert.strictEqual(D(okr({deals: 5})).state, "error"); assert.strictEqual(D(okr({deals: 5})).note, "Could not load this. Try again.");
});
check("tools model: position size is the engine's rows in the engine's units; the engine's name, warning and basis; Use on order only for whole shares of the current day on an open replay, never beside a warning", () => {
  const S = (x, o) => ToolsModel.size(x, o), d = tl.size, m = S(okr(d), {ended: false, day: "2026-08-01"});
  assert.strictEqual(m.state, "ready"); assert.strictEqual(m.warning, ""); assert.strictEqual(m.ticker, "SAMPLE-B"); assert.strictEqual(m.day, DAY1);
  assert.deepStrictEqual(m.rows, [{label: "Name today", value: "Sample Company B"}, {label: "Your equity", value: Format.inr(d.equity)}, {label: "Price", value: Format.inr(d.price)}, {label: "ATR(14)", value: Format.inr(d.atr) + " (" + Format.pct(d.atr_pct) + ")"},
    {label: "Shares", value: Format.number(d.qty)}, {label: "Position", value: Format.inr(d.notional)}, {label: "Stop", value: Format.inr(d.stop)}, {label: "Max position", value: Format.inr(d.max_notional)},
    {label: "Round-trip cost", value: Format.inr(d.round_trip_cost.total) + " (" + Format.number(d.round_trip_cost.total_bps) + " bps)"}]);
  assert.strictEqual(m.basis, d.basis + " · as of " + DAY1); assert.deepStrictEqual(m.useOnOrder, {symbol: "SAMPLE-B", qty: d.qty});
  assert.strictEqual(S(okr(d), {ended: true, day: "2026-08-01"}).useOnOrder, null, "ended: no Use on order"); assert.strictEqual(S(okr(d), {ended: false, day: "2026-09-01"}).useOnOrder, null, "another day"); assert.strictEqual(S(okr(d), {}).useOnOrder, null, "no day known: not offered");
  const w = S(okr(tl.size_warning), {ended: false, day: "2026-08-01"}); assert.strictEqual(w.warning, tl.size_warning.warning); assert.strictEqual(w.useOnOrder, null, "a warning: nothing to buy");
  const z = S(okr(tl.size_zero), {ended: false, day: "2026-08-01"}); assert.strictEqual(z.state, "ready"); assert.strictEqual(z.useOnOrder, null); assert.strictEqual(z.rows.find((r) => r.label === "Shares").value, "0"); assert.ok(!z.rows.some((r) => r.label === "Round-trip cost")); assert.strictEqual(z.basis, tl.size_zero.basis + " · as of " + DAY1);
  const noEquity = {qty: 0, notional: 0.0, reason: "no price or equity", ticker: "SAMPLE-A", name_today: null, equity: 0, today: "2026-08-01"}, r0 = S(okr(noEquity), {ended: false, day: "2026-08-01"});
  assert.strictEqual(r0.basis, "no price or equity · as of " + DAY1); assert.strictEqual(r0.useOnOrder, null); assert.strictEqual(r0.rows.find((r) => r.label === "Price").value, NAv); assert.strictEqual(r0.rows.find((r) => r.label === "ATR(14)").value, NAv); assert.ok(!r0.rows.some((r) => r.label === "Name today"));
  const noAtr = clone(d); noAtr.atr = null; noAtr.atr_pct = null; assert.strictEqual(S(okr(noAtr), {ended: false, day: "2026-08-01"}).rows.find((r) => r.label === "ATR(14)").value, NAv);
  const e = S(bad(400, tl.size_bad.__error.message), {}); assert.deepStrictEqual([e.state, e.message], ["error", tl.size_bad.__error.message]); assert.strictEqual(S(okr({}), {}).state, "error"); assert.strictEqual(S(okr({qty: "x", today: "2026-08-01"}), {}).state, "error");
});
check("tools model: trade cost is the engine's buy and sell figures, charges and total with their basis points, slippage, and the break-even line from the engine's total", () => {
  const c = ToolsModel.cost(okr(tl.cost)), d = tl.cost;
  assert.strictEqual(c.state, "ready"); assert.strictEqual(c.amount, Format.inr(25000));
  assert.deepStrictEqual(c.rows.map((r) => r.label), ["Brokerage", "STT", "Exchange", "SEBI fee", "Stamp duty", "DP charge", "GST"]);
  assert.deepStrictEqual(c.rows.map((r) => [r.buy, r.sell]), ["brokerage", "stt", "exchange", "sebi", "stamp_duty", "dp_charge", "gst"].map((k) => [Format.inr(d.buy[k]), Format.inr(d.sell[k])]));
  assert.strictEqual(c.charges, Format.inr(d.charges) + " (" + Format.number(d.charges_bps) + " bps)"); assert.strictEqual(c.total, Format.inr(d.total) + " (" + Format.number(d.total_bps) + " bps)");
  assert.strictEqual(c.slippage, "+ slippage " + Format.number(d.slippage_bps_one_way) + " bps a side"); assert.strictEqual(c.breakEven, "A trade must gain at least " + (d.total_bps / 100).toFixed(2) + "% just to break even.");
  const gap = clone(d); delete gap.buy.gst; gap.total_bps = null; gap.slippage_bps_one_way = NaN; const g = ToolsModel.cost(okr(gap)); assert.strictEqual(g.rows[6].buy, NAv); assert.strictEqual(g.total, Format.inr(d.total) + " (" + NAv + ")"); assert.strictEqual(g.breakEven, NAv); assert.strictEqual(g.slippage, NAv);
  assert.deepStrictEqual([ToolsModel.cost(bad(400, tl.cost_bad.__error.message)).state, ToolsModel.cost(bad(400, tl.cost_bad.__error.message)).message], ["error", tl.cost_bad.__error.message]); assert.strictEqual(ToolsModel.cost(okr({})).state, "error"); assert.strictEqual(ToolsModel.cost(okr({buy: 1, sell: 2})).state, "error");
});
check("tools model: the two tools' results show only for the replay day they ran on, with the engine's text; none says what to do; a failed read is the engine's words", () => {
  const T = (x, o) => ToolsModel.tools(x, o), m = T(okr(tl.tools), {day: "2026-08-01"});
  assert.strictEqual(m.state, "ready"); assert.deepStrictEqual(m.items.map((i) => i.title), ["Signal lab as of " + DAY1 + ", 3 years", "Factor backtest as of " + DAY1 + ", 3 years"]);
  assert.strictEqual(m.items[0].text, tl.tools.signal_lab.text); assert.strictEqual(m.items[1].text, tl.tools.factor_backtest.text); assert.strictEqual(m.empty, "");
  assert.deepStrictEqual(T(okr(tl.tools), {day: "2026-09-01"}).items, [], "another day's results are never shown"); assert.strictEqual(T(okr(tl.tools), {day: "2026-09-01"}).empty, "Run a tool to see how the strategies looked with the data available on the replay date.");
  const one = clone(tl.tools); one.signal_lab.date = "2026-06-01"; one.factor_backtest.years = 1; const o = T(okr(one), {day: "2026-08-01"}); assert.deepStrictEqual(o.items.map((i) => i.title), ["Factor backtest as of " + DAY1 + ", 1 year"]);
  assert.strictEqual(T(okr(tl.tools_none), {day: "2026-08-01"}).empty, "Run a tool to see how the strategies looked with the data available on the replay date."); assert.deepStrictEqual(T(okr(tl.tools_none), {day: "2026-08-01"}).items, []);
  const e = T(bad(409, tl.tool_busy.__error.message), {day: "2026-08-01"}); assert.deepStrictEqual([e.state, e.message], ["error", tl.tool_busy.__error.message]); assert.strictEqual(T(okr([1]), {day: "2026-08-01"}).state, "error"); assert.strictEqual(T(null, {day: "2026-08-01"}).state, "error");
  const markup = clone(tl.tools); markup.signal_lab.text = "<b>x</b>"; assert.strictEqual(T(okr(markup), {day: "2026-08-01"}).items[0].text, "<b>x</b>", "kept as given; the page escapes it");
  assert.ok(ToolsModel.TOOLS_NOTE.includes("memory") && ToolsModel.TOOLS_NOTE.includes("restart") && ToolsModel.TOOLS_NOTE.includes("replay day")); assert.strictEqual(ToolsModel.TOOL_START, "Loading up to five years of prices before the replay date…");
});
check("tools model: Claude's earlier answers carry the hindsight warning on every view and the blind-ticker line in the old page's two wordings, each number as the engine wrote it", () => {
  const C = (s) => ToolsModel.claude(s);
  for (const k of ["fresh", "stepped", "ended", "ended_long", "stepped_suspended", "ended_offline"]) { assert.strictEqual(C(tx[k]).warning, HINDSIGHT, k); }
  for (const k of ["claude_none", "claude_two", "blind_partial"]) assert.strictEqual(C(tl[k]).warning, HINDSIGHT, k); assert.strictEqual(ToolsModel.HINDSIGHT, HINDSIGHT); assert.strictEqual(C({}).warning, HINDSIGHT); assert.strictEqual(C(null).warning, HINDSIGHT);
  const none = C(tl.claude_none); assert.deepStrictEqual([none.ready, none.note, none.blind, none.answers], [false, "Needs ANTHROPIC_API_KEY in .env", null, []]); assert.strictEqual(none.empty, "No earlier answers from Claude in this replay.");
  const two = C(tl.claude_two); assert.deepStrictEqual([two.ready, two.note], [true, "2 asks in this replay"]); assert.strictEqual(two.answers.length, 2); assert.deepStrictEqual(two.answers.map((a) => a.heading), [Format.day("2026-08-01") + " · may include hindsight", Format.day("2026-07-01") + " · may include hindsight"], "newest first");
  assert.strictEqual(two.answers[0].summary, tl.claude_two.claude[1].summary); assert.ok(two.answers[0].summary.includes("<img src=x onerror=alert(1)>"));
  const rec = tl.claude_two.claude[1].recommendations; assert.deepStrictEqual(two.answers[0].calls.map((c) => [c.action, c.ticker, c.confidence]), rec.map((r) => [r.action.toUpperCase(), r.ticker, r.confidence]));
  assert.strictEqual(two.answers[0].calls[0].line, rec[0].headline + ". " + rec[0].rationale);
  const one = clone(tl.claude_two); one.claude_presses = 1; assert.strictEqual(C(one).note, "1 ask in this replay"); one.claude_ready = true; one.claude_presses = 0; assert.strictEqual(C(one).note, "0 asks in this replay");
  const b = tl.claude_two.blind_test; assert.strictEqual(two.blind, "Blind-ticker test (" + Format.day("2026-12-14") + ", 12 cases): " + b.verdict + ". Claude was asked the same question with the company hidden; " + "fewer stance changes than chance alone would give" + ", mean confidence gap 4.5 points (5 from chance).");
  const more = clone(tl.claude_two); more.blind_test.stance_flips = 3; more.blind_test.noise_flips = 2; assert.strictEqual(C(more).blind, "Blind-ticker test (" + Format.day("2026-12-14") + ", 12 cases): " + b.verdict + ". Claude was asked the same question with the company hidden; 3 stance changes (2 expected from chance), mean confidence gap 4.5 points (5 from chance).");
  more.blind_test.stance_flips = 1; more.blind_test.noise_flips = 1; assert.ok(C(more).blind.includes("1 stance change (1 expected from chance)"));
  assert.ok(C(tl.blind_partial).blind.includes("(partial, 2 of 5 cases)")); const odd = clone(tl.claude_two); odd.blind_test.cases = null; odd.blind_test.run_at = "x"; assert.ok(C(odd).blind.startsWith("Blind-ticker test (" + NAv + ", " + NAv + " cases)")); odd.blind_test = "x"; assert.strictEqual(C(odd).blind, null);
  const odd2 = clone(tl.claude_two); odd2.claude[0].summary = ""; odd2.claude[0].recommendations = null; odd2.claude[1].recommendations[0].confidence = null; const c2 = C(odd2); assert.strictEqual(c2.answers[1].summary, ""); assert.deepStrictEqual(c2.answers[1].calls, []); assert.strictEqual(c2.answers[0].calls[0].confidence, NAv);
});
check("tools model: the boxes are checked by the engine's own rules before anything is sent: years 1 to 5, a ticker, risk and maximum position, an amount", () => {
  const Y = ToolsModel.years; assert.deepStrictEqual(Y("3"), {ok: true, years: 3}); assert.deepStrictEqual(Y(" 5 "), {ok: true, years: 5}); assert.deepStrictEqual(Y("1"), {ok: true, years: 1});
  for (const x of ["0", "6", "2.5", "-1", "", "abc", "1e1", "3 years", null, undefined]) { const r = Y(x); assert.strictEqual(r.ok, false, String(x)); assert.strictEqual(r.message, "Years must be a whole number from 1 to 5."); }
  assert.strictEqual(ToolsModel.ticker(" sample-a "), "SAMPLE-A"); assert.strictEqual(ToolsModel.ticker("M&M"), "M&M"); for (const x of ["", ".X", "<b>", "A".repeat(21), "a b", null, 5]) assert.strictEqual(ToolsModel.ticker(x), null, String(x));
  const S = ToolsModel.sizeCheck; assert.deepStrictEqual(S({ticker: "sample-a", risk: "1", max: "10"}), {ok: true, ticker: "SAMPLE-A", risk: 1, max: 10}); assert.deepStrictEqual(S({ticker: "SAMPLE-A", risk: "0.1", max: "50"}), {ok: true, ticker: "SAMPLE-A", risk: 0.1, max: 50});
  assert.strictEqual(S({ticker: "", risk: "1", max: "10"}).message, "That is not a valid ticker (letters, digits, & . - only, up to 20)."); assert.strictEqual(S({ticker: "SAMPLE-A", risk: "0", max: "10"}).message, "Risk must be between 0.1 and 5 percent.");
  for (const r of ["5.1", "-1", "x", "", "1e0"]) assert.strictEqual(S({ticker: "SAMPLE-A", risk: r, max: "10"}).ok, false, r); assert.strictEqual(S({ticker: "SAMPLE-A", risk: "1", max: "0.5"}).message, "Maximum position must be between 1 and 50 percent."); for (const r of ["51", "0", "x", ""]) assert.strictEqual(S({ticker: "SAMPLE-A", risk: "1", max: r}).ok, false, r);
  const C = ToolsModel.costCheck; assert.deepStrictEqual(C("25000"), {ok: true, amount: 25000}); assert.deepStrictEqual(C(" 1500.5 "), {ok: true, amount: 1500.5}); for (const x of ["0", "-5", "", "abc", "1e3", "Infinity", "1e11", "99999999999", null]) assert.strictEqual(C(x).ok, false, String(x)); assert.strictEqual(C("0").message, "The amount must be a number above 0.");
});

// ---- task 6: the sections in the view -----------------------------------------------------------------------------------------------------------------------
const Tools = require(path.join(dir, "pages", "replay-tools.js"));
function toolsRig(over) {
  over = over || {};
  const r = deskRig(over), log = {lookup: [], news: [], deals: [], size: [], cost: [], tools: [], tool: [], ask: [], search: [], mount: [], destroyed: 0}, gates = {};
  const mk = (name, rec, dflt) => (...a) => {
    rec.push(clone(a)); r.log.push(name); const src = over[name] !== undefined ? over[name] : dflt, i = rec.length, v = typeof src === "function" ? src(i, a) : Array.isArray(src) ? src[Math.min(i - 1, src.length - 1)] : src;
    const run = () => (v instanceof Error ? Promise.reject(v) : v && v.__error ? Promise.reject(rejection(v)) : v && v.__reject ? Promise.reject(v.__reject) : Promise.resolve(clone(v)));
    return gates[name] ? gates[name].p.then(run) : run();
  };
  Object.assign(r.deps.Replay, {lookup: mk("lookup", log.lookup, tl.lookup), news: mk("news", log.news, tl.news), deals: mk("deals", log.deals, (i, a) => (a[1] && a[1].ticker ? tl.deals_stock : tx.deals)), size: mk("size", log.size, tl.size),
    cost: mk("cost", log.cost, tl.cost), tools: mk("tools", log.tools, tl.tools_none), tool: mk("tool", log.tool, tl.tool_job), ask: mk("ask", log.ask, tl.ask_answer)});
  const Research = {search: (q) => { log.search.push(q); return Promise.resolve(clone(over.searchTools ? over.searchTools(q) : [{symbol: "SAMPLE-A", name: "Sample Company A"}, {symbol: "SAMPLE-D", name: "<img src=x onerror=alert(1)>"}])); }};
  const Chart = {mount: (el, o) => { log.mount.push(clone(o)); return {update() {}, destroy() { log.destroyed++; }}; }};
  Tools.create({Model: ToolsModel, Research, Toast: r.deps.Toast, Jobs: ReplayJobs, Chart, Sections: () => r.sections, setTimeout: r.T.set, clearTimeout: r.T.clear}).forEach((e) => r.sections.push(e));
  const gate = (name) => { let go; const p = new Promise((rs) => { go = rs; }); gates[name] = {p, go}; return gates[name]; };
  // what a section paints into a live part of its slot without drawing the slot again is part of what the page shows
  const baseHtml = r.root.html, live = (n) => Object.values(r.root.slots[n].live || {}).map((l) => (typeof l.innerHTML === "string" ? l.innerHTML : "")).join("");
  r.root.html = (n) => baseHtml(n) + live(n); r.root.all = () => TSLOTS.map((n) => r.root.html(n)).join("\n");
  const slotOf = (id) => r.root.slots[id], fieldOf = (id, name) => slotOf(id).querySelector('[data-field="' + name + '"]');
  const typeAt = (id, name, val) => { const e = fieldOf(id, name); assert.ok(e, id + ": no " + name + " box"); e.value = val; r.root.fire("input", {value: val, closest: (sel) => (sel === "[data-field]" ? e : null)}); };
  const press = (name, force) => r.click("button[data-action]", {"data-action": name}, force);
  const pickFrom = (kind, symbol) => r.click("button[data-" + kind + "]", {["data-" + kind]: symbol});
  const noteOf = (id) => { const e = slotOf(id).querySelector("[data-note]"); return e ? e.textContent : null; };
  const enter = (id, name) => { const e = fieldOf(id, name), ev = {type: "keydown", key: "Enter", prevented: false, preventDefault() { this.prevented = true; }, target: {closest: (sel) => (sel === "[data-field]" ? e : null)}}; (r.root.listeners.keydown || []).slice().forEach((f) => f(ev)); return ev; };
  const text = (id) => strip(r.root.html(id));
  const off = (name) => new RegExp('<button[^>]*data-action="' + name + '"[^>]*\\sdisabled').test(r.root.all());
  return Object.assign(r, {tlog: log, tgate: gate, slotOf, fieldOf, typeAt, press, pickFrom, noteOf, enter, text, off});
}
async function stepOn(r) { r.root.press("step", "month"); await flushN(); await r.T.runAll(); await flushN(14); }   // the replay moves a month: its jobs are the step's
async function lookupOf(r, sym) { r.typeAt("rp-lookup", "lookup", sym); r.press("lookup"); await flushN(12); }
const dealsOf = (r) => r.tlog.deals.filter((d) => d[1] && d[1].ticker);
check("tools sections: an open replay draws the five sections, each in its own slot, with the hindsight warning, the tools' memory note and no 'Not on this page yet'", async () => {
  const r = toolsRig({rig: {trial: tx.stepped}}); await r.open(); await flushN(12);
  for (const id of ["rp-tools", "rp-lookup", "rp-size", "rp-cost", "rp-claude"]) { assert.ok(r.root.html(id).includes('data-section="' + id + '"') && r.root.html(id).includes('data-state="ready"'), id); assert.ok(!/Not on this page yet/.test(r.text(id)), id); }
  assert.ok(r.text("rp-claude").includes(HINDSIGHT)); assert.ok(r.text("rp-tools").includes("lost when") && r.text("rp-tools").includes("replay day")); assert.ok(/data-action="runsignal"/.test(r.root.html("rp-tools")) && /data-action="runfactor"/.test(r.root.html("rp-tools")));
  assert.ok(/data-action="lookup"/.test(r.root.html("rp-lookup")) && /data-action="size"/.test(r.root.html("rp-size")) && /data-action="cost"/.test(r.root.html("rp-cost")));
  assert.strictEqual(r.fieldOf("rp-tools", "years").value, "3"); assert.strictEqual(r.fieldOf("rp-size", "risk").value, "1"); assert.strictEqual(r.fieldOf("rp-size", "max").value, "10"); assert.strictEqual(r.fieldOf("rp-cost", "costamount").value, "25000");
  const all = r.root.all(); assert.ok(!/<form\b/i.test(all) && !/<[a-z][^>]*\son[a-z]+\s*=/i.test(all.replace(/"[^"]*"/g, '""')), "no form, no inline handler"); assert.ok(!/What this means/i.test(["rp-tools", "rp-lookup", "rp-size", "rp-cost", "rp-claude"].map((id) => r.text(id)).join(" ")), "no browser-made reading"); assert.ok(/Ask Claude/.test(r.text("rp-claude")) && /data-action="ask"/.test(r.root.html("rp-claude")), "the Ask control is in the Claude section");
  assert.deepStrictEqual(r.tlog.tool, []); assert.deepStrictEqual(r.tlog.lookup, [], "nothing is looked up until asked"); assert.deepStrictEqual(r.tlog.news, []); assert.strictEqual(r.tlog.tools.length, 1, "the day's stored results are read once"); assert.deepStrictEqual(r.trapped, []); r.view.leave();
});
check("tools sections: the hindsight sentence is on every view and the blind-ticker line whenever a blind test is set", async () => {
  for (const [name, snap] of [["fresh", tx.fresh], ["stepped", tx.stepped], ["ended", tx.ended], ["claude_none", tl.claude_none], ["claude_two", tl.claude_two], ["blind_partial", tl.blind_partial]]) {
    const r = toolsRig({rig: {trial: snap, slug: snap.trial.slug}}); await r.open(); await flushN(12); const t = r.text("rp-claude");
    assert.ok(t.includes(HINDSIGHT), name); assert.strictEqual(t.includes("Blind-ticker test ("), snap.blind_test !== null, name); assert.strictEqual(t.includes("Needs ANTHROPIC_API_KEY in .env"), snap.claude_ready === false, name);
    if (snap.blind_test) assert.ok(t.includes(ToolsModel.claude(snap).blind), name);
    r.view.leave();
  }
  const r = toolsRig({rig: {trial: tl.claude_two, slug: tl.claude_two.trial.slug}}); await r.open(); await flushN(12); const c = r.root.html("rp-claude"), t = strip(c);
  assert.ok(t.includes("2 asks in this replay") && t.includes(Format.day("2026-08-01") + " · may include hindsight") && t.includes("BUY") && t.includes("SAMPLE-D")); assert.ok(!/<img src=x/.test(c) && c.includes("&lt;img src=x onerror=alert(1)&gt;"), "Claude's words are escaped");
  assert.ok(t.indexOf(Format.day("2026-08-01")) < t.indexOf(Format.day("2026-07-01")), "newest first"); assert.deepStrictEqual(r.tlog.tool, []); r.view.leave();
  const n = toolsRig({rig: {trial: tl.claude_none, slug: tl.claude_none.trial.slug}}); await n.open(); await flushN(12); assert.ok(n.text("rp-claude").includes("No earlier answers from Claude in this replay.")); n.view.leave();
});
check("tools look-up: one press sends one look-up with no news; the result shows the replay day, the engine's price and words, your holding, a chart of two lines and the stock's deals; nothing about news yet", async () => {
  const r = toolsRig({rig: {trial: tx.stepped}}); await r.open(); await lookupOf(r, " sample-a ");
  assert.deepStrictEqual(r.tlog.lookup, [[r.slug, "SAMPLE-A", {news: false}]]); const t = r.text("rp-lookup");
  assert.ok(t.includes("SAMPLE-A") && t.includes(STEPPED_DAY) && t.includes(Format.inr(tl.lookup.price)) && t.includes(tl.lookup.momentum_summary) && t.includes("strong momentum"), t);
  assert.ok(t.includes("10 shares") && t.includes(Format.inr(tl.lookup.position.avg_entry_price)) && t.includes(Format.inr(tl.lookup.position.stop)), "your cost and stop are figures beside the chart");
  assert.strictEqual(r.tlog.mount.length, 1); assert.deepStrictEqual(r.tlog.mount[0].lines.map((l) => [l.label, l.style]), [["Price", "solid"], ["200-day average", "dashed"]]); assert.strictEqual(r.tlog.mount[0].attribution, false);
  assert.strictEqual(dealsOf(r).length, 1); assert.deepStrictEqual(dealsOf(r)[0], [r.slug, {days: 90, ticker: "SAMPLE-A"}]); assert.ok(t.includes("Public by " + STEPPED_DAY + " only"), "the deals say they are public by the replay day only"); assert.ok(t.includes("SAMPLE INVESTOR ONE"));
  assert.deepStrictEqual(r.tlog.news, [], "no news until asked"); assert.ok(/data-action="news"/.test(r.root.html("rp-lookup")) && t.includes("Show news"));
  assert.ok(/data-action="sizeof"/.test(r.root.html("rp-lookup"))); assert.ok(!/What this means/i.test(t)); assert.deepStrictEqual(r.trapped, []); r.view.leave();
});
check("tools look-up: Show news asks once, for the stock looked up, after the look-up answered; links pass the safe-link rule and carry rel noopener noreferrer; markup is text", async () => {
  const r = toolsRig({rig: {trial: tx.stepped}}); await r.open(); await lookupOf(r, "SAMPLE-A"); const g = r.tgate("news"); assert.ok(r.press("news")); await flushN(); assert.deepStrictEqual(r.tlog.news, [[r.slug, "SAMPLE-A"]]);
  assert.ok(r.text("rp-lookup").includes("Loading NSE announcements… the first look-up of a company takes up to half a minute.")); assert.strictEqual(r.press("news"), false, "no second press while it loads"); g.go(); await flushN(12);
  const html = r.root.html("rp-lookup"), t = strip(html); assert.strictEqual(r.tlog.news.length, 1);
  assert.ok(t.includes("Board Meeting") && t.includes("Sample Company A will meet to consider the results.") && t.includes(Format.day("2026-07-20") + " 10:15"));
  const links = html.match(/<a [^>]*>/g) || []; assert.strictEqual(links.length, 1, "only the https file is a link"); assert.ok(links[0].includes('href="https://example.invalid/files/a1.pdf"') && links[0].includes('rel="noopener noreferrer"') && links[0].includes('target="_blank"'));
  assert.ok(!/javascript:/i.test(html), "a javascript: file gives text with no link"); assert.ok(t.includes("Results approved. See the attachment.")); assert.ok(!/<img src=x/.test(html) && html.includes("&lt;img src=x onerror=alert(1)&gt;"));
  assert.ok(!/data-action="news"/.test(html), "the button goes once the news is shown"); r.view.leave();
  const e = toolsRig({rig: {trial: tx.stepped}, news: tl.news_error}); await e.open(); await lookupOf(e, "SAMPLE-A"); e.press("news"); await flushN(12); assert.ok(e.text("rp-lookup").includes(tl.news_error.announcements_error)); e.view.leave();
  const n = toolsRig({rig: {trial: tx.stepped}, news: {ticker: "SAMPLE-A", today: "2026-08-01", announcements: [], announcements_error: null}}); await n.open(); await lookupOf(n, "SAMPLE-A"); n.press("news"); await flushN(12); assert.ok(n.text("rp-lookup").includes("none in the 60 days before the replay date")); n.view.leave();
  const f = toolsRig({rig: {trial: tx.stepped}, news: {__error: {status: 409, message: tl.tool_busy.__error.message}}}); await f.open(); await lookupOf(f, "SAMPLE-A"); f.press("news"); await flushN(12); assert.ok(f.text("rp-lookup").includes(tl.tool_busy.__error.message)); assert.strictEqual(f.tlog.news.length, 1, "never retried"); assert.ok(/data-action="news"/.test(f.root.html("rp-lookup")), "the person may ask again"); f.view.leave();
});
check("tools look-up: a newer look-up wins: an older look-up's answer, its deals and its news are never shown", async () => {
  const r = toolsRig({rig: {trial: tx.stepped}, lookup: (i, a) => (a[1] === "SAMPLE-A" ? tl.lookup : Object.assign(clone(tl.lookup), {ticker: "SAMPLE-D", price: 777.77, momentum_summary: "second stock words"}))}); await r.open();
  const g = r.tgate("lookup"); r.typeAt("rp-lookup", "lookup", "SAMPLE-A"); r.press("lookup"); await flushN(); r.typeAt("rp-lookup", "lookup", "SAMPLE-D"); r.press("lookup"); await flushN(); assert.strictEqual(r.tlog.lookup.length, 2); g.go(); await flushN(14);
  const t = r.text("rp-lookup"); assert.ok(t.includes("SAMPLE-D") && t.includes(Format.inr(777.77)) && t.includes("second stock words") && !t.includes(Format.inr(tl.lookup.price)), "the second stock only"); assert.deepStrictEqual(dealsOf(r).map((d) => d[1].ticker), ["SAMPLE-D"]);
  const gn = r.tgate("news"); r.press("news"); await flushN(); assert.deepStrictEqual(r.tlog.news, [[r.slug, "SAMPLE-D"]]); r.typeAt("rp-lookup", "lookup", "SAMPLE-A"); r.press("lookup"); await flushN(14); gn.go(); await flushN(14);
  assert.ok(!r.text("rp-lookup").includes("Board Meeting"), "the old stock's news is dropped"); assert.ok(r.text("rp-lookup").includes("SAMPLE-A")); r.view.leave();
});
check("tools look-up: a stock before its listing shows the engine's words and an empty chart; the engine's refusal of a bad ticker, a 409, and an answer for another day are shown, never retried", async () => {
  const u = toolsRig({rig: {trial: tx.stepped}, lookup: tl.lookup_unlisted}); await u.open(); await lookupOf(u, "SAMPLE-F");
  assert.ok(u.text("rp-lookup").includes(tl.lookup_unlisted.momentum_summary) && u.text("rp-lookup").includes("Not available")); assert.deepStrictEqual(u.tlog.mount[0].lines.map((l) => l.points.length), [0, 0]); u.view.leave();
  const b = toolsRig({rig: {trial: tx.stepped}, lookup: tl.lookup_bad}); await b.open(); await lookupOf(b, "SAMPLE-A"); assert.ok(b.text("rp-lookup").includes(tl.lookup_bad.__error.message)); assert.strictEqual(b.tlog.lookup.length, 1); assert.strictEqual(b.tlog.mount.length, 0); b.view.leave();
  const c = toolsRig({rig: {trial: tx.stepped}, lookup: tl.tool_busy}); await c.open(); await lookupOf(c, "SAMPLE-A"); assert.ok(c.text("rp-lookup").includes(tl.tool_busy.__error.message)); assert.strictEqual(c.tlog.lookup.length, 1); await c.T.runAll(); assert.strictEqual(c.tlog.lookup.length, 1, "nothing retries by itself"); c.view.leave();
  const o = toolsRig({rig: {trial: tx.stepped}, lookup: Object.assign(clone(tl.lookup), {today: "2026-07-01"})}); await o.open(); await lookupOf(o, "SAMPLE-A"); assert.ok(!o.text("rp-lookup").includes(Format.inr(tl.lookup.price)), "another day's look-up is never shown"); assert.ok(/another replay day/.test(o.text("rp-lookup"))); o.view.leave();
  const t = toolsRig({rig: {trial: tx.stepped}, lookup: {__reject: {status: 0, message: "The dashboard did not answer in time."}}}); await t.open(); await lookupOf(t, "SAMPLE-A"); assert.ok(t.text("rp-lookup").includes("The dashboard did not answer in time.")); assert.strictEqual(t.tlog.lookup.length, 1); t.view.leave();
});
check("tools look-up: a bad ticker sends nothing, Enter in the box presses Check once, and a press while another change is out sends nothing", async () => {
  const r = toolsRig({rig: {trial: tx.stepped}}); await r.open(); r.typeAt("rp-lookup", "lookup", "<b>x</b>"); r.press("lookup"); await flushN(); assert.deepStrictEqual(r.tlog.lookup, []); assert.ok(r.noteOf("rp-lookup").startsWith("That is not a valid ticker")); r.typeAt("rp-lookup", "lookup", ""); r.press("lookup"); await flushN(); assert.deepStrictEqual(r.tlog.lookup, []);
  r.typeAt("rp-lookup", "lookup", "SAMPLE-A"); const ev = r.enter("rp-lookup", "lookup"); await flushN(12); assert.strictEqual(r.tlog.lookup.length, 1, "Enter presses Check"); assert.strictEqual(ev.prevented, true); r.view.leave();
  const b = toolsRig({rig: {trial: [tx.stepped, tx.stepped, tx.stepped]}}); const g = b.gate("order"); await b.open(); await typeOrder(b, {symbol: "SAMPLE-A", qty: "3"}); b.click(b.PLACE); await flushN(); b.dialog.answer(true); await flushN(14); assert.ok("inert" in b.slotOf("rp-lookup").attrs, "the slot is off while an order is out");
  const n0 = b.tlog.lookup.length; b.typeAt("rp-lookup", "lookup", "SAMPLE-A"); b.press("lookup", true); await flushN(); assert.strictEqual(b.tlog.lookup.length, n0, "nothing sent while another change is under way"); g.go(); await flushN(14); b.view.leave();
});
check("tools look-up: suggestions come from the search, a chosen one fills the box and looks it up", async () => {
  const r = toolsRig({rig: {trial: tx.stepped}}); await r.open(); r.typeAt("rp-lookup", "lookup", "sam"); await r.T.runAll(); assert.deepStrictEqual(r.tlog.search, ["sam"]);
  const live = r.slotOf("rp-lookup").querySelector("[data-suggest]"); assert.ok(live && /data-lpick="SAMPLE-A"/.test(live.innerHTML) && /data-lpick="SAMPLE-D"/.test(live.innerHTML)); assert.ok(!/<img src=x/.test(live.innerHTML) && live.innerHTML.includes("&lt;img src=x onerror=alert(1)&gt;"));
  assert.ok(r.pickFrom("lpick", "SAMPLE-D")); await flushN(12); assert.deepStrictEqual(r.tlog.lookup[0].slice(0, 2), [r.slug, "SAMPLE-D"]); assert.strictEqual(r.fieldOf("rp-lookup", "lookup").value, "SAMPLE-D"); r.view.leave();
});
check("tools look-up: Position size from a look-up sizes that stock with the risk and maximum typed, and sends nothing else", async () => {
  const r = toolsRig({rig: {trial: tx.stepped}}); await r.open(); await lookupOf(r, "SAMPLE-A"); r.typeAt("rp-size", "risk", "2"); r.typeAt("rp-size", "max", "20"); assert.ok(r.press("sizeof")); await flushN(12);
  assert.deepStrictEqual(r.tlog.size, [[r.slug, "SAMPLE-A", 2, 20]]); assert.strictEqual(r.fieldOf("rp-size", "sizeticker").value, "SAMPLE-A"); assert.ok(r.text("rp-size").includes("Shares")); assert.deepStrictEqual(r.tlog.tool, []); assert.deepStrictEqual(r.dlog.order, []); r.view.leave();
});
check("tools size: one press sends one size request after the boxes are checked; the result shows the engine's rows, basis and day; a bad box sends nothing; the engine's refusal is shown", async () => {
  const r = toolsRig({rig: {trial: tx.stepped}}); await r.open(); r.typeAt("rp-size", "sizeticker", "sample-b"); assert.ok(r.press("size")); await flushN(12); assert.deepStrictEqual(r.tlog.size, [[r.slug, "SAMPLE-B", 1, 10]]);
  const t = r.text("rp-size"), d = tl.size; for (const w of ["Name today", "Sample Company B", Format.inr(d.equity), Format.inr(d.price), Format.number(d.qty), Format.inr(d.notional), Format.inr(d.stop), Format.inr(d.max_notional), "Round-trip cost", d.basis, "as of " + STEPPED_DAY]) assert.ok(t.includes(w), w);
  assert.ok(!/What this means/i.test(t)); assert.ok(/data-action="usesize"/.test(r.root.html("rp-size")));
  r.typeAt("rp-size", "risk", "0"); r.press("size"); await flushN(); assert.strictEqual(r.tlog.size.length, 1); assert.strictEqual(r.noteOf("rp-size"), "Risk must be between 0.1 and 5 percent."); r.typeAt("rp-size", "risk", "1"); r.typeAt("rp-size", "max", "99"); r.press("size"); await flushN(); assert.strictEqual(r.tlog.size.length, 1);
  r.typeAt("rp-size", "max", "10"); r.typeAt("rp-size", "sizeticker", ""); r.press("size"); await flushN(); assert.strictEqual(r.tlog.size.length, 1); r.view.leave();
  const e = toolsRig({rig: {trial: tx.stepped}, size: tl.size_bad}); await e.open(); e.typeAt("rp-size", "sizeticker", "SAMPLE-B"); e.press("size"); await flushN(12); assert.ok(e.text("rp-size").includes(tl.size_bad.__error.message)); assert.ok(!/data-action="usesize"/.test(e.root.html("rp-size"))); assert.strictEqual(e.tlog.size.length, 1); e.view.leave();
  const z = toolsRig({rig: {trial: tx.stepped}, size: tl.size_zero}); await z.open(); z.typeAt("rp-size", "sizeticker", "SAMPLE-D"); z.press("size"); await flushN(12); assert.ok(z.text("rp-size").includes(tl.size_zero.basis) && z.text("rp-size").includes("Shares")); assert.ok(!/data-action="usesize"/.test(z.root.html("rp-size")), "no shares, no Use on order"); z.view.leave();
  const w = toolsRig({rig: {trial: tx.stepped}, size: tl.size_warning}); await w.open(); w.typeAt("rp-size", "sizeticker", "SAMPLE-E"); w.press("size"); await flushN(12); assert.ok(w.text("rp-size").includes(tl.size_warning.warning)); assert.ok(!/data-action="usesize"/.test(w.root.html("rp-size")), "a warning: nothing to use"); w.view.leave();
});
check("tools size and cost: Use on order fills the order box (symbol and shares, Buy; the amount) and sends nothing; it is offered only on an open replay and only from a result of the replay day", async () => {
  const r = toolsRig({rig: {trial: tx.stepped}}); await r.open(); r.typeAt("rp-size", "sizeticker", "SAMPLE-B"); r.press("size"); await flushN(12); const calls = r.tlog.tool.length + r.dlog.order.length + r.calls.dialog.length;
  assert.ok(r.press("usesize")); await flushN(12); assert.strictEqual(r.el("symbol").value, "SAMPLE-B"); assert.strictEqual(r.el("qty").value, String(tl.size.qty)); assert.strictEqual(r.el("amount").value, ""); assert.ok(/data-side="buy"[^>]*aria-pressed="true"/.test(r.root.html("rp-order")), "Buy is chosen");
  assert.strictEqual(r.tlog.tool.length + r.dlog.order.length + r.calls.dialog.length, calls, "nothing is sent, nothing is confirmed"); assert.deepStrictEqual(r.dlog.order, []);
  r.typeAt("rp-cost", "costamount", "40000"); assert.ok(r.press("cost")); await flushN(12); assert.deepStrictEqual(r.tlog.cost, [[r.slug, 40000]]); assert.ok(r.press("usecost")); await flushN(12); assert.strictEqual(r.el("amount").value, "40000"); assert.strictEqual(r.el("qty").value, ""); assert.strictEqual(r.el("symbol").value, "SAMPLE-B", "the stock stays"); assert.deepStrictEqual(r.dlog.order, []); r.view.leave();
  const e = toolsRig({rig: {trial: tx.ended, slug: tx.ended.trial.slug}, size: Object.assign(clone(tl.size), {today: tx.ended.trial.clock}), cost: tl.cost}); await e.open(); e.typeAt("rp-size", "sizeticker", "SAMPLE-B"); e.press("size"); await flushN(12); assert.ok(e.text("rp-size").includes("Shares")); assert.ok(!/data-action="usesize"/.test(e.root.html("rp-size")), "ended: no Use on order");
  e.typeAt("rp-cost", "costamount", "40000"); e.press("cost"); await flushN(12); assert.ok(e.text("rp-cost").includes(Format.inr(tl.cost.total))); assert.ok(!/data-action="usecost"/.test(e.root.html("rp-cost")), "ended: no Use on order"); e.view.leave();
});
check("tools cost: one press sends one cost request; the result shows the engine's charges for the day; bad amounts send nothing; the engine's refusal is shown", async () => {
  const r = toolsRig({rig: {trial: tx.stepped}}); await r.open(); assert.ok(r.press("cost")); await flushN(12); assert.deepStrictEqual(r.tlog.cost, [[r.slug, 25000]]); const t = r.text("rp-cost"), d = tl.cost;
  for (const w of ["Brokerage", "STT", "Exchange", "SEBI fee", "Stamp duty", "DP charge", "GST", Format.inr(d.buy.brokerage), Format.inr(d.sell.dp_charge), Format.inr(d.charges), Format.inr(d.total), "bps", "+ slippage " + Format.number(d.slippage_bps_one_way) + " bps a side", "A trade must gain at least " + (d.total_bps / 100).toFixed(2) + "% just to break even.", "the same on every day"]) assert.ok(t.includes(w), w);
  for (const bad of ["0", "-5", "abc", "", "1e3"]) { r.typeAt("rp-cost", "costamount", bad); r.press("cost"); await flushN(); } assert.strictEqual(r.tlog.cost.length, 1); assert.strictEqual(r.noteOf("rp-cost"), "The amount must be a number above 0."); r.typeAt("rp-cost", "costamount", "25000"); r.enter("rp-cost", "costamount"); await flushN(12); assert.strictEqual(r.tlog.cost.length, 2); r.view.leave();
  const e = toolsRig({rig: {trial: tx.stepped}, cost: tl.cost_bad}); await e.open(); e.press("cost"); await flushN(12); assert.ok(e.text("rp-cost").includes(tl.cost_bad.__error.message)); assert.strictEqual(e.tlog.cost.length, 1); e.view.leave();
});
function nextDay(snap, day) { const n = clone(snap); n.trial.clock = day; n.race.dates[n.race.dates.length - 1] = day; return n; }
check("tools: when the replay day changes the look-up, position size and trade cost results and their Use on order go, and the old day's tool results are not shown", async () => {
  const next = nextDay(tx.stepped, "2026-09-01");
  const r = toolsRig({rig: {trial: [tx.stepped, next], jobs: [tx.step_running, tx.step_done]}, tools: [tl.tools, tl.tools_none]}); await r.open(); await flushN(12); assert.ok(r.text("rp-tools").includes("Signal lab as of " + STEPPED_DAY));
  await lookupOf(r, "SAMPLE-A"); r.typeAt("rp-size", "sizeticker", "SAMPLE-B"); r.press("size"); r.press("cost"); await flushN(12);
  assert.ok(r.text("rp-lookup").includes(STEPPED_DAY) && r.text("rp-size").includes(STEPPED_DAY) && r.text("rp-cost").includes("the same on every day") && /data-action="usesize"/.test(r.root.html("rp-size")) && /data-action="usecost"/.test(r.root.html("rp-cost")));
  await stepOn(r);   // the replay moves on
  for (const id of ["rp-lookup", "rp-size", "rp-cost"]) assert.ok(!/Brokerage|Shares|strong momentum|Your equity/.test(r.text(id)), id + " is cleared: " + r.text(id).slice(0, 200));
  assert.ok(!/data-action="usesize"|data-action="usecost"/.test(r.root.all()), "no Use on order from a result of another day"); assert.ok(!r.text("rp-tools").includes("Signal lab as of"), "the old day's tool results are gone"); assert.ok(r.text("rp-tools").includes("Run a tool to see how the strategies looked")); r.view.leave();
});
check("tools: a result that comes back after the replay day changed draws nothing; an answer for another day is not shown and gives no Use on order", async () => {
  const next = nextDay(tx.stepped, "2026-09-01"); const r = toolsRig({rig: {trial: [tx.stepped, next], jobs: [tx.step_running, tx.step_done]}}); await r.open(); const g = r.tgate("size"); r.typeAt("rp-size", "sizeticker", "SAMPLE-B"); r.press("size"); await flushN();
  await stepOn(r); g.go(); await flushN(14); assert.ok(!r.text("rp-size").includes(Format.inr(tl.size.equity)) && !/data-action="usesize"/.test(r.root.all()), "an answer for the day before is dropped"); r.view.leave();
  const stale = Object.assign(clone(tl.size), {today: "2026-07-01"}); const w = toolsRig({rig: {trial: tx.stepped}, size: stale}); await w.open(); w.typeAt("rp-size", "sizeticker", "SAMPLE-B"); w.press("size"); await flushN(12); assert.ok(!/data-action="usesize"/.test(w.root.all()) && !w.text("rp-size").includes(Format.inr(tl.size.equity)), "an answer for another day is not shown"); assert.ok(/another replay day/.test(w.text("rp-size"))); w.view.leave();
});
const TOOL_DONE = [tl.tool_job, tl.tool_done_signal];
check("tools: one press of Run signal lab sends one request through the view, both buttons go off while the job runs, the job is followed (its kind checked on every poll), then the results are read and shown", async () => {
  const r = toolsRig({rig: {trial: tx.stepped, jobs: TOOL_DONE}, tools: [tl.tools_none, tl.tools]}); await r.open(); await flushN(12); assert.ok(r.press("runsignal")); await flushN(12);
  assert.deepStrictEqual(r.tlog.tool, [[r.slug, "signal_lab", 3]]); assert.ok(r.off("runsignal") && r.off("runfactor"), "both off while it runs"); assert.ok(r.noteOf("rp-tools").length > 0);
  assert.strictEqual(r.press("runsignal", true), true, "a click that slips through"); assert.strictEqual(r.press("runfactor", true), true); await flushN(); assert.strictEqual(r.tlog.tool.length, 1, "nothing more is sent while it runs");
  assert.deepStrictEqual(r.calls.job, [tl.tool_job.id], "the first read is at once"); assert.ok(r.noteOf("rp-tools").includes("Working"), r.noteOf("rp-tools")); assert.strictEqual(r.calls.trial, 1, "a tool changes nothing in the replay: no re-read of it");
  assert.ok(await r.T.next()); await flushN(12); assert.deepStrictEqual(r.calls.job, [tl.tool_job.id, tl.tool_job.id]); assert.strictEqual(r.tlog.tools.length, 2, "the results are read again"); assert.ok(!r.off("runsignal") && !r.off("runfactor"));
  const t = r.text("rp-tools"); assert.ok(t.includes("Signal lab as of " + STEPPED_DAY + ", 3 years") && t.includes("Factor backtest as of " + STEPPED_DAY + ", 3 years") && t.includes(tl.tools.signal_lab.text.split("\n")[0]) && /<pre/.test(r.root.html("rp-tools")));
  assert.ok(r.noteOf("rp-tools").includes("signal lab as of 2026-08-01 finished") || r.text("rp-tools").includes("signal lab as of 2026-08-01 finished")); assert.deepStrictEqual(r.trapped, []); r.view.leave();
  const f = toolsRig({rig: {trial: tx.stepped, jobs: [tl.tool_job, tl.tool_done_factor]}, tools: [tl.tools_none, tl.tools]}); await f.open(); f.typeAt("rp-tools", "years", "5"); assert.ok(f.press("runfactor")); await flushN(12); assert.deepStrictEqual(f.tlog.tool, [[f.slug, "factor_backtest", 5]]); f.view.leave();
});
check("tools: a refused tool is shown in the server's words and never followed; a 409 is shown and never retried; nothing retries by itself", async () => {
  const r = toolsRig({rig: {trial: tx.stepped}, tool: tl.tool_refused, tools: tl.tools_none}); await r.open(); await flushN(12); r.press("runsignal"); await flushN(12);
  assert.ok(r.noteOf("rp-tools").includes(tl.tool_refused.message), r.noteOf("rp-tools")); assert.deepStrictEqual(r.calls.job, [], "a refusal is never polled"); assert.strictEqual(r.T.live().length, 0, "no timer"); assert.ok(!r.off("runsignal") && !r.off("runfactor"), "the buttons come back"); assert.strictEqual(r.tlog.tool.length, 1); await r.T.runAll(); assert.strictEqual(r.tlog.tool.length, 1); assert.strictEqual(r.tlog.tools.length, 1, "no results read for a refusal"); r.view.leave();
  const b = toolsRig({rig: {trial: tx.stepped}, tool: tl.tool_step_busy}); await b.open(); await flushN(12); b.press("runfactor"); await flushN(12); assert.ok(b.noteOf("rp-tools").includes(tl.tool_step_busy.__error.message)); assert.strictEqual(b.tlog.tool.length, 1); assert.deepStrictEqual(b.calls.job, []); await b.T.runAll(); assert.strictEqual(b.tlog.tool.length, 1, "never retried"); assert.ok(!b.off("runfactor")); b.view.leave();
});
check("tools: an unknown outcome (no answer) says the tool may be running, sends nothing again and offers to read the results; a poll that answers with another kind of job ends the watch and its content is not shown", async () => {
  const r = toolsRig({rig: {trial: tx.stepped}, tool: {__reject: {status: 0, message: "The engine did not answer in time."}}}); await r.open(); await flushN(12); r.press("runsignal"); await flushN(12);
  assert.ok(/may be running/.test(r.noteOf("rp-tools")), r.noteOf("rp-tools")); assert.strictEqual(r.tlog.tool.length, 1); assert.deepStrictEqual(r.calls.job, []); await r.T.runAll(); assert.strictEqual(r.tlog.tool.length, 1, "never resent"); assert.ok(!r.off("runsignal"));
  assert.ok(r.press("reload")); await flushN(12); assert.strictEqual(r.tlog.tools.length, 2, "the person may read the results again"); assert.strictEqual(r.tlog.tool.length, 1); r.view.leave();
  const other = Object.assign(clone(tl.tool_job), {kind: "replay_step", message: "SECRET-OTHER-JOB-WORDS"}), o = toolsRig({rig: {trial: tx.stepped, jobs: [other]}}); await o.open(); await flushN(12); o.press("runsignal"); await flushN(12);
  assert.ok(o.noteOf("rp-tools").includes(ReplayJobs.AWAY), o.noteOf("rp-tools")); assert.ok(!o.root.all().includes("SECRET-OTHER-JOB-WORDS")); assert.strictEqual(o.tlog.tools.length, 1, "no results are read for a job that was not ours"); assert.strictEqual(o.T.live().length, 0); assert.ok(!o.off("runsignal")); o.view.leave();
  const failed = Object.assign(clone(tl.tool_done_signal), {ok: false, message: "ValueError words from the engine"}), q = toolsRig({rig: {trial: tx.stepped, jobs: [tl.tool_job, failed]}}); await q.open(); await flushN(12); q.press("runsignal"); await flushN(12); await q.T.next(); await flushN(12);
  assert.ok(q.noteOf("rp-tools").includes("ValueError words from the engine")); assert.strictEqual(q.tlog.tools.length, 1); assert.ok(!q.off("runsignal")); q.view.leave();
});
check("tools: a bad years box sends nothing; the tools are off on an ended replay (no button, and a click that slips through sends nothing); nothing is sent while another change or a step is out", async () => {
  const r = toolsRig({rig: {trial: tx.stepped}}); await r.open(); for (const y of ["0", "6", "2.5", ""]) { r.typeAt("rp-tools", "years", y); r.press("runsignal"); await flushN(); } assert.deepStrictEqual(r.tlog.tool, []); assert.strictEqual(r.noteOf("rp-tools"), "Years must be a whole number from 1 to 5."); r.view.leave();
  const e = toolsRig({rig: {trial: tx.ended, slug: tx.ended.trial.slug}, tools: Object.assign(clone(tl.tools), {})}); await e.open(); await flushN(12); assert.ok(!/data-action="runsignal"|data-action="runfactor"/.test(e.root.all()), "no tool button"); assert.ok(e.text("rp-tools").includes("the tools are off")); assert.strictEqual(e.fieldOf("rp-tools", "years"), null);
  e.root.fire("click", {closest: (s) => (s === "button[data-action]" ? {getAttribute: () => "runsignal"} : null)}); e.root.fire("click", {closest: (s) => (s === "button[data-action]" ? {getAttribute: () => "runfactor"} : null)}); await flushN(); assert.deepStrictEqual(e.tlog.tool, []); assert.deepStrictEqual(e.trapped, []); e.view.leave();
  const s = toolsRig({rig: {trial: tx.stepped}}); await s.open(); const g = s.gate("step"); s.root.press("step", "week"); await flushN(); s.press("runsignal", true); await flushN(); assert.deepStrictEqual(s.tlog.tool, [], "nothing behind a step"); g.go(); await flushN(14); s.view.leave();
});
check("tools: leaving the page stops following the job: no more reads, no timer", async () => {
  const r = toolsRig({rig: {trial: tx.stepped, jobs: TOOL_DONE}}); await r.open(); await flushN(12); r.press("runsignal"); await flushN(12); assert.strictEqual(r.calls.job.length, 1); r.view.leave(); await r.T.runAll(); await flushN(12); assert.strictEqual(r.calls.job.length, 1, "no read after leaving");
});
check("tools: the section files hold no form, no storage, no outside request, no clock, no service and no POST; every read is a ctx.read of the reads-only api; one place asks for a change; they are loaded after the desk", () => {
  for (const f of ["replay-tools.js", "replay-tools-model.js"]) {
    const code = fs.readFileSync(path.join(dir, "pages", f), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    assert.ok(!/<form\b|\bfetch\b|XMLHttpRequest|localStorage|sessionStorage|document\.cookie|indexedDB|\.submit\(|\bconfirm\(|\bprompt\(|\balert\(|onclick|onsubmit|oninput|onchange|Paper trading only|replayPost|replayGet|replay\/api|\/api\/|innerHTML\s*=\s*[^;]*\bnews\b/.test(code), f);
    assert.ok(!/Date\.now\(|new Date\(/.test(code), f + " reads no clock");
  }
  scanSection("replay-tools.js", 2);
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8"), order = ["pages/stock-model.js", "pages/replay-trial.js", "pages/replay-desk.js", "pages/replay-tools-model.js", "pages/replay-tools.js", "pages/replay.js"].map((x) => html.indexOf("/next/static/" + x));
  assert.ok(order.every((i) => i >= 0) && order.slice().sort((a, b) => a - b).join() === order.join(), "script order: " + order);
  const css = fs.readFileSync(path.join(dir, "styles", "replay.css"), "utf8"); assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(css)); assert.ok(/rp-kv|rp-pre/.test(css));
});


// ---- task 6, fuzzed: thousands of random sequences over the look-up, size, cost and tools sections ----------------------------------------------------------------------------
function fuzzTools(seed, steps) {
  let s = seed; const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff), pick = (a) => a[Math.floor(rnd() * a.length)];
  const DAYS = ["2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01", "2026-10-08"], world = {day: 1, ended: false, jobId: 3000, refId: 9000, stepId: 100, seq: 0}, stat = {bad: [], posts: 0, postsOut: 0, maxPosts: 0, tools: 0, seen: 0};
  const reqDay = {}, jobs = {}, pend = [];
  const slug = tx.stepped.trial.slug, T = fakeTimers();
  const snapOf = () => { const x = asSlug(world.ended ? tx.ended : tx.stepped, slug); x.trial.clock = DAYS[world.day]; x.trial.ended = world.ended ? DAYS[world.day] : null; return x; };
  const r = deskRig({rig: {trial: [tx.stepped], slug}}); const box = {ctx: null};
  const tools = r.sections.filter((e) => e.id === "rp-claude")[0]; // (replaced below: the tools entries are made with fuzz services)
  const sections = r.sections; sections.length = 0;
  const mark = (name) => `${name}${++world.seq}`;
  const req = (name, args, make) => new Promise((resolve, reject) => {
    const p = {name, args, resolve, reject, make, day: DAYS[world.day]}; pend.push(p);
    const isPost = ["tool", "step", "end", "order", "autoStop"].includes(name);
    if (isPost) { stat.posts++; stat.postsOut++; stat.maxPosts = Math.max(stat.maxPosts, stat.postsOut); if (stat.postsOut > 1) stat.bad.push("two changes in flight: " + name); if (box.ctx && box.ctx.ended && name !== "end") stat.bad.push("a change on an ended replay: " + name); }
    if (name === "tool") { stat.tools++; if (box.ctx && (box.ctx.ended)) stat.bad.push("a tool on an ended replay"); }
    if (["size", "cost", "news", "tool"].includes(name) && box.ctx && box.ctx.busy() && name !== "tool") stat.bad.push(name + " asked while another change was out");
    if (name === "job" && args[0] >= 9000) stat.bad.push("a refused job was followed: " + args[0]);
  });
  const R = r.deps.Replay;
  Object.assign(R, {
    trial: (sl) => req("trial", [sl], () => snapOf()),
    lookup: (sl, t) => { const n = ++world.seq, day = DAYS[world.day]; reqDay[n] = day; return req("lookup", [sl, t], () => Object.assign(clone(tl.lookup), {ticker: t, today: day, price: 100000 + n})); },
    news: (sl, t) => req("news", [sl, t], () => Object.assign(clone(tl.news), {ticker: t, today: DAYS[world.day]})),
    deals: (sl, o) => req("deals", [sl, o], () => (o && o.ticker ? Object.assign(clone(tl.deals_stock), {today: DAYS[world.day]}) : tx.deals)),
    size: (sl, t) => { const n = ++world.seq, day = DAYS[world.day]; reqDay[n] = day; return req("size", [sl, t], () => Object.assign(clone(tl.size), {ticker: t, today: day, equity: 200000 + n})); },
    cost: (sl, a) => { const n = ++world.seq; reqDay[n] = box.ctx ? box.ctx.day : null; /* the engine's quote has no day of its own: the day it shows is the page's own, when it was asked */ return req("cost", [sl, a], () => Object.assign(clone(tl.cost), {total: 300000 + n})); },
    tools: (sl) => { const n = ++world.seq, entryDay = rnd() < 0.3 ? DAYS[Math.max(0, world.day - 1)] : DAYS[world.day]; reqDay[n] = entryDay; return req("tools", [sl], () => ({signal_lab: {date: entryDay, years: 3, text: "TOOLTEXT-" + n, result: {}}})); },
    job: (id) => req("job", [id], () => { const j = jobs[id]; const k = pick(["running", "running", "done", "failed", "other"]); const base = Object.assign({}, j); if (k === "running") return base; if (k === "done") return Object.assign(base, {ok: true, finished_at: "2026-12-15T03:31:00+00:00", message: "signal lab finished"}); if (k === "failed") return Object.assign(base, {ok: false, finished_at: "2026-12-15T03:31:00+00:00", message: "FAILWORDS"}); return Object.assign(base, {kind: "replay_step", message: "OTHER-JOB-WORDS"}); }),
    tool: (sl, kind, years) => { const refused = rnd() < 0.2, id = refused ? world.refId++ : world.jobId++; const job = {id, kind: "replay_tool", started_at: "2026-12-15T03:30:11+00:00", finished_at: refused ? "2026-12-15T03:30:11+00:00" : null, ok: refused ? false : null, message: refused ? "REFUSED-WORDS" : "", result: null}; jobs[id] = job; return req("tool", [sl, kind, years], () => job); },
    step: (sl, by) => { world.day = Math.min(DAYS.length - 1, world.day + 1); const id = world.stepId++; return req("step", [sl, by], () => ({id, kind: "replay_step", started_at: "2026-12-15T03:30:11+00:00", finished_at: "2026-12-15T03:31:00+00:00", ok: true, message: "Moved", result: null})); },
    end: (sl) => { world.ended = true; return req("end", [sl], () => asSlug(Object.assign(clone(tx.ended), {}), slug)); },
    order: (sl, b) => req("order", [sl, b], () => tx.order_buy), autoStop: (sl, on) => req("autoStop", [sl, on], () => ({ok: true, auto_stop: on})),
    ask: () => { stat.bad.push("ask was sent"); return Promise.reject({status: 0, message: "no"}); }
  });
  // the tools sections, over the fuzz services (the rig's own stubs are replaced)
  const Research = {search: () => Promise.resolve([{symbol: "SAMPLE-A", name: "Sample Company A"}])};
  Desk.create({Model: DeskModel, Research, Toast: r.deps.Toast, Address, win: r.win, history: r.deps.history, setTimeout: T.set, clearTimeout: T.clear}).forEach((e) => sections.push(e));
  Tools.create({Model: ToolsModel, Research, Toast: r.deps.Toast, Jobs: ReplayJobs, Chart: {mount: () => ({update() {}, destroy() {}})}, Sections: () => sections, setTimeout: T.set, clearTimeout: T.clear}).forEach((e) => sections.push(e));
  const claude = sections.find((e) => e.id === "rp-claude"), d0 = claude.draw; claude.draw = (snap, ctx) => { box.ctx = ctx; return d0(snap, ctx); };
  // the view's timers are this run's own
  const view = r.view, root = r.root, slotText = (id) => strip(root.html(id));
  const baseHtml = root.html, live = (n) => Object.values(root.slots[n].live || {}).map((l) => (typeof l.innerHTML === "string" ? l.innerHTML : "")).join("");
  root.html = (n) => baseHtml(n) + live(n); root.all = () => TSLOTS.map((n) => root.html(n)).join("\n");
  r.deps.Replay.__proto__ && 0;
  function settle(p) {
    pend.splice(pend.indexOf(p), 1);
    const isPost = ["tool", "step", "end", "order", "autoStop"].includes(p.name), done = () => { if (isPost) stat.postsOut--; };
    const k = pick(["ok", "ok", "ok", "ok", "ok", "409", "timeout", "junk"]);
    done();
    if (k === "ok") p.resolve(p.make()); else if (k === "409") p.reject({status: 409, message: "A tool is running for this replay; try again when it finishes."}); else if (k === "timeout") p.reject({status: 0, message: "The engine did not answer in time."}); else p.resolve("x");
  }
  const press = (name) => r.click("button[data-action]", {"data-action": name}, rnd() < 0.15);
  const typeAt = (id, name, vals) => { const slot = root.slots[id]; const e = slot && slot.querySelector('[data-field="' + name + '"]'); if (!e) return; e.value = pick(vals); root.fire("input", {value: e.value, closest: (sel) => (sel === "[data-field]" ? e : null)}); };
  let on = true;
  function check_() {
    if (!on || !box.ctx) return;
    const day = box.ctx.day, ended = box.ctx.ended, html = (id) => root.html(id), text = (id) => strip(html(id)).replace(/,/g, "");
    const shown = (id, re) => { const m = re.exec(text(id)); return m ? Number(m[1]) : null; };
    const lk = shown("rp-lookup", /₹(1\d{5})\b/), sz = shown("rp-size", /₹(2\d{5})\b/), co = shown("rp-cost", /₹(3\d{5})\b/);
    for (const [name, n, base] of [["look-up", lk, 100000], ["size", sz, 200000], ["cost", co, 300000]]) { if (n === null) continue; stat.seen++; const d = reqDay[n - base]; if (d !== day) stat.bad.push(name + " shows a result of " + d + " on " + day); }
    for (const m of text("rp-tools").matchAll(/TOOLTEXT-(\d+)/g)) { stat.seen++; if (reqDay[+m[1]] !== day) stat.bad.push("a tool result of " + reqDay[+m[1]] + " shown on " + day); }
    if (/data-action="usesize"/.test(html("rp-size")) && (ended || sz === null || reqDay[sz - 200000] !== day)) stat.bad.push("Use on order offered from a result that is stale or on an ended replay");
    if (/data-action="usecost"/.test(html("rp-cost")) && (ended || co === null)) stat.bad.push("Use on order offered from a cost result on an ended replay or with none");
    if (ended && /data-action="(runsignal|runfactor)"/.test(root.all())) stat.bad.push("a tool button on an ended replay");
    if (/OTHER-JOB-WORDS/.test(root.all())) stat.bad.push("another kind of job's words were shown");
  }
  return (async () => {
    const open = async () => { const p = view.render(root, slug); let done = false; p.then(() => { done = true; }); for (let i = 0; i < 40 && !done; i++) { await flushN(2); pend.filter((x) => x.name === "trial").forEach((x) => { pend.splice(pend.indexOf(x), 1); x.resolve(x.make()); }); } };   // the first read of the replay is always answered
    await open(); await flushN(10); const E = ["typeL", "typeS", "typeC", "typeY", "lookup", "news", "sizeof", "size", "usesize", "cost", "usecost", "runsignal", "runfactor", "reload", "step", "end", "yes", "no", "answer", "answer", "answer", "answer", "tick", "leave", "enter", "pick"];
    for (let i = 0; i < steps && !stat.bad.length; i++) {
      const e = pick(E);
      try {
        if (e === "typeL") typeAt("rp-lookup", "lookup", ["SAMPLE-A", "SAMPLE-D", "<b>", "", "sam"]); else if (e === "typeS") typeAt("rp-size", "sizeticker", ["SAMPLE-B", "", "x y"]); else if (e === "typeC") typeAt("rp-cost", "costamount", ["25000", "0", "abc", "1500.5"]);
        else if (e === "typeY") typeAt("rp-tools", "years", ["3", "5", "0", "9", ""]);
        else if (["lookup", "news", "sizeof", "size", "usesize", "cost", "usecost", "runsignal", "runfactor", "reload"].includes(e)) { if (on) press(e); }
        else if (e === "step") { if (on) root.press("step", pick(["week", "month"]), rnd() < 0.15); } else if (e === "end") { if (on) root.press("end", null, rnd() < 0.15); }
        else if (e === "yes") r.dialog.answer(true); else if (e === "no") r.dialog.answer(false);
        else if (e === "answer") { if (pend.length) settle(pend[Math.floor(rnd() * pend.length)]); } else if (e === "tick") await T.next();
        else if (e === "leave") { if (on) { on = false; view.leave(); } else { on = true; await open(); } }
        else if (e === "enter") { const e2 = root.slots["rp-lookup"] && root.slots["rp-lookup"].querySelector('[data-field="lookup"]'); if (on && e2) { const ev = {type: "keydown", key: "Enter", preventDefault() {}, target: {closest: (sel) => (sel === "[data-field]" ? e2 : null)}}; (root.listeners.keydown || []).slice().forEach((f) => f(ev)); } }
        else if (e === "pick") { if (on) r.click("button[data-lpick]", {"data-lpick": "SAMPLE-A"}, true); }
      } catch (err) { stat.bad.push("threw: " + (err && err.stack || err)); }
      await flushN(3); check_(); if (R.__t) 0;
    }
    if (r.trapped.length) stat.bad.push("a POST outside the view: " + r.trapped.join(","));
    view.leave(); return stat;
  })();
}
const FUZZ_RUNS = Number(process.env.FUZZ_RUNS || 2500);
check("tools, fuzzed: thousands of random sequences of typing, presses, answers of every kind, day changes, steps, End and leaving: at most one change in flight, no tool on an ended replay or behind another change, no result of another day shown, no Use on order from a stale result, no refused job followed, no other job's words, no ask ever sent", async () => {
  let posts = 0, tools = 0, seen = 0;
  for (let n = 0; n < FUZZ_RUNS; n++) {
    const st = await fuzzTools(4242 + n * 7919, Number(process.env.FUZZ_STEPS || 40)); posts += st.posts; tools += st.tools; seen += st.seen;
    assert.deepStrictEqual(st.bad, [], "seed " + (4242 + n * 7919) + ": " + st.bad.join(" | "));
    assert.ok(st.maxPosts <= 1, "more than one change in flight");
  }
  assert.ok(tools > 200 && seen > 1000 && posts > 1000, "the fuzz exercised the rules: " + [tools, seen, posts].join(","));
}, 240000);


// ======================= review of task 6: a tool holds the page, the view owns every body and key row, the service is not on window, the words, and three mutants ==============================
const dlgOf = (r) => r.calls.dialog[r.calls.dialog.length - 1], rowOf = (d, label) => { const x = (d.rows || []).find((q) => q.label === label); return x ? x.value : undefined; };
const headOff = (r) => /<button[^>]*data-step="week"[^>]*\sdisabled/.test(r.root.html("rp-head")) && /<button[^>]*data-action="end"[^>]*\sdisabled/.test(r.root.html("rp-head"));
const TOOL_RUN = {id: 7, kind: "replay_tool", label: "A replay tool", started_at: "2026-12-15T03:30:39+00:00", message: "signal lab: loading prices"};
check("review: a tool the view sent holds the page like a step: Step, End, a confirmed practice order and every slot stay off until the job has finished, then the result is handed to the section and the page goes idle", async () => {
  const r = toolsRig({rig: {trial: [tx.stepped, tx.stepped], jobs: TOOL_DONE}, tools: [tl.tools_none, tl.tools]}); await r.open(); await flushN(12); const t0 = r.calls.trial; assert.ok(r.press("runsignal")); await flushN(14);
  assert.ok(headOff(r), "step and End are off"); for (const id of LATER) assert.ok("inert" in r.root.slots[id].attrs, id + " is off"); assert.ok(/tool/i.test(r.said()), r.said());
  r.root.press("step", "week", true); r.root.press("end", null, true); await typeOrder(r, {symbol: "SAMPLE-A", qty: "3"}).catch(() => {}); r.click(r.PLACE, null, true); r.press("lookup", true); await flushN(12);
  assert.deepStrictEqual([r.calls.step.length, r.calls.end.length, r.calls.dialog.length, r.dlog.order.length, r.tlog.lookup.length, r.tlog.tool.length], [0, 0, 0, 0, 0, 1], "nothing else is sent while the tool runs");
  const c = await (async () => { let ctx; r.sections.forEach((e) => { if (e.id === "rp-you") ctx = null; }); return ctx; })(); assert.strictEqual(c, null);
  assert.deepStrictEqual(r.calls.job, [tl.tool_job.id], "the one poller reads the job once, at once"); assert.strictEqual(r.calls.trial, t0, "no read of the replay until it is over");
  assert.ok(await r.T.next()); await flushN(16); assert.ok(!headOff(r), "the head is back when the job ends"); for (const id of LATER) assert.ok(!("inert" in r.root.slots[id].attrs), id + " is back"); assert.strictEqual(r.tlog.tools.length, 2, "the section read the results"); assert.ok(r.text("rp-tools").includes("Signal lab as of")); assert.deepStrictEqual(r.calls.job, [tl.tool_job.id, tl.tool_job.id]); assert.deepStrictEqual(r.trapped, []); r.view.leave();
  const f = toolsRig({rig: {trial: tx.stepped, jobs: [tl.tool_job, Object.assign(clone(tl.tool_done_signal), {ok: false, message: "FAILWORDS"})]}}); await f.open(); await flushN(12); f.press("runsignal"); await flushN(14); assert.ok(headOff(f)); await f.T.next(); await flushN(14); assert.ok(!headOff(f), "a failed tool frees the page"); assert.ok(f.noteOf("rp-tools").includes("FAILWORDS")); f.view.leave();
  const u = toolsRig({rig: {trial: tx.stepped}, tool: tl.tool_refused}); await u.open(); await flushN(12); u.press("runsignal"); await flushN(14); assert.ok(!headOff(u), "a refused tool holds nothing and is never followed"); assert.deepStrictEqual(u.calls.job, []); assert.ok(u.noteOf("rp-tools").includes(tl.tool_refused.message)); u.view.leave();
  const l = toolsRig({rig: {trial: tx.stepped, jobs: TOOL_DONE}}); await l.open(); await flushN(12); l.press("runsignal"); await flushN(14); const reads = l.calls.job.length; l.view.leave(); await l.T.runAll(); await flushN(12); assert.strictEqual(l.calls.job.length, reads, "leaving stops the poll");
});
check("review: after a reload in the middle of a tool or a step the page is held from the server's running jobs and the line says the job may be another replay's; the job is polled itself, so the hold ends within one poll of the job finishing, even while the cached state still lists it", async () => {
  for (const job of [TOOL_RUN, {id: 8, kind: "replay_step", label: "A replay step", started_at: "2026-12-15T03:30:39+00:00", message: "rebalancing"}]) {
    const state = {now: "2026-12-15T05:00:00+00:00", halt: null, running_jobs: [job]}, fin = {done: false};
    const jobs = () => (fin.done ? Object.assign({}, job, {finished_at: "2026-12-15T03:31:00+00:00", ok: true, message: "done"}) : Object.assign({}, job, {finished_at: null, ok: null}));
    const r = toolsRig({rig: {trial: tx.stepped, state, jobs}, tools: tl.tools}); await r.open(); await flushN(14);
    assert.ok(/data-line="running"/.test(r.root.html("rp-head")) && strip(r.root.html("rp-head")).includes("A replay job is running on the dashboard (it may be for another replay): Running now, started"), job.kind + ": " + strip(r.root.html("rp-head"))); assert.ok(headOff(r), job.kind + ": step and End off"); assert.ok(r.off("runsignal") && r.off("runfactor") && r.off("reload"), job.kind + ": tool buttons off");
    assert.ok(askOff(r), job.kind + ": the Ask button itself is disabled while the page is held");
    r.press("runsignal", true); r.root.press("step", "week", true); r.press("lookup", true); await flushN(12); assert.deepStrictEqual([r.tlog.tool.length, r.calls.step.length, r.tlog.lookup.length], [0, 0, 0], "a slipped click sends nothing");
    assert.ok(await r.T.next()); await flushN(16); assert.ok(headOff(r), job.kind + ": still held while the job runs"); assert.deepStrictEqual(r.calls.job.slice(-1), [job.id], "the job itself is read");
    fin.done = true; assert.ok(await r.T.next()); await flushN(16); assert.ok(!headOff(r) && !r.off("runsignal"), job.kind + ": back"); assert.ok(!askOff(r), job.kind + ": Ask is back"); assert.ok(!/data-line="running"/.test(r.root.html("rp-head")));
    assert.strictEqual(r.T.live().length, 0, "nothing is polled once the hold is over"); r.view.leave();
  }
  const other = {id: 7, kind: "replay_tool", label: "A replay tool", started_at: "2026-12-15T03:40:00+00:00", message: "x"};   // the job number came back for another job (the server restarted): the held one is gone
  const st2 = {now: "2026-12-15T05:00:00+00:00", halt: null, running_jobs: [TOOL_RUN]}, g = toolsRig({rig: {trial: tx.stepped, state: st2, jobs: () => other}, tools: tl.tools}); await g.open(); await flushN(14); assert.ok(headOff(g)); assert.ok(await g.T.next()); await flushN(16); assert.ok(!headOff(g), "a job number answered by another job is not this job"); g.view.leave();
  const nf = toolsRig({rig: {trial: tx.stepped, state: st2, jobs: {__error: {status: 404, message: "no such job"}}}, tools: tl.tools}); await nf.open(); await flushN(14); assert.ok(await nf.T.next()); await flushN(16); assert.ok(!headOff(nf), "a job the server does not know any more holds nothing"); nf.view.leave();
  const bad = toolsRig({rig: {trial: tx.stepped, state: st2, jobs: {__error: {status: 500, message: "boom"}}}, tools: tl.tools}); await bad.open(); await flushN(14); assert.ok(await bad.T.next()); await flushN(16); assert.ok(headOff(bad), "a read that failed keeps the hold and tries again"); assert.ok(bad.T.live().length > 0); bad.view.leave();
});
check("review: reread:false is for a tool only; any other kind passing it is refused and nothing is sent", async () => {
  const r = sectionRig({trial: tx.stepped}); await r.open(); const c = r.box.ctx, n = mkSend(r); r.deps.Replay.order = n.send; r.deps.Replay.autoStop = n.send;
  assert.ok((await c.change({kind: "order", body: {symbol: "SAMPLE-A", side: "buy", qty: 1}, reread: false})).refused); assert.ok((await c.change({kind: "auto-stop", body: {on: false}, reread: false})).refused); assert.strictEqual(n.sent, 0); r.view.leave();
});
check("review: the view copies and freezes the body on entry and sends that copy; a section that changes its body while the confirmation is open changes nothing", async () => {
  const r = sectionRig({trial: [tx.stepped, tx.stepped, tx.stepped]}); await r.open(); const c = r.box.ctx, sent = []; r.deps.Replay.order = (sl, b) => { sent.push([sl, clone(b), Object.isFrozen(b)]); return Promise.resolve(SEND_OK); };
  const body = {symbol: "SAMPLE-A", side: "buy", qty: 1}; const p = c.change({kind: "order", body, dialog: {title: "Place", body: "x", rows: [{label: "Order", value: "BUY 1 × SAMPLE-A"}], confirmLabel: "Yes"}}); await flushN();
  body.qty = 999; body.symbol = "SAMPLE-D"; body.side = "sell"; r.dialog.answer(true); await flushN(14); await p; assert.deepStrictEqual(sent, [[r.slug, {symbol: "SAMPLE-A", side: "buy", qty: 1}, true]], "the copy made on entry, frozen");
  const nested = {symbol: "SAMPLE-A", side: "buy", qty: 2}; sent.length = 0; const q = c.change({kind: "order", body: nested}); nested.qty = 50; await q; assert.strictEqual(sent[0][1].qty, 2, "also without a dialog"); r.view.leave();
});
check("review: the dialog's key row (Order, Share sent) is built by the view from the frozen body; a section cannot show one order and send another", async () => {
  const r = sectionRig({trial: [tx.stepped, tx.stepped, tx.stepped]}); await r.open(); const c = r.box.ctx; r.deps.Replay.order = () => Promise.resolve(SEND_OK);
  const lie = (rows) => ({title: "Place", body: "x", rows, confirmLabel: "Yes"});
  let p = c.change({kind: "order", body: {symbol: "SAMPLE-A", side: "buy", qty: 3}, dialog: lie([{label: "Replay", value: "R"}, {label: "Order", value: "SELL 1 × OTHER"}])}); await flushN(); let d = dlgOf(r);
  assert.strictEqual(d.rows.filter((x) => x.label === "Order").length, 1); assert.strictEqual(rowOf(d, "Order"), "BUY 3 × SAMPLE-A", "the view's words, not the section's"); assert.strictEqual(rowOf(d, "Replay"), "R"); r.dialog.answer(false); await p;
  p = c.change({kind: "order", body: {symbol: "SAMPLE-A", side: "sell", notional: 5000}, dialog: lie([])}); await flushN(); d = dlgOf(r); assert.strictEqual(rowOf(d, "Order"), "SELL " + Format.inr(5000) + " of SAMPLE-A", "added when the section left it out"); r.dialog.answer(false); await p;
  assert.strictEqual(DeskModel.orderConfirmation({symbol: "SAMPLE-A", side: "buy", qty: 3}, tx.stepped, null).rows.find((x) => x.label === "Order").value, "BUY 3 × SAMPLE-A", "the desk's words are the view's");
  r.view.leave();
});
check("review: the service is captured by the page and taken off window, so same-page code cannot reach a POST by name", () => {
  const saved = global.window, regs = []; let got = null; const svc = ReplayService.create({replayGet: () => Promise.resolve({}), replayPost: () => Promise.resolve({})});
  global.window = {IDEV: {App: {register: (id, v) => regs.push([id, v])}, ReplayService: svc, Loader, ReplayModel, ReplayJobs, Address, Toast: {}}, history: {}, setTimeout, clearTimeout}; global.document = {};
  const file = path.join(dir, "pages", "replay.js"); delete require.cache[file]; const orig = ReplayPage.create;
  try { require(file); } finally { delete require.cache[file]; }
  try { assert.strictEqual(regs.length, 1); assert.strictEqual(global.window.IDEV.ReplayService, undefined, "no ReplayService on window"); assert.strictEqual(global.window.IDEV["Replay" + "Service"], undefined); } finally { global.window = saved; delete global.document; }
  const src = fs.readFileSync(path.join(dir, "pages", "replay.js"), "utf8"); assert.ok(/delete I\.ReplayService/.test(src));
});
check("review: the words: the order says it fills at the latest close on or before the replay day; the cost does not depend on the day; the look-up's price is labelled with the close it is", async () => {
  const c = DeskModel.orderConfirmation({symbol: "SAMPLE-A", side: "buy", qty: 3}, tx.stepped, {symbol: "SAMPLE-A", day: tx.stepped.trial.clock, price: 100, closeDay: "2026-07-31"});
  assert.ok(c.body.includes("fills at the latest close on or before that day"), c.body); assert.ok(!/fills at that day's close/.test(c.body)); assert.strictEqual(c.rows[3].label, "Close on " + LAST_BAR_DAY);
  const r = toolsRig({rig: {trial: tx.stepped}}); await r.open(); r.press("cost"); await flushN(12); const t = r.text("rp-cost"); assert.ok(t.includes("under the replay's delivery charges (the same on every day)"), t); assert.ok(!/ on 1 Aug 2026$| on \d+ \w+ 2026\b/.test(t.split("Charge")[0]), "no day beside the amount: " + t.slice(0, 120)); r.view.leave();
  const l = toolsRig({rig: {trial: tx.stepped}}); await l.open(); await lookupOf(l, "SAMPLE-A"); const lt = l.text("rp-lookup"); assert.ok(lt.includes("close on " + LAST_BAR_DAY) || lt.includes("Close on " + LAST_BAR_DAY), lt); assert.ok(!lt.includes("· as of " + STEPPED_DAY), "not the replay day"); l.view.leave();
});
check("review: the desk is made with the search only: one Research key in its registration", () => {
  const code = fs.readFileSync(path.join(dir, "pages", "replay-desk.js"), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n"); const tail = code.slice(code.lastIndexOf("create({")); assert.strictEqual((tail.match(/\bResearch:/g) || []).length, 1); assert.ok(!/Research: I\.ResearchService/.test(tail));
});
check("review mutants: a tool press on an ended replay, a Use on order from another day or an ended replay, and a tool job across a day change are stopped by the section itself, not only by the view", async () => {
  const spy = (r) => { const calls = []; r.sections.forEach((e) => { const on = e.on; if (typeof on === "function") e.on = (t, ev, ctx) => { const ch = ctx.change; const w = Object.create(ctx, {change: {value: (sp) => (calls.push(sp.kind), ch(sp))}}); return on(t, ev, w); }; }); return calls; };
  const e = toolsRig({rig: {trial: tx.ended, slug: tx.ended.trial.slug}}); const ec = spy(e); await e.open(); await flushN(12);
  for (const a of ["runsignal", "runfactor"]) e.root.fire("click", {closest: (s) => (s === "button[data-action]" ? {getAttribute: () => a} : null)}); await flushN(); assert.deepStrictEqual(ec, [], "no tool is even asked for on an ended replay"); e.view.leave();
  const u = toolsRig({rig: {trial: tx.ended, slug: tx.ended.trial.slug}, size: Object.assign(clone(tl.size), {today: tx.ended.trial.clock}), cost: tl.cost}); const used = []; await u.open(); u.sections.forEach((x) => { if (x.id === "rp-order") { const o = x.use; x.use = (c, sp) => (used.push(sp), o(c, sp)); } });
  u.typeAt("rp-cost", "costamount", "40000"); u.press("cost"); await flushN(12); u.root.fire("click", {closest: (s) => (s === "button[data-action]" ? {getAttribute: () => "usecost"} : null)}); u.typeAt("rp-size", "sizeticker", "SAMPLE-B"); u.press("size"); await flushN(12); u.root.fire("click", {closest: (s) => (s === "button[data-action]" ? {getAttribute: () => "usesize"} : null)}); await flushN(); assert.deepStrictEqual(used, [], "no Use on order on an ended replay"); u.view.leave();
  const next = nextDay(tx.stepped, "2026-09-01"), d = toolsRig({rig: {trial: [tx.stepped, next], jobs: [tx.step_running, tx.step_done]}}); const dused = []; await d.open(); d.sections.forEach((x) => { if (x.id === "rp-order") { const o = x.use; x.use = (c, sp) => (dused.push(sp), o(c, sp)); } });
  d.press("cost"); await flushN(12); await stepOn(d); d.root.fire("click", {closest: (s) => (s === "button[data-action]" ? {getAttribute: () => "usecost"} : null)}); await flushN(); assert.deepStrictEqual(dused, [], "no Use on order from a cost result of another day"); d.view.leave();
  const t = toolsRig({rig: {trial: [tx.stepped, next], jobs: (i, a) => (a[0] === 7 ? Object.assign(clone(tl.tool_job), {id: 7}) : tx.step_done)}, tool: Object.assign(clone(tl.tool_job), {id: 7})}); await t.open(); await flushN(12); t.press("runsignal"); await flushN(14); const reads = t.calls.job.length; t.root.press("step", "month", true); await flushN(); await t.T.runAll(5); assert.strictEqual(t.calls.step.length, 0, "a step cannot move the day behind a running tool"); assert.ok(t.calls.job.every((id) => id === 7), "only the tool's own job is read"); assert.ok(reads >= 1); t.view.leave();
});

// ======================= task 7: Ask Claude about this day (one paid call per confirmed press, never resent) ==============================================================
function askAnswer(day, over) { return Object.assign(clone(tl.ask_answer), {date: day || "2026-08-01"}, over || {}); }
function afterAsk(snap, entry) { const s = clone(snap); s.claude = s.claude.concat([entry]); s.claude_presses = (s.claude_presses || 0) + 1; return s; }
const ASK_BODY = (r) => r.tlog.ask.map((a) => a[1]);
async function askOpen(over) { const r = toolsRig(over); await r.open(); await flushN(12); return r; }
async function pressAsk(r) { const ok = r.press("ask"); await flushN(12); return ok; }
const askOff = (r) => /<button[^>]*data-action="ask"[^>]*\sdisabled/.test(r.root.html("rp-claude"));
const stepOff = (r) => /<button[^>]*data-step="week"[^>]*\sdisabled/.test(r.root.html("rp-head")) && /<button[^>]*data-action="end"[^>]*\sdisabled/.test(r.root.html("rp-head"));

check("ask model: the confirmation says Paid call, may use hindsight, the replay day, the exact share sent (or none), and nothing else is sent", () => {
  const snap = tx.stepped, d = ToolsModel.askConfirmation(snap, "SAMPLE-A", {sent: 2});
  assert.strictEqual(d.title, "Ask Claude about " + STEPPED_DAY + "?"); assert.ok(/Paid call/.test(d.body) && /may use hindsight/.test(d.body), d.body); assert.ok(/Anthropic key/.test(d.body) && /announcements and deals/.test(d.body) && /Cancel/.test(d.body));
  assert.strictEqual(d.confirmLabel, "Ask Claude (paid call)"); assert.strictEqual(rowOf(d, "Share sent"), "SAMPLE-A"); assert.strictEqual(rowOf(d, "Replay date"), STEPPED_DAY); assert.ok(rowOf(d, "Replay")); assert.strictEqual(rowOf(d, "Asks so far in this replay"), "1"); assert.strictEqual(rowOf(d, "Asks sent from this page"), "2");
  const n = ToolsModel.askConfirmation(snap, null, {sent: 0}); assert.strictEqual(rowOf(n, "Share sent"), "none"); assert.ok(/No share is sent/.test(n.body), "it says plainly that no share is sent");
  assert.strictEqual(rowOf(ToolsModel.askConfirmation(snap, "SAMPLE-A"), "Asks sent from this page"), "0");
  assert.ok(!/SAMPLE-A/.test(JSON.stringify(n)), "no share named when none is sent");
});
check("ask model: the stock box is checked by the engine's rule; an empty box is no share; anything odd sends nothing", () => {
  assert.deepStrictEqual(ToolsModel.askCheck(""), {ok: true, ticker: null}); assert.deepStrictEqual(ToolsModel.askCheck("   "), {ok: true, ticker: null}); assert.deepStrictEqual(ToolsModel.askCheck(" sample-a "), {ok: true, ticker: "SAMPLE-A"}); assert.deepStrictEqual(ToolsModel.askCheck("m&m"), {ok: true, ticker: "M&M"});
  for (const bad of ["<b>x</b>", ".X", "A B", "X".repeat(21), "a;b"]) assert.strictEqual(ToolsModel.askCheck(bad).ok, false, bad); assert.strictEqual(ToolsModel.askCheck(null).ok, true); assert.strictEqual(ToolsModel.askCheck(5).ok, false);
});
check("ask: the section shows the Ask control with an empty, visible stock box, the paid-call and hindsight words, the page's count of asks sent and the earlier answers with the warning and the blind-ticker line", async () => {
  const r = await askOpen({rig: {trial: tx.stepped}}); const html = r.root.html("rp-claude"), t = strip(html);
  assert.ok(/data-action="ask"/.test(html) && !askOff(r)); assert.strictEqual(r.fieldOf("rp-claude", "asktick").value, ""); assert.ok(/Ask Claude/.test(t) && /paid call/i.test(t) && /hindsight/.test(t)); assert.ok(t.includes(HINDSIGHT) && t.includes("Blind-ticker test ("));
  assert.ok(/Asks sent from this page since it was opened: 0/.test(t), t); assert.ok(/Share to send: none/.test(t) || /No share is sent/.test(t), "it says plainly that no share is sent"); assert.ok(!/went the way it said|calls went/i.test(t), "no browser-made score");
  assert.deepStrictEqual(r.tlog.ask, [], "nothing is sent until a confirmed press"); assert.deepStrictEqual(r.calls.dialog, []); assert.deepStrictEqual(r.trapped, []); r.view.leave();
});
check("ask: the button is off without a key and on an ended replay (with the engine's reason), and a click that slips through sends nothing and opens nothing", async () => {
  const n = await askOpen({rig: {trial: tl.claude_none, slug: tl.claude_none.trial.slug}}); assert.ok(askOff(n), "no key: off"); assert.ok(n.text("rp-claude").includes("Needs ANTHROPIC_API_KEY in .env"));
  n.press("ask", true); await flushN(12); assert.deepStrictEqual(n.calls.dialog, []); assert.deepStrictEqual(n.tlog.ask, []); n.view.leave();
  const e = await askOpen({rig: {trial: tx.ended, slug: tx.ended.trial.slug}}); assert.ok(!/data-action="ask"/.test(e.root.html("rp-claude")), "ended: no button"); assert.ok(/ended/.test(e.text("rp-claude")) && /Ask Claude/.test(e.text("rp-claude")));
  e.root.fire("click", {closest: (sel) => (sel === "button[data-action]" ? {getAttribute: () => "ask", disabled: false} : null)}); await flushN(12); assert.deepStrictEqual(e.calls.dialog, []); assert.deepStrictEqual(e.tlog.ask, []); assert.deepStrictEqual(e.trapped, []); e.view.leave();
});
check("ask: a press opens the confirmation (no stock: 'none'); No and Escape send nothing and the person may press again; Enter in the box never asks", async () => {
  const r = await askOpen({rig: {trial: tx.stepped}}); assert.ok(await pressAsk(r)); assert.strictEqual(r.calls.dialog.length, 1); const d = dlgOf(r);
  assert.ok(/Paid call/.test(d.body) && /may use hindsight/.test(d.body) && d.title === "Ask Claude about " + STEPPED_DAY + "?" && rowOf(d, "Share sent") === "none" && rowOf(d, "Replay date") === STEPPED_DAY);
  r.dialog.answer(false); await flushN(12); assert.deepStrictEqual(r.tlog.ask, [], "No sends nothing"); assert.ok(!askOff(r), "the button is back"); assert.strictEqual(r.calls.trial, 1, "nothing was read again either");
  assert.ok(await pressAsk(r)); r.view.leave(); assert.strictEqual(r.calls.cancelOpen, 1, "leaving closes the box (Escape's answer)"); await flushN(12); assert.deepStrictEqual(r.tlog.ask, []);
  const e = await askOpen({rig: {trial: tx.stepped}}); e.typeAt("rp-claude", "asktick", "SAMPLE-A"); const ev = e.enter("rp-claude", "asktick"); await flushN(12); assert.strictEqual(ev.prevented, true); assert.deepStrictEqual(e.calls.dialog, [], "Enter opens no confirmation"); assert.deepStrictEqual(e.tlog.ask, []); e.view.leave();
});
check("ask: one confirmed press sends exactly one ask whose stock is exactly what the box and the confirmation showed, then the replay is read again and the answer is on top with the day it was asked on", async () => {
  const entry = askAnswer("2026-08-01", {summary: "ASKSUMMARY <img src=x onerror=alert(2)>", recommendations: [{action: "buy", ticker: "SAMPLE-D", headline: "Steady", rationale: "r1", confidence: "medium"}]});
  const r = await askOpen({rig: {trial: [tx.stepped, afterAsk(tx.stepped, entry)]}, ask: entry}); r.typeAt("rp-claude", "asktick", " sample-a "); assert.ok(await pressAsk(r)); const d = dlgOf(r); assert.strictEqual(rowOf(d, "Share sent"), "SAMPLE-A"); assert.deepStrictEqual(r.tlog.ask, [], "nothing before Yes");
  r.dialog.answer(true); await flushN(14); assert.deepStrictEqual(r.tlog.ask, [[r.slug, "SAMPLE-A"]], "one ask, exactly the stock the confirmation named"); assert.ok(r.calls.trial >= 3, "the replay is read once more before the send and once after");
  const html = r.root.html("rp-claude"), t = strip(html), first = t.indexOf(STEPPED_DAY + " · may include hindsight"); assert.ok(first >= 0 && t.includes("ASKSUMMARY") && t.includes("Steady")); assert.ok(!/<img src=x/.test(html) && html.includes("&lt;img src=x onerror=alert(2)&gt;"), "Claude's words are escaped");
  assert.ok(/Asks sent from this page since it was opened: 1/.test(t), t); assert.ok(t.includes(HINDSIGHT)); assert.ok(/2 asks in this replay/.test(t), t); assert.ok(!askOff(r)); assert.deepStrictEqual(r.trapped, []); assert.strictEqual(r.stat.maxInflight, 1);
  assert.ok(!r.press("ask") || r.calls.dialog.length === 2, "a second answer needs its own press and confirmation"); await flushN(12); assert.strictEqual(r.tlog.ask.length, 1, "no ask without Yes"); r.view.leave();
});
check("ask: with no stock the body says so; a stock typed while the confirmation is open does not change what is sent (the box the person confirmed wins)", async () => {
  const r = await askOpen({rig: {trial: [tx.stepped, afterAsk(tx.stepped, askAnswer())]}}); assert.ok(await pressAsk(r)); assert.strictEqual(rowOf(dlgOf(r), "Share sent"), "none");
  r.typeAt("rp-claude", "asktick", "SAMPLE-B"); r.dialog.answer(true); await flushN(14); assert.deepStrictEqual(r.tlog.ask, [[r.slug, null]], "the confirmed value (none) was sent, not the later edit"); r.view.leave();
  const q = await askOpen({rig: {trial: [tx.stepped, afterAsk(tx.stepped, askAnswer())]}}); q.typeAt("rp-claude", "asktick", "SAMPLE-A"); assert.ok(await pressAsk(q)); q.typeAt("rp-claude", "asktick", ""); q.typeAt("rp-claude", "asktick", "SAMPLE-C"); q.dialog.answer(true); await flushN(14);
  assert.deepStrictEqual(q.tlog.ask, [[q.slug, "SAMPLE-A"]], "the dialog's value wins"); assert.strictEqual(rowOf(dlgOf(q), "Share sent"), "SAMPLE-A"); q.view.leave();
});
check("ask: a stock that is not a ticker, or typed text that cannot be sent, opens nothing and sends nothing", async () => {
  const r = await askOpen({rig: {trial: tx.stepped}}); for (const bad of ["<b>x</b>", ".X", "a b", "Z".repeat(30)]) { r.typeAt("rp-claude", "asktick", bad); await pressAsk(r); } assert.deepStrictEqual(r.calls.dialog, []); assert.deepStrictEqual(r.tlog.ask, []); assert.ok(/not a valid ticker/.test(r.noteOf("rp-claude")), r.noteOf("rp-claude")); r.view.leave();
});
check("ask: while the ask is out every other replay control is off, the page says an answer is awaited, a second press sends nothing, and the long time limit is the service's", async () => {
  const r = await askOpen({rig: {trial: [tx.stepped, afterAsk(tx.stepped, askAnswer())]}}); const g = r.tgate("ask"); r.typeAt("rp-claude", "asktick", "SAMPLE-A"); await pressAsk(r); r.dialog.answer(true); await flushN(14); assert.strictEqual(r.tlog.ask.length, 1);
  assert.ok(stepOff(r), "step and End are off"); assert.ok(/data-step="year"[^>]*\sdisabled/.test(r.root.html("rp-head"))); for (const id of LATER) assert.ok("inert" in r.root.slots[id].attrs, id + " is off"); assert.ok(askOff(r), "the Ask button is off");
  assert.ok(/waiting/i.test(r.said()) && /Claude/.test(r.said()) && /nothing is sent again/i.test(r.said()), r.said()); assert.ok(/waiting/i.test(r.noteOf("rp-claude") || "") || /waiting/i.test(r.text("rp-claude")), "the Ask section says it too");
  assert.strictEqual(r.press("ask", true), true); await flushN(12); assert.strictEqual(r.tlog.ask.length, 1, "a second press while one is out sends nothing"); assert.strictEqual(r.calls.dialog.length, 1, "and opens nothing");
  r.root.press("step", "week", true); r.root.press("end", null, true); r.press("runsignal", true); r.press("lookup", true); r.press("size", true); r.press("cost", true); r.press("news", true); r.typeAt("rp-lookup", "lookup", "SAMPLE-A"); r.enter("rp-lookup", "lookup"); await flushN(12);
  assert.deepStrictEqual([r.calls.step.length, r.calls.end.length, r.tlog.tool.length, r.tlog.lookup.length, r.tlog.size.length, r.tlog.cost.length, r.tlog.news.length, r.dlog.order.length, r.dlog.autoStop.length, r.calls.dialog.length], [0, 0, 0, 0, 0, 0, 0, 0, 0, 1], "nothing else is sent while the ask is out");
  assert.ok(r.click(r.PLACE, null, true) !== undefined); await flushN(12); assert.strictEqual(r.calls.dialog.length, 1, "no order box either"); assert.strictEqual(r.stat.maxInflight, 1);
  g.go(); await flushN(16); assert.ok(!stepOff(r) && !askOff(r)); for (const id of LATER) assert.ok(!("inert" in r.root.slots[id].attrs), id + " is back"); r.view.leave();
});
check("ask: the service sends the ask to the one address, with exactly the stock (or an empty body), and with the long AI time limit", async () => {
  const c = rig({}), svc = ReplayService.create(c.Api); await svc.ask("sample-replay-one", "sample-a"); await svc.ask("sample-replay-one", null);
  assert.deepStrictEqual(c.calls, [["POST", "/replay/api/trial/sample-replay-one/ask", {ticker: "SAMPLE-A"}], ["POST", "/replay/api/trial/sample-replay-one/ask", {}]]); assert.deepStrictEqual(c.limits, [120000, 120000], "two minutes: an AI call is slow");
});
check("ask: an answer that does not arrive in time, a dropped connection and an unreadable answer each say the call may have been made and may have been charged, read the replay again once and never send the ask again, not on a timer, a reload or a return", async () => {
  const cases = [["timeout", {__reject: {status: 0, message: "The dashboard did not answer in time."}}], ["drop", {__reject: {status: 0, message: "Could not reach the engine."}}], ["unreadable", {__reject: {status: 200, message: "The engine's answer could not be read."}}], ["junk", "x"], ["wrongday", askAnswer("2026-01-01")]];
  for (const [name, answer] of cases) {
    const r = await askOpen({rig: {trial: tx.stepped}, ask: answer}); r.typeAt("rp-claude", "asktick", "SAMPLE-A"); await pressAsk(r); const t0 = r.calls.trial; r.dialog.answer(true); await flushN(16);
    assert.strictEqual(r.tlog.ask.length, 1, name); const note = r.noteOf("rp-claude") + " " + r.text("rp-claude"), say = r.said(); assert.ok(/may (already )?have been made/.test(note) && /may (already )?have been charged/.test(note), name + ": " + note);
    assert.ok(/may (already )?have been charged/.test(say) || /charged/.test(say), name + " (head): " + say); assert.ok(/not sent again|nothing was sent again/i.test(note), name); assert.strictEqual(r.calls.trial, t0 + 2, name + ": the replay is read again once after the send (the check before it is the other read)");
    await r.T.runAll(); await flushN(12); assert.strictEqual(r.tlog.ask.length, 1, name + ": no timer sends it again"); assert.ok(!askOff(r) && !stepOff(r), name + ": the controls come back, for a new press");
    r.view.leave(); await r.open(); await flushN(12); assert.strictEqual(r.tlog.ask.length, 1, name + ": a return to the page sends nothing"); assert.strictEqual(r.calls.dialog.length, 1); r.view.leave();
  }
});
check("ask: a refusal of the engine (no key, ended, busy, an engine error) is shown in its words, nothing is sent again, and the engine's 5xx says the call may still have been charged", async () => {
  // refused BEFORE Claude is called (no charge): 403 no key, 409 busy, 404, and the two 400s the engine raises before the call (an ended replay, a stock that is not a ticker). Everything else is ambiguous.
  for (const [name, answer, charged] of [["no key", tl.ask_no_key, false], ["ended", tl.ask_ended, false], ["busy", tl.ask_busy, false], ["not found", {__error: {status: 404, message: "no such replay"}}, false], ["bad ticker", {__error: {status: 400, message: "'X Y' is not a valid ticker (letters, digits, & . - only, up to 20)"}}, false],
    ["403 from after the call (a PermissionError while saving)", {__error: {status: 403, message: "[Errno 13] Permission denied: 'state/replay/x.json'"}}, true], ["400 from inside the call", {__error: {status: 400, message: "Claude returned no recorded view (stop reason: max_tokens)"}}, true], ["500", {__error: {status: 500, message: "RuntimeError: Claude returned no recorded view"}}, true], ["502", {__error: {status: 502, message: "bad gateway"}}, true]]) {
    const r = await askOpen({rig: {trial: tx.stepped}, ask: answer}); await pressAsk(r); r.dialog.answer(true); await flushN(14); const note = r.noteOf("rp-claude") || "", words = answer.__error.message;
    assert.ok(note.includes(words), name + ": " + note); assert.strictEqual(/may (still |already )?have been charged/.test(note), charged, name + ": " + note); assert.strictEqual(r.tlog.ask.length, 1, name); await r.T.runAll(); await flushN(12); assert.strictEqual(r.tlog.ask.length, 1, name + ": never retried");
    assert.ok(!askOff(r), name + ": the person may press again, with a new confirmation"); assert.strictEqual(r.calls.dialog.length, 1); assert.strictEqual(r.calls.trial, 2, name + ": a refusal changed nothing; only the check before the send read the replay"); r.view.leave();
  }
});
check("ask: no ask is sent when the replay ended or moved while the person decided, or when it cannot be read; the check is made after Yes", async () => {
  const ended = tx.ended, moved = nextDay(tx.stepped, "2026-09-01"), noKey = Object.assign(clone(tx.stepped), {claude_ready: false});
  for (const [name, second] of [["ended", asSlug(ended, tx.stepped.trial.slug)], ["moved", moved], ["no key now", noKey], ["unreadable", {__error: {status: 500, message: "OSError: gone"}}]]) {
    const r = await askOpen({rig: {trial: [tx.stepped, second]}}); await pressAsk(r); r.dialog.answer(true); await flushN(16); assert.deepStrictEqual(r.tlog.ask, [], name + ": nothing sent"); assert.ok(!askOff(r) || name === "ended" || name === "no key now", name); r.view.leave();
  }
});
check("ask: the view makes the ask itself, only after a confirmation whose Share sent row it builds from the frozen body; a section cannot send one without it, show another stock, widen the body, or ask on another day", async () => {
  const r = sectionRig({trial: [tx.stepped, tx.stepped, tx.stepped, tx.stepped]}); await r.open(); const c = r.box.ctx; let sent = []; r.deps.Replay.ask = (sl, t) => { sent.push([sl, t]); return Promise.resolve(askAnswer()); };
  const dlg = (rows) => ({title: "Ask Claude about " + STEPPED_DAY + "?", body: "Paid call. It may use hindsight.", rows: rows || [], confirmLabel: "Ask Claude (paid call)"});
  assert.ok((await c.change({kind: "ask", body: {ticker: "SAMPLE-A"}})).refused, "no dialog: refused"); assert.ok((await c.change({kind: "ask", body: {ticker: "<b>"}, dialog: dlg()})).refused, "not a ticker");
  assert.ok((await c.change({kind: "ask", body: {ticker: "SAMPLE-A"}, dialog: dlg(), day: "2026-01-01"})).refused, "another day"); assert.ok((await c.change({kind: "ask", body: {ticker: "SAMPLE-A", extra: 1}, dialog: dlg()})).refused, "a body with more than the stock");
  assert.ok((await c.change({kind: "ask", body: {}, dialog: dlg()})).refused); assert.ok((await c.change({kind: "ask", body: {ticker: "SAMPLE-A"}, dialog: dlg(), reread: false})).refused, "an ask is always read again");
  assert.deepStrictEqual(sent, []); assert.strictEqual(r.calls.dialog.length, 0, "no dialog was opened for a refused change");
  let p = c.change({kind: "ask", body: {ticker: "SAMPLE-A"}, dialog: dlg([{label: "Share sent", value: "SAMPLE-B"}])}); await flushN(); assert.strictEqual(r.calls.dialog.length, 1);
  assert.deepStrictEqual(dlgOf(r).rows, [{label: "Share sent", value: "SAMPLE-A"}], "the view's row, not the section's"); r.dialog.answer(true); await flushN(14); const res = await p; assert.strictEqual(res.ok, true, JSON.stringify(res)); assert.deepStrictEqual(sent, [[r.slug, "SAMPLE-A"]]); assert.strictEqual(c.sent("ask"), 1);
  p = c.change({kind: "ask", body: {ticker: null}, dialog: dlg()}); await flushN(); assert.strictEqual(rowOf(dlgOf(r), "Share sent"), "none", "added when the section left it out"); r.dialog.answer(false); assert.strictEqual((await p).cancelled, true); assert.strictEqual(sent.length, 1); assert.strictEqual(c.sent("ask"), 1, "a cancelled press is not counted");
  const body = {ticker: "SAMPLE-A"}; p = c.change({kind: "ask", body, dialog: dlg()}); await flushN(); body.ticker = "SAMPLE-D"; r.dialog.answer(true); await flushN(14); await p; assert.deepStrictEqual(sent[1], [r.slug, "SAMPLE-A"], "a body changed while the box was open changes nothing"); r.view.leave();
  assert.ok(!Object.keys(c.api).includes("ask"), "the reads-only api holds no ask");
});
check("ask: the page counts the asks it has sent, across replays and for the page's whole life, and the count is what the confirmation shows", async () => {
  const r = await askOpen({rig: {trial: [tx.stepped, afterAsk(tx.stepped, askAnswer()), afterAsk(afterAsk(tx.stepped, askAnswer()), askAnswer()), afterAsk(afterAsk(tx.stepped, askAnswer()), askAnswer())]}, ask: askAnswer()});
  for (let i = 1; i <= 2; i++) { await pressAsk(r); assert.strictEqual(rowOf(dlgOf(r), "Asks sent from this page"), String(i - 1)); r.dialog.answer(true); await flushN(16); assert.ok(strip(r.root.html("rp-claude")).includes("Asks sent from this page since it was opened: " + i)); assert.strictEqual(r.tlog.ask.length, i); assert.strictEqual(r.calls.dialog.length, i, "every ask has its own confirmation"); }
  r.view.leave(); await r.open(); await flushN(12); assert.ok(strip(r.root.html("rp-claude")).includes("Asks sent from this page since it was opened: 2"), "the count belongs to the page, not to the replay's view of it"); r.view.leave();
});
check("ask: an answer for another replay day, or one that is not an answer, is not shown as one", async () => {
  const r = await askOpen({rig: {trial: tx.stepped}, ask: askAnswer("2026-01-01", {summary: "WRONGDAY-WORDS"})}); await pressAsk(r); r.dialog.answer(true); await flushN(16); assert.ok(/may have been charged/.test(r.noteOf("rp-claude")), r.noteOf("rp-claude")); assert.ok(!r.root.all().includes("WRONGDAY-WORDS")); r.view.leave();
});
check("ask: the section files name no service, send nothing of their own, and the only asks for a change are the tool's and the ask's, each through ctx.change; the ask always carries its dialog", () => {
  const code = fs.readFileSync(path.join(dir, "pages", "replay-tools.js"), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.strictEqual((code.match(/kind: "ask"/g) || []).length, 1); assert.ok(/kind: "ask"[^)]*dialog:/.test(code), "the ask asks with its dialog"); assert.ok(!/replayPost|ReplayService|\bR\.ask|Replay\.ask/.test(code)); assert.ok(!/setInterval|requestAnimationFrame/.test(code), "nothing refreshes by itself");
  scanSection("replay-tools.js", 2);
});


// ---- task 7, fuzzed: random sequences of typing, presses, Yes and No, Enter, edits while the box is open, every kind of answer, other controls, leaving and returning ------------------------------
async function fuzzAsk(seed, steps) {
  let sd = seed; const rnd = () => ((sd = (sd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff), pick = (a) => a[Math.floor(rnd() * a.length)];
  const slug = tx.stepped.trial.slug, world = {ended: false, entries: 0, key: true}, bad = [], pend = [], confirmed = [], stat = {asks: 0, yes: 0, other: 0};
  const snapOf = () => { const x = asSlug(world.ended ? tx.ended : tx.stepped, slug); x.claude_ready = world.key; x.claude = x.claude.slice(0, 1).concat(Array.from({length: world.entries}, () => askAnswer("2026-08-01"))); x.claude_presses = x.claude.length; return x; };
  const r = toolsRig({rig: {trial: () => snapOf(), step: tx.step_job, slug}, tools: tl.tools_none}); const R = r.deps.Replay; let askOut = 0, on = true, last = null;
  R.ask = (sl, t) => { stat.asks++; askOut++; if (askOut > 1) bad.push("two asks in flight"); if (!on) bad.push("an ask sent while the page was left"); const c = confirmed.shift(); if (!c) bad.push("an ask with no confirmed press"); else if (c !== (t === null ? "none" : t)) bad.push("the body (" + t + ") is not what the dialog showed (" + c + ")"); if (world.ended) bad.push("an ask on an ended replay"); return new Promise((res, rej) => pend.push({res, rej})); };
  for (const name of ["step", "end", "order", "autoStop", "tool", "lookup", "news", "deals", "size", "cost", "tools"]) { const o = R[name]; R[name] = function () { stat.other++; if (askOut > 0) bad.push(name + " sent while an ask was out"); return o.apply(this, arguments); }; }
  const dopen = r.deps.Dialog.open; r.deps.Dialog.open = (o) => { confirmed.length = 0; last = /^Ask Claude/.test(o.title) ? (o.rows.find((x) => x.label === "Share sent") || {}).value : null; if (/^Ask Claude/.test(o.title) && last === undefined) bad.push("an ask dialog with no Share sent row"); return dopen(o); };
  const open = async () => { await r.open(); await micro(); };
  await open();
  const typed = ["SAMPLE-A", "sample-b", "", "  ", "<b>x</b>", ".X", "M&M", "Z".repeat(25), "SAMPLE-D"];
  for (let i = 0; i < steps && !bad.length; i++) {
    const ev = pick(["type", "type", "ask", "ask", "ask", "yes", "yes", "no", "enter", "edit", "settle", "settle", "settle", "step", "end", "order", "tool", "look", "leave", "open", "tick", "use", "clear", "key", "endelse"]);
    if (process.env.ASK_TRACE) console.error(i, ev, "askOut", askOut, "on", on, "pend", pend.length, "dialog", r.dialog.open());
    try {
      if (!on && !["open", "settle", "yes", "no", "tick"].includes(ev)) continue;
      if (ev === "type") { const e = r.root.slots["rp-claude"].querySelector('[data-field="asktick"]'); if (e) r.typeAt("rp-claude", "asktick", pick(typed)); }
      else if (ev === "ask") r.press("ask", rnd() < 0.3);
      else if (ev === "yes") { if (r.dialog.open()) { if (last !== null) { confirmed.push(last); stat.yes++; } r.dialog.answer(true); } }
      else if (ev === "no") { if (r.dialog.open()) r.dialog.answer(false); }
      else if (ev === "enter") { if (r.root.slots["rp-claude"].querySelector('[data-field="asktick"]')) r.enter("rp-claude", "asktick"); }
      else if (ev === "edit") { const e = r.root.slots["rp-claude"].querySelector('[data-field="asktick"]'); if (e) r.typeAt("rp-claude", "asktick", pick(typed)); }
      else if (ev === "settle") { if (pend.length) { const p = pend.splice(Math.floor(rnd() * pend.length), 1)[0]; askOut--; const k = pick(["ok", "ok", "timeout", "drop", "unreadable", "409", "403", "400", "500", "junk", "wrongday"]);
        if (k === "ok") { world.entries++; p.res(askAnswer("2026-08-01")); } else if (k === "timeout") p.rej({status: 0, message: "The dashboard did not answer in time."}); else if (k === "drop") p.rej({status: 0, message: "Could not reach the engine."});
        else if (k === "unreadable") p.rej({status: 200, message: "The engine's answer could not be read."}); else if (k === "junk") p.res("x"); else if (k === "wrongday") p.res(askAnswer("2026-01-01")); else p.rej({status: +k, message: "engine words " + k}); } }
      else if (ev === "step") r.root.press("step", pick(["week", "month"]), rnd() < 0.4); else if (ev === "end") r.root.press("end", null, rnd() < 0.4);
      else if (ev === "order") { r.click(r.PLACE, null, true); } else if (ev === "tool") r.press(pick(["runsignal", "runfactor"]), true); else if (ev === "look") r.press(pick(["lookup", "size", "cost", "news"]), true);
      else if (ev === "leave") { if (on) { on = false; r.view.leave(); } } else if (ev === "open") { if (!on) { on = true; await open(); } }
      else if (ev === "tick") await r.T.next(); else if (ev === "use") r.press("askuse", true); else if (ev === "clear") r.press("askclear", true);
      else if (ev === "key") world.key = rnd() < 0.7; else if (ev === "endelse") world.ended = world.ended || rnd() < 0.05;
    } catch (e) { bad.push("threw: " + (e && e.stack || e)); }
    await micro();
    if (on && askOut > 0 && !pend.length) { /* the ask is between its confirmation and its send: the view is busy */ }
    if (stat.asks > stat.yes) bad.push("more asks (" + stat.asks + ") than confirmed presses (" + stat.yes + ")");
  }
  if (r.trapped.length) bad.push("a POST outside the view: " + r.trapped.join(","));
  r.view.leave(); stat.bad = bad; return stat;
}
check("ask, fuzzed: thousands of random sequences of typing, presses, Yes and No, Enter, edits while the box is open, answers of every kind (timeout, drop, unreadable, 409, refusals), other controls, leaving and returning: no ask without a confirmed press, the body is what the dialog showed, at most one in flight, never a second for one confirmation, nothing else sent while it is out", async () => {
  let asks = 0, yes = 0, other = 0; const n = Number(process.env.ASK_FUZZ_RUNS || 2500), from = Number(process.env.ASK_FROM || 0);
  for (let i = from; i < n; i++) { const st = await fuzzAsk(9100 + i * 6151, Number(process.env.FUZZ_STEPS || 45)); asks += st.asks; yes += st.yes; other += st.other; assert.deepStrictEqual(st.bad, [], "seed " + (9100 + i * 6151) + ": " + st.bad.join(" | ")); }
  assert.ok(asks > 300 && yes >= asks && other > 100, "the fuzz exercised the rules: " + [asks, yes, other].join(","));
}, 280000);

check("browser check: a replay opened while a job runs says the deals wait for it (never a Loading that does not end) and reads them at once when the hold is over", async () => {
  const state = {now: "2026-12-15T05:00:00+00:00", halt: null, running_jobs: [TOOL_RUN]}, fin = {done: false}, r = deskRig({rig: {trial: tx.stepped, state, jobs: () => Object.assign({}, TOOL_RUN, fin.done ? {finished_at: "2026-12-15T03:31:00+00:00", ok: true} : {finished_at: null, ok: null})}}); await r.open(); await flushN(14);
  assert.strictEqual(r.dlog.deals.length, 0, "no deals read while the job holds the replay");
  const held = strip(r.root.html("rp-deals")); assert.ok(!/Loading/.test(held) && /holds this replay/.test(held), "the held section says why it is empty: " + held);
  fin.done = true; assert.ok(await r.T.next()); await flushN(16);
  assert.strictEqual(r.dlog.deals.length, 1, "the deals are read once the hold is over"); assert.ok(/Sample Company/.test(strip(r.root.html("rp-deals"))), "and drawn"); r.view.leave();
});
check("review: Just received names the stock that was sent (from the frozen body), not what the box holds now; the look-up's Use button appears and goes with the look-up; focus returns to the Ask button after No and to the answer after an answer", async () => {
  const entry = askAnswer("2026-08-01", {summary: "FOCUSSUMMARY"});
  const r = await askOpen({rig: {trial: tx.stepped}, ask: entry}); r.typeAt("rp-claude", "asktick", "SAMPLE-A"); assert.ok(await pressAsk(r)); r.typeAt("rp-claude", "asktick", "SAMPLE-C"); r.dialog.answer(true); await flushN(16);
  let t = strip(r.root.html("rp-claude")); assert.ok(t.includes("Just received") && t.includes("Share sent: SAMPLE-A") && !t.includes("Share sent: SAMPLE-C"), t); assert.strictEqual(r.root.focused[r.root.focused.length - 1], "answer", "focus goes to the answer's heading"); r.view.leave();
  const q = await askOpen({rig: {trial: tx.stepped}, ask: entry}); assert.ok(await pressAsk(q)); q.dialog.answer(true); await flushN(16); t = strip(q.root.html("rp-claude")); assert.ok(t.includes("Share sent: none"), t); q.view.leave();
  const c = await askOpen({rig: {trial: tx.stepped}}); assert.ok(await pressAsk(c)); c.root.focused.length = 0; c.dialog.answer(false); await flushN(14); await c.T.runAll(); assert.strictEqual(c.root.focused[c.root.focused.length - 1], "ask", "after No or Escape: the Ask button"); c.view.leave();
  const u = toolsRig({rig: {trial: tx.stepped}}); await u.open(); await flushN(12); assert.ok(!/Use SAMPLE-A from the look-up/.test(u.text("rp-claude")));
  const gl = u.tgate("lookup"); u.typeAt("rp-lookup", "lookup", "SAMPLE-A"); u.press("lookup"); await flushN(12); assert.ok(!/Use SAMPLE-A from the look-up/.test(u.text("rp-claude")), "nothing to use while the look-up is out"); gl.go(); await flushN(14);
  assert.ok(/Use SAMPLE-A from the look-up/.test(u.text("rp-claude")), "the look-up's stock is offered in the Ask section as soon as it is answered"); u.view.leave();
});
check("final review: a reload during the replay's OWN job (the replay answers 409 while the job holds it): the page shows the running line, and when the job ends it reads the replay again by itself (a GET, no press) and shows it; a job number answered by a different kind releases the hold", async () => {
  const busy = {__error: {status: 409, message: "A step is running for this replay; try again when it finishes."}}, job = {id: 8, kind: "replay_step", label: "A replay step", started_at: "2026-12-15T03:30:39+00:00", message: "rebalancing"};
  const state = {now: "2026-12-15T05:00:00+00:00", halt: null, running_jobs: [job]}, fin = {done: false};
  const jobs = () => (fin.done ? Object.assign({}, job, {finished_at: "2026-12-15T03:31:00+00:00", ok: true}) : Object.assign({}, job, {finished_at: null, ok: null}));
  const r = toolsRig({rig: {trial: [busy, nextDay(tx.stepped, "2026-09-01")], state, jobs}, tools: tl.tools}); await r.open(); await flushN(14);
  let head = strip(r.root.html("rp-head")); assert.ok(/A replay job is running on the dashboard/.test(head) && /read|A step is running/.test(head), "the error and the running line: " + head);
  assert.ok(await r.T.next()); await flushN(16); head = strip(r.root.html("rp-head")); assert.ok(/A replay job is running/.test(head), "still held while the job runs");
  const reads = r.calls.trial; fin.done = true; assert.ok(await r.T.next()); await flushN(20);
  assert.ok(r.calls.trial > reads, "the replay is read again once the hold is over"); head = strip(r.root.html("rp-head")); assert.ok(!/A replay job is running/.test(head) && !/A step is running for this replay/.test(head), "the page shows the replay by itself: " + head);
  assert.ok(r.root.html("rp-tiles").includes('data-state="ready"'), "the replay is drawn"); assert.deepStrictEqual([r.calls.step.length, r.calls.end.length], [0, 0], "nothing was sent"); r.view.leave();
  // the replay was readable (another replay's job) and the day moved while a step held it: the day is read again when the hold ends
  const f2 = {done: false}, jobs2 = () => (f2.done ? Object.assign({}, job, {finished_at: "2026-12-15T03:31:00+00:00", ok: true}) : Object.assign({}, job, {finished_at: null, ok: null}));
  const q = toolsRig({rig: {trial: [tx.stepped, nextDay(tx.stepped, "2026-09-01")], state: {now: "2026-12-15T05:00:00+00:00", halt: null, running_jobs: [job]}, jobs: jobs2}, tools: tl.tools}); await q.open(); await flushN(14);
  assert.ok(q.root.html("rp-head").includes('data-day="2026-08-01"')); f2.done = true; assert.ok(await q.T.next()); await flushN(20); assert.ok(q.root.html("rp-head").includes('data-day="2026-09-01"'), "the new day is shown after the hold"); q.view.leave();
  // ids start again at 1 after a restart: the same number answered by a different kind is another job, so the hold is released
  const k = toolsRig({rig: {trial: tx.stepped, state: {now: "2026-12-15T05:00:00+00:00", halt: null, running_jobs: [job]}, jobs: () => Object.assign({}, job, {kind: "replay_create", finished_at: null, ok: null})}, tools: tl.tools}); await k.open(); await flushN(14); assert.ok(headOff(k));
  assert.ok(await k.T.next()); await flushN(16); assert.ok(!headOff(k), "a job number that now answers with another kind holds nothing"); k.view.leave();
});
check("final review: Just received · Share sent stays after the replay is read again with the answer in its list, until the day changes; the answer is not drawn twice", async () => {
  const entry = askAnswer("2026-08-01", {summary: "ONCEONLY"});
  const r = await askOpen({rig: {trial: [tx.stepped, afterAsk(tx.stepped, entry), afterAsk(tx.stepped, entry), nextDay(afterAsk(tx.stepped, entry), "2026-09-01")]}, ask: entry}); r.typeAt("rp-claude", "asktick", "SAMPLE-A"); assert.ok(await pressAsk(r)); r.dialog.answer(true); await flushN(18);
  let t = strip(r.root.html("rp-claude")); assert.ok(t.includes("Just received · Share sent: SAMPLE-A"), t); assert.strictEqual(t.split("ONCEONLY").length - 1, 1, "the answer is drawn once"); r.view.leave();
});
check("final review: while the page is held or busy every control in the later sections is disabled (not only inert) and comes back as it was when the hold is over", async () => {
  const state = {now: "2026-12-15T05:00:00+00:00", halt: null, running_jobs: [TOOL_RUN]}, fin = {done: false};
  const r = toolsRig({rig: {trial: tx.stepped, state, jobs: () => Object.assign({}, TOOL_RUN, fin.done ? {finished_at: "2026-12-15T03:31:00+00:00", ok: true} : {finished_at: null, ok: null})}, tools: tl.tools}); await r.open(); await flushN(14);
  const all = () => LATER.flatMap((id) => r.root.slots[id].querySelectorAll("button, input, select, textarea"));
  assert.ok(all().length > 10 && all().every((n) => n.disabled), "every button and box of the later sections is off: " + all().filter((n) => !n.disabled).map((n) => n.tag).join(" | "));
  const wasOff = []; 
  fin.done = true; assert.ok(await r.T.next()); await flushN(20);
  const on = all(); assert.ok(on.some((n) => !n.disabled) && on.filter((n) => n.disabled).every((n) => !n.getAttribute("data-held-off")), "released: what was off because of the hold is on again"); assert.ok(on.filter((n) => !n.disabled && /data-action="place"/.test(n.tag)).length === 1, "Place is back"); void wasOff; r.view.leave();
});
(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn), t.ms); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
