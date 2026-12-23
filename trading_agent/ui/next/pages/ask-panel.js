// The answer panel (stage 9b, part 3, calls P6 to P8 and P10): where the engine's answer to a question is drawn, under the header, on whichever page is open. The model
// (ask-model.js) decides every word of the shell's own and every address; this file draws. Rules this file keeps:
//  - an answer is the engine's text, drawn escaped and exactly as given: its sentence, then its figures as label and value rows. Nothing is added up, rounded or reworded. A
//    tone only colours a value;
//  - every answer is headed "Live account" or "Practice account", in words, and the panel is removed the moment the account shown changes, so a practice figure is never read
//    under a Live header (and the other way round);
//  - one answer at a time, no history: a new one replaces the old one, and nothing is kept after a reload;
//  - the only request this file ever makes is one read of today's headlines, once, for an answer that names them. It sends nothing. A late answer of that read (the panel was
//    closed or replaced meanwhile) draws nothing;
//  - a headline opens its source in a new tab, and only when the model kept its address (a web address); a link to a page of this dashboard is a plain link the model built;
//  - "Read aloud" is drawn only when the browser has an on-device English voice (voice.js); nothing is read until it is pressed, and reading stops when the panel closes, the
//    account changes or the page changes;
//  - the panel says nothing about what a question costs.
// create(deps) is for tests. deps: {doc, win, slot() -> the element the panel is drawn in (a polite live region of the page), Model, Format, Ask (newsToday), Voice or null,
// account() -> the shell's account now, afterClose() -> where the focus goes when the panel is closed}.
//   waiting(context, text)        the question is out
//   show(view, text)              the model's view of an answer (and its question, or null)
//   fail(message, context, text)  the question got no answer, in the model's words
//   note(message)                 a line that is not an answer (the account changed before the answer came)
//   close()                       removes the panel
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

  function create(deps) {
    var Model = deps.Model, F = deps.Format, doc = deps.doc, win = deps.win, Voice = deps.Voice || null;
    var shown = null, seq = 0, lastHtml = null, wired = null, offVoices = null;   // shown: {kind, view, text, heading, replayNote, message, account, news}
    function esc(v) { return F.esc(typeof v === "string" ? v : ""); }
    function slot() { try { return deps.slot(); } catch (e) { return null; } }
    function account() { try { return deps.account(); } catch (e) { return null; } }
    function canRead() { try { return !!Voice && Voice.canRead() === true; } catch (e) { return false; } }
    function reading() { try { return !!Voice && Voice.reading() === true; } catch (e) { return false; } }
    function stopReading() { if (Voice) { try { Voice.stopReading(); } catch (e) { /* nothing was being read */ } } }

    // what "Read aloud" would read now: the engine's sentence; once the headlines are in, the engine's own spoken parts for them
    function texts() {
      if (shown === null || shown.kind !== "answer") return [];
      if (isObj(shown.news) && (shown.news.state === "ready" || shown.news.state === "none")) { var parts = Model.readAloud(shown.news); if (parts.length) return parts; }
      return Model.readAloud(shown.view);
    }

    // ---- drawing: fixed text and escaped values only -------------------------------------------------------------------------------------------
    function factsHtml(facts) {
      if (!facts.length) return "";
      return '<dl class="ask-facts">' + facts.map(function (f) {
        return '<div class="ask-fact"' + (f.long ? ' data-long="true"' : "") + "><dt>" + esc(f.label) + "</dt><dd" + (f.tone ? ' data-tone="' + (f.tone === "pos" ? "pos" : "neg") + '"' : "") + ">" + esc(f.value) + "</dd></div>";
      }).join("") + "</dl>";
    }
    function linksHtml(v) {
      var links = v.links.filter(function (l) { return isObj(l) && typeof l.href === "string" && l.href.charAt(0) === "#"; });
      if (!links.length) return "";
      return '<div class="ask-links">' + (v.linksLabel ? '<span class="ask-links-label">' + esc(v.linksLabel) + "</span>" : "") +
        links.map(function (l) { return '<a class="ask-link" href="' + esc(l.href) + '">' + esc(l.label) + "</a>"; }).join("") + "</div>";
    }
    function newsHtml(n) {
      if (n === null) return "";
      if (n === "loading") return '<p class="ask-note" data-news="loading">' + esc(Model.NEWS_LOADING) + "</p>";
      if (n.state === "error") return '<p class="ask-problem" data-news="error">' + esc(n.message) + "</p>";
      var items = n.items.map(function (it) {
        var meta = [it.symbol, it.name, it.source, it.time].filter(function (x) { return typeof x === "string" && x !== ""; }).map(esc).join(" · ");
        var title = it.href !== null ? '<a class="ask-headline" href="' + esc(it.href) + '" target="_blank" rel="noopener noreferrer">' + esc(it.title) + '<span class="ov-sr"> (' + esc(Model.NEWS_NEW_TAB) + ")</span></a>"
          : '<span class="ask-headline">' + esc(it.title) + "</span>";
        return '<li class="ask-item"><span class="ask-tag" data-tag="' + esc(it.tag) + '">' + esc(it.tag) + "</span>" + title + (meta ? '<span class="ask-meta">' + meta + "</span>" : "") + "</li>";
      }).join("");
      return '<div class="ask-news" data-news="' + esc(n.state) + '">' + (n.note ? '<p class="ask-note">' + esc(n.note) + "</p>" : "") + (items ? '<ul class="ask-items">' + items + "</ul>" : "") + "</div>";
    }
    function headHtml(heading) {
      var tools = "";
      if (shown.kind === "answer" && texts().length) {
        tools = canRead() ? '<button type="button" class="ask-btn" data-ask="read">' + esc(reading() ? Model.STOP_READING : Model.READ_ALOUD) + "</button>" : "";
      }
      return '<div class="ask-head"><h2 id="ask-title" class="ask-title">' + esc(Model.ANSWER_LABEL) + (heading ? ' <span class="ask-account">' + esc(heading) + "</span>" : "") + '</h2><div class="ask-tools">' + tools +
        '<button type="button" class="ask-btn" data-ask="close" aria-label="' + esc(Model.CLOSE_ANSWER) + '">' + esc(Model.CLOSE) + "</button></div></div>";
    }
    function html() {
      var s = shown, body = "";
      var asked = typeof s.text === "string" && s.text !== "" ? '<p class="ask-asked"><span class="ask-label">' + esc(Model.YOU_ASKED) + "</span> " + esc(s.text) + "</p>" : "";
      var replay = s.replayNote ? '<p class="ask-note ask-replay">' + esc(s.replayNote) + "</p>" : "";
      if (s.kind === "waiting") body = asked + replay + '<p class="ask-say" data-ask="waiting">' + esc(Model.ASKING) + "</p>";
      else if (s.kind === "error") body = asked + replay + '<p class="ask-problem">' + esc(s.message) + "</p>";
      else if (s.kind === "note") body = '<p class="ask-problem">' + esc(s.message) + "</p>";
      else {
        var v = s.view;
        body = asked + replay + '<p class="ask-say">' + esc(v.say) + "</p>" + factsHtml(v.facts) + v.notes.map(function (n) { return '<p class="ask-note">' + esc(n) + "</p>"; }).join("") + linksHtml(v) + newsHtml(s.news) +
          (texts().length && !canRead() ? '<p class="ask-note" data-ask="no-voice">' + esc(Model.NO_VOICE) + "</p>" : "");
      }
      return '<section class="ask-panel glass" aria-labelledby="ask-title" tabindex="-1" data-state="' + s.kind + '"' + (s.account === "practice" ? ' data-account="practice"' : s.account === "live" ? ' data-account="live"' : "") + ">" +
        headHtml(s.heading) + '<div class="ask-body">' + body + "</div></section>";
    }
    function paint() {
      var el = slot();
      if (!el) return;
      var next = shown === null ? "" : html();
      if (next === lastHtml) return;
      // the focus is kept on the button it was on when the panel is drawn again (the reading started or stopped, the headlines arrived)
      // (and when it was on a link of the panel, on the panel itself: the focus is never dropped to the top of the page by a redraw)
      var active = doc ? doc.activeElement : null, inside = !!active && typeof active.getAttribute === "function" && el.contains(active), key = inside ? active.getAttribute("data-ask") : null;
      lastHtml = next; el.innerHTML = next;
      if (inside && shown !== null) { var again = (key !== null ? el.querySelector('[data-ask="' + key + '"]') : null) || el.querySelector("section"); if (again && typeof again.focus === "function") again.focus(); }
    }

    // ---- the one read: today's headlines, once per answer that names them ----------------------------------------------------------------------
    function readNews(mine, what) {
      var p;
      try { p = Promise.resolve(deps.Ask.newsToday(what.scope, what.ticker === null ? undefined : what.ticker)); } catch (e) { p = Promise.reject(e); }
      p.then(function (a) { return Model.news(a); }, function (e) { return Model.newsFailure(e); }).then(function (n) {
        if (mine !== seq || shown === null || shown.kind !== "answer") return;   // closed or replaced meanwhile: nothing is drawn
        shown.news = n; paint();
      });
    }

    // ---- the panel's own controls -----------------------------------------------------------------------------------------------------------------
    function onClick(e) {
      var t = e && e.target && typeof e.target.closest === "function" ? e.target.closest("button[data-ask]") : null, act = t ? t.getAttribute("data-ask") : null;
      if (act === "close") { close(true); return; }
      if (act !== "read" || !Voice || shown === null) return;
      if (reading()) { stopReading(); paint(); return; }
      var mine = seq;
      try { Voice.read(texts(), function () { if (mine === seq) paint(); }); } catch (x) { /* the browser refused: the panel stays text only */ }
      paint();
    }
    function onKey(e) {
      if (!e || e.key !== "Escape" || shown === null) return;
      if (typeof e.preventDefault === "function") e.preventDefault();
      if (typeof e.stopPropagation === "function") e.stopPropagation();
      close(true);
    }   // (the listener is on the panel's own slot: the focus is inside it)
    // The account shown changed (the switch, a link, Back): the panel goes, whatever it held. Any other page change only stops the reading.
    function onAddress() {
      if (shown === null) return;
      stopReading();
      if (shown.account !== null && account() !== shown.account) close(false); else paint();
    }
    function wire() {
      var el = slot();
      if (wired !== null || !el) return;
      wired = el;
      el.addEventListener("click", onClick);
      el.addEventListener("keydown", onKey);
      if (win && typeof win.addEventListener === "function") win.addEventListener("hashchange", onAddress);
      if (Voice && typeof Voice.onVoices === "function") { try { offVoices = Voice.onVoices(function () { if (shown !== null) paint(); }); } catch (e) { offVoices = null; } }   // the browser's voices often arrive after the page
    }
    // A new line or answer: drawn, and brought into view where the window is narrow and the header has scrolled away (never on a mere redraw).
    function put(next) {
      seq += 1; stopReading(); shown = next; wire(); paint();
      var el = slot(), panel = el ? el.querySelector("section") : null;
      if (panel && typeof panel.scrollIntoView === "function") { try { panel.scrollIntoView({block: "nearest"}); } catch (e) { /* an old browser: the panel is still there */ } }
      return seq;
    }

    function waiting(ctx, text) { var c = isObj(ctx) ? ctx : {}; put({kind: "waiting", text: text, heading: c.heading, replayNote: c.replayNote, account: account()}); }
    function fail(message, ctx, text) { var c = isObj(ctx) ? ctx : {}; put({kind: "error", message: message, text: text, heading: c.heading, replayNote: c.replayNote, account: account()}); }
    function note(message) { put({kind: "note", message: message, heading: null, account: null}); }
    function show(view, text) {
      if (!isObj(view) || view.state !== "answer") { fail(isObj(view) && typeof view.message === "string" ? view.message : Model.ERROR_TEXT, null, text); return; }
      var wants = isObj(view.news) ? view.news : null;
      var mine = put({kind: "answer", view: view, text: text, heading: view.heading, replayNote: view.replayNote, account: account(), news: wants ? "loading" : null});
      if (wants) readNews(mine, wants);
    }
    function close(byPerson) {
      if (shown === null) return;
      seq += 1; stopReading(); shown = null; paint();
      if (byPerson === true && typeof deps.afterClose === "function") { try { deps.afterClose(); } catch (e) { /* nowhere to put the focus */ } }
    }
    function unwire() {
      close(false);
      if (wired) { wired.removeEventListener("click", onClick); wired.removeEventListener("keydown", onKey); }
      if (win && typeof win.removeEventListener === "function") win.removeEventListener("hashchange", onAddress);
      if (typeof offVoices === "function") offVoices();
      wired = null; offVoices = null;
    }

    return Object.freeze({waiting: waiting, show: show, fail: fail, note: note, close: function () { close(false); }, open: function () { return shown !== null; }, unwire: unwire});
  }

  var own = null;
  // The browser's one panel: made the first time it is asked for, in the slot the page holds for it (the element with the id "answer").
  function shared() {
    if (own !== null || typeof window === "undefined" || typeof document === "undefined") return own;
    var App = link("App"), Model = link("AskModel"), Format = link("Format"), Ask = link("AskService");
    if (!App || !Model || !Format || !Ask) return null;
    own = create({doc: document, win: window, slot: function () { return document.getElementById("answer"); }, Model: Model, Format: Format, Ask: Ask, Voice: link("Voice") || null,
      account: function () { return App.accountFor(String(window.location.hash)); },
      afterClose: function () { var b = document.getElementById("search"); if (b) b.focus(); }});
    return own;
  }

  publish("AskPanel", Object.freeze({create: create, shared: shared}));
})();
