// The trading mode, always in words. auto and stopped are loss tone; every other badge, known or not, is warning tone.
(function () {
  "use strict";
  var F = typeof module !== "undefined" && module.exports ? require("./format.js") : window.IDEV.Format;
  var BADGES = {
    "recommend": "Recommendations only · no orders", "recommend-live": "Recommendations only · real orders on",
    "practice": "Practice · agent trades practice money", "dry": "Dry run · approvals go to practice",
    "approve": "Real orders · you approve each", "auto": "Real orders · agent places them", "stopped": "STOPPED"
  };

  // The mode is written once. A known mode shows the caller's full sentence (the spec's wording) as its one visible text, in its
  // tone, and falls back to the short words only when no sentence is given. STOPPED and an unknown mode keep their own word and
  // add the sentence, because the sentence says something more (how to undo it, why the mode is not known).
  function html(o) {
    o = o && typeof o === "object" ? o : {};
    var known = typeof o.badge === "string" && Object.prototype.hasOwnProperty.call(BADGES, o.badge);
    var id = known ? o.badge : "unknown";
    var tone = id === "auto" || id === "stopped" ? "loss" : "warning";
    var sentence = F.shown(o.text) === F.NA ? "" : String(o.text);
    var inner;
    if (known && id !== "stopped") {
      inner = '<span class="mode-badge">' + F.esc(sentence || BADGES[id]) + "</span>";
    } else {
      var word = known ? BADGES[id] : (o.badge === undefined || o.badge === null || o.badge === "" ? "Mode not known" : String(o.badge));
      inner = '<span class="mode-badge">' + F.esc(word) + "</span>" + (sentence ? '<span class="mode-text">' + F.esc(sentence) + "</span>" : "");
    }
    return '<div class="mode-banner" role="status" data-badge="' + id + '" data-tone="' + tone + '">' + inner + "</div>";
  }

  var api = {html: html};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ModeBanner = api; }
})();
