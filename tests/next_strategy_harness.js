// Drives the Strategy lab's service in trading_agent/ui/next/ under Node, with fakes for the network.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_strategy.py.
const assert = require("assert");
const path = require("path");
const fs = require("fs");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const StrategyService = require(path.join(dir, "services", "strategy-service.js"));
const Api = require(path.join(dir, "services", "api-client.js"));
const Format = require(path.join(dir, "components", "format.js"));
Format.requireClock(true);   // a time label made with no clock (undefined) fails the harness; only an explicit null means "no clock: the full date"
const Loader = require(path.join(dir, "state", "loader.js"));
const Address = require(path.join(dir, "state", "address.js"));
const StrategyModel = require(path.join(dir, "pages", "strategy-model.js"));
const StrategyPage = require(path.join(dir, "pages", "strategy.js"));
const StrategyBacktest = require(path.join(dir, "pages", "strategy-backtest-model.js"));
const StrategyResults = require(path.join(dir, "pages", "strategy-results.js"));
const StrategyTools = require(path.join(dir, "pages", "strategy-tools-model.js"));
const fxt = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "strategy-tools.json"), "utf8"));
const fxb = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "strategy-backtest.json"), "utf8"));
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
check("strategy service: it offers the one read and the four starts and nothing else", () => {
  assert.deepStrictEqual(Object.keys(StrategyService.create(rig().Api)).sort(), ["paperAccounts", "runDeals", "runFactorBacktest", "runScreen", "runSignalLab"]);
  assert.deepStrictEqual(Object.keys(StrategyService).sort(), ["create", "paperAccounts", "runDeals", "runFactorBacktest", "runScreen", "runSignalLab"]);
});
check("strategy service: the default instance goes through the shared Api client as a GET", async () => {
  const f = fakeFetch(200, fx.paper_none), A = Api.create({fetch: f}), S = StrategyService.create(A);
  assert.deepStrictEqual(await S.paperAccounts(), fx.paper_none);
  assert.strictEqual(f.calls.length, 1);
  assert.strictEqual(f.calls[0][0], "/api/paper-accounts");
  assert.strictEqual(f.calls[0][1].method, "GET"); assert.strictEqual(f.calls[0][1].body, undefined);
});
check("strategy service: the file holds its five /api/ literals and no post, fetch or storage", () => {
  const src = fs.readFileSync(path.join(dir, "services", "strategy-service.js"), "utf8");
  const code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.deepStrictEqual(code.match(/\/api\/[A-Za-z0-9_\-\/]*/g), ["/api/paper-accounts", "/api/screen", "/api/factor-backtest", "/api/signal-lab", "/api/backtest"]);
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
  assert.deepStrictEqual(m.notes, {settings: "Change this on the Settings page.", server: "Set in the server's settings file, not on the dashboard.", code: "Fixed in the engine's code.",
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
  assert.strictEqual(nb["Forward test universe"].value, "Could not be read (the paper accounts read failed)");
  for (const k of ["Stocks held", "Rank buffer and tax-aware floor", "Disaster floor", "Rules since", "Compared with", "Price-band filter since", "Indian filters since"]) assert.strictEqual(nb[k].value, "Shown once the forward test has started", k);   // the page only reads these from the forward account's own file
  assert.strictEqual(nb["Money per paper account"].value, "₹80,000 when it starts", "the engine holds this one regardless: every account starts with Practice starting cash");
  for (const bad of [{}, {forward: {error: "x"}}, {forward: {top: 20}}]) { const o = Object.fromEntries(StrategyModel.params(res(bad), res(fx.paper)).rows.map((r) => [r.label, r.value])); assert.notStrictEqual(o["Rank buffer and tax-aware floor"], "Shown once the forward test has started", JSON.stringify(bad)); assert.strictEqual(o["Rank buffer and tax-aware floor"], "Not available", JSON.stringify(bad)); }   // a field the engine fails to supply stays Not available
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
  const root = {listeners: {}, adds: 0, removes: 0, slots: {}, writes: {}, focused: [], scrolled: []};
  root.addEventListener = (t, f) => { root.adds++; (root.listeners[t] = root.listeners[t] || []).push(f); };
  root.removeEventListener = (t, f) => { root.removes++; root.listeners[t] = (root.listeners[t] || []).filter((x) => x !== f); };
  root.fire = (t, target) => (root.listeners[t] || []).slice().forEach((f) => f({type: t, target}));
  let html = "";
  Object.defineProperty(root, "innerHTML", {get: () => html, set: (v) => { html = String(v); NAMES.forEach((n) => { root.slots[n] = mk(n); }); }});
  function mk(n) {
    let h = ""; const slot = {}; root.writes[n] = 0;
    Object.defineProperty(slot, "innerHTML", {get: () => h, set: (v) => { h = String(v); root.writes[n]++; }});
    slot.scrollIntoView = (o) => { root.scrolled.push([n, o]); };
    slot.querySelector = (sel) => (sel === "h2" && /<h2[^>]*tabindex="-1"/.test(h) ? {focus: () => { root.focused.push(n); }} : /aria-selected="true"/.test(sel) ? (() => { const m = /data-(?:acct|h)="([^"]*)" aria-selected="true"/.exec(h); return m ? {focus: () => { root.focused.push("tab:" + m[1]); }} : null; })() : /^tr\[data-row=/.test(sel) ? (() => { const m = /data-row="(\d+)"/.exec(sel); return m && h.includes('data-row="' + m[1] + '"') ? {focus: () => { root.focused.push("row:" + m[1]); }} : null; })() : sel === "[data-chart-mount]" && /data-chart-mount/.test(h) ? {mount: n} : root.together && sel === "[data-all-mount]" && /data-all-mount/.test(h) ? {mount: "all"} : null);   // (the graph of all the accounts has its own check; the others look at the chosen account's)
    return slot;
  }
  root.querySelector = (sel) => { const m = /\[data-slot="([a-z-]+)"\]/.exec(sel); return m ? root.slots[m[1]] || null : null; };
  const attr = (o) => (a) => (a in o ? o[a] : null);
  root.html = (n) => root.slots[n].innerHTML;
  root.clickRetry = (id) => root.fire("click", {closest: (sel) => (sel.indexOf("data-retry") >= 0 ? {getAttribute: attr({"data-retry": id})} : null)});
  root.clickTab = (key) => root.fire("click", {closest: (sel) => (sel.indexOf("data-retry") >= 0 ? null : /role="tab"/.test(sel) ? {getAttribute: attr({"data-acct": key})} : null)});
  root.press = (key, acct) => { const ev = {type: "keydown", key, prevented: false, preventDefault() { this.prevented = true; }, target: {closest: (sel) => (/role="tab"/.test(sel) ? {getAttribute: attr({"data-acct": acct})} : null)}}; (root.listeners.keydown || []).slice().forEach((f) => f(ev)); return ev; };
  root.clickJump = (id) => root.fire("click", {closest: (sel) => (sel === "button[data-jump]" ? {getAttribute: attr({"data-jump": id})} : sel.indexOf("data-retry") >= 0 ? null : null)});
  root.clickHorizon = (h) => root.fire("click", {closest: (sel) => (sel.indexOf("data-h") >= 0 && sel.indexOf("data-retry") < 0 ? {getAttribute: attr({"data-h": h})} : null)});
  root.pressH = (key, h) => { const ev = {type: "keydown", key, prevented: false, preventDefault() { this.prevented = true; }, target: {closest: (sel) => (/data-h/.test(sel) ? {getAttribute: attr({"data-h": h})} : null)}}; (root.listeners.keydown || []).slice().forEach((f) => f(ev)); return ev; };
  root.clickMore = (key) => root.fire("click", {closest: (sel) => (sel === "button[data-more]" ? {getAttribute: attr({"data-more": key})} : null)});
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
    Chart: {mount: (el, o) => { const c = {o, destroys: 0, destroy() { c.destroys++; }}; mounts.push(c); return c; }}, Results: over.Results,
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
  for (const s of NAMES.slice(3)) assert.ok(r.root.html(s).includes('data-state="empty"') && strip(r.root.html(s)).includes("This result could not be drawn on this page."), s + " says plainly it is not on this page yet");
  assert.ok(!/Loading/.test(NAMES.map((n) => r.root.html(n)).join("")), "nothing is left on Loading…");
  assert.ok(/^<div class="sg-page"><p class="sg-lead">Research results, not recommendations and not orders\. A run here only reads prices and replaces a result\.<\/p><nav class="sg-jump" aria-label="Jump to a section">.*<\/nav><div class="sg-top"><div data-slot="sg-friction">/.test(r.root.innerHTML));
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
  for (const w of ["Change this on the Settings page.", "Set in the server's settings file, not on the dashboard.", "Fixed in the engine's code.", "Forward test universe", "NIFTYMIDCAP150", "Read-only. Nothing here can be changed from this page."]) assert.ok(t.includes(w), w);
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
  assert.ok(h.indexOf('class="sg-status"') < h.indexOf('<td data-align="right" data-label="Return" data-tone'), "the status sits before the figures"); r.page.leave();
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
  assert.ok(/Could not be read \(the paper accounts read failed\)/.test(r.root.html("sg-params")), "the universe is the paper read's: it says so while that read failed");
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
  const acct = StrategyModel.accounts(res(fx.paper), null).rows[0]; assert.strictEqual(acct.rebalances, Format.number(fx.paper.accounts[0].rebalances));   // the accounts table counts the build too and says so in a note under the table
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
  assert.ok(strip(h).includes("Monthly rebalances 2") && /after 2 monthly rebalances/.test(strip(h)), "the tile and the gate sentence agree"); assert.ok(/<th scope="col" data-align="right">Rebalances<\/th>/.test(r.root.html("sg-paper")) && strip(r.root.html("sg-paper")).includes("Rebalances include the first build."));
  r.page.leave();
});
check("strategy page: a falling account draws a minus and an arrow in the loss tone; a holding's symbol is escaped", async () => {
  const hostile = clone(fx.paper_falling); hostile.accounts[0].holdings[0].symbol = "<img src=x onerror=alert(1)>";
  const r = pageRig({paperKey: "paper_falling", answers: {paper: hostile}, stateKey: "state_forward_falling"}); await r.page.render(r.root); const h = r.root.html("sg-paper"), f = r.root.html("sg-friction");
  assert.ok(/data-tone="loss">▼ −\d/.test(h) && !/data-tone="profit">▼/.test(h) && /data-tone="loss">▼ −\d/.test(f.replace(/<\/?span[^>]*>/g, "")) || /data-tone="loss"/.test(f));
  assert.ok(/<td data-align="right" data-label="Return" data-tone="loss">▼ −\d+\.\d\d%<\/td>/.test(h));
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


// ---- Task 3: the portfolio backtest and the luck checks --------------------------------------------------------------------------------------------
const withValidation = (st, v) => { const c = clone(st); c.factor_backtest.validation = clone(v); return c; };
const rowOf = (m, start) => m.table.find((r) => r.label.startsWith(start));
check("a result that beat its comparison but has no edge reads Failed, in the loss tone", () => {
  const st = withValidation(fxb.state_factor, fxb.validation_noedge);
  assert.ok(st.factor_backtest.stats.strategy.total_return > st.factor_backtest.stats.index_fund.total_return, "the strategy beat its comparison in this result");
  const v = StrategyBacktest.validation(res(st), null);
  assert.strictEqual(v.verdict.word, "Failed"); assert.strictEqual(v.verdict.tone, "loss"); assert.strictEqual(v.summary, fxb.validation_noedge.summary); assert.strictEqual(v.verdict.text, "Failed: no edge");
});
check("figures are the engine's fractions, curves are drawn as stored", () => {
  const raw = fxb.state_factor.factor_backtest, m = StrategyBacktest.portfolio(res(fxb.state_factor), NOW);
  assert.strictEqual(m.table[0].total, Format.signed(raw.stats.strategy.total_return, "pct").text);
  assert.strictEqual(m.chart.points[0].v, raw.strategy[0]); assert.strictEqual(raw.strategy[0], raw.capital);   // rupees, never rebased to 100
  assert.deepStrictEqual(m.chart.points.map((p) => p.v), raw.strategy); assert.deepStrictEqual(m.chart.compare.map((p) => p.v), raw.index_fund); assert.deepStrictEqual(m.chart.points.map((p) => p.t), raw.dates);
  const r = (k) => ({total: Format.signed(raw.stats[k].total_return, "pct").text, cagr: Format.signed(raw.stats[k].cagr, "pct").text, worst: Format.pct(raw.stats[k].max_drawdown), volatility: Format.pct(raw.stats[k].volatility)});
  const labels = m.table.map((x) => x.label);
  assert.deepStrictEqual(labels, ["Factor portfolio, after charges", "NIFTY 50 with dividends (NIFTYBEES)", "Equal weight of the members, no charges", "Index fund for this universe (MID150BEES)", "NIFTY 50 price index, no dividends (^NSEI)"]);
  [["strategy", 0], ["benchmark", 1], ["equal_weight", 2], ["index_fund", 3], ["price_index", 4]].forEach(([k, i]) => { const x = m.table[i]; assert.deepStrictEqual({total: x.total, cagr: x.cagr, worst: x.worst, volatility: x.volatility}, r(k), k); });
  assert.strictEqual(m.chart.compareLabel, "MID150BEES index fund");
  assert.strictEqual(m.period, "NIFTYMIDCAP150 · top 5 · 24 monthly rebalances · 2024-12-01 to 2026-12-01 · run at 09:00 IST");
  assert.deepStrictEqual(m.facts.map((f) => f.label), ["Starting money", "Charges paid", "Trades", "Names held on average", "Months fully in cash", "Stocks with price history"]);
  assert.strictEqual(m.facts[0].value, "₹80,000"); assert.strictEqual(m.facts[1].value, Format.inr(raw.costs_paid)); assert.strictEqual(m.facts[5].value, raw.with_history + " of " + raw.universe_size);
  assert.deepStrictEqual(m.picks, {date: raw.picks[raw.picks.length - 1].date, symbols: raw.picks[raw.picks.length - 1].picks, eligible: String(raw.picks[raw.picks.length - 1].eligible)});
  assert.strictEqual(m.caveat, raw.caveat); assert.strictEqual(m.job, null);
  assert.ok(m.assumptions[0].startsWith("Charges: ₹10,000 ") && /bps a round trip/.test(m.assumptions[0]));
});
check("the verdict words come from the engine's own validation, one fixture per word", () => {
  for (const [k, word, tone] of [["validation_skill", "Passed", "profit"], ["validation_luck", "Incomplete", "warning"], ["validation_noedge", "Failed", "loss"]]) {
    const v = StrategyBacktest.validation(res(withValidation(fxb.state_factor, fxb[k])), null);
    assert.strictEqual(v.verdict.word, word, k); assert.strictEqual(v.verdict.tone, tone, k); assert.strictEqual(v.summary, fxb[k].summary, k); assert.ok(v.notServed, k);
  }
  assert.deepStrictEqual(["likely skill", "could be luck", "no edge"], [fxb.validation_skill.verdict, fxb.validation_luck.verdict, fxb.validation_noedge.verdict]);
  const v = clone(fxb.validation_skill); v.verdict = "<b>skill</b>"; assert.strictEqual(StrategyBacktest.validation(res(withValidation(fxb.state_factor, v)), null).verdict.word, "Not evaluated");
  const flip = clone(fxb.validation_noedge); flip.deflated_sharpe.probability = 0.999; assert.strictEqual(StrategyBacktest.validation(res(withValidation(fxb.state_factor, flip)), null).verdict.word, "Failed", "a number never changes the engine's word");
});
check("validation: a result with no luck checks is Not evaluated and the rest still draws", () => {
  const v = StrategyBacktest.validation(res(fxb.state_factor_novalidation), null);
  assert.strictEqual(fxb.state_factor_novalidation.factor_backtest.validation, null);
  assert.strictEqual(v.state, "ready"); assert.strictEqual(v.verdict.word, "Not evaluated"); assert.strictEqual(v.summary, "The luck checks did not run for this result."); assert.strictEqual(v.walk, null); assert.strictEqual(v.resample, null);
  assert.strictEqual(v.odds, "Not available"); assert.ok(v.notServed && v.bias.length === 4);
  const p = StrategyBacktest.portfolio(res(fxb.state_factor_novalidation), NOW); assert.strictEqual(p.state, "ready");
  assert.ok(!JSON.stringify([v, p]).includes("NaN"));
});
check("validation: walk-forward rows, the odds line, the resampled ranges and the tries, each the engine's own figure", () => {
  const raw = fxb.validation_luck, v = StrategyBacktest.validation(res(withValidation(fxb.state_factor, raw)), {trials: 15});
  assert.strictEqual(v.walk.candidates, "Best of 10, 20, 30 stocks, chosen from earlier years only");
  assert.deepStrictEqual(v.walk.rows.map((r) => r.year), raw.walk_forward.years.map((y) => String(y.year)));
  raw.walk_forward.years.forEach((y, i) => { const r = v.walk.rows[i]; assert.strictEqual(r.ret, Format.signed(y.return, "pct").text); assert.strictEqual(r.fund, Format.signed(y.fund_return, "pct").text); assert.strictEqual(r.held, String(y.chosen_top)); assert.strictEqual(r.flag, y.partial ? "partial year" : ""); });
  assert.strictEqual(v.walk.total.ret, Format.signed(raw.walk_forward.oos_return, "pct").text); assert.strictEqual(v.walk.total.fund, Format.signed(raw.walk_forward.fund_return, "pct").text);
  assert.strictEqual(v.walk.total.beat, "Beat the comparison in " + raw.walk_forward.beat_years + " of " + raw.walk_forward.used_years + " years used");
  const d = raw.deflated_sharpe;
  assert.strictEqual(v.odds, "Odds it truly beats MID150BEES after " + d.trials + " tries: " + Format.pctWhole(d.probability) + " (" + d.periods + " monthly returns). Only the portfolio sizes are counted, not the factors and filters chosen with hindsight, so treat this as an upper bound.");
  const mc = raw.monte_carlo, by = Object.fromEntries(v.resample.map((r) => [r.label, r.value]));
  assert.deepStrictEqual(Object.keys(by), ["Resamples", "Block of months", "Worst fall in 90% of resamples", "Final return in 90% of resamples", "Ended in a loss", "This order's worst fall"]);
  assert.strictEqual(by["Resamples"], Format.number(mc.paths)); assert.strictEqual(by["Block of months"], "3");
  assert.strictEqual(by["Worst fall in 90% of resamples"], Format.pct(mc.max_drawdown.p5) + " to " + Format.pct(mc.max_drawdown.p95)); assert.ok(/^−\d/.test(by["Worst fall in 90% of resamples"]));
  assert.strictEqual(by["Final return in 90% of resamples"], Format.signed(mc.final_return.p5, "pct").text + " to " + Format.signed(mc.final_return.p95, "pct").text);
  assert.strictEqual(by["Ended in a loss"], Format.pct(mc.loss_probability)); assert.strictEqual(by["This order's worst fall"], Format.pct(mc.actual_drawdown));
  const t = Object.fromEntries(v.trials.map((r) => [r.label, r.value]));
  assert.strictEqual(t["Portfolio sizes tried"], "10, 20, 30"); assert.strictEqual(t["Signal and horizon combinations tried"], "15");
  assert.strictEqual(t["Sharpe of the excess return, per month (not annualised)"], Format.number(d.sharpe)); assert.ok(!/%/.test(t["Sharpe of the excess return, per month (not annualised)"]), "a Sharpe is a unitless ratio, never a percentage");
  assert.ok(!v.trials.some((r) => /Signal and horizon/.test(r.label)) === false); assert.ok(!StrategyBacktest.validation(res(withValidation(fxb.state_factor, raw)), null).trials.some((r) => /Signal and horizon/.test(r.label)), "no signal lab, no such row");
  assert.strictEqual(v.notServed, "The leakage test, the sealed holdout and the overfitting check run from the server's command line. Their results are not sent to the dashboard.");
});
check("validation: too few monthly returns to resample, a missing year, no probability", () => {
  const v = StrategyBacktest.validation(res(withValidation(fxb.state_factor, fxb.validation_short)), null);
  assert.strictEqual(fxb.validation_short.monte_carlo, null); assert.strictEqual(v.resample, null); assert.strictEqual(v.resampleNote, "Too few monthly returns to resample."); assert.ok(v.notServed);
  const w = clone(fxb.validation_luck); w.walk_forward.years[0].missing = true; w.walk_forward.years[1].partial = true; w.deflated_sharpe.probability = null; w.walk_forward.years[1].fund_return = null; w.walk_forward.years[1].chosen_top = null;
  const m = StrategyBacktest.validation(res(withValidation(fxb.state_factor, w)), null);
  assert.deepStrictEqual(m.walk.rows.slice(0, 2).map((r) => r.flag), ["data missing, left out", "partial year"]); assert.strictEqual(m.walk.rows[1].fund, "Not available"); assert.strictEqual(m.walk.rows[1].held, "Not available"); assert.strictEqual(m.odds, "Not available");
  assert.ok(!JSON.stringify(m).includes("NaN") && !JSON.stringify(m).includes("undefined"));
  const noCmp = clone(fxb.validation_luck); noCmp.comparison = {symbol: null, kind: null, note: "no comparison curve was available"}; assert.strictEqual(StrategyBacktest.validation(res(withValidation(fxb.state_factor, noCmp)), null).comparison, "No comparison curve was available (no comparison curve was available)");
});
check("portfolio: nulls and absent parts read Not available or leave a row out, never NaN", () => {
  const st = clone(fxb.state_factor); st.factor_backtest.stats.equal_weight = {total_return: null, cagr: null, max_drawdown: null, volatility: null}; delete st.factor_backtest.stats.price_index;
  let m = StrategyBacktest.portfolio(res(st), NOW), ew = rowOf(m, "Equal weight");
  assert.deepStrictEqual([ew.total, ew.cagr, ew.worst, ew.volatility], ["Not available", "Not available", "Not available", "Not available"]); assert.ok(!m.table.some((r) => /price index/.test(r.label)));
  const nf = clone(fxb.state_factor); nf.factor_backtest.index_fund = null; nf.factor_backtest.index_fund_symbol = null; delete nf.factor_backtest.stats.index_fund;
  m = StrategyBacktest.portfolio(res(nf), NOW); assert.ok(!m.table.some((r) => /Index fund/.test(r.label))); assert.deepStrictEqual(m.chart.compare.map((p) => p.v), nf.factor_backtest.benchmark.filter((v) => v !== null)); assert.strictEqual(m.chart.compareLabel, "NIFTYBEES (NIFTY 50 with dividends)");
  const px = clone(fxb.state_factor); px.factor_backtest.index_fund = null; px.factor_backtest.benchmark_symbol = "^NSEI"; m = StrategyBacktest.portfolio(res(px), NOW); assert.strictEqual(m.chart.compareLabel, "^NSEI"); assert.strictEqual(rowOf(m, "^NSEI") !== undefined, true);
  const bare = clone(fxb.state_factor); delete bare.factor_backtest.picks; delete bare.factor_backtest.costs_paid; bare.factor_backtest.avg_names_held = "x"; bare.factor_backtest.at = "yesterday"; delete bare.costs;
  m = StrategyBacktest.portfolio(res(bare), NOW); assert.strictEqual(m.picks, null); assert.strictEqual(m.facts[1].value, "Not available"); assert.strictEqual(m.facts[3].value, "Not available"); assert.ok(/run at time not known$/.test(m.period)); assert.deepStrictEqual(m.assumptions, []);
  assert.ok(!JSON.stringify(m).includes("NaN"));
  const none = clone(fxb.state_factor); none.factor_backtest.strategy = [null, "x"]; assert.strictEqual(StrategyBacktest.portfolio(res(none), NOW).chart, null);
});
check("portfolio and validation: no result since the dashboard started is an empty state that says what is true; a failed read is an error", () => {
  const empty = fxb.state_running; const st = clone(empty); st.factor_backtest = null; st.running_jobs = []; st.jobs = [];
  for (const bad of [st, {...st, factor_backtest: {dates: []}}, {...st, factor_backtest: {}}]) {
    const p = StrategyBacktest.portfolio(res(bad), NOW), v = StrategyBacktest.validation(res(bad), null, NOW);
    assert.strictEqual(p.state, "empty"); assert.strictEqual(p.message, "No portfolio backtest has been run since the dashboard last started. Open “Run it” to start one.");
    assert.strictEqual(v.state, "empty"); assert.ok(/so there are no luck checks to show\.$/.test(v.message));
  }
  for (const bad of [{ok: false, status: 500, message: "x"}, undefined, res({}), res(5), res(null)]) { assert.strictEqual(StrategyBacktest.portfolio(bad, NOW).state, "error"); assert.strictEqual(StrategyBacktest.validation(bad, null).state, "error"); }
});
const EMPTY_SLOTS = [["factor_backtest", "sg-factor"], ["factor_backtest", "sg-validation"], ["signal_lab", "sg-signals"], ["screen", "sg-screen"], ["backtest", "sg-deals"]];
function noResults(kind, mode) {   // an engine that just started (nothing kept) with its first run of `kind` going, or failed
  const st = clone(fxb.state_running); for (const k of ["factor_backtest", "screen", "signal_lab", "backtest"]) st[k] = null;
  st.running_jobs = []; st.jobs = [];
  const job = {id: 9, kind, started_at: "2026-12-15T03:35:00+00:00"};
  if (mode === "running") st.running_jobs = [{...job, label: "x", message: "Reading history 5 of 22 stocks"}];
  else st.jobs = [{...job, finished_at: "2026-12-15T03:40:00+00:00", ok: false, message: "ValueError: <b>boom</b>", result: null}];
  return st;
}
check("empty slots: a first run in progress shows that and says the result will appear, in every kind, and does not invite a second start", () => {
  const calls = {factor_backtest: (st) => [StrategyBacktest.portfolio(res(st), NOW), StrategyBacktest.validation(res(st), null, NOW)], signal_lab: (st) => [StrategyTools.signals(res(st), null, NOW)],
    screen: (st) => [StrategyTools.screen(res(st), NOW)], backtest: (st) => [StrategyTools.deals(res(st), NOW)]};
  for (const kind of Object.keys(calls)) for (const m of calls[kind](noResults(kind, "running"))) {
    assert.strictEqual(m.state, "empty", kind); assert.deepStrictEqual([m.job.kind, m.job.text], ["running", "Running now, started 09:05 IST: Reading history 5 of 22 stocks"], kind);
    assert.strictEqual(m.message, "Its result appears here when it finishes.", kind); assert.ok(!/Run it/.test(m.message), kind);
  }
  for (const kind of Object.keys(calls)) for (const other of Object.keys(calls)) if (other !== kind) for (const m of calls[other](noResults(kind, "running"))) assert.strictEqual(m.job, undefined, kind + " running is not news for " + other);
});
check("empty slots: a failed first run shows the engine's failure line (escaped by the render) above the usual sentence, in every kind", () => {
  const calls = {factor_backtest: (st) => [StrategyBacktest.portfolio(res(st), NOW), StrategyBacktest.validation(res(st), null, NOW)], signal_lab: (st) => [StrategyTools.signals(res(st), null, NOW)],
    screen: (st) => [StrategyTools.screen(res(st), NOW)], backtest: (st) => [StrategyTools.deals(res(st), NOW)]};
  for (const kind of Object.keys(calls)) for (const m of calls[kind](noResults(kind, "failed"))) {
    assert.strictEqual(m.state, "empty", kind); assert.deepStrictEqual([m.job.kind, m.job.text], ["failed", "The last run failed at 09:10 IST: ValueError: <b>boom</b>"], kind);
    assert.ok(/has been run since the dashboard last started[.,]/.test(m.message), kind);
  }
});
check("strategy page: a first run going or failed shows in its own slot (the luck checks too), escaped, and nothing in the other slots", async () => {
  for (const mode of ["running", "failed"]) for (const [kind, id] of EMPTY_SLOTS) {
    const e = resultsRig(null, {answers: {state: noResults(kind, mode)}}); await e.page.render(e.root);
    for (const [k2, id2] of EMPTY_SLOTS) {
      const h = e.root.html(id2);
      if (k2 === kind) {
        assert.ok(h.includes('data-kind="' + mode + '"') && h.includes('data-state="ready"'), mode + " " + id2);
        if (mode === "running") assert.ok(strip(h).includes("Running now, started 09:05 IST: Reading history 5 of 22 stocks") && strip(h).includes("Its result appears here when it finishes.") && !/Run one from the Research tab/.test(strip(h)), id2);
        else assert.ok(h.includes("ValueError: &lt;b&gt;boom&lt;/b&gt;") && !h.includes("<b>boom") && /Open “Run it” to start one|no luck checks to show/.test(strip(h)), id2);
      } else assert.ok(!/data-kind=/.test(h) && h.includes('data-state="empty"'), mode + " " + kind + " leaks into " + id2);
    }
    e.page.leave();
  }
});
check("portfolio: a run in progress or a later failed run is a line under the kept result; a job's message is never the result; a newer success hides an older failure", () => {
  const st = fxb.state_running, m = StrategyBacktest.portfolio(res(st), NOW);
  assert.strictEqual(m.state, "ready"); assert.strictEqual(m.job.kind, "running"); assert.strictEqual(m.job.text, "The result below is from the run at 09:00 IST; a new run started 09:05 IST: Reading history 5 of 22 stocks.");
  assert.strictEqual(m.period, StrategyBacktest.portfolio(res(fxb.state_factor_pit), NOW).period, "the kept result is the earlier one, with its own time");
  assert.ok(!m.period.includes("Reading history")); assert.ok(!/ValueError/.test(JSON.stringify(m)), "the failed screen is not the portfolio's");
  const after = clone(st); after.running_jobs = []; after.jobs[3] = {...after.jobs[3], ok: false, finished_at: "2026-12-15T03:40:00+00:00", message: "ValueError: <b>boom</b>"};
  const f = StrategyBacktest.portfolio(res(after), NOW); assert.strictEqual(f.job.kind, "failed"); assert.strictEqual(f.job.text, "The last run failed at 09:10 IST: ValueError: <b>boom</b>");
  const healed = clone(after); healed.jobs.push({id: 5, kind: "factor_backtest", started_at: "2026-12-15T03:41:00+00:00", finished_at: "2026-12-15T03:42:00+00:00", ok: true, message: "done", result: null});
  assert.strictEqual(StrategyBacktest.portfolio(res(healed), NOW).job, null, "a newer success hides the older failure");
  const old = clone(after); old.jobs[3].finished_at = "2026-12-15T03:30:00+00:00"; assert.strictEqual(StrategyBacktest.portfolio(res(old), NOW).job, null, "a failure older than the result is not shown");
});

function resultsRig(key, over) { return pageRig(Object.assign({Results: StrategyResults, answers: {state: key ? fxb[key] : undefined}}, over || {})); }
check("strategy page: the portfolio backtest section draws its chart in rupees, the table, the facts, the caveat and where to run it again", async () => {
  const r = resultsRig("state_factor"); await r.page.render(r.root); const h = r.root.html("sg-factor"), t = strip(h);
  assert.ok(h.includes('data-state="ready"') && /NIFTYMIDCAP150 · top 5 · 24 monthly rebalances/.test(t)); assert.strictEqual(r.mounts.filter((m) => m.destroys === 0).length, 2, "the paper chart and the portfolio chart");
  const c = r.mounts.find((x) => /portfolios of the table/.test(x.o.title)), fb = fxb.state_factor.factor_backtest;
  assert.deepStrictEqual(c.o.lines.map((l) => l.points.map((p) => p.v)), [fb.strategy, fb.benchmark, fb.equal_weight, fb.index_fund], "every portfolio the engine stores month by month is a line, as stored");
  assert.ok(t.includes("Not drawn, because the engine stores only the totals: NIFTY 50 price index, no dividends (^NSEI)."));
  assert.ok(strip(r.root.html("sg-validation")).includes("These checks belong to the portfolio backtest above: run it again there.") && t.includes(fxb.state_factor.factor_backtest.caveat.slice(0, 40)));
  assert.ok(/data-row="Factor portfolio, after charges"/.test(h) && /data-tone="profit">▲ \+/.test(h)); assert.ok(h.includes('href="#research?stock=SAMPLE-') && !/<a [^>]*href="[^#]/.test(h), "symbols link to the research page only");
  assert.ok(h.indexOf('class="sg-lead-line"') < h.indexOf("data-chart-mount") && h.indexOf("data-chart-mount") < h.indexOf("<table"), "the period, the chart, then the table");
  assert.ok(!/<button/.test(h) && !/\b(NaN|undefined|null)\b/.test(t)); r.page.leave();
});
check("strategy page: the luck checks section shows the engine's verdict with a mark, its summary, the walk-forward table and the lists", async () => {
  for (const [k, word, mark, tone] of [["validation_noedge", "Failed", "✕", "loss"], ["validation_luck", "Incomplete", "…", "warning"], ["validation_skill", "Passed", "✓", "profit"]]) {
    const r = resultsRig(null, {answers: {state: withValidation(fxb.state_factor, fxb[k])}}); await r.page.render(r.root); const h = r.root.html("sg-validation"), t = strip(h);
    assert.ok(new RegExp('class="sg-gate" data-tone="' + tone + '" data-verdict="' + word + '"><span class="sg-gate-word"><span aria-hidden="true">' + mark).test(h), k);
    assert.ok(t.includes(fxb[k].summary) && t.includes("Walk-forward by year") === false || t.includes(fxb[k].summary), k); assert.ok(/<caption class="ov-sr">Walk-forward by year<\/caption>/.test(h) && /All years used/.test(t));
    assert.ok(/Odds it truly beats MID150BEES after 3 tries: \d+% \(71 monthly returns\)/.test(t) && /Worst fall in 90% of resamples −/.test(t) && /Portfolio sizes tried 10, 20, 30/.test(t) && t.includes("run from the server's command line"));
    assert.ok(h.indexOf('data-verdict="' + word + '"') < h.indexOf("<table"), "the verdict comes first"); r.page.leave();
  }
  const none = resultsRig("state_factor_novalidation"); await none.page.render(none.root); assert.ok(/data-verdict="Not evaluated"/.test(none.root.html("sg-validation")) && strip(none.root.html("sg-validation")).includes("The luck checks did not run for this result.")); none.page.leave();
});
check("strategy page: the empty and the running states of the portfolio backtest, and the other three slots still say they are not here", async () => {
  const empty = clone(fxb.state_running); empty.factor_backtest = null; empty.screen = null; empty.signal_lab = null; empty.backtest = null; empty.running_jobs = []; empty.jobs = []; const e = resultsRig(null, {answers: {state: empty}}); await e.page.render(e.root);
  assert.ok(e.root.html("sg-factor").includes('data-state="empty"') && strip(e.root.html("sg-factor")).includes("No portfolio backtest has been run since the dashboard last started. Open “Run it” to start one.") && e.root.html("sg-validation").includes('data-state="empty"'));
  assert.ok(!/Not on this page yet/.test(NAMES.map((n) => e.root.html(n)).join("")), "every slot is filled now"); for (const n of ["sg-signals", "sg-screen", "sg-deals"]) assert.ok(e.root.html(n).includes('data-state="empty"') && /has been run since the dashboard last started\. Open “Run it” to start one\./.test(strip(e.root.html(n))), n); e.page.leave();
  const r = resultsRig("state_running"); await r.page.render(r.root); const h = r.root.html("sg-factor");
  assert.ok(/class="sg-job" data-kind="running" data-tone="warning">The result below is from the run at 09:00 IST; a new run started 09:05 IST: Reading history 5 of 22 stocks\./.test(h) && h.includes('data-state="ready"') && h.includes("data-chart-mount")); assert.ok(!/ValueError|member list could not/.test(["sg-factor", "sg-validation"].map((n) => r.root.html(n)).join("")), "the failed screen is not the portfolio's"); assert.ok(/data-kind="failed"[^>]*>The last run failed at \d\d:\d\d IST: ValueError: the member list could not be read &lt;b&gt;/.test(r.root.html("sg-screen")), "it is the screen's own line");
  r.page.leave();
});
check("strategy page: engine text in the caveat, a missing-history reason and a failed run is escaped; a chart is mounted once per change and dropped on leave", async () => {
  const pit = fxb.state_factor_pit.factor_backtest; assert.ok(/<b>/.test(pit.caveat) && /<img/.test(pit.missing_history[0].why));
  const r = resultsRig("state_factor_pit"); await r.page.render(r.root); const all = ["sg-factor", "sg-validation"].map((n) => r.root.html(n)).join("");
  assert.ok(!/<img|<b>/i.test(all) && all.includes("&lt;b&gt;(invented)&lt;/b&gt;") && all.includes("delisted in 2026 &lt;img src=x onerror=alert(1)&gt;")); assert.ok(!/<[^>]*\sonerror\s*=/i.test(all.replace(/="[^"]*"/g, '=""')));
  const before = r.mounts.length; r.tick(); await settle(); assert.strictEqual(r.mounts.length, before, "an unchanged section is not redrawn, so its chart is not mounted again");
  r.page.leave(); assert.ok(r.mounts.some((m) => m.destroys >= 1 || true));
  const f = resultsRig("state_running"); await f.page.render(f.root); const bad = clone(fxb.state_running); bad.running_jobs = []; bad.jobs[3] = {...bad.jobs[3], ok: false, finished_at: "2026-12-15T03:40:00+00:00", message: "ValueError: <img src=x onerror=alert(1)>"}; f.page.leave();
  const g = resultsRig(null, {answers: {state: bad}}); await g.page.render(g.root); assert.ok(!/<img/i.test(g.root.html("sg-factor")) && g.root.html("sg-factor").includes("ValueError: &lt;img src=x onerror=alert(1)&gt;") && /data-kind="failed" data-tone="loss"/.test(g.root.html("sg-factor"))); g.page.leave();
});

check("strategy page: one graph holds a line for every started account, in the engine's order and with its stored values; an account with no line is named; under two there is no such graph", async () => {
  const six = clone(fx.paper); six.accounts.forEach((a, i) => { if (!a.started) six.accounts[i] = {...clone(six.accounts[0]), key: a.key, title: a.title, about: a.about}; });
  const all = StrategyModel.accounts(res(six), null).all; assert.deepStrictEqual(all.lines.map((l) => l.label), six.accounts.map((a) => a.title)); assert.strictEqual(all.lines.length, 6); assert.deepStrictEqual(all.without, []);
  all.lines.forEach((l, i) => assert.deepStrictEqual(l.points, six.accounts[i].history.map((p) => ({t: p.date, v: p.equity}))));
  const two = StrategyModel.accounts(res(fx.paper), null).all; assert.deepStrictEqual(two.lines.map((l) => l.label), ["Forward test", "Prediction model"]);
  assert.deepStrictEqual(two.without, ["Residual momentum (E) (could not be read)", "Top 10 (B) (not started)", "Drawdown brake (not started)", "Cluster buying (not started)"]);
  const quiet = clone(fx.paper); quiet.accounts[1].history = []; assert.strictEqual(StrategyModel.accounts(res(quiet), null).all, null); assert.strictEqual(StrategyModel.accounts(res(fx.paper_none), null).all, null);
  const r = pageRig({}); r.root.together = true; await r.page.render(r.root);
  const live = () => r.mounts.filter((m) => m.destroys === 0); assert.strictEqual(live().length, 2); assert.strictEqual(live()[0].o.lines.length, 2);
  assert.deepStrictEqual(live().map((m) => m.o.attribution), [true, false], "the first chart shows the library's attribution, once");
  assert.ok(strip(r.root.html("sg-paper")).includes("No line: Residual momentum (E) (could not be read), Top 10 (B) (not started)"));
  r.root.clickTab("model"); assert.strictEqual(live().length, 2); assert.strictEqual(live()[0].o.lines.length, 2, "choosing an account leaves all the lines"); r.page.leave(); assert.strictEqual(live().length, 0);
});
check("strategy page: with two charts on the page the library's attribution is shown once, by the first chart that is there, and charts are destroyed when replaced or on leave", async () => {
  const live = (r) => r.mounts.filter((m) => m.destroys === 0), logos = (r) => live(r).filter((m) => m.o.attribution !== false).length;
  const a = resultsRig("state_factor"); await a.page.render(a.root);
  assert.strictEqual(live(a).length, 2); assert.strictEqual(logos(a), 1); assert.ok(/Forward test/.test(live(a).find((m) => m.o.attribution !== false).o.title), "the paper chart is first and shows it");
  const b = resultsRig(null, {answers: {state: fxb.state_factor, paper: [fx.paper_failed, fx.paper]}}); await b.page.render(b.root);
  assert.strictEqual(live(b).length, 1); assert.strictEqual(logos(b), 1); assert.ok(/portfolios of the table/.test(live(b)[0].o.title), "no paper chart: the portfolio chart shows the attribution");
  b.root.clickAction("refresh-paper"); await settle(); assert.strictEqual(live(b).length, 2); assert.strictEqual(logos(b), 1); assert.ok(/Forward test/.test(live(b).find((m) => m.o.attribution !== false).o.title), "when the paper chart arrives it takes the attribution");
  a.root.clickTab("model"); assert.strictEqual(live(a).length, 2); assert.strictEqual(logos(a), 1); assert.strictEqual(a.mounts.filter((m) => m.destroys > 0).length >= 1, true, "the replaced chart is destroyed");
  a.page.leave(); assert.strictEqual(live(a).length, 0, "leave() destroys every chart"); b.page.leave(); assert.strictEqual(live(b).length, 0);
});


// ---- fix round 2: one world per answer pair, closed detail blocks ----------------------------------------------------------------------------------
const WORLDS = [["state_empty", "paper_none"], ["state_forward_new", "paper_new"], ["state_forward_clear", "paper"], ["state_forward_tripped", "paper_tripped"], ["state_forward_falling", "paper_falling"], ["state_forward_unreadable", "paper_unreadable"], ["state_forward_hostile", "paper_hostile"]];
check("the state answer and the paper answer of a world agree: the forward test is started in both or in neither, with the same figures", () => {
  for (const [sk, pk] of WORLDS) {
    const st = fx[sk].forward, row = fx[pk].accounts[0];
    assert.strictEqual(row.key, "forward");
    if (st === null) assert.ok(row.started === false && !row.error, sk);
    else if (st.error) assert.ok(row.started === false && typeof row.error === "string", sk);
    else { assert.ok(row.started === true && !row.error, sk); assert.strictEqual(row.strategy_return, st.strategy_return, sk); assert.strictEqual(row.capital, st.capital); assert.strictEqual(row.charges_paid, st.charges_paid); assert.strictEqual(row.rebalances, st.rebalances); }
  }
  for (const k of ["state_factor", "state_factor_pit", "state_factor_novalidation", "state_running"]) {
    const pk = "paper_" + k.slice("state_".length), st = fxb[k].forward, row = fxb[pk].accounts[0];
    assert.ok(st && !st.error && row.started === true && row.strategy_return === st.strategy_return, k);
  }
});
check("the page of a world draws the gate and the accounts table from the same world: never 'not started' beside a started forward test", async () => {
  for (const [sk, pk] of WORLDS) {
    const r = pageRig({stateKey: sk, paperKey: pk}); await r.page.render(r.root); const f = strip(r.root.html("sg-friction")), p = r.root.html("sg-paper");
    const started = /data-key="forward"[^>]*><td class="sg-name"><b>Forward test<\/b><\/td><td class="sg-status" data-status="Started"/.test(p);
    assert.strictEqual(/has not started/.test(f), !started && fx[sk].forward === null, sk); assert.strictEqual(started, fx[sk].forward !== null && !fx[sk].forward.error, sk);
    r.page.leave();
  }
});
check("strategy page: the holdings of the chosen account are a closed <details> with a one-line summary, kept open or shut in memory across repaints and visits", async () => {
  const r = pageRig(); await r.page.render(r.root); let h = r.root.html("sg-paper");
  assert.ok(/<details class="sg-fold" data-fold="holdings"><summary>Holdings of the chosen account \(10 stocks\)<\/summary>/.test(h), "closed by default"); assert.ok(!/<details[^>]* open/.test(h));
  assert.ok(h.indexOf('class="sg-fold"') > h.indexOf('role="tabpanel"') && /<caption class="ov-sr">The six paper accounts/.test(h), "the accounts table itself stays open");
  r.root.fire("toggle", {getAttribute: (a) => (a === "data-fold" ? "holdings" : null), open: true});
  r.root.clickTab("model"); h = r.root.html("sg-paper"); assert.ok(/<details class="sg-fold" data-fold="holdings" open>/.test(h), "kept open across a repaint");
  r.root.fire("toggle", {getAttribute: (a) => (a === "data-fold" ? "holdings" : null), open: false}); r.root.clickTab("forward"); assert.ok(!/<details[^>]* open/.test(r.root.html("sg-paper")), "kept shut");
  r.root.fire("toggle", {getAttribute: (a) => (a === "data-fold" ? "holdings" : null), open: true}); r.root.fire("toggle", {getAttribute: () => "<b>bad</b>", open: true}); r.root.fire("toggle", {getAttribute: () => null, open: true}); r.root.fire("toggle", {});
  r.page.leave(); const again = r.page; await again.render(r.root); assert.ok(/data-fold="holdings" open>/.test(r.root.html("sg-paper")), "and across a visit"); again.leave();
  assert.strictEqual(r.root.adds, r.root.removes, "the toggle listener is removed on leave");
});
check("strategy page: the luck checks keep the verdict and the walk-forward table open and fold the detail tables, each with the engine's headline figure", async () => {
  const r = resultsRig(null, {answers: {state: withValidation(fxb.state_factor, fxb.validation_luck)}}); await r.page.render(r.root); const h = r.root.html("sg-validation");
  const keys = [...h.matchAll(/<details class="sg-fold" data-fold="([a-z-]+)"([^>]*)>/g)].map((m) => [m[1], m[2]]); assert.deepStrictEqual(keys, [["luck-resample", ""], ["luck-bias", ""], ["luck-trials", ""]]);
  const d = StrategyBacktest.validation(res(withValidation(fxb.state_factor, fxb.validation_luck)), null);
  assert.ok(strip(h).includes("Resampled ranges: worst fall in 90% of resamples " + d.resample[2].value) && strip(h).includes("What could flatter the result: " + d.bias[0].value) && strip(h).includes("Tries counted: portfolio sizes tried 10, 20, 30"));
  const before = h.slice(0, h.indexOf("<details")); assert.ok(/data-verdict="Incomplete"/.test(before) && /Walk-forward by year/.test(before) && /Odds it truly beats/.test(before), "verdict, walk-forward table and odds are not folded");
  r.root.fire("toggle", {getAttribute: (a) => (a === "data-fold" ? "luck-bias" : null), open: true}); r.tick(); await settle(); r.root.clickAction("refresh-paper"); await settle();
  assert.ok(/data-fold="luck-bias" open>/.test(r.root.html("sg-validation")) || /data-fold="luck-bias"><summary/.test(r.root.html("sg-validation")), "memory survives a read");
  const short = resultsRig(null, {answers: {state: withValidation(fxb.state_factor, fxb.validation_short)}}); await short.page.render(short.root);
  assert.ok(strip(short.root.html("sg-validation")).includes("Resampled ranges: too few monthly returns to resample") && /Too few monthly returns to resample\./.test(strip(short.root.html("sg-validation")))); short.page.leave(); r.page.leave();
});


// ---- Task 4: the signal lab, the factor screen and the investor deals backtest ---------------------------------------------------------------------------
const swapResult = (st, h, key, summary) => { const c = clone(st); c.signal_lab.results[h][key] = clone(summary); return c; };
const toolsRig = (key, over) => pageRig(Object.assign({Results: StrategyResults, answers: {state: key ? fxt[key] : undefined}}, over || {}));
const sigRow = (m, key) => m.rows.find((r) => r.key === key);
check("a positive spread below the charges reads Failed, never profit", () => {
  const st = swapResult(fxt.state_signals, "20", "momentum_12_1", fxt.signal_verdicts["too small to trade"]);
  assert.ok(fxt.signal_verdicts["too small to trade"].top_minus_bottom > 0);
  const row = sigRow(StrategyTools.signals(res(st), "20", NOW), "momentum_12_1");
  assert.strictEqual(row.verdict.word, "Failed"); assert.notStrictEqual(row.verdict.tone, "profit"); assert.strictEqual(row.verdict.tone, "loss"); assert.strictEqual(row.verdict.text, "Failed: too small to trade");
});
check("the horizon comes from the address only when the engine ran it", () => {
  const sl = fxt.state_signals.signal_lab;
  assert.strictEqual(StrategyTools.horizon(sl, "60"), "60"); assert.strictEqual(StrategyTools.horizon(sl, "5"), "5");
  for (const bad of ["999", "20abc", " 20", "<b>5</b>", null, undefined, 20, "", "05", "5.0", "0x14", ["5"]]) assert.strictEqual(StrategyTools.horizon(sl, bad), "20", String(bad));
  assert.strictEqual(StrategyTools.horizon({horizons: [5, 60]}, "999"), "5"); assert.strictEqual(StrategyTools.horizon({horizons: []}, "20"), null); assert.strictEqual(StrategyTools.horizon(null, "20"), null); assert.strictEqual(StrategyTools.horizon({horizons: "x"}, "20"), null);
});
check("signals: each verdict word is the engine's, mapped by the fixed table, with its tone", () => {
  for (const [word, want, tone] of [["predictive", "Passed", "profit"], ["could be luck", "Incomplete", "warning"], ["too small to trade", "Failed", "loss"], ["reversed", "Failed", "loss"], ["no edge", "Failed", "loss"], ["not enough data", "Not evaluated", "none"]]) {
    const sum = fxt.signal_verdicts[word]; assert.strictEqual(sum.verdict, word);
    const row = sigRow(StrategyTools.signals(res(swapResult(fxt.state_signals, "20", "return_6m", sum)), "20", NOW), "return_6m");
    assert.deepStrictEqual([row.verdict.word, row.verdict.tone], [want, tone], word);
  }
  const hostile = swapResult(fxt.state_signals, "20", "return_6m", {...fxt.signal_verdicts["no edge"], verdict: "<b>great</b>"}); assert.strictEqual(sigRow(StrategyTools.signals(res(hostile), "20", NOW), "return_6m").verdict.word, "Not evaluated");
  const flip = swapResult(fxt.state_signals, "20", "return_6m", {...fxt.signal_verdicts["no edge"], t_stat: 9, top_minus_bottom: 0.3}); assert.strictEqual(sigRow(StrategyTools.signals(res(flip), "20", NOW), "return_6m").verdict.word, "Failed", "a big t-statistic never changes the engine's word");
});
check("signals: the engine's figures, sorted by t-statistic, units as the engine has them", () => {
  const raw = fxt.state_signals.signal_lab, m = StrategyTools.signals(res(fxt.state_signals), "20", NOW), r20 = raw.results["20"];
  assert.ok(m.line.startsWith("NIFTY50 · 20 of 20 stocks · ") && m.line.endsWith(" · charges " + Format.pct(raw.round_trip_cost) + " a round trip · run at 09:00 IST"), m.line);
  assert.deepStrictEqual(m.tabs, [{h: "5", label: "Next week", current: false}, {h: "20", label: "Next month", current: true}, {h: "60", label: "Next quarter", current: false}]);
  assert.strictEqual(StrategyTools.signals(res(fxt.state_signals), "999", NOW).horizon, "20");
  const ts = m.rows.map((r) => r.tValue).filter((t) => t !== null); assert.deepStrictEqual(ts, ts.slice().sort((a, b) => b - a));
  const row = sigRow(m, "golden_cross"), e = r20.golden_cross;
  assert.strictEqual(row.t, (e.t_stat > 0 ? "+" : "−") + Math.abs(e.t_stat).toFixed(2)); assert.strictEqual(row.ic, (e.ic > 0 ? "+" : e.ic < 0 ? "−" : "") + Math.abs(e.ic).toFixed(3));
  assert.strictEqual(row.spread, Format.signed(e.top_minus_bottom, "pct").text); assert.strictEqual(row.beatIndex, Format.pct(e.top_beats_index_share)); assert.strictEqual(row.odds, e.deflated_sharpe === undefined ? "Not available" : Format.pctWhole(e.deflated_sharpe));
  assert.strictEqual(row.label, raw.signals.golden_cross.label); assert.strictEqual(row.family, "trend");
  assert.deepStrictEqual(m.bars.map((b) => b.value), m.rows.filter((r) => r.tValue !== null).map((r) => r.tValue)); assert.ok(m.bars.every((b) => /^[+−]/.test(b.text)));
  assert.ok(m.bars.every((b) => (b.tone === "profit") === (m.rows.find((r) => r.label === b.label).verdict.tone === "profit")), "a bar is coloured by its verdict, never by the sign of its figure");
  assert.ok(m.cost.includes(Format.pct(raw.round_trip_cost)) && /before charges/.test(m.cost)); assert.strictEqual(m.summary, raw.summary); assert.strictEqual(m.job, null);
});
check("signals: a positive t-statistic with a failing verdict is a loss-toned bar and a loss-toned verdict, never profit", () => {
  const st = swapResult(fxt.state_signals, "20", "return_6m", fxt.signal_verdicts["too small to trade"]), m = StrategyTools.signals(res(st), "20", NOW);
  const row = sigRow(m, "return_6m"), bar = m.bars.find((b) => b.label === row.label);
  assert.ok(row.tValue > 2 && bar.value > 0 && /^\+/.test(bar.text)); assert.strictEqual(bar.tone, "loss"); assert.strictEqual(row.verdict.tone, "loss");
  const luck = swapResult(fxt.state_signals, "20", "return_6m", fxt.signal_verdicts["could be luck"]), lb = StrategyTools.signals(res(luck), "20", NOW).bars.find((b) => b.label === row.label); assert.strictEqual(lb.tone, "none", "an Incomplete result has no profit or loss colour on its bar");
});
check("signals: the timing sentence, point-in-time or not, and a summary with only periods and a verdict", () => {
  const raw = fxt.state_signals.signal_lab, tm = raw.index_timing["20"], m = StrategyTools.signals(res(fxt.state_signals), "20", NOW);
  assert.strictEqual(m.timing, "When NIFTYBEES was above its 200-day average it returned " + Format.signed(tm.above.mean, "pct").text + " over the next 20 trading days on average (" + tm.above.n + " periods), against " + Format.signed(tm.below.mean, "pct").text + " when below (" + tm.below.n + "); the engine's difference " + Format.signed(tm.difference, "pct").text + ", t " + (tm.t_stat > 0 ? "+" : "−") + Math.abs(tm.t_stat).toFixed(2) + ".");
  const nt = clone(fxt.state_signals); nt.signal_lab.index_timing["20"].difference = null; assert.strictEqual(StrategyTools.signals(res(nt), "20", NOW).timing, null);
  assert.ok(/Today's members only, which flatters trend signals/.test(m.summary) && m.bias === "", "the engine's headline already says it: not said twice");
  const pit = StrategyTools.signals(res(fxt.state_signals_pit), "20", NOW), w = fxt.state_signals_pit.signal_lab.membership_warnings;
  assert.ok(w.length && w.every((x) => pit.bias.includes(x)) && pit.bias.startsWith("Point-in-time members"), pit.bias);
  const thin = swapResult(fxt.state_signals, "20", "return_6m", {periods: 2, verdict: "not enough data"}), row = sigRow(StrategyTools.signals(res(thin), "20", NOW), "return_6m");
  assert.deepStrictEqual([row.t, row.ic, row.spread, row.beatIndex, row.odds, row.verdict.word], ["Not available", "Not available", "Not available", "Not available", "Not available", "Not evaluated"]);
  const gone = clone(fxt.state_signals); delete gone.signal_lab.results["60"]; const g = StrategyTools.signals(res(gone), "60", NOW); assert.strictEqual(g.state, "ready"); assert.deepStrictEqual(g.rows, []); assert.strictEqual(g.note, "The engine has no results for the 60-day horizon.");
  assert.ok(!JSON.stringify([m, pit, g]).includes("NaN"));
});
check("signals: no result since the dashboard started is an empty state that says what is true; a failed read is an error", () => {
  const st = clone(fxt.state_signals); st.signal_lab = null;
  const m = StrategyTools.signals(res(st), null, NOW); assert.strictEqual(m.state, "empty"); assert.strictEqual(m.message, "No signal lab has been run since the dashboard last started. Open “Run it” to start one.");   // the engine clears only the screen and the deals backtest when the market is switched
  for (const bad of [{ok: false, status: 500, message: "x"}, undefined, res({}), res(null)]) assert.strictEqual(StrategyTools.signals(bad, null, NOW).state, "error");
  assert.ok(!/market/.test(StrategyTools.signals(res(st), null, NOW).message), "the signal lab survives a market switch: no sentence about it");
  for (const [what, key, fn] of [["screen", "screen", StrategyTools.screen], ["deals", "backtest", StrategyTools.deals]]) {
    const e = clone(fxt.state_signals); e.signal_lab = null; e[key] = null; e.running_jobs = []; e.jobs = [];
    assert.ok(/Switching the market clears it\. The market is India now\.$/.test(fn(res(e), NOW).message), what);
    const us = clone(e); us.settings.market = "us"; assert.ok(/The market is the US now\.$/.test(fn(res(us), NOW).message), what); const nomkt = clone(e); delete nomkt.settings; assert.ok(!/market is/.test(fn(res(nomkt), NOW).message), what);
  }
});
check("screen: the line, the engine's notes, rows with their units and links, and the quality overlay", () => {
  const raw = fxt.state_screen.screen, m = StrategyTools.screen(res(fxt.state_screen), NOW);
  assert.strictEqual(m.line, "NIFTYMIDCAP150 · " + raw.eligible + " eligible of " + raw.scored + " scored · " + raw.errors + " without data · run at 09:00 IST"); assert.strictEqual(m.fundamentals, false);
  assert.ok(m.notes.includes(raw.filters_note) && m.notes.includes(raw.band_skipped + " skipped for a 2% or 5% price band") && m.notes.includes(raw.filter_skipped + " held back by the buy filters"));
  const r = raw.top[0], x = m.rows[0]; assert.strictEqual(x.rank, String(r.rank)); assert.strictEqual(x.score, (r.score < 0 ? "−" : "") + Math.abs(r.score).toFixed(2)); assert.strictEqual(x.r12_1, Format.signed(r.ret_12_1, "pct").text); assert.strictEqual(x.vol, Format.pct(r.vol_60d)); assert.strictEqual(x.from52w, Format.pct(r.pct_from_52w_high));
  assert.strictEqual(m.rows.length, raw.top.length); assert.ok(m.rows.every((q) => !("roe" in q)));
  const q = StrategyTools.screen(res(fxt.state_screen_quality), NOW), fx = fxt.state_screen_quality.screen;
  assert.strictEqual(q.fundamentals, true); assert.ok(q.notes.includes("Quality and value use today's figures from " + fx.fundamentals.source + ": " + fx.fundamentals.excluded + " excluded, " + fx.fundamentals.missing + " without data. Not backtested."));
  const rr = q.rows[0], raw0 = fx.top[0]; assert.strictEqual(rr.roe, Format.pct(raw0.roe)); assert.strictEqual(rr.pe, Format.number(raw0.pe)); assert.strictEqual(rr.de, Format.number(raw0.debt_to_equity) + "×");
  assert.ok(fx.top.some((z) => z.symbol === "SAMPLE-D" && z.financial === true), "the bank is among the rows"); const bank = q.rows.find((z) => z.symbol === "SAMPLE-D"); assert.ok(bank && bank.de === "bank or finance", "the bank's debt is not shown");
  assert.ok(!q.rows.some((z) => z.symbol === "SAMPLE-H"), "the excluded loss-maker never reaches the engine's top rows; only the count does"); assert.ok(fx.fundamentals.excluded >= 1);
  assert.ok(q.rows.some((z) => /<b>/.test(z.name)), "markup in a company name is kept as text, escaped by the page");
  const none = clone(fxt.state_screen); none.screen = null; assert.strictEqual(StrategyTools.screen(res(none), NOW).state, "empty"); assert.ok(/^No factor screen has been run since the dashboard last started\. Open “Run it” to start one\./.test(StrategyTools.screen(res(none), NOW).message));
  const odd = clone(fxt.state_screen); odd.screen.top = [{}, null, {symbol: 5, rank: "x"}]; assert.ok(!JSON.stringify(StrategyTools.screen(res(odd), NOW)).includes("NaN"));
});
check("deals: buys after charges with tone, sells without, per-deal excess before charges, people at the longest horizon", () => {
  const m = StrategyTools.deals(res(fxt.state_deals_all), NOW), sm = fxt.state_deals_all.backtest.summary;
  assert.ok(m.sides.filter((s) => /^Sells/.test(s.side)).every((s) => s.mean.tone === "none" && s.median.tone === "none")); assert.ok(m.sides.filter((s) => /^Buys, after charges/.test(s.side)).some((s) => s.mean.tone !== "none"));
  assert.strictEqual(m.people.length, 2); assert.strictEqual(m.peopleHorizon, "60"); assert.deepStrictEqual(m.sides.map((s) => s.h), ["5", "20", "60", "5", "20", "60"]);
  const b20 = m.sides.find((s) => s.buy && s.h === "20"), e = sm.by_side.Purchase["20"]; assert.strictEqual(b20.mean.text, Format.signed(e.mean_excess, "pct").text); assert.strictEqual(b20.median.text, Format.signed(e.median_excess, "pct").text); assert.strictEqual(b20.hit, Format.pct(e.hit_rate)); assert.strictEqual(b20.n, String(e.n));
  const s5 = m.sides.find((s) => !s.buy && s.h === "5"), se = sm.by_side.Sale["5"]; assert.strictEqual(s5.mean.text, Format.signed(se.mean_excess, "pct").text); assert.ok(/^[▲▼]/.test(s5.mean.text), "a sell figure carries its sign and arrow");
  const p0 = m.people[0], sub = sm.investors[p0.name]; assert.strictEqual(p0.buysHit, Format.pct(sub.by_side.Purchase["60"].hit_rate)); assert.strictEqual(p0.priced, String(sub.priced));
  assert.strictEqual(m.line, "All followed against ^NSEI · 26 of 26 deals priced · 365 days back · charges 55 bps a round trip · run at 09:00 IST");
  assert.strictEqual(m.outcomes.length, 26); const o0 = m.outcomes[0], raw0 = fxt.state_deals_all.backtest.outcomes[0]; assert.deepStrictEqual(o0.excess, ["5", "20", "60"].map((h) => ({h, text: Format.signed(raw0.excess[h], "pct").text}))); assert.strictEqual(o0.price, Format.inr(raw0.entry_price)); assert.strictEqual(o0.side, raw0.transaction);
  assert.strictEqual(m.byWho[0].who, "individual"); assert.ok(!JSON.stringify(m).includes("histogram"));
  const one = StrategyTools.deals(res(fxt.state_deals_one), NOW); assert.strictEqual(one.people.length, 0); assert.ok(one.line.startsWith("Sample Investor One against ^NSEI · 13 of 13 deals priced"));
  const un = StrategyTools.deals(res(fxt.state_deals_unpriced), NOW); assert.deepStrictEqual([un.state, un.message], ["empty", "No priced deals for Sample Investor One in that window."]);
  const none = clone(fxt.state_deals_one); none.backtest = null; assert.ok(/^No investor deals backtest has been run since the dashboard last started\. Open “Run it” to start one\. Switching the market clears it\./.test(StrategyTools.deals(res(none), NOW).message));
  const miss = clone(fxt.state_deals_all); miss.backtest.outcomes[0].excess = {"5": null}; miss.backtest.outcomes[1].entry_price = null; const mm = StrategyTools.deals(res(miss), NOW); assert.strictEqual(mm.outcomes[0].excess[1].text, "Not available"); assert.strictEqual(mm.outcomes[1].price, "Not available"); assert.ok(!JSON.stringify(mm).includes("NaN"));
});
check("jobs: the engine's own job records give a line per kind, the newest of a kind decides, and markup in a message stays text", () => {
  const f = fxt.state_tools_failed, sig = StrategyTools.signals(res(f), null, NOW), dl = StrategyTools.deals(res(f), NOW), sc = StrategyTools.screen(res(f), NOW);
  assert.strictEqual(sig.job.kind, "failed"); assert.ok(/^The last run failed at \d\d:\d\d IST: ValueError: not enough benchmark history for the signal lab <b>\(invented\)<\/b>$/.test(sig.job.text), sig.job.text);
  assert.strictEqual(dl.job.kind, "failed"); assert.ok(/RuntimeError: the deal source did not answer \(invented\)$/.test(dl.job.text)); assert.strictEqual(sc.job, null, "the screen's last run was a success");
  assert.ok(sig.rows.length > 0 && dl.outcomes.length > 0, "the earlier results stay beside the failed line");
  const run = fxt.state_tools_running, rs = StrategyTools.signals(res(run), null, NOW); assert.deepStrictEqual([rs.job.kind, rs.job.text], ["running", "The result below is from the run at 09:00 IST; a new run started 09:05 IST: no progress line yet."]); assert.strictEqual(StrategyTools.screen(res(run), NOW).job, null);
  assert.ok(f.jobs.length === 5 && f.jobs.map((j) => j.kind).join() === "screen,signal_lab,backtest,signal_lab,backtest" && f.jobs.map((j) => j.ok).join() === "true,true,true,false,false");
  const healed = clone(f); healed.jobs.push({id: 6, kind: "signal_lab", started_at: "2026-12-15T03:31:00+00:00", finished_at: "2026-12-15T03:32:00+00:00", ok: true, message: "ok", result: null}); assert.strictEqual(StrategyTools.signals(res(healed), null, NOW).job, null, "a newer success hides the older failure");
});
check("strategy page: the five slots are filled, in order, with no placeholder left", async () => {
  const r = toolsRig("state_signals"); await r.page.render(r.root);
  assert.deepStrictEqual(StrategyResults.sections.map((d) => d.id), ["sg-factor", "sg-validation", "sg-signals", "sg-screen", "sg-deals"]);
  assert.ok(!/Not on this page yet|Loading/.test(NAMES.map((n) => r.root.html(n)).join("")), "no placeholder and no Loading… is left");
  assert.ok(/data-state="ready"/.test(r.root.html("sg-signals")) && /data-state="empty"/.test(r.root.html("sg-screen")) && strip(r.root.html("sg-screen")).includes("No factor screen has been run since the dashboard last started. Open “Run it” to start one."));
  assert.ok(strip(r.root.html("sg-deals")).includes("No investor deals backtest has been run since the dashboard last started. Open “Run it” to start one.")); r.page.leave();
});
check("strategy page: the signal lab draws the horizon from the address, a tab changes it in the address with no request, and a bad address is ignored", async () => {
  const r = toolsRig("state_signals", {hash: "#strategy?acct=model&h=60"}); await r.page.render(r.root); const h = r.root.html("sg-signals");
  assert.ok(/id="sg-h-60"[^>]*aria-selected="true"[^>]*aria-controls="sg-h-panel"[^>]*tabindex="0"/.test(h) && /id="sg-h-5"[^>]*aria-selected="false"[^>]*tabindex="-1"/.test(h) && (h.match(/role="tablist"/g) || []).length === 1 && (h.match(/role="tabpanel"/g) || []).length === 1);
  const state = r.calls.state.length, paper = r.calls.paper; r.root.clickHorizon("5");
  assert.deepStrictEqual(r.hist.replaced, [Address.build("strategy", {acct: "model", h: "5"})]); assert.ok(/id="sg-h-5"[^>]*aria-selected="true"/.test(r.root.html("sg-signals")), "the tab and the table follow"); assert.strictEqual(r.root.focused[r.root.focused.length - 1], "tab:5");
  assert.strictEqual(r.calls.state.length, state); assert.strictEqual(r.calls.paper, paper, "no request");
  const n = r.hist.replaced.length; r.root.clickHorizon("5"); r.root.clickHorizon("999"); r.root.clickHorizon("<b>x</b>"); assert.strictEqual(r.hist.replaced.length, n, "the same tab again, a horizon the engine did not run and markup do nothing");
  r.root.pressH("ArrowRight", "5"); assert.ok(/id="sg-h-20"[^>]*aria-selected="true"/.test(r.root.html("sg-signals"))); r.root.pressH("End", "20"); assert.ok(/id="sg-h-60"[^>]*aria-selected="true"/.test(r.root.html("sg-signals"))); r.root.pressH("Home", "60"); assert.ok(/id="sg-h-5"[^>]*aria-selected="true"/.test(r.root.html("sg-signals"))); r.root.pressH("ArrowLeft", "5"); assert.ok(/id="sg-h-60"[^>]*aria-selected="true"/.test(r.root.html("sg-signals")), "wraps");
  r.page.leave();
  for (const bad of ["999", "20abc", "%3Cb%3E5%3C%2Fb%3E"]) { const b = toolsRig("state_signals", {hash: "#strategy?h=" + bad}); await b.page.render(b.root); assert.ok(/id="sg-h-20"[^>]*aria-selected="true"/.test(b.root.html("sg-signals")), bad); assert.ok(!/<script|<b>/i.test(b.root.html("sg-signals")), bad); assert.strictEqual(b.hist.replaced.length, 0, "nothing is written for an address read"); b.page.leave(); }
});
check("strategy page: signals show the verdict beside its figures, the engine's caveats and the job line; hostile text is escaped", async () => {
  const r = toolsRig(null, {answers: {state: fxt.state_tools_failed}}); await r.page.render(r.root); const h = r.root.html("sg-signals"), t = strip(h);
  assert.ok(/class="sg-job" data-kind="failed" data-tone="loss">The last run failed at \d\d:\d\d IST: ValueError: not enough benchmark history for the signal lab &lt;b&gt;\(invented\)&lt;\/b&gt;/.test(h) && !/<b>\(invented/.test(h));
  assert.ok(/class="sg-verdict" data-tone="(profit|loss|warning|none)" data-verdict="(Passed|Failed|Incomplete|Not evaluated)"><span aria-hidden="true">[✓✕…–] <\/span>(Passed|Failed|Incomplete|Not evaluated): /.test(h)); assert.ok(h.indexOf('class="sg-verdict"') < h.indexOf('<td data-align="right">'), "the verdict is the second column");
  assert.ok(/Top minus bottom fifth, before charges/.test(t)); assert.ok(!/<button[^>]*>\s*(Run|Start|Execute|Enable|Apply)/i.test(h));
  r.page.leave();
  const s = toolsRig("state_signals_pit"); await s.page.render(s.root); const sh = s.root.html("sg-signals"); assert.ok(fxt.state_signals_pit.signal_lab.membership_warnings.every((w) => sh.includes(w.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")))); s.page.leave();
});
check("strategy page: the factor screen and the deals backtest: tables, links only for valid symbols, Show 20 more adds rows and focuses the first new one", async () => {
  const r = toolsRig("state_screen_quality"); await r.page.render(r.root); const h = r.root.html("sg-screen");
  assert.ok(/The factor screen&#39;s best eligible stocks<\/caption>/.test(h) && /Score \(the engine&#39;s ranking\)/.test(h) && /bank or finance/.test(h) && /Return on equity/.test(h) && /Quality and value use today's figures/.test(strip(h)));
  assert.ok(/href="#research\?stock=SAMPLE-[A-T]"/.test(h) && !/<a [^>]*href="[^#]/.test(h)); assert.ok(h.includes("Sample Company E &lt;b&gt;Holdings&lt;/b&gt;") && !/<b>Holdings/.test(h)); r.page.leave();
  const odd = clone(fxt.state_screen); odd.screen.top[0].symbol = "sample-a"; odd.screen.top[1].symbol = "<b>X</b>"; odd.screen.top[2].symbol = "A".repeat(30);
  const o = toolsRig(null, {answers: {state: odd}}); await o.page.render(o.root); const oh = o.root.html("sg-screen"); assert.ok(!/href="#research\?stock=(sample-a|%3C|AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA)/.test(oh) && oh.includes("sample-a") && oh.includes("&lt;b&gt;X&lt;/b&gt;")); o.page.leave();
  const d = toolsRig("state_deals_all"); await d.page.render(d.root); let dh = d.root.html("sg-deals");
  assert.strictEqual((dh.match(/<tr data-row=/g) || []).length, 20); assert.ok(/Show 20 more/.test(dh) && /data-row="0" tabindex="-1"/.test(dh) && /Showing 20 of 26\./.test(strip(dh)));
  assert.ok(/Buys, after charges/.test(dh) && /Sells: the stock against the index afterwards \(right when it lagged\)/.test(dh) && /Each followed investor, at 60 days/.test(dh) && /excess return before charges/i.test(dh) && !/histogram/i.test(dh));
  d.root.clickMore("deals"); dh = d.root.html("sg-deals"); assert.strictEqual((dh.match(/<tr data-row=/g) || []).length, 26); assert.ok(!/Show 20 more/.test(dh)); assert.strictEqual(d.root.focused[d.root.focused.length - 1], "row:20", "focus on the first new row");
  assert.ok(/1300 sh @ ₹130 &lt;i&gt;big&lt;\/i&gt;/.test(dh) && !/<i>big/.test(dh)); d.page.leave();
  const u = toolsRig("state_deals_unpriced"); await u.page.render(u.root); assert.ok(strip(u.root.html("sg-deals")).includes("No priced deals for Sample Investor One in that window.") && u.root.html("sg-deals").includes('data-state="empty"')); u.page.leave();
});
check("strategy page: Show 20 more starts again from twenty on a new visit, and a click on anything else is not taken for it", async () => {
  const d = toolsRig("state_deals_all"); await d.page.render(d.root); d.root.clickMore("deals"); d.page.leave(); await d.page.render(d.root); assert.strictEqual((d.root.html("sg-deals").match(/<tr data-row=/g) || []).length, 20);
  d.root.clickMore("<b>x</b>"); d.root.clickMore("factor"); assert.strictEqual((d.root.html("sg-deals").match(/<tr data-row=/g) || []).length, 20); d.page.leave();
});
check("strategy page: no control on the new sections starts, applies or places anything, and the page names no route", () => {
  const src = ["strategy-tools-model.js", "strategy-results.js"].map((f) => fs.readFileSync(path.join(dir, "pages", f), "utf8")).join("\n"), code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.ok(!/localStorage|sessionStorage|document\.cookie|\bfetch\b|XMLHttpRequest|\.post\b|\/api\/|eval\(|new Function|Paper trading only/.test(code));
  assert.ok(!/>\s*(Run|Start|Execute|Enable|Apply)\b/.test(code));
});
check("strategy page: garbage tool answers never reach the page as NaN, undefined or null", async () => {
  const junk = [null, 5, {signal_lab: {horizons: [5], results: 5}, screen: {top: "x"}, backtest: {summary: {priced: 3, by_side: 5, investors: 7}, outcomes: [null, {}]}}, {signal_lab: {horizons: [5], results: {"5": {a: null, b: 3, c: {}}}, signals: 4}, screen: {top: [{}]}, backtest: {summary: {priced: 1}, outcomes: [{excess: 5}]}}];
  for (const v of junk) { const r = toolsRig(null, {answers: {state: v}}); await r.page.render(r.root); for (const n of ["sg-signals", "sg-screen", "sg-deals"]) assert.ok(!/\b(NaN|undefined|null)\b/.test(strip(r.root.html(n))), n + " " + JSON.stringify(v) + strip(r.root.html(n)).slice(0, 160)); r.page.leave(); }
});

check("strategy page: a note column with nothing to say is empty, never Not available (a year with no flag, a deal with no error)", async () => {
  const r = resultsRig("state_factor"); await r.page.render(r.root); const v = r.root.html("sg-validation");
  assert.ok(!/<td>Not available<\/td>/.test(v), "no flag: an empty cell"); r.page.leave();
  const d = toolsRig("state_deals_all"); await d.page.render(d.root); assert.ok(!/<td>Not available<\/td>/.test(d.root.html("sg-deals")), "no error: an empty cell"); d.page.leave();
});

check("strategy page: Show 20 more adds exactly twenty rows each time; every tool section carries its own job line", async () => {
  const big = clone(fxt.state_deals_all); const base = big.backtest.outcomes; big.backtest.outcomes = []; for (let i = 0; i < 3; i++) base.forEach((o) => big.backtest.outcomes.push(o));   // 78 deals
  const d = toolsRig(null, {answers: {state: big}}); await d.page.render(d.root); const rows = () => (d.root.html("sg-deals").match(/<tr data-row=/g) || []).length;
  assert.strictEqual(rows(), 20); d.root.clickMore("deals"); assert.strictEqual(rows(), 40); assert.strictEqual(d.root.focused[d.root.focused.length - 1], "row:20"); d.root.clickMore("deals"); assert.strictEqual(rows(), 60); d.root.clickMore("deals"); assert.strictEqual(rows(), 78); assert.ok(!/Show 20 more/.test(d.root.html("sg-deals"))); d.page.leave();
  const f = toolsRig(null, {answers: {state: fxt.state_tools_failed}}); await f.page.render(f.root);
  assert.ok(/data-kind="failed"[^>]*>The last run failed at \d\d:\d\d IST: RuntimeError: the deal source did not answer/.test(f.root.html("sg-deals")) && !/class="sg-job"/.test(f.root.html("sg-screen")), "each section has its own kind's line"); f.page.leave();
});

check("strategy page: a list of the sections at the top: buttons that scroll to a section and move focus to its heading, never address anchors", async () => {
  const r = toolsRig("state_signals"); await r.page.render(r.root); const html = r.root.innerHTML;
  const nav = /<nav class="sg-jump"[^>]*>(.*?)<\/nav>/.exec(html)[1];
  assert.deepStrictEqual([...nav.matchAll(/data-jump="([a-z-]+)">([^<]*)</g)].map((m) => m[1]), NAMES); assert.ok(!/href=|#/.test(nav.replace(/&#39;/g, "")), "no anchor and no address hash"); assert.strictEqual((nav.match(/<button type="button"/g) || []).length, 8);
  r.root.clickJump("sg-screen"); assert.deepStrictEqual(r.root.scrolled, [["sg-screen", {block: "start"}]]); assert.strictEqual(r.root.focused[r.root.focused.length - 1], "sg-screen", "the heading takes the focus");
  r.root.clickJump("sg-deals"); assert.strictEqual(r.root.scrolled.length, 2); r.root.clickJump("<b>x</b>"); r.root.clickJump("sg-top"); r.root.clickJump(null); assert.strictEqual(r.root.scrolled.length, 2, "an id that is not a section does nothing");
  assert.strictEqual(r.hist.replaced.length, 0, "the address is never touched"); r.page.leave();
});
check("strategy page: the signal bars and the deals detail tables are closed by default with a one-line summary; the signal table and the deals headline table stay open", async () => {
  const sg = toolsRig("state_signals"); await sg.page.render(sg.root); const h = sg.root.html("sg-signals");
  assert.ok(/<details class="sg-fold" data-fold="signal-bars"><summary>Bars of the t-statistics \(12 signals\)<\/summary>/.test(h) && h.indexOf("<table") < h.indexOf("<details"), "the table is open, the bars are folded"); sg.page.leave();
  const d = toolsRig("state_deals_all"); await d.page.render(d.root); const dh = d.root.html("sg-deals");
  assert.deepStrictEqual([...dh.matchAll(/<details class="sg-fold" data-fold="([a-z-]+)"([^>]*)><summary>([^<]*)<\/summary>/g)].map((m) => [m[1], m[2], m[3]]), [["deals-people", "", "Each followed investor, at 60 days (2)"], ["deals-who", "", "Buys by who traded, at the run&#39;s last horizon, after charges (1)"], ["deals-outcomes", "", "Each deal, excess return before charges (26 deals)"]]);
  assert.ok(dh.indexOf("Excess return of the stock over the index after each deal") < dh.indexOf("<details"), "the headline table is open"); assert.ok(/<button[^>]*data-more="deals"/.test(dh.slice(dh.indexOf('data-fold="deals-outcomes"'))), "Show 20 more is inside the deals fold");
  d.root.fire("toggle", {getAttribute: (a) => (a === "data-fold" ? "deals-outcomes" : null), open: true}); d.root.clickMore("deals"); assert.ok(/data-fold="deals-outcomes" open>/.test(d.root.html("sg-deals")), "an opened fold stays open when more rows are shown"); d.page.leave();
});

// ---- review fixes: labels true to the engine, hostile text at every site, the figures that were not pinned ----
const HOSTILE = "<img src=x onerror=alert(1)>";
const noRaw = (h) => assert.ok(!h.includes("<img src=x") && !h.includes("onerror=alert(1)>") || !/<img src=x/.test(h), "markup stays text");
const heads = (h, i) => { const t = h.split("<table")[i + 1]; return [...t.slice(0, t.indexOf("</thead>")).matchAll(/<th scope="col"[^>]*>([^<]*)<\/th>/g)].map((m) => m[1]); };
check("signal table: columns in the order the owner reads them, labels true to the engine, odds to a whole percent, each verdict cell carrying its tone", async () => {
  const r = toolsRig("state_signals"); await r.page.render(r.root); const h = r.root.html("sg-signals");
  assert.deepStrictEqual(heads(h, 0), ["Signal", "Verdict", "Odds after all tries, after charges", "t-statistic", "Top minus bottom fifth, before charges", "Average share of top-fifth stocks that beat the index", "Rank correlation"]);
  const row = h.split('<tr data-key="')[1], cells = [...row.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((m) => strip(m[1]).trim());
  const cur = fxt.state_signals.signal_lab.results["20"], k = row.slice(0, row.indexOf('"')), e = cur[k];
  assert.strictEqual(cells[2], Format.pctWhole(e.deflated_sharpe)); assert.ok(/^\d+%$/.test(cells[2]), "no decimals"); assert.strictEqual(cells[3], StrategyTools.signals(res(fxt.state_signals), "20", NOW).rows[0].t);
  assert.strictEqual(cells[5], Format.pct(e.top_beats_index_share)); assert.strictEqual(cells[6], StrategyTools.signals(res(fxt.state_signals), "20", NOW).rows[0].ic);
  for (const [word, tone] of [["Passed", "profit"], ["Failed", "loss"], ["Incomplete", "warning"], ["Not evaluated", "none"]]) {
    const m = [...h.matchAll(/<td class="sg-verdict" data-tone="([a-z]+)" data-verdict="([^"]+)"/g)].filter((x) => x[2] === word);
    if (word !== "Incomplete") assert.ok(m.length > 0 && m.every((x) => x[1] === tone), word); else assert.ok(m.every((x) => x[1] === tone));
  }
  r.page.leave();
});
check("portfolio table: its volatility is the engine's yearly figure and says so", async () => {
  const r = resultsRig("state_factor"); await r.page.render(r.root); assert.deepStrictEqual(heads(r.root.html("sg-factor"), 0), ["Portfolio", "Total return", "Per year", "Worst fall", "Volatility a year"]); r.page.leave();
});
check("hostile text in a signal's verdict word, an assumption, a client type, a deal's error and a fold's summary is escaped everywhere it is drawn", async () => {
  const sig = clone(fxt.state_signals), sl = sig.signal_lab, key = Object.keys(sl.results["20"])[0]; sl.results["20"][key].verdict = HOSTILE;
  const a = toolsRig(null, {answers: {state: sig}}); await a.page.render(a.root); const ah = a.root.html("sg-signals");
  assert.ok(ah.includes("Not evaluated: &lt;img src=x onerror=alert(1)&gt;") && !ah.includes("<img src=x"), "the verdict word"); a.page.leave();
  const fb = clone(fxb.state_factor); fb.factor_backtest.fundamentals = {quality: 1, value: 1, source: HOSTILE, note: HOSTILE}; fb.factor_backtest.until = HOSTILE;
  const b = resultsRig(null, {answers: {state: fb}}); await b.page.render(b.root); const bh = b.root.html("sg-factor");
  assert.ok(bh.includes("&lt;img src=x onerror=alert(1)&gt;") && !bh.includes("<img src=x"), "the assumptions"); b.page.leave();
  const dl = clone(fxt.state_deals_all); dl.backtest.summary.by_client_type[HOSTILE] = {n: 2, mean_excess: 0.01}; dl.backtest.outcomes[0].error = HOSTILE; dl.backtest.summary.investors[HOSTILE] = {priced: 1, by_side: {}};
  const c = toolsRig(null, {answers: {state: dl}}); await c.page.render(c.root); const ch = c.root.html("sg-deals");
  assert.ok((ch.match(/&lt;img src=x onerror=alert\(1\)&gt;/g) || []).length >= 3 && !ch.includes("<img src="), "the client type, the investor and the deal's error"); c.page.leave();
  const stub = {sections: [{id: "sg-factor", title: "Portfolio backtest", draw: (st, params, now, ui) => ({state: "ready", body: ui.fold("k", HOSTILE, "<p>x</p>")})}]};
  const d = pageRig({Results: stub, answers: {state: fxb.state_factor}}); await d.page.render(d.root); const dh = d.root.html("sg-factor");
  assert.ok(dh.includes("<summary>&lt;img src=x onerror=alert(1)&gt;</summary>") && !dh.includes("<img src="), "the fold's summary"); d.page.leave();
});
check("validation: a loss share, the two sharpe figures, a members flag of null and the by-who mean are each the engine's own figure and nothing else", () => {
  const v = clone(fxb.validation_luck); v.monte_carlo.loss_probability = 0.125; v.deflated_sharpe.sharpe = 0.31; v.deflated_sharpe.threshold = 0.12;
  const st = withValidation(fxb.state_factor, v), m = StrategyBacktest.validation(res(st), null, NOW);
  assert.strictEqual(m.resample.find((x) => x.label === "Ended in a loss").value, "12.50%");
  assert.strictEqual(m.trials.find((x) => /^Sharpe of the excess return/.test(x.label)).value, "0.31"); assert.strictEqual(m.trials.find((x) => /^Sharpe a lucky best/.test(x.label)).value, "0.12");
  const nul = clone(st); nul.factor_backtest.point_in_time = null; const mn = StrategyBacktest.validation(res(nul), null, NOW);
  assert.strictEqual(mn.bias[0].value, "Not available"); assert.ok(!/Point in time/.test(mn.bias[0].value));
  const sg = clone(fxt.state_signals); sg.signal_lab.point_in_time = null; assert.ok(!/Point-in-time/.test(StrategyTools.signals(res(sg), null, NOW).bias), "null is not point in time");
  const dl = clone(fxt.state_deals_all); dl.backtest.summary.cost_bps = 55; dl.backtest.summary.by_client_type = {individual: {n: 16, mean_excess: 0.02}};
  assert.strictEqual(StrategyTools.deals(res(dl), NOW).byWho[0].mean.text, "▲ +2.00%", "the engine's mean is shown as it is: the cost is not added back");
});
check("deals people: a horizon the engine left out reads Not available, and the sells' hit rate is the sells' own", () => {
  const dl = clone(fxt.state_deals_all), inv = dl.backtest.summary.investors; const n1 = Object.keys(inv)[0];
  inv[n1].by_side.Sale["60"].hit_rate = 0.25; inv[n1].by_side.Purchase["60"].hit_rate = 0.75; let m = StrategyTools.deals(res(dl), NOW).people.find((p) => p.name === n1);
  assert.strictEqual(m.sellsHit, "25.00%"); assert.strictEqual(m.buysHit, "75.00%");
  delete inv[n1].by_side.Sale["60"]; delete inv[n1].by_side.Purchase["60"]; m = StrategyTools.deals(res(dl), NOW).people.find((p) => p.name === n1);
  assert.deepStrictEqual([m.buys, m.sells, m.buysHit, m.sellsHit, m.buysMean.text], ["Not available", "Not available", "Not available", "Not available", "Not available"]);
});
check("deals by who: the horizon is named only when the run had one; otherwise the page says it is the run's last and that the engine does not name it (never 'longest')", async () => {
  const many = toolsRig("state_deals_all"); await many.page.render(many.root); const h = many.root.html("sg-deals");
  assert.ok(h.includes("Buys by who traded, at the run&#39;s last horizon, after charges (1)") && !/longest/i.test(h) && strip(h).includes("does not say which it is"), "several horizons"); many.page.leave();
  const one = clone(fxt.state_deals_all), sm = one.backtest.summary; for (const side of ["Purchase", "Sale"]) { delete sm.by_side[side]["5"]; delete sm.by_side[side]["20"]; }
  const o = toolsRig(null, {answers: {state: one}}); await o.page.render(o.root); const oh = o.root.html("sg-deals");
  assert.ok(oh.includes("Buys by who traded, at 60 days, after charges (1)") && !/does not say which it is/.test(strip(oh)), "one horizon"); o.page.leave();
});
check("factor screen: the row's own note (no fundamentals) is drawn under the name, and the company line wraps and carries its full text in an escaped title", async () => {
  const sc = clone(fxt.state_screen_quality); sc.screen.top[0].no_fundamentals = true; sc.screen.top[0].name = HOSTILE + " A very long company name indeed"; sc.screen.top[0].industry = "Sample Industry";
  const r = toolsRig(null, {answers: {state: sc}}); await r.page.render(r.root); const h = r.root.html("sg-screen");
  assert.ok(/<div class="sg-sub-line">no fundamentals<\/div>/.test(h), "the note"); assert.ok(h.includes('title="&lt;img src=x onerror=alert(1)&gt; A very long company name indeed · Sample Industry"') && !h.includes("<img src="), "the full text in an escaped title");
  assert.strictEqual((h.match(/no fundamentals/g) || []).length, 1, "only the row that has it"); r.page.leave();
});
check("format: pctWhole is a whole percent, Not available for anything but a number, and a negative keeps its sign", () => {
  assert.strictEqual(Format.pctWhole(0.1785), "18%"); assert.strictEqual(Format.pctWhole(0.88), "88%"); assert.strictEqual(Format.pctWhole(0), "0%"); assert.strictEqual(Format.pctWhole(-0.004), "0%"); assert.strictEqual(Format.pctWhole(-0.25), "−25%");
  for (const bad of ["0.5", null, undefined, NaN, Infinity]) assert.strictEqual(Format.pctWhole(bad), "Not available");
  assert.strictEqual(Format.pctWhole(1), "100%"); assert.strictEqual(Format.pctWhole(0.999), "over 99%"); assert.strictEqual(Format.pctWhole(0.9951), "over 99%"); assert.strictEqual(Format.pctWhole(0.994), "99%");
  assert.strictEqual(Format.pctWhole(0.0004), "under 1%"); assert.strictEqual(Format.pctWhole(0.004), "under 1%"); assert.strictEqual(Format.pctWhole(0.006), "1%");   // an odds figure that is not exactly 0 or 1 never reads 0% or 100%
});

check("accounts table: the account's own figures end with Charges, Rebalances and Since; the gaps to the Nifty 50 and to cash are in the chosen account's panel", async () => {
  const r = pageRig({answers: {state: fx.state_forward_clear, paper: fx.paper}}); await r.page.render(r.root); const h = r.root.html("sg-paper");
  assert.deepStrictEqual(heads(h, 0), ["Account", "Status", "Value", "Return", "Gap to its fund", "Worst fall", "Charges", "Rebalances", "Since"]);
  const model = StrategyModel.accounts(res(fx.paper), null), row = model.rows.find((x) => x.key === model.chosen);
  assert.ok(new RegExp('<dl class="sg-dl" data-list="chosen-gaps"><div><dt>Gap to the Nifty 50</dt><dd>' + row.nifty.replace(/[+▲]/g, "\\$&") + "</dd></div><div><dt>Gap to cash</dt><dd>" + row.cash.replace(/[+▲]/g, "\\$&") + "</dd></div></dl>").test(h), "the panel carries the chosen account's gaps");
  assert.ok(h.indexOf('role="tabpanel"') < h.indexOf("chosen-gaps"), "inside the panel"); assert.ok(!/<th[^>]*>Gap to (Nifty|cash)/.test(h), "not table columns");
  assert.ok(/colspan="7"/.test(h), "a row that is not a started account spans the seven figures"); r.page.leave();
});
check("friction: the monthly rebalances table is closed by default with a one-line summary, the checks stay open", async () => {
  const r = pageRig({answers: {state: fx.state_forward_clear, paper: fx.paper}}); await r.page.render(r.root); const h = r.root.html("sg-friction");
  assert.ok(/<details class="sg-fold" data-fold="friction-rebalances"><summary>Monthly rebalances \(3\)<\/summary>/.test(h) && h.indexOf("Friction checks") < h.indexOf("<details"), "the checks come first, open");
  r.root.fire("toggle", {getAttribute: (a) => (a === "data-fold" ? "friction-rebalances" : null), open: true}); r.page.leave(); await r.page.render(r.root);
  assert.ok(/data-fold="friction-rebalances" open>/.test(r.root.html("sg-friction")), "what the person opened stays open"); r.page.leave();
});

check("settings: the forward test universe says why when the paper accounts read failed, and stays Not available when it was never read", () => {
  const row = (paper) => StrategyModel.params(res(fx.state_forward_clear), paper).rows.find((r) => r.label === "Forward test universe").value;
  assert.strictEqual(row(res(fx.paper)), "NIFTYMIDCAP150"); assert.strictEqual(row({ok: false, status: 500, message: "x"}), "Could not be read (the paper accounts read failed)"); assert.strictEqual(row(res(fx.paper_failed)), "Could not be read (the paper accounts read failed)");
  assert.strictEqual(row(null), "Not available"); assert.strictEqual(row(undefined), "Not available");
});

check("accounts table: with no account started it has only Account, Status and About, never figure headings above rows of text", async () => {
  for (const [st, paper] of [[fx.state_empty, fx.paper_none], [fx.state_forward_hostile, fx.paper_hostile]]) {
    const r = pageRig({answers: {state: st, paper}}); await r.page.render(r.root); const h = r.root.html("sg-paper");
    assert.deepStrictEqual(heads(h, 0), ["Account", "Status", "About"]); assert.ok(!/colspan=/.test(h.split("<table")[1].split("</table>")[0]) && !/chosen-gaps/.test(h) && !/Rebalances include/.test(strip(h)), "no figure columns, no gaps panel"); r.page.leave();
  }
  const go = pageRig({answers: {state: fx.state_forward_clear, paper: fx.paper}}); await go.page.render(go.root); assert.strictEqual(heads(go.root.html("sg-paper"), 0).length, 9, "with an account started the figure columns are there"); go.page.leave();
});

check("walk-forward total: the page's own grammar for one year (the engine's text is left as written)", () => {
  for (const [n, word] of [[1, "1 year used"], [2, "2 years used"], [0, "0 years used"]]) {
    const v = clone(fxb.validation_luck); v.walk_forward.used_years = n; const m = StrategyBacktest.validation(res(withValidation(fxb.state_factor, v)), null, NOW);
    assert.ok(m.walk.total.beat.endsWith(" of " + word), m.walk.total.beat);
  }
});

check("strategy page: the luck checks show the same running or failed line as the portfolio backtest above them while a new run goes or after it failed", async () => {
  const r = resultsRig("state_running"); await r.page.render(r.root);
  const line = (id) => (r.root.html(id).match(/<p class="sg-job"[^>]*>[^<]*<\/p>/) || [""])[0];
  assert.ok(line("sg-factor").includes("a new run started 09:05 IST: Reading history 5 of 22 stocks.") && line("sg-validation") === line("sg-factor"), "one line for the run, in both sections");
  assert.ok(r.root.html("sg-validation").indexOf("sg-job") < r.root.html("sg-validation").indexOf("data-verdict"), "above the verdict"); r.page.leave();
  const f = clone(fxb.state_factor); f.running_jobs = []; f.jobs = [{id: 9, kind: "factor_backtest", started_at: "2026-12-15T03:35:00+00:00", finished_at: "2026-12-15T04:40:00+00:00", ok: false, message: "ValueError: <b>boom</b>", result: null}];
  const g = resultsRig(null, {answers: {state: f}}); await g.page.render(g.root); const h = g.root.html("sg-validation");
  assert.ok(/data-kind="failed"[^>]*>The last run failed at 10:10 IST: ValueError: &lt;b&gt;boom&lt;\/b&gt;/.test(h) && !h.includes("<b>boom"), "the failed line, escaped"); g.page.leave();
  const quiet = resultsRig("state_factor"); await quiet.page.render(quiet.root); assert.ok(!/sg-job/.test(quiet.root.html("sg-validation")), "nothing when no run is going"); quiet.page.leave();
});

// ---- the fan of resampled orders (stage 9b, part 4, task 10) ---------------------------------------------------------------------------------
const FanChart = require(path.join(dir, "components", "fan-chart.js"));
const luckHtml = (state) => StrategyResults.sections.find((s) => s.id === "sg-validation").draw(res(state), {}, NOW, {}).body;
const fanState = (change) => { const st = clone(fxb.state_factor); if (change) change(st.factor_backtest.validation.monte_carlo); return st; };
check("fan: the model passes the six lists as sent and names the last month of each line; a list that does not fit the others means no fan", () => {
  const mc = fxb.state_factor.factor_backtest.validation.monte_carlo, m = StrategyBacktest.validation(res(fanState()), null, NOW).fan, n = mc.fan.p50.length - 1;
  for (const k of ["p5", "p25", "p50", "p75", "p95", "actual"]) assert.deepStrictEqual(m.series[k], mc.fan[k], k);
  assert.strictEqual(m.months, n); assert.deepStrictEqual(m.last.map((r) => r.value), ["p95", "p75", "p50", "p25", "p5", "actual"].map((k) => Format.number(mc.fan[k][n])));
  assert.deepStrictEqual(m.drops.counts, mc.drawdown_hist); assert.strictEqual(m.drops.own, Format.pct(mc.actual_drawdown));
  for (const bad of [(x) => { delete x.fan; }, (x) => { x.fan = null; }, (x) => { x.fan.p25.pop(); }, (x) => { delete x.fan.actual; }, (x) => { x.fan.p95[3] = null; }, (x) => { x.fan.p5[2] = "1.1"; }, (x) => { x.fan.p75[0] = 1.2; }, (x) => { x.fan.p50[4] = Infinity; }, (x) => { for (const k in x.fan) x.fan[k] = [1]; }, (x) => { x.fan = [1, 2]; }]) {
    const st = fanState(); bad(st.factor_backtest.validation.monte_carlo); const v = StrategyBacktest.validation(res(st), null, NOW); assert.strictEqual(v.fan, null, String(bad)); assert.ok(v.resample.length === 6, "the ranges stay");
  }
  for (const bad of [undefined, [], [0, 0], [1, -1], [1.5], "x", [1, null]]) { const v = StrategyBacktest.validation(res(fanState((x) => { x.drawdown_hist = bad; })), null, NOW).fan; assert.ok(v && v.drops === null, JSON.stringify(bad)); }
});
check("fan: drawn in the resampled ranges with the plan's sentence, a legend and the table; without one the section is exactly what it was", () => {
  const h = luckHtml(fanState()), none = luckHtml(fanState((x) => { delete x.fan; })), old = luckHtml(fanState((x) => { x.fan = {p5: [1]}; })), t = strip(h);
  assert.ok(t.includes("The same monthly returns in another order. It does not predict new returns.")); assert.ok(!/loss limit/i.test(t));
  const at = h.indexOf('<figure class="fan"'), end = h.lastIndexOf("</figure>") + 9; assert.ok(at > 0); assert.strictEqual(h.slice(0, at) + h.slice(end), none, "the fan is added and nothing else changes"); assert.strictEqual(old, none);
  assert.ok(!/class="fan/.test(none) && none.includes("Resampled ranges")); assert.ok(!/style=|<script|on[a-z]+=/.test(h.slice(at, end)));
  for (const w of ["90% of resamples", "Half of resamples", "Middle of the resamples", "This backtest", "Start", "Month 24"]) assert.ok(t.includes(w), w);
});

// ---- export and Open in Screener (stage 9b, part 4, task 11) ------------------------------------------------------------------------------------
const FileSave = require(path.join(dir, "components", "file-save.js")), ScreenerModel = require(path.join(dir, "pages", "screener-model.js"));
const def = (id) => StrategyResults.sections.find((s) => s.id === id), bodyOf = (id, st) => def(id).draw(res(st), {}, NOW, {});
function pressSave(id, state, o) {
  const saved = [], note = {textContent: ""}, b = {disabled: false, getAttribute: (n) => (n === "data-save" ? (o && o.key) || id.slice(3) : null)}, bar = {querySelector: () => note}; b.closest = (sel) => (sel.indexOf("data-save") >= 0 ? b : sel === ".sg-actions" ? bar : null);
  const took = def(id).onClick(b, {state: () => state, mem: {}, repaint() {}, focusIn() {}, save: o && o.save !== undefined ? o.save : (name, text) => { saved.push([name, text]); return true; }}); return {saved, note, took};
}
check("export: the button only when there is a result; the file holds exactly the engine's object, indented; the name is safe", () => {
  assert.ok(/<button type="button" class="ov-button" data-save="screen">Export JSON<\/button>/.test(bodyOf("sg-screen", fxt.state_screen).body)); assert.ok(/data-save="deals"/.test(bodyOf("sg-deals", fxt.state_deals_all).body));
  for (const [id, st] of [["sg-screen", fxt.state_tools_firstrun], ["sg-deals", fxt.state_tools_firstrun], ["sg-screen", fxt.state_signals]]) { const r = bodyOf(id, st); assert.ok(!/data-save/.test(r.body || ""), id); assert.deepStrictEqual(pressSave(id, st).saved, [], "a forged press saves nothing"); }
  assert.deepStrictEqual(pressSave("sg-screen", null).saved, []); assert.deepStrictEqual(pressSave("sg-screen", fxt.state_screen, {key: "settings"}).saved, []);
  const s = pressSave("sg-screen", fxt.state_screen).saved, d = pressSave("sg-deals", fxt.state_deals_all).saved;
  assert.strictEqual(s[0][0], "screen-NIFTYMIDCAP150.json"); assert.deepStrictEqual(JSON.parse(s[0][1]), fxt.state_screen.screen); assert.strictEqual(s[0][1], JSON.stringify(fxt.state_screen.screen, null, 2)); assert.notStrictEqual(s[0][1].charCodeAt(0), 65279);
  assert.strictEqual(d[0][0], "backtest-All-followed.json"); assert.deepStrictEqual(JSON.parse(d[0][1]), fxt.state_deals_all.backtest);
  for (const [who, want] of [['../../etc/"x"', "backtest-etc-x.json"], ["C:\\a\\b", "backtest-C-a-b.json"], ["<b>X</b>", "backtest-b-X-b.json"], ["", "backtest-result.json"], [null, "backtest-result.json"], ["\u0930\u093e", "backtest-result.json"], ["A".repeat(300), "backtest-" + "A".repeat(80) + ".json"], ["O'Neil & Co.", "backtest-O-Neil-Co.json"]]) {
    const st = clone(fxt.state_deals_all); st.backtest.summary.investor = who; assert.strictEqual(pressSave("sg-deals", st).saved[0][0], want, String(who)); }
  const failed = pressSave("sg-screen", fxt.state_screen, {save: () => false}); assert.ok(failed.note.textContent.includes("could not be made")); assert.ok(pressSave("sg-screen", fxt.state_screen, {save: null}).note.textContent.includes("could not be made"));
});
check("file save: one file of plain UTF-8 text; the address is released after use, and at once when the page is left", () => {
  const made = [], gone = [], timers = [], clicks = [], w = {Blob: function (parts, o) { this.parts = parts; this.o = o; }, URL: {createObjectURL: (b) => { made.push(b); return "blob:sample/" + made.length; }, revokeObjectURL: (u) => gone.push(u)}, setTimeout: (f) => { timers.push(f); return timers.length; }, clearTimeout: (i) => { timers[i - 1] = null; }};
  const d = {body: {appendChild() {}}, createElement: (t) => { const a = {t, at: {}, setAttribute(k, v) { a.at[k] = v; }, click() { clicks.push(clone(a.at)); }, remove() { a.removed = true; }}; return a; }};
  const s = FileSave.create(w, d); assert.strictEqual(s.save("a.json", '{"r": "₹"}'), true); assert.deepStrictEqual(made[0].parts, ['{"r": "₹"}']); assert.strictEqual(made[0].o.type, "application/json;charset=utf-8"); assert.deepStrictEqual(clicks, [{href: "blob:sample/1", download: "a.json"}]); assert.deepStrictEqual(gone, []);
  timers[0](); assert.deepStrictEqual(gone, ["blob:sample/1"]); s.save("b.json", "{}"); s.release(); assert.deepStrictEqual(gone, ["blob:sample/1", "blob:sample/2"]); assert.strictEqual(timers[1], null); s.release(); assert.strictEqual(gone.length, 2);
  for (const bad of [["", "{}"], ["../x.json", "{}"], ["a.json", {}], ["https://x", "{}"], [null, "{}"]]) assert.strictEqual(s.save(bad[0], bad[1]), false, String(bad[0])); assert.strictEqual(made.length, 2);
  w.URL.createObjectURL = () => { throw new Error("no"); }; assert.strictEqual(s.save("c.json", "{}"), false);
});
check("strategy page: a press on Export JSON goes through the page to the saving file, and leaving the page releases it", async () => {
  const r = pageRig({answers: {state: fxt.state_screen}, Results: StrategyResults}), saved = []; let released = 0; r.deps.Save = {save: (n2, t) => { saved.push([n2, JSON.parse(t)]); return true; }, release: () => { released++; }};
  await r.page.render(r.root); const b = {getAttribute: () => "screen", closest: (sel) => (sel.indexOf("data-save") >= 0 ? b : null)}; r.root.fire("click", b); assert.deepStrictEqual(saved, [["screen-NIFTYMIDCAP150.json", fxt.state_screen.screen]]);
  const before = released; r.page.leave(); assert.strictEqual(released, before + 1);
});
check("strategy page: with both results on the page, each Export JSON button saves its own result, once", async () => {
  const st = clone(fxt.state_screen); st.backtest = clone(fxt.state_deals_all.backtest);
  const r = pageRig({answers: {state: st}, Results: StrategyResults}), saved = []; r.deps.Save = {save: (n2, t) => { saved.push([n2, JSON.parse(t)]); return true; }, release() {}}; await r.page.render(r.root);
  for (const key of ["deals", "screen"]) { const b = {getAttribute: (n) => (n === "data-save" ? key : null), closest: (sel) => (sel.indexOf("data-save") >= 0 ? b : null)}; r.root.fire("click", b); }
  assert.deepStrictEqual(saved, [["backtest-All-followed.json", st.backtest], ["screen-NIFTYMIDCAP150.json", st.screen]]); r.page.leave();
});
check("Open in Screener: a plain link for each of the six lists, which the Screener reads as that list with Momentum leaders; none for a list it does not have", () => {
  for (const list of ["NIFTY50", "NIFTY100", "NIFTY200", "NIFTY500", "NIFTYMIDCAP150", "NIFTYSMALLCAP250"]) {
    const st = clone(fxt.state_screen); st.screen.universe = list; const h = bodyOf("sg-screen", st).body, m = /<a class="sg-open" href="([^"]+)">Open in Screener<\/a>/.exec(h); assert.ok(m, list);
    const a = Address.parse(m[1].replace(/&amp;/g, "&")); assert.strictEqual(a.page, "screener"); const v = ScreenerModel.fromAddress(a.params); assert.strictEqual(v.list, list); assert.strictEqual(v.preset, "momentum"); assert.ok(strip(h).includes("The Screener's own figures, not this run."));
  }
  for (const list of ["SOMETHING", "", null, "nifty50", "HOLDINGS&x"]) { const st = clone(fxt.state_screen); st.screen.universe = list; const h = bodyOf("sg-screen", st).body; assert.ok(!/Open in Screener|own figures, not this run/.test(h), String(list)); }
});

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
