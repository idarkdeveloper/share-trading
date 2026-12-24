// The Strategy lab's view model, part 1: the research words, the "running now / last run failed" lines, the friction gate, the settings in force and the six
// paper accounts. Pure: it picks, counts and formats; it never adds, subtracts, multiplies or derives a figure. Every figure shown is a field the engine
// supplied, passed through Format. A missing or non-finite value reads Not available. Engine text is kept as given; every render escapes it.
//   research(word, family)                 -> {word, text, tone}        the fixed map of the engine's research words to Passed / Failed / Incomplete / Not evaluated
//   level(status)                           -> {word, text, tone}        a friction check's own level as a plain word (OK, Warning, Not applicable yet): a check is not a research verdict
//   jobLine(state, kind, resultAt, now)    -> null | {kind, text}       "Running now ..." or "The last run failed at ..."
//   friction(stateResult, now)             -> {state, message?, gate, checks, rebalances, figures, since}
//   params(stateResult, paperResult)       -> {rows, notes}             the settings in force, read-only, each with where it is set
//   accounts(paperResult, chosen)          -> {state, message?, universe, note, rows, chosen, chart, all, holdings}   (all: {title, lines, without}, every started account's own values, or null under two lines)
// stateResult and paperResult are Loader results ({ok, data} or {ok: false, status, message}). `now` is the page's clock in ms (what Format.ist is given).
// Units (engine facts 10 to 13): every return, gap, drawdown, weight, share and rule floor is a FRACTION (0.25 is 25 percent); `value`, `capital`, `charges_paid`
// are rupees; the cost examples and slippage are basis points; `turnover` and `active_share` are fractions.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;

  var NA = F.NA, ERROR_TEXT = "Could not load this. Try again.";
  var EMPTY_FRICTION = "The forward test has not started. The server starts it on its first run after the close.";
  var ACCOUNTS_NOTE = "Practice money, run by the server after each close. Never a real order. The Nifty 50 and cash lines are context only, not a pass or fail rule.";
  var MONTH = F.MONTHS;
  var KINDS = ["backtest", "screen", "factor_backtest", "signal_lab"];

  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : null; }
  function dataOf(r) { return isObj(r) && r.ok === true && isObj(r.data) ? r.data : null; }
  function shown(v) { return F.shown(v); }

  // ---- the research words: one fixed map and nothing else -------------------------------------------------------------------------
  var MAP = {
    validation: {"likely skill": "Passed", "could be luck": "Incomplete", "no edge": "Failed"},
    signal: {"predictive": "Passed", "could be luck": "Incomplete", "too small to trade": "Failed", "reversed": "Failed", "no edge": "Failed", "not enough data": "Not evaluated"},
    gate: {"clear": "Passed", "tripped": "Failed", "not armed": "Incomplete"}
  };
  var TONE = {"Passed": "profit", "Failed": "loss", "Incomplete": "warning", "Not evaluated": "none"};

  function research(word, family) {
    var table = typeof family === "string" && has(MAP, family) ? MAP[family] : null;
    var w = typeof word === "string" && table && has(table, word) ? table[word] : null;
    if (w === null) return {word: "Not evaluated", text: "Not evaluated: " + (text(word) || NA), tone: "none"};
    return {word: w, text: w + ": " + word, tone: TONE[w]};
  }

  // A friction check is the engine's own level against its own target (forward_telemetry._check: ok, warn or n/a), not a research verdict, so it is shown as
  // that plain word and never as Passed or Failed (2026-12-16 decision). An unknown level shows the engine's word with no tone.
  var LEVELS = {"ok": ["OK", "profit"], "warn": ["Warning", "warning"], "n/a": ["Not applicable yet", "none"]};
  function level(status) {
    if (typeof status === "string" && has(LEVELS, status)) return {word: LEVELS[status][0], text: LEVELS[status][0], tone: LEVELS[status][1]};
    var w = text(status) || NA;
    return {word: w, text: w, tone: "none"};
  }

  // ---- "running now" and "the last run failed" -----------------------------------------------------------------------------------
  function jobLine(state, kind, resultAt, now) {
    if (!isObj(state) || KINDS.indexOf(kind) < 0) return null;
    var running = Array.isArray(state.running_jobs) ? state.running_jobs : [];
    for (var i = 0; i < running.length; i++) {
      var j = running[i];
      if (isObj(j) && j.kind === kind) {
        var msg = text(j.message), prog = msg || "no progress line yet";
        if (F.toMs(resultAt) !== null) return {kind: "running", text: "The result below is from the run at " + F.ist(resultAt, now) + "; a new run started " + F.ist(j.started_at, now) + ": " + prog + "."};
        return {kind: "running", text: "Running now, started " + F.ist(j.started_at, now) + ": " + prog};
      }
    }
    var jobs = Array.isArray(state.jobs) ? state.jobs : [], last = null;
    for (var k = 0; k < jobs.length; k++) if (isObj(jobs[k]) && jobs[k].kind === kind) last = jobs[k];   // the list is oldest first: the last one of the kind is the newest
    if (!last || last.ok !== false) return null;
    var at = F.toMs(last.finished_at), was = F.toMs(resultAt);
    if (at !== null && was !== null && at <= was) return null;   // a failure older than the result on screen is not news; one whose time is not known is still shown
    return {kind: "failed", text: "The last run failed at " + F.ist(last.finished_at, now) + ": " + (text(last.message) || "no message")};
  }

  // An empty result slot (nothing run since the engine started) still says what the engine's job list says: a first run in progress, or a first run that failed.
  // Running: the slot says the result will appear here (it must not invite a second start); failed: the engine's own failure line, above the usual empty sentence.
  var WHEN_DONE = "Its result appears here when it finishes.";
  function emptyState(raw, kind, message, now) {
    var job = jobLine(raw, kind, null, now);
    if (!job) return {state: "empty", message: message};
    return {state: "empty", message: job.kind === "running" ? WHEN_DONE : message, job: job};
  }

  // ---- the friction gate -----------------------------------------------------------------------------------------------------------
  var day = F.day;   // null for anything that is not a real day
  function dayOr(v) { return day(v) || NA; }
  function monthOf(v) {   // "2026-12" as the engine writes last_rebalance
    var m = typeof v === "string" ? /^(\d{4})-(\d{2})$/.exec(v) : null;
    return m && +m[2] >= 1 && +m[2] <= 12 ? MONTH[+m[2] - 1] + " " + m[1] : NA;
  }
  function count(v) { return isNum(v) && v >= 0 && Math.floor(v) === v ? F.number(v) : NA; }

  function friction(stateResult, now) {
    var d = dataOf(stateResult);
    if (!d || !has(d, "forward")) return {state: "error", message: ERROR_TEXT};
    var f = d.forward;
    if (f === null || f === undefined) return {state: "empty", message: EMPTY_FRICTION};
    if (!isObj(f)) return {state: "error", message: ERROR_TEXT};
    var empty = {checks: [], rebalances: [], figures: [], since: null};
    if (has(f, "error") && !has(f, "telemetry")) {
      return Object.assign({state: "ready", gate: {verdict: {word: "Not evaluated", text: "Not evaluated: the forward account is unreadable", tone: "none"}, text: "The forward account could not be read: " + (text(f.error) || NA)}}, empty);
    }
    var t = isObj(f.telemetry) ? f.telemetry : null, g = t && isObj(t.gate) ? t.gate : null;
    var word = g === null ? null : g.tripped === true ? "tripped" : g.armed === true ? "clear" : "not armed";
    var gate = {verdict: research(word, "gate"), text: g === null ? NA : (text(g.text) || NA)};
    var checks = t && Array.isArray(t.checks) ? t.checks.filter(isObj).map(function (c) {
      return {name: text(c.name) || NA, target: text(c.target) || NA, level: level(c.status), text: text(c.text) || NA};
    }) : [];
    var rebalances = t && Array.isArray(t.per_rebalance) ? t.per_rebalance.filter(isObj).map(function (r) {
      return {date: dayOr(r.date), kind: r.build === true ? "Built" : "Monthly", turnover: F.pct(r.turnover), charges: F.inr(r.charges), activeShare: F.pct(r.active_share)};
    }) : [];
    var fund = text(f.benchmark) || "the fund";
    var ret = F.signed(f.strategy_return, "pct"), bench = F.signed(f.benchmark_return, "pct"), gap = F.signed(f.gap, "pct");
    var figures = [
      {label: "Return since the start", value: ret.text, tone: ret.tone},
      {label: "Return of " + fund, value: bench.text, tone: bench.tone},
      {label: "Gap to " + fund, value: gap.text, tone: gap.tone},
      {label: "Charges paid", value: F.inr(f.charges_paid), tone: "none"},
      {label: "Days recorded", value: count(f.days), tone: "none"},
      {label: "Monthly rebalances", value: t ? count(t.rebalances_after_start) : NA, tone: "none"}   // the engine's own count of monthly rebalances after the build, the one the gate sentence uses
    ];
    return {state: "ready", gate: gate, checks: checks, rebalances: rebalances, figures: figures, since: day(f.started), lastRebalance: monthOf(f.last_rebalance)};
  }

  // ---- the settings in force (read-only) -----------------------------------------------------------------------------------------
  var NOTES = {settings: "Change this on the Settings page.", server: "Set in the server's settings file, not on the dashboard.", code: "Fixed in the engine's code.",
    account: "Taken from Practice starting cash when the account started; a later change does not alter it."};
  function onOff(v) { return v === true ? "On" : v === false ? "Off" : NA; }
  function bps(v) { return isNum(v) ? F.number(v) + " bps" : NA; }
  function plain(v) { return text(v) || (isNum(v) ? F.number(v) : NA); }

  function params(stateResult, paperResult) {
    var s = dataOf(stateResult) || {}, p = dataOf(paperResult) || {};
    var f = isObj(s.forward) && !has(s.forward, "error") ? s.forward : {}, rules = isObj(f.rules) ? f.rules : null, set = isObj(s.settings) ? s.settings : {}, costs = isObj(s.costs) ? s.costs : {};
    var ex = isObj(costs.examples) ? costs.examples : {};
    var rows = [];
    function row(label, value, where) { rows.push({label: label, value: value, where: where}); }
    // The page can only read these from the forward account's own file (no route states the engine's rules without it): before the account exists they are not "Not available" but
    // shown once it has started. Money per paper account is the exception: the engine holds the value regardless (every account starts with Practice starting cash).
    var early = has(s, "forward") && s.forward === null, ONCE = "Shown once the forward test has started";
    function fw(v) { return early ? ONCE : v; }
    row("Forward test universe", isObj(paperResult) && paperResult.ok === false ? "Could not be read (the paper accounts read failed)" : plain(p.universe), "server");   // the universe comes with the paper accounts read: say so when that read failed
    row("Stocks held", fw(count(f.top)), "code");
    row("Rank buffer and tax-aware floor", fw(rules && isNum(rules.buffer) && isNum(rules.tax_aware_floor) ? F.number(rules.buffer) + " and " + F.number(rules.tax_aware_floor) : NA), "code");
    row("Disaster floor", fw(rules ? F.pct(rules.floor) : NA), "code");
    row("Rules since", fw(rules ? dayOr(rules.since) : NA), "code");
    row("Compared with", fw(plain(f.benchmark)), "code");
    // forward.run records the day the screen first reported each filter as applied at a rebalance of this account (forward.py ~273 to 280); until then the field is empty
    var read = isObj(s.forward) && !has(s.forward, "error");
    function since(v) { return early ? ONCE : read && (v === null || v === undefined) ? "Not applied yet" : dayOr(v); }
    row("Money per paper account", early ? (isNum(set.paper_starting_cash) ? F.inr(set.paper_starting_cash) + " when it starts" : NA) : F.inr(f.capital), "account");
    row("Price-band filter since", since(f.band_filter_since), "code");
    row("Indian filters since", since(f.indian_filters_since), "code");
    row("Practice starting cash, and the portfolio backtest's starting money", F.inr(set.paper_starting_cash), "settings");
    row("Price-band filter", onOff(set.price_band_filter), "settings");
    row("ASM and GSM filter", onOff(set.asm_gsm_filter), "settings");
    row("Results-blackout filter", onOff(set.results_blackout_filter), "settings");
    row("Pledge filter", onOff(set.pledge_filter), "settings");
    if (costs.model === "flat") row("Trading cost a round trip", bps(costs.round_trip_bps), "code");
    else [["10000", "₹10,000"], ["25000", "₹25,000"], ["100000", "₹1,00,000"]].forEach(function (e) { row("Trading cost for " + e[1] + " a round trip", has(ex, e[0]) ? bps(ex[e[0]]) : NA, "code"); });
    row("Slippage a side", bps(costs.slippage_bps_one_way), "code");
    return {rows: rows, notes: {settings: NOTES.settings, server: NOTES.server, code: NOTES.code, account: NOTES.account}};
  }

  // ---- the six paper accounts ----------------------------------------------------------------------------------------------------
  function refGap(refs, key) {
    var r = Array.isArray(refs) ? refs.filter(function (x) { return isObj(x) && x.key === key; })[0] : null;
    return r ? F.signed(r.gap, "pct").text : NA;
  }

  function accountRow(a) {
    var err = text(a.error), started = a.started === true;
    var status = err ? "Unreadable" : started ? "Started" : "Not started";
    var ret = F.signed(a.strategy_return, "pct"), gap = F.signed(a.gap, "pct"), br = F.signed(a.benchmark_return, "pct");
    var r = {key: text(a.key) || "", title: text(a.title) || NA, about: text(a.about) || NA, status: status};
    if (status !== "Started") { if (err) r.error = err; return r; }
    return Object.assign(r, {
      value: F.inr(a.value), ret: ret.text, retTone: ret.tone, gap: gap.text, gapTone: gap.tone,
      worst: a.strategy_max_drawdown === 0 ? "None yet" : F.pct(a.strategy_max_drawdown),
      benchmark: text(a.benchmark) || NA, benchmarkRet: br.text, nifty: refGap(a.refs, "nifty50"), cash: refGap(a.refs, "cash"),
      charges: F.inr(a.charges_paid), rebalances: count(a.rebalances), since: dayOr(a.since), days: count(a.days)
    });
  }

  function points(list, key) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (p) { if (isObj(p) && isNum(p[key]) && typeof p.date === "string") out.push({t: p.date, v: p[key]}); });
    return out;
  }

  function accounts(paperResult, chosen) {
    var d = dataOf(paperResult);
    if (!d || !Array.isArray(d.accounts)) return {state: "error", message: ERROR_TEXT};
    var raw = d.accounts.filter(isObj), rows = raw.map(accountRow);
    var universe = text(d.universe) || NA;
    if (!rows.length) return {state: "empty", message: "The engine lists no paper accounts.", universe: universe, note: ACCOUNTS_NOTE, rows: [], chosen: null, chart: null, all: null, holdings: []};
    var started = rows.filter(function (r) { return r.status === "Started"; });
    var pick = typeof chosen === "string" ? started.filter(function (r) { return r.key === chosen; })[0] : null;
    var key = pick ? pick.key : started.length ? started[0].key : null;
    var acct = key === null ? null : raw.filter(function (a) { return a.key === key; })[0];
    var pts = acct ? points(acct.history, "equity") : [], cmp = acct ? points(acct.history, "bench") : [];
    var chart = acct && pts.length ? {title: (text(acct.title) || "Paper account") + ": value in rupees", points: pts, compare: cmp, compareLabel: (text(acct.benchmark) || "the fund") + " held instead"} : null;
    // one line for each account that has stored values, in the engine's order; the others are named, so a missing line is never a puzzle
    var lines = [], without = [];
    rows.forEach(function (r, i) {
      var p = r.status === "Started" ? points(raw[i].history, "equity") : [];
      if (p.length) lines.push({label: r.title, points: p}); else without.push(r.title + (r.status === "Started" ? " (no values yet)" : r.status === "Unreadable" ? " (could not be read)" : " (not started)"));
    });
    var all = lines.length > 1 ? {title: "All the paper accounts together: value in rupees", lines: lines, without: without} : null;
    var holdings = acct && Array.isArray(acct.holdings) ? acct.holdings.filter(isObj).map(function (h) {
      return {symbol: text(h.symbol) || NA, qty: F.number(h.qty), value: F.inr(h.value), weight: F.pct(h.weight)};
    }) : [];
    var out = {state: "ready", universe: universe, note: ACCOUNTS_NOTE, rows: rows, chosen: key, chart: chart, all: all, holdings: holdings};
    if (!started.length) out.message = "None of the six has started yet. The server starts each on its first run after a close.";
    return out;
  }

  var api = {research: research, level: level, jobLine: jobLine, emptyState: emptyState, friction: friction, params: params, accounts: accounts, MAP: MAP, NOTES: NOTES, ERROR_TEXT: ERROR_TEXT};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.StrategyModel = api; }
})();
