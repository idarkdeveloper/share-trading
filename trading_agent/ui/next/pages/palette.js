// The search dialog (stage 9b, part 3, calls P1 to P5, P8 and P9): the header's button, Ctrl K or Cmd K, one text box. It finds shares and this dashboard's pages, and it is
// the one place a question is asked from. The model (ask-model.js) decides every row, every word and every address; this file draws them and wires the keys. Rules it keeps:
//  - searching only reads: the share search is the research service's own read, asked 250 ms after the last key, and only the newest one is drawn. The pages are the shell's
//    own eight destinations, matched by the model. Nothing else is searched;
//  - a share's second step is three plain links the model built (its stock page, the position size tool, the practice order form filled in) and nothing else. Nothing is sent
//    from here: this file names no order, practice or approvals service and no sending method but the one below;
//  - the market picker (India, US, UK, Japan) is India on every open. A US, UK or Japan share has one link, its stock page, and the line that it is for viewing only;
//  - a question is handed to the question service's ask() and to nothing else. One question at a time: the mark of the one that is out is kept outside the dialog (one per
//    question service), so closing and opening the dialog again does not allow a second. A question is never sent again by this file, whatever came back;
//  - which side a question goes to is taken from the shell's own account and page at the moment it is asked (the model's context), never from a control or an attribute of this
//    dialog: in Practice the practice side, in Live and in Replay the Live side;
//  - the dialog closes when a question is asked; the answer is the answer panel's (ask-panel.js). An answer that names a page is opened at once, by an address the model built.
//    An answer that lands after the account shown has changed is not drawn and opens nothing;
//  - the microphone button is drawn only where voice.js says the browser can listen, with the notice of where the sound goes beside it every time. The words heard are put in
//    the box and asked through the same path as typed ones. Listening stops when the dialog closes. No key starts it;
//  - the dialog is a real one: the page behind it cannot be reached, the focus starts in the box and goes back to where it was, Escape closes it. It carries the shell's Stop
//    button (the registration the confirmation dialog and the drawer use), which closes this dialog and starts the shell's own stop flow.
// create(deps) is for tests. deps: {doc, win, Model, Format, Research (search), Ask (ask), Panel, Voice or null, Dialog (getEmergency) or null, destinations, account(), route(),
// hash(), go(href), setTimeout, clearTimeout, button() -> the header's button}.
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var Addr = link("Address", "../state/address.js"), Markets = link("Markets", "../components/markets.js");

  var SEARCH_WAIT_MS = 250;
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

  // One question at a time, whatever dialog asks it: the mark of the question that is out, one per question service.
  var marks = [];
  function markFor(service) {
    for (var i = 0; i < marks.length; i++) if (marks[i].service === service) return marks[i];
    var m = {service: service, out: null, n: 0, subs: []};
    marks.push(m);
    return m;
  }

  function create(deps) {
    var Model = deps.Model, F = deps.Format, doc = deps.doc, win = deps.win, Voice = deps.Voice || null, Panel = deps.Panel;
    var mark = markFor(deps.Ask);
    var dlg = null, opener = null, text = "", shares = {state: "idle", matches: []}, rows = [], active = -1, moved = false, step = null, searchSeq = 0, timer = null, said = "", micSay = "", market = "IN";

    function esc(v) { return F.esc(typeof v === "string" ? v : ""); }
    function part(name) { return dlg ? dlg.querySelector('[data-pal="' + name + '"]') : null; }
    function box() { return part("input"); }
    function busy() { return mark.out !== null; }
    function canListen() { try { return !!Voice && Voice.canListen() === true; } catch (e) { return false; } }
    function listening() { try { return !!Voice && Voice.listening() === true; } catch (e) { return false; } }
    // the stock whose page is open (the address names it): a question is asked about it, and the box says so
    function stockOpen() {
      try { var a = Addr.parse(deps.hash()); return a.page === "research" && typeof a.params.stock === "string" ? Model.ticker(a.params.stock) : null; } catch (e) { return null; }
    }
    function emergency() {
      try { var e = deps.Dialog && typeof deps.Dialog.getEmergency === "function" ? deps.Dialog.getEmergency() : null; return e && e.available() === true ? e : null; } catch (x) { return null; }
    }

    // ---- drawing: fixed text and escaped values only -------------------------------------------------------------------------------------------
    function shellHtml(withStop) {
      var mic = canListen();
      return '<div class="pal-box"><div class="pal-head"><h2 id="pal-title" class="pal-title">' + esc(Model.TITLE) + "</h2>" +
        (withStop ? '<button type="button" class="pal-stop" data-pal="stop">' + esc(Model.STOP_ALL) + "</button>" : "") +
        '<button type="button" class="pal-btn" data-pal="close">' + esc(Model.CLOSE) + "</button></div>" +
        '<div data-pal="one"><div class="pal-markets" role="group" aria-label="Market to search">' + Markets.CHOICES.map(function (c) {
          return '<button type="button" class="pal-btn" data-market="' + c[0] + '" aria-pressed="' + (c[0] === market ? "true" : "false") + '">' + esc(c[1]) + "</button>"; }).join("") + '</div><label class="pal-label" for="pal-input">' + esc(Model.PLACEHOLDER) + '</label><div class="pal-combo">' +
        '<input id="pal-input" class="pal-input" type="text" role="combobox" aria-expanded="false" aria-controls="pal-list" aria-autocomplete="list" aria-describedby="pal-note pal-scope" ' +
        'autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="1000" data-pal="input">' +
        (mic ? '<button type="button" class="pal-btn pal-mic" data-pal="mic" aria-pressed="false">' + esc(Model.MIC_LABEL) + "</button>" : "") + "</div>" +
        '<p class="pal-about" data-pal="about"></p><p id="pal-note" class="pal-note" role="status" data-pal="note"></p>' +
        '<ul id="pal-list" class="pal-list" role="listbox" aria-label="' + esc(Model.RESULTS) + '" data-pal="list"></ul>' +
        (mic ? '<p class="pal-note" role="status" data-pal="mic-say"></p><p class="pal-fine" data-pal="mic-notice">' + esc(Model.MIC_NOTICE) + "</p>"
          : '<p class="pal-fine" data-pal="no-mic">' + esc(Model.NO_SPEECH_INPUT) + "</p>") + "</div>" +
        '<div data-pal="two" hidden></div>' +
        '<p id="pal-scope" class="pal-fine">' + esc(Model.SEARCH_SCOPE) + " " + esc(Model.SHORTCUT) + "</p></div>";
    }
    function rowHtml(r, i) {
      var kind = r.kind === "page" ? Model.KIND_PAGE : r.kind === "share" || r.kind === "typed" ? Model.KIND_SHARE : "";
      return '<li id="pal-o-' + i + '" class="pal-row" role="option" aria-selected="' + (i === active ? "true" : "false") + '" data-row="' + i + '" data-kind="' + esc(r.kind) + '">' +
        (kind ? '<span class="pal-kind">' + esc(kind) + "</span>" : "") + '<span class="pal-text">' + esc(r.label) + "</span></li>";
    }
    function paintList() {
      var list = part("list"), note = part("note"), input = box(), about = part("about");
      if (!list || !input) return;
      list.innerHTML = rows.map(rowHtml).join("");
      input.setAttribute("aria-expanded", rows.length ? "true" : "false");
      if (active >= 0 && active < rows.length) input.setAttribute("aria-activedescendant", "pal-o-" + active); else input.removeAttribute("aria-activedescendant");
      if (note) note.textContent = said;
      var sym = stockOpen(), aboutText = sym === null ? null : Model.aboutNote(sym);
      if (about) about.textContent = typeof aboutText === "string" ? aboutText : "";
    }
    function paintBusy() {
      var input = box();
      if (!input) return;
      if (busy()) { input.value = Model.ASKING; input.disabled = true; } else if (input.disabled) { input.disabled = false; input.value = ""; text = ""; }
      var mic = part("mic"); if (mic) mic.disabled = busy();
      dlg.querySelectorAll("button[data-market]").forEach(function (b) { b.disabled = busy(); });
    }
    function paintMic() {
      var mic = part("mic"), line = part("mic-say"), on = listening();
      if (mic) { mic.textContent = on ? Model.MIC_STOP : Model.MIC_LABEL; mic.setAttribute("aria-pressed", on ? "true" : "false"); }
      if (line) line.textContent = micSay;
    }
    // what is typed -> the rows and the line under the box. The first row is the one Enter takes.
    function compute() {
      if (busy()) { rows = []; active = -1; said = Model.BUSY; return; }
      if (text.trim() === "") { rows = Model.emptyRows(); active = -1; said = ""; return; }
      var r = Model.rows(text, deps.destinations, {state: shares.state, matches: shares.matches, market: market});
      rows = r.rows; active = rows.length ? 0 : -1;
      said = r.note !== null ? r.note : Model.found(rows.length);
    }
    function refresh() { compute(); moved = false; paintList(); }

    // ---- the share search: 250 ms after the last key, the newest one wins ------------------------------------------------------------------------
    function stopSearch() { searchSeq += 1; if (timer !== null) { deps.clearTimeout(timer); timer = null; } }
    function search() {
      stopSearch();
      var q = Model.shareQuery(text);
      if (q === null || busy()) { shares = {state: "idle", matches: []}; return; }
      shares = {state: "searching", matches: []};
      var mine = searchSeq, at = market;
      timer = deps.setTimeout(function () {
        timer = null;
        var p;
        try { p = Promise.resolve(deps.Research.search(q, at === "IN" ? undefined : at)); } catch (e) { p = Promise.reject(e); }
        p.then(function (found) { return {state: "ready", matches: Array.isArray(found) ? found : []}; }, function () { return {state: "failed", matches: []}; }).then(function (next) {
          if (mine !== searchSeq || dlg === null) return;   // a newer text, or the dialog was closed: nothing is drawn
          shares = next; refresh();
        });
      }, SEARCH_WAIT_MS);
    }
    // another market: the search under way is dropped (its answer is never drawn) and the text on show is searched there
    function pickMarket(key) {
      if (busy() || key === market || !Markets.CHOICES.some(function (c) { return c[0] === key; })) return;
      market = key;
      dlg.querySelectorAll("button[data-market]").forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-market") === key ? "true" : "false"); });
      search(); refresh();
    }
    function onInput() {
      var input = box();
      if (!input || busy()) return;
      text = typeof input.value === "string" ? input.value : "";
      search(); refresh();
    }

    // ---- the second step: a share's three links ----------------------------------------------------------------------------------------------------
    function stepHtml(s) {
      var title = s.name ? s.symbol + " · " + s.name : s.symbol;
      var links = s.actions.map(function (a) { return '<li><a class="pal-action" data-action="' + esc(a.key) + '" href="' + esc(a.href) + '">' + esc(a.label) + "</a></li>"; }).join("");
      return '<h3 id="pal-step" class="pal-step-title" tabindex="-1">' + esc(title) + "</h3>" +
        (links ? '<ul class="pal-actions" aria-labelledby="pal-step">' + links + '</ul><p class="pal-fine">' + esc(Model.isForeign(s.symbol) ? Model.FOREIGN_NOTE : Model.ACTIONS_NOTE) + "</p>" : '<p class="pal-note">' + esc(Model.FOREIGN_NOTE) + "</p>") +
        '<button type="button" class="pal-btn" data-pal="back">' + esc(Model.BACK) + "</button>";
    }
    function show(name, on) { var el = part(name); if (!el) return; if (on) el.removeAttribute("hidden"); else el.setAttribute("hidden", ""); }
    function openStep(symbol, name) {
      var two = part("two");
      if (!two) return;
      step = {symbol: symbol, name: typeof name === "string" ? name : null, actions: Model.actions(symbol)};
      stopSearch(); stopListening();
      two.innerHTML = stepHtml(step);
      show("one", false); show("two", true);
      var first = two.querySelector("a.pal-action") || two.querySelector("h3");
      if (first && typeof first.focus === "function") first.focus();
    }
    function closeStep() {
      if (step === null) return;
      step = null;
      var two = part("two"); if (two) two.innerHTML = "";
      show("two", false); show("one", true);
      var input = box(); if (input && typeof input.focus === "function") input.focus();
    }
    function stepLinks() { var two = part("two"); return two ? Array.prototype.slice.call(two.querySelectorAll("a.pal-action")) : []; }

    // ---- opening, closing --------------------------------------------------------------------------------------------------------------------------
    function stopListening() { if (Voice) { try { Voice.stopListening(); } catch (e) { /* none was running */ } } }
    function close(giveBack) {
      if (dlg === null) return;
      var d = dlg, back = opener;
      dlg = null; opener = null; step = null;
      stopSearch(); stopListening();
      doc.removeEventListener("keydown", onOutsideKey, true);
      doc.documentElement.removeAttribute("data-palette-open");
      try { if (d.open && typeof d.close === "function") d.close(); } catch (e) { /* closing already */ }
      d.remove();
      if (giveBack === false) return;
      var b = back && back !== doc.body && typeof back.focus === "function" && back.isConnected !== false ? back : deps.button();
      if (b && typeof b.focus === "function") b.focus();
    }
    function open() {
      if (dlg !== null || !doc || !doc.body || typeof doc.createElement !== "function") return false;
      if (doc.documentElement.getAttribute("data-dialog-open")) return false;   // a confirmation is open: it owns the page
      var d = doc.createElement("dialog"), stop = emergency();
      d.setAttribute("class", "pal-dialog glass-dense"); d.setAttribute("aria-labelledby", "pal-title");
      text = ""; shares = {state: "idle", matches: []}; step = null; micSay = ""; market = "IN"; opener = doc.activeElement;
      dlg = d;
      d.innerHTML = shellHtml(stop !== null);
      d.addEventListener("input", onInput);
      d.addEventListener("keydown", onKey);
      d.addEventListener("click", function (e) { onClick(e, stop); });
      d.addEventListener("cancel", function (e) { if (e && typeof e.preventDefault === "function") e.preventDefault(); close(); });   // Escape
      d.addEventListener("close", function () { if (dlg === d) close(); });
      doc.body.appendChild(d);
      try {
        if (typeof d.showModal !== "function") throw new Error("no modal support");   // refuse rather than show a box the page behind can be reached past
        d.showModal();
      } catch (e) { close(false); return false; }
      doc.documentElement.setAttribute("data-palette-open", "true");
      doc.addEventListener("keydown", onOutsideKey, true);
      refresh(); paintBusy(); paintMic();
      var input = box(), first = input && !input.disabled ? input : part("close");
      if (first && typeof first.focus === "function") first.focus();
      return true;
    }
    function toggle() { if (dlg !== null) { close(); return false; } return open(); }

    // ---- going somewhere, asking -------------------------------------------------------------------------------------------------------------------
    function go(href) { if (typeof href === "string" && href.charAt(0) === "#") deps.go(href); }
    function tell(message) { said = message; var note = part("note"); if (note) note.textContent = said; }
    function readNews() {
      var ctx = Model.context(deps.account(), deps.route());
      close();
      Panel.show(Model.newsAnswer(ctx), null);
    }
    // The one way a question leaves: typed or heard, it is checked by the model, marked as out, and handed to the question service once.
    function ask(raw) {
      var q = Model.question(raw);
      if (!q.ok) { tell(q.message); return Promise.resolve("refused"); }
      if (busy()) { tell(Model.BUSY); return Promise.resolve("busy"); }
      var account = deps.account(), ctx = Model.context(account, deps.route()), about = stockOpen();
      var id = ++mark.n, p;
      mark.out = id;
      close();
      Panel.waiting(ctx, q.text);
      try { p = Promise.resolve(deps.Ask.ask(q.text, about === null ? undefined : about, ctx.practice === true)); } catch (e) { p = Promise.reject(e); }
      return p.then(function (a) { return {answer: a}; }, function (e) { return {error: isObj(e) ? e : {}}; }).then(function (r) {
        if (mark.out === id) { mark.out = null; mark.subs.slice().forEach(function (f) { try { f(); } catch (e) { /* another dialog's own drawing */ } }); }
        if (deps.account() !== account) { Panel.note(Model.SWITCHED); return "switched"; }   // a figure of one account is never drawn while the other is shown
        if (r.error !== undefined) { Panel.fail(Model.failure(r.error), ctx, q.text); return "failed"; }
        var v = Model.answer(r.answer, ctx);
        if (v.state !== "answer") { Panel.fail(v.message, ctx, q.text); return "failed"; }
        Panel.show(v, q.text);
        if (typeof v.open === "string") go(v.open);
        return "answered";
      });
    }
    function take(i) {
      var r = rows[i];
      if (!isObj(r) || busy()) return;
      if (r.kind === "page") { var href = r.href; close(); go(href); }
      else if (r.kind === "share" || r.kind === "typed") openStep(r.symbol, r.kind === "share" ? r.name : null);
      else if (r.kind === "ask") ask(r.text);
      else if (r.kind === "news") readNews();
    }

    // ---- keys and presses ----------------------------------------------------------------------------------------------------------------------------
    function setActive(i) {
      if (!rows.length) return;
      active = i < 0 ? rows.length - 1 : i >= rows.length ? 0 : i; moved = true;
      paintList();
      var el = dlg.querySelector("#pal-o-" + active);
      if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({block: "nearest"});
    }
    function isToggleKey(e) { return !!e && (e.ctrlKey === true || e.metaKey === true) && e.altKey !== true && e.shiftKey !== true && typeof e.key === "string" && e.key.toLowerCase() === "k"; }
    function onKey(e) {
      if (!e || dlg === null) return;
      if (typeof e.stopPropagation === "function") e.stopPropagation();   // a key pressed in this dialog is this dialog's: a drawer or a page behind it never sees it
      function stopDefault() { if (typeof e.preventDefault === "function") e.preventDefault(); }
      if (isToggleKey(e)) { stopDefault(); close(); return; }
      var t = e.target && typeof e.target.closest === "function" ? e.target : null;
      if (step !== null) {
        var links = stepLinks(), at = links.indexOf(doc.activeElement);
        if (e.key === "Backspace") { stopDefault(); closeStep(); }
        else if ((e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") && links.length) {
          stopDefault();
          var n = e.key === "Home" ? 0 : e.key === "End" ? links.length - 1 : e.key === "ArrowDown" ? (at + 1) % links.length : (at <= 0 ? links.length - 1 : at - 1);
          links[n].focus();
        }
        return;
      }
      if (!t || !t.closest('[data-pal="input"]')) return;
      if (e.key === "ArrowDown") { stopDefault(); setActive(active + 1); }
      else if (e.key === "ArrowUp") { stopDefault(); setActive(active - 1); }
      else if (e.key === "Home" && moved) { stopDefault(); setActive(0); }
      else if (e.key === "End" && moved) { stopDefault(); setActive(rows.length - 1); }
      else if (e.key === "Enter") { stopDefault(); if (active >= 0) take(active); }   // Enter never submits anything: it takes the marked row, or does nothing
    }
    // While the dialog is open, a key pressed with the focus outside it (the browser's own bar is one stop of the Tab ring of a modal dialog) is nobody else's either: it is
    // stopped on its way down, before a drawer's or a page's own key handling sees it. Ctrl K and Cmd K still close the dialog from there.
    function onOutsideKey(e) {
      if (!e || dlg === null || (e.target && typeof dlg.contains === "function" && dlg.contains(e.target))) return;
      if (typeof e.stopPropagation === "function") e.stopPropagation();
      if (isToggleKey(e)) { if (typeof e.preventDefault === "function") e.preventDefault(); close(); }
    }
    function plain(e) { return e.button === undefined || (e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey); }
    function onClick(e, stop) {
      var t = e && e.target && typeof e.target.closest === "function" ? e.target : null;
      if (!t || dlg === null) return;
      if (t === dlg) { close(); return; }   // the box fills the dialog, so only the backdrop hits it
      var link = t.closest("a.pal-action");
      if (link) {   // a plain press goes there and closes the dialog; a press for a new tab or window is the browser's
        if (!plain(e)) return;
        if (typeof e.preventDefault === "function") e.preventDefault();
        var href = link.getAttribute("href"); close(); go(href);
        return;
      }
      var row = t.closest("li[data-row]");
      if (row) { take(Number(row.getAttribute("data-row"))); return; }
      var mk = t.closest("button[data-market]");
      if (mk) { pickMarket(mk.getAttribute("data-market")); return; }
      var b = t.closest("button[data-pal]"), act = b ? b.getAttribute("data-pal") : null;
      if (act === "close") close();
      else if (act === "back") closeStep();
      else if (act === "stop") { close(); if (stop && typeof stop.run === "function") Promise.resolve().then(function () { try { stop.run(); } catch (x) { /* the stop flow reports its own failures */ } }); }
      else if (act === "mic" && Voice && !busy()) {
        if (listening()) { stopListening(); paintMic(); return; }
        micSay = "";
        var started = false;
        try {
          started = Voice.listen({change: function (state, message) { micSay = state === "listening" ? Model.LISTENING : typeof message === "string" ? message : ""; paintMic(); },
            heard: function (words) { if (dlg === null) return; var input = box(); if (input) input.value = words; text = words; ask(words); }});
        } catch (x) { started = false; }
        if (started !== true && micSay === "") micSay = Model.MIC_FAILED;
        paintMic();
      }
    }

    // ---- the header's button, the two keys, and what happens around the dialog -----------------------------------------------------------------------
    var onDocKey = function (e) { if (isToggleKey(e) && dlg === null) { if (typeof e.preventDefault === "function") e.preventDefault(); open(); } };
    var onButton = function () { open(); };
    var onAddress = function () { if (dlg !== null) close(false); };   // Back, or a link opened from elsewhere: the dialog does not stay over another page
    var onMark = function () { if (dlg === null) return; paintBusy(); refresh(); var input = box(); if (input && !input.disabled && step === null && typeof input.focus === "function") input.focus(); };
    var installed = false;
    function install() {
      if (installed) return;
      installed = true;
      var b = deps.button();
      if (b) b.addEventListener("click", onButton);
      doc.addEventListener("keydown", onDocKey);
      if (win && typeof win.addEventListener === "function") win.addEventListener("hashchange", onAddress);
      mark.subs.push(onMark);
    }
    function uninstall() {
      close(false);
      if (!installed) return;
      installed = false;
      var b = deps.button();
      if (b) b.removeEventListener("click", onButton);
      doc.removeEventListener("keydown", onDocKey);
      if (win && typeof win.removeEventListener === "function") win.removeEventListener("hashchange", onAddress);
      var i = mark.subs.indexOf(onMark); if (i >= 0) mark.subs.splice(i, 1);
    }

    return Object.freeze({open: open, close: function () { close(); }, toggle: toggle, isOpen: function () { return dlg !== null; }, ask: ask, install: install, uninstall: uninstall, asking: busy});
  }

  // The browser's one dialog, wired to the header's button once the page is there.
  function start() {
    var App = link("App"), Model = link("AskModel"), Format = link("Format"), Research = link("ResearchService"), Ask = link("AskService"), PanelPart = link("AskPanel");
    var button = document.getElementById("search"), panel = PanelPart ? PanelPart.shared() : null;
    if (!App || !Model || !Format || !Research || !Ask || !Addr || !panel || !button) return null;
    function hash() { return String(window.location.hash); }
    var p = create({doc: document, win: window, Model: Model, Format: Format, Research: Research, Ask: Ask, Panel: panel, Voice: link("Voice") || null, Dialog: link("ConfirmationDialog") || null,
      destinations: App.DESTINATIONS, account: function () { return App.accountFor(hash()); }, route: function () { return App.route(hash()); }, hash: hash,
      // a page opened from the Practice view stays in Practice (the shell's own rule for a link), unless the address names an account itself
      go: function (href) { var kept = App.carriedHash(href, App.addressAccount(hash())); window.location.hash = kept !== null ? kept : href; },
      setTimeout: function (f, ms) { return window.setTimeout(f, ms); }, clearTimeout: function (h) { window.clearTimeout(h); }, button: function () { return document.getElementById("search"); }});
    p.install();
    return p;
  }

  var own = null;
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { own = start(); });
    else own = start();
  }
  publish("Palette", Object.freeze({create: create, SEARCH_WAIT_MS: SEARCH_WAIT_MS, shared: function () { return own; }}));
})();
