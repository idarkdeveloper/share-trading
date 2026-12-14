// The trading mode, always in words. auto and stopped are loss tone; every other badge, known or not, is warning tone.
(function () {
  "use strict";
  var F = typeof module !== "undefined" && module.exports ? require("./format.js") : window.IDEV.Format;
  var BADGES = {
    "recommend": "Recommendations only · no orders", "recommend-live": "Recommendations only · real orders on",
    "practice": "Practice · agent trades practice money", "dry": "Dry run · approvals go to practice",
    "approve": "Real orders · you approve each", "auto": "Real orders · agent places them", "stopped": "STOPPED"
  };

  function html(o) {
    o = o && typeof o === "object" ? o : {};
    var known = typeof o.badge === "string" && Object.prototype.hasOwnProperty.call(BADGES, o.badge);
    var id = known ? o.badge : "unknown";
    var word = known ? BADGES[o.badge] : (o.badge === undefined || o.badge === null || o.badge === "" ? "Mode not known" : String(o.badge));
    var tone = id === "auto" || id === "stopped" ? "loss" : "warning";
    return '<div class="mode-banner" role="status" data-badge="' + id + '" data-tone="' + tone + '"><span class="mode-badge">' +
      F.esc(word) + '</span><span class="mode-text">' + F.esc(o.text) + "</span></div>";
  }

  var api = {html: html};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ModeBanner = api; }
})();
