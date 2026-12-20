// The Safeguards card of Settings (stage 9, part C): one row for each safeguard the engine's saved settings file lists, a switch of two buttons (On protects, Off removes the protection), and the one Save that
// sends only the rows the person changed. This file draws and words; it sends nothing and reads nothing: settings.js makes the reads and the one guarded send. Rules this file keeps:
//  - every row, its words and its saved position come from the engine's own saved-file rows (through the settings model); the memory's copy of a setting is never drawn; which position is the less safe one is
//    the engine's own (the row's on and on_value), so the two safeguards that are less safe switched ON are handled as every other; this file holds no table of safeguards;
//  - a save that moves any safeguard to its less safe position asks for the word the model names (typed in an empty box, never kept or pre-filled); a save that only moves safeguards to their safe position asks
//    one plain confirmation; an armed file adds the confirmation with the word for real orders after it; Stop is inside every confirmation (no 'emergency' option is ever given);
//  - what the card shows (every row and its words, the flags that decide the words, the stop, the real-orders flag) is in one signature, and what the confirmation shows is built from the same model, so
//    settings.js can compare the two readings and send nothing when they differ;
//  - the markup written here is fixed text only; every engine text goes through textContent (an element is found by its role or its place in the list, never by an engine text).
// ctx = {state, stopView, picks: [{env, want}], pickDropped (a pick was dropped because the saved position changed: one line says so), busy, msgs: {safeguards}, errors: {state}}
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's own objects: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var Sec = link("Section", "../components/section.js"), M = link("SettingsModel", "./settings-model.js");

  var SAFE = "st-safeguards";
  var TONES = ["profit", "loss", "warning", "none"];
  var LEAD = "Each safeguard protects against a loss. On always means protected, and Off removes that protection. This card has its own Save.";
  var DROPPED = "A safeguard you had picked was changed elsewhere, so that pick was dropped. Check the card and pick again if you still want it.";
  var REAL_BODY = "Automatic trading and real Groww orders are on, or could not be confirmed off, so the engine asks for this word before it saves anything, even a change that only makes a safeguard safer. Type the word to confirm.";

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function tone(t) { return TONES.indexOf(t) >= 0 ? t : "none"; }
  function cap(t) { return typeof t === "string" && t.length > 0 ? t.charAt(0).toUpperCase() + t.slice(1) : ""; }

  // ---- fixed markup ---------------------------------------------------------------------------------------------------------------------------------
  function body() {
    return '<p class="st-fail" data-role="safeguards-error" hidden></p><button type="button" class="st-retry" data-retry="st-safeguards" hidden>Try again</button>' +
      '<div data-role="safeguards-live">' +
      '<p class="st-lead">' + LEAD + "</p>" +
      '<p class="st-why" data-role="sg-why"></p><p class="st-why" data-role="sg-lock"></p>' +
      '<p class="st-why" data-role="sg-dropped" aria-live="polite"></p>' +
      '<ul class="st-sg-list" data-role="sg-rows"></ul>' +
      '<p class="st-line" data-role="sg-summary" aria-live="polite"></p>' +
      '<div class="st-actions"><button type="button" class="st-save" data-action="safeguards-save">Save safeguards</button></div>' +
      '</div><p class="st-msg" data-role="safeguards-message"></p>';
  }
  function cardHtml() { return Sec.html({id: SAFE, title: "Safeguards", state: "ready", body: body()}); }
  // one row: its words (every one set later by textContent), then the two buttons; the ids are numbers, so a group names itself by its heading and is described by the lines under it
  function rowHtml(i) {
    var id = function (what) { return "st-sg-" + what + "-" + i; };
    return '<li class="st-sg">' +
      '<p class="st-sg-name" id="' + id("name") + '" data-role="sg-name"></p><p class="st-sg-guards" id="' + id("guards") + '" data-role="sg-guards"></p><p class="st-sg-saved" id="' + id("saved") + '" data-role="sg-saved"></p>' +
      '<p class="st-sg-means" id="' + id("means") + '" data-role="sg-means"></p><p class="st-sg-flip" id="' + id("flip") + '" data-role="sg-flip"></p><p class="st-sg-note" id="' + id("note") + '" data-role="sg-note"></p>' +
      '<div class="st-sg-pick" role="group" aria-labelledby="' + id("name") + '" aria-describedby="' + [id("guards"), id("saved"), id("means"), id("flip"), id("note")].join(" ") + '">' +
      '<button type="button" class="st-sgb" data-want="on" aria-pressed="false"></button><button type="button" class="st-sgb" data-want="off" aria-pressed="false"></button></div>' +
      '<p class="st-sg-will" id="' + id("will") + '" data-role="sg-will" aria-live="polite"></p></li>';
  }

  // ---- small helpers: every engine text goes through setText --------------------------------------------------------------------------------------------
  function one(root, role) { return root.querySelector('[data-role="' + role + '"]'); }
  function setText(root, role, text) { var n = one(root, role); if (n) n.textContent = typeof text === "string" ? text : ""; }
  function setHidden(n, hide) { if (!n) return; if (hide) n.setAttribute("hidden", ""); else n.removeAttribute("hidden"); }
  function setOff(n, off) { if (n) n.disabled = off === true; }
  function paintGate(root, ready, error) {
    var fail = one(root, "safeguards-error"), live = one(root, "safeguards-live"), retry = root.querySelector('[data-retry="st-safeguards"]');
    if (fail) fail.textContent = error === null ? "Reading this from the engine…" : "Could not load this. " + error;
    setHidden(fail, ready);
    setHidden(retry, ready || error === null);
    setHidden(live, !ready);
  }

  // ---- the model, the same call everywhere ------------------------------------------------------------------------------------------------------------
  function model(ctx) { return M.safeguards(ctx.state, ctx.stopView, ctx.picks); }
  function stoppedNow(ctx) { return M.stopState(ctx.state, ctx.stopView) === "stopped"; }
  // everything the card shows and the confirmations say: the rows with their words and what a pick writes, the raw rows and the flags that decide the words (the saved file's two real-order flags, the running engine's
  // flag), and the stop. A save that only switches ON is held back by a stop that appears and by nothing else about the stop (it is allowed whatever the stop says, so a stop that merely becomes not known does not
  // change what it was shown); a save that switches OFF compares the stop and its words in full.
  function sig(sm, ctx) {
    var s = isObj(ctx.state) ? ctx.state : {}, st = isObj(s.settings) ? s.settings : {}, view = isObj(ctx.stopView) ? [ctx.stopView.known, ctx.stopView.halted] : null;
    var rows = sm.rows.map(function (r) { return [r.env, r.setting, r.label, r.guards, r.on, r.onValue, r.picked, r.changed, r.canChange, r.inverted, r.note, r.flip]; });
    var stop = sm.needsOff ? [sm.why, sm.disabledOff, M.stopState(ctx.state, ctx.stopView), view] : stoppedNow(ctx);
    return JSON.stringify([ctx.pickDropped === true, sm.available, sm.available ? "" : sm.why, rows, sm.changes, sm.needsOff, sm.needsReal, sm.weakening, sm.switchOn, sm.liveOrders,
      Array.isArray(st.safeguards_persisted) ? st.safeguards_persisted : null, [st.real_orders_persisted, st.auto_trade_persisted, st.auto_trade_mixed, st.mode], s.live_orders, stop]);
  }

  // ---- painting -----------------------------------------------------------------------------------------------------------------------------------------
  function paintRow(li, r, off) {
    setText(li, "sg-name", cap(r.label));
    setText(li, "sg-guards", r.guards === "" ? "" : "What it guards: " + r.guards);
    setText(li, "sg-saved", "Saved: " + (r.detail === "" ? r.word : r.detail));   // (a row that is not known says the engine's one sentence, once)
    setText(li, "sg-means", "");
    setText(li, "sg-flip", r.flip); setText(li, "sg-note", r.note);
    setText(li, "sg-will", r.direction === "off" ? "Will be switched off when you save." : r.direction === "on" ? "Will be switched on when you save." : r.on === null ? "Not known. Nothing changes for this one unless you pick On or Off." : "");
    li.setAttribute("data-tone", tone(r.tone)); li.setAttribute("data-changed", r.changed ? "yes" : "no");
    li.querySelectorAll("button").forEach(function (b) {
      var on = b.getAttribute("data-want") === "on";
      b.setAttribute("data-sg", r.env);
      b.textContent = on ? "On (protects)" : "Off";
      b.setAttribute("aria-pressed", r.picked === on ? "true" : "false");
      setOff(b, off || !r.canChange || (!on && r.offDisabled));
    });
  }
  function paint(root, ctx) {
    var ready = isObj(ctx.state);
    paintGate(root, ready, ctx.errors.state);
    var msg = ctx.msgs.safeguards, m = one(root, "safeguards-message");
    if (m) { m.textContent = isObj(msg) && typeof msg.text === "string" ? msg.text : ""; m.setAttribute("data-tone", isObj(msg) ? tone(msg.tone) : "none"); }
    if (!ready) return;
    var sm = model(ctx), off = ctx.busy !== null;
    setText(root, "sg-why", sm.why); setText(root, "sg-lock", sm.lockLine); setText(root, "sg-dropped", ctx.pickDropped === true ? DROPPED : ""); setText(root, "sg-summary", sm.available ? sm.summary : "");
    var el = one(root, "sg-rows");
    if (el) {   // the rows are written again only when the list of safeguards is another one (a button the person is on keeps its focus while the words around it change)
      var built = sm.rows.map(function (r) { return r.env; }).join("\n");
      if (el.getAttribute("data-built") !== built || el.querySelectorAll("li").length !== sm.rows.length) {
        el.innerHTML = sm.rows.map(function (r, i) { return rowHtml(i); }).join("");   // (fixed markup only: one empty row for each safeguard; the words are put in below)
        el.setAttribute("data-built", built);
      }
      var q = sm.rows.slice();
      el.querySelectorAll("li").forEach(function (li) { var r = q.shift(); if (r !== undefined) paintRow(li, r, off); });
    }
    setOff(root.querySelector('[data-action="safeguards-save"]'), off || sm.canSave !== true);
  }

  // ---- the confirmations ------------------------------------------------------------------------------------------------------------------------------------
  // one line of a confirmation: the name, the position it was in, and what the new position means for what it guards
  function effect(c) {
    var guards = c.guards === "" ? "" : (c.direction === "off" ? " No longer guards: " : " Guards again: ") + c.guards + ".";
    return cap(c.label) + ". Now: " + c.was + "." + guards + (c.inverted ? " In the settings file this is saved as " + (c.direction === "off" ? "on" : "off") + "." : "");
  }
  function changedRows(sm, ctx) {
    var stop = stoppedNow(ctx) ? [{label: "Trading", value: "Stopped"}] : [];
    return stop.concat(sm.changed.map(function (c) { return {label: c.direction === "off" ? "Switch off" : "Switch on", value: effect(c)}; }));
  }
  function onOff(v) { return v === true ? "On" : v === false ? "Off" : "Not known"; }
  // The confirmations, in the order they are asked: the safeguards one (the word that the model names when anything goes to its less safe position, else a plain one), then the real-orders one when the saved file
  // is armed. There is never a value, a default or a placeholder for a box; Stop stays reachable inside each (no 'emergency' option is given). Each entry says what it is (key) and holds the dialog's options.
  function asks(sm, ctx) {
    var list = [];
    if (sm.needsOff) {
      var also = sm.switchOn.length > 0 ? " It also switches on: " + sm.onList + "." : "";
      list.push({key: "off", options: {title: "Switch off " + sm.offNames + "?", body: "This moves what is listed below to its less safe position, so it stops protecting you." + also + " Type the word to confirm, or leave them on.",
        rows: changedRows(sm, ctx), typed: M.dialogFor("off").typed, confirmLabel: "Switch off"}});
    } else {
      list.push({key: "plain", options: {title: "Switch on " + sm.onNames + "?", body: "This moves what is listed below to its safe position. No word is needed.", rows: changedRows(sm, ctx), typed: null, confirmLabel: "Switch on"}});
    }
    if (sm.needsReal === true) {
      list.push({key: "real", options: {title: "Save while real orders may be placed by the agent?", body: REAL_BODY, rows: [{label: "Real orders (saved file or running engine)", value: onOff(M.realOrders(ctx.state))}, {label: "Safeguards", value: sm.summary}],
        typed: M.dialogFor("real", ctx.stopView).typed, confirmLabel: "Save with real orders"}});
    }
    return list;
  }

  publish("SettingsSafeguards", Object.freeze({SAFE: SAFE, cardHtml: cardHtml, paint: paint, model: model, sig: sig, asks: asks}));
})();
