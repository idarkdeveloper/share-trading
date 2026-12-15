// A small fixed set of inline icons (24 px, drawn with currentColor, hidden from assistive tech). html(key) gives the markup for a key in the
// fixed map below, or "" for any other key: nothing is ever built from the caller's text, no icon font and no external file.
(function () {
  "use strict";
  var PATHS = {
    overview: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    portfolio: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 13h18"/>',
    deals: '<path d="M4 8h14l-3-3M20 16H6l3 3"/>',
    research: '<circle cx="11" cy="11" r="6"/><path d="M16 16l4 4"/>',
    strategy: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3"/>',
    replay: '<path d="M4 12a8 8 0 1 0 3-6.2M4 4v4h4"/>',
    screener: '<path d="M4 5h16l-6 8v6l-4-2v-4z"/>',
    health: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
    value: '<path d="M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 7l11-3v3M16 14h2"/>',
    change: '<path d="M4 17l6-6 4 4 6-7M15 8h5v5"/>',
    cash: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6.5 9.5v.01M17.5 14.5v.01"/>',
    holdings: '<path d="M12 3a9 9 0 1 0 9 9h-9z"/><path d="M15 3.5A9 9 0 0 1 20.5 9H15z"/>',
    practice: '<path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z"/>'
  };
  function html(key) {
    if (typeof key !== "string" || !Object.prototype.hasOwnProperty.call(PATHS, key)) return "";
    return '<svg class="icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + PATHS[key] + "</svg>";
  }
  var api = {html: html, keys: Object.keys(PATHS)};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.Icons = api; }
})();
