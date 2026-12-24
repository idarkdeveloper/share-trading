// The Run buttons of the Strategy lab (stage 9c) under Node: the choices and their limits, the one confirmation, what the engine's lists say about a run, and the page that sends.
// The page is drawn into the small test document of next_screener_dom.js, whose window cannot send anything. Invented names only, no network, no real clock.
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const M = require(path.join(dir, "pages", "strategy-run-model.js")), Run = require(path.join(dir, "pages", "strategy-run.js"));
const StrategyModel = require(path.join(dir, "pages", "strategy-model.js")), StrategyPage = require(path.join(dir, "pages", "strategy.js")), Results = require(path.join(dir, "pages", "strategy-results.js"));
const Address = require(path.join(dir, "state", "address.js")); const Loader = require(path.join(dir, "state", "loader.js"));
const {createDom, createTimers} = require("./next_screener_dom.js");
const fx = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "strategy-accounts.json"), "utf8")), fxt = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "strategy-tools.json"), "utf8"));
const failures = []; let n = 0; const queue = [];
const check = (name, f) => queue.push([name, f]);
const clone = (v) => JSON.parse(JSON.stringify(v)), flush = () => new Promise((r) => setTimeout(r, 5));
const NOW = Date.parse("2026-12-15T10:30:00+05:30"), iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00");
const HTML = (s) => s.replace(/<[^>]*>/g, " ");

const base = () => { const s = clone(fxt.state_full); s.running_jobs = []; s.jobs = []; s.settings.investors = ["Sample Investor One", "Sample Investor Two"]; return s; };
const good = {
  factor_backtest: {universe: "NIFTY200", years: 5, top: 20},
  signal_lab: {universe: "NIFTY50", years: 5, horizons: "5,20,60"},
  screen: {universe: "NIFTY200", top: 20, quality: false, value: false},
  backtest: {investor: "all followed", days: 365, horizons: "5,20,60", cost_bps: 50}
};

// ---- the model ------------------------------------------------------------------------------------------------------------------------------
check("the starting choices are the dashboard's own, and give exactly the keys and types that are sent", () => {
  for (const k of M.KINDS) { const c = M.check(k, M.defaults(k)); assert.strictEqual(c.ok, true, k); assert.deepStrictEqual(c.choices, good[k], k); }
  assert.deepStrictEqual(M.KINDS, ["factor_backtest", "signal_lab", "screen", "backtest"]);
});
check("every choice has its limits, each end allowed and one step past it refused with a sentence by its own field", () => {
  const at = (k, f, v) => M.check(k, Object.assign(M.defaults(k), {[f]: v}));
  for (const [k, f, lo, hi] of [["factor_backtest", "top", 3, 50], ["screen", "top", 5, 100], ["backtest", "days", 30, 1500], ["backtest", "cost_bps", 0, 500]]) {
    for (const v of [lo, hi]) { const c = at(k, f, " " + v + " "); assert.strictEqual(c.ok, true, k + f + v); assert.strictEqual(c.choices[f], v); }
    for (const v of [String(lo - 1), String(hi + 1), "", " ", "x", "1e2", "+5", "٣", null, undefined, 20, true]) { const c = at(k, f, v); assert.strictEqual(c.ok, false, k + f + v); assert.deepStrictEqual(Object.keys(c.errors), [f]); assert.ok(c.errors[f].includes(lo + " to " + hi)); assert.ok(!("choices" in c)); }
  }
  assert.strictEqual(at("screen", "top", "20.5").ok, false); assert.strictEqual(at("backtest", "cost_bps", "12.5").choices.cost_bps, 12.5);
  for (const k of ["factor_backtest", "signal_lab", "screen"]) for (const v of ["NIFTY9", "nifty50", "", null, "constructor", "__proto__"]) assert.deepStrictEqual(Object.keys(at(k, "universe", v).errors), ["universe"], k + v);
  for (const v of ["1", "10", "", 5]) assert.strictEqual(at("factor_backtest", "years", v).ok, false, String(v));
  assert.strictEqual(M.check("nothing", {}).ok, false); assert.strictEqual(M.check("screen", null).ok, false);
});
check("the days held are sorted, each once, one to five whole numbers from 1 to 250", () => {
  const h = (v) => M.check("backtest", Object.assign(M.defaults("backtest"), {horizons: v}));
  assert.strictEqual(h("60, 5 ,20,5").choices.horizons, "5,20,60"); assert.strictEqual(h("1").choices.horizons, "1"); assert.strictEqual(h("250").choices.horizons, "250");
  for (const v of ["", ",", "5,", "0", "251", "5;20", "5 20", "1,2,3,4,5,6", "-5", "5.5", null]) assert.deepStrictEqual(Object.keys(h(v).errors), ["horizons"], String(v));
});
check("an investor is all, a followed one, or one name typed; two names cannot be sent as one", () => {
  const w = (o) => M.check("backtest", Object.assign(M.defaults("backtest"), o));
  assert.strictEqual(w({who: "Sample Investor One"}).choices.investor, "Sample Investor One");
  assert.strictEqual(w({who: M.OTHER, other: "  Sample Person  "}).choices.investor, "Sample Person"); assert.strictEqual(w({who: M.OTHER, other: "S".repeat(80)}).ok, true);
  for (const v of ["", "  ", "One, Two", "S".repeat(81), "a\nb"]) assert.deepStrictEqual(Object.keys(w({who: M.OTHER, other: v}).errors), ["other"], v);
  assert.strictEqual(w({who: "Sample Investor One", other: "One, Two"}).ok, true, "a name typed and then not chosen is not looked at");
  assert.deepStrictEqual(M.followed({settings: {investors: ["A", "A", "", " B", 5, null, "other", "all followed", "C"]}}), ["A", "C"]); for (const v of [null, {}, {settings: null}, {settings: {investors: "A"}}]) assert.deepStrictEqual(M.followed(v), []);
});
check("the confirmation lists each choice, says it places no order and stops replays, and names the result it replaces", () => {
  const s = base();
  for (const k of M.KINDS) {
    const c = M.confirm(k, good[k], s, NOW); assert.ok(/^Run the .+\?$/.test(c.title)); assert.strictEqual(c.confirmLabel, "Run");
    assert.ok(c.body.includes("It places no order.") && c.body.includes("can take several minutes") && c.body.includes("A replay cannot be created or stepped until it ends."), k);
    assert.strictEqual(/lucky result/.test(c.body), k === "factor_backtest"); const last = c.rows[c.rows.length - 1]; assert.strictEqual(last.label, "Last result"); assert.ok(/^From .+IST.*, will be replaced$/.test(last.value), last.value);
    s[M.TOOLS[k].resultKey] = null; assert.strictEqual(M.confirm(k, good[k], s, NOW).rows.pop().value, "None yet");
  }
  const v = (k, c) => M.confirm(k, c, s, NOW).rows.map((r) => r.label + ": " + r.value).join("|");
  assert.strictEqual(v("backtest", good.backtest), "Investor: All followed investors|Days back: 365|Days held after a deal: 5, 20, 60|Cost of a buy and a sale: 50 bps|Last result: None yet");
  assert.strictEqual(v("screen", {universe: "NIFTYMIDCAP150", top: 5, quality: true, value: true}), "Index list: Nifty Midcap 150|Stocks to show: 5|Added factors: Quality and value|Last result: None yet");
});
check("a run is followed by its number and start time together; each way it can end has its own words", () => {
  const t0 = iso(NOW), run = {kind: "screen", id: 3, startedAt: t0}, job = (o) => Object.assign({id: 3, kind: "screen", started_at: t0, finished_at: null, ok: null, message: ""}, o), s = (o) => Object.assign({running_jobs: [], jobs: [], screen: null}, o);
  assert.strictEqual(M.ending(s({running_jobs: [job()], jobs: [job()]}), run), null); assert.strictEqual(M.ending(s({jobs: [job()]}), run), null, "listed with no end");
  assert.deepStrictEqual(M.ending(s({jobs: [job({ok: true})]}), run), {how: "done", text: "Factor screen: finished. The new result is on the page."});
  assert.deepStrictEqual(M.ending(s({jobs: [job({ok: false, message: "RuntimeError: x"})]}), run), {how: "failed", text: "Factor screen: the run failed. RuntimeError: x"});
  assert.strictEqual(M.ending(s({jobs: [job({started_at: iso(NOW + 9e5), ok: true})]}), run).how, "lost", "the same number after a restart is another run");
  assert.strictEqual(M.ending(s(), run).how, "lost"); assert.strictEqual(M.ending(s({screen: {at: iso(NOW - 1000)}}), run).how, "lost", "an older result is not this run's");
  assert.strictEqual(M.ending(s({screen: {at: iso(NOW + 1000)}}), run).how, "done");
  assert.strictEqual(M.ending(s({jobs: [4, 5, 6, 7, 8].map((id) => job({id, started_at: iso(NOW + 1000)}))}), run).how, "unknown");
  for (const v of [null, 5, {}, {jobs: "x", running_jobs: 3}, {jobs: [null, 5]}]) assert.strictEqual(M.ending(v, run).how, "lost");
});

// ---- the page -------------------------------------------------------------------------------------------------------------------------------
function rig(over) {
  over = over || {};
  const dom = createDom(), {doc, win} = dom, timers = createTimers(NOW), st = {data: over.data === undefined ? base() : over.data, fail: false, hold: null}, log = {state: [], sent: [], asked: [], toasts: []};
  doc.hidden = false; win.location.hash = "#strategy";
  let answer = over.answer || ((k) => { if (st.data.running_jobs.length === 0 && over.quiet !== true) st.data.running_jobs = [{id: 3, kind: k, started_at: iso(timers.now), message: ""}]; return Promise.resolve({started: true, id: 3, startedAt: iso(timers.now)}); }), agree = over.agree || (() => Promise.resolve(true));
  const send = (name) => (c) => { log.sent.push([name, c]); return answer(name, c); };
  const root = doc.createElement("div"); doc.body.appendChild(root);
  const page = StrategyPage.create({State: (o) => { log.state.push(o); const at = timers.now, out = () => st.fail ? Promise.reject({status: 0, message: "x"}) : Promise.resolve({data: clone(st.data), at}); return st.hold ? st.hold.then(out) : out(); },
    Strategy: {paperAccounts: () => Promise.resolve(clone(fx.paper)), runFactorBacktest: send("factor_backtest"), runSignalLab: send("signal_lab"), runScreen: send("screen"), runDeals: send("backtest")},
    Run, RunModel: M, Dialog: {open: (d) => { log.asked.push(d); return agree(d); }}, Toast: {show: (t, tone) => log.toasts.push([t, tone])}, Results, Loader, Model: StrategyModel, Address, Chart: {mount: () => ({destroy() {}})},
    history: dom.history, doc, win, now: () => timers.now, setInterval: timers.setInterval, clearInterval: timers.clearInterval});
  const r = {page, root, doc, st, log, timers, set answer(f) { answer = f; }, set agree(f) { agree = f; }};
  r.block = (k) => root.querySelector('[data-run="' + k + '"]'); r.button = (k) => r.block(k).querySelector("button[data-run-start]"); r.field = (k, f) => r.block(k).querySelector('[data-run-field="' + f + '"]');
  r.note = (k) => r.block(k).querySelector("[data-run-note]").textContent; r.title = (k) => r.block(k).querySelector("[data-run-title]").textContent;
  r.press = async (k) => { r.button(k).click(); await flush(); }; r.pass = async (ms) => { timers.advance(ms); await flush(); };
  r.open = async () => { await page.render(root); await flush(); return r; };
  return r;
}
const slotOf = (k) => M.TOOLS[k].slot;
check("each of the four tools has one closed Run block under its heading, whatever its result; the luck checks have none", async () => {
  for (const empty of [false, true]) {
    const s = base(); if (empty) for (const k of M.KINDS) s[M.TOOLS[k].resultKey] = null;
    const r = await rig({data: s}).open(); assert.strictEqual(r.root.querySelectorAll("[data-run]").length, 4);
    for (const k of M.KINDS) {
      const sec = r.root.querySelector('[data-slot="' + slotOf(k) + '"]'), order = sec.elements(); assert.strictEqual(sec.querySelectorAll("[data-run]").length, 1, k);
      assert.strictEqual(order.indexOf(sec.querySelector("[data-run-place]")), order.indexOf(sec.querySelector("h2")) + 1, "right under the heading");
      assert.ok(!r.block(k).querySelector("details").hasAttribute("open")); assert.strictEqual(r.title(k), empty ? "Run it" : "Run again"); assert.strictEqual(r.button(k).disabled, false);
      assert.strictEqual(r.button(k).textContent, "Run the " + M.TOOLS[k].name.toLowerCase());
      for (const f of M.TOOLS[k].fields) { const c = r.field(k, f.id); assert.ok(c && r.block(k).querySelector('label[for="' + c.id + '"]') || f.type === "tick", k + f.id); assert.ok(r.block(k).querySelector("#" + c.getAttribute("aria-describedby")), "its note exists"); }
    }
    assert.deepStrictEqual(log0(r), [0, 0, 0]); assert.strictEqual(r.root.querySelector('[data-slot="sg-validation"]').querySelectorAll("[data-run-place]").length, 0); r.page.leave();
  }
});
const log0 = (r) => [r.log.asked.length, r.log.sent.length, r.log.toasts.length];
check("a press asks once and sends one request with the choices; a No, a closed page or a second press sends nothing", async () => {
  for (const k of M.KINDS) {
    const r = await rig().open(); let say; r.agree = () => new Promise((ok) => { say = ok; });
    await r.press(k); assert.strictEqual(r.log.asked.length, 1); assert.strictEqual(r.button(k).disabled, true, "off while the question is open"); r.button(k).fire("click"); await flush(); assert.strictEqual(r.log.asked.length, 1);
    say(false); await flush(); assert.strictEqual(r.log.sent.length, 0); assert.strictEqual(r.button(k).disabled, false); assert.strictEqual(r.doc.activeElement, r.button(k), "the focus comes back");
    for (const odd of [undefined, "yes", 1, null]) { await r.press(k); say(odd); await flush(); assert.strictEqual(r.log.sent.length, 0, String(odd)); }
    await r.press(k); say(true); await flush(); assert.deepStrictEqual(r.log.sent, [[k, good[k]]]); assert.strictEqual(r.note(k), Run.STARTED); assert.strictEqual(r.button(k).textContent, "Running"); assert.strictEqual(r.button(k).disabled, true);
    r.button(k).fire("click"); await flush(); assert.strictEqual(r.log.sent.length, 1); r.page.leave();
  }
});
check("a wrong choice sends nothing, says why by the field and puts the person there; the words go when it is changed", async () => {
  const r = await rig().open(); r.field("backtest", "days").type("5"); r.field("backtest", "cost_bps").type("999"); await r.press("backtest");
  assert.deepStrictEqual(log0(r), [0, 0, 0]); const box = (f) => r.block("backtest").querySelector('[data-field="' + f + '"]');
  assert.ok(box("days").textContent.includes("Type a whole number from 30 to 1500.")); assert.strictEqual(r.doc.activeElement, r.field("backtest", "days")); assert.strictEqual(r.field("backtest", "days").getAttribute("aria-invalid"), "true");
  r.field("backtest", "days").type("90"); assert.ok(!box("days").hasAttribute("data-bad")); assert.ok(box("cost_bps").hasAttribute("data-bad")); r.field("backtest", "cost_bps").type("30");
  await r.press("backtest"); assert.deepStrictEqual(r.log.sent[0][1], {investor: "all followed", days: 90, horizons: "5,20,60", cost_bps: 30}); r.page.leave();
});
check("the followed investors are offered by name, escaped; another name opens its own box", async () => {
  const s = base(); s.settings.investors = ["Sample <b>One</b>", "Sample Two"]; const r = await rig({data: s}).open(), who = r.field("backtest", "who"), other = r.block("backtest").querySelector('[data-field="other"]');
  assert.deepStrictEqual(who.querySelectorAll("option").map((o) => o.textContent), ["All followed investors", "Sample <b>One</b>", "Sample Two", "Another name…"]); assert.strictEqual(r.block("backtest").querySelectorAll("b").length, 0);
  assert.strictEqual(other.hidden, true); who.choose(M.OTHER); assert.strictEqual(other.hidden, false); await r.press("backtest"); assert.strictEqual(r.log.asked.length, 0); assert.strictEqual(r.doc.activeElement, r.field("backtest", "other"));
  r.field("backtest", "other").type("Sample Person"); await r.press("backtest"); assert.strictEqual(r.log.sent[0][1].investor, "Sample Person"); r.page.leave();
  s.settings.investors = []; const e = await rig({data: s}).open(); assert.strictEqual(e.field("backtest", "who").querySelectorAll("option").length, 1, "nobody followed: only a typed name"); await e.press("backtest"); assert.strictEqual(e.log.sent.length, 0); e.page.leave();
});
check("a refusal is shown in the engine's own words, the button works again, and nothing is sent again by itself", async () => {
  const r = await rig({answer: () => Promise.resolve({started: false, message: "3 research tools are already running (at most 3 at once); try again when one finishes."})}).open(); await r.press("screen");
  assert.strictEqual(r.note("screen"), "Not started. 3 research tools are already running (at most 3 at once); try again when one finishes."); assert.strictEqual(r.button("screen").disabled, false); await r.pass(300000); assert.strictEqual(r.log.sent.length, 1);
  r.answer = () => Promise.reject({status: 400, message: "years must be 1 to 10"}); await r.press("screen"); assert.strictEqual(r.note("screen"), "Not started. years must be 1 to 10"); assert.strictEqual(r.log.toasts.length, 0); r.page.leave();
});
check("no clear answer: the page says it does not know, keeps the button off until a later read, then says what the engine lists; never a second send", async () => {
  for (const err of [{status: 0, message: "The engine did not answer in time."}, {status: 500, message: "x"}, {status: 202}, null, undefined]) for (const going of [true, false]) {
    const r = await rig({answer: () => Promise.reject(err)}).open(); let go; r.st.hold = new Promise((ok) => { go = ok; });
    await r.press("signal_lab"); assert.strictEqual(r.note("signal_lab"), Run.UNKNOWN); assert.strictEqual(r.button("signal_lab").disabled, true); assert.deepStrictEqual(r.log.state[r.log.state.length - 1], {fresh: true});
    if (going) r.st.data.running_jobs = [{id: 1, kind: "signal_lab", started_at: iso(NOW), message: ""}];
    r.st.hold = null; go(); await flush(); assert.strictEqual(r.log.sent.length, 1); assert.strictEqual(r.button("signal_lab").disabled, going);
    assert.ok(r.note("signal_lab").startsWith(going ? "A run is in progress, started 10:30 IST" : "No run of this tool is in progress now. Check the time of the result"), r.note("signal_lab")); r.page.leave();
  }
});
check("no clear answer and the read fails too: the button stays off until a read comes", async () => {
  const r = await rig({answer: () => Promise.reject({status: 0})}).open(); r.st.fail = true; await r.press("screen"); assert.strictEqual(r.note("screen"), Run.UNKNOWN); assert.strictEqual(r.button("screen").disabled, true);
  await r.pass(10000); assert.strictEqual(r.button("screen").disabled, true); r.st.fail = false; await r.pass(10000); assert.strictEqual(r.button("screen").disabled, false); assert.strictEqual(r.log.sent.length, 1); r.page.leave();
});
check("while a run goes the page reads every 10 seconds, then every 60; the end is told once, by the page and one toast", async () => {
  const r = await rig().open(); assert.strictEqual(r.timers.liveIntervals(), 1); let c = r.log.state.length; await r.pass(50000); assert.strictEqual(r.log.state.length, c, "nothing goes: not read before 60 seconds"); await r.pass(10000); assert.strictEqual(r.log.state.length, c + 1);
  const at = iso(r.timers.now), job = {id: 3, kind: "screen", started_at: at, finished_at: null, ok: null, message: "Reading 5 of 20"}; r.answer = () => { r.st.data.running_jobs = [job]; r.st.data.jobs = [job]; return Promise.resolve({started: true, id: 3, startedAt: at}); };
  await r.press("screen"); c = r.log.state.length; for (let i = 1; i <= 3; i++) { await r.pass(10000); assert.strictEqual(r.log.state.length, c + i); } assert.strictEqual(r.timers.liveIntervals(), 1); assert.ok(r.root.querySelector('[data-slot="sg-screen"]').textContent.includes("Reading 5 of 20"));
  r.st.data.running_jobs = []; r.st.data.jobs = [Object.assign({}, job, {ok: true, finished_at: iso(r.timers.now)})]; await r.pass(10000);
  assert.deepStrictEqual(r.log.toasts, [["Factor screen: finished. The new result is on the page.", "profit"]]); assert.strictEqual(r.button("screen").disabled, false); c = r.log.state.length; await r.pass(50000); assert.strictEqual(r.log.state.length, c); await r.pass(10000);
  assert.strictEqual(r.log.state.length, c + 1); assert.strictEqual(r.log.toasts.length, 1); r.page.leave(); assert.strictEqual(r.timers.live(), 0);
});
check("a slow read is waited for: no second read begins on top of it, and a hidden tab reads nothing", async () => {
  const s = base(); s.running_jobs = [{id: 1, kind: "backtest", started_at: iso(NOW), message: ""}]; const r = await rig({data: s}).open(); let go; r.st.hold = new Promise((ok) => { go = ok; }); let c = r.log.state.length;
  assert.strictEqual(r.button("backtest").disabled, true, "a run started elsewhere counts"); await r.pass(30000); assert.strictEqual(r.log.state.length, c + 1); r.st.hold = null; go(); await flush(); await r.pass(10000); assert.strictEqual(r.log.state.length, c + 2);
  r.doc.hidden = true; await r.pass(60000); assert.strictEqual(r.log.state.length, c + 2); r.page.leave();
});
check("a failed run and a lost run say so, in the engine's words, with nothing read as markup", async () => {
  for (const [jobs, text, tone] of [[[{id: 3, kind: "screen", started_at: iso(NOW), finished_at: iso(NOW), ok: false, message: "RuntimeError: <img src=x> no answer"}], "Factor screen: the run failed. RuntimeError: <img src=x> no answer", "loss"], [[], "Factor screen: the dashboard restarted, so this run was lost.", "warning"]]) {
    const r = await rig({quiet: true}).open(); r.st.data.screen = null; r.st.data.jobs = jobs; await r.press("screen"); assert.strictEqual(r.note("screen"), text); assert.deepStrictEqual(r.log.toasts, [[text, tone]]); assert.strictEqual(r.button("screen").disabled, false); r.page.leave();
  }
});
check("what is typed, the open fold, the focus and the caret stay when the section is drawn again", async () => {
  const s = base(); const r = await rig({data: s}).open(), f = r.field("backtest", "days"), el = r.block("backtest"); f.focus(); f.type("123"); f.setSelectionRange(1, 2);
  r.st.data.running_jobs = [{id: 1, kind: "backtest", started_at: iso(NOW), message: "one"}]; await r.pass(60000); assert.ok(r.root.querySelector('[data-slot="sg-deals"]').textContent.includes("a new run started 10:30 IST: one"));
  assert.strictEqual(r.block("backtest"), el, "the same element"); assert.strictEqual(r.root.querySelectorAll('[data-run="backtest"]').length, 1); assert.strictEqual(r.doc.activeElement, f); assert.strictEqual(f.value, "123"); assert.deepStrictEqual([f.selectionStart, f.selectionEnd], [1, 2]); r.page.leave();
});
check("leaving and coming back: the choices and the run being followed are remembered, nothing is sent, and its end is told then", async () => {
  const r = rig(); await r.open(); const job = {id: 3, kind: "screen", started_at: iso(NOW), message: ""}; r.answer = () => { r.st.data.running_jobs = [job]; return Promise.resolve({started: true, id: 3, startedAt: iso(NOW)}); };
  r.field("screen", "top").type("33"); await r.press("screen"); r.page.leave(); assert.strictEqual(r.timers.live(), 0);
  r.st.data.running_jobs = []; r.st.data.jobs = [Object.assign({finished_at: iso(NOW), ok: true}, job)]; r.timers.now += 1000; await r.open();
  assert.strictEqual(r.log.sent.length, 1); assert.strictEqual(r.field("screen", "top").value, "33"); assert.strictEqual(r.log.toasts.length, 1); assert.strictEqual(r.button("screen").disabled, false); r.page.leave();
});
check("an answer that lands after the page is left starts no read and no timer", async () => {
  let ok; const r = await rig({answer: () => new Promise((f) => { ok = f; })}).open(); await r.press("screen"); r.page.leave(); const c = r.log.state.length; ok({started: true, id: 3, startedAt: iso(NOW)}); await flush(); assert.strictEqual(r.log.state.length, c); assert.strictEqual(r.timers.live(), 0);
});
check("the page reads and starts nothing by itself: an hour open sends nothing", async () => { const r = await rig().open(); await r.pass(3600000); assert.deepStrictEqual(log0(r), [0, 0, 0]); r.page.leave(); });

(async () => {
  for (const [name, f] of queue) { n++; try { await f(); } catch (e) { failures.push(name + ": " + (e && e.stack ? e.stack.split("\n").slice(0, 6).join("\n") : e)); } }
  console.log(JSON.stringify({n, failures}));
})();
