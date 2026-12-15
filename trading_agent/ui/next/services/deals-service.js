// The Deals and orders page's reads: insiders, funds and the worst dip of each trade. GET only, one call each, no retry, no
// cache, no arithmetic. A symbol is cut to the engine's own pattern (letters, digits and & . -, 1 to 20 long, upper-cased)
// before it is sent; anything else is refused and nothing is sent. create(Api) is for tests; the default instance uses IDEV.Api.
(function () {
  "use strict";
  var node = typeof module !== "undefined" && module.exports;
  var U = node ? require("./service-util.js") : window.IDEV.ServiceUtil, refuse = U.refuse, enc = U.enc;
  var SYMBOL = /^[A-Z0-9&.\-]{1,20}$/;
  var PATHY = /\.\.|[\/\\]/;

  // ".." , "/" and "\" are refused here, whatever the pattern says, so the answer is the plain refusal and never the client's own path message
  function symbolOf(s) { if (typeof s !== "string") return null; var u = s.trim().toUpperCase(); return !PATHY.test(u) && SYMBOL.test(u) ? u : null; }

  function create(Api) {
    return {
      insider: function () { return Api.get("/api/insider"); },
      funds: function () { return Api.get("/api/big-money"); },
      tradeWorst: function () { return Api.get("/api/trade-worst"); },
      insiderFor: function (symbol) { var s = symbolOf(symbol); return s === null ? refuse() : Api.get("/api/insider?symbol=" + enc(s)); },
      fundsFor: function (symbol) { var s = symbolOf(symbol); return s === null ? refuse() : Api.get("/api/big-money?symbol=" + enc(s)); }
    };
  }

  var api = create(node ? require("./api-client.js") : (typeof window !== "undefined" && window.IDEV ? window.IDEV.Api : undefined));
  api.create = create;
  if (node) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.DealsService = api; }
})();
