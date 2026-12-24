// The practice side's view model (stage 9b, part 1). Pure: it picks, orders and words what the engine already says about the practice account. It never adds, subtracts,
// multiplies or divides a money figure: every figure shown is one field of the engine's answer passed through Format, so a missing, null or non-number value reads
// Not available. The practice account's totals (invested, value now, the profit or loss on open positions) are the engine's own `open_totals`; when the engine says it has
// none (a position with no price) the stat reads Not available with the engine's own count of positions without a price, and when the key is absent (an older engine) the
// stat is not supplied and the page leaves it out. Where today's page worked a figure out in the browser and the engine sends none (a row's invested amount, the total of
// the stop-loss sales) this file shows Not available and says the figure is not supplied (supplied: false) rather than work it out.
// Engine text (a refusal, a copy or sale message, the tax notes, an order's note) is kept exactly as given: the page escapes it, and this file builds no markup. No DOM, no
// network, no storage, no clock of its own (a time is shown with the `now` it is given, in IST). It names no engine address: a request body is data, the service sends it.
//   portfolio(raw, now)                 {state, stats, tax, columns, rows, countText, emptyMessage, stopsNote, canClose}   raw: a Loader result of the practice state
//   waiting(raw, now)                   {state, title, note, columns, rows}: waiting first, then the closed ones; canCancel on a waiting row only
//   stopSales(raw, now)                 {state, title, countText, columns, rows, footnote}
//   order(draft, opts)                  {ok: false, problem} or {ok: true, body, facts}; draft {symbol, side, amount, shares, priceType, limitPrice, validity, stopType, stopValue};
//                                       opts {lookup: the look-up answer for the symbol, override: true only on the resend the person confirmed}
//   orderNote(priceType, side)          the line under the order form
//   stopBody(symbol, type, value)       {ok: false, problem} or {ok: true, body} for the stop editor
//   cancelBody(id) / closeBody(symbol) / previewBody(symbol, shares, held, source) / sellBody(preview, typed, held) / copyBody(again, flags)
//   confirmOrder(body, lookup) / confirmFilter(body, failure) / confirmClose(row) / confirmSell(preview, typed) / confirmReset(raw) / confirmResetGroww(raw, holdings)
//   confirmCopy(raw, counts) / confirmCopyAgain(failure, counts)     each the input of ConfirmationDialog.model: {title, body, rows, confirmLabel}, no typed word
//   sellPreview(answer, typed)          {state, symbol, basis, stats, lines, disclaimer, note, sell: {allowed, reason, shares}}
//   outcome(action, answer, failure, context)   {kind, tone, text, refresh} and, for a second question, the facts it needs
//   previewOutcome(failure)             the same for a sale preview that failed (it trades nothing: nothing is read again)
//   STOPPED_ACTIONS                     the actions the engine refuses while trading is stopped, with STOPPED_REASON, the words shown beside each
// A failure is the shell client's {status, message, notSent?}; the engine's own flags beside its error (filter_warning, needs_confirm, copied_on) are read when present.
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var F = link("Format", "../components/format.js");
  var Addr = link("Address", "../state/address.js"), Markets = link("Markets", "../components/markets.js");

  var NA = F.NA, ERROR_TEXT = "Could not load this. Try again.";
  // The kept sentences (today's page, word for word): the page and the tests share them from here.
  var FILL_NOTE = "Fills at the latest price, charges deducted. Never touches your real Groww account.";
  var LIMIT_BUY_NOTE = "Buys only at your limit or lower. If the price is higher now, the order waits and is checked every minute in market hours.";
  var LIMIT_SELL_NOTE = "Sells only at your limit or higher. If the price is lower now, the order waits and is checked every minute in market hours.";
  var STOPS_NOTE = "Practice stops are checked every minute in market hours while the dashboard is running; prices may be delayed.";
  var PRACTICE_ONLY = "Practice account only; Groww is never touched.";
  var PREVIEW_NOTE = "This preview trades nothing.";
  var VIEW_ONLY = "View only: no orders for US, UK or Japan stocks.";
  var NO_STOP = "No stop: nothing will sell this automatically";
  var STOP_APPLIES = "Applies to a buy. A stock you already hold keeps its stop unless you change this.";
  var TRAILING_NOTE = "The tighter of 3× ATR or 15% below the highest price since you bought.";
  var NONE_NOTE = "Nothing will sell this automatically.";
  var WAITING_NOTE = "Checked every minute in market hours while the dashboard runs";
  var STOP_SALES_NOTE = "A stop sells the whole holding at the latest price once it is at or below the stop; the price can be a little under the stop when it gaps down. Practice money only.";
  var RESET_TAIL = "Your deals and recommendations stay, and Groww is not touched.";
  var COPY_TAIL = "Practice cash stays as it is, and Groww is not touched. Copied holdings have no stop-loss; set one per stock with Edit stop.";
  var FILTER_QUESTION = "The agent would not buy it; place the practice buy anyway?";
  var NOT_KNOWN = "Not known: check the practice portfolio";
  var NOT_SUPPLIED = "The engine sends no total for this";
  var NO_FIGURE = "The engine sent no figure for this";
  var PRACTICE_MONEY = "Practice money";
  var EMPTY = "No practice trades yet.";
  var EMPTY_AGENT = "The agent buys here when a check finds a good deal.";
  var EMPTY_YOU = "Place a paper order below.";
  // The form's problems, in today's words.
  var P_TICKER = "Enter a ticker", P_SIZE = "Enter an amount or a number of shares", P_LIMIT = "Enter your limit price", P_STOP_PRICE = "Enter the stop price";
  var P_STOP_PERCENT = "Enter how many percent below your buy price", P_BOTH = "Enter an amount or a number of shares, not both", P_WHOLE = "Enter a whole number of shares";
  var P_SIDE = "Choose buy or sell", P_STOP_TYPE = "Choose a stop-loss type";
  var P_PREVIEW = "Wait for the preview of these shares", P_SHARES = "Enter how many shares to sell", P_NOT_HELD = "Copy your portfolio first";

  var SYMBOL = /^[A-Z0-9][A-Z0-9&._\-]{0,19}$/, ORDER_ID = /^[0-9a-f]{6,32}$/, DIGITS = /^\d+(\.\d+)?$/;
  var STOP_TYPES = ["trailing", "fixed", "percent", "none"];
  var STOP_LABELS = {trailing: "Trailing (automatic)", fixed: "Fixed price", percent: "% below buy", none: "None"};
  var has = Object.prototype.hasOwnProperty;

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : null; }
  function own(o, k) { return isObj(o) && has.call(o, k) ? o[k] : undefined; }
  function dataOf(r) { return isObj(r) && r.ok === true && isObj(r.data) ? r.data : null; }
  function list(v) { return Array.isArray(v) ? v : []; }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }
  function sharesText(q) { return F.number(q) + (q === 1 ? " share" : " shares"); }
  function failed(extra) { var o = {state: "error", message: ERROR_TEXT}; Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; }); return o; }
  function symbolOf(v) { var t = typeof v === "string" ? v.trim().toUpperCase() : ""; return SYMBOL.test(t) ? t : null; }
  function stockHref(sym) { var s = symbolOf(sym); return s && Addr && typeof Addr.build === "function" ? Addr.build("research", {stock: s}) : null; }
  // A figure a person typed, or a number the page holds: a finite number above zero, else null. Never a guess from odd text ("1e3", "12abc", " ", true).
  function typed(v) {
    if (isNum(v)) return v > 0 ? v : null;
    if (typeof v !== "string") return null;
    var t = v.trim();
    if (!DIGITS.test(t)) return null;
    var n = Number(t);
    return isNum(n) && n > 0 ? n : null;
  }
  function blank(v) { return v === null || v === undefined || (typeof v === "string" && v.trim() === ""); }
  // A loss the engine wrote as a negative figure, shown beside the word "losses": the same figure without its sign (nothing is worked out).
  function magnitude(v) { return isNum(v) ? F.inr(v < 0 ? -v : v) : NA; }

  // ---- the practice portfolio --------------------------------------------------------------------------------------------------------
  var POSITION_COLUMNS = [
    {key: "stock", label: "Stock", align: "left", sticky: true}, {key: "shares", label: "Shares", align: "right"}, {key: "buy", label: "Buy price", align: "right"},
    {key: "price", label: "Current price", align: "right"}, {key: "invested", label: "Invested", align: "right"}, {key: "value", label: "Value now", align: "right"},
    {key: "pl", label: "Profit or loss", align: "right", important: true}, {key: "stop", label: "Stop-loss", align: "left"}];

  // The stop of one position, in words. The level is the engine's own (`stop`); a percent stop also shows the engine's percentage.
  function stopOf(p) {
    var type = text(p.stop_type), level = F.inr(p.stop);
    if (type === "none") return {type: "none", text: NO_STOP, level: null, atStop: false};
    var words = type === "trailing" ? "Trailing stop " + level : type === "fixed" ? "Fixed stop " + level
      : type === "percent" ? (isNum(p.stop_value) ? F.number(p.stop_value) + "% below buy (" + level + ")" : NA) : NA;
    var at = STOP_TYPES.indexOf(type) >= 0 && isNum(p.stop) && isNum(p.current_price) && p.current_price <= p.stop;
    return {type: STOP_TYPES.indexOf(type) >= 0 ? type : null, text: words, level: isNum(p.stop) ? level : null, atStop: at, atStopText: at ? "At or below the stop" : null};
  }

  function positionRow(p, bands, closable) {
    var sym = text(p.symbol), pl = F.signed(p.unrealized_pl, "inr"), stop = stopOf(p), band = text(own(bands, sym === null ? "" : sym));
    var editType = stop.type === null ? "trailing" : stop.type;
    return {
      symbol: sym === null ? NA : sym, href: stockHref(sym), usable: symbolOf(sym) !== null,
      shares: F.number(p.qty), buy: F.inr(p.avg_entry_price), price: F.inr(p.current_price),
      invested: NA, investedSupplied: false,   // the engine sends no invested amount for a position, and this file multiplies nothing
      value: F.inr(p.market_value), pl: pl.text, plTone: pl.tone,
      stop: stop.text, stopType: stop.type, atStop: stop.atStop, atStopText: stop.atStopText || null,
      edit: {type: editType, value: (editType === "fixed" || editType === "percent") && isNum(p.stop_value) ? p.stop_value : null},
      copied: p.source === "groww", copiedText: p.source === "groww" ? "Copied from Groww" : null,
      heldOverYear: p.held_over_year === true, heldText: p.held_over_year === true ? "Held over a year" : null,
      band: band === null ? null : "Band " + band,
      canClose: closable && symbolOf(sym) !== null, held: isNum(p.qty) ? p.qty : null
    };
  }

  // Why the engine has no total: its own count of the open positions it could not price. Nothing is counted or taken away here.
  function noPriceReason(ot) {
    var n = ot.unpriced, m = ot.positions;
    return isNum(n) && isNum(m) && n > 0 ? n + " of " + plural(m, "position", "positions") + (n === 1 ? " has" : " have") + " no price" : NO_FIGURE;
  }
  // One total of the open positions, read from the engine's open_totals. Three cases: the key is not there (an older engine): not supplied, and the page leaves the stat out;
  // the engine sent a number: supplied; the engine sent none: unavailable, with the reason in words.
  function openStat(key, label, ot, field, signed) {
    var stat = {key: key, label: label, value: NA, sub: NOT_SUPPLIED, tone: "none", supplied: false, unavailable: false, reason: null};
    if (!isObj(ot)) return stat;
    if (!isNum(ot[field])) { stat.unavailable = true; stat.reason = noPriceReason(ot); stat.sub = stat.reason; return stat; }
    stat.supplied = true; stat.sub = PRACTICE_MONEY;
    if (!signed) { stat.value = F.inr(ot[field]); return stat; }
    var amount = F.signed(ot[field], "inr");
    stat.value = amount.text; stat.tone = amount.tone; stat.pct = F.signed(ot.open_pnl_pct, "percent").text;   // open_pnl_pct is already a percentage, and only the engine's
    return stat;
  }

  function statsOf(st) {
    var a = isObj(st.account) ? st.account : {}, perf = isObj(st.performance) ? st.performance : {}, ot = own(st, "open_totals");
    var since = F.signed(perf.pnl, "inr"), sincePct = F.signed(perf.pnl_pct, "percent");   // pnl_pct is already a percentage
    var sub = "Cash " + F.inr(a.cash) + (since.text === NA ? "" : " · " + since.text + (sincePct.text === NA ? "" : " (" + sincePct.text + ")") + " since start, charges included");
    return [
      openStat("invested", "Invested", ot, "invested", false), openStat("value", "Value now", ot, "value", false), openStat("pl", "Open profit or loss", ot, "open_pnl", true),
      {key: "total", label: "Account total", value: F.inr(a.equity), sub: sub, tone: "none", supplied: isNum(a.equity),
        cash: F.inr(a.cash), sinceStart: since.text, sinceStartTone: since.tone, sinceStartPct: sincePct.text}];
  }

  // The year's practice tax estimate, every figure the engine's; its disclaimer is the engine's own words.
  function taxOf(t) {
    if (!isObj(t)) return null;
    var line = "short-term gains " + F.inr(t.st_gain) + ", losses " + magnitude(t.st_loss) + "; long-term gains " + F.inr(t.lt_gain) + ", losses " + magnitude(t.lt_loss)
      + "; exemption used " + F.inr(t.exemption_used) + " of " + F.inr(t.exemption_limit) + "; estimated tax " + F.inr(t.estimate) + ".";
    var n = t.untracked_sales, left = isNum(n) && n > 0 ? plural(n, "earlier sale", "earlier sales") + " this year had no profit record and " + (n === 1 ? "is" : "are") + " left out." : null;
    return {title: "This year's practice tax estimate", year: text(t.fy) === null ? NA : "FY " + t.fy, text: line, leftOut: left, disclaimer: text(t.disclaimer) === null ? NA : t.disclaimer};
  }

  function portfolio(raw, now) {
    var st = dataOf(raw);
    if (!st) return failed({stats: [], rows: [], tax: null});
    if (!isObj(st.account) && text(st.broker_error) !== null) return {state: "error", message: "The practice account could not be read: " + st.broker_error, stats: [], rows: [], tax: null};
    var s = isObj(st.settings) ? st.settings : {}, closable = typeof s.broker === "string" && s.broker.indexOf("local-paper") === 0;
    var rows = list(st.positions).filter(isObj).map(function (p) { return positionRow(p, st.bands, closable); });
    return {
      state: rows.length ? "ready" : "empty", stats: statsOf(st), tax: taxOf(st.practice_tax), columns: POSITION_COLUMNS, rows: rows,
      countText: plural(rows.length, "position", "positions"),
      emptyMessage: rows.length ? null : EMPTY + " " + (s.auto_trade === true ? EMPTY_AGENT : EMPTY_YOU),
      stopsNote: STOPS_NOTE, canClose: closable, asOf: F.isTime(st.now) ? "As of " + F.ist(st.now, now) : null
    };
  }

  // ---- waiting orders ----------------------------------------------------------------------------------------------------------------
  var WAITING_COLUMNS = [{key: "stock", label: "Stock", align: "left", sticky: true}, {key: "side", label: "Side", align: "left"}, {key: "limit", label: "Limit", align: "right"},
    {key: "size", label: "Size", align: "right"}, {key: "valid", label: "Valid", align: "left"}, {key: "status", label: "Status", align: "left", important: true}];
  function sideWord(v) { return v === "buy" ? "Buy" : v === "sell" ? "Sell" : NA; }
  function validWord(v) { return v === "gtc" ? "Until cancelled" : v === "day" ? "Today only" : NA; }
  function sizeText(qty, notional) { return isNum(qty) ? sharesText(qty) : isNum(notional) ? F.inr(notional) : NA; }
  function waitingStatus(o) {
    var note = text(o.note);
    if (o.status === "open") return {word: "Waiting", tone: note === null ? "none" : "warning", note: note};
    if (o.status === "filled") return {word: "Filled " + F.number(o.fill_qty) + " @ " + F.inr(o.fill_price), tone: "profit", note: null};
    if (o.status === "cancelled") return {word: "Cancelled", tone: "none", note: null};
    if (o.status === "expired") return {word: "Expired", tone: "none", note: null};
    return {word: text(o.status) === null ? NA : o.status, tone: "warning", note: null};   // a word this file does not know: the engine's own, never "waiting"
  }
  function waitingRow(o, now) {
    var sym = text(o.symbol), st = waitingStatus(o), open = o.status === "open", id = typeof o.id === "string" && ORDER_ID.test(o.id) ? o.id : null;
    return {
      id: id, symbol: sym === null ? NA : sym, href: stockHref(sym), side: sideWord(o.side), limit: F.inr(o.limit),
      limitWords: F.inr(o.limit) + (o.side === "buy" ? " or lower" : o.side === "sell" ? " or higher" : ""),
      size: sizeText(o.qty, o.notional), valid: validWord(o.validity), status: st.word, statusTone: st.tone, note: st.note, open: open,
      placed: F.isTime(o.placed_at) ? F.ist(o.placed_at, now) : NA, closed: F.isTime(o.closed_at) ? F.ist(o.closed_at, now) : null,
      canCancel: open && id !== null
    };
  }
  function waiting(raw, now) {
    var st = dataOf(raw);
    if (!st) return failed({rows: []});
    var all = list(st.limit_orders).filter(isObj);
    var open = all.filter(function (o) { return o.status === "open"; }), closed = all.filter(function (o) { return o.status !== "open"; });
    var rows = open.concat(closed).map(function (o) { return waitingRow(o, now); });
    return {state: rows.length ? "ready" : "empty", title: "Waiting orders", note: WAITING_NOTE, columns: WAITING_COLUMNS, rows: rows, waiting: open.length, emptyMessage: rows.length ? null : "No waiting orders."};
  }

  // ---- sold by stop-loss -------------------------------------------------------------------------------------------------------------
  var SALES_COLUMNS = [{key: "stock", label: "Stock", align: "left", sticky: true}, {key: "pl", label: "Profit or loss after charges", align: "right", important: true},
    {key: "shares", label: "Shares", align: "right"}, {key: "sold", label: "Sold at", align: "right"}, {key: "bought", label: "Bought at", align: "right"}, {key: "stop", label: "Stop", align: "left"}];
  var SALE_STOPS = {trailing: "Trailing", fixed: "Fixed", percent: "% below buy"};
  function stopSales(raw, now) {
    var st = dataOf(raw);
    if (!st) return failed({rows: []});
    var rows = list(st.stop_sells).filter(isObj).map(function (o) {
      var sym = text(o.symbol), pl = F.signed(o.realised_pl, "inr"), kind = own(SALE_STOPS, typeof o.stop_type === "string" ? o.stop_type : "");
      return {symbol: sym === null ? NA : sym, href: stockHref(sym), time: F.isTime(o.filled_at) ? F.ist(o.filled_at, now) : NA, pl: pl.text, plTone: pl.tone, shares: F.number(o.qty),
        sold: F.inr(o.filled_avg_price), bought: F.inr(o.avg_entry_price), stop: (typeof kind === "string" ? kind : "Stop") + " at " + F.inr(o.stop_level)};
    });
    return {state: rows.length ? "ready" : "empty", title: "Sold by stop-loss", countText: plural(rows.length, "sale", "sales"), total: NA, totalSupplied: false, columns: SALES_COLUMNS,
      rows: rows, footnote: STOP_SALES_NOTE};
  }

  // ---- the order form ----------------------------------------------------------------------------------------------------------------
  function orderNote(priceType, side) { return priceType === "limit" ? (side === "sell" ? LIMIT_SELL_NOTE : LIMIT_BUY_NOTE) : FILL_NOTE; }
  // A US, UK or Japan stock is refused by its code's ending alone (the shell's one rule, components/markets.js), and also when the engine's look-up of that ticker says view only.
  function viewOnly(sym) { return Markets.of(sym) !== null; }
  function foreign(lookup, sym) { return viewOnly(sym) || isObj(lookup) && lookup.view_only === true && typeof lookup.ticker === "string" && lookup.ticker.trim().toUpperCase() === sym; }

  // A stop choice as the request names it: null when none was chosen, {problem} when it cannot be sent, else {type, value?}.
  function stopChoice(type, value) {
    if (blank(type)) return null;
    if (STOP_TYPES.indexOf(type) < 0) return {problem: P_STOP_TYPE};
    if (type === "trailing" || type === "none") return {type: type};
    var v = typed(value);
    if (v === null) return {problem: type === "fixed" ? P_STOP_PRICE : P_STOP_PERCENT};
    return {type: type, value: v};
  }

  // The draft as the one request it becomes, or the first thing wrong with it. Only the fields today's page sends; amount or shares, never both; a stop only on a buy and
  // only when one was chosen; the override flag only when opts.override is exactly true (the resend the person confirmed).
  function order(draft, opts) {
    var d = isObj(draft) ? draft : {}, o = isObj(opts) ? opts : {};
    function no(problem) { return {ok: false, problem: problem}; }
    var sym = symbolOf(d.symbol);
    if (sym === null) return no(P_TICKER);
    if (foreign(o.lookup, sym)) return no(VIEW_ONLY);
    if (d.side !== "buy" && d.side !== "sell") return no(P_SIDE);
    var hasAmount = !blank(d.amount), hasShares = !blank(d.shares);
    if (!hasAmount && !hasShares) return no(P_SIZE);
    if (hasAmount && hasShares) return no(P_BOTH);
    var amount = hasAmount ? typed(d.amount) : null, shares = hasShares ? typed(d.shares) : null;
    if (amount === null && shares === null) return no(P_SIZE);
    if (shares !== null && Math.floor(shares) !== shares) return no(P_WHOLE);
    var body = {symbol: sym, side: d.side};
    if (shares !== null) body.qty = shares; else body.notional = amount;
    var limit = null;
    if (d.priceType === "limit") {
      limit = typed(d.limitPrice);
      if (limit === null) return no(P_LIMIT);
      body.limit_price = limit;
      body.validity = d.validity === "gtc" ? "gtc" : "day";   // anything but exactly "gtc" is the shorter-lived of the two
    } else if (d.priceType !== "market" && !blank(d.priceType)) {
      return no(P_LIMIT);
    }
    var stop = d.side === "buy" ? stopChoice(d.stopType, d.stopValue) : null;
    if (stop && stop.problem) return no(stop.problem);
    if (stop) { body.stop_type = stop.type; if (has.call(stop, "value")) body.stop_value = stop.value; }
    if (o.override === true && d.side === "buy") body.override_filters = true;
    return {ok: true, body: body, note: orderNote(limit === null ? "market" : "limit", d.side)};
  }

  function stopBody(symbol, type, value) {
    var sym = symbolOf(symbol), s = stopChoice(type, value);
    if (sym === null) return {ok: false, problem: P_TICKER};
    if (s === null) return {ok: false, problem: P_STOP_TYPE};
    if (s.problem) return {ok: false, problem: s.problem};
    var body = {symbol: sym, type: s.type};
    if (has.call(s, "value")) body.value = s.value;
    return {ok: true, body: body, note: s.type === "trailing" ? TRAILING_NOTE : s.type === "none" ? NONE_NOTE : ""};
  }
  function cancelBody(id) { return typeof id === "string" && ORDER_ID.test(id) ? {ok: true, body: {id: id}} : {ok: false, problem: "This order has no usable id."}; }
  function closeBody(symbol) { var s = symbolOf(symbol); return s === null ? {ok: false, problem: P_TICKER} : {ok: true, body: {symbol: s}}; }
  // held: true or false only once the person changed the tick, else null (the engine then keeps what it has saved). shares: blank asks for the whole holding.
  function heldFlag(v) { return v === true ? true : v === false ? false : null; }
  function previewBody(symbol, shares, held, source) {
    var s = symbolOf(symbol), q = blank(shares) ? null : typed(shares);
    if (s === null) return {ok: false, problem: P_TICKER};
    if (!blank(shares) && (q === null || Math.floor(q) !== q)) return {ok: false, problem: P_SHARES};
    return {ok: true, body: {symbol: s, qty: q, held_over_year: heldFlag(held), source: source === "groww" ? "groww" : "practice"}};
  }
  function copyBody(again, flags) {
    var out = {}, f = isObj(flags) ? flags : {};
    Object.keys(f).forEach(function (k) { var s = symbolOf(k); if (s !== null && typeof f[k] === "boolean") out[s] = f[k]; });
    return {ok: true, body: {confirm_again: again === true, held_over_year: out}};
  }

  // ---- what if I sell? ---------------------------------------------------------------------------------------------------------------
  // Sell is offered only for a preview of exactly the shares now typed, of a stock the practice account holds, and never for more than it holds.
  function sellRule(pv, typedShares) {
    function no(reason) { return {allowed: false, reason: reason, shares: null}; }
    if (!isObj(pv) || symbolOf(pv.symbol) === null) return no(P_PREVIEW);
    if (pv.in_practice !== true || !isNum(pv.practice_qty) || !(pv.practice_qty > 0)) return no(P_NOT_HELD);
    var q = typed(typedShares);
    if (q === null || Math.floor(q) !== q) return no(P_SHARES);
    if (!isNum(pv.qty) || pv.qty !== q) return no(P_PREVIEW);
    if (q > pv.practice_qty) return no("The practice account holds " + F.number(pv.practice_qty) + " " + pv.symbol + ": sell that many or fewer.");
    return {allowed: true, reason: "", shares: q};
  }
  function sellBody(pv, typedShares, held) {
    var rule = sellRule(pv, typedShares);
    return rule.allowed ? {ok: true, body: {symbol: symbolOf(pv.symbol), qty: rule.shares, held_over_year: heldFlag(held)}} : {ok: false, problem: rule.reason};
  }
  function previewStats(pv) {
    var pl = F.signed(pv.realised_pl, "inr"), tax = isObj(pv.tax) ? pv.tax : {};
    var term = pv.long_term === true ? "long term" : pv.long_term === false ? "short term" : NA;
    return [
      {key: "value", label: "Sale value", value: F.inr(pv.sale_value), sub: F.number(pv.qty) + " × " + F.inr(pv.price) + " latest price", tone: "none"},
      {key: "charges", label: "Charges", value: F.inr(pv.charges), sub: "brokerage, STT, exchange, GST, DP", tone: "none"},
      {key: "proceeds", label: "Proceeds after charges", value: F.inr(pv.proceeds), sub: "what lands in cash", tone: "none"},
      {key: "pl", label: "Profit or loss if sold", value: pl.text, sub: "against " + F.inr(pv.cost) + " paid (" + F.inr(pv.avg_price) + " average)", tone: pl.tone},
      {key: "tax", label: "Estimated tax", value: F.inr(tax.estimate), sub: term + (text(pv.fy) === null ? "" : " · FY " + pv.fy), tone: "none"}];
  }
  function sellPreview(answer, typedShares) {
    if (!isObj(answer) || symbolOf(answer.symbol) === null) return {state: "error", message: ERROR_TEXT, note: PREVIEW_NOTE, sell: sellRule(null, typedShares)};
    var basis = answer.basis === "groww" ? "Priced on your Groww holding" : answer.basis === "practice" ? "Priced on your practice position" : NA;
    var lines = [text(answer.practice_note), text(answer.tax_text), text(answer.holding_note), text(answer.cost_note)].filter(function (x) { return x !== null; });
    return {state: "ready", symbol: answer.symbol, basis: basis, held: F.number(answer.held), heldOverYear: answer.held_over_year === true, stats: previewStats(answer),
      taxText: text(answer.tax_text), holdingNote: text(answer.holding_note), costNote: text(answer.cost_note), practiceNote: text(answer.practice_note), lines: lines,
      disclaimer: text(answer.disclaimer) === null ? NA : answer.disclaimer, note: PREVIEW_NOTE, practiceOnly: PRACTICE_ONLY, sell: sellRule(answer, typedShares)};
  }

  // ---- confirmations: each is the input of ConfirmationDialog.model, with no typed word, and each body ends with the practice sentence -----
  function dialog(title, question, rows, label) {
    return {title: title, body: question + " " + PRACTICE_ONLY, rows: [{label: "Account", value: "Practice account: practice money"}].concat(rows.filter(function (r) { return typeof r.value === "string" && r.value !== ""; })),
      confirmLabel: label};
  }
  function stopWords(type, value) {
    if (type === "trailing") return STOP_LABELS.trailing;
    if (type === "none") return NO_STOP;
    if (type === "fixed") return "Fixed stop " + F.inr(value);
    if (type === "percent") return isNum(value) ? F.number(value) + "% below buy" : NA;
    return "";
  }
  // body: what order() returned (the request itself), so the dialog shows exactly what will be sent.
  function confirmOrder(body, lookup) {
    var b = isObj(body) ? body : {}, sym = symbolOf(b.symbol), buy = b.side === "buy", sell = b.side === "sell";
    var word = buy ? "buy" : sell ? "sell" : NA, name = sym === null ? NA : sym;
    var size = isNum(b.qty) ? sharesText(b.qty) : isNum(b.notional) ? "for " + F.inr(b.notional) : NA;
    var limited = has.call(b, "limit_price"), until = b.validity === "gtc" ? "until cancelled" : "today only";
    var at = limited ? "at " + F.inr(b.limit_price) + " or " + (buy ? "lower" : "higher") + " (" + until + ")" : "at the market price";
    var rows = [
      {label: "Order", value: (buy ? "Buy " : sell ? "Sell " : "") + name},
      {label: "Size", value: isNum(b.qty) ? sharesText(b.qty) : F.inr(b.notional)},
      {label: "Price", value: limited ? "Limit " + F.inr(b.limit_price) + " or " + (buy ? "lower" : "higher") : "Market: the latest price"},
      {label: "Valid", value: limited ? validWord(b.validity) : ""},
      {label: "Latest price", value: isObj(lookup) && isNum(lookup.price) && typeof lookup.ticker === "string" && lookup.ticker.trim().toUpperCase() === sym ? F.inr(lookup.price) : ""},
      {label: "Stop-loss", value: buy && has.call(b, "stop_type") ? stopWords(b.stop_type, b.stop_value) : ""}];
    return dialog("Place a paper " + word + "?", "Paper " + word + " " + name + " " + size + " " + at + "?", rows, buy ? "Place paper buy" : sell ? "Place paper sell" : "Place paper order");
  }
  // The engine's sentence for a buy its filters hold back, unchanged, then its question (added only when the sentence arrived without it).
  function confirmFilter(body, failure) {
    var b = isObj(body) ? body : {}, msg = isObj(failure) ? text(failure.message) : null, sym = symbolOf(b.symbol);
    var sentence = msg === null ? "The buy filters hold this stock back." : msg;
    var question = sentence.slice(-FILTER_QUESTION.length) === FILTER_QUESTION ? sentence : sentence + " " + FILTER_QUESTION;
    return dialog("The buy filters hold this back", question, [{label: "Order", value: "Buy " + (sym === null ? NA : sym)},
      {label: "Size", value: isNum(b.qty) ? sharesText(b.qty) : F.inr(b.notional)}], "Place practice buy anyway");
  }
  // row: a position row of portfolio() (or anything with a symbol).
  function confirmClose(row) {
    var r = isObj(row) ? row : {}, sym = symbolOf(r.symbol);
    return dialog("Close the whole position?", "Sell the whole paper position in " + (sym === null ? NA : sym) + "?",
      [{label: "Shares", value: text(r.shares) || ""}, {label: "Current price", value: text(r.price) || ""}, {label: "Price", value: "Market: the latest price"}], "Sell whole position");
  }
  function confirmSell(pv, typedShares) {
    var rule = sellRule(pv, typedShares), p = isObj(pv) ? pv : {}, sym = symbolOf(p.symbol);
    var rows = rule.allowed ? previewStats(p).map(function (s) { return {label: s.label, value: s.value}; }) : [];
    return dialog("Sell in practice?", "Sell " + (rule.allowed ? F.number(rule.shares) : NA) + " " + (sym === null ? NA : sym) + " in practice?", rows, "Yes, sell in practice");
  }
  function startingCash(raw) {
    var st = dataOf(raw), s = st && isObj(st.settings) ? st.settings : {};
    return isNum(s.paper_starting_cash) ? F.inr(s.paper_starting_cash) : null;
  }
  function confirmReset(raw) {
    var cash = startingCash(raw);
    return dialog("Reset the practice account?", "Reset the practice account to " + (cash === null ? "its starting" : cash) + " cash only, with no positions? " + RESET_TAIL,
      [{label: "Cash after the reset", value: cash === null ? NA : cash}, {label: "Positions after the reset", value: "None"}], "Yes, reset");
  }
  // holdings: how many Groww holdings have a market price, as the page counted them from the Groww read; anything else reads "your Groww holdings".
  function confirmResetGroww(raw, holdings) {
    var cash = startingCash(raw), n = isNum(holdings) && holdings >= 0 && Math.floor(holdings) === holdings ? holdings : null;
    return dialog("Reset to my Groww portfolio?", "Reset the practice account to " + (cash === null ? "its starting" : cash) + " cash plus a fresh copy of "
      + (n === null ? "your Groww holdings" : n + " of your Groww holdings") + " at your real buy prices? Your current practice positions are removed. " + RESET_TAIL,
      [{label: "Cash after the reset", value: cash === null ? NA : cash}, {label: "Holdings copied", value: n === null ? NA : String(n)}], "Yes, reset");
  }
  function copyQuestion(counts, already) {
    var c = isObj(counts) ? counts : {}, n = isNum(c.priced) && c.priced >= 0 && Math.floor(c.priced) === c.priced ? c.priced : null;
    var k = isNum(c.unpriced) && c.unpriced > 0 && Math.floor(c.unpriced) === c.unpriced ? c.unpriced : 0;
    return {n: n, text: "Add " + (n === null ? "your Groww holdings" : plural(n, "holding", "holdings")) + " to the practice account at your real buy prices? " + COPY_TAIL
      + (k ? " " + k + " without a market price will be skipped." : "") + (already ? " " + already : "")};
  }
  function alreadyText(day) { return "Already copied on " + day + "; copy again adds the holdings again?"; }
  // counts: {priced, unpriced} as the page counted the Groww holdings. The practice state says whether a copy is still held (copy_info), in the engine's own day.
  function confirmCopy(raw, counts) {
    var st = dataOf(raw), info = st && isObj(st.copy_info) ? st.copy_info : {}, again = isNum(info.held) && info.held > 0;
    var day = again ? (text(info.copied_on) === null ? "an earlier day" : info.copied_on) : null, q = copyQuestion(counts, again ? alreadyText(day) : "");
    var d = dialog("Copy into practice account?", q.text, [{label: "Holdings to copy", value: q.n === null ? NA : String(q.n)}, {label: "Copied before", value: again ? day : ""}], "Yes, copy");
    d.again = again;   // the request then says so (copyBody(true, ...)), as today's page does
    return d;
  }
  // The second question, after the engine answered that a copy is still held: its own sentence, unchanged.
  function confirmCopyAgain(failure, counts) {
    var f = isObj(failure) ? failure : {}, msg = text(f.message), day = text(f.copied_on);
    var q = copyQuestion(counts, msg !== null ? msg : alreadyText(day === null ? "an earlier day" : day));
    var d = dialog("Copy again?", q.text, [{label: "Holdings to copy", value: q.n === null ? NA : String(q.n)}, {label: "Copied before", value: day === null ? "" : day}], "Yes, copy again");
    d.again = true;
    return d;
  }

  // ---- outcomes ----------------------------------------------------------------------------------------------------------------------
  var STAND_IN = /^The engine answered with an error \(\d{3}\)\.$/;   // the client's own sentence for an answer with no words: it says nothing about what the engine did
  var COPIED_ON = /^Already copied on (.+); copy again adds the holdings again\?$/;
  function notKnown() { return {kind: "unknown", tone: "warning", text: NOT_KNOWN, refresh: true}; }
  // A failure of a send. Nothing was sent: said so, nothing to read again. The engine refused in words (a 4xx): its words, unchanged, and the portfolio is read again. Anything else (no answer, an answer that
  // could not be read, a server error) may have gone through: Not known, read the portfolio again, and never a hint to send it again.
  function failure(action, error) {
    var e = isObj(error) ? error : {}, msg = text(e.message), s = e.status;
    if (e.notSent === true) return {kind: "notSent", tone: "warning", text: "Nothing was sent." + (msg === null ? "" : " " + msg), refresh: false};
    if (!isNum(s) || s < 400 || s > 499 || s === 408 || msg === null || STAND_IN.test(msg)) return notKnown();
    if (action === "order" && s === 409 && (e.filter_warning === true || msg.slice(-FILTER_QUESTION.length) === FILTER_QUESTION))
      return {kind: "confirmFilter", tone: "warning", text: msg, refresh: false};
    if (action === "copy" && s === 409 && (e.needs_confirm === true || COPIED_ON.test(msg))) {
      var m = COPIED_ON.exec(msg);
      return {kind: "confirmCopy", tone: "warning", text: msg, refresh: false, copiedOn: text(e.copied_on) !== null ? e.copied_on : m ? m[1] : null};
    }
    return {kind: "refused", tone: "loss", text: msg, refresh: true};   // a refusal often means the page is behind (already filled, no longer held): read again
  }
  function done(kind, tone, words) { return {kind: kind, tone: tone, text: words, refresh: true}; }
  function filledOrder(o) { return isObj(o) && text(o.symbol) !== null && isNum(o.qty) && isNum(o.filled_avg_price); }
  var ACTIONS = ["order", "cancel", "stop", "close", "sell", "reset", "resetGroww", "copy"];

  // action: one of ACTIONS. answer: the engine's JSON when the send was carried out. error: the failure when it was not. context: {symbol} for a stop (its answer names none).
  function outcome(action, answer, error, context) {
    try {
      if (ACTIONS.indexOf(action) < 0) return notKnown();
      if (error !== null && error !== undefined) return failure(action, error);
      var a = isObj(answer) ? answer : null, o = a && isObj(a.order) ? a.order : null, ctx = isObj(context) ? context : {};
      if (a === null || a.ok !== true) return notKnown();
      if (action === "order") {
        if (o && o.pending === true) {
          var side = o.side === "buy" ? "buy" : o.side === "sell" ? "sell" : null;
          if (side === null || text(o.symbol) === null) return notKnown();
          return done("waiting", "info", "Order waiting: " + side + " " + o.symbol + " at " + F.inr(o.limit) + " or " + (side === "buy" ? "lower" : "higher")
            + (isNum(o.last_price) && o.last_price > 0 ? " (now " + F.inr(o.last_price) + ")" : ""));
        }
        return filledOrder(o) ? done("filled", "profit", "Filled " + F.number(o.qty) + " " + o.symbol + " @ " + F.inr(o.filled_avg_price) + ", charges " + F.inr(isNum(o.fees) ? o.fees : 0)) : notKnown();
      }
      if (action === "cancel") return o && o.status === "cancelled" ? done("cancelled", "info", "Practice order cancelled") : notKnown();
      if (action === "stop") { var sym = symbolOf(ctx.symbol); return isObj(a.stop) && sym !== null ? done("saved", "profit", "Stop for " + sym + " saved") : notKnown(); }
      if (action === "close") return filledOrder(o) ? done("sold", "profit", "Sold " + F.number(o.qty) + " " + o.symbol + " @ " + F.inr(o.filled_avg_price)) : notKnown();
      if (action === "sell") return filledOrder(o) ? done("sold", "profit", text(a.message) !== null ? a.message : "Sold " + F.number(o.qty) + " " + o.symbol + " @ " + F.inr(o.filled_avg_price)) : notKnown();
      if (action === "reset") return done("reset", "profit", "Practice account reset to cash only");
      if (action === "resetGroww") return done("reset", "profit", text(a.message) !== null ? a.message : "Practice account reset to your Groww portfolio");
      return done("copied", "profit", text(a.message) !== null ? a.message : "Copied into the practice account");
    } catch (e) { return notKnown(); }
  }

  // The sends the engine refuses while trading is stopped (its own list of six, compared with its refusals by a test); cancel, a stop and the sale preview are not among them.
  var STOPPED_ACTIONS = ["order", "close", "sell", "copy", "resetGroww", "reset"];
  var STOPPED_REASON = "Trading is stopped, so the engine refuses this until the stop is released. Cancel, Edit stop and What if I sell? still work.";
  var BUSY_REASON = "A practice request is out. Wait for its answer.";
  // A sale preview that failed, in words. It trades nothing, so an answer that did not arrive is said plainly and nothing is read again.
  function previewOutcome(error) {
    var f = failure("sell", error);
    if (f.kind === "unknown") return {kind: "unknown", tone: "warning", text: "The preview did not arrive. " + PREVIEW_NOTE, refresh: false};
    return {kind: f.kind, tone: f.tone, text: f.text, refresh: false};
  }

  publish("PracticeModel", Object.freeze({STOPPED_ACTIONS: Object.freeze(STOPPED_ACTIONS.slice()), STOPPED_REASON: STOPPED_REASON, BUSY_REASON: BUSY_REASON, previewOutcome: previewOutcome,
    NA: NA, FILL_NOTE: FILL_NOTE, LIMIT_BUY_NOTE: LIMIT_BUY_NOTE, LIMIT_SELL_NOTE: LIMIT_SELL_NOTE, STOPS_NOTE: STOPS_NOTE, PRACTICE_ONLY: PRACTICE_ONLY,
    PREVIEW_NOTE: PREVIEW_NOTE, VIEW_ONLY: VIEW_ONLY, viewOnly: viewOnly, NO_STOP: NO_STOP, STOP_APPLIES: STOP_APPLIES, TRAILING_NOTE: TRAILING_NOTE, NONE_NOTE: NONE_NOTE, WAITING_NOTE: WAITING_NOTE,
    STOP_SALES_NOTE: STOP_SALES_NOTE, RESET_TAIL: RESET_TAIL, COPY_TAIL: COPY_TAIL, FILTER_QUESTION: FILTER_QUESTION, NOT_KNOWN: NOT_KNOWN, NO_FIGURE: NO_FIGURE, PRACTICE_MONEY: PRACTICE_MONEY, NOT_SUPPLIED: NOT_SUPPLIED,
    STOP_TYPES: Object.freeze(STOP_TYPES.slice()), STOP_LABELS: Object.freeze(STOP_LABELS), ACTIONS: Object.freeze(ACTIONS.slice()),
    portfolio: portfolio, waiting: waiting, stopSales: stopSales, order: order, orderNote: orderNote, stopBody: stopBody, cancelBody: cancelBody, closeBody: closeBody,
    previewBody: previewBody, sellBody: sellBody, copyBody: copyBody, sellPreview: sellPreview, confirmOrder: confirmOrder, confirmFilter: confirmFilter, confirmClose: confirmClose,
    confirmSell: confirmSell, confirmReset: confirmReset, confirmResetGroww: confirmResetGroww, confirmCopy: confirmCopy, confirmCopyAgain: confirmCopyAgain, outcome: outcome}));
})();
