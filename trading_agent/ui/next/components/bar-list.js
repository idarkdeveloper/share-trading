// A list of labelled bars. The caller passes the label and the already-formatted text; this component only scales each bar's width
// from the numbers it is given (|value| / the largest |value|) and never formats, sums or recalculates a figure.
// Caller contract: when a tone is set (or the list is diverging), `text` must already carry its sign or arrow (from Format), because
// colour is never the only signal. A value that is not a finite number counts as missing: zero-width bar and the text Not available.
(function () {
  "use strict";
  var F = typeof module !== "undefined" && module.exports ? require("./format.js") : window.IDEV.Format;
  var TONES = ["profit", "loss", "none"];

  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function tone(t) { return typeof t === "string" && TONES.indexOf(t) >= 0 ? t : "none"; }   // exact string match against a fixed list

  // Width as a number this function produced, never text from the caller: "NN.NN%" between 0 and 100.
  function pct(abs, max) {
    if (!(max > 0)) return "0.00%";
    var p = Math.round(abs / max * 10000) / 100;
    if (!isFinite(p) || p < 0) p = 0;
    if (p > 100) p = 100;
    return p.toFixed(2) + "%";
  }

  // Text that is not a real non-empty string (NaN, a number, an object, null) is never printed as such: it falls back.
  function plain(v, fallback) { return typeof v === "string" && F.shown(v) !== F.NA ? v : fallback; }

  function fill(width) { return '<span class="bar-fill" style="width:' + width + '"></span>'; }

  function row(r, max, diverging) {
    r = r && typeof r === "object" ? r : {};
    var ok = isNum(r.value), abs = ok ? Math.abs(r.value) : 0;
    var text = ok ? F.shown(r.text) : F.NA;
    var w = ok && text !== F.NA ? pct(abs, max) : "0.00%";   // never a bar size without its figure
    var t = "none", side = "", track;
    if (diverging) {
      if (ok && r.value < 0) { t = "loss"; side = "left"; }
      else if (ok && r.value > 0) { t = "profit"; side = "right"; }
      track = '<span class="bar-half bar-left">' + (side === "left" ? fill(w) : "") + '</span><span class="bar-half bar-right">' + (side === "right" ? fill(w) : "") + "</span>";
    } else {
      t = ok ? tone(r.tone) : "none";
      track = fill(w);
    }
    var sideAttr = side ? ' data-side="' + side + '"' : "";
    return '<li class="bar-row" data-tone="' + t + '"' + sideAttr + '><span class="bar-label">' + F.esc(F.shown(r.label)) + '</span><span class="bar-text">' + F.esc(text) +
      '</span><span class="bar-track" aria-hidden="true">' + track + "</span></li>";
  }

  function html(o) {
    o = o && typeof o === "object" ? o : {};
    var rows = Array.isArray(o.rows) ? o.rows : [];
    var diverging = o.diverging === true;
    var caption = F.esc(plain(o.caption, "List"));   // an empty caption never leaves aria-label=""
    if (!rows.length) return '<div class="bar-list"><div class="bar-caption">' + caption + '</div><p class="bar-empty">' + F.esc(plain(o.empty, "Nothing to show")) + "</p></div>";
    var max = 0;
    rows.forEach(function (r) { if (r && typeof r === "object" && isNum(r.value) && Math.abs(r.value) > max) max = Math.abs(r.value); });
    return '<div class="bar-list"' + (diverging ? ' data-diverging="true"' : "") + '><div class="bar-caption" aria-hidden="true">' + caption + '</div><ul aria-label="' + caption + '">' +
      rows.map(function (r) { return row(r, max, diverging); }).join("") + "</ul></div>";
  }

  var api = {html: html};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.BarList = api; }
})();
