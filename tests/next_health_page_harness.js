// Drives the System health page (stage 9, part B) in trading_agent/ui/next/ under Node: the real page over the real Health service and the real Api client, with a fetch double that
// answers from the fixtures the engine built with fakes (tests/fixtures/next/health.json), a small document model (tests/next_screener_dom.js) and fake timers.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_health.py. Invented names only. Nothing here can reach a network: the globals that send throw.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const Api = require(path.join(dir, "services", "api-client.js"));
const HealthService = require(path.join(dir, "services", "health-service.js"));
const Format = require(path.join(dir, "components", "format.js"));
Format.requireClock(true);
const HealthModel = require(path.join(dir, "pages", "health-model.js"));
const HealthView = require(path.join(dir, "pages", "health-view.js"));
const HealthPage = require(path.join(dir, "pages", "health.js"));
const AddressModule = require(path.join(dir, "state", "address.js"));
const Loader = require(path.join(dir, "state", "loader.js"));
const AppShell = require(path.join(dir, "app.js"));
const {createDom, createTimers, NO_SEND} = require("./next_screener_dom.js");

const failures = []; let n = 0;
const pending = [];
function check(name, fn, ms) { n++; pending.push({name, fn, ms}); }
const LIMIT_MS = 20000;
let finished = false;
process.on("unhandledRejection", (e) => { failures.push("a page promise was rejected: " + (e && e.message || e)); });
process.on("exit", () => { if (!finished) { failures.push("harness stopped before every check finished (a check never settled)"); console.log(JSON.stringify({n, failures})); process.exitCode = 1; } });
function withLimit(p, ms) {
  let timer;
  const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("did not finish within " + (ms || LIMIT_MS) + " ms")), ms || LIMIT_MS); });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}
// From here on nothing may send: Node's own globals throw if used, as do the window double's and the elements that load or submit
for (const k of NO_SEND) Object.defineProperty(globalThis, k, {configurable: true, writable: true, value: function () { throw new Error("the health page tried to use " + k); }});

const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "health.json"), "utf8"));
const clone = (v) => JSON.parse(JSON.stringify(v));
const STATES = Object.keys(raw);
const NOW = Date.parse("2026-12-15T11:00:00+05:30"), EVENING = Date.parse("2026-12-15T20:00:00+05:30");
const clockOf = (k) => (k === "closed_seen" || k === "closed_dead" ? EVENING : NOW);
const MARKUP = "<img src=x onerror=alert(1)>";
const NA = "Not available";
const PATHS = {health: "/api/health", freshness: "/api/freshness", integration: "/api/integration", approvals: "/api/approvals"};
const ALLOWED = Object.values(PATHS);
const SECTIONS = ["hl-summary", "hl-watch", "hl-canary", "hl-sources", "hl-groww", "hl-note"];
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };
const squash = (s) => String(s).replace(/\s+/g, " ").trim();
const rejected = (v) => v !== null && typeof v === "object" && v.__error !== undefined;

// ---- the rig: the page, the real service over a fetch double, the shell's own poller and visibility helpers, fake timers --------------------------------------------------------------------
// o.state      the fixture state the engine's answers come from (default healthy)
// o.answer     (path, nth) -> {status, body} to override one answer (nth counts from 0 for that path)
// the only buttons a page that reads may hold: Refresh, Try again, and the two tabs (exactly two, inside .hl-tabs: a button that merely carries data-tab elsewhere is not a tab)
function onlyReadingButtons(r) {
  const tabs = r.qa(".hl-tabs button");
  if (tabs.length !== 2 || tabs.map((b) => b.getAttribute("data-tab")).join() !== "health,settings") return false;
  return r.qa("button").every((b) => b.getAttribute("data-action") === "refresh" || b.getAttribute("data-retry") !== null || tabs.includes(b));
}
function pageRig(o) {
  o = o || {};
  const key = o.state || "healthy", a = raw[key];
  const dom = createDom(), timers = createTimers(o.start || clockOf(key)), root = dom.doc.createElement("main");
  dom.doc.body.appendChild(root);
  const calls = [], stateCalls = [], held = new Set(), waiting = [], failing = new Set(), counts = {}, lastFailed = new Set();
  let inflight = {}, maxInflight = {}, alive = false, stateHeld = false, stateWaiting = [], stateFail = false;
  const shell = {listeners: []};
  const body = (p) => ({"/api/health": a.health, "/api/freshness": a.freshness, "/api/integration": a.integration, "/api/approvals": a.approvals}[p]);
  const answerOf = (p) => {
    const nth = counts[p] = (counts[p] === undefined ? 0 : counts[p] + 1);
    if (failing.has(p)) return {status: 500, body: {error: "The engine could not answer (sample)."}};
    if (typeof o.answer === "function") { const x = o.answer(p, nth); if (x) return x; }
    const b = body(p);
    return rejected(b) ? {status: b.__error.status, body: {error: b.__error.message}} : {status: 200, body: clone(b)};
  };
  const answered = (p) => { const x = answerOf(p); if (x.status >= 400) lastFailed.add(p); else lastFailed.delete(p); return x; };
  const fetchDouble = (url, init) => {
    const p = String(url);
    calls.push({path: p, method: init && init.method, hidden: dom.doc.hidden === true, at: timers.now, alive, body: init && init.body, repeat: lastFailed.has(p)});
    inflight[p] = (inflight[p] || 0) + 1; maxInflight[p] = Math.max(maxInflight[p] || 0, inflight[p]);
    const done = (x) => { inflight[p] -= 1; return {ok: x.status >= 200 && x.status < 300, status: x.status, text: () => Promise.resolve(JSON.stringify(x.body))}; };
    if (held.has(p)) return new Promise((resolve) => { waiting.push({path: p, release: () => resolve(done(answered(p)))}); });
    return Promise.resolve(done(answered(p)));
  };
  const Health = HealthService.create(Api.create({fetch: fetchDouble}));
  const stateOf = () => { const sb = o.stateBody !== undefined ? o.stateBody : a.state; return rejected(sb) ? Promise.reject({status: sb.__error.status, message: sb.__error.message}) : Promise.resolve(clone(sb)); };
  const App = {
    makePoller: AppShell.makePoller, makeVisibility: AppShell.makeVisibility,
    stateData: (opts) => {
      stateCalls.push({opts, hidden: dom.doc.hidden === true, at: timers.now, alive});
      if (stateFail) return Promise.reject({status: 500, message: "The engine could not answer (sample)."});
      if (stateHeld) return new Promise((resolve, reject) => { stateWaiting.push(() => stateOf().then(resolve, reject)); });
      return stateOf();
    },
    onShellView: (f) => { shell.listeners.push(f); return () => { const i = shell.listeners.indexOf(f); if (i >= 0) shell.listeners.splice(i, 1); }; }
  };
  Object.assign(dom.win, {setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, setInterval: timers.setInterval, clearInterval: timers.clearInterval, history: dom.history});
  // deps exactly as the registration block of the page builds them (the page itself never sees window or document), over the document model; the clock is the fake one
  const ticks = [];   // every tick function the page handed the poller: a timer callback that was already due when the page was left or hidden can still be run late
  const deps = Object.assign({}, HealthPage.browserDeps(dom.win, dom.doc, {Health, Model: HealthModel, Loader, App, Settings: o.Settings, Address: AddressModule}), {now: () => timers.now});
  if (typeof o.hash === "string") deps.hash = () => o.hash;   // (the browser reads the address from the document's own address; the document model has none)
  const makePoller = deps.makePoller; deps.makePoller = (opts) => { ticks.push(opts.tick); return makePoller(opts); };
  const page = HealthPage.create(deps);
  const r = {dom, root, timers, calls, stateCalls, page, deps, shell, held, failing, key, fetchDouble, lastFailed, ticks};
  r.maxInflight = () => maxInflight;
  r.render = async () => { alive = true; lastFailed.clear(); const p = page.render(root); if (held.size === 0 && !stateHeld) await p; await settle(); };   // (a read held by the test is not waited for)
  r.open = r.render;
  r.leave = () => { page.leave(); alive = false; };
  r.hold = (...ps) => ps.forEach((p) => held.add(p));
  r.releaseAll = async () => { held.clear(); const w = waiting.splice(0); w.forEach((x) => x.release()); await settle(); };
  r.holdState = () => { stateHeld = true; };
  r.releaseState = async () => { stateHeld = false; const w = stateWaiting.splice(0); w.forEach((f) => f()); await settle(); };
  r.failState = (v) => { stateFail = v; };
  r.advance = async (ms) => { timers.advance(ms); await settle(); };
  r.hide = async () => { dom.doc.hidden = true; dom.doc.fire("visibilitychange"); await settle(); };
  r.show = async () => { dom.doc.hidden = false; dom.doc.fire("visibilitychange"); await settle(); };
  r.shellPaints = async () => { shell.listeners.slice().forEach((f) => f({})); await settle(); };
  r.q = (sel) => root.querySelector(sel); r.qa = (sel) => root.querySelectorAll(sel);
  r.text = (sel) => { const e = root.querySelector(sel); return e ? squash(e.textContent) : null; };
  r.sec = (id) => root.querySelector('[data-section="' + id + '"]');
  r.secText = (id) => { const e = r.sec(id); return e ? squash(e.textContent) : null; };
  r.click = async (sel) => { const e = root.querySelector(sel); if (!e) throw new Error("no element " + sel); e.click(); await settle(); return e; };
  r.pageText = () => { const out = []; (function walk(e) { for (const c of e.children) { if (c.tag === "#text") out.push(c._text); else walk(c); } })(root); return squash(out.join(" ")); };
  r.live = () => r.text('[data-role="live"]');
  r.paths = (from) => calls.slice(from || 0).map((c) => c.path);
  r.counts = (from) => { const m = {}; calls.slice(from || 0).forEach((c) => { m[c.path] = (m[c.path] || 0) + 1; }); return m; };
  return r;
}
const ONE_EACH = (m) => ALLOWED.every((p) => m[p] === 1) && Object.keys(m).length === 4;

// ---- the backstop and the shape of the page ---------------------------------------------------------------------------------------------------------------------------------------------------
check("the page's deps: frozen, narrow, with no window, document, history or Api in them", () => {
  const dom = createDom();
  const deps = HealthPage.browserDeps(dom.win, dom.doc, {Health: {}, Model: {}, Loader: {}, App: {}, Settings: {}, Address: {}});
  assert.ok(Object.isFrozen(deps));
  assert.deepStrictEqual(Object.keys(deps).sort(), ["Health", "Loader", "Model", "activeElement", "hash", "hidden", "makePoller", "makeSettings", "makeVisibility", "now", "onShellView", "onVisibility", "readState", "setAddress"]);
  for (const k of ["win", "doc", "window", "document", "history", "App", "Api", "fetch", "post", "settingsPost", "replayPost", "replayGet"]) assert.ok(!(k in deps), k + " is not handed to the page");
  assert.deepStrictEqual(HealthPage.SECTIONS, SECTIONS); assert.deepStrictEqual(HealthPage.READS, ["health", "freshness", "integration", "approvals", "state"]);
  assert.deepStrictEqual(Object.keys(HealthPage).sort(), ["READS", "SECTIONS", "browserDeps", "create"]);
});
check("the document model's backstop: nothing the page's document can reach sends, or makes an element that loads or submits", () => {
  const dom = createDom();
  for (const k of NO_SEND) { assert.throws(() => dom.win[k]("/x"), /tried to use/, k); assert.throws(() => globalThis[k]("/x"), /tried to use/, "global " + k); }
  for (const t of ["form", "script", "img", "iframe", "link", "meta"]) assert.throws(() => { dom.doc.body.innerHTML = "<p>a</p><" + t + " src=x>"; }, /tried to make/, t);
});

// ---- every fixture state draws, in order, with its own words ------------------------------------------------------------------------------------------------------------------------------------------
check("health page: every fixture state draws without error, in the six sections in order, with each read made once, and no stray word", async () => {
  for (const key of STATES) {
    const r = pageRig({state: key}); await r.render();
    const ids = r.qa("[data-section]").map((e) => e.getAttribute("data-section"));
    assert.deepStrictEqual(ids, SECTIONS.filter((id) => id !== "hl-note" || raw[key].health.note !== undefined && typeof raw[key].health.note === "string" && raw[key].health.note !== ""), key + ": the sections in order (the note only when the engine has one)");
    assert.ok(ONE_EACH(r.counts()), key + ": one read of each of the four paths: " + JSON.stringify(r.counts()));
    assert.strictEqual(r.stateCalls.length, 1, key + ": one shared state read");
    const t = r.pageText();
    assert.ok(!/\bundefined\b|\bNaN\b|\[object|\bnull\b/.test(t), key + ": no stray word in: " + (/\bundefined\b|\bNaN\b|\[object|\bnull\b/.exec(t) || [])[0]);
    assert.ok(!/Nothing needs you/i.test(t), key + ": the page never says nothing needs you");
    assert.strictEqual(r.qa("img, script, iframe, form, a").length, 0, key + ": no element that loads, submits or links");
    r.leave();
  }
});
check("health page: 'Needs you' is the engine's number as given at the top; unknown or unreadable never read as ok or fine", async () => {
  for (const key of STATES) {
    const a = raw[key], r = pageRig({state: key}); await r.render();
    const head = r.text('[data-role="needs"]'), want = rejected(a.health) ? NA : "Needs you: " + (typeof a.health.needs_you === "number" ? Format.number(a.health.needs_you) : NA);
    assert.strictEqual(head, key === "failed_reads" ? "Needs you: Not available" : want, key);
    if (key !== "failed_reads") assert.ok(r.qa('[data-section]')[0].getAttribute("data-section") === "hl-summary" && r.q('[data-section="hl-summary"] [data-role="needs"]'), key + ": it is the first thing in the first section");
    // a row or card whose status is unknown or unreadable never carries the words ok or fine
    for (const row of r.qa("li.hl-row")) {
      const chip = squash(row.querySelector(".hl-state").textContent);
      if (/^\S?\s*(Unknown|File unreadable)/.test(chip)) assert.ok(!/\b(ok|fine|healthy|all good)\b/i.test(squash(row.textContent)), key + ": " + squash(row.textContent));
    }
    const ws = r.q('[data-role="watch-status"]');
    if (ws && /Unknown|File unreadable/.test(ws.textContent)) assert.ok(!/\b(ok|fine|healthy)\b/i.test(r.secText("hl-watch").replace(/The two reads of the watch service differ[^:]*: the worse one is shown\./, "")), key + ": the watch card of an unknown or unreadable watch service says " + r.secText("hl-watch"));
    r.leave();
  }
});
check("health page: the healthy state says what it knows, with no banner and every source grouped by its own status", async () => {
  const r = pageRig({state: "healthy"}); await r.render();
  assert.strictEqual(r.text('[data-role="needs"]'), "Needs you: 0");
  assert.strictEqual(r.qa(".hl-banner").length, 0);
  assert.ok(r.text('[data-role="watch-status"]').includes("OK"), r.text('[data-role="watch-status"]')); assert.ok(r.secText("hl-watch").includes("seen 10:59 IST") && !/Last seen 10:59 IST/.test(r.secText("hl-watch").replace("Watch service seen", "")) , r.secText("hl-watch"));
  const groups = r.qa(".hl-group").map((g) => squash((g.querySelector("h3") || g.querySelector("summary")).textContent));
  const counts = raw.healthy.health.counts; assert.ok(groups.length >= 2);
  const model = HealthModel.sources(raw.healthy.health, NOW);
  assert.deepStrictEqual(r.qa(".hl-group").map((g) => g.querySelectorAll("li.hl-row").length), model.groups.map((g) => g.count), "the groups and the rows are the model's, in the engine's order");
  assert.deepStrictEqual(r.qa("li.hl-row .hl-name").map((e) => squash(e.textContent)), model.groups.flatMap((g) => g.rows.map((x) => x.name)), "no row dropped or moved");
  assert.ok(r.secText("hl-canary").includes("Integration: ok 08:35 · 11 passed, 1 skipped") && r.secText("hl-canary").includes("Ran 08:35 IST"));
  assert.strictEqual(r.qa("li.hl-step").length, 12); assert.strictEqual(r.qa('li.hl-step[data-word="skipped"]').length, 1);
  assert.strictEqual(r.text("#section-hl-note-title"), "About these readings"); assert.ok(r.secText("hl-note").includes(raw.healthy.health.note));
  void counts; r.leave();
});
check("health page: the stop is a banner in the engine's own words, with the release line once; the waiting-raise note is kept", async () => {
  const r = pageRig({state: "halted"}); await r.render();
  const b = r.qa(".hl-banner");
  assert.deepStrictEqual(b.map((e) => e.getAttribute("data-kind")), ["halt", "note"]);
  const said = raw.halted.health.halt.text; assert.ok(squash(b[0].textContent).includes(said));
  assert.strictEqual(r.pageText().split("kill-switch --release").length - 1, 1, "the release line is said once, not twice");
  assert.ok(squash(b[1].textContent).includes("A waiting raise to ₹90,000 was cancelled")); assert.strictEqual(b[0].getAttribute("data-tone"), "loss");
  assert.ok(squash(b[0].textContent).startsWith("✕Stopped") || squash(b[0].textContent).includes("Stopped"), "a word, not only a colour");
  r.leave();
});
check("health page: the day brake on, and the day brake that cannot be measured counts as on (and says so)", async () => {
  let r = pageRig({state: "day_brake"}); await r.render();
  assert.ok(r.text('.hl-banner[data-kind="day_brake"]').includes("The day brake is on: the live account fell 3.8% from the previous close, so there are no new buys until the next session."), r.text(".hl-banner"));
  r.leave();
  r = pageRig({state: "day_brake_unknown"}); await r.render();
  const t = r.text('.hl-banner[data-kind="day_brake"]'); assert.ok(t.includes("cannot be measured today, so it counts as on") && t.includes("no new buys"), t);
  r.leave();
});
check("health page: damaged money files show the engine's own buys_off sentence", async () => {
  const r = pageRig({state: "damaged_money"}); await r.render();
  assert.ok(r.text('.hl-banner[data-kind="buys_off"]').includes(raw.damaged_money.approvals.buys_off), r.text(".hl-banner"));
  assert.strictEqual(r.q('.hl-banner[data-kind="buys_off"]').getAttribute("data-tone"), "loss"); r.leave();
});
check("health page: the pre-market check: failed, skipped, passed counts and each step; the buy-hold reason, including the damaged failure record", async () => {
  let r = pageRig({state: "canary_failed"}); await r.render();
  assert.ok(r.secText("hl-canary").includes("1 failed, 10 passed, 1 skipped"), r.secText("hl-canary"));
  assert.ok(r.text('[data-role="buy-hold"]').includes("Buys are held") && r.text('[data-role="buy-hold"]').includes(raw.canary_failed.integration.canary));
  assert.strictEqual(r.qa('li.hl-step[data-word="failed"]').length, 1); assert.ok(r.text('li.hl-step[data-word="failed"]').includes("Yahoo prices") && r.text('li.hl-step[data-word="failed"]').includes("Failed"));
  assert.strictEqual(r.q('[data-role="canary-line"]').getAttribute("data-tone"), "loss"); r.leave();
  r = pageRig({state: "canary_skipped"}); await r.render();
  assert.ok(r.secText("hl-canary").includes("7 passed, 5 skipped"), r.secText("hl-canary")); assert.strictEqual(r.qa('li.hl-step[data-word="skipped"]').length, 5);
  assert.ok(r.qa('li.hl-step[data-word="skipped"]').every((e) => e.textContent.includes("Skipped")), "a skipped step says so in words"); assert.ok(!r.q('[data-role="buy-hold"]')); r.leave();
  r = pageRig({state: "damaged_flag"}); await r.render();
  assert.ok(r.text('[data-role="buy-hold"]').includes("the pre-market failure record could not be read; buys are held"), r.text('[data-role="buy-hold"]')); r.leave();
  r = pageRig({state: "canary_unreadable"}); await r.render();
  assert.ok(r.secText("hl-canary").includes("Integration: result file unreadable") && !/passed/.test(r.secText("hl-canary")), r.secText("hl-canary")); r.leave();
  r = pageRig({state: "nothing_recorded"}); await r.render();
  assert.ok(r.secText("hl-canary").includes("Integration: not run yet") && r.qa("li.hl-step").length === 0); r.leave();
});
check("health page: the watch service: last seen after the close, unknown with no heartbeat, unreadable in its own words", async () => {
  let r = pageRig({state: "closed_seen"}); await r.render();
  assert.ok(r.secText("hl-watch").includes("Market closed. Last seen 19:58 IST (2 min ago).") && r.secText("hl-watch").includes("Last seen 19:58 IST (2 min ago)"), r.secText("hl-watch")); r.leave();
  r = pageRig({state: "closed_dead"}); await r.render();
  assert.ok(r.text('[data-role="watch-status"]').includes("Late") && r.secText("hl-watch").includes("No heartbeat since 14:00 IST (6 h ago)"), r.secText("hl-watch")); r.leave();
  r = pageRig({state: "unknown"}); await r.render();
  assert.ok(r.text('[data-role="watch-status"]').includes("Unknown") && r.text('[data-role="watch-status"]').includes("Needs you") && r.secText("hl-watch").includes("No heartbeat from the watch service on this machine"), r.secText("hl-watch"));
  assert.ok(!/not seen/i.test(r.secText("hl-watch")), "a missing heartbeat is unknown, not 'not seen'"); r.leave();
  r = pageRig({state: "unreadable"}); await r.render();
  assert.ok(r.text('[data-role="watch-status"]').includes("File unreadable") && r.secText("hl-watch").includes("watch_alive.json could not be read.")); assert.ok(!/not run yet|not seen/i.test(r.secText("hl-watch") + r.secText("hl-canary") + r.secText("hl-sources")), "a damaged file is never 'not run yet' or 'not seen'"); r.leave();
});
check("health page: a status word the page has never seen reads 'Unknown (word)' in the warning tone, never as fine; the engine's needs_you stands", async () => {
  const r = pageRig({state: "unknown_status"}); await r.render();
  assert.ok(r.text('[data-role="watch-status"]').includes("Unknown (paused)"), r.text('[data-role="watch-status"]'));
  const g = r.qa(".hl-group").find((x) => x.querySelector("h3").textContent.includes("Unknown (quarantined)"));
  assert.ok(g && g.getAttribute("data-tone") === "warning" && g.querySelector(".hl-chip").getAttribute("data-tone") === "warning");
  assert.strictEqual(r.text('[data-role="needs"]'), "Needs you: 1"); r.leave();
});
check("health page: Groww logins: the meter is the engine's counts and thresholds, the levels are the engine's, the token lines say only what the saved file knows", async () => {
  for (const [key, level] of [["healthy", "OK"], ["logins_amber", "Amber"], ["logins_red", "Red"], ["logins_stopped", "Stopped"]]) {
    const r = pageRig({state: key}); await r.render();
    const g = raw[key].health.groww.logins, m = r.q("meter");
    assert.ok(m, key);
    assert.deepStrictEqual([m.getAttribute("min"), m.getAttribute("max"), m.getAttribute("low"), m.getAttribute("high"), m.getAttribute("optimum"), m.getAttribute("value")], ["0", String(g.limit), String(g.warn_at), String(g.red_at), "0", String(g.sent)], key);
    assert.strictEqual(r.text('[data-role="meter-label"]'), "Groww token requests today: " + g.sent + " of " + g.limit);
    assert.ok(r.text('[data-role="level"]').includes(level), key + ": " + r.text('[data-role="level"]')); r.leave();
  }
  let r = pageRig({state: "token_times"}); await r.render();
  assert.ok(r.secText("hl-groww").includes("Saved token created") && r.secText("hl-groww").includes("expires") && r.secText("hl-groww").includes("This page cannot tell whether Groww still accepts it; it never logs in to Groww."), r.secText("hl-groww"));
  assert.ok(!/token (is )?(valid|works|working|good)/i.test(r.secText("hl-groww")), "never says the token works"); r.leave();
  r = pageRig({state: "token_expired"}); await r.render(); assert.ok(r.secText("hl-groww").includes("The saved file says this token has expired.")); r.leave();
  r = pageRig({state: "cooldown"}); await r.render(); assert.ok(r.text('[data-role="cooldown"]').includes("Token requests are paused until 11:40 IST.") && r.text('[data-role="cooldown"]').includes("Groww refused the login"), r.text('[data-role="cooldown"]')); r.leave();
  r = pageRig({state: "logins_unreadable"}); await r.render(); assert.ok(r.text('[data-role="log-unreadable"]').includes("The login log could not be read: the count below may be too low.")); r.leave();
  r = pageRig({state: "logins_skipped_lines"}); await r.render(); assert.ok(/lines? of the login log (is|are) not (an )?entr/.test(r.text('[data-role="log-skipped"]')), r.text('[data-role="log-skipped"]')); r.leave();
  r = pageRig({state: "logins_this_process"}); await r.render(); assert.ok(r.text('[data-role="this-process"]') !== null && r.text('[data-role="this-process"]').length > 10); r.leave();
  r = pageRig({state: "nothing_recorded"}); await r.render(); assert.ok(r.secText("hl-groww").includes("Groww is not set up on this machine.")); r.leave();
});
check("health page: a missing figure reads Not available and an empty optional text prints nothing", async () => {
  const r = pageRig({state: "fields_missing"}); await r.render();
  const t = r.pageText(); assert.ok(t.includes(NA), "Not available is said"); assert.ok(!/\bundefined\b|\bNaN\b|\bnull\b/.test(t));
  assert.strictEqual(r.qa("li").filter((e) => squash(e.textContent) === "").length, 0, "no empty list item"); assert.strictEqual(r.qa("p").filter((e) => squash(e.textContent) === "" && !e.getAttribute("data-role")).length, 0, "no empty paragraph");
  assert.ok(r.text('[data-role="needs"]') === "Needs you: Not available", r.text('[data-role="needs"]')); assert.ok(!r.sec("hl-note"), "no note, no section"); r.leave();
});

// ---- the Data sources groups: the ones that need attention are open and first; "OK" and "Not configured" are folded (display only) -------------------------------------------------------------------------
check("health page: sources that need attention are always open and first, in the engine's order; OK and Not configured are folded, with the engine's own count in the summary, and no source is dropped", async () => {
  for (const key of STATES) {
    const a = raw[key]; if (rejected(a.health) || !Array.isArray(a.health.sources)) continue;
    const r = pageRig({state: key}); await r.render();
    const model = HealthModel.sources(a.health, NOW), quietOf = (g) => (g.status === "ok" || g.status === "off") && g.held !== true, attention = model.groups.filter((g) => !quietOf(g)), quiet = model.groups.filter(quietOf);   // (a group with a source that has a back-off is not folded either)
    const all = r.qa('[data-section="hl-sources"] .hl-group');
    assert.deepStrictEqual(all.map((g) => g.tag), attention.map(() => "div").concat(quiet.map(() => "details")), key + ": attention groups first (open, never folded), then the folded ones");
    assert.deepStrictEqual(all.slice(0, attention.length).map((g) => squash(g.querySelector(".hl-word").textContent)), attention.map((g) => g.display || g.title), key + ": the groups that need attention, in the engine's order");
    const folded = r.qa("details.hl-group");
    assert.deepStrictEqual(folded.map((d) => d.getAttribute("data-fold-group")), quiet.map((g) => g.status), key + ": one fold for each quiet group, in the engine's order");
    folded.forEach((d, i) => {
      assert.ok(!d.hasAttribute("open"), key + ": a folded group starts shut");
      const sum = d.querySelector("summary"), g = quiet[i], want = g.title + " · " + g.count + (g.count === 1 ? " source" : " sources");
      assert.ok(sum && squash(sum.textContent).endsWith(want), key + ": the summary says " + (sum && squash(sum.textContent)) + ", expected it to end " + want);
      assert.ok(sum.getAttribute("tabindex") === null || Number(sum.getAttribute("tabindex")) >= 0, "the summary can take focus");
      assert.strictEqual(d.querySelectorAll("li.hl-row").length, g.count, key + ": every source of the group is in the page though the group is shut");
      if (a.health.counts && typeof a.health.counts[g.status] === "number") assert.strictEqual(a.health.counts[g.status], g.count, key + ": the summary's figure is the engine's own count");
    });
    assert.strictEqual(r.qa("li.hl-row").length, model.groups.reduce((n, g) => n + g.count, 0), key + ": not one source hidden from the page's count");
    assert.deepStrictEqual(r.qa("li.hl-row .hl-name").length, a.health.sources.length, key);
    r.leave();
  }
});
check("health page: the fold's summary is a native summary at least 44 px high with a visible focus ring, and no engine word reaches an attribute of the fold", async () => {
  const css = fs.readFileSync(path.join(dir, "styles", "health.css"), "utf8");
  const rule = /\.hl-fold > summary[^{]*\{([^}]*)\}/.exec(css); assert.ok(rule, "the summary has its own rule");
  assert.ok(/min-height:\s*44px/.test(rule[1]), "44 px high"); assert.ok(/\.hl-fold > summary:focus-visible[^{]*\{[^}]*outline:\s*2px/.test(css), "a visible ring when focused");
  const r = pageRig({state: "hostile"}); await r.render();
  for (const d of r.qa("details")) assert.ok(["ok", "off"].includes(d.getAttribute("data-fold-group")) && ["ok", "off"].includes(d.querySelector("summary").getAttribute("data-fold")));
  r.leave();
});
check("health page: a fold the person opened stays open (and one left shut stays shut) when a poll redraws the sources; focus on its summary stays on it", async () => {
  let k = 0;
  const r = pageRig({state: "healthy", answer: (p) => { if (p !== PATHS.health) return null; k++; const h = clone(raw.healthy.health); h.sources.forEach((s) => { if (s.status === "ok") s.detail = "poll " + k; }); return {status: 200, body: h}; }});
  await r.render();
  const ok = () => r.q('details[data-fold-group="ok"]'), off = () => r.q('details[data-fold-group="off"]');
  assert.ok(ok() && off() && !ok().hasAttribute("open") && !off().hasAttribute("open"));
  ok().setAttribute("open", ""); r.q('summary[data-fold="ok"]').focus();
  assert.ok(r.secText("hl-sources").includes("poll 1"));
  await r.advance(60000);
  assert.ok(r.secText("hl-sources").includes("poll 2"), "the poll did redraw the sources (the answer changed)");
  assert.ok(ok().hasAttribute("open"), "an opened fold is not shut by a poll"); assert.ok(!off().hasAttribute("open"), "a shut fold is not opened by a poll");
  assert.ok(r.dom.doc.activeElement === r.q('summary[data-fold="ok"]'), "the keyboard stays on the summary it was on");
  ok().removeAttribute("open"); await r.advance(60000); assert.ok(!ok().hasAttribute("open"), "a fold the person shut stays shut");
  await r.click('[data-action="refresh"]'); assert.ok(!ok().hasAttribute("open") && !off().hasAttribute("open"));
  r.leave();
  const again = pageRig({state: "healthy"}); await again.render(); assert.ok(!again.q('details[data-fold-group="ok"]').hasAttribute("open"), "a new visit starts shut"); again.leave();
});
check("health page: a status word the page has never seen is never folded: its group is open and first", async () => {
  const r = pageRig({state: "unknown_status"}); await r.render();
  const first = r.qa('[data-section="hl-sources"] .hl-group')[0]; assert.strictEqual(first.tag, "div"); assert.ok(first.textContent.includes("Unknown (quarantined)"));
  assert.deepStrictEqual(r.qa("details").map((d) => d.getAttribute("data-fold-group")), ["ok", "off"]); r.leave();
});

// ---- hostile text, the status chips, the headings ---------------------------------------------------------------------------------------------------------------------------------------------------------
check("health page: every engine string is escaped: the hostile fixture makes no element, and its text is on the page as text", async () => {
  const r = pageRig({state: "hostile"}); await r.render();   // (the document model throws if markup from the page's strings makes an img, script, iframe, form, link or meta)
  assert.strictEqual(r.qa("img, script, iframe, form, link, meta, a").length, 0);
  const t = r.pageText(); assert.ok(t.split(MARKUP).length - 1 >= 4, "the engine's words are there as text: " + (t.split(MARKUP).length - 1));
  assert.ok(!r.root.innerHTML === false); assert.ok(!r.root.innerHTML.includes("<img"), "no raw markup in what the page wrote");
  for (const e of r.root.elements()) for (const k of Object.keys(e.attrs)) assert.ok(!/^on/i.test(k), "no inline handler: " + k);
  r.leave();
  // the same through every view function, with the markup in each text the engine copies from a file
  const V = HealthView, bad = (s) => !s.includes("<img") || /&lt;img/.test(s);
  const g = HealthModel.groww({groww: {configured: true, logins: {sent: 1, limit: 150, warn_at: 100, red_at: 140, stop_at: 145, level: "ok", last: [{at: "2026-12-15T10:00:00+05:30", host: MARKUP, result: MARKUP}], skipped_lines: 1}, note: MARKUP, token: null, cooldown: {until: "2026-12-15T12:00:00+05:30", reason: MARKUP, status: 429}, unreadable: [MARKUP], this_process: {uncounted: true, note: MARKUP}}}, NOW);
  assert.ok(bad(V.growwHtml(g))); assert.ok(V.growwHtml(g).split("&lt;img").length - 1 >= 5);
  assert.ok(bad(V.noticeHtml("hl-watch", [{what: MARKUP, reason: MARKUP, failedAt: MARKUP, shownFrom: MARKUP, shownAge: MARKUP}])));
  assert.ok(bad(V.statusChip(MARKUP)) && V.statusChip(MARKUP).includes("Unknown (&lt;img"));
});
check("health page: no status depends on colour alone: every chip is a word with a symbol, and every tone-bearing item has words", async () => {
  for (const key of STATES) {
    const r = pageRig({state: key}); await r.render();
    for (const c of r.qa(".hl-chip")) { const w = c.querySelector(".hl-word"), g = c.querySelector(".hl-glyph"); assert.ok(w && squash(w.textContent) !== "" && g && g.getAttribute("aria-hidden") === "true" && squash(g.textContent) !== "", key + ": a chip needs a word and a symbol"); }
    for (const e of r.root.elements().filter((x) => ["loss", "warning", "profit"].includes(x.getAttribute("data-tone")))) assert.ok(squash(e.textContent).replace(/[✕⚠✓?◷↷–]/g, "").trim() !== "", key + ": a tone with no words on <" + e.tag + ">");
    r.leave();
  }
});
check("health page: headings are in order (h2 for each section, h3 under it), each section is a region named by its heading, and the Stop is not touched", async () => {
  const r = pageRig({state: "healthy"}); await r.render();
  const hs = r.qa("h2, h3, h4, h5, h6").map((e) => [e.tag, squash(e.textContent)]);
  let level = 1; for (const [tag] of hs) { const l = +tag[1]; assert.ok(l <= level + 1, "heading " + tag + " after h" + level); level = l; }
  assert.deepStrictEqual(hs.filter(([t]) => t === "h2").map(([, x]) => x), ["What needs you", "Watch service", "Pre-market check", "Data sources", "Groww logins", "About these readings"]);
  for (const s of r.qa("section")) assert.ok(s.getAttribute("aria-labelledby") && r.q("#" + s.getAttribute("aria-labelledby")));
  assert.ok(r.qa("h2").every((h) => h.getAttribute("tabindex") === "-1"), "a heading takes focus when the button that had it is gone");
  assert.ok(r.q('[data-role="live"]').getAttribute("role") === "status" && r.q('[data-role="live"]').getAttribute("aria-live") === "polite");
  assert.ok(!r.root.querySelector("#stop") && onlyReadingButtons(r), "no button but Refresh, Try again and the two tabs: nothing here sends");
  r.leave();
});

// ---- times in IST, whatever the browser's zone (the harness runs under two zones) ----------------------------------------------------------------------------------------------------------------------------
check("health page: every time on the page is IST, by the page's own clock, whatever the browser's zone", async () => {
  const r = pageRig({state: "healthy"}); await r.render();
  assert.ok(r.secText("hl-watch").includes("seen 10:59 IST (0 min ago)")); assert.ok(r.secText("hl-canary").includes("Ran 08:35 IST")); assert.ok(r.text('[data-role="asof"]') === "As of 11:00 IST", r.text('[data-role="asof"]'));
  assert.strictEqual(r.text('[data-role="readat"]'), "Last read 11:00 IST");
  assert.ok(!/\b(AM|PM|GMT|UTC|EST|EDT)\b/.test(r.pageText())); r.leave();
  const later = pageRig({state: "healthy", start: NOW + 3 * 86400000}); await later.render();
  assert.ok(later.secText("hl-watch").includes("Last seen 15 Dec, 10:59 IST"), later.secText("hl-watch")); later.leave();
});

// ---- read only: the four reads, polling, hidden, leaving, failing, overlapping ------------------------------------------------------------------------------------------------------------------------------------
check("health page: the reads are exactly the four GETs of the service (and the shell's shared state read): no body, no other path, no POST", async () => {
  const r = pageRig(); await r.render(); await r.advance(60000); await r.click('[data-action="refresh"]');
  assert.ok(r.calls.length >= 12);
  assert.ok(r.calls.every((c) => c.method === "GET" && ALLOWED.includes(c.path) && c.body === undefined), JSON.stringify(r.calls.filter((c) => !(c.method === "GET" && ALLOWED.includes(c.path)))));
  assert.ok(r.stateCalls.every((c) => c.opts && (c.opts.fresh === true || typeof c.opts.maxAgeMs === "number")));
  r.leave();
});
check("health page: every 60 seconds, exactly four reads (and one shared state read), never before", async () => {
  const r = pageRig(); await r.render();
  assert.ok(ONE_EACH(r.counts()));
  const base = r.calls.length, sbase = r.stateCalls.length;
  await r.advance(59999); assert.strictEqual(r.calls.length, base, "nothing at 59.999 s");
  await r.advance(1); assert.strictEqual(r.calls.length - base, 4); assert.ok(ONE_EACH(r.counts(base))); assert.strictEqual(r.stateCalls.length - sbase, 1);
  assert.deepStrictEqual(r.stateCalls.slice(1).map((c) => c.opts), [{maxAgeMs: 60000}], "a tick shares the shell's own recent read of the state");
  await r.advance(60000); assert.strictEqual(r.calls.length - base, 8);
  for (let i = 0; i < 5; i++) await r.advance(60000);   // (each minute's answers land before the next tick, as in a browser)
  assert.strictEqual(r.calls.length - base, 8 + 20);
  assert.strictEqual(r.timers.liveIntervals(), 1, "one timer");
  r.leave();
});
check("health page: a hidden tab reads nothing; coming back reads once and goes on", async () => {
  const r = pageRig(); await r.render(); const base = r.calls.length;
  await r.hide(); assert.strictEqual(r.timers.liveIntervals(), 0, "the poller stops while hidden");
  await r.advance(10 * 60000); assert.strictEqual(r.calls.length, base, "nothing while hidden"); assert.strictEqual(r.stateCalls.length, 1);
  await r.shellPaints(); assert.strictEqual(r.stateCalls.length, 1, "not even the state, while hidden");
  await r.show(); assert.strictEqual(r.calls.length - base, 4, "coming back reads each thing once"); assert.ok(ONE_EACH(r.counts(base)));
  assert.strictEqual(r.timers.liveIntervals(), 1);
  await r.advance(60000); assert.strictEqual(r.calls.length - base, 8, "and the 60-second poll goes on");
  assert.ok(r.calls.every((c) => c.hidden === false)); r.leave();
});
check("health page: opened in a hidden tab, it reads nothing until the tab is shown", async () => {
  const r = pageRig(); r.dom.doc.hidden = true; await r.render();
  assert.strictEqual(r.calls.length, 0); assert.strictEqual(r.stateCalls.length, 0); assert.ok(r.secText("hl-watch").includes("Not read yet"), r.secText("hl-watch"));
  await r.advance(5 * 60000); assert.strictEqual(r.calls.length, 0);
  await r.show(); assert.ok(ONE_EACH(r.counts())); assert.ok(r.secText("hl-watch").includes("Watch service") || r.q('[data-role="watch-status"]')); r.leave();
});
check("health page: leaving the page reads nothing more, takes every listener and timer off, and a late answer draws nothing; coming back reads once", async () => {
  const r = pageRig(); r.hold(PATHS.health); await r.render();
  const base = r.calls.length; assert.ok(r.calls.some((c) => c.path === PATHS.health));
  const html = r.root.innerHTML; r.leave();
  assert.strictEqual(r.timers.liveIntervals(), 0, "the poller is stopped"); assert.strictEqual(r.dom.doc.liveListeners(), 0, "no listener left on the document"); assert.strictEqual(r.shell.listeners.length, 0, "no shell listener left");
  await r.releaseAll(); assert.strictEqual(r.root.innerHTML, html, "an answer that lands after leaving draws nothing");
  await r.advance(5 * 60000); await r.hide(); await r.show(); await r.shellPaints(); assert.strictEqual(r.calls.length, base, "nothing is read after leaving"); assert.strictEqual(r.stateCalls.length, 1);
  await r.render(); assert.strictEqual(r.calls.length - base, 4, "returning reads once"); r.leave();
});
check("health page: no two reads of the same thing are out at once, and a tick while one is out reads nothing for it", async () => {
  const r = pageRig(); r.hold(PATHS.integration); await r.render();
  assert.ok(r.secText("hl-canary").includes("Loading"), "the section whose read is out says it is loading: " + r.secText("hl-canary"));
  const base = r.calls.length; await r.advance(60000); await r.advance(60000);
  assert.deepStrictEqual(r.counts(base), {"/api/health": 2, "/api/freshness": 2, "/api/approvals": 2}, "the held read is not asked again");
  await r.click('[data-action="refresh"]'); assert.strictEqual(r.counts(base)["/api/integration"], undefined, "not even by Refresh");
  await r.releaseAll(); assert.strictEqual(r.maxInflight()[PATHS.integration], 1); assert.ok(r.secText("hl-canary").includes("Integration: ok 08:35"));
  for (const p of ALLOWED) assert.strictEqual(r.maxInflight()[p], 1, p); r.leave();
});
check("health page: a failed read is shown on its own section with the reason and a Try again; the other sections keep their data; it is never read again by itself", async () => {
  const r = pageRig(); r.failing.add(PATHS.freshness); await r.render();
  // freshness failed with nothing read before: the watch section says so with its reason and a button; the health report still draws the rest
  assert.ok(r.secText("hl-watch").includes("Could not read this: The engine could not answer (sample).") || r.q('[data-section="hl-watch"]'), r.secText("hl-watch"));
  assert.ok(r.q('button[data-retry="hl-watch"]'), "a Try again on the section"); assert.ok(r.secText("hl-sources").includes("Sample") || r.qa("li.hl-row").length > 0, "the other sections drew");
  assert.ok(r.q('[data-section="hl-summary"] [data-role="needs"]'), "the summary kept its number");
  assert.ok(r.live().includes("Could not read the watch service's freshness"), r.live());
  const base = r.calls.length;
  await r.advance(60000); await r.advance(60000); await r.hide(); await r.show();
  assert.strictEqual(r.counts(base)["/api/freshness"], undefined, "the failed read is not read again: not by a tick, not on coming back");
  assert.ok(r.counts(base)["/api/health"] >= 3, "the other reads go on");
  r.failing.delete(PATHS.freshness);
  const b2 = r.calls.length; await r.click('button[data-retry="hl-watch"]');
  assert.deepStrictEqual(r.counts(b2), {"/api/freshness": 1}, "Try again reads only what failed there (the watch section is drawn from two reads; the one that worked is not asked again)");
  assert.ok(r.secText("hl-watch").includes("Watch service seen 10:59 IST"), r.secText("hl-watch"));
  r.leave();
});
check("health page: after a good read, a failed one keeps the last good answer, marked with the time it was read, plus the reason and a Try again", async () => {
  const r = pageRig(); await r.render();
  const before = r.secText("hl-canary");
  r.failing.add(PATHS.integration); await r.advance(60000);
  const t = r.secText("hl-canary");
  assert.ok(t.includes("Integration: ok 08:35 · 11 passed, 1 skipped"), "the last good answer is still there: " + t);
  assert.ok(t.includes("Could not read the pre-market check at 11:01 IST: The engine could not answer (sample).") && t.includes("Showing what was read at 11:00 IST (1 min ago)."), t);
  assert.ok(r.q('[data-section="hl-canary"] button[data-retry="hl-canary"]'));
  assert.ok(!r.q('[data-section="hl-canary"][data-state="error"]'), "it is not an empty error"); void before;
  const n = r.live(); await r.advance(60000); await r.advance(60000); assert.strictEqual(r.live(), n, "the failure is announced once, not every minute");
  r.failing.delete(PATHS.integration); await r.click('button[data-retry="hl-canary"]');
  assert.ok(!r.secText("hl-canary").includes("Could not read"), "the notice goes when the read works again"); assert.ok(r.live().startsWith("Updated at "), r.live());
  r.leave();
});
check("health page: Refresh reads all four again once (and the shared state afresh), failed ones included; it needs no other press", async () => {
  const r = pageRig(); r.failing.add(PATHS.approvals); await r.render();
  r.failing.delete(PATHS.approvals); const base = r.calls.length, sbase = r.stateCalls.length;
  await r.click('[data-action="refresh"]');
  assert.ok(ONE_EACH(r.counts(base)), JSON.stringify(r.counts(base))); assert.deepStrictEqual(r.stateCalls.slice(sbase).map((c) => c.opts), [{fresh: true}]);
  assert.ok(r.live().startsWith("Updated at 11:00 IST"), r.live()); r.leave();
});
check("health page: the live region speaks when 'Needs you' changes or a read newly fails, and not on every poll", async () => {
  let k = 0;
  const r = pageRig({answer: (p) => { if (p !== PATHS.health) return null; k++; const h = clone(raw.healthy.health); h.needs_you = k >= 3 && k < 5 ? 2 : 0; return {status: 200, body: h}; }});
  await r.render(); assert.strictEqual(r.live(), "Needs you: 0."); const said = [r.live()];
  const watch = () => { const t = r.live(); if (said[said.length - 1] !== t) said.push(t); };
  await r.advance(60000); watch(); assert.deepStrictEqual(said, ["Needs you: 0."], "a poll that changes nothing says nothing");
  await r.advance(60000); watch(); assert.deepStrictEqual(said, ["Needs you: 0.", "Needs you: 2."]);
  await r.advance(60000); watch(); assert.deepStrictEqual(said, ["Needs you: 0.", "Needs you: 2."]);
  await r.advance(60000); watch(); assert.deepStrictEqual(said, ["Needs you: 0.", "Needs you: 2.", "Needs you: 0."]); r.leave();
});
check("health page: the stop and the day brake come from the shell's read; a state that cannot be read is said, never taken for 'no brake'", async () => {
  const r = pageRig({state: "day_brake"}); r.failState(true); await r.render();
  const t = r.secText("hl-summary"); assert.ok(t.includes("Could not read the stop and the day brake") && !r.q('.hl-banner[data-kind="day_brake"]'), t);
  assert.ok(r.q('button[data-retry="hl-summary"]'));
  r.failState(false); await r.click('button[data-retry="hl-summary"]');
  assert.ok(r.q('.hl-banner[data-kind="day_brake"]') && !r.secText("hl-summary").includes("Could not read"), r.secText("hl-summary"));
  assert.deepStrictEqual(r.stateCalls.slice(-1)[0].opts, {fresh: true}); r.leave();
});
check("health page: when the shell's header repaints (after a stop, say) the state is taken again from the shell's read, with no request of the page's own", async () => {
  const r = pageRig({state: "healthy"}); await r.render(); const base = r.calls.length, sbase = r.stateCalls.length;
  await r.shellPaints(); assert.strictEqual(r.calls.length, base, "no read of the four"); assert.deepStrictEqual(r.stateCalls.slice(sbase).map((c) => c.opts), [{maxAgeMs: 60000}]);
  r.holdState(); await r.shellPaints(); await r.shellPaints(); assert.strictEqual(r.stateCalls.length - sbase, 2, "never two state reads out at once"); await r.releaseState(); r.leave();
});
check("health page: no money moves from here: the page holds no button but the two tabs, Refresh and Try again, no link, no input, and no request but a GET", async () => {
  for (const key of ["healthy", "halted", "canary_failed", "damaged_money", "day_brake"]) {
    const r = pageRig({state: key}); await r.render();
    assert.deepStrictEqual(r.qa("button").map((b) => squash(b.textContent)).filter((t, i, all) => all.indexOf(t) === i), ["System health", "Settings", "Refresh"], key);
    assert.strictEqual(r.qa("a, input, select, textarea, form").length, 0, key);
    assert.ok(!/Run the pre-market check|Enable|Execute|Place order|Buy now|Sell now/i.test(r.pageText()), key + ": nothing reads like an action");
    r.leave();
  }
});

// ---- the review's page requirements: what the number does not count, what is not known, approvals off, the look-ups after a stop ------------------------------------------------------------------------
check("health page: under 'Needs you' the page says what that number does not count, for every state that has something", async () => {
  const want = {halted: "trading is stopped.", day_brake: "the day brake is on.", day_brake_unknown: "the day brake cannot be measured today, so it counts as on.", damaged_money: "buys are off because a money file is damaged.",
    logins_red: "Groww token requests are at the red level.", logins_stopped: "Groww token requests have stopped for today.", logins_this_process: "this process could not write its Groww token requests down."};
  for (const [key, line] of Object.entries(want)) {
    const r = pageRig({state: key}); await r.render();
    assert.ok(r.text('[data-role="not-counted"]').includes("Not counted in this number: " + line), key + ": " + r.text('[data-role="not-counted"]'));
    assert.notStrictEqual(r.q('.hl-needs').getAttribute("data-tone"), "profit", key); assert.notStrictEqual(r.q('.hl-needs').getAttribute("data-state"), "clear", key);
    assert.ok(r.text('[data-role="needs"]').startsWith("Needs you: "), key); r.leave();
  }
  const r = pageRig({state: "healthy"}); await r.render(); assert.ok(!r.q('[data-role="not-counted"]') && r.q(".hl-needs").getAttribute("data-tone") === "profit"); r.leave();
});
check("health page: a state that could not be read says 'whether trading is stopped is not known', never nothing; a halted state is still a stop", async () => {
  const r = pageRig({state: "healthy"}); r.failState(true); await r.render();
  assert.ok(r.text('.hl-banner[data-kind="halt_unknown"]').includes("Whether trading is stopped is not known."), r.secText("hl-summary"));
  assert.ok(r.text('[data-role="not-counted"]').includes("whether trading is stopped is not known"));
  assert.notStrictEqual(r.q(".hl-needs").getAttribute("data-tone"), "profit"); r.leave();
  const g = pageRig({state: "halted"}); g.failState(true); await g.render();
  assert.ok(g.q('.hl-banner[data-kind="halt"]') && !g.q('.hl-banner[data-kind="halt_unknown"]'), "the health report's own stop record stands in"); g.leave();
});
check("health page: the approvals book off (no approvals, or a refusal on the practice page) is one fixed line, not an error", async () => {
  for (const mode of ["off", "403"]) {
    const r = pageRig({state: "healthy", answer: (p) => p === PATHS.approvals ? (mode === "off" ? {status: 200, body: {on: false}} : {status: 403, body: {error: "Live approvals are not on this page."}}) : null});
    await r.render();
    assert.strictEqual(r.text('[data-role="approvals-off"]'), HealthModel.OFF_LINE, mode);
    assert.ok(!r.q('button[data-retry="hl-summary"]') && !r.secText("hl-summary").includes("Could not"), mode + ": " + r.secText("hl-summary"));
    assert.strictEqual(r.qa(".hl-banner").length, 0); assert.ok(!/\bapproval/i.test(r.live() || ""), "nothing is announced");
    assert.strictEqual(r.q(".hl-needs").getAttribute("data-tone"), "profit", "approvals off is not a worry"); r.leave();
  }
});
check("health page: after a stop, what the look-ups of orders of unknown outcome found is shown as the engine gave it", async () => {
  const a = clone(raw.halted.approvals); a.kill_lookups = {at: "2026-12-15T10:36:00+05:30", summary: "2 orders of unknown outcome: 1 filled, 1 cancelled (invented)"};
  const r = pageRig({state: "halted", answer: (p) => p === PATHS.approvals ? {status: 200, body: a} : null}); await r.render();
  assert.ok(r.text('.hl-banner[data-kind="kill_lookups"]').includes("2 orders of unknown outcome: 1 filled, 1 cancelled (invented) (10:36 IST)"), r.secText("hl-summary")); r.leave();
});
check("health page: a failed read says 'Could not load this', gives the engine's reason and a Try again, and the groww answer that is missing says Not available", async () => {
  const r = pageRig({state: "healthy", answer: (p) => p === PATHS.health ? {status: 504, body: {error: "The engine did not answer in time."}} : null}); await r.render();
  for (const id of ["hl-sources", "hl-groww"]) { assert.ok(r.secText(id).includes("Could not load this. The engine did not answer in time."), id + ": " + r.secText(id)); assert.ok(r.q('button[data-retry="' + id + '"]'), id); }
  assert.ok(!r.sec("hl-note"), "no note without a report"); r.leave();
  const g = pageRig({state: "fields_missing"}); await g.render(); assert.ok(g.q('[data-role="groww-na"]') === null || g.text('[data-role="groww-na"]') === NA); g.leave();
  const nog = clone(raw.healthy.health); delete nog.groww; const h = pageRig({state: "healthy", answer: (p) => p === PATHS.health ? {status: 200, body: nog} : null}); await h.render();
  assert.strictEqual(h.text('[data-role="groww-na"]'), NA); assert.ok(!/No saved token/.test(h.secText("hl-groww"))); h.leave();
});
check("health page: the page's wording for a read that never answered is the engine client's own, and nothing is read again by itself afterwards", async () => {
  const r = pageRig({state: "healthy", answer: (p) => p === PATHS.freshness ? {status: 0, body: {error: "The engine did not answer in time."}} : null}); await r.render();
  assert.ok(r.secText("hl-watch").includes("The engine did not answer in time."), r.secText("hl-watch"));
  const base = r.calls.length; await r.advance(60000); await r.advance(60000); assert.strictEqual(r.counts(base)["/api/freshness"], undefined); r.leave();
});

// ---- the mutation run's survivors (tests added for each): a late timer, engine text in every field, what the live region says, the fold's order, several "not counted" lines at once ------------------------------
check("health page: a poll tick that fires late (a timer already due when the tab was hidden or the page was left) reads nothing", async () => {
  const r = pageRig(); await r.render(); const tick = r.ticks[r.ticks.length - 1]; assert.strictEqual(typeof tick, "function"); const base = r.calls.length;
  r.dom.doc.hidden = true;   // (hidden with no visibility event yet: the timer was already due)
  tick(); await settle(); assert.strictEqual(r.calls.length, base, "a tick while the tab is hidden reads nothing");
  r.dom.doc.hidden = false; r.leave(); tick(); await settle(); assert.strictEqual(r.calls.length, base, "a tick after the page was left reads nothing"); assert.strictEqual(r.stateCalls.length, 1);
});
check("health page: a read that is still out when the page is left and opened again is joined, never repeated, and its one answer draws once", async () => {
  const r = pageRig(); r.hold(PATHS.health); await r.render(); r.leave(); await r.render();
  assert.strictEqual(r.calls.filter((c) => c.path === PATHS.health).length, 1, "one request for the health report in all"); assert.strictEqual(r.maxInflight()[PATHS.health], 1);
  await r.releaseAll(); assert.ok(r.secText("hl-sources").includes("Sources") || r.qa("li.hl-row").length > 0, "the answer drew"); r.leave();
});
function leafPaths(v, p, out) { if (typeof v === "string") out.push(p); else if (Array.isArray(v)) v.forEach((x) => leafPaths(x, p + "/*", out)); else if (v && typeof v === "object") for (const k of Object.keys(v)) leafPaths(v[k], p + "/" + k, out); }
function setLeaves(v, parts, val) {   // sets every text along the path (an array on the way is taken whole: "/*")
  if (parts.length === 0) return val;
  const [h, ...rest] = parts;
  if (h === "*") return v.map((x) => setLeaves(x, rest, val));
  const o = Object.assign({}, v); o[h] = setLeaves(v[h], rest, val); return o;
}
check("health page: every text of every answer is escaped, one at a time: hostile markup in each text the engine sends, in every section, makes no element and no tag the page never makes", async () => {
  const BAD = MARKUP + '<b onmouseover="x">m</b>', TAGS = ["div", "p", "ul", "ol", "li", "span", "strong", "h2", "h3", "section", "button", "details", "summary", "meter"];
  const done = new Set(); const problems = []; let renders = 0;
  for (const key of STATES) for (const name of ["health", "freshness", "integration", "approvals", "state"]) {
    const answer = raw[key][name]; if (rejected(answer) || answer === undefined) continue;
    const found = []; leafPaths(answer, name, found);
    for (const full of found) {
      if (done.has(full)) continue; done.add(full);
      const body = setLeaves(answer, full.split("/").slice(1), BAD); renders++;
      const opts = name === "state" ? {state: key, stateBody: body} : {state: key, answer: (p) => p === PATHS[name] ? {status: 200, body: clone(body)} : null};
      const r = pageRig(opts);
      try { await r.render(); } catch (e) { problems.push(full + " (" + key + "): made an element from engine text: " + e.message); r.leave(); continue; }
      const odd = r.root.elements().map((e) => e.tag).filter((t) => !TAGS.includes(t)); if (odd.length) problems.push(full + " (" + key + "): the page made <" + odd[0] + ">");
      if (r.root.elements().some((e) => Object.keys(e.attrs).some((k) => /^on/i.test(k)))) problems.push(full + " (" + key + "): an inline handler");
      r.leave();
    }
  }
  assert.deepStrictEqual(problems, []); assert.ok(renders >= 55, "every distinct text of the answers was tried: " + renders);
});
check("health page: engine text is escaped in the read failure message (the notice, the section's own message, the live region), in a key of the counts, and in the stop's author", async () => {
  const r = pageRig({answer: (p) => p === PATHS.integration ? {status: 500, body: {error: MARKUP}} : null}); await r.render();
  assert.ok(r.secText("hl-canary").includes(MARKUP) && r.live().includes(MARKUP), "the message is there as text"); assert.ok(!r.root.elements().some((e) => e.tag === "img")); r.leave();
  const n = pageRig({answer: (p, nth) => p === PATHS.integration && nth >= 1 ? {status: 500, body: {error: MARKUP}} : null}); await n.render(); await n.advance(60000);
  assert.ok(n.secText("hl-canary").includes("Showing what was read at") && n.secText("hl-canary").includes(MARKUP), "the kept answer's notice carries the engine's message as text"); assert.ok(!n.root.elements().some((e) => e.tag === "img")); n.leave();
  const h = clone(raw.healthy.health); h.counts[MARKUP] = 3; const c = pageRig({answer: (p) => p === PATHS.health ? {status: 200, body: h} : null}); await c.render();
  assert.ok(c.secText("hl-summary").includes(MARKUP), "a count's name is on the page as text"); assert.ok(!c.root.elements().some((e) => e.tag === "img")); c.leave();
  const w = pageRig({state: "healthy", answer: (p) => p === PATHS.integration ? {status: 200, body: Object.assign(clone(raw.healthy.integration), {canary: MARKUP})} : null}); await w.render(); assert.ok(!w.root.elements().some((e) => e.tag === "img")); w.leave();
});
check("health page: the live region says 'Not available' when the engine's number stops being a count, and says why a read failed, and never says 'Updated' for a press that read nothing", async () => {
  let k = 0;
  const r = pageRig({answer: (p) => { if (p !== PATHS.health) return null; k++; const h = clone(raw.healthy.health); if (k >= 2) delete h.needs_you; return {status: 200, body: h}; }});
  await r.render(); assert.strictEqual(r.live(), "Needs you: 0."); await r.advance(60000); assert.strictEqual(r.live(), "Needs you: Not available.");
  r.leave();
  const f = pageRig({}); f.failing.add(PATHS.freshness); await f.render(); assert.ok(f.live().includes("The engine could not answer (sample)."), f.live()); f.leave();
  const h = pageRig({}); h.hold(PATHS.health, PATHS.freshness, PATHS.integration, PATHS.approvals); h.holdState(); await h.render(); const before = h.live();
  await h.click('[data-action="refresh"]'); assert.strictEqual(h.live(), before, "nothing was read by the press, so nothing is announced: " + h.live()); assert.ok(!/Updated at/.test(h.live() || ""));
  await h.releaseAll(); await h.releaseState(); h.leave();   // (let the held reads finish: a request left out keeps the client's own timer, and the process, alive)
});
check("health page: groups that need attention come first and open whatever order the engine's list is in; the folded ones keep the engine's order after them", async () => {
  const h = clone(raw.failing.health); const okFirst = h.sources.filter((x) => x.status === "ok"), offs = h.sources.filter((x) => x.status === "off"), bad = h.sources.filter((x) => x.status !== "ok" && x.status !== "off");
  offs.forEach((x) => { x.backoff = null; });   // (an NSE back-off on a Not configured row keeps its group open: that is the next check)
  h.sources = offs.concat(okFirst, bad);
  const r = pageRig({state: "failing", answer: (p) => p === PATHS.health ? {status: 200, body: h} : null}); await r.render();
  const g = r.qa('[data-section="hl-sources"] .hl-group');
  assert.deepStrictEqual(g.map((e) => e.tag), ["div", "details", "details"]); assert.deepStrictEqual(g.slice(1).map((e) => e.getAttribute("data-fold-group")), ["off", "ok"], "the folded ones in the order the engine sent them");
  assert.strictEqual(r.qa("li.hl-row").length, h.sources.length); r.leave();
});
check("health page: every 'not counted' line shows at once when several things hold (a stop, a damaged money file, a Groww level at Red)", async () => {
  const hh = clone(raw.logins_red.health), ap = clone(raw.damaged_money.approvals);
  const r = pageRig({state: "halted", answer: (p) => p === PATHS.health ? {status: 200, body: hh} : p === PATHS.approvals ? {status: 200, body: ap} : null}); await r.render();
  const lines = r.qa('[data-role="not-counted"] li').map((e) => squash(e.textContent));
  assert.ok(lines.length >= 3 && lines.some((l) => /stopped/.test(l)) && lines.some((l) => /money file/.test(l)) && lines.some((l) => /red level/.test(l)), JSON.stringify(lines)); r.leave();
});
check("health page: the top box's symbol, state and tone agree in every state: a tick only when it is clear; 'Not available' is never the profit look", async () => {
  for (const key of STATES) {
    const r = pageRig({state: key}); await r.render();
    const box = r.q(".hl-needs"), glyph = squash(box.querySelector(".hl-glyph").textContent), state = box.getAttribute("data-state"), tone = box.getAttribute("data-tone");
    assert.strictEqual(glyph === "✓", state === "clear", key + ": the tick means clear: " + glyph + " " + state); assert.strictEqual(tone === "profit", state === "clear", key + ": the profit look means clear: " + tone + " " + state);
    if (/Not available/.test(r.text('[data-role="needs"]'))) assert.ok(state !== "clear" && tone !== "profit", key + ": Not available looks fine");
    r.leave();
  }
});

check("health page: a failed read's words read cleanly: one full stop, and the same reason is said once on a section drawn from two reads", async () => {
  const r = pageRig({answer: (p) => p === PATHS.health || p === PATHS.freshness ? {status: 500, body: {error: "The engine answered with an error (500)."}} : null}); await r.render();
  const t = r.secText("hl-summary"); assert.ok(!/\.\./.test(t), "no doubled full stop: " + t);
  assert.strictEqual(r.secText("hl-watch").split("The engine answered with an error (500).").length - 1, 1, "the reason is said once: " + r.secText("hl-watch")); r.leave();
});

// ---- a seeded run of random events: the poller's rules hold whatever happens in whatever order -----------------------------------------------------------------------------------------------------
// Each step is an event (time passing, the tab hidden or shown, leaving, coming back, Refresh, Try again on a section, an answer held and let go, a read failing or recovering, the shell repainting)
// and after each one: only the four paths, only GET; none while hidden; none after leaving; no two out at once for one path; a failed read is not read again unless Refresh or its own Try again was pressed
// (or the page was left and opened again); and the page never throws or shows a stray word. HEALTH_FUZZ=<n> runs n sequences (the default is a short run).
function prng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const NEEDS = {"hl-summary": ["health", "freshness", "approvals", "state"], "hl-watch": ["freshness", "health"], "hl-canary": ["integration", "health"], "hl-sources": ["health"], "hl-groww": ["health"], "hl-note": ["health"]};
async function fuzzOne(seed, steps) {
  const rnd = prng(seed), pick = (a) => a[Math.floor(rnd() * a.length)];
  const key = pick(["healthy", "halted", "canary_failed", "unknown", "hostile", "closed_seen", "nothing_recorded", "failed_reads", "unknown_status", "fields_missing"]);
  const r = pageRig({state: key}); let on = false, seen = 0; const log = [];
  const allowed = new Set();   // what the step just made may read again although it failed before ("*": anything: a new visit or Refresh)
  const open = async () => { allowed.add("*"); await r.render(); on = true; };
  const where = () => "seed " + seed + " (" + key + ") [" + log.slice(-8).join(", ") + "]";
  const check1 = (step) => {
    const fresh = r.calls.slice(seen); seen = r.calls.length;
    for (const c of fresh) {
      assert.ok(c.method === "GET" && ALLOWED.includes(c.path), where() + ": only the four GETs: " + c.method + " " + c.path);
      assert.ok(c.hidden === false, where() + ": a read began while the tab was hidden");
      assert.ok(c.alive === true, where() + ": a read began while the page was not open");
      if (c.repeat) assert.ok(allowed.has("*") || allowed.has(c.path), where() + ": " + c.path + " was read again after it failed, with nobody pressing anything (" + step + ")");
    }
    for (const p of ALLOWED) assert.ok((r.maxInflight()[p] || 0) <= 1, where() + ": two reads of " + p + " at once");
    const t = on ? r.pageText() : "";
    assert.ok(!/\bundefined\b|\bNaN\b|\[object/.test(t), where() + ": a stray word: " + (/\bundefined\b|\bNaN\b|\[object/.exec(t) || [])[0]);
    assert.ok(!/Nothing needs you/i.test(t), where());
    if (on) assert.strictEqual(r.qa("img, script, iframe, form, a").length, 0, where());
  };
  await open(); check1("open");
  for (let i = 0; i < steps; i++) {
    allowed.clear();
    const k = pick(["tick", "tick", "tick", "hide", "show", "leave", "open", "refresh", "retry", "hold", "release", "fail", "recover", "paint"]); log.push(k);
    if (k === "tick") await r.advance(pick([1000, 20000, 59999, 60000, 61000, 120000]));
    else if (k === "hide") await r.hide();
    else if (k === "show") await r.show();
    else if (k === "leave") { if (on) { r.leave(); on = false; } }
    else if (k === "open") { if (on) { r.leave(); on = false; } await open(); }
    else if (k === "refresh") { if (on && r.dom.doc.hidden !== true) { allowed.add("*"); await r.click('[data-action="refresh"]'); } }
    else if (k === "retry") { if (on && r.dom.doc.hidden !== true) { const b = pick(r.qa("button[data-retry]")); if (b) { const id = b.getAttribute("data-retry"); NEEDS[id].forEach((nm) => allowed.add(PATHS[nm])); log[log.length - 1] = "retry:" + id; await r.click('button[data-retry="' + id + '"]'); } } }
    else if (k === "hold") r.hold(pick(ALLOWED));
    else if (k === "release") await r.releaseAll();
    else if (k === "fail") r.failing.add(pick(ALLOWED));
    else if (k === "recover") r.failing.clear();
    else if (k === "paint") await r.shellPaints();
    await settle();
    check1(k);
  }
  if (on) r.leave();
  const left = r.calls.length; await r.advance(5 * 60000); await r.releaseAll(); await r.show(); assert.strictEqual(r.calls.length, left, where() + ": nothing is read after the end");
  return r.calls.length;
}
check("health page: seeded fuzz of page events: only the four GETs, none hidden, none after leaving, no overlap, no read of a failed thing until a press", async () => {
  const runs = Number(process.env.HEALTH_FUZZ) || 60, steps = Number(process.env.HEALTH_FUZZ_STEPS) || 40; let reads = 0;
  for (let seed = 1; seed <= runs; seed++) reads += await fuzzOne(seed, steps);
  assert.ok(reads > runs * 4, "the runs did read: " + reads);
}, 120000);


// ---- fix round B1: buys held, a read that fails after a good one, the holiday list, and nothing that needs attention inside a closed fold ---------------------------------------------------------
check("health page (F1): buys held by the pre-market failure record: the top box is not clear, says so in the loss tone, and the OK group that holds the back-off stays open", async () => {
  const r = pageRig({state: "flag_left"}); await r.render();
  assert.strictEqual(r.text('[data-role="needs"]'), "Needs you: 0");
  const box = r.q(".hl-needs"); assert.deepStrictEqual([box.getAttribute("data-state"), box.getAttribute("data-tone")], ["caution", "loss"]);
  assert.deepStrictEqual(r.qa('[data-role="not-counted"] li').map((e) => squash(e.textContent)), ["⚠Not counted in this number: buys are held (pre-market check)."]);
  assert.ok(r.text('[data-role="buy-hold"]').includes("Buys are held") && r.text('[data-role="buy-hold"]').includes("pre-market check failed: NSE deals"), "the pre-market section says it too");
  const okGroup = r.qa('[data-section="hl-sources"] .hl-group').find((g) => g.querySelector(".hl-word") && squash(g.querySelector(".hl-word").textContent) === "OK");
  assert.ok(okGroup && okGroup.tag === "div", "the OK group that holds the paused source is a plain open group, not a fold");
  assert.deepStrictEqual(r.qa("details").map((d) => d.getAttribute("data-fold-group")), ["off"], "only the group with nothing paused is folded");
  assert.ok(r.secText("hl-sources").includes("Back-off: new buys paused until a check passes"));
  r.leave();
  const ok = pageRig({state: "healthy"}); await ok.render(); assert.strictEqual(ok.q(".hl-needs").getAttribute("data-state"), "clear"); assert.ok(!ok.q('[data-role="buy-hold"]')); ok.leave();
});
check("health page (F1): nothing that needs attention is ever inside a closed fold, in any state (a closed fold holds only OK and Not configured sources, none with a back-off)", async () => {
  for (const key of STATES) {
    const a = raw[key]; if (rejected(a.health) || !Array.isArray(a.health.sources)) continue;
    const r = pageRig({state: key}); await r.render();
    for (const d of r.qa("details")) {
      assert.ok(!d.hasAttribute("open"), key);
      const t = squash(d.textContent);
      assert.ok(["ok", "off"].includes(d.getAttribute("data-fold-group")), key + ": a fold that is not OK or Not configured");
      assert.ok(!/Back-off:|Failing|File unreadable|Unknown|Late/.test(t.replace(/Not configured/g, "")), key + ": something that needs attention is folded away: " + t.slice(0, 160));
      for (const row of d.querySelectorAll("li.hl-row")) assert.ok(/^\S?\s*(OK|Not configured)$/.test(squash(row.querySelector(".hl-state").textContent)), key + ": " + squash(row.textContent).slice(0, 100));
    }
    r.leave();
  }
});
check("health page (F2): each of the five reads failing AFTER a good one keeps the last good number, marks it, is never clear, and says what is not known since when", async () => {
  const cases = [
    ["state", (r) => r.failState(true), "Whether trading is stopped is not known since 11:00 IST."],
    ["approvals", (r) => r.failing.add(PATHS.approvals), "Whether buys are off is not known since 11:00 IST."],
    ["integration", (r) => r.failing.add(PATHS.integration), "Whether buys are held by the pre-market check is not known since 11:00 IST."],
    ["freshness", (r) => r.failing.add(PATHS.freshness), "Whether the watch service is running is not known since 11:00 IST."],
    ["health", (r) => r.failing.add(PATHS.health), "The health report could not be read since 11:00 IST: the number is the last one it gave."]
  ];
  for (const [name, fail, line] of cases) {
    const r = pageRig({state: "healthy"}); await r.render();
    assert.strictEqual(r.q(".hl-needs").getAttribute("data-state"), "clear", name + ": clear before");
    fail(r); await r.advance(60000);
    const box = r.q(".hl-needs");
    assert.strictEqual(r.text('[data-role="needs"]'), "Needs you: 0", name + ": the last good number stays");
    assert.notStrictEqual(box.getAttribute("data-state"), "clear", name); assert.notStrictEqual(box.getAttribute("data-tone"), "profit", name); assert.notStrictEqual(squash(box.querySelector(".hl-glyph").textContent), "✓", name);
    assert.ok(r.qa('[data-role="not-counted"] li').map((e) => squash(e.textContent)).some((t) => t.endsWith(line)), name + ": " + JSON.stringify(r.qa('[data-role="not-counted"] li').map((e) => squash(e.textContent))));
    if (name === "health") assert.strictEqual(r.text('[data-role="needs-age"]'), "Last good read: 11:00 IST (1 min ago)", "the number is marked with when it was read and how long ago");
    else assert.ok(!r.q('[data-role="needs-age"]'), name + ": the number itself is still current");
    const home = name === "integration" ? "hl-canary" : name === "freshness" ? "hl-watch" : "hl-summary";   // (the section the read is drawn into says why, with its own Try again)
    assert.ok(r.secText(home).includes("Could not read"), name + ": " + home + " also says why"); assert.ok(r.q('[data-section="' + home + '"] button[data-retry="' + home + '"]'));
    // a read that works again takes the marks away
    r.failState(false); r.failing.clear(); await r.click('button[data-retry="' + home + '"]');
    if (name === "freshness") assert.ok(!r.secText("hl-watch").includes("Could not read"));
    assert.strictEqual(r.q(".hl-needs").getAttribute("data-state"), "clear", name + ": clear again once every read works"); assert.ok(!r.q('[data-role="not-counted"]'), name);
    r.leave();
  }
  // a health report that fails after a good one with a number above nothing keeps saying it needs you
  const r = pageRig({state: "late"}); await r.render(); r.failing.add(PATHS.health); await r.advance(60000);
  assert.strictEqual(r.text('[data-role="needs"]'), "Needs you: 2"); assert.strictEqual(r.q(".hl-needs").getAttribute("data-state"), "needs"); assert.ok(r.text('[data-role="needs-age"]').startsWith("Last good read: 11:00 IST")); r.leave();
});
check("health page (F3): 'NSE is open.' is not said when the engine's holiday list was not read: the engine's sentence is, in its place", async () => {
  const r = pageRig({state: "calendar_missing"}); await r.render();
  const t = r.secText("hl-summary");
  assert.ok(t.includes("NSE open (weekdays only: the saved NSE holiday list is missing or could not be read)."), t); assert.ok(!/NSE is (open|closed)\./.test(t), t);
  r.leave();
  const ok = pageRig({state: "healthy"}); await ok.render(); assert.ok(ok.secText("hl-summary").includes("NSE is open.")); ok.leave();
  const gone = pageRig({state: "healthy", answer: (p) => { if (p !== PATHS.freshness) return null; const f = clone(raw.healthy.freshness); delete f.calendar; return {status: 200, body: f}; }}); await gone.render();
  assert.ok(!/NSE is (open|closed)\./.test(gone.secText("hl-summary")) && gone.secText("hl-summary").includes("NSE open (whether the holiday list could be read is not known)."), gone.secText("hl-summary")); gone.leave();
});
check("health page (nits): a stop given as a bare yes is shown as a stop, and the watch card says 'seen' once", async () => {
  const r = pageRig({state: "healthy", stateBody: {now: "2026-12-15T11:00:00+05:30", halt: true, day_brake: null, live_orders: false, settings: {}}}); await r.render();
  assert.ok(r.q('.hl-banner[data-kind="halt"]') && r.text('.hl-banner[data-kind="halt"]').includes("Trading is stopped."), r.secText("hl-summary"));
  assert.ok(r.text('[data-role="not-counted"]').includes("trading is stopped.")); assert.strictEqual(r.q(".hl-needs").getAttribute("data-tone"), "loss"); r.leave();
  for (const key of ["healthy", "closed_seen"]) { const w = pageRig({state: key}); await w.render(); const t = w.secText("hl-watch"); assert.ok(((t.match(/\bseen\b/gi) || []).length) === 1, key + ": " + t); w.leave(); }
});

// ---- the two tabs: System health and, handed the tab's body, Settings -----------------------------------------------------------------------------------------------------------------------------
const fakeSettings = () => { const log = []; return {log, make: () => ({render: (el) => { log.push("render"); el.innerHTML = '<p data-role="fake-settings">Settings page</p>'; return Promise.resolve(); }, leave: () => { log.push("leave"); }})}; };
check("health tabs: System health is the first tab and shows by default; both tabs are named, one is selected", async () => {
  const r = pageRig({state: "healthy", Settings: fakeSettings()}); await r.render();
  const tabs = r.qa("button[data-tab]"); assert.deepStrictEqual(tabs.map((b) => b.getAttribute("data-tab")), ["health", "settings"]); assert.deepStrictEqual(tabs.map((b) => b.getAttribute("aria-selected")), ["true", "false"]);
  assert.deepStrictEqual(tabs.map((b) => b.getAttribute("role")), ["tab", "tab"]); assert.ok(r.q('[role="tablist"]').getAttribute("aria-label") && r.q('[role="tabpanel"]'));
  assert.ok(r.q(".hl-page") && !r.q('[data-role="fake-settings"]')); assert.deepStrictEqual(r.dom.history.replaced, [], "showing the page writes nothing to the address"); r.leave();
});
check("health tabs: the Settings tab hands the body to the Settings page, reads nothing for health, writes tab=settings, and the Health tab brings the reads back", async () => {
  const fs = fakeSettings(), r = pageRig({state: "healthy", Settings: fs}); await r.render();
  const before = r.calls.length; await r.click('button[data-tab="settings"]');
  assert.deepStrictEqual(fs.log, ["render"]); assert.ok(r.q('[data-role="fake-settings"]') && !r.q(".hl-page")); assert.deepStrictEqual(r.dom.history.replaced, ["#health?tab=settings"]);
  assert.deepStrictEqual(r.qa("button[data-tab]").map((b) => b.getAttribute("aria-selected")), ["false", "true"]);
  await r.advance(5 * 60000); assert.strictEqual(r.calls.length, before, "no read of health while Settings is shown: the poll is stopped"); assert.strictEqual(r.stateCalls.length > 0, true);
  const sbase = r.calls.length; await r.click('button[data-tab="health"]');
  assert.deepStrictEqual(fs.log, ["render", "leave"]); assert.ok(r.q(".hl-page") && !r.q('[data-role="fake-settings"]')); assert.strictEqual(r.calls.length - sbase, 4, "the four reads come back"); assert.deepStrictEqual(r.dom.history.replaced, ["#health?tab=settings", "#health"]);
  r.leave();
});
check("health tabs: an address with tab=settings opens Settings at once, with no health read, and leaving leaves the Settings page", async () => {
  const fs = fakeSettings(), r = pageRig({state: "healthy", Settings: fs, hash: "#health?tab=settings&card=st-order"}); await r.render();
  assert.deepStrictEqual(fs.log, ["render"]); assert.strictEqual(r.calls.length, 0, "no health read"); assert.deepStrictEqual(r.qa("button[data-tab]").map((b) => b.getAttribute("aria-selected")), ["false", "true"]);
  r.leave(); assert.deepStrictEqual(fs.log, ["render", "leave"]); assert.strictEqual(r.timers.liveIntervals(), 0);
});
check("health tabs: any other address (an odd tab, markup in it) shows System health; a missing Settings page says so and sends nothing", async () => {
  for (const hash of ["#health", "#health?tab=health", "#health?tab=%3Cscript%3E", "#health?tab=SETTINGS", ""]) { const r = pageRig({state: "healthy", Settings: fakeSettings(), hash}); await r.render(); assert.ok(r.q(".hl-page"), hash); r.leave(); }
  const r = pageRig({state: "healthy", hash: "#health?tab=settings"}); await r.render();
  assert.strictEqual(r.text('[data-role="tab-body"]'), "Settings could not be loaded."); assert.strictEqual(r.calls.length, 0); r.leave();
  const t = pageRig({state: "healthy", Settings: {make: () => null}, hash: "#health?tab=settings"}); await t.render(); assert.strictEqual(t.text('[data-role="tab-body"]'), "Settings could not be loaded."); t.leave();
});
check("health tabs: coming back to the page after leaving it shows what the address says, and nothing is left running", async () => {
  const fs = fakeSettings(), r = pageRig({state: "healthy", Settings: fs}); await r.render(); await r.click('button[data-tab="settings"]'); r.leave(); await r.render();
  assert.ok(r.q(".hl-page"), "the address was not read again by the test, so the default shows"); r.leave(); assert.deepStrictEqual(fs.log, ["render", "leave"]); assert.strictEqual(r.timers.liveIntervals(), 0);
});

check("health tabs: the button rule exempts exactly the two tab buttons inside .hl-tabs: a third tab, a tab-like button elsewhere or a missing tab fails it", async () => {
  const r = pageRig({state: "healthy"}); await r.render(); assert.ok(onlyReadingButtons(r), "as drawn");
  const dom = r.root.ownerDocument || null, make = (attrs) => { const b = (dom || r.root.doc).createElement("button"); for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v); return b; };
  const stray = make({"data-tab": "settings"}); r.root.appendChild(stray); assert.ok(!onlyReadingButtons(r), "a button that merely carries data-tab, outside .hl-tabs"); stray.remove();
  const third = make({"data-tab": "other"}); r.root.querySelector(".hl-tabs").appendChild(third); assert.ok(!onlyReadingButtons(r), "a third tab"); third.remove();
  const send = make({"data-action": "send"}); r.root.querySelector(".hl-tabs").appendChild(send); assert.ok(!onlyReadingButtons(r), "a different button inside .hl-tabs"); send.remove();
  assert.ok(onlyReadingButtons(r)); r.leave();
});
check("health: the page is handed only the one make function of the Settings page, never the Settings page's API (no create, no browserDeps, no deps of its own)", () => {
  const d0 = createDom(), touched = [], settings = {make: () => "made", get create() { touched.push("create"); return () => 1; }, get browserDeps() { touched.push("browserDeps"); return () => 1; }, get SECTIONS() { touched.push("SECTIONS"); return []; }};
  const deps = HealthPage.browserDeps(d0.win, d0.doc, {Health: {}, Model: {}, Loader: {}, App: {}, Settings: settings, Address: {}});
  assert.ok(!("Settings" in deps), "no Settings object in the page's deps"); assert.strictEqual(typeof deps.makeSettings, "function"); assert.strictEqual(deps.makeSettings(), "made"); assert.deepStrictEqual(touched, []);
  assert.strictEqual(HealthPage.browserDeps(d0.win, d0.doc, {Health: {}, Model: {}, Loader: {}, App: {}, Address: {}}).makeSettings(), null, "no Settings page: nothing");
  const text = fs.readFileSync(path.join(dir, "pages", "health.js"), "utf8"); assert.ok(!/\bdeps\.Settings\b/.test(text), "health.js never names deps.Settings"); assert.ok(!/\.create\s*\(\s*\{/.test(text.split("function create(deps)")[1] || ""), "health.js makes no page of its own with deps");
});
(async () => {
  for (const t of pending) { if (process.env.CHECK_ONLY && !t.name.includes(process.env.CHECK_ONLY)) continue; try { await withLimit(Promise.resolve().then(t.fn), t.ms); } catch (e) { failures.push(t.name + ": " + (e && e.stack ? e.stack.split("\n").slice(0, 4).join(" | ") : e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
