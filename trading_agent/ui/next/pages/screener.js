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
//  - the model (screener-model.js) decides every word and figure and holds the momentum score back until the whole list has loaded; screener-table.js draws them.
// create(deps) is for tests; the browser registers one instance as "screener".
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var Table = isNode ? require("./screener-table.js") : window.IDEV.ScreenerTable, Sec = isNode ? require("../components/section.js") : window.IDEV.Section;
  var DataTable = isNode ? require("../components/data-table.js") : window.IDEV.DataTable;

  var NAMES = ["sc-head", "sc-presets", "sc-filters", "sc-table"];
  var TITLES = {"sc-head": "Screener", "sc-presets": "Presets", "sc-filters": "Filters and search"};
  var POLL_MS = 3000;
  var BAD_SEARCH = "The search can use letters, numbers, spaces and & . _ - only.";
  var FOCUS_KEYS = ["data-field", "data-market", "data-preset", "data-sort-key", "data-remove", "data-retry", "data-action"];

  function create(deps) {
    var Screener = deps.Screener, Model = deps.Model, Address = deps.Address;
    var alive = false, root = null, view = null, answer = null, failure = null, failedAt = null, reading = false, gen = 0, loader = null, poller = null, vis = null;
    var draft = null, filterMsg = null, moveNote = null, lastHtml = {}, listeners = [], offShell = null;

    function slot(name) { return root ? root.querySelector('[data-slot="' + name + '"]') : null; }
    function now() { return deps.now(); }
    function isHalted() { var v = deps.App && typeof deps.App.shellView === "function" ? deps.App.shellView() : null; return v !== null && typeof v === "object" && v.halted === true; }
    function marketsOf() { return Screener.MARKETS; }

    // ---- what is on screen -----------------------------------------------------------------------------------------------------
    function newDraft() { return {col: "price", op: ">", val: "", val2: "", bool: "1"}; }

    function context() {
      var key = view.list, marketId = Model.marketOf(key), source = answer !== null ? answer : failure;
      var market = answer !== null && answer.market !== null && typeof answer.market === "object" ? answer.market : null;
      var head = source !== null ? Model.head(source, now(), key) : {state: "loading", title: Model.titleOf(key), message: null, count: null, total: null, progress: null, notes: [], warning: null, fresh: null};
      var tvOn = answer !== null && answer.tv !== null && typeof answer.tv === "object" && answer.tv.state === "on";
      var gate = answer === null && failure === null && Model.needsPress(key, null);
      return Object.freeze({view: view, answer: answer, failure: failure, refreshFailed: answer !== null && failure !== null ? {at: failedAt} : null, reading: reading, gate: gate, loadNote: gate ? Model.loadNote(key) : null, now: now(), head: head, rm: Model.rows(answer, view), cols: Model.columnsFor(answer, view),
        presets: Model.presets(answer, marketId), markets: marketsOf(), marketId: marketId, market: market, indian: marketId === "IN", tvOn: tvOn, halted: isHalted(),
        draft: draft, filterMsg: filterMsg, moveNote: moveNote, columns: Model.COLUMNS, titleOf: Model.titleOf, labelOf: Model.labelOf, describe: Model.describeFilter,
        waiting: Model.WAITING, title: Model.titleOf(key)});
    }

    // Writes one slot, only when its HTML changed. Focus, the table's scroll place and the sideways cue are kept across the redraw.
    function put(name, html) {
      var el = slot(name);
      if (!el || lastHtml[name] === html) return;
      lastHtml[name] = html;
      var active = deps.doc.activeElement, mark = null;
      if (active && typeof el.contains === "function" && el.contains(active) && typeof active.getAttribute === "function") {
        for (var i = 0; i < FOCUS_KEYS.length && mark === null; i++) { var v = active.getAttribute(FOCUS_KEYS[i]); if (v !== null) mark = '[' + FOCUS_KEYS[i] + '="' + v + '"]'; }
        if (mark === null && active.tagName === "H2") mark = "h2";
      }
      var box = typeof el.querySelector === "function" ? el.querySelector(".table-box") : null, left = box ? box.scrollLeft : 0, top = box ? box.scrollTop : 0;
      el.innerHTML = html;
      var nb = el.querySelector(".table-box");
      if (nb) { if (left) nb.scrollLeft = left; if (top) nb.scrollTop = top; }
      if (mark !== null) { var again = el.querySelector(mark) || (name === "sc-filters" ? el.querySelector('[data-field="f-col"]') : null) || el.querySelector("h2"); if (again && again.disabled === true) again = el.querySelector("h2");   // a button that was just switched off cannot hold focus
        if (again && typeof again.focus === "function") again.focus(); }
      cue();
    }
    function section(id, body) { return Sec.html({id: id, title: TITLES[id], state: "ready", body: body}).replace("<h2 id=", '<h2 tabindex="-1" id='); }   // the heading takes focus when the control that had it is gone
    function draw(only) {
      if (!alive) return;
      var c = context();
      if (!only || only.head) put("sc-head", section("sc-head", Table.headHtml(c)));
      if (!only || only.presets) put("sc-presets", section("sc-presets", Table.presetsHtml(c)));
      if (!only || only.filters) put("sc-filters", section("sc-filters", Table.filtersHtml(c)));
      if (!only || only.table) put("sc-table", Table.tableHtml(c));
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
      draw();
      return loader.load({screener: function () { return Screener.read(key); }}).then(function (res) {
        if (!alive || res === null || g !== gen || key !== view.list) return;   // another list, another read or the page was left: this answer is not for what is on screen
        reading = false;
        var r = res.screener;
        if (r.ok === true && (r.data === null || typeof r.data !== "object" || r.data.universe !== key)) {   // an answer for another list is never taken for this one
          if (answer === null) { failure = {ok: false, status: 0, message: "The engine answered for a different list."}; failedAt = now(); }
        } else if (r.ok === true) { answer = r.data; failure = null; failedAt = null; }
        else { failure = r; failedAt = now(); }
        settle();
        draw();
      });
    }
    // choosing a list (or opening the page on one): a list of 100 stocks or more waits for the press
    function openList() {
      gen++; if (loader) loader.cancel(); if (poller) poller.stop();
      answer = null; failure = null; failedAt = null; reading = false;
      if (Model.needsPress(view.list, null)) { draw(); return Promise.resolve(); }
      return startRead("initial");
    }

    // ---- the view and the address -------------------------------------------------------------------------------------------------------
    function writeAddress() { try { Address.replace("screener", Model.toAddress(view), deps.history); } catch (e) { /* no history to write to */ } }

    // `next` is what the person asked for; what is kept is what the address would bring back (so the screen and a bookmark of it are the same view).
    function commit(next, opts) {
      var o = opts || {}, before = view.list;
      view = Model.fromAddress(Model.toAddress(Model.normalize(next)));
      if (o.keepNote !== true) moveNote = null;
      writeAddress();
      if (view.list !== before) { draft = newDraft(); filterMsg = null; return openList(); }
      draw(o.only);
      return null;
    }

    function chooseList(list, extra) {
      var moved = Model.forMarket(Object.assign({}, view, extra || {}), list);
      var r = commit(moved.view, {keepNote: true});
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
          if (typed !== "" && kept !== typed) { filterMsg = BAD_SEARCH; draw({filters: true}); return; }   // not a search the address can hold: said, and the last good search stays
          filterMsg = null;
          commit(Object.assign({}, view, {q: typed}), {only: {head: true, table: true}});
          if (had) draw({filters: true});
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
          var cols = Table.filterColumns(context()), col = cols.filter(function (x) { return x.key === draft.col; })[0] || cols[0], ops = Table.opsOf(col), op = ops.indexOf(draft.op) >= 0 ? draft.op : ops[0];
          f = {col: col.key, op: op};
          if (col.type === "bool") f.value = draft.bool !== "0";
          else { f.value = col.type === "text" || col.type === "stock" ? String(draft.val).trim() : draft.val; if (op === "between") f.value2 = draft.val2; }
          var res = Model.addFilter(view, f);
          if (!res.ok) { filterMsg = res.message; draw({filters: true}); return; }
          filterMsg = null; draft.val = ""; draft.val2 = "";
          commit(res.view);
          return;
        }
        case "remove": {
          if (a.value >= 0 && a.value < view.filters.length) { var rest = view.filters.slice(); rest.splice(a.value, 1); filterMsg = null; commit(Object.assign({}, view, {filters: rest})); }
          return;
        }
        case "clear-filters": filterMsg = null; commit(Object.assign({}, view, {filters: []})); return;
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

    // ---- life of the page -----------------------------------------------------------------------------------------------------------
    function listen(target, type, fn, capture) { target.addEventListener(type, fn, capture === true); listeners.push([target, type, fn, capture === true]); }
    function teardown() {
      alive = false; gen++;
      if (loader) loader.cancel();
      if (poller) { poller.stop(); poller = null; }
      vis = null;
      listeners.forEach(function (l) { l[0].removeEventListener(l[1], l[2], l[3]); });
      listeners = [];
      if (offShell) { offShell(); offShell = null; }
      root = null; reading = false;
    }
    function render(el) {
      teardown();
      alive = true; root = el; lastHtml = {}; answer = null; failure = null; draft = newDraft(); filterMsg = null; moveNote = null;
      loader = deps.Loader.create();
      var parsed = Address.parse(deps.win.location.hash);
      view = Model.fromAddress(parsed.page === "screener" ? parsed.params : {});
      el.innerHTML = '<div class="sc-page">' + NAMES.map(function (n) { return '<div data-slot="' + n + '"></div>'; }).join("") + "</div>";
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
      if (deps.win && typeof deps.win.addEventListener === "function") listen(deps.win, "resize", cue);
      if (deps.App && typeof deps.App.onShellView === "function") offShell = deps.App.onShellView(function () { draw({head: true}); });
      var want = Address.build("screener", Model.toAddress(view));
      if (String(deps.win.location.hash).indexOf("?") >= 0 && deps.win.location.hash !== want) writeAddress();   // only what was understood stays in the address
      poller = deps.App.makePoller({tick: tick, every: POLL_MS, setInterval: deps.setInterval, clearInterval: deps.clearInterval});
      vis = deps.App.makeVisibility({hidden: deps.hidden, refresh: function () { if (!reading && filling()) startRead("refresh"); }, start: settle, stop: function () { poller.stop(); }});
      listen(deps.doc, "visibilitychange", vis.onVisibility);   // only a hidden or shown tab counts: a window gaining focus is not a reason to read again
      return openList();
    }

    return {render: render, leave: teardown};
  }

  var api = {create: create, SECTIONS: NAMES};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") {
    window.IDEV = window.IDEV || {};
    window.IDEV.ScreenerPage = api;
    if (window.IDEV.App && window.IDEV.ScreenerService && window.IDEV.ScreenerModel && window.IDEV.ScreenerTable && window.IDEV.Loader && window.IDEV.Address && window.IDEV.DetailDrawer && window.IDEV.Toast && window.IDEV.Section && window.IDEV.DataTable) {
      window.IDEV.App.register("screener", create({Screener: window.IDEV.ScreenerService, Model: window.IDEV.ScreenerModel, Loader: window.IDEV.Loader, Address: window.IDEV.Address, Drawer: window.IDEV.DetailDrawer, Toast: window.IDEV.Toast, App: window.IDEV.App,
        doc: document, win: window, history: window.history, now: function () { return Date.now(); },
        setTimeout: function (f, ms) { return window.setTimeout(f, ms); }, clearTimeout: function (h) { window.clearTimeout(h); },
        setInterval: function (f, ms) { return window.setInterval(f, ms); }, clearInterval: function (h) { window.clearInterval(h); },
        hidden: function () { return document.hidden === true; }}));
    }
  }
})();
