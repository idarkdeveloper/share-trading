// Runs a page's data calls together and hands back one answer per part, so one failing call cannot take the page down and an
// answer that arrives late cannot draw. load() never rejects. It resolves null at once when cancel() is called (the owner left the
// page) or when a newer load() starts (a newer refresh wins), and a part that never settles cannot hold that up. Results hold only
// {ok, data} or {ok, status, message}: never an exception object or a stack.
(function () {
  "use strict";
  var GENERIC = "Could not load this.", MAX_MESSAGE = 200;

  function failure(e) {
    try {
      var hasStatus = e !== null && typeof e === "object" && typeof e.status === "number" && isFinite(e.status);
      var message = hasStatus && typeof e.message === "string" && e.message.trim() !== "" ? e.message.slice(0, MAX_MESSAGE) : GENERIC;
      return {ok: false, status: hasStatus ? e.status : 0, message: message};
    } catch (err) { return {ok: false, status: 0, message: GENERIC}; }   // a getter that throws, a revoked proxy
  }

  function put(obj, key, value) { Object.defineProperty(obj, key, {value: value, enumerable: true, writable: true, configurable: true}); }

  function run(part) {
    var started;
    try { started = typeof part === "function" ? Promise.resolve(part()) : Promise.reject(null); } catch (e) { started = Promise.reject(null); }
    return started.then(function (data) { return {ok: true, data: data}; }, failure);
  }

  function create() {
    var current = null;   // the one load that may still answer: {settle}

    function drop() {
      var old = current;
      current = null;
      if (old) old.settle(null);
    }

    return {
      load: function (parts) {
        drop();
        var names = parts !== null && typeof parts === "object" ? Object.keys(parts) : [];
        return new Promise(function (resolve) {
          var mine = {settle: resolve};
          current = mine;
          var out = {}, left = names.length;
          function finish() { if (current === mine) { current = null; resolve(out); } }
          if (left === 0) { finish(); return; }
          names.forEach(function (name) {
            run(parts[name]).then(function (r) {
              if (current !== mine) return;
              put(out, name, r);
              left -= 1;
              if (left === 0) finish();
            });
          });
        });
      },
      cancel: drop
    };
  }

  var api = {create: create};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.Loader = api; }
})();
