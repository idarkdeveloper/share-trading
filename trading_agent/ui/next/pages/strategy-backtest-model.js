// The Strategy lab's view model, part 2: the portfolio backtest of the factor screen against its own comparison, and the "skill or luck" checks the engine ran on
// it. Pure: it picks, counts and formats; it never adds, subtracts, multiplies, rebases or derives a figure, and it never infers a verdict from a number: the
// verdict word is the engine's (validate_factor_backtest's `verdict`), mapped by StrategyModel.research. Every figure is a field the engine supplied, passed through
// Format. A missing or non-finite value reads Not available. Engine text is kept as given; every render escapes it.
//   portfolio(stateResult, now)             -> {state, message?, period, job, chart, table, facts, assumptions, picks, caveat}
//   validation(stateResult, signalLab)      -> {state, message?, verdict, summary, comparison, walk, odds, resample, resampleNote, fan, bias, trials, notServed}
//   (fan: {months, series, last, drops} for components/fan-chart.js, from monte_carlo.fan and drawdown_hist as sent, or null when the six lists do not fit together)
// stateResult is a Loader result ({ok, data} or {ok: false, ...}) holding the shared state read; `now` is the page's clock in ms.
// Units (engine facts 14 and 15): total_return, cagr, max_drawdown, volatility, return, fund_return, probability, loss_probability, the monte-carlo ranges and
// `actual_drawdown` are FRACTIONS (0.25 is 25 percent); every curve value, `capital` and `costs_paid` is in RUPEES (the curves start at `capital`; they are drawn as
// stored, never rebased); `trades`, `months`, `trials`, `periods` and `paths` are counts; `sharpe` and `threshold` are unitless ratios per MONTH, not annualised
// (validation.sharpe: mean over population stdev of the monthly returns); `block` is a number of months.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;
  var SM = isNode ? require("./strategy-model.js") : window.IDEV.StrategyModel;

  var NA = F.NA, ERROR_TEXT = "Could not load this. Try again.";
  var EMPTY = "No portfolio backtest has been run since the dashboard last started. Open “Run it” to start one.";
  var EMPTY_LUCK = "No portfolio backtest has been run since the dashboard last started, so there are no luck checks to show.";
  var NOT_SERVED = "The leakage test, the sealed holdout and the overfitting check run from the server's command line. Their results are not sent to the dashboard.";
  var NO_RUN = "The luck checks did not run for this result.";
  var TOO_FEW = "Too few monthly returns to resample.";

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : null; }
  function dataOf(r) { return isObj(r) && r.ok === true && isObj(r.data) ? r.data : null; }
  function count(v) { return isNum(v) && v >= 0 && Math.floor(v) === v ? F.number(v) : NA; }
  function ratio(v) { return isNum(v) ? F.number(v) : NA; }   // a unitless ratio, as the engine gave it (Format shows at most two decimals)
  function factorOf(raw) { var f = raw && raw.factor_backtest; return isObj(f) && Array.isArray(f.dates) && f.dates.length > 0 ? f : null; }

  function points(dates, values) {
    var out = [];
    if (!Array.isArray(dates) || !Array.isArray(values)) return out;
    for (var i = 0; i < dates.length && i < values.length; i++) if (typeof dates[i] === "string" && isNum(values[i])) out.push({t: dates[i], v: values[i]});
    return out;
  }

  // ---- the portfolio backtest ------------------------------------------------------------------------------------------------
  function statRow(label, s) {
    var b = isObj(s) ? s : {};
    var total = F.signed(b.total_return, "pct"), cagr = F.signed(b.cagr, "pct");
    return {label: label, total: total.text, totalTone: total.tone, cagr: cagr.text, cagrTone: cagr.tone, worst: F.pct(b.max_drawdown), volatility: F.pct(b.volatility)};
  }

  function portfolio(stateResult, now) {
    var raw = dataOf(stateResult);
    if (!raw || !has(raw, "factor_backtest")) return {state: "error", message: ERROR_TEXT};
    var f = factorOf(raw);
    if (!f) return SM.emptyState(raw, "factor_backtest", EMPTY, now);
    var stats = isObj(f.stats) ? f.stats : {}, bench = text(f.benchmark_symbol) || NA, fund = text(f.index_fund_symbol), px = text(f.price_index_symbol);
    var period = [text(f.universe) || NA, "top " + count(f.top), count(f.months) + " monthly rebalances", (text(f.dates[0]) || NA) + " to " + (text(f.dates[f.dates.length - 1]) || NA), "run at " + F.ist(f.at, now)].join(" · ");
    var table = [];
    if (isObj(stats.strategy)) table.push(statRow("Factor portfolio, after charges", stats.strategy));
    if (isObj(stats.benchmark)) table.push(statRow(/^NIFTYBEES/.test(bench) ? "NIFTY 50 with dividends (" + bench + ")" : bench, stats.benchmark));
    if (isObj(stats.equal_weight)) table.push(statRow("Equal weight of the members, no charges", stats.equal_weight));
    if (isObj(stats.index_fund)) table.push(statRow("Index fund for this universe (" + (fund || NA) + ")", stats.index_fund));
    if (isObj(stats.price_index)) table.push(statRow("NIFTY 50 price index, no dividends (" + (px || NA) + ")", stats.price_index));
    var useFund = Array.isArray(f.index_fund) && f.index_fund.length > 0;
    var cmp = useFund ? f.index_fund : f.benchmark;
    var label = useFund ? (fund || "The index fund") + " index fund" : /^NIFTYBEES/.test(bench) ? bench + " (NIFTY 50 with dividends)" : bench;
    var pts = points(f.dates, f.strategy);
    var chart = pts.length ? {title: "Factor portfolio, after charges: value in rupees", points: pts, compare: points(f.dates, cmp), compareLabel: label} : null;
    // every portfolio of the table the engine stores month by month is a line; one with only its totals is named under the chart
    var lines = [], without = [];
    [["Factor portfolio, after charges", "strategy"], [/^NIFTYBEES/.test(bench) ? "NIFTY 50 with dividends (" + bench + ")" : bench, "benchmark"], ["Equal weight of the members, no charges", "equal_weight"],
      ["Index fund for this universe (" + (fund || NA) + ")", "index_fund"], ["NIFTY 50 price index, no dividends (" + (px || NA) + ")", "price_index"]].forEach(function (l) {
      var p = Array.isArray(f[l[1]]) ? points(f.dates, f[l[1]]) : [];
      if (p.length) lines.push({label: l[0], points: p}); else if (isObj(stats[l[1]])) without.push(l[0]);
    });
    if (chart && lines.length > 1) { chart.title = "The portfolios of the table: value in rupees"; chart.lines = lines; chart.without = without; }
    var facts = [
      {label: "Starting money", value: F.inr(f.capital)}, {label: "Charges paid", value: F.inr(f.costs_paid)}, {label: "Trades", value: count(f.trades)},
      {label: "Names held on average", value: isNum(f.avg_names_held) ? F.number(f.avg_names_held) : NA}, {label: "Months fully in cash", value: count(f.months_all_cash)},
      {label: "Stocks with price history", value: isNum(f.with_history) && isNum(f.universe_size) ? F.number(f.with_history) + " of " + F.number(f.universe_size) : NA}
    ];
    var assumptions = [];
    var c = isObj(raw.costs) ? raw.costs : null;
    if (c && c.model === "india_delivery" && isObj(c.examples)) {
      assumptions.push("Charges: " + ["10000", "25000", "100000"].filter(function (k) { return isNum(c.examples[k]); }).map(function (k) {
        return (k === "10000" ? "₹10,000" : k === "25000" ? "₹25,000" : "₹1,00,000") + " " + F.number(c.examples[k]) + " bps";
      }).join(", ") + " a round trip, and " + (isNum(c.slippage_bps_one_way) ? F.number(c.slippage_bps_one_way) : NA) + " bps slippage a side, the engine's Indian delivery cost model.");
    }
    if (text(f.until)) assumptions.push("The test stops before " + f.until + "; nothing on or after that day is used.");
    if (isObj(f.fundamentals)) assumptions.push("Quality and value weights " + F.number(f.fundamentals.quality) + " and " + F.number(f.fundamentals.value) + ", from " + (text(f.fundamentals.source) || NA) + ". " + (text(f.fundamentals.note) || ""));
    var last = Array.isArray(f.picks) && f.picks.length ? f.picks[f.picks.length - 1] : null;
    var picks = isObj(last) && Array.isArray(last.picks) ? {date: text(last.date) || NA, symbols: last.picks.filter(function (s) { return text(s); }), eligible: count(last.eligible)} : null;
    return {state: "ready", period: period, job: SM.jobLine(raw, "factor_backtest", f.at, now), chart: chart, table: table, facts: facts, assumptions: assumptions, picks: picks, caveat: text(f.caveat) || NA};
  }

  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  // ---- the luck checks ------------------------------------------------------------------------------------------------------
  function range(a, b, signed) {
    var f = signed ? function (v) { return F.signed(v, "pct").text; } : F.pct;
    return f(a) + " to " + f(b);
  }

  function validation(stateResult, signalLab, now) {
    var raw = dataOf(stateResult);
    if (!raw || !has(raw, "factor_backtest")) return {state: "error", message: ERROR_TEXT};
    var f = factorOf(raw);
    if (!f) return SM.emptyState(raw, "factor_backtest", EMPTY_LUCK, now);
    var v = isObj(f.validation) ? f.validation : null;
    var bias = [];
    var former = Array.isArray(f.former_members) ? f.former_members : null, missing = Array.isArray(f.missing_history) ? f.missing_history : null, changes = Array.isArray(f.index_changes) ? f.index_changes : null;
    bias.push({label: "Members", value: f.point_in_time === true ? "Point in time: each month ranks that month's members" : f.point_in_time === false ? "Today's members only, which flatters the result" : NA});
    bias.push({label: "Later dropped and included", value: former ? F.number(former.length) : NA});
    bias.push({label: "No price history", value: missing ? (missing.length ? missing.filter(isObj).map(function (m) { return (text(m.symbol) || NA) + ": " + (text(m.why) || NA); }).join("; ") : "None") : NA});
    bias.push({label: "Index changes in the window", value: changes ? F.number(changes.length) : NA});
    var out = {state: "ready", bias: bias, notServed: NOT_SERVED, job: SM.jobLine(raw, "factor_backtest", f.at, now)};   // the same line the portfolio backtest above shows: the checks belong to that run
    if (!v) {
      return Object.assign(out, {verdict: SM.research(null, "validation"), summary: NO_RUN, comparison: NA, walk: null, odds: NA, resample: null, resampleNote: NA, fan: null, trials: trials(null, signalLab)});
    }
    var verdict = SM.research(v.verdict, "validation"), cmpo = isObj(v.comparison) ? v.comparison : {};
    var comparison = text(cmpo.symbol) ? "Compared with " + cmpo.symbol + (text(cmpo.kind) ? " (" + cmpo.kind + (text(cmpo.note) ? ": " + cmpo.note : "") + ")" : "") : "No comparison curve was available" + (text(cmpo.note) ? " (" + cmpo.note + ")" : "");
    var w = isObj(v.walk_forward) ? v.walk_forward : null, d = isObj(v.deflated_sharpe) ? v.deflated_sharpe : null, mc = isObj(v.monte_carlo) ? v.monte_carlo : null;
    var walk = null;
    if (w) {
      var rows = (Array.isArray(w.years) ? w.years : []).filter(isObj).map(function (y) {
        return {year: isNum(y.year) ? String(y.year) : NA, held: count(y.chosen_top), ret: F.signed(y.return, "pct").text, retTone: F.signed(y.return, "pct").tone, fund: F.signed(y.fund_return, "pct").text,
          flag: y.missing === true ? "data missing, left out" : y.partial === true ? "partial year" : ""};
      });
      walk = {candidates: "Best of " + (Array.isArray(w.candidates) ? w.candidates.map(function (n) { return F.number(n); }).join(", ") : NA) + " stocks, chosen from earlier years only", rows: rows,
        total: {ret: F.signed(w.oos_return, "pct").text, retTone: F.signed(w.oos_return, "pct").tone, fund: F.signed(w.fund_return, "pct").text,
          beat: "Beat the comparison in " + count(w.beat_years) + " of " + count(w.used_years) + (w.used_years === 1 ? " year" : " years") + " used"}};
    }
    var odds = d && isNum(d.probability) ? "Odds it truly beats " + (text(cmpo.symbol) || NA) + " after " + count(d.trials) + " tries: " + F.pctWhole(d.probability) + " (" + count(d.periods) +
      " monthly returns). Only the portfolio sizes are counted, not the factors and filters chosen with hindsight, so treat this as an upper bound." : NA;
    var resample = null;
    if (mc) {
      var dd = isObj(mc.max_drawdown) ? mc.max_drawdown : {}, fr = isObj(mc.final_return) ? mc.final_return : {};
      resample = [{label: "Resamples", value: count(mc.paths)}, {label: "Block of months", value: count(mc.block)}, {label: "Worst fall in 90% of resamples", value: range(dd.p5, dd.p95, false)},
        {label: "Final return in 90% of resamples", value: range(fr.p5, fr.p95, true)}, {label: "Ended in a loss", value: F.pct(mc.loss_probability)}, {label: "This order's worst fall", value: F.pct(mc.actual_drawdown)}];
    }
    return Object.assign(out, {verdict: verdict, summary: text(v.summary) || NA, comparison: comparison, walk: walk, odds: odds, resample: resample, resampleNote: resample ? "" : TOO_FEW, fan: fanOf(mc), trials: trials(v, signalLab)});
  }

  // The fan is drawn only when its six lists are all numbers, of one length, and start together. Otherwise there is none and the ranges say it alone.
  var FAN = ["p5", "p25", "p50", "p75", "p95", "actual"];
  var LAST = [["p95", "90% of resamples, top"], ["p75", "Half of resamples, top"], ["p50", "Middle of the resamples"], ["p25", "Half of resamples, bottom"], ["p5", "90% of resamples, bottom"], ["actual", "This backtest"]];
  function fanOf(mc) {
    var f = mc && isObj(mc.fan) ? mc.fan : null, n = f && Array.isArray(f.p50) ? f.p50.length : 0;
    if (n < 2 || !FAN.every(function (k) { return Array.isArray(f[k]) && f[k].length === n && f[k].every(isNum) && f[k][0] === f.p50[0]; })) return null;
    var series = {}; FAN.forEach(function (k) { series[k] = f[k].slice(); });
    return {months: n - 1, series: series, last: LAST.map(function (l) { return {label: l[1], value: F.number(f[l[0]][n - 1])}; }), drops: dropsOf(mc)};
  }
  // `at` is the backtest's own worst fall in whole-percent units, for where the line is drawn; `own` is what is printed
  function dropsOf(mc) {
    var h = mc.drawdown_hist;
    if (!Array.isArray(h) || !h.length || !h.every(function (c) { return isNum(c) && c >= 0 && Math.floor(c) === c; }) || !h.some(function (c) { return c > 0; })) return null;
    return {counts: h.slice(), own: F.pct(mc.actual_drawdown), at: isNum(mc.actual_drawdown) ? Math.abs(mc.actual_drawdown) * 100 : -1};
  }

  function trials(v, signalLab) {
    var rows = [], w = v && isObj(v.walk_forward) ? v.walk_forward : null, d = v && isObj(v.deflated_sharpe) ? v.deflated_sharpe : null;
    rows.push({label: "Portfolio sizes tried", value: w && Array.isArray(w.candidates) ? w.candidates.map(function (n) { return F.number(n); }).join(", ") : NA});
    if (d) {
      rows.push({label: "Sharpe of the excess return, per month (not annualised)", value: ratio(d.sharpe)});
      rows.push({label: "Sharpe a lucky best of " + count(d.trials) + " tries would show", value: ratio(d.threshold)});
    }
    if (isObj(signalLab) && isNum(signalLab.trials)) rows.push({label: "Signal and horizon combinations tried", value: F.number(signalLab.trials)});
    return rows;
  }

  var api = {portfolio: portfolio, validation: validation, EMPTY: EMPTY, EMPTY_LUCK: EMPTY_LUCK, NOT_SERVED: NOT_SERVED};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.StrategyBacktest = api; }
})();
