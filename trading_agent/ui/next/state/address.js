// Filters and choices that live in the address, never in browser storage: "#deals?side=Sell&view=all". parse reads one,
// build writes one, replace swaps the address without a page change (history.replaceState fires no hashchange).
// Keys are 1 to 12 lower-case letters, at most 8 pairs, values at most 80 characters; anything else is dropped, never kept.
// A value is only ever a string and is encoded on the way out, so markup in it stays text. Pure: no window, no storage.
(function () {
  "use strict";
  var KEY = /^[a-z]{1,12}$/, PAGE = /^[a-z]{1,20}$/, MAX_PAIRS = 8, MAX_VALUE = 80;

  function enc(s) { return encodeURIComponent(s).replace(/[!'()*~]/g, function (c) { return "%" + c.charCodeAt(0).toString(16).toUpperCase(); }); }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  function parse(hash) {
    var out = {page: "", params: {}};
    if (typeof hash !== "string" || hash.charAt(0) !== "#") return out;
    var body = hash.slice(1), q = body.indexOf("?");
    out.page = q >= 0 ? body.slice(0, q) : body;
    if (q < 0) return out;
    var pairs = body.slice(q + 1).split("&"), count = 0;
    for (var i = 0; i < pairs.length && count < MAX_PAIRS; i++) {
      var p = pairs[i], eq = p.indexOf("="), k, v;
      if (eq < 0) continue;
      try { k = decodeURIComponent(p.slice(0, eq)); v = decodeURIComponent(p.slice(eq + 1)); } catch (e) { continue; }
      if (!KEY.test(k) || v === "" || Array.from(v).length > MAX_VALUE || has(out.params, k)) continue;
      out.params[k] = v; count++;
    }
    return out;
  }

  function build(page, params) {
    var base = "#" + (typeof page === "string" && PAGE.test(page) ? page : "overview");
    if (params === null || typeof params !== "object" || Array.isArray(params)) return base;
    var keys = Object.keys(params).filter(function (k) {
      var v = params[k];
      return KEY.test(k) && typeof v === "string" && v !== "" && Array.from(v).length <= MAX_VALUE;
    }).sort().slice(0, MAX_PAIRS);
    return keys.length === 0 ? base : base + "?" + keys.map(function (k) { return k + "=" + enc(params[k]); }).join("&");
  }

  function replace(page, params, history) {
    if (history === null || typeof history !== "object" || typeof history.replaceState !== "function") return false;
    history.replaceState(null, "", build(page, params));
    return true;
  }

  var api = {parse: parse, build: build, replace: replace};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.Address = api; }
})();
