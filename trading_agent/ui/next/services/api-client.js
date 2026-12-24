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
// The practice account (stage 9b) has a fourth frozen list, apart from the other three: nine exact addresses, for the practice order, its cancel, close and stop, the four practice-only
// calls and the practice reset. They are only ever sent under the practice prefix, one constant below that practicePost() and practiceGet() put in front of the path themselves, so
// neither can reach a Live address and no caller can name the prefix: a path that already carries it is refused, like any other near miss. practiceGet() reads an "/api/" path from
// the practice side under the same prefix. post(), settingsPost() and replayPost() refuse the nine, with one exception: the reset is on the settings list too, and settingsPost()
// sends that one to the Live address only, as before. get() still refuses the practice prefix. Only the practice service asks for the two practice methods.
// The recommendations list (stage 9b, part 2) has a fifth frozen list, apart from the other four: two exact addresses, the hiding of one recommendation and its undo. researchPost()
// sends them to the Live address only (the list is one file, shared by both sides, so there is one address for it) and takes one body and no other: an object whose only key is
// "index", a whole number from 0 up. What is written is built here from that number, never the caller's own object. post(), settingsPost(), practicePost() and replayPost() refuse
// the two, and researchPost() refuses every address of theirs. Only the research service asks for it.
// The question box (stage 9b, part 3) has a sixth frozen list, apart from the other five: one exact address, the engine's read-only question route. askPost() takes no address at
// all, so it can form no other: it sends to that one entry, on the Live side or, when it is told practice === true, under the practice prefix (the prefix's third and last use). It
// takes three values and no object: the sentence (a text of 1 to 300 characters once trimmed, counted as the engine counts them), the stock the question is about (left out, or a
// code in the question route's own pattern, exactly as given) and which side (exactly true or exactly false). What is written is built here from those values. Every other sending
// method refuses that address on either side, because it is in no list of theirs (a plain read of it is a GET, which the engine does not have: it answers "not found"). Only the
// question service asks for it.
// The research tools (stage 9c) have a seventh frozen list, apart from the other six: four exact addresses, each of which starts one run in the background. A run reads public prices and
// lists and replaces that tool's last result; it places nothing. toolPost() sends them to the Live address only, and what is written is built here from checked values: each address has
// its own exact keys and limits, and a body with a key too many, a key missing or a value outside its limits sends nothing. Only the strategy service asks for it.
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

  // Practice (stage 9b): its own frozen list, apart from the other three. A practice change goes only to one of these nine exact paths (exact match: no trimming, no case
  // change, no decoding, no query), and only under the practice prefix: the one constant below, joined on by the two practice methods and by nothing else in this file.
  var PRACTICE_BASE = "/demo";
  var PRACTICE_POSTS = Object.freeze([
    "/api/order",
    "/api/order/cancel",
    "/api/close",
    "/api/stop",
    "/api/practice/sell-preview",
    "/api/practice/sell",
    "/api/practice/copy-groww",
    "/api/practice/reset-to-groww",
    "/api/reset"
  ]);

  function fail(status, message) { return {status: status, message: message}; }

  // Research (stage 9b, part 2): its own frozen list, apart from the other four. A change to the recommendations list goes only to one of these two exact paths (exact match: no
  // trimming, no case change, no decoding, no query), always on the Live side: nothing is put in front of the path.
  var RESEARCH_POSTS = Object.freeze([
    "/api/dismiss",
    "/api/restore"
  ]);

  // Ask (stage 9b, part 3): its own frozen list, apart from the other five. One exact path, the engine's question route: it reads, opens pages and places nothing. It is sent to
  // the Live side as it is, or under the practice prefix when the caller says practice === true, and by askPost() alone, which takes no path from its caller.
  var ASK_POSTS = Object.freeze([
    "/api/ask"
  ]);
  var MAX_ASK = 300;
  var ASK_TICKER = /^[A-Z0-9&\-][A-Z0-9&.\-]{0,19}$/;   // the question route's own check of a stock code (nse.py check_ticker): no trimming and no upper-casing is done here
  var ASK_REFUSED = "The question must be 1 to 300 characters of text, about no stock or one valid stock code, for the Live or the practice side.";

  // The research tools (stage 9c): its own frozen list, apart from the other six. A run starts only at one of these four exact paths (exact match: no trimming, no case change, no
  // decoding, no query), always on the Live side: nothing is put in front of the path.
  var TOOL_POSTS = Object.freeze([
    "/api/screen",
    "/api/factor-backtest",
    "/api/signal-lab",
    "/api/backtest"
  ]);
  var TOOL_LISTS = ["NIFTY50", "NIFTY100", "NIFTY200", "NIFTY500", "NIFTYMIDCAP150", "NIFTYSMALLCAP250"];
  var TOOL_REFUSED = "The choices for this run are not ones the dashboard may send.";

  function okPath(p) { return typeof p === "string" && SAFE.test(p) && !BAD.test(p); }
  function okPost(p) { return typeof p === "string" && POST_PATHS.indexOf(p) >= 0; }
  // a plain object: its prototype is Object's own or none, and it has no toJSON of its own (so what is written is what the caller holds)
  function plainBody(b) {
    if (b === null || typeof b !== "object" || Array.isArray(b)) return false;
    var proto = Object.getPrototypeOf(b);
    return (proto === Object.prototype || proto === null) && !Object.prototype.hasOwnProperty.call(b, "toJSON");
  }
  function okSettingsPost(p) { return typeof p === "string" && SETTINGS_POSTS.indexOf(p) >= 0; }
  function okPracticePost(p) { return typeof p === "string" && PRACTICE_POSTS.indexOf(p) >= 0; }
  function okResearchPost(p) { return typeof p === "string" && RESEARCH_POSTS.indexOf(p) >= 0; }
  // The one body a research change takes: a plain object whose only own key (of any kind) is "index", holding a whole number from 0 up. Returns that number, read once, or null.
  function indexOfBody(b) {
    if (!plainBody(b)) return null;
    var keys = Reflect.ownKeys(b);
    if (keys.length !== 1 || keys[0] !== "index") return null;
    var i = b.index;
    return typeof i === "number" && Number.isSafeInteger(i) && i >= 0 ? i : null;
  }
  // The one body a question takes, written here from the caller's values: {"text"} or {"text", "ticker"}. The text is trimmed and must then hold 1 to 300 characters, counted
  // as the engine counts them (one for each code point); the ticker is absent (undefined or null) or a text in the question route's pattern, exactly as given. Returns the JSON
  // text to send, or null.
  function askBody(text, ticker) {
    if (typeof text !== "string") return null;
    var t = text.trim(), n = Array.from(t).length;
    if (n < 1 || n > MAX_ASK) return null;
    if (ticker === undefined || ticker === null) return JSON.stringify({text: t});
    if (typeof ticker !== "string" || !ASK_TICKER.test(ticker)) return null;
    return JSON.stringify({text: t, ticker: ticker});
  }
  function okToolPost(p) { return typeof p === "string" && TOOL_POSTS.indexOf(p) >= 0; }
  function wholeIn(v, lo, hi) { return typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi; }
  // "5,20,60": one to five whole numbers of days, each 1 to 250 and higher than the one before it, with no space and no leading zero
  function okHorizons(v) {
    if (typeof v !== "string" || !/^[1-9][0-9]{0,2}(,[1-9][0-9]{0,2}){0,4}$/.test(v)) return false;
    return v.split(",").map(Number).every(function (n, i, all) { return n <= 250 && (i === 0 || n > all[i - 1]); });
  }
  // What each tool takes, in the order it is written: exactly these keys, each with its own check.
  var TOOL_FIELDS = [
    {universe: function (v) { return TOOL_LISTS.indexOf(v) >= 0; }, top: function (v) { return wholeIn(v, 5, 100); }, quality: function (v) { return v === true || v === false; }, value: function (v) { return v === true || v === false; }},
    {universe: function (v) { return TOOL_LISTS.indexOf(v) >= 0; }, years: function (v) { return [2, 4, 5, 9].indexOf(v) >= 0; }, top: function (v) { return wholeIn(v, 3, 50); }},
    {universe: function (v) { return TOOL_LISTS.indexOf(v) >= 0; }, years: function (v) { return [3, 5, 9].indexOf(v) >= 0; }, horizons: okHorizons},
    {investor: function (v) { return typeof v === "string" && v === v.trim() && v.length >= 1 && v.length <= 80 && !/[\u0000-\u001f\u007f]/.test(v); }, days: function (v) { return wholeIn(v, 30, 1500); }, horizons: okHorizons,
      cost_bps: function (v) { return typeof v === "number" && isFinite(v) && v >= 0 && v <= 500; }}
  ];
  // The JSON text of a run, written here key by key from values read once, or null when the body is not exactly what that tool takes.
  function toolBody(path, b) {
    if (!plainBody(b)) return null;
    var fields = TOOL_FIELDS[TOOL_POSTS.indexOf(path)], names = Object.keys(fields), out = {};
    if (Reflect.ownKeys(b).length !== names.length) return null;
    for (var i = 0; i < names.length; i++) {
      if (!Object.prototype.hasOwnProperty.call(b, names[i])) return null;
      var v = b[names[i]];
      if (!fields[names[i]](v)) return null;
      out[names[i]] = v;
    }
    return JSON.stringify(out);
  }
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

  // The three flags the engine may send beside a practice refusal, copied onto the failure only when they have exactly the safe type: filter_warning and needs_confirm when they are
  // the JSON value true (never a truthy text or number), copied_on when it is a short non-empty text (cut to MAX_DAY characters). Nothing else of the answer is carried.
  var MAX_DAY = 40;
  function practiceFlags(failure, text) {
    try {
      var j = JSON.parse(text);
      if (j === null || typeof j !== "object" || Array.isArray(j)) return;
      if (j.filter_warning === true) failure.filter_warning = true;
      if (j.needs_confirm === true) failure.needs_confirm = true;
      if (typeof j.copied_on === "string" && j.copied_on.trim() !== "") failure.copied_on = j.copied_on.slice(0, MAX_DAY);
    } catch (e) { /* not JSON: no flags */ }
  }

  function create(opts) {
    opts = opts && typeof opts === "object" ? opts : {};
    var timeoutMs = typeof opts.timeoutMs === "number" && opts.timeoutMs > 0 ? opts.timeoutMs : TIMEOUT_MS;

    function send(path, init) {
      if (!okPath(path)) return Promise.reject(fail(0, REFUSED));
      return sendChecked(path, init);
    }
    // the same request for every kind of address; the caller has already checked the path against its own rule
    function sendChecked(path, init, withWord, withFlags) {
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
          if (withFlags) practiceFlags(failure, r.text);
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
      // a practice change: one of the nine exact paths, a plain-object body, sent under the practice prefix and nowhere else. A refusal made here, before anything is sent, says
      // notSent: true (the page words "Nothing was sent" from that flag alone); no failure of a request that left carries it. A refusal by the engine is {status, message} and, when
      // the engine sent them, the three practice flags (filter_warning: true, needs_confirm: true, copied_on: a short text): see practiceFlags. No other method carries them.
      practicePost: function (path, body) {
        if (!okPracticePost(path) || !okPath(path)) return Promise.reject({status: 0, message: REFUSED, notSent: true});
        if (!plainBody(body)) return Promise.reject({status: 0, message: "The request body must be an object.", notSent: true});
        var text;
        try { text = JSON.stringify(body); } catch (e) { return Promise.reject({status: 0, message: "The request body could not be written.", notSent: true}); }
        return sendChecked(PRACTICE_BASE + path, {method: "POST", headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: text}, false, true);
      },
      // a research change: one of the two exact paths, sent to the Live address as it is, with the one body {"index": <a whole number from 0 up>} written here from the number
      // the caller gave. A refusal made here, before anything is sent, says notSent: true; no failure of a request that left carries it.
      researchPost: function (path, body) {
        if (!okResearchPost(path) || !okPath(path)) return Promise.reject({status: 0, message: REFUSED, notSent: true});
        var index = indexOfBody(body);
        if (index === null) return Promise.reject({status: 0, message: "The request body must be one whole-number index.", notSent: true});
        return sendChecked(path, {method: "POST", headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: JSON.stringify({index: index})});
      },
      // a question: the one address of the Ask list, on the Live side (practice === false) or under the practice prefix (practice === true), with the body written by the function above. No
      // address and no object is taken from the caller. A refusal made here, before anything is sent, says notSent: true; no failure of a request that left carries it.
      askPost: function (text, ticker, practice) {
        var body = askBody(text, ticker);
        if (body === null || (practice !== true && practice !== false)) return Promise.reject({status: 0, message: ASK_REFUSED, notSent: true});
        if (practice === true) return sendChecked(PRACTICE_BASE + ASK_POSTS[0], {method: "POST", headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: body});
        return sendChecked(ASK_POSTS[0], {method: "POST", headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: body});
      },
      // the start of one research run: one of the four exact paths, sent to the Live address as it is, with the body written by the function above. A refusal made here, before anything is
      // sent, says notSent: true; no failure of a request that left carries it. (The engine answers a run it would not start with an ordinary 202 whose job says ok: false.)
      toolPost: function (path, body) {
        if (!okToolPost(path) || !okPath(path)) return Promise.reject({status: 0, message: REFUSED, notSent: true});
        var text = toolBody(path, body);
        if (text === null) return Promise.reject({status: 0, message: TOOL_REFUSED, notSent: true});
        return sendChecked(path, {method: "POST", headers: {"Content-Type": "application/json", "Accept": "application/json"}, body: text});
      },
      // a practice read: any "/api/" path the plain read would take, read from the practice side
      practiceGet: function (path) {
        if (!okPath(path)) return Promise.reject(fail(0, REFUSED));
        return sendChecked(PRACTICE_BASE + path, {method: "GET", headers: {"Accept": "application/json"}});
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
  var api = Object.freeze({get: base.get, post: base.post, replayGet: base.replayGet, replayPost: base.replayPost, settingsPost: base.settingsPost, practicePost: base.practicePost, practiceGet: base.practiceGet, researchPost: base.researchPost, askPost: base.askPost, toolPost: base.toolPost, create: create, TIMEOUT_MS: TIMEOUT_MS});
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.Api = api; }
})();
