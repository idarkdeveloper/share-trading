// The Replay page's view model, part 2: an open replay. Pure: it picks, counts and formats; it never adds, subtracts, multiplies or derives a figure. Every number shown is a field the
// engine supplied (rupees, or a fraction since the replay's start), passed through Format; a missing or non-finite value reads Not available. Engine text (the replay's name, company names,
// the engine's own summary sentences, an error) is kept as given; every render escapes it. Allowed here, as the plan's constraints say: picking, sorting, counting rows ("N trading days since the
// start" is race.dates.length - 1), comparing a value with a limit (a replay that spans at least 365 days shows the engine's a-year figure), choosing which engine series to draw.
//   read(result, slug)             -> {state: "ready", snap} | {state: "error", message, status, retry, home}   the snapshot, from a Loader result
//   head(snap)                     -> {title, line, ended, day}
//   controls(snap, ctx)            -> {show, step: {disabled, why?}, end: {disabled, why?}, stoppedLine, daysLine}
//   tiles(snap)                    -> [{label, value, sub, tone}]            You, Agent (rules), Nifty (<benchmark>)
//   race(snap)                     -> {title, lines: [{label, points, style}], note, empty}
//   summary(snap)                  -> null | {title, asOf, lines, bottom, table, emptyText}
//   scorecard(snap)                -> null | {period, note, cols, graded}
//   next(snap)                     -> null | {error} | {lines, note, hindsight}
//   followed(result)               -> {state: "ready"|"error", text, errors, message}
// A result is a Loader result ({ok, data} or {ok: false, status, message}).
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;
  var Base = isNode ? require("./replay-model.js") : window.IDEV.ReplayModel;

  var NA = F.NA, ERROR_TEXT = Base.ERROR_TEXT;
  var SLUG = /^[a-z0-9-]{1,40}$/;
  var DAY = /^\d{4}-\d{2}-\d{2}$/;
  var LEAD = "Deals you could have followed: ";
  var START_LINE = "The race chart starts after the first step.";
  var NO_STOCKS = "Neither portfolio holds any stock right now.";
  var NEXT_NOTE = "Each portfolio held unchanged from the end of the replay to today.";
  var HINDSIGHT = "This uses prices after the replay date, so it is hindsight. It is shown only because the replay has ended.";
  var WHO = {you: "You", agent: "Agent (rules)"};

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function realDay(v) { return typeof v === "string" && DAY.test(v) && F.day(v) !== null; }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : NA; }
  function dayOr(v) { return F.day(v) || NA; }
  function sg(v, kind) { var s = F.signed(isNum(v) ? v : null, kind); return {text: s.text, tone: s.tone}; }
  function benchmark(snap) { return text(snap && snap.trial && snap.trial.benchmark); }
  function ended(snap) { return isObj(snap) && isObj(snap.trial) && typeof snap.trial.ended === "string" && snap.trial.ended !== ""; }

  // ---- the snapshot ------------------------------------------------------------------------------------------------------------------
  function valid(d, slug) {
    if (!isObj(d) || !isObj(d.trial) || !isObj(d.race) || !isObj(d.tiles)) return false;
    var t = d.trial;
    if (typeof t.slug !== "string" || !SLUG.test(t.slug) || (slug !== undefined && t.slug !== slug)) return false;
    if (!realDay(t.start) || !realDay(t.clock)) return false;
    if (t.ended !== null && t.ended !== undefined && !realDay(t.ended)) return false;
    var r = d.race;
    return Array.isArray(r.dates) && ["you", "agent", "nifty"].every(function (k) { return Array.isArray(r[k]); });
  }
  function read(res, slug) {
    if (isObj(res) && res.ok === true) {
      if (valid(res.data, slug)) return {state: "ready", snap: res.data};
      return {state: "error", message: ERROR_TEXT, status: 0, retry: true, home: false};
    }
    var status = isObj(res) && isNum(res.status) ? res.status : 0;
    var words = isObj(res) && typeof res.message === "string" && res.message.trim() !== "" ? res.message : "";
    // the engine's own words for a refusal (409: a step is running; 404: no such replay); anything else is the generic sentence
    var own = status >= 400 && status < 600 && words !== "" ? words : ERROR_TEXT;
    return {state: "error", message: own, status: status, retry: status !== 404, home: true};
  }

  // ---- the head and the controls -----------------------------------------------------------------------------------------------------
  function head(snap) {
    var t = isObj(snap) && isObj(snap.trial) ? snap.trial : {};
    var line = text(t.universe) + " vs " + benchmark(snap) + " · started " + dayOr(t.start) + " · dividends " + (t.dividends === "cash" ? "taken as cash" : t.dividends === "reinvest" ? "reinvested" : NA);
    var e = ended(snap);
    if (e) line += " · ended " + dayOr(t.ended);
    return {title: text(t.name), line: line, ended: e, day: realDay(t.clock) ? t.clock : null};
  }
  function controls(snap, ctx) {
    ctx = isObj(ctx) ? ctx : {};
    var e = ended(snap), own = ctx.ownJob === true;
    var off = e ? {disabled: true, why: "This replay has ended; it is read-only."} : own ? {disabled: true, why: "Wait for the current action to finish."} : {disabled: false};
    var dates = isObj(snap) && isObj(snap.race) && Array.isArray(snap.race.dates) ? snap.race.dates : null;
    return {show: !e, step: Object.assign({}, off), end: Object.assign({}, off), stoppedLine: ctx.halted === true ? Base.STOPPED : null,
      daysLine: dates ? (dates.length - 1) + " trading days since the start" : NA};
  }

  // ---- the three tiles ---------------------------------------------------------------------------------------------------------------
  function tiles(snap) {
    var tl = isObj(snap) && isObj(snap.tiles) ? snap.tiles : {};
    return [["you", "You"], ["agent", "Agent (rules)"], ["nifty", "Nifty (" + benchmark(snap) + ")"]].map(function (w) {
      var x = isObj(tl[w[0]]) ? tl[w[0]] : {}, r = sg(x.return, "pct");
      var fall = !isNum(x.worst_fall) ? "worst fall " + NA : x.worst_fall === 0 ? "no fall yet" : "worst fall " + F.pct(x.worst_fall);
      return {label: w[1], value: F.inr(isNum(x.value) ? x.value : null), sub: r.text + " · " + fall, tone: r.tone};
    });
  }

  // ---- the race ----------------------------------------------------------------------------------------------------------------------
  function curve(dates, values) {
    var out = [];
    if (!Array.isArray(dates) || !Array.isArray(values)) return out;
    for (var i = 0; i < dates.length && i < values.length; i++) if (isNum(values[i])) out.push({t: dates[i], v: values[i]});
    return out;
  }
  function lines3(snap, from) {
    var dates = from && Array.isArray(from.dates) ? from.dates : [];
    return [{label: "You", points: curve(dates, from && from.you), style: "solid"}, {label: "Agent", points: curve(dates, from && from.agent), style: "dashed"},
      {label: benchmark(snap), points: curve(dates, from && from.nifty), style: "dotted"}];
  }
  function race(snap) {
    var t = isObj(snap) && isObj(snap.trial) ? snap.trial : {}, r = isObj(snap) && isObj(snap.race) ? snap.race : {};
    var note = F.inr(isNum(t.cash) ? t.cash : null) + " each on " + dayOr(t.start);
    var title = "Value of each portfolio, in rupees";
    if (!Array.isArray(r.dates) || r.dates.length < 2) return {title: title, lines: [], note: note, empty: START_LINE};
    return {title: title, lines: lines3(snap, r), note: note, empty: null};
  }

  // ---- the engine's plain summary ---------------------------------------------------------------------------------------------------
  function side(h) {
    if (!isObj(h)) return null;
    var pl = sg(h.pl, "inr"), pp = isNum(h.pl_pct) ? sg(h.pl_pct, "pct") : null;
    return {qty: F.number(isNum(h.qty) ? h.qty : null), value: F.inr(isNum(h.value) ? h.value : null), pl: pl.text + (pp ? " (" + pp.text + ")" : ""), tone: pl.tone};
  }
  function summary(snap) {
    var m = isObj(snap) ? snap.summary : null;
    if (!isObj(m)) return null;
    var table = (Array.isArray(m.table) ? m.table : []).filter(isObj).map(function (r) { return {symbol: text(r.symbol), you: side(r.you), agent: side(r.agent)}; });
    return {title: text(m.title), asOf: dayOr(m.as_of), ended: m.ended === true,
      lines: (Array.isArray(m.lines) ? m.lines : []).filter(isObj).map(function (l) { return {label: text(l.label), text: text(l.text)}; }),
      bottom: typeof m.bottom === "string" && F.shown(m.bottom) !== NA ? m.bottom : null, table: table, emptyText: table.length ? null : NO_STOCKS};
  }

  // ---- the Scorecard -----------------------------------------------------------------------------------------------------------------
  function spanDays(a, b) {
    if (!realDay(a) || !realDay(b)) return null;
    return (Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86400000;
  }
  function stock(x) { return isObj(x) && typeof x.symbol === "string" ? x.symbol + " " + sg(x.pnl, "inr").text : null; }
  function scorecard(snap) {
    if (!ended(snap) || !isObj(snap.scorecard)) return null;
    var t = snap.trial, s = snap.scorecard, span = spanDays(t.start, t.ended), long = span !== null && span >= 365;
    var cols = [["you", "You"], ["agent", "Agent (rules)"], ["nifty", "Nifty (" + benchmark(snap) + ")"]].map(function (w) {
      var x = isObj(s[w[0]]) ? s[w[0]] : {}, r = sg(x.return, "pct"), mine = w[0] !== "nifty";
      var best = mine && isObj(x.best) ? x.best : null, worst = mine && isObj(x.worst) ? x.worst : null, same = best && worst && best.symbol === worst.symbol;
      return {who: w[1], key: w[0], ret: r.text, tone: r.tone, final: F.inr(isNum(x.final) ? x.final : null),
        year: long ? sg(x.cagr, "pct").text + (isNum(x.cagr) ? " a year" : "") : null,
        fall: isNum(x.max_drawdown) ? (x.max_drawdown === 0 ? "no fall" : F.pct(x.max_drawdown)) : NA,
        trades: isNum(x.trades) ? F.number(x.trades) : NA, charges: F.inr(isNum(x.charges) ? x.charges : null),
        dividends: isNum(x.dividends) ? (x.dividends > 0 ? F.inr(x.dividends) : null) : NA,
        only: same ? stock(best) : null, best: best && !same ? stock(best) : null, worst: worst && !same ? stock(worst) : null,
        hit: mine && isNum(x.hit_rate) ? F.pctWhole(x.hit_rate) + " of stocks made money" : null};
    });
    var graded = (Array.isArray(s.claude) ? s.claude : []).filter(isObj).map(function (g) {
      var r = sg(g.return, "pct");
      return {date: dayOr(g.date), action: text(g.action), ticker: text(g.ticker), ret: r.text, tone: r.tone, note: "may include hindsight"};
    });
    return {period: dayOr(t.start) + " to " + dayOr(t.ended), note: t.dividends === "cash" ? " · dividends credited before tax" : "", cols: cols, graded: graded};
  }

  // ---- What happened next ------------------------------------------------------------------------------------------------------------
  function next(snap) {
    var n = isObj(snap) ? snap.next : null;
    if (!ended(snap) || !isObj(n)) return null;
    if (typeof n.error === "string" && n.error.trim() !== "") return {error: n.error};
    if (!Array.isArray(n.dates)) return {error: "What happened next is " + NA.toLowerCase() + "."};
    return {lines: lines3(snap, n), note: NEXT_NOTE, hindsight: HINDSIGHT};
  }

  // ---- Deals you could have followed -------------------------------------------------------------------------------------------------
  function followed(res) {
    if (!isObj(res) || res.ok !== true || !isObj(res.data) || typeof res.data.text !== "string" || res.data.text.trim() === "") return {state: "error", message: ERROR_TEXT, text: null, errors: null};
    var body = res.data.text.indexOf(LEAD) === 0 ? res.data.text.slice(LEAD.length) : res.data.text;
    var errs = (Array.isArray(res.data.errors) ? res.data.errors : []).filter(function (e) { return typeof e === "string" && e.trim() !== ""; });
    return {state: "ready", text: body, errors: errs.length ? errs.join(" · ") : null, message: null};
  }

  var api = {read: read, head: head, controls: controls, tiles: tiles, race: race, summary: summary, scorecard: scorecard, next: next, followed: followed,
    START_LINE: START_LINE, NO_STOCKS: NO_STOCKS, NEXT_NOTE: NEXT_NOTE, HINDSIGHT: HINDSIGHT, WHO: WHO};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ReplayTrialModel = api; }
})();
