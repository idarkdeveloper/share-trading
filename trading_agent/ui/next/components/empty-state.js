// A panel that says why it is empty, with an optional link. The link may only stay on this site.
(function () {
  "use strict";
  var F = typeof module !== "undefined" && module.exports ? require("./format.js") : window.IDEV.Format;

  // "#page" or "/path" only. "//host" and "/\host" are other hosts; whitespace or control characters are refused.
  function safeHref(h) {
    if (typeof h !== "string" || /[\u0000-\u0020\u007f-\u009f]/.test(h)) return null;
    if (h.charAt(0) === "#") return h;
    if (h.charAt(0) === "/" && h.charAt(1) !== "/" && h.charAt(1) !== "\\") return h;
    return null;
  }

  function html(o) {
    o = o && typeof o === "object" ? o : {};
    var a = o.action && typeof o.action === "object" ? o.action : null;
    var href = a ? safeHref(a.href) : null;
    var link = href ? '<a class="empty-action" href="' + F.esc(href) + '">' + F.esc(a.label) + "</a>" : "";
    var cls = o.flat === true ? "empty-state" : "empty-state glass";   // flat: inside another box, no second panel
    return '<section class="' + cls + '"><h2>' + F.esc(o.title) + "</h2><p>" + F.esc(o.body) + "</p>" + link + "</section>";
  }

  var api = {html: html, safeHref: safeHref};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.EmptyState = api; }
})();
