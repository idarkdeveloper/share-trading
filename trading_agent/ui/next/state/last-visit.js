// The "since your last visit" marker, kept in this browser under the key the current dashboard uses (liveSeen, shape
// {at: ISO time, deals: [deal key, ...]} with at most 500 keys), so both dashboards agree. It is the only thing the new shell ever
// stores. read() tolerates anything (nothing stored, not JSON, wrong types, a huge string, storage that throws) and gives null;
// mark() writes only {at, deals} and never throws. create(storage) is for tests; the default instance uses window.localStorage.
(function () {
  "use strict";
  var KEY = "liveSeen", MAX_KEYS = 500, MAX_CHARS = 200000;

  function isText(v) { return typeof v === "string" && v.trim() !== ""; }
  function clean(v) {
    if (v === null || typeof v !== "object" || Array.isArray(v) || !isText(v.at) || !Array.isArray(v.deals)) return null;
    for (var i = 0; i < v.deals.length; i++) if (typeof v.deals[i] !== "string") return null;
    return {at: v.at, deals: v.deals.slice(-MAX_KEYS)};
  }

  function create(storage) {
    return {
      read: function () {
        try {
          var raw = storage.getItem(KEY);
          if (typeof raw !== "string" || raw.length > MAX_CHARS) return null;
          return clean(JSON.parse(raw));
        } catch (e) { return null; }
      },
      // true when anything is stored under the key, usable or not (or when storage cannot be asked): a caller that writes on its own,
      // as the automatic seed does, leaves such a value alone; only an explicit "Mark all seen" replaces it
      exists: function () {
        try { return storage.getItem(KEY) !== null && storage.getItem(KEY) !== undefined; } catch (e) { return true; }
      },
      mark: function (marker) {
        try {
          var m = clean(marker);
          if (m) storage.setItem(KEY, JSON.stringify(m));
        } catch (e) { /* a full or blocked store: the marker is simply not kept */ }
      }
    };
  }

  function browserStore() { try { return typeof window !== "undefined" ? window.localStorage : null; } catch (e) { return null; } }
  var api = {
    create: create,
    read: function () { return create(browserStore()).read(); },
    exists: function () { return create(browserStore()).exists(); },
    mark: function (marker) { create(browserStore()).mark(marker); }
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.LastVisit = api; }
})();
