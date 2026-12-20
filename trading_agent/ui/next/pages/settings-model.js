// The Settings page's view model (stage 9, part C). Pure: it picks, words and checks what the engine already says; it never works out a status, a figure or a total the engine
// supplies, and it never states as fact what the engine did not say. A missing or damaged value reads Not available (an empty optional text reads nothing). Engine text (names, errors,
// notes, criteria, the stop sentence) is kept exactly as given: every render escapes it, and this file builds no markup of its own. No DOM, no clock of its own (a time is shown with the
// 'now' it is given), no storage, no network. It names no control for the setting that lets the agent place real orders: that is shown, never changed, from the engine's own flags.
//   Trading stopped (D1): locks(state, view) gives, for each thing the engine refuses while trading is stopped (switching automatic trading on, Enable, raising the budget, raising
//     the per-order limit, switching a safeguard to its less safe position, running the check, forgetting seen deals), null when it is allowed or the engine's reason it is not.
//     When whether trading is stopped is not known (no stop field, a view that is not known), every one of them is unavailable too, with its own words. Lowering, disabling and
//     switching a safeguard back on are never locked.
//   A safeguard's "less safe position" is whatever the engine's saved-file rows (safeguards_persisted) say: the row's own on (true: it protects) and on_value (the switch value that
//     protects). This file holds no table of safeguards.
//   orderMode, enableCard, budgetCard, safeguards, alerts, watch, emails, checks, readOnly: one view model per card; the *Changes functions turn what the person typed into the keys
//     one card may send (only what differs from the engine's saved values).
//   dialogFor(kind, view, detail): the confirmation dialog of each guarded send; typed is the word the person must type, or null; there is never a default value.
//   outcome(answer, now): the engine's answer (or the shell's failure {status, message, needsWord}) as {tone, text, reread, askWord}.
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var F = link("Format", "../components/format.js");

  var NA = F.NA;
  var RELEASE = "Only python -m trading_agent kill-switch --release, run on the server, undoes this.";
  var TIMEOUT_MESSAGE = "The engine did not answer in time.";   // the shell's own words for a request that got no answer in time

  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  // the one place a property is read or written by a name held in a variable: only an own property is read, and a name that could reach the prototype is never written
  function pull(o, k) { return isObj(o) && typeof k === "string" && has(o, k) ? o[k] : undefined; }
  // what a card would send, as a list of {key, value} (a page reads a change this way, so it never reads an object by a name it holds in a variable)
  function pairs(changes) { return isObj(changes) ? Object.keys(changes).map(function (k) { return {key: k, value: pull(changes, k)}; }) : []; }
  function put(o, k, v) { if (keyName(k) !== null) o[k] = v; }
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function isBool(v) { return v === true || v === false; }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : null; }
  function freeze(o) { return Object.freeze(o); }
  function clock(now) { return isNum(now) ? now : null; }
  function when(iso, now) { return F.isTime(iso) ? F.ist(iso, clock(now)) : null; }
  function settingsOf(state) { return isObj(state) && isObj(state.settings) ? state.settings : {}; }
  function yesNo(v) { return v === true ? "Yes" : v === false ? "No" : NA; }
  function onOff(v) { return v === true ? "On" : v === false ? "Off" : NA; }
  // a name the engine uses as a key of a save: lower-case letters, digits and underscores, and it must START with a lower-case letter (so no leading underscore: it can never be a prototype name)
  function keyName(v) { return typeof v === "string" && /^(?:[a-z])(?:[a-z0-9_])*$/.test(v) ? v : null; }
  // A character a person cannot see, and the browser and the engine read differently: a control character (U+0000 to U+001F, and U+007F to U+009F), U+00AD, U+180E, U+2061 to U+2064, U+FE00 to U+FE0F, U+3164,
  // U+115F, U+1160, U+FEFF, U+200B to U+200F, U+2028 to U+202F, U+2060 and the tag characters U+E0000 to U+E007F (two UTF-16 units each: judged as code points). Written as numbers, never as the characters.
  // Two control characters are allowed where they mean something: the newline that ends a line of the investors box (newlineOk) and the tab, which is white space to the engine (tabOk, for a time and a list of
  // names; an email and a secret still refuse it). A text that holds one of the others is refused, not read and not changed.
  var UNSEEN = "That text holds a character that cannot be seen. Type it again.";
  function unseenCode(c) {
    return c >= 127 && c <= 159 || c === 173 || c === 6158 || c === 4447 || c === 4448 || c === 12644 || c === 65279 || c >= 8203 && c <= 8207 || c >= 8232 && c <= 8239 || c === 8288 || c >= 8289 && c <= 8292 || c >= 65024 && c <= 65039 || c >= 917504 && c <= 917631;
  }
  function unseen(v, newlineOk, tabOk) {
    if (typeof v !== "string") return false;
    for (var i = 0; i < v.length; i++) {
      var c = v.charCodeAt(i), d = i + 1 < v.length ? v.charCodeAt(i + 1) : 0;
      if (c >= 55296 && c <= 56319 && d >= 56320 && d <= 57343) { c = (c - 55296) * 1024 + (d - 56320) + 65536; i++; }   // a pair of units is one code point
      if ((c <= 31 && !(newlineOk === true && c === 10) && !(tabOk === true && c === 9)) || unseenCode(c)) return true;
    }
    return false;
  }
  function addOnce(list, words) { if (list.indexOf(words) < 0) list.push(words); }

  // ---- whether trading is stopped, and what that locks ------------------------------------------------------------------------------------
  // a stop is a record (an object) or a bare yes; only null, nothing or false is "not stopped"
  function stopped(v) { return v !== null && v !== undefined && v !== false; }
  // "stopped", "running" or "unknown". Only a state read that has a stop field AND a shell view that is known and not stopped say "running".
  function stopState(state, view) {
    if ((isObj(view) && view.halted === true) || (isObj(state) && stopped(state.halt))) return "stopped";
    if (!isObj(state) || !has(state, "halt") || !isObj(view) || view.known !== true) return "unknown";
    return "running";
  }
  // header: the engine's last answer says trading is not stopped, but the header (the shell's own view) does not show the engine's state yet; that is said as it is, and it is the only case it is said
  function stopWords(stop, what, header) {
    if (stop === "stopped") return "Trading is stopped. " + what + " is refused until it is released on the server.";
    if (stop === "unknown" && header === true) return "The header does not show whether trading is stopped yet. " + what + " comes back when the header shows that trading is not stopped.";
    if (stop === "unknown") return "Whether trading is stopped is not known. " + what + " is unavailable until it is.";
    return null;
  }
  // a state read that says "not stopped" (a stop field that is empty) while the shell's view is not known or missing: only the header is missing, so only the header is waited for
  function headerOnly(state, view) { return stopState(state, view) === "unknown" && isObj(state) && has(state, "halt") && !stopped(state.halt); }
  function rowsOf(state) {
    var s = settingsOf(state);
    return Array.isArray(s.safeguards_persisted) ? s.safeguards_persisted.filter(isObj) : null;
  }
  // the engine marks every safeguard "not known" (on: null) when it could not read the saved settings file
  function fileUnreadable(state) {
    var rows = rowsOf(state);
    return rows !== null && rows.length > 0 && rows.every(function (r) { return r.on === null; });
  }
  var UNREADABLE = "Every saved safeguard is 'not known', so this page cannot tell what that would do.";
  // the saved file could not be read: whatever would add risk is off until it can be (the same standing rule as a stop). The two older locks (automatic on, a safeguard off) keep their own words.
  var FILE_OFF = "The saved settings could not be read, so this is off until they can be.";
  function locksFor(stop, bad, header) {
    function lock(what, needsFile) { return stopWords(stop, what, header) || (needsFile && bad ? UNREADABLE : null); }
    function lockFile(what) { return stopWords(stop, what, header) || (bad ? FILE_OFF : null); }
    return freeze({stop: stop, autoOn: lock("Switching automatic trading on", true), enable: lockFile("Enabling real orders"), raiseBudget: lockFile("Raising the budget"),
      raiseMaxOrder: lockFile("Raising the per-order limit"), safeguardOff: lock("Switching a safeguard off", true), runCheck: lock("Running the pre-market check", false), forget: lock("Forgetting seen deals", false)});
  }
  function locks(state, view) { return locksFor(stopState(state, view), fileUnreadable(state), headerOnly(state, view)); }
  // the cards that are given the approvals answer but no settings state know only the shell's view: stopped, running (known and not stopped), or not known
  // (bad: the settings state was read and says the saved file could not be read; false when the state was not read at all, which has its own lock)
  function viewLocks(view, bad) { return locksFor(isObj(view) && view.halted === true ? "stopped" : isObj(view) && view.known === true ? "running" : "unknown", bad === true, isObj(view) && view.header === true); }

  // ---- real orders: what the engine says about them ----------------------------------------------------------------------------------------
  // true when any of the engine's flags says real orders can be on; false only when the saved file and the running engine both say no; else null (not known)
  function realOrders(state) {
    var s = settingsOf(state), on = isObj(state) ? state.live_orders : undefined;
    if (s.real_orders_persisted === true || on === true || s.mode === "live") return true;
    if (fileUnreadable(state)) return null;
    return s.real_orders_persisted === false && on === false ? false : null;
  }
  // what the saved file says about automatic trading: "on" (on under both readings), "mixed" (the engine says the two readings disagree), "off" (the engine says off under both),
  // else "unknown" (a field missing, as from an older engine, or every safeguard not known): never "off" unless the engine said so
  function autoState(state) {
    var s = settingsOf(state);
    if (s.auto_trade_persisted === true) return "on";
    if (s.auto_trade_mixed === true) return "mixed";
    if (s.auto_trade_persisted === false && s.auto_trade_mixed === false && !fileUnreadable(state)) return "off";
    return "unknown";
  }
  // would a save of anything leave the saved file armed (automatic trading on, mixed or not known, AND real orders on or not known)? the word REAL is asked for; false only when the file says it is not.
  // Known limit: the engine has no field for "armed under SOME reading", so a file that is armed under neither reading (AUTO_TRADE on only in one reading and the Groww login only in the other) is still asked for REAL.
  // That errs towards asking; no logic is invented here.
  function armedFile(state) {
    return settingsOf(state).real_orders_persisted !== false && autoState(state) !== "off";
  }

  // ---- order mode ---------------------------------------------------------------------------------------------------------------------------------
  function autoLabel(real) {
    if (real === true) return "Automatic: the agent places REAL orders on Groww by itself";
    if (real === false) return "Automatic practice: the agent trades practice money";
    return "Automatic: whether this places real orders is not known";
  }
  function autoSub(real) {
    if (real === true) return "Real money. Saving this asks you to type the word REAL.";
    if (real === false) return "The agent trades the practice account only.";
    return "Do not switch this on until it is known whether it places real orders.";
  }
  var MIXED_NOTE = "Automatic trading is on for some machines and off for others (the saved file has conflicting AUTO_TRADE lines). Saving Recommendations only makes it off everywhere.";
  var UNKNOWN_NOTE = "The saved setting is not known.";
  var UNREADABLE_NOTE = "The saved .env could not be read, so the saved setting is not known.";   // the engine's own null in auto_trade_mixed
  function orderMode(state, view, picked) {
    var s = settingsOf(state), real = realOrders(state), lk = locks(state, view), auto = autoState(state);
    var current = auto === "on" ? "auto" : auto === "off" ? "recommend" : auto === "mixed" ? "mixed" : null;
    var pick = picked === "auto" || picked === "recommend" ? picked : current;
    var options = [{value: "recommend", label: "Recommendations only", sub: "The agent suggests; it places no order by itself."},
      {value: "auto", label: autoLabel(real), sub: autoSub(real)}];
    var changed = pick !== null && picked !== undefined && pick !== current;   // (a mixed or not-known file saved as Recommendations only is always a change)
    var leaves = picked === "auto" ? real !== false : picked === "recommend" ? false : auto !== "off" && real !== false;   // the file would be left with automatic trading on (or mixed, or not known) and real orders on (or not known)
    var note = "", tone = "none";
    if (auto === "mixed") { note = MIXED_NOTE; tone = real === false ? "warning" : "loss"; }
    else if (current === null) { note = s.auto_trade_mixed === null ? UNREADABLE_NOTE : UNKNOWN_NOTE; tone = "warning"; }
    else if (real === true) note = "Real Groww orders are switched on in the saved settings or the running engine.";
    if (lk.stop === "stopped") note = (note === "" ? "" : note + " ") + "Trading is stopped. Lowering to recommendations only is still allowed.";
    var blocked = pick === "auto" && changed && lk.autoOn !== null;
    return freeze({current: current, picked: pick, real: real, options: options, changed: changed, needsReal: leaves, disabled: freeze({auto: lk.autoOn}), note: note, tone: tone,
      canSave: changed && !blocked, changes: changed ? {auto_trade: pick === "auto"} : null});
  }

  // ---- the Enable card ----------------------------------------------------------------------------------------------------------------------------
  var OFF_LINE = "Live approvals are switched off (LIVE_APPROVAL=false in .env). Turn them on in .env on the server, then restart the watch and the dashboard.";
  function criteriaOf(card) {
    var list = isObj(card) && Array.isArray(card.criteria) ? card.criteria : [];
    return list.filter(isObj).map(function (c) { return {name: text(c.name) || NA, ok: c.ok === true ? true : c.ok === false ? false : null, word: c.ok === true ? "Met" : c.ok === false ? "Not met" : NA, text: text(c.text) || ""}; });
  }
  function enableCard(approvals, view, fileBad) {
    var lk = viewLocks(view, fileBad);
    function card0(state, why) { return freeze({state: state, criteria: [], canEnable: false, canDisable: false, why: why, liveLine: ""}); }
    if (!isObj(approvals)) return card0("error", "The approvals state could not be read.");
    if (approvals.on === false) return card0("off", OFF_LINE);
    if (approvals.on !== true || (approvals.mode !== "dry" && approvals.mode !== "live")) return card0("error", "The approvals state is not understood.");
    var sc = isObj(approvals.scorecard) ? approvals.scorecard : null, kind = approvals.mode, why = null;
    if (lk.enable !== null) why = lk.enable;
    else if (kind === "live") why = "Real orders are already enabled.";
    else if (approvals.auto_trade !== false) why = approvals.auto_trade === true ? "Automatic trading is on: approvals need it off." : "Whether automatic trading is on is not known.";
    else if (approvals.live_orders_flag !== true) why = approvals.live_orders_flag === false ? "Real orders are switched off in .env on the server, so there is nothing to enable." : "Whether real orders are switched on is not known.";
    else if (sc === null || sc.green !== true) {
      var unmet = criteriaOf(sc).filter(function (c) { return c.ok !== true && c.text !== ""; }).map(function (c) { return c.text; });
      why = sc === null ? "The paper scorecard is not available." : "The paper scorecard is not green yet" + (unmet.length ? ": " + unmet.join("; ") : ".");
    }
    return freeze({state: kind, criteria: criteriaOf(sc), canEnable: why === null, canDisable: approvals.live_enabled === true, why: why === null ? "" : why,
      liveLine: kind === "live" ? "Real orders are enabled: you approve each one." : "Approvals go to the practice account."});
  }

  // ---- the budget and the per-order limit ------------------------------------------------------------------------------------------------------------------
  // Figures shown exactly. F.number and F.inr round to two decimals; a figure the engine holds with more decimals (a percent of 5.555, a budget of 20,000.505) is never shown as a rounded stand-in:
  // when the two-decimal text would not be the engine's own figure, the figure is written in full (the same Indian grouping, no rounding, never an exponent).
  function twoDecimals(abs) { return Number(abs.toFixed(2)) === abs; }
  function exactNumber(v) {
    if (!isNum(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER) return NA;
    var abs = Math.abs(v);
    if (twoDecimals(abs)) return F.number(v);
    var s = String(abs);
    if (/e/i.test(s)) {
      s = abs.toFixed(20).replace(/0+$/, "").replace(/\.$/, "");
      if (Number(s) !== abs) return NA;   // (below 1e-20, or not exactly writable: never a wrong figure, and never 0)
    }
    var at = s.indexOf("."), head = at < 0 ? s : s.slice(0, at), tail = at < 0 ? "" : s.slice(at);
    return (v < 0 ? F.number(-1).charAt(0) : "") + F.number(Number(head)) + tail;
  }
  function pctText(v) { var n = exactNumber(v); return n === NA ? NA : n + "%"; }
  function inrText(v) {
    if (!isNum(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER) return NA;
    if (twoDecimals(Math.abs(v))) return F.inr(v);
    var n = exactNumber(Math.abs(v));
    return n === NA ? NA : (v < 0 ? F.number(-1).charAt(0) : "") + "₹" + n;
  }
  // the engine's own highest figure for one order, as a percent of the budget (live_offers.HARD_MAX_ORDER_PCT; the engine does not send it, a test compares this number with the engine's). The engine judges every request anyway.
  var PCT_CAP = 20;
  var GROUPED_WEST = /^[1-9]\d{0,2}(?:[, ]\d{3})+$/;
  var GROUPED_INDIA = /^[1-9]\d?(?:[, ]\d{2})+[, ]\d{3}$/;
  // whole rupees, at least 1, typed plain or with Indian or Western commas or spaces: "100000", "1,00,000", "100,000". Anything else (a point, a sign, an exponent, letters) is null.
  function parseRupees(t) {
    if (typeof t !== "string") return null;
    var s = t.trim();
    if (s === "") return null;
    var plain = /^[1-9]\d*$/.test(s) ? s : GROUPED_WEST.test(s) || GROUPED_INDIA.test(s) ? s.replace(/[, ]/g, "") : null;
    if (plain === null || plain.length > 15) return null;
    var n = Number(plain);
    return isNum(n) && n >= 1 ? n : null;
  }
  // a percent typed plain: above 0, at most two decimals (so what is shown is exactly what is sent; the engine checks its own upper limit and answers in its own words)
  var DECIMALS = "Use at most two decimal places, for example 2.5.";
  function parsePct(t) {
    if (typeof t !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(t.trim())) return null;
    var n = Number(t.trim());
    return isNum(n) && n > 0 ? n : null;
  }
  function pendingLine(prefix, at, now) {
    var t = when(at, now);
    return prefix + (t === null ? " takes effect at a time that is not known." : " takes effect at " + t + ".");
  }
  function limitCheck(typedText, parse, current, lockWords, kind, cap) {
    var empty = typeof typedText !== "string" || typedText.trim() === "";
    var none = {ok: false, raise: false, value: null, message: ""};
    if (empty) return none;
    var n = parse(typedText);
    if (n === null) return {ok: false, raise: false, value: null, message: kind === "budget" ? "Enter whole rupees, for example 1,00,000." : /^\d+\.\d{3,}$/.test(typedText.trim()) ? DECIMALS : "Enter a percent above 0, for example 2.5."};
    if (!isNum(current)) return {ok: false, raise: false, value: n, message: "The current limit is not known, so a change cannot be sent."};
    if (n === current) return {ok: false, raise: false, value: n, message: "That is the current limit."};
    if (cap !== null && n > cap) return {ok: false, raise: n > current, value: n, message: "The most the engine allows is " + F.number(cap) + "% of the budget."};
    var raise = n > current;
    if (raise && lockWords !== null) return {ok: false, raise: true, value: n, message: lockWords};
    return {ok: true, raise: raise, value: n, message: ""};
  }
  // stateWhy: the words for a settings state that was not read (a raise needs a fresh read of it, whatever the shell's view says); null or nothing when it was read. Lowering and cancelling never need it.
  var RAISES = "Raising the budget or the per-order limit";
  var NO_CANCEL_BUDGET = "This raise cannot be cancelled from here because the budget is not a whole number of rupees. Lower the budget to cancel it, or wait.";
  var NO_CANCEL_PCT = "This raise cannot be cancelled from here because the limit has more than two decimal places. Lower the limit to cancel it, or wait.";
  function budgetCard(approvals, view, typed, now, stateWhy, fileBad) {
    var a = isObj(approvals) ? approvals : {}, b = isObj(a.budget) ? a.budget : null, t = isObj(typed) ? typed : {}, lk = viewLocks(view, fileBad);
    var unread = text(stateWhy) !== null && lk.stop !== "stopped" ? stateWhy : null;   // (a stop is the more telling reason; it is said first)
    var rb = unread !== null ? unread : lk.raiseBudget, rm = unread !== null ? unread : lk.raiseMaxOrder;
    var shut = a.on === false ? OFF_LINE : a.on !== true ? "The approvals state could not be read." : b === null ? "The budget could not be read." : text(b.unreadable);
    var bc = shut !== null ? {ok: false, raise: false, value: null, message: shut} : limitCheck(t.budget, parseRupees, b.budget, rb, "budget", null);
    var pc = shut !== null ? {ok: false, raise: false, value: null, message: shut} : limitCheck(t.pct, parsePct, b.max_order_pct, rm, "pct", PCT_CAP);
    var known = shut === null, pr = known && isObj(b.pending_raise) ? b.pending_raise : null, pm = known && isObj(b.pending_max_order_raise) ? b.pending_max_order_raise : null;
    var blockedBudget = pr !== null && isNum(b.budget) && !(Math.floor(b.budget) === b.budget && b.budget >= 1 && b.budget <= Number.MAX_SAFE_INTEGER);
    var blockedPct = pm !== null && isNum(b.max_order_pct) && !(b.max_order_pct > 0 && b.max_order_pct <= PCT_CAP && twoDecimals(b.max_order_pct));
    var notes = [];
    var said = known ? [b.raise_cancelled_note, b.max_order_raise_cancelled_note, b.max_order_raise_note] : [];
    said.forEach(function (n) { if (text(n) !== null) notes.push(n); });
    return freeze({
      available: known, why: shut === null ? "" : shut,
      used: known && isNum(a.used) ? inrText(a.used) : NA, remaining: known && isNum(a.remaining) ? inrText(a.remaining) : NA,   // the engine's figures; never worked out here
      buysOff: text(a.buys_off), error: text(a.approvals_error),
      budget: known ? inrText(b.budget) : NA, maxOrder: known ? inrText(b.max_order) : NA, pct: known && isNum(b.max_order_pct) ? pctText(b.max_order_pct) : NA,
      pendingTo: pr !== null ? inrText(pr.amount) : null, pendingMaxOrderTo: pm !== null ? pctText(pm.pct) : null,   // the engine's own figures of a waiting raise, as the dialogs say them
      pending: pr !== null ? pendingLine("Raise to " + inrText(pr.amount), pr.effective_at, now) : null,
      pendingMaxOrder: pm !== null ? pendingLine("Raise of the per-order limit to " + pctText(pm.pct), pm.effective_at, now) : null,
      budgetCheck: freeze({ok: bc.ok, raise: bc.raise, amount: bc.value, message: bc.message}), pctCheck: freeze({ok: pc.ok, raise: pc.raise, pct: pc.value, message: pc.message}),
      // A cancel is the current figure sent again, so it can only be sent as the service sends a figure: a whole number of rupees, a percent of at most two decimals. When the engine's own figure is not one of those, there is no button
      // (it would be a button that always fails) and the card says so; lowering the limit cancels the raise too. A figure that is not known keeps its button, off.
      cancelRaise: pr !== null && !blockedBudget, cancelMaxOrderRaise: pm !== null && !blockedPct, cancelAmount: pr !== null && !blockedBudget && isNum(b.budget) ? b.budget : null, cancelPct: pm !== null && !blockedPct && isNum(b.max_order_pct) ? b.max_order_pct : null,
      noCancelBudget: blockedBudget ? NO_CANCEL_BUDGET : null, noCancelMaxOrder: blockedPct ? NO_CANCEL_PCT : null,
      notes: notes, raiseLocks: freeze({budget: rb, maxOrder: rm}),
      lockLine: !known ? "" : lk.stop === "stopped" ? stopWords("stopped", RAISES) : unread !== null ? unread : stopWords(lk.stop, RAISES, isObj(view) && view.header === true) || (fileBad === true ? FILE_OFF : "")   // both raises are off for the same reason: said once
    });
  }

  // ---- the safeguards -----------------------------------------------------------------------------------------------------------------------------
  // One row per entry of the engine's saved-file rows (safeguards_persisted). Per row: on (true: it protects now, false: it does not, null: not known), on_value (the value of its setting that protects),
  // setting (the key a save writes). A row is moved to its LESS SAFE position when the person picks "Off" for a row that is protecting or not known; what a pick writes is on_value (to protect) or its
  // opposite (to stop protecting), so the two safeguards that are less safe when their setting is ON (the T1 guard and the DDPI warning) need nothing special. No table of safeguards lives here.
  var NOT_SAME = "Not the same on every machine, or not known";   // what the engine's on: null means; it does not say which, so neither does this page
  var FLIPPED = "";   // (the card always says On for protected; how the file stores it is said only in the confirmation)
  // the one safeguard whose row says what real orders add (a stop-loss kept at Groww is a real order there); a Python test holds this name to the engine's own table
  var GTT_ROW = "GROWW_GTT_STOPS";
  function gttNote(live) {
    if (live === true) return "Real orders are on. While this safeguard is On, a real stop-loss order is kept at Groww for each live holding.";
    if (live === false) return "Real orders are off now, so no stop-loss order is placed at Groww until they are on.";
    return "Whether real orders are on is not known, so it is not known whether this places real stop-loss orders at Groww.";
  }
  // a pick is {env, want} (want true: protect, false: stop protecting); the last pick of a row counts. An object of env -> boolean is read the same way.
  function pickOf(pick, env) {
    if (Array.isArray(pick)) {
      var mine = pick.filter(function (p) { return isObj(p) && p.env === env && isBool(p.want); });
      return mine.length > 0 ? mine.pop().want : undefined;
    }
    return pull(pick, env);
  }
  function listOf(labels) { return labels.length <= 1 ? labels.join("") : labels.slice(0, -1).join(", ") + " and " + labels.slice(-1).join(""); }
  // for a dialog's title: the names while there are few, else how many
  function namesOf(labels) { return labels.length > 3 ? labels.length + " safeguards" : listOf(labels); }
  function safeguards(state, view, picked) {
    var rows = rowsOf(state), lk = locks(state, view), pick = picked;
    if (rows === null || rows.length === 0) return freeze({available: false, rows: [], changes: {}, needsOff: false, needsReal: armedFile(state), disabledOff: lk.safeguardOff, weakening: [], switchOn: [], changed: [], offNames: "", onNames: "", offList: "", onList: "", summary: "", lockLine: "", liveOrders: null, canSave: false, why: "The saved safeguards are not available."});
    var live = isObj(state) && isBool(state.live_orders) ? state.live_orders : null;
    var out = [], changes = {}, count = 0, weakening = [], switchOn = [], changed = [];
    rows.forEach(function (r) {
      var env = text(r.env), on = r.on === true ? true : r.on === false ? false : null;
      var setting = keyName(r.setting), onValue = isBool(r.on_value) ? r.on_value : null;
      var want0 = pickOf(pick, env), want = isBool(want0) ? want0 : null;
      var canChange = env !== null && setting !== null && onValue !== null;
      var isChange = want !== null && (on === null || want !== on) && canChange;
      var weaken = isChange && want === false;   // moving to the less safe position: the engine's row says it protects now (or not known)
      var label = text(r.label) || env || NA, guards = text(r.guards) || "";
      var word = on === null ? "Not known" : on ? "On (protects)" : "Off";
      if (isChange) {
        put(changes, setting, want ? onValue : !onValue);
        count++;
        if (weaken) weakening.push(label); else switchOn.push(label);
        changed.push(freeze({env: env, label: label, guards: guards, direction: weaken ? "off" : "on", was: word, inverted: onValue === false}));
      }
      out.push(freeze({env: env === null ? NA : env, setting: setting, label: label, guards: guards, on: on, onValue: onValue, picked: want === null ? on : want, changed: isChange, direction: isChange ? (weaken ? "off" : "on") : null,
        canChange: canChange, inverted: onValue === false, word: word, detail: on === null ? NOT_SAME : "", tone: on === true ? "none" : "warning", flip: onValue === false ? FLIPPED : "",
        note: env === GTT_ROW ? gttNote(live) : "", offLock: lk.safeguardOff, offDisabled: canChange && on !== false && lk.safeguardOff !== null}));
    });
    var needsOff = weakening.length > 0, blocked = needsOff && lk.safeguardOff !== null;
    var summary = count === 0 ? "Nothing is changed." : (weakening.length > 0 ? "Will be switched off: " + listOf(weakening) + "." : "") + (weakening.length > 0 && switchOn.length > 0 ? " " : "") + (switchOn.length > 0 ? "Will be switched on: " + listOf(switchOn) + "." : "");
    return freeze({available: true, rows: out, changes: changes, needsOff: needsOff, needsReal: armedFile(state), disabledOff: lk.safeguardOff, weakening: weakening, switchOn: switchOn, changed: changed, offNames: namesOf(weakening), onNames: namesOf(switchOn), offList: listOf(weakening), onList: listOf(switchOn), summary: summary, liveOrders: live,
      lockLine: blocked || lk.safeguardOff === null ? "" : lk.safeguardOff + " Switching a safeguard on still works.", canSave: count > 0 && !blocked, why: blocked ? lk.safeguardOff : ""});
  }

  // ---- the other cards ---------------------------------------------------------------------------------------------------------------------------
  function savedWord(v) { return v === true ? "Saved" : v === false ? "Not set" : NA; }
  function plainText(v) { return typeof v === "string" ? v : ""; }
  // one secret box: a new text replaces it, Remove sends the empty text, nothing typed sends nothing (the saved value is never shown back)
  function secretChange(changes, key, typedText, remove) {
    if (remove === true) put(changes, key, "");
    else if (typeof typedText === "string" && typedText.trim() !== "") put(changes, key, typedText.trim());
  }
  function alerts(state) {
    var s = settingsOf(state), hook = text(s.notify_webhook_url) !== null;
    return freeze({email: plainText(s.notify_email_to), webhook: has(s, "notify_webhook_url") ? (hook ? "A webhook is saved" : "No webhook") : NA,
      heartbeat: savedWord(s.heartbeat_set), token: savedWord(s.telegram_token_set), chat: savedWord(s.telegram_chat_set),
      telegramAlerts: isBool(s.telegram_alerts) ? s.telegram_alerts : null, telegramCommands: isBool(s.telegram_commands) ? s.telegram_commands : null, needsReal: armedFile(state)});
  }
  // a box whose text holds a character that cannot be seen is refused whole (the words once, the box named in bad), and a secret that is being removed is not read at all
  function alertsChanges(state, entered) {
    var s = settingsOf(state), f = isObj(entered) ? entered : {}, c = {}, problems = [], bad = [];
    function refuse(name, text, removing) { if (removing !== true && unseen(text)) { addOnce(problems, UNSEEN); bad.push(name); return true; } return false; }
    if (typeof f.email === "string" && !refuse("email", f.email) && f.email.trim() !== plainText(s.notify_email_to)) c.notify_email_to = f.email.trim();
    if (!refuse("webhook", f.webhook, f.webhookRemove)) secretChange(c, "notify_webhook_url", f.webhook, f.webhookRemove);
    if (!refuse("heartbeat", f.heartbeat, f.heartbeatRemove)) secretChange(c, "heartbeat_url", f.heartbeat, f.heartbeatRemove);
    if (!refuse("token", f.token, f.tokenRemove)) secretChange(c, "telegram_bot_token", f.token, f.tokenRemove);
    if (!refuse("chat", f.chat, f.chatRemove)) secretChange(c, "telegram_chat_id", f.chat, f.chatRemove);
    if (isBool(f.telegramAlerts) && f.telegramAlerts !== s.telegram_alerts) c.telegram_alerts = f.telegramAlerts;
    if (isBool(f.telegramCommands) && f.telegramCommands !== s.telegram_commands) c.telegram_commands = f.telegramCommands;
    return freeze({changes: c, count: Object.keys(c).length, problems: problems, bad: bad});
  }

  // the choices of the watch's source and of the emails' summary writer: the labels are this page's own words; a test holds the values to the engine's own lists
  function opt(value, label) { return freeze({value: value, label: label}); }
  var SOURCES = freeze({in: freeze([opt("deals", "Bulk + block deals"), opt("bulk", "Bulk deals only"), opt("block", "Block deals only"), opt("insider", "Insider (PIT) filings"), opt("all", "Bulk + block deals and insider filings")]),
    us: freeze([opt("congress", "Congress trades"), opt("insider", "Insider filings")])});
  var WRITERS = freeze([opt("claude", "Claude Haiku (default; the rules when it fails)"), opt("auto", "Ollama, then Claude (falls back to the rules)"), opt("ollama", "Ollama only (falls back to the rules)"),
    opt("rules", "Written by the rules (no AI)"), opt("none", "No summary")]);
  function optionsOf(table, current) {
    var list = table.map(function (p) { return {value: p.value, label: p.label}; });
    if (text(current) !== null && !list.some(function (o) { return o.value === current; })) list.push({value: current, label: current + " (as saved)"});
    return list;
  }
  // the most names the engine takes (config.MAX_INVESTORS; a test compares this number with the engine's). The engine judges every request anyway.
  var MAX_INVESTORS = 10;
  function investorsOf(s) { return Array.isArray(s.investors) ? s.investors.filter(function (x) { return text(x) !== null; }) : []; }
  // The box's text read as the engine reads a list of names (config.parse_investors): a line break ends a name, the spaces inside a name are squeezed to one, a name that differs only in its capitals
  // or its inner spaces from an earlier one is the same name, and the limit is judged on what is left. The page sends this list, joined by commas (so a comma inside a name is flagged, not sent).
  function investorList(v) {
    var names = [], seen = [], comma = false;
    if (unseen(v, true, true)) return freeze({names: [], tooMany: false, comma: false, invisible: true});
    (typeof v === "string" ? v : "").split(/[\r\n]+/).forEach(function (line) {
      var name = line.split(/\s+/).filter(function (x) { return x !== ""; }).join(" ");
      if (name.indexOf(",") >= 0) comma = true;
      if (name !== "" && seen.indexOf(name.toUpperCase()) < 0) { seen.push(name.toUpperCase()); names.push(name); }
    });
    return freeze({names: names, tooMany: names.length > MAX_INVESTORS, comma: comma, invisible: false});
  }
  function watch(state) {
    var s = settingsOf(state), known = pull(SOURCES, s.market) || [];
    return freeze({investors: investorsOf(s), investorsText: investorsOf(s).join("\n"), maxInvestors: MAX_INVESTORS, source: text(s.watch_source) || NA, sources: optionsOf(known, s.watch_source),
      bse: isBool(s.bse_deals) ? s.bse_deals : null, flows: isBool(s.flows_breadth) ? s.flows_breadth : null,
      tradingview: freeze({value: isBool(s.tradingview_screener) ? s.tradingview_screener : null, disabled: s.tradingview_allowed === false,
        note: s.tradingview_allowed === false ? "Not available here: this copy is set as the server, which never calls TradingView." : ""}), needsReal: armedFile(state)});
  }
  function watchChanges(state, entered) {
    var s = settingsOf(state), f = isObj(entered) ? entered : {}, c = {}, problems = [], bad = [];
    if (typeof f.investors === "string") {
      var list = investorList(f.investors);
      if (list.invisible) { addOnce(problems, UNSEEN); bad.push("investors"); }
      else if (list.comma) problems.push("A name cannot contain a comma: the engine reads a comma as the end of a name.");
      else if (list.tooMany) problems.push("Follow at most " + MAX_INVESTORS + " investors. There are " + list.names.length + " here.");
      else if (list.names.join("\n") !== investorsOf(s).join("\n")) c.watch_investors = list.names.join(",");
    }
    if (typeof f.source === "string" && f.source !== s.watch_source) c.watch_source = f.source;
    if (isBool(f.bse) && f.bse !== s.bse_deals) c.bse_deals = f.bse;
    if (isBool(f.flows) && f.flows !== s.flows_breadth) c.flows_breadth = f.flows;
    if (isBool(f.tradingview) && s.tradingview_allowed !== false && f.tradingview !== s.tradingview_screener) c.tradingview_screener = f.tradingview;
    return freeze({changes: c, count: Object.keys(c).length, problems: problems, bad: bad});
  }
  // A time of day as the engine reads it (config.parse_hhmm): one or two digits, a colon, two digits, spaces around it allowed, hours up to 23 and minutes up to 59; written as HH:MM (what the
  // engine saves and reads back the same way). Anything else is null: the page asks for a better one and sends nothing.
  function timeOf(v) {
    if (typeof v !== "string" || unseen(v, false, true)) return null;
    var parts = v.trim().split(":");
    if (parts.length !== 2) return null;
    var h = parts.shift(), m = parts.shift();
    if (!/^\d{1,2}$/.test(h) || !/^\d{2}$/.test(m) || Number(h) > 23 || Number(m) > 59) return null;
    return (h.length === 1 ? "0" : "") + h + ":" + m;
  }
  function emails(state) {
    var s = settingsOf(state);
    return freeze({morningOn: isBool(s.digest_morning_on) ? s.digest_morning_on : null, eveningOn: isBool(s.digest_evening_on) ? s.digest_evening_on : null,
      morning: timeOf(s.digest_morning) || NA, evening: timeOf(s.digest_evening) || NA, writer: text(s.digest_writer) || NA, writers: optionsOf(WRITERS, s.digest_writer),
      bulletin: isBool(s.digest_bulletin) ? s.digest_bulletin : null, charts: isBool(s.digest_charts) ? s.digest_charts : null,
      channel: s.digest_channel === true ? "Sent by the watch service on NSE trading days to your email or webhook. They never place an order."
        : s.digest_channel === false ? "No email address or webhook is set, so nothing is sent. Preview still works." : "", needsReal: armedFile(state)});
  }
  function flip(c, saved, entered, name, key) { var v = pull(entered, name); if (isBool(v) && v !== pull(saved, key)) put(c, key, v); }
  function emailTime(c, problems, bad, saved, entered, name, key) {
    var v = pull(entered, name);
    if (typeof v !== "string") return;
    if (unseen(v, false, true)) { addOnce(problems, UNSEEN); bad.push(name); return; }
    var t = timeOf(v);
    if (t === null) problems.push("Enter the " + name + " time as hours and minutes, for example 09:00.");
    else if (t !== pull(saved, key)) put(c, key, t);
  }
  function emailsChanges(state, entered) {
    var s = settingsOf(state), f = isObj(entered) ? entered : {}, c = {}, problems = [], bad = [];
    flip(c, s, f, "morningOn", "digest_morning_on"); flip(c, s, f, "eveningOn", "digest_evening_on"); flip(c, s, f, "bulletin", "digest_bulletin"); flip(c, s, f, "charts", "digest_charts");
    emailTime(c, problems, bad, s, f, "morning", "digest_morning"); emailTime(c, problems, bad, s, f, "evening", "digest_evening");
    if (typeof f.writer === "string" && f.writer !== s.digest_writer) c.digest_writer = f.writer;
    return freeze({changes: c, count: Object.keys(c).length, problems: problems, bad: bad});
  }
  function checks(state, view) {
    var s = settingsOf(state), lk = locks(state, view);
    return freeze({claude: isBool(s.integration_claude) ? s.integration_claude : null, runCheck: freeze({available: lk.runCheck === null, why: lk.runCheck || ""}),
      forget: freeze({available: lk.forget === null, why: lk.forget || ""}), needsReal: armedFile(state)});
  }
  function checksChanges(state, entered) {
    var s = settingsOf(state), f = isObj(entered) ? entered : {}, c = {};
    if (isBool(f.claude) && f.claude !== s.integration_claude) c.integration_claude = f.claude;
    return freeze({changes: c, count: Object.keys(c).length});
  }

  // ---- what this page shows and cannot change -------------------------------------------------------------------------------------------------------
  function readOnly(state, view) {
    var s = settingsOf(state), c = isObj(state) && isObj(state.connections) ? state.connections : {}, real = realOrders(state), stop = locks(state, view).stop === "stopped" ? "Stopped" : locks(state, view).stop === "running" ? "Not stopped" : NA;
    var market = s.market === "in" ? "India (NSE)" : s.market === "us" ? "US" : text(s.market) || NA;
    var ON_SERVER = "Then restart the watch and the dashboard.";
    return [
      {label: "Real Groww orders", value: onOff(real), how: ".env only: set in the .env file on the server, then restart the watch and the dashboard. No dashboard can change it."},
      {label: "Market", value: market, how: "The MARKET= line in the .env file on the server (in for India, us for the US). " + ON_SERVER},
      {label: "Broker", value: text(s.broker) || NA, how: "The BROKER= line in the .env file on the server. " + ON_SERVER},
      {label: "Groww keys present", value: yesNo(c.groww_credentials), how: "The GROWW_API_KEY line with GROWW_API_SECRET (or GROWW_TOTP_SECRET), or the GROWW_ACCESS_TOKEN line, in the .env file on the server. " + ON_SERVER},
      {label: "Claude key present", value: yesNo(c.claude), how: "The ANTHROPIC_API_KEY line in the .env file on the server. " + ON_SERVER},
      {label: "Daily emails can be sent", value: yesNo(s.digest_channel), how: "Needs an email address or webhook (set on the Alerts card) and the RESEND_API_KEY line in the .env file on the server."},
      {label: "Practice starting cash", value: F.inr(s.paper_starting_cash), how: "The PAPER_STARTING_CASH= line in the .env file on the server. " + ON_SERVER},
      {label: "Kill switch", value: stop, how: RELEASE}
    ];
  }
  // the four connections the engine reports, in words: a key that is saved, whether Groww is in use, where the data and the prices come from. Nothing is worked out: a missing or odd answer reads Not available
  // (a source the table does not know is shown as the engine wrote it)
  var SOURCE_WORDS = freeze({nse: "NSE", yahoo: "Yahoo", groww: "Groww"});
  function sourceWord(v) { var t = text(v); return t === null ? NA : has(SOURCE_WORDS, t) ? pull(SOURCE_WORDS, t) : t; }
  function connections(state) {
    var c = isObj(state) && isObj(state.connections) ? state.connections : {};
    return [{label: "Claude", value: c.claude === true ? "A key is saved" : c.claude === false ? "No key is saved" : NA}, {label: "Groww", value: c.groww === true ? "In use" : c.groww === false ? "Not in use" : NA},
      {label: "Data source", value: sourceWord(c.data)}, {label: "Prices", value: sourceWord(c.prices)}];
  }

  // ---- the pre-market check's answer, in words ----------------------------------------------------------------------------------------------------
  // The engine's own answer (its counts, the steps of the last stored result, its one line and level, its buy block) as words. Nothing is worked out here: the counts are the engine's, a step is Passed, Failed or Skipped by
  // its own flags (a skipped step is Skipped though the engine marks it ok), the line is the engine's own text and its level gives the tone, and the buy block is the engine's own text. The page adds no pass of its own:
  // it never shows an "ok" line over a count of failed steps (it says Failed and the engine's counts) or over a run in which nothing was checked (it says so in its own sentence), and green is shown only for a line the
  // engine itself calls ok (level ok and ok true), never for a run with a failed step or with nothing checked.
  var NO_COUNTS = "The counts of the last run are not available.";
  var BUYS_ELSEWHERE = "Whether buys are paused is shown on the System health tab.";
  function isCount(v) { return typeof v === "number" && isFinite(v) && Math.floor(v) === v && v >= 0; }
  function countWords(c) { return (c.failed > 0 ? c.failed + " failed, " : "") + c.passed + " passed" + (c.skipped > 0 ? ", " + c.skipped + " skipped" : ""); }
  function stepOf(x) {
    var word = x.skipped === true ? "Skipped" : x.ok === true ? "Passed" : x.ok === false ? "Failed" : NA;
    return {name: text(x.name) || NA, word: word, tone: word === "Passed" ? "profit" : word === "Failed" ? "loss" : "none", detail: text(x.detail) || ""};
  }
  function integration(answer, now) {
    var none = {state: "unavailable", enabled: null, running: null, runningLine: "", ranAt: "", verdict: "The result of the pre-market check is not available.", counts: NA, nothing: false, tone: "none", steps: [], buys: BUYS_ELSEWHERE, buysTone: "none"};
    if (!isObj(answer)) return freeze(none);
    var last = isObj(answer.last) ? answer.last : null, line = isObj(answer.line) ? answer.line : {}, c = isObj(answer.counts) ? answer.counts : null, countsOk = c !== null && isCount(c.passed) && isCount(c.failed) && isCount(c.skipped);
    var running = typeof answer.running === "boolean" ? answer.running : null, enabled = typeof answer.enabled === "boolean" ? answer.enabled : null, block = text(answer.canary);
    var buys = BUYS_ELSEWHERE, buysTone = "none";
    if (block !== null) { buys = "New buys are paused. The engine's reason: " + block; buysTone = "loss"; }
    else if (answer.canary === null) buys = enabled === false ? "The daily pre-market check is switched off, so it pauses no buys." : "The engine reports no pause of new buys from the pre-market check.";
    var out = {state: "result", enabled: enabled, running: running, runningLine: running === true ? "A check is running now. The result below is from the last finished run. This page asks the engine again every 3 seconds." : "", ranAt: "", verdict: "", counts: NA, nothing: false, tone: "none",
      steps: [], buys: buys, buysTone: buysTone};
    if (answer.unreadable === true) { out.state = "unreadable"; out.tone = "warning"; out.verdict = "The saved result of the pre-market check could not be read, so it is not known whether a check passed."; return freeze(out); }
    if (last === null) { out.state = "never"; out.verdict = "The pre-market check has not run yet."; return freeze(out); }
    out.steps = (Array.isArray(last.steps) ? last.steps : []).filter(isObj).map(stepOf);
    var at = when(last.at, now);
    out.ranAt = at === null ? "" : "Ran " + at;
    var words = text(line.text), bad = line.level === "bad" || line.ok === false, good = line.level === "ok" && line.ok === true;
    if (!countsOk) { out.verdict = NO_COUNTS; out.tone = "warning"; return freeze(out); }
    if (c.passed === 0 && c.failed === 0) {   // nothing was checked: the engine's line when it says so (or says failed), else the page's own sentence, never an ok line
      out.nothing = true; out.counts = ""; out.verdict = bad && words !== null ? words : "Nothing was checked (" + c.skipped + " skipped), so this is not a pass."; out.tone = bad ? "loss" : "warning"; return freeze(out);
    }
    out.counts = countWords(c);
    if (c.failed > 0) { out.verdict = bad && words !== null ? words : "Failed: " + out.counts; out.tone = "loss"; return freeze(out); }
    out.verdict = words || out.counts;
    out.tone = bad ? "loss" : good ? "profit" : "none";
    return freeze(out);
  }

  // ---- the dialogs of the guarded sends -------------------------------------------------------------------------------------------------------------
  function row(label, value) { return {label: label, value: value}; }
  function dialogFor(kind, view, detail) {
    var d = isObj(detail) ? detail : {}, stop = isObj(view) && view.halted === true;
    var stopRow = stop ? [row("Trading", "Stopped")] : [];
    if (kind === "real") return {title: "Let the agent place real orders by itself", body: "Real Groww orders are on or could not be confirmed off, so automatic trading could place REAL orders with real money, without asking you each time. Type the word to confirm.", rows: stopRow.concat([row("Order mode", "Automatic: real orders")]), typed: "REAL", confirmLabel: "Save with real orders"};
    if (kind === "off") return {title: "Switch safeguards off", body: "This moves what is listed below to its less safe position. Type the word to confirm, or leave them on.", rows: (Array.isArray(d.labels) ? d.labels : []).filter(function (l) { return text(l) !== null; }).slice(0, 8).map(function (l) { return row("Switched off", l); }), typed: "OFF", confirmLabel: "Switch off"};
    if (kind === "enable") return {title: "Enable real orders", body: "From now on approvals you press place REAL orders on Groww, up to the budget. The engine checks every condition again. Type the word to confirm.", rows: stopRow.concat([row("Budget", inrText(d.budget))]), typed: "ENABLE", confirmLabel: "Enable real orders"};
    if (kind === "disable") return {title: "Disable real orders", body: "Approvals will go to the practice account again.", rows: stopRow, typed: null, confirmLabel: "Disable"};
    if (kind === "raise-budget") return {title: "Raise the budget", body: "A raise waits 10 minutes after you confirm before it takes effect. Type the word to confirm.", rows: [row("Now", inrText(d.current)), row("New budget", inrText(d.amount))], typed: "RAISE", confirmLabel: "Raise the budget"};
    if (kind === "raise-max-order") return {title: "Raise the per-order limit", body: "A raise waits 10 minutes after you confirm before it takes effect. Type the word to confirm.", rows: [row("Now", pctText(d.current)), row("New limit", pctText(d.pct))], typed: "RAISE", confirmLabel: "Raise the limit"};
    if (kind === "run-check") return {title: "Run the pre-market check now?", body: "It reads NSE, BSE, Yahoo and, with a saved token, Groww (read only, no new login), and, if the Claude step is on, makes one tiny paid Claude call. If a check fails, new automatic buys are paused until a check passes. With real orders on, from 09:10 on a trading day new automatic buys also wait until a check has passed that day.", rows: stopRow, typed: null, confirmLabel: "Run the check"};
    if (kind === "forget") return {title: "Forget seen deals?", body: "This deletes the list of deals already seen, the recommendations made so far and the Live account curve. The practice account and its curve are kept. It cannot be undone.", rows: stopRow, typed: null, confirmLabel: "Forget seen deals"};
    return null;
  }

  // ---- the engine's answer -------------------------------------------------------------------------------------------------------------------------------
  function result(tone, words, reread, askWord) { return freeze({tone: tone, text: words, reread: reread, askWord: askWord === undefined ? null : askWord}); }
  // the word the engine says a save still needs: exactly one of the two words a save can ask for (the dialogs' own words), else nothing
  function askedWord(w) { return w === dialogFor("real").typed || w === dialogFor("off").typed ? w : null; }
  // "Nothing was sent" is said only for a refusal made before anything left the browser: the sending service and the client mark those themselves (notSent: true, status 0). Words decide nothing, and an answer
  // that arrived (answered) is never said to be "not sent". A failure with a 2xx status is a request that left and an answer that could not be read.
  var UNREADABLE_ANSWER = "The engine's answer could not be read. The change may have been saved; the card shows what the engine says now.";
  var RAISE_NOW = "The engine says this is a raise now. Nothing was changed. The card shows what the engine says now; enter the figure again if you still want it.";
  var UNREADABLE_DONE = "The engine's answer could not be read. The action may have been done; the page reads the engine again.";
  function failed(x, answered, kind) {
    var act = kind === "action";   // a press that does something (run the check, forget seen deals) rather than saves a setting: it was done, not saved
    var asked = askedWord(x.needsWord);
    if (asked !== null) return result("warning", "The engine asks for " + asked + ": the saved settings are not what this page showed.", true, asked);
    var words = text(x.message);
    if (x.status >= 200 && x.status < 300) return result("warning", act ? UNREADABLE_DONE : UNREADABLE_ANSWER, true);
    if (x.status === 400 && words !== null && /\btype RAISE to confirm\b/.test(words)) return result("warning", RAISE_NOW, true);   // what the page took for a lowering is a raise to the engine: nothing was changed, and nothing is sent again by itself
    if (x.status === 0) {
      if (x.message === TIMEOUT_MESSAGE) return result("warning", act ? "The answer did not arrive in time. The action may have been done; the page reads the engine again." : "The answer did not arrive in time. The change may have been saved; the page reads the engine again.", true);
      if (x.notSent === true && answered !== true) return result("warning", "Nothing was sent: " + (words === null ? "that change cannot be sent." : words), false);
      return result("warning", (words === null ? "The engine could not be reached." : words) + (act ? " Whether it was done is not known; the page reads the engine again." : " Whether anything was saved is not known; the page reads the engine again."), true);
    }
    return result("loss", words === null ? "The engine refused, without saying why (" + x.status + ")." : words, x.status === 403 || x.status >= 500);
  }
  // the success of Forget says all that the dialog says was deleted; when the engine lists what it removed, its names (text only, as sent) follow
  var FORGOTTEN = "Forgotten: the list of deals already seen, the recommendations made so far and the Live account curve. The practice account and its curve are kept.";
  function removedNames(list) { var names = list.filter(function (n) { return text(n) !== null; }).slice(0, 5); return names.length > 0 ? " The engine removed: " + names.join(", ") + "." : ""; }
  // answered: true for something the engine answered (a resolved request), false or nothing for a failure the page was handed (a rejected one)
  function outcome(x, now, answered, kind) {
    if (!isObj(x)) return result("warning", "The engine's answer was not understood. The page reads the engine again.", true);
    if (isNum(x.status) && typeof x.message === "string") return failed(x, answered === true, kind);
    if (text(x.error) !== null) return result("loss", x.error, false);   // a body that carries an error is never a success, whatever else it holds
    if (text(x.warning) !== null) return result("warning", x.warning, true);
    if (x.ok === true && isObj(x.applied)) return result("profit", "Saved.", true);
    if (x.ok === true && Array.isArray(x.removed)) return result("profit", x.removed.length === 0 ? "There was nothing to forget." : FORGOTTEN + removedNames(x.removed), true);
    if (x.live_enabled === true) return result("profit", "Real orders are enabled: you approve each one.", true);
    if (x.live_enabled === false) return result("profit", "Real orders are disabled. Approvals go to the practice account.", true);
    if (x.applied === true) return result("profit", "Saved. The new limit applies now.", true);
    if (x.applied === false) {
      var t = when(x.effective_at, now);
      return result("warning", "The raise is waiting" + (t === null ? "." : " and takes effect at " + t + "."), true);
    }
    if (x.started === true) return result("profit", "The check was started.", false);
    if (x.started === false && x.running === true) return result("warning", "A check is already running.", false);
    if (typeof x.subject === "string" && typeof x.html === "string") return result("none", "The email preview is ready.", false);
    return result("warning", "The engine answered, but this page did not understand the answer. It reads the engine again.", true);
  }

  publish("SettingsModel", freeze({NA: NA, OFF_LINE: OFF_LINE, SOURCES: SOURCES, WRITERS: WRITERS, locks: locks, fileUnreadable: fileUnreadable, FILE_OFF: FILE_OFF, stopState: stopState, headerOnly: headerOnly, realOrders: realOrders, orderMode: orderMode, enableCard: enableCard,
    budgetCard: budgetCard, PCT_CAP: PCT_CAP, MAX_INVESTORS: MAX_INVESTORS, timeOf: timeOf, unseen: unseen, investorList: investorList, pctText: pctText, inrText: inrText, parseRupees: parseRupees, parsePct: parsePct, safeguards: safeguards, pairs: pairs, alerts: alerts, alertsChanges: alertsChanges, watch: watch, watchChanges: watchChanges,
    emails: emails, emailsChanges: emailsChanges, checks: checks, checksChanges: checksChanges, readOnly: readOnly, connections: connections, integration: integration, dialogFor: dialogFor, outcome: outcome}));
})();
