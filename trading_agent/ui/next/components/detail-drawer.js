// A right-side panel for detail. It is modal in behaviour: focus moves in and is kept inside, Escape or the close button or
// the scrim closes it, and focus goes back to the control that opened it. Only one drawer is open at a time.
//
// RAW HTML: `html` is the one deliberate raw-HTML entry in this component set. Callers may pass ONLY strings built by IDEV
// component html() functions (which escape their input), never engine text, company names, headlines or any other text
// that did not go through them. The `title` is plain text and is always escaped. While it is open the page behind it does not scroll, and (when the shell has
// registered an emergency control with the confirmation dialog) it carries a "Stop all trading" button; `emergency: false` leaves that out. Optional: `className` (letters, digits, spaces and hyphens, added to the root
// element) and `onClose` (called once, after focus has gone back, however the drawer closed).
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var Dlg = isNode ? require("./confirmation-dialog.js") : null;
  var FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  var current = null, count = 0;

  function el(doc, tag, cls) { var e = doc.createElement(tag); if (cls) e.setAttribute("class", cls); return e; }

  function open(options) {
    var o = options && typeof options === "object" ? options : {}, doc = typeof document !== "undefined" ? document : null;
    var noop = {close: function () {}};
    if (!doc || !doc.body || typeof doc.createElement !== "function") return noop;
    if (current) current();                  // one at a time; closing it first also returns focus to the original opener
    var opener = doc.activeElement, closed = false, n = ++count;
    var root = el(doc, "div", "drawer-root" + (typeof o.className === "string" && /^[a-z0-9 \-]{1,40}$/.test(o.className) ? " " + o.className : "")), scrim = el(doc, "div", "drawer-scrim"), aside = el(doc, "aside", "detail-drawer glass-dense");
    var head = el(doc, "div", "drawer-head"), h = el(doc, "h2", "drawer-title"), closeBtn = el(doc, "button", "drawer-close"), body = el(doc, "div", "drawer-body");
    var overflowBefore = doc.body.style ? doc.body.style.overflow : null;   // the page behind does not scroll while the drawer is open
    h.setAttribute("id", "_drw" + n); h.textContent = typeof o.title === "string" ? o.title : "";   // textContent: escaped by the browser
    closeBtn.setAttribute("type", "button"); closeBtn.textContent = "Close"; closeBtn.setAttribute("aria-label", "Close panel");
    body.innerHTML = typeof o.html === "string" ? o.html : "";
    aside.setAttribute("role", "dialog"); aside.setAttribute("aria-modal", "true"); aside.setAttribute("aria-labelledby", "_drw" + n); aside.setAttribute("tabindex", "-1");
    // The shell's emergency control (Stop), the same registration the confirmation dialog uses: while the drawer is open the page behind it, header included, is
    // covered, so the drawer carries a Stop button of its own. It closes the drawer (never leaves it open over the stop flow) and then runs the shell's own run().
    var stopBtn = null, emergency = null;
    try {
      var D = Dlg || (typeof window !== "undefined" && window.IDEV ? window.IDEV.ConfirmationDialog : null);
      emergency = D && typeof D.getEmergency === "function" ? D.getEmergency() : null;
      if (emergency && o.emergency !== false && emergency.available() === true) stopBtn = el(doc, "button", "drawer-stop");
    } catch (e) { stopBtn = null; }
    if (stopBtn) { stopBtn.setAttribute("type", "button"); stopBtn.textContent = "Stop all trading"; }
    head.appendChild(h); if (stopBtn) head.appendChild(stopBtn); head.appendChild(closeBtn); aside.appendChild(head); aside.appendChild(body);
    root.appendChild(scrim); root.appendChild(aside);

    function focusables() { return Array.prototype.slice.call(aside.querySelectorAll(FOCUSABLE)); }
    function onKey(e) {
      if (!e || doc.documentElement.getAttribute("data-dialog-open")) return;   // a confirmation dialog on top owns the keyboard
      if (e.key === "Escape") { close(); return; }
      if (e.key !== "Tab") return;
      var f = focusables();
      if (!f.length) { e.preventDefault(); aside.focus(); return; }
      var first = f[0], last = f[f.length - 1], a = doc.activeElement, inside = aside.contains(a);
      if (e.shiftKey && (!inside || a === first || a === aside)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (!inside || a === last)) { e.preventDefault(); first.focus(); }
    }
    function close() {
      if (closed) return;
      closed = true;
      if (current === close) current = null;
      doc.removeEventListener("keydown", onKey);
      root.remove();
      if (overflowBefore !== null && doc.body.style) doc.body.style.overflow = overflowBefore;
      if (opener && opener !== doc.body && typeof opener.focus === "function" && opener.isConnected !== false) opener.focus();
      if (typeof o.onClose === "function") { try { o.onClose(); } catch (e) { /* the caller's own handler failed: the drawer is closed anyway */ } }   // however it closed: the button, the scrim, Escape, or closeOpen()
    }
    closeBtn.addEventListener("click", close);
    if (stopBtn) stopBtn.addEventListener("click", function () { var run = emergency && emergency.run; close(); if (typeof run === "function") Promise.resolve().then(function () { try { run(); } catch (e) { /* the stop flow reports its own failures */ } }); });
    scrim.addEventListener("click", close);
    doc.addEventListener("keydown", onKey);
    doc.body.appendChild(root);
    if (doc.body.style) doc.body.style.overflow = "hidden";
    current = close;
    closeBtn.focus();
    return {close: close};
  }

  // Closes the open drawer, if any, and returns focus to its opener. The page calls this when the person navigates away.
  function closeOpen() { if (current) current(); }

  var api = {open: open, closeOpen: closeOpen};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.DetailDrawer = api; }
})();
