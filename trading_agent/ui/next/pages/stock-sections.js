// The further sections of the stock drawer (stage 9b, part 4) as HTML: performance, technicals, financials, shareholding, similar stocks, about the company, the labels on news and
// your Groww holding. It draws what stock-more-model.js says and nothing else: it reads nothing, keeps nothing and sends nothing. research-stock.js gets it as deps.More and owns
// the presses. Every text goes through Format's escape. A bar or a marker is a small SVG whose size is an attribute (the page's policy allows no inline style); the figure
// always stands beside it in words, so a bar is hidden from assistive tech. A similar stock is a plain link inside the shell, so the address changes and Back returns.
//   titles                                 {id: title} of the drawer's sections
//   sections(answer)                       -> {ids, lines}, the model's own
//   body(id, result, choice)               -> {state, message, body} of one section made from the stock answer; choice is {kind, quarter, link(symbol) -> an address or null}
//   note(result)                           -> the line about the industry P/E, or ""
//   news(items, result, busy, failed)      -> the list of headlines with the labels, its notes and "Read again"
//   holding(view)                          -> the holding section's body; view is {busy, model}
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var F = link("Format", "../components/format.js"), M = link("StockMoreModel", "./stock-more-model.js");

  var HOLDING_TITLE = "Your Groww holding (read-only)", HOLDING_ASK = "A press can use one of Groww's daily logins. Nothing here can change your holding.";
  var AGAIN_FAILED = "The news could not be read again.";
  var TITLES = {holding: HOLDING_TITLE};
  M.SECTIONS.forEach(function (s) { TITLES[s.id] = s.title; });
  var TONES = ["profit", "loss", "warning", "flat", "none"];

  function esc(v) { return F.esc(F.shown(v)); }
  function tone(t) { return ' data-tone="' + (TONES.indexOf(t) >= 0 ? t : "none") + '"'; }
  function para(t) { return t ? '<p class="rs-note">' + esc(t) + "</p>" : ""; }
  function facts(rows) { return '<dl class="rs-facts">' + rows.map(function (r) { return "<div><dt>" + esc(r.label) + "</dt><dd" + tone(r.tone) + ">" + esc(r.value) + "</dd></div>"; }).join("") + "</dl>"; }
  function outside(href, label) { return href ? '<a class="rs-link" href="' + F.esc(href) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + "</a>" : esc(label); }
  function percent(v) { return typeof v === "number" && isFinite(v) ? Math.max(0, Math.min(100, v)).toFixed(1) + "%" : null; }

  // A bar of 0 to 100, or nothing when its size is not known.
  function bar(width, kind) {
    var w = percent(width);
    return w === null ? "" : '<svg class="rs-bar" data-kind="' + kind + '" aria-hidden="true" focusable="false" height="6"><rect class="rs-bar-track" width="100%" height="6"></rect><rect class="rs-bar-fill" width="' + w + '" height="6"></rect></svg>';
  }
  function table(label, head, rows) {
    return '<div class="table-box rs-table rs-more-table" tabindex="0" role="region" aria-label="' + esc(label) + '"><table><caption class="ov-sr">' + esc(label) + "</caption><thead><tr>" +
      head.map(function (h) { return '<th scope="col">' + esc(h) + "</th>"; }).join("") + "</tr></thead><tbody>" + rows.map(function (r) { return "<tr>" + r.join("") + "</tr>"; }).join("") + "</tbody></table></div>";
  }
  function name(t) { return '<th scope="row">' + esc(t) + "</th>"; }
  function cell(html) { return "<td>" + html + "</td>"; }
  function choices(label, buttons) { return '<div class="chart-ranges rs-choices" role="group" aria-label="' + esc(label) + '">' + buttons.join("") + "</div>"; }
  function choice(attrs, on, text) { return '<button type="button" ' + attrs + ' aria-pressed="' + (on ? "true" : "false") + '">' + esc(text) + "</button>"; }

  function performance(m) {
    return m.ranges.map(function (r) {
      var at = percent(r.at);
      return '<div class="rs-range"><h3>' + esc(r.label) + '</h3><svg class="rs-track" aria-hidden="true" focusable="false" height="12"><rect class="rs-bar-track" y="4" width="100%" height="4"></rect>' +
        (at === null ? "" : '<circle cx="' + at + '" cy="6" r="5"></circle>') + '</svg><div class="rs-ends"><span>' + esc(r.lowLabel) + " <b>" + esc(r.low) + "</b></span><span>" + esc(r.highLabel) + " <b>" + esc(r.high) + "</b></span></div></div>";
    }).join("") + '<p class="rs-note">The marker is the last price between the two ends.</p>' + facts(m.rows.concat(m.circuit ? m.circuit.rows : [])) + para(m.circuit ? m.circuit.note : null) + para(m.currency);
  }

  function technicals(m) {
    return table("Technicals", ["Reading", "Value", "What it says"], m.rows.map(function (r) { return [name(r.label), cell(esc(r.value)), cell(r.note === null ? "" : esc(r.note))]; })) +
      para(m.asOf ? "From daily prices to " + m.asOf + ". Readings, not recommendations." : "Readings, not recommendations.");
  }

  // One amount of a period: the figure, the word when it is a loss, its bar, and the change from the period before it.
  function amount(value, loss, width, kind, change, changeTone, before) {
    return cell('<span class="rs-amount"' + (loss ? ' data-loss' : "") + ">" + esc(value) + (loss ? ' <b class="rs-loss-word">Loss</b>' : "") + "</span>" + bar(width, loss ? "loss" : kind) +
      (before ? '<span class="rs-change"' + tone(changeTone) + ">" + esc(change) + '</span> <span class="rs-from">from ' + esc(before) + "</span>" : ""));
  }
  function financials(m) {
    return choices("Period of the figures", m.kinds.map(function (k) { return choice('data-action="fin-kind" data-kind="' + k.id + '"' + (k.has ? "" : " disabled"), k.on, k.label); })) +
      table("Revenue and profit", ["Period", "Revenue", "Profit"], m.periods.map(function (p) {
        return [name(p.label), amount(p.revenue, false, p.width, "revenue", p.revenueChange, p.revenueTone, p.before), amount(p.profit, p.loss, p.profitWidth, "profit", p.profitChange, p.profitTone, p.before)];
      })) + para(m.currency) + "<h3>Growth</h3>" +
      table("Growth", ["Figure", "1 year", "3 years, a year"], m.growth.map(function (g) { return [name(g.label), "<td" + tone(g.yearTone) + ">" + esc(g.year) + "</td>", "<td" + tone(g.threeTone) + ">" + esc(g.three) + "</td>"]; })) +
      "<h3>Cash flow</h3>" + facts(m.cash.rows) + para(m.cash.note);
  }

  function shareholding(m) {
    return choices("Quarter", m.quarters.map(function (q) { return choice('data-action="quarter" data-quarter="' + q.index + '"', q.on, q.label); })) +
      table("Shareholding", ["Holder", "Share"], m.rows.map(function (r) { return [name(r.label), cell('<span class="rs-amount">' + esc(r.value) + "</span>" + bar(r.width, "revenue"))]; })) + para(m.note);
  }

  function similar(m, pick) {
    return table("Similar stocks", ["Stock", "Price", "Change"], m.rows.map(function (r) {
      var href = pick.link(r.symbol);
      return ['<th scope="row">' + (href === null ? esc(r.name) : '<a class="rs-link" href="' + F.esc(href) + '">' + esc(r.name) + "</a>") + ' <span class="rs-sym">' + esc(r.symbol) + "</span></th>", cell(esc(r.price)), "<td" + tone(r.tone) + ">" + esc(r.change) + "</td>"];
    })) + para("Stocks of the same industry. NSE prices. A name opens its page; Back returns here.");
  }

  function about(m) {
    return (m.summary ? '<p class="rs-about">' + esc(m.summary) + "</p>" : "") + facts(m.rows) + (m.website ? '<p class="rs-note">Website: ' + outside(m.website.link, m.website.text) + "</p>" : "");
  }

  var DRAW = {performance: performance, technicals: technicals, financials: financials, shareholding: shareholding, similar: similar, about: about};
  function body(id, result, pick) {
    var m = id === "financials" ? M.financials(result, pick.kind) : id === "shareholding" ? M.shareholding(result, pick.quarter) : M[id](result);
    if (m.state === "ready") return {state: "ready", body: DRAW[id](m, pick)};
    return m.state === "error" ? {state: "error"} : {state: "empty", message: m.message + (m.detail ? " (" + m.detail + ")" : "")};
  }

  function note(result) { return para(M.industryNote(result)); }

  // `items` are the drawer model's headlines ({title, link, source, when}); `raw` the engine's own, in the same order, which carry the labels.
  function news(items, result, line, busy, failed) {
    var raw = result && result.ok === true && result.data && Array.isArray(result.data.items) ? result.data.items.filter(function (i) { return i !== null && typeof i === "object" && !Array.isArray(i); }) : [], n = M.newsNote(result);
    return '<ul class="rs-news">' + items.map(function (i, k) {
      var l = M.labels(raw[k]);
      return "<li>" + (i.link ? '<a href="' + F.esc(i.link) + '" target="_blank" rel="noopener noreferrer">' + esc(i.title) + "</a>" : esc(i.title)) + '<div class="rs-meta">' + esc(i.source) + " · " + esc(i.when) + "</div>" +
        (l === null ? "" : '<div class="rs-label-words"' + tone(l.tone) + ">" + l.words.map(esc).join(" · ") + "</div>") + "</li>";
    }).join("") + "</ul>" + para(line) + para(n.note) + (failed ? '<p class="rs-note" role="status">' + esc(AGAIN_FAILED) + "</p>" : "") +
      (n.again ? '<div class="rs-actions"><button type="button" class="ov-button" data-action="news-again"' + (busy ? ' aria-disabled="true"' : "") + ">" + (busy ? "Reading…" : "Read again") + "</button></div>" : "");
  }

  function holding(view) {
    var m = view.model, out = m === null ? "" : m.state === "ready" ? m.rows.map(facts).join("") : '<p class="rs-held">' + esc(m.message) + "</p>";
    return '<div data-holding role="status">' + out + (m === null ? "" : para(m.note)) + "</div>" + para(m === null ? "Not read until you press. " + HOLDING_ASK : HOLDING_ASK) +
      '<div class="rs-actions"><button type="button" class="ov-button" data-action="show-holding"' + (view.busy ? ' aria-disabled="true"' : "") + ">" + (view.busy ? "Reading…" : m === null ? "Show my holding" : "Read my holding again") + "</button></div>";
  }

  publish("StockSections", Object.freeze({titles: Object.freeze(TITLES), sections: M.sections, body: body, note: note, news: news, holding: holding, holdingOf: M.holding}));
})();
