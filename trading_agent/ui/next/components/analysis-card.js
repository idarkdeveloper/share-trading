// Claude's view of one share, with the call, the confidence, the buy filters, the permission and the order kept apart.
// Confidence is only ever what the caller supplied.
(function () {
  "use strict";
  var F = typeof module !== "undefined" && module.exports ? require("./format.js") : window.IDEV.Format;

  function confidence(c) {
    if (typeof c === "number") return isFinite(c) ? String(c) : "Not supplied";
    if (typeof c === "string" && c.trim() !== "") return c;
    return "Not supplied";
  }

  function row(label, value, extra) {
    return '<div class="row"' + (extra || "") + "><dt>" + label + "</dt><dd>" + value + "</dd></div>";
  }

  function html(o) {
    o = o && typeof o === "object" ? o : {};
    var f = o.filters && typeof o.filters === "object" ? o.filters : {};
    var fOk = f.ok === true;
    var filters = (fOk ? "Passed" : "Not passed") + (f.text ? " · " + F.esc(f.text) : "");
    var asOf = o.asOf ? '<p class="analysis-asof">As of ' + F.esc(F.ist(o.asOf)) + "</p>" : "";
    return '<article class="analysis glass"><h3>' + F.esc(F.shown(o.symbol)) + '</h3><p class="analysis-reason">' + F.esc(o.reason) + "</p><dl>" +
      row("Claude's call", F.esc(F.shown(o.call))) + row("Confidence", F.esc(confidence(o.confidence))) +
      row("Buy filters", filters, ' data-tone="' + (fOk ? "profit" : "warning") + '"') +
      row("Permission", F.esc(F.shown(o.permission))) + row("Order", F.esc(F.shown(o.order))) + "</dl>" + asOf + "</article>";
  }

  var api = {html: html};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.AnalysisCard = api; }
})();
