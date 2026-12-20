// The Settings page (stage 9, part C), shown as the second tab of System health: ten cards, each with its own Save. This file keeps the page's life (its reads, the cards' places, the address
// card=<id>) and the one guarded send that every card's Save follows; settings-orders.js draws the Order mode, Enable real orders and Budget cards, settings-safeguards.js the Safeguards card;
// settings-model.js words everything.
// The cards of the later steps of this stage are marked as not built yet and send nothing. Rules this file keeps:
//  - a press asks nothing of the engine's words: it reads the shell's state and the approvals again, builds the card again, and only if the card still says what the person saw does it go on;
//  - a word is asked only in a confirmation whose box starts empty; the page tells the service a word was typed only when that confirmation answered yes, and sends it nowhere else;
//  - exactly one request for one confirmed press; a press while a request is out sends nothing; nothing is sent again, whatever the answer; an answer that did not arrive says so and reads again;
//  - a request that is out is marked outside the page (the page is made again each time Settings is shown): a page made meanwhile keeps that card's controls off, says why, and hears the end of the request;
//    an answer that comes to a page that was left is still said (once, by a toast) and never sent again; the mark ends with the request, whatever happens to the page, and a throw clears the controls;
//  - if what the confirmation showed is no longer true when it is answered (the mode, the stop, real orders, conflicting lines), nothing is sent and the card says why in the engine's words;
//  - the kill switch is the shell's: Stop is inside every confirmation, and nothing here can release it;
//  - every engine text is set with textContent; the markup this file writes is fixed text only;
//  - nothing is kept: no storage, no address change, nothing typed after its confirmation closed.
// create(deps) is for tests; the page is made for the browser by make(), which System health calls when its Settings tab is shown. deps:
//   Settings (the sending service), Model (settings-model.js), Loader, now(), shellView() the shell's view of the stop, onShellView(fn) -> off, readState(opts) the shell's read of the state,
//   readApprovals() the approvals read (System health's GET-only reader: this page is handed no function that sends an approvals action), hash() the address, ask(options) a confirmation (resolves true only when confirmed), cancelAsk(), toast(text, tone).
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
  var Orders = link("SettingsOrders", "./settings-orders.js"), Safe = link("SettingsSafeguards", "./settings-safeguards.js");
  var Sec = link("Section", "../components/section.js"), Addr = link("Address", "../state/address.js");

  // the cards of the later steps are drawn as "not built yet" so that every card has its place and its address (card=<id>) from the start
  var LATER = [{id: "st-alerts", title: "Alerts and Telegram"}, {id: "st-watch", title: "Watch list and sources"},
    {id: "st-emails", title: "Daily emails"}, {id: "st-tools", title: "Tools"}, {id: "st-appearance", title: "Appearance"}, {id: "st-readonly", title: "Read-only settings"}];
  var SECTIONS = ["st-order", "st-enable", "st-budget", "st-safeguards"].concat(LATER.map(function (x) { return x.id; }));
  var NOT_BUILT = "This card is built in a later step. Until then, use Settings on the old dashboard.";
  function toastTone(t) { return t === "profit" || t === "loss" || t === "warning" ? t : "info"; }

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  // what a change that cannot be sent answers: a failure of the same shape as the engine's, so the page words it the same way (nothing was sent)
  function refused() { return new Promise(function (resolve, fail) { fail({status: 0, message: "That change cannot be sent.", needsWord: null, notSent: true}); }); }

  // ---- the request that is out: kept outside every page, because a page is made again each time Settings is shown ----------------------------------------------------------
  // out(service) -> {order, enable, budget, safeguards: mark | null}: one mark per card (the Budget card has ONE for all four of its presses: both Saves and both cancels write the one budget file, so one of them
  // out keeps all four off) from the moment its request goes out until its answer (or failure) is in. A page made while a mark is up keeps that card's
  // controls off, says why, and is told when the request settles. The mark holds nothing of the request but who wants to hear of its end (a list of functions); the marks are kept per sending service.
  var MARKS = typeof WeakMap === "function" ? new WeakMap() : null, MARKS_FALLBACK = {};
  function out(service) {
    var key = service !== null && (typeof service === "object" || typeof service === "function") ? service : MARKS_FALLBACK;
    if (MARKS === null) return MARKS_FALLBACK;
    var m = MARKS.get(key);
    if (m === undefined) { m = {order: null, enable: null, budget: null, safeguards: null}; MARKS.set(key, m); }
    return m;
  }
  function markOf(o, card) { return card === "order" ? o.order : card === "enable" ? o.enable : card === "budget" ? o.budget : card === "safeguards" ? o.safeguards : null; }
  function setMark(o, card, m) { if (card === "order") o.order = m; else if (card === "enable") o.enable = m; else if (card === "budget") o.budget = m; else if (card === "safeguards") o.safeguards = m; }
  var WAITING = "A change is still being sent. Wait for the answer.";
  var WAITING_OTHER = "Another change is still being sent. Wait for the answer.";
  var UNSHOWN = "The answer could not be shown. The change may have been sent: reload the page to see what the engine says.";
  var UNCHECKED = "Nothing was sent: the page could not check the change. Reload the page.";

  function create(deps) {
    var Model = deps.Model, Settings = deps.Settings;
    var alive = false, root = null, loader = null, readGen = 0, flowGen = 0, asking = false, asked = null, offShell = null, listeners = [];
    var st = {state: null, approvals: null}, errors = {state: null, approvals: null}, msgs = {order: null, enable: null, budget: null, safeguards: null}, picked = null, picks = [], busy = null;

    // the card whose request is out: this page's own, or one a page made earlier sent and has not heard the end of (null when none)
    function outCard() { var o = out(deps.Settings); return o.order !== null ? "order" : o.enable !== null ? "enable" : o.budget !== null ? "budget" : o.safeguards !== null ? "safeguards" : null; }
    function busyNow() { return busy !== null ? busy : outCard(); }
    // what each card says: its own last words, or (while a request of another card is out) that another change is being sent, whichever page sent it
    function said() {
      var w = busyNow(), other = {text: WAITING_OTHER, tone: "warning"};
      return {order: w !== null && w !== "order" ? other : msgs.order, enable: w !== null && w !== "enable" ? other : msgs.enable, budget: w !== null && w !== "budget" ? other : msgs.budget, safeguards: w !== null && w !== "safeguards" ? other : msgs.safeguards};
    }
    // A pick belongs to the saved position it was made on: when the engine's row for it says another position now (or the row is gone), the pick is dropped and never comes back, so a pick can never turn
    // into a change the person did not choose in the state they were shown.
    function keptPicks() {
      var rows = isObj(st.state) && isObj(st.state.settings) && Array.isArray(st.state.settings.safeguards_persisted) ? st.state.settings.safeguards_persisted.filter(isObj) : [];
      picks = picks.filter(function (p) { return rows.some(function (r) { return r.env === p.env && (r.on === true ? true : r.on === false ? false : null) === p.was; }); });
      return picks;
    }
    function ctx() { return {state: st.state, approvals: st.approvals, stopView: deps.shellView(), picked: picked, picks: keptPicks(), typed: root === null ? {} : Orders.typedOf(root), busy: busyNow(), msgs: said(), errors: errors, now: deps.now()}; }
    function paint() {
      if (!alive || root === null) return;
      var c = ctx();
      Orders.paintOrder(root, c);
      Orders.paintEnable(root, c);
      Orders.paintBudget(root, c);
      Safe.paint(root, c);
    }
    function setMsg(card, m) { if (card === "order") msgs.order = m; else if (card === "enable") msgs.enable = m; else if (card === "budget") msgs.budget = m; else msgs.safeguards = m; }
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
        if (ok !== "ok") { stop(job, ok === "state" ? "Nothing was sent: " + Orders.STATE_OFF : "Nothing was sent: the engine could not be read just now. Use Try again on the card.", "warning"); return null; }
        var a = job.build(ctx());
        if (a.can !== true || a.sig !== shown.sig) { stop(job, changed(job, a)); return null; }
        var entries = a.asks !== undefined ? a.asks : a.ask === null ? [] : [{key: "one", options: a.ask}];
        if (entries.length === 0) return sendIt(job, a, false, g, []);
        asking = true; paint();
        return askAll(entries).then(function (said) {
          asking = false; asked = job;
          if (!live()) return null;
          if (said === null) { stop(job, "Nothing was sent.", "none"); return null; }
          return fresh(job, a.needsState).then(function (ok2) {
            if (!live()) return null;
            if (ok2 !== "ok") { stop(job, ok2 === "state" ? "Nothing was sent: " + Orders.STATE_OFF : "Nothing was sent: the engine could not be read after the confirmation. Use Try again on the card.", "warning"); return null; }
            var b = job.build(ctx());
            if (b.can !== true || b.sig !== a.sig) { stop(job, changed(job, b)); return null; }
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
      if (marks.order !== null || marks.enable !== null || marks.budget !== null || marks.safeguards !== null) { stop(job, "Nothing was sent: another change is still being sent. Wait for its answer.", "warning"); return null; }   // one request at a time, whoever asks
      setMark(marks, card, mark);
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
      return Promise.resolve(p).then(function (answer) { return cancelWords(Model.outcome(answer, deps.now(), true), answer); }, function (failure) { return Model.outcome(failure, deps.now(), false); }).then(function (res) {
        release(res);
        if (!alive || g !== flowGen) { tell(res.text, res.tone); return null; }
        busy = null;
        if (res.tone === "profit") picked = null;
        if (job.clearPicks === true && res.reread === true) picks = [];   // what was picked is not kept once the engine may have saved it, or said it is not what the page showed: a new press asks again
        if (job.box !== undefined && res.reread === true && root !== null) Orders.clearBox(root, job.box);   // a limit that went out is not kept in its box (an answer that says the change is not known, or an engine that changed, empties it too); a plain refusal keeps the text to correct
        say(job.card, res.text, res.tone);
        paint();
        if (res.reread === true) return readBoth().then(function () { paint(); focusBack(job); });   // what the engine now says; nothing is sent again
        focusBack(job);
        return null;
      }).then(null, function () {
        release(null);
        if (alive && g === flowGen) broke(job, true); else tell(UNSHOWN, "warning");
      });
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
      var pick = b.getAttribute("data-pick"), what = b.getAttribute("data-action"), retry = b.getAttribute("data-retry"), sg = b.getAttribute("data-sg");
      if (sg !== null) togglePick(sg, b.getAttribute("data-want"));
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
      else if (retry !== null && busyNow() === null && (retry === "st-order" || retry === "st-enable" || retry === "st-budget" || retry === "st-safeguards")) readBoth().then(function () { paint(); });
    }

    // a switch of a safeguard was pressed: its pick is set, or undone when it is pressed again; only a row the engine lists and the page can write is picked, and nothing is picked while a request is out
    function togglePick(env, want) {
      if (busyNow() !== null || (want !== "on" && want !== "off") || !isObj(st.state)) return;
      var wants = want === "on", row = Safe.model(ctx()).rows.filter(function (r) { return r.env === env && r.canChange === true; });
      if (row.length === 0) return;
      var same = picks.some(function (p) { return p.env === env && p.want === wants; }), saved = row.filter(function (r) { return r.on === wants; }).length > 0;   // the saved position pressed: no pick at all
      picks = keptPicks().filter(function (p) { return p.env !== env; }).concat(same || saved ? [] : [{env: env, want: wants, was: row.map(function (r) { return r.on; }).pop()}]);
      msgs.safeguards = null; paint();
    }
    // a box was typed in: the check under it and its Save are drawn again from what the engine said last (nothing is asked of the engine)
    function onInput(e) {
      if (!alive || !e || !e.target || typeof e.target.getAttribute !== "function") return;
      var f = e.target.getAttribute("data-field");
      if (f === "budget" || f === "pct") paint();
    }

    // ---- the page's life ---------------------------------------------------------------------------------------------------------------------------------------------
    function teardown() {
      alive = false; readGen++; flowGen++;
      if (loader) loader.cancel();
      if (asking) { asking = false; try { deps.cancelAsk(); } catch (e) { /* closed already */ } }
      listeners.forEach(function (off) { off(); });
      listeners = [];
      if (offShell) { offShell(); offShell = null; }
      busy = null; root = null;
    }
    function cards() {
      return Orders.cardHtml(Orders.ORDER) + Orders.cardHtml(Orders.ENABLE) + Orders.cardHtml(Orders.BUDGET) + Safe.cardHtml() + LATER.map(function (x) { return Sec.html({id: x.id, title: x.title, state: "empty", message: NOT_BUILT}); }).join("");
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
      st = {state: null, approvals: null}; errors = {state: null, approvals: null}; msgs = {order: null, enable: null, budget: null, safeguards: null}; picked = null; picks = []; busy = null; asking = false;
      el.innerHTML = '<div class="st-page">' + cards() + "</div>";
      el.addEventListener("click", onClick, false);
      listeners.push(function () { el.removeEventListener("click", onClick, false); });
      el.addEventListener("input", onInput, false);
      listeners.push(function () { el.removeEventListener("input", onInput, false); });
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
      offShell = deps.onShellView(function () { if (alive) paint(); });   // a stop (or a new reading of it) changes what each card allows: drawn again, nothing asked of the engine
      paint();
      return readBoth().then(function () { paint(); toCard(); });
    }

    return {render: render, leave: teardown};
  }

  var api = {create: create, browserDeps: browserDeps, make: make, SECTIONS: SECTIONS};
  publish(api);
})();
