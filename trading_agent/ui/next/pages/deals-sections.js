// The Deals and orders page, part 2: the four sections under the approvals, drawn into the slots dl-orders, dl-deals, dl-insider and dl-funds
// (the approvals section is deals.js and is not touched from here). deals.js calls mount(root, ctx) once its slots exist and leave() when the page
// is left. Every section loads on its own: one Loader and one generation number each, so a late or older answer never draws, and a failure marks
// only that section ("Could not load this. Try again." with button[data-retry]). A refresh that fails keeps the figures of the earlier read on
// screen, marked with the time of that read; a section that never loaded shows the plain failure. GET only: the order history and the deals come
// from GET /api/state, the worst dips from GET /api/trade-worst (asked once, after the trades table first drew), the books from GET /api/insider
// and GET /api/big-money. No control here orders anything. The view, the funds' side and the deal filters live in the address (state/address.js,
// replaced in place, never in browser storage). Engine text is escaped by every draw function here.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var Sec = lib("Section", "../components/section.js"), Metric = lib("MetricCard", "../components/metric-card.js"), Badge = lib("StatusBadge", "../components/status-badge.js");
  var F = lib("Format", "../components/format.js"), Table = lib("DataTable", "../components/data-table.js"), Addr = lib("Address", "../state/address.js");

  var ORD = "dl-orders", DEA = "dl-deals", INS = "dl-insider", FUN = "dl-funds";
  var TITLES = {"dl-orders": "Order history", "dl-deals": "Disclosed deals", "dl-insider": "Promoter and director buying", "dl-funds": "Funds buying and selling"};
  var TICK_MS = 60000, BOOK_EVERY = 5, WORST_EVERY_MS = 300000;   // orders and deals every minute; the books every 5 minutes (the watch refreshes them every 15); worst dips at most every 5
  var TONES = ["profit", "loss", "warning", "flat", "none"];
  var RESEARCH_LINK = /^#research\?stock=[A-Za-z0-9%._\-]+$/;   // the only link a cell may carry: this site's research page, built by Address.build

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function esc(v) { return F.esc(v === undefined || v === null ? "" : v); }
  function tone(t) { return TONES.indexOf(t) >= 0 ? t : "none"; }
  // The server's own words for a {status: number, message} failure, else the plain sentence.
  function errText(e) { return isObj(e) && typeof e.status === "number" && isFinite(e.status) && typeof e.message === "string" && F.shown(e.message) !== F.NA ? e.message : "Could not load this."; }

  // ---- drawing ------------------------------------------------------------------------------------------------------------------
  function cellHtml(c, col) {
    c = isObj(c) ? c : {text: F.NA};
    var main;
    if (c.muted) main = Badge.html("muted", (c.lead || "") + c.text);
    else {
      var body = esc(c.text);
      if (typeof c.href === "string" && RESEARCH_LINK.test(c.href)) body = '<a href="' + esc(c.href) + '">' + body + "</a>";
      main = esc(c.lead) + body + esc(c.tail);
    }
    var lines = Array.isArray(c.lines) ? c.lines.map(function (l) {
      return '<div class="dx-line"' + (l.title ? ' title="' + esc(l.title) + '"' : "") + '><span class="dx-label">' + esc(l.label) + "</span> " + esc(l.text) +
        (l.title ? ' <span class="dx-why">(' + esc(l.title) + ")</span>" : "") + "</div>";
    }).join("") : "";
    return '<td class="dx-c-' + esc(col.key) + '"' + (col.align ? ' data-align="' + col.align + '"' : "") + (col.important ? ' data-key="true"' : "") + (c.tone && tone(c.tone) !== "none" ? ' data-tone="' + tone(c.tone) + '"' : "") + ">" +
      (lines ? lines : '<div class="dx-main">' + main + "</div>") + (c.sub ? '<div class="dx-sub">' + esc(c.sub) + "</div>" : "") + (c.note ? '<div class="dx-subnote">' + esc(c.note) + "</div>" : "") + "</td>";
  }

  function headHtml(columns) {
    return "<thead><tr>" + columns.map(function (c) { return '<th scope="col" class="dx-c-' + esc(c.key) + '"' + (c.align ? ' data-align="' + c.align + '"' : "") + (c.important ? ' data-key="true"' : "") + ">" + esc(c.label) + "</th>"; }).join("") + "</tr></thead>";
  }

  function tableHtml(label, columns, bodyRows) {
    return '<div class="table-box dx-table" tabindex="0" role="region" aria-label="' + esc(label) + '"><table><caption class="ov-sr">' + esc(label) + "</caption>" + headHtml(columns) +
      "<tbody>" + bodyRows + "</tbody></table></div>";
  }

  function rowsHtml(columns, rows) {
    return rows.map(function (r) { return "<tr>" + columns.map(function (c) { return cellHtml(r.cells[c.key], c); }).join("") + "</tr>"; }).join("");
  }

  function tabsHtml(label, attr, items, current) {
    return '<div class="dx-tabs" role="group" aria-label="' + esc(label) + '">' + items.map(function (it) {
      return '<button type="button" class="dx-tab" data-dx-id="' + attr + "-" + it[0] + '" data-' + attr + '="' + it[0] + '" aria-pressed="' + (it[0] === current ? "true" : "false") + '">' + esc(it[1]) + "</button>";
    }).join("") + "</div>";
  }

  function noteLine(cls, t, tn) { return t ? '<p class="' + cls + '"' + (tn ? ' data-tone="' + tn + '"' : "") + ">" + esc(t) + "</p>" : ""; }
  function retryButton(id) { return '<button type="button" class="section-retry" data-retry="' + id + '">Try again</button>'; }

  // ---- the sections ----------------------------------------------------------------------------------------------------------------
  function create(deps) {
    var Svc = deps.Service, Market = deps.Market, Model = deps.Model, Toast = deps.Toast, FilterBar = deps.FilterBar;

    function mount(root, ctx) {
      ctx = isObj(ctx) ? ctx : {};
      var alive = true, gen = 0, ticks = 0, timer = null;
      var loaders = {orders: deps.Loader.create(), deals: deps.Loader.create(), insider: deps.Loader.create(), funds: deps.Loader.create(), worst: deps.Loader.create()};
      var seq = {orders: 0, deals: 0, insider: 0, funds: 0, worst: 0};
      var held = {orders: null, deals: null, insider: null, funds: null, worst: null};      // the last good answer of each read (a Loader result), kept until a newer good one
      var readAt = {orders: null, deals: null, insider: null, funds: null};                // the page's clock when each good answer arrived
      var failedRefresh = {orders: false, deals: false, insider: false, funds: false};      // the last refresh failed: the held figures are older than the screen says
      var firstFail = {orders: null, deals: null, insider: null, funds: null};              // a read that never succeeded
      var lastHtml = {}, worstAskedAt = null, filterMount = null;
      var from = Model.fromAddress(ctx.win && ctx.win.location ? Addr.parse(String(ctx.win.location.hash)).params : {});
      var view = from.view, fundsSide = from.funds, filters = from.filters, limit = Model.PAGE, allInsider = false, allFunds = false;

      function now() { return typeof ctx.now === "function" ? ctx.now() : Date.now(); }
      function slot(name) { return root && typeof root.querySelector === "function" ? root.querySelector('[data-slot="' + name + '"]') : null; }
      function toast(t, tn) { try { Toast.show(t, tn); } catch (e) { /* a toast never stops the page */ } }
      function section(id, o) { return Sec.html(Object.assign({id: id, title: TITLES[id], retry: true}, o)); }
      function writeAddress() { try { Addr.replace("deals", Model.toAddress(view, fundsSide, filters), ctx.history); } catch (e) { /* the address stays as it was */ } }

      // ---- putting html in a slot, keeping the keyboard, the sideways scroll and the scroll cue where they were ----
      function cue(el) {
        var boxes = el && typeof el.querySelectorAll === "function" ? el.querySelectorAll(".table-box") : [];
        for (var i = 0; i < boxes.length; i++) {
          var b = boxes[i];
          if (typeof b.setAttribute !== "function") continue;
          if (Table.moreToRight(b)) b.setAttribute("data-more", "right"); else if (typeof b.removeAttribute === "function") b.removeAttribute("data-more");
        }
      }
      function put(name, html) {
        var el = slot(name);
        if (!el || lastHtml[name] === html) return false;
        var doc = ctx.doc, active = doc && doc.activeElement && typeof el.contains === "function" && el.contains(doc.activeElement) ? doc.activeElement : null;
        var focusId = active && typeof active.getAttribute === "function" ? active.getAttribute("data-dx-id") || (active.id ? "#" + active.id : null) : null;
        var caret = active && typeof active.selectionStart === "number" ? [active.selectionStart, active.selectionEnd] : null;
        var lefts = [];
        var old = typeof el.querySelectorAll === "function" ? el.querySelectorAll(".table-box") : [];
        for (var i = 0; i < old.length; i++) lefts.push(old[i].scrollLeft || 0);
        lastHtml[name] = html;
        el.innerHTML = html;
        var boxes = typeof el.querySelectorAll === "function" ? el.querySelectorAll(".table-box") : [];
        for (var j = 0; j < boxes.length && j < lefts.length; j++) if (lefts[j]) boxes[j].scrollLeft = lefts[j];
        if (name === DEA) mountFilters(el);
        cue(el);
        if (focusId && typeof el.querySelector === "function") {
          var target = focusId.charAt(0) === "#" ? el.querySelector('[id="' + focusId.slice(1) + '"]') : el.querySelector('[data-dx-id="' + focusId + '"]');
          if (target && typeof target.focus === "function") { target.focus(); if (caret && typeof target.setSelectionRange === "function") { try { target.setSelectionRange(caret[0], caret[1]); } catch (e) { /* not a text box */ } } }
        }
        return true;
      }
      function failureHtml(id) { return section(id, {state: "error"}); }
      function stateHtml(id, m, body) {
        if (m.state === "error") return failureHtml(id);
        if (m.state === "empty") return section(id, {state: "empty", message: m.message});
        return section(id, {state: "ready", body: body});
      }
      // the line that says the figures on screen are from an earlier read, with the way to read again
      function staleBlock(id, key) {
        if (!failedRefresh[key] || readAt[key] === null) return "";
        return '<p class="dx-stale" data-tone="warning">From the read at ' + esc(F.ist(readAt[key], now())) + "; the refresh failed. " + retryButton(id) + "</p>";
      }
      function readLine(key) { return readAt[key] === null ? "" : noteLine("dx-note", "Read at " + F.ist(readAt[key], now()) + "."); }

      // ---- order history ----
      function ordersModel() { return held.orders === null ? null : Model.orders({state: held.orders, worst: held.worst}, view, now()); }
      function drawOrders() {
        if (held.orders === null) { put(ORD, firstFail.orders ? failureHtml(ORD) : section(ORD, {state: "loading"})); return; }
        var m = ordersModel();
        var tabs = tabsHtml("Show", "dx-view", [["trades", "Trades"], ["all", "All orders"]], view);
        var body;
        if (m.state === "ready") {
          var tiles = m.summary.length ? '<div class="dx-tiles">' + m.summary.map(function (t) { return Metric.html({label: t.label, value: t.value, sub: t.sub, tone: t.tone}); }).join("") + "</div>" : "";
          var main = m.rows.length ? tableHtml(view === "all" ? "All orders" : "Trades", m.columns, rowsHtml(m.columns, m.rows)) : noteLine("dx-empty", m.emptyMessage);
          body = tabs + noteLine("dx-note", m.note) + staleBlock(ORD, "orders") + tiles + main + readLine("orders");
        } else body = tabs + noteLine("dx-note", m.note) + staleBlock(ORD, "orders");
        put(ORD, stateHtml(ORD, m, body));
      }

      // ---- disclosed deals ----
      function dealsModel() { return held.deals === null ? null : Model.deals({state: held.deals}, filters, now(), limit); }
      function fieldsOf(m) {
        return [{key: "investor", label: "Investor", kind: "select", options: m.options.investor}, {key: "side", label: "Side", kind: "select", options: m.options.side},
          {key: "exchange", label: "Exchange", kind: "select", options: m.options.exchange}, {key: "stock", label: "Stock", kind: "text"},
          {key: "date", label: "Date", kind: "select", options: m.options.date}, {key: "analysis", label: "Analysis", kind: "select", options: m.options.analysis}];
      }
      var pendingFilters = null;
      function mountFilters(el) {
        if (filterMount) { try { filterMount.destroy(); } catch (e) { /* gone */ } filterMount = null; }
        if (!pendingFilters || typeof el.querySelector !== "function") return;
        var host = el.querySelector(".dx-filters");
        if (!host) return;
        var p = pendingFilters;
        filterMount = FilterBar.mount(host, {fields: p.fields, values: p.values, idPrefix: "dx-deals"}, function (values) {
          if (!alive) return;
          filters = {investor: values.investor || "", side: values.side || "", exchange: values.exchange || "", stock: values.stock || "", date: values.date || "", analysis: values.analysis || ""};
          limit = Model.PAGE;
          writeAddress();
          drawDeals();
        });
      }
      function dealsBody(m) {
        var groups = m.groups.map(function (g) {
          return '<tr class="dx-day"><th scope="colgroup" colspan="' + m.columns.length + '">' + esc(g.label) + " · " + g.rows.length + (g.rows.length === 1 ? " deal" : " deals") + "</th></tr>" + rowsHtml(m.columns, g.rows);
        }).join("");
        var more = m.total > m.shown ? '<button type="button" class="ov-button dx-more" data-dx-id="more-deals" data-dx-more="deals">Show ' + Math.min(Model.PAGE, m.total - m.shown) + " more</button>" : "";
        return noteLine("dx-lead", m.note) + noteLine("dx-stale-line", m.staleNote, "warning") + staleBlock(DEA, "deals") + '<div class="dx-filters"></div>' +
          (m.total ? '<p class="dx-count">Showing ' + m.shown + " of " + m.total + (m.total === 1 ? " deal" : " deals") + (m.total < m.all ? " (" + m.all + " in all)" : "") + ".</p>" + tableHtml("Disclosed deals", m.columns, groups) + more
            : noteLine("dx-empty", m.emptyMessage)) + readLine("deals");
      }
      function drawDeals() {
        if (held.deals === null) { put(DEA, firstFail.deals ? failureHtml(DEA) : section(DEA, {state: "loading"})); return; }
        var m = dealsModel();
        if (m.state === "ready") pendingFilters = {fields: fieldsOf(m), values: Object.assign({}, m.filters, {stock: typeof filters.stock === "string" ? filters.stock : m.filters.stock})};   // what was typed stays in the box
        else pendingFilters = null;
        if (m.state === "empty") put(DEA, section(DEA, {state: "empty", message: m.message}).replace("</section>", noteLine("dx-lead", m.note) + "</section>"));
        else put(DEA, stateHtml(DEA, m, m.state === "ready" ? dealsBody(m) : ""));
      }

      // ---- the books ----
      function bookBody(id, key, m, extra) {
        var table = m.rows.length ? tableHtml(TITLES[id], m.columns, rowsHtml(m.columns, m.rows)) : noteLine("dx-empty", m.emptyMessage);
        var more = m.more && m.more.total > Model.TOP ? '<button type="button" class="ov-button dx-more" data-dx-id="all-' + key + '" data-dx-all="' + key + '">' +
          (m.all ? "Show the top " + Model.TOP : "Show all " + m.more.total) + "</button>" : "";
        return noteLine("dx-lead", m.note) + (extra || "") + noteLine("ov-note", m.line) + noteLine("dx-stale-line", m.stale, "warning") + noteLine("dx-stale-line", m.late, "warning") + staleBlock(id, key) + table + more;
      }
      function insiderModel() { return held.insider === null ? null : Model.insider({insider: held.insider}, allInsider, now()); }
      function fundsModel() { return held.funds === null ? null : Model.funds({funds: held.funds}, fundsSide, allFunds, now()); }
      function drawInsider() {
        if (held.insider === null) { put(INS, firstFail.insider ? failureHtml(INS) : section(INS, {state: "loading"})); return; }
        var m = insiderModel();
        if (m.state === "empty") put(INS, section(INS, {state: "empty", message: m.message}).replace("</section>", noteLine("dx-lead", m.note) + "</section>"));
        else put(INS, stateHtml(INS, m, m.state === "ready" ? bookBody(INS, "insider", m) : ""));
      }
      function drawFunds() {
        if (held.funds === null) { put(FUN, firstFail.funds ? failureHtml(FUN) : section(FUN, {state: "loading"})); return; }
        var m = fundsModel();
        if (m.state === "empty") put(FUN, section(FUN, {state: "empty", message: m.message}).replace("</section>", noteLine("dx-lead", m.note) + "</section>"));
        else put(FUN, stateHtml(FUN, m, m.state === "ready" ? bookBody(FUN, "funds", m, tabsHtml("Show", "dx-funds", [["all", "All"], ["buy", "Buys"], ["sell", "Sales"]], fundsSide)) : ""));
      }

      // ---- loading: one read per section, a generation number so an older answer never draws ----
      function settle(key, id, r, opts, draw) {
        if (r && r.ok === true) { held[key] = r; readAt[key] = now(); failedRefresh[key] = false; firstFail[key] = null; }
        else if (held[key] !== null) failedRefresh[key] = true;   // the earlier figures stay, marked as from the earlier read
        else firstFail[key] = r || {ok: false};
        if (r && r.ok !== true && opts && opts.retry) toast(errText(r), "loss");   // the server's own words only for a {status, message} failure
        draw();
      }
      function loadOrders(opts) {
        var s = ++seq.orders;
        return loaders.orders.load({state: function () { return Market.state(); }}).then(function (res) {
          if (res === null || !alive || s !== seq.orders) return;
          settle("orders", ORD, res.state, opts, drawOrders);
          maybeWorst();
        });
      }
      function loadDeals(opts) {
        var s = ++seq.deals;
        return loaders.deals.load({state: function () { return Market.state(); }}).then(function (res) {
          if (res === null || !alive || s !== seq.deals) return;
          settle("deals", DEA, res.state, opts, drawDeals);
        });
      }
      function loadInsider(opts) {
        var s = ++seq.insider;
        return loaders.insider.load({insider: function () { return Svc.insider(); }}).then(function (res) {
          if (res === null || !alive || s !== seq.insider) return;
          settle("insider", INS, res.insider, opts, drawInsider);
        });
      }
      function loadFunds(opts) {
        var s = ++seq.funds;
        return loaders.funds.load({funds: function () { return Svc.funds(); }}).then(function (res) {
          if (res === null || !alive || s !== seq.funds) return;
          settle("funds", FUN, res.funds, opts, drawFunds);
        });
      }

      // The worst dips are asked once, after the trades table first drew (the first paint never waits for them); a failure only leaves their notes out.
      // Later, a read of the orders that shows a trade the answer does not hold asks again, but never more than once in five minutes (the engine keeps its answer that long).
      function tradeKeys() {
        var st = held.orders && isObj(held.orders.data) ? held.orders.data : null, tv = st && isObj(st.trade_view) && Array.isArray(st.trade_view.trades) ? st.trade_view.trades : [];
        return tv.map(function (t) { return isObj(t) && typeof t.key === "string" ? t.key : null; }).filter(Boolean);
      }
      function maybeWorst() {
        if (!alive || view !== "trades") return;
        var m = ordersModel();
        if (!m || m.state !== "ready" || !m.rows.length) return;
        var t = now(), w = held.worst && held.worst.ok === true && isObj(held.worst.data) && isObj(held.worst.data.worst) ? held.worst.data.worst : null;
        var missing = w === null || tradeKeys().some(function (k) { return !Object.prototype.hasOwnProperty.call(w, k); });
        if (worstAskedAt !== null && !(missing && t - worstAskedAt >= WORST_EVERY_MS)) return;
        worstAskedAt = t;
        var s = ++seq.worst;
        loaders.worst.load({worst: function () { return Svc.tradeWorst(); }}).then(function (res) {
          if (res === null || !alive || s !== seq.worst) return;
          held.worst = res.worst;   // a failed answer is held as it is: the model leaves the notes out
          drawOrders();
        });
      }

      function retry(id) {
        if (id === ORD) { if (held.orders === null) { firstFail.orders = null; drawOrders(); } loadOrders({retry: true}); }
        else if (id === DEA) { if (held.deals === null) { firstFail.deals = null; drawDeals(); } loadDeals({retry: true}); }
        else if (id === INS) { if (held.insider === null) { firstFail.insider = null; drawInsider(); } loadInsider({retry: true}); }
        else if (id === FUN) { if (held.funds === null) { firstFail.funds = null; drawFunds(); } loadFunds({retry: true}); }
      }

      function loadAll() { loadOrders(); loadDeals(); loadInsider(); loadFunds(); }
      function tick() {
        if (!alive || (ctx.doc && ctx.doc.hidden === true)) return;
        ticks += 1;
        loadOrders(); loadDeals();
        if (ticks % BOOK_EVERY === 0) { loadInsider(); loadFunds(); }
      }
      function startTimer() { if (timer === null && typeof ctx.setInterval === "function") timer = ctx.setInterval(tick, TICK_MS); }
      function stopTimer() { if (timer !== null && typeof ctx.clearInterval === "function") ctx.clearInterval(timer); timer = null; }
      function onVisible() { if (!alive || !ctx.doc) return; if (ctx.doc.hidden === true) stopTimer(); else { startTimer(); loadAll(); } }

      // ---- clicks: the order view, the funds' side, show more, show all, retry. Nothing here sends anything but a read. ----
      function onClick(e) {
        var t = e && e.target && typeof e.target.closest === "function" ? e.target : null;
        if (!t || !alive) return;
        var r = t.closest("button[data-retry]");
        if (r) { retry(r.getAttribute("data-retry")); return; }
        var b = t.closest("button[data-dx-view]");
        if (b) {
          var v = b.getAttribute("data-dx-view");
          if (v !== "trades" && v !== "all") return;
          view = v; writeAddress(); drawOrders(); maybeWorst();
          return;
        }
        b = t.closest("button[data-dx-funds]");
        if (b) {
          var s = b.getAttribute("data-dx-funds");
          fundsSide = s === "buy" || s === "sell" ? s : "all"; allFunds = false; writeAddress(); drawFunds();
          return;
        }
        b = t.closest("button[data-dx-more]");
        if (b) { limit += Model.PAGE; drawDeals(); return; }
        b = t.closest("button[data-dx-all]");
        if (b) {
          var k = b.getAttribute("data-dx-all");
          if (k === "insider") { allInsider = !allInsider; drawInsider(); } else if (k === "funds") { allFunds = !allFunds; drawFunds(); }
        }
      }
      function onScroll() { [ORD, DEA, INS, FUN].forEach(function (n) { cue(slot(n)); }); }

      function leave() {
        if (!alive) return;
        alive = false; gen++;
        Object.keys(loaders).forEach(function (k) { loaders[k].cancel(); });
        stopTimer();
        if (filterMount) { try { filterMount.destroy(); } catch (e) { /* gone */ } filterMount = null; }
        if (root && typeof root.removeEventListener === "function") { root.removeEventListener("click", onClick); root.removeEventListener("scroll", onScroll, true); }
        if (ctx.win && typeof ctx.win.removeEventListener === "function") ctx.win.removeEventListener("resize", onScroll);
        if (ctx.doc && typeof ctx.doc.removeEventListener === "function") ctx.doc.removeEventListener("visibilitychange", onVisible);
      }

      if (root && typeof root.addEventListener === "function") { root.addEventListener("click", onClick); root.addEventListener("scroll", onScroll, true); }
      if (ctx.win && typeof ctx.win.addEventListener === "function") ctx.win.addEventListener("resize", onScroll);
      if (ctx.doc && typeof ctx.doc.addEventListener === "function") ctx.doc.addEventListener("visibilitychange", onVisible);
      drawOrders(); drawDeals(); drawInsider(); drawFunds();
      if (!ctx.doc || ctx.doc.hidden !== true) startTimer();
      loadAll();
      return {leave: leave};
    }

    return {mount: mount};
  }

  var api = {create: create, SLOTS: [ORD, DEA, INS, FUN]};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") {
    window.IDEV = window.IDEV || {};
    window.IDEV.DealsSectionsFactory = api;
    var I = window.IDEV;
    if (I.DealsService && I.MarketService && I.Loader && I.DealsModel && I.Toast && I.FilterBar) {
      I.DealsSections = create({Service: I.DealsService, Market: I.MarketService, Loader: I.Loader, Model: I.DealsModel, Toast: I.Toast, FilterBar: I.FilterBar});
    }
  }
})();
