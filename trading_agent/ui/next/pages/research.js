// The AI research page, part 1: the agent's recommendations with their own reasons, the track record of those calls, and the recent runs. A slot for
// the stock look-up (rs-lookup) is left empty for the next task. This page only reads: a recommendation is Claude's view, not an order, so nothing here
// places, offers or dismisses anything, and no request here is anything but a GET. The model (research-model.js) decides every word and figure; this file
// draws them with the stage 1 and 5 components, escapes engine text and wires the three actions: a retry per section, Refresh on the track record and the
// fold of quiet runs.
//  - one Loader per section and a sequence number per load, so a late or older answer never draws, and one failing section never marks another;
//  - the engine's state and approvals are asked once per cycle and shared by the two sections that read them; the scorecard (which reads price history and
//    can take seconds) is asked once on render and again only when Refresh is pressed or its retry is used;
//  - the state is read again every 60 seconds while the page is shown and the tab is visible; the last-visit marker is only read, never written.
// create(deps) is for tests; the browser registers one instance as "research".
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var Table = lib("DataTable", "../components/data-table.js");
  var Sec = lib("Section", "../components/section.js"), Card = lib("AnalysisCard", "../components/analysis-card.js"), Badge = lib("StatusBadge", "../components/status-badge.js");
  var F = lib("Format", "../components/format.js");

  var EVERY_MS = 60000;
  var TITLES = {"rs-recs": "Recommendations", "rs-track": "Track record", "rs-runs": "Recent runs"};
  var NAMES = ["rs-recs", "rs-track", "rs-runs"];
  var TONES = ["profit", "loss", "warning", "flat", "none"];
  var VERDICT_MARK = {Passed: "✓", Failed: "✕", Incomplete: "…", "Not evaluated": "–"};   // a mark as well as a colour

  function tone(t) { return TONES.indexOf(t) >= 0 ? t : "none"; }
  function esc(v) { return F.esc(F.shown(v)); }
  function section(id, o) { return Sec.html(Object.assign({id: id, title: TITLES[id], retry: true}, o)).replace("<h2 id=", '<h2 tabindex="-1" id='); }   // the heading takes focus after a retry

  // ---- drawing -----------------------------------------------------------------------------------------------------------------
  function sourcesHtml(list) {
    if (!list.length) return '<p class="rs-note">No sources recorded for this note.</p>';
    var shown = list.map(function (s) { return '<li data-kind="' + (s.kind === "deal" ? "deal" : s.kind === "prompt" ? "prompt" : "more") + '">' + esc(s.text) + "</li>"; }).join("");
    return '<ul class="rs-sources">' + shown + '</ul><p class="rs-note">Inputs to research, not recommendations.</p>';
  }

  function cardHtml(c) {
    var more = '<dl class="rs-more"><div><dt>Why</dt><dd class="rs-why">' + (c.why ? esc(c.why) : F.NA) + "</dd></div>" +
      (c.size ? "<div><dt>Size</dt><dd>" + esc(c.size) + "</dd></div>" : "") +
      '<div><dt>Sources</dt><dd class="rs-src">' + sourcesHtml(c.sources) + "</dd></div></dl>";
    return '<div class="rs-card" data-new="' + (c.isNew ? "true" : "false") + '"><div class="rs-card-head">' + (c.isNew ? Badge.html("info", "New since your last visit") : "") +
      '<span class="rs-made">Made ' + esc(c.made) + "</span></div>" +
      Card.html({symbol: c.symbol, call: c.call, reason: c.reason, confidence: c.confidence, filters: null, permission: c.permission, order: c.order}) + more + "</div>";
  }

  function recsBody(m) {
    var list = m.cards.length ? '<div class="rs-cards">' + m.cards.map(cardHtml).join("") + "</div>" : '<p class="rs-note">' + esc(m.note) + "</p>";
    var gone = m.dismissed.length ? '<details class="rs-fold" data-fold="dismissed"><summary>Dismissed (' + m.dismissed.length + ')</summary><p class="rs-note">' + esc(m.dismissedNote) +
      '</p><div class="rs-cards">' + m.dismissed.map(cardHtml).join("") + "</div></details>" : "";
    return '<p class="rs-lead">A recommendation is Claude\'s view, not an order. Nothing on this page places an order.</p>' + list + gone;
  }

  function box(label, head, body) {
    return '<div class="table-box rs-table" tabindex="0" role="region" aria-label="' + esc(label) + '"><table><caption class="ov-sr">' + esc(label) + "</caption><thead><tr>" +
      head.map(function (h) { return '<th scope="col"' + (h[1] ? ' data-align="' + h[1] + '"' : "") + ">" + esc(h[0]) + "</th>"; }).join("") + "</tr></thead><tbody>" + body + "</tbody></table></div>";
  }

  function trackBody(m) {
    var table = m.table.length ? box("Track record by call", [["Call"], ["After"], ["N", "right"], ["Mean vs index", "right"], ["Right", "right"], ["Expectancy", "right"]],
      m.table.map(function (r) {
        return "<tr><td>" + esc(r.call) + "</td><td>" + esc(r.after) + '</td><td data-align="right">' + esc(r.n) + '</td><td data-align="right" data-tone="' + tone(r.mean.tone) + '">' + esc(r.mean.text) +
          '</td><td data-align="right">' + esc(r.right) + '</td><td data-align="right">' + esc(r.expectancy) + "</td></tr>";
      }).join("")) : '<p class="rs-note">' + esc(m.tableNote) + "</p>";
    var labels = m.calls.length ? m.calls[0].horizons.map(function (h) { return h.label; }) : [];
    var calls = box("Each call", [["Symbol"], ["Call"], ["Made"], ["Reason"]].concat(labels.map(function (l) { return [l + " vs index", "right"]; })).concat([["Verdict"]]),
      m.calls.map(function (r) {
        return '<tr><td class="rs-sym">' + esc(r.symbol) + (r.dismissed ? ' <span class="rs-tag">Dismissed</span>' : "") + "</td><td>" + esc(r.call) + "</td><td>" + esc(r.made) + '</td><td class="rs-reason">' + esc(r.headline) + "</td>" +
          r.horizons.map(function (h) { return '<td data-align="right" data-tone="' + tone(h.tone) + '">' + esc(h.text) + "</td>"; }).join("") +
          '<td class="rs-verdict" data-tone="' + tone(r.verdict.tone) + '" data-verdict="' + esc(r.verdict.word) + '"><span aria-hidden="true">' + (VERDICT_MARK[r.verdict.word] || "") + "</span> " + esc(r.verdict.text) + "</td></tr>";
      }).join(""));
    return '<p class="rs-headline">' + esc(m.headline) + "</p>" + table + '<h3 class="rs-sub">Each call</h3>' + calls +
      m.notes.map(function (n) { return '<p class="rs-note">' + esc(n) + "</p>"; }).join("");
  }

  function runHtml(r) {
    return '<div class="rs-run"><span class="rs-when">' + esc(r.when) + '</span><span class="rs-what"><b>' + esc(r.found) + "</b> · " + esc(r.what) + '</span><span class="rs-cost">' + (r.cost ? esc(r.cost) : "") + "</span></div>";
  }

  function runsBody(m, open) {
    return '<div class="rs-runs">' + m.rows.map(function (x, n) {
      if (x.type === "run") return runHtml(x);
      var isOpen = open[x.key] === true, id = "rs-group-" + n;
      return '<div class="rs-group"><button type="button" class="rs-fold-btn" data-fold-key="' + esc(x.key) + '" aria-expanded="' + (isOpen ? "true" : "false") + '" aria-controls="' + id + '">' +
        '<span class="rs-when">' + esc(x.to) + '</span><span class="rs-what"><b>nothing new</b>, ' + x.count + " checks (" + esc(x.from) + " to " + esc(x.to) + ')</span><span class="rs-chev" aria-hidden="true">' + (isOpen ? "▲" : "▼") + "</span></button>" +
        '<div class="rs-sub-runs" id="' + id + '"' + (isOpen ? "" : " hidden") + ">" + x.runs.map(runHtml).join("") + "</div></div>";
    }).join("") + "</div>";
  }

  // ---- the page ----------------------------------------------------------------------------------------------------------------
  function create(deps) {
    var Market = deps.Market, Research = deps.Research, Model = deps.Model, LV = deps.LastVisit;
    var alive = false, root = null, onClick = null, onVisible = null, onScroll = null, timer = null, gen = 0, seq = 0, focusId = null;
    var loaders = {}, stamp = {}, lastHtml = {}, lastRaw = {}, open = {}, busy = false, readAt = null;

    function slot(name) { return root ? root.querySelector('[data-slot="' + name + '"]') : null; }
    function put(name, html) { var el = slot(name); if (!el || lastHtml[name] === html) return; lastHtml[name] = html; el.innerHTML = html; }
    function now() { return deps.now(); }
    function focusHeading(id) {
      var el = slot(id), h = el ? el.querySelector("h2") : null;
      if (h && typeof h.focus === "function") h.focus();
    }

    // The track record's own bar: Refresh (off while a request is open) and when the scorecard was read. It sits inside the section whatever its state.
    function trackBar() {
      return '<div class="rs-actions"><button type="button" class="ov-button" data-action="refresh-track"' + (busy ? " disabled" : "") + ">" + (busy ? "Refreshing…" : "Refresh") + "</button>" +
        '<span class="rs-note">' + (busy ? "Reading the price history…" : readAt === null ? "" : "Read at " + esc(F.ist(readAt, now())) + ".") + "</span></div>";
    }
    function withBar(html) { return html.replace(/<\/section>$/, trackBar() + "</section>"); }

    // a table wider than its box says so at its right edge (data-more="right"), as the other pages' tables do
    function cue() {
      var el = slot("rs-track"), boxes = el && typeof el.querySelectorAll === "function" ? el.querySelectorAll(".table-box") : [];
      for (var i = 0; i < boxes.length; i++) {
        var b = boxes[i];
        if (typeof b.setAttribute !== "function") continue;
        if (Table.moreToRight(b)) b.setAttribute("data-more", "right"); else if (typeof b.removeAttribute === "function") b.removeAttribute("data-more");
      }
    }

    function paint(name, res) {
      if (!alive) return;
      lastRaw[name] = res;
      var m, html;
      if (name === "rs-recs") {
        m = Model.recommendations({state: res.state, approvals: res.approvals}, LV.read(), now());
        html = m.state === "error" ? section(name, {state: "error", message: m.message}) : m.state === "empty" ? section(name, {state: "empty", message: m.message})
          : section(name, {state: "ready", body: recsBody(m), freshness: m.freshness});
      } else if (name === "rs-track") {
        m = Model.track({scorecard: res.scorecard}, now());
        html = withBar(m.state === "error" ? section(name, {state: "error", message: m.message}) : m.state === "empty" ? section(name, {state: "empty", message: m.message})
          : section(name, {state: "ready", body: trackBody(m)}));
      } else {
        m = Model.runs({state: res.state}, now());
        html = m.state === "error" ? section(name, {state: "error", message: m.message}) : m.state === "empty" ? section(name, {state: "empty", message: m.message})
          : section(name, {state: "ready", body: runsBody(m, open)});
      }
      put(name, html);
      if (name === "rs-track") cue();
      if (focusId === name) { focusHeading(name); focusId = null; }
    }

    function showLoading(name) { put(name, name === "rs-track" ? withBar(section(name, {state: "loading"})) : section(name, {state: "loading"})); }

    // One section's load. `routes` holds the route functions to use (a shared set per cycle, so the state is asked once for both sections that read it).
    var KEYS = {"rs-recs": ["state", "approvals"], "rs-runs": ["state"]};
    function load(name, routes) {
      var s = ++seq; stamp[name] = s;
      var parts = {};
      KEYS[name].forEach(function (k) { parts[k] = routes[k]; });
      return loaders[name].load(parts).then(function (res) { if (!alive || res === null || stamp[name] !== s) return; paint(name, res); });
    }
    function loadTrack() {
      var s = ++seq; stamp["rs-track"] = s; busy = true;
      var prev = lastRaw["rs-track"];
      if (prev && prev.scorecard && prev.scorecard.ok === true) paint("rs-track", prev); else showLoading("rs-track");   // a Refresh keeps the figures on screen while it reads
      var g = gen;
      return loaders["rs-track"].load({scorecard: function () { return Research.scorecard(); }}).then(function (res) {
        if (!alive || g !== gen || res === null || stamp["rs-track"] !== s) return;
        busy = false; if (res.scorecard && res.scorecard.ok === true) readAt = now(); paint("rs-track", res);
      });
    }
    function freshRoutes() {
      var shared = {}, out = {};
      var ask = {state: function () { return Market.state(); }, approvals: function () { return Market.approvals(); }};
      Object.keys(ask).forEach(function (k) { out[k] = function () { return shared[k] || (shared[k] = Promise.resolve().then(ask[k])); }; });
      return out;
    }
    function cycleState(first) {
      var routes = freshRoutes();
      if (first) { showLoading("rs-recs"); showLoading("rs-runs"); }
      return Promise.all([load("rs-recs", routes), load("rs-runs", routes)]);
    }

    function startTimer() { if (timer === null) timer = deps.setInterval(function () { if (alive && deps.doc.hidden !== true) cycleState(false); }, EVERY_MS); }
    function stopTimer() { if (timer !== null) { deps.clearInterval(timer); timer = null; } }

    function retry(id) {
      if (id === "rs-track") { if (busy) return; focusId = id; loadTrack(); return; }
      if (id !== "rs-recs" && id !== "rs-runs") return;
      focusId = id; showLoading(id);
      var routes = {state: function () { return Market.state(); }, approvals: function () { return Market.approvals(); }};
      load(id, routes);
    }

    function refreshTrack() { if (!alive || busy) return; loadTrack(); }

    function toggleFold(key) {
      if (typeof key !== "string") return;
      open[key] = open[key] !== true;
      if (lastRaw["rs-runs"]) paint("rs-runs", lastRaw["rs-runs"]);
      var el = slot("rs-runs"), btns = el && typeof el.querySelectorAll === "function" ? el.querySelectorAll("button[data-fold-key]") : [];
      for (var i = 0; i < btns.length; i++) if (btns[i].getAttribute("data-fold-key") === key && typeof btns[i].focus === "function") { btns[i].focus(); break; }
    }

    function teardown() {
      alive = false; gen++;
      Object.keys(loaders).forEach(function (k) { loaders[k].cancel(); });
      stopTimer();
      if (root && onClick) root.removeEventListener("click", onClick);
      if (root && onScroll) root.removeEventListener("scroll", onScroll, true);
      if (onScroll && deps.win) deps.win.removeEventListener("resize", onScroll);
      if (onVisible && deps.doc) deps.doc.removeEventListener("visibilitychange", onVisible);
      root = onClick = onVisible = onScroll = null; busy = false; focusId = null;
    }

    function render(el) {
      teardown();
      alive = true; root = el; lastHtml = {}; lastRaw = {}; stamp = {}; open = {}; busy = false; readAt = null; focusId = null;
      NAMES.forEach(function (n) { loaders[n] = deps.Loader.create(); });
      el.innerHTML = '<div class="rs-page"><div data-slot="rs-recs"></div><div data-slot="rs-track"></div><div data-slot="rs-runs"></div><div data-slot="rs-lookup"></div></div>';
      onClick = function (e) {
        var t = e && e.target && typeof e.target.closest === "function" ? e.target : null;
        if (!t) return;
        var r = t.closest("button[data-retry]");
        if (r) { retry(r.getAttribute("data-retry")); return; }
        var f = t.closest("button[data-fold-key]");
        if (f) { toggleFold(f.getAttribute("data-fold-key")); return; }
        var a = t.closest("button[data-action]");
        if (a && a.getAttribute("data-action") === "refresh-track" && a.disabled !== true) refreshTrack();
      };
      onVisible = function () { if (deps.doc.hidden === true) stopTimer(); else { startTimer(); cycleState(false); } };
      onScroll = function () { cue(); };
      el.addEventListener("click", onClick);
      el.addEventListener("scroll", onScroll, true);   // scroll does not bubble; the capture phase sees a table box's own scrolling
      if (deps.win) deps.win.addEventListener("resize", onScroll);
      deps.doc.addEventListener("visibilitychange", onVisible);
      if (deps.doc.hidden !== true) startTimer();
      return Promise.all([cycleState(true), loadTrack()]);
    }

    return {render: render, leave: teardown};
  }

  var api = {create: create, SECTIONS: NAMES};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") {
    window.IDEV = window.IDEV || {};
    window.IDEV.ResearchPage = api;
    var I = window.IDEV;
    if (I.App && I.MarketService && I.ResearchService && I.Loader && I.ResearchModel && I.LastVisit) {
      I.App.register("research", create({Market: I.MarketService, Research: I.ResearchService, Loader: I.Loader, Model: I.ResearchModel, LastVisit: I.LastVisit,
        doc: document, win: window, now: function () { return Date.now(); },
        setInterval: function (f, ms) { return window.setInterval(f, ms); }, clearInterval: function (h) { window.clearInterval(h); }}));
    }
  }
})();
