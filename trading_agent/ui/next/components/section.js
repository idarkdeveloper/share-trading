// A titled panel with four states: loading, ready, empty, error. TRUSTED HTML: `body` is the one input that is not escaped. Pass it only
// strings built by IDEV component html() functions (which escape their own text), never text from the engine or the network.
// title, message and id are escaped; id must be 1 to 40 characters of a-z, 0-9 and "-", otherwise it becomes "section".
// The id is exposed as data-section="<id>" and, on the retry button, data-retry="<id>": pages and tests select [data-section="..."] and
// button[data-retry="..."]. The only real DOM id is the heading's, "section-<id>-title"; for the fallback id it gets a per-render counter
// ("section-section-<n>-title") so two sections with bad ids never share a DOM id. Text that is not a real string (NaN, an object) never
// prints as such: a title reads Not available, a message falls back to its default sentence. `message` is used only for empty and error.
(function () {
  "use strict";
  var F = typeof module !== "undefined" && module.exports ? require("./format.js") : window.IDEV.Format;
  var Fresh = typeof module !== "undefined" && module.exports ? require("./freshness.js") : window.IDEV.Freshness;
  var STATES = ["loading", "ready", "empty", "error"];
  var DEFAULT_ERROR = "Could not load this. Try again.";

  var fallbackCount = 0;
  function cleanId(id) { return typeof id === "string" && /^[a-z0-9-]{1,40}$/.test(id) ? id : null; }

  function html(o) {
    o = o && typeof o === "object" ? o : {};
    var good = cleanId(o.id), id = good || "section";
    var state = typeof o.state === "string" && STATES.indexOf(o.state) >= 0 ? o.state : "error";   // exact match; anything else is an error
    var known = STATES.indexOf(o.state) >= 0 && typeof o.state === "string";
    var msg = known && typeof o.message === "string" && F.shown(o.message) !== F.NA ? o.message : null;   // the caller's message is for known states only
    var hid = "section-" + id + (good ? "" : "-" + (++fallbackCount)) + "-title";
    var fresh = o.freshness && typeof o.freshness === "object" ? '<div class="section-fresh">' + Fresh.html(o.freshness) + "</div>" : "";
    var inner;
    if (state === "loading") inner = '<p class="section-loading">Loading…</p>';
    else if (state === "ready") inner = typeof o.body === "string" ? o.body : "";
    else if (state === "empty") inner = '<div class="section-empty"><p>' + F.esc(msg || "Nothing to show yet.") + "</p></div>";
    else inner = '<p class="section-error">' + F.esc(msg || DEFAULT_ERROR) + "</p>" +
      (o.retry === true ? '<button type="button" class="section-retry" data-retry="' + id + '">Try again</button>' : "");
    return '<section class="section glass" data-section="' + id + '" data-state="' + state + '" aria-labelledby="' + hid + '"' + (state === "loading" ? ' aria-busy="true"' : "") + ">" +
      '<h2 id="' + hid + '">' + F.esc(F.shown(o.title)) + "</h2>" + fresh + inner + "</section>";
  }

  var api = {html: html};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.Section = api; }
})();
