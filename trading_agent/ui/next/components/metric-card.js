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
    // A sign and arrow stay with the start of their figure ("▼ −" never ends a line). A sub-line with dot-separated parts may wrap only between
    // them; a one-part sub-line is plain text and wraps normally.
    // The figure may break only after its sign (which stays whole) and after a group comma (<wbr>), never in the middle of a number.
    var value = F.esc(F.shown(o.value)).replace(/^([▲▼] [+−])?(.*)$/, function (m, sign, rest) { return (sign ? '<span class="nb">' + sign + "</span>" : "") + rest.replace(/,/g, ",<wbr>"); });
    var parts = o.sub === undefined || o.sub === null || o.sub === "" ? [] : String(o.sub).split(" · ");
    var sub = !parts.length ? "" : '<div class="metric-sub">' + (parts.length > 1 ? parts.map(function (t) { return '<span class="nb">' + F.esc(t) + "</span>"; }).join(" · ") : F.esc(parts[0])) + "</div>";
    var fresh = o.freshness ? '<div class="metric-fresh">' + Fresh.html(o.freshness) + "</div>" : "";
    var icon = Icons.html(o.icon);   // an optional key into a fixed map; an unknown key draws nothing, and without an icon the markup is as it always was
    return '<article class="metric glass" data-tone="' + tone + '"><div class="metric-label">' + (icon ? icon + "<span>" + F.esc(o.label) + "</span>" : F.esc(o.label)) +
      '</div><div class="metric-value">' + value + "</div>" + sub + fresh + "</article>";
  }

  var api = {html: html};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.MetricCard = api; }
})();
