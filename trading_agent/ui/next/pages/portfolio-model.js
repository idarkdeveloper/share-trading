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
  var HT = isNode ? require("./holdings-tiles.js") : window.IDEV.HoldingsTiles;
  var RP = isNode ? require("./range-pick.js") : window.IDEV.RangePick;

  var NA = F.NA, ERROR_TEXT = "Could not load this. Try again.";
  var CHANGE_AT = " Change this on the Settings page.";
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
    return out;   // one line each: the page draws one row per doubt, so no separator can be left dangling at a wrap
  }
  function stopOf(sym, prot) {
    var unknown = {text: "Not known", tone: "none", why: "", details: []};
    if (!prot) return unknown;
    var p = protectionFor(sym, prot);
    if (!isObj(p)) return unknown;
    var why = [text(p.text), text(p.warning)].filter(Boolean).join(" · "), detail = doubts(p);
    if (p.kind === "gtt" && p.tone === "solid" && !text(p.warning)) return {text: "Protected", tone: "profit", why: why, details: detail};
    if (p.kind === "gtt") return {text: "Not known", tone: "none", why: why, details: detail.length ? detail : (text(p.text) ? [text(p.text)] : [])};
    if (p.kind === "server" || p.kind === "none") return {text: "No stop-loss", tone: "warning", why: why, details: detail};   // a server stop only alerts: nothing sells at Groww
    return unknown;
  }

  function rowOf(h, prot) {
    var sym = text(h.symbol), pl = F.signed(h.pl, "inr"), pct = F.signed(h.pl_pct, "pct");
    return {symbol: sym || NA, name: text(h.name) || NA, kind: text(h.kind) || "equity",
      shares: F.number(h.qty), sharesNum: numOrNull(h.qty), buy: F.inr(h.avg_price), buyNum: numOrNull(h.avg_price),
      price: F.inr(h.price), priceNum: numOrNull(h.price), value: F.inr(h.value), valueNum: numOrNull(h.value),
      pl: {text: pl.text, tone: pl.tone}, plPct: pct.text, plValue: numOrNull(h.pl),
      stop: sym ? stopOf(sym, prot) : {text: "Not known", tone: "none", why: "", details: []}};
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

  // What the holdings answer is, in the words refreshReason also uses: "unlinked", "groww" (the engine's error text), "load" (the answer did not
  // arrive or has no list and no words), "none" (no holdings) or "ok".
  function kindOf(d) {
    if (!d) return "load";
    if (d.linked === false) return "unlinked";
    if (!Array.isArray(d.holdings)) return text(d.error) ? "groww" : "load";
    return d.holdings.length ? "ok" : "none";
  }

  function stopSetting(st, kind) {
    var s = st && isObj(st.settings) ? st.settings : null, c = st && isObj(st.connections) ? st.connections : null;
    var on = s && typeof s.groww_gtt_stops === "boolean" ? s.groww_gtt_stops : null;
    if (on === null) return {on: null, line: "The stop-loss setting could not be read." + CHANGE_AT};
    if (!on) return {on: false, line: "Stop-losses at Groww are off." + CHANGE_AT};
    // switched on, but with no holdings to keep a stop for the card must not say one is kept
    if (kind === "unlinked") return {on: true, line: "Stop-losses at Groww are switched on, but Groww is not linked, so none can be kept there." + CHANGE_AT};
    if (kind === "groww" || kind === "load") return {on: true, line: "Stop-losses at Groww are switched on; whether they are in place could not be checked." + CHANGE_AT};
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
    var base = {asOf: null, rows: [], unpricedLine: null, line: "", cooldown: cool, canRefreshFromGroww: false, stopSetting: stopSetting(stRaw, kindOf(d)),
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
    var unpriced = HT.unpricedCount(d);
    var noneWorth = unpriced >= rows.length;
    var pl = noneWorth ? {text: NA, tone: "none"} : F.signed(d.pl, "inr"), pct = noneWorth ? {text: NA} : F.signed(d.pl_pct, "pct");

    var value = {label: "Value of holdings", icon: "value", value: noneWorth ? NA : F.inr(d.value), tone: "none", sub: HT.unpricedSub(unpriced),
      freshness: fresh.state === "stale" ? {state: "stale", asOf: fresh.asOf, now: fresh.now} : fresh};
    var invested = {label: "Invested", icon: "holdings", value: F.inr(d.invested), sub: "what you paid, all holdings", tone: "none"};
    var change = {label: "Profit or loss", icon: "change", value: pl.text, tone: pl.tone, sub: HT.plSub(pl.text, pct.text)};
    var c = HT.cash(d, now), cash = {label: "Cash", icon: "cash", value: c.value, sub: c.sub, tone: "none"};

    var counts = {p: 0, n: 0, u: 0};
    rows.forEach(function (r) { if (r.stop.text === "Protected") counts.p++; else if (r.stop.text === "No stop-loss") counts.n++; else counts.u++; });
    var summary = prot ? {known: true, protected: counts.p, none: counts.n, unknown: counts.u,
      line: counts.p + " protected · " + counts.n + " without a stop-loss" + (counts.u > 0 ? " · " + counts.u + " not known" : "")}
      : {known: false, protected: null, none: null, unknown: null, line: saved ? "Stop-loss status is not known for saved figures." : "Stop-loss status is not known."};

    var reason = refreshReason("ok", stRaw, cool);
    // the engine's own chain for the time its figures are from (App.portfolio_analysis: prices_as_of, else at, else saved_at)
    return Object.assign({}, base, {asOf: text(d.prices_as_of) || text(d.at) || text(d.saved_at), state: "ready", kind: "ok", message: "", freshness: fresh, line: HF.statement(d, fa, now), stats: [value, invested, change, cash],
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
  // `kind` is the holdings answer's kind (kindOf): with no history, a portfolio that is not linked says so instead of "no history yet".
  function chart(eq, now, kind) {
    var d = dataOf(eq);
    if (!d || !Array.isArray(d.days)) return {state: "error", message: ERROR_TEXT, points: [], invested: null, tabs: [], investedNote: ""};
    var pts = [], inv = [];
    d.days.forEach(function (x) {
      if (!isObj(x) || typeof x.day !== "string") return;
      if (isNum(x.value)) pts.push({t: x.day, v: x.value});
      if (isNum(x.invested)) inv.push({t: x.day, v: x.invested});
    });
    if (!pts.length) return {state: "empty", message: kind === "unlinked" ? "Groww is not linked" : "No value history yet", points: [], invested: null, tabs: [], investedNote: ""};
    var tabs = [{id: "value", label: "Value"}];
    if (inv.length >= 2) tabs.push({id: "invested", label: "Invested vs value"});
    return {state: "ready", message: "", points: pts, invested: inv.length >= 2 ? inv : null, tabs: tabs,
      investedNote: "Invested counts every holding; value counts only holdings with a price."};
  }

  // ================= allocation, news, returns, dividends, realised profit and the report import =================================
  var MAX_IMPORT_BYTES = 3 * 1000 * 1000;   // inside the engine's limit (a decoded report of at most 3 MiB, sent as base64 in a body of at most 4 MiB)
  var BAD_TYPE = "Choose a Groww report: a PDF or an Excel file.";

  function arr(v) { return Array.isArray(v) ? v.filter(isObj) : null; }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }
  function count(v) { return isNum(v) && v >= 0 && Math.floor(v) === v ? v : null; }

  // ---- allocation: the engine's own shares for the chosen basis, its own amounts, the six largest sectors ----------------------------
  function shareRows(rows, basis, noun) {
    var shareKey = basis === "invested" ? "share_invested" : "share_current", amountKey = basis === "invested" ? "invested" : "current";
    return rows.map(function (r) {
      var n = count(r.count), share = numOrNull(r[shareKey]);
      var label = (text(r.name) || NA) + (n === null ? "" : " · " + plural(n, noun, noun + "s"));
      var pct = F.pct(share), amt = F.inr(r[amountKey]);
      return {label: label, value: share, text: pct === NA ? NA : pct + " · " + amt, bySort: share};
    });
  }
  function bySharesDesc(rows, basis) {   // sorting only; the engine's "Others" stays last
    var key = basis === "invested" ? "share_invested" : "share_current";
    var named = rows.filter(function (r) { return r.name !== "Others"; }).map(function (r, i) { return {r: r, i: i}; });
    named.sort(function (a, b) {
      var x = numOrNull(a.r[key]), y = numOrNull(b.r[key]);
      if (x === null || y === null) return x === y ? a.i - b.i : (x === null ? 1 : -1);
      return y - x || a.i - b.i;
    });
    return named.map(function (x) { return x.r; }).concat(rows.filter(function (r) { return r.name === "Others"; }));
  }
  function analysis(raw, basis) {
    basis = basis === "invested" ? "invested" : "current";
    var d = dataOf(isObj(raw) ? raw.analysis : null);
    var base = {state: "error", message: ERROR_TEXT, basis: basis, asOf: null, summary: "", asset: null, cap: null, sector: null, notes: []};
    if (!d) return base;
    if (d.available === false) {
      var why = text(d.message) || NA;
      return Object.assign(base, {state: "empty", message: why, retry: /has not loaded yet/.test(why)});   // the engine answers this until the holdings have been read: asking again can help
    }
    var asset = arr(d.asset), cap = arr(d.cap), sector = arr(d.sector);
    if (d.available !== true || !asset || !cap || !sector) return base;
    var named = sector.filter(function (r) { return r.name !== "Others"; }).length;
    var ordered = bySharesDesc(sector, basis), shown = ordered.filter(function (r) { return r.name !== "Others"; }).slice(0, 6).concat(ordered.filter(function (r) { return r.name === "Others"; }));
    var hidden = named > 6 ? named - 6 : 0;
    var notes = [];
    if (d.caps_known === false) notes.push("The market-cap lists could not be read, so every stock shows as Other.");
    if (d.sectors_known === false) notes.push("The sector list could not be read, so every stock shows as Others.");
    if (Array.isArray(d.unpriced) && d.unpriced.length) notes.push("Counted at what you paid (no price yet): " + d.unpriced.filter(function (x) { return text(x); }).join(", ") + ".");
    if (hidden) notes.push("Showing the six largest sectors; " + hidden + " more are not listed.");
    var list = function (caption, rows, noun) { return {caption: caption, empty: "Nothing to show", rows: shareRows(rows, basis, noun)}; };
    var nh = count(d.holdings), ns = count(d.stocks);
    return {state: "ready", message: "", basis: basis, asOf: text(d.as_of), summary: (nh === null ? "" : plural(nh, "holding", "holdings")) + (ns === null ? "" : (nh === null ? "" : " · ") + plural(ns, "stock", "stocks")) + (nh === null && ns === null ? "" : " · ") + "from your Groww holdings",
      asset: list("Asset class", asset, "holding"), cap: list("Market cap", cap, "stock"), sector: list("Sector", shown, "stock"), notes: notes,
      definition: "Large cap is the NIFTY 100, mid cap the NIFTY Midcap 150, small cap the NIFTY Smallcap 250; anything else is Other. Sector is NSE's industry for NIFTY 500 stocks; the rest are Others. Market cap and sector cover stocks only."};
  }

  // ---- news on the holdings: an input to research ---------------------------------------------------------------------------------------
  var SAFE_LINK = /^https?:\/\/[A-Za-z0-9][^\s\/?#@]*(?:[\/?#]\S*)?$/i;
  function safeLink(v) { return typeof v === "string" && SAFE_LINK.test(v) ? v : null; }
  function news(raw, now, opts) {
    now = typeof now === "number" ? now : null;   // no clock: the full date, never the real one
    var hide = isObj(opts) && opts.hideChange === true;   // the day change compares the holdings price with the previous close: only meaningful on a fresh read
    var d = dataOf(isObj(raw) ? raw.news : null);
    if (!d || !Array.isArray(d.items)) return {state: "error", message: ERROR_TEXT, items: [], note: "", asOf: null};
    var items = d.items.filter(isObj).map(function (n) {
      var tag = n.tag === "positive" || n.tag === "negative" ? n.tag : "neutral", ch = F.signed(n.change_pct, "pct");
      return {symbol: text(n.symbol) || NA, name: text(n.name) || "", title: text(n.title) || NA, tag: tag, source: text(n.source) || "", time: F.ist(n.published, now), href: safeLink(n.link),
        change: hide ? null : {text: ch.text, tone: ch.tone}};
    });
    var note = text(d.note) || "";
    if (!items.length) return {state: "empty", message: note || "No recent news on your holdings.", items: [], note: note, asOf: text(d.as_of)};
    return {state: "ready", message: "", items: items, note: note, asOf: text(d.as_of), changeHidden: hide};
  }

  // How fresh the allocation is, from the analysis's OWN as-of: fresh only when it is the holdings' as-of (so it was built from the figures
  // shown above), stale when it is older than them or the holdings are a saved copy, otherwise not verified. A later holdings load never makes it fresh.
  function allocationFreshness(asOf, hm) {
    var a = F.toMs(asOf);
    if (a === null || !isObj(hm) || hm.state !== "ready" || !isObj(hm.freshness)) return {state: "unverified", asOf: a === null ? null : asOf};
    if (hm.freshness.state === "stale") return {state: "stale", asOf: asOf, why: hm.freshness.why || "saved figures"};
    var h = F.toMs(hm.asOf);
    if (h === null || hm.freshness.state !== "fresh") return {state: "unverified", asOf: asOf};
    if (a === h) return {state: "fresh", asOf: asOf};
    if (a < h) return {state: "stale", asOf: asOf, why: "older than the holdings shown"};
    return {state: "unverified", asOf: asOf};
  }

  // ---- the imported reports ------------------------------------------------------------------------------------------------------------------
  function day(s) { return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? F.istDay(s + "T00:00:00+05:30") : "time not known"; }
  function period(a, b) { return day(a) + " to " + day(b); }
  function gapOf(g) {
    var s = F.signed(g, "pct");
    if (s.text === NA) return {text: NA, tone: "none"};
    var word = s.tone === "profit" ? " ahead" : s.tone === "loss" ? " behind" : " level";
    return {text: s.text.replace(/%$/, " pts") + word, tone: s.tone};
  }
  function importedLine(at, now) { return F.isTime(at) ? "Imported " + F.ist(at, now) + "." : "Import time not known."; }
  var NEED_PNL = "Import your Groww Stocks P&L report (xlsx) to see this.", NEED_DIV = "Import your Groww Dividend Report (PDF) to see this.";

  // "Did my shares beat the index fund?" (monthly_report.py): every figure and every sentence about what is missing is the engine's.
  function whole(v) { return isNum(v) ? Math.round(v) : v; }   // shown to the rupee
  function money(v) { var s = F.signed(whole(v), "inr"); return {text: s.text, tone: s.tone}; }
  function place(v) {
    var s = money(v);
    if (s.text === NA) return {text: NA, tone: "none"};
    return s.tone === "profit" || s.tone === "loss" ? {text: F.inr(Math.abs(whole(v))) + (s.tone === "profit" ? " ahead of the fund" : " behind the fund"), tone: s.tone} : {text: "Level with the fund", tone: "flat"};
  }
  function monthly(m) {
    if (!isObj(m)) return null;
    var words = function (l) { return Array.isArray(l) ? l.filter(function (x) { return text(x); }) : []; };   // sentences: arr() keeps only objects
    if (m.state !== "ready") return {state: "waiting", why: words(m.why), last: isObj(m.last) ? "Last complete month, to " + day(m.last.to) + ": " + place(m.last.lead).text + "." : ""};
    var names = function (l) { return (arr(l) || []).map(function (s) { return {name: text(s.name) || NA, lead: money(s.lead)}; }); };
    var ch = isObj(m.month) ? money(m.month.change) : null, notes = words(m.notes);
    if (m.as_of !== m.to) notes.push("Shares you still hold are priced on " + day(m.as_of) + ".");
    if (m.few_months === true) notes.push("A month or two proves nothing: judge this after a year.");
    return {state: "ready", headline: place(m.lead), to: day(m.to), fundLabel: text(m.fund_label) || "index", yours: money(m.yours), fund: money(m.fund),
      month: ch && ch.text !== NA ? {since: day(m.month.since), change: {text: ch.tone === "profit" || ch.tone === "loss" ? F.inr(Math.abs(whole(m.month.change))) + (ch.tone === "profit" ? " better" : " worse") : "no change", tone: ch.tone}} : null,
      helped: names(m.helped), hurt: names(m.hurt), large: (arr(m.large) || []).map(function (s) { return {name: text(s.name) || NA, share: F.pctWhole(s.share)}; }),
      charges: F.inr(whole(m.charges)), dividends: F.inr(whole(m.dividends)), notes: notes};
  }

  function reports(raw, now) {
    now = typeof now === "number" ? now : null;
    var d = dataOf(isObj(raw) ? raw.reports : null);
    var tile = function (value, sub, tone) { return {label: "Realised profit", icon: "change", value: value, sub: sub, tone: tone || "none"}; };
    if (!d) {
      var e = {state: "error", message: ERROR_TEXT};
      return {returns: e, dividends: Object.assign({}, e), realised: Object.assign({tile: tile(NA, "Could not load this")}, e), skipped: []};
    }
    var skipped = Array.isArray(d.skipped) ? d.skipped.filter(function (x) { return text(x); }) : [];
    // returns
    var rt = d.returns, returns;
    if (!isObj(d.pnl)) returns = {state: "empty", message: NEED_PNL};
    else if (!isObj(rt) || rt.available !== true) returns = {state: "empty", message: "The return could not be worked out from this report."};
    else {
      var head = F.signed(rt.xirr, "pct");
      returns = {state: "ready", message: "", headline: {text: head.text, tone: head.tone}, period: period(rt.from, rt.to), bought: F.inr(rt.bought), withDividends: rt.with_dividends === true,
        rows: (arr(rt.benchmarks) || []).map(function (b) { var x = F.signed(b.xirr, "pct"); return {label: text(b.label) || NA, xirr: {text: x.text, tone: x.tone}, gap: gapOf(b.gap)}; }),
        skipped: skipped.length ? "Not shown (its price history is too short for this period): " + skipped.join(", ") + "." : "", monthly: monthly(d.monthly), imported: importedLine(d.pnl.imported_at, now)};
    }
    // dividends
    var dv = d.dividends, dividends;
    if (!isObj(dv)) dividends = {state: "empty", message: NEED_DIV};
    else {
      var qs = (arr(dv.quarters) || []).slice(-8).reverse();
      var np = count(dv.count), ns = count(dv.stocks);
      dividends = {state: "ready", message: "", total: F.inr(dv.total),
        line: (np === null ? "" : plural(np, "payment", "payments")) + (ns === null ? "" : (np === null ? "" : " from ") + plural(ns, "stock", "stocks")) + (np === null && ns === null ? "" : " · ") + "report covers " + period(dv.from, dv.to),
        quarters: {caption: "By quarter, newest first", empty: "No dividends in the report", rows: qs.map(function (q) { return {label: (text(q.label) || NA) + (isNum(q.year) ? " " + q.year : ""), value: numOrNull(q.amount), text: F.inr(q.amount)}; })},
        top: (arr(dv.by_stock) || []).slice(0, 3).map(function (s) { return {company: text(s.company) || NA, amount: F.inr(s.amount)}; }), imported: importedLine(dv.imported_at, now)};
    }
    // realised profit and charges
    var p = d.pnl, realised;
    if (!isObj(p)) realised = {state: "empty", message: NEED_PNL, tile: tile(NA, "Import the Stocks P&L report")};
    else {
      var rl = F.signed(p.realised, "inr"), un = F.signed(p.unrealised, "inr"), lots = count(p.held_lots);
      realised = {state: "ready", message: "", tile: tile(rl.text, "Realised, " + period(p.from, p.to), rl.tone),
        stats: {realised: {text: rl.text, tone: rl.tone}, period: period(p.from, p.to), unrealised: {text: un.text, tone: un.tone},
          split: (arr(p.split) || []).filter(function (x) { return count(x.lots) > 0; }).map(function (x) { var s = F.signed(x.pnl, "inr"); return {name: text(x.name) || NA, lots: x.lots, pnl: {text: s.text, tone: s.tone}}; }),
          held: (lots === null ? NA : plural(lots, "lot", "lots")) + ", cost " + F.inr(p.held_cost) + ", now " + F.inr(p.held_value) + " (" + un.text + ")"},
        charges: {total: F.inr(p.charges_total), rows: (arr(p.charges) || []).map(function (c) { return {name: text(c.name) || NA, amount: F.inr(c.amount)}; })}, imported: importedLine(p.imported_at, now)};
    }
    return {returns: returns, dividends: dividends, realised: realised, skipped: skipped};
  }

  // ---- the import: the check before sending and the sentence after -----------------------------------------------------------------
  function importCheck(file) {
    if (!isObj(file) || typeof file.name !== "string" || !/\.(pdf|xlsx)$/i.test(file.name)) return BAD_TYPE;
    if (typeof file.size !== "number" || !isFinite(file.size) || file.size < 1) return "That file is empty.";
    if (file.size > MAX_IMPORT_BYTES) return "That file is too large (3 MB at most).";
    return null;
  }
  // The toast after a good import: the engine's own counts and total, never anything read from the file.
  function importResult(a) {
    if (isObj(a) && a.kind === "dividends" && count(a.rows) !== null && isNum(a.total))
      return "Dividend report imported: " + plural(a.rows, "payment", "payments") + ", " + F.inr(a.total) + "." + (a.check === false ? " The rows do not add up to the report's total." : "");
    if (isObj(a) && a.kind === "pnl" && count(a.lots) !== null) return "Profit and loss report imported: " + plural(a.lots, "lot", "lots") + ".";
    return "Report imported.";
  }

  var api = {holdings: holdings, plBars: plBars, chart: chart, pick: RP.pick, RANGES: RP.RANGES, analysis: analysis, allocationFreshness: allocationFreshness, news: news, reports: reports, importCheck: importCheck, importResult: importResult, MAX_IMPORT_BYTES: MAX_IMPORT_BYTES};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.PortfolioModel = api; }
})();
