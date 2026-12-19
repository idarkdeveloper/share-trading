// The Replay page's look-up, position size, trade cost, the two research tools and Claude's earlier answers: the sections rp-lookup, rp-size, rp-cost, rp-tools and rp-claude, registered into
// window.IDEV.ReplaySections for the open replay's view (replay-trial.js). The model (replay-tools-model.js) decides every word and figure; this file draws them, escapes every piece of engine
// text, and wires the events the view forwards (on(type, event, ctx)). It is practice money on past prices: nothing here reaches Groww, a real order, an approval, a setting or the kill switch,
// and the one paid call is Ask Claude (rp-claude): see "Ask Claude" below.
// A section holds no replay service. Reads go through ctx.read with ctx.api (reads only: the view drops an answer that lands after the page was left or the replay day changed); the one change this
// file asks for, a tool and the ask, goes through ctx.change({kind, body, ...}), and the view makes the POST itself.
//  - every result is for the replay day it shows; when the day changes the look-up, position size and trade cost results (and the tool results) are cleared; an answer for another day is never drawn;
//    "Use on order" is offered only from a result of the current replay day on an open replay, and it only fills the order box (the person still presses Place).
//  - a look-up never asks for news; "Show news" does, for the stock looked up (a newer look-up wins). Announcement files are links only when they pass the safe-link rule.
//  - a tool is a job: one press sends one request, both buttons go off while it runs, the job is followed by the shared poller (a refused job is never followed, the kind is checked on every poll),
//    a refusal or a 409 is shown in the server's words and never retried, and a request with no answer says the tool may be running and is never resent. The tools are off on an ended replay.
//  - tool results live only in the dashboard's memory; the page says so and shows each only for the replay day it was run on.
//  - Ask Claude: one paid call per confirmed press. The Ask box names the one stock to send (empty: none; a button may copy the look-up's stock into it, visibly; nothing is pre-filled). A press checks the
//    box, opens the shell's confirmation (Paid call, may use hindsight, the replay day, "Share sent": the stock or none, built by the view from the body) and asks the view to send exactly that stock; whatever is
//    typed after the press changes nothing. No (or Escape) sends nothing; Enter in the box never asks; a second press while one is out sends nothing (the view holds every other control too). The ask is never
//    sent again: not after a timeout, a dropped connection, an answer that cannot be read or one for another day (those say the call may have been made and may have been charged, and the replay is read again), not by a
//    timer, a return to the page or a reload. After every ask the button needs a fresh press and a fresh confirmation; the section shows the asks this page has sent since it was opened (the view counts them).
//    Off without a key and on an ended replay (the engine refuses both). The answer is shown with the day it was asked on, "may include hindsight" and the blind-ticker line; no figure is computed here.
// No form element, no browser storage, no outside request, no clock of its own. create(deps) is for tests; the browser registers one instance.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var F = lib("Format", "../components/format.js");

  var SEARCH_MS = 250, MIN_CHARS = 2, MAX_OPTIONS = 8;
  var WAIT = "Wait for the current action to finish.";
  var OTHER_DAY = "That answer was for another replay day, so it is not shown. Check again.";
  var UNKNOWN_TOOL = "The answer did not arrive, so the tool may be running on the server. Nothing was sent again. Use Reload results to see whether it finished.";
  var HELD = "A replay job is running on the server (see the line at the top). These buttons come back when it finishes.";
  var ASK_ENDED = "This replay has ended, so Claude cannot be asked about it: the engine refuses an ask on an ended replay. Earlier answers are shown below.";
  var ASK_INTRO = "One press asks Claude once about this replay day. It is a paid call and the answer may use hindsight. You confirm first, and nothing is sent without your Yes. No share is sent unless one is typed here (or taken from the look-up); the confirmation names exactly what would be sent.";
  var ASK_WAITING = "Waiting for Claude's answer (or for your Yes). Nothing else can be changed meanwhile, and nothing is sent again.";
  var UNKNOWN_ASK = "Claude's answer did not arrive in a form the page could use. The call may have been made and may have been charged. Nothing was sent again; the earlier answers are read again below. A new ask needs a new press and a new confirmation.";
  var CHARGED = " Claude may already have been called, and the call may have been charged. Nothing was sent again.";
  var TOOLS_OFF = "This replay has ended, so the tools are off. Results made on its last day, if any, are shown below.";

  function esc(v) { return F.esc(F.shown(v)); }
  function plain(v) { return typeof v === "string" ? F.esc(v) : ""; }
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function failText(res) { return isObj(res) && typeof res.message === "string" && res.message.trim() !== "" ? res.message : "Could not load this. Try again."; }
  function table(caption, head, rows) {
    return '<div class="table-box rp-table" tabindex="0" role="region" aria-label="' + F.esc(caption) + '"><table><caption class="ov-sr">' + F.esc(caption) + "</caption><thead><tr>" + head + "</tr></thead><tbody>" + rows + "</tbody></table></div>";
  }
  function th(label, align) { return '<th scope="col"' + (align ? ' data-align="' + align + '"' : "") + ">" + esc(label) + "</th>"; }
  function td(text, align) { return "<td" + (align ? ' data-align="' + align + '"' : "") + ">" + esc(text) + "</td>"; }
  function field(id, name, label, value, extra) {
    return '<div class="rp-field"><label for="' + id + '">' + F.esc(label) + '</label><input id="' + id + '" data-field="' + name + '" value="' + F.esc(value) + '" autocomplete="off" spellcheck="false" ' + extra + "></div>";
  }
  function button(action, label, extra) { return '<button type="button" class="ov-button" data-action="' + action + '"' + (extra || "") + ">" + F.esc(label) + "</button>"; }

  function create(deps) {
    var M = deps.Model, Research = deps.Research, Toast = deps.Toast, Jobs = deps.Jobs, Chart = deps.Chart;
    var st = fresh(null, null), timers = {lookup: null, size: null};

    function fresh(page, slug) {
      return {page: page, slug: slug, day: null, gen: 0, chart: null,
        lookup: {typed: "", opts: [], seq: 0, seqSearch: 0, query: null, res: null, problem: "", pending: false, news: null, deals: null, note: ""},
        size: {ticker: "", risk: "1", max: "10", opts: [], seq: 0, seqSearch: 0, res: null, problem: "", pending: false, note: ""},
        cost: {amount: "25000", seq: 0, res: null, problem: "", day: null, pending: false, note: ""},
        tools: {years: "3", res: null, loaded: false, pending: false, seq: 0, running: null, status: "", watcher: null},
        ask: {typed: "", pending: false, note: "", last: null, base: 0, sent: null, focus: null}};
    }
    function clearTimers() { Object.keys(timers).forEach(function (k) { if (timers[k] !== null) { deps.clearTimeout(timers[k]); timers[k] = null; } }); }
    function dropChart() { if (st.chart) { try { st.chart.destroy(); } catch (e) { /* already gone */ } st.chart = null; } }
    // one state per page and replay day: a new page, another replay or a new day starts clean (results, typed text and a running tool's job belong to the day they were made on)
    function sync(ctx) {
      if (st.page === ctx.page && st.slug === ctx.slug && st.day === ctx.day) return;
      clearTimers(); dropChart();
      st = fresh(ctx.page, ctx.slug); st.day = ctx.day;
    }
    function toast(text) { if (Toast && typeof Toast.show === "function") Toast.show(text, "warning"); }
    function part(ctx, id, sel) { var el = ctx.slot(id); return el && typeof el.querySelector === "function" ? el.querySelector(sel) : null; }
    function value(ctx, id, name, dflt) { var el = part(ctx, id, '[data-field="' + name + '"]'); return el && typeof el.value === "string" ? el.value : dflt; }
    function focusAction(ctx, id, name) { var el = part(ctx, id, 'button[data-action="' + name + '"]'); if (el && typeof el.focus === "function") { try { el.focus(); } catch (e) { /* nothing to focus */ } } }
    function setNote(ctx, id, B, text) { B.note = typeof text === "string" ? text : ""; var el = part(ctx, id, "[data-note]"); if (el) el.textContent = B.note; }
    function afterDraw(ctx, fn) { var S = st, g = ++S.gen; Promise.resolve().then(function () { if (st === S && g === S.gen && ctx.alive()) fn(); }); }

    // ---- suggestions (the same search as the order box) ---------------------------------------------------------------------------------
    function suggestHtml(B, attr) {
      if (!B.opts.length) return "";
      return '<ul class="rp-options" aria-label="Matching companies">' + B.opts.map(function (o) {
        return '<li><button type="button" class="rp-option" data-' + attr + '="' + F.esc(o.symbol) + '"><span class="rp-opt-name">' + plain(o.name) + '</span> <span class="rp-opt-sym">' + F.esc(o.symbol) + "</span></button></li>";
      }).join("") + "</ul>";
    }
    var BOX = {lookup: {id: "rp-lookup", attr: "lpick"}, size: {id: "rp-size", attr: "spick"}};
    function paintSuggest(ctx, which) { var el = part(ctx, BOX[which].id, "[data-suggest]"); if (el) el.innerHTML = suggestHtml(st[which], BOX[which].attr); }
    function typedBox(ctx, which, v) {
      var S = st, B = S[which];
      if (timers[which] !== null) { deps.clearTimeout(timers[which]); timers[which] = null; }
      B.seqSearch++; B.opts = []; paintSuggest(ctx, which);
      var text = typeof v === "string" ? v.trim() : "";
      if (Array.from(text).length >= MIN_CHARS) timers[which] = deps.setTimeout(function () { timers[which] = null; runSearch(ctx, S, which, text); }, SEARCH_MS);
    }
    function runSearch(ctx, S, which, text) {
      if (st !== S || !ctx.alive()) return;
      var B = S[which], seq = ++B.seqSearch;
      ctx.read(function () { return Research.search(text); }).then(function (res) {
        if (res === null || st !== S || seq !== B.seqSearch) return;
        var list = res.ok === true && Array.isArray(res.data) ? res.data : [];
        B.opts = list.filter(function (o) { return isObj(o) && M.ticker(o.symbol) !== null; }).map(function (o) { return {symbol: M.ticker(o.symbol), name: typeof o.name === "string" ? o.name : ""}; }).slice(0, MAX_OPTIONS);
        paintSuggest(ctx, which);
      });
    }

    // ---- the look-up -----------------------------------------------------------------------------------------------------------------
    function newsHtml(L) {
      var m = L.res && L.res.ok === true ? M.lookup(L.res, L.news, null).news : null;
      if (!m) return "";
      var ask = '<button type="button" class="ov-button" data-action="news">Show news</button>';
      if (m.state === "off") return ask + '<span class="rp-note"> The announcements of the 60 days before the replay date are fetched only when you ask; a company\'s first download can take up to half a minute.</span>';
      if (m.state === "loading") return '<p class="rp-note" role="status">' + F.esc(m.note) + "</p>";
      if (m.state === "error") return '<p class="rp-note">' + F.esc(failText(L.news)) + "</p>" + ask;
      if (!m.items.length) return '<p class="rp-note">' + F.esc(m.note) + "</p>";
      return '<ul class="rp-ann">' + m.items.map(function (a) {
        var label = a.text || a.category || "Open the announcement";
        return '<li><span class="rp-sub">' + esc(a.at) + (a.category ? " · " + plain(a.category) : "") + "</span><div>" + (a.link ? '<a href="' + F.esc(a.link) + '" target="_blank" rel="noopener noreferrer">' + F.esc(label) + "</a>" : plain(a.text || a.category)) + "</div></li>";
      }).join("") + "</ul>";
    }
    function dealsHtml(L) {
      var m = L.res && L.res.ok === true ? M.lookup(L.res, null, L.deals).deals : null;
      if (!m || m.state === "off") return "";
      if (m.state === "error") return '<p class="rp-note">' + F.esc(failText(L.deals)) + "</p>";
      if (m.state !== "ready") return '<p class="rp-note">' + F.esc(m.note) + "</p>";
      var head = [["Reported"], ["Side"], ["Shares", "right"], ["Price", "right"], ["Value", "right"], ["Who"]].map(function (h) { return th(h[0], h[1]); }).join("");
      var rows = m.rows.map(function (r) { return "<tr>" + td(r.reported) + "<td><b>" + esc(r.side) + "</b></td>" + td(r.qty, "right") + td(r.price, "right") + td(r.value, "right") + td(r.who) + "</tr>"; }).join("");
      return table("Disclosed deals in this stock", head, rows) + '<p class="rp-note">' + F.esc(m.note) + "</p>";
    }
    function paintNews(ctx) { var el = part(ctx, "rp-lookup", "[data-news]"); if (el) el.innerHTML = newsHtml(st.lookup); }
    function paintDeals(ctx) { var el = part(ctx, "rp-lookup", "[data-deals]"); if (el) el.innerHTML = dealsHtml(st.lookup); }
    function lookupResult(L, ctx) {
      if (L.pending) return '<p class="rp-note" role="status">Looking up ' + F.esc(L.query) + " as of " + esc(F.day(ctx.day)) + "…</p>";
      if (L.problem) return '<p class="section-error">' + F.esc(L.problem) + "</p>";
      if (!L.res) return "";
      if (L.res.ok !== true) return '<p class="section-error">' + F.esc(failText(L.res)) + "</p>";
      var m = M.lookup(L.res, null, null);
      if (m.state !== "ready") return '<p class="section-error">' + F.esc(m.message) + "</p>";
      var held = m.position ? '<p class="rp-line-text">Your holding: ' + esc(m.position.qty) + " shares, bought at " + esc(m.position.cost) + ", trailing stop " + esc(m.position.stop) + ".</p>" : "";
      return '<div class="rp-lk"><p class="rp-line-text"><b>' + esc(m.ticker) + "</b> · " + esc(m.price) + " · " + (m.closeDay ? "close on " + esc(F.day(m.closeDay)) : "latest close") + (m.verdict ? ' · <span class="rp-pill" data-tone="' + F.esc(m.verdictTone) + '">' + F.esc(m.verdict) + "</span>" : "") + "</p>" +
        (m.summary ? '<p class="rp-line-text">' + F.esc(m.summary) + "</p>" : "") + held + '<div class="rp-actions">' + button("sizeof", "Position size") + "</div>" +
        '<div class="rp-chart" data-chart="lookup"></div>' +
        '<h3 class="rp-sub">NSE announcements, last 60 days</h3><div data-news></div><h3 class="rp-sub">Disclosed deals in this stock</h3><div data-deals></div></div>';
    }
    function drawLookup(snap, ctx) {
      sync(ctx);
      var L = st.lookup, shown = L.res && L.res.ok === true && !L.pending && !L.problem ? M.lookup(L.res, null, null) : null;
      afterDraw(ctx, function () {
        paintNews(ctx); paintDeals(ctx);
        dropChart();
        var box = part(ctx, "rp-lookup", '[data-chart="lookup"]');
        if (shown && shown.state === "ready" && box && Chart && typeof Chart.mount === "function") st.chart = Chart.mount(box, {title: shown.chart.title, lines: shown.chart.lines, attribution: false});
      });
      return {state: "ready", body: '<p class="rp-note">Look up a stock as it stood on ' + esc(F.day(ctx.day)) + ": its price, momentum, your holding and what was public by then. Nothing after that day is shown.</p>" +
        '<div class="rp-form">' + field("rp-l-ticker", "lookup", "Stock", L.typed, 'maxlength="80" placeholder="Ticker or company name"') + "</div>" +
        '<div class="rp-suggest" data-suggest>' + suggestHtml(L, "lpick") + "</div>" +
        '<div class="rp-actions">' + button("lookup", "Check") + '<span class="rp-status" data-note role="status" aria-live="polite">' + F.esc(L.note) + "</span></div>" + lookupResult(L, ctx)};
    }
    function doLookup(ctx, raw) {
      sync(ctx);
      if (!ctx.alive()) return;
      var S = st, L = S.lookup, sym = M.ticker(raw);
      L.typed = typeof raw === "string" ? raw : "";
      if (sym === null) { setNote(ctx, "rp-lookup", L, M.BAD_TICKER); return; }
      if (ctx.busy()) { setNote(ctx, "rp-lookup", L, WAIT); return; }
      if (timers.lookup !== null) { deps.clearTimeout(timers.lookup); timers.lookup = null; }
      var seq = ++L.seq; L.typed = sym; L.query = sym; L.res = null; L.problem = ""; L.news = null; L.deals = null; L.pending = true; L.note = ""; L.opts = [];
      ctx.redraw("rp-lookup"); ctx.redraw("rp-claude"); focusAction(ctx, "rp-lookup", "lookup");   // (the Ask section offers the look-up's stock, so it follows the look-up)
      ctx.read(function () { return ctx.api.lookup(ctx.slug, sym, {news: false}); }).then(function (res) {
        if (res === null || st !== S || seq !== L.seq) return;
        L.pending = false;
        var d = res.ok === true && isObj(res.data) ? res.data : null, mine = !d || d.today === ctx.day;
        if (!mine) { L.res = null; L.problem = OTHER_DAY; } else L.res = res;
        ctx.redraw("rp-lookup"); ctx.redraw("rp-claude");
        if (d && mine && !ctx.busy()) loadDeals(ctx, S, sym, seq);
      });
    }
    function loadDeals(ctx, S, sym, seq) {
      var L = S.lookup; L.deals = {pending: true}; paintDeals(ctx);
      ctx.read(function () { return ctx.api.deals(ctx.slug, {days: 90, ticker: sym}); }).then(function (res) {
        if (res === null || st !== S || seq !== L.seq) return;
        var d = res.ok === true && isObj(res.data) ? res.data : null;
        L.deals = d && d.today !== ctx.day ? {ok: false, status: 0, message: OTHER_DAY} : res; paintDeals(ctx);
      });
    }
    function doNews(ctx) {
      sync(ctx);
      var S = st, L = S.lookup;
      if (!ctx.alive() || ctx.busy() || L.pending || !L.res || L.res.ok !== true || L.query === null) return;
      if (L.news && (L.news.pending === true || L.news.ok === true)) return;
      var seq = L.seq, sym = L.query; L.news = {pending: true}; paintNews(ctx);
      ctx.read(function () { return ctx.api.news(ctx.slug, sym); }).then(function (res) {
        if (res === null || st !== S || seq !== L.seq) return;   // a newer look-up won
        var d = res.ok === true && isObj(res.data) ? res.data : null;
        L.news = d && (d.today !== ctx.day || d.ticker !== sym) ? {ok: false, status: 0, message: OTHER_DAY} : res; paintNews(ctx);
      });
    }

    // ---- position size -----------------------------------------------------------------------------------------------------------------
    function sizeResult(Z, ctx) {
      if (Z.pending) return '<p class="rp-note" role="status">Sizing ' + F.esc(Z.ticker) + "…</p>";
      if (Z.problem) return '<p class="section-error">' + F.esc(Z.problem) + "</p>";
      if (!Z.res) return "";
      if (Z.res.ok !== true) return '<p class="section-error">' + F.esc(failText(Z.res)) + "</p>";
      var m = M.size(Z.res, {ended: ctx.ended, day: ctx.day});
      if (m.state !== "ready") return '<p class="section-error">' + F.esc(m.message) + "</p>";
      return (m.warning ? '<p class="rp-callout rp-line-text">' + F.esc(m.warning) + "</p>" : "") + '<p class="rp-line-text"><b>' + esc(m.ticker) + "</b> · for " + esc(m.day) + "</p>" +
        '<dl class="rp-kv">' + m.rows.map(function (r) { return "<div><dt>" + F.esc(r.label) + "</dt><dd>" + esc(r.value) + "</dd></div>"; }).join("") + "</dl>" +
        '<p class="rp-note">' + F.esc(m.basis) + "</p>" + (m.useOnOrder ? '<div class="rp-actions">' + button("usesize", "Use on order") + "</div>" : "");
    }
    function drawSize(snap, ctx) {
      sync(ctx);
      var Z = st.size;
      return {state: "ready", body: '<p class="rp-note">How many shares your practice account could buy on ' + esc(F.day(ctx.day)) + ", from your equity then and prices up to that day.</p>" +
        '<div class="rp-form">' + field("rp-z-ticker", "sizeticker", "Stock", Z.ticker, 'maxlength="80" placeholder="Ticker or company name"') +
        field("rp-z-risk", "risk", "Risk % of equity", Z.risk, 'inputmode="decimal"') + field("rp-z-max", "max", "Max position %", Z.max, 'inputmode="decimal"') + "</div>" +
        '<div class="rp-suggest" data-suggest>' + suggestHtml(Z, "spick") + "</div>" +
        '<div class="rp-actions">' + button("size", "Size it") + '<span class="rp-status" data-note role="status" aria-live="polite">' + F.esc(Z.note) + "</span></div>" + sizeResult(Z, ctx)};
    }
    function doSize(ctx, fromSym) {
      sync(ctx);
      if (!ctx.alive()) return;
      var S = st, Z = S.size;
      if (typeof fromSym === "string") Z.ticker = fromSym; else Z.ticker = value(ctx, "rp-size", "sizeticker", Z.ticker);
      Z.risk = value(ctx, "rp-size", "risk", Z.risk); Z.max = value(ctx, "rp-size", "max", Z.max);
      var chk = M.sizeCheck({ticker: Z.ticker, risk: Z.risk, max: Z.max});
      if (!chk.ok) { if (typeof fromSym === "string") { ctx.redraw("rp-size"); } setNote(ctx, "rp-size", Z, chk.message); return; }
      if (ctx.busy()) { setNote(ctx, "rp-size", Z, WAIT); return; }
      if (timers.size !== null) { deps.clearTimeout(timers.size); timers.size = null; }
      var seq = ++Z.seq; Z.ticker = chk.ticker; Z.res = null; Z.problem = ""; Z.pending = true; Z.note = ""; Z.opts = [];
      ctx.redraw("rp-size"); focusAction(ctx, "rp-size", "size");
      ctx.read(function () { return ctx.api.size(ctx.slug, chk.ticker, chk.risk, chk.max); }).then(function (res) {
        if (res === null || st !== S || seq !== Z.seq) return;
        Z.pending = false;
        var d = res.ok === true && isObj(res.data) ? res.data : null;
        if (d && d.today !== ctx.day) { Z.res = null; Z.problem = OTHER_DAY; } else Z.res = res;
        ctx.redraw("rp-size");
      });
    }

    // ---- trade cost --------------------------------------------------------------------------------------------------------------------
    function costResult(C, ctx) {
      if (C.pending) return '<p class="rp-note" role="status">Calculating…</p>';
      if (!C.res) return "";
      if (C.res.ok !== true) return '<p class="section-error">' + F.esc(failText(C.res)) + "</p>";
      var m = M.cost(C.res);
      if (m.state !== "ready") return '<p class="section-error">' + F.esc(m.message) + "</p>";
      var head = [["Charge"], ["Buy", "right"], ["Sell", "right"]].map(function (h) { return th(h[0], h[1]); }).join("");
      var rows = m.rows.map(function (r) { return '<tr><th scope="row">' + F.esc(r.label) + "</th>" + td(r.buy, "right") + td(r.sell, "right") + "</tr>"; }).join("");
      return '<p class="rp-line-text">For ' + esc(m.amount) + ", under the replay's delivery charges (the same on every day)</p>" + table("Charges for one buy and one sell", head, rows) +
        '<dl class="rp-kv"><div><dt>Charges, round trip</dt><dd>' + esc(m.charges) + "</dd></div><div><dt>" + F.esc(m.slippage) + "</dt><dd>" + esc(m.total) + "</dd></div></dl>" +
        '<p class="rp-note">' + F.esc(m.breakEven) + "</p>" + (!ctx.ended && C.day === ctx.day ? '<div class="rp-actions">' + button("usecost", "Use on order") + "</div>" : "");
    }
    function drawCost(snap, ctx) {
      sync(ctx);
      var C = st.cost;
      return {state: "ready", body: '<p class="rp-note">What one buy and one sell of an amount cost under the Indian delivery charges the replay deducts.</p>' +
        '<div class="rp-form">' + field("rp-c-amount", "costamount", "Amount (₹)", C.amount, 'inputmode="decimal"') + "</div>" +
        '<div class="rp-actions">' + button("cost", "Calculate") + '<span class="rp-status" data-note role="status" aria-live="polite">' + F.esc(C.note) + "</span></div>" + costResult(C, ctx)};
    }
    function doCost(ctx) {
      sync(ctx);
      if (!ctx.alive()) return;
      var S = st, C = S.cost;
      C.amount = value(ctx, "rp-cost", "costamount", C.amount);
      var chk = M.costCheck(C.amount);
      if (!chk.ok) { setNote(ctx, "rp-cost", C, chk.message); return; }
      if (ctx.busy()) { setNote(ctx, "rp-cost", C, WAIT); return; }
      var seq = ++C.seq; C.res = null; C.problem = ""; C.pending = true; C.note = ""; C.day = ctx.day;
      ctx.redraw("rp-cost"); focusAction(ctx, "rp-cost", "cost");
      ctx.read(function () { return ctx.api.cost(ctx.slug, chk.amount); }).then(function (res) {
        if (res === null || st !== S || seq !== C.seq) return;
        C.pending = false; C.res = res; ctx.redraw("rp-cost");
      });
    }

    // ---- Use on order: fills the order box, sends nothing -----------------------------------------------------------------------------------
    function orderEntry() {
      var list = typeof deps.Sections === "function" ? deps.Sections() : null, found = null;
      (Array.isArray(list) ? list : []).forEach(function (e) { if (isObj(e) && e.id === "rp-order" && typeof e.use === "function") found = e; });
      return found;
    }
    function useOnOrder(ctx, spec, B, id) {
      var entry = orderEntry();
      if (!entry || entry.use(ctx, spec) !== true) setNote(ctx, id, B, "The order box is not available right now.");
    }
    function useSize(ctx) {
      var Z = st.size, m = Z.res ? M.size(Z.res, {ended: ctx.ended, day: ctx.day}) : null;
      if (!ctx.alive() || !m || m.state !== "ready" || !m.useOnOrder) return;
      useOnOrder(ctx, {symbol: m.useOnOrder.symbol, side: "buy", qty: m.useOnOrder.qty}, Z, "rp-size");
    }
    function useCost(ctx) {
      var C = st.cost, m = C.res ? M.cost(C.res) : null, chk = M.costCheck(C.amount);
      if (!ctx.alive() || ctx.ended || !m || m.state !== "ready" || C.day !== ctx.day || !chk.ok) return;
      useOnOrder(ctx, {amount: chk.amount}, C, "rp-cost");
    }

    // ---- the two research tools --------------------------------------------------------------------------------------------------------------
    function loadTools(ctx) {
      var S = st, T = S.tools, seq = ++T.seq;
      T.pending = true;
      ctx.read(function () { return ctx.api.tools(ctx.slug); }).then(function (res) {
        if (res === null || st !== S || seq !== T.seq) return;
        T.pending = false; T.loaded = true; T.res = res; ctx.redraw("rp-tools");
      });
    }
    function drawTools(snap, ctx) {
      sync(ctx);
      var T = st.tools, ended = ctx.ended;
      if (!T.loaded && !T.pending && !ctx.busy()) loadTools(ctx);
      var m = T.res && T.res.ok === true ? M.tools(T.res, {day: ctx.day}) : null, elsewhere = ctx.held === true, running = T.running !== null || elsewhere;
      var results = !T.res ? '<p class="rp-note" role="status">Reading what was run on this replay day…</p>' : T.res.ok !== true ? '<p class="section-error">' + F.esc(failText(T.res)) + "</p>" :
        m.items.length ? m.items.map(function (i) { return '<h3 class="rp-sub">' + F.esc(i.title) + '</h3><pre class="rp-pre" tabindex="0" role="region" aria-label="' + F.esc(i.title) + '">' + F.esc(i.text) + "</pre>"; }).join("") : '<p class="rp-note">' + F.esc(m.empty) + "</p>";
      var controls = ended ? '<p class="rp-note">' + F.esc(TOOLS_OFF) + "</p>" :
        '<div class="rp-form">' + field("rp-t-years", "years", "Years of history (1 to 5)", T.years, 'inputmode="numeric"') + "</div>" +
        '<div class="rp-actions">' + button("runsignal", "Run signal lab", running ? " disabled" : "") + button("runfactor", "Run factor backtest", running ? " disabled" : "") + button("reload", "Reload results", running ? " disabled" : "") +
        '<span class="rp-status" data-note role="status" aria-live="polite">' + F.esc(elsewhere && T.running === null ? HELD : T.status) + "</span></div>";
      return {state: "ready", body: '<p class="rp-note">Both tools use the stocks and prices known on ' + esc(F.day(ctx.day)) + " only. Neither uses AI; each can take a while.</p>" + controls + results + '<p class="rp-note">' + F.esc(M.TOOLS_NOTE) + "</p>"};
    }
    function validJob(a) { return isObj(a) && a.kind === "replay_tool" && typeof a.id === "number" && isFinite(a.id); }
    function toolStatus(ctx, S, text) { var T = S.tools; T.status = typeof text === "string" ? text : ""; if (st === S) { var el = part(ctx, "rp-tools", "[data-note]"); if (el) el.textContent = T.status; } }
    function runTool(ctx, kind) {
      sync(ctx);
      if (!ctx.alive() || ctx.ended || ctx.busy()) return;
      var S = st, T = S.tools;
      if (T.running !== null) return;
      T.years = value(ctx, "rp-tools", "years", T.years);
      var chk = M.years(T.years);
      if (!chk.ok) { toolStatus(ctx, S, chk.message); return; }
      T.running = kind; T.status = M.TOOL_START; ctx.redraw("rp-tools");
      ctx.change({kind: "tool", body: {kind: kind, years: chk.years}, day: ctx.day, valid: validJob, reread: false, onProgress: function (text) { if (st === S && T.running !== null) toolStatus(ctx, S, text); }}).then(function (res) {
        if (st !== S || !res || res.stale === true) return;
        if (res.ok === true) { finished(ctx, S, res.answer); return; }
        T.running = null;
        if (res.unknown === true) T.status = UNKNOWN_TOOL;
        else { T.status = typeof res.message === "string" && res.message.trim() !== "" ? res.message : "The request did not go through."; if (res.failed === true) toast(T.status); }
        ctx.redraw("rp-tools");
      });
    }
    function finished(ctx, S, end) {   // the view followed the job and hands over its last answer
      var T = S.tools;
      T.running = null;
      var good = isObj(end) && end.ok === true, text = isObj(end) && typeof end.message === "string" && end.message.trim() !== "" ? end.message : (good ? "The tool finished." : "The tool did not go through.");
      T.status = text;
      if (!good) toast(text);
      ctx.redraw("rp-tools");
      if (good) { T.loaded = false; T.res = null; loadTools(ctx); }
    }

    // ---- Ask Claude about this day, and Claude's earlier answers ---------------------------------------------------------------------------------
    function answerHtml(a) {
      return '<div class="rp-ans"><p class="rp-sub" data-ans-head tabindex="-1">' + F.esc(a.heading) + "</p>" + (a.summary ? '<p class="rp-line-text">' + F.esc(a.summary) + "</p>" : "") +
        a.calls.map(function (c) { return '<p class="rp-line-text"><b>' + esc(c.action) + "</b> " + esc(c.ticker) + ' <span class="rp-pill">' + esc(c.confidence) + "</span>" + (c.line ? '<span class="rp-sub">' + F.esc(c.line) + "</span>" : "") + "</p>"; }).join("") + "</div>";
    }
    function askBlock(m, ctx, A) {
      if (ctx.ended) return '<p class="rp-note">' + F.esc(ASK_ENDED) + "</p>";
      var L = st.lookup, looked = L.query !== null && L.res && L.res.ok === true ? L.query : null;
      var off = !m.ready || A.pending || ctx.held === true, shown = M.ticker(A.typed);
      var note = A.pending ? ASK_WAITING : !m.ready ? m.note : A.note;
      return '<div class="rp-ask"><p class="rp-note">' + F.esc(ASK_INTRO) + "</p>" +
        '<div class="rp-form">' + field("rp-a-ticker", "asktick", "Stock to send Claude (optional)", A.typed, 'maxlength="80" placeholder="Leave empty to send no stock"') + "</div>" +
        '<div class="rp-actions">' + button("ask", "Ask Claude…", off ? " disabled" : "") + (looked !== null && looked !== shown ? button("askuse", "Use " + looked + " from the look-up", A.pending ? " disabled" : "") : "") +
        (A.typed.trim() !== "" ? button("askclear", "Clear", A.pending ? " disabled" : "") : "") + '<span class="rp-status" data-note role="status" aria-live="polite">' + F.esc(note) + "</span></div>" +
        '<p class="rp-note" data-asks>Asks sent from this page since it was opened: ' + F.esc(F.number(ctx.sent("ask"))) + "</p></div>";
    }
    function drawClaude(snap, ctx) {
      sync(ctx);
      var m = M.claude(snap), A = st.ask;
      var inList = !!A.last && Array.isArray(snap && snap.claude) && snap.claude.length > A.base;   // the replay's own list holds it now (newest first): the heading stays, the answer is not drawn twice
      var answers = m.answers.length ? m.answers.map(answerHtml).join("") : '<p class="rp-note">' + F.esc(m.empty) + "</p>";
      var fresh = A.last ? '<h3 class="rp-sub">Just received · Share sent: ' + F.esc(A.sent === null || A.sent === undefined ? "none" : A.sent) + "</h3>" + (inList ? '<p class="rp-note">This is the first answer below.</p>' : answerHtml(M.answer(A.last))) : "";   // kept until the next ask or a day change   // the stock the confirmed body carried, not what the box holds now
      if (A.focus) focusLater(ctx, A);
      return {state: "ready", body: '<p class="rp-callout rp-line-text rp-hindsight">' + F.esc(m.warning) + "</p>" + (m.blind ? '<p class="rp-note">' + F.esc(m.blind) + "</p>" : "") + askBlock(m, ctx, A) +
        '<p class="rp-note">' + F.esc(m.note) + "</p>" + fresh + answers};
    }
    // the section is drawn again around the confirmation and again after the replay is read, so focus is put back after the draw that is on the screen: the Ask button after a No, the answer's heading after an answer;
    // it is asked for until the person does something else (an input or a click anywhere on the page)
    function focusLater(ctx, A) {
      var want = A.focus, S = st;
      Promise.resolve().then(function () {
        if (st !== S || A.focus !== want || !ctx.alive()) return;
        var el = part(ctx, "rp-claude", want === "answer" ? "[data-ans-head]" : 'button[data-action="ask"]');
        if (el && typeof el.focus === "function") { try { el.focus(); } catch (e) { /* nothing to focus */ } }
      });
    }
    // Refused BEFORE Claude was called, so nothing was charged: no key (the 403 with the engine's no-key words), another job holding the replay (409), no such replay (404), and the two 400s the engine raises before the call (the replay has ended; the stock is not a ticker).
    // Every other failure (a timeout, a 500, any other 400 such as an error from inside the call) may have been made and charged, so it says so.
    function refusedBeforeTheCall(status, message) {
      if (status === 403) return typeof message === "string" && /needs ANTHROPIC_API_KEY/.test(message);   // the engine's own no-key refusal (web.py _ask); any other 403 (a PermissionError raised while saving AFTER the call) is ambiguous
      if (status === 409 || status === 404) return true;
      return status === 400 && typeof message === "string" && (/^this replay has ended; it is read-only/.test(message) || /is not a valid ticker/.test(message));
    }
    function validAnswer(day) { return function (a) { return isObj(a) && a.date === day && Array.isArray(a.recommendations) && typeof a.summary === "string"; }; }
    function doAsk(ctx) {
      sync(ctx);
      if (!ctx.alive() || ctx.ended || ctx.busy()) return;
      var S = st, A = S.ask, snap = ctx.snap;
      if (A.pending || !snap || snap.claude_ready !== true) return;
      A.typed = value(ctx, "rp-claude", "asktick", A.typed);
      var chk = M.askCheck(A.typed);
      if (!chk.ok) { setNote(ctx, "rp-claude", A, chk.message); return; }
      var dlg = M.askConfirmation(snap, chk.ticker, {sent: ctx.sent("ask")}), day = ctx.day, before = Array.isArray(snap.claude) ? snap.claude.length : 0;
      A.pending = true; A.note = ""; ctx.redraw("rp-claude");
      ctx.change({kind: "ask", body: {ticker: chk.ticker}, dialog: dlg, day: day, valid: validAnswer(day), unknown: UNKNOWN_ASK}).then(function (res) {
        if (st !== S) return;   // another page, replay or replay day: this ask is not this section's any more
        A.pending = false;
        if (!res || res.stale === true) { ctx.redraw("rp-claude"); return; }
        if (res.ok === true) { A.last = res.answer; A.base = before; A.sent = res.body && Object.prototype.hasOwnProperty.call(res.body, "ticker") && res.body.ticker !== null ? res.body.ticker : "none"; A.focus = "answer"; A.note = "Claude answered for " + (F.day(day) || F.NA) + ". The replay's earlier answers are read again below."; }
        else {
          if (res.cancelled === true) A.note = "Nothing was sent.";
          else if (res.unknown === true) A.note = UNKNOWN_ASK;
          else if (res.failed === true) A.note = (typeof res.message === "string" && res.message.trim() !== "" ? res.message : "The request did not go through.") + (res.status >= 400 && !refusedBeforeTheCall(res.status, res.message) ? CHARGED : "");
          else A.note = typeof res.message === "string" && res.message.trim() !== "" ? res.message : "Nothing was sent.";
          A.focus = "ask";   // the button was drawn again around the confirmation: focus goes back to it
        }
        ctx.redraw("rp-claude");
      });
    }

    // ---- the events the view forwards ----------------------------------------------------------------------------------------------------------
    function onEvent(type, e, ctx) {
      if (!e || !ctx || !ctx.alive()) return;
      var t = e.target && typeof e.target.closest === "function" ? e.target : null;
      if (!t) return;
      sync(ctx);
      if (type === "click" || type === "input" || type === "keydown" || type === "change") st.ask.focus = null;   // the person did something else: focus is theirs
      var box = t.closest("[data-field]"), name = box && typeof box.getAttribute === "function" ? box.getAttribute("data-field") : null;
      if (type === "input" || type === "change") {
        if (!box || typeof box.value !== "string") return;
        var v = box.value;
        if (name === "years") st.tools.years = v;
        else if (name === "lookup") { st.lookup.typed = v; if (type === "input") typedBox(ctx, "lookup", v); }
        else if (name === "sizeticker") { st.size.ticker = v; if (type === "input") typedBox(ctx, "size", v); }
        else if (name === "risk") st.size.risk = v;
        else if (name === "max") st.size.max = v;
        else if (name === "costamount") st.cost.amount = v;
        else if (name === "asktick") st.ask.typed = v;
        return;
      }
      if (type === "keydown") {   // Enter in a box presses its own button; these boxes only ever read
        if (e.key !== "Enter" || !box) return;
        if (name === "lookup" || name === "sizeticker" || name === "risk" || name === "max" || name === "costamount" || name === "asktick") { if (typeof e.preventDefault === "function") e.preventDefault(); }
        if (name === "asktick") return;   // Enter in the Ask box never asks: only its button, and then only after a Yes
        if (name === "lookup") doLookup(ctx, value(ctx, "rp-lookup", "lookup", st.lookup.typed));
        else if (name === "sizeticker" || name === "risk" || name === "max") doSize(ctx);
        else if (name === "costamount") doCost(ctx);
        return;
      }
      if (type !== "click") return;
      var b = t.closest("button[data-action]");
      if (b) {
        if (b.disabled === true) return;
        var a = typeof b.getAttribute === "function" ? b.getAttribute("data-action") : null;
        if (a === "lookup") doLookup(ctx, value(ctx, "rp-lookup", "lookup", st.lookup.typed));
        else if (a === "news") doNews(ctx);
        else if (a === "sizeof") { if (st.lookup.query !== null && st.lookup.res && st.lookup.res.ok === true) doSize(ctx, st.lookup.query); }
        else if (a === "size") doSize(ctx);
        else if (a === "usesize") useSize(ctx);
        else if (a === "cost") doCost(ctx);
        else if (a === "usecost") useCost(ctx);
        else if (a === "runsignal") runTool(ctx, "signal_lab");
        else if (a === "runfactor") runTool(ctx, "factor_backtest");
        else if (a === "ask") doAsk(ctx);
        else if (a === "askuse") { var A = st.ask; if (!A.pending && st.lookup.query !== null && st.lookup.res && st.lookup.res.ok === true) { A.typed = st.lookup.query; A.note = ""; ctx.redraw("rp-claude"); } }
        else if (a === "askclear") { if (!st.ask.pending) { st.ask.typed = ""; st.ask.note = ""; ctx.redraw("rp-claude"); } }
        else if (a === "reload") { if (!ctx.busy() && st.tools.running === null) { st.tools.loaded = false; st.tools.res = null; loadTools(ctx); ctx.redraw("rp-tools"); } }
        return;
      }
      b = t.closest("button[data-lpick]");
      if (b) { var s1 = M.ticker(b.getAttribute("data-lpick")); if (s1 !== null) { st.lookup.typed = s1; doLookup(ctx, s1); } return; }
      b = t.closest("button[data-spick]");
      if (b) { var s2 = M.ticker(b.getAttribute("data-spick")); if (s2 !== null) { st.size.ticker = s2; st.size.opts = []; ctx.redraw("rp-size"); } }
    }

    return [{id: "rp-tools", title: "Tools as of today", draw: drawTools, on: onEvent}, {id: "rp-lookup", title: "Look up a stock", draw: drawLookup}, {id: "rp-size", title: "Position size", draw: drawSize},
      {id: "rp-cost", title: "Trade cost", draw: drawCost}, {id: "rp-claude", title: "Ask Claude about this day", draw: drawClaude}];
  }

  var api = {create: create};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") {
    window.IDEV = window.IDEV || {};
    var I = window.IDEV;
    I.ReplayTools = api;
    I.ReplaySections = Array.isArray(I.ReplaySections) ? I.ReplaySections : [];
    if (I.ReplayToolsModel && I.ReplayJobs && I.ResearchService) {
      create({Model: I.ReplayToolsModel, Research: {search: function (q) { return I.ResearchService.search(q); }}, Toast: I.Toast, Jobs: I.ReplayJobs, Chart: I.ChartPanel,
        Sections: function () { return I.ReplaySections; }, setTimeout: function (f, ms) { return window.setTimeout(f, ms); }, clearTimeout: function (h) { window.clearTimeout(h); }}).forEach(function (e) { I.ReplaySections.push(e); });
    }
  }
})();
