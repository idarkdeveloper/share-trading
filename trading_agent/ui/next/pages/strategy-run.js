// The Run buttons of the Strategy lab (stage 9c): one closed block under the heading of each of the four tools, with the tool's choices and its button. The words, the limits and what the
// engine's lists mean come from strategy-run-model.js; the page (strategy.js) hands this file each good read of the state and mounts the blocks into its sections.
//  - A press asks once (the shell's confirmation), then sends once. Nothing here is tried again, and nothing is started by a timer or by opening the page.
//  - Three answers to a start: started (followed by its number and start time until the engine's lists say how it ended), refused (the engine's own words), and not known (no usable answer):
//    then the page says so, reads the state again and keeps the button off until a read that began after the answer has come.
//  - A block is one element for as long as the page is shown. A section that is drawn again gets the same element back, so what was typed and where the person was typing stay.
//  - The choices and the runs being followed are kept in memory only, until the browser page is closed or loaded again.
// create(deps): {Service, Model, Dialog, Toast, doc, now, reload(): reads the state again, isOpen(key)}. For the page: see(raw, at), around(slotId, draw, find), wantsFast(), has(slotId), reset().
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;
  var START = {factor_backtest: "runFactorBacktest", signal_lab: "runSignalLab", screen: "runScreen", backtest: "runDeals"};
  var ASKED = "Waiting for the engine's answer…", STARTED = "Started. The result appears here when it ends.";
  var UNKNOWN = "No clear answer came, so the dashboard does not know whether the run started. Reading the list of runs…";

  function create(deps) {
    var M = deps.Model, raw = null, blocks = {}, mem = {};
    M.KINDS.forEach(function (k) { mem[k] = {values: M.defaults(k), errors: {}, busy: false, run: null, unsure: null, note: null}; });   // note: {text, tone}

    function kindOf(slotId) { return M.KINDS.filter(function (k) { return M.TOOLS[k].slot === slotId; })[0] || null; }
    function fid(kind, f) { return "sg-run-" + kind.replace("_", "-") + "-" + f.replace("_", "-"); }

    // ---- drawing -----------------------------------------------------------------------------------------------------------------
    function options(list, chosen) { return list.map(function (o) { return '<option value="' + F.esc(o[0]) + '"' + (o[0] === chosen ? " selected" : "") + ">" + F.esc(o[1]) + "</option>"; }).join(""); }
    function people(chosen) {
      var names = M.followed(raw), list = (names.length ? [[M.ALL, "All followed investors"]] : []).concat(names.map(function (n) { return [n, n]; }), [[M.OTHER, "Another name…"]]);
      return {html: options(list, chosen), keys: list.map(function (o) { return o[0]; })};
    }
    function field(kind, f) {
      var id = fid(kind, f.id), v = mem[kind].values[f.id], attrs = ' id="' + id + '" data-run-field="' + f.id + '" aria-describedby="' + id + '-note"', control;
      if (f.type === "tick") return '<div class="sg-field sg-field-tick" data-field="' + f.id + '"><label><input type="checkbox"' + attrs + (v === true ? " checked" : "") + "> " + F.esc(f.label) + '</label><p class="sg-field-note" id="' + id + '-note"></p></div>';
      if (f.type === "list" || f.type === "who") control = "<select" + attrs + ">" + (f.type === "who" ? people(v).html : options(f.options, v)) + "</select>";
      else control = '<input type="text" autocomplete="off" spellcheck="false"' + (f.type === "text" ? "" : ' inputmode="' + (f.type === "whole" ? "numeric" : "decimal") + '"') + ' maxlength="' + (f.max || 10) + '"' + attrs + ' value="' + F.esc(v) + '">';
      return '<div class="sg-field" data-field="' + f.id + '"><label for="' + id + '">' + F.esc(f.label) + "</label>" + control + '<p class="sg-field-note" id="' + id + '-note"></p></div>';
    }
    function make(kind) {
      var t = M.TOOLS[kind], el = deps.doc.createElement("div"), key = "run-" + kind.replace("_", "-");
      el.setAttribute("class", "sg-run"); el.setAttribute("data-run", kind);
      el.innerHTML = '<details class="sg-fold" data-fold="' + key + '"' + (deps.isOpen(key) ? " open" : "") + '><summary><span data-run-title></span></summary><div class="sg-fields">' +
        t.fields.map(function (f) { return field(kind, f); }).join("") + '</div><div class="sg-actions"><button type="button" class="ov-button" data-run-start="' + kind + '"></button></div></details>' +
        '<p class="sg-run-note" role="status" data-run-note></p>';
      el.addEventListener("input", function (e) { typed(kind, e); });
      el.addEventListener("change", function (e) { typed(kind, e); });
      el.addEventListener("click", function (e) {
        var b = e.target && typeof e.target.closest === "function" ? e.target.closest("button[data-run-start]") : null;
        if (b && b.disabled !== true) press(kind);
      });
      return el;
    }
    function text(el, sel, words) { var n = el.querySelector(sel); if (n && n.textContent !== words) n.textContent = words; }
    // the parts that change; the controls themselves are never drawn again (but for the followed investors, when the engine's list of them changes)
    function paint(kind) {
      var el = blocks[kind], m = mem[kind], t = M.TOOLS[kind];
      if (!el) return;
      var going = m.run !== null || M.running(raw, kind) !== null, off = going || m.busy || m.unsure !== null, b = el.querySelector("button[data-run-start]");
      text(el, "[data-run-title]", M.resultAt(raw, kind) === null ? "Run it" : "Run again");
      text(el, "button[data-run-start]", going ? "Running" : "Run the " + t.name.toLowerCase());
      if (b) b.disabled = off;
      t.fields.forEach(function (f) {
        var box = el.querySelector('[data-field="' + f.id + '"]'), input = el.querySelector('[data-run-field="' + f.id + '"]'), bad = m.errors[f.id] || null;
        if (f.type === "who" && input) {
          var p = people(m.values.who), sign = p.keys.join("\n");
          if (p.keys.indexOf(m.values.who) < 0) { m.values.who = p.keys[0]; p = people(m.values.who); }
          if (input.getAttribute("data-names") !== sign) { input.innerHTML = p.html; input.value = m.values.who; input.setAttribute("data-names", sign); }
        }
        if (f.id === "other" && box) box.hidden = m.values.who !== M.OTHER;
        text(el, "#" + fid(kind, f.id) + "-note", bad || f.hint || "");
        if (box) { if (bad) box.setAttribute("data-bad", "true"); else box.removeAttribute("data-bad"); }
        if (input) { if (bad) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid"); }
      });
      var note = el.querySelector("[data-run-note]");
      text(el, "[data-run-note]", m.note ? m.note.text : "");
      if (note) { note.setAttribute("data-tone", m.note ? m.note.tone : "none"); note.hidden = !m.note; }
    }

    // ---- what the person does ----------------------------------------------------------------------------------------------------
    function typed(kind, e) {
      var t = e && e.target, id = t && typeof t.getAttribute === "function" ? t.getAttribute("data-run-field") : null, m = mem[kind];
      if (id === null || !Object.prototype.hasOwnProperty.call(m.values, id)) return;
      var v = t.getAttribute("type") === "checkbox" ? t.checked === true : String(t.value);
      if (m.values[id] === v) return;
      m.values[id] = v; delete m.errors[id];
      if (id === "who") delete m.errors.other;
      paint(kind);
    }
    function say(kind, words, tone) { mem[kind].note = words === null ? null : {text: words, tone: tone}; }

    function press(kind) {
      var m = mem[kind], t = M.TOOLS[kind];
      if (m.busy || m.run !== null || m.unsure !== null || M.running(raw, kind) !== null) return Promise.resolve();
      var c = M.check(kind, m.values);
      m.errors = c.ok ? {} : c.errors;
      say(kind, null);
      if (!c.ok) {
        paint(kind);
        var first = t.fields.filter(function (f) { return m.errors[f.id]; })[0], el = blocks[kind], input = first && el ? el.querySelector('[data-run-field="' + first.id + '"]') : null;
        if (input) input.focus();
        return Promise.resolve();
      }
      m.busy = true; paint(kind);
      return Promise.resolve(deps.Dialog.open(M.confirm(kind, c.choices, raw, deps.now()))).then(function (yes) {
        if (yes !== true) { m.busy = false; paint(kind); back(kind); return undefined; }
        say(kind, ASKED, "none"); paint(kind);
        return send(kind, c.choices);
      }, function () { m.busy = false; paint(kind); });
    }
    function back(kind) { var el = blocks[kind], b = el ? el.querySelector("button[data-run-start]") : null; if (b) b.focus(); }   // the button was off while the question was open, so the dialog could not give it the focus back

    function send(kind, choices) {
      var m = mem[kind], call;
      try { call = Promise.resolve(deps.Service[START[kind]](choices)); } catch (e) { call = Promise.reject({status: 0, message: "The run could not be sent.", notSent: true}); }
      return call.then(function (a) {
        if (a.started === true) { m.run = {kind: kind, id: a.id, startedAt: a.startedAt, since: deps.now()}; say(kind, STARTED, "none"); }
        else say(kind, "Not started. " + a.message, "warning");
      }, function (e) {
        var err = e !== null && typeof e === "object" ? e : {}, words = typeof err.message === "string" && err.message !== "" ? err.message : "The engine gave no reason.";
        if (err.notSent === true || (typeof err.status === "number" && err.status >= 400 && err.status < 500)) say(kind, "Not started. " + words, "warning");
        else { m.unsure = deps.now(); say(kind, UNKNOWN, "warning"); }
      }).then(function () { m.busy = false; paint(kind); deps.reload(); });
    }

    // ---- what the page tells it ----------------------------------------------------------------------------------------------------
    // A good read of the state, and the time that read began: only a read that began after an answer can say anything about it.
    function see(state, at) {
      raw = state;
      M.KINDS.forEach(function (kind) {
        var m = mem[kind], end;
        if (m.unsure !== null && at >= m.unsure) {
          m.unsure = null;
          var j = M.running(raw, kind);
          say(kind, j ? "A run is in progress, started " + F.ist(j.startedAt, deps.now()) + "." : "No run of this tool is in progress now. Check the time of the result before you run it again.", "warning");
        }
        if (m.run !== null && at >= m.run.since && (end = M.ending(raw, m.run)) !== null) {
          m.run = null;
          say(kind, end.text, end.how === "done" ? "profit" : "warning");
          deps.Toast.show(end.text, end.how === "done" ? "profit" : end.how === "failed" ? "loss" : "warning");
        }
        paint(kind);
      });
    }
    // Draws a tool's section with draw() (true when it wrote new markup) and puts the tool's block back into the place find() gives, with the focus where it was.
    function around(slotId, draw, find) {
      var kind = kindOf(slotId);
      if (kind === null) return draw();
      if (!blocks[kind]) blocks[kind] = make(kind);
      var el = blocks[kind], held = deps.doc.activeElement, inside = held && el.contains(held) ? held : null, a = null, z = null;
      if (inside && inside.getAttribute("type") === "text") { a = inside.selectionStart; z = inside.selectionEnd; }
      if (!draw()) return false;
      var place = find();
      if (!place) return true;   // a section with nothing read yet has no place for it
      place.appendChild(el);
      paint(kind);
      if (inside) { inside.focus({preventScroll: true}); if (a !== null && typeof inside.setSelectionRange === "function") inside.setSelectionRange(a, z); }
      return true;
    }
    function wantsFast() { return M.anyRunning(raw) || M.KINDS.some(function (k) { return mem[k].run !== null || mem[k].unsure !== null; }); }
    function reset() { blocks = {}; }

    return {see: see, around: around, wantsFast: wantsFast, reset: reset, has: function (slotId) { return kindOf(slotId) !== null; }};
  }

  var api = {create: create, UNKNOWN: UNKNOWN, STARTED: STARTED};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.StrategyRun = api; }
})();
