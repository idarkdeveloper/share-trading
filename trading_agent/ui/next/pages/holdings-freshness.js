// How fresh a holdings answer is, shared by the Overview and Portfolio models so the two pages can never disagree. Pure: it only
// compares times and counts, and never calculates a figure. assess(d, fr, now) takes the holdings answer `d`, the /api/freshness answer
// `fr` (or null) and `now` in ms.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

  function ageIsKnown(n) { return typeof n === "number" && isFinite(n) && n >= 0 && Math.floor(n) === n; }

  function ageWords(h) {
    var n = h.age_trading_days;
    if (!ageIsKnown(n)) return "age not known";
    return n + (n === 1 ? " trading day old" : " trading days old");
  }

  function savedToday(iso, now) { return F.isTime(iso) && /^\d\d:\d\d IST$/.test(F.ist(iso, now)); }

  // A saved answer is never a live read. It is the CLOSE only when the market is closed and the copy was saved at or after the engine's own
  // last close: the rule of groww_hours.snapshot_covers (saved >= last_close), with last_close from /api/freshness. (The engine also covers
  // a "close" snapshot whose session date is the latest one; the answer does not carry that field, so that case reads as stale, never fresh.)
  // The engine also sets market_closed on a fallback copy that does NOT cover the last session, so market_closed alone proves nothing.
  // Anything we cannot compare (no freshness answer, an unreadable last_close or saved_at) is stale.
  function assess(d, fr, now) {
    var saved = d.source === "saved";
    var lastClose = fr && isObj(fr.prices) ? F.toMs(fr.prices.last_close) : null, savedMs = saved ? F.toMs(d.saved_at) : null;
    var future = savedMs !== null && savedMs > now;   // a copy saved "later than now" cannot be believed: never fresh, never "before the last close"
    var closedCopy = saved && !future && d.market_closed === true && lastClose !== null && savedMs !== null && savedMs >= lastClose;
    var age = d.age_trading_days, ageOk = ageIsKnown(age);
    var fresh;
    if (closedCopy) fresh = {state: "fresh", asOf: d.saved_at, now: now, why: savedToday(d.saved_at, now) ? "from today's close" : "from the last close"};
    else if (saved) {
      var when = F.isTime(d.saved_at) ? "holdings saved " + F.ist(d.saved_at, now) : null, why;
      if (future) why = when || "saved figures, time not known";
      else if (!ageOk) why = "saved figures, age not known";
      else if (age >= 1) why = "saved figures, " + ageWords(d);
      else if (when && d.market_closed === true && lastClose !== null && savedMs !== null) why = when + ", before the last close";
      else why = when || "saved figures, time not known";
      fresh = {state: "stale", asOf: d.saved_at, now: now, why: why};
    } else fresh = {state: F.isTime(d.at) ? "fresh" : "unverified", asOf: d.at, now: now};
    return {saved: saved, lastClose: lastClose, savedMs: savedMs, future: future, closedCopy: closedCopy, age: age, ageOk: ageOk, fresh: fresh};
  }

  function text(v) { return typeof v === "string" && F.shown(v) !== F.NA ? v : null; }

  // The sentence that says where the holdings came from and how old they are (a saved copy is never described as a live read).
  function statement(d, fa, now) {
    if (!fa.saved) return "Read from Groww at " + F.ist(d.at, now) + ".";
    var reason = text(d.reason), prices = text(d.prices);   // the engine's own words for why, and where the prices came from
    if (fa.closedCopy || (!fa.future && !(fa.ageOk && fa.age === 0)))
      return "Holdings saved " + F.ist(d.saved_at, now) + (prices ? ", prices: " + prices : "") + "." + (fa.closedCopy ? "" : " " + ageWords(d) + ", not a live read") + (reason ? " (" + reason + ")" : "") + (fa.closedCopy ? "" : ".");
    // saved after "now", or saved today with nothing newer known: never "0 trading days old"
    var before = !fa.future && d.market_closed === true && fa.lastClose !== null && fa.savedMs !== null;
    return "Holdings saved " + F.ist(d.saved_at, now) + (before ? ", before the last close" : "") + ". Not a live read." + (prices ? " Prices: " + prices + "." : "") + (reason ? " (" + reason + ")" : "");
  }

  var api = {assess: assess, statement: statement, ageWords: ageWords, savedToday: savedToday};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.HoldingsFreshness = api; }
})();
