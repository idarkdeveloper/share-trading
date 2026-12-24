// The AI research page's view model, part 2: one stock looked up by name or code (card) and the stock drawer (price, chart, key figures, news,
// announcements, insider and fund deals). Pure: it picks, counts, orders and formats; it never adds, multiplies or derives a figure and it works out no score,
// checklist or verdict of its own. Every number is a field the engine supplied, passed through Format; a missing value reads Not available. Engine text is kept
// as given; every render escapes it. Units (engine facts 29 and 30): the momentum returns, pct_from_52w_high, change_pct, roe and dividend_yield are fractions;
// fetched_at is epoch SECONDS; an announcement's `at` is NSE's own text with no zone and is shown as written; the news `published` is a zoned IST time.
//   safeLink(url)                       -> url when it is http: or https: with a host, else null
//   card(lookupResult, stateResult)     -> {state, message?, symbol, name, matched, price, asOf, momentum {word, summary, rows}, band, filters, held, grow}
//   drawer(raw {stock, candles, news, announcements, insider, funds}, now) -> {title, price, asOf, figures, chart, news, announcements, insider, funds}
// raw holds one Loader result per route ({ok, data} or {ok: false, status, message}); each part of the drawer has its own `state`.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;

  var NA = F.NA, ERROR_TEXT = "Could not load this. Try again.";
  var GROWW_LINE = "With Groww set up, a look-up may read the price through Groww, which can use one of Groww's daily logins.";
  var GROWW_UNKNOWN = "It is not known whether Groww is set up; a look-up may read the price through Groww.";
  var DEALS_NOTE = "Inputs to research, not recommendations.";
  var NEWS_NOTE = "Headlines are inputs to your research, not recommendations.";
  var MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var MAX_ROWS = 50;

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : null; }
  function dataOf(r) { return isObj(r) && r.ok === true && isObj(r.data) ? r.data : null; }
  function failed(extra) { var o = {state: "error", message: ERROR_TEXT}; for (var k in extra) o[k] = extra[k]; return o; }
  function inr(v) { return F.inr(v); }

  // "2026-12-12" -> "12 Dec 2026" for a real calendar day, else the text as given (an exchange date is not reinterpreted).
  function day(v) {
    var m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
    if (!m) return text(v) || NA;
    var y = +m[1], mo = +m[2], d = +m[3], c = new Date(Date.UTC(y, mo - 1, d));
    if (c.getUTCFullYear() !== y || c.getUTCMonth() !== mo - 1 || c.getUTCDate() !== d) return v;
    return d + " " + MONTH[mo - 1] + " " + y;
  }

  // Only http: and https: addresses with a host are ever drawn as links; anything else (javascript:, data:, //host, a path, a space) is dropped and the text stays.
  function safeLink(url) {
    if (typeof url !== "string" || url.length > 2000 || /[\u0000- \u007f-\u009f\\"'<>`]/.test(url)) return null;
    var m = /^(https?):\/\/([A-Za-z0-9](?:[A-Za-z0-9\-.]*[A-Za-z0-9])?)(?::\d{1,5})?(?:[\/?#]\S*)?$/i.exec(url);
    return m ? url : null;
  }

  // ---- the look-up card --------------------------------------------------------------------------------------------------------
  var ROWS = [["1 month", "ret_1m"], ["3 months", "ret_3m"], ["6 months", "ret_6m"], ["12 months", "ret_12m"], ["12 months, leaving out the last month", "ret_12_1"], ["From the 52-week high", "pct_from_52w_high"]];

  function momentumOf(d) {
    var m = isObj(d.momentum) ? d.momentum : {}, rows = ROWS.map(function (r) {
      var s = F.signed(m[r[1]], "pct");
      return {label: r[0], value: s.text, tone: s.tone};
    });
    rows.push({label: "Above the 200-day average", value: m.above_200dma === true ? "Yes" : m.above_200dma === false ? "No" : NA, tone: "none"});
    var verdict = text(m.verdict);   // the engine's own word (strong, neutral, weak, insufficient)
    return {word: verdict ? verdict.charAt(0).toUpperCase() + verdict.slice(1) : NA, summary: text(d.momentum_summary) || NA, rows: rows,
      asOf: text(m.as_of) ? day(m.as_of) : null};
  }

  // Whose holding it is comes from the engine's own mark on this same answer (position.paper), never from /api/state, which is read at another time.
  // Not marked true or false: the wording takes no side.
  function holderOf(p) { return p.paper === true ? "The practice account holds " : p.paper === false ? "Your real account holds " : "You hold "; }

  function heldOf(d) {
    var p = isObj(d.position) ? d.position : null;
    if (!p) return null;
    var stop = isNum(p.stop) ? "stop at " + inr(p.stop) + (text(p.stop_label) ? " (" + p.stop_label + ")" : "") : "no stop";
    return holderOf(p) + F.number(p.qty) + " shares, average price " + inr(p.avg_entry_price) + "; " + stop + ".";
  }

  // The plain line about Groww: set up, not set up (nothing said) or not known (state unread or odd).
  function growwLine(on) { return on === true ? GROWW_LINE : on === false ? null : GROWW_UNKNOWN; }

  function card(lookup, stateResult, now) {
    var d = dataOf(lookup);
    if (!d || !text(d.ticker)) return failed({symbol: NA, name: NA, matched: null, price: NA, momentum: {word: NA, summary: NA, rows: []}, band: NA, filters: {known: false, flags: [], reasons: [], note: null}, held: null, grow: null});
    var st = dataOf(stateResult) || (isObj(stateResult) && isObj(stateResult.connections) ? stateResult : null);
    var groww = st && isObj(st.connections) && typeof st.connections.groww === "boolean" ? st.connections.groww : null;   // strictly true or false; anything else is not known
    // the engine's own words for the band (its note starts "price band 5%: ..."); with no note, only the label it gave
    var band = text(d.band_note) || (text(d.band) ? "Price band " + d.band : NA);
    return {state: "ready", symbol: d.ticker, name: text(d.name) || NA, matched: text(d.matched_from), price: isNum(d.price) ? inr(d.price) : NA,
      momentum: momentumOf(d), band: band, bandSkip: d.band_skip === true,
      filters: {known: Array.isArray(d.filter_flags), flags: (Array.isArray(d.filter_flags) ? d.filter_flags : []).filter(text), reasons: (Array.isArray(d.filter_reasons) ? d.filter_reasons : []).filter(text),
        note: text(d.filters_note), block: d.filter_block === true},
      priceTime: F.isTime(d.price_at) ? F.ist(d.price_at, now) : "time not known",   // the engine gives a look-up price no time of its own
      held: heldOf(d), grow: growwLine(groww)};
  }

  // ---- the drawer ---------------------------------------------------------------------------------------------------------------
  function part(res, build, emptyMessage) {
    var d = dataOf(res);
    if (!d) return failed({});
    var out = build(d);
    if (out === null) return {state: "empty", message: emptyMessage};
    if (out.unread) return {state: "empty", message: out.unread};
    out.state = "ready";
    return out;
  }

  function priceRows(p) {
    var ch = F.signed(p.change_pct, "pct"), abs = F.signed(p.change, "inr");
    return [{label: "Last", value: inr(p.last)}, {label: "Change", value: ch.text + (abs.text === NA ? "" : " (" + abs.text + ")"), tone: ch.tone}, {label: "Open", value: inr(p.open)},
      {label: "Previous close", value: inr(p.prev_close)}, {label: "Day low", value: inr(p.day_low)}, {label: "Day high", value: inr(p.day_high)}, {label: "Volume", value: F.number(p.volume)}];
  }

  function figureRows(d) {
    var f = isObj(d.fundamentals) ? d.fundamentals : {}, w = isObj(d.week52) ? d.week52 : {};
    return [{label: "Market cap", value: text(f.market_cap_text) || NA}, {label: "P/E", value: F.number(f.pe)}, {label: "Industry P/E", value: F.number(f.industry_pe)}, {label: "P/B", value: F.number(f.pb)},
      {label: "EPS", value: inr(f.eps)}, {label: "ROE", value: F.pct(f.roe)}, {label: "Dividend yield", value: F.pct(f.dividend_yield)}, {label: "Debt to equity", value: F.number(f.debt_to_equity)},
      {label: "Book value", value: inr(f.book_value)}, {label: "Face value", value: inr(f.face_value)}, {label: "52-week low", value: inr(w.low)}, {label: "52-week high", value: inr(w.high)}];
  }

  function chartOf(res) {
    var d = dataOf(res);
    if (!d || !Array.isArray(d.bars)) return failed({points: []});
    var points = d.bars.filter(isObj).map(function (b) { return {t: b.time, v: b.close}; }).filter(function (p) { return typeof p.t === "string" && isNum(p.v); });
    if (!points.length) return {state: "empty", message: text(d.error) || "No price history is available.", points: []};
    return {state: "ready", points: points, range: text(d.range) || null, note: text(d.note)};
  }

  function newsOf(res, now) {
    return part(res, function (d) {
      var items = (Array.isArray(d.items) ? d.items : []).filter(isObj).map(function (i) {
        var published = text(i.published) ? F.ist(i.published, now) : "time not known";
        return {title: text(i.title) || NA, link: safeLink(i.link), source: text(i.source) || NA, when: published};
      });
      var errs = (Array.isArray(d.errors) ? d.errors : []).filter(text);
      if (items.length) return {items: items, note: NEWS_NOTE + (errs.length ? " Some news could not be read: " + errs.join("; ") : "")};
      return errs.length ? {unread: "Could not be read: " + errs.join("; ")} : null;   // a failed feed is not "no headlines"
    }, "No headlines were found for this stock.");
  }

  function announcementsOf(res) {
    var d = dataOf(res);
    if (!d || !Array.isArray(d.announcements)) return failed({});
    var items = d.announcements.filter(isObj).map(function (a) {
      return {at: text(a.at) || "time not known", category: text(a.category) || NA, text: text(a.text) || "", link: safeLink(a.file)};   // `at` is NSE's own text, shown as written
    });
    if (!items.length) return {state: "empty", message: text(d.error) || "No announcements were found for this stock."};
    return {state: "ready", items: items, note: text(d.error)};
  }

  function side(v) { return v === "buy" ? "Buy" : v === "sell" ? "Sell" : "Other"; }
  function updated(d, now) { return F.isTime(d.updated) ? "Updated " + F.ist(d.updated, now) + "." : "Update time not known."; }

  // The rows are kept when the engine reports an error alongside them, and marked as from the earlier read, with the engine's words.
  function bookNote(d, now) {
    var err = text(d.error);
    return updated(d, now) + (err ? " The latest read failed (" + err + "), so these rows are from the earlier read." : "") + " " + DEALS_NOTE;
  }

  function insiderOf(res, now) {
    var d = dataOf(res);
    if (!d || !Array.isArray(d.trades)) return failed({});
    var rows = d.trades.filter(isObj).slice(0, MAX_ROWS).map(function (t) {
      return {date: day(t.date), who: text(t.person) || NA, category: text(t.category) || NA, side: side(t.side), mode: text(t.mode) || NA, qty: F.number(t.qty), value: inr(t.value)};
    });
    if (!rows.length) return {state: "empty", message: text(d.error) || "No insider trades in this stock in the last " + (isNum(d.days) ? d.days : "few") + " days."};
    return {state: "ready", rows: rows, stale: text(d.error) !== null, note: bookNote(d, now)};
  }

  function fundsOf(res, now) {
    var d = dataOf(res);
    if (!d || !Array.isArray(d.trades)) return failed({});
    var rows = d.trades.filter(isObj).slice(0, MAX_ROWS).map(function (t) {
      return {date: day(t.date), who: text(t.client) || NA, side: side(t.side), kind: text(t.kind) || NA, exchange: text(t.exchange) || NA, qty: F.number(t.qty), price: inr(t.price), value: inr(t.value)};
    });
    if (!rows.length) return {state: "empty", message: text(d.error) || "No fund deals in this stock in the last " + (isNum(d.days) ? d.days : "few") + " days."};
    return {state: "ready", rows: rows, stale: text(d.error) !== null, note: bookNote(d, now)};
  }

  // The engine's reason when the stock page could not be read: its `error` text, or (with no figures at all) the reasons it listed per part; null when there are figures.
  function stockProblem(d) {
    var p = d.price, any = Object.keys(p).some(function (k) { return isNum(p[k]); }), fund = isObj(d.fundamentals), w = isObj(d.week52) && (isNum(d.week52.low) || isNum(d.week52.high));
    var reason = text(d.error);
    if (!reason && !any && !fund && !w) {
      var listed = isObj(d.errors) ? Object.keys(d.errors).map(function (k) { return d.errors[k]; }).filter(text) : [];
      reason = listed.length ? listed.join("; ") : "the stock page returned no figures.";
    }
    return reason;
  }

  function drawer(raw, now) {
    raw = isObj(raw) ? raw : {};
    var d = dataOf(raw.stock), ok = d && isObj(d.price), problem = ok ? stockProblem(d) : null;
    var asOf = d && isNum(d.fetched_at) && F.isTime(d.fetched_at * 1000) ? d.fetched_at * 1000 : null;   // fetched_at is epoch seconds
    var title = d && text(d.name) ? d.name : d && text(d.ticker) ? d.ticker : null;
    var unread = problem !== null ? {state: "empty", message: "Could not be read: " + problem} : null;
    var pr = unread || (ok ? {state: "ready", rows: priceRows(d.price)} : failed({rows: []}));
    var fg = unread || (ok ? {state: "ready", rows: figureRows(d)} : failed({rows: []}));
    if (unread) asOf = null;
    return {title: title, asOf: asOf, price: pr, figures: fg, chart: chartOf(raw.candles), news: newsOf(raw.news, now), announcements: announcementsOf(raw.announcements),
      insider: insiderOf(raw.insider, now), funds: fundsOf(raw.funds, now)};
  }

  var api = {safeLink: safeLink, card: card, drawer: drawer, GROWW_LINE: GROWW_LINE, GROWW_UNKNOWN: GROWW_UNKNOWN, growwLine: growwLine, DEALS_NOTE: DEALS_NOTE};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.StockModel = api; }
})();
