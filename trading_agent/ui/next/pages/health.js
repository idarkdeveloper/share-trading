// The System health page (stage 9, part B): what the engine says about itself, read-only. It asks for exactly four things through the Health service (the health report, the freshness, the
// pre-market check and the approvals book), each a GET, and for the shared state read the shell already makes (the stop and the day brake). Nothing on it can send, place, offer, release or
// change anything. Rules this file keeps:
//  - the engine's own words and counts: the model (health-model.js) picks and words them, health-view.js prints them (every engine text escaped); this file only reads, keeps and draws;
//  - one read at a time for each of the five reads, through one Loader each and a generation number: an answer that lands after the page was left, or after a newer read of the same thing, draws
//    nothing; two reads of the same thing are never out at once;
//  - while the tab is visible, everything is read again every 60 seconds (the shell's own poller); never while the tab is hidden; coming back to a hidden tab reads once and goes on; leaving the
//    page stops everything, and coming back to it reads once;
//  - a read that failed is shown on its own section with the reason and one "Try again" button that reads again what failed there; the section keeps the last good answer with the time it was read;
//    a failed read is never read again by the page: not by the 60-second tick, not on coming back to the tab. Only "Try again" and "Refresh" read it;
//  - the live region (outside every section, so a redraw never clears it) speaks only when "Needs you" changes, when a read newly fails, and when the person pressed Refresh or Try again;
//  - the page keeps no state of its own beyond what is on screen: nothing is stored, the shell's Stop is not touched, and the only thing written to the address is the tab (#health?tab=settings);
//  - the second tab is the Settings page (settings.js): when the address says tab=settings, or the Settings tab is pressed, this page reads nothing and draws the Settings page in the tab's body; the page
//    here only finds it and hands over the body. It never names the settings sends.
// create(deps) is for tests; the browser registers one instance as "health". The page code below never touches the browser itself: it is handed 'deps', a small frozen object that browserDeps
// (the registration block at the start, the only code here that reaches the browser's own objects) builds. Each part of deps, and why it is there:
//   Health, Model, Loader        the service (four reads), the model, and the shell's Loader
//   readState(opts)              the shell's shared read of the engine's state (the stop, the day brake): '{maxAgeMs}' shares a recent one, '{fresh: true}' always reads
//   activeElement()              the element holding focus (given back after a redraw)               hidden()   whether the tab is hidden
//   onVisibility(fn)             one listener on the tab being hidden or shown, returning the function that takes it off
//   onShellView(fn)              a listener for the shell's header view changes (a stop, a new reading), returning its off function
//   makePoller(opts), makeVisibility(opts)   the shell's own helpers, timers included              now()   the clock
//   makeSettings()               makes the Settings page ({render(el), leave()}), or null when that script did not load (nothing else of the Settings page is handed to this page)
//   hash()                       the address as it is now                 setAddress(page, params)   writes the address without a page change (only the tab is ever written)
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's own objects: it finds the scripts this file uses, builds deps, and registers the page.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function browserDeps(w, d, parts) {
    var App = parts.App;
    function onTarget(target, type, fn) { target.addEventListener(type, fn, false); return function () { target.removeEventListener(type, fn, false); }; }
    return Object.freeze({
      Health: parts.Health, Model: parts.Model, Loader: parts.Loader,
      makeSettings: function () { var S = parts.Settings; return S && typeof S.make === "function" ? S.make() : null; },   // the only thing this page is handed of the Settings page
      now: function () { return Date.now(); },
      hash: function () { var u = String(d.URL), at = u.indexOf("#"); return at < 0 ? "" : u.slice(at); },
      setAddress: function (page, params) { return parts.Address.replace(page, params, w.history); },
      hidden: function () { return d.hidden === true; },
      activeElement: function () { return d.activeElement; },
      onVisibility: function (fn) { return onTarget(d, "visibilitychange", fn); },
      readState: function (opts) { return App.stateData(opts); },
      onShellView: function (fn) { return App.onShellView(fn); },
      makePoller: function (o) { return App.makePoller({tick: o.tick, every: o.every, setInterval: function (f, ms) { return w.setInterval(f, ms); }, clearInterval: function (h) { w.clearInterval(h); }}); },
      makeVisibility: function (o) { return App.makeVisibility(o); }
    });
  }
  var NEEDED = ["App", "HealthService", "HealthModel", "HealthView", "Loader", "Section"];
  function register(create) {
    if (typeof window === "undefined" || !window.IDEV || !NEEDED.every(function (n) { return !!window.IDEV[n]; })) return;
    window.IDEV.App.register("health", create(browserDeps(window, document, {Health: window.IDEV.HealthService, Model: window.IDEV.HealthModel, Loader: window.IDEV.Loader, App: window.IDEV.App,
      Settings: window.IDEV.SettingsPage, Address: window.IDEV.Address})));
  }
  function publish(api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.HealthPage = api; } }
  //#endregion registration
  var View = link("HealthView", "./health-view.js");
  var F = link("Format", "../components/format.js"), Sec = link("Section", "../components/section.js"), Addr = link("Address", "../state/address.js");

  var NAMES = ["hl-summary", "hl-watch", "hl-canary", "hl-sources", "hl-groww", "hl-note"];
  var TITLES = {"hl-summary": "What needs you", "hl-watch": "Watch service", "hl-canary": "Pre-market check", "hl-sources": "Data sources", "hl-groww": "Groww logins", "hl-note": "About these readings"};
  // what each section is drawn from, and which of those it cannot be drawn without ("primary": any one of them)
  var NEEDS = {"hl-summary": ["health", "freshness", "approvals", "state"], "hl-watch": ["freshness", "health"], "hl-canary": ["integration", "health"], "hl-sources": ["health"], "hl-groww": ["health"], "hl-note": ["health"]};
  var PRIMARY = {"hl-summary": ["health", "freshness", "approvals", "state"], "hl-watch": ["freshness", "health"], "hl-canary": ["integration"], "hl-sources": ["health"], "hl-groww": ["health"], "hl-note": ["health"]};
  var EPS = ["health", "freshness", "integration", "approvals", "state"];
  var WHAT = {health: "the health report", freshness: "the watch service's freshness", integration: "the pre-market check", approvals: "the approvals book", state: "the stop and the day brake"};
  var POLL_MS = 60000;
  var STATE_SHARE_MS = 60000;   // a tick takes the shell's own recent read of the state instead of asking again
  var MARK_KEYS = ["data-retry", "data-action", "data-fold"];

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

  function create(deps) {
    var Health = deps.Health, Model = deps.Model;
    var alive = false, root = null, poller = null, vis = null, lastHtml = {}, listeners = [], offShell = null, lastNeeds = null, lastSaid = "", eps = {}, outstanding = [], folds = {ok: false, off: false};
    var outer = null, tab = "health", settingsPage = null, outerOff = [];

    function now() { return deps.now(); }
    function say(message) { var live = root ? root.querySelector('[data-role="live"]') : null; if (live && message !== lastSaid) { lastSaid = message; live.textContent = message; } }
    function slot(name) { return root ? root.querySelector('[data-slot="' + name + '"]') : null; }
    function blank() { var o = {}; EPS.forEach(function (n) { o[n] = {name: n, data: null, okAt: null, failure: null, reading: false, tried: false, gen: 0, loader: deps.Loader.create()}; }); return o; }
    function ep(name) { return eps[name]; }
    function dataOf(name) { return ep(name).data; }
    function when(ms) { return F.ist(ms, now()); }

    // ---- drawing --------------------------------------------------------------------------------------------------------------------------------------------------------
    function put(name, html) {
      var el = slot(name);
      if (!el || lastHtml[name] === html) return;
      lastHtml[name] = html;
      var active = deps.activeElement(), mark = null;
      if (active && typeof el.contains === "function" && el.contains(active) && typeof active.getAttribute === "function") {
        for (var i = 0; i < MARK_KEYS.length && mark === null; i++) { var v = active.getAttribute(MARK_KEYS[i]); if (v !== null) mark = {attr: MARK_KEYS[i], value: v}; }
        if (mark === null && active.tagName === "H2") mark = {attr: "h2", value: null};
      }
      keepFolds(el, true);   // (what the person opened is noted before the redraw and given back after it: a poll never shuts or opens a fold)
      el.innerHTML = html;
      keepFolds(el, false);
      if (mark !== null) {
        var again = mark.attr === "h2" ? el.querySelector("h2") : findBy(el, mark.attr, mark.value);   // (found by comparing, never by building a selector from engine text)
        if (!again) again = el.querySelector("h2");
        if (again && again.disabled === true) again = el.querySelector("h2");
        if (again && typeof again.focus === "function") again.focus();
      }
    }
    function keepFolds(el, note) {
      var all = el.querySelectorAll("details");
      for (var i = 0; i < all.length; i++) {
        var key = all[i].getAttribute("data-fold-group");
        if (key !== "ok" && key !== "off") continue;   // (only the two folds the view makes)
        if (note) { if (key === "ok") folds.ok = all[i].hasAttribute("open"); else folds.off = all[i].hasAttribute("open"); }
        else if ((key === "ok" ? folds.ok : folds.off) === true) all[i].setAttribute("open", "");
      }
    }
    function findBy(el, attr, value) {
      var all = el.querySelectorAll("[" + attr + "]");
      for (var i = 0; i < all.length; i++) if (all[i].getAttribute(attr) === value) return all[i];
      return null;
    }
    function section(id, state, body, message, retry) {
      return Sec.html({id: id, title: TITLES[id], state: state, body: body, message: message, retry: retry === true}).replace("<h2 id=", '<h2 tabindex="-1" id=');   // the heading takes focus when the button that had it is gone
    }

    function failuresFor(id) {
      return NEEDS[id].filter(function (n) { return ep(n).failure !== null; }).map(function (n) {
        var e = ep(n), f = e.failure;
        return {what: WHAT[n], reason: f.message, failedAt: when(f.at), shownFrom: e.okAt === null ? null : when(e.okAt), shownAge: e.okAt === null ? "" : View.ageWords(now() - e.okAt)};
      });
    }
    // what the model is told of a read: its answer; null when it failed and nothing was ever read (a read that failed is not "no stop" and "no notes"); never undefined here, because the summary is
    // drawn only once each of its reads has finished once
    function judged(name) { return ep(name).data; }
    // the reads that failed AFTER a good one (all five): the time of the last good answer and its age (the summary keeps that answer, marks it, and is never clear for it)
    function staleOf() {
      function mark(name) { var e = ep(name); return e.failure !== null && e.okAt !== null ? {since: when(e.okAt), age: View.ageWords(now() - e.okAt)} : undefined; }
      return {health: mark("health"), freshness: mark("freshness"), state: mark("state"), approvals: mark("approvals"), integration: mark("integration")};
    }
    function settled(name) { var e = ep(name); return e.data !== null || e.failure !== null; }
    function hasPrimary(id) { return id === "hl-summary" ? NEEDS[id].every(settled) : PRIMARY[id].some(function (n) { return ep(n).data !== null; }); }
    function waiting(id) { return NEEDS[id].some(function (n) { return ep(n).reading; }); }

    function bodyOf(id) {
      var h = dataOf("health"), f = dataOf("freshness"), t = now();
      switch (id) {
        case "hl-summary": return View.summaryHtml({sum: Model.summary(h, f, judged("state"), judged("approvals"), settled("integration") ? judged("integration") : undefined, staleOf()), banners: Model.banners(judged("state"), judged("approvals"), h, t),
          approvalsOff: Model.approvalsOff(dataOf("approvals")) ? Model.OFF_LINE : null, asOf: h !== null ? Model.asOf(h, t) : null});
        case "hl-watch": return View.watchHtml(Model.watch(h, f, t));
        case "hl-canary": return View.canaryHtml(Model.canary(dataOf("integration"), h, t));
        case "hl-sources": return View.sourcesHtml(Model.sources(h, t));
        case "hl-groww": return View.growwHtml(Model.groww(h, t));
        default: return View.noteHtml(Model.note(h));
      }
    }
    function sectionHtml(id) {
      var fails = failuresFor(id);
      if (id === "hl-note" && (!hasPrimary(id) || bodyOf(id) === "")) return "";   // the engine's note is the footer of the health report: no note, or no report yet, says nothing
      if (hasPrimary(id)) return section(id, "ready", bodyOf(id) + View.noticeHtml(id, fails));
      if (waiting(id)) return section(id, "loading");
      if (fails.length) return section(id, "error", "", "Could not load this. " + fails.map(function (x) { return x.reason; }).filter(function (r, i, all) { return all.indexOf(r) === i; }).join(" · "), true);
      return section(id, "empty", "", "Not read yet. It is read when this tab is shown.");
    }
    function toolbar() {
      var ok = EPS.map(function (n) { return ep(n).okAt; }).filter(function (x) { return x !== null; });
      var last = ok.length ? Math.max.apply(null, ok) : null;
      return '<div class="hl-toolbar"><button type="button" class="hl-btn" data-action="refresh">Refresh</button>' + (last !== null ? '<span class="hl-readat" data-role="readat">Last read ' + F.esc(when(last)) + "</span>" : "") + "</div>";
    }
    function draw() {
      if (!alive) return;
      put("hl-toolbar", toolbar());
      NAMES.forEach(function (id) { put(id, sectionHtml(id)); });
    }

    // ---- the reads -----------------------------------------------------------------------------------------------------------------------------------------------------
    // A request that is out cannot be taken back when the page is left, so one that is still out when the page is opened again is joined, never repeated: there is never more than one
    // request for each of the four reads outstanding, however the page is left and opened.
    function once(name, ask) {
      var out = outstanding.filter(function (x) { return x.name === name; })[0];
      if (out) return out.promise;
      var entry = {name: name, promise: null}, drop = function () { outstanding = outstanding.filter(function (x) { return x !== entry; }); };
      entry.promise = Promise.resolve().then(ask);
      entry.promise.then(drop, drop);
      outstanding.push(entry);
      return entry.promise;
    }
    function call(name, fresh) {
      switch (name) {
        case "health": return once(name, function () { return Health.health(); });
        case "freshness": return once(name, function () { return Health.freshness(); });
        case "integration": return once(name, function () { return Health.integration(); });
        case "approvals": return once(name, function () { return Health.approvals(); });
        default: return deps.readState(fresh ? {fresh: true} : {maxAgeMs: STATE_SHARE_MS});
      }
    }
    function needsOf(d) { return isObj(d) && typeof d.needs_you === "number" && isFinite(d.needs_you) && d.needs_you >= 0 && Math.floor(d.needs_you) === d.needs_you ? d.needs_you : null; }
    function taken(name, r) {
      var e = ep(name);
      if (r.ok === true && isObj(r.data)) {
        e.data = r.data; e.okAt = now(); e.failure = null;
        if (name === "health") {
          var n = needsOf(r.data);
          if (n !== lastNeeds) { lastNeeds = n; say(n === null ? "Needs you: Not available." : "Needs you: " + F.number(n) + "."); }
        }
        return true;
      }
      var was = e.failure !== null;
      if (name === "approvals" && r.status === 403) { e.data = {on: false}; e.okAt = now(); e.failure = null; return true; }   // the practice page has no approvals: the engine says so, which is not an error
      e.failure = {message: r.ok === true ? "The engine's answer could not be read." : (typeof r.message === "string" && r.message !== "" ? r.message : "Could not load this."), at: now()};
      if (!was) say("Could not read " + WHAT[name] + ": " + e.failure.message + " Use Try again.");
      return false;
    }
    // one read of one thing. Never while another read of the same thing is out, never after the page was left. 'fresh': a press asked for it, so the shared state is read afresh.
    function startRead(name, fresh) {
      var e = alive ? ep(name) : null;
      if (e === null || e.reading) return null;
      var g = ++e.gen;
      e.reading = true; e.tried = true;
      return e.loader.load({r: function () { return call(name, fresh); }}).then(function (res) {
        if (!alive || res === null || g !== e.gen) return false;   // the page was left, or a newer read of this thing is the one that counts
        e.reading = false;
        var ok = taken(name, res.r);
        draw();
        return ok;
      });
    }
    // every read that has not failed (a failed one waits for the person); 'press': the person asked, so failed ones are read too
    function readAll(press) {
      return Promise.all(EPS.filter(function (n) { return press === true || ep(n).failure === null; }).map(function (n) { return startRead(n, press === true); }).filter(function (p) { return p !== null; }));
    }
    function tick() { if (alive && deps.hidden() !== true) readAll(false); }
    function pressed(names) {
      var started = names.map(function (n) { return startRead(n, true); }).filter(function (p) { return p !== null; });
      draw();
      return Promise.all(started).then(function (oks) {
        if (!alive || !oks.length) return;
        say(oks.every(function (x) { return x === true; }) ? "Updated at " + when(now()) + "." : "Some of it could not be read. Use Try again.");
      });
    }

    function onClick(e) {
      if (outer === null || !e || !e.target || typeof e.target.closest !== "function") return;
      var b = e.target.closest("button");
      if (b === null) return;
      var pick = b.getAttribute("data-tab");
      if (pick !== null) { if (pick === "health" || pick === "settings") show(pick, true); return; }
      if (!alive) return;
      var retry = b.getAttribute("data-retry");
      if (retry !== null) {
        if (typeof retry === "string" && NAMES.indexOf(retry) >= 0) pressed(NEEDS[retry].filter(function (n) { return ep(n).failure !== null; }));
        return;
      }
      if (b.getAttribute("data-action") === "refresh") pressed(EPS);
    }

    // ---- life of the page ----------------------------------------------------------------------------------------------------------------------------------------
    function teardown() {
      alive = false;
      EPS.forEach(function (n) { var e = eps[n]; if (e) { e.gen++; e.loader.cancel(); e.reading = false; } });
      if (poller) { poller.stop(); poller = null; }
      vis = null;
      listeners.forEach(function (off) { off(); });
      listeners = [];
      if (offShell) { offShell(); offShell = null; }
      root = null;
    }
    function renderHealth(el) {
      teardown();
      alive = true; root = el; lastHtml = {}; lastNeeds = null; lastSaid = ""; eps = blank(); folds = {ok: false, off: false};
      el.innerHTML = '<div class="hl-page"><div data-slot="hl-toolbar"></div>' + NAMES.map(function (n) { return '<div data-slot="' + n + '"></div>'; }).join("") +
        '<p class="ov-sr" data-role="live" role="status" aria-live="polite"></p></div>';
      poller = deps.makePoller({tick: tick, every: POLL_MS});
      vis = deps.makeVisibility({hidden: deps.hidden, refresh: function () { readAll(false); }, start: function () { if (poller) poller.start(); }, stop: function () { if (poller) poller.stop(); }});
      listeners.push(deps.onVisibility(vis.onVisibility));
      // the shell paints its header after each of its own reads and after a stop: the stop and the day brake are taken again from the shell's read (no new request while that read is recent)
      offShell = deps.onShellView(function () { if (alive && deps.hidden() !== true && ep("state").failure === null && ep("state").tried) startRead("state", false); });
      if (deps.hidden() === true) { draw(); return Promise.resolve(); }   // a hidden tab reads nothing: the first read is made when it is shown
      poller.start();
      var first = readAll(false);   // (the reads are out before the first drawing, so every section starts as "loading")
      draw();
      return first.then(function () {});
    }


    // ---- the two tabs: System health (this page) and Settings (its own page, handed the tab's body) ----------------------------------------------------------------------
    function tabButtons(active) {
      function one(id, label) { return '<button type="button" role="tab" class="hl-tab" data-tab="' + id + '" aria-selected="' + (active === id ? "true" : "false") + '">' + label + "</button>"; }
      return one("health", "System health") + one("settings", "Settings");
    }
    function leaveTab() {
      teardown();
      if (settingsPage !== null) { settingsPage.leave(); settingsPage = null; }
    }
    // draws the tab 'next' in the body; 'write' says the person chose it (the address is then updated: only the tab is ever written)
    function show(next, write) {
      leaveTab();
      tab = next;
      var body = outer.querySelector('[data-role="tab-body"]');
      outer.querySelectorAll("[data-tab]").forEach(function (b) { b.setAttribute("aria-selected", b.getAttribute("data-tab") === next ? "true" : "false"); });
      if (write === true) deps.setAddress("health", next === "settings" ? {tab: "settings"} : {});
      if (next === "health") return renderHealth(body);
      settingsPage = typeof deps.makeSettings === "function" ? deps.makeSettings() : null;
      if (!settingsPage) { settingsPage = null; body.textContent = "Settings could not be loaded."; return Promise.resolve(); }
      return settingsPage.render(body);
    }
    function render(el) {
      leave();
      outer = el;
      var want = typeof deps.hash === "function" && Addr.parse(deps.hash()).params.tab === "settings" ? "settings" : "health";
      el.innerHTML = '<div class="hl-tabs" role="tablist" aria-label="System health and Settings">' + tabButtons(want) + '</div><div class="hl-tab-body" role="tabpanel" data-role="tab-body"></div>';
      el.addEventListener("click", onClick, false);
      outerOff.push(function () { el.removeEventListener("click", onClick, false); });
      return show(want, false);
    }
    function leave() {
      leaveTab();
      outerOff.forEach(function (off) { off(); });
      outerOff = [];
      outer = null;
    }

    return {render: render, leave: leave};
  }

  var api = {create: create, browserDeps: browserDeps, SECTIONS: NAMES, READS: EPS};
  publish(api);
  register(create);
})();
