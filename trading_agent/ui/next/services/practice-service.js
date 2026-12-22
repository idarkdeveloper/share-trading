// The practice account's side of the engine (stage 9b, part 1). Every call here goes through the shell client's two practice methods, which send under the practice prefix and
// nowhere else, so nothing in this file can reach the Live account, Groww, an approval, a setting or the kill switch. For now it has one call: the practice account's own state,
// one read, no retry, no cache, no arithmetic, and no argument taken into the address. The calls that send (a practice order, a cancel, a stop, a sell, a copy, a start-again)
// are a later task; a scan of the shell's files (tests/test_next_shell.py and tests/next_shell_harness.js) holds every call written here to its exact form.
// The create function is for tests; the default instance uses the shell's own client.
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
      state: function () { return Api.practiceGet("/api/state"); }
    });
  }

  var api = create(link("Api", "./api-client.js"));
  publish("PracticeService", Object.freeze({state: api.state, create: create}));
})();
