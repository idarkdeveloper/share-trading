// A tiny inline trend line, 96 by 28. Coordinates come only from finite numbers in the series, scaled to the box and rounded to
// two decimals; nothing here calculates a figure the engine supplies. Fewer than two finite values is "No chart".
(function () {
  "use strict";
  var F = typeof module !== "undefined" && module.exports ? require("./format.js") : window.IDEV.Format;
  var W = 96, H = 28, PAD = 2, MAX_POINTS = 400;

  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function r2(n) { return String(Math.round(n * 100) / 100); }

  // Keep only the finite points (with their original index), then thin THAT list evenly to MAX_POINTS, keeping the first and last.
  function finitePoints(values) {
    var out = [];
    values.forEach(function (v, i) { if (isNum(v)) out.push({i: i, v: v}); });
    var n = out.length;
    if (n <= MAX_POINTS) return out;
    var thinned = [];
    for (var k = 0; k < MAX_POINTS; k++) thinned.push(out[Math.round(k * (n - 1) / (MAX_POINTS - 1))]);
    return thinned;
  }

  function html(o) {
    o = o && typeof o === "object" ? o : {};
    var none = '<span class="spark-none">No chart</span>';
    if (!Array.isArray(o.values)) return none;
    var items = finitePoints(o.values);
    if (items.length < 2) return none;
    var lo = Infinity, hi = -Infinity;
    items.forEach(function (p) { var h = p.v / 2; if (h < lo) lo = h; if (h > hi) hi = h; });   // halves: the span of two huge numbers stays finite
    var span = hi - lo, last = Math.max(o.values.length - 1, 1), pts = [];
    items.forEach(function (p) {
      var x = PAD + p.i / last * (W - 2 * PAD);
      var y = span > 0 ? PAD + (hi - p.v / 2) / span * (H - 2 * PAD) : H / 2;
      if (isFinite(x) && isFinite(y)) pts.push(r2(x) + "," + r2(y));
    });
    if (pts.length < 2) return none;
    var label = typeof o.label === "string" && F.shown(o.label) !== F.NA ? o.label : "Chart";
    return '<svg class="sparkline" role="img" aria-label="' + F.esc(label) + '" width="96" height="28" viewBox="0 0 96 28" focusable="false">' +
      '<polyline points="' + pts.join(" ") + '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"></polyline></svg>';
  }

  var api = {html: html};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.Sparkline = api; }
})();
