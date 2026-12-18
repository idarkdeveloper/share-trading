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

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
