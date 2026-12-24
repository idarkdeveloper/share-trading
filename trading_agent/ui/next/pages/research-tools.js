// The AI research page, part 3 (stage 9b, part 2): the position size and the trade cost, under the look-up. Part of the research page (research.js builds it and hands it the
// page's slots); the tools model (tools-model.js) decides every word and every figure shown, and this file draws them. Rules this file keeps:
//  - both tools only read. Nothing here places, offers or changes anything, and a read is asked only when its button is pressed (or Enter in its box): never while typing,
//    never when the page is drawn, never by itself again. One read per tool is out at a time, and a late answer (the page was left, or the account switched) draws nothing;
//  - what was typed is checked by the model first: a stock code outside the engine's pattern, or an amount that is not above zero, asks nothing and says why;
//  - the position size follows the view and never mixes accounts. While Practice is the account shown it is read from the practice side (deps.practiceSize) and the result
//    says "Sized on the practice account"; with no practice read handed in nothing is asked at all (the Live one is never used in its place). In Live it is read from the
//    Live side (the research service) and the result says which account that was, from the Live state the page already holds (with real orders on: the real Groww account);
//  - the trade cost is the engine's estimate for an amount: the same sum whichever account is shown, read through the research service;
//  - nothing is worked out here: every figure is a field of the engine's answer as the model formatted it, and the engine's own words (a reason, a basis, a refusal) are shown
//    unchanged and escaped;
//  - "Use in paper order" under a size is a plain link the model built: the practice order form with the stock and the shares filled in. It sends nothing.
//  - fill(symbol) puts a stock code in the size box and the focus on "Work out size" (the look-up card's "Position size", and the address "#research?size=SYM" that the
//    search dialog and an answer use: research.js reads it once and takes it out of the address). It asks nothing: the button still has to be pressed.
// create(env) is for tests and for research.js. env: {deps, alive(), root(), put(slot, html), now()}; deps: Research (size, costs), practiceSize(ticker), account().
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var Sec = link("Section", "../components/section.js"), F = link("Format", "../components/format.js"), Tools = link("ToolsModel", "./tools-model.js");

  var PRACTICE = "practice";
  var TITLES = {"rt-size": "Position size", "rt-cost": "Trade cost"};

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function esc(v) { return F.esc(F.shown(v)); }
  function section(id, body) { return Sec.html({id: id, title: TITLES[id], state: "ready", body: body}).replace("<h2 id=", '<h2 tabindex="-1" id='); }
  function facts(rows) { return '<dl class="rs-facts">' + rows.map(function (r) { return "<div><dt>" + esc(r.label) + "</dt><dd>" + esc(r.value) + "</dd></div>"; }).join("") + "</dl>"; }
  function said(text) { return '<p class="rs-note" role="status">' + esc(text) + "</p>"; }
  function problem(text) { return '<p class="rt-problem" role="status">' + esc(text) + "</p>"; }

  // ---- drawing: fixed text and escaped values only ----------------------------------------------------------------------------------------------------
  function sizeHtml(m) {
    if (m.state === "error") return '<p class="section-error">' + esc(m.message) + "</p>";
    var head = '<h3>' + (m.name ? esc(m.name) + " " : "") + '<span class="rs-sym">' + esc(m.symbol) + '</span></h3><p class="rt-account">' + esc(m.account) + ".</p>";
    if (m.state === "none") {
      return '<article class="rs-stock-card rt-result" data-size="none">' + head + '<p class="rt-none">' + esc(m.reason) + "</p>" + (m.rows.length ? facts(m.rows) : "") +
        (m.basis ? '<p class="rs-note">' + esc(m.basis) + "</p>" : "") + "</article>";
    }
    return '<article class="rs-stock-card rt-result" data-size="ready">' + head + facts(m.rows) + '<p class="rs-note">' + esc(m.basis) + "</p>" +
      (typeof m.handoff === "string" ? '<div class="rs-actions"><a class="rs-link" data-handoff="size" href="' + F.esc(m.handoff) + '">' + esc(Tools.USE_IN_ORDER) + '</a><span class="rs-note">' +
        esc(Tools.USE_NOTE) + "</span></div>" : "") + "</article>";
  }
  function costHtml(m) {
    if (m.state === "error") return '<p class="section-error">' + esc(m.message) + "</p>";
    var rows = m.rows.map(function (r) { return '<tr><th scope="row">' + esc(r.label) + '</th><td data-align="right">' + esc(r.buy) + '</td><td data-align="right">' + esc(r.sell) + "</td></tr>"; }).join("");
    var sums = [{label: "Amount", value: m.amount}, {label: "Round-trip total", value: m.total + " (" + m.totalRate + ")"}];
    if (m.charges !== null) sums.push({label: "Charges", value: m.charges + (m.chargesRate !== null ? " (" + m.chargesRate + ")" : "")});
    if (m.slippage !== null) sums.push({label: "Slippage assumed", value: m.slippage});
    return '<article class="rs-stock-card rt-result" data-cost="ready">' + facts(sums) + (rows ?
      '<div class="table-box rs-table rt-table" tabindex="0" role="region" aria-label="Charges to buy and to sell"><table><caption class="ov-sr">Charges to buy and to sell</caption><thead><tr><th scope="col">Charge</th>' +
      '<th scope="col" data-align="right">Buy</th><th scope="col" data-align="right">Sell</th></tr></thead><tbody>' + rows + "</tbody></table></div>" : "") +
      '<p class="rs-note">' + esc(m.model) + "</p></article>";
  }

  function create(env) {
    var deps = env.deps, Research = deps.Research;
    var size = null, cost = null, seq = 0, live = null;

    function inPractice() { return typeof deps.account === "function" && deps.account() === PRACTICE; }
    function el(sel) { var r = env.root(); return r ? r.querySelector(sel) : null; }
    function box(role) { return el('[data-role="' + role + '"]'); }
    function valueOf(role) { var b = box(role); return b && typeof b.value === "string" ? b.value : ""; }
    function reset() { size = {busy: false, asked: 0, note: "", symbol: "", practice: false, answer: null, error: null}; cost = {busy: false, asked: 0, note: "", answer: null, error: null}; }

    function shell() {
      return '<div class="rt-tools">' + section("rt-size", '<label class="rs-label" for="rt-size-q">NSE code</label>' +
        '<div class="rs-combo"><input id="rt-size-q" class="rs-input" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="20" data-role="size-input">' +
        '<button type="button" class="ov-button" data-action="size">Work out size</button></div><p class="rs-note">' + esc(Tools.SIZE_NOTE) + '</p><div data-slot="rt-size-out" aria-live="polite"></div>') +
        section("rt-cost", '<label class="rs-label" for="rt-cost-q">Amount in rupees</label>' +
        '<div class="rs-combo"><input id="rt-cost-q" class="rs-input" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" maxlength="14" data-role="cost-input">' +
        '<button type="button" class="ov-button" data-action="cost">Work out cost</button></div><p class="rs-note">' + esc(Tools.COST_NOTE) + '</p><div data-slot="rt-cost-out" aria-live="polite"></div>') + "</div>";
    }

    function paintSize() {
      var html = "";
      if (size.busy) html = said("Working out a size for " + size.symbol + "…");
      else if (size.note) html = problem(size.note);
      else if (size.error !== null) html = sizeHtml(Tools.failure(size.error));
      else if (size.answer !== null) html = sizeHtml(Tools.size(size.answer, Tools.sizedOn(size.practice ? PRACTICE : "live", live)));
      env.put("rt-size-out", html);
      var b = el('button[data-action="size"]'); if (b) b.disabled = size.busy;
    }
    function paintCost() {
      var html = "";
      if (cost.busy) html = said("Working out the cost…");
      else if (cost.note) html = problem(cost.note);
      else if (cost.error !== null) html = costHtml(Tools.failure(cost.error));
      else if (cost.answer !== null) html = costHtml(Tools.costs(cost.answer));
      env.put("rt-cost-out", html);
      var b = el('button[data-action="cost"]'); if (b) b.disabled = cost.busy;
    }

    // One read, asked by a press. The asking function is called once; the answer is dropped when the page was left or a newer start happened.
    function read(tool, ask, paint) {
      var mine = ++seq, p;
      tool.asked = mine; tool.busy = true; tool.note = ""; tool.answer = null; tool.error = null; paint();
      try { p = Promise.resolve(ask()); } catch (e) { p = Promise.reject(e); }
      return p.then(function (a) { return {answer: isObj(a) ? a : null, error: isObj(a) ? null : {}}; }, function (e) { return {answer: null, error: isObj(e) ? e : {}}; }).then(function (r) {
        if (!env.alive() || tool.asked !== mine || (tool !== size && tool !== cost)) return;
        tool.busy = false; tool.answer = r.answer; tool.error = r.error; paint();
      });
    }
    function askSize() {
      if (size.busy) return Promise.resolve();
      var typed = valueOf("size-input"), sym = Tools.symbol(typed), practice = inPractice();
      size.answer = null; size.error = null;
      if (Tools.viewOnly(typed)) { size.note = Tools.VIEW_ONLY; paintSize(); return Promise.resolve(); }   // a US, UK or Japan stock is never sized
      if (sym === null) { size.note = Tools.BAD_SYMBOL; paintSize(); return Promise.resolve(); }
      if (practice && typeof deps.practiceSize !== "function") { size.note = Tools.NO_PRACTICE_SIZE; paintSize(); return Promise.resolve(); }
      size.symbol = sym; size.practice = practice;
      return read(size, function () { return practice ? deps.practiceSize(sym) : Research.size(sym); }, paintSize);
    }
    function askCost() {
      if (cost.busy) return Promise.resolve();
      var amount = Tools.amount(valueOf("cost-input"));
      cost.answer = null; cost.error = null;
      if (amount === null) { cost.note = Tools.BAD_AMOUNT; paintCost(); return Promise.resolve(); }
      return read(cost, function () { return Research.costs(amount); }, paintCost);
    }

    // "Position size" on the look-up card: the stock code goes into the box and the focus to the button. Nothing is asked until the button is pressed.
    function fill(symbol) {
      var sym = Tools.symbol(symbol), b = box("size-input");
      if (sym === null || !b || size === null || size.busy) return false;
      b.value = sym; size.note = ""; size.answer = null; size.error = null; paintSize();
      focus();
      return true;
    }
    function focus() { var go = el('button[data-action="size"]'); if (go && typeof go.focus === "function") go.focus(); }

    function start() { reset(); seq++; live = null; env.put("rs-tools", shell()); paintSize(); paintCost(); }
    function stop() { seq++; if (size) { size.busy = false; size.asked = 0; } if (cost) { cost.busy = false; cost.asked = 0; } }   // an answer still on its way draws nothing
    function onState(res) { live = res; if (size && !size.busy && size.answer !== null && !size.practice) paintSize(); }   // (the Live account's name follows the Live state)
    function onClick(t) {
      var b = t.closest("button[data-action]"), act = b ? b.getAttribute("data-action") : null;
      if (act === "size") { if (b.disabled !== true) askSize(); return true; }
      if (act === "cost") { if (b.disabled !== true) askCost(); return true; }
      return false;
    }
    function onKey(e) {
      var t = e && e.target && typeof e.target.closest === "function" ? e.target : null;
      if (!t || e.key !== "Enter") return false;
      var which = t.closest('[data-role="size-input"]') ? "size" : t.closest('[data-role="cost-input"]') ? "cost" : null;
      if (which === null) return false;
      if (typeof e.preventDefault === "function") e.preventDefault();
      if (which === "size") askSize(); else askCost();
      return true;
    }

    return {start: start, stop: stop, onState: onState, onClick: onClick, onKey: onKey, fill: fill, focus: focus};
  }

  publish("ResearchTools", Object.freeze({create: create, TITLES: TITLES}));
})();
