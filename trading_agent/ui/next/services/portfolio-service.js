// The Portfolio and Overview pages' calls for the holdings, in one place. Each method is one call, with no retry, no cache
// and no arithmetic. The only POSTs the new shell may add are the two here (read the holdings from Groww now, import a report).
// create(Api) is for tests; the default instance uses IDEV.Api.
(function () {
  "use strict";
  var GENERIC = "Could not load this.";
  var SYMBOL = /^(?=.*[A-Za-z0-9])[A-Za-z0-9&._-]{1,20}$/;   // at least one letter or digit, so never "." or ".."
  var MAX_NAME = 200;

  function refuse() { return Promise.reject({status: 0, message: GENERIC}); }

  function create(Api) {
    return {
      holdings: function (opts) {
        var refresh = opts !== null && typeof opts === "object" && opts.refresh === true;
        return Api.get(refresh ? "/api/my-portfolio?refresh=1" : "/api/my-portfolio");
      },
      equityHistory: function () { return Api.get("/api/equity-history"); },
      sectors: function () { return Api.get("/api/portfolio-sectors"); },
      analysis: function () { return Api.get("/api/portfolio-analysis"); },
      news: function () { return Api.get("/api/portfolio-news"); },
      reports: function () { return Api.get("/api/groww-reports"); },
      candles: function (symbol) {
        if (typeof symbol !== "string" || !SYMBOL.test(symbol)) return refuse();
        return Api.get("/api/candles?ticker=" + encodeURIComponent(symbol) + "&range=1M");
      },
      refreshFromGroww: function () { return Api.post("/api/groww/refresh", {}); },
      importReport: function (name, base64) {
        if (typeof name !== "string" || name === "" || name.length > MAX_NAME || typeof base64 !== "string" || base64 === "") return refuse();
        return Api.post("/api/groww-report", {name: name, data: base64});
      }
    };
  }

  var node = typeof module !== "undefined" && module.exports;
  var api = create(node ? require("./api-client.js") : (typeof window !== "undefined" && window.IDEV ? window.IDEV.Api : undefined));
  api.create = create;
  if (node) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.PortfolioService = api; }
})();
