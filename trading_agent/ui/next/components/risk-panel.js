// Risk checks, each with its state in words. Only a passed check is profit tone; an unknown state reads Not evaluated.
(function () {
  "use strict";
  var F = typeof module !== "undefined" && module.exports ? require("./format.js") : window.IDEV.Format;
  var STATES = {
    "passed": {word: "Passed", tone: "profit"}, "failed": {word: "Failed", tone: "loss"},
    "incomplete": {word: "Incomplete", tone: "warning"}, "not-evaluated": {word: "Not evaluated", tone: "none"},
    "rejected": {word: "Rejected", tone: "loss"}
  };

  function html(o) {
    var rows = o && Array.isArray(o.rows) ? o.rows : [];
    var items = rows.map(function (r) {
      r = r && typeof r === "object" ? r : {};
      var id = typeof r.state === "string" && Object.prototype.hasOwnProperty.call(STATES, r.state) ? r.state : "not-evaluated";
      var s = STATES[id];
      var value = r.value === undefined || r.value === null || String(r.value).trim() === "" ? F.NA : r.value;
      return '<li class="risk-row" data-state="' + id + '" data-tone="' + s.tone + '"><span class="risk-label">' + F.esc(r.label) +
        '</span><span class="risk-value">' + F.esc(value) + '</span><span class="risk-state">' + s.word + "</span></li>";
    });
    return '<ul class="risk-panel glass">' + items.join("") + "</ul>";
  }

  var api = {html: html};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.RiskPanel = api; }
})();
