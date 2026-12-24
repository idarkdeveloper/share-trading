// The fan of resampled orders: one drawing of the band 90% of the resamples stayed in, the band half of them stayed in, the middle of them and the backtest's own order, by
// month from "Start", with a legend and a table of the last month beside it; under it, when the counts are there, one bar for each whole percent of worst fall. It draws the
// lists as the engine sent them (what 1 grew to): the only numbers made here are drawing positions, and none of them is printed. The bands and lines differ by pattern and
// dash, not by colour alone. Plain markup: no chart library, no script, no colour of its own (styles/charts.css).
//   html(o) -> markup, or "" when there is nothing to draw
//   o: {months, series: {p5, p25, p50, p75, p95, actual}, last: [{label, value}], drops: {counts, own, at} | null}
//      the lists are of one length and all numbers (the caller's model checked them); value and own are words already; `at` is the own fall in percent, a position only
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("./format.js") : window.IDEV.Format;
  var W = 360, H = 230, LEFT = 6, RIGHT = 46, TOP = 12, FLOOR = 28, HIST_H = 130;
  var SAY = "The same monthly returns in another order. It does not predict new returns.";
  var KEY = [["wide", "90% of resamples"], ["half", "Half of resamples"], ["middle", "Middle of the resamples"], ["own", "This backtest"]];

  function esc(v) { return F.esc(F.shown(v)); }
  function at(v) { return (Math.round(v * 10) / 10).toString(); }
  // round steps for the scale: 1, 2 or 5 of a power of ten, about four of them
  function steps(lo, hi) {
    var raw = (hi - lo) / 4, p = Math.pow(10, Math.floor(Math.log10(raw))), s = [1, 2, 5, 10].filter(function (m) { return m * p >= raw; })[0] * p, out = [];
    for (var k = Math.ceil(lo / s); k * s <= hi && out.length < 12; k++) out.push(k * s);
    return out;
  }
  function text(x, y, anchor, words) { return '<text class="fan-text" x="' + at(x) + '" y="' + at(y) + '" text-anchor="' + anchor + '">' + esc(words) + "</text>"; }
  function line(cls, x1, y1, x2, y2) { return '<line class="' + cls + '" x1="' + at(x1) + '" y1="' + at(y1) + '" x2="' + at(x2) + '" y2="' + at(y2) + '"/>'; }

  function fan(o) {
    var s = o.series, n = s.p50.length - 1, all = s.p5.concat(s.p95, s.actual), lo = Math.min.apply(null, all), hi = Math.max.apply(null, all);
    if (!(hi > lo)) { lo -= 0.01; hi += 0.01; }
    function x(i) { return LEFT + (W - LEFT - RIGHT) * i / n; }
    function y(v) { return TOP + (H - TOP - FLOOR) * (hi - v) / (hi - lo); }
    function pts(list) { return list.map(function (v, i) { return at(x(i)) + "," + at(y(v)); }); }
    function band(cls, low, high, fill) { return '<polygon class="' + cls + '" points="' + pts(low).concat(pts(high).reverse()).join(" ") + '"' + fill + "/>"; }
    function curve(cls, list) { return '<polyline class="' + cls + '" points="' + pts(list).join(" ") + '"/>'; }
    var months = n < 3 ? [0, n] : [0, Math.round(n / 3), Math.round(2 * n / 3), n];
    return '<svg class="fan-svg" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + F.esc("What 1 grew to in the resampled orders, by month from the start to month " + n + ". The last month is in the table.") + '">' +
      '<defs><pattern id="fan-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line class="fan-hatch" x1="0" y1="0" x2="0" y2="6"/></pattern></defs>' +
      steps(lo, hi).map(function (v) { return line("fan-grid", LEFT, y(v), W - RIGHT, y(v)) + text(W - RIGHT + 6, y(v) + 4, "start", F.number(Math.round(v * 1000) / 1000)); }).join("") +
      band("fan-wide", s.p5, s.p95, ' fill="url(#fan-hatch)"') + band("fan-half", s.p25, s.p75, "") + curve("fan-middle", s.p50) + curve("fan-own", s.actual) +
      months.map(function (m, i) { return text(x(m), H - 8, i === 0 ? "start" : i === months.length - 1 ? "end" : "middle", m === 0 ? "Start" : i === months.length - 1 ? "Month " + m : String(m)); }).join("") + "</svg>";
  }
  function legend() {
    return '<ul class="fan-key">' + KEY.map(function (k) {
      var mark = k[0] === "wide" ? '<rect class="fan-wide" x="1" y="1" width="26" height="12" fill="url(#fan-hatch)"/>' : k[0] === "half" ? '<rect class="fan-half" x="1" y="1" width="26" height="12"/>' : line("fan-" + k[0], 0, 7, 28, 7);
      return '<li><svg class="fan-mark" width="28" height="14" viewBox="0 0 28 14" aria-hidden="true">' + mark + "</svg>" + esc(k[1]) + "</li>";
    }).join("") + "</ul>";
  }
  function table(o) {
    return '<table class="fan-last"><caption>What 1 grew to by month ' + esc(String(o.months)) + '</caption><thead><tr><th scope="col">Line</th><th scope="col" data-align="right">Growth of 1</th></tr></thead><tbody>' +
      o.last.map(function (r) { return '<tr><th scope="row">' + esc(r.label) + '</th><td data-align="right">' + esc(r.value) + "</td></tr>"; }).join("") + "</tbody></table>";
  }
  function drops(d) {
    var n = d.counts.length, most = Math.max.apply(null, d.counts), wide = (W - 12) / n, floor = HIST_H - 24, every = Math.max(1, Math.ceil(n / 6));
    var bars = d.counts.map(function (c, k) { var h = (floor - 10) * c / most; return c > 0 ? '<rect class="fan-bar" x="' + at(6 + wide * k + 0.5) + '" y="' + at(floor - h) + '" width="' + at(Math.max(1, wide - 1)) + '" height="' + at(h) + '"/>' : ""; }).join("");
    var ticks = ""; for (var k = 0; k < n; k += every) ticks += text(6 + wide * k, HIST_H - 8, k === 0 ? "start" : "middle", k + "%");
    var own = d.at >= 0 && d.at <= n ? line("fan-own", 6 + wide * d.at, 4, 6 + wide * d.at, floor) : "";
    return '<p class="fan-title">Worst fall in each resample</p><svg class="fan-svg" viewBox="0 0 ' + W + " " + HIST_H + '" role="img" aria-label="How many resamples had each worst fall. The counts are in the table that follows.">' + bars + line("fan-grid", 6, floor, W - 6, floor) + own + ticks + "</svg>" +
      '<p class="fan-note">One bar for each whole percent of fall. ' + (own ? "The dashed line is this" : "This") + " backtest's own worst fall, " + esc(d.own) + ".</p>" +
      '<table class="ov-sr"><caption>Resamples by worst fall</caption><thead><tr><th scope="col">Worst fall</th><th scope="col">Resamples</th></tr></thead><tbody>' +
      d.counts.map(function (c, i) { return c > 0 ? "<tr><td>" + i + "% to under " + (i + 1) + "%</td><td>" + esc(F.number(c)) + "</td></tr>" : ""; }).join("") + "</tbody></table>";
  }

  function html(o) {
    if (!o || !o.series || !Array.isArray(o.series.p50) || o.series.p50.length < 2) return "";
    return '<figure class="fan"><figcaption class="fan-note">' + esc(SAY) + '</figcaption><div class="fan-row"><div class="fan-draw">' + fan(o) + legend() + "</div>" + table(o) + "</div>" + (o.drops ? '<div class="fan-draw">' + drops(o.drops) + "</div>" : "") + "</figure>";
  }

  var api = Object.freeze({html: html, SAY: SAY});
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.FanChart = api; }
})();
