// The stock drawer's view model, part 2 (stage 9b, part 4): performance, technicals, financials, shareholding, similar stocks, about the company, and the labels on its news.
// Pure: it picks, orders and formats. Every figure is a field of the engine's one stock answer, passed through Format; a missing one reads Not available. The engine's sentences
// (`message`, `cash_note`, the zones and readings, the reasons in `errors`) are kept as written, and every render escapes them. No figure is worked out here: `at`, `width` and
// `profitWidth` are positions for drawing only and are never printed.
//   SECTIONS                       the drawer's sections in order: {id, title}
//   sections(answer)               -> {ids, lines}: which of them this stock has, and one plain line for what is left out (a fund, a US, UK or Japan stock)
//   performance(result)            -> {state, ranges [{label, low, high, at, lowLabel, highLabel}], rows, circuit, currency}
//   technicals(result)             -> {state, rows [{label, value, note}], asOf}
//   financials(result, kind)       -> {state, kind, kinds [{id, label, on, has}], periods [...], growth, cash, currency}; kind is "quarterly" or "yearly"
//   shareholding(result, index)    -> {state, quarters [{index, label, on}], rows [{label, value, width}], note}
//   similar(result)                -> {state, rows [{symbol, name, price, change, tone}]}
//   about(result)                  -> {state, summary, rows, website {text, link}}
//   labels(item)                   -> {words, tone} of one headline, or null while it has none
//   newsNote(result)               -> {missing, again, note}
//   holding(result, codes, now)    -> {state, rows [{label, value, tone}] per holding, note}: what the engine's holdings answer says about one of these stock codes. "You do not hold this" only when that read was good
// result is one Loader result ({ok, data} or {ok: false, status, message}). Units: change, change_pct, the growth figures and revenue_change are fractions; the shareholding shares are
// percentages; revenue_cr, profit_cr and the cash flows are in crore of `financial_currency` for a US, UK or Japan stock and of rupees for an Indian one.
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var F = link("Format", "../components/format.js"), Stock = link("StockModel", "./stock-model.js"), HF = link("HoldingsFreshness", "./holdings-freshness.js");

  var NA = F.NA, ERROR_TEXT = "Could not load this. Try again.";
  var FUND_LINE = "A fund has no company figures.";
  var FOREIGN_LINE = "Shareholding, similar stocks, announcements, insider trades and fund deals are not shown: they cover Indian stocks only.";
  var LABELS_NOTE = "Labels come from a language model and can be wrong.";
  var WAITING_NOTE = "Some headlines have no label yet.", UNLABELLED_NOTE = "These headlines are not labelled: no language model is set up for news.";
  var SECTIONS = Object.freeze([["price", "Price"], ["chart", "Chart"], ["figures", "Key figures"], ["performance", "Performance"], ["technicals", "Technicals"], ["financials", "Financials"],
    ["shareholding", "Shareholding"], ["similar", "Similar stocks"], ["about", "About the company"], ["news", "News"], ["announcements", "Announcements"], ["insider", "Insider trades"],
    ["funds", "Fund deals"]].map(function (s) { return Object.freeze({id: s[0], title: s[1]}); }));
  var NOT_FOR_A_FUND = ["figures", "financials", "shareholding", "similar", "insider", "funds"];
  var NOT_FOR_FOREIGN = ["shareholding", "similar", "announcements", "insider", "funds"];

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : null; }
  function obj(v) { return isObj(v) ? v : {}; }
  function list(v) { return Array.isArray(v) ? v.filter(isObj) : []; }
  function empty(message) { return {state: "empty", message: message}; }

  // The answer when it can be worded, else {problem} with the state to show: the read failed, or the company's page could not be read and the engine says why. `own` is for the
  // three parts the engine reads from elsewhere (the daily prices, NSE, the index lists): they are often there when the company's page is not, and have their own reason.
  function open(res, own) {
    var d = isObj(res) && res.ok === true && isObj(res.data) && isObj(res.data.price) ? res.data : null;
    if (d === null) return {problem: {state: "error", message: ERROR_TEXT}};
    var why = own ? null : Stock.problem(d);
    return why !== null ? {problem: empty("Could not be read: " + why)} : {data: d, foreign: Stock.foreignOf(d)};
  }
  function part(res, build, own) { var o = open(res, own); return o.problem || build(o.data, o.foreign); }
  function reason(d, key) { return text(obj(d.errors)[key]); }   // what the engine says about the one part it could not read
  function money(foreign) { return foreign ? function (v) { return F.money(v, foreign.currency); } : F.inr; }

  // ---- which sections a stock has -----------------------------------------------------------------------------------------------
  function sections(answer) {
    var d = obj(answer), foreign = Stock.foreignOf(d) !== null, fund = d.fund === true, out = [], lines = [];
    if (fund) { out = out.concat(NOT_FOR_A_FUND); lines.push(FUND_LINE); }
    if (foreign) { out = out.concat(NOT_FOR_FOREIGN); lines.push(FOREIGN_LINE); }
    return {ids: SECTIONS.map(function (s) { return s.id; }).filter(function (id) { return out.indexOf(id) < 0; }), lines: lines};
  }

  // ---- performance --------------------------------------------------------------------------------------------------------------
  // Where the marker sits between the two ends, 0 to 100, for drawing; null (no marker) when a value is missing, the ends are not a range, or the price is outside them.
  function place(value, low, high) {
    if (!isNum(value) || !isNum(low) || !isNum(high) || high <= low || value < low || value > high) return null;
    return (value - low) / (high - low) * 100;
  }

  function circuitOf(d, m) {
    var c = obj(d.circuit), band = text(c.band);
    if (c.state === "band") return {rows: [{label: "Lower circuit", value: m(c.lower)}, {label: "Upper circuit", value: m(c.upper)}], note: "Price band " + (band || NA) + " of the previous close."};
    if (c.state === "none") return {rows: [], note: "This stock has no price band."};
    return {rows: [], note: "The circuit limits are not known."};
  }

  function performance(res) {
    return part(res, function (d, foreign) {
      var p = d.price, w = obj(d.week52), m = money(foreign);
      return {state: "ready", ranges: [
        {label: "Today", lowLabel: "Day low", highLabel: "Day high", low: m(p.day_low), high: m(p.day_high), at: place(p.last, p.day_low, p.day_high)},
        {label: "52 weeks", lowLabel: "52-week low", highLabel: "52-week high", low: m(w.low), high: m(w.high), at: place(p.last, w.low, w.high)}],
        rows: [{label: "Open", value: m(p.open)}, {label: "Previous close", value: m(p.prev_close)}, {label: "Volume", value: F.number(p.volume)}],
        circuit: foreign ? null : circuitOf(d, m), currency: foreign ? currencyWords(foreign.currency) : null};
    });
  }
  function currencyWords(c) { return c === "GBp" || c === "GBX" ? "Prices are in pence." : text(c) ? "Prices are in " + c + "." : "The currency of the prices is not known."; }

  // ---- technicals ---------------------------------------------------------------------------------------------------------------
  // The only readings made here: whether one figure of the answer is above another figure of the same answer.
  function beside(a, b, name) { return !isNum(a) || !isNum(b) ? null : a > b ? "Above " + name : a < b ? "Below " + name : "Level with " + name; }
  function priceBeside(close, average) { return !isNum(close) || !isNum(average) ? null : close > average ? "Price above it" : close < average ? "Price below it" : "Price level with it"; }

  function technicals(res) {
    return part(res, function (d, foreign) {
      var t = obj(d.technicals), m = money(foreign), why = reason(d, "technicals");
      if (t.available !== true) return empty(why ? "Could not be read: " + why : "There is not enough daily price history for these readings.");
      function row(label, value, note) { return {label: label, value: value, note: text(note)}; }
      return {state: "ready", asOf: text(t.as_of) ? F.day(t.as_of) || t.as_of : null, rows: [
        row("RSI (14 days)", F.number(t.rsi14), t.rsi_zone), row("MACD (12, 26)", F.number(t.macd), beside(t.macd, t.macd_signal, "its signal line")), row("MACD signal (9)", F.number(t.macd_signal)),
        row("MACD histogram", F.number(t.macd_hist)), row("ADX (14 days)", F.number(t.adx), t.adx_reading), row("+DI", F.number(t.plus_di)), row("−DI", F.number(t.minus_di)),
        row("50-day average", m(t.ma50), priceBeside(t.close, t.ma50)), row("200-day average", m(t.ma200), priceBeside(t.close, t.ma200))]};
    }, true);
  }

  // ---- financials ---------------------------------------------------------------------------------------------------------------
  var KINDS = [["quarterly", "Quarterly"], ["yearly", "Yearly"]];
  function whole(c) { return c === "GBp" || c === "GBX" ? "GBP" : c; }

  // The line about the currency of the statements: null when it is the one the prices are in.
  function statementCurrency(d, foreign) {
    if (!foreign) return null;
    var c = text(d.financial_currency);
    if (!c) return "The currency of these figures is not known, so they are not shown.";
    if (c === foreign.currency) return null;
    return "These figures are in " + c + (c === whole(foreign.currency) ? "; the share price is in pence." : ", the currency the company reports in. The share price is in " + (foreign.currency === null ? "a currency that is not known" : whole(foreign.currency) !== foreign.currency ? "pence" : foreign.currency) + ".");
  }

  function widest(rows) {
    return rows.reduce(function (most, r) { return [r.revenue_cr, r.profit_cr].reduce(function (n, v) { return isNum(v) ? Math.max(n, Math.abs(v)) : n; }, most); }, 0);
  }
  function widthOf(v, most) { return isNum(v) && most > 0 ? Math.abs(v) / most * 100 : null; }

  function financials(res, kind) {
    return part(res, function (d, foreign) {
      var f = obj(d.financials), have = {quarterly: list(f.quarterly), yearly: list(f.yearly)}, currency = foreign ? text(d.financial_currency) : "INR";
      var big = function (v) { return F.large(v, currency); };
      var asked = kind === "yearly" ? "yearly" : "quarterly", other = asked === "yearly" ? "quarterly" : "yearly", pick = !have[asked].length && have[other].length ? other : asked;
      var rows = have[pick], most = widest(rows), g = obj(f.growth), q = obj(d.fundamentals);
      var periods = rows.map(function (r, i) {
        var before = i > 0 ? text(rows[i - 1].label) : null, rc = F.signed(r.revenue_change, "pct"), pc = F.signed(r.profit_change, "pct");
        return {label: text(r.label) || NA, revenue: big(r.revenue_cr), profit: big(r.profit_cr), loss: isNum(r.profit_cr) && r.profit_cr < 0, before: before,
          revenueChange: rc.text, revenueTone: rc.tone, profitChange: pc.text, profitTone: pc.tone, width: widthOf(r.revenue_cr, most), profitWidth: widthOf(r.profit_cr, most)};
      });
      var growth = [["Revenue", obj(g.revenue)], ["Profit", obj(g.profit)]].map(function (x) {
        var one = F.signed(x[1].y1, "pct"), three = F.signed(x[1].cagr3, "pct");
        return {label: x[0], year: one.text, yearTone: one.tone, three: three.text, threeTone: three.tone};
      });
      var cash = {rows: [{label: "Operating cash flow", value: big(q.operating_cash_cr)}, {label: "Free cash flow", value: big(q.free_cash_cr)}, {label: "Market cap to operating cash flow", value: F.number(q.price_to_cash)},
        {label: "Market cap to free cash flow", value: F.number(q.price_to_free_cash)}], note: text(q.cash_note)};
      return {state: periods.length ? "ready" : "empty", message: periods.length ? null : "No income statements were found for this stock.", kind: pick,
        kinds: KINDS.map(function (k) { return {id: k[0], label: k[1], on: k[0] === pick, has: have[k[0]].length > 0}; }), periods: periods, growth: growth, cash: cash, currency: statementCurrency(d, foreign)};
    });
  }

  // How many companies the industry P/E rests on, in one line; null when the engine gives no industry P/E.
  function industryNote(res) {
    var o = open(res);
    if (o.problem || !isNum(obj(o.data.fundamentals).industry_pe) || !isNum(o.data.industry_pe_n)) return null;
    return "The industry P/E is the middle value of " + F.number(o.data.industry_pe_n) + " companies in the same industry.";
  }

  // ---- shareholding -------------------------------------------------------------------------------------------------------------
  var HOLDERS = [["Promoters", "promoters"], ["Foreign institutions", "fii"], ["Domestic institutions", "dii"], ["Public", "public"]];
  function shareholding(res, index) {
    return part(res, function (d) {
      var s = obj(d.shareholding), quarters = list(s.quarters), why = reason(d, "shareholding");
      if (s.state !== "ok" || !quarters.length) return {state: "empty", message: text(s.message) || "Shareholding is not available.", detail: why};
      var i = Math.floor(index) === index && index >= 0 && index < quarters.length ? index : 0, q = quarters[i];   // the newest quarter first, as the engine orders them
      return {state: "ready", index: i, quarters: quarters.map(function (x, k) { return {index: k, label: text(x.label) || NA, on: k === i}; }),
        rows: HOLDERS.map(function (h) { var v = q[h[1]], ok = isNum(v) && F.number(v) !== NA; return {label: h[0], value: ok ? F.number(v) + "%" : NA, width: ok && v >= 0 && v <= 100 ? v : null}; }),
        note: "From the company's filing with NSE for the quarter that ended on " + (text(q.date) || "a date that is not known") + "."};
    }, true);
  }

  // ---- similar stocks, about ----------------------------------------------------------------------------------------------------
  function similar(res) {
    return part(res, function (d) {
      var why = reason(d, "similar"), rows = list(d.similar).filter(function (r) { return text(r.symbol); }).map(function (r) {
        var c = F.signed(r.change_pct, "pct");
        return {symbol: r.symbol, name: text(r.name) || NA, price: F.inr(r.price), change: c.text, tone: c.tone};
      });
      if (!rows.length) return empty(why ? "Could not be read: " + why : "No stocks of the same industry were found.");
      return {state: "ready", rows: rows};
    }, true);
  }

  function about(res) {
    return part(res, function (d) {
      var a = obj(d.about), site = text(a.website), industry = text(a.industry) || text(a.nse_industry);
      if (!text(a.summary) && !text(a.sector) && !industry && !site) return empty("No company profile was found.");
      return {state: "ready", summary: text(a.summary), rows: [{label: "Sector", value: text(a.sector) || NA}, {label: "Industry", value: industry || NA}], website: site ? {text: site, link: Stock.safeLink(site)} : null};
    });
  }

  // ---- the labels on news -------------------------------------------------------------------------------------------------------
  var TONES = {positive: "profit", negative: "loss", neutral: "flat"};
  function words(v) { var t = text(v); if (t === null) return null; t = t.replace(/_/g, " "); return t.charAt(0).toUpperCase() + t.slice(1); }   // "order_win" reads "Order win"
  function labels(item) {
    var i = obj(item), sentiment = words(i.sentiment), event = words(i.event), sure = text(i.confidence);
    if (sentiment === null) return null;
    return {words: [sentiment, event, sure === null ? null : sure + " confidence"].filter(function (x) { return x !== null; }), tone: Object.prototype.hasOwnProperty.call(TONES, i.sentiment) ? TONES[i.sentiment] : "none"};
  }

  // The line under the headlines, and whether to offer "Read again": only while a label is missing and something may still add it. The engine labels in the background after a read.
  function newsNote(res) {
    var d = isObj(res) && res.ok === true && isObj(res.data) ? res.data : null, items = d ? list(d.items) : [];
    var missing = items.filter(function (i) { return labels(i) === null; }).length, some = missing < items.length, none = d !== null && d.tagger === "none";
    return {missing: missing, again: missing > 0 && !none, note: !items.length ? null : [some ? LABELS_NOTE : null, missing === 0 ? null : none && !some ? UNLABELLED_NOTE : WAITING_NOTE].filter(Boolean).join(" ")};
  }

  // ---- what you hold of it, from the engine's holdings answer (read on a press only) ---------------------------------------------
  function holding(res, codes, now) {
    var d = isObj(res) && res.ok === true && isObj(res.data) ? res.data : null, want = (Array.isArray(codes) ? codes : []).filter(text).map(function (c) { return c.trim().toUpperCase(); });
    if (d === null) return {state: "error", message: "Your holdings could not be read."};
    if (d.linked === false) return empty("Groww is not linked, so there are no holdings to show.");
    var why = text(d.error);
    if (why !== null || d.linked !== true || !Array.isArray(d.holdings)) return empty("Your holdings could not be read" + (why === null ? "." : ": " + why));
    var saved = d.source === "saved", read = HF.statement(d, HF.assess(d, null, now), now);   // the Portfolio page's own sentence for where the figures come from
    var mine = list(d.holdings).filter(function (h) { return text(h.symbol) && want.indexOf(h.symbol.trim().toUpperCase()) >= 0; });
    if (!mine.length) return {state: "none", message: saved ? "Not in the holdings saved " + F.ist(d.saved_at, now) + "." : "You do not hold this in Groww.", note: read + (want.length ? " Looked for " + want.join(" or ") + "." : "")};
    return {state: "ready", note: read, rows: mine.map(function (h) {
      var pl = F.signed(h.pl, "inr"), pct = F.signed(h.pl_pct, "pct");
      return [{label: "Shares", value: F.number(h.qty)}, {label: "Average price", value: F.inr(h.avg_price)}, {label: "Value", value: F.inr(h.value)}, {label: "Profit or loss", value: pl.text, tone: pl.tone}, {label: "Return", value: pct.text, tone: pct.tone}];
    })};
  }

  publish("StockMoreModel", Object.freeze({SECTIONS: SECTIONS, sections: sections, performance: performance, technicals: technicals, financials: financials, industryNote: industryNote, shareholding: shareholding,
    similar: similar, about: about, labels: labels, newsNote: newsNote, holding: holding, FUND_LINE: FUND_LINE, FOREIGN_LINE: FOREIGN_LINE, LABELS_NOTE: LABELS_NOTE, WAITING_NOTE: WAITING_NOTE, UNLABELLED_NOTE: UNLABELLED_NOTE}));
})();
