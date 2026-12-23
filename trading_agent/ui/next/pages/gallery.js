// The component gallery, at #gallery (not in the navigation). Every component with sample values, including the missing-value and
// escape cases, so the look can be judged in one place. Every name, symbol and figure here is invented. Nothing on this page
// talks to the engine: the dialog buttons end in a toast and nothing else.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var F = lib("Format", "../components/format.js"), Metric = lib("MetricCard", "../components/metric-card.js"), Badge = lib("StatusBadge", "../components/status-badge.js");
  var Mode = lib("ModeBanner", "../components/mode-banner.js"), Empty = lib("EmptyState", "../components/empty-state.js"), Analysis = lib("AnalysisCard", "../components/analysis-card.js");
  var Risk = lib("RiskPanel", "../components/risk-panel.js"), Table = lib("DataTable", "../components/data-table.js"), Filters = lib("FilterBar", "../components/filter-bar.js");
  var Dialog = lib("ConfirmationDialog", "../components/confirmation-dialog.js"), Drawer = lib("DetailDrawer", "../components/detail-drawer.js");
  var Toast = lib("Toast", "../components/toast.js"), Chart = lib("ChartPanel", "../components/chart-panel.js"), App = lib("App", "../app.js");
  var Bars = lib("BarList", "../components/bar-list.js"), Spark = lib("Sparkline", "../components/sparkline.js"), Sect = lib("Section", "../components/section.js");

  var EVIL = '<img src=x onerror=alert(1)> & "quoted" \'text\'';
  var LONG = new Array(301).join("A");   // 300 characters, no space to break at
  var ASOF = "2026-12-14T09:30:00+05:30";

  // 30 invented days of a made-up value, round numbers, for the chart.
  function samplePoints() {
    var out = [], base = Date.UTC(2026, 10, 1);
    for (var i = 0; i < 30; i++) {
      var d = new Date(base + i * 86400000);
      out.push({t: d.toISOString().slice(0, 10), v: 1000 + i * 10 + (i % 5) * 15});
    }
    return out;
  }

  var ROWS = [
    {symbol: "SAMPLE-A", name: "Sample Company A", qty: 100, price: 250, value: 25000, change: 0.0125, day: "2026-12-12"},
    {symbol: "SAMPLE-B", name: "Sample Company B", qty: 40, price: 1200, value: 48000, change: -0.034, day: "2026-12-11"},
    {symbol: "SAMPLE-C", name: "Sample Company C with a deliberately long name to prove the table scrolls inside its own box and the page does not", qty: 5, price: 99999.5, value: 499997.5, change: 0, day: "2026-12-10"},
    {symbol: "SAMPLE-D", name: "Sample Company D", qty: null, price: undefined, value: NaN, change: null, day: "not a date"},
    {symbol: "<b>SAMPLE-E</b>", name: EVIL, qty: 12, price: 80.25, value: 963, change: 0.2, day: "2026-12-09"},
    {symbol: "SAMPLE-F", name: "Sample Company F", qty: 7, price: 410, value: 2870, change: -0.0011, day: "2026-12-08"},
    {symbol: "SAMPLE-G", name: "Sample Company G", qty: 1, price: 15, value: 15, change: 0.05, day: "2026-12-07"},
    {symbol: "SAMPLE-H", name: "Sample Company H", qty: 250, price: 33, value: 8250, change: -0.12, day: "2026-12-04"}
  ];
  var COLUMNS = [
    {key: "symbol", label: "Symbol"}, {key: "name", label: "Name"}, {key: "qty", label: "Quantity", type: "number"},
    {key: "price", label: "Price", type: "number", format: function (v) { return F.inr(v); }},
    {key: "value", label: "Value", type: "number", format: function (v) { return F.inr(v); }},
    {key: "change", label: "Change", type: "number", format: function (v) { return F.signed(v, "pct").text; }},
    {key: "day", label: "Day", type: "date"},
    {key: "symbol", label: "Symbol again"}, {key: "name", label: "Name again"}, {key: "qty", label: "Quantity again", type: "number"}
  ];

  function section(id, title, body) { return '<section class="gallery-section" aria-labelledby="gh-' + id + '"><h2 id="gh-' + id + '">' + F.esc(title) + "</h2>" + body + "</section>"; }

  function markup() {
    // the real sentences, straight from the shell's own mode function, so the gallery cannot drift from the spec's table
    var on = {real_orders_persisted: true, auto_trade_persisted: false}, off = {real_orders_persisted: false, auto_trade_persisted: false};
    var seven = [App.modeFrom(off, null, {on: false}), App.modeFrom(on, null, {on: false}), App.modeFrom({real_orders_persisted: false, auto_trade_persisted: true}, null, {on: false}),
      App.modeFrom(on, null, {on: true, mode: "dry"}), App.modeFrom(on, null, {on: true, mode: "live"}),
      App.modeFrom({real_orders_persisted: true, auto_trade_persisted: true}, null, {on: false}), App.modeFrom(on, {at: "sample"}, {on: false})];
    var modes = seven.map(function (m) { return Mode.html(m); }).join("") + Mode.html({badge: "", text: "Could not reach the engine"}) + Mode.html({badge: EVIL, text: EVIL});
    var metrics = [
      Metric.html({label: "Total value", value: F.inr(1248300), sub: "Sample figure", tone: "none", freshness: {state: "fresh", asOf: ASOF}}),
      Metric.html({label: "Day change", value: F.signed(8420, "inr").text, tone: F.signed(8420, "inr").tone}),
      Metric.html({label: "Open loss", value: F.signed(-1150, "inr").text, tone: F.signed(-1150, "inr").tone, freshness: {state: "stale", asOf: ASOF, why: "price feed late"}}),
      Metric.html({label: "Missing figure", value: null, sub: "Shown as Not available"}),
      Metric.html({label: "Not a number", value: NaN, freshness: {state: "unavailable", why: "no feed"}}),
      Metric.html({label: EVIL, value: EVIL, sub: EVIL, freshness: {state: "fresh"}})
    ].join("");
    var badges = ["ok", "warn", "bad", "info", "muted"].map(function (k) { return Badge.html(k, "Sample " + k); }).join(" ") + " " + Badge.html("ok", EVIL);
    var analysis = Analysis.html({symbol: "SAMPLE-A", reason: "An invented reason, in plain words, for the sample call.", call: "Buy a small amount", confidence: "Medium",
      filters: {ok: true, text: "All sample checks passed"}, permission: "Needs your approval", order: "No order placed", asOf: ASOF}) +
      Analysis.html({symbol: EVIL, reason: EVIL, call: EVIL, filters: {ok: false, text: EVIL}, permission: null, order: undefined});
    var risk = Risk.html({rows: [
      {label: "Position size", value: "4% of value", state: "passed"}, {label: "Daily loss limit", value: "Not reached", state: "passed"},
      {label: "Sector spread", value: "2 of 3 checks", state: "incomplete"}, {label: "Price check", value: "Price too old", state: "failed"},
      {label: "Liquidity", value: null, state: "not-evaluated"}, {label: EVIL, value: EVIL, state: "rejected"}]});
    var empties = Empty.html({title: "Nothing to show yet", body: "No sample orders have been placed.", action: {label: "Go to Overview", href: "#overview"}}) +
      Empty.html({title: EVIL, body: EVIL, action: {label: "Bad link ignored", href: "javascript:alert(1)"}});
    var longs = '<div class="gallery-stack"><p>' + Badge.html("warn", LONG) + "</p>" + Mode.html({badge: "approve", text: LONG}) + Mode.html({badge: "", text: LONG}) +
      Metric.html({label: "Long reason", value: F.inr(1000), freshness: {state: "stale", asOf: ASOF, why: LONG}}) +
      '<div id="g-filters-long"></div><div id="g-table-long"></div></div>';
    var bars = '<div class="gallery-grid">' +
      Bars.html({caption: "Sample sector weights (invented)", rows: [{label: "Sample sector A", text: "40%", value: 40}, {label: "Sample sector B", text: "25%", value: 25, tone: "profit"},
        {label: "Sample sector C", text: "Missing text ignored", value: null}, {label: EVIL, text: EVIL, value: 10}, {label: LONG, text: "5%", value: 5}]}) +
      Bars.html({caption: "Sample gains and losses (invented)", diverging: true, rows: [{label: "SAMPLE-A", text: "▲ +₹8,420", value: 8420}, {label: "SAMPLE-B", text: "▼ −₹1,150", value: -1150},
        {label: "SAMPLE-C", text: "₹0", value: 0}, {label: "SAMPLE-D", text: "x", value: NaN}, {label: LONG, text: "▼ −₹300", value: -300}]}) +
      Bars.html({caption: "A list with no rows", rows: [], empty: "No sample rows"}) + "</div>";
    var sparks = '<div class="gallery-row"><span>Rising ' + Spark.html({values: [1, 2, 4, 3, 6, 8], label: "Sample rising trend"}) + "</span>" +
      "<span>Falling " + Spark.html({values: [9, 7, 8, 4, 3, 1], label: "Sample falling trend"}) + "</span>" +
      "<span>With gaps " + Spark.html({values: [3, null, 5, NaN, 2, 6], label: "Sample trend with gaps"}) + "</span>" +
      "<span>Flat " + Spark.html({values: [5, 5, 5], label: "Sample flat trend"}) + "</span>" +
      "<span>One point " + Spark.html({values: [5], label: "Sample single point"}) + "</span>" +
      "<span>Hostile label " + Spark.html({values: [1, 3, 2], label: EVIL}) + "</span></div>";
    var sections = '<div class="gallery-grid">' +
      Sect.html({id: "sample-ready", title: "Sample ready section", state: "ready", body: Bars.html({caption: "Sample split (invented)", rows: [{label: "Sample part A", text: "60%", value: 60}, {label: "Sample part B", text: "40%", value: 40}]}), freshness: {state: "fresh", asOf: ASOF}}) +
      Sect.html({id: "sample-nested", title: "Sample section holding glass cards", state: "ready", freshness: {state: "stale", asOf: ASOF, why: "sample copy"}, body:
        '<div class="gallery-stack">' + Metric.html({label: "Sample figure", value: F.signed(8420, "inr").text, tone: F.signed(8420, "inr").tone, freshness: {state: "fresh", asOf: ASOF}}) +
        Analysis.html({symbol: "SAMPLE-A", reason: "An invented reason inside a section.", call: "Hold", confidence: "Low", filters: {ok: false, text: "One sample check failed"}, permission: "Not needed", order: "None"}) +
        Bars.html({caption: "Sample split inside a section (invented)", rows: [{label: "Sample part A", text: "70%", value: 70}, {label: "Sample part B", text: "30%", value: 30}]}) + "</div>"}) +
      Sect.html({id: "sample-loading", title: "Sample loading section", state: "loading"}) +
      Sect.html({id: "sample-empty", title: "Sample empty section", state: "empty", message: "No sample rows to show."}) +
      Sect.html({id: "sample-error", title: "Sample error section", state: "error", retry: true, freshness: {state: "unavailable", why: "sample feed down"}}) +
      Sect.html({id: "<b>bad id</b>", title: EVIL, state: "error", message: EVIL, retry: true}) +
      Sect.html({id: "sample-long", title: LONG, state: "empty", message: LONG}) + "</div>";
    var buttons = '<div class="gallery-row">' +
      '<button type="button" id="g-open-typed">Open a typed-word confirmation</button><button type="button" id="g-open-plain">Open a plain confirmation</button>' +
      '<button type="button" id="g-open-drawer">Open the detail drawer</button><button type="button" id="g-open-long">Open a dialog with a very long title</button>' +
      '<button type="button" id="g-open-rows">Open a confirmation with its facts and a code to type</button></div>' +
      '<div class="gallery-row"><button type="button" data-toast="info">Info toast</button><button type="button" data-toast="profit">Profit toast</button>' +
      '<button type="button" data-toast="loss">Loss toast</button><button type="button" data-toast="long">Long text toast</button></div>';
    return '<div class="gallery">' +
      section("modes", "Mode banners", '<div class="gallery-stack">' + modes + "</div>") +
      section("metrics", "Key figures", '<div class="gallery-grid">' + metrics + "</div>") +
      section("badges", "Status badges", "<p>" + badges + "</p>") +
      section("analysis", "Analysis cards", '<div class="gallery-grid">' + analysis + "</div>") +
      section("risk", "Risk panel", risk) +
      section("empty", "Empty states", '<div class="gallery-grid">' + empties + "</div>") +
      section("table", "Filter bar and a wide table", '<div id="g-filters"></div><div id="g-table"></div><div id="g-table-empty"></div>') +
      section("chart", "Chart panel", '<div id="g-chart"></div><div id="g-chart-lines"></div><div id="g-chart-empty"></div>') +
      section("bars", "Bar lists", bars) +
      section("spark", "Sparklines", sparks) +
      section("sections", "Sections", sections) +
      section("long", "Very long text (300 characters, no spaces)", longs) +
      section("actions", "Dialog, drawer and messages (these change nothing)", buttons) + "</div>";
  }

  var mounts = [];
  function teardown() { mounts.forEach(function (m) { try { m.destroy(); } catch (e) { /* gone */ } }); mounts = []; }

  function render(main) {
    teardown();
    main.innerHTML = markup();
    var $ = function (id) { return document.getElementById(id); };
    var table = Table.mount($("g-table"), {columns: COLUMNS, rows: ROWS, caption: "Sample holdings (invented)", sort: {key: "value", dir: "desc"}});
    mounts.push(table);
    mounts.push(Filters.mount($("g-filters"), {fields: [{key: "symbol", label: "Symbol contains"}, {key: "name", label: "Name contains"}]}, function (values) {
      table.update(Table.filterRows(ROWS, values));
    }));
    mounts.push(Table.mount($("g-table-empty"), {columns: COLUMNS, rows: [], caption: "A table with no rows", empty: "No sample rows"}));
    mounts.push(Filters.mount($("g-filters-long"), {fields: [{key: "a", label: LONG}, {key: "b", label: "Choice", kind: "select", options: [LONG, "Short"]}]}, function () {}));
    mounts.push(Table.mount($("g-table-long"), {columns: COLUMNS, rows: [], caption: LONG, empty: LONG}));
    var points = samplePoints();
    var panel = Chart.mount($("g-chart"), {title: "Sample value (invented)", points: points, ranges: ["1W", "2W", "1M"], range: "1M",
      onRange: function (r) { panel.update(points.slice(-({"1W": 7, "2W": 14, "1M": 30}[r] || 30))); }});
    mounts.push(panel);
    mounts.push(Chart.mount($("g-chart-lines"), {title: "Three named lines (invented)", attribution: false, lines: [
      {label: "Sample start", style: "dashed", points: points.map(function (p) { return {t: p.t, v: 1000}; })},
      {label: "Sample investor one", style: "solid", points: points},
      {label: "Sample investor two", style: "dotted", points: points.map(function (p, i) { return {t: p.t, v: p.v * 0.97 + (i % 5)}; })}]}));
    mounts.push(Chart.mount($("g-chart-empty"), {title: "A chart with no data", points: [], ranges: [], range: null}));

    function say(text, tone) { Toast.show(text, tone); }
    $("g-open-typed").addEventListener("click", function () {
      Dialog.open({title: "Sample confirmation", body: "This is only a sample. Typing the word and confirming shows a message and changes nothing.", typed: "SAMPLE", confirmLabel: "Confirm the sample"})
        .then(function (yes) { say(yes ? "Sample confirmed. Nothing was changed." : "Sample cancelled. Nothing was changed.", "info"); });
    });
    $("g-open-plain").addEventListener("click", function () {
      Dialog.open({title: "Plain sample confirmation", body: "No word to type here.", confirmLabel: "Yes, continue"})
        .then(function (yes) { say(yes ? "Plain sample confirmed. Nothing was changed." : "Plain sample cancelled. Nothing was changed.", "info"); });
    });
    $("g-open-long").addEventListener("click", function () {
      Dialog.open({title: LONG, body: LONG, confirmLabel: "Yes, continue"}).then(function (yes) { say(yes ? "Long sample confirmed. Nothing was changed." : "Long sample cancelled. Nothing was changed.", "info"); });
    });
    $("g-open-rows").addEventListener("click", function () {
      Dialog.open({title: "Sample order confirmation", body: "This is only a sample. Typing the code and confirming shows a message and changes nothing.", typed: "A1B2", confirmLabel: "Confirm the sample",
        rows: [{label: "Mode", value: "REAL money (sample)"}, {label: "Order", value: "BUY 12 × SAMPLE-A"}, {label: "Offer", value: "#A1B2"}, {label: "Price in the offer", value: "₹250"},
          {label: "Valid until", value: "10:56 IST"}]})
        .then(function (yes) { say(yes ? "Sample confirmed. Nothing was changed." : "Sample cancelled. Nothing was changed.", "info"); });
    });
    $("g-open-drawer").addEventListener("click", function () {
      Drawer.open({title: "Sample detail", html: Analysis.html({symbol: "SAMPLE-B", reason: "An invented reason shown in the drawer.", call: "Hold", confidence: "Low",
        filters: {ok: false, text: "One sample check failed"}, permission: "Not needed", order: "None"}) + Risk.html({rows: [{label: "Sample check", value: "Sample value", state: "passed"}]})});
    });
    main.querySelectorAll("button[data-retry]").forEach(function (b) {
      b.addEventListener("click", function () { say("Sample retry. Nothing was changed.", "info"); });
    });
    main.querySelectorAll("button[data-toast]").forEach(function (b) {
      b.addEventListener("click", function () {
        var k = b.getAttribute("data-toast");
        say(k === "long" ? "A long sample message that wraps onto several lines to show that a toast never grows wider than the window, however many words it holds. " + EVIL : "Sample " + k + " message", k === "long" ? "info" : k);
      });
    });
  }

  var api = {render: render, leave: teardown, teardown: teardown, samplePoints: samplePoints};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") {
    window.IDEV = window.IDEV || {};
    window.IDEV.Gallery = api;
    if (window.IDEV.App && typeof window.IDEV.App.register === "function") window.IDEV.App.register("gallery", api);
  }
})();
