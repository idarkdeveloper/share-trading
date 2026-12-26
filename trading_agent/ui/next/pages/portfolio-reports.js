// The Portfolio page's second half: the allocation, the news on the holdings, the three report cards (return, dividends, realised profit) and the
// Groww report import. It draws their sections, asks for their routes and wires the basis switch and the file chooser; the model (portfolio-model.js)
// decides every word and figure. portfolio.js owns the page (the holdings group, the chart, the actions) and passes in what is shared: its
// section drawing, focus handling, the current holdings model and whether the page is still showing. create(ctx) is called once per page instance.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  function lib(name, file) { return isNode ? require(file) : window.IDEV[name]; }
  var Metric = lib("MetricCard", "../components/metric-card.js"), Bars = lib("BarList", "../components/bar-list.js");
  var F = lib("Format", "../components/format.js");

  var GENERIC = "Could not load this.";
  var REPORT_IDS = ["pf-returns", "pf-dividends", "pf-realised"];
  var TONES = ["profit", "loss", "warning", "flat", "none"];
  function tone(t) { return TONES.indexOf(t) >= 0 ? t : "none"; }
  function esc(v) { return F.esc(F.shown(v)); }

  // ---- drawing ------------------------------------------------------------------------------------------------------------------
  function allocationBody(a, basis) {
    var tabs = '<div class="pf-tabs" role="group" aria-label="Share of">' + [["current", "Current value"], ["invested", "Invested"]].map(function (t) {
      return '<button type="button" data-basis="' + t[0] + '" aria-pressed="' + (t[0] === basis ? "true" : "false") + '">' + esc(t[1]) + "</button>";
    }).join("") + "</div>";
    return '<p class="ov-line">' + esc(a.summary) + "</p>" + tabs + '<div class="pf-alloc">' + [a.asset, a.cap, a.sector].map(function (l) { return Bars.html(l); }).join("") + "</div>" +
      a.notes.map(function (n) { return '<p class="ov-note">' + esc(n) + "</p>"; }).join("") + '<p class="ov-note">' + esc(a.definition) + "</p>";
  }

  function newsBody(m) {
    var items = m.items.map(function (n) {
      var title = n.href ? '<a class="pf-headline" href="' + esc(n.href) + '" target="_blank" rel="noopener noreferrer">' + esc(n.title) + "</a>" : '<span class="pf-headline">' + esc(n.title) + "</span>";
      var word = n.tag === "positive" ? "Positive" : n.tag === "negative" ? "Negative" : "Neutral";
      return '<li class="pf-news-item"><div class="pf-news-top"><span class="pf-sym">' + esc(n.symbol) + '</span>' + (n.change ? '<span class="pf-change" data-tone="' + tone(n.change.tone) + '">Day change ' + esc(n.change.text) + "</span>" : "") +
        '<span class="pf-tag" data-tag="' + n.tag + '">' + word + "</span></div>" + title + '<div class="pf-news-meta">' + esc(n.source ? n.source + " · " + n.time : n.time) + "</div></li>";
    }).join("");
    return '<p class="ov-note">News on your holdings is an input to your research, not a recommendation.</p>' + (m.note ? '<p class="ov-note">' + esc(m.note) + "</p>" : "") + (m.changeHidden ? '<p class="ov-note">The day change is not shown: it needs a fresh read of your holdings.</p>' : "") + '<ul class="pf-newslist">' + items + "</ul>";
  }

  function big(t) { return '<div class="pf-big" data-tone="' + tone(t.tone) + '">' + esc(t.text) + "</div>"; }
  function pairs(list) { return '<ul class="pf-pairs">' + list.map(function (x) { return "<li><span>" + x[0] + "</span><span>" + x[1] + "</span></li>"; }).join("") + "</ul>"; }
  function monthlyBody(m) {
    if (!m) return "";
    var head = '<h3 class="pf-sub">In rupees, after charges</h3>', note = function (t) { return '<p class="ov-note">' + esc(t) + "</p>"; };
    if (m.state !== "ready") return head + "<p class=\"ov-line\">No total yet.</p>" + m.why.map(note).join("") + (m.last ? note(m.last) : "");
    var fig = function (t) { return '<span data-tone="' + tone(t.tone) + '">' + esc(t.text) + "</span>"; };
    var rows = [["Your shares", fig(m.yours)], ["Same money in the " + esc(m.fundLabel) + " fund", fig(m.fund)]];
    if (m.month) rows.push(["Since " + esc(m.month.since), fig(m.month.change)]);
    m.helped.forEach(function (s) { rows.push(["Helped: " + esc(s.name), fig(s.lead)]); });
    m.hurt.forEach(function (s) { rows.push(["Hurt: " + esc(s.name), fig(s.lead)]); });
    m.large.forEach(function (s) { rows.push(["Large holding: " + esc(s.name), esc(s.share) + " of your shares"]); });
    return head + big(m.headline) + note("to " + m.to) + pairs(rows) +
      note("Helped and hurt are against the fund, before charges and dividends. Charges so far " + m.charges + ", dividends " + m.dividends + ". Before tax. Information only.") + m.notes.map(note).join("");
  }
  function returnsBody(r) {
    return big(r.headline) + '<p class="ov-note">a year, before charges · ' + esc(r.period) + " · " + esc(r.bought) + " bought" + (r.withDividends ? ", dividends included" : "") + "</p>" +
      pairs(r.rows.map(function (b) { return ["The same money in " + esc(b.label), '<span data-tone="' + tone(b.xirr.tone) + '">' + esc(b.xirr.text) + '</span> · <span data-tone="' + tone(b.gap.tone) + '">' + esc(b.gap.text) + "</span>"]; })) +
      (r.skipped ? '<p class="ov-note">' + esc(r.skipped) + "</p>" : "") + monthlyBody(r.monthly) + '<p class="ov-note">' + esc(r.imported) + "</p>";
  }
  function dividendsBody(d) {
    return '<div class="pf-big">' + esc(d.total) + '</div><p class="ov-note pf-gap">' + esc(d.line) + "</p>" + Bars.html(d.quarters) +
      (d.top.length ? '<p class="ov-note">Most from: ' + d.top.map(function (t) { return esc(t.company) + " " + esc(t.amount); }).join(" · ") + "</p>" : "") + '<p class="ov-note">' + esc(d.imported) + "</p>";
  }
  function realisedBody(r) {
    var st = r.stats;
    return big(st.realised) + '<p class="ov-note">realised, ' + esc(st.period) + "</p>" +
      pairs(st.split.map(function (x) { return [esc(x.name) + " (" + esc(plural(x.lots)) + ")", '<span data-tone="' + tone(x.pnl.tone) + '">' + esc(x.pnl.text) + "</span>"]; }).concat([["Charges paid", esc(r.charges.total)]])) +
      (r.charges.rows.length ? '<p class="ov-note">' + r.charges.rows.slice(0, 4).map(function (c) { return esc(c.name) + " " + esc(c.amount); }).join(" · ") + "</p>" : "") +
      '<p class="ov-note">Still held: ' + esc(st.held) + ". The split is by how long each lot was held, not tax advice.</p>" + '<p class="ov-note">' + esc(r.imported) + "</p>";
  }
  function plural(n) { return n + (n === 1 ? " lot" : " lots"); }

  function importBody(imp) {
    var off = imp.busy ? " disabled" : "";
    return '<p class="ov-note">Import the Dividend Report (PDF) or the Stocks P&amp;L report (xlsx) you downloaded from Groww. Only the table rows are kept. This is not an order and sends nothing to Groww.</p>' +
      '<div class="pf-actions"><button type="button" class="ov-button" data-action="choose-report"' + off + ">" + (imp.busy ? "Importing…" : "Choose a report") + "</button>" +
      '<input type="file" hidden accept=".pdf,.xlsx" data-import-file aria-label="Groww report file"' + off + "></div>" +
      '<p class="ov-note pf-import-msg" role="status" data-import-msg' + (imp.msg ? ' data-tone="' + tone(imp.tone) + '"' : "") + ">" + F.esc(imp.msg || "") + "</p>";
  }

  function binaryString(buf) {
    var bytes = new Uint8Array(buf), bin = "";
    for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return bin;
  }

  // ---- the section ------------------------------------------------------------------------------------------------------------------
  // ctx: deps ({Loader, Portfolio, Model, Toast}), alive(), gen(), model() (the holdings model), now(), slot(name), put(slot, html), draw(id, options),
  // failed(id), showLoading(id), focusHeading(slot), setFocus(id) (the section whose heading takes focus once it is drawn).
  function create(ctx) {
    var deps = ctx.deps, Portfolio = deps.Portfolio, Model = deps.Model, Toast = deps.Toast;
    var loaders = {}, anRes = null, newsRes = null, repRes = null, basis = "current", imp = {busy: false, msg: "", tone: "none"}, anSeq = 0, newsSeq = 0, repSeq = 0;

    function start() {
      loaders = {analysis: deps.Loader.create(), news: deps.Loader.create(), reports: deps.Loader.create()};
      anRes = newsRes = repRes = null; basis = "current"; imp = {busy: false, msg: "", tone: "none"};
    }
    function cancel() { Object.keys(loaders).forEach(function (k) { loaders[k].cancel(); }); }

    function drawAllocation() {
      if (!ctx.alive() || !anRes) return;
      var a = Model.analysis(anRes, basis);
      if (a.state === "error") { ctx.failed("pf-allocation"); return; }
      if (a.state === "empty") { ctx.draw("pf-allocation", a.retry ? {state: "error", message: a.message} : {state: "empty", message: a.message}); return; }
      ctx.draw("pf-allocation", {state: "ready", body: allocationBody(a, basis), freshness: Object.assign({}, Model.allocationFreshness(a.asOf, ctx.model()), {now: ctx.now()})});
    }

    function drawNews() {
      if (!ctx.alive() || !newsRes) return;
      var m = Model.news(newsRes, ctx.now(), {hideChange: !(ctx.model() && ctx.model().state === "ready" && ctx.model().freshness.state === "fresh")});
      if (m.state === "error") { ctx.failed("pf-news"); return; }
      if (m.state === "empty") { ctx.draw("pf-news", {state: "empty", message: m.message}); return; }
      ctx.draw("pf-news", {state: "ready", body: newsBody(m), freshness: {state: F.isTime(m.asOf) ? "fresh" : "unverified", asOf: m.asOf, now: ctx.now()}});
    }

    function drawReports() {
      if (!ctx.alive() || !repRes) return;
      var m = Model.reports(repRes, ctx.now());
      var parts = [["pf-returns", m.returns, returnsBody], ["pf-dividends", m.dividends, dividendsBody], ["pf-realised", m.realised, realisedBody]];
      parts.forEach(function (x) {
        if (x[1].state === "error") ctx.failed(x[0]);
        else if (x[1].state === "empty") ctx.draw(x[0], {state: "empty", message: x[1].message});
        else ctx.draw(x[0], {state: "ready", body: x[2](x[1])});
      });
      var t = m.realised.tile;
      ctx.put("pf-realised", Metric.html({label: t.label, value: t.value, sub: t.sub, tone: t.tone, icon: t.icon}));
    }

    function drawImport() { if (ctx.alive()) ctx.draw("pf-import", {state: "ready", body: importBody(imp)}); }

    function switchBasis(b) {
      if (b !== "current" && b !== "invested") return;
      basis = b; drawAllocation();
    }

    function importFailed(message) {
      imp = {busy: false, msg: message, tone: "loss"};
      Toast.show(message, "loss"); drawImport(); ctx.focusHeading("pf-import");
    }

    function startImport(f) {
      if (!ctx.alive() || imp.busy) return;
      var problem = Model.importCheck({name: f ? f.name : null, size: f ? f.size : null});
      if (problem) { imp = {busy: false, msg: problem, tone: "warning"}; drawImport(); return; }
      var g = ctx.gen(), send = typeof deps.btoa === "function" ? deps.btoa : (typeof btoa === "function" ? btoa : null);
      // a neutral name: the engine puts the name in its refusal sentence, and a Groww file name can hold the account number
      var name = /\.pdf$/i.test(f.name) ? "report.pdf" : "report.xlsx";
      imp = {busy: true, msg: "Sending the report…", tone: "none"}; drawImport();
      var read;
      try { read = Promise.resolve(f.arrayBuffer()); } catch (e) { read = Promise.reject(e); }
      read.then(function (buf) {
        if (!send) throw new Error("no encoder");
        return Portfolio.importReport(name, send(binaryString(buf)));
      }).then(function (answer) {
        if (!ctx.alive() || g !== ctx.gen()) return;
        var msg = Model.importResult(answer);
        imp = {busy: false, msg: msg, tone: "profit"};
        Toast.show(msg, "profit"); drawImport(); ctx.focusHeading("pf-import");
        loadReports();
      }, function (err) {
        if (!ctx.alive() || g !== ctx.gen()) return;
        // the engine's own words only from a real {status, message} failure; anything else (an unreadable file, an exception) is a plain sentence
        importFailed(err && typeof err === "object" && typeof err.status === "number" && typeof err.message === "string" && F.shown(err.message) !== F.NA ? err.message : GENERIC);
      });
    }

    function loadAnalysis() {
      var q = ++anSeq;
      return loaders.analysis.load({analysis: function () { return Portfolio.analysis(); }}).then(function (r) { if (r === null || !ctx.alive() || q !== anSeq) return; anRes = r; drawAllocation(); });
    }
    function loadNews() {
      var q = ++newsSeq;
      return loaders.news.load({news: function () { return Portfolio.news(); }}).then(function (r) { if (r === null || !ctx.alive() || q !== newsSeq) return; newsRes = r; drawNews(); });
    }
    function loadReports() {
      var q = ++repSeq;
      return loaders.reports.load({reports: function () { return Portfolio.reports(); }}).then(function (r) { if (r === null || !ctx.alive() || q !== repSeq) return; repRes = r; drawReports(); });
    }

    // the allocation and the news are built by the engine from the holdings it has already read, so they are asked only after the holdings settle
    function loadBuilt() { return Promise.all([loadAnalysis(), loadNews()]); }

    // a retry on one of this half's sections; false when the section is not one of them
    function retry(id) {
      if (id === "pf-allocation") { ctx.setFocus(id); ctx.draw(id, {state: "loading"}); loadAnalysis(); return true; }
      if (id === "pf-news") { ctx.setFocus(id); ctx.showLoading(id); loadNews(); return true; }
      if (REPORT_IDS.indexOf(id) >= 0) { ctx.setFocus(id); REPORT_IDS.forEach(function (x) { ctx.draw(x, {state: "loading"}); }); loadReports(); return true; }
      return false;
    }

    function chooseReport() {
      if (imp.busy) return;
      var el = ctx.slot("pf-import"), inp = el ? el.querySelector("input[data-import-file]") : null;
      if (inp && typeof inp.click === "function") inp.click();
    }

    // the file input's change event
    function onChange(e) {
      var t = e && e.target;
      if (!t || typeof t.getAttribute !== "function" || t.getAttribute("data-import-file") === null) return;
      var f = t.files && t.files[0] ? t.files[0] : null;
      try { t.value = ""; } catch (err) { /* a browser that refuses: the same file simply cannot be chosen twice in a row */ }   // so choosing the same file again still fires
      if (f) startImport(f);
    }

    return {start: start, cancel: cancel, drawAllocation: drawAllocation, drawImport: drawImport, loadBuilt: loadBuilt, loadAnalysis: loadAnalysis, loadNews: loadNews,
      loadReports: loadReports, retry: retry, switchBasis: switchBasis, chooseReport: chooseReport, onChange: onChange};
  }

  var api = {create: create};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.PortfolioReports = api; }
})();
