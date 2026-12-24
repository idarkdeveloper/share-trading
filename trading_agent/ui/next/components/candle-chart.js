// Candles, volume and the engine's indicators, drawn with the vendored TradingView Lightweight Charts (the file chart-panel.js uses; no network address is involved).
// Every series is the engine's own, handed in as it came: nothing is worked out here. Colours are read from the page's tokens. An up bar is hollow and a down bar is filled, and
// the average lines differ in style as well as colour, so no meaning rests on colour alone. The text line gives the bar under the pointer, or the last bar when there is none, with
// every series that is shown; the box itself is an image with a described label. The library's attribution (its licence asks for it) stays visible. Nothing is remembered.
//   ready()          true when the chart library is there and can draw candles; the caller draws its line chart instead when it is not
//   mount(el, o)     -> {destroy()}. o: data {intraday, bars [{time, open, high, low, close, volume}], lines {ema20 ... macd_hist: [{time, value}]}} (StockModel.candles),
//                    ranges, range, onRange(range); show {avg, bb, rsi, macd, vol} (true or false each) and onShow(show); when(time) -> words; money(value) -> words; name (words)
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  function library() { return typeof window !== "undefined" && window.LightweightCharts ? window.LightweightCharts : null; }
  //#endregion registration
  var F = link("Format", "./format.js"), Panel = link("ChartPanel", "./chart-panel.js");

  var CLEAR = "rgba(0,0,0,0)";
  var TOGGLES = [["avg", "Averages"], ["bb", "Bollinger"], ["rsi", "RSI"], ["macd", "MACD"], ["vol", "Volume"]];
  var START = Object.freeze({avg: true, bb: false, rsi: false, macd: false, vol: true});
  var WHY_FEW = "Averages, Bollinger bands, RSI and MACD need daily prices, so 1D and 1W show volume only.";
  // [series, its name in the text line, the toggle it belongs to, token, line style, pane group, digits only (true) or money (false)]
  var LINES = [["ema20", "20-day EMA", "avg", "--accent", "Solid"], ["ema50", "50-day EMA", "avg", "--warning", "Dashed"], ["ma200", "200-day average", "avg", "--text", "Dotted"],
    ["bb_upper", "Bollinger upper", "bb", "--muted", "Solid"], ["bb_mid", "Bollinger middle", "bb", "--muted", "Dashed"], ["bb_lower", "Bollinger lower", "bb", "--muted", "Solid"],
    ["rsi14", "RSI (14)", "rsi", "--accent", "Solid"], ["macd", "MACD", "macd", "--accent", "Solid"], ["macd_signal", "MACD signal", "macd", "--warning", "Dashed"], ["macd_hist", "MACD histogram", "macd", "--muted", "bars"]];

  function able(LW) { return !!LW && typeof LW.createChart === "function" && !!LW.CandlestickSeries && !!LW.LineSeries && !!LW.HistogramSeries; }
  function ready() { return able(library()); }
  function styleOf(LW, s) { var at = {Solid: 0, Dotted: 1, Dashed: 2}; return LW.LineStyle && LW.LineStyle[s] !== undefined ? LW.LineStyle[s] : at[s]; }

  function mount(el, options) {
    var o = options && typeof options === "object" ? options : {}, none = {destroy: function () {}}, LW = library();
    if (!el || !able(LW) || !o.data || !Array.isArray(o.data.bars) || !o.data.bars.length) return none;
    var data = o.data, bars = data.bars, lines = data.lines || {}, show = Object.assign({}, START, o.show), chart = null, dead = false;
    var when = typeof o.when === "function" ? o.when : String, money = typeof o.money === "function" ? o.money : F.number;
    var offered = TOGGLES.filter(function (t) { return !data.intraday || t[0] === "vol"; });
    function on(key) { return show[key] === true && offered.some(function (t) { return t[0] === key; }); }
    function drawn() { return LINES.filter(function (l) { return on(l[2]) && Array.isArray(lines[l[0]]); }); }
    var at = {}, barAt = {};
    LINES.forEach(function (l) { at[l[0]] = {}; (lines[l[0]] || []).forEach(function (p) { at[l[0]][p.time] = p.value; }); });
    bars.forEach(function (b) { barAt[b.time] = b; });

    function button(attr, value, pressed, text) { return '<button type="button" ' + attr + '="' + F.esc(value) + '" aria-pressed="' + (pressed ? "true" : "false") + '">' + F.esc(text) + "</button>"; }
    el.innerHTML = '<section class="chart-panel candle-panel glass"><div class="chart-head"><div class="chart-ranges" role="group" aria-label="Time range">' +
      (Array.isArray(o.ranges) ? o.ranges : []).map(function (r) { return button("data-range", r, r === o.range, r); }).join("") + "</div>" +
      '<div class="chart-ranges" role="group" aria-label="Show on the chart">' + offered.map(function (t) { return button("data-show", t[0], show[t[0]] === true, t[1]); }).join("") + "</div></div>" +
      (data.intraday ? '<p class="candle-note">' + F.esc(WHY_FEW) + "</p>" : "") + '<p class="candle-read" data-candle-read></p><div class="chart-box candle-box"></div>' +
      '<p class="candle-note">A hollow bar closed higher than it opened; a filled bar closed lower.</p></section>';
    var box = el.querySelector(".candle-box"), read = el.querySelector("[data-candle-read]");

    // The words for one bar: the engine's own figures, each series that is shown with its name and a sample of its line.
    function sample(l) { return l[4] === "bars" ? "" : '<span class="candle-key" data-line="' + l[0] + '" aria-hidden="true"></span>'; }
    function tell(b) {
      var parts = ["<b>" + F.esc(when(b.time)) + "</b>", "Open " + F.esc(money(b.open)), "High " + F.esc(money(b.high)), "Low " + F.esc(money(b.low)), "Close " + F.esc(money(b.close))];
      if (on("vol")) parts.push("Volume " + F.esc(F.number(b.volume)));
      drawn().forEach(function (l) { var v = at[l[0]][b.time]; parts.push(sample(l) + F.esc(l[1]) + " " + F.esc(l[2] === "avg" || l[2] === "bb" ? money(v) : F.number(v))); });
      read.innerHTML = parts.map(function (p) { return "<span>" + p + "</span>"; }).join(" ");
    }
    function keyOf(t) { return t !== null && typeof t === "object" ? t.year + "-" + ("0" + t.month).slice(-2) + "-" + ("0" + t.day).slice(-2) : t; }   // the library may hand a day back as an object

    function undraw() { if (chart) { try { chart.remove(); } catch (e) { /* already gone */ } chart = null; } }
    function line(l, pane, opts) {
      var s = l[4] === "bars" ? chart.addSeries(LW.HistogramSeries, Object.assign({color: Panel.token(l[3]), priceLineVisible: false, lastValueVisible: false}, opts), pane)
        : chart.addSeries(LW.LineSeries, Object.assign({color: Panel.token(l[3]), lineWidth: 1, lineStyle: styleOf(LW, l[4]), priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false}, opts), pane);
      s.setData(lines[l[0]]); return s;
    }
    function draw() {
      undraw();
      if (dead) return;
      var up = Panel.token("--profit"), down = Panel.token("--loss"), extra = (on("rsi") ? 1 : 0) + (on("macd") ? 1 : 0), pane = 1;
      box.innerHTML = ""; box.setAttribute("data-panes", String(1 + extra));
      var opts = Panel.look(LW, {intraday: data.intraday === true});
      chart = LW.createChart(box, opts);
      var main = chart.addSeries(LW.CandlestickSeries, {upColor: CLEAR, borderUpColor: up, wickUpColor: up, downColor: down, borderDownColor: down, wickDownColor: down, borderVisible: true, priceLineVisible: false, lastValueVisible: false,
        priceFormat: {type: "custom", minMove: 0.01, formatter: function (v) { return money(v); }}}, 0);
      main.setData(bars.map(function (b) { return {time: b.time, open: b.open, high: b.high, low: b.low, close: b.close}; }));
      if (on("vol")) {
        var vol = chart.addSeries(LW.HistogramSeries, {color: Panel.withAlpha(Panel.token("--muted"), 0.45) || Panel.token("--muted"), priceFormat: {type: "volume"}, priceScaleId: "volume", priceLineVisible: false, lastValueVisible: false}, 0);
        vol.setData(bars.filter(function (b) { return b.volume !== null; }).map(function (b) { return {time: b.time, value: b.volume}; }));
        chart.priceScale("volume").applyOptions({scaleMargins: {top: 0.8, bottom: 0}});
      }
      main.priceScale().applyOptions({scaleMargins: {top: 0.06, bottom: 0.24}});
      drawn().filter(function (l) { return l[2] === "avg" || l[2] === "bb"; }).forEach(function (l) { line(l, 0); });
      var plain = {priceFormat: {type: "custom", minMove: 0.01, formatter: function (v) { return F.number(v); }}};
      if (on("rsi")) { drawn().filter(function (l) { return l[2] === "rsi"; }).forEach(function (l) { line(l, pane, plain); }); pane++; }
      if (on("macd")) drawn().filter(function (l) { return l[2] === "macd"; }).reverse().forEach(function (l) { line(l, pane, plain); });
      try { chart.panes().forEach(function (p, i) { p.setStretchFactor(i === 0 ? 3 : 1); }); } catch (e) { /* one height for all */ }
      chart.subscribeCrosshairMove(function (p) { var b = p && p.time !== undefined && p.time !== null ? barAt[keyOf(p.time)] : null; tell(b || bars[bars.length - 1]); });
      chart.timeScale().fitContent();
      Panel.tidy(box);
      box.setAttribute("role", "img");
      box.setAttribute("aria-label", (F.shown(o.name) === F.NA ? "" : o.name + ". ") + "Candles from " + when(bars[0].time) + " to " + when(bars[bars.length - 1].time) + ". " +
        Panel.describe(bars.map(function (b) { return {t: b.time, v: b.close}; }), data.intraday ? "ist-seconds" : undefined) + (drawn().length ? " Also drawn: " + drawn().map(function (l) { return l[1]; }).join(", ") + "." : ""));
      tell(bars[bars.length - 1]);
    }
    function onClick(e) {
      var t = e && e.target && typeof e.target.closest === "function" ? e.target : null, b = t ? t.closest("button[data-show]") : null, r = t ? t.closest("button[data-range]") : null;
      if (b) {
        var key = b.getAttribute("data-show");
        if (!offered.some(function (x) { return x[0] === key; })) return;
        show[key] = show[key] !== true; b.setAttribute("aria-pressed", show[key] ? "true" : "false");
        if (typeof o.onShow === "function") o.onShow(Object.assign({}, show));
        draw(); return;
      }
      var range = r ? r.getAttribute("data-range") : null;
      if (range === null || (o.ranges || []).indexOf(range) < 0) return;
      Array.prototype.forEach.call(el.querySelectorAll("button[data-range]"), function (x) { x.setAttribute("aria-pressed", x === r ? "true" : "false"); });
      if (typeof o.onRange === "function") o.onRange(range);
    }
    function destroy() { if (dead) return; dead = true; undraw(); el.removeEventListener("click", onClick); el.innerHTML = ""; }
    el.addEventListener("click", onClick);
    try { draw(); } catch (e) { undraw(); box.innerHTML = ""; box.setAttribute("data-empty", ""); box.removeAttribute("role"); read.textContent = "Chart not available. " + Panel.describe(bars.map(function (b) { return {t: b.time, v: b.close}; }), data.intraday ? "ist-seconds" : undefined); }
    return {destroy: destroy};
  }

  publish("CandleChart", Object.freeze({mount: mount, ready: ready, START: START, WHY_FEW: WHY_FEW}));
})();
