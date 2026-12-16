// Drives the Strategy lab's service in trading_agent/ui/next/ under Node, with fakes for the network.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_strategy.py.
const assert = require("assert");
const path = require("path");
const fs = require("fs");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const StrategyService = require(path.join(dir, "services", "strategy-service.js"));
const Api = require(path.join(dir, "services", "api-client.js"));
const Format = require(path.join(dir, "components", "format.js"));
const Loader = require(path.join(dir, "state", "loader.js"));
const Address = require(path.join(dir, "state", "address.js"));
const StrategyModel = require(path.join(dir, "pages", "strategy-model.js"));
const StrategyPage = require(path.join(dir, "pages", "strategy.js"));
const fx = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "strategy-accounts.json"), "utf8"));
const clone = (v) => JSON.parse(JSON.stringify(v));
const NOW = Date.parse("2026-12-15T05:00:30Z");   // 10:30 IST, when the fixtures were made
const res = (v) => (v && v.__error ? {ok: false, status: v.__error.status, message: v.__error.message} : {ok: true, data: v});

const failures = []; let n = 0;
const pending = [];
function check(name, fn) { n++; pending.push({name, fn}); }
const LIMIT_MS = 5000;
let finished = false;
process.on("exit", () => { if (!finished) { failures.push("harness stopped before every check finished (a check never settled)"); console.log(JSON.stringify({n, failures})); process.exitCode = 1; } });
function withLimit(p) {
  let timer;
  const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("did not finish within " + LIMIT_MS + " ms")), LIMIT_MS); });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}
function rig(answer) {
  const calls = [];
  return {calls, Api: {get: (p) => (calls.push(["GET", p]), Promise.resolve(answer === undefined ? {} : answer)), post: (p, b) => (calls.push(["POST", p, b]), Promise.resolve({}))}};
}
// a fetch double: records every request and answers with the given status and body
function fakeFetch(status, body) {
  const f = (url, opts) => { f.calls.push([url, opts]); return Promise.resolve({ok: status >= 200 && status < 300, status, text: () => Promise.resolve(typeof body === "string" ? body : JSON.stringify(body))}); };
  f.calls = []; return f;
}

check("strategy service: one GET, the exact literal", async () => {
  const r = rig(), S = StrategyService.create(r.Api);
  await S.paperAccounts();
  assert.deepStrictEqual(r.calls, [["GET", "/api/paper-accounts"]]);
});
check("strategy service: the answer comes back as it is, with no retry and no cache", async () => {
  const r = rig(fx.paper), S = StrategyService.create(r.Api);
  assert.strictEqual(await S.paperAccounts(), fx.paper);
  assert.strictEqual(await S.paperAccounts(), fx.paper);
  assert.strictEqual(r.calls.length, 2);   // asked twice, sent twice
});
check("strategy service: a failure is the client's own rejection, passed on once", async () => {
  let n = 0; const err = {status: 500, message: "OSError: the forward folder could not be read (fixture)"};
  const S = StrategyService.create({get: () => { n++; return Promise.reject(err); }, post: () => { throw new Error("post"); }});
  await assert.rejects(() => S.paperAccounts(), (e) => e === err);
  assert.strictEqual(n, 1);   // no retry
});
check("strategy service: it offers the one read and nothing else", () => {
  assert.deepStrictEqual(Object.keys(StrategyService.create(rig().Api)).sort(), ["paperAccounts"]);
  assert.deepStrictEqual(Object.keys(StrategyService).sort(), ["create", "paperAccounts"]);
});
check("strategy service: the default instance goes through the shared Api client as a GET", async () => {
  const f = fakeFetch(200, fx.paper_none), A = Api.create({fetch: f}), S = StrategyService.create(A);
  assert.deepStrictEqual(await S.paperAccounts(), fx.paper_none);
  assert.strictEqual(f.calls.length, 1);
  assert.strictEqual(f.calls[0][0], "/api/paper-accounts");
  assert.strictEqual(f.calls[0][1].method, "GET"); assert.strictEqual(f.calls[0][1].body, undefined);
});
check("strategy service: the file holds one /api/ literal and no post, fetch or storage", () => {
  const src = fs.readFileSync(path.join(dir, "services", "strategy-service.js"), "utf8");
  const code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.deepStrictEqual(code.match(/\/api\/[A-Za-z0-9_\-\/]*/g), ["/api/paper-accounts"]);
  assert.ok(!/\bpost\b|\bfetch\b|XMLHttpRequest|localStorage|sessionStorage|document\.cookie/.test(code));
});
check("the runtime guard refuses the research POSTs and sends nothing", async () => {
  const f = fakeFetch(200, {}), A = Api.create({fetch: f});
  for (const p of ["/api/backtest", "/api/screen", "/api/factor-backtest", "/api/signal-lab", "/api/jobs", "/api/settings", "/api/integration/run", "/api/paper-accounts"])
    await assert.rejects(() => A.post(p, {}), (e) => e.status === 0, p);
  assert.strictEqual(f.calls.length, 0);
});
check("the runtime POST list is still exactly the six paths", async () => {
  const f = fakeFetch(200, {ok: true}), A = Api.create({fetch: f});
  for (const p of ["/api/kill-switch", "/api/groww/refresh", "/api/groww-report", "/api/approvals/review", "/api/approvals/approve", "/api/approvals/reject"]) await A.post(p, {});
  assert.strictEqual(f.calls.length, 6);
  const src = fs.readFileSync(path.join(dir, "services", "api-client.js"), "utf8");
  assert.strictEqual((/var POST_PATHS = Object\.freeze\(\[([^\]]*)\]\);/.exec(src)[1].match(/"\/api\/[^"]+"/g) || []).length, 6);
});
check("the paper accounts fixture: the answers a page will meet", () => {
  assert.deepStrictEqual(fx.paper.accounts.map((a) => a.key), ["forward", "model", "resmom", "top10", "brake", "cluster"]);
  assert.deepStrictEqual(fx.paper.accounts.map((a) => !!a.started), [true, true, false, false, false, false]);
  assert.ok(fx.paper.accounts[2].error && fx.paper_none.accounts.every((a) => a.started === false && !a.error));
  assert.deepStrictEqual(fx.paper_failed, {__error: {status: 500, message: "OSError: the forward folder could not be read (fixture)"}});
  assert.ok(/<img/.test(fx.paper_hostile.accounts[2].error) && /<img/.test(fx.state_forward_hostile.forward.error));
});


// ---- the model -----------------------------------------------------------------------------------------------------------------
check("research words: a fixed map, Failed never in the profit tone", () => {
  assert.deepStrictEqual(StrategyModel.research("no edge", "validation"), {word: "Failed", text: "Failed: no edge", tone: "loss"});
  assert.strictEqual(StrategyModel.research("too small to trade", "signal").word, "Failed");
  assert.strictEqual(StrategyModel.research("warn", "friction").word, "Not evaluated", "a friction check is not a research verdict: Passed and Failed are for the gate and research results only");
  assert.strictEqual(StrategyModel.research("<b>new</b>", "signal").word, "Not evaluated");
});
check("research words: every row of the map, and nothing else", () => {
  const want = {validation: {"likely skill": ["Passed", "profit"], "could be luck": ["Incomplete", "warning"], "no edge": ["Failed", "loss"]},
    signal: {"predictive": ["Passed", "profit"], "could be luck": ["Incomplete", "warning"], "too small to trade": ["Failed", "loss"], "reversed": ["Failed", "loss"], "no edge": ["Failed", "loss"], "not enough data": ["Not evaluated", "none"]},
    gate: {"clear": ["Passed", "profit"], "tripped": ["Failed", "loss"], "not armed": ["Incomplete", "warning"]}};
  for (const fam of Object.keys(want)) for (const w of Object.keys(want[fam])) {
    const r = StrategyModel.research(w, fam);
    assert.deepStrictEqual([r.word, r.tone, r.text], [want[fam][w][0], want[fam][w][1], want[fam][w][0] + ": " + w], fam + "/" + w);
  }
  for (const w of ["ok", "warn", "n/a"]) assert.strictEqual(StrategyModel.research(w, "friction").word, "Not evaluated", w);
  // a word from another family, a prototype name, a non-string and an unknown family are all Not evaluated
  for (const [w, f] of [["predictive", "validation"], ["ok", "signal"], ["tripped", "friction"], ["clear", "validation"], ["constructor", "signal"], ["__proto__", "gate"], ["toString", "friction"], [5, "signal"], [null, "gate"], ["no edge", "other"], ["no edge", "constructor"], ["no edge", undefined]]) {
    const r = StrategyModel.research(w, f); assert.strictEqual(r.word, "Not evaluated", String(w) + "/" + String(f)); assert.strictEqual(r.tone, "none");
  }
  assert.strictEqual(StrategyModel.research("<b>new</b>", "signal").text, "Not evaluated: <b>new</b>");
  assert.strictEqual(StrategyModel.research(7, "signal").text, "Not evaluated: Not available");
});
check("level: a friction check's own level as a plain word, never Passed or Failed", () => {
  assert.deepStrictEqual(StrategyModel.level("ok"), {word: "OK", text: "OK", tone: "profit"});
  assert.deepStrictEqual(StrategyModel.level("warn"), {word: "Warning", text: "Warning", tone: "warning"});
  assert.deepStrictEqual(StrategyModel.level("n/a"), {word: "Not applicable yet", text: "Not applicable yet", tone: "none"});
  assert.deepStrictEqual(StrategyModel.level("<b>odd</b>"), {word: "<b>odd</b>", text: "<b>odd</b>", tone: "none"});
  for (const bad of [undefined, null, 5, "", "constructor", "__proto__", "toString"]) { const l = StrategyModel.level(bad); assert.strictEqual(l.tone, "none", String(bad)); assert.ok(!/^(Passed|Failed|OK|Warning)$/.test(l.word), String(bad)); }
});
check("friction: tripped, clear, not armed and unreadable", () => {
  const g = (k) => StrategyModel.friction(res(fx[k]), NOW).gate.verdict.word;
  assert.strictEqual(g("state_forward_tripped"), "Failed"); assert.strictEqual(g("state_forward_clear"), "Passed");
  assert.strictEqual(g("state_forward_new"), "Incomplete"); assert.strictEqual(g("state_forward_unreadable"), "Not evaluated");
  assert.strictEqual(StrategyModel.friction(res(fx.state_empty), NOW).state, "empty");
  assert.strictEqual(StrategyModel.friction(res(fx.state_empty), NOW).message, "The forward test has not started. The server starts it on its first run after the close.");
});
check("friction: the engine's own gate text, checks and rebalances, with the verdict of each check from its status", () => {
  const raw = fx.state_forward_tripped.forward.telemetry, m = StrategyModel.friction(res(fx.state_forward_tripped), NOW);
  assert.strictEqual(m.gate.text, raw.gate.text);
  assert.deepStrictEqual(m.checks.map((c) => [c.name, c.target, c.text]), raw.checks.map((c) => [c.name, c.target, c.text]));
  assert.deepStrictEqual(m.checks.map((c) => c.level.word), raw.checks.map((c) => ({ok: "OK", warn: "Warning", "n/a": "Not applicable yet"}[c.status])));
  assert.ok(m.checks.some((c) => c.level.word === "Warning" && c.level.tone === "warning"));   // a friction warning is a warning, never Failed and never in the profit tone
  assert.ok(!m.checks.some((c) => c.verdict) && !JSON.stringify(m.checks).includes("Failed"));
  assert.deepStrictEqual(m.rebalances.map((r) => r.kind), raw.per_rebalance.map((r) => (r.build ? "Built" : "Monthly")));
  assert.strictEqual(m.rebalances[1].charges, Format.inr(raw.per_rebalance[1].charges)); assert.strictEqual(m.rebalances[1].turnover, Format.pct(raw.per_rebalance[1].turnover));
  const fw = fx.state_forward_tripped.forward;
  assert.strictEqual(m.figures[0].value, Format.signed(fw.strategy_return, "pct").text); assert.strictEqual(m.figures[2].value, Format.signed(fw.gap, "pct").text);
  assert.strictEqual(m.figures[3].value, Format.inr(fw.charges_paid)); assert.strictEqual(m.since, "19 Oct 2026");
  const u = StrategyModel.friction(res(fx.state_forward_unreadable), NOW);
  assert.strictEqual(u.state, "ready"); assert.ok(u.gate.text.startsWith("The forward account could not be read: ")); assert.deepStrictEqual(u.checks, []);
  assert.strictEqual(StrategyModel.friction({ok: false, status: 500, message: "x"}, NOW).state, "error"); assert.strictEqual(StrategyModel.friction(undefined, NOW).state, "error");
  for (const bad of [{}, {forward: 5}, {forward: {telemetry: 5}}, {forward: {telemetry: {gate: "x", checks: "x", per_rebalance: 3}}}]) { const r = StrategyModel.friction(res(bad), NOW); assert.ok(!JSON.stringify(r).includes("NaN"), JSON.stringify(bad)); }
});
check("jobLine: running beats failed; a failure older than the result is not shown", () => {
  const base = fx.state_empty, at = "2026-12-15T04:00:00+00:00";
  const run = {id: 3, kind: "screen", label: "The factor screen", started_at: "2026-12-15T04:50:00+00:00", message: "Reading history 5 of 20 stocks"};
  const bad = (t) => ({id: 2, kind: "screen", started_at: t, finished_at: t, ok: false, message: "ValueError: <b>x</b>", result: null});
  assert.strictEqual(StrategyModel.jobLine({...base, running_jobs: [run], jobs: [bad("2026-12-15T04:40:00+00:00")]}, "screen", at, NOW).kind, "running");
  assert.match(StrategyModel.jobLine({...base, jobs: [bad("2026-12-15T04:40:00+00:00")]}, "screen", at, NOW).text, /^The last run failed at .*: ValueError: <b>x<\/b>$/);
  assert.strictEqual(StrategyModel.jobLine({...base, jobs: [bad("2026-12-15T03:00:00+00:00")]}, "screen", at, NOW), null);
  assert.strictEqual(StrategyModel.jobLine({...base, running_jobs: [run]}, "signal_lab", at, NOW), null);
});
check("jobLine: the words, an empty message, no result yet, an unzoned time, other kinds and garbage", () => {
  const base = fx.state_empty;
  const run = {id: 3, kind: "screen", started_at: "2026-12-15T04:50:00+00:00", message: "Reading history 5 of 20 stocks"};
  assert.strictEqual(StrategyModel.jobLine({...base, running_jobs: [run]}, "screen", null, NOW).text, "Running now, started 10:20 IST: Reading history 5 of 20 stocks");
  assert.strictEqual(StrategyModel.jobLine({...base, running_jobs: [{...run, message: ""}]}, "screen", null, NOW).text, "Running now, started 10:20 IST: no progress line yet");
  assert.strictEqual(StrategyModel.jobLine({...base, running_jobs: [{...run, started_at: "2026-12-15 10:20:00"}]}, "screen", null, NOW).text, "Running now, started time not known: Reading history 5 of 20 stocks");
  const bad = {id: 2, kind: "signal_lab", started_at: "x", finished_at: "2026-12-15T04:40:00+00:00", ok: false, message: "ValueError: boom"};
  assert.strictEqual(StrategyModel.jobLine({...base, jobs: [bad]}, "signal_lab", null, NOW).text, "The last run failed at 10:10 IST: ValueError: boom");   // no result yet: the failure shows
  assert.strictEqual(StrategyModel.jobLine({...base, jobs: [{...bad, finished_at: "not a time"}]}, "signal_lab", "2026-12-15T04:00:00+00:00", NOW).text, "The last run failed at time not known: ValueError: boom");
  assert.strictEqual(StrategyModel.jobLine({...base, jobs: [bad, {...bad, id: 3, ok: true, message: "done"}]}, "signal_lab", null, NOW), null, "the newest of the kind is a success");
  assert.strictEqual(StrategyModel.jobLine({...base, jobs: [{...bad, ok: "false"}]}, "signal_lab", null, NOW), null, "only a strict false is a failure");
  assert.strictEqual(StrategyModel.jobLine({...base, jobs: [{...bad, ok: undefined}]}, "signal_lab", null, NOW), null);
  assert.strictEqual(StrategyModel.jobLine({...base, jobs: [bad]}, "other", null, NOW), null);
  for (const st of [null, undefined, 5, "x", [], {running_jobs: "x", jobs: 7}, {running_jobs: [null, 3], jobs: [null]}]) assert.strictEqual(StrategyModel.jobLine(st, "screen", null, NOW), null);
});
check("params: the engine's rows, where each is set, Not available for a missing field and strict booleans", () => {
  const m = StrategyModel.params(res(fx.state_forward_clear), res(fx.paper)), by = Object.fromEntries(m.rows.map((r) => [r.label, r]));
  assert.deepStrictEqual(m.notes, {settings: "Change this in Settings on the current dashboard.", server: "Set in the server's settings file, not on the dashboard.", code: "Fixed in the engine's code.",
    account: "Taken from Practice starting cash when the account started; a later change does not alter it."});
  assert.deepStrictEqual([by["Forward test universe"].value, by["Forward test universe"].where], ["NIFTYMIDCAP150", "server"]);
  assert.deepStrictEqual([by["Stocks held"].value, by["Stocks held"].where], ["10", "code"]);
  assert.strictEqual(by["Rank buffer and tax-aware floor"].value, "35 and 50"); assert.strictEqual(by["Disaster floor"].value, "25.00%"); assert.strictEqual(by["Rules since"].value, "19 Oct 2026");
  assert.strictEqual(by["Compared with"].value, "MID150BEES"); assert.deepStrictEqual([by["Money per paper account"].value, by["Money per paper account"].where], ["₹80,000", "account"]);
  assert.strictEqual(by["Money per paper account"].value, by["Practice starting cash, and the portfolio backtest's starting money"].value, "the engine starts every account with the Practice starting cash");
  assert.deepStrictEqual([by["Practice starting cash, and the portfolio backtest's starting money"].value, by["Practice starting cash, and the portfolio backtest's starting money"].where], ["₹80,000", "settings"]);
  for (const k of ["Price-band filter", "ASM and GSM filter", "Results-blackout filter", "Pledge filter"]) assert.deepStrictEqual([by[k].value, by[k].where], ["On", "settings"]);
  const raw = fx.state_forward_clear.costs;
  assert.strictEqual(by["Trading cost for ₹10,000 a round trip"].value, Format.number(raw.examples["10000"]) + " bps"); assert.strictEqual(by["Trading cost for ₹1,00,000 a round trip"].value, Format.number(raw.examples["100000"]) + " bps");
  assert.strictEqual(by["Slippage a side"].value, "15 bps"); assert.strictEqual(by["Slippage a side"].where, "code");
  assert.deepStrictEqual([by["Price-band filter since"].value, by["Indian filters since"].value], ["19 Oct 2026", "19 Oct 2026"]);   // the screen reported both filters as applied at the first rebalance
  const none = Object.fromEntries(StrategyModel.params(res(fx.state_forward_tripped), res(fx.paper)).rows.map((r) => [r.label, r.value]));
  assert.deepStrictEqual([none["Price-band filter since"], none["Indian filters since"]], ["Not applied yet", "Not applied yet"], "the engine records the day only once a rebalance applied the filter");
  const gone = clone(fx.state_forward_clear); delete gone.forward.band_filter_since; assert.strictEqual(Object.fromEntries(StrategyModel.params(res(gone), res(fx.paper)).rows.map((r) => [r.label, r.value]))["Price-band filter since"], "Not applied yet");
  const nothing = StrategyModel.params(res(fx.state_empty), res(fx.paper_failed)), nb = Object.fromEntries(nothing.rows.map((r) => [r.label, r]));
  assert.strictEqual(nb["Rank buffer and tax-aware floor"].value, "Not available"); assert.strictEqual(nb["Disaster floor"].value, "Not available"); assert.strictEqual(nb["Forward test universe"].value, "Not available");
  const strict = clone(fx.state_empty); strict.settings.price_band_filter = "true"; strict.settings.asm_gsm_filter = 1; strict.settings.pledge_filter = false;
  const sb = Object.fromEntries(StrategyModel.params(res(strict), res(fx.paper)).rows.map((r) => [r.label, r.value]));
  assert.deepStrictEqual([sb["Price-band filter"], sb["ASM and GSM filter"], sb["Results-blackout filter"], sb["Pledge filter"]], ["Not available", "Not available", "On", "Off"]);
  const flat = clone(fx.state_empty); flat.costs = {model: "flat", round_trip_bps: 12};
  assert.strictEqual(Object.fromEntries(StrategyModel.params(res(flat), res(fx.paper)).rows.map((r) => [r.label, r.value]))["Trading cost a round trip"], "12 bps");
  assert.ok(!m.rows.some((r) => /cash rate/i.test(r.label)), "the cash rate is not a row");
  assert.ok(!JSON.stringify(StrategyModel.params(undefined, undefined)).includes("NaN"));
});
check("accounts: engine figures only, rupee chart, unknown acct falls back", () => {
  const m = StrategyModel.accounts(res(fx.paper), "<b>x</b>");
  assert.strictEqual(m.chosen, "forward"); assert.ok(m.chart.points.length > 0 && m.chart.compare.length > 0);
  assert.strictEqual(m.rows.find((r) => r.key === "resmom").status, "Unreadable");
  assert.ok(!JSON.stringify(m).includes("NaN"));
});
check("accounts: every figure is the engine's field through Format, the chart is the stored curve, the states are the engine's", () => {
  const raw = Object.fromEntries(fx.paper.accounts.map((a) => [a.key, a])), m = StrategyModel.accounts(res(fx.paper), "model"), by = Object.fromEntries(m.rows.map((r) => [r.key, r]));
  assert.strictEqual(m.chosen, "model"); assert.deepStrictEqual(m.rows.map((r) => r.status), ["Started", "Started", "Unreadable", "Not started", "Not started", "Not started"]);
  for (const k of ["forward", "model"]) {
    const a = raw[k], r = by[k];
    assert.strictEqual(r.ret, Format.signed(a.strategy_return, "pct").text); assert.strictEqual(r.gap, Format.signed(a.gap, "pct").text); assert.strictEqual(r.value, Format.inr(a.value));
    assert.strictEqual(r.charges, Format.inr(a.charges_paid)); assert.strictEqual(r.nifty, Format.signed(a.refs[0].gap, "pct").text); assert.strictEqual(r.cash, Format.signed(a.refs[1].gap, "pct").text);
    assert.strictEqual(r.retTone, Format.signed(a.strategy_return, "pct").tone);
  }
  assert.strictEqual(by.forward.worst, "None yet"); assert.strictEqual(by.forward.since, "19 Oct 2026");
  assert.deepStrictEqual(m.chart.points, raw.model.history.map((p) => ({t: p.date, v: p.equity})));   // rupees as stored, never rebased
  assert.deepStrictEqual(m.chart.compare, raw.model.history.map((p) => ({t: p.date, v: p.bench})));
  assert.deepStrictEqual(m.holdings.map((h) => h.symbol), raw.model.holdings.map((h) => h.symbol)); assert.strictEqual(m.holdings[0].weight, Format.pct(raw.model.holdings[0].weight));
  assert.strictEqual(m.note, "Practice money, run by the server after each close. Never a real order. The Nifty 50 and cash lines are context only, not a pass or fail rule.");
  assert.ok(by.resmom.error.startsWith("JSONDecodeError: ") && !("value" in by.resmom)); assert.strictEqual(by.top10.about, raw.top10.about);
  const noNifty = clone(fx.paper); noNifty.accounts[0].refs = noNifty.accounts[0].refs.filter((r) => r.key !== "nifty50");
  const nn = StrategyModel.accounts(res(noNifty), null).rows[0]; assert.strictEqual(nn.nifty, "Not available"); assert.notStrictEqual(nn.cash, "Not available");
  const worse = clone(fx.paper); worse.accounts[0].strategy_max_drawdown = -0.0432; assert.strictEqual(StrategyModel.accounts(res(worse), null).rows[0].worst, Format.pct(-0.0432));
  assert.strictEqual(StrategyModel.accounts(res(fx.paper), null).chosen, "forward"); assert.strictEqual(StrategyModel.accounts(res(fx.paper), "resmom").chosen, "forward", "an unreadable account cannot be chosen");
  assert.strictEqual(StrategyModel.accounts(res(fx.paper), "top10").chosen, "forward");
  const none = StrategyModel.accounts(res(fx.paper_none), "forward"); assert.strictEqual(none.state, "ready"); assert.strictEqual(none.chosen, null); assert.strictEqual(none.chart, null); assert.ok(/None of the six has started/.test(none.message));
  assert.strictEqual(StrategyModel.accounts(res(fx.paper_failed), null).state, "error"); assert.strictEqual(StrategyModel.accounts(res({accounts: []}), null).state, "empty");
  for (const bad of [undefined, null, {ok: true, data: null}, res({}), res({accounts: "x"}), res({accounts: [null, 5, {}]})]) { const r = StrategyModel.accounts(bad, null); assert.ok(!JSON.stringify(r).includes("NaN"), JSON.stringify(bad)); }
  const holes = clone(fx.paper); holes.accounts[0].history = [{date: "2026-12-14", equity: null, bench: "x"}, {date: 5, equity: 1}]; assert.strictEqual(StrategyModel.accounts(res(holes), null).chart, null);
});

// ---- the page ------------------------------------------------------------------------------------------------------------------
const NAMES = ["sg-friction", "sg-params", "sg-paper", "sg-factor", "sg-validation", "sg-signals", "sg-screen", "sg-deals"];
function fakeRoot() {
  const root = {listeners: {}, adds: 0, removes: 0, slots: {}, writes: {}, focused: []};
  root.addEventListener = (t, f) => { root.adds++; (root.listeners[t] = root.listeners[t] || []).push(f); };
  root.removeEventListener = (t, f) => { root.removes++; root.listeners[t] = (root.listeners[t] || []).filter((x) => x !== f); };
  root.fire = (t, target) => (root.listeners[t] || []).slice().forEach((f) => f({type: t, target}));
  let html = "";
  Object.defineProperty(root, "innerHTML", {get: () => html, set: (v) => { html = String(v); NAMES.forEach((n) => { root.slots[n] = mk(n); }); }});
  function mk(n) {
    let h = ""; const slot = {}; root.writes[n] = 0;
    Object.defineProperty(slot, "innerHTML", {get: () => h, set: (v) => { h = String(v); root.writes[n]++; }});
    slot.querySelector = (sel) => (sel === "h2" && /<h2[^>]*tabindex="-1"/.test(h) ? {focus: () => { root.focused.push(n); }} : /aria-selected="true"/.test(sel) ? (() => { const m = /data-acct="([^"]*)" aria-selected="true"/.exec(h); return m ? {focus: () => { root.focused.push("tab:" + m[1]); }} : null; })() : sel === "[data-chart-mount]" && /data-chart-mount/.test(h) ? {mount: n} : null);
    return slot;
  }
  root.querySelector = (sel) => { const m = /\[data-slot="([a-z-]+)"\]/.exec(sel); return m ? root.slots[m[1]] || null : null; };
  const attr = (o) => (a) => (a in o ? o[a] : null);
  root.html = (n) => root.slots[n].innerHTML;
  root.clickRetry = (id) => root.fire("click", {closest: (sel) => (sel.indexOf("data-retry") >= 0 ? {getAttribute: attr({"data-retry": id})} : null)});
  root.clickTab = (key) => root.fire("click", {closest: (sel) => (sel.indexOf("data-retry") >= 0 ? null : /role="tab"/.test(sel) ? {getAttribute: attr({"data-acct": key})} : null)});
  root.press = (key, acct) => { const ev = {type: "keydown", key, prevented: false, preventDefault() { this.prevented = true; }, target: {closest: (sel) => (/role="tab"/.test(sel) ? {getAttribute: attr({"data-acct": acct})} : null)}}; (root.listeners.keydown || []).slice().forEach((f) => f(ev)); return ev; };
  root.clickAction = (name, disabled) => root.fire("click", {closest: (sel) => (sel === "button[data-action]" ? {getAttribute: attr({"data-action": name}), disabled: !!disabled} : null)});
  return root;
}
function target() {
  const t = {listeners: {}, hidden: false}; t.addEventListener = (n, f) => { (t.listeners[n] = t.listeners[n] || []).push(f); };
  t.removeEventListener = (n, f) => { t.listeners[n] = (t.listeners[n] || []).filter((x) => x !== f); };
  t.fire = (n) => (t.listeners[n] || []).slice().forEach((f) => f({type: n})); t.live = () => Object.values(t.listeners).reduce((a, l) => a + l.length, 0); return t;
}
function pageRig(over) {
  over = over || {};
  const calls = {state: [], paper: 0}, gates = {}, clock = {t: NOW}, counts = {};
  const answer = (name, key) => () => {
    counts[name] = (counts[name] || 0) + 1;
    const run = () => { const list = over.answers && over.answers[name]; const v = Array.isArray(list) ? list[Math.min(counts[name] - 1, list.length - 1)] : list !== undefined ? list : fx[key]; return v && v.__error ? Promise.reject({status: v.__error.status, message: v.__error.message}) : Promise.resolve(clone(v)); };
    return gates[name] ? gates[name].p.then(run) : run();
  };
  const gate = (name) => { let go; const p = new Promise((r) => { go = r; }); gates[name] = {p, go}; return gates[name]; };
  const stateFn = answer("state", over.stateKey || "state_forward_clear"), paperFn = answer("paper", over.paperKey || "paper");
  const dwin = target(); dwin.location = {hash: over.hash || "#strategy"}; const hist = {replaced: [], replaceState(a, b, u) { this.replaced.push(u); dwin.location.hash = u; }};
  const timers = {fns: [], cleared: 0}, doc = target(), mounts = [];
  const deps = {State: (o) => { calls.state.push(o); return stateFn().then((data) => ({data, at: over.stateAt !== undefined ? over.stateAt : clock.t})); }, Strategy: {paperAccounts: () => { calls.paper++; return paperFn(); }}, Loader, Model: StrategyModel, Address, history: hist, doc, win: dwin, now: () => clock.t,
    Chart: {mount: (el, o) => { const c = {o, destroys: 0}; mounts.push(c); return c; }}, Results: over.Results,
    setInterval: (f, ms) => { timers.fns.push({f, ms, on: true}); return timers.fns.length; }, clearInterval: (id) => { if (timers.fns[id - 1] && timers.fns[id - 1].on) { timers.fns[id - 1].on = false; timers.cleared++; } }};
  return {deps, calls, counts, gate, gates, timers, doc, dwin, hist, clock, mounts, root: fakeRoot(), page: StrategyPage.create(deps), tick: () => timers.fns.filter((t) => t.on).forEach((t) => t.f())};
}
const settle = () => new Promise((r) => setTimeout(r, 15));
const strip = (h) => h.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ");

check("strategy page: the lead line once, the slots in order, the state asked through the shared read and the paper accounts once", async () => {
  const r = pageRig(), done = r.page.render(r.root);
  for (const s of NAMES) assert.ok(r.root.html(s).includes('data-section="' + s + '"') && r.root.html(s).includes('data-state="loading"'), s);
  await done;
  const order = ["sg-friction", "sg-params", "sg-paper"]; for (const s of order) assert.ok(r.root.html(s).includes('data-state="ready"'), s);
  for (const s of NAMES.slice(3)) assert.ok(r.root.html(s).includes('data-state="empty"') && strip(r.root.html(s)).includes("Not on this page yet: see the Research tab on the current dashboard."), s + " says plainly it is not on this page yet");
  assert.ok(!/Loading/.test(NAMES.map((n) => r.root.html(n)).join("")), "nothing is left on Loading…");
  assert.ok(/^<div class="sg-page"><p class="sg-lead">Research results, not recommendations and not orders\. Nothing on this page starts a run, changes a setting or places an order\.<\/p><div class="sg-top"><div data-slot="sg-friction">/.test(r.root.innerHTML));
  assert.deepStrictEqual(r.root.innerHTML.match(/data-slot="([a-z-]+)"/g).map((x) => x.slice(11, -1)), NAMES); assert.strictEqual((r.root.innerHTML.match(/not recommendations/g) || []).length, 1);
  assert.deepStrictEqual(r.calls.state, [{maxAgeMs: 60000}]); assert.strictEqual(r.calls.paper, 1);
  assert.ok(r.root.html("sg-friction").includes('data-verdict="Passed"') && r.root.html("sg-friction").includes("Friction gate clear: charges are within 20% of the return above the fund."));
  assert.ok(/Fresh · as of 10:30 IST/.test(strip(r.root.html("sg-friction"))) && /Read at 10:30 IST\./.test(strip(r.root.html("sg-paper"))));
  r.page.leave();
});
check("strategy page: the gate in each state is drawn in its own tone with a mark and a word", async () => {
  for (const [key, word, mark] of [["state_forward_tripped", "Failed", "✕"], ["state_forward_clear", "Passed", "✓"], ["state_forward_new", "Incomplete", "…"], ["state_forward_unreadable", "Not evaluated", "–"]]) {
    const r = pageRig({stateKey: key}); await r.page.render(r.root); const h = r.root.html("sg-friction");
    assert.ok(new RegExp('class="sg-gate" data-tone="' + {Failed: "loss", Passed: "profit", Incomplete: "warning", "Not evaluated": "none"}[word] + '" data-verdict="' + word + '"><span class="sg-gate-word"><span aria-hidden="true">' + mark).test(h), key);
    assert.ok(h.includes("The gate only reports. It changes no setting."));
    r.page.leave();
  }
  const r = pageRig({stateKey: "state_empty"}); await r.page.render(r.root); assert.ok(r.root.html("sg-friction").includes('data-state="empty"') && /has not started/.test(r.root.html("sg-friction")));
  assert.ok(r.root.html("sg-params").includes('data-state="ready"')); r.page.leave();
});
check("strategy page: the settings in force are read-only, grouped by where each is set, with the engine's sentences", async () => {
  const r = pageRig(); await r.page.render(r.root); const h = r.root.html("sg-params"), t = strip(h);
  for (const w of ["Change this in Settings on the current dashboard.", "Set in the server's settings file, not on the dashboard.", "Fixed in the engine's code.", "Forward test universe", "NIFTYMIDCAP150", "Read-only. Nothing here can be changed from this page."]) assert.ok(t.includes(w), w);
  assert.ok(!/<button|<input|<select|<a /.test(h), "no control and no link"); assert.ok(h.indexOf('data-where="settings"') < h.indexOf('data-where="server"') && h.indexOf('data-where="server"') < h.indexOf('data-where="code"'));
  r.page.leave();
});
check("strategy page: the paper accounts draw their own figures, six rows, the chosen chart and its holdings", async () => {
  const r = pageRig(); await r.page.render(r.root); const h = r.root.html("sg-paper"), t = strip(h);
  assert.strictEqual((h.match(/<tr data-key=/g) || []).length, 6); for (const k of ["forward", "model", "resmom", "top10", "brake", "cluster"]) assert.ok(h.includes('data-key="' + k + '"'), k);
  assert.ok(h.includes('data-status="Started"') && h.includes('data-status="Unreadable"') && h.includes('data-status="Not started"'));
  assert.ok(/Could not be read: JSONDecodeError/.test(t) && t.includes(fx.paper.accounts[3].about)); assert.ok(h.includes("Practice money, run by the server after each close. Never a real order."));
  assert.strictEqual(r.mounts.length, 1); assert.strictEqual(r.mounts[0].o.title, "Forward test: value in rupees"); assert.deepStrictEqual(r.mounts[0].o.points[0], {t: fx.paper.accounts[0].history[0].date, v: fx.paper.accounts[0].history[0].equity});
  assert.ok(h.includes('role="tablist"') && (h.match(/role="tab"/g) || []).length === 2 && /data-acct="forward" aria-selected="true"/.test(h) && /data-acct="model" aria-selected="false"/.test(h));
  assert.ok(h.indexOf('class="sg-status"') < h.indexOf('<td data-align="right" data-tone'), "the status sits before the figures"); r.page.leave();
});
check("strategy page: the account in the address opens its chart; an address the page did not write falls back to the first started one", async () => {
  const a = pageRig({hash: "#strategy?acct=model&h=20"}); await a.page.render(a.root);
  assert.strictEqual(a.mounts[0].o.title, "Prediction model: value in rupees"); assert.ok(/data-acct="model" aria-selected="true"/.test(a.root.html("sg-paper"))); a.page.leave();
  for (const bad of ["%3Cscript%3Ealert(1)%3C%2Fscript%3E", "resmom", "top10", "nope", "forward%00"]) {
    const b = pageRig({hash: "#strategy?acct=" + bad}); await b.page.render(b.root);
    assert.strictEqual(b.mounts[0].o.title, "Forward test: value in rupees", bad); for (const n of NAMES) assert.ok(!/<script/i.test(b.root.html(n)), bad); assert.ok(!b.root.html("sg-paper").includes("alert(1)"), bad); b.page.leave();
  }
});
check("strategy page: an account tab changes the chart and the address once, with no request", async () => {
  const r = pageRig({hash: "#strategy?h=60"}); await r.page.render(r.root); const state = r.calls.state.length, paper = r.calls.paper;
  r.root.clickTab("model");
  assert.deepStrictEqual(r.hist.replaced, [Address.build("strategy", {acct: "model", h: "60"})]); assert.strictEqual(r.hist.replaced.length, 1);
  assert.strictEqual(r.mounts.length, 2); assert.strictEqual(r.mounts[1].o.title, "Prediction model: value in rupees"); assert.ok(/data-acct="model" aria-selected="true"/.test(r.root.html("sg-paper")));
  assert.strictEqual(r.calls.state.length, state); assert.strictEqual(r.calls.paper, paper);
  r.root.clickTab("resmom"); r.root.clickTab("<b>x</b>"); r.root.clickTab(null); assert.strictEqual(r.hist.replaced.length, 1, "an account that is not started cannot be chosen");
  const plain = pageRig(); await plain.page.render(plain.root); plain.root.clickTab("model"); assert.deepStrictEqual(plain.hist.replaced, [Address.build("strategy", {acct: "model"})]);
  r.page.leave(); plain.page.leave();
});
check("strategy page: a document that may not rewrite its address (a sandboxed frame) still switches the account", async () => {
  const r = pageRig(); r.hist.replaceState = () => { throw new Error("SecurityError"); }; await r.page.render(r.root);
  r.root.clickTab("model"); assert.ok(/data-acct="model" aria-selected="true"/.test(r.root.html("sg-paper"))); assert.strictEqual(r.mounts[r.mounts.length - 1].o.title, "Prediction model: value in rupees"); r.page.leave();
});
check("strategy page: the paper accounts failing marks only their own section, and its retry reads only them", async () => {
  const r = pageRig({paperKey: "paper_failed"}); await r.page.render(r.root);
  assert.ok(r.root.html("sg-paper").includes('data-state="error"') && r.root.html("sg-paper").includes("Could not load this. Try again.") && r.root.html("sg-paper").includes('data-retry="sg-paper"'));
  assert.ok(!r.root.html("sg-paper").includes("the forward folder could not be read"), "the engine's error text does not reach the page");
  for (const s of ["sg-friction", "sg-params"]) assert.ok(r.root.html(s).includes('data-state="ready"'), s);
  assert.ok(/Not available/.test(r.root.html("sg-params")), "the universe is the paper read's: Not available while it failed");
  const state = r.calls.state.length; r.root.clickRetry("sg-paper"); await settle();
  assert.strictEqual(r.calls.paper, 2); assert.strictEqual(r.calls.state.length, state); r.page.leave();
});
check("strategy page: a good paper read, then a failed Refresh, keeps the figures marked with the earlier time and one retry", async () => {
  const r = pageRig({answers: {paper: [fx.paper, fx.paper_failed]}}); await r.page.render(r.root); r.clock.t = NOW + 600000;
  r.root.clickAction("refresh-paper"); await settle();
  const h = r.root.html("sg-paper"), t = strip(h); assert.ok(h.includes('data-state="ready"') && h.includes('data-stale="true"'));
  assert.ok(t.includes("From the read at 10:30 IST; the refresh failed.") && /Stale · from 10:30 IST/.test(t)); assert.ok(t.includes("Forward test") && t.includes(Format.inr(fx.paper.accounts[0].value)));
  assert.strictEqual((h.match(/<button/g) || []).filter((_, i, a) => true).length, (h.match(/class="section-retry"|class="sg-tab"/g) || []).length, "no second retry-like button beside Try again");
  assert.strictEqual((h.match(/data-retry="sg-paper"/g) || []).length, 1); r.page.leave();
});
check("strategy page: Refresh reads the paper accounts only, one at a time", async () => {
  const r = pageRig(); await r.page.render(r.root); const state = r.calls.state.length; const g = r.gate("paper");
  r.root.clickAction("refresh-paper"); r.root.clickAction("refresh-paper"); r.root.clickAction("refresh-paper", true);
  assert.strictEqual(r.calls.paper, 2, "one more read, not three"); assert.ok(/disabled/.test(r.root.html("sg-paper")) && /Refreshing…/.test(r.root.html("sg-paper")));
  g.go(); await settle(); assert.ok(!/Refreshing…/.test(r.root.html("sg-paper"))); assert.strictEqual(r.calls.state.length, state); r.root.clickAction("refresh-paper"); assert.strictEqual(r.calls.paper, 3); r.page.leave();
});
check("strategy page: a state read that fails after a good one keeps the friction figures with the earlier time and one retry", async () => {
  const r = pageRig({answers: {state: [fx.state_forward_tripped, {__error: {status: 500, message: "boom"}}, fx.state_forward_tripped]}}); await r.page.render(r.root);
  r.clock.t = NOW + 3600000; r.tick(); await settle();
  for (const s of ["sg-friction", "sg-params"]) { const h = r.root.html(s), t = strip(h); assert.ok(h.includes('data-state="ready"') && h.includes('data-stale="true"'), s); assert.ok(t.includes("From the read at 10:30 IST; the refresh failed."), s); assert.strictEqual((h.match(/data-retry="/g) || []).length, 1, s); }
  assert.ok(r.root.html("sg-friction").includes('data-verdict="Failed"') && !/boom/.test(r.root.innerHTML));
  r.root.clickRetry("sg-friction"); await settle(); assert.ok(!r.root.html("sg-friction").includes("data-stale"), "the retry read worked: the mark is gone"); assert.strictEqual(r.calls.paper, 1); r.page.leave();
});
check("strategy page: a state read that fails with nothing ever read is the plain error section with its retry", async () => {
  const r = pageRig({answers: {state: {__error: {status: 500, message: "engine said <b>no</b>"}}}}); await r.page.render(r.root);
  for (const s of ["sg-friction", "sg-params"]) { const h = r.root.html(s); assert.ok(h.includes('data-state="error"') && h.includes("Could not load this. Try again.") && h.includes('data-retry="' + s + '"'), s); assert.ok(!/engine said/.test(h), s); }
  assert.ok(r.root.html("sg-paper").includes('data-state="ready"')); r.page.leave();
});
check("strategy page: an answer that lands after leave() draws nothing; leave() clears the timer, the listeners and the loaders", async () => {
  const r = pageRig(); const gs = r.gate("state"), gp = r.gate("paper"); const done = r.page.render(r.root);
  assert.strictEqual(r.timers.fns.filter((t) => t.on).length, 1); assert.strictEqual(r.timers.fns[0].ms, 60000);
  const before = r.root.writes["sg-friction"]; r.page.leave(); assert.strictEqual(r.timers.cleared, 1); assert.strictEqual(r.root.adds, r.root.removes); assert.strictEqual(r.doc.live(), 0); assert.strictEqual(r.dwin.live(), 0);
  gs.go(); gp.go(); await done; await settle();
  assert.strictEqual(r.root.writes["sg-friction"], before); assert.ok(r.root.html("sg-friction").includes('data-state="loading"') && r.root.html("sg-paper").includes('data-state="loading"'));
  r.root.clickRetry("sg-paper"); r.root.clickAction("refresh-paper"); assert.strictEqual(r.calls.paper, 1, "a click after leave() sends nothing");
});
check("strategy page: the timer rereads the state only while the tab is visible, and never the paper accounts", async () => {
  const r = pageRig(); await r.page.render(r.root); assert.strictEqual(r.calls.state.length, 1);
  r.doc.hidden = true; r.tick(); await settle(); assert.strictEqual(r.calls.state.length, 1, "hidden: no read");
  r.doc.hidden = true; r.doc.fire("visibilitychange"); assert.strictEqual(r.timers.cleared, 1);
  r.doc.hidden = false; r.doc.fire("visibilitychange"); await settle(); assert.strictEqual(r.calls.state.length, 2); assert.strictEqual(r.timers.fns.filter((t) => t.on).length, 1);
  r.tick(); await settle(); assert.strictEqual(r.calls.state.length, 3); assert.strictEqual(r.calls.paper, 1);
  assert.ok(r.calls.state.every((o) => o.maxAgeMs === 60000)); r.page.leave();
});
check("strategy page: hostile engine text is escaped everywhere, title attributes included", async () => {
  const r = pageRig({stateKey: "state_forward_hostile", paperKey: "paper_hostile"}); await r.page.render(r.root);
  const all = NAMES.map((n) => r.root.html(n)).join("");
  assert.ok(!/<img/i.test(all) && all.includes("&lt;img src=x onerror=alert(1)&gt;"), "shown as text");
  assert.ok(!/<[^>]*\sonerror\s*=/i.test(all.replace(/="[^"]*"/g, '=""')), "no event attribute is made from the text"); assert.ok(!/="[^"]*[<>][^"]*"/.test(all), "no raw angle bracket inside an attribute"); assert.ok(/title="[^"]*&lt;img src=x onerror=alert\(1\)&gt;/.test(r.root.html("sg-paper")), "the title attribute holds the escaped text");
  assert.ok(strip(r.root.html("sg-friction")).includes("The forward account could not be read: could not convert string to float: '<img src=x onerror=alert(1)>'")); r.page.leave();
  const h = pageRig({stateKey: "state_forward_unreadable"}); await h.page.render(h.root); assert.ok(h.root.html("sg-friction").includes("The forward account could not be read: "));
  h.page.leave();
});
check("strategy page: no control starts, applies or enables anything, no link, no storage, and the page sends no request of its own", async () => {
  for (const key of ["state_forward_clear", "state_forward_tripped", "state_empty"]) {
    const r = pageRig({stateKey: key}); await r.page.render(r.root); const all = NAMES.map((n) => r.root.html(n)).join("");
    for (const m of all.matchAll(/<button[^>]*>([^<]*)<\/button>/g)) assert.ok(!/^\s*(run|start|execute|enable|apply)\b/i.test(m[1]), "button: " + m[1]);
    assert.ok(!/<a |<form|<input|<select|<textarea|href=|<script|Paper trading only/i.test(all)); assert.ok(!/\b(NaN|undefined|null)\b/.test(strip(all)), key); r.page.leave();
  }
  const src = fs.readFileSync(path.join(dir, "pages", "strategy.js"), "utf8") + fs.readFileSync(path.join(dir, "pages", "strategy-model.js"), "utf8");
  const code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.ok(!/localStorage|sessionStorage|document\.cookie|indexedDB|\bfetch\b|XMLHttpRequest|\.post\b|\/api\/|Paper trading only|\beval\(|new Function/.test(code));
});
check("strategy page: garbage answers never reach the page as NaN, undefined or null", async () => {
  const junk = [null, 5, "x", [], {}, {forward: {telemetry: {checks: [{}], per_rebalance: [{}], gate: {}}}, settings: 5, costs: 7}];
  for (const v of junk) {
    const r = pageRig({answers: {state: v, paper: v}}); await r.page.render(r.root);
    for (const s of NAMES) assert.ok(!/\b(NaN|undefined|null)\b/.test(strip(r.root.html(s))), s + " " + JSON.stringify(v) + strip(r.root.html(s)).slice(0, 200));
    r.page.leave();
  }
});
check("strategy page: result sections are drawn from StrategyResults.sections with the state, the address and the page's clock; one that throws marks only itself; a click is offered to them", async () => {
  const seen = [], clicks = [];
  const Results = {sections: [{id: "sg-factor", title: "Portfolio backtest", draw: (st, params, now) => { seen.push([st.ok, params, now]); return {state: "ready", body: "<p>a result</p>"}; }, onClick: (t, ctx) => { clicks.push(typeof ctx.setParams); return false; }},
    {id: "sg-signals", title: "Signal lab", draw: () => { throw new Error("boom <b>"); }}, {id: "sg-deals", title: "Investor deals backtest", draw: () => ({state: "empty", message: "Nothing <b>yet</b>"})}, {id: "other", title: "x", draw: () => ({state: "ready", body: "no"})}]};
  const r = pageRig({Results, hash: "#strategy?h=60"}); await r.page.render(r.root);
  assert.deepStrictEqual(seen[0], [true, {h: "60"}, NOW]); assert.ok(r.root.html("sg-factor").includes("<p>a result</p>") && r.root.html("sg-factor").includes('data-state="ready"'));
  assert.ok(r.root.html("sg-signals").includes('data-state="error"') && !/boom/.test(r.root.html("sg-signals"))); assert.ok(r.root.html("sg-deals").includes('data-state="empty"') && r.root.html("sg-deals").includes("Nothing &lt;b&gt;yet&lt;/b&gt;"));
  assert.ok(r.root.html("sg-screen").includes('data-state="empty"') && !/no<\/p>/.test(NAMES.map((n) => r.root.html(n)).join("")));
  r.root.clickAction("something"); assert.deepStrictEqual(clicks, ["function"]); r.page.leave();
});
check("strategy page: every time is the page's own clock", async () => {
  const r = pageRig(); r.clock.t = Date.parse("2031-03-03T05:00:30Z"); await r.page.render(r.root);
  assert.ok(/Fresh · as of 10:30 IST/.test(strip(r.root.html("sg-friction"))) && /Read at 10:30 IST\./.test(strip(r.root.html("sg-paper"))));
  r.clock.t += 86400000; r.root.clickAction("refresh-paper"); await settle(); assert.ok(/Read at 10:30 IST\./.test(strip(r.root.html("sg-paper"))));   // the same day's clock as the render: the page took it from deps.now()
  assert.ok(!/2026/.test(strip(r.root.html("sg-friction")).replace(/(\d{1,2} )?(Oct|Nov|Dec) 2026/g, "")), "no year other than the engine's own days");
  r.page.leave();
});


// ---- fix round 1: levels, the engine's own rebalance count, falling accounts, the tabs, the time of the read -----------------------------------------
check("friction: the Monthly rebalances tile is the engine's own count after the build, the one the gate sentence names (all three forward states)", () => {
  for (const [k, want] of [["state_forward_new", "0"], ["state_forward_clear", "2"], ["state_forward_tripped", "2"]]) {
    const raw = fx[k].forward, m = StrategyModel.friction(res(fx[k]), NOW), tile = m.figures.find((f) => f.label === "Monthly rebalances");
    assert.strictEqual(raw.telemetry.rebalances_after_start, +want); assert.strictEqual(tile.value, want, k);
    assert.ok(raw.rebalances === raw.telemetry.rebalances_after_start + 1, "the account's own count includes the build: " + k);
    const n = /\((\d+) so far\)/.exec(raw.telemetry.gate.text) || /after (\d+) monthly rebalances/.exec(raw.telemetry.gate.text); if (k !== "state_forward_clear") assert.strictEqual(n && n[1], want, "the tile agrees with the gate sentence: " + k);   // the clear sentence names no count
  }
  const noTel = clone(fx.state_forward_clear); delete noTel.forward.telemetry; assert.strictEqual(StrategyModel.friction(res(noTel), NOW).figures.find((f) => f.label === "Monthly rebalances").value, "Not available");
  const acct = StrategyModel.accounts(res(fx.paper), null).rows[0]; assert.strictEqual(acct.rebalances, Format.number(fx.paper.accounts[0].rebalances));   // the accounts table counts the build too and says so in its heading
});
check("accounts: a falling account has a negative return, gap and worst fall, shown with an arrow and a minus in the loss tone", () => {
  const raw = Object.fromEntries(fx.paper_falling.accounts.map((a) => [a.key, a])), m = StrategyModel.accounts(res(fx.paper_falling), null), by = Object.fromEntries(m.rows.map((r) => [r.key, r]));
  for (const k of ["forward", "model"]) {
    assert.ok(raw[k].strategy_return < 0 && raw[k].strategy_max_drawdown < 0 && raw[k].gap < 0, k);
    assert.strictEqual(by[k].ret, Format.signed(raw[k].strategy_return, "pct").text); assert.ok(/^▼ −/.test(by[k].ret), by[k].ret); assert.strictEqual(by[k].retTone, "loss");
    assert.ok(/^▼ −/.test(by[k].gap) && by[k].gapTone === "loss"); assert.strictEqual(by[k].worst, Format.pct(raw[k].strategy_max_drawdown)); assert.ok(/^−\d/.test(by[k].worst), by[k].worst);
    assert.ok(/^▼ −/.test(by[k].nifty) && /^▼ −/.test(by[k].cash));   // the engine's gaps to Nifty 50 and cash are negative too
  }
  assert.strictEqual(StrategyModel.friction(res(fx.state_forward_falling), NOW).figures[0].tone, "loss");
  assert.strictEqual(StrategyModel.friction(res(fx.state_forward_falling), NOW).gate.verdict.tone, "loss");
});
check("accounts: the worst-fall wording boundary is exactly zero", () => {
  const w = (v) => { const p = clone(fx.paper); p.accounts[0].strategy_max_drawdown = v; return StrategyModel.accounts(res(p), null).rows[0].worst; };
  assert.strictEqual(w(0), "None yet"); assert.strictEqual(w(-0), "None yet"); assert.strictEqual(w(-0.0001), "−0.01%"); assert.strictEqual(w(-0.0432), "−4.32%");
  assert.strictEqual(w(-1e-9), Format.pct(-1e-9)); assert.notStrictEqual(w(-1e-9), "None yet", "a tiny fall is a fall"); assert.strictEqual(w(null), "Not available"); assert.strictEqual(w("0"), "Not available"); assert.strictEqual(w(NaN), "Not available");
});
check("jobLine: the boundary is the result's own time; a failure at the same second is not newer", () => {
  const base = fx.state_empty, at = "2026-12-15T04:00:00+00:00", bad = (t) => ({id: 2, kind: "screen", started_at: t, finished_at: t, ok: false, message: "ValueError: x", result: null});
  assert.strictEqual(StrategyModel.jobLine({...base, jobs: [bad(at)]}, "screen", at, NOW), null, "the same second");
  assert.strictEqual(StrategyModel.jobLine({...base, jobs: [bad("2026-12-15T03:59:59+00:00")]}, "screen", at, NOW), null, "a second older");
  assert.strictEqual(StrategyModel.jobLine({...base, jobs: [bad("2026-12-15T04:00:01+00:00")]}, "screen", at, NOW).kind, "failed", "a second newer");
  assert.strictEqual(StrategyModel.jobLine({...base, jobs: [bad("2026-12-15T09:30:00+05:30")]}, "screen", "2026-12-15T04:00:00+00:00", NOW), null, "the same moment written in another zone");
  assert.strictEqual(StrategyModel.jobLine({...base, jobs: [bad("2026-12-15T04:00:01+00:00")]}, "screen", "not a time", NOW).kind, "failed", "a result time nobody can read does not hide a failure");
});
check("strategy page: friction checks show the engine's level, never Passed or Failed; the gate keeps its research word", async () => {
  const r = pageRig({stateKey: "state_forward_tripped"}); await r.page.render(r.root); const h = r.root.html("sg-friction");
  assert.ok(/data-level="Warning"/.test(h) && /data-level="OK"/.test(h) && /data-level="Not applicable yet"/.test(h)); assert.ok(!/class="sg-verdict"/.test(h) && !/data-verdict="(Passed|Incomplete)"/.test(h));
  assert.strictEqual((strip(h).match(/Failed/g) || []).length, 1, "Failed is read once: the gate itself"); assert.ok(/data-tone="warning" data-level="Warning"/.test(h));
  assert.ok(strip(h).includes("Monthly rebalances 2") && /after 2 monthly rebalances/.test(strip(h)), "the tile and the gate sentence agree"); assert.ok(/Rebalances \(incl\. the build\)/.test(r.root.html("sg-paper")));
  r.page.leave();
});
check("strategy page: a falling account draws a minus and an arrow in the loss tone; a holding's symbol is escaped", async () => {
  const hostile = clone(fx.paper_falling); hostile.accounts[0].holdings[0].symbol = "<img src=x onerror=alert(1)>";
  const r = pageRig({paperKey: "paper_falling", answers: {paper: hostile}, stateKey: "state_forward_falling"}); await r.page.render(r.root); const h = r.root.html("sg-paper"), f = r.root.html("sg-friction");
  assert.ok(/data-tone="loss">▼ −\d/.test(h) && !/data-tone="profit">▼/.test(h) && /data-tone="loss">▼ −\d/.test(f.replace(/<\/?span[^>]*>/g, "")) || /data-tone="loss"/.test(f));
  assert.ok(/<td data-align="right" data-tone="loss">▼ −\d+\.\d\d%<\/td>/.test(h));
  assert.ok(!/<img/i.test(h) && h.includes("&lt;img src=x onerror=alert(1)&gt;")); assert.ok(!/<[^>]*\sonerror\s*=/i.test(h.replace(/="[^"]*"/g, '=""')));
  r.page.leave();
});
check("strategy page: the account tabs are ARIA tabs: one tablist, aria-controls to one tabpanel, a roving tabindex", async () => {
  const r = pageRig(); await r.page.render(r.root); const h = r.root.html("sg-paper");
  assert.strictEqual((h.match(/role="tablist"/g) || []).length, 1); assert.strictEqual((h.match(/role="tabpanel"/g) || []).length, 1);
  assert.ok(/id="sg-tab-forward"[^>]*aria-selected="true"[^>]*aria-controls="sg-acct-panel"[^>]*tabindex="0"/.test(h) && /id="sg-tab-model"[^>]*aria-selected="false"[^>]*aria-controls="sg-acct-panel"[^>]*tabindex="-1"/.test(h));
  assert.ok(/id="sg-acct-panel" aria-labelledby="sg-tab-forward"/.test(h) && h.indexOf('id="sg-acct-panel"') > h.indexOf("</tr></tbody></table></div>"), "the panel holds the chosen account's chart and holdings");
  assert.strictEqual((h.match(/tabindex="0"/g) || []).filter(() => true).length >= 1, true); r.page.leave();
  const none = pageRig({paperKey: "paper_none"}); await none.page.render(none.root); assert.ok(!/role="tab/.test(none.root.html("sg-paper")), "no tab and no panel with no started account"); none.page.leave();
});
check("strategy page: Left, Right, Home and End move between the started accounts, wrap, select what they focus and write the address", async () => {
  const r = pageRig(); await r.page.render(r.root);
  const press = (k, from) => { const ev = r.root.press(k, from); return ev; };
  assert.strictEqual(press("ArrowRight", "forward").prevented, true); assert.ok(/data-acct="model" aria-selected="true"/.test(r.root.html("sg-paper"))); assert.strictEqual(r.root.focused[r.root.focused.length - 1], "tab:model");
  assert.strictEqual(r.hist.replaced[r.hist.replaced.length - 1], "#strategy?acct=model");
  press("ArrowRight", "model"); assert.ok(/data-acct="forward" aria-selected="true"/.test(r.root.html("sg-paper")), "wraps to the first");
  press("ArrowLeft", "forward"); assert.ok(/data-acct="model" aria-selected="true"/.test(r.root.html("sg-paper")), "wraps to the last");
  press("Home", "model"); assert.ok(/data-acct="forward" aria-selected="true"/.test(r.root.html("sg-paper"))); press("End", "forward"); assert.ok(/data-acct="model" aria-selected="true"/.test(r.root.html("sg-paper")));
  const n = r.hist.replaced.length, other = press("a", "model"); assert.strictEqual(other.prevented, false); assert.strictEqual(r.hist.replaced.length, n, "another key does nothing");
  press("ArrowRight", "resmom"); press("ArrowRight", "<b>x</b>"); assert.strictEqual(r.hist.replaced.length, n, "an account that is not started is not a tab");
  r.root.clickTab("forward"); assert.strictEqual(r.root.focused[r.root.focused.length - 1], "tab:forward", "a click also keeps the focus on the chosen tab");
  r.page.leave(); const after = r.root.removes; assert.strictEqual(r.root.adds, after);
});
check("strategy page: the time shown for a read is the shared read's own time, not the page's", async () => {
  const early = Date.parse("2026-12-15T04:40:00Z");   // 10:10 IST, read before the page's clock (10:30)
  const r = pageRig({stateAt: early}); await r.page.render(r.root);
  assert.ok(/Fresh · as of 10:10 IST/.test(strip(r.root.html("sg-friction"))) && /Fresh · as of 10:10 IST/.test(strip(r.root.html("sg-params"))), strip(r.root.html("sg-friction")).slice(0, 120));
  assert.ok(/Read at 10:30 IST\./.test(strip(r.root.html("sg-paper"))), "the paper accounts are dated by their own read");
  r.page.leave();
  const s = pageRig({stateAt: early, answers: {state: [fx.state_forward_clear, {__error: {status: 500, message: "boom"}}]}}); await s.page.render(s.root); s.clock.t = NOW + 3600000; s.tick(); await settle();
  assert.ok(strip(s.root.html("sg-friction")).includes("From the read at 10:10 IST; the refresh failed."), strip(s.root.html("sg-friction")).slice(0, 200)); s.page.leave();
});
check("strategy page: the page asks the shared read for {data, at} (App.state), not the data-only one", () => {
  const src = fs.readFileSync(path.join(dir, "pages", "strategy.js"), "utf8");
  assert.ok(/I\.App\.state\(o\)/.test(src) && !/stateData/.test(src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n")));
});

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
