// The Strategy lab's view model, part 3: the signal lab by horizon, the factor screen and the investor deals backtest. Pure: it picks, counts, sorts and formats; it
// never adds, averages, subtracts or derives a figure, never infers a verdict from a number (the word is the engine's, mapped by StrategyModel.research) and never
// computes what the engine did not (the deals histogram of today's page subtracts the cost in the browser: it is left out; the engine's own post-charges means,
// medians and hit rates are shown). A missing or non-finite value reads Not available. Engine text is kept as given; every render escapes it.
//   horizon(signalLab, asked)              -> string|null
//   signals(stateResult, h, now)           -> {state, message?, line, summary, bias, tabs, rows, bars, timing, cost, job, note?}
//   screen(stateResult, now)               -> {state, message?, line, notes, fundamentals, rows, job}
//   deals(stateResult, now)                -> {state, message?, line, sides, people, byWho, outcomes, job}
// Units (engine facts 17 to 20): `ic` is a rank correlation and `t_stat` a t-statistic: unitless; `top_minus_bottom`, `top_beats_index_share`, `deflated_sharpe` (a
// probability), `round_trip_cost`, `ic_positive_share`, `mean_excess`, `median_excess`, `hit_rate`, `excess`, `ret_*`, `vol_60d` (annualised), `pct_from_52w_high`, `roe` are
// FRACTIONS; `cost_bps` and `slippage` are basis points; `entry_price` is rupees; `debt_to_equity` is a ratio (x); `pe` a plain multiple; `score` the engine's own ranking
// number; counts are counts. The spread of the signal lab and the excess of a deal are BEFORE charges; a buy's mean, median and hit rate in the deals backtest are AFTER
// the round-trip cost; a sell's are the stock against the index afterwards (right when it lagged).
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;
  var SM = isNode ? require("./strategy-model.js") : window.IDEV.StrategyModel;

  var NA = F.NA, MINUS = "−", ERROR_TEXT = "Could not load this. Try again.";
  var LABELS = {"5": "Next week", "20": "Next month", "60": "Next quarter"};
  var BUY = "Buys, after charges", SELL = "Sells: the stock against the index afterwards (right when it lagged)";

  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : null; }
  function dataOf(r) { return isObj(r) && r.ok === true && isObj(r.data) ? r.data : null; }
  function count(v) { return isNum(v) && v >= 0 && Math.floor(v) === v ? F.number(v) : NA; }
  function sgn(v, d) { return isNum(v) ? (v > 0 ? "+" : v < 0 ? MINUS : "") + Math.abs(v).toFixed(d) : NA; }   // a unitless figure with its sign: rounding to the places shown, nothing derived
  function day(v) { return F.day(v) || NA; }
  function market(raw) {   // the engine clears the screen and the deals backtest when the market is switched (not the signal lab), so only their empty states say which market the dashboard is on
    var m = isObj(raw.settings) ? raw.settings.market : null;
    return m === "in" ? " Switching the market clears it. The market is India now." : m === "us" ? " Switching the market clears it. The market is the US now." : "";
  }
  function empty(raw, what, kind, now, clears) {
    return SM.emptyState(raw, kind, "No " + what + " has been run since the dashboard last started. Run one from the Research tab on the current dashboard." + (clears ? market(raw) : ""), now);
  }

  // ---- the signal lab ----------------------------------------------------------------------------------------------------------
  function horizon(signalLab, asked) {
    var hs = isObj(signalLab) && Array.isArray(signalLab.horizons) ? signalLab.horizons.filter(function (h) { return isNum(h) && Math.floor(h) === h && h > 0; }) : [];
    if (!hs.length) return null;
    if (typeof asked === "string") for (var i = 0; i < hs.length; i++) if (String(hs[i]) === asked) return asked;
    return hs.indexOf(20) >= 0 ? "20" : String(hs[0]);
  }

  function signalRow(key, info, s) {
    var sum = isObj(s) ? s : {}, spread = F.signed(sum.top_minus_bottom, "pct");
    return {key: key, label: text(info.label) || key, family: text(info.family) || NA, about: text(info.about) || NA,
      ic: sgn(sum.ic, 3), t: sgn(sum.t_stat, 2), tValue: isNum(sum.t_stat) ? sum.t_stat : null, spread: spread.text, beatIndex: F.pct(sum.top_beats_index_share), odds: F.pctWhole(sum.deflated_sharpe),
      periods: count(sum.periods), verdict: SM.research(sum.verdict, "signal")};
  }

  function signals(stateResult, h, now) {
    var raw = dataOf(stateResult);
    if (!raw || !has(raw, "signal_lab")) return {state: "error", message: ERROR_TEXT};
    var sl = raw.signal_lab;
    if (!isObj(sl) || !Array.isArray(sl.horizons) || !sl.horizons.length) return empty(raw, "signal lab", "signal_lab", now, false);
    var cur = horizon(sl, h);
    var tabs = sl.horizons.filter(function (x) { return isNum(x); }).map(function (x) { var k = String(x); return {h: k, label: LABELS[k] || k + " trading days", current: k === cur}; });
    var cost = isNum(sl.round_trip_cost) ? F.pct(sl.round_trip_cost) : NA;
    var line = [text(sl.universe) || NA, (isNum(sl.with_history) ? F.number(sl.with_history) : NA) + " of " + (isNum(sl.universe_size) ? F.number(sl.universe_size) : NA) + " stocks",
      day(sl.start) + " to " + day(sl.end), "charges " + cost + " a round trip", "run at " + F.ist(sl.at, now)].join(" · ");
    var summary = text(sl.summary) || NA;
    var warn = Array.isArray(sl.membership_warnings) ? sl.membership_warnings.filter(function (w) { return text(w); }) : [];
    var flat = "Today's members only, which flatters trend signals";
    var bias = [sl.point_in_time === true ? "Point-in-time members" : summary.indexOf(flat) >= 0 ? "" : flat].concat(warn).filter(function (x) { return x !== ""; }).join(". ");   // the engine's headline already says it when it is true
    var infos = isObj(sl.signals) ? sl.signals : {}, res = isObj(sl.results) && isObj(sl.results[cur]) ? sl.results[cur] : null;
    var rows = res ? Object.keys(res).map(function (k) { return signalRow(k, isObj(infos[k]) ? infos[k] : {}, res[k]); }) : [];
    rows.sort(function (a, b) { return (b.tValue === null ? -Infinity : b.tValue) - (a.tValue === null ? -Infinity : a.tValue); });
    var bars = rows.filter(function (r) { return r.tValue !== null; }).map(function (r) { return {label: r.label, value: r.tValue, text: r.t, tone: r.verdict.tone === "profit" ? "profit" : r.verdict.tone === "loss" ? "loss" : "none"}; });
    var tm = isObj(sl.index_timing) && isObj(sl.index_timing[cur]) ? sl.index_timing[cur] : null, timing = null;
    if (tm && isNum(tm.difference) && isObj(tm.above) && isObj(tm.below)) {
      timing = "When " + (text(sl.benchmark_symbol) || NA) + " was above its 200-day average it returned " + F.signed(tm.above.mean, "pct").text + " over the next " + cur + " trading days on average (" + count(tm.above.n) +
        " periods), against " + F.signed(tm.below.mean, "pct").text + " when below (" + count(tm.below.n) + "); the engine's difference " + F.signed(tm.difference, "pct").text + ", t " + sgn(tm.t_stat, 2) + ".";
    }
    var out = {state: "ready", line: line, summary: summary, bias: bias, tabs: tabs, rows: rows, bars: bars, timing: timing,
      cost: "The verdict sets each signal's top-minus-bottom spread against the " + cost + " round-trip charges: a significant spread that does not beat them reads too small to trade. The spread shown is before charges.",
      job: SM.jobLine(raw, "signal_lab", sl.at, now), horizon: cur};
    if (!rows.length) out.note = "The engine has no results for the " + (cur === null ? "chosen" : cur + "-day") + " horizon.";
    return out;
  }

  // ---- the factor screen ------------------------------------------------------------------------------------------------------
  function screen(stateResult, now) {
    var raw = dataOf(stateResult);
    if (!raw || !has(raw, "screen")) return {state: "error", message: ERROR_TEXT};
    var s = raw.screen;
    if (!isObj(s) || !Array.isArray(s.top)) return empty(raw, "factor screen", "screen", now, true);
    var fx = isObj(s.fundamentals) ? s.fundamentals : null;
    var line = [text(s.universe) || NA, count(s.eligible) + " eligible of " + count(s.scored) + " scored", count(s.errors) + " without data", "run at " + F.ist(s.at, now)].join(" · ");
    var notes = [];
    if (text(s.filters_note)) notes.push(s.filters_note);
    if (s.bands_applied === true) notes.push(count(s.band_skipped) + " skipped for a 2% or 5% price band");
    if (s.filters_applied === true) notes.push(count(s.filter_skipped) + " held back by the buy filters");
    if (fx) notes.push("Quality and value use today's figures from " + (text(fx.source) || NA) + ": " + count(fx.excluded) + " excluded, " + count(fx.missing) + " without data. Not backtested.");
    var rows = s.top.filter(isObj).map(function (r) {
      var o = {rank: count(r.rank), symbol: text(r.symbol) || NA, name: text(r.name) || NA, industry: text(r.industry) || NA, r12_1: F.signed(r.ret_12_1, "pct").text, r6m: F.signed(r.ret_6m, "pct").text,
        r1m: F.signed(r.ret_1m, "pct").text, vol: F.pct(r.vol_60d), from52w: F.pct(r.pct_from_52w_high), score: isNum(r.score) ? (r.score < 0 ? MINUS : "") + Math.abs(r.score).toFixed(2) : NA,   // the engine's ranking number to two places, as the screen prints it
        band: text(r.band) || NA, flags: Array.isArray(r.filter_flags) && r.filter_flags.length ? r.filter_flags.filter(function (f) { return text(f); }).join(", ") : "None"};
      if (fx) {
        o.roe = F.pct(r.roe); o.pe = isNum(r.pe) ? F.number(r.pe) : NA;
        o.de = r.financial === true ? "bank or finance" : isNum(r.debt_to_equity) ? F.number(r.debt_to_equity) + "×" : NA;
        if (r.no_fundamentals === true) o.note = "no fundamentals";
      }
      return o;
    });
    return {state: "ready", list: text(s.universe), line: line, notes: notes, fundamentals: !!fx, rows: rows, job: SM.jobLine(raw, "screen", s.at, now)};
  }

  // ---- the investor deals backtest --------------------------------------------------------------------------------------------
  function horizonsOf(by) {
    var hs = [];
    ["Purchase", "Sale"].forEach(function (side) { if (isObj(by[side])) Object.keys(by[side]).forEach(function (h) { if (/^\d+$/.test(h) && hs.indexOf(h) < 0) hs.push(h); }); });
    return hs.sort(function (a, b) { return +a - +b; });
  }
  function cell(v) { var s = F.signed(v, "pct"); return {text: s.text, tone: s.tone}; }

  function deals(stateResult, now) {
    var raw = dataOf(stateResult);
    if (!raw || !has(raw, "backtest")) return {state: "error", message: ERROR_TEXT};
    var b = raw.backtest;
    if (!isObj(b) || !isObj(b.summary)) return empty(raw, "investor deals backtest", "backtest", now, true);
    var sm = b.summary, who = text(sm.investor) || NA;
    if (!(sm.priced > 0)) return {state: "empty", message: "No priced deals for " + who + " in that window."};
    var line = [who + " against " + (text(sm.benchmark) || NA), count(sm.priced) + " of " + count(sm.deals) + " deals priced", count(b.days) + " days back",
      "charges " + (isNum(sm.cost_bps) ? F.number(sm.cost_bps) : NA) + " bps a round trip", "run at " + F.ist(b.at, now)].join(" · ");
    var by = isObj(sm.by_side) ? sm.by_side : {}, hs = horizonsOf(by), sides = [];
    [["Purchase", BUY, true], ["Sale", SELL, false]].forEach(function (d) {
      var per = isObj(by[d[0]]) ? by[d[0]] : {};
      hs.forEach(function (h) {
        if (!isObj(per[h])) return;
        var mean = cell(per[h].mean_excess), med = cell(per[h].median_excess);
        sides.push({side: d[1], buy: d[2], h: h, n: count(per[h].n), mean: d[2] ? mean : {text: mean.text, tone: "none"}, median: d[2] ? med : {text: med.text, tone: "none"}, hit: F.pct(per[h].hit_rate)});
      });
    });
    var longest = hs.length ? hs[hs.length - 1] : null, people = [];
    if (isObj(sm.investors) && longest !== null) {
      Object.keys(sm.investors).forEach(function (name) {
        var sub = sm.investors[name], sb = isObj(sub) && isObj(sub.by_side) ? sub.by_side : {};
        var buy = isObj(sb.Purchase) && isObj(sb.Purchase[longest]) ? sb.Purchase[longest] : null, sell = isObj(sb.Sale) && isObj(sb.Sale[longest]) ? sb.Sale[longest] : null;
        people.push({name: name, priced: isObj(sub) ? count(sub.priced) : NA, h: longest, buys: buy ? count(buy.n) : NA, buysMean: buy ? cell(buy.mean_excess) : {text: NA, tone: "none"}, buysHit: buy ? F.pct(buy.hit_rate) : NA,
          sells: sell ? count(sell.n) : NA, sellsHit: sell ? F.pct(sell.hit_rate) : NA});
      });
    }
    var byWho = isObj(sm.by_client_type) ? Object.keys(sm.by_client_type).map(function (k) { var r = sm.by_client_type[k]; return {who: k, n: isObj(r) ? count(r.n) : NA, mean: isObj(r) ? cell(r.mean_excess) : {text: NA, tone: "none"}}; }) : [];
    var outcomes = (Array.isArray(b.outcomes) ? b.outcomes : []).filter(isObj).map(function (o) {
      var ex = isObj(o.excess) ? o.excess : {};
      return {symbol: text(o.ticker) || NA, investor: text(o.investor) || NA, side: text(o.transaction) || NA, date: day(o.transaction_date), entry: day(o.entry_date), price: F.inr(o.entry_price),
        size: text(o.size) || NA, excess: hs.map(function (h) { return {h: h, text: F.signed(ex[h], "pct").text}; }), error: text(o.error)};
    });
    return {state: "ready", line: line, sides: sides, people: people, peopleHorizon: longest, byWho: byWho, byWhoHorizon: hs.length === 1 ? hs[0] : null, outcomes: outcomes, job: SM.jobLine(raw, "backtest", b.at, now)};
  }

  // ---- a result as a file, and the way to the Screener ----------------------------------------------------------------------------------
  function fileName(kind, v) { var n = (typeof v === "string" ? v : "").replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80); return kind + "-" + (n || "result") + ".json"; }
  // {name, text} of the "screen" or the "deals" result in the state answer, its object written out as it came; null when that result is not there
  function exportOf(key, state) {
    var s = isObj(state) ? state : {};
    if (key === "screen" && isObj(s.screen) && Array.isArray(s.screen.top)) return {name: fileName("screen", s.screen.universe), text: JSON.stringify(s.screen, null, 2)};
    if (key === "deals" && isObj(s.backtest) && isObj(s.backtest.summary)) return {name: fileName("backtest", s.backtest.summary.investor), text: JSON.stringify(s.backtest, null, 2)};
    return null;
  }
  // the Screener's page for the same list with its Momentum leaders preset, or null when the Screener itself would not open that list with it
  function screenerLink(list, Screener, Address) {
    if (typeof list !== "string" || !Screener || typeof Screener.fromAddress !== "function") return null;
    var want = {u: list, p: "momentum"}, got = Screener.fromAddress(want);
    return got.list === list && got.preset === "momentum" ? Address.build("screener", want) : null;
  }

  var api = {exportOf: exportOf, screenerLink: screenerLink, horizon: horizon, signals: signals, screen: screen, deals: deals, BUY: BUY, SELL: SELL};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.StrategyTools = api; }
})();
