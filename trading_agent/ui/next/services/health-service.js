// The System health page's four reads (stage 9, part B): the health report, the freshness, the pre-market check and the approvals book, each one GET. One call each, no retry, no cache, no
// arithmetic, and nothing in the call: no argument is taken into the address. The page sends nothing: this service has no call that sends, the shell's client has no sending list for
// it, and a scan of the shell's files (tests/test_next_shell.py and tests/next_shell_harness.js) holds this file to four reads with four exact paths. The
// stop state and the day brake are not read here: they come from the shell's shared state read, never a second one. The create function is for tests; the default instance uses the shell's own client.
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  function create(Api) {
    return Object.freeze({
      health: function () { return Api.get("/api/health"); },
      freshness: function () { return Api.get("/api/freshness"); },
      integration: function () { return Api.get("/api/integration"); },
      approvals: function () { return Api.get("/api/approvals"); }
    });
  }

  var api = create(link("Api", "./api-client.js"));
  publish("HealthService", Object.freeze({health: api.health, freshness: api.freshness, integration: api.integration, approvals: api.approvals, create: create}));
})();
