// The Run buttons of the Strategy lab (stage 9c), the pure part: what each of the four research tools asks for, the limits of each choice, the words of the one confirmation, and what the
// engine's own lists say about a run that was started here. No drawing, no request, no clock of its own. It proposes nothing: the starting choices are the ones the dashboard has always had.
//   TOOLS[kind]                      -> {kind, slot, name, resultKey, fields: [{id, type: "list"|"whole"|"number"|"tick"|"text"|"who", label, ...}]}
//   defaults(kind)                   -> {<field id>: text or true/false}: what the controls hold at first (everything typed is kept as text)
//   check(kind, values)              -> {ok: true, choices} (exactly the keys the service sends) or {ok: false, errors: {<field id>: sentence}}
//   confirm(kind, choices, raw, now) -> {title, body, rows, confirmLabel} for the confirmation dialog
//   running(raw, kind)               -> null | {startedAt}      this kind, in the engine's list of running jobs
//   anyRunning(raw)                  -> true while one of the four is running
//   ending(raw, run)                 -> null (still running) | {how: "done"|"failed"|"lost"|"unknown", text}   for run {kind, id, startedAt}
//   followed(raw)                    -> the names the engine follows, as it gives them
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;

  var LISTS = [["NIFTY50", "Nifty 50"], ["NIFTY100", "Nifty 100"], ["NIFTY200", "Nifty 200"], ["NIFTY500", "Nifty 500"], ["NIFTYMIDCAP150", "Nifty Midcap 150"], ["NIFTYSMALLCAP250", "Nifty Smallcap 250"]];
  var ALL = "all followed", OTHER = "other";
  function years(list) { return list.map(function (n) { return [String(n), n + " years"]; }); }
  var TOOLS = {
    factor_backtest: {kind: "factor_backtest", slot: "sg-factor", name: "Portfolio backtest", resultKey: "factor_backtest", fields: [
      {id: "universe", type: "list", label: "Index list", options: LISTS, def: "NIFTY200"},
      {id: "years", type: "list", label: "Years", options: years([2, 4, 5, 9]), def: "5"},
      {id: "top", type: "whole", label: "Stocks to hold", lo: 3, hi: 50, def: "20"}]},
    signal_lab: {kind: "signal_lab", slot: "sg-signals", name: "Signal lab", resultKey: "signal_lab", fields: [
      {id: "universe", type: "list", label: "Index list", options: LISTS, def: "NIFTY50"},
      {id: "years", type: "list", label: "Years", options: years([3, 5, 9]), def: "5"}]},
    screen: {kind: "screen", slot: "sg-screen", name: "Factor screen", resultKey: "screen", fields: [
      {id: "universe", type: "list", label: "Index list", options: LISTS, def: "NIFTY200"},
      {id: "top", type: "whole", label: "Stocks to show", lo: 5, hi: 100, def: "20"},
      {id: "quality", type: "tick", label: "Add quality", def: false},
      {id: "value", type: "tick", label: "Add value", def: false}]},
    backtest: {kind: "backtest", slot: "sg-deals", name: "Investor deals backtest", resultKey: "backtest", fields: [
      {id: "who", type: "who", label: "Investor", def: ALL},
      {id: "other", type: "text", label: "Investor's name", max: 80, def: ""},
      {id: "days", type: "whole", label: "Days back", lo: 30, hi: 1500, def: "365"},
      {id: "horizons", type: "text", label: "Days held after a deal", hint: "Up to five whole numbers from 1 to 250, with commas.", max: 40, def: "5, 20, 60"},
      {id: "cost_bps", type: "number", label: "Cost of a buy and a sale (bps)", hint: "100 bps is 1%.", lo: 0, hi: 500, def: "50"}]}
  };
  var KINDS = ["factor_backtest", "signal_lab", "screen", "backtest"];

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function words(v) { return typeof v === "string" && v.trim() !== "" ? v.trim() : null; }
  function tool(kind) { return typeof kind === "string" && has(TOOLS, kind) ? TOOLS[kind] : null; }
  function labelOf(options, key) { for (var i = 0; i < options.length; i++) if (options[i][0] === key) return options[i][1]; return key; }

  function defaults(kind) { var o = {}; TOOLS[kind].fields.forEach(function (f) { o[f.id] = f.def; }); return o; }

  // a whole number as a person types it: digits only, so "1e2", "20.5", "+5" and "" are not numbers here
  function whole(v) { var s = typeof v === "string" ? v.trim() : ""; return /^[0-9]{1,6}$/.test(s) ? Number(s) : null; }
  function decimal(v) { var s = typeof v === "string" ? v.trim() : ""; return /^[0-9]{1,6}(\.[0-9]{1,4})?$/.test(s) ? Number(s) : null; }
  // "60, 5 ,20" -> "5,20,60": in order and each once; null when it is not one to five whole numbers from 1 to 250
  function horizons(v) {
    var s = typeof v === "string" ? v.trim() : "";
    if (!/^[0-9]{1,3}(\s*,\s*[0-9]{1,3})*$/.test(s)) return null;
    var list = s.split(",").map(function (x) { return Number(x.trim()); }).sort(function (a, b) { return a - b; });
    list = list.filter(function (n, i) { return i === 0 || n !== list[i - 1]; });
    return list.length <= 5 && list[0] >= 1 && list[list.length - 1] <= 250 ? list.join(",") : null;
  }

  function check(kind, values) {
    var t = tool(kind), v = isObj(values) ? values : {}, errors = {}, out = {};
    if (!t) return {ok: false, errors: {}};
    t.fields.forEach(function (f) {
      var x = v[f.id], n;
      if (f.type === "tick") out[f.id] = x === true;
      else if (f.type === "list") {
        if (f.options.some(function (o) { return o[0] === x; })) out[f.id] = f.id === "years" ? Number(x) : x; else errors[f.id] = "Choose one from the list.";
      }
      else if (f.type === "whole") { n = whole(x); if (n === null || n < f.lo || n > f.hi) errors[f.id] = "Type a whole number from " + f.lo + " to " + f.hi + "."; else out[f.id] = n; }
      else if (f.type === "number") { n = decimal(x); if (n === null || n < f.lo || n > f.hi) errors[f.id] = "Type a number from " + f.lo + " to " + f.hi + "."; else out[f.id] = n; }
    });
    if (kind === "signal_lab") out.horizons = "5,20,60";
    if (kind === "backtest") {
      var h = horizons(v.horizons), who = v.who === OTHER ? words(v.other) : words(v.who);
      if (h === null) errors.horizons = "Type up to five whole numbers from 1 to 250, with commas."; else out.horizons = h;
      if (who === null) errors[v.who === OTHER ? "other" : "who"] = v.who === OTHER ? "Type the investor's name." : "Choose an investor.";
      else if (who.length > 80) errors[v.who === OTHER ? "other" : "who"] = "Use 80 characters or fewer.";
      else if (v.who === OTHER && /[,\u0000-\u001f\u007f]/.test(who)) errors.other = "Type one name, with no comma.";
      else out.investor = who;
    }
    if (Object.keys(errors).length) return {ok: false, errors: errors};
    return {ok: true, choices: kind === "backtest" ? {investor: out.investor, days: out.days, horizons: out.horizons, cost_bps: out.cost_bps} : out};
  }

  function resultAt(raw, kind) { var t = tool(kind), r = t && isObj(raw) ? raw[t.resultKey] : null; return isObj(r) && F.toMs(r.at) !== null ? r.at : null; }

  function confirm(kind, c, raw, now) {
    var t = tool(kind), rows = [], at = resultAt(raw, kind);
    if (c.investor !== undefined) rows.push({label: "Investor", value: c.investor === ALL ? "All followed investors" : c.investor});
    if (c.universe !== undefined) rows.push({label: "Index list", value: labelOf(LISTS, c.universe)});
    if (c.years !== undefined) rows.push({label: "Years", value: String(c.years)});
    if (c.top !== undefined) rows.push({label: kind === "screen" ? "Stocks to show" : "Stocks to hold", value: String(c.top)});
    if (kind === "screen") rows.push({label: "Added factors", value: c.quality && c.value ? "Quality and value" : c.quality ? "Quality" : c.value ? "Value" : "None"});
    if (c.days !== undefined) rows.push({label: "Days back", value: String(c.days)});
    if (c.horizons !== undefined) rows.push({label: kind === "backtest" ? "Days held after a deal" : "Days ahead", value: c.horizons.split(",").join(", ")});
    if (c.cost_bps !== undefined) rows.push({label: "Cost of a buy and a sale", value: c.cost_bps + " bps"});
    rows.push({label: "Last result", value: at === null ? "None yet" : "From " + F.ist(at, now) + ", will be replaced"});
    return {title: "Run the " + t.name.toLowerCase() + "?", rows: rows, confirmLabel: "Run",
      body: "This reads prices from outside sources and can take several minutes. It places no order. A replay cannot be created or stepped until it ends." +
        (kind === "factor_backtest" ? " Each extra try makes a lucky result more likely." : "")};
  }

  function list(raw, key) { return isObj(raw) && Array.isArray(raw[key]) ? raw[key].filter(isObj) : []; }
  function running(raw, kind) { var j = list(raw, "running_jobs").filter(function (x) { return x.kind === kind; })[0]; return j ? {startedAt: j.started_at} : null; }
  function anyRunning(raw) { return KINDS.some(function (k) { return running(raw, k) !== null; }); }

  // How a run that was started here ended. A run is its number and its start time together: numbers begin again at 1 after a restart.
  function ending(raw, run) {
    var t = tool(run.kind);
    function same(j) { return j.id === run.id && j.started_at === run.startedAt; }
    if (list(raw, "running_jobs").some(same)) return null;
    var jobs = list(raw, "jobs"), mine = jobs.filter(same)[0];
    if (mine && mine.ok === true) return {how: "done", text: t.name + ": finished. The new result is on the page."};
    if (mine && mine.ok === false) return {how: "failed", text: t.name + ": the run failed. " + (words(mine.message) || "The engine gave no reason.")};
    if (mine) return null;   // listed, with no end yet
    var at = F.toMs(resultAt(raw, run.kind)), began = F.toMs(run.startedAt);
    if (at !== null && began !== null && at >= began) return {how: "done", text: t.name + ": finished. The new result is on the page."};
    // the engine keeps its last five jobs: five newer ones mean that this run left the list, and anything else that the list began again
    if (jobs.length >= 5 && jobs.every(function (j) { return j.id > run.id; })) return {how: "unknown", text: t.name + ": the run is no longer in the engine's list and left no result."};
    return {how: "lost", text: t.name + ": the dashboard restarted, so this run was lost."};
  }

  function followed(raw) {
    var s = isObj(raw) && isObj(raw.settings) ? raw.settings.investors : null, seen = {};
    return (Array.isArray(s) ? s : []).filter(function (n) { var w = words(n); if (w === null || w !== n || n.length > 80 || n === OTHER || n === ALL || has(seen, n)) return false; seen[n] = true; return true; });
  }

  var api = {TOOLS: TOOLS, KINDS: KINDS, ALL: ALL, OTHER: OTHER, defaults: defaults, check: check, confirm: confirm, resultAt: resultAt, running: running, anyRunning: anyRunning, ending: ending, followed: followed};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.StrategyRunModel = api; }
})();
