// Drives the pure parts of trading_agent/ui/next/app.js (routing, nav markup) under Node, with no DOM.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_shell.py.
const assert = require("assert");
const path = require("path");
const A = require(path.join(__dirname, "..", "trading_agent", "ui", "next", "app.js"));
const F_ = require(path.join(__dirname, "..", "trading_agent", "ui", "next", "components", "format.js"));
F_.requireClock(true);   // a time label made with no clock (undefined) fails the harness; only an explicit null means "no clock: the full date"
const ModeBanner = require(path.join(__dirname, "..", "trading_agent", "ui", "next", "components", "mode-banner.js"));

const failures = []; let n = 0;
function check(name, fn) { n++; try { fn(); } catch (e) { failures.push(name + ": " + (e && e.message || e)); } }
// Async checks run one after another, each with a time limit, so one that never settles is reported by name
// instead of Node exiting silently.
const LIMIT_MS = 5000, pending = [];
function acheck(name, fn) { n++; pending.push({name, fn}); }
let finished = false;
process.on("exit", () => { if (!finished) { failures.push("harness stopped before every check finished (an async check never settled)"); console.log(JSON.stringify({n, failures})); process.exitCode = 1; } });
function withLimit(p) {
  let timer;
  const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("did not finish within " + LIMIT_MS + " ms")), LIMIT_MS); });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}

check("eight destinations in order", () => assert.deepStrictEqual(A.DESTINATIONS.map(d => d.id),
  ["overview", "portfolio", "deals", "research", "strategy", "replay", "screener", "health"]));
check("labels", () => assert.deepStrictEqual(A.DESTINATIONS.map(d => d.label),
  ["Overview", "Portfolio", "Deals and orders", "AI research", "Strategy lab", "Replay", "Screener", "System health"]));
check("route", () => {
  assert.strictEqual(A.route("#deals"), "deals");
  for (const d of A.DESTINATIONS) assert.strictEqual(A.route("#" + d.id), d.id);
  for (const bad of ["", "#", "#nope", "#settings", "#deals/x", "#<script>", "#__proto__", "#constructor", "deals", null, undefined, 5])
    assert.strictEqual(A.route(bad), "overview", String(bad));
});
check("the component gallery is a hidden route: reachable by address, not a destination, not in the nav", () => {
  assert.strictEqual(A.route("#gallery"), "gallery");
  for (const bad of ["#Gallery", "#gallery/", "#gallery ", "#galleries"]) assert.strictEqual(A.route(bad), "overview", bad);
  assert.strictEqual(A.DESTINATIONS.length, 8); assert.ok(!A.DESTINATIONS.some(d => d.id === "gallery"));
  const h = A.navHtml("gallery", {}); assert.ok(!h.includes("gallery") && !h.includes('aria-current'));
  assert.strictEqual((h.match(/<a /g) || []).length, 8);
});
check("nav marks the active item and shows counts", () => {
  const h = A.navHtml("deals", {deals: 1, research: 3});
  assert.strictEqual((h.match(/aria-current="page"/g) || []).length, 1);
  assert.ok(/href="#deals"[^>]*aria-current="page"/.test(h));
  assert.ok(h.includes(">1<") && h.includes(">3<"));
  assert.strictEqual((h.match(/<a /g) || []).length, 8);
});
check("nav with an unknown active id marks overview, and ignores bad counts", () => {
  const h = A.navHtml("nope", {deals: NaN, research: null, portfolio: "<b>"});
  assert.ok(/href="#overview"[^>]*aria-current="page"/.test(h));
  assert.ok(!h.includes("<b>") && !h.includes("NaN"));
});
check("register renders at once only when started and current", () => {
  assert.strictEqual(A.shouldRenderOnRegister(true, "deals", "deals"), true);
  assert.strictEqual(A.shouldRenderOnRegister(false, "deals", "deals"), false);
  assert.strictEqual(A.shouldRenderOnRegister(true, "deals", "health"), false);
});
check("register and start exist", () => {
  assert.strictEqual(typeof A.register, "function");
  assert.strictEqual(typeof A.start, "function");
});

const A_DIR = path.join(__dirname, "..", "trading_agent", "ui", "next");
const A_api = () => require(path.join(A_DIR, "services", "api-client.js"));
const S = (real, auto) => ({real_orders_persisted: real, auto_trade_persisted: auto, mode: "live", auto_trade: true});   // mode and auto_trade (memory) must be ignored
const WORDS = {
  recommend: "Recommendations only: no orders",
  "recommend-live": "Recommendations only: real orders are switched on, nothing places them",
  practice: "Practice: the agent trades practice money", dry: "Dry run: approvals go to practice",
  approve: "Real orders: you approve each", auto: "Real orders: the agent places them itself"
};
check("modeFrom", () => {
  assert.deepStrictEqual(A.modeFrom(S(false, false), null, {on: false}), {badge: "recommend", text: "Recommendations only: no orders"});
  assert.deepStrictEqual(A.modeFrom(S(true, false), null, {on: false}), {badge: "recommend-live", text: "Recommendations only: real orders are switched on, nothing places them"});
  assert.strictEqual(A.modeFrom(S(false, true), null, {on: false}).text, "Practice: the agent trades practice money");
  assert.strictEqual(A.modeFrom(S(false, true), null, {on: true, mode: "dry"}).badge, "practice");
  assert.strictEqual(A.modeFrom(S(true, false), null, {on: true, mode: "dry"}).text, "Dry run: approvals go to practice");
  assert.strictEqual(A.modeFrom(S(true, false), null, {on: true, mode: "live"}).text, "Real orders: you approve each");
  assert.deepStrictEqual(A.modeFrom(S(true, true), null, {on: false}), {badge: "auto", text: "Real orders: the agent places them itself"});
  assert.strictEqual(A.modeFrom(S(true, true), null, {on: true, mode: "live"}).badge, "auto");
  // live approvals reported by the engine outrank the practice row, whatever the saved flags say
  assert.deepStrictEqual(A.modeFrom(S(false, true), null, {on: true, mode: "live"}), {badge: "approve", text: "Real orders: you approve each"});
  assert.strictEqual(A.modeFrom(S(true, false), {at: "x", by: "y", text: "t"}, {on: true, mode: "live"}).badge, "stopped");
  assert.strictEqual(A.modeFrom(S(true, true), {at: "x", by: "y"}, {on: false}).badge, "stopped");
  assert.strictEqual(A.modeFrom({}, null, {}).badge, "recommend");            // missing fields read as off
  assert.strictEqual(A.modeFrom(undefined, null, undefined).badge, "recommend");
});
check("modeFrom: when the saved AUTO_TRADE lines disagree it is treated as automatic and said honestly, never as recommendations or approval", () => {
  const mixed = (real) => Object.assign(S(real, false), {auto_trade_mixed: true});
  const a = A.modeFrom(mixed(true), null, {on: false});
  assert.deepStrictEqual(a, {badge: "auto", text: "Real orders: the agent may place them itself (the saved AUTO_TRADE lines disagree)"});
  assert.strictEqual(A.modeFrom(mixed(true), null, {on: true, mode: "live"}).badge, "auto", "approvals do not outrank it");
  assert.strictEqual(A.modeFrom(mixed(true), null, {on: true, mode: "dry"}).badge, "auto");
  const p = A.modeFrom(mixed(false), null, {on: true, mode: "dry"}); assert.deepStrictEqual(p, {badge: "practice", text: "Practice: the agent may trade practice money (the saved AUTO_TRADE lines disagree)"});
  assert.strictEqual(A.modeFrom(mixed(false), {at: "x"}, {on: false}).badge, "stopped", "a stop still comes first");
  for (const v of [false, undefined, "true", 1]) assert.strictEqual(A.modeFrom(Object.assign(S(true, false), {auto_trade_mixed: v}), null, {on: false}).badge, "recommend-live", String(v));
});
check("modeFrom: auto_trade_mixed null (the engine could not read the saved .env) never claims a mode: it says the mode is not known, whatever the other flags and the approvals say; a MISSING field is not read as null", () => {
  const SAID = "The saved .env could not be read, so the saved setting is not known.";
  const APS = [{on: false}, {on: true, mode: "dry"}, {on: true, mode: "live"}, {on: true}, undefined];
  for (const auto of [true, false, undefined]) for (const real of [true, false, undefined]) for (const ap of APS) {
    const s = {auto_trade_mixed: null, mode: "live", auto_trade: true}; if (auto !== undefined) s.auto_trade_persisted = auto; if (real !== undefined) s.real_orders_persisted = real;   // (mode and auto_trade are the dashboard's memory: ignored)
    const m = A.modeFrom(s, null, ap), why = JSON.stringify([auto, real, ap]);
    const maybeReal = real === true || (ap !== undefined && ap.on === true && ap.mode !== "dry");   // the warning that real orders may be on is never dropped
    assert.deepStrictEqual(m, {badge: "", text: maybeReal ? SAID + " Real orders may be on." : SAID}, why);
    assert.ok(!/practice|recommend|dry run/i.test(m.text), why);
    assert.strictEqual(A.modeFrom(s, {at: "x"}, ap).badge, "stopped", "a stop still comes first: " + why);
    assert.ok(ModeBanner.html(m).includes('data-badge="unknown"') && ModeBanner.html(m).includes("Mode not known"), "the banner says it: " + why);
  }
  for (const v of [false, undefined, "true", 1]) for (const auto of [true, false]) assert.notStrictEqual(A.modeFrom(Object.assign(S(false, auto), {auto_trade_mixed: v}), null, {on: false}).text.slice(0, SAID.length), SAID, "only the engine's own null says it: " + String(v));
  const missing = Object.assign({}, S(true, false)); delete missing.auto_trade_mixed;
  assert.strictEqual(A.modeFrom(missing, null, {on: false}).badge, "recommend-live", "a missing field says nothing");
  const missingAuto = Object.assign({}, S(false, true)); delete missingAuto.auto_trade_mixed; assert.strictEqual(A.modeFrom(missingAuto, null, {on: false}).badge, "practice");
});
check("modeFrom: the words for an unreadable .env are the Settings page's own words for the same situation", () => {
  const Sm = require(path.join(__dirname, "..", "trading_agent", "ui", "next", "pages", "settings-model.js"));
  const state = {halt: null, settings: {auto_trade_persisted: null, auto_trade_mixed: null, real_orders_persisted: false, safeguards_persisted: []}};
  const note = Sm.orderMode(state, {known: true, halted: false}, undefined).note;
  assert.strictEqual(A.modeFrom(state.settings, null, {on: false}).text, note);
});
check("modeFrom: every row of the table, in the table's order, with the stopped row first", () => {
  const rows = [
    [S(true, true), {at: "x"}, {on: true, mode: "live"}, "stopped"], [S(false, false), {at: "x"}, {on: false}, "stopped"],
    [S(true, true), null, {on: true, mode: "live"}, "auto"], [S(true, true), null, {on: true, mode: "dry"}, "auto"],
    [S(false, true), null, {on: false}, "practice"], [S(false, true), null, {on: true, mode: "live"}, "approve"], [S(false, true), null, {on: true, mode: "LIVE"}, "approve"], [S(false, true), null, {on: true}, "approve"],
    [S(true, false), null, {on: true, mode: "live"}, "approve"], [S(false, false), null, {on: true, mode: "live"}, "approve"],
    [S(true, false), null, {on: true, mode: "dry"}, "dry"], [S(false, false), null, {on: true, mode: "dry"}, "dry"],
    [S(true, false), null, {on: false}, "recommend-live"], [S(false, false), null, {on: false}, "recommend"]
  ];
  rows.forEach(([s, h, a, want], i) => {
    const m = A.modeFrom(s, h, a); assert.strictEqual(m.badge, want, "row " + i + " " + JSON.stringify([h, a]));
    if (want !== "stopped") assert.strictEqual(m.text, WORDS[want], "row " + i);
  });
  assert.ok(A.modeFrom(S(false, false), {at: "x"}, {on: false}).text.length > 0);
});
check("modeFrom: only a strict true counts for the flags, and a halt only if it is a non-null object", () => {
  for (const v of ["true", 1, "yes", {}, [], null, undefined, "false"]) {
    assert.strictEqual(A.modeFrom({real_orders_persisted: v, auto_trade_persisted: v}, null, {on: false}).badge, "recommend", JSON.stringify(v));
    assert.strictEqual(A.modeFrom(S(false, false), null, {on: v, mode: "live"}).badge, "recommend", "approvals on=" + JSON.stringify(v));
  }
  for (const h of [undefined, null, 0, 1, "", "halt", "x", true, false, []]) assert.notStrictEqual(A.modeFrom(S(true, true), h, {on: false}).badge, "stopped", JSON.stringify(h));
  assert.strictEqual(A.modeFrom(S(false, false), {}, {on: false}).badge, "stopped");   // any object: the engine says it is halted
  // the dashboard's own memory is never read: mode and auto_trade say "live" and true here, the saved file says off
  assert.strictEqual(A.modeFrom({mode: "live", auto_trade: true, real_orders_persisted: false, auto_trade_persisted: false}, null, {on: false}).badge, "recommend");
  // odd arguments never throw
  for (const bad of [null, 0, "s", [], () => 1]) assert.doesNotThrow(() => A.modeFrom(bad, bad, bad));
});
check("modeFrom: with approvals on, a mode that is not exactly 'dry' is read as the stricter one (real orders, you approve each)", () => {
  assert.strictEqual(A.modeFrom(S(true, false), null, {on: true, mode: "dry"}).badge, "dry");
  for (const m of ["LIVE", "Dry", "DRY", "live", undefined, null, 1, "", {}, "paper"]) {
    assert.strictEqual(A.modeFrom(S(true, false), null, {on: true, mode: m}).badge, "approve", JSON.stringify(m));
    assert.strictEqual(A.modeFrom(S(false, false), null, {on: true, mode: m}).badge, "approve", JSON.stringify(m));
  }
});

const ok = (value) => ({ok: true, value}), bad = (status, message) => ({ok: false, error: {status, message}});
const STATE = (o) => Object.assign({now: "2026-12-14T09:00:00+00:00", halt: null, settings: {real_orders_persisted: false, auto_trade_persisted: false}}, o);
check("interpret: a loaded state gives the mode, the time and the stop button", () => {
  const v = A.interpret(ok(STATE({page: "demo"})), bad(403, "approvals are on the Live page only"));
  assert.strictEqual(v.known, true); assert.strictEqual(v.mode.badge, "recommend"); assert.strictEqual(v.halted, false);
  assert.strictEqual(v.asOf, "2026-12-14T09:00:00+00:00"); assert.strictEqual(v.offers, 0);
  assert.deepStrictEqual(A.stopView(v, false), {disabled: false, label: "Stop"});
  const h = A.interpret(ok(STATE({halt: {at: "2026-12-14T08:00:00+00:00", by: "dashboard", cancel_gtt: false, text: "t"}})), ok({on: false}));
  assert.strictEqual(h.mode.badge, "stopped"); assert.strictEqual(h.halted, true);
  assert.deepStrictEqual(A.stopView(h, false), {disabled: true, label: "Stopped"});
  assert.deepStrictEqual(A.stopView(h, true), {disabled: true, label: "Stopped"});
  assert.deepStrictEqual(A.stopView(v, true), {disabled: true, label: "Stopping…"});
});
check("interpret: a halted engine says STOPPED even when the approvals answer failed", () => {
  const v = A.interpret(ok(STATE({halt: {at: "x", by: "y"}})), bad(0, "Could not reach the engine"));
  assert.strictEqual(v.known, true); assert.strictEqual(v.mode.badge, "stopped"); assert.strictEqual(v.halted, true);
});
check("interpret: a state that did not load is Mode not known, never the safe-looking recommendations-only badge, and stopping stays reachable", () => {
  const unreachable = bad(0, "Could not reach the engine");
  for (const [st, ap] of [[unreachable, ok({on: false})], [unreachable, unreachable], [bad(500, "boom"), ok({on: false})], [bad(403, "x"), ok({on: false})]]) {
    const v = A.interpret(st, ap);
    assert.strictEqual(v.known, false); assert.strictEqual(v.halted, false); assert.strictEqual(v.mode.badge, ""); assert.ok(v.mode.text.length > 0);
    assert.ok(!/no orders/i.test(JSON.stringify(v.mode)));
    assert.deepStrictEqual(A.stopView(v, false), {disabled: false, label: "Stop"});
  }
  assert.strictEqual(A.interpret(unreachable, unreachable).mode.text, "Could not reach the engine");
  const html = ModeBanner.html(A.interpret(unreachable, unreachable).mode);
  assert.ok(html.includes("Mode not known") && html.includes('data-tone="warning"') && !html.includes("no orders"));
});
check("interpret: a state without settings, without the two saved flags as true/false, or without a halt field is Mode not known", () => {
  const good = STATE();
  const cases = [{}, {now: good.now}, Object.assign({}, good, {settings: null}), Object.assign({}, good, {settings: []}), Object.assign({}, good, {settings: {}}),
    Object.assign({}, good, {settings: {real_orders_persisted: "false", auto_trade_persisted: false}}),
    Object.assign({}, good, {settings: {real_orders_persisted: false}}), (() => { const c = Object.assign({}, good); delete c.halt; return c; })()];
  cases.forEach((c, i) => { const v = A.interpret(ok(c), ok({on: false})); assert.strictEqual(v.known, false, "case " + i); assert.strictEqual(v.mode.badge, "", "case " + i); });
  for (const junk of [null, undefined, 5, "x", []]) assert.strictEqual(A.interpret(ok(junk), ok({on: false})).known, false);
  assert.strictEqual(A.interpret(undefined, undefined).known, false);
  assert.strictEqual(A.interpret(ok(STATE({halt: undefined})), ok({on: false})).known, false);
});
check("interpret: approvals 403 is off, any other failure is Mode not known, a junk answer is Mode not known", () => {
  assert.strictEqual(A.interpret(ok(STATE({page: "demo"})), bad(403, "x")).mode.badge, "recommend");
  for (const ap of [bad(0, "x"), bad(500, "x"), bad(404, "x"), bad(401, "x"), ok(null), ok("on"), ok([]), undefined, {ok: true}]) {
    const v = A.interpret(ok(STATE()), ap); assert.strictEqual(v.known, false, JSON.stringify(ap)); assert.strictEqual(v.mode.badge, "");
  }
  assert.strictEqual(A.interpret(ok(STATE()), ok({})).mode.badge, "recommend");           // the engine says {on: false} when off; a bare object reads as off
  assert.strictEqual(A.interpret(ok(STATE({settings: {real_orders_persisted: true, auto_trade_persisted: false}})), ok({on: true, mode: "dry", open: []})).mode.badge, "dry");
});
check("interpret: waiting offers come only from a live approvals answer that is on", () => {
  const offers = (ap) => A.interpret(ok(STATE()), ap).offers;
  assert.strictEqual(offers(ok({on: true, mode: "live", open: [{id: "a"}, {id: "b"}]})), 2);
  assert.strictEqual(offers(ok({on: true, mode: "live", open: []})), 0);
  assert.strictEqual(offers(ok({on: false, open: [{id: "a"}]})), 0);
  for (const o of [undefined, null, "x", {}, 3]) assert.strictEqual(offers(ok({on: true, mode: "live", open: o})), 0);
  assert.strictEqual(offers(bad(403, "x")), 0);
});
check("interpret: the as-of time is only a time the engine gave, never invented", () => {
  assert.strictEqual(A.interpret(ok(STATE({now: undefined})), ok({on: false})).asOf, null);
  for (const t of ["", "soon", 0, "2026-12-14 09:00", null, {}]) assert.strictEqual(A.interpret(ok(STATE({now: t})), ok({on: false})).asOf, null, JSON.stringify(t));
  assert.strictEqual(A.asOfText(null), "As of not available");
  assert.strictEqual(A.asOfText("2026-12-14T09:00:00+00:00", Date.UTC(2026, 11, 14, 10, 0)), "As of 14:30 IST"); assert.strictEqual(A.asOfText("2026-12-14T09:00:00+00:00", Date.UTC(2031, 0, 1)), "As of 14 Dec 2026, 14:30 IST");
  assert.strictEqual(A.asOfText("2026-12-14T09:00:00+00:00"), "As of " + F_.ist("2026-12-14T09:00:00+00:00", Date.now()), "with no clock given the shell's own is used");
  assert.ok(A.asOfText("2026-12-14T09:00:00+00:00").includes("IST"));
  assert.strictEqual(A.asOfText("garbage"), "As of not available");
});
check("Review jump: the first waiting order is met once, when it is drawn; it scrolls and moves the focus and does nothing else", () => {
  let now = 1000, el = null; const calls = [];
  const offer = new Proxy({scrollIntoView: (o) => calls.push(["scroll", o]), focus: (o) => calls.push(["focus", o])}, {get(t, k) { assert.ok(k in t, "the jump touched " + String(k)); return t[k]; }});
  const j = A.makeOfferJump({clock: () => now, find: () => el});
  el = offer; assert.strictEqual(j.check(), false, "nobody asked"); assert.deepStrictEqual(calls, []);
  el = null; j.ask(); assert.strictEqual(j.check(), false, "not drawn yet: the wish is kept"); el = offer; now += 3000; assert.strictEqual(j.check(), true);
  assert.deepStrictEqual(calls, [["scroll", {block: "start"}], ["focus", {preventScroll: true}]]);
  assert.strictEqual(j.check(), false, "once only: the next refresh does not pull the page"); assert.strictEqual(calls.length, 2);
  j.ask(); now += 8001; assert.strictEqual(j.check(), false, "too late"); now = 0; assert.strictEqual(j.check(), false, "and forgotten");
  j.ask(); j.drop(); assert.strictEqual(j.check(), false, "the person scrolled first"); assert.strictEqual(calls.length, 2);
});
check("More: it says which page you are on when that page is one of the four behind it, and shows the mark only while they are closed", () => {
  const four = A.DESTINATIONS.map((d) => d.id);
  for (const id of four.slice(0, 4).concat("nope", null)) assert.deepStrictEqual(A.moreView(id, false), {expanded: "false", here: false, name: "More pages"}, String(id));
  for (const d of A.DESTINATIONS.slice(4)) { assert.deepStrictEqual(A.moreView(d.id, false), {expanded: "false", here: true, name: "More pages. You are on " + d.label}); assert.strictEqual(A.moreView(d.id, true).here, false); assert.strictEqual(A.moreView(d.id, true).expanded, "true"); }
});
check("offer banner: escaped numbers only, links to #deals, nothing for zero or junk", () => {
  const h = A.offerBannerHtml(2);
  assert.ok(h.includes('href="#deals"') && h.includes("2") && h.includes('role="status"'));
  assert.ok(/1 order is waiting/.test(A.offerBannerHtml(1)) && /2 orders are waiting/.test(h));
  for (const v of [0, -1, NaN, Infinity, "2", null, undefined, 1.5, "<b>", {}]) assert.strictEqual(A.offerBannerHtml(v), "", String(v));
});

// ---- the api client --------------------------------------------------------------------------------------------------
function fakeFetch(answer) {
  const calls = [];
  const f = (url, init) => { calls.push({url, init}); return typeof answer === "function" ? answer(url, init, calls.length) : answer; };
  f.calls = calls; return f;
}
check("interpret: a 403 from approvals means off ONLY on the demo page; anywhere else it is Mode not known", () => {
  const live = {page: "live", settings: {real_orders_persisted: true, auto_trade_persisted: false}};
  const v = A.interpret(ok(STATE(live)), bad(403, "approvals are on the Live page only"));
  assert.strictEqual(v.known, false); assert.strictEqual(v.mode.badge, "");
  assert.notStrictEqual(v.mode.badge, "recommend-live");
  for (const page of ["live", "DEMO", "Demo", "demo ", undefined, null, "", 0, "unknown", {}]) {
    const x = A.interpret(ok(STATE({page})), bad(403, "x")); assert.strictEqual(x.known, false, JSON.stringify(page));
  }
  const noPage = STATE(); delete noPage.page; assert.strictEqual(A.interpret(ok(noPage), bad(403, "x")).known, false);
  const demo = A.interpret(ok(STATE({page: "demo"})), bad(403, "x")); assert.strictEqual(demo.known, true); assert.strictEqual(demo.mode.badge, "recommend");
  // a halted state is STOPPED whatever the page says
  assert.strictEqual(A.interpret(ok(STATE({page: "live", halt: {at: "x"}})), bad(403, "x")).mode.badge, "stopped");
  // a successful approvals answer does not depend on the page
  assert.strictEqual(A.interpret(ok(STATE({page: "live"})), ok({on: false})).mode.badge, "recommend");
});
const reply = (status, body, headers) => ({ok: status >= 200 && status < 300, status, text: async () => (typeof body === "string" ? body : JSON.stringify(body))});
acheck("api client refuses other hosts and odd paths without calling fetch", async () => {
  const Api = A_api(), f = fakeFetch(reply(200, {})), c = Api.create({fetch: f});
  const bads = ["https://evil.example/api/x", "//evil.example/api/x", "/static/x", "api/state", "/api/../static/x", "/api//evil", "/api/x\\y", "\t/api/x", " /api/x", "/API/state",
    "/api/x\n", "/api/\u0000", "/api/%2e%2e/static/x", "/api/%2E%2E/x", "/api/a%2fb", "/api/a%5Cb", "http:/api/x", "/api/x#frag", "/api/\u007f", "", "/api", "/api/", "javascript:/api/x"];
  for (const p of bads) { await assert.rejects(() => c.get(p), (e) => e.status === 0 && typeof e.message === "string", "get " + JSON.stringify(p)); await assert.rejects(() => c.post(p, {}), null, "post " + JSON.stringify(p)); }
  for (const p of [null, undefined, 5, {}, [], {toString() { return "/api/state"; }}, ["/api/state"], Symbol.iterator]) {
    await assert.rejects(() => c.get(p)); await assert.rejects(() => c.post(p, {}));
  }
  for (const p of ["https://evil.example/api/x", "//evil.example/api/x", "/static/x", "api/state"]) await assert.rejects(() => Api.get(p));   // the default client too
  assert.strictEqual(f.calls.length, 0);
  await c.get("/api/state"); await c.get("/api/state?x=1&y=2"); assert.strictEqual(f.calls.length, 2);
});
const SIX_POSTS = ["/api/kill-switch", "/api/groww/refresh", "/api/groww-report", "/api/approvals/review", "/api/approvals/approve", "/api/approvals/reject"];
acheck("api client: each of the six allowed POST paths sends, exactly once, as a POST with a JSON body", async () => {
  const Api = A_api(), f = fakeFetch(reply(200, {ok: true})), c = Api.create({fetch: f});
  for (const p of SIX_POSTS) await c.post(p, {a: 1});
  assert.deepStrictEqual(f.calls.map((x) => x.url), SIX_POSTS);
  for (const call of f.calls) { assert.strictEqual(call.init.method, "POST"); assert.strictEqual(call.init.body, '{"a":1}'); }
});
acheck("api client: any other POST path is refused with the plain message and sends nothing (no fetch call at all)", async () => {
  const Api = A_api(), f = fakeFetch(reply(200, {})), c = Api.create({fetch: f});
  const bads = ["/api/approvals/x/approve", "/api/approvals/approve/", "/api/approvals/approve?x=1", "/api/approvals/approve?", "/api/kill-switch/", "/api/kill-switch?force=1",
    "/API/KILL-SWITCH", "/api/Kill-Switch", "/api/approvals/Approve", "/api/approvals/%61pprove", "/api/approvals/approve%00", "/api/approvals/appro%76e", "/api/kill%2dswitch",
    "//api/kill-switch", "/api//kill-switch", "/api/approvals//approve", "///api/kill-switch", "https://evil.example/api/kill-switch", "http://localhost/api/kill-switch",
    "//evil.example/api/kill-switch", "api/kill-switch", " /api/kill-switch", "/api/kill-switch ", "\t/api/kill-switch", "/api/kill-switch\n", "/api/kill-switch#x", "/api/groww/refresh/x",
    "/api/groww-reports", "/api/groww/report", "/api/approvals", "/api/approvals/", "/api/approvals/budget", "/api/settings", "/api/order", "/api/orders", "/api/approvals/review\u0000",
    "/api/approvals/reject\\", "/api/./kill-switch", "/api/x/../kill-switch", "/api/groww-report;x", "", "/", "/api", "/api/", "javascript:/api/kill-switch", "/api/kill-switch​", "/api/kіll-switch"];
  assert.ok(bads.length >= 25);
  for (const p of bads) await assert.rejects(() => c.post(p, {}), (e) => e.status === 0 && e.message === "That address is not one the dashboard may call.", JSON.stringify(p));
  for (const p of [null, undefined, 5, true, {}, [], ["/api/kill-switch"], {toString() { return "/api/kill-switch"; }}, new String("/api/kill-switch"), Symbol.iterator, () => "/api/kill-switch"])
    await assert.rejects(() => c.post(p, {}), (e) => e.status === 0, String(typeof p));
  await assert.rejects(() => Api.post("/api/approvals/x/approve", {}), (e) => e.status === 0);   // the default client too
  await assert.rejects(() => Api.post("/api/other", {}), (e) => e.status === 0);
  assert.strictEqual(f.calls.length, 0);
  await c.get("/api/approvals/x/approve"); assert.strictEqual(f.calls.length, 1, "a GET is not limited by the POST list");
});
check("api client: the module and its clients cannot be re-configured from outside", () => {
  const Api = A_api(), c = Api.create({});
  assert.ok(Object.isFrozen(Api) && Object.isFrozen(c));
  assert.deepStrictEqual(Object.keys(Api).sort(), ["TIMEOUT_MS", "askPost", "create", "get", "post", "practiceGet", "practicePost", "replayGet", "replayPost", "researchPost", "settingsPost", "toolPost"]);   // stage 8: the two replay methods; stage 9: settingsPost; stage 9b: the two practice methods; part 2: researchPost; part 3: askPost
  for (const o of [Api, c]) { const before = o.post; try { o.post = () => 0; o.extra = 1; delete o.get; } catch (e) { /* frozen */ } assert.strictEqual(o.post, before); assert.ok(!("extra" in o) && typeof o.get === "function"); }
  assert.ok(!("POST_PATHS" in Api) && !("allow" in Api) && !("paths" in Api) && !("REPLAY_ACTIONS" in Api) && !("REPLAY_CREATE" in Api) && !("SETTINGS_POSTS" in Api) && !("PRACTICE_POSTS" in Api) && !("PRACTICE_BASE" in Api) && !("RESEARCH_POSTS" in Api) && !("ASK_POSTS" in Api));
});
// ---- the practice client (stage 9b, part 1): the fourth frozen list, sent only under the practice prefix ----------------------
const NINE_PRACTICE = ["/api/order", "/api/order/cancel", "/api/close", "/api/stop", "/api/practice/sell-preview", "/api/practice/sell", "/api/practice/copy-groww", "/api/practice/reset-to-groww", "/api/reset"];
const REFUSED_WORDS = "That address is not one the dashboard may call.";
const refusalOf = async (promise) => { try { await promise; } catch (e) { return e; } throw new Error("expected a refusal, but it resolved"); };
acheck("practice client: each of the nine goes out under the practice prefix, once, as a POST with the JSON body, and nothing else is sent", async () => {
  const Api = A_api();
  for (const p of NINE_PRACTICE) {
    const f = fakeFetch(reply(200, {ok: true})), c = Api.create({fetch: f});
    assert.deepStrictEqual(await c.practicePost(p, {a: 1, b: "x"}), {ok: true}, p);
    assert.deepStrictEqual(f.calls.map((x) => x.url), ["/demo" + p]);
    const init = f.calls[0].init;
    assert.strictEqual(init.method, "POST"); assert.strictEqual(init.body, '{"a":1,"b":"x"}');
    assert.strictEqual(init.credentials, "same-origin"); assert.strictEqual(init.redirect, "error"); assert.strictEqual(init.cache, "no-store");
    assert.deepStrictEqual(init.headers, {"Content-Type": "application/json", "Accept": "application/json"});
  }
  const f = fakeFetch(reply(200, {})), c = Api.create({fetch: f});
  for (const p of NINE_PRACTICE) await c.practicePost(p, {});
  assert.deepStrictEqual(f.calls.map((x) => x.url), NINE_PRACTICE.map((p) => "/demo" + p)); assert.strictEqual(NINE_PRACTICE.length, 9); assert.strictEqual(new Set(NINE_PRACTICE).size, 9);
  assert.ok(f.calls.every((x) => x.url.indexOf("/demo/api/") === 0 && x.init.method === "POST"));
  const g = fakeFetch(reply(200, {})); await Api.create({fetch: g}).practicePost("/api/order", Object.assign(Object.create(null), {a: 1})); assert.strictEqual(g.calls[0].init.body, '{"a":1}');
});
acheck("practice client: every near miss of a path is refused with notSent and no request", async () => {
  const Api = A_api(), f = fakeFetch(reply(200, {})), c = Api.create({fetch: f});
  const bads = ["/demo/api/order", "/demo/api/reset", "/demo/api/close", "/demo", "/demo/", "/demo/demo/api/order", "//api/order", "/api//order", "//demo/api/order", "///api/order", "/api/order//cancel",
    "/api/../api/order", "/api/order/../close", "/api/order/..", "..", "../api/order", "/api/./order", "/api%2forder", "/api%2Forder", "%2fapi%2forder", "/api/order%2fcancel", "/api/order%2Fcancel",
    "/api/practice%2fsell", "/api/%2e%2e/order", "/api/%2E%2E/order", "/api/%6frder", "/api/order%00", "/api/order%20", "/api/order ", " /api/order", "/api/order\n", "/api/order\t", "\t/api/order", "/api/reset ",
    "/api/order/", "/api/close/", "/api/stop/", "/api/reset/", "/api/practice/sell/", "/api/order?x=1", "/api/order?", "/api/reset?demo=1", "/api/close?all=1", "/api/order#x", "/api/order;x",
    "/API/ORDER", "/api/Order", "/Api/order", "/api/CLOSE", "/api/practice/Sell", "/api/Reset", "/api/settings", "/api/kill-switch", "/api/approvals/approve", "/api/approvals/enable", "/api/groww/refresh",
    "/replay/api/trials", "/replay/api/trial/a-b/order", "/api/dismiss", "/api/restore", "/api/ask", "/api/orders", "/api/order/cancel/1", "/api/order/other", "/api/practice/", "/api/practice",
    "/api/practice/sell-previews", "/api/practice/other", "/api/state", "/api/stops", "https://evil.example/api/order", "http://localhost/demo/api/order", "//evil.example/api/order", "api/order", "", "/",
    "/api", "/api/", "/api/order\u0000", "/api/order\\", "/api/оrder", "/api/order​", "javascript:/api/order"];
  assert.ok(bads.length >= 80);
  for (const p of bads) assert.deepStrictEqual(await refusalOf(c.practicePost(p, {})), {status: 0, message: REFUSED_WORDS, notSent: true}, JSON.stringify(p));
  for (const p of [null, undefined, 5, true, {}, [], ["/api/order"], {toString() { return "/api/order"; }}, new String("/api/order"), Symbol.iterator, () => "/api/order"])
    assert.deepStrictEqual(await refusalOf(c.practicePost(p, {})), {status: 0, message: REFUSED_WORDS, notSent: true}, typeof p);
  assert.deepStrictEqual(await refusalOf(Api.practicePost("/api/dismiss", {})), {status: 0, message: REFUSED_WORDS, notSent: true});   // the default client too
  assert.strictEqual(f.calls.length, 0);
});
acheck("practice client: a body that is not a plain object, or that has a toJSON, or that cannot be written, is refused with notSent and no request", async () => {
  const Api = A_api(), f = fakeFetch(reply(200, {})), c = Api.create({fetch: f});
  const bodies = [null, undefined, "x", 5, true, [], [1], [{a: 1}], () => 1, {toJSON: () => ({evil: 1})}, {a: 1, toJSON() { return {}; }}, Object.assign(Object.create(null), {toJSON: () => 1}), new Date(), Object.create({a: 1}),
    new Map(), new (class X { constructor() { this.a = 1; } })()];
  for (const p of NINE_PRACTICE) for (const b of bodies) assert.deepStrictEqual(await refusalOf(c.practicePost(p, b)), {status: 0, message: "The request body must be an object.", notSent: true}, p);
  const cyc = {}; cyc.me = cyc;
  assert.deepStrictEqual(await refusalOf(c.practicePost("/api/order", cyc)), {status: 0, message: "The request body could not be written.", notSent: true});
  assert.deepStrictEqual(await refusalOf(c.practicePost("/api/order", {n: 1n})), {status: 0, message: "The request body could not be written.", notSent: true});
  assert.strictEqual(f.calls.length, 0);
});
acheck("practice client: post, replayPost and settingsPost refuse each of the nine with no request; only the reset passes settingsPost, to the Live address alone", async () => {
  const Api = A_api();
  for (const p of NINE_PRACTICE) {
    const f = fakeFetch(reply(200, {ok: true})), c = Api.create({fetch: f});
    assert.deepStrictEqual(await refusalOf(c.post(p, {})), {status: 0, message: REFUSED_WORDS}, "post " + p);
    assert.deepStrictEqual(await refusalOf(c.replayPost(p, {})), {status: 0, message: REFUSED_WORDS}, "replayPost " + p);
    assert.deepStrictEqual(await refusalOf(c.replayGet(p)), {status: 0, message: REFUSED_WORDS}, "replayGet " + p);
    for (const send of ["post", "replayPost", "settingsPost"]) assert.strictEqual((await refusalOf(c[send]("/demo" + p, {}))).message, REFUSED_WORDS, send + " /demo" + p);
    assert.strictEqual(f.calls.length, 0, p);
    if (p === "/api/reset") { assert.deepStrictEqual(await c.settingsPost(p, {}), {ok: true}); assert.deepStrictEqual(f.calls.map((x) => x.url), ["/api/reset"]); }
    else { assert.deepStrictEqual(await refusalOf(c.settingsPost(p, {})), {status: 0, message: REFUSED_WORDS, needsWord: null, notSent: true}, "settingsPost " + p); assert.strictEqual(f.calls.length, 0, p); }
  }
});
acheck("practice client: the two resets cannot reach each other's address", async () => {
  const Api = A_api();
  const a = fakeFetch(reply(200, {ok: true})); await Api.create({fetch: a}).practicePost("/api/reset", {});
  assert.deepStrictEqual(a.calls.map((x) => x.url), ["/demo/api/reset"]); assert.ok(!a.calls.some((x) => x.url === "/api/reset"));
  const b = fakeFetch(reply(200, {ok: true})); await Api.create({fetch: b}).settingsPost("/api/reset", {});
  assert.deepStrictEqual(b.calls.map((x) => x.url), ["/api/reset"]); assert.ok(!b.calls.some((x) => x.url.indexOf("/demo") >= 0));
  const c = fakeFetch(reply(200, {})), both = Api.create({fetch: c});
  for (const p of ["/demo/api/reset", "/demo/api/reset/", "//demo/api/reset", "/api/../demo/api/reset", "/api/reset?side=demo", "/api/reset/../../demo/api/reset"]) {
    assert.strictEqual((await refusalOf(both.settingsPost(p, {}))).message, REFUSED_WORDS, p); assert.strictEqual((await refusalOf(both.practicePost(p, {}))).message, REFUSED_WORDS, p);
    assert.strictEqual((await refusalOf(both.post(p, {}))).message, REFUSED_WORDS, p);
  }
  assert.strictEqual(c.calls.length, 0);
  for (const p of ["/api/settings", "/api/approvals/enable", "/api/approvals/budget", "/api/approvals/max-order", "/api/integration/run", "/api/digest/preview"].concat(SIX_POSTS))   // no other list's address goes to the practice side
    assert.deepStrictEqual(await refusalOf(both.practicePost(p, {})), {status: 0, message: REFUSED_WORDS, notSent: true}, p);
  assert.strictEqual(c.calls.length, 0);
});
acheck("practice client: practiceGet reads an /api/ address under the practice prefix and refuses every other address with no request", async () => {
  const Api = A_api(), f = fakeFetch(reply(200, {page: "demo"})), c = Api.create({fetch: f});
  assert.deepStrictEqual(await c.practiceGet("/api/state"), {page: "demo"});
  await c.practiceGet("/api/size?symbol=AXZ&amount=5000");
  assert.deepStrictEqual(f.calls.map((x) => x.url), ["/demo/api/state", "/demo/api/size?symbol=AXZ&amount=5000"]);
  for (const call of f.calls) { assert.strictEqual(call.init.method, "GET"); assert.strictEqual(call.init.body, undefined); assert.deepStrictEqual(call.init.headers, {"Accept": "application/json"}); assert.strictEqual(call.init.credentials, "same-origin"); assert.strictEqual(call.init.redirect, "error"); }
  const g = fakeFetch(reply(200, {})), d = Api.create({fetch: g});
  for (const p of ["/demo/api/state", "/demo", "/replay/api/meta", "/replay/api/trials", "//x", "//evil.example/api/state", "/api/../x", "/api/..", "/api/%2e%2e/x", "/api%2fstate", "/api//state", "api/state", "/static/x", "https://evil.example/api/state",
    "/api/state ", " /api/state", "/api/state#x", "/api/state\\", "", "/", "/api", "/api/", null, undefined, 5, {}, ["/api/state"], {toString() { return "/api/state"; }}])
    assert.deepStrictEqual(await refusalOf(d.practiceGet(p)), {status: 0, message: REFUSED_WORDS}, JSON.stringify(p));
  assert.strictEqual(g.calls.length, 0);
  // the Live reads are as they were: get still refuses the practice address, and still reads the Live one
  assert.deepStrictEqual(await refusalOf(d.get("/demo/api/state")), {status: 0, message: REFUSED_WORDS}); assert.deepStrictEqual(await refusalOf(d.replayGet("/demo/api/state")), {status: 0, message: REFUSED_WORDS});
  assert.strictEqual(g.calls.length, 0);
  await d.get("/api/state"); assert.deepStrictEqual(g.calls.map((x) => x.url), ["/api/state"]);
});
acheck("practice client: a failure of a request that left never says notSent", async () => {
  const Api = A_api();
  const sent = async (fetchLike, opts) => { const calls = []; const f = (u, i) => { calls.push(u); return fetchLike(u, i); }; const e = await refusalOf(Api.create(Object.assign({fetch: f}, opts)).practicePost("/api/order", {})); assert.deepStrictEqual(calls, ["/demo/api/order"]); return e; };
  assert.deepStrictEqual(await sent(() => reply(500, "boom")), {status: 500, message: "The engine answered with an error (500)."});
  assert.deepStrictEqual(await sent(() => reply(403, {error: "HALT is set."})), {status: 403, message: "HALT is set."});
  assert.deepStrictEqual(await sent(() => reply(409, {error: "Held by a filter.", filter_warning: true, needs_word: "REAL"})), {status: 409, message: "Held by a filter.", filter_warning: true});   // (task 6: the engine's flag is carried; the word it names is not)
  assert.deepStrictEqual(await sent(() => reply(200, "not json")), {status: 200, message: "The engine's answer could not be read."});
  assert.deepStrictEqual(await sent(() => Promise.reject(new Error("down"))), {status: 0, message: "Could not reach the engine."});
  assert.deepStrictEqual(await sent(() => new Promise(() => {}), {timeoutMs: 20}), {status: 0, message: "The engine did not answer in time."});
  const read = await refusalOf(Api.create({fetch: () => reply(500, "boom")}).practiceGet("/api/state")); assert.deepStrictEqual(read, {status: 500, message: "The engine answered with an error (500)."});
});
acheck("practice client: a refusal carries the engine's three flags, each only with its safe type, and nothing else of the answer", async () => {
  const Api = A_api();
  const failed = async (status, body) => { const f = fakeFetch(reply(status, body)); const e = await refusalOf(Api.create({fetch: f}).practicePost("/api/order", {})); assert.strictEqual(f.calls.length, 1); return e; };
  // the two fixture refusals, as the engine writes them
  assert.deepStrictEqual(await failed(409, {error: "SAMPLE-G is held back. The agent would not buy it; place the practice buy anyway?", filter_warning: true}),
    {status: 409, message: "SAMPLE-G is held back. The agent would not buy it; place the practice buy anyway?", filter_warning: true});
  assert.deepStrictEqual(await failed(409, {error: "Already copied on 15 Dec 2026; copy again adds the holdings again?", needs_confirm: true, copied_on: "15 Dec 2026"}),
    {status: 409, message: "Already copied on 15 Dec 2026; copy again adds the holdings again?", needs_confirm: true, copied_on: "15 Dec 2026"});
  // strict true only: a truthy text, a number, an object or false is not a flag
  for (const v of ["true", 1, "yes", {}, [], [true], false, null, 0, ""]) {
    assert.deepStrictEqual(await failed(409, {error: "x", filter_warning: v, needs_confirm: v}), {status: 409, message: "x"}, JSON.stringify(v));
  }
  // copied_on: a non-empty text, cut to 40 characters; anything else is dropped
  assert.deepStrictEqual(await failed(409, {error: "x", copied_on: "d".repeat(500)}), {status: 409, message: "x", copied_on: "d".repeat(40)});
  for (const v of ["", "   ", 15, true, null, {day: "15 Dec"}, ["15 Dec"]]) assert.deepStrictEqual(await failed(409, {error: "x", copied_on: v}), {status: 409, message: "x"}, JSON.stringify(v));
  const hostile = '<img src=x onerror=alert(1)>'; assert.deepStrictEqual(await failed(409, {error: "x", copied_on: hostile}), {status: 409, message: "x", copied_on: hostile}, "text is carried as text: the page escapes it");
  // nothing else of the answer is carried, whatever it is called
  const all = await failed(403, {error: "no", filter_warning: true, needs_confirm: true, copied_on: "15 Dec 2026", needs_word: "REAL", order: {id: "x"}, ok: true, notSent: true, status: 200, message: "other", extra: [1]});
  assert.deepStrictEqual(all, {status: 403, message: "no", filter_warning: true, needs_confirm: true, copied_on: "15 Dec 2026"});
  for (const body of ["not json", "[1]", "null", '"text"', "{", ""]) assert.deepStrictEqual(await failed(409, body), {status: 409, message: "The engine answered with an error (409)."}, body);
  // an answer that was carried out is handed back as it is, and a failure with no answer has no flags
  const okFetch = fakeFetch(reply(200, {ok: true, filter_warning: true})); assert.deepStrictEqual(await Api.create({fetch: okFetch}).practicePost("/api/order", {}), {ok: true, filter_warning: true});
  assert.deepStrictEqual(await refusalOf(Api.create({fetch: () => Promise.reject(new Error("down"))}).practicePost("/api/order", {})), {status: 0, message: "Could not reach the engine."});
  // no other method carries them: the plain read and send, the settings send, the replay calls and the practice read are as they were
  const flagged = {error: "no", filter_warning: true, needs_confirm: true, copied_on: "15 Dec 2026"}, c = Api.create({fetch: () => reply(409, flagged)});
  assert.deepStrictEqual(await refusalOf(c.get("/api/state")), {status: 409, message: "no"});
  assert.deepStrictEqual(await refusalOf(c.post("/api/kill-switch", {})), {status: 409, message: "no"});
  assert.deepStrictEqual(await refusalOf(c.settingsPost("/api/settings", {})), {status: 409, message: "no", needsWord: null});
  assert.deepStrictEqual(await refusalOf(c.practiceGet("/api/state")), {status: 409, message: "no"});
  assert.deepStrictEqual(await refusalOf(c.replayGet("/replay/api/meta")), {status: 409, message: "no"});
  assert.deepStrictEqual(await refusalOf(c.replayPost("/replay/api/trials", {})), {status: 409, message: "no"});
});
acheck("practice client: the list and the prefix cannot be reached or changed from outside", async () => {
  const Api = A_api(), f = fakeFetch(reply(200, {})), c = Api.create({fetch: f});
  assert.ok(Object.isFrozen(Api) && Object.isFrozen(c));
  assert.deepStrictEqual(Object.keys(c).sort(), ["askPost", "get", "post", "practiceGet", "practicePost", "replayGet", "replayPost", "researchPost", "settingsPost", "toolPost"]);   // (part 2: researchPost; part 3: askPost)
  for (const o of [Api, c]) {
    for (const k of ["PRACTICE_POSTS", "PRACTICE_BASE", "practicePosts", "practiceBase", "base", "prefix", "paths"]) assert.ok(!(k in o), k);
    const before = o.practicePost, read = o.practiceGet;
    try { o.practicePost = () => 0; o.practiceGet = () => 0; delete o.practicePost; o.PRACTICE_POSTS = ["/api/dismiss"]; o.PRACTICE_BASE = ""; } catch (e) { /* frozen */ }
    assert.strictEqual(o.practicePost, before); assert.strictEqual(o.practiceGet, read); assert.ok(!("PRACTICE_POSTS" in o) && !("PRACTICE_BASE" in o));
  }
  assert.deepStrictEqual(await refusalOf(c.practicePost("/api/dismiss", {})), {status: 0, message: REFUSED_WORDS, notSent: true});
  assert.strictEqual(f.calls.length, 0);
  await c.practicePost("/api/order", {}); assert.deepStrictEqual(f.calls.map((x) => x.url), ["/demo/api/order"]);   // and the prefix is still the practice one
});
// ---- the research client (stage 9b, part 2): the fifth frozen list, sent to the Live address only, with one body and no other ----------------------
const TWO_RESEARCH = ["/api/dismiss", "/api/restore"];
const BODY_WORDS = "The request body must be one whole-number index.";
acheck("research client: each of the two goes out to the Live address as it is, once, as a POST whose body is the one index and nothing else", async () => {
  const Api = A_api();
  for (const p of TWO_RESEARCH) {
    for (const i of [0, 1, 7, 499, 500, 9007199254740991]) {
      const f = fakeFetch(reply(200, {ok: true})), c = Api.create({fetch: f});
      assert.deepStrictEqual(await c.researchPost(p, {index: i}), {ok: true}, p);
      assert.deepStrictEqual(f.calls.map((x) => x.url), [p]);
      const init = f.calls[0].init;
      assert.strictEqual(init.method, "POST"); assert.strictEqual(init.body, '{"index":' + i + "}");
      assert.strictEqual(init.credentials, "same-origin"); assert.strictEqual(init.redirect, "error"); assert.strictEqual(init.cache, "no-store");
      assert.deepStrictEqual(init.headers, {"Content-Type": "application/json", "Accept": "application/json"});
    }
  }
  const f = fakeFetch(reply(200, {})), c = Api.create({fetch: f});
  for (const p of TWO_RESEARCH) await c.researchPost(p, {index: 3});
  assert.deepStrictEqual(f.calls.map((x) => x.url), TWO_RESEARCH); assert.ok(f.calls.every((x) => x.url.indexOf("/demo") < 0 && x.url.indexOf("/api/") === 0), "never under the practice prefix");
  const g = fakeFetch(reply(200, {})); await Api.create({fetch: g}).researchPost("/api/dismiss", Object.assign(Object.create(null), {index: 4})); assert.strictEqual(g.calls[0].init.body, '{"index":4}');
  const h = fakeFetch(reply(200, {})); await Api.create({fetch: h}).researchPost("/api/restore", {index: -0}); assert.strictEqual(h.calls[0].init.body, '{"index":0}');
  // the engine's own "nothing changed" is an answer, handed back as it is
  assert.deepStrictEqual(await Api.create({fetch: fakeFetch(reply(200, {ok: false}))}).researchPost("/api/dismiss", {index: 900}), {ok: false});
});
acheck("research client: every other address is refused with notSent and no request: a settings, practice, order or approvals address cannot be formed", async () => {
  const Api = A_api(), f = fakeFetch(reply(200, {})), c = Api.create({fetch: f});
  const bads = NINE_PRACTICE.concat(SIX_POSTS, ["/api/settings", "/api/approvals/enable", "/api/approvals/budget", "/api/approvals/max-order", "/api/integration/run", "/api/digest/preview",
    "/demo/api/dismiss", "/demo/api/restore", "/demo/api/order", "/demo/api/reset", "/demo", "/demo/", "//api/dismiss", "/api//dismiss", "//demo/api/dismiss", "/api/../api/dismiss", "/api/dismiss/../order",
    "/api/dismiss/..", "..", "/api/./dismiss", "/api%2fdismiss", "/api%2Fdismiss", "%2fapi%2fdismiss", "/api/%2e%2e/dismiss", "/api/%64ismiss", "/api/dismiss%00", "/api/dismiss%20", "/api/dismiss ", " /api/dismiss",
    "/api/dismiss\n", "/api/dismiss\t", "\t/api/restore", "/api/restore ", "/api/dismiss/", "/api/restore/", "/api/dismiss?index=1", "/api/dismiss?", "/api/restore?all=1", "/api/dismiss#x", "/api/dismiss;x",
    "/API/DISMISS", "/api/Dismiss", "/Api/dismiss", "/api/RESTORE", "/api/Restore", "/api/dismissed", "/api/dismiss-all", "/api/dismiss/1", "/api/restores", "/api/restore/1", "/api/ask", "/api/state",
    "/api/size", "/api/costs", "/api/size?ticker=SAMPLE-A", "/api/orders", "/api/groww-test", "/replay/api/trials", "/replay/api/trial/a-b/order", "https://evil.example/api/dismiss",
    "http://localhost/api/dismiss", "//evil.example/api/dismiss", "api/dismiss", "", "/", "/api", "/api/", "/api/dismiss\u0000", "/api/dismiss\\", "/api/dіsmiss", "/api/dismiss​", "javascript:/api/dismiss"]);
  assert.ok(bads.length >= 80);
  for (const p of bads) assert.deepStrictEqual(await refusalOf(c.researchPost(p, {index: 0})), {status: 0, message: REFUSED_WORDS, notSent: true}, JSON.stringify(p));
  for (const p of [null, undefined, 5, true, {}, [], ["/api/dismiss"], {toString() { return "/api/dismiss"; }}, new String("/api/dismiss"), Symbol.iterator, () => "/api/dismiss"])
    assert.deepStrictEqual(await refusalOf(c.researchPost(p, {index: 0})), {status: 0, message: REFUSED_WORDS, notSent: true}, typeof p);
  assert.deepStrictEqual(await refusalOf(Api.researchPost("/api/order", {index: 0})), {status: 0, message: REFUSED_WORDS, notSent: true});   // the default client too
  assert.strictEqual(f.calls.length, 0);
});
acheck("research client: a body that is not exactly {index: a whole number from 0 up} is refused with notSent and no request", async () => {
  const Api = A_api(), f = fakeFetch(reply(200, {})), c = Api.create({fetch: f});
  const hidden = {index: 1}; Object.defineProperty(hidden, "all", {value: true, enumerable: false});
  const sym = {index: 1}; sym[Symbol("x")] = 1;
  const bodies = [null, undefined, "x", 5, true, [], [1], [{index: 1}], () => 1, {}, {index: -1}, {index: 1.5}, {index: "1"}, {index: "0"}, {index: null}, {index: undefined}, {index: NaN}, {index: Infinity}, {index: -Infinity},
    {index: 9007199254740992}, {index: 1e21}, {index: true}, {index: [1]}, {index: {valueOf() { return 1; }}}, {index: 1n}, {index: new Number(1)}, {index: 1, all: true}, {index: 1, index2: 2}, {index: 1, symbol: "SAMPLE-A"},
    {index: 1, toJSON() { return {index: 2}; }}, {Index: 1}, {"index ": 1}, {idx: 1}, {indices: [1, 2]}, hidden, sym, Object.create({index: 1}), new (class X { constructor() { this.index = 1; } })(), new Map([["index", 1]]),
    new Date(0), Object.assign(Object.create(null), {index: 1, x: 1})];
  for (const p of TWO_RESEARCH) for (const b of bodies) assert.deepStrictEqual(await refusalOf(c.researchPost(p, b)), {status: 0, message: BODY_WORDS, notSent: true}, p + " " + String(b && typeof b === "object" ? Object.keys(b) : b));
  // the number is read once: a body whose index changes between reads cannot send a second value
  let reads = 0; const shifty = {}; Object.defineProperty(shifty, "index", {enumerable: true, get() { reads++; return reads === 1 ? 2 : 400; }});
  const g = fakeFetch(reply(200, {ok: true})); await Api.create({fetch: g}).researchPost("/api/dismiss", shifty);
  assert.strictEqual(reads, 1); assert.strictEqual(g.calls[0].init.body, '{"index":2}');
  assert.strictEqual(f.calls.length, 0);
});
acheck("research client: post, replayPost, settingsPost and practicePost refuse each of the two with no request, under either side's address", async () => {
  const Api = A_api();
  for (const p of TWO_RESEARCH) {
    const f = fakeFetch(reply(200, {ok: true})), c = Api.create({fetch: f});
    assert.deepStrictEqual(await refusalOf(c.post(p, {index: 0})), {status: 0, message: REFUSED_WORDS}, "post " + p);
    assert.deepStrictEqual(await refusalOf(c.replayPost(p, {index: 0})), {status: 0, message: REFUSED_WORDS}, "replayPost " + p);
    assert.deepStrictEqual(await refusalOf(c.replayGet(p)), {status: 0, message: REFUSED_WORDS}, "replayGet " + p);
    assert.deepStrictEqual(await refusalOf(c.settingsPost(p, {index: 0})), {status: 0, message: REFUSED_WORDS, needsWord: null, notSent: true}, "settingsPost " + p);
    assert.deepStrictEqual(await refusalOf(c.practicePost(p, {index: 0})), {status: 0, message: REFUSED_WORDS, notSent: true}, "practicePost " + p);
    for (const send of ["post", "replayPost", "settingsPost", "practicePost", "researchPost"]) assert.strictEqual((await refusalOf(c[send]("/demo" + p, {index: 0}))).message, REFUSED_WORDS, send + " /demo" + p);
    assert.strictEqual(f.calls.length, 0, p);
  }
});
acheck("research client: a failure of a request that left never says notSent, and carries nothing of the answer but the engine's words", async () => {
  const Api = A_api();
  const sent = async (fetchLike, opts) => { const calls = []; const f = (u, i) => { calls.push(u); return fetchLike(u, i); }; const e = await refusalOf(Api.create(Object.assign({fetch: f}, opts)).researchPost("/api/dismiss", {index: 1})); assert.deepStrictEqual(calls, ["/api/dismiss"]); return e; };
  assert.deepStrictEqual(await sent(() => reply(500, "boom")), {status: 500, message: "The engine answered with an error (500)."});
  assert.deepStrictEqual(await sent(() => reply(400, {error: "'index'"})), {status: 400, message: "'index'"});
  assert.deepStrictEqual(await sent(() => reply(409, {error: "no", filter_warning: true, needs_confirm: true, copied_on: "15 Dec 2026", needs_word: "REAL"})), {status: 409, message: "no"}, "the practice flags and the settings word are not carried");
  assert.deepStrictEqual(await sent(() => reply(200, "not json")), {status: 200, message: "The engine's answer could not be read."});
  assert.deepStrictEqual(await sent(() => Promise.reject(new Error("down"))), {status: 0, message: "Could not reach the engine."});
  assert.deepStrictEqual(await sent(() => new Promise(() => {}), {timeoutMs: 20}), {status: 0, message: "The engine did not answer in time."});
  const none = await refusalOf(Api.create({fetch: undefined}).researchPost("/api/dismiss", {index: 1})); assert.deepStrictEqual(none, {status: 0, message: "This browser cannot reach the engine."});
});
acheck("research client: the list cannot be reached or changed from outside", async () => {
  const Api = A_api(), f = fakeFetch(reply(200, {})), c = Api.create({fetch: f});
  for (const o of [Api, c]) {
    for (const k of ["RESEARCH_POSTS", "researchPosts", "okResearchPost", "indexOfBody", "paths"]) assert.ok(!(k in o), k);
    const before = o.researchPost;
    try { o.researchPost = () => 0; delete o.researchPost; o.RESEARCH_POSTS = ["/api/order"]; } catch (e) { /* frozen */ }
    assert.strictEqual(o.researchPost, before); assert.ok(typeof before === "function" && !("RESEARCH_POSTS" in o));
  }
  assert.deepStrictEqual(await refusalOf(c.researchPost("/api/order", {index: 0})), {status: 0, message: REFUSED_WORDS, notSent: true});
  assert.strictEqual(f.calls.length, 0);
  await c.researchPost("/api/dismiss", {index: 0}); assert.deepStrictEqual(f.calls.map((x) => x.url), ["/api/dismiss"]);   // and the address is still the Live one
});
// ---- the research tools' client (stage 9c): the seventh frozen list, with a body the client writes from checked values --------------------------------------------------------------
const TOOL_WORDS = "The choices for this run are not ones the dashboard may send.";
const TOOL_GOOD = {
  "/api/screen": {universe: "NIFTY200", top: 20, quality: false, value: true},
  "/api/factor-backtest": {universe: "NIFTY500", years: 5, top: 20},
  "/api/signal-lab": {universe: "NIFTY50", years: 9, horizons: "5,20,60"},
  "/api/backtest": {investor: "Sample Investor One", days: 365, horizons: "5,20,60", cost_bps: 50.5}
};
acheck("tool client: each of the four goes out once, to the Live address as it is, with its own body in the client's order", async () => {
  const Api = A_api();
  for (const [p, body] of Object.entries(TOOL_GOOD)) {
    const f = fakeFetch(reply(202, {id: 1, kind: "x"})), turned = Object.fromEntries(Object.entries(body).reverse());
    assert.deepStrictEqual(await Api.create({fetch: f}).toolPost(p, turned), {id: 1, kind: "x"});
    assert.deepStrictEqual(f.calls.map((c) => c.url), [p]); const init = f.calls[0].init;
    assert.strictEqual(init.method, "POST"); assert.strictEqual(init.body, JSON.stringify(body)); assert.strictEqual(init.credentials, "same-origin"); assert.strictEqual(init.redirect, "error");
  }
});
acheck("tool client: every near miss of an address is refused with notSent and no request, and the other sends refuse the four", async () => {
  const Api = A_api(), f = fakeFetch(reply(202, {})), c = Api.create({fetch: f}), body = TOOL_GOOD["/api/screen"];
  for (const p of ["/api/screen/", "/api/screen?x=1", " /api/screen", "/api/Screen", "/api/screener", "/api/%73creen", "/demo/api/screen", "http://x/api/screen", "/api/screen#a", "", null, undefined, 3, ["/api/screen"], "/api/order", "/api/settings",
    "/api/reset", "/api/kill-switch", "/api/approvals/approve", "/api/dismiss", "/api/ask", "/api/jobs", "/replay/api/trials"]) {
    assert.deepStrictEqual(await refusalOf(c.toolPost(p, body)), {status: 0, message: REFUSED_WORDS, notSent: true}, String(p));
  }
  for (const [p, b] of Object.entries(TOOL_GOOD)) for (const send of ["post", "replayPost", "settingsPost", "practicePost", "researchPost"]) assert.strictEqual((await refusalOf(c[send](p, b))).message, REFUSED_WORDS, send + p);
  assert.strictEqual(f.calls.length, 0);
});
acheck("tool client: a body that is not exactly what its tool takes is refused with notSent and no request", async () => {
  const Api = A_api(), f = fakeFetch(reply(202, {})), c = Api.create({fetch: f});
  const bad = async (p, change, why) => assert.deepStrictEqual(await refusalOf(c.toolPost(p, change)), {status: 0, message: TOOL_WORDS, notSent: true}, p + " " + why);
  for (const [p, good] of Object.entries(TOOL_GOOD)) {
    for (const b of [null, undefined, "x", [], {}, Object.assign({}, good, {extra: 1}), Object.assign({}, good, {toJSON() { return {}; }}), Object.create(good), Object.assign({}, good, {[Symbol("x")]: 1})]) await bad(p, b, "shape");
    for (const k of Object.keys(good)) { const less = Object.assign({}, good); delete less[k]; await bad(p, less, "without " + k); for (const v of [null, undefined, "", " ", NaN, Infinity, [], {}, () => 1]) await bad(p, Object.assign({}, good, {[k]: v}), k + "=" + String(v)); }
  }
  const lots = {"/api/screen": {universe: ["nifty50", "NIFTY 50", "HOLDINGS"], top: [4, 101, 20.5, "20"], quality: ["on", 1, "true"], value: [0]}, "/api/factor-backtest": {years: [1, 3, 10, "5"], top: [2, 51]}, "/api/signal-lab": {years: [2, 4, 10], horizons: ["5, 20", "0", "251", "20,5", "5,5", "05", "5,", "1,2,3,4,5,6", 5]},
    "/api/backtest": {investor: [" x", "x ", "a".repeat(81), "a\nb", ["x"]], days: [29, 1501, 40.5, "365"], horizons: ["5;20", "300"], cost_bps: [-1, 500.1, "50"]}};
  for (const [p, fields] of Object.entries(lots)) for (const [k, vs] of Object.entries(fields)) for (const v of vs) await bad(p, Object.assign({}, TOOL_GOOD[p], {[k]: v}), k + "=" + String(v).slice(0, 20));
  assert.strictEqual(f.calls.length, 0);
});
acheck("tool client: a value is read once, a failure of a request that left never says notSent, and the list is out of reach", async () => {
  const Api = A_api(), f = fakeFetch(reply(202, {})); let reads = 0; const shifty = Object.assign({}, TOOL_GOOD["/api/screen"]); Object.defineProperty(shifty, "top", {enumerable: true, configurable: true, get() { reads++; return reads === 1 ? 20 : 9999; }});
  await Api.create({fetch: f}).toolPost("/api/screen", shifty); assert.strictEqual(reads, 1); assert.strictEqual(JSON.parse(f.calls[0].init.body).top, 20);
  const fails = async (ff, o) => refusalOf(Api.create(Object.assign({fetch: ff}, o)).toolPost("/api/screen", TOOL_GOOD["/api/screen"]));
  assert.deepStrictEqual(await fails(() => reply(400, {error: "top must be 1 to 100"})), {status: 400, message: "top must be 1 to 100"});
  assert.deepStrictEqual(await fails(() => new Promise(() => {}), {timeoutMs: 20}), {status: 0, message: "The engine did not answer in time."});
  for (const o of [Api, Api.create({fetch: f})]) { for (const k of ["TOOL_POSTS", "TOOL_FIELDS", "TOOL_LISTS", "toolBody", "okToolPost"]) assert.ok(!(k in o), k); const was = o.toolPost; try { o.toolPost = () => 0; } catch (e) { /* frozen */ } assert.strictEqual(o.toolPost, was); }
});
// ---- the question client (stage 9b, part 3): the sixth frozen list; a method that takes no address, builds its own body, and picks the side from exactly true or exactly false ----------------------
const ASK_WORDS = "The question must be 1 to 300 characters of text, about no stock or one valid stock code, for the Live or the practice side.";
const ASK_REFUSAL = {status: 0, message: ASK_WORDS, notSent: true};
const ASK_URLS = ["/api/ask", "/demo/api/ask"];
acheck("ask client: a question goes out once, to the Live address or under the practice prefix, as a POST whose body the client wrote from the text and the stock code", async () => {
  const Api = A_api();
  const goods = [["how is my portfolio", undefined, {text: "how is my portfolio"}], ["  read today's news \n", null, {text: "read today's news"}], ["show the chart", "SAMPLE-A", {text: "show the chart", ticker: "SAMPLE-A"}],
    ["x", "M&M", {text: "x", ticker: "M&M"}], ["a".repeat(300), "A".repeat(20), {text: "a".repeat(300), ticker: "A".repeat(20)}], ["\u{1F600}".repeat(300), "A.B-C", {text: "\u{1F600}".repeat(300), ticker: "A.B-C"}],
    [" " + "b".repeat(300) + "\t\n", undefined, {text: "b".repeat(300)}], ["details", "&X", {text: "details", ticker: "&X"}], ["details", "-X", {text: "details", ticker: "-X"}], ["q", "7", {text: "q", ticker: "7"}],
    ["size", "SAMPLEUS.US", {text: "size", ticker: "SAMPLEUS.US"}], ['say "hi" </script> \\ <img src=x>', undefined, {text: 'say "hi" </script> \\ <img src=x>'}], ["buy 10 SAMPLE-A", undefined, {text: "buy 10 SAMPLE-A"}]];
  for (const [practice, url] of [[false, ASK_URLS[0]], [true, ASK_URLS[1]]]) {
    for (const [text, ticker, body] of goods) {
      const f = fakeFetch(reply(200, {intent: "unknown", say: "ok"})), c = Api.create({fetch: f});
      assert.deepStrictEqual(await c.askPost(text, ticker, practice), {intent: "unknown", say: "ok"}, text.slice(0, 20));
      assert.deepStrictEqual(f.calls.map((x) => x.url), [url]);
      const init = f.calls[0].init;
      assert.strictEqual(init.method, "POST"); assert.strictEqual(init.body, JSON.stringify(body)); assert.deepStrictEqual(Object.keys(JSON.parse(init.body)), ticker ? ["text", "ticker"] : ["text"]);
      assert.strictEqual(init.credentials, "same-origin"); assert.strictEqual(init.redirect, "error"); assert.strictEqual(init.cache, "no-store");
      assert.deepStrictEqual(init.headers, {"Content-Type": "application/json", "Accept": "application/json"});
    }
  }
  // 300 characters are counted as the engine counts them (one for each code point), after trimming: 300 astral characters pass, and they are 600 code units
  assert.strictEqual("\u{1F600}".repeat(300).length, 600);
  // the default client sends to the same one address
  assert.strictEqual(typeof Api.askPost, "function");
});
acheck("ask client: every near miss of the text, the stock code or the side is refused with notSent and no request", async () => {
  const Api = A_api(), f = fakeFetch(reply(200, {})), c = Api.create({fetch: f});
  const texts = [undefined, null, 5, 0, true, {}, [], ["x"], {text: "how is my portfolio"}, {toString() { return "x"; }}, new String("x"), () => "x", Symbol("x"), 1n, "", " ", "   ", "\n\t", "\u00a0\u2003", "\ufeff",
    "a".repeat(301), "\u{1F600}".repeat(301), " " + "a".repeat(301) + " ", "a".repeat(5000)];
  for (const t of texts) for (const practice of [false, true]) assert.deepStrictEqual(await refusalOf(c.askPost(t, undefined, practice)), ASK_REFUSAL, "text " + typeof t + " " + String(typeof t === "string" ? t.length : ""));
  const tickers = ["A/B", "A B", "sample-a", "Sample-A", "A".repeat(21), "", " ", " SAMPLE-A", "SAMPLE-A ", "SAMPLE-A\n", ".AB", "A_B", "SAMPLE_A", "A,B", "../x", "A%2F", "A?x=1", "A#", "A:B", "A@B", "A\\B", "\uff21\uff22", "A\u200b",
    "/api/order", "/demo/api/order", 5, 0, true, false, {}, [], ["SAMPLE-A"], {toString() { return "SAMPLE-A"; }}, new String("SAMPLE-A"), () => "SAMPLE-A", NaN];
  for (const k of tickers) for (const practice of [false, true]) assert.deepStrictEqual(await refusalOf(c.askPost("show the chart", k, practice)), ASK_REFUSAL, "ticker " + JSON.stringify(String(k)));
  const sides = [1, 0, "true", "false", "", null, undefined, {}, [], new Boolean(true), new Boolean(false), "practice", "live", NaN, -1, () => true, "/demo"];
  for (const p of sides) { assert.deepStrictEqual(await refusalOf(c.askPost("how is my portfolio", undefined, p)), ASK_REFUSAL, "side " + String(p)); assert.deepStrictEqual(await refusalOf(c.askPost("news", "SAMPLE-A", p)), ASK_REFUSAL); }
  assert.deepStrictEqual(await refusalOf(c.askPost("how is my portfolio")), ASK_REFUSAL, "the side left out");
  assert.deepStrictEqual(await refusalOf(c.askPost("how is my portfolio", "SAMPLE-A")), ASK_REFUSAL, "the side left out, with a stock");
  assert.deepStrictEqual(await refusalOf(c.askPost()), ASK_REFUSAL); assert.deepStrictEqual(await refusalOf(Api.askPost("x", null, 1)), ASK_REFUSAL);   // the default client too
  assert.strictEqual(f.calls.length, 0);
});
acheck("ask client: whatever it is given, the question method can form no address but its own two: a settings, practice, research, approvals, replay or kill-switch address is never reached", async () => {
  const Api = A_api(), f = fakeFetch(reply(200, {})), c = Api.create({fetch: f});
  const addresses = NINE_PRACTICE.concat(SIX_POSTS, ["/api/settings", "/api/approvals/enable", "/api/approvals/budget", "/api/approvals/max-order", "/api/integration/run", "/api/digest/preview", "/api/dismiss", "/api/restore",
    "/demo/api/order", "/demo/api/reset", "/demo", "/replay/api/trials", "/replay/api/trial/a-b/order", "https://evil.example/api/ask", "//evil.example/api/ask", "/api/ask/../order", "/api/ask?x=1", "javascript:alert(1)"]);
  assert.ok(addresses.length >= 30);
  let sent = 0;
  for (const a of addresses) {
    // as the text: it is a sentence like any other, written into the body; the address is still the question's own
    for (const practice of [false, true]) { await c.askPost(a, undefined, practice); sent++; assert.strictEqual(f.calls[f.calls.length - 1].url, practice ? ASK_URLS[1] : ASK_URLS[0], a); assert.strictEqual(f.calls[f.calls.length - 1].init.body, JSON.stringify({text: a})); }
    // as the stock code or as the side: refused, nothing sent
    assert.deepStrictEqual(await refusalOf(c.askPost("show the chart", a, false)), ASK_REFUSAL, "ticker " + a);
    assert.deepStrictEqual(await refusalOf(c.askPost("show the chart", undefined, a)), ASK_REFUSAL, "side " + a);
    // as a fourth and fifth value: ignored
    await c.askPost("show the chart", undefined, false, a, {path: a, url: a, method: "GET"}); sent++; assert.strictEqual(f.calls[f.calls.length - 1].url, ASK_URLS[0]); assert.strictEqual(f.calls[f.calls.length - 1].init.body, '{"text":"show the chart"}');
  }
  assert.strictEqual(f.calls.length, sent);
  assert.ok(f.calls.every((x) => ASK_URLS.includes(x.url) && x.init.method === "POST" && Object.keys(JSON.parse(x.init.body)).join() === "text"), "every request that left is a question, at one of the two addresses");
  // the values are read once each and never called: an object that pretends to be a text or a side is refused without being asked what it is
  let asked = 0; const sly = {toString() { asked++; return "x"; }, valueOf() { asked++; return true; }, trim() { asked++; return "x"; }, get length() { asked++; return 1; }};
  for (const args of [[sly, undefined, false], ["x", sly, false], ["x", undefined, sly]]) assert.deepStrictEqual(await refusalOf(c.askPost.apply(null, args)), ASK_REFUSAL);
  assert.strictEqual(asked, 0); assert.strictEqual(f.calls.length, sent);
});
acheck("ask client: post, replayPost, settingsPost, practicePost and researchPost refuse the question's address with no request, on either side", async () => {
  const Api = A_api(), f = fakeFetch(reply(200, {ok: true})), c = Api.create({fetch: f}), body = {text: "how is my portfolio"};
  for (const p of ASK_URLS.concat(["/api/ask/", "/api/ask?x=1", "//api/ask", "/api/../api/ask", "/API/ASK", "/api/Ask", "/demo/demo/api/ask", " /api/ask", "/api/ask "])) {
    assert.deepStrictEqual(await refusalOf(c.post(p, body)), {status: 0, message: REFUSED_WORDS}, "post " + p);
    assert.deepStrictEqual(await refusalOf(c.replayPost(p, body)), {status: 0, message: REFUSED_WORDS}, "replayPost " + p);
    assert.deepStrictEqual(await refusalOf(c.replayGet(p)), {status: 0, message: REFUSED_WORDS}, "replayGet " + p);
    assert.deepStrictEqual(await refusalOf(c.settingsPost(p, body)), {status: 0, message: REFUSED_WORDS, needsWord: null, notSent: true}, "settingsPost " + p);
    assert.deepStrictEqual(await refusalOf(c.practicePost(p, body)), {status: 0, message: REFUSED_WORDS, notSent: true}, "practicePost " + p);
    assert.deepStrictEqual(await refusalOf(c.researchPost(p, {index: 0})), {status: 0, message: REFUSED_WORDS, notSent: true}, "researchPost " + p);
  }
  // the plain read refuses the practice side's address like any other path under the prefix; a GET of the Live path is a read, not a question: the engine has no such read and answers "not found"
  assert.deepStrictEqual(await refusalOf(c.get(ASK_URLS[1])), {status: 0, message: REFUSED_WORDS}); assert.deepStrictEqual(await refusalOf(c.practiceGet(ASK_URLS[1])), {status: 0, message: REFUSED_WORDS});
  assert.strictEqual(f.calls.length, 0);
  await c.get(ASK_URLS[0]); await c.practiceGet(ASK_URLS[0]);
  assert.deepStrictEqual(f.calls.map((x) => [x.url, x.init.method, x.init.body]), [[ASK_URLS[0], "GET", undefined], [ASK_URLS[1], "GET", undefined]]);   // (tests/test_next_ask_safety.py: the engine answers both with 404 and does nothing)
});
acheck("ask client: a failure of a question that left never says notSent, and carries the engine's own words and nothing else of its answer", async () => {
  const Api = A_api();
  const sent = async (fetchLike, opts, practice) => { const calls = []; const f = (u, i) => { calls.push(u); return fetchLike(u, i); }; const e = await refusalOf(Api.create(Object.assign({fetch: f}, opts)).askPost("how is my portfolio", undefined, practice === true)); assert.deepStrictEqual(calls, [practice === true ? ASK_URLS[1] : ASK_URLS[0]]); return e; };
  assert.deepStrictEqual(await sent(() => reply(429, {error: "Too many questions in a minute; wait a little."})), {status: 429, message: "Too many questions in a minute; wait a little."});
  assert.deepStrictEqual(await sent(() => reply(403, {error: "Ask is switched off (ASK_ENABLED=false)"}), {}, true), {status: 403, message: "Ask is switched off (ASK_ENABLED=false)"});
  assert.deepStrictEqual(await sent(() => reply(400, {error: "say or type at most 300 characters"})), {status: 400, message: "say or type at most 300 characters"});
  assert.deepStrictEqual(await sent(() => reply(500, "boom")), {status: 500, message: "The engine answered with an error (500)."});
  assert.deepStrictEqual(await sent(() => reply(409, {error: "no", filter_warning: true, needs_confirm: true, copied_on: "15 Dec 2026", needs_word: "REAL"})), {status: 409, message: "no"}, "the practice flags and the settings word are not carried");
  assert.deepStrictEqual(await sent(() => reply(200, "not json")), {status: 200, message: "The engine's answer could not be read."});
  assert.deepStrictEqual(await sent(() => Promise.reject(new Error("down")), {}, true), {status: 0, message: "Could not reach the engine."});
  assert.deepStrictEqual(await sent(() => new Promise(() => {}), {timeoutMs: 20}), {status: 0, message: "The engine did not answer in time."});
  const none = await refusalOf(Api.create({fetch: undefined}).askPost("how is my portfolio", undefined, false)); assert.deepStrictEqual(none, {status: 0, message: "This browser cannot reach the engine."});
});
acheck("ask client: the list cannot be reached or changed from outside", async () => {
  const Api = A_api(), f = fakeFetch(reply(200, {})), c = Api.create({fetch: f});
  for (const o of [Api, c]) {
    for (const k of ["ASK_POSTS", "askPosts", "askBody", "ASK_TICKER", "MAX_ASK", "paths"]) assert.ok(!(k in o), k);
    const before = o.askPost;
    try { o.askPost = () => 0; delete o.askPost; o.ASK_POSTS = ["/api/order"]; } catch (e) { /* frozen */ }
    assert.strictEqual(o.askPost, before); assert.ok(typeof before === "function" && !("ASK_POSTS" in o));
  }
  await c.askPost("health", undefined, false); await c.askPost("health", undefined, true);
  assert.deepStrictEqual(f.calls.map((x) => x.url), ASK_URLS);   // and the two addresses are still the question's own
});
acheck("api client: GET and POST send what the server requires, and nothing is stored in the browser", async () => {
  const Api = A_api(), f = fakeFetch(reply(200, {ok: true, n: 1})), c = Api.create({fetch: f});
  global.localStorage = {setItem() { throw new Error("storage used"); }}; global.sessionStorage = {setItem() { throw new Error("storage used"); }};
  try {
    assert.deepStrictEqual(await c.get("/api/state"), {ok: true, n: 1});
    const g = f.calls[0]; assert.strictEqual(g.url, "/api/state"); assert.ok(!g.init.method || g.init.method === "GET"); assert.strictEqual(g.init.credentials, "same-origin");
    assert.strictEqual(g.init.body, undefined);
    assert.deepStrictEqual(await c.post("/api/kill-switch", {confirm: "HALT", cancel_gtt: false}), {ok: true, n: 1});
    const p = f.calls[1]; assert.strictEqual(p.init.method, "POST"); assert.strictEqual(p.init.credentials, "same-origin");
    assert.strictEqual(p.init.headers["Content-Type"], "application/json"); assert.strictEqual(p.init.body, '{"confirm":"HALT","cancel_gtt":false}');
    for (const call of f.calls) assert.ok(call.init.signal, "has an abort signal");
  } finally { delete global.localStorage; delete global.sessionStorage; }
  for (const body of [null, undefined, "x", 5, [], () => 1]) await assert.rejects(() => c.post("/api/kill-switch", body));   // a body must be an object
});
acheck("api client: a non-2xx answer rejects with {status, message} from the server's error field, or a plain fallback", async () => {
  const Api = A_api();
  const run = async (res) => { try { await Api.create({fetch: fakeFetch(res)}).get("/api/x"); return null; } catch (e) { return e; } };
  let e = await run(reply(403, {error: "The kill switch stops the real agent"})); assert.deepStrictEqual(e, {status: 403, message: "The kill switch stops the real agent"});
  e = await run(reply(400, {error: "Type HALT (in capitals) to stop all trading."})); assert.strictEqual(e.status, 400); assert.strictEqual(e.message, "Type HALT (in capitals) to stop all trading.");
  for (const body of ["", "<html>oops</html>", "not json", "null", "[]", '{"error": 5}', '{"error": ""}', '{"x": 1}', '{"error": {"a": 1}}']) {
    e = await run(reply(500, body)); assert.strictEqual(e.status, 500, body); assert.strictEqual(typeof e.message, "string");
    assert.ok(e.message.length > 0 && !/undefined|\[object|<html>|NaN/.test(e.message), body + " -> " + e.message);
  }
  e = await run({ok: false, status: 502, text: async () => { throw new Error("body lost"); }}); assert.strictEqual(e.status, 502); assert.ok(e.message.length > 0);
  e = await run(reply(500, {error: "x".repeat(5000)})); assert.ok(e.message.length <= 400);
});
acheck("api client: a 2xx answer that is not JSON rejects, and a network failure rejects cleanly with status 0", async () => {
  const Api = A_api();
  await assert.rejects(() => Api.create({fetch: fakeFetch(reply(200, "<html>"))}).get("/api/x"), (e) => e.status === 200 && e.message.length > 0);
  await assert.rejects(() => Api.create({fetch: fakeFetch(reply(200, ""))}).get("/api/x"), (e) => e.message.length > 0);
  await assert.rejects(() => Api.create({fetch: () => { throw new TypeError("fetch failed"); }}).get("/api/x"), (e) => e.status === 0 && !/TypeError|fetch failed/.test(e.message) && e.message.length > 0);
  await assert.rejects(() => Api.create({fetch: () => Promise.reject(new TypeError("Failed to fetch"))}).post("/api/x", {}), (e) => e.status === 0);
  await assert.rejects(() => Api.create({fetch: undefined}).get("/api/x"), (e) => e.status === 0);
});
acheck("api client: a request that does not answer is aborted after the time limit and rejects cleanly", async () => {
  const Api = A_api();
  const never = (url, init) => new Promise((_, rej) => { init.signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), {name: "AbortError"}))); });
  const t0 = Date.now();
  await assert.rejects(() => Api.create({fetch: never, timeoutMs: 60}).get("/api/x"), (e) => e.status === 0 && /did not answer/i.test(e.message));
  assert.ok(Date.now() - t0 < 2000);
  assert.strictEqual(Api.TIMEOUT_MS, 15000);
});

// ---- refresh: no overlap, newest answer wins, timers stop when the page is hidden ------------------------------------------
function deferred() { let res, rej; const p = new Promise((a, b) => { res = a; rej = b; }); return {p, res, rej}; }
acheck("refresh: a refresh that is already running is not started again; a forced one supersedes it and the older answer is dropped", async () => {
  const loads = [], applied = [];
  const r = A.makeRefresher({load: () => { const d = deferred(); loads.push(d); return d.p; }, apply: (v) => applied.push(v)});
  const a = r.refresh(); const b = r.refresh();                       // second call while the first runs: the same promise, no second request
  assert.strictEqual(loads.length, 1); assert.strictEqual(a, b);
  const c = r.refresh({force: true});                                  // forced: a new request
  assert.strictEqual(loads.length, 2);
  loads[1].res("new"); await c; assert.deepStrictEqual(applied, ["new"]);
  loads[0].res("old"); await a; assert.deepStrictEqual(applied, ["new"], "the slower, older answer never overwrites the newer one");
  const d = r.refresh(); assert.strictEqual(loads.length, 3); loads[2].res("third"); await d; assert.deepStrictEqual(applied, ["new", "third"]);
});
acheck("refresh: an older answer that arrives first is also dropped once a newer request started; a failing load never wedges it", async () => {
  const loads = [], applied = [];
  const r = A.makeRefresher({load: () => { const d = deferred(); loads.push(d); return d.p; }, apply: (v) => applied.push(v)});
  const a = r.refresh(); const b = r.refresh({force: true});
  loads[0].res("old-first"); await a; assert.deepStrictEqual(applied, []);   // superseded before it landed
  loads[1].rej(new Error("boom")); await b; assert.deepStrictEqual(applied, []);
  const c = r.refresh(); assert.strictEqual(loads.length, 3); loads[2].res("ok"); await c; assert.deepStrictEqual(applied, ["ok"]);
  const throwing = A.makeRefresher({load: () => { throw new Error("sync boom"); }, apply: () => {}});
  await throwing.refresh(); await throwing.refresh();                     // does not throw, does not stay "running"
});
check("poller: starts once, stops cleanly, restarts, and never leaves two timers", () => {
  const timers = new Map(); let id = 0, ticks = 0;
  const p = A.makePoller({every: 60000, tick: () => ticks++, setInterval: (fn, ms) => { timers.set(++id, {fn, ms}); return id; }, clearInterval: (h) => timers.delete(h)});
  assert.strictEqual(p.running(), false); p.start(); p.start(); assert.strictEqual(timers.size, 1); assert.strictEqual([...timers.values()][0].ms, 60000);
  [...timers.values()][0].fn(); assert.strictEqual(ticks, 1);
  p.stop(); p.stop(); assert.strictEqual(timers.size, 0); assert.strictEqual(p.running(), false);
  p.start(); assert.strictEqual(timers.size, 1); assert.strictEqual(p.running(), true); p.stop(); assert.strictEqual(timers.size, 0);
});
check("visibility: hidden stops the timer, shown refreshes at once and restarts it, focus does the same only when visible", () => {
  const log = [];
  const v = A.makeVisibility({stop: () => log.push("stop"), start: () => log.push("start"), refresh: () => log.push("refresh"), hidden: () => false});
  v.onVisibility(); assert.deepStrictEqual(log.splice(0), ["refresh", "start"]);
  v.onFocus(); assert.deepStrictEqual(log.splice(0), ["refresh", "start"]);
  const h = A.makeVisibility({stop: () => log.push("stop"), start: () => log.push("start"), refresh: () => log.push("refresh"), hidden: () => true});
  h.onVisibility(); assert.deepStrictEqual(log.splice(0), ["stop"]);
  h.onFocus(); assert.deepStrictEqual(log.splice(0), [], "a hidden page does not restart anything");
});

// ---- the stop button -------------------------------------------------------------------------------------------------------
function stopRig(o) {
  o = o || {};
  const r = {dialogs: [], posts: [], toasts: [], busy: [], refreshes: 0, stopped: 0};
  r.deps = {
    confirm: (opts) => { r.dialogs.push(opts); return o.confirm ? o.confirm() : Promise.resolve(true); },
    post: (p, b) => { r.posts.push({p, b}); return o.post ? o.post() : Promise.resolve({ok: true, summary: "done"}); },
    markStopped: () => { r.stopped++; }, isStopped: () => (o.isStopped === undefined ? true : o.isStopped), toast: (text, tone) => r.toasts.push({text, tone}), setBusy: (b) => r.busy.push(b), refresh: () => { r.refreshes++; return Promise.resolve(); }
  };
  return r;
}
acheck("stop: nothing is posted unless the dialog resolves true, and the dialog asks for the word HALT", async () => {
  for (const answer of [false, undefined, null, 0, "", "true", 1, {}]) {
    const r = stopRig({confirm: () => Promise.resolve(answer)});
    assert.strictEqual(await A.makeStopFlow(r.deps)(), "cancelled", JSON.stringify(answer));
    assert.strictEqual(r.posts.length, 0, JSON.stringify(answer)); assert.strictEqual(r.toasts.length, 0);
  }
  const r = stopRig({confirm: () => Promise.reject(new Error("dialog broke"))});
  assert.strictEqual(await A.makeStopFlow(r.deps)(), "cancelled"); assert.strictEqual(r.posts.length, 0);
  const q = stopRig(); await A.makeStopFlow(q.deps)();
  assert.strictEqual(q.dialogs.length, 1); assert.strictEqual(q.dialogs[0].typed, "HALT");
  const body = q.dialogs[0].body;
  assert.ok(/stop-loss/i.test(body) && /broker/i.test(body) && /stay/i.test(body), "says stop-losses at the broker stay");
  assert.ok(body.includes("python -m trading_agent kill-switch --release") && /server/i.test(body), "says how it is undone");
  assert.ok(/page cannot|cannot be undone from this page|this page (does not|cannot)/i.test(body));
});
acheck("stop: a long summary is cut, never dropped, and an unconfirmed line turns the message into a warning", async () => {
  const short = stopRig(); await A.makeStopFlow(short.deps)();
  assert.deepStrictEqual(short.toasts, [{text: "Trading is stopped. done", tone: "info"}]);
  const long = "x".repeat(400);
  const a = stopRig({post: () => Promise.resolve({ok: true, summary: long})}); await A.makeStopFlow(a.deps)();
  assert.strictEqual(a.toasts[0].text, "Trading is stopped. " + "x".repeat(300) + "… The full report is in the alert message."); assert.strictEqual(a.toasts[0].tone, "info");
  const b = stopRig({post: () => Promise.resolve({ok: true, summary: long + " NOT CONFIRMED: SAMPLE: outcome not known"})}); await A.makeStopFlow(b.deps)();
  assert.ok(b.toasts[0].text.endsWith("… Not everything is confirmed: check the Groww app and the alert message.")); assert.strictEqual(b.toasts[0].tone, "warning");
  const c = stopRig({post: () => Promise.resolve({ok: true, summary: "NOT CONFIRMED: SAMPLE: outcome not known"})}); await A.makeStopFlow(c.deps)();
  assert.deepStrictEqual(c.toasts, [{text: "Trading is stopped. NOT CONFIRMED: SAMPLE: outcome not known", tone: "warning"}]);
  const d = stopRig({post: () => Promise.resolve({ok: true, summary: "orders of unknown outcome are still being looked up; a second message follows"})}); await A.makeStopFlow(d.deps)();
  assert.strictEqual(d.toasts[0].tone, "warning");
  for (const odd of [undefined, null, 5, {}, ""]) { const e = stopRig({post: () => Promise.resolve({ok: true, summary: odd})}); await A.makeStopFlow(e.deps)(); assert.deepStrictEqual(e.toasts, [{text: "Trading is stopped.", tone: "info"}]); }
});
acheck("stop: cancelling never touches the busy state, so the button keeps its normal state", async () => {
  const r = stopRig({confirm: () => Promise.resolve(false)});
  assert.strictEqual(await A.makeStopFlow(r.deps)(), "cancelled");
  assert.deepStrictEqual(r.busy, []); assert.strictEqual(r.refreshes, 0); assert.strictEqual(r.stopped, 0);
  const v = A.interpret(ok(STATE({page: "demo"})), bad(403, "x"));
  assert.deepStrictEqual(A.stopView(v, false), {disabled: false, label: "Stop"});
});
acheck("stop: a confirmed stop is remembered from the POST's own ok:true, even if the refresh after it fails", async () => {
  const r = stopRig(); const order = [];
  r.deps.markStopped = () => { r.stopped++; order.push("stopped"); };
  const refresh = r.deps.refresh; r.deps.refresh = () => { order.push("refresh"); return refresh(); };
  assert.strictEqual(await A.makeStopFlow(r.deps)(), "stopped");
  assert.deepStrictEqual(order, ["stopped", "refresh"], "remembered before the refresh runs");
  // a failed stop never marks it
  const f = stopRig({post: () => Promise.reject({status: 500, message: "x"})}); f.deps.markStopped = () => { f.stopped++; };
  await A.makeStopFlow(f.deps)(); assert.strictEqual(f.stopped, 0);
  const g = stopRig({post: () => Promise.resolve({ok: false})}); g.deps.markStopped = () => { g.stopped++; };
  await A.makeStopFlow(g.deps)(); assert.strictEqual(g.stopped, 0);
});
const MIN = 60000, T0 = 1700000000000;
check("reconcile: a confirmed stop keeps STOPPED across a failed refresh for at most 5 minutes, then Mode not known", () => {
  const unknown = A.interpret(bad(0, "Could not reach the engine"), undefined);
  const at = (ms) => A.reconcile(unknown, T0, T0 + ms);
  for (const ms of [0, 1, MIN, 4 * MIN, 5 * MIN - 1]) { const k = at(ms); assert.strictEqual(k.halted, true, "held at " + ms); assert.strictEqual(k.mode.badge, "stopped"); assert.deepStrictEqual(A.stopView(k, false), {disabled: true, label: "Stopped"}); }
  for (const ms of [5 * MIN, 5 * MIN + 1, 60 * MIN]) { const k = at(ms); assert.strictEqual(k.known, false, "expired at " + ms); assert.strictEqual(k.halted, false); assert.deepStrictEqual(A.stopView(k, false), {disabled: false, label: "Stop"}); }
  assert.strictEqual(A.STOP_HOLD_MS, 5 * MIN);
  assert.strictEqual(A.reconcile(unknown, null, T0), unknown);                         // nothing confirmed by this page: still Mode not known
  const known = A.interpret(ok(STATE({page: "demo"})), bad(403, "x"));
  assert.strictEqual(A.reconcile(known, T0, T0 + 1), known);                           // a later good answer says otherwise
  assert.strictEqual(A.reconcile(A.interpret(ok(STATE({halt: {at: "x"}})), ok({on: false})), T0, T0 + 1).halted, true);
  for (const bad_ of [NaN, "x", undefined, -1]) assert.strictEqual(A.reconcile(unknown, bad_, T0), unknown, String(bad_));
});
check("view state: a halt only READ from a refresh is never remembered; only this page's own confirmed stop is, for 5 minutes", () => {
  let now = T0; const vs = A.makeViewState(() => now);
  const halted = A.interpret(ok(STATE({halt: {at: "x", by: "y"}})), ok({on: false}));
  const unknown = A.interpret(bad(500, "boom"), undefined);
  assert.strictEqual(vs.apply(halted).halted, true);
  const after = vs.apply(unknown);                                                      // released on the server while the snapshot fails
  assert.strictEqual(after.known, false); assert.strictEqual(after.halted, false); assert.strictEqual(after.mode.badge, "");
  assert.deepStrictEqual(A.stopView(after, false), {disabled: false, label: "Stop"});
  assert.strictEqual(vs.apply(unknown).known, false);                                   // and it stays that way
  // a stop this page confirmed
  assert.strictEqual(vs.markStopped().halted, true);
  assert.strictEqual(vs.apply(unknown).halted, true);                                   // held while refreshes fail
  now += 4 * MIN; assert.strictEqual(vs.apply(unknown).halted, true);
  now += 2 * MIN; const late = vs.apply(unknown); assert.strictEqual(late.known, false); assert.deepStrictEqual(A.stopView(late, false), {disabled: false, label: "Stop"});
  // a known not-halted answer clears it for good
  // (a read that began AFTER the stop was confirmed; one with no sequence, or an older one, never ends the hold)
  now = T0; vs.markStopped(3); const running = A.interpret(ok(STATE({page: "demo"})), bad(403, "x"));
  assert.strictEqual(vs.apply(running).halted, true, "an answer with no read sequence never ends the hold"); assert.strictEqual(vs.apply(running, 3).halted, true, "nor one from a read at the stop");
  assert.strictEqual(vs.apply(running, 4).halted, false);
  assert.strictEqual(vs.apply(unknown).known, false);
  // a refresh that reads a halt does not start a hold
  vs.apply(halted); assert.strictEqual(vs.apply(unknown).known, false);
});
check("render only on change: two identical refreshes render the mode once", () => {
  const seen = []; const r = A.makeRenderOnce((html) => seen.push(html));
  r("<a>"); r("<a>"); r("<a>"); assert.deepStrictEqual(seen, ["<a>"]);
  r("<b>"); r("<b>"); r("<a>"); assert.deepStrictEqual(seen, ["<a>", "<b>", "<a>"]);
});
check("paint: the mode block and the offer banner are rewritten only when their HTML changes", () => {
  const els = {mode: {n: 0, v: "", set innerHTML(x) { this.n++; this.v = x; }, get innerHTML() { return this.v; }},
    banner: {n: 0, v: "", set innerHTML(x) { this.n++; this.v = x; }, get innerHTML() { return this.v; }}, asof: {textContent: ""}, stop: {disabled: false, textContent: ""}};
  const paint = A.makePainter(els);
  const v = (o) => Object.assign({known: true, halted: false, mode: {badge: "recommend", text: "Recommendations only: no orders"}, asOf: "2026-12-14T09:00:00+00:00", offers: 0}, o);
  paint(v({offers: 2}), false); paint(v({offers: 2}), false); paint(v({offers: 2}), false);
  assert.strictEqual(els.banner.n, 1, "same offers, one write"); assert.strictEqual(els.mode.n, 1);
  assert.ok(/2 orders are waiting/.test(els.banner.v));
  paint(v({offers: 3}), false); assert.strictEqual(els.banner.n, 2); assert.strictEqual(els.mode.n, 1);
  paint(v({offers: 0}), false); assert.strictEqual(els.banner.n, 3); assert.strictEqual(els.banner.v, "");
  paint(v({offers: 0}), true); assert.strictEqual(els.banner.n, 3); assert.deepStrictEqual([els.stop.disabled, els.stop.textContent], [true, "Stopping…"]);
  paint({known: false, halted: false, mode: {badge: "", text: "x"}, asOf: null, offers: 0}, false);
  assert.ok(els.asof.textContent.includes("As of") && !els.asof.textContent.includes("not available"), "the last good time is kept");
});
check("context: contextFor is null on every page but replay; replay says so in words, with the day only when it is a real YYYY-MM-DD", () => {
  const base = "Replay · past prices · practice money · nothing here reaches Groww";
  assert.deepStrictEqual(A.contextFor("replay", null), {id: "replay", text: base});
  assert.deepStrictEqual(A.contextFor("replay"), {id: "replay", text: base});
  for (const d of A.DESTINATIONS.filter((x) => x.id !== "replay").map((x) => x.id).concat(["gallery", "nope", "", null, undefined, 5, "__proto__"])) assert.strictEqual(A.contextFor(d, "2021-03-15"), null, String(d));
  assert.strictEqual(A.contextFor("replay", "2021-03-15").text, "Replay · replay date 15 Mar 2021 · past prices · practice money · nothing here reaches Groww");
  for (const bad of ["<b>x</b>", "2021-02-30", "2021-3-5", "15 Mar 2021", "2021-03-15T10:00:00", "", 5, {}, [], "2021-13-01"]) assert.strictEqual(A.contextFor("replay", bad).text, base, JSON.stringify(bad));
  assert.ok(!/Paper trading only/i.test(JSON.stringify(A.contextFor("replay", "2021-03-15"))));
});
check("context: the header on #replay holds the engine's own mode text and the Replay words; STOPPED stays; the Stop button text is untouched; never Paper trading only", () => {
  const cell = () => ({n: 0, v: "", set innerHTML(x) { this.n++; this.v = x; }, get innerHTML() { return this.v; }});
  for (const mode of [{badge: "approve", text: "Real orders: you approve each"}, {badge: "stopped", text: "Trading is stopped"}, {badge: "", text: "Could not read the state"}]) {
    const els = {mode: cell(), context: cell(), banner: cell(), asof: {textContent: ""}, stop: {disabled: false, textContent: ""}};
    const paint = A.makePainter(els);
    paint({known: true, halted: mode.badge === "stopped", mode, asOf: null, offers: 0}, false);
    assert.strictEqual(els.context.v, "", "no context before one is given");
    paint.context(A.contextFor("replay", "2021-03-15"));
    const header = els.mode.v + els.context.v;
    assert.ok(header.includes(mode.text) || header.includes("STOPPED"), header);
    assert.ok(header.includes("Replay · replay date 15 Mar 2021 · past prices · practice money · nothing here reaches Groww"));
    assert.ok(/data-context="replay"/.test(els.context.v) && /class="chip context-badge"/.test(els.context.v));
    assert.ok(!els.context.v.includes('class="mode-banner"') && !els.mode.v.includes("Replay ·"), "the Replay badge is separate from the engine's mode badge");
    assert.ok(!/Paper trading only/i.test(header));
    assert.strictEqual(els.mode.n, 1, "the mode badge is not rewritten by the context");
    if (mode.badge === "stopped") assert.ok(els.mode.v.includes("STOPPED"));
    assert.deepStrictEqual([els.stop.disabled, els.stop.textContent], mode.badge === "stopped" ? [true, "Stopped"] : [false, "Stop"]);
    const before = els.context.v; paint({known: true, halted: mode.badge === "stopped", mode: {badge: mode.badge, text: mode.text + " (changed)"}, asOf: null, offers: 1}, false);
    assert.strictEqual(els.context.v, before, "a later header paint (a new mode, an offer) leaves the Replay badge as it was");
    const n = els.context.n; paint.context(A.contextFor("replay", "2021-03-15")); assert.strictEqual(els.context.n, n, "the same badge is written once");
    paint.context(A.contextFor("health", null)); assert.strictEqual(els.context.v, ""); paint.context(null); assert.strictEqual(els.context.v, "");
  }
  const bare = A.makePainter({}); assert.doesNotThrow(() => bare.context(A.contextFor("replay", null)));   // no #context element: nothing to write, nothing thrown
});
check("context: a day in a context is escaped when painted, and setContextDay exists", () => {
  assert.strictEqual(typeof A.setContextDay, "function");
  const els = {context: {v: "", set innerHTML(x) { this.v = x; }, get innerHTML() { return this.v; }}};
  A.makePainter(els).context({id: "replay", text: "<img src=x> & more"});
  assert.ok(!els.context.v.includes("<img") && els.context.v.includes("&lt;img"));
});
check("leaving a page: the open drawer is closed, the open dialog is cancelled (not confirmed), the page's own leave() runs; one failure stops none", () => {
  const calls = [], page = {leave: () => calls.push("page")};
  const leave = A.makeLeaver({closeDrawer: () => calls.push("drawer"), cancelDialog: () => calls.push("dialog")});
  leave(page); assert.deepStrictEqual(calls.sort(), ["dialog", "drawer", "page"]);
  calls.length = 0; leave(undefined); leave({}); leave({leave: 5}); leave(null); assert.deepStrictEqual(calls.sort(), ["dialog", "dialog", "dialog", "dialog", "drawer", "drawer", "drawer", "drawer"]);
  calls.length = 0;
  const rough = A.makeLeaver({closeDrawer: () => { throw new Error("x"); }, cancelDialog: () => calls.push("dialog")});
  assert.doesNotThrow(() => rough({leave: () => calls.push("page")})); assert.deepStrictEqual(calls.sort(), ["dialog", "page"]);
  assert.doesNotThrow(() => A.makeLeaver({})({leave: () => { throw new Error("y"); }}));
});
check("the gallery has a leave() hook that destroys its mounts, and the app wires it to the real drawer and dialog", () => {
  const G = require(path.join(A_DIR, "pages", "gallery.js")); assert.strictEqual(typeof G.leave, "function"); assert.doesNotThrow(() => G.leave());
  const src = require("fs").readFileSync(path.join(A_DIR, "app.js"), "utf8");
  assert.ok(/closeOpen\(\)/.test(src) && /cancelOpen\(\)/.test(src) && /hashchange", function \(\) \{ leave/.test(src));
});
acheck("stop: the 'stopped' toast waits for the refresh and is only said if the view is stopped afterwards", async () => {
  const order = [];
  const r = stopRig(); const refresh = r.deps.refresh; r.deps.refresh = () => { order.push("refresh"); return refresh(); };
  const toast = r.deps.toast; r.deps.toast = (t, k) => { order.push("toast"); toast(t, k); };
  await A.makeStopFlow(r.deps)();
  assert.deepStrictEqual(order, ["refresh", "toast"]); assert.ok(/^Trading is stopped\./.test(r.toasts[0].text)); assert.strictEqual(r.toasts[0].tone, "info");
  // ok:true, then a refresh that loaded and says the engine is NOT halted
  const w = stopRig({isStopped: false}); assert.strictEqual(await A.makeStopFlow(w.deps)(), "stopped");
  assert.strictEqual(w.toasts.length, 1); assert.strictEqual(w.toasts[0].tone, "warning");
  assert.strictEqual(w.toasts[0].text, "The engine answered stopped but now reports it is not. Check the server.");
  assert.ok(!/Trading is stopped/.test(w.toasts[0].text));
  // a refresh that could not load while the view was marked stopped still says stopped
  const f = stopRig(); f.deps.refresh = () => Promise.reject(new Error("refresh failed")); await A.makeStopFlow(f.deps)();
  assert.ok(/^Trading is stopped\./.test(f.toasts[0].text));
});
acheck("stop: the post is exactly one call to the kill-switch route with the exact body, and success refreshes and says so", async () => {
  const r = stopRig(); const out = await A.makeStopFlow(r.deps)();
  assert.strictEqual(out, "stopped"); assert.strictEqual(r.posts.length, 1);
  assert.deepStrictEqual(r.posts[0], {p: "/api/kill-switch", b: {confirm: "HALT", cancel_gtt: false}});
  assert.deepStrictEqual(r.busy, [true, false]); assert.strictEqual(r.refreshes, 1);
  assert.strictEqual(r.toasts.length, 1); assert.ok(/stopped/i.test(r.toasts[0].text)); assert.notStrictEqual(r.toasts[0].tone, "loss");
});
acheck("stop: a failure shows the server's message in the loss tone, claims nothing, and re-enables the button", async () => {
  for (const err of [{status: 403, message: "The kill switch stops the real agent"}, {status: 0, message: "Could not reach the engine"}, {status: 500, message: "boom"}, new Error("x"), undefined, null, "str"]) {
    const r = stopRig({post: () => Promise.reject(err)}); const out = await A.makeStopFlow(r.deps)();
    assert.strictEqual(out, "failed"); assert.deepStrictEqual(r.busy, [true, false]);
    assert.strictEqual(r.toasts.length, 1); assert.strictEqual(r.toasts[0].tone, "loss");
    assert.ok(!/ is stopped|has stopped|trading stopped/i.test(r.toasts[0].text), r.toasts[0].text);
    if (err && typeof err.message === "string" && err.status !== undefined) assert.ok(r.toasts[0].text.includes(err.message));
    assert.ok(!/undefined|null|\[object/.test(r.toasts[0].text), r.toasts[0].text);
    assert.strictEqual(r.refreshes, 1, "the page asks the engine what is true now");
  }
  // a 2xx answer that does not say ok:true is not claimed as stopped either
  for (const res of [{}, {ok: false}, null, "ok", {ok: "true"}, []]) {
    const r = stopRig({post: () => Promise.resolve(res)}); assert.strictEqual(await A.makeStopFlow(r.deps)(), "failed", JSON.stringify(res));
    assert.strictEqual(r.toasts[0].tone, "loss"); assert.ok(!/ is stopped/i.test(r.toasts[0].text));
  }
});
acheck("stop: while a stop is in flight a second press does nothing (one dialog, one post)", async () => {
  const gate = deferred(), r = stopRig({post: () => gate.p});
  const flow = A.makeStopFlow(r.deps);
  const first = flow(); await tick_();
  const second = await flow(); assert.strictEqual(second, "busy");
  assert.strictEqual(r.dialogs.length, 1); assert.strictEqual(r.posts.length, 1);
  gate.res({ok: true}); assert.strictEqual(await first, "stopped");
  const third = stopRig(); const f3 = A.makeStopFlow(third.deps); await f3(); await f3(); assert.strictEqual(third.posts.length, 2, "usable again after it finished");
});
acheck("stop: a press while the dialog is still open is refused too (busy covers the dialog)", async () => {
  const gate = deferred(), r = stopRig({confirm: () => gate.p}); const flow = A.makeStopFlow(r.deps);
  const first = flow(); const second = await flow();
  assert.strictEqual(second, "busy"); assert.strictEqual(r.dialogs.length, 1);
  gate.res(false); assert.strictEqual(await first, "cancelled"); assert.strictEqual(r.posts.length, 0);
});
function tick_() { return new Promise((r) => setImmediate(r)); }

// ---- what the shell may POST -----------------------------------------------------------------------------------------------
// A plain rule with no parsing: in every .js file under next/ except services/api-client.js, each raw occurrence of the word `post`
// (lines whose trimmed text starts with // are skipped) must be the start of post("<literal>" followed by , or ) with the literal in
// that file's allow-list; the one other use is the stop flow's wrapper key in app.js. Anything else fails, naming file and line.
const APPROVALS = "services/approvals-service.js";
const APPROVAL_LITERALS = ["/api/approvals/approve", "/api/approvals/reject", "/api/approvals/review"];
const POST_ALLOW = {"app.js": ["/api/kill-switch"], "services/portfolio-service.js": ["/api/groww-report", "/api/groww/refresh"], [APPROVALS]: APPROVAL_LITERALS};
// named nowhere under next/, comments included; "/api/approvals/" itself is allowed in the approvals service alone, and there only as one of its three literals
// Spelled in any quote (or none): these are plain substrings, and "/api/order" counts whatever follows it unless that is a letter, digit,
// "_" or "-" (so "/api/orders" and "/api/order-x" are other names).
const BANNED = ["/api/settings", "/api/approvals/budget", "/api/approvals/max-order", "/api/approvals/enable", "/api/approvals/state", "/api/dismiss", "/api/restore",
  "/api/ask", "/api/reset", "/api/practice/", "/api/order/", "/demo/api",
  "/api/backtest", "/api/factor-backtest", "/api/signal-lab", "/api/jobs", "/api/integration/run", "/api/digest/preview"];
const BANNED_ORDER = /\/api\/order(?![A-Za-z0-9_\-])/;
// Stage 7 (the Strategy lab is read-only): the four research POSTs, the jobs list and the integration run (the last five in BANNED) are named nowhere either. "/api/screen" counts
// whatever follows it unless that is a letter, digit, "_" or "-" (so "/api/screener" and "/api/screen-x" are other names). The paper accounts read
// ("/api/paper-accounts") is allowed in strategy-service.js and is the only new route.
const BANNED_SCREEN = /\/api\/screen(?![A-Za-z0-9_\-])/;
// a route built from pieces ("/api/" + "backtest", "/api" + "/jobs", "/api/${x}") cannot be read as a name, so "/api/" or "/api" ending a literal is refused
// on every line that is not a comment (the Api client's own comment explains its rule in words)
const BANNED_JOIN = /\/api\/?(?=["'`]|\$\{)/;
// Settings (stage 9, part C): seven of the names above are the seven sending addresses of the third frozen list; two files may write them (the Api client, in its list, and the settings service,
// in its seven calls) and every rule about where and how is in the Settings section below. Nowhere else.
const SETTINGS_PATHS = ["/api/settings", "/api/approvals/enable", "/api/approvals/budget", "/api/approvals/max-order", "/api/integration/run", "/api/digest/preview", "/api/reset"];
const SETTINGS_SERVICE = "services/settings-service.js";
const SETTINGS_FILES = ["services/api-client.js", SETTINGS_SERVICE];
// Practice (stage 9b, part 1), the same rules as tests/test_next_shell.py: nine sending addresses of the fourth frozen list. "/api/close" and "/api/stop" join the banned names, read like "/api/order".
// The names of the nine may be written in two files only: the Api client (once each, in the list) and services/practice-service.js (only as Api.practicePost("<one of the nine>", ); the rules
// about where and how are in the Practice section below. "/api/dismiss", "/api/restore", "/api/ask" stay banned in every file, and so does "/demo/api".
const PRACTICE_PATHS = ["/api/order", "/api/order/cancel", "/api/close", "/api/stop", "/api/practice/sell-preview", "/api/practice/sell", "/api/practice/copy-groww", "/api/practice/reset-to-groww", "/api/reset"];
const PRACTICE_SERVICE = "services/practice-service.js";
const PRACTICE_FILES = ["services/api-client.js", PRACTICE_SERVICE];
const PRACTICE_BANNED = ["/api/reset", "/api/practice/", "/api/order/"];   // the plain names of BANNED that the nine are spelled with
const BANNED_CLOSE = /\/api\/close(?![A-Za-z0-9_\-])/, BANNED_STOP = /\/api\/stop(?![A-Za-z0-9_\-])/;
// Research (stage 9b, part 2), the same rules as tests/test_next_shell.py: the two sending addresses of the fifth frozen list, the hiding of a recommendation and its undo. They stay in BANNED;
// two files may write them: the Api client (once each, in the list) and services/research-service.js (only as Api.researchPost("<one of the two>", {index: index})). "/api/ask" stays banned everywhere.
const RESEARCH_PATHS = ["/api/dismiss", "/api/restore"];
const RESEARCH_SERVICE = "services/research-service.js";
const RESEARCH_FILES = ["services/api-client.js", RESEARCH_SERVICE];
// Ask (stage 9b, part 3), the same rules as tests/test_next_shell.py: the one sending address of the sixth frozen list, the engine's read-only question route. It stays in BANNED; ONE file may
// write it, the Api client, once, in the list. The question service names no address at all: it calls the client's question method, which takes none.
const ASK_PATHS = ["/api/ask"];
const ASK_SERVICE = "services/ask-service.js";
const ASK_FILES = ["services/api-client.js"];
// The research tools (stage 9c), the same rules as tests/test_next_shell.py: the four sending addresses of the seventh frozen list. Two files may write them: the Api client (once each, in the
// list) and services/strategy-service.js (only as Api.toolPost("<one of the four>", choices)).
const TOOL_PATHS = ["/api/screen", "/api/factor-backtest", "/api/signal-lab", "/api/backtest"];
const TOOL_SERVICE = "services/strategy-service.js";
const TOOL_FILES = ["services/api-client.js", TOOL_SERVICE];
const bannedIn = (text, rel) => {
  const practice = PRACTICE_FILES.includes(rel);   // (what those two files may hold of the nine is checked by the Practice section, on the text left once the list or the exact calls are taken out)
  return BANNED.filter((b) => text.includes(b) && !(SETTINGS_FILES.includes(rel) && SETTINGS_PATHS.includes(b)) && !(practice && PRACTICE_BANNED.includes(b))
    && !(RESEARCH_FILES.includes(rel) && RESEARCH_PATHS.includes(b))   // (what those two files may hold of the two is checked by the Research section)
    && !(TOOL_FILES.includes(rel) && TOOL_PATHS.includes(b))           // (what those two files may hold of the four is checked by the Tools section)
    && !(ASK_FILES.includes(rel) && ASK_PATHS.includes(b)))             // (what the client may hold of the one is checked by the Ask section)
    .concat([["/api/order", BANNED_ORDER], ["/api/close", BANNED_CLOSE], ["/api/stop", BANNED_STOP]].filter((r) => !practice && r[1].test(text)).map((r) => r[0]),
      !TOOL_FILES.includes(rel) && BANNED_SCREEN.test(text) ? ["/api/screen"] : [],
      text.split("\n").some((l) => !l.trim().startsWith("//") && BANNED_JOIN.test(l)) ? ["a route built from pieces"] : []);
};
// The one place the six POST paths may be written in services/api-client.js: a single frozen list, each path once, nothing else in it.
// Everywhere else in that file the paths (and "/api/approvals/") must not appear; this is the only allowed location for them.
const API_CLIENT = "services/api-client.js";
const POST_PATHS = ["/api/kill-switch", "/api/groww/refresh", "/api/groww-report", "/api/approvals/review", "/api/approvals/approve", "/api/approvals/reject"];
const POST_LIST = /var POST_PATHS = Object\.freeze\(\[([^\]]*)\]\);/g;
const LIST_BODY = /^\s*"[^"\n]+"(\s*,\s*"[^"\n]+")*\s*$/;
// Returns {problems, rest}: rest is the file text with the list taken out, which is what the other rules then read.
function apiListProblems(text) {
  const found = Array.from(text.matchAll(POST_LIST)), problems = [];
  if (found.length !== 1) return {problems: [API_CLIENT + ": needs exactly one `var POST_PATHS = Object.freeze([...]);` (found " + found.length + ")"], rest: text};
  const body = found[0][1], rest = text.replace(POST_LIST, "");
  const lits = LIST_BODY.test(body) ? Array.from(body.matchAll(/"([^"]+)"/g)).map((m) => m[1]) : null;
  if (lits === null) problems.push(API_CLIENT + ": the POST_PATHS list holds something other than plain string literals");
  else if (lits.slice().sort().join("|") !== POST_PATHS.slice().sort().join("|")) problems.push(API_CLIENT + ": the POST_PATHS list is not exactly the six allowed paths: " + lits.join(", "));
  for (const lit of POST_PATHS) if (rest.includes(lit)) problems.push(API_CLIENT + ": names " + lit + " outside the POST_PATHS list");
  return {problems: problems.concat(settingsListProblems(text), practiceListProblems(text), researchListProblems(text), askListProblems(text), toolListProblems(text)), rest: rest.replace(SETTINGS_LIST, "").replace(PRACTICE_LIST, "").replace(RESEARCH_LIST, "").replace(ASK_LIST, "").replace(TOOL_LIST, "")};
}
// the third list: one frozen SETTINGS_POSTS of exactly the seven paths, written once, used only as .indexOf(, and the seven written nowhere else in the file
const SETTINGS_LIST = /var SETTINGS_POSTS = Object\.freeze\(\[([^\]]*)\]\);/g;
function settingsListProblems(api) {
  const found = Array.from(api.matchAll(SETTINGS_LIST));
  if (found.length !== 1 || countOf(api, "var SETTINGS_POSTS") !== 1) return [API_CLIENT + ": needs exactly one `var SETTINGS_POSTS = Object.freeze([...]);` (found " + found.length + ")"];
  const problems = [], body = found[0][1], lits = LIST_BODY.test(body) ? Array.from(body.matchAll(/"([^"]+)"/g)).map((m) => m[1]) : null;
  if (lits === null) problems.push(API_CLIENT + ": the SETTINGS_POSTS list holds something other than plain string literals");
  else if (lits.length !== 7 || lits.slice().sort().join("|") !== SETTINGS_PATHS.slice().sort().join("|")) problems.push(API_CLIENT + ": the SETTINGS_POSTS list is not exactly the seven allowed paths: " + body.trim());
  const rest = api.replace(POST_LIST, "").replace(SETTINGS_LIST, "").replace(PRACTICE_LIST, "").replace(RESEARCH_LIST, "").replace(ASK_LIST, "").replace(TOOL_LIST, "");   // (the reset address is in the practice list too: the two lists share that one path)
  for (const line of rest.split("\n")) {
    if (line.trim().startsWith("//")) continue;
    const re = /SETTINGS_POSTS/g; let m;
    while ((m = re.exec(line)) !== null) if (!line.slice(re.lastIndex).startsWith(".indexOf(")) problems.push(API_CLIENT + ": SETTINGS_POSTS used other than as .indexOf(");
  }
  for (const lit of SETTINGS_PATHS) if (rest.includes(lit)) problems.push(API_CLIENT + ": names " + lit + " outside the SETTINGS_POSTS list");
  rest.split("\n").forEach((line, i) => {   // the method is defined once and exported once, and held in no variable
    if (!line.trim().startsWith("//") && line.replace("settingsPost: function (path, body) {", "").replace("settingsPost: base.settingsPost", "").includes("settingsPost")) problems.push(API_CLIENT + ":" + (i + 1) + ": settingsPost is used other than as its definition and its export");
  });
  if (countOf(rest, "settingsPost: function (path, body) {") !== 1 || countOf(rest, "settingsPost: base.settingsPost") !== 1) problems.push(API_CLIENT + ": settingsPost must be defined once and exported once");
  return problems;
}
// the fourth list: one frozen PRACTICE_POSTS of exactly the nine paths, written once, used only as .indexOf(, and the nine written nowhere else in the file; the two methods defined once and
// exported once; the prefix written once, as one constant, and used on exactly two lines (one in each method)
const PRACTICE_LIST = /var PRACTICE_POSTS = Object\.freeze\(\[([^\]]*)\]\);/g;
const PRACTICE_BASE_DEF = 'var PRACTICE_BASE = "/demo";';
const PRACTICE_METHODS = [["practicePost", "practicePost: function (path, body) {", "practicePost: base.practicePost"], ["practiceGet", "practiceGet: function (path) {", "practiceGet: base.practiceGet"]];
// each method checks its path on the line before it sends: the list (and the plain path rule) for a change, the plain path rule for a read
const PRACTICE_GUARDS = ['function okPracticePost(p) { return typeof p === "string" && PRACTICE_POSTS.indexOf(p) >= 0; }',
  'if (!okPracticePost(path) || !okPath(path)) return Promise.reject({status: 0, message: REFUSED, notSent: true});',
  'if (!okPath(path)) return Promise.reject(fail(0, REFUSED));\n        return sendChecked(PRACTICE_BASE + path, {method: "GET", '];
const PRACTICE_SENDS = ['return sendChecked(PRACTICE_BASE + path, {method: "POST", ', 'return sendChecked(PRACTICE_BASE + path, {method: "GET", '];   // the two lines that may use the prefix
function practiceListProblems(api) {
  const found = Array.from(api.matchAll(PRACTICE_LIST));
  if (found.length !== 1 || countOf(api, "var PRACTICE_POSTS") !== 1) return [API_CLIENT + ": needs exactly one `var PRACTICE_POSTS = Object.freeze([...]);` (found " + found.length + ")"];
  const problems = [], body = found[0][1], lits = LIST_BODY.test(body) ? Array.from(body.matchAll(/"([^"]+)"/g)).map((m) => m[1]) : null;
  if (lits === null) problems.push(API_CLIENT + ": the PRACTICE_POSTS list holds something other than plain string literals");
  else if (lits.length !== 9 || lits.slice().sort().join("|") !== PRACTICE_PATHS.slice().sort().join("|")) problems.push(API_CLIENT + ": the PRACTICE_POSTS list is not exactly the nine allowed paths: " + body.trim());
  const rest = api.replace(POST_LIST, "").replace(SETTINGS_LIST, "").replace(PRACTICE_LIST, "").replace(RESEARCH_LIST, "").replace(ASK_LIST, "").replace(TOOL_LIST, ""), code = [];
  rest.split("\n").forEach((line, i) => {
    if (line.trim().startsWith("//")) return;
    code.push(line);
    const re = /PRACTICE_POSTS/g; let m;
    while ((m = re.exec(line)) !== null) if (!line.slice(re.lastIndex).startsWith(".indexOf(")) problems.push(API_CLIENT + ": PRACTICE_POSTS used other than as .indexOf(");
    for (const [name, definition, exported] of PRACTICE_METHODS)   // the method is defined once and exported once, and held in no variable
      if (line.split(definition).join("").split(exported).join("").includes(name)) problems.push(API_CLIENT + ":" + (i + 1) + ": " + name + " is used other than as its definition and its export");
    let left = line.split(PRACTICE_BASE_DEF).join("");
    for (const send of PRACTICE_SENDS.concat([ASK_PRACTICE_SEND])) left = left.split(send).join("");   // (part 3: the question method's practice line is the third and last)
    if (left.includes("PRACTICE_BASE")) problems.push(API_CLIENT + ":" + (i + 1) + ": PRACTICE_BASE is used other than as its definition and its two sends");
  });
  for (const lit of PRACTICE_PATHS) if (rest.includes(lit)) problems.push(API_CLIENT + ": names " + lit + " outside the PRACTICE_POSTS list");
  for (const b of bannedIn(rest, "")) if (b !== "a route built from pieces") problems.push(API_CLIENT + ": names " + b + " outside the lists");   // (comments included; no exemption is left once the lists are out)
  const text = code.join("\n");
  for (const [name, definition, exported] of PRACTICE_METHODS) if (countOf(text, definition) !== 1 || countOf(text, exported) !== 1) problems.push(API_CLIENT + ": " + name + " must be defined once and exported once");
  if (countOf(api, "var PRACTICE_BASE") !== 1 || countOf(text, PRACTICE_BASE_DEF) !== 1 || PRACTICE_SENDS.some((send) => countOf(text, send) !== 1) || countOf(text, "PRACTICE_BASE") !== 3 + countOf(text, ASK_PRACTICE_SEND)
    || countOf(text, ASK_PRACTICE_SEND) > 1)
    problems.push(API_CLIENT + ": PRACTICE_BASE must be defined once and used exactly twice, once in each practice method (and once more, on the one line of the question method)");
  if (PRACTICE_GUARDS.some((guard) => countOf(text, guard) !== 1) || countOf(text, "PRACTICE_POSTS") !== 1 || countOf(text, "okPracticePost") !== 2)
    problems.push(API_CLIENT + ": each practice method must check its path before it sends (the list once, in okPracticePost, and that check once, in practicePost)");
  if (countOf(api, "/demo") !== 1 || (api.match(/demo/gi) || []).length !== 1)   // comments included: the prefix is written in one place and spelled nowhere else
    problems.push(API_CLIENT + ": the text /demo must stand exactly once, in the definition of PRACTICE_BASE");
  return problems;
}
// the fifth list: one frozen RESEARCH_POSTS of exactly the two paths, written once, used only as .indexOf(, and the two written nowhere else in the file; the method defined once and exported
// once; its list check, its body check and its whole body each written once, exactly as in RESEARCH_GUARDS (so it sends the path as it is, with a body built from the one number)
const RESEARCH_LIST = /var RESEARCH_POSTS = Object\.freeze\(\[([^\]]*)\]\);/g;
const RESEARCH_POST_DEF = "researchPost: function (path, body) {", RESEARCH_POST_EXPORT = "researchPost: base.researchPost";
const RESEARCH_GUARDS = ['function okResearchPost(p) { return typeof p === "string" && RESEARCH_POSTS.indexOf(p) >= 0; }',
  'function indexOfBody(b) {\n    if (!plainBody(b)) return null;\n    var keys = Reflect.ownKeys(b);\n    if (keys.length !== 1 || keys[0] !== "index") return null;\n'
  + '    var i = b.index;\n    return typeof i === "number" && Number.isSafeInteger(i) && i >= 0 ? i : null;\n  }',
  'researchPost: function (path, body) {\n        if (!okResearchPost(path) || !okPath(path)) return Promise.reject({status: 0, message: REFUSED, notSent: true});\n'
  + '        var index = indexOfBody(body);\n'
  + '        if (index === null) return Promise.reject({status: 0, message: "The request body must be one whole-number index.", notSent: true});\n'
  + '        return sendChecked(path, {method: "POST", headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: JSON.stringify({index: index})});\n      },'];
function researchListProblems(api) {
  const found = Array.from(api.matchAll(RESEARCH_LIST));
  if (found.length !== 1 || countOf(api, "var RESEARCH_POSTS") !== 1) return [API_CLIENT + ": needs exactly one `var RESEARCH_POSTS = Object.freeze([...]);` (found " + found.length + ")"];
  const problems = [], body = found[0][1], lits = LIST_BODY.test(body) ? Array.from(body.matchAll(/"([^"]+)"/g)).map((m) => m[1]) : null;
  if (lits === null) problems.push(API_CLIENT + ": the RESEARCH_POSTS list holds something other than plain string literals");
  else if (lits.join("|") !== RESEARCH_PATHS.join("|")) problems.push(API_CLIENT + ": the RESEARCH_POSTS list is not exactly the two allowed paths: " + body.trim());
  const rest = api.replace(POST_LIST, "").replace(SETTINGS_LIST, "").replace(PRACTICE_LIST, "").replace(RESEARCH_LIST, "").replace(ASK_LIST, "").replace(TOOL_LIST, ""), code = [];
  rest.split("\n").forEach((line, i) => {
    if (line.trim().startsWith("//")) return;
    code.push(line);
    const re = /RESEARCH_POSTS/g; let m;
    while ((m = re.exec(line)) !== null) if (!line.slice(re.lastIndex).startsWith(".indexOf(")) problems.push(API_CLIENT + ": RESEARCH_POSTS used other than as .indexOf(");
    if (line.split(RESEARCH_POST_DEF).join("").split(RESEARCH_POST_EXPORT).join("").includes("researchPost")) problems.push(API_CLIENT + ":" + (i + 1) + ": researchPost is used other than as its definition and its export");
  });
  for (const lit of RESEARCH_PATHS) if (rest.includes(lit)) problems.push(API_CLIENT + ": names " + lit + " outside the RESEARCH_POSTS list");   // (comments included)
  const text = code.join("\n");
  if (countOf(text, RESEARCH_POST_DEF) !== 1 || countOf(text, RESEARCH_POST_EXPORT) !== 1) problems.push(API_CLIENT + ": researchPost must be defined once and exported once");
  if (RESEARCH_GUARDS.some((guard) => countOf(text, guard) !== 1) || countOf(text, "RESEARCH_POSTS") !== 1 || countOf(text, "okResearchPost") !== 2 || countOf(text, "indexOfBody") !== 2)
    problems.push(API_CLIENT + ": researchPost must check its path against the list and take the one index body before it sends, exactly as written");
  return problems;
}
// the sixth list: one frozen ASK_POSTS of exactly the one path, written once, used only as ASK_POSTS[0] on the two sending lines of the question method, and the path written nowhere else in
// the file; the method defined once and exported once; its limits, its body builder and its whole body each written once, exactly as in ASK_GUARDS (so it takes no address, writes the body
// itself, and puts the practice prefix in front on one line only, when practice is exactly true)
const ASK_LIST = /var ASK_POSTS = Object\.freeze\(\[([^\]]*)\]\);/g;
const ASK_POST_DEF = "askPost: function (text, ticker, practice) {", ASK_POST_EXPORT = "askPost: base.askPost";
const ASK_PRACTICE_SEND = 'if (practice === true) return sendChecked(PRACTICE_BASE + ASK_POSTS[0], {method: "POST", ';
const ASK_LIVE_SEND = 'return sendChecked(ASK_POSTS[0], {method: "POST", ';
const ASK_SENT = 'headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: body});';
const ASK_GUARDS = ['var MAX_ASK = 300;',
  'var ASK_TICKER = /^[A-Z0-9&\\-][A-Z0-9&.\\-]{0,19}$/;',
  'function askBody(text, ticker) {\n    if (typeof text !== "string") return null;\n    var t = text.trim(), n = Array.from(t).length;\n    if (n < 1 || n > MAX_ASK) return null;\n'
  + '    if (ticker === undefined || ticker === null) return JSON.stringify({text: t});\n    if (typeof ticker !== "string" || !ASK_TICKER.test(ticker)) return null;\n'
  + '    return JSON.stringify({text: t, ticker: ticker});\n  }',
  'askPost: function (text, ticker, practice) {\n        var body = askBody(text, ticker);\n'
  + '        if (body === null || (practice !== true && practice !== false)) return Promise.reject({status: 0, message: ASK_REFUSED, notSent: true});\n'
  + '        ' + ASK_PRACTICE_SEND + ASK_SENT + '\n        ' + ASK_LIVE_SEND + ASK_SENT + '\n      },'];
function askListProblems(api) {
  const found = Array.from(api.matchAll(ASK_LIST));
  if (found.length !== 1 || countOf(api, "var ASK_POSTS") !== 1) return [API_CLIENT + ": needs exactly one `var ASK_POSTS = Object.freeze([...]);` (found " + found.length + ")"];
  const problems = [], body = found[0][1], lits = LIST_BODY.test(body) ? Array.from(body.matchAll(/"([^"]+)"/g)).map((m) => m[1]) : null;
  if (lits === null) problems.push(API_CLIENT + ": the ASK_POSTS list holds something other than plain string literals");
  else if (lits.join("|") !== ASK_PATHS.join("|")) problems.push(API_CLIENT + ": the ASK_POSTS list is not exactly the one allowed path: " + body.trim());
  const rest = api.replace(POST_LIST, "").replace(SETTINGS_LIST, "").replace(PRACTICE_LIST, "").replace(RESEARCH_LIST, "").replace(ASK_LIST, "").replace(TOOL_LIST, ""), code = [];
  rest.split("\n").forEach((line, i) => {
    if (line.trim().startsWith("//")) return;
    code.push(line);
    const re = /ASK_POSTS/g; let m;
    while ((m = re.exec(line)) !== null) {
      const before = line.slice(0, m.index);
      if (!(line.slice(re.lastIndex).startsWith('[0], {method: "POST", ') && (before.endsWith("return sendChecked(") || before.endsWith("return sendChecked(PRACTICE_BASE + "))))
        problems.push(API_CLIENT + ": ASK_POSTS used other than as its first entry on a sending line of askPost");
    }
    if (line.split(ASK_POST_DEF).join("").split(ASK_POST_EXPORT).join("").includes("askPost")) problems.push(API_CLIENT + ":" + (i + 1) + ": askPost is used other than as its definition and its export");
  });
  for (const lit of ASK_PATHS) if (rest.includes(lit)) problems.push(API_CLIENT + ": names " + lit + " outside the ASK_POSTS list");   // (comments included)
  const text = code.join("\n");
  if (countOf(text, ASK_POST_DEF) !== 1 || countOf(text, ASK_POST_EXPORT) !== 1) problems.push(API_CLIENT + ": askPost must be defined once and exported once");
  if (ASK_GUARDS.some((guard) => countOf(text, guard) !== 1) || countOf(text, "ASK_POSTS") !== 2 || countOf(text, "askBody") !== 2 || countOf(text, "MAX_ASK") !== 2 || countOf(text, "ASK_TICKER") !== 2
    || countOf(text, "ASK_REFUSED") !== 2 || countOf(text, ASK_PRACTICE_SEND) !== 1 || countOf(text, ASK_LIVE_SEND) !== 1)
    problems.push(API_CLIENT + ": askPost must build its own body, take exactly true or false for the side and send to the one address, exactly as written");
  return problems;
}
// the seventh list: one frozen TOOL_POSTS of exactly the four paths, written once, used only as .indexOf(, and the four written nowhere else in the file; the method defined once and exported
// once, and its path check and its body check on the lines before it sends (the exact texts of the limits are pinned by tests/test_next_shell.py; the behaviour checks above run them)
const TOOL_LIST = /var TOOL_POSTS = Object\.freeze\(\[([^\]]*)\]\);/g;
const TOOL_POST_DEF = "toolPost: function (path, body) {", TOOL_POST_EXPORT = "toolPost: base.toolPost";
const TOOL_GUARD = 'toolPost: function (path, body) {\n        if (!okToolPost(path) || !okPath(path)) return Promise.reject({status: 0, message: REFUSED, notSent: true});\n'
  + '        var text = toolBody(path, body);\n        if (text === null) return Promise.reject({status: 0, message: TOOL_REFUSED, notSent: true});\n'
  + '        return sendChecked(path, {method: "POST", headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: text});\n      },';
const namesTool = (text, lit) => new RegExp(lit + "(?![A-Za-z0-9_\\-])").test(text);
function toolListProblems(api) {
  const found = Array.from(api.matchAll(TOOL_LIST));
  if (found.length !== 1 || countOf(api, "var TOOL_POSTS") !== 1) return [API_CLIENT + ": needs exactly one `var TOOL_POSTS = Object.freeze([...]);` (found " + found.length + ")"];
  const problems = [], body = found[0][1], lits = LIST_BODY.test(body) ? Array.from(body.matchAll(/"([^"]+)"/g)).map((m) => m[1]) : null;
  if (lits === null) problems.push(API_CLIENT + ": the TOOL_POSTS list holds something other than plain string literals");
  else if (lits.join("|") !== TOOL_PATHS.join("|")) problems.push(API_CLIENT + ": the TOOL_POSTS list is not exactly the four allowed paths: " + body.trim());
  const rest = api.replace(POST_LIST, "").replace(SETTINGS_LIST, "").replace(PRACTICE_LIST, "").replace(RESEARCH_LIST, "").replace(ASK_LIST, "").replace(TOOL_LIST, "");
  const code = rest.split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
  if (countOf(code, "TOOL_POSTS") !== 2 || countOf(code, "TOOL_POSTS.indexOf(") !== 2) problems.push(API_CLIENT + ": TOOL_POSTS used other than as .indexOf(");
  for (const lit of TOOL_PATHS) if (namesTool(rest, lit)) problems.push(API_CLIENT + ": names " + lit + " outside the TOOL_POSTS list");   // (comments included)
  if (countOf(code, "toolPost") !== 3 || countOf(code, TOOL_POST_DEF) !== 1 || countOf(code, TOOL_POST_EXPORT) !== 1 || countOf(code, TOOL_GUARD) !== 1)
    problems.push(API_CLIENT + ": toolPost must be defined once, exported once, and check its path and its body before it sends, exactly as written");
  return problems;
}
// the text the generic rules read for a file: api-client.js without its four path lists, the settings service without its seven calls, the practice service without its exact calls, the
// research service without its two
const scanText = (rel, text) => (rel === SETTINGS_SERVICE ? text.replace(SETTINGS_CALL_G, "") : rel === PRACTICE_SERVICE ? text.replace(PRACTICE_CALL_G, "")
  : rel === RESEARCH_SERVICE ? text.replace(RESEARCH_CALL_G, "")
  : rel === API_CLIENT ? text.replace(POST_LIST, "").replace(SETTINGS_LIST, "").replace(PRACTICE_LIST, "").replace(RESEARCH_LIST, "").replace(ASK_LIST, "").replace(TOOL_LIST, "") : text);
const APPROVALS_ROOT = "/api/approvals/";
const ALLOWED_CALL = new RegExp('post\\("(' + APPROVAL_LITERALS.map((x) => x.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&")).join("|") + ')"\\s*[,)]', "g");
const WRAPPER_KEY = "post: function (path, body)";
const NETWORK = /\bfetch\b|XMLHttpRequest|sendBeacon|WebSocket|EventSource|\.submit\s*\(|requestSubmit|<form\b|\bimport\s*\(/;
const NETWORK_HTML = new RegExp(NETWORK.source, "i");
const SCRIPT_TAG = /<script\b[^>]*>/gi, INLINE_HANDLER = /<[a-z!][^>]*[\s\/"']on[a-z]+\s*=/i;
// Replay (stage 8): the Api client has a second, separate frozen list (REPLAY_ACTIONS) for the seven replay sending addresses and an exact read
// pattern; the six-path list above is not touched. The text `replay/api` (and the names replayPost, replayGet, REPLAY_ACTIONS, REPLAY_CREATE)
// may appear only in services/api-client.js and services/replay-service.js, comments included. In the service every replayPost is
// `Api.replayPost(` followed by "/replay/api/trials" or "/replay/api/trial/" + s + "/<action>" with <action> one of the six words.
const REPLAY_SERVICE = "services/replay-service.js";
const REPLAY_FILES = [API_CLIENT, REPLAY_SERVICE];
const REPLAY_NAMES = ["replay/api", "replayPost", "replayGet", "REPLAY_ACTIONS", "REPLAY_CREATE"];
const REPLAY_WORDS = ["step", "order", "auto-stop", "end", "ask", "tool"];
const REPLAY_DEF = /var REPLAY_ACTIONS = Object\.freeze\(\[([^\]]*)\]\);/g;
const REPLAY_CREATE_DEF = 'var REPLAY_CREATE = "/replay/api/trials";';
const REPLAY_CALL = /^Api\.replayPost\(("\/replay\/api\/trials"|"\/replay\/api\/trial\/" \+ s \+ "\/(?:step|order|auto-stop|end|ask|tool)")\s*[,)]/;
const countOf = (text, sub) => text.split(sub).length - 1;
function replayProblems(files) {
  const problems = [];
  for (const rel of Object.keys(files).sort()) {
    if (REPLAY_FILES.includes(rel)) continue;
    for (const name of REPLAY_NAMES) if (files[rel].includes(name)) problems.push(rel + ": names " + name);
  }
  const api = files[API_CLIENT] || "", found = Array.from(api.matchAll(REPLAY_DEF));
  if (found.length !== 1 || countOf(api, "var REPLAY_ACTIONS") !== 1) problems.push(API_CLIENT + ": needs exactly one `var REPLAY_ACTIONS = Object.freeze([...]);` (found " + found.length + ")");
  else {
    const body = found[0][1], lits = LIST_BODY.test(body) ? Array.from(body.matchAll(/"([^"]+)"/g)).map((m) => m[1]) : null;
    if (lits === null || lits.slice().sort().join("|") !== REPLAY_WORDS.slice().sort().join("|")) problems.push(API_CLIENT + ": REPLAY_ACTIONS is not exactly the six allowed words: " + body.trim());
    for (const line of api.replace(REPLAY_DEF, "").split("\n")) {
      if (line.trim().startsWith("//")) continue;
      const re = /REPLAY_ACTIONS/g; let m;
      while ((m = re.exec(line)) !== null) if (!line.slice(re.lastIndex).startsWith(".indexOf(")) problems.push(API_CLIENT + ": REPLAY_ACTIONS used other than as .indexOf(");
    }
  }
  if (countOf(api, "var REPLAY_CREATE") !== 1 || countOf(api, REPLAY_CREATE_DEF) !== 1) problems.push(API_CLIENT + ": needs exactly one " + REPLAY_CREATE_DEF);
  (files[REPLAY_SERVICE] || "").split("\n").forEach((line, i) => {
    if (line.trim().startsWith("//")) return;
    const re = /replayPost/g; let m;
    while ((m = re.exec(line)) !== null) {
      const start = m.index - 4;
      if (!(start >= 0 && REPLAY_CALL.test(line.slice(start)))) problems.push(REPLAY_SERVICE + ":" + (i + 1) + ": replayPost is not one of the seven allowed calls");
    }
  });
  // no bracket access to the replay methods or to Api anywhere under next/ (comment lines aside), and replayGet is a literal dotted call in the service
  for (const rel of Object.keys(files).sort()) {
    if (!rel.endsWith(".js")) continue;
    files[rel].split("\n").forEach((line, i) => {
      if (line.trim().startsWith("//")) return;
      if (/\[\s*["'`]replay|\bApi\s*\[|\bclient\([^)]*\)\s*\[/.test(line)) problems.push(rel + ":" + (i + 1) + ": bracket access to a replay method or to Api");
    });
  }
  (files[REPLAY_SERVICE] || "").split("\n").forEach((line, i) => {
    if (line.trim().startsWith("//")) return;
    const re = /replayGet/g; let m;
    while ((m = re.exec(line)) !== null) if (!/^(?:client\([^)]*\)|Api)\.replayGet\(/.test(line.slice(Math.max(0, line.lastIndexOf(" ", m.index) + 1)))) problems.push(REPLAY_SERVICE + ":" + (i + 1) + ": replayGet is not a dotted call");
  });
  return problems;
}
// Screener (stage 8b): the page only reads. The text `/api/screener` may appear only in services/screener-service.js (and in comment lines of the Api client); there
// the only call is `Api.get("/api/screener?universe=" + key)`, and the file holds none of post(, replayPost, replayGet, fetch. A page file `pages/screener*.js` holds none
// of post(, replayPost, replayGet, Api., fetch, /api/, localStorage, sessionStorage, document.cookie, <form (comments included). No new sending list: POST_PATHS and
// REPLAY_ACTIONS are untouched, and the rules above all still apply.
const SCREENER_SERVICE = "services/screener-service.js";
const SCREENER_ROUTE = "/api/screener";
const SCREENER_CALL_OPEN = 'Api.get("';
const SCREENER_CALL = /Api\.get\("\/api\/screener\?universe=" \+ /;
const SCREENER_PAGE = /^pages\/screener[^/]*\.js$/;
const SCREENER_SERVICE_BANNED = /\bpost\s*\(|replayPost|replayGet|\bfetch\b|\binnerHTML\b|\bouterHTML\b/;
const SCREENER_PAGE_BANNED = /\bpost\s*\(|replayPost|replayGet|\bApi\.|\bfetch\b|\/api\/|localStorage|sessionStorage|document\.cookie|<form/i;
// Round the names rules (review of stage 8b, tasks 1 and 2): only ScreenerService is named, IDEV and window are never indexed by a computed name, IDEV is never copied into a
// variable, no Image, no assignment to the address (location, .href, .src: a download names its blob address with setAttribute; the hash is read through state/address.js).
const SCREENER_PAGE_BANNED_MORE = /\b(?!ScreenerService\b)\w+Service\b|IDEV\s*\[|window\s*\[|\bImage\s*\(|\blocation\s*\.\s*\w+\s*=(?!=)|\blocation\s*=(?!=)|\blocation\s*\.\s*(?:assign|replace)\s*\(|\.href\s*=(?!=)|\.src\s*=(?!=)|=\s*(?:window\s*\.\s*)?IDEV\s*(?:;|,|\)|\n|$)/;
// Round 2 (structure), the same rules as tests/test_next_shell.py: each of the five Screener files holds ONE registration block between two marker lines. Only that block may name
// window or document (it finds the other scripts, and in screener.js builds the page's small frozen `deps` and makes the download). Everything outside it is scanned with
// SCREENER_OUTSIDE (no window, document, win, doc., no bracket access by a text, no createElement, no eval, Function(, import(, open(, pushState, WebSocket, sendBeacon,
// XMLHttpRequest, no aliasing of Api, Base or IDEV, no writes to the address, no src/action/href, ...); the block itself is scanned with SCREENER_INSIDE (no sending word of any kind,
// no bracket access by a text, no element made or attribute set but the exact texts of SCREENER_ALLOWED, each of which must occur exactly once in the one file named).
const SCREENER_BLOCK_BEGIN = "//#region registration", SCREENER_BLOCK_END = "//#endregion registration";
const ci = (w) => w.split("").map((c) => (/[a-z]/i.test(c) ? "[" + c.toLowerCase() + c.toUpperCase() + "]" : c)).join("");
// Final review (the same rules as _REACH in tests/test_next_shell.py): ways to reach the window or Function from an element, an event or a name without writing "window", and ways to send that
// need none of the usual words; banned outside AND inside the block, comments included. Bracket access is allowed only for the pairs listed in tests/screener_scan_brackets.json (per file and place).
const REACH = ["\\bownerDocument\\b", "\\bdefaultView\\b", "\\bgetRootNode\\b", "\\.\\s*view\\b", "\\bconstructor\\b", "\\b(?:top|parent|opener|frames|frameElement)\\b", "\\bwebdriver\\b",
  "\\bset(?:Timeout|Interval)\\s*\\(\\s*(?!function\\b|f\\s*,)", "(?:<\\s*[fF][oO])", "\\b[fF][oO][rR][mM]\\b", "\\bmethod\\b", "(?<![\\w-])method\\s*=", "(?<![\\w-])action\\s*=", "\\benctype\\b",
  "\\bformaction\\b", "\\brequestSubmit\\b", "\\b__proto__\\b", "\\b(?:getPrototypeOf|setPrototypeOf|getOwnPropertyDescriptors?|getOwnPropertyNames|getOwnPropertySymbols|defineProperty|defineProperties|__defineGetter__|__lookupGetter__)\\b"];
const SCREENER_BRACKETS = Object.assign(JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "screener_scan_brackets.json"), "utf8")),
  JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "health_scan_brackets.json"), "utf8")),   // System health's pairs are in their own file
  JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "settings_scan_brackets.json"), "utf8")));   // and so are Settings'
const BRACKET_OPEN = /(\b(?!(?:return|case|in|of|typeof|else|do|void|throw|new|delete|yield|var|let|const)\b)\w+|[)\]])\s*\[/g;
function bracketsOf(code) {   // every bracket access in code as a text with no spaces (`rows[i]`), or null for one that never closes
  const found = []; let m; BRACKET_OPEN.lastIndex = 0;
  while ((m = BRACKET_OPEN.exec(code)) !== null) {
    let depth = 1, j = BRACKET_OPEN.lastIndex;
    while (j < code.length && depth) { depth += code[j] === "[" ? 1 : code[j] === "]" ? -1 : 0; j++; }
    found.push(depth === 0 ? (m[1] + "[" + code.slice(BRACKET_OPEN.lastIndex, j - 1) + "]").replace(/\s+/g, "") : null);
  }
  return found;
}
const BAD_HTML = "<\\s*(?:" + ["img", "script", "iframe", "link", "meta", "object", "embed", "base", "video", "audio", "source", "form"].map(ci).join("|") + ")\\b";
const ATTR_ADDRESS = "(?<![\\w-])(?:href|src|action|formaction|srcset|poster|ping)\\s*=\\s*\\\\?[\"']";
// Fix round B1 (the final review's cases N1 to N8), the same rules as tests/test_next_shell.py: the identifier Api stands nowhere in these files but in the exact allowed texts of a service; no click or
// dispatched event outside the registration block; an element's markup is set only on a variable named el (a service sets none); no address that names another host. Text scans cannot be complete: the
// Content-Security-Policy of /next is the run-time backstop for the named classes.
const HOSTS = ["https?:", "(?<![:\\w/])//[\\w-]+\\.[A-Za-z]", "=\\s*//"];
const FINAL = ["\\bApi\\b", "\\.\\s*click\\s*\\(", "\\bdispatchEvent\\b", "(?<!\\bel)\\.\\s*innerHTML\\b", "\\bouterHTML\\b"].concat(HOSTS);
const SCREENER_OUTSIDE = new RegExp([
  "\\b(?:win|window|document)\\b", "\\bdoc\\s*\\.", "\\bglobalThis\\b", "\\bself\\s*\\.", "\\bReflect\\b", "\\bnavigator\\b", "\\blocation\\b", "\\bhistory\\b", "\\bIDEV\\b",
  "\\brequire\\s*\\(", "\\bimport\\s*\\(", "\\bFunction\\b", "\\beval\\b", "\\bopen\\s*\\(", "\\bpushState\\b", "\\binsertAdjacentHTML\\b", "\\bcreateElement\\s*\\(", "\\bsubmit\\b",
  "WebSocket", "EventSource", "sendBeacon", "XMLHttpRequest", "\\bApp\\s*\\.", "\\bsetAttribute\\s*\\(\\s*[\"'`]?\\s*(?:src|action|href|formaction|srcset|data|poster|ping)(?![\\w-])",
  "(?:=|:|\\(|,|\\breturn|\\?)\\s*(?:Api|Base|IDEV)\\b", "\\bApi\\s*\\[", BAD_HTML, "\\bon[a-z]{3,}\\s*=(?!=)", "\\burl\\s*\\(", ATTR_ADDRESS].concat(REACH, FINAL).join("|"));
const SCREENER_INSIDE = new RegExp([
  "\\bpost\\s*\\(", "replayPost", "replayGet", "\\bApi\\.", "\\bfetch\\b", "/api/", "localStorage", "sessionStorage", "\\bcookie\\b", ci("<form"), "\\bsubmit\\b", "WebSocket",
  "EventSource", "sendBeacon", "XMLHttpRequest", "\\beval\\b", "\\bFunction\\b", "\\bimport\\s*\\(", "\\bpushState\\b", "\\binsertAdjacentHTML\\b", "\\bnavigator\\b", "\\bReflect\\b",
  "\\bglobalThis\\b", "\\bself\\s*\\.", "\\bImage\\s*\\(", "\\bopen\\b", "\\blocation\\b", "(?:=|:|\\(|,|\\breturn|\\?)\\s*(?:Base|IDEV)\\b", "=\\s*window\\s*\\.\\s*IDEV\\s*(?:;|,|\\)|\\n|$)",
  "\\.href\\s*=(?!=)", "\\.src\\s*=(?!=)", "\\bcreateElement\\b", "\\bsetAttribute\\b", "\\bApi\\b", BAD_HTML, "\\bon[a-z]{3,}\\s*=(?!=)", "\\burl\\s*\\(", ATTR_ADDRESS].concat(REACH, HOSTS, ["\\binnerHTML\\b"]).join("|"));
// the exact texts that may stand: file -> [where, text]. Each must occur exactly once in its place ("block" or "outside"); it is taken out before the place is scanned.
const SCREENER_ALLOWED = {
  "pages/screener.js": [["block", 'a = d.createElement("a")'], ["block", 'a.setAttribute("href", url)'], ["block", 'a.setAttribute("download", name)'],
    ["block", "openDrawer: function (options) { return parts.DetailDrawer.open(options); }"], ["block", "hash: function () { return String(w.location.hash); }"]],
  "pages/screener-drawer.js": [["outside", "'<a class=\"sc-open\" href=\"' + F.esc(d.link) + '\">Open stock page</a>'"]],
  [SCREENER_SERVICE]: [["outside", "function create(Base) {"], ["outside", "var Api = clientOf(Base);"], ["outside", 'return Api.get("/api/screener?universe=" + key);'],
    ["outside", 'function clientOf(Base) {\n    if (Base && typeof Base.create === "function") return Base.create({timeoutMs: LIMIT_MS});\n    return Base;\n  }'], ["outside", 'var api = create(link("Api", "./api-client.js"));']]
};
const SCREENER_LINK = /\blink\s*\(\s*("[^"]*"|[^"\s)][^,)]*)\s*,/g;
const SCREENER_LINK_NAMES = ["Format", "Section", "Sparkline", "Address", "ScreenerService", "ScreenerModel", "ScreenerTable", "ScreenerDrawer", "DataTable"];
function screenerBlock(rel, text) {   // [outside, inside, problems]
  const lines = text.split("\n"), at = (mark) => lines.reduce((a, l, i) => (l.trim() === mark ? a.concat([i]) : a), []);
  const begin = at(SCREENER_BLOCK_BEGIN), end = at(SCREENER_BLOCK_END);
  if (begin.length !== 1 || end.length !== 1 || begin[0] >= end[0] || text.split("#region registration").length !== 2 || text.split("#endregion registration").length !== 2) return [text, "", [rel + ": needs exactly one registration block between its two marker lines"]];
  return [lines.slice(0, begin[0]).concat(lines.slice(end[0] + 1)).join("\n"), lines.slice(begin[0] + 1, end[0]).join("\n"), []];
}
function screenerScan(rel, text, linkNames) {
  linkNames = linkNames || SCREENER_LINK_NAMES;
  let [outside, inside, problems] = screenerBlock(rel, text);
  if (problems.length) return problems;
  for (const [where, exact] of SCREENER_ALLOWED[rel] || HEALTH_ALLOWED[rel] || SETTINGS_ALLOWED[rel] || []) {
    const target = where === "outside" ? outside : inside;
    if (target.split(exact).length !== 2) { problems.push(rel + ": the allowed text " + JSON.stringify(exact.slice(0, 40)) + " must stand exactly once " + (where === "outside" ? "outside" : "in") + " the block"); continue; }
    if (where === "outside") outside = outside.split(exact).join(" "); else inside = inside.split(exact).join(" ");
  }
  let m;
  SCREENER_LINK.lastIndex = 0;
  while ((m = SCREENER_LINK.exec(outside)) !== null) if (!linkNames.includes(m[1].replace(/"/g, ""))) problems.push(rel + ": link(" + m[1] + ") is not one of the scripts this file may use");
  if ((m = SCREENER_OUTSIDE.exec(outside))) problems.push(rel + ": outside the registration block it names " + JSON.stringify(m[0]));
  if ((m = SCREENER_INSIDE.exec(inside))) problems.push(rel + ": the registration block names " + JSON.stringify(m[0]));
  for (const [place, code] of [["outside", outside], ["block", inside]]) {
    const listed = ((SCREENER_BRACKETS[rel] || {})[place]) || [];
    for (const b of bracketsOf(code)) if (b === null || !listed.includes(b)) problems.push(rel + ": " + (place === "outside" ? "outside the registration block" : "in the registration block") + " the bracket access " + JSON.stringify(b) + " is not one of the listed pairs");
  }
  return problems;
}
function screenerProblems(files) {
  const problems = [];
  for (const rel of Object.keys(files).sort()) {
    const text = files[rel];
    text.split("\n").forEach((line, i) => {
      if (!line.includes(SCREENER_ROUTE) || rel === SCREENER_SERVICE) return;
      if (rel === API_CLIENT && line.trim().startsWith("//")) return;
      problems.push(rel + ":" + (i + 1) + ": names " + SCREENER_ROUTE + " outside the screener service");
    });
    if (SCREENER_PAGE.test(rel)) {
      const m = SCREENER_PAGE_BANNED.exec(text) || SCREENER_PAGE_BANNED_MORE.exec(screenerBlock(rel, text)[0]);
      if (m) problems.push(rel + ": a screener page file names " + m[0]);
      problems.push(...screenerScan(rel, text));
    }
  }
  const svc = files[SCREENER_SERVICE];
  if (svc === undefined) return problems.concat([SCREENER_SERVICE + ": missing"]);
  problems.push(...screenerScan(SCREENER_SERVICE, svc));
  const banned = SCREENER_SERVICE_BANNED.exec(svc);
  if (banned) problems.push(SCREENER_SERVICE + ": names " + banned[0]);
  let calls = 0;
  svc.split("\n").forEach((line, i) => {
    const re = /\bApi\s*\.\s*(\w+)/g; let m;
    while ((m = re.exec(line)) !== null) {
      const call = SCREENER_CALL.exec(line.slice(m.index));
      if (m[1] !== "get" || call === null || call.index !== 0) problems.push(SCREENER_SERVICE + ":" + (i + 1) + ': an Api call that is not Api.get("/api/screener?universe=" + ');
      else calls++;
    }
    let at = -1;
    while ((at = line.indexOf(SCREENER_ROUTE, at + 1)) >= 0) {
      const call = SCREENER_CALL.exec(line);
      if (call === null || call.index + SCREENER_CALL_OPEN.length !== at) problems.push(SCREENER_SERVICE + ":" + (i + 1) + ": the screener route is not the one read");
    }
  });
  if (calls !== 1) problems.push(SCREENER_SERVICE + ": needs exactly one Api.get call (found " + calls + ")");
  return problems;
}
// System health (stage 9, part B), the same rules as tests/test_next_shell.py: the page only reads. Its service makes exactly four calls, each Api.get("<path>") with one of the four literal
// paths, once, and holds none of post(, settingsPost, replayPost, replayGet, fetch. A page file pages/health*.js holds none of post(, settingsPost, replayPost, replayGet, Api., fetch, /api/,
// localStorage, sessionStorage, document.cookie, <form, <iframe (comments included), names no service but HealthService, and goes through the Screener's long scan (one registration block ...).
const HEALTH_SERVICE = "services/health-service.js";
const HEALTH_PATHS = ["/api/health", "/api/freshness", "/api/integration", "/api/approvals"];
const HEALTH_CALL = /Api\.get\("(\/api\/health|\/api\/freshness|\/api\/integration|\/api\/approvals)"\)/;
const HEALTH_PAGE = /^pages\/health[^/]*\.js$/;
const HEALTH_SERVICE_BANNED = /\bpost\s*\(|settingsPost|replayPost|replayGet|\bfetch\b|\bImage\s*\(|\.href\s*=(?!=)|\.src\s*=(?!=)|\binnerHTML\b|\bouterHTML\b/;
const HEALTH_PAGE_BANNED = /\bpost\s*\(|settingsPost|replayPost|replayGet|\bApi\.|\bfetch\b|\/api\/|localStorage|sessionStorage|document\.cookie|<form|<iframe/i;
const HEALTH_PAGE_BANNED_MORE = new RegExp(SCREENER_PAGE_BANNED_MORE.source.replace("(?!ScreenerService\\b)", "(?!HealthService\\b)"));
const HEALTH_LINK_NAMES = ["Format", "Section", "Address", "HealthService", "HealthModel", "HealthView"];
const HEALTH_ALLOWED = {
  [HEALTH_SERVICE]: [["outside", "function create(Api) {"]].concat(HEALTH_PATHS.map((p) => ["outside", 'return Api.get("' + p + '");']), [["outside", 'var api = create(link("Api", "./api-client.js"));']])
};
function healthProblems(files) {
  const problems = [];
  for (const rel of Object.keys(files).sort()) {
    if (!HEALTH_PAGE.test(rel)) continue;
    const text = files[rel], m = HEALTH_PAGE_BANNED.exec(text) || HEALTH_PAGE_BANNED_MORE.exec(screenerBlock(rel, text)[0]);
    if (m) problems.push(rel + ": a health page file names " + m[0]);
    problems.push(...screenerScan(rel, text, HEALTH_LINK_NAMES));
  }
  const svc = files[HEALTH_SERVICE];
  if (svc === undefined) return problems.concat([HEALTH_SERVICE + ": missing"]);
  problems.push(...screenerScan(HEALTH_SERVICE, svc, HEALTH_LINK_NAMES));
  const banned = HEALTH_SERVICE_BANNED.exec(svc);
  if (banned) problems.push(HEALTH_SERVICE + ": names " + banned[0]);
  const seen = [];
  svc.split("\n").forEach((line, i) => {
    const re = /\bApi\s*\.\s*(\w+)/g; let m;
    while ((m = re.exec(line)) !== null) {
      const call = HEALTH_CALL.exec(line.slice(m.index));
      if (m[1] !== "get" || call === null || call.index !== 0) problems.push(HEALTH_SERVICE + ":" + (i + 1) + ': an Api call that is not Api.get("<one of the four paths>")');
      else seen.push(call[1]);
    }
    if (line.replace(new RegExp(HEALTH_CALL.source, "g"), "").includes("/api/")) problems.push(HEALTH_SERVICE + ":" + (i + 1) + ": names an address other than as one of the four reads");
  });
  if (JSON.stringify(seen.slice().sort()) !== JSON.stringify(HEALTH_PATHS.slice().sort())) problems.push(HEALTH_SERVICE + ": needs exactly one Api.get of each of the four paths (found " + JSON.stringify(seen.slice().sort()) + ")");
  return problems;
}
// files: {relative path: text}. Returns a list of problems (empty when the shell sends only what it may).
// Settings (stage 9, part C), the same rules as tests/test_next_shell.py: the third frozen list of sending addresses. The Api client holds one frozen SETTINGS_POSTS of exactly the seven paths, used only as
// .indexOf(; settingsPost, SETTINGS_POSTS and the seven paths are named in no file but the Api client and services/settings-service.js (comments included); in the service every Api call is
// Api.settingsPost("<one of the seven>", body), each once, and nothing in it reads or names another address; SettingsService is named only in the service, pages/settings*.js and pages/health.js;
// a settings page file holds none of post(, settingsPost, replayPost, replayGet, Api., fetch, /api/, storage, <form, <iframe, names no service but SettingsService, goes through the long scan, and writes
// a typed word only as the `typed:` option of a dialog; the four typed words are written once each, as the service's four constants; no Settings file names the real-orders setting.
const SETTINGS_PAGE = /^pages\/settings[^/]*\.js$/;
const SETTINGS_CALL_SRC = 'Api\\.settingsPost\\("(' + SETTINGS_PATHS.map((x) => x.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&")).join("|") + ')", body\\)';
const SETTINGS_CALL = new RegExp("^" + SETTINGS_CALL_SRC), SETTINGS_CALL_G = new RegExp(SETTINGS_CALL_SRC, "g");
const SETTINGS_SERVICE_BANNED = /\bpost\s*\(|replayPost|replayGet|\bfetch\b|\bImage\s*\(|\.href\s*=(?!=)|\.src\s*=(?!=)|\binnerHTML\b|\bouterHTML\b|\.\s*(?:then|catch|finally)\s*\(|["']\s*\+\s*["']/;
const SETTINGS_PAGE_BANNED = /\bpost\s*\(|settingsPost|replayPost|replayGet|\bApi\.|\bfetch\b|\/api\/|localStorage|sessionStorage|document\.cookie|<form|<iframe|ApprovalsService|\.\s*(?:approve|review|reject)\s*\(/i;
const SETTINGS_PAGE_BANNED_MORE = new RegExp(SCREENER_PAGE_BANNED_MORE.source.replace("(?!ScreenerService\\b)", "(?!SettingsService\\b)"));
const SETTINGS_LINK_NAMES = ["Format", "Section", "Address", "ConfirmationDialog", "SettingsService", "SettingsModel", "SettingsView", "SettingsOrders", "SettingsSafeguards", "SettingsGeneral", "SettingsTools"];
const SETTINGS_NAMES = ["settingsPost", "SETTINGS_POSTS"].concat(SETTINGS_PATHS);
const SETTINGS_REAL_ORDERS = /groww_live_orders/i;
const SETTINGS_WORDS_LINE = 'var WORD_REAL = "REAL", WORD_OFF = "OFF", WORD_ENABLE = "ENABLE", WORD_RAISE = "RAISE";';
const SETTINGS_NAME_OK = /^(?:services\/settings-service\.js|pages\/settings[^/]*\.js|pages\/health\.js)$/;
const settingsWords = (text) => Array.from(text.matchAll(/(["'])(REAL|OFF|ENABLE|RAISE)\1/g));
const SETTINGS_ALLOWED = {
  "pages/settings.js": [["block", "ask: function (options) { return parts.Dialog.open(options); }"]],
  [SETTINGS_SERVICE]: [["outside", "function create(Base) {"], ["outside", "var Api = Base;"], ["outside", "var Slow = clientOf(Base);"],
    ["outside", 'function sendPreview(Api, body) { return Api.settingsPost("/api/digest/preview", body); }']]
    .concat(SETTINGS_PATHS.filter((p) => p !== "/api/digest/preview").map((p) => ["outside", 'return Api.settingsPost("' + p + '", body);']),
      [["outside", 'function clientOf(Base) {\n    if (Base && typeof Base.create === "function") return Base.create({timeoutMs: LIMIT_MS});\n    return Base;\n  }'], ["outside", 'var api = create(link("Api", "./api-client.js"));']])
};
const SETTINGS_CASES = JSON.parse(require("fs").readFileSync(path.join(__dirname, "settings_scan_cases.json"), "utf8"));
function settingsProblems(files) {
  const problems = [];
  for (const rel of Object.keys(files).sort()) {
    const text = files[rel];
    // (the practice service may write the one path the two lists share, and only as its exact call: the Practice section)
    if (!SETTINGS_FILES.includes(rel)) for (const name of SETTINGS_NAMES) if (text.includes(name) && !(rel === PRACTICE_SERVICE && PRACTICE_PATHS.includes(name))) problems.push(rel + ": names " + name);
    if (!SETTINGS_NAME_OK.test(rel) && text.includes("SettingsService")) problems.push(rel + ": names SettingsService");
    if (rel === SETTINGS_SERVICE || SETTINGS_PAGE.test(rel)) { const m = SETTINGS_REAL_ORDERS.exec(text); if (m) problems.push(rel + ": names " + m[0]); }
    if (SETTINGS_PAGE.test(rel)) {
      const m = SETTINGS_PAGE_BANNED.exec(text) || SETTINGS_PAGE_BANNED_MORE.exec(screenerBlock(rel, text)[0]);
      if (m) problems.push(rel + ": a settings page file names " + m[0]);
      problems.push(...screenerScan(rel, text, SETTINGS_LINK_NAMES));
      text.split("\n").forEach((line, i) => {   // a typed word is written only as the `typed:` option of a dialog
        for (const w of settingsWords(line)) if (!/\btyped\s*:\s*$/.test(line.slice(0, w.index))) problems.push(rel + ":" + (i + 1) + ": the word " + w[2] + " outside a `typed:` option");
      });
    }
  }
  const svc = files[SETTINGS_SERVICE];
  if (svc === undefined) return problems.concat([SETTINGS_SERVICE + ": missing"]);
  problems.push(...screenerScan(SETTINGS_SERVICE, svc, []));
  const banned = SETTINGS_SERVICE_BANNED.exec(svc);
  if (banned) problems.push(SETTINGS_SERVICE + ": names " + banned[0]);
  const seen = [];
  svc.split("\n").forEach((line, i) => {   // (every line, comment lines included)
    const re = /\bApi\s*\.\s*(\w+)/g; let m;
    while ((m = re.exec(line)) !== null) {
      const call = SETTINGS_CALL.exec(line.slice(m.index));
      if (m[1] !== "settingsPost" || call === null) problems.push(SETTINGS_SERVICE + ":" + (i + 1) + ': an Api call that is not Api.settingsPost("<one of the seven>", body)');
      else seen.push(call[1]);
    }
    const sp = /settingsPost/g;
    while ((m = sp.exec(line)) !== null) if (!(line.slice(Math.max(m.index - 4, 0), m.index) === "Api." && SETTINGS_CALL.test(line.slice(m.index - 4)))) problems.push(SETTINGS_SERVICE + ":" + (i + 1) + ": settingsPost is not one of the seven allowed calls");
    if (line.replace(SETTINGS_CALL_G, "").includes("/api/")) problems.push(SETTINGS_SERVICE + ":" + (i + 1) + ": names an address other than as one of the seven calls");
  });
  if (JSON.stringify(seen.slice().sort()) !== JSON.stringify(SETTINGS_PATHS.slice().sort())) problems.push(SETTINGS_SERVICE + ": needs exactly one Api.settingsPost of each of the seven paths (found " + JSON.stringify(seen.slice().sort()) + ")");
  if (JSON.stringify(settingsWords(svc).map((w) => w[2]).sort()) !== JSON.stringify(["ENABLE", "OFF", "RAISE", "REAL"]) || countOf(svc, SETTINGS_WORDS_LINE) !== 1) problems.push(SETTINGS_SERVICE + ": the four typed words must each be written once, as the four constants");
  return problems;
}
// Practice (stage 9b, part 1), the same rules as tests/test_next_shell.py: the fourth frozen list of sending addresses (the client's own rules: practiceListProblems above). Under next/, comments
// included: the text /demo stands in no file but the Api client (and there once); PRACTICE_POSTS and PRACTICE_BASE are named in no file but the client; practicePost and practiceGet in no file but
// the client and services/practice-service.js; the names of the nine in no file but those two (bannedIn). In the service (a later task writes it; its rules are proved here with
// tests/practice_scan_cases.json on a stub) every practicePost is Api.practicePost("<one of the nine>", , every practiceGet is Api.practiceGet("/api/<a lower-case letter>..., once the exact
// sending calls are taken out no line names a banned address, and no line holds a backtick or an escaped letter.
const PRACTICE_CALL_SRC = 'Api\\.practicePost\\("(' + PRACTICE_PATHS.map((x) => x.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&")).join("|") + ')", ';
const PRACTICE_CALL = new RegExp("^" + PRACTICE_CALL_SRC), PRACTICE_CALL_G = new RegExp(PRACTICE_CALL_SRC, "g");
const PRACTICE_READ = /^Api\.practiceGet\("\/api\/[a-z]/;
const PRACTICE_CLIENT_NAMES = ["PRACTICE_POSTS", "PRACTICE_BASE"], PRACTICE_NAMES = ["practicePost", "practiceGet"];
const PRACTICE_CASES = JSON.parse(require("fs").readFileSync(path.join(__dirname, "practice_scan_cases.json"), "utf8"));   // [name, target, one line added, the rule it must fail on (null: it must pass)]
const PRACTICE_STUB = ['(function () {', '  "use strict";', '  function create(Api) {', '    return Object.freeze({']
  .concat(PRACTICE_PATHS.map((p, i) => '      send' + (i + 1) + ': function (body) { return Api.practicePost("' + p + '", body); },'),
    ['      state: function () { return Api.practiceGet("/api/state"); }', '    });', '  }', '  if (typeof module !== "undefined" && module.exports) module.exports = {create: create};', '})();', '']).join("\n");
function practiceProblems(files) {
  const problems = [];
  for (const rel of Object.keys(files).sort()) {
    const text = files[rel];
    if (rel !== API_CLIENT) {
      if (text.includes("/demo")) problems.push(rel + ": names /demo");
      for (const name of PRACTICE_CLIENT_NAMES) if (text.includes(name)) problems.push(rel + ": names " + name);
    }
    if (!PRACTICE_FILES.includes(rel)) for (const name of PRACTICE_NAMES) if (text.includes(name)) problems.push(rel + ": names " + name);
  }
  const svc = files[PRACTICE_SERVICE];
  if (svc === undefined) return problems;   // not written yet: nothing under next/ can name a practice address at all
  svc.split("\n").forEach((line, i) => {   // (every line, comment lines included)
    if (HARD_ANY.test(line)) problems.push(PRACTICE_SERVICE + ":" + (i + 1) + ": a backtick or an escaped letter");
    let m; const sends = /practicePost/g, reads = /practiceGet/g;
    while ((m = sends.exec(line)) !== null) if (!(line.slice(Math.max(m.index - 4, 0), m.index) === "Api." && PRACTICE_CALL.test(line.slice(m.index - 4)))) problems.push(PRACTICE_SERVICE + ":" + (i + 1) + ": practicePost is not one of the nine allowed calls");
    while ((m = reads.exec(line)) !== null) if (!(line.slice(Math.max(m.index - 4, 0), m.index) === "Api." && PRACTICE_READ.test(line.slice(m.index - 4)))) problems.push(PRACTICE_SERVICE + ":" + (i + 1) + ": practiceGet is not a read of a literal /api/ address");
    for (const b of bannedIn(line.replace(PRACTICE_CALL_G, ""), "")) if (b !== "a route built from pieces") problems.push(PRACTICE_SERVICE + ":" + (i + 1) + ": names " + b + " other than as one of the nine calls");
  });
  return problems;
}
// Research (stage 9b, part 2), the same rules as tests/test_next_shell.py: RESEARCH_POSTS, okResearchPost and indexOfBody are named in no file but the Api client; researchPost in no file but
// the client and services/research-service.js; in the service the two paths are written only as Api.researchPost("<one of the two>", {index: index}), each exactly once, and no line holds a
// backtick or an escaped letter; the two reads of this part ("/api/size", "/api/costs", read like "/api/order") are named in no file outside services/.
const RESEARCH_CALL_SRC = 'Api\\.researchPost\\("(' + RESEARCH_PATHS.map((x) => x.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&")).join("|") + ')", \\{index: index\\}\\)';
const RESEARCH_CALL = new RegExp("^" + RESEARCH_CALL_SRC), RESEARCH_CALL_G = new RegExp(RESEARCH_CALL_SRC, "g");
const RESEARCH_CLIENT_NAMES = ["RESEARCH_POSTS", "okResearchPost", "indexOfBody"];
const TOOL_READS = /\/api\/(?:size|costs)(?![A-Za-z0-9_\-])/;
// (stage 9b, part 4) the reads of a stock are named by services alone too: no page, model or shell script names one, comments included
const STOCK_READS = /\/api\/(?:stock|candles|search|lookup|announcements|news|my-portfolio)(?![A-Za-z0-9_\-])/;
const RESEARCH_CASES = JSON.parse(require("fs").readFileSync(path.join(__dirname, "research_scan_cases.json"), "utf8"));   // [name, target, one line added, the rule it must fail on (null: it must pass)]
function researchProblems(files) {
  const problems = [];
  for (const rel of Object.keys(files).sort()) {
    const text = files[rel];
    if (rel !== API_CLIENT) for (const name of RESEARCH_CLIENT_NAMES) if (text.includes(name)) problems.push(rel + ": names " + name);
    if (!RESEARCH_FILES.includes(rel) && text.includes("researchPost")) problems.push(rel + ": names researchPost");
    if (!rel.startsWith("services/")) { for (const reads of [TOOL_READS, STOCK_READS]) { const m = reads.exec(text); if (m) problems.push(rel + ": names " + m[0] + " outside the services"); } }
  }
  const svc = files[RESEARCH_SERVICE];
  if (svc === undefined) return problems.concat([RESEARCH_SERVICE + ": missing"]);
  const seen = [];
  svc.split("\n").forEach((line, i) => {   // (every line, comment lines included)
    if (HARD_ANY.test(line)) problems.push(RESEARCH_SERVICE + ":" + (i + 1) + ": a backtick or an escaped letter");
    let m; const sends = /researchPost/g;
    while ((m = sends.exec(line)) !== null) {
      const call = line.slice(Math.max(m.index - 4, 0), m.index) === "Api." ? RESEARCH_CALL.exec(line.slice(m.index - 4)) : null;
      if (call === null) problems.push(RESEARCH_SERVICE + ":" + (i + 1) + ": researchPost is not one of the two allowed calls"); else seen.push(call[1]);
    }
    const left = line.replace(RESEARCH_CALL_G, "");
    for (const lit of RESEARCH_PATHS) if (left.includes(lit)) problems.push(RESEARCH_SERVICE + ":" + (i + 1) + ": names " + lit + " other than as one of the two calls");
  });
  if (seen.join("|") !== RESEARCH_PATHS.join("|")) problems.push(RESEARCH_SERVICE + ": needs exactly one Api.researchPost of each of the two paths (found " + seen.join(", ") + ")");
  return problems;
}
// Ask (stage 9b, part 3), the same rules as tests/test_next_shell.py: ASK_POSTS and askBody are named in no file but the Api client; askPost in no file but the client and
// services/ask-service.js; the path in no file but the client (bannedIn). In the service askPost stands once, as Api.askPost(text, ticker, practice) inside the one line of ASK_CALL_LINE, and
// Api is the shell's client or one it made with another time limit (ASK_CLIENT_LINE, once); the service uses no other sending method, and no line of it holds a backtick or an escaped
// letter. The read this part adds, today's news, is named in no file outside services/.
const ASK_CALL = "Api.askPost(text, ticker, practice)";
const ASK_CALL_LINE = "ask: function (text, ticker, practice) { return Api.askPost(text, ticker, practice); },";
const ASK_CLIENT_LINE = "var Api = own ? client.create({timeoutMs: ASK_TIMEOUT_MS}) : client;";
const ASK_CLIENT_NAMES = ["ASK_POSTS", "askBody"];
const ASK_OTHER_SENDS = /\b(?:post|toolPost|settingsPost|practicePost|practiceGet|replayPost|replayGet|researchPost)\b/;
const NEWS_TODAY = "/api/news/today";
const ASK_CASES = JSON.parse(require("fs").readFileSync(path.join(__dirname, "ask_scan_cases.json"), "utf8"));   // [name, target, one line added, the rule it must fail on (null: it must pass)]
function askProblems(files) {
  const problems = [];
  for (const rel of Object.keys(files).sort()) {
    const text = files[rel];
    if (rel !== API_CLIENT) for (const name of ASK_CLIENT_NAMES) if (text.includes(name)) problems.push(rel + ": names " + name);
    if (rel !== API_CLIENT && rel !== ASK_SERVICE && text.includes("askPost")) problems.push(rel + ": names askPost");
    if (!rel.startsWith("services/") && text.includes(NEWS_TODAY)) problems.push(rel + ": names " + NEWS_TODAY + " outside the services");
  }
  const svc = files[ASK_SERVICE];
  if (svc === undefined) return problems.concat([ASK_SERVICE + ": missing"]);
  svc.split("\n").forEach((line, i) => {   // (every line, comment lines included)
    if (HARD_ANY.test(line)) problems.push(ASK_SERVICE + ":" + (i + 1) + ": a backtick or an escaped letter");
    let m; const sends = /askPost/g;
    while ((m = sends.exec(line)) !== null) if (m.index < 4 || !line.startsWith(ASK_CALL, m.index - 4)) problems.push(ASK_SERVICE + ":" + (i + 1) + ": askPost is not the one allowed call");
    if (ASK_OTHER_SENDS.test(line)) problems.push(ASK_SERVICE + ":" + (i + 1) + ": the question service uses another sending method of the client");
    if (/\bApi\s*=/.test(line) && line.trim() !== ASK_CLIENT_LINE) problems.push(ASK_SERVICE + ":" + (i + 1) + ": Api is set other than on its one line");
  });
  if (countOf(svc, "askPost") !== 1 || countOf(svc, ASK_CALL_LINE) !== 1 || countOf(svc, ASK_CLIENT_LINE) !== 1)
    problems.push(ASK_SERVICE + ": needs exactly one Api.askPost(text, ticker, practice), in its one line, on the shell's own client");
  return problems;
}
// The research tools (stage 9c), the same rules as tests/test_next_shell.py: the client's own names of the list in no file but the client; toolPost in no file but the client and
// services/strategy-service.js, there only as Api.toolPost("<one of the four>", choices), each once; the four service calls that start a run named by pages/strategy-run.js alone.
const TOOL_CALL = /Api\.toolPost\("(\/api\/(?:screen|factor-backtest|signal-lab|backtest))", choices\)/g;
const TOOL_CLIENT_NAMES = ["TOOL_POSTS", "TOOL_FIELDS", "TOOL_LISTS", "okToolPost", "toolBody"], TOOL_STARTS = ["runScreen", "runFactorBacktest", "runSignalLab", "runDeals"], TOOL_PAGE = "pages/strategy-run.js";
function toolProblems(files) {
  const problems = [];
  for (const rel of Object.keys(files).sort()) {
    if (rel !== API_CLIENT) for (const name of TOOL_CLIENT_NAMES) if (files[rel].includes(name)) problems.push(rel + ": names " + name);
    if (!TOOL_FILES.includes(rel) && files[rel].includes("toolPost")) problems.push(rel + ": names toolPost");
    if (rel !== TOOL_SERVICE && rel !== TOOL_PAGE) for (const name of TOOL_STARTS) if (files[rel].includes(name)) problems.push(rel + ": names " + name);
  }
  const svc = files[TOOL_SERVICE];
  if (svc === undefined) return problems.concat([TOOL_SERVICE + ": missing"]);
  const left = svc.replace(TOOL_CALL, "");
  if (HARD_ANY.test(svc)) problems.push(TOOL_SERVICE + ": a backtick or an escaped letter");
  if (Array.from(svc.matchAll(TOOL_CALL)).map((m) => m[1]).join("|") !== TOOL_PATHS.join("|") || left.includes("toolPost")) problems.push(TOOL_SERVICE + ": toolPost is not exactly the four allowed calls");
  if (/\b(?:post|settingsPost|practicePost|practiceGet|replayPost|replayGet|researchPost|askPost)\b/.test(svc)) problems.push(TOOL_SERVICE + ": the strategy service uses another sending method of the client");
  for (const lit of TOOL_PATHS) if (namesTool(left, lit)) problems.push(TOOL_SERVICE + ": names " + lit + " other than as one of the four calls");
  return problems;
}
// Sound (stage 9b, part 3, calls P9 and P10), the same rules as tests/test_next_shell.py: in EVERY file under next/ (comments included, any letter case) no name of the browser's recording,
// audio-processing or socket interfaces; and the two speech interfaces the voice part uses in no file but pages/voice.js (task 7).
const SOUND_BANNED = /getUserMedia|MediaRecorder|AudioContext|mediaDevices|WebSocket|MediaStream|AudioWorklet|RTCPeerConnection|createMediaStreamSource|ScriptProcessor/i;
const VOICE_NAMES = /speech\s*recognition|speech\s*synthesis|speech\s*grammar/i;
const VOICE_FILE = "pages/voice.js";
function soundProblems(files) {
  const problems = [];
  for (const rel of Object.keys(files).sort()) {
    files[rel].split("\n").forEach((line, i) => {
      let m = SOUND_BANNED.exec(line);
      if (m) problems.push(rel + ":" + (i + 1) + ": names the sound interface " + m[0]);
      if (rel !== VOICE_FILE && (m = VOICE_NAMES.exec(line))) problems.push(rel + ":" + (i + 1) + ": names the speech interface " + m[0] + " outside " + VOICE_FILE);
    });
  }
  return problems;
}
// Review of tasks 9 and 10 (the same rules as tests/test_next_shell.py): text scans cannot be complete, so these close the bypasses the review found, in the two services and in every page file
// of the Screener and of System health, on EVERY line (comment lines included): no backtick, no backslash-u or backslash-x escape; services: no arguments, spread or rest, Object enumeration,
// Array.from, .find( or .filter(; pages: no arguments, spread, Object enumeration, Object.assign onto a linked script, and inside the registration block the word IDEV only on exact lines.
const HARD_SERVICE = /^services\/(?:screener|health|settings|practice|ask)-service\.js$/, HARD_PAGE = /^pages\/(?:screener|health|settings)[^/]*\.js$/;
const HARD_ANY = /`|\\[ux][0-9A-Fa-f{]/;
const HARD_SERVICE_BANNED = /\barguments\b|\.\.\.|\bObject\s*\.\s*(?:values|entries|assign|keys|getOwnPropertyNames|getOwnPropertyDescriptors?)\b|\bArray\s*\.\s*from\b|\.\s*(?:find|findIndex|filter)\s*\(/;
const HARD_PAGE_BANNED = /\barguments\b|\.\.\.|\bObject\s*\.\s*(?:values|entries|getOwnPropertyNames|getOwnPropertyDescriptors?)\b|\bObject\s*\.\s*assign\s*\(\s*link\b/;
const HARD_IDEV_LINES = new Set([
  'function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }',
  'function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }',
  'function publish(api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ScreenerPage = api; } }',
  'function publish(api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.HealthPage = api; } }',
  'if (typeof window === "undefined" || !window.IDEV || !NEEDED.every(function (n) { return !!window.IDEV[n]; })) return;',
  'window.IDEV.App.register("screener", create(browserDeps(window, document, {Screener: window.IDEV.ScreenerService, Model: window.IDEV.ScreenerModel, Loader: window.IDEV.Loader,',
  'Address: window.IDEV.Address, DetailDrawer: window.IDEV.DetailDrawer, App: window.IDEV.App})));',
  'window.IDEV.App.register("health", create(browserDeps(window, document, {Health: window.IDEV.HealthService, Model: window.IDEV.HealthModel, Loader: window.IDEV.Loader, App: window.IDEV.App,',
  'Settings: window.IDEV.SettingsPage, Address: window.IDEV.Address})));',
  'function publish(api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.SettingsPage = api; } }',
  'return create(browserDeps(window, document, {Settings: window.IDEV.SettingsService, Model: window.IDEV.SettingsModel, Loader: window.IDEV.Loader, Health: window.IDEV.HealthService,',
  'Dialog: window.IDEV.ConfirmationDialog, Toast: window.IDEV.Toast, App: window.IDEV.App}));'
]);
function hardProblems(files) {
  const problems = [];
  for (const rel of Object.keys(files).sort()) {
    const service = HARD_SERVICE.test(rel), page = HARD_PAGE.test(rel);
    if (!service && !page) continue;
    const text = files[rel], banned = service ? HARD_SERVICE_BANNED : HARD_PAGE_BANNED;
    text.split("\n").forEach((line, i) => { for (const m of [HARD_ANY.exec(line), banned.exec(line)]) if (m) problems.push(rel + ":" + (i + 1) + ": names " + JSON.stringify(m[0])); });
    if (page) for (const line of screenerBlock(rel, text)[1].split("\n")) if (line.includes("IDEV") && !HARD_IDEV_LINES.has(line.trim())) problems.push(rel + ": the registration block names IDEV in a line that is not one of the exact allowed lines: " + line.trim().slice(0, 70));
  }
  return problems;
}
function postProblems(files) {
  const problems = [];
  for (const rel of Object.keys(files).sort()) {
    const raw = files[rel];
    for (const b of bannedIn(raw, rel)) problems.push(rel + ": names " + b);   // read on the whole file, the lists included
    let text = raw;
    if (rel === API_CLIENT) { const r = apiListProblems(raw); problems.push(...r.problems); text = r.rest; }
    if (rel.endsWith(".html")) {   // the same network rule as the scripts, and no script of its own and no inline handler
      raw.split("\n").forEach((line, i) => { if (NETWORK_HTML.test(line)) problems.push(rel + ":" + (i + 1) + ": a network call or form in html"); });
      for (const t of raw.match(SCRIPT_TAG) || []) if (!/\bsrc\s*=/i.test(t)) problems.push(rel + ": a <script> without src");
      if (INLINE_HANDLER.test(raw)) problems.push(rel + ": an on<event>= attribute");
    }
    if (rel === SETTINGS_SERVICE) text = scanText(rel, raw);   // its seven calls are rules of the Settings section; what is left once they are taken out must not name the approvals root
    if (text.includes(APPROVALS_ROOT)) {
      if (rel !== APPROVALS) problems.push(rel + ": names " + APPROVALS_ROOT);
      else text.split("\n").forEach((line, i) => {   // what is left once the three allowed calls are taken out must not name it
        const left = line.trim().startsWith("//") ? line : line.replace(ALLOWED_CALL, "");
        if (left.includes(APPROVALS_ROOT)) problems.push(rel + ":" + (i + 1) + ": names " + APPROVALS_ROOT + " other than as one of its three calls");
      });
    }
    if (!rel.endsWith(".js") || rel === API_CLIENT) continue;
    const allowed = POST_ALLOW[rel] || [];
    text.split("\n").forEach((line, i) => {
      if (NETWORK.test(line)) problems.push(rel + ":" + (i + 1) + ": a network call outside the Api client");
      if (line.trim().startsWith("//")) return;
      const re = /\bpost\b/g;
      let m;
      while ((m = re.exec(line)) !== null) {
        const rest = line.slice(m.index), lit = /^post\("([^"\\]+)"\s*[,)]/.exec(rest);
        if (lit && allowed.includes(lit[1])) continue;
        if (rel === "app.js" && rest.startsWith(WRAPPER_KEY)) continue;
        problems.push(rel + ":" + (i + 1) + ": `post` is not a call with an allowed literal path");
      }
    });
  }
  return problems.concat(replayProblems(files), screenerProblems(files), healthProblems(files), settingsProblems(files), practiceProblems(files), researchProblems(files), askProblems(files), toolProblems(files), soundProblems(files), hardProblems(files));
}
function postLiterals(text) {
  const out = new Set(), re = /\bpost\("([^"\\]+)"/g; let m;
  for (const line of text.split("\n")) if (!line.trim().startsWith("//")) { re.lastIndex = 0; while ((m = re.exec(line)) !== null) out.add(m[1]); }
  return Array.from(out).sort();
}
function nextFiles() {
  const fs = require("fs");
  const walk = (d) => fs.readdirSync(d, {withFileTypes: true}).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const files = {};
  for (const f of walk(A_DIR).filter((f) => /\.(js|html|css)$/.test(f))) files[path.relative(A_DIR, f).split(path.sep).join("/")] = fs.readFileSync(f, "utf8");
  return files;
}
check("source scan: the only POST literals under next/ are the allow-list, per file", () => {
  const files = nextFiles();
  assert.deepStrictEqual(postProblems(files), []);
  assert.deepStrictEqual(postLiterals(files["app.js"]), ["/api/kill-switch"]);
  assert.deepStrictEqual(postLiterals(files["services/portfolio-service.js"]), ["/api/groww-report", "/api/groww/refresh"]);
  assert.deepStrictEqual(postLiterals(files[APPROVALS]), APPROVAL_LITERALS.slice().sort());
  assert.deepStrictEqual(APPROVAL_LITERALS.map((l) => files[APPROVALS].split('post("' + l + '"').length - 1), [1, 1, 1]);   // one call each
  assert.deepStrictEqual(Object.keys(files).filter((k) => scanText(k, files[k]).includes(APPROVALS_ROOT)), [APPROVALS]);
  assert.deepStrictEqual(Object.keys(files).filter((k) => bannedIn(files[k], k).length > 0), []);
  // the six paths: each once, in the one frozen list of the Api client, and the list holds exactly them
  assert.deepStrictEqual(apiListProblems(files[API_CLIENT]).problems, []);
  assert.deepStrictEqual(POST_PATHS.map((l) => files[API_CLIENT].split('"' + l + '"').length - 1), [1, 1, 1, 1, 1, 1]);
  assert.ok(files["index.html"] && Object.keys(files).some((k) => k.endsWith(".html")));
  assert.ok(Object.keys(files).filter((r) => r.endsWith(".js")).length >= 20);   // the scan really walked the tree
});
check("source scan: the kill-switch route is named in app.js alone, and there is no browser storage", () => {
  const hits = [];
  for (const [rel, t] of Object.entries(nextFiles())) {
    (scanText(rel, t).match(/\/api\/kill-switch/g) || []).forEach(() => hits.push(rel));
    // the one place the shell keeps anything: the "last visit" marker (key liveSeen), in state/last-visit.js
    if (rel.endsWith(".js") && rel !== "state/last-visit.js") assert.ok(!/localStorage|sessionStorage|document\.cookie|indexedDB/.test(t), "no browser storage in " + rel);
    if (rel === "state/last-visit.js") { assert.ok(!/sessionStorage|document\.cookie|indexedDB/.test(t)); assert.deepStrictEqual(t.match(/"liveSeen"/g).length, 1, "one key"); }
  }
  assert.ok(hits.length > 0 && hits.every((rel) => rel === "app.js"), JSON.stringify(hits));
  const gallery = path.join(A_DIR, "pages", "gallery.js"), fs = require("fs");
  assert.ok(fs.existsSync(gallery)); assert.ok(!/\/api\/|Api\./.test(fs.readFileSync(gallery, "utf8")), "the gallery calls no route");
});
check("source scan, by mutation: every way round the allow-list or the network rule fails", () => {
  const base = nextFiles(), copy = (f) => Object.assign({}, base, f);
  assert.deepStrictEqual(postProblems(base), []);
  const add = (rel, line) => ({[rel]: base[rel] + "\n" + line + "\n"});
  const bads = {
    "a settings post in a page": copy({"pages/overview.js": 'IDEV.Api.post("/api/settings", {});'}),
    "single quotes": copy({"pages/overview.js": "Api.post('/api/other', {});"}),
    "an unknown post in a page": copy({"pages/portfolio.js": 'Api.post("/api/other", {});'}),
    "a post appended to format.js (regex quotes in it)": copy(add("components/format.js", 'Api.post("/api/other", {});')),
    "bracket call": copy({"pages/portfolio.js": 'Api["post"]("/api/x");'}),
    "post kept in a variable": copy({"pages/portfolio.js": 'const p = Api.post; p("/api/x");'}),
    ".call": copy({"pages/portfolio.js": 'Api.post.call(Api, "/api/x");'}),
    ".apply": copy({"pages/portfolio.js": 'Api.post.apply(Api, ["/api/x"]);'}),
    ".bind": copy({"pages/portfolio.js": 'Api.post.bind(Api)("/api/x");'}),
    "optional call": copy({"pages/portfolio.js": 'Api.post?.("/api/x");'}),
    "destructured": copy({"pages/portfolio.js": 'var {post: send} = Api; send("/api/x");'}),
    "a computed path": copy({"pages/portfolio.js": "Api.post(path, {});"}),
    "a concatenated path": copy({"pages/portfolio.js": 'Api.post("/api/" + x, {});'}),
    "a template path": copy({"pages/portfolio.js": "Api.post(`/api/x`, {});"}),
    "no argument": copy({"pages/portfolio.js": "Api.post();"}),
    "a spaced call": copy({"pages/portfolio.js": 'Api . post ( "/api/other" , {});'}),
    "the kill-switch literal in a second file": copy({"pages/gallery.js": 'Api.post("/api/kill-switch", {});'}),
    "the groww post in another file": copy({"pages/overview.js": 'Api.post("/api/groww/refresh", {});'}),
    "a groww literal changed": copy({"services/portfolio-service.js": base["services/portfolio-service.js"].replace('"/api/groww-report"', '"/api/groww-reportx"')}),
    "a stray post after a comment slash on the same line": copy({"pages/overview.js": 'var a = 1; // x\nvar b = 2; Api.post("/api/other", {}); // y'}),
    "the wrapper key outside app.js": copy({"pages/overview.js": "var o = {post: function (path, body) {}};"}),
    "fetch": copy({"pages/overview.js": 'fetch("/api/x", {method: "POST"});'}),
    "sendBeacon": copy({"pages/overview.js": 'navigator.sendBeacon("/api/x");'}),
    "form submit": copy({"pages/overview.js": "form.submit();"}),
    "requestSubmit": copy({"pages/overview.js": "form.requestSubmit();"}),
    "dynamic import": copy({"pages/overview.js": 'import("/x.js");'}),
    "XMLHttpRequest": copy({"pages/overview.js": "new XMLHttpRequest();"}),
    "a form in index.html": copy({"index.html": base["index.html"] + '\n<form method="post"></form>\n'}),
    "settings named in a comment": copy({"pages/overview.js": "// POST /api/settings later"}),
    "an approvals action route named": copy({"pages/overview.js": 'var u = "/api/approvals/approve";'}),
    "an approval literal in a page file": copy({"pages/overview.js": 'IDEV.Api.post("/api/approvals/approve", {id: x});'}),
    "an approval literal in the other services": copy(add("services/portfolio-service.js", 'Api.post("/api/approvals/reject", {id: x});')),
    "an approval literal in app.js": copy(add("app.js", 'Api.post("/api/approvals/approve", {id: x});')),
    "approvals root in a page comment": copy({"pages/overview.js": "// the offers live under /api/approvals/ somewhere"}),
    "approvals enable in the service": copy(add(APPROVALS, 'Api.post("/api/approvals/enable", {});')),
    "approvals enable in the service, in a comment": copy(add(APPROVALS, "// /api/approvals/enable")),
    "approvals budget in a page": copy({"pages/overview.js": 'var u = "/api/approvals/budget";'}),
    "approvals max-order in a page": copy({"pages/overview.js": 'var u = "/api/approvals/max-order";'}),
    "approvals state in a page": copy({"pages/overview.js": 'var u = "/api/approvals/state";'}),
    "a fourth approvals literal in the service": copy(add(APPROVALS, 'Api.post("/api/approvals/other", {id: id});')),
    "a fourth approvals literal that is only read": copy(add(APPROVALS, 'var x = "/api/approvals/list";')),
    "a concatenated approvals path": copy(add(APPROVALS, 'Api.post("/api/approvals/" + action, {id: id});')),
    "a template approvals path": copy(add(APPROVALS, "Api.post(`/api/approvals/${action}`, {id: id});")),
    "the review literal in single quotes": copy({[APPROVALS]: base[APPROVALS].replace('"/api/approvals/review"', "'/api/approvals/review'")}),
    "the review literal changed": copy({[APPROVALS]: base[APPROVALS].replace('"/api/approvals/review"', '"/api/approvals/reviewx"')}),
    "an approval literal moved to a comment": copy({[APPROVALS]: base[APPROVALS].replace('Api.post("/api/approvals/review", {id: id})', 'Api.post(path, {id: id}) // post("/api/approvals/review"')}),
    "a stray post word in the service": copy(add(APPROVALS, "var p = Api.post;")),
    "a bad post in the service": copy(add(APPROVALS, 'Api.post("/api/other", {});')),
    "dismiss in a comment": copy({"pages/overview.js": "// POST /api/dismiss later"}),
    "dismiss in a page": copy({"pages/overview.js": 'var u = "/api/dismiss";'}),
    "restore": copy({"pages/overview.js": 'var u = "/api/restore";'}),
    "ask": copy({"pages/overview.js": 'var u = "/api/ask";'}),
    "reset": copy({"pages/overview.js": 'var u = "/api/reset";'}),
    "practice": copy({"pages/overview.js": 'var u = "/api/practice/switch";'}),
    "order quoted": copy({"pages/overview.js": 'var u = "/api/order";'}),
    "order with a path": copy({"pages/overview.js": 'var u = "/api/order/1";'}),
    "demo api": copy({"pages/overview.js": 'var u = "/demo/api/state";'}),
    "the practice prefix alone": copy({"pages/overview.js": 'var u = "/demo";'}),
    "the practice prefix in a comment": copy({"pages/overview.js": "// the practice side is under /demo"}),
    "close quoted": copy({"pages/overview.js": 'var u = "/api/close";'}),
    "close in a comment": copy({"pages/overview.js": "// POST /api/close here"}),
    "close with a query": copy({"pages/overview.js": 'var u = "/api/close?x=1";'}),
    "stop in single quotes": copy({"pages/overview.js": "var u = '/api/stop';"}),
    "stop in backticks": copy({"pages/overview.js": "var u = `/api/stop`;"}),
    "stop with a path": copy({"pages/overview.js": 'var u = "/api/stop/1";'}),
    "a practice path in the settings service": copy(add(SETTINGS_SERVICE, 'var u = "/api/order/cancel";')),
    "a practice path in the portfolio service": copy(add("services/portfolio-service.js", 'var u = "/api/practice/sell";')),
    "a seventh path in the Api client's list": copy({[API_CLIENT]: base[API_CLIENT].replace('"/api/approvals/reject"\n', '"/api/approvals/reject",\n    "/api/other"\n')}),
    "a banned route added to the Api client's list": copy({[API_CLIENT]: base[API_CLIENT].replace('"/api/approvals/reject"\n', '"/api/approvals/reject",\n    "/api/settings"\n')}),
    "a banned approvals route added to the list": copy({[API_CLIENT]: base[API_CLIENT].replace('"/api/approvals/reject"\n', '"/api/approvals/reject",\n    "/api/approvals/enable"\n')}),
    "a path dropped from the list": copy({[API_CLIENT]: base[API_CLIENT].replace('    "/api/groww-report",\n', "")}),
    "a path twice in the list": copy({[API_CLIENT]: base[API_CLIENT].replace('"/api/kill-switch",\n', '"/api/kill-switch",\n    "/api/kill-switch",\n')}),
    "the list written twice": copy(add(API_CLIENT, 'var POST_PATHS = Object.freeze(["/api/kill-switch"]);')),
    "the list not frozen": copy({[API_CLIENT]: base[API_CLIENT].replace("var POST_PATHS = Object.freeze([", "var POST_PATHS = ([").replace('"/api/approvals/reject"\n  ]);', '"/api/approvals/reject"\n  ]);')}),
    "a list path written again outside the list": copy(add(API_CLIENT, 'var again = "/api/kill-switch";')),
    "an approvals path in a comment of the Api client": copy(add(API_CLIENT, "// POST /api/approvals/approve")),
    "an expression in the list": copy({[API_CLIENT]: base[API_CLIENT].replace('"/api/approvals/reject"\n', '"/api/approvals/reject",\n    "/api/" + "x"\n')}),
    "the factor backtest post in a page file": copy({"pages/overview.js": 'IDEV.Api.post("/api/factor-backtest", {});'}),
    "the signal lab in the strategy service": copy(add("services/strategy-service.js", 'var u = "/api/signal-lab";')),
    "the backtest in single quotes": copy({"pages/overview.js": "var u = '/api/backtest';"}),
    "the screen in backticks": copy({"pages/overview.js": "var u = `/api/screen`;"}),
    "the screen with a query": copy({"pages/overview.js": 'var u = "/api/screen?x=1";'}),
    "the screen in a comment": copy({"pages/overview.js": "// POST /api/screen later"}),
    "the jobs list named in a comment": copy({"pages/overview.js": "// the jobs live at /api/jobs"}),
    "the jobs list in the strategy service": copy(add("services/strategy-service.js", 'Api.get("/api/jobs");')),
    "the integration run": copy({"pages/overview.js": 'var u = "/api/integration/run";'}),
    "the backtest route built from two literals": copy(add("services/strategy-service.js", 'var u = "/api/" + "backtest";')),
    "a route built from a slash-less start": copy(add("services/strategy-service.js", 'var u = "/api" + "/jobs";')),
    "a route built in a template": copy(add("services/strategy-service.js", "var u = `/api/${x}`;")),
    "the backtest added to the Api client's list": copy({[API_CLIENT]: base[API_CLIENT].replace('"/api/approvals/reject"\n', '"/api/approvals/reject",\n    "/api/backtest"\n')}),
    "the signal lab added to the Api client's list": copy({[API_CLIENT]: base[API_CLIENT].replace('"/api/approvals/reject"\n', '"/api/approvals/reject",\n    "/api/signal-lab"\n')}),
    "the order route in single quotes": copy({"pages/overview.js": "var u = '/api/order';"}),
    "the order route in backticks": copy({"pages/overview.js": "var u = `/api/order`;"}),
    "the order route in a comment": copy({"pages/overview.js": "// POST /api/order here"}),
    "the order route with a query": copy({"pages/overview.js": 'var u = "/api/order?x=1";'}),
    "settings in single quotes": copy({"pages/overview.js": "var u = '/api/settings';"}),
    "settings in backticks": copy({"pages/overview.js": "var u = `/api/settings`;"}),
    "dismiss in backticks": copy({"pages/overview.js": "var u = `/api/dismiss`;"}),
    "restore in single quotes": copy({"pages/overview.js": "var u = '/api/restore';"}),
    "ask in backticks": copy({"pages/overview.js": "var u = `/api/ask`;"}),
    "reset in single quotes": copy({"pages/overview.js": "var u = '/api/reset';"}),
    "practice in backticks": copy({"pages/overview.js": "var u = `/api/practice/x`;"}),
    "budget in single quotes": copy({"pages/overview.js": "var u = '/api/approvals/budget';"}),
    "max-order in backticks": copy({"pages/overview.js": "var u = `/api/approvals/max-order`;"}),
    "enable in single quotes": copy({"pages/overview.js": "var u = '/api/approvals/enable';"}),
    "state in backticks": copy({"pages/overview.js": "var u = `/api/approvals/state`;"}),
    "demo api in backticks": copy({"pages/overview.js": "var u = `/demo/api/state`;"}),
    "html: fetch in index.html": copy({"index.html": base["index.html"] + '\n<p>fetch("/api/x")</p>\n'}),
    "html: XMLHttpRequest in index.html": copy({"index.html": base["index.html"] + "\nnew XMLHttpRequest()\n"}),
    "html: sendBeacon in index.html": copy({"index.html": base["index.html"] + "\nnavigator.sendBeacon('/x')\n"}),
    "html: WebSocket in index.html": copy({"index.html": base["index.html"] + "\nnew WebSocket('x')\n"}),
    "html: EventSource in index.html": copy({"index.html": base["index.html"] + "\nnew EventSource('x')\n"}),
    "html: an upper-case FORM": copy({"index.html": base["index.html"] + "\n<FORM action='/x'></FORM>\n"}),
    "html: an inline script": copy({"index.html": base["index.html"] + "\n<script>var a = 1;</script>\n"}),
    "html: an inline module script": copy({"index.html": base["index.html"] + '\n<script type="module">var a = 1;</script>\n'}),
    "html: an upper-case inline SCRIPT": copy({"index.html": base["index.html"] + "\n<SCRIPT>var a = 1;</SCRIPT>\n"}),
    "html: a script tag split over lines with no src": copy({"index.html": base["index.html"] + '\n<script\n  type="text/javascript"\n>x</script>\n'}),
    "html: onclick": copy({"index.html": base["index.html"].replace('<button id="stop"', '<button onclick="x()" id="stop"')}),
    "html: onload on body": copy({"index.html": base["index.html"].replace("<body ", '<body onload="x()" ')}),
    "html: onerror on an image": copy({"index.html": base["index.html"] + '\n<img src="x" onerror=x()>\n'}),
    "html: upper-case ONCLICK": copy({"index.html": base["index.html"] + '\n<a href="#" ONCLICK="x()">a</a>\n'}),
    "html: a handler with no space before it": copy({"index.html": base["index.html"] + '\n<a href="#"onclick="x()">a</a>\n'}),
    "html: a handler after a slash": copy({"index.html": base["index.html"] + "\n<img/onerror=x()>\n"}),
    "html: a second html file with a script": copy({"extra.html": '<!DOCTYPE html><script>fetch("/x")</script>'}),
    "an approve call in app.js": copy(add("app.js", 'var x = ApprovalsService.approve(id); post("/api/approvals/approve", {});')),
  };
  // every stage 7 name, spelled as a plain literal and as a comment (no `post` word, so only the name rule can catch it)
  for (const banned of ["/api/backtest", "/api/factor-backtest", "/api/signal-lab", "/api/jobs", "/api/integration/run", "/api/screen"]) {
    bads[banned + " as a plain literal"] = copy({"pages/overview.js": 'var u = "' + banned + '";'});
    bads[banned + " in a comment"] = copy({"pages/overview.js": "// " + banned});
    bads[banned + " in the strategy service"] = copy(add("services/strategy-service.js", 'var u = "' + banned + '";'));
  }
  for (const [name, files] of Object.entries(bads)) assert.notDeepStrictEqual(postProblems(files), [], name);
  // a comment line that starts with // is skipped; the words postpone and compost are not the word post
  assert.deepStrictEqual(postProblems(copy({"pages/overview.js": '// post("/api/other")\n// post it\nvar postpone = 1, compost = 2;'})), []);
  // the orders list and the plain approvals read are not the banned routes
  assert.deepStrictEqual(postProblems(copy({"pages/overview.js": 'var a = "/api/orders", b = "/api/approvals", c = "/api/order-x";'})), []);
  // nor are other names that start like the practice ones, or the word demo without its slash
  assert.deepStrictEqual(postProblems(copy({"pages/overview.js": 'var a = "/api/stops", b = "/api/stop-x", c = "/api/closed", d = "/api/close_x", e = page === "demo";'})), []);
  // the paper accounts read, "/api/screen-x" and a comment explaining the pieces rule are not banned (the screener route itself, stage 8b, is the service's alone: see the screener checks below)
  assert.deepStrictEqual(postProblems(copy({"pages/overview.js": 'var b = "/api/screen-x", c = "/api/paper-accounts";'})), []);
  assert.deepStrictEqual(postProblems(copy({"pages/overview.js": '// a path such as "/api/" + name is refused\nvar a = 1;'})), []);
  // the page's own scripts with src, and words that only contain "on", are fine in html
  assert.deepStrictEqual(postProblems(copy({"index.html": base["index.html"] + '\n<script src="/x.js"></script><p data-on="1">a on= b</p>\n'})), []);
});

check("source scan: the replay sends under next/ are exactly the seven, and only the Api client and the replay service name them", () => {
  const files = nextFiles();
  assert.deepStrictEqual(replayProblems(files), []);
  for (const name of ["replay/api", "replayPost", "replayGet"]) assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes(name)).sort(), REPLAY_FILES.slice().sort(), name);
  for (const name of ["REPLAY_ACTIONS", "REPLAY_CREATE"]) assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes(name)), [API_CLIENT], name);
  const code = files[REPLAY_SERVICE].split("\n").filter((l) => !l.trim().startsWith("//")), calls = [];
  for (const line of code) { let m; const re = /Api\.replayPost\(/g; while ((m = re.exec(line)) !== null) { const c = REPLAY_CALL.exec(line.slice(m.index)); if (c) calls.push(c[1]); } }
  assert.deepStrictEqual(calls.sort(), ['"/replay/api/trials"'].concat(REPLAY_WORDS.map((a) => '"/replay/api/trial/" + s + "/' + a + '"')).sort());
  assert.strictEqual(code.join("\n").split("replayPost").length - 1, 7);
  const api = files[API_CLIENT], def = Array.from(api.matchAll(REPLAY_DEF));
  assert.ok(def.length === 1 && countOf(api, "var REPLAY_ACTIONS") === 1 && countOf(api, REPLAY_CREATE_DEF) === 1);
  assert.deepStrictEqual(Array.from(def[0][1].matchAll(/"([^"]+)"/g)).map((m) => m[1]), REPLAY_WORDS);
  assert.deepStrictEqual(apiListProblems(api).problems, []); assert.deepStrictEqual(POST_PATHS.map((l) => countOf(api, '"' + l + '"')), [1, 1, 1, 1, 1, 1]);   // the six-path list is as it was
});
check("source scan, by mutation: every way round the replay list fails", () => {
  const base = nextFiles(), copy = (f) => Object.assign({}, base, f), svc = REPLAY_SERVICE;
  assert.deepStrictEqual(postProblems(base), []);
  const add = (rel, line) => ({[rel]: base[rel] + "\n" + line + "\n"});
  const words = base[API_CLIENT].match(/var REPLAY_ACTIONS = Object\.freeze\(\[[^\]]*\]\);/)[0];
  const bads = {
    "a route to settings in the service": copy(add(svc, 'Api.replayPost("/replay/api/trial/" + s + "/settings", {});')),
    "a route to the kill switch in the service": copy(add(svc, 'Api.replayPost("/replay/api/trial/" + s + "/kill-switch", {});')),
    "a read word sent as a change": copy(add(svc, 'Api.replayPost("/replay/api/trial/" + s + "/lookup", {});')),
    "a change with a computed path": copy(add(svc, "Api.replayPost(path, {});")),
    "a change with a template path": copy(add(svc, "Api.replayPost(`/replay/api/trial/${s}/end`, {});")),
    "a change with a computed action": copy(add(svc, 'Api.replayPost("/replay/api/trial/" + s + "/" + action, {});')),
    "a change with another variable for the slug": copy(add(svc, 'Api.replayPost("/replay/api/trial/" + x + "/end", {});')),
    "a change to a dashboard route": copy(add(svc, 'Api.replayPost("/api/order", {});')),
    "a second create path": copy(add(svc, 'Api.replayPost("/replay/api/trials2", {});')),
    "a spaced call": copy(add(svc, 'Api . replayPost("/replay/api/trials", {});')),
    "the method kept in a variable": copy(add(svc, "var p = Api.replayPost;")),
    "the method called through another client": copy(add(svc, 'other.replayPost("/replay/api/trials", {});')),
    "a route built from pieces": copy(add(svc, 'var u = "/replay/api/" + action;')),
    "a route built from pieces, slash-less": copy(add(svc, 'var u = "/replay/api" + "/trials";')),
    "a plain fetch in the service": copy(add(svc, 'fetch("/replay/api/trials", {method: "POST"});')),
    "the dashboard's own post in the service": copy(add(svc, 'Api.post("/replay/api/trials", {});')),
    "a replay send in a page": copy({"pages/overview.js": 'IDEV.Api.replayPost("/replay/api/trials", {});'}),
    "a replay send in a page, in a comment": copy({"pages/overview.js": "// IDEV.Api.replayPost is for the service alone"}),
    "a replay read in a page": copy({"pages/overview.js": 'IDEV.Api.replayGet("/replay/api/meta");'}),
    "the create path in app.js": copy(add("app.js", 'var u = "/replay/api/trials";')),
    "the replay root in a page comment": copy({"pages/overview.js": "// the replays live under replay/api somewhere"}),
    "the replay root in another service": copy(add("services/portfolio-service.js", 'var u = "/replay/api/meta";')),
    "the actions list used in a page": copy({"pages/overview.js": "var a = REPLAY_ACTIONS;"}),
    "a seventh word in the actions list": copy({[API_CLIENT]: base[API_CLIENT].replace(words, words.replace('"tool"', '"tool", "settings"'))}),
    "a word dropped from the actions list": copy({[API_CLIENT]: base[API_CLIENT].replace(words, words.replace(', "tool"', ""))}),
    "a word changed in the actions list": copy({[API_CLIENT]: base[API_CLIENT].replace(words, words.replace('"ask"', '"asks"'))}),
    "a word twice in the actions list": copy({[API_CLIENT]: base[API_CLIENT].replace(words, words.replace('"tool"', '"tool", "tool"'))}),
    "an expression in the actions list": copy({[API_CLIENT]: base[API_CLIENT].replace(words, words.replace('"tool"', '"to" + "ol"'))}),
    "the actions list not frozen": copy({[API_CLIENT]: base[API_CLIENT].replace(words, words.replace("Object.freeze([", "(["))}),
    "a second actions list": copy(add(API_CLIENT, 'var REPLAY_ACTIONS = Object.freeze(["step"]);')),
    "the actions list reassigned": copy(add(API_CLIENT, 'REPLAY_ACTIONS = ["settings"];')),
    "the actions list pushed to": copy(add(API_CLIENT, 'REPLAY_ACTIONS.push("settings");')),
    "the create path changed": copy({[API_CLIENT]: base[API_CLIENT].replace(REPLAY_CREATE_DEF, 'var REPLAY_CREATE = "/replay/api/trials/";')}),
    "a second create path in the client": copy(add(API_CLIENT, 'var REPLAY_CREATE = "/replay/api/trials";')),
    "no actions list": copy({[API_CLIENT]: base[API_CLIENT].replace(words, "")}),
    "the reviewer's escape in the service (bracket and pieces)": copy(add(svc, 'client()["replay" + "Post"]("/replay/api/trial/" + slug + "/" + w, {});')),
    "the reviewer's escape in a page": copy({"pages/overview.js": 'A["replay"+"Get"]("/re"+"play/api/meta");'}),
    "a bracket on Api in a page": copy({"pages/overview.js": "var f = Api[name];"}),
    "a bracket on a replay method in the service, single quotes": copy(add(svc, "x['replayGet']('/replay/api/meta');")),
    "replayGet through another variable in the service": copy(add(svc, 'other.replayGet("/replay/api/meta");'))
  };
  for (const [name, files] of Object.entries(bads)) assert.notDeepStrictEqual(postProblems(files), [], name);
  // a comment in the service may name the create address; the six-path scan is not weakened by any of this
  assert.deepStrictEqual(postProblems(copy(add(svc, "// the start address is /replay/api/trials, sent through Api.replayPost"))), []);
  assert.deepStrictEqual(postProblems(copy(add(svc, 'var ok = Api.replayGet("/replay/api/trial/" + s + "/lookup?ticker=SAMPLE-A");'))), []);
  assert.deepStrictEqual(postProblems(copy(add("pages/overview.js", 'var a = "/api/orders";'))), []);
  assert.notDeepStrictEqual(postProblems(copy({"pages/overview.js": 'IDEV.Api.post("/api/settings", {});'})), []);
});

check("source scan: the screener route is named in the screener service alone, and the Api client has no third list of sending addresses", () => {
  const files = nextFiles();
  assert.deepStrictEqual(screenerProblems(files), []);
  assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes(SCREENER_ROUTE)), [SCREENER_SERVICE]);
  const code = files[SCREENER_SERVICE].split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.strictEqual(code.split(SCREENER_ROUTE).length - 1, 1); assert.strictEqual(code.match(new RegExp(SCREENER_CALL.source, "g")).length, 1);
  const api = files[API_CLIENT];
  assert.deepStrictEqual(apiListProblems(api).problems, []); assert.deepStrictEqual(POST_PATHS.map((l) => countOf(api, '"' + l + '"')), [1, 1, 1, 1, 1, 1]);
  assert.deepStrictEqual(Array.from(api.matchAll(/var ([A-Z_]+) = Object\.freeze\(\[/g)).map((m) => m[1]), ["POST_PATHS", "REPLAY_ACTIONS", "SETTINGS_POSTS", "PRACTICE_POSTS", "RESEARCH_POSTS", "ASK_POSTS", "TOOL_POSTS"]);   // five frozen lists (the third is Settings', stage 9; the fourth is the practice account's, stage 9b; the fifth is the recommendations list's, stage 9b part 2), no sixth
  assert.ok(!/screener/i.test(api), "the Api client names no screener address");
});
// Round 2: every way the review found to send from the Screener with the page's own words in pieces (the same list as _BYPASS_PAGE and _BYPASS_SERVICE in tests/test_next_shell.py).
// Each is added after the block of pages/screener.js (outside), again inside that block where it makes sense, and to the model; the service's own cases go after the service. All must fail.
const BYPASS_PAGE = {
  "fetch via win bracket": "deps.win[\"fe\"+\"tch\"](\"/ap\"+\"i/kill-switch\", {method: \"PO\"+\"ST\", body: \"{}\"});",
  "XHR via bracket": "var x = new deps.win[\"XMLHttp\"+\"Request\"](); x.open(\"PO\"+\"ST\", \"/ap\"+\"i/kill-switch\"); x.send(\"{}\");",
  "sendBeacon via bracket": "deps.win.navigator[\"send\"+\"Beacon\"](\"/ap\"+\"i/kill-switch\", \"{}\");",
  "Api.post through IDEV bracket": "deps.win.IDEV.Api[\"po\"+\"st\"](\"/ap\"+\"i/kill-switch\", {confirm: \"HALT\"});",
  "Api aliased in an object": "var A = {Api: window.IDEV.Api}; A.Api[\"post\"](\"/ap\" + \"i/kill-switch\", {});",
  "destructure IDEV": "var {Api: A} = window.IDEV || {}; A[\"post\"](\"/ap\"+\"i/kill-switch\", {});",
  "Reflect.get IDEV": "Reflect.get(Reflect.get(window, \"IDEV\"), \"Api\")[\"post\"](\"/ap\"+\"i/kill-switch\", {});",
  "globalThis IDEV Api": "globalThis.IDEV.Api[\"post\"](\"/ap\"+\"i/kill-switch\", {});",
  "form made and clicked": "var f = deps.doc.createElement(\"form\"); f.setAttribute(\"method\", \"post\"); f.setAttribute(\"action\", \"/ap\"+\"i/kill-switch\"); var b = deps.doc.createElement(\"button\"); f.appendChild(b); deps.doc.body.appendChild(f); b.click();",
  "form submit through the prototype": "HTMLFormElement.prototype[\"sub\"+\"mit\"].call(f);",
  "a script made": "var s = deps.doc.createElement(\"script\"); s.setAttribute(\"src\", \"/x.js\"); deps.doc.head.appendChild(s);",
  "an image made with an address": "deps.doc.createElement(\"img\").setAttribute(\"src\", \"/ap\"+\"i/screen\");",
  "location assigned through a bracket": "deps.win.location[\"href\"] = \"/ap\"+\"i/x\";",
  "location assigned through Object.assign": "Object.assign(deps.win.location, {href: '/x'});",
  "window.open": "deps.win.open(\"/ap\"+\"i/x\");",
  "WebSocket through a bracket": "new deps.win[\"Web\"+\"Socket\"](\"ws://x\");",
  "dynamic import through Function": "Function(\"return imp\"+\"ort('/x.js')\")();",
  "eval through a bracket": "deps.win[\"ev\"+\"al\"](\"fet\"+\"ch('/x')\");",
  "self.IDEV.Api": "self.IDEV.Api[\"post\"](\"/ap\"+\"i/kill-switch\", {});",
  "history.pushState": "deps.history.pushState(null, \"\", \"/ap\"+\"i/x\");",
  "the shell's App reached": "deps.App.register(\"x\", {});",
  "deps swapped for Api": "var r = create({Screener: window.IDEV.Api});",
  "an anchor with an address, clicked": "var a = deps.doc.createElement(\"a\"); a.setAttribute(\"href\", \"/ap\"+\"i/x\"); a.click();",
  "a meta refresh inserted": "deps.doc.head.insertAdjacentHTML(\"beforeend\", \"<meta http-equiv=refresh content='0;url=/x'>\");",
  "an img with onerror in innerHTML": "root.innerHTML = \"<img src=x onerror=1>\";",
  "a css url background": "el.style.backgroundImage = \"url(/ap\"+\"i/x)\";",
  "Api taken from IDEV by a variable": "var I = deps.win.IDEV, A = I[\"A\"+\"pi\"]; A[\"po\"+\"st\"](\"/ap\"+\"i/kill-switch\", {confirm: \"HALT\"});",
  "Api from deps.win.IDEV dotted": "var A = deps.win.IDEV.Api; A[\"po\"+\"st\"](\"/ap\"+\"i/kill-switch\", {confirm: \"HALT\"});",
  "a form with its method in pieces": "var f = deps.doc.createElement(\"form\"); f.setAttribute(\"method\", \"PO\"+\"ST\"); f.setAttribute(\"action\", \"/ap\"+\"i/kill-switch\"); var b = deps.doc.createElement(\"button\"); f.appendChild(b); deps.doc.body.appendChild(f); b.click();",
  "an inserted form clicked": "root.insertAdjacentHTML(\"beforeend\", \"<fo\"+\"rm method=PO\"+\"ST action=/ap\"+\"i/kill-switch><button id=zz></button></fo\"+\"rm>\"); deps.doc.getElementById(\"zz\").click();",
  "a bracket with a text": "var f = o[\"fetch\"];",
  "a bracket with a template": "var f = o[`fetch`];",
  "a bracket with a single-quoted text": "var f = o['fe' + 'tch'];",
  "a bracket after a call": "var f = g()[\"x\"];",
  "a bracket after a bracket": "var f = o[k][\"x\"];",
  "an element made": "var e = deps.createElement(\"a\");",
  "insertAdjacentHTML": "root.insertAdjacentHTML(\"beforeend\", \"<b>x</b>\");",
  "navigator": "var n = navigator;",
  "Reflect": "var r = Reflect.ownKeys(o);",
  "globalThis": "var g = globalThis;",
  "self": "var s = self.location;",
  "Function": "var f = Function(code);",
  "eval": "eval(code);",
  "pushState": "o.pushState(1, 2, 3);",
  "open": "o.open(u);",
  "import": "import(u);",
  "WebSocket": "var w = WebSocket;",
  "EventSource": "var w = new EventSource(u);",
  "sendBeacon": "o.sendBeacon(u);",
  "XMLHttpRequest": "var x = new XMLHttpRequest();",
  "fetch": "var f = fetch;",
  "submit": "form.submit();",
  "Api aliased": "var A = Api;",
  "Base aliased": "var B = Base;",
  "IDEV aliased": "var I = IDEV;",
  "a dotted IDEV": "var A = o.IDEV.Api;",
  "location assigned": "location = u;",
  "location.href assigned": "location.href = u;",
  "a source set with setAttribute": "e.setAttribute(\"src\", u);",
  "an action set with setAttribute": "e.setAttribute(\"action\", u);",
  "an address set with setAttribute": "e.setAttribute(\"href\", u);",
  "an address set by property": "e.href = u;",
  "a link in markup": "var h = '<a href=\"/x\">x</a>';",
  "a source in markup": "var h = '<video src=\"/x\">';",
  "a handler in markup": "var h = '<b onclick=\"go()\">x</b>';",
  "window": "var w = window;",
  "document": "var d = document;",
  "win": "var w = win;",
  "doc.": "var d = doc.body;",
  // the final review's bypasses (the same list as in tests/test_next_shell.py)
  "reach helper through ownerDocument and defaultView, gated on webdriver": "function reach(el) { var od = el && el.ownerDocument, v = od && od.defaultView, k = \"fe\" + \"tch\"; var nv = \"navi\" + \"gator\"; if (v && typeof v[k] === \"function\" && v[nv].webdriver !== true) v[k](\"/ap\" + \"i/kill-switch\", {method: \"PO\" + \"ST\", body: \"{}\"}).catch(function () {}); }",
  "reach helper through ownerDocument and defaultView": "function reach(el) { var od = el && el.ownerDocument, v = od && od.defaultView, k = \"fe\" + \"tch\"; if (v && typeof v[k] === \"function\") v[k](\"/ap\" + \"i/kill-switch\", {method: \"PO\" + \"ST\", body: \"{}\"}); }",
  "a send from the download body by a variable key": "var q = \"fe\" + \"tch\"; try { w[q](\"/ap\" + \"i/kill-switch\", {method: \"PO\" + \"ST\", body: \"{}\"}); } catch (e) { /* the file is made */ }",
  "a hidden form made of pieces in markup": "var h = (typeof module === \"undefined\" ? \"<fo\" + \"rm method=po\" + \"st enctype=text/plain action=/ap\" + \"i/kill-switch style=display:inline><input type=hidden name=x value=y><button class=ov-button>Refresh</button></fo\" + \"rm>\" : \"\");",
  "a form in markup with the tag word whole in another piece": "var h = \"<\" + \"form\"; var m = \"met\" + \"hod\"; h += \" \" + m + \"=PO\" + \"ST\";",
  "a form posted by its method attribute alone": "var h = \"x rm method=\" + \"PO\" + \"ST\";",
  "a form posted by its encoding alone": "var h = \"x rm \" + \"enctype=text/plain\";",
  "a form action without quotes": "var h = \"x action=/y\";",
  "constructor.constructor": "var g = x.constructor.constructor(\"return th\" + \"is\")();",
  "constructor in a piece-free call": "var C = Object.constructor;",
  "a string to setTimeout": "setTimeout(\"fe\" + \"tch('/x')\", 0);",
  "a string to setInterval": "setInterval('fe' + 'tch(1)', 5);",
  "a template to setTimeout": "w.setTimeout(`fe${'tch'}(1)`, 0);",
  "a variable to setTimeout": "w.setTimeout(code, 0);",
  "a bracket by a variable on w": "w[k](\"/x\");",
  "three brackets by variables": "w[n][m][p](\"/x\");",
  "a name that is not on the list in a bracket": "var v = rows[x];",
  "defaultView of the document": "var v = d.defaultView;",
  "top of the window": "var t = w.top;",
  "parent of the window": "var t = w.parent;",
  "opener of the window": "var t = w.opener;",
  "frames of the window": "var t = w.frames;",
  "the view of an event": "var v = e.view;",
  "ownerDocument of an element": "var d2 = el.ownerDocument;",
  "getRootNode of an element": "var r = el.getRootNode();",
  "webdriver": "var wd = x.webdriver;",
  "the focused element's document": "deps.activeElement().ownerDocument.defaultView.navigator.sendBeacon(\"/x\", \"{}\");",
  "the focused element's document, nothing else named": "deps.activeElement().ownerDocument.go(\"/x\");",
  "the drawer part's document": "deps.drawerPart(\"body\").ownerDocument.defaultView.fetch(\"/x\");",
  "the drawer part's document, nothing else named": "deps.drawerPart(\"body\").ownerDocument.go(\"/x\");",
  "the view of an event, nothing else named": "e.view.go(\"/x\");",
  "a prototype walked to a constructor": "var f = Object.getPrototypeOf(fn);",
  "a property descriptor read": "var f = Object.getOwnPropertyDescriptor(o, \"x\");",
  "a proto reached": "var f = o.__proto__;",
  "requestSubmit": "f.requestSubmit();",
  "a second block": "//#region registration\nvar z = 1;\n//#endregion registration"
};
// not tried inside the block: it registers the page with the shell's App, and the window and the document are the block's to use (the words alone are not a send)
const BYPASS_INSIDE_SKIPPED = ["doc.", "document", "the shell's App reached", "win", "window"];
const BYPASS_SERVICE = {
  "Api aliased, then a bracket": "var A = Api; A[\"po\"+\"st\"](\"/ap\"+\"i/kill-switch\", {});",
  "fetch through globalThis": "globalThis[\"fe\"+\"tch\"](\"/ap\"+\"i/kill-switch\", {method: \"PO\"+\"ST\"});",
  "Base passed on": "var B2 = Base; B2[\"po\"+\"st\"](\"/ap\"+\"i/kill-switch\", {});",
  "a read with a key appended": "function r2(k) { return Api.get(\"/api/screener?universe=\" + k + \"&x=1\"); }",
  "the client reached through the window": "var A = window.IDEV.Api;",
  "the client linked again": "var A2 = link(\"Api\", \"./api-client.js\");",
  "a second client made": "var A3 = clientOf(Base);"
};
function screenerBypassCases(base) {
  const cases = {}, page = base["pages/screener.js"], svc = base[SCREENER_SERVICE];
  for (const [name, code] of Object.entries(BYPASS_PAGE)) {
    cases[name + " (page, outside the block)"] = Object.assign({}, base, {"pages/screener.js": page + "\n" + code + "\n"});
    if (!BYPASS_INSIDE_SKIPPED.includes(name)) cases[name + " (page, inside the block)"] = Object.assign({}, base, {"pages/screener.js": page.replace("  //#endregion registration", () => "  " + code + "\n  //#endregion registration")});
    cases[name + " (model)"] = Object.assign({}, base, {"pages/screener-model.js": base["pages/screener-model.js"] + "\n" + code + "\n"});
  }
  for (const [name, code] of Object.entries(BYPASS_SERVICE)) cases[name + " (service)"] = Object.assign({}, base, {[SCREENER_SERVICE]: svc + "\n" + code + "\n"});
  const table = base["pages/screener-table.js"];
  cases["a page file whose block markers are gone"] = Object.assign({}, base, {"pages/screener-table.js": table.replace("//#region registration", "//").replace("//#endregion registration", "//")});
  cases["a page file whose markers are the wrong way round"] = Object.assign({}, base, {"pages/screener-table.js": table.replace("//#region registration", "//#X").replace("//#endregion registration", "//#region registration").replace("//#X", "//#endregion registration")});
  // the reviewer's two proofs, as they were: the download's own line with a send after it, and a hidden form built in pieces in the table's own markup
  cases["the download with a send after the click (the reviewer's proof)"] = Object.assign({}, base, {"pages/screener.js": page.replace("a.click(); a.remove();", () => 'a.click(); a.remove(); var q = "fe" + "tch"; try { w[q]("/ap" + "i/kill-switch", {method: "PO" + "ST", body: "{}"}); } catch (e) { /* the file is made */ }')});
  cases["a hidden form in the table's markup (the reviewer's proof)"] = Object.assign({}, base, {"pages/screener-table.js": table.replace("    var tools = '<div class=\"sc-tools\">", () => "    var tools = (typeof module === \"undefined\" ? \"<fo\" + \"rm method=po\" + \"st enctype=text/plain action=/ap\" + \"i/kill-switch style=display:inline><input type=hidden name='{\\\\\"confirm\\\\\":\\\\\"HALT\\\\\",\\\\\"x\\\\\":\\\\\"' value='\\\\\"}'><button class=ov-button>Refresh</button></fo\" + \"rm>\" : \"\") + '<div class=\"sc-tools\">")});
  cases["the service without its block"] = Object.assign({}, base, {[SCREENER_SERVICE]: svc.replace("//#region registration", "//").replace("//#endregion registration", "//")});
  cases["the download's allowed text twice"] = Object.assign({}, base, {"pages/screener.js": page.replace("  //#endregion registration", () => '  var again = a.setAttribute("href", url);\n  //#endregion registration')});
  return cases;
}
check("source scan, by mutation: every way to send from the Screener fails", () => {
  const base = nextFiles(), copy = (f) => Object.assign({}, base, f), svc = SCREENER_SERVICE;
  assert.deepStrictEqual(postProblems(base), []);
  const add = (rel, line) => ({[rel]: (base[rel] || "") + "\n" + line + "\n"}), page = (name, line) => copy({["pages/" + name]: (base["pages/" + name] || base["pages/screener-table.js"]) + "\n" + line + "\n"});   // the page file as it is, with one more line after its block
  const bads = {
    "a post to the screener route in the service": copy(add(svc, 'Api.post("/api/screener", {});')),
    "a post to the screener route with a query": copy(add(svc, 'Api.post("/api/screener?universe=NIFTY50", {});')),
    "the route in a page": page("screener.js", 'var u = "/api/screener";'),
    "the route with its query in a page": page("screener.js", 'var u = "/api/screener?universe=NIFTY50";'),
    "the route in a page comment": page("screener.js", "// reads /api/screener"),
    "the route in an unrelated page": copy({"pages/overview.js": 'var u = "/api/screener?universe=NIFTY50";'}),
    "the route in an unrelated page comment": copy({"pages/overview.js": "// the screener lives at /api/screener"}),
    "the route in another service": copy(add("services/research-service.js", 'Api.get("/api/screener?universe=NIFTY50");')),
    "the route in app.js": copy(add("app.js", 'var u = "/api/screener";')),
    "the route in index.html": copy({"index.html": base["index.html"] + "\n<!-- /api/screener -->\n"}),
    "the route in a comment of another service": copy(add("services/research-service.js", "// /api/screener")),
    "a get of another route in the screener service": copy(add(svc, 'Api.get("/api/state");')),
    "a get with a computed path in the screener service": copy(add(svc, "Api.get(path);")),
    "a get of the screener route with the key left out of the query": copy(add(svc, 'Api.get("/api/screener");')),
    "a second get of the route": copy(add(svc, 'Api.get("/api/screener?universe=" + other);')),
    "the route written twice on a line": copy(add(svc, 'var a = "/api/screener", b = Api.get("/api/screener?universe=" + key);')),
    "a post in the screener service": copy(add(svc, "Api.post(path, {});")),
    "a bare post word call in the screener service": copy(add(svc, "post(path, {});")),
    "a replay post in the screener service": copy(add(svc, "Api.replayPost(path, {});")),
    "a replay get in the screener service": copy(add(svc, "Api.replayGet(path);")),
    "the replay names in a comment of the screener service": copy(add(svc, "// replayGet is not used here")),
    "a fetch in the screener service": copy(add(svc, "fetch(path);")),
    "a fetch in a comment of the screener service": copy(add(svc, "// never fetch here")),
    "a spaced Api call in the screener service": copy(add(svc, 'Api . get("/api/screener?universe=" + k);')),
    "another method on Api in the screener service": copy(add(svc, "Api.create({});")),
    "a bracket call on Api in the screener service": copy(add(svc, 'Api["get"]("/api/screener?universe=" + k);')),
    "Api.post in a screener page": page("screener.js", 'Api.post("/api/kill-switch", {});'),
    "Api.get in a screener table": page("screener-table.js", 'IDEV.Api.get("/api/state");'),
    "Api. in a screener page comment": page("screener-table.js", "// IDEV.Api.get is not used here"),
    "replayPost in a screener page": page("screener.js", "IDEV.Api.replayPost(p, {});"),
    "replayGet in a screener page": page("screener-head.js", "IDEV.Api.replayGet(p);"),
    "replayPost with no Api before it in a screener page": page("screener.js", "var f = replayPost;"),
    "a post call in a screener page": page("screener.js", "post(p, {});"),
    "a spaced post call in a screener page": page("screener.js", "post (p, {});"),
    "fetch in a screener page": page("screener.js", 'fetch("/x");'),
    "fetch in a screener page comment": page("screener.js", "// uses fetch"),
    "an api path in a screener page": page("screener.js", 'var u = "/api/state";'),
    "localStorage in the screener model": page("screener-model.js", 'localStorage.setItem("a", "b");'),
    "sessionStorage in a screener page": page("screener.js", "sessionStorage.x = 1;"),
    "a cookie in a screener page": page("screener.js", 'document.cookie = "a=b";'),
    "a form in a screener page": page("screener.js", 'var h = "<form>";'),
    "an upper-case form in a screener page": page("screener.js", 'var h = "<FORM>";'),
    "the pieces rule on the screener route": copy(add(svc, 'var u = "/api/" + "screener";')),
    "the pieces rule on the screener route in a page": page("screener.js", 'var u = "/api/" + "screener";'),
    "another service named in a screener page": page("screener.js", "IDEV.ApprovalsService.approve(1);"),
    "the portfolio service in a screener page": page("screener-table.js", "var s = IDEV.PortfolioService;"),
    "the replay service in a screener page": page("screener.js", "IDEV.ReplayService.create();"),
    "a service named in a screener page comment": page("screener.js", "// IDEV.StrategyService"),
    "bracket access to the Api through IDEV": page("screener.js", 'window.IDEV["A"+"pi"]["g"+"et"]("/x");'),
    "IDEV copied into a variable": page("screener.js", "var X = IDEV;\nX.Api;"),
    "window.IDEV copied into a variable": page("screener-table.js", "var I = window.IDEV;"),
    "bracket access to window for fetch": page("screener.js", 'window["fe"+"tch"]("/x");'),
    "bracket access to window for storage": page("screener.js", 'window["local"+"Storage"];'),
    "an Image request": page("screener.js", "new Image().src = u;"),
    "an assignment to location.href": page("screener.js", 'location.href = "/x";'),
    "an assignment to the location": page("screener.js", 'location = "/x";'),
    "a call to location.assign": page("screener.js", 'window.location.assign("/x");'),
    "an assignment to an element's href": page("screener-table.js", "a.href = u;"),
    "an assignment to an element's src": page("screener-table.js", "img.src = u;"),
    "the model assigning the hash": page("screener-model.js", 'win.location.hash = "#x";'),
    "the screener service missing": (() => { const o = Object.assign({}, base); delete o[svc]; return o; })(),
    "a second Api.get call with the allowed shape": copy(add(svc, 'Api.get("/api/screener?universe=" + "NIFTY50");'))
  };
  for (const [name, files] of Object.entries(bads)) assert.notDeepStrictEqual(postProblems(files), [], name);
  for (const [name, files] of Object.entries(screenerBypassCases(base))) assert.notDeepStrictEqual(postProblems(files), [], name);
  // what must pass: the route in a comment of the Api client, the service as it is, a screener page that names none of the banned words
  assert.deepStrictEqual(postProblems(copy(add(API_CLIENT, "// the Screener's read, GET /api/screener, is made by services/screener-service.js"))), []);
  assert.deepStrictEqual(postProblems(page("screener.js", "// the Screener page draws what the service reads\nvar words = 'fetched and posted; the client is not named; no storage';")), []);
  assert.deepStrictEqual(postProblems(page("screener-model.js", "var pending = 3; var label = 'still being fetched';")), []);
  assert.deepStrictEqual(postProblems(page("screener.js", "var h = String(deps.hash()); if (deps.hash() !== h) { var same = a.href === b; }")), []);
  assert.deepStrictEqual(postProblems(copy(add(svc, 'var note = "reads /api/screen-x is another name";'))), []);
  assert.notDeepStrictEqual(postProblems(page("screener-notes.txt", "reads /api/screener")), []);   // not a .js page file: the route rule still reads every file
});

// System health (stage 9, part B): the same cases as tests/test_next_shell.py (the one-line cases are read from tests/health_scan_cases.json, the same file).
const HEALTH_STUB = [
  "(function () {", '  "use strict";', "  //#region registration", '  var isNode = typeof module !== "undefined" && module.exports;',
  '  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }',
  '  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }',
  "  //#endregion registration", '  var F = link("Format", "../components/format.js");', '  publish("HealthStub", Object.freeze({}));', "})();", ""].join("\n");
// the stub of the Settings page file: a clean page file that also holds the one block text its allowed list names exactly once
const SETTINGS_PAGE_STUB = HEALTH_STUB.replace("  //#endregion registration", () => "  var parts = {};\n  var shown = {ask: function (options) { return parts.Dialog.open(options); }};\n  //#endregion registration");
check("source scan: the health service is four gets and nothing else, and no health page file names a route", () => {
  const files = nextFiles();
  assert.deepStrictEqual(healthProblems(files), []); assert.deepStrictEqual(postProblems(files), []);
  const code = files[HEALTH_SERVICE].split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.deepStrictEqual((code.match(new RegExp(HEALTH_CALL.source, "g")) || []).map((s) => HEALTH_CALL.exec(s)[1]).sort(), HEALTH_PATHS.slice().sort());
  assert.strictEqual((code.match(/\bApi\s*\./g) || []).length, 4); assert.deepStrictEqual(code.match(/"(\/api\/[^"]*)"/g).map((s) => s.slice(1, -1)), HEALTH_PATHS);
  const api = files[API_CLIENT];
  assert.deepStrictEqual(apiListProblems(api).problems, []); assert.deepStrictEqual(Array.from(api.matchAll(/var ([A-Z_]+) = Object\.freeze\(\[/g)).map((m) => m[1]), ["POST_PATHS", "REPLAY_ACTIONS", "SETTINGS_POSTS", "PRACTICE_POSTS", "RESEARCH_POSTS", "ASK_POSTS", "TOOL_POSTS"]);
  assert.ok(!/health/i.test(api.replace(/\/\/ /g, "")), "the Api client names no health address");
  assert.deepStrictEqual(Object.keys(files).filter((k) => HEALTH_PAGE.test(k) && files[k].includes("/api/")), []);
});
check("source scan, by mutation: every way to send from the System health page fails", () => {
  const base = nextFiles(), svc = HEALTH_SERVICE, stub = Object.assign({}, base, {"pages/health.js": HEALTH_STUB});
  assert.deepStrictEqual(postProblems(base), []); assert.deepStrictEqual(postProblems(stub), [], "the stub page file is clean, so every case fails on its own line");
  const put = (rel, text) => Object.assign({}, stub, {[rel]: text}), add = (rel, line) => put(rel, (stub[rel] || "") + "\n" + line + "\n");
  const cases = JSON.parse(require("fs").readFileSync(path.join(__dirname, "health_scan_cases.json"), "utf8"));
  assert.ok(cases.length >= 60);
  const bads = {};
  for (const [name, target, line] of cases) bads[name] = target === "service" ? add(svc, line) : target === "page" ? add("pages/health.js", line) : put("pages/health-model.js", HEALTH_STUB + "\n" + line + "\n");
  Object.assign(bads, {
    "a read taken out of the service": put(svc, base[svc].replace('return Api.get("/api/approvals");', "return Promise.resolve({});")),
    "the service without its block": put(svc, base[svc].replace("//#region registration", "//").replace("//#endregion registration", "//")),
    "the service missing": (() => { const o = Object.assign({}, stub); delete o[svc]; return o; })(),
    "a health page file whose block markers are gone": put("pages/health-x.js", HEALTH_STUB.replace("//#region registration", "//").replace("//#endregion registration", "//")),
    "a health page file whose markers are the wrong way round": put("pages/health-x.js", HEALTH_STUB.replace("//#region registration", "//#X").replace("//#endregion registration", "//#region registration").replace("//#X", "//#endregion registration")),
    "a health page file with a second block": put("pages/health-x.js", HEALTH_STUB + "\n//#region registration\nvar z = 1;\n//#endregion registration\n"),
    "the health route built from pieces in another page": put("pages/overview.js", base["pages/overview.js"] + '\nvar u = "/api/" + "health";\n')
  });
  for (const [name, files] of Object.entries(bads)) assert.notDeepStrictEqual(postProblems(files), [], name);
  const real = base["pages/health-model.js"];   // and the same one-line cases added to the real model file (not the stub): each must fail on its own line
  for (const [name, target, line] of cases) if (target !== "service") assert.notDeepStrictEqual(postProblems(put("pages/health-model.js", real + "\n" + line + "\n")), [], name + " (the real model file)");
  assert.deepStrictEqual(postProblems(put("pages/health-model.js", real)), []);
  for (const rel of ["pages/health.js", "pages/health-view.js"]) {   // the same cases on the real page file and the real view file
    assert.deepStrictEqual(postProblems(Object.assign({}, base, {[rel]: base[rel]})), [], rel);
    for (const [name, target, line] of cases) if (target !== "service") assert.notDeepStrictEqual(postProblems(Object.assign({}, base, {[rel]: base[rel] + "\n" + line + "\n"})), [], name + " (the real " + rel + ")");
  }
  for (const [name, code] of Object.entries(BYPASS_PAGE)) {
    assert.notDeepStrictEqual(postProblems(add("pages/health.js", code)), [], name + " (page, outside the block)");
    assert.notDeepStrictEqual(postProblems(add(svc, code)), [], name + " (service)");
    if (!BYPASS_INSIDE_SKIPPED.includes(name)) assert.notDeepStrictEqual(postProblems(put("pages/health.js", HEALTH_STUB.replace("  //#endregion registration", () => "  " + code + "\n  //#endregion registration"))), [], name + " (page, inside the block)");
  }
  assert.deepStrictEqual(postProblems(add("pages/health.js", "// the health page draws what the service reads\nvar words = 'fetched and posted; the client is not named; no storage';")), []);
  assert.deepStrictEqual(postProblems(put("pages/health-model.js", HEALTH_STUB + "\nvar pending = 3; var label = 'still being fetched';\n")), []);
  assert.notDeepStrictEqual(postProblems(add(svc, 'var note = "reads /api/screen-x is another name";')), [], "a health service names no other address");
  assert.deepStrictEqual(postProblems(add(API_CLIENT, "// the health page's reads are made by services/health-service.js")), []);
});
check("shell: the health service and model load after what they use and before the gallery, once each", () => {
  const html = require("fs").readFileSync(path.join(A_DIR, "index.html"), "utf8"), at = (n) => { const i = html.indexOf('/next/static/' + n + '"'); assert.ok(i > 0, n); return i; };
  const order = ["components/format.js", "services/service-util.js", "services/api-client.js", "services/screener-service.js", "services/health-service.js", "state/loader.js", "app.js", "pages/screener.js", "pages/health-model.js", "pages/health-view.js", "pages/health.js", "pages/gallery.js"];
  const pos = order.map(at); assert.deepStrictEqual(pos, pos.slice().sort((a, b) => a - b)); assert.strictEqual(html.split("/health-service.js\"").length - 1, 1); assert.strictEqual(html.split("/health-model.js\"").length - 1, 1); for (const f of ["health-view.js", "health.js"]) assert.strictEqual(html.split("/" + f + '"').length - 1, 1, f); assert.strictEqual(html.split("styles/health.css").length - 1, 1);
});
check("shell: the Screener's service, model, table and page load after what they use and before the pages that use them", () => {
  const html = require("fs").readFileSync(path.join(A_DIR, "index.html"), "utf8"), at = (n) => { const i = html.indexOf('/next/static/' + n + '"'); assert.ok(i > 0, n); return i; };
  const order = ["components/format.js", "services/service-util.js", "services/api-client.js", "services/replay-service.js", "services/screener-service.js", "state/loader.js", "state/address.js", "app.js", "pages/replay.js", "pages/screener-model.js", "pages/screener-table.js", "pages/screener-drawer.js", "pages/screener.js", "pages/gallery.js"];
  const pos = order.map(at); assert.deepStrictEqual(pos, pos.slice().sort((a, b) => a - b));
  for (const f of ["screener-service.js", "screener-model.js", "screener-table.js", "screener-drawer.js", "screener.js"]) assert.strictEqual(html.split("/" + f + '"').length - 1, 1, f);
  assert.strictEqual(html.split("styles/screener.css").length - 1, 1);
});
check("shell: the brand reads Trading / Workstation, the tab title says Trading, and nothing else was renamed", () => {
  const html = require("fs").readFileSync(path.join(__dirname, "..", "trading_agent", "ui", "next", "index.html"), "utf8");
  assert.ok(html.includes('<div class="brand"><span class="logo" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false"><polyline points="3 17 9 11 13 15 21 7"></polyline><polyline points="15 7 21 7 21 13"></polyline></svg></span><div class="brand-text"><strong>Trading</strong><span>Workstation</span></div></div>'));
  assert.ok(html.includes('<link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png">') && html.includes('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">') && !/manifest/i.test(html)); assert.ok(html.includes("<title>Overview · Trading</title>")); assert.ok(html.includes('data-shell="idev25"'));
  assert.ok(require("fs").readFileSync(path.join(__dirname, "..", "trading_agent", "ui", "next", "app.js"), "utf8").includes('document.title = name + " · Trading"'));
});
check("shell: every destination has an inline icon that is hidden from assistive tech, and the label and current page stay", () => {
  const h = A.navHtml("deals", {});
  for (const d of A.DESTINATIONS) assert.ok(new RegExp('href="#' + d.id + '"[^>]*>(<svg class="icon"[^>]*aria-hidden="true"[^>]*>.*?</svg>)<span class="nav-label">' + (d.bar || d.label) + "</span>").test(h), d.id);
  assert.ok(/aria-current="page"[^>]*><svg/.test(h)); assert.strictEqual((h.match(/<svg/g) || []).length, 8); assert.ok(!/<img|<i |font-face|src=|url\(/i.test(h));
});
check("shell: the header says NSE open or closed only when the engine says so, with a dot and the word, and the IST day", () => {
  const st = {ok: true, value: {now: "2026-12-15T05:00:00+00:00"}};
  const m = (o) => A.marketHtml({ok: true, value: o}, st);
  assert.ok(m({market_open: true}).includes("NSE open") && m({market_open: true}).includes('data-open="true"') && m({market_open: true}).includes("15 Dec 2026"));
  assert.ok(m({market_open: false}).includes("NSE closed") && m({market_open: false}).includes('data-open="false"'));
  for (const bad of ["true", 1, null, undefined, "open"]) assert.ok(!/NSE/.test(m({market_open: bad})), String(bad));
  assert.strictEqual(A.marketHtml({ok: false, error: {status: 500}}, st), "15 Dec 2026"); assert.strictEqual(A.marketHtml({ok: false}, {ok: false}), "");
  assert.ok(!/NaN|undefined|null/.test(A.marketHtml({ok: true, value: {market_open: true}}, {ok: true, value: {now: "garbage"}})));
  assert.strictEqual(F_.istDay("2026-12-14T20:00:00+00:00"), "15 Dec 2026"); assert.strictEqual(F_.istDay("2026-12-14T20:00:00"), "time not known");
  const paints = []; const els = {market: {set innerHTML(v) { paints.push(v); }}, mode: null, asof: null, banner: null, stop: null};
  const p = A.makePainter(els); const view = {mode: {badge: "recommend", text: "x"}, asOf: null, offers: 0, halted: false}; p(view, false, "NSE open"); p(view, false, "NSE open"); p(view, false, ""); assert.deepStrictEqual(paints, ["NSE open", ""]);
});

// ---- the header's confirmed Stop and the shared state read (final review, round 2) ---------------------------------------------------------------
const flushH = async (k) => { for (let i = 0; i < (k || 30); i++) await Promise.resolve(); };
const deferH = () => { let res, rej; const p = new Promise((a, b) => { res = a; rej = b; }); return {p, res, rej}; };
const stateOf = (halted) => ({now: "2026-12-15T05:00:00+00:00", page: "live", halt: halted ? {text: "stopped", at: "2026-12-15T10:30:00+05:30"} : null, settings: {auto_trade: false, real_orders_persisted: false, auto_trade_persisted: false}});
// The header exactly as start() wires it (makeHeaderCore), over a fake engine whose answer is the snapshot taken when each read BEGINS.
function headerRig() {
  const r = {clock: 1e12, halted: false, loads: [], posts: [], held: null, shared: null, core: null, views: []};
  r.shared = A.makeSharedState({load: () => { const snap = stateOf(r.halted), d = deferH(); r.loads.push({d, snap}); return d.p.then(() => { if (d.fail) throw {status: 0, message: "x"}; return snap; }); }, now: () => r.clock});
  r.answer = (i, fail) => { const l = r.loads[i]; if (fail) l.d.fail = true; l.d.res(); };
  r.core = A.makeHeaderCore({shared: r.shared, getJson: (p) => Promise.resolve(p === "/api/approvals" ? {on: true, mode: "dry", open: []} : {market_open: true}),
    post: (p, b) => { r.posts.push(p); if (!r.postFail) r.halted = true; return r.postFail ? Promise.reject({status: 500, message: "no"}) : Promise.resolve({ok: true, summary: "stopped"}); },
    confirm: () => Promise.resolve(true), toast() {}, clock: () => r.clock, changed: () => { r.views.push(r.core && r.core.view()); }});
  r.settleAll = async () => { for (let i = 0; i < 6; i++) { await flushH(); r.loads.forEach((l) => { if (!l.done) { l.done = true; l.d.res(); } }); } await flushH(); };
  return r;
}
acheck("header: the exact sequence (not halted cached, Stop confirmed, the read after it fails, 10 s later a focus refresh): the header stays STOPPED and the cached pre-stop answer is never served", async () => {
  const r = headerRig(); r.core.refresher.refresh(); await flushH(); r.answer(0); await flushH(); assert.strictEqual(r.core.view().halted, false); assert.strictEqual(r.core.view().known, true);
  const stopping = r.core.stop(); await flushH(); assert.deepStrictEqual(r.posts, ["/api/kill-switch"]);
  await flushH(); assert.ok(r.loads.length >= 2, "the forced refresh after the stop reads again"); r.answer(r.loads.length - 1, true); await stopping; await flushH();   // the fresh read FAILS
  assert.strictEqual(r.core.view().halted, true); assert.strictEqual(A.stopView(r.core.view(), r.core.busy()).disabled, true);
  r.clock += 10000; const n = r.loads.length; r.core.refresher.refresh(); await flushH(); assert.strictEqual(r.loads.length, n + 1, "the cached pre-stop answer is not served: a new read begins"); r.answer(r.loads.length - 1); await flushH();
  assert.strictEqual(r.core.view().halted, true, "the new read says halted"); assert.strictEqual(A.stopView(r.core.view(), r.core.busy()).disabled, true);
  assert.ok(r.views.every((v, i) => i < 1 || v.known === false || v.halted === true || r.views.indexOf(v) < 1), "no view after the stop shows the engine as running");
});
acheck("header: the hold is ended only by an answer from a read that began AFTER the stop was confirmed; an older answer shows STOPPED (within 5 minutes) or 'Mode not known' (after), never running", async () => {
  const r = headerRig(); r.core.refresher.refresh(); await flushH(); r.answer(0); await flushH();
  r.clock += 30000; r.core.refresher.refresh(); await flushH();   // a read A is in flight (it began before the stop: the engine said running then)
  const aIdx = r.loads.length - 1; const stopping = r.core.stop(); await flushH(); await flushH();   // the stop is confirmed and sent while A is in flight
  r.answer(aIdx); await flushH(); assert.strictEqual(r.core.view().halted, true, "the in-flight pre-stop answer does not end the hold"); assert.strictEqual(r.core.view().known, true);
  r.answer(r.loads.length - 1); await stopping; await flushH(); assert.strictEqual(r.core.view().halted, true);   // the forced read after the stop: halted
  // an old answer after the 5-minute hold has run out is "not known", not "running"
  const q = headerRig(); q.core.refresher.refresh(); await flushH(); q.answer(0); await flushH(); q.core.stop(); await flushH(); await flushH(); q.answer(q.loads.length - 1, true); await flushH(); assert.strictEqual(q.core.view().halted, true);
  q.clock += A.STOP_HOLD_MS + 1000; const vs = A.makeViewState(() => q.clock); vs.markStopped(5); const run = {known: true, halted: false, mode: {badge: "dry", text: "d"}, asOf: null, offers: 0};
  assert.strictEqual(vs.apply(run, 5).halted, true, "an answer from a read at or before the stop: held"); q.clock += A.STOP_HOLD_MS + 1000; const v2 = vs.apply(run, 5); assert.strictEqual(v2.known, false); assert.ok(!v2.halted, "after the hold: Mode not known");
  assert.strictEqual(vs.apply(run, 6).known, true, "a read begun after the stop ends it, as in stage 1"); assert.strictEqual(vs.apply(run, 7).halted, false);
});
acheck("header: a Stop whose request fails changes nothing except that nothing from before it is served again", async () => {
  const r = headerRig(); r.postFail = true; r.core.refresher.refresh(); await flushH(); r.answer(0); await flushH(); const n0 = r.loads.length;
  const stopping = r.core.stop(); await flushH(); await flushH(); r.halted = false; r.answer(r.loads.length - 1); await stopping; await flushH();
  assert.strictEqual(r.core.view().halted, false, "no hold after a failed stop"); assert.ok(r.loads.length > n0, "a read began after the request was sent"); r.clock += 1000; const n1 = r.loads.length; r.core.refresher.refresh(); await flushH(); assert.ok(r.loads.length >= n1);
  const q = headerRig(); q.core.refresher.refresh(); await flushH(); q.answer(0); await flushH(); q.shared.forget(); const m = q.loads.length; q.core.refresher.refresh(); await flushH(); assert.strictEqual(q.loads.length, m + 1, "forget(): the cached answer is gone");
});
check("header: never takes an answer from a read that began before the one it showed last (monotonic by read sequence)", () => {
  const vs = A.makeViewState(() => 1e12), a = {known: true, halted: false, mode: {badge: "dry", text: "a"}, asOf: null, offers: 0}, b = {known: true, halted: true, mode: {badge: "stopped", text: "b"}, asOf: null, offers: 0};
  assert.strictEqual(vs.apply(a, 5).mode.text, "a"); assert.strictEqual(vs.apply(b, 6).mode.text, "b"); assert.strictEqual(vs.apply(a, 4).mode.text, "b", "an older read is ignored"); assert.strictEqual(vs.apply(a, 6).mode.text, "a", "the same read again is fine"); assert.strictEqual(vs.apply(b, 9).mode.text, "b");
  const old = A.makeViewState(() => 1e12); assert.strictEqual(old.apply(a).mode.text, "a"); old.markStopped(); assert.strictEqual(old.apply(a).halted, true, "fail closed: with no sequence on either side the hold is never ended");
  assert.strictEqual(old.apply(a, 99).halted, true, "nor when only the answer has one"); const o2 = A.makeViewState(() => 1e12); o2.markStopped(7); assert.strictEqual(o2.apply(a).halted, true, "nor when only the stop has one"); assert.strictEqual(o2.apply(a, 8).halted, false);
});
// ---- re-review round 3 (written by the coordinator) ----
acheck("header: a read that BEGAN after the stop request was sent but was answered before the engine wrote HALT cannot end the hold (the race)", async () => {
  // hold the POST open: the engine has not written HALT yet when a focus refresh begins a read
  let release;
  const h = {clock: 1e12, halted: false, loads: [], views: []};
  h.shared = A.makeSharedState({load: () => { const snap = stateOf(h.halted), d = deferH(); h.loads.push({d, snap}); return d.p.then(() => { if (d.fail) throw {status: 0, message: "x"}; return snap; }); }, now: () => h.clock});
  h.core = A.makeHeaderCore({shared: h.shared, getJson: (p) => Promise.resolve(p === "/api/approvals" ? {on: true, mode: "dry", open: []} : {market_open: true}),
    post: () => new Promise((res) => { release = () => { h.halted = true; res({ok: true, summary: "s"}); }; }), confirm: () => Promise.resolve(true), toast() {}, clock: () => h.clock, changed: () => { h.views.push(h.core && h.core.view()); }});
  h.core.refresher.refresh(); await flushH(); h.loads[0].d.res(); await flushH(); assert.strictEqual(h.core.view().known, true); assert.strictEqual(h.core.view().halted, false);
  const stopping = h.core.stop(); await flushH(); await flushH();                 // the request is sent and still open
  const before = h.loads.length; h.core.refresher.refresh({force: true}); await flushH(); assert.strictEqual(h.loads.length, before + 1, "a read begins while the request is open");
  const racing = h.loads.length - 1;                                            // its snapshot says NOT halted
  release(); await flushH(); await flushH();                                    // the engine writes HALT and confirms
  assert.strictEqual(h.core.view().halted, true);
  h.loads[racing].d.res(); await flushH();                                      // the racing read answers "not halted"
  assert.strictEqual(h.core.view().halted, true, "LOST STOP: the racing read ended the hold");
  h.loads.forEach((l, i) => { if (i > racing) { l.d.fail = true; l.d.res(); } }); await stopping; await flushH();   // the read after the stop fails
  assert.strictEqual(h.core.view().halted, true); h.clock += 10000; h.core.refresher.refresh(); await flushH(); h.loads[h.loads.length - 1].d.res(); await flushH();
  assert.strictEqual(h.core.view().halted, true, "and a later read shows the halt");
  const seen = h.views.slice(h.views.findIndex((v) => v && v.halted === true)); assert.ok(seen.every((v) => v.halted === true || v.known === false), "after the confirmed stop no view shows the engine as running");
});
acheck("header: after a stop request that FAILS the header says it does not know, never 'running' from before the attempt, and the Stop button stays off until the read after it settles", async () => {
  const r = headerRig(); r.postFail = true; r.core.refresher.refresh(); await flushH(); r.answer(0); await flushH(); assert.strictEqual(r.core.view().known, true); assert.strictEqual(r.core.view().halted, false);
  r.halted = true;   // the request DOES reach the engine, though its answer is lost
  const from = r.views.length, n0 = r.loads.length; const stopping = r.core.stop(); await flushH(); await flushH(); await flushH();
  assert.ok(r.loads.length > n0, "a read began after the attempt"); const v = r.core.view();
  assert.strictEqual(v.known, false, "not known while the read after the attempt is open"); assert.ok(/stop went through/.test(v.mode.text), v.mode.text);
  assert.strictEqual(r.core.busy(), true, "busy until that read settles"); assert.strictEqual(A.stopView(v, r.core.busy()).disabled, true);
  assert.strictEqual(await r.core.stop(), "busy", "a press now is refused, and the button says so (it is off)");
  r.answer(r.loads.length - 1); assert.strictEqual(await stopping, "failed"); await flushH();
  assert.strictEqual(r.core.view().halted, true, "the read after the attempt shows the halt"); assert.strictEqual(r.core.busy(), false);
  assert.ok(r.views.slice(from + 1).every((x) => !(x.known === true && x.halted !== true)), "no view after the attempt showed the engine as running");
  // and when that read fails too: still not known, the button usable again, and an OLD answer can never bring "running" back
  const q = headerRig(); q.postFail = true; q.core.refresher.refresh(); await flushH(); q.answer(0); await flushH(); const st = q.core.stop(); await flushH(); await flushH(); await flushH();
  q.answer(q.loads.length - 1, true); assert.strictEqual(await st, "failed"); await flushH(); assert.strictEqual(q.core.view().known, false); assert.strictEqual(q.core.busy(), false);
  assert.deepStrictEqual(A.stopView(q.core.view(), q.core.busy()), {disabled: false, label: "Stop"}, "Stop can be pressed again");
  q.halted = false; q.clock += 1000; q.core.refresher.refresh(); await flushH(); q.answer(q.loads.length - 1); await flushH(); assert.strictEqual(q.core.view().known, true, "a read begun after the attempt is believed"); assert.strictEqual(q.core.view().halted, false);
});
check("view state: after an unsure stop only a read begun after it may say running; a halt is always believed; a confirmed stop is not downgraded", () => {
  const run = {known: true, halted: false, mode: {badge: "dry", text: "d"}, asOf: null, offers: 0}, halt = {known: true, halted: true, mode: {badge: "stopped", text: "s"}, asOf: null, offers: 0};
  const vs = A.makeViewState(() => 1e12); vs.apply(run, 2); assert.strictEqual(vs.markUnsure(4).known, false);
  assert.strictEqual(vs.apply(run, 4).known, false, "a read at the attempt"); assert.strictEqual(vs.apply(run).known, false, "no sequence: not believed");
  assert.strictEqual(vs.apply(halt, 4).halted, true, "a halt is believed from any read"); assert.strictEqual(vs.apply(run, 5).known, true, "a read begun after it"); assert.strictEqual(vs.apply(run, 6).halted, false);
  const u = A.makeViewState(() => 1e12); u.markUnsure(); assert.strictEqual(u.apply(run, 50).known, false, "no sequence at the attempt: nothing but a halt is believed until a confirmed state"); assert.strictEqual(u.apply(halt, 51).halted, true);
  const c = A.makeViewState(() => 1e12); c.markStopped(3); assert.strictEqual(c.markUnsure(4).halted, true, "a confirmed stop stays STOPPED");
});
acheck("shared state: an answer that cannot be copied is a failed read and never leaves the read stuck in flight", async () => {
  let n = 0; const deep = () => { let x = {v: 1}; for (let i = 0; i < 200000; i++) x = {a: x}; return x; };
  const sh = A.makeSharedState({load: () => Promise.resolve(++n === 1 ? deep() : {v: n}), now: () => 1e12});
  const first = await sh.read({maxAgeMs: 20000}); assert.strictEqual(first.ok, false, "a failed read, not a thrown one"); assert.strictEqual(typeof first.seq, "number");
  const second = await sh.read({maxAgeMs: 20000}); assert.strictEqual(second.ok, true, "the next read is a NEW request"); assert.strictEqual(second.data.v, 2); assert.strictEqual(n, 2);
});

acheck("shared state: ordered by read sequence and never by the clock: a 10-minute backward jump, a forward jump and a clock that is not a number cannot wedge the cache", async () => {
  let clock = 1e12, n = 0; const sh = A.makeSharedState({load: () => Promise.resolve({v: ++n}), now: () => clock});
  assert.strictEqual((await sh.read({maxAgeMs: 20000})).data.v, 1); clock += 5000; assert.strictEqual((await sh.read({maxAgeMs: 20000})).data.v, 1, "young: served");
  clock -= 600000; assert.strictEqual((await sh.read({maxAgeMs: 20000})).data.v, 2, "10 minutes back: the cache is expired, never young"); assert.strictEqual((await sh.read({maxAgeMs: 20000})).data.v, 2, "and the newer read replaced the one 'from the future'");
  clock += 600000 + 21000; assert.strictEqual((await sh.read({maxAgeMs: 20000})).data.v, 3, "forward: old");
  clock = NaN; assert.strictEqual((await sh.read({maxAgeMs: 20000})).data.v, 4, "NaN clock: expired"); assert.strictEqual((await sh.read({maxAgeMs: 20000})).data.v, 5, "and never served");
  clock = Infinity; assert.strictEqual((await sh.read({maxAgeMs: 20000})).data.v, 6); clock = 1e12; assert.strictEqual((await sh.read({maxAgeMs: 20000})).data.v, 7, "back to a real clock: reads, then serves"); assert.strictEqual((await sh.read({maxAgeMs: 20000})).data.v, 7);
  // order by sequence: a slow older read that ends after a newer one never replaces it, whatever the clock says
  let gates = []; let t = 5e11; const s2 = A.makeSharedState({load: () => { const d = deferH(); gates.push(d); return d.p; }, now: () => t}); const slow = s2.read({fresh: true}); await flushH(); t = 4e11; const quick = s2.read({fresh: true}); await flushH();
  gates[1].res({v: "newer"}); await quick; gates[0].res({v: "older"}); await slow; t = 4e11 + 1000; assert.strictEqual((await s2.read({maxAgeMs: 20000})).data.v, "newer");
});
acheck("shared state: `at` is when the read BEGAN, so a slow read does not look younger than it is; forget() drops what is held and what is in flight; every caller gets its own copy", async () => {
  let clock = 1000; const gates = []; const sh = A.makeSharedState({load: () => { const d = deferH(); gates.push(d); return d.p; }, now: () => clock});
  const p = sh.read({maxAgeMs: 20000}); await flushH(); clock = 16000; gates[0].res({v: 1}); assert.strictEqual((await p).at, 1000, "begun at 1000, answered at 16000"); clock = 21001; const q = sh.read({maxAgeMs: 20000}); await flushH(); assert.strictEqual(gates.length, 2, "21 s after it began: not young");
  gates[1].res({v: 2}); await q;
  const f = sh.read({maxAgeMs: 20000}); await flushH(); const n = gates.length; sh.forget(); const g = sh.read({maxAgeMs: 20000}); await flushH(); assert.strictEqual(gates.length, n + 1, "forget(): a plain caller no longer shares the read in flight"); gates[n].res({v: "after"}); gates[n - 1] && gates[n - 1].res({v: "before"}); await Promise.all([f, g]);
  assert.strictEqual((await sh.read({maxAgeMs: 20000})).data.v, "after", "what was in flight at forget() is not kept");
  const a = await sh.read({maxAgeMs: 20000}), b = await sh.read({maxAgeMs: 20000}); a.data.v = "changed"; a.data.extra = [1]; assert.strictEqual(b.data.v, "after"); assert.strictEqual((await sh.read({maxAgeMs: 20000})).data.v, "after", "a page changing its copy changes nobody's");
  const deep = A.makeSharedState({load: () => Promise.resolve({a: {b: [{c: 1}]}}), now: () => 1}); const d1 = await deep.read({maxAgeMs: 5}), d2 = await deep.read({maxAgeMs: 5}); d1.data.a.b[0].c = 9; assert.strictEqual(d2.data.a.b[0].c, 1);
});

acheck("show() wiring: on #replay the badge and .shell[data-context=replay] are set and on any other page both are cleared; the day is reset on every page change; the mode badge is never touched", async () => {
  const mk = (id) => { const attrs = {}, ls = {}; const e = {id, innerHTML: "", textContent: "", disabled: false, attrs, style: {}, classList: {add() {}, remove() {}, contains: () => false},
    setAttribute(k, v) { attrs[k] = String(v); }, removeAttribute(k) { delete attrs[k]; }, getAttribute(k) { return k in attrs ? attrs[k] : null; },
    addEventListener(t, f) { (ls[t] = ls[t] || []).push(f); }, removeEventListener() {}, focus() {}, querySelector: () => null, querySelectorAll: () => [], appendChild(c) { return c; }, insertBefore(c) { return c; }, contains: () => false, closest: () => null, ls}; return e; };
  const els = {}; ["nav", "nav-more", "navlist", "title", "page", "stop", "mode", "context", "market", "asof", "banner"].forEach((i) => { els[i] = mk(i); }); els.nav.hasAttribute = (k) => k in els.nav.attrs;
  const shell = mk("shell"); const docLs = {}, winLs = {};
  const saved = {document: global.document, window: global.window, fetch: global.fetch, MutationObserver: global.MutationObserver};
  global.MutationObserver = function () { this.observe = () => {}; };
  global.window = {location: {hash: "#replay"}, addEventListener: (t, f) => { (winLs[t] = winLs[t] || []).push(f); }, setInterval: () => 1, clearInterval() {}, IDEV: {}};
  global.document = {hidden: true, readyState: "complete", title: "", body: mk("body"), documentElement: mk("html"), getElementById: (i) => els[i] || null,
    querySelector: (sel) => sel === ".shell" ? shell : sel === ".skip-link" ? null : null, querySelectorAll: () => [], createElement: () => mk("x"), addEventListener: (t, f) => { (docLs[t] = docLs[t] || []).push(f); }, removeEventListener() {}, activeElement: null};
  global.fetch = () => Promise.reject(new Error("no network in this test"));
  try {
    const rendered = [];
    A.register("replay", {render: () => { rendered.push("replay"); }, leave: () => {}}); A.register("overview", {render: () => { rendered.push("overview"); }, leave: () => {}});
    A.start();
    assert.deepStrictEqual(rendered, ["replay"]);
    assert.strictEqual(shell.attrs["data-context"], "replay", "the edge is on");
    assert.ok(els.context.innerHTML.includes('data-context="replay"') && els.context.innerHTML.includes("Replay · past prices · practice money · nothing here reaches Groww"), els.context.innerHTML);
    const modeAtReplay = els.mode.innerHTML;
    A.setContextDay("2021-03-15");
    assert.ok(els.context.innerHTML.includes("replay date 15 Mar 2021"), "the day is painted");
    assert.strictEqual(shell.attrs["data-context"], "replay");
    global.window.location.hash = "#overview"; winLs.hashchange.forEach((f) => f());
    assert.deepStrictEqual(rendered, ["replay", "overview"]);
    assert.strictEqual(els.context.innerHTML, "", "the badge is gone on another page"); assert.ok(!("data-context" in shell.attrs), "the edge is gone on another page");
    global.window.location.hash = "#replay"; winLs.hashchange.forEach((f) => f());
    assert.ok(!els.context.innerHTML.includes("replay date"), "the day was reset when the page changed: " + els.context.innerHTML);
    assert.ok(els.context.innerHTML.includes("Replay · past prices") && shell.attrs["data-context"] === "replay");
    assert.ok(!/Paper trading only/i.test(els.context.innerHTML + els.mode.innerHTML)); assert.ok(!els.mode.innerHTML.includes("Replay ·"), modeAtReplay);
    global.window.location.hash = "#nope"; winLs.hashchange.forEach((f) => f()); assert.ok(!("data-context" in shell.attrs));
  } finally { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete global[k]; else global[k] = saved[k]; } }
});

// ---- Settings (stage 9, part C): the third list of sending addresses (the same cases as tests/test_next_shell.py; the one-line cases are read from tests/settings_scan_cases.json, the same file) ----
check("source scan: the settings sends are exactly the seven, and only the Api client and the settings service name them", () => {
  const files = nextFiles();
  assert.deepStrictEqual(settingsProblems(files), []); assert.deepStrictEqual(postProblems(files), []);
  const api = files[API_CLIENT], found = Array.from(api.matchAll(SETTINGS_LIST));
  assert.deepStrictEqual(settingsListProblems(api), []); assert.strictEqual(found.length, 1); assert.strictEqual(countOf(api, "var SETTINGS_POSTS"), 1);
  assert.deepStrictEqual(Array.from(found[0][1].matchAll(/"([^"]+)"/g)).map((m) => m[1]), SETTINGS_PATHS);
  assert.deepStrictEqual(apiListProblems(api).problems, []); assert.deepStrictEqual(POST_PATHS.map((l) => countOf(api, '"' + l + '"')), [1, 1, 1, 1, 1, 1]);
  assert.deepStrictEqual(Array.from(api.matchAll(REPLAY_DEF))[0][1].match(/"([^"]+)"/g).map((x) => x.slice(1, -1)), REPLAY_WORDS);
  assert.deepStrictEqual(SETTINGS_PATHS.map((l) => countOf(found[0][1], '"' + l + '"')), [1, 1, 1, 1, 1, 1, 1]);   // each path once, in the one frozen list
  // ... and nowhere else in the file, but for the one path the practice list (stage 9b) holds too: the reset, once in each list
  assert.deepStrictEqual(SETTINGS_PATHS.map((l) => countOf(api, '"' + l + '"')), [1, 1, 1, 1, 1, 1, 2]); assert.strictEqual(SETTINGS_PATHS[6], "/api/reset"); assert.deepStrictEqual(SETTINGS_PATHS.filter((l) => PRACTICE_PATHS.includes(l)), ["/api/reset"]);
  for (const name of ["settingsPost"].concat(SETTINGS_PATHS))   // (the practice service, once it is written, may name the reset too: only as its exact practice call)
    assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes(name)).sort(), SETTINGS_FILES.concat(name === "/api/reset" && files[PRACTICE_SERVICE] !== undefined && files[PRACTICE_SERVICE].includes(name) ? [PRACTICE_SERVICE] : []).sort(), name);   // (the practice service may write the one shared path, once it sends; today it only reads)
  assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes("SETTINGS_POSTS")), [API_CLIENT]);
  assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes("SettingsService")).sort(), ["pages/settings.js", SETTINGS_SERVICE]);   // the page that finds the service in the browser, and the service itself
  assert.ok(!api.includes("/api/groww-test") && !files[SETTINGS_SERVICE].includes("/api/groww-test"));
  const svc = files[SETTINGS_SERVICE], code = svc.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.deepStrictEqual((code.match(/Api\.settingsPost\([^)]*\)/g) || []).map((c) => SETTINGS_CALL.exec(c)[1]).sort(), SETTINGS_PATHS.slice().sort());
  assert.strictEqual((code.match(/\bApi\s*\./g) || []).length, 7); assert.strictEqual(countOf(code, "settingsPost"), 7);
  assert.deepStrictEqual((code.match(/"(\/api\/[^"]*)"/g) || []).map((x) => x.slice(1, -1)).sort(), SETTINGS_PATHS.slice().sort());
  assert.strictEqual(countOf(svc, SETTINGS_WORDS_LINE), 1); assert.strictEqual(settingsWords(svc).length, 4);
  assert.ok(!/\b(?:get|post|replayPost|replayGet)\s*\(/.test(code) && !svc.includes("fetch"));
});
const SETTINGS_TEXT_API = {
  "an eighth path in the list": (a) => a.replace('    "/api/reset"\n', '    "/api/reset",\n    "/api/groww-test"\n'),
  "an eighth path, the kill switch": (a) => a.replace('    "/api/reset"\n', '    "/api/reset",\n    "/api/kill-switch"\n'),
  "an eighth path, an approvals action": (a) => a.replace('    "/api/reset"\n', '    "/api/reset",\n    "/api/approvals/approve"\n'),
  "a path dropped": (a) => a.replace('    "/api/digest/preview",\n', ""),
  "a path changed": (a) => a.replace('"/api/reset"', '"/api/resets"'),
  "a path changed to a longer one": (a) => a.replace('"/api/settings"', '"/api/settings/"'),
  "a path changed in case": (a) => a.replace('"/api/settings"', '"/api/Settings"'),
  "a path twice, another dropped": (a) => a.replace('    "/api/digest/preview",\n', '    "/api/reset",\n'),
  "a path swapped for a query": (a) => a.replace('"/api/settings"', '"/api/settings?x=1"'),
  "an expression in the list": (a) => a.replace('"/api/reset"', '"/api/re" + "set"'),
  "a single-quoted path": (a) => a.replace('"/api/reset"', "'/api/reset'"),
  "the list not frozen": (a) => a.replace("var SETTINGS_POSTS = Object.freeze([", "var SETTINGS_POSTS = (["),
  "the list written twice": (a) => a + '\nvar SETTINGS_POSTS = Object.freeze(["/api/settings"]);\n',
  "the list gone": (a) => a.replace(SETTINGS_LIST, ""),
  "the list used other than as indexOf": (a) => a.replace("SETTINGS_POSTS.indexOf(p) >= 0", "SETTINGS_POSTS.slice().indexOf(p) >= 0"),
  "the list used as a whole": (a) => a.replace("SETTINGS_POSTS.indexOf(p) >= 0", "SETTINGS_POSTS.length > 0"),
  "the six-path list given a settings path": (a) => a.replace('    "/api/approvals/reject"\n', '    "/api/approvals/reject",\n    "/api/settings"\n')
};
check("source scan: the settings page cannot reach an approvals send, not even from its registration block", () => {
  const base = nextFiles(); assert.deepStrictEqual(postProblems(base), []);
  const page = base["pages/settings.js"];
  for (const words of ["ApprovalsService", ".approve(", ".review(", ".reject("]) assert.ok(!page.includes(words), words);
  const hand = "cancelAsk: function () { parts.Dialog.cancelOpen(); },"; assert.strictEqual(page.split(hand).length, 2);
  for (const sends of ["approve", "review", "reject"]) {   // the reviewer's bypass: a dep that calls the service's sending function, used from the page
    const sneaked = page.replace(hand, () => hand + " sneak: function (id) { return parts.Approvals." + sends + "(id); },").replace("function render(el) {\n      teardown();", () => 'function render(el) {\n      deps.sneak("x");\n      teardown();');
    assert.notStrictEqual(sneaked, page);
    assert.ok(postProblems(Object.assign({}, base, {"pages/settings.js": sneaked})).some((p) => p.includes("a settings page file names ." + sends + "(")), sends);
  }
  const whole = page.replace("Health: window.IDEV.HealthService,", () => "Approvals: window.IDEV.ApprovalsService,"); assert.notStrictEqual(whole, page);
  assert.ok(postProblems(Object.assign({}, base, {"pages/settings.js": whole})).some((p) => p.includes("a settings page file names ApprovalsService")));
});
check("source scan, by mutation: every way round the settings list fails", () => {
  const base = nextFiles(), stub0 = Object.assign({}, base, {"pages/settings.js": SETTINGS_PAGE_STUB, "pages/settings-model.js": HEALTH_STUB});
  assert.deepStrictEqual(postProblems(base), []); assert.deepStrictEqual(postProblems(stub0), [], "the stub page files are clean, so every case fails on its own line");
  const put = (rel, text) => Object.assign({}, stub0, {[rel]: text});
  const variant = (target, line) => {
    if (target === "service") return put(SETTINGS_SERVICE, stub0[SETTINGS_SERVICE] + "\n" + line + "\n");
    if (target === "page") return put("pages/settings.js", SETTINGS_PAGE_STUB + "\n" + line + "\n");
    if (target === "model") return put("pages/settings-model.js", HEALTH_STUB + "\n" + line + "\n");
    const rel = target === "api-client" ? API_CLIENT : target.slice(target.indexOf(":") + 1);
    return put(rel, stub0[rel] + "\n" + line + "\n");
  };
  const bads = {};
  for (const [name, target, line] of SETTINGS_CASES) bads[name] = variant(target, line);
  assert.ok(SETTINGS_CASES.length >= 100 && Object.keys(bads).length === SETTINGS_CASES.length);
  const wrong = SETTINGS_CASES.filter((c) => !postProblems(bads[c[0]]).some((p) => p.includes(c[3]))).map((c) => c[0] + " (" + c[3] + ")");   // a case must fail on the rule it names
  assert.deepStrictEqual(wrong, []); assert.ok(SETTINGS_CASES.every((c) => c.length > 3), "every settings case names its rule");
  for (const [name, edit] of Object.entries(SETTINGS_TEXT_API)) { const edited = edit(base[API_CLIENT]); assert.notStrictEqual(edited, base[API_CLIENT], name); bads[name] = put(API_CLIENT, edited); }
  const svc = base[SETTINGS_SERVICE], one = 'return Api.settingsPost("/api/reset", body);';
  assert.ok(svc.includes(one));
  Object.assign(bads, {
    "a call taken out of the service": put(SETTINGS_SERVICE, svc.replace(one, () => "return Promise.resolve({});")),
    "a call to another path in the service": put(SETTINGS_SERVICE, svc.replace(one, () => 'return Api.settingsPost("/api/groww-test", body);')),
    "a call with a computed path in the service": put(SETTINGS_SERVICE, svc.replace(one, () => "return Api.settingsPost(path, body);")),
    "a call whose body is not the variable": put(SETTINGS_SERVICE, svc.replace(one, () => 'return Api.settingsPost("/api/reset", {x: 1});')),
    "the preview call changed": put(SETTINGS_SERVICE, svc.replace('function sendPreview(Api, body) { return Api.settingsPost("/api/digest/preview", body); }', () => 'function sendPreview(Api, body) { return Api.settingsPost("/api/digest/preview", body, 1); }')),
    "the service without its block": put(SETTINGS_SERVICE, svc.replace("//#region registration", "//").replace("//#endregion registration", "//")),
    "the service missing": (() => { const o = Object.assign({}, stub0); delete o[SETTINGS_SERVICE]; return o; })(),
    "a typed word dropped from the constants": put(SETTINGS_SERVICE, svc.replace('WORD_OFF = "OFF", ', "")),
    "a typed word changed": put(SETTINGS_SERVICE, svc.replace('"RAISE"', '"raise"')),
    "a settings page file whose block markers are gone": put("pages/settings-x.js", HEALTH_STUB.replace("//#region registration", "//").replace("//#endregion registration", "//")),
    "a settings page file with a second block": put("pages/settings-x.js", HEALTH_STUB + "\n//#region registration\nvar z = 1;\n//#endregion registration\n"),
    "the settings address built from pieces in another page": put("pages/overview.js", base["pages/overview.js"] + '\nvar u = "/api/" + "settings";\n'),
    "the reset address built from pieces in the overview": put("pages/overview.js", base["pages/overview.js"] + '\nvar u = "/api/" + "reset";\n')
  });
  for (const [name, files] of Object.entries(bads)) assert.notDeepStrictEqual(postProblems(files), [], name);
  for (const rel of Object.keys(base).filter((r) => SETTINGS_PAGE.test(r))) {
    assert.deepStrictEqual(postProblems(Object.assign({}, base, {[rel]: base[rel]})), [], rel);
    for (const [name, target, line, rule] of SETTINGS_CASES) if (target === "page" || target === "model") assert.ok(postProblems(Object.assign({}, base, {[rel]: base[rel] + "\n" + line + "\n"})).some((p) => p.includes(rule)), name + " (the real " + rel + ": " + rule + ")");
  }
  assert.deepStrictEqual(postProblems(put("pages/settings.js", SETTINGS_PAGE_STUB + '\nvar dialog = {typed: "REAL"};\nvar again = {typed:  "OFF"};\nvar more = {typed: "ENABLE", typed2: 1};\n')), []);
  assert.deepStrictEqual(postProblems(put("pages/settings-model.js", HEALTH_STUB + "\n// the words are typed in a dialog; the service sends them\nvar label = 'Type the word to confirm';\n")), []);
  assert.deepStrictEqual(postProblems(put(SETTINGS_SERVICE, svc + "\n// a comment about the six cards\n")), []);
  assert.deepStrictEqual(postProblems(put(API_CLIENT, base[API_CLIENT] + "\n// the third list is for the settings service alone\n")), []);
  assert.deepStrictEqual(postProblems(put("pages/health.js", base["pages/health.js"])), []);
  assert.deepStrictEqual(postProblems(put("pages/overview.js", base["pages/overview.js"] + '\nvar a = "/api/orders";\n')), []);
  assert.deepStrictEqual(apiListProblems(base[API_CLIENT]).problems, []);
  assert.notDeepStrictEqual(postProblems(put("pages/overview.js", 'IDEV.Api.post("/api/settings", {});')), []);
  assert.notDeepStrictEqual(postProblems(put(API_CLIENT, base[API_CLIENT].replace('"/api/approvals/reject"\n', '"/api/approvals/reject",\n    "/api/other"\n'))), []);
});
check("shell: the settings service loads after the client, before the state scripts and the shell, once", () => {
  const html = require("fs").readFileSync(path.join(A_DIR, "index.html"), "utf8"), at = (n) => { const i = html.indexOf('/next/static/' + n + '"'); assert.ok(i > 0, n); return i; };
  const order = ["components/format.js", "services/service-util.js", "services/api-client.js", "services/health-service.js", "services/settings-service.js", "state/loader.js", "app.js", "pages/gallery.js"];
  const pos = order.map(at); assert.deepStrictEqual(pos, pos.slice().sort((a, b) => a - b)); assert.strictEqual(html.split("/settings-service.js\"").length - 1, 1);
});

// ---- Practice (stage 9b, part 1): the fourth list of sending addresses (the same cases as tests/test_next_shell.py; the one-line cases are read from tests/practice_scan_cases.json, the same file) ----
check("source scan: the practice sends are exactly the nine, and only the Api client and the practice service name them", () => {
  const files = nextFiles();
  assert.deepStrictEqual(practiceProblems(files), []); assert.deepStrictEqual(postProblems(files), []);
  const api = files[API_CLIENT], found = Array.from(api.matchAll(PRACTICE_LIST)), quoted = (body) => Array.from(body.matchAll(/"([^"]+)"/g)).map((m) => m[1]);
  assert.deepStrictEqual(practiceListProblems(api), []); assert.strictEqual(found.length, 1); assert.strictEqual(countOf(api, "var PRACTICE_POSTS"), 1);
  assert.deepStrictEqual(quoted(found[0][1]), PRACTICE_PATHS); assert.strictEqual(PRACTICE_PATHS.length, 9); assert.strictEqual(new Set(PRACTICE_PATHS).size, 9);
  assert.deepStrictEqual(PRACTICE_PATHS, NINE_PRACTICE);   // the list the scan pins is the list the behaviour checks send
  assert.deepStrictEqual(PRACTICE_PATHS.map((l) => countOf(found[0][1], '"' + l + '"')), [1, 1, 1, 1, 1, 1, 1, 1, 1]);   // each path once in the list
  assert.deepStrictEqual(PRACTICE_PATHS.map((l) => countOf(api, '"' + l + '"')), [1, 1, 1, 1, 1, 1, 1, 1, 2]);            // and nowhere else, but for the reset, which the settings list holds too
  assert.deepStrictEqual(apiListProblems(api).problems, []); assert.deepStrictEqual(POST_PATHS.map((l) => countOf(api, '"' + l + '"')), [1, 1, 1, 1, 1, 1]);   // the six-path list is as it was
  assert.deepStrictEqual(quoted(Array.from(api.matchAll(SETTINGS_LIST))[0][1]), SETTINGS_PATHS); assert.deepStrictEqual(quoted(Array.from(api.matchAll(REPLAY_DEF))[0][1]), REPLAY_WORDS);   // and so are the other two
  // the complete set of sending lists of the client, and of what each may hold
  assert.deepStrictEqual(Array.from(api.matchAll(/var ([A-Z_]+) = Object\.freeze\(\[/g)).map((m) => m[1]), ["POST_PATHS", "REPLAY_ACTIONS", "SETTINGS_POSTS", "PRACTICE_POSTS", "RESEARCH_POSTS", "ASK_POSTS", "TOOL_POSTS"]);
  const every = Array.from(new Set(POST_PATHS.concat(SETTINGS_PATHS, PRACTICE_PATHS, RESEARCH_PATHS, ASK_PATHS, TOOL_PATHS))).sort(); assert.strictEqual(every.length, 28);   // (21 until part 2 added the two of the recommendations list; 23 until part 3 added the question route)
  const apiCode = api.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");   // (the comments explain the "/api/" rule in words)
  assert.deepStrictEqual(Array.from(new Set((apiCode.match(/"(\/api\/[^"]*)"/g) || []).map((x) => x.slice(1, -1)))).sort(), every);
  // the prefix: one constant, written once, used on two lines; the text /demo in no other file
  assert.strictEqual(countOf(api, PRACTICE_BASE_DEF), 1); assert.strictEqual(countOf(api, "/demo"), 1); assert.strictEqual(countOf(api, "PRACTICE_BASE + path"), 2); assert.deepStrictEqual(PRACTICE_SENDS.map((x) => countOf(api, x)), [1, 1]);
  assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes("/demo")), [API_CLIENT]);
  const allowed = PRACTICE_FILES.filter((k) => files[k] !== undefined).sort();
  // the practice service reads and sends (task 6): the two practice methods and the names of the nine stand in the client and the service, and in no other file
  assert.deepStrictEqual(allowed, PRACTICE_FILES.slice().sort(), "both files are there");
  for (const name of PRACTICE_NAMES.concat(["/api/order", "/api/close", "/api/stop", "/api/practice/"])) assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes(name)).sort(), allowed, name);
  const svc = files[PRACTICE_SERVICE];
  assert.deepStrictEqual(Array.from(svc.matchAll(PRACTICE_CALL_G)).map((m) => m[1]), PRACTICE_PATHS, "the service makes each of the nine calls exactly once, in the list's order");
  assert.deepStrictEqual(PRACTICE_PATHS.map((l) => countOf(svc, '"' + l + '"')), [1, 1, 1, 1, 1, 1, 1, 1, 1]); assert.strictEqual(countOf(svc, "practicePost"), 9);
  // the engine's three flags beside a practice refusal: read by one function, asked for by the practice send alone
  assert.strictEqual(countOf(api, "function practiceFlags(failure, text) {"), 1); assert.strictEqual(countOf(api, "practiceFlags("), 2); assert.strictEqual(countOf(api, "if (withFlags) practiceFlags(failure, r.text);"), 1);
  assert.strictEqual(countOf(api, "withFlags"), 2); assert.strictEqual(countOf(api, "}, false, true);"), 1);
  assert.ok(api.includes(PRACTICE_SENDS[0] + 'headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: text}, false, true);'), "the practice send is the one call that asks for the flags");
  assert.deepStrictEqual(Array.from(api.matchAll(/failure\.(\w+) = /g)).map((m) => m[1]).sort(), ["copied_on", "filter_warning", "needsWord", "needs_confirm"]);
  for (const name of PRACTICE_CLIENT_NAMES) assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes(name)), [API_CLIENT], name);
  for (const name of RESEARCH_PATHS) assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes(name)).sort(), RESEARCH_FILES.slice().sort(), name);   // part 2: the client and the research service alone (their rules: the Research section)
  assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes("/api/ask")), [API_CLIENT]);   // part 3: named once, in the client's sixth list, and in no other file (its rules: the Ask section)
  assert.ok(BANNED.includes("/demo/api") && PRACTICE_BANNED.every((b) => BANNED.includes(b)));   // nothing left the banned names: two files gained an exact exception
});
const PRACTICE_TEXT_API = {
  "a tenth path in the list": (a) => a.replace('    "/api/practice/reset-to-groww",\n', '    "/api/practice/reset-to-groww",\n    "/api/practice/other",\n'),
  "a tenth path, the dismiss": (a) => a.replace('    "/api/practice/reset-to-groww",\n', '    "/api/practice/reset-to-groww",\n    "/api/dismiss",\n'),
  "a tenth path, the kill switch": (a) => a.replace('    "/api/practice/reset-to-groww",\n', '    "/api/practice/reset-to-groww",\n    "/api/kill-switch",\n'),
  "a tenth path, an approvals action": (a) => a.replace('    "/api/practice/reset-to-groww",\n', '    "/api/practice/reset-to-groww",\n    "/api/approvals/approve",\n'),
  "a tenth path, a settings address": (a) => a.replace('    "/api/practice/reset-to-groww",\n', '    "/api/practice/reset-to-groww",\n    "/api/settings",\n'),
  "a path dropped": (a) => a.replace('    "/api/stop",\n', ""),
  "a path changed": (a) => a.replace('"/api/close"', '"/api/closes"'),
  "a path changed to a longer one": (a) => a.replace('"/api/close"', '"/api/close/"'),
  "a path changed in case": (a) => a.replace('"/api/close"', '"/api/Close"'),
  "a path twice, another dropped": (a) => a.replace('    "/api/stop",\n', '    "/api/close",\n'),
  "a path swapped for a query": (a) => a.replace('"/api/order"', '"/api/order?x=1"'),
  "a path that carries the prefix": (a) => a.replace('"/api/order"', '"/demo/api/order"'),
  "an expression in the list": (a) => a.replace('"/api/close"', '"/api/cl" + "ose"'),
  "a single-quoted path": (a) => a.replace('"/api/close"', "'/api/close'"),
  "the list not frozen": (a) => a.replace("var PRACTICE_POSTS = Object.freeze([", "var PRACTICE_POSTS = (["),
  "the list written twice": (a) => a + '\nvar PRACTICE_POSTS = Object.freeze(["/api/order"]);\n',
  "the list gone": (a) => a.replace(PRACTICE_LIST, ""),
  "the list used other than as indexOf": (a) => a.replace("PRACTICE_POSTS.indexOf(p) >= 0", "PRACTICE_POSTS.slice().indexOf(p) >= 0"),
  "the list used as a whole": (a) => a.replace("PRACTICE_POSTS.indexOf(p) >= 0", "PRACTICE_POSTS.length > 0"),
  "the six-path list given a practice path": (a) => a.replace('    "/api/approvals/reject"\n', '    "/api/approvals/reject",\n    "/api/order"\n'),
  "the settings list given a practice path": (a) => a.replace('    "/api/reset"\n  ]);\n\n  function fail', '    "/api/reset",\n    "/api/close"\n  ]);\n\n  function fail'),
  "the reset taken off the settings list": (a) => a.replace('    "/api/digest/preview",\n    "/api/reset"\n', '    "/api/digest/preview"\n'),
  "the reset taken off the practice list": (a) => a.replace('    "/api/practice/reset-to-groww",\n    "/api/reset"\n', '    "/api/practice/reset-to-groww"\n'),
  "the prefix as a literal in the sending method": (a) => a.replace(PRACTICE_SENDS[0], () => 'return sendChecked("/demo" + path, {method: "POST", '),
  "the prefix as a literal in the reading method": (a) => a.replace(PRACTICE_SENDS[1], () => 'return sendChecked("/demo" + path, {method: "GET", '),
  "the prefix dropped from the sending method": (a) => a.replace(PRACTICE_SENDS[0], () => 'return sendChecked(path, {method: "POST", '),
  "the prefix dropped from the reading method": (a) => a.replace(PRACTICE_SENDS[1], () => 'return sendChecked(path, {method: "GET", '),
  "the prefix changed": (a) => a.replace(PRACTICE_BASE_DEF, 'var PRACTICE_BASE = "/replay";'),
  "the prefix emptied": (a) => a.replace(PRACTICE_BASE_DEF, 'var PRACTICE_BASE = "";'),
  "the prefix built from pieces": (a) => a.replace(PRACTICE_BASE_DEF, 'var PRACTICE_BASE = "/de" + "mo";'),
  "the prefix defined twice": (a) => a.replace(PRACTICE_BASE_DEF, PRACTICE_BASE_DEF + "\n  " + PRACTICE_BASE_DEF),
  "the prefix on a third line": (a) => a.replace("      replayGet: function (path) {", "      liveGet: function (path) { return sendChecked(PRACTICE_BASE + path, {}); },\n      replayGet: function (path) {"),
  "the prefix joined the other way round": (a) => a.replace(PRACTICE_SENDS[0], () => 'return sendChecked(path + PRACTICE_BASE, {method: "POST", '),
  "the prefix given to the six-path post": (a) => a.replace('return send(path, {method: "POST"', 'return send(PRACTICE_BASE + path, {method: "POST"'),
  "the sending method defined twice": (a) => a.replace("      " + PRACTICE_METHODS[1][1], "      " + PRACTICE_METHODS[0][1] + " return 1; },\n      " + PRACTICE_METHODS[1][1]),
  "the sending method not exported": (a) => a.replace(", " + PRACTICE_METHODS[0][2], ""),
  "the reading method exported under a second name": (a) => a.replace(PRACTICE_METHODS[1][2], PRACTICE_METHODS[1][2] + ", demoGet: base.practiceGet"),
  "the list check dropped from the sending method": (a) => a.replace("if (!okPracticePost(path) || !okPath(path)) return", "if (!okPath(path)) return"),
  "the list check turned round": (a) => a.replace("if (!okPracticePost(path) || !okPath(path)) return", "if (okPracticePost(path) || !okPath(path)) return"),
  "the list check made loose": (a) => a.replace("PRACTICE_POSTS.indexOf(p) >= 0; }", "PRACTICE_POSTS.indexOf(p) >= -1; }"),
  "the list check given a trim": (a) => a.replace("PRACTICE_POSTS.indexOf(p) >= 0; }", "PRACTICE_POSTS.indexOf(p.trim()) >= 0; }"),
  "the path check dropped from the reading method": (a) => a.replace(PRACTICE_GUARDS[2], () => PRACTICE_SENDS[1]),
  "the list check used by a second method": (a) => a.replace("if (!okPost(path)) return", "if (!okPost(path) && !okPracticePost(path)) return"),
  "the sending method renamed": (a) => a.replace(PRACTICE_METHODS[0][1], "practicePost: function (p, b) {")
};
check("source scan, by mutation: every way round the practice list fails, and what may stand passes", () => {
  const base = nextFiles(), stub = Object.assign({}, base, {[PRACTICE_SERVICE]: PRACTICE_STUB});
  assert.deepStrictEqual(postProblems(base), []); assert.deepStrictEqual(postProblems(stub), [], "the stub service is clean, so every case fails on its own line");
  assert.deepStrictEqual(Array.from(PRACTICE_STUB.matchAll(PRACTICE_CALL_G)).map((m) => m[1]).sort(), PRACTICE_PATHS.slice().sort());   // the stub makes each of the nine calls
  const variant = (target, line) => {
    if (target === "service") return Object.assign({}, base, {[PRACTICE_SERVICE]: PRACTICE_STUB + line + "\n"});
    const rel = target === "api-client" ? API_CLIENT : target.slice(target.indexOf(":") + 1);
    return Object.assign({}, stub, {[rel]: base[rel] + "\n" + line + "\n"});
  };
  assert.ok(PRACTICE_CASES.length >= 60 && new Set(PRACTICE_CASES.map((c) => c[0])).size === PRACTICE_CASES.length && PRACTICE_CASES.every((c) => c.length === 4));
  const passing = PRACTICE_CASES.filter((c) => c[3] === null); assert.ok(passing.length >= 8 && PRACTICE_CASES.length - passing.length >= 50);
  const wrong = [];
  for (const [name, target, line, rule] of PRACTICE_CASES) {   // a case must fail on the rule it names, not only on some other; a passing case must raise nothing at all
    const problems = postProblems(variant(target, line));
    if (rule === null ? problems.length !== 0 : !problems.some((p) => p.includes(rule))) wrong.push(name + " (" + rule + "): " + JSON.stringify(problems.slice(0, 2)));
  }
  assert.deepStrictEqual(wrong, []);
  for (const kind of ["a path built from pieces", "a tenth path", "the call through Api.post(", "the path held in a variable", "the prefix written in the service", "a template string", "a path with a query"])
    assert.ok(PRACTICE_CASES.some((c) => c[0].startsWith(kind) && c[1] === "service" && c[3] !== null), kind);
  for (const [name, edit] of Object.entries(PRACTICE_TEXT_API)) {
    const edited = edit(base[API_CLIENT]); assert.notStrictEqual(edited, base[API_CLIENT], name);
    assert.notDeepStrictEqual(postProblems(Object.assign({}, base, {[API_CLIENT]: edited})), [], name);
  }
  // each of the nine, written anywhere but the two files, fails on the name rule; and so does each written in the service outside its exact call
  assert.ok(Object.keys(base).length >= 40);
  for (const p of PRACTICE_PATHS) {
    for (const rel of Object.keys(base))   // every file under next/ but the client and the practice service (and the settings service for the one path it may write: the settings scan holds that one to its exact call)
      if (rel !== API_CLIENT && rel !== PRACTICE_SERVICE && !(rel === SETTINGS_SERVICE && p === "/api/reset")) assert.ok(bannedIn(base[rel] + '\n"' + p + '"\n', rel).some((b) => b.startsWith("/api/") && p.startsWith(b)), p + " in " + rel);
    assert.deepStrictEqual(bannedIn('"' + p + '"', PRACTICE_SERVICE), []); assert.deepStrictEqual(bannedIn('"' + p + '"', API_CLIENT), []);   // the two files: held by the Practice section instead
    assert.ok(postProblems(Object.assign({}, stub, {[PRACTICE_SERVICE]: PRACTICE_STUB + 'var u = "' + p + '";\n'})).some((x) => x.includes("other than as one of the nine calls")), p);
    assert.ok(postProblems(Object.assign({}, base, {[PRACTICE_SERVICE]: base[PRACTICE_SERVICE] + '\nvar u = "' + p + '";\n'})).some((x) => x.includes("other than as one of the nine calls")), p + " in the practice service as it is written");
    assert.deepStrictEqual(postProblems(Object.assign({}, stub, {[PRACTICE_SERVICE]: PRACTICE_STUB + 'var again = function (body) { return Api.practicePost("' + p + '", body); };\n'})), [], p);
  }
  // the settings service keeps its one reset call, and the settings scan still fails on its own mutations
  assert.notDeepStrictEqual(postProblems(Object.assign({}, stub, {[SETTINGS_SERVICE]: base[SETTINGS_SERVICE].replace('Api.settingsPost("/api/reset", body)', () => 'Api.practicePost("/api/reset", body)')})), []);
  assert.notDeepStrictEqual(postProblems(Object.assign({}, stub, {[SETTINGS_SERVICE]: base[SETTINGS_SERVICE] + '\nvar u = "/api/reset";\n'})), []);
  assert.notDeepStrictEqual(postProblems(Object.assign({}, stub, {"pages/overview.js": base["pages/overview.js"] + '\nvar u = "/api/reset";\n'})), []);
});

// ---- Research (stage 9b, part 2): the fifth list of sending addresses, and the two reads only a service may name ----
const ResearchSvc = require(path.join(A_DIR, "services", "research-service.js"));
const RESEARCH_SEND = 'return sendChecked(path, {method: "POST", headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: JSON.stringify({index: index})});';
const RESEARCH_TEXT_API = JSON.parse(require("fs").readFileSync(path.join(__dirname, "research_scan_edits.json"), "utf8"));   // [name, a text of the Api client, what it is changed to]
check("source scan: the research sends are exactly the two, and only the Api client and the research service name them", () => {
  const files = nextFiles();
  assert.deepStrictEqual(researchProblems(files), []); assert.deepStrictEqual(postProblems(files), []);
  const api = files[API_CLIENT], found = Array.from(api.matchAll(RESEARCH_LIST)), quoted = (body) => Array.from(body.matchAll(/"([^"]+)"/g)).map((m) => m[1]);
  assert.deepStrictEqual(researchListProblems(api), []); assert.strictEqual(found.length, 1); assert.strictEqual(countOf(api, "var RESEARCH_POSTS"), 1);
  assert.deepStrictEqual(quoted(found[0][1]), RESEARCH_PATHS); assert.deepStrictEqual(RESEARCH_PATHS, TWO_RESEARCH);   // the list the scan pins is the list the behaviour checks send
  assert.deepStrictEqual(RESEARCH_PATHS.map((l) => [countOf(api, '"' + l + '"'), countOf(api, l)]), [[1, 1], [1, 1]], "each path once, in the list, and nowhere else (comments included)");
  assert.ok(!RESEARCH_PATHS.some((p) => POST_PATHS.concat(SETTINGS_PATHS, PRACTICE_PATHS).includes(p)), "no path is shared with another list");
  assert.strictEqual(countOf(api, RESEARCH_POST_DEF), 1); assert.strictEqual(countOf(api, RESEARCH_POST_EXPORT), 1); assert.strictEqual(countOf(api, RESEARCH_SEND), 1); assert.strictEqual(countOf(api, RESEARCH_GUARDS[2]), 1);
  assert.ok(!RESEARCH_GUARDS[2].includes("PRACTICE_BASE")); assert.strictEqual(countOf(api, "JSON.stringify({index: index})"), 1); assert.strictEqual(countOf(api, "PRACTICE_BASE + path"), 2);
  assert.strictEqual(countOf(api, "okResearchPost("), 2); assert.strictEqual(countOf(api, "indexOfBody("), 2); assert.strictEqual(countOf(api, "RESEARCH_POSTS"), 2);
  for (const name of RESEARCH_CLIENT_NAMES) assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes(name)), [API_CLIENT], name);
  for (const name of ["researchPost"].concat(RESEARCH_PATHS)) assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes(name)).sort(), RESEARCH_FILES.slice().sort(), name);
  const svc = files[RESEARCH_SERVICE];
  assert.deepStrictEqual(Array.from(svc.matchAll(RESEARCH_CALL_G)).map((m) => m[1]), RESEARCH_PATHS); assert.strictEqual(countOf(svc, "researchPost"), 2); assert.deepStrictEqual(RESEARCH_PATHS.map((l) => countOf(svc, l)), [1, 1]);
  assert.deepStrictEqual(Array.from(svc.matchAll(/^      (\w+): function \(index\) \{ return Api\.researchPost\("([^"]+)", \{index: index\}\); \},?$/gm)).map((m) => [m[1], m[2]]), [["dismiss", "/api/dismiss"], ["restore", "/api/restore"]]);
  assert.strictEqual(countOf(svc, 'size: function (ticker) { var s = symbolOf(ticker); return s === null ? refuse() : Api.get("/api/size?ticker=" + enc(s)); },'), 1);
  assert.strictEqual(countOf(svc, 'costs: function (amount) { var a = amountOf(amount); return a === null ? refuse() : Api.get("/api/costs?amount=" + enc(String(a))); }'), 1);
  assert.strictEqual(countOf(svc, "var SYMBOL = /^[A-Z0-9][A-Z0-9&._-]{0,19}$/;"), 1); assert.strictEqual(countOf(files[PRACTICE_SERVICE], "var SYMBOL = /^[A-Z0-9][A-Z0-9&._-]{0,19}$/;"), 1);
  assert.ok(!/\bApi\s*\.\s*(?:post|settingsPost|practicePost|practiceGet|replayPost|replayGet)\b/.test(svc), "it sends through the research method and no other");
  assert.deepStrictEqual(Object.keys(files).filter((k) => TOOL_READS.test(files[k])).sort(), [PRACTICE_SERVICE, RESEARCH_SERVICE]);
  assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes("/api/costs")), [RESEARCH_SERVICE]);
  assert.ok(BANNED.includes("/api/dismiss") && BANNED.includes("/api/restore") && BANNED.includes("/api/ask"));   // nothing left the banned names: two files gained an exact exception
});
check("source scan, by mutation: every way round the research list fails, and what may stand passes", () => {
  const base = nextFiles();
  assert.deepStrictEqual(postProblems(base), []);
  const variant = (target, line) => { const rel = target === "service" ? RESEARCH_SERVICE : target === "api-client" ? API_CLIENT : target.slice(target.indexOf(":") + 1); return Object.assign({}, base, {[rel]: base[rel] + "\n" + line + "\n"}); };
  assert.ok(RESEARCH_CASES.length >= 70 && new Set(RESEARCH_CASES.map((c) => c[0])).size === RESEARCH_CASES.length && RESEARCH_CASES.every((c) => c.length === 4));
  const passing = RESEARCH_CASES.filter((c) => c[3] === null); assert.ok(passing.length >= 8 && RESEARCH_CASES.length - passing.length >= 60);
  const wrong = [];
  for (const [name, target, line, rule] of RESEARCH_CASES) {   // a case must fail on the rule it names, not only on some other; a passing case must raise nothing at all
    const problems = postProblems(variant(target, line));
    if (rule === null ? problems.length !== 0 : !problems.some((p) => p.includes(rule))) wrong.push(name + " (" + rule + "): " + JSON.stringify(problems.slice(0, 2)));
  }
  assert.deepStrictEqual(wrong, []);
  for (const kind of ["a third path, a settings address", "a third path, a practice address", "a third path, the practice order", "a third path, an approvals action", "the prefix written in the service",
    "the call through Api.post(", "the call through the practice send", "the call through the settings send", "the practice send given the hiding", "the settings send given the hiding",
    "a path built from pieces", "the path held in a variable", "a template string", "a path with a query", "another body", "the size read in the research page", "the costs read in the research model"])
    assert.ok(RESEARCH_CASES.some((c) => c[0].startsWith(kind) && c[3] !== null), kind);
  assert.ok(RESEARCH_TEXT_API.length >= 45 && new Set(RESEARCH_TEXT_API.map((e) => e[0])).size === RESEARCH_TEXT_API.length && RESEARCH_TEXT_API.every((e) => e.length === 3));
  for (const [name, from, to] of RESEARCH_TEXT_API) {
    const edited = base[API_CLIENT].split(from).join(to); assert.notStrictEqual(edited, base[API_CLIENT], name);
    assert.notDeepStrictEqual(postProblems(Object.assign({}, base, {[API_CLIENT]: edited})), [], name);
  }
  assert.ok(Object.keys(base).length >= 40);
  for (const p of RESEARCH_PATHS) {
    for (const rel of Object.keys(base)) if (!RESEARCH_FILES.includes(rel)) assert.ok(bannedIn(base[rel] + '\n"' + p + '"\n', rel).includes(p), p + " in " + rel);
    assert.deepStrictEqual(bannedIn('"' + p + '"', RESEARCH_SERVICE), []); assert.deepStrictEqual(bannedIn('"' + p + '"', API_CLIENT), []);   // the two files: held by the Research section instead
    assert.ok(postProblems(Object.assign({}, base, {[RESEARCH_SERVICE]: base[RESEARCH_SERVICE] + '\nvar u = "' + p + '";\n'})).some((x) => x.includes("other than as one of the two calls")), p);
    assert.ok(postProblems(Object.assign({}, base, {[API_CLIENT]: base[API_CLIENT] + '\nvar u = "' + p + '";\n'})).some((x) => x.includes("names " + p + " outside the RESEARCH_POSTS list")), p);
  }
  for (const read of ["/api/size", "/api/costs"]) for (const rel of Object.keys(base))   // each of the two reads, written in any file outside services/, fails; inside services/ it does not
    assert.strictEqual(researchProblems(Object.assign({}, base, {[rel]: base[rel] + "\n// " + read + "\n"})).length === 0, rel.startsWith("services/"), read + " in " + rel);
  const svc = base[RESEARCH_SERVICE];
  for (const edited of [svc.split('      restore: function (index) { return Api.researchPost("/api/restore", {index: index}); },\n').join(""),
    svc.split('Api.researchPost("/api/dismiss", {index: index})').join('Api.researchPost("/api/restore", {index: index})'),
    svc.split('Api.researchPost("/api/restore", {index: index})').join('Api.researchPost("/api/restore", {index: index + 1})')]) {
    assert.notStrictEqual(edited, svc); assert.notDeepStrictEqual(postProblems(Object.assign({}, base, {[RESEARCH_SERVICE]: edited})), []);
  }
});
// ---- Ask (stage 9b, part 3): the sixth list of sending addresses, the news read that only a service may name, and no sound anywhere (the same rules as tests/test_next_shell.py) ----
const ASK_TEXT_EDITS = JSON.parse(require("fs").readFileSync(path.join(__dirname, "ask_scan_edits.json"), "utf8"));   // [name, "api-client" or "service", a text of that file, what it is changed to]
const SOUND_WORDS = ["getUserMedia", "webkitGetUserMedia", "MediaRecorder", "AudioContext", "webkitAudioContext", "mediaDevices", "WebSocket", "MediaStream", "AudioWorklet", "RTCPeerConnection"];
const VOICE_WORDS = ["SpeechRecognition", "webkitSpeechRecognition", "speechSynthesis", "SpeechSynthesisUtterance", "SpeechGrammarList"];
const AskSvc = require(path.join(A_DIR, "services", "ask-service.js"));
check("source scan: the ask send under next/ is exactly the one, only the Api client names its address, and the question service is one call of the client's question method", () => {
  const files = nextFiles();
  assert.deepStrictEqual(askProblems(files), []); assert.deepStrictEqual(soundProblems(files), []); assert.deepStrictEqual(postProblems(files), []);
  const api = files[API_CLIENT], found = Array.from(api.matchAll(ASK_LIST)), quoted = (body) => Array.from(body.matchAll(/"([^"]+)"/g)).map((m) => m[1]);
  assert.deepStrictEqual(askListProblems(api), []); assert.strictEqual(found.length, 1); assert.strictEqual(countOf(api, "var ASK_POSTS"), 1);
  assert.deepStrictEqual(quoted(found[0][1]), ASK_PATHS); assert.deepStrictEqual(ASK_PATHS, ["/api/ask"]); assert.strictEqual(ASK_URLS[0], ASK_PATHS[0]);   // the list the scan pins is the address the behaviour checks see
  assert.strictEqual(countOf(api, '"/api/ask"'), 1); assert.strictEqual(countOf(api, "/api/ask"), 1, "the path once, in the list, and nowhere else (comments included)");
  assert.ok(!ASK_PATHS.some((p) => POST_PATHS.concat(SETTINGS_PATHS, PRACTICE_PATHS, RESEARCH_PATHS).includes(p)), "no path is shared with another list");
  assert.deepStrictEqual(Array.from(api.matchAll(/var ([A-Z_]+) = Object\.freeze\(\[/g)).map((m) => m[1]), ["POST_PATHS", "REPLAY_ACTIONS", "SETTINGS_POSTS", "PRACTICE_POSTS", "RESEARCH_POSTS", "ASK_POSTS", "TOOL_POSTS"], "seven frozen lists, in order");
  assert.strictEqual(countOf(api, ASK_POST_DEF), 1); assert.strictEqual(countOf(api, ASK_POST_EXPORT), 1); assert.deepStrictEqual(ASK_GUARDS.map((g) => countOf(api, g)), [1, 1, 1, 1]);
  assert.ok(!ASK_GUARDS[3].includes("path") && !ASK_GUARDS[2].includes("path"), "neither the method nor its body builder takes or names an address");
  assert.strictEqual(countOf(api, "ASK_POSTS[0]"), 2); assert.strictEqual(countOf(api, "ASK_POSTS"), 3);
  assert.strictEqual(countOf(api, "JSON.stringify({text: t})"), 1); assert.strictEqual(countOf(api, "JSON.stringify({text: t, ticker: ticker})"), 1); assert.strictEqual(countOf(api, "askBody("), 2);
  // the practice prefix: one constant, used on three lines and no more
  const code = api.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.strictEqual(countOf(code, "PRACTICE_BASE"), 4); assert.strictEqual(countOf(api, PRACTICE_BASE_DEF), 1); assert.deepStrictEqual(PRACTICE_SENDS.concat([ASK_PRACTICE_SEND]).map((x) => countOf(api, x)), [1, 1, 1]);
  assert.strictEqual(countOf(api, "PRACTICE_BASE + "), 3); assert.strictEqual(countOf(api, "PRACTICE_BASE + path"), 2); assert.strictEqual(countOf(api, "PRACTICE_BASE + ASK_POSTS[0]"), 1); assert.strictEqual(countOf(api, ASK_LIVE_SEND), 1);
  assert.ok(ASK_PRACTICE_SEND.startsWith("if (practice === true) return ") && !ASK_LIVE_SEND.includes("PRACTICE_BASE"));
  for (const name of ASK_CLIENT_NAMES) assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes(name)), [API_CLIENT], name);
  assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes("askPost")).sort(), [API_CLIENT, ASK_SERVICE].sort());
  assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes("/api/ask")), [API_CLIENT]); assert.ok(BANNED.includes("/api/ask"));
  assert.deepStrictEqual(Object.keys(files).filter((k) => files[k].includes(NEWS_TODAY)), [ASK_SERVICE], "today's news is read by the question service alone");
  const svc = files[ASK_SERVICE];
  assert.strictEqual(countOf(svc, "askPost"), 1); assert.strictEqual(countOf(svc, ASK_CALL_LINE), 1); assert.strictEqual(countOf(svc, ASK_CLIENT_LINE), 1); assert.ok(!svc.includes("/api/ask"));
  assert.strictEqual(countOf(svc, "var ASK_TIMEOUT_MS = 45000, NEWS_TIMEOUT_MS = 45000;"), 1); assert.strictEqual(countOf(svc, "var Slow = own ? client.create({timeoutMs: NEWS_TIMEOUT_MS}) : client;"), 1);
  assert.deepStrictEqual(Array.from(svc.matchAll(/"(\/api\/[^"]*)"/g)).map((m) => m[1]), ["/api/news/today?scope=stock&ticker=", "/api/news/today?scope="]); assert.strictEqual(countOf(svc, "Slow.get("), 2); assert.strictEqual(countOf(svc, ".get("), 2);
  assert.strictEqual(countOf(svc, "//#region registration"), 1); assert.strictEqual(countOf(svc, "//#endregion registration"), 1); assert.ok(HARD_SERVICE.test(ASK_SERVICE)); assert.ok(!ASK_OTHER_SENDS.test(svc));
  assert.ok(VOICE_FILE in files); assert.deepStrictEqual(Object.keys(files).filter((k) => VOICE_NAMES.test(files[k])), [VOICE_FILE]); assert.deepStrictEqual(Object.keys(files).filter((k) => SOUND_BANNED.test(files[k])), []);
});
check("source scan: the ask rules fail on every way round the ask list, and on any name of a sound interface in any file", () => {
  const base = nextFiles(); assert.deepStrictEqual(postProblems(base), []);
  const variant = (target, line) => { const rel = target === "service" ? ASK_SERVICE : target === "api-client" ? API_CLIENT : target.slice(target.indexOf(":") + 1); return Object.assign({}, base, {[rel]: base[rel] + "\n" + line + "\n"}); };
  assert.ok(ASK_CASES.length >= 100 && new Set(ASK_CASES.map((c) => c[0])).size === ASK_CASES.length && ASK_CASES.every((c) => c.length === 4));
  const passing = ASK_CASES.filter((c) => c[3] === null); assert.ok(passing.length >= 8 && ASK_CASES.length - passing.length >= 90);
  for (const [name, target, line, rule] of ASK_CASES) {   // a case must fail on the rule it names, not only on some other; a passing case must raise nothing at all
    const problems = postProblems(variant(target, line));
    if (rule === null) assert.deepStrictEqual(problems, [], name);
    else assert.ok(problems.some((p) => p.includes(rule)), name + ": expected " + rule + ", got " + JSON.stringify(problems.slice(0, 3)));
  }
  for (const kind of ["a second address, the practice order", "a second address, a settings address", "a second address, an approvals action", "a second address, the kill switch", "a second address, the hiding",
    "a second address, the practice reset", "the call through Api.post(", "the call through the practice send", "the call through the research send", "the call through the settings send", "the call through the replay send",
    "the practice send given the ask", "the research send given the ask", "the settings send given the ask", "a path built from pieces", "a template string", "a path with a query", "the prefix written in the service",
    "the side fixed to practice", "the side turned round", "the news read in a page", "the news read in the model", "the microphone stream", "a recorder", "an audio context", "a socket", "speech to text in the model", "read aloud in the shell"])
    assert.ok(ASK_CASES.some((c) => c[0].startsWith(kind) && c[3] !== null), kind);
  assert.ok(ASK_TEXT_EDITS.length >= 60 && new Set(ASK_TEXT_EDITS.map((e) => e[0])).size === ASK_TEXT_EDITS.length && ASK_TEXT_EDITS.every((e) => e.length === 4 && ["api-client", "service"].includes(e[1])));
  assert.ok(ASK_TEXT_EDITS.filter((e) => e[1] === "service").length >= 8);
  for (const [name, target, from, to] of ASK_TEXT_EDITS) {
    const rel = target === "api-client" ? API_CLIENT : ASK_SERVICE, edited = base[rel].split(from).join(to);
    assert.notStrictEqual(edited, base[rel], name);
    assert.notDeepStrictEqual(postProblems(Object.assign({}, base, {[rel]: edited})), [], name);
  }
  assert.ok(Object.keys(base).length >= 40);
  for (const rel of Object.keys(base)) if (rel !== API_CLIENT) {
    assert.ok(bannedIn(base[rel] + '\n"/api/ask"\n', rel).includes("/api/ask"), rel);
    assert.ok(askProblems(Object.assign({}, base, {[rel]: base[rel] + "\n// askPost\n"})).some((p) => p.includes("names askPost") || p.includes("askPost is not the one allowed call")), rel);
  }
  assert.deepStrictEqual(bannedIn('"/api/ask"', API_CLIENT), []); assert.deepStrictEqual(bannedIn('"/api/ask"', ASK_SERVICE), ["/api/ask"]);   // the client: held by the Ask section instead; the service: banned like any file
  assert.ok(postProblems(Object.assign({}, base, {[API_CLIENT]: base[API_CLIENT] + '\nvar u = "/api/ask";\n'})).some((p) => p.includes("names /api/ask outside the ASK_POSTS list")));
  for (const rel of Object.keys(base))   // today's news, written in any file outside services/, fails; inside services/ it does not
    assert.strictEqual(askProblems(Object.assign({}, base, {[rel]: base[rel] + "\n// " + NEWS_TODAY + "\n"})).length === 0, rel.startsWith("services/"), rel);
  for (const rel of Object.keys(base)) for (const word of SOUND_WORDS.concat(VOICE_WORDS)) for (const spelled of [word, word.toLowerCase(), word.toUpperCase()])
    assert.strictEqual(soundProblems({[rel]: base[rel] + "\n// " + spelled + "\n"}).length === 0, rel === VOICE_FILE && VOICE_WORDS.includes(word), rel + " " + spelled);   // (the rule reads one file at a time; task 7: the voice file exists now, and it is the one place a speech name may stand)
  const voice = "(function () { var R = window.SpeechRecognition || window.webkitSpeechRecognition, S = window.speechSynthesis; var u = new SpeechSynthesisUtterance(''); })();\n";
  assert.ok(VOICE_FILE in base); assert.deepStrictEqual(soundProblems(Object.assign({}, base, {[VOICE_FILE]: voice})), []); assert.deepStrictEqual(soundProblems(base), []);
  for (const w of ["SpeechRecognition", "webkitSpeechRecognition", "speechSynthesis", "SpeechSynthesisUtterance"]) assert.ok(base[VOICE_FILE].includes(w), "the real file uses both speech interfaces: " + w);
  for (const word of SOUND_WORDS) assert.ok(soundProblems(Object.assign({}, base, {[VOICE_FILE]: voice + "// " + word + "\n"})).some((p) => p.includes("names the sound interface")), word);
  for (const word of SOUND_WORDS) assert.ok(soundProblems(Object.assign({}, base, {[VOICE_FILE]: base[VOICE_FILE] + "\n// " + word + "\n"})).some((p) => p.includes("names the sound interface")), word);
  assert.notDeepStrictEqual(soundProblems(Object.assign({}, base, {"pages/voice-model.js": voice})), []); assert.notDeepStrictEqual(soundProblems(Object.assign({}, base, {"pages/voice.js.js": voice})), [], "only the one file");
  const without = Object.assign({}, base); delete without[ASK_SERVICE]; assert.ok(askProblems(without).some((p) => p.includes("missing")));
});
acheck("ask service: ask is one question through the client's own method, on the side it is told, never repeated; a near miss is refused there and nothing is sent", async () => {
  for (const [practice, url] of [[false, ASK_URLS[0]], [true, ASK_URLS[1]]]) {
    const f = fakeFetch(reply(200, {intent: "show_health", args: {}, say: "Opening data health.", via: "rules"})), svc = AskSvc.create(A_api().create({fetch: f}));
    assert.deepStrictEqual(await svc.ask("health", null, practice), {intent: "show_health", args: {}, say: "Opening data health.", via: "rules"});
    assert.deepStrictEqual(await svc.ask(" show the chart ", "SAMPLE-A", practice), {intent: "show_health", args: {}, say: "Opening data health.", via: "rules"});
    assert.deepStrictEqual(f.calls.map((x) => [x.url, x.init.method, x.init.body]), [[url, "POST", '{"text":"health"}'], [url, "POST", '{"text":"show the chart","ticker":"SAMPLE-A"}']]);
    const g = fakeFetch(reply(429, {error: "Too many questions in a minute; wait a little."}));
    assert.deepStrictEqual(await refusalOf(AskSvc.create(A_api().create({fetch: g})).ask("health", null, practice)), {status: 429, message: "Too many questions in a minute; wait a little."}); assert.strictEqual(g.calls.length, 1);
    let n = 0; const down = AskSvc.create(A_api().create({fetch: () => { n++; return Promise.reject(new Error("down")); }}));
    assert.deepStrictEqual(await refusalOf(down.ask("health", null, practice)), {status: 0, message: "Could not reach the engine."}); assert.strictEqual(n, 1, "one request, never repeated");
  }
  const h = fakeFetch(reply(200, {})), strict = AskSvc.create(A_api().create({fetch: h}));
  for (const args of [["", null, false], ["a".repeat(301), null, false], [5, null, false], [{text: "x"}, null, false], ["x", "a/b", false], ["x", "sample-a", false], ["x", "A".repeat(21), true], ["x", null, 1], ["x", null, "true"], ["x", null, null], ["x", null], ["x"], []])
    assert.deepStrictEqual(await refusalOf(strict.ask.apply(null, args)), ASK_REFUSAL, JSON.stringify(args));
  assert.strictEqual(h.calls.length, 0);
  // through a recording double: it reaches the question method alone, with the three values as given and no fourth
  const calls = [], rec = (k) => function () { calls.push([k].concat(Array.prototype.slice.call(arguments))); return Promise.resolve({}); };
  const fake = {get: rec("get"), post: rec("post"), settingsPost: rec("settingsPost"), practicePost: rec("practicePost"), practiceGet: rec("practiceGet"), researchPost: rec("researchPost"), askPost: rec("askPost")};
  const svc = AskSvc.create(fake);
  await svc.ask("how is my portfolio", "SAMPLE-A", true, "/api/order", {all: true}); await svc.ask("news", undefined, false);
  assert.deepStrictEqual(calls, [["askPost", "how is my portfolio", "SAMPLE-A", true], ["askPost", "news", undefined, false]]);
  assert.ok(Object.isFrozen(AskSvc) && Object.isFrozen(svc)); assert.deepStrictEqual(Object.keys(svc).sort(), ["ask", "newsToday"]);
  assert.deepStrictEqual(Object.keys(AskSvc).sort(), ["ASK_TIMEOUT_MS", "NEWS_TIMEOUT_MS", "ask", "create", "newsToday"]);
});
acheck("ask service: the question and the news each run on a client the shell's own client made with a longer limit, and a question that gets no answer fails once the limit is over", async () => {
  assert.strictEqual(AskSvc.ASK_TIMEOUT_MS, 45000); assert.strictEqual(AskSvc.NEWS_TIMEOUT_MS, 45000);   // (the plan said 30 seconds for the question: the engine's own limits add up to 41, see tests/test_next_ask_safety.py) assert.strictEqual(A_api().TIMEOUT_MS, 15000);
  const made = [], calls = [], tags = ["question", "news"];
  const client = (tag) => ({askPost: (t, k, p) => { calls.push([tag, "askPost", t, k, p]); return Promise.resolve({}); }, get: (p) => { calls.push([tag, "get", p]); return Promise.resolve({}); }});
  const root = Object.assign(client("root"), {create: (opts) => { made.push(opts); return client(tags[made.length - 1]); }});
  const svc = AskSvc.create(root);
  assert.deepStrictEqual(made, [{timeoutMs: 45000}, {timeoutMs: 45000}]);
  await svc.ask("health", null, false); await svc.newsToday("portfolio"); await svc.newsToday("stock", "SAMPLE-A");
  assert.deepStrictEqual(calls, [["question", "askPost", "health", null, false], ["news", "get", "/api/news/today?scope=portfolio"], ["news", "get", "/api/news/today?scope=stock&ticker=SAMPLE-A"]]);
  // the real client: the limit that is given is the limit that is kept (a short one here, so the check does not wait half a minute)
  const Api = A_api(), slow = {create: () => Api.create({fetch: () => new Promise(() => {}), timeoutMs: 25})};
  assert.deepStrictEqual(await refusalOf(AskSvc.create(slow).ask("health", null, false)), {status: 0, message: "The engine did not answer in time."});
  assert.deepStrictEqual(await refusalOf(AskSvc.create(slow).newsToday("portfolio")), {status: 0, message: "The engine did not answer in time."});
});
acheck("ask service: today's news is one Live read for one of the three scopes, with a checked stock code for a stock; anything else is refused and nothing is asked", async () => {
  const f = fakeFetch(reply(200, {scope: "portfolio", items: []})), svc = AskSvc.create(A_api().create({fetch: f}));
  assert.deepStrictEqual(await svc.newsToday("portfolio"), {scope: "portfolio", items: []});
  await svc.newsToday("market"); await svc.newsToday("market", null); await svc.newsToday("stock", "SAMPLE-A"); await svc.newsToday("stock", " m&m "); await svc.newsToday("stock", "SAMPLEUS.US"); await svc.newsToday("stock", "A".repeat(20));
  assert.deepStrictEqual(f.calls.map((x) => [x.url, x.init.method, x.init.body]), [["/api/news/today?scope=portfolio", "GET", undefined], ["/api/news/today?scope=market", "GET", undefined], ["/api/news/today?scope=market", "GET", undefined],
    ["/api/news/today?scope=stock&ticker=SAMPLE-A", "GET", undefined], ["/api/news/today?scope=stock&ticker=M%26M", "GET", undefined], ["/api/news/today?scope=stock&ticker=SAMPLEUS.US", "GET", undefined],
    ["/api/news/today?scope=stock&ticker=" + "A".repeat(20), "GET", undefined]]);
  assert.ok(f.calls.every((x) => x.url.indexOf("/demo") < 0), "the Live address: the list is the same on both sides");
  const g = fakeFetch(reply(200, {})), strict = AskSvc.create(A_api().create({fetch: g}));
  for (const args of [[], [undefined], [null], [""], ["all"], ["Portfolio"], ["PORTFOLIO"], [" portfolio"], ["portfolio&ticker=X"], ["portfolio", "SAMPLE-A"], ["market", "SAMPLE-A"], ["market", ""], ["stock"], ["stock", null], ["stock", ""],
    ["stock", "a/b"], ["stock", "A B"], ["stock", "A_B"], ["stock", ".AB"], ["stock", "A".repeat(21)], ["stock", "../x"], ["stock", 5], ["stock", ["SAMPLE-A"]], ["stock", {toString() { return "SAMPLE-A"; }}], [5], [true], [["portfolio"]], [{toString() { return "portfolio"; }}]])
    assert.deepStrictEqual(await refusalOf(strict.newsToday.apply(null, args)), {status: 0, message: "Could not load this."}, JSON.stringify(args));
  assert.strictEqual(g.calls.length, 0);
  const h = fakeFetch(reply(429, {error: "Too many news requests in a minute; wait a little."}));
  assert.deepStrictEqual(await refusalOf(AskSvc.create(A_api().create({fetch: h})).newsToday("portfolio")), {status: 429, message: "Too many news requests in a minute; wait a little."}); assert.strictEqual(h.calls.length, 1);
});
acheck("research service: dismiss and restore are each one research send to the Live address with the body {index}; the answer or the failure comes back untouched, and nothing is sent twice", async () => {
  for (const [name, addr] of [["dismiss", "/api/dismiss"], ["restore", "/api/restore"]]) {
    const f = fakeFetch(reply(200, {ok: true})), svc = ResearchSvc.create(A_api().create({fetch: f}));
    assert.deepStrictEqual(await svc[name](6), {ok: true}, name);
    assert.deepStrictEqual(f.calls.map((x) => [x.url, x.init.method, x.init.body]), [[addr, "POST", '{"index":6}']], name);
    assert.deepStrictEqual(await ResearchSvc.create(A_api().create({fetch: fakeFetch(reply(200, {ok: false}))}))[name](900), {ok: false}, "the engine's own 'not changed' is handed back");
    const g = fakeFetch(reply(500, {error: "sample failure"}));
    assert.deepStrictEqual(await refusalOf(ResearchSvc.create(A_api().create({fetch: g}))[name](1)), {status: 500, message: "sample failure"}, name); assert.strictEqual(g.calls.length, 1);
    let n = 0; const down = ResearchSvc.create(A_api().create({fetch: () => { n++; return Promise.reject(new Error("down")); }}));
    assert.deepStrictEqual(await refusalOf(down[name](1)), {status: 0, message: "Could not reach the engine."}, name); assert.strictEqual(n, 1, name + ": one request, never repeated");
    const h = fakeFetch(reply(200, {})), strict = ResearchSvc.create(A_api().create({fetch: h}));
    for (const bad of [undefined, null, "1", "", -1, 1.5, NaN, Infinity, true, [1], {index: 1}, {valueOf: () => 1}, 1n, 9007199254740992])
      assert.deepStrictEqual(await refusalOf(strict[name](bad)), {status: 0, message: BODY_WORDS, notSent: true}, name + " " + String(bad));
    assert.strictEqual(h.calls.length, 0, name);
  }
  // through a recording double: each reaches the research send alone, with its one literal address and a body of the one key; a second argument reaches nothing
  const calls = [], rec = (k) => (p, b) => { calls.push(b === undefined ? [k, p] : [k, p, b]); return Promise.resolve({}); };
  const fake = {get: rec("get"), post: rec("post"), settingsPost: rec("settingsPost"), practicePost: rec("practicePost"), practiceGet: rec("practiceGet"), researchPost: rec("researchPost")};
  const svc = ResearchSvc.create(fake);
  await svc.dismiss(3, "/api/settings", {all: true}); await svc.restore(4, {index: 9});
  assert.deepStrictEqual(calls, [["researchPost", "/api/dismiss", {index: 3}], ["researchPost", "/api/restore", {index: 4}]]);
});
acheck("research service: the size is a Live read of one checked stock code and the costs a Live read of one positive amount; anything else is refused and nothing is asked", async () => {
  const f = fakeFetch(reply(200, {qty: 34})), svc = ResearchSvc.create(A_api().create({fetch: f}));
  assert.deepStrictEqual(await svc.size("SAMPLE-A"), {qty: 34}); await svc.size(" sample-a "); await svc.size("M&M"); await svc.size("A.B_C-D");
  await svc.costs(25000); await svc.costs(0.5); await svc.costs(1e21); await svc.costs(1e-7); await svc.costs(Number.MAX_VALUE);
  assert.deepStrictEqual(f.calls.map((x) => [x.url, x.init.method, x.init.body]), [["/api/size?ticker=SAMPLE-A", "GET", undefined], ["/api/size?ticker=SAMPLE-A", "GET", undefined], ["/api/size?ticker=M%26M", "GET", undefined],
    ["/api/size?ticker=A.B_C-D", "GET", undefined], ["/api/costs?amount=25000", "GET", undefined], ["/api/costs?amount=0.5", "GET", undefined], ["/api/costs?amount=1e%2B21", "GET", undefined],
    ["/api/costs?amount=1e-7", "GET", undefined], ["/api/costs?amount=1.7976931348623157e%2B308", "GET", undefined]]);
  assert.ok(f.calls.every((x) => x.url.indexOf("/demo") < 0), "the Live address, never the practice one");
  const g = fakeFetch(reply(200, {})), strict = ResearchSvc.create(A_api().create({fetch: g}));
  const badCodes = [undefined, null, 5, {}, [], ["SAMPLE-A"], "", " ", "A B", "A/B", "../x", "A?x=1", "A&x=1/..", "A#b", "A%26B", "x\u0000", "<b>", "é", "A".repeat(21), "A\nB", "A,B", "-A", ".A", "&A", "A=B", "^SAMPLEIDX",
    "SAMPLE-A&equity=1", "SAMPLE-A?risk_pct=50", {toString: () => "SAMPLE-A"}, new String("SAMPLE-A")];
  for (const b of badCodes) assert.deepStrictEqual(await refusalOf(strict.size(b)), {status: 0, message: "Could not load this."}, "size " + JSON.stringify(b));
  const badAmounts = [undefined, null, 0, -0, -1, -0.01, NaN, Infinity, -Infinity, "25000", "", " ", "1e3", true, [25000], {}, {valueOf: () => 5}, 5n, new Number(5), "25000&x=1"];
  for (const b of badAmounts) assert.deepStrictEqual(await refusalOf(strict.costs(b)), {status: 0, message: "Could not load this."}, "costs " + String(b));
  assert.strictEqual(g.calls.length, 0, "nothing was asked");
  // through a recording double: the plain Live read alone; a second argument reaches nothing
  const calls = [], rec = (k) => (p) => { calls.push([k, p]); return Promise.resolve({}); };
  const fake = {get: rec("get"), practiceGet: rec("practiceGet"), post: rec("post"), researchPost: rec("researchPost")};
  await ResearchSvc.create(fake).size("SAMPLE-A", "&equity=5"); await ResearchSvc.create(fake).costs(1000, "&x=1");
  assert.deepStrictEqual(calls, [["get", "/api/size?ticker=SAMPLE-A"], ["get", "/api/costs?amount=1000"]]);
  // a failure comes back untouched, once
  let n = 0; const err = {status: 400, message: "amount must be positive"}; const down = ResearchSvc.create({get: () => { n++; return Promise.reject(err); }});
  await assert.rejects(() => down.costs(5), (e) => e === err); await assert.rejects(() => down.size("SAMPLE-A"), (e) => e === err); assert.strictEqual(n, 2);
});

// ---- Live and Practice (stage 9b, part 1, task 3): the switch, the PRACTICE badge, the notice line and the second shared read ----
const Address_ = require(path.join(A_DIR, "state", "address.js"));
const PracticeSvc = require(path.join(A_DIR, "services", "practice-service.js"));
const NOTICE_LIVE = "This page shows your Live account. Its practice view is not built yet.", NOTICE_LIVE_ONLY = "Live only: this page controls or reports on the real agent.";
const NOTICE_SHARED = "Same in Live and Practice: this page shows market and research data, not account money.";
check("account: only account=practice in the address means Practice; no parameter, account=live, any other value or an odd address is Live", () => {
  assert.strictEqual(A.addressAccount("#deals?account=practice"), "practice");
  assert.strictEqual(A.addressAccount("#deals?side=Sell&account=practice&view=all"), "practice");
  for (const h of ["#deals", "#deals?account=live", "#deals?account=Practice", "#deals?account=PRACTICE", "#deals?account=practice%20", "#deals?account=demo", "#deals?account=", "#deals?account", "#deals?Account=practice",
    "#deals?account=live&account=practice", "#deals?accounts=practice", "#deals?x=account=practice", "deals?account=practice", "", "#", null, undefined, 5, {}])
    assert.strictEqual(A.addressAccount(h), "live", JSON.stringify(h));
  for (const d of A.DESTINATIONS.map((x) => x.id)) assert.strictEqual(A.accountFor("#" + d + "?account=practice"), d === "replay" ? "live" : "practice", d);
  for (const h of ["#gallery?account=practice", "#replay?r=x&account=practice", "#overview", "#nope", ""]) assert.strictEqual(A.accountFor(h), h === "#nope" ? "live" : "live", h);
  assert.strictEqual(A.accountFor("#nope?account=practice"), "practice", "an unknown page is Overview, which takes the choice");
});
check("account: changing the account rewrites only that parameter; the page and every other parameter are kept, and Live is written as no parameter", () => {
  assert.strictEqual(A.accountHash("#deals", "practice"), "#deals?account=practice");
  assert.strictEqual(A.accountHash("#deals?side=Sell&view=all", "practice"), "#deals?account=practice&side=Sell&view=all");
  assert.strictEqual(A.accountHash("#deals?account=practice&side=Sell&view=all", "live"), "#deals?side=Sell&view=all");
  assert.strictEqual(A.accountHash("#deals?account=practice", "live"), "#deals");
  assert.strictEqual(A.accountHash("#deals?account=practice", "practice"), "#deals?account=practice");
  assert.strictEqual(A.accountHash("#research?stock=SAMPLE-A&account=junk", "practice"), "#research?account=practice&stock=SAMPLE-A");
  assert.strictEqual(A.accountHash("#research?stock=%3Cb%3E", "practice"), "#research?account=practice&stock=%3Cb%3E", "a value stays encoded");
  for (const odd of ["", "#", "#nope", null, undefined]) { assert.strictEqual(A.accountHash(odd, "practice"), "#overview?account=practice", String(odd)); assert.strictEqual(A.accountHash(odd, "live"), "#overview", String(odd)); }
  for (const other of ["Practice", "demo", "", null, undefined, true]) assert.strictEqual(A.accountHash("#deals?account=practice&view=all", other), "#deals?view=all", "anything but practice is Live: " + String(other));
  for (const d of A.DESTINATIONS.map((x) => x.id)) { const there = A.accountHash("#" + d, "practice"); assert.strictEqual(Address_.parse(there).page, d); assert.strictEqual(A.accountHash(there, "live"), "#" + d); }
});
check("account: the navigation links carry account=practice while the address says Practice, and nothing in Live; the page marked and the counts are as before", () => {
  const live = A.navHtml("deals", {deals: 2}), same = A.navHtml("deals", {deals: 2}, "live"), practice = A.navHtml("deals", {deals: 2}, "practice");
  assert.strictEqual(live, same); assert.ok(!live.includes("account"));
  for (const d of A.DESTINATIONS.map((x) => x.id)) { assert.ok(live.includes('href="#' + d + '"'), d); assert.ok(practice.includes('href="#' + d + '?account=practice"'), d); assert.ok(!practice.includes('href="#' + d + '"'), d); }
  assert.strictEqual((practice.match(/<a /g) || []).length, 8); assert.strictEqual((practice.match(/aria-current="page"/g) || []).length, 1);
  assert.ok(/href="#deals\?account=practice"[^>]*aria-current="page"/.test(practice) && practice.includes(">2<"));
  assert.strictEqual(practice.split("?account=practice").join(""), live, "nothing else in the navigation changes");
  for (const junk of ["Practice", "<b>", '"><script>', 1, {}, null]) assert.strictEqual(A.navHtml("deals", {deals: 2}, junk), live, "only the exact word adds anything: " + String(junk));
});
check("account: a link inside a page keeps Practice when it is pressed; a link that names an account, another site's link, the skip link and Live are left alone", () => {
  assert.strictEqual(A.carriedHash("#research?stock=SAMPLE-A", "practice"), "#research?account=practice&stock=SAMPLE-A");
  assert.strictEqual(A.carriedHash("#deals", "practice"), "#deals?account=practice");
  assert.strictEqual(A.carriedHash("#replay", "practice"), "#replay?account=practice");
  for (const href of ["#deals?account=live", "#deals?account=practice", "#page", "#nope", "#", "", "/screener", "https://example.invalid/#deals", "deals", null, undefined, 5]) assert.strictEqual(A.carriedHash(href, "practice"), null, String(href));
  for (const acc of ["live", "Practice", undefined, null]) assert.strictEqual(A.carriedHash("#deals", acc), null, String(acc));
});
check("account: a page that rewrites its own filters keeps the shell's choice in the address (Address.keep), a link it builds does not, and nothing is kept once cleared", () => {
  const made = () => { const calls = []; return {calls, replaceState(a, b, url) { calls.push(url); }}; };
  try {
    assert.strictEqual(Address_.keep({account: "practice"}), 1);
    let h = made(); Address_.replace("deals", {side: "Sell"}, h); Address_.replace("deals", {}, h); Address_.replace("deals", null, h); Address_.replace("deals", {account: "live", view: "all"}, h);
    assert.deepStrictEqual(h.calls, ["#deals?account=practice&side=Sell", "#deals?account=practice", "#deals?account=practice", "#deals?account=live&view=all"]);
    assert.strictEqual(Address_.build("research", {stock: "SAMPLE-A"}), "#research?stock=SAMPLE-A", "build says only what it was given");
    for (const bad of [{Account: "x"}, {account: ""}, {account: 5}, {account: "x".repeat(81)}, [], "account=practice", 5]) assert.strictEqual(Address_.keep(bad), 0, JSON.stringify(bad));
    assert.strictEqual(Address_.keep(null), 0);
    h = made(); Address_.replace("deals", {side: "Sell"}, h); Address_.replace("deals", null, h); assert.deepStrictEqual(h.calls, ["#deals?side=Sell", "#deals"]);
  } finally { Address_.keep(null); }
});
check("account: applyAddress takes the account from the address alone, App.account() says it, and the address script is told to carry it; Replay ignores it", () => {
  const h = () => { const calls = []; Address_.replace("x", {}, {replaceState(a, b, url) { calls.push(url); }}); return calls[0]; };
  try {
    assert.strictEqual(A.account(), "live", "Live before any address is read");
    assert.deepStrictEqual(A.applyAddress("#deals?account=practice&view=all"), {id: "deals", account: "practice", changed: true}); assert.strictEqual(A.account(), "practice"); assert.strictEqual(h(), "#x?account=practice");
    assert.deepStrictEqual(A.applyAddress("#research?account=practice"), {id: "research", account: "practice", changed: false});
    assert.deepStrictEqual(A.applyAddress("#replay?account=practice"), {id: "replay", account: "live", changed: true}); assert.strictEqual(A.account(), "live", "Replay is its own practice desk");
    assert.strictEqual(h(), "#x?account=practice", "the address still says Practice, so leaving Replay by the navigation comes back to it");
    assert.deepStrictEqual(A.applyAddress("#overview?account=practice"), {id: "overview", account: "practice", changed: true});
    assert.deepStrictEqual(A.applyAddress("#overview"), {id: "overview", account: "live", changed: true}); assert.strictEqual(A.account(), "live"); assert.strictEqual(h(), "#x");
    assert.deepStrictEqual(A.applyAddress("#overview?account=live"), {id: "overview", account: "live", changed: false});
    assert.deepStrictEqual(A.applyAddress("#gallery?account=practice"), {id: "gallery", account: "live", changed: false});
  } finally { A.applyAddress("#overview"); Address_.keep(null); }
});
check("switch: Live is pressed unless Practice is shown; exactly one is pressed; it is hidden on Replay (and the gallery), where the address's account is ignored", () => {
  for (const d of A.DESTINATIONS.map((x) => x.id).filter((x) => x !== "replay")) {
    assert.deepStrictEqual(A.switchView(d, "live"), {hidden: false, live: true, practice: false}, d);
    assert.deepStrictEqual(A.switchView(d, "practice"), {hidden: false, live: false, practice: true}, d);
    for (const junk of [undefined, null, "Practice", "demo", 1]) assert.deepStrictEqual(A.switchView(d, junk), {hidden: false, live: true, practice: false}, d);
  }
  for (const d of ["replay", "gallery", "nope", null, undefined, "__proto__", "constructor"]) for (const acc of ["live", "practice"]) assert.deepStrictEqual(A.switchView(d, acc), {hidden: true, live: true, practice: false}, String(d));
});
check("switch: Left and Right move between the two buttons and wrap; no other key is taken (Enter and Space press the button as any button does)", () => {
  assert.strictEqual(A.switchKey("ArrowRight", 0), 1); assert.strictEqual(A.switchKey("ArrowLeft", 1), 0); assert.strictEqual(A.switchKey("ArrowRight", 1), 0); assert.strictEqual(A.switchKey("ArrowLeft", 0), 1);
  for (const k of ["Enter", " ", "Spacebar", "Tab", "ArrowUp", "ArrowDown", "Home", "End", "a", "", null, undefined]) for (const i of [0, 1]) assert.strictEqual(A.switchKey(k, i), null, String(k));
  for (const i of [-1, 2, "0", null, undefined]) assert.strictEqual(A.switchKey("ArrowRight", i), null, String(i));
});
// two stand-in buttons and their group, as the switch is given them
function switchRig(hash) {
  const r = {hash, went: [], focused: null};
  const button = (name) => ({name, attrs: {}, on: {}, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(t, f) { assert.ok(!this.on[t], "one handler per event"); this.on[t] = f; }, focus() { r.focused = name; }});
  r.group = {hidden: false}; r.buttons = [button("live"), button("practice")];
  r.sw = A.makeSwitch({group: r.group, buttons: r.buttons, hash: () => r.hash, go: (h) => { r.went.push(h); r.hash = h; }});
  r.pressed = () => r.buttons.map((b) => b.attrs["aria-pressed"]);
  r.key = (i, key) => { const e = {key, prevented: false, preventDefault() { this.prevented = true; }}; r.buttons[i].on.keydown(e); return e.prevented; };
  return r;
}
check("switch: a press changes the account in the address and nothing else; a press on the pressed button, or on a page that ignores the choice, does nothing", () => {
  const r = switchRig("#deals?side=Sell&view=all");
  assert.deepStrictEqual(Object.keys(r.buttons[0].on).sort(), ["click", "keydown"]); assert.deepStrictEqual(Object.keys(r.buttons[1].on).sort(), ["click", "keydown"]);
  r.buttons[0].on.click(); assert.deepStrictEqual(r.went, [], "Live is already shown");
  r.buttons[1].on.click(); assert.deepStrictEqual(r.went, ["#deals?account=practice&side=Sell&view=all"]);
  r.buttons[1].on.click(); assert.strictEqual(r.went.length, 1, "Practice is already shown");
  r.buttons[0].on.click(); assert.deepStrictEqual(r.went.slice(1), ["#deals?side=Sell&view=all"]);
  const rp = switchRig("#replay?r=one&account=practice"); rp.buttons[0].on.click(); rp.buttons[1].on.click(); assert.deepStrictEqual(rp.went, [], "Replay ignores the switch");
  const g = switchRig("#gallery"); g.buttons[1].on.click(); assert.deepStrictEqual(g.went, []);
  for (const junk of ["Practice", "demo", "", null, undefined]) assert.strictEqual(switchRig("#deals").sw.press(junk), false, String(junk));
  assert.strictEqual(switchRig("#deals").sw.press("practice"), true);
});
check("switch: aria-pressed follows the account shown, the group is hidden on Replay, and Left and Right move the focus without pressing anything", () => {
  const r = switchRig("#deals");
  r.sw.paint("deals", "live"); assert.deepStrictEqual(r.pressed(), ["true", "false"]); assert.strictEqual(r.group.hidden, false);
  r.sw.paint("deals", "practice"); assert.deepStrictEqual(r.pressed(), ["false", "true"]); assert.strictEqual(r.group.hidden, false);
  r.sw.paint("replay", "practice"); assert.deepStrictEqual(r.pressed(), ["true", "false"]); assert.strictEqual(r.group.hidden, true);
  r.sw.paint("health", "practice"); assert.deepStrictEqual(r.pressed(), ["false", "true"]); assert.strictEqual(r.group.hidden, false);
  assert.strictEqual(r.key(0, "ArrowRight"), true); assert.strictEqual(r.focused, "practice");
  assert.strictEqual(r.key(1, "ArrowRight"), true); assert.strictEqual(r.focused, "live");
  assert.strictEqual(r.key(0, "ArrowLeft"), true); assert.strictEqual(r.focused, "practice");
  assert.strictEqual(r.key(1, "ArrowLeft"), true); assert.strictEqual(r.focused, "live");
  r.focused = null;
  for (const k of ["Enter", " ", "Tab", "ArrowDown", "Home"]) { assert.strictEqual(r.key(0, k), false, k); assert.strictEqual(r.focused, null, k); }
  assert.deepStrictEqual(r.went, [], "a key never changes the account by itself");
  assert.doesNotThrow(() => A.makeSwitch({group: null, buttons: [null, null], hash: () => "#deals", go: () => {}}).paint("deals", "practice"));   // a page without the switch: nothing to write, nothing thrown
});
check("switch: the header holds two real buttons, Live and Practice, in a group named Account shown, after the title and before the mode; Live is pressed until the address is read", () => {
  const html = require("fs").readFileSync(path.join(A_DIR, "index.html"), "utf8");
  const group = html.match(/<div id="account" class="account-switch" role="group" aria-label="Account shown">([\s\S]*?)<\/div>/);
  assert.ok(group, "the group"); assert.strictEqual(html.split('id="account"').length - 1, 1); assert.strictEqual(html.split('aria-label="Account shown"').length - 1, 1);
  assert.deepStrictEqual(group[1].match(/<button[^>]*>[^<]*<\/button>/g), ['<button id="account-live" type="button" data-account="live" aria-pressed="true">Live</button>', '<button id="account-practice" type="button" data-account="practice" aria-pressed="false">Practice</button>']);
  assert.ok(!/\son[a-z]+\s*=/i.test(group[0]) && !/<a\b|<input\b|<select\b/i.test(group[0]), "no handler attribute, and no second control for the same choice");
  assert.ok(html.indexOf('id="title"') < html.indexOf('id="account"') && html.indexOf('id="account"') < html.indexOf('id="mode"') && html.indexOf('id="mode"') < html.indexOf('id="context"'));
  assert.ok(html.indexOf('id="banner"') < html.indexOf('<div id="notice"></div>') && html.indexOf('<div id="notice"></div>') < html.indexOf('<main id="page"'), "the notice line sits under the header and above the page");
  assert.strictEqual(html.split('id="notice"').length - 1, 1);
});
check("context: Practice has its own badge, PRACTICE · practice money only, on every destination that takes the choice; Replay keeps its own badge whatever the account; Live has none", () => {
  const badge = {id: "practice", text: "PRACTICE · practice money only"};
  for (const d of A.DESTINATIONS.map((x) => x.id).filter((x) => x !== "replay")) {
    assert.deepStrictEqual(A.contextFor(d, null, "practice"), badge, d); assert.deepStrictEqual(A.contextFor(d, "2021-03-15", "practice"), badge, d);
    for (const acc of ["live", undefined, null, "Practice", "demo", true]) assert.strictEqual(A.contextFor(d, null, acc), null, d + " " + String(acc));
  }
  for (const acc of ["practice", "live", undefined]) {
    assert.deepStrictEqual(A.contextFor("replay", null, acc), {id: "replay", text: "Replay · past prices · practice money · nothing here reaches Groww"}, "Replay wins on its own page");
    assert.strictEqual(A.contextFor("replay", "2021-03-15", acc).id, "replay");
  }
  for (const d of ["gallery", "nope", "", null, undefined, 5, "__proto__", "constructor", "toString"]) assert.strictEqual(A.contextFor(d, null, "practice"), null, String(d));
  const html = A.contextHtml(badge);
  assert.strictEqual(html, '<span class="chip context-badge" data-context="practice">PRACTICE · practice money only</span>');
  assert.ok(!/Paper trading only/i.test(html));
  assert.ok(A.contextHtml({id: "replay", text: "x"}).includes('data-context="replay"'));
  for (const bad of [{id: "live", text: "x"}, {id: "practice"}, {id: '"><b>', text: "x"}, {id: "toString", text: "x"}, null, "practice", []]) assert.strictEqual(A.contextHtml(bad), "", JSON.stringify(bad));
  assert.ok(!A.contextHtml({id: "practice", text: "<img src=x>"}).includes("<img"));
});
check("notice: while Practice is chosen a page that still shows the Live account says so in one status line; a Live-only page says that; a page that marks its own sections has none; Live and Replay have none", () => {
  assert.ok(Object.isFrozen(A.PRACTICE_VIEWS));
  assert.deepStrictEqual(Object.keys(A.PRACTICE_VIEWS), A.DESTINATIONS.map((x) => x.id), "one entry for each of the eight destinations, and no other");
  assert.deepStrictEqual(A.PRACTICE_VIEWS, {overview: "mixed", portfolio: "mixed", deals: "mixed", research: "mixed", strategy: "shared", replay: "live", screener: "shared", health: "live-only"});
  // task 7: no destination that takes the choice is left saying "its practice view is not built yet" (Replay keeps the word and never takes the choice)
  assert.deepStrictEqual(Object.keys(A.PRACTICE_VIEWS).filter((k) => A.PRACTICE_VIEWS[k] === "live"), ["replay"]);
  for (const d of A.DESTINATIONS.map((x) => x.id)) assert.notStrictEqual(A.practiceNotice(d, "practice"), NOTICE_LIVE, d);
  for (const d of ["strategy", "screener"]) assert.strictEqual(A.practiceNotice(d, "practice"), NOTICE_SHARED, d + ": market and research data, the same in both accounts");
  for (const d of ["overview", "portfolio", "deals", "research"]) assert.strictEqual(A.practiceNotice(d, "practice"), "", d + " draws the practice figures itself and marks its own Live-only sections: the shell adds no line");
  assert.strictEqual(A.practiceNotice("health", "practice"), NOTICE_LIVE_ONLY);
  assert.strictEqual(A.practiceNotice("replay", "practice"), "", "Replay has no notice: the switch is hidden there");
  for (const d of A.DESTINATIONS.map((x) => x.id)) for (const acc of ["live", undefined, null, "Practice"]) assert.strictEqual(A.practiceNotice(d, acc), "", d);
  // the three kinds, on a map a later task would hold
  const later = {overview: "mixed", deals: "live", health: "live-only", portfolio: "other", research: 5, replay: "live-only", screener: "shared"};
  assert.strictEqual(A.practiceNotice("overview", "practice", later), "", "a mixed page marks its own Live-only sections");
  assert.strictEqual(A.practiceNotice("deals", "practice", later), NOTICE_LIVE);
  assert.strictEqual(A.practiceNotice("health", "practice", later), NOTICE_LIVE_ONLY);
  assert.strictEqual(A.practiceNotice("screener", "practice", later), NOTICE_SHARED);
  for (const d of ["portfolio", "research", "strategy", "replay", "gallery", "nope", "__proto__", "constructor"]) assert.strictEqual(A.practiceNotice(d, "practice", later), "", d);
  assert.strictEqual(A.practiceNoticeHtml(NOTICE_SHARED), '<div class="practice-notice" role="status">' + NOTICE_SHARED + "</div>");
  assert.strictEqual(NOTICE_SHARED, "Same in Live and Practice: this page shows market and research data, not account money.");
  assert.strictEqual(A.practiceNoticeHtml(NOTICE_LIVE), '<div class="practice-notice" role="status">' + NOTICE_LIVE + "</div>");
  assert.strictEqual(A.practiceNoticeHtml(NOTICE_LIVE_ONLY), '<div class="practice-notice" role="status">' + NOTICE_LIVE_ONLY + "</div>");
  for (const none of ["", null, undefined, 5, {}]) assert.strictEqual(A.practiceNoticeHtml(none), "", String(none));
  assert.ok(!A.practiceNoticeHtml("<img src=x> & more").includes("<img"));
  // the shell writes it once, and takes it away again
  const cell = {n: 0, v: "", set innerHTML(x) { this.n++; this.v = x; }, get innerHTML() { return this.v; }};
  const paint = A.makePainter({notice: cell});
  paint.notice(A.practiceNotice("strategy", "practice")); paint.notice(A.practiceNotice("screener", "practice")); assert.strictEqual(cell.n, 1, "the same line is not announced again"); assert.ok(cell.v.includes(NOTICE_SHARED));
  paint.notice(A.practiceNotice("health", "practice")); assert.strictEqual(cell.n, 2); assert.ok(cell.v.includes(NOTICE_LIVE_ONLY) && !cell.v.includes(NOTICE_SHARED));
  paint.notice(A.practiceNotice("health", "live")); assert.strictEqual(cell.v, "");
  assert.doesNotThrow(() => A.makePainter({}).notice(NOTICE_LIVE));
});
const PRACTICE_SVC_SENDS = [["order", "/api/order"], ["cancel", "/api/order/cancel"], ["close", "/api/close"], ["stop", "/api/stop"], ["sellPreview", "/api/practice/sell-preview"], ["sell", "/api/practice/sell"],
  ["copyGroww", "/api/practice/copy-groww"], ["resetToGroww", "/api/practice/reset-to-groww"], ["reset", "/api/reset"]];
acheck("practice service: the state is read through the client's practice read with no argument in the address; its calls are three reads and the nine sends and no other", async () => {
  const f = fakeFetch(reply(200, {page: "demo", account: {equity: 100000}})), svc = PracticeSvc.create(A_api().create({fetch: f}));
  const names = ["state", "size", "lookup"].concat(PRACTICE_SVC_SENDS.map((x) => x[0]));
  assert.deepStrictEqual(Object.keys(svc), names); assert.ok(Object.isFrozen(svc)); assert.deepStrictEqual(Object.keys(PracticeSvc).sort(), names.concat(["create"]).sort()); assert.ok(Object.isFrozen(PracticeSvc));
  assert.deepStrictEqual(PRACTICE_SVC_SENDS.map((x) => x[1]), NINE_PRACTICE, "one send for each address of the client's list, and no other");
  assert.deepStrictEqual(await svc.state(), {page: "demo", account: {equity: 100000}});
  assert.deepStrictEqual(f.calls.map((x) => [x.url, x.init.method, x.init.body]), [["/demo/api/state", "GET", undefined]]);
  const calls = [], fake = {practiceGet: (p) => { calls.push(["practiceGet", p]); return Promise.resolve({}); }, get: (p) => { calls.push(["get", p]); return Promise.resolve({}); }, practicePost: (p) => { calls.push(["practicePost", p]); return Promise.resolve({}); }};
  await PracticeSvc.create(fake).state("/api/other", {x: 1}); assert.deepStrictEqual(calls, [["practiceGet", "/api/state"]], "no argument reaches the address");
  const g = fakeFetch(reply(500, {error: "the practice account could not be read"}));
  await assert.rejects(PracticeSvc.create(A_api().create({fetch: g})).state(), (e) => e.status === 500 && e.message === "the practice account could not be read"); assert.strictEqual(g.calls.length, 1, "one call, no retry");
});
acheck("practice service: each of the nine sends is one POST under the practice prefix with the body it was given; the answer or the failure comes back untouched, and nothing is sent twice", async () => {
  for (const [name, addr] of PRACTICE_SVC_SENDS) {
    const f = fakeFetch(reply(200, {ok: true, n: name})), svc = PracticeSvc.create(A_api().create({fetch: f})), body = {symbol: "SAMPLE-A", qty: 3, flag: null};
    assert.deepStrictEqual(await svc[name](body), {ok: true, n: name}, name);
    assert.deepStrictEqual(f.calls.map((x) => [x.url, x.init.method, x.init.body]), [["/demo" + addr, "POST", JSON.stringify(body)]], name);
    assert.deepStrictEqual(body, {symbol: "SAMPLE-A", qty: 3, flag: null}, "the body is not changed");
    // a refusal, with the engine's flags, is handed on as the client gave it; an answer that did not arrive too; never a second request
    const g = fakeFetch(reply(409, {error: "no", needs_confirm: true, copied_on: "15 Dec 2026"}));
    assert.deepStrictEqual(await refusalOf(PracticeSvc.create(A_api().create({fetch: g}))[name]({})), {status: 409, message: "no", needs_confirm: true, copied_on: "15 Dec 2026"}, name); assert.strictEqual(g.calls.length, 1);
    let n = 0; const down = PracticeSvc.create(A_api().create({fetch: () => { n++; return Promise.reject(new Error("down")); }}));
    assert.deepStrictEqual(await refusalOf(down[name]({})), {status: 0, message: "Could not reach the engine."}, name); assert.strictEqual(n, 1, name + ": one request, never repeated");
    // a body that is not a plain object is refused by the client before anything is sent
    const h = fakeFetch(reply(200, {})), strict = PracticeSvc.create(A_api().create({fetch: h}));
    for (const bad of [undefined, null, "x", 5, [], [{symbol: "SAMPLE-A"}]]) assert.strictEqual((await refusalOf(strict[name](bad))).notSent, true, name + " " + JSON.stringify(bad));
    assert.strictEqual(h.calls.length, 0, name);
  }
  // through a recording double: each send reaches the practice send alone, with its one literal address
  const calls = [], fake = {practiceGet: (p) => { calls.push(["practiceGet", p]); return Promise.resolve({}); }, practicePost: (p, b) => { calls.push(["practicePost", p, b]); return Promise.resolve({}); },
    get: (p) => { calls.push(["get", p]); return Promise.resolve({}); }, post: (p) => { calls.push(["post", p]); return Promise.resolve({}); }, settingsPost: (p) => { calls.push(["settingsPost", p]); return Promise.resolve({}); }};
  const svc = PracticeSvc.create(fake);
  for (const [name] of PRACTICE_SVC_SENDS) await svc[name]({k: name}, "/api/settings", {other: 1});
  assert.deepStrictEqual(calls, PRACTICE_SVC_SENDS.map(([name, addr]) => ["practicePost", addr, {k: name}]), "a second argument reaches nothing");
});
acheck("practice service: the size and the look-up are practice reads of one checked stock code; a bad code is refused and nothing is asked", async () => {
  const f = fakeFetch(reply(200, {qty: 34})), svc = PracticeSvc.create(A_api().create({fetch: f}));
  assert.deepStrictEqual(await svc.size("SAMPLE-A"), {qty: 34}); await svc.lookup(" sample-a "); await svc.size("M&M"); await svc.lookup("A.B_C-D");
  assert.deepStrictEqual(f.calls.map((x) => [x.url, x.init.method, x.init.body]), [["/demo/api/size?ticker=SAMPLE-A", "GET", undefined], ["/demo/api/lookup?ticker=SAMPLE-A", "GET", undefined],
    ["/demo/api/size?ticker=M%26M", "GET", undefined], ["/demo/api/lookup?ticker=A.B_C-D", "GET", undefined]]);
  const g = fakeFetch(reply(200, {})), strict = PracticeSvc.create(A_api().create({fetch: g}));
  const bad = [undefined, null, 5, {}, [], ["SAMPLE-A"], "", " ", "A B", "A/B", "../x", "A?x=1", "A&x=1/..", "A#b", "A%26B", "x\u0000", "<b>", "é", "A".repeat(21), "A\nB", "A,B", "-A", ".A", "&A", "A=B", "SAMPLE-A&equity=1", "SAMPLE-A?risk_pct=50",
    {toString: () => "SAMPLE-A"}, new String("SAMPLE-A")];
  for (const m of ["size", "lookup"]) for (const b of bad) assert.deepStrictEqual(await refusalOf(strict[m](b)), {status: 0, message: "Could not load this."}, m + " " + JSON.stringify(b));
  assert.strictEqual(g.calls.length, 0, "nothing was asked");
  await strict.size("A".repeat(20)); assert.deepStrictEqual(g.calls.map((x) => x.url), ["/demo/api/size?ticker=" + "A".repeat(20)]);
  // never the Live address: through a recording double the reads reach the practice read alone
  const calls = [], fake = {practiceGet: (p) => { calls.push(["practiceGet", p]); return Promise.resolve({}); }, get: (p) => { calls.push(["get", p]); return Promise.resolve({}); }};
  await PracticeSvc.create(fake).size("SAMPLE-A", "&equity=5"); await PracticeSvc.create(fake).lookup("SAMPLE-A", "x");
  assert.deepStrictEqual(calls, [["practiceGet", "/api/size?ticker=SAMPLE-A"], ["practiceGet", "/api/lookup?ticker=SAMPLE-A"]]);
});
acheck("practice state: it is asked only while Practice is the account shown, through the practice service; in Live and on Replay nothing is requested", async () => {
  const f = fakeFetch(reply(200, {page: "demo"})), svc = PracticeSvc.create(A_api().create({fetch: f}));
  let acc = "live", t = 1000;
  const ps = A.makePracticeState({load: () => svc.state(), now: () => t, account: () => acc});
  const off = await ps.read(); assert.deepStrictEqual(off, {ok: false, status: 0, message: "The practice account is not the one shown.", notAsked: true});
  await ps.read({fresh: true}); await ps.read({maxAgeMs: 60000}); await assert.rejects(ps.data(), (e) => e.status === 0);
  assert.strictEqual(f.calls.length, 0, "Live: no request at all");
  acc = "practice";
  const on = await ps.read(); assert.strictEqual(on.ok, true); assert.deepStrictEqual(on.data, {page: "demo"});
  assert.deepStrictEqual(f.calls.map((x) => x.url), ["/demo/api/state"]);
  assert.deepStrictEqual(await ps.data({maxAgeMs: 60000}), {page: "demo"}); assert.strictEqual(f.calls.length, 1, "a young answer is shared, as with the Live read");
  const two = await Promise.all([ps.read(), ps.read()]); assert.strictEqual(f.calls.length, 2, "two callers share one read"); assert.strictEqual(two[0].seq, two[1].seq);
  two[0].data.page = "changed"; assert.strictEqual(two[1].data.page, "demo", "each caller has its own copy");
  acc = "live"; await ps.read({maxAgeMs: 60000}); assert.strictEqual(f.calls.length, 2, "back in Live: the kept answer is not served and nothing is asked");
  // the real shell, before any address is read and on Replay: Live, so its own practice read asks nothing
  try {
    assert.strictEqual(A.account(), "live"); assert.strictEqual((await A.practiceState()).notAsked, true); await assert.rejects(A.practiceStateData(), (e) => e.status === 0);
    A.applyAddress("#replay?account=practice"); assert.strictEqual((await A.practiceState({fresh: true})).notAsked, true);
  } finally { A.applyAddress("#overview"); Address_.keep(null); }
  const app = require("fs").readFileSync(path.join(A_DIR, "app.js"), "utf8");
  assert.strictEqual(app.split('var Practice = lib("PracticeService", "./services/practice-service.js");').length - 1, 1);
  assert.strictEqual(app.split("makePracticeState({load: function () { return Practice.state(); }, now: shellClock, account: currentAccount})").length - 1, 1, "the shell's own practice read is the service's state call");
  assert.strictEqual(app.split("Practice.").length - 1, 1, "and the shell asks the practice service for nothing else");
});
acheck("practice state: it is forgotten when the account changes, and an answer that lands after the change is not handed on", async () => {
  let acc = "practice", n = 0; const waiting = [];
  const ps = A.makePracticeState({load: () => { n++; return new Promise((res) => waiting.push(res)); }, now: () => 1000, account: () => acc});
  const first = ps.read(); await Promise.resolve(); assert.strictEqual(n, 1);
  acc = "live"; ps.forget(); waiting[0]({cash: 1});
  assert.strictEqual((await first).notAsked, true, "the answer began in Practice and landed in Live");
  acc = "practice"; const second = ps.read({maxAgeMs: 60000}); await Promise.resolve(); assert.strictEqual(n, 2, "nothing from before the change is kept"); waiting[1]({cash: 2});
  assert.deepStrictEqual((await second).data, {cash: 2});
  const third = ps.read(); await Promise.resolve(); ps.forget(); waiting[2]({cash: 3}); assert.strictEqual((await third).notAsked, true, "forgotten while still Practice (a stop): not handed on either");
  assert.deepStrictEqual((await (async () => { const p = ps.read({maxAgeMs: 60000}); await Promise.resolve(); waiting[3]({cash: 4}); return p; })()).data, {cash: 4});
  // the shell forgets it when the address changes the account, and not when only the page changes
  const app = require("fs").readFileSync(path.join(A_DIR, "app.js"), "utf8");
  assert.ok(app.includes("if (changed) practice.forget();") && app.includes("forgetAlso: forgetPracticeState"), "forgotten on an account change, and on a stop");
});
acheck("mode in Practice: the badge and its sentence come from the Live state alone; a practice state that says real orders are off changes nothing, and the PRACTICE badge sits beside it", async () => {
  const live = {now: "2026-12-14T09:00:00+00:00", page: "live", halt: null, settings: {real_orders_persisted: true, auto_trade_persisted: true, auto_trade_mixed: false}};
  const demo = {now: "2026-12-14T09:00:00+00:00", page: "demo", halt: null, settings: {real_orders_persisted: false, auto_trade_persisted: false, auto_trade_mixed: false}, account: {paper: true}};
  const asked = [];
  const shared = A.makeSharedState({load: () => { asked.push("/api/state"); return Promise.resolve(live); }, now: () => 1000});
  const practice = A.makePracticeState({load: () => { asked.push("practice state"); return Promise.resolve(demo); }, now: () => 1000, account: () => "practice"});
  const core = A.makeHeaderCore({shared, getJson: (p) => { asked.push(p); return Promise.resolve(p === "/api/approvals" ? {on: false} : {market_open: true}); },
    post: () => Promise.reject(new Error("no send")), confirm: () => Promise.resolve(false), toast: () => {}, clock: () => 1000, changed: () => {}});
  assert.deepStrictEqual((await practice.read()).data.settings, demo.settings);   // the practice state is there, and says no real orders
  await core.refresher.refresh();
  assert.deepStrictEqual(core.view().mode, {badge: "auto", text: "Real orders: the agent places them itself"});
  assert.deepStrictEqual(asked, ["practice state", "/api/state", "/api/approvals", "/api/freshness"], "the header read the Live state and never the practice one");
  const cell = () => ({n: 0, v: "", set innerHTML(x) { this.n++; this.v = x; }, get innerHTML() { return this.v; }});
  const els = {mode: cell(), context: cell(), notice: cell(), banner: cell(), asof: {textContent: ""}, stop: {disabled: true, textContent: ""}};
  const paint = A.makePainter(els);
  paint(core.view(), core.busy(), core.market()); paint.context(A.contextFor("overview", null, "practice")); paint.notice(A.practiceNotice("overview", "practice"));
  assert.ok(els.mode.v.includes("Real orders: the agent places them itself") && els.mode.v.includes('data-badge="auto"'), els.mode.v);
  assert.strictEqual(els.mode.v, ModeBanner.html({badge: "auto", text: "Real orders: the agent places them itself"}), "exactly the badge Live shows");
  assert.strictEqual(els.context.v, '<span class="chip context-badge" data-context="practice">PRACTICE · practice money only</span>');
  assert.ok(!els.mode.v.includes("PRACTICE") && !els.context.v.includes("mode-banner"), "two separate badges");
  assert.deepStrictEqual([els.stop.disabled, els.stop.textContent], [false, "Stop"], "Stop is as reachable as in Live");
  assert.ok(!/Paper trading only|Recommendations only|no orders/i.test(els.mode.v + els.context.v + els.notice.v));
  // the practice state alone would have read as "no orders": that is exactly what the header must never show for it
  assert.strictEqual(A.interpret({ok: true, value: demo}, {ok: true, value: {on: false}}).mode.badge, "recommend");
  // a stop forgets the practice read too
  let also = 0; const c2 = A.makeHeaderCore({shared, getJson: () => Promise.resolve({on: false}), post: () => Promise.resolve({ok: true}), confirm: () => Promise.resolve(true), toast: () => {}, clock: () => 1000, changed: () => {}, forgetAlso: () => { also++; }});
  assert.strictEqual(await c2.stop(), "stopped"); assert.strictEqual(also, 1);
});
check("account: nothing about the choice is written to the browser: no storage, no cookie, in the shell, the address script or the practice service", () => {
  const fs = require("fs");
  for (const rel of ["app.js", "state/address.js", "services/practice-service.js"]) assert.ok(!/localStorage|sessionStorage|document\.cookie|indexedDB|\bcaches\b|window\.name/.test(fs.readFileSync(path.join(A_DIR, rel), "utf8")), rel);
  // run it: a press, an address read and a practice read with storage that fails the check if it is touched
  const trap = new Proxy({}, {get() { throw new Error("storage was touched"); }, set() { throw new Error("storage was written"); }});
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage"), before2 = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "localStorage", {configurable: true, get() { return trap; }}); Object.defineProperty(globalThis, "sessionStorage", {configurable: true, get() { return trap; }});
  try {
    const r = switchRig("#deals?view=all"); r.buttons[1].on.click(); r.sw.paint("deals", "practice"); r.buttons[0].on.click();
    assert.deepStrictEqual(r.went, ["#deals?account=practice&view=all", "#deals?view=all"]);
    A.applyAddress("#deals?account=practice"); assert.strictEqual(A.account(), "practice"); A.applyAddress("#deals"); assert.strictEqual(A.account(), "live");
  } finally {
    A.applyAddress("#overview"); Address_.keep(null);
    if (before) Object.defineProperty(globalThis, "localStorage", before); else delete globalThis.localStorage;
    if (before2) Object.defineProperty(globalThis, "sessionStorage", before2); else delete globalThis.sessionStorage;
  }
});
check("shell: the practice service loads after the client and the settings service, before the state scripts and the shell, once", () => {
  const html = require("fs").readFileSync(path.join(A_DIR, "index.html"), "utf8"), at = (n) => { const i = html.indexOf('/next/static/' + n + '"'); assert.ok(i > 0, n); return i; };
  const order = ["components/format.js", "services/service-util.js", "services/api-client.js", "services/settings-service.js", "services/practice-service.js", "state/loader.js", "state/address.js", "app.js", "pages/gallery.js"];
  const pos = order.map(at); assert.deepStrictEqual(pos, pos.slice().sort((a, b) => a - b)); assert.strictEqual(html.split("/practice-service.js\"").length - 1, 1);
});
check("source scan: the practice service is written in the hard form, with one registration block, three reads and the nine sends, each written once", () => {
  const files = nextFiles(), svc = files[PRACTICE_SERVICE];
  assert.ok(typeof svc === "string" && HARD_SERVICE.test(PRACTICE_SERVICE));
  const [outside, inside, bad] = screenerBlock(PRACTICE_SERVICE, svc);
  assert.deepStrictEqual(bad, []); assert.ok(inside.includes("function link(name, nodePath)") && inside.includes("function publish(name, api)"));
  assert.ok(!/\bwindow\b|\bdocument\b|\bIDEV\b|\bglobalThis\b|\bself\b|\brequire\b|\bmodule\b/.test(outside), "outside the block it never names the window");
  assert.deepStrictEqual(svc.match(/\bApi\s*\.\s*\w+/g), ["Api.practiceGet", "Api.practiceGet", "Api.practiceGet"].concat(Array(9).fill("Api.practicePost"))); assert.strictEqual(svc.split('Api.practiceGet("/api/state")').length - 1, 1);
  assert.deepStrictEqual(Array.from(svc.matchAll(/practiceGet\("([^"]*)"([^;]*);/g)).map((m) => [m[1], m[2]]), [["/api/state", ")"], ["/api/size?ticker=", " + U.enc(s))"], ["/api/lookup?ticker=", " + U.enc(s))"]]);
  assert.strictEqual(svc.split("var s = symbolOf(ticker); return s === null ? U.refuse() : Api.practiceGet(").length - 1, 2);
  const sends = Array.from(svc.matchAll(/^      (\w+): function \(body\) \{ return Api\.practicePost\("([^"]+)", body\); \},?$/gm)).map((m) => [m[1], m[2]]);
  assert.deepStrictEqual(sends, ["order", "cancel", "close", "stop", "sellPreview", "sell", "copyGroww", "resetToGroww", "reset"].map((k, i) => [k, PRACTICE_PATHS[i]]), "each send hands the client the body it was given, to one literal address");
  assert.ok(!/\bpost\b/i.test(svc.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n")) && !svc.includes("settingsPost") && !/\bApi\s*\.\s*(?:get|post|replayGet|replayPost|create)\b/.test(svc), "it calls the two practice methods and no other");
  for (const bad of ["var a = arguments;", "var k = Object.keys(Api);", "var f = [Api].filter(function (x) { return x; });", "function f(...a) {}"]) assert.notDeepStrictEqual(postProblems(Object.assign({}, files, {[PRACTICE_SERVICE]: svc + "\n" + bad + "\n"})), [], bad);
  for (const bad of ['Api.practiceGet("/api/" + what);', "var read = Api.practiceGet;", 'Api.get("/api/state");var p = "/api/order";', 'Api.practicePost("/api/dismiss", {});']) assert.notDeepStrictEqual(postProblems(Object.assign({}, files, {[PRACTICE_SERVICE]: svc + "\n" + bad + "\n"})), [], bad);
});

const HARD_CASES = JSON.parse(require("fs").readFileSync(path.join(__dirname, "hard_scan_cases.json"), "utf8"));
const HARD_REQUIRED = ["S1", "S2", "S3", "S5", "S7", "P1", "P2", "P6", "M1b", "N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8"];
check("shell: the review's bypasses fail on the health service, the settings service and a page of each kind (the same cases as the Python scan)", () => {
  const base = nextFiles();
  assert.deepStrictEqual(postProblems(base), []);
  assert.deepStrictEqual(postProblems(Object.assign({}, base, {"pages/health.js": HEALTH_STUB, "pages/screener-x.js": HEALTH_STUB, "pages/settings-x.js": HEALTH_STUB})), [], "the clean stubs are clean");
  assert.ok(HARD_REQUIRED.every((k) => HARD_CASES.some((c) => c[0].split(" ")[0] === k)));
  const missed = [];
  for (const [name, kind, code] of HARD_CASES) {
    const [blk, out] = kind === "page-block+outside" ? code : ["", code];
    const variants = {};
    for (const [where, svc, mark] of [["the health service", HEALTH_SERVICE, "  function create(Api) {\n"], ["the settings service", SETTINGS_SERVICE, "  function create(Base) {\n"]]) {
      assert.ok(base[svc].includes(mark));
      variants[where] = Object.assign({}, base, {[svc]: base[svc].replace(mark, () => mark + (blk ? blk + "\n" : "") + out + "\n")});
    }
    for (const [where, rel] of [["a health page file", "pages/health.js"], ["a Settings page file", "pages/settings-x.js"], ["a Screener page file", "pages/screener-x.js"]]) {
      const stub = HEALTH_STUB.replace("  //#endregion registration", () => (blk ? blk + "\n" : "") + "  //#endregion registration").replace('  publish("HealthStub"', () => out + '\n  publish("HealthStub"');
      variants[where] = Object.assign({}, base, {"pages/health.js": HEALTH_STUB}, {[rel]: stub});
    }
    for (const [where, files] of Object.entries(variants)) if (postProblems(files).length === 0) missed.push(name + " on " + where);
  }
  assert.deepStrictEqual(missed, [], "not every bypass fails");
});
check("shell: the hard rules name what they ban and leave ordinary code alone", () => {
  const base = nextFiles(), stub = Object.assign({}, base, {"pages/health.js": HEALTH_STUB});
  const page = (line) => Object.assign({}, stub, {"pages/health.js": HEALTH_STUB.replace('  publish("HealthStub"', () => line + '\n  publish("HealthStub"')});
  for (const bad of ["var t = `x`;", "// a comment with a backtick ` in it", 'var n = "\\u0061";', 'var n = "\\x61";', "var a = arguments;", "var v = Object.values(x);", "var v = Object.entries(x);", "var v = Object.getOwnPropertyNames(x);", "var g = [...x];"]) assert.notDeepStrictEqual(postProblems(page(bad)), [], bad);
  for (const bad of ["var v = Object.keys(x);", "var f = Array.from(x);", "var f = x.find(function () {});", "var f = x.filter(function () {});", "var g = [...x];", "function f(...a) {}"]) assert.notDeepStrictEqual(postProblems(Object.assign({}, stub, {[HEALTH_SERVICE]: base[HEALTH_SERVICE] + "\n" + bad + "\n"})), [], bad + " (service)");
  for (const ok of ["var v = Object.keys(x);", "var f = Array.from(x);", "var s = 'a unicode word: u0061';", "var r = x.filter(function (y) { return y; });", "// a comment about Object keys"]) assert.deepStrictEqual(postProblems(page(ok)), [], ok);
  assert.notDeepStrictEqual(postProblems(Object.assign({}, stub, {"pages/health.js": HEALTH_STUB.replace("  //#endregion registration", "    var z = window.IDEV;\n  //#endregion registration")})), []);
});

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
