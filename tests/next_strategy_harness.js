// Drives the Strategy lab's service in trading_agent/ui/next/ under Node, with fakes for the network.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_strategy.py.
const assert = require("assert");
const path = require("path");
const fs = require("fs");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const StrategyService = require(path.join(dir, "services", "strategy-service.js"));
const Api = require(path.join(dir, "services", "api-client.js"));
const fx = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "strategy-accounts.json"), "utf8"));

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
function rig(answer) {
  const calls = [];
  return {calls, Api: {get: (p) => (calls.push(["GET", p]), Promise.resolve(answer === undefined ? {} : answer)), post: (p, b) => (calls.push(["POST", p, b]), Promise.resolve({}))}};
}
// a fetch double: records every request and answers with the given status and body
function fakeFetch(status, body) {
  const f = (url, opts) => { f.calls.push([url, opts]); return Promise.resolve({ok: status >= 200 && status < 300, status, text: () => Promise.resolve(typeof body === "string" ? body : JSON.stringify(body))}); };
  f.calls = []; return f;
}

check("strategy service: one GET, the exact literal", async () => {
  const r = rig(), S = StrategyService.create(r.Api);
  await S.paperAccounts();
  assert.deepStrictEqual(r.calls, [["GET", "/api/paper-accounts"]]);
});
check("strategy service: the answer comes back as it is, with no retry and no cache", async () => {
  const r = rig(fx.paper), S = StrategyService.create(r.Api);
  assert.strictEqual(await S.paperAccounts(), fx.paper);
  assert.strictEqual(await S.paperAccounts(), fx.paper);
  assert.strictEqual(r.calls.length, 2);   // asked twice, sent twice
});
check("strategy service: a failure is the client's own rejection, passed on once", async () => {
  let n = 0; const err = {status: 500, message: "OSError: the forward folder could not be read (fixture)"};
  const S = StrategyService.create({get: () => { n++; return Promise.reject(err); }, post: () => { throw new Error("post"); }});
  await assert.rejects(() => S.paperAccounts(), (e) => e === err);
  assert.strictEqual(n, 1);   // no retry
});
check("strategy service: it offers the one read and nothing else", () => {
  assert.deepStrictEqual(Object.keys(StrategyService.create(rig().Api)).sort(), ["paperAccounts"]);
  assert.deepStrictEqual(Object.keys(StrategyService).sort(), ["create", "paperAccounts"]);
});
check("strategy service: the default instance goes through the shared Api client as a GET", async () => {
  const f = fakeFetch(200, fx.paper_none), A = Api.create({fetch: f}), S = StrategyService.create(A);
  assert.deepStrictEqual(await S.paperAccounts(), fx.paper_none);
  assert.strictEqual(f.calls.length, 1);
  assert.strictEqual(f.calls[0][0], "/api/paper-accounts");
  assert.strictEqual(f.calls[0][1].method, "GET"); assert.strictEqual(f.calls[0][1].body, undefined);
});
check("strategy service: the file holds one /api/ literal and no post, fetch or storage", () => {
  const src = fs.readFileSync(path.join(dir, "services", "strategy-service.js"), "utf8");
  const code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.deepStrictEqual(code.match(/\/api\/[A-Za-z0-9_\-\/]*/g), ["/api/paper-accounts"]);
  assert.ok(!/\bpost\b|\bfetch\b|XMLHttpRequest|localStorage|sessionStorage|document\.cookie/.test(code));
});
check("the runtime guard refuses the research POSTs and sends nothing", async () => {
  const f = fakeFetch(200, {}), A = Api.create({fetch: f});
  for (const p of ["/api/backtest", "/api/screen", "/api/factor-backtest", "/api/signal-lab", "/api/jobs", "/api/settings", "/api/integration/run", "/api/paper-accounts"])
    await assert.rejects(() => A.post(p, {}), (e) => e.status === 0, p);
  assert.strictEqual(f.calls.length, 0);
});
check("the runtime POST list is still exactly the six paths", async () => {
  const f = fakeFetch(200, {ok: true}), A = Api.create({fetch: f});
  for (const p of ["/api/kill-switch", "/api/groww/refresh", "/api/groww-report", "/api/approvals/review", "/api/approvals/approve", "/api/approvals/reject"]) await A.post(p, {});
  assert.strictEqual(f.calls.length, 6);
  const src = fs.readFileSync(path.join(dir, "services", "api-client.js"), "utf8");
  assert.strictEqual((/var POST_PATHS = Object\.freeze\(\[([^\]]*)\]\);/.exec(src)[1].match(/"\/api\/[^"]+"/g) || []).length, 6);
});
check("the paper accounts fixture: the answers a page will meet", () => {
  assert.deepStrictEqual(fx.paper.accounts.map((a) => a.key), ["forward", "model", "resmom", "top10", "brake", "cluster"]);
  assert.deepStrictEqual(fx.paper.accounts.map((a) => !!a.started), [true, true, false, false, false, false]);
  assert.ok(fx.paper.accounts[2].error && fx.paper_none.accounts.every((a) => a.started === false && !a.error));
  assert.deepStrictEqual(fx.paper_failed, {__error: {status: 500, message: "OSError: the forward folder could not be read (fixture)"}});
  assert.ok(/<img/.test(fx.paper_hostile.accounts[2].error) && /<img/.test(fx.state_forward_hostile.forward.error));
});

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
