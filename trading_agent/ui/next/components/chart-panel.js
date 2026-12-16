// A titled line chart with range buttons, drawn with the vendored TradingView Lightweight Charts (served at
// /static/lightweight-charts.js, the same file the old dashboard uses; no network address is involved).
// series() and describe() are pure. Times never depend on the process or browser time zone: a date-only "YYYY-MM-DD" is that
// calendar day at UTC midnight, a zoned ISO date-time goes through Format.toMs, anything else is dropped. Lightweight Charts
// takes a number time as UTC epoch SECONDS (its UTCTimestamp; its code multiplies by 1000), so that is what series() returns.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("./format.js") : window.IDEV.Format;
  var Empty = isNode ? require("./empty-state.js") : window.IDEV.EmptyState;
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
  var NONE = "No data to chart";
  // The token values, used only when the page does not define the CSS variable (the one place these hex values live in script).
  var TOKENS = {"--profit": "#5FE0AC", "--loss": "#FF9A9A", "--muted": "#9DB4BF", "--edge": "rgba(126,170,190,0.22)"};
  var mounted = typeof WeakMap === "function" ? new WeakMap() : null;

  // {time: epoch seconds, label: words} for a date-only day or a zoned date-time string; null for anything else.
  function parseTime(t) {
    if (typeof t !== "string") return null;
    var m = DAY.exec(t);
    if (m) {
      var y = +m[1], mo = +m[2], d = +m[3];
      if (y < 1970 || y > 2099) return null;
      var ms = Date.UTC(y, mo - 1, d), c = new Date(ms);
      if (c.getUTCFullYear() !== y || c.getUTCMonth() !== mo - 1 || c.getUTCDate() !== d) return null;   // 30 Feb is not a day
      return {time: ms / 1000, label: d + " " + MONTHS[mo - 1] + " " + y};
    }
    var z = F.toMs(t);
    return z === null ? null : {time: Math.floor(z / 1000), label: F.ist(t, null)};
  }

  // Valid points, ascending, one per time (the last one given wins). The input is not changed.
  function clean(points) {
    var byTime = new Map();
    (Array.isArray(points) ? points : []).forEach(function (p) {
      if (p === null || typeof p !== "object" || typeof p.v !== "number" || !isFinite(p.v)) return;
      var t = parseTime(p.t);
      if (t) byTime.set(t.time, {time: t.time, value: p.v, label: t.label});
    });
    return Array.from(byTime.values()).sort(function (a, b) { return a.time - b.time; });
  }

  function series(points) { return clean(points).map(function (p) { return {time: p.time, value: p.value}; }); }

  function direction(list) { return list.length < 2 ? 0 : list[list.length - 1].value > list[0].value ? 1 : list[list.length - 1].value < list[0].value ? -1 : 0; }

  function describe(points) {
    var list = clean(points);
    if (!list.length) return NONE;
    var a = list[0], b = list[list.length - 1];
    if (list.length === 1) return "One value: " + F.number(a.value) + " on " + a.label + ".";
    var d = direction(list);
    if (d === 0) return "The value is unchanged at " + F.number(a.value) + " from " + a.label + " to " + b.label + ".";
    return "The value " + (d > 0 ? "rises" : "falls") + " from " + F.number(a.value) + " on " + a.label + " to " + F.number(b.value) + " on " + b.label + ".";
  }

  function token(name) {
    try {
      if (typeof getComputedStyle === "function" && typeof document !== "undefined" && document.documentElement) {
        var v = String(getComputedStyle(document.documentElement).getPropertyValue(name) || "").trim();
        if (v) return v;
      }
    } catch (e) { /* fall through to the token value */ }
    return TOKENS[name];
  }
  // the chart's axis text is set in the page's monospace face (the --mono token), as every figure is; the body face when that cannot be read
  function monoFamily() {
    try {
      if (typeof getComputedStyle === "function" && typeof document !== "undefined" && document.documentElement) {
        var v = String(getComputedStyle(document.documentElement).getPropertyValue("--mono") || "").trim();
        if (v) return v;
      }
      if (typeof getComputedStyle === "function" && typeof document !== "undefined" && document.body) return getComputedStyle(document.body).fontFamily || undefined;
    } catch (e) { /* none */ }
    return undefined;
  }

  // "rgba(r, g, b, a)" from a #RRGGBB or rgb()/rgba() token value, or null when it cannot be read (then the plain line is drawn).
  function withAlpha(c, a) {
    var h = /^#([0-9a-f]{6})$/i.exec(String(c).trim()), p;
    if (h) p = [parseInt(h[1].slice(0, 2), 16), parseInt(h[1].slice(2, 4), 16), parseInt(h[1].slice(4, 6), 16)];
    else { var m = /^rgba?\(([^)]+)\)$/i.exec(String(c).trim()); if (m) p = m[1].split(/[\s,\/]+/).filter(Boolean).slice(0, 3).map(Number); }
    return p && p.length === 3 && p.every(function (n) { return isFinite(n) && n >= 0 && n <= 255; }) ? "rgba(" + p.join(", ") + ", " + a + ")" : null;
  }

  function names(list) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (r) { if (typeof r === "string" && r !== "" && out.indexOf(r) < 0) out.push(r); });
    return out;
  }

  // Draws the panel into `el`. Returns {update(points), destroy()}; a second mount on the same element replaces the first.
  function mount(el, options) {
    var o = options && typeof options === "object" ? options : {};
    var none = {update: function () {}, destroy: function () {}};
    if (!el) return none;
    if (mounted && mounted.has(el)) mounted.get(el)();
    var ranges = names(o.ranges), range = ranges.indexOf(o.range) >= 0 ? o.range : null, points = o.points, compare = Array.isArray(o.compare) ? o.compare : null, chart = null, dead = false;   // `compare`: an optional second, dashed line (e.g. what was paid)
    var title = F.shown(o.title) === F.NA ? "" : o.title;

    var buttons = ranges.map(function (r) {
      return '<button type="button" data-range="' + F.esc(r) + '" aria-pressed="' + (r === range ? "true" : "false") + '">' + F.esc(r) + "</button>";
    }).join("");
    el.innerHTML = '<section class="chart-panel glass">' +
      '<div class="chart-head">' + (title ? '<h3 class="chart-title">' + F.esc(title) + "</h3>" : "") +
      (buttons ? '<div class="chart-ranges" role="group" aria-label="Time range">' + buttons + "</div>" : "") +
      '</div><div class="chart-box"></div></section>';

    function unchart() { if (chart) { try { chart.remove(); } catch (e) { /* already gone */ } chart = null; } }
    function fallback(box, heading, body) {
      box.removeAttribute("role"); box.removeAttribute("aria-label");
      box.setAttribute("data-empty", "");   // a message, not a 280 px blank box
      box.innerHTML = Empty.html({title: heading, body: body, flat: true});
    }
    function draw() {
      unchart();
      var box = el.querySelector(".chart-box");
      if (!box || dead) return;
      var data = series(points), sentence = describe(points);
      box.innerHTML = ""; box.removeAttribute("data-empty");
      var LW = typeof window !== "undefined" ? window.LightweightCharts : null;
      if (!LW || typeof LW.createChart !== "function" || !LW.LineSeries) { fallback(box, "Chart not available", sentence); return; }
      if (!data.length) { fallback(box, NONE, ""); return; }
      try {
        var d = direction(data), line = token(d > 0 ? "--profit" : d < 0 ? "--loss" : "--muted");
        chart = LW.createChart(box, {
          autoSize: true,
          layout: {background: {type: LW.ColorType ? LW.ColorType.Solid : "solid", color: "rgba(0,0,0,0)"}, textColor: token("--muted"), fontFamily: monoFamily(), fontSize: 11, attributionLogo: o.attribution !== false},   // the licence asks for the attribution once on a page: a page with several charts turns it off on all but one (attribution: false)
          grid: {vertLines: {visible: false}, horzLines: {color: token("--edge")}},
          // bottom room keeps the attribution logo off the line; top and bottom room keep the first and last price labels whole
          rightPriceScale: {borderVisible: false, scaleMargins: {top: 0.12, bottom: 0.2}},
          timeScale: {borderVisible: false, fixLeftEdge: true, fixRightEdge: true},
          localization: {priceFormatter: function (v) { return F.number(v); }}
        });
        var top = withAlpha(line, 0.14), bottom = withAlpha(line, 0), s;
        if (LW.AreaSeries && top && bottom)   // a soft fill under the line, from the line's own token colour
          s = chart.addSeries(LW.AreaSeries, {lineColor: line, topColor: top, bottomColor: bottom, lineWidth: 1, priceLineVisible: false, lastValueVisible: false});
        else s = chart.addSeries(LW.LineSeries, {color: line, lineWidth: 1, priceLineVisible: false, lastValueVisible: false});
        s.setData(data);
        var other = compare ? series(compare) : [];
        if (other.length && LW.LineSeries) {   // the second line is drawn as given, in the muted token, dashed
          var c2 = chart.addSeries(LW.LineSeries, {color: token("--muted"), lineWidth: 1, lineStyle: LW.LineStyle ? LW.LineStyle.Dashed : 2, priceLineVisible: false, lastValueVisible: false});
          c2.setData(other);
        }
        chart.timeScale().fitContent();
        // the attribution (the licence asks for it) stays visible; its link to an outside site is not a Tab stop and opens with rel="noopener noreferrer"
        try { Array.prototype.forEach.call(typeof box.querySelectorAll === "function" ? box.querySelectorAll("a") : [], function (a) { a.setAttribute("tabindex", "-1"); a.setAttribute("rel", "noopener noreferrer"); }); } catch (e) { /* the link stays as the library made it */ }
        box.setAttribute("role", "img");
        box.setAttribute("aria-label", (title ? title + ". " : "") + sentence + (other.length ? " A dashed line shows the second series: " + describe(compare) : ""));
      } catch (e) { unchart(); fallback(box, "Chart not available", sentence); }
    }
    function mark() {
      Array.prototype.forEach.call(el.querySelectorAll("button[data-range]"), function (b) {
        b.setAttribute("aria-pressed", b.getAttribute("data-range") === range ? "true" : "false");
      });
    }
    function onClick(e) {
      var b = e && e.target && typeof e.target.closest === "function" ? e.target.closest("button[data-range]") : null;
      var r = b ? b.getAttribute("data-range") : null;
      if (r === null || ranges.indexOf(r) < 0 || r === range) return;   // an unknown range, or the one already shown, does nothing
      range = r; mark();
      if (typeof o.onRange === "function") o.onRange(r);
    }
    function update(next, second) { if (!dead) { points = next; compare = Array.isArray(second) ? second : null; draw(); } }
    function destroy() {
      if (dead) return;
      dead = true; unchart();
      el.removeEventListener("click", onClick);
      if (mounted && mounted.get(el) === destroy) { mounted.delete(el); el.innerHTML = ""; }   // an older mount never wipes a newer one
    }
    el.addEventListener("click", onClick);
    if (mounted) mounted.set(el, destroy);
    draw();
    return {update: update, destroy: destroy};
  }

  var api = {series: series, describe: describe, mount: mount};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ChartPanel = api; }
})();
