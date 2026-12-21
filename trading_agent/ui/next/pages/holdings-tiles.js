// The wording of the holdings tiles that the Overview and the Portfolio both show, kept in one place so the two pages read the same for the
// same answer: the profit-or-loss sub-line, the count of holdings with no price, and the cash line. Pure: it only picks and counts fields the
// engine supplied and passes them through Format; it never works out a money figure or a percentage.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }

  // How many holdings have no price: the larger of the engine's own unpriced list and the rows that carry no value.
  function unpricedCount(d) {
    var list = Array.isArray(d.unpriced) ? d.unpriced.length : 0;
    var rows = (Array.isArray(d.holdings) ? d.holdings : []).filter(function (h) { return isObj(h) && !isNum(h.value); }).length;
    return rows > list ? rows : list;
  }
  function unpricedSub(n) { return n > 0 ? n + " without a price" : ""; }

  // "<pct> on holdings with a price" under the engine's own pl; nothing when there is no pl to describe. No dot: a wrapped line never starts or ends with a lone separator.
  function plSub(plText, pctText) {
    if (plText === F.NA) return "";
    return (pctText === F.NA ? "" : pctText + " ") + "on holdings with a price";
  }

  // The engine's own cash and the time it is from; saved answers carry none.
  function cash(d, now) {
    var value = F.inr(d.cash);
    return {value: value, sub: value !== F.NA && F.isTime(d.cash_as_of) ? "As of " + F.ist(d.cash_as_of, now) : value !== F.NA ? "" : "Not supplied"};
  }

  var api = {unpricedCount: unpricedCount, unpricedSub: unpricedSub, plSub: plSub, cash: cash};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.HoldingsTiles = api; }
})();
