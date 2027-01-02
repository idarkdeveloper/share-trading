// The Strategy lab page: the friction gate, the settings in force (read-only), the six paper accounts, and the slots the research results fill
// (strategy-results.js, through IDEV.StrategyResults.sections), and the Run block of each of the four tools (strategy-run.js, stage 9c). It changes no setting and places
// no order; a run only reads prices and replaces a result, and a result is research, not a recommendation. The model (strategy-model.js) decides every word and figure; this file
// draws them with the stage 1 and 5 components, escapes engine text everywhere (title attributes included) and wires: a retry per section, Refresh on the paper
// accounts and the account tabs.
//  - the state comes from the shell's shared read (deps.State({maxAgeMs: 60000})), on render and every 60 seconds while the page is shown and the tab visible (every 10
//    seconds while one of the four tools runs, or a start has no clear answer yet; one timer, and no read begins while another is on its way);
//    the page never reads /api/state itself. deps.State answers {data, at}: the time shown for a read is the shared read's own time; The paper accounts are read on render, on Refresh and on their retry only (one in flight);
//  - one Loader per section and a sequence number per load, so a late or older answer never draws and one failing section never marks another;
//  - a failed refresh keeps the earlier figures on screen, marked with the time of the read they came from, with one retry; the plain error section only when
//    nothing was ever read;
//  - every time shown is made from deps.now(), the page's clock, so nothing depends on the real date;
//  - the chosen paper account lives in the address (acct) through IDEV.Address, never in browser storage.
// A results section is {id, title, draw(stateResult, params, now) -> {state, message?, body}, onClick?(target, ctx) -> boolean}; ctx is {params(), setParams(o),
// repaint(), save(name, text) (components/file-save.js: a file made in the browser from what the page already holds)}. create(deps) is for tests; the browser registers one instance as "strategy".
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var Sec = lib("Section", "../components/section.js"), F = lib("Format", "../components/format.js"), Table = lib("DataTable", "../components/data-table.js");
  var Metric = lib("MetricCard", "../components/metric-card.js");

  var EVERY_MS = 60000;
  var LEAD = "Research results, not recommendations and not orders. A run here only reads prices and replaces a result.";
  var TITLES = {"sg-friction": "Friction gate", "sg-params": "Settings in force", "sg-paper": "Paper accounts", "sg-factor": "Portfolio backtest", "sg-validation": "Is it skill or luck?",
    "sg-signals": "Signal lab", "sg-screen": "Factor screen", "sg-deals": "Investor deals backtest"};
  var RESULT_SLOTS = ["sg-factor", "sg-validation", "sg-signals", "sg-screen", "sg-deals"];
  var STATE_SLOTS = ["sg-friction", "sg-params"];
  var NAMES = ["sg-friction", "sg-params", "sg-paper"].concat(RESULT_SLOTS);
  var TONES = ["profit", "loss", "warning", "flat", "none"];
  var MARK = {Passed: "✓", Failed: "✕", Incomplete: "…", "Not evaluated": "–"};   // a mark as well as a colour
  var GROUPS = [["settings", "From the Settings card"], ["server", "From the server's settings file"], ["account", "Fixed when the account started"], ["code", "Fixed in the engine"]];
  var FAST_MS = 10000;   // while a run is going
  var NOT_HERE = "This result could not be drawn on this page.";

  function tone(t) { return TONES.indexOf(t) >= 0 ? t : "none"; }
  function esc(v) { return F.esc(F.shown(v)); }
  function section(id, o) { return Sec.html(Object.assign({id: id, title: TITLES[id], retry: true}, o)).replace("<h2 id=", '<h2 tabindex="-1" id='); }

  // ---- drawing -----------------------------------------------------------------------------------------------------------------
  function box(label, head, body) {
    return '<div class="table-box sg-table" tabindex="0" role="region" aria-label="' + F.esc(label) + '"><table><caption class="ov-sr">' + esc(label) + "</caption><thead><tr>" +
      head.map(function (h) { return '<th scope="col"' + (h[1] ? ' data-align="' + h[1] + '"' : "") + ">" + esc(h[0]) + "</th>"; }).join("") + "</tr></thead><tbody>" + body + "</tbody></table></div>";
  }
  // a closed-by-default block with a one-line summary (native <details>: keyboard reachable, nothing to script); `open` comes from the page's own memory of what the person opened
  function foldHtml(isOpen, key, summary, inner) {
    return '<details class="sg-fold" data-fold="' + F.esc(key) + '"' + (isOpen ? " open" : "") + '><summary>' + esc(summary) + "</summary>" + inner + "</details>";
  }
  // a compact list of the page's sections at the top: buttons, not "#" anchors (the router reads the address hash)
  function jumpHtml() {
    return '<nav class="sg-jump" aria-label="Jump to a section"><span class="sg-jump-label">Jump to</span>' + NAMES.map(function (id) { return '<button type="button" class="sg-jump-btn" data-jump="' + id + '">' + esc(TITLES[id]) + "</button>"; }).join("") + "</nav>";
  }
  function toned(t, text, align, label) { return "<td" + (align ? ' data-align="' + align + '"' : "") + (label ? ' data-label="' + label + '"' : "") + ' data-tone="' + tone(t) + '">' + esc(text) + "</td>"; }

  function frictionBody(m, isOpen) {
    var g = m.gate, v = g.verdict;
    var head = '<div class="sg-gate" data-tone="' + tone(v.tone) + '" data-verdict="' + F.esc(v.word) + '"><span class="sg-gate-word"><span aria-hidden="true">' + (MARK[v.word] || "") + "</span> " + esc(v.text) +
      '</span><p class="sg-gate-text">' + esc(g.text) + "</p></div>" + '<p class="sg-note">The gate only reports. It changes no setting.</p>';
    if (!m.figures.length && !m.checks.length) return head;
    var tiles = '<div class="sg-tiles">' + m.figures.map(function (f) { return Metric.html({label: f.label, value: f.value, tone: f.tone}); }).join("") + "</div>";
    var checks = m.checks.length ? box("Friction checks", [["Check"], ["Level"], ["Target"], ["What the engine measured"]], m.checks.map(function (c) {
      return "<tr><td>" + esc(c.name) + '</td><td class="sg-level" data-tone="' + tone(c.level.tone) + '" data-level="' + F.esc(c.level.word) + '">' + esc(c.level.text) + "</td><td>" + esc(c.target) + '</td><td class="sg-wrap">' + esc(c.text) + "</td></tr>";
    }).join("")) : "";
    var rebs = m.rebalances.length ? foldHtml(isOpen("friction-rebalances"), "friction-rebalances", "Monthly rebalances (" + m.rebalances.length + ")", box("Monthly rebalances", [["Date"], ["Kind"], ["Turnover", "right"], ["Charges", "right"], ["Active share", "right"]], m.rebalances.map(function (r) {
      return "<tr><td>" + esc(r.date) + "</td><td>" + esc(r.kind) + '</td><td data-align="right">' + esc(r.turnover) + '</td><td data-align="right">' + esc(r.charges) + '</td><td data-align="right">' + esc(r.activeShare) + "</td></tr>";
    }).join(""))) : '<p class="sg-note">No rebalance is recorded yet.</p>';
    var line = '<p class="sg-note">' + (m.since ? "Started " + esc(m.since) + " · " : "") + "last rebalance " + esc(m.lastRebalance) + ".</p>";
    return head + tiles + line + checks + rebs;
  }

  function paramsBody(m) {
    var out = '<p class="sg-note">Read-only. Nothing here can be changed from this page.</p><div class="sg-groups">';
    GROUPS.forEach(function (g) {
      var rows = m.rows.filter(function (r) { return r.where === g[0]; });
      if (!rows.length) return;
      out += '<div class="sg-group" data-where="' + g[0] + '"><h3 class="sg-sub">' + esc(g[1]) + '</h3><p class="sg-note">' + esc(m.notes[g[0]]) + "</p><dl class=\"sg-dl\">" +
        rows.map(function (r) { return '<div data-where="' + r.where + '"><dt>' + esc(r.label) + "</dt><dd>" + esc(r.value) + "</dd></div>"; }).join("") + "</dl></div>";
    });
    return out + "</div>";
  }

  function accountsBody(m, ctx, isOpen) {
    var started = m.rows.filter(function (r) { return r.status === "Started"; });
    var tabs = started.length ? '<div class="sg-tabs" role="tablist" aria-label="Paper account">' + started.map(function (r) {
      var on = r.key === m.chosen;
      return '<button type="button" role="tab" class="sg-tab" id="sg-tab-' + F.esc(r.key) + '" data-acct="' + F.esc(r.key) + '" aria-selected="' + (on ? "true" : "false") + '" aria-controls="sg-acct-panel" tabindex="' + (on ? "0" : "-1") + '">' + esc(r.title) + "</button>";
    }).join("") + "</div>" : "";
    var rows = m.rows.map(function (r) {
      var name = '<td class="sg-name"><b>' + esc(r.title) + "</b></td>", status = '<td class="sg-status" data-status="' + F.esc(r.status) + '">' + esc(r.status) + "</td>";
      if (r.status !== "Started") {
        var why = r.status === "Unreadable" ? "Could not be read: " + F.shown(r.error) : r.about;
        return "<tr data-key=\"" + F.esc(r.key) + '">' + name + status + '<td' + (started.length ? ' colspan="7"' : "") + ' class="sg-wrap" title="' + F.esc(why) + '">' + esc(why) + "</td></tr>";
      }
      return '<tr data-key="' + F.esc(r.key) + '">' + name + status + '<td data-align="right" data-label="Value">' + esc(r.value) + "</td>" + toned(r.retTone, r.ret, "right", "Return") + toned(r.gapTone, r.gap, "right", "Gap to its fund") +
        '<td data-align="right" data-label="Worst fall">' + esc(r.worst) + '</td><td data-align="right" data-label="Charges">' + esc(r.charges) + '</td><td data-align="right" data-label="Rebalances">' + esc(r.rebalances) + '</td><td class="sg-nowrap" data-label="Since">' + esc(r.since) + "</td></tr>";
    }).join("");
    var head = started.length ? [["Account"], ["Status"], ["Value", "right"], ["Return", "right"], ["Gap to its fund", "right"], ["Worst fall", "right"], ["Charges", "right"], ["Rebalances", "right"], ["Since"]] : [["Account"], ["Status"], ["About"]];   // with no account started there are no figures to head
    var table = box("The six paper accounts", head, rows) +
      (started.length ? '<p class="sg-note">Rebalances include the first build. The gaps to the Nifty 50 and to cash are in the chosen account\'s panel below.</p>' : "");
    var pick = started.filter(function (r) { return r.key === m.chosen; })[0];
    var gaps = pick ? '<dl class="sg-dl" data-list="chosen-gaps"><div><dt>Gap to the Nifty 50</dt><dd>' + esc(pick.nifty) + "</dd></div><div><dt>Gap to cash</dt><dd>" + esc(pick.cash) + "</dd></div></dl>" : "";
    var hold = m.holdings.length ? foldHtml(isOpen("holdings"), "holdings", "Holdings of the chosen account (" + m.holdings.length + (m.holdings.length === 1 ? " stock)" : " stocks)"),
      box("Holdings", [["Stock"], ["Shares", "right"], ["Value", "right"], ["Weight", "right"]], m.holdings.map(function (h) {
        return "<tr><td>" + esc(h.symbol) + '</td><td data-align="right">' + esc(h.qty) + '</td><td data-align="right">' + esc(h.value) + '</td><td data-align="right">' + esc(h.weight) + "</td></tr>";
      }).join(""))) : "";
    var chart = m.chart ? '<div data-chart-mount></div><p class="sg-note">' + esc(m.chart.title) + ", as the engine stores it. The dashed line is " + esc(m.chart.compareLabel) + ".</p>" : (started.length ? '<p class="sg-note">No value history is recorded for this account yet.</p>' : "");
    var panel = started.length ? '<div role="tabpanel" id="sg-acct-panel" aria-labelledby="sg-tab-' + F.esc(m.chosen) + '" tabindex="-1">' + gaps + chart + hold + "</div>" : chart + hold;
    var all = m.all ? '<div data-all-mount></div><p class="sg-note">' + esc(m.all.title) + ", as the engine stores it, each from its own first day." + (m.all.without.length ? " No line: " + esc(m.all.without.join(", ")) + "." : "") + "</p>" : "";
    return '<p class="sg-note">' + esc(m.note) + "</p>" + (m.message ? '<p class="sg-note">' + esc(m.message) + "</p>" : "") + ctx.bar + all + table + tabs + panel;
  }

  // ---- the page ----------------------------------------------------------------------------------------------------------------
  function create(deps) {
    var Model = deps.Model, Strategy = deps.Strategy, Address = deps.Address;
    var alive = false, root = null, onClick = null, onKey = null, onToggle = null, onVisible = null, onScroll = null, timer = null, seq = 0, focusId = null;
    var timerMs = 0, reading = false;
    var Run = deps.Run ? deps.Run.create({Service: Strategy, Model: deps.RunModel, Dialog: deps.Dialog, Toast: deps.Toast, doc: deps.doc, now: function () { return deps.now(); }, isOpen: function (key) { return isOpen(key); },
      reload: function () { if (alive) loadState(false, {fresh: true}); }}) : null;
    var loaders = {}, stamp = {}, lastHtml = {}, charts = {}, pending = {}, paperChart = null, allChart = null;
    var mem = {};   // what a results section keeps between draws (rows shown so far), reset when the page is rendered
    var folds = {};   // what the person opened (data-fold key -> true), kept in memory across repaints and visits
    function isOpen(key) { return folds[key] === true; }
    var stateGood = null, stateAt = null, stateStale = false, stateRes = null, paperRes = null, paperGood = null, paperAt = null, paperBusy = false, paperStale = false, chosen = null, chart = null;

    function slot(name) { return root ? root.querySelector('[data-slot="' + name + '"]') : null; }
    function put(name, html) { var el = slot(name); if (!el || lastHtml[name] === html) return false; lastHtml[name] = html; el.innerHTML = html; return true; }
    function now() { return deps.now(); }
    function results() { var r = deps.Results || (typeof window !== "undefined" && window.IDEV ? window.IDEV.StrategyResults : null); return r && Array.isArray(r.sections) ? r.sections : []; }
    function addr() { var h = deps.win && deps.win.location ? deps.win.location.hash : ""; return Address.parse(typeof h === "string" ? h : "").params; }
    function setParams(o) {
      var cur = addr(), next = {}, k;
      for (k in cur) if (Object.prototype.hasOwnProperty.call(cur, k)) next[k] = cur[k];
      for (k in o) if (Object.prototype.hasOwnProperty.call(o, k)) { if (o[k] === null) delete next[k]; else next[k] = o[k]; }
      try { Address.replace("strategy", next, deps.history); } catch (e) { /* a document that may not rewrite its address still shows the chosen account */ }
    }
    function focusHeading(id) { var el = slot(id), h = el ? el.querySelector("h2") : null; if (h && typeof h.focus === "function") h.focus(); }

    function cue() {
      var boxes = root && typeof root.querySelectorAll === "function" ? root.querySelectorAll(".table-box") : [];
      for (var i = 0; i < boxes.length; i++) {
        var b = boxes[i];
        if (typeof b.setAttribute !== "function") continue;
        if (Table.moreToRight(b)) b.setAttribute("data-more", "right"); else if (typeof b.removeAttribute === "function") b.removeAttribute("data-more");
      }
    }

    function fresh(at, stale) { return {state: stale ? "stale" : "fresh", asOf: at, now: now()}; }
    function staleLine(id, at) {
      return '<div class="sg-stale" data-stale="true"><p class="sg-note" data-tone="warning">From the read at ' + esc(at === null ? "a time not known" : F.ist(at, now())) +
        '; the refresh failed.</p><button type="button" class="section-retry" data-retry="' + id + '">Try again</button></div>';
    }

    // ---- the state-fed sections ------------------------------------------------------------------------------------------------
    function stateSection(id, build) {
      if (!stateGood) return section(id, {state: "error", message: Model.ERROR_TEXT});
      var m = build(stateGood);
      var pre = stateStale ? staleLine(id, stateAt) : "";
      if (m.state === "error") return section(id, {state: "error", message: m.message});
      if (m.state === "empty") return section(id, {state: "empty", message: m.message});
      return section(id, {state: "ready", body: pre + m.body, freshness: fresh(stateAt, stateStale)});
    }
    function drawFriction() { return stateSection("sg-friction", function (g) { var m = Model.friction(g, now()); return m.state === "ready" ? {state: "ready", body: frictionBody(m, isOpen)} : m; }); }
    function drawParams() { return stateSection("sg-params", function (g) { return {state: "ready", body: paramsBody(Model.params(g, paperGood || paperRes))}; }); }
    function drawResult(def) {
      if (!stateGood) return section(def.id, {state: "error", message: Model.ERROR_TEXT});
      var r;
      try { r = def.draw(stateGood, addr(), now(), {mem: mem, fold: function (key, summary, inner) { return foldHtml(isOpen(key), key, summary, inner); }}); } catch (e) { r = {state: "error", message: Model.ERROR_TEXT}; }
      if (!r || typeof r !== "object") r = {state: "error", message: Model.ERROR_TEXT};
      pending[def.id] = r.state === "ready" && r.chart ? r.chart : null;
      if (r.state === "ready") return withRun(def.id, Sec.html({id: def.id, title: def.title || TITLES[def.id], retry: true, state: "ready", body: (stateStale ? staleLine(def.id, stateAt) : "") + (typeof r.body === "string" ? r.body : "")}));
      return withRun(def.id, Sec.html({id: def.id, title: def.title || TITLES[def.id], retry: true, state: r.state === "empty" ? "empty" : "error", message: r.message}));
    }
    // the heading takes the focus of a jump; under it a tool's section has the place of its Run block, which is mounted there after the section is drawn
    function withRun(id, html) { return html.replace("<h2 id=", '<h2 tabindex="-1" id=').replace("</h2>", Run && Run.has(id) ? "</h2><div data-run-place></div>" : "</h2>"); }
    function resultDefs() { var out = {}; results().forEach(function (d) { if (d && typeof d.id === "string" && RESULT_SLOTS.indexOf(d.id) >= 0 && typeof d.draw === "function") out[d.id] = d; }); return out; }

    // a results section may hand back a chart ({title, points, compare}); it is mounted into the body's [data-chart-mount] each time the section's markup changes
    function dropChart(id) { var c = charts[id]; charts[id] = null; if (c && typeof c.destroy === "function") { try { c.destroy(); } catch (e) { /* already gone */ } } }
    // The chart library's licence asks for its attribution once on a page: the first chart in page order (the paper account's, then the results') shows it.
    function logoFree(id) {
      if (paperChart || allChart) return false;
      for (var i = 0; i < RESULT_SLOTS.length && RESULT_SLOTS[i] !== id; i++) if (charts[RESULT_SLOTS[i]]) return false;
      return true;
    }
    function mountResultChart(id) {
      dropChart(id);
      var c = pending[id], el = slot(id), mount = el && typeof el.querySelector === "function" ? el.querySelector("[data-chart-mount]") : null;
      if (!c || !mount || !deps.Chart) return;
      try { charts[id] = deps.Chart.mount(mount, c.lines ? {title: c.title, lines: c.lines, attribution: logoFree(id)} : {title: c.title, points: c.points, compare: c.compare, attribution: logoFree(id)}); } catch (e) { /* the table beside it already says it */ }
    }
    function remountResultCharts() { RESULT_SLOTS.forEach(function (id) { if (pending[id]) mountResultChart(id); }); }

    function paintState(only) {
      if (!alive) return;
      var defs = resultDefs();
      STATE_SLOTS.forEach(function (id) { if (only && only !== id) return; put(id, id === "sg-friction" ? drawFriction() : drawParams()); });
      RESULT_SLOTS.forEach(function (id) {
        if (only && only !== id) return;
        var draw = function () { return put(id, defs[id] ? drawResult(defs[id]) : section(id, {state: "empty", message: NOT_HERE})); };
        var wrote = Run ? Run.around(id, draw, function () { return slot(id).querySelector("[data-run-place]"); }) : draw();
        if (wrote) mountResultChart(id);
      });
      cue();
      if (focusId && (only === focusId || !only)) { focusHeading(focusId); focusId = null; }
    }

    function stateLoaded(res) {
      stateRes = res;
      if (res.state && res.state.ok === true) {   // deps.State answers {data, at}: `at` is the time the shared read began, so a cached read is dated by its own time, not by the page's
        var got = res.state.data, inner = got !== null && typeof got === "object" && "data" in got ? got : {data: got, at: null};
        stateGood = {ok: true, data: inner.data}; stateAt = typeof inner.at === "number" ? inner.at : now(); stateStale = false;
        if (Run) Run.see(inner.data, stateAt);
      }
      else if (stateGood) stateStale = true;
      else stateGood = null;
      paintState();
      pace();
    }
    function showStateLoading() { STATE_SLOTS.concat(RESULT_SLOTS).forEach(function (id) { if (!stateGood) put(id, section(id, {state: "loading"})); }); }   // until the first read lands; a slot with no results code then says it is not on this page
    function loadState(first, how) {
      var s = ++seq; stamp.state = s; reading = true;
      if (first) showStateLoading();
      return loaders.state.load({state: function () { return deps.State(how || {maxAgeMs: 60000}); }}).then(function (res) { if (!alive || res === null || stamp.state !== s) return; reading = false; stateLoaded(res); });
    }

    // ---- the paper accounts -----------------------------------------------------------------------------------------------------
    function paperBar() {
      if (paperStale) return "";   // the stale line carries the one retry
      return '<div class="sg-actions"><button type="button" class="ov-button" data-action="refresh-paper"' + (paperBusy ? " disabled" : "") + ">" + (paperBusy ? "Refreshing…" : "Refresh") + '</button><span class="sg-note">' +
        (paperBusy ? "Reading the stored files…" : paperAt === null ? "" : "Read at " + esc(F.ist(paperAt, now())) + ".") + "</span></div>";
    }
    function drawPaper() {
      var good = paperGood ? Model.accounts(paperGood, chosen) : null;
      var bar = paperBar();
      if (good && good.state === "ready") {
        chosen = good.chosen; chart = good;
        return section("sg-paper", {state: "ready", body: (paperStale ? staleLine("sg-paper", paperAt) : "") + accountsBody(good, {bar: bar}, isOpen), freshness: fresh(paperAt, paperStale)});
      }
      if (good && good.state === "empty") return section("sg-paper", {state: "empty", message: good.message}).replace(/<\/section>$/, bar + "</section>");
      chart = null;
      return section("sg-paper", {state: "error", message: Model.ERROR_TEXT});
    }
    function mountChart() {
      [allChart, paperChart].forEach(function (c) { if (c && typeof c.destroy === "function") { try { c.destroy(); } catch (e) { /* already gone */ } } });
      paperChart = null; allChart = null;
      var el = slot("sg-paper"), together = el && typeof el.querySelector === "function" ? el.querySelector("[data-all-mount]") : null, mount = el && typeof el.querySelector === "function" ? el.querySelector("[data-chart-mount]") : null;
      if (together && chart && chart.all && deps.Chart) {
        try { allChart = deps.Chart.mount(together, {title: chart.all.title, lines: chart.all.lines, attribution: true}) || null; } catch (e) { /* the table beside it already says it */ }
      }
      if (mount && chart && chart.chart && deps.Chart) {
        try { paperChart = deps.Chart.mount(mount, {title: chart.chart.title, points: chart.chart.points, compare: chart.chart.compare, attribution: !allChart}) || null; } catch (e) { /* the chart is a picture of a table already shown */ }
      }
      remountResultCharts();   // who shows the attribution depends on whether this chart is there
    }
    function paintPaper() {
      if (!alive) return;
      lastHtml["sg-paper"] = null;
      var html = drawPaper();
      put("sg-paper", html);
      cue(); mountChart();
      paintState("sg-params");   // the universe comes from this read
      if (focusId === "sg-paper") { focusHeading("sg-paper"); focusId = null; }
    }
    function paperLoaded(res) {
      paperBusy = false; paperRes = res.paper;
      if (res.paper && res.paper.ok === true) { paperGood = res.paper; paperAt = now(); paperStale = false; }
      else if (paperGood) paperStale = true;
      paintPaper();
    }
    function loadPaper() {
      var s = ++seq; stamp.paper = s; paperBusy = true;
      if (paperGood) paintPaper(); else put("sg-paper", section("sg-paper", {state: "loading"}));
      return loaders.paper.load({paper: function () { return Strategy.paperAccounts(); }}).then(function (res) { if (!alive || res === null || stamp.paper !== s) return; paperLoaded(res); });
    }

    function every() { return Run && Run.wantsFast() ? FAST_MS : EVERY_MS; }
    function tick() {
      if (!alive || deps.doc.hidden === true || (timerMs === FAST_MS && reading)) return;   // a slow answer is waited for, not overtaken by the next read
      loadState(false, timerMs === FAST_MS ? {maxAgeMs: FAST_MS / 2} : undefined);
    }
    function startTimer() { if (timer === null) { timerMs = every(); timer = deps.setInterval(tick, timerMs); } }
    function stopTimer() { if (timer !== null) { deps.clearInterval(timer); timer = null; } }
    function pace() { if (timer !== null && timerMs !== every()) { stopTimer(); startTimer(); } }   // one timer, at the pace the runs ask for

    function retry(id) {
      if (id === "sg-paper") { if (paperBusy) return; focusId = id; loadPaper(); return; }
      if (NAMES.indexOf(id) < 0) return;
      focusId = id; if (!stateGood) put(id, section(id, {state: "loading"}));
      loadState(false);
    }
    function chooseAccount(key) {
      if (typeof key !== "string" || !paperGood) return;
      var m = Model.accounts(paperGood, key);
      if (m.state !== "ready" || m.chosen !== key) return;
      chosen = key; setParams({acct: key});
      paintPaper();
      var el = slot("sg-paper"), b = el && typeof el.querySelector === "function" ? el.querySelector('button[role="tab"][aria-selected="true"]') : null;
      if (b && typeof b.focus === "function") b.focus();   // the repaint replaced the tab that had focus
    }
    // Left and Right move to the next or previous account (wrapping), Home and End to the first and last; the chosen account follows the focus
    function tabKey(e) {
      var t = e && e.target && typeof e.target.closest === "function" ? e.target.closest('button[role="tab"][data-acct]') : null;
      if (!t) { var defsK = resultDefs(); for (var kk in defsK) if (typeof defsK[kk].onKey === "function" && defsK[kk].onKey(e, ctx()) === true) return; return; }
      if (!paperGood) return;
      var m = Model.accounts(paperGood, chosen), keys = m.rows.filter(function (r) { return r.status === "Started"; }).map(function (r) { return r.key; });
      var i = keys.indexOf(t.getAttribute("data-acct")), to = null, k = e.key;
      if (i < 0) return;
      if (k === "ArrowRight") to = keys[(i + 1) % keys.length]; else if (k === "ArrowLeft") to = keys[(i + keys.length - 1) % keys.length]; else if (k === "Home") to = keys[0]; else if (k === "End") to = keys[keys.length - 1];
      if (to === null) return;
      if (typeof e.preventDefault === "function") e.preventDefault();
      chooseAccount(to);
    }

    function goTo(id) {
      if (NAMES.indexOf(id) < 0) return;
      var el = slot(id);
      if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({block: "start"});
      focusHeading(id);
    }
    function focusIn(id, sel) { var el = slot(id), n = el && typeof el.querySelector === "function" ? el.querySelector(sel) : null; if (n && typeof n.focus === "function") n.focus(); }
    function ctx() { return {params: addr, setParams: setParams, mem: mem, repaint: function (id) { paintState(typeof id === "string" ? id : undefined); }, focusIn: focusIn, state: function () { return stateGood && stateGood.data; }, save: deps.Save ? deps.Save.save : null}; }

    function teardown() {
      alive = false;
      if (deps.Save) deps.Save.release();
      Object.keys(loaders).forEach(function (k) { loaders[k].cancel(); });
      stopTimer();
      RESULT_SLOTS.forEach(dropChart);
      if (Run) Run.reset();
      reading = false;
      [allChart, paperChart].forEach(function (c) { if (c && typeof c.destroy === "function") { try { c.destroy(); } catch (e) { /* already gone */ } } });
      paperChart = null; allChart = null;
      if (root && onClick) root.removeEventListener("click", onClick);
      if (root && onKey) root.removeEventListener("keydown", onKey);
      if (root && onToggle) root.removeEventListener("toggle", onToggle, true);
      if (root && onScroll) root.removeEventListener("scroll", onScroll, true);
      if (onScroll && deps.win) deps.win.removeEventListener("resize", onScroll);
      if (onVisible && deps.doc) deps.doc.removeEventListener("visibilitychange", onVisible);
      root = onClick = onKey = onToggle = onVisible = onScroll = null; paperBusy = false; focusId = null;
    }

    function render(el) {
      teardown();
      alive = true; root = el; mem = {}; lastHtml = {}; charts = {}; pending = {}; paperChart = null; allChart = null; stamp = {}; stateGood = null; stateAt = null; stateStale = false; stateRes = null; paperRes = null; paperGood = null; paperAt = null; paperBusy = false; paperStale = false; focusId = null; chart = null;
      var want = addr().acct; chosen = typeof want === "string" ? want : null;
      ["state", "paper"].forEach(function (k) { loaders[k] = deps.Loader.create(); });
      el.innerHTML = '<div class="sg-page"><p class="sg-lead">' + F.esc(LEAD) + "</p>" + jumpHtml() + '<div class="sg-top"><div data-slot="sg-friction"></div><div data-slot="sg-params"></div></div><div data-slot="sg-paper"></div>' +
        RESULT_SLOTS.map(function (id) { return '<div data-slot="' + id + '"></div>'; }).join("") + "</div>";
      onClick = function (e) {
        var t = e && e.target && typeof e.target.closest === "function" ? e.target : null;
        if (!t) return;
        var r = t.closest("button[data-retry]");
        if (r) { retry(r.getAttribute("data-retry")); return; }
        var jump = t.closest("button[data-jump]");
        if (jump) { goTo(jump.getAttribute("data-jump")); return; }
        var tab = t.closest('button[role="tab"][data-acct]');
        if (tab) { chooseAccount(tab.getAttribute("data-acct")); return; }
        var a = t.closest("button[data-action]");
        if (a && a.disabled !== true && a.getAttribute("data-action") === "refresh-paper") { if (!paperBusy) loadPaper(); return; }
        var defs = resultDefs();
        for (var k in defs) if (typeof defs[k].onClick === "function" && defs[k].onClick(t, ctx()) === true) return;
      };
      onKey = tabKey;
      onToggle = function (e) {   // `toggle` does not bubble: the capture phase sees every <details> of the page open or close
        var t = e && e.target && typeof e.target.getAttribute === "function" ? e.target : null, k = t ? t.getAttribute("data-fold") : null;
        if (typeof k === "string" && /^[a-z0-9-]{1,40}$/.test(k)) folds[k] = t.open === true;
      };
      onVisible = function () { if (deps.doc.hidden === true) stopTimer(); else { startTimer(); loadState(false); } };
      onScroll = function () { cue(); };
      el.addEventListener("click", onClick);
      el.addEventListener("keydown", onKey);
      el.addEventListener("toggle", onToggle, true);
      el.addEventListener("scroll", onScroll, true);
      if (deps.win && deps.win.addEventListener) deps.win.addEventListener("resize", onScroll);
      deps.doc.addEventListener("visibilitychange", onVisible);
      if (deps.doc.hidden !== true) startTimer();
      return Promise.all([loadState(true), loadPaper()]);
    }

    return {render: render, leave: teardown};
  }

  var api = {create: create, SECTIONS: NAMES, LEAD: LEAD};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") {
    window.IDEV = window.IDEV || {};
    window.IDEV.StrategyPage = api;
    var I = window.IDEV;
    // State: the shared read of /api/state with the time it began ({data, at})
    if (I.App && I.StrategyService && I.Loader && I.StrategyModel && I.ChartPanel && I.Address && I.StrategyRun && I.StrategyRunModel && I.ConfirmationDialog && I.Toast) {
      I.App.register("strategy", create({State: function (o) { return I.App.state(o).then(function (r) { return r.ok === true ? {data: r.data, at: r.at} : Promise.reject({status: r.status, message: r.message}); }); }, Strategy: I.StrategyService, Run: I.StrategyRun, RunModel: I.StrategyRunModel, Dialog: I.ConfirmationDialog, Toast: I.Toast, Loader: I.Loader, Model: I.StrategyModel, Address: I.Address, Chart: I.ChartPanel, Save: I.FileSave ? I.FileSave.create(window, document) : null,
        history: window.history, doc: document, win: window, now: function () { return Date.now(); },
        setInterval: function (f, ms) { return window.setInterval(f, ms); }, clearInterval: function (h) { window.clearInterval(h); }}));
    }
  }
})();
