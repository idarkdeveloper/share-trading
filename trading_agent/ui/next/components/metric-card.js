// One key figure: label, value, optional sub-line, tone and freshness. A missing value reads Not available.
(function () {
  "use strict";
  var F = typeof module !== "undefined" && module.exports ? require("./format.js") : window.IDEV.Format;
  var TONES = ["profit", "loss", "warning", "flat", "none"];
  var Fresh = typeof module !== "undefined" && module.exports ? require("./freshness.js") : window.IDEV.Freshness;

  function shown(v) {
    if (typeof v === "number") return isFinite(v) ? String(v) : F.NA;
    return v === null || v === undefined || String(v).trim() === "" ? F.NA : String(v);
  }

  function html(o) {
    o = o && typeof o === "object" ? o : {};
    var tone = TONES.indexOf(o.tone) >= 0 ? o.tone : "none";
    var sub = o.sub === undefined || o.sub === null || o.sub === "" ? "" : '<div class="metric-sub">' + F.esc(o.sub) + "</div>";
    var fresh = o.freshness ? '<div class="metric-fresh">' + Fresh.html(o.freshness) + "</div>" : "";
    return '<article class="metric glass" data-tone="' + tone + '"><div class="metric-label">' + F.esc(o.label) +
      '</div><div class="metric-value">' + F.esc(shown(o.value)) + "</div>" + sub + fresh + "</article>";
  }

  var api = {html: html};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.MetricCard = api; }
})();
