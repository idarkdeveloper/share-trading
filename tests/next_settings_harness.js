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

(async () => {
  for (const t of pending) { if (process.env.CHECK_ONLY && !t.name.includes(process.env.CHECK_ONLY)) continue; try { await withLimit(Promise.resolve().then(t.fn), t.ms); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
