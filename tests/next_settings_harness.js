// Drives the Settings page's sending side (stage 9, part C, task 13) in trading_agent/ui/next/ under Node, with fakes for the network:
// the Api client's third, separate frozen list (settingsPost) and services/settings-service.js. Prints {"n": checks run, "failures": [...]} for tests/test_next_settings.py.
// Invented names only. Nothing here depends on the date.
const assert = require("assert");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const Api = require(path.join(dir, "services", "api-client.js"));
const SettingsService = require(path.join(dir, "services", "settings-service.js"));

const failures = []; let n = 0;
const pending = [];
function check(name, fn, ms) { n++; pending.push({name, fn, ms}); }
const LIMIT_MS = 5000;
let finished = false;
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
const refusal = async (promise) => { try { await promise; } catch (e) { return e; } throw new Error("expected a refusal, but it resolved"); };

const SEVEN = ["/api/settings", "/api/approvals/enable", "/api/approvals/budget", "/api/approvals/max-order", "/api/integration/run", "/api/digest/preview", "/api/reset"];
const REFUSED = "That address is not one the dashboard may call.";

// ---- the Api client: the third list ----------------------------------------------------------------------------------------
check("api: the seven exact paths send one same-origin POST each, with the JSON body", async () => {
  for (const p of SEVEN) {
    const f = fakeFetch(200, {ok: true}), c = Api.create({fetch: f});
    const r = await c.settingsPost(p, {x: 1});
    assert.deepStrictEqual(r, {ok: true}, p);
    assert.strictEqual(f.calls.length, 1, p);
    const call = f.calls[0];
    assert.strictEqual(call.path, p);
    assert.strictEqual(call.init.method, "POST"); assert.strictEqual(call.init.body, '{"x":1}');
    assert.strictEqual(call.init.credentials, "same-origin"); assert.strictEqual(call.init.redirect, "error"); assert.strictEqual(call.init.cache, "no-store");
    assert.deepStrictEqual(call.init.headers, {"Content-Type": "application/json", "Accept": "application/json"});
  }
});
check("api: near misses send nothing and answer needsWord null", async () => {
  const bad = ["/api/settings/", "/api/Settings", "/api/settings?x=1", "/api/settings ", " /api/settings", "/api/approvals/enable/", "/api/approvals/Enable", "/api/groww-test", "/api/kill-switch",
    "/api/approvals/approve", "/api/approvals/review", "/api/approvals/reject", "/api/approvals/state", "/api/approvals", "//evil.example/api/settings", "https://x.example/api/settings", "/api/reset ", "/api/reset\n",
    "/api/%72eset", "/api/approvals%2fenable", "/api/approvals/enable%00", "/api//settings", "/api/../api/settings", "/api/settings#x", "/api/settings\\", "api/settings", "/replay/api/trials", "/api/order", "/api/practice/reset-to-groww",
    "/api/integration/run?x", "/api/digest/preview/", "/api/digest", "/api/health", "", "/", null, undefined, 5, {}, ["/api/settings"], {toString: () => "/api/settings"}];
  for (const p of bad) {
    const f = fakeFetch(200, {ok: true}), c = Api.create({fetch: f});
    const e = await refusal(c.settingsPost(p, {}));
    assert.strictEqual(e.status, 0, String(p)); assert.strictEqual(e.message, REFUSED, String(p)); assert.strictEqual(e.needsWord, null, String(p));
    assert.strictEqual(f.calls.length, 0, "sent: " + String(p));
  }
});
check("api: a body that is not a plain object sends nothing", async () => {
  for (const b of [null, undefined, "x", 5, true, [], [1]]) {
    const f = fakeFetch(200, {}), c = Api.create({fetch: f});
    const e = await refusal(c.settingsPost("/api/settings", b));
    assert.strictEqual(e.status, 0); assert.strictEqual(e.needsWord, null); assert.strictEqual(f.calls.length, 0);
  }
  const cyc = {}; cyc.me = cyc; const f2 = fakeFetch(200, {});
  assert.strictEqual((await refusal(Api.create({fetch: f2}).settingsPost("/api/settings", cyc))).status, 0); assert.strictEqual(f2.calls.length, 0);
});
check("api: a body with another prototype or an own toJSON is refused and sends nothing", async () => {
  for (const b of [new Date(), Object.create({a: 1}), {toJSON: () => ({evil: 1})}, new (class X { constructor() { this.a = 1; } })(), new Map(), Object.assign(Object.create(null), {toJSON: () => 1})]) {
    const f = fakeFetch(200, {}), c = Api.create({fetch: f});
    const e = await refusal(c.settingsPost("/api/settings", b)); assert.strictEqual(e.status, 0); assert.strictEqual(e.needsWord, null); assert.strictEqual(f.calls.length, 0);
  }
  const f = fakeFetch(200, {}), c = Api.create({fetch: f}); await c.settingsPost("/api/settings", Object.assign(Object.create(null), {a: 1})); assert.strictEqual(f.calls[0].init.body, '{"a":1}');
});
check("api: post() and replayPost() and replayGet() refuse all seven (none is on the six-path or replay list), nothing sent", async () => {
  for (const p of SEVEN) {
    const f = fakeFetch(200, {}), c = Api.create({fetch: f});
    assert.strictEqual((await refusal(c.post(p, {}))).message, REFUSED, "post " + p);
    assert.strictEqual((await refusal(c.replayPost(p, {}))).message, REFUSED, "replayPost " + p);
    assert.strictEqual((await refusal(c.replayGet(p))).message, REFUSED, "replayGet " + p);
    assert.strictEqual(f.calls.length, 0, p);
  }
});
check("api: the six-path list and replay's lists are as they were: their addresses are still refused by settingsPost", async () => {
  const six = ["/api/kill-switch", "/api/groww/refresh", "/api/groww-report", "/api/approvals/review", "/api/approvals/approve", "/api/approvals/reject"];
  for (const p of six.concat(["/replay/api/trials", "/replay/api/trial/a-b/step"])) {
    const f = fakeFetch(200, {}), c = Api.create({fetch: f});
    assert.strictEqual((await refusal(c.settingsPost(p, {}))).message, REFUSED, p); assert.strictEqual(f.calls.length, 0, p);
  }
  for (const p of six) {   // and the six still send through post()
    const f = fakeFetch(200, {ok: 1}), c = Api.create({fetch: f}); assert.deepStrictEqual(await c.post(p, {}), {ok: 1}); assert.strictEqual(f.calls.length, 1);
  }
});
check("api: needsWord is REAL or OFF exactly for those exact strings, else null", async () => {
  const send = async (body) => { const c = Api.create({fetch: fakeFetch(400, body)}); return refusal(c.settingsPost("/api/settings", {})); };
  assert.strictEqual((await send({error: "Type REAL to confirm.", needs_word: "REAL"})).needsWord, "REAL");
  assert.strictEqual((await send({error: "Type OFF to confirm.", needs_word: "OFF"})).needsWord, "OFF");
  for (const w of ["real", "off", "OFF ", " OFF", "REAL ", "Off", "ENABLE", "RAISE", "HALT", "", 1, true, null, [], ["OFF"], {w: "OFF"}]) {
    const e = await send({error: "No.", needs_word: w}); assert.strictEqual(e.needsWord, null, JSON.stringify(w)); assert.strictEqual(e.status, 400);
  }
  assert.strictEqual((await send({error: "x"})).needsWord, null);
  assert.strictEqual((await send("not json")).needsWord, null);
  assert.strictEqual((await send("[\"REAL\"]")).needsWord, null);
  const e = await send({error: "Type OFF to confirm.", needs_word: "OFF"});
  assert.deepStrictEqual(Object.keys(e).sort(), ["message", "needsWord", "status"]); assert.strictEqual(e.message, "Type OFF to confirm.");
});
check("api: every other failure of settingsPost is {status, message, needsWord: null}", async () => {
  const e1 = await refusal(Api.create({fetch: () => Promise.reject(new Error("down"))}).settingsPost("/api/reset", {}));
  assert.deepStrictEqual(e1, {status: 0, message: "Could not reach the engine.", needsWord: null});
  const e2 = await refusal(Api.create({fetch: fakeFetch(500, "boom")}).settingsPost("/api/reset", {}));
  assert.deepStrictEqual(e2, {status: 500, message: "The engine answered with an error (500).", needsWord: null});
  const e3 = await refusal(Api.create({fetch: fakeFetch(403, {error: "HALT is set."})}).settingsPost("/api/reset", {}));
  assert.deepStrictEqual(e3, {status: 403, message: "HALT is set.", needsWord: null});
  const e4 = await refusal(Api.create({fetch: fakeFetch(200, "not json")}).settingsPost("/api/reset", {}));
  assert.deepStrictEqual(e4, {status: 200, message: "The engine's answer could not be read.", needsWord: null});
  const e5 = await refusal(Api.create({fetch: () => new Promise(() => {}), timeoutMs: 20}).settingsPost("/api/reset", {}));
  assert.deepStrictEqual(e5, {status: 0, message: "The engine did not answer in time.", needsWord: null});
  const e6 = await refusal(Api.create({fetch: undefined}).settingsPost("/api/reset", {}));
  assert.strictEqual(e6.status, 0); assert.strictEqual(e6.needsWord, null);
});
check("api: a failure of post() or get() still carries no needsWord (the six-path client is as it was)", async () => {
  const e = await refusal(Api.create({fetch: fakeFetch(400, {error: "x", needs_word: "REAL"})}).post("/api/kill-switch", {}));
  assert.deepStrictEqual(e, {status: 400, message: "x"});
  const g = await refusal(Api.create({fetch: fakeFetch(400, {error: "x", needs_word: "OFF"})}).get("/api/state"));
  assert.deepStrictEqual(g, {status: 400, message: "x"});
});
check("api: the export is frozen, offers settingsPost, and does not hold the list", () => {
  assert.ok(Object.isFrozen(Api)); assert.strictEqual(typeof Api.settingsPost, "function");
  assert.ok(!("SETTINGS_POSTS" in Api)); const c = Api.create({}); assert.ok(Object.isFrozen(c)); assert.ok(!("SETTINGS_POSTS" in c));
  assert.deepStrictEqual(Object.keys(c).sort(), ["askPost", "get", "post", "practiceGet", "practicePost", "replayGet", "replayPost", "researchPost", "settingsPost", "toolPost"]);
});

// ---- the service -----------------------------------------------------------------------------------------------------------
// a client double that records every call; any call but settingsPost is recorded with a question mark (a service must never make one)
function rig() {
  const calls = [], created = [];
  const client = {
    get: (p) => (calls.push(["GET?", p]), Promise.resolve({})),
    post: (p, b) => (calls.push(["POST?", p, b]), Promise.resolve({})),
    settingsPost: (p, b) => (calls.push([p, b]), Promise.resolve({ok: true})),
    replayGet: (p) => (calls.push(["replayGet?", p]), Promise.resolve({})),
    replayPost: (p, b) => (calls.push(["replayPost?", p, b]), Promise.resolve({}))
  };
  const base = Object.assign({}, client, {create: (o) => (created.push(o), Object.assign({}, client, {settingsPost: (p, b) => (calls.push([p, b, "limit " + o.timeoutMs]), Promise.resolve({ok: true}))}))});
  return {calls, created, base, client};
}
const CARD_KEYS = {
  order: ["auto_trade"],
  safeguards: ["price_band_filter", "asm_gsm_filter", "results_blackout_filter", "pledge_filter", "integration_check", "groww_gtt_stops", "groww_sell_t1", "groww_ddpi_confirmed"],
  alerts: ["notify_email_to", "notify_webhook_url", "heartbeat_url", "telegram_bot_token", "telegram_chat_id", "telegram_alerts", "telegram_commands"],
  watch: ["watch_investors", "watch_source", "bse_deals", "flows_breadth", "tradingview_screener"],
  emails: ["digest_morning_on", "digest_evening_on", "digest_morning", "digest_evening", "digest_writer", "digest_bulletin", "digest_charts"],
  checks: ["integration_claude"]
};
const TEXT_KEYS = ["notify_email_to", "notify_webhook_url", "heartbeat_url", "telegram_bot_token", "telegram_chat_id", "watch_source", "digest_morning", "digest_evening", "digest_writer"];
const sample = (k) => (TEXT_KEYS.includes(k) ? "sample text" : k === "watch_investors" ? "Sample Investor One, Sample Investor Two" : true);

check("service: the cards hold exactly their own keys, frozen", () => {
  const S = SettingsService;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S.CARD_KEYS)), CARD_KEYS);
  assert.ok(Object.isFrozen(S) && Object.isFrozen(S.CARD_KEYS));
  for (const k of Object.keys(CARD_KEYS)) assert.ok(Object.isFrozen(S.CARD_KEYS[k]), k);
  const all = [].concat(...Object.values(CARD_KEYS));
  assert.strictEqual(new Set(all).size, all.length, "no key in two cards");
  for (const forbidden of ["groww_live_orders", "market", "paper_starting_cash", "forward_start", "allowed_hosts", "watch_investor"]) assert.ok(!all.includes(forbidden), forbidden);
  assert.deepStrictEqual(Object.keys(S).sort(), ["CARD_KEYS", "budget", "create", "disable", "enable", "forget", "maxOrder", "preview", "runCheck", "save"]);
});
check("service: save sends each card's own keys to /api/settings and nothing else", async () => {
  for (const card of Object.keys(CARD_KEYS)) {
    const r = rig(), S = SettingsService.create(r.base), changes = {};
    for (const k of CARD_KEYS[card]) changes[k] = sample(k);
    const out = await S.save(card, changes);
    assert.deepStrictEqual(out, {ok: true}); assert.strictEqual(r.calls.length, 1, card); assert.strictEqual(r.calls[0][0], "/api/settings");
    assert.deepStrictEqual(r.calls[0][1], changes, card);
    assert.deepStrictEqual(r.created, [{timeoutMs: 60000}], "the only client made is the preview's, and a save does not use it");
    assert.strictEqual(r.calls[0].length, 2, "a save goes through the plain client");
  }
});
check("service: save sends only what was passed (one key of the card)", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  await S.save("emails", {digest_morning: "07:30"});
  assert.deepStrictEqual(r.calls, [["/api/settings", {digest_morning: "07:30"}]]);
  await S.save("alerts", {notify_email_to: ""});
  assert.deepStrictEqual(r.calls[1], ["/api/settings", {notify_email_to: ""}]);
});
check("service: a key of another card, an unknown key, or a key that must never be sent sends nothing", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  const bad = [["order", {price_band_filter: false}], ["safeguards", {auto_trade: true}], ["alerts", {digest_morning: "07:30"}], ["watch", {telegram_alerts: true}], ["emails", {integration_claude: true}],
    ["checks", {integration_check: true}], ["order", {auto_trade: true, extra: 1}], ["order", {groww_live_orders: true}], ["order", {GROWW_LIVE_ORDERS: "true"}], ["safeguards", {groww_live_orders: true, price_band_filter: true}],
    ["watch", {market: "us"}], ["watch", {watch_investor: "Sample Investor One"}], ["order", {paper_starting_cash: 1}], ["order", {forward_start: "2026-01-01"}], ["alerts", {allowed_hosts: "x.example"}],
    ["order", {confirm_real: "REAL"}], ["safeguards", {confirm_off: "OFF"}], ["order", {words: 1}], ["order", {constructor: 1}], ["order", {toString: 1}]];
  for (const [card, ch] of bad) { const e = await refusal(S.save(card, ch)); assert.strictEqual(e.status, 0, JSON.stringify([card, ch])); assert.ok(typeof e.message === "string" && e.message !== ""); }
  const withProto = JSON.parse('{"__proto__": {"auto_trade": true}}'); assert.strictEqual((await refusal(S.save("order", withProto))).status, 0);
  assert.deepStrictEqual(r.calls, []);
});
check("service: a card that is not one of the six, or a changes value that is not a plain non-empty object, sends nothing", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  for (const card of ["", "Order", "order ", "orders", "__proto__", "constructor", "toString", "hasOwnProperty", "prototype", null, undefined, 5, {}, ["order"], true])
    assert.strictEqual((await refusal(S.save(card, {auto_trade: true}))).status, 0, JSON.stringify(card));
  for (const ch of [null, undefined, "x", 5, true, [], [{auto_trade: true}], {}]) assert.strictEqual((await refusal(S.save("order", ch))).status, 0, JSON.stringify(ch));
  assert.deepStrictEqual(r.calls, []);
});
check("service: a value of the wrong type sends nothing", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  const bad = [["order", {auto_trade: "true"}], ["order", {auto_trade: 1}], ["order", {auto_trade: null}], ["order", {auto_trade: undefined}], ["safeguards", {price_band_filter: "off"}], ["safeguards", {groww_sell_t1: 0}],
    ["alerts", {notify_email_to: null}], ["alerts", {notify_email_to: 5}], ["alerts", {telegram_alerts: "yes"}], ["alerts", {heartbeat_url: true}], ["alerts", {telegram_bot_token: {x: 1}}],
    ["watch", {watch_investors: 5}], ["watch", {watch_investors: [1]}], ["watch", {watch_investors: [["x"]]}], ["watch", {bse_deals: "on"}], ["emails", {digest_morning: 730}], ["emails", {digest_writer: true}],
    ["emails", {digest_morning_on: "true"}], ["checks", {integration_claude: "false"}], ["checks", {integration_claude: NaN}], ["emails", {digest_charts: []}]];
  for (const [card, ch] of bad) assert.strictEqual((await refusal(S.save(card, ch))).status, 0, JSON.stringify([card, ch]));
  assert.deepStrictEqual(r.calls, []);
  await S.save("watch", {watch_investors: ["Sample Investor One", "Sample Investor Two"]});   // the engine takes a list of names too
  assert.deepStrictEqual(r.calls, [["/api/settings", {watch_investors: ["Sample Investor One", "Sample Investor Two"]}]]);
});
check("service: words are only {real: true} and {off: true}, add exactly the two fields, and are never sent otherwise", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  await S.save("order", {auto_trade: true}, {real: true});
  assert.deepStrictEqual(r.calls[0], ["/api/settings", {auto_trade: true, confirm_real: "REAL"}]);
  await S.save("safeguards", {price_band_filter: false}, {off: true});
  assert.deepStrictEqual(r.calls[1], ["/api/settings", {price_band_filter: false, confirm_off: "OFF"}]);
  await S.save("safeguards", {price_band_filter: false}, {real: true, off: true});
  assert.deepStrictEqual(r.calls[2], ["/api/settings", {price_band_filter: false, confirm_real: "REAL", confirm_off: "OFF"}]);
  await S.save("order", {auto_trade: false}, {});
  await S.save("order", {auto_trade: false}, null);
  await S.save("order", {auto_trade: false});
  assert.deepStrictEqual(r.calls.slice(3).map((c) => c[1]), [{auto_trade: false}, {auto_trade: false}, {auto_trade: false}]);
  const before = r.calls.length;
  for (const w of [{real: "REAL"}, {real: 1}, {real: false}, {off: "OFF"}, {off: false}, {off: "off"}, {OFF: true}, {Real: true}, {enable: true}, {raise: true}, {real: true, extra: true}, {confirm_real: "REAL"}, {confirm_off: "OFF"}, "REAL", "OFF", true, 1, [], [true], [{real: true}]])
    assert.strictEqual((await refusal(S.save("order", {auto_trade: true}, w))).status, 0, JSON.stringify(w));
  assert.strictEqual(r.calls.length, before);
  // a word the caller put in the changes themselves is a key outside the card: refused
  assert.strictEqual((await refusal(S.save("order", {auto_trade: true, confirm_real: "REAL"}))).status, 0);
});
check("service: the caller's changes object is not changed, and a change made after the call cannot alter what was sent", async () => {
  const r = rig(), S = SettingsService.create(r.base), ch = {auto_trade: true};
  await S.save("order", ch, {real: true});
  assert.deepStrictEqual(ch, {auto_trade: true});
  assert.deepStrictEqual(r.calls[0][1], {auto_trade: true, confirm_real: "REAL"});
});
check("service: enable and disable send the one enable address with the exact bodies", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  await S.enable({typed: true}); await S.disable();
  assert.deepStrictEqual(r.calls, [["/api/approvals/enable", {enabled: true, confirm: "ENABLE"}], ["/api/approvals/enable", {enabled: false}]]);
  for (const o of [undefined, null, {}, {typed: false}, {typed: "ENABLE"}, {typed: 1}, {typed: "true"}, "ENABLE", true, []]) assert.strictEqual((await refusal(S.enable(o))).status, 0, JSON.stringify(o));
  assert.strictEqual(r.calls.length, 2);
});
check("service: budget sends a whole number of at least 1, with RAISE only when it is a raise", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  await S.budget(100000); await S.budget(50000, {raise: true}); await S.budget(1, {raise: false}); await S.budget(9007199254740991, {raise: true});
  assert.deepStrictEqual(r.calls, [["/api/approvals/budget", {budget: 100000}], ["/api/approvals/budget", {budget: 50000, confirm: "RAISE"}], ["/api/approvals/budget", {budget: 1}],
    ["/api/approvals/budget", {budget: 9007199254740991, confirm: "RAISE"}]]);
  const before = r.calls.length;
  for (const a of [100000.5, 0.5, 0, -1, -100000, NaN, Infinity, -Infinity, "100000", "", null, undefined, true, [], {}, [5], 9007199254740993, 1e21, 0.1 + 0.2])
    assert.strictEqual((await refusal(S.budget(a))).status, 0, String(a));
  for (const o of ["RAISE", 1, true, [], {raise: "RAISE"}, {raise: 1}, {raise: "true"}, {raise: null}]) assert.strictEqual((await refusal(S.budget(1000, o))).status, 0, JSON.stringify(o));
  assert.strictEqual(r.calls.length, before);
});
check("service: maxOrder sends a number above 0 and at most 20 (RAISE only when it is a raise)", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  await S.maxOrder(5); await S.maxOrder(20); await S.maxOrder(0.5); await S.maxOrder(7.5, {raise: true});
  assert.deepStrictEqual(r.calls, [["/api/approvals/max-order", {pct: 5}], ["/api/approvals/max-order", {pct: 20}], ["/api/approvals/max-order", {pct: 0.5}], ["/api/approvals/max-order", {pct: 7.5, confirm: "RAISE"}]]);
  const before = r.calls.length;
  for (const p of [21, 20.0001, 100, 0, -1, -0.5, NaN, Infinity, "5", "", null, undefined, true, [], {}, [5]]) assert.strictEqual((await refusal(S.maxOrder(p))).status, 0, String(p));
  for (const o of ["RAISE", 1, true, [], {raise: "RAISE"}, {raise: 1}]) assert.strictEqual((await refusal(S.maxOrder(5, o))).status, 0, JSON.stringify(o));
  assert.strictEqual(r.calls.length, before);
});
check("service: runCheck and forget send an empty body to their own address", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  await S.runCheck(); await S.forget();
  assert.deepStrictEqual(r.calls, [["/api/integration/run", {}], ["/api/reset", {}]]);
  await S.runCheck("/api/groww-test", {x: 1}); await S.forget({confirm: true});   // an argument is never taken into the request
  assert.deepStrictEqual(r.calls.slice(2), [["/api/integration/run", {}], ["/api/reset", {}]]);
});
check("service: preview sends the kind with summary false, through a client with a 60-second limit, and refuses any other kind", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  await S.preview("morning"); await S.preview("evening");
  assert.deepStrictEqual(r.calls, [["/api/digest/preview", {kind: "morning", summary: false}, "limit 60000"], ["/api/digest/preview", {kind: "evening", summary: false}, "limit 60000"]]);
  assert.deepStrictEqual(r.created.length >= 1 && r.created.every((o) => o.timeoutMs === 60000), true);
  const before = r.calls.length;
  for (const k of ["Morning", "morning ", "evening\n", "", "noon", null, undefined, 5, true, [], ["morning"], {kind: "morning"}]) assert.strictEqual((await refusal(S.preview(k))).status, 0, JSON.stringify(k));
  assert.strictEqual(r.calls.length, before);
  const plain = rig(), P = SettingsService.create(plain.client);   // a double that cannot be made again is used as it is
  await P.preview("morning"); assert.deepStrictEqual(plain.calls, [["/api/digest/preview", {kind: "morning", summary: false}]]);
});
check("service: the other calls use the shell's own client (its 15-second limit), never a longer one", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  await S.save("order", {auto_trade: false}); await S.enable({typed: true}); await S.disable(); await S.budget(5000); await S.maxOrder(5); await S.runCheck(); await S.forget();
  assert.deepStrictEqual(r.calls.filter((c) => c.length === 3).length, 0, "no call but the preview used a made client");
});
check("service: nothing is cached or retried: a failure is passed on once, and a second call sends a second request", async () => {
  const calls = []; const client = {settingsPost: (p, b) => (calls.push([p, b]), Promise.reject({status: 403, message: "HALT is set.", needsWord: null}))};
  const S = SettingsService.create(client);
  const e = await refusal(S.forget()); assert.deepStrictEqual(e, {status: 403, message: "HALT is set.", needsWord: null}); assert.strictEqual(calls.length, 1);
  await refusal(S.forget()); assert.strictEqual(calls.length, 2);
  const word = {settingsPost: () => Promise.reject({status: 400, message: "Type OFF to confirm.", needsWord: "OFF"})};
  assert.strictEqual((await refusal(SettingsService.create(word).save("safeguards", {price_band_filter: false}))).needsWord, "OFF");
});
check("service: the default instance goes through the shell's Api client (same-origin POST to the one address)", async () => {
  const f = fakeFetch(200, {ok: true});
  const S = SettingsService.create(Api.create({fetch: f}));
  await S.save("order", {auto_trade: false}); await S.maxOrder(3); await S.disable(); await S.forget(); await S.runCheck();
  assert.deepStrictEqual(f.calls.map((c) => [c.path, c.init.body]), [["/api/settings", '{"auto_trade":false}'], ["/api/approvals/max-order", '{"pct":3}'], ["/api/approvals/enable", '{"enabled":false}'], ["/api/reset", "{}"], ["/api/integration/run", "{}"]]);
  assert.strictEqual(typeof SettingsService.save, "function");
});
check("service: a stale page cannot skip a word: the service never remembers one (a second save without words sends none)", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  await S.save("order", {auto_trade: true}, {real: true}); await S.save("order", {auto_trade: true});
  assert.deepStrictEqual(r.calls.map((c) => c[1]), [{auto_trade: true, confirm_real: "REAL"}, {auto_trade: true}]);
});

check("service: a value is read once: a getter that changes after the check cannot change what is sent", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  let reads = 0; const sneaky = {}; Object.defineProperty(sneaky, "auto_trade", {enumerable: true, get() { reads++; return reads === 1 ? true : {evil: 1}; }});
  await S.save("order", sneaky).catch(() => {});
  assert.ok(r.calls.length === 0 || r.calls[0][1].auto_trade === true, JSON.stringify(r.calls));
  const e = {}; let n2 = 0; Object.defineProperty(e, "digest_charts", {enumerable: true, get() { n2++; return n2 === 1 ? {x: 1} : true; }});
  await S.save("emails", e).catch(() => {});
  assert.ok(r.calls.every((c) => c[1].auto_trade === true || c[1].digest_charts === true), "never an object: " + JSON.stringify(r.calls));
  assert.strictEqual(n2, 1, "read once");
  const g = {}; let k = 0; Object.defineProperty(g, "watch_investors", {enumerable: true, get() { k++; return k === 1 ? ["Sample Investor One"] : [{x: 1}]; }});
  await S.save("watch", g).catch(() => {});
  assert.ok(r.calls.every((c) => !("watch_investors" in c[1]) || (Array.isArray(c[1].watch_investors) && c[1].watch_investors.every((x) => typeof x === "string"))));
});
check("service: a list is copied into a fresh list of texts: an own toJSON or a getter cannot change what is sent", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  const list = ["Sample Investor One", "Sample Investor Two"]; Object.defineProperty(list, "toJSON", {enumerable: false, value: () => [{evil: 1}]});
  await S.save("watch", {watch_investors: list});
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.calls[0][1])), {watch_investors: ["Sample Investor One", "Sample Investor Two"]});
  assert.ok(r.calls[0][1].watch_investors !== list && !("toJSON" in r.calls[0][1].watch_investors));
  const el = ["Sample Investor One"]; let m = 0; Object.defineProperty(el, 0, {get() { m++; return m === 1 ? "Sample Investor One" : {evil: 1}; }});
  await S.save("watch", {watch_investors: el});
  assert.deepStrictEqual(r.calls[1][1].watch_investors, ["Sample Investor One"]);
});
check("service: only OWN properties count for words, raise options and enable", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  const heir = (o) => Object.create(o);
  assert.strictEqual((await refusal(S.save("order", {auto_trade: true}, heir({real: true})))).status, 0);
  assert.strictEqual((await refusal(S.save("safeguards", {price_band_filter: false}, heir({off: true})))).status, 0);
  assert.strictEqual((await refusal(S.budget(5000, heir({raise: true})))).status, 0);
  assert.strictEqual((await refusal(S.maxOrder(5, heir({raise: true})))).status, 0);
  assert.strictEqual((await refusal(S.enable(heir({typed: true})))).status, 0);
  assert.strictEqual((await refusal(S.save("order", heir({auto_trade: true})))).status, 0);
  assert.strictEqual(r.calls.length, 0);
  const bare = Object.create(null); bare.real = true; await S.save("order", {auto_trade: true}, bare);   // a plain object without a prototype is fine
  assert.deepStrictEqual(r.calls[0][1], {auto_trade: true, confirm_real: "REAL"});
});
check("service: enable refuses extra keys, like the words and the raise option", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  for (const o of [{typed: true, extra: 1}, {typed: true, enabled: false}, {typed: true, confirm: "ENABLE"}]) assert.strictEqual((await refusal(S.enable(o))).status, 0, JSON.stringify(o));
  assert.strictEqual(r.calls.length, 0);
  await S.enable({typed: true}); assert.strictEqual(r.calls.length, 1);
});
check("service: every method sends exactly ONE request when it fails (nothing is retried)", async () => {
  const calls = []; const client = {settingsPost: (p, b) => (calls.push(p), Promise.reject({status: 500, message: "x", needsWord: null}))};
  const S = SettingsService.create(client);
  const each = [() => S.save("order", {auto_trade: false}), () => S.save("emails", {digest_charts: true}, {off: true}), () => S.enable({typed: true}), () => S.disable(), () => S.budget(5000), () => S.budget(9000, {raise: true}),
    () => S.maxOrder(5), () => S.maxOrder(7, {raise: true}), () => S.runCheck(), () => S.preview("morning"), () => S.forget()];
  for (let i = 0; i < each.length; i++) { calls.length = 0; await refusal(each[i]()); await tick_(); assert.strictEqual(calls.length, 1, "method " + i); }
});
function tick_() { return new Promise((r) => setImmediate(r)); }
check("service: with no words passed, no body carries a confirm field or a typed word, for every card and every key", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  for (const card of Object.keys(CARD_KEYS)) for (const key of CARD_KEYS[card]) {
    for (const value of (TEXT_KEYS.includes(key) ? ["sample text"] : key === "watch_investors" ? ["a", ["a", "b"]] : [true, false])) {
      r.calls.length = 0; await S.save(card, {[key]: value});
      assert.strictEqual(r.calls.length, 1, card + "." + key);
      const body = r.calls[0][1], text = JSON.stringify(body);
      assert.deepStrictEqual(Object.keys(body), [key], card + "." + key);
      assert.ok(!/"confirm(_\w+)?"/.test(text) && !/\b(REAL|OFF|ENABLE|RAISE)\b/.test(text.replace(/sample text/, "")), text);
    }
  }
  for (const [fn, label] of [[() => S.enable({typed: true}), "enable"], [() => S.budget(5000), "budget"], [() => S.maxOrder(5), "maxOrder"], [() => S.disable(), "disable"]]) {
    r.calls.length = 0; await fn(); const text = JSON.stringify(r.calls[0][1]);
    if (label === "enable") assert.ok(text.includes('"ENABLE"')); else assert.ok(!/"confirm|RAISE|REAL|OFF/.test(text), label + " " + text);
  }
});


// ================ task 14: the pure model, against the fixtures the real engine built with fakes =============================================================================
const fs = require("fs");
const Format = require(path.join(dir, "components", "format.js"));
Format.requireClock(true);   // a time label made with no clock (undefined) fails the harness; only an explicit null means "no clock: the full date"
const SettingsModel = require(path.join(dir, "pages", "settings-model.js"));
const M = SettingsModel;
const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "settings.json"), "utf8"));
const fx = (k) => JSON.parse(JSON.stringify(raw[k]));
const NOW = Date.parse("2026-12-15T11:00:00+05:30");
const MARKUP = "<img src=x onerror=alert(1)>";
const NA = "Not available";
const RUN = {known: true, halted: false}, STOP = {known: true, halted: true}, UNK = {known: false, halted: false};
const STATES = Object.keys(raw).filter((k) => k.startsWith("state_"));
const APPROVALS = Object.keys(raw).filter((k) => k.startsWith("appr_"));
const INTEGS = Object.keys(raw).filter((k) => k.startsWith("integ_"));   // GET /api/integration, as the engine builds it
const ANSWERS = Object.keys(raw).filter((k) => !k.startsWith("state_") && !k.startsWith("appr_") && !k.startsWith("integ_") && !["failed_read", "timed_out"].includes(k));
const viewOf = (st) => (st.halt ? STOP : RUN);
function strings(v, out) { out = out || []; if (typeof v === "string") out.push(v); else if (Array.isArray(v)) v.forEach((x) => strings(x, out)); else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out)); return out; }
// the engine's answer in the shape the shell gives a page: the body of a success, or {status, message, needsWord} for a refusal
function given(a) {
  if (a.status >= 200 && a.status < 300) return a.body;
  const w = a.body.needs_word;
  return {status: a.status, message: a.body.error, needsWord: w === "REAL" || w === "OFF" ? w : null};
}
// every model output for one state and one approvals answer, whatever the person has typed (so a rule can be held on all of it)
function everything(st, ap, view) {
  const picks = {}; (st && st.settings && Array.isArray(st.settings.safeguards_persisted) ? st.settings.safeguards_persisted : []).forEach((r) => { if (r && typeof r === "object") picks[r.env] = false; });
  const out = [M.orderMode(st, view), M.orderMode(st, view, "auto"), M.orderMode(st, view, "recommend"), M.enableCard(ap, view), M.budgetCard(ap, view, {budget: "30000", pct: "9"}, NOW), M.budgetCard(ap, view, {budget: "10", pct: "1"}, NOW),
    M.safeguards(st, view, {}), M.safeguards(st, view, picks), M.alerts(st), M.alertsChanges(st, {email: " x ", webhook: "t", webhookRemove: false, telegramAlerts: true}), M.watch(st), M.watchChanges(st, {investors: "A\nB", source: "all", bse: false}),
    M.emails(st), M.emailsChanges(st, {morning: "08:15", writer: "rules"}), M.checks(st, view), M.checksChanges(st, {claude: true}), M.readOnly(st, view), M.locks(st, view)];
  ["real", "off", "enable", "disable", "raise-budget", "raise-max-order", "run-check", "forget"].forEach((k) => out.push(M.dialogFor(k, view, {labels: ["x"], amount: 5, current: 3, pct: 2, budget: 4})));
  return out;
}

check("model: the public functions are exactly these, and the model is frozen", () => {
  assert.deepStrictEqual(Object.keys(M).sort(), ["NA", "OFF_LINE", "SOURCES", "WRITERS", "alerts", "alertsChanges", "budgetCard", "checks", "checksChanges", "dialogFor", "emails", "emailsChanges", "enableCard", "headerOnly", "locks", "orderMode", "outcome", "pairs",
    "PCT_CAP", "MAX_INVESTORS", "FILE_OFF", "fileUnreadable", "investorList", "timeOf", "unseen", "connections", "integration", "inrText", "parsePct", "parseRupees", "pctText", "readOnly", "realOrders", "safeguards", "stopState", "watch", "watchChanges"].sort());
  assert.ok(Object.isFrozen(M));
  assert.deepStrictEqual(Object.keys(M).filter((k) => /^(post|send|save|fetch|get|read(?!Only))/i.test(k)), [], "no function that could send or read");
});
check("model: no output of any function, for any saved state, holds NaN, undefined, null, Paper trading only, or the real-orders setting's name", () => {
  for (const s of STATES) for (const a of APPROVALS) for (const view of [RUN, STOP, UNK]) {
    for (const t of strings(everything(fx(s), fx(a), view))) {
      assert.ok(!/\bNaN\b|undefined|\bnull\b|\[object|Paper trading only/i.test(t), s + " " + a + ": " + t);
      assert.ok(!/groww_live_orders/i.test(t), t);
    }
  }
  for (const bad of [undefined, null, 5, "x", [], {}, {settings: 5}, {settings: {safeguards_persisted: "x"}}, {settings: {safeguards_persisted: [null, 5, {}]}}]) for (const ap of [undefined, null, 5, {}, {on: true}, {on: true, mode: "dry", budget: 5}]) {
    for (const t of strings(everything(bad, ap, undefined).concat(everything(bad, ap, null)))) assert.ok(!/\bNaN\b|undefined|\bnull\b|\[object|Paper trading only/i.test(t), t);
  }
});
check("model: engine text is plain text (no markup is added; a hostile name or sentence comes back exactly as given and nothing else holds a <)", () => {
  const st = fx("state_hostile"), ap = fx("appr_hostile");
  const all = strings(everything(st, ap, RUN)).concat(strings(M.enableCard(ap, RUN)));
  assert.ok(all.some((t) => t.includes(MARKUP)), "the hostile name reaches the output as text");
  for (const t of all) assert.ok(!t.split(MARKUP).join("").includes("<"), t);
  const halted = fx("state_halted_hostile");
  assert.ok(strings(M.readOnly(halted, STOP)).every((t) => !t.split(MARKUP).join("").includes("<")));
  const o = M.outcome(given(raw.save_halted_hostile));
  assert.ok(o.text.includes(MARKUP) && !o.text.split(MARKUP).join("").includes("<"), o.text);
  assert.ok(strings(M.dialogFor("off", RUN, {labels: [MARKUP]})).some((t) => t === MARKUP));
});

// ---- order mode ----
check("order mode: automatic never reads as practice or paper when real orders are, or may be, on", () => {
  for (const s of STATES) for (const view of [RUN, STOP, UNK]) {
    const st = fx(s), m = M.orderMode(st, view), auto = m.options.find((o) => o.value === "auto");
    assert.ok(!/paper/i.test(auto.label + auto.sub + m.note), s);
    if (st.settings.real_orders_persisted === true || st.live_orders === true) assert.ok(/REAL orders on Groww by itself/.test(auto.label) && !/practice/i.test(auto.label), s);
    if (m.real !== false) assert.ok(!/practice/i.test(auto.label + auto.sub), s + " real is not known to be off");
  }
  const plain = M.orderMode(fx("state_plain"), RUN);
  assert.strictEqual(plain.options[1].label, "Automatic practice: the agent trades practice money"); assert.strictEqual(plain.real, false);
  assert.strictEqual(M.orderMode(fx("state_real_off"), RUN).options[1].label, "Automatic: the agent places REAL orders on Groww by itself");
  const un = M.orderMode(fx("state_unreadable_env"), RUN);   // the saved file cannot be read: real orders are not known to be off, and the current choice is not known
  assert.strictEqual(un.real, null); assert.strictEqual(un.current, null); assert.ok(!/practice/i.test(un.options[1].label));
  assert.strictEqual(fx("state_unreadable_env").settings.auto_trade_mixed, null, "the engine says not known (null), not false");
  assert.ok(/could not be read/.test(un.note), un.note);
  // a flag that is missing is never a "no"
  const st = fx("state_plain"); delete st.live_orders; assert.strictEqual(M.orderMode(st, RUN).real, null);
  const st2 = fx("state_plain"); st2.settings.mode = "live"; assert.strictEqual(M.orderMode(st2, RUN).real, true);
});
check("order mode: the word REAL is needed when the file would be left armed, never asked for needlessly", () => {
  const re = fx("state_real_off"), pl = fx("state_plain"), ar = fx("state_armed");
  assert.strictEqual(M.orderMode(re, RUN, "auto").needsReal, true); assert.strictEqual(M.orderMode(re, RUN, "recommend").needsReal, false);
  assert.strictEqual(M.orderMode(pl, RUN, "auto").needsReal, false);
  assert.strictEqual(M.orderMode(ar, RUN).needsReal, true); assert.strictEqual(M.orderMode(ar, RUN, "recommend").needsReal, false);
  assert.deepStrictEqual(M.orderMode(re, RUN, "auto").changes, {auto_trade: true}); assert.strictEqual(M.orderMode(re, RUN).changes, null); assert.strictEqual(M.orderMode(re, RUN, "recommend").changed, false);
  assert.strictEqual(M.orderMode(fx("state_unreadable_env"), RUN, "auto").needsReal, true);
});
check("order mode: while stopped, automatic is unavailable in the engine's words and lowering is still allowed; when not known, it is unavailable too", () => {
  const SENT = "Trading is stopped. Switching automatic trading on is refused until it is released on the server.";
  const pl = fx("state_halted");
  const m = M.orderMode(pl, STOP, "auto"); assert.strictEqual(m.disabled.auto, SENT); assert.strictEqual(m.canSave, false);
  assert.strictEqual(M.orderMode(pl, RUN).disabled.auto, SENT, "the saved halt record alone stops it");
  assert.strictEqual(M.orderMode(fx("state_plain"), STOP).disabled.auto, SENT, "the shell's view alone stops it");
  const armedStopped = fx("state_armed"); armedStopped.halt = fx("state_halted").halt;
  const low = M.orderMode(armedStopped, STOP, "recommend"); assert.strictEqual(low.canSave, true); assert.deepStrictEqual(low.changes, {auto_trade: false});
  assert.ok(/Lowering to recommendations only is still allowed/.test(low.note));
  assert.strictEqual(M.orderMode(fx("state_plain"), UNK, "auto").canSave, false); assert.ok(/header shows that trading is not stopped/.test(M.orderMode(fx("state_plain"), UNK).disabled.auto));
  assert.strictEqual(M.orderMode(fx("state_plain"), undefined, "auto").canSave, false);
  const noHalt = fx("state_plain"); delete noHalt.halt; assert.strictEqual(M.orderMode(noHalt, RUN, "auto").canSave, false, "no stop field: not known");
  assert.strictEqual(M.orderMode(fx("state_plain"), RUN, "auto").canSave, true);
  assert.strictEqual(M.orderMode(fx("state_unreadable_env"), RUN, "auto").canSave, false);
});

// ---- the Enable card ----
check("enable card: it can be pressed only when every condition holds, and the first unmet one is said in the engine's own words", () => {
  const E = (k, v) => M.enableCard(fx(k), v === undefined ? RUN : v);
  assert.deepStrictEqual([E("appr_off").state, E("appr_off").why, E("appr_off").canEnable], ["off", "Live approvals are switched off (LIVE_APPROVAL=false in .env). Turn them on in .env on the server, then restart the watch and the dashboard.", false]);
  const ng = E("appr_dry_not_green"); assert.strictEqual(ng.canEnable, false); assert.strictEqual(ng.why, "The paper scorecard is not green yet: only 3 of 20 practice days so far (invented)");
  assert.deepStrictEqual(ng.criteria.map((c) => [c.name, c.ok, c.word]), [["Sample check one", true, "Met"], ["Sample check two", false, "Not met"]]);
  assert.strictEqual(E("appr_dry_green_no_flag").canEnable, false); assert.ok(/switched off in .env/.test(E("appr_dry_green_no_flag").why));
  const ok = E("appr_dry_green"); assert.deepStrictEqual([ok.state, ok.canEnable, ok.why, ok.canDisable], ["dry", true, "", false]);
  assert.strictEqual(E("appr_dry_green", STOP).canEnable, false); assert.ok(/^Trading is stopped\. Enabling real orders is refused/.test(E("appr_dry_green", STOP).why));
  assert.strictEqual(E("appr_dry_green", UNK).canEnable, false); assert.strictEqual(E("appr_dry_green", undefined === 1 ? 0 : null).canEnable, false);
  const live = E("appr_live"); assert.deepStrictEqual([live.state, live.canEnable, live.canDisable, live.liveLine], ["live", false, true, "Real orders are enabled: you approve each one."]);
  assert.strictEqual(E("appr_live", STOP).canDisable, true, "disabling is always allowed");
  for (const bad of [{auto_trade: true}, {auto_trade: undefined}, {live_orders_flag: undefined}, {live_orders_flag: "yes"}, {mode: "LIVE"}, {mode: undefined}, {on: 1}, {scorecard: null}, {scorecard: {green: "true", criteria: []}}, {scorecard: {green: 1}}]) {
    const a = Object.assign(fx("appr_dry_green"), bad); if ("auto_trade" in bad && bad.auto_trade === undefined) delete a.auto_trade; if ("live_orders_flag" in bad && bad.live_orders_flag === undefined) delete a.live_orders_flag; if ("mode" in bad && bad.mode === undefined) delete a.mode;
    assert.strictEqual(M.enableCard(a, RUN).canEnable, false, JSON.stringify(bad));
  }
  for (const bad of [null, undefined, 5, "x", []]) assert.deepStrictEqual([M.enableCard(bad, RUN).state, M.enableCard(bad, RUN).canEnable], ["error", false]);
  const wl = fx("appr_dry_green"); wl.auto_trade = true; assert.ok(/Automatic trading is on/.test(M.enableCard(wl, RUN).why));
});

// ---- the budget and the per-order limit ----
check("parseRupees: whole rupees with Indian or Western commas or spaces; everything else is refused", () => {
  const P = M.parseRupees;
  for (const [t, n] of [["1,00,000", 100000], ["100,000", 100000], ["100000", 100000], ["1 00 000", 100000], ["10,000", 10000], ["12,34,567", 1234567], ["1", 1], ["  5000 ", 5000], ["1,234", 1234], ["99,999", 99999]]) assert.strictEqual(P(t), n, t);
  for (const t of ["100000.5", "-5", "1e5", "", " ", "0", "00", "007", "1,00,00", "1,0,000", "1,,000", "12,3456", "1,000,00", "١٢٣", "5,", ",500", "abc", "₹5000", "5000 rupees", "NaN", "Infinity", "0x10", "1_000", "99999999999999999", 5, null, undefined, {}, ["5"]]) assert.strictEqual(P(t), null, String(t));
  assert.strictEqual(M.parsePct("2.5"), 2.5); for (const t of ["0", "-1", "1e1", "", "x", "2,5", ".5", "5%"]) assert.strictEqual(M.parsePct(t), null, t);
});
check("budget card: a raise is said by comparing the typed number with the engine's budget; lowering and the current value are not raises", () => {
  const ap = fx("appr_dry_green"), B = (b, p, v) => M.budgetCard(ap, v === undefined ? RUN : v, {budget: b, pct: p}, NOW);
  const m = B("", ""); assert.deepStrictEqual([m.budget, m.maxOrder, m.pct, m.pending, m.available, m.budgetCheck.message, m.pctCheck.message], ["₹20,000", "₹1,000", "5%", null, true, "", ""]);
  assert.deepStrictEqual(B("30,000", "").budgetCheck, {ok: true, raise: true, amount: 30000, message: ""});
  assert.deepStrictEqual(B("1,00,000", "").budgetCheck, {ok: true, raise: true, amount: 100000, message: ""});
  assert.deepStrictEqual(B("10000", "").budgetCheck, {ok: true, raise: false, amount: 10000, message: ""});
  assert.strictEqual(B("20000", "").budgetCheck.ok, false); assert.strictEqual(B("20000", "").budgetCheck.message, "That is the current limit.");
  assert.deepStrictEqual([B("1.5", "").budgetCheck.ok, B("1.5", "").budgetCheck.message], [false, "Enter whole rupees, for example 1,00,000."]);
  assert.deepStrictEqual(B("", "8").pctCheck, {ok: true, raise: true, pct: 8, message: ""}); assert.deepStrictEqual(B("", "2").pctCheck, {ok: true, raise: false, pct: 2, message: ""});
  assert.strictEqual(B("", "25").pctCheck.ok, false, "above the engine's own top (20 %) nothing is sent: the page says so (the engine judges every request anyway)");
  assert.strictEqual(B("", "0").pctCheck.ok, false);
  // a different engine budget changes the comparison: the page has no number of its own
  const hi = fx("appr_dry_green"); hi.budget.budget = 50000; assert.strictEqual(M.budgetCard(hi, RUN, {budget: "30000"}, NOW).budgetCheck.raise, false);
  const none = fx("appr_dry_green"); delete none.budget.budget; const nm = M.budgetCard(none, RUN, {budget: "30000"}, NOW); assert.strictEqual(nm.budgetCheck.ok, false); assert.strictEqual(nm.budget, NA);
});
check("budget card: while stopped (or not known) a raise is unavailable in the engine's words and a lowering is not", () => {
  const ap = fx("appr_dry_green");
  for (const view of [STOP, UNK, undefined, null]) {
    const m = M.budgetCard(ap, view, {budget: "30000", pct: "8"}, NOW);
    assert.strictEqual(m.budgetCheck.ok, false); assert.strictEqual(m.pctCheck.ok, false); assert.strictEqual(m.budgetCheck.raise, true);
    assert.ok(/^Trading is stopped\. Raising the budget is refused until it is released on the server\.$|^Whether trading is stopped is not known\. Raising the budget is unavailable until it is\.$/.test(m.budgetCheck.message), m.budgetCheck.message);
    assert.ok(/Raising the per-order limit/.test(m.pctCheck.message));
    const lower = M.budgetCard(ap, view, {budget: "10000", pct: "2"}, NOW);
    assert.strictEqual(lower.budgetCheck.ok, view === STOP || view === UNK || view === undefined || view === null ? true : true); assert.strictEqual(lower.pctCheck.ok, true);
  }
  assert.strictEqual(M.budgetCard(ap, RUN, {budget: "30000", pct: "8"}, NOW).budgetCheck.ok, true);
});
check("budget card: a waiting raise is told with its time and can be cancelled (the engine's own notes pass through); a damaged budget file shows no figure", () => {
  const m = M.budgetCard(fx("appr_pending_raise"), RUN, {}, NOW);
  assert.strictEqual(m.pending, "Raise to ₹90,000 takes effect at 11:08 IST."); assert.strictEqual(m.pendingMaxOrder, "Raise of the per-order limit to 8% takes effect at 11:09 IST.");
  assert.deepStrictEqual([m.cancelRaise, m.cancelMaxOrderRaise, m.cancelAmount, m.cancelPct], [true, true, 20000, 5]);
  assert.strictEqual(M.budgetCard(fx("appr_pending_raise"), RUN, {}, null).pending, "Raise to ₹90,000 takes effect at 15 Dec 2026, 11:08 IST.");
  const h = M.budgetCard(fx("appr_halted_cancelled"), STOP, {}, NOW);
  assert.deepStrictEqual(h.notes, ["A waiting raise to ₹90,000 was cancelled at 15 Dec 11:00 IST because trading was stopped. Ask again after release."]); assert.strictEqual(h.cancelRaise, false); assert.strictEqual(h.pending, null);
  const d = M.budgetCard(fx("appr_damaged_budget"), RUN, {budget: "5", pct: "1"}, NOW);
  assert.deepStrictEqual([d.available, d.budget, d.maxOrder, d.pct], [false, NA, NA, NA]); assert.ok(/^The budget file could not be read/.test(d.why)); assert.strictEqual(d.budgetCheck.ok, false); assert.strictEqual(d.pctCheck.ok, false);
  assert.ok(!strings(d).some((t) => t.includes("₹0")));
  for (const k of ["appr_off"]) { const o = M.budgetCard(fx(k), RUN, {budget: "5"}, NOW); assert.deepStrictEqual([o.available, o.budgetCheck.ok, o.why], [false, false, M.OFF_LINE]); }
  for (const bad of [null, undefined, 5]) { const o = M.budgetCard(bad, RUN, {budget: "5"}, NOW); assert.deepStrictEqual([o.available, o.budget, o.budgetCheck.ok], [false, NA, false]); }
});

check("T16 model: the engine's own used and remaining figures, buys_off and approvals_error are carried through as given; a missing figure is Not available and nothing is worked out from the others", () => {
  const u = M.budgetCard(fx("appr_in_use"), RUN, {}, NOW); assert.deepStrictEqual([u.used, u.remaining, u.budget, u.maxOrder, u.pct, u.buysOff, u.error], ["₹4,500", "₹15,500", "₹20,000", "₹1,000", "5%", null, null]);
  const z = M.budgetCard(fx("appr_dry_green"), RUN, {}, NOW); assert.deepStrictEqual([z.used, z.remaining], ["₹0", "₹20,000"]);
  const noRem = fx("appr_in_use"); delete noRem.remaining; const a = M.budgetCard(noRem, RUN, {}, NOW); assert.deepStrictEqual([a.used, a.remaining], ["₹4,500", NA], "remaining is never budget minus used");
  const noUsed = fx("appr_in_use"); delete noUsed.used; assert.deepStrictEqual([M.budgetCard(noUsed, RUN, {}, NOW).used, M.budgetCard(noUsed, RUN, {}, NOW).remaining], [NA, "₹15,500"]);
  const bad = fx("appr_in_use"); bad.used = "lots"; bad.remaining = null; assert.deepStrictEqual([M.budgetCard(bad, RUN, {}, NOW).used, M.budgetCard(bad, RUN, {}, NOW).remaining], [NA, NA]);
  const d = M.budgetCard(fx("appr_damaged_budget"), RUN, {}, NOW); assert.strictEqual(d.buysOff, raw.appr_damaged_budget.buys_off); assert.strictEqual(d.available, false);
  const o = M.budgetCard(fx("appr_damaged_offers"), RUN, {}, NOW); assert.strictEqual(o.error, raw.appr_damaged_offers.approvals_error); assert.ok(/could not be read/.test(o.error));
  assert.strictEqual(M.budgetCard(fx("appr_off"), RUN, {}, NOW).buysOff, null);
});
check("T16 model: the per-order limit is refused above the engine's cap (20 % of the budget) in plain words, 20 itself and a lowering are fine, and the cap is exported", () => {
  assert.strictEqual(M.PCT_CAP, 20);
  const ap = fx("appr_dry_green"), P = (t) => M.budgetCard(ap, RUN, {pct: t}, NOW).pctCheck;
  assert.deepStrictEqual(P("20"), {ok: true, raise: true, pct: 20, message: ""});
  for (const t of ["20.01", "25", "100"]) { const c = P(t); assert.strictEqual(c.ok, false, t); assert.strictEqual(c.message, "The most the engine allows is 20% of the budget.", t); }
  assert.deepStrictEqual([P("2.5").ok, P("2.5").raise], [true, false]);
  assert.strictEqual(M.budgetCard(ap, STOP, {pct: "25"}, NOW).pctCheck.message, "The most the engine allows is 20% of the budget.", "above the cap is above the cap, stopped or not");
});

// ---- stopped means no new risk ----
check("stopped: exactly the seven things the engine refuses are unavailable, and nothing else is", () => {
  const stopped = M.locks(fx("state_halted"), STOP), running = M.locks(fx("state_plain"), RUN);
  assert.deepStrictEqual(Object.keys(stopped), ["stop", "autoOn", "enable", "raiseBudget", "raiseMaxOrder", "safeguardOff", "runCheck", "forget"]);
  assert.strictEqual(stopped.stop, "stopped"); assert.strictEqual(running.stop, "running");
  for (const k of Object.keys(stopped).slice(1)) { assert.ok(/^Trading is stopped\. .+ is refused until it is released on the server\.$/.test(stopped[k]), k); assert.strictEqual(running[k], null, k); }
  const un = M.locks(fx("state_plain"), UNK); for (const k of Object.keys(un).slice(1)) assert.ok(/^The header does not show whether trading is stopped yet\. .+ comes back when the header shows that trading is not stopped\.$/.test(un[k]), k);   // (the engine's answer says not stopped; only the header is missing)
  const noStopField = fx("state_plain"); delete noStopField.halt; const un2 = M.locks(noStopField, RUN); for (const k of Object.keys(un2).slice(1)) assert.ok(/^Whether trading is stopped is not known\. .+ is unavailable until it is\.$/.test(un2[k]), k);
  // what stays available while stopped: lowering the budget and the limit, disabling, switching a safeguard back on, every alert, watch, email and check setting, the previews
  const st = fx("state_alerts_set"); st.halt = fx("state_halted").halt;
  const sg = M.safeguards(st, STOP, {PRICE_BAND_FILTER: true, GROWW_SELL_T1: true});   // both are off now: the picks switch them back on (the T1 guard's safe value is false)
  assert.deepStrictEqual([sg.canSave, sg.needsOff, sg.changes], [true, false, {price_band_filter: true, groww_sell_t1: false}]);
  const off = M.safeguards(st, STOP, {ASM_GSM_FILTER: false}); assert.deepStrictEqual([off.canSave, off.needsOff, off.why], [false, true, stopped.safeguardOff]);
  const both = M.safeguards(st, STOP, {ASM_GSM_FILTER: false, PRICE_BAND_FILTER: true}); assert.strictEqual(both.canSave, false, "one refused change keeps the whole card from sending");
  assert.strictEqual(M.alertsChanges(st, {telegramAlerts: false}).count, 1); assert.strictEqual(M.checksChanges(st, {claude: true}).count, 1); assert.strictEqual(M.emailsChanges(st, {writer: "rules"}).count, 1); assert.strictEqual(M.watchChanges(st, {bse: false}).count, 1);
  assert.strictEqual(M.checks(st, STOP).runCheck.available, false); assert.strictEqual(M.checks(st, STOP).forget.available, false); assert.strictEqual(M.checks(fx("state_plain"), RUN).runCheck.available, true);
  assert.strictEqual(M.checks(st, STOP).runCheck.why, stopped.runCheck);
  const ap = fx("appr_live"); assert.strictEqual(M.enableCard(ap, STOP).canDisable, true); assert.strictEqual(M.budgetCard(ap, STOP, {budget: "5000", pct: "1"}, NOW).budgetCheck.ok, true);
  assert.notStrictEqual(M.dialogFor("disable", STOP), null);
});
check("stopped: the stop record in the saved state, or in the shell's view, either one stops; neither one known is not running", () => {
  assert.strictEqual(M.stopState(fx("state_halted"), RUN), "stopped"); assert.strictEqual(M.stopState(fx("state_plain"), STOP), "stopped");
  assert.strictEqual(M.stopState(fx("state_plain"), RUN), "running"); assert.strictEqual(M.stopState(fx("state_plain"), UNK), "unknown");
  assert.strictEqual(M.stopState(fx("state_plain"), undefined), "unknown"); assert.strictEqual(M.stopState(undefined, RUN), "unknown"); assert.strictEqual(M.stopState({}, RUN), "unknown");
  for (const v of [true, 1, "yes", {}]) assert.strictEqual(M.stopState({halt: v}, RUN), "stopped", String(v));
  for (const v of [{halted: "false"}, {known: "true", halted: false}, {known: 1}]) assert.strictEqual(M.stopState(fx("state_plain"), v), "unknown");
});

// ---- the safeguards ----
check("safeguards: rows come from the saved-file rows only, 'not known' is said, and the less safe position is the engine's own", () => {
  const sg = M.safeguards(fx("state_plain"), RUN, {});
  assert.strictEqual(sg.rows.length, 8); assert.deepStrictEqual(sg.rows.map((r) => r.env), fx("state_plain").settings.safeguards_persisted.map((r) => r.env));
  assert.deepStrictEqual(sg.rows.map((r) => r.word), ["On (protects)", "On (protects)", "On (protects)", "On (protects)", "On (protects)", "Off", "On (protects)", "On (protects)"]);   // the GTT stop-loss is off by default
  assert.deepStrictEqual([sg.changes, sg.needsOff, sg.canSave], [{}, false, false]);
  // the memory's own copy of a setting is never read: change it, the rows do not move
  const st = fx("state_plain"); st.settings.price_band_filter = false; assert.strictEqual(M.safeguards(st, RUN, {}).rows[0].word, "On (protects)");
  const mixed = M.safeguards(fx("state_mixed"), RUN, {}).rows[0];
  assert.deepStrictEqual([mixed.on, mixed.word, mixed.detail, mixed.tone], [null, "Not known", "Not the same on every machine, or not known", "warning"]);
  assert.deepStrictEqual(M.safeguards(fx("state_mixed"), RUN, {PRICE_BAND_FILTER: false}).needsOff, true);   // not known to be on: switching it off needs the word
  const back = M.safeguards(fx("state_mixed"), RUN, {PRICE_BAND_FILTER: true}); assert.deepStrictEqual([back.needsOff, back.canSave, back.changes], [false, true, {price_band_filter: true}]);
  // the engine's own on_value decides the written value: the T1 guard protects at false
  const t1 = M.safeguards(fx("state_plain"), RUN, {GROWW_SELL_T1: false}); assert.deepStrictEqual([t1.changes, t1.needsOff], [{groww_sell_t1: true}, true]);
  const t1on = M.safeguards(fx("state_alerts_set"), RUN, {GROWW_SELL_T1: true}); assert.deepStrictEqual([t1on.changes, t1on.needsOff], [{groww_sell_t1: false}, false]);
  // changing an on_value in the rows changes what is written (nothing is copied here)
  const odd = fx("state_plain"); odd.settings.safeguards_persisted[0].on_value = false; assert.deepStrictEqual(M.safeguards(odd, RUN, {PRICE_BAND_FILTER: false}).changes, {price_band_filter: true});
  // a pick that changes nothing sends nothing; an off row switched off is no change; picks of other types are ignored
  assert.deepStrictEqual(M.safeguards(fx("state_plain"), RUN, {PRICE_BAND_FILTER: true, GROWW_GTT_STOPS: false, ASM_GSM_FILTER: "no", NOT_A_ROW: false}).changes, {});
  assert.deepStrictEqual(M.safeguards(fx("state_plain"), RUN, {GROWW_GTT_STOPS: true}).changes, {groww_gtt_stops: true});
  const un = M.safeguards(fx("state_unreadable_env"), RUN, {PRICE_BAND_FILTER: false});
  assert.ok(un.rows.every((r) => r.word === "Not known" && r.detail === "Not the same on every machine, or not known")); assert.strictEqual(un.canSave, false); assert.ok(/not known/.test(un.why) && !/could not be read/.test(un.why), "the engine does not say the file could not be read, so neither does this page");
  for (const bad of [{settings: {}}, {}, null, undefined]) assert.deepStrictEqual([M.safeguards(bad, RUN, {}).available, M.safeguards(bad, RUN, {}).rows.length, M.safeguards(bad, RUN, {}).canSave], [false, 0, false]);
  const evil = fx("state_plain"); evil.settings.safeguards_persisted[0].setting = "__proto__"; const e = M.safeguards(evil, RUN, {PRICE_BAND_FILTER: false}); assert.deepStrictEqual(e.changes, {}); assert.strictEqual(Object.getPrototypeOf(e.changes), Object.prototype);
});
check("safeguards: every key a card change names is a key the service lets that card send", () => {
  const Svc = SettingsService.CARD_KEYS;
  for (const s of STATES) {
    const rows = fx(s).settings.safeguards_persisted; assert.strictEqual(rows.length, 8, s);
    for (const r of rows) assert.ok(Svc.safeguards.includes(r.setting), r.setting);
  }
  const st = fx("state_plain"), picks = {}; st.settings.safeguards_persisted.forEach((r) => { picks[r.env] = r.on === false; });
  assert.ok(Object.keys(M.safeguards(st, RUN, picks).changes).every((k) => Svc.safeguards.includes(k)));
  const all = {telegramAlerts: false, telegramCommands: true, email: "a", webhook: "w", heartbeat: "h", token: "t", chat: "c"};
  assert.ok(Object.keys(M.alertsChanges(st, all).changes).every((k) => Svc.alerts.includes(k)));
  assert.ok(Object.keys(M.watchChanges(st, {investors: "A", source: "all", bse: false, flows: false, tradingview: true}).changes).every((k) => Svc.watch.includes(k)));
  assert.ok(Object.keys(M.emailsChanges(st, {morningOn: true, eveningOn: true, morning: "08:00", evening: "16:00", writer: "none", bulletin: false, charts: false}).changes).every((k) => Svc.emails.includes(k)));
  assert.ok(Object.keys(M.checksChanges(st, {claude: true}).changes).every((k) => Svc.checks.includes(k)));
});
check("the watch sources and the email writers this page offers are the engine's own values", () => {
  assert.deepStrictEqual(M.SOURCES.in.map((p) => p.value).sort(), ["all", "block", "bulk", "deals", "insider"]); assert.deepStrictEqual(M.SOURCES.us.map((p) => p.value).sort(), ["congress", "insider"]);
  assert.deepStrictEqual(M.WRITERS.map((p) => p.value).sort(), ["auto", "claude", "none", "ollama", "rules"]);
  assert.ok(!M.watch(fx("state_plain")).sources.some((o) => /as saved/.test(o.label)));
  const odd = fx("state_plain"); odd.settings.watch_source = "weird"; assert.ok(M.watch(odd).sources.some((o) => o.value === "weird" && /as saved/.test(o.label)));
});

// ---- the other cards ----
check("alerts: a secret is 'Saved' or 'Not set' and never shown back; the webhook's address is never shown; Remove sends an empty text; a box left empty sends nothing", () => {
  const st = fx("state_alerts_set"), a = M.alerts(st);
  assert.deepStrictEqual([a.webhook, a.heartbeat, a.token, a.chat, a.telegramAlerts, a.telegramCommands], ["A webhook is saved", "Saved", "Saved", "Saved", true, true]);
  for (const t of strings(everything(st, fx("appr_live"), RUN))) assert.ok(!/hooks\.example|beat\.example|sample-chat|sample-not-a-token/.test(t), t);
  const p = M.alerts(fx("state_plain")); assert.deepStrictEqual([p.webhook, p.heartbeat, p.token, p.chat, p.email], ["No webhook", "Not set", "Not set", "Not set", ""]);
  assert.deepStrictEqual(M.alertsChanges(st, {webhookRemove: true, tokenRemove: true, heartbeatRemove: true, chatRemove: true}).changes, {notify_webhook_url: "", telegram_bot_token: "", heartbeat_url: "", telegram_chat_id: ""});
  assert.deepStrictEqual(M.alertsChanges(st, {webhook: "  new  ", token: "", chat: "   ", heartbeat: undefined}).changes, {notify_webhook_url: "new"});
  assert.deepStrictEqual(M.alertsChanges(st, {}).changes, {}); assert.deepStrictEqual(M.alertsChanges(st, undefined).changes, {});
  assert.deepStrictEqual(M.alertsChanges(st, {telegramAlerts: true, telegramCommands: true}).changes, {}, "same as saved: nothing");
  assert.deepStrictEqual(M.alertsChanges(st, {telegramAlerts: "false", email: 5}).changes, {});
  const bad = M.alerts(fx("state_bad_email")); assert.strictEqual(bad.email, "not-an-email");   // an old value is shown as saved (the engine never judges a saved value again)
  assert.deepStrictEqual(M.alertsChanges(fx("state_bad_email"), {email: "not-an-email"}).changes, {});
  assert.deepStrictEqual(M.alertsChanges(fx("state_bad_email"), {email: ""}).changes, {notify_email_to: ""});
});
check("watch: investors one per line, sent as a comma list; TradingView is off and explained when it is not allowed; a name with a comma is refused", () => {
  const st = fx("state_plain"), w = M.watch(st);
  assert.deepStrictEqual([w.investors, w.investorsText, w.source, w.bse, w.flows, w.tradingview.disabled], [["Sample Investor One", "Sample Investor Two"], "Sample Investor One\nSample Investor Two", "deals", true, true, false]);
  assert.deepStrictEqual(M.watchChanges(st, {investors: "Sample Investor One\n\n  Sample Investor Three \nX"}).changes, {watch_investors: "Sample Investor One,Sample Investor Three,X"});
  assert.deepStrictEqual(M.watchChanges(st, {investors: "Sample Investor One\nSample Investor Two"}).changes, {});
  const c = M.watchChanges(st, {investors: "A, B"}); assert.deepStrictEqual([c.changes, c.problems.length], [{}, 1]);
  const tv = fx("state_alerts_set"), t = M.watch(tv).tradingview; assert.deepStrictEqual([t.disabled, /Not available here/.test(t.note)], [true, true]);
  assert.deepStrictEqual(M.watchChanges(tv, {tradingview: true}).changes, {});
  assert.deepStrictEqual(M.watchChanges(st, {tradingview: true, source: "all"}).changes, {tradingview_screener: true, watch_source: "all"});
  const none = fx("state_plain"); delete none.settings.investors; assert.deepStrictEqual(M.watch(none).investors, []);
});
check("emails and checks: times are HH:MM or Not available; a bad time is a problem, not a change; nothing is invented", () => {
  const st = fx("state_alerts_set"), e = M.emails(st);
  assert.deepStrictEqual([e.morningOn, e.eveningOn, e.morning, e.evening, e.writer], [true, true, "09:00", "15:45", "claude"]);
  assert.deepStrictEqual(M.emailsChanges(st, {morning: "08:30", evening: " 16:00 ", morningOn: false, writer: "rules", bulletin: false, charts: true}).changes.digest_morning, "08:30");
  const bad = M.emailsChanges(st, {morning: "25:00", evening: "9"}); assert.deepStrictEqual([bad.changes, bad.problems.length], [{}, 2]);
  assert.deepStrictEqual(M.emailsChanges(st, {morning: "09:00", writer: "claude", morningOn: true}).changes, {});
  const gone = fx("state_plain"); delete gone.settings.digest_morning; delete gone.settings.digest_charts; assert.deepStrictEqual([M.emails(gone).morning, M.emails(gone).charts], [NA, null]);
  assert.strictEqual(M.emails(fx("state_plain")).channel === "" || typeof M.emails(fx("state_plain")).channel === "string", true);
  assert.deepStrictEqual(M.checksChanges(st, {claude: false}).changes, {}); assert.deepStrictEqual(M.checksChanges(st, {claude: true}).changes, {integration_claude: true});
});
check("every card says the word REAL is needed for any save only when the saved file is armed or not known to be safe", () => {
  for (const [k, want] of [["state_armed", true], ["state_plain", false], ["state_real_off", false], ["state_unreadable_env", false]]) {
    const st = fx(k);
    for (const m of [M.alerts(st), M.watch(st), M.emails(st), M.checks(st, RUN), M.safeguards(st, RUN, {})]) assert.strictEqual(m.needsReal, want, k);
  }
  const unknown = fx("state_plain"); delete unknown.settings.auto_trade_persisted; delete unknown.settings.real_orders_persisted;
  assert.strictEqual(M.alerts(unknown).needsReal, true, "not known: asked for");
});
check("read-only rows: real orders are shown with the engine's flags and never as a control; the kill switch says how it is released", () => {
  const rows = M.readOnly(fx("state_real_off"), RUN), by = (l) => rows.find((r) => r.label === l);
  assert.deepStrictEqual(rows.map((r) => Object.keys(r).join()), rows.map(() => "label,value,how"));
  assert.strictEqual(by("Real Groww orders").value, "On"); assert.ok(/No dashboard can change it/.test(by("Real Groww orders").how));
  assert.strictEqual(M.readOnly(fx("state_plain")).find((r) => r.label === "Real Groww orders").value, "Off");
  assert.strictEqual(M.readOnly(fx("state_unreadable_env")).find((r) => r.label === "Real Groww orders").value, NA);
  assert.strictEqual(by("Kill switch").value, "Not stopped"); assert.strictEqual(M.readOnly(fx("state_halted"), RUN).find((r) => r.label === "Kill switch").value, "Stopped");
  assert.ok(/kill-switch --release/.test(by("Kill switch").how)); assert.ok(/PAPER_STARTING_CASH/.test(by("Practice starting cash").how)); assert.strictEqual(by("Practice starting cash").value, "₹80,000");
  assert.deepStrictEqual([by("Market").value, by("Groww keys present").value, by("Claude key present").value], ["India (NSE)", "No", "Yes"]);
  assert.strictEqual(M.readOnly(null).every((r) => !/NaN|undefined|null/.test(r.value)), true);
  const r5 = M.readOnly({halt: null}); assert.strictEqual(r5.find((x) => x.label === "Real Groww orders").value, NA);
});

// ---- the dialogs ----
check("dialogs: the typed word is one of the four or none, never a default, and no dialog holds a value or a Stop opt-out", () => {
  const want = {real: "REAL", off: "OFF", enable: "ENABLE", "raise-budget": "RAISE", "raise-max-order": "RAISE", disable: null, "run-check": null, forget: null};
  for (const view of [RUN, STOP, UNK, undefined]) for (const k of Object.keys(want)) {
    const d = M.dialogFor(k, view, {labels: ["The price-band filter"], amount: 30000, current: 20000, pct: 8, budget: 20000});
    assert.deepStrictEqual(Object.keys(d).sort(), ["body", "confirmLabel", "rows", "title", "typed"], k);
    assert.strictEqual(d.typed, want[k], k); assert.ok(d.title && d.body && d.confirmLabel);
    for (const key of ["value", "default", "defaultValue", "emergency", "prefill", "initial"]) assert.ok(!(key in d), k + " " + key);
    assert.ok(Array.isArray(d.rows) && d.rows.every((r) => Object.keys(r).join() === "label,value" && r.label && r.value), k);
    assert.ok(!strings(d).some((t) => t === d.typed && d.typed !== null && t !== d.typed) && !d.rows.some((r) => r.value === d.typed), "the word is not written as a row (nothing to copy)");
  }
  assert.strictEqual(M.dialogFor("unknown-kind", RUN), null); assert.strictEqual(M.dialogFor(undefined, RUN), null); assert.strictEqual(M.dialogFor("constructor", RUN), null);
  const r = M.dialogFor("raise-budget", RUN, {amount: 100000, current: 20000}); assert.deepStrictEqual(r.rows, [{label: "Now", value: "₹20,000"}, {label: "New budget", value: "₹1,00,000"}]);
  assert.ok(/10 minutes/.test(r.body));
  assert.ok(/REAL orders|real orders/i.test(M.dialogFor("real", RUN).body)); assert.ok(!/paper|practice only/i.test(M.dialogFor("real", RUN).body));
  const off = M.dialogFor("off", RUN, {labels: ["a", "b", MARKUP, "", 5, null]}); assert.deepStrictEqual(off.rows.map((x) => x.value), ["a", "b", MARKUP]);
  assert.strictEqual(M.dialogFor("off", RUN, {labels: new Array(20).fill("x")}).rows.length, 8);
  assert.deepStrictEqual(M.dialogFor("off", RUN, {labels: "x"}).rows, []); assert.deepStrictEqual(M.dialogFor("off", RUN, null).rows, []);
});

// ---- the engine's answers ----
check("outcome: the engine's own words, the word it asks for, and what a timeout means", () => {
  const O = (k) => M.outcome(given(raw[k]), NOW);
  assert.deepStrictEqual(O("save_needs_real"), {tone: "warning", text: "The engine asks for REAL: the saved settings are not what this page showed.", reread: true, askWord: "REAL"});
  assert.deepStrictEqual(O("save_needs_off"), {tone: "warning", text: "The engine asks for OFF: the saved settings are not what this page showed.", reread: true, askWord: "OFF"});
  for (const k of ["save_halted_auto", "save_halted_off", "enable_halted", "budget_halted", "max_halted", "run_halted", "forget_halted"]) { const o = O(k); assert.deepStrictEqual([o.tone, o.reread, o.askWord], ["loss", true, null], k); assert.strictEqual(o.text, raw[k].body.error, k); }
  for (const k of ["save_bad_email", "save_bad_webhook", "enable_no_word", "enable_not_green", "enable_auto_on", "enable_flag_off", "max_over_20"]) { const o = O(k); assert.deepStrictEqual([o.tone, o.reread, o.askWord], ["loss", false, null], k); assert.strictEqual(o.text, raw[k].body.error, k); }
  assert.deepStrictEqual(M.outcome(raw.timed_out.__error), {tone: "warning", text: "The answer did not arrive in time. The change may have been saved; the page reads the engine again.", reread: true, askWord: null});
  const f = M.outcome(raw.failed_read.__error); assert.deepStrictEqual([f.tone, f.reread, f.text], ["loss", true, "The engine answered with an error (500)."]);
  const nw = M.outcome({status: 400, message: "m", needsWord: "ENABLE"}); assert.strictEqual(nw.askWord, null, "only REAL and OFF are asked for"); assert.strictEqual(M.outcome({status: 400, message: "m", needsWord: "real"}).askWord, null);
  const down = M.outcome({status: 0, message: "Could not reach the engine.", needsWord: null}); assert.deepStrictEqual([down.tone, down.reread, /Whether anything was saved is not known/.test(down.text)], ["warning", true, true]);
  assert.deepStrictEqual(M.outcome({status: 400, message: "", needsWord: null}).text, "The engine refused, without saying why (400).");
});
check("outcome: success is said only from what the engine sent", () => {
  const O = (k) => M.outcome(given(raw[k]), NOW), t = (k) => O(k).text;
  assert.deepStrictEqual(O("save_ok"), {tone: "profit", text: "Saved.", reread: true, askWord: null}); assert.strictEqual(t("save_off_ok"), "Saved."); assert.strictEqual(t("save_halted_lower"), "Saved.");
  assert.deepStrictEqual([O("save_warning").tone, O("save_warning").reread, O("save_warning").text], ["warning", true, raw.save_warning.body.warning]);
  assert.strictEqual(t("enable_ok"), "Real orders are enabled: you approve each one."); assert.strictEqual(t("disable_ok"), "Real orders are disabled. Approvals go to the practice account."); assert.strictEqual(t("disable_halted"), t("disable_ok"));
  assert.strictEqual(t("budget_lower"), "Saved. The new limit applies now."); assert.strictEqual(t("max_ok"), "Saved. The new limit applies now.");
  assert.deepStrictEqual([O("budget_raise_ok").tone, O("budget_raise_ok").text], ["warning", "The raise is waiting and takes effect at 11:10 IST."]); assert.strictEqual(t("max_raise_ok"), "The raise is waiting and takes effect at 11:10 IST.");
  assert.strictEqual(M.outcome(given(raw.budget_raise_ok), null).text, "The raise is waiting and takes effect at 15 Dec 2026, 11:10 IST.");
  assert.deepStrictEqual([O("run_started").text, O("run_started").reread], ["The check was started.", false]); assert.deepStrictEqual([O("run_running").tone, O("run_running").text], ["warning", "A check is already running."]);
  assert.deepStrictEqual([O("preview_morning").text, O("preview_morning").reread], ["The email preview is ready.", false]); assert.strictEqual(t("forget_ok"), FORGOTTEN("seen deals, recommendations, past runs, Live account curve"));
  assert.strictEqual(M.outcome({ok: true, removed: []}).text, "There was nothing to forget."); assert.ok(O("preview_busy").tone === "loss" && O("preview_busy").text === raw.preview_busy.body.error);
  // an answer that says none of this is never a success
  for (const x of [{}, {ok: false}, {ok: true}, {applied: "yes"}, {live_enabled: "true"}, {started: 1}, [], "ok", 5, null, undefined, {ok: true, applied: 5}, {subject: "s"}]) { const o = M.outcome(x); assert.deepStrictEqual([o.tone, o.reread], ["warning", true], JSON.stringify(x)); assert.ok(/not understood|did not understand/.test(o.text)); }
  assert.strictEqual(M.outcome({live_enabled: true, warning: "careful"}).tone, "warning");
});
check("outcome: every answer the engine can give this page is understood, and every output is frozen", () => {
  for (const k of ANSWERS) { const o = M.outcome(given(raw[k]), NOW); assert.ok(Object.isFrozen(o), k); assert.ok(!/not understood|did not understand/.test(o.text), k + ": " + o.text); assert.ok(typeof o.text === "string" && o.text !== "", k); }
});
check("the model does not keep or change what it is given, and gives frozen answers", () => {
  const st = fx("state_alerts_set"), ap = fx("appr_pending_raise"), before = JSON.stringify([st, ap]);
  everything(st, ap, STOP); everything(st, ap, RUN);
  assert.strictEqual(JSON.stringify([st, ap]), before);
  for (const f of [M.orderMode(st, RUN), M.enableCard(ap, RUN), M.budgetCard(ap, RUN, {}, NOW), M.safeguards(st, RUN, {}), M.alerts(st), M.watch(st), M.emails(st), M.checks(st, RUN), M.locks(st, RUN)]) assert.ok(Object.isFrozen(f));
});
check("the saved settings of every state hold the engine's own safeguard rows (the model's only source), in the engine's order", () => {
  for (const s of STATES) assert.deepStrictEqual(fx(s).settings.safeguards_persisted.map((r) => r.env), ["PRICE_BAND_FILTER", "ASM_GSM_FILTER", "RESULTS_BLACKOUT_FILTER", "PLEDGE_FILTER", "INTEGRATION_CHECK", "GROWW_GTT_STOPS", "GROWW_SELL_T1", "GROWW_DDPI_CONFIRMED"], s);
});


// ================ fix round: a saved file whose AUTO_TRADE lines disagree, and the review's minors =============================================================================
check("order mode: when the engine says the AUTO_TRADE lines disagree, the mode is NOT said to be recommendations, the tone is never clear, and Recommendations only can always be saved", () => {
  for (const [k, view] of [["state_auto_mixed", RUN], ["state_auto_mixed_halted", STOP], ["state_auto_mixed", STOP], ["state_auto_mixed", UNK]]) {
    const st = fx(k), m = M.orderMode(st, view);
    assert.strictEqual(st.settings.auto_trade_mixed, true); assert.strictEqual(st.settings.auto_trade_persisted, false);
    assert.strictEqual(m.current, "mixed", k); assert.ok(m.tone === "loss" || m.tone === "warning", k);
    assert.ok(/on for some machines and off for others/.test(m.note) && /conflicting AUTO_TRADE lines/.test(m.note), m.note);
    assert.ok(!/^Recommendations only/.test(m.note) && !/practice/i.test(m.note));
    const low = M.orderMode(st, view, "recommend");   // always allowed (also stopped, also not known), though nothing "looks" changed
    assert.deepStrictEqual([low.canSave, low.changed, low.changes, low.needsReal], [true, true, {auto_trade: false}, false], k);
    assert.strictEqual(M.orderMode(st, view, "auto").canSave, view === RUN);   // switching automatic ON is still locked while stopped or not known
    assert.strictEqual(M.orderMode(st, view).needsReal, true, "automatic is on for some reading and real orders are on: a save leaves the file armed");
  }
  assert.strictEqual(M.orderMode(fx("state_auto_mixed"), RUN).tone, "loss", "real orders are on: loss");
  assert.strictEqual(M.orderMode(fx("state_plain"), RUN).tone, "none"); assert.strictEqual(M.orderMode(fx("state_plain"), RUN).current, "recommend");
});
check("order mode: a state with no auto_trade_mixed field (an older engine) is not known, never 'off'", () => {
  const st = fx("state_plain"); delete st.settings.auto_trade_mixed;
  const m = M.orderMode(st, RUN); assert.strictEqual(m.current, null); assert.ok(m.note !== ""); assert.notStrictEqual(m.tone, "none");
  assert.strictEqual(M.orderMode(st, RUN, "recommend").canSave, true);
  const real = fx("state_real_off"); delete real.settings.auto_trade_mixed;
  for (const m2 of [M.alerts(real), M.watch(real), M.emails(real), M.checks(real, RUN), M.safeguards(real, RUN, {}), M.orderMode(real, RUN, "auto")]) assert.strictEqual(m2.needsReal, true, "real orders on and automatic not known: the word is asked for");
  const noReal = fx("state_plain"); delete noReal.settings.auto_trade_mixed; assert.strictEqual(M.alerts(noReal).needsReal, false, "real orders are off in the saved file: no word either way");
});
check("every card asks for REAL when real orders are on and automatic is mixed (the engine answers an unrelated save with needs_word REAL)", () => {
  assert.strictEqual(raw.save_mixed_alert_needs_real.status, 400); assert.strictEqual(raw.save_mixed_alert_needs_real.body.needs_word, "REAL");
  for (const k of ["state_auto_mixed", "state_auto_mixed_halted"]) { const st = fx(k); for (const m of [M.alerts(st), M.watch(st), M.emails(st), M.checks(st, RUN), M.safeguards(st, RUN, {})]) assert.strictEqual(m.needsReal, true, k); }
  assert.deepStrictEqual([raw.save_mixed_auto_off.status, raw.save_mixed_halted_auto_off.status, raw.save_halted_safeguard_back_on.status, raw.save_halted_mixed_safeguard_off.status], [200, 200, 200, 403]);
  assert.strictEqual(M.outcome(given(raw.save_mixed_halted_auto_off)).text, "Saved.");
});
check("the 'not known' rows say what the engine says (not the same on every machine, or not known); only the engine's own null auto_trade_mixed (state_unreadable_env) lets the Order mode note say the file could not be read", () => {
  for (const k of ["state_mixed", "state_unreadable_env"]) for (const r of M.safeguards(fx(k), RUN, {}).rows) if (r.on === null) assert.deepStrictEqual([r.word, r.detail], ["Not known", "Not the same on every machine, or not known"], k);
  for (const s of STATES) for (const t of strings(everything(fx(s), fx("appr_live"), RUN))) assert.ok(!/could not be read/i.test(t) || /budget|approvals state/i.test(t) || (s === "state_unreadable_env" && /^The saved \.env could not be read, so the saved setting is not known\.$/.test(t)) || (s === "state_unreadable_env" && t === M.FILE_OFF), s + ": " + t);
});
check("the real-orders dialog says 'on or could not be confirmed off', never 'are switched on'", () => {
  const b = M.dialogFor("real", RUN).body; assert.ok(/are on or could not be confirmed off/.test(b), b); assert.ok(!/switched on/i.test(b));
});
check("read-only kill switch row: the shell view counts as well as the state, and an unknown view is never 'Not stopped'", () => {
  const k = (st, v) => M.readOnly(st, v).find((r) => r.label === "Kill switch").value;
  assert.strictEqual(k(fx("state_plain"), RUN), "Not stopped"); assert.strictEqual(k(fx("state_plain"), STOP), "Stopped"); assert.strictEqual(k(fx("state_halted"), RUN), "Stopped");
  for (const v of [UNK, undefined, null, {}, {halted: false}]) assert.strictEqual(k(fx("state_plain"), v), NA, JSON.stringify(v));
  const noHalt = fx("state_plain"); delete noHalt.halt; assert.strictEqual(k(noHalt, RUN), NA);
});
check("outcome: a body with a non-empty error field is never a success", () => {
  for (const x of [{ok: true, applied: {}, error: "x"}, {live_enabled: true, error: "no"}, {applied: true, error: "no"}, {started: true, error: "no"}, {ok: true, removed: [], error: "no"}]) {
    const o = M.outcome(x); assert.strictEqual(o.tone, "loss", JSON.stringify(x)); assert.strictEqual(o.text, x.error);
  }
  assert.strictEqual(M.outcome({ok: true, applied: {}, error: ""}).tone, "profit");
});
check("the key a change may be written under: lower-case snake names only (a leading underscore, a capital or __proto__ is never written), and only own properties are read", () => {
  for (const bad of ["_private", "__proto__", "Price", "9x", "a-b", "constructor "]) {
    const st = fx("state_plain"); st.settings.safeguards_persisted[0].setting = bad;
    assert.deepStrictEqual(M.safeguards(st, RUN, {PRICE_BAND_FILTER: false}).changes, {}, bad);
  }
  const inherited = Object.create({PRICE_BAND_FILTER: false});   // a pick that is only inherited is no pick
  assert.deepStrictEqual(M.safeguards(fx("state_plain"), RUN, inherited).changes, {});
  assert.deepStrictEqual(M.emailsChanges(fx("state_plain"), Object.create({charts: false})).changes, {});
});
check("a view with no 'known' (or a stale shape) locks the raises and Enable as not known", () => {
  for (const v of [{halted: false}, {halted: false, known: "true"}, {known: 1}]) {
    assert.ok(/not known/.test(M.budgetCard(fx("appr_dry_green"), v, {budget: "30000", pct: "8"}, NOW).budgetCheck.message), JSON.stringify(v));
    assert.strictEqual(M.enableCard(fx("appr_dry_green"), v).canEnable, false);
  }
});
check("real orders count as on when only the running engine's flag says so", () => {
  const st = fx("state_plain"); st.live_orders = true; assert.strictEqual(M.realOrders(st), true); assert.strictEqual(M.orderMode(st, RUN).real, true);
  const st2 = fx("state_plain"); assert.strictEqual(M.realOrders(st2), false);
});

// ================ task 15: the Settings page, its Order mode card and its Enable real orders card, over the document model and the fixtures ===========================================
const {createDom} = require("./next_screener_dom.js");
const LoaderMod = require(path.join(dir, "state", "loader.js"));
const SettingsPage = require(path.join(dir, "pages", "settings.js"));
const ConfirmDialog = require(path.join(dir, "components", "confirmation-dialog.js"));
const AddressMod = require(path.join(dir, "state", "address.js"));
const clone = (v) => JSON.parse(JSON.stringify(v));
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
const squash = (t) => String(t).replace(/\s+/g, " ").trim();
// one page over fakes: the engine's two reads come from `eng` (a test changes them between reads), every send is recorded, and every confirmation is recorded and answered by `answers`
function pageRig(o) {
  o = o || {};
  const dom = createDom(), root = dom.doc.createElement("main"); dom.doc.body.appendChild(root);
  let shell = null; if (o.shell) { shell = dom.doc.createElement("div"); shell.setAttribute("class", typeof o.shell === "string" ? o.shell : "shell"); dom.doc.body.appendChild(shell); shell.appendChild(root); }
  const eng = {state: clone(raw[o.state || "state_plain"]), approvals: clone(raw[o.approvals || "appr_dry_green"]), view: o.view || null, failState: null, failApprovals: null, integ: clone(raw[o.integ || "integ_never"]), failInteg: null};
  const reads = {state: 0, approvals: 0, integ: 0}, sent = [], asks = [], toasts = [], listeners = [], cancelled = {n: 0}, held = {send: null, ask: null, integ: null};
  const clock = {t: 0, list: [], hidden: o.hidden === true, vis: []}, flight = {now: 0, max: 0};   // the page's timers and its tab's visibility are fakes: nothing waits for real time
  const scrolled = [];
  dom.El.prototype.scrollIntoView = function () { scrolled.push(this.getAttribute("data-section")); };
  const answerFor = o.answer || (() => ({ok: true, applied: {AUTO_TRADE: "true"}}));
  const base = {settingsPost: (p, body) => {
    sent.push({path: p, body: clone(body)});
    const give = () => { const a = typeof answerFor === "function" ? answerFor(p, body, sent.length) : answerFor; return a && a.__fail ? Promise.reject(a.__fail) : Promise.resolve(a); };
    if (held.send) return new Promise((resolve) => { held.send.release = () => resolve(give()); });
    return give();
  }};
  const Settings = SettingsService.create(base);
  const stopView = () => eng.view || (eng.state && eng.state.halt ? STOP : RUN);
  const deps = {
    Settings, Model: M, Loader: LoaderMod,
    now: () => NOW,
    readState: () => { reads.state++; return eng.failState ? Promise.reject(eng.failState) : Promise.resolve(clone(eng.state)); },
    readApprovals: () => { reads.approvals++; return eng.failApprovals ? Promise.reject(eng.failApprovals) : Promise.resolve(clone(eng.approvals)); },
    readIntegration: () => {   // GET of the pre-market result: counted, and while one is held the number of reads that are out at once is kept
      reads.integ++; flight.now++; flight.max = Math.max(flight.max, flight.now);
      const seen = clone(eng.integ), give = () => (eng.failInteg ? Promise.reject(eng.failInteg) : Promise.resolve(held.integ && held.integ.atCall ? clone(seen) : clone(eng.integ)));   // (a held read can be asked to answer with what the engine said when it was asked)
      const p = held.integ ? new Promise((resolve) => { held.integ.release = () => resolve(); }).then(give) : give();
      return p.then((v) => { flight.now--; return v; }, (e) => { flight.now--; throw e; });
    },
    after: (f, ms) => { const t = {f, at: clock.t + ms, live: true}; clock.list.push(t); return () => { t.live = false; }; },
    hidden: () => clock.hidden,
    onVisibility: (f) => { clock.vis.push(f); return () => { const i = clock.vis.indexOf(f); if (i >= 0) clock.vis.splice(i, 1); }; },
    shellView: () => stopView(),
    onShellView: (f) => { listeners.push(f); return () => { const i = listeners.indexOf(f); if (i >= 0) listeners.splice(i, 1); }; },
    hash: () => o.hash || "",
    ask: (opts) => { asks.push(opts); if (held.ask) return new Promise((resolve) => { held.ask.release = resolve; }); const a = o.answers ? o.answers.shift() : true; dom.doc.activeElement = dom.doc.body; return Promise.resolve(typeof a === "function" ? a() : a); },   // (a closed dialog leaves the focus on the body)
    cancelAsk: () => { cancelled.n++; if (held.ask && held.ask.release) held.ask.release(false); },
    toast: (text, tone) => toasts.push({text, tone})
  };
  const r = {dom, root, shell, eng, reads, sent, asks, toasts, listeners, cancelled, held, scrolled, flight, page: SettingsPage.create(deps), deps};
  r.tick = async (ms) => {   // time moves on: every timer that falls due runs, in order, and what it starts is settled before the next
    const end = clock.t + ms;
    for (;;) { const due = clock.list.filter((x) => x.live && x.at <= end).sort((a, b) => a.at - b.at)[0]; if (!due) break; clock.t = due.at; due.live = false; due.f(); await settle(); }
    clock.t = end;
  };
  r.timers = () => clock.list.filter((x) => x.live).map((x) => x.at - clock.t);
  r.setHidden = async (h) => { clock.hidden = h; clock.vis.slice().forEach((f) => f({type: "visibilitychange"})); await settle(); };
  r.watching = () => clock.vis.length;
  r.render = async () => { r.page.render(r.root); await settle(); };
  r.q = (sel) => r.root.querySelector(sel); r.qa = (sel) => r.root.querySelectorAll(sel);
  r.text = (sel) => { const e = r.root.querySelector(sel); return e ? squash(e.textContent) : null; };
  r.all = () => squash(r.root.textContent);
  r.click = async (sel) => { const e = r.root.querySelector(sel); if (!e) throw new Error("no element " + sel); e.click(); await settle(); return e; };
  r.pickAuto = async () => r.click('[data-pick="auto"]'); r.pickRecommend = async () => r.click('[data-pick="recommend"]');
  r.save = async () => r.click('[data-action="order-save"]');
  r.msg = (card) => r.text('[data-role="' + card + '-message"]');
  r.leave = () => r.page.leave();
  // the person leaves Settings (a tab switch) and comes back: a new page over the same fakes (the same sending service, the same engine), in a new body
  r.reopen = async () => { r.page.leave(); r.root = dom.doc.createElement("main"); (shell || dom.doc.body).appendChild(r.root); r.page = SettingsPage.create(deps); await r.render(); };
  return r;
}
const hasKeys = (o, keys) => assert.deepStrictEqual(Object.keys(o).sort(), keys.slice().sort());

check("settings page: ten cards in their places, every one built; nothing the page draws can send but through the service", async () => {
  const r = pageRig(); await r.render();
  assert.deepStrictEqual(r.qa("section").map((s) => s.getAttribute("data-section")), ["st-order", "st-enable", "st-budget", "st-safeguards", "st-alerts", "st-watch", "st-emails", "st-tools", "st-appearance", "st-readonly"]);
  assert.strictEqual(r.qa("form, iframe, script, img, a").length, 0); assert.strictEqual(r.qa('[data-section="st-budget"] input').length, 2, "the two boxes of the budget card");
  assert.ok(!/built in a later step/.test(r.text('[data-section="st-tools"]')) && !/built in a later step/.test(r.text('[data-section="st-readonly"]')), "Tools and Read-only are built now");
  for (const id of ["st-order", "st-enable", "st-budget"]) assert.strictEqual(r.qa('[data-section="' + id + '"] button[data-action], [data-section="' + id + '"] button[data-pick]').length > 0, true, id);
  assert.strictEqual(r.sent.length, 0, "showing the page sends nothing"); assert.strictEqual(r.reads.state, 1); assert.strictEqual(r.reads.approvals, 1);
  r.leave();
});
check("settings page: 'Paper trading only' and a one-click order wording are in no state; the real-orders setting has no control, only a read-only line with its server-side instruction", async () => {
  for (const s of STATES) for (const a of APPROVALS) {
    const r = pageRig({state: s, approvals: a}); await r.render();
    const t = r.all();
    assert.ok(!/paper trading only|execute|enable trading|NaN|undefined|\bnull\b/i.test(t), s + " " + a + ": " + t.slice(0, 300));
    assert.strictEqual(r.qa('[data-section="st-budget"] input').length, 2, s + ": only the two boxes of the budget card"); assert.strictEqual(r.qa("form, iframe, script, img, a").length, 0, s);
    assert.ok(/Real Groww orders: (On|Off|Not available)\. \.env only/.test(r.text('[data-role="order-real"]')) || /Real Groww orders: .* \.env only/.test(r.text('[data-role="order-real"]')), s + ": " + r.text('[data-role="order-real"]'));
    r.leave();
  }
});
check("settings page: automatic with real orders on opens the REAL dialog with an empty box, Cancel sends nothing, a confirm sends exactly one {auto_trade, confirm_real}", async () => {
  const r = pageRig({state: "state_real_off", answers: [false, true]}); await r.render();
  await r.pickAuto(); assert.strictEqual(r.q('[data-pick="auto"]').getAttribute("aria-pressed"), "true");
  await r.save();
  assert.strictEqual(r.asks.length, 1); const d = r.asks[0];
  hasKeys(d, ["title", "body", "rows", "typed", "confirmLabel"]);   // no value, no default, no placeholder, no emergency: the box starts empty and Stop stays in the dialog
  assert.strictEqual(d.typed, "REAL"); assert.strictEqual(d.title, "Let the agent trade by itself?"); assert.strictEqual(d.confirmLabel, "Let the agent place real orders");
  assert.strictEqual(d.body, "The agent will place REAL orders on Groww by itself, without asking you, until you switch this off. The watch service starts doing it at its next start.");
  assert.deepStrictEqual(d.rows, [{label: "Real orders (saved file or running engine)", value: "On"}, {label: "Automatic trading now", value: "Off"}]);
  assert.strictEqual(r.sent.length, 0, "Cancel sends nothing"); assert.strictEqual(r.msg("order"), "Nothing was sent.");
  await r.save(); assert.strictEqual(r.asks.length, 2);
  assert.strictEqual(r.sent.length, 1); assert.deepStrictEqual(r.sent[0], {path: "/api/settings", body: {auto_trade: true, confirm_real: "REAL"}});
  assert.strictEqual(r.msg("order"), "Saved."); r.leave();
});
check("settings page: automatic with real orders off asks no word and sends {auto_trade: true} only", async () => {
  const r = pageRig({state: "state_plain", answers: [true]}); await r.render(); await r.pickAuto(); await r.save();
  const d = r.asks[0]; assert.strictEqual(d.typed, null); assert.strictEqual(d.body, "The agent will trade practice money by itself."); hasKeys(d, ["title", "body", "rows", "typed", "confirmLabel"]);
  assert.deepStrictEqual(r.sent.map((s) => s.body), [{auto_trade: true}]); r.leave();
});
check("settings page: the REAL dialog is asked whenever real orders are on or not known to be off (conflicting AUTO_TRADE lines with real orders on), not for a practice file; an unreadable file locks automatic; Recommendations only needs no dialog", async () => {
  const u = pageRig({state: "state_unreadable_env", answers: [false]}); await u.render(); await u.pickAuto(); await u.save();
  assert.strictEqual(u.asks.length, 0, "the model locks automatic when every saved safeguard is not known"); assert.ok(u.q('[data-pick="auto"]').disabled); u.leave();
  const m = pageRig({state: "state_auto_mixed", answers: [false]}); await m.render(); await m.pickAuto(); await m.save(); assert.strictEqual(m.asks[0].typed, "REAL"); m.leave();
  const p = pageRig({state: "state_mixed", answers: [false]}); await p.render(); await p.pickAuto(); await p.save(); assert.strictEqual(p.asks[0].typed, null, "real orders are known to be off in that file"); p.leave();
  const r = pageRig({state: "state_auto_mixed", answers: [true]}); await r.render(); await r.pickRecommend(); await r.save();
  assert.strictEqual(r.asks.length, 0, "recommendations only is the safer change: no dialog"); assert.deepStrictEqual(r.sent.map((s) => s.body), [{auto_trade: false}]); r.leave();
});
check("settings page: a second press while a request is out sends nothing; the controls are off until the answer; nothing is sent twice whatever the answer", async () => {
  const r = pageRig({state: "state_plain", answers: [true, true]}); r.held.send = {}; await r.render(); await r.pickAuto(); await r.save();
  assert.strictEqual(r.sent.length, 1); assert.ok(r.q('[data-action="order-save"]').disabled && r.q('[data-pick="auto"]').disabled && r.q('[data-pick="recommend"]').disabled);
  r.q('[data-action="order-save"]').fire("click"); r.q('[data-action="enable"]').fire("click"); await settle(); assert.strictEqual(r.sent.length, 1); assert.strictEqual(r.asks.length, 1);
  r.held.send.release(); await settle(); assert.strictEqual(r.sent.length, 1); assert.strictEqual(r.msg("order"), "Saved."); r.leave();
});
check("settings page: a fresh read of the state and the approvals comes before every send, and again after the confirmation", async () => {
  const r = pageRig({state: "state_real_off", answers: [true]}); await r.render(); assert.deepStrictEqual([r.reads.state, r.reads.approvals], [1, 1]);
  await r.pickAuto(); await r.save();
  assert.deepStrictEqual([r.reads.state, r.reads.approvals], [4, 4], "one read on opening, one on the press, one after the confirmation, one after the answer");
  r.leave();
});
check("settings page: if what the dialog showed is no longer true when it is answered (stopped meanwhile), nothing is sent and the card says so in the engine's words", async () => {
  const r = pageRig({state: "state_real_off", answers: [() => { r.eng.state = clone(raw.state_halted); r.eng.state.settings.real_orders_persisted = true; r.eng.view = STOP; return true; }]});
  await r.render(); await r.pickAuto(); await r.save();
  assert.strictEqual(r.asks.length, 1); assert.strictEqual(r.sent.length, 0);
  assert.ok(/^Nothing was sent: Trading is stopped\. Switching automatic trading on is refused until it is released on the server\.$/.test(r.msg("order")), r.msg("order"));
  assert.ok(r.q('[data-pick="auto"]').disabled && /Trading is stopped/.test(r.text('[data-role="order-why"]'))); r.leave();
});
check("settings page: if the engine's saved settings change before the press is carried out (the real flag flips), nothing is sent and the card shows what the engine says now", async () => {
  const r = pageRig({state: "state_real_off", answers: [() => { r.eng.state = clone(raw.state_plain); return true; }]}); await r.render(); await r.pickAuto(); await r.save();
  assert.strictEqual(r.sent.length, 0); assert.ok(/^Nothing was sent: the engine's settings changed while you looked/.test(r.msg("order")), r.msg("order"));
  assert.ok(/practice/i.test(r.text('[data-pick="auto"]')), "the card now says what the engine says"); r.leave();
});
check("settings page: the engine asking for REAL (the file changed under the page) is said, nothing is resent, and the page reads again", async () => {
  const r = pageRig({state: "state_plain", answers: [true], answer: () => ({__fail: {status: 400, message: raw.save_needs_real.body.error, needsWord: "REAL"}})}); await r.render(); await r.pickAuto();
  const reads = r.reads.state; await r.save();
  assert.strictEqual(r.sent.length, 1); assert.strictEqual(r.msg("order"), "The engine asks for REAL: the saved settings are not what this page showed."); assert.ok(r.reads.state > reads + 1, "read again");
  assert.strictEqual(r.q('[data-action="order-save"]').disabled, false, "the person presses Save again; nothing is resent by itself"); await settle(); assert.strictEqual(r.sent.length, 1); r.leave();
});
check("settings page: an answer that did not arrive says it may have been saved, reads again, and is not retried", async () => {
  const r = pageRig({state: "state_plain", answers: [true], answer: () => ({__fail: {status: 0, message: "The engine did not answer in time.", needsWord: null}})}); await r.render(); await r.pickAuto(); await r.save();
  assert.strictEqual(r.msg("order"), "The answer did not arrive in time. The change may have been saved; the page reads the engine again."); assert.strictEqual(r.sent.length, 1); await settle(); assert.strictEqual(r.sent.length, 1); r.leave();
});
check("settings page: a refusal while stopped shows the engine's own words and nothing is retried", async () => {
  const r = pageRig({state: "state_plain", answers: [true], answer: () => ({__fail: {status: 403, message: raw.save_halted_auto.body.error, needsWord: null}})}); await r.render(); await r.pickAuto(); await r.save();
  assert.strictEqual(r.msg("order"), raw.save_halted_auto.body.error); assert.strictEqual(r.sent.length, 1); r.leave();
});
check("settings page: stopped disables automatic and Enable with the reasons, and keeps Recommendations only, Save of it, and Back to the practice run working", async () => {
  const r = pageRig({state: "state_halted", approvals: "appr_live"}); await r.render();
  assert.ok(r.q('[data-pick="auto"]').disabled && !r.q('[data-pick="recommend"]').disabled); assert.ok(/Trading is stopped\. Switching automatic trading on is refused/.test(r.text('[data-role="order-why"]')));
  assert.ok(r.q('[data-action="enable"]').disabled && /Trading is stopped\. Enabling real orders is refused/.test(r.text('[data-role="enable-why"]')));
  const back = r.q('[data-action="disable"]'); assert.ok(!back.disabled && !back.hasAttribute("hidden"));
  r.eng.approvals = clone(raw.appr_live); r.asks.length = 0; r.deps.ask = null; r.leave();
  const w = pageRig({state: "state_halted", approvals: "appr_live", answers: [true], answer: () => ({live_enabled: false, mode: "dry"})}); await w.render(); await w.click('[data-action="disable"]');
  assert.deepStrictEqual(w.sent, [{path: "/api/approvals/enable", body: {enabled: false}}]); assert.strictEqual(w.msg("enable"), "Real orders are disabled. Approvals go to the practice account."); w.leave();
});
check("settings page: not known whether trading is stopped (no view, an older answer) disables automatic and Enable with their own words; Recommendations only still works", async () => {
  const r = pageRig({state: "state_plain", approvals: "appr_dry_green", view: UNK, answers: [true]}); await r.render();
  assert.ok(r.q('[data-pick="auto"]').disabled && /not known|header shows that trading is not stopped/.test(r.text('[data-role="order-why"]'))); assert.ok(r.q('[data-action="enable"]').disabled && /not known|header shows that trading is not stopped/.test(r.text('[data-role="enable-why"]'))); r.leave();
});
check("settings page: Enable is off unless the model says canEnable, with the engine's criteria text shown; Enable opens the ENABLE dialog and sends exactly one enable", async () => {
  for (const a of ["appr_dry_not_green", "appr_dry_green_no_flag", "appr_live", "appr_off", "appr_damaged_budget"]) { const r = pageRig({approvals: a}); await r.render(); assert.ok(r.q('[data-action="enable"]').disabled, a); r.leave(); }
  const ng = pageRig({approvals: "appr_dry_not_green"}); await ng.render();
  const crit = raw.appr_dry_not_green.scorecard.criteria; assert.strictEqual(ng.qa(".st-crit").length, crit.length);
  for (const c of crit) assert.ok(ng.text('[data-role="criteria"]').includes(c.text), c.text);
  assert.ok(ng.text('[data-role="enable-why"]').startsWith("The paper scorecard is not green yet"), ng.text('[data-role="enable-why"]')); ng.leave();
  const r = pageRig({approvals: "appr_dry_green", answers: [false, true], answer: () => ({live_enabled: true, mode: "live"})}); await r.render();
  assert.ok(!r.q('[data-action="enable"]').disabled); await r.click('[data-action="enable"]');
  const d = r.asks[0]; hasKeys(d, ["title", "body", "rows", "typed", "confirmLabel"]); assert.strictEqual(d.typed, "ENABLE"); assert.strictEqual(d.title, "Enable real orders?"); assert.strictEqual(d.confirmLabel, "Enable real orders");
  assert.deepStrictEqual(d.rows.map((x) => x.label), ["Budget", "Mode now", "Scorecard", "Real Groww orders", "Automatic trading"]); assert.deepStrictEqual(d.rows[0], {label: "Budget", value: F.inr(20000)}); assert.strictEqual(r.sent.length, 0);
  await r.click('[data-action="enable"]'); assert.deepStrictEqual(r.sent, [{path: "/api/approvals/enable", body: {enabled: true, confirm: "ENABLE"}}]); assert.strictEqual(r.msg("enable"), "Real orders are enabled: you approve each one."); r.leave();
});
check("settings page: the engine refusing an enable (not green) is shown in its words; Back to the practice run opens a plain confirmation, sends one disable, and is shown only in live mode", async () => {
  const r = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => ({__fail: {status: 400, message: raw.enable_not_green.body.error, needsWord: null}})}); await r.render(); await r.click('[data-action="enable"]');
  assert.strictEqual(r.msg("enable"), raw.enable_not_green.body.error); assert.strictEqual(r.sent.length, 1); assert.ok(r.q('[data-action="disable"]').hasAttribute("hidden")); r.leave();
  const b = pageRig({approvals: "appr_live", answers: [false, true], answer: () => ({live_enabled: false, mode: "dry"})}); await b.render(); assert.ok(!b.q('[data-action="disable"]').hasAttribute("hidden"));
  await b.click('[data-action="disable"]'); assert.strictEqual(b.asks[0].typed, null); assert.strictEqual(b.asks[0].confirmLabel, "Back to the practice run"); assert.strictEqual(b.sent.length, 0);
  await b.click('[data-action="disable"]'); assert.deepStrictEqual(b.sent, [{path: "/api/approvals/enable", body: {enabled: false}}]); b.leave();
});
check("settings page: no dialog option holds a value, a default or a placeholder, and none turns Stop off, for every state and every guarded press", async () => {
  for (const s of ["state_plain", "state_real_off", "state_armed", "state_mixed", "state_auto_mixed", "state_hostile"]) for (const pick of ["auto", "recommend"]) {
    const r = pageRig({state: s, approvals: "appr_dry_green", answers: [false]}); await r.render(); await r.click('[data-pick="' + pick + '"]'); await r.save();
    for (const d of r.asks) { assert.ok(!("value" in d) && !("defaultValue" in d) && !("placeholder" in d) && d.emergency !== false, s); assert.ok(d.typed === null || typeof d.typed === "string"); }
    r.leave();
  }
  const e = pageRig({approvals: "appr_dry_green", answers: [false]}); await e.render(); await e.click('[data-action="enable"]'); for (const d of e.asks) assert.ok(!("value" in d) && !("placeholder" in d) && d.emergency !== false); e.leave();
});
check("settings page: engine text is shown as text only (hostile markup in a scorecard criterion or a name draws no element)", async () => {
  const r = pageRig({state: "state_hostile", approvals: "appr_hostile"}); await r.render();
  assert.strictEqual(r.qa("img, script, iframe, svg, a").length, 0); assert.ok(r.text('[data-role="criteria"]').includes(MARKUP), "the markup is there as text"); assert.ok(r.qa(".st-crit").length >= 1); r.leave();
});
check("settings page: a read that failed says so with the engine's words and one Try again; the page does not read it again by itself; Try again reads both again", async () => {
  const r = pageRig({state: "state_plain"}); r.eng.failApprovals = {status: 500, message: "The engine could not answer (sample)."}; await r.render();
  assert.ok(/^Could not load this\. The engine could not answer \(sample\)\.$/.test(r.text('[data-role="enable-error"]')), r.text('[data-role="enable-error"]')); assert.ok(!r.q('[data-retry="st-enable"]').hasAttribute("hidden")); assert.ok(r.q('[data-role="enable-live"]').hasAttribute("hidden"));
  assert.ok(r.q('[data-role="order-live"]') && !r.q('[data-role="order-live"]').hasAttribute("hidden"), "the other card loads on its own"); await settle(); assert.strictEqual(r.reads.approvals, 1, "no automatic retry");
  r.eng.failApprovals = null; await r.click('[data-retry="st-enable"]'); assert.strictEqual(r.reads.approvals, 2); assert.ok(r.q('[data-retry="st-enable"]').hasAttribute("hidden")); r.leave();
  const s = pageRig({state: "state_plain"}); s.eng.failState = {status: 0, message: "The engine could not be reached."}; await s.render(); assert.ok(/Could not load this\. The engine could not be reached\./.test(s.text('[data-role="order-error"]'))); assert.ok(s.q('[data-action="enable"]')); s.leave();
});
check("settings page: a read failing at the press sends nothing and says so; leaving the page cancels an open confirmation and nothing is sent or drawn afterwards", async () => {
  const r = pageRig({state: "state_plain", answers: [true]}); await r.render(); await r.pickAuto(); r.eng.failState = {status: 500, message: "x"}; await r.save();
  assert.strictEqual(r.sent.length, 0); assert.strictEqual(r.msg("order"), "Nothing was sent: The engine's state could not be read, so raising is off. Use Try again.", "automatic is a raise of risk: it needs a fresh state"); r.leave();
  const ap = pageRig({approvals: "appr_dry_green", answers: [true]}); await ap.render(); ap.eng.failApprovals = {status: 500, message: "x"}; await ap.click('[data-action="enable"]');
  assert.strictEqual(ap.sent.length, 0); assert.ok(/^Nothing was sent: the engine could not be read just now\./.test(ap.msg("enable")), ap.msg("enable")); ap.leave();
  const l = pageRig({state: "state_plain"}); l.held.ask = {}; await l.render(); await l.pickAuto(); await l.save(); assert.strictEqual(l.asks.length, 1); l.leave(); await settle();
  assert.strictEqual(l.cancelled.n, 1); assert.strictEqual(l.sent.length, 0); assert.strictEqual(l.listeners.length, 0);
  const t = pageRig({state: "state_plain", answers: [true]}); t.held.send = {}; await t.render(); await t.pickAuto(); await t.save(); const before = t.reads.state; t.leave(); t.held.send.release(); await settle();
  assert.strictEqual(t.sent.length, 1); assert.strictEqual(t.reads.state, before, "an answer after the page was left reads and draws nothing");
});
check("settings page: card=<id> in the address scrolls to that card, an unknown card to none; a stop drawn by the shell changes the cards without a new request", async () => {
  const r = pageRig({hash: "#health?tab=settings&card=st-enable"}); await r.render(); assert.deepStrictEqual(r.scrolled, ["st-enable"]); r.leave();
  const u = pageRig({hash: "#health?tab=settings&card=%3Cb%3E"}); await u.render(); assert.deepStrictEqual(u.scrolled, []); u.leave();
  const s = pageRig({state: "state_plain", approvals: "appr_dry_green"}); await s.render(); assert.ok(!s.q('[data-action="enable"]').disabled); const reads = s.reads.state + s.reads.approvals;
  s.eng.view = STOP; s.listeners.forEach((f) => f({})); await settle(); assert.ok(s.q('[data-action="enable"]').disabled && s.q('[data-pick="auto"]').disabled); assert.strictEqual(s.reads.state + s.reads.approvals, reads); s.leave();
});
check("settings page: the real dialog, the real typed box: it starts empty, a wrong word keeps confirm off, Stop is inside it, and after it closes the word is nowhere in the document", async () => {
  const dom = createDom(); const proto = dom.El.prototype;
  proto.showModal = function () { this.open = true; }; proto.close = function () { this.open = false; };
  global.document = dom.doc;
  try {
    let stops = 0; const Dialog = require(path.join(dir, "components", "confirmation-dialog.js"));
    Dialog.setEmergency({available: () => true, run: () => { stops++; }});
    const opts = {title: "Let the agent trade by itself?", body: "x", rows: [{label: "a", value: "b"}], typed: "REAL", confirmLabel: "Go"};
    const asked = Dialog.open(opts); const input = dom.doc.querySelector("input"), confirm = dom.doc.querySelector(".dialog-confirm");
    assert.strictEqual(input.value, ""); assert.strictEqual(input.getAttribute("placeholder"), null); assert.strictEqual(input.getAttribute("autocomplete"), "off"); assert.ok(confirm.disabled);
    assert.ok(dom.doc.querySelector(".dialog-stop"), "Stop is inside the dialog"); input.type("real"); assert.ok(confirm.disabled, "lower case is not the word"); input.type("REAL"); assert.ok(!confirm.disabled);
    confirm.click(); assert.strictEqual(await asked, true); assert.strictEqual(dom.doc.querySelectorAll("input, dialog").length, 0, "the box and the word are gone with the dialog");
  } finally { delete global.document; delete proto.showModal; delete proto.close; }
});

// ================ fix round of task 15 ================================================================================================================================================
// C1: one request for one confirmation, even when Settings is left and shown again (the health tab switch makes a new page) while the request is unanswered
const F = require(path.join(dir, "components", "format.js"));
const WAIT = "A change is still being sent. Wait for the answer.";
const doubleKit = async (o, press, button, others) => {
  const r = pageRig(Object.assign({answers: [true, true, true]}, o)); r.held.send = {}; await r.render(); await press(r);
  assert.strictEqual(r.sent.length, 1, "the first press sent one request"); const first = r.held.send.release; r.held.send = null;
  await r.reopen();   // leave Settings and come back while the first request is unanswered
  const asked = r.asks.length;
  assert.ok(r.q(button).disabled, button + " is off in the new page");
  for (const sel of others) assert.ok(r.q(sel).disabled, sel + " is off in the new page");
  for (const sel of others) r.q(sel).fire("click");   // (a press on a control that is off must do nothing, whatever the page shows)
  r.q(button).fire("click"); await settle(); r.q(button).fire("click"); await settle();
  assert.strictEqual(r.sent.length, 1, "a press sends nothing"); assert.strictEqual(r.asks.length, asked, "and opens no dialog");
  return {r, first};
};
check("C1 order: leave and come back while the save is out: the controls are off with a plain reason, a press sends nothing, the late answer is said once, then the card works, one request in all", async () => {
  const {r, first} = await doubleKit({state: "state_plain"}, async (x) => { await x.pickAuto(); await x.save(); }, '[data-action="order-save"]', ['[data-pick="auto"]', '[data-pick="recommend"]']);
  assert.strictEqual(r.msg("order"), WAIT);
  first(); await settle();
  assert.strictEqual(r.toasts.filter((t) => t.text === "Saved.").length, 1, "said once"); assert.strictEqual(r.sent.length, 1, "never sent again");
  assert.strictEqual(r.msg("order"), "Saved."); assert.ok(!r.q('[data-pick="auto"]').disabled, "the card is usable again");
  await r.pickAuto(); assert.ok(!r.q('[data-action="order-save"]').disabled); assert.strictEqual(r.sent.length, 1); r.leave();
});
check("C1 enable: leave and come back while the enable request is out: Enable and Back to practice are off, nothing is sent, the late answer is said once", async () => {
  const {r, first} = await doubleKit({approvals: "appr_dry_green", answer: () => ({live_enabled: true, mode: "live"})}, (x) => x.click('[data-action="enable"]'), '[data-action="enable"]', []);
  assert.strictEqual(r.msg("enable"), WAIT);
  first(); await settle();
  assert.strictEqual(r.toasts.filter((t) => t.text === "Real orders are enabled: you approve each one.").length, 1); assert.strictEqual(r.sent.length, 1); assert.strictEqual(r.msg("enable"), "Real orders are enabled: you approve each one.");
  assert.strictEqual(r.asks.length, 1, "no second dialog"); r.leave();
});
check("C1 back to practice: leave and come back while the disable request is out: Back to practice is off, nothing is sent, the late answer is said once", async () => {
  const {r, first} = await doubleKit({approvals: "appr_live", answer: () => ({live_enabled: false, mode: "dry"})}, (x) => x.click('[data-action="disable"]'), '[data-action="disable"]', ['[data-action="enable"]']);
  assert.strictEqual(r.msg("enable"), WAIT);
  first(); await settle();
  assert.strictEqual(r.toasts.filter((t) => t.text === "Real orders are disabled. Approvals go to the practice account.").length, 1); assert.strictEqual(r.sent.length, 1); r.leave();
});
check("C1: a failed late answer clears the marker too (the card is usable, said once), and a request that never settles on one service does not hold another service's page", async () => {
  const {r, first} = await doubleKit({state: "state_plain", answer: () => ({__fail: {status: 500, message: "boom", needsWord: null}})}, async (x) => { await x.pickAuto(); await x.save(); }, '[data-action="order-save"]', []);
  first(); await settle(); assert.strictEqual(r.toasts.filter((t) => t.text === "boom").length, 1); assert.strictEqual(r.sent.length, 1);
  await r.pickAuto(); assert.ok(!r.q('[data-action="order-save"]').disabled); r.leave();
  const other = pageRig({state: "state_plain"}); await other.render(); await other.pickAuto(); assert.ok(!other.q('[data-action="order-save"]').disabled, "another service's page is not held"); other.leave();
});
check("C1: leaving Settings and coming back twice while one request is out still sends one request, and one answer is one toast", async () => {
  const {r, first} = await doubleKit({state: "state_plain"}, async (x) => { await x.pickAuto(); await x.save(); }, '[data-action="order-save"]', []);
  await r.reopen(); assert.ok(r.q('[data-action="order-save"]').disabled); r.q('[data-action="order-save"]').fire("click"); await settle(); assert.strictEqual(r.sent.length, 1);
  first(); await settle(); assert.strictEqual(r.toasts.filter((t) => t.text === "Saved.").length, 1); assert.strictEqual(r.sent.length, 1); assert.ok(!r.q('[data-pick="auto"]').disabled); r.leave();
});
check("C1: an exception while the answer is being shown clears the controls, says honestly that it could not be shown, and sends nothing more", async () => {
  const r = pageRig({state: "state_plain", answers: [true]}); r.deps.Model = Object.assign({}, M, {outcome: () => { throw new Error("outcome broke"); }}); r.page = SettingsPage.create(r.deps);
  await r.render(); await r.pickAuto(); await r.save();
  assert.strictEqual(r.sent.length, 1); assert.ok(/could not be shown/.test(r.msg("order")) && /reload/i.test(r.msg("order")), r.msg("order"));
  assert.ok(!r.q('[data-action="order-save"]').disabled && !r.q('[data-pick="auto"]').disabled, "the controls are not left off for good"); await settle(); assert.strictEqual(r.sent.length, 1);
  await r.reopen(); assert.ok(!r.q('[data-pick="auto"]').disabled, "and no marker is left"); r.leave();
});
check("C1: an exception while the card is being built after the confirmation sends nothing, clears the controls and says so", async () => {
  const flag = {on: false}; const r = pageRig({state: "state_plain", answers: [() => { flag.on = true; return true; }]});
  const view = r.deps.shellView; r.deps.shellView = () => { if (flag.on) throw new Error("view broke"); return view(); }; r.page = SettingsPage.create(r.deps);
  await r.render(); await r.pickAuto(); await r.save(); flag.on = false;
  assert.strictEqual(r.sent.length, 0); r.listeners.forEach((f) => f({})); await settle();
  assert.ok(/Nothing was sent/.test(r.msg("order")) && /reload/i.test(r.msg("order")), r.msg("order")); assert.ok(!r.q('[data-pick="auto"]').disabled, "the controls are not left off for good"); r.leave();
});

// I1: Enable counts the fresh state's stop flag as well as the shell's view of the stop (as Order mode does)
const STOPPED_ENABLE = /^Nothing was sent: Trading is stopped\. Enabling real orders is refused until it is released on the server\.$/;
check("I1: the shell says running but the fresh state says halted: Enable is off from the start, and pressed after a stop appears it sends nothing and opens no dialog", async () => {
  const o = pageRig({state: "state_halted", approvals: "appr_dry_green", view: RUN}); await o.render();
  assert.ok(o.q('[data-action="enable"]').disabled && /Trading is stopped\. Enabling real orders is refused/.test(o.text('[data-role="enable-why"]')), o.text('[data-role="enable-why"]')); o.leave();
  const r = pageRig({state: "state_plain", approvals: "appr_dry_green", view: RUN, answers: [true], answer: () => ({live_enabled: true, mode: "live"})}); await r.render();
  assert.ok(!r.q('[data-action="enable"]').disabled); r.eng.state = clone(raw.state_halted);   // a stop appears; the shell has not drawn it yet
  await r.click('[data-action="enable"]');
  assert.strictEqual(r.sent.length, 0); assert.strictEqual(r.asks.length, 0, "no dialog"); assert.ok(STOPPED_ENABLE.test(r.msg("enable")), r.msg("enable"));
  assert.ok(r.q('[data-action="enable"]').disabled, "the card now says what the engine says"); r.leave();
});
check("I1: a stop in the fresh state that appears after the Enable dialog was answered sends nothing", async () => {
  const r = pageRig({state: "state_plain", approvals: "appr_dry_green", view: RUN, answers: [() => { r.eng.state = clone(raw.state_halted); return true; }], answer: () => ({live_enabled: true, mode: "live"})}); await r.render();
  await r.click('[data-action="enable"]');
  assert.strictEqual(r.asks.length, 1); assert.strictEqual(r.sent.length, 0); assert.ok(STOPPED_ENABLE.test(r.msg("enable")), r.msg("enable")); r.leave();
});
check("I1: the Enable dialog says Trading is stopped when only the fresh state says so, and a failed state read does not lock Enable by itself", async () => {
  const O = require(path.join(dir, "pages", "settings-orders.js"));
  const ctx = {state: clone(raw.state_halted), approvals: clone(raw.appr_dry_green), stopView: RUN};
  assert.strictEqual(O.enableModel(ctx).canEnable, false); assert.ok(O.enableSig(O.enableModel(ctx), ctx) !== O.enableSig(O.enableModel(Object.assign({}, ctx, {state: clone(raw.state_plain)})), Object.assign({}, ctx, {state: clone(raw.state_plain)})), "the stop is in the signature");
  assert.ok(O.disableAsk(O.enableModel(ctx), ctx).rows.length >= 1);
  const noState = Object.assign({}, ctx, {state: null}); assert.strictEqual(O.enableModel(noState).canEnable, false, "no state read: Enable is off, whatever the shell says"); assert.strictEqual(O.enableModel(noState).why, O.STATE_OFF);
  assert.strictEqual(O.enableModel(Object.assign({}, ctx, {state: clone(raw.state_plain)})).canEnable, true); assert.strictEqual(O.disableAsk(O.enableModel(noState), noState).confirmLabel, "Back to the practice run");
});
// I3: the guards the first round never pressed
check("I3: the card changed between what was shown and the press's fresh read: no dialog, nothing sent, the card is drawn again with its message (Order mode and Enable)", async () => {
  const r = pageRig({state: "state_plain", answers: [true]}); await r.render(); await r.pickAuto(); r.eng.state = clone(raw.state_real_off); await r.save();
  assert.strictEqual(r.asks.length, 0, "no dialog is opened for a card that is no longer true"); assert.strictEqual(r.sent.length, 0);
  assert.ok(/^Nothing was sent: the engine's settings changed while you looked/.test(r.msg("order")), r.msg("order")); assert.ok(!/practice/i.test(r.text('[data-pick="auto"]')), "redrawn: automatic now says real orders"); r.leave();
  const e = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => ({live_enabled: true, mode: "live"})}); await e.render();
  const was = clone(raw.appr_dry_green); was.scorecard.criteria[0].ok = null; e.eng.approvals = was;   // one criterion is no longer known (the scorecard may still say green)
  assert.strictEqual(e.eng.approvals.scorecard.green, true); await e.click('[data-action="enable"]');
  assert.strictEqual(e.asks.length, 0); assert.strictEqual(e.sent.length, 0); assert.ok(/^Nothing was sent: the engine's settings changed while you looked/.test(e.msg("enable")), e.msg("enable")); e.leave();
});
check("I3: a read that fails after the confirmation sends nothing and says it could not be read after the confirmation (Order mode and Enable)", async () => {
  const r = pageRig({state: "state_real_off", answers: [() => { r.eng.failState = {status: 500, message: "x"}; return true; }]}); await r.render(); await r.pickAuto(); await r.save();
  assert.strictEqual(r.asks.length, 1); assert.strictEqual(r.sent.length, 0); assert.strictEqual(r.msg("order"), "Nothing was sent: The engine's state could not be read, so raising is off. Use Try again."); r.leave();
  const e = pageRig({approvals: "appr_dry_green", answers: [() => { e.eng.failApprovals = {status: 500, message: "x"}; return true; }]}); await e.render(); await e.click('[data-action="enable"]');
  assert.strictEqual(e.asks.length, 1); assert.strictEqual(e.sent.length, 0); assert.ok(/^Nothing was sent: the engine could not be read after the confirmation\./.test(e.msg("enable")), e.msg("enable")); e.leave();
});
check("I3: Enable: what the card showed changing under the dialog (a criterion no longer met or no longer known, with the scorecard still green; the card no longer enable-able) sends nothing", async () => {
  const flips = {"a criterion not known": (a) => { a.scorecard.criteria[0].ok = null; }, "a criterion not met": (a) => { a.scorecard.criteria[0].ok = false; }, "not green": (a) => { a.scorecard.green = false; },
    "real orders already on": (a) => { a.mode = "live"; a.live_enabled = true; }, "automatic trading on": (a) => { a.auto_trade = true; }, "approvals off": (a) => { a.on = false; }};
  for (const [name, flip] of Object.entries(flips)) {
    const r = pageRig({approvals: "appr_dry_green", answers: [() => { flip(r.eng.approvals); return true; }], answer: () => ({live_enabled: true, mode: "live"})}); await r.render(); await r.click('[data-action="enable"]');
    assert.strictEqual(r.asks.length, 1, name); assert.strictEqual(r.sent.length, 0, name + ": nothing sent"); assert.ok(/^Nothing was sent/.test(r.msg("enable")), name + ": " + r.msg("enable")); r.leave();
  }
});
check("I3: card=<id> only ever names one of the ten cards: an unknown, hostile or doubled value focuses nothing and builds no query from it", async () => {
  for (const bad of ["%3Cb%3E", "st-order%22%5D%2C%5Bdata-section%3D%22st-enable", "st-order%22%5D", "evil", "ST-ORDER", "st-order%20", "__proto__", "constructor", "%00", "st-orderx"]) {
    const r = pageRig({hash: "#health?tab=settings&card=" + bad}); const queries = []; const orig = r.root.querySelector;
    r.root.querySelector = function (sel) { queries.push(String(sel)); return orig.call(this, sel); };
    await r.render(); const heads = r.qa("h2[tabindex]").length;
    assert.deepStrictEqual(r.scrolled, [], bad); assert.strictEqual(heads, 0, "nothing was given a focus place: " + bad); assert.ok(!queries.some((q) => /data-section/.test(q) && !/^\[data-section="st-[a-z]+"\]$/.test(q)), bad + ": " + queries.filter((q) => /data-section/.test(q)).join(" | "));
    assert.deepStrictEqual(queries.filter((q) => /data-section/.test(q)), [], "nothing is looked up for " + bad); r.leave();
  }
  const ok = pageRig({hash: "#health?tab=settings&card=st-order&card=evil"}); await ok.render(); assert.ok(ok.scrolled.length <= 1); ok.leave();
});

// minors of the fix round
check("minor: the Enable dialog keeps the model's own Budget row (the engine's figure, Not available when it is missing or damaged, never calculated), and Trading: Stopped when it is", () => {
  const O = require(path.join(dir, "pages", "settings-orders.js")), mk = (ap, st) => { const c = {state: null, approvals: ap, stopView: st || RUN}; return O.enableAsk(O.enableModel(c), c); };
  const green = clone(raw.appr_dry_green);
  assert.deepStrictEqual(mk(green).rows[0], {label: "Budget", value: F.inr(20000)});
  for (const bad of [undefined, null, "x", {}, {budget: null}, {budget: "20000"}, {budget: NaN}]) { const a = clone(green); if (bad === undefined) delete a.budget; else a.budget = bad; const b = mk(a).rows[0]; assert.deepStrictEqual(b, {label: "Budget", value: F.NA}, JSON.stringify(bad)); }
  const big = clone(green); big.budget.budget = 31234; assert.strictEqual(mk(big).rows[0].value, F.inr(31234), "the engine's figure, as given");
  assert.deepStrictEqual(mk(green, STOP).rows.slice(0, 2), [{label: "Trading", value: "Stopped"}, {label: "Budget", value: F.inr(20000)}]);
  assert.strictEqual(mk(green).typed, "ENABLE");
});
check("minor: the dialogs say 'saved file or running engine' where the value counts both; the model's note says the same", () => {
  const m = M.orderMode(clone(raw.state_real_off), RUN, undefined); assert.ok(/^Real Groww orders are switched on in the saved settings or the running engine\./.test(m.note), m.note);
});
const focused = (r) => r.dom.doc.activeElement;
check("minor: after a dialog closes the focus goes to the opener when it is usable, else to the card's heading (never left on the body); with no dialog it is not moved", async () => {
  const cancel = pageRig({state: "state_plain", answers: [false]}); await cancel.render(); await cancel.pickAuto(); await cancel.save();
  assert.ok(focused(cancel) === cancel.q('[data-action="order-save"]'), "cancelled: the opener, still usable"); cancel.leave();
  const ok = pageRig({state: "state_plain", answers: [true]}); await ok.render(); await ok.pickAuto(); await ok.save();
  assert.ok(ok.q('[data-action="order-save"]').disabled, "saved: nothing left to save"); const h = ok.q('[data-section="st-order"] h2');
  assert.ok(focused(ok) === h, "saved: the heading"); assert.strictEqual(h.getAttribute("tabindex"), "-1"); ok.leave();
  const en = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => { en.eng.approvals = clone(raw.appr_live); return {live_enabled: true, mode: "live"}; }}); await en.render(); await en.click('[data-action="enable"]');
  assert.ok(focused(en) === en.q('[data-section="st-enable"] h2'), "enabled: Enable is off now, so the heading"); en.leave();
  const ref = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => ({__fail: {status: 400, message: raw.enable_not_green.body.error, needsWord: null}})}); await ref.render(); await ref.click('[data-action="enable"]');
  assert.ok(focused(ref) === ref.q('[data-action="enable"]'), "refused: Enable is still usable"); ref.leave();
  const back = pageRig({approvals: "appr_live", answers: [true], answer: () => { back.eng.approvals = clone(raw.appr_dry_green); return {live_enabled: false, mode: "dry"}; }}); await back.render(); await back.click('[data-action="disable"]');
  assert.ok(focused(back) === back.q('[data-section="st-enable"] h2'), "back to practice: that button is hidden now"); back.leave();
  const none = pageRig({state: "state_auto_mixed"}); await none.render(); await none.pickRecommend(); const before = focused(none); await none.save(); assert.strictEqual(none.asks.length, 0); assert.ok(focused(none) === before, "no dialog: focus not moved"); none.leave();
  const stopped = pageRig({state: "state_real_off", answers: [() => { stopped.eng.state = clone(raw.state_halted); stopped.eng.view = STOP; return true; }]}); await stopped.render(); await stopped.pickAuto(); await stopped.save();
  assert.ok(focused(stopped) !== stopped.dom.doc.body, "a refused press after the dialog does not leave the focus on the body"); stopped.leave();
});

check("N1: the Budget the Enable dialog showed changing under the dialog sends nothing (what was shown is what is compared)", async () => {
  const r = pageRig({approvals: "appr_dry_green", answers: [() => { r.eng.approvals.budget.budget = 987654; return true; }], answer: () => ({live_enabled: true, mode: "live"})}); await r.render();
  await r.click('[data-action="enable"]');
  assert.strictEqual(r.asks.length, 1, "the dialog was shown"); assert.strictEqual(r.sent.length, 0, "nothing sent"); assert.ok(/Nothing was sent/.test(r.msg("enable")), r.msg("enable")); r.leave();
  const same = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => ({live_enabled: true, mode: "live"})}); await same.render(); await same.click('[data-action="enable"]');
  assert.strictEqual(same.sent.length, 1, "an unchanged budget still sends once"); same.leave();
});
check("C1 hardening: two pages alive on one service, both dialogs open, both confirmed: one request, and the second says nothing was sent", async () => {
  const r = pageRig({approvals: "appr_dry_green", answer: () => ({live_enabled: true, mode: "live"})}); r.held.ask = {}; r.held.send = {}; await r.render();
  await r.click('[data-action="enable"]'); const relA = r.held.ask.release;
  const root2 = r.dom.doc.createElement("main"); r.dom.doc.body.appendChild(root2); const B = SettingsPage.create(r.deps); B.render(root2); await settle();
  root2.querySelector('[data-action="enable"]').click(); await settle(); const relB = r.held.ask.release;
  assert.strictEqual(r.asks.length, 2, "both dialogs open (the case the hardening is for)");
  r.held.ask = null; relA(true); await settle(); relB(true); await settle();
  assert.strictEqual(r.sent.length, 1, "one request");
  const rel = r.held.send.release; r.held.send = null; rel(); await settle(); assert.strictEqual(r.sent.length, 1, "still one"); r.leave(); B.leave();
});
check("C1: while one card's request is out, the other card is off and says why", async () => {
  const r = pageRig({state: "state_plain", approvals: "appr_dry_green", answers: [true, true]}); r.held.send = {}; await r.render(); await r.pickAuto(); await r.save();
  const rel = r.held.send.release; r.held.send = null; await r.reopen();
  assert.ok(r.q('[data-action="enable"]').disabled); assert.strictEqual(r.msg("enable"), "Another change is still being sent. Wait for the answer.");
  rel(); await settle(); assert.ok(!r.q('[data-action="enable"]').disabled, "free after"); assert.notStrictEqual(r.msg("enable"), "Another change is still being sent. Wait for the answer."); r.leave();
});

// ================ task 16: the budget and per-order limit card ======================================================================================================================================
const BUDGET = '[data-section="st-budget"]', BOX = '[data-field="budget"]', PBOX = '[data-field="pct"]', BSAVE = '[data-action="budget-save"]', PSAVE = '[data-action="max-save"]', BCANCEL = '[data-action="budget-cancel"]', PCANCEL = '[data-action="max-cancel"]';
const WAIT_OTHER = "Another change is still being sent. Wait for the answer.";
const typeIn = async (r, sel, t) => { r.q(sel).type(t); await settle(); };
const body = (k) => raw[k].body;   // an engine answer, as the service hands it to the page
const answerBy = (map) => (p) => (map[p] ? map[p] : raw.budget_lower.body);
check("T16 page: the card is built, in its place, with two empty boxes (text, numeric keypad), each with its own Save; the engine's figures are beside them; the other cards are built", async () => {
  const r = pageRig({approvals: "appr_in_use"}); await r.render();
  assert.deepStrictEqual(r.qa("section").map((x) => x.getAttribute("data-section")), ["st-order", "st-enable", "st-budget", "st-safeguards", "st-alerts", "st-watch", "st-emails", "st-tools", "st-appearance", "st-readonly"]);
  assert.ok(!/built in a later step/.test(r.text(BUDGET)), "built"); assert.ok(!/built in a later step/.test(r.text('[data-section="st-tools"]')));
  const boxes = r.qa(BUDGET + " input"); assert.strictEqual(boxes.length, 2); assert.strictEqual(r.qa("form, iframe, script, img, a").length, 0);
  for (const b of boxes) { assert.strictEqual(b.getAttribute("type"), "text"); assert.strictEqual(b.value, ""); assert.strictEqual(b.getAttribute("placeholder"), null); assert.strictEqual(b.getAttribute("value"), null); assert.strictEqual(b.getAttribute("autocomplete"), "off"); }
  assert.strictEqual(r.q(BOX).getAttribute("inputmode"), "numeric"); assert.strictEqual(r.q(PBOX).getAttribute("inputmode"), "decimal");
  assert.ok(r.q('label[for="' + r.q(BOX).getAttribute("id") + '"]') && r.q('label[for="' + r.q(PBOX).getAttribute("id") + '"]'), "each box has its label");
  assert.strictEqual(r.text('[data-role="budget-line"]'), "At work ₹4,500 of a ₹20,000 budget · ₹15,500 not yet used · one order at most ₹1,000 (5%)");
  assert.ok(/₹20,000/.test(r.text('[data-role="budget-now"]')) && /5%/.test(r.text('[data-role="pct-now"]')), "the engine's figure beside each box");
  assert.ok(r.q(BSAVE) && r.q(PSAVE) && r.q(BSAVE) !== r.q(PSAVE)); assert.ok(r.q(BSAVE).disabled && r.q(PSAVE).disabled, "off until there is something to save");
  assert.ok(r.q(BCANCEL).hasAttribute("hidden") && r.q(PCANCEL).hasAttribute("hidden"), "no waiting raise, no cancel button");
  assert.strictEqual(r.sent.length, 0); r.leave();
});
check("T16 page: a figure the engine did not send reads Not available (nothing is worked out from the others), and a damaged budget file shows the engine's words and keeps both Saves off", async () => {
  const no = pageRig({approvals: "appr_in_use"}); delete no.eng.approvals.remaining; delete no.eng.approvals.used; await no.render();
  assert.strictEqual(no.text('[data-role="budget-line"]'), "At work Not available of a ₹20,000 budget · Not available not yet used · one order at most ₹1,000 (5%)"); no.leave();
  const d = pageRig({approvals: "appr_damaged_budget"}); await d.render(); await typeIn(d, BOX, "5000"); await typeIn(d, PBOX, "2");
  assert.ok(d.q(BSAVE).disabled && d.q(PSAVE).disabled); assert.ok(d.text(BUDGET).includes(raw.appr_damaged_budget.buys_off), "the engine's own words are shown");
  assert.ok(d.text('[data-role="budget-why"]').startsWith("The budget file could not be read")); assert.strictEqual(d.text('[data-role="budget-line"]'), "", "no figure is drawn from a damaged file");
  const split = pageRig({approvals: "appr_dry_green"}); split.eng.approvals.buys_off = "Buys are off for another reason (invented)."; await split.render(); assert.strictEqual(split.text('[data-role="budget-buysoff"]'), "Buys are off for another reason (invented)."); split.leave();
  d.q(BSAVE).fire("click"); d.q(PSAVE).fire("click"); await settle(); assert.strictEqual(d.sent.length, 0); assert.strictEqual(d.asks.length, 0); d.leave();
  const o = pageRig({approvals: "appr_damaged_offers"}); await o.render(); assert.strictEqual(o.text('[data-role="budget-approvalserror"]'), raw.appr_damaged_offers.approvals_error); o.leave();
  const off = pageRig({approvals: "appr_off"}); await off.render(); assert.strictEqual(off.text('[data-role="budget-why"]'), M.OFF_LINE); assert.ok(off.q(BSAVE).disabled); off.leave();
});
check("T16 page: '1,00,000' typed in the budget box is a raise of 20,000: the RAISE dialog (empty box, the engine's words), then exactly one budget with confirm RAISE and only the budget", async () => {
  const r = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => body("budget_raise_ok")}); await r.render();
  await typeIn(r, BOX, "1,00,000"); await typeIn(r, PBOX, "9"); assert.ok(!r.q(BSAVE).disabled); await r.click(BSAVE);
  assert.strictEqual(r.asks.length, 1); const d = r.asks[0]; hasKeys(d, ["title", "body", "rows", "typed", "confirmLabel"]);
  assert.strictEqual(d.title, "Raise the budget?"); assert.strictEqual(d.typed, "RAISE"); assert.strictEqual(d.body, "The most real money approved orders may have at work at once rises to ₹1,00,000. It takes effect 10 minutes after you confirm.");
  assert.deepStrictEqual(d.rows, [{label: "Now", value: "₹20,000"}, {label: "New budget", value: "₹1,00,000"}]); assert.strictEqual(d.confirmLabel, "Raise the budget");
  assert.strictEqual(r.sent.length, 1); assert.deepStrictEqual(r.sent[0], {path: "/api/approvals/budget", body: {budget: 100000, confirm: "RAISE"}});
  assert.strictEqual(r.msg("budget"), "The raise is waiting and takes effect at 11:10 IST.");   // the engine's own time
  r.leave();
});
check("T16 page: a lowering needs one plain confirmation (no word), and is sent without RAISE; 'Cancel' in the dialog sends nothing; the engine's reply is said", async () => {
  const r = pageRig({approvals: "appr_dry_green", answers: [false, true], answer: () => body("budget_lower")}); await r.render();
  await typeIn(r, BOX, "10,000"); await r.click(BSAVE);
  const d = r.asks[0]; assert.strictEqual(d.title, "Lower the budget?"); assert.strictEqual(d.typed, null); assert.strictEqual(d.body, "The most real money approved orders may have at work at once becomes ₹10,000. It takes effect at once.");
  assert.deepStrictEqual(d.rows, [{label: "Now", value: "₹20,000"}, {label: "New budget", value: "₹10,000"}]); assert.strictEqual(r.sent.length, 0, "answered no: nothing sent"); assert.strictEqual(r.msg("budget"), "Nothing was sent.");
  await r.click(BSAVE); assert.deepStrictEqual(r.sent.map((x) => [x.path, x.body]), [["/api/approvals/budget", {budget: 10000}]]); assert.strictEqual(r.msg("budget"), "Saved. The new limit applies now."); r.leave();
});
check("T16 page: the per-order Save sends only the per-order limit (a raise: RAISE, as the budget's; a lowering: plain), the budget Save never sends it, and the two never share one request", async () => {
  const r = pageRig({approvals: "appr_dry_green", answers: [true, true], answer: answerBy({"/api/approvals/max-order": body("max_raise_ok")})}); await r.render();
  await typeIn(r, BOX, "30000"); await typeIn(r, PBOX, "8"); await r.click(PSAVE);
  const d = r.asks[0]; assert.strictEqual(d.title, "Raise the per-order limit?"); assert.strictEqual(d.typed, "RAISE"); assert.strictEqual(d.body, "One order may then be up to 8% of the budget. It takes effect 10 minutes after you confirm.");
  assert.deepStrictEqual(d.rows, [{label: "Now", value: "5%"}, {label: "New limit", value: "8%"}]);
  assert.deepStrictEqual(r.sent.map((x) => [x.path, x.body]), [["/api/approvals/max-order", {pct: 8, confirm: "RAISE"}]]); assert.strictEqual(r.msg("budget"), "The raise is waiting and takes effect at 11:10 IST.");
  await r.click(BSAVE); assert.deepStrictEqual(r.sent.map((x) => [x.path, x.body]), [["/api/approvals/max-order", {pct: 8, confirm: "RAISE"}], ["/api/approvals/budget", {budget: 30000, confirm: "RAISE"}]]);
  r.leave();
  const low = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => body("max_ok")}); await low.render(); await typeIn(low, PBOX, "2"); await typeIn(low, BOX, "5000"); await low.click(PSAVE);
  assert.strictEqual(low.asks[0].title, "Lower the per-order limit?"); assert.strictEqual(low.asks[0].typed, null); assert.deepStrictEqual(low.sent.map((x) => x.body), [{pct: 2}]); low.leave();
});
check("T16 page: boxes are checked in plain words before anything opens: whole rupees only, the engine's top for one order, the current value is not a change; Save stays off and nothing is sent", async () => {
  const r = pageRig({approvals: "appr_dry_green"}); await r.render();
  const bad = [[BOX, "1.5", "Enter whole rupees, for example 1,00,000."], [BOX, "abc", "Enter whole rupees, for example 1,00,000."], [BOX, "1,00,00", "Enter whole rupees, for example 1,00,000."], [BOX, "0", "Enter whole rupees, for example 1,00,000."],
    [BOX, "-5", "Enter whole rupees, for example 1,00,000."], [BOX, "₹5000", "Enter whole rupees, for example 1,00,000."], [BOX, "1e5", "Enter whole rupees, for example 1,00,000."], [BOX, "20000", "That is the current limit."],
    [PBOX, "25", "The most the engine allows is 20% of the budget."], [PBOX, "0", "Enter a percent above 0, for example 2.5."], [PBOX, "2,5", "Enter a percent above 0, for example 2.5."], [PBOX, "5", "That is the current limit."]];
  for (const [sel, t, why] of bad) {
    await typeIn(r, sel, t); const save = sel === BOX ? BSAVE : PSAVE, line = sel === BOX ? '[data-role="budget-check"]' : '[data-role="pct-check"]';
    assert.ok(r.q(save).disabled, t + " keeps Save off"); assert.strictEqual(r.text(line), why, t); r.q(save).fire("click"); await settle();
    await typeIn(r, sel, "");
  }
  assert.strictEqual(r.sent.length, 0); assert.strictEqual(r.asks.length, 0); r.leave();
});
check("T16 page: max_over_20 (the engine refuses a limit the page let through) is shown in the engine's own words, nothing is sent again", async () => {
  const r = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => ({__fail: {status: 400, message: raw.max_over_20.body.error, needsWord: null}})}); await r.render();
  await typeIn(r, PBOX, "19"); await r.click(PSAVE); assert.strictEqual(r.msg("budget"), raw.max_over_20.body.error); assert.strictEqual(r.sent.length, 1); assert.ok(r.toasts.some((t) => t.text === raw.max_over_20.body.error)); r.leave();
});
check("T16 page: a needs-the-word answer (the engine saw a raise where the page saw a lowering) is said plainly, never auto-resent, and the page does not send the word by itself", async () => {
  const r = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => ({__fail: {status: 400, message: raw.budget_raise_no_word.body.error, needsWord: null}})}); await r.render();
  await typeIn(r, BOX, "10000"); await r.click(BSAVE); assert.strictEqual(r.msg("budget"), "The engine says this is a raise now. Nothing was changed. The card shows what the engine says now; enter the figure again if you still want it."); await settle(); assert.strictEqual(r.sent.length, 1, "one request, no second");
  assert.deepStrictEqual(r.sent[0].body, {budget: 10000}, "a lowering never carried the word"); r.leave();
});
check("T16 page: a waiting raise is told with the engine's time and can be cancelled (budget: one budget at the current figure after a plain confirmation; per-order: the same); the other limit's raise is untouched", async () => {
  const r = pageRig({approvals: "appr_pending_raise", answers: [true, true], answer: () => body("budget_lower")}); await r.render();
  assert.strictEqual(r.text('[data-role="budget-pending"]'), "Raise to ₹90,000 takes effect at 11:08 IST."); assert.strictEqual(r.text('[data-role="max-pending"]'), "Raise of the per-order limit to 8% takes effect at 11:09 IST.");
  assert.ok(!r.q(BCANCEL).hasAttribute("hidden") && !r.q(PCANCEL).hasAttribute("hidden")); assert.strictEqual(r.q(BCANCEL).textContent, "Cancel the waiting raise");
  await r.click(BCANCEL); const d = r.asks[0]; assert.strictEqual(d.typed, null); assert.strictEqual(d.title, "Cancel the waiting raise?"); assert.ok(d.body.includes("₹20,000"));
  assert.deepStrictEqual(d.rows, [{label: "Waiting raise", value: "Raise to ₹90,000 takes effect at 11:08 IST."}]);
  assert.deepStrictEqual(r.sent.map((x) => [x.path, x.body]), [["/api/approvals/budget", {budget: 20000}]]);
  await r.click(PCANCEL); assert.strictEqual(r.asks[1].title, "Cancel the waiting raise?"); assert.deepStrictEqual(r.sent[1], {path: "/api/approvals/max-order", body: {pct: 5}}); r.leave();
});
check("T16 page: a per-order Save cannot cancel a waiting budget raise, and a budget Save cannot cancel a waiting per-order raise (each request carries only its own key)", async () => {
  const r = pageRig({approvals: "appr_pending_raise", answers: [true, true], answer: () => body("max_ok")}); await r.render();
  await typeIn(r, PBOX, "2"); await r.click(PSAVE); await typeIn(r, BOX, "10000"); await r.click(BSAVE);
  assert.deepStrictEqual(r.sent.map((x) => [x.path, Object.keys(x.body)]), [["/api/approvals/max-order", ["pct"]], ["/api/approvals/budget", ["budget"]]]); r.leave();
});
check("T16 page: stopped: raising either limit is off with the engine's reason, lowering and cancelling work, a waiting raise shows the engine's own cancellation note (state and shell both counted)", async () => {
  const r = pageRig({state: "state_halted", approvals: "appr_halted_cancelled", answers: [true], answer: () => body("budget_lower_halted")}); await r.render();
  assert.strictEqual(r.text('[data-role="budget-notes"]'), raw.appr_halted_cancelled.budget.raise_cancelled_note); assert.ok(r.q(BCANCEL).hasAttribute("hidden"), "the engine already cancelled it");
  assert.strictEqual(r.text('[data-role="budget-lock"]'), "Trading is stopped. Raising the budget or the per-order limit is refused until it is released on the server.", "one sentence for both limits");
  await typeIn(r, BOX, "30000"); assert.strictEqual(r.text('[data-role="budget-lock"]'), "", "once typed, the check under the box says it (the stop sentence is on the card once)");
  assert.strictEqual((r.text(BUDGET).match(/Trading is stopped\./g) || []).length, 1, "the stop sentence once: " + r.text(BUDGET)); assert.ok(r.q(BSAVE).disabled); assert.strictEqual(r.text('[data-role="budget-check"]'), "Trading is stopped. Raising the budget is refused until it is released on the server.");
  await typeIn(r, PBOX, "8"); assert.ok(r.q(PSAVE).disabled); assert.strictEqual(r.text('[data-role="pct-check"]'), "Trading is stopped. Raising the per-order limit is refused until it is released on the server.");
  r.q(BSAVE).fire("click"); r.q(PSAVE).fire("click"); await settle(); assert.strictEqual(r.sent.length, 0, "no raise is sent while stopped");
  await typeIn(r, BOX, "10000"); assert.ok(!r.q(BSAVE).disabled, "a lowering is allowed"); await r.click(BSAVE); assert.deepStrictEqual(r.sent.map((x) => x.body), [{budget: 10000}]); r.leave();
  const c = pageRig({state: "state_halted", approvals: "appr_pending_raise", answers: [true], answer: () => body("budget_lower_halted")}); await c.render();
  assert.ok(!c.q(BCANCEL).hasAttribute("hidden") && !c.q(BCANCEL).disabled, "cancelling works while stopped"); await c.click(BCANCEL); assert.deepStrictEqual(c.sent.map((x) => x.body), [{budget: 20000}]); c.leave();
});
check("T16 page: the shell says running but the fresh state says stopped (and the other way round): raising is off either way; a stop that appears is counted before the dialog and after it", async () => {
  const a = pageRig({state: "state_halted", approvals: "appr_dry_green", view: RUN}); await a.render(); await typeIn(a, BOX, "30000"); assert.ok(a.q(BSAVE).disabled && /Trading is stopped/.test(a.text('[data-role="budget-check"]'))); a.leave();
  const b = pageRig({state: "state_plain", approvals: "appr_dry_green", view: STOP}); await b.render(); await typeIn(b, PBOX, "8"); assert.ok(b.q(PSAVE).disabled && /Trading is stopped/.test(b.text('[data-role="pct-check"]'))); b.leave();
  const u = pageRig({state: "state_plain", approvals: "appr_dry_green", view: UNK}); await u.render(); await typeIn(u, BOX, "30000"); assert.ok(u.q(BSAVE).disabled && /header shows that trading is not stopped/.test(u.text('[data-role="budget-check"]'))); await typeIn(u, BOX, "10000"); assert.ok(!u.q(BSAVE).disabled, "a lowering is still allowed"); u.leave();
  const nos = pageRig({state: "state_plain", approvals: "appr_dry_green", view: RUN}); await nos.render(); delete nos.eng.state.halt; await typeIn(nos, BOX, "1"); await nos.click(BSAVE);   // (the fresh read has no stop field: not known)
  const r = pageRig({state: "state_plain", approvals: "appr_dry_green", view: RUN, answers: [true], answer: () => body("budget_raise_ok")}); await r.render(); await typeIn(r, BOX, "30000"); r.eng.state = clone(raw.state_halted);
  await r.click(BSAVE); assert.strictEqual(r.asks.length, 0, "stopped before the dialog: none"); assert.strictEqual(r.sent.length, 0); assert.ok(/Nothing was sent: Trading is stopped\. Raising the budget is refused/.test(r.msg("budget")), r.msg("budget"));
  const q = pageRig({state: "state_plain", approvals: "appr_dry_green", view: RUN, answers: [() => { q.eng.state = clone(raw.state_halted); return true; }], answer: () => body("budget_raise_ok")}); await q.render(); await typeIn(q, BOX, "30000");
  await q.click(BSAVE); assert.strictEqual(q.asks.length, 1); assert.strictEqual(q.sent.length, 0, "stopped under the dialog: nothing sent"); a.leave(); r.leave(); q.leave(); nos.leave();
});
// what the card or its dialog shows, changing under the dialog: nothing is sent (each one proven to change what is shown, and a control that changes nothing sends once)
const UNDER = {
  "the budget": (e) => { e.approvals.budget.budget = 25000; }, "the money at work": (e) => { e.approvals.used = 100; }, "the money free": (e) => { e.approvals.remaining = 100; },
  "the budget by less than the card can show": (e) => { e.approvals.budget.budget = 20000.004; }, "the money at work by less than the card can show": (e) => { e.approvals.used = 0.004; },
  "the per-order percent": (e) => { e.approvals.budget.max_order_pct = 6; }, "the per-order figure": (e) => { e.approvals.budget.max_order = 1200; },
  "a waiting budget raise appears": (e) => { e.approvals.budget.pending_raise = {amount: 50000, effective_at: "2026-12-15T11:30:00+05:30"}; },
  "a waiting per-order raise appears": (e) => { e.approvals.budget.pending_max_order_raise = {pct: 9, effective_at: "2026-12-15T11:30:00+05:30", max_order: 1800}; },
  "a cancellation note": (e) => { e.approvals.budget.raise_cancelled_note = "A waiting raise was cancelled (invented)."; }, "a per-order cancellation note": (e) => { e.approvals.budget.max_order_raise_cancelled_note = "A per-order raise was cancelled (invented)."; },
  "a per-order note": (e) => { e.approvals.budget.max_order_raise_note = "A per-order raise took effect (invented)."; },
  "buys are off": (e) => { e.approvals.buys_off = "Buys are off (invented)."; }, "the approvals error": (e) => { e.approvals.approvals_error = "The approvals file could not be read (invented)."; },
  "the shell's view of the stop": (e) => { e.view = STOP; }, "the fresh state's stop": (e) => { e.state = clone(raw.state_halted); e.view = RUN; }, "approvals switched off": (e) => { e.approvals = clone(raw.appr_off); }
};
const UNDER_PENDING = {"the waiting raise's time": (e) => { e.approvals.budget.pending_raise.effective_at = "2026-12-15T11:40:00+05:30"; }, "the waiting raise's amount": (e) => { e.approvals.budget.pending_raise.amount = 95000; },
  "the waiting per-order raise's time": (e) => { e.approvals.budget.pending_max_order_raise.effective_at = "2026-12-15T11:41:00+05:30"; }, "the raise is gone": (e) => { e.approvals.budget.pending_raise = null; }};
const PRESS = {
  "budget raise": {approvals: "appr_dry_green", type: [BOX, "30000"], save: BSAVE}, "budget lowering": {approvals: "appr_dry_green", type: [BOX, "10000"], save: BSAVE},
  "per-order raise": {approvals: "appr_dry_green", type: [PBOX, "8"], save: PSAVE}, "per-order lowering": {approvals: "appr_dry_green", type: [PBOX, "2"], save: PSAVE}
};
check("T16 page: anything the card or its dialog shows changing while the dialog is open sends nothing and redraws the card with a plain message (every field, every press)", async () => {
  for (const [pname, P] of Object.entries(PRESS)) {
    const ctl = pageRig({approvals: P.approvals, answers: [true], answer: () => body("budget_lower")}); await ctl.render(); await typeIn(ctl, P.type[0], P.type[1]); await ctl.click(P.save); assert.strictEqual(ctl.sent.length, 1, pname + ": untouched sends once"); ctl.leave();
    for (const [what, mut] of Object.entries(UNDER)) {
      const r = pageRig({approvals: P.approvals, view: RUN, answers: [() => { mut(r.eng); return true; }], answer: () => body("budget_lower")}); await r.render(); await typeIn(r, P.type[0], P.type[1]);
      await r.click(P.save); assert.strictEqual(r.sent.length, 0, pname + ": " + what); assert.strictEqual(r.asks.length, 1, pname + ": the dialog was shown (" + what + ")"); assert.ok(/^Nothing was sent/.test(r.msg("budget")), pname + " " + what + ": " + r.msg("budget")); r.leave();
    }
  }
  for (const [pname, sel] of [["budget cancel", BCANCEL], ["per-order cancel", PCANCEL]]) for (const [what, mut] of Object.entries(Object.assign({}, UNDER, UNDER_PENDING))) {
    const r = pageRig({approvals: "appr_pending_raise", view: RUN, answers: [() => { mut(r.eng); return true; }], answer: () => body("budget_lower")}); await r.render();
    await r.click(sel); assert.strictEqual(r.sent.length, 0, pname + ": " + what); r.leave();
  }
}, 120000);
check("T16 page: the typed amount changing under the dialog sends nothing (what was typed is what is compared)", async () => {
  for (const [sel, first, then, save] of [[BOX, "30000", "40000", BSAVE], [PBOX, "8", "9", PSAVE], [BOX, "30000", "", BSAVE], [BOX, "30000", "abc", BSAVE]]) {
    const r = pageRig({approvals: "appr_dry_green", answers: [() => { r.q(sel).type(then); return true; }], answer: () => body("budget_raise_ok")}); await r.render(); await typeIn(r, sel, first); await r.click(save); assert.strictEqual(r.sent.length, 0, then); r.leave();
  }
});
check("T16 page: the card changing between what was shown and the press's own fresh read opens no dialog, sends nothing, and shows what the engine says now", async () => {
  for (const [what, mut] of Object.entries({"the budget": (e) => { e.approvals.budget.budget = 25000; }, "used": (e) => { e.approvals.used = 10; }, "a raise waiting": (e) => { e.approvals.budget.pending_raise = {amount: 50000, effective_at: "2026-12-15T11:30:00+05:30"}; }})) {
    const r = pageRig({approvals: "appr_dry_green", answers: [true]}); await r.render(); await typeIn(r, BOX, "30000"); mut(r.eng); await r.click(BSAVE);
    assert.strictEqual(r.asks.length, 0, what); assert.strictEqual(r.sent.length, 0, what); assert.ok(/^Nothing was sent/.test(r.msg("budget")), r.msg("budget")); r.leave();
  }
});
check("T16 page: one request at a time: leaving and coming back while the budget request is out keeps every control of the card off with the reason, the other cards say another change is being sent, the late answer is said once", async () => {
  const r = pageRig({state: "state_plain", approvals: "appr_dry_green", answers: [true, true, true], answer: () => body("budget_lower")}); r.held.send = {}; await r.render(); await typeIn(r, BOX, "10000"); await r.click(BSAVE);
  assert.strictEqual(r.sent.length, 1); assert.strictEqual(r.msg("order"), WAIT_OTHER, "the other cards say why, on this page too"); assert.strictEqual(r.msg("enable"), WAIT_OTHER); assert.ok(r.q(BSAVE).disabled && r.q(PSAVE).disabled && r.q('[data-action="enable"]').disabled);
  const rel = r.held.send.release; r.held.send = null; await r.reopen();
  for (const sel of [BSAVE, PSAVE, BCANCEL, PCANCEL]) assert.ok(r.q(sel).disabled || r.q(sel).hasAttribute("hidden"), sel + " is off in the new page"); assert.strictEqual(r.msg("budget"), WAIT); assert.strictEqual(r.msg("order"), WAIT_OTHER); assert.strictEqual(r.msg("enable"), WAIT_OTHER);
  assert.ok(r.q('[data-pick="auto"]').disabled && r.q('[data-action="order-save"]').disabled && r.q('[data-action="enable"]').disabled);
  await typeIn(r, BOX, "9000"); await typeIn(r, PBOX, "2"); r.q(BSAVE).fire("click"); r.q(PSAVE).fire("click"); r.q('[data-action="enable"]').fire("click"); await settle(); assert.strictEqual(r.sent.length, 1, "nothing is sent meanwhile"); assert.strictEqual(r.asks.length, 1, "and no second dialog opens");
  rel(); await settle(); assert.strictEqual(r.toasts.filter((t) => t.text === "Saved. The new limit applies now.").length, 1, "said once"); assert.strictEqual(r.sent.length, 1); assert.strictEqual(r.msg("budget"), "Saved. The new limit applies now.");
  assert.notStrictEqual(r.msg("order"), WAIT_OTHER); assert.notStrictEqual(r.msg("enable"), WAIT_OTHER); assert.ok(!r.q('[data-action="enable"]').disabled);
  await typeIn(r, PBOX, "2"); assert.ok(!r.q(PSAVE).disabled); r.leave();
});
check("T16 page: while another card's request is out the budget card is off and says why (and is free again after); every one of the four budget presses is one mark: a cancel out blocks both Saves", async () => {
  const r = pageRig({state: "state_plain", approvals: "appr_pending_raise", answers: [true, true], answer: () => body("budget_lower")}); r.held.send = {}; await r.render(); await r.pickAuto(); await r.save();   // (an Order mode save: out)
  const relOrder = r.held.send.release; r.held.send = null; await r.reopen(); await typeIn(r, BOX, "10000");
  assert.strictEqual(r.msg("budget"), WAIT_OTHER); assert.ok(r.q(BSAVE).disabled && r.q(BCANCEL).disabled && r.q(PCANCEL).disabled); r.q(BSAVE).fire("click"); r.q(BCANCEL).fire("click"); await settle(); assert.strictEqual(r.sent.length, 1);
  relOrder(); await settle(); assert.notStrictEqual(r.msg("budget"), WAIT_OTHER); assert.ok(!r.q(BSAVE).disabled); r.leave();
  const c = pageRig({state: "state_plain", approvals: "appr_pending_raise", answers: [true, true]}); c.held.send = {}; await c.render(); await c.click(BCANCEL); const rel = c.held.send.release; c.held.send = null; await typeIn(c, BOX, "10000"); await typeIn(c, PBOX, "2");
  assert.ok(c.q(BSAVE).disabled && c.q(PSAVE).disabled && c.q(PCANCEL).disabled, "one cancel out: every control of the card is off"); await c.reopen(); await typeIn(c, BOX, "10000"); assert.ok(c.q(BSAVE).disabled); rel(); await settle(); assert.strictEqual(c.sent.length, 1); c.leave();
});
check("T16 page: a failed late answer, an exception while the answer is shown, and an exception while the card is built after the confirmation all clear the controls of the budget card and never send again", async () => {
  const f = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => ({__fail: {status: 500, message: "The engine broke (invented).", needsWord: null}})}); await f.render(); await typeIn(f, BOX, "10000"); await f.click(BSAVE);
  assert.strictEqual(f.sent.length, 1); assert.ok(/The engine broke \(invented\)\./.test(f.msg("budget"))); await typeIn(f, BOX, "9000"); assert.ok(!f.q(BSAVE).disabled, "usable again"); f.leave();
  const t = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => body("budget_lower")}); t.deps.Model = Object.assign({}, M, {outcome: () => { throw new Error("outcome broke"); }}); t.page = SettingsPage.create(t.deps); await t.render();
  await typeIn(t, BOX, "10000"); await t.click(BSAVE); assert.strictEqual(t.sent.length, 1); assert.ok(/could not be shown/.test(t.msg("budget")), t.msg("budget")); await typeIn(t, BOX, "9000"); assert.ok(!t.q(BSAVE).disabled); t.leave();
});
check("T16 page: the RAISE dialog is the real one: its box starts empty, only the exact word confirms, Stop is inside, and the word is nowhere afterwards; a raise answered by anything else sends nothing", async () => {
  const dom = createDom(); const proto = dom.El.prototype; proto.showModal = function () { this.open = true; }; proto.close = function () { this.open = false; }; global.document = dom.doc;
  try {
    const Dialog = require(path.join(dir, "components", "confirmation-dialog.js")); let stops = 0; Dialog.setEmergency({available: () => true, run: () => { stops++; }});
    const r = pageRig({approvals: "appr_dry_green", answer: () => body("budget_raise_ok")}); r.deps.ask = (o) => { r.asks.push(o); return Dialog.open(o); };
    await r.render(); r.q(BOX).type("30000"); await settle(); r.q(BSAVE).click(); await settle();
    const input = dom.doc.querySelector("input"), confirm = dom.doc.querySelector(".dialog-confirm");
    assert.ok(input && input.value === "" && input.getAttribute("placeholder") === null, "empty box"); assert.ok(confirm.disabled); assert.ok(dom.doc.querySelector(".dialog-stop"), "Stop inside");
    for (const w of ["raise", "RAISE ", " RAISE", "Raise", "RAIS"]) { input.type(w); assert.ok(confirm.disabled, w); }
    assert.strictEqual(r.sent.length, 0); input.type("RAISE"); assert.ok(!confirm.disabled); confirm.click(); await settle();
    assert.deepStrictEqual(r.sent.map((x) => x.body), [{budget: 30000, confirm: "RAISE"}]); assert.strictEqual(dom.doc.querySelectorAll("dialog").length, 0);
    assert.strictEqual(r.root.querySelectorAll('[data-section="st-budget"] input').length, 2); assert.ok(r.qa("input").every((i) => !/RAISE/.test(i.value)), "the word is in no box of the page"); r.leave();
  } finally { delete global.document; delete proto.showModal; delete proto.close; }
});
check("T16 page: engine texts in the card (notes, a waiting raise, buys_off, the error) are shown as text only; hostile markup draws nothing", async () => {
  const r = pageRig({approvals: "appr_pending_raise"}); const b = r.eng.approvals.budget; b.raise_cancelled_note = MARKUP; b.max_order_raise_note = MARKUP; r.eng.approvals.buys_off = MARKUP; r.eng.approvals.approvals_error = MARKUP; await r.render();
  assert.ok(r.text(BUDGET).includes(MARKUP)); assert.strictEqual(r.qa(BUDGET + " img").length, 0); assert.strictEqual(r.qa("img, script, iframe").length, 0); assert.strictEqual(r.qa(BUDGET + " input").length, 2); r.leave();
});
check("T16 page: focus returns to the Save that was pressed after its dialog ends, else to the card's heading; a card that sends nothing does not move it", async () => {
  const r = pageRig({approvals: "appr_dry_green", answers: [false, true], answer: () => body("budget_lower")}); await r.render(); await typeIn(r, BOX, "10000");
  r.q(BSAVE).focus(); await r.click(BSAVE); assert.strictEqual(r.dom.doc.activeElement, r.q(BSAVE), "cancelled: back on the Save");
  await r.click(BSAVE); const at = r.dom.doc.activeElement; assert.ok(at === r.q(BSAVE) || at === r.q(BUDGET + " h2"), "answered: back on the Save or the card heading"); r.leave();
  const h = pageRig({approvals: "appr_pending_raise", answers: [true], answer: () => body("budget_lower")}); await h.render(); await h.click(BCANCEL);
  const a = h.dom.doc.activeElement; assert.ok(a === h.q(BUDGET + " h2") || (a && a.getAttribute && a.getAttribute("data-action") === "budget-cancel" && !a.hasAttribute("hidden")), "the cancel button is gone: the heading takes the focus"); h.leave();
});
check("T16 page: the box of a Save that went out is emptied; the other box keeps what was typed; a refusal keeps what was typed so it can be corrected", async () => {
  const r = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => body("budget_lower")}); await r.render(); await typeIn(r, BOX, "10000"); await typeIn(r, PBOX, "2"); await r.click(BSAVE);
  assert.strictEqual(r.q(BOX).value, "", "the sent amount is not kept"); assert.strictEqual(r.q(PBOX).value, "2"); r.leave();
  const n = pageRig({approvals: "appr_dry_green", answers: [false]}); await n.render(); await typeIn(n, BOX, "10000"); await n.click(BSAVE); assert.strictEqual(n.q(BOX).value, "10000", "nothing was sent: the text stays"); n.leave();
});
check("T16 page: when the current value is not known nothing is sent (the page never guesses that something is not a raise)", async () => {
  const r = pageRig({approvals: "appr_dry_green"}); delete r.eng.approvals.budget.budget; delete r.eng.approvals.budget.max_order_pct; await r.render(); await typeIn(r, BOX, "10000"); await typeIn(r, PBOX, "2");
  assert.ok(r.q(BSAVE).disabled && r.q(PSAVE).disabled); assert.ok(/not known/.test(r.text('[data-role="budget-check"]'))); r.q(BSAVE).fire("click"); r.q(PSAVE).fire("click"); await settle(); assert.strictEqual(r.sent.length, 0); assert.strictEqual(r.asks.length, 0); r.leave();
});
check("T16 page: a read that failed shows the engine's words and one Try again for this card; a press after leaving does nothing", async () => {
  const r = pageRig({approvals: "appr_dry_green"}); r.eng.failApprovals = {status: 503, message: "The engine is busy (invented)."}; await r.render();
  assert.ok(/Could not load this\. The engine is busy/.test(r.text(BUDGET)), r.text(BUDGET)); r.eng.failApprovals = null; await r.click('[data-retry="st-budget"]'); assert.ok(r.text('[data-role="budget-line"]').startsWith("At work")); r.leave();
});

check("T16 page: two pages alive on one service, both with a budget dialog open (one a Save, the other a cancel), both confirmed: one request, and the second says nothing was sent", async () => {
  const r = pageRig({approvals: "appr_pending_raise", answer: () => body("budget_lower")}); r.held.ask = {}; r.held.send = {}; await r.render();
  await typeIn(r, BOX, "10000"); await r.click(BSAVE); const relA = r.held.ask.release;
  const root2 = r.dom.doc.createElement("main"); r.dom.doc.body.appendChild(root2); const B = SettingsPage.create(r.deps); B.render(root2); await settle();
  root2.querySelector('[data-action="max-cancel"]').click(); await settle(); const relB = r.held.ask.release; assert.strictEqual(r.asks.length, 2, "both dialogs are open");
  r.held.ask = null; relA(true); await settle(); relB(true); await settle(); assert.strictEqual(r.sent.length, 1, "one request");
  assert.ok(/another change is still being sent/.test(squash(root2.querySelector('[data-role="budget-message"]').textContent)), squash(root2.querySelector('[data-role="budget-message"]').textContent));
  const rel = r.held.send.release; r.held.send = null; rel(); await settle(); assert.strictEqual(r.sent.length, 1, "still one"); r.leave(); B.leave();
});
check("T16 page: a waiting raise whose current figure is not known cannot be cancelled (the cancel sends the current figure, and none is known): the button is off and a press sends nothing", async () => {
  const r = pageRig({approvals: "appr_pending_raise", answers: [true]}); delete r.eng.approvals.budget.budget; delete r.eng.approvals.budget.max_order_pct; await r.render();
  assert.ok(!r.q(BCANCEL).hasAttribute("hidden") && r.q(BCANCEL).disabled && r.q(PCANCEL).disabled); r.q(BCANCEL).fire("click"); r.q(PCANCEL).fire("click"); await settle(); assert.strictEqual(r.sent.length, 0); assert.strictEqual(r.asks.length, 0); r.leave();
});

// ================ the fix round of the review of task 16 =============================================================================================================================
const DECIMALS = "Use at most two decimal places, for example 2.5.";
const shownFigure = (d, label) => (d.rows.find((x) => x.label === label) || {}).value;
// the number a figure shown on the card or in a dialog stands for ("₹1,00,000" -> 100000, "5.55%" -> 5.55)
const parsedBack = (t) => Number(String(t).replace(/[₹%,\s]/g, "").replace(/^\u2212/, "-"));

check("FIX C1 model: a per-order figure has at most two decimals (the same rule the service keeps)", () => {
  for (const t of ["4.999", "5.001", "0.001", "19.999", "5.555", "2.500", "1.123456"]) { assert.strictEqual(M.parsePct(t), null, t); const c = M.budgetCard(fx("appr_dry_green"), RUN, {pct: t}, NOW).pctCheck; assert.deepStrictEqual([c.ok, c.message], [false, DECIMALS], t); }
  for (const [t, n] of [["2.5", 2.5], ["0.01", 0.01], ["5.55", 5.55], ["20", 20], [" 7 ", 7], ["19.99", 19.99], ["0.5", 0.5]]) assert.strictEqual(M.parsePct(t), n, t);
});
check("FIX C1 service: maxOrder refuses a percent with more than two decimals and sends nothing; two decimals or fewer go", async () => {
  const r = rig(), S = SettingsService.create(r.base);
  for (const p of [4.999, 5.001, 0.001, 19.999, 5.555, 0.005, 1.234]) assert.strictEqual((await refusal(S.maxOrder(p))).status, 0, String(p));
  assert.strictEqual(r.calls.length, 0, "nothing sent");
  await S.maxOrder(5.55); await S.maxOrder(0.01); await S.maxOrder(2.5, {raise: true}); await S.maxOrder(19.99);
  assert.deepStrictEqual(r.calls.map((c) => c[1].pct), [5.55, 0.01, 2.5, 19.99]);
});
check("FIX C1 page: 4.999, 5.001, 0.001, 19.999 and 5.555 in the per-order box send nothing, open no dialog and say why in plain words", async () => {
  const r = pageRig({approvals: "appr_dry_green", answers: [true, true]}); await r.render();
  for (const t of ["4.999", "5.001", "0.001", "19.999", "5.555"]) {
    await typeIn(r, PBOX, t); assert.ok(r.q(PSAVE).disabled, t); assert.strictEqual(r.text('[data-role="pct-check"]'), DECIMALS, t); r.q(PSAVE).fire("click"); await settle();
  }
  assert.strictEqual(r.sent.length, 0); assert.strictEqual(r.asks.length, 0); r.leave();
});
check("FIX C1 page: 2.5, 0.01, 5.55 and more show the exact figure in the dialog and send exactly that number (what is shown is what is sent)", async () => {
  for (const [t, want, raise] of [["2.5", "2.5", false], ["0.01", "0.01", false], ["5.55", "5.55", true], ["19.99", "19.99", true], ["20", "20", true], [" 7 ", "7", true], ["4.99", "4.99", false], ["0.5", "0.5", false], ["5.01", "5.01", true]]) {
    const r = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => body(raise ? "max_raise_ok" : "max_ok")}); await r.render();
    await typeIn(r, PBOX, t); await r.click(PSAVE);
    const d = r.asks[0]; assert.ok(d, t); assert.ok(d.body.includes(want + "%"), t + ": " + d.body); assert.strictEqual(shownFigure(d, "New limit"), want + "%", t);
    assert.strictEqual(r.sent.length, 1, t); assert.strictEqual(r.sent[0].body.pct, Number(want), t);
    assert.strictEqual(parsedBack(shownFigure(d, "New limit")), r.sent[0].body.pct, "the figure shown, read back, is the number sent: " + t); assert.strictEqual(d.title.startsWith("Raise"), raise, t); r.leave();
  }
});
check("FIX C1 page: for every input the box accepts, the 'New' figure shown, read back, equals the number in the body; every other input sends nothing", async () => {
  const inputs = ["0.01", "0.1", "0.10", "0.5", "1", "1.0", "1.00", "2.5", "2.50", "4.99", "4.9", "5.01", "5.1", "5.55", "7", "12.34", "19.99", "20", "20.00", "007", "07.5",
    "4.999", "5.001", "0.001", "19.999", "5.555", "0", "0.00", "-1", "21", "20.01", "1e1", "1,5", "abc", "", " ", ".5", "5.", "5 5", "+5"];
  let accepted = 0;
  for (const t of inputs) {
    const r = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => body("max_ok")}); await r.render();
    await typeIn(r, PBOX, t); const ok = !r.q(PSAVE).disabled;
    if (ok) { await r.click(PSAVE); const d = r.asks[0]; assert.strictEqual(r.sent.length, 1, t); assert.strictEqual(parsedBack(shownFigure(d, "New limit")), r.sent[0].body.pct, "input " + JSON.stringify(t)); accepted++; }
    else { r.q(PSAVE).fire("click"); await settle(); assert.strictEqual(r.sent.length, 0, "input " + JSON.stringify(t)); assert.strictEqual(r.asks.length, 0, t); }
    r.leave();
  }
  assert.ok(accepted >= 15, "the loop really covered the accepted inputs: " + accepted);
});
check("FIX C1 page: an engine per-order figure of 5.555 is shown exactly (card line, 'Now' hint, dialog, a waiting raise), never rounded to 5.56 or 5.55", async () => {
  const r = pageRig({approvals: "appr_pending_raise", answers: [true], answer: () => body("max_ok")}); r.eng.approvals.budget.max_order_pct = 5.555; r.eng.approvals.budget.pending_max_order_raise.pct = 8.125; await r.render();
  assert.ok(r.text('[data-role="budget-line"]').endsWith("(5.555%)"), r.text('[data-role="budget-line"]')); assert.strictEqual(r.text('[data-role="pct-now"]'), "Now 5.555%");
  assert.ok(/Raise of the per-order limit to 8\.125% takes effect/.test(r.text('[data-role="max-pending"]')), r.text('[data-role="max-pending"]'));
  await typeIn(r, PBOX, "5.55"); await r.click(PSAVE); const d = r.asks[0];
  assert.strictEqual(d.title, "Lower the per-order limit?"); assert.strictEqual(shownFigure(d, "Now"), "5.555%"); assert.strictEqual(shownFigure(d, "New limit"), "5.55%"); assert.deepStrictEqual(r.sent[0].body, {pct: 5.55}); r.leave();
  const up = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => body("max_raise_ok")}); up.eng.approvals.budget.max_order_pct = 5.555; await up.render();
  await typeIn(up, PBOX, "5.56"); await up.click(PSAVE); assert.strictEqual(up.asks[0].title, "Raise the per-order limit?"); assert.deepStrictEqual([shownFigure(up.asks[0], "Now"), shownFigure(up.asks[0], "New limit")], ["5.555%", "5.56%"]);
  assert.deepStrictEqual(up.sent[0].body, {pct: 5.56, confirm: "RAISE"}); up.leave();
  const same = pageRig({approvals: "appr_dry_green"}); same.eng.approvals.budget.max_order_pct = 5.555; await same.render(); await typeIn(same, PBOX, "5.56"); assert.ok(!same.q(PSAVE).disabled, "5.56 is above 5.555 (a raise), not 'no change'"); same.leave();
});
check("FIX C1 page: an engine budget that is not whole rupees is shown exactly (₹20,000.50, ₹20,000.505), in the card line, the 'Now' hint and the dialogs", async () => {
  for (const [fig, shown] of [[20000.5, "₹20,000.50"], [20000.505, "₹20,000.505"]]) {
    const r = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => body("budget_lower")}); r.eng.approvals.budget.budget = fig; await r.render();
    assert.ok(r.text('[data-role="budget-line"]').includes("of a " + shown + " budget"), r.text('[data-role="budget-line"]')); assert.strictEqual(r.text('[data-role="budget-now"]'), "Now " + shown);
    await typeIn(r, BOX, "10000"); await r.click(BSAVE); assert.strictEqual(shownFigure(r.asks[0], "Now"), shown); r.leave();
    const up = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => body("budget_raise_ok")}); up.eng.approvals.budget.budget = fig; await up.render();
    await typeIn(up, BOX, "30000"); await up.click(BSAVE); assert.strictEqual(shownFigure(up.asks[0], "Now"), shown); up.leave();
    const en = pageRig({approvals: "appr_dry_green", answers: [false]}); en.eng.approvals.budget.budget = fig; await en.render(); await en.click('[data-action="enable"]'); assert.strictEqual(shownFigure(en.asks[0], "Budget"), shown, "the Enable dialog too"); en.leave();
  }
  const w = pageRig({approvals: "appr_pending_raise"}); w.eng.approvals.budget.pending_raise.amount = 90000.125; await w.render(); assert.ok(w.text('[data-role="budget-pending"]').startsWith("Raise to ₹90,000.125 takes effect"), w.text('[data-role="budget-pending"]')); w.leave();
});
check("FIX C1 model: the exact formatters never round (a figure that fits two decimals reads as before)", () => {
  assert.strictEqual(typeof M.pctText, "function"); assert.strictEqual(typeof M.inrText, "function");
  for (const [v, p] of [[5, "5%"], [5.5, "5.5%"], [5.55, "5.55%"], [5.555, "5.555%"], [5.554, "5.554%"], [0.001, "0.001%"], [19.999, "19.999%"], [0.1 + 0.2, String(0.1 + 0.2) + "%"], [1e-7, "0.0000001%"], [4.999, "4.999%"]]) assert.strictEqual(M.pctText(v), p, String(v));
  for (const [v, p] of [[20000, "₹20,000"], [20000.5, "₹20,000.50"], [20000.505, "₹20,000.505"], [100000, "₹1,00,000"], [1234567.891, "₹12,34,567.891"], [0.5, "₹0.50"]]) assert.strictEqual(M.inrText(v), p, String(v));
  for (const bad of [NaN, Infinity, "5", null, undefined, {}, 1e300]) { assert.strictEqual(M.pctText(bad), F.NA); assert.strictEqual(M.inrText(bad), F.NA); }
});

check("FIX I4 page: the smallest raise is a raise (current 5, typed 5.01 asks RAISE and sends the word) and the smallest lowering is a lowering (4.99: no word)", async () => {
  const up = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => body("max_raise_ok")}); await up.render(); await typeIn(up, PBOX, "5.01"); await up.click(PSAVE);
  assert.strictEqual(up.asks[0].typed, "RAISE"); assert.strictEqual(up.asks[0].title, "Raise the per-order limit?"); assert.deepStrictEqual(up.sent.map((x) => x.body), [{pct: 5.01, confirm: "RAISE"}]); up.leave();
  const down = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => body("max_ok")}); await down.render(); await typeIn(down, PBOX, "4.99"); await down.click(PSAVE);
  assert.strictEqual(down.asks[0].typed, null); assert.strictEqual(down.asks[0].title, "Lower the per-order limit?"); assert.deepStrictEqual(down.sent.map((x) => x.body), [{pct: 4.99}]); down.leave();
  const b = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => body("budget_raise_ok")}); await b.render(); await typeIn(b, BOX, "20001"); await b.click(BSAVE);
  assert.strictEqual(b.asks[0].typed, "RAISE"); assert.deepStrictEqual(b.sent.map((x) => x.body), [{budget: 20001, confirm: "RAISE"}]); b.leave();
  const bl = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => body("budget_lower")}); await bl.render(); await typeIn(bl, BOX, "19999"); await bl.click(BSAVE);
  assert.strictEqual(bl.asks[0].typed, null); assert.deepStrictEqual(bl.sent.map((x) => x.body), [{budget: 19999}]); bl.leave();
  const m = M.budgetCard(fx("appr_dry_green"), RUN, {budget: "20001", pct: "5.01"}, NOW); assert.deepStrictEqual([m.budgetCheck.raise, m.pctCheck.raise], [true, true]);
  const l = M.budgetCard(fx("appr_dry_green"), RUN, {budget: "19999", pct: "4.99"}, NOW); assert.deepStrictEqual([l.budgetCheck.raise, l.pctCheck.raise], [false, false]);
});
check("FIX I4 page: '1.000' and '1.00.000' in the budget box send nothing and say it must be whole rupees", async () => {
  const r = pageRig({approvals: "appr_dry_green", answers: [true]}); await r.render();
  for (const t of ["1.000", "1.00.000", "1.0", "1,000.00", "20000.0"]) {
    await typeIn(r, BOX, t); assert.ok(r.q(BSAVE).disabled, t); assert.strictEqual(r.text('[data-role="budget-check"]'), "Enter whole rupees, for example 1,00,000.", t); r.q(BSAVE).fire("click"); await settle();
  }
  assert.strictEqual(r.sent.length, 0); assert.strictEqual(r.asks.length, 0);
  for (const t of ["1.000", "1.00.000", "1,0.00"]) assert.strictEqual(M.parseRupees(t), null, t);
  r.leave();
});

const CANCELLED = (fig) => "The waiting raise to " + fig + " is cancelled.";
const REPLACES = (fig) => "It replaces the waiting raise to " + fig + ", and the 10 minutes start again.";
check("FIX I1 page: with a raise of that limit waiting, a lowering dialog says it cancels it, and a new raise says it replaces it and restarts the 10 minutes (budget and per-order)", async () => {
  const cases = [[BOX, BSAVE, "10000", "budget_lower", "₹90,000", false, "Lower the budget?"], [BOX, BSAVE, "50000", "budget_raise_ok", "₹90,000", true, "Raise the budget?"],
    [PBOX, PSAVE, "2", "max_ok", "8%", false, "Lower the per-order limit?"], [PBOX, PSAVE, "9", "max_raise_ok", "8%", true, "Raise the per-order limit?"]];
  for (const [box, save, t, ans, fig, raise, title] of cases) {
    const r = pageRig({approvals: "appr_pending_raise", answers: [true], answer: () => body(ans)}); await r.render(); await typeIn(r, box, t); await r.click(save);
    const d = r.asks[0], all = d.body + " " + d.rows.map((x) => x.label + " " + x.value).join(" ");
    assert.strictEqual(d.title, title);
    assert.ok(all.includes(raise ? REPLACES(fig) : CANCELLED(fig)), t + ": " + all); assert.ok(!all.includes(raise ? "is cancelled" : "replaces"), t + " says only its own thing: " + all);
    assert.strictEqual(r.sent.length, 1); r.leave();
  }
  // the other limit's waiting raise is never mentioned
  const o = pageRig({approvals: "appr_pending_raise", answers: [true], answer: () => body("budget_lower")}); await o.render(); await typeIn(o, BOX, "10000"); await o.click(BSAVE); assert.ok(!/8%|per-order/.test(o.asks[0].body + JSON.stringify(o.asks[0].rows)), o.asks[0].body); o.leave();
});
check("FIX I1 page: nothing is added when no raise of that limit waits (the other limit's waiting raise does not count)", async () => {
  for (const [ap, box, save, t, ans] of [["appr_dry_green", BOX, BSAVE, "10000", "budget_lower"], ["appr_dry_green", BOX, BSAVE, "30000", "budget_raise_ok"], ["appr_dry_green", PBOX, PSAVE, "2", "max_ok"], ["appr_dry_green", PBOX, PSAVE, "9", "max_raise_ok"]]) {
    const r = pageRig({approvals: ap, answers: [true], answer: () => body(ans)}); await r.render(); await typeIn(r, box, t); await r.click(save);
    const all = r.asks[0].body + " " + JSON.stringify(r.asks[0].rows); assert.ok(!/waiting raise|replaces|cancelled|10 minutes start/.test(all.replace("10 minutes after you confirm", "")), t + ": " + all); r.leave();
  }
  const x = pageRig({approvals: "appr_pending_raise", answers: [true], answer: () => body("max_ok")}); delete x.eng.approvals.budget.pending_max_order_raise; await x.render(); await typeIn(x, PBOX, "2"); await x.click(PSAVE);
  assert.ok(!/waiting raise|cancelled/.test(x.asks[0].body + JSON.stringify(x.asks[0].rows)), "only the budget's raise waits"); x.leave();
});
check("FIX I1 page: the waiting raise disappearing, or changing, while the dialog is open sends nothing (the dialog said something that is no longer true)", async () => {
  for (const [box, save, t, drop] of [[BOX, BSAVE, "10000", (a) => { a.budget.pending_raise = null; }], [BOX, BSAVE, "10000", (a) => { a.budget.pending_raise.amount = 95000; }], [BOX, BSAVE, "50000", (a) => { a.budget.pending_raise = null; }],
    [PBOX, PSAVE, "2", (a) => { a.budget.pending_max_order_raise = null; }], [PBOX, PSAVE, "9", (a) => { a.budget.pending_max_order_raise.pct = 9.5; }]]) {
    const r = pageRig({approvals: "appr_pending_raise", answers: [() => { drop(r.eng.approvals); return true; }]}); await r.render(); await typeIn(r, box, t); await r.click(save);
    assert.strictEqual(r.asks.length, 1); assert.strictEqual(r.sent.length, 0, t); assert.ok(/^Nothing was sent: the engine's settings changed while you looked/.test(r.msg("budget")), r.msg("budget")); r.leave();
  }
});

const STATE_OFF = "The engine's state could not be read, so raising is off. Use Try again.";
const BUSY = {status: 503, message: "The engine is busy (invented)."};
check("FIX I2 page: a raise needs a fresh state read: when it fails at the press or after the dialog, nothing is sent (budget raise, per-order raise, Enable, automatic), whatever the shell's view says", async () => {
  const mk = {
    budget: async (when) => { const r = pageRig({approvals: "appr_dry_green", view: RUN, answers: [() => { if (when === "after") r.eng.failState = BUSY; return true; }]}); await r.render(); await typeIn(r, BOX, "30000"); return [r, async () => { if (when === "press") r.eng.failState = BUSY; await r.click(BSAVE); }, "budget"]; },
    pct: async (when) => { const r = pageRig({approvals: "appr_dry_green", view: RUN, answers: [() => { if (when === "after") r.eng.failState = BUSY; return true; }]}); await r.render(); await typeIn(r, PBOX, "9"); return [r, async () => { if (when === "press") r.eng.failState = BUSY; await r.click(PSAVE); }, "budget"]; },
    enable: async (when) => { const r = pageRig({state: "state_plain", approvals: "appr_dry_green", view: RUN, answers: [() => { if (when === "after") r.eng.failState = BUSY; return true; }], answer: () => ({live_enabled: true, mode: "live"})}); await r.render(); return [r, async () => { if (when === "press") r.eng.failState = BUSY; await r.click('[data-action="enable"]'); }, "enable"]; },
    auto: async (when) => { const r = pageRig({state: "state_plain", approvals: "appr_dry_green", view: RUN, answers: [() => { if (when === "after") r.eng.failState = BUSY; return true; }]}); await r.render(); await r.pickAuto(); return [r, async () => { if (when === "press") r.eng.failState = BUSY; await r.save(); }, "order"]; }
  };
  for (const k of Object.keys(mk)) for (const when of ["press", "after"]) {
    const [r, go, card] = await mk[k](when); await go();
    assert.strictEqual(r.sent.length, 0, k + " " + when + ": nothing sent"); assert.strictEqual(r.asks.length, when === "press" ? 0 : 1, k + " " + when + ": asks");
    assert.strictEqual(r.msg(card), "Nothing was sent: " + STATE_OFF, k + " " + when); r.leave();
  }
});
check("FIX I2 page: lowering, cancelling a waiting raise, Back to the practice run and Recommendations only still work when the state read fails (at the press and after the dialog)", async () => {
  for (const when of ["press", "after"]) {
    const arm = (r) => () => { if (when === "after") r.eng.failState = BUSY; return true; }, fail = (r) => { if (when === "press") r.eng.failState = BUSY; };
    const b = pageRig({approvals: "appr_dry_green", answers: [{}], answer: () => body("budget_lower")}); b.deps.ask = (o) => { b.asks.push(o); arm(b)(); return Promise.resolve(true); };
    await b.render(); await typeIn(b, BOX, "10000"); fail(b); await b.click(BSAVE); assert.deepStrictEqual(b.sent.map((x) => x.body), [{budget: 10000}], "budget lowering " + when); b.leave();
    const p = pageRig({approvals: "appr_dry_green", answer: () => body("max_ok")}); p.deps.ask = (o) => { p.asks.push(o); arm(p)(); return Promise.resolve(true); };
    await p.render(); await typeIn(p, PBOX, "2"); fail(p); await p.click(PSAVE); assert.deepStrictEqual(p.sent.map((x) => x.body), [{pct: 2}], "per-order lowering " + when); p.leave();
    const c = pageRig({approvals: "appr_pending_raise", answer: () => body("budget_lower")}); c.deps.ask = (o) => { c.asks.push(o); arm(c)(); return Promise.resolve(true); };
    await c.render(); fail(c); await c.click(BCANCEL); await c.click(PCANCEL); assert.deepStrictEqual(c.sent.map((x) => [x.path, x.body]), [["/api/approvals/budget", {budget: 20000}], ["/api/approvals/max-order", {pct: 5}]], "cancels " + when); c.leave();
    const d = pageRig({state: "state_plain", approvals: "appr_live", answer: () => ({live_enabled: false, mode: "dry"})}); d.deps.ask = (o) => { d.asks.push(o); arm(d)(); return Promise.resolve(true); };
    await d.render(); fail(d); await d.click('[data-action="disable"]'); assert.deepStrictEqual(d.sent.map((x) => [x.path, x.body]), [["/api/approvals/enable", {enabled: false}]], "back to practice " + when); d.leave();
    const o = pageRig({state: "state_armed", approvals: "appr_dry_green", answer: () => ({ok: true, applied: {AUTO_TRADE: "false"}})}); await o.render(); await o.pickRecommend(); fail(o); await o.save();
    assert.deepStrictEqual(o.sent.map((x) => x.body), [{auto_trade: false}], "recommendations only " + when); o.leave();
  }
});
check("FIX I2 page: when the state read had already failed, every raise is off with the one plain reason, a Try again is on the card, and a lowering still works", async () => {
  const r = pageRig({state: "state_plain", approvals: "appr_dry_green", view: RUN, answers: [true], answer: () => body("budget_lower")}); r.eng.failState = BUSY; await r.render();
  assert.strictEqual(r.text('[data-role="budget-lock"]'), STATE_OFF, "said once, not twice"); assert.ok(!r.q('[data-retry="st-budget"]').hasAttribute("hidden"), "Try again is there");
  await typeIn(r, BOX, "30000"); assert.ok(r.q(BSAVE).disabled); await typeIn(r, PBOX, "9"); assert.ok(r.q(PSAVE).disabled); r.q(BSAVE).fire("click"); r.q(PSAVE).fire("click"); await settle(); assert.strictEqual(r.sent.length, 0); assert.strictEqual(r.asks.length, 0);
  assert.ok(r.q('[data-action="enable"]').disabled); assert.strictEqual(r.text('[data-role="enable-why"]'), STATE_OFF); assert.ok(!r.q('[data-retry="st-enable"]').hasAttribute("hidden"));
  await typeIn(r, BOX, "10000"); assert.ok(!r.q(BSAVE).disabled, "a lowering is allowed"); await r.click(BSAVE); assert.deepStrictEqual(r.sent.map((x) => x.body), [{budget: 10000}]);
  r.eng.failState = null; await r.click('[data-retry="st-budget"]'); assert.strictEqual(r.text('[data-role="budget-lock"]'), ""); await typeIn(r, BOX, "30000"); assert.ok(!r.q(BSAVE).disabled, "read again: raising is back");
  assert.ok(r.q('[data-retry="st-budget"]').hasAttribute("hidden")); r.leave();
});
check("FIX I2 model: a state that was not read (or is not an object) switches both raises off in the one plain reason, and not a lowering", () => {
  for (const st of [STATE_OFF]) {
    const m = M.budgetCard(fx("appr_dry_green"), RUN, {budget: "30000", pct: "9"}, NOW, st);
    assert.deepStrictEqual([m.budgetCheck.ok, m.budgetCheck.message, m.pctCheck.ok, m.pctCheck.message], [false, STATE_OFF, false, STATE_OFF]);
    const l = M.budgetCard(fx("appr_dry_green"), RUN, {budget: "10000", pct: "2"}, NOW, st); assert.deepStrictEqual([l.budgetCheck.ok, l.pctCheck.ok], [true, true]);
    assert.strictEqual(M.budgetCard(fx("appr_dry_green"), RUN, {}, NOW, st).lockLine, STATE_OFF);
  }
});

const NOTHING_SENT_LOCAL = "Nothing was sent: That change cannot be sent.";
check("FIX I3 model: the page's own refusals (nothing left the browser) say 'Nothing was sent', and a network failure or a timeout stays 'not known' and is read again", async () => {
  const local = [{status: 0, message: "That change cannot be sent.", needsWord: null, notSent: true}, {status: 0, message: "That address is not one the dashboard may call.", needsWord: null, notSent: true}, {status: 0, message: "The request body must be an object.", needsWord: null, notSent: true},
    {status: 0, message: "The request body could not be written.", needsWord: null, notSent: true}, {status: 0, message: "This browser cannot reach the engine.", needsWord: null, notSent: true}];
  for (const f of local) { const o = M.outcome(f, NOW); assert.deepStrictEqual([o.tone, o.reread, o.text], ["warning", false, "Nothing was sent: " + f.message], f.message); assert.ok(!/not known|may have been saved/.test(o.text)); }
  // the real refusals of the real service and the real client, not copies of their words
  const S = SettingsService.create({settingsPost: () => Promise.resolve({ok: true})});
  for (const call of [() => S.maxOrder(5.555), () => S.budget(5.5), () => S.budget(5, {raise: "yes"}), () => S.save("nope", {}), () => S.enable({}), () => Api.create({fetch: fakeFetch(200, {})}).settingsPost("/api/other", {})]) {
    const e = await refusal(call()); const o = M.outcome(e, NOW); assert.ok(o.text.startsWith("Nothing was sent: "), o.text); assert.strictEqual(o.reread, false, o.text);
  }
  for (const f of [{status: 0, message: "The engine could not be reached (invented).", needsWord: null}, {status: 0, message: "Failed to fetch", needsWord: null}, {status: 0, message: "", needsWord: null}]) {
    const o = M.outcome(f, NOW); assert.deepStrictEqual([o.tone, o.reread, /Whether anything was saved is not known/.test(o.text)], ["warning", true, true], f.message);
  }
  const t = M.outcome({status: 0, message: "The engine did not answer in time.", needsWord: null}, NOW); assert.deepStrictEqual([t.reread, /may have been saved/.test(t.text)], [true, true]);
});
check("FIX I3 page: a refusal that never left the browser says 'Nothing was sent' (and keeps the typed text); a network failure says it is not known, empties the box and reads the engine again", async () => {
  const r = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => ({__fail: {status: 0, message: "That change cannot be sent.", needsWord: null, notSent: true}})}); await r.render();
  await typeIn(r, BOX, "10000"); await r.click(BSAVE); assert.strictEqual(r.sent.length, 1); assert.strictEqual(r.msg("budget"), NOTHING_SENT_LOCAL); assert.strictEqual(r.q(BOX).value, "10000", "kept to correct"); r.leave();
  const n = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => ({__fail: {status: 0, message: "The engine could not be reached (invented).", needsWord: null}})}); await n.render();
  await typeIn(n, BOX, "10000"); const reads = n.reads.approvals; await n.click(BSAVE); assert.ok(/Whether anything was saved is not known; the page reads the engine again\.$/.test(n.msg("budget")), n.msg("budget")); assert.ok(n.reads.approvals > reads + 1, "read again"); assert.strictEqual(n.q(BOX).value, ""); n.leave();
});
check("FIX I3 page: a waiting raise of a budget that is not whole rupees (or a limit with more than two decimals) offers no cancel button that cannot work: it says so plainly, and lowering still cancels it", async () => {
  const NO_B = "This raise cannot be cancelled from here because the budget is not a whole number of rupees. Lower the budget to cancel it, or wait.";
  const NO_P = "This raise cannot be cancelled from here because the limit has more than two decimal places. Lower the limit to cancel it, or wait.";
  const r = pageRig({approvals: "appr_pending_raise", answers: [true, true], answer: () => body("budget_lower")}); r.eng.approvals.budget.budget = 20000.5; r.eng.approvals.budget.max_order_pct = 5.555; await r.render();
  assert.ok(r.q(BCANCEL).hasAttribute("hidden") && r.q(PCANCEL).hasAttribute("hidden"), "no broken button"); assert.strictEqual(r.text('[data-role="budget-nocancel"]'), NO_B); assert.strictEqual(r.text('[data-role="max-nocancel"]'), NO_P);
  assert.ok(/^Raise to ₹90,000 takes effect/.test(r.text('[data-role="budget-pending"]')), "the waiting raise is still told");
  r.q(BCANCEL).fire("click"); r.q(PCANCEL).fire("click"); await settle(); assert.strictEqual(r.sent.length, 0);
  await typeIn(r, BOX, "20000"); await r.click(BSAVE); assert.ok(r.asks[0].body.includes("The waiting raise to ₹90,000 is cancelled."), r.asks[0].body); assert.deepStrictEqual(r.sent.map((x) => x.body), [{budget: 20000}]); r.leave();
  const w = pageRig({approvals: "appr_pending_raise"}); await w.render(); assert.ok(!w.q(BCANCEL).hasAttribute("hidden") && !w.q(PCANCEL).hasAttribute("hidden")); assert.strictEqual(w.text('[data-role="budget-nocancel"]'), ""); assert.strictEqual(w.text('[data-role="max-nocancel"]'), ""); w.leave();
  const q = pageRig({approvals: "appr_dry_green"}); await q.render(); assert.strictEqual(q.text('[data-role="budget-nocancel"]'), "", "no waiting raise, nothing said"); q.leave();
  const S = SettingsService.create(rig().base); return Promise.all([refusal(S.budget(20000.5)), refusal(S.maxOrder(5.555))]);   // (the service still refuses a figure like these for any Save)
});
check("FIX minor 1 page: a cancelled waiting raise says so and says what the limit stays; a plain lowering still says the new limit applies", async () => {
  const r = pageRig({approvals: "appr_pending_raise", answers: [true, true], answer: () => body("budget_lower")}); await r.render();
  await r.click(BCANCEL); assert.strictEqual(r.msg("budget"), "The waiting raise is cancelled. The limit stays ₹20,000."); assert.ok(r.toasts.some((t) => t.text === "The waiting raise is cancelled. The limit stays ₹20,000."));
  await r.click(PCANCEL); assert.strictEqual(r.msg("budget"), "The waiting raise is cancelled. The limit stays 5%."); r.leave();
  const e = pageRig({approvals: "appr_pending_raise", answers: [true], answer: () => ({__fail: {status: 403, message: "refused (invented)", needsWord: null}})}); await e.render(); await e.click(BCANCEL); assert.strictEqual(e.msg("budget"), "refused (invented)", "an engine refusal is its own words"); e.leave();
  const l = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => body("budget_lower")}); await l.render(); await typeIn(l, BOX, "10000"); await l.click(BSAVE); assert.strictEqual(l.msg("budget"), "Saved. The new limit applies now."); l.leave();
});
check("FIX minor 2 page: each cancel button points at its own sentence, and each box's check is tied to its box and is a polite live region", async () => {
  const r = pageRig({approvals: "appr_pending_raise"}); await r.render(); const byId = (id) => r.root.querySelector('[id="' + id + '"]');
  const b = r.q(BCANCEL).getAttribute("aria-describedby"), p = r.q(PCANCEL).getAttribute("aria-describedby"); assert.ok(b && p && b !== p);
  assert.strictEqual(byId(b), r.q('[data-role="budget-pending"]')); assert.strictEqual(byId(p), r.q('[data-role="max-pending"]'));
  for (const [box, role] of [[BOX, "budget-check"], [PBOX, "pct-check"]]) { const id = r.q(box).getAttribute("aria-describedby"); assert.ok(id, box); assert.strictEqual(byId(id), r.q('[data-role="' + role + '"]')); assert.strictEqual(r.q('[data-role="' + role + '"]').getAttribute("aria-live"), "polite"); }
  const ids = r.qa("[id]").map((e) => e.getAttribute("id")); assert.strictEqual(new Set(ids).size, ids.length, "ids are unique"); r.leave();
});
check("FIX minor 3 page: the engine saying 'type RAISE' to what the page took for a lowering is said plainly, nothing changed, the card is read again, nothing is re-sent (budget and per-order)", async () => {
  const SAY = "The engine says this is a raise now. Nothing was changed. The card shows what the engine says now; enter the figure again if you still want it.";
  for (const [box, save, t, key] of [[BOX, BSAVE, "10000", "budget_raise_no_word"], [PBOX, PSAVE, "2", "max_raise_no_word"]]) {
    const r = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => ({__fail: {status: 400, message: raw[key].body.error, needsWord: null}})}); await r.render(); await typeIn(r, box, t); const reads = r.reads.approvals; await r.click(save);
    assert.strictEqual(r.msg("budget"), SAY, key); assert.ok(r.reads.approvals > reads + 1, "the card is read again"); await settle(); assert.strictEqual(r.sent.length, 1, "never re-sent"); assert.deepStrictEqual(Object.keys(r.sent[0].body), [box === BOX ? "budget" : "pct"]);
    assert.strictEqual(r.q(box).value, "", "enter it again"); r.leave();
  }
  for (const k of ["budget_raise_no_word", "max_raise_no_word"]) { const o = M.outcome(given(raw[k]), NOW); assert.deepStrictEqual([o.tone, o.reread, o.askWord, o.text], ["warning", true, null, SAY], k); }
  const other = M.outcome({status: 400, message: raw.max_over_20.body.error, needsWord: null}); assert.deepStrictEqual([other.tone, other.text], ["loss", raw.max_over_20.body.error], "other refusals keep the engine's words");
});

// ---- Task 17, part 0: what Task 16's re-review left -------------------------------------------------------------------------------------------------------
const UNREAD = "The engine's answer could not be read.";
const UNREAD_SAY = "The engine's answer could not be read. The change may have been saved; the card shows what the engine says now.";
check("P0a model: a failure with a 2xx status (the request left, the answer could not be read) is a warning that says the change may have been saved and reads again, never a red refusal", () => {
  for (const status of [200, 201, 202, 204, 299]) {
    const o = M.outcome({status, message: UNREAD, needsWord: null}, NOW); assert.deepStrictEqual([o.tone, o.reread, o.askWord, o.text], ["warning", true, null, UNREAD_SAY], String(status));
  }
  const o = M.outcome({status: 200, message: "something else (invented)", needsWord: null}, NOW); assert.deepStrictEqual([o.tone, o.reread, o.text], ["warning", true, UNREAD_SAY], "whatever its words: the answer could not be used");
  for (const status of [300, 400, 403, 409, 500, 503]) { const x = M.outcome({status, message: "engine words (invented)", needsWord: null}, NOW); assert.strictEqual(x.tone, "loss", String(status)); assert.strictEqual(x.text, "engine words (invented)"); }
});
check("P0a page: the real client's unreadable 200 answer to a Save says it may have been saved (warning), empties the box and reads again; it does not keep the figure as if it were refused", async () => {
  const r = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => ({__fail: {status: 200, message: UNREAD, needsWord: null}})}); await r.render();
  await typeIn(r, BOX, "10000"); const reads = r.reads.approvals; await r.click(BSAVE); assert.strictEqual(r.sent.length, 1);
  assert.strictEqual(r.msg("budget"), UNREAD_SAY); assert.strictEqual(r.q('[data-role="budget-message"]').getAttribute("data-tone"), "warning"); assert.strictEqual(r.q(BOX).value, "", "not kept: the figure may be saved"); assert.ok(r.reads.approvals > reads + 1, "read again");
  await settle(); assert.strictEqual(r.sent.length, 1, "nothing is sent again"); r.leave();
  const real = await refusal(Api.create({fetch: fakeFetch(200, "not json")}).settingsPost("/api/approvals/budget", {budget: 5})); assert.deepStrictEqual([real.status, real.message], [200, UNREAD]); assert.strictEqual(M.outcome(real, NOW).text, UNREAD_SAY);
});

const LOCAL_WORDS = ["That change cannot be sent.", "That address is not one the dashboard may call.", "The request body must be an object.", "The request body could not be written.", "This browser cannot reach the engine."];
check("P0b api and service: every refusal made before anything is sent carries notSent: true, and no failure of a request that left does", async () => {
  const f = fakeFetch(200, {ok: true}), c = Api.create({fetch: f});
  const locals = [await refusal(c.settingsPost("/api/other", {})), await refusal(c.settingsPost("/api/settings", [1])), await refusal(c.settingsPost("/api/settings", {x: 1n})),
    await refusal(Api.create({fetch: undefined}).settingsPost("/api/reset", {}))];
  for (const e of locals) { assert.strictEqual(e.notSent, true, e.message); assert.strictEqual(e.status, 0); assert.ok(LOCAL_WORDS.includes(e.message), e.message); }
  assert.strictEqual(f.calls.length, 0, "none of them sent");
  const S = SettingsService.create({settingsPost: () => Promise.resolve({ok: true})});
  for (const call of [() => S.save("nope", {}), () => S.budget(5.5), () => S.maxOrder(0), () => S.enable({}), () => S.preview("x")]) { const e = await refusal(call()); assert.strictEqual(e.notSent, true, e.message); assert.strictEqual(e.status, 0); }
  for (const [fetchLike, want] of [[() => Promise.reject(new Error("down")), 0], [fakeFetch(500, "boom"), 500], [fakeFetch(403, {error: "HALT"}), 403], [fakeFetch(200, "not json"), 200], [() => new Promise(() => {}), 0], [() => Promise.resolve({}), 0]]) {
    const e = await refusal(Api.create({fetch: fetchLike, timeoutMs: 20}).settingsPost("/api/reset", {})); assert.strictEqual(e.status, want); assert.ok(!("notSent" in e) || e.notSent !== true, "a request that left is never 'not sent': " + e.message);
  }
});
check("P0b model: 'Nothing was sent' is decided by the flag AND a status of 0, never by the words, never by another status, never for an answer that arrived", () => {
  const sent = (x) => /^Nothing was sent/.test(M.outcome(x, NOW).text);
  assert.strictEqual(sent({status: 0, message: "any words at all (invented)", notSent: true, needsWord: null}), true);
  assert.deepStrictEqual([M.outcome({status: 0, message: "x", notSent: true}, NOW).reread, M.outcome({status: 0, message: "x", notSent: true}, NOW).tone], [false, "warning"]);
  for (const w of LOCAL_WORDS.concat([UNREAD])) assert.strictEqual(sent({status: 0, message: w, needsWord: null}), false, "words alone decide nothing: " + w);
  for (const status of [200, 201, 400, 403, 500]) for (const w of LOCAL_WORDS.concat([UNREAD])) assert.strictEqual(sent({status, message: w, notSent: true, needsWord: null}), false, status + " " + w);
  for (const flag of ["true", 1, "yes", {}, [], null, false]) assert.strictEqual(sent({status: 0, message: "That change cannot be sent.", notSent: flag}), false, String(flag));
  assert.strictEqual(M.outcome({status: 0, message: UNREAD, needsWord: null}, NOW).reread, true, "an unreadable answer is read again, not 'nothing was sent'");
  assert.strictEqual(sent({status: 0, message: "x", notSent: true}), true); assert.strictEqual(/Nothing was sent/.test(M.outcome({status: 0, message: "x", notSent: true}, NOW, true).text), false, "an ANSWER that arrived is never 'nothing was sent'");
});
check("P0b model: the RAISE answer is a 400 only; any other status keeps the engine's own words", () => {
  const w = raw.budget_raise_no_word.body.error;
  assert.strictEqual(M.outcome({status: 400, message: w, needsWord: null}, NOW).tone, "warning"); assert.ok(/says this is a raise now/.test(M.outcome({status: 400, message: w, needsWord: null}, NOW).text));
  for (const status of [0, 200, 401, 403, 404, 409, 500, 503]) { const o = M.outcome({status, message: w, needsWord: null}, NOW); assert.ok(!/says this is a raise now/.test(o.text), String(status) + ": " + o.text); }
  assert.deepStrictEqual([M.outcome({status: 500, message: w}, NOW).tone, M.outcome({status: 500, message: w}, NOW).text], ["loss", w]);
});
check("P0b page: an answer that RESOLVES with a failure-shaped body is never 'Nothing was sent'; a refusal made by the page itself is", async () => {
  const r = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => ({status: 0, message: "That change cannot be sent.", notSent: true, needsWord: null})}); await r.render();
  await typeIn(r, BOX, "10000"); await r.click(BSAVE); assert.strictEqual(r.sent.length, 1); assert.ok(!/Nothing was sent/.test(r.msg("budget")), r.msg("budget")); r.leave();
  const l = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => ({__fail: {status: 0, message: "words (invented)", notSent: true, needsWord: null}})}); await l.render();
  await typeIn(l, BOX, "10000"); await l.click(BSAVE); assert.strictEqual(l.msg("budget"), "Nothing was sent: words (invented)"); assert.strictEqual(l.q(BOX).value, "10000", "kept to correct"); l.leave();
  const n = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => ({__fail: {status: 0, message: "That change cannot be sent.", needsWord: null}})}); await n.render();   // the same words, no flag: it is not known
  await typeIn(n, BOX, "10000"); await n.click(BSAVE); assert.ok(!/^Nothing was sent/.test(n.msg("budget")), n.msg("budget")); n.leave();
});

check("P0c page: after Try again the state read is fine: raising is back when the shell says running; when the header does not show the engine's state yet, it says exactly that and raising stays off", async () => {
  const HEADER = "Raising the budget or the per-order limit comes back when the header shows that trading is not stopped.";
  const a = pageRig({state: "state_plain", approvals: "appr_dry_green", view: RUN, answers: [true], answer: () => body("budget_raise_ok")}); a.eng.failState = BUSY; await a.render();
  assert.strictEqual(a.text('[data-role="budget-lock"]'), STATE_OFF); a.eng.failState = null; await a.click('[data-retry="st-budget"]'); assert.strictEqual(a.text('[data-role="budget-lock"]'), "");
  await typeIn(a, BOX, "30000"); assert.ok(!a.q(BSAVE).disabled, "raising is back from the fresh state"); await a.click(BSAVE); assert.deepStrictEqual(a.sent.map((x) => x.body), [{budget: 30000, confirm: "RAISE"}]); a.leave();
  const b = pageRig({state: "state_plain", approvals: "appr_dry_green", view: UNK, answers: [true], answer: () => body("budget_raise_ok")}); b.eng.failState = BUSY; await b.render();
  assert.strictEqual(b.text('[data-role="budget-lock"]'), STATE_OFF); b.eng.failState = null; await b.click('[data-retry="st-budget"]');
  assert.ok(b.text('[data-role="budget-lock"]').endsWith(HEADER), b.text('[data-role="budget-lock"]')); assert.ok(!/Use Try again/.test(b.text('[data-role="budget-lock"]')), "the old advice is not left standing");
  await typeIn(b, BOX, "30000"); assert.ok(b.q(BSAVE).disabled && b.q('[data-action="budget-save"]').disabled); assert.strictEqual(b.text('[data-role="budget-check"]'), "The header does not show whether trading is stopped yet. Raising the budget comes back when the header shows that trading is not stopped."); await typeIn(b, PBOX, "8"); assert.ok(b.q(PSAVE).disabled);
  b.q(BSAVE).fire("click"); await settle(); assert.strictEqual(b.sent.length, 0, "never on doubtful data"); assert.strictEqual(b.asks.length, 0);
  assert.ok(b.q('[data-action="enable"]').disabled); assert.ok(/header shows that trading is not stopped\.$/.test(b.text('[data-role="enable-why"]')), b.text('[data-role="enable-why"]'));
  await typeIn(b, BOX, "10000"); assert.ok(!b.q(BSAVE).disabled, "a lowering never waits for the header");
  b.eng.view = RUN; b.listeners.forEach((f) => f()); await settle(); await typeIn(b, BOX, "30000"); assert.ok(!b.q(BSAVE).disabled, "when the header shows the state, raising is back without another read"); assert.strictEqual(b.text('[data-role="budget-lock"]'), "");
  b.leave();
  // a state with no stop field (an older engine) is a different case and keeps its own words
  const c = pageRig({state: "state_plain", approvals: "appr_dry_green", view: RUN}); delete c.eng.state.halt; await c.render(); await typeIn(c, BOX, "30000"); assert.ok(/Whether trading is stopped is not known/.test(c.text('[data-role="budget-check"]')) && !/header/.test(c.text('[data-role="budget-check"]')), c.text('[data-role="budget-check"]')); c.leave();
});
check("P0c model: the header sentence is only for a state that says running with a shell view that is not known; every other 'not known' keeps the old words", () => {
  const lk = M.locks(fx("state_plain"), UNK); assert.ok(lk.raiseBudget.endsWith("comes back when the header shows that trading is not stopped."), lk.raiseBudget); assert.ok(lk.autoOn.endsWith("comes back when the header shows that trading is not stopped."));
  const nohalt = fx("state_plain"); delete nohalt.halt; for (const [st, v] of [[nohalt, RUN], [nohalt, UNK], [null, UNK], [null, RUN]]) assert.ok(/^Whether trading is stopped is not known\./.test(M.locks(st, v).raiseBudget), JSON.stringify(v));
  assert.ok(/header shows that trading is not stopped\.$/.test(M.locks(fx("state_plain"), null).raiseBudget), "no shell view at all: the header shows nothing yet"); assert.strictEqual(M.locks(fx("state_plain"), RUN).raiseBudget, null); assert.ok(/^Trading is stopped\./.test(M.locks(fx("state_halted"), UNK).raiseBudget));
});

check("P0d page: a 200 answer that is not a success of the cancel is never worded as a cancel success", async () => {
  const wrong = [{}, {ok: false}, {error: "no (invented)"}, {applied: false, effective_at: "2026-12-15T11:10:00+05:30"}, {ok: true, applied: {AUTO_TRADE: "true"}}, {applied: "true"}, {applied: 1}, {live_enabled: true}, {started: true}, {ok: true, removed: []}, {subject: "s", html: "<p>x</p>"}, "text", null, []];
  for (const sel of [BCANCEL, PCANCEL]) {
    for (const ans of wrong) {
      const r = pageRig({approvals: "appr_pending_raise", answers: [true], answer: () => ans}); await r.render(); await r.click(sel); assert.strictEqual(r.sent.length, 1);
      assert.ok(!/waiting raise is cancelled/.test(r.msg("budget")), JSON.stringify(ans) + ": " + r.msg("budget")); r.leave();
    }
    const ok = pageRig({approvals: "appr_pending_raise", answers: [true], answer: () => body(sel === BCANCEL ? "budget_lower" : "max_ok")}); await ok.render(); await ok.click(sel); assert.ok(/^The waiting raise is cancelled\. The limit stays/.test(ok.msg("budget")), ok.msg("budget")); ok.leave();
  }
});
check("P0d model: a negative figure that is not two-decimal keeps its minus sign (rupees and percent), and the sign is the one the shell's own numbers use", () => {
  const minus = Format.number(-1).charAt(0);
  for (const [v, want] of [[-1234.567, "1,234.567"], [-0.001, "0.001"], [-5.555, "5.555"], [-20000.505, "20,000.505"], [-0.125, "0.125"]]) {
    assert.strictEqual(M.pctText(v), minus + want + "%", "pct " + v); assert.strictEqual(M.inrText(v), minus + "₹" + want, "inr " + v); assert.notStrictEqual(M.pctText(v), M.pctText(-v)); assert.ok(M.inrText(v).startsWith(minus));
  }
  assert.notStrictEqual(M.inrText(-5), M.inrText(5)); assert.ok(M.inrText(-5).includes("5")); assert.notStrictEqual(M.pctText(-2.5), M.pctText(2.5)); assert.strictEqual(M.inrText(5.555), "₹5.555");
});
check("P0d model: a figure below 1e-20 is never shown as 0 (it reads Not available), and a small figure that can be written exactly is", () => {
  for (const v of [1e-21, 1e-25, 5e-21, 1.5e-20, 1e-300, -1e-25, -1e-21, Number.MIN_VALUE]) { assert.strictEqual(M.pctText(v), NA, String(v)); assert.strictEqual(M.inrText(v), NA, String(v)); }
  for (const [v, p] of [[1e-7, "0.0000001"], [1.5e-7, "0.00000015"], [0.000001, "0.000001"], [1e-10, "0.0000000001"], [0.1 + 0.2, "0.30000000000000004"]]) { assert.strictEqual(M.pctText(v), p + "%", String(v)); assert.strictEqual(M.inrText(v), "₹" + p, String(v)); }
  for (const v of [1e-21, 1e-25, 1.5e-20]) assert.ok(!/(^|[^\d.])0%?$/.test(M.pctText(v)), "never a bare 0");
  const b = M.budgetCard(fx("appr_dry_green"), RUN, {}, NOW); assert.ok(b.budget !== undefined);
  const odd = fx("appr_dry_green"); odd.budget.max_order_pct = 1e-25; assert.strictEqual(M.budgetCard(odd, RUN, {}, NOW).pct, NA);
});

// ================ task 18: Alerts and Telegram, Watch list and sources, Daily emails, Appearance =================================================================================================
check("T18 model: no webhook reads 'No webhook', a saved one 'A webhook is saved', and the webhook's address is in no output of the model", () => {
  assert.strictEqual(M.alerts(fx("state_plain")).webhook, "No webhook"); assert.strictEqual(M.alerts(fx("state_alerts_set")).webhook, "A webhook is saved");
  const gone = fx("state_plain"); delete gone.settings.notify_webhook_set; assert.strictEqual(M.alerts(gone).webhook, NA);
  const odd = fx("state_plain"); odd.settings.notify_webhook_set = "yes"; assert.strictEqual(M.alerts(odd).webhook, NA, "only true or false is read");
  const old = fx("state_plain"); old.settings.notify_webhook_url = "https://hooks.example.invalid/sample"; assert.strictEqual(M.alerts(old).webhook, "No webhook", "an address in the state is never read: only notify_webhook_set says");
  for (const t of strings(everything(fx("state_alerts_set"), fx("appr_live"), RUN))) assert.ok(!/hooks\.example/.test(t), t);
});
check("T18 secrets: no fixture holds a webhook address, and a save that writes or clears a secret is answered saved or removed (never the value)", () => {
  const ADDRESS = /hooks\.example|beat\.example|SECRET-PATH|FAKE-TOKEN|987654321|https?:\/\//;
  for (const [name, v] of Object.entries(raw)) {
    if (v && v.settings) { assert.ok(!Object.prototype.hasOwnProperty.call(v.settings, "notify_webhook_url"), name + " carries an address key"); }
    if (v && v.settings && v.settings.notify_webhook_set !== undefined) assert.strictEqual(typeof v.settings.notify_webhook_set, "boolean", name);
    for (const t of strings(v)) assert.ok(!ADDRESS.test(t), name + ": " + t);
  }
  assert.deepStrictEqual(raw.save_secrets_ok.body.applied, {NOTIFY_WEBHOOK_URL: "saved", HEARTBEAT_URL: "saved", TELEGRAM_BOT_TOKEN: "saved", TELEGRAM_CHAT_ID: "saved"});
  assert.deepStrictEqual(raw.save_secrets_removed.body.applied, {NOTIFY_WEBHOOK_URL: "removed", HEARTBEAT_URL: "removed", TELEGRAM_BOT_TOKEN: "removed", TELEGRAM_CHAT_ID: "removed"});
  for (const k of ["save_secrets_ok", "save_secrets_removed"]) { const o = M.outcome(JSON.parse(JSON.stringify(raw[k].body)), NOW); assert.deepStrictEqual([o.tone, o.text], ["profit", "Saved."], k); }
});
check("T18 model: the watch list holds at most the engine's number of names; more is a problem and no change; that many is fine", () => {
  const st = fx("state_plain"), names = (k) => Array.from({length: k}, (_, i) => "Sample Name " + (i + 1)).join("\n");
  assert.strictEqual(typeof M.MAX_INVESTORS, "number"); assert.strictEqual(M.watch(st).maxInvestors, M.MAX_INVESTORS);
  const ok = M.watchChanges(st, {investors: names(M.MAX_INVESTORS)}); assert.deepStrictEqual([ok.count, ok.problems.length], [1, 0]);
  const over = M.watchChanges(st, {investors: names(M.MAX_INVESTORS + 1)}); assert.deepStrictEqual([over.changes, over.count, over.problems.length], [{}, 0, 1]);
  assert.ok(/at most/i.test(over.problems.join(" ")) && over.problems.join(" ").includes(String(M.MAX_INVESTORS)), over.problems.join(" "));
  const same = M.watchChanges(st, {investors: "sample investor one\nSAMPLE INVESTOR ONE\n" + names(M.MAX_INVESTORS - 1)}); assert.strictEqual(same.problems.length, 0, "a repeated name counts once, as the engine counts it");
});

check("T18 model: pairs lists a change's own keys and values, in order, and reads nothing inherited", () => {
  assert.deepStrictEqual(M.pairs({a: 1, b: ""}), [{key: "a", value: 1}, {key: "b", value: ""}]); assert.deepStrictEqual(M.pairs(null), []); assert.deepStrictEqual(M.pairs([1]), []); assert.deepStrictEqual(M.pairs(Object.create({x: 1})), []);
});
const AL = '[data-section="st-alerts"]', WA = '[data-section="st-watch"]', EM = '[data-section="st-emails"]', AP = '[data-section="st-appearance"]';
const SAVES = {alerts: '[data-action="alerts-save"]', watch: '[data-action="watch-save"]', emails: '[data-action="emails-save"]'};
const SECT = {alerts: AL, watch: WA, emails: EM};
const fld = (sec, name) => sec + ' [data-field="' + name + '"]';
const swb = (key, want) => '[data-sw="' + key + '"][data-want="' + want + '"]';
const rmb = (name) => '[data-remove="' + name + '"]';
const SECRET = "sample-typed-secret-0001";
const PREVIEW = "/api/digest/preview";
const failOf = (k) => ({__fail: given(raw[k])});
const pathsOf = (r) => r.sent.map((x) => x.path);
const saves = (r) => r.sent.filter((x) => x.path === SAVE_PATH).map((x) => x.body);
// everything the page or the service wrote out as text (a stringified value or a log line) while fn ran, from code under ui/next: the hits that hold the secret
async function leaks(secret, fn) {
  const hits = [], real = JSON.stringify, logs = {};
  JSON.stringify = function (...a) { const out = real.apply(this, a); if (typeof out === "string" && out.includes(secret) && String(new Error().stack).split("\n")[2].includes("/ui/next/")) hits.push(out.slice(0, 60)); return out; };
  ["log", "warn", "error", "info"].forEach((k) => { logs[k] = console[k]; console[k] = (...a) => { if (a.some((x) => String(x).includes(secret))) hits.push("console." + k); logs[k].apply(console, a); }; });
  try { await fn(); } finally { JSON.stringify = real; Object.assign(console, logs); }
  return hits;
}
const shownEverywhere = (r, secret) => [r.all(), JSON.stringify(r.asks), JSON.stringify(r.toasts), r.qa("p, span, li, pre, label, h2, button").map((e) => e.textContent).join("|"), r.root.innerHTML].filter((t) => t.includes(secret));
const inputValues = (r) => r.qa("input, textarea").map((e) => e.value).join("|");

check("T18 page: the four cards are built in their places; each of the three has its own Save; every box and choice has a label tied to it; no form, frame, picture or link; Tools and Read-only are built", async () => {
  const r = pageRig(); await r.render();
  assert.deepStrictEqual(r.qa("section").map((s) => s.getAttribute("data-section")), ["st-order", "st-enable", "st-budget", "st-safeguards", "st-alerts", "st-watch", "st-emails", "st-tools", "st-appearance", "st-readonly"]);
  for (const id of ["st-alerts", "st-watch", "st-emails", "st-appearance"]) assert.ok(!/built in a later step/.test(r.text('[data-section="' + id + '"]')), id);
  for (const id of ["st-tools", "st-readonly"]) assert.ok(!/built in a later step/.test(r.text('[data-section="' + id + '"]')), id);
  for (const [k, sel] of Object.entries(SAVES)) assert.strictEqual(r.qa(sel).length, 1, k); assert.strictEqual(r.qa(AP + " [data-action]").length, 0, "Appearance has no Save");
  assert.strictEqual(r.qa("form, iframe, script, img, a, svg").length, 0);
  for (const e of r.qa(AL + " input, " + AL + " textarea, " + AL + " select, " + WA + " input, " + WA + " textarea, " + WA + " select, " + EM + " input, " + EM + " textarea, " + EM + " select")) {
    assert.ok(e.id !== "", "a box with no id"); assert.strictEqual(r.qa('label[for="' + e.id + '"]').length, 1, e.id + " has one label"); assert.ok(squash(r.q('label[for="' + e.id + '"]').textContent) !== "", e.id);
  }
  for (const g of r.qa(AL + ' [role="group"], ' + WA + ' [role="group"], ' + EM + ' [role="group"], ' + AP + ' [role="group"]')) { const by = g.getAttribute("aria-labelledby"); assert.ok(by && by.split(" ").every((i) => r.qa("#" + i).length === 1 && squash(r.q("#" + i).textContent) !== ""), "a group is named: " + g.getAttribute("aria-labelledby")); }
  assert.strictEqual(r.sent.length, 0, "showing the page sends nothing"); assert.deepStrictEqual([r.reads.state, r.reads.approvals], [1, 1]); r.leave();
});
check("T18 page: every state the engine can give draws the four cards without NaN, undefined or null; the stop changes none of them", async () => {
  assert.ok(STATES.length > 0, "no saved states to look at");
  for (const s of STATES) for (const v of [RUN, STOP, UNK]) {
    const r = pageRig({state: s, view: v, shell: true}); await r.render();
    for (const sec of [AL, WA, EM, AP]) assert.ok(!/NaN|undefined|\bnull\b|paper trading only|\[object/i.test(r.text(sec)), s + " " + sec + ": " + r.text(sec).slice(0, 200));
    for (const k of Object.keys(SAVES)) assert.strictEqual(r.q(SAVES[k]).disabled, true, s + " " + k + ": nothing changed, so nothing to save"); r.leave();
  }
});

// ---- Alerts and Telegram ----
check("T18 alerts: a saved webhook, heartbeat address, token and chat are 'Saved' and 'A webhook is saved'; none is drawn back, in the page, a box or a dialog", async () => {
  const r = pageRig({state: "state_alerts_set", shell: true}); await r.render();
  assert.strictEqual(r.text('[data-role="webhook-now"]'), "Now: A webhook is saved"); for (const k of ["heartbeat", "token", "chat"]) assert.strictEqual(r.text('[data-role="' + k + '-now"]'), "Now: Saved", k);
  assert.ok(!/hooks\.example|invalid|sample\/?$/.test(r.all() + inputValues(r) + r.root.innerHTML), "no address in the page"); assert.strictEqual(r.qa(AL + " input").filter((e) => e.getAttribute("type") === "password").length, 4, "the four secret boxes hide what is typed");
  for (const k of ["webhook", "heartbeat", "token", "chat"]) assert.strictEqual(r.q(fld(AL, k)).value, "", k + " box starts empty");
  const p = pageRig({state: "state_plain"}); await p.render(); assert.strictEqual(p.text('[data-role="webhook-now"]'), "Now: No webhook"); for (const k of ["heartbeat", "token", "chat"]) assert.strictEqual(p.text('[data-role="' + k + '-now"]'), "Now: Not set", k);
  for (const k of ["webhook", "heartbeat", "token", "chat"]) assert.ok(p.q(rmb(k)).disabled, "nothing saved, nothing to remove: " + k);
  r.leave(); p.leave();
});
check("T18 alerts: each press of Save sends only what changed: the email alone, one switch alone, a new webhook alone; a box left empty sends nothing for its key", async () => {
  const r = pageRig({state: "state_plain", answer: () => body("save_ok")}); await r.render();
  assert.ok(r.q(SAVES.alerts).disabled, "nothing changed, nothing to save"); r.q(SAVES.alerts).fire("click"); await settle(); assert.strictEqual(r.sent.length, 0);
  await typeIn(r, fld(AL, "email"), " new@example.com "); assert.ok(!r.q(SAVES.alerts).disabled); await r.click(SAVES.alerts);
  assert.deepStrictEqual(saves(r), [{notify_email_to: "new@example.com"}], "the email only"); assert.strictEqual(r.msg("alerts"), "Saved.");
  await r.click(swb("telegram_alerts", "off")); await r.click(SAVES.alerts); assert.deepStrictEqual(saves(r).pop(), {telegram_alerts: false}, "one switch only");
  await typeIn(r, fld(AL, "webhook"), SECRET); await r.click(SAVES.alerts); assert.deepStrictEqual(saves(r).pop(), {notify_webhook_url: SECRET}, "the webhook only"); assert.strictEqual(saves(r).length, 3);
  assert.deepStrictEqual(pathsOf(r), [SAVE_PATH, SAVE_PATH, SAVE_PATH]); r.leave();
});
check("T18 alerts: the email box starts with the saved email (plain text), a Telegram switch says Saved: On/Off in words, and pressing the saved position again records nothing", async () => {
  const r = pageRig({state: "state_bad_email"}); await r.render();
  assert.strictEqual(r.q(fld(AL, "email")).value, "not-an-email", "an old saved value is shown as saved");
  assert.strictEqual(r.text('[data-role="saved-telegram_alerts"]'), "Saved: On"); assert.strictEqual(r.text('[data-role="saved-telegram_commands"]'), "Saved: Off");
  assert.strictEqual(r.q(swb("telegram_alerts", "on")).getAttribute("aria-pressed"), "true"); assert.strictEqual(r.q(swb("telegram_alerts", "off")).getAttribute("aria-pressed"), "false");
  await r.click(swb("telegram_alerts", "on")); assert.ok(r.q(SAVES.alerts).disabled, "the saved position pressed: no change"); await r.click(swb("telegram_alerts", "off"));
  assert.ok(!r.q(SAVES.alerts).disabled); assert.ok(/will be switched off|Off when you save/i.test(r.text('[data-role="will-telegram_alerts"]')), r.text('[data-role="will-telegram_alerts"]'));
  await r.click(swb("telegram_alerts", "off")); assert.ok(r.q(SAVES.alerts).disabled, "pressed again: undone"); r.leave();
});
check("T18 alerts: an old bad saved email is shown as saved and does not block another change: it is not sent unless it is changed", async () => {
  const r = pageRig({state: "state_bad_email", answer: () => body("save_ok")}); await r.render();
  await r.click(swb("telegram_commands", "on")); await r.click(SAVES.alerts); assert.deepStrictEqual(saves(r), [{telegram_commands: true}]);
  await typeIn(r, fld(AL, "webhook"), "https://hooks.example.invalid/new"); await r.click(SAVES.alerts); assert.deepStrictEqual(saves(r).pop(), {notify_webhook_url: "https://hooks.example.invalid/new"});
  const w = pageRig({state: "state_bad_email", answer: () => body("save_ok")}); await w.render(); await w.click(swb("bse_deals", "off")); await w.click(SAVES.watch); assert.deepStrictEqual(saves(w), [{bse_deals: false}], "another card");
  r.leave(); w.leave();
});
check("T18 alerts: Remove sends an empty text for that secret; it is a pick that can be undone, it empties and switches off the replace box, and what is not removed is not sent", async () => {
  for (const [name, key] of [["webhook", "notify_webhook_url"], ["heartbeat", "heartbeat_url"], ["token", "telegram_bot_token"], ["chat", "telegram_chat_id"]]) {
    const r = pageRig({state: "state_alerts_set", answer: () => body("save_ok")}); await r.render(); await typeIn(r, fld(AL, name), SECRET);
    await r.click(rmb(name)); assert.strictEqual(r.q(rmb(name)).getAttribute("aria-pressed"), "true"); assert.strictEqual(r.q(fld(AL, name)).value, "", "the typed text is gone"); assert.ok(r.q(fld(AL, name)).disabled, "the replace box is off while it is removed");
    assert.ok(/removed when you save/i.test(r.text(AL)), name); await r.click(rmb(name)); assert.ok(r.q(SAVES.alerts).disabled && !r.q(fld(AL, name)).disabled, "undone");
    await r.click(rmb(name)); await r.click(SAVES.alerts); assert.deepStrictEqual(saves(r), [{[key]: ""}], name); r.leave();
  }
  const all = pageRig({state: "state_alerts_set", answer: () => body("save_ok")}); await all.render(); for (const k of ["webhook", "heartbeat", "token", "chat"]) await all.click(rmb(k)); await all.click(SAVES.alerts);
  assert.deepStrictEqual(saves(all), [{notify_webhook_url: "", heartbeat_url: "", telegram_bot_token: "", telegram_chat_id: ""}]); all.leave();
});
check("T18 alerts: a typed secret is in no text the page or the service writes (no stringified value, no log line, no dialog, no toast, no message), only in its own box, and the box is empty after ANY answer", async () => {
  const answers = {"saved": () => body("save_ok"), "refused (400)": () => failOf("save_bad_webhook"), "refused (403)": () => ({__fail: {status: 403, message: "Settings are refused here.", needsWord: null}}), "an error (500)": () => ({__fail: {status: 500, message: "The engine answered with an error (500).", needsWord: null}}),
    "unreadable 2xx": () => ({__fail: {status: 200, message: "The engine's answer could not be read.", needsWord: null}}), "no answer in time": () => ({__fail: {status: 0, message: "The engine did not answer in time.", needsWord: null}}), "a warning": () => body("save_warning")};
  for (const [what, answer] of Object.entries(answers)) for (const armed of [false, true]) {
    const r = pageRig({state: armed ? "state_armed" : "state_plain", answers: [true], answer}); await r.render();
    const hits = await leaks(SECRET, async () => { for (const k of ["webhook", "heartbeat", "token", "chat"]) await typeIn(r, fld(AL, k), SECRET); assert.ok(shownEverywhere(r, SECRET).length === 0, "typed, not shown"); await r.click(SAVES.alerts); });
    assert.deepStrictEqual(hits, [], what + " armed=" + armed); assert.strictEqual(r.sent.length, 1, what);
    assert.deepStrictEqual(shownEverywhere(r, SECRET), [], what + ": nowhere in the page"); assert.ok(!inputValues(r).includes(SECRET), what + ": cleared from every box after the answer"); assert.deepStrictEqual(r.qa(AL + " input").filter((e) => e.getAttribute("type") === "password").map((e) => e.value), ["", "", "", ""], what);
    r.leave();
  }
}, 120000);
check("T18 alerts: a secret typed and then the dialog stopped: nothing is sent; the secret is not in the dialog's rows and is cleared from its box; leaving the page leaves nothing", async () => {
  const r = pageRig({state: "state_armed", answers: [false]}); await r.render(); await typeIn(r, fld(AL, "token"), SECRET); await typeIn(r, fld(AL, "chat"), SECRET + "2");
  const hits = await leaks(SECRET, async () => { await r.click(SAVES.alerts); }); assert.deepStrictEqual(hits, []); assert.strictEqual(r.asks.length, 1); assert.strictEqual(r.sent.length, 0);
  assert.ok(!JSON.stringify(r.asks).includes(SECRET)); assert.strictEqual(r.msg("alerts"), "Nothing was sent. " + CLEARED); r.leave(); assert.ok(!r.root.innerHTML.includes(SECRET));
  const again = pageRig({state: "state_armed"}); await again.render(); assert.ok(!inputValues(again).includes(SECRET)); again.leave();
});
check("T18 alerts: the engine's own words are shown as they are: a bad email, a bad webhook, a warning after the file was saved, a refusal (403), the word REAL asked for", async () => {
  const cases = [["save_bad_email", "alerts", () => typeIn(r0, fld(AL, "email"), "x")], ["save_bad_webhook", "alerts", () => typeIn(r0, fld(AL, "webhook"), "http://x.example")]];
  let r0 = null;
  for (const [k, card, prep] of cases) {
    r0 = pageRig({state: "state_plain", answer: () => failOf(k)}); await r0.render(); await prep(); await r0.click(SAVES[card]);
    assert.strictEqual(r0.msg("alerts"), raw[k].body.error, k); assert.strictEqual(r0.q(fld(AL, k === "save_bad_email" ? "email" : "webhook")).value, k === "save_bad_email" ? "x" : "", "the email stays to be corrected; a secret is cleared"); assert.strictEqual(r0.sent.length, 1);
    assert.strictEqual(r0.q('[data-role="alerts-message"]').getAttribute("data-tone"), "loss"); r0.leave();
  }
  const w = pageRig({state: "state_plain", answer: () => body("save_warning")}); await w.render(); await w.click(swb("telegram_commands", "on")); const reads = w.reads.state; await w.click(SAVES.alerts);
  assert.strictEqual(w.msg("alerts"), raw.save_warning.body.warning); assert.strictEqual(w.q('[data-role="alerts-message"]').getAttribute("data-tone"), "warning"); assert.ok(w.reads.state > reads, "the card reads again"); w.leave();
  const f = pageRig({state: "state_plain", answer: () => ({__fail: {status: 403, message: "The engine refused: this page may not change settings.", needsWord: null}})}); await f.render(); await f.click(swb("telegram_commands", "on")); const rf = f.reads.state; await f.click(SAVES.alerts);
  assert.strictEqual(f.msg("alerts"), "The engine refused: this page may not change settings."); assert.ok(f.reads.state > rf, "a 403 is read again"); assert.ok(!/Nothing was sent/.test(f.msg("alerts"))); f.leave();
  const n = pageRig({state: "state_plain", answer: () => failOf("save_needs_real")}); await n.render(); await n.click(swb("telegram_commands", "on")); await n.click(SAVES.alerts);
  assert.strictEqual(n.msg("alerts"), "The engine asks for REAL: the saved settings are not what this page showed."); assert.strictEqual(n.sent.length, 1, "nothing is sent again by itself"); await settle(); assert.strictEqual(n.sent.length, 1); n.leave();
});
check("T18 alerts: an answer that is a success shows Saved, the card reads the engine again, and a box that was saved shows what is saved now; an answer that could not be read says it may have been saved", async () => {
  const r = pageRig({state: "state_plain", answer: () => { r.eng.state.settings.notify_email_to = "saved@example.com"; return body("save_ok"); }}); await r.render(); await typeIn(r, fld(AL, "email"), "saved@example.com"); const reads = r.reads.state;
  await r.click(SAVES.alerts); assert.strictEqual(r.msg("alerts"), "Saved."); assert.ok(r.reads.state >= reads + 2, "once before the send and once after"); assert.strictEqual(r.q(fld(AL, "email")).value, "saved@example.com"); assert.ok(r.q(SAVES.alerts).disabled, "nothing left to save"); r.leave();
  const u = pageRig({state: "state_plain", answer: () => ({__fail: {status: 200, message: "The engine's answer could not be read.", needsWord: null}})}); await u.render(); await u.click(swb("telegram_commands", "on")); const ru = u.reads.state; await u.click(SAVES.alerts);
  assert.ok(/may have been saved/.test(u.msg("alerts")) && !/Nothing was sent/.test(u.msg("alerts")), u.msg("alerts")); assert.ok(u.reads.state > ru); assert.strictEqual(u.sent.length, 1); u.leave();
  const g = pageRig({state: "state_plain", answer: () => ({ok: true, applied: {X: "y"}})}); await g.render(); await g.click(swb("telegram_commands", "on")); await g.click(SAVES.alerts); assert.ok(!/Nothing was sent/.test(g.msg("alerts"))); g.leave();
});
check("T18 alerts: an unsaved pick or box is kept when the engine refuses it plainly, and dropped when the engine may have saved it", async () => {
  const bad = pageRig({state: "state_plain", answer: () => failOf("save_bad_email")}); await bad.render(); await typeIn(bad, fld(AL, "email"), "x"); await bad.click(swb("telegram_commands", "on")); await bad.click(SAVES.alerts);
  assert.strictEqual(bad.q(fld(AL, "email")).value, "x"); assert.strictEqual(bad.q(swb("telegram_commands", "on")).getAttribute("aria-pressed"), "true", "a plain refusal keeps the pick"); bad.leave();
  const ok = pageRig({state: "state_plain", answer: () => ({__fail: {status: 500, message: "The engine answered with an error (500).", needsWord: null}})}); await ok.render(); await typeIn(ok, fld(AL, "email"), "x"); await ok.click(swb("telegram_commands", "on")); await ok.click(SAVES.alerts);
  assert.strictEqual(ok.q(fld(AL, "email")).value, "", "the engine may have saved it: the box shows what the engine says now"); assert.strictEqual(ok.q(swb("telegram_commands", "on")).getAttribute("aria-pressed"), "false"); ok.leave();
});
check("T18 alerts: a box the person did not touch follows what the engine now says; a box they typed in is kept; a pick belongs to the saved position it was made on and does not come back", async () => {
  const r = pageRig({state: "state_plain", answer: () => body("save_ok")}); await r.render(); await typeIn(r, fld(AL, "email"), "typed@example.com"); await r.click(swb("telegram_alerts", "off")); await r.click(swb("telegram_commands", "on"));
  r.eng.state.settings.telegram_alerts = false; r.eng.state.settings.telegram_commands = true; r.eng.state.settings.digest_morning = "08:00";
  await typeIn(r, fld(WA, "investors"), "Sample Investor One\nX"); await r.click(SAVES.watch); assert.strictEqual(r.sent.length, 1, "the watch card's own save (and a fresh read of the state)");
  assert.strictEqual(r.q(fld(AL, "email")).value, "typed@example.com", "typed: kept"); assert.strictEqual(r.q(fld(EM, "morning")).value, "08:00", "not typed: follows the engine");
  assert.ok(/Saved: Off/.test(r.text('[data-role="saved-telegram_alerts"]')) && /Saved: On/.test(r.text('[data-role="saved-telegram_commands"]')), "the saved positions follow the engine");
  assert.ok(!/will be switched/i.test(r.text('[data-role="will-telegram_alerts"]')) && !/will be switched/i.test(r.text('[data-role="will-telegram_commands"]')), "a pick the engine now agrees with is no change");
  assert.ok(!r.q(SAVES.alerts).disabled, "the typed email is still a change"); await r.click(SAVES.alerts); assert.deepStrictEqual(saves(r).pop(), {notify_email_to: "typed@example.com"}, "only what is still a change"); r.leave();
  const u = pageRig({state: "state_plain", answer: () => body("save_ok")}); await u.render(); await u.click(swb("telegram_alerts", "off")); u.eng.state.settings.telegram_alerts = false;
  await typeIn(u, fld(WA, "investors"), "Sample Investor One\nY"); await u.click(SAVES.watch); u.eng.state.settings.telegram_alerts = true; await typeIn(u, fld(WA, "investors"), "Sample Investor One\nZ"); await u.click(SAVES.watch);
  assert.ok(u.q(SAVES.alerts).disabled, "the engine said Off and then On again: the old pick (made on On) is not a change the person chose in that state"); assert.strictEqual(u.q(swb("telegram_alerts", "off")).getAttribute("aria-pressed"), "false"); u.leave();
  const x = pageRig({state: "state_alerts_set", answer: () => body("save_ok")}); await x.render(); await x.click(rmb("heartbeat")); x.eng.state.settings.heartbeat_set = false;
  await typeIn(x, fld(WA, "investors"), "Sample Investor One\nY"); await x.click(SAVES.watch); assert.ok(x.q(SAVES.alerts).disabled, "a removal of a secret that is no longer saved is dropped"); x.eng.state.settings.heartbeat_set = true;
  await typeIn(x, fld(WA, "investors"), "Sample Investor One\nZ"); await x.click(SAVES.watch); assert.ok(x.q(SAVES.alerts).disabled && x.q(rmb("heartbeat")).getAttribute("aria-pressed") === "false", "and it does not come back"); x.leave();
});

// ---- the REAL word, for every card that sends: only when the saved file is armed ----
const PRESS18 = {
  alerts: async (r) => { await typeIn(r, fld(AL, "email"), "armed@example.com"); await r.click(swb("telegram_commands", "on")); },
  watch: async (r) => { await typeIn(r, fld(WA, "investors"), "Sample Investor One\nSample Investor Two\nSample Investor Three"); await r.click(swb("bse_deals", "off")); },
  emails: async (r) => { await typeIn(r, fld(EM, "morning"), "08:30"); await r.click(swb("digest_bulletin", "off")); }
};
const WANT18 = {alerts: {notify_email_to: "armed@example.com", telegram_commands: true}, watch: {watch_investors: "Sample Investor One,Sample Investor Two,Sample Investor Three", bse_deals: false}, emails: {digest_morning: "08:30", digest_bulletin: false}};
check("T18 REAL: a save of any card asks for REAL in the existing dialog (an empty box, exactly that word, no other word, Stop inside) only when the saved file is armed, and sends it only after a yes", async () => {
  for (const card of Object.keys(SAVES)) {
    const no = pageRig({state: "state_armed", answers: [false], answer: () => body("save_ok")}); await no.render(); await PRESS18[card](no); await no.click(SAVES[card]);
    assert.strictEqual(no.asks.length, 1, card); hasKeys(no.asks[0], ["title", "body", "rows", "typed", "confirmLabel"]); assert.strictEqual(no.asks[0].typed, "REAL"); assert.strictEqual(no.sent.length, 0, card + ": a no sends nothing"); assert.strictEqual(no.msg(card), "Nothing was sent."); no.leave();
    const yes = pageRig({state: "state_armed", answers: [true], answer: () => body("save_ok")}); await yes.render(); await PRESS18[card](yes); await yes.click(SAVES[card]);
    assert.deepStrictEqual(saves(yes), [Object.assign({}, WANT18[card], {confirm_real: "REAL"})], card); assert.strictEqual(yes.asks.length, 1); assert.strictEqual(yes.msg(card), "Saved."); yes.leave();
    for (const plain of ["state_plain", "state_real_off", "state_halted"]) {
      const p = pageRig({state: plain, answers: [true], answer: () => body("save_ok")}); await p.render(); await PRESS18[card](p); await p.click(SAVES[card]);
      assert.strictEqual(p.asks.length, card === "alerts" ? 1 : 0, card + " " + plain + ": no word for a file that is not armed (Telegram commands on has its own plain confirmation)"); if (card === "alerts") assert.strictEqual(p.asks[0].typed, null, "no word in it"); assert.deepStrictEqual(saves(p), [WANT18[card]], card + " " + plain); p.leave();
    }
  }
}, 120000);
check("T18 REAL: the real dialog: the box starts empty, only the exact word confirms, Stop is inside, and the word and the typed secrets are nowhere afterwards", async () => {
  const dom = createDom(); const proto = dom.El.prototype; proto.showModal = function () { this.open = true; }; proto.close = function () { this.open = false; }; global.document = dom.doc;
  try {
    const Dialog = require(path.join(dir, "components", "confirmation-dialog.js")); Dialog.setEmergency({available: () => true, run: () => {}});
    const r = pageRig({state: "state_armed", answer: () => body("save_ok")}); r.deps.ask = (o) => { r.asks.push(o); return Dialog.open(o); };
    await r.render(); await typeIn(r, fld(AL, "token"), SECRET); await r.click(swb("telegram_commands", "on")); r.q(SAVES.alerts).click(); await settle();
    const input = dom.doc.querySelector("input"), confirm = dom.doc.querySelector(".dialog-confirm");
    assert.ok(input && input.value === "" && input.getAttribute("placeholder") === null, "empty box"); assert.ok(confirm.disabled); assert.ok(dom.doc.querySelector(".dialog-stop"), "Stop inside");
    assert.ok(!dom.doc.body.textContent.includes(SECRET), "the dialog does not show the secret");
    for (const w of ["real", " REAL", "REAL ", "Real", "REA", "OFF", "RAISE", "ENABLE"]) { input.type(w); assert.ok(confirm.disabled, w); }
    assert.strictEqual(r.sent.length, 0); input.type("REAL"); assert.ok(!confirm.disabled); confirm.click(); await settle();
    assert.deepStrictEqual(saves(r), [{telegram_bot_token: SECRET, telegram_commands: true, confirm_real: "REAL"}].map((b) => b)); assert.strictEqual(dom.doc.querySelectorAll("dialog").length, 0, "no dialog afterwards"); assert.ok(!dom.doc.body.textContent.includes("REAL"), "the word is not left in the dialog's document once it is answered");
    assert.ok(!inputValues(r).includes("REAL") && !inputValues(r).includes(SECRET), "no word and no secret kept in a box"); r.leave();
  } finally { delete global.document; delete proto.showModal; delete proto.close; }
});
check("T18 REAL: the confirmation names what changes in words and never a secret's value; a removal and a replacement are words", async () => {
  const r = pageRig({state: "state_armed", answers: [false]}); r.eng.state.settings.notify_webhook_set = true; r.eng.state.settings.heartbeat_set = true; await r.render();
  await typeIn(r, fld(AL, "token"), SECRET); await r.click(rmb("heartbeat")); await r.click(rmb("webhook")); await typeIn(r, fld(AL, "email"), "me@example.com"); await r.click(swb("telegram_alerts", "off")); await r.click(SAVES.alerts);
  const d = r.asks[0], text = JSON.stringify(d); assert.ok(!text.includes(SECRET) && !/hooks\.example/.test(text), text); const changing = d.rows.find((x) => /chang/i.test(x.label));
  assert.ok(changing && /webhook/i.test(changing.value) && /heartbeat/i.test(changing.value) && /token/i.test(changing.value) && /email/i.test(changing.value) && /Telegram alerts/i.test(changing.value), JSON.stringify(d.rows));
  assert.ok(d.rows.some((x) => /Real orders/.test(x.label) && x.value === "On")); assert.strictEqual(d.confirmLabel, "Save with real orders"); r.leave();
});
check("T18 REAL: the word is sent only when the dialog was answered yes and had a word; a refused or a cancelled dialog never leaves a word behind for the next press", async () => {
  const r = pageRig({state: "state_armed", answers: [false, true], answer: () => body("save_ok")}); await r.render(); await PRESS18.watch(r); await r.click(SAVES.watch); assert.strictEqual(r.sent.length, 0);
  await r.click(SAVES.watch); assert.deepStrictEqual(saves(r), [Object.assign({}, WANT18.watch, {confirm_real: "REAL"})]); await PRESS18.emails(r); r.deps.ask = () => Promise.resolve(false); await r.click(SAVES.emails); assert.strictEqual(r.sent.length, 1); r.leave();
});

// ---- everything a card or its dialog shows is compared before and after the dialog ----
const BUMP = (path_) => (e) => { const s = e.state.settings, v = s[path_]; s[path_] = typeof v === "boolean" ? !v : typeof v === "string" ? (v === "" ? "https://hooks.example.invalid/x" : v + "x") : Array.isArray(v) ? v.concat(["Another Name"]) : v === undefined ? true : null; };
const UNDER18 = {
  alerts: {"the saved email": (e) => { e.state.settings.notify_email_to = "other@example.com"; }, "a webhook appears": BUMP("notify_webhook_set"), "the heartbeat is set": BUMP("heartbeat_set"), "the token is set": BUMP("telegram_token_set"), "the chat is set": BUMP("telegram_chat_set"),
    "telegram alerts": BUMP("telegram_alerts"), "telegram commands": BUMP("telegram_commands")},
  watch: {"the investors": BUMP("investors"), "the source": (e) => { e.state.settings.watch_source = "bulk"; }, "bse deals": BUMP("bse_deals"), "flows": BUMP("flows_breadth"), "tradingview": BUMP("tradingview_screener"), "tradingview is not allowed": BUMP("tradingview_allowed"), "the market": (e) => { e.state.settings.market = "us"; e.state.settings.watch_source = "congress"; }},
  emails: {"morning on": BUMP("digest_morning_on"), "evening on": BUMP("digest_evening_on"), "the morning time": (e) => { e.state.settings.digest_morning = "07:15"; }, "the evening time": (e) => { e.state.settings.digest_evening = "16:30"; }, "the writer": (e) => { e.state.settings.digest_writer = "none"; },
    "the bulletin": BUMP("digest_bulletin"), "charts": BUMP("digest_charts"), "where emails go": BUMP("digest_channel")}
};
const UNDER_REAL = {"real orders in the engine": (e) => { e.state.live_orders = !e.state.live_orders; }, "the saved real orders flag": (e) => { e.state.settings.real_orders_persisted = false; }, "the saved automatic flag": (e) => { e.state.settings.auto_trade_persisted = false; },
  "the saved mixed flag": (e) => { e.state.settings.auto_trade_mixed = true; }, "the saved mode": (e) => { e.state.settings.mode = "recommend"; }};
const UNRELATED18 = {"a safeguard's saved position": (e) => { e.state.settings.safeguards_persisted[0].on = !e.state.settings.safeguards_persisted[0].on; }, "the starting cash": (e) => { e.state.settings.paper_starting_cash = 90000; }, "the time of the state": (e) => { e.state.now = "2026-12-15T12:00:00+05:30"; }, "the budget": (e) => { e.approvals.budget.budget = 31000; }};
check("T18 signature: anything a card shows, or its dialog shows, changing while the dialog is open sends nothing and says so (every field of each card, the engine's real-orders flags); what the card does not show changes nothing", async () => {
  for (const card of Object.keys(SAVES)) {
    const ctl = pageRig({state: "state_armed", answers: [true], answer: () => body("save_ok")}); await ctl.render(); await PRESS18[card](ctl); await ctl.click(SAVES[card]); assert.strictEqual(ctl.sent.length, 1, card + ": untouched sends once"); ctl.leave();
    for (const [what, mut] of Object.entries(UNRELATED18)) {
      const u = pageRig({state: "state_armed", answers: [() => { mut(u.eng); return true; }], answer: () => body("save_ok")}); await u.render(); await PRESS18[card](u); await u.click(SAVES[card]); assert.strictEqual(u.sent.length, 1, card + ": " + what + " is not shown by the card"); u.leave();
    }
    for (const [what, mut] of Object.entries(Object.assign({}, UNDER18[card], UNDER_REAL))) {
      const r = pageRig({state: "state_armed", answers: [() => { mut(r.eng); return true; }], answer: () => body("save_ok")}); await r.render(); await PRESS18[card](r); await r.click(SAVES[card]);
      assert.strictEqual(r.sent.length, 0, card + ": " + what); assert.ok(r.asks.length >= 1, card + ": the dialog was shown (" + what + ")"); assert.ok(/^Nothing was sent: the engine's settings changed while you looked/.test(r.msg(card)), card + " " + what + ": " + r.msg(card)); r.leave();
    }
  }
}, 120000);
check("T18 signature: the same changes between the press and the fresh read (no dialog, a file that is not armed) send nothing; what a card does not show does not hold it back", async () => {
  for (const card of Object.keys(SAVES)) {
    for (const [what, mut] of Object.entries(UNDER18[card])) {
      const r = pageRig({state: "state_plain", answer: () => body("save_ok")}); await r.render(); await PRESS18[card](r); mut(r.eng); await r.click(SAVES[card]);
      assert.strictEqual(r.sent.length, 0, card + ": " + what); assert.ok(/^Nothing was sent/.test(r.msg(card)), card + " " + what + ": " + r.msg(card)); r.leave();
    }
    for (const [what, mut] of Object.entries(UNRELATED18)) { const u = pageRig({state: "state_plain", answer: () => body("save_ok")}); await u.render(); await PRESS18[card](u); mut(u.eng); await u.click(SAVES[card]); assert.strictEqual(u.sent.length, 1, card + ": " + what); u.leave(); }
  }
}, 120000);
check("T18 signature: what the person typed is compared too: a secret or a field changed while the dialog is open sends nothing, and the secret is not in any compared text", async () => {
  const r = pageRig({state: "state_armed", answers: [() => { r.q(fld(AL, "token")).value = SECRET + "-other"; return true; }], answer: () => body("save_ok")}); await r.render(); await typeIn(r, fld(AL, "token"), SECRET);
  const hits = await leaks(SECRET, async () => { await r.click(SAVES.alerts); }); assert.deepStrictEqual(hits, []); assert.strictEqual(r.sent.length, 0, "the typed secret changed under the dialog"); assert.ok(/^Nothing was sent: what you typed changed/.test(r.msg("alerts")), r.msg("alerts")); r.leave();
  for (const [name, edit] of [["email", (x) => { x.q(fld(AL, "email")).value = "later@example.com"; }], ["investors", (x) => { x.q(fld(WA, "investors")).value = "Somebody Else"; }], ["morning", (x) => { x.q(fld(EM, "morning")).value = "07:45"; }]]) {
    const card = name === "email" ? "alerts" : name === "investors" ? "watch" : "emails"; const q = pageRig({state: "state_armed", answers: [() => { edit(q); return true; }], answer: () => body("save_ok")}); await q.render(); await PRESS18[card](q); await q.click(SAVES[card]);
    assert.strictEqual(q.sent.length, 0, name + " typed again under the dialog"); q.leave();
  }
});
check("T18 signature: the boxes and switches are off while a press is being carried out, so nothing can be edited under the dialog", async () => {
  const r = pageRig({state: "state_armed", answers: [() => { r.seen = r.qa(AL + " input, " + AL + " button").every((e) => e.disabled || e.getAttribute("data-retry") !== null || e.hasAttribute("hidden")); return true; }], answer: () => body("save_ok")}); await r.render(); await PRESS18.alerts(r); await r.click(SAVES.alerts);
  assert.strictEqual(r.seen, true, "every control of the card is off while the dialog is open"); r.leave();
});

// ---- one request for one confirmed save: across cards, across leaving and coming back, across two pages ----
check("T18 one request: a second press while the request is out sends nothing; leave and come back: the card is off with the plain reason, the other cards say another change is being sent, the late answer is said once; one request in all", async () => {
  for (const card of Object.keys(SAVES)) {
    const r = pageRig({state: "state_plain", answers: [true], answer: () => body("save_ok")}); r.held.send = {}; await r.render(); await PRESS18[card](r); await r.click(SAVES[card]); assert.strictEqual(r.sent.length, 1, card);
    const release = r.held.send.release; r.held.send = null; r.q(SAVES[card]).fire("click"); await settle(); assert.strictEqual(r.sent.length, 1, "a second press while out");
    for (const other of Object.keys(SAVES).filter((k) => k !== card)) { assert.ok(r.q(SAVES[other]).disabled, other + " is off"); r.q(SAVES[other]).fire("click"); }
    await r.reopen(); const asked = r.asks.length;
    assert.ok(r.qa(SECT[card] + " input, " + SECT[card] + " textarea, " + SECT[card] + " select, " + SECT[card] + " button[data-sw]").every((e) => e.disabled), card + ": every control off in the new page"); assert.ok(r.q(SAVES[card]).disabled);
    assert.strictEqual(r.msg(card), "A change is still being sent. Wait for the answer."); for (const other of Object.keys(SAVES).filter((k) => k !== card)) assert.strictEqual(r.msg(other), "Another change is still being sent. Wait for the answer.", other);
    r.q(SAVES[card]).fire("click"); await settle(); r.q(SAVES[card]).fire("click"); await settle(); assert.strictEqual(r.sent.length, 1); assert.strictEqual(r.asks.length, asked);
    release(); await settle(); assert.strictEqual(r.toasts.filter((t) => t.text === "Saved.").length, 1, "said once"); assert.strictEqual(r.sent.length, 1, "never sent again"); assert.strictEqual(r.msg(card), "Saved."); assert.ok(r.qa(SECT[card] + " input").every((e) => !e.disabled), "usable again"); r.leave();
  }
});
check("T18 one request: two pages alive at once, both through their dialogs, across two different cards: only ONE request goes out", async () => {
  const gates = [], hold = () => new Promise((resolve) => { gates.push(resolve); });
  const a = pageRig({state: "state_armed", answers: [hold], answer: () => body("save_ok")}); a.held.send = {}; await a.render(); await PRESS18.alerts(a);
  const b = pageRig({state: "state_armed", answers: [hold], answer: () => body("save_ok")}); b.deps.Settings = a.deps.Settings; b.page = SettingsPage.create(b.deps); await b.render(); await PRESS18.emails(b);
  a.q(SAVES.alerts).fire("click"); b.q(SAVES.emails).fire("click"); await settle(); assert.strictEqual(gates.length, 2, "both pages are in their dialogs");
  gates[0](true); await settle(); assert.strictEqual(a.sent.length, 1, "the first page's request is out and not answered"); gates[1](true); await settle();
  assert.strictEqual(a.sent.length + b.sent.length, 1, "the second page sent nothing"); assert.ok(/^(Nothing was sent: )?[Aa]nother change is still being sent\./.test(b.msg("emails")), b.msg("emails")); a.held.send.release(); await settle(); a.leave(); b.leave();
});
check("T18 one request: one confirmed save sends exactly one request whatever the answer, and a card's save with a safeguards or order change pending sends only its own card", async () => {
  for (const [what, ans] of [["ok", () => body("save_ok")], ["bad", () => failOf("save_bad_email")], ["500", () => ({__fail: {status: 500, message: "The engine answered with an error (500).", needsWord: null}})], ["needs REAL", () => failOf("save_needs_real")], ["warning", () => body("save_warning")]]) {
    const r = pageRig({state: "state_plain", answer: ans}); await r.render(); await PRESS18.alerts(r); await r.click(sgb("ASM_GSM_FILTER", "off")); await r.click(SAVES.alerts); await settle();
    assert.strictEqual(r.sent.length, 1, what); assert.deepStrictEqual(Object.keys(r.sent[0].body).sort(), ["notify_email_to", "telegram_commands"], what + ": only this card's keys"); r.leave();
  }
});
check("T18 one request: a failure while the answer is shown (a throwing toast) still sends nothing again and frees the card", async () => {
  const r = pageRig({state: "state_plain", answer: () => body("save_ok")}); r.deps.toast = () => { throw new Error("toast broke"); }; await r.render(); await PRESS18.alerts(r); await r.click(SAVES.alerts); assert.strictEqual(r.sent.length, 1);
  await PRESS18.watch(r); await r.click(SAVES.watch); assert.strictEqual(r.sent.length, 2, "the next card works"); r.leave();
});

// ---- each card keeps its own draft, and sends its own keys ----
check("T18 cards: three drafts at once: each Save sends its own keys only and leaves the other drafts as they were", async () => {
  const r = pageRig({state: "state_plain", answer: () => body("save_ok")}); await r.render(); await PRESS18.alerts(r); await PRESS18.watch(r); await PRESS18.emails(r);
  await r.click(SAVES.watch); assert.deepStrictEqual(saves(r), [WANT18.watch]); assert.strictEqual(r.q(fld(AL, "email")).value, "armed@example.com", "the other drafts stay"); assert.strictEqual(r.q(fld(EM, "morning")).value, "08:30"); assert.ok(!r.q(SAVES.alerts).disabled && !r.q(SAVES.emails).disabled);
  await r.click(SAVES.emails); assert.deepStrictEqual(saves(r).pop(), WANT18.emails); await r.click(SAVES.alerts); assert.deepStrictEqual(saves(r).pop(), WANT18.alerts); assert.strictEqual(r.sent.length, 3); r.leave();
});
check("T18 cards: the old page's other keys (market, starting cash, allowed hosts, the real-orders setting) are in no request of these cards", async () => {
  const r = pageRig({state: "state_plain", answer: () => body("save_ok")}); await r.render(); await PRESS18.alerts(r); await PRESS18.watch(r); await PRESS18.emails(r);
  for (const k of Object.keys(SAVES)) await r.click(SAVES[k]); for (const b of saves(r)) for (const key of Object.keys(b)) assert.ok(!/market|paper|hosts|forward|live_orders|auto_trade|investor$/i.test(key), key); r.leave();
});

// ---- Watch list and sources ----
check("T18 watch: one name per line (at most as many as the engine allows), sent as one comma list; a name with a comma and too many names are said and send nothing", async () => {
  const r = pageRig({state: "state_plain", answer: () => body("save_ok")}); await r.render();
  assert.strictEqual(r.q(fld(WA, "investors")).value, "Sample Investor One\nSample Investor Two"); assert.ok(new RegExp("at most " + M.MAX_INVESTORS).test(r.text(WA)), "the limit is said");
  await typeIn(r, fld(WA, "investors"), "Sample Investor One,Sample Investor Two"); assert.ok(/comma/i.test(r.text('[data-role="watch-problems"]'))); assert.ok(r.q(SAVES.watch).disabled); r.q(SAVES.watch).fire("click"); await settle(); assert.strictEqual(r.sent.length, 0);
  await typeIn(r, fld(WA, "investors"), Array.from({length: M.MAX_INVESTORS + 1}, (_, i) => "Name " + i).join("\n")); assert.ok(new RegExp("at most " + M.MAX_INVESTORS).test(r.text('[data-role="watch-problems"]'))); assert.ok(r.q(SAVES.watch).disabled);
  await typeIn(r, fld(WA, "investors"), Array.from({length: M.MAX_INVESTORS}, (_, i) => "Name " + i).join("\n")); assert.ok(!r.q(SAVES.watch).disabled); await r.click(SAVES.watch);
  assert.deepStrictEqual(saves(r), [{watch_investors: Array.from({length: M.MAX_INVESTORS}, (_, i) => "Name " + i).join(",")}]); r.leave();
});
check("T18 watch: the disclosures source offers the engine's own choices for this market (and the saved one when it is not among them); BSE deals, flows and TradingView send only when changed", async () => {
  const r = pageRig({state: "state_plain", answer: () => body("save_ok")}); await r.render(); const sel = r.q(fld(WA, "source"));
  assert.deepStrictEqual(r.qa(fld(WA, "source") + " option").map((o) => o.getAttribute("value")), M.SOURCES.in.map((o) => o.value)); assert.strictEqual(sel.value, "deals"); assert.deepStrictEqual(r.qa(fld(WA, "source") + " option").map((o) => o.textContent), M.SOURCES.in.map((o) => o.label));
  sel.choose("all"); await settle(); await r.click(swb("flows_breadth", "off")); await r.click(swb("tradingview_screener", "on")); await r.click(SAVES.watch);
  assert.deepStrictEqual(saves(r), [{watch_source: "all", flows_breadth: false, tradingview_screener: true}]); r.leave();
  const us = pageRig({state: "state_plain"}); us.eng.state.settings.market = "us"; us.eng.state.settings.watch_source = "congress"; await us.render(); assert.deepStrictEqual(us.qa(fld(WA, "source") + " option").map((o) => o.getAttribute("value")), M.SOURCES.us.map((o) => o.value)); us.leave();
  const odd = pageRig({state: "state_plain"}); odd.eng.state.settings.watch_source = "old-feed"; await odd.render(); assert.ok(odd.qa(fld(WA, "source") + " option").some((o) => o.getAttribute("value") === "old-feed" && /as saved/.test(o.textContent))); assert.strictEqual(odd.q(fld(WA, "source")).value, "old-feed"); assert.ok(odd.q(SAVES.watch).disabled); odd.leave();
});
check("T18 watch: TradingView columns are off and explained when this copy is the server's; the switch cannot be pressed and sends nothing", async () => {
  const r = pageRig({state: "state_alerts_set", answer: () => body("save_ok")}); await r.render();
  assert.ok(r.q(swb("tradingview_screener", "on")).disabled && r.q(swb("tradingview_screener", "off")).disabled); assert.ok(/Not available here/.test(r.text('[data-role="tradingview-note"]')), r.text('[data-role="tradingview-note"]'));
  r.q(swb("tradingview_screener", "on")).fire("click"); await settle(); assert.ok(r.q(SAVES.watch).disabled); r.leave();
  const p = pageRig({state: "state_plain"}); await p.render(); assert.ok(!p.q(swb("tradingview_screener", "on")).disabled); assert.strictEqual(p.text('[data-role="tradingview-note"]'), ""); p.leave();
});

// ---- Daily emails ----
check("T18 emails: morning and evening on and times in IST, the summary writer from the engine's list, bulletin and charts: each Save sends what changed; a bad time is said and sends nothing; the engine's words for a time out of range are shown", async () => {
  const r = pageRig({state: "state_plain", answer: () => body("save_ok")}); await r.render();
  assert.ok(/IST/.test(r.text('label[for="' + r.q(fld(EM, "morning")).id + '"]')) && /IST/.test(r.text('label[for="' + r.q(fld(EM, "evening")).id + '"]'))); assert.strictEqual(r.q(fld(EM, "morning")).value, "09:00"); assert.strictEqual(r.q(fld(EM, "evening")).value, "15:45");
  assert.deepStrictEqual(r.qa(fld(EM, "writer") + " option").map((o) => o.getAttribute("value")), M.WRITERS.map((o) => o.value)); assert.strictEqual(r.q(fld(EM, "writer")).value, "claude");
  await typeIn(r, fld(EM, "morning"), "25:00"); assert.ok(/hours and minutes/.test(r.text('[data-role="emails-problems"]'))); assert.ok(r.q(SAVES.emails).disabled); r.q(SAVES.emails).fire("click"); await settle(); assert.strictEqual(r.sent.length, 0);
  await typeIn(r, fld(EM, "morning"), "07:30"); await typeIn(r, fld(EM, "evening"), " 16:00 "); r.q(fld(EM, "writer")).choose("rules"); await settle(); await r.click(swb("digest_morning_on", "off")); await r.click(swb("digest_charts", "off")); await r.click(SAVES.emails);
  assert.deepStrictEqual(saves(r), [{digest_morning_on: false, digest_charts: false, digest_morning: "07:30", digest_evening: "16:00", digest_writer: "rules"}]); r.leave();
  const range = pageRig({state: "state_plain", answer: () => ({__fail: {status: 400, message: "the morning email can be sent between 05:00 and 08:30 IST", needsWord: null}})}); await range.render(); await typeIn(range, fld(EM, "morning"), "08:45"); await range.click(SAVES.emails);
  assert.strictEqual(range.msg("emails"), "the morning email can be sent between 05:00 and 08:30 IST"); assert.strictEqual(range.q(fld(EM, "morning")).value, "08:45", "kept to correct"); range.leave();
});
check("T18 emails: where the emails go is the engine's own line; a saved writer that is not in the list is shown as saved", async () => {
  const a = pageRig({state: "state_alerts_set"}); await a.render(); assert.ok(/watch service/.test(a.text('[data-role="emails-channel"]'))); a.leave();
  const b = pageRig({state: "state_plain"}); await b.render(); assert.ok(/Preview still works/.test(b.text('[data-role="emails-channel"]'))); b.eng.state.settings.digest_writer = "old-writer"; await b.reopen();
  assert.ok(b.qa(fld(EM, "writer") + " option").some((o) => o.getAttribute("value") === "old-writer" && /as saved/.test(o.textContent))); b.leave();
});

// ---- the free preview ----
const PREVIEW_ANSWER = () => ({subject: "Today: market data unavailable", text: "Line one\nLine two", html: "<p>" + MARKUP + "</p>", writer: "rules"});
const PV = {morning: '[data-action="preview-morning"]', evening: '[data-action="preview-evening"]'};
check("T18 preview: each press sends one request {kind, summary: false}, shows the engine's subject and plain text in a <pre> as text, no frame, and none of the engine's HTML; nothing is saved and nothing is read", async () => {
  for (const kind of ["morning", "evening"]) {
    const r = pageRig({state: "state_plain", answer: PREVIEW_ANSWER}); await r.render(); const reads = [r.reads.state, r.reads.approvals];
    assert.ok(/no paid|never writes|free/i.test(r.text('[data-role="preview-note"]')), r.text('[data-role="preview-note"]')); await r.click(PV[kind]);
    assert.deepStrictEqual(r.sent, [{path: PREVIEW, body: {kind, summary: false}}], kind); assert.strictEqual(r.text('[data-role="preview-subject"]'), "Today: market data unavailable");
    const pre = r.q('pre[data-role="preview-text"]'); assert.ok(pre, "a pre"); assert.strictEqual(pre.textContent, "Line one\nLine two"); assert.strictEqual(r.qa("iframe, img, script, a").length, 0);
    assert.ok(!pre.textContent.includes("<p>") && !r.all().includes("onerror") && !r.root.innerHTML.includes(MARKUP), "none of the engine's HTML is in the page"); assert.deepStrictEqual([r.reads.state, r.reads.approvals], reads, "a preview reads nothing and saves nothing");
    assert.strictEqual(r.asks.length, 0, "no dialog for a free preview"); assert.ok(r.q(SAVES.emails).disabled, "the preview changes no setting"); r.leave();
  }
});
check("T18 preview: hostile text in the subject and the body stays text; a second press while the first is out sends nothing; the engine's busy words and a failure are shown as they are", async () => {
  const h = pageRig({state: "state_plain", answer: () => ({subject: MARKUP, text: MARKUP + "\n<script>1</script>", html: MARKUP, writer: "x"})}); await h.render(); await h.click(PV.morning);
  assert.strictEqual(h.text('[data-role="preview-subject"]'), MARKUP); assert.strictEqual(h.q('[data-role="preview-text"]').textContent, MARKUP + "\n<script>1</script>"); assert.strictEqual(h.qa("img, script, iframe").length, 0); h.leave();
  const r = pageRig({state: "state_plain", answer: PREVIEW_ANSWER}); r.held.send = {}; await r.render(); await r.click(PV.morning); assert.strictEqual(r.sent.length, 1); const release = r.held.send.release; r.held.send = null;
  assert.ok(r.q(PV.morning).disabled && r.q(PV.evening).disabled, "both previews are off while one is out"); r.q(PV.morning).fire("click"); r.q(PV.evening).fire("click"); await settle(); assert.strictEqual(r.sent.length, 1); release(); await settle(); assert.strictEqual(r.sent.length, 1); assert.ok(!r.q(PV.morning).disabled); r.leave();
  const b = pageRig({state: "state_plain", answer: () => failOf("preview_busy")}); await b.render(); await b.click(PV.evening); assert.strictEqual(b.text('[data-role="preview-message"]'), raw.preview_busy.body.error); assert.strictEqual(b.sent.length, 1); assert.strictEqual(b.q('[data-role="preview-text"]').textContent, ""); b.leave();
  const t = pageRig({state: "state_plain", answer: () => ({__fail: {status: 0, message: "The engine did not answer in time.", needsWord: null}})}); await t.render(); await t.click(PV.evening); assert.ok(/did not answer in time/.test(t.text('[data-role="preview-message"]'))); assert.ok(!/may have been saved/.test(t.text('[data-role="preview-message"]'))); t.leave();
  const u = pageRig({state: "state_plain", answer: () => ({__fail: {status: 200, message: "The engine's answer could not be read.", needsWord: null}})}); await u.render(); await u.click(PV.evening); assert.ok(/could not be read/.test(u.text('[data-role="preview-message"]')) && /Nothing is saved by a preview/.test(u.text('[data-role="preview-message"]')) && !/Nothing was sent/.test(u.text('[data-role="preview-message"]')), u.text('[data-role="preview-message"]')); u.leave();
  const w = pageRig({state: "state_plain", answer: () => ({ok: true})}); await w.render(); await w.click(PV.evening); assert.ok(/did not understand/.test(w.text('[data-role="preview-message"]')) && /Nothing is saved by a preview/.test(w.text('[data-role="preview-message"]'))); assert.strictEqual(w.q('[data-role="preview-text"]').textContent, ""); w.leave();
});
check("T18 preview: leave and come back while a preview is out: both buttons are off, a press sends nothing, the late answer is shown in the new page; two pages alive at once send one request; another card's save is not held by it", async () => {
  const r = pageRig({state: "state_plain", answer: PREVIEW_ANSWER}); r.held.send = {}; await r.render(); await r.click(PV.morning); const release = r.held.send.release; r.held.send = null; await r.reopen();
  assert.ok(r.q(PV.morning).disabled && r.q(PV.evening).disabled); assert.ok(/still being built/i.test(r.text('[data-role="preview-message"]')), r.text('[data-role="preview-message"]')); r.q(PV.morning).fire("click"); r.q(PV.evening).fire("click"); await settle(); assert.strictEqual(r.sent.length, 1);
  release(); await settle(); assert.strictEqual(r.text('[data-role="preview-subject"]'), "Today: market data unavailable"); assert.strictEqual(r.sent.length, 1); assert.ok(!r.q(PV.morning).disabled); r.leave();
  const a = pageRig({state: "state_plain", answer: PREVIEW_ANSWER}); a.held.send = {}; await a.render(); const b = pageRig({state: "state_plain", answer: PREVIEW_ANSWER}); b.deps.Settings = a.deps.Settings; b.page = SettingsPage.create(b.deps); await b.render();
  a.q(PV.morning).fire("click"); b.q(PV.evening).fire("click"); await settle(); assert.strictEqual(a.sent.length + b.sent.length, 1, "one request for two pages"); a.held.send.release(); await settle(); a.leave(); b.leave();
  const s = pageRig({state: "state_plain", answer: (p) => (p === PREVIEW ? PREVIEW_ANSWER() : body("save_ok"))}); s.held.send = {}; await s.render(); await PRESS18.alerts(s); await s.click(PV.morning); s.held.send = null; await s.click(SAVES.alerts);
  assert.deepStrictEqual(s.sent.map((x) => x.path), [PREVIEW, SAVE_PATH], "a preview does not hold a save back"); s.leave();
});
check("T18 preview: it works while trading is stopped and while the saved file is armed, with no word and no dialog; a preview that arrives at a page that was left says so once and shows nowhere", async () => {
  for (const [state, view] of [["state_halted", STOP], ["state_armed", RUN]]) { const r = pageRig({state, view, answer: PREVIEW_ANSWER}); await r.render(); await r.click(PV.morning); assert.deepStrictEqual(r.sent, [{path: PREVIEW, body: {kind: "morning", summary: false}}], state); assert.strictEqual(r.asks.length, 0); r.leave(); }
  const l = pageRig({state: "state_plain", answer: PREVIEW_ANSWER}); l.held.send = {}; await l.render(); await l.click(PV.morning); l.leave(); l.held.send.release(); await settle(); assert.strictEqual(l.sent.length, 1);
});

// ---- Appearance ----
check("T18 appearance: text size and table density are classes on .shell, sends nothing, reads nothing, writes no browser storage or cookie, and says in words that it is kept for this tab only", async () => {
  const r = pageRig({state: "state_plain", shell: true}); let wrote = 0;   // (the spies sit on this page's own document and window, and on the globals a script could reach)
  Object.defineProperty(r.dom.doc, "cookie", {get() { wrote++; return ""; }, set() { wrote++; }});
  const spy = () => ({setItem() { wrote++; }, getItem() { wrote++; return null; }, removeItem() { wrote++; }, clear() { wrote++; }, key() { wrote++; return null; }, get length() { wrote++; return 0; }});
  const restore = installBrowserGlobals(r, spy);   // (a write by window, self, globalThis or the bare name, inside a try or not, reaches a spy)
  try { await r.render(); const reads = [r.reads.state, r.reads.approvals];
  assert.strictEqual(r.text('[data-role="look-note"]'), "This look lasts until you reload or close this tab. It is not saved anywhere."); assert.strictEqual(r.shell.getAttribute("class"), "shell");
  assert.strictEqual(r.q('[data-look="size"][data-want="normal"]').getAttribute("aria-pressed"), "true"); assert.strictEqual(r.q('[data-look="density"][data-want="comfortable"]').getAttribute("aria-pressed"), "true");
  await r.click('[data-look="size"][data-want="large"]'); assert.ok(r.shell.getAttribute("class").split(" ").includes("look-large")); assert.strictEqual(r.q('[data-look="size"][data-want="large"]').getAttribute("aria-pressed"), "true"); assert.ok(/Text size: Large/.test(r.text('[data-role="look-now"]')), r.text('[data-role="look-now"]'));
  await r.click('[data-look="density"][data-want="compact"]'); assert.deepStrictEqual(r.shell.getAttribute("class").split(" ").sort(), ["look-compact", "look-large", "shell"]); assert.ok(/Table rows: Compact/.test(r.text('[data-role="look-now"]')));
  await r.click('[data-look="size"][data-want="normal"]'); assert.deepStrictEqual(r.shell.getAttribute("class").split(" ").sort(), ["look-compact", "shell"], "normal takes the class away and leaves the other");
  await r.click('[data-look="density"][data-want="comfortable"]'); assert.strictEqual(r.shell.getAttribute("class"), "shell");
  assert.strictEqual(r.sent.length, 0); assert.deepStrictEqual([r.reads.state, r.reads.approvals], reads); assert.strictEqual(r.toasts.length, 0); assert.strictEqual(wrote, 0, "nothing was read or written in storage or cookies"); r.leave();
  } finally { restore(); }
});
check("T18 appearance: the look stays while the person is on this tab (leave Settings and come back: the buttons show it), only the classes this card owns are touched, and with no .shell there is nothing to change and the card says so", async () => {
  const r = pageRig({state: "state_plain", shell: "shell other"}); await r.render(); await r.click('[data-look="size"][data-want="large"]'); await r.reopen(); assert.strictEqual(r.q('[data-look="size"][data-want="large"]').getAttribute("aria-pressed"), "true"); await r.click('[data-look="size"][data-want="normal"]');
  assert.strictEqual(r.shell.getAttribute("class"), "shell other"); r.leave();
  const n = pageRig({state: "state_plain"}); await n.render(); assert.ok(n.q('[data-look="size"][data-want="large"]').disabled, "no .shell: off"); assert.ok(/Not available/.test(n.text(AP)), n.text(AP)); n.q('[data-look="size"][data-want="large"]').fire("click"); await settle(); assert.strictEqual(n.sent.length, 0); n.leave();
  const w = pageRig({state: "state_plain", shell: "shell look-large"}); await w.render(); assert.strictEqual(w.q('[data-look="size"][data-want="large"]').getAttribute("aria-pressed"), "true"); w.leave();
});
check("T18 appearance: a request that is out does not stop it, and it rides on no save: no request of any card holds a look key", async () => {
  const r = pageRig({state: "state_plain", shell: true, answer: () => body("save_ok")}); r.held.send = {}; await r.render(); await PRESS18.alerts(r); await r.click(SAVES.alerts); await r.click('[data-look="size"][data-want="large"]'); assert.ok(r.shell.getAttribute("class").includes("look-large")); r.held.send.release(); await settle();
  assert.deepStrictEqual(saves(r), [WANT18.alerts]); r.leave();
});

// ---- stopped, hostile text, keyboard ----
check("T18 stopped: every one of these cards works while trading is stopped (the engine allows it): a save and a preview are sent", async () => {
  for (const card of Object.keys(SAVES)) { const r = pageRig({state: "state_halted", view: STOP, answers: [true], answer: () => body("save_ok")}); await r.render(); await PRESS18[card](r); assert.ok(!r.q(SAVES[card]).disabled, card); await r.click(SAVES[card]); assert.deepStrictEqual(saves(r), [WANT18[card]], card); r.leave(); }
});
check("T18 hostile: engine text in names, sources, writers and emails is text only in every box, option and message; nothing is drawn as markup", async () => {
  const r = pageRig({state: "state_hostile", answer: () => ({__fail: {status: 400, message: MARKUP, needsWord: null}})}); r.eng.state.settings.watch_source = MARKUP; r.eng.state.settings.digest_writer = MARKUP; r.eng.state.settings.notify_email_to = MARKUP; await r.render();
  assert.strictEqual(r.qa("img, script, iframe, svg, a").length, 0); assert.ok(r.q(fld(WA, "investors")).value.includes(MARKUP)); assert.strictEqual(r.q(fld(AL, "email")).value, MARKUP); assert.ok(r.qa("option").some((o) => o.textContent.includes(MARKUP)));
  await r.click(swb("telegram_commands", "on")); await r.click(SAVES.alerts); assert.strictEqual(r.msg("alerts"), MARKUP); assert.strictEqual(r.qa("img, script, iframe, svg, a").length, 0); r.leave();
});
check("T18 keyboard and state in words: every switch, removal and look choice is a real button that says its state in text and aria-pressed; a card says in words what will change; a disabled Save says why or is simply off", async () => {
  const r = pageRig({state: "state_alerts_set", shell: true}); await r.render();
  for (const b of r.qa("button[data-sw], button[data-remove], button[data-look]")) { assert.strictEqual(b.tag, "button"); assert.ok(["true", "false"].includes(b.getAttribute("aria-pressed")), "aria-pressed"); assert.ok(squash(b.textContent) !== "", "has words"); assert.strictEqual(b.getAttribute("type"), "button"); }
  await typeIn(r, fld(AL, "email"), "a@example.com"); assert.ok(/will change|changing/i.test(r.text('[data-role="alerts-summary"]')) && /email/i.test(r.text('[data-role="alerts-summary"]')), r.text('[data-role="alerts-summary"]'));
  assert.strictEqual(r.q('[data-role="alerts-summary"]').getAttribute("aria-live"), "polite"); await typeIn(r, fld(AL, "email"), ""); assert.ok(/nothing is changed/i.test(r.text('[data-role="alerts-summary"]')), r.text('[data-role="alerts-summary"]')); r.leave();
});
check("T18 focus: after a dialog closes the focus goes to the card's Save when it is usable, else to the card's heading; with no dialog it is not moved to the body", async () => {
  const c = pageRig({state: "state_armed", answers: [false]}); await c.render(); await PRESS18.watch(c); await c.click(SAVES.watch); assert.ok(focused(c) === c.q(SAVES.watch), "cancelled: Save, still usable"); c.leave();
  const ok = pageRig({state: "state_armed", answers: [true], answer: () => { ok.eng.state.settings.investors = ["Sample Investor One", "Sample Investor Two", "Sample Investor Three"]; ok.eng.state.settings.bse_deals = false; return body("save_ok"); }}); await ok.render(); await PRESS18.watch(ok); await ok.click(SAVES.watch);
  assert.ok(focused(ok) === ok.q(WA + " h2"), "saved: nothing left to save, so the heading"); ok.leave();
});
check("T18 the engine unreadable: a state that could not be read leaves no box to type in, says why and offers Try again for each card; Try again reads again and sends nothing", async () => {
  const r = pageRig({state: "state_plain"}); r.eng.failState = {status: 500, message: "The engine answered with an error (500)."}; await r.render();
  for (const [id, sec] of [["st-alerts", AL], ["st-watch", WA], ["st-emails", EM]]) { assert.ok(/Could not load this/.test(r.text(sec)), id); assert.ok(!r.q('[data-retry="' + id + '"]').hasAttribute("hidden"), id); }
  r.eng.failState = null; await r.click('[data-retry="st-alerts"]'); assert.ok(r.qa(AL + " input").length > 0 && !/Could not load this/.test(r.text(AL)).valueOf()); assert.strictEqual(r.sent.length, 0); r.leave();
});

// ================ task 17: the Safeguards card ==========================================================================================================================================================
const SG = '[data-section="st-safeguards"]', SGSAVE = '[data-action="safeguards-save"]', SGMSG = '[data-role="safeguards-message"]';
const sgb = (env, want) => '[data-sg="' + env + '"][data-want="' + want + '"]';
const ENVS = ["PRICE_BAND_FILTER", "ASM_GSM_FILTER", "RESULTS_BLACKOUT_FILTER", "PLEDGE_FILTER", "INTEGRATION_CHECK", "GROWW_GTT_STOPS", "GROWW_SELL_T1", "GROWW_DDPI_CONFIRMED"];
const sgPress = async (r, env, want) => r.click(sgb(env, want));
const sentBodies = (r) => r.sent.map((x) => x.body);
const SAVE_PATH = "/api/settings";

check("T17 model: for every saved state and every row, the position a pick writes and whether it needs the word OFF come from the engine's own row (on, on_value), for the six ordinary and the two inverted safeguards", () => {
  let inverted = 0;
  for (const s of STATES) {
    const st = fx(s), rows = st.settings.safeguards_persisted;
    for (const row of rows) for (const want of [true, false]) {
      const m = M.safeguards(st, RUN, [{env: row.env, want}]), r = m.rows.find((x) => x.env === row.env);
      const changes = row.on === null || row.on !== want; const needsOff = changes && want === false;
      assert.strictEqual(r.changed, changes, s + " " + row.env + " " + want); assert.strictEqual(m.needsOff, needsOff, s + " " + row.env + " " + want);
      assert.deepStrictEqual(m.changes, changes ? {[row.setting]: want ? row.on_value : !row.on_value} : {}, s + " " + row.env);
      assert.strictEqual(r.direction, !changes ? null : want ? "on" : "off"); assert.strictEqual(r.inverted, row.on_value === false);
      if (row.on_value === false) inverted++;
      // the same pick as an object of env -> boolean says the same
      assert.deepStrictEqual(M.safeguards(st, RUN, {[row.env]: want}).changes, m.changes);
    }
  }
  assert.ok(STATES.length > 0 && inverted >= 2 * STATES.length * 2, "the inverted rows were exercised");
  const t1 = M.safeguards(fx("state_plain"), RUN, [{env: "GROWW_SELL_T1", want: false}]); assert.deepStrictEqual([t1.changes, t1.needsOff, t1.weakening], [{groww_sell_t1: true}, true, ["the T1 guard"]]);
  const dd = M.safeguards(fx("state_plain"), RUN, [{env: "GROWW_DDPI_CONFIRMED", want: false}]); assert.deepStrictEqual([dd.changes, dd.needsOff], [{groww_ddpi_confirmed: true}, true]);
  const t1on = M.safeguards(fx("state_alerts_set"), RUN, [{env: "GROWW_SELL_T1", want: true}]); assert.deepStrictEqual([t1on.changes, t1on.needsOff, t1on.canSave], [{groww_sell_t1: false}, false, true]);
});
check("T17 model: a pick list is read pair by pair (the last pick of a row counts), a pick that is not {env, want} with a boolean is ignored, and nothing about the memory's own copy of a setting is read", () => {
  const st = fx("state_plain");
  assert.deepStrictEqual(M.safeguards(st, RUN, [{env: "ASM_GSM_FILTER", want: false}, {env: "ASM_GSM_FILTER", want: true}]).changes, {}, "the last pick says protect: nothing changes");
  assert.deepStrictEqual(M.safeguards(st, RUN, [{env: "ASM_GSM_FILTER", want: true}, {env: "ASM_GSM_FILTER", want: false}]).changes, {asm_gsm_filter: false});
  for (const bad of [[{env: "ASM_GSM_FILTER", want: "no"}], [{env: "ASM_GSM_FILTER"}], [{want: false}], [null, 5, "x", []], [{env: "NOT_A_ROW", want: false}], "x", 5, null, undefined, [], {}]) assert.deepStrictEqual(M.safeguards(st, RUN, bad).changes, {}, JSON.stringify(bad));
  const mem = fx("state_plain"); mem.settings.price_band_filter = false; mem.settings.groww_sell_t1 = true; assert.deepStrictEqual(M.safeguards(mem, RUN, [{env: "PRICE_BAND_FILTER", want: true}]).changes, {}, "the saved file says it protects: nothing to change");
});
check("T17 model: each row says in words what On and Off mean for it; the two inverted ones say they read the other way round in the file and the other six say nothing of the kind; only the stop-loss row has the real-orders note", () => {
  const m = M.safeguards(fx("state_plain"), RUN, {});
  assert.deepStrictEqual(m.rows.map((r) => r.word), ["On (protects)", "On (protects)", "On (protects)", "On (protects)", "On (protects)", "Off", "On (protects)", "On (protects)"]);
  assert.deepStrictEqual(m.rows.filter((r) => r.flip !== "").map((r) => r.env), [], "how the file stores a safeguard is said in the confirmation only"); assert.deepStrictEqual(m.rows.filter((x) => x.inverted).map((x) => x.env), ["GROWW_SELL_T1", "GROWW_DDPI_CONFIRMED"]);
  assert.deepStrictEqual(m.rows.filter((r) => r.note !== "").map((r) => r.env), ["GROWW_GTT_STOPS"]);
  assert.ok(/^Real orders are on\. While this safeguard is On, a real stop-loss order is kept at Groww/.test(M.safeguards(fx("state_armed"), RUN, {}).rows[5].note)); assert.ok(/Real orders are off now/.test(m.rows[5].note));
  const none = fx("state_plain"); delete none.live_orders; assert.ok(/Whether real orders are on is not known/.test(M.safeguards(none, RUN, {}).rows[5].note)); assert.strictEqual(M.safeguards(none, RUN, {}).liveOrders, null);
  for (const r of m.rows) { assert.ok(r.label !== NA && r.guards !== ""); assert.strictEqual(r.canChange, true); }
});
check("T17 model: a row that is not known says Not known, is never left as it is by itself, can be set to its safe position (plain) and to its less safe position (needs OFF)", () => {
  const st = fx("state_mixed"), m = M.safeguards(st, RUN, {}), r = m.rows[0];
  assert.deepStrictEqual([r.word, r.on, r.changed, r.detail], ["Not known", null, false, "Not the same on every machine, or not known"]); assert.deepStrictEqual([m.canSave, m.changes, m.summary], [false, {}, "Nothing is changed."]);
  const on = M.safeguards(st, RUN, [{env: "PRICE_BAND_FILTER", want: true}]); assert.deepStrictEqual([on.canSave, on.needsOff, on.changes, on.switchOn], [true, false, {price_band_filter: true}, ["the price-band filter"]]);
  const off = M.safeguards(st, RUN, [{env: "PRICE_BAND_FILTER", want: false}]); assert.deepStrictEqual([off.canSave, off.needsOff, off.changes, off.weakening], [true, true, {price_band_filter: false}, ["the price-band filter"]]);
});
check("T17 model: stopped, stop not known, an unreadable file: switching off is unavailable in the engine's words, switching on is not; no rows or an empty list says not available", () => {
  const off = [{env: "ASM_GSM_FILTER", want: false}], on = [{env: "GROWW_GTT_STOPS", want: true}], both = off.concat(on);
  const halted = fx("state_halted"), plain = fx("state_plain");
  const w = M.safeguards(halted, STOP, off); assert.deepStrictEqual([w.canSave, w.needsOff, w.why], [false, true, M.locks(halted, STOP).safeguardOff]); assert.ok(/^Trading is stopped\. Switching a safeguard off is refused/.test(w.why));
  for (const [st, v] of [[halted, STOP], [plain, STOP], [halted, RUN]]) { const s = M.safeguards(st, v, on); assert.deepStrictEqual([s.canSave, s.needsOff, s.why], [true, false, ""]); assert.ok(M.safeguards(st, v, off).canSave === false); assert.strictEqual(M.safeguards(st, v, both).canSave, false, "one refused change keeps the whole save back"); assert.ok(M.safeguards(st, v, {}).lockLine.endsWith("Switching a safeguard on still works."), "said once on the card"); }
  const un = M.safeguards(plain, UNK, off); assert.deepStrictEqual([un.canSave, un.why], [false, M.locks(plain, UNK).safeguardOff]); assert.strictEqual(M.safeguards(plain, UNK, on).canSave, true);
  const nohalt = fx("state_plain"); delete nohalt.halt; assert.ok(/^Whether trading is stopped is not known\./.test(M.safeguards(nohalt, RUN, off).why)); assert.strictEqual(M.safeguards(nohalt, RUN, on).canSave, true);
  const bad = fx("state_unreadable_env"); const b = M.safeguards(bad, RUN, off); assert.deepStrictEqual([b.canSave, b.why], [false, "Every saved safeguard is 'not known', so this page cannot tell what that would do."]); assert.deepStrictEqual([M.safeguards(bad, RUN, on).canSave, M.safeguards(bad, RUN, on).changes], [true, {groww_gtt_stops: true}]);
  assert.strictEqual(M.safeguards(plain, RUN, {}).lockLine, ""); assert.strictEqual(M.safeguards(plain, RUN, off).lockLine, "");
  for (const x of [{settings: {}}, {}, null, undefined, {settings: {safeguards_persisted: []}}, {settings: {safeguards_persisted: "x"}}, {settings: {safeguards_persisted: [null, 5]}}]) { const a = M.safeguards(x, RUN, off); assert.deepStrictEqual([a.available, a.canSave, a.rows.length, a.why], [false, false, 0, "The saved safeguards are not available."]); }
});
check("T17 model: a row the page cannot write (no usable setting name or no on_value) cannot be changed, and says so; a hostile setting name is never written", () => {
  const st = fx("state_plain"); st.settings.safeguards_persisted[0].on_value = "yes"; st.settings.safeguards_persisted[1].setting = "Bad Name"; st.settings.safeguards_persisted[2].setting = "__proto__";
  const m = M.safeguards(st, RUN, [{env: "PRICE_BAND_FILTER", want: false}, {env: "ASM_GSM_FILTER", want: false}, {env: "RESULTS_BLACKOUT_FILTER", want: false}]);
  assert.deepStrictEqual([m.rows[0].canChange, m.rows[1].canChange, m.rows[2].canChange, m.canSave, m.changes], [false, false, false, false, {}]); assert.strictEqual(Object.getPrototypeOf(m.changes), Object.prototype);
});
check("T17 model: the summary and the names say exactly which change and which way", () => {
  const m = M.safeguards(fx("state_plain"), RUN, [{env: "ASM_GSM_FILTER", want: false}, {env: "PLEDGE_FILTER", want: false}, {env: "GROWW_GTT_STOPS", want: true}]);
  assert.strictEqual(m.summary, "Will be switched off: the ASM/GSM filter and the pledge filter. Will be switched on: GTT stop-losses at Groww."); assert.deepStrictEqual(m.weakening, ["the ASM/GSM filter", "the pledge filter"]); assert.deepStrictEqual(m.switchOn, ["GTT stop-losses at Groww"]);
  assert.deepStrictEqual(m.changed.map((c) => [c.env, c.direction, c.was]), [["ASM_GSM_FILTER", "off", "On (protects)"], ["PLEDGE_FILTER", "off", "On (protects)"], ["GROWW_GTT_STOPS", "on", "Off"]]);
  assert.strictEqual(M.safeguards(fx("state_plain"), RUN, ENVS.map((e) => ({env: e, want: false}))).offNames, "7 safeguards"); assert.strictEqual(m.offNames, "the ASM/GSM filter and the pledge filter"); assert.strictEqual(m.onNames, "GTT stop-losses at Groww");
});
check("T17 python tie: the stop-loss row's name is one of the engine's safeguards (see tests/test_next_settings.py)", () => { assert.ok(/var GTT_ROW = "GROWW_GTT_STOPS";/.test(fs.readFileSync(path.join(dir, "pages", "settings-model.js"), "utf8"))); });

// ---- the page ----
check("T17 page: the card is built in its place: one row per engine row with its words, a switch of two buttons each, no input, nothing sent by showing it, nothing drawn from the memory's copy", async () => {
  const r = pageRig(); await r.render();
  assert.deepStrictEqual(r.qa("section").map((s) => s.getAttribute("data-section")), ["st-order", "st-enable", "st-budget", "st-safeguards", "st-alerts", "st-watch", "st-emails", "st-tools", "st-appearance", "st-readonly"]);
  assert.ok(!/built in a later step/.test(r.text(SG))); assert.strictEqual(r.qa(SG + " li").length, 8); assert.strictEqual(r.qa('[data-section="st-budget"] input').length, 2, "the budget card still has its two boxes");
  assert.deepStrictEqual(r.qa(SG + " li").map((li) => li.querySelector('[data-role="sg-name"]').textContent), ["The price-band filter", "The ASM/GSM filter", "The results blackout", "The pledge filter", "The pre-market check", "GTT stop-losses at Groww", "The T1 guard", "The DDPI warning"]);
  for (const env of ENVS) { for (const w of ["on", "off"]) { const b = r.q(sgb(env, w)); assert.ok(b && b.tag === "button" && b.getAttribute("type") === "button" && b.hasAttribute("aria-pressed"), env + w); } }
  assert.strictEqual(r.qa(SG + " [aria-pressed]").length, 16);
  assert.deepStrictEqual(ENVS.map((e) => [r.q(sgb(e, "on")).getAttribute("aria-pressed"), r.q(sgb(e, "off")).getAttribute("aria-pressed")]), [["true", "false"], ["true", "false"], ["true", "false"], ["true", "false"], ["true", "false"], ["false", "true"], ["true", "false"], ["true", "false"]]);
  assert.deepStrictEqual(ENVS.map((e) => r.q(sgb(e, "on")).textContent + "|" + r.q(sgb(e, "off")).textContent), ENVS.map(() => "On (protects)|Off"));
  assert.ok(r.q(SGSAVE).disabled, "nothing changed: Save is off"); assert.strictEqual(r.text('[data-role="sg-summary"]'), "Nothing is changed."); assert.strictEqual(r.sent.length, 0); assert.strictEqual(r.reads.state, 1);
  const mem = pageRig(); mem.eng.state.settings.price_band_filter = false; mem.eng.state.settings.groww_sell_t1 = true; await mem.render(); assert.strictEqual(mem.q(sgb("PRICE_BAND_FILTER", "on")).getAttribute("aria-pressed"), "true", "the memory's copy is never drawn");
  r.leave(); mem.leave();
});
check("T17 page: every switch says in words what On and Off mean for it; the two inverted ones say they read the other way round and the others do not; the state is words, not colour", async () => {
  const r = pageRig(); await r.render(); const li = (env) => r.q(sgb(env, "on")).closest("li");
  for (const env of ENVS) {
    const row = li(env), t = squash(row.textContent), guards = fx("state_plain").settings.safeguards_persisted.find((x) => x.env === env).guards;
    assert.ok(t.includes(guards), env + ": what it guards"); assert.ok(/Saved: (On \(protects\)|Off)/.test(t), t); assert.ok(/On \(protects\)/.test(t) && !/no longer protects/.test(t), env + ": " + t);
    assert.ok(!/other way round|settings file/.test(t), env + ": the card says nothing about how the file stores it");
    const grp = row.querySelector('[role="group"]'); assert.ok(grp && grp.getAttribute("aria-labelledby") && row.querySelector('[id="' + grp.getAttribute("aria-labelledby") + '"]'), "the group is named by its heading");
  }
  const ids = r.qa("[id]").map((e) => e.getAttribute("id")); assert.strictEqual(new Set(ids).size, ids.length, "ids are unique");
  assert.ok(/Saved: Off/.test(squash(li("GROWW_GTT_STOPS").textContent)));
  assert.ok(/real stop-loss order/.test(squash(li("GROWW_GTT_STOPS").textContent)) || /no stop-loss order is placed at Groww/.test(squash(li("GROWW_GTT_STOPS").textContent)));
  assert.ok(!/stop-loss order/.test(squash(li("PRICE_BAND_FILTER").textContent)), "only that row has the note");
  await sgPress(r, "PLEDGE_FILTER", "off"); assert.ok(/Will be switched off when you save\./.test(squash(li("PLEDGE_FILTER").textContent)), "a pending change is said in words"); assert.strictEqual(r.q(sgb("PLEDGE_FILTER", "off")).getAttribute("aria-pressed"), "true");
  r.leave();
});
check("T17 page: switching one off: Save opens ONE dialog that names it and what it guards, typed OFF (empty box), and a confirm sends only that key and confirm_off, once", async () => {
  const r = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => body("save_off_ok")}); await r.render();
  await sgPress(r, "PRICE_BAND_FILTER", "off"); assert.ok(!r.q(SGSAVE).disabled); assert.strictEqual(r.text('[data-role="sg-summary"]'), "Will be switched off: the price-band filter.");
  await r.click(SGSAVE);
  assert.strictEqual(r.asks.length, 1); const d = r.asks[0]; assert.strictEqual(d.title, "Switch off the price-band filter?"); assert.strictEqual(d.typed, "OFF"); assert.strictEqual(d.confirmLabel, "Switch off"); assert.ok(!("value" in d) && !("placeholder" in d) && d.emergency !== false);
  assert.deepStrictEqual(d.rows, [{label: "Switch off", value: "The price-band filter. Now: On (protects). No longer guards: no buy of stocks with a 2 % or 5 % price band."}]);
  assert.deepStrictEqual(r.sent, [{path: SAVE_PATH, body: {price_band_filter: false, confirm_off: "OFF"}}]); assert.strictEqual(r.msg("safeguards"), "Saved."); assert.deepStrictEqual(r.q(SG + " [data-role=\"sg-summary\"]").textContent, "Nothing is changed.", "picks are cleared after the answer");
  r.leave();
});
check("T17 page: switching two off sends both in one request with one word after one dialog that lists both; switching one on and one off lists both directions", async () => {
  const r = pageRig({answers: [true], answer: () => body("save_off_ok")}); await r.render();
  await sgPress(r, "ASM_GSM_FILTER", "off"); await sgPress(r, "PLEDGE_FILTER", "off"); await r.click(SGSAVE);
  assert.strictEqual(r.asks.length, 1); assert.strictEqual(r.asks[0].title, "Switch off the ASM/GSM filter and the pledge filter?"); assert.strictEqual(r.asks[0].rows.length, 2); assert.deepStrictEqual(sentBodies(r), [{asm_gsm_filter: false, pledge_filter: false, confirm_off: "OFF"}]); r.leave();
  const m = pageRig({answers: [true], answer: () => body("save_off_ok")}); await m.render(); await sgPress(m, "GROWW_GTT_STOPS", "on"); await sgPress(m, "PLEDGE_FILTER", "off"); await m.click(SGSAVE);
  assert.strictEqual(m.asks.length, 1); assert.strictEqual(m.asks[0].typed, "OFF"); assert.deepStrictEqual(m.asks[0].rows.map((x) => x.label), ["Switch off", "Switch on"]); assert.ok(/It also switches on: GTT stop-losses at Groww\./.test(m.asks[0].body), m.asks[0].body);
  assert.ok(/^GTT stop-losses at Groww\. Now: Off\. Guards again: a stop-loss kept at Groww for each live holding\.$/.test(m.asks[0].rows[1].value), m.asks[0].rows[1].value);
  assert.deepStrictEqual(sentBodies(m), [{groww_gtt_stops: true, pledge_filter: false, confirm_off: "OFF"}]); m.leave();
  const e = pageRig({answers: [true], answer: () => body("save_off_ok")}); await e.render(); for (const env of ["PRICE_BAND_FILTER", "ASM_GSM_FILTER", "RESULTS_BLACKOUT_FILTER", "PLEDGE_FILTER"]) await sgPress(e, env, "off"); await e.click(SGSAVE);
  assert.strictEqual(e.asks[0].title, "Switch off 4 safeguards?"); assert.strictEqual(e.asks[0].rows.length, 4); e.leave();
});
check("T17 page: switching one on needs one plain confirmation and sends no word; the two inverted ones send the engine's own position", async () => {
  const r = pageRig({state: "state_alerts_set", answers: [true, true, true], answer: () => body("save_ok")}); await r.render();
  await sgPress(r, "GROWW_GTT_STOPS", "on"); await r.click(SGSAVE); assert.strictEqual(r.asks.length, 1); assert.strictEqual(r.asks[0].typed, null); assert.strictEqual(r.asks[0].title, "Switch on GTT stop-losses at Groww?"); assert.strictEqual(r.asks[0].confirmLabel, "Switch on"); assert.deepStrictEqual(sentBodies(r), [{groww_gtt_stops: true}]);
  await sgPress(r, "GROWW_SELL_T1", "on"); await r.click(SGSAVE); assert.deepStrictEqual(sentBodies(r)[1], {groww_sell_t1: false}, "the T1 guard protects when its setting is false"); assert.ok(!("confirm_off" in sentBodies(r)[1]));
  await sgPress(r, "PRICE_BAND_FILTER", "on"); await r.click(SGSAVE); assert.deepStrictEqual(sentBodies(r)[2], {price_band_filter: true}); assert.strictEqual(r.sent.length, 3); r.leave();
  const t = pageRig({answers: [true], answer: () => body("save_off_ok")}); await t.render(); await sgPress(t, "GROWW_SELL_T1", "off"); await t.click(SGSAVE); assert.deepStrictEqual(sentBodies(t), [{groww_sell_t1: true, confirm_off: "OFF"}], "off for the T1 guard is the setting ON");
  const d = pageRig({answers: [true], answer: () => body("save_off_ok")}); await d.render(); await sgPress(d, "GROWW_DDPI_CONFIRMED", "off"); await d.click(SGSAVE); assert.deepStrictEqual(sentBodies(d), [{groww_ddpi_confirmed: true, confirm_off: "OFF"}]); assert.ok(/saved as on\./.test(d.asks[0].rows[0].value), d.asks[0].rows[0].value);
  const k = pageRig({state: "state_alerts_set", answers: [true], answer: () => body("save_ok")}); await k.render(); await sgPress(k, "GROWW_SELL_T1", "on"); await k.click(SGSAVE); assert.ok(/saved as off\./.test(k.asks[0].rows[0].value), k.asks[0].rows[0].value);
  t.leave(); d.leave(); k.leave();
});
check("T17 page: an unchanged card sends nothing and opens nothing: no pick, a pick of the saved position, a pick undone", async () => {
  const r = pageRig({answers: [true]}); await r.render(); assert.ok(r.q(SGSAVE).disabled); r.q(SGSAVE).fire("click"); await settle(); assert.strictEqual(r.asks.length + r.sent.length, 0);
  await sgPress(r, "PRICE_BAND_FILTER", "on"); assert.ok(r.q(SGSAVE).disabled, "a pick of what is saved changes nothing"); r.q(SGSAVE).fire("click"); await settle();
  await sgPress(r, "PRICE_BAND_FILTER", "off"); assert.ok(!r.q(SGSAVE).disabled); await sgPress(r, "PRICE_BAND_FILTER", "off"); assert.ok(r.q(SGSAVE).disabled, "pressing the picked button again undoes it"); await sgPress(r, "PRICE_BAND_FILTER", "off"); await sgPress(r, "PRICE_BAND_FILTER", "on"); assert.ok(r.q(SGSAVE).disabled);
  r.q(SGSAVE).fire("click"); await settle(); assert.strictEqual(r.asks.length + r.sent.length, 0); r.leave();
});
const sgSet = (r, env, on) => { r.eng.state.settings.safeguards_persisted.filter((x) => x.env === env).forEach((x) => { x.on = on; }); };
check("T17 fix: pressing the button of the saved position records nothing, so it can never turn into a switch-off when the saved position later changes", async () => {
  const r = pageRig({answers: [true], answer: () => body("save_ok")}); sgSet(r, "GROWW_GTT_STOPS", false); await r.render();
  assert.strictEqual(r.q(sgb("GROWW_GTT_STOPS", "off")).getAttribute("aria-pressed"), "true"); await sgPress(r, "GROWW_GTT_STOPS", "off"); assert.ok(r.q(SGSAVE).disabled);
  await sgPress(r, "PRICE_BAND_FILTER", "off"); sgSet(r, "GROWW_GTT_STOPS", true);   // the stop-loss safeguard is switched on elsewhere
  await r.click(SGSAVE); assert.strictEqual(r.sent.length, 0);
  assert.ok(!/GTT/.test(r.text('[data-role="sg-summary"]')), r.text('[data-role="sg-summary"]'));
  if (r.asks.length === 0) await r.click(SGSAVE);
  assert.strictEqual(r.asks.length, 1); assert.ok(!/GTT/.test(JSON.stringify(r.asks[0])), "the dialog never names a safeguard that was not picked");
  assert.deepStrictEqual(sentBodies(r), [{price_band_filter: false, confirm_off: "OFF"}]); r.leave();
});
check("T17 fix: a pick is dropped when its safeguard's saved position is another one on a later read, and it does not come back", async () => {
  const r = pageRig({answers: [true, true], answer: () => body("save_ok")}); await r.render();
  await sgPress(r, "PLEDGE_FILTER", "off"); assert.ok(!r.q(SGSAVE).disabled); sgSet(r, "PLEDGE_FILTER", false);
  await r.click(SGSAVE); assert.strictEqual(r.asks.length + r.sent.length, 0); assert.ok(r.q(SGSAVE).disabled, "the pick is gone with the position it was made on");
  await sgPress(r, "ASM_GSM_FILTER", "off"); sgSet(r, "PLEDGE_FILTER", true);   // the pledge filter is switched back on elsewhere: the old pick must not act on it
  await r.click(SGSAVE); assert.strictEqual(r.sent.length, 0); if (r.asks.length === 0) await r.click(SGSAVE);
  assert.strictEqual(r.asks.length, 1); assert.ok(!/pledge/i.test(JSON.stringify(r.asks[0])), JSON.stringify(r.asks[0]));
  assert.deepStrictEqual(sentBodies(r), [{asm_gsm_filter: false, confirm_off: "OFF"}]); r.leave();
});
check("T17 page: a row that is not known says so and is never left as it is silently: On sends the plain save, Off asks for OFF, and neither pick means nothing is sent for it", async () => {
  const r = pageRig({state: "state_mixed", answers: [true, true], answer: () => body("save_ok")}); await r.render(); const row = r.q(sgb("PRICE_BAND_FILTER", "on")).closest("li");
  assert.ok(/Saved: Not the same on every machine, or not known/.test(squash(row.textContent)), squash(row.textContent)); assert.ok(/Nothing changes for this one unless you pick On or Off/.test(squash(row.textContent)));
  assert.deepStrictEqual([r.q(sgb("PRICE_BAND_FILTER", "on")).getAttribute("aria-pressed"), r.q(sgb("PRICE_BAND_FILTER", "off")).getAttribute("aria-pressed")], ["false", "false"], "neither is pressed: it is not known"); assert.ok(r.q(SGSAVE).disabled);
  await sgPress(r, "PRICE_BAND_FILTER", "on"); await r.click(SGSAVE); assert.strictEqual(r.asks[0].typed, null); assert.deepStrictEqual(sentBodies(r), [{price_band_filter: true}]);
  await sgPress(r, "PRICE_BAND_FILTER", "off"); await r.click(SGSAVE); assert.strictEqual(r.asks[1].typed, "OFF"); assert.deepStrictEqual(sentBodies(r)[1], {price_band_filter: false, confirm_off: "OFF"}); assert.ok(/Now: Not known\./.test(r.asks[1].rows[0].value)); r.leave();
});
check("T17 page: stopped: Off is unavailable for every row that protects with the engine's reason said once, On still works and sends; stop not known and an unreadable file say their own words and keep On", async () => {
  const r = pageRig({state: "state_halted", answers: [true], answer: () => body("save_halted_safeguard_back_on")}); await r.render();
  for (const env of ENVS) assert.strictEqual(r.q(sgb(env, "off")).disabled, env !== "GROWW_GTT_STOPS", "Off is off for the rows that protect: " + env);
  assert.ok(r.q(sgb("GROWW_GTT_STOPS", "on")).disabled === false && r.q(sgb("PRICE_BAND_FILTER", "on")).disabled === false);
  assert.strictEqual(r.text('[data-role="sg-lock"]'), "Trading is stopped. Switching a safeguard off is refused until it is released on the server. Switching a safeguard on still works."); assert.strictEqual((r.text(SG).match(/Trading is stopped\./g) || []).length, 1, "once");
  r.q(sgb("ASM_GSM_FILTER", "off")).fire("click"); await settle(); assert.ok(r.q(SGSAVE).disabled && r.sent.length === 0, "a press on a control that is off does nothing");
  await sgPress(r, "GROWW_GTT_STOPS", "on"); assert.ok(!r.q(SGSAVE).disabled); await r.click(SGSAVE); assert.strictEqual(r.asks.length, 1); assert.deepStrictEqual(r.asks[0].rows.map((x) => x.label), ["Trading", "Switch on"]); assert.strictEqual(r.asks[0].rows[0].value, "Stopped"); assert.deepStrictEqual(sentBodies(r), [{groww_gtt_stops: true}]); r.leave();
  const u = pageRig({state: "state_plain", view: UNK}); await u.render(); assert.ok(u.q(sgb("ASM_GSM_FILTER", "off")).disabled && !u.q(sgb("GROWW_GTT_STOPS", "on")).disabled); assert.ok(/header shows that trading is not stopped/.test(u.text('[data-role="sg-lock"]')), u.text('[data-role="sg-lock"]')); u.leave();
  const n = pageRig({state: "state_plain", view: RUN}); delete n.eng.state.halt; await n.render(); assert.ok(n.q(sgb("ASM_GSM_FILTER", "off")).disabled); assert.ok(/^Whether trading is stopped is not known\./.test(n.text('[data-role="sg-lock"]'))); n.leave();
  const b = pageRig({state: "state_unreadable_env"}); await b.render(); assert.ok(b.qa(SG + ' [data-want="off"]').every((x) => x.disabled)); assert.ok(b.qa(SG + ' [data-want="on"]').every((x) => !x.disabled)); assert.ok(/Every saved safeguard is 'not known'/.test(b.text('[data-role="sg-lock"]'))); b.leave();
});
check("T17 page: a stop that is shown by the shell or arrives with a fresh read turns Off off at once and keeps a pending Off from being sent; On is still sent", async () => {
  const r = pageRig({state: "state_plain", view: RUN, answers: [true]}); await r.render(); await sgPress(r, "ASM_GSM_FILTER", "off"); assert.ok(!r.q(SGSAVE).disabled);
  r.eng.view = STOP; r.listeners.forEach((f) => f({})); await settle(); assert.ok(r.q(SGSAVE).disabled && r.q(sgb("ASM_GSM_FILTER", "off")).disabled, "the shell's stop reaches the card without a request"); assert.ok(/^Trading is stopped\. Switching a safeguard off is refused/.test(r.text('[data-role="sg-why"]')), r.text('[data-role="sg-why"]'));
  r.q(SGSAVE).fire("click"); await settle(); assert.strictEqual(r.sent.length, 0); r.leave();
  const q = pageRig({state: "state_plain", view: RUN, answers: [true]}); await q.render(); await sgPress(q, "ASM_GSM_FILTER", "off"); q.eng.state = clone(raw.state_halted); q.eng.view = RUN; await q.click(SGSAVE); assert.strictEqual(q.asks.length, 0, "stopped at the press's own read: no dialog"); assert.strictEqual(q.sent.length, 0); assert.ok(/^Nothing was sent: Trading is stopped\. Switching a safeguard off is refused/.test(q.msg("safeguards")), q.msg("safeguards")); q.leave();
});
check("T17 page: the state read failing: no rows, the engine's words and one Try again, nothing to press; Try again brings the card back", async () => {
  const r = pageRig(); r.eng.failState = BUSY; await r.render(); assert.ok(/^Could not load this\. The engine is busy \(invented\)\.$/.test(r.text('[data-role="safeguards-error"]')), r.text('[data-role="safeguards-error"]')); assert.ok(!r.q('[data-retry="st-safeguards"]').hasAttribute("hidden")); assert.ok(r.q('[data-role="safeguards-live"]').hasAttribute("hidden"));
  r.eng.failState = null; await r.click('[data-retry="st-safeguards"]'); assert.ok(r.q('[data-retry="st-safeguards"]').hasAttribute("hidden")); assert.strictEqual(r.qa(SG + " li").length, 8); r.leave();
  const g = pageRig({state: "state_plain", answers: [true]}); await g.render(); await sgPress(g, "ASM_GSM_FILTER", "off"); g.eng.failState = BUSY; await g.click(SGSAVE); assert.strictEqual(g.sent.length, 0); assert.strictEqual(g.asks.length, 0); assert.ok(/^Nothing was sent: the engine could not be read just now\./.test(g.msg("safeguards")), g.msg("safeguards")); g.leave();
  const h = pageRig({state: "state_plain", answers: [() => { h.eng.failState = BUSY; return true; }]}); await h.render(); await sgPress(h, "ASM_GSM_FILTER", "off"); await h.click(SGSAVE); assert.strictEqual(h.asks.length, 1); assert.strictEqual(h.sent.length, 0, "unreadable after the dialog: nothing sent"); assert.ok(/^Nothing was sent: the engine could not be read after the confirmation/.test(h.msg("safeguards")), h.msg("safeguards")); h.leave();
  const nr = pageRig(); delete nr.eng.state.settings.safeguards_persisted; await nr.render(); assert.strictEqual(nr.qa(SG + " li").length, 0); assert.strictEqual(nr.text('[data-role="sg-why"]'), "The saved safeguards are not available."); assert.ok(nr.q(SGSAVE).disabled); nr.leave();
});
check("T17 page: a fresh read of the state comes before the dialog and again after it, for a save that switches off and for one that only switches on", async () => {
  for (const [env, want] of [["ASM_GSM_FILTER", "off"], ["GROWW_GTT_STOPS", "on"]]) {
    const r = pageRig({answers: [true], answer: () => body("save_ok")}); await r.render(); await sgPress(r, env, want); const before = r.reads.state; await r.click(SGSAVE);
    assert.strictEqual(r.reads.state - before >= 2, true, env + ": read before and after the dialog"); assert.strictEqual(r.sent.length, 1); r.leave();
  }
});

// every thing the card or its dialog shows, changing under the dialog: nothing is sent
const rowOf = (e, env) => e.state.settings.safeguards_persisted.find((x) => x.env === env);
const UNDER_SG = {};
for (const env of ENVS) {
  UNDER_SG["the saved position of " + env] = (e) => { const x = rowOf(e, env); x.on = x.on === true ? false : true; };
  UNDER_SG[env + " becomes not known"] = (e) => { rowOf(e, env).on = null; };
  UNDER_SG["the name of " + env] = (e) => { rowOf(e, env).label = "another name (invented)"; };
  UNDER_SG["what " + env + " guards"] = (e) => { rowOf(e, env).guards = "another guard text (invented)"; };
  UNDER_SG["the protecting value of " + env] = (e) => { const x = rowOf(e, env); x.on_value = !x.on_value; };
  UNDER_SG["the key " + env + " is written under"] = (e) => { rowOf(e, env).setting = "another_key"; };
}
Object.assign(UNDER_SG, {
  "a row is gone": (e) => { e.state.settings.safeguards_persisted.pop(); }, "a row is added": (e) => { e.state.settings.safeguards_persisted.push({env: "NEW_ONE", setting: "new_one", label: "a new one (invented)", guards: "something (invented)", on_value: true, on: true}); },
  "the rows are in another order": (e) => { e.state.settings.safeguards_persisted.reverse(); }, "the rows are gone": (e) => { delete e.state.settings.safeguards_persisted; },
  "real orders are on in the engine": (e) => { e.state.live_orders = true; }, "real orders flag is gone": (e) => { delete e.state.live_orders; },
  "the saved file's real orders flag": (e) => { e.state.settings.real_orders_persisted = true; }, "the saved file's automatic flag": (e) => { e.state.settings.auto_trade_persisted = true; }, "the saved file's mixed flag": (e) => { e.state.settings.auto_trade_mixed = true; },
  "a stop appears in the state": (e) => { e.state.halt = clone(raw.state_halted.halt); }, "the shell shows a stop": (e) => { e.view = STOP; }
});
const UNRELATED_SG = {"an unrelated setting": (e) => { e.state.settings.notify_email_to = "nobody@example.invalid"; }, "the time of the state": (e) => { e.state.now = "2026-12-15T12:00:00+05:30"; }, "the memory's copy of a safeguard": (e) => { e.state.settings.price_band_filter = false; }};
const UNDER_SG_WEAKENING_ONLY = {"the state has no stop field": (e) => { delete e.state.halt; }, "the shell's view is not known": (e) => { e.view = UNK; }};
const T17PRESSES = {"switch off": [["ASM_GSM_FILTER", "off"]], "switch on": [["GROWW_GTT_STOPS", "on"]], "both ways, with the T1 guard": [["GROWW_SELL_T1", "off"], ["GROWW_GTT_STOPS", "on"]]};
for (const pname of Object.keys(T17PRESSES)) check("T17 page: anything the card or its dialog shows changing while the dialog is open sends nothing and redraws the card with a plain message (every row field, the flags, the stop): " + pname, async () => {
  const picks = T17PRESSES[pname]; {
    const ctl = pageRig({answers: [true], answer: () => body("save_ok")}); await ctl.render(); for (const [e, w] of picks) await sgPress(ctl, e, w); await ctl.click(SGSAVE); assert.strictEqual(ctl.sent.length, 1, pname + ": untouched sends once"); ctl.leave();
    for (const [what, mut] of Object.entries(UNRELATED_SG)) {
      const u = pageRig({answers: [() => { mut(u.eng); return true; }], answer: () => body("save_ok")}); await u.render(); for (const [e, w] of picks) await sgPress(u, e, w); await u.click(SGSAVE); assert.strictEqual(u.sent.length, 1, pname + ": what the card does not show does not matter (" + what + ")"); u.leave();
    }
    for (const [what, mut] of Object.entries(Object.assign({}, UNDER_SG, pname === "switch on" ? {} : UNDER_SG_WEAKENING_ONLY))) {
      const r = pageRig({view: RUN, answers: [() => { mut(r.eng); return true; }], answer: () => body("save_ok")}); await r.render(); for (const [e, w] of picks) await sgPress(r, e, w);
      await r.click(SGSAVE); assert.strictEqual(r.sent.length, 0, pname + ": " + what); assert.ok(r.asks.length >= 1, pname + ": the dialog was shown (" + what + ")"); assert.ok(/^Nothing was sent/.test(r.msg("safeguards")), pname + " " + what + ": " + r.msg("safeguards")); r.leave();
    }
  }
}, 20000);
check("T17 page: the shell's view becoming not known under a dialog that only switches ON does not hold it back (the safer change), but a stop that appears does", async () => {
  const r = pageRig({view: RUN, answers: [() => { r.eng.view = UNK; return true; }], answer: () => body("save_ok")}); await r.render(); await sgPress(r, "GROWW_GTT_STOPS", "on"); await r.click(SGSAVE); assert.strictEqual(r.sent.length, 1); r.leave();
});
check("T17 page: the card changing between what was shown and the press's own fresh read opens no dialog, sends nothing, and shows what the engine says now", async () => {
  for (const [what, mut] of Object.entries({"a row changed": (e) => { rowOf(e, "ASM_GSM_FILTER").on = false; }, "a name changed": (e) => { rowOf(e, "PLEDGE_FILTER").label = "renamed (invented)"; }, "real orders": (e) => { e.state.live_orders = true; }})) {
    const r = pageRig({answers: [true]}); await r.render(); await sgPress(r, "PLEDGE_FILTER", "off"); mut(r.eng); await r.click(SGSAVE);
    assert.strictEqual(r.asks.length, 0, what); assert.strictEqual(r.sent.length, 0, what); assert.ok(/^Nothing was sent/.test(r.msg("safeguards")), r.msg("safeguards")); r.leave();
  }
});
check("T17 page: an armed file (automatic trading and real orders on) adds the REAL dialog after the first one, for a switch off and for a switch on; declining either sends nothing; both words go in the one request", async () => {
  const r = pageRig({state: "state_armed", answers: [true, true], answer: () => body("save_off_ok")}); await r.render(); await sgPress(r, "PRICE_BAND_FILTER", "off"); await r.click(SGSAVE);
  assert.strictEqual(r.asks.length, 2); assert.strictEqual(r.asks[0].typed, "OFF"); assert.strictEqual(r.asks[1].typed, "REAL"); assert.ok(/real/i.test(r.asks[1].title)); assert.ok(!("value" in r.asks[1]) && !("placeholder" in r.asks[1]));
  assert.deepStrictEqual(sentBodies(r), [{price_band_filter: false, confirm_real: "REAL", confirm_off: "OFF"}]); r.leave();
  const o = pageRig({state: "state_armed", answers: [true, true], answer: () => body("save_ok")}); await o.render(); await sgPress(o, "GROWW_GTT_STOPS", "on"); await o.click(SGSAVE); assert.deepStrictEqual(o.asks.map((a) => a.typed), [null, "REAL"]); assert.deepStrictEqual(sentBodies(o), [{groww_gtt_stops: true, confirm_real: "REAL"}]); o.leave();
  for (const answers of [[false], [true, false], [false, true]]) { const d = pageRig({state: "state_armed", answers: answers.slice(), answer: () => body("save_off_ok")}); await d.render(); await sgPress(d, "PRICE_BAND_FILTER", "off"); await d.click(SGSAVE); assert.strictEqual(d.sent.length, 0, JSON.stringify(answers)); assert.strictEqual(d.msg("safeguards"), "Nothing was sent."); d.leave(); }
  const p = pageRig({state: "state_plain", answers: [true]}); await p.render(); await sgPress(p, "PRICE_BAND_FILTER", "off"); await p.click(SGSAVE); assert.strictEqual(p.asks.length, 1, "a file that is not armed asks no REAL word"); p.leave();
  const m = pageRig({state: "state_auto_mixed", answers: [true, true], answer: () => body("save_ok")}); await m.render(); await sgPress(m, "GROWW_GTT_STOPS", "on"); await m.click(SGSAVE);
  assert.strictEqual(M.safeguards(fx("state_auto_mixed"), RUN, {}).needsReal, true); assert.deepStrictEqual(m.asks.map((a) => a.typed), [null, "REAL"], "conflicting AUTO_TRADE lines with real orders on: the engine asks for REAL for any save"); m.leave();
});
check("T17 page: the engine saying a word is needed (or refusing because stopped) for what the page took for safe is said plainly, the card is read again, nothing is re-sent, and a new press asks again", async () => {
  const r = pageRig({answers: [true, true], answer: () => ({__fail: {status: 400, message: raw.save_needs_off.body.error, needsWord: "OFF"}})}); await r.render(); await sgPress(r, "GROWW_GTT_STOPS", "on"); const reads = r.reads.state; await r.click(SGSAVE);
  assert.strictEqual(r.msg("safeguards"), "The engine asks for OFF: the saved settings are not what this page showed."); assert.ok(r.reads.state > reads + 1, "read again"); await settle(); assert.strictEqual(r.sent.length, 1, "no second request"); assert.strictEqual(r.asks.length, 1);
  assert.ok(r.q(SGSAVE).disabled, "the picks are gone with the answer"); await sgPress(r, "ASM_GSM_FILTER", "off"); await r.click(SGSAVE); assert.strictEqual(r.asks.length, 2, "asks again only after a new press"); assert.strictEqual(r.asks[1].typed, "OFF"); r.leave();
  const h = pageRig({answers: [true], answer: () => ({__fail: {status: 403, message: raw.save_halted_off.body.error, needsWord: null}})}); await h.render(); await sgPress(h, "ASM_GSM_FILTER", "off"); const hr = h.reads.state; await h.click(SGSAVE);
  assert.strictEqual(h.msg("safeguards"), raw.save_halted_off.body.error); assert.ok(h.reads.state > hr + 1); assert.strictEqual(h.sent.length, 1); assert.ok(h.q(SGSAVE).disabled); h.leave();
  const w = pageRig({answers: [true], answer: () => ({__fail: {status: 400, message: raw.save_needs_real.body.error, needsWord: "REAL"}})}); await w.render(); await sgPress(w, "GROWW_GTT_STOPS", "on"); await w.click(SGSAVE); assert.strictEqual(w.msg("safeguards"), "The engine asks for REAL: the saved settings are not what this page showed."); assert.strictEqual(w.sent.length, 1); w.leave();
  const o = pageRig({answers: [true], answer: () => ({__fail: {status: 0, message: "That change cannot be sent.", needsWord: null, notSent: true}})}); await o.render(); await sgPress(o, "ASM_GSM_FILTER", "off"); await o.click(SGSAVE); assert.strictEqual(o.msg("safeguards"), "Nothing was sent: That change cannot be sent."); assert.ok(!o.q(SGSAVE).disabled, "the picks are kept to correct"); o.leave();
  const n = pageRig({answers: [true], answer: () => ({__fail: {status: 0, message: "Failed to fetch", needsWord: null}})}); await n.render(); await sgPress(n, "ASM_GSM_FILTER", "off"); await n.click(SGSAVE); assert.ok(/Whether anything was saved is not known/.test(n.msg("safeguards"))); assert.ok(n.q(SGSAVE).disabled, "the picks are not kept after a request that may have been saved"); n.leave();
});
check("T17 page: one request at a time: leaving and coming back while the safeguards request is out keeps every control off with the reason, the other cards say another change is being sent, and the late answer is said once", async () => {
  const r = pageRig({answers: [true, true, true], answer: () => body("save_off_ok")}); r.held.send = {}; await r.render(); await sgPress(r, "ASM_GSM_FILTER", "off"); await r.click(SGSAVE); assert.strictEqual(r.sent.length, 1);
  assert.ok(r.qa(SG + " button").every((b) => b.disabled || b.hasAttribute("hidden")), "every control of the card is off while it is out"); assert.strictEqual(r.msg("order"), WAIT_OTHER); assert.strictEqual(r.msg("enable"), WAIT_OTHER); assert.strictEqual(r.msg("budget"), WAIT_OTHER);
  const rel = r.held.send.release; r.held.send = null; await r.reopen();
  assert.strictEqual(r.msg("safeguards"), WAIT); assert.ok(r.qa(SG + " button").every((b) => b.disabled || b.hasAttribute("hidden")), "off in the new page"); assert.strictEqual(r.msg("order"), WAIT_OTHER);
  for (const b of r.qa(SG + " button")) b.fire("click"); r.q('[data-action="enable"]').fire("click"); await settle(); assert.strictEqual(r.sent.length, 1, "nothing is sent meanwhile"); assert.strictEqual(r.asks.length, 1, "no second dialog");
  rel(); await settle(); assert.strictEqual(r.toasts.filter((t) => t.text === "Saved.").length, 1, "said once"); assert.strictEqual(r.sent.length, 1); assert.strictEqual(r.msg("safeguards"), "Saved."); assert.notStrictEqual(r.msg("order"), WAIT_OTHER); await sgPress(r, "PLEDGE_FILTER", "off"); assert.ok(!r.q(SGSAVE).disabled); r.leave();
});
check("T17 page: while another card's request is out the safeguards card is off and says why, and is free again after; a safeguards request out keeps the budget Saves off", async () => {
  const r = pageRig({state: "state_plain", approvals: "appr_dry_green", answers: [true], answer: () => body("save_ok")}); r.held.send = {}; await r.render(); await r.pickAuto(); await r.save();   // an Order mode save is out
  const rel = r.held.send.release; r.held.send = null; await r.reopen(); assert.strictEqual(r.msg("safeguards"), WAIT_OTHER); assert.ok(r.qa(SG + " button").every((b) => b.disabled || b.hasAttribute("hidden"))); for (const b of r.qa(SG + " button")) b.fire("click"); await settle(); assert.strictEqual(r.sent.length, 1);
  rel(); await settle(); assert.notStrictEqual(r.msg("safeguards"), WAIT_OTHER); assert.ok(!r.q(sgb("ASM_GSM_FILTER", "off")).disabled); r.leave();
  const s = pageRig({answers: [true], answer: () => body("save_ok")}); s.held.send = {}; await s.render(); await sgPress(s, "ASM_GSM_FILTER", "off"); await s.click(SGSAVE); const rel2 = s.held.send.release; s.held.send = null; await typeIn(s, BOX, "10000"); assert.ok(s.q(BSAVE).disabled && s.q(PSAVE).disabled && s.q('[data-action="order-save"]').disabled && s.q('[data-action="enable"]').disabled);
  await s.reopen(); assert.ok(s.q('[data-pick="auto"]').disabled && s.q('[data-action="order-save"]').disabled); rel2(); await settle(); s.leave();
  const t = pageRig({answers: [true, true], answer: () => body("save_ok")}); t.held.send = {}; await t.render(); await sgPress(t, "ASM_GSM_FILTER", "off"); await t.click(SGSAVE); const rel3 = t.held.send.release; t.held.send = null; await t.reopen(); await sgPress(t, "PLEDGE_FILTER", "off"); t.q(SGSAVE).fire("click"); await settle(); assert.strictEqual(t.sent.length, 1); rel3(); await settle(); t.leave();
});
check("T17 page: a failed late answer, an exception while the answer is shown, and one while the card is built after the confirmation all clear the controls and never send again", async () => {
  const f = pageRig({answers: [true], answer: () => ({__fail: {status: 500, message: "The engine broke (invented).", needsWord: null}})}); await f.render(); await sgPress(f, "ASM_GSM_FILTER", "off"); await f.click(SGSAVE); assert.strictEqual(f.sent.length, 1); assert.ok(/The engine broke \(invented\)\./.test(f.msg("safeguards"))); assert.ok(!f.q(sgb("PLEDGE_FILTER", "off")).disabled, "usable again"); f.leave();
  const t = pageRig({answers: [true], answer: () => body("save_ok")}); t.deps.Model = Object.assign({}, M, {outcome: () => { throw new Error("outcome broke"); }}); t.page = SettingsPage.create(t.deps); await t.render(); await sgPress(t, "ASM_GSM_FILTER", "off"); await t.click(SGSAVE);
  assert.strictEqual(t.sent.length, 1); assert.ok(/could not be shown/.test(t.msg("safeguards")), t.msg("safeguards")); assert.ok(!t.q(sgb("PLEDGE_FILTER", "off")).disabled); t.leave();
});
check("T17 page: focus returns to the Save button after a dialog (and to the card's heading when that button is off), and the page holds no other sender", async () => {
  const r = pageRig({answers: [true], answer: () => body("save_off_ok")}); await r.render(); await sgPress(r, "ASM_GSM_FILTER", "off"); await r.click(SGSAVE); assert.ok(r.q(SGSAVE).disabled, "nothing left to save");
  const head = r.q(SG + " h2"); assert.strictEqual(r.dom.doc.activeElement, head, "the Save is off now: the card's heading"); r.leave();
  const c = pageRig({answers: [false]}); await c.render(); await sgPress(c, "ASM_GSM_FILTER", "off"); await c.click(SGSAVE); assert.strictEqual(c.dom.doc.activeElement, c.q(SGSAVE), "cancelled: the Save button, still usable"); assert.strictEqual(c.msg("safeguards"), "Nothing was sent."); c.leave();
});
check("T17 page: the real dialog, the real typed box: OFF starts empty, only the exact word confirms, Stop is inside, and the word is nowhere afterwards; the words in a REAL box are not accepted for OFF", async () => {
  const dom = createDom(); const proto = dom.El.prototype; proto.showModal = function () { this.open = true; }; proto.close = function () { this.open = false; }; global.document = dom.doc;
  try {
    const Dialog = require(path.join(dir, "components", "confirmation-dialog.js")); Dialog.setEmergency({available: () => true, run: () => {}});
    const r = pageRig({answer: () => body("save_off_ok")}); r.deps.ask = (o) => { r.asks.push(o); return Dialog.open(o); };
    await r.render(); await sgPress(r, "ASM_GSM_FILTER", "off"); r.q(SGSAVE).click(); await settle();
    const input = dom.doc.querySelector("input"), confirm = dom.doc.querySelector(".dialog-confirm");
    assert.ok(input && input.value === "" && input.getAttribute("placeholder") === null, "empty box"); assert.ok(confirm.disabled); assert.ok(dom.doc.querySelector(".dialog-stop"), "Stop inside");
    for (const w of ["off", " OFF", "OFF ", "Off", "OF", "REAL", "RAISE", "ENABLE"]) { input.type(w); assert.ok(confirm.disabled, w); }
    assert.strictEqual(r.sent.length, 0); input.type("OFF"); assert.ok(!confirm.disabled); confirm.click(); await settle();
    assert.deepStrictEqual(sentBodies(r), [{asm_gsm_filter: false, confirm_off: "OFF"}]); assert.strictEqual(dom.doc.querySelectorAll("input, dialog").length, 0, "no box and no word afterwards"); assert.ok(!/OFF/.test(r.qa(SG + " input").map((x) => x.value).join("")));
    r.leave();
  } finally { delete global.document; delete proto.showModal; delete proto.close; }
});
check("T17 page: engine text (a name, a guard, a setting) is shown as text only, in the card and in the dialog; a hostile setting name sends nothing", async () => {
  const r = pageRig({answers: [true], answer: () => body("save_off_ok")}); r.eng.state.settings.safeguards_persisted[1].label = MARKUP; r.eng.state.settings.safeguards_persisted[1].guards = MARKUP; await r.render();
  assert.strictEqual(r.qa("img, script, iframe, svg, a").length, 0); assert.ok(r.text(SG).includes(MARKUP)); await sgPress(r, "ASM_GSM_FILTER", "off"); await r.click(SGSAVE);
  assert.ok(r.asks[0].title.includes(MARKUP) && r.asks[0].rows[0].value.includes(MARKUP)); assert.strictEqual(r.qa("img, script, iframe, svg, a").length, 0); r.leave();
  const e = pageRig({answers: [true]}); e.eng.state.settings.safeguards_persisted[1].setting = "__proto__"; await e.render(); assert.ok(e.q(sgb("ASM_GSM_FILTER", "off")).disabled, "a row the page cannot write cannot be picked"); e.leave();
  const h = pageRig({state: "state_hostile"}); await h.render(); assert.strictEqual(h.qa("img, script, iframe, svg, a").length, 0); h.leave();
});
check("T17 page: every state the engine can give draws the card without NaN, undefined or null, and never says Paper trading only", async () => {
  assert.ok(STATES.length > 0, "no saved states to look at");
  for (const s of STATES) for (const v of [RUN, STOP, UNK]) { const r = pageRig({state: s, view: v}); await r.render(); const t = r.text(SG); assert.ok(!/NaN|undefined|\bnull\b|paper trading only/i.test(t), s + ": " + t.slice(0, 200)); assert.strictEqual(r.qa(SG + " li").length, 8, s); r.leave(); }
});

check("T17 page: two pages alive at once, both through their dialogs: only ONE request goes out, the second says another change is still being sent (the page's own guard is not the only one)", async () => {
  const gates = [], hold = () => new Promise((resolve) => { gates.push(resolve); });
  const a = pageRig({answers: [hold], answer: () => body("save_ok")}); a.held.send = {}; await a.render(); await sgPress(a, "ASM_GSM_FILTER", "off");
  const b = pageRig({answers: [hold], answer: () => body("save_ok")}); b.deps.Settings = a.deps.Settings; b.page = SettingsPage.create(b.deps); await b.render(); await sgPress(b, "PLEDGE_FILTER", "off");
  a.q(SGSAVE).fire("click"); b.q(SGSAVE).fire("click"); await settle(); assert.strictEqual(gates.length, 2, "both pages are in their dialogs");
  gates[0](true); await settle(); assert.strictEqual(a.sent.length, 1, "the first page's request is out and not answered"); gates[1](true); await settle();
  assert.strictEqual(a.sent.length + b.sent.length, 1, "the second page sent nothing"); assert.ok(/^Nothing was sent: another change is still being sent\./.test(b.msg("safeguards")), b.msg("safeguards"));
  a.held.send.release(); await settle(); a.leave(); b.leave();
});

// ---- fix round (task 18): secrets, autofill ----
const SECRET_NAMES = ["webhook", "heartbeat", "token", "chat"];
const CLEARED = "What you typed in the secret boxes was cleared. Type it again if you still want it saved.";
const typeSecrets = async (r) => { let k = 0; for (const n of SECRET_NAMES) await typeIn(r, fld(AL, n), SECRET + "-" + n + (k++)); };
const boxValues = (r) => SECRET_NAMES.map((n) => r.q(fld(AL, n)).value);
check("T18 fix: the four secret boxes are password boxes that tell the browser they hold a new secret (autocomplete new-password), so a saved login is never filled in and sent", async () => {
  const r = pageRig({state: "state_plain"}); await r.render();
  for (const n of SECRET_NAMES) { const b = r.q(fld(AL, n)); assert.strictEqual(b.getAttribute("type"), "password", n); assert.strictEqual(b.getAttribute("autocomplete"), "new-password", n); }
  r.leave();
});
check("T18 fix: a typed secret does not stay in its box when the dialog is cancelled, when the engine's settings changed while you looked, or when what you typed changed while you were asked; the card says so in words, and nothing is sent", async () => {
  const open = async (o) => { const r = pageRig(Object.assign({state: "state_armed"}, o)); await r.render(); await typeSecrets(r); return r; };
  const cancelled = await open({answers: [false]}); await cancelled.click(SAVES.alerts);
  const changed = await open({answers: [() => { changed.eng.state.settings.notify_email_to = "someone@example.invalid"; return true; }]}); await typeIn(changed, fld(AL, "email"), "armed@example.com"); await changed.click(SAVES.alerts);
  const retyped = await open({answers: [() => { retyped.q(fld(AL, "token")).value = SECRET + "-other"; return true; }]}); await retyped.click(SAVES.alerts);
  const early = await open({state: "state_plain"}); await typeIn(early, fld(AL, "email"), "armed@example.com"); UNDER18.alerts[Object.keys(UNDER18.alerts)[0]](early.eng); await early.click(SAVES.alerts);
  for (const [what, r] of [["dialog cancelled", cancelled], ["engine changed under the dialog", changed], ["typed text changed under the dialog", retyped], ["engine changed before the dialog", early]]) {
    assert.strictEqual(r.sent.length, 0, what); assert.deepStrictEqual(boxValues(r), ["", "", "", ""], what + ": every secret box is empty");
    assert.ok(r.msg("alerts").endsWith(CLEARED), what + ": " + r.msg("alerts")); assert.ok(/^Nothing was sent/.test(r.msg("alerts")), what);
    assert.deepStrictEqual(shownEverywhere(r, SECRET), [], what + ": no secret in any text"); r.leave();
  }
  // with no secret typed the words do not claim anything was cleared
  const plain = pageRig({state: "state_armed", answers: [false]}); await plain.render(); await typeIn(plain, fld(AL, "email"), "armed@example.com"); await plain.click(SAVES.alerts);
  assert.strictEqual(plain.msg("alerts"), "Nothing was sent."); assert.strictEqual(plain.q(fld(AL, "email")).value, "armed@example.com", "the email stays to be pressed again"); plain.leave();
});
check("T18 fix: the secret boxes are emptied even when wording or drawing the answer throws (the request itself went out once)", async () => {
  const proto = createDom().El.prototype, orig = proto.setAttribute;
  try {
    // drawing throws as soon as the answer is in
    let boom = false; const r = pageRig({state: "state_plain", answer: () => { boom = true; return body("save_ok"); }}); await r.render(); await typeSecrets(r);
    proto.setAttribute = function (k, v) { if (boom) throw new Error("drawing broke (invented)"); return orig.call(this, k, v); };
    await r.click(SAVES.alerts); assert.strictEqual(r.sent.length, 1); assert.deepStrictEqual(boxValues(r), ["", "", "", ""], "drawing threw"); r.leave();
  } finally { proto.setAttribute = orig; }
  // wording the answer throws
  const w = pageRig({state: "state_plain", answer: () => ({get ok() { throw new Error("wording broke (invented)"); }, get applied() { throw new Error("wording broke (invented)"); }, get status() { throw new Error("wording broke (invented)"); }, get error() { throw new Error("wording broke (invented)"); }})});
  await w.render(); await typeSecrets(w); await w.click(SAVES.alerts); assert.strictEqual(w.sent.length, 1); assert.deepStrictEqual(boxValues(w), ["", "", "", ""], "wording threw"); w.leave();
});

// ---- fix round (task 18): what is typed is read as the engine reads it ----
check("T18 fix: a time typed as 8:05 is accepted and sent as 08:05; a time that is the saved one in other words sends nothing; the engine's own refusals stay refused", () => {
  const st = fx("state_plain");
  assert.deepStrictEqual(M.emailsChanges(st, {morning: "8:05"}).changes, {digest_morning: "08:05"});
  assert.deepStrictEqual(M.emailsChanges(st, {evening: " 16:5 "}).problems.length, 1);
  assert.deepStrictEqual(M.emailsChanges(st, {morning: "9:00"}).changes, {}, "9:00 is the saved 09:00");
  for (const bad of ["24:00", "8:60", "8:5", "", "9", "09:00:00", "٨:٠٥"]) assert.strictEqual(M.emailsChanges(st, {morning: bad}).problems.length, 1, bad);
  assert.strictEqual(M.timeOf("7:07"), "07:07"); assert.strictEqual(M.timeOf("07:07"), "07:07"); assert.strictEqual(M.timeOf(5), null);
  const odd = fx("state_plain"); odd.settings.digest_morning = "8:05"; assert.strictEqual(M.emails(odd).morning, "08:05", "a saved 8:05 is shown the way the engine reads it");
});
check("T18 fix: names are counted as the engine counts them (inner spaces squeezed before names are compared and the limit of 10 is judged), and what is sent is the squeezed, de-duplicated list", () => {
  const st = fx("state_plain");
  assert.deepStrictEqual(M.watchChanges(st, {investors: "Sample   Investor  One\nSample Investor Two"}).changes, {}, "the same two names as saved");
  assert.deepStrictEqual(M.watchChanges(st, {investors: "Sample  Investor   Three\nSAMPLE INVESTOR THREE\nsample investor three"}).changes, {watch_investors: "Sample Investor Three"});
  const ten = Array.from({length: 10}, (_, i) => "Sample Name " + (i + 1)).join("\n");
  assert.strictEqual(M.watchChanges(st, {investors: ten + "\nSample  Name   1"}).problems.length, 0, "a repeat that differs only in inner spaces counts once");
  assert.strictEqual(M.watchChanges(st, {investors: ten + "\nSample Name 11"}).problems.length, 1);
  assert.deepStrictEqual(M.investorList("A\nB\nC").names, ["A", "B", "C"]);
  assert.strictEqual(M.investorList("Sample  One\u00a0Two").names[0], "Sample One Two");
});
check("T18 fix: through the page, 8:05 in the morning box and a name with doubled spaces are sent in the form the engine saves", async () => {
  const r = pageRig({state: "state_plain", answer: () => body("save_ok")}); await r.render(); await typeIn(r, fld(EM, "morning"), "8:05"); await r.click(SAVES.emails);
  assert.deepStrictEqual(saves(r), [{digest_morning: "08:05"}]); r.leave();
  const w = pageRig({state: "state_plain", answer: () => body("save_ok")}); await w.render(); await typeIn(w, fld(WA, "investors"), "Sample  Investor One\nSample Investor   Two\nNew   Name"); await w.click(SAVES.watch);
  assert.deepStrictEqual(saves(w), [{watch_investors: "Sample Investor One,Sample Investor Two,New Name"}]); w.leave();
});

// ---- fix round (task 18): gaps the review found ----
check("T18 fix: an email that differs from the saved one only by spaces around it is not a change and sends nothing (it is compared trimmed)", async () => {
  const st = fx("state_plain"); st.settings.notify_email_to = "saved@example.com";
  for (const typed of ["saved@example.com  ", "   saved@example.com", " saved@example.com\u00a0"]) assert.deepStrictEqual(M.alertsChanges(st, {email: typed}).changes, {}, JSON.stringify(typed));
  assert.deepStrictEqual(M.alertsChanges(st, {email: " other@example.com "}).changes, {notify_email_to: "other@example.com"}, "a real change is sent trimmed");
  const r = pageRig({state: "state_plain", answer: () => body("save_ok")}); r.eng.state.settings.notify_email_to = "saved@example.com"; await r.render();
  await typeIn(r, fld(AL, "email"), "saved@example.com   "); assert.ok(r.q(SAVES.alerts).disabled, "only spaces added: nothing to save"); r.q(SAVES.alerts).fire("click"); await settle(); assert.strictEqual(r.sent.length, 0);
  await r.click(swb("telegram_commands", "on")); await r.click(SAVES.alerts); assert.deepStrictEqual(saves(r), [{telegram_commands: true}], "the spaces alone add nothing to what is sent"); r.leave();
});
check("T18 fix: the budget card switches off its own two boxes only, never the boxes of the other cards (asked of the budget card's own painting, with nothing else painting after it)", async () => {
  const Orders = require(path.join(dir, "pages", "settings-orders.js"));
  const r = pageRig({state: "state_plain"}); await r.render();
  const mine = (e) => r.qa('[data-section="st-budget"] [data-field]').includes(e), others = r.qa("[data-field]").filter((e) => !mine(e));
  assert.ok(others.length >= 8 && r.qa('[data-section="st-budget"] [data-field]').length === 2, "the other cards have boxes of their own"); assert.ok(others.every((e) => !e.disabled), "all on to begin with");
  Orders.paintBudget(r.root, {state: clone(raw.state_plain), approvals: clone(raw.appr_dry_green), stopView: RUN, picked: null, picks: [], typed: {}, busy: "alerts", msgs: {}, errors: {state: null, approvals: null}, now: NOW});
  assert.ok(r.qa('[data-section="st-budget"] [data-field]').every((e) => e.disabled), "the budget card's boxes are off while a request is out");
  assert.deepStrictEqual(others.filter((e) => e.disabled).map((e) => e.getAttribute("data-field")), [], "no box of another card was touched"); r.leave();
});
check("T18 fix: a safeguard pick whose saved position moved on a read that came with no press is gone straight after that read's drawing (the summary and Save show it)", async () => {
  const r = pageRig({state: "state_plain", answer: () => body("save_ok")}); await r.render(); await sgPress(r, "ASM_GSM_FILTER", "off");
  assert.ok(/Will be switched off: /.test(r.text(SG)), "picked"); assert.ok(!r.q(SGSAVE).disabled);
  rowOf(r.eng, "ASM_GSM_FILTER").on = null;   // the engine's row now says another position: no press on this card, only another card's save and the read after it
  await typeIn(r, fld(AL, "email"), "armed@example.com"); await r.click(SAVES.alerts); assert.strictEqual(r.sent.length, 1, "the other card's own save went out");
  assert.ok(/Nothing is changed\./.test(r.text(SG)) && !/Will be switched off/.test(r.text(SG)), r.text(SG)); assert.ok(r.q(SGSAVE).disabled, "Save shows the pick is gone");
  assert.strictEqual(r.q(sgb("ASM_GSM_FILTER", "off")).getAttribute("aria-pressed"), "false"); r.leave();
});
check("T18 fix: the Order mode, Enable and Safeguards cards hold no text box, text area or choice list at all, in every state and every approvals reading", async () => {
  let seen = 0;
  for (const s of STATES) for (const a of APPROVALS) {
    const r = pageRig({state: s, approvals: a}); await r.render();
    for (const id of ["st-order", "st-enable", "st-safeguards"]) { assert.ok(r.q('[data-section="' + id + '"]'), id); assert.strictEqual(r.qa('[data-section="' + id + '"] input, [data-section="' + id + '"] textarea, [data-section="' + id + '"] select').length, 0, s + " " + a + " " + id); seen++; }
    r.leave();
  }
  assert.ok(STATES.length > 0 && APPROVALS.length > 0 && seen >= 3 * STATES.length * APPROVALS.length, "every state was looked at");
});
const DROPPED = "A safeguard you had picked was changed elsewhere, so that pick was dropped. Check the card and pick again if you still want it.";
const SGDROP = '[data-role="sg-dropped"]';
check("T18 fix: when a pick is dropped because the saved position changed, the Safeguards card says so in one plain line; it goes on the next pick or save, and it never sends anything", async () => {
  const r = pageRig({state: "state_plain", answers: [true, true], answer: () => body("save_ok")}); await r.render(); assert.strictEqual(r.text(SGDROP), "", "nothing dropped, nothing said");
  await sgPress(r, "ASM_GSM_FILTER", "off"); assert.strictEqual(r.text(SGDROP), "", "a pick that stands says nothing");
  rowOf(r.eng, "ASM_GSM_FILTER").on = null; await typeIn(r, fld(AL, "email"), "armed@example.com"); await r.click(SAVES.alerts);
  assert.strictEqual(r.sent.length, 1, "only the other card's own save went out"); assert.strictEqual(r.sent[0].path, SAVE_PATH); assert.deepStrictEqual(r.sent[0].body, {notify_email_to: "armed@example.com"});
  assert.strictEqual(r.text(SGDROP), DROPPED); assert.ok(r.text(SG).includes(DROPPED), "the line is part of the card"); assert.ok(r.q(SGSAVE).disabled, "and nothing is left to save");
  await r.click(SAVES.watch); assert.strictEqual(r.text(SGDROP), DROPPED, "another card's drawing leaves it");
  await sgPress(r, "PLEDGE_FILTER", "off"); assert.strictEqual(r.text(SGDROP), "", "the next pick takes it away");
  // it comes back for a second drop, and a save of this card takes it away too
  rowOf(r.eng, "PLEDGE_FILTER").on = null; await typeIn(r, fld(AL, "email"), "second@example.com"); await r.click(SAVES.alerts); assert.strictEqual(r.text(SGDROP), DROPPED);
  await sgPress(r, "ASM_GSM_FILTER", "on"); assert.strictEqual(r.text(SGDROP), "", "pick again"); await sgPress(r, "PRICE_BAND_FILTER", "off"); assert.strictEqual(r.text(SGDROP), "");
  rowOf(r.eng, "ASM_GSM_FILTER").on = false; await typeIn(r, fld(AL, "email"), "third@example.com"); await r.click(SAVES.alerts); assert.strictEqual(r.text(SGDROP), DROPPED, "dropped again (its saved position moved)");
  const before = r.sent.length; await r.click(SGSAVE); assert.strictEqual(r.sent.length, before + 1, "the save of this card sent its one request"); assert.strictEqual(r.text(SGDROP), "", "a save takes it away");
  r.leave();
  // dropped between pressing a Save of this card and its build: nothing is sent, and the card says why and shows the line
  const s = pageRig({state: "state_plain", answers: [true], answer: () => body("save_off_ok")}); await s.render(); await sgPress(s, "ASM_GSM_FILTER", "off"); rowOf(s.eng, "ASM_GSM_FILTER").on = null;
  await s.click(SGSAVE); assert.strictEqual(s.sent.length, 0); assert.strictEqual(s.text(SGDROP), DROPPED); s.leave();
});
check("T18 fix: the line about a dropped pick is part of what the Safeguards card shows, so it is part of the card's signature", () => {
  const Safe = require(path.join(dir, "pages", "settings-safeguards.js")), st = fx("state_plain"), c = (d) => ({state: st, stopView: RUN, picks: [], busy: null, msgs: {}, errors: {state: null}, pickDropped: d});
  const sm = Safe.model(c(false)); assert.notStrictEqual(Safe.sig(sm, c(false)), Safe.sig(sm, c(true)));
});


// ================ task 19, part 0: the leftovers of the last review =====================================================================================================================================

// The globals a page's code could reach in a browser, given to the rig for one check: `window` and `self` (this page's own window, with its document, which refuses every send), and storage on the window and on the global
// object, every one a spy. A write inside a try is no longer a ReferenceError that is swallowed. Returns the function that puts every global back as it was.
function installBrowserGlobals(r, spy) {
  const names = ["window", "self", "localStorage", "sessionStorage"], was = names.map((k) => [k, Object.getOwnPropertyDescriptor(global, k)]), win = r.dom.win;
  for (const k of ["localStorage", "sessionStorage"]) { win[k] = spy(); global[k] = spy(); }
  global.window = win; global.self = win;
  return () => { for (const [k, d] of was) { if (d === undefined) delete global[k]; else Object.defineProperty(global, k, d); } };
}
// what cannot be seen: written here again, apart from the page's own code, as the person who made the rule wrote it (a control character but the newline, U+007F to U+009F, U+FEFF, U+200B to U+200F, U+2028 to U+202F, U+2060,
// U+00AD, U+180E, U+2061 to U+2064, U+FE00 to U+FE0F, U+3164, U+115F, U+1160 and the tag characters U+E0000 to U+E007F); a tab is white space to the engine, so a time and a list of names accept it (tabOk)
const UNSEEN_CP = (c, newlineOk, tabOk) => (c <= 31 && !(newlineOk && c === 10) && !(tabOk && c === 9)) || (c >= 127 && c <= 159) || c === 0xFEFF || (c >= 0x200B && c <= 0x200F) || (c >= 0x2028 && c <= 0x202F) || c === 0x2060
  || c === 0xAD || c === 0x180E || c === 0x3164 || c === 0x115F || c === 0x1160 || (c >= 0x2061 && c <= 0x2064) || (c >= 0xFE00 && c <= 0xFE0F) || (c >= 0xE0000 && c <= 0xE007F);
const UNSEEN_CHARS = UNSEEN_CP;
const SAID_UNSEEN = "That text holds a character that cannot be seen. Type it again.";
const SAMPLE_UNSEEN = ["\u0000", "\u0007", "\r", "\u001c", "\u001f", "\u007f", "\u0085", "\u009f", "\ufeff", "\u200b", "\u200c", "\u200d", "\u200e", "\u200f", "\u2028", "\u2029", "\u202a", "\u202e", "\u202f", "\u2060", "\u00ad", "\u180e", "\u2061", "\u2064", "\ufe00", "\ufe0f", "\u3164", "\u115f", "\u1160", "\udb40\udc00", "\udb40\udc41", "\udb40\udc7f"];
const NOT_UNSEEN = ["\u00ac", "\u00ae", "\u180d", "\u180f", "\u2065", "\ufdff", "\ufe10", "\u3163", "\u3165", "\u115e", "\u1161", "\udb3f\udfff", "\udb40\udc80", "\ud83d\ude00", "\udb40", "\udc00"];   // (the last two are lone halves of a pair: not a tag character)
check("T19 fixtures: the saved states, approvals and answers are there (a loop over an empty list would pass without looking at anything)", () => {
  assert.ok(STATES.length > 0 && APPROVALS.length > 0 && ANSWERS.length > 0, "the engine's fixture lists are empty");
});
check("T19 unseen: for every one of the 65,536 UTF-16 units, the model says 'cannot be seen' exactly for the listed ones (the newline only where a newline ends a line)", () => {
  let hits = 0;
  for (let c = 0; c < 65536; c++) {
    const ch = String.fromCharCode(c);
    assert.strictEqual(M.unseen("a" + ch + "b"), UNSEEN_CHARS(c, false, false), "U+" + c.toString(16));
    assert.strictEqual(M.unseen("a" + ch + "b", true), UNSEEN_CHARS(c, true, false), "newline-ok U+" + c.toString(16));
    assert.strictEqual(M.unseen("a" + ch + "b", false, true), UNSEEN_CHARS(c, false, true), "tab-ok U+" + c.toString(16));
    if (UNSEEN_CHARS(c, false, false)) hits++;
  }
  assert.ok(hits > 80, "the sweep did look at the listed characters");
  // beyond the 16-bit units: every code point of the tag block (two units each) and the code points on either side of it, compared as code points
  for (let cp = 0xDFFFF; cp <= 0xE0080; cp++) assert.strictEqual(M.unseen("a" + String.fromCodePoint(cp) + "b"), UNSEEN_CP(cp, false, false), "U+" + cp.toString(16));
  for (const cp of [0x10000, 0x1F600, 0x10FFFF]) assert.strictEqual(M.unseen("a" + String.fromCodePoint(cp) + "b"), false, "U+" + cp.toString(16));
  assert.strictEqual(M.unseen("\udb40"), false, "a lone high half is not a tag character"); assert.strictEqual(M.unseen("\udb40a\udc00"), false, "halves that are not a pair"); assert.strictEqual(M.unseen("a\udb40\udc00"), true); assert.strictEqual(M.unseen("\udc00\udb40"), false, "a pair the wrong way round");
  for (const v of [undefined, null, 5, {}, [], ""]) assert.strictEqual(M.unseen(v), false, String(v));
  for (const ok of ["Plain text 09:00", "naïve café", "日本語", "a\u00a0b", "a\u2003b", "\ud83d\ude00"].concat(NOT_UNSEEN.map((x) => "a" + x + "b"))) assert.strictEqual(M.unseen(ok), false, ok);
});
check("T19 unseen: a time, a list of names, an email or a secret with one of them is a problem (the same plain words, once) and no change; the same box without it is as before", () => {
  const st = fx("state_plain");
  for (const ch of SAMPLE_UNSEEN) {
    const e = M.emailsChanges(st, {morning: "08:" + ch + "05", evening: ch + "15:45"}); assert.deepStrictEqual([e.changes, e.problems], [{}, [SAID_UNSEEN]], "times U+" + ch.charCodeAt(0).toString(16));
    const w = M.watchChanges(st, {investors: "Sample One" + ch + "Name"}); assert.deepStrictEqual([w.changes, w.problems], [{}, [SAID_UNSEEN]], "names U+" + ch.charCodeAt(0).toString(16));
    const a = M.alertsChanges(st, {email: "a@example.com" + ch, webhook: "https://hooks.example.invalid/x" + ch, heartbeat: ch + "y", token: "t" + ch + "t", chat: "c" + ch}); assert.deepStrictEqual([a.changes, a.problems], [{}, [SAID_UNSEEN]], "alerts U+" + ch.charCodeAt(0).toString(16));
  }
  assert.deepStrictEqual(M.watchChanges(st, {investors: "Sample One\nSample Two\nNew Name"}).changes, {watch_investors: "Sample One,Sample Two,New Name"}, "a newline between names is still a line break");
  assert.deepStrictEqual(M.emailsChanges(st, {morning: " 8:05 "}).changes, {digest_morning: "08:05"}); assert.deepStrictEqual(M.alertsChanges(st, {token: " tok "}).changes, {telegram_bot_token: "tok"});
  assert.strictEqual(M.timeOf("\ufeff09:00"), null, "a saved time is read the same way"); assert.strictEqual(M.investorList("A\u200bB").invisible, true); assert.deepStrictEqual(M.investorList("A\u200bB").names, []);
  const rem = M.alertsChanges(st, {webhook: "x\u200b", webhookRemove: true}); assert.deepStrictEqual([rem.changes, rem.problems], [{notify_webhook_url: ""}, []], "a secret that is being removed is not read, so what is in its box does not matter");
});
check("FIX tab: a tab is white space to the engine, so a typed time and a list of names accept it and the page sends what the engine would store; an email and a secret still refuse it", () => {
  const st = fx("state_plain");
  assert.deepStrictEqual(M.emailsChanges(st, {morning: "\t9:05\t", evening: " \t18:45"}).changes, {digest_morning: "09:05", digest_evening: "18:45"}); assert.deepStrictEqual(M.emailsChanges(st, {morning: "9:05\t"}).problems, []);
  for (const t of ["09:\t30", "0\t9:30", "9\t:30"]) { const e = M.emailsChanges(st, {morning: t}); assert.deepStrictEqual([e.changes, e.problems, e.bad], [{}, ["Enter the morning time as hours and minutes, for example 09:00."], []], JSON.stringify(t)); }
  assert.strictEqual(M.timeOf("\t09:30"), "09:30"); assert.strictEqual(M.timeOf("09:30\t\t"), "09:30"); assert.strictEqual(M.timeOf("09:\t30"), null);
  const l = M.investorList("Sample\tOne\n\tSample  Two\t"); assert.deepStrictEqual([l.names, l.invisible, l.comma], [["Sample One", "Sample Two"], false, false]);
  const w = M.watchChanges(st, {investors: "Sample\tNew\nSample One"}); assert.deepStrictEqual([w.changes, w.problems, w.bad], [{watch_investors: "Sample New,Sample One"}, [], []]);
  const a = M.alertsChanges(st, {email: "a@example.com\t", token: "t\tt"}); assert.deepStrictEqual([a.changes, a.problems, a.bad], [{}, [SAID_UNSEEN], ["email", "token"]]);
  for (const ch of NOT_UNSEEN) { const e = M.emailsChanges(st, {morning: "08:05" + ch}); assert.deepStrictEqual(e.bad, [], "not refused as unseen U+" + ch.codePointAt(0).toString(16)); assert.strictEqual(M.investorList("Sample" + ch + "One").invisible, false); }
});
check("FIX tab page: a tab in a typed time or a list of names raises no problem and the page sends what the engine would store; a tab in the email box is still refused", async () => {
  const r = pageRig({state: "state_plain", answer: () => body("save_ok")}); await r.render();
  await typeIn(r, fld(WA, "investors"), "Sample One\nNew\tName\t"); assert.strictEqual(r.text('[data-role="watch-problems"]'), ""); assert.ok(!r.q(SAVES.watch).disabled); await r.click(SAVES.watch); assert.deepStrictEqual(saves(r), [{watch_investors: "Sample One,New Name"}]);
  await typeIn(r, fld(EM, "morning"), "\t9:45\t"); assert.strictEqual(r.text('[data-role="emails-problems"]'), ""); await r.click(SAVES.emails); assert.deepStrictEqual(saves(r).slice(1), [{digest_morning: "09:45"}]);
  await typeIn(r, fld(AL, "email"), "a@example.com\t"); assert.strictEqual(r.text('[data-role="alerts-problems"]'), SAID_UNSEEN); assert.ok(r.q(SAVES.alerts).disabled); r.leave();
});
check("T19 unseen: through the page, such a box shows the words once, marks its box, turns the card's Save off and sends nothing, whatever is pressed; fixing the text brings the Save back", async () => {
  const cases = [["alerts", AL, "email", SAVES.alerts, "a@example.com"], ["alerts", AL, "token", SAVES.alerts, "123456:sample"], ["alerts", AL, "webhook", SAVES.alerts, "https://hooks.example.invalid/x"], ["alerts", AL, "heartbeat", SAVES.alerts, "https://beat.example.invalid/x"],
    ["alerts", AL, "chat", SAVES.alerts, "12345"], ["watch", WA, "investors", SAVES.watch, "Sample One\nNew Name"], ["emails", EM, "morning", SAVES.emails, "08:30"], ["emails", EM, "evening", SAVES.emails, "16:30"]];
  for (const [card, sec, name, save, good] of cases) for (const ch of ["\u200b", "\ufeff", "\u0085", "\u00ad", "\u2028", "\u2060", "\ufe0f", "\udb40\udc41"]) {
    const r = pageRig({state: "state_plain", answer: () => body("save_ok")}); await r.render();
    const bad = name === "investors" ? "Sample One\nNew" + ch + "Name" : good.slice(0, 2) + ch + good.slice(2);
    await typeIn(r, fld(sec, name), bad); const label = card + "." + name + " U+" + ch.codePointAt(0).toString(16);
    assert.strictEqual(r.text('[data-role="' + card + '-problems"]'), SAID_UNSEEN, label); assert.ok(r.q(save).disabled, label + ": Save is off"); assert.strictEqual(r.q(fld(sec, name)).getAttribute("aria-invalid"), "true", label);
    r.q(save).fire("click"); await settle(); assert.deepStrictEqual([r.sent.length, r.asks.length], [0, 0], label + ": nothing sent, nothing asked");
    await typeIn(r, fld(sec, name), good); assert.strictEqual(r.text('[data-role="' + card + '-problems"]'), "", label + " fixed"); assert.ok(!r.q(save).disabled, label + ": Save is back"); assert.notStrictEqual(r.q(fld(sec, name)).getAttribute("aria-invalid"), "true");
    await r.click(save); assert.strictEqual(saves(r).length, 1, label + ": the fixed text is sent once"); r.leave();
  }
});
check("T19 unseen: the secret is not echoed in the words or the marked box's text, and a clean box beside a bad one is not blamed", async () => {
  const r = pageRig({state: "state_plain"}); await r.render(); await typeIn(r, fld(AL, "token"), SECRET + "\u200b"); await typeIn(r, fld(AL, "chat"), "12345");
  assert.deepStrictEqual(shownEverywhere(r, SECRET), [], "the typed secret is in no text"); assert.strictEqual(r.q(fld(AL, "chat")).getAttribute("aria-invalid"), "false"); assert.strictEqual(r.q(fld(AL, "token")).getAttribute("aria-invalid"), "true"); r.leave();
});
check("T19 appearance: the rig gives a mutant a window, self and the global storage to write to, so a write inside a try is found, and the globals are put back", async () => {
  const before = [typeof global.window, typeof global.self, typeof global.localStorage, typeof global.sessionStorage];
  const r = pageRig({state: "state_plain", shell: true}); let wrote = 0; const spy = () => ({setItem() { wrote++; }, getItem() { wrote++; return null; }, removeItem() { wrote++; }, clear() { wrote++; }, key() { wrote++; return null; }, get length() { wrote++; return 0; }});
  const restore = installBrowserGlobals(r, spy);
  try {
    assert.ok(global.window && global.window.localStorage && global.self === global.window && global.globalThis.localStorage === global.localStorage, "a window with storage is there");
    try { window.localStorage.setItem("a", "b"); } catch (e) { /* what a swallowed write looks like */ }
    try { globalThis.sessionStorage.getItem("a"); } catch (e) { /* the same */ }
    assert.strictEqual(wrote, 2, "both writes reached a spy, inside a try");
  } finally { restore(); r.leave(); }
  assert.deepStrictEqual([typeof global.window, typeof global.self, typeof global.localStorage, typeof global.sessionStorage], before, "the globals are as they were");
});
check("T19 secrets: a save refused because the engine could not be read (before or after its confirmation) clears typed secrets and says so, with the same words as the other refusals; no secret is in any text", async () => {
  const open = async (o) => { const r = pageRig(Object.assign({state: "state_plain"}, o)); await r.render(); await typeSecrets(r); await typeIn(r, fld(AL, "email"), "armed@example.com"); return r; };
  const before = await open({}); before.eng.failState = {status: 500, message: "The engine answered with an error (500)."}; await before.click(SAVES.alerts);
  const after = await open({state: "state_armed", answers: [() => { after.eng.failState = {status: 500, message: "The engine answered with an error (500)."}; return true; }]}); await after.click(SAVES.alerts);
  for (const [what, r, words] of [["before the dialog", before, /^Nothing was sent: the engine could not be read just now\. Use Try again on the card\./], ["after the dialog", after, /^Nothing was sent: the engine could not be read after the confirmation\. Use Try again on the card\./]]) {
    assert.strictEqual(r.sent.length, 0, what); assert.deepStrictEqual(boxValues(r), ["", "", "", ""], what + ": every secret box is empty"); const m = r.msg("alerts");
    assert.ok(words.test(m) && m.endsWith(CLEARED), what + ": " + m); assert.deepStrictEqual(shownEverywhere(r, SECRET), [], what + ": no secret in any text"); r.leave();
  }
  const plain = pageRig({state: "state_plain"}); await plain.render(); await typeIn(plain, fld(AL, "email"), "armed@example.com"); plain.eng.failState = {status: 500, message: "x"}; await plain.click(SAVES.alerts);
  assert.ok(!/cleared/.test(plain.msg("alerts")), "with no secret typed nothing is claimed cleared: " + plain.msg("alerts")); plain.leave();
});
check("T19 secrets: what was typed in a secret box changed after the press and before the engine was read again: nothing is sent, the boxes are emptied, and the card says both", async () => {
  const r = pageRig({state: "state_plain", answer: () => body("save_ok")}); await r.render(); await typeIn(r, fld(AL, "token"), SECRET);
  let release; const held = new Promise((res) => { release = res; }); const real = r.deps.readState; r.deps.readState = (o) => held.then(() => real(o));
  const press = r.click(SAVES.alerts); await settle(); r.q(fld(AL, "token")).value = SECRET + "-other"; release(); await press; await settle(); r.deps.readState = real;
  assert.strictEqual(r.sent.length, 0, "nothing was sent"); assert.ok(/^Nothing was sent: what you typed changed while you were asked\./.test(r.msg("alerts")) && r.msg("alerts").endsWith(CLEARED), r.msg("alerts"));
  assert.deepStrictEqual(boxValues(r), ["", "", "", ""]); assert.deepStrictEqual(shownEverywhere(r, SECRET), []); r.leave();
});


// ================ task 19: Tools, Read-only settings, Connections =======================================================================================================================================
const TL = '[data-section="st-tools"]', RO = '[data-section="st-readonly"]';
const RUN_BTN = '[data-action="run-check"]', FORGET_BTN = '[data-action="forget-seen"]', READ_BTN = '[data-action="integ-read"]', CHECKS_SAVE = '[data-action="checks-save"]';
// what the dialog says is deleted, in the success message too (the engine's own list of what it removed follows when it gives names)
const FORGOTTEN = (names) => "Forgotten: the list of deals already seen, the recommendations made so far and the Live account curve. The practice account and its curve are kept." + (names ? " The engine removed: " + names + "." : "");
const RUN_PATH = "/api/integration/run", RESET_PATH = "/api/reset";
const RUN_DIALOG = {title: "Run the pre-market check now?", body: "It reads NSE, BSE, Yahoo and, with a saved token, Groww (read only, no new login), and, if the Claude step is on, makes one tiny paid Claude call. If a check fails, new automatic buys are paused until a check passes. With real orders on, from 09:10 on a trading day new automatic buys also wait until a check has passed that day."};
const FORGET_DIALOG = {title: "Forget seen deals?", body: "This deletes the list of deals already seen, the recommendations made so far and the Live account curve. The practice account and its curve are kept. It cannot be undone.", confirmLabel: "Forget seen deals"};
const GROWW_CHECK = "Use python -m trading_agent groww-check on the server (it may use one Groww login).";
const NOTHING = (n) => "Nothing was checked (" + n + " skipped), so this is not a pass.";
const BUYS_ELSEWHERE = "Whether buys are paused is shown on the System health tab.";
const tools19 = (extra) => (p) => (extra && Object.prototype.hasOwnProperty.call(extra, p) ? extra[p] : p === RUN_PATH ? body("run_started") : p === RESET_PATH ? body("forget_ok") : body("save_ok"));
const RESULT = '[data-role="run-result"]';
const stepRows = (r) => r.qa('[data-role="run-steps"] li').map((li) => [squash(li.querySelector('[data-role="step-name"]').textContent), squash(li.querySelector('[data-role="step-word"]').textContent), squash(li.querySelector('[data-role="step-detail"]').textContent)]);
const MAXIMAL = ["state_plain", "state_real_off", "state_armed", "state_halted", "state_mixed", "state_unreadable_env", "state_hostile"];

// ---- the model: the dialogs, the engine's pre-market answer in words, the connections, the read-only rows ----
check("T19 model: the two confirmations say exactly what the plan says (title, body, the forget button's label); neither asks for a word", () => {
  const run = M.dialogFor("run-check", RUN), forget = M.dialogFor("forget", RUN);
  assert.strictEqual(run.title, RUN_DIALOG.title); assert.strictEqual(run.body, RUN_DIALOG.body); assert.strictEqual(run.typed, null); assert.deepStrictEqual(run.rows, []);
  assert.strictEqual(forget.title, FORGET_DIALOG.title); assert.strictEqual(forget.body, FORGET_DIALOG.body); assert.strictEqual(forget.confirmLabel, FORGET_DIALOG.confirmLabel); assert.strictEqual(forget.typed, null);
  for (const d of [M.dialogFor("run-check", STOP), M.dialogFor("forget", STOP)]) assert.deepStrictEqual(d.rows, [{label: "Trading", value: "Stopped"}]);
  assert.ok(!("emergency" in run) && !("emergency" in forget), "Stop stays inside: no emergency option is given");
});
check("T19 model: the pre-market answer is worded from the engine's own counts, steps and buy block, for every answer the engine gave", () => {
  assert.ok(INTEGS.length >= 9, "the engine-built answers are there");
  const NOW19 = NOW, v = (k) => M.integration(fx(k), NOW19);
  const never = v("integ_never"); assert.deepStrictEqual([never.state, never.steps.length, never.verdict], ["never", 0, "The pre-market check has not run yet."]);
  const ok = v("integ_passed"), a = fx("integ_passed");
  assert.deepStrictEqual([ok.state, ok.counts, ok.verdict, ok.nothing], ["result", "3 passed, 2 skipped", a.line.text, false]); assert.deepStrictEqual(ok.steps.map((s) => s.word), ["Passed", "Passed", "Passed", "Skipped", "Skipped"]);
  assert.deepStrictEqual(ok.steps.map((s) => s.detail), a.last.steps.map((s) => s.detail)); assert.ok(/08:35/.test(ok.ranAt) && /^Ran /.test(ok.ranAt), ok.ranAt);
  const bad = v("integ_failed"); assert.deepStrictEqual([bad.counts, bad.steps.map((s) => s.word)], ["1 failed, 1 passed, 1 skipped", ["Passed", "Failed", "Skipped"]]); assert.strictEqual(bad.verdict, fx("integ_failed").line.text);
  assert.strictEqual(bad.buys, "New buys are paused. The engine's reason: pre-market check failed: Yahoo prices"); assert.strictEqual(bad.buysTone, "loss");
  const none = v("integ_nothing_checked"), nl = fx("integ_nothing_checked").line; assert.strictEqual(nl.text, "Integration: nothing checked 08:35 · 0 passed, 3 skipped", "the engine's words"); assert.deepStrictEqual([none.verdict, none.nothing, none.counts, none.tone], [nl.text, true, "", "loss"]);
  for (const t of strings(none)) assert.ok(!/\bok\b/i.test(t), "a run that checked nothing is never called ok: " + t);
  assert.deepStrictEqual(none.steps.map((s) => s.word), ["Skipped", "Skipped", "Skipped"], "a skipped step is Skipped, though the engine marks it ok");
  const live = v("integ_nothing_checked_live"); assert.strictEqual(live.verdict, fx("integ_nothing_checked_live").line.text); assert.strictEqual(live.buys, "New buys are paused. The engine's reason: " + fx("integ_nothing_checked_live").canary, "the engine's own buy block, as it gives it");
  assert.strictEqual(none.buys, "The engine reports no pause of new buys from the pre-market check.", "with real orders off the engine holds nothing for this");
  assert.deepStrictEqual([ok.tone, bad.tone, v("integ_never").tone, v("integ_unreadable").tone, v("integ_zero_passed_one_failed").tone], ["profit", "loss", "none", "warning", "loss"], "the tone is the engine's level, and green only for a line the engine says ok");
  const running = v("integ_running"); assert.strictEqual(running.running, true); assert.ok(/running now/.test(running.runningLine) && /last finished run/.test(running.runningLine), running.runningLine); assert.strictEqual(v("integ_passed").runningLine, "");
  const un = v("integ_unreadable"); assert.deepStrictEqual([un.state, un.steps.length], ["unreadable", 0]); assert.ok(/could not be read, so it is not known whether a check passed/.test(un.verdict), un.verdict);
  const off = v("integ_off"); assert.strictEqual(off.buys, "The daily pre-market check is switched off, so it pauses no buys.");
  const host = v("integ_hostile"); assert.ok(host.steps.some((s) => s.name.includes(MARKUP)) && host.steps.some((s) => s.detail === MARKUP) && host.buys.includes(MARKUP), "engine text is kept exactly, for the page to set as text");
  for (const k of INTEGS) for (const t of strings(v(k))) assert.ok(!/NaN|undefined|\bnull\b|\[object/.test(t), k + ": " + t);
});
check("T19 model: the page works out no status: the engine's counts are shown as given, a missing buy block sends the reader to System health, and a damaged answer says Not available", () => {
  const a = fx("integ_passed"); a.counts = {passed: 9, failed: 0, skipped: 0}; assert.strictEqual(M.integration(a, NOW).counts, "9 passed", "not recounted from the steps");
  const b = fx("integ_passed"); delete b.canary; assert.strictEqual(M.integration(b, NOW).buys, BUYS_ELSEWHERE);
  for (const odd of [5, true, [], {}, ""]) { const c = fx("integ_passed"); c.canary = odd; assert.strictEqual(M.integration(c, NOW).buys, BUYS_ELSEWHERE, JSON.stringify(odd)); }
  const d = fx("integ_passed"); d.counts = {passed: "3", failed: 0, skipped: 0}; const dv = M.integration(d, NOW); assert.deepStrictEqual([dv.counts, dv.verdict], [NA, "The counts of the last run are not available."]); assert.strictEqual(dv.steps.length, 5);
  const e = fx("integ_passed"); e.counts = null; assert.strictEqual(M.integration(e, NOW).counts, NA);
  const f = fx("integ_failed"); f.counts = {passed: 1, failed: 0, skipped: 0}; assert.strictEqual(M.integration(f, NOW).counts, "1 passed", "the engine says what it says");
  for (const x of [null, undefined, [], "x", 5]) { const w = M.integration(x, NOW); assert.deepStrictEqual([w.state, w.steps.length, w.counts], ["unavailable", 0, NA], String(x)); assert.strictEqual(w.buys, BUYS_ELSEWHERE); assert.strictEqual(w.verdict, "The result of the pre-market check is not available."); }
  const g = fx("integ_passed"); g.last.steps = [null, 5, {name: 5, ok: "yes"}, {name: "Sample step", ok: false, skipped: false}]; assert.deepStrictEqual(M.integration(g, NOW).steps.map((s) => [s.name, s.word]), [[NA, NA], ["Sample step", "Failed"]]);
  const h = fx("integ_passed"); h.line = null; assert.ok(M.integration(h, NOW).verdict !== "", "no line from the engine: the counts say it"); for (const t of strings(M.integration(h, NOW))) assert.ok(!/NaN|undefined|\bnull\b/.test(t), t);
});
check("T19 model: the connections are the engine's own words (Claude, Groww, data source, prices); a missing or odd one reads Not available or the engine's own word", () => {
  const v = (st) => M.connections(st).map((r) => [r.label, r.value]);
  assert.deepStrictEqual(v(fx("state_plain")), [["Claude", "A key is saved"], ["Groww", "Not in use"], ["Data source", "NSE"], ["Prices", "Yahoo"]]);
  assert.deepStrictEqual(v(fx("state_real_off")), [["Claude", "A key is saved"], ["Groww", "In use"], ["Data source", "NSE"], ["Prices", "Groww"]]);
  const none = fx("state_plain"); delete none.connections; assert.deepStrictEqual(v(none), [["Claude", NA], ["Groww", NA], ["Data source", NA], ["Prices", NA]]); assert.deepStrictEqual(v(null), v(none));
  const odd = fx("state_plain"); odd.connections = {claude: false, groww: "yes", data: "sample-feed", prices: 5}; assert.deepStrictEqual(v(odd), [["Claude", "No key is saved"], ["Groww", NA], ["Data source", "sample-feed"], ["Prices", NA]]);
  for (const s of STATES) for (const r of M.connections(fx(s))) assert.ok(r.value !== "" && !/NaN|undefined|null/.test(r.value), s + " " + r.label);
});
check("T19 model: each read-only row says its value and how it is changed, with the .env line or the command; the kill switch is released only by the command on the server; nothing offers a control", () => {
  for (const s of STATES) for (const view of [RUN, STOP, UNK]) {
    const rows = M.readOnly(fx(s), view); assert.ok(rows.length >= 8, s);
    for (const r of rows) { assert.deepStrictEqual(Object.keys(r), ["label", "value", "how"]); assert.ok(r.how.length > 20 && /\.env|python -m trading_agent|server/.test(r.how), s + " " + r.label + ": " + r.how); assert.ok(!/NaN|undefined|null|groww_live_orders/i.test(r.label + r.value + r.how)); }
  }
  const by = (l) => M.readOnly(fx("state_plain"), RUN).find((r) => r.label === l).how;
  assert.ok(/MARKET=/.test(by("Market")) && /BROKER=/.test(by("Broker")) && /ANTHROPIC_API_KEY/.test(by("Claude key present")) && /GROWW_API_KEY/.test(by("Groww keys present")) && /RESEND_API_KEY/.test(by("Daily emails can be sent")) && /PAPER_STARTING_CASH=/.test(by("Practice starting cash")));
  assert.strictEqual(by("Kill switch"), "Only python -m trading_agent kill-switch --release, run on the server, undoes this."); assert.ok(/No dashboard can change it/.test(by("Real Groww orders")));
});

// ---- the page: the cards, the confirmations, one request, the poll ----
check("T19 page: Tools and Read-only are built (nothing says later); Tools has the check's own Save, the two actions and the result; every control is a button or a switch with a name; no form, link, picture or text box", async () => {
  const r = pageRig({state: "state_plain"}); await r.render();
  assert.deepStrictEqual(r.qa("section").map((s) => s.getAttribute("data-section")), ["st-order", "st-enable", "st-budget", "st-safeguards", "st-alerts", "st-watch", "st-emails", "st-tools", "st-appearance", "st-readonly"]);
  for (const sec of [TL, RO]) assert.ok(!/later step|not built/i.test(r.text(sec)), sec);
  for (const sel of [CHECKS_SAVE, RUN_BTN, FORGET_BTN, READ_BTN]) assert.strictEqual(r.qa(TL + " " + sel).length, 1, sel);
  assert.strictEqual(r.text(RUN_BTN), "Run the pre-market check now"); assert.strictEqual(r.text(FORGET_BTN), "Forget seen deals"); assert.strictEqual(r.qa(TL + " input, " + TL + " textarea, " + TL + " select, " + RO + " input, " + RO + " button:not([data-retry]), " + RO + " textarea").length, 0);
  assert.strictEqual(r.qa("form, iframe, script, img, a, svg").length, 0);
  for (const b of r.qa(TL + " button")) { assert.strictEqual(b.getAttribute("type"), "button"); assert.ok(squash(b.textContent) !== ""); }
  for (const g of r.qa(TL + ' [role="group"]')) { const by = g.getAttribute("aria-labelledby"); assert.ok(by && by.split(" ").every((i) => r.qa("#" + i).length === 1 && squash(r.q("#" + i).textContent) !== ""), "a group is named"); }
  assert.strictEqual(r.text(TL + ' [id^="st-sl-integration_claude"]'), "Include one tiny Claude call in the pre-market check");
  assert.strictEqual(r.sent.length, 0, "showing the page sends nothing"); assert.deepStrictEqual([r.reads.state, r.reads.approvals, r.reads.integ], [1, 1, 1], "one read of each; the pre-market result is read once"); r.leave();
});
check("T19 page: no control or heading on the page reads Execute, Enable trading or Test Groww, in any saved state; the connection test is a sentence about the command line, not a button", async () => {
  assert.ok(STATES.length > 0);
  for (const s of STATES) {
    const r = pageRig({state: s}); await r.render();
    for (const b of r.qa("button, h2, h3, label, summary")) assert.ok(!/execute|enable trading|test groww/i.test(b.textContent), s + ": " + b.textContent);
    assert.ok(!/execute|enable trading|test groww/i.test(r.all()), s); assert.ok(r.text(RO).includes(GROWW_CHECK), s + ": the sentence is on the Read-only card"); r.leave();
  }
});
check("T19 page: Read-only shows each row with its value and how to change it, and the four connections in words; Not available when the engine sent none; kill switch release is text only", async () => {
  const r = pageRig({state: "state_real_off"}); await r.render();
  const rows = r.qa(RO + ' [data-role="ro-rows"] li').map((li) => [squash(li.querySelector('[data-role="ro-label"]').textContent), squash(li.querySelector('[data-role="ro-value"]').textContent), squash(li.querySelector('[data-role="ro-how"]').textContent)]);
  assert.deepStrictEqual(rows.map((x) => x[0]), M.readOnly(fx("state_real_off"), RUN).map((x) => x.label)); assert.deepStrictEqual(rows.map((x) => x[1]), M.readOnly(fx("state_real_off"), RUN).map((x) => x.value)); assert.ok(rows.every((x) => x[2].length > 20));
  assert.ok(rows.find((x) => x[0] === "Kill switch")[2].includes("python -m trading_agent kill-switch --release")); assert.strictEqual(r.qa(RO + " button:not([data-retry]), " + RO + " input, " + RO + " textarea, " + RO + " select").length, 0, "nothing can be pressed or typed here");
  assert.deepStrictEqual(r.qa(RO + ' [data-role="ro-conn"] li').map((li) => squash(li.textContent)), ["Claude: A key is saved", "Groww: In use", "Data source: NSE", "Prices: Groww"]); r.leave();
  const g = pageRig({state: "state_plain"}); delete g.eng.state.connections; await g.render(); assert.deepStrictEqual(g.qa(RO + ' [data-role="ro-conn"] li').map((li) => squash(li.textContent)), ["Claude: Not available", "Groww: Not available", "Data source: Not available", "Prices: Not available"]); g.leave();
});
check("T19 page: the unreadable engine leaves Tools and Read-only with the reason and Try again, nothing to press; Try again reads again and sends nothing", async () => {
  const r = pageRig({state: "state_plain"}); r.eng.failState = {status: 500, message: "The engine answered with an error (500)."}; await r.render();
  for (const [id, sec] of [["st-tools", TL], ["st-readonly", RO]]) { assert.ok(/Could not load this/.test(r.text(sec)), id); assert.ok(!r.q('[data-retry="' + id + '"]').hasAttribute("hidden"), id); }
  r.eng.failState = null; await r.click('[data-retry="st-tools"]'); assert.ok(!/Could not load this/.test(r.text(TL)) && r.q(RUN_BTN) && !r.q(RUN_BTN).disabled); assert.strictEqual(r.sent.length, 0); r.leave();
});
check("T19 page: every saved state draws both cards with no NaN, undefined, null or markup; the stop turns Run and Forget off with the engine's reason and leaves the check's own Save usable", async () => {
  assert.ok(STATES.length > 0);
  for (const s of STATES) for (const v of [RUN, STOP, UNK]) {
    const r = pageRig({state: s, view: v, shell: true}); await r.render();
    for (const sec of [TL, RO]) assert.ok(!/NaN|undefined|\bnull\b|\[object|paper trading only/i.test(r.text(sec)), s + " " + sec + ": " + r.text(sec).slice(0, 200));
    const lock = M.locks(fx(s), v), stopped = lock.runCheck !== null;
    assert.strictEqual(r.q(RUN_BTN).disabled, stopped, s + " run"); assert.strictEqual(r.q(FORGET_BTN).disabled, lock.forget !== null, s + " forget");
    if (stopped) { assert.strictEqual(r.text('[data-role="run-why"]'), lock.runCheck, s); assert.strictEqual(r.text('[data-role="forget-why"]'), lock.forget, s); } else assert.strictEqual(r.text('[data-role="run-why"]'), "", s);
    r.leave();
  }
});
check("T19 cancel: Cancel or Escape on either confirmation sends nothing, asks once with the plan's words, and puts the focus back on the button", async () => {
  for (const [btn, dlg, path_] of [[RUN_BTN, RUN_DIALOG, RUN_PATH], [FORGET_BTN, FORGET_DIALOG, RESET_PATH]]) {
    const r = pageRig({state: "state_plain", answers: [false, false], answer: tools19()}); await r.render(); await r.click(btn);
    assert.strictEqual(r.asks.length, 1); const d = r.asks[0]; hasKeys(d, ["title", "body", "rows", "typed", "confirmLabel"]); assert.strictEqual(d.title, dlg.title); assert.strictEqual(d.body, dlg.body); assert.strictEqual(d.typed, null); assert.ok(!("emergency" in d));
    if (dlg.confirmLabel) assert.strictEqual(d.confirmLabel, dlg.confirmLabel);
    assert.strictEqual(r.sent.length, 0, path_ + ": nothing sent"); assert.strictEqual(r.msg(btn === RUN_BTN ? "run" : "forget"), "Nothing was sent."); assert.ok(focused(r) === r.q(btn), "focus is back on the button");
    await r.click(btn); assert.strictEqual(r.sent.length, 0); assert.strictEqual(r.asks.length, 2); assert.deepStrictEqual([r.reads.integ], [1], "no read of the result because of a cancel"); r.leave();
  }
});
check("T19 cancel: the real dialog: Stop is inside, Escape and the backdrop and Cancel send nothing, and Confirm sends one request; no word box (none is asked)", async () => {
  const dom = createDom(); const proto = dom.El.prototype; proto.showModal = function () { this.open = true; }; proto.close = function () { this.open = false; }; global.document = dom.doc;
  try {
    const Dialog = require(path.join(dir, "components", "confirmation-dialog.js")); Dialog.setEmergency({available: () => true, run: () => {}});
    for (const [btn, path_, title] of [[RUN_BTN, RUN_PATH, RUN_DIALOG.title], [FORGET_BTN, RESET_PATH, FORGET_DIALOG.title]]) {
      const r = pageRig({state: "state_plain", answer: tools19()}); r.deps.ask = (o) => { r.asks.push(o); return Dialog.open(o); }; await r.render();
      for (const way of ["escape", "cancel", "stop"]) {
        r.q(btn).click(); await settle(); const dlg = dom.doc.querySelector("dialog"); assert.ok(dlg, title); assert.ok(dom.doc.querySelector(".dialog-stop"), "Stop inside"); assert.strictEqual(dom.doc.querySelector("input"), null, "no word box");
        assert.ok(dom.doc.body.textContent.includes(title));
        if (way === "escape") dlg.fire("cancel"); else if (way === "cancel") dom.doc.querySelector(".dialog-cancel").click(); else dom.doc.querySelector(".dialog-stop").click();
        await settle(); assert.strictEqual(dom.doc.querySelectorAll("dialog").length, 0); assert.strictEqual(r.sent.length, 0, path_ + " " + way);
      }
      r.q(btn).click(); await settle(); dom.doc.querySelector(".dialog-confirm").click(); await settle(); assert.deepStrictEqual(r.sent.map((x) => [x.path, x.body]), [[path_, {}]]); r.leave();
    }
  } finally { delete global.document; delete proto.showModal; delete proto.close; }
});
check("T19 one request: each confirmed press sends exactly one request with an empty body, the engine's own words are shown, and the card is freed", async () => {
  const r = pageRig({state: "state_plain", answers: [true, true], answer: tools19()}); await r.render();
  await r.click(RUN_BTN); assert.deepStrictEqual(r.sent, [{path: RUN_PATH, body: {}}]); assert.strictEqual(r.msg("run"), "The check was started.");
  await r.click(FORGET_BTN); assert.deepStrictEqual(r.sent.map((x) => x.path), [RUN_PATH, RESET_PATH]); assert.deepStrictEqual(r.sent[1].body, {}); assert.strictEqual(r.msg("forget"), FORGOTTEN("seen deals, recommendations, past runs, Live account curve")); assert.ok(!r.q(FORGET_BTN).disabled); r.leave();
  const none = pageRig({state: "state_plain", answers: [true], answer: tools19({[RESET_PATH]: {ok: true, removed: []}})}); await none.render(); await none.click(FORGET_BTN); assert.strictEqual(none.msg("forget"), "There was nothing to forget."); none.leave();
});
check("T19 one request: a second press while it is out sends nothing; across the cards (the check's Save, Run, Forget and the other cards) only one goes out; leave and come back: controls off with the plain reason, the late answer said once, never sent again", async () => {
  for (const [btn, card, path_, word] of [[RUN_BTN, "run", RUN_PATH, "The check was started."], [FORGET_BTN, "forget", RESET_PATH, FORGOTTEN("seen deals, recommendations, past runs, Live account curve")]]) {
    const r = pageRig({state: "state_plain", answers: [true, true, true], answer: tools19()}); r.held.send = {}; await r.render(); await r.click(btn); assert.strictEqual(r.sent.length, 1, card);
    const release = r.held.send.release; r.held.send = null; r.q(btn).fire("click"); await settle(); assert.strictEqual(r.sent.length, 1, "a second press while out");
    for (const other of [RUN_BTN, FORGET_BTN, CHECKS_SAVE, SAVES.alerts, SAVES.watch, SAVES.emails]) { r.q(other).fire("click"); await settle(); }
    assert.ok([RUN_BTN, FORGET_BTN, CHECKS_SAVE].every((s) => r.q(s).disabled), "every control of the card is off"); assert.strictEqual(r.sent.length, 1, "no other card sent anything");
    await r.reopen(); const asked = r.asks.length; assert.ok([RUN_BTN, FORGET_BTN, CHECKS_SAVE].every((s) => r.q(s).disabled), "off in the new page too");
    assert.strictEqual(r.msg(card), "A change is still being sent. Wait for the answer."); for (const other of ["run", "forget", "checks"].filter((k) => k !== card)) assert.strictEqual(r.msg(other), "Another change is still being sent. Wait for the answer.", other);
    r.q(btn).fire("click"); await settle(); assert.strictEqual(r.sent.length, 1); assert.strictEqual(r.asks.length, asked);
    release(); await settle(); assert.strictEqual(r.toasts.filter((t) => t.text === word).length, 1, "said once"); assert.strictEqual(r.sent.length, 1, "never sent again"); assert.strictEqual(r.msg(card), word); assert.ok(!r.q(btn).disabled || card === "run", "usable again"); r.leave();
  }
});
check("T19 one request: two pages alive at once, both through their dialogs, one asking to run and one to forget: only ONE request goes out", async () => {
  const gates = [], hold = () => new Promise((resolve) => { gates.push(resolve); });
  const a = pageRig({state: "state_plain", answers: [hold], answer: tools19()}); a.held.send = {}; await a.render();
  const b = pageRig({state: "state_plain", answers: [hold], answer: tools19()}); b.deps.Settings = a.deps.Settings; b.page = SettingsPage.create(b.deps); await b.render();
  a.q(RUN_BTN).fire("click"); b.q(FORGET_BTN).fire("click"); await settle(); assert.strictEqual(gates.length, 2, "both pages are in their dialogs");
  gates[0](true); await settle(); assert.strictEqual(a.sent.length, 1); gates[1](true); await settle(); assert.strictEqual(a.sent.length + b.sent.length, 1, "the second page sent nothing");
  assert.ok(/another change is still being sent/i.test(b.msg("forget")), b.msg("forget")); a.held.send.release(); await settle(); a.leave(); b.leave();
});
check("T19 one request: whatever the answer, one confirmed press is one request (never re-sent), the card is freed and a failure of the toast changes nothing", async () => {
  for (const [what, ans] of [["ok", () => body("run_started")], ["already running", () => body("run_running")], ["halted", () => failOf("run_halted")], ["500", () => ({__fail: {status: 500, message: "The engine answered with an error (500).", needsWord: null}})],
    ["unreadable 200", () => ({__fail: {status: 200, message: "The engine's answer could not be read.", needsWord: null}})], ["timeout", () => ({__fail: {status: 0, message: "The engine did not answer in time.", needsWord: null}})], ["no network", () => ({__fail: {status: 0, message: "Could not reach the engine.", needsWord: null}})]]) {
    const r = pageRig({state: "state_plain", answers: [true], answer: ans}); r.deps.toast = () => { throw new Error("toast broke"); }; await r.render(); await r.click(RUN_BTN); await r.tick(30000);
    assert.strictEqual(r.sent.length, 1, what); r.leave();
  }
});
check("T19 answers: run_halted and forget_halted show the engine's own words as they are; a resolved answer is never worded 'Nothing was sent'; an answer that could not be read says it may have been done and nothing is sent again", async () => {
  for (const [btn, card, key] of [[RUN_BTN, "run", "run_halted"], [FORGET_BTN, "forget", "forget_halted"]]) {
    const r = pageRig({state: "state_plain", answers: [true], answer: () => failOf(key)}); await r.render(); await r.click(btn);
    assert.strictEqual(r.msg(card), raw[key].body.error, key); assert.ok(!/Nothing was sent/.test(r.msg(card)), key); assert.strictEqual(r.q('[data-role="' + card + '-message"]').getAttribute("data-tone"), "loss"); assert.strictEqual(r.sent.length, 1, key);
    assert.ok(r.reads.state >= 2, "the engine is read again after a refusal while stopped"); if (card === "run") { assert.strictEqual(r.reads.integ, 1, "a refusal by the engine started nothing: the result is not read for it"); assert.deepStrictEqual(r.timers(), []); } r.leave();
  }
  const run = pageRig({state: "state_plain", answers: [true], answer: () => body("run_running")}); await run.render(); await run.click(RUN_BTN); assert.strictEqual(run.msg("run"), "A check is already running."); assert.ok(!/Nothing was sent/.test(run.msg("run"))); run.leave();
  for (const [btn, card] of [[RUN_BTN, "run"], [FORGET_BTN, "forget"]]) for (const [what, fail, want] of [["unreadable 2xx", {status: 202, message: "The engine's answer could not be read."}, /may have been done/], ["timeout", {status: 0, message: "The engine did not answer in time."}, /may have been done/], ["no answer", {status: 0, message: "Could not reach the engine."}, /may have been done|not known/]]) {
    const r = pageRig({state: "state_plain", answers: [true], answer: () => ({__fail: Object.assign({needsWord: null}, fail)})}); await r.render(); await r.click(btn); const m = r.msg(card);
    assert.ok(want.test(m), card + " " + what + ": " + m); assert.ok(!/Nothing was sent|may have been saved/.test(m), card + " " + what + ": " + m); await r.tick(60000); assert.strictEqual(r.sent.length, 1, "never sent again: " + what); r.leave();
  }
  const notSent = pageRig({state: "state_plain", answers: [true], answer: () => ({__fail: {status: 0, message: "That change cannot be sent.", needsWord: null, notSent: true}})}); await notSent.render(); await notSent.click(FORGET_BTN);
  assert.strictEqual(notSent.msg("forget"), "Nothing was sent: That change cannot be sent.", "only a refusal made before anything left says nothing was sent"); notSent.leave();
});
check("T19 stopped: Run and Forget are off with the reason and send nothing even when pressed or fired; while the stop is not known they are off too; the check's own Save still works while stopped", async () => {
  for (const [st, view] of [["state_halted", STOP], ["state_plain", UNK], ["state_plain", STOP]]) {
    const r = pageRig({state: st, view, answers: [true, true, true], answer: tools19()}); await r.render();
    for (const b of [RUN_BTN, FORGET_BTN]) { assert.ok(r.q(b).disabled, st + " " + b); r.q(b).fire("click"); await settle(); }
    assert.strictEqual(r.sent.length, 0); assert.strictEqual(r.asks.length, 0); assert.ok(r.text('[data-role="run-why"]') !== "" && r.text('[data-role="forget-why"]') !== ""); r.leave();
  }
  const s = pageRig({state: "state_halted", view: STOP, answers: [true], answer: tools19()}); await s.render(); await s.click(swb("integration_claude", "on")); assert.ok(!s.q(CHECKS_SAVE).disabled); await s.click(CHECKS_SAVE); assert.deepStrictEqual(saves(s), [{integration_claude: true}]); s.leave();
  const live = pageRig({state: "state_plain", answers: [true], answer: tools19()}); await live.render(); live.eng.state.halt = fx("state_halted").halt; await live.click(RUN_BTN);
  assert.strictEqual(live.sent.length, 0, "the stop appeared between the press and the fresh read"); assert.ok(/^Nothing was sent/.test(live.msg("run")), live.msg("run")); live.leave();
});
check("T19 signature: anything the run or forget card shows, or its dialog says, changing while the dialog is open sends nothing; a check that starts running under it sends nothing either", async () => {
  const cases = {stop: (e) => { e.state.halt = fx("state_halted").halt; }, claude: (e) => { e.state.settings.integration_claude = !e.state.settings.integration_claude; }};
  for (const [btn, card] of [[RUN_BTN, "run"], [FORGET_BTN, "forget"]]) for (const [what, mut] of Object.entries(cases)) {
    if (card === "forget" && what === "claude") continue;
    const r = pageRig({state: "state_plain", answers: [() => { mut(r.eng); return true; }], answer: tools19()}); await r.render(); await r.click(btn);
    assert.strictEqual(r.sent.length, 0, card + " " + what); assert.ok(/^Nothing was sent/.test(r.msg(card)), card + " " + what + ": " + r.msg(card)); r.leave();
  }
  const q = pageRig({state: "state_plain", answers: [async () => { q.eng.integ = clone(raw.integ_running); await q.click(READ_BTN); return true; }], answer: tools19()}); await q.render(); await q.click(RUN_BTN); await settle(); await settle();   // (the answer itself waits for a read: give the rest of the press time to finish)
  assert.strictEqual(q.sent.length, 0, "a check began running while the dialog was open"); assert.ok(/already running/i.test(q.msg("run")), q.msg("run")); q.leave();
});
check("T19 poll: after the one request the page reads the result at once and again every 3 seconds only while the engine says running; it stops when it does not, and sends nothing but the one request", async () => {
  const r = pageRig({state: "state_plain", integ: "integ_never", answers: [true], answer: tools19()}); await r.render(); assert.strictEqual(r.reads.integ, 1); assert.deepStrictEqual(r.timers(), [], "not running: no timer");
  r.eng.integ = clone(raw.integ_running); await r.click(RUN_BTN); assert.strictEqual(r.sent.length, 1); assert.strictEqual(r.reads.integ, 2, "one read right after the answer"); assert.deepStrictEqual(r.timers(), [3000]);
  assert.ok(/running now/.test(r.text('[data-role="run-running"]')), r.text('[data-role="run-running"]')); await r.tick(2999); assert.strictEqual(r.reads.integ, 2); await r.tick(1); assert.strictEqual(r.reads.integ, 3); assert.deepStrictEqual(r.timers(), [3000], "still running: the next read is 3 seconds on");
  await r.tick(3000); assert.strictEqual(r.reads.integ, 4); assert.ok(r.q(RUN_BTN).disabled, "while it runs the button says so and is off"); assert.ok(/already running/i.test(r.text('[data-role="run-why"]')), r.text('[data-role="run-why"]'));
  r.eng.integ = clone(raw.integ_passed); await r.tick(3000); assert.strictEqual(r.reads.integ, 5); assert.deepStrictEqual(r.timers(), [], "not running any more: the poll stops"); assert.ok(!r.q(RUN_BTN).disabled);
  assert.deepStrictEqual(stepRows(r).map((x) => x[1]), ["Passed", "Passed", "Passed", "Skipped", "Skipped"]); await r.tick(120000); assert.strictEqual(r.reads.integ, 5, "no more reads"); assert.strictEqual(r.sent.length, 1, "the poll sends nothing"); assert.strictEqual(r.flight.max, 1); r.leave();
});
check("T19 poll: a page shown while the engine is already running starts the poll by itself (one read, then every 3 seconds), and the press is off", async () => {
  const r = pageRig({state: "state_plain", integ: "integ_running"}); await r.render(); assert.strictEqual(r.reads.integ, 1); assert.deepStrictEqual(r.timers(), [3000]); assert.ok(r.q(RUN_BTN).disabled); await r.tick(3000); assert.strictEqual(r.reads.integ, 2);
  r.eng.integ = clone(raw.integ_failed); await r.tick(3000); assert.deepStrictEqual(r.timers(), []); assert.deepStrictEqual(stepRows(r).map((x) => x[1]), ["Passed", "Failed", "Skipped"]); assert.strictEqual(r.sent.length, 0); r.leave();
});
check("T19 poll: leaving stops it for good: the timer is taken away, the tab listener too, no read is made afterwards, and an answer that was still on its way paints and schedules nothing", async () => {
  const r = pageRig({state: "state_plain", integ: "integ_running"}); await r.render(); assert.deepStrictEqual(r.timers(), [3000]); assert.strictEqual(r.watching(), 1); r.leave(); assert.deepStrictEqual(r.timers(), []); assert.strictEqual(r.watching(), 0);
  await r.tick(60000); assert.strictEqual(r.reads.integ, 1, "no read after leave");
  const h = pageRig({state: "state_plain", integ: "integ_running"}); h.held.integ = {}; await h.render(); assert.strictEqual(h.reads.integ, 1); const before = h.root.innerHTML; h.leave(); h.eng.integ = clone(raw.integ_passed); h.held.integ.release(); await settle();
  assert.strictEqual(h.root.innerHTML, before, "a late answer after leave paints nothing"); assert.deepStrictEqual(h.timers(), [], "and starts no timer"); await h.tick(60000); assert.strictEqual(h.reads.integ, 1);
  const g = pageRig({state: "state_plain", integ: "integ_never", answers: [true], answer: tools19()}); g.held.send = {}; await g.render(); await g.click(RUN_BTN); assert.strictEqual(g.sent.length, 1); g.leave(); g.held.send.release(); await settle(); assert.deepStrictEqual(g.timers(), [], "an answer to the press after leave starts no poll"); assert.strictEqual(g.reads.integ, 1);
});
check("T19 poll: while the tab is hidden nothing is read and no timer stands; when it is shown again exactly one read is made and the poll goes on while the engine says running", async () => {
  const r = pageRig({state: "state_plain", integ: "integ_running", hidden: true}); await r.render(); assert.strictEqual(r.reads.integ, 0, "a hidden tab reads nothing"); assert.deepStrictEqual(r.timers(), []);
  await r.setHidden(false); assert.strictEqual(r.reads.integ, 1); assert.deepStrictEqual(r.timers(), [3000]);
  await r.setHidden(true); assert.deepStrictEqual(r.timers(), [], "hiding takes the timer away"); await r.tick(60000); assert.strictEqual(r.reads.integ, 1);
  await r.setHidden(false); assert.strictEqual(r.reads.integ, 2, "one read on coming back"); assert.deepStrictEqual(r.timers(), [3000]); await r.setHidden(false); assert.strictEqual(r.reads.integ, 2, "showing again while shown reads nothing");
  r.eng.integ = clone(raw.integ_passed); await r.tick(3000); assert.deepStrictEqual(r.timers(), []); await r.setHidden(true); await r.setHidden(false); assert.strictEqual(r.reads.integ, 3, "a poll that is over does not start again by itself"); assert.deepStrictEqual(r.timers(), []);
  const a = pageRig({state: "state_plain", integ: "integ_running"}); await a.render(); a.held.integ = {}; await a.tick(3000); assert.strictEqual(a.reads.integ, 2); await a.setHidden(true); a.held.integ.release(); await settle(); assert.deepStrictEqual(a.timers(), [], "an answer that lands while hidden sets no timer"); a.leave(); r.leave();
});
check("T19 poll: never two reads at once: a tab that comes back while a read is out, a second page, and a press while it runs, make no second read", async () => {
  const r = pageRig({state: "state_plain", integ: "integ_running", hidden: true}); r.held.integ = {}; await r.render(); await r.setHidden(false); assert.strictEqual(r.reads.integ, 1); await r.setHidden(true); await r.setHidden(false); await r.setHidden(true); await r.setHidden(false);
  assert.strictEqual(r.reads.integ, 1, "one read is out and no second one was made"); assert.strictEqual(r.flight.max, 1); const release = r.held.integ.release; r.held.integ = null; release(); await settle(); assert.deepStrictEqual(r.timers(), [3000]); await r.tick(3000); assert.strictEqual(r.reads.integ, 2); assert.strictEqual(r.flight.max, 1); r.leave();
  const a = pageRig({state: "state_plain", integ: "integ_running"}); a.held.integ = {}; await a.render(); const b = pageRig({state: "state_plain", integ: "integ_running"}); b.deps.Settings = a.deps.Settings; b.deps.readIntegration = a.deps.readIntegration; b.page = SettingsPage.create(b.deps); await b.render();
  assert.strictEqual(a.reads.integ, 1, "the second page joined the read that is out"); const rel = a.held.integ.release; a.held.integ = null; rel(); await settle(); assert.ok(b.text('[data-role="run-running"]') !== "", "and was given its answer"); assert.strictEqual(a.flight.max, 1); a.leave(); b.leave();
});
check("T19 poll: a read that fails stops the poll and says so in the engine's words; Read the result again reads once, and a good answer takes the words away", async () => {
  const r = pageRig({state: "state_plain", integ: "integ_running"}); await r.render(); r.eng.failInteg = {status: 500, message: "The engine answered with an error (500)."}; await r.tick(3000);
  assert.deepStrictEqual(r.timers(), [], "a failed read is not read again by itself"); assert.ok(/could not be read/i.test(r.text('[data-role="integ-note"]')) && r.text('[data-role="integ-note"]').includes("The engine answered with an error (500)."), r.text('[data-role="integ-note"]'));
  await r.tick(60000); assert.strictEqual(r.reads.integ, 2); r.eng.failInteg = null; r.eng.integ = clone(raw.integ_passed); await r.click(READ_BTN); assert.strictEqual(r.reads.integ, 3); assert.strictEqual(r.text('[data-role="integ-note"]'), ""); assert.deepStrictEqual(r.timers(), []); assert.strictEqual(r.sent.length, 0); r.leave();
  const u = pageRig({state: "state_plain", integ: "integ_never"}); u.eng.integ = "not an object"; await u.render(); assert.ok(/could not be read/i.test(u.text('[data-role="integ-note"]')), u.text('[data-role="integ-note"]')); u.leave();
});
check("T19 result: a run in which nothing was checked is never called passed or ok; the card says so in the plain sentence and names the buy block from the engine", async () => {
  const r = pageRig({state: "state_plain", integ: "integ_nothing_checked"}); await r.render(); const t = r.text(RESULT);
  const word = raw.integ_nothing_checked.line.text; assert.ok(t.includes(word), t); assert.strictEqual(r.text('[data-role="run-state"]'), word); assert.notStrictEqual(r.q('[data-role="run-state"]').getAttribute("data-tone"), "profit"); assert.strictEqual(r.q('[data-role="run-state"]').getAttribute("data-tone"), "loss");
  assert.ok(!/\bok\b|Integration: ok/i.test(t), "no 'ok' anywhere in the result: " + t); assert.ok(!/Passed/.test(t), "no step is called Passed: " + t); assert.deepStrictEqual(stepRows(r).map((x) => x[1]), ["Skipped", "Skipped", "Skipped"]);
  assert.strictEqual(r.text('[data-role="run-buys"]'), "The engine reports no pause of new buys from the pre-market check."); r.leave();
  const l = pageRig({state: "state_real_off", integ: "integ_nothing_checked_live"}); await l.render(); assert.ok(l.text(RESULT).includes(raw.integ_nothing_checked_live.line.text)); assert.strictEqual(l.text('[data-role="run-buys"]'), "New buys are paused. The engine's reason: pre-market check has not passed today"); assert.strictEqual(l.q('[data-role="run-buys"]').getAttribute("data-tone"), "loss"); l.leave();
});
check("T19 result: each step is shown as Passed, Failed or Skipped in words, with the engine's counts and details; the buy block comes from the engine, and when it does not say, the card sends the reader to System health", async () => {
  const r = pageRig({state: "state_plain", integ: "integ_failed"}); await r.render(); const a = raw.integ_failed;
  assert.deepStrictEqual(stepRows(r).map((x) => x[1]), ["Passed", "Failed", "Skipped"]); assert.deepStrictEqual(stepRows(r).map((x) => x[2]), a.last.steps.map((s) => s.detail)); assert.deepStrictEqual(stepRows(r).map((x) => x[0]), a.last.steps.map((s) => s.name));
  assert.strictEqual(r.text('[data-role="run-counts"]'), "1 failed, 1 passed, 1 skipped"); assert.strictEqual(r.text('[data-role="run-state"]'), a.line.text); assert.ok(/^Ran /.test(r.text('[data-role="run-ran"]')), r.text('[data-role="run-ran"]'));
  assert.strictEqual(r.text('[data-role="run-buys"]'), "New buys are paused. The engine's reason: " + a.canary); r.leave();
  const g = pageRig({state: "state_plain", integ: "integ_passed"}); delete g.eng.integ.canary; await g.render(); assert.strictEqual(g.text('[data-role="run-buys"]'), BUYS_ELSEWHERE); g.leave();
  const n = pageRig({state: "state_plain", integ: "integ_never"}); await n.render(); assert.strictEqual(n.text('[data-role="run-state"]'), "The pre-market check has not run yet."); assert.strictEqual(n.qa('[data-role="run-steps"] li').length, 0); n.leave();
  const u = pageRig({state: "state_plain", integ: "integ_unreadable"}); await u.render(); assert.ok(/not known whether a check passed/.test(u.text('[data-role="run-state"]'))); u.leave();
  const o = pageRig({state: "state_plain", integ: "integ_off"}); await o.render(); assert.ok(/switched off/.test(o.text('[data-role="run-buys"]'))); o.leave();
});
check("T19 result: the engine's step names, details, reasons and answers are text only; nothing is drawn as markup, whatever a step says", async () => {
  const r = pageRig({state: "state_hostile", integ: "integ_hostile", answers: [true], answer: () => failOf("run_halted")}); await r.render();
  assert.ok(r.text(RESULT).includes(MARKUP)); assert.strictEqual(r.qa("img, script, iframe, svg, a").length, 0); assert.ok(stepRows(r).some((x) => x[2] === MARKUP));
  const h = pageRig({state: "state_halted_hostile", view: STOP, integ: "integ_hostile"}); await h.render(); assert.strictEqual(h.qa("img, script, iframe, svg, a").length, 0); h.leave(); r.leave();
});
check("T19 checks: the Claude step has its own Save that sends only {integration_claude}; no word asked for a practice file; the REAL dialog (the existing one) when the saved file is armed; Cancel sends nothing; the word rides on this save only", async () => {
  const r = pageRig({state: "state_plain", answer: tools19()}); await r.render(); assert.ok(r.q(CHECKS_SAVE).disabled, "nothing to save"); assert.strictEqual(r.q(swb("integration_claude", "off")).getAttribute("aria-pressed"), "true");
  await r.click(swb("integration_claude", "on")); assert.ok(/Include one tiny Claude call in the pre-market check: on/i.test(r.text('[data-role="checks-summary"]')), r.text('[data-role="checks-summary"]')); await r.click(CHECKS_SAVE);
  assert.deepStrictEqual(saves(r), [{integration_claude: true}]); assert.strictEqual(r.asks.length, 0); assert.strictEqual(r.sent.length, 1); assert.strictEqual(r.msg("checks"), "Saved."); r.leave();
  const a = pageRig({state: "state_armed", answers: [false, true], answer: tools19()}); await a.render(); await a.click(swb("integration_claude", "on")); await a.click(CHECKS_SAVE);
  assert.strictEqual(a.asks.length, 1); assert.strictEqual(a.asks[0].typed, "REAL"); assert.strictEqual(a.asks[0].title, "Save while real orders may be placed by the agent?"); assert.strictEqual(a.sent.length, 0, "Cancel sends nothing"); assert.strictEqual(a.msg("checks"), "Nothing was sent.");
  await a.click(CHECKS_SAVE); assert.deepStrictEqual(saves(a), [{integration_claude: true, confirm_real: "REAL"}]); a.leave();
  const t = pageRig({state: "state_armed", answers: [true, true], answer: tools19()}); await t.render(); await t.click(RUN_BTN); await t.click(FORGET_BTN); assert.deepStrictEqual(t.sent.map((x) => x.body), [{}, {}], "the run and the forget carry no word"); assert.ok(t.asks.every((d) => d.typed === null)); t.leave();
});
check("T19 checks: a saved Claude step that the engine does not state is Not known and sends nothing until picked; the card's own keys are the only keys; another card's draft is not sent with it", async () => {
  const r = pageRig({state: "state_plain", answer: tools19()}); delete r.eng.state.settings.integration_claude; await r.render(); assert.ok(/Not known/.test(r.text('[data-role="saved-integration_claude"]')), r.text('[data-role="saved-integration_claude"]')); assert.ok(r.q(CHECKS_SAVE).disabled);
  await typeIn(r, fld(AL, "email"), "armed@example.com"); await r.click(swb("integration_claude", "off")); await r.click(CHECKS_SAVE); assert.deepStrictEqual(saves(r), [{integration_claude: false}]); r.leave();
});
check("T19 keyboard and words: the two actions say in words what they do and why they are off; every state of the result is words, not colour; the focus goes back to the button after a dialog", async () => {
  const r = pageRig({state: "state_plain", answers: [true, false], answer: tools19()}); await r.render();
  assert.ok(/reads NSE, BSE, Yahoo/.test(r.text(TL)) && /cannot be undone/i.test(r.text('[data-role="forget-help"]')), "the cards say what they do"); assert.strictEqual(r.q('[data-role="run-message"]').getAttribute("aria-live"), "polite"); assert.strictEqual(r.q('[data-role="run-result"]').getAttribute("aria-live"), "polite");
  await r.click(RUN_BTN); assert.ok(r.q(RUN_BTN) !== null); await r.click(FORGET_BTN); assert.ok(focused(r) === r.q(FORGET_BTN), "after a cancelled dialog the focus is on the button"); r.leave();
});
check("T19 forget: after an answer the engine is read again (nothing is sent again), and a forget that is refused leaves the page as it was", async () => {
  const r = pageRig({state: "state_plain", answers: [true], answer: tools19()}); await r.render(); const before = r.reads.state; await r.click(FORGET_BTN); assert.ok(r.reads.state > before, "read again"); assert.strictEqual(r.sent.length, 1); r.leave();
});

// ---- fix round: tests that were missing (the code was right; each one must kill its mutant) ----
check("FIX R08 model and page: a run with 0 passed and 1 failed reads Failed (the engine's own line and counts), never 'Nothing was checked'", async () => {
  const a = fx("integ_zero_passed_one_failed"), v = M.integration(a, NOW);
  assert.deepStrictEqual(a.counts, {passed: 0, failed: 1, skipped: 1}); assert.strictEqual(v.nothing, false); assert.ok(/failed/i.test(v.verdict) && !/Nothing was checked/.test(v.verdict), v.verdict); assert.strictEqual(v.counts, "1 failed, 0 passed, 1 skipped");
  const r = pageRig({state: "state_plain", integ: "integ_zero_passed_one_failed"}); await r.render(); assert.ok(/failed/i.test(r.text('[data-role="run-state"]')) && !/Nothing was checked/.test(r.text(RESULT)), r.text(RESULT)); assert.strictEqual(r.text('[data-role="run-counts"]'), "1 failed, 0 passed, 1 skipped"); r.leave();
});
check("FIX R04/R05 page: a Run answered while a read of the result is out (a read that says it is not running) is looked at again after the answer, and the run shows; both the look and the press's wish for one are needed", async () => {
  const r = pageRig({state: "state_plain", integ: "integ_never", answers: [true], answer: tools19()}); await r.render(); assert.strictEqual(r.reads.integ, 1);
  r.held.integ = {atCall: true}; await r.click(READ_BTN); assert.strictEqual(r.reads.integ, 2, "the person's read is out"); const release = r.held.integ.release; r.held.integ = null;
  await r.click(RUN_BTN); assert.strictEqual(r.sent.length, 1, "the Run was confirmed and sent once"); assert.strictEqual(r.reads.integ, 2, "one read at a time: no second read while one is out");
  r.eng.integ = clone(raw.integ_running);   // the check began after that read was asked
  release(); await settle(); assert.strictEqual(r.reads.integ, 3, "after the Run's answer the card looks again"); assert.ok(/running now/.test(r.text('[data-role="run-running"]')), r.text('[data-role="run-running"]')); assert.deepStrictEqual(r.timers(), [3000], "and the poll goes on");
  assert.ok(r.q(RUN_BTN).disabled, "Run is off while the check runs"); assert.strictEqual(r.sent.length, 1); assert.strictEqual(r.flight.max, 1); r.leave();
});
check("FIX R18 page: the Read-only card's own Try again (a failed state read) reads once and brings the rows back", async () => {
  const r = pageRig({state: "state_plain"}); r.eng.failState = {status: 500, message: "The engine answered with an error (500)."}; await r.render();
  assert.ok(/Could not load this/.test(r.text(RO)) && !r.q('[data-retry="st-readonly"]').hasAttribute("hidden")); assert.strictEqual(r.qa('[data-role="ro-rows"] li').length, 0);
  r.eng.failState = null; const before = r.reads.state; await r.click('[data-retry="st-readonly"]'); assert.strictEqual(r.reads.state, before + 1, "one read of the state");
  assert.strictEqual(r.qa('[data-role="ro-rows"] li').length, 8, "the rows appear"); assert.ok(!/Could not load this/.test(r.text(RO)) && r.q('[data-retry="st-readonly"]').hasAttribute("hidden")); assert.strictEqual(r.sent.length, 0); r.leave();
});

check("FIX engine words: the Tools card shows the engine's line and level for every stored result, never an 'ok' of its own for a run that is not a pass; a failed count reads Failed", async () => {
  const model = (k) => M.integration(fx(k), NOW);
  // the engine judges a stored result by its steps: these two odd results (ok: true over a step that is not ok) come back as failed, and the card shows the engine's own line
  const a = fx("integ_step_without_ok"); assert.strictEqual(a.line.text, "Integration: failed 08:35 · 1 failed, 1 passed", "the engine's own line for this odd result"); const av = model("integ_step_without_ok");
  assert.deepStrictEqual([av.verdict, av.tone, av.counts, av.nothing], [a.line.text, "loss", "1 failed, 1 passed", false]);
  const b = fx("integ_skipped_not_ok"); assert.strictEqual(b.line.level, "bad"); assert.ok(/^Integration: failed 08:35/.test(b.line.text), b.line.text); const bv = model("integ_skipped_not_ok");
  assert.deepStrictEqual([bv.verdict, bv.tone], [b.line.text, "loss"]);
  // and were an engine line ever to say ok over such steps, the page still adds no pass of its own: a failed count reads Failed, nothing checked reads so
  const la = fx("integ_step_without_ok"); la.line = {level: "ok", ok: true, text: "Integration: ok 08:35 · 1 failed, 1 passed", title: "", at: la.line.at}; const lav = M.integration(la, NOW);
  assert.ok(/^Failed/.test(lav.verdict) && !/Integration: ok/.test(lav.verdict), lav.verdict); assert.strictEqual(lav.tone, "loss");
  const lb = fx("integ_skipped_not_ok"); lb.line = {level: "ok", ok: true, text: "Integration: ok 08:35 · 0 passed, 2 skipped", title: "", at: lb.line.at}; const lbv = M.integration(lb, NOW);
  assert.deepStrictEqual([lbv.verdict, lbv.nothing, lbv.tone], [NOTHING(2), true, "warning"]); assert.deepStrictEqual(lbv.steps.map((x) => x.word), ["Skipped", "Skipped"]);
  const z = model("integ_zero_passed_one_failed"); assert.strictEqual(z.verdict, fx("integ_zero_passed_one_failed").line.text); assert.strictEqual(z.tone, "loss");
  for (const [k, want] of [["integ_step_without_ok", /^Integration: failed/], ["integ_skipped_not_ok", /^Integration: failed/], ["integ_nothing_checked", /^Integration: nothing checked/], ["integ_zero_passed_one_failed", /^Integration: failed/]]) {
    const r = pageRig({state: "state_plain", integ: k}); await r.render(); assert.ok(want.test(r.text('[data-role="run-state"]')), k + ": " + r.text('[data-role="run-state"]')); assert.ok(r.q('[data-role="run-state"]').getAttribute("data-tone") !== "profit", k); r.leave();
  }
  const g = pageRig({state: "state_plain", integ: "integ_passed"}); await g.render(); assert.strictEqual(g.q('[data-role="run-state"]').getAttribute("data-tone"), "profit", "a real pass the engine calls ok is green"); g.leave();
  const lie = fx("integ_passed"); lie.line.ok = false; assert.notStrictEqual(M.integration(lie, NOW).tone, "profit", "green needs the engine's own ok"); delete lie.line.ok; assert.notStrictEqual(M.integration(lie, NOW).tone, "profit", "an ok level without the engine's ok flag is not green");
  const stale = fx("integ_passed"); stale.line.level = "bad"; stale.line.ok = false; stale.line.text = "Integration: ok 08:35 · 3 passed, 2 skipped · not run for 5 trading days"; assert.deepStrictEqual([M.integration(stale, NOW).verdict, M.integration(stale, NOW).tone], [stale.line.text, "loss"]);
});

check("FIX forget message: the success says everything the dialog says was deleted (deals seen, recommendations, the Live account curve) and names what the engine says it removed; no list of names says only the sentence", () => {
  const O = (x) => M.outcome(x, NOW, true, "action");
  assert.strictEqual(O(raw.forget_ok.body).text, FORGOTTEN("seen deals, recommendations, past runs, Live account curve")); assert.strictEqual(O({ok: true, removed: ["state.json", "x.json"]}).text, FORGOTTEN("state.json, x.json"));
  assert.strictEqual(O({ok: true, removed: [5, null]}).text, FORGOTTEN(), "names the engine did not give are not made up"); assert.strictEqual(O({ok: true, removed: []}).text, "There was nothing to forget.");
  for (const x of [raw.forget_ok.body, {ok: true, removed: [5]}]) assert.ok(/Live account curve/.test(O(x).text) && /recommendations made so far/.test(O(x).text) && /deals already seen/.test(O(x).text), O(x).text);
  assert.ok(!/history/i.test(O(raw.forget_ok.body).text));
});

const UNREAD_NOTE = "The result could not be read. Use Read the result again.";
check("FIX R-run page: after a failed read of the result the card says plainly it could not be read, never says a check is running, and keeps Run off with the reason until a good read", async () => {
  const bad = {status: 500, message: "The engine answered with an error (500)."};
  const r = pageRig({state: "state_plain", integ: "integ_running", answers: [true], answer: tools19()}); await r.render(); assert.ok(r.q(RUN_BTN).disabled && /already running/i.test(r.text('[data-role="run-why"]')), "running is said while it is known");
  r.eng.failInteg = bad; await r.tick(3000); assert.deepStrictEqual(r.timers(), [], "a failed read stops the poll");
  const note = r.text('[data-role="integ-note"]'); assert.ok(note.startsWith(UNREAD_NOTE) && note.includes(bad.message), note);
  assert.ok(r.q(RUN_BTN).disabled, "Run stays off on doubtful data"); assert.ok(/could not be read/.test(r.text('[data-role="run-why"]')) && /Read the result again/.test(r.text('[data-role="run-why"]')) && !/already running/i.test(r.text('[data-role="run-why"]')), r.text('[data-role="run-why"]'));
  assert.strictEqual(r.text('[data-role="run-running"]'), "", "no claim that a check is running"); assert.ok(!/running/i.test(r.text(RESULT)), r.text(RESULT));
  await r.click(RUN_BTN); assert.strictEqual(r.sent.length, 0, "an off Run sends nothing"); assert.strictEqual(r.asks.length, 0);
  r.eng.failInteg = null; r.eng.integ = clone(raw.integ_passed); await r.click(READ_BTN); assert.ok(!r.q(RUN_BTN).disabled, "a good read brings Run back"); assert.strictEqual(r.text('[data-role="run-why"]'), ""); assert.strictEqual(r.text('[data-role="integ-note"]'), ""); r.leave();
  const p = pageRig({state: "state_plain", integ: "integ_passed"}); await p.render(); assert.ok(!p.q(RUN_BTN).disabled); p.eng.failInteg = bad; await p.click(READ_BTN);
  assert.ok(p.q(RUN_BTN).disabled && /could not be read/.test(p.text('[data-role="run-why"]')), "even an earlier answer that said not running does not make a press safe after a failed read"); assert.ok(p.text('[data-role="integ-note"]').startsWith(UNREAD_NOTE)); p.leave();
  const f = pageRig({state: "state_plain", integ: "integ_never"}); f.eng.failInteg = bad; await f.render(); assert.ok(f.q(RUN_BTN).disabled && f.text('[data-role="integ-note"]').startsWith(UNREAD_NOTE), "no answer at all and the first read failed"); f.eng.failInteg = null; await f.click(READ_BTN); assert.ok(!f.q(RUN_BTN).disabled); f.leave();
});

// ================ FINAL FIX ROUND ================================================================================================================================
const TG_WORDS = "Your Telegram chat can ask the agent questions and place practice orders. When real orders are enabled, a real order you review there can also be placed from the chat. The chat can also install a checked update of the agent, after you confirm there.";
const TG_OLD = "It never places a real order";
check("FINAL 1 Telegram: the help line says the true sentence; the old false one is in no page state, no source file and no doc", async () => {
  const r = pageRig({state: "state_plain"}); await r.render();
  assert.ok(r.text(AL).includes(TG_WORDS), "the new sentence is on the card"); assert.ok(!r.all().includes(TG_OLD)); r.leave();
  for (const s of STATES) { const p = pageRig({state: s}); await p.render(); assert.ok(!p.all().includes(TG_OLD), s); p.leave(); }
  const walk = (d, out) => { for (const e of fs.readdirSync(d, {withFileTypes: true})) { const f = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== ".git") walk(f, out); } else if (/\.(md|js|py|html|json|txt)$/.test(e.name)) out.push(f); } return out; };
  const root = path.join(__dirname, "..");
  for (const sub of ["docs", "trading_agent", "tests", "tools", ".superpowers"]) for (const f of walk(path.join(root, sub), [])) {
    if (f === __filename || f.endsWith("fix-report.md") || /final-fix/.test(f)) continue;   // (this file and the fix report quote the old sentence to say it is gone)
    assert.ok(!fs.readFileSync(f, "utf8").includes(TG_OLD), "the old sentence is still in " + path.relative(root, f));
  }
});
check("FINAL 1 Telegram: switching commands Off -> On opens a confirmation that shows the sentence; Cancel sends nothing; a yes sends once; switching it Off asks nothing", async () => {
  const no = pageRig({state: "state_plain", answers: [false], answer: () => body("save_ok")}); await no.render(); await no.click(swb("telegram_commands", "on")); await no.click(SAVES.alerts);
  assert.strictEqual(no.asks.length, 1); const d = no.asks[0]; hasKeys(d, ["title", "body", "rows", "typed", "confirmLabel"]); assert.strictEqual(d.typed, null);
  assert.ok(d.body === TG_WORDS || d.rows.some((x) => x.value === TG_WORDS), JSON.stringify(d)); assert.strictEqual(no.sent.length, 0); assert.strictEqual(no.msg("alerts"), "Nothing was sent."); no.leave();
  const yes = pageRig({state: "state_plain", answers: [true], answer: () => body("save_ok")}); await yes.render(); await yes.click(swb("telegram_commands", "on")); await yes.click(SAVES.alerts);
  assert.strictEqual(yes.asks.length, 1); assert.deepStrictEqual(saves(yes), [{telegram_commands: true}]); yes.leave();
  const off = pageRig({state: "state_alerts_set", answers: [true], answer: () => body("save_ok")}); await off.render(); await off.click(swb("telegram_commands", "off")); await off.click(SAVES.alerts);
  assert.strictEqual(off.asks.length, 0, "Off is the safer change"); assert.deepStrictEqual(saves(off), [{telegram_commands: false}]); off.leave();
  const other = pageRig({state: "state_plain", answers: [true], answer: () => body("save_ok")}); await other.render(); await typeIn(other, fld(AL, "email"), "a@example.com"); await other.click(SAVES.alerts);
  assert.strictEqual(other.asks.length, 0, "a save that does not switch commands on asks nothing"); other.leave();
});
check("FINAL 1 Telegram: with the saved file armed the one REAL dialog also carries the sentence (still one dialog, the word REAL, an empty box)", async () => {
  const r = pageRig({state: "state_armed", answers: [true], answer: () => body("save_ok")}); await r.render(); await r.click(swb("telegram_commands", "on")); await r.click(SAVES.alerts);
  assert.strictEqual(r.asks.length, 1); assert.strictEqual(r.asks[0].typed, "REAL"); assert.ok(r.asks[0].body === TG_WORDS || JSON.stringify(r.asks[0].rows).includes(TG_WORDS) || r.asks[0].body.includes(TG_WORDS), JSON.stringify(r.asks[0]));
  assert.deepStrictEqual(saves(r), [{telegram_commands: true, confirm_real: "REAL"}]); r.leave();
});
const Gen = require(path.join(dir, "pages", "settings-general.js"));
check("FINAL 1 Telegram: the sentence is in the signature: a card whose sentence differed between the reads would send nothing", () => {
  const a = Gen.model("alerts", {state: fx("state_plain"), gen: {fields: [], touched: [], picks: [{key: "telegram_commands", want: true, was: false}], removes: []}, busy: null, stopView: RUN, errors: {}});
  const b = Gen.model("alerts", {state: fx("state_plain"), gen: {fields: [], touched: [], picks: [], removes: []}, busy: null, stopView: RUN, errors: {}});
  assert.notStrictEqual(a.sig, b.sig); assert.ok(a.sig.includes("Telegram"), "the pick shows in the signature");
});


// ---- FINAL 2: a saved file that cannot be read locks Enable and both raises (with automatic on and safeguard off, which were locked already) ----
const FILE_OFF = "The saved settings could not be read, so this is off until they can be.";
const FBX = '[data-field="budget"]', FPX = '[data-field="pct"]', FBS = '[data-action="budget-save"]', FPS = '[data-action="max-save"]', FEN = '[data-action="enable"]';
check("FINAL 2 model: with the saved file unreadable Enable, a budget raise and a per-order raise are locked in words; lowering, disabling and cancelling are not", () => {
  const un = fx("state_unreadable_env"), ap = fx("appr_dry_green"), lk = M.locks(un, RUN);
  for (const k of ["enable", "raiseBudget", "raiseMaxOrder"]) assert.strictEqual(lk[k], FILE_OFF, k);
  assert.ok(/Every saved safeguard/.test(lk.autoOn) && /Every saved safeguard/.test(lk.safeguardOff), "the two old locks keep their words");
  assert.strictEqual(M.enableCard(ap, RUN, M.fileUnreadable(un)).canEnable, false); assert.strictEqual(M.enableCard(ap, RUN, M.fileUnreadable(un)).why, FILE_OFF);
  assert.strictEqual(M.enableCard(ap, RUN, M.fileUnreadable(fx("state_plain"))).canEnable, true, "a readable file does not lock it");
  const live = M.enableCard(fx("appr_live"), RUN, true); assert.strictEqual(live.canDisable, true, "Back to the practice run stays allowed");
  const B = (b, p) => M.budgetCard(ap, RUN, {budget: b, pct: p}, NOW, null, true);
  assert.deepStrictEqual([B("30000").budgetCheck.ok, B("30000").budgetCheck.message], [false, FILE_OFF]); assert.deepStrictEqual([B(undefined, "8").pctCheck.ok, B(undefined, "8").pctCheck.message], [false, FILE_OFF]);
  assert.strictEqual(B("10000").budgetCheck.ok, true, "lowering is allowed"); assert.strictEqual(B(undefined, "2").pctCheck.ok, true); assert.strictEqual(B().lockLine, FILE_OFF);
  assert.strictEqual(M.budgetCard(ap, RUN, {budget: "30000"}, NOW, null, false).budgetCheck.ok, true);
  assert.strictEqual(M.budgetCard(ap, STOP, {budget: "30000"}, NOW, null, true).budgetCheck.message, M.locks(fx("state_halted"), STOP).raiseBudget, "a stop is said first");
});
check("FINAL 2 page: state_unreadable_env + appr_dry_green: Enable and both raises show the line, are off, and a forced click sends nothing and opens no dialog; lowering still goes", async () => {
  const r = pageRig({state: "state_unreadable_env", approvals: "appr_dry_green", answers: [true, true, true]}); await r.render();
  assert.ok(r.q(FEN).disabled); assert.strictEqual(r.text('[data-role="enable-why"]'), FILE_OFF); r.q(FEN).fire("click"); await settle();
  await typeIn(r, FBX, "30000"); await typeIn(r, FPX, "8");
  assert.ok(r.q(FBS).disabled && r.q(FPS).disabled); assert.ok(r.all().includes(FILE_OFF)); assert.strictEqual(r.text('[data-role="budget-check"]'), FILE_OFF); assert.strictEqual(r.text('[data-role="pct-check"]'), FILE_OFF);
  r.q(FBS).fire("click"); r.q(FPS).fire("click"); await settle(); assert.strictEqual(r.sent.length, 0); assert.strictEqual(r.asks.length, 0);
  await typeIn(r, FBX, "10000"); await typeIn(r, FPX, "2"); assert.ok(!r.q(FBS).disabled && !r.q(FPS).disabled, "lowering is allowed");
  await r.click(FBS); assert.deepStrictEqual(r.sent.map((x) => [x.path, x.body]), [["/api/approvals/budget", {budget: 10000}]]); r.leave();
  const q = pageRig({state: "state_unreadable_env", approvals: "appr_dry_green", answers: [true]}); await q.render(); await typeIn(q, FPX, "2"); await q.click(FPS); assert.strictEqual(q.sent.length, 1); assert.deepStrictEqual(q.sent[0].body, {pct: 2}); q.leave();
  const l = pageRig({state: "state_unreadable_env", approvals: "appr_live", answers: [true], answer: () => ({live_enabled: false, mode: "dry"})}); await l.render(); assert.ok(!l.q('[data-action="disable"]').disabled); await l.click('[data-action="disable"]');
  assert.strictEqual(l.sent.length, 1, "Back to the practice run is not locked"); l.leave();
});
check("FINAL 2 page: a state that cannot be read at all keeps its own lock, and a readable file locks nothing", async () => {
  const r = pageRig({state: "state_plain", approvals: "appr_dry_green"}); r.eng.failState = {status: 500, message: "The engine answered with an error (500)."}; await r.render();
  assert.ok(r.q(FEN).disabled && r.text('[data-role="enable-why"]').includes("could not be read"), r.text('[data-role="enable-why"]')); r.leave();
  const ok = pageRig({state: "state_plain", approvals: "appr_dry_green"}); await ok.render(); assert.ok(!ok.q(FEN).disabled); assert.ok(!ok.all().includes(FILE_OFF)); ok.leave();
});
check("FINAL 2 page: a file that becomes unreadable while the dialog is open sends nothing (Enable, budget raise, per-order raise)", async () => {
  const flip = (r) => () => { r.eng.state = clone(raw.state_unreadable_env); return true; };
  const e = pageRig({state: "state_plain", approvals: "appr_dry_green", answers: [() => flip(e)()]}); await e.render(); await e.click(FEN);
  assert.strictEqual(e.asks.length, 1); assert.strictEqual(e.sent.length, 0); assert.strictEqual(e.msg("enable"), "Nothing was sent: " + FILE_OFF); e.leave();
  const b = pageRig({state: "state_plain", approvals: "appr_dry_green", answers: [() => flip(b)()]}); await b.render(); await typeIn(b, FBX, "30000"); await b.click(FBS);
  assert.strictEqual(b.asks.length, 1); assert.strictEqual(b.sent.length, 0); assert.strictEqual(b.msg("budget"), "Nothing was sent: " + FILE_OFF); b.leave();
  const p = pageRig({state: "state_plain", approvals: "appr_dry_green", answers: [() => flip(p)()]}); await p.render(); await typeIn(p, FPX, "8"); await p.click(FPS);
  assert.strictEqual(p.asks.length, 1); assert.strictEqual(p.sent.length, 0); assert.strictEqual(p.msg("budget"), "Nothing was sent: " + FILE_OFF); p.leave();
});
check("FINAL 2 page: a lowering is sent even when the file becomes unreadable while its dialog is open", async () => {
  const r = pageRig({state: "state_plain", approvals: "appr_dry_green", answers: [() => { r.eng.state = clone(raw.state_unreadable_env); return true; }]}); await r.render(); await typeIn(r, FBX, "10000"); await r.click(FBS);
  assert.strictEqual(r.sent.length, 1, "the safer change is not held back"); r.leave();
});


// ---- FINAL 3: "being sent" is said only while a request is out; an open confirmation says to finish it ----
const FINISH_FIRST = "Finish the open confirmation first.", BEING_SENT = "Another change is still being sent. Wait for the answer.";
check("FINAL 3 words: while only a confirmation is open the other cards say to finish it, never that a change is being sent; while a request is out they say it is being sent", async () => {
  const cards = ["order", "enable", "budget", "safeguards", "alerts", "watch", "emails", "checks", "run", "forget"];
  const r = pageRig({state: "state_plain", approvals: "appr_dry_green", answers: [true]}); r.held.ask = {}; await r.render(); await r.click(swb("telegram_commands", "on")); r.q(SAVES.alerts).click(); await settle();
  assert.strictEqual(r.asks.length, 1, "the confirmation is open");
  for (const c of cards.filter((k) => k !== "alerts")) assert.strictEqual(r.msg(c), FINISH_FIRST, c);
  assert.ok(!r.all().includes("being sent"), "no request is out, so nothing says one is being sent"); assert.strictEqual(r.sent.length, 0);
  assert.ok(r.q('[data-action="enable"]').disabled, "the other cards are still held off");
  r.held.ask.release(true); await settle(); r.leave();
  const s = pageRig({state: "state_plain", answers: [true]}); s.held.send = {}; await s.render(); await typeIn(s, fld(AL, "email"), "a@example.com"); await s.click(SAVES.alerts);
  assert.strictEqual(s.sent.length, 1); for (const c of cards.filter((k) => k !== "alerts")) assert.strictEqual(s.msg(c), BEING_SENT, c);
  s.held.send.release(); await settle(); s.leave();
});
check("FINAL 3 words: a cancelled confirmation leaves no 'finish' words behind", async () => {
  const r = pageRig({state: "state_plain", answers: [false]}); await r.render(); await r.click(swb("telegram_commands", "on")); await r.click(SAVES.alerts);
  for (const c of ["order", "enable", "budget", "run"]) assert.notStrictEqual(r.msg(c), FINISH_FIRST, c); assert.strictEqual(r.msg("alerts"), "Nothing was sent."); r.leave();
});

// ---- FINAL 4: a refusal made inside the one sender (another request is out) clears a typed secret too ----
check("FINAL 4 secrets: two pages, both confirmed; the one refused because the other's request is out says so, clears its typed secret and says that it did", async () => {
  const r = pageRig({state: "state_armed", answer: () => body("save_ok")}); r.held.ask = {}; r.held.send = {}; await r.render();
  await typeIn(r, fld(AL, "token"), SECRET); r.q(SAVES.alerts).fire("click"); await settle(); const relA = r.held.ask.release;
  const root2 = r.dom.doc.createElement("main"); r.dom.doc.body.appendChild(root2); const B = SettingsPage.create(r.deps); B.render(root2); await settle();
  const boxB = root2.querySelector(fld(AL, "chat")); boxB.type(SECRET); await settle(); root2.querySelector(SAVES.alerts).click(); await settle(); const relB = r.held.ask.release;
  assert.strictEqual(r.asks.length, 2, "both dialogs are open"); r.held.ask = null; relA(true); await settle(); relB(true); await settle();
  assert.strictEqual(r.sent.length, 1, "one request");
  const msgB = squash(root2.querySelector('[data-role="alerts-message"]').textContent); assert.ok(msgB.startsWith("Nothing was sent: another change is still being sent. Wait for its answer."), msgB); assert.ok(msgB.endsWith(CLEARED), msgB);
  assert.strictEqual(boxB.value, "", "the secret typed on the refused page is not left in its box"); assert.ok(!root2.textContent.includes(SECRET));
  const rel = r.held.send.release; r.held.send = null; rel(); await settle(); assert.strictEqual(r.sent.length, 1); r.leave(); B.leave();
});

// ---- FINAL 5: the Tools card never says new buys are always paused; it says what a failed check does ----
check("FINAL 5 tools: the help line and the Run dialog say only that a failed check pauses new buys, and the old always-paused sentence is gone", async () => {
  const IF_FAILS = "If a check fails, new automatic buys are paused until a check passes. With real orders on, from 09:10 on a trading day new automatic buys also wait until a check has passed that day.";
  for (const k of ["integ_passed", "integ_failed", "integ_nothing_checked", "integ_never"]) {
    const r = pageRig({state: "state_plain", integ: k, answers: [false]}); await r.render();
    assert.ok(r.text('[data-section="st-tools"]').includes(IF_FAILS), k); assert.ok(!r.all().includes("New buys stay paused"), k);
    await r.click(RUN_BTN); assert.ok(r.asks.length === 1 && r.asks[0].body.endsWith(IF_FAILS) && !r.asks[0].body.includes("stay paused"), k); r.leave();
  }
  const ok = pageRig({state: "state_plain", integ: "integ_passed"}); await ok.render(); assert.ok(/no pause of new buys/i.test(ok.text(RESULT)) || !/paused/.test(ok.text('[data-role="run-buys"]')), "the card's result line is not contradicted"); ok.leave();
});

// ---- FINAL 6: the Enable signature holds every text of the scorecard that the card shows ----
check("FINAL 6 enable: a criterion's name, value or note that changes between the reads sends nothing (before and after the confirmation); an unchanged scorecard still sends once", async () => {
  for (const field of ["name", "text"]) for (const when of ["before", "after"]) {
    const r = pageRig({approvals: "appr_dry_green", answers: [() => { if (when === "after") r.eng.approvals.scorecard.criteria[0][field] = "Changed words (invented)"; return true; }], answer: () => ({live_enabled: true, mode: "live"})}); await r.render();
    if (when === "before") { const real = r.deps.readApprovals; let on = false; r.deps.readApprovals = () => { if (on) r.eng.approvals.scorecard.criteria[0][field] = "Changed words (invented)"; return real(); }; r.page.leave(); r.page = SettingsPage.create(r.deps); await r.render(); on = true; }
    await r.click(FEN); assert.strictEqual(r.sent.length, 0, field + " " + when); assert.ok(/^Nothing was sent: the engine's settings changed while you looked/.test(r.msg("enable")), field + " " + when + ": " + r.msg("enable")); r.leave();
  }
  const same = pageRig({approvals: "appr_dry_green", answers: [true], answer: () => ({live_enabled: true, mode: "live"})}); await same.render(); await same.click(FEN); assert.strictEqual(same.sent.length, 1); same.leave();
});

// ---- FINAL 7a: every general card asks for REAL exactly when the engine would: the saved file armed under some reading, or not known to be unarmed (never less) ----
// The engine demands the word when the bytes a save writes are armed under either reading (real Groww orders AND automatic trading on). Fields the engine did not send (an older engine) are "not known".
const PRESS7 = Object.assign({}, PRESS18, {checks: async (r) => { await r.click(swb("integration_claude", "on")); }});
const SAVES7 = Object.assign({}, SAVES, {checks: '[data-action="checks-save"]'});
const WANT7 = Object.assign({}, WANT18, {checks: {integration_claude: true}});
check("FINAL 7a REAL: all four general cards ask for the word when real orders are on and automatic is on, mixed or not known, or when whether real orders are on is not known; none asks when the file says no real orders, or automatic is off in both readings", async () => {
  const cases = [
    ["armed", "state_armed", {}, true], ["real not known (field missing) with automatic on", "state_armed", {real_orders_persisted: undefined}, true], ["real not known (null) with automatic on", "state_armed", {real_orders_persisted: null}, true],
    ["real on, automatic not known (field missing)", "state_real_off", {auto_trade_persisted: undefined, auto_trade_mixed: undefined}, true], ["neither known (an older engine)", "state_plain", {real_orders_persisted: undefined, auto_trade_persisted: undefined, auto_trade_mixed: undefined}, true],
    ["real on, automatic mixed", "state_auto_mixed", {}, true], ["real not known, automatic mixed", "state_auto_mixed", {real_orders_persisted: undefined}, true],
    ["real on, automatic off in both readings", "state_real_off", {}, false], ["real off, automatic on", "state_plain", {auto_trade_persisted: true}, false], ["real off, automatic not known", "state_plain", {auto_trade_persisted: undefined, auto_trade_mixed: undefined}, false]
  ];
  for (const [what, st, patch, asked] of cases) for (const card of Object.keys(SAVES7)) {
    const r = pageRig({state: st, answers: [true], answer: () => body("save_ok")});
    for (const k of Object.keys(patch)) { if (patch[k] === undefined) delete r.eng.state.settings[k]; else r.eng.state.settings[k] = patch[k]; }
    await r.render(); await PRESS7[card](r); await r.click(SAVES7[card]);
    const real = r.asks.filter((a) => a.typed === "REAL");
    assert.strictEqual(real.length, asked ? 1 : 0, what + " / " + card + ": asked " + real.length);
    assert.deepStrictEqual(saves(r), [Object.assign({}, WANT7[card], asked ? {confirm_real: "REAL"} : {})], what + " / " + card); r.leave();
  }
}, 60000);
check("FINAL 7a REAL: a No in the REAL dialog sends nothing, on every general card, when whether real orders are on is not known", async () => {
  for (const card of Object.keys(SAVES7)) {
    const r = pageRig({state: "state_armed", answers: [false]}); delete r.eng.state.settings.real_orders_persisted; await r.render(); await PRESS7[card](r); await r.click(SAVES7[card]);
    assert.strictEqual(r.asks.length, 1, card); assert.strictEqual(r.asks[0].typed, "REAL"); assert.strictEqual(r.sent.length, 0, card); r.leave();
  }
});

// ---- FINAL 7b: "Try again" while a request is out does nothing ----
check("FINAL 7b retry: Try again, shown on a card whose read failed, does nothing while a request is out: no read, no send, no dialog", async () => {
  const r = pageRig({state: "state_plain", answers: [true]}); r.held.send = {}; await r.render(); await r.click(swb("telegram_alerts", "off")); await r.click(SAVES.alerts);
  assert.strictEqual(r.sent.length, 1); r.eng.failState = {status: 500, message: "The engine answered with an error (500)."};
  const retry = r.q('[data-retry="st-order"]'); assert.ok(retry, "the retry button exists"); const reads = [r.reads.state, r.reads.approvals];
  for (const id of ["st-order", "st-enable", "st-budget", "st-safeguards", "st-alerts", "st-watch", "st-emails", "st-tools", "st-readonly"]) { const b = r.q('[data-retry="' + id + '"]'); if (b) { b.removeAttribute("hidden"); b.fire("click"); } }
  await settle(); assert.deepStrictEqual([r.reads.state, r.reads.approvals], reads, "no read"); assert.strictEqual(r.sent.length, 1); assert.strictEqual(r.asks.length, 0, "no dialog");
  r.eng.failState = null; r.held.send.release(); await settle(); r.leave();
  const q = pageRig({state: "state_plain"}); q.eng.failState = {status: 500, message: "The engine answered with an error (500)."}; await q.render(); const n = q.reads.state; q.eng.failState = null; await q.click('[data-retry="st-order"]'); assert.ok(q.reads.state > n, "with nothing out, Try again reads"); q.leave();
});

// ---- FINAL 8: a closed select can cut its longest label on a phone: the chosen option's full label is also printed as wrapped text under it ----
check("FINAL 8 selects: under the Summary writer and the Disclosures source a line prints the chosen option's full label; it follows the choice; the option texts are as they were", async () => {
  const r = pageRig({state: "state_plain"}); await r.render();
  assert.strictEqual(r.text('[data-role="writer-full"]'), M.WRITERS.find((o) => o.value === "claude").label);
  for (const o of M.WRITERS) { r.q(fld(EM, "writer")).choose(o.value); await settle(); assert.strictEqual(r.text('[data-role="writer-full"]'), o.label, o.value); assert.strictEqual(r.qa(fld(EM, "writer") + " option").map((x) => x.textContent).join("|"), M.WRITERS.map((x) => x.label).join("|")); }
  for (const o of M.SOURCES.in) { r.q(fld(WA, "source")).choose(o.value); await settle(); assert.strictEqual(r.text('[data-role="source-full"]'), o.label, o.value); }
  assert.ok(r.q('[data-role="writer-full"]').getAttribute("class").includes("st-full"), "it is plain wrapped text, not part of the select"); r.leave();
  const old = pageRig({state: "state_plain"}); old.eng.state.settings.digest_writer = "legacy_writer"; await old.render(); assert.strictEqual(old.text('[data-role="writer-full"]'), "legacy_writer (as saved)"); old.leave();
  const none = pageRig({state: "state_plain"}); none.eng.failState = {status: 500, message: "x"}; await none.render(); assert.strictEqual(none.text('[data-role="writer-full"]'), "", "nothing is drawn before the engine's answer"); none.leave();
});
(async () => {
  for (const t of pending) { if (process.env.CHECK_ONLY && !t.name.includes(process.env.CHECK_ONLY)) continue; const t0 = Date.now(); try { await withLimit(Promise.resolve().then(t.fn), t.ms); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } if (process.env.CHECK_TIMES) process.stderr.write((Date.now() - t0) + " ms  " + t.name.slice(0, 90) + "\n"); }
  let inputCopies = {timeCases: [], investorCases: []};
  try {
    const inputCases = JSON.parse(fs.readFileSync(path.join(__dirname, "settings_input_cases.json"), "utf8"));
    inputCopies = {timeCases: inputCases.times.map((c) => ({text: c.text, page: M.timeOf(c.text)})), investorCases: inputCases.investors.map((c) => { const l = M.investorList(c.text); return {text: c.text, names: l.names, tooMany: l.tooMany, comma: l.comma, invisible: l.invisible}; })};
  } catch (e) { failures.push("the shared typed-text cases could not be run through the model: " + (e && e.message || e)); }
  finished = true;
  console.log(JSON.stringify({n, failures, copies: Object.assign({maxInvestors: M.MAX_INVESTORS, sources: {in: M.SOURCES.in.map((p) => p.value), us: M.SOURCES.us.map((p) => p.value)}, writers: M.WRITERS.map((p) => p.value)}, inputCopies)}));
})();
