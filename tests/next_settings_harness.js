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
  assert.deepStrictEqual(Object.keys(c).sort(), ["get", "post", "replayGet", "replayPost", "settingsPost"]);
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
const ANSWERS = Object.keys(raw).filter((k) => !k.startsWith("state_") && !k.startsWith("appr_") && !["failed_read", "timed_out"].includes(k));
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
  assert.deepStrictEqual(Object.keys(M).sort(), ["NA", "OFF_LINE", "SOURCES", "WRITERS", "alerts", "alertsChanges", "budgetCard", "checks", "checksChanges", "dialogFor", "emails", "emailsChanges", "enableCard", "locks", "orderMode", "outcome",
    "parsePct", "parseRupees", "readOnly", "realOrders", "safeguards", "stopState", "watch", "watchChanges"].sort());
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
  assert.strictEqual(M.orderMode(fx("state_plain"), UNK, "auto").canSave, false); assert.ok(/not known/.test(M.orderMode(fx("state_plain"), UNK).disabled.auto));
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
  assert.strictEqual(B("", "25").pctCheck.ok, true, "the engine, not this page, judges the upper limit and answers in its own words");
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

// ---- stopped means no new risk ----
check("stopped: exactly the seven things the engine refuses are unavailable, and nothing else is", () => {
  const stopped = M.locks(fx("state_halted"), STOP), running = M.locks(fx("state_plain"), RUN);
  assert.deepStrictEqual(Object.keys(stopped), ["stop", "autoOn", "enable", "raiseBudget", "raiseMaxOrder", "safeguardOff", "runCheck", "forget"]);
  assert.strictEqual(stopped.stop, "stopped"); assert.strictEqual(running.stop, "running");
  for (const k of Object.keys(stopped).slice(1)) { assert.ok(/^Trading is stopped\. .+ is refused until it is released on the server\.$/.test(stopped[k]), k); assert.strictEqual(running[k], null, k); }
  const un = M.locks(fx("state_plain"), UNK); for (const k of Object.keys(un).slice(1)) assert.ok(/^Whether trading is stopped is not known\. .+ is unavailable until it is\.$/.test(un[k]), k);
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
  assert.deepStrictEqual(sg.rows.map((r) => r.word), ["On", "On", "On", "On", "On", "Off", "On", "On"]);   // the GTT stop-loss is off by default
  assert.deepStrictEqual([sg.changes, sg.needsOff, sg.canSave], [{}, false, false]);
  // the memory's own copy of a setting is never read: change it, the rows do not move
  const st = fx("state_plain"); st.settings.price_band_filter = false; assert.strictEqual(M.safeguards(st, RUN, {}).rows[0].word, "On");
  const mixed = M.safeguards(fx("state_mixed"), RUN, {}).rows[0];
  assert.deepStrictEqual([mixed.on, mixed.word, mixed.tone], [null, "Not the same on every machine, or not known", "warning"]);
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
  assert.ok(un.rows.every((r) => r.word === "Not the same on every machine, or not known")); assert.strictEqual(un.canSave, false); assert.ok(/not known/.test(un.why) && !/could not be read/.test(un.why), "the engine does not say the file could not be read, so neither does this page");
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
  const p = M.alerts(fx("state_plain")); assert.deepStrictEqual([p.webhook, p.heartbeat, p.token, p.chat, p.email], ["Not set", "Not set", "Not set", "Not set", ""]);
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
  assert.deepStrictEqual(M.watchChanges(st, {investors: "Sample Investor One\n\n  Sample Investor Three \r\nX"}).changes, {watch_investors: "Sample Investor One,Sample Investor Three,X"});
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
  assert.ok(/kill-switch --release/.test(by("Kill switch").how)); assert.ok(/stage|yet/.test(by("Practice starting cash").how)); assert.strictEqual(by("Practice starting cash").value, "₹80,000");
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
  for (const k of ["save_bad_email", "save_bad_webhook", "enable_no_word", "enable_not_green", "enable_auto_on", "enable_flag_off", "budget_raise_no_word", "max_over_20"]) { const o = O(k); assert.deepStrictEqual([o.tone, o.reread, o.askWord], ["loss", false, null], k); assert.strictEqual(o.text, raw[k].body.error, k); }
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
  assert.deepStrictEqual([O("preview_morning").text, O("preview_morning").reread], ["The email preview is ready.", false]); assert.strictEqual(t("forget_ok"), "Forgotten: the seen deals and the list of past recommendations.");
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
  for (const k of ["state_mixed", "state_unreadable_env"]) for (const r of M.safeguards(fx(k), RUN, {}).rows) if (r.on === null) assert.strictEqual(r.word, "Not the same on every machine, or not known", k);
  for (const s of STATES) for (const t of strings(everything(fx(s), fx("appr_live"), RUN))) assert.ok(!/could not be read/i.test(t) || /budget|approvals state/i.test(t) || (s === "state_unreadable_env" && /^The saved \.env could not be read, so the saved setting is not known\.$/.test(t)), s + ": " + t);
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

(async () => {
  for (const t of pending) { if (process.env.CHECK_ONLY && !t.name.includes(process.env.CHECK_ONLY)) continue; try { await withLimit(Promise.resolve().then(t.fn), t.ms); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures, copies: {sources: {in: M.SOURCES.in.map((p) => p.value), us: M.SOURCES.us.map((p) => p.value)}, writers: M.WRITERS.map((p) => p.value)}}));
})();
