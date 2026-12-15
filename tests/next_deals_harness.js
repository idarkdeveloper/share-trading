// Drives the approvals and deals services and the address helper in trading_agent/ui/next/ under Node, with fakes for the network.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_deals.py.
const assert = require("assert");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const ApprovalsService = require(path.join(dir, "services", "approvals-service.js"));
const DealsService = require(path.join(dir, "services", "deals-service.js"));
const ApiClient = require(path.join(dir, "services", "api-client.js"));
const Address = require(path.join(dir, "state", "address.js"));
const App = require(path.join(dir, "app.js"));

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
function rig(reply) {
  const calls = [];
  return {calls, Api: {get: (p) => (calls.push(["GET", p]), reply ? reply() : Promise.resolve({})), post: (p, b) => (calls.push(["POST", p, b]), reply ? reply() : Promise.resolve({}))}};
}
const GENERIC = {status: 0, message: "Could not load this."};
const ID = "0a1b2c3d4e5f";

check("approvals service: one GET and three POSTs, the exact literals, body {id}", async () => {
  const r = rig(), S = ApprovalsService.create(r.Api);
  await S.state(); await S.review(ID); await S.approve(ID); await S.reject(ID);
  assert.deepStrictEqual(r.calls, [["GET", "/api/approvals"], ["POST", "/api/approvals/review", {id: ID}], ["POST", "/api/approvals/approve", {id: ID}], ["POST", "/api/approvals/reject", {id: ID}]]);
});
check("approvals service refuses a bad id and sends nothing", async () => {
  const r = rig(), S = ApprovalsService.create(r.Api);
  const bad = ["", " ", "0A1B2C3D4E5F", "0a1b2c3d4e5", "0a1b2c3d4e5f0", "0a1b2c3d4e5g", "../approve", "0a1b2c3d4e5f\n", "\n0a1b2c3d4e5f", " 0a1b2c3d4e5f", "0a1b2c3d4e5f ", "0a1b2c3dаe5f",
    null, undefined, 12, 123456789012, true, [], [ID], {id: ID}, {toString: () => ID}, new String(ID)];
  for (const m of ["review", "approve", "reject"])
    for (const b of bad) await assert.rejects(() => S[m](b), (e) => e.status === 0 && e.message === GENERIC.message, m + " " + String(b));
  await assert.rejects(() => S.approve(), (e) => e.status === 0);
  assert.deepStrictEqual(r.calls, []);
});
check("approvals service: each call sends once, never retries, hands back the answer or the failure untouched", async () => {
  for (const err of [{status: 0, message: "The engine did not answer in time."}, {status: 400, message: "This offer is already rejected."}, {status: 500, message: "boom"}, new Error("x"), undefined]) {
    const r = rig(() => Promise.reject(err)), S = ApprovalsService.create(r.Api);
    for (const m of ["review", "approve", "reject"]) await assert.rejects(() => S[m](ID), (e) => e === err);
    assert.deepStrictEqual(r.calls.map((c) => c[1]), ["/api/approvals/review", "/api/approvals/approve", "/api/approvals/reject"]);
  }
  const ok = rig(() => Promise.resolve({started: true})), S = ApprovalsService.create(ok.Api);
  assert.deepStrictEqual(await S.approve(ID), {started: true}); assert.strictEqual(ok.calls.length, 1);
});
check("approvals service: through the real client the body is exactly {id} and the method POST", async () => {
  const seen = [];
  const Api = ApiClient.create({fetch: (p, init) => { seen.push([p, init.method, init.body]); return Promise.resolve({ok: true, status: 200, text: () => Promise.resolve("{}")}); }});
  const S = ApprovalsService.create(Api);
  await S.review(ID); await S.approve(ID); await S.reject(ID); await S.state();
  assert.deepStrictEqual(seen, [["/api/approvals/review", "POST", '{"id":"' + ID + '"}'], ["/api/approvals/approve", "POST", '{"id":"' + ID + '"}'],
    ["/api/approvals/reject", "POST", '{"id":"' + ID + '"}'], ["/api/approvals", "GET", undefined]]);
});
check("approvals service: nothing else is exposed that could send", () => {
  assert.deepStrictEqual(Object.keys(ApprovalsService).sort(), ["approve", "create", "reject", "review", "state"]);
  assert.deepStrictEqual(Object.keys(ApprovalsService.create(rig().Api)).sort(), ["approve", "reject", "review", "state"]);
});

check("deals service: the routes, GET only, one call each", async () => {
  const r = rig(), S = DealsService.create(r.Api);
  await S.insider(); await S.funds(); await S.tradeWorst(); await S.insiderFor("sample-a"); await S.fundsFor(" M&M "); await S.insiderFor("A.B-C");
  assert.deepStrictEqual(r.calls, [["GET", "/api/insider"], ["GET", "/api/big-money"], ["GET", "/api/trade-worst"], ["GET", "/api/insider?symbol=SAMPLE-A"],
    ["GET", "/api/big-money?symbol=M%26M"], ["GET", "/api/insider?symbol=A.B-C"]]);
});
check("deals service refuses a symbol the engine would refuse, and sends nothing", async () => {
  const r = rig(), S = DealsService.create(r.Api);
  const bad = [undefined, null, 5, {}, [], "", " ", "A B", "A/B", "../x", "A?x=1", "A#b", "A%26B", "x\u0000", "<b>", "é", "A".repeat(21), "A\nB", "A,B", "A_B", "A^B", "A=B"];
  for (const s of bad) { await assert.rejects(() => S.insiderFor(s), (e) => e.status === 0 && e.message === GENERIC.message, JSON.stringify(s)); await assert.rejects(() => S.fundsFor(s), (e) => e.status === 0, JSON.stringify(s)); }
  assert.deepStrictEqual(r.calls, []);
  await S.insiderFor("A".repeat(20)); assert.strictEqual(r.calls.length, 1);
});

check("address: parse and build round-trip, hostile values stay values", () => {
  assert.deepStrictEqual(Address.parse("#deals?side=Sell&investor=Sample%20Investor%20One"), {page: "deals", params: {investor: "Sample Investor One", side: "Sell"}});
  assert.strictEqual(Address.build("deals", {side: "Sell", x: "", "&a": "b", stock: "<i>&="}), "#deals?side=Sell&stock=%3Ci%3E%26%3D");
  assert.strictEqual(Address.build("deals", {side: "Sell", view: "all"}), "#deals?side=Sell&view=all");
  assert.strictEqual(App.route("#deals?side=Sell"), "deals"); assert.strictEqual(App.route("#nope?x=1"), "overview");
  const hostile = {stock: "<img src=x onerror=alert(1)>", investor: "a&b=c#d?e%f", side: "é !'()*~"};
  assert.deepStrictEqual(Address.parse(Address.build("deals", hostile)), {page: "deals", params: hostile});
  assert.ok(!/[<>"' ]/.test(Address.build("deals", hostile)));
});
check("address: limits on keys, pairs and values; junk reads as nothing", () => {
  assert.strictEqual(Address.build("deals", {Side: "x", s1: "x", "": "x", abcdefghijklm: "x", ok: "y"}), "#deals?ok=y");
  const nine = {}; "abcdefghi".split("").forEach((c) => { nine[c] = "v"; });
  assert.strictEqual(Address.build("deals", nine), "#deals?a=v&b=v&c=v&d=v&e=v&f=v&g=v&h=v");
  assert.strictEqual(Address.build("deals", {a: "x".repeat(80)}), "#deals?a=" + "x".repeat(80)); assert.strictEqual(Address.build("deals", {a: "x".repeat(81)}), "#deals");
  assert.strictEqual(Address.build("deals", {a: 5, b: null, c: ["x"], d: {}}), "#deals");
  for (const bad of [null, undefined, 5, [], "x"]) assert.strictEqual(Address.build("deals", bad), "#deals");
  for (const p of [undefined, null, "", "Deals", "de-als", "a".repeat(21), "../x", 5]) assert.strictEqual(Address.build(p, {a: "b"}), "#overview?a=b", String(p));
  for (const bad of [undefined, null, 5, "", "deals", "#", {}]) assert.deepStrictEqual(Address.parse(bad), {page: "", params: {}}, String(bad));
  assert.deepStrictEqual(Address.parse("#deals?"), {page: "deals", params: {}});
  assert.deepStrictEqual(Address.parse("#deals?a=1&a=2&B=3&c&d=&e=%E0%A4%A&f=ok"), {page: "deals", params: {a: "1", f: "ok"}});
  const many = "#deals?" + "abcdefghijkl".split("").map((c) => c + "=1").join("&");
  assert.strictEqual(Object.keys(Address.parse(many).params).length, 8);
  assert.deepStrictEqual(Address.parse("#deals?a=" + "x".repeat(81)).params, {});
  const p = Address.parse("#deals?__proto__=x&constructor=y&toString=z").params; assert.strictEqual(Object.getPrototypeOf(p), Object.prototype); assert.deepStrictEqual(Object.keys(p), ["constructor"]); assert.strictEqual(p.toString, Object.prototype.toString);
});
check("address: replace writes through replaceState only, with the built address", () => {
  const seen = [], history = {replaceState: (...a) => seen.push(a), pushState: () => { throw new Error("pushState"); }};
  assert.strictEqual(Address.replace("deals", {view: "all", side: "Sell"}, history), true);
  assert.deepStrictEqual(seen, [[null, "", "#deals?side=Sell&view=all"]]);
  assert.strictEqual(Address.replace("deals", {}, null), false); assert.strictEqual(Address.replace("deals", {}, {}), false); assert.strictEqual(seen.length, 1);
});
check("route: the part after a question mark is ignored for routing, nothing else changes", () => {
  for (const d of App.DESTINATIONS) { assert.strictEqual(App.route("#" + d.id + "?a=b"), d.id); assert.strictEqual(App.route("#" + d.id + "?"), d.id); }
  assert.strictEqual(App.route("#gallery?x=1"), "gallery");
  for (const bad of ["#?x=1", "#?deals", "#deals/x?y", "#Deals?x=1", "#__proto__?x", "#constructor?x", "deals?x=1", "#nope?deals"]) assert.strictEqual(App.route(bad), "overview", bad);
  assert.strictEqual(App.route("#deals?x=#research"), "deals");
});

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
