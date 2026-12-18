// The Replay page's look-up, position size, trade cost, the two research tools and Claude's earlier answers, view model.
// Pure: it picks, counts and formats; it never adds, subtracts, multiplies or derives a figure. Every number shown is a field the engine supplied, passed through Format; a missing or non-finite
// value reads Not available. An optional text the engine did not give is an empty string (the page renders nothing for it). Engine text (company names, announcements, Claude's words, an error) is
// kept as given; every render escapes it. The old page's browser-made "What this means" readings are not carried over: the engine's own words (momentum summary, size basis, each tool's text) are shown.
// A result is a Loader result ({ok, data} or {ok: false, status, message}); a message is shown only when the engine gave one with an HTTP status, else the generic sentence.
//   lookup(result, newsResult|{pending}|null, dealsResult|{pending}|null) -> {state, message?, ticker, today, day, price, verdict, verdictTone, summary, chart: {title, lines}, position, news, deals}
//   size(result, {ended, day})   -> {state, message?, ticker, day, warning, rows: [{label, value}], basis, useOnOrder: null | {symbol, qty}}
//   cost(result)                 -> {state, message?, amount, rows: [{label, buy, sell}], charges, total, slippage, breakEven}
//   tools(result, {day})         -> {state, message?, items: [{kind, title, text}], empty}      only the results made on that replay day
//   answer(entry)                -> {heading, summary, calls}     one answer of Claude's, with the day it was asked on
//   claude(snapshot)             -> {ready, note, warning, blind, answers: [{heading, summary, calls: [{action, ticker, confidence, line}]}], empty}
//   askCheck(text)               -> {ok: true, ticker: null | "SAMPLE-A"} | {ok: false, message}     the Ask box: empty is no share; anything else must pass the engine's ticker rule
//   askConfirmation(snapshot, ticker|null, {sent}) -> {title, body, rows, confirmLabel}   the words of the Ask Claude confirmation: a paid call, may use hindsight, the replay day, the exact share sent (or none)
//   years(text), ticker(text), sizeCheck({ticker, risk, max}), costCheck(text) -> the engine's own rules, checked before anything is asked
// Units (engine facts 13, 16, 17): atr_pct is a fraction; prices, equity, notional, stop, charges and costs are rupees; charges_bps, total_bps and slippage_bps_one_way are basis points.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;
  var Stock = isNode ? require("./stock-model.js") : window.IDEV.StockModel;

  var NA = F.NA, ERROR_TEXT = "Could not load this. Try again.";
  var HINDSIGHT = "Claude was trained on data after most replay dates, so an answer here may use hindsight. Its replay record is shown for interest only and is never a reason to trust it with real money.";
  var TOOL_START = "Loading up to five years of prices before the replay date…";
  var TOOLS_EMPTY = "Run a tool to see how the strategies looked with the data available on the replay date.";
  var TOOLS_NOTE = "Tool results live only in the dashboard's memory: they are lost when it restarts, and each is shown only for the replay day it was run on.";
  var NEWS_PENDING = "Loading NSE announcements… the first look-up of a company takes up to half a minute.";
  var NEWS_NONE = "none in the 60 days before the replay date";
  var BAD_TICKER = "That is not a valid ticker (letters, digits, & . - only, up to 20).";
  var TICKER = /^[A-Z0-9&.\-]{1,20}$/, DAY = /^\d{4}-\d{2}-\d{2}$/;

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function optional(v) { return typeof v === "string" && F.shown(v) !== NA ? v : ""; }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : NA; }
  function realDay(v) { return typeof v === "string" && DAY.test(v) && F.day(v) !== v ? v : null; }
  function bps(v) { return isNum(v) ? F.number(v) + " bps" : NA; }
  function failure(res) {
    var own = isObj(res) && isNum(res.status) && res.status >= 400 && res.status < 600 && typeof res.message === "string" && res.message.trim() !== "" ? res.message : ERROR_TEXT;
    return {state: "error", message: own};
  }
  function data(res) { return isObj(res) && res.ok === true && isObj(res.data) ? res.data : null; }
  function words(res) { return failure(res).message; }

  // ---- the boxes ---------------------------------------------------------------------------------------------------------------
  function ticker(v) { var t = typeof v === "string" ? v.trim().toUpperCase() : ""; return TICKER.test(t) && t.charAt(0) !== "." ? t : null; }
  function years(v) {
    var t = typeof v === "string" ? v.trim() : "";
    return /^[1-5]$/.test(t) ? {ok: true, years: Number(t)} : {ok: false, message: "Years must be a whole number from 1 to 5."};
  }
  function num(v, lo, hi) { var t = typeof v === "string" ? v.trim() : ""; var n = /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN; return n >= lo && n <= hi ? n : null; }
  function sizeCheck(f) {
    f = isObj(f) ? f : {};
    var t = ticker(f.ticker), risk = num(f.risk, 0.1, 5), max = num(f.max, 1, 50);
    if (t === null) return {ok: false, message: BAD_TICKER};
    if (risk === null) return {ok: false, message: "Risk must be between 0.1 and 5 percent."};
    if (max === null) return {ok: false, message: "Maximum position must be between 1 and 50 percent."};
    return {ok: true, ticker: t, risk: risk, max: max};
  }
  function costCheck(v) {
    var n = num(v, 0, 1e10);
    return n !== null && n > 0 ? {ok: true, amount: n} : {ok: false, message: "The amount must be a number above 0."};
  }

  // ---- the look-up -------------------------------------------------------------------------------------------------------------
  function atText(v) {   // an announcement's own stamp ("2026-07-20 10:15:00", NSE's time as written): the day and the minute, not reinterpreted
    var d = typeof v === "string" ? v.slice(0, 10) : "";
    if (!realDay(d)) return NA;
    var m = /^\s*\d{4}-\d{2}-\d{2}[ T](\d{2}:\d{2})/.exec(v);
    return F.day(d) + (m ? " " + m[1] : "");
  }
  function newsOf(res) {
    if (res === null || res === undefined) return {state: "off", items: [], note: ""};
    if (isObj(res) && res.pending === true) return {state: "loading", items: [], note: NEWS_PENDING};
    var d = data(res);
    if (!d || !Array.isArray(d.announcements)) return {state: "error", items: [], note: words(res)};
    var items = d.announcements.filter(isObj).map(function (a) { return {at: atText(a.at), category: optional(a.category), text: optional(a.text), link: Stock.safeLink(a.file)}; });
    return {state: "ready", items: items, note: items.length ? "" : (optional(d.announcements_error) || NEWS_NONE)};
  }
  function dealsOf(res) {
    if (res === null || res === undefined) return {state: "off", rows: [], note: ""};
    if (isObj(res) && res.pending === true) return {state: "loading", rows: [], note: "Loading disclosed deals…"};
    var d = data(res);
    if (!d || !Array.isArray(d.deals) || typeof d.available !== "boolean") return {state: "error", rows: [], note: words(res)};
    if (d.available === false) return {state: "empty", rows: [], note: optional(d.note) || "Disclosed deals are not available for this replay."};
    var days = isNum(d.days) ? d.days : 90, errs = (Array.isArray(d.errors) ? d.errors : []).filter(function (e) { return typeof e === "string" && e.trim() !== ""; });
    var tail = errs.length ? " " + errs.join(" · ") : "";
    var rows = d.deals.filter(isObj).map(function (r) {
      return {reported: F.day(r.reported) || NA, side: r.side === "buy" ? "BUY" : r.side === "sell" ? "SELL" : "TRADE", qty: F.number(isNum(r.qty) ? r.qty : null), price: F.inr(isNum(r.price) ? r.price : null),
        value: F.inr(isNum(r.value) ? r.value : null), who: text(r.who)};
    });
    if (!rows.length) return {state: "empty", rows: [], note: "No deals in this stock were public in the " + days + " days before the replay date." + tail};
    return {state: "ready", rows: rows, note: "Public by " + (F.day(d.today) || NA) + " only: nothing reported later." + tail};
  }
  function points(history, key) {
    return history.filter(function (h) { return isObj(h) && isNum(h[key]) && typeof h.d === "string"; }).map(function (h) { return {t: h.d, v: h[key]}; });
  }
  function lookup(res, newsRes, dealsRes) {
    var d = data(res);
    if (!d || typeof d.ticker !== "string" || F.shown(d.ticker) === NA) return failure(res);
    var m = isObj(d.momentum) ? d.momentum : {}, word = typeof m.verdict === "string" && F.shown(m.verdict) !== NA ? m.verdict : "";
    var history = Array.isArray(d.history) ? d.history : [], p = isObj(d.position) ? d.position : null;
    return {state: "ready", ticker: d.ticker, today: typeof d.today === "string" ? d.today : "", day: F.day(d.today) || NA, closeDay: realDay(m.as_of), price: F.inr(isNum(d.price) ? d.price : null),
      verdict: word ? word + " momentum" : "", verdictTone: word === "strong" ? "profit" : word === "weak" ? "loss" : "none", summary: optional(d.momentum_summary),
      chart: {title: d.ticker + " price, the year before the replay date", lines: [{label: "Price", points: points(history, "c"), style: "solid"}, {label: "200-day average", points: points(history, "ma200"), style: "dashed"}]},
      position: p ? {qty: F.number(isNum(p.qty) ? p.qty : null), cost: F.inr(isNum(p.avg_entry_price) ? p.avg_entry_price : null), stop: F.inr(isNum(p.stop) ? p.stop : null)} : null,
      news: newsOf(newsRes), deals: dealsOf(dealsRes)};
  }

  // ---- position size -------------------------------------------------------------------------------------------------------------
  function size(res, opts) {
    var d = data(res);
    if (!d || !isNum(d.qty) || typeof d.ticker !== "string" || F.day(d.today) === null) return failure(res);
    opts = isObj(opts) ? opts : {};
    var day = F.day(d.today) || NA, rc = isObj(d.round_trip_cost) ? d.round_trip_cost : null, warning = optional(d.warning);
    var rows = [];
    if (optional(d.name_today)) rows.push({label: "Name today", value: d.name_today});
    rows.push({label: "Your equity", value: F.inr(isNum(d.equity) ? d.equity : null)}, {label: "Price", value: F.inr(isNum(d.price) ? d.price : null)},
      {label: "ATR(14)", value: isNum(d.atr) ? F.inr(d.atr) + (isNum(d.atr_pct) ? " (" + F.pct(d.atr_pct) + ")" : "") : NA},
      {label: "Shares", value: F.number(d.qty)}, {label: "Position", value: F.inr(isNum(d.notional) ? d.notional : null)}, {label: "Stop", value: F.inr(isNum(d.stop) ? d.stop : null)},
      {label: "Max position", value: F.inr(isNum(d.max_notional) ? d.max_notional : null)});
    if (rc) rows.push({label: "Round-trip cost", value: F.inr(isNum(rc.total) ? rc.total : null) + " (" + bps(rc.total_bps) + ")"});
    var basis = optional(d.basis) || optional(d.reason);
    var offer = opts.ended !== true && d.qty > 0 && warning === "" && ticker(d.ticker) !== null && opts.day === d.today;
    return {state: "ready", ticker: d.ticker, today: d.today, day: day, warning: warning, rows: rows, basis: (basis ? basis + " · " : "") + "as of " + day, useOnOrder: offer ? {symbol: ticker(d.ticker), qty: d.qty} : null};
  }

  // ---- trade cost ----------------------------------------------------------------------------------------------------------------
  var CHARGES = [["Brokerage", "brokerage"], ["STT", "stt"], ["Exchange", "exchange"], ["SEBI fee", "sebi"], ["Stamp duty", "stamp_duty"], ["DP charge", "dp_charge"], ["GST", "gst"]];
  function cost(res) {
    var d = data(res);
    if (!d || !isObj(d.buy) || !isObj(d.sell)) return failure(res);
    return {state: "ready", amount: F.inr(isNum(d.amount) ? d.amount : null),
      rows: CHARGES.map(function (c) { return {label: c[0], buy: F.inr(isNum(d.buy[c[1]]) ? d.buy[c[1]] : null), sell: F.inr(isNum(d.sell[c[1]]) ? d.sell[c[1]] : null)}; }),
      charges: F.inr(isNum(d.charges) ? d.charges : null) + " (" + bps(d.charges_bps) + ")", total: F.inr(isNum(d.total) ? d.total : null) + " (" + bps(d.total_bps) + ")",
      slippage: isNum(d.slippage_bps_one_way) ? "+ slippage " + F.number(d.slippage_bps_one_way) + " bps a side" : NA,
      breakEven: isNum(d.total_bps) ? "A trade must gain at least " + (d.total_bps / 100).toFixed(2) + "% just to break even." : NA};
  }

  // ---- the two research tools ------------------------------------------------------------------------------------------------------
  var TOOL_KINDS = [["signal_lab", "Signal lab"], ["factor_backtest", "Factor backtest"]];
  function tools(res, opts) {
    if (!isObj(res) || res.ok !== true || !isObj(res.data)) return failure(res);
    var day = isObj(opts) ? opts.day : null, items = [];
    TOOL_KINDS.forEach(function (k) {
      var r = res.data[k[0]];
      if (!isObj(r) || r.date !== day || typeof r.text !== "string" || r.text.trim() === "") return;   // another day's result is never shown
      items.push({kind: k[0], title: k[1] + " as of " + (F.day(r.date) || NA) + ", " + (isNum(r.years) ? F.number(r.years) : NA) + " year" + (r.years === 1 ? "" : "s"), text: r.text});
    });
    return {state: "ready", items: items, empty: items.length ? "" : TOOLS_EMPTY};
  }

  // ---- Claude's earlier answers (read-only) -----------------------------------------------------------------------------------------
  function blindLine(b) {
    if (!isObj(b)) return null;
    var run = F.day(typeof b.run_at === "string" ? b.run_at.slice(0, 10) : null) || NA;
    var few = isNum(b.noise_flips) && isNum(b.stance_flips) && b.noise_flips > b.stance_flips;
    var flips = few ? "fewer stance changes than chance alone would give" : F.number(isNum(b.stance_flips) ? b.stance_flips : null) + " stance change" + (b.stance_flips === 1 ? "" : "s") + " (" + F.number(isNum(b.noise_flips) ? b.noise_flips : null) + " expected from chance)";
    return "Blind-ticker test (" + run + ", " + F.number(isNum(b.cases) ? b.cases : null) + " cases): " + text(b.verdict) + ". Claude was asked the same question with the company hidden; " + flips +
      ", mean confidence gap " + F.number(isNum(b.mean_abs_confidence_gap) ? b.mean_abs_confidence_gap : null) + " points (" + F.number(isNum(b.mean_noise_gap) ? b.mean_noise_gap : null) + " from chance).";
  }
  function oneAnswer(c) {   // one of Claude's answers: the day it was asked on, the engine's summary, each call as the engine wrote it
    c = isObj(c) ? c : {};
    var calls = (Array.isArray(c.recommendations) ? c.recommendations : []).filter(isObj).map(function (r) {
      var head = optional(r.headline), why = optional(r.rationale);
      return {action: typeof r.action === "string" ? r.action.toUpperCase() : NA, ticker: text(r.ticker), confidence: text(r.confidence), line: head ? head.replace(/[.!?]+$/, "") + (why ? ". " + why : ".") : why};
    });
    return {heading: (F.day(c.date) || NA) + " · may include hindsight", summary: optional(c.summary), calls: calls};
  }
  function claude(snap) {
    var s = isObj(snap) ? snap : {}, ready = s.claude_ready === true, n = isNum(s.claude_presses) ? s.claude_presses : 0;
    var list = (Array.isArray(s.claude) ? s.claude : []).filter(isObj).slice().reverse().map(oneAnswer);
    return {ready: ready, note: ready ? F.number(n) + " ask" + (n === 1 ? "" : "s") + " in this replay" : "Needs ANTHROPIC_API_KEY in .env", warning: HINDSIGHT, blind: blindLine(s.blind_test), answers: list,
      empty: list.length ? "" : "No earlier answers from Claude in this replay."};
  }

  // ---- Ask Claude: one paid call per confirmed press ------------------------------------------------------------------------------------
  function askCheck(v) {
    if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) return {ok: true, ticker: null};
    var t = ticker(v);
    return t === null ? {ok: false, message: BAD_TICKER} : {ok: true, ticker: t};
  }
  function askConfirmation(snap, tk, opts) {
    var s = isObj(snap) ? snap : {}, t = isObj(s.trial) ? s.trial : {}, day = F.day(t.clock) || NA, sent = isObj(opts) && isNum(opts.sent) ? opts.sent : 0;
    var share = typeof tk === "string" && ticker(tk) !== null ? ticker(tk) : null;
    var named = share === null ? "No share is sent: Claude gets the day, your portfolio and the public news and deals of that day, but no one stock." : "The share sent is " + share + ": Claude also gets that stock's look-up as of that day.";
    return {title: "Ask Claude about " + day + "?",
      body: "Paid call: this sends one request to Claude with the server's Anthropic key, and each press is charged. Claude was trained on data after most replay dates, so its answer may use hindsight. " + named +
        " The dashboard also downloads announcements and deals for the request. Cancel sends nothing.",
      rows: [{label: "Replay", value: isObj(t) ? text(t.name) : NA}, {label: "Replay date", value: day}, {label: "Share sent", value: share === null ? "none" : share},
        {label: "Asks so far in this replay", value: F.number(isNum(s.claude_presses) ? s.claude_presses : 0)}, {label: "Asks sent from this page", value: F.number(sent)}], confirmLabel: "Ask Claude (paid call)"};
  }

  var api = {lookup: lookup, size: size, cost: cost, tools: tools, claude: claude, years: years, ticker: ticker, sizeCheck: sizeCheck, costCheck: costCheck, askCheck: askCheck, askConfirmation: askConfirmation, answer: oneAnswer,
    HINDSIGHT: HINDSIGHT, TOOL_START: TOOL_START, TOOLS_EMPTY: TOOLS_EMPTY, TOOLS_NOTE: TOOLS_NOTE, NEWS_PENDING: NEWS_PENDING, BAD_TICKER: BAD_TICKER, ERROR_TEXT: ERROR_TEXT};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ReplayToolsModel = api; }
})();
