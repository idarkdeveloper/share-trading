// The one-line permission statement shown on a recommendation ("Needs your approval", "Practice order only", ...), worked out from the engine's own mode
// (App.interpret over /api/state and /api/approvals), never guessed: any unreadable or unrecognised mode reads "Not known". Moved out of the Overview's
// model so the Overview and the AI research page share one copy. Both arguments are Loader results ({ok, data} or {ok: false, status, message}).
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function app() { return isNode ? require("../app.js") : window.IDEV.App; }

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function good(r) { return isObj(r) && r.ok === true; }

  var PERMISSION = {recommend: "No order is placed in this mode", "recommend-live": "No order is placed in this mode", practice: "Practice order only",
    dry: "Needs your approval", approve: "Needs your approval", auto: "The agent may place it", stopped: "Trading is stopped"};

  var NOT_AN_OFFER = "No order: not a buy or sell";

  // call (optional) is {action, ticker}: only a buy or sell of one stock ever becomes an offer (live_offers.make_offer refuses the rest, and agent.py asks for
  // an offer only for those), so any other call reads "No order: not a buy or sell" whatever the mode. Without a call the line is the mode's alone.
  function text(stateResult, approvalsResult, call) {
    if (isObj(call)) {
      var action = typeof call.action === "string" ? call.action.toLowerCase() : "", ticker = typeof call.ticker === "string" ? call.ticker.toUpperCase().trim() : "";
      if ((action !== "buy" && action !== "sell") || ticker === "" || ticker === "PORTFOLIO") return NOT_AN_OFFER;
    }
    function wrap(r) { return good(r) ? {ok: true, value: r.data} : {ok: false, error: {status: isObj(r) && isNum(r.status) ? r.status : 0, message: isObj(r) ? r.message : ""}}; }
    try {
      var v = app().interpret(wrap(stateResult), wrap(approvalsResult));
      var badge = v && v.known === true && v.mode ? v.mode.badge : "";
      return Object.prototype.hasOwnProperty.call(PERMISSION, badge) ? PERMISSION[badge] : "Not known";
    } catch (e) { return "Not known"; }
  }

  var api = {text: text, NOT_AN_OFFER: NOT_AN_OFFER};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.Permission = api; }
})();
