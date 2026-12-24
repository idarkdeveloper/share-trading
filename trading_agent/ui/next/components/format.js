// Shared formatting: HTML escaping, Indian rupees, a foreign stock's own currency, signed figures and India time. Pure functions, no DOM.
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

  // ---- a figure in the currency the engine names (a US, UK or Japan stock). Nothing is ever converted, and with no currency known the figure is not shown.
  var CURRENCY = /^[A-Za-z]{3}$/;
  function isPence(c) { return c === "GBp" || c === "GBX"; }
  function sign(c) { return c === "USD" ? "$" : c === "GBP" ? "£" : c === "JPY" ? "¥" : c === "INR" ? "₹" : c + " "; }   // any other code is written before the figure
  function byThrees(digits) { return digits.replace(/\B(?=(\d{3})+$)/g, ","); }
  // The magnitude with its currency: "$1,234.50", "72.50p" (pence), "EUR 12.50". null when it cannot be exact or the currency is not known.
  function moneyBody(abs, currency) {
    if (typeof currency !== "string" || !CURRENCY.test(currency) || abs > Number.MAX_SAFE_INTEGER) return null;
    if (currency === "INR") return "₹" + rupeeBody(abs);
    var p = abs.toFixed(2).split("."), body = byThrees(p[0]) + (p[1] === "00" ? "" : "." + p[1]);
    return isPence(currency) ? body + "p" : sign(currency) + body;
  }
  function isZero(body) { return !/[1-9]/.test(body); }
  function money(v, currency) {
    var body = isNum(v) ? moneyBody(Math.abs(v), currency) : null;
    return body === null ? NA : (v < 0 && !isZero(body) ? MINUS : "") + body;
  }

  // A large amount the engine gives in crore (one crore is ten million), written out in full units of its own currency with K, M, B or T: 0.5 crore dollars is "$5.00M".
  // A fixed change of unit: no exchange rate. Pence are for prices only: the large figures of a London stock are in pounds. Rupees stay in crore.
  var CRORE = 1e7, UNITS = [["K", 1e3], ["M", 1e6], ["B", 1e9], ["T", 1e12]];
  function large(crore, currency) {
    if (!isNum(crore) || typeof currency !== "string" || !CURRENCY.test(currency)) return NA;
    if (currency === "INR") { var r = inr(crore); return r === NA ? NA : r + " Cr"; }
    var c = isPence(currency) ? "GBP" : currency, full = Math.abs(crore) * CRORE, minus = crore < 0 ? MINUS : "", text = null;
    if (full > Number.MAX_SAFE_INTEGER) return NA;
    if (full < 999.5) return money(crore < 0 ? -full : full, c);
    UNITS.forEach(function (u) {   // the first unit whose rounded figure stays below a thousand; the last one takes the rest
      if (text !== null) return;
      var n = full / u[1], t = n.toFixed(n >= 99.95 ? 0 : n >= 9.995 ? 1 : 2);
      if (Number(t) < 1000 || u[0] === "T") text = byThrees(t.split(".")[0]) + (t.indexOf(".") < 0 ? "" : "." + t.split(".")[1]) + u[0];
    });
    return minus + sign(c) + text;
  }

  function signed(v, kind, currency) {
    var none = {text: NA, tone: "none"};
    if (!isNum(v)) return none;
    var body;
    if (kind === "pct") {
      var p = Math.abs(v) * 100;
      if (!isFinite(p) || p > Number.MAX_SAFE_INTEGER) return none;
      body = p.toFixed(2) + "%";
    } else if (kind === "percent") {   // the engine already supplied a percentage (3.2 is 3.2 percent), as a trade's pct and a worst dip's pct are
      if (Math.abs(v) > Number.MAX_SAFE_INTEGER) return none;
      body = Math.abs(v).toFixed(2) + "%";
    } else if (kind === "inr") {
      var r = rupeeBody(Math.abs(v));
      if (r === null) return none;
      body = "₹" + r;
    } else if (kind === "money") {   // a change in the currency the engine names (the third argument)
      body = moneyBody(Math.abs(v), currency);
      if (body === null) return none;
    } else {
      return none;
    }
    var zero = kind === "pct" || kind === "percent" ? body === "0.00%" : kind === "money" ? isZero(body) : body === "₹0";
    if (zero) return {text: body, tone: "flat"};
    return v > 0 ? {text: "▲ +" + body, tone: "profit"} : {text: "▼ " + MINUS + body, tone: "loss"};
  }

  // A fraction the engine supplied (0.5531) as a plain percentage, "55.31%": no arrow and no "+", so only for shares, never for a gain or loss (a negative still
  // shows its minus, "−5.00%"; a value that rounds to zero shows "0.00%").
  function pct(v) {
    if (!isNum(v)) return NA;
    var p = Math.abs(v) * 100;
    if (!isFinite(p) || p > Number.MAX_SAFE_INTEGER) return NA;
    var t = p.toFixed(2) + "%";
    return v < 0 && t !== "0.00%" ? MINUS + t : t;
  }

  // A probability the engine supplied (0.1785) as a whole percentage, "18%": for odds, which the engine itself states to a whole percent. A value that is not exactly 0 or 1
  // is never shown as 0% or 100%: "under 1%" and "over 99%".
  function pctWhole(v) {
    if (!isNum(v)) return NA;
    var p = Math.abs(v) * 100;
    if (!isFinite(p) || p > Number.MAX_SAFE_INTEGER) return NA;
    var t = p.toFixed(0) + "%";
    if (v > 0 && t === "0%") return "under 1%";     // never 0% or 100% for a value that is not exactly 0 or 1
    if (v > 0 && v < 1 && t === "100%") return "over 99%";
    return v < 0 && t !== "0%" ? MINUS + t : t;
  }

  var ISO_ZONED = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-](\d{2}):(\d{2}))$/;
  // Epoch milliseconds below this are seconds, zero or negatives (1973-03-03): never a time we can trust.
  var MIN_EPOCH_MS = 1e11;
  // and from 2100-01-01 on is a typo or a sentinel (9999-12-31, 8.64e15), not a time either.
  var MAX_EPOCH_MS = Date.UTC(2100, 0, 1);

  // A zoned ISO string whose parts are all real (no 30 Feb, no 24:00, no +25:00); the engine's time or nothing.
  function parseZoned(str) {
    var m = ISO_ZONED.exec(str);
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3], hh = +m[4], mi = +m[5], ss = m[6] === undefined ? 0 : +m[6];
    if (mo < 1 || mo > 12 || hh > 23 || mi > 59 || ss > 59) return null;
    if (m[8] !== undefined && (+m[8] > 23 || +m[9] > 59)) return null;
    var check = new Date(Date.UTC(y, mo - 1, d));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;   // rolled over: not a real day
    var t = new Date(str);
    return isNaN(t.getTime()) ? null : t;
  }

  // Milliseconds since the epoch for a value ist() can show, else null.
  function toMs(v) {
    var d = toDate(v);
    return d && !isNaN(d.getTime()) ? d.getTime() : null;
  }

  function toDate(v) {
    var d = null;
    if (typeof v === "number") d = isFinite(v) ? new Date(v) : null;
    else if (typeof v === "string") d = parseZoned(v);   // a time with no zone would be read in the browser's zone
    return d && d.getTime() >= MIN_EPOCH_MS && d.getTime() < MAX_EPOCH_MS ? d : null;   // one floor and one ceiling for numbers and strings
  }

  // The harnesses switch this on: a call that forgot its clock (undefined, as against an explicit null for "no clock: the full date") then fails the harness
  // instead of quietly showing a long date.
  var strictClock = false;
  function requireClock(on) { strictClock = on !== false; }

  var fmt = null;
  function parts(date) {
    if (!fmt) fmt = new Intl.DateTimeFormat("en-GB", {timeZone: "Asia/Kolkata", year: "numeric", month: "numeric", day: "numeric",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23"});
    var o = {};
    fmt.formatToParts(date).forEach(function (p) { o[p.type] = p.value; });
    return {y: +o.year, m: +o.month, d: +o.day, hh: o.hour, mm: o.minute};
  }

  // India time whatever the browser's zone. "13:42 IST" today (India's today); "12 Dec, 15:35 IST" otherwise. `now` is the page's own clock in milliseconds: this
  // function never reads the real clock, so a caller with no clock (null) gets the full date and time, "12 Dec 2026, 15:35 IST", always.
  function ist(iso, now) {
    var bad = "time not known";
    var t = toDate(iso);
    if (!t || isNaN(t.getTime())) return bad;
    if (now === undefined && strictClock) throw new Error("Format.ist was called with no clock: pass the page's now, or null for the full date");
    var n = typeof now === "number" || typeof now === "string" ? new Date(now) : new Date(NaN);
    var a = parts(t), time = a.hh + ":" + a.mm + " IST";
    if (!isNaN(n.getTime())) {
      var b = parts(n);
      if (a.y === b.y && a.m === b.m && a.d === b.d) return time;
      return a.d + " " + MONTHS[a.m - 1] + (a.y === b.y ? "" : " " + a.y) + ", " + time;
    }
    return a.d + " " + MONTHS[a.m - 1] + " " + a.y + ", " + time;
  }

  // The calendar day of a date the engine wrote ("2026-12-15" or a time starting with it) as "15 Dec 2026"; null for anything that is not a real day (no 30 Feb).
  function day(v) {
    var m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})/.exec(v) : null;
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3], c = new Date(Date.UTC(y, mo - 1, d));
    if (c.getUTCFullYear() !== y || c.getUTCMonth() !== mo - 1 || c.getUTCDate() !== d) return null;
    return d + " " + MONTHS[mo - 1] + " " + y;
  }

  // The India calendar day of a time we can trust, "15 Dec 2026"; "time not known" otherwise.
  function istDay(iso) {
    var t = toDate(iso);
    if (!t) return "time not known";
    var a = parts(t);
    return a.d + " " + MONTHS[a.m - 1] + " " + a.y;
  }

  // True exactly when ist() can show this value as a time.
  function isTime(v) { return toMs(v) !== null; }

  // A plain figure with Indian grouping and at most two decimals: 1234567.5 -> "12,34,567.5". Not a number -> Not available.
  function number(v) {
    if (!isNum(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER) return NA;
    var p = Math.abs(v).toFixed(2).split("."), frac = p[1].replace(/0+$/, "");
    var body = group(p[0]) + (frac ? "." + frac : "");
    return (v < 0 && body !== "0" ? MINUS : "") + body;
  }

  // The one rule for what a value cell shows: a non-empty string or a finite number, else Not available.
  function shown(v) {
    if (typeof v === "number") return isFinite(v) ? String(v === 0 ? 0 : v) : NA;
    if (typeof v !== "string") return NA;
    var t = v.replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, "").trim();   // zero-width and soft-hyphen characters are not text
    if (t === "" || /^(nan|undefined|null)$/i.test(t)) return NA;
    return v;
  }

  var api = {esc: esc, inr: inr, money: money, large: large, pct: pct, pctWhole: pctWhole, requireClock: requireClock, day: day, MONTHS: MONTHS, signed: signed, ist: ist, istDay: istDay, isTime: isTime, toMs: toMs, number: number, shown: shown, NA: NA};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.Format = api; }
})();
