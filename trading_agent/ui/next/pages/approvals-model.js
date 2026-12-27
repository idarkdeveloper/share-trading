// The approvals model: decides when the buttons that can place REAL orders are on, and what the confirmation shows. Pure: it reads the
// engine's answers and the page's own memory, keeps nothing, changes nothing, never reads the clock (the page passes `now`), never
// sends anything. Every figure is a field the engine supplied, passed through Format; nothing is added, multiplied or compared for
// size except to decide a button. Any doubt (a missing field, a time without a zone, a state that could not be read, a mode that is not
// exactly known) turns Review and Place off with a plain reason. Reject is the safe action: it stays on for a pending offer whose id
// can be used, also while trading is stopped, with AUTO_TRADE on, past the expiry time, or with no review.
//
// build(raw, now, local): raw = {approvals, state}, each a Loader result ({ok: true, data} or {ok: false, status, message}).
// local = {reviews: {[id]: {at, answer}}, busy: {[id]: "review"|"approve"|"reject"}, unknown: {[id]: true}, stopped?: true}; `at` is the
// page clock (ms) when the review answer arrived; `stopped` is the shell's own confirmed-stop hold. The engine's review answer does not carry
// the review time (live_approval._public leaves `reviewed_at` out), so the page's own record is the time that counts; if an answer ever does
// carry `reviewed_at` it is held to the same rule as well (zoned, not in the future, under two minutes), and a time that cannot be read is
// "not reviewed". The offer's code is the engine's (the first four characters of the id, in capitals), typed exactly: the dialog compares
// with no trimming and no case folding.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;

  var NA = F.NA, ERROR_TEXT = "Could not load this. Try again.";
  var REVIEW_MAX_AGE_MS = 120000;
  var has = Object.prototype.hasOwnProperty;
  var ID_RE = /^[0-9a-f]{12}$/, CODE_RE = /^[0-9A-F]{4}$/;
  var LATE_FOUND = "Found at Groww after it was marked not placed. Check Groww now.";   // live_offers._finish: the order was found after the owner marked it not placed
  var OUTCOME_NOT_KNOWN = "This offer's order may have reached Groww and its outcome is not known. Check Groww.";   // live_offers.UNKNOWN_SENTENCE
  var EXCEPTION_WORDS = /^(?=[^:\s]*[a-z])[A-Za-z_][\w.]*: /;
  var BUDGET_NOTE = "Change the budget and the per-order limit on the Settings page.";
  var SCORECARD_NOTE = "Real orders are switched on from the Settings page.";

  var STOPPED = "Trading is stopped (kill switch). Review and Place are off; Reject still works. Only python -m trading_agent kill-switch --release, run on the server, undoes this.";
  var NO_STATE = "The engine's state could not be read, so it is not known whether trading is stopped. Review and Place are off.";
  var NO_CLOCK = "This page's clock is not known, so nothing can be reviewed or placed.";
  var EXPIRED = "This offer has expired. Nothing can be placed.";
  var UNKNOWN = "The result of the last order is not known. This page is checking and will not send it again.";
  var BUSY = "Another action on this offer is still running.";
  var ELSEWHERE = "Another order is being placed. Wait for its answer.";
  var NO_REVIEW = "Review first: the final price, your cash and every check.";
  var STALE = "Review again: the last review is more than 2 minutes old.";
  var NO_TIME = "Review again: the time of the last review is not known.";
  var UNMATCHED = "The review does not match this offer. Review again.";
  var UNREADABLE = "The review could not be read. Review again.";
  var BAD_LOCAL = "This page's own record of actions could not be read.";
  var GROWW_HELPER = "Review reads the price and your cash from Groww now.";

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : null; }
  function plain(v) { if (v === null || typeof v !== "object" || Object.prototype.toString.call(v) !== "[object Object]") return false; var p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; }
  function own(o, k) { return isObj(o) && has.call(o, k) ? o[k] : undefined; }
  function clockOk(now) { return typeof now === "number" && F.isTime(now); }
  function zonedMs(v) { return typeof v === "string" ? F.toMs(v) : null; }

  // The engine's own sentences for an offer made in another mode (live_offers.Approvals._mode_problem).
  function modeProblem(made, current) {
    if (made === current && (made === "dry" || made === "live")) return null;   // two missing or unknown modes are not "the same mode"
    if (made === "dry") return "This offer was made in practice mode and approvals are now real. Wait for a new offer.";
    if (made === "live") return "This offer was made with real orders and approvals are now practice. Wait for a new offer.";
    return "This offer has no mode. Wait for a new offer.";
  }

  // ---- what the engine's order states read as ----------------------------------------------------------------------------------
  function orderStatus(o) {
    var st = o.status;
    var late = (st === "placed" || st === "done") && o.error === LATE_FOUND ? ". " + o.error : "";   // the engine's note on an order found at Groww after it was marked not placed
    if (st === "pending") return {word: "Awaiting approval", tone: "warning"};
    if (st === "executing") return {word: "Submitted: placing", tone: "warning"};
    if (st === "placed") return {word: "Submitted: placed, not filled yet" + late, tone: "warning"};
    if (st === "done") {
      if (isNum(o.filled) && o.filled > 0) {
        var w = "Confirmed: filled " + F.number(o.filled) + " × " + F.inr(o.fill_price);
        if (isNum(o.qty) && o.filled < o.qty) w += " (part: " + F.number(o.filled) + " of " + F.number(o.qty) + ")";
        return {word: w + late, tone: late ? "warning" : "profit"};
      }
      return {word: "Submitted: placed but nothing filled" + late, tone: "warning"};
    }
    if (st === "failed") return {word: (o.mode === "dry" ? "Not placed in the practice account" : "Rejected by the broker: NOT placed") + (text(o.error) ? ". " + o.error : ""), tone: "loss"};   // failed: the order was not placed (live_offers._place)
    if (st === "unknown") return {word: "Outcome not known: check Groww" + (text(o.error) ? ". " + o.error : ""), tone: "warning"};   // the order may have reached Groww (live_offers._place): never worded as placed or as not placed
    if (st === "rejected") return {word: "Rejected: nothing placed", tone: "none"};
    if (st === "expired") return {word: "Expired: nothing placed", tone: "none"};
    return {word: "Unknown: " + (text(st) || NA), tone: "warning"};
  }

  function titleOf(o) {
    var side = o.side === "buy" || o.side === "sell" ? o.side.toUpperCase() : NA;
    return side + " " + F.number(o.qty) + " × " + (text(o.symbol) || NA);
  }
  function valueOf(o) { return isNum(o.est_value) ? "about " + F.inr(o.est_value) : NA; }
  function realOffer(o, mode) { return !(o.mode === "dry" && mode === "dry"); }
  function codeOk(o) { return typeof o.id === "string" && typeof o.code === "string" && CODE_RE.test(o.code) && o.code === o.id.slice(0, 4).toUpperCase(); }

  // The first thing wrong with the offer's own fields, as a sentence; null when everything the page needs is there and usable.
  function fieldProblem(o) {
    var bad = null;
    function need(ok, what) { if (!ok && bad === null) bad = "This offer's " + what + " is missing or not readable, so it cannot be reviewed or placed."; }
    need(typeof o.id === "string" && ID_RE.test(o.id), "id");
    need(codeOk(o), "code");
    need(o.side === "buy" || o.side === "sell", "side");
    need(text(o.symbol) !== null, "stock");
    need(isNum(o.qty) && o.qty > 0 && Math.floor(o.qty) === o.qty, "quantity");
    need(isNum(o.ref_price) && o.ref_price > 0, "price");
    need(isNum(o.est_value) && o.est_value > 0, "value");
    need(zonedMs(o.expires_at) !== null, "expiry time");
    return bad;
  }

  // ---- the page-wide reason Review and Place are off ---------------------------------------------------------------------------
  function blockedReason(stateRes, ap, local) {
    if (local.stopped) return STOPPED;
    if (!isObj(stateRes) || stateRes.ok !== true || !isObj(stateRes.data)) return NO_STATE;
    var st = stateRes.data;
    if (isObj(st.halt)) return STOPPED;
    var s = st.settings;
    if (!(isObj(s) && typeof s.real_orders_persisted === "boolean" && typeof s.auto_trade_persisted === "boolean" && has.call(st, "halt") && st.halt === null)) return NO_STATE;
    if (st.page !== "live") return "Approvals are on the Live page only. Review and Place are off.";
    if (typeof ap.approvals_error === "string" && ap.approvals_error) return ap.approvals_error;   // a money file cannot be read: the engine's own sentence
    var auto = "AUTO_TRADE is on. Approvals do not work while the agent places orders itself; Review and Place are off.";
    if (ap.auto_trade === true) return auto;
    if (ap.auto_trade !== false) return "It is not known whether AUTO_TRADE is on, so Review and Place are off.";
    if (s.auto_trade_persisted === true || (has.call(s, "auto_trade") && s.auto_trade !== false)) return auto;
    if (s.auto_trade_mixed === true) return "The saved AUTO_TRADE lines disagree, so automatic trading may be on for the agent; Review and Place are off.";   // the engine says so: treated as automatic
    // null = the engine could not read the saved .env: treated like mixed, for safety. A MISSING field is not (Deals fixtures from before the field exist say nothing).
    if (s.auto_trade_mixed === null) return "The saved .env could not be read, so it is not known whether automatic trading is on; Review and Place are off.";
    if (ap.mode === "live") {
      if (ap.live_orders_flag !== true || ap.live_enabled !== true) return "Real orders are not switched on at the engine, so Review and Place are off.";
    } else if (ap.mode !== "dry") return "The engine's approval mode is not known, so Review and Place are off.";
    return null;
  }

  // ---- a review answer against one offer ---------------------------------------------------------------------------------------
  // -> {kind: "none"|"unmatched"|"unreadable"|"blocked"|"ok", text}
  function verdict(entry, o, mode) {
    if (!isObj(entry) || !isObj(entry.answer)) return {kind: "none", text: NO_REVIEW};
    var a = entry.answer, ao = a.offer;
    if (!isObj(ao) || ao.id !== o.id) return {kind: "none", text: NO_REVIEW};
    if (ao.side !== o.side || ao.symbol !== o.symbol || ao.qty !== o.qty || ao.ref_price !== o.ref_price || ao.expires_at !== o.expires_at) return {kind: "unmatched", text: UNMATCHED};
    var mp = modeProblem(ao.mode, mode);
    if (mp) return {kind: "unmatched", text: mp};
    if (!Array.isArray(a.checks) || a.checks.length === 0) return {kind: "unreadable", text: UNREADABLE};
    for (var i = 0; i < a.checks.length; i++) {
      var c = a.checks[i];
      if (!isObj(c) || c.ok !== true) return {kind: "blocked", text: "Blocked: " + (isObj(c) && text(c.text) ? c.text : "a check did not pass")};
    }
    if (a.ok !== true) return {kind: "blocked", text: "Blocked: the review did not pass."};
    if (!(isNum(a.price) && a.price > 0)) return {kind: "unreadable", text: "The review has no price. Review again."};
    if (!isNum(a.cash)) return {kind: "unreadable", text: "The review has no cash figure. Review again."};
    return {kind: "ok", text: ""};
  }

  // -> null when the review is fresh enough, else the reason. The page's own record of when the answer arrived always counts; the engine's
  // `reviewed_at`, if the answer carries one, must pass too.
  function ageProblem(entry, now) {
    var at = entry.at;
    if (!(typeof at === "number" && F.isTime(at)) || at > now) return NO_TIME;
    if (now - at >= REVIEW_MAX_AGE_MS) return STALE;
    var ao = entry.answer.offer;
    if (has.call(ao, "reviewed_at")) {
      var ms = zonedMs(ao.reviewed_at);
      if (ms === null || ms > now) return NO_TIME;
      if (now - ms >= REVIEW_MAX_AGE_MS) return STALE;
    }
    return null;
  }

  function reviewView(entry, o, v, mode, now) {
    if (v.kind === "none") return null;
    var a = entry.answer, age = ageProblem(entry, now);
    var checks = Array.isArray(a.checks) ? a.checks.map(function (c) { return {name: text(isObj(c) ? c.name : null) || NA, ok: isObj(c) && c.ok === true, text: text(isObj(c) ? c.text : null) || NA}; }) : [];
    return {when: typeof entry.at === "number" ? F.ist(entry.at, now) : "time not known", priceNow: F.inr(a.price), cash: F.inr(a.cash), ok: v.kind === "ok", stale: age !== null, checks: checks};
  }

  // ---- one offer -----------------------------------------------------------------------------------------------------------------
  function offerView(o, ctx) {
    var idOk = typeof o.id === "string" && ID_RE.test(o.id);
    var ms = zonedMs(o.expires_at), usable = ctx.clock && ms !== null;
    var expired = !usable || ctx.now >= ms;
    var busy = idOk && has.call(ctx.busy, o.id) && ctx.busy[o.id] ? ctx.busy[o.id] : null;
    var unknown = idOk && has.call(ctx.unknown, o.id) && ctx.unknown[o.id] ? true : false;
    var entry = idOk && has.call(ctx.reviews, o.id) ? ctx.reviews[o.id] : undefined;
    var real = realOffer(o, ctx.mode), v = verdict(entry, o, ctx.mode);

    var why = ctx.blocked;                                                   // the reasons Review and Place are off, first match wins
    if (!why && ctx.buysOff && o.side === "buy") why = ctx.buysOff;           // a damaged budget or day-brake file: buys are off, sells are not
    if (!why && !ctx.clock) why = NO_CLOCK;
    if (!why && unknown) why = UNKNOWN;
    if (!why && busy) why = BUSY;
    if (!why) why = fieldProblem(o);
    if (!why && o.status !== "pending") why = "This offer is " + (text(o.status) || "not pending") + ", so it cannot be reviewed or placed.";
    if (!why) why = modeProblem(o.mode, ctx.mode);
    if (!why && expired) why = EXPIRED;
    var review = {enabled: why === null, reason: why || "", helper: ctx.mode !== "dry" ? GROWW_HELPER : ""};

    var place = {enabled: false, reason: why || "", label: real ? "Place REAL order" : "Place practice order"};
    if (!why && ctx.approving) why = ELSEWHERE;
    if (!why) {
      if (v.kind !== "ok") why = v.text;
      else why = ageProblem(entry, ctx.now);
    }
    place.enabled = why === null;
    place.reason = why || "";

    var rejectWhy = null;
    if (!idOk) rejectWhy = "This offer has no usable id, so it cannot be rejected here.";
    else if (o.status !== "pending") rejectWhy = "This offer is " + (text(o.status) || "not pending") + ", so there is nothing to reject.";
    else if (unknown) rejectWhy = UNKNOWN;
    else if (busy) rejectWhy = BUSY;
    var reject = {enabled: rejectWhy === null, reason: rejectWhy || ""};

    if (ctx.badLocal) {
      review = {enabled: false, reason: BAD_LOCAL, helper: review.helper}; place = {enabled: false, reason: BAD_LOCAL, label: place.label}; reject = {enabled: false, reason: BAD_LOCAL};
    }

    var status;
    if (busy === "review") status = {word: "Pending checks", tone: "warning"};
    else if (busy === "approve") status = {word: "Submitted: placing", tone: "warning"};
    else if (busy) status = {word: "Rejecting", tone: "warning"};
    else if (unknown) status = {word: "Unknown: checking", tone: "warning"};
    else if (o.status !== "pending") status = orderStatus(o);
    else if (expired) status = {word: "Expired: nothing placed", tone: "none"};
    else if (v.kind === "blocked") status = {word: v.text, tone: "loss"};
    else status = orderStatus({status: "pending"});

    return {id: idOk ? o.id : null, code: codeOk(o) ? o.code : NA, title: titleOf(o), modeWord: real ? "REAL" : "Practice", modeTone: real ? "loss" : "warning",
      price: F.inr(o.ref_price), value: valueOf(o), cost: text(o.cost), until: F.ist(o.expires_at, ctx.now), expired: expired, headline: text(o.headline) || NA, confidence: text(o.confidence) || NA,
      made: F.ist(o.created_at, ctx.now), review: reviewView(entry, o, v, ctx.mode, ctx.now), status: status, actions: {review: review, place: place, reject: reject}};
  }

  // An offer that could not even be read: everything off, nothing thrown.
  function closedOffer(o) {
    var off = {enabled: false, reason: "This offer could not be read, so nothing can be done with it here."};
    return {id: null, code: NA, title: NA, modeWord: "REAL", modeTone: "loss", price: NA, value: NA, cost: null, until: "time not known", expired: true, headline: NA, confidence: NA, made: "time not known",
      review: null, status: {word: "Unknown: " + NA, tone: "warning"}, actions: {review: Object.assign({helper: ""}, off), place: Object.assign({label: "Place REAL order"}, off), reject: Object.assign({}, off)}};
  }

  function recentRow(o, now) {
    var by = text(o.approved_via), parts = [];
    if (by) parts.push("Approved via " + by + (o.approved_at ? " at " + F.ist(o.approved_at, now) : ""));
    if (text(o.remark)) parts.push(o.remark);
    return {when: F.ist(o.created_at, now), title: titleOf(o), code: typeof o.code === "string" && CODE_RE.test(o.code) ? o.code : NA, modeWord: o.mode === "dry" ? "Practice" : "REAL",
      status: orderStatus(o), detail: parts.join(" · ")};
  }

  function budgetRows(ap, now) {
    var b = isObj(ap.budget) ? ap.budget : {}, rows = [];
    rows.push({label: "Budget", value: F.inr(b.budget)});
    rows.push({label: "At work", value: F.inr(ap.used)});
    rows.push({label: "Free", value: F.inr(ap.remaining)});
    rows.push({label: "One order at most", value: F.inr(b.max_order) + (isNum(b.max_order_pct) && isNum(b.max_order) ? " (" + F.number(b.max_order_pct) + "% of the budget)" : "")});
    rows.push({label: "Approved today", value: F.number(ap.approved_today)});
    if (isObj(b.pending_raise)) rows.push({label: "Raise waiting", value: F.inr(b.pending_raise.amount) + " from " + F.ist(b.pending_raise.effective_at, now)});
    return rows;
  }

  function heldRows(positions) {
    if (!isObj(positions)) return [];
    return Object.keys(positions).sort().map(function (sym) { var p = isObj(positions[sym]) ? positions[sym] : {}; return {symbol: sym, qty: F.number(p.qty), cost: F.inr(p.cost)}; });
  }

  function scorecardView(card) {
    if (!isObj(card)) return null;
    var rows = Array.isArray(card.criteria) ? card.criteria.filter(isObj).map(function (c) { return {name: text(c.name) || NA, ok: c.ok === true, text: text(c.text) || NA}; }) : [];
    return {word: card.green === true ? "Green" : "Not green yet", rows: rows, note: SCORECARD_NOTE};
  }

  // One vocabulary with the header's badge (app.js modeFrom): the section's word and the start of its line are the header's own words.
  var MODE_REAL = {word: "Real orders", tone: "loss", line: "Real orders: you approve each; an approved order goes to Groww. Placing one needs the offer's own code typed."};
  var MODE_DRY = {word: "Dry run", tone: "warning", line: "Dry run: approvals go to practice; an approved order goes to the practice account, not to Groww. No real money moves."};

  function shell(state, message, mode) {
    return {state: state, message: message, mode: mode || MODE_REAL, blocked: message, budget: [], budgetNote: BUDGET_NOTE, offers: [], recent: [], held: [], scorecard: null, noOffers: null};
  }

  function buildView(raw, now, local) {
    raw = isObj(raw) ? raw : {};
    var badLocal = local !== undefined && !plain(local);
    local = plain(local) ? local : {};
    for (var lk = 0; lk < 3; lk++) { var f = ["busy", "unknown", "reviews"][lk]; if (has.call(local, f) && !plain(local[f])) badLocal = true; }
    var ar = raw.approvals, sr = raw.state;
    if (!isObj(ar)) return shell("error", ERROR_TEXT);
    if (ar.ok !== true) {
      if (ar.status === 403 && isObj(sr) && sr.ok === true && isObj(sr.data) && sr.data.page === "demo") return shell("empty", "Approvals are on the Live page only.");
      return shell("error", ERROR_TEXT);
    }
    var ap = ar.data;
    if (!isObj(ap)) return shell("error", ERROR_TEXT);
    if (ap.on === false) return shell("empty", "Approvals are switched off. Nothing waits for your yes.");
    if (ap.on !== true || !Array.isArray(ap.open) || !Array.isArray(ap.recent) || !ap.open.every(isObj) || !ap.recent.every(isObj)) return shell("error", ERROR_TEXT);

    var busy = plain(local.busy) ? local.busy : {}, unknownMap = plain(local.unknown) ? local.unknown : {};
    var approving = Object.keys(busy).some(function (k) { return busy[k] === "approve"; }) || Object.keys(unknownMap).some(function (k) { return unknownMap[k]; }) ||
      ap.recent.some(function (r) { return r.status === "executing"; });   // an order is being placed or its result is not known: no second one
    var ctx = {now: now, clock: clockOk(now), mode: ap.mode, blocked: badLocal ? BAD_LOCAL : blockedReason(sr, ap, local), badLocal: badLocal, approving: approving, busy: busy,
      unknown: unknownMap, reviews: plain(local.reviews) ? local.reviews : {}};
    ctx.buysOff = typeof ap.buys_off === "string" && ap.buys_off ? ap.buys_off : null;
    var offers = ap.open.map(function (o) { try { return offerView(o, ctx); } catch (e) { return closedOffer(o); } });
    return {state: "ready", mode: ap.mode === "dry" ? MODE_DRY : MODE_REAL, blocked: ctx.blocked, budget: budgetRows(ap, now), budgetNote: BUDGET_NOTE, offers: offers,
      noOffers: offers.length === 0 ? "No offer is waiting for your approval." : null,
      recent: ap.recent.map(function (o) { try { return recentRow(o, now); } catch (e) { return {when: "time not known", title: NA, code: NA, modeWord: "REAL", status: {word: "Unknown: " + NA, tone: "warning"}, detail: ""}; } }),
      held: heldRows(ap.positions), scorecard: scorecardView(ap.scorecard)};
  }

  function build(raw, now, local) {
    try { return buildView(raw, now, local); } catch (e) { return shell("error", ERROR_TEXT); }
  }

  // ---- the confirmation --------------------------------------------------------------------------------------------------------
  // `review` is the page's {at, answer} entry (the time then comes from the page's record) or the bare review answer. For a real offer the
  // typed word is the offer's own code; if that code cannot be trusted the word is the empty string, which the dialog can never accept.
  function confirmation(offer, review, approvals, now) {
    try {
      var o = isObj(offer) ? offer : {}, ap = isObj(approvals) ? approvals : {};
      var entry = isObj(review) && isObj(review.answer) ? review : {at: null, answer: isObj(review) ? review : {}};
      var a = entry.answer, real = realOffer(o, ap.mode);
      var when = typeof entry.at === "number" && F.isTime(entry.at) ? F.ist(entry.at, now) : (isObj(a.offer) && zonedMs(a.offer.reviewed_at) !== null ? F.ist(a.offer.reviewed_at, now) : "time not known");
      var checks = Array.isArray(a.checks) ? a.checks : [], passed = checks.length > 0 && checks.every(function (c) { return isObj(c) && c.ok === true; });
      var rows = [
        {label: "Mode", value: real ? "REAL money: the order goes to Groww" : "Practice: the practice account, no real money"},
        {label: "Order", value: titleOf(o)},
        {label: "Offer", value: codeOk(o) ? "#" + o.code : NA},
        {label: "Price at review", value: F.inr(a.price) + " (" + when + ")"},
        {label: "Price in the offer", value: F.inr(o.ref_price)},
        {label: "Value in the offer", value: valueOf(o)},
        {label: "Charges", value: text(o.cost) || NA},
        {label: "Cash at review", value: F.inr(a.cash)},
        {label: "Budget free", value: F.inr(ap.remaining)},
        {label: "Checks", value: passed ? "All " + checks.length + " passed at " + when : "Not all checks passed"},
        {label: "Valid until", value: F.ist(o.expires_at, now)}];
      if (real) return {title: "Place a REAL order at Groww?", body: "This sends a real DAY limit order to Groww. The engine checks every rule again first. This page cannot undo it.",
        rows: rows, typed: codeOk(o) ? o.code : "", confirmLabel: "Place REAL order"};
      return {title: "Place a practice order?", body: "The order goes to the practice account for approvals, not to Groww. No real money moves.", rows: rows, typed: null, confirmLabel: "Place practice order"};
    } catch (e) {
      return {title: "Place a REAL order at Groww?", body: "This order could not be read, so it cannot be confirmed.", rows: [], typed: "", confirmLabel: "Place REAL order"};
    }
  }

  // Place's rule on a view built just now.
  function stillAllowed(view, id) {
    function no(why) { return {ok: false, reason: why}; }
    try {
      if (!isObj(view) || view.state !== "ready" || !Array.isArray(view.offers)) return no(ERROR_TEXT);
      if (view.blocked) return no(String(view.blocked));
      if (typeof id !== "string" || !ID_RE.test(id)) return no("This offer has no usable id.");
      for (var i = 0; i < view.offers.length; i++) {
        var o = view.offers[i];
        if (!isObj(o) || o.id !== id) continue;
        var p = isObj(o.actions) ? o.actions.place : null;
        if (!isObj(p) || p.enabled !== true) return no(isObj(p) && typeof p.reason === "string" && p.reason ? p.reason : "Place is off for this offer.");
        return {ok: true, reason: ""};
      }
      return no("This offer is no longer waiting for your approval.");
    } catch (e) { return no(ERROR_TEXT); }
  }

  // What the answer to Approve means. A refusal (a 4xx that is not a timeout) means nothing was placed; anything else that is not a clear
  // answer is Unknown: the order may have gone, so it is checked and never sent again.
  function outcome(answer, error, mode) {
    var went = mode === "dry" ? "It may have been placed." : "It may have gone to Groww.";   // any mode but exactly "dry" reads as real: the stricter way
    var UNKNOWN_OUT = {kind: "unknown", text: "The engine did not say whether the order went. This page is checking the offer and will not send it again.", tone: "warning"};
    try {
      if (error !== null && error !== undefined) {
        var s = isObj(error) ? error.status : undefined;
        var msg = isObj(error) ? text(error.message) : null;
        if (typeof s === "number" && s >= 400 && s <= 499 && s !== 408 && msg !== null) {
          // The engine turns an exception raised after the order was claimed into a 400 worded "<ExceptionName>: message" (live_approval.api_approve);
          // none of its own refusal sentences starts that way, so such a 400 may be an order that went: Unknown. An all-capitals first word
          // (a stock symbol, GROWW_DDPI_CONFIRMED) or one with a space or hyphen before the colon is not an exception name.
          if (msg === OUTCOME_NOT_KNOWN) return {kind: "unknown", text: "Outcome not known: check Groww. " + msg, tone: "warning"};   // a second Place on an offer the engine holds as unknown
                    if (EXCEPTION_WORDS.test(msg)) {
            var shownMsg = msg.replace(/[:\s]+$/, "");   // an exception with no message ends "Name: ": drop the dangling colon
            return {kind: "unknown", text: "The engine hit an error while handling this order: " + shownMsg + ". " + went + " This page is checking the offer and will not send it again.", tone: "warning"};
          }
          // A message that starts with a quote is a Python repr (a KeyError body after the order was claimed); the client's own stand-in for an
          // empty or HTML answer says nothing about what the engine did. Neither is a refusal.
          if (/^['"]/.test(msg) || /^The engine answered with an error \(\d{3}\)\.$/.test(msg)) return UNKNOWN_OUT;
          return {kind: "refused", text: msg, tone: "loss"};
        }
        return UNKNOWN_OUT;
      }
      if (isObj(answer) && answer.started === true) return {kind: "placing", text: "Placing the order. The result follows here and in your messages.", tone: "warning"};
      if (isObj(answer) && answer.started === false && isObj(answer.offer)) {
        var o = answer.offer, st = orderStatus(o), kind;
        if (o.status === "done") kind = "done";
        else if (o.status === "placed" || o.status === "executing") kind = "placing";
        else if (o.status === "failed" || o.status === "rejected" || o.status === "expired") kind = "refused";
        else if (o.status === "unknown") kind = "unknown";   // the engine's own "outcome not known": its words, never "placed" and never "refused"
        else return UNKNOWN_OUT;
        return {kind: kind, text: st.word, tone: st.tone};
      }
    } catch (e) { /* falls to unknown */ }
    return UNKNOWN_OUT;
  }

  var api = {REVIEW_MAX_AGE_MS: REVIEW_MAX_AGE_MS, build: build, confirmation: confirmation, stillAllowed: stillAllowed, outcome: outcome};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ApprovalsModel = api; }
})();
