// Rigs for the Overview, Deals and orders and AI research pages over the small document model (tests/next_screener_dom.js), shared by those pages' harnesses for the
// Practice context (stage 9b, part 1, task 7). Each rig draws the real page from a next/ folder with fake services that answer from the fixtures and record every call. Nothing
// here can send: the services are fakes, and the practice ones (when a check hands them in) go through the real client over a fake `fetch`. Invented names only; a fixed clock.
//   node tests/next_context_rigs.js --baseline <a next/ folder>   prints the fingerprints of the Live markup of that folder's pages (how tests/next_context_live_baseline.json
//   was made, from the folder as it was before the Practice context was added to these pages)
"use strict";
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const {createDom} = require("./next_screener_dom.js");

const FX = path.join(__dirname, "fixtures", "next");
const fx = (name) => JSON.parse(fs.readFileSync(path.join(FX, name + ".json"), "utf8"));
const clone = (v) => JSON.parse(JSON.stringify(v));
const NOW = Date.parse("2026-12-15T05:00:00Z");   // 10:30 IST on the fixtures' day
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 12; i++) await tick(); };
const answerOf = (v) => (v && v.__error ? Promise.reject({status: v.__error.status, message: v.__error.message}) : Promise.resolve(clone(v)));

function base(nextDir) {
  const dom = createDom(), root = dom.doc.createElement("div"); dom.doc.body.appendChild(root);
  const calls = [], timers = [];
  const give = (name, get) => (...a) => { calls.push(name); return answerOf(typeof get === "function" ? get(...a) : get); };
  const common = {Loader: require(path.join(nextDir, "state", "loader.js")), doc: dom.doc, win: dom.win, history: dom.history, now: () => NOW,
    setInterval: (f, ms) => { timers.push({f, ms, on: true}); return timers.length; }, clearInterval: (id) => { if (timers[id - 1]) timers[id - 1].on = false; },
    setTimeout: (f, ms) => { timers.push({f, ms, on: true, once: true}); return timers.length; }, clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].on = false; }};
  return {dom, root, calls, timers, give, common};
}

// The Overview page. fixtureName: overview-live | overview-saved | overview-unlinked. `extra` is merged into the page's deps (the account, the practice read).
function overviewRig(nextDir, fixtureName, extra) {
  const b = base(nextDir), d = fx(fixtureName);
  const Market = {state: b.give("state", () => d.state), regime: b.give("regime", () => d.regime), freshness: b.give("freshness", () => d.freshness), integration: b.give("integration", () => d.integration),
    health: b.give("health", () => d.health), approvals: b.give("approvals", () => d.approvals)};
  const Portfolio = {holdings: b.give("holdings", () => d.holdings), equityHistory: b.give("equity", () => d.equity)};
  const seen = {at: "2026-12-13T00:00:00+00:00", deals: []}, marks = [];
  const deps = Object.assign({}, b.common, {Market, Portfolio, Model: require(path.join(nextDir, "pages", "overview-model.js")),
    LastVisit: {read: () => seen, exists: () => true, mark: (m) => { marks.push(m); }}, ChartPanel: {mount: () => ({update() {}, destroy() {}})}}, extra || {});
  return Object.assign(b, {fixture: d, deps, marks, page: require(path.join(nextDir, "pages", "overview.js")).create(deps)});
}

// The Deals and orders page with its four sections. apName: a key of deals-approvals.json for the approvals answer (dry | live | off | demo).
function dealsRig(nextDir, apName, extra) {
  const b = base(nextDir), A = fx("deals-approvals"), FEEDS = fx("deals-feeds");
  const Approvals = {state: b.give("approvals", () => A[apName]), review: (id) => { b.calls.push("review " + id); return Promise.reject({status: 0, message: "not in this rig"}); },
    approve: (id) => { b.calls.push("approve " + id); return Promise.reject({status: 0, message: "not in this rig"}); }, reject: (id) => { b.calls.push("reject " + id); return Promise.reject({status: 0, message: "not in this rig"}); }};
  const Market = {state: b.give("state", () => A.state_live)};
  const Sections = require(path.join(nextDir, "pages", "deals-sections.js")).create({Service: {insider: b.give("insider", () => FEEDS.insider), funds: b.give("funds", () => FEEDS.funds), tradeWorst: b.give("worst", () => FEEDS.worst)},
    Market: {state: b.give("feeds-state", () => FEEDS.state)}, Loader: b.common.Loader, Model: require(path.join(nextDir, "pages", "deals-model.js")), Toast: {show() {}},
    FilterBar: require(path.join(nextDir, "components", "filter-bar.js"))});
  const shell = {view: {known: true, halted: false}, offers: []};
  b.dom.win.location.hash = "#deals";
  const deps = Object.assign({}, b.common, {Approvals, Market, ApprovalsModel: require(path.join(nextDir, "pages", "approvals-model.js")), Sections,
    Dialog: {open: () => { b.calls.push("dialog"); return Promise.resolve(false); }, cancelOpen() {}}, Toast: {show() {}},
    Shell: {view: () => shell.view, subscribe: () => () => {}, setOffers: (n) => { shell.offers.push(n); }}}, extra || {});
  return Object.assign(b, {deps, shell, page: require(path.join(nextDir, "pages", "deals.js")).create(deps)});
}

// The AI research page. kind: "full" (recommendations, a track record, runs) or "empty". With nothing in `extra` the page is handed no way to send, no tools and no
// hand-off links, so its markup is what the baseline holds; extra.researchMore adds methods to the fake research service (the part 2 harness hands in the real ones).
function researchRig(nextDir, kind, extra) {
  const b = base(nextDir), R = fx("research"), STOCK = fx("research-stock");
  const lookups = {"SAMPLE-A": "lookup", "SAMPLE-B": "lookup_unpriced", "SAMPLE-C": "lookup_band"};
  const Market = {state: b.give("state", () => (kind === "empty" ? R.state_empty : R.state)), approvals: b.give("approvals", () => R.approvals)};
  const Research = {validSymbol: require(path.join(nextDir, "services", "research-service.js")).create({get: () => Promise.resolve({})}).validSymbol,
    scorecard: b.give("scorecard", () => (kind === "empty" ? R.scorecard_empty : R.scorecard)), search: b.give("search", () => STOCK.search),
    lookup: (t) => { b.calls.push("lookup " + t); return answerOf(STOCK[lookups[String(t).toUpperCase()] || "lookup"]); },
    stock: b.give("stock", () => STOCK.stock), candles: b.give("candles", () => STOCK.candles["6M"]), news: b.give("news", () => STOCK.news), announcements: b.give("announcements", () => STOCK.announcements)};
  const Deals = {insiderFor: b.give("insider", () => STOCK.insider_for), fundsFor: b.give("funds", () => STOCK.funds_for)};
  if (extra && extra.researchMore) Object.assign(Research, extra.researchMore);   // (stage 9b, part 2) the two sends and the two tool reads, when a check hands them in
  b.dom.win.location.hash = "#research";
  const deps = Object.assign({}, b.common, {Market, Research, Deals, Model: require(path.join(nextDir, "pages", "research-model.js")), Address: require(path.join(nextDir, "state", "address.js")),
    Drawer: {open: () => { b.calls.push("drawer"); return {close() {}}; }}, Chart: {mount: () => ({update() {}, destroy() {}})},
    LastVisit: {read: () => ({at: "2026-12-13T00:00:00+00:00", deals: []}), exists: () => true, mark() {}}}, extra || {});
  const r = Object.assign(b, {STOCK, deps, page: require(path.join(nextDir, "pages", "research.js")).create(deps)});
  // type a name or a code into the look-up box and press Look up
  r.lookUp = async (text) => {
    const box = r.root.querySelector('[data-role="lookup-input"]'); box.type(text);
    r.root.querySelector('button[data-action="lookup"]').click(); await settle();
  };
  return r;
}

// Every case whose Live markup is fingerprinted: [name, make(nextDir, extra) -> rig, after(rig)?]
const CASES = [
  ["overview-live", (d, e) => overviewRig(d, "overview-live", e)], ["overview-saved", (d, e) => overviewRig(d, "overview-saved", e)], ["overview-unlinked", (d, e) => overviewRig(d, "overview-unlinked", e)],
  ["deals-dry", (d, e) => dealsRig(d, "dry", e)], ["deals-live", (d, e) => dealsRig(d, "live", e)], ["deals-off", (d, e) => dealsRig(d, "off", e)],
  ["research-full", (d, e) => researchRig(d, "full", e)], ["research-empty", (d, e) => researchRig(d, "empty", e)],
  ["research-lookup", (d, e) => researchRig(d, "full", e), (r) => r.lookUp("SAMPLE-A")]];

// the whole page's markup, then each slot's own (a slot's markup is checked by itself too, so a difference names where it is)
function markupOf(r) { return r.root.innerHTML + "\n" + r.root.querySelectorAll("[data-slot]").map((s) => s.getAttribute("data-slot") + "\n" + s.innerHTML).join("\n"); }
const mark = (html) => ({bytes: Buffer.byteLength(html, "utf8"), sha256: crypto.createHash("sha256").update(html, "utf8").digest("hex")});
async function liveMarkup(nextDir, extra, only) {
  const out = {};
  for (const [name, make, after] of CASES) {
    if (only && name.indexOf(only + "-") !== 0) continue;
    const r = make(nextDir, typeof extra === "function" ? extra(name) : extra);
    await r.page.render(r.root); await settle();
    if (after) await after(r);
    out[name] = mark(markupOf(r));
    r.page.leave();
  }
  return out;
}

// The practice side as the browser wires it: the real practice service over the real shell client and a fake `fetch` that records every request, and the shell's own
// second shared read. o: {state: a practice state (default the fixture's "full"), gets: {url: answer}}. kit.env.account is the account the shell shows; kit.st.status
// is the HTTP status of the practice state. Every request made is in kit.calls as {method, url}: a check reads it to see that nothing went to a Live address.
function practiceKit(nextDir, o) {
  o = o || {};
  const ApiClient = require(path.join(nextDir, "services", "api-client.js")), PracticeService = require(path.join(nextDir, "services", "practice-service.js")), App = require(path.join(nextDir, "app.js"));
  const calls = [], gets = Object.assign({}, o.gets), st = {state: clone(o.state || fx("practice-state").full), status: 200}, env = {account: "practice", t: NOW};
  const reply = (status, body) => ({ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body)});
  const fetch = (url, init) => {
    calls.push({method: init.method, url});
    if (init.method === "GET" && url === "/demo/api/state") return Promise.resolve(reply(st.status, st.status === 200 ? st.state : {error: "the practice account could not be read"}));
    if (init.method === "GET" && Object.prototype.hasOwnProperty.call(gets, url)) return Promise.resolve(reply(200, gets[url]));
    return Promise.resolve(reply(404, {error: "not found"}));
  };
  const Service = PracticeService.create(ApiClient.create({fetch}));
  const ps = App.makePracticeState({load: () => Service.state(), now: () => env.t, account: () => env.account});
  return {calls, gets, st, env, Service, account: () => env.account, practiceState: () => ps.data({maxAgeMs: 60000}), practiceLookup: (t) => Service.lookup(t)};
}

module.exports = {practiceKit, overviewRig, dealsRig, researchRig, liveMarkup, markupOf, mark, settle, fx, clone, NOW, CASES};
if (require.main === module) {
  if (process.argv[2] !== "--baseline" || !process.argv[3]) { console.error("usage: node tests/next_context_rigs.js --baseline <a next/ folder>"); process.exit(2); }
  liveMarkup(path.resolve(process.argv[3])).then((out) => { console.log(JSON.stringify(out, null, 1)); });
}
