// The only way the shell talks to the engine: same-origin /api/ paths, JSON in and out, one 15-second limit per request.
// A path must be a string that starts with "/api/" and holds only plain path characters, so no other host, scheme, folder or
// encoded dot-segment can be reached. A failure always rejects with {status, message}: status 0 means no answer came at all.
// A POST goes only to one of six exact paths, the frozen list below (the stop switch, the two Groww calls, the three approval
// calls). The match is exact: no trimming, no case change, no decoding, so a longer path, a slash on the end, a query, a full
// URL or an encoded spelling is refused and nothing is sent. The list cannot be changed or reached from outside this file.
// Nothing is kept in the browser (no storage, no cookies are written here).
(function () {
  "use strict";
  var TIMEOUT_MS = 15000, MAX_MESSAGE = 300;
  var SAFE = /^\/api\/[A-Za-z0-9_\-\/.?=&%,]+$/;   // letters, digits and a few path/query marks; no space, control, "\", "#", ":" or "@"
  var BAD = /\/\/|\.\.|%2e|%2f|%5c|%00/i;   // "//", "..", an encoded dot, slash, backslash or NUL

  var POST_PATHS = Object.freeze([
    "/api/kill-switch",
    "/api/groww/refresh",
    "/api/groww-report",
    "/api/approvals/review",
    "/api/approvals/approve",
    "/api/approvals/reject"
  ]);
  var REFUSED = "That address is not one the dashboard may call.";

  function fail(status, message) { return {status: status, message: message}; }

  function okPath(p) { return typeof p === "string" && SAFE.test(p) && !BAD.test(p); }
  function okPost(p) { return typeof p === "string" && POST_PATHS.indexOf(p) >= 0; }

  // The server's own words from its JSON {"error": "..."} when it sent some, else a plain sentence. Never "undefined" or markup.
  function messageOf(text, status) {
    var fallback = "The engine answered with an error (" + status + ").";
    try {
      var j = JSON.parse(text);
      if (j !== null && typeof j === "object" && !Array.isArray(j) && typeof j.error === "string" && j.error.trim() !== "") return j.error.slice(0, MAX_MESSAGE);
    } catch (e) { /* not JSON */ }
    return fallback;
  }

  function create(opts) {
    opts = opts && typeof opts === "object" ? opts : {};
    var timeoutMs = typeof opts.timeoutMs === "number" && opts.timeoutMs > 0 ? opts.timeoutMs : TIMEOUT_MS;

    function send(path, init) {
      if (!okPath(path)) return Promise.reject(fail(0, REFUSED));
      var f = "fetch" in opts ? opts.fetch : typeof fetch === "function" ? fetch : undefined;
      if (typeof f !== "function") return Promise.reject(fail(0, "This browser cannot reach the engine."));
      var ctl = typeof AbortController === "function" ? new AbortController() : null, timedOut = false, timer = null;
      init.credentials = "same-origin";
      init.redirect = "error";
      init.cache = "no-store";
      if (ctl) init.signal = ctl.signal;
      var limit = new Promise(function (_, reject) {
        timer = setTimeout(function () { timedOut = true; if (ctl) ctl.abort(); reject(fail(0, "The engine did not answer in time.")); }, timeoutMs);
      });
      var request = new Promise(function (resolve) { resolve(f(path, init)); }).then(function (res) {
        if (!res || typeof res.text !== "function") throw fail(0, "The engine's answer could not be read.");
        var status = typeof res.status === "number" ? res.status : 0;
        return Promise.resolve(res.text()).then(function (text) { return {ok: res.ok === true, status: status, text: typeof text === "string" ? text : ""}; },
          function () { return {ok: res.ok === true, status: status, text: ""}; });
      }).then(function (r) {
        if (!r.ok) throw fail(r.status, messageOf(r.text, r.status));
        try { return JSON.parse(r.text); } catch (e) { throw fail(r.status, "The engine's answer could not be read."); }
      }).catch(function (e) {
        if (e && typeof e === "object" && typeof e.status === "number" && typeof e.message === "string") throw e;   // already {status, message}
        throw fail(0, timedOut ? "The engine did not answer in time." : "Could not reach the engine.");
      });
      return Promise.race([request, limit]).then(function (v) { clearTimeout(timer); return v; }, function (e) { clearTimeout(timer); throw e; });
    }

    return Object.freeze({
      get: function (path) { return send(path, {method: "GET", headers: {"Accept": "application/json"}}); },
      post: function (path, body) {
        if (!okPost(path)) return Promise.reject(fail(0, REFUSED));
        if (body === null || typeof body !== "object" || Array.isArray(body)) return Promise.reject(fail(0, "The request body must be an object."));
        var text;
        try { text = JSON.stringify(body); } catch (e) { return Promise.reject(fail(0, "The request body could not be written.")); }
        return send(path, {method: "POST", headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: text});
      }
    });
  }

  var base = create();
  var api = Object.freeze({get: base.get, post: base.post, create: create, TIMEOUT_MS: TIMEOUT_MS});
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.Api = api; }
})();
