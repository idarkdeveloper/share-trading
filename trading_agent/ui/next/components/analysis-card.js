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
    // only an explicit result is Passed or Not passed; missing or odd filter data is Not available, never a failure
    var state = f.ok === true ? "pass" : f.ok === false ? "fail" : "none";
    var filters = state === "none" ? F.NA : (state === "pass" ? "Passed" : "Not passed") + (F.shown(f.text) !== F.NA ? " · " + F.esc(f.text) : "");
    var asOf = o.asOf ? '<p class="analysis-asof">As of ' + F.esc(F.ist(o.asOf)) + "</p>" : "";
    return '<article class="analysis glass"><h3>' + F.esc(F.shown(o.symbol)) + '</h3><p class="analysis-reason">' + F.esc(F.shown(o.reason)) + "</p><dl>" +
      row("Claude's call", F.esc(F.shown(o.call))) + row("Confidence", F.esc(confidence(o.confidence))) +
      row("Buy filters", filters, ' data-tone="' + ({pass: "profit", fail: "warning", none: "none"})[state] + '"') +
      row("Permission", F.esc(F.shown(o.permission))) + row("Order", F.esc(F.shown(o.order))) + "</dl>" + asOf + "</article>";
  }

  var api = {html: html};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.AnalysisCard = api; }
})();
