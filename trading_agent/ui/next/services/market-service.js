// The market, freshness, health and approvals reads the Overview page needs, in one place: GET only, one call each, no retry,
// no cache, no arithmetic. create(Api) is for tests; the default instance uses IDEV.Api.
(function () {
  "use strict";
  function create(Api) {
    return {
      state: function () { return Api.get("/api/state"); },
      regime: function (opts) { return Api.get(opts !== null && typeof opts === "object" && opts.refresh === true ? "/api/regime?refresh=1" : "/api/regime"); },
      freshness: function () { return Api.get("/api/freshness"); },
      integration: function () { return Api.get("/api/integration"); },
      health: function () { return Api.get("/api/health"); },
      approvals: function () { return Api.get("/api/approvals"); }
    };
  }

  var node = typeof module !== "undefined" && module.exports;
  var api = create(node ? require("./api-client.js") : (typeof window !== "undefined" && window.IDEV ? window.IDEV.Api : undefined));
  api.create = create;
  if (node) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.MarketService = api; }
})();
