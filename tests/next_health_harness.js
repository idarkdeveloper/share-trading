// Drives the System health page's service (stage 9, part B) in trading_agent/ui/next/ under Node, with fakes for the network.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_health.py. Invented names only.
const assert = require("assert");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const Api = require(path.join(dir, "services", "api-client.js"));
const HealthService = require(path.join(dir, "services", "health-service.js"));

const failures = []; let n = 0;
const pending = [];
function check(name, fn, ms) { n++; pending.push({name, fn, ms}); }
const LIMIT_MS = 5000;
let finished = false;
// a page that throws inside a read is a failure with its words, not a silent stop
process.on("unhandledRejection", (e) => { failures.push("a promise was rejected: " + (e && e.message || e)); });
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
// a client double that records every call; any call but get() is a sending call and is recorded with a question mark
function rig() {
  const calls = [];
  const client = {
    get: (p) => (calls.push(["GET", p]), Promise.resolve({path: p})),
    post: (p, b) => (calls.push(["POST?", p, b]), Promise.resolve({})),
    settingsPost: (p, b) => (calls.push(["settingsPost?", p, b]), Promise.resolve({})),
    replayGet: (p) => (calls.push(["replayGet?", p]), Promise.resolve({})),
    replayPost: (p, b) => (calls.push(["replayPost?", p, b]), Promise.resolve({})),
    create: () => (calls.push(["create?"]), client)
  };
  return {calls, Api: client};
}
const PATHS = {health: "/api/health", freshness: "/api/freshness", integration: "/api/integration", approvals: "/api/approvals"};

// ---- task 9: the service ------------------------------------------------------------------------------------------------------------------------
check("health service: the keys are exactly the four reads, nothing else is offered", () => {
  const S = HealthService.create(rig().Api);
  assert.deepStrictEqual(Object.keys(S).sort(), ["approvals", "freshness", "health", "integration"]);
  assert.ok(Object.isFrozen(S), "the service cannot be given another method");
  for (const k of Object.keys(S)) assert.strictEqual(typeof S[k], "function", k);
  // the published object is the same four and the test door (create), no other key
  assert.deepStrictEqual(Object.keys(HealthService).sort(), ["approvals", "create", "freshness", "health", "integration"]);
  assert.ok(Object.isFrozen(HealthService));
  for (const bad of ["post", "settingsPost", "replayPost", "replayGet", "read", "state", "send", "run", "save"]) assert.strictEqual(S[bad], undefined, bad);
});
check("health service: each read is exactly one GET of its own path and nothing is sent", async () => {
  for (const [name, p] of Object.entries(PATHS)) {
    const r = rig(), S = HealthService.create(r.Api);
    const answer = await S[name]();
    assert.deepStrictEqual(r.calls, [["GET", p]], name);
    assert.deepStrictEqual(answer, {path: p}, "the engine's answer is passed back as it came");
  }
});
check("health service: through the real client each read is one GET with no body, to the exact path", async () => {
  const f = fakeFetch(200, {at: "x"}), S = HealthService.create(Api.create({fetch: f}));
  for (const name of Object.keys(PATHS)) await S[name]();
  assert.deepStrictEqual(f.calls.map((c) => [c.init.method, c.path]), Object.entries(PATHS).map(([, p]) => ["GET", p]));
  for (const c of f.calls) assert.ok(!("body" in c.init), "a read sends no body");
});
check("health service: nothing is cached or retried (two reads are two requests; a failure is one request and passes through)", async () => {
  const f = fakeFetch(200, {at: "x"}), S = HealthService.create(Api.create({fetch: f}));
  await S.health(); await S.health(); await S.freshness(); await S.freshness();
  assert.strictEqual(f.calls.length, 4);
  const bad = fakeFetch(500, {error: "the engine said no"}), B = HealthService.create(Api.create({fetch: bad}));
  await assert.rejects(() => B.health(), (e) => e.status === 500 && e.message === "the engine said no");
  assert.strictEqual(bad.calls.length, 1, "no retry");
  const down = {get: () => Promise.reject({status: 0, message: "Could not reach the engine."})}, D = HealthService.create(down);
  await assert.rejects(() => D.approvals(), (e) => e.status === 0 && e.message === "Could not reach the engine.");
});
check("health service: it takes no argument into the address (a path or a query cannot be added)", async () => {
  const r = rig(), S = HealthService.create(r.Api);
  for (const name of Object.keys(PATHS)) { await S[name]("/api/kill-switch"); await S[name]("?x=1", {a: 1}); }
  assert.ok(r.calls.every((c) => c[0] === "GET" && Object.values(PATHS).includes(c[1])), JSON.stringify(r.calls));
  assert.strictEqual(r.calls.length, 8);
});
check("health service: it never touches the client's sending calls or its own copy of the client", async () => {
  const r = rig(), S = HealthService.create(r.Api);
  for (const name of Object.keys(PATHS)) await S[name]();
  assert.ok(r.calls.every((c) => c[0] === "GET"), JSON.stringify(r.calls));
});
check("health service: the default instance is built on the shell's own client", async () => {
  // loaded in Node, the default service is built on api-client.js (no browser here: a read goes to the client's own fetch, which is absent, and fails in words)
  await assert.rejects(() => HealthService.health(), (e) => e && e.status === 0 && typeof e.message === "string" && e.message.length > 0);
});

(async () => {
  for (const t of pending) { if (process.env.CHECK_ONLY && !t.name.includes(process.env.CHECK_ONLY)) continue; try { await withLimit(Promise.resolve().then(t.fn), t.ms); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
