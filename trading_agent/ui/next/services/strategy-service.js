// The Strategy lab's one read of its own: the six paper accounts (GET, one call, no retry, no cache, no arithmetic). Everything else the
// page shows comes from the shell's shared read of the engine's state. The page reads only: it starts no backtest, screen or signal lab
// and sends no POST. The engine answers from stored files with no network and no order. create(Api) is for tests; the default instance
// uses IDEV.Api.
(function () {
  "use strict";
  var node = typeof module !== "undefined" && module.exports;

  function create(Api) {
    return {
      paperAccounts: function () { return Api.get("/api/paper-accounts"); }
    };
  }

  var api = create(node ? require("./api-client.js") : (typeof window !== "undefined" && window.IDEV ? window.IDEV.Api : undefined));
  api.create = create;
  if (node) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.StrategyService = api; }
})();
