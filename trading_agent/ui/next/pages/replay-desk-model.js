// The Replay page's practice desk, view model: your portfolio, the practice order and what its confirmation says, the agent's picks and the deals that were public on the replay day.
// Pure: it picks, counts and formats; it never adds, subtracts, multiplies or derives a figure. Every number shown is a field the engine supplied, passed through Format; a missing or
// non-finite value reads Not available. The old page's browser-made Invested, Profit / loss and P&L % totals are not carried over: only what the engine returns is shown. Engine text (company
// names, investor names, an error) is kept as given; every render escapes it. Allowed here: picking, counting rows, comparing a price with its trailing stop, choosing which rows to show.
//   you(snap)                              -> {state, message?, account: {total, cash}, rows: [{symbol, suspended, qty, buy, price, value, pl, plTone, plPct, plPctTone, stop, stopHit, sellable, sellQty}], empty, day}
//   orderCheck(fields, snap)               -> {ok: true, body} | {ok: false, message}      fields {symbol, side, amount, qty} are the strings typed
//   orderConfirmation(body, snap, price, opts) -> {title, body, rows, confirmLabel}         price is {symbol, day, price} or null; opts {sellAll: true}
//   autoSellConfirmation(snap)             -> {title, body, rows, confirmLabel}
//   picks(snap)                            -> {state, message?, sub, rows: [{symbol, name, r12_1, r6m, r6mTone, agent}], willSell, holds}
//   deals(result, inv)                     -> {state, message?, sub, filters: [{name, value, on}], rows, note, empty}     result is a Loader result; inv is used only when it is one of the engine's investors
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;
  var Base = isNode ? require("./replay-model.js") : window.IDEV.ReplayModel;

  var NA = F.NA, ERROR_TEXT = Base.ERROR_TEXT;
  var NO_STOCKS = "No stocks yet. Look one up, copy one of the agent's picks, or type a ticker below.";
  var DEALS_NOTE = "Only deals that were public on the replay date are listed: nothing reported later. Choose a stock to look it up and fill the order box (you still press Place).";
  var BAD_TICKER = "That is not a valid ticker (letters, digits, & . - only, up to 20).";
  var ENDED = "This replay has ended; it is read-only.";
  var TICKER = /^[A-Z0-9&.\-]{1,20}$/;
  var MAX = 1e12;

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : NA; }
  function optional(v) { return typeof v === "string" && F.shown(v) !== NA ? v : ""; }
  function sg(v, kind) { var s = F.signed(isNum(v) ? v : null, kind); return {text: s.text, tone: s.tone}; }
  function endedSnap(snap) { return isObj(snap) && isObj(snap.trial) && typeof snap.trial.ended === "string" && snap.trial.ended !== ""; }
  function dayOf(snap) { return isObj(snap) && isObj(snap.trial) && typeof snap.trial.clock === "string" ? snap.trial.clock : null; }
  function bad(message) { return {state: "error", message: message}; }

  // ---- your portfolio ----------------------------------------------------------------------------------------------------------
  function you(snap) {
    if (!isObj(snap) || !isObj(snap.you) || !Array.isArray(snap.you.positions)) return bad(ERROR_TEXT);
    var y = snap.you, e = endedSnap(snap), table = isObj(snap.summary) && Array.isArray(snap.summary.table) ? snap.summary.table : [];
    var rows = y.positions.filter(isObj).map(function (p) {
      var pl = sg(p.unrealized_pl, "inr"), mine = null;
      table.forEach(function (r) { if (isObj(r) && r.symbol === p.symbol && isObj(r.you)) mine = r.you; });
      var pp = mine && isNum(mine.pl_pct) ? sg(mine.pl_pct, "pct") : {text: NA, tone: "none"};
      var qty = isNum(p.qty) && p.qty > 0 ? p.qty : null, sold = isNum(p.sellable_qty) ? (p.sellable_qty > 0 ? p.sellable_qty : null) : qty, susp = p.suspended === true;   // the engine's own sellable quantity when it gives one
      return {symbol: text(p.symbol), suspended: p.suspended === true ? (F.day(p.last_trade) ? "suspended: last traded " + F.day(p.last_trade) : "suspended") : null,
        qty: F.number(isNum(p.qty) ? p.qty : null), buy: F.inr(isNum(p.avg_entry_price) ? p.avg_entry_price : null), price: F.inr(isNum(p.current_price) ? p.current_price : null),
        value: F.inr(isNum(p.market_value) ? p.market_value : null), pl: pl.text, plTone: pl.tone, plPct: pp.text, plPctTone: pp.tone,
        stop: F.inr(isNum(p.stop) ? p.stop : null), stopHit: isNum(p.stop) && isNum(p.current_price) && p.current_price <= p.stop, sellable: !e && !susp && sold !== null && typeof p.symbol === "string", sellQty: sold,
        noSell: !e && susp ? "Cannot be sold: " + (F.day(p.last_trade) ? "last traded " + F.day(p.last_trade) + ", suspended or delisted on the replay date" : "suspended or delisted on the replay date") : ""};
    });
    return {state: "ready", account: {total: F.inr(isNum(y.equity) ? y.equity : null), cash: F.inr(isNum(y.cash) ? y.cash : null)}, rows: rows, empty: rows.length ? null : NO_STOCKS, day: F.day(dayOf(snap)) || NA};
  }

  // ---- the practice order ------------------------------------------------------------------------------------------------------
  // The stock as the engine will take it (upper case, letters, digits, & . - only, 1 to 20, no leading dot), or null.
  function validSymbol(v) { var t = typeof v === "string" ? v.trim().toUpperCase() : ""; return TICKER.test(t) && t.charAt(0) !== "." ? t : null; }
  function orderCheck(fields, snap) {
    if (!isObj(snap) || !isObj(snap.trial)) return {ok: false, message: ERROR_TEXT};
    if (endedSnap(snap)) return {ok: false, message: ENDED};
    var f = isObj(fields) ? fields : {};
    var symbol = validSymbol(f.symbol);
    if (symbol === null) return {ok: false, message: BAD_TICKER};
    if (f.side !== "buy" && f.side !== "sell") return {ok: false, message: "Choose Buy or Sell."};
    var qty = typeof f.qty === "string" ? f.qty.trim() : "", amount = typeof f.amount === "string" ? f.amount.trim() : "";
    if (qty !== "") {   // shares win when both are typed, as the old page did
      var n = /^\d+$/.test(qty) ? Number(qty) : NaN;
      if (!(n > 0 && n <= MAX)) return {ok: false, message: "The number of shares must be a whole number above 0."};
      return {ok: true, body: {symbol: symbol, side: f.side, qty: n}};
    }
    if (amount === "") return {ok: false, message: "Enter an amount or a number of shares"};
    var a = /^\d+(\.\d+)?$/.test(amount) ? Number(amount) : NaN;
    if (!(a > 0 && a <= MAX)) return {ok: false, message: "The amount must be a number above 0."};
    return {ok: true, body: {symbol: symbol, side: f.side, notional: a}};
  }
  function orderWords(body) {
    var verb = body.side === "sell" ? "SELL" : "BUY";
    return body.qty !== undefined ? verb + " " + F.number(body.qty) + " × " + body.symbol : verb + " " + F.inr(body.notional) + " of " + body.symbol;
  }
  function replayRows(snap) { return [{label: "Replay", value: text(snap.trial.name)}, {label: "Replay date", value: F.day(dayOf(snap)) || NA}]; }
  // the label of a price: the day the engine says it is the close of (a stock's last trade day, or the last bar of its look-up), never the replay day by assumption
  function closeLabel(closeDay) { return typeof closeDay === "string" && /^\d{4}-\d{2}-\d{2}$/.test(closeDay) && F.day(closeDay) !== closeDay ? "Close on " + F.day(closeDay) : "Latest close"; }
  function lastCloseDay(d) { var a = isObj(d) && isObj(d.momentum) ? d.momentum.as_of : null; return typeof a === "string" && /^\d{4}-\d{2}-\d{2}$/.test(a) && F.day(a) !== a ? a : null; }
  function orderConfirmation(body, snap, price, opts) {
    var day = F.day(dayOf(snap)) || NA, usable = isObj(price) && price.symbol === body.symbol && price.day === dayOf(snap) && isNum(price.price);
    var rows = replayRows(snap).concat([{label: "Order", value: orderWords(body)}, {label: usable ? closeLabel(price.closeDay) : "Latest close", value: F.inr(usable ? price.price : null)},
      {label: "Your cash in this replay", value: F.inr(isNum(snap.you && snap.you.cash) ? snap.you.cash : null)}]);
    var sellAll = isObj(opts) && opts.sellAll === true;
    return {title: sellAll ? "Sell all " + F.number(body.qty) + " " + body.symbol + " in this replay?" : "Place a practice order in this replay?",
      body: "Practice money inside this replay only · replay day " + day + " · fills at the latest close on or before that day, whole shares, with Indian delivery charges taken · nothing reaches Groww.",
      rows: rows, confirmLabel: sellAll ? "Sell all (practice)" : "Place practice order"};
  }
  function autoSellConfirmation(snap) {
    return {title: "Auto-sell at your trailing stops?", body: "During each step, any position of yours at or below its trailing stop is sold at that day's close. Practice money inside this replay only.", rows: replayRows(snap), confirmLabel: "Turn on"};
  }

  // ---- the agent's picks -------------------------------------------------------------------------------------------------------
  function monthYear(v) {
    var m = typeof v === "string" ? /^(\d{4})-(\d{2})$/.exec(v) : null;
    return m && +m[2] >= 1 && +m[2] <= 12 ? F.MONTHS[+m[2] - 1] + " " + m[1] : NA;
  }
  function picks(snap) {
    if (!isObj(snap) || !isObj(snap.trial) || !isObj(snap.agent)) return bad(ERROR_TEXT);
    var p = snap.picks;
    if (!isObj(p) || !Array.isArray(p.rows)) return {state: "empty", message: "No picks yet."};
    var top = isNum(snap.trial.top) ? snap.trial.top : p.rows.length, buy = Array.isArray(p.will_buy) ? p.will_buy : [], sell = Array.isArray(p.will_sell) ? p.will_sell : [];
    var rows = p.rows.filter(isObj).slice(0, top).map(function (r) {
      var six = sg(r.ret_6m, "pct"), twelve = sg(r.ret_12_1, "pct");
      return {symbol: text(r.symbol), name: optional(r.name), r12_1: twelve.text, r12_1Tone: twelve.tone, r6m: six.text, r6mTone: six.tone, agent: buy.indexOf(r.symbol) >= 0 ? "buys next rebalance" : "holds"};
    });
    var held = (Array.isArray(snap.agent.holdings) ? snap.agent.holdings : []).filter(isObj).map(function (h) { return text(h.symbol); });
    return {state: "ready", sub: "top " + (isNum(snap.trial.top) ? snap.trial.top : NA) + " by momentum on " + (F.day(p.date) || NA) + " · next rebalance " + monthYear(snap.agent.next_rebalance), rows: rows,
      willSell: sell.length ? "At the next rebalance the agent sells: " + sell.join(", ") + "." : null,
      holds: held.length ? "Agent holds " + held.length + " stock" + (held.length === 1 ? "" : "s") + ": " + held.join(", ") + "." : "Agent holds no stocks yet."};
  }

  // ---- the deals public on the replay day --------------------------------------------------------------------------------------
  function deals(res, inv) {
    if (!isObj(res) || res.ok !== true) {
      var own = isObj(res) && isNum(res.status) && res.status >= 400 && res.status < 600 && typeof res.message === "string" && res.message.trim() !== "" ? res.message : ERROR_TEXT;
      return bad(own);
    }
    var d = res.data;
    if (!isObj(d) || !Array.isArray(d.deals) || !Array.isArray(d.investors) || typeof d.available !== "boolean" || F.day(d.today) === null) return bad(ERROR_TEXT);
    if (d.available === false) return {state: "empty", message: typeof d.note === "string" && d.note.trim() !== "" ? d.note : "Disclosed deals are not available for this replay."};
    var names = d.investors.filter(function (n) { return typeof n === "string" && n !== ""; });
    var pick = typeof inv === "string" && names.indexOf(inv) >= 0 ? inv : null;
    var all = d.deals.filter(isObj), shown = pick === null ? all : all.filter(function (r) { return Array.isArray(r.followed) && r.followed.indexOf(pick) >= 0; });
    var rows = shown.map(function (r) {
      return {key: text(r.key), reported: F.day(r.reported) || NA, side: r.side === "buy" ? "BUY" : r.side === "sell" ? "SELL" : "TRADE", buy: r.side === "buy", ticker: text(r.ticker), name: optional(r.name),
        qty: F.number(isNum(r.qty) ? r.qty : null), price: F.inr(isNum(r.price) ? r.price : null), value: F.inr(isNum(r.value) ? r.value : null), exchange: optional(r.exchange), who: text(r.who), clientType: optional(r.client_type)};
    });
    var errs = (Array.isArray(d.errors) ? d.errors : []).filter(function (e) { return typeof e === "string" && e.trim() !== ""; });
    var days = isNum(d.days) ? d.days : 30;
    return {state: "ready", sub: "last " + days + " days up to " + F.day(d.today) + " · " + rows.length + " deal" + (rows.length === 1 ? "" : "s"),
      filters: [{name: "All", value: "", on: pick === null}].concat(names.map(function (n) { return {name: n, value: n, on: n === pick}; })), rows: rows, note: errs.length ? errs.join(" · ") : DEALS_NOTE,
      empty: rows.length ? null : all.length ? "No deals by the selected investor in the window." : "No deals by " + names.join(", ") + " were public in the " + days + " days before this date."};
  }

  var api = {closeLabel: closeLabel, lastCloseDay: lastCloseDay, you: you, validSymbol: validSymbol, orderCheck: orderCheck, orderConfirmation: orderConfirmation, autoSellConfirmation: autoSellConfirmation, picks: picks, deals: deals,
    NO_STOCKS: NO_STOCKS, DEALS_NOTE: DEALS_NOTE, BAD_TICKER: BAD_TICKER, ENDED: ENDED};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ReplayDeskModel = api; }
})();
