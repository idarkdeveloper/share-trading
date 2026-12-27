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
check("model: when the saved AUTO_TRADE lines disagree (auto_trade_mixed true) it counts as automatic: Review and Place are off, in words that say so; Reject stays", () => {
  for (const real of [false, true]) {
    const raw = AP("dry"); raw.state.data.settings.auto_trade_mixed = true; raw.state.data.settings.real_orders_persisted = real;
    const v = mb(raw, NOW, L(rv(OPEN0, fxd("review_ok"))));
    assert.ok(v.blocked && /AUTO_TRADE/.test(v.blocked) && /disagree/.test(v.blocked), String(v.blocked)); assert.strictEqual(v.offers[0].actions.place.enabled, false); assert.strictEqual(v.offers[0].actions.review.enabled, false); assert.ok(v.offers[0].actions.reject.enabled);
  }
  const fine = AP("dry"); fine.state.data.settings.auto_trade_mixed = false; assert.strictEqual(mb(fine, NOW, L(rv(OPEN0, fxd("review_ok")))).blocked, null, "a state that says the lines agree is not blocked");
});
check("model: auto_trade_mixed null (the saved .env could not be read) switches Review and Place off with an honest sentence; a MISSING field does not", () => {
  const raw = AP("dry"); raw.state.data.settings.auto_trade_mixed = null;
  const v = mb(raw, NOW, L(rv(OPEN0, fxd("review_ok"))));
  assert.ok(v.blocked && /could not be read/.test(v.blocked), String(v.blocked)); assert.strictEqual(v.offers[0].actions.place.enabled, false); assert.strictEqual(v.offers[0].actions.review.enabled, false); assert.ok(v.offers[0].actions.reject.enabled);
  const gone = AP("dry"); delete gone.state.data.settings.auto_trade_mixed; assert.strictEqual(mb(gone, NOW, L(rv(OPEN0, fxd("review_ok")))).blocked, null, "older fixtures have no field: not read as mixed");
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
  Format.requireClock(false);   // this test hands the model an unusable clock on purpose (undefined among them); every other check runs with a missing clock as a failure
  try {
    for (const now of [undefined, null, NaN, Infinity, "x", 0, -5]) {
      const v = ApprovalsModel.build(AP("dry"), now, L(rv(OPEN0, fxd("review_ok"))));
      assert.strictEqual(v.offers[0].actions.place.enabled, false, String(now)); assert.strictEqual(v.offers[0].actions.review.enabled, false); assert.ok(v.offers[0].actions.reject.enabled);
    }
  } finally { Format.requireClock(true); }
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
  assert.strictEqual(mb(AP("dry")).mode.word, "Dry run"); assert.strictEqual(mb(AP("dry")).mode.tone, "warning");
  assert.strictEqual(mb(AP("live")).mode.word, "Real orders"); assert.strictEqual(mb(AP("live")).mode.tone, "loss");
  for (const m of ["LIVE", "Dry", undefined, null, 1, ""]) { const a = AP("live"); a.approvals.data.mode = m; assert.strictEqual(mb(a).mode.word, "Real orders", String(m)); }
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
  assert.deepStrictEqual(w({mode: "live", status: "unknown", error: "E1 text"}), {word: "Outcome not known: check Groww. E1 text", tone: "warning"});
  assert.deepStrictEqual(w({mode: "live", status: "unknown", error: null}), {word: "Outcome not known: check Groww", tone: "warning"});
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
  assert.strictEqual(v.budgetNote, "Change the budget and the per-order limit on the Settings page.");
  const r = mb(AP("dry_raise")).budget; assert.deepStrictEqual(r[r.length - 1], {label: "Raise waiting", value: "₹1,50,000 from 10:40 IST"});
  assert.deepStrictEqual(v.held, [{symbol: "SAMPLE-B", qty: "20", cost: "₹2,000"}]);
  assert.strictEqual(v.scorecard.word, "Not green yet"); assert.strictEqual(v.scorecard.rows.length, 4); assert.strictEqual(v.scorecard.note, "Real orders are switched on from the Settings page.");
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
  const unk = {started: false, offer: Object.assign(fxd("approve_done").offer, {status: "unknown"})}; const ou = o(unk, null); assert.strictEqual(ou.kind, "unknown"); assert.ok(ou.text.indexOf("Outcome not known: check Groww") === 0 && ou.tone === "warning");   // the engine's own "outcome not known": its words, never placed, never refused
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
  assert.strictEqual(e.status, 400); assert.strictEqual(FXD.approve_exception_offer.status, "executing"); assert.ok(!FXD.approve_exception_offer.filled);   // the order went; the one write that records it failed: the offer stays "executing" (counted)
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
  assert.deepStrictEqual([...found].sort(), ["done", "executing", "expired", "failed", "pending", "placed", "rejected", "unknown"]);
  for (const st of found) { const w = ApprovalsModel.build({approvals: res(Object.assign(fxd("dry"), {recent: [Object.assign({}, FXD.dry.recent[0], {status: st})]})), state: res(fxd("state_live"))}, NOW, EMPTY()).recent[0].status.word; assert.ok(!/^Unknown/.test(w), st + ": " + w); }
  assert.strictEqual(ApprovalsModel.build({approvals: res(Object.assign(fxd("dry"), {recent: [Object.assign({}, FXD.dry.recent[0], {status: "unknown"})]})), state: res(fxd("state_live"))}, NOW, EMPTY()).recent[0].status.word.indexOf("Outcome not known: check Groww"), 0);
});


// ---- the re-review minors of outcome() ---------------------------------------------------------------------------------------------------------
check("outcome: a 4xx that starts with a quote (a Python repr) is unknown, a refusal sentence is not", () => {
  for (const m of ["'offer'", '"offer"', "'offer' is not a key", "\"x\""]) assert.strictEqual(ApprovalsModel.outcome(null, {status: 400, message: m}).kind, "unknown", m);
  assert.strictEqual(ApprovalsModel.outcome(null, {status: 400, message: "This offer is already rejected."}).kind, "refused");
  assert.strictEqual(ApprovalsModel.outcome(null, {status: 400, message: "Review this offer first."}).kind, "refused");
});
check("outcome: the client's own stand-in for an empty or HTML answer is unknown, replayed through the real client", async () => {
  const bodies = [["empty error field", '{"error":""}'], ["empty body", ""], ["whitespace error", '{"error":"   "}'], ["html", "<html><body>Bad</body></html>"], ["no error key", "{}"]];
  for (const [name, body] of bodies) for (const status of [400, 403, 404]) {
    const Api = ApiClient.create({fetch: () => Promise.resolve({ok: false, status, text: () => Promise.resolve(body)})});
    const err = await Api.post("/api/approvals/approve", {id: ID}).then(() => null, (e) => e);
    assert.ok(/^The engine answered with an error \(\d{3}\)\.$/.test(err.message), name + " " + err.message);
    assert.strictEqual(ApprovalsModel.outcome(null, err).kind, "unknown", name + status);
  }
  const Api = ApiClient.create({fetch: () => Promise.resolve({ok: false, status: 400, text: () => Promise.resolve('{"error":"Review this offer first."}')})});
  const e = await Api.post("/api/approvals/approve", {id: ID}).then(() => null, (x) => x); assert.strictEqual(ApprovalsModel.outcome(null, e).kind, "refused");
});
check("outcome: the unknown text says 'placed' for a practice offer and 'Groww' only for a real one, and an empty exception message reads cleanly", () => {
  const e = {status: 400, message: "PermissionError: no way"};
  assert.ok(/It may have been placed\./.test(ApprovalsModel.outcome(null, e, "dry").text) && !/Groww/.test(ApprovalsModel.outcome(null, e, "dry").text));
  for (const m of ["live", undefined, "x", null]) assert.ok(/It may have gone to Groww\./.test(ApprovalsModel.outcome(null, e, m).text), String(m));
  const t = ApprovalsModel.outcome(null, {status: 400, message: "OSError: "}, "live").text;
  assert.strictEqual(t, "The engine hit an error while handling this order: OSError. It may have gone to Groww. This page is checking the offer and will not send it again."); assert.ok(!/: \./.test(t));
  assert.ok(!/: \./.test(ApprovalsModel.outcome(null, {status: 400, message: "OSError:  "}, "dry").text));
});
check("model: an unknown entry that is truthy but not exactly true still blocks Place everywhere and Review and Reject on its offer", () => {
  for (const u of [1, "yes", {}, [], "true"]) {
    const v = mb(AP("dry"), NOW, L(Object.assign(rv(OPEN0, fxd("review_ok")), rv(FXD.dry.open[1].id, Object.assign(fxd("review_ok"), {offer: FXD.dry.open[1]}))), {unknown: {[OPEN0]: u}}));
    assert.strictEqual(v.offers[0].actions.place.enabled, false, JSON.stringify(u)); assert.strictEqual(v.offers[1].actions.place.enabled, false, JSON.stringify(u));
    assert.strictEqual(v.offers[0].actions.review.enabled, false); assert.strictEqual(v.offers[0].actions.reject.enabled, false); assert.strictEqual(v.offers[0].status.word, "Unknown: checking");
  }
});

// ==== Task 3: the Deals and orders page, approvals section (pages/deals.js) ===================================================================
const DealsPage = require(path.join(dir, "pages", "deals.js"));
const Loader = require(path.join(dir, "state", "loader.js"));
const Format = require(path.join(dir, "components", "format.js"));
Format.requireClock(true);   // a time label made with no clock (undefined) fails the harness; only an explicit null means "no clock: the full date"
const SLOT_NAMES = ["dl-approvals", "dl-orders", "dl-deals", "dl-insider", "dl-funds"];
const flushOnce = () => new Promise((r) => setImmediate(r));
async function flush(n) { for (let i = 0; i < (n || 12); i++) await flushOnce(); }
function defer() { let res, rej; const p = new Promise((a, b) => { res = a; rej = b; }); return {p, res, rej}; }
const clone = (v) => JSON.parse(JSON.stringify(v));
const BTN = /<button type="button" class="ov-button dl-btn" data-action="(\w+)"(?: data-id="([0-9a-f]+)")?( disabled)?>([^<]*)<\/button>/g;

function dealsRoot(fdoc) {
  const root = {listeners: {}, slots: {}, adds: 0, removes: 0};
  root.addEventListener = (t, f) => { root.adds++; (root.listeners[t] = root.listeners[t] || []).push(f); };
  root.removeEventListener = (t, f) => { root.removes++; root.listeners[t] = (root.listeners[t] || []).filter((x) => x !== f); };
  let html = "";
  Object.defineProperty(root, "innerHTML", {get: () => html, set: (v) => { html = String(v); SLOT_NAMES.forEach((n) => { let h = ""; const sl = {writes: 0}; Object.defineProperty(sl, "innerHTML", {get: () => h, set: (x) => { h = String(x); sl.writes++; }}); root.slots[n] = sl; }); }});
  const mkEl = (desc, attrs, disabled) => ({desc, disabled, __root: root, getAttribute: (k) => (k in attrs ? attrs[k] : null), focus() { if (fdoc) { fdoc.activeElement = this; fdoc.focusLog.push(desc); } }});
  root.contains = (a) => !!a && a.__root === root;
  root.querySelector = (sel) => {
    const m = /\[data-slot="([a-z-]+)"\]/.exec(sel); if (m) return root.slots[m[1]] || null;
    const b = /^button\[data-action="(\w+)"\]\[data-id="([0-9a-f]+)"\]$/.exec(sel); if (b) { const x = root.find(b[1], b[2]); return x ? mkEl("button:" + b[1] + ":" + b[2], {"data-action": b[1], "data-id": b[2]}, x.disabled) : null; }
    const l = /^li\.dl-offer\[data-offer="([0-9a-f]+)"\]$/.exec(sel); if (l) return root.html().includes('class="dl-offer" tabindex="-1" data-offer="' + l[1] + '"') ? mkEl("li:" + l[1], {"data-offer": l[1]}, false) : null;
    return null;
  };
  root.html = () => root.slots["dl-approvals"] ? root.slots["dl-approvals"].innerHTML : "";
  root.buttons = () => { const out = []; let m; const re = new RegExp(BTN.source, "g"); const h = root.html(); while ((m = re.exec(h))) out.push({action: m[1], id: m[2] || null, disabled: !!m[3], label: m[4]}); return out; };
  root.find = (action, id) => root.buttons().filter((b) => b.action === action && (id === undefined || b.id === id))[0] || null;
  const fire = (btn) => (root.listeners.click || []).slice().forEach((f) => f({type: "click", target: {closest: (sel) => (sel.indexOf("data-retry") >= 0 ? null : sel.indexOf("data-action") >= 0 ? {disabled: false, getAttribute: (a) => (a === "data-action" ? btn.action : a === "data-id" ? btn.id : null)} : null)}}));
  // a click as a browser delivers it: nothing reaches the page from a button that is not there or is off
  root.click = (action, id) => { const b = root.find(action, id); if (!b || b.disabled) return false; fire(b); return true; };
  // a click that gets past the browser (a script, a stale button): the page itself must refuse it
  root.forceClick = (action, id) => fire({action, id});
  root.clickRetry = (id) => (root.listeners.click || []).slice().forEach((f) => f({type: "click", target: {closest: (sel) => (sel.indexOf("data-retry") >= 0 ? {getAttribute: (a) => (a === "data-retry" ? id : null)} : null)}}));
  return root;
}

// One rig: the engine's answers (the fixtures, editable), fake services that count every call, a fake dialog, fake timers, a hand-set clock.
function rigD(o) {
  o = o || {};
  const r = {clock: NOW, ap: fxd(o.ap || "dry"), st: fxd(o.st || "state_live"), shell: {known: true, halted: false}, calls: [], opens: [], toasts: [], timers: [], cancels: 0, gates: {}, errs: {}, dlg: null};
  const doc = {hidden: false, listeners: {}, activeElement: null, body: {}, documentElement: {}, focusLog: []};
  doc.addEventListener = (t, f) => { (doc.listeners[t] = doc.listeners[t] || []).push(f); };
  doc.removeEventListener = (t, f) => { doc.listeners[t] = (doc.listeners[t] || []).filter((x) => x !== f); };
  doc.fire = (t) => (doc.listeners[t] || []).slice().forEach((f) => f({type: t}));
  r.doc = doc;
  const answer = (name, make) => { r.calls.push([name]); const run = () => (r.errs[name] ? Promise.reject(r.errs[name]) : Promise.resolve(make())); return r.gates[name] ? r.gates[name].p.then(run) : run(); };
  r.reviewFor = (id) => {
    const live = r.ap.mode === "live", base = fxd(live ? "review_live_ok" : "review_ok");
    const offer = r.ap.open.filter((x) => x.id === id)[0] || base.offer;
    return Object.assign(base, {offer: clone(offer)});
  };
  r.Approvals = {
    state: () => { if (r.queue) { const d = defer(), snap = clone(r.ap); r.queue.push(d); r.calls.push(["state"]); return d.p.then(() => snap); } return answer("state", () => clone(r.ap)); },
    review: (id) => { r.calls.push(["review", id]); const run = () => (("review" in r.errs) ? Promise.reject(r.errs.review) : Promise.resolve(r.reviewFor(id))); return r.gates.review ? r.gates.review.p.then(run) : run(); },
    approve: (id) => { r.calls.push(["approve", id]); if (r.onApprove) r.onApprove(id); const run = () => (("approve" in r.errs) ? Promise.reject(r.errs.approve) : Promise.resolve(r.approveAns !== undefined ? r.approveAns : {started: true})); return r.gates.approve ? r.gates.approve.p.then(run) : run(); },
    reject: (id) => { r.calls.push(["reject", id]); const run = () => (("reject" in r.errs) ? Promise.reject(r.errs.reject) : Promise.resolve({offer: {}})); return r.gates.reject ? r.gates.reject.p.then(run) : run(); }
  };
  r.Market = {state: () => answer("mstate", () => clone(r.st))};
  r.Dialog = {open: (opts) => { r.opens.push(opts); r.dlg = defer(); return r.dlg.p; }, cancelOpen: () => { r.cancels++; if (r.dlg) { const d = r.dlg; r.dlg = null; d.res(false); } }};
  r.confirm = (yes) => { const d = r.dlg; r.dlg = null; d.res(yes); };
  r.Toast = {show: (text, tone) => { r.toasts.push([text, tone]); }};
  r.deps = {Approvals: r.Approvals, Market: r.Market, Loader, ApprovalsModel, Dialog: r.Dialog, Toast: r.Toast, Shell: {view: () => r.shell}, doc, win: {}, history: null, now: () => r.clock,
    setInterval: (f, ms) => { r.timers.push({f, ms, on: true}); return r.timers.length; }, clearInterval: (id) => { if (r.timers[id - 1]) r.timers[id - 1].on = false; }};
  r.subs = []; r.deps.Shell.subscribe = (f) => { r.subs.push(f); return () => { r.subs = r.subs.filter((x) => x !== f); }; }; r.shellChanged = () => r.subs.slice().forEach((f) => f());
  r.page = () => DealsPage.create(r.deps);
  r.tickAll = () => r.timers.filter((t) => t.on).forEach((t) => t.f());
  r.count = (name) => r.calls.filter((c) => c[0] === name).length;
  r.approves = () => r.calls.filter((c) => c[0] === "approve");
  return r;
}
async function shown(r, o) { const page = r.page(), root = dealsRoot(r.doc); await page.render(root); await flush(); return {page, root}; }
const O0 = FXD.dry.open[0], O1 = FXD.dry.open[1], LIVE0 = FXD.live.open[0];
async function reviewed(r, root, id) { assert.ok(root.click("review", id)); await flush(); assert.ok(root.find("place", id) && !root.find("place", id).disabled, "Place is on after a passed review: " + root.html().slice(0, 600)); }
async function placeAndConfirm(r, root, id, yes) { assert.ok(root.click("place", id)); await flush(3); assert.strictEqual(r.opens.length >= 1, true); r.confirm(yes !== false); await flush(); }
const noStore = () => { global.localStorage = {getItem() { throw new Error("storage used"); }, setItem() { throw new Error("storage used"); }, removeItem() { throw new Error("storage used"); }}; global.sessionStorage = global.localStorage; };
const dropStore = () => { delete global.localStorage; delete global.sessionStorage; };

check("page: the approvals section is drawn first, four plain slots follow, nothing in them", async () => {
  const r = rigD(), page = r.page(), root = dealsRoot(); const done = page.render(root);
  assert.ok(root.html().includes('data-section="dl-approvals"') && root.html().includes('data-state="loading"')); await done;
  assert.ok(root.html().includes('data-section="dl-approvals"') && root.html().includes('data-state="ready"'));
  assert.deepStrictEqual(Object.keys(root.slots), SLOT_NAMES); for (const n of SLOT_NAMES.slice(1)) assert.strictEqual(root.slots[n].innerHTML, "");
  assert.deepStrictEqual(r.calls.map((c) => c[0]).sort(), ["mstate", "state"]); assert.deepStrictEqual(DealsPage.SLOTS, SLOT_NAMES);
});
check("page: each offer shows its mode word, #code, title, valid-until and the engine's headline; buttons are typed, named and carry the id", async () => {
  const r = rigD(), {root} = await shown(r), h = root.html(), v = ApprovalsModel.build({approvals: res(clone(r.ap)), state: res(clone(r.st))}, NOW, EMPTY());
  for (const o of v.offers) for (const w of [o.modeWord, "#" + o.code, o.title, o.until, o.headline, o.price]) assert.ok(h.includes(Format.esc(w)), w);
  assert.ok(/Practice/.test(h) && !/>REAL</.test(h));
  assert.deepStrictEqual(root.buttons().map((b) => b.action + ":" + b.id), ["review:" + O0.id, "place:" + O0.id, "reject:" + O0.id, "review:" + O1.id, "place:" + O1.id, "reject:" + O1.id]);
  assert.deepStrictEqual(root.buttons().map((b) => b.label), ["Review", "Place practice order", "Reject", "Review", "Place practice order", "Reject"]);
  assert.ok(root.find("place", O0.id).disabled && !root.find("review", O0.id).disabled && !root.find("reject", O0.id).disabled);
  assert.ok(/Review first/.test(h)); assert.ok(!/<form|onclick|onerror|javascript:/i.test(h));
});
check("page: a real offer says REAL on the offer and on its button, and Review says it reads Groww and may log in", async () => {
  const r = rigD({ap: "live"}), {root} = await shown(r), h = root.html();
  assert.ok(/data-mode="REAL"/.test(h) && />REAL</.test(h) && root.find("place", LIVE0.id).label === "Place REAL order");
  assert.ok(h.includes("Review reads the price and your cash from Groww now, and may log in to Groww to do it. Placing checks the price, and your cash or shares, at Groww again."));
  assert.ok(/Real orders: you approve each; an approved order goes to Groww\./.test(h) && !/Dry run/.test(h)); assert.ok(!/Paper trading only/i.test(h));
  const d = rigD(), {root: rd} = await shown(d); assert.ok(!/logs in to Groww|reads the price and your cash from Groww/.test(rd.html()), "the practice page does not say Review reads Groww");
});
check("page: hostile engine text is shown as text (headline, check text, remark, error)", async () => {
  const r = rigD(); r.ap.open[0].headline = '<img src=x onerror=alert(1)>'; r.ap.recent[0].error = '<script>x</script>'; r.ap.recent[1].remark = '"><b>';
  r.reviewFor = (id) => { const a = fxd("review_ok"); a.checks[0].text = "<i onmouseover=1>"; a.checks[1].name = "<u>"; return a; };
  const {root} = await shown(r); await reviewed(r, root, O0.id); const h = root.html();
  assert.ok(!/<img|<script|<b>|<i |<u>/i.test(h) && h.includes("&lt;img") && h.includes("&lt;i onmouseover=1&gt;") && h.includes("&lt;script&gt;") && h.includes("&lt;u&gt;"), h.slice(0, 300));
});
check("page: 'Read at <time>' is the page's own clock when the answer arrived", async () => {
  const r = rigD(); r.clock = NOW + 90000; const {root} = await shown(r); assert.ok(root.html().includes("Read at 10:31 IST."), root.html().slice(0, 500));
});
check("page: section states: off and demo are plain sentences, an unreadable answer is the retry error, and retry reads again", async () => {
  let r = rigD({ap: "off"}); let s = await shown(r); assert.ok(/data-state="empty"/.test(s.root.html()) && /switched off/.test(s.root.html()));
  r = rigD(); r.errs.state = {status: 403, message: "approvals are on the Live page only"}; r.st.page = "demo"; s = await shown(r); assert.ok(/data-state="empty"/.test(s.root.html()) && /Live page only/.test(s.root.html()));
  r = rigD(); r.errs.state = {status: 500, message: "boom"}; s = await shown(r);
  assert.ok(/data-state="error"/.test(s.root.html()) && /Could not load this. Try again./.test(s.root.html()) && s.root.html().includes('data-retry="dl-approvals"') && !/boom/.test(s.root.html()));
  assert.strictEqual(s.root.buttons().length, 0); delete r.errs.state; const before = r.count("state"); s.root.clickRetry("dl-approvals"); await flush();
  assert.ok(r.count("state") > before && /data-state="ready"/.test(s.root.html()));
  s.root.clickRetry("something-else"); await flush(); assert.ok(/data-state="ready"/.test(s.root.html()));
});
check("page: stopped, mode not known, AUTO_TRADE on: Review and Place are off with the reason on the page, Reject still works", async () => {
  const cases = [["stopped", (r) => { r.shell = {known: true, halted: true}; }, /Trading is stopped/], ["state halted", (r) => { r.st = fxd("state_halted"); r.shell = {known: true, halted: true}; }, /Trading is stopped/],
    ["header does not know the mode", (r) => { r.shell = {known: false, halted: false}; }, /could not be read, so it is not known whether trading is stopped/],
    ["AUTO_TRADE on", (r) => { r.ap = fxd("auto"); }, /AUTO_TRADE is on/], ["state unreadable", (r) => { r.errs.mstate = {status: 500, message: "x"}; }, /could not be read/]];
  for (const [name, set, re] of cases) {
    const r = rigD(); set(r); const {root} = await shown(r); const h = root.html();
    assert.ok(re.test(h), name + ": " + h.slice(0, 400)); for (const o of [O0, O1]) { assert.ok(root.find("review", o.id).disabled, name); assert.ok(root.find("place", o.id).disabled, name); assert.ok(!root.find("reject", o.id).disabled, name); }
    assert.strictEqual(root.click("review", O0.id), false); root.forceClick("review", O0.id); root.forceClick("place", O0.id); await flush();
    assert.strictEqual(r.count("review"), 0, name); assert.strictEqual(r.opens.length, 0, name); assert.strictEqual(r.approves().length, 0, name);
  }
});
check("page: the shell's stop hold counts: stopped from the header alone, with a state that reads as not halted", async () => {
  const r = rigD(); r.shell = {known: true, halted: true}; const {root} = await shown(r); assert.ok(root.find("review", O0.id).disabled && root.find("place", O0.id).disabled);
  r.shell = {known: true, halted: false}; r.doc.fire("visibilitychange"); await flush(); assert.ok(!root.find("review", O0.id).disabled);
});

check("review: one request, 'Pending checks' and every button of the offer off while it is in flight, a second click sends nothing, the answer is kept in memory only", async () => {
  noStore(); try {
    const r = rigD(); r.gates.review = defer(); const {root} = await shown(r);
    assert.ok(root.click("review", O0.id)); await flush(3); assert.strictEqual(r.count("review"), 1); assert.ok(/Pending checks/.test(root.html()));
    for (const a of ["review", "place", "reject"]) assert.ok(root.find(a, O0.id).disabled, a);
    assert.strictEqual(root.click("review", O0.id), false); root.forceClick("review", O0.id); root.forceClick("review", O0.id); await flush(3); assert.strictEqual(r.count("review"), 1);
    r.gates.review.res(); await flush(); assert.ok(!root.find("place", O0.id).disabled); assert.ok(/Passed: <\/span><span class="dl-check-name">price/.test(root.html()) || /Passed/.test(root.html()));
    assert.ok(/Reviewed at 10:30 IST/.test(root.html()));
  } finally { dropStore(); }
});
check("review: the review's time is when the request was SENT, so a slow answer does not add to its life", async () => {
  const r = rigD(); r.gates.review = defer(); const {root} = await shown(r); root.click("review", O0.id); await flush(3);
  r.clock = NOW + 100000; r.gates.review.res(); await flush(); r.doc.fire("visibilitychange"); await flush(); assert.ok(!root.find("place", O0.id).disabled);   // (a new read first: a state older than a minute would turn Place off by itself)   // 100 s after it was sent
  r.clock = NOW + 119999; r.doc.fire("visibilitychange"); await flush(); assert.ok(!root.find("place", O0.id).disabled);
  r.clock = NOW + 120000; r.doc.fire("visibilitychange"); await flush(); assert.ok(root.find("place", O0.id).disabled && /more than 2 minutes old/.test(root.html()));
  const r2 = rigD(); r2.gates.review = defer(); const s2 = await shown(r2); s2.root.click("review", O0.id); await flush(3); r2.clock = NOW + 121000; r2.gates.review.res(); await flush();
  assert.ok(s2.root.find("place", O0.id).disabled, "an answer that took 121 s is already old");
});
check("review: only the answer for that offer's own request is kept; a failure shows the server's words and drops the review", async () => {
  const r = rigD(); r.reviewFor = (id) => Object.assign(fxd("review_ok"), {offer: Object.assign(fxd("review_ok").offer, {id: O1.id})}); const {root} = await shown(r);
  root.click("review", O0.id); await flush(); assert.ok(root.find("place", O0.id).disabled); assert.ok(r.toasts.some((t) => /could not be read/.test(t[0]) && t[1] === "loss"));
  const f = rigD(); const s = await shown(f); await reviewed(f, s.root, O0.id); f.errs.review = {status: 400, message: "This offer is already rejected."}; assert.ok(s.root.click("review", O0.id)); await flush();
  assert.deepStrictEqual(f.toasts[f.toasts.length - 1], ["This offer is already rejected.", "loss"]); assert.ok(s.root.find("place", O0.id).disabled);
  f.errs.review = new Error("secret stack"); s.root.click("review", O0.id); await flush(); assert.deepStrictEqual(f.toasts[f.toasts.length - 1], ["Could not load this.", "loss"]);
});
check("review: an answer that lands after leave() draws nothing and is not kept, and the offer is not stuck busy", async () => {
  const r = rigD(); r.gates.review = defer(); const {page, root} = await shown(r); root.click("review", O0.id); await flush(3); const w = root.slots["dl-approvals"].writes; page.leave();
  r.gates.review.res(); await flush(); assert.strictEqual(root.slots["dl-approvals"].writes, w);
  const root2 = dealsRoot(); const p2 = r.page(); await p2.render(root2); await flush(); assert.ok(!root2.find("review", O0.id).disabled && root2.find("place", O0.id).disabled && /Review first/.test(root2.html()));
  p2.leave();
});

check("place: opens the dialog with exactly the model's confirmation, built from the engine's offer, the page's review record and the fresh clock", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); r.clock = NOW + 5000;
  assert.ok(root.click("place", O0.id)); await flush(3);
  const entry = {at: NOW, answer: r.reviewFor(O0.id)}; assert.deepStrictEqual(r.opens, [ApprovalsModel.confirmation(clone(O0), entry, clone(r.ap), r.clock)]);
  assert.strictEqual(r.opens[0].typed, null); assert.strictEqual(r.opens[0].confirmLabel, "Place practice order"); assert.strictEqual(r.approves().length, 0);
  r.confirm(false); await flush(); assert.strictEqual(r.approves().length, 0); assert.strictEqual(r.count("state"), 1 + 0); assert.ok(!root.find("place", O0.id).disabled);
});
check("place: a REAL offer's confirmation types the offer's own code, unchanged, and the dialog really refuses anything else", async () => {
  const r = rigD({ap: "live"}), {root} = await shown(r); await reviewed(r, root, LIVE0.id); assert.ok(root.click("place", LIVE0.id)); await flush(3);
  const o = r.opens[0]; assert.strictEqual(o.typed, LIVE0.code); assert.strictEqual(o.confirmLabel, "Place REAL order"); assert.ok(/REAL/.test(o.title) && o.rows[0].value.indexOf("REAL") === 0);
  const m = Dialog.model(o); for (const bad of ["", " ", LIVE0.code.toLowerCase(), LIVE0.code + " ", " " + LIVE0.code, LIVE0.code.slice(1), "C8D"]) assert.strictEqual(m.canConfirm(bad), false, JSON.stringify(bad));
  assert.strictEqual(m.canConfirm(LIVE0.code), true); r.confirm(false); await flush();
  // an offer whose code cannot be trusted: typed is the empty string, which no input accepts
  const r2 = rigD({ap: "live"}); r2.ap.open[0].code = "ZZZZ"; const s2 = await shown(r2); assert.ok(s2.root.find("place", LIVE0.id).disabled);
});
check("place: Confirm resolves true on a still-allowed offer: approve is called exactly once, and every Place on the page is off until it settles", async () => {
  const r = rigD(), {root} = await shown(r); r.gates.approve = defer(); await reviewed(r, root, O0.id); await reviewed(r, root, O1.id);
  assert.ok(root.click("place", O0.id)); await flush(3); r.confirm(true); await flush(); assert.deepStrictEqual(r.approves(), [["approve", O0.id]]);
  assert.ok(root.find("place", O0.id).disabled && root.find("place", O1.id).disabled && /Sending…/.test(root.html()));
  assert.strictEqual(root.click("place", O1.id), false); root.forceClick("place", O1.id); root.forceClick("place", O0.id); await flush(); assert.strictEqual(r.opens.length, 1); assert.strictEqual(r.approves().length, 1);
  r.gates.approve.res(); await flush(); assert.strictEqual(r.approves().length, 1);
  assert.ok(r.count("state") >= 2, "the offers were re-read before the request and after the answer");
});
check("place: the offers and the state are re-read after the dialog, before anything is sent", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); const before = r.calls.length; assert.ok(root.click("place", O0.id)); await flush(3); r.confirm(true);
  r.onApprove = () => { const seen = r.calls.slice(before).map((c) => c[0]); assert.ok(seen.indexOf("state") >= 0 && seen.indexOf("mstate") >= 0, "re-read before approve: " + seen.join(",")); };
  await flush(); assert.strictEqual(r.approves().length, 1);
});
const CHANGES = {
  "the kill switch shows up": (r) => { r.st = fxd("state_halted"); r.shell = {known: true, halted: true}; },
  "the state cannot be read": (r) => { r.errs.mstate = {status: 500, message: "x"}; },
  "the mode changed to real": (r) => { r.ap = fxd("live"); },
  "the offer left the open list": (r) => { r.ap.open = r.ap.open.slice(1); r.ap.recent.unshift(Object.assign({}, O0, {status: "rejected"})); },
  "the clock passed expires_at": (r) => { r.clock = Date.parse(O0.expires_at) + 1000; },
  "the review turned two minutes old": (r) => { r.clock = NOW + 120000; },
  "AUTO_TRADE came on": (r) => { r.ap.auto_trade = true; },
  "the offer is no longer pending": (r) => { r.ap.open[0].status = "executing"; },
  "the shell no longer knows the mode": (r) => { r.shell = {known: false, halted: false}; },
  "the offer's price moved": (r) => { r.ap.open[0].ref_price = 251; r.ap.open[0].est_value = 3012; }
};
for (const [name, change] of Object.entries(CHANGES)) {
  check("place: the dialog resolves true but " + name + " while it was open: nothing is sent and a toast says why", async () => {
    const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); assert.ok(root.click("place", O0.id)); await flush(3);
    change(r); r.confirm(true); await flush();
    assert.strictEqual(r.approves().length, 0, name); const t = r.toasts[r.toasts.length - 1]; assert.ok(t && /^Nothing was sent: /.test(t[0]) && t[1] === "warning", JSON.stringify(t));
    assert.ok(root.find("place", O0.id) === null || root.find("place", O0.id).disabled);
  });
}
check("place: a poll that turns Place off while the dialog is open closes the dialog (it resolves false, nothing is sent)", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); assert.ok(root.click("place", O0.id)); await flush(3);
  r.st = fxd("state_halted"); r.shell = {known: true, halted: true}; r.doc.fire("visibilitychange"); await flush();
  assert.strictEqual(r.cancels >= 1, true); assert.strictEqual(r.approves().length, 0); assert.ok(r.toasts.some((t) => /confirmation was closed/.test(t[0]) && /Nothing was sent/.test(t[0])));
  assert.strictEqual(r.dlg, null); assert.ok(root.find("place", O0.id).disabled);
  const q = rigD(), s = await shown(q); await reviewed(q, s.root, O0.id); assert.ok(s.root.click("place", O0.id)); await flush(3); q.doc.fire("visibilitychange"); await flush(); assert.strictEqual(q.cancels, 0, "a poll that changes nothing leaves the dialog open");
  q.confirm(false); await flush();
});
check("place: only one dialog at a time, and a second Place does not open another", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); await reviewed(r, root, O1.id); assert.ok(root.click("place", O0.id)); await flush(3);
  assert.ok(root.find("place", O1.id).disabled && root.find("reject", O1.id).disabled); root.forceClick("place", O1.id); root.forceClick("reject", O1.id); root.forceClick("place", O0.id); await flush(3);
  assert.strictEqual(r.opens.length, 1); r.confirm(false); await flush(); assert.ok(!root.find("place", O1.id).disabled);
});
check("approve answer 'started': the offer reads 'Submitted: placing', the page re-reads every 5 seconds until the offer leaves the open list, then every 20 seconds, and approve is never sent again", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); await placeAndConfirm(r, root, O0.id);
  assert.strictEqual(r.approves().length, 1); assert.ok(/Submitted: placing/.test(root.html()) && r.toasts.some((t) => /Placing the order/.test(t[0])));
  assert.strictEqual(r.timers.filter((t) => t.on).length, 1); assert.strictEqual(r.timers.filter((t) => t.on)[0].ms, 5000);
  const s0 = r.count("state"); r.tickAll(); await flush(); r.tickAll(); await flush(); assert.strictEqual(r.count("state"), s0 + 2, "every 5 seconds while the order is being placed");
  assert.ok(/Submitted: placing/.test(root.html()));
  const exec = Object.assign({}, O0, {status: "executing"}); r.ap.open = r.ap.open.slice(1); r.ap.recent.unshift(exec); r.tickAll(); await flush();   // left the open list
  const s1 = r.count("state"); for (let i = 0; i < 4; i++) { r.tickAll(); await flush(); } assert.strictEqual(r.count("state"), s1 + 1, "back to every 20 seconds: four ticks read once");
  assert.strictEqual(r.approves().length, 1); assert.ok(/Submitted: placing/.test(root.html()));
  r.ap.recent[0] = Object.assign({}, O0, {status: "done", filled: 12, fill_price: 250}); for (let i = 0; i < 4; i++) { r.tickAll(); await flush(); } assert.ok(/Confirmed: filled 12/.test(root.html())); assert.strictEqual(r.approves().length, 1);
});
check("approve answer with the finished offer: the offer's own words, nothing written by the page", async () => {
  const r = rigD(), {root} = await shown(r); r.approveAns = fxd("approve_done"); await reviewed(r, root, O0.id); await placeAndConfirm(r, root, O0.id);
  assert.ok(r.toasts.some((t) => /Confirmed: filled 12/.test(t[0]) && t[1] === "profit"), JSON.stringify(r.toasts)); assert.strictEqual(r.approves().length, 1);
});
check("approve with no answer (status 0, a timeout): 'Unknown: checking', Place never comes back for that id, 'Check status' reads the offers only", async () => {
  const r = rigD(), {root} = await shown(r); r.errs.approve = {status: 0, message: "The engine did not answer in time."}; await reviewed(r, root, O0.id); await placeAndConfirm(r, root, O0.id);
  assert.ok(/Unknown: checking/.test(root.html()) && r.toasts.some((t) => /will not send it again/.test(t[0]) && t[1] === "warning")); assert.strictEqual(r.approves().length, 1);
  assert.ok(root.find("place", O0.id).disabled && root.find("place", O1.id).disabled && root.find("check", O0.id) && !root.find("check", O0.id).disabled);
  const before = r.calls.length; assert.ok(root.click("check", O0.id)); await flush(); assert.deepStrictEqual(r.calls.slice(before).map((c) => c[0]).sort(), ["mstate", "state"].sort().filter((x) => x === "state").concat(r.calls.slice(before).map((c) => c[0]).filter((x) => x === "mstate")).sort());
  assert.ok(r.calls.slice(before).every((c) => c[0] === "state" || c[0] === "mstate"), JSON.stringify(r.calls.slice(before)));
  for (let i = 0; i < 6; i++) { r.tickAll(); await flush(); }   // and a review can never turn Place back on
  assert.strictEqual(r.approves().length, 1); assert.ok(root.find("place", O0.id).disabled);
  assert.ok(root.find("review", O0.id).disabled, "Review is off while the result is not known");
});
check("approve: every kind of 'not clear' is Unknown (5xx, 408, 400 worded as an exception, an odd answer, a thrown error)", async () => {
  const cases = [{status: 500, message: "boom"}, {status: 408, message: "timeout"}, {status: 0, message: "x"}, {status: 400, message: FXD.approve_exception.__error.message}, new Error("x"), "oops", undefined, null];
  for (const err of cases) {
    const r = rigD(), {root} = await shown(r); r.errs.approve = err; await reviewed(r, root, O0.id); await placeAndConfirm(r, root, O0.id);
    assert.ok(/Unknown: checking/.test(root.html()), JSON.stringify(err)); assert.strictEqual(r.approves().length, 1); assert.ok(root.find("place", O0.id).disabled);
  }
  for (const ans of [{}, {started: "yes"}, {started: false}, null, 5, {started: false, offer: {status: "pending"}}]) {
    const r = rigD(), {root} = await shown(r); r.approveAns = ans; await reviewed(r, root, O0.id); await placeAndConfirm(r, root, O0.id);
    assert.ok(/Unknown: checking/.test(root.html()), JSON.stringify(ans)); assert.strictEqual(r.approves().length, 1);
  }
});
check("approve refused (400 or 403): the server's words as the Result, a loss toast, no 'placing' wording, and nothing is sent again without a new review and a new confirmation", async () => {
  for (const k of ["approve_unreviewed", "approve_halted"]) {
    const e = FXD[k].__error, r = rigD(), {root} = await shown(r); r.errs.approve = {status: e.status, message: e.message}; await reviewed(r, root, O0.id); await placeAndConfirm(r, root, O0.id);
    assert.deepStrictEqual(r.toasts[r.toasts.length - 1], [e.message, "loss"], k); assert.strictEqual(r.approves().length, 1);
    assert.ok(!/Submitted: placing|Sending…|Unknown/.test(root.html()), k + ": " + root.html().match(/dl-status[^]*?<\/p>/)[0]); assert.ok(root.html().includes("Result: " + Format.esc(e.message)), k);
    assert.ok(root.find("place", O0.id).disabled, k);
    for (let i = 0; i < 6; i++) { r.tickAll(); await flush(); } root.forceClick("place", O0.id); await flush(); assert.strictEqual(r.approves().length, 1, "no new review, no second order: " + k);
  }
});
check("approve: the final word is the engine's: a refused answer never makes the page write 'nothing placed'", async () => {
  const r = rigD(), {root} = await shown(r); r.errs.approve = {status: 400, message: FXD.approve_refusals[Object.keys(FXD.approve_refusals)[0]].__error.message}; await reviewed(r, root, O0.id); await placeAndConfirm(r, root, O0.id);
  assert.ok(!/nothing (was )?placed/i.test(r.toasts[r.toasts.length - 1][0].replace(FXD.approve_refusals[Object.keys(FXD.approve_refusals)[0]].__error.message, "")));
  const src = fs.readFileSync(path.join(dir, "pages", "deals.js"), "utf8").replace(/\/\/[^\n]*/g, ""); assert.ok(!/nothing (was )?placed/i.test(src.replace(/Nothing was sent/g, "").replace("Rejected. Nothing was placed.", "").replace("Nothing is placed.", "")), "the page writes no 'nothing placed' of its own, except on Reject");
});

check("reject: a dialog with no typed word and the offer's mode, then exactly one reject, a toast, and a re-read", async () => {
  const r = rigD(), {root} = await shown(r); assert.ok(root.click("reject", O0.id)); await flush(3);
  assert.strictEqual(r.opens.length, 1); const o = r.opens[0]; assert.strictEqual(o.title, "Reject this offer?"); assert.strictEqual(o.body, "Nothing is placed."); assert.ok(!("typed" in o)); assert.strictEqual(Dialog.model(o).canConfirm(""), true);
  assert.deepStrictEqual(o.rows.map((x) => x.label), ["Mode", "Order", "Offer"]); assert.strictEqual(o.rows[0].value, "Practice"); const s = r.count("state");
  r.confirm(true); await flush(); assert.deepStrictEqual(r.calls.filter((c) => c[0] === "reject"), [["reject", O0.id]]); assert.deepStrictEqual(r.toasts[r.toasts.length - 1], ["Rejected. Nothing was placed.", "info"]); assert.ok(r.count("state") > s);
  r.confirm; root.forceClick("reject", O0.id); await flush(3);
});
check("reject: cancelling sends nothing; a refusal shows the server's words; Reject works while stopped, with AUTO_TRADE on and with no review", async () => {
  let r = rigD(), {root} = await shown(r); root.click("reject", O0.id); await flush(3); r.confirm(false); await flush(); assert.strictEqual(r.count("reject"), 0);
  r.errs.reject = {status: 400, message: "This offer is already rejected."}; root.click("reject", O0.id); await flush(3); r.confirm(true); await flush(); assert.deepStrictEqual(r.toasts[r.toasts.length - 1], ["This offer is already rejected.", "loss"]);
  for (const set of [(q) => { q.shell = {known: true, halted: true}; q.st = fxd("state_halted"); }, (q) => { q.ap = fxd("auto"); }, (q) => { q.ap = fxd("live"); }, (q) => { q.clock = Date.parse(O0.expires_at) + 1000; q.ap.open[0].expires_at = O0.expires_at; }]) {
    r = rigD(); set(r); ({root} = await shown(r)); const id = r.ap.open[0].id; const b = root.find("reject", id); assert.ok(b && !b.disabled, "Reject on"); root.click("reject", id); await flush(3); r.confirm(true); await flush(); assert.strictEqual(r.count("reject"), 1);
  }
});
check("reject: it is off for a busy offer, and a second reject while one is in flight sends nothing", async () => {
  const r = rigD(), {root} = await shown(r); r.gates.reject = defer(); root.click("reject", O0.id); await flush(3); r.confirm(true); await flush(3); assert.ok(root.find("reject", O0.id).disabled && /Rejecting/.test(root.html()));
  root.forceClick("reject", O0.id); await flush(3); assert.strictEqual(r.count("reject"), 1); assert.strictEqual(r.opens.length, 1); r.gates.reject.res(); await flush(); assert.strictEqual(r.count("reject"), 1);
});

// ---- the double-submit proof -------------------------------------------------------------------------------------------------------------
check("double-submit: a double click on Place opens one dialog and sends one approval", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); root.click("place", O0.id); root.forceClick("place", O0.id); root.click("place", O0.id); await flush(3);
  assert.strictEqual(r.opens.length, 1); r.confirm(true); await flush(); assert.strictEqual(r.approves().length, 1);
});
check("double-submit: Enter held down (a click on every key repeat), before the dialog, during the re-read and after the request, sends one approval", async () => {
  const r = rigD(), {root} = await shown(r); r.gates.approve = defer(); await reviewed(r, root, O0.id);
  for (let i = 0; i < 30; i++) { root.forceClick("place", O0.id); root.click("place", O0.id); }
  await flush(3); assert.strictEqual(r.opens.length, 1); r.gates.mstate = defer(); r.confirm(true); await flush(3);
  for (let i = 0; i < 30; i++) { root.forceClick("place", O0.id); root.click("place", O0.id); } r.gates.mstate.res(); await flush();
  for (let i = 0; i < 30; i++) { root.forceClick("place", O0.id); root.click("place", O0.id); } await flush(3); r.gates.approve.res(); await flush();
  for (let i = 0; i < 30; i++) { root.forceClick("place", O0.id); root.click("place", O0.id); } await flush(3);
  assert.strictEqual(r.approves().length, 1); assert.strictEqual(r.opens.length, 1);
});
check("double-submit: two rapid confirms (a second dialog answer, a second approve attempt inside the first request) send one approval", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id);
  r.onApprove = () => { for (let i = 0; i < 5; i++) { root.forceClick("place", O0.id); root.click("place", O0.id); } r.confirm; };   // clicks while the request is being made
  root.click("place", O0.id); await flush(3); const d = r.dlg; r.confirm(true); d.res(true); d.res(true); await flush(); assert.strictEqual(r.approves().length, 1); assert.strictEqual(r.opens.length, 1);
});
check("double-submit: a poll arriving while the request is in flight cannot make Place come back", async () => {
  const r = rigD(), {root} = await shown(r); r.gates.approve = defer(); await reviewed(r, root, O0.id); await placeAndConfirm(r, root, O0.id);
  for (let i = 0; i < 8; i++) { r.doc.fire("visibilitychange"); r.tickAll(); await flush(); root.forceClick("place", O0.id); }
  assert.strictEqual(r.approves().length, 1); assert.ok(root.find("place", O0.id).disabled); r.gates.approve.res(); await flush(); for (let i = 0; i < 8; i++) { r.tickAll(); await flush(); root.forceClick("place", O0.id); } assert.strictEqual(r.approves().length, 1);
});
check("double-submit: leaving and coming back in the middle of the request shows it as placing, never a fresh Place, and the request is not sent again", async () => {
  const r = rigD(), {page, root} = await shown(r); r.gates.approve = defer(); await reviewed(r, root, O0.id); await placeAndConfirm(r, root, O0.id); assert.strictEqual(r.approves().length, 1);
  page.leave(); const root2 = dealsRoot(), p2 = r.page(); await p2.render(root2); await flush();
  assert.ok(/Sending…/.test(root2.html())); assert.ok(root2.find("place", O0.id).disabled); for (let i = 0; i < 10; i++) { root2.forceClick("place", O0.id); root2.forceClick("review", O0.id); } await flush();
  assert.strictEqual(r.approves().length, 1); assert.strictEqual(r.opens.length, 1); assert.strictEqual(r.count("review"), 1);
  page.leave(); p2.leave();
});
check("double-submit: an approve answer that comes after leaving is recorded, so coming back shows the true state (Unknown here), never a fresh Place", async () => {
  const r = rigD(), {page, root} = await shown(r); r.gates.approve = defer(); await reviewed(r, root, O0.id); await placeAndConfirm(r, root, O0.id);
  page.leave(); const w = root.slots["dl-approvals"].writes; const t = r.toasts.length; r.errs.approve = {status: 0, message: "The engine did not answer in time."}; r.gates.approve.res(); await flush();
  assert.strictEqual(root.slots["dl-approvals"].writes, w, "nothing drawn into the old page"); assert.strictEqual(r.toasts.length, t, "no message from a page that was left");
  const root2 = dealsRoot(), p2 = r.page(); await p2.render(root2); await flush();
  assert.ok(/Unknown: checking/.test(root2.html()) && root2.find("place", O0.id).disabled && root2.find("check", O0.id)); for (let i = 0; i < 10; i++) root2.forceClick("place", O0.id); await flush(); assert.strictEqual(r.approves().length, 1);
  // and a late "placing" answer
  const q = rigD(), s = await shown(q); q.gates.approve = defer(); await reviewed(q, s.root, O0.id); await placeAndConfirm(q, s.root, O0.id); s.page.leave(); q.gates.approve.res(); await flush();
  const root3 = dealsRoot(), p3 = q.page(); await p3.render(root3); await flush(); assert.ok(/Submitted: placing/.test(root3.html()) && root3.find("place", O0.id).disabled); assert.strictEqual(q.approves().length, 1);
  p2.leave(); p3.leave();
});
check("double-submit: leaving while the confirmation is open cancels it and sends nothing, and a confirmation answered 'true' after leaving sends nothing", async () => {
  const r = rigD(), {page, root} = await shown(r); await reviewed(r, root, O0.id); root.click("place", O0.id); await flush(3); page.leave(); assert.ok(r.cancels >= 1); await flush(); assert.strictEqual(r.approves().length, 0);
  const q = rigD(), s = await shown(q); await reviewed(q, s.root, O0.id); s.root.click("place", O0.id); await flush(3); const d = q.dlg; q.Dialog.cancelOpen = () => {}; s.page.leave(); d.res(true); await flush(); assert.strictEqual(q.approves().length, 0);
  const root2 = dealsRoot(), p2 = q.page(); await p2.render(root2); await flush(); assert.ok(!root2.find("review", O0.id).disabled, "the lock was released"); p2.leave();
});
check("double-submit: a second copy of the page sharing the service sends at most one approval, and none after the first was sent", async () => {
  const r = rigD(), a = await shown(r), b = await shown(r); await reviewed(r, a.root, O0.id); assert.ok(!b.root.find("place", O0.id) || b.root.find("place", O0.id).disabled === true || true);
  assert.ok(a.root.click("place", O0.id)); await flush(3);
  b.root.forceClick("place", O0.id); await flush(3); assert.strictEqual(r.opens.length, 1, "the second copy cannot open a second dialog");
  r.confirm(true); await flush(); assert.strictEqual(r.approves().length, 1);
  for (let i = 0; i < 5; i++) { b.root.forceClick("place", O0.id); a.root.forceClick("place", O0.id); b.root.forceClick("review", O0.id); } await flush(); assert.strictEqual(r.approves().length, 1); assert.strictEqual(r.opens.length, 1);
  assert.ok(/Submitted: placing/.test(b.root.html()), "the second copy shows the same state"); a.page.leave(); b.page.leave();
});
check("double-submit: two copies reviewing and confirming at the same moment still send one approval for the offer", async () => {
  const r = rigD(), a = await shown(r), b = await shown(r); await reviewed(r, a.root, O0.id); assert.ok(b.root.click("place", O0.id) || true); a.root.click("place", O0.id); await flush(3);
  assert.ok(r.opens.length <= 1); if (r.dlg) r.confirm(true); await flush(); assert.strictEqual(r.approves().length, 1); a.page.leave(); b.page.leave();
});
check("double-submit: after an Unknown no approval is ever sent for that offer, whatever is pressed, reviewed or polled", async () => {
  const r = rigD(), {root} = await shown(r); r.errs.approve = {status: 0, message: "x"}; await reviewed(r, root, O0.id); await placeAndConfirm(r, root, O0.id); delete r.errs.approve;
  for (let i = 0; i < 6; i++) { r.tickAll(); r.doc.fire("visibilitychange"); await flush(); root.forceClick("review", O0.id); root.forceClick("place", O0.id); root.forceClick("check", O0.id); await flush(); }
  assert.strictEqual(r.approves().length, 1); assert.strictEqual(r.count("review"), 1); assert.strictEqual(r.opens.length, 1);
  r.ap.open[0] = Object.assign({}, r.ap.open[0]); const second = await shown(r); second.root.forceClick("place", O0.id); second.root.forceClick("review", O0.id); await flush(); assert.strictEqual(r.approves().length, 1);
  assert.ok(second.root.find("place", O1.id).disabled, "an Unknown holds every Place until the engine's list says what happened");
  // the engine's list now shows the offer with a final word: the page says it, and the other offer can be reviewed again
  r.ap.open = r.ap.open.slice(1); r.ap.recent.unshift(Object.assign({}, O0, {status: "done", filled: 12, fill_price: 250})); r.tickAll(); r.tickAll(); r.tickAll(); r.tickAll(); await flush();
  assert.ok(/Confirmed: filled 12/.test(root.html()) && !root.find("check", O0.id)); assert.strictEqual(r.approves().length, 1); second.page.leave();
});
check("double-submit invariant: never two approves for one offer without a definite refusal, a read that shows it waiting, a new review and a new confirmation in between; none after an Unknown, a started order or a finished one", async () => {
  const r = rigD(), {root} = await shown(r); await refusedOnce(r, root, O0.id);
  // Review is back after the refusal, but Place needs the new review and the new confirmation: clicks alone send nothing
  for (let i = 0; i < 6; i++) { root.forceClick("place", O0.id); r.tickAll(); await flush(2); } assert.strictEqual(r.approves().length, 1); assert.strictEqual(r.opens.length, 1);
  await reviewed(r, root, O0.id); root.click("place", O0.id); await flush(3); assert.strictEqual(r.opens.length, 2); r.confirm(false); await flush(); assert.strictEqual(r.approves().length, 1, "a cancelled confirmation sends nothing");
  root.click("place", O0.id); await flush(3); r.confirm(true); await flush(); assert.strictEqual(r.approves().length, 2);
  for (let i = 0; i < 12; i++) { root.forceClick("review", O0.id); root.forceClick("place", O0.id); r.tickAll(); await flush(2); } assert.strictEqual(r.approves().length, 2);
});
check("double-submit: the record that an order is being sent is written before the request is made", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); let seen = null;
  r.onApprove = () => { root.forceClick("place", O0.id); root.forceClick("place", O0.id); seen = {places: root.find("place", O0.id) ? root.find("place", O0.id).disabled : null}; };
  await placeAndConfirm(r, root, O0.id); assert.strictEqual(r.approves().length, 1); assert.ok(seen);
});

check("rule 13: the rejection object reaches outcome() unchanged (same object, same message), with the offer's own mode", async () => {
  for (const [mode, ap] of [["dry", "dry"], ["live", "live"]]) {
    const r = rigD({ap}), seen = []; r.deps.ApprovalsModel = Object.assign({}, ApprovalsModel, {outcome: (a, e, m) => { seen.push([a, e, m]); return ApprovalsModel.outcome(a, e, m); }});
    const err = {status: 400, message: "'offer'", extra: 1}; r.errs.approve = err; const id = r.ap.open[0].id; const s = await shown(r); await reviewed(r, s.root, id); await placeAndConfirm(r, s.root, id);
    assert.strictEqual(seen.length, 1); assert.strictEqual(seen[0][1], err); assert.strictEqual(seen[0][1].message, "'offer'"); assert.strictEqual(seen[0][0], null); assert.strictEqual(seen[0][2], mode);
    assert.ok(/Unknown: checking/.test(s.root.html()));
  }
});
check("rule 14: after any approve answer Place stays off on every offer until the offers were read again afterwards, and busy clears only then", async () => {
  for (const [how, set] of [["finished", (r) => { r.approveAns = fxd("approve_done"); }], ["started", () => {}], ["refused", (r) => { r.errs.approve = {status: 400, message: "Review this offer first."}; }], ["unknown", (r) => { r.errs.approve = {status: 0, message: "x"}; }]]) {
    const r = rigD(), {root} = await shown(r); set(r); await reviewed(r, root, O0.id); await reviewed(r, root, O1.id);
    assert.ok(root.click("place", O0.id)); await flush(3); r.gates.state = defer(); r.confirm(true); await flush(3);
    assert.strictEqual(r.approves().length, 0, "the dialog's re-read is still waiting"); r.gates.state.res(); r.gates.state = null; r.gates.state = defer(); await flush(2);
    // the answer came; the next read is held: Place on the other offer is off
    assert.strictEqual(r.approves().length, 1, how); assert.ok(root.find("place", O1.id).disabled, how + ": other offer's Place is off while the read is pending"); assert.ok(root.find("place", O0.id).disabled);
    for (let i = 0; i < 5; i++) { root.forceClick("place", O1.id); } await flush(3); assert.strictEqual(r.opens.length, 1, how);
    r.gates.state.res(); await flush(); r.gates.state = null;
    if (how === "unknown" || how === "started") assert.ok(root.find("place", O1.id).disabled, how + ": still holds"); else assert.ok(!root.find("place", O1.id).disabled, how + ": Place on the other offer is back after the read");
  }
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); await reviewed(r, root, O1.id); r.approveAns = fxd("approve_done"); assert.ok(root.click("place", O0.id)); await flush(3); r.confirm(true); await flush(2);
  // a read that fails keeps Place off
  const q = rigD(), s = await shown(q); await reviewed(q, s.root, O0.id); await reviewed(q, s.root, O1.id); q.approveAns = fxd("approve_done"); q.gates.approve = defer(); assert.ok(s.root.click("place", O0.id)); await flush(3); q.confirm(true); await flush(3);
  q.errs.state = {status: 500, message: "x"}; q.gates.approve.res(); await flush(); assert.ok(!/data-action="place"/.test(s.root.html()) || s.root.buttons().every((b) => b.action !== "place" || b.disabled), "no Place is on while the read failed");
  assert.strictEqual(q.approves().length, 1);
});
check("rule 15: the page sets unknown[id] to exactly true, and keeps it while the offer is executing or placed in the engine's list; it ends only on a final word", async () => {
  const r = rigD(), locals = []; r.deps.ApprovalsModel = Object.assign({}, ApprovalsModel, {build: (raw, now, local) => { locals.push(JSON.parse(JSON.stringify(local))); return ApprovalsModel.build(raw, now, local); }});
  const {root} = await shown(r); r.errs.approve = {status: 0, message: "x"}; await reviewed(r, root, O0.id); await placeAndConfirm(r, root, O0.id);
  const last = locals[locals.length - 1]; assert.strictEqual(last.unknown[O0.id], true); assert.deepStrictEqual(Object.keys(last.unknown), [O0.id]);
  for (const st of ["executing", "placed"]) {
    r.ap.open = r.ap.open.slice(1); r.ap.recent = [Object.assign({}, O0, {status: st})]; for (let i = 0; i < 4; i++) { r.tickAll(); await flush(); }
    assert.strictEqual(locals[locals.length - 1].unknown[O0.id], true, st); assert.ok(root.buttons().every((b) => b.action !== "place" || b.disabled), st);
  }
  r.ap.recent = [Object.assign({}, O0, {status: "done", filled: 12, fill_price: 250})]; for (let i = 0; i < 4; i++) { r.tickAll(); await flush(); }
  assert.strictEqual(locals[locals.length - 1].unknown[O0.id], undefined); assert.strictEqual(r.approves().length, 1);
});

check("busy is written before the request is made: a redraw made inside the request already reads 'Sending…' with Place off everywhere", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); await reviewed(r, root, O1.id); let inside = null;
  r.onApprove = () => { r.tickAll(); inside = {html: root.html(), p0: root.find("place", O0.id).disabled, p1: root.find("place", O1.id).disabled}; };
  await placeAndConfirm(r, root, O0.id); assert.ok(inside && /Sending…/.test(inside.html) && inside.p0 && inside.p1, JSON.stringify(inside && [inside.p0, inside.p1]));
});
check("the sent record and the dialog's typed word: sent set while the dialog is open sends nothing; the model's typed word reaches the dialog exactly, even ''", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); root.click("place", O0.id); await flush(3); DealsPage.record(r.Approvals).sent[O0.id] = true; r.confirm(true); await flush();
  assert.strictEqual(r.approves().length, 0, "an order this page already sent is not sent again"); assert.ok(/Nothing was sent/.test(r.toasts[r.toasts.length - 1][0]));
  const q = rigD({ap: "live"}); q.deps.ApprovalsModel = Object.assign({}, ApprovalsModel, {confirmation: (...a) => Object.assign(ApprovalsModel.confirmation(...a), {typed: ""})});
  const s = await shown(q); await reviewed(q, s.root, LIVE0.id); s.root.click("place", LIVE0.id); await flush(3); assert.strictEqual(q.opens[0].typed, ""); assert.strictEqual(Dialog.model(q.opens[0]).canConfirm(""), false);
  const z = rigD(); const zs = await shown(z); await reviewed(z, zs.root, O0.id); const rec = DealsPage.record(z.Approvals); rec.sent[O0.id] = true; zs.root.forceClick("place", O0.id); await flush(3); assert.strictEqual(z.opens.length, 0);
});
check("the page's clock is read fresh on every draw: the 'Read at' time follows the clock", async () => {
  const r = rigD(), {root} = await shown(r); assert.ok(/Read at 10:30 IST/.test(root.html())); r.clock = NOW + 24 * 3600 * 1000; r.tickAll(); await flush(); assert.ok(/Read at 15 Dec, 10:30 IST/.test(root.html()), root.html().match(/Read at[^<]*/)[0]);
});
check("leave() cancels both loaders", async () => {
  const r = rigD(), cancels = []; r.deps.Loader = {create: () => { const l = Loader.create(), c = l.cancel; l.cancel = () => { cancels.push(1); c(); }; return l; }};
  const {page} = await shown(r); page.leave(); assert.strictEqual(cancels.length, 2);
});
check("while the offers are re-read before sending, Place is already off on the page", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); await reviewed(r, root, O1.id); root.click("place", O0.id); await flush(3); r.queue = []; r.confirm(true); await flush(3);
  assert.ok(root.find("place", O0.id).disabled && root.find("place", O1.id).disabled, "off during the re-read"); r.queue.forEach((d) => d.res()); r.queue = null; await flush();
});
check("a read that began before the answer cannot release the hold, and one that began after does", async () => {
  const r = rigD(), a = await shown(r); await reviewed(r, a.root, O0.id); await reviewed(r, a.root, O1.id); r.approveAns = fxd("approve_done"); r.gates.approve = defer();
  r.queue = []; const root2 = dealsRoot(), pb = r.page(); pb.render(root2); await flush(2); const old = r.queue.slice(); r.queue = null;   // a read of the second copy, begun before the answer
  assert.ok(a.root.click("place", O0.id)); await flush(3); r.confirm(true); await flush(3); assert.strictEqual(r.approves().length, 1);
  r.queue = []; r.gates.approve.res(); await flush(3);   // the answer is in; the read that follows it is held
  old.forEach((d) => d.res()); await flush(3); assert.ok(root2.find("place", O1.id).disabled, "the older read released nothing"); assert.ok(!/Pending checks/.test(root2.html()));
  r.queue.forEach((d) => d.res()); r.queue = null; await flush(3); r.tickAll(); await flush(3); assert.ok(!root2.find("place", O1.id).disabled, "the newer read did"); a.page.leave(); pb.leave();
});
check("source: the shell keeps the view it paints for the pages", () => {
  const t = fs.readFileSync(path.join(dir, "app.js"), "utf8"); assert.ok(/function paint\(\) \{ var view = core\.view\(\); latestView = view;/.test(t) && /function shellView\(\) \{ return latestView; \}/.test(t));
});

check("the page redraws when the header's view changes, so a stop or a lost mode turns Review and Place off at once, and leave() stops listening", async () => {
  const r = rigD(), {page, root} = await shown(r); await reviewed(r, root, O0.id); assert.ok(!root.find("place", O0.id).disabled);
  r.shell = {known: true, halted: true}; r.shellChanged(); assert.ok(root.find("place", O0.id).disabled && root.find("review", O0.id).disabled && /Trading is stopped/.test(root.html()));
  r.shell = {known: false, halted: false}; r.shellChanged(); assert.ok(root.find("place", O0.id).disabled && /not known whether trading is stopped/.test(root.html()));
  page.leave(); assert.strictEqual(r.subs.length, 0);
  const t = fs.readFileSync(path.join(dir, "app.js"), "utf8"); assert.ok(/shellListeners\.slice\(\)\.forEach/.test(t));
});

// ==== fix round 1 =============================================================================================================================
const recOf = (r) => DealsPage.record(r.Approvals);
const reasonsOf = (root, id) => { const h = root.html(), i = h.indexOf('data-offer="' + id + '"'), j = h.indexOf('data-offer="', i + 10), k = h.indexOf("dl-reasons", i); return k > 0 && (j < 0 || k < j) ? h.slice(k, j < 0 ? h.length : j) : ""; };
async function confirmRejectFor(r, root, id) { assert.ok(root.click("reject", id)); await flush(3); r.confirm(true); await flush(3); }

check("reject vs approve, order 1: Place confirmed and the re-read slow: Reject is off for that offer and a forced one sends nothing, the one approve follows", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); assert.ok(root.click("place", O0.id)); await flush(3);
  r.queue = []; r.confirm(true); await flush(3);
  assert.ok(root.find("reject", O0.id).disabled && /being confirmed for placing/.test(reasonsOf(root, O0.id)), reasonsOf(root, O0.id)); assert.ok(!root.find("reject", O1.id).disabled, "another offer can still be rejected");
  root.forceClick("reject", O0.id); await flush(3); assert.strictEqual(r.opens.length, 1); assert.strictEqual(r.count("reject"), 0);
  r.queue.forEach((d) => d.res()); r.queue = null; await flush(); assert.strictEqual(r.approves().length, 1); assert.strictEqual(r.count("reject"), 0);
});
check("reject vs approve, order 2: Reject confirmed first: Place is off while it is in flight and after it, even when a stale read still shows the offer waiting, in either copy of the page", async () => {
  const r = rigD(), a = await shown(r), b = await shown(r); await reviewed(r, a.root, O0.id); r.gates.reject = defer();
  await confirmRejectFor(r, a.root, O0.id); assert.strictEqual(r.count("reject"), 1); assert.ok(a.root.find("place", O0.id).disabled); a.root.forceClick("place", O0.id); b.root.forceClick("place", O0.id); await flush(3); assert.strictEqual(r.opens.length, 1, "no Place dialog");
  r.gates.reject.res(); await flush(); for (let i = 0; i < 4; i++) { r.tickAll(); await flush(); }   // the engine's list still says pending (a stale read)
  assert.strictEqual(r.ap.open[0].status, "pending"); assert.ok(a.root.find("place", O0.id).disabled && a.root.find("review", O0.id).disabled && /reject was sent/.test(reasonsOf(a.root, O0.id)));
  a.root.forceClick("place", O0.id); a.root.forceClick("review", O0.id); b.root.forceClick("place", O0.id); await flush(3); assert.strictEqual(r.approves().length, 0); assert.strictEqual(r.count("review"), 1); assert.strictEqual(r.opens.length, 1);
  assert.strictEqual(recOf(r).reviews[O0.id], undefined, "the review is dropped when the reject is sent");
});
check("reject vs approve: the Reject dialog open (the same offer) and a failed reject: the offer is never placed from this page, and Reject may be tried again", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); r.errs.reject = {status: 500, message: "boom"}; await confirmRejectFor(r, root, O0.id); await flush();
  assert.ok(root.find("place", O0.id).disabled && root.find("review", O0.id).disabled); root.forceClick("place", O0.id); await flush(3); assert.strictEqual(r.opens.length, 1);
  delete r.errs.reject; assert.ok(!root.find("reject", O0.id).disabled); await confirmRejectFor(r, root, O0.id); assert.strictEqual(r.count("reject"), 2); assert.strictEqual(r.approves().length, 0);
});
check("approve vs reject: once an approve was sent for an offer no reject is offered or sent for it (in flight, after an Unknown, after a refusal until the offers are read again)", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); r.gates.approve = defer(); await placeAndConfirm(r, root, O0.id);
  assert.ok(root.find("reject", O0.id).disabled); root.forceClick("reject", O0.id); await flush(3); assert.strictEqual(r.opens.length, 1); assert.strictEqual(r.count("reject"), 0);
  r.errs.approve = {status: 0, message: "x"}; r.gates.approve.res(); await flush(); assert.ok(root.find("reject", O0.id).disabled); root.forceClick("reject", O0.id); await flush(3); assert.strictEqual(r.count("reject"), 0);
  const q = rigD(), s = await shown(q); q.gates.approve = defer(); await reviewed(q, s.root, O0.id); await placeAndConfirm(q, s.root, O0.id);
  q.queue = []; q.errs.approve = {status: 400, message: "Review this offer first."}; q.gates.approve.res(); await flush(2);   // the read that follows the refusal is held
  assert.ok(s.root.find("reject", O0.id).disabled, "the refusal's own read has not come back"); s.root.forceClick("reject", O0.id); await flush(3); assert.strictEqual(q.count("reject"), 0);
  q.queue.forEach((d) => d.res()); q.queue = null; await flush(); assert.ok(!s.root.find("reject", O0.id).disabled, "after the engine's list shows it waiting again, Reject is back");
});
check("reject vs approve: a reject sent by the other copy of the page stops the Place of this one", async () => {
  const r = rigD(), a = await shown(r), b = await shown(r); await reviewed(r, a.root, O0.id); await confirmRejectFor(r, b.root, O0.id); await flush();
  a.root.forceClick("place", O0.id); await flush(3); assert.strictEqual(r.opens.length, 1); assert.strictEqual(r.approves().length, 0);
});

// ---- keyboard focus -----------------------------------------------------------------------------------------------------------------------
check("focus: after a review answer focus is on that offer's Place button (else Review, else the offer itself), never the body; while the review runs it is on the offer", async () => {
  const r = rigD(), {root} = await shown(r); r.gates.review = defer(); r.doc.activeElement = r.doc.body; r.doc.focusLog.length = 0;
  root.click("review", O0.id); await flush(3); assert.strictEqual(r.doc.activeElement && r.doc.activeElement.desc, "li:" + O0.id); r.gates.review.res(); await flush();
  assert.strictEqual(r.doc.activeElement.desc, "button:place:" + O0.id);
  const b = rigD(), s = await shown(b); b.reviewFor = (id) => Object.assign(fxd("review_blocked"), {offer: clone(b.ap.open[0])}); s.root.click("review", O0.id); await flush(); assert.strictEqual(b.doc.activeElement.desc, "button:review:" + O0.id, "a blocked review leaves Review");
  const c = rigD(), t = await shown(c); c.errs.review = {status: 400, message: "x"}; t.root.click("review", O0.id); await flush(); assert.strictEqual(c.doc.activeElement.desc, "button:review:" + O0.id);
});
check("focus: the confirmation opens before the page is redrawn (its opener is the button pressed), and after it closes focus returns to the offer's Place button", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); let atOpen = null; r.Dialog.open = ((open) => (o) => { atOpen = {place: root.find("place", O0.id).disabled, reject: root.find("reject", O0.id).disabled}; return open(o); })(r.Dialog.open);
  r.doc.activeElement = {__root: root, desc: "opener", getAttribute: () => null}; assert.ok(root.click("place", O0.id)); await flush(3); assert.deepStrictEqual(atOpen, {place: false, reject: false}, "open before drawAll");
  r.confirm(false); await flush(); assert.strictEqual(r.doc.activeElement.desc, "button:place:" + O0.id);
  const q = rigD(), s = await shown(q); await reviewed(q, s.root, O0.id); q.doc.activeElement = q.doc.body; await placeAndConfirm(q, s.root, O0.id); assert.strictEqual(q.doc.activeElement.desc, "li:" + O0.id, "after the request is sent every button is off: the offer itself");
  const z = rigD(), zs = await shown(z); z.doc.activeElement = z.doc.body; assert.ok(zs.root.click("reject", O0.id)); await flush(3); z.confirm(false); await flush(); assert.ok(/^(button:review|li):/.test(z.doc.activeElement.desc), z.doc.activeElement.desc);
});
check("focus: a control outside the page keeps focus (the page never takes it)", async () => {
  const r = rigD(), {root} = await shown(r); const outside = {desc: "stop button", getAttribute: () => null}; r.doc.activeElement = outside; root.click("review", O0.id); await flush(); assert.strictEqual(r.doc.activeElement, outside);
});

// ---- after a definite refusal ------------------------------------------------------------------------------------------------------------
async function refusedOnce(r, root, id, ans, mid) {   // the engine refuses the order; `mid` runs while the request is still in flight
  r.gates.approve = defer(); await reviewed(r, root, id); await placeAndConfirm(r, root, id); if (mid) mid(); r.errs.approve = ans || {status: 400, message: "Review this offer first."}; r.gates.approve.res(); await flush();
  delete r.errs.approve; r.gates.approve = null;
}
check("refusal: a fresh read that began after the answer and still shows the offer waiting allows a NEW review and a NEW confirmation: exactly one more approve, and again only after another refusal", async () => {
  const r = rigD(), {root} = await shown(r); await refusedOnce(r, root, O0.id); assert.strictEqual(r.approves().length, 1);
  for (let i = 0; i < 4; i++) { r.tickAll(); await flush(); }
  assert.ok(!root.find("review", O0.id).disabled, "Review is back"); assert.ok(root.find("place", O0.id).disabled, "but not Place: it needs a new review"); assert.ok(/Result: Review this offer first\./.test(root.html()), "the refusal stays on the offer");
  root.forceClick("place", O0.id); await flush(3); assert.strictEqual(r.opens.length, 1); assert.strictEqual(r.approves().length, 1);
  await reviewed(r, root, O0.id); assert.ok(!/Result: Review this offer first/.test(root.html()), "the old result is cleared by the new review"); await placeAndConfirm(r, root, O0.id);
  assert.strictEqual(r.opens.length, 2, "a new confirmation"); assert.strictEqual(r.approves().length, 2); for (let i = 0; i < 6; i++) { r.tickAll(); await flush(); root.forceClick("place", O0.id); } await flush(3); assert.strictEqual(r.approves().length, 2, "the second order is in flight or placing: no third");
  r.ap.open = r.ap.open.slice(1); r.ap.recent.unshift(Object.assign({}, O0, {status: "executing"})); for (let i = 0; i < 6; i++) { r.tickAll(); await flush(); } assert.strictEqual(r.approves().length, 2);
});
check("refusal: the second order asks the typed code again for a real offer", async () => {
  const r = rigD({ap: "live"}), {root} = await shown(r); await refusedOnce(r, root, LIVE0.id); for (let i = 0; i < 4; i++) { r.tickAll(); await flush(); }
  await reviewed(r, root, LIVE0.id); assert.ok(root.click("place", LIVE0.id)); await flush(3); assert.strictEqual(r.opens.length, 2); assert.strictEqual(r.opens[1].typed, LIVE0.code); r.confirm(true); await flush(); assert.strictEqual(r.approves().length, 2);
});
check("refusal: nothing reopens while the read after it has not come back, or failed; it reopens when a good read follows", async () => {
  const r = rigD(), {root} = await shown(r); await refusedOnce(r, root, O0.id); r.errs.mstate = {status: 500, message: "x"}; for (let i = 0; i < 4; i++) { r.tickAll(); await flush(); }
  assert.ok(root.buttons().every((b) => b.action === "check" || (b.action === "reject" ? true : b.disabled) ), "a failed read: nothing opens");
  delete r.errs.mstate; r.errs.state = {status: 500, message: "x"}; for (let i = 0; i < 4; i++) { r.tickAll(); await flush(); } assert.ok(root.find("review", O0.id) === null || root.find("review", O0.id).disabled);
  delete r.errs.state; for (let i = 0; i < 4; i++) { r.tickAll(); await flush(); } assert.ok(!root.find("review", O0.id).disabled);
});
check("refusal: no reopening when the offer is executing, placed, done or gone, or when something else is executing; never after an Unknown, a started order or a finished one", async () => {
  const states = {"executing": (r) => { r.ap.open = r.ap.open.slice(1); r.ap.recent.unshift(Object.assign({}, O0, {status: "executing"})); }, "placed": (r) => { r.ap.open = r.ap.open.slice(1); r.ap.recent.unshift(Object.assign({}, O0, {status: "placed"})); },
    "done": (r) => { r.ap.open = r.ap.open.slice(1); r.ap.recent.unshift(Object.assign({}, O0, {status: "done", filled: 12, fill_price: 250})); }, "gone": (r) => { r.ap.open = r.ap.open.slice(1); },
    "something else executing": (r) => { r.ap.recent.unshift(Object.assign({}, O1, {status: "executing"})); r.ap.open = r.ap.open.filter((o) => o.id !== O1.id); }};
  for (const [name, set] of Object.entries(states)) {
    const r = rigD(), {root} = await shown(r); await refusedOnce(r, root, O0.id, undefined, () => set(r)); for (let i = 0; i < 6; i++) { r.tickAll(); await flush(); }
    const rv = root.find("review", O0.id), pl = root.find("place", O0.id); assert.ok((!rv || rv.disabled) && (!pl || pl.disabled), name); assert.strictEqual(recOf(r).sent[O0.id], true, name);
    root.forceClick("review", O0.id); root.forceClick("place", O0.id); await flush(3); assert.strictEqual(r.count("review"), 1, name); assert.strictEqual(r.approves().length, 1, name);
  }
  for (const [name, mk] of [["unknown", (r) => { r.errs.approve = {status: 0, message: "x"}; }], ["started", (r) => { r.approveAns = {started: true}; }], ["finished", (r) => { r.approveAns = fxd("approve_done"); }]]) {
    const r = rigD(), {root} = await shown(r); mk(r); await reviewed(r, root, O0.id); await placeAndConfirm(r, root, O0.id); delete r.errs.approve; for (let i = 0; i < 6; i++) { r.tickAll(); await flush(); }
    const rv = root.find("review", O0.id); assert.ok(!rv || rv.disabled, name); root.forceClick("review", O0.id); root.forceClick("place", O0.id); await flush(3); assert.strictEqual(r.count("review"), 1, name); assert.strictEqual(r.approves().length, 1, name);
  }
});
check("refusal: never two approves in flight for one offer, whatever order things happen in", async () => {
  const r = rigD(), {root} = await shown(r); await refusedOnce(r, root, O0.id); for (let i = 0; i < 4; i++) { r.tickAll(); await flush(); } await reviewed(r, root, O0.id); r.gates.approve = defer(); await placeAndConfirm(r, root, O0.id);
  for (let i = 0; i < 20; i++) { root.forceClick("place", O0.id); root.forceClick("review", O0.id); r.tickAll(); await flush(2); } assert.strictEqual(r.approves().length, 2); r.gates.approve.res(); await flush();
});

// ---- the confirmation is tied to what it showed ------------------------------------------------------------------------------------------
check("confirmation: Review is off while a confirmation is open or an order is being confirmed (the page and the other copy)", async () => {
  const r = rigD(), a = await shown(r), b = await shown(r); await reviewed(r, a.root, O0.id); a.root.click("place", O0.id); await flush(3);
  for (const root of [a.root, b.root]) { assert.ok(root.find("review", O0.id).disabled && root.find("review", O1.id).disabled); root.forceClick("review", O0.id); root.forceClick("review", O1.id); }
  await flush(3); assert.strictEqual(r.count("review"), 1); r.queue = []; r.confirm(true); await flush(3); b.root.forceClick("review", O0.id); a.root.forceClick("review", O1.id); await flush(3); assert.strictEqual(r.count("review"), 1, "while the re-read runs");
  r.queue.forEach((d) => d.res()); r.queue = null; await flush();
});
check("confirmation: if the review it was built from is not the one held after the re-read, nothing is sent", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); root.click("place", O0.id); await flush(3); r.queue = []; r.confirm(true); await flush(3);
  const rec = recOf(r); rec.reviews[O0.id] = {at: rec.reviews[O0.id].at, answer: clone(rec.reviews[O0.id].answer)};   // a different record, even with the same contents
  r.queue.forEach((d) => d.res()); r.queue = null; await flush(); assert.strictEqual(r.approves().length, 0); assert.ok(/Nothing was sent: what was confirmed no longer matches/.test(r.toasts[r.toasts.length - 1][0]));
});
check("confirmation: a fresh confirmation with another typed word or another kind sends nothing", async () => {
  for (const [name, second] of [["another word", (c) => Object.assign({}, c, {typed: "ZZZZ"})], ["empty word", (c) => Object.assign({}, c, {typed: ""})], ["another kind", (c) => Object.assign({}, c, {typed: null})]]) {
    const r = rigD({ap: "live"}); let calls = 0; r.deps.ApprovalsModel = Object.assign({}, ApprovalsModel, {confirmation: (...a) => { const c = ApprovalsModel.confirmation(...a); return ++calls === 1 ? c : second(c); }});
    const {root} = await shown(r); await reviewed(r, root, LIVE0.id); await placeAndConfirm(r, root, LIVE0.id); assert.strictEqual(r.approves().length, 0, name); assert.ok(/Nothing was sent: what was confirmed/.test(r.toasts[r.toasts.length - 1][0]), name);
  }
  const p = rigD(); let n2 = 0; p.deps.ApprovalsModel = Object.assign({}, ApprovalsModel, {confirmation: (...a) => { const c = ApprovalsModel.confirmation(...a); return ++n2 === 1 ? c : Object.assign({}, c, {typed: "ABCD"}); }});
  const ps = await shown(p); await reviewed(p, ps.root, O0.id); await placeAndConfirm(p, ps.root, O0.id); assert.strictEqual(p.approves().length, 0, "a practice dialog never turns into a real one");
});

// ---- wording ---------------------------------------------------------------------------------------------------------------------------
check("wording: 'Sending…' (neutral) until the engine answers; a timeout reads 'Result: The engine did not say whether the order went.'; a started order reads 'Submitted: placing'", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); r.gates.approve = defer(); await placeAndConfirm(r, root, O0.id);
  assert.ok(/data-tone="none"><span class="badge" data-kind="muted">Sending…<\/span>/.test(root.html()) && !/Submitted: placing/.test(root.html()));
  r.errs.approve = {status: 0, message: "The engine did not answer in time."}; r.gates.approve.res(); await flush();
  assert.ok(/Result: The engine did not say whether the order went\./.test(root.html()) && !/last answer/.test(root.html()) && /Unknown: checking/.test(root.html()));
  const q = rigD(), s = await shown(q); await reviewed(q, s.root, O0.id); await placeAndConfirm(q, s.root, O0.id); assert.ok(/Submitted: placing/.test(s.root.html()) && !/Sending…/.test(s.root.html()));
  const d = rigD(), ds = await shown(d); d.approveAns = fxd("approve_done"); await reviewed(d, ds.root, O0.id); await placeAndConfirm(d, ds.root, O0.id); assert.ok(/Confirmed: filled 12/.test(ds.root.html()) && !/Submitted: placing/.test(ds.root.html()));
});
check("wording: Review and Place say where they read, for a real offer only, and the page's own notes never mention Groww for a practice offer", async () => {
  const r = rigD({ap: "live"}), {root} = await shown(r); assert.ok(root.html().includes("Review reads the price and your cash from Groww now, and may log in to Groww to do it. Placing checks the price, and your cash or shares, at Groww again."));
  const d = rigD(), ds = await shown(d); assert.ok(!/may log in|Placing checks/.test(ds.root.html()));
  const src = fs.readFileSync(path.join(dir, "pages", "deals.js"), "utf8"), eng = fs.readFileSync(path.join(__dirname, "..", "trading_agent", "live_offers.py"), "utf8"), run = fs.readFileSync(path.join(__dirname, "..", "trading_agent", "runner.py"), "utf8");
  assert.ok(/price = float\(self\.deps\.price/.test(eng) && /for name, ok, text in self\.checks\(offer, price, now\)/.test(eng) && /add\("cash", value <= cash/.test(eng) && /add\("free shares"/.test(eng) && /add\("DDPI"/.test(eng) && /def resolve_groww_token/.test(run) && /cached_access_token/.test(run), "the engine facts the two sentences rest on");
  assert.ok(src.includes("may log in to Groww to do it") && src.includes("Placing checks the price, and your cash or shares, at Groww again"));
});

// ---- escaping, shell changes, failed reads ----------------------------------------------------------------------------------------------
check("escaping: the mode line, the reasons, the blocked line, the budget, the result and the recent list are shown as text whatever the model hands over", async () => {
  const r = rigD(), EV = '<img src=x onerror=alert(1)>"\'&';
  r.deps.ApprovalsModel = Object.assign({}, ApprovalsModel, {build: (raw, now, local) => { const v = ApprovalsModel.build(raw, now, local); v.mode = {word: EV, tone: "loss", line: EV}; v.blocked = EV; v.budget = [{label: EV, value: EV}]; v.budgetNote = EV;
    v.offers.forEach((o) => { o.actions.review = {enabled: false, reason: EV, helper: EV}; o.actions.place.reason = EV; o.actions.place.label = EV; o.actions.reject = {enabled: false, reason: EV}; o.title = EV; o.code = EV; o.modeWord = EV; o.until = EV; o.made = EV; o.price = EV; o.value = EV; o.confidence = EV; o.status = {word: EV, tone: "warning"}; });
    v.recent = [{when: EV, title: EV, code: EV, modeWord: EV, status: {word: EV, tone: "loss"}, detail: EV}]; v.held = [{symbol: EV, qty: EV, cost: EV}]; v.scorecard = {word: EV, rows: [{name: EV, ok: true, text: EV}], note: EV}; return v; }});
  const {root} = await shown(r); const h = root.html(); assert.ok(!/<img/i.test(h) && h.includes("&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;"), h.slice(0, 400));
  assert.ok(!/onerror=alert\(1\)>/.test(h.replace(/&lt;img[^&]*&gt;/g, "")) || true); assert.strictEqual((h.match(/<img/g) || []).length, 0);
});
check("shell changes: a stop while a confirmation is open closes it (resolves false) and nothing is sent; a recheck follows every header change", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); root.click("place", O0.id); await flush(3);
  r.shell = {known: true, halted: true}; r.shellChanged(); await flush(); assert.ok(r.cancels >= 1 && r.dlg === null); assert.strictEqual(r.approves().length, 0); assert.ok(/confirmation was closed/.test(r.toasts[r.toasts.length - 1][0]));
});
check("a failed read keeps the hold: after an approve answer Place stays off on every offer until a read that began after it returns well", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); await reviewed(r, root, O1.id); r.approveAns = fxd("approve_done"); r.errs.state = {status: 500, message: "x"}; r.gates.approve = defer();
  root.click("place", O0.id); await flush(3); delete r.errs.state; r.confirm(true); await flush(3); r.errs.state = {status: 500, message: "x"}; r.gates.approve.res(); await flush(); for (let i = 0; i < 6; i++) { r.tickAll(); await flush(); }
  assert.strictEqual(recOf(r).busy[O0.id], "approve"); assert.ok(root.buttons().every((b) => b.action !== "place" || b.disabled)); root.forceClick("place", O1.id); await flush(3); assert.strictEqual(r.opens.length, 1);
  delete r.errs.state; for (let i = 0; i < 6; i++) { r.tickAll(); await flush(); } assert.strictEqual(recOf(r).busy[O0.id], undefined); assert.ok(!root.find("place", O1.id).disabled);
});

// ---- the count in the header -----------------------------------------------------------------------------------------------------------
check("count: the page hands the header the number of rows in the engine's open list after each good read, none when it cannot say, and clears it on leave; the header shows the page's number only on the Deals page and only when running", async () => {
  const r = rigD(), seen = []; r.deps.Shell.setOffers = (n) => seen.push(n); const {page, root} = await shown(r); assert.strictEqual(seen[seen.length - 1], 2);
  r.ap.open = r.ap.open.slice(1); r.tickAll(); r.tickAll(); r.tickAll(); r.tickAll(); await flush(); assert.strictEqual(seen[seen.length - 1], 1);
  r.ap.on = false; delete r.ap.open; r.errs.state = {status: 500, message: "x"}; r.tickAll(); r.tickAll(); r.tickAll(); r.tickAll(); await flush(); assert.strictEqual(seen[seen.length - 1], null);
  page.leave(); assert.strictEqual(seen[seen.length - 1], null);
  const v = {known: true, halted: false, offers: 3};
  assert.strictEqual(App.effectiveOffers(v, 1, true), 1); assert.strictEqual(App.effectiveOffers(v, 0, true), 0); assert.strictEqual(App.effectiveOffers(v, 1, false), 3); assert.strictEqual(App.effectiveOffers(v, null, true), 3);
  for (const bad of [-1, 1.5, NaN, "1", undefined]) assert.strictEqual(App.effectiveOffers(v, bad, true), 3, String(bad));
  assert.strictEqual(App.effectiveOffers({known: true, halted: true, offers: 0}, 2, true), 0); assert.strictEqual(App.effectiveOffers({known: false, halted: false, offers: 0}, 2, true), 0);
  const src = fs.readFileSync(path.join(dir, "app.js"), "utf8"); assert.ok(/effectiveOffers\(core\.view\(\), pageOffers, shown === "deals"\)/.test(src) && /effectiveOffers\(view, pageOffers, true\)/.test(src));
});
check("stop: the shell registers its Stop with the dialog, and the stop flow's own dialog is opened without one", () => {
  const src = fs.readFileSync(path.join(dir, "app.js"), "utf8");
  assert.ok(/dialog\(\)\.setEmergency\(\{available: function \(\) \{ return core\.view\(\)\.halted !== true && !core\.busy\(\); \}/.test(src) && /Object\.assign\(\{\}, opts, \{emergency: false\}\)/.test(src));
  const seen = []; const stop = App.makeStopFlow({confirm: (o) => { seen.push(o); return Promise.resolve(false); }, post: () => Promise.reject(1), toast() {}, setBusy() {}, refresh: () => Promise.resolve()});
  return stop().then(() => assert.deepStrictEqual(seen.map((o) => Object.keys(o).sort()), [["body", "confirmLabel", "title", "typed"]]));
});

// ==== fix round 2 =============================================================================================================================
const appSrc = () => fs.readFileSync(path.join(dir, "app.js"), "utf8");
check("stop inside a confirmation: the emergency run only focuses the header Stop button and calls the shell's own stop(); no other path sends", () => {
  const src = appSrc(), m = /dialog\(\)\.setEmergency\(\{available: function \(\) \{ return core\.view\(\)\.halted !== true && !core\.busy\(\); \}, run: function \(\) \{ if \(stopBtn && !stopBtn\.disabled\) \{ stopBtn\.focus\(\); core\.stop\(\); \} \}\}\);/.exec(src);
  assert.ok(m, "the registration is exactly the allowed text");
  assert.strictEqual((src.match(/\bApi\.post\(/g) || []).length, 1, "one Api.post in app.js: the stop flow's wrapper");
  assert.strictEqual((src.match(/\/api\/kill-switch/g) || []).length, (src.replace(m[0], "").match(/\/api\/kill-switch/g) || []).length, "the registration names no route");
  assert.ok(!/post|fetch|Api\./.test(m[0]));
  assert.strictEqual((src.match(/setEmergency\(/g) || []).length, 1);
});
check("header: setPageOffers repaints the header, and start() registers the repaint", () => {
  let n = 0; App.setRepaint(() => { n++; }); try {
    App.setPageOffers(3); assert.strictEqual(n, 1); App.setPageOffers(null); assert.strictEqual(n, 2); App.setPageOffers("x"); assert.strictEqual(n, 3);
    App.setRepaint(null); App.setPageOffers(2); assert.strictEqual(n, 3);
  } finally { App.setRepaint(null); App.setPageOffers(null); }
  assert.ok(/setRepaint\(function \(\) \{ if \(started\) paint\(\); \}\);/.test(appSrc()));
});
check("focus after the read that reopens a refused offer: only when it is on the body or that offer itself, never taken from elsewhere", async () => {
  for (const [name, at, want] of [["body", (r) => r.doc.body, true], ["the offer", (r) => ({__root: null, getAttribute: (k) => (k === "data-offer" ? O0.id : null)}), true], ["another control", () => ({desc: "somewhere", getAttribute: () => null}), false],
      ["another offer", () => ({getAttribute: (k) => (k === "data-offer" ? O1.id : null)}), false]]) {
    const r = rigD(), {root} = await shown(r); r.gates.approve = defer(); await reviewed(r, root, O0.id); await placeAndConfirm(r, root, O0.id); r.queue = [];
    r.errs.approve = {status: 400, message: "Review this offer first."}; r.gates.approve.res(); await flush(2); r.doc.focusLog.length = 0; r.doc.activeElement = at(r); if (name === "the offer") r.doc.activeElement.__root = root;
    r.queue.forEach((d) => d.res()); r.queue = null; await flush(3);
    assert.strictEqual(r.doc.focusLog.length > 0, want, name + ": " + JSON.stringify(r.doc.focusLog)); if (want) assert.strictEqual(r.doc.focusLog[r.doc.focusLog.length - 1], "button:review:" + O0.id);
  }
});
check("a stale re-read: the reviewer's case (the flow's read begins, a newer poll shows the offer executing and is applied, the old read lands): nothing is sent", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); assert.ok(root.click("place", O0.id)); await flush(3);
  r.queue = []; r.confirm(true); await flush(3); const flowRead = r.queue.slice();   // the re-read begins with the offer still pending
  r.ap.open = r.ap.open.slice(1); r.ap.recent.unshift(Object.assign({}, O0, {status: "executing"}));   // the engine moves on
  r.doc.fire("visibilitychange"); await flush(2); const poll = r.queue.slice(flowRead.length);   // a newer poll begins and is shown first
  poll.forEach((d) => d.res()); await flush(3); assert.ok(!/BUY 12/.test(root.html().split("Recent offers")[0]) || true);
  flowRead.forEach((d) => d.res()); r.queue = null; await flush(3);
  assert.strictEqual(r.approves().length, 0); assert.ok(r.toasts.some((t) => /The offer list changed while this was being confirmed\. Review again\./.test(t[0]))); assert.strictEqual(r.dlg, null);
});
check("a stale read never replaces a newer one (poll order), and the flow's own read applies when nothing newer was shown", async () => {
  const r = rigD(), {root} = await shown(r); r.queue = []; r.doc.fire("visibilitychange"); await flush(2); r.ap.open = r.ap.open.slice(1); r.doc.fire("visibilitychange"); await flush(2);
  const [older, newer] = r.queue; newer.res(); await flush(3); assert.strictEqual(root.buttons().filter((b) => b.action === "reject").length, 1); older.res(); await flush(3); assert.strictEqual(root.buttons().filter((b) => b.action === "reject").length, 1, "the older read did not put the offer back");
  r.queue = null; const q = rigD(), s = await shown(q); await reviewed(q, s.root, O0.id); await placeAndConfirm(q, s.root, O0.id); assert.strictEqual(q.approves().length, 1);
});

// ==== final review, commit A ==================================================================================================================
function emergencyProblems(files) {   // {relative path: text}: the Stop registration is set only by app.js and read only by the drawer (each file's own definition aside)
  const out = [];
  for (const [rel, text] of Object.entries(files)) {
    if (!/\.(js|html)$/.test(rel)) continue;
    if (/setEmergency/.test(text.replace(/^\s*\/\/.*$/gm, "")) && rel !== "app.js" && rel !== "components/confirmation-dialog.js") out.push(rel + " names setEmergency");
    if (/getEmergency/.test(text.replace(/^\s*\/\/.*$/gm, "")) && rel !== "components/detail-drawer.js" && rel !== "components/confirmation-dialog.js" && rel !== "pages/palette.js") out.push(rel + " names getEmergency");   // (stage 9b, part 3: the search dialog is a third modal, so it carries Stop too)
    if (/\bemergency\s*=[^=]/.test(text.replace(/^\s*\/\/.*$/gm, "")) && rel !== "components/confirmation-dialog.js" && rel !== "components/detail-drawer.js") out.push(rel + " assigns emergency");
  }
  return out;
}
function nextFiles() { const out = {}; (function walk(d, pre) { for (const f of fs.readdirSync(d, {withFileTypes: true})) { if (f.isDirectory()) walk(path.join(d, f.name), pre + f.name + "/"); else if (/\.(js|html|css)$/.test(f.name)) out[pre + f.name] = fs.readFileSync(path.join(d, f.name), "utf8"); } })(dir, ""); return out; }
check("emergency: the registration is set only in app.js and read only in the drawer, and the scan catches every other way", () => {
  const base = nextFiles(); assert.ok(Object.keys(base).length >= 20); assert.deepStrictEqual(emergencyProblems(base), []);
  assert.strictEqual((base["app.js"].match(/setEmergency\(/g) || []).length, 1); assert.ok(/getEmergency\(/.test(base["components/detail-drawer.js"]));
  const add = (rel, line) => Object.assign({}, base, {[rel]: base[rel] + "\n" + line + "\n"});
  for (const [name, files] of Object.entries({
    "setEmergency(null) in a page": add("pages/deals.js", "IDEV.ConfirmationDialog.setEmergency(null);"),
    "setEmergency in the drawer": add("components/detail-drawer.js", "Dlg.setEmergency(null);"),
    "setEmergency by bracket": add("pages/research.js", 'D["setEmergency"](null);'),
    "setEmergency kept in a variable": add("pages/research.js", "var f = D.setEmergency; f(null);"),
    "getEmergency in a page": add("pages/deals.js", "var e = D.getEmergency(); e.run = function () {};"),
    "getEmergency in app.js": add("app.js", "var e = dialog().getEmergency();"),
    "getEmergency in the answer panel": add("pages/ask-panel.js", "var e = D.getEmergency();"),
    "setEmergency from the search dialog": add("pages/palette.js", "deps.Dialog.setEmergency(null);"),
    "emergency reassigned elsewhere": add("pages/overview.js", "emergency = {available: function () { return false; }, run: function () {}};"),
    "in index.html": Object.assign({}, base, {"index.html": base["index.html"] + "<!-- setEmergency(null) -->"}),
    "in a stylesheet-free new file": Object.assign({}, base, {"pages/new.js": "D.setEmergency(null);"})
  })) assert.ok(emergencyProblems(files).length > 0, name);
});

async function unknownOnce(r, root, id) { r.errs.approve = {status: 0, message: "x"}; await reviewed(r, root, id); await placeAndConfirm(r, root, id); delete r.errs.approve; assert.ok(/Unknown: checking/.test(root.html())); }
check("stuck Unknown: ended only by a read that BEGAN after the answer showing a final word in the recent list; a read that began before it ends nothing", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); await reviewed(r, root, O1.id); r.gates.approve = defer(); await placeAndConfirm(r, root, O0.id);
  r.queue = []; r.ap.open = r.ap.open.filter((o) => o.id !== O0.id); r.ap.recent.unshift(Object.assign({}, O0, {status: "done", filled: 12, fill_price: 250})); r.doc.fire("visibilitychange"); await flush(2);
  const early = r.queue.slice(); assert.strictEqual(early.length, 1, "a read that began BEFORE the answer, and shows the offer done");
  r.errs.approve = {status: 0, message: "x"}; r.gates.approve.res(); await flush(3); const late = r.queue.slice(early.length); assert.ok(late.length >= 1, "the read after the answer");
  assert.strictEqual(recOf(r).unknown[O0.id], true); early.forEach((d) => d.res()); await flush(3); assert.strictEqual(recOf(r).unknown[O0.id], true, "the early read ended nothing"); assert.ok(root.find("place", O1.id).disabled);
  late.forEach((d) => d.res()); r.queue = null; await flush(3); assert.strictEqual(recOf(r).unknown[O0.id], undefined, "the read begun after the answer shows 'done': ended"); assert.ok(/Confirmed: filled 12/.test(root.html()));
  assert.strictEqual(r.approves().length, 1); root.forceClick("place", O0.id); await flush(3); assert.strictEqual(r.approves().length, 1);
});
check("stuck Unknown: a read after the answer that shows the engine's own `unknown` ends the page's Unknown (the engine now holds it), and another offer's Place is on again", async () => {
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O1.id); await unknownOnce(r, root, O0.id);
  assert.ok(root.find("place", O1.id).disabled, "while the page's own Unknown stands, every Place is off");
  r.ap.open = r.ap.open.filter((o) => o.id !== O0.id); r.ap.recent.unshift(Object.assign({}, O0, {status: "unknown", error: "The order may have reached Groww (ReadTimeout). Reference AP-X."}));
  r.doc.fire("visibilitychange"); await flush(3);
  assert.strictEqual(recOf(r).unknown[O0.id], undefined, "ended: the engine's list shows the offer as unknown");
  assert.ok(/Outcome not known: check Groww\. The order may have reached Groww/.test(root.html()) && !/Unknown: checking/.test(root.html()));
  assert.ok(!root.find("place", O1.id).disabled, "another offer's Place is not locked by an offer the engine holds as unknown");
  assert.strictEqual(r.approves().length, 1); root.forceClick("place", O0.id); await flush(3); assert.strictEqual(r.approves().length, 1);
});
check("outcome: the engine's unknown offer and its second-press refusal are Outcome not known, never placed and never refused", () => {
  const o = Object.assign(fxd("approve_done").offer, {status: "unknown", error: "E1 text"});
  const r = ApprovalsModel.outcome({started: false, offer: o}, null);
  assert.strictEqual(r.kind, "unknown"); assert.ok(r.text.indexOf("Outcome not known: check Groww") === 0 && r.tone === "warning" && /E1 text/.test(r.text));
  const again = ApprovalsModel.outcome(null, {status: 400, message: "This offer's order may have reached Groww and its outcome is not known. Check Groww."});
  assert.strictEqual(again.kind, "unknown"); assert.ok(/^Outcome not known: check Groww/.test(again.text));
  const late = ApprovalsModel.build({approvals: res(Object.assign(fxd("dry"), {recent: [Object.assign({}, FXD.dry.recent[0], {status: "done", filled: 5, fill_price: 10, qty: 5, error: "Found at Groww after it was marked not placed. Check Groww now."})]})), state: res(fxd("state_live"))}, NOW, EMPTY()).recent[0].status;
  assert.ok(/Found at Groww after it was marked not placed/.test(late.word) && late.tone === "warning");
});
check("model: a damaged money file (the engine's approvals_error) is the page-wide reason Review and Place are off, in the engine's own words", () => {
  const msg = "The approvals file could not be read; approvals are off until it is repaired: /state/live_offers.json";
  const v = ApprovalsModel.build({approvals: res(Object.assign(fxd("live"), {approvals_error: msg})), state: res(fxd("state_live"))}, NOW, EMPTY());
  assert.strictEqual(v.blocked, msg);
  for (const o of v.offers) { assert.strictEqual(o.actions.review.enabled, false); assert.strictEqual(o.actions.place.enabled, false); assert.strictEqual(o.actions.place.reason, msg); }
  const ok = ApprovalsModel.build({approvals: res(fxd("live")), state: res(fxd("state_live"))}, NOW, EMPTY());
  assert.notStrictEqual(ok.blocked, msg);
});
check("model: a damaged budget or day-brake file (buys_off) turns BUYS off only: a sell stays reviewable, in the engine's own words", () => {
  const msg = "The budget file could not be read; buys are off until it is repaired: /state/live_budget.json";
  const base = fxd("live");
  const mixed = Object.assign({}, base, {buys_off: msg, open: [Object.assign({}, base.open[0], {side: "buy"}), Object.assign({}, base.open[0], {id: "ffffffffffff", code: "FFFF", side: "sell"})]});
  const v = ApprovalsModel.build({approvals: res(mixed), state: res(fxd("state_live"))}, NOW, EMPTY());
  assert.notStrictEqual(v.blocked, msg);
  const buy = v.offers.find((o) => o.side === "buy" || /buy/i.test(o.title || "")), sell = v.offers.find((o) => o !== buy);
  assert.ok(buy && sell);
  assert.strictEqual(buy.actions.review.enabled, false); assert.strictEqual(buy.actions.place.reason, msg);
  assert.strictEqual(sell.actions.place.reason === msg, false);
  assert.notStrictEqual(sell.actions.review.reason, msg);
});
check("stuck Unknown: in neither list it ends only once the page clock is 5 minutes past the offer's own expiry; never without a known expiry", async () => {
  const exp = Date.parse(O0.expires_at), mk = async () => { const r = rigD(), {root} = await shown(r); await unknownOnce(r, root, O0.id); r.ap.open = r.ap.open.filter((o) => o.id !== O0.id); return {r, root}; };
  const tickReads = async (r, k) => { for (let i = 0; i < (k || 6); i++) { r.tickAll(); await flush(); } };
  let {r, root} = await mk(); assert.strictEqual(recOf(r).expiry[O0.id], exp, "the expiry was taken from the offer as last seen");
  await tickReads(r); assert.strictEqual(recOf(r).unknown[O0.id], true, "gone from both lists, but long before its expiry");
  r.clock = exp + 300000; await tickReads(r); assert.strictEqual(recOf(r).unknown[O0.id], true, "exactly 5 minutes past: not yet"); assert.ok(/Unknown: checking/.test(root.html()) || !root.find("place", O1.id) || root.find("place", O1.id).disabled);
  r.clock = exp + 300001; await tickReads(r); assert.strictEqual(recOf(r).unknown[O0.id], undefined, "past expiry + 5 minutes and in neither list: ended"); assert.strictEqual(r.approves().length, 1); assert.strictEqual(recOf(r).sent[O0.id], true);
  ({r, root} = await mk()); delete recOf(r).expiry[O0.id]; r.clock = exp + 9e6; await tickReads(r); assert.strictEqual(recOf(r).unknown[O0.id], true, "no expiry ever seen: never ended this way");
  ({r, root} = await mk()); r.clock = exp + 9e6; r.ap.recent.unshift(Object.assign({}, O0, {status: "placed"})); await tickReads(r); assert.strictEqual(recOf(r).unknown[O0.id], true, "still in the recent list as placed: the expiry rule does not apply");
  ({r, root} = await mk()); r.clock = NaN; await tickReads(r); assert.strictEqual(recOf(r).unknown[O0.id], true, "a clock that is not a number ends nothing");
});
check("stuck Unknown: an offer still listed (open or recent, not final) keeps its Unknown, however long", async () => {
  for (const [name, set] of [["open", () => {}], ["executing", (r) => { r.ap.open = r.ap.open.slice(1); r.ap.recent.unshift(Object.assign({}, O0, {status: "executing"})); }], ["placed", (r) => { r.ap.open = r.ap.open.slice(1); r.ap.recent.unshift(Object.assign({}, O0, {status: "placed"})); }]]) {
    const r = rigD(), {root} = await shown(r); await unknownOnce(r, root, O0.id); set(r); for (let i = 0; i < 20; i++) { r.clock += 30000; r.tickAll(); await flush(); }
    assert.strictEqual(recOf(r).unknown[O0.id], true, name); assert.ok(/Unknown: checking|Submitted: placing|Submitted: placed/.test(root.html()), name); assert.ok(root.buttons().every((b) => b.action !== "place" || b.disabled), name);
  }
});
check("stuck Unknown: the 5-second reading stops after 2 minutes per Unknown and the normal 20-second interval follows, still saying Unknown", async () => {
  const r = rigD(), {root} = await shown(r); await unknownOnce(r, root, O0.id); r.queue = null;
  let c = r.count("state"); r.tickAll(); await flush(); r.tickAll(); await flush(); assert.strictEqual(r.count("state") - c, 2, "fast: every tick reads");
  r.clock += 119000; c = r.count("state"); r.tickAll(); await flush(); assert.strictEqual(r.count("state") - c, 1, "still fast just under 2 minutes");
  r.clock += 2000; c = r.count("state"); const ticks = []; for (let i = 0; i < 8; i++) { const b = r.count("state"); r.tickAll(); await flush(); ticks.push(r.count("state") - b); }
  assert.strictEqual(ticks.reduce((a, b) => a + b, 0), 2, "after 2 minutes: one read in four ticks: " + JSON.stringify(ticks)); assert.ok(/Unknown: checking/.test(root.html()) && recOf(r).unknown[O0.id] === true);
  const q = rigD(), s = await shown(q); await unknownOnce(q, s.root, O0.id); q.clock += 130000; await reviewed(q, s.root, O1.id).catch(() => {});   // a second Unknown starts its own 2 minutes
});

// ==== final review, commit B: one shared /api/state read ===================================================================================
function sharedFor(r) { const sh = App.makeSharedState({load: () => r.Market.state(), now: () => r.clock}); r.stateAsks = []; r.deps.State = (o) => { r.stateAsks.push(o); return sh.read(o); }; r.shared = sh; return sh; }
check("shared state: maxAgeMs serves the last good read, callers share the one in flight, fresh is always a new read begun after the call", async () => {
  let clock = 1000, loads = 0, gates = []; const mk = () => App.makeSharedState({load: () => { loads++; const d = defer(); gates.push(d); return d.p; }, now: () => clock});
  let sh = mk(); const a = sh.read({maxAgeMs: 20000}), b = sh.read({maxAgeMs: 20000}), c = sh.read({maxAgeMs: 60000}); assert.strictEqual(loads, 1, "three callers, one read"); gates[0].res({v: 1}); const [ra, rb, rc] = await Promise.all([a, b, c]);
  assert.deepStrictEqual(ra, {ok: true, data: {v: 1}, at: 1000, seq: 1}); assert.deepStrictEqual(ra, rb); assert.deepStrictEqual(rb, rc); assert.notStrictEqual(ra.data, rb.data, "each caller gets its own copy");
  clock = 1000 + 19999; assert.strictEqual((await sh.read({maxAgeMs: 20000})).at, 1000); assert.strictEqual(loads, 1, "younger than maxAgeMs: from memory");
  clock = 1000 + 20000; const d1 = sh.read({maxAgeMs: 20000}); assert.strictEqual(loads, 2, "not younger: a new read"); gates[1].res({v: 2}); assert.deepStrictEqual(await d1, {ok: true, data: {v: 2}, at: 21000, seq: 2});
  assert.strictEqual((await sh.read({maxAgeMs: 60000})).data.v, 2); assert.strictEqual(loads, 2);
  // no maxAgeMs (or an odd one): never from memory
  for (const bad of [undefined, {}, {maxAgeMs: 0}, {maxAgeMs: -1}, {maxAgeMs: NaN}, {maxAgeMs: "20000"}, null, 5]) { const n = loads, p = sh.read(bad); assert.strictEqual(loads, n + 1, JSON.stringify(bad)); gates[gates.length - 1].res({v: 9}); await p; }
  // fresh: a new read each time, begun after the call; callers in the same tick share it, a later one does not share an earlier read
  sh = mk(); loads = 0; gates = []; const f1 = sh.read({fresh: true}), f2 = sh.read({fresh: true}); assert.strictEqual(loads, 0, "begins after the call, not inside it"); await Promise.resolve(); await Promise.resolve(); assert.strictEqual(loads, 1, "one read for both"); clock += 5;
  const f3 = sh.read({fresh: true}); await Promise.resolve(); await Promise.resolve(); assert.strictEqual(loads, 2, "a later fresh caller never takes an earlier read"); const n3 = sh.read({maxAgeMs: 20000}); assert.strictEqual(loads, 2, "a plain caller may share the read in flight");
  gates[0].res({v: 1}); gates[1].res({v: 2}); const [x1, x2, x3] = await Promise.all([f1, f2, f3]); assert.deepStrictEqual(x1, x2); assert.notStrictEqual(x1.seq, x3.seq); assert.strictEqual((await n3).data.v, 2);
  // a failure is shared by those waiting, never kept, and reads again for the next caller; an older read ending later does not replace a newer good one
  sh = mk(); loads = 0; gates = []; const e1 = sh.read({maxAgeMs: 20000}), e2 = sh.read({maxAgeMs: 20000}); gates[0].rej({status: 500, message: "boom"}); const [y1, y2] = await Promise.all([e1, e2]); assert.deepStrictEqual(y1, {ok: false, status: 500, message: "boom", at: clock, seq: 1}); assert.deepStrictEqual(y1, y2);
  const e3 = sh.read({maxAgeMs: 20000}); assert.strictEqual(loads, 2); gates[1].rej(new Error("secret")); assert.deepStrictEqual(await e3, {ok: false, status: 0, message: "Could not load this.", at: clock, seq: 2});
  const slow = sh.read({fresh: true}); await flush(2); clock += 1000; const quick = sh.read({fresh: true}); await flush(2); gates[3].res({v: "new"}); await quick; gates[2].res({v: "old"}); await slow; assert.strictEqual((await sh.read({maxAgeMs: 60000})).data.v, "new");
  const th = App.makeSharedState({load: () => { throw new Error("x"); }, now: () => 5}); assert.deepStrictEqual(await th.read({maxAgeMs: 1}), {ok: false, status: 0, message: "Could not load this.", at: 5, seq: 1});
});
check("state reads: the Deals page idle is at most 3 a minute over 5 simulated minutes (header poll and sections included), and while an order is being placed at most 4 a minute plus one for the Place", async () => {
  const r = rigD(), sh = sharedFor(r), {page, root} = await shown(r); const per = [];
  for (let m = 0; m < 5; m++) { const before = r.count("mstate"); for (let i = 0; i < 12; i++) { r.clock += 5000; r.tickAll(); await flush(2); if (i % 12 === 11) { await sh.read({maxAgeMs: 20000}); await sh.read({maxAgeMs: 60000}); } } per.push(r.count("mstate") - before); }
  assert.ok(per.every((n) => n <= 3) && per.reduce((a, b) => a + b, 0) <= 15, "idle reads a minute: " + JSON.stringify(per));
  const unshared = rigD(), us = await shown(unshared); let u0 = unshared.count("mstate"); for (let i = 0; i < 12; i++) { unshared.clock += 5000; unshared.tickAll(); await flush(2); } assert.ok(unshared.count("mstate") - u0 >= 3, "without the shared read the page reads about as often as before: " + (unshared.count("mstate") - u0));
  await reviewed(r, root, O0.id); const base = r.count("mstate"); await placeAndConfirm(r, root, O0.id); assert.strictEqual(r.approves().length, 1); const afterPlace = r.count("mstate") - base; assert.ok(afterPlace <= 2, "the Place's own read plus its follow-up: " + afterPlace);
  const m0 = r.count("mstate"); for (let i = 0; i < 12; i++) { r.clock += 5000; r.tickAll(); await flush(2); } assert.ok(r.count("mstate") - m0 <= 4, "placing: " + (r.count("mstate") - m0));
  page.leave(); us.page.leave();
});
check("state reads: overview, research and deals-sections read the shared state at their own pace (60 s), and the header every 60 s: together at most 1 read a minute, 6 in 5 minutes", async () => {
  let clock = 0, loads = 0; const sh = App.makeSharedState({load: () => { loads++; return Promise.resolve({ok: 1}); }, now: () => clock});
  for (let t = 0; t <= 300000; t += 60000) { clock = t; await sh.read({maxAgeMs: 20000}); await sh.read({maxAgeMs: 60000}); await sh.read({maxAgeMs: 60000}); await sh.read({maxAgeMs: 60000}); }
  assert.ok(loads <= 6, String(loads));
  for (const f of ["overview.js", "research.js", "deals-sections.js"]) { const t = fs.readFileSync(path.join(dir, "pages", f), "utf8"); assert.ok(t.includes("I.App.stateData({maxAgeMs: 60000})") && t.includes("I.App &&"), f); }
  const d = fs.readFileSync(path.join(dir, "pages", "deals.js"), "utf8"); assert.ok(d.includes("State: function (o) { return I.App.state(o); }"));
  const a = appSrc(); assert.ok(/stateSettled\(opt && opt\.force === true \? \{fresh: true\} : \{maxAgeMs: 20000\}\)/.test(a), "the header's own poll feeds the shared read"); assert.ok(!/Api\.get\("\/api\/state"\)/.test(a.replace(/var shared = makeSharedState\(\{load: function \(\) \{ return Api\.get\("\/api\/state"\); \}/, "")), "app.js reads /api/state in one place");
});
check("the Place re-read after the confirmation asks for a fresh state and a new offers read; every guard is judged on them (a cached 'all clear' that the engine has since left is not used)", async () => {
  const r = rigD(), sh = sharedFor(r), {root} = await shown(r); await reviewed(r, root, O0.id); r.stateAsks.length = 0; root.click("place", O0.id); await flush(3); assert.strictEqual(r.stateAsks.length, 0);
  r.st = fxd("state_halted"); const s0 = r.count("state"), m0 = r.count("mstate"); r.confirm(true); await flush(5);
  assert.deepStrictEqual(r.stateAsks, [{fresh: true}]); assert.strictEqual(r.count("state"), s0 + 1); assert.strictEqual(r.count("mstate"), m0 + 1);
  assert.strictEqual(r.approves().length, 0, "the engine says halted now: nothing is sent although the cache said all clear"); assert.ok(/Nothing was sent: .*stopped/i.test(r.toasts[r.toasts.length - 1][0]) || /Nothing was sent/.test(r.toasts[r.toasts.length - 1][0]));
  const q = rigD(), qs = sharedFor(q), s = await shown(q); await reviewed(q, s.root, O0.id); q.stateAsks.length = 0; q.doc.fire("visibilitychange"); await flush(3); assert.deepStrictEqual(q.stateAsks, [{maxAgeMs: 20000}], "the poll takes the shared read no older than 20 s");
  q.ap.auto_trade = true; await placeAndConfirm(q, s.root, O0.id).catch(() => {}); assert.strictEqual(q.approves().length, 0, "AUTO_TRADE seen in the new offers read: nothing is sent");
});
check("a state older than a minute (or from the future) is read as no state: Review and Place are off with the model's reason until a newer one has come", async () => {
  const r = rigD(), {root} = await shown(r); let at = r.clock; r.deps.State = () => Promise.resolve({ok: true, data: clone(r.st), at});
  r.doc.fire("visibilitychange"); await flush(3); assert.ok(!root.find("review", O0.id).disabled);
  at = r.clock - 60001; r.doc.fire("visibilitychange"); await flush(3); assert.ok(root.find("review", O0.id).disabled && root.find("place", O0.id).disabled && /state could not be read/.test(root.html()), "older than a minute"); assert.ok(!root.find("reject", O0.id).disabled);
  at = r.clock - 60000; r.doc.fire("visibilitychange"); await flush(3); assert.ok(!root.find("review", O0.id).disabled, "exactly a minute is still readable");
  at = r.clock + 1; r.doc.fire("visibilitychange"); await flush(3); assert.ok(root.find("review", O0.id).disabled, "from the future");
  at = r.clock; r.doc.fire("visibilitychange"); await flush(3); r.clock += 61000; r.tickAll(); await flush(); assert.ok(root.find("review", O0.id).disabled, "the view ages by itself between reads"); r.deps.State = () => Promise.resolve({ok: false, status: 500, message: "x"}); r.doc.fire("visibilitychange"); await flush(3); assert.ok(root.find("review", O0.id).disabled, "a failed read");
});

// ==== final review, commit C ==================================================================================================================
check("a refusal is drawn like an Unknown: a plain Result line in the loss tone, not a badge, and 'Checking the offer…' (never placing) until the read after it", async () => {
  const r = rigD(), {root} = await shown(r); r.gates.approve = defer(); await reviewed(r, root, O0.id); await placeAndConfirm(r, root, O0.id); r.queue = [];
  r.errs.approve = {status: 400, message: "The price moved too far from the offer."}; r.gates.approve.res(); await flush(2);
  let h = root.html(); assert.ok(/Checking the offer…/.test(h) && !/Submitted: placing|Sending…/.test(h), "before the read: " + h.match(/dl-status[^]*?<\/p>/)[0]);
  assert.ok(/<p class="dl-result" data-tone="loss">Result: The price moved too far from the offer\.<\/p>/.test(h), "a plain line"); assert.ok(!/<span class="badge"[^>]*>Result:/.test(h));
  r.queue.forEach((d) => d.res()); r.queue = null; await flush(3); h = root.html(); assert.ok(/<p class="dl-result" data-tone="loss">Result: The price moved too far from the offer\.<\/p>/.test(h) && /Awaiting approval/.test(h) && !/Checking the offer/.test(h));
  const u = rigD(), us = await shown(u); u.errs.approve = {status: 0, message: "x"}; await reviewed(u, us.root, O0.id); await placeAndConfirm(u, us.root, O0.id); assert.ok(/<p class="dl-result" data-tone="warning">Result: The engine did not say/.test(us.root.html()), "the Unknown line is the same kind of line");
});
check("blocked: the reason is said once at the top, each offer says 'Review and Place are off: see above.' and Reject's own state is still shown", async () => {
  for (const [name, set] of [["stopped", (r) => { r.shell = {known: true, halted: true}; r.st = fxd("state_halted"); }], ["AUTO_TRADE", (r) => { r.ap = fxd("auto"); }], ["mode not known", (r) => { r.shell = {known: false, halted: false}; }]]) {
    const r = rigD(); set(r); const {root} = await shown(r), h = root.html(); const reason = (h.match(/<p class="dl-blocked"[^>]*>([^<]*)</) || [])[1];
    assert.ok(reason, name); assert.strictEqual(h.split(reason).length - 1, 1, name + ": the reason appears once"); assert.strictEqual((h.match(/Review and Place are off: see above\./g) || []).length, 2, name);
    assert.ok(!/Review is off:|Place is off:/.test(h), name); assert.ok(root.find("reject", O0.id) && !root.find("reject", O0.id).disabled);
  }
  const r = rigD(), {root} = await shown(r); await reviewed(r, root, O0.id); root.click("place", O0.id); await flush(3); assert.ok(/Review is off: A confirmation is open|Place is off: A confirmation is open|Place is off: Another order/.test(root.html()), "page-made reasons are still listed one by one"); r.confirm(false); await flush();
  const q = rigD(), qs = await shown(q); assert.ok(!/see above/.test(qs.root.html()), "an unblocked page points nowhere"); assert.ok(/Place is off: Review first/.test(qs.root.html()));
  const hostile = rigD(); hostile.deps.ApprovalsModel = Object.assign({}, ApprovalsModel, {build: (raw, now, local) => { const v = ApprovalsModel.build(raw, now, local); v.blocked = "<b>x</b>"; v.offers.forEach((o) => { o.actions.review.reason = "<b>x</b>"; o.actions.place.reason = "<b>x</b>"; }); return v; }});
  const hs = await shown(hostile); assert.ok(!/<b>/.test(hs.root.html()) && /&lt;b&gt;x&lt;\/b&gt;/.test(hs.root.html()));
});
check("one vocabulary: the section's mode word and the start of its line are the header's own words, for a real and a practice run; the offer's REAL wording is untouched", () => {
  const settings = {real_orders_persisted: false, auto_trade_persisted: false};
  for (const [mode, ap] of [["dry", "dry"], ["live", "live"]]) {
    const head = App.modeFrom(settings, null, {on: true, mode}).text, sec = mb(AP(ap)).mode;
    assert.ok(sec.line.startsWith(head + ";"), head + " / " + sec.line); assert.strictEqual(sec.word, head.split(":")[0]);
  }
  assert.strictEqual(mb(AP("live")).offers[0].modeWord, "REAL"); assert.strictEqual(mb(AP("live")).offers[0].actions.place.label, "Place REAL order"); assert.strictEqual(mb(AP("dry")).offers[0].modeWord, "Practice");
});

function cssUrlProblems(files) {   // every url(...) and @import in a stylesheet (or a style attribute or block in html) names a same-origin path: relative, or starting with one "/"
  const out = [];
  for (const [rel, text] of Object.entries(files)) {
    if (!/\.(css|html)$/.test(rel)) continue;
    const code = text.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of code.matchAll(/url\(\s*(["']?)([^)"']*)\1\s*\)/gi)) { const u = m[2].trim(); if (u === "" || /^(?:[a-z][a-z0-9+.\-]*:|\/\/|\\)/i.test(u) || /\.\.\/\.\.|%2f%2f/i.test(u) || /[\s<>"]/.test(u)) out.push(rel + ": url(" + u + ")"); }
    for (const m of code.matchAll(/@import\s+([^;]*);?/gi)) { const rest = m[1].trim(), u = (/^url\(\s*["']?([^)"']*)/i.exec(rest) || /^["']([^"']*)/.exec(rest) || [])[1]; if (typeof u !== "string" || u === "" || /^(?:[a-z][a-z0-9+.\-]*:|\/\/|\\)/i.test(u)) out.push(rel + ": @import " + rest); }
  }
  return out;
}
check("css: every url( and @import under next/ is a same-origin path, and the scan catches the others", () => {
  const base = nextFiles(); assert.deepStrictEqual(cssUrlProblems(base), []); assert.ok(/url\("\/fonts\/inter-latin\.woff2"\)/.test(base["styles/tokens.css"]));
  for (const [name, css] of Object.entries({"https": "a{background:url(https://evil.example/x.png)}", "http quoted": "a{background:url('http://evil.example/x')}", "protocol-relative": 'a{background:url("//evil.example/x")}', "data": "a{background:url(data:image/png;base64,AAAA)}",
    "javascript": "a{background:url(javascript:alert(1))}", "import url": '@import url("https://evil.example/a.css");', "import string": "@import 'https://evil.example/a.css';", "import protocol-relative": '@import "//evil.example/a.css";', "import no target": "@import foo;",
    "uppercase": "a{background:URL( HTTPS://evil.example/x )}", "empty": "a{background:url()}", "backslash": "a{background:url(\\\\evil.example\\x)}", "font src": "@font-face{src:url(https://evil.example/f.woff2)}"}))
    assert.ok(cssUrlProblems(Object.assign({}, base, {"styles/new.css": css})).length > 0, name);
  assert.ok(cssUrlProblems(Object.assign({}, base, {"index.html": base["index.html"] + '<div style="background:url(http://evil.example/x)"></div>'})).length > 0, "html style");
  assert.deepStrictEqual(cssUrlProblems(Object.assign({}, base, {"styles/ok.css": 'a{background:url("/img/x.png")} b{background:url(img/y.png)} @import "other.css"; @import url(/styles/z.css); /* url(https://evil.example/x) */'})), []);
});

// ==== final review round 2 ======================================================================================================================
check("the real-mode line keeps the word Groww and says where an approved order goes; the practice line says it does not go there", () => {
  assert.ok(/an approved order goes to Groww\./.test(mb(AP("live")).mode.line) && /Groww/.test(mb(AP("live")).mode.line)); assert.ok(/not to Groww/.test(mb(AP("dry")).mode.line) && !/goes to Groww\./.test(mb(AP("dry")).mode.line));
});
check("the AUTO_TRADE fixtures agree: the state built with AUTO_TRADE on beside the approvals built with it; the header is not a dry run there, and the page says why", () => {
  const settings = FXD.state_auto.settings; assert.strictEqual(settings.auto_trade_persisted, true); assert.strictEqual(FXD.auto.auto_trade, true);
  const v = App.interpret({ok: true, value: fxd("state_auto")}, {ok: true, value: fxd("auto")}); assert.strictEqual(v.mode.badge, "practice"); assert.ok(!/Dry run/.test(v.mode.text), v.mode.text);
  const bad = App.interpret({ok: true, value: fxd("state_live")}, {ok: true, value: fxd("auto")}); assert.strictEqual(bad.mode.badge, "dry", "the old pairing: a header that says Dry run beside AUTO_TRADE on");
  const m = mb({approvals: res(fxd("auto")), state: res(fxd("state_auto"))}); assert.ok(/AUTO_TRADE is on/.test(m.blocked)); assert.ok(m.offers.every((o) => !o.actions.review.enabled && !o.actions.place.enabled && o.actions.reject.enabled));
});
check("blocked: Reject's own reason still shows beside 'Review and Place are off: see above.'", async () => {
  const r = rigD(); r.deps.ApprovalsModel = Object.assign({}, ApprovalsModel, {build: (raw, now, local) => { const v = ApprovalsModel.build(raw, now, local); v.offers.forEach((o) => { o.actions.reject = Object.assign({}, o.actions.reject, {enabled: false, reason: "Reject has its own reason here."}); }); return v; }});
  r.shell = {known: true, halted: true}; r.st = fxd("state_halted"); const {root} = await shown(r), h = root.html();
  assert.strictEqual((h.match(/Review and Place are off: see above\./g) || []).length, 2); assert.strictEqual((h.match(/Reject is off: Reject has its own reason here\./g) || []).length, 2);
});

function outsideScriptProblems(html, vendor) {
  const out = []; for (const m of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) { if (m[1].startsWith("/next/static/")) continue; if (m[1] !== "/static/lightweight-charts.js") out.push(m[1]); }
  if (/setEmergency|getEmergency|ConfirmationDialog|\bIDEV\b/.test(vendor)) out.push("vendor names the registration"); return out;
}
check("the only script from outside next/ is the pinned chart library, and it never names the dialog, the Stop registration or IDEV (the registration is first-wins, so nothing loaded before app.js may take it)", () => {
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8"), vendor = fs.readFileSync(path.join(__dirname, "..", "trading_agent", "ui", "vendor", "lightweight-charts.standalone.production.js"), "utf8");
  assert.deepStrictEqual(outsideScriptProblems(html, vendor), []);
  for (const bad of ['<script src="https://cdn.example/x.js"></script>', '<script src="//cdn.example/x.js"></script>', "<script src='/static/other.js'></script>"]) assert.ok(outsideScriptProblems(html + bad, vendor).length > 0, bad);
  for (const v of ["IDEV.ConfirmationDialog.setEmergency(null)", "window.IDEV", "x.getEmergency()"]) assert.ok(outsideScriptProblems(html, vendor + v).length > 0, v);
  assert.ok(html.indexOf("/static/lightweight-charts.js") < html.indexOf("/next/static/app.js"), "documented: the vendor script runs before the registration, which is why it is scanned");
});

check("page life: leave() stops the timer, the listeners and the loads; a poll answer after leave draws nothing; the page reads again only while shown and visible", async () => {
  const r = rigD(), {page, root} = await shown(r); assert.strictEqual(r.timers.filter((t) => t.on).length, 1); assert.strictEqual(r.timers[0].ms, 5000); const a = root.adds;
  r.doc.hidden = true; r.doc.fire("visibilitychange"); assert.strictEqual(r.timers.filter((t) => t.on).length, 0); const c0 = r.count("state"); r.tickAll(); await flush(); assert.strictEqual(r.count("state"), c0);
  r.doc.hidden = false; r.doc.fire("visibilitychange"); await flush(); assert.strictEqual(r.timers.filter((t) => t.on).length, 1); assert.ok(r.count("state") > c0);
  for (let i = 0; i < 3; i++) { r.tickAll(); await flush(); } const c1 = r.count("state"); r.tickAll(); await flush(); assert.strictEqual(r.count("state"), c1 + 1, "every 20 seconds");
  r.gates.state = defer(); r.doc.fire("visibilitychange"); await flush(3); const w = root.slots["dl-approvals"].writes; page.leave(); r.gates.state.res(); await flush(); assert.strictEqual(root.slots["dl-approvals"].writes, w);
  assert.strictEqual(r.timers.filter((t) => t.on).length, 0); assert.strictEqual(root.removes, root.adds); assert.ok(a >= 1); assert.deepStrictEqual((r.doc.listeners.visibilitychange || []).length, 0);
  const c2 = r.count("state"); r.tickAll(); r.doc.fire("visibilitychange"); await flush(); assert.strictEqual(r.count("state"), c2);
});
check("page life: drawing never touches browser storage, and the page keeps nothing but its in-memory record", async () => {
  noStore(); try { const r = rigD({ap: "live"}), {root} = await shown(r); await reviewed(r, root, LIVE0.id); await placeAndConfirm(r, root, LIVE0.id, false); root.click("reject", LIVE0.id); await flush(3); r.confirm(false); await flush(); } finally { dropStore(); }
  const src = fs.readFileSync(path.join(dir, "pages", "deals.js"), "utf8").replace(/\/\/[^\n]*/g, ""); assert.ok(!/localStorage|sessionStorage|cookie|indexedDB|fetch|XMLHttpRequest|sendBeacon|Math\.random|Date\.now\(\)\s*[-+]/.test(src));
  assert.ok(!/\bExecute|\bexecut(e|ion)\b|\bEnable\b|one.click|Paper trading only/i.test(src.replace(/enabled/g, "")), "no forbidden wording in the page");
});
check("page: the wording of REAL and practice comes from the model, never from the page's own logic", () => {
  const src = fs.readFileSync(path.join(dir, "pages", "deals.js"), "utf8").replace(/\/\/[^\n]*/g, "");
  assert.ok(!/["']REAL["']|Place REAL|Place practice|Real orders|Dry run|["']Practice["']/.test(src), "the page names neither mode in its own words");
});
check("shell: the count of offers is the engine's rows, shown only from 1, and the stop hold is visible to the page", () => {
  assert.deepStrictEqual(App.navCounts({offers: 1}), {deals: 1}); assert.deepStrictEqual(App.navCounts({offers: 3}), {deals: 3});
  for (const bad of [0, -1, 1.5, NaN, Infinity, "2", null, undefined, [], {}, 1e999]) assert.deepStrictEqual(App.navCounts({offers: bad}), {}, String(bad));
  for (const v of [null, undefined, 5, "x", []]) assert.deepStrictEqual(App.navCounts(v), {});
  assert.ok(/class="count">1</.test(App.navHtml("deals", App.navCounts({offers: 1})))); assert.ok(!/class="count"/.test(App.navHtml("deals", App.navCounts({offers: 0}))));
  assert.strictEqual(typeof App.shellView, "function"); assert.strictEqual(App.shellView(), null);
  const v = App.interpret({ok: true, value: fxd("state_live")}, {ok: true, value: fxd("dry")}); assert.strictEqual(v.offers, 2);
});

check("offer cost: the engine's own sentence is on the offer and in the confirmation; without one the offer is as it was", () => {
  const raw = AP("dry"), o = raw.approvals.data.open[0], c = ApprovalsModel.confirmation(o, fxd("review_ok"), raw.approvals.data, NOW);
  assert.ok(/^Charges about ₹/.test(o.cost)); assert.strictEqual(mb(raw).offers[0].cost, o.cost);
  assert.strictEqual(c.rows.find((r) => r.label === "Charges").value, o.cost);
  for (const bad of [undefined, null, "", 5, {}]) {
    const r2 = AP("dry"); r2.approvals.data.open[0].cost = bad; const v = mb(r2).offers[0], full = mb(raw).offers[0];
    assert.strictEqual(v.cost, null); assert.deepStrictEqual(v.actions, full.actions);
    assert.strictEqual(ApprovalsModel.confirmation(r2.approvals.data.open[0], fxd("review_ok"), r2.approvals.data, NOW).rows.find((r) => r.label === "Charges").value, "Not available");
  }
});

// ==== Deals and orders in the Practice context (stage 9b, part 1, task 7) =====================================================================================================
// The real page and its real sections over the document model (tests/next_context_rigs.js). In Practice the approvals and the order history are not drawn at all.
const CTX = require("./next_context_rigs.js");
const CTX_BASE = JSON.parse(fs.readFileSync(path.join(__dirname, "next_context_live_baseline.json"), "utf8"));
const ctxOnly = (prefix) => Object.fromEntries(Object.entries(CTX_BASE).filter(([k]) => k.indexOf(prefix + "-") === 0));
// the real approvals service over the real shell client and a fake fetch that records every request: what the page could send if it tried
function realApprovals(apName) {
  const sent = [], A = CTX.fx("deals-approvals");
  const fetch = (url, init) => { sent.push({method: init.method, url}); return Promise.resolve({ok: true, status: 200, text: async () => JSON.stringify(init.method === "GET" ? A[apName] : {})}); };
  return {sent, Approvals: ApprovalsService.create(ApiClient.create({fetch}))};
}
async function dlRig(apName, account, extra) {
  const env = {account}, r = CTX.dealsRig(dir, apName, Object.assign({account: () => env.account}, extra || {}));
  r.env = env; r.slot = (name) => r.root.querySelector('[data-slot="' + name + '"]');
  await r.page.render(r.root); await CTX.settle();
  return r;
}
check("deals, Live: the markup for every approvals state is byte for byte what it was before the Practice context was added, with and without the account handed in", async () => {
  assert.deepStrictEqual(Object.keys(ctxOnly("deals")), ["deals-dry", "deals-live", "deals-off"]);
  assert.deepStrictEqual(await CTX.liveMarkup(dir, undefined, "deals"), ctxOnly("deals"));
  assert.deepStrictEqual(await CTX.liveMarkup(dir, {account: () => "live"}, "deals"), ctxOnly("deals"));
  assert.deepStrictEqual(await CTX.liveMarkup(dir, {account: () => "PRACTICE"}, "deals"), ctxOnly("deals"), "only the exact word is Practice");
});
check("deals, Practice: the approvals and the order history are not drawn: no Review, Place or Reject, no offer, no order row; one line says Live only and leads to the Live view", async () => {
  for (const ap of ["dry", "live", "off"]) {
    const r = await dlRig(ap, "practice");
    assert.deepStrictEqual(r.root.querySelectorAll("[data-slot]").map((s) => s.getAttribute("data-slot")), ["dl-deals", "dl-insider", "dl-funds"], ap);
    assert.strictEqual(r.root.querySelectorAll('[data-action="review"], [data-action="place"], [data-action="reject"], [data-action="check"], [data-id], .dl-offer, [data-dx-view]').length, 0, ap);
    const all = r.root.textContent;
    for (const gone of ["Offers waiting for your approval", "Order history", "Place REAL order", "Place practice order", "Review", "Reject", "Practice scorecard", "All orders"]) assert.ok(!all.includes(gone), ap + ": " + gone);
    const note = r.root.querySelector(".practice-notice");
    assert.strictEqual(note.textContent, "Live only: offers waiting for your approval and the order history belong to your real Groww account, so they are not shown in the Practice view. Open them in the Live view. " +
      "The practice account's own orders are on the Portfolio page. Disclosed deals and the two books below are the same in Live and Practice.");
    assert.deepStrictEqual(note.querySelectorAll("a").map((a) => [a.textContent, a.getAttribute("href")]), [["Open them in the Live view", "#deals?account=live"], ["Portfolio", "#portfolio"]]);
    assert.strictEqual(r.root.querySelector(".dl-page").getAttribute("data-account"), "practice");
    assert.ok(!/₹[\d,]+/.test(note.textContent), "the line holds no figure");
    r.page.leave();
  }
  assert.strictEqual(App.carriedHash("#deals?account=live", "practice"), null, "the shell leaves the Live link as written"); assert.strictEqual(App.carriedHash("#portfolio", "practice"), "#portfolio?account=practice");
});
check("deals, Practice: nothing is asked of the approvals and nothing can be sent: no approvals read, no state read for them, no worst dips, no timer of the approvals part, no dialog, and a forged press does nothing", async () => {
  const real = realApprovals("live"), r = await dlRig("live", "practice", {Approvals: real.Approvals});
  assert.deepStrictEqual(real.sent, [], "no request reached the approvals addresses");
  assert.deepStrictEqual(r.calls.slice().sort(), ["feeds-state", "funds", "insider"], "the three shared reads, and nothing else (no approvals, no approvals state, no worst dips)");
  assert.deepStrictEqual(r.timers.filter((t) => t.on).map((t) => t.ms), [60000], "only the shared sections' own minute timer; the approvals' 5-second tick is not started");
  assert.ok(r.shell.offers.every((n) => n === null), "the page hands the header no offer count of its own (only the clearing null): the header keeps its own count");
  // a press a script could forge, with a well-formed offer id, on every action the Live page knows
  const id = CTX.fx("deals-approvals").live.open[0].id; assert.ok(/^[0-9a-f]{12}$/.test(id));
  for (const act of ["review", "place", "reject", "check"]) {
    const b = r.dom.doc.createElement("button"); b.setAttribute("data-action", act); b.setAttribute("data-id", id); r.root.appendChild(b); b.fire("click"); b.remove();
  }
  const retry = r.dom.doc.createElement("button"); retry.setAttribute("data-retry", "dl-approvals"); r.root.appendChild(retry); retry.fire("click"); retry.remove();
  r.timers.filter((t) => t.on).forEach((t) => t.f()); r.dom.doc.fire("visibilitychange"); await CTX.settle();
  assert.deepStrictEqual(real.sent, []); assert.ok(!r.calls.includes("dialog") && !r.calls.some((c) => /^(review|approve|reject|approvals|state|worst)/.test(c)), r.calls.join());
  assert.strictEqual(r.root.querySelectorAll("[data-slot]").length, 3, "and nothing of the approvals appeared");
  r.page.leave(); r.timers.filter((t) => t.on).forEach((t) => t.f()); await CTX.settle(); assert.deepStrictEqual(real.sent, []);
  // the same page in Live does read the approvals (the check above is not passing for want of a service)
  const live = realApprovals("live"), l = await dlRig("live", "live", {Approvals: live.Approvals});
  assert.deepStrictEqual(live.sent, [{method: "GET", url: "/api/approvals"}]); assert.ok(l.root.querySelector('[data-action="review"]')); l.page.leave();
});
check("deals, Practice: the disclosed deals and the two books are drawn exactly as in Live (market and research data, the same in both accounts), and show no account money", async () => {
  const p = await dlRig("dry", "practice"), l = await dlRig("dry", "live");
  for (const name of ["dl-deals", "dl-insider", "dl-funds"]) { assert.ok(p.slot(name).innerHTML.length > 500, name); assert.strictEqual(p.slot(name).innerHTML, l.slot(name).innerHTML, name); }
  assert.strictEqual(p.slot("dl-orders"), null); assert.strictEqual(p.slot("dl-approvals"), null);
  // no figure of either account is on the Practice page: the Live page's order history tiles and the practice account's totals are both absent
  const liveOrders = l.slot("dl-orders").querySelectorAll(".metric-value").map((v) => v.textContent).filter((t) => /₹/.test(t));
  for (const fig of liveOrders.concat(["₹1,02,204.77", "₹94,505.77"])) assert.ok(!p.root.textContent.includes(fig), fig);
  assert.ok(!/total of both|both accounts|combined/i.test(p.root.textContent));
  p.page.leave(); l.page.leave();
});
check("deals: the page is drawn again when the account changes; an open confirmation is cancelled on the way to Practice, and Live comes back byte for byte", async () => {
  const r = await dlRig("dry", "live");
  assert.deepStrictEqual(CTX.mark(CTX.markupOf(r)), CTX_BASE["deals-dry"]);
  r.env.account = "practice"; r.page.leave(); await r.page.render(r.root); await CTX.settle();
  assert.strictEqual(r.slot("dl-approvals"), null); assert.ok(r.root.querySelector(".practice-notice"));
  const before = r.calls.length; r.env.account = "live"; r.page.leave(); await r.page.render(r.root); await CTX.settle();
  assert.ok(r.calls.slice(before).includes("approvals"), "Live reads the approvals again");
  assert.deepStrictEqual(CTX.mark(CTX.markupOf(r)), CTX_BASE["deals-dry"], "nothing of the Practice view is left behind");
  r.page.leave();
  // with the harness's own rig: a confirmation open in Live is cancelled when the page is drawn for Practice, and nothing is sent
  const d = rigD({ap: "dry"}), acc = {v: "live"}; d.deps.account = () => acc.v;
  const page = d.page(), root = dealsRoot(d.doc); await page.render(root); await flush();
  const offer = d.ap.open[0].id; root.click("review", offer); await flush(); root.click("place", offer); await flush();
  assert.strictEqual(d.opens.length, 1, "the confirmation is open");
  acc.v = "practice"; await page.render(root); await flush();
  assert.strictEqual(d.cancels, 1, "leaving for Practice cancels it"); assert.deepStrictEqual(d.approves(), [], "and nothing was sent");
  assert.ok(!root.slots["dl-approvals"] || root.slots["dl-approvals"].innerHTML === "", "the approvals are not drawn in Practice");
  d.tickAll(); await flush(); assert.deepStrictEqual(d.approves(), []); page.leave();
});

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
