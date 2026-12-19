// The Replay page's practice desk: your portfolio, the practice order (and Sell all), auto-sell, the agent's picks and the deals that were public on the replay day. Four sections, registered
// into window.IDEV.ReplaySections for the open replay's view (replay-trial.js): rp-you, rp-order, rp-deals and rp-picks. The model (replay-desk-model.js) decides every word and figure; this
// file draws them, escapes every piece of engine text, and wires the events the view forwards (on(type, event, ctx)).
// It is practice money on past prices: nothing here reaches Groww, a real order, an approval, a setting or the kill switch. Every change it asks for goes through ctx.change of the view, which
// holds the rule that one change is in flight at a time, on a replay that is open, idle and not ended; every read goes through ctx.read, which drops an answer that lands after the page was left
// or the replay day changed. This file holds no replay service: reads go through ctx.read with ctx.api (reads only), a change is asked for with ctx.change({kind, body, ...}) which the view makes itself, and it never holds a dialog of its own.
//  - a practice order and Sell all: Place opens the shell's confirmation (practice money, the replay day, the day's close, "nothing reaches Groww", the exact symbol, side and amount or quantity);
//    No sends nothing; Yes makes the view read the replay again and send nothing if it ended or its day moved; then exactly one request, never resent. Enter in any box never places an order.
//    An unknown outcome (no answer, no contact, an unreadable answer) says the order may have gone through and the replay is read again; a refusal or a 409 is shown in the engine's words.
//  - auto-sell: turning it on asks first; turning it off does not; the switch shows what the engine answered (the replay read again), not the click.
//  - the replay day: when it changes, the price under the order box and anything typed are cleared; the price always shows the day it belongs to.
//  - the deals are read once for a replay day; the investor filter lives in the address (`inv`), and is used only when it is one of the investors the engine named.
// No form element, no browser storage, no outside request, no clock of its own. create(deps) is for tests; the browser registers one instance.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var F = lib("Format", "../components/format.js");

  var SEARCH_MS = 250, PRICE_MS = 350, MIN_CHARS = 2, MIN_LOOKUP = 3, MAX_OPTIONS = 8;
  var MAY = "The order may have gone through. Check Your portfolio below; nothing was sent again.";

  function esc(v) { return F.esc(F.shown(v)); }
  function plain(v) { return typeof v === "string" ? F.esc(v) : ""; }
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function table(caption, head, rows) {
    return '<div class="table-box rp-table" tabindex="0" role="region" aria-label="' + F.esc(caption) + '"><table><caption class="ov-sr">' + F.esc(caption) + "</caption><thead><tr>" + head + "</tr></thead><tbody>" + rows + "</tbody></table></div>";
  }
  function th(label, align) { return '<th scope="col"' + (align ? ' data-align="' + align + '"' : "") + ">" + (label === "" ? '<span class="ov-sr">Action</span>' : esc(label)) + "</th>"; }
  function td(text, align, tone) { return "<td" + (align ? ' data-align="' + align + '"' : "") + (tone ? ' data-tone="' + F.esc(tone) + '"' : "") + ">" + esc(text) + "</td>"; }

  function create(deps) {
    var M = deps.Model, Research = deps.Research, Toast = deps.Toast, Address = deps.Address, win = deps.win, hist = deps.history;
    var st = fresh(null, null), timers = {search: null, price: null};

    function fresh(page, slug) {
      return {page: page, slug: slug, day: null, form: {symbol: "", side: "buy", amount: "", qty: ""}, price: null, opts: [], note: "", seqSearch: 0, seqPrice: 0, deals: {key: null, res: null, pending: false}};
    }
    function clearTimers() { Object.keys(timers).forEach(function (k) { if (timers[k] !== null) { deps.clearTimeout(timers[k]); timers[k] = null; } }); }
    // one state per page and replay day: a new page, another replay or a new day starts clean (what was typed and the price under the box are of the day they were made on)
    function sync(ctx) {
      if (st.page === ctx.page && st.slug === ctx.slug && st.day === ctx.day) return;
      clearTimers();
      st = fresh(ctx.page, ctx.slug); st.day = ctx.day;
    }
    function toast(text) { if (Toast && typeof Toast.show === "function") Toast.show(text, "warning"); }
    function info(text) { if (Toast && typeof Toast.show === "function") Toast.show(text, "info"); }
    function orderSlot(ctx) { return ctx.slot("rp-order"); }
    function part(ctx, sel) { var el = orderSlot(ctx); return el && typeof el.querySelector === "function" ? el.querySelector(sel) : null; }
    function focusField(ctx, name) { var el = part(ctx, '[data-field="' + name + '"]'); if (el && typeof el.focus === "function") { try { el.focus(); } catch (e) { /* nothing to focus */ } } }

    // ---- the pieces of the order box that change without drawing the box again ---------------------------------------------------
    function priceText() {
      var p = st.price;
      if (!p) return "";
      if (p.state === "loading") return "Looking up the latest close as of " + (F.day(p.day) || F.NA) + "…";
      if (p.state === "error") return p.message;
      return M.closeLabel(p.closeDay) + ": " + F.inr(isNum(p.price) ? p.price : null);
    }
    function paintPrice(ctx) { var el = part(ctx, "[data-price]"); if (el) el.textContent = priceText(); }
    function paintNote(ctx) { var el = part(ctx, "[data-note]"); if (el) el.textContent = st.note; }
    function suggestHtml() {
      if (!st.opts.length) return "";
      return '<ul class="rp-options" aria-label="Matching companies">' + st.opts.map(function (o) {
        return '<li><button type="button" class="rp-option" data-suggest="' + F.esc(o.symbol) + '"><span class="rp-opt-name">' + plain(o.name) + '</span> <span class="rp-opt-sym">' + F.esc(o.symbol) + "</span></button></li>";
      }).join("") + "</ul>";
    }
    function paintSuggest(ctx) { var el = part(ctx, "[data-suggest]"); if (el) el.innerHTML = suggestHtml(); }
    function setNote(ctx, text) { st.note = typeof text === "string" ? text : ""; paintNote(ctx); }

    // ---- the day's close under the box ---------------------------------------------------------------------------------------------
    function lookupPrice(ctx, sym) {
      var S = st, seq = ++S.seqPrice, day = ctx.day;
      S.price = {symbol: sym, day: day, state: "loading", price: null, closeDay: null, message: ""}; paintPrice(ctx);
      ctx.read(function () { return ctx.api.lookup(ctx.slug, sym, {news: false}); }).then(function (res) {
        if (res === null || st !== S || seq !== S.seqPrice) return;
        var d = res.ok === true && isObj(res.data) ? res.data : null;
        if (d && d.today !== day) { S.price = null; paintPrice(ctx); return; }   // another day's price is never shown
        if (d) S.price = {symbol: sym, day: day, state: "ready", price: isNum(d.price) ? d.price : null, closeDay: M.lastCloseDay(d), message: ""};
        else S.price = {symbol: sym, day: day, state: "error", price: null, closeDay: null, message: res.ok === false && typeof res.message === "string" && res.message.trim() !== "" ? res.message : "The price could not be read."};
        paintPrice(ctx);
      });
    }
    function runSearch(ctx, S, text) {
      timers.search = null;
      if (st !== S || !ctx.alive()) return;
      var seq = ++S.seqSearch;
      ctx.read(function () { return Research.search(text); }).then(function (res) {
        if (res === null || st !== S || seq !== S.seqSearch) return;
        var list = res.ok === true && Array.isArray(res.data) ? res.data : [];
        S.opts = list.filter(function (o) { return isObj(o) && M.validSymbol(o.symbol) !== null; }).map(function (o) { return {symbol: M.validSymbol(o.symbol), name: typeof o.name === "string" ? o.name : ""}; }).slice(0, MAX_OPTIONS);
        paintSuggest(ctx);
      });
    }
    function known(ctx, S, sym) {
      var held = ((ctx.snap && ctx.snap.you && ctx.snap.you.positions) || []).some(function (p) { return isObj(p) && p.symbol === sym; });
      return held || S.opts.some(function (o) { return o.symbol === sym; });
    }
    function onSymbolTyped(ctx, value) {
      var S = st;
      clearTimers(); S.seqSearch++; S.seqPrice++; S.opts = []; S.price = null; paintSuggest(ctx); paintPrice(ctx);
      var text = typeof value === "string" ? value.trim() : "";
      if (Array.from(text).length >= MIN_CHARS) timers.search = deps.setTimeout(function () { runSearch(ctx, S, text); }, SEARCH_MS);
      var sym = M.validSymbol(text);
      // a price is asked for only when what is typed is a whole ticker: at least 3 characters, or exactly one the page itself offered (a suggestion) or a stock you hold
      if (sym !== null && sym.length >= MIN_CHARS) timers.price = deps.setTimeout(function () { timers.price = null; if (st === S && ctx.alive() && (sym.length >= MIN_LOOKUP || known(ctx, S, sym))) lookupPrice(ctx, sym); }, PRICE_MS);
    }
    // a stock chosen from a suggestion, a deal or a pick: it fills the box (never an order) and asks for the day's close
    function fill(ctx, symbol, side) {
      var sym = M.validSymbol(symbol);
      if (sym === null || !ctx.alive() || ctx.ended || ctx.busy()) return;
      clearTimers(); st.seqSearch++; st.opts = [];
      st.form.symbol = sym; st.form.amount = ""; st.form.qty = ""; st.note = ""; if (side === "buy" || side === "sell") st.form.side = side;
      ctx.redraw("rp-order"); focusField(ctx, "amount"); lookupPrice(ctx, sym);
    }

    // another section's "Use on order" (position size, trade cost): it fills the box and sends nothing; the person still presses Place. Refused on an ended replay and while a change is out.
    function use(ctx, spec) {
      if (!ctx || typeof ctx.alive !== "function" || !ctx.alive() || ctx.ended || ctx.busy() || !isObj(spec)) return false;
      sync(ctx);
      var sym = spec.symbol === undefined ? null : M.validSymbol(spec.symbol);
      if (spec.symbol !== undefined && sym === null) return false;
      var qty = isNum(spec.qty) && spec.qty > 0 ? String(spec.qty) : "", amount = isNum(spec.amount) && spec.amount > 0 ? String(spec.amount) : "";
      if ((qty === "") === (amount === "")) return false;
      clearTimers(); st.seqSearch++; st.opts = [];
      if (sym !== null) { st.form.symbol = sym; st.price = null; st.seqPrice++; }
      st.form.qty = qty; st.form.amount = amount; st.note = "";
      if (spec.side === "buy" || spec.side === "sell") st.form.side = spec.side;
      ctx.redraw("rp-order");
      if (sym !== null) lookupPrice(ctx, sym);
      focusField(ctx, sym !== null ? "qty" : "symbol");
      return true;
    }

    // ---- the order and Sell all --------------------------------------------------------------------------------------------------------
    function fields(ctx) {
      var out = {side: st.form.side};
      ["symbol", "amount", "qty"].forEach(function (k) { var el = part(ctx, '[data-field="' + k + '"]'); out[k] = el && typeof el.value === "string" ? el.value : st.form[k]; });
      return out;
    }
    function cleared(ctx) { st.form.symbol = ""; st.form.amount = ""; st.form.qty = ""; st.price = null; st.opts = []; st.seqPrice++; st.seqSearch++; }
    function validOrder(a) { return isObj(a) && a.ok === true && isObj(a.order) && typeof a.order.symbol === "string" && (a.order.side === "buy" || a.order.side === "sell"); }
    function done(ctx, S, res, ok) {   // what the section does with the answer of its change; it runs before the view draws the replay again
      if (!res || res.stale === true || res.cancelled === true || st !== S) return;
      if (res.ok === true) { ok(res.answer); return; }
      if (res.unknown === true) { setNote(ctx, ok.unknown ? ok.unknown : MAY); toast(ok.unknown ? ok.unknown : MAY); if (ok.clear) { ok.clear(); } return; }
      var text = typeof res.message === "string" && res.message.trim() !== "" ? res.message : "The request did not go through.";
      setNote(ctx, text); if (res.failed === true) toast(text);
    }
    function change(ctx, spec, ok) {   // the one place a change is asked for: the view holds the rules and makes the POST, this holds what to say about the answer
      var S = st;
      ctx.change(spec).then(function (res) { done(ctx, S, res, ok); });
    }
    function sendOrder(ctx, body, dialog) {
      var ok = function (answer) {
        var o = answer.order, text = (o.side === "sell" ? "Sold " : "Bought ") + F.number(isNum(o.qty) ? o.qty : null) + " " + F.shown(o.symbol) + " at " + F.inr(isNum(o.filled_avg_price) ? o.filled_avg_price : null);
        cleared(ctx); setNote(ctx, text); info(text);
      };
      ok.clear = function () { cleared(ctx); };
      change(ctx, {kind: "order", body: body, dialog: dialog, day: ctx.day, valid: validOrder}, ok);
    }
    function place(ctx) {
      if (!ctx.alive() || ctx.ended || ctx.busy()) return;
      var chk = M.orderCheck(fields(ctx), ctx.snap);
      if (!chk.ok) { setNote(ctx, chk.message); return; }
      setNote(ctx, "");
      var p = st.price, price = p && p.state === "ready" ? {symbol: p.symbol, day: p.day, price: p.price, closeDay: p.closeDay} : null;
      sendOrder(ctx, chk.body, M.orderConfirmation(chk.body, ctx.snap, price));
    }
    function sellAll(ctx, symbol) {
      if (!ctx.alive() || ctx.ended || ctx.busy()) return;
      var row = null, raw = null;
      M.you(ctx.snap).rows.forEach(function (r) { if (r.symbol === symbol && r.sellable) row = r; });
      ((ctx.snap && ctx.snap.you && ctx.snap.you.positions) || []).forEach(function (p) { if (isObj(p) && p.symbol === symbol) raw = p; });
      if (!row || !raw) return;
      var body = {symbol: symbol, side: "sell", qty: row.sellQty};
      setNote(ctx, "");
      sendOrder(ctx, body, M.orderConfirmation(body, ctx.snap, {symbol: symbol, day: ctx.day, price: raw.current_price, closeDay: raw.last_trade}, {sellAll: true}));
    }

    // ---- auto-sell ----------------------------------------------------------------------------------------------------------------------
    function validAuto(a) { return isObj(a) && a.ok === true && typeof a.auto_stop === "boolean"; }
    function autosell(ctx) {
      if (!ctx.alive() || ctx.ended || ctx.busy()) return;
      var turn = !(ctx.snap && ctx.snap.trial && ctx.snap.trial.auto_stop === true);
      var ok = function (answer) { var text = "Auto-sell is now " + (answer.auto_stop ? "on" : "off") + "."; setNote(ctx, text); info(text); };
      ok.unknown = "The answer did not arrive, so auto-sell may or may not have changed. The switch shows what the dashboard has.";
      change(ctx, {kind: "auto-stop", body: {on: turn}, dialog: turn ? M.autoSellConfirmation(ctx.snap) : null, valid: validAuto}, ok);
    }

    // ---- drawing -------------------------------------------------------------------------------------------------------------------------
    function drawYou(snap, ctx) {
      sync(ctx);
      var m = M.you(snap);
      if (m.state !== "ready") return {state: "error", message: m.message};
      var stat = function (k, v) { return '<div class="rp-stat"><span class="rp-stat-k">' + esc(k) + '</span><span class="rp-stat-v">' + esc(v) + "</span></div>"; };
      var body = '<p class="rp-note">as of ' + esc(m.day) + ", at the replay day's close</p>" + '<div class="rp-stats">' + stat("Account total", m.account.total) + stat("Cash", m.account.cash) + "</div>";
      if (m.empty) return {state: "ready", body: body + '<p class="rp-note">' + esc(m.empty) + "</p>"};
      var head = [["Stock"], ["Qty", "right"], ["Buy price", "right"], ["Price", "right"], ["Value", "right"], ["Profit / loss", "right"], ["P&L %", "right"], ["Trailing stop", "right"], [""]].map(function (h) { return th(h[0], h[1]); }).join("");
      var rows = m.rows.map(function (r) {
        var stop = r.stop + (r.stopHit ? " · reached" : "");
        return '<tr data-symbol="' + F.esc(r.symbol) + '"><th scope="row">' + esc(r.symbol) + (r.suspended ? ' <span class="rp-pill">' + F.esc(r.suspended) + "</span>" : "") + "</th>" + td(r.qty, "right") + td(r.buy, "right") + td(r.price, "right") + td(r.value, "right") +
          td(r.pl, "right", r.plTone) + td(r.plPct, "right", r.plPctTone) + td(stop, "right", r.stopHit ? "loss" : null) +
          "<td>" + (r.sellable ? '<button type="button" class="ov-button rp-sellall" data-sell-all="' + F.esc(r.symbol) + '" aria-label="Sell all ' + F.esc(r.symbol) + ' in this replay">Sell all…</button>' : r.noSell ? '<span class="rp-sub">' + F.esc(r.noSell) + "</span>" : "") + "</td></tr>";
      }).join("");
      return {state: "ready", body: body + table("Your portfolio", head, rows)};
    }
    function drawOrder(snap, ctx) {
      sync(ctx);
      if (ctx.ended) return {state: "ready", body: '<p class="rp-note">' + F.esc(M.ENDED) + "</p>"};
      var f = st.form, on = snap && snap.trial && snap.trial.auto_stop === true;
      var field = function (id, label, input) { return '<div class="rp-field"><label for="rp-o-' + id + '">' + F.esc(label) + "</label>" + input + "</div>"; };
      var side = function (v, label) { return '<button type="button" class="ov-button rp-side" data-side="' + v + '" aria-pressed="' + (f.side === v ? "true" : "false") + '">' + label + "</button>"; };
      return {state: "ready", body: '<p class="rp-note">On ' + esc(F.day(ctx.day)) + ". Practice money inside this replay only; nothing here reaches Groww.</p>" +
        '<div class="rp-form rp-order-form" role="group" aria-label="Practice order">' +
        field("symbol", "Stock", '<input id="rp-o-symbol" type="text" data-field="symbol" value="' + F.esc(f.symbol) + '" maxlength="80" placeholder="Ticker or company name" autocomplete="off" spellcheck="false">') +
        '<div class="rp-field"><span class="rp-label" id="rp-o-side">Side</span><div class="rp-seg" role="group" aria-labelledby="rp-o-side">' + side("buy", "Buy") + side("sell", "Sell") + "</div></div>" +
        field("amount", "Amount (₹)", '<input id="rp-o-amount" type="number" data-field="amount" value="' + F.esc(f.amount) + '" min="0" step="any" inputmode="decimal" placeholder="Amount">') +
        field("qty", "Shares", '<input id="rp-o-qty" type="number" data-field="qty" value="' + F.esc(f.qty) + '" min="0" step="1" inputmode="numeric" placeholder="Shares">') + "</div>" +
        '<div class="rp-suggest" data-suggest>' + suggestHtml() + "</div>" +
        '<p class="rp-px" data-price role="status" aria-live="polite">' + F.esc(priceText()) + "</p>" +
        '<div class="rp-actions"><button type="button" class="ov-button rp-place" data-action="place">Place practice order</button><span class="rp-status" data-note role="status" aria-live="polite">' + F.esc(st.note) + "</span></div>" +
        '<div class="rp-actions"><button type="button" class="ov-button rp-switch" role="switch" aria-checked="' + (on ? "true" : "false") + '" data-action="autosell">Auto-sell at my trailing stops: ' + (on ? "on" : "off") + "</button>" +
        '<span class="rp-note">Checked every trading day of a step. Turning it on asks first.</span></div>' +
        '<p class="rp-note">Fills at the replay day\'s closing price, whole shares, Indian delivery charges deducted.</p>'};
    }
    function currentInv() {
      var h = win && win.location ? win.location.hash : "";
      var p = Address.parse(typeof h === "string" ? h : "").params;
      return typeof p.inv === "string" ? p.inv : null;
    }
    function fetchDeals(ctx, S, D, key) {
      D.pending = true;
      ctx.read(function () { return ctx.api.deals(ctx.slug, {days: 30}); }).then(function (res) {
        if (res === null || st !== S || D.key !== key) { if (st === S && D.key === key) D.pending = false; return; }
        D.pending = false; D.res = res;
        ctx.redraw("rp-deals");
      });
    }
    function drawDeals(snap, ctx) {
      sync(ctx);
      var D = st.deals, key = ctx.slug + "|" + ctx.day;
      if (D.key !== key) { D.key = key; D.res = null; D.pending = false; }
      if (!D.res && !D.pending && !ctx.busy()) fetchDeals(ctx, st, D, key);   // nothing is read while a change (an Ask Claude, a tool) holds the replay
      if (!D.res && !D.pending && ctx.busy()) return {state: "ready", body: '<p class="rp-note">The deals are read when the job or request that holds this replay has finished.</p>'};   // not a "Loading…" that has no end in sight
      if (!D.res) return {state: "loading"};
      var m = M.deals(D.res, currentInv());
      if (m.state === "empty") return {state: "empty", message: m.message};
      if (m.state !== "ready") return {state: "ready", body: '<p class="section-error">' + F.esc(m.message) + '</p><button type="button" class="section-retry" data-action="retry-deals">Try again</button>'};
      var chips = m.filters.length > 2 ? '<div class="rp-chips" role="group" aria-label="Show deals by investor">' + m.filters.map(function (x) {
        return '<button type="button" class="ov-button rp-chip" data-inv="' + F.esc(x.value) + '" aria-pressed="' + (x.on ? "true" : "false") + '">' + F.esc(x.name) + "</button>"; }).join("") + "</div>" : "";
      var head = [["Reported"], ["Side"], ["Stock"], ["Shares", "right"], ["Price", "right"], ["Value", "right"], ["Exchange"], ["Who"], ["Client type"]].map(function (h) { return th(h[0], h[1]); }).join("");
      var rows = m.rows.map(function (r) {
        var stock = !ctx.ended && M.validSymbol(r.ticker) ? '<button type="button" class="rp-linkbtn" data-deal-stock="' + F.esc(r.ticker) + '" data-deal-side="' + (r.buy ? "buy" : r.side === "SELL" ? "sell" : "other") + '">' + esc(r.ticker) + "</button>" : esc(r.ticker);
        return "<tr><td>" + esc(r.reported) + "</td><td><b>" + esc(r.side) + "</b></td><td>" + stock + (r.name ? '<div class="rp-sub">' + F.esc(r.name) + "</div>" : "") + "</td>" +
          td(r.qty, "right") + td(r.price, "right") + td(r.value, "right") + "<td>" + plain(r.exchange) + "</td><td>" + esc(r.who) + "</td><td>" + plain(r.clientType) + "</td></tr>";
      }).join("");
      return {state: "ready", body: '<p class="rp-note">' + F.esc(m.sub) + "</p>" + chips + (m.rows.length ? table("Disclosed deals", head, rows) : '<p class="rp-note">' + F.esc(m.empty) + "</p>") + '<p class="rp-note">' + F.esc(m.note) + "</p>"};
    }
    function drawPicks(snap, ctx) {
      sync(ctx);
      var m = M.picks(snap);
      if (m.state === "error") return {state: "error", message: m.message};
      if (m.state === "empty") return {state: "empty", message: m.message};
      var head = [["Stock"], ["12-1 mom.", "right"], ["6 m", "right"], ["Agent"], [""]].map(function (h) { return th(h[0], h[1]); }).join("");
      var rows = m.rows.map(function (r) {
        return "<tr><td>" + esc(r.symbol) + (r.name ? '<div class="rp-sub">' + F.esc(r.name) + "</div>" : "") + "</td>" + td(r.r12_1, "right", r.r12_1Tone) + td(r.r6m, "right", r.r6mTone) + '<td><span class="rp-pill">' + F.esc(r.agent) + "</span></td>" +
          "<td>" + (!ctx.ended && M.validSymbol(r.symbol) ? '<button type="button" class="ov-button" data-copy="' + F.esc(r.symbol) + '" aria-label="Copy ' + F.esc(r.symbol) + ' into the order box">Copy</button>' : "") + "</td></tr>";
      }).join("");
      return {state: "ready", body: '<p class="rp-note">' + F.esc(m.sub) + "</p>" + table("The agent's picks", head, rows) + (m.willSell ? '<p class="rp-note">' + F.esc(m.willSell) + "</p>" : "") + '<p class="rp-note">' + F.esc(m.holds) + "</p>"};
    }

    // ---- the events the view forwards --------------------------------------------------------------------------------------------------
    function setInv(ctx, value) {
      var D = st.deals, names = D.res && D.res.ok === true && isObj(D.res.data) && Array.isArray(D.res.data.investors) ? D.res.data.investors : [];
      if (value !== "" && names.indexOf(value) < 0) return;
      var params = {r: ctx.slug}; if (value !== "") params.inv = value;
      Address.replace("replay", params, hist);
      ctx.redraw("rp-deals");
    }
    function onEvent(type, e, ctx) {
      if (!e || !ctx || !ctx.alive()) return;
      var t = e.target && typeof e.target.closest === "function" ? e.target : null;
      if (!t) return;
      sync(ctx);
      if (type === "keydown") { if (e.key === "Enter" && t.closest("[data-field]") && typeof e.preventDefault === "function") e.preventDefault(); return; }   // Enter in a box is never an order
      if (type === "input" || type === "change") {
        var box = t.closest("[data-field]");
        if (!box) return;
        var name = box.getAttribute("data-field");
        if (name !== "symbol" && name !== "amount" && name !== "qty") return;
        var v = typeof box.value === "string" ? box.value : "";
        st.form[name] = v;
        if (name === "symbol" && type === "input") onSymbolTyped(ctx, v);
        return;
      }
      if (type !== "click") return;
      var b = t.closest('button[data-action="place"]');
      if (b) { place(ctx); return; }
      b = t.closest("button[data-sell-all]"); if (b) { sellAll(ctx, b.getAttribute("data-sell-all")); return; }
      b = t.closest('button[data-action="autosell"]'); if (b) { autosell(ctx); return; }
      b = t.closest("button[data-side]");
      if (b) { var s = b.getAttribute("data-side"); if ((s === "buy" || s === "sell") && !ctx.ended && !ctx.busy()) { st.form.side = s; ctx.redraw("rp-order"); var again = part(ctx, 'button[data-side="' + s + '"]'); if (again && typeof again.focus === "function") again.focus(); } return; }
      b = t.closest("button[data-suggest]"); if (b) { fill(ctx, b.getAttribute("data-suggest"), null); return; }
      b = t.closest("button[data-deal-stock]"); if (b) { fill(ctx, b.getAttribute("data-deal-stock"), b.getAttribute("data-deal-side") === "buy" ? "buy" : null); return; }
      b = t.closest("button[data-copy]"); if (b) { fill(ctx, b.getAttribute("data-copy"), "buy"); return; }
      b = t.closest("button[data-inv]"); if (b) { setInv(ctx, b.getAttribute("data-inv") || ""); return; }
      b = t.closest('button[data-action="retry-deals"]');
      if (b) { st.deals.res = null; st.deals.pending = false; ctx.redraw("rp-deals"); }
    }

    return [{id: "rp-you", title: "Your portfolio", draw: drawYou}, {id: "rp-order", title: "Practice order", draw: drawOrder, on: onEvent, use: use},
      {id: "rp-deals", title: "Disclosed deals", draw: drawDeals}, {id: "rp-picks", title: "The agent's picks", draw: drawPicks}];
  }

  var api = {create: create};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") {
    window.IDEV = window.IDEV || {};
    var I = window.IDEV;
    I.ReplayDesk = api;
    I.ReplaySections = Array.isArray(I.ReplaySections) ? I.ReplaySections : [];
    if (I.ReplayDeskModel && I.ResearchService && I.Address) {
      create({Research: {search: function (q) { return I.ResearchService.search(q); }}, Model: I.ReplayDeskModel, Toast: I.Toast, Address: I.Address, win: window, history: window.history,
        setTimeout: function (f, ms) { return window.setTimeout(f, ms); }, clearTimeout: function (h) { window.clearTimeout(h); }}).forEach(function (e) { I.ReplaySections.push(e); });
    }
  }
})();
