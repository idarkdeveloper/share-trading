// The Portfolio page. One slot per section; the holdings group (tiles, table, profit-or-loss bars, stop-losses card, refresh card) loads
// from three routes and settles together, the value chart loads on its own, so one failing route marks only its own sections. The model
// (portfolio-model.js) decides every word and figure; this file draws them with the stage 1 components, escapes engine text and wires the
// actions: a retry per section, sort, the chart tabs, Refresh (a read) and Refresh from Groww (one request per press, never repeated by
// itself). The stop-losses setting is shown read-only. create(deps) is for tests; the browser registers one instance as "portfolio".
// While Practice is the account shown (deps.account() says "practice") the page draws the practice account's sections (pages/practice.js, made by deps.practice()) in place of
// the holdings group, the Refresh card and the report import, and every section that still shows the real Groww account says "Live only" in its heading. In Live nothing differs.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var Sec = lib("Section", "../components/section.js"), Metric = lib("MetricCard", "../components/metric-card.js");
  var Fresh = lib("Freshness", "../components/freshness.js"), Bars = lib("BarList", "../components/bar-list.js");
  var Spark = lib("Sparkline", "../components/sparkline.js"), Table = lib("DataTable", "../components/data-table.js");
  var F = lib("Format", "../components/format.js"), Reports = lib("PortfolioReports", "./portfolio-reports.js");

  var TITLES = {"pf-chart": "Portfolio value over time", "pf-holdings": "Holdings", "pf-pl": "Profit or loss by holding", "pf-stops": "Stop-losses at Groww", "pf-actions": "Refresh",
    "pf-allocation": "Allocation", "pf-news": "News on your holdings", "pf-returns": "Your return", "pf-dividends": "Dividends", "pf-realised": "Realised profit and charges", "pf-import": "Import Groww reports"};
  // a section's id is its data-section; the realised-profit card sits in its own slot because the tile above already uses the slot named pf-realised
  function slotOf(id) { return id === "pf-realised" ? "pf-realised-card" : id; }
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
  function sectionHtml(id, o) { return Sec.html(Object.assign({id: id, title: TITLES[id], retry: true}, o)).replace("<h2 id=", '<h2 tabindex="-1" id='); }
  var PRACTICE = "practice", LIVE_ONLY = " · Live only";
  var LIVE_ONLY_NOTE = "Live only: the sections below show your real Groww account, not practice money. The holdings table, Refresh and the report import are in the Live view.";
  var NO_PRACTICE = "The practice account's sections could not be loaded.";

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
        '<td class="pf-shares" data-align="right" data-label="Shares">' + esc(r.shares) + '</td><td class="pf-buy" data-align="right" data-label="Buy price">' + esc(r.buy) + '</td><td class="pf-price" data-align="right" data-label="Price">' + esc(r.price) + '</td><td class="pf-value" data-align="right" data-label="Value">' + esc(r.value) + "</td>" +
        '<td class="pf-result" data-align="right" data-label="Profit or loss" data-tone="' + tone(r.pl.tone) + '"><div class="pf-pl">' + esc(r.pl.text) + '</div><div class="pf-pct">' + esc(r.plPct) + "</div></td></tr>";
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


  // ---- the page ----------------------------------------------------------------------------------------------------------------
  function create(deps) {
    var Portfolio = deps.Portfolio, Model = deps.Model, Chart = deps.ChartPanel, Toast = deps.Toast;

    var alive = false, root = null, onClick = null, onScroll = null, gen = 0, seq = 0;
    var loaders = {}, lastHtml = {}, lastRaw = null, model = null, chartRes = null, chart = null, chartSeq = 0, mainSeq = 0;
    var sort = {key: "valueNum", dir: "desc"}, range = "1M", tab = "value", busy = null, focusId = null;
    var sparks = {}, queue = [], active = 0, sparkGen = 0;
    var onChange = null, practiceView = false, practicePart = null;
    // in the Practice view every section this page still draws is about the real account, and its heading says so
    function section(id, o) { return practiceView ? sectionHtml(id, Object.assign({title: TITLES[id] + LIVE_ONLY}, o)) : sectionHtml(id, o); }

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

    // the second half (allocation, news, report cards, import) lives in portfolio-reports.js; it draws through the page's own section drawing
    var reports = Reports.create({deps: deps, alive: function () { return alive; }, gen: function () { return gen; }, model: function () { return model; }, now: now,
      slot: slot, put: put, draw: draw, failed: failed, showLoading: showLoading, focusHeading: focusHeading, setFocus: function (id) { focusId = id; }});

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
      reports.drawAllocation();
      if (chartRes && Model.chart(chartRes, now(), m.kind).state === "empty") paintChart(chartRes);   // its words depend on the holdings (not linked or no history yet)
      if (sparksNeeded && slot("pf-holdings")) { startSparks(); cue(); } else { sparkGen++; queue = []; }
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
      return loadMain(opts).then(function (res) { if (res === null || !alive) return null; return reports.loadBuilt(); });
    }
    function loadChart() {
      var s = ++chartSeq;
      return loaders.chart.load({equity: function () { return Portfolio.equityHistory(); }}).then(function (res) {
        if (res === null || !alive || s !== chartSeq) return;
        paintChart(res.equity);
      });
    }


    function retry(id) {
      if (reports.retry(id)) return;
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
        reports.loadBuilt();   // built from the holdings just read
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
      reports.cancel();
      dropChart();
      if (practicePart) { var part = practicePart; practicePart = null; try { part.leave(); } catch (e) { /* already gone */ } }
      if (root && onClick) root.removeEventListener("click", onClick);
      if (root && onChange) root.removeEventListener("change", onChange);
      if (root && onScroll) root.removeEventListener("scroll", onScroll, true);
      if (onScroll && deps.win) deps.win.removeEventListener("resize", onScroll);
      root = onClick = onChange = onScroll = null; busy = null; focusId = null;
    }

    function render(el) {
      teardown();
      alive = true; root = el; lastHtml = {}; lastRaw = null; model = null; chartRes = null; sparks = {}; busy = null; tab = "value";
      loaders = {main: deps.Loader.create(), chart: deps.Loader.create()};
      reports.start();
      practiceView = typeof deps.account === "function" && deps.account() === PRACTICE;
      if (practiceView) return renderPractice(el);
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
        if (bs) { reports.switchBasis(bs.getAttribute("data-basis")); return; }
        var a = t.closest("button[data-action]"), act = a ? a.getAttribute("data-action") : null;
        if (act === "refresh") refresh(); else if (act === "refresh-groww") refreshGroww();
        else if (act === "choose-report") reports.chooseReport();
      };
      onChange = function (e) { reports.onChange(e); };
      onScroll = function () { cue(); };
      el.addEventListener("click", onClick);
      el.addEventListener("change", onChange);
      el.addEventListener("scroll", onScroll, true);   // scroll does not bubble; the capture phase sees the table box's own scrolling
      if (deps.win) deps.win.addEventListener("resize", onScroll);
      ["pf-holdings", "pf-pl", "pf-chart", "pf-stops", "pf-allocation", "pf-news", "pf-returns", "pf-dividends", "pf-realised"].forEach(showLoading);
      reports.drawImport();
      return Promise.all([loadAfterMain(), loadChart(), reports.loadReports()]);
    }

    // The Practice view: the practice account's own sections first, then the sections that stay about the real account, each marked Live only. The holdings group's slots
    // (the line, the tiles, the table, profit or loss, stop-losses, Refresh) and the import card are not drawn, so nothing of them is shown and Refresh from Groww cannot be pressed.
    function renderPractice(el) {
      el.innerHTML = '<div class="pf-page" data-account="practice"><div data-slot="pf-practice"></div>' +
        '<p class="practice-notice pf-liveonly">' + F.esc(LIVE_ONLY_NOTE) + "</p>" +
        '<div data-slot="pf-chart"></div><div data-slot="pf-allocation"></div><div data-slot="pf-news"></div>' +
        '<div class="pf-trio"><div data-slot="pf-returns"></div><div data-slot="pf-dividends"></div><div data-slot="pf-realised-card"></div></div></div>';
      onClick = function (e) {
        var t = e && e.target && typeof e.target.closest === "function" ? e.target : null;
        if (!t) return;
        var r = t.closest("button[data-retry]");
        if (r) { retry(r.getAttribute("data-retry")); return; }
        var b = t.closest("button[data-tab]");
        if (b) { switchTab(b.getAttribute("data-tab")); return; }
        var bs = t.closest("button[data-basis]");
        if (bs) reports.switchBasis(bs.getAttribute("data-basis"));
      };
      el.addEventListener("click", onClick);
      ["pf-chart", "pf-allocation", "pf-news", "pf-returns", "pf-dividends", "pf-realised"].forEach(showLoading);
      var made = null, drawn = null, host = slot("pf-practice");
      try { made = typeof deps.practice === "function" ? deps.practice() : null; } catch (e) { made = null; }
      if (made && typeof made.render === "function" && host) { practicePart = made; try { drawn = made.render(host); } catch (e) { drawn = null; } }
      else if (host) host.innerHTML = '<p class="practice-notice">' + F.esc(NO_PRACTICE) + "</p>";
      return Promise.all([loadAfterMain(), loadChart(), reports.loadReports(), drawn]);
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
        win: window, now: function () { return Date.now(); }, account: function () { return I.App.account(); }, practice: function () { return I.PracticePage ? I.PracticePage.make() : null; }}));
    }
  }
})();
