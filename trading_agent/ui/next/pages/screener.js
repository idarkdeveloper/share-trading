// The Screener page (stage 8b): the engine's stock tables for four markets, narrowed by presets, filters and a search, sorted, and read in the engine's own figures. This page only
// reads: the one thing it asks for is a list's table through the Screener service, and nothing on it can place, offer or change anything. Rules this file keeps:
//  - the view (list, preset, filters, search, sort, columns) lives in the page address, written with Address.replace after every change (so Back, Forward and a bookmark bring
//    it back) and checked first by reading what was written back; nothing is kept in the browser;
//  - one read at a time for the list on screen, through one Loader and a generation number: an answer that lands after the page was left, after another list was chosen, after a
//    newer read, or that names another list, draws nothing; a changed filter, sort, search, preset or column set reads nothing;
//  - while the list on screen is still filling it is read again every 3 seconds (the shell's own poller), and only then: the poller stops when the list is whole or dead, when a read
//    fails, when the page is left, when another list is chosen and while the tab is hidden (coming back reads once and goes on). A failed read is never repeated by the page: the
//    last rows stay with the time of the failure and one Retry the person presses;
//  - a list of 100 stocks or more is read only on one press of "Load this list" (one press, one read, the button off while it is out), never by choosing it or by an address;
//  - whether a market is open is never worked out here: India's status is the header's, the other markets' is the engine's own market block, said in words;
//  - a row opens that stock's details in the shell's drawer (Stop inside it): the engine's figures only, previous and next through the rows shown, and one way on, the stock page in AI
//    research (Indian stocks only). The stock is kept in the address as sel= while it is open; closing removes it only while the address still names that stock. Export CSV makes a
//    file in the browser of the rows shown (a Blob and a temporary anchor): nothing is sent;
//  - the model (screener-model.js) decides every word and figure and holds the momentum score back until the whole list has loaded; screener-table.js draws them.
// create(deps) is for tests; the browser registers one instance as "screener". The page code below never touches the browser itself: it is handed 'deps', a small frozen
// object that browserDeps (the registration block at the start, the only code here that reaches the browser's own objects) builds. Each part of deps, and why it is there:
//   Screener, Model, Loader, Address  the service (the one read), the model, the shell's Loader, and the address helper (parse and build only)
//   hash()                    the address as it is now (to read the view and the stock back)       replaceAddress(page, params)   rewrites it without a new entry for Back
//   activeElement()           the element holding focus (to give it back after a redraw)           hidden()    whether the tab is hidden
//   onVisibility(fn), onResize(fn)  one listener each, each returning the function that takes it off
//   drawerPart(name)          "body", "title" or "close" of the Screener's own drawer (or null)     openDrawer(options)   the shell's drawer, with its own Stop
//   halted(), onShellView(fn) the shell's stop state, and a listener for its changes (returning its off function)
//   makePoller(opts), makeVisibility(opts)   the shell's own helpers, timers included              now()   the clock
//   download(name, text), releaseDownloads()   the one place a file is made in the browser (a Blob, a temporary anchor): nothing is sent
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's own objects: it finds the scripts this file uses, builds deps, and registers the page.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  var REVOKE_MS = 1000;
  function browserDeps(w, d, parts) {
    var downloads = [], App = parts.App;
    function drawerPart(name) {
      var sel = name === "body" ? '[data-drawer-root="screener"]' : name === "title" ? ".sc-drawer .drawer-title" : name === "close" ? ".sc-drawer .drawer-close" : null;
      return sel === null ? null : d.querySelector(sel);
    }
    function onTarget(target, type, fn) { target.addEventListener(type, fn, false); return function () { target.removeEventListener(type, fn, false); }; }
    function download(name, text) {   // a file made in the browser: a Blob with a byte-order mark first (so a spreadsheet reads the rupee sign as it is), a temporary anchor, clicked once
      var blob = new w.Blob([String.fromCharCode(65279), text], {type: "text/csv;charset=utf-8"}), url = w.URL.createObjectURL(blob), a = d.createElement("a");
      a.setAttribute("href", url); a.setAttribute("download", name);
      d.body.appendChild(a); a.click(); a.remove();
      var handle = w.setTimeout(function () { w.URL.revokeObjectURL(url); downloads = downloads.filter(function (x) { return x.url !== url; }); }, REVOKE_MS);
      downloads.push({url: url, handle: handle});
    }
    function releaseDownloads() {
      downloads.forEach(function (x) { w.clearTimeout(x.handle); try { w.URL.revokeObjectURL(x.url); } catch (e) { /* the file is already made */ } });
      downloads = [];
    }
    return Object.freeze({
      Screener: parts.Screener, Model: parts.Model, Loader: parts.Loader, Address: parts.Address,
      now: function () { return Date.now(); },
      hash: function () { return String(w.location.hash); },
      replaceAddress: function (page, params) { parts.Address.replace(page, params, w.history); },
      activeElement: function () { return d.activeElement; },
      hidden: function () { return d.hidden === true; },
      onVisibility: function (fn) { return onTarget(d, "visibilitychange", fn); },
      onResize: function (fn) { return onTarget(w, "resize", fn); },
      drawerPart: drawerPart,
      openDrawer: function (options) { return parts.DetailDrawer.open(options); },
      halted: function () { var v = typeof App.shellView === "function" ? App.shellView() : null; return v !== null && typeof v === "object" && v.halted === true; },
      onShellView: function (fn) { return typeof App.onShellView === "function" ? App.onShellView(fn) : function () {}; },
      makePoller: function (o) { return App.makePoller({tick: o.tick, every: o.every, setInterval: function (f, ms) { return w.setInterval(f, ms); }, clearInterval: function (h) { w.clearInterval(h); }}); },
      makeVisibility: function (o) { return App.makeVisibility(o); },
      download: download, releaseDownloads: releaseDownloads
    });
  }
  var NEEDED = ["App", "ScreenerService", "ScreenerModel", "ScreenerTable", "Loader", "Address", "DetailDrawer", "Section", "DataTable"];
  function register(create) {
    if (typeof window === "undefined" || !window.IDEV || !NEEDED.every(function (n) { return !!window.IDEV[n]; })) return;
    window.IDEV.App.register("screener", create(browserDeps(window, document, {Screener: window.IDEV.ScreenerService, Model: window.IDEV.ScreenerModel, Loader: window.IDEV.Loader,
      Address: window.IDEV.Address, DetailDrawer: window.IDEV.DetailDrawer, App: window.IDEV.App})));
  }
  function publish(api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ScreenerPage = api; } }
  //#endregion registration
  var Drawer = link("ScreenerDrawer", "./screener-drawer.js");
  var Table = link("ScreenerTable", "./screener-table.js"), Sec = link("Section", "../components/section.js");
  var DataTable = link("DataTable", "../components/data-table.js");

  var NAMES = ["sc-head", "sc-presets", "sc-filters", "sc-table"];
  var TITLES = {"sc-head": "Screener", "sc-presets": "Presets", "sc-filters": "Filters and search"};
  var POLL_MS = 3000;
  var BAD_SEARCH = "The search can use letters, numbers, spaces and & . _ - only.";
  var CHOOSE_COLUMN = "Choose a column first.";
  var MARK_KEYS = ["data-field", "data-market", "data-preset", "data-sort-key", "data-remove", "data-retry", "data-action", "data-symbol"];
  var SELECTED = /^[A-Za-z0-9&.^=-]{1,25}$/;   // what the address may hold as the selected stock (the stock page's own symbol shape)

  function create(deps) {
    var Screener = deps.Screener, Model = deps.Model, Address = deps.Address;
    var alive = false, root = null, view = null, answer = null, failure = null, failedAt = null, reading = false, gen = 0, loader = null, poller = null, vis = null;
    var draft = null, filterMsg = null, moveNote = null, lastHtml = {}, listeners = [], offShell = null;
    var dr = null, wantSel = null, token = 0, filtersSig = null, keepTyped = false, clearedDraft = false;   // keepTyped: this redraw is for what the person is typing (or a read landing meanwhile), so a focused text box keeps its text and caret

    function say(message) { var live = root ? root.querySelector('[data-role="live"]') : null; if (live) live.textContent = message; }   // the page's one live region (outside every section, so a redraw never clears it)
    function slot(name) { return root ? root.querySelector('[data-slot="' + name + '"]') : null; }
    function now() { return deps.now(); }
    function isHalted() { return deps.halted() === true; }
    function marketsOf() { return Screener.MARKETS; }

    // ---- what is on screen -----------------------------------------------------------------------------------------------------
    function newDraft() { return {col: "price", op: ">", val: "", val2: "", bool: "1"}; }

    function context() {
      var key = view.list, marketId = Model.marketOf(key), source = answer !== null ? answer : failure;
      var market = answer !== null && answer.market !== null && typeof answer.market === "object" ? answer.market : null;
      var head = source !== null ? Model.head(source, now(), key, {refreshFailed: answer !== null && failure !== null}) : {state: "loading", title: Model.titleOf(key), message: null, count: null, total: null, progress: null, stopped: false, notes: [], warning: null, fresh: null};
      var tvOn = answer !== null && answer.tv !== null && typeof answer.tv === "object" && answer.tv.state === "on";
      var rm = Model.rows(answer, view);
      var gate = answer === null && failure === null && Model.needsPress(key, null);
      return Object.freeze({spec: view, answer: answer, failure: failure, refreshFailed: answer !== null && failure !== null ? {at: failedAt} : null, reading: reading, loaded: answer !== null && Model.complete(answer), exportable: answer !== null && Model.complete(answer) && rm.rows.length > 0, gate: gate, loadNote: gate ? Model.loadNote(key) : null, now: now(), head: head, rm: rm, cols: Model.columnsFor(answer, view),
        presets: Model.presets(answer, marketId), markets: marketsOf(), marketId: marketId, market: market, indian: marketId === "IN", tvOn: tvOn, halted: isHalted(),
        draft: draft, filterMsg: filterMsg, moveNote: moveNote, columns: Model.COLUMNS, titleOf: Model.titleOf, labelOf: Model.labelOf, describe: Model.describeFilter,
        waiting: Model.WAITING, title: Model.titleOf(key)});
    }

    // Writes one slot, only when its HTML changed. Focus, the table's scroll place and the sideways cue are kept across the redraw.
    function put(name, html) {
      var el = slot(name);
      if (!el || lastHtml[name] === html) return;
      lastHtml[name] = html;
      var active = deps.activeElement(), mark = null, caret = null;
      if (active && typeof el.contains === "function" && el.contains(active) && typeof active.getAttribute === "function") {
        var draftBox = clearedDraft && /^f-val2?$/.test(String(active.getAttribute("data-field")));   // the draft value was cleared by the page itself: the box shows that, not what was typed
        if (keepTyped && !draftBox && active.tagName === "INPUT" && typeof active.selectionStart === "number") caret = {value: active.value, from: active.selectionStart, to: active.selectionEnd};   // a text box keeps what was typed and where the caret was
        for (var i = 0; i < MARK_KEYS.length && mark === null; i++) { var v = active.getAttribute(MARK_KEYS[i]); if (v !== null) mark = {attr: MARK_KEYS[i], value: v}; }
        if (mark === null && active.tagName === "H2") mark = {attr: "h2", value: null};
      }
      var box = typeof el.querySelector === "function" ? el.querySelector(".table-box") : null, left = box ? box.scrollLeft : 0, above = box ? box.scrollTop : 0;
      el.innerHTML = html;
      var nb = el.querySelector(".table-box");
      if (nb) { if (left) nb.scrollLeft = left; if (above) nb.scrollTop = above; }
      if (mark !== null) {
        var again = mark.attr === "h2" ? el.querySelector("h2") : findBy(el, mark.attr, mark.value);   // (found by comparing, never by building a selector from engine text)
        if (!again && name === "sc-filters") again = el.querySelector('[data-field="f-col"]');
        if (!again) again = el.querySelector("h2");
        if (again && again.disabled === true) again = el.querySelector("h2");   // a button that was just switched off cannot hold focus
        if (again && typeof again.focus === "function") again.focus();
        if (again && caret !== null && again.tagName === "INPUT" && typeof again.setSelectionRange === "function") {
          if (again.value !== caret.value) again.value = caret.value;
          again.setSelectionRange(caret.from, caret.to);
        }
      }
      cue();
    }
    function findBy(el, attr, value) {
      var all = el.querySelectorAll("[" + attr + "]");
      for (var i = 0; i < all.length; i++) if (all[i].getAttribute(attr) === value) return all[i];
      return null;
    }
    function section(id, body) { return Sec.html({id: id, title: TITLES[id], state: "ready", body: body}).replace("<h2 id=", '<h2 tabindex="-1" id='); }   // the heading takes focus when the control that had it is gone
    function draw(only) {
      if (!alive) return;
      var c = context();
      if (!only || only.head) put("sc-head", section("sc-head", Table.headHtml(c)));
      if (!only || only.presets) put("sc-presets", section("sc-presets", Table.presetsHtml(c)));
      if (!only || only.filters) { filtersSig = filterSig(c); put("sc-filters", section("sc-filters", Table.filtersHtml(c))); }
      if (!only || only.table) put("sc-table", Table.tableHtml(c));
      if (dr !== null) showDrawer(c.answer, c.rm.rows);
    }
    // what only a read can change in the filters section: the columns it offers and their labels (the market's own). A read draws it only when this changed, so a person typing in the search
    // or the filter value is never interrupted by a read landing; every other change of that section comes from a person's own action, which asks for it.
    function filterSig(c) { return JSON.stringify([c.marketId, c.tvOn, Table.filterColumns(c).map(function (x) { return [x.key, c.labelOf(x, c.market)]; })]); }
    // A redraw caused by a read, or by the person typing in the box itself, keeps a focused text box as it is; a redraw caused by any other action of the person draws the model's value.
    function drawTyping(only) { keepTyped = true; try { draw(only); } finally { keepTyped = false; } }
    function drawRead() {
      if (!alive) return;
      var c = context();
      if (draft.col !== "" && !Table.filterColumns(c).some(function (x) { return x.key === draft.col; })) {   // a read took away the column being chosen: back to "Choose a column", and said which one went
        var gone = c.columns.filter(function (x) { return x.key === draft.col; })[0];
        draft.col = ""; draft.op = ""; draft.val = ""; draft.val2 = ""; filterMsg = null; clearedDraft = true;
        say((gone ? c.labelOf(gone, c.market) : "The column") + " is no longer available as a filter column. Choose a column.");
        c = context();
      }
      try { drawTyping(filtersSig !== null && filtersSig === filterSig(c) ? {head: true, presets: true, table: true} : undefined); } finally { clearedDraft = false; }
    }
    function cue() {
      var boxes = root ? root.querySelectorAll(".table-box") : [];
      for (var i = 0; i < boxes.length; i++) {
        var b = boxes[i];
        if (typeof b.setAttribute !== "function") continue;
        if (DataTable.moreToRight(b)) b.setAttribute("data-more", "right"); else if (typeof b.removeAttribute === "function") b.removeAttribute("data-more");
      }
    }

    // ---- the read -------------------------------------------------------------------------------------------------------------------
    // The list is filling when its last answer is neither whole nor an error: only then is it read again by itself, never while hidden, after a failure or while a read is out.
    function filling() {
      return alive && answer !== null && failure === null && answer.universe === view.list && !Model.complete(answer) && !answer.error && deps.hidden() !== true;
    }
    function settle() { if (poller === null) return; if (filling()) poller.start(); else poller.stop(); }
    function tick() { if (!reading && filling()) startRead("refresh"); }
    // initial: a list was chosen or the page opened (nothing is on screen for it yet); refresh: the same list again (a tick, coming back to the tab, Retry): its rows stay meanwhile
    function startRead(kind) {
      var key = view.list, g = ++gen, initial = kind === "initial";
      if (initial) { answer = null; failure = null; failedAt = null; if (poller) poller.stop(); }
      reading = true;
      drawRead();
      return loader.load({screener: function () { return Screener.read(key); }}).then(function (res) {
        if (!alive || res === null || g !== gen || key !== view.list) return;   // another list, another read or the page was left: this answer is not for what is on screen
        reading = false;
        var r = res.screener;
        if (r.ok === true && (r.data === null || typeof r.data !== "object" || r.data.universe !== key)) {   // an answer for another list is never taken for this one
          if (answer === null) { failure = {ok: false, status: 0, message: "The engine answered for a different list."}; failedAt = now(); }
        } else if (r.ok === true) { answer = r.data; failure = null; failedAt = null; }
        else { failure = r; failedAt = now(); }
        settle();
        drawRead();
        if (r.ok === true && answer !== null) openWanted();
      });
    }
    // choosing a list (or opening the page on one): a list of 100 stocks or more waits for the press
    function openList() {
      gen++; if (loader) loader.cancel(); if (poller) poller.stop();
      answer = null; failure = null; failedAt = null; reading = false;
      if (Model.needsPress(view.list, null)) { drawRead(); return Promise.resolve(); }
      return startRead("initial");
    }

    // ---- the view and the address -------------------------------------------------------------------------------------------------------
    // the address is the view, plus the stock whose details are showing, or that the address asked for and is not shown yet
    function addressParams() {
      var p = Model.toAddress(view), sel = dr !== null ? dr.sym : wantSel;
      if (sel !== null && SELECTED.test(sel)) p.sel = sel;
      return p;
    }
    function writeAddress() { try { deps.replaceAddress("screener", addressParams()); } catch (e) { /* no address to write to */ } }

    // 'next' is what the person asked for; what is kept is what the address would bring back (so the screen and a bookmark of it are the same view).
    function commit(next, opts) {
      var o = opts || {}, before = view.list;
      view = Model.fromAddress(Model.toAddress(Model.normalize(next)));
      if (o.keepNote !== true) moveNote = null;
      if (view.list !== before) wantSel = null;
      writeAddress();
      if (view.list !== before) { draft = newDraft(); filterMsg = null; return openList(); }
      draw(o.only);
      return null;
    }

    function chooseList(list, extra) {
      var moved = Model.forMarket(Object.assign({}, view, extra || {}), list);
      var r = commit(moved.kept, {keepNote: true});
      moveNote = moved.message;
      draw({filters: true});
      return r;
    }

    function perform(a) {
      var f;
      switch (a.type) {
        case "market": {
          var m = marketsOf().filter(function (x) { return x.id === a.value; })[0];
          if (m && m.id !== Model.marketOf(view.list)) chooseList(m.lists[0]);
          return;
        }
        case "list": if (marketsOf().some(function (m) { return m.lists.indexOf(a.value) >= 0; }) && a.value !== view.list) chooseList(a.value); return;
        case "preset": {
          var id = a.value === "all" ? "" : a.value, p = Model.PRESETS.filter(function (x) { return x.id === id; })[0] || null;
          if (id !== "" && p === null) return;
          if (id === view.preset) id = "";
          var go = id !== "" && p.list !== null && p.list !== view.list;
          if (go) chooseList(p.list, {preset: id}); else commit(Object.assign({}, view, {preset: id}), {keepNote: false});
          return;
        }
        case "sort": {
          var cur = Model.rows(answer, view).sort;
          commit(Object.assign({}, view, {sort: {key: a.value, dir: cur && cur.key === a.value && cur.dir === "asc" ? "desc" : "asc"}}));
          return;
        }
        case "columns": commit(Object.assign({}, view, {all: !view.all})); return;
        case "q": {
          var typed = String(a.value), kept = Model.fromAddress({u: view.list, q: typed}).q, had = filterMsg !== null;
          if (typed !== "" && kept !== typed) { filterMsg = BAD_SEARCH; drawTyping({filters: true}); return; }   // not a search the address can hold: said, and the last good search stays
          filterMsg = null;
          commit(Object.assign({}, view, {q: typed}), {only: {head: true, table: true}});
          if (had) drawTyping({filters: true});
          return;
        }
        case "draft": {
          if (a.field === "f-col") { draft.col = a.value; draft.op = ""; draft.val = ""; draft.val2 = ""; filterMsg = null; draw({filters: true}); }
          else if (a.field === "f-op") { draft.op = a.value; filterMsg = null; draw({filters: true}); }
          else if (a.field === "f-val") draft.val = a.value;
          else if (a.field === "f-val2") draft.val2 = a.value;
          else if (a.field === "f-bool") draft.bool = a.value;
          return;
        }
        case "add-filter": {
          syncDraft();
          var cols = Table.filterColumns(context()), col = cols.filter(function (x) { return x.key === draft.col; })[0] || null;
          if (col === null) { filterMsg = CHOOSE_COLUMN; draw({filters: true}); return; }   // no column is chosen (or the one chosen is gone): none is put in its place
          var ops = Table.opsOf(col), op = ops.indexOf(draft.op) >= 0 ? draft.op : ops[0];
          f = {col: col.key, op: op};
          if (col.type === "bool") f.value = draft.bool !== "0";
          else { f.value = col.type === "text" || col.type === "stock" ? String(draft.val).trim() : draft.val; if (op === "between") f.value2 = draft.val2; }
          var res = Model.addFilter(view, f);
          if (!res.ok) { filterMsg = res.message; draw({filters: true}); return; }
          filterMsg = null; draft.val = ""; draft.val2 = "";
          commit(res.kept);
          return;
        }
        case "remove": {
          if (a.value >= 0 && a.value < view.filters.length) { var rest = view.filters.slice(); rest.splice(a.value, 1); filterMsg = null; commit(Object.assign({}, view, {filters: rest})); }
          return;
        }
        case "clear-filters": filterMsg = null; commit(Object.assign({}, view, {filters: []})); return;
        case "row": openDrawer(a.value, false, a.el); return;
        case "export-csv": exportCsv(); return;
        case "retry": if (!reading) startRead(answer === null ? "initial" : "refresh"); return;
        case "load-list": if (!reading && answer === null && Model.needsPress(view.list, null)) startRead("initial"); return;
      }
    }
    // the values in the add-filter row as they stand on screen (a person may have typed without a change event having reached the page yet)
    function syncDraft() {
      ["f-val", "f-val2", "f-bool"].forEach(function (k) {
        var el = root ? root.querySelector('[data-field="' + k + '"]') : null;
        if (el && typeof el.value === "string") draft[k === "f-val" ? "val" : k === "f-val2" ? "val2" : "bool"] = el.value;
      });
    }

    // ---- the details of a row, in the shell's drawer --------------------------------------------------------------------------------------
    function rowIndex(rows, sym) { for (var i = 0; i < rows.length; i++) if (rows[i].symbol === sym) return i; return -1; }
    function drawerBody(i, rows) { var d = Model.drawer(rows[i], answer, rows, i); return {d: d, inner: Drawer.inner(d, {first: i === 0, last: i === rows.length - 1})}; }
    // the open drawer follows the rows now on screen (a new read, a step); a stock that is no longer among them closes it, never showing figures the table no longer has
    function showDrawer(ans, rows) {
      var i = rowIndex(rows, dr.sym);
      if (i < 0 || ans === null) { if (ans !== null) dr.gone = true; if (dr.handle) dr.handle.close(); return; }
      var b = drawerBody(i, rows), el = deps.drawerPart("body"), title = deps.drawerPart("title");
      if (!el || b.inner === dr.html) return;
      var had = deps.activeElement(), step = had && typeof had.getAttribute === "function" ? had.getAttribute("data-step") : null;
      dr.html = b.inner; dr.title = b.d.title; el.innerHTML = b.inner;
      if (title) title.textContent = b.d.title;
      if (step !== null) {   // a step was pressed: focus stays on that button, or on the one that is left when it went off at the end
        var again = el.querySelector('button[data-step="' + step + '"]');
        if (again && again.disabled === true) again = el.querySelector("button[data-step]:not([disabled])") || deps.drawerPart("close");
        if (again && typeof again.focus === "function") again.focus();
      }
    }
    function openDrawer(sym, fromAddress, from) {
      var rows = Model.rows(answer, view).rows, i = rowIndex(rows, sym);
      if (answer === null || i < 0) return false;
      if (dr !== null) return false;
      var b = drawerBody(i, rows), mine = ++token;
      if (from && typeof from.focus === "function") from.focus();   // the drawer hands focus back to what had it
      dr = {sym: sym, token: mine, html: b.inner, title: b.d.title};
      var handle = deps.openDrawer({title: b.d.title, html: Drawer.html(b.d, {first: i === 0, last: i === rows.length - 1}), className: "sc-drawer", onClose: function () { closed(mine); }});
      if (dr === null || dr.token !== mine) return true;   // closed at once
      dr.handle = handle;
      var el = deps.drawerPart("body");
      if (el) {
        el.addEventListener("click", function (e) { var a = Drawer.actionOf(e && e.target); if (a !== null) step(a.value); });
      }
      if (!fromAddress) writeAddress();
      return true;
    }
    function step(delta) {
      if (dr === null) return;
      var rows = Model.rows(answer, view).rows, i = rowIndex(rows, dr.sym), n = i + delta;
      if (i < 0 || n < 0 || n >= rows.length) return;
      dr.sym = rows[n].symbol;
      showDrawer(answer, rows);
      writeAddress();
    }
    // the drawer is gone (its own Close, Escape, the scrim, or the page being left): the stock leaves the address only while the address still names it, and focus returns to the row
    function closed(mine) {
      if (dr === null || dr.token !== mine) return;
      var sym = dr.sym, shown = dr.title, gone = dr.gone === true; dr = null;
      if (!alive) return;
      var now = Address.parse(deps.hash());
      if (now.page === "screener" && now.params.sel === sym) writeAddress();
      if (gone) {   // the stock is no longer among the rows: there is no row to give focus to, so it goes to the table's heading, and the page says so
        var heading = root ? root.querySelector('[data-slot="sc-table"] h2') : null;
        if (heading && typeof heading.setAttribute === "function") heading.setAttribute("tabindex", "-1");   // (a heading takes focus from a script only with a tabindex)
        if (heading && typeof heading.focus === "function") heading.focus();
        say(shown + " is no longer in this list.");
        return;
      }
      var row = root ? findBy(root, "data-symbol", sym) : null;   // the row of the stock last shown (the one that opened it, unless the steps went on)
      if (row && deps.activeElement() !== row) row.focus();
    }
    // an address that names a stock opens its details once the list is here; one the list does not hold is taken out of the address
    function openWanted() {
      if (wantSel === null) return;
      var sym = wantSel; wantSel = null;
      if (!openDrawer(sym, true, null)) writeAddress();
    }

    // ---- Export CSV: a file made in the browser of the rows shown. Nothing is sent. ----------------------------------------------------------------------
    function exportCsv() {
      var out = answer !== null && Model.rows(answer, view).rows.length > 0 ? Model.csv(view, answer, now()) : null;
      if (out === null) return;
      deps.download(out.name, out.text);
    }

    // ---- life of the page -----------------------------------------------------------------------------------------------------------
    function listen(target, type, fn, capture) { target.addEventListener(type, fn, capture === true); listeners.push(function () { target.removeEventListener(type, fn, capture === true); }); }
    function listenOff(off) { listeners.push(off); }
    function teardown() {
      alive = false; gen++;
      if (dr !== null && dr.handle) { var h = dr.handle; dr = null; h.close(); }
      dr = null; wantSel = null;
      deps.releaseDownloads();
      if (loader) loader.cancel();
      if (poller) { poller.stop(); poller = null; }
      vis = null;
      listeners.forEach(function (off) { off(); });
      listeners = [];
      if (offShell) { offShell(); offShell = null; }
      root = null; reading = false;
    }
    function render(el) {
      teardown();
      alive = true; root = el; lastHtml = {}; filtersSig = null; answer = null; failure = null; draft = newDraft(); filterMsg = null; moveNote = null;
      loader = deps.Loader.create();
      var parsed = Address.parse(deps.hash());
      view = Model.fromAddress(parsed.page === "screener" ? parsed.params : {});
      wantSel = parsed.page === "screener" && typeof parsed.params.sel === "string" && SELECTED.test(parsed.params.sel) ? parsed.params.sel : null;
      el.innerHTML = '<div class="sc-page">' + NAMES.map(function (n) { return '<div data-slot="' + n + '"></div>'; }).join("") + '<p class="ov-sr" data-role="live" role="status" aria-live="polite"></p></div>';
      var onEvent = function (kind) {
        return function (e) {
          if (!alive || !e) return;
          var a = Table.actionOf(e.target, kind, e);
          if (a === null) return;
          if (kind === "keydown") e.preventDefault();
          perform(a);
        };
      };
      listen(el, "click", onEvent("click")); listen(el, "change", onEvent("change")); listen(el, "input", onEvent("input")); listen(el, "keydown", onEvent("keydown"));
      listen(el, "scroll", cue, true);
      listenOff(deps.onResize(cue));
      offShell = deps.onShellView(function () { draw({head: true}); });
      var want = Address.build("screener", addressParams()), at = deps.hash();
      if (at.indexOf("?") >= 0 && at !== want) writeAddress();   // only what was understood stays in the address
      poller = deps.makePoller({tick: tick, every: POLL_MS});
      vis = deps.makeVisibility({hidden: deps.hidden, refresh: function () { if (!reading && filling()) startRead("refresh"); }, start: settle, stop: function () { poller.stop(); }});
      listenOff(deps.onVisibility(vis.onVisibility));   // only a hidden or shown tab counts: the page gaining focus is not a reason to read again
      return openList();
    }

    return {render: render, leave: teardown};
  }

  var api = {create: create, browserDeps: browserDeps, SECTIONS: NAMES};
  publish(api);
  register(create);
})();
