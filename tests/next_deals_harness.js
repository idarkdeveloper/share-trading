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
const ApprovalsModel = require(path.join(dir, "pages", "approvals-model.js"));
const Dialog = require(path.join(dir, "components", "confirmation-dialog.js"));
const fs = require("fs");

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
const GENERIC_ERR = (e) => e.status === 0 && e.message === "Could not load this.";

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
  await S.insider(); await S.funds(); await S.tradeWorst(); await S.insiderFor("sample-a"); await S.fundsFor(" SAMPLE-A&B "); await S.insiderFor("A.B-C");
  assert.deepStrictEqual(r.calls, [["GET", "/api/insider"], ["GET", "/api/big-money"], ["GET", "/api/trade-worst"], ["GET", "/api/insider?symbol=SAMPLE-A"],
    ["GET", "/api/big-money?symbol=SAMPLE-A%26B"], ["GET", "/api/insider?symbol=A.B-C"]]);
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
  for (const bad of [undefined, null, 5, "", "deals", {}]) assert.deepStrictEqual(Address.parse(bad), {page: "", params: {}}, String(bad));   // not an address at all
  // an unknown page reads as "overview", the same check build makes; a good page and its pairs are kept
  for (const p of ["#", "#?a=b", "#Deals?a=b", "#de-als", "#" + "a".repeat(21) + "?a=b", "#../x?a=b", "#deals/x", "#a1"])
    assert.strictEqual(Address.parse(p).page, "overview", p);
  assert.deepStrictEqual(Address.parse("#Deals?a=b"), {page: "overview", params: {a: "b"}}); assert.deepStrictEqual(Address.parse("#" + "a".repeat(20) + "?a=b").page, "a".repeat(20));
  // a lone surrogate cannot be encoded: build drops that pair and never throws
  assert.strictEqual(Address.build("deals", {a: "x\ud800", b: "ok"}), "#deals?b=ok"); assert.strictEqual(Address.build("deals", {a: "\udfff"}), "#deals");
  assert.strictEqual(Address.build("deals", {a: "ok\ud83d\ude00"}), "#deals?a=ok%F0%9F%98%80");   // a whole pair is fine
  assert.strictEqual(Address.replace("deals", {a: "\ud800"}, {replaceState: () => {}}), true);
  assert.deepStrictEqual(Address.parse("#deals?"), {page: "deals", params: {}});
  assert.deepStrictEqual(Address.parse("#deals?a=1&a=2&B=3&c&d=&e=%E0%A4%A&f=ok"), {page: "deals", params: {a: "1", f: "ok"}});
  const many = "#deals?" + "abcdefghijkl".split("").map((c) => c + "=1").join("&");
  assert.strictEqual(Object.keys(Address.parse(many).params).length, 8);
  assert.deepStrictEqual(Address.parse("#deals?a=" + "x".repeat(81)).params, {});
  const p = Address.parse("#deals?__proto__=x&constructor=y&toString=z").params; assert.strictEqual(Object.getPrototypeOf(p), Object.prototype); assert.deepStrictEqual(Object.keys(p), ["constructor"]); assert.strictEqual(p.toString, Object.prototype.toString);
});
check("service util: one shared refuse, enc and generic message, and the services use them", async () => {
  const U = require(path.join(dir, "services", "service-util.js"));
  assert.deepStrictEqual(Object.keys(U).sort(), ["GENERIC", "enc", "refuse"]); assert.ok(Object.isFrozen(U)); assert.strictEqual(U.GENERIC, "Could not load this.");
  await assert.rejects(() => U.refuse(), (e) => e.status === 0 && e.message === U.GENERIC);
  assert.strictEqual(U.enc("A&B (c)!*~'"), "A%26B%20%28c%29%21%2A%7E%27");
  for (const f of ["approvals", "deals", "research", "portfolio"]) { const t = fs.readFileSync(path.join(dir, "services", f + "-service.js"), "utf8"); assert.ok(!/function (enc|refuse)\b|var GENERIC/.test(t), f); assert.ok(t.includes("service-util.js"), f); }
});
check("deals service: \"..\", \"/\" and \"\\\" in a symbol get the plain refusal, never the client's path message", async () => {
  const seen = [], S = DealsService.create(ApiClient.create({fetch: (p) => { seen.push(p); return Promise.resolve({ok: true, status: 200, text: () => Promise.resolve("{}")}); }}));
  for (const bad of ["..", "...", "A..B", "..A", "A..", "A/B", "A\\B", "/"]) for (const m of ["insiderFor", "fundsFor"]) await assert.rejects(() => S[m](bad), GENERIC_ERR, m + bad);
  assert.deepStrictEqual(seen, []);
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

// ==== Task 2: the approvals model (pages/approvals-model.js) on the fixtures the engine built ======================================
const FXD = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "deals-approvals.json"), "utf8"));
const fxd = (k) => JSON.parse(JSON.stringify(FXD[k]));   // a fresh copy each time, so a check can edit it
const res = (v) => (v !== null && typeof v === "object" && Object.prototype.hasOwnProperty.call(v, "__error")) ? {ok: false, status: v.__error.status, message: v.__error.message} : {ok: true, data: v};
const NOW = Date.parse("2026-12-15T05:00:00Z");   // 10:30 IST, the fixtures' clock
const EMPTY = () => ({reviews: {}, busy: {}, unknown: {}});
const AP = (fxName, stateName) => ({approvals: res(fxd(fxName)), state: res(fxd(stateName || "state_live"))});
const L = (reviews, extra) => Object.assign(EMPTY(), {reviews: reviews || {}}, extra || {});
const rv = (id, ans, at) => ({[id]: {at: at === undefined ? NOW : at, answer: ans}});
const mb = (raw, now, local) => ApprovalsModel.build(raw, now === undefined ? NOW : now, local || EMPTY());
const OPEN0 = FXD.dry.open[0].id, EXP0 = Date.parse(FXD.dry.open[0].expires_at);
const okPlace = (raw, now, local, i) => mb(raw, now, local).offers[i || 0].actions.place;
const ready = (now) => ({raw: AP("dry"), local: L(rv(OPEN0, fxd("review_ok"), (now === undefined ? NOW : now) - 1000))});   // a fresh passing review

check("model: the plan's first check: dry offer, Review on, Place only after a passing review, off after two minutes", () => {
  const raw = AP("dry"), id = raw.approvals.data.open[0].id, ans = fxd("review_ok");
  let v = mb(raw);
  assert.strictEqual(v.state, "ready"); assert.ok(v.offers[0].actions.review.enabled); assert.strictEqual(v.offers[0].actions.place.enabled, false); assert.strictEqual(v.offers[0].modeWord, "Practice");
  v = mb(raw, NOW, L(rv(id, ans)));
  assert.ok(v.offers[0].actions.place.enabled); assert.strictEqual(v.offers[0].actions.place.label, "Place practice order");
  v = mb(raw, NOW + 120001, L(rv(id, ans)));
  assert.strictEqual(v.offers[0].actions.place.enabled, false); assert.match(v.offers[0].actions.place.reason, /Review again/);
});
check("model: stopped, AUTO_TRADE on, or state not loaded: Review and Place off with a reason, Reject on", () => {
  const cases = [["halt object", AP("dry", "state_halted")], ["auto_trade", AP("auto")], ["state 500", {approvals: AP("dry").approvals, state: {ok: false, status: 500, message: "x"}}],
    ["state 0", {approvals: AP("dry").approvals, state: {ok: false, status: 0, message: "x"}}], ["state 403", {approvals: AP("dry").approvals, state: {ok: false, status: 403, message: "x"}}], ["state missing", {approvals: AP("dry").approvals}]];
  for (const [name, raw] of cases) {
    const v = mb(raw, NOW, L(rv(OPEN0, fxd("review_ok"))));
    assert.ok(typeof v.blocked === "string" && v.blocked.length > 10, name);
    for (const o of v.offers) {
      assert.strictEqual(o.actions.review.enabled, false, name); assert.strictEqual(o.actions.place.enabled, false, name); assert.ok(o.actions.reject.enabled, name);
      assert.ok(o.actions.review.reason.length > 10 && o.actions.place.reason.length > 10, name);
    }
  }
  assert.match(mb(AP("dry", "state_halted")).blocked, /^Trading is stopped/); assert.match(mb(AP("auto")).blocked, /^AUTO_TRADE is on\./);
});
check("model: the shell's confirmed-stop hold stops Review and Place even when the state says nothing is halted", () => {
  const v = mb(AP("dry"), NOW, L(rv(OPEN0, fxd("review_ok")), {stopped: true}));
  assert.match(v.blocked, /stopped/i);
  for (const o of v.offers) { assert.strictEqual(o.actions.review.enabled, false); assert.strictEqual(o.actions.place.enabled, false); assert.ok(o.actions.reject.enabled); }
  for (const off of [false, undefined, null, 0]) assert.strictEqual(mb(AP("dry"), NOW, L({}, {stopped: off})).blocked, null, String(off));   // not a hold
  for (const on of [true, 1, "yes"]) assert.match(mb(AP("dry"), NOW, L({}, {stopped: on})).blocked, /stopped/i);                          // anything truthy is read the stricter way
});
check("model: a state that is not a clean answer is 'not known', so Review and Place stay off", () => {
  const bad = [{}, {now: "x", page: "live"}, {page: "live", halt: null}, {page: "live", halt: null, settings: {}}, {page: "live", halt: null, settings: {auto_trade_persisted: false, real_orders_persisted: "no"}},
    {page: "live", halt: [], settings: {auto_trade_persisted: false, real_orders_persisted: false}}, {page: "live", halt: undefined, settings: {auto_trade_persisted: false, real_orders_persisted: false}},
    {page: "demo", halt: null, settings: {auto_trade_persisted: false, real_orders_persisted: false}}, {page: "live", halt: null, settings: {auto_trade_persisted: "false", real_orders_persisted: false}}, null, [], "x", 5];
  for (const st of bad) {
    const raw = {approvals: AP("dry").approvals, state: {ok: true, data: st}}, v = mb(raw, NOW, L(rv(OPEN0, fxd("review_ok"))));
    assert.ok(v.blocked, JSON.stringify(st)); assert.strictEqual(v.offers[0].actions.place.enabled, false, JSON.stringify(st)); assert.strictEqual(v.offers[0].actions.review.enabled, false); assert.ok(v.offers[0].actions.reject.enabled);
  }
  const ok = AP("dry"); delete ok.state.data.halt;   // a state with no halt key at all is not "not halted"
  assert.ok(mb(ok).blocked);
});
check("model: AUTO_TRADE is read strictly: a non-boolean, the saved flag, or the running flag in the state each switch Review and Place off", () => {
  for (const edit of [(a) => { a.approvals.data.auto_trade = true; }, (a) => { a.approvals.data.auto_trade = "false"; }, (a) => { delete a.approvals.data.auto_trade; },
    (a) => { a.approvals.data.auto_trade = null; }, (a) => { a.state.data.settings.auto_trade_persisted = true; }, (a) => { a.state.data.settings.auto_trade = true; }]) {
    const raw = AP("dry"); edit(raw);
    const v = mb(raw, NOW, L(rv(OPEN0, fxd("review_ok"))));
    assert.ok(v.blocked && /AUTO_TRADE/.test(v.blocked), String(edit)); assert.strictEqual(v.offers[0].actions.place.enabled, false); assert.strictEqual(v.offers[0].actions.review.enabled, false); assert.ok(v.offers[0].actions.reject.enabled);
  }
});
check("model: real mode needs the engine's two real-order flags; either one missing blocks Review and Place", () => {
  assert.strictEqual(mb(AP("live")).blocked, null);
  for (const edit of [(a) => { a.approvals.data.live_orders_flag = false; }, (a) => { a.approvals.data.live_enabled = false; }, (a) => { delete a.approvals.data.live_enabled; }, (a) => { a.approvals.data.live_orders_flag = "true"; }]) {
    const raw = AP("live"); edit(raw); const v = mb(raw);
    assert.ok(v.blocked, String(edit)); assert.strictEqual(v.offers[0].actions.review.enabled, false); assert.strictEqual(v.offers[0].actions.place.enabled, false); assert.ok(v.offers[0].actions.reject.enabled);
  }
});
check("model: a real offer's confirmation needs its own code typed and says REAL", () => {
  const raw = AP("live"), o = raw.approvals.data.open[0], c = ApprovalsModel.confirmation(o, fxd("review_live_ok"), raw.approvals.data, NOW);
  assert.strictEqual(c.typed, o.code); assert.match(c.title, /REAL/); assert.strictEqual(c.title, "Place a REAL order at Groww?"); assert.strictEqual(c.confirmLabel, "Place REAL order");
  assert.strictEqual(c.body, "This sends a real DAY limit order to Groww. The engine checks every rule again first. This page cannot undo it.");
  assert.ok(c.rows.some((r) => r.label === "Mode" && /REAL/.test(r.value)));
  const m = Dialog.model(c);   // the dialog itself compares: exact, upper case, no trimming
  assert.strictEqual(m.canConfirm(o.code), true);
  for (const bad of [o.code.toLowerCase(), " " + o.code, o.code + " ", o.code.slice(0, 3), o.code + o.code, "", "REAL", o.id, o.id.slice(0, 4), undefined, null]) assert.strictEqual(m.canConfirm(bad), false, JSON.stringify(bad));
});
check("model: a practice offer's confirmation is one confirmation with no typed word, and says practice", () => {
  const raw = AP("dry"), o = raw.approvals.data.open[0], c = ApprovalsModel.confirmation(o, fxd("review_ok"), raw.approvals.data, NOW);
  assert.strictEqual(c.typed, null); assert.strictEqual(c.title, "Place a practice order?"); assert.strictEqual(c.confirmLabel, "Place practice order");
  assert.strictEqual(c.body, "The order goes to the practice account for approvals, not to Groww. No real money moves.");
  const mode = c.rows.find((r) => r.label === "Mode"); assert.ok(/practice/i.test(mode.value) && !/REAL/.test(mode.value));
  assert.strictEqual(Dialog.model(c).canConfirm(""), true);
});
check("model: the confirmation's rows are the engine's facts, formatted, and nothing is computed", () => {
  const raw = AP("dry"), o = raw.approvals.data.open[0], rv0 = fxd("review_ok"), c = ApprovalsModel.confirmation(o, {at: NOW - 5000, answer: rv0}, raw.approvals.data, NOW);
  const row = (l) => (c.rows.find((r) => r.label === l) || {}).value;
  assert.strictEqual(row("Order"), "BUY 12 × SAMPLE-A"); assert.strictEqual(row("Offer"), "#D2E8");
  assert.strictEqual(row("Price in the offer"), "₹250"); assert.strictEqual(row("Value in the offer"), "about ₹3,000"); assert.strictEqual(row("Cash at review"), "₹1,00,000");
  assert.strictEqual(row("Budget free"), "₹98,000"); assert.match(row("Price at review"), /^₹250 \(.*10:29 IST\)$/); assert.match(row("Checks"), /^All 10 passed at .*10:29 IST$/); assert.match(row("Valid until"), /10:56 IST/);
  assert.ok(c.rows.length >= 10 && c.rows.length <= 12);
  for (const r of c.rows) { assert.ok(typeof r.label === "string" && r.label && typeof r.value === "string" && r.value, JSON.stringify(r)); assert.ok(!/NaN|undefined|null/.test(r.value), r.value); }
  const odd = Object.assign({}, o, {est_value: undefined, ref_price: "250"}), c2 = ApprovalsModel.confirmation(odd, rv0, raw.approvals.data, NOW);
  assert.strictEqual(c2.rows.find((r) => r.label === "Value in the offer").value, "Not available"); assert.strictEqual(c2.rows.find((r) => r.label === "Price in the offer").value, "Not available");
  assert.ok(!c2.rows.some((r) => /3,000|3000/.test(r.value) && r.label === "Value in the offer"));
});
check("model: a real confirmation whose code cannot be trusted can never be confirmed", () => {
  const raw = AP("live"), o = raw.approvals.data.open[0];
  for (const code of [undefined, null, "", 5, "A1", "A1B2C", "zzzz", "a1b2"]) {
    const c = ApprovalsModel.confirmation(Object.assign({}, o, {code}), fxd("review_live_ok"), raw.approvals.data, NOW), m = Dialog.model(c);
    assert.ok(typeof c.typed === "string", String(code)); for (const t of ["", String(code), o.code, "REAL"]) assert.strictEqual(m.canConfirm(t), false, String(code) + "/" + t);
  }
  const c = ApprovalsModel.confirmation(Object.assign({}, o, {mode: "LIVE"}), fxd("review_live_ok"), raw.approvals.data, NOW);   // any mode but "dry" is real
  assert.match(c.title, /REAL/); assert.strictEqual(c.typed, o.code);
  const mix = ApprovalsModel.confirmation(raw.approvals.data.open[0], fxd("review_ok"), Object.assign({}, raw.approvals.data, {mode: "dry"}), NOW);   // an offer that is real beside a practice approvals answer is still real
  assert.match(mix.title, /REAL/);
});
check("model: the expiry time passes: Review and Place off, Reject on; one millisecond before, both on", () => {
  const raw = AP("dry");
  for (const [now, on] of [[EXP0 - 1, true], [EXP0, false], [EXP0 + 1, false], [EXP0 + 3600000, false]]) {
    const v = mb(raw, now, L(rv(OPEN0, fxd("review_ok"), now - 1000))), o = v.offers[0];
    assert.strictEqual(o.expired, !on, String(now)); assert.strictEqual(o.actions.review.enabled, on); assert.strictEqual(o.actions.place.enabled, on); assert.ok(o.actions.reject.enabled);
    if (!on) { assert.match(o.actions.place.reason, /expired/i); assert.match(o.status.word, /^Expired: nothing placed/); }
  }
});
check("model: expires_at that is missing, naive, impossible or not a string counts as expired (fails closed)", () => {
  for (const bad of [undefined, null, "", "2026-12-15T10:56:00", "2026-12-15 10:56:00+05:30", "2026-13-45T10:56:00+05:30", "soon", 1797323760000, {}, []]) {
    const raw = AP("dry"); raw.approvals.data.open[0].expires_at = bad;
    const o = mb(raw, NOW, L(rv(OPEN0, fxd("review_ok")))).offers[0];
    assert.strictEqual(o.expired, true, JSON.stringify(bad)); assert.strictEqual(o.actions.place.enabled, false); assert.strictEqual(o.actions.review.enabled, false); assert.ok(o.actions.reject.enabled);
  }
});
check("model: the review age is judged against the page clock passed in: 119 999 ms on, 120 000 and more off, a review from the future off", () => {
  const raw = AP("dry"), ans = fxd("review_ok");
  for (const [age, on] of [[0, true], [60000, true], [119999, true], [120000, false], [120001, false], [3600000, false], [-1, false], [-60000, false]]) {
    const p = okPlace(raw, NOW, L(rv(OPEN0, ans, NOW - age)));
    assert.strictEqual(p.enabled, on, String(age));
    if (!on) assert.ok(/Review again|not known/.test(p.reason), p.reason);
  }
  assert.strictEqual(ApprovalsModel.REVIEW_MAX_AGE_MS, 120000);
  for (const at of [undefined, null, NaN, Infinity, "1797323400000", "2026-12-15T10:29:00+05:30", 0, 5, -1, {}, true]) assert.strictEqual(okPlace(raw, NOW, L({[OPEN0]: {at, answer: ans}})).enabled, false, String(at));
  assert.strictEqual(okPlace(raw, NOW, L({[OPEN0]: {answer: ans}})).enabled, false);
});
check("model: the page clock must be a usable time, else everything but Reject is off", () => {
  for (const now of [undefined, null, NaN, Infinity, "x", 0, -5]) {
    const v = ApprovalsModel.build(AP("dry"), now, L(rv(OPEN0, fxd("review_ok"))));
    assert.strictEqual(v.offers[0].actions.place.enabled, false, String(now)); assert.strictEqual(v.offers[0].actions.review.enabled, false); assert.ok(v.offers[0].actions.reject.enabled);
  }
});
check("model: when the engine's own reviewed_at is supplied it is held to the same rule: zoned, not in the future, under two minutes, in any zone", () => {
  const base = fxd("review_ok"), want = (reviewed, on, label) => {
    const ans = JSON.parse(JSON.stringify(base)); if (reviewed !== "MISSING") ans.offer.reviewed_at = reviewed;
    assert.strictEqual(okPlace(AP("dry"), NOW, L(rv(OPEN0, ans, NOW - 1000))).enabled, on, label);
  };
  want("MISSING", true, "no engine time: the page's own record counts");
  want("2026-12-15T10:29:30+05:30", true, "30 s old, India time");
  want("2026-12-15T04:59:30+00:00", true, "the same instant in UTC");
  want("2026-12-14T23:59:30-05:00", true, "the same instant in New York time");
  want("2026-12-15T04:59:30Z", true, "Z");
  want("2026-12-15T10:28:01+05:30", true, "1 s under two minutes (on the minute boundary)");
  want("2026-12-15T10:28:00+05:30", false, "exactly two minutes");
  want("2026-12-15T10:27:59+05:30", false, "just over two minutes");
  want("2026-12-15T10:29:30+00:00", false, "India time read as UTC is a future time: off");
  want("2026-12-15T04:59:30+05:30", false, "UTC read as India time is five hours old: off");
  want("2026-12-15T10:30:01+05:30", false, "one second in the future");
  want("2026-12-15T10:29:30", false, "naive");
  want("2026-12-15 10:29:30+05:30", false, "no T");
  want("2026-12-15T10:29:30+25:00", false, "impossible zone");
  want("not a time", false, "unparsable"); want("", false, "empty"); want(null, false, "null"); want(1797323370000, false, "a number is not a zoned time"); want({}, false, "object");
});
check("model: a dry review held when approvals turned real: Place off with the engine's own sentence", () => {
  const raw = AP("live"); raw.approvals.data.open[0].id = OPEN0; raw.approvals.data.open[0].code = OPEN0.slice(0, 4).toUpperCase(); raw.approvals.data.open[0].mode = "dry";
  const v = mb(raw, NOW, L(rv(OPEN0, fxd("review_ok"))));
  assert.strictEqual(v.offers[0].actions.place.reason, "This offer was made in practice mode and approvals are now real. Wait for a new offer."); assert.strictEqual(v.offers[0].actions.place.enabled, false);
  assert.strictEqual(v.offers[0].actions.review.enabled, false); assert.strictEqual(v.offers[0].actions.review.reason, v.offers[0].actions.place.reason); assert.ok(v.offers[0].actions.reject.enabled);
});
check("model: every mode mismatch uses the engine's sentence, and a review answer from another mode is refused", () => {
  const dry = AP("dry"); dry.approvals.data.open[0].mode = "live";
  assert.strictEqual(mb(dry, NOW, L(rv(OPEN0, fxd("review_ok")))).offers[0].actions.place.reason, "This offer was made with real orders and approvals are now practice. Wait for a new offer.");
  for (const bad of [undefined, null, "", "paper", "LIVE", 5]) {
    const a = AP("dry"); a.approvals.data.open[0].mode = bad;
    const p = mb(a, NOW, L(rv(OPEN0, fxd("review_ok")))).offers[0].actions; assert.strictEqual(p.place.enabled, false, String(bad)); assert.strictEqual(p.review.enabled, false);
    assert.ok(/^This offer (was made|has no mode)/.test(p.place.reason), p.place.reason);
  }
  assert.strictEqual(mb(AP("dry"), NOW, L(rv(OPEN0, fxd("review_ok")))).offers[0].actions.place.enabled, true);
  const ans = fxd("review_ok"); ans.offer.mode = "live";   // the review answer came from a real-mode engine, the offer list is practice
  const p = okPlace(AP("dry"), NOW, L(rv(OPEN0, ans))); assert.strictEqual(p.enabled, false); assert.match(p.reason, /made with real orders/);
});
check("model: approvals that are not 'dry' read as real money, the stricter way", () => {
  assert.deepStrictEqual(Object.keys(mb(AP("dry")).mode).sort(), ["line", "tone", "word"]);
  assert.strictEqual(mb(AP("dry")).mode.word, "Practice run"); assert.strictEqual(mb(AP("dry")).mode.tone, "warning");
  assert.strictEqual(mb(AP("live")).mode.word, "Real money"); assert.strictEqual(mb(AP("live")).mode.tone, "loss");
  for (const m of ["LIVE", "Dry", undefined, null, 1, ""]) { const a = AP("live"); a.approvals.data.mode = m; assert.strictEqual(mb(a).mode.word, "Real money", String(m)); }
  assert.strictEqual(mb(AP("live")).offers[0].modeWord, "REAL"); assert.strictEqual(mb(AP("live")).offers[0].modeTone, "loss"); assert.strictEqual(mb(AP("dry")).offers[0].modeTone, "warning");
  assert.match(mb(AP("live")).offers[0].actions.place.label, /^Place REAL order$/);
  assert.match(mb(AP("live")).offers[0].actions.review.helper, /Review reads the price and your cash from Groww now\./); assert.strictEqual(mb(AP("dry")).offers[0].actions.review.helper, "");
});
check("model: a practice offer beside real-money approvals is still REAL in word, label and confirmation", () => {
  const raw = AP("live"); raw.approvals.data.open[0].mode = "dry";
  const v = mb(raw), o = v.offers[0];
  assert.strictEqual(o.modeWord, "REAL"); assert.strictEqual(o.actions.place.label, "Place REAL order"); assert.strictEqual(o.modeTone, "loss");
  const c = ApprovalsModel.confirmation(raw.approvals.data.open[0], fxd("review_live_ok"), raw.approvals.data, NOW);
  assert.match(c.title, /REAL/); assert.strictEqual(c.typed, raw.approvals.data.open[0].code);
  assert.strictEqual(mb(AP("dry")).offers[0].modeWord, "Practice"); assert.strictEqual(mb(AP("dry")).offers[0].actions.place.label, "Place practice order");
});
check("model: an offer missing any field the page needs has Review and Place off, Reject on only if its id is usable", () => {
  const edits = {id: [undefined, "", "D2E8", "D2E8C0A6B4F1", "d2e8c0a6b4f", "d2e8c0a6b4f1 ", 5], code: [undefined, "", "d2e8", "D2E", "D2E8X", 5, "D2E9"], side: [undefined, "", "hold", "BUY", 5],
    symbol: [undefined, "", "  ", 5, null], qty: [undefined, null, 0, -1, 1.5, "12", NaN, Infinity], ref_price: [undefined, 0, -1, "250", NaN, null], est_value: [undefined, 0, -1, "3000", NaN, null], status: [undefined, "", "executing", "placed", "done", "expired"]};
  for (const [field, vals] of Object.entries(edits)) for (const val of vals) {
    const raw = AP("dry"), o = raw.approvals.data.open[0]; if (val === undefined) delete o[field]; else o[field] = val;
    const v = mb(raw, NOW, L(rv(OPEN0, fxd("review_ok")))), a = v.offers[0].actions;
    assert.strictEqual(a.review.enabled, false, field + "=" + String(val)); assert.strictEqual(a.place.enabled, false, field + "=" + String(val)); assert.ok(a.place.reason && a.review.reason);
    if (field === "id") assert.strictEqual(a.reject.enabled, false, "reject needs a usable id"); else if (field === "status") assert.strictEqual(a.reject.enabled, false, "reject: only a pending offer"); else assert.strictEqual(a.reject.enabled, true, field + "=" + String(val));
  }
});
check("model: a fixture value turned into a string reads Not available", () => {
  const raw = AP("dry"); raw.approvals.data.open[0].est_value = "3000"; raw.approvals.data.open[0].ref_price = "250";
  const o = mb(raw).offers[0]; assert.strictEqual(o.value, "Not available"); assert.strictEqual(o.price, "Not available");
  const ok = mb(AP("dry")).offers[0]; assert.strictEqual(ok.price, "₹250"); assert.strictEqual(ok.value, "about ₹3,000"); assert.strictEqual(ok.title, "BUY 12 × SAMPLE-A"); assert.strictEqual(ok.code, "D2E8");
});
check("model: a review that does not pass, or does not match the offer, never switches Place on", () => {
  const raw = AP("dry"), wrong = (edit, why) => { const a = fxd("review_ok"); edit(a); const p = okPlace(raw, NOW, L(rv(OPEN0, a))); assert.strictEqual(p.enabled, false, why); assert.ok(p.reason.length > 10, why); return p; };
  wrong((a) => { a.ok = false; }, "ok false"); wrong((a) => { a.ok = "true"; }, "ok a string"); wrong((a) => { delete a.ok; }, "ok missing");
  wrong((a) => { a.checks[3].ok = false; a.checks[3].text = "the offer has expired"; }, "one check failed though ok says true"); wrong((a) => { a.checks = []; }, "no checks"); wrong((a) => { delete a.checks; }, "checks missing");
  wrong((a) => { a.checks[2].ok = "yes"; }, "a check ok that is not true"); wrong((a) => { a.checks.push("x"); }, "a check that is not an object");
  wrong((a) => { a.offer.id = "000000000000"; }, "another offer"); wrong((a) => { delete a.offer; }, "no offer"); wrong((a) => { a.offer.qty = 13; }, "the quantity changed"); wrong((a) => { a.offer.symbol = "SAMPLE-B"; }, "the stock changed");
  wrong((a) => { a.offer.side = "sell"; }, "the side changed"); wrong((a) => { a.offer.ref_price = 251; }, "the price changed"); wrong((a) => { a.offer.expires_at = "2026-12-15T10:57:00+05:30"; }, "the expiry changed");
  wrong((a) => { a.price = "250"; }, "price a string"); wrong((a) => { a.price = 0; }, "price zero"); wrong((a) => { a.price = null; }, "price null"); wrong((a) => { a.cash = "100000"; }, "cash a string"); wrong((a) => { a.cash = null; }, "cash null"); wrong((a) => { a.cash = NaN; }, "cash NaN");
  const p = okPlace(raw, NOW, L(rv(OPEN0, fxd("review_blocked")))); assert.strictEqual(p.enabled, false); assert.match(p.reason, /^Blocked: the price moved 2\.0%/);
  for (const bad of [null, undefined, "x", 5, [], true]) assert.strictEqual(okPlace(raw, NOW, L({[OPEN0]: bad})).enabled, false, String(bad));
  for (const bad of [null, undefined, "x", 5, [], {}]) assert.strictEqual(okPlace(raw, NOW, L({[OPEN0]: {at: NOW, answer: bad}})).enabled, false, String(bad));
});
check("model: a review of the rejected offer, and the auto-trade review, are not a go", () => {
  const raw = AP("dry"), gone = fxd("review_gone");
  assert.strictEqual(okPlace(raw, NOW, L(rv(OPEN0, gone))).enabled, false);
  const p = okPlace(raw, NOW, L(rv(OPEN0, fxd("review_auto")))); assert.strictEqual(p.enabled, false); assert.match(p.reason, /^Blocked: AUTO_TRADE is on/);
});
check("model: while an action is in flight the offer's buttons are off, its status reads Pending checks, and a second Place is off page-wide", () => {
  const raw = AP("dry"), rev = L(rv(OPEN0, fxd("review_ok")), {busy: {[OPEN0]: "review"}}), v = mb(raw, NOW, rev), o = v.offers[0];
  assert.strictEqual(o.status.word, "Pending checks"); for (const k of ["review", "place", "reject"]) assert.strictEqual(o.actions[k].enabled, false, k);
  const other = FXD.dry.open[1].id, v2 = mb(raw, NOW, L(rv(OPEN0, fxd("review_ok")), {busy: {[other]: "approve"}}));
  assert.strictEqual(v2.offers[0].actions.place.enabled, false); assert.match(v2.offers[0].actions.place.reason, /Another order/); assert.ok(v2.offers[0].actions.reject.enabled); assert.ok(v2.offers[0].actions.review.enabled);
  const v3 = mb(raw, NOW, L(rv(OPEN0, fxd("review_ok")), {busy: {[OPEN0]: "approve"}})); for (const k of ["review", "place", "reject"]) assert.strictEqual(v3.offers[0].actions[k].enabled, false, k);
  assert.strictEqual(v3.offers[0].status.word, "Submitted: placing");
  const v4 = mb(raw, NOW, L(rv(OPEN0, fxd("review_ok")), {busy: {[OPEN0]: "reject"}})); for (const k of ["review", "place", "reject"]) assert.strictEqual(v4.offers[0].actions[k].enabled, false, k);
  const v5 = mb(raw, NOW, L(rv(OPEN0, fxd("review_ok")), {busy: {[other]: "review"}})); assert.strictEqual(v5.offers[0].actions.place.enabled, true);   // a review elsewhere does not hold this Place
});
check("model: an order whose result is Unknown is never re-sendable: Review, Place and Reject all off, whatever else is true", () => {
  const raw = AP("dry"), v = mb(raw, NOW, L(rv(OPEN0, fxd("review_ok")), {unknown: {[OPEN0]: true}})), o = v.offers[0];
  assert.strictEqual(o.status.word, "Unknown: checking"); for (const k of ["review", "place", "reject"]) assert.strictEqual(o.actions[k].enabled, false, k);
  assert.match(o.actions.place.reason, /will not send it again/); assert.strictEqual(ApprovalsModel.stillAllowed(v, OPEN0).ok, false);
  assert.strictEqual(mb(raw, NOW, L(rv(OPEN0, fxd("review_ok")), {unknown: {[OPEN0]: false}})).offers[0].actions.place.enabled, true);   // only a strict true is unknown... false is not
  assert.strictEqual(mb(raw, NOW, L(rv(OPEN0, fxd("review_ok")), {unknown: {[OPEN0]: 1}})).offers[0].actions.place.enabled, false);        // ...but a truthy value is read the stricter way
  assert.strictEqual(mb(raw, NOW, L(rv(OPEN0, fxd("review_ok")), {unknown: {[OPEN0]: "yes"}})).offers[0].actions.place.enabled, false);
  for (const k of ["dry", "live"]) { const v2 = mb(AP(k), NOW + 1, L({}, {unknown: {[AP(k).approvals.data.open[0].id]: true}})); assert.strictEqual(v2.offers[0].actions.reject.enabled, false); }
});
check("model: stillAllowed is Place's rule on a fresh view, and the offer must still be in the open list", () => {
  const raw = AP("dry"), local = L(rv(OPEN0, fxd("review_ok")));
  assert.deepStrictEqual(ApprovalsModel.stillAllowed(mb(raw, NOW, local), OPEN0), {ok: true, reason: ""});
  const late = ApprovalsModel.stillAllowed(mb(raw, NOW + 120001, local), OPEN0); assert.strictEqual(late.ok, false); assert.match(late.reason, /Review again/);
  const halted = ApprovalsModel.stillAllowed(mb(AP("dry", "state_halted"), NOW, local), OPEN0); assert.strictEqual(halted.ok, false); assert.match(halted.reason, /stopped/i);
  const gone = AP("dry"); gone.approvals.data.open.shift(); const g = ApprovalsModel.stillAllowed(mb(gone, NOW, local), OPEN0); assert.strictEqual(g.ok, false); assert.match(g.reason, /no longer/);
  const real = AP("live"); real.approvals.data.open[0].id = OPEN0; assert.strictEqual(ApprovalsModel.stillAllowed(mb(real, NOW, local), OPEN0).ok, false);
  for (const bad of [undefined, null, "", "x", 5, {}, "0000000000ff"]) assert.strictEqual(ApprovalsModel.stillAllowed(mb(raw, NOW, local), bad).ok, false, String(bad));
  for (const bad of [undefined, null, {}, [], "x", {state: "ready"}, {state: "ready", offers: "x"}, {state: "error", offers: []}]) assert.deepStrictEqual(Object.keys(ApprovalsModel.stillAllowed(bad, OPEN0)).sort(), ["ok", "reason"]);
  for (const bad of [undefined, null, {}, [], "x", {state: "error", offers: [{id: OPEN0, actions: {place: {enabled: true, reason: ""}}}]}]) assert.strictEqual(ApprovalsModel.stillAllowed(bad, OPEN0).ok, false);
  assert.strictEqual(ApprovalsModel.stillAllowed({state: "ready", offers: [{id: OPEN0, actions: {place: {enabled: true}}}], blocked: "x"}, OPEN0).ok, false);   // a view that says blocked is never allowed
});
check("model: the order words, one for every state the engine produces", () => {
  const word = (o) => mb({approvals: res(Object.assign(fxd("dry"), {recent: [o]})), state: res(fxd("state_live"))}).recent[0].status;
  const base = fxd("dry").recent[0];
  const w = (edit) => word(Object.assign({}, base, edit));
  assert.deepStrictEqual(w({status: "done", filled: 12, fill_price: 250, qty: 12, error: null}), {word: "Confirmed: filled 12 × ₹250", tone: "profit"});
  assert.deepStrictEqual(w({status: "done", filled: 5, fill_price: 250, qty: 12}), {word: "Confirmed: filled 5 × ₹250 (part: 5 of 12)", tone: "profit"});
  assert.deepStrictEqual(w({status: "done", filled: 0, fill_price: 250, qty: 12}), {word: "Submitted: placed but nothing filled", tone: "warning"});
  assert.deepStrictEqual(w({status: "done", filled: null, fill_price: null, qty: 12}), {word: "Submitted: placed but nothing filled", tone: "warning"});
  assert.deepStrictEqual(w({status: "placed", filled: null}), {word: "Submitted: placed, not filled yet", tone: "warning"});
  assert.deepStrictEqual(w({status: "executing", filled: null}), {word: "Submitted: placing", tone: "warning"});
  assert.deepStrictEqual(w({status: "failed", error: "RuntimeError: x"}), {word: "Not placed in the practice account. RuntimeError: x", tone: "loss"});
  assert.deepStrictEqual(w({status: "failed", error: null}), {word: "Not placed in the practice account", tone: "loss"});
  assert.deepStrictEqual(w({mode: "live", status: "failed", error: "X: y"}), {word: "Rejected by the broker: NOT placed. X: y", tone: "loss"});
  assert.deepStrictEqual(w({mode: undefined, status: "failed", error: null}), {word: "Rejected by the broker: NOT placed", tone: "loss"});   // not known to be practice: the stricter word
  assert.deepStrictEqual(w({status: "rejected"}), {word: "Rejected: nothing placed", tone: "none"});
  assert.deepStrictEqual(w({status: "expired"}), {word: "Expired: nothing placed", tone: "none"});
  assert.deepStrictEqual(w({status: "weird"}), {word: "Unknown: weird", tone: "warning"});
  assert.deepStrictEqual(w({status: undefined}), {word: "Unknown: Not available", tone: "warning"});
  assert.deepStrictEqual(w({status: "done", filled: "12", fill_price: 250, qty: 12}), {word: "Submitted: placed but nothing filled", tone: "warning"});   // a figure that is not a number is not a fill
  for (const r of mb(AP("dry")).recent.concat(mb(AP("live")).recent)) assert.ok(r.status.word && r.when && r.title && r.code && r.modeWord, JSON.stringify(r));
  assert.deepStrictEqual(mb(AP("dry")).recent.map((r) => r.status.word), ["Not placed in the practice account. RuntimeError: the practice account refused the order (invented)", "Rejected: nothing placed", "Confirmed: filled 20 × ₹100", "Expired: nothing placed"]);
  assert.deepStrictEqual(mb(AP("live")).recent.map((r) => r.status.word), ["Submitted: placed, not filled yet"]);
});
check("model: review failed is 'Blocked: <the first failed check's text>', a pending offer reads Awaiting approval", () => {
  const raw = AP("dry"), v = mb(raw, NOW, L(rv(OPEN0, fxd("review_blocked"))));
  assert.strictEqual(v.offers[0].status.word, "Blocked: the price moved 2.0% (limit 1%): ask for a new offer"); assert.strictEqual(v.offers[0].status.tone, "loss");
  assert.strictEqual(mb(raw).offers[0].status.word, "Awaiting approval");
  const r = v.offers[0].review; assert.strictEqual(r.ok, false); assert.strictEqual(r.checks.length, 10); assert.ok(r.checks.every((c) => typeof c.name === "string" && typeof c.ok === "boolean" && typeof c.text === "string"));
  assert.strictEqual(r.priceNow, "₹255"); assert.strictEqual(r.cash, "₹1,00,000"); assert.match(r.when, /10:30 IST/); assert.strictEqual(r.stale, false);
  assert.strictEqual(mb(raw, NOW + 200000, L(rv(OPEN0, fxd("review_ok")))).offers[0].review.stale, true); assert.strictEqual(mb(raw).offers[0].review, null);
});
check("model: the page's states: off and the demo page are empty, a 403 on the live page and a 500 are errors, a loaded book is ready", () => {
  const off = mb(AP("off", "state_live")); assert.strictEqual(off.state, "empty"); assert.match(off.message, /switched off/i);
  const demoState = fxd("state_live"); demoState.page = "demo";
  const demo = mb({approvals: res(fxd("demo")), state: res(demoState)}); assert.strictEqual(demo.state, "empty"); assert.strictEqual(demo.message, "Approvals are on the Live page only.");
  const live403 = mb({approvals: res(fxd("demo")), state: res(fxd("state_live"))}); assert.strictEqual(live403.state, "error"); assert.strictEqual(live403.message, "Could not load this. Try again.");
  assert.strictEqual(mb({approvals: res(fxd("demo")), state: {ok: false, status: 500, message: "x"}}).state, "error");   // a 403 with a state we cannot read is not "the demo page"
  assert.strictEqual(mb({approvals: {ok: false, status: 500, message: "x"}, state: res(fxd("state_live"))}).state, "error");
  assert.strictEqual(mb({approvals: {ok: false, status: 0, message: "x"}, state: res(fxd("state_live"))}).state, "error");
  assert.strictEqual(mb({approvals: undefined, state: res(fxd("state_live"))}).state, "error");
  for (const bad of [null, [], "x", 5, {}, {on: "true"}, {on: 1}]) assert.strictEqual(mb({approvals: {ok: true, data: bad}, state: res(fxd("state_live"))}).state, "error", JSON.stringify(bad));
  assert.strictEqual(mb(AP("dry")).state, "ready"); assert.strictEqual(mb(AP("live")).state, "ready");
  const quiet = AP("dry"); quiet.approvals.data.open = []; const q = mb(quiet); assert.strictEqual(q.state, "ready"); assert.deepStrictEqual(q.offers, []); assert.ok(q.noOffers);
  for (const v of [off, demo, live403]) { assert.deepStrictEqual(v.offers, []); assert.ok(v.blocked !== undefined); }
  const noOpen = AP("dry"); delete noOpen.approvals.data.open; assert.strictEqual(mb(noOpen).state, "error");
});
check("model: the budget lines, the pending raise, held shares and the read-only scorecard are the engine's figures", () => {
  const v = mb(AP("dry"));
  assert.deepStrictEqual(v.budget, [{label: "Budget", value: "₹1,00,000"}, {label: "At work", value: "₹2,000"}, {label: "Free", value: "₹98,000"}, {label: "One order at most", value: "₹20,000 (20% of the budget)"}, {label: "Approved today", value: "2"}]);
  assert.strictEqual(v.budgetNote, "Change the budget and the per-order limit on the current dashboard.");
  const r = mb(AP("dry_raise")).budget; assert.deepStrictEqual(r[r.length - 1], {label: "Raise waiting", value: "₹1,50,000 from 10:40 IST"});
  assert.deepStrictEqual(v.held, [{symbol: "SAMPLE-B", qty: "20", cost: "₹2,000"}]);
  assert.strictEqual(v.scorecard.word, "Not green yet"); assert.strictEqual(v.scorecard.rows.length, 4); assert.strictEqual(v.scorecard.note, "Switching real orders on stays on the current dashboard.");
  assert.deepStrictEqual(v.scorecard.rows[3], {name: "friction", ok: true, text: "no forward test account to check (nothing to trip)"});
  assert.strictEqual(mb(AP("live")).scorecard, null);
  const green = AP("dry"); green.approvals.data.scorecard.green = true; green.approvals.data.scorecard.criteria.forEach((c) => { c.ok = true; }); assert.strictEqual(mb(green).scorecard.word, "Green");
  const odd = AP("dry"); odd.approvals.data.budget = {budget: "100000", max_order: null, pending_raise: {amount: 5, effective_at: "soon"}}; odd.approvals.data.used = NaN; odd.approvals.data.positions = {"SAMPLE-X": {qty: "1", cost: null}};
  const ov = mb(odd); assert.ok(ov.budget.every((b) => typeof b.label === "string" && typeof b.value === "string" && !/NaN|undefined|null/.test(b.value))); assert.strictEqual(ov.budget[0].value, "Not available");
  assert.deepStrictEqual(ov.held, [{symbol: "SAMPLE-X", qty: "Not available", cost: "Not available"}]);
});
check("model: outcome of the four answers, and nothing unclear is ever 'refused'", () => {
  const o = ApprovalsModel.outcome;
  assert.deepStrictEqual(o({started: true}, null), {kind: "placing", text: "Placing the order. The result follows here and in your messages.", tone: "warning"});
  assert.deepStrictEqual(o(fxd("approve_started"), null).kind, "placing");
  const d = o(fxd("approve_done"), null); assert.strictEqual(d.kind, "done"); assert.strictEqual(d.text, "Confirmed: filled 12 × ₹250"); assert.strictEqual(d.tone, "profit");
  const e = FXD.approve_unreviewed.__error, r = o(null, {status: e.status, message: e.message}); assert.deepStrictEqual(r, {kind: "refused", text: e.message, tone: "loss"});
  const h = FXD.approve_halted.__error; assert.deepStrictEqual(o(null, {status: 403, message: h.message}), {kind: "refused", text: h.message, tone: "loss"});
  const U = {kind: "unknown", text: "The engine did not say whether the order went. This page is checking the offer and will not send it again.", tone: "warning"};
  assert.deepStrictEqual(o(null, {status: 0, message: "The engine did not answer in time."}), U); assert.deepStrictEqual(o(null, null), U); assert.deepStrictEqual(o(undefined, undefined), U);
  for (const err of [new Error("x"), "boom", 5, {}, {status: "400", message: "x"}, {status: NaN, message: "x"}, {status: 500, message: "boom"}, {status: 502, message: "bad gateway"}, {status: 504}, {status: 408, message: "slow"}, {status: 302, message: "moved"}]) assert.deepStrictEqual(o(null, err), U, JSON.stringify(err));   // the order may have gone: unknown, never refused
  for (const bad of [{}, {started: "true"}, {started: 1}, {started: false}, {started: false, offer: null}, {started: false, offer: "x"}, [], "x", 5, true]) assert.deepStrictEqual(o(bad, null), U, JSON.stringify(bad));
  assert.deepStrictEqual(o({started: true}, {status: 400, message: "no"}).kind, "refused");   // an error wins over an answer
  for (const m of [undefined, null, "", "  ", 5, {}]) assert.deepStrictEqual(o(null, {status: 400, message: m}), U, String(m));   // a refusal with no words is not a clear refusal
  assert.deepStrictEqual(o(null, {status: 429, message: "slow down"}).kind, "refused");
  const part = {started: false, offer: Object.assign(fxd("approve_done").offer, {filled: 5})}; assert.strictEqual(o(part, null).kind, "done"); assert.match(o(part, null).text, /part: 5 of 12/);
  const failed = {started: false, offer: Object.assign(fxd("approve_done").offer, {status: "failed", error: "X: y", filled: null})}; assert.strictEqual(o(failed, null).kind, "refused");
  const placed = {started: false, offer: Object.assign(fxd("approve_done").offer, {status: "placed", filled: null})}; assert.strictEqual(o(placed, null).kind, "placing");
  const weird = {started: false, offer: Object.assign(fxd("approve_done").offer, {status: "weird"})}; assert.strictEqual(o(weird, null).kind, "unknown");
});
check("model: the mode sentences and wording rules: never 'Paper trading only', never Execute, REAL in words", () => {
  const texts = [];
  for (const k of ["dry", "live", "auto", "dry_raise", "off"]) for (const st of ["state_live", "state_halted"]) {
    const v = mb(AP(k, st), NOW, L(rv(OPEN0, fxd("review_ok")))); texts.push(JSON.stringify(v));
    for (const o of v.offers) texts.push(JSON.stringify(ApprovalsModel.confirmation(o, fxd("review_ok"), fxd(k), NOW)));
  }
  const all = texts.join("\n"); assert.ok(!/Paper trading only/i.test(all)); assert.ok(!/execute|one.click/i.test(all)); assert.ok(!/NaN|undefined/.test(all));
  const src = fs.readFileSync(path.join(dir, "pages", "approvals-model.js"), "utf8");
  assert.ok(!/Paper trading only/i.test(src)); assert.ok(!/execut|one.click/i.test(src.replace(/status === "executing"|"executing"/g, "")), "no Execute wording");
  assert.ok(!/Date\.now|new Date\(\s*\)/.test(src), "the model never reads the clock"); assert.ok(!/localStorage|sessionStorage|fetch\(|XMLHttpRequest|\.post\(|innerHTML|Math\.random/.test(src));
  assert.ok(!/(qty|\.est_value|ref_price|price|cash|remaining|budget|cost|filled)\s*[*/+]\s*[\w.]*(qty|price|est_value|filled)/.test(src), "no arithmetic on money");
});
check("model: nothing in a hostile or broken answer throws, and every view keeps its shape", () => {
  const junk = [null, undefined, 0, 1, "x", [], {}, {on: true}, {on: true, mode: "dry", open: [null, 5, "x", [], {}, {id: {}}], recent: [null, 5, {status: {}}], positions: {a: 5, b: null, c: []}, budget: null, scorecard: "x"}, {on: true, mode: "dry", open: "x"},
    {on: true, mode: "dry", auto_trade: false, open: [{id: "d2e8c0a6b4f1", code: "D2E8", side: "buy", symbol: "<img src=x onerror=alert(1)>", qty: 1, ref_price: 1, est_value: 1, status: "pending", mode: "dry", expires_at: "2026-12-15T10:56:00+05:30", headline: {toString() { throw new Error("no"); }}}], recent: [], positions: {}}];
  for (const a of junk) for (const s of [res(fxd("state_live")), undefined, null, {ok: true, data: null}]) for (const lc of [undefined, null, 5, "x", {}, {reviews: null, busy: 5, unknown: "x"}, {reviews: {[OPEN0]: {at: NOW, answer: {get ok() { throw new Error("no"); }}}}}]) {
    let v; assert.doesNotThrow(() => { v = mb({approvals: a === undefined ? undefined : {ok: true, data: a}, state: s}, NOW, lc); }, JSON.stringify(a));
    assert.ok(["ready", "empty", "error"].includes(v.state)); assert.ok(Array.isArray(v.offers) && Array.isArray(v.recent) && Array.isArray(v.held) && Array.isArray(v.budget));
    for (const o of v.offers) { for (const k of ["review", "place", "reject"]) assert.ok(typeof o.actions[k].enabled === "boolean" && typeof o.actions[k].reason === "string", k); assert.ok(typeof o.status.word === "string"); }
  }
  assert.doesNotThrow(() => mb(undefined, undefined, undefined)); assert.doesNotThrow(() => mb(null, NOW, null)); assert.strictEqual(mb(undefined, NOW, null).state, "error");
  assert.doesNotThrow(() => ApprovalsModel.confirmation(null, null, null, NaN)); assert.doesNotThrow(() => ApprovalsModel.confirmation(undefined, undefined, undefined, undefined));
  const c = ApprovalsModel.confirmation(null, null, null, NaN); assert.ok(typeof c.typed === "string" && Dialog.model(c).canConfirm("") === false && Dialog.model(c).canConfirm("x") === false);   // a broken input never opens an unguarded dialog
});
check("model: the model keeps nothing and changes nothing it is given", () => {
  const raw = AP("dry"), local = L(rv(OPEN0, fxd("review_ok"))), a = JSON.stringify([raw, local]);
  mb(raw, NOW, local); mb(raw, NOW + 1e6, local); ApprovalsModel.confirmation(raw.approvals.data.open[0], local.reviews[OPEN0], raw.approvals.data, NOW);
  assert.strictEqual(JSON.stringify([raw, local]), a); assert.deepStrictEqual(Object.keys(ApprovalsModel).sort(), ["REVIEW_MAX_AGE_MS", "build", "confirmation", "outcome", "stillAllowed"]);
  assert.strictEqual(JSON.stringify(mb(raw, NOW, local)), JSON.stringify(mb(raw, NOW, local)));
});
check("model: a review entry works for confirmation both as the page's {at, answer} and as the bare answer, and the time shown is the page's record", () => {
  const raw = AP("dry"), o = raw.approvals.data.open[0], ans = fxd("review_ok");
  const withAt = ApprovalsModel.confirmation(o, {at: NOW - 30000, answer: ans}, raw.approvals.data, NOW), bare = ApprovalsModel.confirmation(o, ans, raw.approvals.data, NOW);
  assert.match(withAt.rows.find((r) => r.label === "Checks").value, /10:29 IST$/); assert.match(bare.rows.find((r) => r.label === "Checks").value, /time not known$/);
  assert.strictEqual(bare.rows.find((r) => r.label === "Price at review").value, "₹250 (time not known)");
});

// ---- fix round 1 -------------------------------------------------------------------------------------------------------------------
const U1 = {kind: "unknown", text: "The engine did not say whether the order went. This page is checking the offer and will not send it again.", tone: "warning"};
check("outcome: every refusal the engine can give Approve (built by the engine) is a true refusal, with its own words", () => {
  const all = FXD.approve_refusals, names = Object.keys(all);
  assert.ok(names.length >= 17, names.join());
  for (const name of names) { const e = all[name].__error; assert.strictEqual(e.status, 400, name); assert.deepStrictEqual(ApprovalsModel.outcome(null, {status: e.status, message: e.message}), {kind: "refused", text: e.message, tone: "loss"}, name + ": " + e.message); }
  for (const k of ["approve_unreviewed", "approve_halted"]) assert.strictEqual(ApprovalsModel.outcome(null, FXD[k].__error).kind, "refused", k);
  assert.ok(names.includes("buy_filter") && names.includes("day_brake") && names.includes("halted") && names.includes("cash"));
});
check("outcome: an exception after the order was claimed (the engine's 400 'PermissionError: ...') is Unknown, never refused", () => {
  const e = FXD.approve_exception.__error;
  assert.strictEqual(e.status, 400); assert.strictEqual(FXD.approve_exception_offer.status, "done"); assert.ok(FXD.approve_exception_offer.filled > 0);   // the engine really did fill it
  const r = ApprovalsModel.outcome(null, e);
  assert.deepStrictEqual(r, {kind: "unknown", text: "The engine hit an error while handling this order: " + e.message + ". It may have gone to Groww. This page is checking the offer and will not send it again.", tone: "warning"});
  for (const m of ["ValueError: x", "OSError: ", "KeyError: 'x'", "Halted: HALT is set since x", "json.decoder.JSONDecodeError: Expecting value", "_Odd_error: x", "TimeoutError: slow", "RuntimeError: practice account"])
    assert.strictEqual(ApprovalsModel.outcome(null, {status: 400, message: m}).kind, "unknown", m);
  for (const m of ["SAMPLE-A: circuit limit (invented)", "NIFTY: halted", "M&M: x", "GROWW_DDPI_CONFIRMED is not set: confirm DDPI in the Groww app first", "pre-market check failed: x", "day brake: the live account is down", "HALT is set since 15 Dec: refusing", "No such offer.", "AUTO_TRADE is on: approvals only work", "The market is closed: offers are valid only while it is open.", "₹100 free for ₹3,000", "the price moved 2.0%: ask"])
    assert.strictEqual(ApprovalsModel.outcome(null, {status: 400, message: m}).kind, "refused", m);
});
check("outcome: the page's record that is not a plain object fails closed: all three actions off with one reason", () => {
  const REASON = "This page's own record of actions could not be read.";
  const bad = [new Map(), new Set(), [], "x", 5, true, null, new (class Foo {})(), Object.create({inherited: 1})];
  for (const field of ["busy", "unknown", "reviews"]) for (const b of bad) {
    const local = L(rv(OPEN0, fxd("review_ok"))); local[field] = b;
    for (const o of mb(AP("dry"), NOW, local).offers) for (const k of ["review", "place", "reject"]) { assert.strictEqual(o.actions[k].enabled, false, field + String(b) + k); assert.strictEqual(o.actions[k].reason, REASON); }
  }
  assert.ok(mb(AP("dry"), NOW, L(rv(OPEN0, fxd("review_ok")), {busy: Object.create(null)})).offers[0].actions.place.enabled);   // a prototype-less plain object is fine
  assert.ok(mb(AP("dry"), NOW, {reviews: rv(OPEN0, fxd("review_ok"))}).offers[0].actions.place.enabled === true);                  // fields that are absent are just empty
  for (const nonlocal of [5, "x", [], new Map()]) for (const o of mb(AP("dry"), NOW, nonlocal).offers) for (const k of ["review", "place", "reject"]) assert.strictEqual(o.actions[k].enabled, false);
  assert.strictEqual(ApprovalsModel.stillAllowed(mb(AP("dry"), NOW, L({}, {busy: 5})), OPEN0).ok, false);
});
check("place: an Unknown entry anywhere, or an order that is executing in the engine's list, switches every other Place off", () => {
  const raw = AP("dry"), other = FXD.dry.open[1].id, local = L(rv(OPEN0, fxd("review_ok")), {unknown: {[other]: true}});
  const o = mb(raw, NOW, local).offers[0].actions; assert.strictEqual(o.place.enabled, false); assert.strictEqual(o.place.reason, "Another order is being placed. Wait for its answer."); assert.ok(o.review.enabled && o.reject.enabled);
  assert.strictEqual(mb(raw, NOW, L(rv(OPEN0, fxd("review_ok")), {unknown: {[other]: false}})).offers[0].actions.place.enabled, true);
  const ex = fxd("executing"); assert.deepStrictEqual(ex.recent.map((r) => r.status), ["executing"]);   // read from the engine while its order was inside place()
  const raw2 = {approvals: res(Object.assign(fxd("dry"), {recent: ex.recent})), state: res(fxd("state_live"))};
  const p = mb(raw2, NOW, L(rv(OPEN0, fxd("review_ok")))).offers[0].actions.place; assert.strictEqual(p.enabled, false); assert.strictEqual(p.reason, "Another order is being placed. Wait for its answer.");
  assert.strictEqual(mb(raw2, NOW, L(rv(OPEN0, fxd("review_ok")))).offers[0].actions.review.enabled, true);
  assert.strictEqual(mb(raw2, NOW, L(rv(OPEN0, fxd("review_ok")))).recent[0].status.word, "Submitted: placing");
});
check("model: both modes missing or unknown is never 'the same mode'", () => {
  for (const m of [undefined, null, "", "x", 5]) {
    const raw = AP("dry"); raw.approvals.data.mode = m; raw.approvals.data.open[0].mode = m;
    const v = mb(raw, NOW, L(rv(OPEN0, Object.assign(fxd("review_ok"), {})))), a = v.offers[0].actions;
    assert.strictEqual(a.place.enabled, false, String(m)); assert.strictEqual(a.review.enabled, false); assert.ok(v.blocked); assert.ok(a.reject.enabled);
    const ans = fxd("review_ok"); ans.offer.mode = m; raw.approvals.data.mode = "dry"; raw.approvals.data.open[0].mode = "dry";
    assert.strictEqual(okPlace(raw, NOW, L(rv(OPEN0, ans))).enabled, false, "review answer mode " + String(m));
  }
});
check("model: an unusable page clock gives the plain NO_CLOCK reason on Review and Place", () => {
  const v = ApprovalsModel.build(AP("dry"), NaN, L(rv(OPEN0, fxd("review_ok")))), a = v.offers[0].actions;
  assert.strictEqual(a.review.reason, "This page's clock is not known, so nothing can be reviewed or placed."); assert.strictEqual(a.place.reason, a.review.reason);
});
check("model: stillAllowed needs enabled to be exactly true", () => {
  for (const en of [1, "true", "yes", {}, [], null, undefined, 0, false]) assert.strictEqual(ApprovalsModel.stillAllowed({state: "ready", blocked: null, offers: [{id: OPEN0, actions: {place: {enabled: en, reason: "r"}}}]}, OPEN0).ok, false, String(en));
  assert.strictEqual(ApprovalsModel.stillAllowed({state: "ready", blocked: null, offers: [{id: OPEN0, actions: {place: {enabled: true, reason: ""}}}]}, OPEN0).ok, true);
});
check("model: the pending raise's time is formatted with the page's clock, not the real one, and the file never reads the clock", () => {
  const v = ApprovalsModel.build(AP("dry_raise"), NOW + 24 * 3600 * 1000, EMPTY()), last = v.budget[v.budget.length - 1];
  assert.match(last.value, /from 15 Dec, 10:40 IST$/);   // a day later than the raise: the date is shown (with the real clock it would differ)
  const src = fs.readFileSync(path.join(dir, "pages", "approvals-model.js"), "utf8").replace(/\/\/[^\n]*/g, "");
  assert.ok(!/Date\.now|new Date\(\s*\)/.test(src));
  let at = 0, calls = 0;
  while ((at = src.indexOf("F.ist(", at)) >= 0) {   // every F.ist call has a second argument
    let depth = 0, comma = false, i = at + 5; calls++;
    for (; i < src.length; i++) { const c = src[i]; if (c === "(") depth++; else if (c === ")") { depth--; if (depth === 0) break; } else if (c === "," && depth === 1) comma = true; }
    assert.ok(comma, "F.ist without now: " + src.slice(at, i + 1)); at = i;
  }
  assert.ok(calls >= 8, String(calls));
});
check("model: the engine's status words are all handled (the engine has no single list, so they are read from live_offers.py)", () => {
  const eng = fs.readFileSync(path.join(__dirname, "..", "trading_agent", "live_offers.py"), "utf8");
  const found = new Set(); let m;
  const re = /(?:status\s*=\s*|"status":\s*)"(\w+)"/g, re2 = /else "(\w+)"\s*$/gm;
  while ((m = re.exec(eng))) found.add(m[1]);
  while ((m = re2.exec(eng))) if (/"done" if/.test(eng.slice(Math.max(0, m.index - 200), m.index))) found.add(m[1]);
  assert.deepStrictEqual([...found].sort(), ["done", "executing", "expired", "failed", "pending", "placed", "rejected"]);
  for (const st of found) { const w = ApprovalsModel.build({approvals: res(Object.assign(fxd("dry"), {recent: [Object.assign({}, FXD.dry.recent[0], {status: st})]})), state: res(fxd("state_live"))}, NOW, EMPTY()).recent[0].status.word; assert.ok(!/^Unknown/.test(w), st + ": " + w); }
});

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
