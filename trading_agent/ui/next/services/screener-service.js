// The Screener's one read (stage 8b): the engine's stock table for one list, GET /api/screener?universe=<KEY>. One call, no retry, no cache, no
// arithmetic. The page sends nothing: the server has no sending address for the Screener, and this service has no call that sends. A list that
// is not exactly one of the ten keys below is refused before any request goes out. (The engine still has an eleventh, DEALS; the owner took the followed-investors
// list off this page on 18 Dec 2026, so it is not offered, and a read of it is refused here.) The first read of a dynamic list (My holdings) may take a while inside the request, so a read has its own 30-second limit (a client made here,
// same rules, GET only); a test double without create() is used as it is. create(client) is for tests; the default instance uses the shell's own client.
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var LIMIT_MS = 30000;
  var REFUSED = "That is not a list the Screener knows.";

  // the engine's own keys (screener.universe_key), in the order today's Screener offers them
  var UNIVERSES = Object.freeze(["NIFTY50", "NIFTY100", "NIFTY200", "NIFTY500", "NIFTYMIDCAP150", "NIFTYSMALLCAP250", "HOLDINGS", "SP500_US", "FTSE100_UK", "TOPIX100_JP"]);
  function market(id, label, exchange, lists) { return Object.freeze({id: id, label: label, exchange: exchange, lists: Object.freeze(lists)}); }
  var MARKETS = Object.freeze([
    market("IN", "India", "NSE · BSE", ["NIFTY50", "NIFTY100", "NIFTY200", "NIFTY500", "NIFTYMIDCAP150", "NIFTYSMALLCAP250", "HOLDINGS"]),
    market("US", "US", "NYSE · Nasdaq", ["SP500_US"]),
    market("UK", "UK", "LSE", ["FTSE100_UK"]),
    market("JP", "Japan", "Tokyo", ["TOPIX100_JP"])
  ]);

  // the client this service reads through: a new one with its own time limit, or (a test double that cannot be made again) the given one as it is
  function clientOf(Base) {
    if (Base && typeof Base.create === "function") return Base.create({timeoutMs: LIMIT_MS});
    return Base;
  }
  function create(Base) {
    var Api = clientOf(Base);
    return Object.freeze({
      UNIVERSES: UNIVERSES,
      MARKETS: MARKETS,
      // exactly one of the ten keys: no trimming, no case change, nothing appended
      read: function (key) {
        if (typeof key !== "string" || UNIVERSES.indexOf(key) < 0) return Promise.reject({status: 0, message: REFUSED});
        return Api.get("/api/screener?universe=" + key);
      }
    });
  }

  var api = create(link("Api", "./api-client.js"));
  publish("ScreenerService", Object.freeze({UNIVERSES: api.UNIVERSES, MARKETS: api.MARKETS, read: api.read, create: create}));
})();
