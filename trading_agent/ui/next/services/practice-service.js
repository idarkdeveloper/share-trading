// The practice account's side of the engine (stage 9b, part 1). Every call here goes through the shell client's two practice methods, which send under the practice prefix and
// nowhere else, so nothing in this file can reach the Live account, Groww, an approval, a setting or the kill switch. Three reads: the practice account's own state, the
// suggested size of a paper order and the look-up of one stock, each read from the practice side (never the Live one, which could ask Groww). Nine sends, one per address of the
// client's practice list: a paper order, the cancel of a waiting one, the close of a position, a stop, the sale preview, the practice sale, the copy of the Groww holdings and the
// two start-agains. One call each, no retry, no cache, no arithmetic; a send hands the client the body it was given (the client refuses anything but a plain object) and the
// answer or the failure back untouched. A stock code is checked against the engine's own pattern before it is placed in a read's address; a bad one is refused and nothing is asked.
// A scan of the shell's files (tests/test_next_shell.py and tests/next_shell_harness.js) holds every call written here to its exact form.
// The create function is for tests; the default instance uses the shell's own client.
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var U = link("ServiceUtil", "./service-util.js");
  var SYMBOL = /^[A-Z0-9][A-Z0-9&._-]{0,19}$/;   // the engine's own pattern for a stock code, after trimming and upper-casing
  function symbolOf(t) { var s = typeof t === "string" ? t.trim().toUpperCase() : ""; return SYMBOL.test(s) ? s : null; }

  function create(Api) {
    return Object.freeze({
      state: function () { return Api.practiceGet("/api/state"); },
      size: function (ticker) { var s = symbolOf(ticker); return s === null ? U.refuse() : Api.practiceGet("/api/size?ticker=" + U.enc(s)); },
      lookup: function (ticker) { var s = symbolOf(ticker); return s === null ? U.refuse() : Api.practiceGet("/api/lookup?ticker=" + U.enc(s)); },
      order: function (body) { return Api.practicePost("/api/order", body); },
      cancel: function (body) { return Api.practicePost("/api/order/cancel", body); },
      close: function (body) { return Api.practicePost("/api/close", body); },
      stop: function (body) { return Api.practicePost("/api/stop", body); },
      sellPreview: function (body) { return Api.practicePost("/api/practice/sell-preview", body); },
      sell: function (body) { return Api.practicePost("/api/practice/sell", body); },
      copyGroww: function (body) { return Api.practicePost("/api/practice/copy-groww", body); },
      resetToGroww: function (body) { return Api.practicePost("/api/practice/reset-to-groww", body); },
      reset: function (body) { return Api.practicePost("/api/reset", body); }
    });
  }

  var api = create(link("Api", "./api-client.js"));
  publish("PracticeService", Object.freeze({state: api.state, size: api.size, lookup: api.lookup, order: api.order, cancel: api.cancel, close: api.close, stop: api.stop,
    sellPreview: api.sellPreview, sell: api.sell, copyGroww: api.copyGroww, resetToGroww: api.resetToGroww, reset: api.reset, create: create}));
})();
