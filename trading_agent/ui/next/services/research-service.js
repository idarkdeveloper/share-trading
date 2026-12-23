// The AI research page's reads: the track record, the stock look-up and the stock page. GET only, one call each, no retry, no
// cache, no arithmetic. Every argument is checked against the engine's own limits first; a bad one is refused and nothing is
// sent. lookup() may reach the Groww login at the engine (ui.py ~1296: lookup -> resolve and the market data), so a page uses
// search() for type-ahead and calls lookup() only when the person submits. create(Api) is for tests; the default instance uses IDEV.Api.
// Stage 9b, part 2 adds the page's two sends and two more reads. dismiss() and restore() hide one recommendation and bring it back: each is one call of the client's research
// send with the body {index}, which the client sends to the Live address only and refuses unless the index is a whole number from 0 up (the list is one file, shared by Live and
// Practice). size() reads the suggested size of one stock on the Live account (with real orders on that is the real Groww account: a read, nothing is placed) and costs() the
// charges of one amount; a stock code outside the engine's pattern, or an amount that is not a positive finite number, is refused and nothing is asked. No retry, no cache.
// A scan of the shell's files (tests/test_next_shell.py and tests/next_shell_harness.js) holds the two sends to their exact form.
(function () {
  "use strict";
  var node = typeof module !== "undefined" && module.exports;
  var U = node ? require("./service-util.js") : window.IDEV.ServiceUtil, refuse = U.refuse, enc = U.enc;
  var TICKER = /^[A-Z0-9&.^=-]{1,25}$/;
  var RANGES = {"1M": true, "6M": true, "1Y": true};
  var MAX_TEXT = 80, SCORECARD_TIMEOUT_MS = 60000;
  var PATHY = /\.\.|[\/\\]/;
  var SYMBOL = /^[A-Z0-9][A-Z0-9&._-]{0,19}$/;   // the engine's own pattern for a stock code, after trimming and upper-casing (the practice service's rule)
  function symbolOf(t) { var s = typeof t === "string" ? t.trim().toUpperCase() : ""; return SYMBOL.test(s) ? s : null; }
  function amountOf(a) { return typeof a === "number" && isFinite(a) && a > 0 ? a : null; }
  // what Python's str.isprintable() refuses (the engine's check at ui.py ~3281, 3294, 3336): any other, format, surrogate, private-use
  // or unassigned character and any separator except the ordinary space U+0020. So NBSP, zero-width, soft hyphen and BOM are refused here.
  var UNPRINTABLE = /[\p{C}\p{Z}]/u;

  function tickerOf(t) { if (typeof t !== "string") return null; var u = t.trim().toUpperCase(); return !PATHY.test(u) && TICKER.test(u) ? u : null; }
  // 1 to 80 characters after trimming ordinary spaces, all printable as the engine counts it; "..", "/" and "\" are refused too.
  // The check is made on what was typed, before any trimming, so a leading or trailing NBSP or BOM is refused rather than dropped.
  function textOf(q) {
    if (typeof q !== "string" || UNPRINTABLE.test(q.replace(/ /g, ""))) return null;
    var t = q.replace(/^ +| +$/g, ""), len = Array.from(t).length;
    return len >= 1 && len <= MAX_TEXT && !PATHY.test(t) ? t : null;
  }

  function create(Api) {
    function withTicker(t, build) { var s = tickerOf(t); return s === null ? refuse() : Api.get(build(enc(s))); }
    return {
      // the scorecard reads a price history per ticker and can take far longer than the client's 15 seconds: it gets its own, longer limit (a client made
      // here, same rules, GET only); a test double without create() is used as it is
      scorecard: function () { return (typeof Api.create === "function" ? Api.create({timeoutMs: SCORECARD_TIMEOUT_MS}) : Api).get("/api/scorecard"); },
      search: function (q) { var t = textOf(q); return t === null ? refuse() : Api.get("/api/search?q=" + enc(t)); },
      lookup: function (text) { var t = textOf(text); return t === null ? refuse() : Api.get("/api/lookup?ticker=" + enc(t)); },
      // true when a stock code is one the services will send (the engine's own pattern, and the Deals service's shorter limit): a page asks before it opens a stock view
      validSymbol: function (t) { var s = tickerOf(t); return s !== null && s.length <= 20; },
      stock: function (t) { return withTicker(t, function (e) { return "/api/stock?ticker=" + e + "&exchange=NSE"; }); },
      candles: function (t, range) {
        if (typeof range !== "string" || RANGES[range] !== true) return refuse();
        return withTicker(t, function (e) { return "/api/candles?ticker=" + e + "&range=" + range; });
      },
      news: function (t) { return withTicker(t, function (e) { return "/api/news?ticker=" + e; }); },
      announcements: function (t) { return withTicker(t, function (e) { return "/api/announcements?ticker=" + e + "&exchange=NSE"; }); },
      dismiss: function (index) { return Api.researchPost("/api/dismiss", {index: index}); },
      restore: function (index) { return Api.researchPost("/api/restore", {index: index}); },
      size: function (ticker) { var s = symbolOf(ticker); return s === null ? refuse() : Api.get("/api/size?ticker=" + enc(s)); },
      costs: function (amount) { var a = amountOf(amount); return a === null ? refuse() : Api.get("/api/costs?amount=" + enc(String(a))); }
    };
  }

  var api = create(node ? require("./api-client.js") : (typeof window !== "undefined" && window.IDEV ? window.IDEV.Api : undefined));
  api.create = create;
  if (node) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ResearchService = api; }
})();
