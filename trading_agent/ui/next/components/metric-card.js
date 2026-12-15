// The caller must pass a value that already carries its sign or arrow (from Format) whenever a tone is set;
// colour is never the only signal.
// One key figure: label, value, optional sub-line, tone and freshness. A missing value reads Not available.
(function () {
  "use strict";
  var F = typeof module !== "undefined" && module.exports ? require("./format.js") : window.IDEV.Format;
  var TONES = ["profit", "loss", "warning", "flat", "none"];
  var Icons = typeof module !== "undefined" && module.exports ? require("./icons.js") : window.IDEV.Icons;
  var Fresh = typeof module !== "undefined" && module.exports ? require("./freshness.js") : window.IDEV.Freshness;

  function html(o) {
    o = o && typeof o === "object" ? o : {};
    var tone = TONES.indexOf(o.tone) >= 0 ? o.tone : "none";
    // the sub-line may wrap between its " · " parts but never inside one (a figure such as "▼ −0.80%" stays whole)
    var sub = o.sub === undefined || o.sub === null || o.sub === "" ? "" : '<div class="metric-sub">' + String(o.sub).split(" · ").map(function (t) { return '<span class="nb">' + F.esc(t) + "</span>"; }).join(" · ") + "</div>";
    var fresh = o.freshness ? '<div class="metric-fresh">' + Fresh.html(o.freshness) + "</div>" : "";
    var icon = Icons.html(o.icon);   // an optional key into a fixed map; an unknown key draws nothing, and without an icon the markup is as it always was
    return '<article class="metric glass" data-tone="' + tone + '"><div class="metric-label">' + (icon ? icon + "<span>" + F.esc(o.label) + "</span>" : F.esc(o.label)) +
      '</div><div class="metric-value">' + F.esc(F.shown(o.value)) + "</div>" + sub + fresh + "</article>";
  }

  var api = {html: html};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.MetricCard = api; }
})();
