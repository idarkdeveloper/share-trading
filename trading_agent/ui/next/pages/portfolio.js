// The Portfolio page. One slot per section; the holdings group (tiles, table, profit-or-loss bars, stop-losses card, refresh card) loads
// from three routes and settles together, the value chart loads on its own, so one failing route marks only its own sections. The model
// (portfolio-model.js) decides every word and figure; this file draws them with the stage 1 components, escapes engine text and wires the
// actions: a retry per section, sort, the chart tabs, Refresh (a read) and Refresh from Groww (one request per press, never repeated by
// itself). The stop-losses setting is shown read-only. create(deps) is for tests; the browser registers one instance as "portfolio".
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var Sec = lib("Section", "../components/section.js"), Metric = lib("MetricCard", "../components/metric-card.js");
  var Fresh = lib("Freshness", "../components/freshness.js"), Bars = lib("BarList", "../components/bar-list.js");
  var Spark = lib("Sparkline", "../components/sparkline.js"), Table = lib("DataTable", "../components/data-table.js");
  var F = lib("Format", "../components/format.js");

  var TITLES = {"pf-chart": "Portfolio value over time", "pf-holdings": "Holdings", "pf-pl": "Profit or loss by holding", "pf-stops": "Stop-losses at Groww", "pf-actions": "Refresh",
    "pf-allocation": "Allocation", "pf-news": "News on your holdings", "pf-returns": "Your return", "pf-dividends": "Dividends", "pf-realised": "Realised profit and charges", "pf-import": "Import Groww reports"};
  var GENERIC = "Could not load this.";
  // a section's id is its data-section; the realised-profit card sits in its own slot because the tile above already uses the slot named pf-realised
  function slotOf(id) { return id === "pf-realised" ? "pf-realised-card" : id; }
  var REPORT_IDS = ["pf-returns", "pf-dividends", "pf-realised"];
  var MAIN = ["pf-holdings", "pf-pl", "pf-stops", "pf-actions"];   // the sections drawn from the holdings group of routes
  var TONES = ["profit", "loss", "warning", "flat", "none"];
  var COLUMNS = [   // label, sort key, type, alignment. Stop at Groww sits right after Name so it is in view without scrolling sideways; Symbol stays put (sticky)
    ["Symbol", "symbol", "text", "left"], ["Name", "name", "text", "left"], ["Stop at Groww", "stopWord", "text", "left"], ["30 days", null, null, "left"],
    ["Shares", "sharesNum", "number", "right"], ["Buy price", "buyNum", "number", "right"], ["Price", "priceNum", "number", "right"], ["Value", "valueNum", "number", "right"],
    ["Profit or loss", "plValue", "number", "right"]];
  var MAX_SPARKS = 4;

  function tone(t) { return TONES.indexOf(t) >= 0 ? t : "none"; }
  function esc(v) { return F.esc(F.shown(v)); }

  // the heading takes focus after an action redraws its section (tabindex -1: focusable by script, not a Tab stop)
  function section(id, o) { return Sec.html(Object.assign({id: id, title: TITLES[id], retry: true}, o)).replace("<h2 id=", '<h2 tabindex="-1" id='); }

  // ---- drawing ------------------------------------------------------------------------------------------------------------------
  function lineHtml(m) {
    if (m.state !== "ready") return "";
    return '<div class="pf-lineblock"><p class="ov-line">' + esc(m.line) + (m.unpricedLine ? " " + esc(m.unpricedLine) : "") + "</p>" + Fresh.html(m.freshness) + "</div>";
  }

  function tilesHtml(m) {
    return m.stats.map(function (t) { return Metric.html({label: t.label, value: t.value, sub: t.sub, tone: t.tone, icon: t.icon, freshness: t.freshness}); }).join("");
  }

  function tableHtml(m, sort, sparks) {
    var rows = m.rows.map(function (r, i) { return Object.assign({idx: i, stopWord: r.stop.text}, r); });
    var col = COLUMNS.filter(function (c) { return c[1] === sort.key; })[0];
    var shown = Table.sortRows(rows, sort.key, sort.dir, col ? col[2] : "text");
    var head = "<tr>" + COLUMNS.map(function (c) {
      var on = c[1] === sort.key, aria = on ? ' aria-sort="' + (sort.dir === "desc" ? "descending" : "ascending") + '"' : "";
      var label = esc(c[0]);
      var inner = c[1] === null ? label : '<button type="button" class="sort" data-sort-key="' + c[1] + '">' + label + (on ? ' <span class="sort-mark" aria-hidden="true">' + (sort.dir === "desc" ? "▼" : "▲") + "</span>" : "") + "</button>";
      return '<th scope="col" data-align="' + c[3] + '"' + aria + ">" + inner + "</th>";
    }).join("") + "</tr>";
    var body = shown.map(function (r) {
      var cached = sparks[r.symbol];
      return "<tr><td><span class=\"pf-sym\">" + esc(r.symbol) + "</span></td><td class=\"pf-name\">" + esc(r.name) + "</td>" +
        '<td class="pf-stopcell"><span class="pf-stop" data-tone="' + tone(r.stop.tone) + '"' + (r.stop.why ? ' title="' + esc(r.stop.why) + '"' : "") + ">" + esc(r.stop.text) + "</span>" +
        r.stop.details.map(function (d) { return '<div class="pf-stop-detail">' + esc(d) + "</div>"; }).join("") + "</td>" +
        '<td class="pf-spark" data-spark="' + r.idx + '">' + (cached || '<span class="spark-wait">…</span>') + "</td>" +
        '<td data-align="right">' + esc(r.shares) + '</td><td data-align="right">' + esc(r.buy) + '</td><td data-align="right">' + esc(r.price) + '</td><td data-align="right">' + esc(r.value) + "</td>" +
        '<td data-align="right" data-tone="' + tone(r.pl.tone) + '"><div class="pf-pl">' + esc(r.pl.text) + '</div><div class="pf-pct">' + esc(r.plPct) + "</div></td></tr>";
    }).join("");
    return '<div class="table-box pf-table" tabindex="0" role="region" aria-label="Holdings"><table><caption class="ov-sr">Holdings</caption><thead>' + head + "</thead><tbody>" + body + "</tbody></table></div>";
  }

  function stopsBody(m) {
    return (m.state === "ready" ? '<p class="pf-stopline">' + esc(m.stopSummary.line) + "</p>" : "") + '<p class="ov-note">' + esc(m.stopSetting.line) + "</p>";
  }

  function actionsBody(m, busy) {
    var off = busy !== null || !m.canRefreshFromGroww;
    var reason = busy === null && !m.canRefreshFromGroww && m.refreshReason ? '<p class="ov-note" data-reason>' + esc(m.refreshReason) + "</p>" : "";
    return '<div class="pf-actions"><button type="button" class="ov-button" data-action="refresh"' + (busy !== null ? " disabled" : "") + ">" + (busy === "refresh" ? "Refreshing…" : "Refresh") + "</button>" +
      '<button type="button" class="ov-button" data-action="refresh-groww"' + (off ? " disabled" : "") + ">" + (busy === "groww" ? "Reading Groww…" : "Refresh from Groww") + "</button></div>" + reason +
      '<p class="ov-note">Refresh asks the dashboard again. Refresh from Groww reads your holdings from Groww now.</p>';
  }

  function chartBody(c, tab) {
    var tabs = c.tabs.length > 1 ? '<div class="pf-tabs" role="group" aria-label="Chart">' + c.tabs.map(function (t) {
      return '<button type="button" data-tab="' + esc(t.id) + '" aria-pressed="' + (t.id === tab ? "true" : "false") + '">' + esc(t.label) + "</button>";
    }).join("") + "</div>" : "";
    return tabs + "<div data-chart-mount></div>" + (tab === "invested" ? '<p class="ov-note">' + esc(c.investedNote) + "</p>" : "");
  }


  // ---- the second half: allocation, news, returns, dividends, realised profit, import --------------------------------------------------------
  function allocationBody(a, basis) {
    var tabs = '<div class="pf-tabs" role="group" aria-label="Share of">' + [["current", "Current value"], ["invested", "Invested"]].map(function (t) {
      return '<button type="button" data-basis="' + t[0] + '" aria-pressed="' + (t[0] === basis ? "true" : "false") + '">' + esc(t[1]) + "</button>";
    }).join("") + "</div>";
    return '<p class="ov-line">' + esc(a.summary) + "</p>" + tabs + '<div class="pf-alloc">' + [a.asset, a.cap, a.sector].map(function (l) { return Bars.html(l); }).join("") + "</div>" +
      a.notes.map(function (n) { return '<p class="ov-note">' + esc(n) + "</p>"; }).join("") + '<p class="ov-note">' + esc(a.definition) + "</p>";
  }

  function newsBody(m) {
    var items = m.items.map(function (n) {
      var title = n.href ? '<a class="pf-headline" href="' + esc(n.href) + '" target="_blank" rel="noopener noreferrer">' + esc(n.title) + "</a>" : '<span class="pf-headline">' + esc(n.title) + "</span>";
      var word = n.tag === "positive" ? "Positive" : n.tag === "negative" ? "Negative" : "Neutral";
      return '<li class="pf-news-item"><div class="pf-news-top"><span class="pf-sym">' + esc(n.symbol) + '</span>' + (n.change ? '<span class="pf-change" data-tone="' + tone(n.change.tone) + '">Day change ' + esc(n.change.text) + "</span>" : "") +
        '<span class="pf-tag" data-tag="' + n.tag + '">' + word + "</span></div>" + title + '<div class="pf-news-meta">' + esc(n.source ? n.source + " · " + n.time : n.time) + "</div></li>";
    }).join("");
    return '<p class="ov-note">News on your holdings is an input to your research, not a recommendation.</p>' + (m.note ? '<p class="ov-note">' + esc(m.note) + "</p>" : "") + (m.changeHidden ? '<p class="ov-note">The day change is not shown: it needs a fresh read of your holdings.</p>' : "") + '<ul class="pf-newslist">' + items + "</ul>";
  }

  function big(t) { return '<div class="pf-big" data-tone="' + tone(t.tone) + '">' + esc(t.text) + "</div>"; }
  function pairs(list) { return '<ul class="pf-pairs">' + list.map(function (x) { return "<li><span>" + x[0] + "</span><span>" + x[1] + "</span></li>"; }).join("") + "</ul>"; }
  function returnsBody(r) {
    return big(r.headline) + '<p class="ov-note">a year, before charges · ' + esc(r.period) + " · " + esc(r.bought) + " bought" + (r.withDividends ? ", dividends included" : "") + "</p>" +
      pairs(r.rows.map(function (b) { return ["The same money in " + esc(b.label), '<span data-tone="' + tone(b.xirr.tone) + '">' + esc(b.xirr.text) + '</span> · <span data-tone="' + tone(b.gap.tone) + '">' + esc(b.gap.text) + "</span>"]; })) +
      (r.skipped ? '<p class="ov-note">' + esc(r.skipped) + "</p>" : "") + '<p class="ov-note">' + esc(r.imported) + "</p>";
  }
  function dividendsBody(d) {
    return '<div class="pf-big">' + esc(d.total) + '</div><p class="ov-note pf-gap">' + esc(d.line) + "</p>" + Bars.html(d.quarters) +
      (d.top.length ? '<p class="ov-note">Most from: ' + d.top.map(function (t) { return esc(t.company) + " " + esc(t.amount); }).join(" · ") + "</p>" : "") + '<p class="ov-note">' + esc(d.imported) + "</p>";
  }
  function realisedBody(r) {
    var st = r.stats;
    return big(st.realised) + '<p class="ov-note">realised, ' + esc(st.period) + "</p>" +
      pairs(st.split.map(function (x) { return [esc(x.name) + " (" + esc(plural(x.lots)) + ")", '<span data-tone="' + tone(x.pnl.tone) + '">' + esc(x.pnl.text) + "</span>"]; }).concat([["Charges paid", esc(r.charges.total)]])) +
      (r.charges.rows.length ? '<p class="ov-note">' + r.charges.rows.slice(0, 4).map(function (c) { return esc(c.name) + " " + esc(c.amount); }).join(" · ") + "</p>" : "") +
      '<p class="ov-note">Still held: ' + esc(st.held) + ". The split is by how long each lot was held, not tax advice.</p>" + '<p class="ov-note">' + esc(r.imported) + "</p>";
  }
  function plural(n) { return n + (n === 1 ? " lot" : " lots"); }

  function importBody(imp) {
    var off = imp.busy ? " disabled" : "";
    return '<p class="ov-note">Import the Dividend Report (PDF) or the Stocks P&amp;L report (xlsx) you downloaded from Groww. Only the table rows are kept. This is not an order and sends nothing to Groww.</p>' +
      '<div class="pf-actions"><button type="button" class="ov-button" data-action="choose-report"' + off + ">" + (imp.busy ? "Importing…" : "Choose a report") + "</button>" +
      '<input type="file" hidden accept=".pdf,.xlsx" data-import-file aria-label="Groww report file"' + off + "></div>" +
      '<p class="ov-note pf-import-msg" role="status" data-import-msg' + (imp.msg ? ' data-tone="' + tone(imp.tone) + '"' : "") + ">" + F.esc(imp.msg || "") + "</p>";
  }

  function base64Of(buf) {
    var bytes = new Uint8Array(buf), bin = "";
    for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return bin;
  }

  // ---- the page ----------------------------------------------------------------------------------------------------------------
  function create(deps) {
    var Portfolio = deps.Portfolio, Model = deps.Model, Chart = deps.ChartPanel, Toast = deps.Toast;

    var alive = false, root = null, onClick = null, onScroll = null, gen = 0, seq = 0;
    var loaders = {}, lastHtml = {}, lastRaw = null, model = null, chartRes = null, chart = null, chartSeq = 0, mainSeq = 0;
    var sort = {key: "valueNum", dir: "desc"}, range = "1M", tab = "value", busy = null, focusId = null;
    var sparks = {}, queue = [], active = 0, sparkGen = 0;
    var anRes = null, basis = "current", newsRes = null, repRes = null, anSeq = 0, newsSeq = 0, repSeq = 0, imp = {busy: false, msg: "", tone: "none"}, onChange = null;

    function slot(name) { return root ? root.querySelector('[data-slot="' + name + '"]') : null; }
    function put(name, html) { var el = slot(name); if (!el || lastHtml[name] === html) return; lastHtml[name] = html; el.innerHTML = html; }
    function now() { return deps.now(); }
    function focusHeading(id) {
      var el = slot(id), h = el ? el.querySelector("h2") : null;
      if (h && typeof h.focus === "function") h.focus();
    }
    function dropChart() { if (chart) { var c = chart; chart = null; try { c.destroy(); } catch (e) { /* already gone */ } } }
    function cue() {
      var el = slot("pf-holdings"), box = el ? el.querySelector(".table-box") : null;
      if (!box || typeof box.setAttribute !== "function") return;
      if (Table.moreToRight(box)) box.setAttribute("data-more", "right"); else if (typeof box.removeAttribute === "function") box.removeAttribute("data-more");
    }

    // ---- sparklines: at most four requests at a time, none after leaving, a failure is "No chart" ---------------------------------
    function sparkHtml(sym, ans) {
      var bars = ans && Array.isArray(ans.bars) ? ans.bars : [];
      return Spark.html({values: bars.map(function (b) { return b && typeof b === "object" ? b.close : null; }), label: String(sym) + ", last 30 days"});
    }
    function setSpark(i, html) {
      var el = slot("pf-holdings"), cell = el ? el.querySelector('[data-spark="' + i + '"]') : null;
      if (cell) cell.innerHTML = html;
    }
    function pump() {
      while (alive && active < MAX_SPARKS && queue.length) {
        (function (job) {
          var g = sparkGen;
          active++;   // one counter for every request in flight, whatever its generation: the limit holds across a refresh
          var done = function (html) {
            active--;
            if (g === sparkGen) { sparks[job.sym] = html; setSpark(job.idx, html); }   // an answer from before a refresh or a leave is dropped, never drawn
            pump();
          };
          var p;
          try { p = Promise.resolve(Portfolio.candles(job.sym)); } catch (e) { p = Promise.reject(e); }
          p.then(function (ans) { done(sparkHtml(job.sym, ans)); }, function () { done(Spark.html({values: null})); });
        })(queue.shift());
      }
    }
    function startSparks() {
      sparkGen++; queue = [];
      var seen = {};
      model.rows.forEach(function (r, i) {
        if (r.symbol === F.NA || sparks[r.symbol] !== undefined || seen[r.symbol]) return;
        seen[r.symbol] = true; queue.push({sym: r.symbol, idx: i});
      });
      pump();
    }

    // ---- painting -----------------------------------------------------------------------------------------------------------------
    function drawActions() { if (model) put("pf-actions", section("pf-actions", {state: "ready", body: actionsBody(model, busy)})); }

    function paintMain(raw) {
      if (!alive) return;
      lastRaw = raw;
      var m = model = Model.holdings(raw, now());
      var bad = m.state === "error" && m.kind === "load";
      put("pf-line", lineHtml(m));
      put("pf-tiles", tilesHtml(m));
      var sparksNeeded = false;
      if (bad) { put("pf-holdings", section("pf-holdings", {state: "error"})); put("pf-pl", section("pf-pl", {state: "error"})); put("pf-stops", section("pf-stops", {state: "error"})); }
      else if (m.state !== "ready") {
        put("pf-holdings", section("pf-holdings", {state: "empty", message: m.message, freshness: m.freshness}));
        put("pf-pl", section("pf-pl", {state: "empty", message: m.message}));
        put("pf-stops", section("pf-stops", {state: "ready", body: stopsBody(m)}));
      } else {
        sparksNeeded = true;
        put("pf-holdings", section("pf-holdings", {state: "ready", body: tableHtml(m, sort, sparks)}));
        put("pf-pl", section("pf-pl", {state: "ready", body: Bars.html(Model.plBars(m.rows))}));
        put("pf-stops", section("pf-stops", {state: "ready", body: stopsBody(m)}));
      }
      drawActions();
      drawAllocation();
      if (chartRes && Model.chart(chartRes, now(), m.kind).state === "empty") paintChart(chartRes);   // its words depend on the holdings (not linked or no history yet)
      if (sparksNeeded) { startSparks(); cue(); } else { sparkGen++; queue = []; }
      if (focusId && MAIN.indexOf(focusId) >= 0) { focusHeading(focusId); focusId = null; }
    }

    function paintChart(res) {
      if (!alive) return;
      chartRes = res;
      dropChart();
      var c = Model.chart(res, now(), model ? model.kind : undefined);
      if (c.tabs.every(function (t) { return t.id !== tab; })) tab = "value";
      if (c.state === "error") put("pf-chart", section("pf-chart", {state: "error"}));
      else if (c.state === "empty") put("pf-chart", section("pf-chart", {state: "empty", message: c.message}));
      else {
        lastHtml["pf-chart"] = null;   // the chart is mounted into fresh markup every time
        put("pf-chart", section("pf-chart", {state: "ready", body: chartBody(c, tab)}));
        var el = slot("pf-chart"), mount = el ? el.querySelector("[data-chart-mount]") : null;
        var draw = function () { return {points: Model.pick(c.points, range, now()), compare: tab === "invested" && c.invested ? Model.pick(c.invested, range, now()) : null}; };
        if (mount) {
          var d0 = draw();
          chart = Chart.mount(mount, {points: d0.points, compare: d0.compare, ranges: Model.RANGES, range: range,
            onRange: function (r) { range = r; var d = draw(); if (chart) chart.update(d.points, d.compare); }});
        }
      }
      if (focusId === "pf-chart") { focusHeading("pf-chart"); focusId = null; }
    }


    // ---- the second half ------------------------------------------------------------------------------------------------------------
    function draw(id, o) { put(slotOf(id), section(id, o)); if (o.state !== "loading" && focusId === id) { focusHeading(slotOf(id)); focusId = null; } }
    function failed(id) { draw(id, {state: "error"}); }

    function drawAllocation() {
      if (!alive || !anRes) return;
      var a = Model.analysis(anRes, basis);
      if (a.state === "error") { failed("pf-allocation"); return; }
      if (a.state === "empty") { draw("pf-allocation", a.retry ? {state: "error", message: a.message} : {state: "empty", message: a.message}); return; }
      draw("pf-allocation", {state: "ready", body: allocationBody(a, basis), freshness: Model.allocationFreshness(a.asOf, model)});
    }

    function drawNews() {
      if (!alive || !newsRes) return;
      var m = Model.news(newsRes, now(), {hideChange: !(model && model.state === "ready" && model.freshness.state === "fresh")});
      if (m.state === "error") { failed("pf-news"); return; }
      if (m.state === "empty") { draw("pf-news", {state: "empty", message: m.message}); return; }
      draw("pf-news", {state: "ready", body: newsBody(m), freshness: {state: F.isTime(m.asOf) ? "fresh" : "unverified", asOf: m.asOf}});
    }

    function drawReports() {
      if (!alive || !repRes) return;
      var m = Model.reports(repRes, now());
      var parts = [["pf-returns", m.returns, returnsBody], ["pf-dividends", m.dividends, dividendsBody], ["pf-realised", m.realised, realisedBody]];
      parts.forEach(function (x) {
        if (x[1].state === "error") failed(x[0]);
        else if (x[1].state === "empty") draw(x[0], {state: "empty", message: x[1].message});
        else draw(x[0], {state: "ready", body: x[2](x[1])});
      });
      var t = m.realised.tile;
      put("pf-realised", Metric.html({label: t.label, value: t.value, sub: t.sub, tone: t.tone, icon: t.icon}));
    }

    function drawImport() { if (alive) draw("pf-import", {state: "ready", body: importBody(imp)}); }

    function switchBasis(b) {
      if (b !== "current" && b !== "invested") return;
      basis = b; drawAllocation();
    }

    function importFailed(message) {
      imp = {busy: false, msg: message, tone: "loss"};
      Toast.show(message, "loss"); drawImport(); focusHeading("pf-import");
    }

    function startImport(f) {
      if (!alive || imp.busy) return;
      var problem = Model.importCheck({name: f ? f.name : null, size: f ? f.size : null});
      if (problem) { imp = {busy: false, msg: problem, tone: "warning"}; drawImport(); return; }
      var g = gen, send = typeof deps.btoa === "function" ? deps.btoa : (typeof btoa === "function" ? btoa : null);
      // a neutral name: the engine puts the name in its refusal sentence, and a Groww file name can hold the account number
      var name = /\.pdf$/i.test(f.name) ? "report.pdf" : "report.xlsx";
      imp = {busy: true, msg: "Sending the report…", tone: "none"}; drawImport();
      var read;
      try { read = Promise.resolve(f.arrayBuffer()); } catch (e) { read = Promise.reject(e); }
      read.then(function (buf) {
        if (!send) throw new Error("no encoder");
        return Portfolio.importReport(name, send(base64Of(buf)));
      }).then(function (answer) {
        if (!alive || g !== gen) return;
        var msg = Model.importResult(answer);
        imp = {busy: false, msg: msg, tone: "profit"};
        Toast.show(msg, "profit"); drawImport(); focusHeading("pf-import");
        loadReports();
      }, function (err) {
        if (!alive || g !== gen) return;
        // the engine's own words only from a real {status, message} failure; anything else (an unreadable file, an exception) is a plain sentence
        importFailed(err && typeof err === "object" && typeof err.status === "number" && typeof err.message === "string" && F.shown(err.message) !== F.NA ? err.message : GENERIC);
      });
    }

    // ---- loading ------------------------------------------------------------------------------------------------------------------
    function showLoading(id) { put(slotOf(id), section(id, {state: "loading"})); }

    function loadMain(opts) {
      var s = ++mainSeq, refresh = opts && opts.refresh === true;
      return loaders.main.load({
        holdings: function () { return Portfolio.holdings(refresh ? {refresh: true} : undefined); },
        state: function () { return deps.Market.state(); }, freshness: function () { return deps.Market.freshness(); }
      }).then(function (res) { if (res === null || !alive || s !== mainSeq) return null; paintMain(res); return res; });
    }
    // the allocation and the news are built by the engine from the holdings it has already read, so they are asked only after the holdings settle
    // (and again after every new holdings read): asked earlier, the engine can answer "Your portfolio has not loaded yet." or use older holdings
    function loadAfterMain(opts) {
      return loadMain(opts).then(function (res) { if (res === null || !alive) return null; return Promise.all([loadAnalysis(), loadNews()]); });
    }
    function loadChart() {
      var s = ++chartSeq;
      return loaders.chart.load({equity: function () { return Portfolio.equityHistory(); }}).then(function (res) {
        if (res === null || !alive || s !== chartSeq) return;
        paintChart(res.equity);
      });
    }


    function loadAnalysis() {
      var q = ++anSeq;
      return loaders.analysis.load({analysis: function () { return Portfolio.analysis(); }}).then(function (r) { if (r === null || !alive || q !== anSeq) return; anRes = r; drawAllocation(); });
    }
    function loadNews() {
      var q = ++newsSeq;
      return loaders.news.load({news: function () { return Portfolio.news(); }}).then(function (r) { if (r === null || !alive || q !== newsSeq) return; newsRes = r; drawNews(); });
    }
    function loadReports() {
      var q = ++repSeq;
      return loaders.reports.load({reports: function () { return Portfolio.reports(); }}).then(function (r) { if (r === null || !alive || q !== repSeq) return; repRes = r; drawReports(); });
    }

    function retry(id) {
      if (id === "pf-allocation") { focusId = id; draw(id, {state: "loading"}); loadAnalysis(); return; }
      if (id === "pf-news") { focusId = id; showLoading(id); loadNews(); return; }
      if (REPORT_IDS.indexOf(id) >= 0) { focusId = id; REPORT_IDS.forEach(function (x) { draw(x, {state: "loading"}); }); loadReports(); return; }
      if (id === "pf-chart") { focusId = id; showLoading(id); dropChart(); loadChart(); return; }
      if (MAIN.indexOf(id) < 0) return;
      focusId = id;
      MAIN.forEach(showLoading);
      loadAfterMain();
    }

    function refresh() {
      if (!alive || busy !== null) return;
      busy = "refresh"; focusId = "pf-actions"; drawActions();
      var g = gen;
      Promise.all([loadAfterMain({refresh: true}), loadChart()]).then(function () {
        if (g !== gen) return;
        busy = null; drawActions(); if (focusId === "pf-actions") { focusHeading("pf-actions"); focusId = null; }
      });
    }

    function refreshGroww() {
      if (!alive || busy !== null || !model || model.canRefreshFromGroww !== true) return;
      busy = "groww"; focusId = "pf-actions"; drawActions();
      var g = gen, s = ++mainSeq;
      var call;
      try { call = Promise.resolve(Portfolio.refreshFromGroww()); } catch (e) { call = Promise.reject(e); }
      call.then(function (answer) {
        if (!alive || g !== gen) return;
        busy = null;
        if (s !== mainSeq) { drawActions(); return; }   // a newer load already drew; this older answer must not overwrite it
        var prev = lastRaw || {};
        paintMain({holdings: {ok: true, data: answer}, state: prev.state, freshness: prev.freshness});
        focusHeading("pf-actions"); focusId = null;
        loadAnalysis(); loadNews();   // built from the holdings just read
      }, function (err) {
        if (!alive || g !== gen) return;
        busy = null;
        // the server's own words only from a real {status, message} failure (the Api client's); anything else is the plain sentence
        var msg = err && typeof err === "object" && typeof err.status === "number" && typeof err.message === "string" && F.shown(err.message) !== F.NA ? err.message : "Could not load this.";
        Toast.show(msg, "loss");
        drawActions(); focusHeading("pf-actions"); focusId = null;
      });
    }

    function sortBy(key) {
      var col = COLUMNS.filter(function (c) { return c[1] === key; })[0];
      if (!col || !model || model.state !== "ready") return;
      sort = sort.key === key ? {key: key, dir: sort.dir === "asc" ? "desc" : "asc"} : {key: key, dir: col[2] === "number" ? "desc" : "asc"};
      var el = slot("pf-holdings"), box = el ? el.querySelector(".table-box") : null, left = box && typeof box.scrollLeft === "number" ? box.scrollLeft : 0;
      put("pf-holdings", section("pf-holdings", {state: "ready", body: tableHtml(model, sort, sparks)}));
      var nb = el ? el.querySelector(".table-box") : null;
      if (nb && left) nb.scrollLeft = left;
      cue();
      var btn = el ? el.querySelector('button[data-sort-key="' + key + '"]') : null;
      if (btn && typeof btn.focus === "function") btn.focus();
    }

    function switchTab(id) {
      if (id === tab || !chartRes) return;
      tab = id; focusId = null;
      paintChart(chartRes);
    }

    function teardown() {
      alive = false; gen++; sparkGen++; queue = [];
      Object.keys(loaders).forEach(function (k) { loaders[k].cancel(); });
      dropChart();
      if (root && onClick) root.removeEventListener("click", onClick);
      if (root && onChange) root.removeEventListener("change", onChange);
      if (root && onScroll) root.removeEventListener("scroll", onScroll, true);
      if (onScroll && deps.win) deps.win.removeEventListener("resize", onScroll);
      root = onClick = onChange = onScroll = null; busy = null; focusId = null;
    }

    function render(el) {
      teardown();
      alive = true; root = el; lastHtml = {}; lastRaw = null; model = null; chartRes = null; sparks = {}; busy = null; tab = "value";
      loaders = {main: deps.Loader.create(), chart: deps.Loader.create(), analysis: deps.Loader.create(), news: deps.Loader.create(), reports: deps.Loader.create()};
      anRes = newsRes = repRes = null; basis = "current"; imp = {busy: false, msg: "", tone: "none"};
      el.innerHTML = '<div class="pf-page"><div data-slot="pf-line"></div>' +
        '<div class="pf-tiles"><div data-slot="pf-tiles"></div><div data-slot="pf-realised"></div></div>' +
        '<div class="pf-mid"><div data-slot="pf-chart"></div><div class="pf-side"><div data-slot="pf-stops"></div><div data-slot="pf-actions"></div></div></div>' +
        '<div data-slot="pf-holdings"></div><div data-slot="pf-pl"></div>' +
        '<div data-slot="pf-allocation"></div><div data-slot="pf-news"></div>' +
        '<div class="pf-trio"><div data-slot="pf-returns"></div><div data-slot="pf-dividends"></div><div data-slot="pf-realised-card"></div></div><div data-slot="pf-import"></div></div>';
      onClick = function (e) {
        var t = e && e.target && typeof e.target.closest === "function" ? e.target : null;
        if (!t) return;
        var r = t.closest("button[data-retry]");
        if (r) { retry(r.getAttribute("data-retry")); return; }
        var s = t.closest("button[data-sort-key]");
        if (s) { sortBy(s.getAttribute("data-sort-key")); return; }
        var b = t.closest("button[data-tab]");
        if (b) { switchTab(b.getAttribute("data-tab")); return; }
        var bs = t.closest("button[data-basis]");
        if (bs) { switchBasis(bs.getAttribute("data-basis")); return; }
        var a = t.closest("button[data-action]"), act = a ? a.getAttribute("data-action") : null;
        if (act === "refresh") refresh(); else if (act === "refresh-groww") refreshGroww();
        else if (act === "choose-report" && !imp.busy) { var el = slot("pf-import"), inp = el ? el.querySelector("input[data-import-file]") : null; if (inp && typeof inp.click === "function") inp.click(); }
      };
      onChange = function (e) {
        var t = e && e.target;
        if (!t || typeof t.getAttribute !== "function" || t.getAttribute("data-import-file") === null) return;
        var f = t.files && t.files[0] ? t.files[0] : null;
        try { t.value = ""; } catch (err) { /* a browser that refuses: the same file simply cannot be chosen twice in a row */ }   // so choosing the same file again still fires
        if (f) startImport(f);
      };
      onScroll = function () { cue(); };
      el.addEventListener("click", onClick);
      el.addEventListener("change", onChange);
      el.addEventListener("scroll", onScroll, true);   // scroll does not bubble; the capture phase sees the table box's own scrolling
      if (deps.win) deps.win.addEventListener("resize", onScroll);
      ["pf-holdings", "pf-pl", "pf-chart", "pf-stops", "pf-allocation", "pf-news", "pf-returns", "pf-dividends", "pf-realised"].forEach(showLoading);
      drawImport();
      return Promise.all([loadAfterMain(), loadChart(), loadReports()]);
    }

    return {render: render, leave: teardown};
  }

  var api = {create: create};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") {
    window.IDEV = window.IDEV || {};
    window.IDEV.PortfolioPage = api;
    var I = window.IDEV;
    if (I.App && I.MarketService && I.PortfolioService && I.Loader && I.PortfolioModel && I.ChartPanel && I.Toast) {
      I.App.register("portfolio", create({Market: I.MarketService, Portfolio: I.PortfolioService, Loader: I.Loader, Model: I.PortfolioModel, ChartPanel: I.ChartPanel, Toast: I.Toast,
        win: window, now: function () { return Date.now(); }}));
    }
  }
})();
