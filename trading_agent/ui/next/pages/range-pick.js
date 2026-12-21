// Which saved days a range shows: a pick by date, with no arithmetic on the values. The engine saves one value per trading day, so there is
// no 1D. Shared by the Overview and Portfolio charts. pick(points, range, now): points are {t: "YYYY-MM-DD", v}; now is in ms.
(function () {
  "use strict";
  var RANGE_DAYS = {"1W": 7, "1M": 30, "1Y": 365};
  function pick(points, range, now) {
    var list = Array.isArray(points) ? points : [];
    if (range === "All" || !Object.prototype.hasOwnProperty.call(RANGE_DAYS, range)) return list.length < 2 ? [] : list.slice();
    var ist = new Date(now + 19800000), from = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - RANGE_DAYS[range])).toISOString().slice(0, 10);
    var out = list.filter(function (p) { return typeof p.t === "string" && p.t >= from; });
    return out.length < 2 ? [] : out;   // fewer than two days: the chart's own "No data" state
  }

  var api = {pick: pick, RANGES: ["1W", "1M", "1Y", "All"]};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.RangePick = api; }
})();
