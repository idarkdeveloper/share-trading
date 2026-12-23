// The Replay page, home: the list of replays and New replay, and the hand-over to an open replay (the trial view, a later task). Replay is practice money on past prices;
// nothing on this page can reach a real order, an approval, a setting or the kill switch. It starts one thing, a replay, through IDEV.ReplayService.start, and follows that
// start with the job poller (replay-jobs.js), which never follows a refused job. The model (replay-model.js) decides every word and figure; this file draws them with the
// stage 1 components, escapes engine text everywhere, and wires:
//  - one Loader per section (the list, the form, the server's notices) and a sequence number per read, so a late or older answer never draws and one failing section
//    never marks another; a failed section says "Could not load this. Try again." with its own retry;
//  - Start: the form's fields are checked by the model first (a bad field sends nothing), then exactly one start is sent. A second press, or Enter, while a start is in flight sends nothing,
//    and nothing is ever sent again by the page: a refusal, a failure and a 409 are shown in the server's own words, and the fields stay as typed. A request that timed out says so and the list
//    is read again. A finished start sets the address to #replay?r=<name> (replaced, no new history entry) and the page hands over;
//  - the address: `r` is an open replay (its name must follow the engine's rule, else it is ignored); Open sets the address by the hash, so Back returns to the list;
//  - the server's halt does not turn anything off: Replay keeps working while trading is stopped, and a line says so; a replay job already running is named.
// The hand-over: deps.TrialView = {render(el, slug), leave()}; without it the page says plainly that an open replay is not on this page yet. No form element, no storage, no outside request.
// create(deps) is for tests; the browser registers one instance as "replay".
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var Sec = lib("Section", "../components/section.js"), F = lib("Format", "../components/format.js");

  var SLUG = /^[a-z0-9-]{1,40}$/;
  var LEAD = "Replay is practice only: past prices and practice money. Nothing here reaches Groww, a real order, an approval or a setting.";
  var LOOK = " Look for it in the list before starting another.";
  var TIMED_OUT = "The answer did not arrive in time; it may still have been done." + LOOK;
  var NO_CONTACT = "The dashboard could not be reached, so the replay may have started." + LOOK;
  var NOT_UNDERSTOOD = "The dashboard's answer was not understood, so the replay may have started." + LOOK;
  var TITLES = {"rp-list": "Your replays", "rp-new": "New replay", "rp-trial": "Replay"};
  var DIVIDENDS = [["reinvest", "Reinvest (prices include dividends)"], ["cash", "Take as cash"]];

  function esc(v) { return F.esc(F.shown(v)); }
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function section(id, o) { return Sec.html(Object.assign({id: id, title: TITLES[id], retry: true}, o)).replace("<h2 id=", '<h2 tabindex="-1" id='); }

  // ---- drawing -----------------------------------------------------------------------------------------------------------------
  function listBody(m) {
    var head = [["Replay"], ["Started"], ["Replay date"], ["You", "right"], ["Agent", "right"], ["Nifty", "right"], ["Open"]];
    var rows = m.rows.map(function (r) {
      var pill = r.ended ? '<span class="rp-pill" title="Ended ' + F.esc(r.endedOn) + '">ended</span>' : "";
      var ret = function (text, tone) { return '<td data-align="right" data-tone="' + F.esc(tone) + '">' + esc(text) + "</td>"; };
      return '<tr data-slug="' + F.esc(r.slug) + '"><td class="rp-name"><b>' + esc(r.name) + "</b>" + pill + '<div class="rp-sub">' + esc(r.universe) + '</div></td><td class="rp-day">' + esc(r.start) + '</td><td class="rp-day">' + esc(r.clock) + "</td>" +
        ret(r.you, r.youTone) + ret(r.agent, r.agentTone) + ret(r.nifty, r.niftyTone) +
        '<td><button type="button" class="ov-button rp-open" data-open="' + F.esc(r.slug) + '" aria-label="Open ' + F.esc(r.name) + '">Open</button></td></tr>';
    }).join("");
    return '<p class="rp-note">Each return is the replay\'s own, since its start date, as the engine works it out.</p><div class="table-box rp-table" tabindex="0" role="region" aria-label="Your replays"><table><caption class="ov-sr">Your replays</caption><thead><tr>' +
      head.map(function (h) { return '<th scope="col"' + (h[1] ? ' data-align="' + h[1] + '"' : "") + ">" + esc(h[0]) + "</th>"; }).join("") + "</tr></thead><tbody>" + rows + "</tbody></table></div>";
  }

  function field(id, label, control) { return '<div class="rp-field"><label for="rp-n-' + id + '">' + esc(label) + "</label>" + control + "</div>"; }
  function formBody(f, busy) {
    var L = f.limits, d = f.defaults;
    var universe = '<select id="rp-n-universe" data-field="universe">' + f.universes.map(function (u) { return '<option value="' + F.esc(u) + '"' + (u === d.universe ? " selected" : "") + ">" + esc(u) + "</option>"; }).join("") + "</select>";
    var dividends = '<select id="rp-n-dividends" data-field="dividends">' + DIVIDENDS.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === d.dividends ? " selected" : "") + ">" + esc(x[1]) + "</option>"; }).join("") + "</select>";
    return '<div class="rp-form" role="group" aria-label="New replay">' +
      field("name", "Name", '<input id="rp-n-name" data-field="name" type="text" maxlength="' + L.nameMax + '" placeholder="e.g. March 2021 run" autocomplete="off">') +
      field("start", "Start date", '<input id="rp-n-start" data-field="start" type="date" min="' + F.esc(f.earliest) + '" max="' + F.esc(f.lastStart) + '">') +
      field("cash", "Practice money (₹)", '<input id="rp-n-cash" data-field="cash" type="number" min="' + L.cashMin + '" step="1000" value="' + d.cash + '">') +
      field("universe", "Agent picks from", universe) +
      field("top", "Agent holds (stocks)", '<input id="rp-n-top" data-field="top" type="number" min="' + L.topMin + '" max="' + L.topMax + '" step="1" value="' + d.top + '">') +
      field("dividends", "Dividends", dividends) + "</div>" +
      '<div class="rp-actions"><button type="button" class="ov-button" data-action="start"' + (busy ? " disabled" : "") + '>Start replay</button><span class="rp-status" data-status role="status" aria-live="polite"></span></div>' +
      '<p class="rp-note">' + esc(f.note) + "</p>";
  }

  // ---- the page ----------------------------------------------------------------------------------------------------------------
  function create(deps) {
    var Replay = deps.Replay, Model = deps.Model, Jobs = deps.Jobs, Address = deps.Address;
    var alive = false, root = null, onClick = null, onKey = null, trial = null, token = 0;
    var loaders = {}, seq = {}, formGood = null, watcher = null;
    var phase = "idle";   // a start in flight: "posting" (the request is out) or "watching" (its job is being followed); kept across leave() while a request is out, so a second start is never sent

    function slot(name) { return root && typeof root.querySelector === "function" ? root.querySelector('[data-slot="' + name + '"]') : null; }
    function put(name, html) { var el = slot(name); if (el) el.innerHTML = html; }
    function addr() { var h = deps.win && deps.win.location ? deps.win.location.hash : ""; return Address.parse(typeof h === "string" ? h : "").params; }
    function toast(text) { if (deps.Toast && typeof deps.Toast.show === "function") deps.Toast.show(text, "warning"); }
    function statusEl() { return root && typeof root.querySelector === "function" ? root.querySelector("[data-status]") : null; }
    function startBtn() { return root && typeof root.querySelector === "function" ? root.querySelector('button[data-action="start"]') : null; }
    function say(text) { var el = statusEl(); if (el) el.textContent = text; }   // text only: an engine message is never markup
    function busy(on) { var b = startBtn(); if (b) b.disabled = on === true; }
    function value(name) { var el = root && typeof root.querySelector === "function" ? root.querySelector('[data-field="' + name + '"]') : null; return el && typeof el.value === "string" ? el.value : ""; }

    // The open replay's view is looked up when the page draws, not once at load: deps.TrialView, else IDEV.ReplayTrialView. Either is {render(el, slug), leave()}, or a factory
    // {create(deps)} that is given this page's own service, poller, loader, state read, clock, timers, address and toast, and is made once for the page's life.
    var made = null;
    function trialView() {
      var tv = deps.TrialView || (typeof window !== "undefined" && window.IDEV ? window.IDEV.ReplayTrialView : null);
      if (!tv) return null;
      if (typeof tv.render === "function") return tv;
      if (typeof tv.create !== "function") return null;
      if (!made || made.from !== tv) {
        var inst = tv.create({Replay: Replay, Jobs: Jobs, Loader: deps.Loader, State: deps.State, now: deps.now, setTimeout: deps.setTimeout, clearTimeout: deps.clearTimeout,
          setContextDay: deps.setContextDay, Address: Address, Toast: deps.Toast, win: deps.win, history: deps.history});
        made = {from: tv, inst: inst};
      }
      return made.inst;
    }

    // ---- the sections ----------------------------------------------------------------------------------------------------------
    function load(name, parts, draw, first) {
      var s = seq[name] = (seq[name] || 0) + 1;
      if (first) draw(null);
      return loaders[name].load(parts).then(function (res) { if (!alive || res === null || seq[name] !== s) return; draw(res); });
    }
    function drawList(res) {
      if (res === null) { put("rp-list", section("rp-list", {state: "loading"})); return; }
      var m = Model.list(res.trials);
      put("rp-list", m.state === "ready" ? section("rp-list", {state: "ready", body: listBody(m)}) : section("rp-list", {state: m.state, message: m.message}));
    }
    function drawForm(res) {
      if (res === null) { put("rp-new", section("rp-new", {state: "loading"})); return; }
      var f = Model.newForm(res.meta);
      formGood = f.state === "ready" ? f : null;
      put("rp-new", f.state === "ready" ? section("rp-new", {state: "ready", body: formBody(f, phase !== "idle")}) : section("rp-new", {state: "error", message: f.message}));
    }
    function drawNotice(res) {
      if (res === null || !res.state || res.state.ok !== true) { put("rp-notice", ""); return; }   // the server's state could not be read: no line, and nothing is turned off
      var n = Model.notices(res.state.data, deps.now()), out = "";
      if (n.stopped) out += '<p class="rp-line" data-line="stopped">' + esc(n.stopped) + "</p>";
      n.running.forEach(function (t) { out += '<p class="rp-line" data-line="running">' + esc(t) + "</p>"; });
      put("rp-notice", out);
    }
    function loadList(first) { return load("list", {trials: function () { return Replay.trials(); }}, drawList, first); }
    function loadForm(first) { return load("form", {meta: function () { return Replay.meta(); }}, drawForm, first); }
    function loadNotice() { return load("notice", {state: function () { return deps.State(); }}, drawNotice, false); }

    // ---- Start -------------------------------------------------------------------------------------------------------------------
    function ended(end) {
      var res = isObj(end) && isObj(end.result) ? end.result : null;
      if (isObj(end) && end.ok === true && end.kind === "replay_create" && res && typeof res.slug === "string" && SLUG.test(res.slug)) {
        Address.replace("replay", {r: res.slug}, deps.history);
        render(root);
        return;
      }
      var text = isObj(end) && end.ok === true ? "The replay started, but the dashboard did not say its name; look for it in the list." : isObj(end) && typeof end.message === "string" && end.message.trim() !== "" ? end.message : "The replay did not start.";
      say(text); toast(text);
      if (isObj(end) && (end.message === Jobs.LOST || end.message === Jobs.AWAY || end.ok === true)) loadList(false);   // the outcome is not known: look again
    }
    function failed(e) {
      var text = isObj(e) && typeof e.message === "string" && e.message.trim() !== "" ? e.message : "The start did not go through.";
      // the request was sent: no answer, no contact, or an answer that could not be read (status 2xx) means the outcome is not known; nothing is sent again, and the list is read
      var status = isObj(e) && typeof e.status === "number" ? e.status : -1;
      var unknown = status === 0 || (status >= 200 && status < 300);
      if (unknown) text = status === 0 ? (/did not answer in time/.test(text) ? TIMED_OUT : NO_CONTACT) : NOT_UNDERSTOOD;
      say(text); toast(text);
      if (unknown) loadList(false);
    }
    // one guard for the button and for Enter: nothing is sent while a start is out or the control is off
    function pressStart() {
      var b = startBtn();
      if (b && b.disabled === true) return;
      startReplay();
    }
    function startReplay() {
      if (!root) return;
      if (phase !== "idle") { say("A replay is already being started."); return; }
      if (!formGood) { say("The form is not ready yet."); return; }
      var r = Model.createBody({name: value("name"), start: value("start"), cash: value("cash"), universe: value("universe"), top: value("top"), dividends: value("dividends")}, formGood);
      if (!r.ok) { say(r.message); return; }
      phase = "posting"; busy(true); say("Starting…");
      var mine = token, p;
      try { p = Promise.resolve(Replay.start(r.body)); } catch (e) { p = Promise.reject(e); }
      p.then(function (job) {
        if (!alive || mine !== token) { phase = "idle"; if (alive && !trial) { busy(false); loadList(false); } return; }   // the page was left: the replay is being made on the server, and nothing here follows it; if it is open again its control comes back
        if (!isObj(job) || typeof job.kind !== "string") { phase = "idle"; busy(false); failed({status: 200, message: "x"}); return; }   // a 2xx answer that is not a job: the outcome is not known
        phase = "watching";
        var w = Jobs.watch({job: job, kind: "replay_create", read: function (id) { return Replay.job(id); }, setTimeout: deps.setTimeout, clearTimeout: deps.clearTimeout, onProgress: say});
        watcher = w;
        w.done.then(function (end) {
          if (!alive || watcher !== w) return;
          watcher = null; phase = "idle"; busy(false);
          ended(end);
        });
      }, function (e) {
        phase = "idle";
        if (alive && mine !== token) { if (!trial) { busy(false); loadList(false); } return; }
        if (!alive || mine !== token) return;
        busy(false);
        failed(e);
      });
    }

    // ---- events ------------------------------------------------------------------------------------------------------------------
    function wire(el) {
      onClick = function (e) {
        var t = e && e.target && typeof e.target.closest === "function" ? e.target : null;
        if (!t) return;
        var retry = t.closest("button[data-retry]");
        if (retry) {
          var id = retry.getAttribute("data-retry");
          if (id === "rp-list") loadList(true); else if (id === "rp-new") loadForm(true);
          return;
        }
        var open = t.closest("button[data-open]");
        if (open) {
          var slug = open.getAttribute("data-open");
          if (typeof slug === "string" && SLUG.test(slug) && deps.win && deps.win.location) deps.win.location.hash = Address.build("replay", {r: slug});
          return;
        }
        var go = t.closest('button[data-action="start"]');
        if (go) { pressStart(); return; }
        var home = t.closest('button[data-action="home"]');
        if (home && deps.win && deps.win.location) deps.win.location.hash = Address.build("replay", {});
      };
      onKey = function (e) {
        var t = e && e.target && typeof e.target.closest === "function" ? e.target : null;
        if (!t || e.key !== "Enter") return;
        var f = t.closest("[data-field]");
        if (f && f.tagName === "INPUT") { if (typeof e.preventDefault === "function") e.preventDefault(); pressStart(); }   // Enter in a box presses Start
      };
      el.addEventListener("click", onClick);
      el.addEventListener("keydown", onKey);
    }

    function teardown() {
      var was = alive;
      alive = false; token += 1;
      Object.keys(loaders).forEach(function (k) { loaders[k].cancel(); });
      if (watcher) { watcher.cancel(); watcher = null; if (phase === "watching") phase = "idle"; }
      if (trial) { var t = trial; trial = null; if (typeof t.leave === "function") { try { t.leave(); } catch (e) { /* the hand-over's own failure never stops leaving */ } } }
      if (root && onClick) root.removeEventListener("click", onClick);
      if (root && onKey) root.removeEventListener("keydown", onKey);
      root = onClick = onKey = null;
      return was;
    }

    function render(el) {
      teardown();
      alive = true; root = el; seq = {}; formGood = null;
      var want = addr().r;
      if (typeof want === "string" && SLUG.test(want)) {
        var tv = trialView();
        if (tv) { trial = tv; return Promise.resolve(tv.render(el, want)); }
        el.innerHTML = '<div class="rp-page">' + section("rp-trial", {state: "ready", retry: false, body: '<p class="rp-note">Not on this page yet: an open replay is shown on the current dashboard.</p><div class="rp-actions"><button type="button" class="ov-button" data-action="home">All replays</button></div>'}) + "</div>";
        wire(el);
        return Promise.resolve();
      }
      ["list", "form", "notice"].forEach(function (k) { loaders[k] = deps.Loader.create(); });
      el.innerHTML = '<div class="rp-page"><p class="rp-lead">' + F.esc(LEAD) + '</p><div class="rp-notice" data-slot="rp-notice"></div><div data-slot="rp-list"></div><div data-slot="rp-new"></div></div>';
      wire(el);
      if (typeof deps.setContextDay === "function") deps.setContextDay(null);   // no replay is open: the header's Replay badge carries no day
      return Promise.all([loadList(true), loadForm(true), loadNotice()]);
    }

    return {render: render, leave: teardown};
  }

  var api = {create: create, LEAD: LEAD};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") {
    window.IDEV = window.IDEV || {};
    window.IDEV.ReplayPage = api;
    var I = window.IDEV;
    if (I.App && I.ReplayService && I.Loader && I.ReplayModel && I.ReplayJobs && I.Address) {
      var service = I.ReplayService;
      delete I.ReplayService;   // the page holds the one reference and hands it to its view only: no other script on the page can reach a POST by name
      I.App.register("replay", create({Replay: service, Loader: I.Loader, Model: I.ReplayModel, Jobs: I.ReplayJobs, Address: I.Address, Toast: I.Toast, 
        State: function () { return I.App.stateData({maxAgeMs: 60000}); }, setContextDay: function (d) { I.App.setContextDay(d); },
        history: window.history, doc: document, win: window, now: function () { return Date.now(); },
        setTimeout: function (f, ms) { return window.setTimeout(f, ms); }, clearTimeout: function (h) { window.clearTimeout(h); }}));
    }
  }
})();
