// Turns the Portfolio's raw answers into a view model: text already formatted, tones chosen, missing values marked. It picks, counts,
// sorts and formats; it never adds, subtracts, multiplies or divides a money figure. Every figure is a field the engine supplied
// (value, invested, pl, pl_pct, cash and each holding's own qty, avg_price, price, value, pl, pl_pct), passed through Format, so a missing,
// null, non-finite or numeric-string value reads Not available. pl_pct is the engine's fraction (-0.12 is down 12 percent); Format only
// shows it as a percentage. The stop column reads the engine's own protection map (GET /api/state: protection.by_symbol[SYMBOL] or default).
// holdings(raw, now): raw holds one Loader result ({ok, data} or {ok: false, status, message}) per route: holdings, state, freshness.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;
  var HF = isNode ? require("./holdings-freshness.js") : window.IDEV.HoldingsFreshness;
  var RP = isNode ? require("./range-pick.js") : window.IDEV.RangePick;

  var NA = F.NA, ERROR_TEXT = "Could not load this. Try again.";
  var CHANGE_AT = " Change this in Settings on the current dashboard.";
  var has = Object.prototype.hasOwnProperty;

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : null; }
  function good(r) { return isObj(r) && r.ok === true; }
  function dataOf(r) { return good(r) && isObj(r.data) ? r.data : null; }
  function numOrNull(v) { return isNum(v) ? v : null; }
  function unavailable(why) { return {state: "unavailable", asOf: null, why: why}; }

  // ---- one holding's stop, from the engine's protection map ----------------------------------------------------------------------
  function protectionFor(sym, prot) {
    var by = isObj(prot.by_symbol) ? prot.by_symbol : {}, key = String(sym).toUpperCase();
    return has.call(by, key) ? by[key] : prot.default;
  }
  // The engine's doubts about a stop (safety.protection): `warning` ("GTT problem: ..."), a status it could not confirm, or a GTT that covers
  // only part of the shares. Each is shown as a visible detail line, and a stop with any doubt is never called Protected.
  function doubts(p) {
    var out = [];
    String(text(p.text) || "").split(" · ").forEach(function (part) { if (/unconfirmed|covers .* of .* shares/.test(part)) out.push(part); });
    if (text(p.warning)) out.push(p.warning);
    return out.join(" · ");
  }
  function stopOf(sym, prot) {
    var unknown = {text: "Not known", tone: "none", why: "", detail: ""};
    if (!prot) return unknown;
    var p = protectionFor(sym, prot);
    if (!isObj(p)) return unknown;
    var why = [text(p.text), text(p.warning)].filter(Boolean).join(" · "), detail = doubts(p);
    if (p.kind === "gtt" && p.tone === "solid" && !text(p.warning)) return {text: "Protected", tone: "profit", why: why, detail: detail};
    if (p.kind === "gtt") return {text: "Not known", tone: "none", why: why, detail: detail || text(p.text) || ""};
    if (p.kind === "server" || p.kind === "none") return {text: "No stop-loss", tone: "warning", why: why, detail: detail};   // a server stop only alerts: nothing sells at Groww
    return unknown;
  }

  function rowOf(h, prot) {
    var sym = text(h.symbol), pl = F.signed(h.pl, "inr"), pct = F.signed(h.pl_pct, "pct");
    return {symbol: sym || NA, name: text(h.name) || NA, kind: text(h.kind) || "equity",
      shares: F.number(h.qty), sharesNum: numOrNull(h.qty), buy: F.inr(h.avg_price), buyNum: numOrNull(h.avg_price),
      price: F.inr(h.price), priceNum: numOrNull(h.price), value: F.inr(h.value), valueNum: numOrNull(h.value),
      pl: {text: pl.text, tone: pl.tone}, plPct: pct.text, plValue: numOrNull(h.pl),
      stop: sym ? stopOf(sym, prot) : {text: "Not known", tone: "none", why: "", detail: ""}};
  }

  // ---- refresh from Groww, the cool-down and the stop-losses setting -------------------------------------------------------------
  function cooldownOf(d, now) {
    var keys = ["cooldown_until", "blocked_until"];
    for (var i = 0; i < keys.length; i++) {
      var ms = d ? F.toMs(d[keys[i]]) : null;
      if (ms !== null && ms > now) return {until: d[keys[i]], text: "Groww asked us to wait until " + F.ist(d[keys[i]], now) + "."};
    }
    return null;
  }

  function refreshReason(kind, st, cool) {
    if (!st) return "The dashboard's state could not be read.";
    if (st.page !== "live") return "Only on the Live page.";
    if (isObj(st.halt)) return "Trading is stopped.";
    if (cool) return cool.text;
    if (kind === "unlinked") return "Groww is not linked.";
    if (kind === "load") return "The holdings could not be loaded.";
    return null;
  }

  function stopSetting(st) {
    var s = st && isObj(st.settings) ? st.settings : null, c = st && isObj(st.connections) ? st.connections : null;
    var on = s && typeof s.groww_gtt_stops === "boolean" ? s.groww_gtt_stops : null;
    if (on === null) return {on: null, line: "The stop-loss setting could not be read." + CHANGE_AT};
    if (!on) return {on: false, line: "Stop-losses at Groww are off." + CHANGE_AT};
    if (c && c.groww_gtt_active === true) return {on: true, line: "Stop-losses at Groww are on: a GTT stop-loss is kept for each live holding." + CHANGE_AT};
    return {on: true, line: "Stop-losses at Groww are switched on but not active in the current mode." + CHANGE_AT};
  }

  // ---- the tiles -----------------------------------------------------------------------------------------------------------------
  function tilesNone(why) {
    return [["Value of holdings", "value"], ["Invested", "holdings"], ["Profit or loss", "change"], ["Cash", "cash"]].map(function (x) {
      return {label: x[0], icon: x[1], value: NA, sub: why, tone: "none"};
    });
  }

  function holdings(raw, now) {
    raw = isObj(raw) ? raw : {};
    var hr = raw.holdings, d = dataOf(hr), stRaw = dataOf(raw.state), fr = dataOf(raw.freshness);
    var cool = cooldownOf(d, now);
    var base = {rows: [], unpricedLine: null, line: "", cooldown: cool, canRefreshFromGroww: false, stopSetting: stopSetting(stRaw),
      stopSummary: {known: false, protected: null, none: null, unknown: null, line: "Stop-loss status is not known."}};
    function fail(state, kind, message, fresh, why) {
      var o = Object.assign({}, base, {state: state, kind: kind, message: message, freshness: fresh, stats: tilesNone(why)});
      o.refreshReason = refreshReason(kind, stRaw, cool);
      return o;
    }
    if (!d) return fail("error", "load", ERROR_TEXT, unavailable("could not be read"), "Could not load this");
    if (d.linked === false) return fail("empty", "unlinked", "Groww is not linked, so there are no holdings to show.", unavailable("Groww is not linked"), "Groww is not linked");
    if (!Array.isArray(d.holdings)) {
      var why = text(d.error);
      if (why) return fail("error", "groww", why, unavailable("Groww could not be read"), "Could not read Groww");
      return fail("error", "load", ERROR_TEXT, unavailable("could not be read"), "Could not load this");
    }
    var fa = HF.assess(d, fr, now), fresh = fa.fresh;
    if (!d.holdings.length) return fail("empty", "none", "No holdings", fresh, "No holdings");

    var saved = fa.saved;
    var prot = !saved && stRaw && stRaw.page === "live" && isObj(stRaw.protection) ? stRaw.protection : null;
    var rows = d.holdings.filter(isObj).map(function (h) { return rowOf(h, prot); });
    var unpricedRows = rows.filter(function (r) { return r.valueNum === null; }).length;
    var unpriced = Math.max(Array.isArray(d.unpriced) ? d.unpriced.length : 0, unpricedRows);
    var noneWorth = unpriced >= rows.length;
    var pl = noneWorth ? {text: NA, tone: "none"} : F.signed(d.pl, "inr"), pct = noneWorth ? {text: NA} : F.signed(d.pl_pct, "pct");

    var value = {label: "Value of holdings", icon: "value", value: noneWorth ? NA : F.inr(d.value), tone: "none", sub: unpriced > 0 ? unpriced + " without a price" : "",
      freshness: fresh.state === "stale" ? {state: "stale", asOf: fresh.asOf} : fresh};
    var invested = {label: "Invested", icon: "holdings", value: F.inr(d.invested), sub: "what you paid, all holdings", tone: "none"};
    var change = {label: "Profit or loss", icon: "change", value: pl.text, tone: pl.tone, sub: pl.text === NA ? "" : (pct.text === NA ? "" : pct.text + " ") + "on holdings with a price"}   // no dot: a wrapped line never starts or ends with a lone separator
    ;;
    var cash = {label: "Cash", icon: "cash", value: F.inr(d.cash), sub: "", tone: "none"};
    cash.sub = cash.value !== NA && F.isTime(d.cash_as_of) ? "As of " + F.ist(d.cash_as_of, now) : cash.value !== NA ? "" : "Not supplied";

    var counts = {p: 0, n: 0, u: 0};
    rows.forEach(function (r) { if (r.stop.text === "Protected") counts.p++; else if (r.stop.text === "No stop-loss") counts.n++; else counts.u++; });
    var summary = prot ? {known: true, protected: counts.p, none: counts.n, unknown: counts.u,
      line: counts.p + " protected · " + counts.n + " without a stop-loss" + (counts.u > 0 ? " · " + counts.u + " not known" : "")}
      : {known: false, protected: null, none: null, unknown: null, line: saved ? "Stop-loss status is not known for saved figures." : "Stop-loss status is not known."};

    var reason = refreshReason("ok", stRaw, cool);
    return Object.assign({}, base, {state: "ready", kind: "ok", message: "", freshness: fresh, line: HF.statement(d, fa, now), stats: [value, invested, change, cash],
      unpricedLine: unpriced > 0 ? (unpriced === 1 ? "1 holding has no price right now." : unpriced + " holdings have no price right now.") : null,
      rows: rows, stopSummary: summary, canRefreshFromGroww: reason === null, refreshReason: reason});
  }

  // Largest loss first; a holding with no figure goes last as Not available (never dropped, never a bar).
  function plBars(rows) {
    var list = (Array.isArray(rows) ? rows : []).map(function (r, i) { return {r: r, i: i}; });
    var known = list.filter(function (x) { return x.r.plValue !== null; }).sort(function (a, b) { return a.r.plValue - b.r.plValue || a.i - b.i; });
    var unknown = list.filter(function (x) { return x.r.plValue === null; });
    return {caption: "Largest loss first", diverging: true, empty: "No holdings to show",
      rows: known.concat(unknown).map(function (x) { return {label: x.r.symbol, value: x.r.plValue, text: x.r.pl.text}; })};
  }

  // The engine's saved days: one value (and the invested amount it also saved) per trading day.
  function chart(eq, now) {
    var d = dataOf(eq);
    if (!d || !Array.isArray(d.days)) return {state: "error", message: ERROR_TEXT, points: [], invested: null, tabs: [], investedNote: ""};
    var pts = [], inv = [];
    d.days.forEach(function (x) {
      if (!isObj(x) || typeof x.day !== "string") return;
      if (isNum(x.value)) pts.push({t: x.day, v: x.value});
      if (isNum(x.invested)) inv.push({t: x.day, v: x.invested});
    });
    if (!pts.length) return {state: "empty", message: "No value history yet", points: [], invested: null, tabs: [], investedNote: ""};
    var tabs = [{id: "value", label: "Value"}];
    if (inv.length >= 2) tabs.push({id: "invested", label: "Invested vs value"});
    return {state: "ready", message: "", points: pts, invested: inv.length >= 2 ? inv : null, tabs: tabs,
      investedNote: "Invested counts every holding; value counts only holdings with a price."};
  }

  var api = {holdings: holdings, plBars: plBars, chart: chart, pick: RP.pick, RANGES: RP.RANGES};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.PortfolioModel = api; }
})();
