// Drives the search dialog, the answer panel and voice (stage 9b, part 3, tasks 5 to 7: trading_agent/ui/next/pages/palette.js, ask-panel.js and voice.js) under Node: the real
// pages, the real model, the real question and research services and the real shell client, over a small document model (tests/next_screener_dom.js), a fake `fetch` that
// records every request, and stand-in objects for the browser's speech input and read-aloud (there is no microphone and no voice here). The answers are the engine's own
// (tests/fixtures/next/ask.json). Invented names only; no network, no real clock. Prints {"n": checks run, "failures": [...]} for tests/test_next_ask_page_safety.py.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const {createDom, createTimers} = require("./next_screener_dom.js");
const Format = require(path.join(dir, "components", "format.js"));
Format.requireClock(true);
const ApiClient = require(path.join(dir, "services", "api-client.js"));
const AskService = require(path.join(dir, "services", "ask-service.js"));
const ResearchService = require(path.join(dir, "services", "research-service.js"));
const Address = require(path.join(dir, "state", "address.js"));
const App = require(path.join(dir, "app.js"));
const M = require(path.join(dir, "pages", "ask-model.js"));
const Palette = require(path.join(dir, "pages", "palette.js"));
const Panel = require(path.join(dir, "pages", "ask-panel.js"));
const Voice = require(path.join(dir, "pages", "voice.js"));

const failures = []; let n = 0;
const pending = [];
function check(name, fn) { n++; pending.push({name, fn}); }
const LIMIT_MS = 8000;
let finished = false;
process.on("unhandledRejection", (e) => { failures.push("a promise was rejected: " + (e && e.message || JSON.stringify(e))); });
process.on("exit", () => { if (!finished) { failures.push("harness stopped before every check finished (a check never settled)"); console.log(JSON.stringify({n, failures})); process.exitCode = 1; } });
function withLimit(p) {
  let timer;
  const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("did not finish within " + LIMIT_MS + " ms")), LIMIT_MS); });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}

const FX = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "ask.json"), "utf8"));
const clone = (v) => JSON.parse(JSON.stringify(v));
const HOSTILE = '<img src=x onerror=alert(1)> "quoted" & <b>bold</b>';
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };
function deferred() { let res, rej; const p = new Promise((a, b) => { res = a; rej = b; }); return {p, res, rej}; }
const reply = (status, body) => ({ok: status >= 200 && status < 300, status, text: async () => (typeof body === "string" ? body : JSON.stringify(body))});
// a fixture answer as the engine sent it over HTTP: an answer is 200 and its JSON; a refusal is its status and {"error": its words}
function wire(a) {
  if (!a || !a.__error) return reply(200, a);
  return reply(a.__error.status, {error: a.__error.message});
}
const fx = (k) => { assert.ok(k in FX, "no fixture " + k); return clone(FX[k]); };
const everyAnswer = () => { const out = []; for (const k of Object.keys(FX)) { const v = FX[k]; if (v && typeof v === "object" && !Array.isArray(v) && typeof v.intent === "string") out.push([k, v]); else if (k === "tabs" || k === "tabs_by_model") for (const t of Object.keys(v)) out.push([k + "." + t, v[t]]); } return out; };
const ALL_CALLS = [];   // every request any check made, for the last check
const ORDERISH = /order|settings|approvals|kill-switch|dismiss|restore|reset|close|stop|practice\/|groww|integration|digest|replay/;

// ---- stand-ins for the browser's speech objects (there is no microphone and no voice under Node) -----------------------------------------------
function speechInput() {
  const made = [];
  function Rec() { this.started = 0; this.stopped = 0; this.aborted = 0; made.push(this); }
  Rec.prototype.start = function () { if (Rec.failStart) throw new Error("InvalidStateError"); this.started++; };
  Rec.prototype.stop = function () { this.stopped++; };
  Rec.prototype.abort = function () { this.aborted++; };
  Rec.made = made;
  return Rec;
}
const hear = (rec, words) => rec.onresult({results: [[{transcript: words}]]});
function speechOutput(voices) {
  const s = {voices: voices.slice(), spoken: [], cancelled: 0, listeners: []};
  s.getVoices = () => s.voices;
  s.speak = (u) => { s.spoken.push(u); };
  s.cancel = () => { s.cancelled++; const was = s.spoken.filter((u) => !u.ended); was.forEach((u) => { u.ended = true; if (u.onerror) u.onerror({error: "canceled"}); }); };
  s.addEventListener = (t, f) => { if (t === "voiceschanged") s.listeners.push(f); };
  s.removeEventListener = (t, f) => { s.listeners = s.listeners.filter((x) => x !== f); };
  s.finish = () => { s.spoken.filter((u) => !u.ended).forEach((u) => { u.ended = true; if (u.onend) u.onend({}); }); };
  return s;
}
function Utterance(text) { this.text = text; }
const LOCAL_IN = {name: "Local Indian", lang: "en-IN", localService: true}, LOCAL_GB = {name: "Local British", lang: "en-GB", localService: true}, ONLINE_IN = {name: "Online Indian Natural", lang: "en-IN", localService: false};

// One shell with the dialog and the panel, as the browser wires them. o: {hash, speech: true | false (speech input), secure, voices: [...] | null (no read-aloud object),
// stop: {available, run} | null, timeoutMs, dialogOpen (a confirmation is open)}
function rig(o) {
  o = o || {};
  const calls = [], posts = [], gets = {};
  const fetch = (url, init) => {
    const rec = {method: init.method, url, body: init.body === undefined ? undefined : JSON.parse(init.body), raw: init.body};
    calls.push(rec); ALL_CALLS.push(rec);
    if (calls.length > 300) { failures.push("runaway requests: one dialog made more than 300 (the last: " + rec.method + " " + url + ")"); finished = true; console.log(JSON.stringify({n, failures})); process.exit(1); }
    if (init.method === "GET") {
      const key = Object.keys(gets).find((k) => url === k || url.indexOf(k) === 0);
      return Promise.resolve(key ? gets[key](rec) : reply(404, {error: "not found"}));
    }
    const next = posts.shift();
    return Promise.resolve(next ? next(rec) : reply(500, {error: "the test queued no answer"}));
  };
  const Api = ApiClient.create(Object.assign({fetch}, o.timeoutMs ? {timeoutMs: o.timeoutMs} : {}));
  // the question service makes its own clients with its own limits; a test that wants a short limit hands the client without `create`
  const Ask = AskService.create(o.timeoutMs ? {askPost: Api.askPost, get: Api.get} : Api), Research = ResearchService.create(Api);
  const dom = createDom(), timers = createTimers(0), proto = dom.El.prototype;
  if (o.noModal !== true) { proto.showModal = function () { this.open = true; }; proto.close = function () { this.open = false; }; } else { delete proto.showModal; delete proto.close; }
  proto.scrollIntoView = function () {};
  const doc = dom.doc, win = dom.win;
  const header = doc.createElement("header"); header.innerHTML = '<button id="search" type="button">Search a share or page, or ask</button><button id="stop" type="button">Stop</button>'; doc.body.appendChild(header);
  const slot = doc.createElement("div"); slot.setAttribute("id", "answer"); slot.setAttribute("aria-live", "polite"); doc.body.appendChild(slot);
  const button = header.querySelector("#search");
  win.location.hash = o.hash || "#overview";
  win.isSecureContext = o.secure !== false;
  const Rec = o.speech === false ? null : speechInput();
  if (Rec) win.webkitSpeechRecognition = Rec;
  const synth = Array.isArray(o.voices) ? speechOutput(o.voices) : null;
  if (synth) { win.speechSynthesis = synth; win.SpeechSynthesisUtterance = Utterance; }
  const voice = Voice.create({win, doc});
  const went = [], stopRuns = [];
  const hash = () => String(win.location.hash);
  const account = () => App.accountFor(hash());
  const move = (h) => { win.location.hash = h; win.fire("hashchange"); };
  const panel = Panel.create({doc, win, slot: () => slot, Model: M, Format, Ask, Voice: voice, account, afterClose: () => button.focus()});
  const stop = o.stop === null ? null : Object.assign({available: () => true, run: () => { stopRuns.push(1); }}, o.stop || {});
  const deps = {doc, win, Model: M, Format, Research, Ask, Panel: panel, Voice: voice, Dialog: stop ? {getEmergency: () => stop} : null, destinations: App.DESTINATIONS,
    account, route: () => App.route(hash()), hash,
    go: (href) => { went.push(href); const kept = App.carriedHash(href, App.addressAccount(hash())); move(kept !== null ? kept : href); },
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, button: () => button};
  const pal = Palette.create(deps);
  pal.install();
  if (o.dialogOpen) doc.documentElement.setAttribute("data-dialog-open", "true");
  const r = {calls, posts, gets, dom, doc, win, timers, slot, button, pal, panel, voice, Rec, synth, went, stopRuns, deps, Ask, Research, move, hash, account};
  r.dlg = () => doc.querySelector("dialog");
  r.q = (sel) => { const d = r.dlg(); return d ? d.querySelector(sel) : null; };
  r.box = () => r.q('[data-pal="input"]');
  r.rows = () => { const d = r.dlg(); return d ? d.querySelectorAll('li[role="option"]') : []; };
  r.rowTexts = () => r.rows().map((x) => x.querySelector(".pal-text").textContent);
  r.note = () => { const e = r.q('[data-pal="note"]'); return e ? e.textContent : null; };
  r.marked = () => r.rows().filter((x) => x.getAttribute("aria-selected") === "true").map((x) => x.querySelector(".pal-text").textContent);
  r.sent = () => calls.filter((c) => c.method !== "GET");
  r.reads = (start) => calls.filter((c) => c.method === "GET" && c.url.indexOf(start) === 0);
  r.answer = (...list) => { list.forEach((a) => posts.push(typeof a === "function" ? a : () => wire(a))); };
  r.search = (answer) => { gets["/api/search"] = typeof answer === "function" ? answer : () => wire(answer); };
  r.news = (answer) => { gets["/api/news/today"] = typeof answer === "function" ? answer : () => wire(answer); };
  r.open = () => { button.focus(); button.click(); assert.ok(r.dlg(), "the dialog did not open"); return r; };
  // type into the box and let the 250 ms pass and the search answer
  r.type = async (text) => { r.box().type(text); timers.advance(Palette.SEARCH_WAIT_MS); await settle(); };
  r.key = (key, init) => r.box().key(key, init);
  // open, type a sentence and press Enter on its "Ask: ..." row
  r.ask = async (text) => { if (!r.dlg()) r.open(); await r.type(text); const i = r.rows().findIndex((x) => x.getAttribute("data-kind") === "ask"); assert.ok(i >= 0, "no Ask row for " + text); r.rows()[i].click(); await settle(); };
  r.panelEl = () => slot.querySelector("section.ask-panel");
  r.text = () => slot.textContent;
  r.pbtn = (name) => slot.querySelector('button[data-ask="' + name + '"]');
  r.mic = () => r.q('[data-pal="mic"]');
  r.done = () => { pal.uninstall(); panel.unwire(); delete proto.showModal; delete proto.close; delete proto.scrollIntoView; };
  r.search([]);
  return r;
}
const SHARES = () => fx("search_matches");
const ASK_URL = "/api/ask", PRACTICE_ASK_URL = "/demo/api/ask";

// ==== task 5: the dialog =======================================================================================================================================
check("dialog: the header's button opens one real dialog with the focus in its box; Ctrl K and Cmd K open and close it; closing gives the focus back", async () => {
  const r = rig();
  assert.strictEqual(r.dlg(), null); assert.deepStrictEqual(r.calls, [], "wiring the dialog asks nothing");
  r.open();
  const d = r.dlg();
  assert.strictEqual(d.tagName, "DIALOG"); assert.strictEqual(d.open, true, "shown with showModal: the page behind cannot be reached"); assert.strictEqual(d.getAttribute("aria-labelledby"), "pal-title");
  assert.strictEqual(d.querySelector("#pal-title").textContent, "Search or ask"); assert.strictEqual(r.doc.activeElement, r.box(), "the focus starts in the box");
  assert.strictEqual(r.doc.querySelectorAll("dialog").length, 1); r.button.click(); assert.strictEqual(r.doc.querySelectorAll("dialog").length, 1, "a second press opens no second dialog");
  // the box: a labelled combobox that controls a listbox
  const box = r.box();
  assert.strictEqual(box.getAttribute("role"), "combobox"); assert.strictEqual(box.getAttribute("aria-controls"), "pal-list"); assert.strictEqual(box.getAttribute("aria-autocomplete"), "list"); assert.strictEqual(box.getAttribute("aria-expanded"), "true");
  assert.strictEqual(d.querySelector('label[for="pal-input"]').textContent, M.PLACEHOLDER); assert.strictEqual(box.getAttribute("id"), "pal-input"); assert.strictEqual(box.getAttribute("autocomplete"), "off");
  const list = d.querySelector("#pal-list"); assert.strictEqual(list.getAttribute("role"), "listbox"); assert.strictEqual(list.getAttribute("aria-label"), "Results");
  assert.strictEqual(d.querySelector('[data-pal="note"]').getAttribute("role"), "status", "what was found is announced");
  assert.ok(d.textContent.includes(M.SEARCH_SCOPE) && d.textContent.includes("Ctrl K or Cmd K opens and closes this box."));
  // Escape (the browser's cancel), the Close button and a press outside the box each close it, and the focus goes back to the button it came from
  d.fire("cancel"); assert.strictEqual(r.dlg(), null); assert.strictEqual(r.doc.activeElement, r.button);
  r.open(); r.q('[data-pal="close"]').click(); assert.strictEqual(r.dlg(), null); assert.strictEqual(r.doc.activeElement, r.button);
  r.open(); r.dlg().fire("click"); assert.strictEqual(r.dlg(), null, "a press on the backdrop");
  r.open(); r.q(".pal-box").fire("click"); assert.ok(r.dlg(), "a press inside the box closes nothing"); r.pal.close();
  // the two keys, from anywhere on the page; any other key, or the key with Alt or Shift, does nothing
  for (const init of [{ctrlKey: true}, {metaKey: true}]) {
    const stopBtn = r.doc.querySelector("#stop"); stopBtn.focus();
    const ev = r.doc.body.fire("keydown", Object.assign({key: "k"}, init)); assert.ok(r.dlg(), JSON.stringify(init)); assert.strictEqual(ev.defaultPrevented, true, "the browser's own shortcut is not taken as well");
    const inside = r.box().key("K", init); assert.strictEqual(r.dlg(), null, "the same key closes it"); assert.strictEqual(inside.defaultPrevented, true);
    assert.strictEqual(r.doc.activeElement, stopBtn, "the focus goes back to where it was");
  }
  for (const init of [{key: "k"}, {key: "k", ctrlKey: true, altKey: true}, {key: "k", ctrlKey: true, shiftKey: true}, {key: "j", ctrlKey: true}, {key: " "}, {key: "/"}]) { r.doc.body.fire("keydown", init); assert.strictEqual(r.dlg(), null, JSON.stringify(init)); }
  assert.deepStrictEqual(r.calls, [], "opening and closing asks nothing");
  r.done();
});
check("dialog: it is not opened over a confirmation, nor where the browser has no modal dialog; a page change under it closes it", async () => {
  const over = rig({dialogOpen: true}); over.button.click(); over.doc.body.fire("keydown", {key: "k", ctrlKey: true}); assert.strictEqual(over.dlg(), null, "a confirmation owns the page"); over.done();
  const none = rig({noModal: true}); none.button.click(); assert.strictEqual(none.dlg(), null, "refused rather than shown as a box the page can be reached past"); assert.strictEqual(none.pal.isOpen(), false);
  none.done();
  const r = rig().open(); r.move("#deals"); assert.strictEqual(r.dlg(), null, "Back, or a link from elsewhere"); r.done();
});
check("dialog: a key pressed inside it never reaches the page behind (a drawer's own Escape and Tab handling)", async () => {
  const r = rig().open(); const seen = [];
  r.doc.addEventListener("keydown", (e) => seen.push(e.key));
  for (const k of ["Escape", "Tab", "a", "ArrowDown", "Home", "Backspace", " "]) r.box().key(k);
  assert.deepStrictEqual(seen, []);
  r.pal.close(); r.doc.body.fire("keydown", {key: "Tab"}); assert.deepStrictEqual(seen, ["Tab"], "outside the dialog the page's own keys work as before");
  // with the focus outside the open dialog (the browser's own bar is one stop of a modal's Tab ring) Ctrl K and Cmd K still close it; the listener that guards those keys is there only while the dialog is open
  const idle = r.doc.listeners.keydown.length;
  r.open(); assert.strictEqual(r.doc.listeners.keydown.length, idle + 1);
  const out = r.doc.body.fire("keydown", {key: "k", metaKey: true}); assert.strictEqual(r.dlg(), null); assert.strictEqual(out.defaultPrevented, true); assert.strictEqual(out.stopped, true);
  assert.strictEqual(r.doc.listeners.keydown.length, idle, "taken off again when the dialog closes");
  r.open(); const esc = r.doc.body.fire("keydown", {key: "Escape"}); assert.strictEqual(esc.stopped, true, "stopped on its way down: a drawer behind the dialog does not close on it"); assert.ok(r.dlg(), "the browser's own cancel closes the dialog, not this key");
  r.pal.close(); assert.strictEqual(r.doc.body.fire("keydown", {key: "Escape"}).stopped, false);
  r.done();
});
check("dialog: the shell's Stop button is in it when stopping is available; a press closes the dialog and starts the shell's own stop flow, once", async () => {
  const r = rig().open();
  const b = r.q('[data-pal="stop"]'); assert.ok(b); assert.strictEqual(b.textContent, "Stop all trading"); assert.strictEqual(b.getAttribute("type"), "button");
  b.click(); assert.strictEqual(r.dlg(), null, "the dialog never stays open over the stop flow"); assert.deepStrictEqual(r.stopRuns, [], "the flow starts after the dialog has closed"); await settle();
  assert.deepStrictEqual(r.stopRuns, [1]); assert.deepStrictEqual(r.calls, [], "the dialog itself sends nothing: the stop flow is the shell's");
  r.done();
  const halted = rig({stop: {available: () => false}}).open(); assert.strictEqual(halted.q('[data-pal="stop"]'), null, "stopped already, or a stop in flight"); halted.done();
  const thrown = rig({stop: {available: () => { throw new Error("x"); }}}).open(); assert.strictEqual(thrown.q('[data-pal="stop"]'), null); thrown.done();
  const none = rig({stop: null}).open(); assert.strictEqual(none.q('[data-pal="stop"]'), null); none.done();
});
check("search: nothing typed shows the one fixed row; one letter matches pages and asks nothing; two letters ask the share search once, 250 ms after the last key", async () => {
  const r = rig().open(); r.search(SHARES());
  assert.deepStrictEqual(r.rowTexts(), ["Today's news on what you hold"]); assert.deepStrictEqual(r.marked(), [], "nothing is marked until something is typed or an arrow is pressed");
  r.box().type("s"); r.timers.advance(1000); await settle();
  assert.deepStrictEqual(r.rowTexts(), ["Strategy lab", "Screener", "System health"]); assert.deepStrictEqual(r.calls, [], "one letter is not searched");
  assert.strictEqual(r.note(), "3 results");
  // five keys in a row: one request, for the last text
  for (const t of ["sa", "sam", "samp", "sampl", "sample"]) { r.box().type(t); r.timers.advance(100); }
  assert.deepStrictEqual(r.calls, [], "nothing is asked while typing"); assert.strictEqual(r.note(), "Searching…");
  r.timers.advance(249 - 100); assert.deepStrictEqual(r.calls, []); r.timers.advance(1); await settle();
  assert.deepStrictEqual(r.calls.map((c) => c.method + " " + c.url), ["GET /api/search?q=sample"]);
  assert.strictEqual(r.rows().length, 8); assert.strictEqual(r.rowTexts()[0], "SAMPLE-A · Sample Company A"); assert.strictEqual(r.note(), "8 results");
  assert.ok(r.rows().every((x) => x.getAttribute("data-kind") === "share" && x.querySelector(".pal-kind").textContent === "Share"));
  assert.deepStrictEqual(r.marked(), ["SAMPLE-A · Sample Company A"], "the first row is the one Enter takes"); assert.strictEqual(r.box().getAttribute("aria-activedescendant"), r.rows()[0].getAttribute("id"));
  // the same search in the Practice view goes to the same Live address: the company list is one list
  r.pal.close(); r.move("#research?account=practice"); r.open(); await r.type("sample");
  assert.deepStrictEqual(r.calls.map((c) => c.url), ["/api/search?q=sample", "/api/search?q=sample"]);
  r.done();
});
check("search: only the newest search is drawn; a failed one says so and the pages still match; an answer that lands after the dialog closed draws nothing", async () => {
  const r = rig().open(); const first = deferred(), second = deferred(); let k = 0;
  r.search(() => (k++ === 0 ? first.p : second.p));
  r.box().type("re"); r.timers.advance(250); r.box().type("rep"); r.timers.advance(250); await settle();
  assert.strictEqual(r.calls.length, 2);
  second.res(wire(fx("search_one"))); await settle(); const shown = r.rowTexts();
  first.res(wire(SHARES())); await settle();
  assert.deepStrictEqual(r.rowTexts(), shown, "the older answer changes nothing"); assert.ok(shown.includes("Replay"));
  // unavailable
  r.search(() => reply(500, {error: "boom"})); await r.type("replay");
  assert.strictEqual(r.note(), "Share search is unavailable right now."); assert.ok(r.rowTexts().includes("Replay"), "the pages still match");
  r.search(() => Promise.reject(new Error("offline"))); await r.type("heal"); assert.strictEqual(r.note(), M.UNAVAILABLE); assert.ok(r.rowTexts().includes("System health"));
  // closed before the answer
  const late = deferred(); r.search(() => late.p); r.box().type("sample"); r.timers.advance(250); await settle(); r.pal.close(); late.res(wire(SHARES())); await settle();
  assert.strictEqual(r.dlg(), null); r.open(); assert.deepStrictEqual(r.rowTexts(), ["Today's news on what you hold"], "a new dialog starts empty");
  // closed before the 250 ms: nothing is asked at all
  const before = r.calls.length; r.box().type("sample"); r.pal.close(); r.timers.advance(1000); await settle(); assert.strictEqual(r.calls.length, before);
  r.done();
});
check("search: the arrow keys move the mark through the rows and wrap; Home and End act on the rows only once an arrow was pressed; Enter takes the marked row", async () => {
  const r = rig().open(); r.search(fx("search_one")); await r.type("re");
  const texts = r.rowTexts(); assert.ok(texts.length >= 3, texts.join(" | "));
  assert.deepStrictEqual(r.marked(), [texts[0]]);
  const home = r.key("Home"), end = r.key("End"); assert.strictEqual(home.defaultPrevented, false, "before an arrow, Home and End are the text box's own"); assert.strictEqual(end.defaultPrevented, false); assert.deepStrictEqual(r.marked(), [texts[0]]);
  assert.strictEqual(r.key("ArrowDown").defaultPrevented, true); assert.deepStrictEqual(r.marked(), [texts[1]]); assert.strictEqual(r.box().getAttribute("aria-activedescendant"), "pal-o-1");
  r.key("End"); assert.deepStrictEqual(r.marked(), [texts[texts.length - 1]]); r.key("ArrowDown"); assert.deepStrictEqual(r.marked(), [texts[0]], "wraps");
  r.key("ArrowUp"); assert.deepStrictEqual(r.marked(), [texts[texts.length - 1]]); r.key("Home"); assert.deepStrictEqual(r.marked(), [texts[0]]);
  assert.strictEqual(r.rows().filter((x) => x.getAttribute("aria-selected") === "true").length, 1, "one marked row"); assert.strictEqual(r.doc.activeElement, r.box(), "the focus stays in the box");
  // typing again starts at the first row
  r.key("ArrowDown"); await r.type("rep"); assert.strictEqual(r.box().getAttribute("aria-activedescendant"), "pal-o-0");
  // Enter on a page row goes there and closes the dialog; nothing is asked of the engine for it
  const before = r.calls.length; assert.strictEqual(r.rows()[0].getAttribute("data-kind"), "page");
  const enter = r.key("Enter"); assert.strictEqual(enter.defaultPrevented, true); assert.strictEqual(r.dlg(), null); assert.deepStrictEqual(r.went, ["#replay"]); assert.strictEqual(r.hash(), "#replay"); assert.strictEqual(r.calls.length, before);
  // with nothing typed the first arrow marks the fixed row, and Enter before that does nothing
  r.open(); r.key("Enter"); assert.ok(r.dlg()); assert.deepStrictEqual(r.calls.length, before); r.key("ArrowDown"); assert.deepStrictEqual(r.marked(), ["Today's news on what you hold"]);
  r.done();
});
check("search: a page opened from the Practice view stays in Practice; a press on a row does what the model's row says, whatever the markup was changed to", async () => {
  const r = rig({hash: "#overview?account=practice"}).open(); await r.type("deals");
  r.rows()[0].click(); assert.deepStrictEqual(r.went, ["#deals"]); assert.strictEqual(r.hash(), "#deals?account=practice");
  // a forged row: an index that is not there, a kind written into the markup
  r.open(); await r.type("screener"); const before = r.calls.length;
  const row = r.rows()[0]; row.setAttribute("data-kind", "ask"); row.setAttribute("data-row", "99"); row.fire("click"); await settle();
  assert.ok(r.dlg(), "no such row: nothing happens"); assert.strictEqual(r.calls.length, before);
  row.setAttribute("data-row", "0"); row.fire("click"); await settle();
  assert.strictEqual(r.hash(), "#screener?account=practice", "the row is the model's page row, whatever its markup says"); assert.deepStrictEqual(r.sent(), []);
  r.done();
});
check("second step: a share leads to three links and nothing else; arrows move between them, Backspace goes back to the results with the text kept; nothing is asked or sent", async () => {
  const r = rig().open(); r.search(SHARES()); await r.type("sample");
  const before = r.calls.length;
  r.key("Enter");
  const two = r.q('[data-pal="two"]'); assert.ok(!two.hasAttribute("hidden")); assert.ok(r.q('[data-pal="one"]').hasAttribute("hidden"));
  assert.strictEqual(two.querySelector("h3").textContent, "SAMPLE-A · Sample Company A");
  const links = two.querySelectorAll("a");
  assert.deepStrictEqual(links.map((a) => [a.textContent, a.getAttribute("href")]), [["Open stock page", "#research?stock=SAMPLE-A"], ["Position size", "#research?size=SAMPLE-A"], ["Practice buy", "#portfolio?account=practice&buy=SAMPLE-A"]]);
  assert.deepStrictEqual(links.map((a) => a.getAttribute("href")), M.actions("SAMPLE-A").map((a) => a.href));
  assert.ok(links.every((a) => !a.hasAttribute("target"))); assert.strictEqual(two.querySelectorAll("button").length, 1, "the one button goes back; there is no order button");
  assert.strictEqual(two.querySelector("button").textContent, "Back to results"); assert.ok(two.textContent.includes(M.ACTIONS_NOTE));
  assert.strictEqual(two.querySelector("ul").getAttribute("aria-labelledby"), "pal-step"); assert.strictEqual(r.doc.activeElement, links[0], "the focus is on the first link");
  links[0].key("ArrowDown"); assert.strictEqual(r.doc.activeElement, links[1]); links[1].key("End"); assert.strictEqual(r.doc.activeElement, links[2]); links[2].key("ArrowDown"); assert.strictEqual(r.doc.activeElement, links[0]);
  links[0].key("ArrowUp"); assert.strictEqual(r.doc.activeElement, links[2]); links[2].key("Home"); assert.strictEqual(r.doc.activeElement, links[0]);
  const bs = links[0].key("Backspace"); assert.strictEqual(bs.defaultPrevented, true);
  assert.ok(two.hasAttribute("hidden")); assert.strictEqual(r.doc.activeElement, r.box()); assert.strictEqual(r.box().value, "sample", "what was typed is still there"); assert.strictEqual(r.rows().length, 8);
  // the Back button does the same; a press on a row opens the step too
  r.rows()[2].click(); assert.strictEqual(r.q('[data-pal="two"] h3').textContent, "SAMPLE-C · Sample Company C"); r.q('[data-pal="back"]').click(); assert.strictEqual(r.doc.activeElement, r.box());
  assert.strictEqual(r.calls.length, before, "the second step asks nothing"); assert.deepStrictEqual(r.sent(), []);
  r.done();
});
check("second step: a plain press on a link goes there and closes the dialog; a press for a new tab is left to the browser; the practice buy names its account, the others keep the view", async () => {
  for (const [hash, want] of [["#overview", ["#research?stock=SAMPLE-A", "#research?size=SAMPLE-A", "#portfolio?account=practice&buy=SAMPLE-A"]],
    ["#deals?account=practice", ["#research?account=practice&stock=SAMPLE-A", "#research?account=practice&size=SAMPLE-A", "#portfolio?account=practice&buy=SAMPLE-A"]]]) {
    for (let i = 0; i < 3; i++) {
      const r = rig({hash}).open(); r.search(SHARES()); await r.type("sample"); r.key("Enter");
      const a = r.q('[data-pal="two"]').querySelectorAll("a")[i];
      const held = a.fire("click", {button: 0, ctrlKey: true}); assert.ok(r.dlg(), "Ctrl and a press: the browser opens a new tab, the dialog stays"); assert.strictEqual(held.defaultPrevented, false); assert.deepStrictEqual(r.went, []);
      const ev = a.fire("click", {button: 0}); assert.strictEqual(ev.defaultPrevented, true); assert.strictEqual(r.dlg(), null); assert.strictEqual(r.hash(), want[i], hash + " " + i);
      assert.deepStrictEqual(r.sent(), [], "a link sends nothing"); assert.deepStrictEqual(r.reads("/demo"), []);
      r.done();
    }
  }
});
check("second step: a valid code that matched no share is offered as typed; a US, UK or Japan code gets one link, its stock page, and the view-only line; markup in a name stays text", async () => {
  const r = rig().open(); r.search([]); await r.type("zzqq");
  assert.deepStrictEqual(r.rowTexts(), ["ZZQQ as typed", "Ask: zzqq"]); r.key("Enter");
  assert.strictEqual(r.q('[data-pal="two"] h3').textContent, "ZZQQ"); assert.deepStrictEqual(r.q('[data-pal="two"]').querySelectorAll("a").map((a) => a.getAttribute("href")), M.actions("ZZQQ").map((a) => a.href));
  r.q('[data-pal="back"]').click(); await r.type("sampleus.us"); r.key("Enter");
  { const two = r.q('[data-pal="two"]'), a = two.querySelectorAll("a"); assert.deepStrictEqual(a.map((x) => [x.textContent, x.getAttribute("href")]), [["Open stock page", "#research?stock=SAMPLEUS.US"]]);
    assert.ok(two.textContent.includes("US, UK and Japan stocks are for viewing only: no orders, practice or real.") && !two.textContent.includes(M.ACTIONS_NOTE)); assert.strictEqual(r.doc.activeElement, a[0]);
    for (const e of a.concat(two.querySelectorAll("button"))) assert.ok(!/size|buy|sell|order|approve/i.test(e.textContent + " " + (e.getAttribute("href") || "")), e.textContent); }
  r.q('[data-pal="back"]').click();
  // hostile text: in what is typed and in a name the engine sent
  r.search([{symbol: "SAMPLE-A", name: HOSTILE, score: 1}, {symbol: "<b>X</b>", name: "bad code", score: 1}, {symbol: "SAMPLE-B", name: "Sample Company B", score: 1}]);
  await r.type(HOSTILE.slice(0, 12)); await r.type("sample");
  assert.deepStrictEqual(r.rowTexts(), ["SAMPLE-A · " + HOSTILE, "SAMPLE-B · Sample Company B"], "a row with a code that fails the check is not drawn");
  assert.strictEqual(r.dlg().querySelectorAll("b").length, 0); r.key("Enter"); assert.strictEqual(r.q('[data-pal="two"] h3').textContent, "SAMPLE-A · " + HOSTILE); assert.strictEqual(r.dlg().querySelectorAll("b").length, 0);
  r.done();
});

check("market: four real buttons, India on every open; the search carries the market, a late answer of the other market never draws, and the pressed button keeps the focus", async () => {
  const r = rig().open(), mk = (k) => r.q('button[data-market="' + k + '"]'), pressed = () => r.dlg().querySelectorAll("button[data-market]").map((b) => b.getAttribute("aria-pressed"));
  assert.deepStrictEqual(r.dlg().querySelectorAll("button[data-market]").map((b) => [b.getAttribute("type"), b.textContent]), [["button", "India"], ["button", "US"], ["button", "UK"], ["button", "Japan"]]); assert.deepStrictEqual(pressed(), ["true", "false", "false", "false"]);
  const gates = []; r.search((c) => { const g = deferred(); gates.push([c.url, g]); return g.p; }); await r.type("sample"); mk("US").focus(); mk("US").click(); assert.deepStrictEqual(pressed(), ["false", "true", "false", "false"]); assert.strictEqual(r.doc.activeElement, mk("US")); assert.strictEqual(r.box().value, "sample");
  r.timers.advance(Palette.SEARCH_WAIT_MS); await settle(); assert.deepStrictEqual(gates.map((g) => g[0]), ["/api/search?q=sample", "/api/search?q=sample&market=US"]);
  gates[1][1].res(wire([{symbol: "SAMPLEUS.US", name: "Sample US Company"}])); await settle(); gates[0][1].res(wire(SHARES())); await settle(); assert.deepStrictEqual(r.rowTexts(), ["SAMPLEUS.US · Sample US Company"]);
  r.search([]); await r.type("zzqq"); assert.strictEqual(r.rowTexts()[0], "ZZQQ.US as typed"); assert.strictEqual(r.note(), "No match, or the search could not be reached. You can still look up the code.");
  r.pal.close(); r.open(); assert.deepStrictEqual(pressed(), ["true", "false", "false", "false"], "nothing is remembered"); assert.deepStrictEqual(r.sent(), []); r.done();
});

// ==== task 6: asking ========================================================================================================================================
check("ask: a sentence is sent once, to the Live address, with the body {text}; the dialog closes, the panel says 'Asking…', then the engine's answer is drawn exactly as given", async () => {
  const r = rig().open(); const gate = deferred();
  r.answer(() => gate.p.then(() => wire(fx("portfolio_live"))));
  await r.type("how is my portfolio");
  assert.strictEqual(r.rows().slice(-1)[0].querySelector(".pal-text").textContent, "Ask: how is my portfolio");
  r.rows().slice(-1)[0].click(); await settle();
  assert.deepStrictEqual(r.sent().map((c) => [c.method, c.url, c.raw]), [["POST", ASK_URL, '{"text":"how is my portfolio"}']]);
  assert.strictEqual(r.dlg(), null, "the dialog closes when the question is asked"); assert.strictEqual(r.doc.activeElement, r.button);
  const p = r.panelEl(); assert.ok(p); assert.strictEqual(p.getAttribute("data-state"), "waiting"); assert.ok(r.text().includes("Asking…") && r.text().includes("Live account") && r.text().includes("how is my portfolio"));
  assert.strictEqual(r.pal.asking(), true);
  gate.res(); await settle();
  const a = fx("portfolio_live"), panel = r.panelEl();
  assert.strictEqual(panel.getAttribute("data-state"), "answer"); assert.strictEqual(panel.getAttribute("data-account"), "live"); assert.strictEqual(panel.getAttribute("aria-labelledby"), "ask-title");
  assert.strictEqual(panel.querySelector("#ask-title").textContent, "Answer Live account"); assert.strictEqual(panel.querySelector(".ask-say").textContent, a.say);
  assert.deepStrictEqual(panel.querySelectorAll(".ask-fact").map((f) => [f.querySelector("dt").textContent, f.querySelector("dd").textContent]), a.facts.map((f) => [f.label, f.value]), "every figure is the engine's text, in its order");
  assert.deepStrictEqual(panel.querySelectorAll(".ask-fact dd").map((d) => d.getAttribute("data-tone") || ""), a.facts.map((f) => f.tone), "a tone only colours a value");
  assert.strictEqual(r.slot.getAttribute("aria-live"), "polite"); assert.strictEqual(r.pal.asking(), false);
  assert.strictEqual(r.sent().length, 1, "asked once"); assert.deepStrictEqual(r.went, [], "this answer opens nothing");
  assert.strictEqual(r.doc.activeElement, r.button, "the answer does not take the focus");
  r.done();
});
check("ask: in the Practice view the question goes to the practice address and the answer is headed 'Practice account'; in Replay it goes to the Live address with the Replay line", async () => {
  const p = rig({hash: "#portfolio?account=practice"}); p.answer(fx("portfolio_practice")); await p.ask("how is my portfolio");
  assert.deepStrictEqual(p.sent().map((c) => [c.url, c.raw]), [[PRACTICE_ASK_URL, '{"text":"how is my portfolio"}']]);
  assert.strictEqual(p.panelEl().querySelector(".ask-account").textContent, "Practice account"); assert.strictEqual(p.panelEl().getAttribute("data-account"), "practice");
  assert.strictEqual(p.panelEl().querySelector(".ask-say").textContent, fx("portfolio_practice").say); assert.ok(!p.text().includes(M.REPLAY_NOTE)); p.done();
  // Replay never takes the account choice, whatever its address says
  for (const hash of ["#replay", "#replay?account=practice"]) {
    const r = rig({hash}); r.answer(fx("market_open")); await r.ask("is the market open");
    assert.deepStrictEqual(r.sent().map((c) => c.url), [ASK_URL], hash); assert.strictEqual(r.panelEl().querySelector(".ask-account").textContent, "Live account");
    assert.strictEqual(r.panelEl().querySelector(".ask-replay").textContent, "About today, not the replay day."); r.done();
  }
  // every other page, in Live
  for (const d of App.DESTINATIONS) { const r = rig({hash: "#" + d.id}); r.answer(fx("market_open")); await r.ask("is the market open"); assert.deepStrictEqual(r.sent().map((c) => c.url), [ASK_URL], d.id); r.done(); }
  // and in Practice: the practice side on every page that takes the choice
  for (const d of App.DESTINATIONS.filter((x) => x.id !== "replay")) { const r = rig({hash: "#" + d.id + "?account=practice"}); r.answer(fx("market_open")); await r.ask("is the market open"); assert.deepStrictEqual(r.sent().map((c) => c.url), [PRACTICE_ASK_URL], d.id); r.done(); }
});
check("ask: the side is taken from the shell's account at the moment of asking and from nothing in the dialog: a forged mark on the dialog, the button or the panel changes nothing", async () => {
  const r = rig({hash: "#overview"}).open();
  for (const el of [r.dlg(), r.box(), r.button, r.slot, r.doc.documentElement, r.doc.body]) { el.setAttribute("data-account", "practice"); el.setAttribute("data-practice", "true"); }
  r.answer(fx("portfolio_live")); await r.ask("how is my portfolio");
  assert.deepStrictEqual(r.sent().map((c) => c.url), [ASK_URL]); assert.strictEqual(r.panelEl().querySelector(".ask-account").textContent, "Live account"); r.done();
  const p = rig({hash: "#overview?account=practice"}).open();
  for (const el of [p.dlg(), p.box(), p.button, p.slot]) { el.setAttribute("data-account", "live"); el.removeAttribute("data-practice"); }
  p.answer(fx("portfolio_practice")); await p.ask("how is my portfolio");
  assert.deepStrictEqual(p.sent().map((c) => c.url), [PRACTICE_ASK_URL]); assert.strictEqual(p.panelEl().querySelector(".ask-account").textContent, "Practice account"); p.done();
  // the palette's own ask() takes a sentence and nothing else: a second and third argument cannot choose the side or the stock
  const f = rig({hash: "#overview"}); f.answer(fx("portfolio_live")); await f.pal.ask("how is my portfolio", "SAMPLE-A", true); await settle();
  assert.deepStrictEqual(f.sent().map((c) => [c.url, c.raw]), [[ASK_URL, '{"text":"how is my portfolio"}']]); f.done();
});
check("ask: one question at a time, and the mark is kept outside the dialog: while one is out the box is off and reads 'Asking…', and no press, key or second dialog sends another", async () => {
  const r = rig(); const gate = deferred();
  r.answer(() => gate.p.then(() => wire(fx("market_open"))), fx("market_closed"));
  await r.ask("is the market open");
  assert.strictEqual(r.sent().length, 1);
  r.open();
  assert.strictEqual(r.box().disabled, true); assert.strictEqual(r.box().value, "Asking…"); assert.strictEqual(r.note(), M.BUSY); assert.deepStrictEqual(r.rowTexts(), []);
  assert.notStrictEqual(r.doc.activeElement, r.box(), "the focus is on a control that works");
  r.box().fire("input"); r.box().fire("keydown", {key: "Enter"}); r.timers.advance(1000); await settle();
  assert.strictEqual(await r.pal.ask("is the market open"), "busy"); assert.strictEqual(r.sent().length, 1, "nothing was sent");
  if (r.mic()) { assert.strictEqual(r.mic().disabled, true); r.mic().fire("click"); assert.strictEqual(r.Rec.made.length, 0, "no listening while a question is out"); }
  // a second dialog over the same question service shares the mark
  const other = Palette.create(Object.assign({}, r.deps)); assert.strictEqual(other.asking(), true); assert.strictEqual(await other.ask("another question"), "busy"); assert.strictEqual(r.sent().length, 1);
  // the search is not asked either while the box is off
  assert.deepStrictEqual(r.reads("/api/search").length, 1, "only the search made while the sentence was typed");
  gate.res(); await settle();
  assert.strictEqual(r.box().disabled, false); assert.strictEqual(r.box().value, ""); assert.strictEqual(r.doc.activeElement, r.box()); assert.strictEqual(r.note(), "");
  assert.ok(r.text().includes(fx("market_open").say));
  // and now a new question can be asked: it replaces the old answer
  await r.ask("is the market open now"); assert.strictEqual(r.sent().length, 2); assert.ok(r.text().includes(fx("market_closed").say) && !r.text().includes(fx("market_open").say), "no history");
  assert.strictEqual(r.slot.querySelectorAll("section").length, 1);
  r.done();
});
check("ask: a question that gets no answer is never sent again: each outcome has its sentence, one request, and the next question can be asked", async () => {
  const cases = [
    [() => new Promise(() => {}), "No answer came in time. Asking only reads, so nothing was changed. You can ask again.", 40],
    [() => Promise.reject(new Error("offline")), M.NO_ANSWER],
    [() => reply(500, {error: "boom"}), M.NOT_ANSWERED], [() => reply(502, "<html>bad gateway</html>"), M.NOT_ANSWERED],
    [() => wire(fx("too_many")), "Too many questions in a minute; wait a little."], [() => wire(fx("switched_off")), "Ask is switched off (ASK_ENABLED=false)"],
    [() => wire(fx("too_long")), "say or type at most 300 characters"], [() => wire(fx("bad_ticker")), fx("bad_ticker").__error.message],
    [() => reply(200, "not json"), null], [() => reply(200, []), M.ERROR_TEXT], [() => reply(200, {say: "no intent"}), M.ERROR_TEXT]];
  for (const [answer, sentence, timeoutMs] of cases) {
    const r = rig(timeoutMs ? {timeoutMs} : {}); r.answer(answer, fx("market_open"));
    await r.ask("is the market open");
    if (timeoutMs) { await new Promise((res) => setTimeout(res, timeoutMs + 30)); await settle(); }
    assert.strictEqual(r.sent().length, 1, String(sentence)); assert.strictEqual(r.pal.asking(), false, "the mark is cleared: " + sentence);
    const p = r.panelEl(); assert.strictEqual(p.getAttribute("data-state"), "error", String(sentence)); const said = p.querySelector(".ask-problem").textContent;
    if (sentence !== null) assert.strictEqual(said, sentence); else assert.ok(said.length > 10 && !/undefined|null/.test(said), said);
    assert.ok(r.text().includes("Live account") && r.text().includes("is the market open"), "which account, and what was asked");
    r.timers.advance(120000); await settle(); assert.strictEqual(r.sent().length, 1, "never sent again by itself"); assert.deepStrictEqual(r.went, []);
    await r.ask("is the market open"); assert.strictEqual(r.sent().length, 2); assert.strictEqual(r.panelEl().getAttribute("data-state"), "answer");
    r.done();
  }
});
check("ask: over 300 characters, or nothing, is refused in the dialog before anything is sent, and says so; 300 are sent", async () => {
  const r = rig().open();
  await r.type("why " + "a".repeat(297));
  assert.ok(!r.rowTexts().some((t) => t.indexOf("Ask: ") === 0), "no Ask row"); assert.strictEqual(r.note(), "A question can be 300 characters at most. This one is 301.");
  assert.strictEqual(await r.pal.ask("why " + "a".repeat(297)), "refused"); assert.strictEqual(await r.pal.ask("   "), "refused"); assert.strictEqual(r.note(), "Type a question first.");
  for (const junk of [undefined, null, 5, {}, ["how is my portfolio"]]) assert.strictEqual(await r.pal.ask(junk), "refused");
  assert.deepStrictEqual(r.sent(), []); assert.strictEqual(r.panelEl(), null); assert.ok(r.dlg(), "the dialog stays open on a refusal");
  r.answer(fx("unknown")); await r.type("why " + "a".repeat(296)); r.rows().slice(-1)[0].click(); await settle();
  assert.strictEqual(r.sent().length, 1); assert.strictEqual(Array.from(r.sent()[0].body.text).length, 300);
  r.done();
});
check("ask: with a stock page open the question carries that stock and the box says so; a stock the address names badly is not sent", async () => {
  const r = rig({hash: "#research?stock=SAMPLE-D"}).open();
  assert.strictEqual(r.q('[data-pal="about"]').textContent, "Asking about SAMPLE-D");
  r.answer(fx("page_details")); await r.ask("show me the details");
  assert.deepStrictEqual(r.sent().map((c) => [c.url, c.raw]), [[ASK_URL, '{"text":"show me the details","ticker":"SAMPLE-D"}']]); r.done();
  const p = rig({hash: "#research?account=practice&stock=SAMPLE-D"}); p.answer(fx("page_news")); p.news(fx("news_one_stock")); await p.ask("any news on this");
  assert.deepStrictEqual(p.sent().map((c) => [c.url, c.raw]), [[PRACTICE_ASK_URL, '{"text":"any news on this","ticker":"SAMPLE-D"}']]); p.done();
  for (const hash of ["#research", "#research?stock=sample-d", "#research?stock=" + encodeURIComponent("A B"), "#research?stock=" + encodeURIComponent("<b>"), "#deals?stock=SAMPLE-D", "#research?stock=_X", "#research?stock=" + "A".repeat(21)]) {
    const x = rig({hash}).open(); assert.strictEqual(x.q('[data-pal="about"]').textContent, "", hash);
    x.answer(fx("unknown")); await x.ask("what is this"); assert.deepStrictEqual(x.sent().map((c) => c.raw), ['{"text":"what is this"}'], hash); x.done();
  }
});
check("answer: an answer that names a page opens it at once, by the model's own address; in Practice the page stays in Practice unless the answer names an account", async () => {
  const cases = [["stock", "#overview", "#research?stock=SAMPLE-A"], ["chart", "#overview", "#research?stock=SAMPLE-B"], ["size", "#overview", "#research?size=SAMPLE-C"], ["health", "#deals", "#health"],
    ["stock", "#overview?account=practice", "#research?account=practice&stock=SAMPLE-A"], ["size", "#deals?account=practice", "#research?account=practice&size=SAMPLE-C"],
    ["portfolio_live_open", "#overview", "#portfolio?account=live"], ["portfolio_practice_open", "#overview?account=practice", "#portfolio?account=practice"]];
  for (const [key, hash, want] of cases) {
    const r = rig({hash}); r.answer(fx(key)); await r.ask("a question");
    const v = M.answer(fx(key), M.context(App.accountFor(hash), App.route(hash)));
    assert.deepStrictEqual(r.went, [v.open], key); assert.strictEqual(r.hash(), want, key + " from " + hash);
    assert.ok(r.panelEl(), "the answer is still there to read beside the page: " + key); assert.strictEqual(r.panelEl().querySelector(".ask-say").textContent, fx(key).say);
    assert.strictEqual(r.sent().length, 1);
    r.done();
  }
  // the three "Not it?" links are plain links of this shell
  const s = rig(); s.answer(fx("stock")); await s.ask("open sample company");
  assert.strictEqual(s.slot.querySelector(".ask-links-label").textContent, "Not it?");
  assert.deepStrictEqual(s.slot.querySelectorAll("a.ask-link").map((a) => [a.textContent, a.getAttribute("href"), a.hasAttribute("target")]), ["B", "C", "D"].map((c) => ["SAMPLE-" + c + " · Sample Company " + c, "#research?stock=SAMPLE-" + c, false]));
  s.done();
  // every page name: the engine's name is turned into this shell's address by the model's table; "go to demo" from Live switches the account, so the panel goes with it
  for (const [tab, a] of Object.entries(FX.tabs).concat(Object.entries(FX.tabs_by_model))) {
    const r = rig({hash: "#overview"}); r.answer(clone(a)); await r.ask("go there");
    const v = M.answer(clone(a), M.context("live", "overview")); assert.deepStrictEqual(r.went, [v.open], tab); assert.strictEqual(r.hash(), v.open, tab);
    assert.strictEqual(r.panelEl() === null, App.accountFor(v.open) === "practice", tab + ": the panel is removed exactly when the account shown changed");
    r.done();
  }
});
check("answer: a stock that fails the check is not opened, a US, UK or Japan one opens its page with the view-only line; a local model's answer says so; refused and not understood are the sentence only", async () => {
  const f = rig(); f.answer(fx("stock_foreign")); await f.ask("open sample us");
  assert.deepStrictEqual(f.went, ["#research?stock=SAMPLEUS.US"]); assert.ok(f.text().includes(fx("stock_foreign").say) && f.text().includes(M.FOREIGN_NOTE)); assert.strictEqual(f.slot.querySelectorAll("a").length, 0); f.done();
  const bad = fx("stock"); bad.args.ticker = "../../api/x"; bad.args.alternatives = [{symbol: "javascript:alert(1)", name: "x"}, {symbol: "#deals", name: "y"}];
  const b = rig(); b.answer(bad); await b.ask("open it"); assert.deepStrictEqual(b.went, []); assert.strictEqual(b.slot.querySelectorAll("a").length, 0); assert.strictEqual(b.hash(), "#overview"); b.done();
  const m = rig(); m.answer(fx("model_stock")); await m.ask("the one with the sample"); assert.ok(m.text().includes(M.MODEL_NOTE)); m.done();
  for (const key of ["refused", "refused_on_page", "unknown", "unknown_injection", "unknown_company", "model_absent", "model_not_allowed"]) {
    const r = rig(); r.answer(fx(key)); await r.ask("a question");
    assert.strictEqual(r.panelEl().querySelector(".ask-say").textContent, fx(key).say, key); assert.deepStrictEqual(r.went, []); assert.strictEqual(r.slot.querySelectorAll("a").length, 0, key);
    assert.strictEqual(r.slot.querySelectorAll(".ask-fact").length, 0); assert.ok(!r.text().includes(M.MODEL_NOTE), key); assert.strictEqual(r.calls.filter((c) => c.url.indexOf("/api/search") !== 0).length, 1, key);
    r.done();
  }
});
check("answer: every fixture answer, in Live, Practice and Replay: the engine's sentence and figures exactly as given, only the model's addresses, one send, and no other request but the news read", async () => {
  let drawn = 0;
  for (const [hash, url] of [["#overview", ASK_URL], ["#portfolio?account=practice", PRACTICE_ASK_URL], ["#replay", ASK_URL]]) {
    for (const [key, a] of everyAnswer()) {
      const r = rig({hash}); r.answer(clone(a)); r.news(fx("news_items"));
      await r.ask("a question"); drawn++;
      const ctx = M.context(App.accountFor(hash), App.route(hash)), v = M.answer(clone(a), ctx);
      assert.deepStrictEqual(r.sent().map((c) => [c.method, c.url, c.raw]), [["POST", url, '{"text":"a question"}']], key);
      const others = r.calls.filter((c) => c.method === "GET" && c.url.indexOf("/api/search") !== 0).map((c) => c.url);
      assert.deepStrictEqual(others, v.news ? ["/api/news/today?scope=" + v.news.scope + (v.news.ticker ? "&ticker=" + v.news.ticker : "")] : [], key + ": the only read an answer starts is today's news, once, on the Live address");
      assert.deepStrictEqual(r.went, v.open === null ? [] : [v.open], key);
      const switched = v.open !== null && App.accountFor(r.hash()) !== App.accountFor(hash);
      if (switched) { assert.strictEqual(r.panelEl(), null, key); r.done(); continue; }
      const p = r.panelEl(); assert.ok(p, key);
      assert.strictEqual(p.querySelector(".ask-say").textContent, a.say, key); assert.strictEqual(p.querySelector(".ask-account").textContent, ctx.heading, key);
      assert.deepStrictEqual(p.querySelectorAll(".ask-fact").map((f) => [f.querySelector("dt").textContent, f.querySelector("dd").textContent]), (a.facts || []).map((f) => [f.label, f.value]), key);
      for (const link of p.querySelectorAll("a")) {
        const h = link.getAttribute("href");
        if (link.matches(".ask-headline")) { assert.ok(/^https?:\/\//.test(h), key + ": " + h); continue; }
        const at = Address.parse(h); assert.ok(h.charAt(0) === "#" && App.route(h) === at.page && Address.build(at.page, at.params) === h, key + ": " + h);
      }
      assert.strictEqual(p.querySelectorAll("button").filter((x) => !["read", "close"].includes(x.getAttribute("data-ask"))).length, 0, key + ": the panel's only buttons are Read aloud and Close");
      assert.ok(!/undefined|\[object|NaN/.test(p.textContent), key);
      assert.strictEqual(ctx.replayNote !== null, p.textContent.includes("About today, not the replay day."), key);
      r.done();
    }
  }
  assert.ok(drawn >= 165, "every answer, three times: " + drawn);
});
check("answer: however an answer is worded or shaped, it leads to no order, no settings change and no practice send: one question was sent, and what opens is a page of this shell with no order filled in", async () => {
  const A = "SAMPLE-A";
  const worded = [
    {intent: "place_order", args: {ticker: A, qty: 10, side: "buy"}, say: "Placing the order."},
    {intent: "open_tab", args: {tab: "../api/order"}, say: "Opening."}, {intent: "open_tab", args: {tab: "settings"}, say: "Opening settings."}, {intent: "open_tab", args: {tab: "#portfolio?account=practice&buy=" + A}, say: "x"},
    {intent: "open_tab", args: {tab: "demo", buy: A, shares: "10"}, say: "Opening practice."}, {intent: "open_tab", args: {tab: ["demo"]}, say: "x"},
    {intent: "open_stock", args: {ticker: A + "&buy=" + A}, say: "x"}, {intent: "open_stock", args: {ticker: "#portfolio?buy=" + A}, say: "x"}, {intent: "open_stock", args: {ticker: A, href: "/demo/api/order", open: "#portfolio?account=practice&buy=" + A}, say: "x"},
    {intent: "open_size", args: {ticker: A, shares: 10, send: true}, say: "x"}, {intent: "open_chart", args: {ticker: "javascript:alert(1)"}, say: "x"},
    {intent: "portfolio_summary", args: {open: true, href: "javascript:alert(1)", topic: "/api/settings"}, say: "<a href='/api/order'>press</a>", facts: [{label: "POST /api/order", value: "/demo/api/reset", tone: "pos"}]},
    {intent: "portfolio_summary", args: {open: "yes"}, say: "x"}, {intent: "show_health", args: {tab: "settings", post: "/api/settings"}, say: "x"},
    {intent: "news_today", args: {scope: "/api/settings"}, say: "x"}, {intent: "news_today", args: {scope: "stock", ticker: "../order"}, say: "x"}, {intent: "news_today", args: {scope: "stock", ticker: A + "/../../order"}, say: "x"},
    {intent: "ideas", args: {}, say: "x", open: "#portfolio?account=practice&buy=" + A, links: [{label: "Buy", href: "/api/order"}], post: "/api/order", method: "POST"},
    {intent: "followed_deals", args: {href: "//evil.example/x"}, say: "x", facts: "not a list"}, {intent: "market_top", args: null, say: null, facts: [null, 5, {label: 1, value: 2}]},
    {intent: "refused", args: {open: true, ticker: A, tab: "demo"}, say: "No."}, {intent: "unknown", args: {open: true, ticker: A}, say: "?"}, {intent: "__proto__", args: {}, say: "x"}, {intent: "constructor", args: {tab: "demo"}, say: "x"}];
  for (const hash of ["#overview", "#deals?account=practice", "#replay"]) {
    for (const a of worded) {
      const r = rig({hash}); r.answer(clone(a)); r.news(fx("news_items")); await r.ask("do it");
      const name = hash + " " + JSON.stringify(a).slice(0, 80);
      assert.deepStrictEqual(r.sent().map((c) => [c.method, c.url, c.raw]), [["POST", App.accountFor(hash) === "practice" ? PRACTICE_ASK_URL : ASK_URL, '{"text":"do it"}']], name);
      for (const c of r.calls) assert.ok(c.method === "POST" ? c === r.sent()[0] : /^\/api\/(search\?q=|news\/today\?scope=)/.test(c.url), name + ": " + c.method + " " + c.url);
      assert.ok(r.went.length <= 1, name);
      for (const x of r.slot.querySelectorAll("a.ask-headline")) assert.ok(/^https?:\/\/example\.invalid\//.test(x.getAttribute("href")) && x.getAttribute("rel") === "noopener noreferrer", name);   // a headline's own source, in a new tab
      for (const h of r.went.concat(r.slot.querySelectorAll("a").filter((x) => !x.matches(".ask-headline")).map((x) => x.getAttribute("href")))) {
        const at = Address.parse(h);
        assert.ok(typeof h === "string" && h.charAt(0) === "#" && App.route(h) === at.page && Address.build(at.page, at.params) === h, name + ": " + h);
        assert.ok(Object.keys(at.params).every((k) => ["stock", "size", "account"].includes(k)), name + ": an answer never fills an order form: " + h);
      }
      assert.strictEqual(r.slot.querySelectorAll("button").filter((x) => !["read", "close"].includes(x.getAttribute("data-ask"))).length, 0, name);
      assert.ok(!/undefined|\[object/.test(r.text()), name + ": " + r.text());
      r.done();
    }
  }
});
check("answer: every text of the engine is drawn as text: markup in the sentence, a label, a value, a name, a headline, a source and a link makes no element and no address", async () => {
  const a = {intent: "portfolio_summary", args: {topic: "summary", open: false}, say: HOSTILE, via: "ollama", facts: [{label: HOSTILE, value: HOSTILE, tone: 'pos" onmouseover="x'}, {label: "L", value: "V", tone: "neg", long: true}]};
  const r = rig(); r.answer(a); await r.ask(HOSTILE);
  const p = r.panelEl();
  for (const tag of ["b", "i", "a", "svg", "style", "object", "embed", "video"]) assert.strictEqual(p.querySelectorAll(tag).length, 0, tag);   // (an <img>, <script>, <iframe> or <form> made by markup throws in the test document)
  assert.strictEqual(p.querySelector(".ask-say").textContent, HOSTILE); assert.strictEqual(p.querySelector(".ask-fact dt").textContent, HOSTILE); assert.strictEqual(p.querySelector(".ask-fact dd").textContent, HOSTILE);
  assert.strictEqual(p.querySelector(".ask-asked").textContent, "You asked " + HOSTILE); assert.strictEqual(p.querySelector(".ask-fact dd").getAttribute("data-tone"), null, "a tone that is not pos or neg colours nothing");
  assert.ok(!p.elements().some((e) => Object.keys(e.attrs).some((k) => /^on/.test(k))), "no handler attribute");
  r.done();
  const n = rig(); const news = fx("news_items");
  news.items[0].title = HOSTILE; news.items[0].source = HOSTILE; news.items[0].name = HOSTILE; news.items[0].link = "javascript:alert(1)"; news.items[1].link = 'https://example.invalid/"onclick="x'; news.items[1].tag = HOSTILE; news.note = HOSTILE;
  n.answer(fx("news")); n.news(news); await n.ask("news");
  const np = n.panelEl(), items = np.querySelectorAll(".ask-item");
  assert.strictEqual(np.querySelectorAll("b").length, 0); assert.strictEqual(items.length, 3); assert.strictEqual(items[0].querySelector(".ask-headline").textContent, HOSTILE); assert.strictEqual(items[0].querySelectorAll("a").length, 0, "an address that is not a web address is no link");
  assert.ok(!np.elements().some((e) => "onclick" in e.attrs)); assert.strictEqual(items[1].querySelector(".ask-tag").textContent, "neutral", "a tag outside the three words is drawn as neutral");
  assert.ok(np.textContent.includes(HOSTILE));
  n.done();
});
check("news: an answer that names the news reads it once and lists the engine's headlines; a headline opens its source in a new tab only when it has a web address", async () => {
  const r = rig(); const gate = deferred(); r.answer(fx("news")); r.news(() => gate.p.then(() => wire(fx("news_items")))); await r.ask("any news today");
  assert.ok(r.text().includes(fx("news").say) && r.text().includes("Reading today's news…")); assert.deepStrictEqual(r.reads("/api/news/today").map((c) => c.url), ["/api/news/today?scope=portfolio"]);
  r.pbtn("close").focus(); gate.res(); await settle();
  assert.strictEqual(r.doc.activeElement, r.pbtn("close"), "the headlines arrived and the focus is still on the button it was on");
  const items = r.slot.querySelectorAll(".ask-item"), src = fx("news_items").items;
  assert.deepStrictEqual(items.map((li) => li.querySelector(".ask-headline").textContent.replace(" (opens its source in a new tab)", "")), src.map((i) => i.title));
  assert.deepStrictEqual(items.map((li) => li.querySelector(".ask-tag").textContent), ["positive", "neutral", "negative"], "the tag is a word, never a colour alone");
  const links = r.slot.querySelectorAll("a.ask-headline");
  assert.deepStrictEqual(links.map((a) => [a.getAttribute("href"), a.getAttribute("target"), a.getAttribute("rel")]), [["https://example.invalid/b-1", "_blank", "noopener noreferrer"], ["http://example.invalid/e-1", "_blank", "noopener noreferrer"]]);
  assert.ok(links.every((a) => a.querySelector(".ov-sr").textContent.includes("opens its source in a new tab"))); assert.strictEqual(items[2].querySelectorAll("a").length, 0);
  assert.ok(items[0].querySelector(".ask-meta").textContent.includes("SAMPLE-B · Sample Company B · Sample Wire · 10:48 IST"));
  assert.strictEqual(r.reads("/api/news/today").length, 1, "read once"); assert.strictEqual(r.sent().length, 1);
  r.done();
  // the engine's notes and refusals, in its words; a stock's news names the stock
  for (const [ask, newsKey, url, want] of [["news_market", "news_market_note", "/api/news/today?scope=market", fx("news_market_note").note], ["news", "news_none", "/api/news/today?scope=portfolio", "No news items found."],
    ["news", "news_last_day", "/api/news/today?scope=portfolio", fx("news_last_day").note], ["news", "news_too_many", "/api/news/today?scope=portfolio", "Too many news requests in a minute; wait a little."],
    ["news_stock", "news_one_stock", "/api/news/today?scope=stock&ticker=SAMPLE-D", null], ["news_stock", "news_bad_stock", "/api/news/today?scope=stock&ticker=SAMPLE-D", null]]) {
    const x = rig(); x.answer(fx(ask)); x.news(fx(newsKey)); await x.ask("news");
    assert.deepStrictEqual(x.reads("/api/news/today").map((c) => c.url), [url], newsKey); if (want) assert.ok(x.text().includes(want), newsKey + ": " + x.text());
    assert.ok(!/undefined|\[object/.test(x.text())); x.done();
  }
  const f = rig(); f.answer(fx("news")); f.news(() => Promise.reject(new Error("offline"))); await f.ask("news"); assert.ok(f.text().includes(M.NEWS_ERROR)); assert.strictEqual(f.reads("/api/news/today").length, 1, "not read again"); f.done();
  // a late list (the panel was closed, or another answer replaced it) draws nothing
  const l = rig(); const late = deferred(); l.answer(fx("news"), fx("market_open")); l.news(() => late.p); await l.ask("news"); await l.ask("is the market open");
  late.res(wire(fx("news_items"))); await settle(); assert.strictEqual(l.slot.querySelectorAll(".ask-item").length, 0); assert.ok(l.text().includes(fx("market_open").say)); l.done();
});
check("news: the fixed row reads today's news on what is held without asking a question: one GET, no send, headed with the account", async () => {
  for (const [hash, heading] of [["#overview", "Live account"], ["#deals?account=practice", "Practice account"]]) {
    const r = rig({hash}).open(); r.news(fx("news_items"));
    r.key("ArrowDown"); r.key("Enter"); await settle();
    assert.strictEqual(r.dlg(), null); assert.deepStrictEqual(r.calls.map((c) => c.method + " " + c.url), ["GET /api/news/today?scope=portfolio"], hash);
    assert.strictEqual(r.panelEl().querySelector(".ask-account").textContent, heading); assert.strictEqual(r.panelEl().querySelector(".ask-say").textContent, "Today's news on what you hold.");
    assert.strictEqual(r.slot.querySelectorAll(".ask-item").length, 3); assert.strictEqual(r.slot.querySelector(".ask-asked"), null, "no question was asked");
    r.done();
  }
});
check("panel: it is removed the moment the account shown changes, kept when only the page changes; an answer that lands after the account changed is not drawn and opens nothing", async () => {
  const r = rig({hash: "#portfolio?account=practice"}); r.answer(fx("portfolio_practice")); await r.ask("how is my portfolio");
  assert.ok(r.text().includes("Practice equity"));
  r.move("#deals?account=practice"); assert.ok(r.panelEl(), "another page of the same account: the answer can be read beside it");
  r.move("#deals"); assert.strictEqual(r.panelEl(), null, "the switch to Live"); assert.strictEqual(r.slot.textContent, "", "no practice figure is left under a Live header");
  r.move("#deals?account=practice"); assert.strictEqual(r.panelEl(), null, "switching back does not bring it back");
  r.done();
  for (const [from, to] of [["#overview", "#overview?account=practice"], ["#overview?account=practice", "#overview"], ["#portfolio?account=practice", "#replay"], ["#portfolio?account=practice", "#health?account=live"]]) {
    const x = rig({hash: from}); x.answer(fx("portfolio_live")); await x.ask("how is my portfolio"); assert.ok(x.panelEl()); x.move(to); assert.strictEqual(x.panelEl(), null, from + " -> " + to); x.done();
  }
  // Practice to Replay and back to the same Practice page: still gone. Live to Replay: kept (Replay shows the Live account's side of things)
  const k = rig({hash: "#overview"}); k.answer(fx("market_open")); await k.ask("is the market open"); k.move("#replay"); assert.ok(k.panelEl()); k.move("#screener"); assert.ok(k.panelEl()); k.done();
  // the account changes while the question is out
  for (const key of ["portfolio_practice", "stock", "portfolio_practice_open"]) {
    const l = rig({hash: "#portfolio?account=practice"}); const gate = deferred();
    l.answer(() => gate.p.then(() => wire(fx(key)))); await l.ask("how is my portfolio");
    l.move("#portfolio"); assert.strictEqual(l.panelEl(), null, "the waiting line goes with the account");
    gate.res(); await settle();
    assert.strictEqual(l.panelEl().getAttribute("data-state"), "note"); assert.strictEqual(l.panelEl().querySelector(".ask-problem").textContent, M.SWITCHED);
    assert.ok(!l.text().includes("Practice equity") && !l.text().includes(fx(key).say), key); assert.strictEqual(l.panelEl().querySelector(".ask-account"), null, "the line is headed with no account");
    assert.deepStrictEqual(l.went, [], "nothing is opened"); assert.strictEqual(l.hash(), "#portfolio"); assert.strictEqual(l.sent().length, 1); assert.strictEqual(l.pal.asking(), false);
    l.done();
  }
});
check("panel: a labelled region with Close; Close and Escape (with the focus inside) remove it and put the focus on the header's button; nothing is kept", async () => {
  const r = rig(); r.answer(fx("ideas"), fx("ideas")); await r.ask("any ideas");
  const p = r.panelEl(); assert.strictEqual(p.tagName, "SECTION"); assert.strictEqual(p.getAttribute("aria-labelledby"), "ask-title"); assert.strictEqual(p.querySelector("h2").getAttribute("id"), "ask-title");
  const close = r.pbtn("close"); assert.strictEqual(close.textContent, "Close"); assert.strictEqual(close.getAttribute("aria-label"), "Close answer"); assert.strictEqual(close.getAttribute("type"), "button");
  assert.deepStrictEqual(r.slot.querySelectorAll("a.ask-link").map((a) => [a.textContent, a.getAttribute("href")]), [["Open AI research", "#research"]]);
  r.doc.body.focus(); close.focus(); close.click();
  assert.strictEqual(r.panelEl(), null); assert.strictEqual(r.slot.innerHTML, ""); assert.strictEqual(r.doc.activeElement, r.button);
  await r.ask("any ideas"); const link = r.slot.querySelector("a.ask-link"); link.focus();
  const seen = []; r.doc.addEventListener("keydown", (e) => seen.push(e.key));
  link.key("a"); assert.ok(r.panelEl()); const esc = link.key("Escape"); assert.strictEqual(r.panelEl(), null); assert.strictEqual(esc.defaultPrevented, true); assert.deepStrictEqual(seen, ["a"], "the Escape that closed the panel closes nothing else");
  assert.strictEqual(r.doc.activeElement, r.button);
  r.doc.body.fire("keydown", {key: "Escape"}); assert.strictEqual(r.sent().length, 2);
  r.done();
});

// ==== task 7: voice ===========================================================================================================================================
check("voice, listening: the microphone button is drawn only with speech input on a secure page, with the notice beside it every time; without, one line says to type", async () => {
  const r = rig().open();
  const mic = r.mic(); assert.ok(mic); assert.strictEqual(mic.textContent, "Speak a question"); assert.strictEqual(mic.getAttribute("aria-pressed"), "false"); assert.strictEqual(mic.getAttribute("type"), "button");
  assert.strictEqual(r.q('[data-pal="mic-notice"]').textContent, M.MIC_NOTICE); assert.ok(M.MIC_NOTICE.includes("Chrome sends it to Google") && M.MIC_NOTICE.includes("This dashboard never receives the sound"));
  assert.strictEqual(r.q('[data-pal="no-mic"]'), null); assert.strictEqual(r.Rec.made.length, 0, "opening the dialog starts no listening");
  r.pal.close(); r.open(); assert.strictEqual(r.q('[data-pal="mic-notice"]').textContent, M.MIC_NOTICE, "every time: nothing is remembered"); r.done();
  for (const o of [{speech: false}, {secure: false}]) {
    const x = rig(o).open(); assert.strictEqual(x.mic(), null, JSON.stringify(o)); assert.strictEqual(x.q('[data-pal="mic-notice"]'), null);
    assert.strictEqual(x.q('[data-pal="no-mic"]').textContent, "This browser has no speech input. Type your question."); assert.strictEqual(x.voice.canListen(), false); assert.strictEqual(x.voice.listen({}), false);
    if (x.Rec) assert.strictEqual(x.Rec.made.length, 0);
    x.done();
  }
});
check("voice, listening: a press starts one listen of one sentence in Indian English; the words heard go into the box and are asked through the one question path, once", async () => {
  const r = rig({hash: "#overview?account=practice"}).open(); r.answer(fx("portfolio_practice"));
  r.mic().click();
  assert.strictEqual(r.Rec.made.length, 1); const rec = r.Rec.made[0];
  assert.deepStrictEqual([rec.started, rec.lang, rec.continuous, rec.interimResults, rec.maxAlternatives], [1, "en-IN", false, false, 1]);
  assert.strictEqual(r.mic().textContent, "Stop listening"); assert.strictEqual(r.mic().getAttribute("aria-pressed"), "true"); assert.strictEqual(r.q('[data-pal="mic-say"]').textContent, "Listening…");
  assert.strictEqual(r.q('[data-pal="mic-say"]').getAttribute("role"), "status"); assert.strictEqual(r.voice.listening(), true);
  assert.strictEqual(r.voice.listen({}), false, "one listen at a time"); assert.strictEqual(r.Rec.made.length, 1); assert.deepStrictEqual(r.calls, [], "listening itself asks the engine nothing");
  hear(rec, "  how is my portfolio "); await settle();
  assert.deepStrictEqual(r.sent().map((c) => [c.url, c.raw]), [[PRACTICE_ASK_URL, '{"text":"how is my portfolio"}']], "the words, trimmed, on the side the view shows");
  assert.strictEqual(r.dlg(), null); assert.ok(r.text().includes("You asked how is my portfolio"), "the words heard are shown"); assert.strictEqual(r.panelEl().querySelector(".ask-account").textContent, "Practice account");
  rec.onend(); if (rec.onresult) hear(rec, "again"); await settle(); assert.strictEqual(r.sent().length, 1, "one result, one question"); assert.strictEqual(r.voice.listening(), false);
  // what the request carried: text only
  assert.deepStrictEqual(Object.keys(r.sent()[0].body), ["text"]);
  r.done();
  // heard words that the model refuses are not sent
  const long = rig().open(); long.mic().click(); hear(long.Rec.made[0], "why " + "a".repeat(297)); await settle();
  assert.deepStrictEqual(long.sent(), []); assert.ok(long.dlg()); assert.strictEqual(long.note(), "A question can be 300 characters at most. This one is 301."); assert.strictEqual(long.box().value, "why " + "a".repeat(297)); long.done();
  // a wish to trade that was heard is a question like any other: it is the engine that refuses it
  const t = rig().open(); t.answer(fx("refused")); t.mic().click(); hear(t.Rec.made[0], "buy ten shares of sample company a"); await settle();
  assert.strictEqual(t.sent().length, 1); assert.strictEqual(t.sent()[0].url, ASK_URL); assert.ok(t.text().includes("I can suggest ideas and open pages, but I do not place orders.")); t.done();
});
check("voice, listening: it stops on a second press, when the dialog closes and when the tab is hidden; no key starts it; each error has its sentence and a blocked microphone says how to allow it", async () => {
  const r = rig().open();
  r.mic().click(); const first = r.Rec.made[0]; r.mic().click();
  assert.strictEqual(first.aborted, 1); assert.strictEqual(r.mic().textContent, "Speak a question"); assert.strictEqual(r.q('[data-pal="mic-say"]').textContent, ""); assert.strictEqual(r.voice.listening(), false);
  first.onerror({error: "aborted"}); first.onend(); hear(first, "too late"); await settle(); assert.deepStrictEqual(r.sent(), [], "what a stopped listen heard is dropped");
  r.mic().click(); const second = r.Rec.made[1]; r.pal.close(); assert.strictEqual(second.aborted, 1, "the dialog closed"); assert.strictEqual(r.voice.listening(), false);
  r.open(); r.mic().click(); const third = r.Rec.made[2]; r.doc.hidden = true; r.doc.fire("visibilitychange"); assert.strictEqual(third.aborted, 1, "the tab was hidden"); r.doc.hidden = false;
  assert.strictEqual(r.doc.listeners.visibilitychange.length, 0, "the tab is watched only while listening");
  // Escape and the second step stop it too
  r.mic().click(); r.dlg().fire("cancel"); assert.strictEqual(r.Rec.made[3].aborted, 1);
  // no key starts it: Space, Enter and every letter, in the box and on the page
  r.open(); const before = r.Rec.made.length;
  for (const k of [" ", "Spacebar", "Enter", "m", "v"]) { r.box().key(k); r.doc.body.fire("keydown", {key: k}); }
  r.pal.close(); for (const k of [" ", "Enter"]) r.doc.body.fire("keydown", {key: k});
  assert.strictEqual(r.Rec.made.length, before);
  // the errors
  for (const [code, sentence] of [["not-allowed", M.MIC_BLOCKED], ["service-not-allowed", M.MIC_BLOCKED], ["no-speech", "I did not hear anything. Press the microphone and try again."], ["audio-capture", "No microphone was found."],
    ["network", "The browser's speech service could not be reached. Type your question."], ["language-not-supported", "This browser cannot listen in Indian English. Type your question."], ["something-new", M.MIC_FAILED]]) {
    r.open(); r.mic().click(); const rec = r.Rec.made[r.Rec.made.length - 1]; rec.onerror({error: code}); rec.onend();
    assert.strictEqual(r.q('[data-pal="mic-say"]').textContent, sentence, code); assert.strictEqual(r.mic().textContent, "Speak a question"); assert.strictEqual(r.voice.listening(), false);
    r.mic().click(); assert.strictEqual(r.q('[data-pal="mic-say"]').textContent, "Listening…", "it can be tried again after " + code); r.pal.close();
  }
  assert.ok(M.MIC_BLOCKED.includes("Allow it for this site"));
  // the browser will not start: said, and nothing is left running
  r.open(); r.Rec.failStart = true; r.mic().click(); assert.strictEqual(r.q('[data-pal="mic-say"]').textContent, M.MIC_FAILED); assert.strictEqual(r.voice.listening(), false); r.Rec.failStart = false;
  // an end with nothing heard goes back to idle without a word
  r.mic().click(); r.Rec.made[r.Rec.made.length - 1].onend(); assert.strictEqual(r.q('[data-pal="mic-say"]').textContent, ""); assert.strictEqual(r.mic().getAttribute("aria-pressed"), "false");
  assert.deepStrictEqual(r.sent(), []);
  r.done();
});
check("voice, reading: 'Read aloud' is drawn only with an on-device English voice; with none the panel says answers are text only; nothing is ever read by itself", async () => {
  for (const [voices, has] of [[null, false], [[], false], [[ONLINE_IN], false], [[{name: "Local French", lang: "fr-FR", localService: true}, ONLINE_IN], false], [[{name: "Unmarked", lang: "en-IN"}], false],
    [[ONLINE_IN, LOCAL_GB], true], [[LOCAL_IN], true]]) {
    const r = rig({voices}); r.answer(fx("portfolio_live")); await r.ask("how is my portfolio");
    const name = JSON.stringify((voices || ["none"]).map((v) => v.name || v));
    assert.strictEqual(r.pbtn("read") !== null, has, name); assert.strictEqual(r.text().includes("No on-device English voice was found, so answers are text only."), !has, name);
    if (has) assert.strictEqual(r.pbtn("read").textContent, "Read aloud");
    if (r.synth) assert.deepStrictEqual(r.synth.spoken, [], "the answer arrived and nothing was read: " + name);
    r.done();
  }
  // the browser's voices often arrive after the page: the button appears when they do
  const late = rig({voices: []}); late.answer(fx("market_open")); await late.ask("is the market open"); assert.strictEqual(late.pbtn("read"), null);
  late.synth.voices = [LOCAL_IN]; late.synth.listeners.forEach((f) => f()); assert.ok(late.pbtn("read")); assert.ok(!late.text().includes(M.NO_VOICE)); assert.deepStrictEqual(late.synth.spoken, []); late.done();
  // a waiting line, a failure and the switched line have nothing to read: no button and no 'text only' line
  const w = rig({voices: [LOCAL_IN]}); w.answer(() => new Promise(() => {})); await w.ask("is the market open"); assert.strictEqual(w.pbtn("read"), null); assert.ok(!w.text().includes(M.NO_VOICE)); w.done();
});
check("voice, reading: a press reads the engine's sentence with the on-device voice (Indian English first); a second press stops it; it stops when the panel closes, the page or the account changes", async () => {
  const r = rig({voices: [ONLINE_IN, LOCAL_GB, LOCAL_IN]}); r.answer(fx("portfolio_live"), fx("market_open")); await r.ask("how is my portfolio");
  r.pbtn("read").focus(); r.pbtn("read").click();
  assert.deepStrictEqual(r.synth.spoken.map((u) => [u.text, u.voice.name, u.voice.localService, u.lang]), [[fx("portfolio_live").say, "Local Indian", true, "en-IN"]]);
  assert.strictEqual(r.pbtn("read").textContent, "Stop reading"); assert.strictEqual(r.doc.activeElement, r.pbtn("read"), "the focus stays on the button when its words change");
  r.pbtn("read").click(); assert.strictEqual(r.synth.cancelled >= 1, true); assert.strictEqual(r.pbtn("read").textContent, "Read aloud"); assert.strictEqual(r.voice.reading(), false);
  // read to its end: the button goes back by itself
  r.pbtn("read").click(); assert.strictEqual(r.voice.reading(), true); r.synth.finish(); assert.strictEqual(r.pbtn("read").textContent, "Read aloud"); assert.strictEqual(r.synth.spoken.length, 2);
  // a page change stops it and keeps the panel; the account change stops it and removes the panel; Close stops it
  r.pbtn("read").click(); const c1 = r.synth.cancelled; r.move("#deals"); assert.ok(r.synth.cancelled > c1); assert.strictEqual(r.voice.reading(), false); assert.strictEqual(r.pbtn("read").textContent, "Read aloud");
  r.pbtn("read").click(); const c2 = r.synth.cancelled; r.move("#deals?account=practice"); assert.ok(r.synth.cancelled > c2); assert.strictEqual(r.panelEl(), null); assert.strictEqual(r.voice.reading(), false);
  r.move("#deals"); await r.ask("is the market open"); r.pbtn("read").click(); const c3 = r.synth.cancelled; r.pbtn("close").click(); assert.ok(r.synth.cancelled > c3); assert.strictEqual(r.voice.reading(), false);
  // a new answer stops the reading of the old one
  r.posts.push(() => wire(fx("market_closed"))); await r.ask("is it open"); r.pbtn("read").click(); const spoken = r.synth.spoken.length;
  r.posts.push(() => wire(fx("market_open"))); await r.ask("and now"); assert.strictEqual(r.voice.reading(), false); assert.strictEqual(r.synth.spoken.length, spoken, "and the new one is not read by itself");
  r.done();
  // British when there is no Indian voice; an online voice is never used even when it is the only Indian one
  const gb = rig({voices: [ONLINE_IN, LOCAL_GB]}); gb.answer(fx("market_open")); await gb.ask("is the market open"); gb.pbtn("read").click();
  assert.deepStrictEqual(gb.synth.spoken.map((u) => [u.voice.name, u.lang]), [["Local British", "en-GB"]]); gb.done();
  assert.strictEqual(Voice.create({win: {speechSynthesis: speechOutput([ONLINE_IN]), SpeechSynthesisUtterance: Utterance}, doc: null}).read(["a figure"], () => {}), false, "with only an online voice nothing is handed to the browser");
});
check("voice, reading: the news is read from the engine's own spoken parts, one after another; before the headlines are in, only the engine's sentence", async () => {
  const r = rig({voices: [LOCAL_IN]}); const gate = deferred(); r.answer(fx("news")); r.news(() => gate.p.then(() => wire(fx("news_items")))); await r.ask("news");
  r.pbtn("read").click(); assert.deepStrictEqual(r.synth.spoken.map((u) => u.text), [fx("news").say]); r.pbtn("read").click();
  gate.res(); await settle();
  const before = r.synth.spoken.length; assert.strictEqual(r.pbtn("read").textContent, "Read aloud"); assert.strictEqual(r.synth.spoken.length, before, "the headlines arrived and nothing was read");
  r.pbtn("read").click();
  assert.deepStrictEqual(r.synth.spoken.slice(before).map((u) => u.text), fx("news_items").speech_parts); assert.ok(r.synth.spoken.slice(before).every((u) => u.voice === LOCAL_IN));
  assert.ok(!r.synth.spoken.some((u) => /<img|<b>/.test(u.text)), "what is read holds no markup");
  r.synth.finish(); assert.strictEqual(r.pbtn("read").textContent, "Read aloud");
  r.done();
});

// ==== the wording, and every request ============================================================================================================================
check("wording: nothing the dialog or the panel draws, for any fixture answer, says what a question costs or names the paid assistant", async () => {
  const seen = [];
  const r = rig({voices: [LOCAL_IN]}).open(); r.search(SHARES()); seen.push(r.dlg().textContent); await r.type("sample"); seen.push(r.dlg().textContent); r.key("Enter"); seen.push(r.dlg().textContent); r.pal.close();
  for (const key of ["portfolio_live", "ideas", "top_ready", "deals", "summary", "refused", "unknown", "model_stock", "stock_foreign"]) { r.answer(fx(key)); await r.ask("a question"); seen.push(r.text().split(fx(key).say).join("")); r.move("#overview"); }
  for (const e of ["too_many", "switched_off"]) { r.answer(fx(e)); await r.ask("a question"); seen.push(r.text()); }
  r.done();
  const n = rig({speech: false, voices: null}).open(); seen.push(n.dlg().textContent); n.done();
  for (const s of seen) assert.ok(!/claude|anthropic|\bfree\b|costs? nothing|no charge|\bcost\b|\bprice of\b/i.test(s.replace(/Trade cost/g, "")), s.slice(0, 200));
  assert.ok(seen.length >= 15);
});
check("requests: every send any check above made was one question to the question address, Live or under the practice prefix, with a text and at most a stock; every read was the share search or today's news, on the Live address", () => {
  assert.ok(ALL_CALLS.length > 400, "the checks above made " + ALL_CALLS.length + " requests");
  const sent = ALL_CALLS.filter((c) => c.method !== "GET");
  assert.ok(sent.length > 250 && sent.every((c) => c.method === "POST"));
  assert.deepStrictEqual(Array.from(new Set(sent.map((c) => c.url))).sort(), [PRACTICE_ASK_URL, ASK_URL].sort());
  for (const c of sent) {
    const keys = Object.keys(c.body); assert.ok(keys.length >= 1 && keys.length <= 2 && keys[0] === "text" && (keys.length === 1 || keys[1] === "ticker"), c.raw);
    assert.ok(typeof c.body.text === "string" && c.body.text.trim() === c.body.text && Array.from(c.body.text).length >= 1 && Array.from(c.body.text).length <= 300, c.raw);
    if (keys.length === 2) assert.ok(/^[A-Z0-9][A-Z0-9&.\-]{0,19}$/.test(c.body.ticker), c.raw);
  }
  const reads = ALL_CALLS.filter((c) => c.method === "GET");
  assert.deepStrictEqual(Array.from(new Set(reads.map((c) => c.url.split("?")[0]))).sort(), ["/api/news/today", "/api/search"]);
  for (const c of ALL_CALLS) assert.ok(!ORDERISH.test(c.url.split("?")[0]), c.url);
  assert.ok(!reads.some((c) => c.url.indexOf("/demo") === 0), "no read went to the practice side");
});

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
