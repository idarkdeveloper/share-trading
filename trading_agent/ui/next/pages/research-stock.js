// The AI research page, part 2: look up a stock by name or code, and the stock drawer. Part of the research page (research.js builds it and hands it the
// page's slots); it draws what stock-model.js says. Rules this file keeps:
//  - this page only reads. No request here is anything but a GET, and nothing here places, offers or dismisses anything;
//  - the look-up (a read, which at the engine can use one of Groww's daily logins when Groww is set up) is sent ONLY when the person presses Look up,
//    presses Enter, or chooses a suggestion. Typing asks only for suggestions (the search read), after 250 ms and 2 characters, and a newer query's answer wins.
//    One look-up is in flight at a time and none is ever repeated by the page itself; a failed one offers a retry the person presses;
//  - the drawer (#research?stock=SYMBOL, or "Open stock page") never calls the look-up: it reads the stock page, the chart, the news, the announcements and
//    the insider and fund deals of that stock, each as its own part that loads and fails alone, with its own retry; a late answer never draws;
//  - the drawer is full height and locks the page behind it; the shell's Stop is carried in the drawer's own header (detail-drawer.js, the registration the
//    confirmation dialog uses). Escape, Close or the scrim closes it and focus goes back to what opened it. Closing it removes ?stock from the address
//    (Address.replace) only while the address still names this stock, so Back or a link to another page is never overwritten; leaving the page closes it
//    without touching the address; opened by an address change, focus is put in the drawer after the app's own focus move;
//  - News may cost money at the engine (the headline tagger runs on every news read when it is switched on), so the drawer reads it only when the person
//    presses Show news; the other parts are read when it opens, and a stock read less than a minute ago is not read again;
//  - a symbol in the address is used as text only: one the services would refuse is shown as plain text with one message, and nothing is sent;
//  - outside links are http: or https: only (StockModel.safeLink), with target="_blank" and rel="noopener noreferrer"; anything else is plain text;
//  - while Practice is the account shown (deps.account() says "practice") the look-up is read from the practice side (deps.practiceLookup), never from the Live address, so
//    "The practice account holds …" on the card is the practice account's own holding. That read takes a stock code only: other text is not sent anywhere, and the page says so.
//    With no practice look-up handed in, nothing is looked up at all (the Live one is never used in its place). The drawer's parts are market data, the same in both accounts.
//  - stage 9b, part 2 (only when the tools model is handed in as deps.Tools): the look-up card and the drawer carry two plain links, Practice buy and Practice sell. Each is an
//    address of this shell that the tools model builds (the practice order form with the stock filled in): pressing one changes the page and sends nothing, and from the Live
//    view it switches to Practice in the open. A stock code the model refuses gets no link. The card also carries Position size, which only fills the size tool's box (the
//    research page wires it), and the drawer says in its last line that it only reads and what the two links do.
//  - stage 9b, part 4: a US, UK or Japan stock (components/markets.js) is for viewing only and is drawn in its own currency. The tools model refuses its code, so it gets no
//    link and no Position size; the card and the drawer carry the engine's own note; announcements, insider trades and fund deals cover Indian stocks only, so they are not
//    asked for it and one line says so in their place.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var Sec = lib("Section", "../components/section.js"), F = lib("Format", "../components/format.js"), Stock = lib("StockModel", "./stock-model.js"), Markets = lib("Markets", "../components/markets.js");

  var DEBOUNCE_MS = 250, MIN_CHARS = 2, MAX_OPTIONS = 8, DEFAULT_RANGE = "6M", RANGES = ["1M", "6M", "1Y"], FRESH_MS = 60000;
  var NEWS_LINE = "Reading news may use the paid headline tagger, if it is switched on.", BAD_SYMBOL = "That is not a stock code.";
  var PRACTICE = "practice", PRACTICE_CODE = /^[A-Z0-9][A-Z0-9&._\-]{0,19}$/;   // the practice side's look-up takes the engine's own pattern for a stock code
  var PRACTICE_LOOKUP = "Practice view: the look-up reads the practice account (what it holds, and the price it sees). Type an NSE code, or choose a suggestion.";
  var PRACTICE_NEEDS_CODE = "In the Practice view the look-up takes an NSE code. Choose a suggestion, or type the code.";
  var PRACTICE_NO_LOOKUP = "The practice look-up is not available here. Nothing was looked up.";
  var PARTS = {stock: ["st-price", "st-figures"], candles: ["st-chart"], news: ["st-news"], announcements: ["st-announcements"], insider: ["st-insider"], funds: ["st-funds"]};
  var ORDER = ["st-price", "st-chart", "st-figures", "st-news", "st-announcements", "st-insider", "st-funds"];
  var INDIA_PARTS = ["announcements", "insider", "funds"];   // the parts a US, UK or Japan stock does not have
  var TITLES = {"rs-lookup": "Look up a stock", "st-price": "Price", "st-chart": "Price chart", "st-figures": "Key figures", "st-news": "News", "st-announcements": "Announcements",
    "st-insider": "Insider trades", "st-funds": "Fund deals"};
  var PART_OF = {"st-price": "stock", "st-figures": "stock", "st-chart": "candles", "st-news": "news", "st-announcements": "announcements", "st-insider": "insider", "st-funds": "funds"};
  var TONES = ["profit", "loss", "warning", "flat", "none"];

  function tone(t) { return TONES.indexOf(t) >= 0 ? t : "none"; }
  function esc(v) { return F.esc(F.shown(v)); }
  function section(id, o) { return Sec.html(Object.assign({id: id, title: TITLES[id], retry: true}, o)).replace("<h2 id=", '<h2 tabindex="-1" id='); }
  function link(href, label) { return href ? '<a href="' + F.esc(href) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + "</a>" : esc(label); }
  function dl(rows) {
    return '<dl class="rs-facts">' + rows.map(function (r) { return '<div><dt>' + esc(r.label) + '</dt><dd data-tone="' + tone(r.tone) + '">' + esc(r.value) + "</dd></div>"; }).join("") + "</dl>";
  }
  function table(label, head, rows) {
    return '<div class="table-box rs-table" tabindex="0" role="region" aria-label="' + esc(label) + '"><table><caption class="ov-sr">' + esc(label) + "</caption><thead><tr>" +
      head.map(function (h) { return '<th scope="col"' + (h[1] ? ' data-align="' + h[1] + '"' : "") + ">" + esc(h[0]) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      rows.map(function (r) { return "<tr>" + r.map(function (c, i) { return "<td" + (head[i][1] ? ' data-align="' + head[i][1] + '"' : "") + ">" + esc(c) + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table></div>";
  }

  // ---- the hand-off links (stage 9b, part 2) ------------------------------------------------------------------------------------------
  // Two links to the practice order form with this stock filled in, or "" when the tools model is not handed in or refuses the stock code. Nothing is sent by a link.
  function handoffLinks(Tools, sym) {
    if (!Tools || typeof Tools.handoff !== "function") return "";
    var code = typeof Tools.symbol === "function" ? Tools.symbol(sym) : null, buy = Tools.handoff("buy", code), sell = Tools.handoff("sell", code);
    if (typeof buy !== "string" || typeof sell !== "string") return "";
    return '<a class="rs-link" data-handoff="buy" href="' + F.esc(buy) + '">' + esc(Tools.PRACTICE_BUY) + '</a><a class="rs-link" data-handoff="sell" href="' + F.esc(sell) + '">' + esc(Tools.PRACTICE_SELL) + "</a>";
  }

  // ---- the look-up card ---------------------------------------------------------------------------------------------------------
  function cardHtml(m, Tools) {
    var links = handoffLinks(Tools, m.symbol);
    var code = Tools && typeof Tools.symbol === "function" ? Tools.symbol(m.symbol) : null;   // the size tool takes a stock code in the engine's pattern: no button for anything else
    var more = (typeof code === "string" ? '<button type="button" class="ov-button" data-size-for="' + F.esc(code) + '">Position size</button>' : "") + links;
    var f = m.filters, flags = f.known ? (f.flags.length ? f.flags.map(esc).join(", ") : "None") : F.NA;
    return '<article class="rs-stock-card" data-symbol-card="' + F.esc(m.symbol) + '"><h3>' + esc(m.name) + ' <span class="rs-sym">' + esc(m.symbol) + "</span></h3>" +
      (m.matched ? '<p class="rs-note">Matched from "' + esc(m.matched) + '".</p>' : "") +
      dl([{label: "Price", value: m.price}, {label: "Price time", value: m.priceTime}, {label: "Momentum", value: m.momentum.word}, {label: "Prices to", value: m.momentum.asOf || F.NA}].concat(m.momentum.rows)) +
      '<p class="rs-summary">' + esc(m.momentum.summary) + "</p>" +
      (m.foreign ? '<p class="rs-note" data-view-only>' + esc(m.foreign.note) + "</p>" : dl([{label: "Price band", value: m.band}, {label: "Buy rule flags", value: flags}])) +
      (f.known && f.reasons.length ? '<ul class="rs-reasons">' + f.reasons.map(function (r) { return "<li>" + esc(r) + "</li>"; }).join("") + "</ul>" : "") +
      (f.note ? '<p class="rs-note">' + esc(f.note) + "</p>" : "") +
      (m.held ? '<p class="rs-held">' + esc(m.held) + "</p>" : "") + (m.grow ? '<p class="rs-note">' + esc(m.grow) + "</p>" : "") +
      '<div class="rs-actions"><button type="button" class="ov-button" data-action="open-stock" data-symbol="' + F.esc(m.symbol) + '">Open stock page</button>' + more + "</div>" +
      (links ? '<p class="rs-note" data-handoff-note>' + esc(Tools.HANDOFF_NOTE) + "</p>" : "") + "</article>";
  }

  function create(env) {
    var deps = env.deps, Research = deps.Research, Deals = deps.Deals;
    var lk = null, dr = null, timer = null, loaders = {}, stateRes = null, leaving = false, hashFn = null, seq = 0, cache = {};

    function now() { return env.now(); }
    function inPractice() { return typeof deps.account === "function" && deps.account() === PRACTICE; }
    function reset() { lk = {text: "", opts: [], active: -1, note: "", busy: false, last: "", card: null, sawSearch: false}; }
    function el(sel) { var r = env.root(); return r ? r.querySelector(sel) : null; }
    function input() { return el('[data-role="lookup-input"]'); }
    function setAttr(node, name, value) { if (node && typeof node.setAttribute === "function") node.setAttribute(name, value); }

    // ---- the form ---------------------------------------------------------------------------------------------------------------
    function shell() {
      return section("rs-lookup", {state: "ready", body: '<label class="rs-label" for="rs-q">Company name or NSE code</label>' +
        '<div class="rs-combo"><input id="rs-q" class="rs-input" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="rs-suggest" autocomplete="off" spellcheck="false" maxlength="80" data-role="lookup-input">' +
        '<button type="button" class="ov-button" data-action="lookup">Look up</button></div>' +
        '<div data-slot="rs-suggest"></div>' + (inPractice() ? '<p class="rs-note" data-practice-lookup>' + F.esc(PRACTICE_LOOKUP) + "</p>" : "") + '<p class="rs-note" data-slot="rs-groww"></p><div data-slot="rs-card" aria-live="polite"></div>'});
    }

    function paintGroww() {
      var d = stateRes && stateRes.ok === true && stateRes.data && typeof stateRes.data === "object" ? stateRes.data : null;
      var on = d && d.connections && typeof d.connections.groww === "boolean" ? d.connections.groww : null;   // strictly true or false; unread or odd is not known
      var line = Stock.growwLine(on);
      env.put("rs-groww", line ? '<span data-groww-line>' + F.esc(line) + "</span>" : "");
    }

    function paintSuggest() {
      var open = lk.opts.length > 0, html = "";
      if (open) {
        html = '<ul id="rs-suggest" class="rs-options" role="listbox" aria-label="Suggestions">' + lk.opts.map(function (o, i) {
          return '<li role="option" id="rs-opt-' + i + '" class="rs-option" aria-selected="' + (i === lk.active ? "true" : "false") + '" data-symbol="' + F.esc(o.symbol) + '">' +
            '<span class="rs-opt-name">' + esc(o.name) + '</span> <span class="rs-opt-sym">' + esc(o.symbol) + "</span></li>";
        }).join("") + "</ul>";
      } else if (lk.note) html = '<p class="rs-note" role="status">' + F.esc(lk.note) + "</p>";
      env.put("rs-suggest", html);
      var inp = input();
      setAttr(inp, "aria-expanded", open ? "true" : "false");
      setAttr(inp, "aria-activedescendant", open && lk.active >= 0 ? "rs-opt-" + lk.active : "");
    }

    function paintCard() {
      var c = lk.card, html = "";
      if (c === null) html = "";
      else if (c.loading) html = '<p class="rs-note" role="status">Looking up…</p>';
      else if (c.note) html = '<p class="rs-note" role="status">' + F.esc(c.note) + "</p>";
      else {
        var m = Stock.card(c.res, stateRes, now());
        html = m.state === "ready" ? cardHtml(m, deps.Tools) : '<p class="section-error">Could not load this. Try again.</p><button type="button" class="section-retry" data-retry="rs-lookup">Try again</button>';
      }
      env.put("rs-card", html);
      var b = el('button[data-action="lookup"]'); if (b) b.disabled = lk.busy;
    }

    function clearSuggest() { lk.opts = []; lk.active = -1; lk.note = ""; paintSuggest(); }

    function runSearch(text) {
      timer = null;
      loaders.search.load({s: function () { return Research.search(text); }}).then(function (res) {
        if (!env.alive() || res === null || lk.text.trim() !== text) return;   // a newer query (or a leave) wins
        var list = res.s.ok === true && Array.isArray(res.s.data) ? res.s.data : null;
        lk.opts = (list || []).filter(function (o) { return o && typeof o === "object" && typeof o.symbol === "string" && o.symbol !== ""; }).slice(0, MAX_OPTIONS);
        lk.active = -1;
        lk.note = list === null ? "Suggestions are not available. You can still press Look up." : lk.opts.length ? "" : "No matches. You can still press Look up with what you typed.";
        paintSuggest();
      });
    }

    function onInput(value) {
      lk.text = typeof value === "string" ? value : "";
      if (timer !== null) { deps.clearTimeout(timer); timer = null; }
      var t = lk.text.trim();
      loaders.search.cancel();
      if (Array.from(t).length < MIN_CHARS) { clearSuggest(); return; }
      timer = deps.setTimeout(function () { runSearch(t); }, DEBOUNCE_MS);
    }

    function doLookup(text) {
      var t = typeof text === "string" ? text.trim() : "";
      if (timer !== null) { deps.clearTimeout(timer); timer = null; }
      loaders.search.cancel(); clearSuggest();
      if (lk.busy) return Promise.resolve();
      if (t === "") { lk.card = {note: "Type a company name or an NSE code first."}; paintCard(); return Promise.resolve(); }
      var practice = inPractice();
      if (practice && typeof deps.practiceLookup !== "function") { lk.card = {note: PRACTICE_NO_LOOKUP}; paintCard(); return Promise.resolve(); }
      if (practice && !PRACTICE_CODE.test(t.toUpperCase())) { lk.card = {note: PRACTICE_NEEDS_CODE}; paintCard(); return Promise.resolve(); }
      lk.busy = true; lk.last = t; lk.card = {loading: true}; paintCard();
      var mine = ++seq;
      return loaders.lookup.load({lookup: function () { return practice ? deps.practiceLookup(t) : Research.lookup(t); }}).then(function (res) {
        if (!env.alive() || res === null || mine !== seq) return;
        lk.busy = false; lk.card = {res: res.lookup}; paintCard();
      });
    }

    function choose(symbol) {
      var inp = input(); if (inp) inp.value = symbol;
      lk.text = symbol;
      return doLookup(symbol);
    }

    function onKey(e) {
      var t = e && e.target && typeof e.target.closest === "function" ? e.target.closest('[data-role="lookup-input"]') : null;
      if (!t) return false;
      var n = lk.opts.length, stop = function () { if (typeof e.preventDefault === "function") e.preventDefault(); };
      if (e.key === "ArrowDown" && n) { stop(); lk.active = lk.active + 1 >= n ? 0 : lk.active + 1; paintSuggest(); return true; }
      if (e.key === "ArrowUp" && n) { stop(); lk.active = lk.active <= 0 ? n - 1 : lk.active - 1; paintSuggest(); return true; }
      if (e.key === "Escape" && (n || lk.note)) { clearSuggest(); return true; }
      if (e.key === "Enter") { stop(); if (lk.active >= 0 && lk.opts[lk.active]) choose(lk.opts[lk.active].symbol); else doLookup(typeof t.value === "string" ? t.value : lk.text); return true; }
      return false;
    }

    // ---- the drawer ------------------------------------------------------------------------------------------------------------
    function dslot(name) { return dr && dr.root ? dr.root.querySelector('[data-slot="' + name + '"]') : null; }
    function dput(name, html) { var s = dslot(name); if (!s || dr.html[name] === html) return; dr.html[name] = html; s.innerHTML = html; }
    function has(d, part) { return !d.foreign || INDIA_PARTS.indexOf(part) < 0; }
    function sections(d) { return ORDER.filter(function (id) { return has(d, PART_OF[id]); }); }
    function drawerHtml(d) {
      var links = handoffLinks(deps.Tools, d.sym);
      return '<div data-drawer-root><p class="rs-note" data-slot="st-read"></p>' + (d.foreign ? '<p class="rs-note" data-view-only>' + esc(Markets.NOTE) + "</p>" : "") + (links ? '<div class="rs-actions" data-drawer-links>' + links + "</div>" : "") +
        sections(d).map(function (s) { return '<div data-slot="' + s + '"></div>'; }).join("") + (d.foreign ? '<p class="rs-note" data-not-shown>' + esc(Stock.MISSING) + "</p>" : "") + (deps.Tools ? '<p class="rs-note" data-drawer-foot>' + esc(links ? deps.Tools.DRAWER_NOTE : "This panel only reads.") + "</p>" : "") + "</div>";
    }
    function newsAsk() { return section("st-news", {state: "ready", body: '<p class="rs-note">' + F.esc(NEWS_LINE) + '</p><div class="rs-actions"><button type="button" class="ov-button" data-action="show-news">Show news</button></div>'}); }

    function bodyFor(id, m) {
      if (id === "st-price") return dl(m.price.rows) + '<p class="rs-note">' + (m.asOf === null ? "As of: time not known." : "As of " + esc(F.ist(m.asOf, now())) + ".") + "</p>";
      if (id === "st-figures") return dl(m.figures.rows);
      if (id === "st-news") return '<ul class="rs-news">' + m.news.items.map(function (i) { return "<li>" + link(i.link, i.title) + '<div class="rs-meta">' + esc(i.source) + " · " + esc(i.when) + "</div></li>"; }).join("") + '</ul><p class="rs-note">' + esc(m.news.note) + "</p>";
      if (id === "st-announcements") {
        return '<ul class="rs-news">' + m.announcements.items.map(function (a) {
          return '<li><div class="rs-meta">' + esc(a.at) + " · " + esc(a.category) + "</div>" + (a.text ? '<div class="rs-ann">' + esc(a.text) + "</div>" : "") + (a.link ? "<div>" + link(a.link, "Open the filing") + "</div>" : "") + "</li>";
        }).join("") + "</ul>" + (m.announcements.note ? '<p class="rs-note">' + esc(m.announcements.note) + "</p>" : "");
      }
      if (id === "st-insider") return table("Insider trades", [["Date"], ["Who"], ["Category"], ["Side"], ["Mode"], ["Shares", "right"], ["Value", "right"]],
        m.insider.rows.map(function (r) { return [r.date, r.who, r.category, r.side, r.mode, r.qty, r.value]; })) + '<p class="rs-note">' + esc(m.insider.note) + "</p>";
      return table("Fund deals", [["Date"], ["Who"], ["Side"], ["Kind"], ["Exchange"], ["Shares", "right"], ["Price", "right"], ["Value", "right"]],
        m.funds.rows.map(function (r) { return [r.date, r.who, r.side, r.kind, r.exchange, r.qty, r.price, r.value]; })) + '<p class="rs-note">' + esc(m.funds.note) + "</p>";
    }

    function stateOf(id, m) { return id === "st-price" ? m.price : id === "st-figures" ? m.figures : id === "st-chart" ? m.chart : id === "st-news" ? m.news : id === "st-announcements" ? m.announcements : id === "st-insider" ? m.insider : m.funds; }

    function unchart() { if (dr && dr.chart) { var c = dr.chart; dr.chart = null; try { c.destroy(); } catch (e) { /* gone */ } } }

    function paintChart(m) {
      var c = m.chart;
      if (c.state === "error") { unchart(); dput("st-chart", section("st-chart", {state: "error"})); return; }
      if (c.state === "empty") { unchart(); dput("st-chart", section("st-chart", {state: "empty", message: c.message})); return; }
      unchart(); dr.html["st-chart"] = null;
      dput("st-chart", section("st-chart", {state: "ready", body: '<div data-chart-mount></div>' + (dr.rangeNote ? '<p class="rs-note">' + esc(dr.rangeNote) + "</p>" : "") + (c.note ? '<p class="rs-note">' + esc(c.note) + "</p>" : "")}));
      var s = dslot("st-chart"), mount = s ? s.querySelector("[data-chart-mount]") : null;
      if (mount && deps.Chart) dr.chart = deps.Chart.mount(mount, {points: c.points, ranges: RANGES, range: dr.range, onRange: onRange});
    }

    function paintPart(part) {
      if (!dr) return;
      var m = Stock.drawer(dr.raw, now());
      if (part === "stock") {
        var t = deps.doc.querySelector(".drawer-title");
        if (t && m.title) t.textContent = m.title;
      }
      PARTS[part].forEach(function (id) {
        if (id === "st-chart") { paintChart(m); return; }
        var s = stateOf(id, m);
        dput(id, s.state === "error" ? section(id, {state: "error"}) : s.state === "empty" ? section(id, {state: "empty", message: s.message}) : section(id, {state: "ready", body: bodyFor(id, m)}));
      });
    }

    function loadPart(part, opts) {
      if (!dr) return Promise.resolve();
      var mine = dr, s = ++mine.seq[part], range = opts && opts.range ? opts.range : mine.range, sym = mine.sym;
      var fn = {stock: function () { return Research.stock(sym); }, candles: function () { return Research.candles(sym, range); }, news: function () { return Research.news(sym); },
        announcements: function () { return Research.announcements(sym); }, insider: function () { return Deals.insiderFor(sym); }, funds: function () { return Deals.fundsFor(sym); }}[part];
      return mine.loaders[part].load({r: fn}).then(function (res) {
        if (dr !== mine || !env.alive() || res === null || mine.seq[part] !== s) return;
        if (part === "candles" && opts && opts.range) {   // a range change: on failure the earlier chart and its range stay, with a note
          if (res.r.ok === true) { mine.range = opts.range; mine.rangeNote = ""; mine.raw.candles = res.r; }
          else mine.rangeNote = "Could not load the " + opts.range + " range. Showing " + mine.range + ".";
        } else mine.raw[part] = res.r;
        if (res.r.ok === true && (part !== "candles" || (mine.range === DEFAULT_RANGE))) remember(mine.sym, part, res.r);   // a read worth keeping for a minute (a failure never is)
        paintPart(part);
      });
    }

    // A stock read less than a minute ago is not read again when its drawer is reopened (the cache lives as long as the page is shown); the drawer says "Read at".
    function remember(sym, part, res) { var c = cache[sym] || (cache[sym] = {raw: {}, at: {}}); c.raw[part] = res; c.at[part] = now(); }
    function paintRead() {
      if (!dr || !dr.cachedAt.length) { dput("st-read", ""); return; }
      var oldest = Math.min.apply(null, dr.cachedAt);   // the earliest of the times being shown again
      dput("st-read", '<p class="rs-note" data-read>Read at ' + esc(F.ist(oldest, now())) + " (an earlier read of this stock, less than a minute old).</p>");
    }

    function onRange(r) { if (dr && r !== dr.range && RANGES.indexOf(r) >= 0) loadPart("candles", {range: r}); }

    function closeDrawer(silent) {
      var d = dr; if (!d) return;
      var was = leaving; if (silent) leaving = true;   // closing because the page is left, or another stock is opened: the address is not touched
      try { if (d.handle && typeof d.handle.close === "function") d.handle.close(); if (dr === d) finishClose(d); } finally { leaving = was; }
    }

    function finishClose(d) {
      if (dr !== d) return;
      Object.keys(d.loaders).forEach(function (k) { d.loaders[k].cancel(); });
      unchart();
      if (d.root && d.onClick) d.root.removeEventListener("click", d.onClick);
      dr = null;
      // the parameter is removed only while the address still names this stock: after Back, a link or a click on another page it is that page's address now
      if (!leaving && addressNames(d.sym)) { try { deps.Address.replace("research", {}, deps.history); } catch (e) { /* no history */ } }
    }

    function addressNames(sym) {
      try { var a = deps.Address.parse(deps.win.location.hash); return a.page === "research" && typeof a.params.stock === "string" && a.params.stock.trim() === sym; } catch (e) { return false; }
    }

    function refocus(d) {   // the app moves focus to the page area after it draws a page; the drawer is modal, so focus goes back into it afterwards
      if (dr !== d) return;
      var aside = deps.doc.querySelector(".detail-drawer");
      if (aside && typeof aside.contains === "function" && aside.contains(deps.doc.activeElement)) return;
      var c = deps.doc.querySelector(".drawer-close");
      if (c && typeof c.focus === "function") c.focus();
    }

    function openStock(sym, fromAddress) {
      var text = typeof sym === "string" ? Array.from(sym.trim()).slice(0, 80).join("") : "";
      if (text === "") return;
      if (dr) closeDrawer(true);
      var d = {sym: text, raw: {}, seq: {}, html: {}, loaders: {}, range: DEFAULT_RANGE, rangeNote: "", chart: null, root: null, handle: null, onClick: null, cachedAt: [], bad: false, newsAsked: false, foreign: Markets.of(text) !== null};
      d.bad = typeof Research.validSymbol === "function" && Research.validSymbol(text) !== true;   // one the services would refuse: plain text, one message, nothing sent
      Object.keys(PARTS).forEach(function (p) { d.seq[p] = 0; d.loaders[p] = deps.Loader.create(); });
      dr = d;
      d.handle = deps.Drawer.open({title: text, html: d.bad ? '<div data-drawer-root><p class="section-error">' + F.esc(BAD_SYMBOL) + "</p></div>" : drawerHtml(d), className: "rs-drawer", onClose: function () { finishClose(d); }});
      d.root = deps.doc.querySelector("[data-drawer-root]");
      if (!d.root) { closeDrawer(true); return; }
      if (!fromAddress) { try { deps.Address.replace("research", {stock: text}, deps.history); } catch (e) { /* no history */ } }
      if (fromAddress && typeof deps.setTimeout === "function") deps.setTimeout(function () { refocus(d); }, 0);
      if (d.bad) return;
      d.onClick = function (e) {
        var t = e && e.target && typeof e.target.closest === "function" ? e.target : null;
        var b = t ? t.closest("button[data-retry]") : null, id = b ? b.getAttribute("data-retry") : null;
        if (id && PART_OF[id]) { loadPart(PART_OF[id]); return; }
        var a = t ? t.closest("button[data-action]") : null;
        if (a && a.getAttribute("data-action") === "show-news" && a.disabled !== true && !d.newsAsked) { d.newsAsked = true; dput("st-news", section("st-news", {state: "loading"})); loadPart("news"); }
      };
      d.root.addEventListener("click", d.onClick);
      var c = cache[text], fresh = function (p) { return c && c.raw[p] && now() - c.at[p] < FRESH_MS; };
      sections(d).forEach(function (id) { dput(id, id === "st-news" && !fresh("news") ? newsAsk() : section(id, {state: "loading"})); });
      Object.keys(PARTS).filter(function (p) { return has(d, p); }).forEach(function (p) {
        if (fresh(p)) { d.raw[p] = c.raw[p]; d.cachedAt.push(c.at[p]); if (p === "news") d.newsAsked = true; paintPart(p); }
        else if (p !== "news") loadPart(p);   // the news is read only when the person asks
      });
      paintRead();
    }

    function fromAddress() {
      if (!deps.win || !deps.win.location || !deps.Address) return;
      var a = deps.Address.parse(deps.win.location.hash);
      if (a.page === "research" && typeof a.params.stock === "string") { if (!dr || dr.sym !== a.params.stock) openStock(a.params.stock, true); }
      else if (dr && a.page === "research") closeDrawer(false);
    }

    // ---- the page's hooks ----------------------------------------------------------------------------------------------------------
    function start() {
      reset(); leaving = false; dr = null; stateRes = null; seq++; cache = {};
      loaders = {search: deps.Loader.create(), lookup: deps.Loader.create()};
      env.put("rs-lookup", shell());
      paintGroww();   // until the state is read it is not known whether Groww is set up
      if (deps.win && deps.win.addEventListener) { hashFn = function () { fromAddress(); }; deps.win.addEventListener("hashchange", hashFn); }
      fromAddress();
    }

    function stop() {
      if (timer !== null) { deps.clearTimeout(timer); timer = null; }
      Object.keys(loaders).forEach(function (k) { loaders[k].cancel(); });
      if (dr) closeDrawer(true);
      if (hashFn && deps.win) deps.win.removeEventListener("hashchange", hashFn);
      hashFn = null; seq++; if (lk) lk.busy = false;
    }

    function onState(res) { stateRes = res; paintGroww(); if (lk && lk.card && lk.card.res) paintCard(); }

    function onClick(t) {
      var opt = t.closest("[data-symbol][role=\"option\"]");
      if (opt) { choose(opt.getAttribute("data-symbol")); return true; }
      var retry = t.closest("button[data-retry]");
      if (retry && retry.getAttribute("data-retry") === "rs-lookup") { doLookup(lk.last); return true; }
      var b = t.closest("button[data-action]"), act = b ? b.getAttribute("data-action") : null;
      if (act === "lookup" && b.disabled !== true) { var inp = input(); doLookup(inp && typeof inp.value === "string" ? inp.value : lk.text); return true; }
      if (act === "open-stock") { openStock(b.getAttribute("data-symbol"), false); return true; }
      return false;
    }

    return {start: start, stop: stop, onState: onState, onClick: onClick, onInput: onInput, onKey: onKey, open: openStock, isOpen: function () { return dr !== null; }};
  }

  var api = {create: create, TITLES: TITLES};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ResearchStock = api; }
})();
