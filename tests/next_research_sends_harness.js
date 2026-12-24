// Drives what stage 9b, part 2 added to the pages (tasks 5 to 8) under Node: Dismiss and Restore and the paper order on a recommendation card (pages/research.js), the hand-offs
// that fill the practice order form (pages/practice.js, pages/research-stock.js) and the position size and trade cost (pages/research-tools.js). The real pages, models,
// services and shell client, over the small document model (tests/next_screener_dom.js) and a fake `fetch` that records every request. Fixtures are the engine's own answers
// (tests/fixtures/next/research-sends.json, practice-state.json, practice-answers.json). Invented names only; no network, no real clock.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_research.py.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const {createDom} = require("./next_screener_dom.js");
const CTX = require("./next_context_rigs.js");
const Format = require(path.join(dir, "components", "format.js"));
Format.requireClock(true);
const ApiClient = require(path.join(dir, "services", "api-client.js"));
const ResearchService = require(path.join(dir, "services", "research-service.js"));
const PracticeService = require(path.join(dir, "services", "practice-service.js"));
const R = require(path.join(dir, "pages", "research-model.js"));
const T = require(path.join(dir, "pages", "tools-model.js"));
const StockM = require(path.join(dir, "pages", "stock-model.js"));
const PM = require(path.join(dir, "pages", "practice-model.js"));
const PracticePage = require(path.join(dir, "pages", "practice.js"));
const Address = require(path.join(dir, "state", "address.js"));
const App = require(path.join(dir, "app.js"));

const failures = []; let n = 0;
const pending = [];
function check(name, fn) { n++; pending.push({name, fn}); }
const LIMIT_MS = 5000;
let finished = false;
process.on("unhandledRejection", (e) => { failures.push("a promise was rejected: " + (e && e.message || JSON.stringify(e))); });
process.on("exit", () => { if (!finished) { failures.push("harness stopped before every check finished (a check never settled)"); console.log(JSON.stringify({n, failures})); process.exitCode = 1; } });
function withLimit(p) {
  let timer;
  const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("did not finish within " + LIMIT_MS + " ms")), LIMIT_MS); });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}

const FX = path.join(__dirname, "fixtures", "next");
const fx = (name) => JSON.parse(fs.readFileSync(path.join(FX, name + ".json"), "utf8"));
const SENDS = fx("research-sends"), PSTATE = fx("practice-state"), PANS = fx("practice-answers");
const clone = (v) => JSON.parse(JSON.stringify(v));
const NOW = CTX.NOW;
const HOSTILE = '<img src=x onerror=alert(1)> "quoted" & <b>bold</b>';
const SENTENCE = "Practice account only; Groww is never touched.";
const settle = CTX.settle;
function deferred() { let res, rej; const p = new Promise((a, b) => { res = a; rej = b; }); return {p, res, rej}; }
const reply = (status, body) => ({ok: status >= 200 && status < 300, status, text: async () => (typeof body === "string" ? body : JSON.stringify(body))});
// a fixture answer as the engine sent it over HTTP: an answer is 200 and its JSON; a refusal is its status, {"error": its words} and the flags it sent beside them
function wire(a) {
  if (!a.__error) return reply(200, a);
  const body = Object.assign({}, a.__error, {error: a.__error.message}); delete body.status; delete body.message;
  return reply(a.__error.status, body);
}
const ALL_CALLS = [];   // every request any check made, for the last check
const rupees = (text) => text.match(/₹[\d,]+(?:\.\d+)?/g) || [];

// One AI research page with everything part 2 hands it, as the browser wires it: the real research and practice services over the real client and one fake `fetch`; the
// shell's shared read of the Live state (and its fresh read); the shell's second shared read for the practice state; the practice sections' own order path.
// o: {account: "live" | "practice", state: the Live state (default the fixture's), practice: the practice state (default the fixture's "full"), timeoutMs, without: [names of deps left out]}
function rig(o) {
  o = o || {};
  const calls = [], posts = [], gets = {};
  const live = {state: clone(o.state || SENDS.state), status: 200, gate: null, reads: 0};
  const prac = {state: clone(o.practice || PSTATE.full), status: 200};
  const fetch = (url, init) => {
    const rec = {method: init.method, url, body: init.body === undefined ? undefined : JSON.parse(init.body)};
    calls.push(rec); ALL_CALLS.push(rec);
    if (calls.length > 400) { failures.push("runaway requests: one page made more than 400 (the last: " + rec.method + " " + url + ")"); finished = true; console.log(JSON.stringify({n, failures})); process.exit(1); }
    if (init.method === "GET") {
      if (url === "/api/state") { live.reads++; const now = reply(live.status, live.status === 200 ? live.state : {error: "the state could not be read"}); return live.gate ? live.gate.p.then(() => now) : Promise.resolve(now); }
      if (url === "/demo/api/state") return Promise.resolve(reply(prac.status, prac.status === 200 ? prac.state : {error: "the practice account could not be read"}));
      return Promise.resolve(gets[url] ? gets[url](rec) : reply(404, {error: "not found"}));
    }
    const next = posts.shift();
    return Promise.resolve(next ? next(rec) : reply(500, {error: "the test queued no answer"}));
  };
  const Api = ApiClient.create(Object.assign({fetch}, o.timeoutMs ? {timeoutMs: o.timeoutMs} : {})), RS = ResearchService.create(Api), PS = PracticeService.create(Api);
  const env = {account: o.account || "live", t: NOW};
  const shared = App.makeSharedState({load: () => Api.get("/api/state"), now: () => env.t});
  const ps = App.makePracticeState({load: () => PS.state(), now: () => env.t, account: () => env.account});
  const shell = {view: {halted: false, known: true}, subs: []};
  const dlg = {asked: [], answers: [], gate: null, cancelled: 0};
  const paperDeps = {Practice: PS, Model: PM, now: () => NOW, readPractice: (opts) => ps.read(opts), shellView: () => shell.view,
    onShellView: (f) => { shell.subs.push(f); return () => { shell.subs = shell.subs.filter((x) => x !== f); }; },
    ask: (conf) => { dlg.asked.push(conf); if (dlg.gate) return dlg.gate.p; return Promise.resolve(dlg.answers.length ? dlg.answers.shift() : true); },
    cancelAsk: () => { dlg.cancelled++; }};
  const drawers = [];
  const extra = {
    Market: {state: () => shared.read({maxAgeMs: 60000}).then((r) => (r.ok === true ? r.data : Promise.reject({status: r.status, message: r.message}))), approvals: () => Promise.resolve({on: false})},
    account: () => env.account, practiceLookup: (t) => PS.lookup(t), practiceSize: (t) => PS.size(t),
    freshState: () => shared.read({fresh: true}), practiceState: () => ps.read({maxAgeMs: 60000}),
    paper: () => PracticePage.create(paperDeps).orders, Tools: T,
    researchMore: {dismiss: RS.dismiss, restore: RS.restore, size: RS.size, costs: RS.costs}};
  for (const name of o.without || []) { if (name === "sends") delete extra.researchMore.dismiss; else delete extra[name]; }
  const r = CTX.researchRig(dir, "full", extra);
  // a drawer that keeps what it was given, in the same document (the page finds its root there)
  r.deps.Drawer.open = (opts) => { const host = r.dom.doc.createElement("div"); host.innerHTML = opts.html; r.dom.doc.body.appendChild(host); drawers.push({opts, host}); return {close() { host.remove(); if (opts.onClose) opts.onClose(); }}; };
  Object.assign(r, {http: calls, posts, gets, live, prac, env, shell, dlg, drawers, shared, RS, PS});
  r.slot = (name) => r.root.querySelector('[data-slot="' + name + '"]');
  r.sent = () => calls.filter((c) => c.method === "POST");
  r.reads = (url) => calls.filter((c) => c.method === "GET" && c.url === url).length;
  r.answer = (...fns) => { fns.forEach((f) => posts.push(typeof f === "function" ? f : () => wire(f))); };
  r.sendButtons = () => r.root.querySelectorAll("button[data-rs-send]");
  r.sendBtn = (kind, index) => r.sendButtons().find((b) => b.getAttribute("data-rs-send") === kind && b.getAttribute("data-index") === String(index)) || null;
  r.paperButtons = () => r.root.querySelectorAll("button[data-rs-paper]");
  r.paperBtn = (index) => r.paperButtons().find((b) => b.getAttribute("data-rs-paper") === String(index)) || null;
  r.result = () => { const p = r.slot("rs-recs").querySelector(".rs-result"); return p ? p.textContent : null; };
  r.cards = () => r.slot("rs-recs").querySelectorAll(".rs-card");
  r.shellPaint = (v) => { if (v) shell.view = v; shell.subs.slice().forEach((f) => f()); };
  r.open = async () => { await r.page.render(r.root); await settle(); return r; };
  r.box = (role) => r.root.querySelector('[data-role="' + role + '"]');
  r.act = (name) => r.root.querySelector('button[data-action="' + name + '"]');
  r.out = (name) => r.slot(name).textContent;
  return r;
}
// the engine's side of a dismiss or a restore: the answer, and the state that is read afterwards
const serve = (r, answer, after) => (rec) => { if (after) r.live.state = clone(after); return wire(answer); };
const noDemo = (r) => assert.deepStrictEqual(r.http.filter((c) => c.url.indexOf("/demo") === 0), [], "nothing was asked of the practice side");
const noLiveSend = (r) => assert.deepStrictEqual(r.sent().filter((c) => c.url.indexOf("/demo") !== 0), [], "nothing was sent to a Live address");

// ==== task 5: Dismiss and Restore ==========================================================================================================================
check("dismiss, Live: every open card has one Dismiss and every dismissed row one Restore; nothing else is new on a card, and drawing the page sends nothing", async () => {
  const r = await rig().open();
  assert.deepStrictEqual(r.sendButtons().map((b) => b.getAttribute("data-rs-send") + " " + b.getAttribute("data-index")), ["dismiss 5", "dismiss 3", "dismiss 2", "dismiss 1", "dismiss 0", "restore 4"]);
  assert.strictEqual(r.sendBtn("dismiss", 0).textContent, "Dismiss SAMPLE-A"); assert.strictEqual(r.sendBtn("restore", 4).textContent, "Restore SAMPLE-E");
  assert.ok(r.sendButtons().every((b) => !b.disabled && b.getAttribute("type") === "button" && /\bov-button\b/.test(b.className)), "each is a real button of the shell's 44 px kind");
  assert.strictEqual(r.paperButtons().length, 0, "no order button of any kind in Live");
  assert.ok(!/Paper buy|Paper sell|Buy now|Execute|Paper trading only/.test(r.root.textContent));
  assert.strictEqual(r.root.querySelector(".rs-lead").textContent, "A recommendation is Claude's view, not an order. Nothing on this page places an order.");
  const fold = r.slot("rs-recs").querySelector('[data-fold="dismissed"]');
  assert.ok(fold.textContent.includes("Dismissed (1)") && fold.textContent.includes(R.RESTORE_NOTE) && !r.root.textContent.includes(R.DISMISSED_NOTE), "the old line that the buttons live elsewhere is gone");
  assert.ok(!r.root.textContent.includes(R.SHARED_NOTE), "the shared-list line is the Practice view's");
  assert.strictEqual(r.result(), "");
  assert.deepStrictEqual(r.sent(), []); noDemo(r); assert.strictEqual(r.reads("/api/state"), 1, "one read of the state for the whole page");
  r.page.leave();
});
check("dismiss: a press reads the state afresh, sends the one request once, reads the list again and shows the card in the Dismissed list with Restore beside it", async () => {
  const r = await rig().open();
  r.answer(serve(r, SENDS.dismiss_ok, SENDS.state_dismissed));
  r.sendBtn("dismiss", 1).click(); await settle();
  assert.deepStrictEqual(r.http.slice(1), [{method: "GET", url: "/api/state", body: undefined}, {method: "POST", url: "/api/dismiss", body: {index: 1}}, {method: "GET", url: "/api/state", body: undefined}]);
  assert.strictEqual(r.result(), "Dismissed."); assert.strictEqual(r.slot("rs-recs").querySelector(".rs-result").getAttribute("data-kind"), "dismissed");
  assert.deepStrictEqual(r.sendButtons().map((b) => b.getAttribute("data-rs-send") + " " + b.getAttribute("data-index")), ["dismiss 5", "dismiss 3", "dismiss 2", "dismiss 0", "restore 4", "restore 1"]);
  const fold = r.slot("rs-recs").querySelector('[data-fold="dismissed"]');
  assert.ok(fold.hasAttribute("open") && fold.textContent.includes("Dismissed (2)"), "the undo is in view");
  assert.strictEqual(r.dom.doc.activeElement, r.sendBtn("restore", 1), "and the focus is on it");
  // nothing is sent again: not by the page's regular read, not by its timer
  r.timers.filter((t) => t.on && !t.once).forEach((t) => t.f()); await settle();
  assert.strictEqual(r.sent().length, 1); noDemo(r);
  // Restore is the same path, and brings it back
  r.answer(serve(r, SENDS.restore_ok, SENDS.state_restored));
  r.sendBtn("restore", 1).click(); await settle();
  assert.deepStrictEqual(r.sent().map((c) => [c.url, c.body]), [["/api/dismiss", {index: 1}], ["/api/restore", {index: 1}]]);
  assert.strictEqual(r.result(), "Restored."); assert.ok(r.sendBtn("dismiss", 1) && !r.sendBtn("restore", 1));
  assert.strictEqual(r.dom.doc.activeElement, r.sendBtn("dismiss", 1));
  r.page.leave();
});
check("dismiss: when the list moved between the drawing and the press nothing is sent, the fresh list is drawn and the page says so", async () => {
  // one more recommendation arrived and the engine cut its list: the same number now names another recommendation (the hazard recorded by the engine test)
  const moved = clone(SENDS.state); moved.recommendations.forEach((x) => { x.index += 1; });
  moved.recommendations = moved.recommendations.filter((x) => x.index <= 5);
  moved.recommendations.push({at: "2026-11-30T04:00:00+00:00", action: "buy", ticker: "SAMPLE-G", headline: "An older call", rationale: "An invented reason.", confidence: "low", suggested_notional_usd: 0.0, currency: "INR", investor: "", index: 0});
  const r = await rig().open();
  assert.strictEqual(r.sendBtn("dismiss", 1).textContent, "Dismiss SAMPLE-D");
  r.live.state = moved;
  r.sendBtn("dismiss", 1).click(); await settle();
  assert.deepStrictEqual(r.sent(), [], "the wrong recommendation was not dismissed");
  assert.strictEqual(r.result(), "The list changed. It has been read again."); assert.strictEqual(r.reads("/api/state"), 2, "the one fresh read, and no other");
  assert.strictEqual(r.sendBtn("dismiss", 1).textContent, "Dismiss SAMPLE-A", "the list on screen is the fresh one: number 1 is another stock now");
  // the same stock at the same number but made at another time is another recommendation too; so is one that was dismissed meanwhile
  for (const change of [(x) => { x.at = "2026-12-02T04:00:01+00:00"; }, (x) => { x.dismissed = true; }, (x) => { x.ticker = "SAMPLE-D "; }]) {
    const q = await rig().open(), st = clone(SENDS.state); change(st.recommendations.find((x) => x.index === 1)); q.live.state = st;
    q.sendBtn("dismiss", 1).click(); await settle();
    assert.deepStrictEqual(q.sent(), []); assert.strictEqual(q.result(), "The list changed. It has been read again."); q.page.leave();
  }
  r.page.leave();
});
check("dismiss: the engine's 'not ok' reads 'Not changed: the list had moved.', a refusal is its own words, and the list is read again each time; nothing is sent twice", async () => {
  const r = await rig().open();
  r.answer(serve(r, SENDS.dismiss_bad_index));
  r.sendBtn("dismiss", 0).click(); await settle();
  assert.strictEqual(r.result(), "Not changed: the list had moved."); assert.strictEqual(r.sent().length, 1); assert.strictEqual(r.reads("/api/state"), 3, "before the send and after it");
  assert.ok(r.sendBtn("dismiss", 0), "the card is still open");
  r.answer(() => reply(400, {error: HOSTILE}));
  r.sendBtn("dismiss", 0).click(); await settle();
  assert.strictEqual(r.result(), "Refused: " + HOSTILE); assert.strictEqual(r.slot("rs-recs").querySelector(".rs-result").querySelectorAll("img, b").length, 0, "the engine's words are text");
  assert.strictEqual(r.sent().length, 2); assert.strictEqual(r.reads("/api/state"), 5);
  r.page.leave();
});
check("dismiss: a send with no answer reads 'Not known: the list is being read again.', the list is read again and the send is never repeated", async () => {
  for (const how of ["no answer", "timeout", "500", "not JSON"]) {
    const r = await rig(how === "timeout" ? {timeoutMs: 30} : {}).open();
    r.answer(how === "no answer" ? () => Promise.reject(new Error("connection reset")) : how === "timeout" ? () => new Promise(() => {}) : how === "500" ? () => reply(500, {error: "boom"}) : () => reply(200, "<html>"));
    r.sendBtn("dismiss", 1).click(); await settle(); if (how === "timeout") { await new Promise((res) => setTimeout(res, 80)); await settle(); }
    assert.strictEqual(r.result(), "Not known: the list is being read again.", how);
    assert.strictEqual(r.sent().length, 1, how); assert.strictEqual(r.reads("/api/state"), 3, how + ": read again once");
    r.timers.filter((t) => t.on && !t.once).forEach((t) => t.f()); await settle();
    assert.strictEqual(r.sent().length, 1, how + ": never sent again"); assert.ok(!/try again|retry|send again/i.test(r.slot("rs-recs").textContent), how + ": nothing offers to repeat it");
    assert.ok(r.sendButtons().every((b) => !b.disabled), how + ": the buttons are back");
    r.page.leave();
  }
});
check("dismiss: when the fresh read fails nothing is sent and the page says so", async () => {
  const r = await rig().open();
  r.live.status = 500;
  r.sendBtn("dismiss", 1).click(); await settle();
  assert.deepStrictEqual(r.sent(), []); assert.strictEqual(r.result(), "Nothing was sent: the list could not be read just now.");
  assert.ok(r.sendBtn("dismiss", 1) && !r.sendBtn("dismiss", 1).disabled);
  r.page.leave();
});
check("dismiss: one request at a time. While one is out every Dismiss and Restore is off, a forced press sends nothing, and the pressed one says what it is doing", async () => {
  const r = await rig().open(), gate = deferred();
  r.answer(() => gate.p.then(() => wire(SENDS.dismiss_ok)));
  r.sendBtn("dismiss", 1).click(); await settle();
  assert.strictEqual(r.sent().length, 1);
  assert.ok(r.sendButtons().length === 6 && r.sendButtons().every((b) => b.disabled), "all off while it is out");
  assert.strictEqual(r.sendBtn("dismiss", 1).textContent, "Dismissing…");
  for (const b of r.sendButtons()) b.fire("click");   // presses that ignore the disabled mark, as a script could make
  await settle();
  assert.strictEqual(r.sent().length, 1, "still the one request"); assert.strictEqual(r.reads("/api/state"), 2, "and no second fresh read");
  r.live.state = clone(SENDS.state_dismissed); gate.res(); await settle();
  assert.strictEqual(r.result(), "Dismissed."); assert.ok(r.sendButtons().every((b) => !b.disabled));
  // the same while the list is still being read before the send
  r.live.gate = deferred();
  r.sendBtn("dismiss", 0).click(); await settle();
  assert.ok(r.sendButtons().every((b) => b.disabled)); r.sendBtn("dismiss", 2).fire("click"); await settle();
  r.answer(serve(r, SENDS.dismiss_ok)); r.live.gate.res(); r.live.gate = null; await settle();
  assert.deepStrictEqual(r.sent().map((c) => c.body), [{index: 1}, {index: 0}], "the press made while the read was out sent nothing");
  r.page.leave();
});
check("dismiss: a page left while the list is being read sends nothing; one left after the send draws nothing, and the page shown next has its buttons back", async () => {
  const r = await rig().open();
  r.live.gate = deferred();
  r.sendBtn("dismiss", 1).click(); await settle();
  r.page.leave(); r.live.gate.res(); r.live.gate = null; await settle();
  assert.deepStrictEqual(r.sent(), [], "left before the send: nothing went out");
  await r.open(); assert.ok(r.sendButtons().every((b) => !b.disabled), "the mark did not stay behind");
  const gate = deferred(), before = r.root.innerHTML;
  r.answer(() => gate.p.then(() => wire(SENDS.dismiss_ok)));
  r.sendBtn("dismiss", 1).click(); await settle(); assert.strictEqual(r.sent().length, 1);
  r.page.leave(); const left = r.root.innerHTML; assert.ok(left !== "" && before !== "");
  // the page is drawn again while the request is still out: its buttons are off and it says why
  await r.open();
  assert.ok(r.sendButtons().every((b) => b.disabled)); assert.ok(r.slot("rs-recs").textContent.includes(R.SEND_BUSY));
  r.sendBtn("dismiss", 0).fire("click"); await settle(); assert.strictEqual(r.sent().length, 1);
  r.live.state = clone(SENDS.state_dismissed); gate.res(); await settle();
  assert.ok(r.sendButtons().every((b) => !b.disabled), "the answer came: the buttons are back"); assert.ok(!r.slot("rs-recs").textContent.includes(R.SEND_BUSY));
  assert.ok(r.sendBtn("restore", 1), "and the list was read again"); assert.strictEqual(r.sent().length, 1);
  r.page.leave();
});
check("dismiss: a press made by a script for a card that is not drawn, a wrong kind or a number that is not one sends nothing and reads nothing", async () => {
  const r = await rig().open(), host = r.slot("rs-recs").querySelector(".rs-cards");
  const forged = (kind, index) => { const b = r.dom.doc.createElement("button"); b.setAttribute("data-rs-send", kind); b.setAttribute("data-index", index); host.appendChild(b); b.fire("click"); };
  for (const [kind, index] of [["dismiss", "99"], ["dismiss", "4"], ["restore", "1"], ["dismiss", "1.5"], ["dismiss", "-1"], ["dismiss", "x"], ["dismiss", ""], ["erase", "1"]]) forged(kind, index);
  await settle();
  assert.deepStrictEqual(r.sent(), []); assert.strictEqual(r.reads("/api/state"), 1);
  r.page.leave();
  // with no way to send handed in, no button is drawn and a forged press does nothing
  for (const without of [["sends"], ["freshState"]]) {
    const q = await rig({without}).open();
    assert.strictEqual(q.sendButtons().length, 0, without[0]);
    const b = q.dom.doc.createElement("button"); b.setAttribute("data-rs-send", "dismiss"); b.setAttribute("data-index", "1"); q.slot("rs-recs").appendChild(b); b.fire("click"); await settle();
    assert.deepStrictEqual(q.sent(), []); q.page.leave();
  }
});
check("dismiss, Practice: the same buttons, sent to the same Live address, and each open card says the list is shared", async () => {
  const r = await rig({account: "practice"}).open();
  assert.strictEqual(r.sendButtons().length, 6);
  const open = r.cards().filter((c) => c.querySelector('button[data-rs-send="dismiss"]'));
  assert.strictEqual(open.length, 5); assert.ok(open.every((c) => c.querySelector(".rs-card-acts").textContent.includes("Hides it in Live and Practice.")));
  assert.ok(!r.sendBtn("restore", 4).closest(".rs-card").textContent.includes("Hides it"), "a Restore hides nothing");
  r.answer(serve(r, SENDS.dismiss_ok, SENDS.state_dismissed));
  r.sendBtn("dismiss", 1).click(); await settle();
  assert.deepStrictEqual(r.sent(), [{method: "POST", url: "/api/dismiss", body: {index: 1}}], "the list is one file: the send goes to the Live address, never under the practice prefix");
  assert.strictEqual(r.result(), "Dismissed."); r.page.leave();
});
check("dismiss: hostile text from the engine is text on the card and in its button, never markup", async () => {
  const st = clone(SENDS.state); st.recommendations[0].ticker = HOSTILE; st.recommendations[0].headline = HOSTILE;
  const r = await rig({state: st}).open();
  assert.strictEqual(r.slot("rs-recs").querySelectorAll("img, b").length, 0);
  assert.strictEqual(r.sendBtn("dismiss", 5).textContent, "Dismiss " + HOSTILE);
  r.page.leave();
});

// ==== task 6: the paper order of a card =====================================================================================================================
const PAPER = ["Paper buy " + Format.inr(25000) + " SAMPLE-A", "Paper sell " + Format.inr(15000) + " SAMPLE-D"];
check("paper, Practice: a buy or sell call with a suggested amount that is not dismissed has one paper button, with the engine's own amount; no other card has one", async () => {
  const r = await rig({account: "practice"}).open();
  assert.deepStrictEqual(r.paperButtons().map((b) => b.getAttribute("data-rs-paper")), ["1", "0"]);
  assert.deepStrictEqual([r.paperBtn(0).textContent, r.paperBtn(1).textContent], PAPER);
  assert.ok(r.paperButtons().every((b) => !b.disabled && /\bov-button\b/.test(b.className)));
  assert.strictEqual(r.root.querySelector(".rs-lead").textContent, "A recommendation is Claude's view, not an order. Nothing on this page places a real order. " + R.PAPER_NOTE);
  assert.deepStrictEqual(r.http.map((c) => c.method + " " + c.url).sort(), ["GET /api/state", "GET /demo/api/state"], "drawing reads the two states and sends nothing");
  assert.deepStrictEqual(r.dlg.asked, []);
  r.page.leave();
});
check("paper: no button in Live (and the practice side is not even asked), none when the practice state is not a paper account's, and none without the order path", async () => {
  const l = await rig({account: "live"}).open();
  assert.strictEqual(l.paperButtons().length, 0); noDemo(l);
  // a press made by a script in Live does nothing: there is no order path there at all
  const b = l.dom.doc.createElement("button"); b.setAttribute("data-rs-paper", "0"); l.slot("rs-recs").querySelector(".rs-cards").appendChild(b); b.fire("click"); await settle();
  assert.deepStrictEqual(l.sent(), []); assert.deepStrictEqual(l.dlg.asked, []); noDemo(l); l.page.leave();
  const odd = [(s) => { s.account.paper = false; }, (s) => { s.settings.broker = "another-broker"; }, (s) => { s.page = "live"; }, (s) => { delete s.account; }];
  for (const change of odd) {
    const st = clone(PSTATE.full); change(st);
    const p = await rig({account: "practice", practice: st}).open();
    assert.strictEqual(p.paperButtons().length, 0); assert.strictEqual(p.root.querySelector(".rs-lead").textContent, "A recommendation is Claude's view, not an order. Nothing on this page places an order.");
    p.page.leave();
  }
  const f = rig({account: "practice"}); f.prac.status = 500; await f.open();
  assert.strictEqual(f.paperButtons().length, 0, "the practice state could not be read: no button"); f.page.leave();
  for (const without of [["paper"], ["practiceState"]]) { const q = await rig({account: "practice", without}).open(); assert.strictEqual(q.paperButtons().length, 0, without[0]); q.page.leave(); }
});
check("paper: a press opens the practice confirmation; only its Confirm sends, once, the model's own body to the practice order address; the result is the practice outcome", async () => {
  const r = await rig({account: "practice"}).open();
  r.dlg.answers.push(false);
  r.paperBtn(0).click(); await settle();
  assert.strictEqual(r.dlg.asked.length, 1); assert.deepStrictEqual(r.sent(), [], "the confirmation was declined: nothing was sent");
  const conf = r.dlg.asked[0];
  assert.strictEqual(conf.title, "Place a paper buy?"); assert.ok(conf.body.endsWith(SENTENCE), conf.body); assert.strictEqual(conf.typed, undefined);
  assert.strictEqual(conf.body, "Paper buy SAMPLE-A for " + Format.inr(25000) + " at the market price? " + SENTENCE);
  r.answer(PANS.order_filled_amount);
  r.paperBtn(0).click(); await settle();
  assert.deepStrictEqual(r.sent(), [{method: "POST", url: "/demo/api/order", body: {symbol: "SAMPLE-A", side: "buy", notional: 25000}}]);
  const o = PANS.order_filled_amount.order;
  assert.strictEqual(r.result(), "Done: Filled " + Format.number(o.qty) + " " + o.symbol + " @ " + Format.inr(o.filled_avg_price) + ", charges " + Format.inr(o.fees));
  noLiveSend(r);
  // a sell is the same path with the sell words
  r.answer(PANS.order_sell_not_held);
  r.paperBtn(1).click(); await settle();
  assert.strictEqual(r.dlg.asked[2].title, "Place a paper sell?"); assert.ok(r.dlg.asked[2].body.endsWith(SENTENCE));
  assert.deepStrictEqual(r.sent()[1], {method: "POST", url: "/demo/api/order", body: {symbol: "SAMPLE-D", side: "sell", notional: 15000}});
  assert.strictEqual(r.result(), "Refused: " + PANS.order_sell_not_held.__error.message, "the engine's refusal, in its own words");
  assert.strictEqual(r.sent().length, 2); noLiveSend(r);
  r.page.leave();
});
check("paper: a buy the filters hold back opens the engine's second question; only its Confirm sends once more, with the override; declined, it says not placed", async () => {
  const r = await rig({account: "practice"}).open();
  r.answer(PANS.order_filter_warning, PANS.order_filter_override);
  r.paperBtn(0).click(); await settle();
  assert.strictEqual(r.dlg.asked.length, 2); assert.ok(r.dlg.asked[1].body.includes(PANS.order_filter_warning.__error.message) && r.dlg.asked[1].body.endsWith(SENTENCE));
  assert.deepStrictEqual(r.sent().map((c) => c.body), [{symbol: "SAMPLE-A", side: "buy", notional: 25000}, {symbol: "SAMPLE-A", side: "buy", notional: 25000, override_filters: true}]);
  assert.ok(r.result().startsWith("Done: Filled "));
  r.page.leave();
  const d = await rig({account: "practice"}).open();
  d.dlg.answers.push(true, false); d.answer(PANS.order_filter_warning);
  d.paperBtn(0).click(); await settle();
  assert.strictEqual(d.sent().length, 1, "the second question was declined: no second send"); assert.ok(d.result().startsWith("Not placed: "));
  d.page.leave();
});
check("paper: one send at a time, never repeated. While it is out the paper buttons and Dismiss are off; an answer that does not come reads Not known", async () => {
  const r = await rig({account: "practice"}).open(), gate = deferred();
  r.answer(() => gate.p.then(() => reply(500, {error: "boom"})));
  r.paperBtn(0).click(); await settle();
  assert.strictEqual(r.sent().length, 1); assert.strictEqual(r.paperBtn(0).textContent, "Sending…");
  assert.ok(r.paperButtons().every((b) => b.disabled) && r.sendButtons().every((b) => b.disabled), "everything that sends is off");
  r.paperBtn(1).fire("click"); r.paperBtn(0).fire("click"); r.sendBtn("dismiss", 0).fire("click"); await settle();
  assert.strictEqual(r.sent().length, 1); assert.strictEqual(r.dlg.asked.length, 1, "no second confirmation either");
  gate.res(); await settle();
  assert.strictEqual(r.result(), "Not known: check the practice portfolio"); assert.strictEqual(r.sent().length, 1);
  r.timers.filter((t) => t.on && !t.once).forEach((t) => t.f()); await settle();
  assert.strictEqual(r.sent().length, 1, "never sent again"); assert.ok(r.paperButtons().every((b) => !b.disabled));
  // while a confirmation is open the page is locked as well
  r.dlg.gate = deferred();
  r.paperBtn(0).click(); await settle();
  r.paperBtn(1).fire("click"); r.sendBtn("dismiss", 0).fire("click"); await settle();
  assert.strictEqual(r.dlg.asked.length, 2, "one confirmation at a time"); assert.strictEqual(r.sent().length, 1);
  // leaving with the confirmation open closes it and sends nothing
  r.page.leave(); assert.strictEqual(r.dlg.cancelled, 1); r.dlg.gate.res(true); await settle(); assert.strictEqual(r.sent().length, 1);
});
check("paper: while trading is stopped the paper buttons are off with the reason in words, a forced press asks and sends nothing, and Dismiss still works", async () => {
  const r = rig({account: "practice"}); r.shell.view = {halted: true, known: true}; await r.open();
  assert.ok(r.paperButtons().length === 2 && r.paperButtons().every((b) => b.disabled));
  assert.ok(r.slot("rs-recs").textContent.includes(R.PAPER_STOPPED));
  r.paperBtn(0).fire("click"); await settle();
  assert.deepStrictEqual(r.dlg.asked, []); assert.deepStrictEqual(r.sent(), []);
  assert.ok(r.sendButtons().every((b) => !b.disabled), "the engine does not refuse a dismiss while stopped");
  // the stop is released: the header paints again and the buttons follow
  r.shellPaint({halted: false, known: true}); await settle();
  assert.ok(r.paperButtons().every((b) => !b.disabled) && !r.slot("rs-recs").textContent.includes(R.PAPER_STOPPED));
  // and the engine's own refusal while stopped is shown in its words
  r.answer(PANS.halted_order); r.paperBtn(0).click(); await settle();
  assert.strictEqual(r.result(), "Refused: " + PANS.halted_order.__error.message);
  r.page.leave();
});

// ==== task 7: the hand-offs =================================================================================================================================
// The practice sections with an address of their own, as the browser hands it to them.
function pr(hash) {
  const calls = [], writes = [], loc = {hash};
  const fetch = (url, init) => { const rec = {method: init.method, url}; calls.push(rec); ALL_CALLS.push(rec); return Promise.resolve(init.method === "GET" && url === "/demo/api/state" ? reply(200, PSTATE.full) : reply(404, {error: "not found"})); };
  const Service = PracticeService.create(ApiClient.create({fetch}));
  const ps = App.makePracticeState({load: () => Service.state(), now: () => NOW, account: () => "practice"});
  Address.keep({account: "practice"});   // what the shell does while Practice is in the address
  const deps = {Practice: Service, Model: PM, now: () => NOW, readPractice: (opts) => ps.read(opts), shellView: () => ({halted: false, known: true}), onShellView: () => () => {},
    ask: () => Promise.resolve(false), cancelAsk: () => {}, address: () => loc.hash,
    setAddress: (params) => Address.replace("portfolio", params, {replaceState: (a, b, url) => { writes.push(url); loc.hash = url; }})};
  const dom = createDom(), root = dom.doc.createElement("div"); dom.doc.body.appendChild(root);
  const page = PracticePage.create(deps);
  const v = {calls, writes, loc, root, page, dom, deps};
  v.field = (name) => root.querySelectorAll("[data-pr-field]").find((e) => e.getAttribute("data-pr-field") === name) || null;
  v.pressed = (group) => root.querySelectorAll("button[data-pr-act]").filter((b) => b.getAttribute("data-pr-act") === group && b.getAttribute("aria-pressed") === "true").map((b) => b.getAttribute("data-v"));
  v.note = () => { const p = root.querySelector("[data-pr-filled]"); return p ? p.textContent : null; };
  v.open = async () => { await page.render(root); await settle(); return v; };
  return v;
}
check("hand-off: the address fills the practice order form once, the parameters leave the address, the cursor is in the size box, and nothing is asked or sent", async () => {
  const v = await pr("#portfolio?account=practice&buy=SAMPLE-A&shares=40").open();
  assert.strictEqual(v.field("symbol").value, "SAMPLE-A"); assert.deepStrictEqual(v.pressed("side"), ["buy"]); assert.deepStrictEqual(v.pressed("mode"), ["shares"]); assert.strictEqual(v.field("size").value, "40");
  assert.strictEqual(v.note(), "Form filled for SAMPLE-A. Nothing is sent until you press Place paper buy and confirm.");
  assert.deepStrictEqual(v.writes, ["#portfolio?account=practice"], "written once: the account stays, the hand-off is gone"); assert.strictEqual(v.loc.hash, "#portfolio?account=practice");
  assert.strictEqual(v.dom.doc.activeElement, v.field("size"), "the cursor is in the shares box");
  assert.deepStrictEqual(v.calls, [{method: "GET", url: "/demo/api/state"}], "the account's own read, and nothing else: no look-up, no size, no order");
  // a refresh (the page drawn again from the address as it is now) fills nothing
  v.page.leave(); await v.open();
  assert.strictEqual(v.field("symbol").value, ""); assert.strictEqual(v.note(), null); assert.strictEqual(v.writes.length, 1); assert.deepStrictEqual(v.pressed("mode"), ["amount"]);
  v.page.leave();
  // a sell with no share count: the side is Sell, the size stays by amount and empty, and the cursor is in the amount box
  const s = await pr("#portfolio?account=practice&sell=M%26M").open();
  assert.strictEqual(s.field("symbol").value, "M&M"); assert.deepStrictEqual(s.pressed("side"), ["sell"]); assert.deepStrictEqual(s.pressed("mode"), ["amount"]); assert.strictEqual(s.field("size").value, "");
  assert.strictEqual(s.note(), "Form filled for M&M. Nothing is sent until you press Place paper sell and confirm."); assert.strictEqual(s.dom.doc.activeElement, s.field("size"));
  assert.deepStrictEqual(s.writes, ["#portfolio?account=practice"]);
  // the note names the stock that was filled in: it goes when the ticker is typed over or the side is changed
  s.field("symbol").type("SAMPLE-B"); assert.strictEqual(s.note(), ""); s.page.leave();
  const t = await pr("#portfolio?account=practice&buy=SAMPLE-A").open();
  t.root.querySelectorAll("button[data-pr-act]").find((b) => b.getAttribute("data-v") === "sell").click(); assert.strictEqual(t.note(), null); assert.strictEqual(t.field("symbol").value, "SAMPLE-A");
  t.page.leave();
});
check("hand-off: a stock code outside the engine's pattern, a share count that is not a whole positive number, or both a buy and a sell fill nothing; the address is cleaned all the same", async () => {
  for (const q of ["buy=sample-a", "buy=SAMPLE%20A", "buy=%3Cb%3E", "buy=SAMPLE-A&shares=0", "buy=SAMPLE-A&shares=1.5", "buy=SAMPLE-A&shares=-3", "buy=SAMPLE-A&shares=abc", "buy=SAMPLE-A&shares=1e3", "buy=SAMPLE-A&sell=SAMPLE-A",
    "shares=40", "buy=" + "A".repeat(21), "sell=SAMPLE-A&shares=01"]) {
    const v = await pr("#portfolio?account=practice&" + q).open();
    assert.strictEqual(v.field("symbol").value, "", q); assert.strictEqual(v.field("size").value, "", q); assert.deepStrictEqual(v.pressed("side"), ["buy"], q); assert.deepStrictEqual(v.pressed("mode"), ["amount"], q);
    assert.strictEqual(v.note(), null, q); assert.deepStrictEqual(v.writes, ["#portfolio?account=practice"], q + ": the bad link does not stay in the address");
    assert.deepStrictEqual(v.calls, [{method: "GET", url: "/demo/api/state"}], q); v.page.leave();
  }
  // no hand-off in the address: nothing is filled and the address is not written at all (other parameters are none of this page's business)
  for (const hash of ["#portfolio?account=practice", "#portfolio?account=practice&view=all", "", "#portfolio"]) {
    const v = await pr(hash).open(); assert.strictEqual(v.field("symbol").value, ""); assert.deepStrictEqual(v.writes, [], hash); v.page.leave();
  }
  // another parameter in the address is kept when the hand-off is taken out
  const k = await pr("#portfolio?account=practice&view=all&buy=SAMPLE-A").open(); assert.deepStrictEqual(k.writes, ["#portfolio?account=practice&view=all"]); assert.strictEqual(k.field("symbol").value, "SAMPLE-A"); k.page.leave();
  // with no address handed in (a test, or a shell that cannot write it) nothing is read at all
  const bare = pr("#portfolio?account=practice&buy=SAMPLE-A"); delete bare.deps.address; await bare.open(); assert.strictEqual(bare.field("symbol").value, ""); bare.page.leave();
  Address.keep(null);
});
check("hand-off: hostile text in the address is never markup, and never reaches the form", async () => {
  const v = await pr("#portfolio?account=practice&buy=" + encodeURIComponent('"><img src=x>') + "&shares=" + encodeURIComponent("<b>1</b>")).open();
  assert.strictEqual(v.root.querySelectorAll("b").length, 0); assert.strictEqual(v.field("symbol").value, ""); assert.strictEqual(v.note(), null); v.page.leave(); Address.keep(null);
});
check("hand-off: the look-up card has two plain links to the practice form, in Live and in Practice; pressing one sends nothing, and Position size only fills the tool", async () => {
  for (const account of ["live", "practice"]) {
    const r = await rig({account}).open(); r.gets["/demo/api/lookup?ticker=SAMPLE-A"] = () => reply(200, PANS.lookup);
    await r.lookUp("SAMPLE-A");
    const card = r.slot("rs-card"), links = card.querySelectorAll("a");
    assert.deepStrictEqual(links.map((a) => [a.textContent, a.getAttribute("href")]), [["Practice buy", "#portfolio?account=practice&buy=SAMPLE-A"], ["Practice sell", "#portfolio?account=practice&sell=SAMPLE-A"]], account);
    assert.deepStrictEqual(links.map((a) => a.getAttribute("href")), [T.handoff("buy", "SAMPLE-A"), T.handoff("sell", "SAMPLE-A")]);
    assert.ok(links.every((a) => !a.hasAttribute("target") && /\brs-link\b/.test(a.className)), "a link of this shell, opened in place");
    assert.strictEqual(card.querySelector("[data-handoff-note]").textContent, T.HANDOFF_NOTE);
    assert.deepStrictEqual(card.querySelectorAll("button").map((b) => b.textContent), ["Open stock page", "Position size"], "no order button on the card");
    const before = r.http.length;
    links.forEach((a) => a.fire("click")); await settle();
    assert.strictEqual(r.http.length, before, "a press on a link asks and sends nothing from this page"); assert.deepStrictEqual(r.sent(), []);
    // Position size fills the tool's box and moves the focus to its button; nothing is asked until that button is pressed
    card.querySelector("button[data-size-for]").click(); await settle();
    assert.strictEqual(r.box("size-input").value, "SAMPLE-A"); assert.strictEqual(r.dom.doc.activeElement, r.act("size")); assert.strictEqual(r.http.length, before);
    r.page.leave();
  }
  // each address is one the form reads back as the same hand-off
  assert.deepStrictEqual(T.readHandoff(Address.parse(T.handoff("buy", "SAMPLE-A")).params), {side: "buy", symbol: "SAMPLE-A", shares: null});
});
check("hand-off: the stock drawer carries the same two links and says in its last line that it only reads; a code the model refuses gets none", async () => {
  const r = await rig().open(); await r.lookUp("SAMPLE-A");
  r.slot("rs-card").querySelector('button[data-action="open-stock"]').click(); await settle();
  const d = r.drawers[0].host;
  assert.deepStrictEqual(d.querySelectorAll("[data-drawer-links] a").map((a) => [a.textContent, a.getAttribute("href")]), [["Practice buy", T.handoff("buy", "SAMPLE-A")], ["Practice sell", T.handoff("sell", "SAMPLE-A")]]);
  assert.strictEqual(d.querySelector("[data-drawer-foot]").textContent, "This panel only reads. " + T.HANDOFF_NOTE);
  assert.strictEqual(d.querySelectorAll("button[data-rs-paper], button[data-rs-send]").length, 0); assert.deepStrictEqual(r.sent(), []);
  r.page.leave();
  // an index code is a stock the drawer can show but the order form cannot take: no link, and the last line says only that the panel reads
  const x = await rig().open(); x.dom.win.location.hash = "#research?stock=%5ENSEI"; x.dom.win.fire("hashchange"); await settle();
  assert.strictEqual(x.drawers.length, 1); assert.strictEqual(x.drawers[0].host.querySelectorAll("a.rs-link").length, 0); assert.strictEqual(x.drawers[0].host.querySelector("[data-drawer-foot]").textContent, "This panel only reads.");
  x.page.leave();
});

// ==== task 8: the position size and the trade cost ==========================================================================================================
const SIZE_URL = "/api/size?ticker=SAMPLE-A", P_SIZE_URL = "/demo/api/size?ticker=SAMPLE-A";
async function sized(r, text) { r.box("size-input").type(text); r.act("size").click(); await settle(); }
async function costed(r, text) { r.box("cost-input").type(text); r.act("cost").click(); await settle(); }
check("tools: both sit under the look-up; drawing the page and typing in a box ask nothing", async () => {
  const r = await rig().open();
  assert.deepStrictEqual(r.root.querySelectorAll("[data-slot]").map((s) => s.getAttribute("data-slot")).filter((s) => /^rs-(lookup|tools|recs|track|runs)$/.test(s)), ["rs-lookup", "rs-tools", "rs-recs", "rs-track", "rs-runs"]);
  assert.deepStrictEqual(r.slot("rs-tools").querySelectorAll("h2").map((h) => h.textContent), ["Position size", "Trade cost"]);
  assert.ok(r.slot("rs-tools").textContent.includes(T.SIZE_NOTE) && r.slot("rs-tools").textContent.includes(T.COST_NOTE));
  for (const role of ["size-input", "cost-input"]) { const b = r.box(role), id = b.getAttribute("id"); assert.ok(r.root.querySelector('label[for="' + id + '"]'), "the box has a label: " + role); }
  const before = r.http.length; r.box("size-input").type("SAMPLE-A"); r.box("cost-input").type("25000"); await settle();
  assert.strictEqual(r.http.length, before); assert.strictEqual(r.out("rt-size-out"), ""); assert.strictEqual(r.out("rt-cost-out"), "");
  r.page.leave();
  const none = await rig({without: ["Tools"]}).open(); assert.strictEqual(none.slot("rs-tools"), null, "no tools model handed in: no tools"); none.page.leave();
});
check("size, Live: one read of the Live address per press; the result is the engine's fields and says which account it was sized on, from the Live state", async () => {
  const r = await rig().open(); r.gets[SIZE_URL] = () => wire(SENDS.size_ok);
  await sized(r, " sample-a ");
  assert.deepStrictEqual(r.http.slice(1), [{method: "GET", url: SIZE_URL, body: undefined}]); noDemo(r);
  const out = r.slot("rt-size-out"), a = SENDS.size_ok;
  assert.strictEqual(out.querySelector(".rt-account").textContent, "Sized on the practice account: real orders are off.", "the Live state says real orders are off");
  assert.ok(out.textContent.includes("Sample Company A") && out.textContent.includes("SAMPLE-A") && out.textContent.includes(a.basis));
  const shown = Object.fromEntries(out.querySelectorAll(".rs-facts div").map((d) => [d.querySelector("dt").textContent, d.querySelector("dd").textContent]));
  assert.deepStrictEqual(shown, {Shares: Format.number(a.qty), Amount: Format.inr(a.notional), Price: Format.inr(a.price), Stop: Format.inr(a.stop),
    "Round-trip cost": Format.inr(a.round_trip_cost.total) + " (" + Format.number(a.round_trip_cost.total_bps) + " bps)", "Account value used": Format.inr(a.equity)});
  const fields = [a.notional, a.price, a.stop, a.round_trip_cost.total, a.equity].map((v) => Format.inr(v));
  for (const amount of rupees(out.textContent)) assert.ok(fields.includes(amount), amount + " is not a field of the engine's answer");
  const use = out.querySelector("a");
  assert.deepStrictEqual([use.textContent, use.getAttribute("href")], ["Use in paper order", "#portfolio?account=practice&buy=SAMPLE-A&shares=40"]); assert.ok(out.textContent.includes(T.USE_NOTE));
  // that address fills the practice form with the stock and the shares
  const v = await pr(use.getAttribute("href")).open();
  assert.strictEqual(v.field("symbol").value, "SAMPLE-A"); assert.strictEqual(v.field("size").value, "40"); assert.deepStrictEqual(v.pressed("mode"), ["shares"]); v.page.leave(); Address.keep(null);
  // with real orders on, the Live account is the real Groww account, and the result says so; a state that does not say reads as not known
  for (const [mode, words] of [["live", "Sized on the real Groww account."], ["paper", "Sized on the practice account: real orders are off."], ["odd", "Sized on the Live account: which account that is could not be read."]]) {
    const st = clone(SENDS.state); st.settings.mode = mode;
    const q = await rig({state: st}).open(); q.gets[SIZE_URL] = () => wire(SENDS.size_ok); await sized(q, "SAMPLE-A");
    assert.strictEqual(q.slot("rt-size-out").querySelector(".rt-account").textContent, words, mode); noDemo(q);
    assert.strictEqual(q.slot("rt-size-out").querySelector("a").getAttribute("href"), "#portfolio?account=practice&buy=SAMPLE-A&shares=40", "the hand-off always leads to the practice form");
    q.page.leave();
  }
  r.page.leave();
});
check("size, Practice: read from the practice side and never from the Live address; it says 'Sized on the practice account' whatever the Live state says", async () => {
  const st = clone(SENDS.state); st.settings.mode = "live";   // the Live side has real orders on: the practice size must not say or touch that
  const r = await rig({account: "practice", state: st}).open(); r.gets[P_SIZE_URL] = () => wire(PANS.size); r.gets[SIZE_URL] = () => { throw new Error("the Live size was asked in Practice"); };
  const before = r.http.length; await sized(r, "SAMPLE-A");
  assert.deepStrictEqual(r.http.slice(before), [{method: "GET", url: P_SIZE_URL, body: undefined}]);
  const out = r.slot("rt-size-out"), a = PANS.size;
  assert.strictEqual(out.querySelector(".rt-account").textContent, "Sized on the practice account.");
  assert.ok(!/Groww|real orders/.test(out.textContent), "nothing of the Live account is beside it");
  assert.ok(out.textContent.includes(Format.number(a.qty)) && out.textContent.includes(Format.inr(a.equity)), "the practice account's own value");
  assert.strictEqual(out.querySelector("a").getAttribute("href"), T.handoff("buy", "SAMPLE-A", a.qty));
  r.page.leave();
  // with no practice read handed in nothing is asked at all: the Live one is never used in its place
  const n = await rig({account: "practice", without: ["practiceSize"]}).open(); n.gets[SIZE_URL] = () => { throw new Error("the Live size was asked in Practice"); };
  const was = n.http.length; await sized(n, "SAMPLE-A");
  assert.strictEqual(n.http.length, was); assert.strictEqual(n.out("rt-size-out"), T.NO_PRACTICE_SIZE); n.page.leave();
});
check("size: when the engine sizes no shares the page says why in the engine's words (or that it sized none), shows no hand-off, and works nothing out", async () => {
  const r = await rig().open();
  r.gets["/api/size?ticker=SAMPLE-H"] = () => wire(SENDS.size_will_not); await sized(r, "SAMPLE-H");
  let out = r.slot("rt-size-out");
  assert.strictEqual(out.querySelector(".rt-none").textContent, "no price or equity"); assert.strictEqual(out.querySelectorAll("a").length, 0); assert.ok(out.textContent.includes("Sample Company H"));
  r.gets["/api/size?ticker=SAMPLE-C"] = () => wire(SENDS.size_zero); await sized(r, "SAMPLE-C");
  out = r.slot("rt-size-out");
  assert.strictEqual(out.querySelector(".rt-none").textContent, "The engine sized no shares."); assert.strictEqual(out.querySelectorAll("a").length, 0);
  const z = SENDS.size_zero, fields = [z.price, z.max_notional, z.equity].map((v) => Format.inr(v));
  for (const amount of rupees(out.textContent)) assert.ok(fields.includes(amount), amount);
  // a stock the engine has no price for is its own refusal, in its own words; any other failure is a plain sentence, and neither is asked again by itself
  r.gets["/api/size?ticker=SAMPLE-Z"] = () => wire(SENDS.size_unknown); await sized(r, "SAMPLE-Z");
  assert.strictEqual(r.out("rt-size-out"), SENDS.size_unknown.__error.message);
  r.gets["/api/size?ticker=SAMPLE-B"] = () => reply(500, {error: "boom"}); await sized(r, "SAMPLE-B");
  assert.strictEqual(r.out("rt-size-out"), "Could not load this. Try again.");
  r.gets["/api/size?ticker=SAMPLE-D"] = () => reply(400, {error: HOSTILE}); await sized(r, "SAMPLE-D");
  assert.strictEqual(r.out("rt-size-out"), HOSTILE); assert.strictEqual(r.slot("rt-size-out").querySelectorAll("img, b").length, 0);
  assert.strictEqual(r.http.filter((c) => c.url.indexOf("/api/size") === 0).length, 5, "one read per press");
  r.page.leave();
});
check("size and cost: what the model refuses asks nothing and says why; Enter asks once; a second press while a read is out asks nothing", async () => {
  const r = await rig().open(), before = r.http.length;
  for (const text of ["", "  ", "bad code", "a/b", "../x", "<b>", "A".repeat(21), "-SAMPLE"]) { await sized(r, text); assert.strictEqual(r.out("rt-size-out"), T.BAD_SYMBOL, JSON.stringify(text)); }
  for (const text of ["", "0", "-5", "abc", "1e3", "12abc", " ", "1,000", "0.0"]) { await costed(r, text); assert.strictEqual(r.out("rt-cost-out"), T.BAD_AMOUNT, JSON.stringify(text)); }
  assert.strictEqual(r.http.length, before, "nothing was asked for any of them");
  const gate = deferred(); r.gets[SIZE_URL] = () => gate.p.then(() => wire(SENDS.size_ok));
  r.box("size-input").type("SAMPLE-A"); r.box("size-input").key("Enter"); await settle();
  assert.strictEqual(r.http.length, before + 1); assert.strictEqual(r.out("rt-size-out"), "Working out a size for SAMPLE-A…"); assert.strictEqual(r.act("size").disabled, true);
  r.act("size").fire("click"); r.box("size-input").key("Enter"); await settle(); assert.strictEqual(r.http.length, before + 1, "one read at a time");
  gate.res(); await settle(); assert.strictEqual(r.act("size").disabled, false); assert.ok(r.slot("rt-size-out").querySelector('[data-size="ready"]'));
  // an answer that lands after the page was left draws nothing
  const late = deferred(); r.gets["/api/costs?amount=25000"] = () => late.p.then(() => wire(SENDS.costs_ok));
  await costed(r, "25000"); r.page.leave(); const html = r.root.innerHTML; late.res(); await settle(); assert.strictEqual(r.root.innerHTML, html);
});
check("cost: one read per press; every charge the engine sends is a row, in its order, with its own totals, and every rupee on screen is a field of its answer", async () => {
  for (const account of ["live", "practice"]) {
    const r = await rig({account}).open(), a = SENDS.costs_ok; r.gets["/api/costs?amount=25000"] = () => wire(a);
    const before = r.http.length; await costed(r, " 25000 ");
    assert.deepStrictEqual(r.http.slice(before), [{method: "GET", url: "/api/costs?amount=25000", body: undefined}], account + ": the estimate is the same sum on both sides, read once");
    const out = r.slot("rt-cost-out");
    assert.deepStrictEqual(out.querySelectorAll("tbody tr").map((tr) => [tr.querySelector("th").textContent].concat(tr.querySelectorAll("td").map((td) => td.textContent))),
      Object.keys(a.buy).map((k) => [T.costs(a).rows.find((x) => x.key === k).label, Format.inr(a.buy[k]), Format.inr(a.sell[k])]));
    const shown = Object.fromEntries(out.querySelectorAll(".rs-facts div").map((d) => [d.querySelector("dt").textContent, d.querySelector("dd").textContent]));
    assert.deepStrictEqual(shown, {Amount: Format.inr(a.amount), "Round-trip total": Format.inr(a.total) + " (" + Format.number(a.total_bps) + " bps)",
      Charges: Format.inr(a.charges) + " (" + Format.number(a.charges_bps) + " bps)", "Slippage assumed": Format.number(a.slippage_bps_one_way) + " bps a side"});
    const fields = [a.amount, a.total, a.charges].concat(Object.values(a.buy), Object.values(a.sell)).map((v) => Format.inr(v));
    for (const amount of rupees(out.textContent)) assert.ok(fields.includes(amount), amount + " is not a field of the engine's answer");
    assert.ok(out.textContent.includes("Indian delivery charges, buy and sell"));
    assert.strictEqual(out.querySelectorAll("a, button").length, 0, "the cost offers nothing to press");
    r.gets["/api/costs?amount=7"] = () => reply(400, {error: "amount must be positive"}); await costed(r, "7");
    assert.strictEqual(r.out("rt-cost-out"), "amount must be positive", "the engine's own refusal");
    r.page.leave();
  }
});

// ==== the whole of it =======================================================================================================================================
// ==== stage 9b, part 3: the address "#research?size=SYM" (the search dialog's second step, and an answer to "size of ...") ================================================================
check("size from the address: '#research?size=SYM' fills the size box once, leaves the address at once, puts the focus on 'Work out size' and asks nothing; a bad code fills nothing", async () => {
  for (const account of ["live", "practice"]) {
    const r = rig({account});
    r.dom.win.location.hash = account === "practice" ? "#research?account=practice&size=SAMPLE-A" : "#research?size=SAMPLE-A";
    Address.keep(account === "practice" ? {account: "practice"} : null);   // as the shell does at every page change
    await r.open();
    assert.strictEqual(r.box("size-input").value, "SAMPLE-A", account);
    assert.deepStrictEqual(r.dom.history.replaced.slice(-1), [account === "practice" ? "#research?account=practice" : "#research"], "the parameter left the address, with no new history entry; the account stayed");
    assert.strictEqual(r.http.filter((c) => /\/api\/size/.test(c.url)).length, 0, "nothing is asked until the button is pressed"); assert.deepStrictEqual(r.sent(), []);
    assert.strictEqual(r.out("rt-size-out"), "", "no result, no problem line");
    // the shell moves the focus to the page after drawing it; the button gets it back on the next turn
    r.dom.doc.body.focus(); r.timers.filter((t) => t.on && t.once && t.ms === 0).forEach((t) => { t.on = false; t.f(); });
    assert.strictEqual(r.dom.doc.activeElement, r.act("size"), account);
    // drawn again (a refresh of the page, Back and forward): the address no longer names it, so nothing is filled a second time
    r.box("size-input").value = ""; const again = r.dom.history.replaced.length;
    await r.page.render(r.root); await settle();
    assert.strictEqual(r.box("size-input").value, ""); assert.strictEqual(r.dom.history.replaced.length, again);
    // the press is still the person's: one read, on the side the view shows
    r.box("size-input").type("SAMPLE-A"); r.act("size").click(); await settle();
    assert.deepStrictEqual(r.http.filter((c) => /\/api\/size/.test(c.url)).map((c) => c.url), [(account === "practice" ? "/demo" : "") + "/api/size?ticker=SAMPLE-A"], account);
    r.page.leave(); Address.keep(null);
  }
  // a code that is not exactly a stock code fills nothing; the parameter still leaves the address; another parameter of the page is kept
  for (const bad of ["sample-a", " SAMPLE-A", "SAMPLE A", "<img src=x>", "A".repeat(21), "-X", "../x"]) {
    const r = rig(); r.dom.win.location.hash = Address.build("research", {size: bad});
    await r.open();
    assert.strictEqual(r.box("size-input").value, "", bad); assert.strictEqual(r.dom.win.location.hash, "#research", bad); assert.strictEqual(r.http.filter((c) => /\/api\/size/.test(c.url)).length, 0);
    assert.strictEqual(r.root.querySelectorAll("img").length, 0);
    r.page.leave();
  }
  // the address of another page, or no parameter, touches nothing
  const plain = await rig().open(); assert.strictEqual(plain.dom.history.replaced.length, 0); assert.strictEqual(plain.box("size-input").value, ""); plain.page.leave();
  // without the tools handed in, the parameter is left alone and nothing breaks
  const none = rig({without: ["Tools"]}); none.dom.win.location.hash = "#research?size=SAMPLE-A"; await none.open();
  assert.strictEqual(none.box("size-input"), null); assert.strictEqual(none.dom.history.replaced.length, 0); none.page.leave();
});

// ==== stage 9b, part 4: a US, UK or Japan stock is for viewing only, in its own currency =====================================================================
const NOTE = "US, UK and Japan stocks are for viewing only: no orders, practice or real.";
const FOREIGN = [["SAMPLEUS.US", "US", "United States", "NYSE / Nasdaq", "USD", "$210.50", "$3.00T"], ["SAMPLEUK.L", "UK", "United Kingdom", "LSE", "GBp", "210.50p", "£3.00T"], ["7203.T", "JP", "Japan", "TSE", "JPY", "¥210.50", "¥3.00T"]];
// the engine's own shapes for a foreign stock (ui.py _foreign_lookup and stockpage.py): no band, filter or holding fields in the look-up, and a rupee text beside the market cap
function foreignAnswers([ticker, market, market_name, exchange, currency]) {
  const info = {market, market_name, exchange, currency, view_only: true, note: NOTE}, S = fx("research-stock");
  return Object.assign({info}, {lookup: Object.assign({ticker, name: "Sample Foreign Company", price: 210.5, momentum: S.lookup.momentum, momentum_summary: "strong"}, info),
    stock: Object.assign(clone(S.stock), info, {ticker, name: "Sample Foreign Company", foreign: true, price: {last: 210.5, open: 208, prev_close: 209.25, day_low: 207.5, day_high: 211, change: 1.25, change_pct: 0.006, volume: 1000},
      week52: {low: 150.5, high: 230}, fundamentals: Object.assign({}, S.stock.fundamentals, {market_cap_cr: 300000, market_cap_text: "₹3,00,000 Cr", eps: 6.5, book_value: 4.25, face_value: null, industry_pe: null})}),
    candles: S.candles["6M"], news: S.news});
}
async function foreignRig(row, o) {
  const a = foreignAnswers(row), asked = [], r = rig(o), give = (name, v) => (...args) => { asked.push(name + " " + args[0]); return Promise.resolve(clone(v)); };
  Object.assign(r.deps.Research, {lookup: give("lookup", a.lookup), stock: give("stock", a.stock), candles: give("candles", a.candles), news: give("news", a.news), announcements: give("announcements", {})});
  Object.assign(r.deps.Deals, {insiderFor: give("insider", {}), fundsFor: give("funds", {})});
  r.asked = asked; r.answers = a; return r;
}
check("foreign: the look-up card shows the price in the stock's own currency and has no rupee sign, no Practice buy or sell and no Position size; the engine's note is on it", async () => {
  for (const row of FOREIGN) {
    const r = await foreignRig(row); await r.open(); await r.lookUp(row[0]);
    const card = r.root.querySelector("[data-symbol-card]"), h = card.outerHTML || card.innerHTML;
    assert.ok(!card.textContent.includes("₹"), row[0] + ": " + card.textContent); assert.ok(card.textContent.includes(row[5]), card.textContent);
    assert.ok(!/data-handoff|data-size-for/.test(h), h); assert.deepStrictEqual(card.querySelectorAll("button").map((b) => b.textContent), ["Open stock page"]); assert.strictEqual(card.querySelectorAll("a").length, 0);
    assert.ok(card.textContent.includes(NOTE)); assert.ok(!/Price band|Buy rule flags|Groww/.test(card.textContent), "the Indian band, the buy filters and Groww say nothing about it");
    r.page.leave();
  }
});
check("foreign: the drawer shows price, key figures and chart in the stock's own currency, never the engine's rupee market cap text; it has no link to an order, and never asks for announcements, insider trades or fund deals", async () => {
  for (const row of FOREIGN) {
    const r = await foreignRig(row); r.dom.win.location.hash = "#research?stock=" + row[0]; await r.open();
    const d = r.drawers[0].host, t = d.textContent;
    assert.ok(!t.includes("₹"), row[0] + ": " + t); assert.ok(!/data-handoff|data-size-for/.test(d.innerHTML)); assert.strictEqual(d.querySelectorAll('a[href^="#"]').length, 0);
    assert.ok(t.includes(row[5]) && t.includes(row[6]), t); assert.ok(t.includes(NOTE)); assert.ok(t.includes("This panel only reads."));
    assert.deepStrictEqual(r.asked.sort(), ["candles " + row[0], "stock " + row[0]]);
    assert.ok(t.includes("Announcements, insider trades and fund deals are not shown: they cover Indian stocks only."));
    for (const s of ["st-announcements", "st-insider", "st-funds"]) assert.strictEqual(d.querySelectorAll('[data-slot="' + s + '"]').length, 0, s);
    r.page.leave();
  }
});
check("foreign: a figure whose currency the engine did not name reads Not available, on the card and in the drawer", async () => {
  const r = await foreignRig(FOREIGN[0]); delete r.answers.lookup.currency; delete r.answers.stock.currency;
  const S = StockM.card({ok: true, data: r.answers.lookup}, null, NOW); assert.strictEqual(S.price, "Not available");
  const d = StockM.drawer({stock: {ok: true, data: r.answers.stock}}, NOW); assert.ok(d.price.rows.concat(d.figures.rows).every((x) => !/[₹$£¥]/.test(x.value))); assert.strictEqual(d.price.rows[0].value, "Not available");
});
check("foreign: a code typed in the size box, or named in the address, asks nothing, in Live and in Practice; the box says View only", async () => {
  for (const account of ["live", "practice"]) for (const [sym] of FOREIGN) {
    const r = await rig({account}).open(), before = r.http.length; await sized(r, sym.toLowerCase());
    assert.strictEqual(r.http.length, before, "nothing is asked"); assert.strictEqual(r.out("rt-size-out"), "View only: no orders for US, UK or Japan stocks."); r.page.leave();
    const q = rig({account}); q.dom.win.location.hash = "#research?size=" + sym; await q.open(); assert.strictEqual(q.box("size-input").value, ""); q.page.leave();
  }
});

check("requests: every send any check made was a dismiss or a restore to the Live address with one whole number, or a paper order under the practice prefix; nothing else", () => {
  const sends = ALL_CALLS.filter((c) => c.method === "POST");
  assert.ok(sends.length >= 15, "the checks above really sent: " + sends.length);
  for (const c of sends) {
    if (c.url === "/api/dismiss" || c.url === "/api/restore") { assert.deepStrictEqual(Object.keys(c.body), ["index"]); assert.ok(Number.isInteger(c.body.index) && c.body.index >= 0); }
    else { assert.strictEqual(c.url, "/demo/api/order"); assert.ok(["SAMPLE-A", "SAMPLE-D"].includes(c.body.symbol) && [25000, 15000].includes(c.body.notional)); }
  }
  const reads = new Set(ALL_CALLS.filter((c) => c.method === "GET").map((c) => c.url.replace(/\?.*$/, "")));
  assert.deepStrictEqual(Array.from(reads).sort(), ["/api/costs", "/api/size", "/api/state", "/demo/api/lookup", "/demo/api/size", "/demo/api/state"]);
});

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.stack || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
