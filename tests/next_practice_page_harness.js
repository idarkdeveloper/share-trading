// Drives the practice account's sections (stage 9b, part 1, task 6: trading_agent/ui/next/pages/practice.js) under Node: the real page, the real model, the real practice service and the
// real shell client, over a small document model (tests/next_screener_dom.js) and a fake `fetch` that records every request. Fixtures are the engine's own answers
// (tests/fixtures/next/practice-state.json and practice-answers.json). It also draws the Portfolio page in Live and in Practice. Invented names only; no network, no real clock.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_practice.py.
//   node tests/next_practice_page_harness.js --baseline <a next/ folder>   prints the Live Portfolio markup's fingerprints for that folder (how tests/next_portfolio_live_baseline.json was made)
const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const {createDom} = require("./next_screener_dom.js");
const Format = require(path.join(dir, "components", "format.js"));
Format.requireClock(true);
const ApiClient = require(path.join(dir, "services", "api-client.js"));
const PracticeService = require(path.join(dir, "services", "practice-service.js"));
const M = require(path.join(dir, "pages", "practice-model.js"));
const Page = require(path.join(dir, "pages", "practice.js"));
const Dialog = require(path.join(dir, "components", "confirmation-dialog.js"));
const App = require(path.join(dir, "app.js"));

const failures = []; let n = 0;
const pending = [];
function check(name, fn) { n++; pending.push({name, fn}); }
const LIMIT_MS = 5000;
let finished = false;
process.on("unhandledRejection", (e) => { failures.push("a promise was rejected: " + (e && e.message || JSON.stringify(e))); });
process.on("exit", () => { if (!finished && !BASELINE_MODE) { failures.push("harness stopped before every check finished (a check never settled)"); console.log(JSON.stringify({n, failures})); process.exitCode = 1; } });
function withLimit(p) {
  let timer;
  const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("did not finish within " + LIMIT_MS + " ms")), LIMIT_MS); });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}
const BASELINE_MODE = process.argv[2] === "--baseline";

const FX = path.join(__dirname, "fixtures", "next");
const fx = (name) => JSON.parse(fs.readFileSync(path.join(FX, name + ".json"), "utf8"));
const STATES = fx("practice-state"), ANSWERS = fx("practice-answers");
const clone = (v) => JSON.parse(JSON.stringify(v));
const NOW = Date.parse("2026-12-15T05:40:00Z");   // 11:10 IST on the fixtures' day: the page's own clock
const HOSTILE = '<img src=x onerror=alert(1)> "quoted" & <b>bold</b>';
const SENTENCE = "Practice account only; Groww is never touched.";
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
function deferred() { let res, rej; const p = new Promise((a, b) => { res = a; rej = b; }); return {p, res, rej}; }
const reply = (status, body) => ({ok: status >= 200 && status < 300, status, text: async () => (typeof body === "string" ? body : JSON.stringify(body))});
// a fixture answer as the engine sent it over HTTP: what was carried out is 200 and its JSON; a refusal is its status, {"error": its words} and the flags it sent beside them
function wire(key) {
  assert.ok(key in ANSWERS, "no fixture " + key);
  const a = ANSWERS[key];
  if (!a.__error) return reply(200, a);
  const body = Object.assign({}, a.__error, {error: a.__error.message}); delete body.status; delete body.message;
  return reply(a.__error.status, body);
}
const ALL_CALLS = [];   // every request any check made, for the last check: no Live address, ever
const SENDING = ["order", "sell-open", "stop-save", "preview", "sell", "close", "cancel", "copy", "reset", "reset-groww"];

// One page over one service. o: {state: "full" | "empty" | "halted" | an object, timeoutMs}
function mk(o) {
  o = o || {};
  const calls = [], posts = [], gets = {};
  const st = {state: typeof o.state === "object" ? clone(o.state) : clone(STATES[o.state || "full"]), status: 200, gate: null};
  const fetch = (url, init) => {
    const rec = {method: init.method, url, body: init.body === undefined ? undefined : JSON.parse(init.body)};
    calls.push(rec); ALL_CALLS.push(rec);
    if (calls.length > 400) {   // a page that sends or asks by itself, over and over: said by name at once, instead of a harness that never ends
      failures.push("runaway requests: one page made more than 400 (the last: " + rec.method + " " + url + ")"); finished = true; console.log(JSON.stringify({n, failures})); process.exit(1);
    }
    if (init.method === "GET") {
      if (url === "/demo/api/state") { const now = reply(st.status, st.status === 200 ? st.state : {error: "the practice account could not be read"}); return st.gate ? st.gate.p.then(() => now) : Promise.resolve(now); }
      return Promise.resolve(gets[url] ? gets[url](rec) : reply(404, {error: "not found"}));
    }
    const next = posts.shift();
    return Promise.resolve(next ? next(rec) : reply(500, {error: "the test queued no answer"}));
  };
  const Api = ApiClient.create(Object.assign({fetch}, o.timeoutMs ? {timeoutMs: o.timeoutMs} : {})), Service = PracticeService.create(Api);
  const env = {account: "practice", t: NOW};
  const ps = App.makePracticeState({load: () => Service.state(), now: () => env.t, account: () => env.account});
  const shell = {view: {halted: false, known: true}, subs: []};
  const dlg = {asked: [], answers: [], gate: null, cancelled: 0};
  const deps = {Practice: Service, Model: M, now: () => NOW, readPractice: (opts) => ps.read(opts), shellView: () => shell.view,
    onShellView: (f) => { shell.subs.push(f); return () => { shell.subs = shell.subs.filter((x) => x !== f); }; },
    ask: (conf) => { dlg.asked.push(conf); if (dlg.gate) return dlg.gate.p; return Promise.resolve(dlg.answers.length ? dlg.answers.shift() : true); },
    cancelAsk: () => { dlg.cancelled++; }};
  const dom = createDom();
  function view(page) {
    const root = dom.doc.createElement("div"); dom.doc.body.appendChild(root);
    const v = {root, page, doc: dom.doc};
    v.sec = (name) => root.querySelector('[data-slot="' + name + '"]');
    v.fk = (key) => root.querySelectorAll("[data-fk]").find((e) => e.getAttribute("data-fk") === key) || null;
    v.field = (name) => root.querySelectorAll("[data-pr-field]").find((e) => e.getAttribute("data-pr-field") === name) || null;
    v.click = (key) => { const b = v.fk(key); assert.ok(b, "no control " + key); assert.ok(!b.disabled, key + " is off"); b.click(); };
    v.force = (key) => { const b = v.fk(key); assert.ok(b, "no control " + key); b.fire("click"); };   // a press that ignores the disabled mark, as a script could make
    v.type = (name, value) => { const e = v.field(name); assert.ok(e, "no box " + name); e.type(value); };
    v.leave = (name, value) => { const e = v.field(name); assert.ok(e, "no box " + name); if (value !== undefined) e.value = value; e.fire("change"); };
    v.choose = (name, value) => { const e = v.field(name); assert.ok(e, "no list " + name); e.choose(value); };
    v.result = (name) => { const r = v.sec(name).querySelector(".pr-result"); return r ? r.textContent : null; };
    v.buttons = () => root.querySelectorAll("button[data-pr-act]");
    v.sending = () => v.buttons().filter((b) => SENDING.includes(b.getAttribute("data-pr-act")));
    v.problem = () => { const p = v.sec("pr-order").querySelector("[data-pr-problem]"); return p ? p.textContent : null; };
    v.text = () => root.textContent;
    return v;
  }
  const first = view(Page.create(deps));
  const r = Object.assign(first, {calls, posts, gets, st, env, shell, dlg, deps, Service, ps, dom, view, newPage: () => view(Page.create(deps))});
  r.sent = () => calls.filter((c) => c.method === "POST");
  r.reads = (url) => calls.filter((c) => c.method === "GET" && c.url === (url || "/demo/api/state")).length;
  r.answer = (...keys) => { keys.forEach((k) => posts.push(typeof k === "function" ? k : () => wire(k))); };
  r.shellPaint = (v) => { if (v) shell.view = v; shell.subs.slice().forEach((f) => f()); };
  r.open = async () => { await first.page.render(first.root); await settle(); return r; };
  return r;
}
// fills the order form: {symbol, side, mode, size, priceType, limitPrice, validity, stopType, stopValue}
function fill(r, d) {
  if (d.symbol !== undefined) r.type("symbol", d.symbol);
  if (d.side) r.click("side:" + d.side);
  if (d.mode) r.click("mode:" + d.mode);
  if (d.size !== undefined) r.type("size", d.size);
  if (d.priceType) r.click("ptype:" + d.priceType);
  if (d.limitPrice !== undefined) r.type("limitPrice", d.limitPrice);
  if (d.validity) r.choose("validity", d.validity);
  if (d.stopType !== undefined) r.choose("stopType", d.stopType);
  if (d.stopValue !== undefined) r.type("stopValue", d.stopValue);
}
const noTypedWord = (conf) => { const m = Dialog.model(conf); assert.strictEqual(m.typed, null, "no typed word"); assert.strictEqual(m.canConfirm(""), true); assert.ok(conf.body.endsWith(SENTENCE), conf.body); assert.strictEqual(conf.typed, undefined); };

// ==== the Portfolio page over the same document model (Live and Practice) ===================================================================================================
const PF_FIXTURES = ["portfolio-live", "portfolio-saved", "portfolio-cooldown", "portfolio-error", "portfolio-doubted-stop"];
function pfRig(nextDir, fixtureName, extra) {
  const PortfolioPage = require(path.join(nextDir, "pages", "portfolio.js")), PortfolioModel = require(path.join(nextDir, "pages", "portfolio-model.js")), Loader = require(path.join(nextDir, "state", "loader.js"));
  const fxd = fx(fixtureName), fxa = fx("portfolio-analysis"), fxr = fx("portfolio-reports"), calls = [];
  const give = (name, v) => () => { calls.push(name); return v && v.__error ? Promise.reject({status: v.__error.status, message: v.__error.message}) : Promise.resolve(clone(v)); };
  const Portfolio = {holdings: give("holdings", fxd.holdings), equityHistory: give("equity", fxd.equity), analysis: give("analysis", fxa.analysis), news: give("news", fxa.news), reports: give("reports", fxr.reports),
    importReport: () => { calls.push("importReport"); return Promise.resolve({}); }, refreshFromGroww: () => { calls.push("groww"); return Promise.resolve(clone(fxd.holdings)); },
    candles: (sym) => { calls.push("candles " + sym); return fxd.candles && fxd.candles[sym] ? Promise.resolve(clone(fxd.candles[sym])) : Promise.reject({status: 500, message: "x"}); }};
  const Market = {state: give("state", fxd.state), freshness: give("freshness", fxd.freshness)};
  const dom = createDom(), root = dom.doc.createElement("div"); dom.doc.body.appendChild(root);
  const deps = Object.assign({Market, Portfolio, Loader, Model: PortfolioModel, win: dom.win, now: () => NOW,
    ChartPanel: {mount: () => ({update: () => {}, destroy: () => {}})}, Toast: {show: () => {}}}, extra || {});
  return {deps, calls, root, dom, page: PortfolioPage.create(deps)};
}
async function liveMarkup(nextDir, extra) {
  const out = {};
  for (const name of PF_FIXTURES) {
    const r = pfRig(nextDir, name, extra);
    await r.page.render(r.root); await settle();
    const html = r.root.innerHTML + "\n" + r.root.querySelectorAll("[data-slot]").map((s) => s.getAttribute("data-slot") + "\n" + s.innerHTML).join("\n");
    out[name] = {bytes: Buffer.byteLength(html, "utf8"), sha256: crypto.createHash("sha256").update(html, "utf8").digest("hex")};
    r.page.leave();
  }
  return out;
}
if (BASELINE_MODE) {
  liveMarkup(path.resolve(process.argv[3])).then((out) => { console.log(JSON.stringify(out, null, 1)); });
  return;
}
const BASELINE = JSON.parse(fs.readFileSync(path.join(__dirname, "next_portfolio_live_baseline.json"), "utf8"));

// ==== what is drawn, and what drawing asks ===================================================================================================================================
check("drawing the sections asks for the practice account's state once, and for nothing else; nothing is sent and no confirmation opens", async () => {
  const r = await mk().open();
  assert.deepStrictEqual(r.calls, [{method: "GET", url: "/demo/api/state", body: undefined}]);
  assert.deepStrictEqual(r.dlg.asked, []);
  assert.deepStrictEqual(r.root.querySelectorAll("[data-slot]").map((s) => s.getAttribute("data-slot")), ["pr-stats", "pr-positions", "pr-order", "pr-waiting", "pr-sales", "pr-account"]);
  assert.deepStrictEqual(r.root.querySelectorAll("section").map((s) => s.querySelector("h2").textContent),
    ["Practice account", "Practice positions", "Place a paper order", "Waiting orders", "Sold by stop-loss", "Practice account actions"]);
  await settle(); await new Promise((res) => setTimeout(res, 30)); assert.strictEqual(r.calls.length, 1, "and nothing follows by itself");
});
check("stats: the figures the engine supplies are shown (account total, cash, since start, the three totals of the open positions, the tax line)", async () => {
  const r = await mk().open(), s = r.sec("pr-stats");
  const tiles = s.querySelectorAll(".metric").map((t) => [t.querySelector(".metric-label").textContent, t.querySelector(".metric-value").textContent]);
  assert.deepStrictEqual(tiles, [["Account total", "₹1,02,204.77"], ["Cash", "₹94,505.77"], ["Since start", "▲ +₹884.77 (▲ +0.87%)"],
    ["Invested", "₹6,784"], ["Value now", "₹7,699"], ["Open profit or loss", "▲ +₹915 (▲ +13.49%)"]]);
  const ot = STATES.full.open_totals;   // each one field of the engine's open_totals, through Format
  assert.deepStrictEqual(tiles.slice(3).map((t) => t[1]), [Format.inr(ot.invested), Format.inr(ot.value), Format.signed(ot.open_pnl, "inr").text + " (" + Format.signed(ot.open_pnl_pct, "percent").text + ")"]);
  const all = s.querySelectorAll(".metric");
  assert.deepStrictEqual(all.map((t) => t.getAttribute("data-tone")), ["none", "none", "profit", "none", "none", "profit"], "the open profit or loss has the tone of Since start");
  assert.deepStrictEqual(all.slice(3).map((t) => t.querySelector(".metric-sub").textContent), ["Practice money", "Practice money", "Practice money"]);
  assert.ok(!/Not available|sends no total|no price/.test(s.textContent), s.textContent);
  const v = M.portfolio({ok: true, data: clone(STATES.full)}, NOW);
  assert.ok(s.textContent.includes(v.tax.title + " (" + v.tax.year + "): " + v.tax.text)); assert.ok(s.textContent.includes(STATES.full.practice_tax.disclaimer));
  assert.ok(s.textContent.includes("As of 11:00 IST · " + SENTENCE));
  // an account whose figures are missing shows no made-up tile
  const st = clone(STATES.full); st.account = {cash: null, equity: null}; st.performance = {}; delete st.open_totals;
  const q = await mk({state: st}).open(); assert.strictEqual(q.sec("pr-stats").querySelectorAll(".metric").length, 0); assert.ok(q.sec("pr-stats").textContent.includes("The engine sent no account figures."));
});
check("stats: a total the engine does not have reads Not available with its reason; an older engine that sends no totals gets no tile for them; a loss is marked as one", async () => {
  const tilesOf = (r) => r.sec("pr-stats").querySelectorAll(".metric").map((t) => [t.querySelector(".metric-label").textContent, t.querySelector(".metric-value").textContent, t.querySelector(".metric-sub").textContent, t.getAttribute("data-tone")]);
  // one position has no price: the engine sends the invested total and None for the other two, with its count
  const st = clone(STATES.full); st.positions[1].current_price = null; st.positions[1].market_value = null; st.positions[1].unrealized_pl = null;
  st.open_totals = {positions: 5, priced: 4, unpriced: 1, invested: 6784, value: null, open_pnl: null, open_pnl_pct: null};
  const r = await mk({state: st}).open();
  assert.deepStrictEqual(tilesOf(r).slice(3), [["Invested", "₹6,784", "Practice money", "none"], ["Value now", "Not available", "1 of 5 positions has no price", "none"],
    ["Open profit or loss", "Not available", "1 of 5 positions has no price", "none"]]);
  assert.ok(!/7,699|915|13\.49|NaN|undefined|null/.test(r.sec("pr-stats").textContent), "no part-sum and no stale figure");
  // the key is absent (an older engine) or null (the engine made none): the three tiles are left out, nothing says Not available, and the rest stays
  for (const set of [(d) => { delete d.open_totals; }, (d) => { d.open_totals = null; }]) {
    const old = clone(STATES.full); set(old); const o = await mk({state: old}).open();
    assert.deepStrictEqual(tilesOf(o).map((t) => t[0]), ["Account total", "Cash", "Since start"]);
    assert.ok(!/Invested|Value now|Open profit|Not available|sends no total|6,784|7,699/.test(o.sec("pr-stats").textContent), o.sec("pr-stats").textContent);
  }
  // the totals without the account's own figures are still shown, and the page does not say it has none
  const only = clone(STATES.full); only.account = {cash: null, equity: null}; only.performance = {};
  const p = await mk({state: only}).open(); assert.deepStrictEqual(tilesOf(p).map((t) => t[0]), ["Invested", "Value now", "Open profit or loss"]); assert.ok(!p.sec("pr-stats").textContent.includes("The engine sent no account figures."));
  // a loss, as the engine built it (the stopped account), and an empty account
  const h = await mk({state: clone(STATES.halted)}).open(), ht = STATES.halted.open_totals;
  assert.deepStrictEqual(tilesOf(h)[5], ["Open profit or loss", Format.signed(ht.open_pnl, "inr").text + " (" + Format.signed(ht.open_pnl_pct, "percent").text + ")", "Practice money", "loss"]);
  const e = await mk({state: clone(STATES.empty)}).open();
  assert.deepStrictEqual(tilesOf(e).slice(3).map((t) => [t[0], t[1]]), [["Invested", "₹0"], ["Value now", "₹0"], ["Open profit or loss", "₹0"]]);
  // hostile text where a figure belongs is never drawn as markup or as a figure
  const bad = clone(STATES.full); bad.open_totals = {positions: 5, priced: 5, unpriced: "<img src=x onerror=alert(1)>", invested: "<b>1</b>", value: "<script>", open_pnl: {}, open_pnl_pct: "9"};
  const b = await mk({state: bad}).open(); assert.deepStrictEqual(tilesOf(b).slice(3).map((t) => [t[1], t[2]]), [["Not available", M.NO_FIGURE], ["Not available", M.NO_FIGURE], ["Not available", M.NO_FIGURE]]);
  assert.strictEqual(b.sec("pr-stats").querySelectorAll("img, script, b").length, 0);
});
check("positions: the engine's figures, the stop in words, the marks for a copied holding and one held over a year, and three actions on a row; no invested column", async () => {
  const r = await mk().open(), s = r.sec("pr-positions");
  assert.deepStrictEqual(s.querySelectorAll("th").map((t) => t.textContent), ["Stock", "Shares", "Buy price", "Current price", "Value now", "Profit or loss", "Stop-loss", "Actions"]);
  const rows = s.querySelectorAll("tbody tr");
  assert.deepStrictEqual(rows.map((t) => t.querySelector(".pr-sym").textContent), ["SAMPLE-D", "SAMPLE-A", "SAMPLE-B", "SAMPLE-F", "SAMPLE-E"]);
  const cells = (i) => rows[i].querySelectorAll("td").map((t) => t.textContent);
  assert.deepStrictEqual(cells(0).slice(1, 7), ["15", "₹150", "₹180", "₹2,700", "▲ +₹450", "10% below buy (₹135)"]);
  assert.strictEqual(cells(1)[6], "Trailing stop ₹282"); assert.strictEqual(cells(2)[6].indexOf("Fixed stop ₹"), 0); assert.strictEqual(cells(3)[6], "No stop: nothing will sell this automatically");
  assert.deepStrictEqual(rows[3].querySelectorAll(".pr-mark").map((m) => m.textContent), ["Copied from Groww", "Held over a year"]);
  assert.deepStrictEqual(rows[4].querySelectorAll(".pr-mark").map((m) => m.textContent), ["Copied from Groww"]); assert.deepStrictEqual(rows[1].querySelectorAll(".pr-mark").map((m) => m.textContent), ["Band " + STATES.full.bands["SAMPLE-A"]]); assert.deepStrictEqual(rows[2].querySelectorAll(".pr-mark").map((m) => m.textContent), Object.prototype.hasOwnProperty.call(STATES.full.bands, "SAMPLE-B") ? ["Band " + STATES.full.bands["SAMPLE-B"]] : []);
  assert.deepStrictEqual(rows[1].querySelectorAll("button").map((b) => b.textContent), ["What if I sell?", "Edit stop", "Close"]);
  assert.strictEqual(rows[1].querySelector(".pr-sym").getAttribute("href"), "#research?stock=SAMPLE-A");
  assert.deepStrictEqual(rows[0].querySelectorAll("td").map((t) => t.getAttribute("data-label")), ["Stock", "Shares", "Buy price", "Current price", "Value now", "Profit or loss", "Stop-loss", "Actions"], "each cell names its column, for the narrow layout");
  assert.ok(s.textContent.includes("5 positions · " + M.STOPS_NOTE));
  assert.ok(s.querySelector(".table-box").getAttribute("tabindex") === "0" && s.querySelector(".table-box").getAttribute("role") === "region", "the table scrolls inside its own box");
  assert.ok(!/Not available|Invested/.test(s.textContent));
  // the empty account: the model's words
  const e = await mk({state: "empty"}).open();
  assert.ok(e.sec("pr-positions").textContent.includes("No practice trades yet. Place a paper order below.")); assert.strictEqual(e.sec("pr-positions").querySelectorAll("table").length, 0);
  assert.ok(e.sec("pr-waiting").textContent.includes("No waiting orders.")); assert.ok(e.sec("pr-sales").textContent.includes("Nothing has been sold by a stop-loss.") && e.sec("pr-sales").textContent.includes(M.STOP_SALES_NOTE));
});
check("waiting orders have Cancel on the open ones only; Sold by stop-loss carries its footnote; the account actions are three, the two resets in the danger style", async () => {
  const r = await mk().open(), w = r.sec("pr-waiting"), rows = w.querySelectorAll("tbody tr");
  assert.deepStrictEqual(rows.map((t) => [t.querySelector('[data-label="Status"]').textContent.split(" ")[0], t.querySelectorAll("button").map((b) => b.textContent).join()]),
    [["Waiting", "Cancel"], ["Waiting", "Cancel"], ["Filled", ""], ["Cancelled", ""], ["Expired", ""]]);
  assert.ok(w.textContent.includes(M.WAITING_NOTE)); assert.ok(rows[0].textContent.includes("or lower") && rows[0].textContent.includes("Until cancelled"));
  const s = r.sec("pr-sales"); assert.strictEqual(s.querySelectorAll("tbody tr").length, 1); assert.ok(s.textContent.includes("1 sale") && s.textContent.includes(M.STOP_SALES_NOTE) && s.textContent.includes("SAMPLE-C"));
  assert.strictEqual(s.querySelectorAll("button").length, 0, "nothing to press there");
  const a = r.sec("pr-account").querySelectorAll("button");
  assert.deepStrictEqual(a.map((b) => [b.textContent, /\bpr-danger\b/.test(b.className)]), [["Copy Groww holdings into practice", false], ["Reset practice account", true], ["Reset to match Groww", true]]);
  assert.ok(/\bpr-danger\b/.test(r.fk("pos:SAMPLE-A:close").className));
});
check("the order form: every box has a label, Buy or Sell and Amount or Shares are real buttons that say which is pressed, the submit is the page's one primary button, and the kept sentences stand under it", async () => {
  const r = await mk().open(), s = r.sec("pr-order");
  for (const input of s.querySelectorAll("input").concat(s.querySelectorAll("select"))) {
    const id = input.getAttribute("id"); assert.ok(id, "a box without an id");
    assert.strictEqual(s.querySelectorAll("label").filter((l) => l.getAttribute("for") === id).length, 1, "one label for " + id);
  }
  const pressed = (act) => s.querySelectorAll("button").filter((b) => b.getAttribute("data-pr-act") === act).map((b) => [b.textContent, b.getAttribute("aria-pressed"), b.getAttribute("type")]);
  assert.deepStrictEqual(pressed("side"), [["Buy", "true", "button"], ["Sell", "false", "button"]]);
  assert.deepStrictEqual(pressed("mode"), [["Amount", "true", "button"], ["Shares", "false", "button"]]);
  assert.deepStrictEqual(pressed("ptype"), [["Market", "true", "button"], ["Limit", "false", "button"]]);
  for (const g of s.querySelectorAll(".pr-seg")) { assert.strictEqual(g.getAttribute("role"), "group"); assert.ok(s.querySelector("#" + g.getAttribute("aria-labelledby")), "the pair is named"); }
  assert.deepStrictEqual(r.root.querySelectorAll(".pr-primary").map((b) => b.textContent), ["Place paper buy"], "one primary action on the whole page");
  assert.strictEqual(s.querySelectorAll("input").length, 2, "the ticker and ONE size box: amount or shares, never both");
  assert.ok(s.textContent.includes(M.FILL_NOTE) && s.textContent.includes(M.STOP_APPLIES) && s.textContent.includes(SENTENCE));
  r.click("side:sell"); assert.deepStrictEqual(pressed("side"), [["Buy", "false", "button"], ["Sell", "true", "button"]]); assert.strictEqual(r.root.querySelector(".pr-primary").textContent, "Place paper sell");
  assert.strictEqual(r.field("stopType"), null, "a stop is offered on a buy only"); assert.ok(!r.sec("pr-order").textContent.includes(M.STOP_APPLIES));
  r.click("ptype:limit"); assert.ok(r.field("limitPrice") && r.field("validity")); assert.ok(r.sec("pr-order").textContent.includes(M.LIMIT_SELL_NOTE) && !r.sec("pr-order").textContent.includes(M.FILL_NOTE));
  r.click("side:buy"); assert.ok(r.sec("pr-order").textContent.includes(M.LIMIT_BUY_NOTE));
  r.choose("stopType", "fixed"); assert.ok(r.field("stopValue")); assert.strictEqual(r.sec("pr-order").querySelectorAll("label").filter((l) => l.getAttribute("for") === "pr-f-stopv")[0].textContent, "Stop price");
  r.choose("stopType", "percent"); assert.strictEqual(r.sec("pr-order").querySelectorAll("label").filter((l) => l.getAttribute("for") === "pr-f-stopv")[0].textContent, "% below buy price");
  r.choose("stopType", "trailing"); assert.strictEqual(r.field("stopValue"), null);
  r.click("mode:shares"); assert.strictEqual(r.sec("pr-order").querySelectorAll("label").filter((l) => l.getAttribute("for") === "pr-f-size")[0].textContent, "Number of shares");
  assert.strictEqual(r.calls.length, 1, "none of this asked or sent anything");
  assert.strictEqual(r.focusLog === undefined && r.doc.activeElement.getAttribute("data-fk"), "mode:shares", "the button that was pressed keeps the focus through the redraw");
});
check("typing asks nothing and sends nothing; leaving the ticker box asks the practice side for the look-up, once; Suggest a size asks the practice side and fills the shares", async () => {
  const r = await mk().open();
  r.gets["/demo/api/lookup?ticker=SAMPLE-A"] = () => wire("lookup"); r.gets["/demo/api/size?ticker=SAMPLE-A"] = () => wire("size");
  for (const ch of "sample-a") r.field("symbol").typeKey(ch);
  r.type("size", "2500"); await settle();
  assert.strictEqual(r.calls.length, 1, "typing: nothing asked, nothing sent"); assert.strictEqual(r.field("symbol").value, "sample-a");
  r.leave("symbol"); await settle();
  assert.deepStrictEqual(r.calls.slice(1), [{method: "GET", url: "/demo/api/lookup?ticker=SAMPLE-A", body: undefined}]);
  assert.strictEqual(r.sec("pr-order").querySelector("[data-pr-lookup]").textContent, "SAMPLE-A · Sample Company A · latest price ₹300");
  r.leave("symbol"); await settle(); assert.strictEqual(r.calls.length, 2, "the same ticker is not asked for twice");
  assert.strictEqual(r.field("size").value, "2500", "what was typed is still there after the redraw");
  r.click("order:size"); await settle();
  assert.deepStrictEqual(r.calls.slice(2), [{method: "GET", url: "/demo/api/size?ticker=SAMPLE-A", body: undefined}]);
  assert.strictEqual(r.fk("mode:shares").getAttribute("aria-pressed"), "true"); assert.strictEqual(r.field("size").value, "34");
  assert.strictEqual(r.sec("pr-order").querySelector("[data-pr-size]").textContent, "Suggested for SAMPLE-A: 34 shares, about ₹10,200 · stop ₹282 · " + ANSWERS.size.basis);
  assert.deepStrictEqual(r.sent(), [], "a look-up and a size are reads: nothing was sent"); assert.deepStrictEqual(r.dlg.asked, []);
  // no ticker: the model's words, and nothing asked
  const e = await mk().open(); e.click("order:size"); await settle(); assert.strictEqual(e.problem(), "Enter a ticker"); assert.strictEqual(e.calls.length, 1);
  // a look-up the engine refuses says so in its words; one that fails otherwise says a plain sentence
  const f = await mk().open(); f.gets["/demo/api/lookup?ticker=NOPE"] = () => reply(400, {error: "no stock called NOPE"});
  f.leave("symbol", "NOPE"); await settle(); assert.strictEqual(f.sec("pr-order").querySelector("[data-pr-lookup]").textContent, "no stock called NOPE");
  f.gets["/demo/api/lookup?ticker=OTHER"] = () => Promise.reject(new Error("down")); f.leave("symbol", "OTHER"); await settle(); assert.strictEqual(f.sec("pr-order").querySelector("[data-pr-lookup]").textContent, "Could not look this up.");
  f.leave("symbol", "not a code"); await settle(); assert.strictEqual(f.calls.filter((c) => /lookup/.test(c.url)).length, 2, "a text that is not a stock code is not asked for at all");
});
check("an answer for a ticker that is no longer the one typed is dropped (look-up and size)", async () => {
  const r = await mk().open(), a = deferred(), z = deferred();
  r.gets["/demo/api/lookup?ticker=SAMPLE-A"] = () => a.p.then(() => wire("lookup")); r.gets["/demo/api/lookup?ticker=SAMPLE-G"] = () => wire("lookup_filter");
  r.leave("symbol", "SAMPLE-A"); await settle(); assert.strictEqual(r.sec("pr-order").querySelector("[data-pr-lookup]").textContent, "Looking up SAMPLE-A…");
  r.leave("symbol", "SAMPLE-G"); await settle();
  const shown = r.sec("pr-order").querySelector("[data-pr-lookup]").textContent;
  assert.ok(shown.startsWith("SAMPLE-G · Sample Company G · latest price ₹80") && shown.includes("The buy filters hold this stock back: " + ANSWERS.lookup_filter.filter_reasons[0]), shown);
  a.res(); await settle(); assert.strictEqual(r.sec("pr-order").querySelector("[data-pr-lookup]").textContent, shown, "the late answer for SAMPLE-A draws nothing");
  r.gets["/demo/api/size?ticker=SAMPLE-G"] = () => z.p.then(() => wire("size"));
  r.click("order:size"); await settle(); assert.ok(r.fk("order:size").disabled, "one size read at a time");
  r.type("symbol", "SAMPLE-B"); z.res(); await settle();
  assert.strictEqual(r.field("size").value, "", "a size for the stock typed before is not put in the box"); assert.strictEqual(r.sec("pr-order").querySelector("[data-pr-size]").textContent, "");
  assert.deepStrictEqual(r.sent(), []);
});

// ==== the form's problems ========================================================================================================================================================
check("the first problem of the order is said beside the form in the model's words, and nothing is asked, confirmed or sent", async () => {
  const cases = [[{}, "Enter a ticker"], [{symbol: "SAMPLE-A"}, "Enter an amount or a number of shares"], [{symbol: "SAMPLE-A", size: "abc"}, "Enter an amount or a number of shares"],
    [{symbol: "SAMPLE-A", mode: "shares", size: "2.5"}, "Enter a whole number of shares"], [{symbol: "SAMPLE-A", size: "5000", priceType: "limit"}, "Enter your limit price"],
    [{symbol: "SAMPLE-A", size: "5000", stopType: "fixed"}, "Enter the stop price"], [{symbol: "SAMPLE-A", size: "5000", stopType: "percent"}, "Enter how many percent below your buy price"],
    [{symbol: "a b", size: "5000"}, "Enter a ticker"], [{symbol: "SAMPLE-A", size: "-5"}, "Enter an amount or a number of shares"]];
  for (const [d, words] of cases) {
    const r = await mk().open(); fill(r, d); r.click("order:submit"); await settle();
    assert.strictEqual(r.problem(), words, JSON.stringify(d)); assert.strictEqual(r.sec("pr-order").querySelector("[data-pr-problem]").getAttribute("role"), "alert");
    assert.deepStrictEqual(r.sent(), []); assert.deepStrictEqual(r.dlg.asked, []); assert.strictEqual(r.calls.length, 1);
    r.type("size", "1"); assert.strictEqual(r.problem(), "", "typing clears the problem");
  }
  // a US, UK or Japan stock the look-up marks view only
  const v = await mk().open(); v.gets["/demo/api/lookup?ticker=SAMPLEUS.US"] = () => reply(200, {ticker: "SAMPLEUS.US", name: "Sample US Company", price: 10, view_only: true});
  v.leave("symbol", "SAMPLEUS.US"); await settle(); v.type("size", "100"); v.click("order:submit"); await settle();
  assert.strictEqual(v.problem(), M.VIEW_ONLY); assert.deepStrictEqual(v.sent(), []); assert.ok(v.sec("pr-order").textContent.split(M.VIEW_ONLY).length >= 3, "and the sentence stands under the form too");
});

// ==== each of the nine sends, end to end ===========================================================================================================================================
check("a market buy by amount: one confirmation without a typed word, then exactly one request to the practice address with the exact body, the result in words, and the account read again", async () => {
  const r = await mk().open(); r.answer("order_filled_amount");
  fill(r, {symbol: "sample-b", size: "500"}); r.click("order:submit"); await settle();
  assert.strictEqual(r.dlg.asked.length, 1); noTypedWord(r.dlg.asked[0]);
  assert.deepStrictEqual(r.dlg.asked[0], M.confirmOrder({symbol: "SAMPLE-B", side: "buy", notional: 500}, null));
  assert.strictEqual(r.dlg.asked[0].body, "Paper buy SAMPLE-B for ₹500 at the market price? " + SENTENCE); assert.strictEqual(r.dlg.asked[0].confirmLabel, "Place paper buy");
  assert.deepStrictEqual(r.sent(), [{method: "POST", url: "/demo/api/order", body: {symbol: "SAMPLE-B", side: "buy", notional: 500}}]);
  assert.strictEqual(r.result("pr-order"), "Done: Filled 5 SAMPLE-B @ ₹100, charges ₹6.49");
  const line = r.sec("pr-order").querySelector(".pr-result"); assert.strictEqual(line.getAttribute("role"), "status"); assert.strictEqual(line.getAttribute("data-tone"), "profit");
  assert.strictEqual(r.reads(), 2, "the practice account was read again"); assert.strictEqual(r.calls.length, 3);
  assert.strictEqual(r.field("size").value, "", "the size is cleared"); assert.strictEqual(r.field("symbol").value, "sample-b", "the ticker stays");
});
check("a buy by shares with a stop, a limit order, and a sell: each body holds exactly what the model's request holds (amount or shares, never both; a stop on a buy only)", async () => {
  const a = await mk().open(); a.answer("order_filled_stop");
  fill(a, {symbol: "SAMPLE-A", mode: "shares", size: "10", stopType: "percent", stopValue: "8"}); a.click("order:submit"); await settle();
  assert.deepStrictEqual(a.sent(), [{method: "POST", url: "/demo/api/order", body: {symbol: "SAMPLE-A", side: "buy", qty: 10, stop_type: "percent", stop_value: 8}}]);
  assert.ok(a.dlg.asked[0].rows.some((x) => x.label === "Stop-loss" && x.value === "8% below buy"));
  const b = await mk().open(); b.answer("order_waiting");
  fill(b, {symbol: "SAMPLE-A", size: "5000", priceType: "limit", limitPrice: "240", validity: "gtc", stopType: "percent", stopValue: "8"}); b.click("order:submit"); await settle();
  assert.deepStrictEqual(b.sent(), [{method: "POST", url: "/demo/api/order", body: {symbol: "SAMPLE-A", side: "buy", notional: 5000, limit_price: 240, validity: "gtc", stop_type: "percent", stop_value: 8}}]);
  assert.strictEqual(b.dlg.asked[0].body, "Paper buy SAMPLE-A for ₹5,000 at ₹240 or lower (until cancelled)? " + SENTENCE);
  assert.strictEqual(b.result("pr-order"), "Waiting: Order waiting: buy SAMPLE-A at ₹240 or lower (now ₹250)"); assert.strictEqual(b.sec("pr-order").querySelector(".pr-result").getAttribute("data-tone"), "info");
  assert.strictEqual(b.reads(), 2);
  const c = await mk().open(); c.answer("order_waiting_sell");
  fill(c, {symbol: "SAMPLE-A", stopType: "fixed", stopValue: "90"}); fill(c, {side: "sell", mode: "shares", size: "5", priceType: "limit", limitPrice: "300"}); c.click("order:submit"); await settle();
  assert.deepStrictEqual(c.sent(), [{method: "POST", url: "/demo/api/order", body: {symbol: "SAMPLE-A", side: "sell", qty: 5, limit_price: 300, validity: "day"}}], "a sell carries no stop, whatever was chosen while Buy was pressed");
  assert.strictEqual(c.dlg.asked[0].confirmLabel, "Place paper sell");
  // switching between amount and shares empties the box, so the two are never both sent
  const d = await mk().open(); d.answer("order_filled");
  fill(d, {symbol: "SAMPLE-A", size: "2500"}); d.click("mode:shares"); assert.strictEqual(d.field("size").value, ""); d.type("size", "10"); d.click("order:submit"); await settle();
  assert.deepStrictEqual(d.sent()[0].body, {symbol: "SAMPLE-A", side: "buy", qty: 10});
});
check("Cancel on a waiting order and Save stop have no confirmation: one request each, the result, the account read again", async () => {
  const r = await mk().open(); r.answer("cancel_ok");
  r.click("wait:5a0bb5e2af"); await settle();
  assert.deepStrictEqual(r.dlg.asked, [], "no confirmation for a cancel");
  assert.deepStrictEqual(r.sent(), [{method: "POST", url: "/demo/api/order/cancel", body: {id: "5a0bb5e2af"}}]);
  assert.strictEqual(r.result("pr-waiting"), "Done: Practice order cancelled"); assert.strictEqual(r.reads(), 2);
  // the stop editor
  const s = await mk().open(); s.answer("stop_saved");
  s.click("pos:SAMPLE-B:stop"); assert.strictEqual(s.calls.length, 1, "opening the editor asks nothing");
  assert.strictEqual(s.field("se-type").value, "fixed", "it starts at the position's own stop"); assert.strictEqual(s.field("se-value").value, String(STATES.full.positions[2].stop_value));
  assert.strictEqual(s.sec("pr-positions").querySelectorAll("label").filter((l) => l.getAttribute("for") === "pr-se-type").length, 1);
  s.type("se-value", "90"); s.click("se:save"); await settle();
  assert.deepStrictEqual(s.dlg.asked, []); assert.deepStrictEqual(s.sent(), [{method: "POST", url: "/demo/api/stop", body: {symbol: "SAMPLE-B", type: "fixed", value: 90}}]);
  assert.strictEqual(s.result("pr-positions"), "Done: Stop for SAMPLE-B saved"); assert.strictEqual(s.reads(), 2); assert.strictEqual(s.field("se-type"), null, "the editor closed");
  // a type with no value sends none; a fixed stop with no price is a problem said in words and nothing is sent
  const t = await mk().open(); t.answer("halted_stop_ok");
  t.click("pos:SAMPLE-A:stop"); t.choose("se-type", "none"); assert.ok(t.sec("pr-positions").textContent.includes(M.NONE_NOTE)); t.click("se:save"); await settle();
  assert.deepStrictEqual(t.sent(), [{method: "POST", url: "/demo/api/stop", body: {symbol: "SAMPLE-A", type: "none"}}]);
  const u = await mk().open(); u.click("pos:SAMPLE-A:stop"); assert.ok(u.sec("pr-positions").textContent.includes(M.TRAILING_NOTE)); u.choose("se-type", "fixed"); u.click("se:save"); await settle();
  assert.deepStrictEqual(u.sent(), []); assert.ok(u.sec("pr-positions").querySelector(".pr-problem").textContent === "Enter the stop price");
  u.click("se:close"); assert.strictEqual(u.field("se-type"), null); assert.strictEqual(u.calls.length, 1);
});
check("Close sells the whole position after one confirmation: one request with the stock alone", async () => {
  const r = await mk().open(); r.answer("close_ok");
  r.click("pos:SAMPLE-A:close"); await settle();
  assert.strictEqual(r.dlg.asked.length, 1); noTypedWord(r.dlg.asked[0]); assert.strictEqual(r.dlg.asked[0].body, "Sell the whole paper position in SAMPLE-A? " + SENTENCE);
  assert.ok(r.dlg.asked[0].rows.some((x) => x.label === "Shares" && x.value === "10"));
  assert.deepStrictEqual(r.sent(), [{method: "POST", url: "/demo/api/close", body: {symbol: "SAMPLE-A"}}]);
  assert.strictEqual(r.result("pr-positions"), "Done: Sold 10 SAMPLE-A @ ₹300"); assert.strictEqual(r.reads(), 2);
  const no = await mk().open(); no.dlg.answers.push(false); no.click("pos:SAMPLE-A:close"); await settle();
  assert.deepStrictEqual(no.sent(), [], "Cancel in the confirmation sends nothing"); assert.strictEqual(no.calls.length, 1); assert.ok(!no.fk("pos:SAMPLE-A:close").disabled);
});
check("What if I sell? asks for one preview of the whole holding, shows the engine's figures and that it trades nothing; Sell is offered only for the shares the preview was for, and sends one request after its confirmation", async () => {
  const r = await mk().open(); r.answer("preview_short");
  r.click("pos:SAMPLE-A:sell"); await settle();
  assert.deepStrictEqual(r.sent(), [{method: "POST", url: "/demo/api/practice/sell-preview", body: {symbol: "SAMPLE-A", qty: 10, held_over_year: null, source: "practice"}}]);
  assert.deepStrictEqual(r.dlg.asked, [], "a preview needs no confirmation"); assert.strictEqual(r.reads(), 1, "and nothing is read again: it trades nothing");
  const panel = r.sec("pr-positions").querySelector('[data-pr-panel="sell"]'), pv = ANSWERS.preview_short;
  assert.ok(panel.textContent.includes(M.PREVIEW_NOTE) && panel.textContent.includes(SENTENCE));
  assert.deepStrictEqual(panel.querySelectorAll(".pr-pv dt").map((d) => d.textContent), ["Sale value", "Charges", "Proceeds after charges", "Profit or loss if sold", "Estimated tax"]);
  assert.deepStrictEqual(panel.querySelectorAll(".pr-pv-value").map((d) => d.textContent), M.sellPreview(pv, "4").stats.map((s) => s.value));
  assert.ok(panel.textContent.includes("Priced on your practice position") && panel.textContent.includes(pv.tax_text) && panel.textContent.includes(pv.holding_note) && panel.textContent.includes(pv.disclaimer));
  // the preview was for 4 shares (the fixture's), the box says 10: Sell is off, with the reason in words
  assert.ok(r.fk("sp:sell").disabled); assert.ok(panel.textContent.includes("Wait for the preview of these shares"));
  r.type("sp-shares", "4"); assert.ok(!r.fk("sp:sell").disabled); assert.strictEqual(r.fk("sp:sell").textContent, "Sell 4 in practice"); assert.strictEqual(r.sent().length, 1, "typing sends nothing");
  r.type("sp-shares", "5"); assert.ok(r.fk("sp:sell").disabled); r.type("sp-shares", "4.5"); assert.ok(r.fk("sp:sell").disabled); r.type("sp-shares", "4");
  r.answer("sell_ok"); r.click("sp:sell"); await settle();
  assert.strictEqual(r.dlg.asked.length, 1); noTypedWord(r.dlg.asked[0]); assert.strictEqual(r.dlg.asked[0].body, "Sell 4 SAMPLE-A in practice? " + SENTENCE); assert.strictEqual(r.dlg.asked[0].confirmLabel, "Yes, sell in practice");
  assert.deepStrictEqual(r.sent()[1], {method: "POST", url: "/demo/api/practice/sell", body: {symbol: "SAMPLE-A", qty: 4, held_over_year: null}}); assert.strictEqual(r.sent().length, 2);
  assert.strictEqual(r.result("pr-positions"), "Done: " + ANSWERS.sell_ok.message); assert.strictEqual(r.reads(), 2); assert.strictEqual(r.field("sp-shares"), null, "the panel closed");
  // the tick is sent only once it was changed, and a new preview is asked for by a press, never by the tick or by typing
  const t = await mk().open(); t.answer("preview_short", "preview_long");
  t.click("pos:SAMPLE-A:sell"); await settle();
  const box = t.field("sp-held"); box.attrs.checked = ""; box.fire("change"); t.type("sp-shares", "4"); await settle();
  assert.strictEqual(t.sent().length, 1, "neither the tick nor typing asks for a preview"); assert.ok(t.fk("sp:sell").disabled, "and the old preview no longer allows a sale");
  t.click("sp:preview"); await settle();
  assert.deepStrictEqual(t.sent()[1], {method: "POST", url: "/demo/api/practice/sell-preview", body: {symbol: "SAMPLE-A", qty: 4, held_over_year: true, source: "practice"}});
  // shares that are not a whole number: the model's words, nothing asked
  const w = await mk().open(); w.answer("preview_short"); w.click("pos:SAMPLE-A:sell"); await settle(); w.type("sp-shares", "x"); w.click("sp:preview"); await settle();
  assert.strictEqual(w.sent().length, 1); assert.strictEqual(w.sec("pr-positions").querySelector(".pr-panel .pr-problem").textContent, "Enter how many shares to sell");
  // a preview the engine refuses: its words; one that does not arrive: said plainly, and never a sale
  const x = await mk().open(); x.answer("preview_too_many"); x.click("pos:SAMPLE-A:sell"); await settle();
  assert.ok(x.sec("pr-positions").querySelector("[data-pr-preview]").textContent.includes("Refused: You hold 10 SAMPLE-A; you can't sell 11.")); assert.ok(x.fk("sp:sell").disabled);
  const y = await mk().open(); y.answer(() => Promise.reject(new Error("down"))); y.click("pos:SAMPLE-A:sell"); await settle();
  assert.strictEqual(y.sec("pr-positions").querySelector("[data-pr-preview]").textContent, "The preview did not arrive. " + M.PREVIEW_NOTE); assert.ok(y.fk("sp:sell").disabled); assert.strictEqual(y.sent().length, 1); assert.strictEqual(y.reads(), 1);
  y.click("sp:close"); assert.strictEqual(y.field("sp-shares"), null);
});
check("the two resets: one confirmation each with the kept sentence, one request with an empty body to its own practice address", async () => {
  const r = await mk().open(); r.answer("reset_ok");
  r.click("acct:reset"); await settle();
  assert.strictEqual(r.dlg.asked.length, 1); noTypedWord(r.dlg.asked[0]);
  assert.strictEqual(r.dlg.asked[0].body, "Reset the practice account to ₹1,00,000 cash only, with no positions? Your deals and recommendations stay, and Groww is not touched. " + SENTENCE);
  assert.deepStrictEqual(r.sent(), [{method: "POST", url: "/demo/api/reset", body: {}}]);
  assert.strictEqual(r.result("pr-account"), "Done: Practice account reset to cash only"); assert.strictEqual(r.reads(), 2);
  const g = await mk().open(); g.answer("reset_groww_ok");
  g.click("acct:reset-groww"); await settle();
  noTypedWord(g.dlg.asked[0]); assert.ok(g.dlg.asked[0].body.startsWith("Reset the practice account to ₹1,00,000 cash plus a fresh copy of your Groww holdings at your real buy prices? Your current practice positions are removed."));
  assert.deepStrictEqual(g.sent(), [{method: "POST", url: "/demo/api/practice/reset-to-groww", body: {}}]);
  assert.strictEqual(g.result("pr-account"), "Done: " + ANSWERS.reset_groww_ok.message); assert.strictEqual(g.reads(), 2);
  for (const key of ["acct:reset", "acct:reset-groww", "acct:copy"]) { const no = await mk().open(); no.dlg.answers.push(false); no.click(key); await settle(); assert.deepStrictEqual(no.sent(), [], key); assert.strictEqual(no.result("pr-account"), ""); }
});
check("the copy: one confirmation, one request; an account that still holds a copy says so in the first question and sends confirm_again", async () => {
  const r = await mk({state: "empty"}).open(); r.answer("copy_ok");
  r.click("acct:copy"); await settle();
  assert.strictEqual(r.dlg.asked.length, 1); noTypedWord(r.dlg.asked[0]); assert.ok(r.dlg.asked[0].body.startsWith("Add your Groww holdings to the practice account at your real buy prices? " + M.COPY_TAIL));
  assert.deepStrictEqual(r.sent(), [{method: "POST", url: "/demo/api/practice/copy-groww", body: {confirm_again: false, held_over_year: {}}}]);
  assert.strictEqual(r.result("pr-account"), "Done: " + ANSWERS.copy_ok.message); assert.strictEqual(r.reads(), 2);
  const again = await mk({state: "full"}).open(); again.answer("copy_again_ok");
  again.click("acct:copy"); await settle();
  assert.ok(again.dlg.asked[0].body.includes("Already copied on 15 Dec 2026; copy again adds the holdings again?"));
  assert.deepStrictEqual(again.sent(), [{method: "POST", url: "/demo/api/practice/copy-groww", body: {confirm_again: true, held_over_year: {}}}]);
});

// ==== the engine's second questions =================================================================================================================================================
check("a buy the filters hold back (409): the model's second confirmation carries the engine's sentence unchanged, and only its Confirm sends once more, with override_filters", async () => {
  const r = await mk().open(); r.answer("order_filter_warning", "order_filter_override");
  fill(r, {symbol: "SAMPLE-G", mode: "shares", size: "5"}); r.click("order:submit"); await settle();
  const words = ANSWERS.order_filter_warning.__error.message;
  assert.strictEqual(r.dlg.asked.length, 2); r.dlg.asked.forEach(noTypedWord);
  assert.strictEqual(r.dlg.asked[1].body, words + " " + SENTENCE); assert.strictEqual(r.dlg.asked[1].confirmLabel, "Place practice buy anyway");
  assert.deepStrictEqual(r.dlg.asked[1], M.confirmFilter({symbol: "SAMPLE-G", side: "buy", qty: 5}, {status: 409, message: words, filter_warning: true}));
  assert.deepStrictEqual(r.sent(), [{method: "POST", url: "/demo/api/order", body: {symbol: "SAMPLE-G", side: "buy", qty: 5}},
    {method: "POST", url: "/demo/api/order", body: {symbol: "SAMPLE-G", side: "buy", qty: 5, override_filters: true}}]);
  assert.strictEqual(r.result("pr-order"), "Done: Filled 5 SAMPLE-G @ ₹80, charges " + Format.inr(ANSWERS.order_filter_override.order.fees)); assert.strictEqual(r.reads(), 2);
  // Cancel in the second confirmation: nothing more is sent, and the engine's words stay on the page
  const no = await mk().open(); no.answer("order_filter_warning"); no.dlg.answers.push(true, false);
  fill(no, {symbol: "SAMPLE-G", mode: "shares", size: "5"}); no.click("order:submit"); await settle();
  assert.strictEqual(no.dlg.asked.length, 2); assert.strictEqual(no.sent().length, 1); assert.strictEqual(no.result("pr-order"), "Not placed: " + words);
  assert.strictEqual(no.sec("pr-order").querySelector(".pr-result").getAttribute("data-tone"), "warning"); assert.ok(!no.fk("order:submit").disabled);
  // a second 409 after the override is not asked about a third time
  const twice = await mk().open(); twice.answer("order_filter_warning", "order_filter_warning");
  fill(twice, {symbol: "SAMPLE-G", mode: "shares", size: "5"}); twice.click("order:submit"); await settle();
  assert.strictEqual(twice.dlg.asked.length, 2); assert.strictEqual(twice.sent().length, 2); assert.strictEqual(twice.result("pr-order"), "Not placed: " + words);
  // without the flag the model still knows the engine's sentence; with neither, a 409 is a plain refusal and no second question
  const bare = await mk().open(); bare.answer(() => reply(409, {error: "Busy: another order is being placed."}));
  fill(bare, {symbol: "SAMPLE-G", mode: "shares", size: "5"}); bare.click("order:submit"); await settle();
  assert.strictEqual(bare.dlg.asked.length, 1); assert.strictEqual(bare.sent().length, 1); assert.strictEqual(bare.result("pr-order"), "Refused: Busy: another order is being placed.");
});
check("a copy that was already made (409 needs_confirm): the second confirmation carries the engine's sentence and its day, and only its Confirm sends once more, with confirm_again", async () => {
  const r = await mk({state: "empty"}).open(); r.answer("copy_needs_confirm", "copy_again_ok");
  r.click("acct:copy"); await settle();
  assert.strictEqual(r.dlg.asked.length, 2); r.dlg.asked.forEach(noTypedWord);
  assert.deepStrictEqual(r.dlg.asked[1], M.confirmCopyAgain({status: 409, message: "Already copied on 15 Dec 2026; copy again adds the holdings again?", needs_confirm: true, copied_on: "15 Dec 2026"}));
  assert.ok(r.dlg.asked[1].body.includes("Already copied on 15 Dec 2026; copy again adds the holdings again?")); assert.ok(r.dlg.asked[1].rows.some((x) => x.label === "Copied before" && x.value === "15 Dec 2026"));
  assert.strictEqual(r.dlg.asked[1].confirmLabel, "Yes, copy again");
  assert.deepStrictEqual(r.sent(), [{method: "POST", url: "/demo/api/practice/copy-groww", body: {confirm_again: false, held_over_year: {}}},
    {method: "POST", url: "/demo/api/practice/copy-groww", body: {confirm_again: true, held_over_year: {}}}]);
  assert.strictEqual(r.result("pr-account"), "Done: " + ANSWERS.copy_again_ok.message);
  const no = await mk({state: "empty"}).open(); no.answer("copy_needs_confirm"); no.dlg.answers.push(true, false);
  no.click("acct:copy"); await settle();
  assert.strictEqual(no.sent().length, 1); assert.strictEqual(no.result("pr-account"), "Not copied: Already copied on 15 Dec 2026; copy again adds the holdings again?");
});

// ==== one send at a time, never sent again =========================================================================================================================================
check("while a send is out every control that sends is off and the pressed one says Sending; a press on any of them sends nothing; the other controls still work", async () => {
  const r = await mk().open(), gate = deferred();
  r.answer(() => gate.p.then(() => wire("order_filled")));
  fill(r, {symbol: "SAMPLE-A", mode: "shares", size: "10"}); r.click("order:submit"); await settle();
  assert.strictEqual(r.sent().length, 1);
  const sending = r.sending(); assert.ok(sending.length >= 14, "the order, three for each of five positions' sends, two cancels, three account actions");
  assert.deepStrictEqual(sending.filter((b) => !b.disabled).map((b) => b.getAttribute("data-fk")), [], "every sending control is off");
  assert.strictEqual(r.fk("order:submit").textContent, "Sending…");
  for (const b of sending) b.fire("click");   // a press that got past the disabled mark
  r.force("order:submit"); r.force("order:submit"); await settle();
  assert.strictEqual(r.sent().length, 1, "a second press sends nothing"); assert.strictEqual(r.dlg.asked.length, 1, "and opens no confirmation");
  // what does not send still works: the stop editor opens (its Save is off), the form's choices change
  r.click("pos:SAMPLE-A:stop"); assert.ok(r.field("se-type")); assert.ok(r.fk("se:save").disabled); r.force("se:save"); r.click("se:close");
  r.click("side:sell"); assert.strictEqual(r.fk("side:sell").getAttribute("aria-pressed"), "true"); assert.ok(r.fk("order:submit").disabled);
  await settle(); assert.strictEqual(r.sent().length, 1);
  gate.res(); await settle();
  assert.strictEqual(r.result("pr-order"), "Done: Filled 10 SAMPLE-A @ ₹250, charges ₹8.87");
  assert.deepStrictEqual(r.sending().filter((b) => b.disabled).map((b) => b.getAttribute("data-fk")), [], "and every control is back");
  assert.strictEqual(r.sent().length, 1); assert.strictEqual(r.reads(), 2);
  // while a confirmation is open, a press (by a script: the dialog makes the page inert) opens no second one and sends nothing
  const d = await mk().open(); d.dlg.gate = deferred(); d.answer("close_ok", "reset_ok");
  d.click("pos:SAMPLE-A:close"); await settle(); d.force("acct:reset"); d.force("pos:SAMPLE-A:close"); d.force("wait:5a0bb5e2af"); await settle();
  assert.strictEqual(d.dlg.asked.length, 1); assert.deepStrictEqual(d.sent(), []);
  d.dlg.gate.res(true); await settle(); assert.strictEqual(d.sent().length, 1); assert.strictEqual(d.sent()[0].url, "/demo/api/close");
});
check("an answer that does not arrive reads Not known: check the practice portfolio; the account is read again, nothing is sent again, and no control offers to try the send again", async () => {
  const ways = [["no connection", () => Promise.reject(new Error("down")), {}], ["a server error with no words", () => reply(500, "boom"), {}], ["an answer that cannot be read", () => reply(200, "<html>"), {}],
    ["an answer that says nothing was done", () => reply(200, {ok: false}), {}], ["no answer in time", () => new Promise(() => {}), {timeoutMs: 25}]];
  for (const [why, answer, opts] of ways) {
    const r = await mk(opts).open(); r.answer(answer);
    fill(r, {symbol: "SAMPLE-A", mode: "shares", size: "10"}); r.click("order:submit"); await settle(); await new Promise((res) => setTimeout(res, 60)); await settle();
    assert.strictEqual(r.result("pr-order"), "Not known: check the practice portfolio", why);
    assert.strictEqual(r.sec("pr-order").querySelector(".pr-result").getAttribute("data-tone"), "warning", why);
    assert.strictEqual(r.sent().length, 1, why + ": sent once, never again"); assert.strictEqual(r.reads(), 2, why + ": the account was read again");
    assert.deepStrictEqual(r.buttons().map((b) => b.textContent).filter((t) => /try again|send again|retry|resend|place again/i.test(t)), [], why + ": no control offers to repeat it");
    assert.strictEqual(r.root.querySelectorAll("[data-retry]").length, 0, why);
    await new Promise((res) => setTimeout(res, 40)); await settle(); assert.strictEqual(r.sent().length, 1, why + ": and nothing follows by itself");
  }
  // the same for a send without a confirmation
  const c = await mk().open(); c.answer(() => Promise.reject(new Error("down"))); c.click("wait:5a0bb5e2af"); await settle();
  assert.strictEqual(c.result("pr-waiting"), "Not known: check the practice portfolio"); assert.strictEqual(c.sent().length, 1); assert.strictEqual(c.reads(), 2);
  // when the account cannot be read after it either, the page says so and offers to READ again (a read, never the send)
  const d = await mk().open(); d.answer(() => Promise.reject(new Error("down"))); d.st.status = 500;
  d.click("acct:reset"); await settle();
  assert.strictEqual(d.result("pr-account"), "Not known: check the practice portfolio"); assert.ok(d.sec("pr-stats").textContent.includes("Could not load this. Try again."));
  assert.deepStrictEqual(d.sec("pr-stats").querySelectorAll("button").map((b) => b.textContent), ["Read the practice account again"]);
  d.st.status = 200; d.click("reload"); await settle();
  assert.strictEqual(d.sent().length, 1, "reading again sends nothing"); assert.strictEqual(d.reads(), 3); assert.strictEqual(d.sec("pr-stats").querySelectorAll(".metric").length, 6);
});
check("a refusal is shown in the engine's own words, unchanged, and the account is read again", async () => {
  for (const [key, d] of [["order_band", {symbol: "SAMPLE-H", size: "500"}], ["order_sell_not_held", {symbol: "SAMPLE-A", side: "sell", mode: "shares", size: "1"}], ["order_no_cash", {symbol: "SAMPLE-A", size: "500"}],
    ["order_topup_at_once", {symbol: "SAMPLE-A", size: "500"}]]) {
    const r = await mk().open(); r.answer(key); fill(r, d); r.click("order:submit"); await settle();
    assert.strictEqual(r.result("pr-order"), "Refused: " + ANSWERS[key].__error.message, key); assert.strictEqual(r.sec("pr-order").querySelector(".pr-result-text").textContent, ANSWERS[key].__error.message, key);
    assert.strictEqual(r.sec("pr-order").querySelector(".pr-result").getAttribute("data-tone"), "loss"); assert.strictEqual(r.sent().length, 1); assert.strictEqual(r.reads(), 2, key);
  }
  // (stage 9b, part 4) a US, UK or Japan stock is refused by the form itself, by its ending, so nothing is sent for the engine to refuse: no order, no suggested size
  for (const symbol of ["SAMPLEUS.US", "SAMPLEUK.L", "7203.T"]) {
    const f = await mk().open(); fill(f, {symbol, size: "500"}); f.click("order:submit"); await settle();
    assert.strictEqual(f.problem(), M.VIEW_ONLY, symbol); assert.deepStrictEqual(f.sent(), []); assert.deepStrictEqual(f.dlg.asked, []);
    f.click("order:size"); await settle();
    assert.strictEqual(f.problem(), M.VIEW_ONLY); assert.ok(!f.calls.some((c) => /\/size/.test(c.url)), "no size is asked for " + symbol);
  }
  const a = await mk().open(); a.answer("close_not_held"); a.click("pos:SAMPLE-A:close"); await settle(); assert.strictEqual(a.result("pr-positions"), "Refused: no open position in SAMPLE-A");
  const b = await mk().open(); b.answer("stop_at_once"); b.click("pos:SAMPLE-A:stop"); b.choose("se-type", "fixed"); b.type("se-value", "999"); b.click("se:save"); await settle();
  assert.strictEqual(b.result("pr-positions"), "Refused: " + ANSWERS.stop_at_once.__error.message); assert.ok(b.field("se-type"), "the editor stays open after a refusal");
  const c = await mk().open(); c.answer("cancel_twice"); c.click("wait:5a0bb5e2af"); await settle(); assert.strictEqual(c.result("pr-waiting"), "Refused: " + ANSWERS.cancel_twice.__error.message);
  const d = await mk().open(); d.answer("copy_unlinked"); d.click("acct:copy"); await settle(); assert.strictEqual(d.result("pr-account"), "Refused: " + ANSWERS.copy_unlinked.__error.message);
  const e = await mk().open(); e.answer("reset_groww_no_answer"); e.click("acct:reset-groww"); await settle(); assert.strictEqual(e.result("pr-account"), "Refused: " + ANSWERS.reset_groww_no_answer.__error.message);
});

// ==== stopped ========================================================================================================================================================================
const STOPPED_KEYS = {order: ["order:submit"], close: ["pos:SAMPLE-A:close"], sell: ["sp:sell"], copy: ["acct:copy"], resetGroww: ["acct:reset-groww"], reset: ["acct:reset"]};
check("the six sends the engine refuses while trading is stopped are the model's one list, and the fixture refusals name exactly those six", () => {
  assert.ok(Object.isFrozen(M.STOPPED_ACTIONS)); assert.deepStrictEqual(M.STOPPED_ACTIONS, ["order", "close", "sell", "copy", "resetGroww", "reset"]);
  const NAMES = {halted_order: "order", halted_close: "close", halted_sell: "sell", halted_copy: "copy", halted_reset_groww: "resetGroww", halted_reset: "reset"};
  const refused = Object.keys(ANSWERS).filter((k) => k.startsWith("halted_") && ANSWERS[k].__error);
  assert.deepStrictEqual(refused.map((k) => NAMES[k]).sort(), M.STOPPED_ACTIONS.slice().sort());
  assert.deepStrictEqual(Object.keys(ANSWERS).filter((k) => k.startsWith("halted_") && !ANSWERS[k].__error).sort(), ["halted_cancel_ok", "halted_stop_ok"], "cancel and a stop are carried out while stopped");
  for (const k of refused) assert.strictEqual(ANSWERS[k].__error.status, 403, k);
  assert.deepStrictEqual(Object.keys(STOPPED_KEYS), M.STOPPED_ACTIONS.slice()); for (const a of M.STOPPED_ACTIONS) assert.ok(M.ACTIONS.includes(a), a);
});
check("while the Live state says trading is stopped the six are off with the reason in words, and a press on them sends nothing; cancel, Edit stop and What if I sell? stay usable", async () => {
  const r = mk(); r.shell.view = {halted: true, known: true}; await r.open();
  fill(r, {symbol: "SAMPLE-A", mode: "shares", size: "10"});
  r.answer("preview_short"); r.click("pos:SAMPLE-A:sell"); await settle(); r.type("sp-shares", "4");
  assert.deepStrictEqual(r.sent().map((c) => c.url), ["/demo/api/practice/sell-preview"], "the preview is allowed");
  for (const action of M.STOPPED_ACTIONS) for (const key of STOPPED_KEYS[action]) {
    assert.ok(r.fk(key).disabled, key + " is off"); r.force(key);
  }
  for (const b of r.buttons().filter((x) => x.getAttribute("data-pr-act") === "close")) { assert.ok(b.disabled); b.fire("click"); }
  await settle(); assert.strictEqual(r.sent().length, 1, "none of the six was sent"); assert.deepStrictEqual(r.dlg.asked, []);
  for (const name of ["pr-positions", "pr-order", "pr-account"]) assert.ok(r.sec(name).textContent.includes(M.STOPPED_REASON), name + " says why");
  assert.ok(r.sec("pr-positions").querySelector(".pr-panel").textContent.includes(M.STOPPED_REASON), "and so does the sale panel");
  assert.strictEqual(M.STOPPED_REASON, "Trading is stopped, so the engine refuses this until the stop is released. Cancel, Edit stop and What if I sell? still work.");
  // the three that stay: each is sent and carried out
  r.click("sp:close"); r.answer("halted_cancel_ok", "halted_stop_ok");
  assert.ok(!r.fk("wait:5a0bb5e2af").disabled); r.click("wait:5a0bb5e2af"); await settle();
  r.click("pos:SAMPLE-A:stop"); r.choose("se-type", "none"); r.click("se:save"); await settle();
  assert.deepStrictEqual(r.sent().map((c) => c.url), ["/demo/api/practice/sell-preview", "/demo/api/order/cancel", "/demo/api/stop"]);
  assert.strictEqual(r.result("pr-positions"), "Done: Stop for SAMPLE-A saved");
  // the stop is released: the header is painted again and the six come back
  r.shellPaint({halted: false, known: true}); await settle();
  for (const key of ["order:submit", "pos:SAMPLE-A:close", "acct:copy", "acct:reset-groww", "acct:reset"]) assert.ok(!r.fk(key).disabled, key + " is back");
  assert.ok(!r.text().includes(M.STOPPED_REASON));
  // and set while the page is shown: the six go off at once
  r.shellPaint({halted: true, known: true}); await settle(); assert.ok(r.fk("order:submit").disabled && r.fk("acct:reset").disabled && !r.fk("wait:5a1190d407").disabled);
});
check("the practice account's own state saying trading is stopped turns the six off too; a header that knows nothing turns nothing off, and the engine's refusal is then shown in its words", async () => {
  const r = await mk({state: "halted"}).open();
  assert.ok(r.fk("order:submit").disabled && r.fk("acct:copy").disabled && r.fk("pos:SAMPLE-A:close").disabled); assert.ok(!r.fk("wait:5a212e0246").disabled && !r.fk("pos:SAMPLE-A:stop").disabled && !r.fk("pos:SAMPLE-A:sell").disabled);
  for (const view of [null, undefined, {}, {halted: "yes"}, {known: false}]) {
    const q = mk(); q.shell.view = view; await q.open(); assert.ok(!q.fk("order:submit").disabled, JSON.stringify(view));
  }
  const e = await mk().open(); e.answer("halted_order"); fill(e, {symbol: "SAMPLE-A", size: "500"}); e.click("order:submit"); await settle();
  assert.strictEqual(e.result("pr-order"), "Refused: " + ANSWERS.halted_order.__error.message);
});

// ==== leaving ========================================================================================================================================================================
check("an answer that lands after the page was left draws nothing and asks nothing; the mark of the request ends with it", async () => {
  const r = await mk().open(), gate = deferred();
  r.answer(() => gate.p.then(() => wire("order_filled")));
  fill(r, {symbol: "SAMPLE-A", mode: "shares", size: "10"}); r.click("order:submit"); await settle();
  assert.strictEqual(r.sent().length, 1);
  r.page.leave(); r.env.account = "live";   // the page was left: the account was switched to Live
  const before = r.root.innerHTML, slots = r.root.querySelectorAll("[data-slot]").map((s) => s.innerHTML), calls = r.calls.length;
  gate.res(); await settle();
  assert.strictEqual(r.root.innerHTML, before); assert.deepStrictEqual(r.root.querySelectorAll("[data-slot]").map((s) => s.innerHTML), slots, "nothing was drawn into the page that was left");
  assert.strictEqual(r.calls.length, calls, "no read follows, and nothing is sent");
  r.force("order:submit"); r.force("acct:reset"); r.shellPaint({halted: true, known: true}); await settle();
  assert.strictEqual(r.calls.length, calls, "a page that was left answers no press and no repaint of the header"); assert.strictEqual(r.shell.subs.length, 0, "it no longer listens to the header");
});
check("a page shown while a send is out keeps every sending control off and says why; when the answer lands the old page stays as it was, and the new one reads the account again and comes back on", async () => {
  const r = await mk().open(), gate = deferred();
  r.answer(() => gate.p.then(() => wire("close_ok")));
  r.click("pos:SAMPLE-A:close"); await settle(); assert.strictEqual(r.sent().length, 1);
  r.page.leave();
  const old = r.root.querySelectorAll("[data-slot]").map((s) => s.innerHTML);
  const b = r.newPage(); await b.page.render(b.root); await settle();
  assert.deepStrictEqual(b.sending().filter((x) => !x.disabled).map((x) => x.getAttribute("data-fk")), [], "a send is out: every sending control of the new page is off");
  assert.ok(b.text().includes(M.BUSY_REASON)); assert.ok(!b.text().includes("Sending…"), "it was not this page's press");
  b.force("pos:SAMPLE-A:close"); b.force("acct:reset"); b.force("wait:5a0bb5e2af"); await settle();
  assert.strictEqual(r.sent().length, 1, "and a press sends nothing"); assert.deepStrictEqual(r.dlg.asked.length, 1);
  const reads = r.reads();
  gate.res(); await settle();
  assert.deepStrictEqual(r.root.querySelectorAll("[data-slot]").map((s) => s.innerHTML), old, "the page that was left is not drawn into");
  assert.strictEqual(r.reads(), reads + 1, "the page shown now reads the account again");
  assert.deepStrictEqual(b.sending().filter((x) => x.disabled).map((x) => x.getAttribute("data-fk")), []); assert.ok(!b.text().includes(M.BUSY_REASON));
  assert.strictEqual(b.result("pr-positions"), "", "it shows no result of a press it did not make"); assert.strictEqual(r.sent().length, 1);
  b.page.leave();
});
check("two copies of the sections over one service: while one's request is out, the other's confirmed press sends nothing and says so; a page drawn again shows no result of a press made before", async () => {
  const r = await mk().open(), b = r.newPage(); await b.page.render(b.root); await settle();
  const ask = deferred(), gate = deferred(); let asks = 0;
  r.deps.ask = (conf) => { r.dlg.asked.push(conf); asks++; return ask.p; };
  const c = r.view(Page.create(r.deps)); await c.page.render(c.root); await settle();
  c.click("pos:SAMPLE-A:close"); await settle(); assert.strictEqual(asks, 1, "the third copy's confirmation is open");
  r.answer(() => gate.p.then(() => wire("cancel_ok")), "close_ok");
  b.click("wait:5a0bb5e2af"); await settle(); assert.deepStrictEqual(r.sent().map((x) => x.url), ["/demo/api/order/cancel"]);
  ask.res(true); await settle();
  assert.strictEqual(r.sent().length, 1, "confirmed while another request was out: nothing is sent");
  assert.strictEqual(c.result("pr-positions"), "Nothing was sent. " + M.BUSY_REASON);
  gate.res(); await settle(); assert.strictEqual(r.sent().length, 1, "and it is not sent afterwards either"); assert.strictEqual(b.result("pr-waiting"), "Done: Practice order cancelled");
  b.page.leave(); c.page.leave(); r.page.leave();
  // the same page object drawn again while its request is out (the account was switched away and back): the old answer shows no result in the new drawing
  const q = await mk().open(), g2 = deferred(); q.answer(() => g2.p.then(() => wire("order_filled")));
  fill(q, {symbol: "SAMPLE-A", mode: "shares", size: "10"}); q.click("order:submit"); await settle();
  await q.page.render(q.root); await settle();
  assert.ok(q.fk("order:submit").disabled && q.text().includes(M.BUSY_REASON), "the request is still out: the new drawing is off, and says why");
  const reads = q.reads(); g2.res(); await settle();
  assert.strictEqual(q.result("pr-order"), "", "no result of the earlier press"); assert.strictEqual(q.field("symbol").value, "", "and the form is the new drawing's own");
  assert.strictEqual(q.reads(), reads + 1, "the account is read again, once"); assert.ok(!q.fk("order:submit").disabled); assert.strictEqual(q.sent().length, 1);
});
check("leaving while a confirmation is open closes it and sends nothing, even if it then answers yes; leaving while the second question is open sends nothing more", async () => {
  const r = await mk().open(); r.dlg.gate = deferred(); r.answer("reset_ok");
  r.click("acct:reset"); await settle(); assert.strictEqual(r.dlg.asked.length, 1);
  r.page.leave(); assert.strictEqual(r.dlg.cancelled, 1, "the open confirmation is closed");
  r.dlg.gate.res(true); await settle(); assert.deepStrictEqual(r.sent(), []);
  const s = await mk().open(), second = deferred(); s.answer("order_filter_warning", "order_filter_override");
  s.deps.ask = (conf) => { s.dlg.asked.push(conf); return s.dlg.asked.length === 1 ? Promise.resolve(true) : second.p; };
  const page = Page.create(s.deps), v = s.view(page); await page.render(v.root); await settle();
  fill(v, {symbol: "SAMPLE-G", mode: "shares", size: "5"}); v.click("order:submit"); await settle();
  assert.strictEqual(s.dlg.asked.length, 2); assert.strictEqual(s.sent().length, 1);
  page.leave(); second.res(true); await settle(); assert.strictEqual(s.sent().length, 1, "the override is not sent from a page that was left");
  // rendering again is a leave and a fresh start: the listeners of the first drawing are gone
  const t = await mk().open(); await t.page.render(t.root); await settle(); assert.strictEqual(t.shell.subs.length, 1); t.page.leave(); assert.strictEqual(t.shell.subs.length, 0);
});
check("the header being painted again reads the practice account only when what is held is old, never while a send is out, and an older read never replaces a newer one", async () => {
  const r = await mk().open();
  r.shellPaint(); await settle(); assert.strictEqual(r.reads(), 1, "what is held is fresh: nothing is asked");
  r.env.t += 31000; r.shellPaint(); await settle(); assert.strictEqual(r.reads(), 2, "older than half a minute: read again");
  const gate = deferred(); r.answer(() => gate.p.then(() => wire("cancel_ok")));
  r.click("wait:5a0bb5e2af"); await settle(); r.env.t += 60000; r.shellPaint(); await settle();
  assert.strictEqual(r.reads(), 2, "a send is out: the repaint asks nothing"); assert.ok(r.fk("wait:5a0bb5e2af").disabled);
  // the answer lands, the account is read afresh; a repaint during that read asks nothing more, and the fresh answer is the one shown
  r.st.gate = deferred(); const after = clone(STATES.empty); r.st.state = after;
  gate.res(); await settle(); assert.strictEqual(r.reads(), 3); r.shellPaint(); await settle(); assert.strictEqual(r.reads(), 3);
  assert.strictEqual(r.sec("pr-positions").querySelectorAll("tbody tr").length, 5, "still the account as it was read before");
  r.st.gate.res(); await settle(); assert.ok(r.sec("pr-positions").textContent.includes("No practice trades yet."), "the fresh read is shown");
  assert.strictEqual(r.sent().length, 1);
});
check("a redraw keeps the box being typed in, its text and its caret", async () => {
  const r = await mk().open();
  const box = r.field("symbol"); box.focus(); for (const ch of "SAMPLE") box.typeKey(ch); box.setSelectionRange(3, 3);
  r.shellPaint({halted: true, known: true}); await settle();
  const now = r.field("symbol"); assert.notStrictEqual(now, box, "the section was drawn again"); assert.strictEqual(r.doc.activeElement, now); assert.strictEqual(now.value, "SAMPLE"); assert.strictEqual(now.selectionStart, 3);
});

// ==== hostile text ===================================================================================================================================================================
check("hostile text from the engine is shown as text everywhere: the state, a look-up, a size, a preview, a result, a refusal", async () => {
  const st = clone(STATES.full);
  st.positions[0].symbol = HOSTILE; st.positions[1].stop_type = HOSTILE; st.positions[2].source = HOSTILE; st.bands = {"SAMPLE-A": HOSTILE};
  st.practice_tax.disclaimer = HOSTILE; st.practice_tax.fy = HOSTILE; st.limit_orders[0].symbol = HOSTILE; st.limit_orders[1].note = HOSTILE; st.limit_orders[2].status = HOSTILE; st.limit_orders[3].id = HOSTILE;
  st.stop_sells[0].symbol = HOSTILE; st.stop_sells[0].stop_type = HOSTILE; st.now = HOSTILE; st.settings.broker = "local-paper" + HOSTILE; st.copy_info = {held: 1, copied_on: HOSTILE};
  const r = await mk({state: st}).open();   // (the document model throws on an <img> made by markup, so this drawing alone is a check)
  const clean = () => { const all = r.root.innerHTML + r.root.querySelectorAll("[data-slot]").map((s) => s.innerHTML).join(""); assert.ok(!/<img|<b>|onerror=alert\(1\)>/.test(all), "markup got through"); assert.strictEqual(r.root.querySelectorAll("img, b").length, 0); };
  clean(); assert.ok(r.text().includes(HOSTILE), "and it is there, as text");
  assert.strictEqual(r.sec("pr-positions").querySelectorAll("tbody tr")[0].querySelectorAll("button").length, 0, "a position whose name is not a stock code has no actions");
  r.gets["/demo/api/lookup?ticker=SAMPLE-A"] = () => reply(200, {ticker: "SAMPLE-A", name: HOSTILE, price: 300, filter_block: true, filter_reasons: [HOSTILE, HOSTILE]});
  r.gets["/demo/api/size?ticker=SAMPLE-A"] = () => reply(200, {qty: 3, notional: 900, stop: 282, basis: HOSTILE});
  r.leave("symbol", "SAMPLE-A"); await settle(); r.click("order:size"); await settle(); clean(); assert.ok(r.sec("pr-order").textContent.includes(HOSTILE));
  const pv = clone(ANSWERS.preview_short); pv.tax_text = pv.holding_note = pv.cost_note = pv.practice_note = pv.disclaimer = HOSTILE; pv.fy = HOSTILE; pv.basis = HOSTILE;
  r.answer(() => reply(200, pv)); r.click("pos:SAMPLE-A:sell"); await settle(); clean(); assert.ok(r.sec("pr-positions").querySelector(".pr-panel").textContent.includes(HOSTILE));
  r.click("sp:close");
  r.answer(() => reply(400, {error: HOSTILE})); r.click("order:submit"); await settle(); clean(); assert.strictEqual(r.sec("pr-order").querySelector(".pr-result-text").textContent, HOSTILE);
  r.answer(() => reply(409, {error: HOSTILE, needs_confirm: true, copied_on: HOSTILE}), () => reply(200, {ok: true, message: HOSTILE})); r.click("acct:copy"); await settle(); clean();
  assert.strictEqual(r.result("pr-account"), "Done: " + HOSTILE); assert.ok(r.dlg.asked.every((c) => typeof c.body === "string"), "a confirmation is given text, which the dialog sets as text");
  r.answer(() => reply(200, {ok: true, order: {symbol: HOSTILE, qty: 1, filled_avg_price: 1, fees: 0}, message: HOSTILE})); r.click("order:submit"); await settle(); clean();
  r.gets["/demo/api/lookup?ticker=SAMPLE-B"] = () => reply(400, {error: HOSTILE}); r.leave("symbol", "SAMPLE-B"); await settle(); clean();
  // what the person typed is put back as text too
  r.type("symbol", HOSTILE); r.type("size", HOSTILE); r.click("side:sell"); clean(); assert.strictEqual(r.field("symbol").value, HOSTILE);
});
check("every confirmation the page opens is the model's, has no typed word, says it is the practice account and ends with the practice sentence", async () => {
  const r = await mk().open(); r.dlg.answers.push(false, false, false, false, false);
  fill(r, {symbol: "SAMPLE-A", size: "500"}); r.click("order:submit"); await settle(); r.click("pos:SAMPLE-A:close"); await settle(); r.click("acct:copy"); await settle(); r.click("acct:reset"); await settle(); r.click("acct:reset-groww"); await settle();
  assert.strictEqual(r.dlg.asked.length, 5); assert.deepStrictEqual(r.sent(), []);
  for (const c of r.dlg.asked) { noTypedWord(c); assert.deepStrictEqual(c.rows[0], {label: "Account", value: "Practice account: practice money"}); assert.ok(!/Paper trading only/i.test(JSON.stringify(c))); }
  assert.deepStrictEqual(r.dlg.asked.map((c) => c.title), ["Place a paper buy?", "Close the whole position?", "Copy into practice account?", "Reset the practice account?", "Reset to my Groww portfolio?"]);
});

// ==== the Portfolio page: Live is as it was, Practice shows the practice account =============================================================================================
check("Live: the Portfolio page's markup for every fixture is byte for byte what it was before the practice sections were added, with or without the new dependencies", async () => {
  assert.deepStrictEqual(Object.keys(BASELINE), PF_FIXTURES);
  let made = 0;
  const practice = () => { made++; return Page.create({}); };
  assert.deepStrictEqual(await liveMarkup(dir), BASELINE, "no account dependency at all (how the page was made before)");
  assert.deepStrictEqual(await liveMarkup(dir, {account: () => "live", practice}), BASELINE, "the account says Live");
  for (const odd of [undefined, null, "Practice", "PRACTICE", "", 5, {}]) assert.deepStrictEqual((await liveMarkup(dir, {account: () => odd, practice}))["portfolio-live"], BASELINE["portfolio-live"], "anything but exactly practice is Live: " + String(odd));
  assert.strictEqual(made, 0, "and the practice sections are never made in Live");
  const live = pfRig(dir, "portfolio-live", {account: () => "live", practice}); await live.page.render(live.root); await settle();
  assert.ok(!/Live only|Practice/.test(live.root.textContent)); assert.ok(live.root.querySelector('[data-slot="pf-holdings"]') && live.root.querySelector('[data-slot="pf-import"]') && !live.root.querySelector('[data-slot="pf-practice"]'));
});
check("Practice: the Portfolio page draws the practice sections in place of the holdings group, and every section that still shows the real account says Live only", async () => {
  const p = mk(); let made = 0, left = 0;
  const practice = () => { made++; const page = Page.create(p.deps); return {render: (el) => page.render(el), leave: () => { left++; page.leave(); }}; };
  const r = pfRig(dir, "portfolio-live", {account: () => "practice", practice});
  await r.page.render(r.root); await settle();
  assert.strictEqual(made, 1);
  const slots = r.root.querySelectorAll("[data-slot]").map((s) => s.getAttribute("data-slot"));
  assert.deepStrictEqual(slots.slice(0, 7), ["pf-practice", "pr-stats", "pr-positions", "pr-order", "pr-waiting", "pr-sales", "pr-account"], "the practice account comes first");
  for (const gone of ["pf-line", "pf-tiles", "pf-realised", "pf-holdings", "pf-pl", "pf-stops", "pf-actions", "pf-import"]) assert.ok(!slots.includes(gone), gone + " is not drawn in Practice");
  assert.deepStrictEqual(slots.slice(7), ["pf-chart", "pf-allocation", "pf-news", "pf-returns", "pf-dividends", "pf-realised-card"]);
  const titles = r.root.querySelectorAll("section").map((s) => s.querySelector("h2").textContent);
  assert.deepStrictEqual(titles.slice(0, 6), ["Practice account", "Practice positions", "Place a paper order", "Waiting orders", "Sold by stop-loss", "Practice account actions"]);
  assert.strictEqual(titles.length, 12); for (const t of titles.slice(6)) assert.ok(t.endsWith(" · Live only"), t);
  const note = r.root.querySelector(".pf-liveonly"); assert.ok(note && note.textContent.startsWith("Live only: the sections below show your real Groww account, not practice money."));
  assert.ok(r.root.querySelector('[data-slot="pf-practice"]').textContent.includes("₹1,02,204.77"), "the practice account's own total");
  const html = r.root.innerHTML + slots.map((s) => r.root.querySelector('[data-slot="' + s + '"]').innerHTML).join("");
  assert.ok(!/Refresh from Groww|data-action=|data-import-file|data-sort-key/.test(html), "no Refresh from Groww, no report import, no holdings table");
  assert.ok(!r.calls.some((c) => /^candles|groww|importReport/.test(c)), "and nothing of them was asked: " + r.calls.join());
  assert.deepStrictEqual(p.calls, [{method: "GET", url: "/demo/api/state", body: undefined}], "the practice sections asked for the practice state alone");
  // a press inside the practice sections is the practice page's own; the Portfolio page does nothing with it
  const before = r.calls.length; p.answer("cancel_ok"); p.root = r.root;
  r.root.querySelectorAll("[data-fk]").find((e) => e.getAttribute("data-fk") === "wait:5a0bb5e2af").click(); await settle();
  assert.deepStrictEqual(p.sent(), [{method: "POST", url: "/demo/api/order/cancel", body: {id: "5a0bb5e2af"}}]); assert.strictEqual(r.calls.length, before);
  r.page.leave(); assert.strictEqual(left, 1, "leaving the Portfolio page leaves the practice sections");
  assert.strictEqual(p.shell.subs.length, 0);
  // the practice sections cannot be made: said in words, and the rest still draws
  const none = pfRig(dir, "portfolio-live", {account: () => "practice", practice: () => null}); await none.page.render(none.root); await settle();
  assert.ok(none.root.querySelector('[data-slot="pf-practice"]').textContent.includes("The practice account's sections could not be loaded."));
  const thrown = pfRig(dir, "portfolio-live", {account: () => "practice", practice: () => { throw new Error("x"); }}); await thrown.page.render(thrown.root); await settle();
  assert.ok(thrown.root.querySelector('[data-slot="pf-chart"]')); thrown.page.leave(); none.page.leave();
});
check("the shell: Portfolio is the one destination that draws the practice account itself, so the shell adds no not-built line there; there is no ninth destination", () => {
  assert.strictEqual(App.PRACTICE_VIEWS.portfolio, "mixed"); assert.strictEqual(App.practiceNotice("portfolio", "practice"), "");
  assert.deepStrictEqual(Object.keys(App.PRACTICE_VIEWS).filter((k) => App.PRACTICE_VIEWS[k] === "mixed"), ["overview", "portfolio", "deals", "research"], "task 7: the pages that draw practice figures and mark their own Live-only sections");
  assert.strictEqual(App.DESTINATIONS.length, 8); assert.ok(!App.DESTINATIONS.some((d) => /practice/i.test(d.id)));
  assert.deepStrictEqual(Object.keys(Page).sort(), ["SLOTS", "create", "make", "orders"]); assert.strictEqual(Page.make(), null, "outside a browser nothing is made"); assert.strictEqual(Page.orders(), null, "nor its order path");
});

// ==== last: every request of every check above =======================================================================================================================================
check("no check above made a request to a Live address: every request went to the practice side, and every send was one of the nine", () => {
  const NINE = ["/api/order", "/api/order/cancel", "/api/close", "/api/stop", "/api/practice/sell-preview", "/api/practice/sell", "/api/practice/copy-groww", "/api/practice/reset-to-groww", "/api/reset"];
  assert.ok(ALL_CALLS.length > 150, "the checks above made " + ALL_CALLS.length + " requests");
  for (const c of ALL_CALLS) assert.ok(c.url.startsWith("/demo/api/"), c.method + " " + c.url);
  const sent = ALL_CALLS.filter((c) => c.method !== "GET");
  assert.ok(sent.every((c) => c.method === "POST")); assert.deepStrictEqual(Array.from(new Set(sent.map((c) => c.url))).sort(), NINE.map((p) => "/demo" + p).sort(), "each of the nine was sent by some check, and nothing else");
  assert.deepStrictEqual(Array.from(new Set(ALL_CALLS.filter((c) => c.method === "GET").map((c) => c.url.split("?")[0]))).sort(), ["/demo/api/lookup", "/demo/api/size", "/demo/api/state"]);
});

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
