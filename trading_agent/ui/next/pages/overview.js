// The Overview page. One slot per section; each section loads, retries and settles on its own, so one failing route marks only its
// own section. The model (overview-model.js) decides every word and figure; this file only draws them with the stage 1 components,
// escapes engine text, and wires the few actions: a retry button per section, "Mark all seen", the regime Refresh. The page only reads.
// create(deps) is for tests; the browser registers one instance as "overview".
// While Practice is the account shown (deps.account() says "practice") the tiles and the line under them show the practice account, read through deps.practiceState() (the
// practice account's own state); Portfolio performance stays the real account's and says "Live only" in its heading; a chip about the real account says "Live account" and leads
// to the Live view; "practice stops hit" counts the practice account's. Everything else (regime, investor activity, Claude's latest, status) is the same in both accounts. The
// holdings of the real account are still read for the chips, and nothing of the two accounts is ever added together or set side by side. In Live nothing differs.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var Sec = lib("Section", "../components/section.js"), Metric = lib("MetricCard", "../components/metric-card.js");
  var Badge = lib("StatusBadge", "../components/status-badge.js"), Analysis = lib("AnalysisCard", "../components/analysis-card.js");
  var F = lib("Format", "../components/format.js");

  var SECTIONS = {headline: "ov-headline", needs: "ov-needs", since: "ov-since", chart: "ov-chart", regime: "ov-regime", status: "ov-status", investors: "ov-investors", latest: "ov-latest"};
  var TITLES = {headline: "Your portfolio", needs: "What needs you today", since: "Since your last visit", chart: "Portfolio performance", regime: "Market regime",
    status: "Status", investors: "Investor activity", latest: "Claude's latest"};
  var NAMES = Object.keys(SECTIONS);
  // the routes each section reads (every input the model uses for it)
  var KEYS = {headline: ["holdings", "state", "freshness"], needs: ["state", "holdings", "approvals", "health"], since: ["state"], chart: ["equity"], regime: ["regime"],
    status: ["freshness", "integration", "health"], investors: ["state"], latest: ["state", "approvals"]};
  var LINKS = ["#research", "#portfolio", "#deals", "#health", "#strategy"];
  var PRACTICE = "practice", LIVE_ONLY = " · Live only", LIVE_VIEW = "?account=live", LIVE_CHIP = "Live account: ";
  var PRACTICE_NOTE = "Practice view: the tiles show the practice account. Portfolio performance is Live only. Deals to analyse, Market regime, Investor activity, Claude's latest and Status are the same in Live and Practice.";
  var PRACTICE_TITLES = {headline: "Practice account", chart: TITLES.chart + LIVE_ONLY};
  var TONES = ["profit", "loss", "warning", "flat", "none"];
  var BADGE = {profit: "ok", warning: "warn", loss: "bad", none: "muted", flat: "muted"};
  var EVERY_MS = 60000;

  function tone(t) { return TONES.indexOf(t) >= 0 ? t : "none"; }
  function esc(v) { return F.esc(F.shown(v)); }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

  // ---- drawing one section from the model --------------------------------------------------------------------------------------
  // In the Practice view a chip about the real account says so and leads to the Live view of its page (a link that names an account is left as written by the shell).
  function chips(m, practice) {
    var list = m.needsYou.map(function (c) {
      var live = practice === true && c.live === true;
      return '<li><a class="ov-chip" href="' + (LINKS.indexOf(c.href) >= 0 ? c.href + (live ? LIVE_VIEW : "") : "#overview") + '">' + esc((live ? LIVE_CHIP : "") + c.text) + " →</a></li>";
    }).join("");
    return (list ? '<ul class="ov-chips">' + list + "</ul>" : "") + (m.needsNote ? '<p class="ov-note">' + esc(m.needsNote) + "</p>" : "");
  }

  function sinceBody(s, now) {
    var items = [];
    if (s.deals) items.push(plural(s.deals, "new disclosed deal", "new disclosed deals") + " · Input to research");
    if (s.recommendations) items.push(plural(s.recommendations, "new recommendation", "new recommendations"));
    if (s.stops) items.push(plural(s.stops, "practice stop hit", "practice stops hit"));
    return '<p class="ov-note">Since ' + esc(F.ist(s.since, now)) + "</p><ul class=\"ov-since-list\">" + items.map(function (t) { return "<li>" + esc(t) + "</li>"; }).join("") + "</ul>" +
      '<button type="button" class="ov-button" data-action="mark-seen">Mark all seen</button>';
  }

  function regimeBody(g, busy) {
    var reasons = g.reasons.length ? '<ul class="ov-reasons">' + g.reasons.map(function (t) { return "<li>" + esc(t) + "</li>"; }).join("") + "</ul>" : "";
    var read = g.readings.length ? '<ul class="ov-readings">' + g.readings.map(function (r) {
      return '<li data-tone="' + tone(r.tone) + '"><span class="ov-reading-label">' + esc(r.label) + '</span><span class="ov-reading-text">' + esc(r.text) + "</span></li>";
    }).join("") + "</ul>" : "";
    var asOf = g.asOfLine ? '<p class="ov-note">' + esc(g.asOfLine) + "</p>" : "";
    return '<div class="ov-regime-head" data-tone="' + tone(g.tone) + '">' + Badge.html(BADGE[tone(g.tone)], g.label) + '<span class="ov-score">Score ' + esc(g.score) + "</span>" + '<button type="button" class="ov-button" data-action="regime-refresh"' + (busy ? " disabled" : "") + ">" + (busy ? "Refreshing…" : "Refresh") + "</button>" + "</div>" +
      reasons + (g.guidance ? '<p class="ov-guidance">' + esc(g.guidance) + "</p>" : "") + asOf + read;
  }

  function statusBody(list) {
    return '<ul class="ov-status-list">' + list.map(function (s) {
      return '<li><span class="ov-status-label">' + esc(s.label) + "</span>" + Badge.html(BADGE[tone(s.tone)], s.text) + "</li>";
    }).join("") + "</ul>";
  }

  var COLUMNS = [["Investor", "investor"], ["Company", "symbol"], ["Action", "action"], ["Size", "size"], ["Date", "date"], ["Analysis", "analysis"]];
  // The table is drawn here, not with DataTable, because the Action cell holds a StatusBadge (DataTable escapes every cell to plain text).
  function investorsBody(i) {
    var head = "<tr>" + COLUMNS.map(function (c) { return '<th scope="col">' + esc(c[0]) + "</th>"; }).join("") + "</tr>";
    var rows = i.rows.map(function (r) {
      return "<tr>" + COLUMNS.map(function (c) {
        var v = r[c[1]];
        var tag = c[1] === "size" && r.sourceTag ? ' <span class="ov-tag">' + esc(r.sourceTag) + "</span>" : "";   // the deal's own source, only beside a size with no ₹
        return '<td data-label="' + esc(c[0]) + '">' + (c[1] === "action" ? Badge.html(v.kind, v.word) : esc(v) + tag) + "</td>";
      }).join("") + "</tr>";
    }).join("");
    return '<p class="ov-note">Disclosed deals are inputs to research, not recommendations.</p><div class="table-box ov-table" tabindex="0" role="region" aria-label="Investor activity"><table><caption class="ov-sr">Investor activity, newest first</caption><thead>' + head +
      "</thead><tbody>" + rows + "</tbody></table></div>" + (i.line ? '<p class="ov-note">' + esc(i.line) + "</p>" : "") +
      '<a class="ov-more" href="#deals">View all →</a>';
  }

  function latestBody(list, clock) {
    return '<p class="ov-note">Claude\'s views, not orders.</p><div class="ov-cards">' +
      list.map(function (c) { return Analysis.html({compact: true, symbol: c.symbol, reason: c.reason, call: c.call, confidence: c.confidence, filters: c.filters, permission: c.permission, order: c.order, asOf: c.asOf, now: clock}); }).join("") + '</div><a class="ov-more" href="#research">View all →</a>';
  }

  function headBody(h) { return '<p class="ov-line">' + esc(h.sentence) + "</p>"; }

  // the heading takes focus after an action redraws its section (tabindex -1: focusable by script, not a Tab stop)
  function section(name, o, practice) {
    var title = practice === true && Object.prototype.hasOwnProperty.call(PRACTICE_TITLES, name) ? PRACTICE_TITLES[name] : TITLES[name];
    return Sec.html(Object.assign({id: SECTIONS[name], title: title, retry: true}, o)).replace("<h2 id=", '<h2 tabindex="-1" id=');
  }

  // The section's html for a model, or "" when it is hidden. The chart section is drawn by the page (it needs a mounted chart).
  function draw(name, m, extra, clock, practice) {
    var state = m.states[name];
    if (state === "hidden") return "";
    if (state === "error") return section(name, {state: "error"}, practice);
    var part = {headline: m.headline, chart: m.chart, investors: m.investors}[name];
    if (state === "empty") return section(name, {state: "empty", message: name === "latest" ? "No recommendations yet." : part ? (part.message || part.line) : undefined, freshness: name === "headline" ? m.headline.freshness : undefined}, practice);
    var body = {headline: function () { return headBody(m.headline); }, needs: function () { return chips(m, practice); }, since: function () { return sinceBody(m.sinceLastVisit, clock); },
      chart: function () { return '<div data-chart-mount></div>'; }, regime: function () { return regimeBody(m.regime, extra === true); }, status: function () { return statusBody(m.status); },
      investors: function () { return investorsBody(m.investors); }, latest: function () { return latestBody(m.latest, clock); }}[name]();
    if (name === "headline") return body;   // a short muted line under the tiles; a Section frame only when it is empty or failed
    return section(name, {state: "ready", body: body}, practice);
  }

  function tilesHtml(m) { return m.tiles.map(function (t) { return Metric.html({label: t.label, value: t.value, sub: t.sub, tone: t.tone, icon: t.icon, freshness: t.freshness}); }).join(""); }

  // ---- the page ----------------------------------------------------------------------------------------------------------------
  function create(deps) {
    var Market = deps.Market, Portfolio = deps.Portfolio, Model = deps.Model, LV = deps.LastVisit, Chart = deps.ChartPanel;
    var LOAD = {state: function () { return Market.state(); }, holdings: function () { return Portfolio.holdings(); }, equity: function () { return Portfolio.equityHistory(); },
      regime: function () { return Market.regime(); }, freshness: function () { return Market.freshness(); }, integration: function () { return Market.integration(); },
      health: function () { return Market.health(); }, approvals: function () { return Market.approvals(); },
      practice: function () { return typeof deps.practiceState === "function" ? deps.practiceState() : Promise.reject({status: 0, message: "Could not load this."}); }};   // asked in the Practice view only
    var practiceView = false;
    // what a section reads: in the Practice view the tiles read the practice account's state in place of the real holdings, and "practice stops hit" reads it too
    function keysFor(name) { return practiceView && name === "headline" ? ["practice", "state"] : practiceView && name === "since" ? ["state", "practice"] : KEYS[name]; }

    var alive = false, root = null, onClick = null, onVisible = null, onHide = null, timer = null;
    var loaders = {}, stamp = {}, seq = 0, lastHtml = {}, lastRaw = {}, chart = null;
    var range = "1M", chartPoints = [], gen = 0, cycleOpen = 0, refreshing = 0, lastMarker = null, sinceShown = false, shared = null;

    function slot(name) { return root ? root.querySelector('[data-slot="' + name + '"]') : null; }
    var focusName = null;
    function focusHeading(name) {
      var el = slot(name), h = el ? el.querySelector("h2") : null;
      if (h && typeof h.focus === "function") h.focus();
    }
    function put(name, html) { var el = slot(name); if (!el || lastHtml[name] === html) return; lastHtml[name] = html; el.innerHTML = html; }
    function dropChart() { if (chart) { var c = chart; chart = null; try { c.destroy(); } catch (e) { /* already gone */ } } }
    function now() { return deps.now(); }

    function paint(name, raw) {
      if (!alive) return;
      lastRaw[name] = raw;
      if (practiceView && name === "headline") {   // the practice account's own figures, from its own state: the real account's tiles and sentence are not drawn
        var pv = Model.practiceView(raw, now());
        put("tiles", tilesHtml(pv));
        put("headline", pv.state === "ready" ? '<p class="ov-line">' + esc(pv.line) + "</p>" : section("headline", {state: "error"}, true));
        if (focusName === name) { focusHeading(name); focusName = null; }
        return;
      }
      var m = Model.build(practiceView && name === "since" ? Object.assign({}, raw, {state: Model.withPracticeStops(raw.state, raw.practice)}) : raw, now(), LV.read());
      if (name === "headline") put("tiles", tilesHtml(m));
      if (name === "since") { lastMarker = m.marker; sinceShown = m.states.since === "ready"; }
      if (name === "chart") {
        if (m.states.chart === "ready") {
          chartPoints = m.chart.points;
          if (chart && lastHtml.chart) { chart.update(Model.pick(chartPoints, range, now())); return; }
          put("chart", draw("chart", m, false, now(), practiceView));
          var mount = slot("chart") ? slot("chart").querySelector("[data-chart-mount]") : null;
          if (mount) chart = Chart.mount(mount, {points: Model.pick(chartPoints, range, now()), ranges: Model.RANGES, range: range,
            onRange: function (r) { range = r; if (chart) chart.update(Model.pick(chartPoints, range, now())); }});
          if (focusName === "chart") { focusHeading("chart"); focusName = null; }
          return;
        }
        dropChart();
      }
      put(name, draw(name, m, name === "regime" && refreshing !== 0, now(), practiceView));
      if (focusName === name) { focusHeading(name); if (name !== "regime" || refreshing === 0) focusName = null; }
    }

    function showLoading(name) {
      if (name === "chart") dropChart();
      if (name === "headline") put("tiles", "");
      put(name, section(name, {state: "loading"}, practiceView));
    }

    // One section's load. `routes` is the route table to use (a fresh shared one per cycle, so a route is asked once per cycle).
    function load(name, routes) {
      var s = ++seq; stamp[name] = s;
      var parts = {};
      keysFor(name).forEach(function (k) { parts[k] = routes[k]; });
      cycleOpen++;
      var g = gen;   // a load that finishes after a leave or a new render must not touch the new render's count
      return loaders[name].load(parts).then(function (res) {
        if (g === gen) cycleOpen--;
        if (!alive || res === null || stamp[name] !== s) return;
        paint(name, res);
      });
    }

    function cycle(first) {
      shared = {};
      var routes = {};
      Object.keys(LOAD).forEach(function (k) { routes[k] = function () { return shared[k] || (shared[k] = Promise.resolve().then(LOAD[k])); }; });
      // asked in a fixed order, one call per route
      return Promise.all(NAMES.map(function (n) { if (first) showLoading(n); return load(n, routes); }));
    }

    function refreshAll() { if (!alive || cycleOpen > 0) return Promise.resolve(); return cycle(false); }

    // only when nothing at all is stored: a value the old page could still use is never replaced here
    function seed() { if (lastMarker && !LV.read() && !(typeof LV.exists === "function" ? LV.exists() : false)) LV.mark(lastMarker); }

    function startTimer() { if (timer === null) timer = deps.setInterval(function () { if (alive && deps.doc.hidden !== true) refreshAll(); }, EVERY_MS); }
    function stopTimer() { if (timer !== null) { deps.clearInterval(timer); timer = null; } }

    function retry(id) {
      var name = NAMES.filter(function (n) { return SECTIONS[n] === id; })[0];
      if (!name) return;
      focusName = name;
      showLoading(name);
      var routes = {};
      Object.keys(LOAD).forEach(function (k) { routes[k] = LOAD[k]; });
      load(name, routes);
    }

    function markSeen() {
      if (!sinceShown || !lastMarker) return;
      LV.mark(lastMarker);
      sinceShown = false;
      if (lastRaw.since) paint("since", lastRaw.since);
      focusHeading("chart");   // the section that was pressed is gone: land on the next heading, not on the page body
    }

    function refreshRegime() {
      if (refreshing !== 0) return;
      var s = ++seq; stamp.regime = s; refreshing = s; focusName = "regime";
      if (lastRaw.regime) paint("regime", lastRaw.regime);
      cycleOpen++;
      var g = gen;
      loaders.regime.load({regime: function () { return Market.regime({refresh: true}); }}).then(function (res) {
        if (g === gen) { cycleOpen--; if (refreshing === s) refreshing = 0; }
        if (!alive || res === null || stamp.regime !== s) return;
        paint("regime", res);
        if (lastRaw.headline && res.regime && res.regime.ok === true) paint("headline", Object.assign({}, lastRaw.headline, {regime: res.regime}));   // its market sentence follows
      });
    }

    function teardown() {
      alive = false; gen++;
      NAMES.forEach(function (n) { if (loaders[n]) loaders[n].cancel(); });
      stopTimer(); dropChart();
      if (root && onClick) root.removeEventListener("click", onClick);
      if (onVisible) deps.doc.removeEventListener("visibilitychange", onVisible);
      if (onHide) deps.win.removeEventListener("pagehide", onHide);
      root = onClick = onVisible = onHide = null;
      cycleOpen = 0; refreshing = 0;
    }

    function render(el) {
      teardown();
      alive = true; root = el; lastHtml = {}; lastRaw = {}; stamp = {}; lastMarker = null; sinceShown = false;
      NAMES.forEach(function (n) { loaders[n] = deps.Loader.create(); });
      practiceView = typeof deps.account === "function" && deps.account() === PRACTICE;
      el.innerHTML = (practiceView ? '<div class="ov-page" data-account="practice"><div class="ov-tiles" data-slot="tiles"></div><div data-slot="headline"></div><p class="practice-notice ov-liveonly">' + F.esc(PRACTICE_NOTE) + '</p><div data-slot="needs"></div>'
        : '<div class="ov-page"><div class="ov-tiles" data-slot="tiles"></div><div data-slot="headline"></div><div data-slot="needs"></div>') +
        '<div class="ov-mid"><div data-slot="chart"></div><div data-slot="regime"></div></div>' +
        '<div class="ov-mid"><div data-slot="investors"></div><div data-slot="latest"></div></div>' +
        '<div class="ov-bottom"><div data-slot="status"></div><div data-slot="since"></div></div></div>';
      onClick = function (e) {
        var t = e && e.target && typeof e.target.closest === "function" ? e.target : null;
        if (!t) return;
        var r = t.closest("button[data-retry]");
        if (r) { retry(r.getAttribute("data-retry")); return; }
        var a = t.closest("button[data-action]");
        var act = a ? a.getAttribute("data-action") : null;
        if (act === "mark-seen") markSeen(); else if (act === "regime-refresh") refreshRegime();
      };
      onVisible = function () { if (deps.doc.hidden === true) { stopTimer(); seed(); } else { startTimer(); refreshAll(); } };
      onHide = function () { seed(); };
      el.addEventListener("click", onClick);
      deps.doc.addEventListener("visibilitychange", onVisible);
      deps.win.addEventListener("pagehide", onHide);
      if (deps.doc.hidden !== true) startTimer();
      return cycle(true);
    }

    return {render: render, leave: teardown};
  }

  var api = {create: create, SECTIONS: SECTIONS};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") {
    window.IDEV = window.IDEV || {};
    window.IDEV.OverviewPage = api;
    var I = window.IDEV;
    if (I.App && I.MarketService && I.PortfolioService && I.Loader && I.OverviewModel && I.LastVisit && I.ChartPanel) {
      I.App.register("overview", create({Market: Object.assign({}, I.MarketService, {state: function () { return I.App.stateData({maxAgeMs: 60000}); }}), Portfolio: I.PortfolioService, Loader: I.Loader, Model: I.OverviewModel, LastVisit: I.LastVisit, ChartPanel: I.ChartPanel,
        doc: document, win: window, now: function () { return Date.now(); }, account: function () { return I.App.account(); }, practiceState: function () { return I.App.practiceStateData({maxAgeMs: 60000}); },
        setInterval: function (f, ms) { return window.setInterval(f, ms); }, clearInterval: function (h) { window.clearInterval(h); }}));
    }
  }
})();
