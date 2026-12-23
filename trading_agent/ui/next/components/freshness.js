// How old a figure is, in words. Without a verified time a figure is never called fresh.
(function () {
  "use strict";
  var F = typeof module !== "undefined" && module.exports ? require("./format.js") : window.IDEV.Format;

  function html(o) {
    o = o && typeof o === "object" ? o : {};
    var known = F.isTime(o.asOf);
    // o.now (ms) is the page's own clock: the day shown beside a time then never depends on a hidden read of the clock; null means the caller has none (the full date is shown)
    var when = function () { return F.ist(o.asOf, o.now); };   // a number, or null for "no clock: the full date"; left out (undefined) fails under the harnesses
    var why = o.why === undefined || o.why === null || o.why === "" ? "" : " · " + F.esc(o.why);
    var state = "unknown", tone = "none", text = "Time not verified";
    if (o.state === "fresh" && known) { state = "fresh"; tone = "profit"; text = "Fresh · as of " + F.esc(when()); }
    else if (o.state === "stale") { state = "stale"; tone = "warning"; text = (known ? "Stale · from " + F.esc(when()) : "Stale · time not known") + why; }
    else if (o.state === "unavailable") { state = "unavailable"; tone = "loss"; text = "Unavailable" + why; }
    return '<span class="freshness" data-state="' + state + '" data-tone="' + tone + '">' + text + "</span>";
  }

  var api = {html: html};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.Freshness = api; }
})();
