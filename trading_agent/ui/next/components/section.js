// A titled panel with four states: loading, ready, empty, error. TRUSTED HTML: `body` is the one input that is not escaped. Pass it only
// strings built by IDEV component html() functions (which escape their own text), never text from the engine or the network.
// title, message and id are escaped; id must be 1 to 40 characters of a-z, 0-9 and "-", otherwise it becomes "section".
(function () {
  "use strict";
  var F = typeof module !== "undefined" && module.exports ? require("./format.js") : window.IDEV.Format;
  var Fresh = typeof module !== "undefined" && module.exports ? require("./freshness.js") : window.IDEV.Freshness;
  var Empty = typeof module !== "undefined" && module.exports ? require("./empty-state.js") : window.IDEV.EmptyState;
  var STATES = ["loading", "ready", "empty", "error"];
  var DEFAULT_ERROR = "Could not load this. Try again.";

  function cleanId(id) { return typeof id === "string" && /^[a-z0-9-]{1,40}$/.test(id) ? id : "section"; }

  function html(o) {
    o = o && typeof o === "object" ? o : {};
    var id = cleanId(o.id);
    var state = typeof o.state === "string" && STATES.indexOf(o.state) >= 0 ? o.state : "error";   // exact match; anything else is an error
    var msg = typeof o.message === "string" && o.message ? o.message : null;
    var hid = "section-" + id + "-title";
    var fresh = o.freshness && typeof o.freshness === "object" ? '<div class="section-fresh">' + Fresh.html(o.freshness) + "</div>" : "";
    var inner;
    if (state === "loading") inner = '<p class="section-loading">Loading…</p>';
    else if (state === "ready") inner = typeof o.body === "string" ? o.body : "";
    else if (state === "empty") inner = Empty.html({title: "Nothing to show", body: msg || "Nothing to show yet.", flat: true});
    else inner = '<p class="section-error">' + F.esc(msg || DEFAULT_ERROR) + "</p>" +
      (o.retry === true ? '<button type="button" class="section-retry" data-retry="' + id + '">Try again</button>' : "");
    return '<section class="section glass" data-section="' + id + '" data-state="' + state + '" aria-labelledby="' + hid + '"' + (state === "loading" ? ' aria-busy="true"' : "") + ">" +
      '<h2 id="' + hid + '">' + F.esc(o.title) + "</h2>" + fresh + inner + "</section>";
  }

  var api = {html: html};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.Section = api; }
})();
