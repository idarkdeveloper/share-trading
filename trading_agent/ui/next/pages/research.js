// The AI research page: the agent's recommendations with their own reasons, the track record of those calls, the recent runs, (research-stock.js) a stock
// look-up with a stock drawer and (research-tools.js) the position size and the trade cost. A recommendation is Claude's view, not an order: nothing here places or
// offers a real order. The model (research-model.js) decides every word and figure; this file draws them with the stage 1 and 5 components, escapes engine text and
// wires the actions: a retry per section, Refresh on the track record, the fold of quiet runs and (stage 9b, part 2) the two below.
//  - Dismiss and Restore (in Live and in Practice: the list is one file, so both go to the Live side through the research service). No confirmation: a dismissed card
//    moves to the Dismissed list with Restore on it. The engine's number for a recommendation is only its place in a list it cuts and rewrites, so a press goes: one fresh
//    read of the state, the model's check that this number still holds the same recommendation, and only then ONE request. If the list moved, nothing is sent and the fresh
//    list is drawn with the model's sentence. One request at a time (the mark is kept outside the page, per service); none is ever sent again by the page; an answer that
//    did not arrive reads Not known and the list is read again; a press on a button that is off, or one made by a script for a card that is not drawn, sends nothing;
//  - the paper order of a card (a buy or a sell), in the Practice view only and only where the model's paperButton says so (the practice state says the account is a paper
//    account). The order goes through the practice sections' own order path (deps.paper(): pages/practice.js), with its confirmation, its second question for a buy the
//    filters hold back, the stopped state and one send at a time. In Live no such button is drawn, the practice state is not read, and a forged press does nothing;
//  - with no sends handed in (a research service with no dismiss and restore, or no fresh read) no button is drawn at all, and the same holds for the paper order, the
//    tools and the hand-off links: each part is drawn only when its own way out was handed to the page.
//  - one Loader per section and a sequence number per load, so a late or older answer never draws, and one failing section never marks another;
//  - the engine's state and approvals are asked once per cycle and shared by the two sections that read them; the scorecard (which reads price history and
//    can take seconds) is asked once on render and again only when Refresh is pressed or its retry is used;
//  - a Refresh that fails keeps the last good figures on screen, marked with the time of the read they came from, with one retry;
//  - the state is read again every 60 seconds while the page is shown and the tab is visible; the last-visit marker is only read, never written.
// create(deps) is for tests; the browser registers one instance as "research".
// While Practice is the account shown (deps.account() says "practice") one line above the sections says what is the same in both accounts (the recommendations, the track record
// and the runs are Claude's research), that Permission and Order on a card describe the real agent, and that the look-up reads the practice account (research-stock.js). No
// account money is shown on this page in either view.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var Table = lib("DataTable", "../components/data-table.js");
  var Sec = lib("Section", "../components/section.js"), Card = lib("AnalysisCard", "../components/analysis-card.js"), Badge = lib("StatusBadge", "../components/status-badge.js");
  var F = lib("Format", "../components/format.js"), StockPage = lib("ResearchStock", "./research-stock.js"), ToolsPart = lib("ResearchTools", "./research-tools.js");

  var EVERY_MS = 60000, SHOWN_CARDS = 12, WHY_PREVIEW = 600;
  var TITLES = {"rs-recs": "Recommendations", "rs-track": "Track record", "rs-runs": "Recent runs"};
  var NAMES = ["rs-recs", "rs-track", "rs-runs"];
  var TONES = ["profit", "loss", "warning", "flat", "none"];
  var PRACTICE = "practice";
  var PRACTICE_NOTE = "Same in Live and Practice: recommendations, the track record and recent runs are Claude's research, not account money. Permission and Order on a card describe the real agent. " +
    "The look-up reads the practice account.";
  var LEAD = "A recommendation is Claude's view, not an order. Nothing on this page places an order.";
  var LEAD_PAPER = "A recommendation is Claude's view, not an order. Nothing on this page places a real order.";
  var VERDICT_MARK = {Passed: "✓", Failed: "✕", Incomplete: "…", "Not evaluated": "–"};   // a mark as well as a colour

  function tone(t) { return TONES.indexOf(t) >= 0 ? t : "none"; }
  function esc(v) { return F.esc(F.shown(v)); }
  // One dismiss or restore at a time, whatever page instance is shown: the mark of the request that is out is kept here, one per research service.
  var MARKS = typeof WeakMap === "function" ? new WeakMap() : null, ALONE = null;
  function newMark() { return {out: null, subs: []}; }
  function markFor(svc) {
    if (MARKS && svc !== null && (typeof svc === "object" || typeof svc === "function")) { var m = MARKS.get(svc); if (!m) { m = newMark(); MARKS.set(svc, m); } return m; }
    return ALONE || (ALONE = newMark());
  }
  // the number a button carries: digits only (an empty or odd attribute is no number at all, never 0)
  function numberOf(text) { return typeof text === "string" && /^[0-9]{1,15}$/.test(text) ? Number(text) : null; }
  function section(id, o) { return Sec.html(Object.assign({id: id, title: TITLES[id], retry: true}, o)).replace("<h2 id=", '<h2 tabindex="-1" id='); }   // the heading takes focus after a retry

  // ---- drawing -----------------------------------------------------------------------------------------------------------------
  function listHtml(list) {
    return '<ul class="rs-sources">' + list.map(function (s) { return '<li data-kind="' + (s.kind === "deal" ? "deal" : s.kind === "prompt" ? "prompt" : "more") + '">' + esc(s.text) + "</li>"; }).join("") + "</ul>";
  }
  function sourcesHtml(c) {
    var any = c.sources.length || c.laterDeals.length || c.undatedDeals.length;
    if (!any) return '<p class="rs-note">' + (c.note ? "No sources recorded for this note." : "No sources recorded.") + "</p>";
    return (c.sources.length ? listHtml(c.sources) : "") +
      (c.laterDeals.length ? '<p class="rs-sub-line">Later disclosed deals on this share</p>' + listHtml(c.laterDeals) : "") +
      (c.undatedDeals.length ? '<p class="rs-sub-line">Deals with no readable date</p>' + listHtml(c.undatedDeals) : "") +
      '<p class="rs-note">Inputs to research, not recommendations.</p>';
  }

  // The reasoning is shown whole. A long one starts with its first lines and the rest is one keyboard-reachable "Show all" away (nothing is cut off).
  function whyHtml(c) {
    if (!c.why) return F.NA;
    if (!c.whyLong) return esc(c.why);
    var chars = Array.from(c.why), head = chars.slice(0, WHY_PREVIEW).join("");
    return esc(head) + "\u2026" + '<details class="rs-whole"><summary>Show all</summary>' + esc(c.why) + "</details>";
  }

  // The buttons of one card, or "" (x is null when the page was handed no way to send: then the card is drawn exactly as before). x: {send, locked, out, shared, paper(c)}.
  function actsHtml(c, x) {
    if (!x) return "";
    var bits = "", name = '<span class="ov-sr"> ' + esc(c.symbol) + "</span>";
    if (x.send && c.send) {
      var kind = c.gone ? "restore" : "dismiss", mine = x.out !== null && x.out.index === c.send.index && x.out.kind === kind;
      bits += '<button type="button" class="ov-button" data-rs-send="' + kind + '" data-index="' + esc(String(c.send.index)) + '"' + (x.locked ? " disabled" : "") + ">" +
        (mine ? (c.gone ? "Restoring\u2026" : "Dismissing\u2026") : (c.gone ? "Restore" : "Dismiss") + name) + "</button>";
    }
    var p = x.paper(c);
    if (p) bits += '<button type="button" class="ov-button rs-paper" data-rs-paper="' + esc(String(c.index)) + '"' + (x.locked || p.off ? " disabled" : "") + ">" + (p.sending ? "Sending\u2026" : esc(p.label) + name) + "</button>";
    if (bits === "") return "";
    return '<div class="rs-actions rs-card-acts">' + bits + (x.shared && x.send && c.send && !c.gone ? '<span class="rs-note">' + esc(x.shared) + "</span>" : "") + "</div>";
  }

  function cardHtml(c, x) {
    var more = '<dl class="rs-more"><div><dt>Why</dt><dd class="rs-why">' + whyHtml(c) + "</dd></div>" +
      (c.size ? "<div><dt>Size</dt><dd>" + esc(c.size) + "</dd></div>" : "") +
      '<div><dt>Sources</dt><dd class="rs-src">' + sourcesHtml(c) + "</dd></div></dl>";
    return '<div class="rs-card" data-new="' + (c.isNew ? "true" : "false") + '"><div class="rs-card-head">' + (c.isNew ? Badge.html("info", "New since your last visit") : "") +
      '<span class="rs-made">Made ' + esc(c.made) + "</span></div>" +
      Card.html({symbol: c.symbol, call: c.call, reason: c.reason, confidence: c.confidence, filters: c.filters, permission: c.permission, order: c.order}) + more + actsHtml(c, x) + "</div>";
  }

  function resultHtml(r) {
    if (!r) return '<p class="rs-result" role="status"></p>';
    var word = typeof r.word === "string" && r.word !== "" ? '<span class="rs-result-word">' + esc(r.word) + ":</span> " : "";
    return '<p class="rs-result" role="status" data-tone="' + (TONES.indexOf(r.tone) >= 0 || r.tone === "info" ? r.tone : "none") + '" data-kind="' + esc(r.kind) + '">' + word + esc(r.text) + "</p>";
  }

  // x: null (the page as it was: nothing to press), or {send, locked, out, shared, paper(c), result, why: [sentences], lead, goneNote, goneOpen}
  function recsBody(m, showAll, x) {
    function one(c) { return cardHtml(c, x); }
    var cut = !showAll && m.cards.length > SHOWN_CARDS, shown = cut ? m.cards.slice(0, SHOWN_CARDS) : m.cards;
    var list = m.cards.length ? '<div class="rs-cards">' + shown.map(one).join("") + "</div>" +
      (cut ? '<div class="rs-actions"><button type="button" class="ov-button" data-action="show-all-cards">Show all ' + m.cards.length + "</button><span class=\"rs-note\">Showing the newest " + SHOWN_CARDS + ".</span></div>" : "")
      : '<p class="rs-note">' + esc(m.note) + "</p>";
    var gone = m.dismissed.length ? '<details class="rs-fold" data-fold="dismissed"' + (x && x.goneOpen ? " open" : "") + "><summary>Dismissed (" + m.dismissed.length + ')</summary><p class="rs-note">' + esc(x && x.send ? x.goneNote : m.dismissedNote) +
      '</p><div class="rs-cards">' + m.dismissed.map(one).join("") + "</div></details>" : "";
    var said = x ? x.why.map(function (w) { return '<p class="rs-why-off" data-tone="warning">' + esc(w) + "</p>"; }).join("") + resultHtml(x.result) : "";
    return '<p class="rs-lead">' + (x ? esc(x.lead) : LEAD) + "</p>" +
      '<p class="rs-note rs-reads">' + esc(m.readLine) + " \u00b7 " + esc(m.agentLine) + "</p>" + said + list + gone;
  }

  function box(label, head, body) {
    return '<div class="table-box rs-table" tabindex="0" role="region" aria-label="' + esc(label) + '"><table><caption class="ov-sr">' + esc(label) + "</caption><thead><tr>" +
      head.map(function (h) { return '<th scope="col"' + (h[1] ? ' data-align="' + h[1] + '"' : "") + ">" + esc(h[0]) + "</th>"; }).join("") + "</tr></thead><tbody>" + body + "</tbody></table></div>";
  }

  function trackBody(m) {
    var table = m.table.length ? box("Track record by call", [["Call"], ["After"], ["N", "right"], ["Mean vs index", "right"], ["Right", "right"], ["Expectancy", "right"]],
      m.table.map(function (r) {
        return "<tr><td>" + esc(r.call) + "</td><td>" + esc(r.after) + '</td><td data-align="right">' + esc(r.n) + '</td><td data-align="right">' + esc(r.mean.text) +
          '</td><td data-align="right">' + esc(r.right) + '</td><td data-align="right">' + esc(r.expectancy) + "</td></tr>";
      }).join("")) : '<p class="rs-note">' + esc(m.tableNote) + "</p>";
    var labels = m.calls.length ? m.calls[0].horizons.map(function (h) { return h.label; }) : [];
    var calls = box("Each call (figures are the excess over its index)", [["Symbol"], ["Call"], ["Verdict"], ["Made"], ["Reason"]].concat(labels.map(function (l) { return [l, "right"]; })),
      m.calls.map(function (r) {
        return '<tr><td class="rs-sym">' + esc(r.symbol) + (r.dismissed ? ' <span class="rs-tag">Dismissed</span>' : "") + "</td><td>" + esc(r.call) + "</td>" +
          '<td class="rs-verdict" data-tone="' + tone(r.verdict.tone) + '" data-verdict="' + esc(r.verdict.word) + '"><span aria-hidden="true">' + (VERDICT_MARK[r.verdict.word] || "") + "</span> " + esc(r.verdict.text) +
          (r.verdict.detail ? '<div class="rs-detail">' + esc(r.verdict.detail) + "</div>" : "") + "</td>" +
          "<td>" + esc(r.made) + '</td><td class="rs-reason">' + esc(r.headline) + "</td>" +
          r.horizons.map(function (h) { return '<td data-align="right" data-tone="' + tone(h.tone) + '">' + esc(h.text) + "</td>"; }).join("") + "</tr>";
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
    var alive = false, root = null, onClick = null, onVisible = null, onScroll = null, onInput = null, onKey = null, timer = null, gen = 0, seq = 0, focusId = null;
    var stock = StockPage.create({deps: deps, alive: function () { return alive; }, root: function () { return root; }, put: put, now: now});
    var loaders = {}, stamp = {}, lastHtml = {}, lastRaw = {}, open = {}, busy = false, readAt = null, lastGood = null, showAll = false;
    // stage 9b, part 2: each part is used only when its own way out was handed in
    var canSend = !!Research && typeof Research.dismiss === "function" && typeof Research.restore === "function" && typeof deps.freshState === "function";
    var mark = markFor(Research), me = null, practiceView = false, recsModel = null, result = null, goneOpen = false;
    var paper = null, practiceRes = null, paperSeen = null;
    var tools = deps.Tools && ToolsPart ? ToolsPart.create({deps: deps, alive: function () { return alive; }, root: function () { return root; }, put: put, now: now}) : null;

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
        '<span class="rs-note">' + (busy ? "Reading the price history\u2026 this can take a minute." : readAt === null ? "" : "Read at " + esc(F.ist(readAt, now())) + ".") + "</span></div>";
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

    // The track record. A good read is kept; when a later read fails the kept figures stay on screen, marked with the time of the read they came from, with
    // the error line and one retry. With nothing ever read it is the plain error section (and its one retry): never two buttons.
    function trackHtml(res) {
      var good = res.scorecard && res.scorecard.ok === true ? Model.track({scorecard: res.scorecard}, now()) : null;
      if (good && good.state !== "error") {
        lastGood = {res: res, at: readAt};
        return withBar(good.state === "empty" ? section("rs-track", {state: "empty", message: good.message}) : section("rs-track", {state: "ready", body: trackBody(good)}));
      }
      var kept = lastGood ? Model.track({scorecard: lastGood.res.scorecard}, now()) : null;
      if (!kept || kept.state === "error") return section("rs-track", {state: "error", message: "Could not load this. Try again."});
      return section("rs-track", {state: "ready", body: '<div class="rs-stale" data-stale="true"><p class="rs-note rs-stale-line" data-tone="warning">From the read at ' + esc(lastGood.at === null ? "a time not known" : F.ist(lastGood.at, now())) +
        '; the refresh failed.</p><p class="section-error">Could not load this. Try again.</p><button type="button" class="section-retry" data-retry="rs-track">Try again</button></div>' +
        (kept.state === "empty" ? '<p class="rs-note">' + esc(kept.message) + "</p>" : trackBody(kept))});
    }

    function paint(name, res) {
      if (!alive) return;
      lastRaw[name] = res;
      if (name === "rs-recs") { stock.onState(res.state); if (tools) tools.onState(res.state); }
      var m, html;
      if (name === "rs-recs") {
        m = Model.recommendations({state: res.state, approvals: res.approvals}, LV.read(), now());
        recsModel = m;
        html = m.state === "error" ? section(name, {state: "error", message: m.message}) : m.state === "empty" ? section(name, {state: "empty", message: m.message})
          : section(name, {state: "ready", body: recsBody(m, showAll, pressable())});
      } else if (name === "rs-track") {
        html = trackHtml(res);
      } else {
        m = Model.runs({state: res.state}, now());
        html = m.state === "error" ? section(name, {state: "error", message: m.message}) : m.state === "empty" ? section(name, {state: "empty", message: m.message})
          : section(name, {state: "ready", body: runsBody(m, open)});
      }
      put(name, html);
      if (name === "rs-track") cue();
      if (focusId === name) { focusHeading(name); focusId = null; }
    }

    // ---- stage 9b, part 2: Dismiss and Restore, and the paper order of a card ---------------------------------------------------------------------------
    function paperView() { var v = null; if (paper) { try { v = paper.view(); } catch (e) { v = null; } } return v !== null && typeof v === "object" ? v : null; }
    function locked() { var v = paperView(); return mark.out !== null || (v !== null && v.locked === true); }
    function paperOf(c) {
      if (!practiceView || !paper || typeof c.index !== "number") return null;
      var b = Model.paperButton(c, practiceRes), v = paperView();
      if (!b || !v) return null;
      return {label: b.label, body: b.body, off: v.off === true, sending: v.sending === "card:" + c.index};
    }
    function foldOpen() { var el = slot("rs-recs"), d = el ? el.querySelector('[data-fold="dismissed"]') : null; return !!d && d.open === true; }
    // What can be pressed now, or null when the page was handed nothing to press with (then the section is drawn exactly as it was before part 2).
    function pressable() {
      if (!canSend && !(practiceView && paper)) return null;
      var v = paperView(), m = recsModel, why = [];
      var anyPaper = !!m && m.cards.some(function (c) { return paperOf(c) !== null; });
      if (mark.out !== null && mark.out.owner !== me) why.push(Model.SEND_BUSY);
      if (anyPaper && v && v.stopped === true) why.push(Model.PAPER_STOPPED);
      if (anyPaper && v && typeof v.busy === "string" && v.busy !== "") why.push(v.busy);
      var isOpen = goneOpen || foldOpen(); goneOpen = false;
      return {send: canSend, locked: locked(), out: mark.out !== null && mark.out.owner === me ? mark.out : null, shared: Model.sharedNote(practiceView ? PRACTICE : "live"), paper: paperOf,
        result: result, why: why, lead: anyPaper ? LEAD_PAPER + " " + Model.PAPER_NOTE : LEAD, goneNote: Model.RESTORE_NOTE, goneOpen: isOpen};
    }
    function repaintRecs() { if (alive && lastRaw["rs-recs"]) paint("rs-recs", lastRaw["rs-recs"]); }
    function cardAt(index, gone) {
      var list = recsModel ? (gone ? recsModel.dismissed : recsModel.cards) : [];
      for (var i = 0; i < list.length; i++) if (list[i].index === index) return list[i];
      return null;
    }
    function tell(but) { mark.subs.slice().forEach(function (f) { if (f === but) return; try { f(); } catch (e) { /* a page that cannot draw holds no other back */ } }); }
    function readFresh() {
      var p;
      try { p = Promise.resolve(deps.freshState()); } catch (e) { p = Promise.reject(e); }
      return p.then(function (r) { return r !== null && typeof r === "object" && r.ok === true ? r : null; }, function () { return null; });
    }
    function focusSend(index) {
      var el = slot("rs-recs"), all = el && typeof el.querySelectorAll === "function" ? el.querySelectorAll("button[data-rs-send]") : [];
      for (var i = 0; i < all.length; i++) if (all[i].getAttribute("data-index") === String(index) && all[i].disabled !== true && typeof all[i].focus === "function") { all[i].focus(); return; }
      focusHeading("rs-recs");
    }
    // kind: "dismiss" or "restore". One fresh read, the model's check, then at most ONE request; never a second by itself.
    function sendFor(kind, index) {
      if (!alive || !canSend || locked() || (kind !== "dismiss" && kind !== "restore") || typeof index !== "number") return;
      var c = cardAt(index, kind === "restore");
      if (!c || !c.send || c.send.index !== index) return;
      var g = gen, mine = me;
      function here() { return alive && g === gen; }
      function words(out) { return {kind: out.kind, tone: out.tone, text: out.text, word: out.kind === "refused" ? "Refused" : ""}; }
      // the request (or the read before it) has ended: the mark goes, every page that is shown follows, and this one draws the outcome and the list as last read
      function done(out, fresh) {
        mark.out = null;
        if (!here()) { tell(null); return; }
        tell(mine);
        result = words(out); goneOpen = goneOpen || foldOpen() || out.kind === "dismissed" || out.kind === "restored" || kind === "restore";
        if (fresh) { stamp["rs-recs"] = ++seq; paint("rs-recs", {state: fresh, approvals: lastRaw["rs-recs"] ? lastRaw["rs-recs"].approvals : undefined}); } else repaintRecs();
        focusSend(index);
      }
      mark.out = {index: index, kind: kind, owner: mine}; result = null;
      tell(mine); repaintRecs();
      readFresh().then(function (fresh) {
        if (!here()) { mark.out = null; tell(null); return; }   // left while the list was being read: nothing is sent
        if (fresh === null) { done({kind: "notSent", tone: "warning", text: Model.LIST_UNREAD}, null); return; }
        if (!Model.sameRecommendation(c, fresh)) { done(Model.listChanged(), fresh); return; }
        var p;
        try { p = Promise.resolve(kind === "restore" ? Research.restore(index) : Research.dismiss(index)); } catch (e) { p = Promise.reject(e); }
        p.then(function (a) { return kind === "restore" ? Model.restoreOutcome(a, null) : Model.dismissOutcome(a, null); },
          function (e) { var f = e === null || e === undefined ? {} : e; return kind === "restore" ? Model.restoreOutcome(null, f) : Model.dismissOutcome(null, f); }).then(function (out) {
          if (out.refresh !== true) { done(out, fresh); return; }
          readFresh().then(function (again) { done(out, again); });   // the list is read again; when that read fails the list stays as it was and the next regular read follows
        });
      });
    }
    function paperFor(index) {
      if (!alive || !practiceView || !paper || locked() || typeof index !== "number") return;   // (in Live there is no paper part at all: a press made by a script does nothing)
      var c = cardAt(index, false), b = c ? paperOf(c) : null;
      if (!b || b.off) return;
      result = null;
      try { paper.place("card:" + index, b.body); } catch (e) { /* the order path refused to start: nothing was sent */ }
      repaintRecs();
    }
    // the order path says something changed (a confirmation opened or closed, a request went out or came back, the stop changed): the cards follow
    function onPaper() {
      if (!alive) return;
      var v = paperView(), r = v ? v.result : null;
      if (r !== paperSeen) { paperSeen = r; if (r) result = r; }
      repaintRecs();
    }
    function readPractice() {
      if (!practiceView || !paper || typeof deps.practiceState !== "function") return Promise.resolve();
      var g = gen, p;
      try { p = Promise.resolve(deps.practiceState()); } catch (e) { p = Promise.reject(e); }
      return p.then(function (r) { return r !== null && typeof r === "object" ? r : null; }, function () { return null; }).then(function (r) {
        if (!alive || g !== gen) return;
        practiceRes = r; repaintRecs();
      });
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
      if (lastGood) paint("rs-track", lastGood.res); else showLoading("rs-track");   // a Refresh keeps the last good figures on screen while it reads
      var g = gen;
      return loaders["rs-track"].load({scorecard: function () { return Research.scorecard(); }}).then(function (res) {
        if (!alive || g !== gen || res === null || stamp["rs-track"] !== s) return;
        busy = false; if (res.scorecard && res.scorecard.ok === true) readAt = now();
        paint("rs-track", res);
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
      return Promise.all([load("rs-recs", routes), load("rs-runs", routes), readPractice()]);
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
      stock.stop();
      if (tools) tools.stop();
      if (me) { var at = mark.subs.indexOf(me); if (at >= 0) mark.subs.splice(at, 1); me = null; }
      if (paper) { var was = paper; paper = null; try { was.stop(); } catch (e) { /* already gone */ } }
      practiceRes = null; recsModel = null; result = null; paperSeen = null; goneOpen = false;
      if (root && onClick) root.removeEventListener("click", onClick);
      if (root && onInput) root.removeEventListener("input", onInput);
      if (root && onKey) root.removeEventListener("keydown", onKey);
      if (root && onScroll) root.removeEventListener("scroll", onScroll, true);
      if (onScroll && deps.win) deps.win.removeEventListener("resize", onScroll);
      if (onVisible && deps.doc) deps.doc.removeEventListener("visibilitychange", onVisible);
      root = onClick = onVisible = onScroll = onInput = onKey = null; busy = false; focusId = null;
    }

    // "#research?size=SYM" (the search dialog's second step, or an answer to a question): the code goes into the size tool once and the parameter leaves the address, whether
    // or not it could be used, so nothing is filled twice and a bad link does not stay in the address bar. Nothing is asked: "Work out size" still has to be pressed.
    function takeSize() {
      if (!tools || !deps.Tools || !deps.win || !deps.win.location || !deps.Address) return;
      var a, rest = {};
      try { a = deps.Address.parse(String(deps.win.location.hash)); } catch (e) { return; }
      if (a.page !== "research" || typeof a.params.size !== "string") return;
      Object.keys(a.params).forEach(function (k) { if (k !== "size") rest[k] = a.params[k]; });
      try { deps.Address.replace("research", rest, deps.history); } catch (e) { /* no history: the tool is still filled once, for this drawing */ }
      var sym = a.params.size;
      if (deps.Tools.symbol(sym) !== sym || !tools.fill(sym)) return;   // exactly a stock code in the engine's pattern, or nothing is filled
      if (typeof deps.setTimeout === "function") deps.setTimeout(function () { if (alive && tools) tools.focus(); }, 0);   // the shell moves the focus to the page after drawing it: the button gets it back
    }

    function render(el) {
      teardown();
      alive = true; root = el; lastHtml = {}; lastRaw = {}; stamp = {}; open = {}; busy = false; readAt = null; lastGood = null; showAll = false; focusId = null;
      NAMES.forEach(function (n) { loaders[n] = deps.Loader.create(); });
      practiceView = typeof deps.account === "function" && deps.account() === PRACTICE;
      el.innerHTML = (practiceView ? '<div class="rs-page" data-account="practice"><p class="practice-notice rs-shared">' + F.esc(PRACTICE_NOTE) + "</p>" : '<div class="rs-page">') + '<div data-slot="rs-lookup"></div>' +
        (tools ? '<div data-slot="rs-tools"></div>' : "") + '<div data-slot="rs-recs"></div><div data-slot="rs-track"></div><div data-slot="rs-runs"></div></div>';
      // another page instance's dismiss or restore went out or came back: the buttons follow, and the list is read again when it is back
      me = function () { if (!alive) return; repaintRecs(); if (mark.out === null) cycleState(false); };
      mark.subs.push(me);
      // the paper order of a card: the practice sections' own order path, made only while Practice is the account shown
      if (practiceView && typeof deps.paper === "function") {
        try { paper = deps.paper(); } catch (e) { paper = null; }
        if (paper && typeof paper.start === "function" && typeof paper.place === "function" && typeof paper.view === "function" && typeof paper.stop === "function") paper.start(onPaper); else paper = null;
      }
      onClick = function (e) {
        var t = e && e.target && typeof e.target.closest === "function" ? e.target : null;
        if (!t) return;
        if (stock.onClick(t)) return;
        if (tools && tools.onClick(t)) return;
        var sz = t.closest("button[data-size-for]");
        if (sz) { if (tools) tools.fill(sz.getAttribute("data-size-for")); return; }
        var sd = t.closest("button[data-rs-send]");
        if (sd) { if (sd.disabled !== true) sendFor(sd.getAttribute("data-rs-send"), numberOf(sd.getAttribute("data-index"))); return; }
        var pb = t.closest("button[data-rs-paper]");
        if (pb) { if (pb.disabled !== true) paperFor(numberOf(pb.getAttribute("data-rs-paper"))); return; }
        var r = t.closest("button[data-retry]");
        if (r) { retry(r.getAttribute("data-retry")); return; }
        var f = t.closest("button[data-fold-key]");
        if (f) { toggleFold(f.getAttribute("data-fold-key")); return; }
        var a = t.closest("button[data-action]");
        if (!a || a.disabled === true) return;
        var act = a.getAttribute("data-action");
        if (act === "refresh-track") refreshTrack();
        else if (act === "show-all-cards") { showAll = true; if (lastRaw["rs-recs"]) paint("rs-recs", lastRaw["rs-recs"]); focusHeading("rs-recs"); }
      };
      onInput = function (e) { var t = e && e.target && typeof e.target.closest === "function" ? e.target.closest('[data-role="lookup-input"]') : null; if (t) stock.onInput(t.value); };
      onKey = function (e) { if (!stock.onKey(e) && tools) tools.onKey(e); };
      onVisible = function () { if (deps.doc.hidden === true) stopTimer(); else { startTimer(); cycleState(false); } };
      onScroll = function () { cue(); };
      el.addEventListener("click", onClick);
      el.addEventListener("input", onInput);
      el.addEventListener("keydown", onKey);
      el.addEventListener("scroll", onScroll, true);   // scroll does not bubble; the capture phase sees a table box's own scrolling
      if (deps.win) deps.win.addEventListener("resize", onScroll);
      deps.doc.addEventListener("visibilitychange", onVisible);
      if (deps.doc.hidden !== true) startTimer();
      stock.start();
      if (tools) tools.start();
      takeSize();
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
    if (I.App && I.MarketService && I.ResearchService && I.DealsService && I.Loader && I.ResearchModel && I.LastVisit && I.DetailDrawer && I.ChartPanel && I.Address && I.StockModel) {
      I.App.register("research", create({Market: Object.assign({}, I.MarketService, {state: function () { return I.App.stateData({maxAgeMs: 60000}); }}), Research: I.ResearchService, Deals: I.DealsService, Loader: I.Loader, Model: I.ResearchModel, LastVisit: I.LastVisit,
        Drawer: I.DetailDrawer, Chart: I.ChartPanel, Address: I.Address, history: window.history,
        doc: document, win: window, now: function () { return Date.now(); }, account: function () { return I.App.account(); },
        practiceLookup: function (t) { return I.PracticeService ? I.PracticeService.lookup(t) : Promise.reject({status: 0, message: "Could not load this."}); },
        practiceSize: function (t) { return I.PracticeService ? I.PracticeService.size(t) : Promise.reject({status: 0, message: "Could not load this."}); },
        freshState: function () { return I.App.state({fresh: true}); }, practiceState: function () { return I.App.practiceState({maxAgeMs: 60000}); },
        paper: function () { return I.PracticePage ? I.PracticePage.orders() : null; }, Tools: I.ToolsModel,
        More: I.StockSections, Candles: I.CandleChart, Portfolio: I.PortfolioService, Markets: I.Markets,   // the full stock drawer and the market picker of the look-up (stage 9b, part 4)
        setInterval: function (f, ms) { return window.setInterval(f, ms); }, clearInterval: function (h) { window.clearInterval(h); },
        setTimeout: function (f, ms) { return window.setTimeout(f, ms); }, clearTimeout: function (h) { window.clearTimeout(h); }}));
    }
  }
})();
