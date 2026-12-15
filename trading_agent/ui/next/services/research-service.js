// The AI research page's reads: the track record, the stock look-up and the stock page. GET only, one call each, no retry, no
// cache, no arithmetic. Every argument is checked against the engine's own limits first; a bad one is refused and nothing is
// sent. create(Api) is for tests; the default instance uses IDEV.Api.
(function () {
  "use strict";
  var GENERIC = "Could not load this.";
  var TICKER = /^[A-Z0-9&.^=-]{1,25}$/;
  var RANGES = {"1M": true, "6M": true, "1Y": true};
  var MAX_TEXT = 80;
  var CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

  function refuse() { return Promise.reject({status: 0, message: GENERIC}); }
  function enc(s) { return encodeURIComponent(s).replace(/[!'()*~]/g, function (c) { return "%" + c.charCodeAt(0).toString(16).toUpperCase(); }); }
  function tickerOf(t) { if (typeof t !== "string") return null; var u = t.trim().toUpperCase(); return TICKER.test(u) ? u : null; }
  // 1 to 80 characters after trimming, none of them a control character
  function textOf(q) {
    if (typeof q !== "string") return null;
    var t = q.trim(), len = Array.from(t).length;
    return len >= 1 && len <= MAX_TEXT && !CONTROL.test(t) ? t : null;
  }

  function create(Api) {
    function withTicker(t, build) { var s = tickerOf(t); return s === null ? refuse() : Api.get(build(enc(s))); }
    return {
      scorecard: function () { return Api.get("/api/scorecard"); },
      search: function (q) { var t = textOf(q); return t === null ? refuse() : Api.get("/api/search?q=" + enc(t)); },
      lookup: function (text) { var t = textOf(text); return t === null ? refuse() : Api.get("/api/lookup?ticker=" + enc(t)); },
      stock: function (t) { return withTicker(t, function (e) { return "/api/stock?ticker=" + e + "&exchange=NSE"; }); },
      candles: function (t, range) {
        if (typeof range !== "string" || RANGES[range] !== true) return refuse();
        return withTicker(t, function (e) { return "/api/candles?ticker=" + e + "&range=" + range; });
      },
      news: function (t) { return withTicker(t, function (e) { return "/api/news?ticker=" + e; }); },
      announcements: function (t) { return withTicker(t, function (e) { return "/api/announcements?ticker=" + e + "&exchange=NSE"; }); }
    };
  }

  var node = typeof module !== "undefined" && module.exports;
  var api = create(node ? require("./api-client.js") : (typeof window !== "undefined" && window.IDEV ? window.IDEV.Api : undefined));
  api.create = create;
  if (node) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ResearchService = api; }
})();
