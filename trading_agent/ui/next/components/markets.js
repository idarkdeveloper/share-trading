// The three foreign markets whose stocks this dashboard shows for viewing only: United States, United Kingdom and Japan. A foreign stock is written with its market's
// ending ("AAPL.US", "VOD.L", "7203.T"); a code without one of the three is an Indian one. This is the shell's one rule for "foreign": it copies the engine's markets.py,
// and tests/test_next_components.py compares the two. Pure: no page, no address, no figure.
//   KEYS                 ["US", "UK", "JP"]
//   of(code)             "US", "UK" or "JP" when the code carries that market's ending with something before it, else null (an Indian stock, or not a text)
//   qualify(text, key)   what a person typed, trimmed and in capitals, with the picked market's ending added when it has none: ("aapl", "US") -> "AAPL.US"
//   info(key)            {market, suffix, name, exchange, currency} for one of the three, else null. The currency is the one its prices are usually in ("GBp" is pence);
//                        a figure is shown in the currency the engine sent with it, never in this one
//   NOTE                 the engine's own sentence that these stocks are for viewing only
//   VIEW_ONLY            the short sentence the forms show
//   CHOICES              the four buttons of the market picker, [key, words]; "IN" is India, the one chosen on every open, and is never sent
//   EMPTY_SEARCH         what an empty foreign search list says: the engine answers an empty list for a failed search too
//   rows(foreign)        the lines that say which market a stock is in, from {name, exchange, currency}: [{label, value}]
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var KEYS = Object.freeze(["US", "UK", "JP"]);
  var MARKETS = {
    US: {market: "US", suffix: ".US", name: "United States", exchange: "NYSE / Nasdaq", currency: "USD"},
    UK: {market: "UK", suffix: ".L", name: "United Kingdom", exchange: "LSE", currency: "GBp"},
    JP: {market: "JP", suffix: ".T", name: "Japan", exchange: "TSE", currency: "JPY"}
  };
  var NOTE = "US, UK and Japan stocks are for viewing only: no orders, practice or real.";
  var VIEW_ONLY = "View only: no orders for US, UK or Japan stocks.";

  var CHOICES = Object.freeze([Object.freeze(["IN", "India"]), Object.freeze(["US", "US"]), Object.freeze(["UK", "UK"]), Object.freeze(["JP", "Japan"])]);
  var EMPTY_SEARCH = "No match, or the search could not be reached. You can still look up the code.";

  function code(v) { return typeof v === "string" ? v.trim().toUpperCase() : ""; }
  function info(key) { return KEYS.indexOf(key) >= 0 ? Object.assign({}, MARKETS[key]) : null; }
  function of(v) {
    var c = code(v);
    return KEYS.filter(function (k) { var s = MARKETS[k].suffix; return c.length > s.length && c.slice(-s.length) === s; })[0] || null;
  }
  function qualify(text, key) {
    var c = code(text), m = info(code(key));
    return c === "" || m === null || c.indexOf(".") >= 0 ? c : c + m.suffix;   // (a code that is foreign already has its dot)
  }
  function rows(f) { return [{label: "Market", value: f.name}, {label: "Exchange", value: f.exchange}, {label: "Prices in", value: f.currency === "GBp" ? "GBp (pence)" : f.currency}]; }

  publish("Markets", Object.freeze({KEYS: KEYS, of: of, qualify: qualify, info: info, NOTE: NOTE, VIEW_ONLY: VIEW_ONLY, CHOICES: CHOICES, EMPTY_SEARCH: EMPTY_SEARCH, rows: rows}));
})();
