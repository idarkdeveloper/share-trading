// The only way the shell talks to the engine: same-origin /api/ paths, JSON in and out, one 15-second limit per request.
// A path must be a string that starts with "/api/" and holds only plain path characters, so no other host, scheme, folder or
// encoded dot-segment can be reached. A failure always rejects with {status, message}: status 0 means no answer came at all.
// A POST goes only to one of six exact paths, the frozen list below (the stop switch, the two Groww calls, the three approval
// calls). The match is exact: no trimming, no case change, no decoding, so a longer path, a slash on the end, a query, a full
// URL or an encoded spelling is refused and nothing is sent. The list cannot be changed or reached from outside this file.
// Replay (stage 8) has its own, separate rules, beside the six and not in them. A replay change goes only to the one start address or to
// "/replay/api/trial/<slug>/<action>" where the slug follows the engine's own slug rule and the action is one word of the second frozen list
// below (replayPost); a replay read goes only to the exact read patterns (replayGet). The match is exact there too: nothing is trimmed,
// lower-cased or decoded, so a longer path, a slash on the end, a query on a change, a full URL or an encoded spelling sends nothing.
// post() and get() still refuse every replay address, because they accept "/api/" paths and the six only.
// Settings (stage 9) has a third frozen list, apart from both: a change to a setting goes only to one of seven exact addresses (settingsPost), the match is exact there
// too, and only the settings service asks for it. post(), replayPost() and replayGet() refuse all seven, because none is in the six or the replay words.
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

  // Replay (stage 8): its own frozen list, apart from the six. A replay change goes only to "/replay/api/trials" or to
  // "/replay/api/trial/<slug>/<action>" with the engine's slug rule (replay/web.py _SLUG) and one of these actions. Exact match only.
  var REPLAY_CREATE = "/replay/api/trials";
  var REPLAY_ACTIONS = Object.freeze(["step", "order", "auto-stop", "end", "ask", "tool"]);
  var REPLAY_SLUG = /^[a-z0-9-]{1,40}$/;
  var REPLAY_TRIAL = "/replay/api/trial/";
  var REPLAY_READ = /^\/replay\/api\/(?:meta|trials|job\/[1-9][0-9]{0,8}|trial\/[a-z0-9-]{1,40}(?:\/(?:lookup|news|deals|deals-summary|size|cost|tools))?)(?:\?[A-Za-z0-9_\-.=&%,]*)?$/;

  // Settings (stage 9): its own frozen list, apart from the six and from Replay's. A settings change goes only to one of these
  // seven exact paths (exact match: no trimming, no case change, no decoding, no query). Only services/settings-service.js calls it.
  var SETTINGS_POSTS = Object.freeze([
    "/api/settings",
    "/api/approvals/enable",
    "/api/approvals/budget",
    "/api/approvals/max-order",
    "/api/integration/run",
    "/api/digest/preview",
    "/api/reset"
  ]);

  function fail(status, message) { return {status: status, message: message}; }

  function okPath(p) { return typeof p === "string" && SAFE.test(p) && !BAD.test(p); }
  function okPost(p) { return typeof p === "string" && POST_PATHS.indexOf(p) >= 0; }
  // a plain object: its prototype is Object's own or none, and it has no toJSON of its own (so what is written is what the caller holds)
  function plainBody(b) {
    if (b === null || typeof b !== "object" || Array.isArray(b)) return false;
    var proto = Object.getPrototypeOf(b);
    return (proto === Object.prototype || proto === null) && !Object.prototype.hasOwnProperty.call(b, "toJSON");
  }
  function okSettingsPost(p) { return typeof p === "string" && SETTINGS_POSTS.indexOf(p) >= 0; }
  function okReplayRead(p) { return typeof p === "string" && REPLAY_READ.test(p) && !BAD.test(p); }
  // the start address exactly, or the trial prefix, then a slug, one slash and a listed action, and nothing after it
  function okReplayPost(p) {
    if (typeof p !== "string") return false;
    if (p === REPLAY_CREATE) return true;
    if (p.indexOf(REPLAY_TRIAL) !== 0) return false;
    var parts = p.slice(REPLAY_TRIAL.length).split("/");
    return parts.length === 2 && REPLAY_SLUG.test(parts[0]) && REPLAY_ACTIONS.indexOf(parts[1]) >= 0;
  }

  // The word the engine says a save still needs, from its JSON {"needs_word": "..."}: exactly "REAL" or "OFF", else null (never another text).
  function needsWordOf(text) {
    try {
      var j = JSON.parse(text);
      if (j !== null && typeof j === "object" && !Array.isArray(j) && (j.needs_word === "REAL" || j.needs_word === "OFF")) return j.needs_word;
    } catch (e) { /* not JSON */ }
    return null;
  }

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
      return sendChecked(path, init);
    }
    // the same request for every kind of address; the caller has already checked the path against its own rule
    function sendChecked(path, init, withWord) {
      var f = "fetch" in opts ? opts.fetch : typeof fetch === "function" ? fetch : undefined;
      if (typeof f !== "function") return Promise.reject(withWord ? {status: 0, message: "This browser cannot reach the engine.", needsWord: null, notSent: true} : fail(0, "This browser cannot reach the engine."));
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
        if (!r.ok) {
          var failure = fail(r.status, messageOf(r.text, r.status));
          if (withWord) failure.needsWord = needsWordOf(r.text);
          throw failure;
        }
        try { return JSON.parse(r.text); } catch (e) { throw fail(r.status, "The engine's answer could not be read."); }
      }).catch(function (e) {
        var failed = e && typeof e === "object" && typeof e.status === "number" && typeof e.message === "string" ? e : fail(0, timedOut ? "The engine did not answer in time." : "Could not reach the engine.");
        if (withWord && !("needsWord" in failed)) failed.needsWord = null;
        throw failed;
      });
      return Promise.race([request, limit]).then(function (v) { clearTimeout(timer); return v; }, function (e) {
        clearTimeout(timer);
        if (withWord && e && typeof e === "object" && !("needsWord" in e)) e.needsWord = null;
        throw e;
      });
    }

    return Object.freeze({
      get: function (path) { return send(path, {method: "GET", headers: {"Accept": "application/json"}}); },
      post: function (path, body) {
        if (!okPost(path)) return Promise.reject(fail(0, REFUSED));
        if (body === null || typeof body !== "object" || Array.isArray(body)) return Promise.reject(fail(0, "The request body must be an object."));
        var text;
        try { text = JSON.stringify(body); } catch (e) { return Promise.reject(fail(0, "The request body could not be written.")); }
        return send(path, {method: "POST", headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: text});
      },
      // a settings change: one of the seven exact paths, a plain-object body; a failure is {status, message, needsWord} with needsWord "REAL", "OFF" or null.
      // A refusal made here, before anything is sent, also says notSent: true (the page words "Nothing was sent" from that flag alone, never from the words); no failure of a request that left carries it.
      settingsPost: function (path, body) {
        var refused = {status: 0, message: REFUSED, needsWord: null, notSent: true};
        if (!okSettingsPost(path) || !okPath(path)) return Promise.reject(refused);
        if (!plainBody(body)) return Promise.reject({status: 0, message: "The request body must be an object.", needsWord: null, notSent: true});
        var text;
        try { text = JSON.stringify(body); } catch (e) { return Promise.reject({status: 0, message: "The request body could not be written.", needsWord: null, notSent: true}); }
        return sendChecked(path, {method: "POST", headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: text}, true);
      },
      replayGet: function (path) {
        if (!okReplayRead(path)) return Promise.reject(fail(0, REFUSED));
        return sendChecked(path, {method: "GET", headers: {"Accept": "application/json"}});
      },
      replayPost: function (path, body) {
        if (!okReplayPost(path)) return Promise.reject(fail(0, REFUSED));
        if (body === null || typeof body !== "object" || Array.isArray(body)) return Promise.reject(fail(0, "The request body must be an object."));
        var text;
        try { text = JSON.stringify(body); } catch (e) { return Promise.reject(fail(0, "The request body could not be written.")); }
        return sendChecked(path, {method: "POST", headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: text});
      }
    });
  }

  var base = create();
  var api = Object.freeze({get: base.get, post: base.post, replayGet: base.replayGet, replayPost: base.replayPost, settingsPost: base.settingsPost, create: create, TIMEOUT_MS: TIMEOUT_MS});
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.Api = api; }
})();
