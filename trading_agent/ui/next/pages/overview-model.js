// Turns the Overview's raw answers into a view model: text already formatted, tones chosen, missing values marked. It picks, counts,
// sorts and formats; it never adds, subtracts, multiplies or derives a money figure or a percentage. Every figure is a field the
// engine supplied, passed through Format (a missing, null, non-finite or numeric-string value reads Not available). pl_pct is the
// engine's own fraction (-0.12 is down 12 percent); Format.signed(x, "pct") only displays it as a percentage.
// build(raw, now, lastVisit): raw holds one Loader result ({ok, data} or {ok: false, status, message}) per route.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;
  var HF = isNode ? require("./holdings-freshness.js") : window.IDEV.HoldingsFreshness;
  var HT = isNode ? require("./holdings-tiles.js") : window.IDEV.HoldingsTiles;
  var RP = isNode ? require("./range-pick.js") : window.IDEV.RangePick;
  var Perm = isNode ? require("./permission.js") : window.IDEV.Permission;

  var NA = F.NA, ERROR_TEXT = "Could not load this. Try again.", DAY_MS = 864e5;
  var KEYS = ["state", "holdings", "equity", "regime", "freshness", "integration", "health", "approvals"];

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : null; }
  function good(r) { return isObj(r) && r.ok === true; }
  function dataOf(r) { return good(r) && isObj(r.data) ? r.data : null; }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }
  function errorPart(extra) { var o = {state: "error", message: ERROR_TEXT}; for (var k in extra) o[k] = extra[k]; return o; }

  // ---- headline and tiles ------------------------------------------------------------------------------------------------------
  var ageWords = HF.ageWords;

  function headline(h, fr, now) {
    var d = dataOf(h);
    var empty = function (message, fresh) {
      return {state: "empty", message: message, value: {text: NA}, change: {text: NA, tone: "none", label: "Profit or loss on holdings"}, sentence: "", freshness: fresh};
    };
    if (!d) return errorPart({value: {text: NA}, change: {text: NA, tone: "none", label: "Profit or loss on holdings"}, sentence: "", freshness: {state: "unavailable", asOf: null, why: "could not be read"}});
    if (d.linked === false) return empty("Groww is not linked, so there are no holdings to show.", {state: "unavailable", asOf: null, why: "Groww is not linked"});
    if (!Array.isArray(d.holdings)) {
      var why = text(d.error);
      if (why) return empty("Could not read your holdings: " + why, {state: "unavailable", asOf: null, why: "Groww could not be read"});
      return errorPart({value: {text: NA}, change: {text: NA, tone: "none", label: "Profit or loss on holdings"}, sentence: "", freshness: {state: "unavailable", asOf: null, why: "could not be read"}});
    }
    var fa = HF.assess(d, fr, now), fresh = fa.fresh;   // the freshness rule is shared with the Portfolio page (holdings-freshness.js)
    if (!d.holdings.length) return empty("No holdings", fresh);
    var unpriced = HT.unpricedCount(d);
    var noneWorth = d.holdings.every(function (x) { return !isObj(x) || !isNum(x.value); }) || unpriced >= d.holdings.length;
    var pl = noneWorth ? {text: NA, tone: "none"} : F.signed(d.pl, "inr"), pct = noneWorth ? {text: NA} : F.signed(d.pl_pct, "pct");
    var changeText = pl.text === NA ? NA : pl.text + (pct.text === NA ? "" : " (" + pct.text + ")");
    var bits = [HF.statement(d, fa, now)];
    if (unpriced > 0) bits.push((unpriced === 1 ? "1 holding has no price" : unpriced + " holdings have no price") + (noneWorth ? "." : unpriced === 1 ? "; the total leaves it out." : "; the total leaves them out."));
    return {state: "ready", value: {text: noneWorth ? NA : F.inr(d.value)}, change: {text: changeText, tone: pl.tone, label: "Profit or loss on holdings", pl: pl.text, pct: pct.text},
      sentence: bits.join(" "), freshness: fresh};
  }

  function practiceTile(st) {
    var a = st && isObj(st.account) ? st.account : null;
    if (a && a.paper === true && a.currency === "INR" && isNum(a.equity)) return {label: "Practice account", value: F.inr(a.equity), sub: "Practice money, not real"};
    return {label: "Practice account", value: NA, sub: "Shown on the practice page"};
  }

  // Compact tiles. Each figure is a field the engine supplied (see the header comment); the model only picks and counts.
  function tiles(h, st, head, now) {
    var d = dataOf(h), ok = head.state === "ready", why = head.state === "empty" ? (d && d.linked === false ? "Groww is not linked" : d && !Array.isArray(d.holdings) ? "Could not read Groww" : "No holdings") : "Could not load this";
    var value = {label: "Portfolio value", icon: "value", value: ok ? head.value.text : NA, tone: "none"};
    if (ok) value.freshness = head.freshness.state === "stale" ? {state: "stale", asOf: head.freshness.asOf, now: head.freshness.now} : head.freshness; else value.sub = why;   // a stale tile is short: the full reason is in the line under the tiles
    var change = {label: "Profit or loss", icon: "change", value: ok ? head.change.pl : NA, tone: ok ? head.change.tone : "none"};   // the engine's pl alone; its pl_pct is the sub-line
    change.sub = ok ? HT.plSub(head.change.pl, head.change.pct) : why;
    var cash = {label: "Cash", icon: "cash", value: NA, sub: why, tone: "none"};   // the engine's own cash; saved answers carry none
    if (d && d.linked !== false && Array.isArray(d.holdings)) {
      var c = HT.cash(d, now); cash.value = c.value; cash.sub = c.sub;
    }
    var deals = {label: "Deals to analyse", icon: "deals", value: NA, sub: "Could not load this", tone: "none"};
    if (st && Array.isArray(st.deals)) {
      deals.value = F.number(st.deals.filter(function (x) { return isObj(x) && x.status === "new"; }).length);   // the engine's own status field
      deals.sub = "Inputs to research";
    }
    var count = {label: "Holdings", icon: "holdings", value: NA, sub: why, tone: "none"};
    if (d && d.linked !== false && Array.isArray(d.holdings)) {
      var un = HT.unpricedSub(HT.unpricedCount(d));
      count.value = F.number(d.holdings.length);
      count.sub = un || (d.source === "saved" ? "From saved figures" : "");
    }
    var practice = practiceTile(st); practice.icon = "practice"; practice.tone = "none";
    return [value, change, cash, count, deals, practice];
  }

  // ---- the Practice view (stage 9b): the tiles and the line under them, from the practice account's own state -------------------------
  // Shown in place of the Portfolio value, Profit or loss, Cash and Holdings tiles, which are the real Groww account's. Every figure is one field of the practice state
  // (account.equity, account.cash, performance.pnl and pnl_pct, which is already a percentage) and the positions are counted, never added up. Nothing of the Live account is read
  // here, and nothing is shown as practice money unless the engine itself marks the account as the practice one (account.paper strictly true). `st` is the Live state, used only
  // for the "Deals to analyse" tile, which is the same in both accounts.
  var PRACTICE_ONLY = "Practice account only; Groww is never touched.", PRACTICE_SUB = "Practice money, not real", PRACTICE_FAILED = "Could not load the practice account";
  function practiceView(raw, now) {
    raw = isObj(raw) ? raw : {};
    var p = dataOf(raw.practice), st = dataOf(raw.state);
    var a = p && isObj(p.account) && p.account.paper === true ? p.account : null, perf = a && isObj(p.performance) ? p.performance : null, why = p ? "Not supplied" : PRACTICE_FAILED;
    var total = {label: "Practice account", icon: "practice", value: a ? F.inr(a.equity) : NA, sub: a ? PRACTICE_SUB : why, tone: "none"};
    var cash = {label: "Practice cash", icon: "cash", value: a ? F.inr(a.cash) : NA, sub: a ? PRACTICE_SUB : why, tone: "none"};
    var pl = F.signed(perf ? perf.pnl : null, "inr"), pct = F.signed(perf ? perf.pnl_pct : null, "percent");
    var change = {label: "Practice profit or loss", icon: "change", value: pl.text, tone: pl.tone, sub: pl.text === NA ? why : (pct.text === NA ? "" : pct.text + " ") + "since start, charges included"};
    var held = a && Array.isArray(p.positions) ? p.positions.length : null;
    var count = {label: "Practice positions", icon: "holdings", value: held === null ? NA : F.number(held), sub: held === null ? why : PRACTICE_SUB, tone: "none"};
    var deals = {label: "Deals to analyse", icon: "deals", value: NA, sub: "Could not load this", tone: "none"};
    if (st && Array.isArray(st.deals)) {
      deals.value = F.number(st.deals.filter(function (x) { return isObj(x) && x.status === "new"; }).length);
      deals.sub = "Inputs to research";
    }
    var read = p && F.isTime(p.now) ? "Read at " + F.ist(p.now, now) + ". " : "";
    return {state: p ? "ready" : "error", tiles: [total, cash, change, count, deals], line: p ? "Practice account. " + read + PRACTICE_ONLY : ""};
  }
  // "Practice stops hit" in Since your last visit counts the practice account's own stop sales: in the Practice view the list comes from the practice state (the Live state's
  // own list is left out, so nothing of the two accounts is counted together). A practice state that did not load counts none.
  function withPracticeStops(stateRes, practiceRes) {
    var st = dataOf(stateRes), p = dataOf(practiceRes);
    if (!st) return stateRes;
    var data = {}; Object.keys(st).forEach(function (k) { data[k] = st[k]; });
    data.stop_fills = p && Array.isArray(p.stop_fills) ? p.stop_fills : [];
    return {ok: true, data: data};
  }

  // ---- the regime panel --------------------------------------------------------------------------------------------------------
  var MARKETS = ["nifty50", "sp500", "nasdaq_fut", "nikkei", "india_vix", "usdinr", "brent"];
  var REGIMES = {risk_on: ["Risk on", "profit"], risk_off: ["Risk off", "loss"], neutral: ["Neutral", "none"]};

  var MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  // "2026-12-14" -> {key: "2026-12-14", text: "14 Dec 2026"} for a real calendar day, else null. The regime's as_of is a DATE: the previous close.
  function day(v) {
    var m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3], c = new Date(Date.UTC(y, mo - 1, d));
    if (c.getUTCFullYear() !== y || c.getUTCMonth() !== mo - 1 || c.getUTCDate() !== d) return null;
    return {key: v, text: d + " " + MONTH[mo - 1] + " " + y};
  }
  function asOfLine(days) {
    if (!days.length || days.some(function (x) { return x === null; })) return "Previous close · date not known";
    var oldest = days.reduce(function (a, b) { return b.key < a.key ? b : a; }), same = days.every(function (x) { return x.key === oldest.key; });
    return "Previous close · " + (same ? "" : "oldest from ") + oldest.text;
  }

  function regimePart(r) {
    var d = dataOf(r);
    if (!d || (typeof d.regime !== "string" && !isObj(d.markets))) return errorPart({label: "Not known", tone: "none", score: NA, reasons: [], guidance: "", readings: [], asOfLine: ""});
    var known = typeof d.regime === "string" && Object.prototype.hasOwnProperty.call(REGIMES, d.regime) ? REGIMES[d.regime] : ["Not known", "none"];
    var readings = [], days = [];
    MARKETS.forEach(function (k) {
      var m = isObj(d.markets) ? d.markets[k] : null;
      if (!isObj(m)) return;
      var move = F.signed(m.ret_1d, "pct");
      readings.push({label: text(m.label) || k, text: F.number(m.last) + " · " + move.text + (move.text === NA ? "" : " 1 day"), tone: move.tone});
      days.push(day(m.as_of));
    });
    var s = d.score;
    return {state: "ready", label: known[0], tone: known[1], score: isNum(s) ? (s > 0 ? "+" : s < 0 ? "−" : "") + F.number(Math.abs(s)) : NA,
      reasons: Array.isArray(d.signals) ? d.signals.filter(function (x) { return text(x); }) : [], guidance: text(d.guidance) || "", readings: readings, asOfLine: asOfLine(days)};
  }

  // ---- the status strip --------------------------------------------------------------------------------------------------------
  var LEVEL_TONE = {ok: "profit", warn: "warning", bad: "loss", idle: "none"};

  // The watch service's state is the engine's own (freshness.watch_status: a status word, its sentence, and whether it needs you); this page only picks the chip's tone for it from a fixed table.
  // A word the table does not know is a warning, never fine. With no watch_status in the answer nothing is said about the watch service.
  var WATCH_TONE = {ok: "ok", late: "warn", failing: "bad", unknown: "warn", unreadable: "bad", off: "idle"};
  function dataChip(r, now) {
    var f = dataOf(r);
    if (!f) return {label: "Market data", text: NA, tone: "none"};
    var ws = isObj(f.watch_status) && typeof f.watch_status.status === "string" ? f.watch_status : null, p = isObj(f.prices) ? f.prices : {}, w = isObj(f.watch) ? f.watch : {};
    var closed = f.market_open !== true, close = F.isTime(p.last_close) ? "prices from " + F.ist(p.last_close, now) + " close" : null, level, t;
    if (ws === null) { level = "idle"; t = closed ? (close ? "Market closed · " + close : "Market closed") : "Watch service: " + NA; }
    else {
      level = Object.prototype.hasOwnProperty.call(WATCH_TONE, ws.status) ? WATCH_TONE[ws.status] : "warn";
      t = (text(ws.text) || "Watch service: " + (ws.status === "ok" ? "OK" : "Unknown (" + ws.status + ")")) + (closed && close ? " Prices from " + F.ist(p.last_close, now) + " close." : "");
    }
    if (!closed && ws !== null && ws.status === "ok" && text(w.last_error)) t += " · last tick had an error";
    if (f.nse_degraded === true) { t += " · NSE degraded"; if (level === "ok" || level === "idle") level = "warn"; }
    return {label: "Market data", text: t, tone: LEVEL_TONE[level]};
  }

  function integrationChip(r) {
    var d = dataOf(r), l = d && isObj(d.line) ? d.line : null;
    if (!l || !text(l.text)) return {label: "Integration check", text: NA, tone: "none"};
    return {label: "Integration check", text: l.text, tone: Object.prototype.hasOwnProperty.call(LEVEL_TONE, l.level) ? LEVEL_TONE[l.level] : "none"};
  }

  // The count is the engine's own `needs_you` (failing, unreadable, unknown and late rows together); nothing is added up or worked out here, and "None need you" only when it is exactly 0.
  function sourcesChip(r) {
    var d = dataOf(r), n = d ? d.needs_you : null, c = d && isObj(d.counts) ? d.counts : {};
    if (!isNum(n) || n < 0 || Math.floor(n) !== n) return {label: "Data sources", text: NA, tone: "none"};
    if (n === 0) return {label: "Data sources", text: "None need you", tone: "profit"};
    return {label: "Data sources", text: n + (n === 1 ? " needs you" : " need you"), tone: (isNum(c.failing) && c.failing > 0) || (isNum(c.unreadable) && c.unreadable > 0) ? "loss" : "warning"};
  }

  // ---- what needs you ----------------------------------------------------------------------------------------------------------
  function needs(raw, now) {
    var chips = [], missed = [];
    var st = dataOf(raw.state), hd = dataOf(raw.holdings), ap = dataOf(raw.approvals), hl = dataOf(raw.health);
    if (!st) missed.push("recommendations");
    else {
      var n = (Array.isArray(st.recommendations) ? st.recommendations : []).filter(function (r) {
        var ms = isObj(r) ? F.toMs(r.at) : null;
        return isObj(r) && !r.dismissed && (r.action === "buy" || r.action === "sell") && ms !== null && now - ms < 3 * DAY_MS;
      }).length;
      if (n) chips.push({text: plural(n, "recommendation", "recommendations") + " to look at", href: "#research"});
    }
    if (!good(raw.holdings) || (!hd) || (hd.linked !== false && !Array.isArray(hd.holdings))) missed.push("holdings");
    else if (hd.linked !== false) {
      var down = hd.holdings.filter(function (h) { return isObj(h) && isNum(h.pl_pct) && h.pl_pct <= -0.10; }).length;
      if (down) chips.push({text: (down === 1 ? "1 holding is down 10% or more" : down + " holdings are down 10% or more") + (hd.source === "saved" ? " (saved figures)" : ""), href: "#portfolio", live: true});   // live: about the real Groww account (the page says so in the Practice view)
    }
    var page = st ? st.page : undefined;
    if (ap) {
      var open = ap.on === true && Array.isArray(ap.open) ? ap.open.length : 0;
      if (open) chips.push({text: open === 1 ? "1 order is waiting for your approval" : open + " orders are waiting for your approval", href: "#deals", live: true});
    } else if (!(isObj(raw.approvals) && raw.approvals.ok === false && raw.approvals.status === 403 && page === "demo")) missed.push("approvals");
    if (hl && isNum(hl.needs_you) && hl.needs_you >= 0 && Math.floor(hl.needs_you) === hl.needs_you) {   // the engine's own count of what needs you, as given
      if (hl.needs_you > 0) chips.push({text: hl.needs_you === 1 ? "1 data source needs you" : hl.needs_you + " data sources need you", href: "#health"});
    } else missed.push("data sources");
    if (st && isObj(st.forward) && Object.prototype.hasOwnProperty.call(st.forward, "error")) missed.push("friction gate");
    var gate = st && isObj(st.forward) && isObj(st.forward.telemetry) && isObj(st.forward.telemetry.gate) ? st.forward.telemetry.gate : null;
    if (gate && gate.tripped === true) chips.push({text: "The friction gate has tripped", href: "#strategy"});
    return {chips: chips, note: missed.length ? "Could not check: " + missed.join(", ") : null};
  }

  // ---- since the last visit, investors, latest ---------------------------------------------------------------------------------
  function marker(st, now) {
    if (!st) return null;
    var keys = (Array.isArray(st.deals) ? st.deals : []).map(function (d) { return isObj(d) ? d.key : null; }).filter(function (k) { return typeof k === "string" && k !== ""; });
    return {at: F.isTime(st.now) ? st.now : new Date(now).toISOString(), deals: keys.slice(-500)};
  }

  function since(st, lv) {
    if (!st || !lv) return null;
    var at = F.toMs(lv.at);
    if (at === null) return null;
    var newer = function (x) { var ms = isObj(x) ? F.toMs(x.at) : null; return ms !== null && ms > at; };
    var deals = (Array.isArray(st.deals) ? st.deals : []).filter(function (d) { return isObj(d) && typeof d.key === "string" && d.key !== "" && lv.deals.indexOf(d.key) < 0; }).length;
    var recs = (Array.isArray(st.recommendations) ? st.recommendations : []).filter(function (r) { return isObj(r) && !r.dismissed && newer(r); }).length;
    var stops = (Array.isArray(st.stop_fills) ? st.stop_fills : []).filter(newer).length;
    return {deals: deals, recommendations: recs, stops: stops, since: lv.at};
  }

  // The engine's own words for the agent's analysis of a deal (ui.py: "new" until the agent has analysed it, then "analysed").
  var ANALYSIS = {"new": "Not analysed yet", analysed: "Analysed"};
  function dealRows(st) {
    var list = (Array.isArray(st.deals) ? st.deals : []).filter(isObj).map(function (d, i) { return {d: d, i: i, day: day(d.transaction_date)}; });
    list.sort(function (a, b) {
      if (!a.day || !b.day) return a.day === b.day ? a.i - b.i : a.day ? -1 : 1;
      return a.day.key === b.day.key ? a.i - b.i : a.day.key < b.day.key ? 1 : -1;   // newest first
    });
    var rows = list.slice(0, 8).map(function (x) {
      var d = x.d, sell = d.transaction === "Sale", buy = d.transaction === "Purchase";
      return {investor: text(d.investor) || NA, symbol: text(d.ticker) || NA, action: {word: buy ? "Buy" : sell ? "Sell" : (text(d.transaction) || NA), kind: buy ? "ok" : sell ? "bad" : "muted"},
        size: text(d.size) || NA, sourceTag: text(d.size) && d.size.indexOf("₹") < 0 ? text(d.source) : null, date: x.day ? x.day.text : NA,   // the size is the engine's text, never read into numbers
        analysis: Object.prototype.hasOwnProperty.call(ANALYSIS, d.status) ? ANALYSIS[d.status] : (text(d.status) || NA)};
    });
    return {rows: rows, total: list.length};
  }

  function permission(raw, rec) { return Perm.text(raw.state, raw.approvals, rec ? {action: rec.action, ticker: rec.ticker} : undefined); }   // the shared line (permission.js), the same one the AI research page shows

  function confidenceOf(c) { return isNum(c) ? c : text(c); }
  function cap(s) { var t = text(s); return t ? t.charAt(0).toUpperCase() + t.slice(1) : null; }

  function latest(st, raw) {
    var recs = (Array.isArray(st.recommendations) ? st.recommendations : []).filter(function (r) { return isObj(r) && !r.dismissed; });
    recs = recs.map(function (r, i) { return {r: r, i: i, ms: F.toMs(r.at)}; }).sort(function (a, b) {
      if (a.ms === null && b.ms === null) return a.i - b.i;
      if (a.ms === null) return 1;
      if (b.ms === null) return -1;
      return b.ms - a.ms || a.i - b.i;
    }).slice(0, 3);
    return recs.map(function (x) {
      return {symbol: x.r.ticker, reason: text(x.r.headline) || x.r.rationale, call: cap(x.r.action), confidence: confidenceOf(x.r.confidence),
        filters: null, permission: permission(raw, x.r), order: "No order linked", asOf: x.r.at};
    });
  }

  // ---- the whole model ---------------------------------------------------------------------------------------------------------
  function build(raw, now, lastVisit) {
    raw = isObj(raw) ? raw : {};
    var r = {};
    KEYS.forEach(function (k) { r[k] = isObj(raw[k]) ? raw[k] : {ok: false, status: 0, message: "Could not load this."}; });
    var st = dataOf(r.state), states = {};

    var head = headline(r.holdings, dataOf(r.freshness), now);
    states.headline = head.state;

    var pts = [];
    var eq = dataOf(r.equity), chart;
    if (!eq || !Array.isArray(eq.days)) chart = errorPart({points: []});
    else {
      eq.days.forEach(function (d) { if (isObj(d) && isNum(d.value) && typeof d.day === "string") pts.push({t: d.day, v: d.value}); });
      chart = pts.length ? {state: "ready", points: pts} : {state: "empty", message: "No value history yet", points: []};
    }
    states.chart = chart.state;

    var reg = regimePart(r.regime); states.regime = reg.state;

    var status = [dataChip(r.freshness, now), integrationChip(r.integration), sourcesChip(r.health)];
    states.status = good(r.freshness) || good(r.integration) || good(r.health) ? "ready" : "error";

    var nd = needs(r, now); states.needs = nd.chips.length || nd.note ? "ready" : "hidden";

    var lv = lastVisit && isObj(lastVisit) && typeof lastVisit.at === "string" && Array.isArray(lastVisit.deals) ? lastVisit : null;
    var sl = since(st, lv);
    states.since = !st ? (lv ? "error" : "hidden") : sl && (sl.deals || sl.recommendations || sl.stops) ? "ready" : "hidden";

    var investors;
    if (!st) investors = {names: [], line: "", rows: [], total: 0, state: "error"};
    else {
      var names = (st.settings && Array.isArray(st.settings.investors) ? st.settings.investors : st.settings && text(st.settings.watch_investor) ? [st.settings.watch_investor] : []).filter(text);
      var seen = [], uniq = names.filter(function (n) { if (seen.indexOf(n) >= 0) return false; seen.push(n); return true; });
      var dr = dealRows(st);
      investors = dr.rows.length ? {names: uniq, line: uniq.length ? "Following: " + uniq.join(", ") : "", rows: dr.rows, total: dr.total, state: "ready"}
        : {names: uniq, line: uniq.length ? "Following: " + uniq.join(", ") : "", rows: [], total: 0, message: "No disclosed deals yet.", state: "empty"};
    }
    states.investors = investors.state;

    var cards = st ? latest(st, r) : [];
    states.latest = !st ? "error" : cards.length ? "ready" : "empty";

    return {headline: head, tiles: tiles(r.holdings, st, head, now), chart: chart, regime: reg, status: status, needsYou: nd.chips, needsNote: nd.note,
      sinceLastVisit: sl, marker: marker(st, now), investors: investors, latest: cards, states: states};
  }

  var api = {build: build, pick: RP.pick, RANGES: RP.RANGES, practiceView: practiceView, withPracticeStops: withPracticeStops, PRACTICE_ONLY: PRACTICE_ONLY};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.OverviewModel = api; }
})();
