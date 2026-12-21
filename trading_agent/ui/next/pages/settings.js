// The Settings page (stage 9, part C), shown as the second tab of System health: ten cards, each with its own Save. This file keeps the page's life (its reads, the cards' places, the address
// card=<id>) and the one guarded send that every card's Save follows; settings-orders.js draws the Order mode, Enable real orders and Budget cards, settings-safeguards.js the Safeguards card,
// settings-general.js the Alerts and Telegram, Watch list and sources, Daily emails and Appearance cards, settings-tools.js the Tools and Read-only cards; settings-model.js words everything. Rules this file keeps:
//  - a press asks nothing of the engine's words: it reads the shell's state and the approvals again, builds the card again, and only if the card still says what the person saw does it go on;
//  - a word is asked only in a confirmation whose box starts empty; the page tells the service a word was typed only when that confirmation answered yes, and sends it nowhere else;
//  - exactly one request for one confirmed press; a press while a request is out sends nothing; nothing is sent again, whatever the answer; an answer that did not arrive says so and reads again;
//  - the free email preview is the one request that is not a save: it has its own mark (one preview at a time, whoever asks), holds no save back and is held by none, and changes nothing;
//  - a typed secret is read from its box when a press is made, compared in memory only (never put in a text that is shown or kept), and its box is emptied after any answer;
//  - a request that is out is marked outside the page (the page is made again each time Settings is shown): a page made meanwhile keeps that card's controls off, says why, and hears the end of the request;
//    an answer that comes to a page that was left is still said (once, by a toast) and never sent again; the mark ends with the request, whatever happens to the page, and a throw clears the controls;
//  - if what the confirmation showed is no longer true when it is answered (the mode, the stop, real orders, conflicting lines), nothing is sent and the card says why in the engine's words;
//  - the kill switch is the shell's: Stop is inside every confirmation, and nothing here can release it;
//  - every engine text is set with textContent; the markup this file writes is fixed text only;
//  - the pre-market check is run by the same guarded send (one confirmation, one request); after that one request the page reads the check's result (GET only) at once and again every 3 seconds only while the
//    engine says it is running; one read at a time (a second page, a tab that comes back, or a press joins the read that is out), none while the tab is hidden (one on coming back), none after the page is left,
//    and an answer that lands after the page was left paints nothing and sets no timer; a failed read stops the poll and says so, and is read again only when the person presses Read the result again;
//  - nothing is kept: no storage, no address change, nothing typed after its confirmation closed.
// create(deps) is for tests; the page is made for the browser by make(), which System health calls when its Settings tab is shown. deps:
//   Settings (the sending service), Model (settings-model.js), Loader, now(), shellView() the shell's view of the stop, onShellView(fn) -> off, readState(opts) the shell's read of the state,
//   readApprovals() the approvals read (System health's GET-only reader: this page is handed no function that sends an approvals action), hash() the address, ask(options) a confirmation (resolves true only when confirmed), cancelAsk(), toast(text, tone),
//   readIntegration() the pre-market result read (System health's GET-only reader), after(fn, ms) -> cancel (one timer), hidden() whether the tab is hidden, onVisibility(fn) -> off (the tab being hidden or shown).
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's own objects: it finds the scripts this file uses, builds deps, and makes the page.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function browserDeps(w, d, parts) {
    var App = parts.App;
    return Object.freeze({
      Settings: parts.Settings, Model: parts.Model, Loader: parts.Loader,
      now: function () { return Date.now(); },
      readState: function (opts) { return App.stateData(opts); },
      readApprovals: function () { return parts.Health.approvals(); },
      readIntegration: function () { return parts.Health.integration(); },
      after: function (f, ms) { var h = w.setTimeout(f, ms); return function () { w.clearTimeout(h); }; },
      hidden: function () { return d.hidden === true; },
      onVisibility: function (f) { d.addEventListener("visibilitychange", f, false); return function () { d.removeEventListener("visibilitychange", f, false); }; },
      shellView: function () { return App.shellView(); },
      onShellView: function (fn) { return App.onShellView(fn); },
      hash: function () { var u = String(d.URL), at = u.indexOf("#"); return at < 0 ? "" : u.slice(at); },
      ask: function (options) { return parts.Dialog.open(options); },
      cancelAsk: function () { parts.Dialog.cancelOpen(); },
      toast: function (text, tone) { parts.Toast.show(text, tone); }
    });
  }
  var NEEDED = ["App", "SettingsService", "SettingsModel", "Loader", "HealthService", "ConfirmationDialog", "Toast"];
  function make() {
    if (typeof window === "undefined" || !window.IDEV || !NEEDED.every(function (n) { return !!window.IDEV[n]; })) return;
    return create(browserDeps(window, document, {Settings: window.IDEV.SettingsService, Model: window.IDEV.SettingsModel, Loader: window.IDEV.Loader, Health: window.IDEV.HealthService,
      Dialog: window.IDEV.ConfirmationDialog, Toast: window.IDEV.Toast, App: window.IDEV.App}));
  }
  function publish(api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.SettingsPage = api; } }
  //#endregion registration
  var Orders = link("SettingsOrders", "./settings-orders.js"), Safe = link("SettingsSafeguards", "./settings-safeguards.js"), Gen = link("SettingsGeneral", "./settings-general.js"), Tools = link("SettingsTools", "./settings-tools.js");
  var Sec = link("Section", "../components/section.js"), Addr = link("Address", "../state/address.js");

  var SECTIONS = ["st-order", "st-enable", "st-budget", "st-safeguards", Gen.ALERTS, Gen.WATCH, Gen.EMAILS, Tools.TOOLS, Gen.LOOK, Tools.READONLY];
  var POLL_MS = 3000;   // how often the result of a running check is read
  function toastTone(t) { return t === "profit" || t === "loss" || t === "warning" ? t : "info"; }

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  // what a change that cannot be sent answers: a failure of the same shape as the engine's, so the page words it the same way (nothing was sent)
  function refused() { return new Promise(function (resolve, fail) { fail({status: 0, message: "That change cannot be sent.", needsWord: null, notSent: true}); }); }

  // ---- the request that is out: kept outside every page, because a page is made again each time Settings is shown ----------------------------------------------------------
  // out(service) -> {list: [{card, mark}], preview: mark | null}: one mark per card that has a request out (order, enable, budget, safeguards, alerts, watch, emails, checks, run, forget; the Budget card has ONE for all four of its
  // presses: both Saves and both cancels write the one budget file, so one of them out keeps all four off) from the moment its request goes out until its answer (or failure) is in. A page made while a mark
  // is up keeps that card's controls off, says why, and is told when the request settles. The mark holds nothing of the request but who wants to hear of its end (a list of functions); the marks are kept per
  // sending service. The preview has its own mark (it saves nothing, so it neither holds a save back nor is held by one). The read of the pre-market result is shared the same way (integ: one read out for every
  // page; a page that wants one while it is out hears the same answer), so two pages never have two reads out at once.
  var MARKS = typeof WeakMap === "function" ? new WeakMap() : null, MARKS_FALLBACK = {list: [], preview: null, integ: {reading: false, hearers: []}};
  function out(service) {
    var key = service !== null && (typeof service === "object" || typeof service === "function") ? service : MARKS_FALLBACK;
    if (MARKS === null) return MARKS_FALLBACK;
    var m = MARKS.get(key);
    if (m === undefined) { m = {list: [], preview: null, integ: {reading: false, hearers: []}}; MARKS.set(key, m); }
    return m;
  }
  function markOf(o, card) { var e = o.list.filter(function (x) { return x.card === card; }).pop(); return e === undefined ? null : e.mark; }
  function setMark(o, card, m) { o.list = o.list.filter(function (x) { return x.card !== card; }); if (m !== null) o.list.push({card: card, mark: m}); }
  var WAITING = "A change is still being sent. Wait for the answer.";
  var WAITING_OTHER = "Another change is still being sent. Wait for the answer.";
  var FINISH_FIRST = "Finish the open confirmation first.";   // a confirmation is open and no request is out
  var CHECKING_OTHER = "Another change is being checked. Wait a moment.";   // a press is reading the engine, before its confirmation or its request
  var UNSHOWN = "The answer could not be shown. The change may have been sent: reload the page to see what the engine says.";
  var UNCHECKED = "Nothing was sent: the page could not check the change. Reload the page.";
  var SECRETS_CLEARED = "What you typed in the secret boxes was cleared. Type it again if you still want it saved.";
  var TYPED_CHANGED = "Nothing was sent: what you typed changed while you were asked. Check it, then press Save again.";
  var PREVIEW_WAIT = "A preview is still being built. Wait for the answer.";
  var PREVIEW_UNSHOWN = "The preview could not be shown. Nothing is saved by a preview.";
  function mine(list, name) { return list.filter(function (n) { return n !== name; }); }

  function create(deps) {
    var Model = deps.Model, Settings = deps.Settings;
    var alive = false, root = null, loader = null, readGen = 0, flowGen = 0, asking = false, asked = null, offShell = null, listeners = [];
    var st = {state: null, approvals: null}, errors = {state: null, approvals: null}, msgs = {order: null, enable: null, budget: null, safeguards: null, alerts: null, watch: null, emails: null, checks: null, run: null, forget: null}, picked = null, picks = [], pickDropped = false, busy = null;
    var integ = {answer: null, error: null, reading: false, again: false}, integGen = 0, timer = null, offVis = null, wantPoll = false, paused = false;   // the pre-market result: the last answer (or why it was not read), the poll's timer and the tab's state
    var touched = [], swPicks = [], removes = [], pv = {message: null, subject: "", text: ""};   // the general cards' own drafts: boxes typed in, switches picked, secrets to remove; and the last preview shown

    // the card whose request is out: this page's own, or one a page made earlier sent and has not heard the end of (null when none)
    function outCard() { var first = out(deps.Settings).list.slice(0, 1).pop(); return first === undefined ? null : first.card; }
    function busyNow() { return busy !== null ? busy : outCard(); }
    // what each card says: its own last words, or (while a request of another card is out) that another change is being sent, whichever page sent it
    function said() {
      // "being sent" is said only while a request mark is up (this page's or another page's); an open confirmation says to finish it; a press that is still reading the engine says it is being checked
      var w = busyNow(), other = {text: outCard() !== null ? WAITING_OTHER : asking ? FINISH_FIRST : CHECKING_OTHER, tone: "warning"};
      return {order: w !== null && w !== "order" ? other : msgs.order, enable: w !== null && w !== "enable" ? other : msgs.enable, budget: w !== null && w !== "budget" ? other : msgs.budget, safeguards: w !== null && w !== "safeguards" ? other : msgs.safeguards,
        alerts: w !== null && w !== "alerts" ? other : msgs.alerts, watch: w !== null && w !== "watch" ? other : msgs.watch, emails: w !== null && w !== "emails" ? other : msgs.emails,
        checks: w !== null && w !== "checks" ? other : msgs.checks, run: w !== null && w !== "run" ? other : msgs.run, forget: w !== null && w !== "forget" ? other : msgs.forget};
    }
    // A pick belongs to the saved position it was made on: when the engine's row for it says another position now (or the row is gone), the pick is dropped and never comes back, so a pick can never turn
    // into a change the person did not choose in the state they were shown.
    function keptPicks() {
      var rows = isObj(st.state) && isObj(st.state.settings) && Array.isArray(st.state.settings.safeguards_persisted) ? st.state.settings.safeguards_persisted.filter(isObj) : [];
      var kept = picks.filter(function (p) { return rows.some(function (r) { return r.env === p.env && (r.on === true ? true : r.on === false ? false : null) === p.was; }); });
      if (kept.length < picks.length) pickDropped = true;   // one plain line on the card says so, until the next pick or save of that card
      picks = kept;
      return picks;
    }
    // A switch pick belongs to the saved position it was made on (the same rule as a safeguard's), and a removal to a secret that is still saved: when the engine's answer says otherwise the pick is dropped
    function keptSwitches() {
      swPicks = swPicks.filter(function (p) { return isObj(st.state) && Gen.savedSwitch(st.state, p.key) === p.was; });
      return swPicks;
    }
    function keptRemoves() {
      removes = removes.filter(function (n) { return isObj(st.state) && Gen.savedSecret(st.state, n); });
      return removes;
    }
    function previewCtx() { return {busy: out(deps.Settings).preview !== null, message: pv.message, subject: pv.subject, text: pv.text}; }
    function ctx() {
      return {state: st.state, approvals: st.approvals, stopView: deps.shellView(), picked: picked, picks: keptPicks(), pickDropped: pickDropped, typed: root === null ? {} : Orders.typedOf(root), busy: busyNow(), msgs: said(), errors: errors, now: deps.now(),
        gen: {fields: Gen.fieldsOf(root), touched: touched, picks: keptSwitches(), removes: keptRemoves()}, pv: previewCtx(), integ: {answer: integ.answer, error: integ.error, reading: integ.reading}};
    }
    function paint() {
      if (!alive || root === null) return;
      var c = ctx();
      Orders.paintOrder(root, c);
      Orders.paintEnable(root, c);
      Orders.paintBudget(root, c);
      Safe.paint(root, c);
      var looked = Gen.index(root);   // one look at the page for the two files that find their elements by role
      Gen.paint(root, c, looked);
      Tools.paint(root, c, looked);
    }
    function setMsg(card, m) {
      if (card === "order") msgs.order = m; else if (card === "enable") msgs.enable = m; else if (card === "budget") msgs.budget = m; else if (card === "safeguards") msgs.safeguards = m;
      else if (card === "alerts") msgs.alerts = m; else if (card === "watch") msgs.watch = m; else if (card === "emails") msgs.emails = m;
      else if (card === "checks") msgs.checks = m; else if (card === "run") msgs.run = m; else if (card === "forget") msgs.forget = m;
    }
    function say(card, text, tone) {
      setMsg(card, text === null ? null : {text: text, tone: tone});
      if (text !== null) { try { deps.toast(text, toastTone(tone)); } catch (e) { /* a toast never stops the page */ } }
    }

    // ---- the reads: the shell's state and the approvals, always read again (never a kept copy) ------------------------------------------------------------------------
    // true when both came; a read that failed leaves nothing of its card on screen but its reason and "Try again" (a failed read is never read again by the page itself)
    function readBoth() {
      var g = ++readGen;
      return loader.load({state: function () { return deps.readState({fresh: true}); }, approvals: function () { return deps.readApprovals(); }}).then(function (res) {
        if (!alive || g !== readGen || res === null) return null;
        st.state = res.state.ok === true && isObj(res.state.data) ? res.state.data : null;
        errors.state = st.state !== null ? null : (res.state.ok === true ? "The engine's answer could not be read." : res.state.message);
        st.approvals = res.approvals.ok === true && isObj(res.approvals.data) ? res.approvals.data : null;
        errors.approvals = st.approvals !== null ? null : (res.approvals.ok === true ? "The engine's answer could not be read." : res.approvals.message);
        return {state: st.state !== null, approvals: st.approvals !== null};
      });
    }

    // ---- the guarded send: every card's Save follows it ---------------------------------------------------------------------------------------------------------------
    // job = {card, needs: {approvals: true, state: true} (the reads it cannot go on without), build(ctx) -> {can, why, sig, needsState, ask: options | null, asks: [{key, options}] (instead of ask: several, asked one after the other),
    // send(typed, said) -> promise}}; needsState is true for a press that adds risk (a raise, Enable, automatic trading): it is not sent unless the state was read afresh, whatever the shell says; the safer presses
    // (lowering, cancelling, Back to the practice run, Recommendations only) are never held back by it. said lists the confirmations that were answered yes, each {key, typed}.
    // "ok", "state" (a raise needs the state and it was not read), "read" (the approvals were not read), or null (the page was left or another read came)
    function fresh(job, needsState) {
      return readBoth().then(function (got) {
        if (got === null) return null;
        if ((job.needs.approvals === true && got.approvals !== true) || (job.needs.state === true && got.state !== true)) return "read";
        return needsState === true && got.state !== true ? "state" : "ok";
      });
    }
    function stop(job, text, tone) { busy = null; say(job.card, text, tone || "warning"); paint(); focusBack(job); }
    // a confirmation that closes leaves the focus on the page's body (its starter may be off while the request is out): once the card is drawn again, the focus goes to the starter if it is usable, else to the card's heading
    function focusBack(job) {
      if (asked !== job) return;
      asked = null;
      if (!alive || root === null) return;
      try {
        var starter = root.querySelector(job.starter);
        if (starter !== null && starter.disabled !== true && !starter.hasAttribute("hidden")) { starter.focus(); return; }
        var head = root.querySelector('[data-section="' + job.section + '"] h2');
        if (head !== null) { head.setAttribute("tabindex", "-1"); head.focus(); }
      } catch (e) { /* focus is a courtesy; nothing depends on it */ }
    }
    // something threw (a build, a paint, the answer's words): the controls are not left off for good, the card says so, and nothing is sent because of it
    function broke(job, sentAlready) {
      busy = null;
      try { say(job.card, sentAlready ? UNSHOWN : UNCHECKED, "warning"); } catch (e) { /* said as far as it can be */ }
      try { paint(); } catch (e) { /* the card keeps what it showed; the message is in place for the next drawing */ }
      focusBack(job);
    }
    // a general card's answer is in: what was typed as a secret does not stay in its box, whatever the answer was
    function afterAnswer(job) { try { if (job.general === true && root !== null) Gen.clearSecrets(root); } catch (e) { /* it is tried again on the other way out of the answer */ } }
    // what was typed, picked or marked for removal on a card is dropped once the engine may have saved it (the card then shows what the engine says): the boxes follow the saved values again
    function resetCard(card) {
      touched = touched.filter(function (n) { return Gen.cardOfField(n) !== card; });
      swPicks = swPicks.filter(function (p) { return Gen.cardOfSwitch(p.key) !== card; });
      if (card === "alerts") removes = [];
    }
    // a refusal made before anything was sent (the dialog was cancelled, or the engine's settings or what was typed changed): a secret typed in a box does not stay there, and the card says so
    function forget(job, text) {
      if (job.general !== true || root === null) return text;
      var had = true;
      try { had = Gen.hasTypedSecret(root); } catch (e) { /* if that cannot be told, the words say it was cleared */ }
      try { Gen.clearSecrets(root); } catch (e) { /* the boxes are emptied again after any answer */ }
      touched = touched.filter(function (n) { return Gen.secretNames().indexOf(n) < 0; });
      return had ? text + " " + SECRETS_CLEARED : text;
    }
    function changed(job, a) { return a.can !== true ? "Nothing was sent: " + a.why : "Nothing was sent: the engine's settings changed while you looked. The card shows what the engine says now; press it again if you still want this."; }
    function tell(text, tone) { try { deps.toast(text, toastTone(tone)); } catch (e) { /* a toast never stops the page */ } }
    function guarded(job) {
      if (!alive) return;
      if (busyNow() !== null) {   // a request is out (this page's, or one a page shown earlier sent): nothing is started, and the card says why
        if (busy === null && outCard() === job.card) { setMsg(job.card, {text: WAITING, tone: "warning"}); paint(); }
        return;
      }
      var flow = {sent: false}, g, shown;
      try {
        shown = job.build(ctx());
        if (shown.can !== true) { say(job.card, "Nothing was sent: " + shown.why, "warning"); paint(); return; }
        g = ++flowGen;
        busy = job.card; say(job.card, null); paint();
      } catch (e) { broke(job, false); return; }
      function live() { return alive && g === flowGen; }
      fresh(job, shown.needsState).then(function (ok) {
        if (!live()) return null;
        if (ok !== "ok") { stop(job, forget(job, ok === "state" ? "Nothing was sent: " + Orders.STATE_OFF : "Nothing was sent: the engine could not be read just now. Use Try again on the card."), "warning"); return null; }
        var a = job.build(ctx());
        if (a.can !== true || a.sig !== shown.sig) { stop(job, forget(job, changed(job, a))); return null; }
        if (a.hold !== shown.hold) { stop(job, forget(job, TYPED_CHANGED)); return null; }
        var entries = a.asks !== undefined ? a.asks : a.ask === null ? [] : [{key: "one", options: a.ask}];
        if (entries.length === 0) return sendIt(job, a, false, g, []);
        asking = true; paint();
        return askAll(entries).then(function (said) {
          asking = false; asked = job;
          if (!live()) return null;
          if (said === null) { stop(job, forget(job, "Nothing was sent."), "none"); return null; }
          paint();   // (the confirmation is closed: the other cards no longer say to finish it)
          return fresh(job, a.needsState).then(function (ok2) {
            if (!live()) return null;
            if (ok2 !== "ok") { stop(job, forget(job, ok2 === "state" ? "Nothing was sent: " + Orders.STATE_OFF : "Nothing was sent: the engine could not be read after the confirmation. Use Try again on the card."), "warning"); return null; }
            var b = job.build(ctx());
            if (b.can !== true || b.sig !== a.sig) { stop(job, forget(job, changed(job, b))); return null; }
            if (b.hold !== a.hold) { stop(job, forget(job, TYPED_CHANGED)); return null; }
            return sendIt(job, b, said.some(function (x) { return x.typed === true; }), g, said);   // a word was typed only if a confirmation had one and answered yes
          });
        });
      }).then(null, function () { asking = false; if (live()) broke(job, false); });   // a throw before the request went out: nothing was sent
    }
    // the confirmations of one press, one after the other: the answers of those that were answered yes ({key, typed: whether it had a word}), or null as soon as one is not (a dialog that throws counts as no)
    function askAll(entries) {
      var said = [];
      function next(left) {
        if (left.length === 0) return Promise.resolve(said);
        var e = left.shift();
        return Promise.resolve().then(function () { return deps.ask(e.options); }).then(function (yes) { return yes === true; }, function () { return false; }).then(function (yes) {
          if (!yes) return null;
          said.push({key: e.key, typed: e.options.typed !== null && e.options.typed !== undefined});
          return next(left);
        });
      }
      return next(entries.slice());
    }
    // The request goes out here, and only here. Its mark is up from now until its answer (or failure) is in, whether or not this page is still shown; a page made meanwhile sees the mark.
    // Whatever happens afterwards (even a throw while the answer is worded or drawn) ends the mark and never sends again; an answer that comes to a page that was left is still said, once.
    function sendIt(job, b, typed, g, said) {
      var marks = out(deps.Settings), card = job.card, mark = {listeners: []}, over = false, p;
      if (marks.list.length > 0) { stop(job, forget(job, "Nothing was sent: another change is still being sent. Wait for its answer."), "warning"); return null; }   // (a typed secret is not left in its box on this way out either)   // one request at a time, whoever asks
      setMark(marks, card, mark);
      try { paint(); } catch (e) { /* the other cards say a change is being sent; if that cannot be drawn now it is drawn with the answer */ }
      function release(res) {
        if (over) return;
        over = true;
        if (markOf(marks, card) === mark) setMark(marks, card, null);
        mark.listeners.slice().forEach(function (f) { try { f(res); } catch (e) { /* one page's drawing never stops another's */ } });
      }
      try { p = b.send(typed, said); } catch (e) { p = refused(); }
      // a cancel that went through says what it did (not "the new limit applies"); an answer of any other tone is the engine's own words
      // (only when the engine itself says the new limit applied: any other 200 answer is worded as what it is)
      function cancelWords(res, answer) { return b.okText !== undefined && res.tone === "profit" && isObj(answer) && answer.applied === true ? {tone: res.tone, text: b.okText, reread: res.reread, askWord: res.askWord} : res; }
      // a request that resolved is an answer the engine gave; one that rejected is a failure, and only that kind can be a refusal made before anything was sent: the two never share a path
      var resolved = false, failure = null;
      return Promise.resolve(p).then(function (answer) { resolved = true; return cancelWords(Model.outcome(answer, deps.now(), true, job.kind), answer); }, function (f) { failure = f; return Model.outcome(f, deps.now(), false, job.kind); }).then(function (res) {
        afterAnswer(job);   // first, so that nothing after it (the words, the drawing) can leave a secret in its box
        release(res);
        if (!alive || g !== flowGen) { tell(res.text, res.tone); return null; }
        busy = null;
        if (res.tone === "profit") picked = null;
        if (job.card === "safeguards") pickDropped = false;   // a save of this card answers, so the line about a dropped pick goes
        if (job.clearPicks === true && res.reread === true) picks = [];   // what was picked is not kept once the engine may have saved it, or said it is not what the page showed: a new press asks again
        if (job.box !== undefined && res.reread === true && root !== null) Orders.clearBox(root, job.box);   // a limit that went out is not kept in its box (an answer that says the change is not known, or an engine that changed, empties it too); a plain refusal keeps the text to correct
        say(job.card, res.text, res.tone);
        paint();
        // what a press that started something may have started is looked at once (a read, never a request); a refusal made before anything was sent, or one the engine made (a 4xx), started nothing
        if (job.after !== undefined && (resolved || (failure !== null && failure.notSent !== true && !(failure.status >= 400 && failure.status < 500)))) job.after();
        if (res.reread === true) return readBoth().then(function () { if (job.general === true) resetCard(job.card); paint(); focusBack(job); });   // what the engine now says; nothing is sent again
        focusBack(job);
        return null;
      }).then(null, function () {
        release(null);
        afterAnswer(job);
        if (alive && g === flowGen) broke(job, true); else tell(UNSHOWN, "warning");
      });
    }

    // the Save of Alerts and Telegram, Watch list and sources, Daily emails: its own keys only, the word for real orders in the existing confirmation when the saved file is armed, nothing else asked
    function generalJob(card, section) {
      return {card: card, section: section, starter: '[data-action="' + card + '-save"]', general: true, needs: {state: true}, build: function (c) {
        var gm = Gen.model(card, c), ok = gm.available === true && gm.can === true;
        return {can: ok, needsState: false, why: gm.why, sig: gm.sig, hold: gm.hold, asks: ok ? Gen.asks(card, gm, c) : [],
          send: function (typed, said) {
            var real = said.some(function (x) { return x.key === "real" && x.typed === true; });
            if (gm.needsReal && !real) return refused();   // the word the engine needs was not typed in its confirmation: nothing is sent
            return Settings.save(card, gm.changes, real ? {real: true} : undefined);
          }};
      }};
    }
    var JOBS = {
      order: {card: "order", section: Orders.ORDER, starter: '[data-action="order-save"]', needs: {approvals: false}, build: function (c) {
        var om = Orders.orderModel(c);
        return {can: om.canSave === true && om.changed === true, needsState: om.picked === "auto", why: om.disabled.auto !== null ? om.disabled.auto : (om.note !== "" ? om.note : "that change is not possible now."), sig: Orders.orderSig(om),
          ask: om.canSave === true ? Orders.orderAsk(om, c.stopView) : null, send: function (typed) { return Settings.save("order", om.changes, typed ? {real: true} : undefined); }};
      }},
      enable: {card: "enable", section: Orders.ENABLE, starter: '[data-action="enable"]', needs: {approvals: true}, build: function (c) {
        var ec = Orders.enableModel(c);
        return {can: ec.canEnable === true, needsState: true, why: ec.why !== "" ? ec.why : "real orders cannot be enabled now.", sig: Orders.enableSig(ec, c), ask: Orders.enableAsk(ec, c),
          send: function (typed) { return typed ? Settings.enable({typed: true}) : refused(); }};
      }},
      budget: {card: "budget", section: Orders.BUDGET, starter: '[data-action="budget-save"]', box: "budget", needs: {approvals: true}, build: function (c) {
        var bm = Orders.budgetModel(c), ck = bm.budgetCheck, ok = bm.available === true && ck.ok === true;
        return {can: ok, needsState: ck.raise === true, why: ck.message !== "" ? ck.message : bm.available === true ? "enter the new budget first." : bm.why, sig: Orders.budgetSig(bm, c, ["budget", ck], ck.raise === true), ask: ok ? Orders.budgetAsk(bm, c) : null,
          send: function (typed) { return ck.raise !== true ? Settings.budget(ck.amount) : typed ? Settings.budget(ck.amount, {raise: true}) : refused(); }};   // a raise goes only with the word typed in the confirmation
      }},
      maxorder: {card: "budget", section: Orders.BUDGET, starter: '[data-action="max-save"]', box: "pct", needs: {approvals: true}, build: function (c) {
        var bm = Orders.budgetModel(c), ck = bm.pctCheck, ok = bm.available === true && ck.ok === true;
        return {can: ok, needsState: ck.raise === true, why: ck.message !== "" ? ck.message : bm.available === true ? "enter the new per-order limit first." : bm.why, sig: Orders.budgetSig(bm, c, ["pct", ck], ck.raise === true), ask: ok ? Orders.maxAsk(bm, c) : null,
          send: function (typed) { return ck.raise !== true ? Settings.maxOrder(ck.pct) : typed ? Settings.maxOrder(ck.pct, {raise: true}) : refused(); }};
      }},
      budgetCancel: {card: "budget", section: Orders.BUDGET, starter: '[data-action="budget-cancel"]', needs: {approvals: true}, build: function (c) {
        var bm = Orders.budgetModel(c), ok = bm.available === true && bm.cancelRaise === true && bm.cancelAmount !== null;
        return {can: ok, needsState: false, why: "there is no waiting raise of the budget.", sig: Orders.budgetSig(bm, c, ["cancel-budget", bm.cancelAmount]), ask: ok ? Orders.cancelBudgetAsk(bm) : null, okText: "The waiting raise is cancelled. The limit stays " + bm.budget + ".", send: function () { return Settings.budget(bm.cancelAmount); }};
      }},
      maxCancel: {card: "budget", section: Orders.BUDGET, starter: '[data-action="max-cancel"]', needs: {approvals: true}, build: function (c) {
        var bm = Orders.budgetModel(c), ok = bm.available === true && bm.cancelMaxOrderRaise === true && bm.cancelPct !== null;
        return {can: ok, needsState: false, why: "there is no waiting raise of the per-order limit.", sig: Orders.budgetSig(bm, c, ["cancel-max", bm.cancelPct]), ask: ok ? Orders.cancelMaxAsk(bm) : null, okText: "The waiting raise is cancelled. The limit stays " + bm.pct + ".", send: function () { return Settings.maxOrder(bm.cancelPct); }};
      }},
      safeguards: {card: "safeguards", section: Safe.SAFE, starter: '[data-action="safeguards-save"]', clearPicks: true, needs: {state: true}, build: function (c) {
        var sm = Safe.model(c), ok = sm.available === true && sm.canSave === true;
        return {can: ok, needsState: sm.needsOff === true, why: sm.why !== "" ? sm.why : "no safeguard is changed.", sig: Safe.sig(sm, c), asks: ok ? Safe.asks(sm, c) : [],
          send: function (typed, said) {
            var off = said.some(function (x) { return x.key === "off" && x.typed === true; }), real = said.some(function (x) { return x.key === "real" && x.typed === true; }), words = {};
            if ((sm.needsOff && !off) || (sm.needsReal && !real)) return refused();   // a word the save needs was not typed in its confirmation: nothing is sent
            if (off) words.off = true;
            if (real) words.real = true;
            return Settings.save("safeguards", sm.changes, off || real ? words : undefined);
          }};
      }},
      alerts: generalJob("alerts", Gen.ALERTS), watch: generalJob("watch", Gen.WATCH), emails: generalJob("emails", Gen.EMAILS), checks: generalJob("checks", Tools.TOOLS),
      run: {card: "run", section: Tools.TOOLS, starter: '[data-action="run-check"]', kind: "action", needs: {state: true}, after: function () { startPoll(); }, build: function (c) {
        var rm = Tools.runModel(c);
        return {can: rm.can, needsState: true, why: rm.why !== "" ? rm.why : "the check cannot be run now.", sig: rm.sig, ask: rm.can ? Model.dialogFor("run-check", c.stopView) : null, send: function () { return Settings.runCheck(); }};
      }},
      forget: {card: "forget", section: Tools.TOOLS, starter: '[data-action="forget-seen"]', kind: "action", needs: {state: true}, build: function (c) {
        var fm = Tools.forgetModel(c);
        return {can: fm.can, needsState: true, why: fm.why !== "" ? fm.why : "seen deals cannot be forgotten now.", sig: fm.sig, ask: fm.can ? Model.dialogFor("forget", c.stopView) : null, send: function () { return Settings.forget(); }};
      }},
      disable: {card: "enable", section: Orders.ENABLE, starter: '[data-action="disable"]', needs: {approvals: true}, build: function (c) {
        var ec = Orders.enableModel(c);
        return {can: ec.canDisable === true, needsState: false, why: "real orders are not enabled.", sig: Orders.disableSig(ec), ask: Orders.disableAsk(ec, c), send: function () { return Settings.disable(); }};
      }}
    };

    // ---- events ---------------------------------------------------------------------------------------------------------------------------------------------------------
    function onClick(e) {
      if (!alive || !e || !e.target || typeof e.target.closest !== "function") return;
      var b = e.target.closest("button");
      if (b === null || b.disabled === true) return;
      var pick = b.getAttribute("data-pick"), what = b.getAttribute("data-action"), retry = b.getAttribute("data-retry"), sg = b.getAttribute("data-sg"), sw = b.getAttribute("data-sw"), rm = b.getAttribute("data-remove"), lk = b.getAttribute("data-look");
      if (sg !== null) togglePick(sg, b.getAttribute("data-want"));
      else if (sw !== null) toggleSwitch(sw, b.getAttribute("data-want"));
      else if (rm !== null) toggleRemove(rm);
      else if (lk !== null) { if (Gen.setLook(root, lk, b.getAttribute("data-want"))) paint(); }
      else if (what === "preview-morning") runPreview("morning");
      else if (what === "preview-evening") runPreview("evening");
      else if (what === "alerts-save") guarded(JOBS.alerts);
      else if (what === "watch-save") guarded(JOBS.watch);
      else if (what === "emails-save") guarded(JOBS.emails);
      else if (what === "checks-save") guarded(JOBS.checks);
      else if (what === "run-check") guarded(JOBS.run);
      else if (what === "forget-seen") guarded(JOBS.forget);
      else if (what === "integ-read") readIntegration();
      else if (pick !== null) {
        if (busyNow() !== null || (pick !== "auto" && pick !== "recommend")) return;
        picked = pick; msgs.order = null; paint();
      } else if (what === "order-save") guarded(JOBS.order);
      else if (what === "enable") guarded(JOBS.enable);
      else if (what === "disable") guarded(JOBS.disable);
      else if (what === "budget-save") guarded(JOBS.budget);
      else if (what === "max-save") guarded(JOBS.maxorder);
      else if (what === "budget-cancel") guarded(JOBS.budgetCancel);
      else if (what === "max-cancel") guarded(JOBS.maxCancel);
      else if (what === "safeguards-save") guarded(JOBS.safeguards);
      else if (retry !== null && busyNow() === null && ["st-order", "st-enable", "st-budget", "st-safeguards", Gen.ALERTS, Gen.WATCH, Gen.EMAILS, Tools.TOOLS, Tools.READONLY].indexOf(retry) >= 0) readBoth().then(function () { paint(); });
    }

    // a switch of a safeguard was pressed: its pick is set, or undone when it is pressed again; only a row the engine lists and the page can write is picked, and nothing is picked while a request is out
    function togglePick(env, want) {
      if (busyNow() !== null || (want !== "on" && want !== "off") || !isObj(st.state)) return;
      var wants = want === "on", row = Safe.model(ctx()).rows.filter(function (r) { return r.env === env && r.canChange === true; });
      if (row.length === 0) return;
      var same = picks.some(function (p) { return p.env === env && p.want === wants; }), saved = row.filter(function (r) { return r.on === wants; }).length > 0;   // the saved position pressed: no pick at all
      picks = keptPicks().filter(function (p) { return p.env !== env; }).concat(same || saved ? [] : [{env: env, want: wants, was: row.map(function (r) { return r.on; }).pop()}]);
      pickDropped = false;
      msgs.safeguards = null; paint();
    }
    // a switch of the general cards was pressed: its pick is set, or undone when it is pressed again; the saved position pressed records nothing; nothing is picked while a request is out
    function toggleSwitch(key, want) {
      if (busyNow() !== null || (want !== "on" && want !== "off") || !isObj(st.state) || Gen.switchKeys().indexOf(key) < 0) return;
      var wants = want === "on", saved = Gen.savedSwitch(st.state, key), same = keptSwitches().some(function (p) { return p.key === key && p.want === wants; });
      swPicks = keptSwitches().filter(function (p) { return p.key !== key; }).concat(same || saved === wants ? [] : [{key: key, want: wants, was: saved}]);
      setMsg(Gen.cardOfSwitch(key), null); paint();
    }
    // Remove: a pick that sends an empty text for a secret that is saved; pressed again it is undone (its box is emptied and off while it stands)
    function toggleRemove(name) {
      if (busyNow() !== null || Gen.secretNames().indexOf(name) < 0 || !isObj(st.state) || !Gen.savedSecret(st.state, name)) return;
      removes = keptRemoves().indexOf(name) >= 0 ? mine(removes, name) : removes.concat([name]);
      setMsg("alerts", null); paint();
    }
    // a box was typed in (or a choice made): the card is drawn again from what the engine said last (nothing is asked of the engine); a box that was typed in is kept, an untouched one follows the engine
    function onInput(e) {
      if (!alive || !e || !e.target || typeof e.target.getAttribute !== "function") return;
      var f = e.target.getAttribute("data-field");
      if (f === "budget" || f === "pct") paint();
      else if (f !== null && Gen.cardOfField(f) !== null) { if (touched.indexOf(f) < 0) touched = touched.concat([f]); paint(); }
    }
    // the free preview: one request for one press, the plain email only; its own mark keeps two presses (or two pages) from sending two
    function runPreview(kind) {
      if (!alive) return;
      var marks = out(deps.Settings);
      if (marks.preview !== null) { pv = {message: {text: PREVIEW_WAIT, tone: "warning"}, subject: "", text: ""}; paint(); return; }
      var mark = {listeners: []}, over = false, p;
      marks.preview = mark; pv = {message: {text: "Building the email…", tone: "none"}, subject: "", text: ""}; paint();
      function release(shown) {
        if (over) return;
        over = true;
        if (marks.preview === mark) marks.preview = null;
        mark.listeners.slice().forEach(function (f) { try { f(shown); } catch (e) { /* one page's drawing never stops another's */ } });
      }
      try { p = Settings.preview(kind); } catch (e) { p = refused(); }
      return Promise.resolve(p).then(function (answer) { return Gen.previewShown(answer); }, function (failure) { return Gen.previewFailed(failure); }).then(function (shown) {
        release(shown);
        if (!alive) { tell(shown.message.text, shown.message.tone); return; }
        pv = {message: shown.message, subject: shown.subject, text: shown.text};
        paint();
      }).then(null, function () {
        release(null);
        if (alive) { pv = {message: {text: PREVIEW_UNSHOWN, tone: "warning"}, subject: "", text: ""}; try { paint(); } catch (e) { /* the message is in place for the next drawing */ } } else tell(PREVIEW_UNSHOWN, "warning");
      });
    }

    // ---- the pre-market result: read (GET only) once at first, after the press that may have started a check, and every 3 seconds while the engine says it is running -------------------
    function cancelTimer() { if (timer !== null) { var off = timer; timer = null; try { off(); } catch (e) { /* the timer is gone either way */ } } }
    function paintTools() { if (alive && root !== null) { try { Tools.paint(root, ctx()); } catch (e) { /* the card keeps what it showed */ } } }
    // the next read is made POLL_MS on, only while a check is running and the tab is shown
    function schedule(running) {
      cancelTimer(); wantPoll = running === true;
      if (!wantPoll || !alive || deps.hidden() === true) return;
      timer = deps.after(function () { timer = null; readIntegration(); }, POLL_MS);
    }
    // one read at a time, whoever asks: a page that wants one while another read is out hears that read's answer instead of making a second; nothing is read while the tab is hidden or after the page was left, and an
    // answer that lands after either paints nothing and sets no timer
    function readIntegration() {
      if (!alive || root === null || deps.hidden() === true || integ.reading) return;
      cancelTimer();
      var shared = out(deps.Settings).integ, g = integGen;
      integ.reading = true;
      function hear(res) {
        if (!alive || g !== integGen) return;
        integ.reading = false;
        if (res.ok) { integ.answer = res.data; integ.error = null; } else integ.error = res.message;
        paintTools();
        if (integ.again) { integ.again = false; wantPoll = true; readIntegration(); return; }   // a press was answered while this read was out: it may not have seen the check start, so it is read once more
        schedule(res.ok && isObj(res.data) && res.data.running === true);
      }
      shared.hearers.push(hear);
      if (shared.reading) return;
      shared.reading = true;
      function finish(res) { shared.reading = false; var list = shared.hearers; shared.hearers = []; list.forEach(function (f) { try { f(res); } catch (e) { /* one page's drawing never stops another's */ } }); }
      Promise.resolve().then(function () { return deps.readIntegration(); }).then(function (a) {
        finish(isObj(a) ? {ok: true, data: a} : {ok: false, message: "The engine's answer could not be read."});
      }, function (e) { finish({ok: false, message: isObj(e) && typeof e.message === "string" && e.message.trim() !== "" ? e.message : "The engine could not be reached."}); });
    }
    // a press that may have started a check was answered: look once (again when a read was out), then the poll goes on while the engine says running
    function startPoll() {
      if (!alive) return;
      cancelTimer(); wantPoll = true;
      if (integ.reading) { integ.again = true; return; }
      readIntegration();
    }
    function onVisible() {
      if (!alive) return;
      if (deps.hidden() === true) { paused = true; cancelTimer(); return; }
      if (!paused) return;   // shown again while it was already shown: nothing to do
      paused = false;
      if (wantPoll) readIntegration();
    }

    // ---- the page's life ---------------------------------------------------------------------------------------------------------------------------------------------
    function teardown() {
      alive = false; readGen++; flowGen++; integGen++;
      cancelTimer(); if (offVis) { try { offVis(); } catch (e) { /* off already */ } offVis = null; }
      integ = {answer: null, error: null, reading: false, again: false}; wantPoll = false; paused = false;
      if (loader) loader.cancel();
      if (asking) { asking = false; try { deps.cancelAsk(); } catch (e) { /* closed already */ } }
      listeners.forEach(function (off) { off(); });
      listeners = [];
      if (offShell) { offShell(); offShell = null; }
      busy = null; root = null;
    }
    function cards() {
      return Orders.cardHtml(Orders.ORDER) + Orders.cardHtml(Orders.ENABLE) + Orders.cardHtml(Orders.BUDGET) + Safe.cardHtml() + Gen.cardHtml(Gen.ALERTS) + Gen.cardHtml(Gen.WATCH) + Gen.cardHtml(Gen.EMAILS) + Tools.cardHtml(Tools.TOOLS) + Gen.cardHtml(Gen.LOOK) + Tools.cardHtml(Tools.READONLY);
    }
    function wanted() {
      var card = Addr.parse(deps.hash()).params.card;
      return typeof card === "string" && SECTIONS.indexOf(card) >= 0 ? card : null;
    }
    function toCard() {
      var id = wanted(), at = id === null ? null : root.querySelector('[data-section="' + id + '"]');
      if (at === null) return;
      if (typeof at.scrollIntoView === "function") at.scrollIntoView();
      var head = at.querySelector("h2");
      if (head !== null) { head.setAttribute("tabindex", "-1"); head.focus(); }
    }
    function render(el) {
      teardown();
      alive = true; root = el; loader = deps.Loader.create();
      st = {state: null, approvals: null}; errors = {state: null, approvals: null}; msgs = {order: null, enable: null, budget: null, safeguards: null, alerts: null, watch: null, emails: null, checks: null, run: null, forget: null}; picked = null; picks = []; pickDropped = false; busy = null; asking = false;
      touched = []; swPicks = []; removes = []; pv = {message: null, subject: "", text: ""};
      el.innerHTML = '<div class="st-page">' + cards() + "</div>";
      el.addEventListener("click", onClick, false);
      listeners.push(function () { el.removeEventListener("click", onClick, false); });
      el.addEventListener("input", onInput, false);
      listeners.push(function () { el.removeEventListener("input", onInput, false); });
      el.addEventListener("change", onInput, false);
      listeners.push(function () { el.removeEventListener("change", onInput, false); });
      var wait = outCard();
      if (wait !== null) {   // a request sent by the page shown before this one is still unanswered: its controls stay off, with the reason, until its answer comes (it is never sent again)
        var mark = markOf(out(deps.Settings), wait);
        setMsg(wait, {text: WAITING, tone: "warning"});   // (the other cards are off meanwhile too, and say so: see said())
        var heard = function (res) {
          if (!alive) return;
          setMsg(wait, {text: res === null ? UNSHOWN : res.text, tone: res === null ? "warning" : res.tone});   // (the toast was said once, by the page that sent it)
          paint();
          if (res !== null && res.reread === true) return readBoth().then(function () { paint(); });
        };
        mark.listeners.push(heard);
        listeners.push(function () { var at = mark.listeners.indexOf(heard); if (at >= 0) mark.listeners.splice(at, 1); });
      }
      var listening = out(deps.Settings).preview;
      if (listening !== null) {   // a preview that a page shown before this one asked for is still being built: its buttons stay off until its answer comes (it is never asked for again), and it is shown here
        pv = {message: {text: PREVIEW_WAIT, tone: "warning"}, subject: "", text: ""};
        var heardPreview = function (shown) {
          if (!alive) return;
          pv = shown === null ? {message: {text: PREVIEW_UNSHOWN, tone: "warning"}, subject: "", text: ""} : {message: shown.message, subject: shown.subject, text: shown.text};
          paint();
        };
        listening.listeners.push(heardPreview);
        listeners.push(function () { var at = listening.listeners.indexOf(heardPreview); if (at >= 0) listening.listeners.splice(at, 1); });
      }
      offShell = deps.onShellView(function () { if (alive) paint(); });   // a stop (or a new reading of it) changes what each card allows: drawn again, nothing asked of the engine
      paused = deps.hidden() === true; wantPoll = true; offVis = deps.onVisibility(onVisible);   // the first read of the result is made now, or when the tab is shown
      paint();
      readIntegration();
      return readBoth().then(function () { paint(); toCard(); });
    }

    return {render: render, leave: teardown};
  }

  var api = {create: create, browserDeps: browserDeps, make: make, SECTIONS: SECTIONS};
  publish(api);
})();
