// Filters and choices that live in the address, never in browser storage: "#deals?side=Sell&view=all". parse reads one,
// build writes one, replace swaps the address without a page change (history.replaceState fires no hashchange).
// Keys are 1 to 12 lower-case letters, at most 8 pairs, values at most 80 characters; anything else is dropped, never kept.
// A value is only ever a string and is encoded on the way out, so markup in it stays text. A page name must be 1 to 20 lower-case
// letters in both directions: parse and build both turn an unknown page into "overview" (text that is not an address at all, with
// no leading "#", still parses to page ""), and a pair whose value cannot be encoded (a lone surrogate) is dropped by build, never thrown. Pure: no window, no storage.
// keep(params) is the shell's alone: the pairs it names (the account shown, "account=practice") are added by replace to whatever a page writes, so a page that rewrites its own
// filters never drops the shell's choice from the address. They are held in this script's memory only, set again from the address at every page change, and never by build
// (a link says only what its page wrote). keep(null) clears them. A page that names the same key itself wins.
(function () {
  "use strict";
  var KEY = /^[a-z]{1,12}$/, PAGE = /^[a-z]{1,20}$/, MAX_PAIRS = 8, MAX_VALUE = 80;

  function enc(s) { return encodeURIComponent(s).replace(/[!'()*~]/g, function (c) { return "%" + c.charCodeAt(0).toString(16).toUpperCase(); }); }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  function parse(hash) {
    var out = {page: "", params: {}};
    if (typeof hash !== "string" || hash.charAt(0) !== "#") return out;
    var body = hash.slice(1), q = body.indexOf("?");
    var page = q >= 0 ? body.slice(0, q) : body;
    out.page = PAGE.test(page) ? page : "overview";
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
    var pairs = [];
    Object.keys(params).filter(function (k) {
      var v = params[k];
      return KEY.test(k) && typeof v === "string" && v !== "" && Array.from(v).length <= MAX_VALUE;
    }).sort().forEach(function (k) {
      try { pairs.push(k + "=" + enc(params[k])); } catch (e) { /* a lone surrogate cannot be encoded: drop the pair */ }
    });
    return pairs.length === 0 ? base : base + "?" + pairs.slice(0, MAX_PAIRS).join("&");
  }

  function plain(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  var kept = {};
  function keep(params) {
    kept = {};
    if (plain(params)) Object.keys(params).forEach(function (k) {
      var v = params[k];
      if (KEY.test(k) && typeof v === "string" && v !== "" && Array.from(v).length <= MAX_VALUE) kept[k] = v;
    });
    return Object.keys(kept).length;
  }

  function replace(page, params, history) {
    if (history === null || typeof history !== "object" || typeof history.replaceState !== "function") return false;
    var all = params, extra = Object.keys(kept);
    if (extra.length > 0) {
      all = {};
      extra.forEach(function (k) { all[k] = kept[k]; });
      if (plain(params)) Object.keys(params).forEach(function (k) { all[k] = params[k]; });
    }
    history.replaceState(null, "", build(page, all));
    return true;
  }

  var api = {parse: parse, build: build, replace: replace, keep: keep};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.Address = api; }
})();
