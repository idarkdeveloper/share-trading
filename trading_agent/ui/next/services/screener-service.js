// The Screener's one read (stage 8b): the engine's stock table for one list, GET /api/screener?universe=<KEY>. One call, no retry, no cache, no
// arithmetic. The page sends nothing: the server has no sending address for the Screener, and this service has no method that sends. A list that
// is not exactly one of the eleven keys below is refused before any request goes out. The first read of a dynamic list (My holdings, Followed
// investors' recent buys) may collect the followed investors' deals inside the request, so a read has its own 30-second limit (a client made here,
// same rules, GET only); a test double without create() is used as it is. create(Api) is for tests; the default instance uses IDEV.Api.
(function () {
  "use strict";
  var node = typeof module !== "undefined" && module.exports;
  var LIMIT_MS = 30000;
  var REFUSED = "That is not a list the Screener knows.";

  // the engine's own keys (screener.universe_key), in the order today's Screener offers them
  var UNIVERSES = Object.freeze(["NIFTY50", "NIFTY100", "NIFTY200", "NIFTY500", "NIFTYMIDCAP150", "NIFTYSMALLCAP250", "HOLDINGS", "DEALS", "SP500_US", "FTSE100_UK", "TOPIX100_JP"]);
  function market(id, label, exchange, lists) { return Object.freeze({id: id, label: label, exchange: exchange, lists: Object.freeze(lists)}); }
  var MARKETS = Object.freeze([
    market("IN", "India", "NSE · BSE", ["NIFTY50", "NIFTY100", "NIFTY200", "NIFTY500", "NIFTYMIDCAP150", "NIFTYSMALLCAP250", "HOLDINGS", "DEALS"]),
    market("US", "US", "NYSE · Nasdaq", ["SP500_US"]),
    market("UK", "UK", "LSE", ["FTSE100_UK"]),
    market("JP", "Japan", "Tokyo", ["TOPIX100_JP"])
  ]);

  function create(Base) {
    var Api = Base && typeof Base.create === "function" ? Base.create({timeoutMs: LIMIT_MS}) : Base;
    return Object.freeze({
      UNIVERSES: UNIVERSES,
      MARKETS: MARKETS,
      // exactly one of the eleven keys: no trimming, no case change, nothing appended
      read: function (key) {
        if (typeof key !== "string" || UNIVERSES.indexOf(key) < 0) return Promise.reject({status: 0, message: REFUSED});
        return Api.get("/api/screener?universe=" + key);
      }
    });
  }

  var api = create(node ? require("./api-client.js") : (typeof window !== "undefined" && window.IDEV ? window.IDEV.Api : undefined));
  var service = Object.freeze({UNIVERSES: api.UNIVERSES, MARKETS: api.MARKETS, read: api.read, create: create});
  if (node) module.exports = service;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ScreenerService = service; }
})();
