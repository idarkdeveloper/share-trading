// A small pill that always carries its word. Kind is one of a fixed set; anything else is muted.
(function () {
  "use strict";
  var F = typeof module !== "undefined" && module.exports ? require("./format.js") : window.IDEV.Format;
  var KINDS = ["ok", "warn", "bad", "info", "muted"];

  function html(kind, text) {
    var k = KINDS.indexOf(kind) >= 0 ? kind : "muted";
    return '<span class="badge" data-kind="' + k + '">' + F.esc(text) + "</span>";
  }

  var api = {html: html};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.StatusBadge = api; }
})();
