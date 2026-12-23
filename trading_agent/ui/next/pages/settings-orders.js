// The Order mode card, the Enable real orders card and the Budget and per-order limit card of Settings (stage 9, part C): their fixed markup, what each card shows from the engine's own answers (through the settings model), and
// the confirmation each press opens. This file sends nothing and reads nothing: settings.js makes the reads and the one guarded send. Rules this file keeps:
//  - the markup written here is fixed text and numbers only; every engine text (a note, a criterion, a reason, an answer) is set with textContent on an element found by its role, so markup in
//    an engine text is only ever text;
//  - the box of every confirmation starts empty: an option has no value, no default and no placeholder; the word to type is the model's own, and nothing here ever says the word was typed
//    (settings.js sends a word only after the dialog confirmed);
//  - no control for the setting that lets the agent place real orders: its row is read-only text from the engine's flags, with how it is changed on the server;
//  - the Budget card's two boxes are the only boxes of the page: each starts empty, is read (never kept) when a Save is pressed, and each Save sends only its own limit; the word RAISE is asked only in a
//    confirmation (the model's own word, an empty box there), never stored, and a raise is never sent without it; whether a change is a raise is the engine's own figure against what was typed, and a
//    current figure that is not known sends nothing;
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

  var ORDER = "st-order", ENABLE = "st-enable", BUDGET = "st-budget";
  var STATE_OFF = "The engine's state could not be read, so raising is off. Use Try again.";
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
  // one box of the Budget card: its label, the engine's figure beside it, the box (empty, text, no placeholder), what is wrong with what was typed, and its own Save
  function boxHtml(field, label, mode, save, saveLabel) {
    return '<div class="st-field"><label class="st-label" for="st-box-' + field + '">' + label + '</label><p class="st-now" data-role="' + field + '-now"></p>' +
      '<input type="text" class="st-input" id="st-box-' + field + '" data-field="' + field + '" inputmode="' + mode + '" autocomplete="off" maxlength="20" aria-describedby="st-check-' + field + '">' +
      '<p class="st-check" id="st-check-' + field + '" data-role="' + field + '-check" aria-live="polite"></p>' +
      '<div class="st-actions"><button type="button" class="st-save" data-action="' + save + '">' + saveLabel + '</button></div></div>';
  }
  // the waiting raise's sentence has its own id, and its cancel button points at it (a screen reader says which raise it cancels); what cannot be cancelled from here is said under it
  function waitHtml(role, cancel, none) {
    return '<div class="st-wait"><p class="st-note" id="st-' + role + '" data-role="' + role + '"></p><button type="button" class="st-back" data-action="' + cancel + '" aria-describedby="st-' + role + '" hidden>Cancel the waiting raise</button>' +
      '<p class="st-note" data-role="' + none + '"></p></div>';
  }
  function budgetBody() {
    return '<p class="st-fail" data-role="budget-error" hidden></p><button type="button" class="st-retry" data-retry="st-budget" hidden>Try again</button>' +
      '<div data-role="budget-live">' +
      '<p class="st-lead" data-role="budget-line"></p>' +
      '<p class="st-why" data-role="budget-why"></p><p class="st-why" data-role="budget-buysoff"></p><p class="st-why" data-role="budget-approvalserror"></p><p class="st-why" data-role="budget-lock"></p>' +
      '<ul class="st-notes" data-role="budget-notes"></ul>' +
      waitHtml("budget-pending", "budget-cancel", "budget-nocancel") + waitHtml("max-pending", "max-cancel", "max-nocancel") +
      boxHtml("budget", "New budget, in whole rupees (for example 1,00,000)", "numeric", "budget-save", "Save budget") +
      boxHtml("pct", "New per-order limit, as a percent of the budget (above 0, at most " + F.number(M.PCT_CAP) + ")", "decimal", "max-save", "Save per-order limit") +
      '</div><p class="st-msg" data-role="budget-message"></p>';
  }
  function cardHtml(id) {
    if (id === BUDGET) return Sec.html({id: BUDGET, title: "Budget and per-order limit", state: "ready", body: budgetBody()});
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
  function stopSeen(ctx) { return stoppedNow(ctx) ? {known: true, halted: true} : M.headerOnly(ctx.state, ctx.stopView) ? {known: false, halted: false, header: true} : ctx.stopView; }
  // a raise of risk needs a fresh read of the engine's state: when it was not read, Enable is off with the one plain reason, whatever the shell's view says (Back to the practice run is never held back by it)
  function enableModel(ctx) {
    var ec = M.enableCard(ctx.approvals, stopSeen(ctx), M.fileUnreadable(ctx.state));   // (the fresh state's own word that the saved file could not be read)
    return isObj(ctx.state) || ec.canEnable !== true ? ec : Object.freeze(Object.assign({}, ec, {canEnable: false, why: STATE_OFF}));
  }
  // what a card showed, as a text: two readings with the same text would have shown the person the same thing and the same buttons
  // (Recommendations only is the safer change and opens no dialog: what it needs is only what it sends, so a state that cannot be read at that moment does not change what was shown)
  function orderSig(om) { return om.picked === "recommend" ? JSON.stringify(["recommend", om.changes]) : JSON.stringify([om.current, om.picked, om.real, om.needsReal, om.canSave, om.disabled.auto, om.changes]); }
  function enableSig(ec, ctx) { return JSON.stringify([ec.state, ec.canEnable, ec.canDisable, ec.why, ec.criteria.map(function (c) { return [c.name, c.ok, c.word, c.text]; }), stoppedNow(ctx), budgetShown(ctx)]); }
  // Back to the practice run is the safer change: what it shows is the mode and its button
  function disableSig(ec) { return JSON.stringify([ec.state, ec.canDisable]); }
  // the engine's own budget figure, as the Enable dialog shows it: part of what was shown, so part of what is compared (never calculated here)
  function budgetShown(ctx) { var a = ctx.approvals; return a !== null && typeof a === "object" && a.budget !== null && typeof a.budget === "object" ? a.budget.budget : null; }

  // ---- the budget card: the same engine answers, read the same way each time ------------------------------------------------------------------------------
  // the stop as this card counts it: the fresh state's own stop record and the shell's view both count (a stop in either one stops a raise); a state that was read but says nothing about a stop is "not known";
  // a state that was not read changes nothing (the shell's view goes on alone). Lowering and cancelling are never locked by any of it.
  function budgetView(ctx) {
    if (!isObj(ctx.state)) return ctx.stopView;
    var s = M.stopState(ctx.state, ctx.stopView);
    return s === "stopped" ? {known: true, halted: true} : s === "running" ? {known: true, halted: false} : {known: false, halted: false, header: M.headerOnly(ctx.state, ctx.stopView)};
  }
  function typedOf(root) {
    var b = root.querySelector('[data-field="budget"]'), p = root.querySelector('[data-field="pct"]');
    return {budget: b !== null && typeof b.value === "string" ? b.value : "", pct: p !== null && typeof p.value === "string" ? p.value : ""};
  }
  function clearBox(root, field) { var n = root.querySelector('[data-field="' + (field === "pct" ? "pct" : "budget") + '"]'); if (n !== null) n.value = ""; }
  function budgetModel(ctx) { return M.budgetCard(ctx.approvals, budgetView(ctx), ctx.typed, ctx.now, isObj(ctx.state) ? null : STATE_OFF, M.fileUnreadable(ctx.state)); }
  // everything the card shows (the engine's figures, its notes and words, the raw budget block with its waiting raises and their times, both stops) plus what the press in question is about (its own check, or the cancel)
  function budgetSig(bm, ctx, about, raising) {
    var a = isObj(ctx.approvals) ? ctx.approvals : {}, v = isObj(ctx.stopView) ? [ctx.stopView.known, ctx.stopView.halted] : null, raise = raising === true;
    // the stop (and the locks it makes) is part of what a RAISE was shown with, in full. A lowering or a cancel is allowed whatever the stop, and whether the state was read: only a stop that APPEARS (a changed card) is compared,
    // so a state that cannot be read at that moment (which can only make the stop "not known") never holds back the safer change
    var stop = raise ? [bm.raiseLocks, v, M.stopState(ctx.state, ctx.stopView), budgetView(ctx)] : M.stopState(ctx.state, ctx.stopView) === "stopped";
    return JSON.stringify([bm.available, bm.why, bm.budget, bm.maxOrder, bm.pct, bm.used, bm.remaining, bm.pending, bm.pendingMaxOrder, bm.notes, bm.buysOff, bm.error, bm.cancelRaise, bm.cancelMaxOrderRaise, bm.noCancelBudget, bm.noCancelMaxOrder,
      [a.on, a.budget, a.used, a.remaining, a.buys_off, a.approvals_error], stop, about]);
  }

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
    if (ready) setHidden(root.querySelector('[data-retry="st-enable"]'), ctx.errors.state === null);   // (Enable is off when the state was not read: its reason says Try again, and the button is there)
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

  function paintBudget(root, ctx) {
    var ready = isObj(ctx.approvals);
    paintGate(root, "budget", ready, ctx.errors.approvals);
    if (ready) setHidden(root.querySelector('[data-retry="st-budget"]'), ctx.errors.state === null);   // (a raise is off when the state was not read: its reason says Try again, and the button is there)
    paintMessage(root, "budget-message", ctx.msgs.budget);
    if (!ready) return;
    var bm = budgetModel(ctx), off = ctx.busy !== null, ok = bm.available === true;
    setText(root, "budget-line", ok ? "At work " + bm.used + " of a " + bm.budget + " budget · " + bm.remaining + " not yet used · one order at most " + bm.maxOrder + " (" + bm.pct + ")" : "");
    setText(root, "budget-why", bm.why);
    setText(root, "budget-buysoff", bm.buysOff !== null && bm.buysOff !== bm.why ? bm.buysOff : "");
    setText(root, "budget-approvalserror", bm.error !== null ? bm.error : "");
    // the reason a raise is off is said once on the card: in the check of a box where a raise was typed (it is announced there), else in the one line for both limits
    var typedLocked = (bm.budgetCheck.message !== "" && bm.budgetCheck.message === bm.raiseLocks.budget) || (bm.pctCheck.message !== "" && bm.pctCheck.message === bm.raiseLocks.maxOrder);
    setText(root, "budget-lock", ok && !typedLocked ? bm.lockLine : "");
    var el = one(root, "budget-notes");
    if (el) {
      el.innerHTML = bm.notes.map(function () { return '<li class="st-note" data-role="note"></li>'; }).join("");   // (fixed markup only: one empty row for each note; the engine's words are put in below)
      var q = bm.notes.slice();
      el.querySelectorAll("li").forEach(function (li) { var t = q.shift(); if (t !== undefined) li.textContent = t; });
    }
    setText(root, "budget-nocancel", bm.noCancelBudget !== null ? bm.noCancelBudget : ""); setText(root, "max-nocancel", bm.noCancelMaxOrder !== null ? bm.noCancelMaxOrder : "");
    setText(root, "budget-pending", bm.pending !== null ? bm.pending : "");
    setText(root, "max-pending", bm.pendingMaxOrder !== null ? bm.pendingMaxOrder : "");
    var cb = root.querySelector('[data-action="budget-cancel"]'), cm = root.querySelector('[data-action="max-cancel"]');
    setHidden(cb, !(bm.cancelRaise === true)); setOff(cb, off || bm.cancelAmount === null);
    setHidden(cm, !(bm.cancelMaxOrderRaise === true)); setOff(cm, off || bm.cancelPct === null);
    setText(root, "budget-now", ok ? "Now " + bm.budget : "");
    setText(root, "pct-now", ok ? "Now " + bm.pct : "");
    setText(root, "budget-check", bm.budgetCheck.message);
    setText(root, "pct-check", bm.pctCheck.message);
    ["budget", "pct"].forEach(function (f) { setOff(root.querySelector('[data-field="' + f + '"]'), off || !ok); });   // (this card's two boxes only: other cards have boxes of their own)
    setOff(root.querySelector('[data-action="budget-save"]'), off || !ok || bm.budgetCheck.ok !== true);
    setOff(root.querySelector('[data-action="max-save"]'), off || !ok || bm.pctCheck.ok !== true);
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

  // The Budget card's confirmations. A raise asks the model's own word in a box that starts empty; a lowering and a cancel are plain. Every one of them is built from the figures the card showed (never calculated).
  // what else the press does when a raise of that same limit is waiting (the engine's own figure of it): a lowering cancels it, a new raise replaces it and the 10 minutes start again
  function cancels(fig) { return fig === null ? "" : " The waiting raise to " + fig + " is cancelled."; }
  function replaces(fig) { return fig === null ? "" : " It replaces the waiting raise to " + fig + ", and the 10 minutes start again."; }
  function limitRows(now, next, what) { return [{label: "Now", value: now}, {label: what, value: next}]; }
  function budgetAsk(bm, ctx) {
    var c = bm.budgetCheck, next = c.amount === null ? NA : M.inrText(c.amount);
    if (c.raise === true) {
      var dlg = M.dialogFor("raise-budget", budgetView(ctx));
      return {title: "Raise the budget?", body: "The most real money approved orders may have at work at once rises to " + next + ". It takes effect 10 minutes after you confirm." + replaces(bm.pendingTo), rows: limitRows(bm.budget, next, "New budget"), typed: dlg.typed, confirmLabel: "Raise the budget"};
    }
    return {title: "Lower the budget?", body: "The most real money approved orders may have at work at once becomes " + next + ". It takes effect at once." + cancels(bm.pendingTo), rows: limitRows(bm.budget, next, "New budget"), typed: null, confirmLabel: "Lower the budget"};
  }
  function maxAsk(bm, ctx) {
    var c = bm.pctCheck, next = c.pct === null ? NA : M.pctText(c.pct);
    if (c.raise === true) {
      var dlg = M.dialogFor("raise-max-order", budgetView(ctx));
      return {title: "Raise the per-order limit?", body: "One order may then be up to " + next + " of the budget. It takes effect 10 minutes after you confirm." + replaces(bm.pendingMaxOrderTo), rows: limitRows(bm.pct, next, "New limit"), typed: dlg.typed, confirmLabel: "Raise the limit"};
    }
    return {title: "Lower the per-order limit?", body: "One order may then be up to " + next + " of the budget. It takes effect at once." + cancels(bm.pendingMaxOrderTo), rows: limitRows(bm.pct, next, "New limit"), typed: null, confirmLabel: "Lower the limit"};
  }
  function cancelBudgetAsk(bm) {
    return {title: "Cancel the waiting raise?", body: "The raise of the budget will not happen. The budget stays " + bm.budget + ".", rows: [{label: "Waiting raise", value: bm.pending === null ? NA : bm.pending}], typed: null, confirmLabel: "Yes, cancel the raise"};
  }
  function cancelMaxAsk(bm) {
    return {title: "Cancel the waiting raise?", body: "The raise of the per-order limit will not happen. The limit stays " + bm.pct + " of the budget.", rows: [{label: "Waiting raise", value: bm.pendingMaxOrder === null ? NA : bm.pendingMaxOrder}], typed: null, confirmLabel: "Yes, cancel the raise"};
  }

  publish("SettingsOrders", Object.freeze({BUDGET: BUDGET, paintBudget: paintBudget, budgetModel: budgetModel, budgetSig: budgetSig, typedOf: typedOf, clearBox: clearBox, budgetAsk: budgetAsk, maxAsk: maxAsk,
    cancelBudgetAsk: cancelBudgetAsk, cancelMaxAsk: cancelMaxAsk, ORDER: ORDER, ENABLE: ENABLE, cardHtml: cardHtml, paintOrder: paintOrder, paintEnable: paintEnable, orderModel: orderModel, enableModel: enableModel,
    orderSig: orderSig, enableSig: enableSig, orderAsk: orderAsk, enableAsk: enableAsk, disableAsk: disableAsk, disableSig: disableSig, STATE_OFF: STATE_OFF}));
})();
