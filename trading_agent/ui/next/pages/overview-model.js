// Turns the Overview's raw answers into a view model: text already formatted, tones chosen, missing values marked. It picks, counts,
// sorts and formats; it never adds, subtracts, multiplies or derives a money figure or a percentage. Every figure is a field the
// engine supplied, passed through Format (a missing, null, non-finite or numeric-string value reads Not available). pl_pct is the
// engine's own fraction (-0.12 is down 12 percent); Format.signed(x, "pct") only displays it as a percentage.
// build(raw, now, lastVisit): raw holds one Loader result ({ok, data} or {ok: false, status, message}) per route.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;
  function app() { return isNode ? require("../app.js") : window.IDEV.App; }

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
  function ageWords(h) {
    var n = h.age_trading_days;
    if (typeof n !== "number" || !isFinite(n) || n < 0 || Math.floor(n) !== n) return "age not known";
    return n + (n === 1 ? " trading day old" : " trading days old");
  }

  function savedToday(iso, now) { return F.isTime(iso) && /^\d\d:\d\d IST$/.test(F.ist(iso, now)); }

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
    var saved = d.source === "saved";
    // A saved answer is never a live read. It is the CLOSE only when the market is closed and the copy was saved at or after the engine's own
    // last close: the rule of groww_hours.snapshot_covers (saved >= last_close), with last_close from /api/freshness. (The engine also covers
    // a "close" snapshot whose session date is the latest one; the answer does not carry that field, so that case reads as stale, never fresh.)
    // The engine also sets market_closed on a fallback copy that does NOT cover the last session, so market_closed alone proves nothing.
    // Anything we cannot compare (no freshness answer, an unreadable last_close or saved_at) is stale.
    var lastClose = fr && isObj(fr.prices) ? F.toMs(fr.prices.last_close) : null, savedMs = saved ? F.toMs(d.saved_at) : null;
    var future = savedMs !== null && savedMs > now;   // a copy saved "later than now" cannot be believed: never fresh, never "before the last close"
    var closedCopy = saved && !future && d.market_closed === true && lastClose !== null && savedMs !== null && savedMs >= lastClose;
    var age = d.age_trading_days, ageOk = typeof age === "number" && isFinite(age) && age >= 0 && Math.floor(age) === age;
    var fresh;
    if (closedCopy) fresh = {state: "fresh", asOf: d.saved_at, why: savedToday(d.saved_at, now) ? "from today's close" : "from the last close"};
    else if (saved) {
      var when = F.isTime(d.saved_at) ? "holdings saved " + F.ist(d.saved_at, now) : null, why;
      if (future) why = when || "saved figures, time not known";
      else if (!ageOk) why = "saved figures, age not known";
      else if (age >= 1) why = "saved figures, " + ageWords(d);
      else if (when && d.market_closed === true && lastClose !== null && savedMs !== null) why = when + ", before the last close";
      else why = when || "saved figures, time not known";
      fresh = {state: "stale", asOf: d.saved_at, why: why};
    } else fresh = {state: F.isTime(d.at) ? "fresh" : "unverified", asOf: d.at};
    if (!d.holdings.length) return empty("No holdings", fresh);
    var unpriced = Array.isArray(d.unpriced) ? d.unpriced.length : 0;
    var noneWorth = d.holdings.every(function (x) { return !isObj(x) || !isNum(x.value); }) || unpriced >= d.holdings.length;
    var pl = noneWorth ? {text: NA, tone: "none"} : F.signed(d.pl, "inr"), pct = noneWorth ? {text: NA} : F.signed(d.pl_pct, "pct");
    var changeText = pl.text === NA ? NA : pl.text + (pct.text === NA ? "" : " (" + pct.text + ")");
    var bits = [];
    if (saved) {
      var reason = text(d.reason), prices = text(d.prices);   // the engine's own words for where the prices came from
      if (closedCopy || (!future && !(ageOk && age === 0))) {
        bits.push("Holdings saved " + F.ist(d.saved_at, now) + (prices ? ", prices: " + prices : "") + "." + (closedCopy ? "" : " " + ageWords(d) + ", not a live read") + (reason ? " (" + reason + ")" : "") + (closedCopy ? "" : "."));
      } else {   // saved after "now", or saved today with nothing newer known: never "0 trading days old"
        var before = !future && d.market_closed === true && lastClose !== null && savedMs !== null;
        bits.push("Holdings saved " + F.ist(d.saved_at, now) + (before ? ", before the last close" : "") + ". Not a live read." + (prices ? " Prices: " + prices + "." : "") + (reason ? " (" + reason + ")" : ""));
      }
    } else {
      bits.push("Read from Groww at " + F.ist(d.at) + ".");
    }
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
    var d = dataOf(h), ok = head.state === "ready", why = head.state === "empty" ? (d && d.linked === false ? "Groww is not linked" : "No holdings") : "Could not load this";
    var value = {label: "Portfolio value", icon: "value", value: ok ? head.value.text : NA, tone: "none"};
    if (ok) value.freshness = head.freshness.state === "stale" ? {state: "stale", asOf: head.freshness.asOf} : head.freshness; else value.sub = why;   // a stale tile is short: the full reason is in the line under the tiles
    var change = {label: "Profit or loss", icon: "change", value: ok ? head.change.pl : NA, tone: ok ? head.change.tone : "none"};   // the engine's pl alone; its pl_pct is the sub-line
    change.sub = ok ? (head.change.pct === NA ? "" : head.change.pct + " · ") + "on holdings" : why;
    var cash = {label: "Cash", icon: "cash", value: NA, sub: why, tone: "none"};   // the engine's own cash; saved answers carry none
    if (d && d.linked !== false && Array.isArray(d.holdings)) {
      cash.value = F.inr(d.cash);
      cash.sub = cash.value !== NA && F.isTime(d.cash_as_of) ? "As of " + F.ist(d.cash_as_of, now) : cash.value !== NA ? "" : d.source === "saved" ? "Not in saved figures" : "Not supplied";
    }
    var deals = {label: "Deals to analyse", icon: "deals", value: NA, sub: "Could not load this", tone: "none"};
    if (st && Array.isArray(st.deals)) {
      deals.value = F.number(st.deals.filter(function (x) { return isObj(x) && x.status === "new"; }).length);   // the engine's own status field
      deals.sub = "Inputs to research";
    }
    var count = {label: "Holdings", icon: "holdings", value: NA, sub: why, tone: "none"};
    if (d && d.linked !== false && Array.isArray(d.holdings)) {
      var un = Array.isArray(d.unpriced) ? d.unpriced.length : 0;
      count.value = F.number(d.holdings.length);
      count.sub = un > 0 ? un + " without a price" : d.source === "saved" ? "From saved figures" : "";
    }
    var practice = practiceTile(st); practice.icon = "practice"; practice.tone = "none";
    return [value, change, cash, count, deals, practice];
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
  function ageText(s) { return s >= 7200 ? Math.floor(s / 3600) + " h" : s >= 90 ? Math.round(s / 60) + " min" : Math.max(0, Math.round(s)) + " s"; }

  function dataChip(r) {
    var f = dataOf(r);
    if (!f) return {label: "Data", text: NA, tone: "none"};
    var w = isObj(f.watch) ? f.watch : {}, p = isObj(f.prices) ? f.prices : {}, level, t;
    if (f.market_open !== true) { level = "idle"; t = F.isTime(p.last_close) ? "Market closed · prices from " + F.ist(p.last_close) + " close" : "Market closed"; }
    else if (w.seen !== true) { level = f.live_orders === true ? "warn" : "idle"; t = "Watch service: not seen"; }
    else if (!isNum(w.age_s)) { level = "idle"; t = "Watch service: age not known"; }
    else if (w.level === "bad" || w.level === "warn") { level = w.level; t = "Watch not seen for " + ageText(w.age_s); }
    else if (w.level === "ok") { level = "ok"; t = "Data live · watch " + ageText(w.age_s) + " ago"; }
    else { level = "idle"; t = "Watch state not known"; }
    if (f.market_open === true && w.seen === true && text(w.last_error)) t += " · last tick had an error";
    if (f.nse_degraded === true) { t += " · NSE degraded"; if (level === "ok" || level === "idle") level = "warn"; }
    return {label: "Data", text: t, tone: LEVEL_TONE[level]};
  }

  function integrationChip(r) {
    var d = dataOf(r), l = d && isObj(d.line) ? d.line : null;
    if (!l || !text(l.text)) return {label: "Integration check", text: NA, tone: "none"};
    return {label: "Integration check", text: l.text, tone: Object.prototype.hasOwnProperty.call(LEVEL_TONE, l.level) ? LEVEL_TONE[l.level] : "none"};
  }

  function sourcesChip(r) {
    var d = dataOf(r), c = d && isObj(d.counts) ? d.counts : null;
    if (!c || !isNum(c.failing)) return {label: "Data sources", text: NA, tone: "none"};
    var bits = [];
    if (c.failing > 0) bits.push(c.failing + " failing");
    if (isNum(c.late) && c.late > 0) bits.push(c.late + " late");
    return {label: "Data sources", text: bits.length ? bits.join(", ") : "None failing", tone: c.failing > 0 ? "loss" : bits.length ? "warning" : "profit"};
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
      if (down) chips.push({text: (down === 1 ? "1 holding is down 10% or more" : down + " holdings are down 10% or more") + (hd.source === "saved" ? " (saved figures)" : ""), href: "#portfolio"});
    }
    var page = st ? st.page : undefined;
    if (ap) {
      var open = ap.on === true && Array.isArray(ap.open) ? ap.open.length : 0;
      if (open) chips.push({text: open === 1 ? "1 order is waiting for your approval" : open + " orders are waiting for your approval", href: "#deals"});
    } else if (!(isObj(raw.approvals) && raw.approvals.ok === false && raw.approvals.status === 403 && page === "demo")) missed.push("approvals");
    if (hl && isObj(hl.counts) && isNum(hl.counts.failing)) {
      if (hl.counts.failing > 0) chips.push({text: hl.counts.failing === 1 ? "1 data source is failing" : hl.counts.failing + " data sources are failing", href: "#health"});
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

  var PERMISSION = {recommend: "No order is placed in this mode", "recommend-live": "No order is placed in this mode", practice: "Practice order only",
    dry: "Needs your approval", approve: "Needs your approval", auto: "The agent may place it", stopped: "Trading is stopped"};

  function permission(raw) {
    function wrap(r) { return good(r) ? {ok: true, value: r.data} : {ok: false, error: {status: isObj(r) && isNum(r.status) ? r.status : 0, message: isObj(r) ? r.message : ""}}; }
    try {
      var v = app().interpret(wrap(raw.state), wrap(raw.approvals));
      var badge = v && v.known === true && v.mode ? v.mode.badge : "";
      return Object.prototype.hasOwnProperty.call(PERMISSION, badge) ? PERMISSION[badge] : "Not known";
    } catch (e) { return "Not known"; }
  }

  function confidenceOf(c) { return isNum(c) ? c : text(c); }
  function cap(s) { var t = text(s); return t ? t.charAt(0).toUpperCase() + t.slice(1) : null; }

  function latest(st, perm) {
    var recs = (Array.isArray(st.recommendations) ? st.recommendations : []).filter(function (r) { return isObj(r) && !r.dismissed; });
    recs = recs.map(function (r, i) { return {r: r, i: i, ms: F.toMs(r.at)}; }).sort(function (a, b) {
      if (a.ms === null && b.ms === null) return a.i - b.i;
      if (a.ms === null) return 1;
      if (b.ms === null) return -1;
      return b.ms - a.ms || a.i - b.i;
    }).slice(0, 3);
    return recs.map(function (x) {
      return {symbol: x.r.ticker, reason: text(x.r.headline) || x.r.rationale, call: cap(x.r.action), confidence: confidenceOf(x.r.confidence),
        filters: null, permission: perm, order: "No order linked", asOf: x.r.at};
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

    var status = [dataChip(r.freshness), integrationChip(r.integration), sourcesChip(r.health)];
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

    var cards = st ? latest(st, permission(r)) : [];
    states.latest = !st ? "error" : cards.length ? "ready" : "empty";

    return {headline: head, tiles: tiles(r.holdings, st, head, now), chart: chart, regime: reg, status: status, needsYou: nd.chips, needsNote: nd.note,
      sinceLastVisit: sl, marker: marker(st, now), investors: investors, latest: cards, states: states};
  }

  // Which saved days a range shows (a pick by date, no arithmetic on the values). The engine saves one value per trading day, so there is no 1D.
  var RANGE_DAYS = {"1W": 7, "1M": 30, "1Y": 365};
  function pick(points, range, now) {
    var list = Array.isArray(points) ? points : [];
    if (range === "All" || !Object.prototype.hasOwnProperty.call(RANGE_DAYS, range)) return list.length < 2 ? [] : list.slice();
    var ist = new Date(now + 19800000), from = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - RANGE_DAYS[range])).toISOString().slice(0, 10);
    var out = list.filter(function (p) { return typeof p.t === "string" && p.t >= from; });
    return out.length < 2 ? [] : out;   // fewer than two days: the chart's own "No data" state
  }

  var api = {build: build, pick: pick, RANGES: ["1W", "1M", "1Y", "All"]};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.OverviewModel = api; }
})();
