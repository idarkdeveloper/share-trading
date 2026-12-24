// The Strategy lab's result sections, drawn by the page (strategy.js) from the shared state read: the portfolio backtest and its luck checks. Each section is
// {id, title, draw(stateResult, params, now) -> {state, message?, body, chart?}}; the page puts `body` in the section, mounts `chart` ({title, points, compare}) into
// the body's [data-chart-mount] and adds the engine's "running now / last run failed" lines that the model gives. This file only draws: every word and figure comes
// from StrategyBacktest (strategy-backtest-model.js), every engine text is escaped here, and nothing in it starts a run: the Run block under a tool's heading is strategy-run.js.
// Results live in the dashboard's memory only: an engine restart empties them, and the empty state says so.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var F = lib("Format", "../components/format.js"), Metric = lib("MetricCard", "../components/metric-card.js"), Model = lib("StrategyBacktest", "./strategy-backtest-model.js");
  var Address = lib("Address", "../state/address.js"), Tools = lib("StrategyTools", "./strategy-tools-model.js"), Bars = lib("BarList", "../components/bar-list.js");
  var Research = lib("ResearchService", "../services/research-service.js");
  var Fan = lib("FanChart", "../components/fan-chart.js");
  var PAGE = 20;   // rows shown at first, and added by each "Show 20 more"

  var WHO_NOTE = "The engine counts this at the last horizon the run was asked for and does not say which it is (60 days for the usual 5, 20 and 60).";
  var AGAIN = "These checks belong to the portfolio backtest above: run it again there.";
  var MARK = {Passed: "✓", Failed: "✕", Incomplete: "…", "Not evaluated": "–"};
  var TONES = ["profit", "loss", "warning", "flat", "none"];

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
  // a symbol links to the research page's stock drawer only when the research service would send it (its own check, and written as the engine writes tickers)
  function link(sym) {
    return typeof sym === "string" && sym === sym.toUpperCase() && Research.validSymbol(sym) ? '<a class="sg-sym" href="' + F.esc(Address.build("research", {stock: sym})) + '">' + esc(sym) + "</a>" : esc(sym);
  }
  // the page's closed-by-default block; a draw called without the page (a test) gets the summary as a plain heading above the content
  function foldOf(ui) { return ui && typeof ui.fold === "function" ? ui.fold : function (key, summary, inner) { return '<h3 class="sg-sub">' + esc(summary) + "</h3>" + inner; }; }
  function jobHtml(job) { return job ? '<p class="sg-job" data-kind="' + F.esc(job.kind) + '" data-tone="' + (job.kind === "running" ? "warning" : "loss") + '">' + esc(job.text) + "</p>" : ""; }
  // an empty slot that the engine's job list has news for (a first run going, or one that failed) shows that line above the usual sentence
  function notReady(m) {
    return m.state === "empty" && m.job ? {state: "ready", body: jobHtml(m.job) + '<p class="sg-note">' + esc(m.message) + "</p>"} : {state: m.state, message: m.message};
  }
  function more(key, shown, total) {
    return total > shown ? '<div class="sg-actions"><button type="button" class="ov-button" data-more="' + F.esc(key) + '">Show ' + PAGE + " more</button><span class=\"sg-note\">Showing " + shown + " of " + total + ".</span></div>" : "";
  }

  function factorDraw(st, params, now) {
    var m = Model.portfolio(st, now);
    if (m.state !== "ready") return notReady(m);
    var table = m.table.length ? box("The portfolio against its comparisons", [["Portfolio"], ["Total return", "right"], ["Per year", "right"], ["Worst fall", "right"], ["Volatility a year", "right"]], m.table.map(function (r) {
      return '<tr data-row="' + F.esc(r.label) + '"><td class="sg-name">' + esc(r.label) + "</td>" + toned(r.totalTone, r.total, "right") + toned(r.cagrTone, r.cagr, "right") +
        '<td data-align="right">' + esc(r.worst) + '</td><td data-align="right">' + esc(r.volatility) + "</td></tr>";
    }).join("")) : '<p class="sg-note">Not available.</p>';
    var chart = m.chart ? '<div data-chart-mount></div><p class="sg-note">' + esc(m.chart.title) + ", as the engine stores it (it starts at the starting money). " + (m.chart.lines ? (m.chart.without.length ? "Not drawn, because the engine stores only the totals: " + esc(m.chart.without.join(", ")) + "." : "") : "The dashed line is " + esc(m.chart.compareLabel) + ".") + "</p>"
      : '<p class="sg-note">No curve to draw.</p>';
    var tiles = '<div class="sg-tiles">' + m.facts.map(function (f) { return Metric.html({label: f.label, value: f.value, tone: "none"}); }).join("") + "</div>";
    var picks = m.picks ? '<p class="sg-note">Last picks, ' + esc(m.picks.date) + " (" + esc(m.picks.eligible) + " eligible)" + (m.picks.symbols.length ? ":</p>" : ": none, the portfolio stayed in cash.</p>") +
      (m.picks.symbols.length ? '<ul class="sg-picks">' + m.picks.symbols.map(function (s) { return "<li>" + link(s) + "</li>"; }).join("") + "</ul>" : "") : "";
    var body = '<p class="sg-lead-line">' + esc(m.period) + "</p>" + jobHtml(m.job) + chart + table + tiles + picks +
      m.assumptions.map(function (a) { return '<p class="sg-note">' + esc(a) + "</p>"; }).join("") + '<p class="sg-note sg-caveat">' + esc(m.caveat) + '</p>';
    return {state: "ready", body: body, chart: m.chart ? {title: m.chart.title, points: m.chart.points, compare: m.chart.compare, lines: m.chart.lines || null} : null};
  }

  function luckDraw(st, params, now, ui) {
    var fold = foldOf(ui);
    var sl = st && st.ok === true && st.data && typeof st.data === "object" ? st.data.signal_lab : null;
    var m = Model.validation(st, sl, now);
    if (m.state !== "ready") return notReady(m);
    var v = m.verdict;
    var head = '<div class="sg-gate" data-tone="' + tone(v.tone) + '" data-verdict="' + F.esc(v.word) + '"><span class="sg-gate-word"><span aria-hidden="true">' + (MARK[v.word] || "") + " </span>" + esc(v.text) +
      '</span><p class="sg-gate-text">' + esc(m.summary) + '</p></div><p class="sg-note">' + esc(m.comparison) + "</p>";
    var walk = "";
    if (m.walk) {
      walk = '<h3 class="sg-sub">' + esc(m.walk.candidates) + "</h3>" + box("Walk-forward by year", [["Year"], ["Stocks held", "right"], ["Return", "right"], ["Comparison", "right"], ["Note"]],
        m.walk.rows.map(function (r) { return "<tr><td>" + esc(r.year) + '</td><td data-align="right">' + esc(r.held) + "</td>" + toned(r.retTone, r.ret, "right") + '<td data-align="right">' + esc(r.fund) + "</td><td>" + F.esc(r.flag) + "</td></tr>"; }).join("") +
        '<tr class="sg-total"><td>All years used</td><td data-align="right"></td>' + toned(m.walk.total.retTone, m.walk.total.ret, "right") + '<td data-align="right">' + esc(m.walk.total.fund) + "</td><td>" + esc(m.walk.total.beat) + "</td></tr>");
    }
    var odds = '<p class="sg-odds">' + esc(m.odds) + "</p>";
    var resample = fold("luck-resample", "Resampled ranges: " + (m.resample ? m.resample[2].label.toLowerCase() + " " + m.resample[2].value : "too few monthly returns to resample"),
      m.resample ? (m.fan ? Fan.html(m.fan) : "") + pairs(m.resample, "resample") : '<p class="sg-note">' + esc(m.resampleNote) + "</p>");
    var flatter = fold("luck-bias", "What could flatter the result: " + m.bias[0].value, pairs(m.bias, "bias"));
    var tried = fold("luck-trials", "Tries counted: portfolio sizes tried " + m.trials[0].value, pairs(m.trials, "trials"));
    var body = jobHtml(m.job) + head + walk + odds + resample + flatter + tried + '<p class="sg-note">' + esc(m.notServed) + '</p><p class="sg-note">' + esc(AGAIN) + "</p>";
    return {state: "ready", body: body};
  }

  // ---- the signal lab -----------------------------------------------------------------------------------------------------------
  function signalsDraw(st, params, now, ui) {
    var fold = foldOf(ui);
    var sl = st && st.ok === true && st.data && typeof st.data === "object" ? st.data.signal_lab : null;
    var m = Tools.signals(st, Tools.horizon(sl, params && params.h), now);
    if (m.state !== "ready") return notReady(m);
    var tabs = '<div class="sg-tabs" role="tablist" aria-label="Horizon">' + m.tabs.map(function (t) {
      return '<button type="button" role="tab" class="sg-tab" id="sg-h-' + F.esc(t.h) + '" data-h="' + F.esc(t.h) + '" aria-selected="' + (t.current ? "true" : "false") + '" aria-controls="sg-h-panel" tabindex="' + (t.current ? "0" : "-1") + '">' + esc(t.label) + "</button>";
    }).join("") + "</div>";
    var table = m.rows.length ? box("Signals at this horizon, best t-statistic first", [["Signal"], ["Verdict"], ["Odds after all tries, after charges", "right"], ["t-statistic", "right"], ["Top minus bottom fifth, before charges", "right"], ["Average share of top-fifth stocks that beat the index", "right"], ["Rank correlation", "right"]],
      m.rows.map(function (r) {
        return '<tr data-key="' + F.esc(r.key) + '"><td class="sg-name">' + esc(r.label) + '<div class="sg-sub-line">' + esc(r.family) + "</div></td>" +
          '<td class="sg-verdict" data-tone="' + tone(r.verdict.tone) + '" data-verdict="' + F.esc(r.verdict.word) + '"><span aria-hidden="true">' + (MARK[r.verdict.word] || "") + " </span>" + esc(r.verdict.text) + "</td>" +
          '<td data-align="right">' + esc(r.odds) + '</td><td data-align="right">' + esc(r.t) + '</td><td data-align="right">' + esc(r.spread) + '</td><td data-align="right">' + esc(r.beatIndex) + '</td><td data-align="right">' + esc(r.ic) + "</td></tr>";
      }).join("")) : '<p class="sg-note">' + esc(m.note) + "</p>";
    var bars = m.bars.length ? fold("signal-bars", "Bars of the t-statistics (" + m.bars.length + " signals)", Bars.html({caption: "t-statistic of each signal (the sign is in the figure; a bar is coloured by its verdict)", rows: m.bars})) : "";
    var panel = '<div role="tabpanel" id="sg-h-panel" aria-labelledby="sg-h-' + F.esc(m.horizon) + '" tabindex="-1">' + table + bars + (m.timing ? '<p class="sg-note">' + esc(m.timing) + "</p>" : "") + "</div>";
    var body = '<p class="sg-lead-line">' + esc(m.line) + "</p>" + jobHtml(m.job) + '<p class="sg-odds">' + esc(m.summary) + "</p>" + (m.bias ? '<p class="sg-note">' + esc(m.bias) + "</p>" : "") + tabs + panel +
      '<p class="sg-note">' + esc(m.cost) + '</p>';
    return {state: "ready", body: body};
  }
  // Left and Right move between the horizon tabs (wrapping), Home and End to the first and last, as the account tabs do; the choice is kept in the address as `h`
  function signalsKey(e, ctx) {
    var t = e && e.target && typeof e.target.closest === "function" ? e.target.closest('button[role="tab"][data-h]') : null;
    if (!t) return false;
    var raw = ctx.state(), sl = raw && raw.signal_lab, hs = sl && Array.isArray(sl.horizons) ? sl.horizons.map(String) : [], i = hs.indexOf(t.getAttribute("data-h")), k = e.key, to = null;
    if (i < 0) return false;
    if (k === "ArrowRight") to = hs[(i + 1) % hs.length]; else if (k === "ArrowLeft") to = hs[(i + hs.length - 1) % hs.length]; else if (k === "Home") to = hs[0]; else if (k === "End") to = hs[hs.length - 1];
    if (to === null) return false;
    if (typeof e.preventDefault === "function") e.preventDefault();
    chooseHorizon(to, ctx);
    return true;
  }
  function chooseHorizon(h, ctx) {
    var raw = ctx.state(), sl = raw && raw.signal_lab;
    if (Tools.horizon(sl, h) !== h) return;   // a value the engine did not run is ignored
    if (Tools.horizon(sl, ctx.params().h) !== h || ctx.params().h !== h) ctx.setParams({h: h});
    ctx.repaint("sg-signals");
    ctx.focusIn("sg-signals", 'button[role="tab"][aria-selected="true"]');
  }
  function signalsClick(t, ctx) {
    var b = t && typeof t.closest === "function" ? t.closest('button[role="tab"][data-h]') : null;
    if (!b) return false;
    chooseHorizon(b.getAttribute("data-h"), ctx);
    return true;
  }

  // ---- the factor screen -----------------------------------------------------------------------------------------------------------
  // the bar under a result: "Export JSON" (the engine's object as this page received it), and for a screen the way to the Screener
  function saveBar(key, extra) {
    return '<div class="sg-actions"><button type="button" class="ov-button" data-save="' + key + '">Export JSON</button>' + (extra || "") + '<span class="sg-note" role="status" data-save-note></span></div>';
  }
  // the Screener's model is loaded after this file, so it is asked for when a section is drawn
  function toScreener(list) {
    var href = Tools.screenerLink(list, lib("ScreenerModel", "./screener-model.js"), Address);
    return href === null ? "" : '<a class="sg-open" href="' + F.esc(href) + '">Open in Screener</a><span class="sg-note">The Screener\'s own figures, not this run.</span>';
  }
  function saveClick(t, ctx, own) {   // the file is made from the object the page holds, looked up again at the press: with no result nothing is saved
    var b = t && typeof t.closest === "function" ? t.closest("button[data-save]") : null;
    if (!b) return false;
    var key = b.getAttribute("data-save"); if (key !== own) return false;   // the other result's button: the section it belongs to answers the press
    var f = Tools.exportOf(key, ctx.state());
    if (f === null) return true;
    var made = false; try { made = typeof ctx.save === "function" && ctx.save(f.name, f.text) === true; } catch (e) { made = false; }
    var bar = b.closest(".sg-actions"), note = bar ? bar.querySelector("[data-save-note]") : null;
    if (note) note.textContent = made ? "Saved as " + f.name + "." : "The file could not be made.";
    return true;
  }

  function screenDraw(st, params, now, ui) {
    var m = Tools.screen(st, now);
    if (m.state !== "ready") return notReady(m);
    var shown = Math.min(m.rows.length, (ui && ui.mem && ui.mem.screen) || PAGE);
    var head = [["#", "right"], ["Stock"], ["Score (the engine's ranking)", "right"], ["12-1 month return", "right"], ["6 month return", "right"], ["1 month return", "right"], ["Volatility a year", "right"], ["From 52-week high", "right"], ["Price band"], ["Buy filters"]];
    if (m.fundamentals) head = head.concat([["Return on equity", "right"], ["Debt to equity", "right"], ["P/E", "right"]]);
    var table = m.rows.length ? box("The factor screen's best eligible stocks", head, m.rows.slice(0, shown).map(function (r, i) {
      return '<tr data-row="' + i + '" tabindex="-1"><td data-align="right">' + esc(r.rank) + '</td><td class="sg-name">' + link(r.symbol) + '<div class="sg-sub-line" title="' + F.esc(r.name + " · " + r.industry) + '">' + esc(r.name) + " · " + esc(r.industry) + "</div>" + (r.note ? '<div class="sg-sub-line">' + esc(r.note) + "</div>" : "") + "</td>" +
        '<td data-align="right">' + esc(r.score) + '</td><td data-align="right">' + esc(r.r12_1) + '</td><td data-align="right">' + esc(r.r6m) + '</td><td data-align="right">' + esc(r.r1m) + '</td><td data-align="right">' + esc(r.vol) +
        '</td><td data-align="right">' + esc(r.from52w) + "</td><td>" + esc(r.band) + "</td><td>" + esc(r.flags) + "</td>" +
        (m.fundamentals ? '<td data-align="right">' + esc(r.roe) + '</td><td data-align="right">' + esc(r.de) + '</td><td data-align="right">' + esc(r.pe) + "</td>" : "") + "</tr>";
    }).join("")) : '<p class="sg-note">No stock is eligible.</p>';
    var body = '<p class="sg-lead-line">' + esc(m.line) + "</p>" + jobHtml(m.job) + m.notes.map(function (n) { return '<p class="sg-note">' + esc(n) + "</p>"; }).join("") + table + more("screen", shown, m.rows.length) + saveBar("screen", toScreener(m.list));
    return {state: "ready", body: body};
  }

  // ---- the investor deals backtest ---------------------------------------------------------------------------------------------------
  function dealsDraw(st, params, now, ui) {
    var m = Tools.deals(st, now);
    if (m.state !== "ready") return notReady(m);
    var fold = foldOf(ui);
    var sides = m.sides.length ? box("Excess return of the stock over the index after each deal", [["What"], ["Days"], ["Deals", "right"], ["Mean", "right"], ["Median", "right"], ["Right"]], m.sides.map(function (r) {
      return "<tr><td>" + esc(r.side) + "</td><td>" + esc(r.h) + '</td><td data-align="right">' + esc(r.n) + "</td>" + toned(r.mean.tone, r.mean.text, "right") + toned(r.median.tone, r.median.text, "right") + '<td data-align="right">' + esc(r.hit) + "</td></tr>";
    }).join("")) : "";
    var people = m.people.length ? fold("deals-people", "Each followed investor, at " + m.peopleHorizon + " days (" + m.people.length + ")", box("Each followed investor", [["Investor"], ["Deals priced", "right"], ["Buys", "right"], ["Buys: mean after charges", "right"], ["Buys right", "right"], ["Sells", "right"], ["Sells right", "right"]],
      m.people.map(function (r) { return "<tr><td>" + esc(r.name) + '</td><td data-align="right">' + esc(r.priced) + '</td><td data-align="right">' + esc(r.buys) + "</td>" + toned(r.buysMean.tone, r.buysMean.text, "right") + '<td data-align="right">' + esc(r.buysHit) + '</td><td data-align="right">' + esc(r.sells) + '</td><td data-align="right">' + esc(r.sellsHit) + "</td></tr>"; }).join(""))) : "";
    var who = m.byWho.length ? fold("deals-who", "Buys by who traded, " + (m.byWhoHorizon === null ? "at the run's last horizon" : "at " + m.byWhoHorizon + " days") + ", after charges (" + m.byWho.length + ")",
      (m.byWhoHorizon === null ? '<p class="sg-note">' + esc(WHO_NOTE) + "</p>" : "") + box("Buys by who traded", [["Who"], ["Deals", "right"], ["Mean", "right"]],
      m.byWho.map(function (r) { return "<tr><td>" + esc(r.who) + '</td><td data-align="right">' + esc(r.n) + "</td>" + toned(r.mean.tone, r.mean.text, "right") + "</tr>"; }).join(""))) : "";
    var shown = Math.min(m.outcomes.length, (ui && ui.mem && ui.mem.deals) || PAGE);
    var days = m.outcomes.length ? m.outcomes[0].excess.map(function (x) { return x.h; }) : [];
    var outs = m.outcomes.length ? fold("deals-outcomes", "Each deal, excess return before charges (" + m.outcomes.length + " deals)", box("Each deal", [["Stock"], ["Investor"], ["Deal"], ["Date"], ["Entry"], ["Entry price", "right"]].concat(days.map(function (h) { return [h + " days", "right"]; })).concat([["Note"]]),
      m.outcomes.slice(0, shown).map(function (o, i) {
        return '<tr data-row="' + i + '" tabindex="-1"><td class="sg-name">' + link(o.symbol) + "</td><td>" + esc(o.investor) + '</td><td title="' + F.esc(o.size) + '">' + esc(o.side) + " " + esc(o.size) + "</td><td>" + esc(o.date) + "</td><td>" + esc(o.entry) + '</td><td data-align="right">' + esc(o.price) + "</td>" +
          o.excess.map(function (x) { return '<td data-align="right">' + esc(x.text) + "</td>"; }).join("") + "<td>" + F.esc(o.error || "") + "</td></tr>";
      }).join("")) + more("deals", shown, m.outcomes.length)) : "";
    var body = '<p class="sg-lead-line">' + esc(m.line) + "</p>" + jobHtml(m.job) + sides + people + who + outs + saveBar("deals");
    return {state: "ready", body: body};
  }
  function moreClick(t, ctx) {   // "Show 20 more": more rows, and the focus on the first new one
    var b = t && typeof t.closest === "function" ? t.closest("button[data-more]") : null;
    if (!b) return false;
    var key = b.getAttribute("data-more");
    if (key !== "screen" && key !== "deals") return false;
    var before = ctx.mem[key] || PAGE;
    ctx.mem[key] = before + PAGE;
    ctx.repaint("sg-" + key);
    ctx.focusIn("sg-" + key, 'tr[data-row="' + before + '"]');
    return true;
  }

  var sections = [{id: "sg-factor", title: "Portfolio backtest", draw: factorDraw}, {id: "sg-validation", title: "Is it skill or luck?", draw: luckDraw},
    {id: "sg-signals", title: "Signal lab", draw: signalsDraw, onClick: signalsClick, onKey: signalsKey}, {id: "sg-screen", title: "Factor screen", draw: screenDraw, onClick: function (t, ctx) { return saveClick(t, ctx, "screen") || moreClick(t, ctx); }},
    {id: "sg-deals", title: "Investor deals backtest", draw: dealsDraw, onClick: function (t, ctx) { return saveClick(t, ctx, "deals") || moreClick(t, ctx); }}];
  var api = {sections: sections, AGAIN: AGAIN};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.StrategyResults = api; }
})();
