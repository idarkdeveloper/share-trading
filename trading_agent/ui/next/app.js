// The laptop shell: eight destinations, a hash router, the bar of pages at the bottom, the page frame, the engine's mode badge and the Stop
// button. No framework. Safety rules for this file:
//  - the engine is read with GET only (/api/state, /api/approvals); the only POST in this file is the stop flow below (the shell's full allow-list is pinned by the source scan in the tests);
//  - the mode badge is worked out from the saved settings only (see modeFrom) and is never guessed: when the state did not
//    load, the header says "Mode not known", never a reassuring default;
//  - stopping is always reachable: the button is enabled unless the engine is known to be halted or a stop is in flight.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var F = lib("Format", "./components/format.js");
  var ModeBanner = lib("ModeBanner", "./components/mode-banner.js");
  var Icons = lib("Icons", "./components/icons.js");
  var Api = lib("Api", "./services/api-client.js");
  var Practice = lib("PracticeService", "./services/practice-service.js");
  var Address = lib("Address", "./state/address.js");
  function dialog() { return lib("ConfirmationDialog", "./components/confirmation-dialog.js"); }
  function drawer() { return lib("DetailDrawer", "./components/detail-drawer.js"); }
  function toast() { return lib("Toast", "./components/toast.js"); }

  var DESTINATIONS = [
    {id: "overview", label: "Overview"},
    {id: "portfolio", label: "Portfolio"},
    {id: "deals", label: "Deals and orders", bar: "Deals"},
    {id: "research", label: "AI research", bar: "Research"},
    {id: "strategy", label: "Strategy lab", bar: "Strategy"},
    {id: "replay", label: "Replay"},
    {id: "screener", label: "Screener"},
    {id: "health", label: "System health", bar: "Health"}
  ];
  var HIDDEN = [{id: "gallery", label: "Component gallery"}];   // reachable by address only, not in the navigation
  var pages = Object.create(null);

  // "#deals" -> "deals"; an empty, unknown or odd hash lands on Overview, never a blank page. Whatever follows a "?" (a page's
  // filters, see state/address.js) is ignored here.
  function route(hash) {
    if (typeof hash !== "string" || hash.charAt(0) !== "#") return "overview";
    var id = hash.slice(1), q = id.indexOf("?");
    if (q >= 0) id = id.slice(0, q);
    for (var i = 0; i < DESTINATIONS.length; i++) if (DESTINATIONS[i].id === id) return id;
    for (var j = 0; j < HIDDEN.length; j++) if (HIDDEN[j].id === id) return id;
    return "overview";
  }

  // ---- Live or Practice: which account the dashboard shows ------------------------------------------------------------------------
  // The choice lives in the address and nowhere else: "#deals?account=practice" is Practice; no parameter, "account=live" or any other value is Live. Nothing is kept in the
  // browser, so a link, a bookmark or a refresh always says which account it shows. The Replay page is its own practice desk and ignores the choice (so does the hidden gallery).
  var LIVE = "live", PRACTICE = "practice", ACCOUNT_KEY = "account";
  // What each destination shows while Practice is chosen. One of four words. "mixed" (the page draws practice figures and marks its own Live-only sections, so the shell adds nothing), "shared" (the
  // page shows market and research data that is the same whichever account is chosen, and the shell says so above it), "live-only" (the page is about the real agent whatever is
  // chosen) or "live" (the whole page still shows the Live account, and the shell says so above it: only Replay keeps this word, and Replay never takes the choice, so it is never shown).
  var PRACTICE_VIEWS = Object.freeze({overview: "mixed", portfolio: "mixed", deals: "mixed", research: "mixed", strategy: "shared", replay: "live", screener: "shared", health: "live-only"});
  var PRACTICE_NOTICES = Object.freeze({"live": "This page shows your Live account. Its practice view is not built yet.", "live-only": "Live only: this page controls or reports on the real agent.",
    "shared": "Same in Live and Practice: this page shows market and research data, not account money."});
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function takesAccount(routeId) { return typeof routeId === "string" && routeId !== "replay" && own(PRACTICE_VIEWS, routeId); }
  // what the address says, whatever page it names
  function addressAccount(hash) { return Address.parse(typeof hash === "string" ? hash : "").params[ACCOUNT_KEY] === PRACTICE ? PRACTICE : LIVE; }
  // the account the page at this address shows: Practice only on a destination that takes the choice
  function accountFor(hash) { return takesAccount(route(hash)) && addressAccount(hash) === PRACTICE ? PRACTICE : LIVE; }
  // the same address for the other account: the page and every other parameter are kept (Live is written as no parameter at all)
  function accountHash(hash, account) {
    var had = Address.parse(typeof hash === "string" ? hash : "").params, next = {};
    Object.keys(had).forEach(function (k) { if (k !== ACCOUNT_KEY) next[k] = had[k]; });
    if (account === PRACTICE) next[ACCOUNT_KEY] = PRACTICE;
    return Address.build(route(hash), next);
  }
  // A link inside a page ("#research?stock=…") says nothing about the account. While Practice is in the address, a press on one keeps it: the address to go to instead, or null
  // when the link is not one of this dashboard's pages, already names an account, or Live is shown.
  function carriedHash(href, account) {
    if (account !== PRACTICE || typeof href !== "string" || href.charAt(0) !== "#") return null;
    var a = Address.parse(href);
    var q = href.indexOf("?"), named = href.slice(1, q >= 0 ? q : href.length);
    if (named !== a.page || route("#" + a.page) !== a.page || own(a.params, ACCOUNT_KEY)) return null;
    return accountHash(href, PRACTICE);
  }
  // The one line the shell draws above a page while Practice is chosen: the words, or "" (Live, Replay, a page that marks its own sections, an unknown page).
  function practiceNotice(routeId, account, views) {
    var map = isObj(views) ? views : PRACTICE_VIEWS;
    if (account !== PRACTICE || !takesAccount(routeId) || !own(map, routeId)) return "";
    var kind = map[routeId];
    return typeof kind === "string" && own(PRACTICE_NOTICES, kind) ? PRACTICE_NOTICES[kind] : "";
  }
  function practiceNoticeHtml(text) {
    return typeof text === "string" && text !== "" ? '<div class="practice-notice" role="status">' + F.esc(text) + "</div>" : "";
  }
  // The switch in the header: hidden where the choice does not apply, and which of its two buttons is pressed.
  function switchView(routeId, account) {
    var on = takesAccount(routeId);
    return {hidden: !on, live: !(on && account === PRACTICE), practice: on && account === PRACTICE};
  }
  // Left and Right move between the two buttons (and wrap); Enter and Space press, as any button does. The index to focus, or null for any other key.
  function switchKey(key, index) {
    if ((key !== "ArrowLeft" && key !== "ArrowRight") || (index !== 0 && index !== 1)) return null;
    return index === 0 ? 1 : 0;
  }
  // Wires the two buttons. o: {group, buttons: [live, practice], hash() -> the address now, go(hash) -> change it}. A press on the button already pressed does nothing.
  function makeSwitch(o) {
    var names = [LIVE, PRACTICE];
    function press(target) {
      var h = o.hash();
      if (names.indexOf(target) < 0 || !takesAccount(route(h)) || accountFor(h) === target) return false;
      o.go(accountHash(h, target));
      return true;
    }
    function paint(routeId, account) {
      var v = switchView(routeId, account);
      if (o.group) o.group.hidden = v.hidden;
      names.forEach(function (name, i) { if (o.buttons[i]) o.buttons[i].setAttribute("aria-pressed", v[name] ? "true" : "false"); });
    }
    names.forEach(function (name, i) {
      var b = o.buttons[i];
      if (!b) return;
      b.addEventListener("click", function () { press(name); });
      b.addEventListener("keydown", function (e) {
        var n = switchKey(e.key, i);
        if (n === null || !o.buttons[n]) return;
        e.preventDefault();
        o.buttons[n].focus();
      });
    });
    return {press: press, paint: paint};
  }

  // `account` is what the address says ("practice" adds the choice to every link, so moving between pages keeps it).
  function navHtml(active, counts, account) {
    var cur = route("#" + active);
    var c = counts && typeof counts === "object" ? counts : {};
    var tail = account === PRACTICE ? "?" + ACCOUNT_KEY + "=" + PRACTICE : "";
    var items = DESTINATIONS.map(function (d) {
      var n = Object.prototype.hasOwnProperty.call(c, d.id) ? c[d.id] : null;
      var badge = typeof n === "number" && isFinite(n) ? ' <span class="count">' + F.esc(n) + "</span>" : "";
      var here = d.id === cur ? ' aria-current="page"' : "";
      return '<li><a href="#' + d.id + tail + '"' + here + ">" + Icons.html(d.id) + '<span class="nav-label">' + F.esc(d.bar || d.label) + "</span>" + badge + "</a></li>";
    });
    return "<ul>" + items.join("") + "</ul>";
  }

  // ---- the page's own context (the Replay page, and the Practice account) ---------------------------------------------------
  // A second badge beside the engine's mode badge, in words. It never replaces or changes the mode badge (the agent may be trading for real elsewhere): in Practice the header
  // still shows the real mode, read from the Live state, with the PRACTICE badge beside it. Replay wins on its own page, whatever the address says about the account.
  var CONTEXT_REPLAY = "Replay · past prices · practice money · nothing here reaches Groww";
  var CONTEXT_PRACTICE = "PRACTICE · practice money only";
  var CONTEXTS = Object.freeze({replay: true, practice: true});
  function contextFor(routeId, day, account) {
    if (routeId !== "replay") return account === PRACTICE && takesAccount(routeId) ? {id: "practice", text: CONTEXT_PRACTICE} : null;
    var shown = typeof day === "string" ? F.day(day) : null;   // F.day accepts only a real calendar day; a longer date-time is cut to its day, so the exact YYYY-MM-DD shape is checked here
    if (shown === null || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return {id: "replay", text: CONTEXT_REPLAY};
    return {id: "replay", text: "Replay · replay date " + shown + " · past prices · practice money · nothing here reaches Groww"};
  }
  function contextHtml(ctx) {
    return isObj(ctx) && typeof ctx.id === "string" && own(CONTEXTS, ctx.id) && typeof ctx.text === "string" ? '<span class="chip context-badge" data-context="' + ctx.id + '">' + F.esc(ctx.text) + "</span>" : "";
  }
  var contextDay = null, repaintContext = null;
  // The replay page tells the header which day is open (null: none). Only the Replay badge is repainted.
  function setContextDay(day) { contextDay = typeof day === "string" ? day : null; if (typeof repaintContext === "function") repaintContext(); }

  var started = false, current = "overview", redraw = null;
  // The view the header shows now (kept for the pages: the Deals page asks whether trading is stopped or the mode is not known).
  var latestView = null;
  function shellView() { return latestView; }
  var pageOffers = null, repaintHeader = null;
  function setRepaint(f) { repaintHeader = typeof f === "function" ? f : null; }
  // The Deals page tells the header how many offers its own last read found (null: none known). The header and the navigation are redrawn at once.
  function setPageOffers(n) { pageOffers = typeof n === "number" ? n : null; if (typeof repaintHeader === "function") repaintHeader(); }
  // A page may ask to be told each time the header's view is painted (the Deals page redraws, so its buttons follow a stop or a lost mode at once).
  var shellListeners = [];
  function onShellView(f) {
    if (typeof f !== "function") return function () {};
    shellListeners.push(f);
    return function () { var i = shellListeners.indexOf(f); if (i >= 0) shellListeners.splice(i, 1); };
  }

  function shouldRenderOnRegister(isStarted, currentId, id) { return !!isStarted && currentId === id; }

  function register(id, page) {
    pages[id] = page;
    if (shouldRenderOnRegister(started, current, id) && redraw) redraw(false);
  }

  function label(id) {
    for (var i = 0; i < DESTINATIONS.length; i++) if (DESTINATIONS[i].id === id) return DESTINATIONS[i].label;
    for (var j = 0; j < HIDDEN.length; j++) if (HIDDEN[j].id === id) return HIDDEN[j].label;
    return "Overview";
  }

  // ---- the engine's mode -------------------------------------------------------------------------------------------------
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

  var UNREADABLE_TEXT = "The saved .env could not be read, so the saved setting is not known.";
  var STOPPED_TEXT = "All trading is stopped. Only python -m trading_agent kill-switch --release, run on the server, undoes this.";

  // The seven badges of the spec's Modes table, first match wins (one place differs from the table: live approvals outrank practice). `settings` is the settings object inside /api/state; only the two
  // flags read from the saved file are used (never settings.mode or settings.auto_trade, which are the dashboard's memory), and
  // only a strict true counts. `halt` counts only as a non-null object. `approvals` is the answer of GET /api/approvals.
  // With approvals on, a mode that is not exactly "dry" (LIVE, undefined, 1 ...) is read the stricter way, as real orders you
  // approve: a badge must never say "practice" when it is not sure.
  function modeFrom(settings, halt, approvals) {
    var s = isObj(settings) ? settings : {}, a = isObj(approvals) ? approvals : {};
    var real = s.real_orders_persisted === true, on = a.on === true;
    // The engine says the saved AUTO_TRADE lines disagree (true): treated as automatic, and said so. It says the saved file could not be read (null): then no mode is claimed at all, practice least of
    // all (a stop still comes first), whatever the other flags and the approvals say. A MISSING field is not read as either: older fixtures and older engines have none, and a missing field says nothing.
    var mixed = s.auto_trade_mixed === true;
    var auto = s.auto_trade_persisted === true || mixed;
    var doubt = s.auto_trade_persisted !== true;
    if (isObj(halt)) return {badge: "stopped", text: STOPPED_TEXT};
    if (s.auto_trade_mixed === null) return {badge: "", text: real || (on && a.mode !== "dry") ? UNREADABLE_TEXT + " Real orders may be on." : UNREADABLE_TEXT};   // (no badge word: the banner then says "Mode not known"); the same words as the Settings page's Order mode note
    if (auto && real) return {badge: "auto", text: mixed && doubt ? "Real orders: the agent may place them itself (the saved AUTO_TRADE lines disagree)" : "Real orders: the agent places them itself"};
    if (on && a.mode !== "dry") return {badge: "approve", text: "Real orders: you approve each"};   // outranks practice: approvals are judged from the running engine, the flags from the saved file
    if (auto) return {badge: "practice", text: mixed && doubt ? "Practice: the agent may trade practice money (the saved AUTO_TRADE lines disagree)" : "Practice: the agent trades practice money"};
    if (on) return {badge: "dry", text: "Dry run: approvals go to practice"};
    if (real) return {badge: "recommend-live", text: "Recommendations only: real orders are switched on, nothing places them"};
    return {badge: "recommend", text: "Recommendations only: no orders"};
  }

  // What the navigation shows beside "Deals and orders": the number of offers the engine's own open list holds (rows counted, nothing
  // added up), only when it is a whole number of 1 or more. Nothing is shown at 0 or when the count is not known.
  function navCounts(view) {
    var n = isObj(view) ? view.offers : null;
    return typeof n === "number" && isFinite(n) && Math.floor(n) === n && n >= 1 ? {deals: n} : {};
  }

  // The count the header shows: while the Deals page is open its own read of the engine's open list wins over the header's last read (both are
  // the engine's rows; only the newer one is shown), but never over a stopped or unknown view.
  function effectiveOffers(view, pageCount, onDeals) {
    var v = isObj(view) ? view : {};
    if (onDeals === true && v.known === true && v.halted !== true && typeof pageCount === "number" && isFinite(pageCount) && Math.floor(pageCount) === pageCount && pageCount >= 0) return pageCount;
    return v.offers;
  }

  // ---- one shared read of /api/state -------------------------------------------------------------------------------------------
  // Every page and the header's own poll ask this instead of reading /api/state themselves (each read can cost several broker calls at the engine).
  // read({maxAgeMs}) -> the last good {ok: true, data, at, seq} if it is younger than maxAgeMs, else a read that every such caller shares (one at a time);
  // read({fresh: true}) -> always a read that begins after the call (only callers that asked in the same tick share it).
  // `at` is the clock when the read BEGAN; `seq` is the order the reads began in. Reads are ordered by `seq`, never by the clock: a later-begun read always
  // replaces an earlier one, and a clock that went backwards (or is not a number) can only make the cache look too old, never too young. A failure is
  // {ok: false, status, message, at, seq}; the callers waiting for it share it, but it is never kept. Every caller gets its own copy of the data, so one page
  // changing what it was handed cannot change what another sees. forget() drops everything held and everything in flight: nothing begun before it is served
  // or kept afterwards (the stop flow calls it the moment the kill-switch request is sent).
  function makeSharedState(o) {
    var cache = null, inflight = null, batch = null, seq = 0, epoch = 0;
    function failure(e) {
      var has = e !== null && typeof e === "object" && typeof e.status === "number" && isFinite(e.status);
      return {ok: false, status: has ? e.status : 0, message: has && typeof e.message === "string" && e.message.trim() !== "" ? e.message : "Could not load this."};
    }
    function copy(v) {
      if (Array.isArray(v)) return v.map(copy);
      if (v !== null && typeof v === "object") { var r = {}; Object.keys(v).forEach(function (k) { r[k] = copy(v[k]); }); return r; }
      return v;
    }
    function out(r) { return r.ok === true ? {ok: true, data: copy(r.data), at: r.at, seq: r.seq} : {ok: false, status: r.status, message: r.message, at: r.at, seq: r.seq}; }
    function start() {
      var at = o.now(), my = ++seq, ep = epoch, p;
      try { p = Promise.resolve(o.load()); } catch (e) { p = Promise.reject(e); }
      function bad(e) { var r = failure(e); r.at = at; r.seq = my; return r; }
      // an answer that cannot be copied (absurdly deep, say) is a failed read like any other: it must never leave the read stuck in flight
      var q = p.then(function (data) { var r; try { r = {ok: true, data: copy(data), at: at, seq: my}; } catch (e) { return bad(null); } if (ep === epoch && (cache === null || my > cache.seq)) cache = r; return r; }, bad);
      inflight = q;
      function clear() { if (inflight === q) inflight = null; }
      q.then(clear, clear);
      return q;
    }
    function read(opts) {
      var op = opts !== null && typeof opts === "object" ? opts : {};
      if (op.fresh === true) {
        if (batch === null) { batch = Promise.resolve().then(function () { batch = null; return start(); }); }
        return batch.then(out);
      }
      var max = typeof op.maxAgeMs === "number" && isFinite(op.maxAgeMs) && op.maxAgeMs > 0 ? op.maxAgeMs : 0;
      if (cache !== null && max > 0) { var age = o.now() - cache.at; if (isFinite(age) && age >= 0 && age < max) return Promise.resolve(out(cache)); }
      return (inflight !== null ? inflight : start()).then(out);
    }
    function forget() { cache = null; inflight = null; epoch += 1; }
    return {read: read, forget: forget, lastSeq: function () { return seq; }};
  }
  var shared = makeSharedState({load: function () { return Api.get("/api/state"); }, now: shellClock});
  function readState(opts) { return shared.read(opts); }
  function forgetState() { shared.forget(); }
  // the same read as a promise of the data that rejects with {status, message}: a drop-in for MarketService.state()
  function stateData(opts) { return shared.read(opts).then(function (r) { return r.ok === true ? r.data : Promise.reject({status: r.status, message: r.message}); }); }

  // ---- a second shared read: the practice account's own state ---------------------------------------------------------------------
  // Separate from the read above in every way: its own cache, its own sequence, made through the practice service alone. It is asked only while Practice is the account shown
  // (never in Live, never on Replay): otherwise it answers at once, without a request, {ok: false, status: 0, notAsked: true}. An answer that lands after the account changed is
  // not handed on either. Nothing in the header reads it: the mode badge and the Stop button come from the Live state only.
  // o: {load() -> the practice state, now(), account() -> "live" | "practice"}
  var NOT_SHOWN = "The practice account is not the one shown.";
  function makePracticeState(o) {
    var sh = makeSharedState({load: o.load, now: o.now}), turn = 0;
    function notAsked() { return {ok: false, status: 0, message: NOT_SHOWN, notAsked: true}; }
    function read(opts) {
      if (o.account() !== PRACTICE) return Promise.resolve(notAsked());
      var mine = turn;
      return sh.read(opts).then(function (r) { return mine === turn && o.account() === PRACTICE ? r : notAsked(); });
    }
    function forget() { turn += 1; sh.forget(); }
    function data(opts) { return read(opts).then(function (r) { return r.ok === true ? r.data : Promise.reject({status: r.status, message: r.message}); }); }
    return {read: read, data: data, forget: forget};
  }
  // The account now shown, and what the address says. Only applyAddress changes them, from the address alone.
  var account = LIVE, rawAccount = LIVE;
  function currentAccount() { return account; }
  var practice = makePracticeState({load: function () { return Practice.state(); }, now: shellClock, account: currentAccount});
  function practiceState(opts) { return practice.read(opts); }
  function practiceStateData(opts) { return practice.data(opts); }
  function forgetPracticeState() { practice.forget(); }
  // Called with the address at every page change (and by nothing else): works out the account, drops the practice read when the account changed, and tells the address script
  // to carry the choice through a page's own rewrites. A page is always left and drawn again after this, so it reads account() afresh.
  function applyAddress(hash) {
    var id = route(hash), next = accountFor(hash), changed = next !== account;
    if (changed) practice.forget();
    account = next; rawAccount = addressAccount(hash);
    Address.keep(rawAccount === PRACTICE ? {account: PRACTICE} : null);
    return {id: id, account: account, changed: changed};
  }

  function unknownView(text) { return {known: false, halted: false, mode: {badge: "", text: text}, asOf: null, offers: 0}; }
  var LOADING = unknownView("Checking the engine");

  // results are {ok: true, value} or {ok: false, error: {status, message}}. The badge is only drawn from a state that really loaded:
  // anything missing or odd gives "Mode not known", never a default that looks safe.
  function interpret(stateRes, apprRes) {
    if (!isObj(stateRes) || stateRes.ok !== true) {
      var status = isObj(stateRes) && isObj(stateRes.error) ? stateRes.error.status : 0;
      return unknownView(status === 0 || status === undefined ? "Could not reach the engine" : "The engine answered with an error");
    }
    var st = stateRes.value, has = Object.prototype.hasOwnProperty;
    var good = isObj(st) && isObj(st.settings) && typeof st.settings.real_orders_persisted === "boolean" &&
      typeof st.settings.auto_trade_persisted === "boolean" && has.call(st, "halt") && (st.halt === null || isObj(st.halt));
    if (!good) return unknownView("The engine's answer could not be understood");
    var asOf = F.isTime(st.now) ? st.now : null;
    if (isObj(st.halt)) return {known: true, halted: true, mode: modeFrom(st.settings, st.halt, {}), asOf: asOf, offers: 0};
    var ap;
    if (isObj(apprRes) && apprRes.ok === true && isObj(apprRes.value)) ap = apprRes.value;
    // 403 means "off" only on the Demo page, where the server refuses approvals by design. On any other page (live, missing,
    // unknown) a 403 is a failure like any other, so the mode is not known.
    else if (isObj(apprRes) && apprRes.ok === false && isObj(apprRes.error) && apprRes.error.status === 403 && st.page === "demo") ap = {on: false};
    else return {known: false, halted: false, mode: {badge: "", text: "Could not read the approvals state"}, asOf: asOf, offers: 0};
    var offers = ap.on === true && Array.isArray(ap.open) ? ap.open.length : 0;
    return {known: true, halted: false, mode: modeFrom(st.settings, st.halt, ap), asOf: asOf, offers: offers};
  }

  // After a stop the POST itself answered ok:true (the server writes HALT before it answers). If the refresh that follows cannot
  // tell, keep saying STOPPED with the button off, but only for STOP_HOLD_MS from that answer: after that the page admits it does
  // not know. `confirmedAt` is the time (ms) of this page's own confirmed stop, or null. A halt merely read from a refresh is never held.
  var STOP_HOLD_MS = 5 * 60 * 1000;
  function reconcile(next, confirmedAt, now) {
    if (next && next.known === false && typeof confirmedAt === "number" && isFinite(confirmedAt) && typeof now === "number" && now - confirmedAt < STOP_HOLD_MS)
      return stoppedView(next.asOf);
    return next;
  }
  var UNSURE_TEXT = "Not known whether the stop went through: checking the engine";
  function stoppedView(asOf) { return {known: true, halted: true, mode: {badge: "stopped", text: STOPPED_TEXT}, asOf: asOf, offers: 0}; }

  // The page's current view. apply() takes each refresh's reading; markStopped() is called only after this page's own stop request
  // answered ok:true. Only markStopped starts a hold. The hold ends only with an answer from a read that BEGAN after the stop was confirmed
  // (`seq` is the order reads began in, see makeSharedState): an older answer, whatever it says, can neither end the hold nor show the engine
  // as running (it counts as "not known", which the hold turns into STOPPED for 5 minutes and into "Mode not known" after that). The header also
  // never takes an answer from a read that began before the one it showed last. Without a `seq` (older callers) the first rule is the clock's alone.
  function makeViewState(clock) {
    var view = LOADING, confirmedAt = null, confirmedSeq = null, lastSeq = null, unsure = false, unsureSeq = null;
    function num(v) { return typeof v === "number" && isFinite(v); }
    function after(seq, mark) { return num(seq) && mark !== null && seq > mark; }   // did this answer's read begin after `mark`? No number on either side: no.
    return {
      view: function () { return view; },
      apply: function (next, seq) {
        if (num(seq)) { if (lastSeq !== null && seq < lastSeq) return view; lastSeq = seq; }
        // After a stop attempt whose outcome is not known, nothing read before it may say "running" (the request may have reached the engine).
        if (unsure) {
          if (after(seq, unsureSeq)) unsure = false;
          else if (next && next.known === true && next.halted !== true) next = unknownView(UNSURE_TEXT);
        }
        if (next && next.known === true && next.halted !== true) {
          // Fail closed: only an answer whose read began after the stop was confirmed ends the hold. One with no sequence never does.
          if (confirmedAt !== null && !after(seq, confirmedSeq)) next = unknownView("Mode not known: the answer is from before the stop");
          else confirmedAt = null;
        }
        view = reconcile(next, confirmedAt, clock());
        return view;
      },
      markStopped: function (seqNow) { unsure = false; confirmedAt = clock(); confirmedSeq = num(seqNow) ? seqNow : null; view = stoppedView(view.asOf); return view; },
      // this page's stop request failed or was not confirmed: the engine may or may not be stopped. Say so until a read begun after this answers.
      markUnsure: function (seqNow) { if (view && view.halted === true) return view; unsure = true; unsureSeq = num(seqNow) ? seqNow : null; view = unknownView(UNSURE_TEXT); return view; }
    };
  }

  // Calls render(value) only when value differs from the last one, so a status region is not re-announced every refresh.
  function makeRenderOnce(render) {
    var last, has = false;
    return function (value) { if (has && value === last) return; has = true; last = value; render(value); };
  }

  // Writes the header from a view. The mode block and the offer banner (a status region) are rewritten only when their HTML
  // changes, so a screen reader is not told the same thing every minute. The last good time is kept when a refresh fails.
  function makePainter(els) {
    var modeOnce = makeRenderOnce(function (html) { if (els.mode) els.mode.innerHTML = html; });
    var bannerOnce = makeRenderOnce(function (html) { if (els.banner) els.banner.innerHTML = html; });
    var lastAsOf = null;
    var marketOnce = makeRenderOnce(function (html) { if (els.market) els.market.innerHTML = html; });
    var contextOnce = makeRenderOnce(function (html) { if (els.context) els.context.innerHTML = html; });
    var noticeOnce = makeRenderOnce(function (html) { if (els.notice) els.notice.innerHTML = html; });
    var paint = function (view, busy, market) {
      if (typeof market === "string") marketOnce(market);
      if (view.asOf !== null) lastAsOf = view.asOf;
      modeOnce(ModeBanner.html(view.mode));
      if (els.asof) els.asof.textContent = asOfText(lastAsOf);
      bannerOnce(offerBannerHtml(view.offers));
      var sv = stopView(view, busy);
      if (els.stop) { els.stop.disabled = sv.disabled; els.stop.textContent = sv.label; }
    };
    paint.context = function (ctx) { contextOnce(contextHtml(ctx)); };   // the Replay or PRACTICE badge only; the mode block is not touched
    paint.notice = function (text) { noticeOnce(practiceNoticeHtml(text)); };   // the line above the page while Practice is chosen (a status region: written only when it changes)
    return paint;
  }

  // What happens when the person moves to another page: an open drawer is closed, an open confirmation is cancelled (it is never
  // confirmed by leaving), and the page being left may tidy up with its own leave(). A failure in one step never stops the others.
  function makeLeaver(deps) {
    var d = isObj(deps) ? deps : {};
    function run(f) { if (typeof f === "function") { try { f(); } catch (e) { /* the others still run */ } } }
    return function (page) {
      run(d.closeDrawer); run(d.cancelDialog);
      if (isObj(page)) run(function () { if (typeof page.leave === "function") page.leave(); });
    };
  }

  // The market status and the date in the header, from what the engine supplied: freshness.market_open (strictly true or false, else
  // nothing is said about the market) and the IST day of state.now (a time we cannot trust shows no date). Word plus a dot: never colour alone.
  function marketHtml(freshRes, stateRes) {
    var f = isObj(freshRes) && freshRes.ok === true && isObj(freshRes.value) ? freshRes.value : null;
    var st = isObj(stateRes) && stateRes.ok === true && isObj(stateRes.value) ? stateRes.value : null;
    var bits = [];
    if (f && (f.market_open === true || f.market_open === false))
      bits.push('<span class="mkt-dot" data-open="' + (f.market_open ? "true" : "false") + '" aria-hidden="true"></span>' + (f.market_open ? "NSE open" : "NSE closed"));
    if (st && F.isTime(st.now)) bits.push(F.esc(F.istDay(st.now)));
    return bits.join(" · ");
  }

  // The shell owns the one real-clock read of the page: everything else is handed a clock (the page's own `now`) or shows the full date.
  function shellClock() { return Date.now(); }
  function asOfText(at, now) { return F.isTime(at) ? "As of " + F.ist(at, typeof now === "number" ? now : shellClock()) : "As of not available"; }

  // Stop is reachable unless the engine is known to be halted or a stop is already being sent.
  function stopView(view, busy) {
    if (view && view.halted === true) return {disabled: true, label: "Stopped"};
    if (busy) return {disabled: true, label: "Stopping…"};
    return {disabled: false, label: "Stop"};
  }

  function offerBannerHtml(n) {
    if (typeof n !== "number" || !isFinite(n) || n < 1 || Math.floor(n) !== n) return "";
    var words = n === 1 ? "1 order is waiting for your approval." : n + " orders are waiting for your approval.";
    return '<div class="offer-banner" role="status"><span class="offer-text">' + F.esc(words) + '</span><a class="offer-link" href="#deals">Review</a></div>';
  }

  // "Review" in the banner goes to the first order that waits, on this page or the next one: the offers are drawn after a read, so the wish is kept for a few seconds
  // and met once. It only scrolls and moves the focus; nothing is ever pressed. A person who scrolls first has their own idea: the wish is dropped.
  var JUMP_MS = 8000;
  function makeOfferJump(d) {
    var until = null;
    function check() {
      if (until === null) return false;
      if (d.clock() > until) { until = null; return false; }
      var el = d.find();
      if (!el) return false;
      until = null;
      if (typeof el.scrollIntoView === "function") el.scrollIntoView({block: "start"});
      if (typeof el.focus === "function") el.focus({preventScroll: true});
      return true;
    }
    return {ask: function () { until = d.clock() + JUMP_MS; }, check: check, drop: function () { until = null; }};
  }

  // The four pages behind More on a phone. `here`: the page shown is one of them. The button says so in words too.
  var BAR = 4;
  function moreView(routeId, open) {
    var at = DESTINATIONS.map(function (d) { return d.id; }).indexOf(routeId), here = at >= BAR;
    return {expanded: open === true ? "true" : "false", here: here && open !== true, name: here ? "More pages. You are on " + DESTINATIONS[at].label : "More pages"};
  }

  // ---- refreshing --------------------------------------------------------------------------------------------------------------
  // One request at a time. A forced refresh (after a stop) supersedes a running one, and an older answer that lands later is dropped.
  function makeRefresher(o) {
    var seq = 0, inflight = null;
    function refresh(opt) {
      if (inflight && !(opt && opt.force === true)) return inflight;
      var mine = ++seq, pr;
      try { pr = Promise.resolve(o.load(opt)); } catch (e) { pr = Promise.reject(e); }
      var p = pr.then(function (v) { try { if (mine === seq) o.apply(v); } finally { if (inflight === p) inflight = null; } },
        function () { if (inflight === p) inflight = null; });
      inflight = p;
      return p;
    }
    return {refresh: refresh};
  }

  function makePoller(o) {
    var handle = null;
    return {
      start: function () { if (handle === null) handle = o.setInterval(o.tick, o.every); },
      stop: function () { if (handle !== null) { o.clearInterval(handle); handle = null; } },
      running: function () { return handle !== null; }
    };
  }

  // A hidden tab stops polling; coming back (visible, or the window gains focus) refreshes at once and restarts it.
  function makeVisibility(o) {
    function back() { if (!o.hidden()) { o.refresh(); o.start(); } }
    return {onVisibility: function () { if (o.hidden()) o.stop(); else back(); }, onFocus: back};
  }

  // ---- the stop button ---------------------------------------------------------------------------------------------------------
  var STOP_BODY = "Stopping ends all trading by the agent: it places no new orders, and waiting agent orders at the broker are cancelled. " +
    "Stop-losses already placed at the broker stay in place and keep protecting your holdings; this page never cancels them. " +
    "This page cannot undo it. Only the command python -m trading_agent kill-switch --release, run on the server, does.";

  // The only place in this file that may send a POST, and it sends only this: the kill-switch route, the word HALT, no GTT cancelling.
  // deps: confirm(options) -> Promise<boolean>, post(path, body), toast(text, tone), setBusy(bool), refresh() -> Promise.
  function makeStopFlow(deps) {
    var running = false;
    return function stop() {
      if (running) return Promise.resolve("busy");
      running = true;
      function finish(v) { running = false; return v; }
      var asked;
      try { asked = Promise.resolve(deps.confirm({title: "Stop all trading?", body: STOP_BODY, typed: "HALT", confirmLabel: "Stop all trading"})); } catch (e) { asked = Promise.resolve(false); }
      return asked.then(function (yes) { return yes === true; }, function () { return false; }).then(function (yes) {
        if (!yes) return finish("cancelled");
        deps.setBusy(true);
        if (typeof deps.forget === "function") { try { deps.forget(); } catch (e) { /* the request still goes ahead */ } }   // nothing read before this request is ever served again
        var sent;
        try { sent = Promise.resolve(deps.post("/api/kill-switch", {confirm: "HALT", cancel_gtt: false})); } catch (e) { sent = Promise.reject(e); }
        function failed(err) {
          var m = isObj(err) && typeof err.message === "string" && err.message.trim() !== "" ? err.message : "No reason was given.";
          if (typeof deps.markUnsure === "function") deps.markUnsure();   // before the refresh: nothing read before the attempt may say "running"
          deps.toast("The stop did not go through. " + m, "loss");
          // the button stays off ("Stopping…") until the refresh has settled, exactly as after a stop that worked: a press in between would be swallowed
          return Promise.resolve(deps.refresh()).then(function () {}, function () {}).then(function () { deps.setBusy(false); return finish("failed"); });
        }
        return sent.then(function (res) {
          if (!isObj(res) || res.ok !== true) return failed({status: 200, message: "The engine did not confirm the stop. Check the Stop button and the mode badge."});
          // a long summary is cut, never dropped: a line the engine could not confirm must not vanish with it
          var sum = typeof res.summary === "string" ? res.summary : "";
          var unsure = sum.indexOf("NOT CONFIRMED") !== -1 || sum.indexOf("still being looked up") !== -1;
          var more = sum.length === 0 ? "" : " " + (sum.length <= 300 ? sum : sum.slice(0, 300) + "…");
          if (sum.length > 300) more += unsure ? " Not everything is confirmed: check the Groww app and the alert message." : " The full report is in the alert message.";
          if (typeof deps.markStopped === "function") deps.markStopped();   // before the refresh, which may fail
          // keep the button off until the refresh has settled, so a second press cannot slip in; then say what the page now shows
          return Promise.resolve(deps.refresh()).then(function () {}, function () {}).then(function () {
            var stopped = typeof deps.isStopped === "function" ? deps.isStopped() === true : true;
            if (stopped) deps.toast("Trading is stopped." + more, unsure ? "warning" : "info");
            else deps.toast("The engine answered stopped but now reports it is not. Check the server.", "warning");
            deps.setBusy(false);
            return finish("stopped");
          });
        }, failed);
      });
    };
  }

  // The header's own state: the view, the refresher that feeds it from the shared read, and the stop flow, wired exactly as start() uses them (and as the tests do).
  // o: {shared, getJson(path), post(path, body), confirm(opts), toast(text, tone), clock(), changed(), forgetAlso()?}
  function makeHeaderCore(o) {
    var vs = makeViewState(o.clock), view = vs.view(), busy = false, market = "";
    function settle(p) { return p.then(function (value) { return {ok: true, value: value}; }, function (error) { return {ok: false, error: error}; }); }
    function stateSettled(opts) {
      return o.shared.read(opts).then(function (r) { return r.ok === true ? {ok: true, value: r.data, seq: r.seq} : {ok: false, error: {status: r.status, message: r.message}, seq: r.seq}; });
    }
    var refresher = makeRefresher({
      load: function (opt) { return Promise.all([stateSettled(opt && opt.force === true ? {fresh: true} : {maxAgeMs: 20000}), settle(o.getJson("/api/approvals")), settle(o.getJson("/api/freshness"))]); },
      apply: function (r) { view = vs.apply(interpret(r[0], r[1]), r[0].seq); market = marketHtml(r[2], r[0]); o.changed(); }
    });
    var stop = makeStopFlow({
      confirm: o.confirm,
      post: function (path, body) { return path === "/api/kill-switch" ? o.post("/api/kill-switch", body) : Promise.reject({status: 0, message: "That address is not one the stop flow may call."}); },
      toast: o.toast,
      forget: function () { o.shared.forget(); if (typeof o.forgetAlso === "function") o.forgetAlso(); },   // (the practice read too: nothing read before a stop is served again)
      markStopped: function () { view = vs.markStopped(o.shared.lastSeq()); o.changed(); },
      markUnsure: function () { view = vs.markUnsure(o.shared.lastSeq()); o.changed(); },
      isStopped: function () { return vs.view().halted === true; },
      setBusy: function (b) { busy = b; o.changed(); },
      refresh: function () { return refresher.refresh({force: true}); }
    });
    return {view: function () { return view; }, busy: function () { return busy; }, market: function () { return market; }, refresher: refresher, stop: stop, vs: vs};
  }

  function start() {
    var nav = document.getElementById("navlist");
    var title = document.getElementById("title");
    var main = document.getElementById("page");
    var stopBtn = document.getElementById("stop");
    var painter = makePainter({mode: document.getElementById("mode"), market: document.getElementById("market"), context: document.getElementById("context"), notice: document.getElementById("notice"), asof: document.getElementById("asof"), banner: document.getElementById("banner"), stop: stopBtn});
    var core = null;
    var leave = makeLeaver({closeDrawer: function () { drawer().closeOpen(); }, cancelDialog: function () { dialog().cancelOpen(); }});
    var Toast = toast();
    Toast.prepare();   // the polite live region must exist before the first message
    // Stop is never blocked by a confirmation: while one is open the page behind it is inert, so the dialog carries a Stop button of its own. It cancels
    // the open confirmation (nothing is sent) and starts the stop flow.
    dialog().setEmergency({available: function () { return core.view().halted !== true && !core.busy(); }, run: function () { if (stopBtn && !stopBtn.disabled) { stopBtn.focus(); core.stop(); } }});

    var lastNav = null;
    setRepaint(function () { if (started) paint(); });
    function paintNav() {
      if (shown === null) return;
      var html = navHtml(shown, navCounts({offers: effectiveOffers(core.view(), pageOffers, shown === "deals")}), rawAccount);
      if (html !== lastNav) { lastNav = html; nav.innerHTML = html; }
    }
    function paint() { var view = core.view(); latestView = view; painter(shown === "deals" ? Object.assign({}, view, {offers: effectiveOffers(view, pageOffers, true)}) : view, core.busy(), core.market()); paintNav(); shellListeners.slice().forEach(function (f) { try { f(view); } catch (e) { /* a page's own failure never stops the header */ } }); }

    core = makeHeaderCore({shared: shared, getJson: function (p) { return Api.get(p); }, post: function (path, body) { return Api.post("/api/kill-switch", body); }, confirm: function (opts) { return dialog().open(Object.assign({}, opts, {emergency: false})); },   // the stop flow's own dialog has no Stop button inside it
      toast: function (text, tone) { Toast.show(text, tone); }, clock: shellClock, changed: function () { paint(); }, forgetAlso: forgetPracticeState});
    var refresher = core.refresher, stop = core.stop;
    var poller = makePoller({every: 60000, tick: function () { refresher.refresh(); },
      setInterval: function (f, ms) { return window.setInterval(f, ms); }, clearInterval: function (h) { window.clearInterval(h); }});
    var vis = makeVisibility({stop: poller.stop, start: poller.start, refresh: function () { refresher.refresh(); }, hidden: function () { return document.hidden === true; }});
    document.addEventListener("visibilitychange", vis.onVisibility);
    window.addEventListener("focus", vis.onFocus);

    // "#page" is not a route (it would read as Overview), so the skip link moves focus itself instead of changing the address
    var skip = document.querySelector(".skip-link");
    if (skip) skip.addEventListener("click", function (e) { e.preventDefault(); main.focus(); });
    if (stopBtn) stopBtn.addEventListener("click", function () { if (!stopBtn.disabled) stop(); });

    var shown = null;   // the page now drawn
    function leaveCurrent() { leave(shown !== null ? pages[shown] : null); }
    function paintContext() {
      var shell = document.querySelector(".shell");
      var ctx = shown === null ? null : contextFor(shown, contextDay, account);
      if (shell) { if (ctx) shell.setAttribute("data-context", ctx.id); else shell.removeAttribute("data-context"); }
      painter.context(ctx);
    }
    repaintContext = paintContext;
    // The Live and Practice switch: a press changes the account in the address and nothing else; the page change that follows draws everything again.
    var switching = false;
    var accountSwitch = makeSwitch({group: document.getElementById("account"), buttons: [document.getElementById("account-live"), document.getElementById("account-practice")],
      hash: function () { return String(window.location.hash); }, go: function (hash) { switching = true; window.location.hash = hash; }});
    var navBox = document.getElementById("nav"), moreBtn = document.getElementById("nav-more");
    function setMore(open) {
      var v = moreView(shown, open);
      if (open) navBox.setAttribute("data-open", "true"); else navBox.removeAttribute("data-open");
      moreBtn.setAttribute("aria-expanded", v.expanded); moreBtn.setAttribute("aria-label", v.name);
      if (v.here) moreBtn.setAttribute("data-here", "true"); else moreBtn.removeAttribute("data-here");
    }
    function moreOpen() { return navBox.hasAttribute("data-open"); }
    moreBtn.addEventListener("click", function () {
      var open = !moreOpen();
      setMore(open);
      var first = open ? nav.querySelectorAll("a")[BAR] : null;   // the four new links come before the button, so the focus goes to the first of them
      if (first) first.focus();
    });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && moreOpen() && navBox.contains(document.activeElement)) { setMore(false); moreBtn.focus(); } });
    document.addEventListener("click", function (e) { if (moreOpen() && !(e.target instanceof Node && navBox.contains(e.target))) setMore(false); });

    var jump = makeOfferJump({clock: shellClock, find: function () { return shown === "deals" ? main.querySelector(".dl-offer") : null; }});
    new MutationObserver(function () { jump.check(); }).observe(main, {childList: true, subtree: true});
    ["wheel", "touchmove"].forEach(function (k) { window.addEventListener(k, jump.drop, {passive: true}); });
    document.addEventListener("click", function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      if (!(e.target && typeof e.target.closest === "function" && e.target.closest(".offer-link"))) return;
      jump.ask();
      if (shown === "deals") { e.preventDefault(); jump.check(); }
    });
    // a link inside a page keeps the account the address names (a plain press only: a new tab or window opens what the link says)
    document.addEventListener("click", function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      var a = e.target && typeof e.target.closest === "function" ? e.target.closest("a") : null;
      var next = a ? carriedHash(a.getAttribute("href"), rawAccount) : null;
      if (next !== null) { e.preventDefault(); window.location.hash = next; }
    });
    function show(moveFocus) {
      var id = applyAddress(String(window.location.hash)).id;
      current = id; shown = id;
      var name = label(id);
      accountSwitch.paint(id, account);
      painter.notice(practiceNotice(id, account));
      lastNav = null; paintNav(); setMore(false);
      contextDay = null;   // a new page starts with no day; the Replay page sets it again after its first snapshot
      paintContext();
      title.textContent = name;
      document.title = name + " · Trading";
      if (account === PRACTICE) document.title = name + " · Practice · Trading";   // a tab or a bookmark says which account it shows
      var page = pages[id];
      if (page && typeof page.render === "function") {
        page.render(main);
      } else {
        main.innerHTML = '<div class="empty"><h2>' + F.esc(name) + "</h2>Not built yet</div>";
      }
      if (moveFocus === true) main.focus();   // tell keyboard and screen-reader users the page changed
    }
    redraw = show;
    // after a press on the switch the focus stays on the button that was pressed; any other page change moves it to the page
    window.addEventListener("hashchange", function () { leaveCurrent(); var bySwitch = switching; switching = false; show(!bySwitch); });
    started = true;
    paint();
    show(false);
    refresher.refresh();
    if (document.hidden !== true) poller.start();
  }

  var api = {marketHtml: marketHtml, DESTINATIONS: DESTINATIONS, route: route, navHtml: navHtml, register: register, start: start, shouldRenderOnRegister: shouldRenderOnRegister,
    modeFrom: modeFrom, interpret: interpret, asOfText: asOfText, stopView: stopView, offerBannerHtml: offerBannerHtml,
    navCounts: navCounts, makeSharedState: makeSharedState, state: readState, stateData: stateData, forgetState: forgetState, makeHeaderCore: makeHeaderCore, makeOfferJump: makeOfferJump, moreView: moreView, effectiveOffers: effectiveOffers, setPageOffers: setPageOffers, setRepaint: setRepaint, shellView: shellView, onShellView: onShellView, makeRefresher: makeRefresher, makePoller: makePoller, makeVisibility: makeVisibility, makeStopFlow: makeStopFlow, reconcile: reconcile, makeViewState: makeViewState, STOP_HOLD_MS: STOP_HOLD_MS, makeRenderOnce: makeRenderOnce, makePainter: makePainter, makeLeaver: makeLeaver, contextFor: contextFor, contextHtml: contextHtml, setContextDay: setContextDay,
    PRACTICE_VIEWS: PRACTICE_VIEWS, account: currentAccount, addressAccount: addressAccount, accountFor: accountFor, accountHash: accountHash, carriedHash: carriedHash, applyAddress: applyAddress,
    practiceNotice: practiceNotice, practiceNoticeHtml: practiceNoticeHtml, switchView: switchView, switchKey: switchKey, makeSwitch: makeSwitch,
    makePracticeState: makePracticeState, practiceState: practiceState, practiceStateData: practiceStateData, forgetPracticeState: forgetPracticeState};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") {
    window.IDEV = window.IDEV || {};
    window.IDEV.App = api;
    if (typeof document !== "undefined") {
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
      else start();
    }
  }
})();
