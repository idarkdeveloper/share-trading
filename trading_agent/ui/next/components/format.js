// Shared formatting: HTML escaping, Indian rupees, signed figures and India time. Pure functions, no DOM.
(function () {
  "use strict";

  var NA = "Not available";
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var MINUS = "−";

  function esc(v) {
    if (v === null || v === undefined) return "";
    return String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  // Only a real, finite number counts. A string (even "421.1") means something upstream is wrong, so it is Not available.
  function isNum(v) { return typeof v === "number" && isFinite(v); }

  // "1248300" -> "12,48,300": the last three digits, then groups of two.
  function group(intDigits) {
    if (intDigits.length <= 3) return intDigits;
    var head = intDigits.slice(0, -3), tail = intDigits.slice(-3);
    return head.replace(/\B(?=(\d{2})+$)/g, ",") + "," + tail;
  }

  // Magnitude as "12,48,300" or "421.10": whole rupees show no decimals, paise show two. null if it cannot be exact.
  function rupeeBody(abs) {
    if (abs > Number.MAX_SAFE_INTEGER) return null;
    var parts = abs.toFixed(2).split(".");
    return group(parts[0]) + (parts[1] === "00" ? "" : "." + parts[1]);
  }

  function inr(v) {
    if (!isNum(v)) return NA;
    var body = rupeeBody(Math.abs(v));
    if (body === null) return NA;
    return (v < 0 && body !== "0" ? MINUS : "") + "₹" + body;
  }

  function signed(v, kind) {
    var none = {text: NA, tone: "none"};
    if (!isNum(v)) return none;
    var body;
    if (kind === "pct") {
      var p = Math.abs(v) * 100;
      if (!isFinite(p) || p > Number.MAX_SAFE_INTEGER) return none;
      body = p.toFixed(2) + "%";
    } else if (kind === "inr") {
      var r = rupeeBody(Math.abs(v));
      if (r === null) return none;
      body = "₹" + r;
    } else {
      return none;
    }
    var zero = kind === "pct" ? body === "0.00%" : body === "₹0";
    if (zero) return {text: body, tone: "flat"};
    return v > 0 ? {text: "▲ +" + body, tone: "profit"} : {text: "▼ " + MINUS + body, tone: "loss"};
  }

  var ISO_ZONED = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
  var fmt = null;
  function parts(date) {
    if (!fmt) fmt = new Intl.DateTimeFormat("en-GB", {timeZone: "Asia/Kolkata", year: "numeric", month: "numeric", day: "numeric",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23"});
    var o = {};
    fmt.formatToParts(date).forEach(function (p) { o[p.type] = p.value; });
    return {y: +o.year, m: +o.month, d: +o.day, hh: o.hour, mm: o.minute};
  }

  // India time whatever the browser's zone. "13:42 IST" today (India's today); "12 Dec, 15:35 IST" otherwise.
  function ist(iso, now) {
    var bad = "time not known";
    var t;
    if (typeof iso === "number" && isFinite(iso)) t = new Date(iso);
    else if (typeof iso === "string" && ISO_ZONED.test(iso)) t = new Date(iso);   // a time with no zone would be read in the browser's zone
    else return bad;
    if (isNaN(t.getTime())) return bad;
    var n = now === undefined ? new Date() : new Date(now);
    var a = parts(t), time = a.hh + ":" + a.mm + " IST";
    if (!isNaN(n.getTime())) {
      var b = parts(n);
      if (a.y === b.y && a.m === b.m && a.d === b.d) return time;
      return a.d + " " + MONTHS[a.m - 1] + (a.y === b.y ? "" : " " + a.y) + ", " + time;
    }
    return a.d + " " + MONTHS[a.m - 1] + " " + a.y + ", " + time;
  }

  // The one rule for what a value cell shows: a non-empty string or a finite number, else Not available.
  function shown(v) {
    if (typeof v === "number") return isFinite(v) ? String(v === 0 ? 0 : v) : NA;
    if (typeof v !== "string") return NA;
    var t = v.trim();
    if (t === "" || /^(nan|undefined|null)$/i.test(t)) return NA;
    return v;
  }

  var api = {esc: esc, inr: inr, signed: signed, ist: ist, shown: shown, NA: NA};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.Format = api; }
})();
