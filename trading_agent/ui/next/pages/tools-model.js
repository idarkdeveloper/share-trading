// The position size, the trade cost and the hand-offs to the practice order form (stage 9b, part 2): view model. Pure: it picks, orders and words what the engine already
// says. It never adds, subtracts, multiplies or divides a money figure: every figure shown is one field of the engine's answer passed through Format, so a missing, null
// or non-number value reads Not available. Engine text (a reason, a basis, a refusal, a charge it names) is kept exactly as given: the page escapes it, and this file builds
// no markup. No DOM, no network, no storage, no clock. It names no engine address: a hand-off is an address of this shell (a link that fills a form and sends nothing).
//   sizedOn(view, liveState)        which account a size was worked out on. "practice": the practice account. Otherwise the Live account, said from the LIVE state's own mode
//                                   (a Loader result or the engine's answer), never guessed from the practice state: real orders on is the real Groww account.
//   size(answer, account)           {state: "ready", symbol, name, account, rows: [{key, label, value}], basis, handoff} for a sized result;
//                                   {state: "none", symbol, name, account, reason, basis, rows, handoff: null} when the engine sized no shares (its own reason when it gave one);
//                                   {state: "error", message} for anything else. The account is the sentence sizedOn() returned.
//   costs(answer)                   {state: "ready", amount, rows: [{key, label, buy, sell}], total, totalRate, charges, chargesRate, slippage, model} or {state: "error", message}:
//                                   one row for every charge the engine sends, in its order, and its own totals
//   failure(error)                  {state: "error", message}: the engine's own words for a refusal it worded (a 4xx), else a plain sentence
//   symbol(text) / amount(text)     what the person typed, checked before anything is asked: the stock code in the engine's pattern (trimmed, upper case) or null; a positive
//                                   finite amount or null. BAD_SYMBOL and BAD_AMOUNT are the sentences for a null.
//                                   A US, UK or Japan stock is null too, here and in the hand-offs below: it is for viewing only (components/markets.js)
//   viewOnly(text)                  true for a US, UK or Japan stock code, typed in any case; VIEW_ONLY is the sentence for it
//   handoff(kind, symbol, shares)   the address that opens the practice order form filled in: "#portfolio?account=practice&buy=SYM" ("sell" likewise; with shares,
//                                   "&shares=N"), or null when the kind is not buy or sell, the symbol is not exactly a stock code in the engine's pattern, or shares is given
//                                   and is not a whole positive number
//   readHandoff(params)             {side, symbol, shares | null} from the address's parameters ({buy | sell, shares}), or null under the same rules (and when both a buy and a
//                                   sell are named): a bad value fills nothing
//   filledNote(handoff)             the sentence the form shows once it is filled
//   SIZE_NOTE, COST_NOTE, NO_PRACTICE_SIZE, HANDOFF_NOTE, DRAWER_NOTE, USE_NOTE: the sentences the pages show around the two tools and the hand-off links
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
  var ON_PRACTICE = "Sized on the practice account";
  var ON_REAL = "Sized on the real Groww account";
  var ON_LIVE_PRACTICE = "Sized on the practice account: real orders are off";
  var ON_UNKNOWN = "Sized on the Live account: which account that is could not be read";
  var NO_SHARES = "The engine sized no shares.";
  var BAD_SYMBOL = "Enter a stock code: letters, digits and & . _ - only, up to 20 characters.";
  var BAD_AMOUNT = "Enter an amount above zero.";
  var USE_IN_ORDER = "Use in paper order", PRACTICE_BUY = "Practice buy", PRACTICE_SELL = "Practice sell";
  var NOTHING_SENT = "Nothing is sent until you press";
  // the page's own sentences around the two tools and the hand-off links (tasks 7 and 8)
  var SIZE_NOTE = "A read: the engine works out a size from the account's value and the stock's price. Nothing is placed.";
  var COST_NOTE = "A read: the engine's own estimate of the charges to buy and later sell this amount. Nothing is placed.";
  var NO_PRACTICE_SIZE = "The practice account's size is not available here. Nothing was asked.";
  var HANDOFF_NOTE = "Practice buy and Practice sell open the practice order form with this stock filled in. Nothing is sent from here.";
  var DRAWER_NOTE = "This panel only reads. " + HANDOFF_NOTE;
  var USE_NOTE = "Opens the practice order form with these shares filled in. Nothing is sent from here.";
  var SYMBOL = /^[A-Z0-9][A-Z0-9&._\-]{0,19}$/;   // the engine's own pattern for a stock code
  var SHARES = /^[1-9][0-9]{0,8}$/, MAX_SHARES = 999999999, DIGITS = /^\d+(\.\d+)?$/;
  var STAND_IN = /^The engine answered with an error \(\d{3}\)\.$/;   // the client's own sentence for an answer with no words
  // The engine's names for the lines of a charge breakdown (costs.py), in words. A line it sends under a name not listed here is shown under that name.
  var CHARGE_LABELS = {brokerage: "Brokerage", stt: "STT", exchange: "Exchange", sebi: "SEBI fee", stamp_duty: "Stamp duty", dp_charge: "DP charge", gst: "GST",
    charges: "Charges", slippage: "Slippage (assumed)", total: "Total"};
  var has = Object.prototype.hasOwnProperty;

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : null; }
  function inr(v) { return F.inr(isNum(v) ? v : null); }
  function rate(v) { return isNum(v) ? F.number(v) + " bps" : NA; }
  function exact(v) { return typeof v === "string" && SYMBOL.test(v) && Markets.of(v) === null ? v : null; }
  function wholeShares(v) { return isNum(v) && v > 0 && Math.floor(v) === v && v <= MAX_SHARES; }
  function stateOf(x) { return isObj(x) && x.ok === true && isObj(x.data) ? x.data : isObj(x) && x.ok === undefined ? x : null; }

  // ---- what the person typed ------------------------------------------------------------------------------------------------------------
  function symbol(v) { var t = typeof v === "string" ? v.trim().toUpperCase() : ""; return exact(t); }
  function viewOnly(v) { return Markets.of(v) !== null; }
  function amount(v) {
    if (isNum(v)) return v > 0 ? v : null;
    if (typeof v !== "string") return null;
    var t = v.trim();
    if (!DIGITS.test(t)) return null;
    var n = Number(t);
    return isNum(n) && n > 0 ? n : null;
  }

  // ---- the hand-off: a link that fills the practice order form -------------------------------------------------------------------------------
  function handoff(kind, sym, shares) {
    var s = exact(sym);
    if ((kind !== "buy" && kind !== "sell") || s === null || !Addr || typeof Addr.build !== "function") return null;
    var params = {account: "practice"};
    params[kind] = s;
    if (shares !== undefined && shares !== null) {
      if (!wholeShares(shares)) return null;
      params.shares = String(shares);
    }
    return Addr.build("portfolio", params);
  }
  function readHandoff(params) {
    if (!isObj(params)) return null;
    var buy = has.call(params, "buy"), sell = has.call(params, "sell");
    if (buy === sell) return null;   // neither, or both: nothing to fill
    var s = exact(buy ? params.buy : params.sell);
    if (s === null) return null;
    var shares = null;
    if (has.call(params, "shares")) {
      if (typeof params.shares !== "string" || !SHARES.test(params.shares)) return null;
      shares = Number(params.shares);
    }
    return {side: buy ? "buy" : "sell", symbol: s, shares: shares};
  }
  function filledNote(h) {
    if (!isObj(h) || exact(h.symbol) === null || (h.side !== "buy" && h.side !== "sell")) return null;
    return "Form filled for " + h.symbol + ". " + NOTHING_SENT + " Place paper " + h.side + " and confirm.";
  }

  // ---- the position size ------------------------------------------------------------------------------------------------------------------
  function sizedOn(view, liveState) {
    if (view === "practice") return ON_PRACTICE;
    var st = stateOf(liveState), mode = st && st.page === "live" && isObj(st.settings) ? st.settings.mode : null;   // the Live page's own state, or nothing is claimed
    if (mode === "live") return ON_REAL;
    if (mode === "paper" || mode === "recommend") return ON_LIVE_PRACTICE;
    return ON_UNKNOWN;
  }
  function size(answer, account) {
    var d = isObj(answer) ? answer : null, sym = d ? exact(d.ticker) : null;
    if (!d || sym === null || !isNum(d.qty)) return {state: "error", message: ERROR_TEXT};
    var acct = text(account) === null ? ON_UNKNOWN : account, name = text(d.name), basis = text(d.basis);
    var used = {key: "equity", label: "Account value used", value: inr(d.equity)};
    if (!(d.qty > 0)) {
      var reason = text(d.reason), rows = [];
      if (has.call(d, "price")) rows.push({key: "price", label: "Price", value: inr(d.price)});
      if (has.call(d, "max_notional")) rows.push({key: "max", label: "Most the engine puts in one stock", value: inr(d.max_notional)});
      rows.push(used);
      return {state: "none", symbol: sym, name: name, account: acct, reason: reason !== null ? reason : NO_SHARES, basis: basis, rows: rows, handoff: null};
    }
    var rc = isObj(d.round_trip_cost) ? d.round_trip_cost : null;
    return {state: "ready", symbol: sym, name: name, account: acct, basis: basis === null ? NA : basis, handoff: handoff("buy", sym, d.qty),
      rows: [{key: "shares", label: "Shares", value: F.number(d.qty)}, {key: "amount", label: "Amount", value: inr(d.notional)}, {key: "price", label: "Price", value: inr(d.price)},
        {key: "stop", label: "Stop", value: inr(d.stop)},
        {key: "cost", label: "Round-trip cost", value: rc ? inr(rc.total) + (isNum(rc.total_bps) ? " (" + rate(rc.total_bps) + ")" : "") : NA}, used]};
  }

  // ---- the trade cost ---------------------------------------------------------------------------------------------------------------------
  function chargeRows(buy, sell) {
    var keys = Object.keys(buy);
    Object.keys(sell).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
    return keys.map(function (k) {
      return {key: k, label: has.call(CHARGE_LABELS, k) ? CHARGE_LABELS[k] : k, buy: has.call(buy, k) ? inr(buy[k]) : NA, sell: has.call(sell, k) ? inr(sell[k]) : NA};
    });
  }
  function costs(answer) {
    var d = isObj(answer) ? answer : null;
    if (!d || !isNum(d.total)) return {state: "error", message: ERROR_TEXT};
    var both = isObj(d.buy) && isObj(d.sell);
    return {state: "ready", amount: inr(d.amount), rows: both ? chargeRows(d.buy, d.sell) : [], total: inr(d.total), totalRate: rate(d.total_bps),
      charges: has.call(d, "charges") ? inr(d.charges) : null, chargesRate: has.call(d, "charges_bps") ? rate(d.charges_bps) : null,
      slippage: has.call(d, "slippage_bps_one_way") ? (isNum(d.slippage_bps_one_way) ? F.number(d.slippage_bps_one_way) + " bps a side" : NA) : null,
      model: d.model === "india_delivery" ? "Indian delivery charges, buy and sell" : d.model === "flat" ? "A flat estimate: this market's charges are not itemised" : NA};
  }

  // A read that failed. The engine refused in words (a 4xx): its words, unchanged. Anything else: a plain sentence. A read changes nothing, so it can simply be asked again.
  function failure(error) {
    var e = isObj(error) ? error : {}, msg = text(e.message), s = e.status;
    return {state: "error", message: isNum(s) && s >= 400 && s <= 499 && msg !== null && !STAND_IN.test(msg) ? msg : ERROR_TEXT};
  }

  publish("ToolsModel", Object.freeze({NA: NA, ERROR_TEXT: ERROR_TEXT, ON_PRACTICE: ON_PRACTICE, ON_REAL: ON_REAL, ON_LIVE_PRACTICE: ON_LIVE_PRACTICE, ON_UNKNOWN: ON_UNKNOWN,
    NO_SHARES: NO_SHARES, BAD_SYMBOL: BAD_SYMBOL, VIEW_ONLY: Markets.VIEW_ONLY, BAD_AMOUNT: BAD_AMOUNT, USE_IN_ORDER: USE_IN_ORDER, PRACTICE_BUY: PRACTICE_BUY, PRACTICE_SELL: PRACTICE_SELL,
    SIZE_NOTE: SIZE_NOTE, COST_NOTE: COST_NOTE, NO_PRACTICE_SIZE: NO_PRACTICE_SIZE, HANDOFF_NOTE: HANDOFF_NOTE, DRAWER_NOTE: DRAWER_NOTE, USE_NOTE: USE_NOTE,
    sizedOn: sizedOn, size: size, costs: costs, failure: failure, symbol: symbol, viewOnly: viewOnly, amount: amount, handoff: handoff, readHandoff: readHandoff, filledNote: filledNote}));
})();
