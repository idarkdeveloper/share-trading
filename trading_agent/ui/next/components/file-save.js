// Saves a text as a file on this computer. The browser makes the file from the text it is given: it takes text and never an address, asks nothing and sends nothing. The file is
// plain UTF-8 with no byte-order mark. The address the browser gives the file in memory is released a second after use, and at once by release(), which a page calls on leaving.
//   create(win, doc) -> {save(name, text) -> true when the file was handed to the browser, release()}
//   name: letters, digits, hyphens and one ending (a.json); anything else is refused, so a name can carry no path
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var RELEASE_MS = 1000, NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,119}\.json$/;

  function create(win, doc) {
    var out = [];
    function drop(x) { out = out.filter(function (y) { return y !== x; }); try { win.URL.revokeObjectURL(x.url); } catch (e) { /* the file is already made */ } }
    function save(name, text) {
      if (typeof name !== "string" || !NAME.test(name) || typeof text !== "string") return false;
      var x = null, a = null;
      try {
        x = {url: win.URL.createObjectURL(new win.Blob([text], {type: "application/json;charset=utf-8"})), timer: null};
        out.push(x);
        a = doc.createElement("a"); a.setAttribute("href", x.url); a.setAttribute("download", name);
        doc.body.appendChild(a); a.click(); a.remove();
      } catch (e) { if (x !== null) drop(x); return false; }
      x.timer = win.setTimeout(function () { drop(x); }, RELEASE_MS);
      return true;
    }
    function release() { out.slice().forEach(function (x) { win.clearTimeout(x.timer); drop(x); }); }
    return Object.freeze({save: save, release: release});
  }

  var api = Object.freeze({create: create});
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.FileSave = api; }
})();
