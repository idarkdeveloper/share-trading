// The Deals and orders page, part 1: the approvals section at the top and every action on an offer. This is the only page that can
// place a REAL order, so it fails closed everywhere and does nothing clever. Rules the code below keeps (each is pinned by a test):
//  - every draw, every click and every check rebuilds the view with ApprovalsModel.build(raw, now, local) from the page's own clock; an old
//    view or an old time is never reused;
//  - Review, Place and Reject act on one offer id through the Approvals service, one request each. Place is Review, then a confirmation
//    (a REAL order needs the offer's own code typed exactly), then a fresh re-read of the offers and the state, then ApprovalsModel.stillAllowed,
//    and only then the one request. Approve is never sent twice for one offer unless the engine definitely refused the first, a read made after the
//    refusal shows the offer waiting, and a new Review and a new confirmation follow; it is never sent after an Unknown, a started or a finished order;
//  - the page's own record (reviews, busy, unknown, sent) lives in memory, in one record per service object, so it survives leaving and
//    coming back and is shared by two copies of the page. Nothing is written to browser storage; a reload loses it (Place is then off until a
//    new Review, and the engine's own rules still hold);
//  - an answer that arrives after the page was left draws nothing; an approve answer is still recorded, so coming back shows what the engine
//    said (or Unknown) and never a fresh Place button;
//  - the words REAL and Practice, the buttons' labels and their reasons come from the model, never from this file.
// Engine text is escaped by every draw function. create(deps) is for tests; the browser registers one instance as "deals".
// While Practice is the account shown (deps.account() says "practice") the approvals section and the order history are NOT drawn: they are the real agent's, and an approval can
// place a real order, so under the PRACTICE badge there is no Review, Place or Reject to press, no approvals read, no timer and no dialog. One line says so and leads to the Live
// view; the disclosed deals and the two books (market and research data, the same in both accounts) are drawn as in Live. In Live nothing differs.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var Sec = lib("Section", "../components/section.js"), Badge = lib("StatusBadge", "../components/status-badge.js"), F = lib("Format", "../components/format.js");

  var SLOT = "dl-approvals", TITLE = "Offers waiting for your approval";
  var SLOTS = ["dl-approvals", "dl-orders", "dl-deals", "dl-insider", "dl-funds"];   // the four after the first are drawn by deals-sections.js
  var UNKNOWN_GONE_MS = 300000, STATE_MAX_AGE_MS = 60000, STATE_POLL_MAX_AGE_MS = 20000, UNKNOWN_FAST_MS = 120000, TICK_MS = 5000, SLOW_EVERY = 4;   // a redraw every 5 seconds from what is held; a new read every 20 seconds, every 5 while an order is being placed
  var ID_RE = /^[0-9a-f]{12}$/;
  var PRACTICE = "practice", SHARED_SLOTS = ["dl-deals", "dl-insider", "dl-funds"];
  var LIVE_ONLY_NOTE = "Live only: offers waiting for your approval and the order history belong to your real Groww account, so they are not shown in the Practice view.";
  var LIVE_LINK = "Open them in the Live view", PRACTICE_ORDERS = "The practice account's own orders are on the ", SHARED_NOTE = "Disclosed deals and the two books below are the same in Live and Practice.";
  var SENT = "This page has already sent this order. It is not sent again unless the engine refused it and the offers read again still show it waiting.";
  var BUSY_FLOW = "Another order is being confirmed or sent. Wait for it.";
  var BUSY_DIALOG = "A confirmation is open. Close it first.";
  var REVIEW_NOTE = "Review reads the price and your cash from Groww now, and may log in to Groww to do it.";   // runner.resolve_groww_token: a new login only when the saved token has expired
  var PLACE_NOTE = "Placing checks the price, and your cash or shares, at Groww again.";   // live_offers.Approvals.approve runs every check again before it claims the offer: a buy checks cash, a sell free shares and DDPI
  var REJECT_FLOW = "This offer is being confirmed for placing. Close that first.";
  var SENT_REJECT = "An order for this offer was sent. It cannot be rejected from here until the engine's answer is known.";
  var REJECTED = "A reject was sent for this offer, so it is never placed from here.";
  var CHANGED = "The offer list changed while this was being confirmed. Review again.";
  var NO_MATCH = "what was confirmed no longer matches this offer and its review.";
  var TONE_BADGE = {profit: "ok", warning: "warn", loss: "bad", none: "muted", flat: "muted"};
  var TONE_TOAST = {profit: "profit", warning: "warning", loss: "loss", none: "info", flat: "info"};

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function esc(v) { return F.esc(F.shown(v)); }
  function tone(t) { return Object.prototype.hasOwnProperty.call(TONE_BADGE, t) ? t : "none"; }
  function copy(o) { var r = {}; if (isObj(o)) Object.keys(o).forEach(function (k) { r[k] = o[k]; }); return r; }

  // ---- the page's own record, one per service object ---------------------------------------------------------------------------
  // reviews {id: {at, answer}}; busy {id: "review"|"approve"|"reject"}; unknown {id: true}; sent {id: true} (an approve request was made, for good);
  // placing {id: true} (the engine said it started the order); pending {id: n} (an approve answer came and the offers have not been read since: n is
// the answer's number, rec.n counts them); expiry {id: ms} (an offer's own expires_at, as last seen in the open list); unknownAt {id: {n, at}} (the answer number and page-clock time of an Unknown); rejected {id: true} (a reject was SENT for the offer, for good); results {id: {text, tone, kind}}; flow = the id being confirmed or sent;
  // dialog = a confirmation is open; subs = the draw functions of the pages that are shown.
  var RECS = typeof WeakMap === "function" ? new WeakMap() : null, ALONE = null;
  function newRec() { return {reviews: {}, busy: {}, unknown: {}, sent: {}, placing: {}, results: {}, pending: {}, unknownAt: {}, expiry: {}, rejected: {}, flowInfo: null, n: 0, flow: null, dialog: false, subs: []}; }
  function recFor(svc) {
    if (RECS && svc !== null && (typeof svc === "object" || typeof svc === "function")) { var r = RECS.get(svc); if (!r) { r = newRec(); RECS.set(svc, r); } return r; }
    return ALONE || (ALONE = newRec());
  }

  // The server's own words for a {status: number, message} failure, else the plain sentence.
  function errText(e) {
    return isObj(e) && typeof e.status === "number" && isFinite(e.status) && typeof e.message === "string" && F.shown(e.message) !== F.NA ? e.message : "Could not load this.";
  }

  // ---- drawing -----------------------------------------------------------------------------------------------------------------
  function dlRow(label, value) { return "<div><dt>" + esc(label) + "</dt><dd>" + esc(value) + "</dd></div>"; }

  function checksHtml(r) {
    return '<ul class="dl-checks">' + r.checks.map(function (c) {
      return '<li data-ok="' + (c.ok ? "true" : "false") + '"><span class="dl-mark" aria-hidden="true">' + (c.ok ? "✓" : "✕") + '</span><span class="dl-check-word">' + (c.ok ? "Passed" : "Failed") + ": </span>" +
        '<span class="dl-check-name">' + esc(c.name) + ":</span> " + esc(c.text) + "</li>";
    }).join("") + "</ul>";
  }

  function reviewHtml(r) {
    if (!r) return "";
    return '<div class="dl-review"><p class="dl-note">Reviewed at ' + esc(r.when) + ". Price now " + esc(r.priceNow) + ", cash " + esc(r.cash) + "." + (r.stale ? " This review is old: review again." : "") + "</p>" + checksHtml(r) + "</div>";
  }

  function buttonHtml(act, id, label, enabled) {
    return '<button type="button" class="ov-button dl-btn" data-action="' + act + '"' + (id ? ' data-id="' + F.esc(id) + '"' : "") + (enabled && id ? "" : " disabled") + ">" + esc(label) + "</button>";
  }

  function offerHtml(o, ctx) {
    var a = o.actions, id = typeof o.id === "string" && ID_RE.test(o.id) ? o.id : null, unknown = id !== null && ctx.rec.unknown[id] === true;
    var result = id !== null && ctx.rec.results[id] && (ctx.rec.results[id].kind === "unknown" || ctx.rec.results[id].kind === "refused") ? ctx.rec.results[id] : null;
    // When the whole page is blocked (stopped, AUTO_TRADE, mode not known) the reason is said once at the top; under the offer Review and Place just point to it.
    var same = ctx.blocked && a.review.enabled !== true && a.place.enabled !== true && a.review.reason === ctx.blocked && a.place.reason === ctx.blocked;
    var reasons = [["Review", a.review], ["Place", a.place], ["Reject", a.reject]].filter(function (p) { return p[1].enabled !== true && p[1].reason && !(same && p[1] !== a.reject); })
      .map(function (p) { return "<li>" + esc(p[0] + " is off: " + p[1].reason) + "</li>"; });
    if (same) reasons.unshift("<li>Review and Place are off: see above.</li>");
    reasons = reasons.join("");
    return '<li class="dl-offer" tabindex="-1" data-offer="' + F.esc(id || "") + '" data-mode="' + F.esc(o.modeWord) + '">' +
      '<div class="dl-offer-top">' + Badge.html(TONE_BADGE[tone(o.modeTone)], o.modeWord) + '<strong class="dl-title">' + esc(o.title) + '</strong><span class="dl-code">#' + esc(o.code) + "</span></div>" +
      '<p class="dl-headline">' + esc(o.headline) + "</p>" +
      '<dl class="dl-facts">' + dlRow("Price in the offer", o.price) + dlRow("Value", o.value) + dlRow("Valid until", o.until) + dlRow("Offered", o.made) + dlRow("Confidence", o.confidence) + "</dl>" + (o.cost ? '<p class="dl-note">' + esc(o.cost) + "</p>" : "") +
      '<p class="dl-status" data-tone="' + tone(o.status.tone) + '">' + Badge.html(TONE_BADGE[tone(o.status.tone)], o.status.word) + "</p>" +
      (result ? '<p class="dl-result" data-tone="' + tone(result.tone) + '">Result: ' + esc(result.text) + "</p>" : "") +
      reviewHtml(o.review) +
      '<div class="dl-actions">' + buttonHtml("review", id, "Review", a.review.enabled === true) + buttonHtml("place", id, a.place.label, a.place.enabled === true) +
      buttonHtml("reject", id, "Reject", a.reject.enabled === true) + (unknown ? buttonHtml("check", id, "Check status", true) : "") + "</div>" +
      (a.review.helper ? '<p class="dl-helper">' + esc(REVIEW_NOTE + " " + PLACE_NOTE) + "</p>" : "") +
      (reasons ? '<ul class="dl-reasons">' + reasons + "</ul>" : "") + "</li>";
  }

  function recentHtml(rows) {
    if (!rows.length) return "";
    var body = rows.map(function (r) {
      return "<tr><td>" + esc(r.when) + "</td><td>" + esc(r.title) + "</td><td>#" + esc(r.code) + "</td><td>" + esc(r.modeWord) + "</td><td>" + Badge.html(TONE_BADGE[tone(r.status.tone)], r.status.word) +
        (r.detail ? '<div class="dl-note">' + esc(r.detail) + "</div>" : "") + "</td></tr>";
    }).join("");
    return '<details class="dl-fold" data-fold="recent"><summary>Recent offers (' + rows.length + ')</summary><div class="table-box dl-table" tabindex="0" role="region" aria-label="Recent offers"><table><thead><tr>' +
      ["When", "Order", "Offer", "Mode", "Result"].map(function (h) { return '<th scope="col">' + h + "</th>"; }).join("") + "</tr></thead><tbody>" + body + "</tbody></table></div></details>";
  }

  function heldHtml(rows) {
    if (!rows.length) return "";
    return '<details class="dl-fold" data-fold="held"><summary>Held through offers (' + rows.length + ')</summary><ul class="dl-held">' + rows.map(function (r) {
      return "<li>" + esc(r.symbol) + ": " + esc(r.qty) + " shares, cost " + esc(r.cost) + "</li>";
    }).join("") + "</ul></details>";
  }

  function scorecardHtml(c) {
    if (!c) return "";
    return '<details class="dl-fold" data-fold="scorecard"><summary>Practice scorecard: ' + esc(c.word) + '</summary><ul class="dl-held">' + c.rows.map(function (r) {
      return '<li data-ok="' + (r.ok ? "true" : "false") + '">' + (r.ok ? "Met" : "Not met") + ": " + esc(r.name) + ": " + esc(r.text) + "</li>";
    }).join("") + '</ul><p class="dl-note">' + esc(c.note) + "</p></details>";
  }

  function readyBody(v, ctx) {
    var m = v.mode;
    return '<p class="dl-mode" data-tone="' + tone(m.tone) + '">' + Badge.html(TONE_BADGE[tone(m.tone)], m.word) + " " + esc(m.line) + "</p>" +
      '<p class="dl-note">Read at ' + esc(ctx.readAt === null ? "time not known" : F.ist(ctx.readAt, ctx.now)) + ".</p>" +
      (v.blocked ? '<p class="dl-blocked" role="status">' + esc(v.blocked) + "</p>" : "") +
      '<dl class="dl-facts dl-budget">' + v.budget.map(function (r) { return dlRow(r.label, r.value); }).join("") + '</dl><p class="dl-note">' + esc(v.budgetNote) + "</p>" +
      (v.noOffers ? '<p class="dl-none">' + esc(v.noOffers) + "</p>" : '<ul class="dl-offers">' + v.offers.map(function (o) { return offerHtml(o, Object.assign({}, ctx, {blocked: v.blocked})); }).join("") + "</ul>") +
      recentHtml(v.recent) + heldHtml(v.held) + scorecardHtml(v.scorecard);
  }

  function sectionHtml(v, ctx) {
    var base = {id: SLOT, title: TITLE, retry: true};
    if (v === null) return Sec.html(Object.assign(base, {state: "loading"}));
    if (v.state === "error") return Sec.html(Object.assign(base, {state: "error"}));
    if (v.state === "empty") return Sec.html(Object.assign(base, {state: "empty", message: v.message}));
    return Sec.html(Object.assign(base, {state: "ready", body: readyBody(v, ctx)}));
  }

  // ---- the page ----------------------------------------------------------------------------------------------------------------
  function create(deps) {
    var Approvals = deps.Approvals, Market = deps.Market, Model = deps.ApprovalsModel, Dialog = deps.Dialog, Toast = deps.Toast, rec = recFor(Approvals);
    var alive = false, gen = 0, seq = 0, root = null, onClick = null, onVisible = null, timer = null, ticks = 0;
    var readSeq = 0, applied = 0, stateAt = null, raw = null, readAt = null, lastHtml = null, pollLoader = null, flowLoader = null, myDialog = false, cancelWhy = null, unwatch = null;
    var sections = null;   // the four sections under the approvals (deals-sections.js), drawn and loaded on their own

    function now() { return deps.now(); }
    // The state comes from the one shared read (deps.State: {maxAgeMs} or {fresh: true}); `at` is when that read began. Without it (a test rig) it is a plain read made now.
    function readState(opts, meta) {
      if (typeof deps.State === "function") {
        return Promise.resolve(deps.State(opts)).then(function (r) { if (r && r.ok === true) { meta.at = r.at; return r.data; } return Promise.reject({status: r && typeof r.status === "number" ? r.status : 0, message: r && r.message}); });
      }
      return Promise.resolve(Market.state()).then(function (d) { meta.at = now(); return d; });
    }
    function parts(opts, meta) { return {approvals: function () { return Approvals.state(); }, state: function () { return readState(opts, meta); }}; }
    function slot() { return root ? root.querySelector('[data-slot="' + SLOT + '"]') : null; }
    function toast(text, t) { try { Toast.show(text, t); } catch (e) { /* a toast never stops the page */ } }

    // ---- what the header knows: stopped, or the mode not known ----
    function shell() {
      try { var v = deps.Shell && typeof deps.Shell.view === "function" ? deps.Shell.view() : null; return {halted: isObj(v) && v.halted === true, known: isObj(v) && v.known === true}; }
      catch (e) { return {halted: false, known: false}; }
    }
    function local() {
      var l = {reviews: copy(rec.reviews), busy: copy(rec.busy), unknown: copy(rec.unknown)};
      if (shell().halted) l.stopped = true;
      return l;
    }
    // the answers the model reads; while the header does not know the mode, the state is read as not readable (the model then turns Review and Place off)
    function rawNow() {
      if (raw === null) return null;
      var s = shell();
      if (s.halted !== true && s.known !== true) return {approvals: raw.approvals, state: {ok: false, status: 0, message: "Mode not known"}};
      // a state read older than a minute is no state at all: Review and Place are off until a newer one has come
      if (raw.state && raw.state.ok === true && (stateAt === null || now() - stateAt > STATE_MAX_AGE_MS || stateAt > now())) return {approvals: raw.approvals, state: {ok: false, status: 0, message: "The engine's state is too old"}};
      return raw;
    }
    function model() { var r = rawNow(); return r === null ? null : Model.build(r, now(), local()); }

    // The model's view with this page's own switches: a page that already sent an order, a confirmation that is open, an order being confirmed.
    function decorate(v) {
      if (v === null || v.state !== "ready" || !Array.isArray(v.offers)) return v;
      v.offers.forEach(function (o) {
        var id = o.id;
        if (typeof id !== "string") return;
        function off(k, why) { o.actions[k] = Object.assign({}, o.actions[k], {enabled: false, reason: why}); }
        if (rec.rejected[id] === true) { off("review", REJECTED); off("place", REJECTED); }
        if (rec.sent[id] === true && rec.unknown[id] !== true) { off("review", SENT); off("place", SENT); }
        if (rec.sent[id] === true) off("reject", SENT_REJECT);
        if (rec.flow === id) off("reject", REJECT_FLOW);
        if (rec.flow !== null || rec.dialog) off("review", rec.dialog ? BUSY_DIALOG : BUSY_FLOW);
        if (rec.flow !== null && o.actions.place.enabled === true) off("place", BUSY_FLOW);
        if (rec.dialog && o.actions.place.enabled === true) off("place", BUSY_DIALOG);
        if (rec.dialog && o.actions.reject.enabled === true) off("reject", BUSY_DIALOG);
        // what the offer says about its last order: nothing before the engine answered, the engine's own words after
        var r = rec.results[id];
        if (rec.busy[id] === "approve" && !r) o.status = {word: "Sending…", tone: "none"};
        else if (r && r.kind === "refused" && rec.busy[id] === "approve") o.status = {word: "Checking the offer…", tone: "none"};   // not "placing": the engine refused; the Result line below says why
        else if (r && r.kind === "done") o.status = {word: r.text, tone: r.tone};
      });
      return v;
    }
    function view() { return decorate(model()); }
    function find(v, id) {
      if (v === null || v.state !== "ready") return null;
      for (var i = 0; i < v.offers.length; i++) if (v.offers[i].id === id) return v.offers[i];
      return null;
    }
    // Place's own rule: the model's, and this page's record that an order for the offer was never sent
    function allowed(id) {
      var m = model();
      if (m === null) return {ok: false, reason: "Could not load this. Try again."};
      var c = Model.stillAllowed(m, id);
      if (!c.ok) return c;
      if (rec.rejected[id] === true) return {ok: false, reason: REJECTED};
      if (rec.sent[id] === true || rec.unknown[id] === true) return {ok: false, reason: SENT};
      return c;
    }

    // ---- drawing ----
    function focusKey() {
      var a = deps.doc && deps.doc.activeElement;
      if (!a || typeof a.getAttribute !== "function" || !root || typeof root.contains !== "function" || !root.contains(a)) return null;
      if (typeof a.getAttribute("data-offer") === "string" && ID_RE.test(a.getAttribute("data-offer")) && !a.getAttribute("data-action")) return {act: "offer", id: a.getAttribute("data-offer")};
      var act = a.getAttribute("data-action"), id = a.getAttribute("data-id");
      return act && /^[a-z]+$/.test(act) && (id === null || ID_RE.test(id)) ? {act: act, id: id} : null;
    }
    function refocus(k) {
      if (!k || !root) return;
      var el = k.act === "offer" ? root.querySelector('li.dl-offer[data-offer="' + k.id + '"]') : root.querySelector('button[data-action="' + k.act + '"]' + (k.id ? '[data-id="' + k.id + '"]' : ""));
      if (el && el.disabled !== true && typeof el.focus === "function") el.focus();
    }
    // Keyboard focus after something the page did: the offer's Place button if it is on, else its Review button, else the offer itself (a stable
    // target), so focus never falls to the page body. Only when focus is on the page, the body, or nowhere: never taken from another control.
    function focusOffer(id, strict) {
      if (!alive || !root || typeof root.querySelector !== "function" || typeof id !== "string" || !ID_RE.test(id)) return;
      var a = deps.doc && deps.doc.activeElement, body = deps.doc && deps.doc.body;
      // strict (a change the person did not just cause): only when focus is on the body, nowhere, or on this offer itself
      if (strict === true && a && a !== body && a !== (deps.doc && deps.doc.documentElement) && !(typeof a.getAttribute === "function" && a.getAttribute("data-offer") === id && !a.getAttribute("data-action"))) return;
      var onPage = !a || a === body || a === (deps.doc && deps.doc.documentElement) || (typeof root.contains === "function" && root.contains(a));
      if (!onPage) return;
      var el = null, order = ["place", "review"];
      for (var i = 0; i < order.length && !el; i++) {
        var b = root.querySelector('button[data-action="' + order[i] + '"][data-id="' + id + '"]');
        if (b && b.disabled !== true) el = b;
      }
      if (!el) el = root.querySelector('li.dl-offer[data-offer="' + id + '"]');
      if (el && typeof el.focus === "function") el.focus();
    }
    function draw() {
      if (!alive || !root) return;
      var el = slot();
      if (!el) return;
      var t = now(), html;
      try { html = sectionHtml(raw === null ? null : view(), {rec: rec, readAt: readAt, now: t}); }
      catch (e) { html = Sec.html({id: SLOT, title: TITLE, state: "error", retry: true}); }
      if (html === lastHtml) return;
      var k = focusKey();
      lastHtml = html; el.innerHTML = html; refocus(k);
    }
    function drawAll() { rec.subs.slice().forEach(function (f) { try { f(); } catch (e) { /* the others still draw */ } }); }

    // ---- reading ----
    // Keeps the page's record in line with what the engine just said: an order that left the open list is no longer "being placed", and an Unknown
    // ends only when the engine's own list shows the offer with a final status. Nothing here ever sends.
    function reconcile() {
      var r = raw && raw.approvals, d = r && r.ok === true ? r.data : null;
      if (!isObj(d) || !Array.isArray(d.open) || !Array.isArray(d.recent)) return;
      var open = {}, status = {};
      d.open.forEach(function (o) { if (isObj(o) && typeof o.id === "string") { open[o.id] = true; var ms = F.toMs(o.expires_at); if (typeof ms === "number") rec.expiry[o.id] = ms; } });
      d.recent.forEach(function (o) { if (isObj(o) && typeof o.id === "string") status[o.id] = o.status; });
      Object.keys(rec.placing).forEach(function (id) { if (open[id] !== true) { delete rec.placing[id]; if (rec.busy[id] === "approve") delete rec.busy[id]; } });
      Object.keys(rec.results).forEach(function (id) { if (open[id] !== true && rec.unknown[id] !== true && rec.placing[id] !== true) delete rec.results[id]; });
    }
    // An approve answer keeps its offer "busy" (so Place is off on every offer) until the offers were read again AFTER the answer and read well.
    function settleReads(mark) {
      var reopened = [], r = raw && raw.approvals;
      if (!r || r.ok !== true || !isObj(r.data) || !Array.isArray(r.data.open) || !Array.isArray(r.data.recent)) return reopened;
      var d = r.data, executing = d.recent.some(function (o) { return isObj(o) && o.status === "executing"; });
      // An Unknown ends only on a read that began AFTER its answer (an earlier read ends nothing), and only when that read shows the offer with a final
      // word in the recent list, or shows it in neither list once the page clock is 5 minutes past the offer's own expiry (an offer can leave both lists
      // while still being placed: the lists are capped and filtered by mode, so absence alone proves nothing). With no usable expiry ever seen it never ends that way.
      var inOpen = {}, inRecent = {}, t = now();
      d.open.forEach(function (o) { if (isObj(o) && typeof o.id === "string") inOpen[o.id] = true; });
      d.recent.forEach(function (o) { if (isObj(o) && typeof o.id === "string") inRecent[o.id] = o.status; });
      Object.keys(rec.unknown).forEach(function (id) {
        var u = rec.unknownAt[id];
        if (!u || !(u.n <= mark)) return;
        var st = inRecent[id], final = inOpen[id] !== true && (st === "done" || st === "failed" || st === "rejected" || st === "expired" || st === "unknown");
        var gone = inOpen[id] !== true && !Object.prototype.hasOwnProperty.call(inRecent, id) && typeof rec.expiry[id] === "number" && isFinite(t) && t > rec.expiry[id] + UNKNOWN_GONE_MS;
        if (final || gone) { delete rec.unknown[id]; delete rec.unknownAt[id]; delete rec.results[id]; }
      });
      Object.keys(rec.pending).forEach(function (id) {
        if (rec.pending[id] > mark) return;
        delete rec.pending[id];
        if (rec.placing[id] !== true && rec.busy[id] === "approve") delete rec.busy[id];
        // A DEFINITE refusal, then a read that began after it and still shows the offer waiting, with nothing executing and no Unknown: the engine did
        // not take the order, so a new Review and a new confirmation may follow. After an Unknown, placing, executing, placed or done it never does.
        var res = rec.results[id], waiting = d.open.some(function (o) { return isObj(o) && o.id === id && o.status === "pending"; });
        if (res && res.kind === "refused" && waiting && rec.unknown[id] !== true && rec.placing[id] !== true && !executing) { delete rec.sent[id]; reopened.push(id); }
      });
      return reopened;
    }
    // The count of offers in the engine's own open list, handed to the header so the navigation and the banner follow this page's reads (no extra request).
    function tellShell() {
      var r = raw && raw.approvals, n = null;
      if (r && r.ok === true && isObj(r.data) && r.data.on === true && Array.isArray(r.data.open)) n = r.data.open.length;
      try { if (deps.Shell && typeof deps.Shell.setOffers === "function") deps.Shell.setOffers(n); } catch (e) { /* the header keeps its own count */ }
    }
    // Fast (5 s) reading while an order is being placed, an answer awaits its read, or an Unknown is under 2 minutes old; after that the normal interval, still saying Unknown.
    function fast() {
      var t = now();
      return Object.keys(rec.placing).length > 0 || Object.keys(rec.pending).length > 0 || Object.keys(rec.unknown).some(function (id) { var u = rec.unknownAt[id]; return !u || !(t - u.at >= UNKNOWN_FAST_MS); });
    }

    function load() {
      var g = gen, s = ++seq, mark = rec.n, rs = ++readSeq, meta = {at: null};
      return pollLoader.load(parts({maxAgeMs: STATE_POLL_MAX_AGE_MS}, meta)).then(function (res) {
        if (!alive || g !== gen || res === null || s !== seq || rs < applied) return;   // a read that began before the one now shown never replaces it
        applied = rs; raw = res; readAt = now(); stateAt = meta.at; reconcile(); var reopened = settleReads(mark); tellShell(); draw(); watchDialog();
        reopened.forEach(function (id) { focusOffer(id, true); });
      });
    }

    // A confirmation is open and the newest answer no longer allows Place: close it. It resolves false, so nothing is sent.
    function watchDialog() {
      if (!myDialog || rec.flow === null) return;
      var c = allowed(rec.flow);
      if (!c.ok) { cancelWhy = c.reason; try { Dialog.cancelOpen(); } catch (e) { /* closed already */ } }
    }

    // ---- Review ----
    function doReview(id) {
      if (!alive) return;
      var o = find(view(), id);
      if (o === null || o.actions.review.enabled !== true || rec.busy[id]) { if (o !== null && o.actions.review.reason) toast("Nothing was sent: " + o.actions.review.reason, "warning"); return; }
      var g = gen, sentAt = now();
      rec.busy[id] = "review"; delete rec.reviews[id]; delete rec.results[id]; drawAll(); focusOffer(id);
      var p;
      try { p = Approvals.review(id); } catch (e) { p = Promise.reject(e); }
      Promise.resolve(p).then(function (ans) {
        if (rec.busy[id] === "review") delete rec.busy[id];
        if (!alive || g !== gen) { drawAll(); return; }   // left the page: the answer is not kept
        if (isObj(ans) && isObj(ans.offer) && ans.offer.id === id) rec.reviews[id] = {at: sentAt, answer: ans};
        else toast("The review could not be read. Review again.", "loss");
        drawAll(); focusOffer(id);
      }, function (err) {
        if (rec.busy[id] === "review") delete rec.busy[id];
        if (alive && g === gen) toast(errText(err), "loss");
        drawAll(); focusOffer(id);
      });
    }

    // ---- Place ----
    function unlock() { var id = rec.flow; rec.flow = null; rec.dialog = false; myDialog = false; rec.flowInfo = null; drawAll(); if (id !== null) focusOffer(id); }

    function doPlace(id) {
      if (!alive || rec.flow !== null || rec.dialog) return;
      var c0 = allowed(id);
      if (!c0.ok) { toast("Nothing was sent: " + c0.reason, "warning"); return; }
      var ap = raw.approvals.data, offer = null;
      for (var i = 0; i < ap.open.length; i++) if (isObj(ap.open[i]) && ap.open[i].id === id) offer = ap.open[i];
      var entry = rec.reviews[id], conf = Model.confirmation(offer, entry, ap, now());
      var g = gen;
      rec.flow = id; rec.dialog = true; myDialog = true; cancelWhy = null; rec.flowInfo = {entry: entry, typed: conf.typed, kind: conf.typed === null ? "practice" : "real"};
      var asked;
      try { asked = Promise.resolve(Dialog.open(conf)); } catch (e) { asked = Promise.resolve(false); }   // opened first, so the dialog's opener is the button that was pressed
      drawAll();
      asked.then(function (yes) { return yes === true; }, function () { return false; }).then(function (yes) {
        rec.dialog = false; myDialog = false;
        if (yes !== true) { if (cancelWhy) toast("The confirmation was closed: " + cancelWhy + " Nothing was sent.", "warning"); cancelWhy = null; unlock(); return; }
        if (!alive || g !== gen) { unlock(); return; }   // the page was left while it was open: nothing is sent
        drawAll();   // the dialog is closed, the order is still held (rec.flow) until the re-read is done
        var rs = ++readSeq, meta = {at: null};   // after the confirmation both reads are new ones: the offers and the state, begun after the answer 'yes'
        return flowLoader.load(parts({fresh: true}, meta)).then(function (fresh) {
          if (!alive || g !== gen || fresh === null) { unlock(); return; }
          if (applied > rs) { toast("Nothing was sent: " + CHANGED, "warning"); unlock(); return; }   // a newer read was shown since this one began: this one is stale
          applied = rs; raw = fresh; readAt = now(); stateAt = meta.at; reconcile();
          var c1 = allowed(id);
          if (!c1.ok) { toast("Nothing was sent: " + c1.reason, "warning"); unlock(); return; }
          // the confirmation answered 'yes' to THIS review and THIS confirmation: the same record, the same typed word, the same kind
          var info = rec.flowInfo, ap2 = raw.approvals.data, offer2 = null;
          for (var j = 0; j < ap2.open.length; j++) if (isObj(ap2.open[j]) && ap2.open[j].id === id) offer2 = ap2.open[j];
          var conf2 = offer2 === null || !info ? null : Model.confirmation(offer2, rec.reviews[id], ap2, now());
          if (!conf2 || rec.reviews[id] !== info.entry || info.entry === undefined || conf2.typed !== info.typed || (conf2.typed === null ? "practice" : "real") !== info.kind) {
            toast("Nothing was sent: " + NO_MATCH, "warning"); unlock(); return;
          }
          send(id);
        });
      }).catch(function () { toast("Nothing was sent: the confirmation could not be completed.", "warning"); unlock(); });
    }

    // The one place an approval request is made. Everything from the check to the request is one synchronous run: the record that the order was
    // sent and is being placed is written before the request is made, so nothing that happens next (a click, a poll, a second copy of the page) can send another.
    function offerMode(id) {
      var open = raw && raw.approvals && raw.approvals.ok === true && isObj(raw.approvals.data) && Array.isArray(raw.approvals.data.open) ? raw.approvals.data.open : [];
      for (var i = 0; i < open.length; i++) if (isObj(open[i]) && open[i].id === id) return open[i].mode;
      return undefined;
    }
    function send(id) {
      if (rec.sent[id] === true || rec.unknown[id] === true || rec.rejected[id] === true) { unlock(); return; }
      rec.sent[id] = true; rec.busy[id] = "approve"; delete rec.results[id];
      var g = gen, p, mode = offerMode(id);
      try { p = Approvals.approve(id); } catch (e) { p = Promise.reject(e); }
      rec.flow = null; rec.flowInfo = null;
      drawAll(); focusOffer(id);
      Promise.resolve(p).then(function (ans) { settled(id, ans, null, g, mode); }, function (err) { settled(id, null, err, g, mode); });
    }

    // What the answer means is the model's call (outcome); this keeps it, whether or not the page is still shown.
    function settled(id, ans, err, g, mode) {
      var o;
      try { o = Model.outcome(ans, err, mode); } catch (e) { o = {kind: "unknown", text: "The engine did not say whether the order went. This page is checking the offer and will not send it again.", tone: "warning"}; }
      delete rec.reviews[id];
      rec.busy[id] = "approve"; rec.pending[id] = ++rec.n;   // stays until the offers are read again (settleReads)
      if (o.kind === "placing") rec.placing[id] = true;
      else if (o.kind === "unknown") { rec.unknown[id] = true; rec.unknownAt[id] = {n: rec.n, at: now()}; }
      rec.results[id] = {text: o.text, tone: o.tone, kind: o.kind};
      if (alive && g === gen) {
        toast(o.text, TONE_TOAST[tone(o.tone)] || "info");
        drawAll();
        if (alive) load();
      } else drawAll();
    }

    // ---- Reject ----
    function doReject(id) {
      if (!alive || rec.dialog) return;
      var o = find(view(), id);
      if (o === null || o.actions.reject.enabled !== true) { if (o !== null && o.actions.reject.reason) toast("Nothing was sent: " + o.actions.reject.reason, "warning"); return; }
      var g = gen;
      rec.dialog = true; myDialog = true;
      var asked;
      try {
        asked = Promise.resolve(Dialog.open({title: "Reject this offer?", body: "Nothing is placed.", confirmLabel: "Reject",
          rows: [{label: "Mode", value: o.modeWord}, {label: "Order", value: o.title}, {label: "Offer", value: "#" + o.code}]}));
      } catch (e) { asked = Promise.resolve(false); }
      drawAll();
      asked.then(function (yes) { return yes === true; }, function () { return false; }).then(function (yes) {
        rec.dialog = false; myDialog = false;
        if (yes !== true || !alive || g !== gen) { drawAll(); focusOffer(id); return; }
        var o2 = find(view(), id);
        if (o2 === null || o2.actions.reject.enabled !== true) { toast("Nothing was sent: " + (o2 ? o2.actions.reject.reason : "this offer is no longer waiting."), "warning"); drawAll(); focusOffer(id); return; }
        rec.busy[id] = "reject"; rec.rejected[id] = true; delete rec.reviews[id]; drawAll(); focusOffer(id);
        var p;
        try { p = Approvals.reject(id); } catch (e) { p = Promise.reject(e); }
        return Promise.resolve(p).then(function () {
          delete rec.busy[id];
          if (alive && g === gen) { toast("Rejected. Nothing was placed.", "info"); drawAll(); load(); } else drawAll();
        }, function (err) {
          delete rec.busy[id];
          if (alive && g === gen) { toast(errText(err), "loss"); drawAll(); load(); } else drawAll();
        });
      }).catch(function () { rec.dialog = false; myDialog = false; delete rec.busy[id]; drawAll(); });
    }

    // ---- the page's life ----
    function tick() {
      if (!alive || (deps.doc && deps.doc.hidden === true)) return;
      ticks += 1;
      if (fast() || ticks % SLOW_EVERY === 0) load(); else { draw(); watchDialog(); }
    }
    function startTimer() { if (timer === null) timer = deps.setInterval(tick, TICK_MS); }
    function stopTimer() { if (timer !== null) { deps.clearInterval(timer); timer = null; } }

    function retry() {
      lastHtml = null; raw = null; draw();
      load();
    }

    function teardown() {
      var wasOpen = myDialog;
      if (sections) { try { sections.leave(); } catch (e) { /* nothing to undo */ } sections = null; }
      alive = false; gen++;
      if (pollLoader) pollLoader.cancel();
      if (flowLoader) flowLoader.cancel();
      stopTimer();
      var at = rec.subs.indexOf(draw); if (at >= 0) rec.subs.splice(at, 1);
      if (unwatch) { unwatch(); unwatch = null; }
      try { if (deps.Shell && typeof deps.Shell.setOffers === "function") deps.Shell.setOffers(null); } catch (e) { /* nothing to undo */ }
      if (root && onClick) root.removeEventListener("click", onClick);
      if (onVisible && deps.doc) deps.doc.removeEventListener("visibilitychange", onVisible);
      root = onClick = onVisible = null;
      if (wasOpen) { try { Dialog.cancelOpen(); } catch (e) { /* closed already */ } }
    }

    function render(el) {
      teardown();
      if (typeof deps.account === "function" && deps.account() === PRACTICE) return renderPractice(el);
      alive = true; root = el; raw = null; readAt = null; lastHtml = null; ticks = 0; cancelWhy = null; seq++;
      pollLoader = deps.Loader.create(); flowLoader = deps.Loader.create();
      el.innerHTML = '<div class="dl-page">' + SLOTS.map(function (s) { return '<div data-slot="' + s + '"></div>'; }).join("") + "</div>";
      if (deps.Sections && typeof deps.Sections.mount === "function") { try { sections = deps.Sections.mount(el, {win: deps.win, doc: deps.doc, history: deps.history, now: deps.now, setInterval: deps.setInterval, clearInterval: deps.clearInterval}); } catch (e) { sections = null; } }
      onClick = function (e) {
        var t = e && e.target && typeof e.target.closest === "function" ? e.target : null;
        if (!t) return;
        var r = t.closest("button[data-retry]");
        if (r) { if (r.getAttribute("data-retry") === SLOT) retry(); return; }
        var b = t.closest("button[data-action]");
        if (!b || b.disabled === true) return;
        var act = b.getAttribute("data-action"), id = b.getAttribute("data-id");
        if (act === "check") { load(); return; }
        if (typeof id !== "string" || !ID_RE.test(id)) return;
        if (act === "review") doReview(id); else if (act === "place") doPlace(id); else if (act === "reject") doReject(id);
      };
      onVisible = function () { if (deps.doc.hidden === true) stopTimer(); else { startTimer(); load(); } };
      el.addEventListener("click", onClick);
      if (deps.doc) deps.doc.addEventListener("visibilitychange", onVisible);
      rec.subs.push(draw);
      if (deps.Shell && typeof deps.Shell.subscribe === "function") unwatch = deps.Shell.subscribe(function () { draw(); watchDialog(); });
      draw();
      if (!deps.doc || deps.doc.hidden !== true) startTimer();
      return load();
    }

    // The Practice view: nothing of the approvals is drawn, read or wired. The page stays "not alive", so no draw, load, tick or shell repaint of the approvals part can run.
    function renderPractice(el) {
      el.innerHTML = '<div class="dl-page" data-account="practice"><p class="practice-notice dl-liveonly">' + F.esc(LIVE_ONLY_NOTE) + ' <a href="#deals?account=live">' + F.esc(LIVE_LINK) + "</a>. " +
        F.esc(PRACTICE_ORDERS) + '<a href="#portfolio">Portfolio</a> page. ' + F.esc(SHARED_NOTE) + "</p>" + SHARED_SLOTS.map(function (s) { return '<div data-slot="' + s + '"></div>'; }).join("") + "</div>";
      if (deps.Sections && typeof deps.Sections.mount === "function") { try { sections = deps.Sections.mount(el, {win: deps.win, doc: deps.doc, history: deps.history, now: deps.now, setInterval: deps.setInterval, clearInterval: deps.clearInterval, orders: false}); } catch (e) { sections = null; } }
      return Promise.resolve();
    }

    return {render: render, leave: teardown};
  }

  var api = {create: create, SLOTS: SLOTS, record: recFor};   // record: the page's in-memory record for a service, for tests
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") {
    window.IDEV = window.IDEV || {};
    window.IDEV.DealsPage = api;
    var I = window.IDEV;
    if (I.App && I.ApprovalsService && I.MarketService && I.Loader && I.ApprovalsModel && I.ConfirmationDialog && I.Toast) {
      I.App.register("deals", create({Approvals: I.ApprovalsService, Market: I.MarketService, Loader: I.Loader, ApprovalsModel: I.ApprovalsModel, State: function (o) { return I.App.state(o); }, Dialog: I.ConfirmationDialog, Toast: I.Toast, Sections: I.DealsSections,
        Shell: {view: function () { return I.App.shellView(); }, subscribe: function (f) { return I.App.onShellView(f); }, setOffers: function (n) { I.App.setPageOffers(n); }}, doc: document, win: window, history: window.history, now: function () { return Date.now(); }, account: function () { return I.App.account(); },
        setInterval: function (f, ms) { return window.setInterval(f, ms); }, clearInterval: function (h) { window.clearInterval(h); }}));
    }
  }
})();
