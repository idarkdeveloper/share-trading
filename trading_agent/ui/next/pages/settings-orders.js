// The Order mode card and the Enable real orders card of Settings (stage 9, part C): their fixed markup, what each card shows from the engine's own answers (through the settings model), and
// the confirmation each press opens. This file sends nothing and reads nothing: settings.js makes the reads and the one guarded send. Rules this file keeps:
//  - the markup written here is fixed text and numbers only; every engine text (a note, a criterion, a reason, an answer) is set with textContent on an element found by its role, so markup in
//    an engine text is only ever text;
//  - the box of every confirmation starts empty: an option has no value, no default and no placeholder; the word to type is the model's own, and nothing here ever says the word was typed
//    (settings.js sends a word only after the dialog confirmed);
//  - no control for the setting that lets the agent place real orders: its row is read-only text from the engine's flags, with how it is changed on the server;
//  - nothing says "Paper trading only": the automatic option says what the engine's flags say (and "not known" when they do not).
// ctx = {state, approvals, stopView, picked, busy, msgs: {order, enable}, errors: {state, approvals}, now}: the engine's last answers, the shell's view of the stop (stopView), what the person picked, which
// job is out, the last words of each card, and why a read failed (null when it did not).
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's own objects: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var F = link("Format", "../components/format.js"), Sec = link("Section", "../components/section.js"), M = link("SettingsModel", "./settings-model.js");

  var ORDER = "st-order", ENABLE = "st-enable";
  var NA = F.NA;
  var AFTER = "After this, Place sends real orders to Groww, still only after your Review and Place.";
  var REAL_BODY = "The agent will place REAL orders on Groww by itself, without asking you, until you switch this off. The watch service starts doing it at its next start.";
  var PRACTICE_BODY = "The agent will trade practice money by itself.";
  var TONES = ["profit", "loss", "warning", "none"];

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function tone(t) { return TONES.indexOf(t) >= 0 ? t : "none"; }

  // ---- fixed markup ---------------------------------------------------------------------------------------------------------------------------------
  function orderBody() {
    return '<p class="st-fail" data-role="order-error" hidden></p><button type="button" class="st-retry" data-retry="st-order" hidden>Try again</button>' +
      '<div data-role="order-live">' +
      '<p class="st-lead">How the agent works. This card has its own Save.</p>' +
      '<div class="st-pick" role="group" aria-label="Order mode">' +
      '<button type="button" class="st-opt" data-pick="recommend" aria-pressed="false"><span class="st-opt-label" data-role="opt-label"></span><span class="st-opt-sub" data-role="opt-sub"></span></button>' +
      '<button type="button" class="st-opt" data-pick="auto" aria-pressed="false"><span class="st-opt-label" data-role="opt-label"></span><span class="st-opt-sub" data-role="opt-sub"></span></button>' +
      '</div>' +
      '<p class="st-why" data-role="order-why"></p><p class="st-note" data-role="order-note"></p>' +
      '<p class="st-fixed" data-role="order-real"></p>' +
      '<div class="st-actions"><button type="button" class="st-save" data-action="order-save">Save order mode</button></div>' +
      '</div><p class="st-msg" data-role="order-message"></p>';
  }
  function enableBody() {
    return '<p class="st-fail" data-role="enable-error" hidden></p><button type="button" class="st-retry" data-retry="st-enable" hidden>Try again</button>' +
      '<div data-role="enable-live">' +
      '<p class="st-lead">' + F.esc(AFTER) + "</p>" +
      '<ul class="st-crit-list" data-role="criteria"></ul>' +
      '<p class="st-line" data-role="enable-mode"></p><p class="st-why" data-role="enable-why"></p>' +
      '<div class="st-actions"><button type="button" class="st-save" data-action="enable">Enable real orders</button>' +
      '<button type="button" class="st-back" data-action="disable">Back to the practice run</button></div>' +
      '</div><p class="st-msg" data-role="enable-message"></p>';
  }
  function cardHtml(id) {
    if (id === ORDER) return Sec.html({id: ORDER, title: "Order mode", state: "ready", body: orderBody()});
    if (id === ENABLE) return Sec.html({id: ENABLE, title: "Enable real orders", state: "ready", body: enableBody()});
    return "";
  }
  function criterionHtml() {
    return '<li class="st-crit"><span class="st-glyph" data-role="c-glyph" aria-hidden="true"></span><span class="st-cname" data-role="c-name"></span> <span class="st-cword" data-role="c-word"></span>' +
      '<span class="st-ctext" data-role="c-text"></span></li>';
  }

  // ---- small helpers: every engine text goes through setText --------------------------------------------------------------------------------------------
  function one(root, role) { return root.querySelector('[data-role="' + role + '"]'); }
  function setText(root, role, text) { var n = one(root, role); if (n) n.textContent = typeof text === "string" ? text : ""; }
  function setHidden(n, hide) { if (!n) return; if (hide) n.setAttribute("hidden", ""); else n.removeAttribute("hidden"); }
  function setOff(n, off) { if (n) n.disabled = off === true; }
  function words(msg) { return isObj(msg) && typeof msg.text === "string" ? msg.text : ""; }
  function paintMessage(root, role, msg) {
    var n = one(root, role);
    if (!n) return;
    n.textContent = words(msg);
    n.setAttribute("data-tone", isObj(msg) ? tone(msg.tone) : "none");
  }
  // a card whose read failed or has not come yet says so (and offers one "Try again"); a card with its answer shows the card
  function paintGate(root, prefix, ready, error) {
    var fail = one(root, prefix + "-error"), live = one(root, prefix + "-live"), retry = root.querySelector('[data-retry="st-' + prefix + '"]');
    if (fail) fail.textContent = error === null ? "Reading this from the engine…" : "Could not load this. " + error;
    setHidden(fail, ready);
    setHidden(retry, ready || error === null);
    setHidden(live, !ready);
  }

  // ---- the models, the same call everywhere ------------------------------------------------------------------------------------------------------------
  function orderModel(ctx) { return M.orderMode(ctx.state, ctx.stopView, ctx.picked); }
  // the stop as this card counts it: the shell's view, or the fresh state's own stop record (either one stops it, as on the Order mode card); a state that was not read changes nothing
  function stoppedNow(ctx) { return M.stopState(ctx.state, ctx.stopView) === "stopped"; }
  function stopSeen(ctx) { return stoppedNow(ctx) ? {known: true, halted: true} : ctx.stopView; }
  function enableModel(ctx) { return M.enableCard(ctx.approvals, stopSeen(ctx)); }
  // what a card showed, as a text: two readings with the same text would have shown the person the same thing and the same buttons
  function orderSig(om) { return JSON.stringify([om.current, om.picked, om.real, om.needsReal, om.canSave, om.disabled.auto, om.changes]); }
  function enableSig(ec, ctx) { return JSON.stringify([ec.state, ec.canEnable, ec.canDisable, ec.why, ec.criteria.map(function (c) { return c.ok; }), stoppedNow(ctx), budgetShown(ctx)]); }
  // the engine's own budget figure, as the Enable dialog shows it: part of what was shown, so part of what is compared (never calculated here)
  function budgetShown(ctx) { var a = ctx.approvals; return a !== null && typeof a === "object" && a.budget !== null && typeof a.budget === "object" ? a.budget.budget : null; }

  function onOff(v) { return v === true ? "On" : v === false ? "Off" : "Not known"; }
  function autoNow(current) { return current === "auto" ? "On" : current === "recommend" ? "Off" : current === "mixed" ? "On for some machines, off for others" : "Not known"; }

  // ---- painting -----------------------------------------------------------------------------------------------------------------------------------------
  function paintOrder(root, ctx) {
    var ready = isObj(ctx.state);
    paintGate(root, "order", ready, ctx.errors.state);
    paintMessage(root, "order-message", ctx.msgs.order);
    if (!ready) return;
    var om = orderModel(ctx), rows = M.readOnly(ctx.state, ctx.stopView), real = rows.filter(function (r) { return r.label === "Real Groww orders"; }).map(function (r) { return r.label + ": " + r.value + ". " + r.how; }).join("");
    var picks = root.querySelectorAll("[data-pick]"), labels = root.querySelectorAll('[data-role="opt-label"]'), subs = root.querySelectorAll('[data-role="opt-sub"]');
    var q = om.options.slice(), lq = [], sq = [];
    labels.forEach(function (n) { lq.push(n); });
    subs.forEach(function (n) { sq.push(n); });
    picks.forEach(function (b) {
      var opt = q.shift(), l = lq.shift(), s = sq.shift();
      if (!opt) return;
      l.textContent = opt.label; s.textContent = opt.sub;
      b.setAttribute("aria-pressed", om.picked === opt.value ? "true" : "false");
      b.setAttribute("data-current", om.current === opt.value ? "yes" : "no");
      setOff(b, ctx.busy !== null || (opt.value === "auto" && om.disabled.auto !== null));
    });
    setText(root, "order-why", om.disabled.auto === null ? "" : om.disabled.auto);
    setText(root, "order-note", om.note);
    var n = one(root, "order-note");
    if (n) n.setAttribute("data-tone", tone(om.tone));
    setText(root, "order-real", real);
    var save = root.querySelector('[data-action="order-save"]');
    setOff(save, !(om.canSave === true) || ctx.busy !== null);
  }
  function paintEnable(root, ctx) {
    var ready = isObj(ctx.approvals);
    paintGate(root, "enable", ready, ctx.errors.approvals);
    paintMessage(root, "enable-message", ctx.msgs.enable);
    if (!ready) return;
    var ec = enableModel(ctx), el = one(root, "criteria");
    if (el) {
      el.innerHTML = ec.criteria.map(function () { return criterionHtml(); }).join("");   // (fixed markup only: one empty row for each criterion; the texts are put in below)
      var q = ec.criteria.slice();
      el.querySelectorAll(".st-crit").forEach(function (li) {
        var c = q.shift();
        if (!c) return;
        li.setAttribute("data-tone", c.ok === true ? "profit" : c.ok === false ? "loss" : "none");
        setText(li, "c-glyph", c.ok === true ? "✓" : c.ok === false ? "✕" : "?");
        setText(li, "c-name", c.name); setText(li, "c-word", c.word); setText(li, "c-text", c.text);
      });
    }
    setText(root, "enable-mode", ec.liveLine);
    setText(root, "enable-why", ec.why);
    setOff(root.querySelector('[data-action="enable"]'), ec.canEnable !== true || ctx.busy !== null);
    var back = root.querySelector('[data-action="disable"]');
    setHidden(back, ec.canDisable !== true);
    setOff(back, ctx.busy !== null);
  }

  // ---- the confirmations ------------------------------------------------------------------------------------------------------------------------------------
  // The options handed to the dialog. There is never a value, a default or a placeholder for the box: the dialog's box is always empty. Stop stays reachable inside it (no 'emergency' option is given).
  function orderAsk(om, stopView) {
    if (om.picked !== "auto") return null;   // recommendations only is the safer change: it is sent at once
    var rows = [{label: "Real orders (saved file or running engine)", value: onOff(om.real)}, {label: "Automatic trading now", value: autoNow(om.current)}];
    if (om.needsReal === true) {
      var real = M.dialogFor("real", stopView);
      return {title: "Let the agent trade by itself?", body: om.real === true ? REAL_BODY : real.body, rows: rows, typed: real.typed, confirmLabel: "Let the agent place real orders"};
    }
    return {title: "Let the agent trade by itself?", body: PRACTICE_BODY, rows: rows, typed: null, confirmLabel: "Let the agent trade practice money"};
  }
  function enableAsk(ec, ctx) {
    var ap = isObj(ctx.approvals) ? ctx.approvals : {}, sc = isObj(ap.scorecard) ? ap.scorecard : {}, b = isObj(ap.budget) ? ap.budget : {};
    var dlg = M.dialogFor("enable", stopSeen(ctx), {budget: b.budget});
    var rows = dlg.rows.concat([{label: "Mode now", value: ec.state === "dry" ? "Practice run (dry)" : ec.state === "live" ? "Real orders" : NA},
      {label: "Scorecard", value: sc.green === true ? "Green" : sc.green === false ? "Not green" : NA},
      {label: "Real Groww orders", value: onOff(ap.live_orders_flag)}, {label: "Automatic trading", value: onOff(ap.auto_trade)}]);   // (the model's own rows first: Trading: Stopped when it is, and the engine's Budget)
    return {title: "Enable real orders?", body: dlg.body, rows: rows, typed: dlg.typed, confirmLabel: "Enable real orders"};
  }
  function disableAsk(ec, ctx) {
    var dlg = M.dialogFor("disable", stopSeen(ctx));
    return {title: "Back to the practice run?", body: dlg.body, rows: [{label: "Mode now", value: ec.state === "live" ? "Real orders" : NA}], typed: null, confirmLabel: "Back to the practice run"};
  }

  publish("SettingsOrders", Object.freeze({ORDER: ORDER, ENABLE: ENABLE, cardHtml: cardHtml, paintOrder: paintOrder, paintEnable: paintEnable, orderModel: orderModel, enableModel: enableModel,
    orderSig: orderSig, enableSig: enableSig, orderAsk: orderAsk, enableAsk: enableAsk, disableAsk: disableAsk}));
})();
