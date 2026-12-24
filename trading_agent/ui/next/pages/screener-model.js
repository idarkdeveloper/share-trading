// The Screener's view model (stage 8b). Pure: it picks, filters, sorts, counts and formats; it never adds, subtracts, averages or derives a figure the engine
// supplies. Every figure shown is a field of the engine's row, in its own unit, passed through the formatters here or in Format. A missing or non-finite value reads
// Not available (never 0, NaN, null or a blank). Engine text (names, industries, investor names, flags, error words, the market note) is kept as given: every render
// escapes it. No DOM, no clock of its own (a time is shown with the 'now' it is given), no storage, no network.
//   COLUMNS                          the table's columns (frozen): key, label, short, type, dec, tone, tip, def, india, tv. No TradingView Summary: it is never produced.
//   pctPoints(v, {signed, dec})      the engine's percent number (1.5 means 1.5%) as "+1.50%" or "1.50%"; never Format.pct (that one expects a fraction)
//   cell(col, row, market, loaded)   {text, tone}; the momentum columns read "Not available until the whole list has loaded" unless 'loaded' is true
//   complete(answer)                 pending is exactly 0, the list itself is here, and the engine reported no error
//   head(answer, now, key)           {state, title, message, count, total, progress, notes, warning, fresh} for the line above the table
//   rows(answer, view)               {rows, matched, total, heldNote, sort}: the filtered, searched, sorted view rows (each with its 'cells', and the engine's 'values')
//   presets(answer, market)          the seven presets of today's page (two India only), with their counts once the whole list has loaded
//   columnsFor(answer, view)         the columns the table shows, in order
//   fromAddress(params) / toAddress(view) / addFilter(view, f) / forMarket(view, list)   the view kept in the page address, every part checked
//   needsPress(key, answer) / loadNote(key)   a list of 100 stocks or more loads only on a press
//   csv(view, answer, now)           {name, text} of the rows you see, or null while the list is empty or loading
//   drawer(row, answer, rows, index) the details of one row
// 'answer' is the engine's answer (or a Loader failure {ok: false, status, message}); 'now' is the page's clock in milliseconds.
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var F = link("Format", "../components/format.js");
  var Address = link("Address", "../state/address.js");
  var Svc = link("ScreenerService", "../services/screener-service.js");

  var NA = F.NA, MINUS = F.pct(-1).charAt(0), ERROR_TEXT = "Could not load this. Try again.";
  var WAITING = "Not available until the whole list has loaded";
  var UNREAD = "Could not be read";
  var MAX_FILTERS = 4, MAX_VALUE = 80, MAX_PCT = 1e9, STALE_DAYS = 4, BIG = 100;
  var FILTER_LIMIT = "At most " + MAX_FILTERS + " filters fit in the address";
  var BAD_FILTER = "Enter a number (or text) for this filter";
  var DUPLICATE_FILTER = "That filter is already added.";
  var TV_NOTE = "from TradingView, unofficial";

  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : null; }
  function freeze(o) { return Object.freeze(o); }

  // ---- columns -----------------------------------------------------------------------------------------------------------------------
  // type: stock | text | num | pct | bool. A pct value is the engine's percent number. def: shown by default; hide: a filter and drawer field only; india: India only;
  // tv: from TradingView (unofficial); plain: a percent shown without a sign; tone: coloured by the sign of the engine's own figure.
  function col(key, label, type, o) {
    o = o || {};
    return freeze({key: key, label: label, short: o.short || label, type: type, dec: o.dec === undefined ? null : o.dec, tone: o.tone === true, tip: o.tip || null,
      def: o.def === true, hide: o.hide === true, india: o.india === true, tv: o.tv === true, plain: o.plain === true});
  }
  var COLUMNS = freeze([
    col("symbol", "Stock", "stock", {def: true}),
    col("industry", "Sector / industry", "text", {hide: true}),
    col("price", "Price (₹)", "num", {short: "Price ₹", dec: 2, def: true}),
    col("chg_1d", "Change 1D %", "pct", {short: "1D", def: true, tone: true}),
    col("ret_1w", "1W %", "pct", {short: "1W", tone: true, tip: "One week return, dividends included"}),
    col("ret_1m", "1M %", "pct", {short: "1M", def: true, tone: true, tip: "One month return, dividends included"}),
    col("ret_6m", "6M %", "pct", {short: "6M", tone: true, tip: "Six month return, dividends included"}),
    col("ret_1y", "1Y %", "pct", {short: "1Y", def: true, tone: true, tip: "One year return, dividends included"}),
    col("ret_12_1", "12-1 momentum %", "pct", {short: "12-1 mom.", def: true, tone: true, tip: "Return over the past year leaving out the latest month (the factor screen's momentum)"}),
    col("volume", "Volume", "num", {dec: 0}),
    col("rel_volume", "Relative volume", "num", {short: "Rel. vol", dec: 2, def: true, tip: "Latest day's volume divided by the average of the 20 days before"}),
    col("market_cap_cr", "Market cap (₹ cr)", "num", {short: "Mkt cap ₹cr", dec: 0, def: true, india: true}),
    col("pe", "P/E", "num", {dec: 1, def: true}),
    col("div_yield", "Dividend yield %", "pct", {short: "Div. yield", dec: 2, plain: true}),
    col("pct_from_high", "From 52-week high %", "pct", {short: "vs 52w high", def: true, tone: true, tip: "How far the price is below its 52-week high"}),
    col("rsi", "RSI (14)", "num", {short: "RSI", dec: 1, def: true}),
    col("atr_pct", "ATR %", "pct", {dec: 2, plain: true, tip: "14-day average true range as a share of the price (close to close)"}),
    col("band", "Price band", "text", {short: "Band", india: true, tip: "NSE price band: the most the price may move in a day"}),
    col("above_200", "Above 200-day", "bool", {short: "> 200d", tip: "Price above its 200-day average"}),
    col("held", "Held", "bool", {hide: true, india: true, tip: "You own it (saved holdings and the practice account)"}),
    col("deal", "Deal", "bool", {hide: true, india: true, tip: "A followed investor made a disclosed purchase of it in the last 30 days"}),
    col("avg_turnover_cr", "Avg turnover (₹ cr/day)", "num", {short: "Turnover ₹cr", dec: 2, india: true, tip: "Average daily value of the shares that changed hands, over 60 days"}),
    col("mom_score", "Momentum score in this list", "num", {short: "Momentum score", dec: 2, tip: "Relative to the stocks in this list, so it is shown only once the whole list has loaded. Not the Strategy lab's Factor screen run."}),
    col("mom_eligible", "Passes the factor screen's rules", "bool", {short: "Factor screen", tip: "Above its 200-day average and liquid enough, as the factor screen requires. Shown once the whole list has loaded."}),
    col("filter_flags", "Filter flags", "text", {short: "Flags", def: true, india: true, tip: "NSE ASM/GSM surveillance, results due within 5 trading days, promoter pledges"}),
    col("filter_block", "Held back by the filters", "bool", {hide: true, india: true, tip: "On an ASM/GSM list, results due within 5 trading days, or high or rising promoter pledges: kept out of the engine's picks"}),
    col("tv_sector", "Sector (TV)", "text", {tv: true, tip: TV_NOTE}),
    col("tv_industry", "Industry (TV)", "text", {tv: true, tip: TV_NOTE}),
    col("tv_eps_growth", "EPS growth % (TV)", "pct", {tv: true, def: true, tone: true, tip: TV_NOTE})
  ]);
  var BY_KEY = {};
  COLUMNS.forEach(function (c) { BY_KEY[c.key] = c; });
  function colByKey(k) { return typeof k === "string" && has(BY_KEY, k) ? BY_KEY[k] : null; }
  var HELD = freeze(["mom_score", "mom_eligible"]);   // what waits for the whole list
  var OPS = {num: [">", ">=", "<", "<=", "=", "between"], pct: [">", ">=", "<", "<=", "=", "between"], text: ["is", "contains"], bool: ["="], stock: ["contains"]};
  var OP_WORD = freeze({">": "gt", ">=": "ge", "<": "lt", "<=": "le", "=": "eq", between: "bt", is: "is", contains: "ct"});
  var WORD_OP = {}; Object.keys(OP_WORD).forEach(function (o) { WORD_OP[OP_WORD[o]] = o; });
  var OP_TEXT = freeze({">": ">", ">=": "≥", "<": "<", "<=": "≤", "=": "=", between: "between", is: "is", contains: "contains"});

  // ---- lists and markets ---------------------------------------------------------------------------------------------------------------
  var UNIVERSES = Svc.UNIVERSES, DEFAULT_LIST = "NIFTY50";
  var MARKET_OF = {SP500_US: "US", FTSE100_UK: "UK", TOPIX100_JP: "JP"};
  var TITLE = {NIFTY50: "Nifty 50", NIFTY100: "Nifty 100", NIFTY200: "Nifty 200", NIFTY500: "Nifty 500", NIFTYMIDCAP150: "Nifty Midcap 150", NIFTYSMALLCAP250: "Nifty Smallcap 250",
    HOLDINGS: "My holdings", SP500_US: "S&P 500", FTSE100_UK: "FTSE 100", TOPIX100_JP: "TOPIX 100"};
  // the sizes of the index lists, a fixed table of their names (not a figure from the engine): 100 or more loads only on a press
  var SIZES = {NIFTY50: 50, NIFTY100: 100, NIFTY200: 200, NIFTY500: 500, NIFTYMIDCAP150: 150, NIFTYSMALLCAP250: 250, SP500_US: 500, FTSE100_UK: 100, TOPIX100_JP: 100};
  function marketOf(list) { return has(MARKET_OF, list) ? MARKET_OF[list] : "IN"; }
  function titleOf(list) { return has(TITLE, list) ? TITLE[list] : NA; }
  function sizeOf(list) { return has(SIZES, list) ? SIZES[list] : null; }

  // ---- numbers -------------------------------------------------------------------------------------------------------------------------
  // "1234567.5" -> "12,34,567.5" (Indian grouping) or "1,234,567.5"
  function groupDigits(s, indian) {
    var p = s.split("."), d = p[0];
    if (d.length > 3) d = indian ? d.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ",") + "," + d.slice(-3) : d.replace(/\B(?=(\d{3})+$)/g, ",");
    return d + (p.length > 1 ? "." + p[1] : "");
  }
  // a number of decimals that is not a whole number from 0 to 8 is not trusted: two are shown instead of a throw
  function fixed(v, dec, indian) {
    if (!isNum(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER) return NA;
    if (typeof dec !== "number" || dec !== Math.floor(dec) || dec < 0 || dec > 8) dec = 2;
    var body = groupDigits(Math.abs(v).toFixed(dec), indian);
    return (v < 0 && /[1-9]/.test(body) ? MINUS : "") + body;
  }
  // The engine's percent number (1.5 is 1.5 percent) as a percentage. A fraction would be 100 times too small: Format.pct and Format.signed(v, "pct") are for those.
  function pctPoints(v, o) {
    if (!isNum(v) || Math.abs(v) > MAX_PCT) return NA;
    var dec = o && typeof o.dec === "number" && o.dec >= 0 && o.dec <= 4 ? Math.floor(o.dec) : 2;
    var body = Math.abs(v).toFixed(dec), zero = !/[1-9]/.test(body);
    return (zero ? "" : v < 0 ? MINUS : o && o.signed ? "+" : "") + body + "%";
  }
  function toneOf(v) { return !isNum(v) ? "none" : v > 0 ? "profit" : v < 0 ? "loss" : "flat"; }
  function marketIndian(market) { return !isObj(market) || market.code === "IN"; }

  function cell(c, row, market, loaded) {
    var none = {text: NA, tone: "none"};
    if (!isObj(row)) return none;
    var indian = marketIndian(market);
    if (c.key === "symbol") return {text: displaySymbol(row.symbol, market), tone: "none"};
    if (HELD.indexOf(c.key) >= 0 && loaded !== true) return {text: WAITING, tone: "none"};
    if (c.key === "price" && text(row.error) !== null) return {text: UNREAD, tone: "none"};
    var v = row[c.key];
    if (c.type === "text") {
      var s = text(v);
      if (s === null && c.key === "filter_flags" && typeof row.filter_block === "boolean") return {text: "None", tone: "none"};   // the buy-filter book answered and flagged nothing
      return {text: s === null ? NA : s, tone: "none"};
    }
    if (c.type === "bool") return {text: v === true ? "Yes" : v === false ? "No" : NA, tone: "none"};
    if (!isNum(v)) return none;
    if (c.type === "pct") return {text: pctPoints(v, {signed: !c.plain, dec: c.dec === null ? 2 : c.dec}), tone: c.tone ? toneOf(v) : "none"};
    if (c.key === "price") {
      var body = fixed(v, isObj(market) && isNum(market.dec) ? market.dec : 2, indian);
      return {text: body === NA ? NA : (isObj(market) && text(market.symbol) ? market.symbol : "₹") + body, tone: "none"};
    }
    if (c.key === "market_cap_cr") { var n = fixed(v, c.dec === null ? 0 : c.dec, true); return {text: n === NA ? NA : "₹" + n + " cr", tone: "none"}; }
    return {text: fixed(v, c.dec === null ? 2 : c.dec, indian), tone: "none"};
  }
  // true when the code carries the ending of that market (the shell's rule is components/markets.js; this page's own files may not name it, and the test compares the two)
  function ownEnding(s, code) { var m = /^.+\.(US|L|T)$/.exec(s); return m !== null && {US: "US", L: "UK", T: "JP"}[m[1]] === code; }
  function displaySymbol(s, market) {
    var t = text(s);
    return t === null ? NA : isObj(market) ? t.replace(/\.(US|L|T)$/, "") : t;
  }

  // ---- the answer ----------------------------------------------------------------------------------------------------------------------
  function complete(answer) { return isObj(answer) && answer.pending === 0 && answer.loading === false && !answer.error; }
  function istDay(iso) {
    var ms = F.toMs(iso);
    if (ms === null) return null;
    var d = new Date(ms + 19800000);   // India has no daylight saving: a fixed 5 hours 30 minutes
    return {y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate()};
  }
  // true when the newest price day is more than STALE_DAYS calendar days before the day the answer was made (a comparison of two dates, nothing else)
  function oldPrices(asOf, generatedAt) {
    var m = typeof asOf === "string" ? /^(\d{4})-(\d{2})-(\d{2})/.exec(asOf) : null, g = istDay(generatedAt);
    if (m === null || g === null || F.day(asOf) === null) return false;
    return (Date.UTC(g.y, g.m - 1, g.d) - Date.UTC(+m[1], +m[2] - 1, +m[3])) / 86400000 > STALE_DAYS;
  }
  function tvLine(tv, now) {
    var s = isObj(tv) ? tv.state : null;
    if (s === "off") return "TradingView columns are off. They are switched on in Settings.";
    if (s === "backoff") return "TradingView columns paused until " + (F.isTime(tv.until) ? F.ist(tv.until, now) : NA) + " (TradingView said no or did not answer).";
    if (s === "refused_server") return "TradingView columns are never used on the server.";
    return null;
  }
  function sentence(s) { var t = String(s).trim(); t = t.charAt(0).toUpperCase() + t.slice(1); return /[.!?]$/.test(t) ? t : t + "."; }
  var EMPTY = {HOLDINGS: "No holdings are saved, so there is nothing to list."};

  // opts.refreshFailed: the last read failed, so the list is not filling any more (nothing is read again by itself); the head says that, and that Retry continues
  function head(answer, now, key, opts) {
    var out = {state: "failed", title: titleOf(key), message: ERROR_TEXT, count: null, total: null, progress: null, stopped: false, notes: [], warning: null, fresh: null};
    var halted = isObj(opts) && opts.refreshFailed === true;
    if (isObj(answer) && answer.ok === false) { out.message = text(answer.message) || ERROR_TEXT; return out; }
    if (!isObj(answer)) return out;
    var list = typeof answer.universe === "string" ? answer.universe : key;
    out.title = titleOf(list);
    out.count = isNum(answer.count) ? answer.count : null;
    out.total = isNum(answer.total) ? answer.total : null;
    var err = text(answer.error), rows = Array.isArray(answer.rows) ? answer.rows : [];
    if (err !== null && !has(answer, "generated_at")) { out.state = "sample"; out.message = err; return out; }   // the offline sample: no live data at all
    if (err !== null && rows.length === 0) { out.message = err; return out; }   // a dead list: the engine's own words
    out.message = null;
    var filling = answer.loading === true || (isNum(answer.pending) && answer.pending > 0);
    if (filling && halted) {
      out.stopped = true;
      out.progress = answer.loading === true ? "The list stopped loading after a failed read; Retry continues."
        : (isNum(answer.total) ? answer.pending + " of " + answer.total : String(answer.pending)) + " stocks are still not fetched. The list stopped filling after a failed read; Retry continues.";
    } else if (answer.loading === true) out.progress = "Loading the stock list…";
    else if (filling) out.progress = isNum(answer.total) ? answer.pending + " of " + answer.total + " stocks still being fetched; the table fills in as they arrive."
      : answer.pending + " stocks still being fetched; the table fills in as they arrive.";
    out.state = filling ? "loading" : rows.length === 0 ? "empty" : "ready";
    if (out.state === "empty") out.message = has(EMPTY, list) ? EMPTY[list] : "This list has no stocks.";
    if (err !== null) out.notes.push(err);
    if (!(isNum(answer.pending) && answer.pending >= 0 && Math.floor(answer.pending) === answer.pending)) out.notes.push("The engine did not say how many stocks are still loading.");
    if (rows.length > 0 && !(text(answer.as_of) !== null && F.day(answer.as_of) !== null)) out.notes.push("The price date is not available.");
    if (text(answer.filters_note) !== null) out.notes.push(sentence(answer.filters_note));
    var tv = tvLine(answer.tv, now);
    if (tv !== null) out.notes.push(tv);
    if (oldPrices(answer.as_of, answer.generated_at)) out.warning = "These prices are from " + F.day(answer.as_of) + ", more than a few days old.";
    out.fresh = (text(answer.source) || NA) + "; prices up to " + (F.day(answer.as_of) || NA) + "; updated " + (F.isTime(answer.generated_at) ? F.ist(answer.generated_at, now) : NA);
    return out;
  }

  // ---- filters, search, sort (today's rules, on the engine's rows) -------------------------------------------------------------------------
  function num(x) { var n = typeof x === "number" ? x : parseFloat(String(x === null || x === undefined ? "" : x).replace(/[,\s₹%]/g, "")); return isFinite(n) ? n : null; }
  // a stock whose figure is unknown never passes a filter on it
  function passes(row, f) {
    var c = colByKey(f.col);
    if (c === null) return true;
    var v = row[f.col];
    if (v === null || v === undefined || v === "") return false;
    if (c.type === "bool") return (v === true) === (f.value === true);
    if (c.type === "text" || c.type === "stock") {
      var a = String(v).toLowerCase(), b = String(f.value === null || f.value === undefined ? "" : f.value).toLowerCase();
      return f.op === "is" ? a === b : a.indexOf(b) >= 0;
    }
    var x = num(v), p = num(f.value), q = num(f.value2);
    if (x === null || p === null) return false;
    switch (f.op) {
      case ">": return x > p; case ">=": return x >= p; case "<": return x < p; case "<=": return x <= p; case "=": return x === p;
      case "between": { if (q === null) return false; return x >= Math.min(p, q) && x <= Math.max(p, q); }
    }
    return false;
  }
  function matchesQuery(row, q) {
    var t = String(q || "").trim().toLowerCase();
    return t === "" || String(row.symbol || "").toLowerCase().indexOf(t) >= 0 || String(row.name || "").toLowerCase().indexOf(t) >= 0;
  }
  function validFilter(f) {
    var c = isObj(f) ? colByKey(f.col) : null;
    if (c === null || OPS[c.type].indexOf(f.op) < 0) return false;
    if (c.type === "bool") return f.value === true || f.value === false;
    if (c.type === "text" || c.type === "stock") return text(String(f.value === undefined || f.value === null ? "" : f.value)) !== null && safeText(String(f.value));
    if (!isNum(num(f.value))) return false;
    return f.op !== "between" || isNum(num(f.value2));
  }
  function safeText(s) { return s.length <= 40 && !/[<>]/.test(s) && !hasControl(s); }
  function hasControl(s) { for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); if (c < 32 || c === 127) return true; } return false; }
  // unknown figures always last; text by the English collation, whatever the browser's own
  function sortRows(rows, key, dir) {
    var c = colByKey(key), sign = dir === "asc" ? 1 : -1;
    function val(r) { var v = r[key]; return v === undefined || v === "" || (typeof v === "number" && !isFinite(v)) ? null : v; }
    return rows.map(function (r, i) { return [r, i]; }).sort(function (A, B) {
      var a = val(A[0]), b = val(B[0]);
      if (a === null && b === null) return A[1] - B[1];
      if (a === null) return 1;
      if (b === null) return -1;
      var d;
      if (c && (c.type === "text" || c.type === "stock")) d = String(a).localeCompare(String(b), "en", {sensitivity: "base"});
      else if (typeof a === "boolean") d = (a ? 1 : 0) - (b ? 1 : 0);
      else d = a < b ? -1 : a > b ? 1 : 0;
      return d ? d * sign : A[1] - B[1];
    }).map(function (x) { return x[0]; });
  }

  // ---- presets -------------------------------------------------------------------------------------------------------------------------
  function f(c, op, value, value2) { return freeze({col: c, op: op, value: value, value2: value2}); }
  var PRESETS = freeze([
    freeze({id: "momentum", label: "Momentum leaders", note: "Passes the factor screen's trend and liquidity rules, best momentum score in this list first. This is not the Factor screen's own run: that is in the Strategy lab.",
      waits: "The momentum score is relative to the stocks loaded so far, so this waits until the whole list has loaded.", filters: freeze([f("mom_eligible", "=", true)]), sort: freeze({key: "mom_score", dir: "desc"}), india: false, list: null}),
    freeze({id: "near-high", label: "Near 52-week high", note: "Within 5% of its 52-week high", filters: freeze([f("pct_from_high", ">=", -5)]), sort: freeze({key: "pct_from_high", dir: "desc"}), india: false, list: null}),
    freeze({id: "oversold", label: "Oversold above 200-day", note: "RSI below 35 while above its 200-day average", filters: freeze([f("rsi", "<", 35), f("above_200", "=", true)]), sort: freeze({key: "rsi", dir: "asc"}), india: false, list: null}),
    freeze({id: "dividend", label: "High dividend", note: "Dividend yield above 3%", filters: freeze([f("div_yield", ">", 3)]), sort: freeze({key: "div_yield", dir: "desc"}), india: false, list: null}),
    freeze({id: "volume", label: "Unusual volume", note: "Today's volume more than twice its 20-day average", filters: freeze([f("rel_volume", ">", 2)]), sort: freeze({key: "rel_volume", dir: "desc"}), india: false, list: null}),
    freeze({id: "unflagged", label: "Exclude flagged", note: "Not on an ASM/GSM list, no results within 5 trading days, no high or rising promoter pledges", filters: freeze([f("filter_block", "=", false)]), sort: freeze({key: "market_cap_cr", dir: "desc"}), india: true, list: null})
  ]);
  function presetById(id) { return typeof id === "string" ? PRESETS.filter(function (p) { return p.id === id; })[0] || null : null; }
  function presets(answer, market) {
    var loaded = complete(answer), data = isObj(answer) && Array.isArray(answer.rows) ? answer.rows : [];
    if (market === undefined || market === null) market = isObj(answer) && isObj(answer.market) && typeof answer.market.code === "string" ? answer.market.code : "IN";
    var indian = market === "IN";
    return PRESETS.filter(function (p) { return indian || !p.india; }).map(function (p) {
      var waiting = !loaded && p.filters.some(function (x) { return HELD.indexOf(x.col) >= 0; });
      var o = {id: p.id, label: p.label, note: waiting ? p.waits : p.note, count: null, waiting: waiting, filters: p.filters, sort: p.sort};
      if (p.list !== null) o.list = p.list;
      else if (loaded) o.count = data.filter(function (r) { return p.filters.every(function (x) { return passes(r, x); }); }).length;
      return o;
    });
  }

  // ---- the view: list, preset, filters, search, sort, columns ----------------------------------------------------------------------------
  function defaultSort(indian) { return indian ? {key: "market_cap_cr", dir: "desc"} : {key: "symbol", dir: "asc"}; }
  function copyFilter(x) { var o = {col: x.col, op: x.op, value: x.value}; if (x.op === "between") o.value2 = x.value2; return o; }
  function normalize(view) {
    view = isObj(view) ? view : {};
    var list = UNIVERSES.indexOf(view.list) >= 0 ? view.list : DEFAULT_LIST, indian = marketOf(list) === "IN";
    var p = presetById(view.preset), sort = isObj(view.sort) && colByKey(view.sort.key) && (view.sort.dir === "asc" || view.sort.dir === "desc") ? {key: view.sort.key, dir: view.sort.dir} : null;
    var filters = (Array.isArray(view.filters) ? view.filters : []).filter(validFilter).filter(function (x) { return indian || !colByKey(x.col).india; }).slice(0, MAX_FILTERS).map(copyFilter);
    return {list: list, preset: p && (indian || !p.india) ? p.id : "", filters: filters, q: typeof view.q === "string" ? view.q.slice(0, 40) : "",
      sort: sort && (indian || !colByKey(sort.key).india) ? sort : null, all: view.all === true};
  }
  function rowView(r, market, loaded) {
    var cells = {}, values = {};
    COLUMNS.forEach(function (c) { cells[c.key] = cell(c, r, market, loaded); values[c.key] = has(r, c.key) ? r[c.key] : null; });
    var who = Array.isArray(r.deal_who) ? r.deal_who.filter(function (w) { return typeof w === "string" && w !== ""; }) : [];
    var reason = text(r.error);
    return {symbol: typeof r.symbol === "string" ? r.symbol : "", display: displaySymbol(r.symbol, market), name: text(r.name) || "", industry: text(r.industry) || "",
      held: r.held === true, bought: r.deal === true ? who : [], badges: (r.held === true ? ["Held"] : []).concat(r.deal === true ? ["Bought by a followed investor"] : []),
      failed: reason !== null, reason: reason, note: reason !== null ? UNREAD : null, asOf: F.day(r.as_of), spark: Array.isArray(r.spark) ? r.spark.filter(isNum) : [], cells: cells, values: values};
  }
  function rows(answer, view) {
    var v = normalize(view), data = isObj(answer) && Array.isArray(answer.rows) ? answer.rows.filter(isObj) : [];
    var market = isObj(answer) && isObj(answer.market) ? answer.market : null, indian = marketIndian(market), loaded = complete(answer);
    var p = presetById(v.preset), held = false;
    var filters = (p && (indian || !p.india) ? p.filters.map(copyFilter) : []).concat(v.filters).filter(function (x) {
      if (!indian && colByKey(x.col) && colByKey(x.col).india) return false;
      if (!loaded && HELD.indexOf(x.col) >= 0) { held = true; return false; }
      return true;
    });
    var sort = v.sort || (p ? {key: p.sort.key, dir: p.sort.dir} : null) || defaultSort(indian);
    if (!indian && colByKey(sort.key) && colByKey(sort.key).india) sort = defaultSort(false);
    if (!loaded && HELD.indexOf(sort.key) >= 0) { held = true; sort = null; }
    var matched = data.filter(function (r) { return matchesQuery(r, v.q) && filters.every(function (x) { return passes(r, x); }); });
    if (sort !== null) matched = sortRows(matched, sort.key, sort.dir);
    return {rows: matched.map(function (r) { return rowView(r, market, loaded); }), matched: matched.length, total: data.length, sort: sort,
      heldNote: held ? "The momentum score and the factor-screen rules wait until the whole list has loaded, so the table is not filtered or sorted by them yet." : null};
  }
  function columnsFor(answer, view) {
    var v = normalize(view), market = isObj(answer) && isObj(answer.market) ? answer.market : null, indian = marketIndian(market);
    var tvOn = isObj(answer) && isObj(answer.tv) && answer.tv.state === "on";
    var p = presetById(v.preset), used = v.filters.map(function (x) { return x.col; }).concat(v.sort ? [v.sort.key] : [], p ? p.filters.map(function (x) { return x.col; }).concat([p.sort.key]) : []);
    return COLUMNS.filter(function (c) {
      if (c.key === "symbol" || c.hide || (c.india && !indian) || (c.tv && !tvOn)) return false;
      return v.all ? true : c.def || used.indexOf(c.key) >= 0;
    });
  }
  function labelOf(c, market) { return c.key === "price" && isObj(market) && text(market.symbol) ? "Price (" + market.symbol + ")" : c.label; }

  // ---- the address ---------------------------------------------------------------------------------------------------------------------
  var NUMBER = /^-?\d{1,15}(?:\.\d{1,8})?$/;
  function valueText(c, x, key) {
    var v = x[key];
    if (c.type === "bool") return v === true ? "1" : v === false ? "0" : null;
    if (c.type === "text" || c.type === "stock") return encodeURIComponent(String(v)).replace(/[.~!'()*]/g, function (ch) { return "%" + ch.charCodeAt(0).toString(16).toUpperCase(); });
    var n = num(v), s = n === null ? "" : String(n);
    return NUMBER.test(s) ? s : null;
  }
  function filterText(x) {
    var c = colByKey(x.col), a = valueText(c, x, "value"), b = x.op === "between" ? valueText(c, x, "value2") : "";
    return a === null || b === null ? null : x.col + "." + OP_WORD[x.op] + "." + a + (x.op === "between" ? "_" + b : "");
  }
  function parseFilter(piece, indian) {
    var parts = piece.split("."), c = colByKey(parts[0]), op = has(WORD_OP, parts[1]) ? WORD_OP[parts[1]] : null;
    if (c === null || op === null || parts.length < 3 || OPS[c.type].indexOf(op) < 0 || (!indian && c.india)) return null;
    var rest = parts.slice(2).join("."), x = {col: c.key, op: op};
    if (c.type === "bool") { if (rest !== "1" && rest !== "0") return null; x.value = rest === "1"; return x; }
    if (c.type === "text" || c.type === "stock") {
      var s;
      try { s = decodeURIComponent(rest); } catch (e) { return null; }
      if (!safeText(s) || text(s) === null) return null;
      x.value = s; return x;
    }
    var nums = rest.split("_");
    if (nums.length !== (op === "between" ? 2 : 1) || !nums.every(function (n) { return NUMBER.test(n); })) return null;
    x.value = Number(nums[0]);
    if (op === "between") x.value2 = Number(nums[1]);
    return x;
  }
  function fromAddress(params) {
    var p = isObj(params) ? params : {}, list = typeof p.u === "string" && UNIVERSES.indexOf(p.u) >= 0 ? p.u : DEFAULT_LIST, indian = marketOf(list) === "IN";
    var preset = typeof p.p === "string" ? presetById(p.p) : null, filters = [];
    if (typeof p.f === "string") p.f.split("~").forEach(function (piece) { var x = filters.length < MAX_FILTERS ? parseFilter(piece, indian) : null; if (x !== null) filters.push(x); });
    var sort = null, m = typeof p.s === "string" ? /^([a-z_0-9]+)\.(asc|desc)$/.exec(p.s) : null;
    if (m !== null && colByKey(m[1]) !== null && (indian || !colByKey(m[1]).india)) sort = {key: m[1], dir: m[2]};
    return {list: list, preset: preset !== null && (indian || !preset.india) ? preset.id : "", filters: filters,
      q: typeof p.q === "string" && /^[A-Za-z0-9 &._\-]{1,40}$/.test(p.q) ? p.q : "", sort: sort, all: p.c === "all"};
  }
  function toAddress(view) {
    var v = normalize(view), out = {u: v.list};
    if (v.preset !== "") out.p = v.preset;
    var pieces = [];
    v.filters.forEach(function (x) {
      var t = filterText(x), next = pieces.concat(t === null ? [] : [t]).join("~");
      if (t !== null && Array.from(next).length <= MAX_VALUE) pieces.push(t);
    });
    if (pieces.length > 0) out.f = pieces.join("~");
    if (v.q !== "" && /^[A-Za-z0-9 &._\-]{1,40}$/.test(v.q)) out.q = v.q;
    if (v.sort !== null) out.s = v.sort.key + "." + v.sort.dir;
    if (v.all) out.c = "all";
    return out;
  }
  // a filter is added only when it is valid, fits among the four, and fits in the address
  function addFilter(view, x) {
    var v = normalize(view), indian = marketOf(v.list) === "IN";
    if (!validFilter(x) || (!indian && colByKey(x.col).india)) return {ok: false, kept: v, message: BAD_FILTER};
    var same = filterText(x);
    if (same !== null && v.filters.some(function (y) { return filterText(y) === same; })) return {ok: false, kept: v, message: DUPLICATE_FILTER};   // the same filter twice is no change
    if (v.filters.length >= MAX_FILTERS) return {ok: false, kept: v, message: FILTER_LIMIT};
    var next = Object.assign({}, v, {filters: v.filters.concat([copyFilter(x)])});
    if (toAddress(next).f === undefined || toAddress(next).f.split("~").length !== next.filters.length) return {ok: false, kept: v, message: "That filter does not fit in the address."};
    return {ok: true, kept: next, message: null};
  }
  // choosing a list: what still applies is kept; Indian-only parts are dropped and said
  function forMarket(view, list) {
    var v = normalize(view), indian = marketOf(list) === "IN", gone = [], note = [];
    var next = normalize(Object.assign({}, v, {list: list}));
    v.filters.forEach(function (x) { if (!indian && colByKey(x.col).india && gone.indexOf(colByKey(x.col).label) < 0) gone.push(colByKey(x.col).label); });
    if (gone.length > 0) note.push("Filters on Indian-only columns were removed: " + gone.join(", ") + ".");
    if (v.preset !== "" && next.preset === "") note.push("The preset " + presetById(v.preset).label + " is for Indian stocks only and was removed.");
    return {kept: next, removed: gone, message: note.length > 0 ? note.join(" ") : null};
  }

  // ---- big lists, CSV, the details of a row ----------------------------------------------------------------------------------------------
  // a list of 100 stocks or more is read only when asked for; once a read of it has answered (even "still loading") the button is not asked for again
  function needsPress(key, answer) {
    var n = sizeOf(key);
    if (n === null || n < BIG) return false;
    return !(isObj(answer) && answer.ok !== false && answer.universe === key);
  }
  function loadNote(key) {
    var n = sizeOf(key);
    return n === null || n < BIG ? null : "Load " + titleOf(key) + " (about " + n + " stocks). The first load fetches prices and company figures from Yahoo and takes several minutes; nothing is bought or sold.";
  }
  // Any text the engine sent, whatever the column, is guarded: a spreadsheet never runs a cell as a formula. A real number is written as the engine sent it (a minus sign is part of it).
  // Only a finite number, a boolean or a text is written; anything else (a list, an object, a function, NaN, Infinity) is an empty cell, and every text is guarded.
  function csvCell(v) {
    if (typeof v === "number") return isFinite(v) ? String(v) : "";
    if (typeof v === "boolean") return v ? "yes" : "no";
    if (typeof v !== "string") return "";
    var s = /^[\t\r]|^\s*[=+\-@]/.test(v) ? "'" + v : v;   // a formula starts the cell, or follows spaces or blank lines (a spreadsheet may skip them), or the cell starts with a tab or CR
    return /[",\n\r]/.test(s) ? csvQuote(s) : s;
  }
  function csvQuote(s) { return '"' + String(s).replace(/"/g, '""') + '"'; }
  function csvHead(c, market) { var l = labelOf(c, market); return c.type === "pct" && l.indexOf("%") < 0 ? l + " %" : l; }
  function csv(view, answer, now) {
    var data = isObj(answer) && Array.isArray(answer.rows) ? answer.rows : [];
    if (!complete(answer) || data.length === 0) return null;
    var v = normalize(view), market = isObj(answer.market) ? answer.market : null, shown = rows(answer, v).rows, cols = columnsFor(answer, v);
    var day = istDay(answer.generated_at);
    // the first line is one quoted cell (the source has a comma in it): which list, from where, how old the prices are, and when the engine made the answer (the whole date, in IST, whenever the file is saved)
    var first = titleOf(typeof answer.universe === "string" ? answer.universe : v.list) + " · " + (text(answer.source) || NA) + " · prices up to " + (text(answer.as_of) && F.day(answer.as_of) ? answer.as_of : NA)
      + " · updated " + (F.isTime(answer.generated_at) ? F.ist(answer.generated_at, null) : NA);
    var lines = [csvQuote("# " + first.replace(/[\r\n]+/g, " "))];
    lines.push(["Stock", "Name"].concat(cols.map(function (c) { return csvHead(c, market); }), ["Note"]).map(csvCell).join(","));
    shown.forEach(function (r) {
      lines.push([r.symbol, r.name].concat(cols.map(function (c) { return r.values[c.key]; }), [r.failed ? UNREAD + ": " + r.reason : ""]).map(csvCell).join(","));
    });
    var stamp = day === null ? "not-known" : day.y + "-" + String(day.m).padStart(2, "0") + "-" + String(day.d).padStart(2, "0");
    return {name: "screener-" + (typeof answer.universe === "string" ? answer.universe : v.list) + "-" + stamp + ".csv", text: lines.join("\r\n") + "\r\n"};   // the engine's day, not the browser's
  }
  var SYMBOL = /^[A-Z0-9&.^=-]{1,25}$/;   // the stock page's own symbol rule (the research service's)
  function drawer(row, answer, list, index) {
    var market = isObj(answer) && isObj(answer.market) ? answer.market : null, indian = marketIndian(market);
    var r = isObj(row) ? row : {cells: {}}, cells = r.cells || {}, n = Array.isArray(list) ? list.length : 0;
    var tvOn = isObj(answer) && isObj(answer.tv) && answer.tv.state === "on";
    var out = {title: text(r.display) || NA, name: text(r.name), position: isNum(index) && n > 0 ? (index + 1) + " of " + n : NA, price: cells.price || {text: NA, tone: "none"}, change: cells.chg_1d || {text: NA, tone: "none"},
      figures: [], deal: null, asOf: "Prices up to " + (text(r.asOf) || NA), error: text(r.reason), spark: Array.isArray(r.spark) ? r.spark.filter(isNum) : [], link: null, linkNote: null};
    COLUMNS.forEach(function (c) {
      if (c.key === "symbol" || c.key === "price" || c.key === "chg_1d" || (c.india && !indian) || (c.tv && !tvOn)) return;
      var cl = cells[c.key] || {text: NA};
      out.figures.push({label: labelOf(c, market), value: cl.text});
    });
    if (Array.isArray(r.bought) && r.bought.length > 0) out.deal = "Bought in a disclosed deal in the last 30 days by " + r.bought.join(", ") + ". A disclosed deal is an input to research, not a recommendation.";
    // a US, UK or Japan row has a page when its own code carries its own market's ending; an ending is never added here
    if ((indian || (typeof r.symbol === "string" && ownEnding(r.symbol, market.code))) && typeof r.symbol === "string" && SYMBOL.test(r.symbol) && r.symbol.length <= 20 && r.symbol.indexOf("..") < 0) out.link = Address.build("research", {stock: r.symbol});
    else out.linkNote = "This stock has no stock page.";
    return out;
  }

  var api = freeze({COLUMNS: COLUMNS, PRESETS: PRESETS, MAX_FILTERS: MAX_FILTERS, WAITING: WAITING, NA: NA, pctPoints: pctPoints, cell: cell, complete: complete, head: head, rows: rows, presets: presets,
    columnsFor: columnsFor, labelOf: labelOf, colByKey: colByKey, titleOf: titleOf, marketOf: marketOf, sizeOf: sizeOf, validFilter: validFilter, describeFilter: describe,
    fromAddress: fromAddress, toAddress: toAddress, addFilter: addFilter, forMarket: forMarket, normalize: normalize, needsPress: needsPress, loadNote: loadNote, csv: csv, drawer: drawer});
  function describe(x) {
    var c = isObj(x) ? colByKey(x.col) : null;
    if (c === null) return "";
    if (c.type === "bool") return c.label + " = " + (x.value === true ? "yes" : "no");
    var unit = c.type === "pct" ? "%" : "", val = function (y) { return c.type === "text" || c.type === "stock" ? String(y) : String(num(y)) + unit; };
    var l = c.label.replace(/ %$/, "");
    return x.op === "between" ? l + " between " + val(x.value) + " and " + val(x.value2) : l + " " + OP_TEXT[x.op] + " " + val(x.value);
  }
  publish("ScreenerModel", api);
})();
