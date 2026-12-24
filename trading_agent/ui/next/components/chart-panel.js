// A titled line chart with range buttons, drawn with the vendored TradingView Lightweight Charts (served at
// /static/lightweight-charts.js, the same file the old dashboard uses; no network address is involved).
// series() and describe() are pure. Times never depend on the process or browser time zone: a date-only "YYYY-MM-DD" is that
// calendar day at UTC midnight, a zoned ISO date-time goes through Format.toMs, anything else is dropped. Lightweight Charts
// takes a number time as UTC epoch SECONDS (its UTCTimestamp; its code multiplies by 1000), so that is what series() returns.
// Number times are dropped unless the caller says what they are: clock "ist-seconds" (the engine's 1D and 1W bars) means whole seconds the engine has ALREADY moved to
// India time. They are drawn and worded as they stand ("15 Dec 2026, 09:15 IST") and never moved again, and the time axis then shows hours and minutes. A chart that does
// not pass a clock draws exactly as before. `compareLabel` names the second, dashed line in the described label.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("./format.js") : window.IDEV.Format;
  var Empty = isNode ? require("./empty-state.js") : window.IDEV.EmptyState;
  var MONTHS = F.MONTHS;
  var DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
  var NONE = "No data to chart";
  // The token values, used only when the page does not define the CSS variable (the one place these hex values live in script).
  var TOKENS = {"--profit": "#5FE0AC", "--loss": "#FF9A9A", "--muted": "#9DB4BF", "--edge": "rgba(126,170,190,0.22)", "--accent": "#7AD7EE", "--warning": "#F8C257", "--text": "#E6F0F4", "--replay": "#C3B1FF", "--practice": "#EE82D8"};
  var mounted = typeof WeakMap === "function" ? new WeakMap() : null;

  var IST_SECONDS = "ist-seconds";
  function two(n) { return n < 10 ? "0" + n : String(n); }
  function istSeconds(t) {
    if (!Number.isInteger(t) || !F.isTime(t * 1000)) return null;
    var c = new Date(t * 1000);
    return {time: t, label: c.getUTCDate() + " " + MONTHS[c.getUTCMonth()] + " " + c.getUTCFullYear() + ", " + two(c.getUTCHours()) + ":" + two(c.getUTCMinutes()) + " IST"};
  }

  // {time: epoch seconds, label: words} for a date-only day or a zoned date-time string; null for anything else.
  function parseTime(t, clock) {
    if (clock === IST_SECONDS && typeof t === "number") return istSeconds(t);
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
  function clean(points, clock) {
    var byTime = new Map();
    (Array.isArray(points) ? points : []).forEach(function (p) {
      if (p === null || typeof p !== "object" || typeof p.v !== "number" || !isFinite(p.v)) return;
      var t = parseTime(p.t, clock);
      if (t) byTime.set(t.time, {time: t.time, value: p.v, label: t.label});
    });
    return Array.from(byTime.values()).sort(function (a, b) { return a.time - b.time; });
  }

  function series(points, clock) { return clean(points, clock).map(function (p) { return {time: p.time, value: p.value}; }); }

  function direction(list) { return list.length < 2 ? 0 : list[list.length - 1].value > list[0].value ? 1 : list[list.length - 1].value < list[0].value ? -1 : 0; }

  // The last value against the previous close (1, -1 or 0) when the caller gave one, else null: such a chart (1D) is coloured by the day's change and not by the day's first price.
  function against(list, close) { if (!list.length || typeof close !== "number" || !isFinite(close)) return null; var v = list[list.length - 1].value; return v > close ? 1 : v < close ? -1 : 0; }
  function describe(points, clock) {
    var list = clean(points, clock);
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

  // Named lines: at most six, each {label, points, style}; a label is words (a blank one reads "Line N", N being its place in the list). Each line keeps its own
  // slot (its place in the given list) for its colour and legend sample, even when it has no usable points: such a line stays in the legend and the aria-label
  // as "No data to chart" and is simply not drawn. No two lines share a style: a missing, unknown or repeated style takes the next unused of solid, dashed, dotted, long dashed, wide dotted, thick.
  // The input is not changed.
  var MAX_LINES = 6, STYLES = ["solid", "dashed", "dotted", "long dashed", "wide dotted", "thick"], LINE_TOKENS = ["--accent", "--warning", "--text", "--practice", "--replay", "--muted"];
  var LW_STYLE = {"solid": 0, "dotted": 1, "dashed": 2, "long dashed": 3, "wide dotted": 4, "thick": 0};   // the chart library's own LineStyle numbers
  function cleanLines(lines) {
    if (!Array.isArray(lines)) return null;
    var out = [], used = [];
    lines.slice(0, MAX_LINES).forEach(function (l, i) {
      if (l === null || typeof l !== "object") return;
      var label = typeof l.label === "string" && l.label.trim() !== "" ? l.label : "Line " + (i + 1);
      var data = series(l.points);
      out.push({slot: i, label: label, style: null, want: l.style, token: LINE_TOKENS[i], data: data, points: l.points, empty: data.length === 0});
    });
    out.forEach(function (l) { if (STYLES.indexOf(l.want) >= 0 && used.indexOf(l.want) < 0) { l.style = l.want; used.push(l.want); } });
    out.forEach(function (l) { if (l.style === null) { l.style = STYLES.filter(function (x) { return used.indexOf(x) < 0; })[0]; used.push(l.style); } });
    return out;
  }
  function legendHtml(list) {
    return '<ul class="chart-legend" aria-label="Lines">' + list.map(function (l, i) {
      return '<li class="legend-item"><span class="legend-sample" data-i="' + l.slot + '" data-style="' + l.style + '" aria-hidden="true"></span><span class="legend-label">' + F.esc(l.label) + "</span> <span class=\"legend-style\">(" + l.style + " line)</span></li>";
    }).join("") + "</ul>";
  }

  function names(list) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (r) { if (typeof r === "string" && r !== "" && out.indexOf(r) < 0) out.push(r); });
    return out;
  }

  // the attribution (the licence asks for it) stays visible; its link to an outside site is not a Tab stop and opens with rel="noopener noreferrer"
  function tidy(box) {
    try { Array.prototype.forEach.call(typeof box.querySelectorAll === "function" ? box.querySelectorAll("a") : [], function (a) { a.setAttribute("tabindex", "-1"); a.setAttribute("rel", "noopener noreferrer"); }); } catch (e) { /* the link stays as the library made it */ }
  }

  // Draws the panel into `el`. Returns {update(points), destroy()}; a second mount on the same element replaces the first.
  function mount(el, options) {
    var o = options && typeof options === "object" ? options : {};
    var none = {update: function () {}, destroy: function () {}};
    if (!el) return none;
    if (mounted && mounted.has(el)) mounted.get(el)();
    var ranges = names(o.ranges), range = ranges.indexOf(o.range) >= 0 ? o.range : null, points = o.points, compare = Array.isArray(o.compare) ? o.compare : null, clock = o.clock === IST_SECONDS ? IST_SECONDS : undefined, chart = null, dead = false, lines = cleanLines(o.lines);   // `compare`: an optional second, dashed line (e.g. what was paid)
    var title = F.shown(o.title) === F.NA ? "" : o.title;

    function buttonsHtml() {
      return ranges.map(function (r) {
        return '<button type="button" data-range="' + F.esc(r) + '" aria-pressed="' + (r === range ? "true" : "false") + '">' + F.esc(r) + "</button>";
      }).join("");
    }
    function frame() {
      var buttons = buttonsHtml();
      el.innerHTML = '<section class="chart-panel glass">' +
        '<div class="chart-head">' + (title ? '<h3 class="chart-title">' + F.esc(title) + "</h3>" : "") +
        (buttons ? '<div class="chart-ranges" role="group" aria-label="Time range">' + buttons + "</div>" : "") +
        '</div>' + (lines && lines.length ? legendHtml(lines) : "") + '<div class="chart-box"></div></section>';
    }
    frame();

    function unchart() { if (chart) { try { chart.remove(); } catch (e) { /* already gone */ } chart = null; } }
    function fallback(box, heading, body) {
      box.removeAttribute("role"); box.removeAttribute("aria-label");
      box.setAttribute("data-empty", "");   // a message, not a 280 px blank box
      box.innerHTML = Empty.html({title: heading, body: body, flat: true});
    }
    function LW_() { return window.LightweightCharts; }
    function chartOptions() {
      var LW = LW_();
      return {
        autoSize: true,
        layout: {background: {type: LW.ColorType ? LW.ColorType.Solid : "solid", color: "rgba(0,0,0,0)"}, textColor: token("--muted"), fontFamily: monoFamily(), fontSize: 11, attributionLogo: o.attribution !== false},   // the licence asks for the attribution once on a page: a page with several charts turns it off on all but one (attribution: false)
        grid: {vertLines: {visible: false}, horzLines: {color: token("--edge")}},
        // bottom room keeps the attribution logo off the line; top and bottom room keep the first and last price labels whole
        rightPriceScale: {borderVisible: false, entireTextOnly: true, scaleMargins: {top: 0.12, bottom: 0.2}},   // (a label that would be cut at the edge is left out)
        timeScale: Object.assign({borderVisible: false, fixLeftEdge: true, fixRightEdge: true}, clock ? {timeVisible: true, secondsVisible: false} : {}),
        localization: {priceFormatter: function (v) { return F.number(v); }}
      };
    }
    function draw() {
      unchart();
      var box = el.querySelector(".chart-box");
      if (!box || dead) return;
      var drawn = lines ? lines.filter(function (l) { return !l.empty; }) : null;
      var data = lines ? (drawn.length ? drawn[0].data : []) : series(points, clock), sentence = lines ? (lines.length ? lines.map(function (l) { return l.label + " (" + l.style + " line): " + (l.empty ? NONE : describe(l.points)); }).join(" ") : NONE) : describe(points, clock);
      box.innerHTML = ""; box.removeAttribute("data-empty");
      var LW = typeof window !== "undefined" ? window.LightweightCharts : null;
      if (!LW || typeof LW.createChart !== "function" || !LW.LineSeries) { fallback(box, "Chart not available", sentence); return; }
      if (!data.length) { fallback(box, NONE, ""); return; }
      try {
        if (lines) { drawLines(box, sentence); return; }
        var vs = against(data, o.previousClose), d = vs === null ? direction(data) : vs, line = token(d > 0 ? "--profit" : d < 0 ? "--loss" : "--muted");
        chart = LW.createChart(box, chartOptions());
        var top = withAlpha(line, 0.14), bottom = withAlpha(line, 0), s;
        if (LW.AreaSeries && top && bottom)   // a soft fill under the line, from the line's own token colour
          s = chart.addSeries(LW.AreaSeries, {lineColor: line, topColor: top, bottomColor: bottom, lineWidth: 1, priceLineVisible: false, lastValueVisible: false});
        else s = chart.addSeries(LW.LineSeries, {color: line, lineWidth: 1, priceLineVisible: false, lastValueVisible: false});
        s.setData(data);
        var other = compare ? series(compare, clock) : [];
        if (other.length && LW.LineSeries) {   // the second line is drawn as given, in the muted token, dashed
          var c2 = chart.addSeries(LW.LineSeries, {color: token("--muted"), lineWidth: 1, lineStyle: LW.LineStyle ? LW.LineStyle.Dashed : 2, priceLineVisible: false, lastValueVisible: false});
          c2.setData(other);
        }
        chart.timeScale().fitContent();
        tidy(box);
        box.setAttribute("role", "img");
        box.setAttribute("aria-label", (title ? title + ". " : "") + sentence + (vs === null ? "" : " The last value is " + (vs > 0 ? "above" : vs < 0 ? "below" : "the same as") + " the previous close.") + (other.length ? " " + (F.shown(o.compareLabel) === F.NA ? "A dashed line shows the second series: " + describe(compare, clock) : "A dashed line shows " + o.compareLabel + ".") : ""));
      } catch (e) { unchart(); fallback(box, "Chart not available", sentence); }
    }
    function drawLines(box, sentence) {
      chart = LW_().createChart(box, chartOptions());
      var LW = LW_();
      lines.filter(function (l) { return !l.empty; }).forEach(function (l) {
        var st = LW_STYLE[l.style];
        chart.addSeries(LW.LineSeries, {color: token(l.token), lineWidth: l.style === "thick" ? 4 : 2, lineStyle: st, priceLineVisible: false, lastValueVisible: false}).setData(l.data);
      });
      chart.timeScale().fitContent();
      tidy(box);
      box.setAttribute("role", "img");
      box.setAttribute("aria-label", (title ? title + ". " : "") + sentence);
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
    // update(points, compare) as before; update(null, null, lines) replaces the named lines, redraws the legend and keeps the pressed range button.
    // On a panel mounted without `lines` the third argument is ignored: such a panel only ever draws points (and compare).
    function update(next, second, nextLines) {
      if (dead) return;
      if (Array.isArray(nextLines) && lines) { lines = cleanLines(nextLines); unchart(); frame(); mark(); draw(); return; }
      points = next; compare = Array.isArray(second) ? second : null; draw();
    }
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

  // The plain look every chart of the shell has, for a chart that is not a line (candle-chart.js): transparent ground, the page's faces, the token colours, the attribution on.
  function look(LW, o) {
    return {
      autoSize: true,
      layout: {background: {type: LW.ColorType ? LW.ColorType.Solid : "solid", color: "rgba(0,0,0,0)"}, textColor: token("--muted"), fontFamily: monoFamily(), fontSize: 11, attributionLogo: true, panes: {separatorColor: token("--edge"), separatorHoverColor: token("--edge"), enableResize: false}},
      grid: {vertLines: {visible: false}, horzLines: {color: token("--edge")}},
      rightPriceScale: {borderVisible: false},
      timeScale: {borderVisible: false, fixLeftEdge: true, fixRightEdge: true, timeVisible: o.intraday, secondsVisible: false}
    };
  }

  var api = {series: series, describe: describe, mount: mount, token: token, withAlpha: withAlpha, tidy: tidy, look: look};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ChartPanel = api; }
})();
