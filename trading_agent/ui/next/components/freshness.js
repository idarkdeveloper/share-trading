// How old a figure is, in words. Without a verified time a figure is never called fresh.
(function () {
  "use strict";
  var F = typeof module !== "undefined" && module.exports ? require("./format.js") : window.IDEV.Format;

  function html(o) {
    o = o && typeof o === "object" ? o : {};
    var known = typeof o.asOf === "string" && F.ist(o.asOf) !== "time not known";
    var why = o.why === undefined || o.why === null || o.why === "" ? "" : " · " + F.esc(o.why);
    var state = "unknown", tone = "none", text = "Time not verified";
    if (o.state === "fresh" && known) { state = "fresh"; tone = "profit"; text = "Fresh · as of " + F.esc(F.ist(o.asOf)); }
    else if (o.state === "stale") { state = "stale"; tone = "warning"; text = (known ? "Stale · from " + F.esc(F.ist(o.asOf)) : "Stale · time not known") + why; }
    else if (o.state === "unavailable") { state = "unavailable"; tone = "loss"; text = "Unavailable" + why; }
    return '<span class="freshness" data-state="' + state + '" data-tone="' + tone + '">' + text + "</span>";
  }

  var api = {html: html};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.Freshness = api; }
})();
