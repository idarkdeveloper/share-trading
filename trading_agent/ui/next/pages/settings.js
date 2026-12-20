// The Settings page (stage 9, part C), shown as the second tab of System health: ten cards, each with its own Save. This file keeps the page's life (its reads, the cards' places, the address
// card=<id>) and the one guarded send that every card's Save follows; settings-orders.js draws the Order mode card and the Enable real orders card; settings-model.js words everything.
// The cards of the later steps of this stage are marked as not built yet and send nothing. Rules this file keeps:
//  - a press asks nothing of the engine's words: it reads the shell's state and the approvals again, builds the card again, and only if the card still says what the person saw does it go on;
//  - a word is asked only in a confirmation whose box starts empty; the page tells the service a word was typed only when that confirmation answered yes, and sends it nowhere else;
//  - exactly one request for one confirmed press; a press while a request is out sends nothing; nothing is sent again, whatever the answer; an answer that did not arrive says so and reads again;
//  - if what the confirmation showed is no longer true when it is answered (the mode, the stop, real orders, conflicting lines), nothing is sent and the card says why in the engine's words;
//  - the kill switch is the shell's: Stop is inside every confirmation, and nothing here can release it;
//  - every engine text is set with textContent; the markup this file writes is fixed text only;
//  - nothing is kept: no storage, no address change, nothing typed after its confirmation closed.
// create(deps) is for tests; the page is made for the browser by make(), which System health calls when its Settings tab is shown. deps:
//   Settings (the sending service), Model (settings-model.js), Loader, now(), shellView() the shell's view of the stop, onShellView(fn) -> off, readState(opts) the shell's read of the state,
//   readApprovals() the approvals read, hash() the address, ask(options) a confirmation (resolves true only when confirmed), cancelAsk(), toast(text, tone).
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
      readApprovals: function () { return parts.Approvals.state(); },
      shellView: function () { return App.shellView(); },
      onShellView: function (fn) { return App.onShellView(fn); },
      hash: function () { var u = String(d.URL), at = u.indexOf("#"); return at < 0 ? "" : u.slice(at); },
      ask: function (options) { return parts.Dialog.open(options); },
      cancelAsk: function () { parts.Dialog.cancelOpen(); },
      toast: function (text, tone) { parts.Toast.show(text, tone); }
    });
  }
  var NEEDED = ["App", "SettingsService", "SettingsModel", "Loader", "ApprovalsService", "ConfirmationDialog", "Toast"];
  function make() {
    if (typeof window === "undefined" || !window.IDEV || !NEEDED.every(function (n) { return !!window.IDEV[n]; })) return;
    return create(browserDeps(window, document, {Settings: window.IDEV.SettingsService, Model: window.IDEV.SettingsModel, Loader: window.IDEV.Loader, Approvals: window.IDEV.ApprovalsService,
      Dialog: window.IDEV.ConfirmationDialog, Toast: window.IDEV.Toast, App: window.IDEV.App}));
  }
  function publish(api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.SettingsPage = api; } }
  //#endregion registration
  var Orders = link("SettingsOrders", "./settings-orders.js");
  var Sec = link("Section", "../components/section.js"), Addr = link("Address", "../state/address.js");

  // the cards of the later steps are drawn as "not built yet" so that every card has its place and its address (card=<id>) from the start
  var LATER = [{id: "st-budget", title: "Budget and per-order limit"}, {id: "st-safeguards", title: "Safeguards"}, {id: "st-alerts", title: "Alerts and Telegram"}, {id: "st-watch", title: "Watch list and sources"},
    {id: "st-emails", title: "Daily emails"}, {id: "st-tools", title: "Tools"}, {id: "st-appearance", title: "Appearance"}, {id: "st-readonly", title: "Read-only settings"}];
  var SECTIONS = ["st-order", "st-enable"].concat(LATER.map(function (x) { return x.id; }));
  var NOT_BUILT = "This card is built in a later step. Until then, use Settings on the old dashboard.";
  function toastTone(t) { return t === "profit" || t === "loss" || t === "warning" ? t : "info"; }

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

  function create(deps) {
    var Model = deps.Model, Settings = deps.Settings;
    var alive = false, root = null, loader = null, readGen = 0, flowGen = 0, asking = false, offShell = null, listeners = [];
    var st = {state: null, approvals: null}, errors = {state: null, approvals: null}, msgs = {order: null, enable: null}, picked = null, busy = null;

    function ctx() { return {state: st.state, approvals: st.approvals, stopView: deps.shellView(), picked: picked, busy: busy, msgs: msgs, errors: errors, now: deps.now()}; }
    function paint() {
      if (!alive || root === null) return;
      var c = ctx();
      Orders.paintOrder(root, c);
      Orders.paintEnable(root, c);
    }
    function say(card, text, tone) {
      var m = text === null ? null : {text: text, tone: tone};
      if (card === "order") msgs.order = m; else msgs.enable = m;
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
    // job = {card, needs: {state: true, approvals: true} (the reads it cannot go on without), build(ctx) -> {can, why, sig, ask: options | null, send(typed) -> promise}}
    function fresh(job) {
      return readBoth().then(function (got) { if (got === null) return null; return (job.needs.state !== true || got.state === true) && (job.needs.approvals !== true || got.approvals === true); });
    }
    function stop(job, text, tone) { busy = null; say(job.card, text, tone || "warning"); paint(); }
    function changed(job, a) { return a.can !== true ? "Nothing was sent: " + a.why : "Nothing was sent: the engine's settings changed while you looked. The card shows what the engine says now; press it again if you still want this."; }
    function guarded(job) {
      if (!alive || busy !== null) return;
      var shown = job.build(ctx());
      if (shown.can !== true) { say(job.card, "Nothing was sent: " + shown.why, "warning"); paint(); return; }
      var g = ++flowGen;
      busy = job.card; say(job.card, null); paint();
      function live() { return alive && g === flowGen; }
      fresh(job).then(function (ok) {
        if (!live()) return null;
        if (ok !== true) { stop(job, "Nothing was sent: the engine could not be read just now. Use Try again on the card.", "warning"); return null; }
        var a = job.build(ctx());
        if (a.can !== true || a.sig !== shown.sig) { stop(job, changed(job, a)); return null; }
        if (a.ask === null) return sendIt(job, a, false, g);
        asking = true; paint();
        return Promise.resolve().then(function () { return deps.ask(a.ask); }).then(function (yes) { return yes === true; }, function () { return false; }).then(function (yes) {
          asking = false;
          if (!live()) return null;
          if (yes !== true) { stop(job, "Nothing was sent.", "none"); return null; }
          return fresh(job).then(function (ok2) {
            if (!live()) return null;
            if (ok2 !== true) { stop(job, "Nothing was sent: the engine could not be read after the confirmation. Use Try again on the card.", "warning"); return null; }
            var b = job.build(ctx());
            if (b.can !== true || b.sig !== a.sig) { stop(job, changed(job, b)); return null; }
            return sendIt(job, b, a.ask.typed !== null && a.ask.typed !== undefined, g);   // a word was typed only if the confirmation had one and answered yes
          });
        });
      });
    }
    function sendIt(job, b, typed, g) {
      var p;
      try { p = b.send(typed); } catch (e) { p = Promise.reject({status: 0, message: "That change cannot be sent.", needsWord: null}); }
      return Promise.resolve(p).then(function (answer) { return Model.outcome(answer, deps.now()); }, function (failure) { return Model.outcome(failure, deps.now()); }).then(function (out) {
        if (!alive || g !== flowGen) return;
        busy = null;
        if (out.tone === "profit") picked = null;
        say(job.card, out.text, out.tone);
        paint();
        if (out.reread === true) return readBoth().then(function () { paint(); });   // what the engine now says; nothing is sent again
      });
    }

    var JOBS = {
      order: {card: "order", needs: {state: true, approvals: false}, build: function (c) {
        var om = Orders.orderModel(c);
        return {can: om.canSave === true && om.changed === true, why: om.disabled.auto !== null ? om.disabled.auto : (om.note !== "" ? om.note : "that change is not possible now."), sig: Orders.orderSig(om),
          ask: om.canSave === true ? Orders.orderAsk(om, c.stopView) : null, send: function (typed) { return Settings.save("order", om.changes, typed ? {real: true} : undefined); }};
      }},
      enable: {card: "enable", needs: {state: false, approvals: true}, build: function (c) {
        var ec = Orders.enableModel(c);
        return {can: ec.canEnable === true, why: ec.why !== "" ? ec.why : "real orders cannot be enabled now.", sig: Orders.enableSig(ec), ask: Orders.enableAsk(ec, c),
          send: function (typed) { return typed ? Settings.enable({typed: true}) : Promise.reject({status: 0, message: "That change cannot be sent.", needsWord: null}); }};
      }},
      disable: {card: "enable", needs: {state: false, approvals: true}, build: function (c) {
        var ec = Orders.enableModel(c);
        return {can: ec.canDisable === true, why: "real orders are not enabled.", sig: Orders.enableSig(ec), ask: Orders.disableAsk(ec, c), send: function () { return Settings.disable(); }};
      }}
    };

    // ---- events ---------------------------------------------------------------------------------------------------------------------------------------------------------
    function onClick(e) {
      if (!alive || !e || !e.target || typeof e.target.closest !== "function") return;
      var b = e.target.closest("button");
      if (b === null || b.disabled === true) return;
      var pick = b.getAttribute("data-pick"), what = b.getAttribute("data-action"), retry = b.getAttribute("data-retry");
      if (pick !== null) {
        if (busy !== null || (pick !== "auto" && pick !== "recommend")) return;
        picked = pick; msgs.order = null; paint();
      } else if (what === "order-save") guarded(JOBS.order);
      else if (what === "enable") guarded(JOBS.enable);
      else if (what === "disable") guarded(JOBS.disable);
      else if (retry !== null && busy === null && (retry === "st-order" || retry === "st-enable")) readBoth().then(function () { paint(); });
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
      return Orders.cardHtml(Orders.ORDER) + Orders.cardHtml(Orders.ENABLE) + LATER.map(function (x) { return Sec.html({id: x.id, title: x.title, state: "empty", message: NOT_BUILT}); }).join("");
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
      st = {state: null, approvals: null}; errors = {state: null, approvals: null}; msgs = {order: null, enable: null}; picked = null; busy = null; asking = false;
      el.innerHTML = '<div class="st-page">' + cards() + "</div>";
      el.addEventListener("click", onClick, false);
      listeners.push(function () { el.removeEventListener("click", onClick, false); });
      offShell = deps.onShellView(function () { if (alive) paint(); });   // a stop (or a new reading of it) changes what each card allows: drawn again, nothing asked of the engine
      paint();
      return readBoth().then(function () { paint(); toCard(); });
    }

    return {render: render, leave: teardown};
  }

  var api = {create: create, browserDeps: browserDeps, make: make, SECTIONS: SECTIONS};
  publish(api);
})();
