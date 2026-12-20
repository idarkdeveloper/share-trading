// The Tools and Read-only settings cards of Settings (stage 9, part C): the Claude step of the pre-market check (its own Save, drawn with the general cards' switch), the two things the person presses (run the
// pre-market check now, forget seen deals), the result of the check in words, and the card of what this page shows and cannot change (each setting with how it is changed, the connections, the one sentence about the
// command line that tests the Groww connection). This file draws and words; it sends nothing and reads nothing from the engine: settings.js makes the reads, the one guarded send and the poll. Rules this file keeps:
//  - Run and Forget are off with the engine's own reason while trading is stopped or not known (the server refuses both); each asks one confirmation (its words are the settings model's) and Stop is inside it;
//  - the result of the check is the engine's own answer in words: each step is Passed, Failed or Skipped by the step's own flags, the counts and details are the engine's, and the buy block is the engine's own text.
//    The verdict is the engine's own line and level (its tone: red for bad, green only for a line the engine calls ok); a failed count never sits under an ok line and a run in which nothing was really checked is never
//    called passed or ok: the card shows the engine's line for it, or says "Nothing was checked (N skipped), so this is not a pass." when the engine's line does not. When the engine does not say whether buys are paused, the card says
//    where that is shown (System health), and states nothing of its own;
//  - what the Read-only card shows comes from the engine's saved settings and connections through the settings model; a missing answer reads Not available; there is no control on it (no way to test the Groww
//    connection from here: the sentence says which command to run on the server);
//  - the markup written here is fixed text only; every engine text goes through textContent (an element is found by its role, never by an engine text); a text that has not changed is not set again, so a poll that
//    finds the same answer changes nothing on screen.
// ctx = {state, stopView, busy, msgs: {run, forget}, errors: {state}, integ: {answer, error, reading}, now}
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's own objects: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var Sec = link("Section", "../components/section.js"), M = link("SettingsModel", "./settings-model.js"), Gen = link("SettingsGeneral", "./settings-general.js");

  var TOOLS = "st-tools", READONLY = "st-readonly";
  var TONES = ["profit", "loss", "warning", "none"];
  var NA = M.NA;
  var RUN_HELP = "The check reads NSE, BSE, Yahoo and, with a saved token, Groww (read only, no new login). It places no order. If a check fails, new automatic buys are paused until a check passes. With real orders on, from 09:10 on a trading day new automatic buys also wait until a check has passed that day.";
  var FORGET_HELP = "Deletes the list of deals already seen, the recommendations made so far and the Live account curve. The practice account and its curve are kept. It cannot be undone.";
  var GROWW_CHECK = "Use python -m trading_agent groww-check on the server (it may use one Groww login).";
  var LOADING = "Reading the last result from the engine…";

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function tone(t) { return TONES.indexOf(t) >= 0 ? t : "none"; }

  // ---- fixed markup ---------------------------------------------------------------------------------------------------------------------------------
  function gate(prefix, inner) {
    return '<p class="st-fail" data-role="' + prefix + '-error" hidden></p><button type="button" class="st-retry" data-retry="st-' + prefix + '" hidden>Try again</button><div data-role="' + prefix + '-live">' + inner + "</div>";
  }
  function toolsBody() {
    return gate("tools",
      '<p class="st-lead">Things you press yourself. Each one asks you to confirm first, and Stop is inside every confirmation.</p>' +
      '<div class="st-block"><h3 class="st-sub">The Claude step of the check</h3>' + Gen.checksBlock() + "</div>" +
      '<div class="st-block"><h3 class="st-sub">Run the pre-market check</h3><p class="st-help">' + RUN_HELP + '</p><p class="st-why" data-role="run-why" aria-live="polite"></p>' +
      '<div class="st-actions"><button type="button" class="st-save" data-action="run-check">Run the pre-market check now</button><button type="button" class="st-back" data-action="integ-read">Read the result again</button></div>' +
      '<p class="st-msg" data-role="run-message" aria-live="polite"></p>' +
      '<div class="st-result" data-role="run-result" aria-live="polite"><p class="st-line" data-role="run-running"></p><p class="st-line st-strong" data-role="run-state"></p><p class="st-note" data-role="run-ran"></p>' +
      '<p class="st-line" data-role="run-counts"></p><ul class="st-steps" data-role="run-steps"></ul><p class="st-line" data-role="run-buys"></p><p class="st-why" data-role="integ-note"></p></div></div>' +
      '<div class="st-block"><h3 class="st-sub">Forget seen deals</h3><p class="st-help" data-role="forget-help">' + FORGET_HELP + '</p><p class="st-why" data-role="forget-why" aria-live="polite"></p>' +
      '<div class="st-actions"><button type="button" class="st-back" data-action="forget-seen">Forget seen deals</button></div><p class="st-msg" data-role="forget-message" aria-live="polite"></p></div>');
  }
  function readOnlyBody() {
    return gate("readonly",
      '<p class="st-lead">What the dashboard shows and cannot change. Each line says how it is changed.</p><ul class="st-ro" data-role="ro-rows"></ul>' +
      '<h3 class="st-sub">Connections</h3><ul class="st-ro st-conn" data-role="ro-conn"></ul>' +
      '<h3 class="st-sub">Groww connection</h3><p class="st-line" data-role="ro-groww">' + GROWW_CHECK + "</p>");
  }
  function cardHtml(id) {
    if (id === TOOLS) return Sec.html({id: TOOLS, title: "Tools", state: "ready", body: toolsBody()});
    if (id === READONLY) return Sec.html({id: READONLY, title: "Read-only settings", state: "ready", body: readOnlyBody()});
    return "";
  }
  function rowHtml() { return '<li class="st-ro-row"><p class="st-label" data-role="ro-label"></p><p class="st-line" data-role="ro-value"></p><p class="st-help" data-role="ro-how"></p></li>'; }
  function stepHtml() { return '<li class="st-step"><span class="st-step-name" data-role="step-name"></span> <span class="st-step-word" data-role="step-word"></span> <span class="st-step-detail" data-role="step-detail"></span></li>'; }

  // ---- small helpers: every engine text goes through setText -----------------------------------------------------------------------------------------
  // the elements that carry a role, an action or a retry: the one look at the page that settings.js makes (the general cards' index, which also holds their fields) or, when none is handed over, this file's own
  function index(root, looked) {
    if (looked !== undefined) return looked.items;
    var items = [];
    root.querySelectorAll("[data-role], [data-action], [data-retry]").forEach(function (n) { items.push({el: n, role: n.getAttribute("data-role"), act: n.getAttribute("data-action"), retry: n.getAttribute("data-retry")}); });
    return items;
  }
  function find(ix, test) { var m = ix.filter(test).pop(); return m === undefined ? null : m.el; }
  function one(ix, role) { return find(ix, function (x) { return x.role === role; }); }
  function setText(n, text) { if (n === null) return; var t = typeof text === "string" ? text : ""; if (n.textContent !== t) n.textContent = t; }
  function setTone(n, t) { if (n !== null && n.getAttribute("data-tone") !== tone(t)) n.setAttribute("data-tone", tone(t)); }
  function setHidden(n, hide) { if (!n) return; if (hide) n.setAttribute("hidden", ""); else n.removeAttribute("hidden"); }
  function setOff(n, off) { if (n !== null && n.disabled !== (off === true)) n.disabled = off === true; }
  function paintGate(ix, prefix, ready, error) {
    var fail = one(ix, prefix + "-error"), live = one(ix, prefix + "-live"), retry = find(ix, function (x) { return x.retry === "st-" + prefix; });
    setText(fail, error === null ? "Reading this from the engine…" : "Could not load this. " + error);
    setHidden(fail, ready);
    setHidden(retry, ready || error === null);
    setHidden(live, !ready);
  }
  function paintMessage(n, msg) {
    if (n === null) return;
    setText(n, isObj(msg) && typeof msg.text === "string" ? msg.text : "");
    setTone(n, isObj(msg) ? msg.tone : "none");
  }
  // a list written again only when the number of its rows changes (the words are put in below, row by row)
  function listRows(el, count, rowMarkup) {
    if (el === null) return [];
    if (el.querySelectorAll("li").length !== count) el.innerHTML = Array.from({length: count}, function () { return rowMarkup; }).join("");   // (fixed markup only: one empty row each)
    return el.querySelectorAll("li");
  }

  // ---- the two presses: what each model says, and the one compared signature ---------------------------------------------------------------------------
  function integOf(ctx) { return isObj(ctx.integ) ? ctx.integ : {answer: null, error: null, reading: false}; }
  var UNREAD = "The result could not be read. Use Read the result again.";
  var RUN_UNREAD = "The result of the check could not be read, so it is not known whether one is running. Run stays off until the result has been read. Use Read the result again.";
  function runModel(ctx) {
    var ck = M.checks(ctx.state, ctx.stopView), integ = integOf(ctx), answer = integ.answer, unread = integ.error !== null;   // a failed read leaves the old answer in place, but it is doubtful now: never a reason to say a check runs, never a reason to allow a press
    var running = isObj(answer) && answer.running === true;
    var can = ck.runCheck.available === true && !running && !unread;
    return {can: can, running: running, why: ck.runCheck.available !== true ? ck.runCheck.why : unread ? RUN_UNREAD : running ? "A check is already running." : "", sig: JSON.stringify(["run", M.stopState(ctx.state, ctx.stopView), ck.runCheck, ck.claude, ck.needsReal, unread])};
  }
  function forgetModel(ctx) {
    var ck = M.checks(ctx.state, ctx.stopView);
    return {can: ck.forget.available === true, why: ck.forget.why, sig: JSON.stringify(["forget", M.stopState(ctx.state, ctx.stopView), ck.forget, ck.needsReal])};
  }

  // ---- painting -----------------------------------------------------------------------------------------------------------------------------------------
  function paintResult(ix, ctx) {
    var integ = integOf(ctx), v = M.integration(integ.answer, ctx.now), loading = integ.answer === null && integ.error === null;
    setText(one(ix, "run-running"), integ.error === null ? v.runningLine : "");   // after a failed read nothing is said about a check running
    setText(one(ix, "run-state"), loading ? LOADING : v.verdict); setTone(one(ix, "run-state"), loading ? "none" : v.tone);
    setText(one(ix, "run-ran"), v.ranAt);
    setText(one(ix, "run-counts"), v.counts === NA ? "" : v.counts);
    setText(one(ix, "run-buys"), loading ? "" : v.buys); setTone(one(ix, "run-buys"), v.buysTone);
    setText(one(ix, "integ-note"), integ.error === null ? "" : UNREAD + " What the engine said: " + integ.error + (integ.answer === null ? "" : " What is shown is from an earlier read."));
    var rows = listRows(one(ix, "run-steps"), v.steps.length, stepHtml()), q = v.steps.slice();
    rows.forEach(function (li) {
      var s = q.shift();
      if (s === undefined) return;
      setText(li.querySelector('[data-role="step-name"]'), s.name); setText(li.querySelector('[data-role="step-word"]'), s.word); setText(li.querySelector('[data-role="step-detail"]'), s.detail); setTone(li, s.tone);
    });
    setOff(find(ix, function (x) { return x.act === "integ-read"; }), integ.reading === true);
  }
  function paintTools(ix, ctx) {
    var ready = isObj(ctx.state), msgs = isObj(ctx.msgs) ? ctx.msgs : {};
    paintGate(ix, "tools", ready, ctx.errors.state);
    paintMessage(one(ix, "run-message"), msgs.run); paintMessage(one(ix, "forget-message"), msgs.forget);
    if (!ready) return;
    var rm = runModel(ctx), fm = forgetModel(ctx), off = ctx.busy !== null;
    setText(one(ix, "run-why"), rm.why); setText(one(ix, "forget-why"), fm.why);
    setOff(find(ix, function (x) { return x.act === "run-check"; }), off || !rm.can); setOff(find(ix, function (x) { return x.act === "forget-seen"; }), off || !fm.can);
    paintResult(ix, ctx);
  }
  function paintReadOnly(ix, ctx) {
    var ready = isObj(ctx.state);
    paintGate(ix, "readonly", ready, ctx.errors.state);
    if (!ready) return;
    var rows = M.readOnly(ctx.state, ctx.stopView), conn = M.connections(ctx.state);
    var q = rows.slice();
    listRows(one(ix, "ro-rows"), rows.length, rowHtml()).forEach(function (li) {
      var r = q.shift();
      if (r === undefined) return;
      setText(li.querySelector('[data-role="ro-label"]'), r.label); setText(li.querySelector('[data-role="ro-value"]'), r.value); setText(li.querySelector('[data-role="ro-how"]'), r.how);
    });
    var c = conn.slice();
    listRows(one(ix, "ro-conn"), conn.length, "<li></li>").forEach(function (li) { var r = c.shift(); if (r !== undefined) setText(li, r.label + ": " + r.value); });
  }
  // one look at the page for both cards (every element of these two cards is found by its role, never by an address or a text from outside)
  function paint(root, ctx, looked) {
    var ix = index(root, looked);
    paintTools(ix, ctx);
    paintReadOnly(ix, ctx);
  }

  publish("SettingsTools", Object.freeze({TOOLS: TOOLS, READONLY: READONLY, cardHtml: cardHtml, paint: paint, runModel: runModel, forgetModel: forgetModel}));
})();
