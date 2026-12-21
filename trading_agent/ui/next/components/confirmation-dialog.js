// A confirmation dialog on the native <dialog> element. It will guard real-money actions, so it fails closed:
// a typed word must match exactly (no trimming, no case folding), a disabled confirm can never resolve true, and the
// promise settles exactly once. Every string is set with textContent; nothing from the caller reaches innerHTML.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var current = null, count = 0, emergency = null;   // `current` is the dialog that is open now; a second open() while one is open is refused

  function text(v, fallback) { return typeof v === "string" && v.trim() !== "" ? v : fallback; }

  // rows: facts to show under the body as a list of label and value, each a non-empty string; anything else is skipped, at most 12 are kept.
  var MAX_ROWS = 12;
  function usable(v) { return typeof v === "string" && v.trim() !== ""; }
  function cleanRows(rows) {
    var out = [];
    if (!Array.isArray(rows)) return out;
    for (var i = 0; i < rows.length && out.length < MAX_ROWS; i++) {
      var r = rows[i];
      if (r !== null && typeof r === "object" && !Array.isArray(r) && usable(r.label) && usable(r.value)) out.push({label: r.label, value: r.value});
    }
    return out;
  }

  // typed: not given -> confirm is always allowed. Given but not a non-empty string -> never allowed (a broken guard must not open).
  function model(o) {
    o = o && typeof o === "object" ? o : {};
    var gated = o.typed !== undefined && o.typed !== null;
    var word = gated && typeof o.typed === "string" && o.typed !== "" ? o.typed : null;
    return {
      title: text(o.title, "Please confirm"), body: typeof o.body === "string" ? o.body : "", confirmLabel: text(o.confirmLabel, "Confirm"), typed: word, rows: cleanRows(o.rows),
      canConfirm: function (input) {
        if (!gated) return true;
        return word !== null && typeof input === "string" && input === word;
      }
    };
  }

  function el(doc, tag, cls, txt) {
    var e = doc.createElement(tag);
    if (cls) e.setAttribute("class", cls);
    if (txt !== undefined) e.textContent = txt;
    return e;
  }

  // Resolves true only when the person confirms. Escape, a click on the backdrop and Cancel resolve false. If a dialog is already
  // open, a second call is refused at once (resolves false) and the first stays exactly as it was.
  function open(options) {
    var m = model(options), doc = typeof document !== "undefined" ? document : null;
    if (!doc || !doc.body || typeof doc.createElement !== "function") return Promise.resolve(false);
    if (current) return Promise.resolve(false);
    return new Promise(function (resolve) {
      var opener = doc.activeElement, done = false, n = ++count;
      var dlg = el(doc, "dialog", "confirm-dialog glass-dense"), box = el(doc, "div", "dialog-box");
      var h = el(doc, "h2", "dialog-title", m.title), p = el(doc, "p", "dialog-text", m.body), input = null;
      h.setAttribute("id", "_dlg" + n + "t"); p.setAttribute("id", "_dlg" + n + "b");
      dlg.setAttribute("aria-labelledby", h.getAttribute("id")); dlg.setAttribute("aria-describedby", p.getAttribute("id"));
      box.appendChild(h); box.appendChild(p);
      if (m.rows.length) {   // the facts of what is about to happen, between the text and the word to type
        var list = el(doc, "dl", "dialog-rows");
        list.setAttribute("id", "_dlg" + n + "r");
        m.rows.forEach(function (r) { list.appendChild(el(doc, "dt", "dialog-row-label", r.label)); list.appendChild(el(doc, "dd", "dialog-row-value", r.value)); });
        box.appendChild(list);
        dlg.setAttribute("aria-describedby", p.getAttribute("id") + " " + list.getAttribute("id"));
      }
      if (m.typed !== null || (options && options.typed !== undefined && options.typed !== null)) {
        var label = el(doc, "label", "dialog-label", m.typed !== null ? "Type " + m.typed + " to confirm" : "Confirmation word missing");
        input = el(doc, "input", "dialog-input");
        input.setAttribute("type", "text"); input.setAttribute("id", "_dlg" + n + "i"); input.setAttribute("autocomplete", "off"); input.setAttribute("autocapitalize", "off");
        input.setAttribute("spellcheck", "false"); label.setAttribute("for", "_dlg" + n + "i");
        box.appendChild(label); box.appendChild(input);
        if (m.typed !== null) {   // how to type it: the same wording for every typed word, its length and case taken from the word itself
          var hint = el(doc, "p", "dialog-hint", "Type the " + m.typed.length + " characters exactly as shown" + (m.typed === m.typed.toUpperCase() ? ", in capitals" : "") + ".");
          hint.setAttribute("id", "_dlg" + n + "h"); input.setAttribute("aria-describedby", hint.getAttribute("id")); box.appendChild(hint);
        }
      }
      // An emergency button the shell registered (Stop): a modal dialog makes the rest of the page inert, so it is offered inside the dialog. It closes this
      // dialog (never confirms it) and then runs the shell's stop flow. A dialog opened with `emergency: false` (the stop flow's own) has none.
      var stopBtn = null;
      try { if (emergency && !(options && options.emergency === false) && emergency.available() === true) stopBtn = el(doc, "button", "dialog-stop", "Stop all trading"); } catch (e) { stopBtn = null; }
      var actions = el(doc, "div", "dialog-actions"), cancel = el(doc, "button", "dialog-cancel", "Cancel"), confirm = el(doc, "button", "dialog-confirm", m.confirmLabel);
      cancel.setAttribute("type", "button"); confirm.setAttribute("type", "button");
      confirm.disabled = !m.canConfirm(input ? input.value || "" : "");
      if (stopBtn) { stopBtn.setAttribute("type", "button"); actions.appendChild(stopBtn); }
      actions.appendChild(cancel); actions.appendChild(confirm); box.appendChild(actions); dlg.appendChild(box);

      function finish(value) {
        if (done) return;
        done = true;
        if (current === finish) { current = null; doc.documentElement.removeAttribute("data-dialog-open"); }
        try { if (dlg.open && typeof dlg.close === "function") dlg.close(); } catch (e) { /* already closing */ }
        dlg.remove();
        if (opener && opener !== doc.body && typeof opener.focus === "function" && opener.isConnected !== false) opener.focus();
        resolve(value === true);
      }
      function value() { return input ? input.value : ""; }
      function tryConfirm() { if (confirm.disabled || !m.canConfirm(value())) return; finish(true); }   // never trusts the attribute alone

      cancel.addEventListener("click", function () { finish(false); });
      if (stopBtn) stopBtn.addEventListener("click", function () { var run = emergency && emergency.run; finish(false); if (typeof run === "function") Promise.resolve().then(function () { try { run(); } catch (e) { /* the stop flow reports its own failures */ } }); });
      confirm.addEventListener("click", tryConfirm);
      dlg.addEventListener("click", function (e) { if (e && e.target === dlg) finish(false); });   // the box fills the dialog, so only the backdrop hits it
      dlg.addEventListener("cancel", function (e) { if (e && typeof e.preventDefault === "function") e.preventDefault(); finish(false); });   // Escape
      dlg.addEventListener("close", function () { finish(false); });
      if (input) {
        input.addEventListener("input", function () { confirm.disabled = !m.canConfirm(input.value); });
        input.addEventListener("keydown", function (e) {
          if (!e || e.key !== "Enter") return;
          if (typeof e.preventDefault === "function") e.preventDefault();   // Enter never submits anything
          tryConfirm();
        });
      }

      doc.body.appendChild(dlg);
      current = finish;
      try {
        if (typeof dlg.showModal !== "function") throw new Error("no modal support");   // refuse rather than show an unguarded box
        dlg.showModal();
        doc.documentElement.setAttribute("data-dialog-open", "true");
        cancel.focus();
      } catch (e) { finish(false); }   // never throws out of the promise; finish clears `current` and the page mark
    });
  }

  // Cancels the open dialog, if any (it resolves false, never true). The page calls this when the person navigates away.
  function cancelOpen() { if (current) current(false); }

  // The shell registers {available(): boolean, run()} once; nothing else may. Only the FIRST valid registration is kept (later calls, valid or not, change nothing),
  // and what is kept is a frozen copy, so no other file can remove Stop from the dialogs and the drawer, or swap what it runs.
  function setEmergency(e) {
    if (emergency !== null) return;
    if (e && typeof e.available === "function" && typeof e.run === "function") emergency = Object.freeze({available: e.available, run: e.run});
  }

  // The registered emergency control, for another modal that wants to carry it too (the detail drawer): {available, run} or null. The object is frozen; only the shell registers it, once.
  function getEmergency() { return emergency; }

  var api = {model: model, open: open, cancelOpen: cancelOpen, setEmergency: setEmergency, getEmergency: getEmergency};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ConfirmationDialog = api; }
})();
