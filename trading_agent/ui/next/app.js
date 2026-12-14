// The laptop shell: eight destinations, a hash router, the side navigation and the page frame. No framework.
(function () {
  "use strict";

  var DESTINATIONS = [
    {id: "overview", label: "Overview"},
    {id: "portfolio", label: "Portfolio"},
    {id: "deals", label: "Deals and orders"},
    {id: "research", label: "AI research"},
    {id: "strategy", label: "Strategy lab"},
    {id: "replay", label: "Replay"},
    {id: "screener", label: "Screener"},
    {id: "health", label: "System health"}
  ];
  var pages = Object.create(null);

  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  // "#deals" -> "deals"; an empty, unknown or odd hash lands on Overview, never a blank page.
  function route(hash) {
    if (typeof hash !== "string" || hash.charAt(0) !== "#") return "overview";
    var id = hash.slice(1);
    for (var i = 0; i < DESTINATIONS.length; i++) if (DESTINATIONS[i].id === id) return id;
    return "overview";
  }

  function navHtml(active, counts) {
    var cur = route("#" + active);
    var c = counts && typeof counts === "object" ? counts : {};
    var items = DESTINATIONS.map(function (d) {
      var n = Object.prototype.hasOwnProperty.call(c, d.id) ? c[d.id] : null;
      var badge = typeof n === "number" && isFinite(n) ? ' <span class="count">' + esc(n) + "</span>" : "";
      var here = d.id === cur ? ' aria-current="page"' : "";
      return '<li><a href="#' + d.id + '"' + here + ">" + esc(d.label) + badge + "</a></li>";
    });
    return "<ul>" + items.join("") + "</ul>";
  }

  var started = false, current = "overview", redraw = null;

  function shouldRenderOnRegister(isStarted, currentId, id) { return !!isStarted && currentId === id; }

  function register(id, page) {
    pages[id] = page;
    if (shouldRenderOnRegister(started, current, id) && redraw) redraw(false);
  }

  function label(id) {
    for (var i = 0; i < DESTINATIONS.length; i++) if (DESTINATIONS[i].id === id) return DESTINATIONS[i].label;
    return "Overview";
  }

  function start() {
    var nav = document.getElementById("nav");
    var title = document.getElementById("title");
    var main = document.getElementById("page");
    function show(moveFocus) {
      var id = route(window.location.hash);
      current = id;
      var name = label(id);
      nav.innerHTML = navHtml(id, {});
      title.textContent = name;
      document.title = name + " · idev25";
      var page = pages[id];
      if (page && typeof page.render === "function") {
        page.render(main);
      } else {
        main.innerHTML = '<div class="empty"><h2>' + esc(name) + "</h2>Not built yet</div>";
      }
      if (moveFocus === true) main.focus();   // tell keyboard and screen-reader users the page changed
    }
    redraw = show;
    window.addEventListener("hashchange", function () { show(true); });
    started = true;
    show(false);
  }

  var api = {DESTINATIONS: DESTINATIONS, route: route, navHtml: navHtml, register: register, start: start, shouldRenderOnRegister: shouldRenderOnRegister};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") {
    window.IDEV = window.IDEV || {};
    window.IDEV.App = api;
    if (typeof document !== "undefined") {
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
      else start();
    }
  }
})();
