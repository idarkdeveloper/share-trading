// The Deals and orders page, part 2: the view model of the order history, the disclosed deals, promoter and director buying, and the funds'
// bulk and block deals. Pure: it picks, counts, sorts, filters and formats; it never adds, subtracts, multiplies or divides a money figure.
// Every figure is a field the engine supplied (a trade's net and pct, an order's filled_avg_price and notional, a book row's value, qty and
// avg_price, the books' min_value) passed through Format, so a missing, null, non-finite or numeric-string value reads Not available.
// Units (engine facts 19, 20, 22, 23): a trade's pct and a worst dip's pct are ALREADY percentages (Format.signed(x, "percent")); a deal's size is
// text and is shown exactly as the engine wrote it, never read as rupees. The model returns text and facts, never HTML: every draw escapes.
//   orders(raw {state, worst}, view, now, limit?)    -> {state, message?, note, view, summary, columns, rows, total, shown, emptyMessage?}
//   deals(raw {state}, filters, now, limit?)         -> {state, message?, note, options, filters, groups, total, shown, all, staleNote?, emptyMessage?}
//   insider(raw {insider}, all, now)                 -> {state, message?, note, line, stale, late, columns, rows, more, emptyMessage?}
//   funds(raw {funds}, side, all, now)               -> the same, filtered by side ("all", "buy", "sell")
//   fromAddress(params) / toAddress(view, funds, filters): the page's choices as they are kept in the address (state/address.js)
// raw holds one Loader result per route ({ok, data} or {ok: false, status, message}). `now` is the page's clock in ms, the one Format.ist is given.
// A cell is {text, lead?, tail?, href?, sub?, note?, tone?, title?}: the page draws lead, the (linked) text, tail, then sub and note on their own lines.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;
  var Addr = isNode ? require("../state/address.js") : window.IDEV.Address;

  var NA = F.NA, ERROR_TEXT = "Could not load this. Try again.";
  var DEALS_NOTE = "Inputs to research, not recommendations.";
  var ORDERS_NOTE = "Real orders at Groww · IST";
  var NO_DATA = "No data yet: the watch service reads these every 15 minutes.";
  var PAGE = 20, TOP = 10, MAX_ENGINE_TEXT = 300;
  var DATES = ["Last 2 days", "Last 7 days", "Older than 7 days"], ANALYSIS = ["New", "Analysed"];
  var MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var SYMBOL = /^[A-Z0-9&.\-]{1,20}$/, STOCK_TEXT = /^[A-Za-z0-9&.\-]{1,20}$/;
  var has = Object.prototype.hasOwnProperty;

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function pos(v) { return isNum(v) && v > 0; }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : null; }
  function dataOf(r) { return isObj(r) && r.ok === true && isObj(r.data) ? r.data : null; }
  function own(o, k) { return isObj(o) && has.call(o, k) ? o[k] : undefined; }
  function clip(s) { var a = Array.from(s); return a.length > MAX_ENGINE_TEXT ? a.slice(0, MAX_ENGINE_TEXT).join("") + "…" : s; }
  function failed(extra) { var o = {state: "error", message: ERROR_TEXT}; Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; }); return o; }

  // ---- days ---------------------------------------------------------------------------------------------------------------------
  // "2026-12-12" -> {y, m, d} for a real calendar day, else null. A deal's and a book row's dates are days with no time.
  function dayParts(v) {
    var m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3], c = new Date(Date.UTC(y, mo - 1, d));
    return c.getUTCFullYear() === y && c.getUTCMonth() === mo - 1 && c.getUTCDate() === d ? {y: y, m: mo, d: d, n: Math.round(c.getTime() / 86400000)} : null;
  }
  function dayText(v) { var p = dayParts(v); return p ? p.d + " " + MONTH[p.m - 1] + " " + p.y : null; }
  // The India calendar day of an instant, as the day number the days above use. India keeps one offset all year, so this is a plain shift.
  function istDayNumber(ms) { return typeof ms === "number" && isFinite(ms) ? Math.floor((ms + 19800000) / 86400000) : null; }

  // ---- cells --------------------------------------------------------------------------------------------------------------------
  function cell(t, o) { var c = {text: t}; if (o) Object.keys(o).forEach(function (k) { if (o[k] !== undefined && o[k] !== null && o[k] !== "") c[k] = o[k]; }); return c; }
  function symCell(sym, inline) {
    var t = text(sym);
    if (!t) return cell(NA, {inline: inline});
    var up = t.trim().toUpperCase();
    return cell(t, {href: SYMBOL.test(up) ? Addr.build("research", {stock: up}) : null, inline: inline});   // inline: a short line beside the link, not under it
  }
  function plain(v) { return cell(F.shown(v)); }
  function timeText(v, now) { return F.ist(v, now); }

  // ---- order history ------------------------------------------------------------------------------------------------------------
  var TRADE_COLUMNS = [
    {key: "stock", label: "Stock", align: "left", sticky: true}, {key: "pl", label: "Profit or loss", align: "right", important: true},
    {key: "status", label: "Status", align: "left"}, {key: "qty", label: "Qty", align: "right"}, {key: "buy", label: "Buy price", align: "right"},
    {key: "sold", label: "Sold or now", align: "right"}, {key: "date", label: "Date", align: "left"}];   // Why, Worst dip and Exit are a full-width line under each trade (row.notes)
  var ORDER_COLUMNS = [
    {key: "order", label: "Order", align: "left", sticky: true}, {key: "status", label: "Status", align: "left", important: true},
    {key: "price", label: "Price", align: "right"}, {key: "value", label: "Value", align: "right"}, {key: "charges", label: "Charges", align: "right"},
    {key: "time", label: "Time", align: "left"}];

  function summaryOf(tv) {
    var s = isObj(tv.summary) ? tv.summary : {};
    var realised = F.signed(s.realised, "inr");
    var known = s.unrealised_known === true, unreal = known ? F.signed(s.unrealised, "inr") : {text: NA, tone: "none"};
    var charges = s.charges === null || s.charges === undefined ? "Not reported by Groww" : F.inr(s.charges);
    var counts = isNum(s.closed) && isNum(s.open) && s.closed >= 0 && s.open >= 0;
    return [
      {label: "Realised", value: realised.text, tone: realised.tone, sub: [isNum(s.closed) ? s.closed + " closed" : null, s.charges === null || s.charges === undefined ? "before charges" : null].filter(Boolean).join(" · ") || null},
      {label: "Unrealised", value: unreal.text, tone: unreal.tone, sub: known ? "Open trades, price move only" : "A held share has no current price"},
      {label: "Charges", value: charges, tone: "none", sub: null},
      {label: "Trades", value: counts ? String(s.closed + s.open) : NA, tone: "none", sub: counts ? s.closed + " closed, " + s.open + " open" : null}];
  }

  function worstNote(t, worst) {
    if (!worst) return null;   // not asked yet, or the read failed: the note is left out, nothing else changes
    var data = dataOf(worst), map = data ? own(data, "worst") : undefined;
    if (!isObj(map)) return null;
    var e = own(map, t.key);
    if (!isObj(e)) return {label: "Worst dip", text: NA, title: "The engine looks up at most 25 stocks at a time."};
    if (e.ok !== true) return {label: "Worst dip", text: NA, title: text(e.why) || ""};
    if (e.never === true) return {label: "Worst dip", text: "never below your buy price"};
    var pct = F.signed(e.pct, "percent");
    if (pct.text === NA) return {label: "Worst dip", text: NA};
    var on = dayText(e.on);
    return {label: "Worst dip", text: pct.text + " (" + F.inr(e.px) + (on ? " on " + on : "") + ")"};
  }

  function tradeRow(t, worst, now) {
    var closed = t.kind === "closed", open = t.kind === "open";
    var net = isNum(t.net) ? F.signed(t.net, "inr") : null;
    var pct = net ? F.signed(t.pct, "percent") : null;
    var plNote = !net ? null : open ? "price move only, before charges" : isNum(t.fees) ? "after charges" : t.live === true ? "charges not reported by Groww" : "charges not known";
    var reason = text(t.reason);
    var notes = [{label: "Why", text: text(own(t.why, "text")) || NA}];
    var w = worstNote(t, worst);
    if (w) notes.push(w);
    if (closed) notes.push({label: "Exit", text: text(own(t.exit, "text")) || NA});
    var price = closed ? F.inr(t.sell_px) : open ? F.inr(t.now_px) : NA;
    return {key: text(t.key) || "", kind: closed ? "closed" : open ? "open" : "unknown", cells: {
      stock: symCell(t.symbol),
      pl: cell(net ? net.text : NA, {sub: pct ? pct.text : null, note: plNote, tone: net ? net.tone : "none"}),
      status: cell(closed ? "Closed" + (reason ? " · " + reason : "") : open ? "Open" : NA, {tone: closed && reason === "stop-loss" ? "warning" : "none"}),
      qty: cell(F.number(t.qty)),
      buy: cell(F.inr(t.buy_px)),
      sold: cell(price, {sub: price === NA ? null : closed ? "sold" : "now"}),
      date: cell(timeText(t.at, now), {sub: closed ? (F.isTime(t.buy_at) ? "Bought " + timeText(t.buy_at, now) : "Buy time not known") : null}),
      notes: {text: "", lines: notes}}, notes: notes};
  }

  var STATUS_TONE = {filled: "profit", partial: "warning", open: "warning", failed: "loss"};
  function orderStatus(o) {
    var s = typeof o.status === "string" ? o.status : "";
    if (s === "filled") return {word: "Confirmed", tone: STATUS_TONE.filled, detail: null};
    if (s === "partial") return {word: "Confirmed: part filled" + (isNum(o.filled_quantity) && isNum(o.qty) ? " (" + F.number(o.filled_quantity) + " of " + F.number(o.qty) + ")" : ""), tone: STATUS_TONE.partial, detail: null};
    if (s === "open") return {word: "Submitted", tone: STATUS_TONE.open, detail: null};
    if (s === "failed") return {word: "Rejected", tone: STATUS_TONE.failed, detail: text(o.remark) || text(o.error)};
    var ref = text(o.order_reference_id) || text(o.groww_order_id) || NA;
    return {word: "Unknown: " + (text(s) || NA) + " · reference " + ref, tone: "warning", detail: null};
  }

  function orderRow(o, i, now) {
    var st = orderStatus(o), side = o.side === "buy" ? "▲ Buy" : o.side === "sell" ? "▼ Sell" : text(o.side) || NA;
    var s = typeof o.status === "string" ? o.status : "";
    var sym = symCell(o.symbol);
    var priceNote = pos(o.filled_avg_price) && !pos(o.average_fill_price) ? "limit price" : null;
    var valueNote = !pos(o.notional) ? null : s === "failed" ? "not filled" : s === "open" ? "if filled" : s === "partial" ? "filled part" : null;
    return {key: text(o.groww_order_id) || text(o.order_reference_id) || "row" + i, cells: {
      order: Object.assign({}, sym, {lead: side + " ", tail: isNum(o.qty) ? " × " + F.number(o.qty) : null}),
      status: cell(st.word, {tone: st.tone, sub: st.detail}),
      price: cell(pos(o.filled_avg_price) ? F.inr(o.filled_avg_price) : NA, {note: priceNote}),
      value: cell(pos(o.notional) ? F.inr(o.notional) : NA, {note: valueNote}),
      charges: cell(isNum(o.fees) ? F.inr(o.fees) : "Not reported by Groww"),
      time: cell(timeText(o.at, now))}};
  }

  function orders(raw, view, now, limit) {
    var v = view === "all" ? "all" : "trades";
    var st = dataOf(isObj(raw) ? raw.state : null);
    if (!st) return failed({view: v});
    var tv = isObj(st.trade_view) && Array.isArray(st.trade_view.trades) ? st.trade_view : null;
    var list = Array.isArray(st.orders) ? st.orders : null;
    var live = st.page === "live" || st.page === undefined;
    var note = live ? ORDERS_NOTE : "Not the Live page: these are not real Groww orders · IST";
    var need = v === "all" ? list : tv && tv.trades;
    if (!need) return failed({view: v});
    var base = {note: note, view: v, summary: tv ? summaryOf(tv) : []};
    var rows = v === "all" ? list.filter(isObj).map(function (o, i) { return orderRow(o, i, now); })
      : tv.trades.filter(isObj).map(function (t) { return tradeRow(t, isObj(raw) ? raw.worst : null, now); });
    var otherEmpty = v === "all" ? !tv || tv.trades.length === 0 : !list || list.length === 0;
    base.columns = v === "all" ? ORDER_COLUMNS : TRADE_COLUMNS;
    var cap = isNum(limit) && limit > 0 ? Math.floor(limit) : PAGE;
    base.total = rows.length; base.rows = rows.slice(0, cap); base.shown = base.rows.length;   // twenty at a time, whichever view
    if (rows.length === 0) {
      var msg = v === "all" ? "No orders yet." : "No trades yet.";
      if (otherEmpty) return Object.assign(base, {state: "empty", message: v === "all" ? "No orders yet." : "No orders or trades yet."});
      return Object.assign(base, {state: "ready", emptyMessage: msg});
    }
    return Object.assign(base, {state: "ready"});
  }

  // ---- the address: filters and choices kept in "#deals?side=Sell&view=all" ---------------------------------------------------------
  function freeText(v) { return typeof v === "string" && v !== "" && Array.from(v).length <= 80 && !/[\u0000-\u001f\u007f-\u009f]/.test(v) ? v : ""; }
  function fromAddress(params) {
    var p = isObj(params) ? params : {};
    var stock = typeof p.stock === "string" && STOCK_TEXT.test(p.stock) ? p.stock.toUpperCase() : "";
    return {view: p.view === "all" ? "all" : "trades", funds: p.funds === "buy" || p.funds === "sell" ? p.funds : "all",
      filters: {investor: freeText(p.investor), side: freeText(p.side), exchange: freeText(p.exchange), stock: stock,
        date: DATES.indexOf(p.date) >= 0 ? p.date : "", analysis: ANALYSIS.indexOf(p.analysis) >= 0 ? p.analysis : ""}};
  }
  function toAddress(view, funds, filters) {
    var out = {}, f = isObj(filters) ? filters : {};
    if (view === "all") out.view = "all";
    if (funds === "buy" || funds === "sell") out.funds = funds;
    ["investor", "side", "exchange"].forEach(function (k) { if (freeText(f[k])) out[k] = f[k]; });
    if (typeof f.stock === "string" && STOCK_TEXT.test(f.stock)) out.stock = f.stock;   // half-typed or odd text never reaches the address
    if (DATES.indexOf(f.date) >= 0) out.date = f.date;
    if (ANALYSIS.indexOf(f.analysis) >= 0) out.analysis = f.analysis;
    return out;
  }

  // ---- disclosed deals ----------------------------------------------------------------------------------------------------------
  function sideOf(tr) {
    if (tr === "Purchase") return {word: "Buy", arrow: "▲", tone: "none", known: true};
    if (tr === "Sale") return {word: "Sell", arrow: "▼", tone: "none", known: true};
    return {word: text(tr) || NA, arrow: "", tone: "none", known: false};   // a raw code the engine did not map is shown as written, in a muted badge
  }

  function dealRow(d, i, today) {
    var side = sideOf(d.transaction), dp = dayParts(d.transaction_date), who = Array.isArray(d.who) ? d.who.filter(function (n) { return text(n); }) : [];
    var inv = text(d.investor), reported = dayText(d.report_date);
    var status = d.status === "new" ? "New" : d.status === "analysed" ? "Analysed" : text(d.status);
    return {key: text(d.key) || "deal" + i, index: i, symbol: text(d.ticker) || NA, investor: inv || NA, who: who, side: side, size: text(d.size) ? d.size : NA, source: text(d.source),
      exchange: text(d.exchange), dayKey: dp ? d.transaction_date : null, age: dp && today !== null ? today - dp.n : null, analysis: status || NA, analysed: d.status === "analysed",
      cells: {
        stock: symCell(d.ticker),
        side: cell(side.word, {lead: side.arrow ? side.arrow + " " : null, tone: side.tone, badge: side.known ? null : "muted"}),
        size: cell(text(d.size) ? d.size : NA),
        investor: cell(inv || NA, {sub: who.length && (who.length > 1 || who[0] !== inv) ? "Followed: " + who.join(", ") : null}),
        exchange: cell(text(d.exchange) || NA, {sub: text(d.source)}),
        date: cell(dp ? dayText(d.transaction_date) : "date not known", {sub: reported && d.report_date !== d.transaction_date ? "reported " + reported : null}),
        analysis: cell(status || NA, {badge: d.status === "new" ? "info" : null})}};
  }

  function distinct(values) {
    var seen = {}, out = [];
    values.forEach(function (v) { if (v && !has.call(seen, v)) { seen[v] = true; out.push(v); } });
    return out.sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0; });
  }

  function inLastDays(age, choice) {
    if (age === null) return false;   // a deal with no usable date is in none of the date choices
    var n = age < 0 ? 0 : age;
    return choice === "Last 2 days" ? n <= 1 : choice === "Last 7 days" ? n <= 7 : n > 7;
  }

  function dealMatches(r, f) {
    if (f.investor && !(r.who.indexOf(f.investor) >= 0 || (r.investor === f.investor))) return false;
    if (f.side && r.side.word !== f.side) return false;
    if (f.exchange && r.exchange !== f.exchange) return false;
    if (f.stock && r.symbol.toUpperCase().indexOf(f.stock.toUpperCase()) < 0) return false;
    if (f.date && !inLastDays(r.age, f.date)) return false;
    if (f.analysis && r.analysis !== f.analysis) return false;
    return true;
  }

  var DEAL_COLUMNS = [
    {key: "stock", label: "Stock", align: "left", sticky: true}, {key: "side", label: "Side", align: "left", important: true}, {key: "size", label: "Size", align: "left"},
    {key: "investor", label: "Investor", align: "left"}, {key: "exchange", label: "Exchange", align: "left"}, {key: "date", label: "Date", align: "left"},
    {key: "analysis", label: "Analysis", align: "left"}];

  function deals(raw, filters, now, limit) {
    var st = dataOf(isObj(raw) ? raw.state : null);
    if (!st || !Array.isArray(st.deals)) return failed({});
    var err = text(st.deals_error) ? clip(st.deals_error) : null;
    var list = st.deals.filter(isObj);
    if (list.length === 0) return {state: "empty", note: DEALS_NOTE, message: err ? "Deals could not be read: " + err : "No disclosed deals by the investors you follow."};
    var stamp = F.toMs(st.now), today = istDayNumber(stamp !== null ? stamp : now);
    var rows = list.map(function (d, i) { return dealRow(d, i, today); });
    var options = {
      investor: distinct([].concat.apply([], rows.map(function (r) { return r.who.length ? r.who : [r.investor === NA ? "" : r.investor]; }))),
      side: distinct(rows.map(function (r) { return r.side.word === NA ? "" : r.side.word; })), exchange: distinct(rows.map(function (r) { return r.exchange || ""; })),
      date: DATES.slice(), analysis: ANALYSIS.slice()};
    var f = isObj(filters) ? filters : {}, eff = {};
    ["investor", "side", "exchange"].forEach(function (k) { eff[k] = typeof f[k] === "string" && options[k].indexOf(f[k]) >= 0 ? f[k] : ""; });   // a value the deals do not hold is ignored
    eff.stock = typeof f.stock === "string" && STOCK_TEXT.test(f.stock) ? f.stock : "";
    eff.date = DATES.indexOf(f.date) >= 0 ? f.date : "";
    eff.analysis = ANALYSIS.indexOf(f.analysis) >= 0 ? f.analysis : "";
    var kept = rows.filter(function (r) { return dealMatches(r, eff); });
    var sorted = kept.map(function (r, i) { return {r: r, i: i}; }).sort(function (a, b) {   // newest day first; no usable date last; ties keep the engine's order
      var x = a.r.dayKey, y = b.r.dayKey;
      if (x === y) return a.i - b.i;
      if (x === null) return 1;
      if (y === null) return -1;
      return x > y ? -1 : 1;
    }).map(function (x) { return x.r; });
    var cap = isNum(limit) && limit > 0 ? Math.floor(limit) : PAGE, shown = sorted.slice(0, cap), groups = [], perDay = {};
    sorted.forEach(function (r) { var k = r.dayKey === null ? "none" : r.dayKey; perDay[k] = (perDay[k] || 0) + 1; });   // the day's rows after the filters, not only the ones shown
    shown.forEach(function (r) {
      var g = groups.length ? groups[groups.length - 1] : null;
      if (!g || g.day !== r.dayKey) {
        var label = r.dayKey === null ? "Date not known" : (r.age === 0 ? "Today · " : r.age === 1 ? "Yesterday · " : "") + dayText(r.dayKey);
        g = {day: r.dayKey, label: label, rows: [], count: perDay[r.dayKey === null ? "none" : r.dayKey]};
        groups.push(g);
      }
      g.rows.push(r);
    });
    groups.forEach(function (g) { g.more = g.rows.length < g.count; });   // the cap cuts this day: more of it below the button
    var out = {state: "ready", note: DEALS_NOTE, options: options, filters: eff, columns: DEAL_COLUMNS, groups: groups, total: sorted.length, shown: shown.length, all: rows.length};
    if (err) out.staleNote = "The last deal read failed: " + err + ". These deals are from an earlier read.";
    if (sorted.length === 0) out.emptyMessage = "No deal matches these filters. Change or remove a filter to see more.";
    return out;
  }

  // ---- promoter and director buying, and the funds ------------------------------------------------------------------------------
  var INSIDER_COLUMNS = [
    {key: "stock", label: "Stock", align: "left", sticky: true}, {key: "value", label: "Bought", align: "right", important: true},
    {key: "person", label: "Person", align: "left"}, {key: "avg", label: "Avg price", align: "right"}, {key: "when", label: "When", align: "left"}];
  var FUND_COLUMNS = [
    {key: "stock", label: "Stock", align: "left", sticky: true}, {key: "deal", label: "Deal", align: "right", important: true},
    {key: "fund", label: "Fund", align: "left"}, {key: "avg", label: "Avg price", align: "right"}, {key: "when", label: "When", align: "left"}];

  function whenCell(first, last, count, noun) {
    var a = dayText(first), b = dayText(last), t = a && b ? (first === last ? b : a + " to " + b) : b || a || "date not known";
    return cell(t, {sub: isNum(count) && count > 1 ? count + " " + noun : null});
  }

  function qtyText(q) { return pos(q) ? F.number(q) + " sh" : null; }

  function insiderRow(g) {
    return {key: [text(g.symbol), text(g.person), text(g.first)].join("|"), cells: {
      stock: symCell(g.symbol, text(g.company)),
      value: cell(pos(g.value) ? F.inr(g.value) : NA, {sub: qtyText(g.qty)}),
      person: cell(text(g.person) || NA, {sub: text(g.who)}),
      avg: cell(pos(g.avg_price) ? F.inr(g.avg_price) : NA),
      when: whenCell(g.first, g.last, g.trades, "filings")}};
  }

  function fundRow(g) {
    var buy = g.side === "buy", sell = g.side === "sell";
    var ex = Array.isArray(g.exchanges) ? g.exchanges.filter(function (e) { return text(e); }).join(" + ") : "";
    var sub = ex;
    return {key: [text(g.symbol), text(g.client), text(g.side), text(g.first)].join("|"), side: buy ? "buy" : sell ? "sell" : "other", cells: {
      stock: symCell(g.symbol, text(g.company)),
      deal: cell(pos(g.value) ? F.inr(g.value) : NA, {lead: buy ? "▲ Bought " : sell ? "▼ Sold " : null, sub: qtyText(g.qty)}),
      fund: cell(text(g.client) || NA, {sub: sub || null}),
      avg: cell(pos(g.avg_price) ? F.inr(g.avg_price) : NA),
      when: whenCell(g.first, g.last, g.deals, "deals")}};
  }

  function book(raw, key, all, now, o) {
    var d = dataOf(isObj(raw) ? raw[key] : null);
    if (!d) return failed({note: DEALS_NOTE});
    var errText = text(d.error) ? clip(d.error) : null, hasUpdated = typeof d.updated === "string" && text(d.updated) !== null;
    if (!hasUpdated) return {state: "empty", note: DEALS_NOTE, message: errText ? errText : NO_DATA};
    if (!Array.isArray(d.notable)) return failed({note: DEALS_NOTE});
    var when = timeText(d.updated, now);
    var line = [pos(d.min_value) ? o.minLead + F.inr(d.min_value) + " or more" : o.minNone, pos(d.days) ? "last " + F.number(d.days) + " days" : "period not available", "updated " + when].join(" · ");
    var rows = d.notable.filter(isObj).map(o.row);
    return {state: "ready", note: DEALS_NOTE, line: o.prefix ? o.prefix + line : line, stale: errText ? "The last update failed: " + errText + ". These rows are from " + when + "." : null,
      columns: o.columns, rows: rows, all: all === true, books: d};
  }

  function insider(raw, all, now) {
    var b = book(raw, "insider", all, now, {minLead: "Buys of ", minNone: "Buys (minimum size not available)", row: insiderRow, columns: INSIDER_COLUMNS});
    return b.state === "ready" ? trim(b, all, "No insider purchase of the engine's minimum size in this period.") : b;
  }

  function funds(raw, side, all, now) {
    var s = side === "buy" || side === "sell" ? side : "all";
    var b = book(raw, "funds", all, now, {minLead: "Deals of ", minNone: "Deals (minimum size not available)", row: fundRow, columns: FUND_COLUMNS});
    if (b.state !== "ready") return b;
    var total = b.rows.length;
    b.rows = s === "all" ? b.rows : b.rows.filter(function (r) { return r.side === s; });
    var out = trim(b, all, s === "all" ? "No institutional deal of the engine's minimum size in this period." : "No institutional " + (s === "buy" ? "buy" : "sale") + " of the engine's minimum size in this period.");
    out.side = s; out.everything = total;
    return out;
  }

  function trim(b, all, emptyMessage) {
    var total = b.rows.length;
    var out = Object.assign({}, b);
    delete out.books;
    out.rows = all === true ? b.rows : b.rows.slice(0, TOP);
    out.more = {shown: out.rows.length, total: total};
    if (total === 0) out.emptyMessage = emptyMessage;
    return out;
  }

  var api = {orders: orders, deals: deals, insider: insider, funds: funds, fromAddress: fromAddress, toAddress: toAddress, DATES: DATES, ANALYSIS: ANALYSIS, PAGE: PAGE, TOP: TOP,
    DEALS_NOTE: DEALS_NOTE, ORDERS_NOTE: ORDERS_NOTE, NO_DATA: NO_DATA, ERROR_TEXT: ERROR_TEXT};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.DealsModel = api; }
})();
