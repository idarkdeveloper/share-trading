// The Strategy lab's result sections, drawn by the page (strategy.js) from the shared state read: the portfolio backtest and its luck checks. Each section is
// {id, title, draw(stateResult, params, now) -> {state, message?, body, chart?}}; the page puts `body` in the section, mounts `chart` ({title, points, compare}) into
// the body's [data-chart-mount] and adds the engine's "running now / last run failed" lines that the model gives. This file only draws: every word and figure comes
// from StrategyBacktest (strategy-backtest-model.js), every engine text is escaped here, and nothing on it can start a run: a result says where to run it again.
// Results live in the dashboard's memory only: an engine restart empties them, and the empty state says so.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var F = lib("Format", "../components/format.js"), Metric = lib("MetricCard", "../components/metric-card.js"), Model = lib("StrategyBacktest", "./strategy-backtest-model.js");
  var Address = lib("Address", "../state/address.js");

  var AGAIN = "To run it again, use the Research tab on the current dashboard.";
  var MARK = {Passed: "✓", Failed: "✕", Incomplete: "…", "Not evaluated": "–"};
  var TONES = ["profit", "loss", "warning", "flat", "none"];
  var SYMBOL = /^[A-Z0-9&.^=-]{1,25}$/;

  function tone(t) { return TONES.indexOf(t) >= 0 ? t : "none"; }
  function esc(v) { return F.esc(F.shown(v)); }
  function box(label, head, body) {
    return '<div class="table-box sg-table" tabindex="0" role="region" aria-label="' + F.esc(label) + '"><table><caption class="ov-sr">' + esc(label) + "</caption><thead><tr>" +
      head.map(function (h) { return '<th scope="col"' + (h[1] ? ' data-align="' + h[1] + '"' : "") + ">" + esc(h[0]) + "</th>"; }).join("") + "</tr></thead><tbody>" + body + "</tbody></table></div>";
  }
  function toned(t, v, align) { return "<td" + (align ? ' data-align="' + align + '"' : "") + ' data-tone="' + tone(t) + '">' + esc(v) + "</td>"; }
  function pairs(rows, name) {
    return '<dl class="sg-dl" data-list="' + F.esc(name) + '">' + rows.map(function (r) { return "<div><dt>" + esc(r.label) + "</dt><dd>" + esc(r.value) + "</dd></div>"; }).join("") + "</dl>";
  }
  function link(sym) {
    return SYMBOL.test(sym) ? '<a class="sg-sym" href="' + F.esc(Address.build("research", {stock: sym})) + '">' + esc(sym) + "</a>" : esc(sym);
  }

  function factorDraw(st, params, now) {
    var m = Model.portfolio(st, now);
    if (m.state !== "ready") return {state: m.state, message: m.message};
    var job = m.job ? '<p class="sg-job" data-kind="' + F.esc(m.job.kind) + '" data-tone="' + (m.job.kind === "running" ? "warning" : "loss") + '">' + esc(m.job.text) + "</p>" : "";
    var table = m.table.length ? box("The portfolio against its comparisons", [["Portfolio"], ["Total return", "right"], ["Per year", "right"], ["Worst fall", "right"], ["Volatility", "right"]], m.table.map(function (r) {
      return '<tr data-row="' + F.esc(r.label) + '"><td class="sg-name">' + esc(r.label) + "</td>" + toned(r.totalTone, r.total, "right") + toned(r.cagrTone, r.cagr, "right") +
        '<td data-align="right">' + esc(r.worst) + '</td><td data-align="right">' + esc(r.volatility) + "</td></tr>";
    }).join("")) : '<p class="sg-note">Not available.</p>';
    var chart = m.chart ? '<div data-chart-mount></div><p class="sg-note">' + esc(m.chart.title) + ", as the engine stores it (it starts at the starting money). The dashed line is " + esc(m.chart.compareLabel) + ".</p>"
      : '<p class="sg-note">No curve to draw.</p>';
    var tiles = '<div class="sg-tiles">' + m.facts.map(function (f) { return Metric.html({label: f.label, value: f.value, tone: "none"}); }).join("") + "</div>";
    var picks = m.picks ? '<p class="sg-note">Last picks, ' + esc(m.picks.date) + " (" + esc(m.picks.eligible) + " eligible)" + (m.picks.symbols.length ? ":</p>" : ": none, the portfolio stayed in cash.</p>") +
      (m.picks.symbols.length ? '<ul class="sg-picks">' + m.picks.symbols.map(function (s) { return "<li>" + link(s) + "</li>"; }).join("") + "</ul>" : "") : "";
    var body = '<p class="sg-lead-line">' + esc(m.period) + "</p>" + job + chart + table + tiles + picks +
      m.assumptions.map(function (a) { return '<p class="sg-note">' + esc(a) + "</p>"; }).join("") + '<p class="sg-note sg-caveat">' + esc(m.caveat) + '</p><p class="sg-note">' + esc(AGAIN) + "</p>";
    return {state: "ready", body: body, chart: m.chart ? {title: m.chart.title, points: m.chart.points, compare: m.chart.compare} : null};
  }

  function luckDraw(st, params, now, ui) {
    var fold = ui && typeof ui.fold === "function" ? ui.fold : function (key, summary, inner) { return '<h3 class="sg-sub">' + esc(summary) + "</h3>" + inner; };
    var sl = st && st.ok === true && st.data && typeof st.data === "object" ? st.data.signal_lab : null;
    var m = Model.validation(st, sl);
    if (m.state !== "ready") return {state: m.state, message: m.message};
    var v = m.verdict;
    var head = '<div class="sg-gate" data-tone="' + tone(v.tone) + '" data-verdict="' + F.esc(v.word) + '"><span class="sg-gate-word"><span aria-hidden="true">' + (MARK[v.word] || "") + " </span>" + esc(v.text) +
      '</span><p class="sg-gate-text">' + esc(m.summary) + '</p></div><p class="sg-note">' + esc(m.comparison) + "</p>";
    var walk = "";
    if (m.walk) {
      walk = '<h3 class="sg-sub">' + esc(m.walk.candidates) + "</h3>" + box("Walk-forward by year", [["Year"], ["Stocks held", "right"], ["Return", "right"], ["Comparison", "right"], ["Note"]],
        m.walk.rows.map(function (r) { return "<tr><td>" + esc(r.year) + '</td><td data-align="right">' + esc(r.held) + "</td>" + toned(r.retTone, r.ret, "right") + '<td data-align="right">' + esc(r.fund) + "</td><td>" + esc(r.flag) + "</td></tr>"; }).join("") +
        '<tr class="sg-total"><td>All years used</td><td data-align="right"></td>' + toned(m.walk.total.retTone, m.walk.total.ret, "right") + '<td data-align="right">' + esc(m.walk.total.fund) + "</td><td>" + esc(m.walk.total.beat) + "</td></tr>");
    }
    var odds = '<p class="sg-odds">' + esc(m.odds) + "</p>";
    var resample = fold("luck-resample", "Resampled ranges: " + (m.resample ? m.resample[2].label.toLowerCase() + " " + m.resample[2].value : "too few monthly returns to resample"),
      m.resample ? pairs(m.resample, "resample") : '<p class="sg-note">' + esc(m.resampleNote) + "</p>");
    var flatter = fold("luck-bias", "What could flatter the result: " + m.bias[0].value, pairs(m.bias, "bias"));
    var tried = fold("luck-trials", "Tries counted: portfolio sizes tried " + m.trials[0].value, pairs(m.trials, "trials"));
    var body = head + walk + odds + resample + flatter + tried + '<p class="sg-note">' + esc(m.notServed) + '</p><p class="sg-note">' + esc(AGAIN) + "</p>";
    return {state: "ready", body: body};
  }

  var sections = [{id: "sg-factor", title: "Portfolio backtest", draw: factorDraw}, {id: "sg-validation", title: "Is it skill or luck?", draw: luckDraw}];
  var api = {sections: sections, AGAIN: AGAIN};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.StrategyResults = api; }
})();
