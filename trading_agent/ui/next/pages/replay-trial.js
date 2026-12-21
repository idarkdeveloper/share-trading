// The Replay page, an open replay: the head with its step buttons and End, the three tiles, the race, the engine's plain summary and, once the replay has ended, the Scorecard,
// What happened next and Deals you could have followed. replay.js looks up window.IDEV.ReplayTrialView when it draws and, since this is a factory, calls create(deps) once with its own
// service, poller, loader, state read, clock and timers; the instance is {render(el, slug), leave()}. Replay is practice money on past prices; nothing here reaches a real order, an
// approval, a setting or the kill switch. It changes a replay in exactly two ways, a step and End, both through IDEV.ReplayService; every step is followed by the job poller
// (replay-jobs.js) and by nothing else. The model (replay-trial-model.js) decides every word and figure; this file draws them with the stage 1 components, escapes engine text
// everywhere, and wires:
//  - one Loader per read (the replay, the server's notices) with a sequence number, so a late or older answer never draws; a section that fails says "Could not load this. Try again." alone;
//  - a step: one press sends one request. Every step and End button goes off, and so does everything the later sections draw (they are made inert), until the step is over and the replay
//    has been read again. A refused job is never followed, a 409 is shown in the engine's words and never sent again, a request that timed out says it may still have been done;
//  - End: it asks first, with the shell's confirmation. No sends nothing. Yes reads the replay again and sends nothing if it has ended or moved on meanwhile; only then it posts End, once;
//  - a change request that has no answer when the page is left keeps the controls off when the replay is opened again, so a second step is never sent behind it;
//  - the deals summary of an ended replay is asked for once per ended replay (kept for the page's life; a failure is asked again only by its own Try again), never on a redraw;
//  - after every read the shell is told the replay day (setContextDay); leaving cancels every poll and clears it.
// Hooks for the later tasks (5 to 7): the slots rp-you, rp-order, rp-deals, rp-picks, rp-tools, rp-lookup, rp-size, rp-cost and rp-claude, filled by entries pushed onto
// window.IDEV.ReplaySections: {id, title, draw(snap, ctx) -> {state, message, body}, on(type, event, ctx)?}; absent: "Not on this page yet". The ctx of a draw is
// {slug, page, snap, ended, day, halted (all read live), busy(), alive(), redraw(id), slot(id), change({kind, body, ...}), read(fn), api}. A section holds NO service that can change a replay:
// `api` is a frozen object of reads only (lookup, news, deals, size, cost, tools, job), so a section cannot send a POST however it names or aliases a call; the one way to change a replay is
// ctx.change, and the VIEW makes that POST itself, with exactly the body given, so that one change is in flight at a time, on a replay that is open, idle and not ended, whatever the section does:
//  - ctx.change({kind, body, dialog?, day?, valid?, reread?, unknown?, onProgress?}) -> Promise: `kind` is one of order, auto-stop, tool or ask (the view's own table; an ask is the one paid call: it needs a `dialog`, its body
//    holds the stock or null and nothing else, the view builds the "Share sent" row itself, the replay is read again after Yes (nothing is sent if it ended, moved or has no key) and after the send, and it is never sent again;
//    `unknown` is the section's own words for a send whose outcome is not known; ctx.sent(kind) counts the sends of this page since it was opened; step and End are the view's own buttons), `body` the request's fields. Refused (nothing sent, {ok: false, refused: true, message}) unless this view is alive, idle, on this slug, not ended (read now)
//    and, when `day` is given, on that day. With `dialog` it asks first (No: {cancelled: true}), then reads the replay again and sends nothing if it ended, moved or cannot be read ({notSent: true}).
//    Then the view makes the POST exactly once, never again, with every step, End and later slot off, and answers {ok: true, answer} (the section's own handlers run before the replay is drawn again;
//    `reread: false` leaves it unread, for a tool, which runs as a job that holds the replay's lock),
//    {ok: false, failed: true, status, message} (the engine's words; nothing known to have changed), {ok: false, unknown: true, message} (no answer, no contact, an unreadable 2xx, or an
//    answer `valid(answer)` refuses: it may have been done; the replay is read again) or {ok: false, stale: true} (the page was left: the answer is not given to the section).
//  - ctx.read(fn) -> Promise of {ok, data} or {ok: false, status, message}, or null when the view was left or the slug or day changed meanwhile.
//  - on(type, event, ctx): the click, keydown, input and change events the view did not use itself.
// While a step, End or change is under way every later slot is made inert.
// No form element, no storage, no outside request, no clock of its own. create(deps) is for tests; the browser registers the factory.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var Sec = lib("Section", "../components/section.js"), F = lib("Format", "../components/format.js"), Card = lib("MetricCard", "../components/metric-card.js");

  var SLUG = /^[a-z0-9-]{1,40}$/;
  var TIMED_OUT = "The answer did not arrive in time; it may still have been done.";
  var NO_CONTACT = "The dashboard could not be reached, so this may have been done.";
  var NOT_UNDERSTOOD = "The dashboard's answer was not understood, so this may have been done.";
  var WAITING = "A request is still waiting for the dashboard's answer.";
  var MAIN = ["rp-head", "rp-tiles", "rp-race", "rp-summary", "rp-score", "rp-next", "rp-followed"];
  var LATER = ["rp-you", "rp-order", "rp-deals", "rp-picks", "rp-tools", "rp-lookup", "rp-size", "rp-cost", "rp-claude"];
  var FROM_SNAPSHOT = ["rp-tiles", "rp-race", "rp-summary", "rp-score", "rp-next"];
  var TITLES = {"rp-head": "Replay", "rp-tiles": "How each portfolio stands", "rp-race": "The race", "rp-score": "Scorecard", "rp-next": "What happened next", "rp-followed": "Deals you could have followed",
    "rp-you": "Your portfolio", "rp-order": "Practice order", "rp-deals": "Disclosed deals", "rp-picks": "The agent's picks", "rp-tools": "Tools as of today", "rp-lookup": "Look up a stock",
    "rp-size": "Position size", "rp-cost": "Trade cost", "rp-claude": "Ask Claude about this day"};
  var WAITING_FOR = "Wait for the current action to finish.";
  var STEPS = [["week", "+1 week"], ["month", "+1 month"], ["year", "+1 year"]];
  // the changes a section may ask for, and what the view sends for each: the service's own POST, with the body's fields (an ask is not here yet; a step and End are the view's own buttons)
  var CHANGES = {
    "order": {send: function (R, s, b) { return R.order(s, b); }},
    "auto-stop": {send: function (R, s, b) { return R.autoStop(s, b.on); }},
    "tool": {send: function (R, s, b) { return R.tool(s, b.kind, b.years); }, job: "replay_tool"},   // a job-backed change: the view follows the job and holds the page until it is over
    "ask": {send: function (R, s, b) { return R.ask(s, b.ticker); }}   // the one paid call: always confirmed, sent once, the replay read again after it, never again
  };
  var ASK_TICKER = /^[A-Z0-9&.\-]{1,20}$/;
  var ASK_WAIT = "Waiting for Claude's answer. This can take a minute or more, and nothing else can be changed until it arrives. If it has not come after two minutes the page stops waiting; Claude may still answer and the call may be charged, and nothing is sent again.";
  var JOB_KINDS = ["tool", "step"].map(function (k) { return "replay_" + k; });   // the server's running jobs that hold the page (the state does not say which replay they belong to, so any of them does)
  var TOOL_WAIT = "A tool is running for this replay. Step, End and the other controls wait until it finishes.";
  var NOTICE_EVERY = 5000;
  var RUNNING_ELSEWHERE = "A replay job is running on the dashboard (it may be for another replay): ";
  var READS = ["lookup", "news", "deals", "size", "cost", "tools", "job"];

  function esc(v) { return F.esc(F.shown(v)); }   // a figure or a name the engine should have given: nothing there reads Not available
  function plain(v) { return typeof v === "string" ? F.esc(v) : ""; }   // an optional text: nothing there renders nothing
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function section(id, o) { return Sec.html(Object.assign({id: id, title: TITLES[id], retry: true}, o)); }
  function words(e, dflt) { return isObj(e) && typeof e.message === "string" && e.message.trim() !== "" ? e.message : dflt; }
  function timedOut(e) { return isObj(e) && e.status === 0 && typeof e.message === "string" && /did not answer in time/.test(e.message); }
  // the words for a sent request whose outcome is not known (no answer, no contact, an answer that could not be read), or null for a refusal the engine gave or one made before sending
  function unknownWords(e) {
    if (!isObj(e) || typeof e.status !== "number") return null;
    if (e.status === 0 && typeof e.message === "string") return /did not answer in time/.test(e.message) ? TIMED_OUT : /Could not reach the engine/.test(e.message) ? NO_CONTACT : /answer could not be read/.test(e.message) ? NOT_UNDERSTOOD : null;
    return e.status >= 200 && e.status < 300 ? NOT_UNDERSTOOD : null;
  }
  function ended(snap) { return isObj(snap) && isObj(snap.trial) && typeof snap.trial.ended === "string" && snap.trial.ended !== ""; }
  function tone(t) { return ' data-tone="' + F.esc(t) + '"'; }

  // ---- drawing -----------------------------------------------------------------------------------------------------------------
  function table(caption, head, rows) {
    return '<div class="table-box rp-table" tabindex="0" role="region" aria-label="' + F.esc(caption) + '"><table><caption class="ov-sr">' + F.esc(caption) + "</caption><thead>" + head + "</thead><tbody>" + rows + "</tbody></table></div>";
  }
  function th(label, align, extra) { return '<th scope="col"' + (align ? ' data-align="' + align + '"' : "") + (extra || "") + ">" + (label === "" ? '<span class="ov-sr">Measure</span>' : esc(label)) + "</th>"; }
  function td(text, align, t) { return "<td" + (align ? ' data-align="' + align + '"' : "") + (t ? tone(t) : "") + ">" + (text === "" ? "" : esc(text)) + "</td>"; }

  function summaryBody(m) {
    var lines = m.lines.map(function (l) { return '<p class="rp-line-text"><b>' + esc(l.label) + ".</b> " + esc(l.text) + "</p>"; }).join("");
    var cell = function (h) { return h ? td(h.qty, "right") + td(h.value, "right") + td(h.pl, "right", h.tone) : td("-", "right", "none") + td("-", "right", "none") + td("-", "right", "none"); };
    var rows = m.table.map(function (r) { return '<tr data-symbol="' + F.esc(r.symbol) + '"><th scope="row">' + esc(r.symbol) + "</th>" + cell(r.you) + cell(r.agent) + "</tr>"; }).join("");
    var head = '<tr><th scope="col" rowspan="2">Stock</th><th scope="colgroup" colspan="3" data-align="right">You</th><th scope="colgroup" colspan="3" data-align="right">Agent</th></tr><tr>' +
      ["Qty", "Value", "P&L", "Qty", "Value", "P&L"].map(function (h) { return th(h, "right"); }).join("") + "</tr>";
    return '<p class="rp-note">as of ' + esc(m.asOf) + '</p><div class="rp-callout"><p class="rp-line-text"><b>What this means.</b></p>' + lines + (m.bottom ? '<p class="rp-line-text"><b>' + esc(m.bottom) + "</b></p>" : "") + "</div>" +
      (m.emptyText ? '<p class="rp-note">' + esc(m.emptyText) + "</p>" : '<h3 class="rp-sub">Holdings: you vs agent</h3>' + table("Holdings: you vs agent", head, rows));
  }
  function scoreBody(m) {
    var cols = m.cols, any = function (k) { return cols.some(function (c) { return c[k]; }); };
    var row = function (label, key, toneKey) { return '<tr><th scope="row">' + esc(label) + "</th>" + cols.map(function (c) { return td(c[key] === null || c[key] === undefined ? "" : c[key], "right", toneKey ? c[toneKey] : null); }).join("") + "</tr>"; };
    var stocks = function (c) { return c.only ? ["only " + c.only] : [c.best ? "best " + c.best : "", c.worst ? "worst " + c.worst : ""].filter(Boolean); };
    var rows = row("Return", "ret", "tone") + row("Final value", "final") + (any("year") ? row("A year", "year") : "") + row("Worst fall", "fall") + row("Trades", "trades") + row("Charges", "charges") +
      (any("dividends") ? row("Dividends", "dividends") : "") + '<tr><th scope="row">Best and worst stock</th>' + cols.map(function (c) { return '<td data-align="right" class="rp-stk">' + stocks(c).map(esc).join("<br>") + "</td>"; }).join("") + "</tr>" +
      '<tr><th scope="row">Stocks that made money</th>' + cols.map(function (c) { return td(c.hit || "", "right"); }).join("") + "</tr>";
    var head = "<tr>" + th("", null) + cols.map(function (c) { return th(c.who, "right"); }).join("") + "</tr>";
    var graded = m.graded.length ? '<h3 class="rp-sub">Claude\'s calls, to the end date</h3><p class="rp-note">Each call against what the stock did from that day to the end of the replay (may include hindsight).</p>' +
      table("Claude's calls, graded", "<tr>" + [["Day"], ["Call"], ["Stock"], ["What the stock did", "right"]].map(function (h) { return th(h[0], h[1]); }).join("") + "</tr>",
        m.graded.map(function (g) { return "<tr>" + td(g.date) + td(g.action) + td(g.ticker) + td(g.ret, "right", g.tone) + "</tr>"; }).join("")) : "";
    return '<p class="rp-note">' + esc(m.period) + plain(m.note) + "</p>" + table("Scorecard", head, rows) + graded;
  }

  // ---- the view ----------------------------------------------------------------------------------------------------------------
  function create(deps) {
    var Replay = deps.Replay, M = deps.Model, Base = deps.Base, Jobs = deps.Jobs, Dialog = deps.Dialog, Chart = deps.Chart, Address = deps.Address;
    var alive = false, root = null, slug = null, token = 0, snap = null, seqSnap = 0, loaders = {}, charts = {}, watcher = null, focusKey = null, lastError = null;
    var phase = "idle";   // idle | confirming (the dialog is open) | checking (End: the replay is read again) | ending (the End request is out) | stepping (the step request is out) | watching (its job) | reading (the replay is read again)
    var outstanding = null, outstandingSlug = null;   // "step" or "end" while a change request has no answer yet; kept across leave(), so a second one is never sent behind it
    var progress = "", notices = {stopped: null, running: []}, onClick = null, onScroll = null, others = {};
    var held = false, heldJobs = [], noticeTimer = null, toolWatch = null, sentCount = {};   // ...; the changes this page has sent, by kind (the view is made once for the page's life)   // a replay job the server's state shows running; the timer that reads it again; the follow of the tool this view sent
    var readApi = Object.freeze(READS.reduce(function (o, n) { o[n] = function () { var R = deps.Replay; return R[n].apply(R, arguments); }; return o; }, {}));   // the reads a section may make: late-bound, no POST
    var followedStore = {};   // slug -> {res, p, failed}: the deals summary of an ended replay, asked for once

    function busyOwn() { return phase !== "idle" || (outstanding !== null && outstandingSlug === slug); }
    function busy() { return busyOwn() || held; }
    function slot(name) { return root && typeof root.querySelector === "function" ? root.querySelector('[data-slot="' + name + '"]') : null; }
    function cue(box) {   // a table that is wider than its box says so at the edge, as the shell's tables do; it is set again when the box is scrolled
      if (!box || typeof box.setAttribute !== "function") return;
      var more = typeof box.scrollWidth === "number" && typeof box.clientWidth === "number" && typeof box.scrollLeft === "number" && box.scrollWidth - box.clientWidth - box.scrollLeft > 1;
      if (more) box.setAttribute("data-more", "right"); else if (typeof box.removeAttribute === "function") box.removeAttribute("data-more");
    }
    function put(name, html) {
      var el = slot(name);
      if (!el) return;
      el.innerHTML = html;
      var boxes = typeof el.querySelectorAll === "function" ? el.querySelectorAll(".table-box") : [];
      for (var i = 0; i < boxes.length; i++) cue(boxes[i]);
    }
    function toast(text) { if (deps.Toast && typeof deps.Toast.show === "function") deps.Toast.show(text, "warning"); }
    function say(text) {
      progress = typeof text === "string" ? text : "";
      var el = root && typeof root.querySelector === "function" ? root.querySelector("[data-progress]") : null;
      if (el) el.textContent = progress;   // text only: an engine message is never markup
    }
    function unmount(k) { if (charts[k]) { try { charts[k].destroy(); } catch (e) { /* already gone */ } delete charts[k]; } }
    function day(d) { if (typeof deps.setContextDay === "function") deps.setContextDay(d); }

    // ---- the head ------------------------------------------------------------------------------------------------------------
    function noticeLines() {
      return (notices.stopped ? '<p class="rp-line" data-line="stopped">' + esc(notices.stopped) + "</p>" : "") +
        notices.running.map(function (t) { return '<p class="rp-line" data-line="running">' + esc(RUNNING_ELSEWHERE + t) + "</p>"; }).join("");   // the state names no replay: the job may be another replay's
    }
    function homeButton() { return '<button type="button" class="ov-button" data-action="home">← All replays</button>'; }
    function drawHead() {
      var h = M.head(snap), c = M.controls(snap, {ownJob: busy(), halted: notices.stopped !== null}), off = c.step.disabled ? " disabled" : "";
      var steps = c.show ? STEPS.map(function (s) { return '<button type="button" class="ov-button rp-step" data-step="' + s[0] + '"' + off + ">" + s[1] + "</button>"; }).join("") +
        '<button type="button" class="ov-button rp-end" data-action="end"' + (c.end.disabled ? " disabled" : "") + ">End replay</button>" : "";
      var body = '<p class="rp-headline" data-day="' + F.esc(h.day || "") + '" data-ended="' + (h.ended ? "true" : "false") + '">' + esc(h.line) + "</p>" +
        '<div class="rp-actions">' + homeButton() + steps + "</div>" +
        '<p class="rp-note" data-days>' + esc(c.daysLine) + "</p>" +
        '<p class="rp-progress" data-progress role="status" aria-live="polite">' + F.esc(progress) + "</p>" + noticeLines();
      put("rp-head", section("rp-head", {title: h.title, state: "ready", retry: false, body: body}).replace("<h2 id=", '<h2 tabindex="-1" id='));
      if (focusKey && phase === "idle") {
        var el = slot("rp-head"), b = el && typeof el.querySelector === "function" ? el.querySelector(focusKey === "head" ? "h2" : focusKey === "end" ? 'button[data-action="end"]' : 'button[data-step="' + focusKey + '"]') : null;
        focusKey = null;
        if (b && typeof b.focus === "function") { try { b.focus(); } catch (e) { /* nothing to focus */ } }
      }
    }
    function drawHeadError(m) {
      var html = section("rp-head", {state: "error", message: m.message, retry: m.retry});
      put("rp-head", html.replace(/<\/section>$/, '<div class="rp-actions">' + homeButton() + "</div>" + noticeLines() + "</section>"));
    }

    // ---- the sections made from the snapshot ---------------------------------------------------------------------------------
    function drawTiles() {
      var body = '<div class="rp-tiles">' + M.tiles(snap).map(function (t) { return Card.html({label: t.label, value: t.value, sub: t.sub, tone: t.tone}); }).join("") + "</div>";
      put("rp-tiles", section("rp-tiles", {state: "ready", retry: false, body: body}));
    }
    function drawRace() {
      unmount("race");
      var m = M.race(snap);
      if (m.empty) { put("rp-race", section("rp-race", {state: "empty", message: m.empty, retry: false})); return; }
      put("rp-race", section("rp-race", {state: "ready", retry: false, body: '<p class="rp-note">' + esc(m.note) + '</p><div class="rp-chart" data-chart="race"></div>'}));
      var box = slot("rp-race") && slot("rp-race").querySelector('[data-chart="race"]');
      if (box && Chart && typeof Chart.mount === "function") charts.race = Chart.mount(box, {title: m.title, lines: m.lines});
    }
    function drawSummary() {
      var m = M.summary(snap);
      put("rp-summary", m ? section("rp-summary", {title: m.title, state: "ready", retry: false, body: summaryBody(m)}) : section("rp-summary", {title: "Summary", state: "empty", message: "The summary starts after the first step.", retry: false}));
    }
    function drawScore() {
      var m = M.scorecard(snap);
      put("rp-score", m ? section("rp-score", {state: "ready", retry: false, body: scoreBody(m)}) : "");
    }
    function drawNext() {
      unmount("next");
      var n = M.next(snap);
      if (!n) { put("rp-next", ""); return; }
      if (n.error) { put("rp-next", section("rp-next", {state: "error", message: n.error, retry: true})); return; }
      put("rp-next", section("rp-next", {state: "ready", retry: false, body: '<p class="rp-note rp-hindsight">' + esc(n.hindsight) + '</p><div class="rp-chart" data-chart="next"></div><p class="rp-note">' + esc(n.note) + "</p>"}));
      var box = slot("rp-next") && slot("rp-next").querySelector('[data-chart="next"]');
      if (box && Chart && typeof Chart.mount === "function") charts.next = Chart.mount(box, {title: "What each portfolio would be worth, in rupees", lines: n.lines, attribution: false});   // the licence's attribution once per page: on the race chart
    }
    function drawFollowed() {
      if (!ended(snap)) { put("rp-followed", ""); return; }
      var f = followedStore[slug];
      if (!f || (!f.res && !f.failed)) { put("rp-followed", section("rp-followed", {state: "loading"})); return; }
      var m = M.followed(f.res || {ok: false});
      put("rp-followed", m.state === "ready" ? section("rp-followed", {state: "ready", retry: false, body: '<div class="rp-callout"><p class="rp-line-text">' + esc(m.text) + "</p></div>" + (m.errors ? '<p class="rp-note">' + esc(m.errors) + "</p>" : "")})
        : section("rp-followed", {state: "error", message: m.message, retry: true}));
    }

    // ---- the later sections (tasks 5 to 7) -----------------------------------------------------------------------------------
    function entries() { var a = typeof deps.Sections === "function" ? deps.Sections() : null; return Array.isArray(a) ? a : []; }
    function ctxFor(mine) {
      var mySlug = slug, c = {slug: mySlug, page: mine, busy: busy, alive: function () { return alive && mine === token; }, redraw: drawLater,
        slot: function (id) { return alive && mine === token && LATER.indexOf(id) >= 0 ? slot(id) : null; },
        change: function (spec) { return change(mine, mySlug, spec); }, read: function (fn) { return readFor(mine, mySlug, fn); }, api: readApi,
        sent: function (kind) { return typeof kind === "string" && Object.prototype.hasOwnProperty.call(sentCount, kind) ? sentCount[kind] : 0; }};
      // what a section reads off its context is read when it asks, never as it was when it was drawn
      Object.defineProperty(c, "snap", {enumerable: true, get: function () { return alive && mine === token ? snap : null; }});
      Object.defineProperty(c, "ended", {enumerable: true, get: function () { return alive && mine === token ? ended(snap) : true; }});
      Object.defineProperty(c, "day", {enumerable: true, get: function () { return alive && mine === token && snap && snap.trial ? snap.trial.clock : null; }});
      Object.defineProperty(c, "halted", {enumerable: true, get: function () { return notices.stopped !== null; }});
      Object.defineProperty(c, "held", {enumerable: true, get: function () { return alive && mine === token && held; }});
      return c;
    }
    function applyBusy() {
      LATER.forEach(function (id) {
        var el = slot(id);
        if (!el || typeof el.setAttribute !== "function") return;
        if (busy()) { el.setAttribute("inert", ""); el.setAttribute("aria-busy", "true"); } else { el.removeAttribute("inert"); el.removeAttribute("aria-busy"); }
        controlsOff(el, busy());
      });
    }
    // an inert slot cannot be used, but its buttons would still LOOK usable: while the page is busy or held every control in a later section is disabled as well, and only those this function disabled are enabled again
    // when it ends (typed text stays where it is: nothing is drawn again for this)
    function controlsOff(el, on) {
      if (typeof el.querySelectorAll !== "function") return;
      var nodes = el.querySelectorAll("button, input, select, textarea");
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (on) { if (!n.disabled) { n.disabled = true; n.setAttribute("data-held-off", "1"); } }
        else if (n.getAttribute("data-held-off") === "1") { n.disabled = false; n.removeAttribute("data-held-off"); }
      }
    }
    function drawLater(id) {
      if (!snap || LATER.indexOf(id) < 0) return;
      var entry = null;
      entries().forEach(function (e) { if (isObj(e) && e.id === id && typeof e.draw === "function") entry = e; });
      var html;
      if (!entry) html = section(id, {state: "empty", message: "Not on this page yet.", retry: false});
      else {
        try {
          var r = entry.draw(snap, ctxFor(token));
          if (!isObj(r)) throw new Error("no answer");
          html = section(id, {title: typeof entry.title === "string" && entry.title !== "" ? entry.title : TITLES[id], state: r.state, message: r.message, body: r.body, retry: true});
        } catch (e) { html = section(id, {state: "error", message: "Could not show this. Try again.", retry: true}); }
      }
      put(id, html);
      applyBusy();
    }
    function drawAll() {
      drawHead(); drawTiles(); drawRace(); drawSummary(); drawScore(); drawNext(); drawFollowed();
      LATER.forEach(drawLater);
      applyBusy();
    }
    function sync() { if (snap) drawHead(); applyBusy(); }

    // ---- reading the replay --------------------------------------------------------------------------------------------------
    function loadSnap(first) {
      var s = ++seqSnap, mine = token;
      if (first) { MAIN.slice(1).concat(LATER).forEach(function (n) { put(n, ""); }); put("rp-head", section("rp-head", {state: "loading"})); put("rp-tiles", section("rp-tiles", {state: "loading"})); put("rp-race", section("rp-race", {state: "loading"})); }
      return loaders.snap.load({snap: function () { return Replay.trial(slug); }}).then(function (res) {
        if (!alive || mine !== token || res === null || s !== seqSnap) return null;
        return M.read(res.snap, slug);
      });
    }
    function loadNotice() {
      var mine = token;
      return loaders.notice.load({state: function () { return deps.State(); }}).then(function (res) {
        if (!alive || mine !== token || res === null) return;
        var was = held;
        if (!res.state || res.state.ok !== true) { notices = {stopped: null, running: []}; heldJobs = []; }   // the server's state could not be read: no line, and nothing is turned off
        else { notices = Base.notices(res.state.data, deps.now()); heldJobs = runningJobs(res.state.data); }
        held = heldJobs.length > 0;
        if (snap) drawHead(); else if (lastError) drawHeadError(lastError);
        if (snap && held !== was) heldChanged();
        watchNotice(mine);
      });
    }
    // a replay job the server shows running holds this page off (a reload in the middle of a step or a tool); the state is read again every few seconds until it is over (a read, never a send)
    function runningJobs(state) {
      return isObj(state) && Array.isArray(state.running_jobs) ? state.running_jobs.filter(function (j) { return isObj(j) && JOB_KINDS.indexOf(j.kind) >= 0 && typeof j.id === "number"; }).map(function (j) { return {id: j.id, kind: j.kind, started_at: j.started_at}; }) : [];
    }
    function heldChanged() {   // the buttons of the sections that depend on the hold come back (or go off) with it, and the deals are read once it is over
      ["rp-tools", "rp-claude", "rp-deals"].forEach(drawLater); applyBusy();
    }
    // the shared state is cached for a minute, so it cannot say when the job is over: the job itself is read, by the id the state named, and checked for its kind, its id and its start time
    // (a job number the server hands out again after a restart, or that now answers with another kind, belongs to another job and holds nothing). A failed read or an answer that is not a job keeps the hold and tries
    // again; a 404 means the server does not know the job any more.
    function stillRunning(j) {
      var p;
      try { p = Promise.resolve(Replay.job(j.id)); } catch (e) { p = Promise.reject(e); }
      return p.then(function (a) {
        if (!isObj(a)) return true;
        if (a.kind !== j.kind || a.id !== j.id || a.started_at !== j.started_at) return false;
        return a.finished_at === null || a.finished_at === undefined;
      }, function (e) { return !(isObj(e) && e.status === 404); });
    }
    function pollHeld(mine) {
      var jobs = heldJobs.slice();
      Promise.all(jobs.map(stillRunning)).then(function (flags) {
        if (!alive || mine !== token) return;
        var still = jobs.filter(function (j, i) { return flags[i]; });
        if (still.length !== jobs.length) {
          var was = held;
          heldJobs = still; held = still.length > 0;
          if (!held) notices.running = [];
          if (snap) drawHead(); else if (lastError) drawHeadError(lastError);
          if (snap && held !== was) heldChanged();
          if (!held && was && phase === "idle") {   // the hold is over: the replay is read again once, by itself (a GET): a page opened during its own job has no replay yet, and a step moved the day
            if (snap) reread(mine); else loadSnap(true).then(function (r) { if (r !== null && alive && mine === token) accept(r); });
          }
        }
        watchNotice(mine);
      });
    }
    function stopNotice() { if (noticeTimer !== null) { if (typeof deps.clearTimeout === "function") deps.clearTimeout(noticeTimer); noticeTimer = null; } }
    function watchNotice(mine) {
      stopNotice();
      if (!held || !alive || mine !== token || typeof deps.setTimeout !== "function") return;
      noticeTimer = deps.setTimeout(function () { noticeTimer = null; if (alive && mine === token && held) pollHeld(mine); }, NOTICE_EVERY);
    }
    function accept(r) {   // the first read, or a retry: what is read is what is drawn
      if (r === null) return;
      if (r.state === "ready") { lastError = null; show(r.snap); return; }
      snap = null; lastError = r; day(null);
      MAIN.slice(1).concat(LATER).forEach(function (n) { put(n, ""); });
      drawHeadError(r);
    }
    function show(next) {
      snap = next;
      day(snap.trial.clock);
      drawAll();
      ensureFollowed();
    }
    // a read that follows a step, or a failed change request: the page keeps what it shows if the read fails, and says so
    function reread(mine) {
      phase = "reading"; sync();
      return loadSnap(false).then(function (r) {
        if (r === null || !alive || mine !== token) return;
        phase = "idle";
        if (r.state === "ready") { show(r.snap); return; }
        say((progress ? progress + " " : "") + "The replay could not be read again: " + r.message);
        sync();
      });
    }

    // ---- Deals you could have followed: once per ended replay ----------------------------------------------------------------
    function ensureFollowed() {
      if (!ended(snap)) return;
      var f = followedStore[slug] || (followedStore[slug] = {res: null, p: null, failed: false});
      if (f.res || f.p || f.failed) { drawFollowed(); return; }
      var s = slug, L = deps.Loader.create();
      f.p = L.load({r: function () { return Replay.dealsSummary(s); }}).then(function (res) {
        f.p = null;
        var r = res ? res.r : null;
        if (r && r.ok === true && M.followed(r).state === "ready") { f.res = r; f.failed = false; } else f.failed = true;
        if (alive && slug === s && snap && ended(snap)) drawFollowed();
      });
      drawFollowed();
    }
    function retryFollowed() {
      var f = followedStore[slug];
      if (!alive || !snap || !ended(snap) || !f || !f.failed || f.p) return;
      f.failed = false; f.res = null;
      ensureFollowed();
    }

    // ---- a step ------------------------------------------------------------------------------------------------------------------
    function late(mine) {   // a change request answered after the page was left: nothing it says is drawn; if the replay is open again its controls come back after a fresh read
      outstanding = null;
      if (alive && mine !== token) { progress = ""; phase = "idle"; notices.running = []; held = false; heldJobs = []; stopNotice(); sync(); loadSnap(false).then(function (r) { if (r !== null && alive) accept(r); }); }
    }
    function postFailed(e, mine) {
      outstanding = null;
      if (!alive || mine !== token) { late(mine); return; }
      var unknown = unknownWords(e), text = unknown || words(e, "The request did not go through.");
      say(text); toast(text);
      if (unknown) reread(mine); else { phase = "idle"; sync(); }
    }
    function press(by) {
      if (!alive || !snap || busy() || ended(snap)) return;
      var mine = token, p;
      phase = "stepping"; outstanding = "step"; outstandingSlug = slug; focusKey = by; notices.running = []; say("Starting the step…"); sync();
      try { p = Promise.resolve(Replay.step(slug, by)); } catch (e) { p = Promise.reject(e); }
      p.then(function (job) {
        outstanding = null;
        if (!alive || mine !== token) { late(mine); return; }
        var refused = isObj(job) && job.ok === false;
        phase = "watching";
        var w = Jobs.watch({job: job, kind: "replay_step", read: function (id) { return Replay.job(id); }, setTimeout: deps.setTimeout, clearTimeout: deps.clearTimeout, onProgress: say});
        watcher = w;
        w.done.then(function (end) {
          if (!alive || watcher !== w || mine !== token) return;
          watcher = null;
          var text = isObj(end) && typeof end.message === "string" && end.message.trim() !== "" ? end.message : (isObj(end) && end.ok === true ? "The step finished." : "The step did not go through.");
          say(text);
          if (!(isObj(end) && end.ok === true)) toast(text);
          if (refused) { phase = "idle"; sync(); return; }   // a refusal changed nothing
          reread(mine);
        });
      }, function (e) { postFailed(e, mine); });
    }

    // ---- End ---------------------------------------------------------------------------------------------------------------------
    function dialogOptions(s) {
      var h = M.head(s), t = s.trial, rows = [{label: "Replay", value: h.title}, {label: "Replay date", value: F.day(t.clock) || F.NA}, {label: "Started", value: F.day(t.start) || F.NA}];
      return {title: "End this replay?", body: "It becomes read-only for good: no more steps, orders or questions. The Scorecard and What happened next are shown, using prices after the replay date.", rows: rows, confirmLabel: "End replay"};
    }
    function pressEnd() {
      if (!alive || !snap || busy() || ended(snap)) return;
      var mine = token, shown = snap, p;
      phase = "confirming"; notices.running = []; sync();   // (the dialog remembers the focused control when it opens; the head is drawn again, so focus is put back by hand)
      try { p = Promise.resolve(Dialog.open(dialogOptions(shown))); } catch (e) { p = Promise.resolve(false); }
      p.then(function (yes) {
        if (!alive || mine !== token) return;   // left, or opened again: a Yes meant for the page that was left sends nothing
        if (yes !== true) { phase = "idle"; focusKey = "end"; sync(); return; }
        phase = "checking"; sync();
        loadSnap(false).then(function (r) {
          if (r === null || !alive || mine !== token) return;
          if (r.state !== "ready") { phase = "idle"; say(r.message); sync(); return; }   // it could not be read: nothing is sent
          var now = r.snap;
          if (ended(now) || now.trial.clock !== shown.trial.clock) {
            phase = "idle";
            say(ended(now) ? "This replay has already ended, so nothing was sent." : "This replay moved to " + (F.day(now.trial.clock) || F.NA) + " while you were deciding, so nothing was sent. Press End replay again if you still want to.");
            focusKey = "head"; show(now);
            return;
          }
          postEnd(mine);
        });
      }, function () { if (alive && mine === token) { phase = "idle"; sync(); } });
    }
    function postEnd(mine) {
      var p;
      phase = "ending"; outstanding = "end"; outstandingSlug = slug; say("Ending the replay…"); sync();
      try { p = Promise.resolve(Replay.end(slug)); } catch (e) { p = Promise.reject(e); }
      p.then(function (data) {
        outstanding = null;
        if (!alive || mine !== token) { late(mine); return; }
        var r = M.read({ok: true, data: data}, slug);
        if (r.state === "ready" && ended(r.snap)) { phase = "idle"; say(""); focusKey = "head"; show(r.snap); return; }
        say("The replay was ended, but the dashboard's answer was not what was expected."); reread(mine);
      }, function (e) {
        outstanding = null;
        if (!alive || mine !== token) { late(mine); return; }
        var text = unknownWords(e) || words(e, "The replay could not be ended.");
        say(text); toast(text); reread(mine);
      });
    }

    // ---- a change a later section asks for -------------------------------------------------------------------------------------------
    var STALE = {ok: false, stale: true};
    function refused(text) { return {ok: false, refused: true, message: text}; }
    // the body a section hands over is copied and frozen on entry: what is confirmed and what is sent is this copy, whatever the section does with its own object afterwards
    function frozenCopy(b) {
      var c;
      try { c = JSON.parse(JSON.stringify(b)); } catch (e) { return null; }
      if (!isObj(c)) return null;
      (function freeze(o) { if (o !== null && typeof o === "object") { Object.keys(o).forEach(function (k) { freeze(o[k]); }); Object.freeze(o); } })(c);
      return c;
    }
    // the confirmation's key row is the view's words for the frozen body, so a section cannot show one thing and send another (the section's own row of that label is replaced)
    var KEY_ROWS = {"ask": function (b) { return {label: "Share sent", value: b.ticker === null ? "none" : b.ticker}; },
      "order": function (b) { var verb = b.side === "sell" ? "SELL" : "BUY"; return {label: "Order", value: b.qty !== undefined ? verb + " " + F.number(b.qty) + " × " + b.symbol : verb + " " + F.inr(b.notional) + " of " + b.symbol}; }};
    function withKeyRow(kind, body, dialog) {
      var d = Object.assign({}, dialog);
      if (!Object.prototype.hasOwnProperty.call(KEY_ROWS, kind)) return d;
      var row = KEY_ROWS[kind](body), rows = Array.isArray(dialog.rows) ? dialog.rows.slice() : [], at = -1;
      rows.forEach(function (r, i) { if (isObj(r) && r.label === row.label) { if (at < 0) at = i; } });
      rows = rows.filter(function (r) { return !(isObj(r) && r.label === row.label); });
      rows.splice(at < 0 ? rows.length : at, 0, row);
      d.rows = rows;
      return d;
    }
    function change(mine, mySlug, spec) {
      spec = isObj(spec) ? spec : {};
      if (!alive || mine !== token || mySlug !== slug || !snap) return Promise.resolve(STALE);
      var kind = spec.kind;
      if (typeof kind !== "string" || !Object.prototype.hasOwnProperty.call(CHANGES, kind)) return Promise.resolve(refused("That is not a change a section may ask for."));
      if (!isObj(spec.body)) return Promise.resolve(refused("There is nothing to send."));
      if (spec.reread === false && !CHANGES[kind].job) return Promise.resolve(refused("That change is read again after it is sent."));
      var body = frozenCopy(spec.body);
      if (body === null) return Promise.resolve(refused("There is nothing to send."));
      if (kind === "ask") {   // an ask carries one stock or none and nothing else, and is never sent without its confirmation
        var t = Object.prototype.hasOwnProperty.call(body, "ticker") ? body.ticker : undefined;
        if (Object.keys(body).length !== 1 || !(t === null || (typeof t === "string" && ASK_TICKER.test(t) && t.charAt(0) !== "."))) return Promise.resolve(refused("An ask carries one stock or none, and nothing else."));
        if (!isObj(spec.dialog)) return Promise.resolve(refused("Ask Claude is always confirmed first; nothing was sent."));
      }
      spec = Object.assign({}, spec, {body: body, dialog: isObj(spec.dialog) ? withKeyRow(kind, body, spec.dialog) : spec.dialog});   // from here on the view's own copy and the view's own key row
      if (busy()) return Promise.resolve(refused(WAITING_FOR));
      if (ended(snap)) return Promise.resolve(refused("This replay has ended; it is read-only."));
      if (spec.day !== undefined && spec.day !== null && spec.day !== snap.trial.clock) return Promise.resolve(refused("This replay moved to " + (F.day(snap.trial.clock) || F.NA) + "; nothing was sent."));
      var shown = snap, p;
      if (!isObj(spec.dialog)) return new Promise(function (resolve) { transmit(mine, mySlug, kind, spec, resolve); });
      phase = "confirming"; notices.running = []; sync();
      try { p = Promise.resolve(Dialog.open(spec.dialog)); } catch (e) { p = Promise.resolve(false); }
      return new Promise(function (resolve) {
        p.then(function (yes) {
          if (!alive || mine !== token) { resolve(STALE); return; }   // left, or opened again: a Yes meant for the page that was left sends nothing
          if (yes !== true) { phase = "idle"; sync(); resolve({ok: false, cancelled: true}); return; }
          phase = "checking"; sync();
          loadSnap(false).then(function (r) {
            if (!alive || mine !== token) { resolve(STALE); return; }
            if (r === null) { phase = "idle"; sync(); resolve({ok: false, notSent: true, message: "The replay could not be read again, so nothing was sent."}); return; }
            if (r.state !== "ready") { phase = "idle"; say(r.message); sync(); resolve({ok: false, notSent: true, message: r.message}); return; }
            var now = r.snap;
            if (ended(now) || now.trial.clock !== shown.trial.clock || (spec.day && now.trial.clock !== spec.day)) {
              var text = ended(now) ? "This replay has already ended, so nothing was sent." : "This replay moved to " + (F.day(now.trial.clock) || F.NA) + " while you were deciding, so nothing was sent.";
              phase = "idle"; say(text); show(now); resolve({ok: false, notSent: true, message: text}); return;
            }
            if (kind === "ask" && now.claude_ready !== true) {   // the key is gone: the engine would refuse, so nothing is asked
              var nokey = "Claude is not ready (the dashboard has no Anthropic key), so nothing was sent.";
              phase = "idle"; say(nokey); show(now); resolve({ok: false, notSent: true, message: nokey}); return;
            }
            transmit(mine, mySlug, kind, spec, resolve);
          });
        }, function () { if (alive && mine === token) { phase = "idle"; sync(); } resolve(STALE); });
      });
    }
    function transmit(mine, mySlug, kind, spec, resolve) {   // the one send, made by the view itself: never again, whatever the answer is
      var p, own = typeof spec.unknown === "string" && spec.unknown.trim() !== "" ? spec.unknown : null;   // the section's words for a send whose outcome is not known
      phase = "changing"; outstanding = kind; outstandingSlug = slug;
      if (kind === "ask") say(ASK_WAIT);
      sentCount[kind] = (sentCount[kind] || 0) + 1;   // counted as it is sent, not as it is answered: a send with no answer was still a send
      sync();
      try { p = Promise.resolve(CHANGES[kind].send(deps.Replay, mySlug, spec.body)); } catch (e) { p = Promise.reject(e); }
      p.then(function (answer) {
        outstanding = null;
        if (!alive || mine !== token) { resolve(STALE); late(mine); return; }
        var good = true;
        if (typeof spec.valid === "function") { try { good = spec.valid(answer) === true; } catch (e) { good = false; } }
        if (!good) { say(own || NOT_UNDERSTOOD); resolve({ok: false, unknown: true, message: own || NOT_UNDERSTOOD}); reread(mine); return; }
        if (kind === "ask") say("");
        if (spec.reread === false && CHANGES[kind].job) { holdJob(mine, CHANGES[kind].job, answer, spec, resolve); return; }
        resolve({ok: true, answer: answer, body: spec.body});   // (the frozen body: what was sent, for the section's words) the section's handlers run before the replay is drawn again
        reread(mine);
      }, function (e) {
        outstanding = null;
        if (!alive || mine !== token) { resolve(STALE); late(mine); return; }
        var unknown = unknownWords(e) && (own || unknownWords(e)), status = isObj(e) && typeof e.status === "number" ? e.status : 0;
        if (unknown) { say(unknown); resolve({ok: false, unknown: true, status: status, message: unknown}); reread(mine); return; }
        var text = words(e, "The request did not go through.");
        phase = "idle"; say(text); sync();
        resolve({ok: false, failed: true, status: status, message: text});
      });
    }
    // a job-backed change (a tool): the job holds the replay's lock, so the view follows it with the one poller and keeps everything off until it has finished; then the section gets the job's last answer. A refused
    // job (ok false, a finish time) is never followed and holds nothing. Nothing is sent. If the page is left the poll is cancelled and the section hears nothing.
    function holdJob(mine, kind, job, spec, resolve) {
      var live = isObj(job) && job.kind === kind && job.ok !== false && !job.finished_at;
      if (!live) { phase = "idle"; sync(); resolve({ok: true, answer: job}); return; }
      phase = "watching"; say(TOOL_WAIT); sync();
      var w = Jobs.watch({job: job, kind: kind, read: function (id) { return Replay.job(id); }, setTimeout: deps.setTimeout, clearTimeout: deps.clearTimeout,
        onProgress: function (t) { if (alive && mine === token && typeof spec.onProgress === "function") { try { spec.onProgress(t); } catch (e) { /* the section's own failure */ } } }});
      toolWatch = w;
      w.done.then(function (end) {
        if (!alive || toolWatch !== w || mine !== token) return;
        toolWatch = null; phase = "idle"; say(""); sync();
        resolve({ok: true, answer: end});
      });
    }
    function readFor(mine, mySlug, fn) {
      if (!alive || mine !== token || mySlug !== slug || !snap || snap.trial.clock === undefined) return Promise.resolve(null);
      var day0 = snap.trial.clock, p;
      var current = function () { return alive && mine === token && mySlug === slug && snap && snap.trial.clock === day0; };
      try { p = Promise.resolve(fn()); } catch (e) { p = Promise.reject(e); }
      return p.then(function (data) { return current() ? {ok: true, data: data} : null; },
        function (e) { return current() ? {ok: false, status: isObj(e) && typeof e.status === "number" ? e.status : 0, message: words(e, "Could not load this.")} : null; });
    }

    // ---- events ------------------------------------------------------------------------------------------------------------------
    function forward(type, e) {   // what the view did not use, for the later sections; a section's own failure never stops the others
      if (!alive) return;
      entries().forEach(function (en) { if (isObj(en) && typeof en.on === "function") { try { en.on(type, e, ctxFor(token)); } catch (x) { /* that section's own failure */ } } });
    }
    function retryFor(id) {
      if (!alive) return;
      if (id === "rp-head") { if (busyOwn()) return; lastError = null; loadNotice(); loadSnap(true).then(accept); return; }
      if (id === "rp-followed") { retryFollowed(); return; }
      if (FROM_SNAPSHOT.indexOf(id) >= 0) { if (!snap || busy()) return; reread(token); return; }
      if (LATER.indexOf(id) >= 0) drawLater(id);
    }
    function wire(el) {
      onClick = function (e) {
        var t = e && e.target && typeof e.target.closest === "function" ? e.target : null;
        if (!t) return;
        var retry = t.closest("button[data-retry]");
        if (retry) { retryFor(retry.getAttribute("data-retry")); return; }
        var step = t.closest("button[data-step]");
        if (step) { if (step.disabled !== true) press(step.getAttribute("data-step")); return; }
        var end = t.closest('button[data-action="end"]');
        if (end) { if (end.disabled !== true) pressEnd(); return; }
        var home = t.closest('button[data-action="home"]');
        if (home) { if (deps.win && deps.win.location) deps.win.location.hash = Address.build("replay", {}); return; }
        forward("click", e);
      };
      el.addEventListener("click", onClick);
      onScroll = function (e) { var b = e && e.target && typeof e.target.closest === "function" ? e.target.closest(".table-box") : null; if (b) cue(b); };
      el.addEventListener("scroll", onScroll, true);
      ["keydown", "input", "change"].forEach(function (type) { var f = function (e) { forward(type, e); }; others[type] = f; el.addEventListener(type, f); });
    }

    function teardown() {
      var was = alive, asking = phase === "confirming";
      alive = false; token += 1; phase = "idle"; progress = ""; focusKey = null;
      Object.keys(loaders).forEach(function (k) { loaders[k].cancel(); });
      if (watcher) { watcher.cancel(); watcher = null; }
      if (toolWatch) { toolWatch.cancel(); toolWatch = null; }
      stopNotice(); held = false; heldJobs = [];
      if (asking && Dialog && typeof Dialog.cancelOpen === "function") { try { Dialog.cancelOpen(); } catch (e) { /* the dialog's own failure never stops leaving */ } }
      Object.keys(charts).forEach(unmount);
      if (root && onClick) root.removeEventListener("click", onClick);
      if (root) Object.keys(others).forEach(function (t) { root.removeEventListener(t, others[t]); });
      if (root && onScroll) root.removeEventListener("scroll", onScroll, true);
      root = onClick = onScroll = null; others = {};
      if (was) day(null);
    }
    function render(el, want) {
      teardown();
      alive = true; root = el; slug = typeof want === "string" && SLUG.test(want) ? want : null; snap = null; lastError = null; seqSnap = 0; notices = {stopped: null, running: []};
      progress = outstanding !== null && outstandingSlug === slug ? WAITING : "";
      loaders = {snap: deps.Loader.create(), notice: deps.Loader.create()};
      el.innerHTML = '<div class="rp-page rp-trial">' + MAIN.concat(LATER).map(function (n) { return '<div data-slot="' + n + '"></div>'; }).join("") + "</div>";
      wire(el);
      day(null);   // no replay day until the replay has been read
      if (slug === null) { accept({state: "error", message: "That replay name is not one the dashboard may call.", retry: false, home: true}); return Promise.resolve(); }
      return Promise.all([loadNotice(), loadSnap(true).then(accept)]).then(function () {});
    }

    return {render: render, leave: teardown};
  }

  var api = {create: create, TIMED_OUT: TIMED_OUT, WAITING: WAITING};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") {
    window.IDEV = window.IDEV || {};
    var I = window.IDEV;
    I.ReplaySections = Array.isArray(I.ReplaySections) ? I.ReplaySections : [];   // the later tasks push {id, title, draw(snap, ctx)} here
    // a factory: replay.js passes its own service, poller, loader, state read, clock, timers, address and toast; the rest is the shell's own
    I.ReplayTrialView = {create: function (d) {
      return create(Object.assign({Model: I.ReplayTrialModel, Base: I.ReplayModel, Dialog: I.ConfirmationDialog, Chart: I.ChartPanel, Sections: function () { return I.ReplaySections; }}, d));
    }};
  }
})();
