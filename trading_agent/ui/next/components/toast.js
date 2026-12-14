// Short messages in a polite live region. Text is set with textContent only. Toasts dismiss themselves, are capped so they
// cannot pile up, and a loss toast also carries role="alert" so it is announced at once. The tone is never colour alone:
// each toast starts with a small mark (aria-hidden, the words are the message itself).
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var TONES = {info: "i", profit: "✓", loss: "!", warning: "!"};   // fixed list, own-property lookup
  var MAX = 4, LIFE = {info: 6000, profit: 6000, loss: 10000, warning: 10000};
  var timers = [];   // {node, handle}

  function region(doc) {
    var r = doc.querySelector(".toast-region");
    if (r) return r;
    r = doc.createElement("div");
    r.setAttribute("class", "toast-region"); r.setAttribute("aria-live", "polite"); r.setAttribute("aria-atomic", "false");
    doc.body.appendChild(r);
    return r;
  }
  // Makes the live region ahead of time: a screen reader only announces changes to a region it has already seen, so the
  // region must be in the page before the first toast goes into it. The page calls this at start.
  function prepare() {
    var doc = typeof document !== "undefined" ? document : null;
    if (doc && doc.body) region(doc);
  }
  function forget(node) {
    timers = timers.filter(function (t) { if (t.node !== node) return true; clearTimeout(t.handle); return false; });
  }
  function drop(node) { forget(node); node.remove(); }

  function show(text, tone) {
    var doc = typeof document !== "undefined" ? document : null;
    if (!doc || !doc.body || typeof text !== "string" || text.trim() === "") return;
    var t = Object.prototype.hasOwnProperty.call(TONES, tone) ? tone : "info";
    if (!doc.querySelector(".toast-region")) {   // first toast and nobody prepared the region: make it now, insert the toast a moment later
      region(doc);
      var token = {}, wait = setTimeout(function () { forget(token); insert(doc, text, t); }, 150);
      if (wait && typeof wait.unref === "function") wait.unref();
      timers.push({node: token, handle: wait});   // clear() cancels it
      return;
    }
    insert(doc, text, t);
  }

  function insert(doc, text, t) {
    var r = region(doc);
    while (r.children.length >= MAX) drop(r.children[0]);       // the oldest goes first
    var node = doc.createElement("div"), mark = doc.createElement("span"), msg = doc.createElement("span"), btn = doc.createElement("button");
    node.setAttribute("class", "toast"); node.setAttribute("data-tone", t);
    if (t === "loss") node.setAttribute("role", "alert");
    mark.setAttribute("class", "toast-mark"); mark.setAttribute("aria-hidden", "true"); mark.textContent = TONES[t];
    msg.setAttribute("class", "toast-text"); msg.textContent = text;
    btn.setAttribute("type", "button"); btn.setAttribute("class", "toast-close"); btn.setAttribute("aria-label", "Dismiss message"); btn.textContent = "Dismiss";
    btn.addEventListener("click", function () { drop(node); });
    node.appendChild(mark); node.appendChild(msg); node.appendChild(btn); r.appendChild(node);
    var handle = setTimeout(function () { drop(node); }, LIFE[t]);
    if (handle && typeof handle.unref === "function") handle.unref();   // never keeps a Node process alive
    timers.push({node: node, handle: handle});
  }

  // Removes every toast and clears every timer.
  function clear() {
    var doc = typeof document !== "undefined" ? document : null;
    timers.forEach(function (t) { clearTimeout(t.handle); });
    timers = [];
    var r = doc && doc.body ? doc.querySelector(".toast-region") : null;
    if (r) Array.prototype.slice.call(r.children).forEach(function (c) { c.remove(); });
  }

  var api = {show: show, clear: clear, prepare: prepare};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.Toast = api; }
})();
