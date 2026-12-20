// Drives the System health page's service (stage 9, part B) in trading_agent/ui/next/ under Node, with fakes for the network.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_health.py. Invented names only.
const assert = require("assert");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const Api = require(path.join(dir, "services", "api-client.js"));
const HealthService = require(path.join(dir, "services", "health-service.js"));

const failures = []; let n = 0;
const pending = [];
function check(name, fn, ms) { n++; pending.push({name, fn, ms}); }
const LIMIT_MS = 5000;
let finished = false;
// a page that throws inside a read is a failure with its words, not a silent stop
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
// a client double that records every call; any call but get() is a sending call and is recorded with a question mark
function rig() {
  const calls = [];
  const client = {
    get: (p) => (calls.push(["GET", p]), Promise.resolve({path: p})),
    post: (p, b) => (calls.push(["POST?", p, b]), Promise.resolve({})),
    settingsPost: (p, b) => (calls.push(["settingsPost?", p, b]), Promise.resolve({})),
    replayGet: (p) => (calls.push(["replayGet?", p]), Promise.resolve({})),
    replayPost: (p, b) => (calls.push(["replayPost?", p, b]), Promise.resolve({})),
    create: () => (calls.push(["create?"]), client)
  };
  return {calls, Api: client};
}
const PATHS = {health: "/api/health", freshness: "/api/freshness", integration: "/api/integration", approvals: "/api/approvals"};

// ---- task 9: the service ------------------------------------------------------------------------------------------------------------------------
check("health service: the keys are exactly the four reads, nothing else is offered", () => {
  const S = HealthService.create(rig().Api);
  assert.deepStrictEqual(Object.keys(S).sort(), ["approvals", "freshness", "health", "integration"]);
  assert.ok(Object.isFrozen(S), "the service cannot be given another method");
  for (const k of Object.keys(S)) assert.strictEqual(typeof S[k], "function", k);
  // the published object is the same four and the test door (create), no other key
  assert.deepStrictEqual(Object.keys(HealthService).sort(), ["approvals", "create", "freshness", "health", "integration"]);
  assert.ok(Object.isFrozen(HealthService));
  for (const bad of ["post", "settingsPost", "replayPost", "replayGet", "read", "state", "send", "run", "save"]) assert.strictEqual(S[bad], undefined, bad);
});
check("health service: each read is exactly one GET of its own path and nothing is sent", async () => {
  for (const [name, p] of Object.entries(PATHS)) {
    const r = rig(), S = HealthService.create(r.Api);
    const answer = await S[name]();
    assert.deepStrictEqual(r.calls, [["GET", p]], name);
    assert.deepStrictEqual(answer, {path: p}, "the engine's answer is passed back as it came");
  }
});
check("health service: through the real client each read is one GET with no body, to the exact path", async () => {
  const f = fakeFetch(200, {at: "x"}), S = HealthService.create(Api.create({fetch: f}));
  for (const name of Object.keys(PATHS)) await S[name]();
  assert.deepStrictEqual(f.calls.map((c) => [c.init.method, c.path]), Object.entries(PATHS).map(([, p]) => ["GET", p]));
  for (const c of f.calls) assert.ok(!("body" in c.init), "a read sends no body");
});
check("health service: nothing is cached or retried (two reads are two requests; a failure is one request and passes through)", async () => {
  const f = fakeFetch(200, {at: "x"}), S = HealthService.create(Api.create({fetch: f}));
  await S.health(); await S.health(); await S.freshness(); await S.freshness();
  assert.strictEqual(f.calls.length, 4);
  const bad = fakeFetch(500, {error: "the engine said no"}), B = HealthService.create(Api.create({fetch: bad}));
  await assert.rejects(() => B.health(), (e) => e.status === 500 && e.message === "the engine said no");
  assert.strictEqual(bad.calls.length, 1, "no retry");
  const down = {get: () => Promise.reject({status: 0, message: "Could not reach the engine."})}, D = HealthService.create(down);
  await assert.rejects(() => D.approvals(), (e) => e.status === 0 && e.message === "Could not reach the engine.");
});
check("health service: it takes no argument into the address (a path or a query cannot be added)", async () => {
  const r = rig(), S = HealthService.create(r.Api);
  for (const name of Object.keys(PATHS)) { await S[name]("/api/kill-switch"); await S[name]("?x=1", {a: 1}); }
  assert.ok(r.calls.every((c) => c[0] === "GET" && Object.values(PATHS).includes(c[1])), JSON.stringify(r.calls));
  assert.strictEqual(r.calls.length, 8);
});
check("health service: it never touches the client's sending calls or its own copy of the client", async () => {
  const r = rig(), S = HealthService.create(r.Api);
  for (const name of Object.keys(PATHS)) await S[name]();
  assert.ok(r.calls.every((c) => c[0] === "GET"), JSON.stringify(r.calls));
});
check("health service: the default instance is built on the shell's own client", async () => {
  // loaded in Node, the default service is built on api-client.js (no browser here: a read goes to the client's own fetch, which is absent, and fails in words)
  await assert.rejects(() => HealthService.health(), (e) => e && e.status === 0 && typeof e.message === "string" && e.message.length > 0);
});

// ================ task 10: the pure model, against the fixtures the real engine built with fakes =============================================================================
const fs = require("fs");
const Format = require(path.join(dir, "components", "format.js"));
Format.requireClock(true);   // a time label made with no clock (undefined) fails the harness; only an explicit null means "no clock: the full date"
const HealthModel = require(path.join(dir, "pages", "health-model.js"));
const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "health.json"), "utf8"));
const fx = (k) => JSON.parse(JSON.stringify(raw[k]));
const NOW = Date.parse("2026-12-15T11:00:00+05:30"), EVENING = Date.parse("2026-12-15T20:00:00+05:30");
const MARKUP = "<img src=x onerror=alert(1)>";
const NA = "Not available";
const M = HealthModel;
const clockOf = (k) => (k === "closed_seen" || k === "closed_dead" ? EVENING : NOW);
// every string a model function gives back, wherever it is (so a rule can be held on the whole output)
function strings(v, out) { out = out || []; if (typeof v === "string") out.push(v); else if (Array.isArray(v)) v.forEach((x) => strings(x, out)); else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out)); return out; }
function everything(k) {
  const a = raw[k], now = clockOf(k), h = a.health, f = a.freshness, i = a.integration, s = a.state, ap = a.approvals;
  return {summary: M.summary(h, f, s, ap), banners: M.banners(s, ap, h), sources: M.sources(h, now), watch: M.watch(h, f, now), canary: M.canary(i, h, now), groww: M.groww(h, now), note: M.note(h), asOf: M.asOf(h, now)};
}

check("health model: the public functions are exactly these, and the model is frozen", () => {
  assert.deepStrictEqual(Object.keys(HealthModel).sort(), ["NA", "OFF_LINE", "STATUS", "approvalsOff", "asOf", "banners", "canary", "groww", "note", "statusOf", "sources", "summary", "watch"].sort());
  assert.ok(Object.isFrozen(HealthModel) && Object.isFrozen(HealthModel.STATUS));
  assert.deepStrictEqual(Object.keys(HealthModel.STATUS), ["failing", "unreadable", "unknown", "late", "ok", "off"]);
  assert.deepStrictEqual(Object.keys(HealthModel).filter((k) => /post|send|save|run|read|get/i.test(k)), [], "no function that could send or read");
});
check("health model: the status words are a fixed table of label and tone, and an unrecognised word is Unknown with its own word kept, never ok", () => {
  const t = (w) => { const s = M.statusOf(w); return [s.label, s.tone, s.known]; };
  assert.deepStrictEqual(t("failing"), ["Failing", "loss", true]); assert.deepStrictEqual(t("unreadable"), ["File unreadable", "loss", true]);
  assert.deepStrictEqual(t("unknown"), ["Unknown", "warning", true]); assert.deepStrictEqual(t("late"), ["Late", "warning", true]);
  assert.deepStrictEqual(t("ok"), ["OK", "profit", true]); assert.deepStrictEqual(t("off"), ["Not configured", "none", true]);
  for (const w of ["quarantined", "OK", "Ok", " ok", "ok ", "okay", "", null, undefined, 5, {}, [], "constructor", "__proto__", "toString", "hasOwnProperty"]) {
    const s = M.statusOf(w); assert.strictEqual(s.label, "Unknown", String(w)); assert.strictEqual(s.known, false); assert.strictEqual(s.tone, "warning", String(w));
    assert.strictEqual(s.word, typeof w === "string" && w !== "" ? w : null, "the engine's own word is kept for the page to show (escaped)");
  }
});
check("health model: the summary says 'Needs you' from the engine's needs_you, a missing figure is Not available, and nothing is added up", () => {
  const sm = (k) => M.summary(raw[k].health, raw[k].freshness, raw[k].state);
  assert.strictEqual(sm("healthy").needsYou, "Needs you: 0"); assert.strictEqual(sm("healthy").state, "clear"); assert.strictEqual(sm("healthy").tone, "profit");
  assert.strictEqual(sm("late").needsYou, "Needs you: 2"); assert.strictEqual(sm("late").state, "needs"); assert.strictEqual(sm("late").tone, "warning");
  assert.strictEqual(sm("nothing_recorded").needsYou, "Needs you: 16");
  assert.strictEqual(sm("failing").tone, "loss", "failing rows: loss"); assert.strictEqual(sm("unreadable").tone, "loss", "unreadable rows: loss"); assert.strictEqual(sm("unknown").tone, "warning");
  assert.strictEqual(sm("fields_missing").needsYou, "Needs you: " + NA); assert.strictEqual(sm("fields_missing").state, "unavailable"); assert.strictEqual(sm("fields_missing").tone, "none");
  // never a number the model adds up: a report whose needs_you disagrees with its counts shows the engine's own figure
  const h = fx("late").health; h.needs_you = 7;
  assert.strictEqual(M.summary(h, null, null).needsYou, "Needs you: 7");
  for (const bad of [null, undefined, "3", NaN, Infinity, -1, 1.5, {}, [], true]) { const x = fx("late").health; x.needs_you = bad; assert.strictEqual(M.summary(x, null, null).needsYou, "Needs you: " + NA, String(bad)); }
  assert.deepStrictEqual(sm("late").lines, ["Late: 2", "OK: 15", "Not configured: 3", "NSE is open."]);
  assert.deepStrictEqual(sm("nothing_recorded").lines.slice(0, 3), ["Unknown: 2", "Late: 14", "OK: 1"], "the engine's own counts, in the engine's own order, nothing recounted");
  assert.strictEqual(sm("unknown_status").needsYou, "Needs you: 1");
  assert.ok(sm("unknown_status").lines.includes("quarantined: 1"), "a count the page has no word for keeps the engine's word"); assert.ok(!sm("unknown_status").lines.some((l) => /^OK: 17/.test(l)), "the engine's counts, as given");
});
check("health model: the engine's rows come in the engine's order, unknown and unreadable are never drawn as fine and come straight after failing", () => {
  for (const k of Object.keys(raw)) {
    if (k === "failed_reads") continue;
    const h = raw[k].health, g = M.sources(h);
    assert.strictEqual(g.available, true, k);
    assert.deepStrictEqual(g.groups.flatMap((x) => x.rows.map((r) => r.id)), h.sources.map((r) => r.id), k + ": the engine's order, none dropped, none moved");
    const order = g.groups.map((x) => x.status);
    assert.strictEqual(new Set(order).size, order.length, k + ": one group for each status");
    for (const x of g.groups) {
      assert.ok(x.rows.every((r) => r.word === x.status), k); assert.strictEqual(x.count, x.rows.length);
      if (x.status === "unknown" || x.status === "unreadable") assert.ok(x.tone !== "profit" && x.rows.every((r) => r.tone !== "profit"), k + ": never the profit tone");
      if (["quarantined"].includes(x.status)) assert.ok(x.tone === "warning" && x.title.startsWith("Unknown"), k);
    }
    const rank = {failing: 0, unreadable: 1, unknown: 2, late: 3, ok: 4, off: 5};
    const known = order.filter((w) => w in rank);
    assert.deepStrictEqual(known, known.slice().sort((a, b) => rank[a] - rank[b]), k + ": failing, unreadable, unknown, late, ok, off");
  }
  const g = M.sources(raw.runs_unreadable.health).groups; assert.strictEqual(g[0].status, "unreadable"); assert.strictEqual(g[0].count, 10);
  assert.deepStrictEqual(M.sources(raw.unknown.health).groups.map((x) => x.status), ["unknown", "ok", "off"]);
  assert.deepStrictEqual(M.sources(raw.failing.health).groups.map((x) => x.status), ["failing", "ok", "off"]);
});
check("health model: a source row carries the engine's words (delay, error, back-off, detail, schedule, feeds) and its last success in IST", () => {
  const rows = (k) => Object.fromEntries(M.sources(raw[k].health, clockOf(k)).groups.flatMap((g) => g.rows.map((r) => [r.id, r])));
  const late = rows("late").deals;
  assert.strictEqual(late.name, "NSE bulk and block deals"); assert.strictEqual(late.status, "Late"); assert.strictEqual(late.word, "late"); assert.strictEqual(late.tone, "warning");
  assert.ok(late.lines.includes("expected since 15 Dec 10:00"), JSON.stringify(late.lines)); assert.ok(late.lines.includes("Last success 8:00 IST".replace("8:00", "08:00")) || late.lines.some((l) => /^Last success \d\d:\d\d IST \(/.test(l)), JSON.stringify(late.lines));
  const f = rows("failing").bse;
  assert.strictEqual(f.status, "Failing"); assert.strictEqual(f.tone, "loss"); assert.ok(f.lines.includes("Last error: ConnectionError: BSE did not answer (invented)"), JSON.stringify(f.lines));
  assert.ok(f.lines.includes("Last success 10:00 IST (60 min ago)"), JSON.stringify(f.lines));
  assert.ok(rows("failing").deals.lines.includes("Back-off: NSE refused or did not answer several requests; paused until 11:12 IST"), JSON.stringify(rows("failing").deals.lines));
  const u = rows("runs_unreadable").deals; assert.strictEqual(u.status, "File unreadable"); assert.strictEqual(u.tone, "loss"); assert.ok(u.lines.includes("Last error: source_runs.json could not be read"));
  const n = rows("never_run").bse_ann; assert.strictEqual(n.status, "Unknown"); assert.ok(n.lines.includes("BSE announcements have not run on this machine yet, so there is nothing to say about them."), JSON.stringify(n.lines));
  assert.ok(n.lines.includes("Last success: " + NA), "a source that never ran says so: Not available, never a time"); assert.ok(!n.lines.some((l) => /Last success \d/.test(l)));
  const o = rows("healthy").groww; assert.strictEqual(o.status, "Not configured"); assert.strictEqual(o.tone, "none"); assert.ok(!o.lines.some((l) => /^Last success/.test(l)), "a source that is not configured is not asked for a success");
  const ok = rows("healthy").deals; assert.strictEqual(ok.tone, "profit"); assert.ok(ok.lines.includes("Rows: 12") && ok.lines.includes("Last success 10:55 IST (5 min ago)"), JSON.stringify(ok.lines));
  assert.ok(ok.lines.some((l) => l.startsWith("Schedule: every minute 09:15")) && ok.lines.some((l) => l.startsWith("Feeds: agent, alerts, morning email")));
  assert.ok(M.sources(raw.unknown_status.health, NOW).groups.flatMap((g) => g.rows).some((r) => r.status === "Unknown" && r.word === "quarantined" && r.known === false && r.tone === "warning"));
});
check("health model: the watch service is the engine's own sentence, and 'last seen' stays whenever there is a time, whatever the market", () => {
  const w = (k) => M.watch(raw[k].health, raw[k].freshness, clockOf(k));
  const dead = w("closed_dead");
  assert.strictEqual(dead.title, "Watch service"); assert.strictEqual(dead.status, "Late"); assert.strictEqual(dead.tone, "warning"); assert.strictEqual(dead.needsYou, true);
  assert.ok(dead.lines.some((l) => l.startsWith("No heartbeat since 14:00 IST (6 h ago).")), JSON.stringify(dead.lines)); assert.ok(dead.lines.includes("Last seen 14:00 IST (6 h ago)"), JSON.stringify(dead.lines));
  const seen = w("closed_seen"); assert.strictEqual(seen.status, "OK"); assert.strictEqual(seen.tone, "profit"); assert.strictEqual(seen.needsYou, false);
  assert.deepStrictEqual(seen.lines.filter((l) => /seen/.test(l)), ["Market closed. Last seen 19:58 IST (2 min ago)."], "the engine's sentence already says when it was seen: no second 'Last seen' with the same time");
  const open = w("healthy"); assert.deepStrictEqual(open.lines.filter((l) => /seen/.test(l)), ["Watch service seen 10:59 IST (0 min ago)."], JSON.stringify(open.lines));
  const unk = w("unknown"); assert.strictEqual(unk.status, "Unknown"); assert.strictEqual(unk.tone, "warning"); assert.strictEqual(unk.needsYou, true);
  assert.ok(unk.lines.includes("No heartbeat from the watch service on this machine: it has not run here, or its file is gone.")); assert.ok(!unk.lines.some((l) => /^Last seen \d/.test(l)), "no time is made up for a service nobody saw");
  const bad = w("unreadable"); assert.strictEqual(bad.status, "File unreadable"); assert.strictEqual(bad.tone, "loss"); assert.ok(bad.lines.includes("watch_alive.json could not be read."));
  for (const k of ["unknown", "unreadable"]) assert.ok(w(k).tone !== "profit", k);
  const nt = w("unknown_status"); assert.strictEqual(nt.status, "Unknown"); assert.strictEqual(nt.tone, "warning"); assert.strictEqual(nt.word, "paused"); assert.strictEqual(nt.needsYou, true);
  // the same answer with a later page clock reads the day on the time: the clock is the page's, never the browser's
  assert.ok(M.watch(raw.healthy.health, raw.healthy.freshness, Date.parse("2031-03-03T05:00:00Z")).lines.includes("Last seen 15 Dec, 10:59 IST (0 min ago)".replace("15 Dec,", "15 Dec 2026,")), JSON.stringify(M.watch(raw.healthy.health, raw.healthy.freshness, Date.parse("2031-03-03T05:00:00Z")).lines));
  // the watch row of the report stands in when the freshness read failed
  const fb = M.watch(raw.closed_dead.health, {__error: {status: 500}}, EVENING); assert.strictEqual(fb.status, "Late"); assert.ok(fb.lines.some((l) => l.startsWith("No heartbeat since 14:00 IST")) && fb.lines.includes("Last seen 14:00 IST (6 h ago)"), JSON.stringify(fb.lines));
  const none = M.watch(null, null, NOW); assert.strictEqual(none.status, NA); assert.strictEqual(none.tone, "none"); assert.strictEqual(none.needsYou, null); assert.deepStrictEqual(none.lines, [NA]);
});
check("health model: a pre-market run in which nothing was checked shows the engine's words (nothing checked, not a pass), a red tone and a row that is failing", () => {
  const k = "canary_nothing_checked", c = M.canary(raw[k].integration, raw[k].health, clockOf(k)), line = raw[k].integration.line;
  assert.strictEqual(line.text, "Integration: nothing checked 08:35 · 0 passed, 12 skipped", "the engine's words"); assert.strictEqual(c.line, line.text); assert.strictEqual(c.lineTone, "loss"); assert.strictEqual(c.counts, "0 passed, 12 skipped");
  assert.ok(c.lines.includes("Last error: nothing was checked, so it has not passed"), JSON.stringify(c.lines)); assert.deepStrictEqual([c.status, c.tone], ["Failing", "loss"]); assert.ok(c.steps.length === 12 && c.steps.every((s) => s.word === "skipped"));
  const all = JSON.stringify(c); assert.ok(!/Integration: ok|"passed"/.test(all), "no ok line and no passed step: " + all);
  const sm = M.summary(raw[k].health, raw[k].freshness, raw[k].state, raw[k].approvals, raw[k].integration); assert.notStrictEqual(sm.state, "clear"); assert.notStrictEqual(sm.tone, "profit");
});
check("health model: the pre-market check counts passed, failed and skipped as the engine does, and a skipped step is never passed", () => {
  const c = (k) => M.canary(raw[k].integration, raw[k].health, clockOf(k));
  const sk = c("canary_skipped");
  assert.strictEqual(sk.counts, "7 passed, 5 skipped"); assert.strictEqual(sk.line, "Integration: ok 08:35 · 7 passed, 5 skipped"); assert.strictEqual(sk.lineTone, "profit");
  assert.strictEqual(sk.steps.filter((s) => s.word === "skipped").length, 5); assert.strictEqual(sk.steps.filter((s) => s.word === "passed").length, 7); assert.strictEqual(sk.steps.length, 12);
  assert.ok(sk.steps.filter((s) => s.word === "skipped").every((s) => s.tone === "none" && /^skipped/.test(s.detail)), JSON.stringify(sk.steps.filter((s) => s.word === "skipped")));
  assert.ok(sk.steps.filter((s) => s.word === "passed").every((s) => s.tone === "profit"));
  assert.strictEqual(sk.block, null); assert.strictEqual(sk.ranAt, "Ran 08:35 IST");
  const fl = c("canary_failed"); assert.strictEqual(fl.counts, "1 failed, 10 passed, 1 skipped"); assert.strictEqual(fl.lineTone, "loss"); assert.strictEqual(fl.block, "pre-market check failed: Yahoo prices");
  assert.deepStrictEqual(fl.steps.filter((s) => s.word === "failed").map((s) => [s.name, s.detail, s.tone]), [["Yahoo prices", "LookupError: Yahoo has no bars for SAMPLE-A (invented)", "loss"]]);
  assert.strictEqual(fl.status, "Failing"); assert.strictEqual(fl.tone, "loss");
  const all = c("healthy"); assert.strictEqual(all.counts, "11 passed, 1 skipped");
  const un = c("canary_unreadable"); assert.strictEqual(un.unreadable, true); assert.strictEqual(un.counts, NA); assert.deepStrictEqual(un.steps, []); assert.strictEqual(un.line, "Integration: result file unreadable"); assert.strictEqual(un.lineTone, "loss"); assert.strictEqual(un.ranAt, NA);
  const dmg = c("damaged_flag"); assert.ok(dmg.block.startsWith("the pre-market failure record could not be read; buys are held until")); assert.strictEqual(dmg.status, "File unreadable");
  const nr = c("nothing_recorded"); assert.strictEqual(nr.line, "Integration: not run yet"); assert.strictEqual(nr.counts, NA); assert.deepStrictEqual(nr.steps, []); assert.strictEqual(nr.ranAt, NA); assert.strictEqual(nr.lineTone, "none"); assert.strictEqual(nr.block, null);
  assert.strictEqual(c("fields_missing").counts, NA); assert.strictEqual(c("fields_missing").line, NA);
  // a step with neither flag is not passed
  const odd = fx("healthy").integration; odd.last.steps[0] = {name: "NSE deals", detail: "x"}; assert.strictEqual(M.canary(odd, raw.healthy.health, NOW).steps[0].word, NA);
  // a count the engine gave is shown as given; the model never counts the steps itself
  const lie = fx("canary_skipped").integration; lie.counts = {passed: 1, failed: 0, skipped: 0}; assert.strictEqual(M.canary(lie, raw.canary_skipped.health, NOW).counts, "1 passed");
  const running = fx("healthy").integration; running.running = true; assert.strictEqual(M.canary(running, raw.healthy.health, NOW).running, true);
  const off = fx("healthy").integration; off.enabled = false; assert.strictEqual(M.canary(off, raw.healthy.health, NOW).off, true); assert.strictEqual(M.canary(raw.healthy.integration, raw.healthy.health, NOW).off, false);
  assert.ok(!JSON.stringify(sk).includes("#health?tab=settings"), "no link to a sending page from here");
});
check("health model: banners say what the engine says: the stop, the day brake, damaged money files and a cancelled raise", () => {
  const b = (k) => M.banners(raw[k].state, raw[k].approvals, raw[k].health);
  assert.deepStrictEqual(b("healthy"), []);
  assert.deepStrictEqual(M.banners(raw.healthy.state, null, null), [], "no state judgments from an approvals answer that was not read");
  const h = b("halted"); assert.strictEqual(h[0].kind, "halt"); assert.strictEqual(h[0].tone, "loss");
  assert.strictEqual(h[0].text, raw.halted.health.halt.text, "the engine's stop sentence is shown as given");
  assert.strictEqual(h[0].text.split("kill-switch --release").length - 1, 1, "the release line appears once, not twice");
  const said = fx("halted").state; said.halt.text = "HALT is set since 15 Dec 10:35 IST (kill switch, by dashboard)."; assert.strictEqual(M.banners(said, null, null)[0].text, said.halt.text + " Only python -m trading_agent kill-switch --release, run on the server, undoes this.", "a sentence that does not say how to release it gets the fixed line once");
  assert.strictEqual(h[1].kind, "note"); assert.strictEqual(h[1].text, "A waiting raise to ₹90,000 was cancelled at 15 Dec 11:00 IST because trading was stopped. Ask again after release.");
  assert.strictEqual(M.banners({__error: {status: 500}}, raw.halted.approvals, raw.halted.health)[0].kind, "halt", "the report's own halt record stands in when the shared state read failed");
  assert.strictEqual(M.banners(raw.halted.state, null, null)[0].kind, "halt");
  assert.strictEqual(M.banners({__error: {status: 500}}, raw.healthy.approvals, raw.healthy.health)[0].kind, "halt_unknown", "the shared state could not be read and the report says nothing was stopped: not known, not 'not stopped'");
  const x = fx("halted").state; x.halt = {at: null, by: "unknown"}; assert.strictEqual(M.banners(x, null, null)[0].text, "Trading is stopped. Only python -m trading_agent kill-switch --release, run on the server, undoes this.");
  const d = b("day_brake"); assert.deepStrictEqual(d.map((x) => [x.kind, x.tone]), [["day_brake", "warning"]]); assert.ok(d[0].text.includes("3.8%") && /no new buys/.test(d[0].text), d[0].text);
  const u = b("day_brake_unknown"); assert.strictEqual(u[0].kind, "day_brake"); assert.ok(/cannot be measured/.test(u[0].text) && /counts as on/.test(u[0].text) && !/3\.8|NaN/.test(u[0].text), u[0].text);
  const m = b("damaged_money"); assert.deepStrictEqual(m.map((x) => [x.kind, x.tone, x.text]), [["buys_off", "loss", raw.damaged_money.approvals.buys_off]]);
  const ae = fx("healthy").approvals; ae.approvals_error = "The approvals file could not be read (invented)"; assert.deepStrictEqual(M.banners(raw.healthy.state, ae, null).map((x) => [x.kind, x.text]), [["approvals_error", "The approvals file could not be read (invented)"]]);
  const mo = fx("healthy").approvals; mo.budget.max_order_raise_cancelled_note = "A waiting raise of the per-order limit to 8% was cancelled (invented)."; assert.strictEqual(M.banners(raw.healthy.state, mo, null)[0].text, "A waiting raise of the per-order limit to 8% was cancelled (invented).");
  assert.deepStrictEqual(M.banners(raw.healthy.state, {on: false}, raw.healthy.health), []);
  for (const bad of [null, undefined, "x", 5, [], {__error: {status: 500}}]) assert.deepStrictEqual(M.banners(bad, bad, bad).map((x) => x.kind), ["halt_unknown"], String(bad) + ": nothing but 'not known'");
  assert.strictEqual(M.banners(raw.hostile.state, raw.hostile.approvals, raw.hostile.health)[0].text.includes(MARKUP), true, "markup in the engine's words is kept as text for the page to escape");
});
check("health model: the Groww logins are the engine's numbers, the meter takes them as given, and what cannot be known is said", () => {
  const g = (k) => M.groww(raw[k].health, clockOf(k));
  const am = g("logins_amber"); assert.strictEqual(am.sent, 110); assert.strictEqual(am.limit, 150); assert.strictEqual(am.level, "amber"); assert.strictEqual(am.levelLabel, "Amber"); assert.strictEqual(am.tone, "warning");
  assert.deepStrictEqual(am.meter, {value: 110, max: 150, low: 100, high: 140}); assert.strictEqual(am.label, "Groww token requests today: 110 of 150");
  assert.strictEqual(g("logins_red").levelLabel, "Red"); assert.strictEqual(g("logins_red").tone, "loss"); assert.strictEqual(g("logins_stopped").levelLabel, "Stopped"); assert.strictEqual(g("logins_stopped").tone, "loss"); assert.strictEqual(g("logins_stopped").label, "Groww token requests today: 146 of 150");
  assert.strictEqual(g("healthy").levelLabel, "OK"); assert.strictEqual(g("healthy").tone, "profit"); assert.strictEqual(g("healthy").label, "Groww token requests today: 0 of 150");
  assert.ok(am.stopNote.includes("145") && !/NaN|undefined/.test(am.stopNote), am.stopNote);
  assert.deepStrictEqual(am.last.slice(0, 2), raw.logins_amber.health.groww.logins.last.slice(0, 2).map((e) => ({time: Format.ist(e.at, NOW), host: e.host, result: e.result})), "the engine's rows, newest first, as given");
  assert.ok(am.last.every((r) => /^\d\d:\d\d IST$/.test(r.time) && r.host === "server" && /^(ok|refused-429|error-401)$/.test(r.result)), JSON.stringify(am.last));
  assert.strictEqual(am.last.length, raw.logins_amber.health.groww.logins.last.length, "the engine's own list, none cut or added");
  // the token: only its times, and the page never claims it works
  const t = g("token_times"); assert.deepStrictEqual(t.token, ["Saved token created 06:00 IST (5 h ago), expires 16 Dec, 06:00 IST (from the saved file). This page cannot tell whether Groww still accepts it; it never logs in to Groww."]); assert.strictEqual(t.tokenExpired, false);
  const ex = g("token_expired"); assert.strictEqual(ex.tokenExpired, true); assert.ok(ex.token[0].startsWith("Saved token created 13 Dec, 11:00 IST (2 days ago), expires 06:00 IST (from the saved file)."), ex.token[0]); assert.ok(ex.token.includes("The saved file says this token has expired."), JSON.stringify(ex.token));
  assert.deepStrictEqual(g("healthy").token, ["No saved token was found on this machine."]); assert.strictEqual(g("healthy").configured, false);
  for (const k of ["token_times", "token_expired", "logins_amber"]) assert.ok(!g(k).token.join(" ").match(/works|valid|accepted by|still good/i) || /cannot tell whether Groww still accepts/.test(g(k).token.join(" ")), k);
  // unreadable log: the count may be too low; skipped lines; this process
  const ur = g("logins_unreadable"); assert.strictEqual(ur.unreadable, true); assert.strictEqual(ur.unreadableNote, "The login log could not be read: the count below may be too low."); assert.deepStrictEqual(ur.files, ["groww_logins.jsonl"]);
  assert.strictEqual(g("logins_amber").unreadableNote, null); assert.strictEqual(g("logins_amber").skippedNote, null);
  assert.strictEqual(g("logins_skipped_lines").skippedNote, "2 lines of the login log are not entries and are not counted.");
  const tp = g("logins_this_process"); assert.strictEqual(tp.thisProcess.uncounted, true); assert.ok(tp.thisProcess.note.startsWith("In this process (the dashboard) a Groww login request could not be written to the login log")); assert.strictEqual(tp.thisProcess.tone, "loss");
  assert.strictEqual(g("logins_amber").thisProcess.note, null);
  const cd = g("cooldown"); assert.deepStrictEqual(cd.cooldown, {text: "Token requests are paused until 11:40 IST.", reason: "Groww refused the login: too many requests (invented)", status: 429}); assert.strictEqual(g("healthy").cooldown, null);
  assert.strictEqual(am.note, raw.logins_amber.health.groww.note); assert.ok(am.note.includes("Only the saved token's times are known here"));
  // a meter is never made up
  const odd = fx("logins_amber").health; odd.groww.logins.red_at = 50; assert.strictEqual(M.groww(odd, NOW).meter, null, "thresholds out of order: no meter");
  const miss = fx("logins_amber").health; delete miss.groww.logins.sent; const mm = M.groww(miss, NOW); assert.strictEqual(mm.meter, null); assert.strictEqual(mm.label, "Groww token requests today: " + NA); assert.strictEqual(mm.sent, null);
  const none = M.groww({}, NOW); assert.strictEqual(none.meter, null); assert.strictEqual(none.label, "Groww token requests today: " + NA); assert.deepStrictEqual(none.last, []); assert.strictEqual(none.level, null); assert.strictEqual(none.levelLabel, NA);
  const newer = fx("logins_amber").health; newer.groww.logins.level = "frozen"; const nl = M.groww(newer, NOW); assert.strictEqual(nl.levelLabel, "Unknown (frozen)"); assert.strictEqual(nl.level, "frozen"); assert.strictEqual(nl.tone, "warning");
  assert.ok(!JSON.stringify(am).includes("%"), "no percentage is shown");
});
check("health model: every state, the three hand-made ones and a failed read give no NaN, undefined, null or 'Paper trading only'", () => {
  const bad = /NaN|undefined|\bnull\b|Paper trading only|\[object/;
  for (const k of Object.keys(raw)) {
    const out = everything(k);
    const hostile = strings(out).filter((s) => bad.test(s.split(MARKUP).join("")));
    assert.deepStrictEqual(hostile, [], k);
  }
  for (const v of [null, undefined, 0, "", "x", [], [[]], {}, {__error: {status: 500, message: "x"}}, {ok: false, status: 0, message: "x"}, 7, true]) {
    const out = {s: M.summary(v, v, v, v), b: M.banners(v, v, v, NOW), so: M.sources(v), w: M.watch(v, v, NOW), c: M.canary(v, v, NOW), g: M.groww(v, NOW), n: M.note(v), a: M.asOf(v, NOW)};
    assert.deepStrictEqual(strings(out).filter((s) => bad.test(s)), [], JSON.stringify(v));
  }
  const f = everything("failed_reads"); assert.strictEqual(f.summary.needsYou, "Needs you: " + NA); assert.deepStrictEqual(f.banners.map((x) => x.kind), ["halt_unknown"], "a state that could not be read is 'not known', never 'not stopped'"); assert.strictEqual(f.sources.available, false); assert.deepStrictEqual(f.sources.groups, []);
  assert.strictEqual(f.watch.status, NA); assert.strictEqual(f.canary.line, NA); assert.strictEqual(f.groww.label, "Groww token requests today: " + NA); assert.strictEqual(f.note, "", "optional text: nothing"); assert.strictEqual(f.asOf, NA);
});
check("health model: engine text stays text: hostile markup comes through unchanged and the model builds no markup of its own", () => {
  for (const k of Object.keys(raw)) {
    const left = strings(everything(k)).map((s) => s.split(MARKUP).join(""));
    assert.deepStrictEqual(left.filter((s) => /[<>]/.test(s)), [], k + ": the only angle brackets in any output are the engine's own markup");
  }
  const out = JSON.stringify(everything("hostile"));
  assert.ok(out.split(MARKUP).length - 1 >= 4, "the engine's words with the markup in them are all there, as given");
  const h = everything("hostile");
  assert.ok(h.banners[0].text.includes("by " + MARKUP + ")")); assert.ok(h.canary.block.includes(MARKUP)); assert.ok(h.canary.steps.some((s) => s.detail.includes(MARKUP)));
  assert.ok(h.sources.groups.flatMap((g) => g.rows).some((r) => r.lines.some((l) => l.includes(MARKUP))));
  assert.strictEqual(Format.esc(h.banners[0].text).includes("<img"), false, "and the shell's escape makes it text");
});
check("health model: every time is shown in IST by the page's own clock, whatever the browser's zone", () => {
  const w = M.watch(raw.healthy.health, raw.healthy.freshness, NOW); assert.ok(w.lines.includes("Watch service seen 10:59 IST (0 min ago)."));
  assert.strictEqual(M.asOf(raw.healthy.health, NOW), "As of 11:00 IST"); assert.strictEqual(M.asOf(raw.healthy.health, EVENING), "As of 11:00 IST"); assert.strictEqual(M.asOf(raw.healthy.health, Date.parse("2026-12-16T11:00:00+05:30")), "As of 15 Dec, 11:00 IST");
  assert.strictEqual(M.asOf({at: "garbage"}, NOW), NA); assert.strictEqual(M.asOf({at: "2026-12-15T11:00:00"}, NOW), NA, "a time with no zone is never read in the browser's zone");
  assert.strictEqual(M.canary(raw.healthy.integration, raw.healthy.health, NOW).ranAt, "Ran 08:35 IST"); assert.strictEqual(M.canary(raw.healthy.integration, raw.healthy.health, Date.parse("2026-12-18T11:00:00+05:30")).ranAt, "Ran 15 Dec, 08:35 IST");
  assert.strictEqual(M.note(raw.healthy.health), raw.healthy.health.note);
});
check("health model: it makes no request, reads no clock of its own and no storage", () => {
  const src = fs.readFileSync(path.join(dir, "pages", "health-model.js"), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.ok(!/\bDate\.now\b|new Date\(\)|\bfetch\b|XMLHttpRequest|localStorage|sessionStorage|\.cookie\b|\bsetTimeout\b|\bsetInterval\b|Math\.random/.test(src));
});

// ---- the review of tasks 9 and 10: what the number does not count, what is not known, and the mutants that survived ---------------------------------------------------------------
const sumOf = (k, mut) => { const a = fx(k); if (mut) mut(a); return M.summary(a.health, a.freshness, a.state, a.approvals); };
check("health model: 'Needs you' is the engine's number as given, and it is never 'clear' or in the profit tone while something it does not count is true or not known", () => {
  const h = sumOf("healthy"); assert.deepStrictEqual([h.state, h.tone, h.needsYou, h.notCounted], ["clear", "profit", "Needs you: 0", []]);
  const want = {
    halted: ["Not counted in this number: trading is stopped."],
    day_brake: ["Not counted in this number: the day brake is on."],
    day_brake_unknown: ["Not counted in this number: the day brake cannot be measured today, so it counts as on."],
    damaged_money: ["Not counted in this number: buys are off because a money file is damaged."],
    logins_red: ["Not counted in this number: Groww token requests are at the red level."],
    logins_stopped: ["Not counted in this number: Groww token requests have stopped for today."],
    logins_amber: ["Not counted in this number: Groww token requests are at the amber level."],
    logins_this_process: ["Not counted in this number: this process could not write its Groww token requests down."]
  };
  for (const [k, lines] of Object.entries(want)) {
    const x = sumOf(k), a = raw[k].health.needs_you;
    assert.strictEqual(x.needsYou, "Needs you: " + a, k + ": the engine's number, as given");
    assert.deepStrictEqual(x.notCounted, lines, k);
    if (a === 0) assert.ok(x.state === "caution" && x.tone !== "profit", k + ": " + x.state + "/" + x.tone); else assert.ok(x.state === "needs" && x.tone !== "profit", k);
  }
  assert.ok(sumOf("halted").tone === "loss" && sumOf("damaged_money").tone === "loss" && sumOf("day_brake").tone === "warning");
  // token_expired: the saved token is the one the agent logs in again for when it needs one; the engine's own Groww row is ok, so it is not counted outside the number, and the page says so in the token line
  assert.deepStrictEqual([sumOf("token_expired").state, sumOf("token_expired").notCounted], ["clear", []]); assert.ok(M.groww(raw.token_expired.health, NOW).tokenExpired === true);
  // an unknown Groww level word is not ok
  assert.deepStrictEqual(sumOf("healthy", (a) => { a.health.groww.logins.level = "frozen"; }).notCounted, ["Not counted in this number: Groww token requests are at an unknown level (frozen)."]);
  // a state or an approvals read that failed is said, never taken for 'no stop' and 'no money notes'
  const bad = M.summary(raw.healthy.health, raw.healthy.freshness, null, null);
  assert.deepStrictEqual([bad.state, bad.notCounted], ["caution", ["Not counted in this number: whether trading is stopped is not known.", "Not counted in this number: the approvals book could not be read."]]);
  assert.strictEqual(M.summary(raw.healthy.health, raw.healthy.freshness, {halt: null}, {on: false}).state, "clear", "an approvals book that is off is not an error");
  assert.strictEqual(M.summary(raw.healthy.health, raw.healthy.freshness).state, "clear", "arguments not given are not judged (the older call)");
  assert.deepStrictEqual(sumOf("healthy", (a) => { a.approvals.approvals_error = "x"; }).notCounted, ["Not counted in this number: the approvals book reports an error."]);
  // the engine's own figures disagree
  const dis = sumOf("late", (a) => { a.health.needs_you = 0; });
  assert.ok(dis.state === "caution" && dis.tone !== "profit" && dis.notCounted.includes("The engine's counts do not agree.") && dis.needsYou === "Needs you: 0" && dis.lines.some((l) => /Late: 2/.test(l)), JSON.stringify(dis));
  // needs 1 is not clear (a threshold of 2 would show it as fine)
  const one = sumOf("never_run"); assert.deepStrictEqual([one.needsYou, one.state], ["Needs you: 1", "needs"]); assert.notStrictEqual(one.tone, "profit");
  for (const v of [NaN, Infinity, -1, 2.5, "3", 1e9, 5000]) { const x = sumOf("healthy", (a) => { a.health.needs_you = v; }); assert.deepStrictEqual([x.needsYou, x.state, x.tone], ["Needs you: " + NA, "unavailable", "warning"], String(v)); }
  const miss = sumOf("healthy", (a) => { delete a.health.needs_you; }); assert.deepStrictEqual([miss.needsYou, miss.tone], ["Needs you: " + NA, "none"]);
  // a count that is not a whole number is said, not dropped
  const odd = sumOf("healthy", (a) => { a.health.counts.late = "2"; a.health.counts.unknown = 0.5; }); assert.ok(odd.lines.includes("Late: " + NA) && odd.lines.includes("Unknown: " + NA), JSON.stringify(odd.lines));
  // NSE is said open only when the engine says exactly true
  for (const v of [undefined, null, "true", 1, "yes"]) { const x = sumOf("healthy", (a) => { if (v === undefined) delete a.freshness.market_open; else a.freshness.market_open = v; }); assert.ok(!x.lines.some((l) => /NSE/.test(l)), String(v)); }
  assert.ok(sumOf("healthy").lines.includes("NSE is open.") && sumOf("closed_seen").lines.includes("NSE is closed."));
  assert.ok(!/Stopped\.|at Red|at Amber/.test(JSON.stringify([sumOf("logins_stopped").notCounted, sumOf("logins_red").notCounted])), "plain words for a level, not the chip's label");
});
check("health model: the groww answer that is not there says Not available, and an unreadable token file is never 'not found'", () => {
  for (const v of [{}, {note: "x"}, {groww: null}, {groww: "x"}, {groww: []}]) { const g = M.groww(v, NOW); assert.deepStrictEqual([g.available, g.token, g.level, g.meter, g.levelLabel], [false, [NA], null, null, NA], JSON.stringify(v)); assert.ok(!/No saved token/.test(JSON.stringify(g))); }
  const real = M.groww(raw.healthy.health, NOW); assert.strictEqual(real.available, true); assert.deepStrictEqual(real.token, ["No saved token was found on this machine."], "only where the engine's answer says there is none");
  const dmg = fx("healthy").health; dmg.groww.unreadable = ["groww_token.json"]; dmg.groww.token = null;
  const g = M.groww(dmg, NOW); assert.deepStrictEqual(g.token, ["The saved token file could not be read."]); assert.ok(g.files.includes("groww_token.json"));
  const wide = fx("healthy").health; wide.groww.logins.limit = 200; wide.groww.logins.red_at = 190; wide.groww.logins.warn_at = 120; wide.groww.logins.sent = 7;
  assert.deepStrictEqual(M.groww(wide, NOW).meter, {value: 7, max: 200, low: 120, high: 190}, "the meter is the engine's own limit, not a fixed 150");
});
check("health model: the survivors of the review: order as the engine gave it, an unreadable result is not counted, an unknown line level is a warning, a truthy skipped is skipped, nothing is escaped here", () => {
  const h = fx("late").health; const names = h.sources.map((r) => r.name);
  assert.deepStrictEqual(M.sources(h, NOW).groups.flatMap((g) => g.rows.map((r) => r.name)).sort(), names.slice().sort());
  const ids = (h2) => M.sources(h2, NOW).groups.map((g) => g.status);
  assert.deepStrictEqual(ids(h), h.sources.map((r) => r.status).filter((x, i, a) => a.indexOf(x) === i), "groups in the order the engine's rows first show each status");
  for (const g of M.sources(h, NOW).groups) { const mine = h.sources.filter((r) => r.status === g.status).map((r) => r.name); assert.deepStrictEqual(g.rows.map((r) => r.name), mine, "rows in the engine's order inside a group"); }
  const un = fx("healthy").integration; un.unreadable = true; assert.strictEqual(M.canary(un, raw.healthy.health, NOW).counts, NA, "an unreadable result is never counted, even if a count is still in the answer");
  const lv = fx("healthy").integration; lv.line.level = "weird"; assert.strictEqual(M.canary(lv, raw.healthy.health, NOW).lineTone, "warning");
  const sk = fx("healthy").integration; sk.last.steps[0].skipped = 1; sk.last.steps[0].ok = true; assert.strictEqual(M.canary(sk, raw.healthy.health, NOW).steps[0].word, "skipped");
  const emp = fx("healthy").integration; emp.line.text = ""; assert.strictEqual(M.canary(emp, null, NOW).line, "", "an empty optional text prints nothing");
  assert.strictEqual(M.note({note: ""}), ""); assert.strictEqual(M.note({}), "");
  for (const k of Object.keys(raw)) assert.ok(!/&(lt|gt|amp|quot|#39);/.test(JSON.stringify(everything(k)).split(MARKUP).join("")), k + ": the model never escapes (the page does, once)");
  assert.ok(JSON.stringify(everything("hostile")).includes(MARKUP) && !JSON.stringify(everything("hostile")).includes("&lt;"));
});
check("health model: when the two reads of the watch service differ, the worse one is shown with one fixed line that they differ", () => {
  const f = fx("healthy").freshness, h = fx("healthy").health;
  assert.ok(!M.watch(h, f, NOW).lines.some((l) => /differ/.test(l)), "equal reads: no line");
  const row = h.sources.find((r) => r.id === "watch"); row.status = "failing";
  const w = M.watch(h, f, NOW); assert.strictEqual(w.word, "failing"); assert.ok(w.lines.some((l) => l === "The two reads of the watch service differ (the freshness says OK, the health report says Failing): the worse one is shown."), JSON.stringify(w.lines));
  row.status = "ok"; f.watch_status.status = "late"; const w2 = M.watch(h, f, NOW); assert.strictEqual(w2.word, "late", "the freshness is the worse one here"); assert.ok(w2.lines.some((l) => /differ/.test(l)));
  row.status = "mystery"; f.watch_status.status = "ok"; assert.strictEqual(M.watch(h, f, NOW).word, "mystery", "a word the table does not know is worse than ok");
  for (const k of Object.keys(raw)) { const a = raw[k]; if (a.freshness && a.freshness.watch_status && a.health.sources) { const r = a.health.sources.find((x) => x.id === "watch"); if (r && r.status !== a.freshness.watch_status.status) assert.ok(M.watch(a.health, a.freshness, NOW).lines.some((l) => /differ/.test(l)), k); } }
});
check("health model: the approvals book off is not an error, and what the look-ups found after a stop is shown as the engine gave it", () => {
  assert.strictEqual(M.approvalsOff({on: false}), true); assert.strictEqual(M.approvalsOff({on: true}), false); assert.strictEqual(M.approvalsOff(null), false); assert.strictEqual(M.approvalsOff({}), false);
  assert.strictEqual(M.OFF_LINE, "Approvals are off, so there are no money-file or waiting-raise notes to show.");
  const a = fx("halted"); a.approvals.kill_lookups = {at: "2026-12-15T10:36:00+05:30", summary: "2 orders of unknown outcome: 1 filled, 1 cancelled (invented)"};
  const b = M.banners(a.state, a.approvals, a.health, NOW);
  assert.deepStrictEqual(b.map((x) => x.kind), ["halt", "note", "kill_lookups"]); assert.strictEqual(b[2].text, "After the stop, the look-ups of orders of unknown outcome found: 2 orders of unknown outcome: 1 filled, 1 cancelled (invented) (10:36 IST)");
  a.approvals.kill_lookups = {summary: "x"}; assert.strictEqual(M.banners(a.state, a.approvals, a.health, NOW)[2].text, "After the stop, the look-ups of orders of unknown outcome found: x");
  a.approvals.kill_lookups = {summary: ""}; assert.strictEqual(M.banners(a.state, a.approvals, a.health, NOW).length, 2); a.approvals.kill_lookups = "x"; assert.strictEqual(M.banners(a.state, a.approvals, a.health, NOW).length, 2);
});


// ---- fix round B1: buys held outside the number, reads that fail after a good one, the holiday list, and the small wording fixes ---------------------------------------------------------
const sum5 = (k, mut, stale) => { const a = fx(k); if (mut) mut(a); return M.summary(a.health, a.freshness, a.state, a.approvals, a.integration, stale); };
const HELD = "Not counted in this number: buys are held (pre-market check).";
check("health model (F1): buys held by the pre-market failure record are said outside the number, in the loss tone, and never look clear (the engine's canary row reads ok and needs_you is 0)", () => {
  const x = sum5("flag_left");
  assert.deepStrictEqual([x.needsYou, x.state, x.tone, x.notCounted], ["Needs you: 0", "caution", "loss", [HELD]], JSON.stringify(x));
  assert.ok(raw.flag_left.health.sources.find((r) => r.id === "canary").status === "ok" && raw.flag_left.integration.canary, "the real engine state: row ok, buys held");
  // not said twice when the engine's own number already counts it (failing or unreadable pre-market row), and not said when nothing is held
  for (const k of ["canary_failed", "damaged_flag", "healthy", "canary_skipped", "canary_unreadable"]) assert.ok(!sum5(k).notCounted.includes(HELD), k);
  assert.strictEqual(sum5("canary_failed").state, "needs"); assert.strictEqual(sum5("healthy").state, "clear");
  // with other things outside the number, the held buys are one more line, in order
  const both = sum5("halted", (a) => { a.integration.canary = "pre-market check failed: x"; });
  assert.deepStrictEqual(both.notCounted, ["Not counted in this number: trading is stopped.", HELD]);
  // a held-buys text in the answer and no canary row at all is still said
  assert.ok(sum5("flag_left", (a) => { a.health.sources = a.health.sources.filter((r) => r.id !== "canary"); }).notCounted.includes(HELD));
  // a late or unknown canary row is counted by the engine's number; a status word the page does not know is not one of the four, so the line is said
  assert.ok(!sum5("flag_left", (a) => { a.health.sources.find((r) => r.id === "canary").status = "late"; }).notCounted.includes(HELD));
  assert.ok(sum5("flag_left", (a) => { a.health.sources.find((r) => r.id === "canary").status = "quarantined"; }).notCounted.includes(HELD));
  // an integration read that failed is said, one that was never asked for (argument not given) is not judged
  assert.deepStrictEqual(M.summary(raw.healthy.health, raw.healthy.freshness, raw.healthy.state, raw.healthy.approvals, null).notCounted, ["Not counted in this number: whether buys are held by the pre-market check is not known."]);
  assert.strictEqual(M.summary(raw.healthy.health, raw.healthy.freshness, raw.healthy.state, raw.healthy.approvals).state, "clear");
  for (const bad of [true, "x", 3, []]) assert.strictEqual(M.summary(raw.healthy.health, raw.healthy.freshness, raw.healthy.state, raw.healthy.approvals, bad).state, "caution", String(bad));
  for (const empty of ["", "  ", null, 0]) assert.ok(!sum5("flag_left", (a) => { a.integration.canary = empty; }).notCounted.includes(HELD), "an empty text holds nothing: " + JSON.stringify(empty));
});
check("health model (F1): a source with a back-off keeps its group open whatever its status word; the others stay folded", () => {
  const g = (k) => M.sources(raw[k].health, NOW).groups;
  const okFlag = g("flag_left").find((x) => x.status === "ok");
  assert.strictEqual(okFlag.held, true, "the OK group holds the pre-market row with its back-off line");
  assert.ok(okFlag.rows.find((r) => r.id === "canary").lines.includes("Back-off: new buys paused until a check passes"));
  assert.ok(g("healthy").every((x) => x.held === false), "nothing paused: the OK and Not configured groups stay folded");
  for (const k of Object.keys(raw)) for (const grp of g(k)) {
    const backoff = raw[k].health.sources.some((r) => r.status === grp.status && typeof r.backoff === "string" && r.backoff.trim() !== "");
    assert.strictEqual(grp.held, backoff, k + " / " + grp.status);
  }
  const off = fx("healthy").health; off.sources.find((r) => r.status === "off").backoff = "paused by the engine";
  assert.strictEqual(M.sources(off, NOW).groups.find((x) => x.status === "off").held, true, "a Not configured row with a back-off is not folded away either");
  const word = fx("healthy").health; word.sources[0].status = "quarantined"; word.sources[0].backoff = "";
  assert.strictEqual(M.sources(word, NOW).groups.find((x) => x.status === "quarantined").held, false, "no back-off text: the engine's own word still decides the group is not folded (the view)");
});
check("health model (F2): a read that failed after a good one keeps the last number, marks it, is never clear, and says what is not known since when", () => {
  const stale = (name, since) => { const o = {}; o[name] = {since: since || "10:58 IST", age: "4 min ago"}; return o; };
  const st = sum5("healthy", null, stale("state"));
  assert.deepStrictEqual([st.needsYou, st.state, st.tone, st.notCounted], ["Needs you: 0", "caution", "warning", ["Whether trading is stopped is not known since 10:58 IST."]]);
  const ap = sum5("healthy", null, stale("approvals"));
  assert.deepStrictEqual([ap.state, ap.tone, ap.notCounted], ["caution", "warning", ["Whether buys are off is not known since 10:58 IST."]]);
  const it = sum5("healthy", null, stale("integration"));
  assert.deepStrictEqual([it.state, it.tone, it.notCounted], ["caution", "warning", ["Whether buys are held by the pre-market check is not known since 10:58 IST."]]);
  const fr = sum5("healthy", null, stale("freshness"));
  assert.deepStrictEqual([fr.state, fr.tone, fr.notCounted], ["caution", "warning", ["Whether the watch service is running is not known since 10:58 IST."]]);
  const hl = sum5("healthy", null, stale("health"));
  assert.deepStrictEqual([hl.needsYou, hl.state, hl.tone, hl.notCounted, hl.needsAge], ["Needs you: 0", "caution", "warning", ["The health report could not be read since 10:58 IST: the number is the last one it gave."], "Last good read: 10:58 IST (4 min ago)"]);
  assert.strictEqual(sum5("healthy").needsAge, null, "nothing failed: no mark");
  // with a number above nothing the answer says it needs you, and the marks are still said
  const late = sum5("late", null, Object.assign(stale("state"), stale("approvals"))); assert.strictEqual(late.state, "needs"); assert.strictEqual(late.notCounted.length, 2);
  // all four at once, a stop that was known before the failure, and a loss line beside it
  const all = sum5("halted", null, Object.assign(stale("state"), stale("approvals"), stale("integration"), stale("health")));
  assert.deepStrictEqual([all.state, all.tone], ["caution", "loss"]); assert.strictEqual(all.notCounted.length, 5); assert.strictEqual(all.notCounted[0], "Not counted in this number: trading is stopped.");
  // never the clear look for any one of them, in any fixture whose number is 0
  for (const k of Object.keys(raw)) { const a = raw[k]; if (!a.health || a.health.needs_you !== 0) continue; for (const n of ["state", "approvals", "integration", "health", "freshness"]) { const x = sum5(k, null, stale(n)); assert.ok(x.state !== "clear" && x.tone !== "profit", k + " " + n); } }
  // a mark with no time is not a mark (nothing is made up); a stale time is the engine-independent page's own, so the line carries it as given
  for (const bad of [null, undefined, "", {}, {since: ""}, {since: 5}, "x"]) assert.strictEqual(sum5("healthy", null, {state: bad}).state, "clear", JSON.stringify(bad));
  assert.strictEqual(sum5("healthy", null, {health: {since: "10:58 IST"}}).needsAge, "Last good read: 10:58 IST", "no age: no brackets");
});
check("health model (F3): 'NSE is open.' is said only when the engine says its holiday list was read; otherwise the engine's own sentence follows, in words that say weekdays only", () => {
  const line = (k, mut) => sum5(k, mut).lines.filter((l) => /^NSE/.test(l));
  assert.deepStrictEqual(line("healthy"), ["NSE is open."]); assert.deepStrictEqual(line("closed_seen"), ["NSE is closed."]);
  assert.deepStrictEqual(line("calendar_missing"), ["NSE open (weekdays only: the saved NSE holiday list is missing or could not be read)."]);
  assert.deepStrictEqual(line("calendar_missing", (a) => { a.freshness.market_open = false; }), ["NSE closed (weekdays only: the saved NSE holiday list is missing or could not be read)."]);
  const plain = (k, mut) => line(k, mut).some((l) => /^NSE is (open|closed)\.$/.test(l));
  for (const bad of [undefined, null, "x", 1, [], {}, {known: false}, {known: "true"}, {known: 1}, {known: null, text: "x"}, {text: "the list is fine"}, {known: undefined}]) {
    assert.ok(!plain("healthy", (a) => { if (bad === undefined) delete a.freshness.calendar; else a.freshness.calendar = bad; }), "freshness.calendar = " + JSON.stringify(bad));
    assert.ok(!plain("healthy", (a) => { if (bad === undefined) delete a.health.calendar; else a.health.calendar = bad; }) || bad === undefined, "health.calendar = " + JSON.stringify(bad));
  }
  assert.deepStrictEqual(line("healthy", (a) => { delete a.freshness.calendar; }), ["NSE open (whether the holiday list could be read is not known)."], "an engine that does not say is not taken to have read the list");
  assert.deepStrictEqual(line("healthy", (a) => { a.health.calendar = {known: false, text: "weekdays only: the list could not be read."}; }), ["NSE open (weekdays only: the list could not be read)."], "the health report's own word counts too");
  assert.deepStrictEqual(line("healthy", (a) => { a.freshness.calendar = {known: false}; }), ["NSE open (the holiday list could not be read)."]);
  assert.deepStrictEqual(line("healthy", (a) => { delete a.health.calendar; }), ["NSE is open."], "a report that does not carry the field leaves the freshness's word");
  assert.ok(!line("healthy", (a) => { a.freshness.market_open = "true"; }).length, "still only a true or false from the engine");
  assert.ok(!JSON.stringify(everything("fields_missing")).includes('"NSE is open."') || raw.fields_missing.freshness.calendar.known === true);
  assert.strictEqual(sum5("calendar_missing").state, "clear", "weekdays only is said in words; the engine's number and the look are unchanged by it");
});
check("health model (nits): a bare 'halt: true' is a stop; the watch service needing you while the number says 0 is the counts-do-not-agree line", () => {
  for (const yes of [true, {text: "x"}, 1, "yes", {}]) {
    const x = sum5("healthy", (a) => { a.state.halt = yes; }); assert.deepStrictEqual([x.state, x.tone, x.notCounted], ["caution", "loss", ["Not counted in this number: trading is stopped."]], JSON.stringify(yes));
    const a = fx("healthy"); a.state.halt = yes; const b = M.banners(a.state, a.approvals, a.health, NOW); assert.strictEqual(b[0].kind, "halt", JSON.stringify(yes));
  }
  const a = fx("healthy"); a.state.halt = true; const b = M.banners(a.state, a.approvals, a.health, NOW);
  assert.strictEqual(b[0].text, "Trading is stopped. Only python -m trading_agent kill-switch --release, run on the server, undoes this.");
  for (const no of [null, false]) assert.strictEqual(sum5("healthy", (x) => { x.state.halt = no; }).state, "clear", JSON.stringify(no));
  const w = sum5("healthy", (x) => { x.freshness.watch_status.needs_you = true; });
  assert.deepStrictEqual([w.state, w.tone, w.notCounted], ["caution", "warning", ["The engine's counts do not agree."]]);
  const both = sum5("late", (x) => { x.health.needs_you = 0; x.freshness.watch_status.needs_you = true; }); assert.deepStrictEqual(both.notCounted, ["The engine's counts do not agree."], "said once");
  assert.strictEqual(sum5("late", (x) => { x.freshness.watch_status.needs_you = true; }).state, "needs");
});

(async () => {
  for (const t of pending) { if (process.env.CHECK_ONLY && !t.name.includes(process.env.CHECK_ONLY)) continue; try { await withLimit(Promise.resolve().then(t.fn), t.ms); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
