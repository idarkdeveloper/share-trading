// The Screener page's drawing (stage 8b). Pure: from a frozen 'ctx' of what the page holds (the engine's answer, the view, the model's own rows, heads and presets) it
// builds the HTML of the four sections, and it turns a click, a change or a key on one of its controls into a plain action the page performs. It holds no service, sends nothing and
// reads no clock. Every engine text (names, industries, flags, the engine's error words, the market's note) goes through F.esc here.
//   headHtml(ctx) / presetsHtml(ctx) / filtersHtml(ctx) / tableHtml(ctx)   the HTML of sc-head, sc-presets, sc-filters and sc-table (a Section each)
//   actionOf(target, kind, event)                                          {type, more} for a control of those sections, or null
// ctx: view, answer (the engine's answer or null), failure (the failed read or null), reading, head, rm (the model's rows), cols, presets, markets, marketId, halted, draft,
// filterMsg, moveNote, now. Controls: button[data-market], select[data-field="universe"], button[data-preset], input[data-field="q"], the add-filter row (data-field f-col, f-op,
// f-val, f-val2, f-bool; button[data-action="add-filter"]), button[data-remove], button[data-action="clear-filters"], button[data-action="columns"], button[data-sort-key],
// button[data-retry="sc-table"].
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var F = link("Format", "../components/format.js"), Sec = link("Section", "../components/section.js");
  var Spark = link("Sparkline", "../components/sparkline.js");

  var NA = F.NA, SPARK_POINTS = 30;
  var FOOTNOTE = "Returns include dividends. A figure Yahoo has not given shows Not available and never matches a filter. This page only reads market data: nothing here places an order.";
  var STOPPED = "Trading is stopped for the real account. The Screener only reads market data, so it still works.";
  var OPS = {num: [">", ">=", "<", "<=", "=", "between"], pct: [">", ">=", "<", "<=", "=", "between"], text: ["is", "contains"], bool: ["="], stock: ["contains"]};
  var OP_LABEL = {">": "is above", ">=": "is at least", "<": "is below", "<=": "is at most", "=": "equals", between: "is between", is: "is", contains: "contains"};
  var HELD_COLUMNS = ["mom_score", "mom_eligible"];   // the columns that wait for the whole list
  var FULL_LABEL = ["price", "mom_score", "mom_eligible"];   // these headings keep their whole label (the currency, "in this list")

  function esc(v) { return F.esc(F.shown(v)); }
  function attr(v) { return F.esc(v === null || v === undefined ? "" : v); }
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

  // ---- sc-head -----------------------------------------------------------------------------------------------------------------
  function cityOf(tz) {
    var t = typeof tz === "string" ? tz.slice(tz.lastIndexOf("/") + 1).replace(/_/g, " ") : "";
    return t;
  }
  function marketLine(m) {
    if (!isObj(m)) return "";
    var bits = [];
    if (F.shown(m.note) !== NA) bits.push(esc(m.note));
    if (m.open === true || m.open === false) {
      var where = (F.shown(m.local) !== NA ? esc(m.local) + (cityOf(m.tz) ? " " + esc(cityOf(m.tz)) : "") : "") + (F.shown(m.ist) !== NA ? (F.shown(m.local) !== NA ? ", " : "") + esc(m.ist) + " IST" : "");
      bits.push((m.open ? "Open now" : "Closed now") + (where ? " (" + where + ")" : "") + ". Open or closed counts weekdays only, with no holiday list.");
    }
    if (F.shown(m.pence_note) !== NA) bits.push(esc(m.pence_note));
    if (F.shown(m.benchmark) !== NA) bits.push("Benchmark " + esc(m.benchmark) + ".");
    return bits.length ? '<p class="sc-market-line" data-role="market">' + bits.join(" ") + "</p>" : "";
  }

  // a list of 100 stocks or more is read only when asked for: what it costs, and one button that is off while its read is out
  function loadHtml(c) {
    if (!c.gate) return "";
    return '<div class="sc-load" data-role="load"><p class="sc-note">' + esc(c.loadNote) + '</p><button type="button" class="ov-button" data-action="load-list"' + (c.reading ? ' disabled aria-disabled="true"' : "") + ">Load this list</button></div>";
  }
  function headHtml(c) {
    var h = c.head, picked = c.markets.filter(function (m) { return m.id === c.marketId; })[0] || c.markets[0];
    var buttons = c.markets.map(function (m) {
      return '<button type="button" class="sc-btn sc-market" data-market="' + attr(m.id) + '" aria-pressed="' + (m.id === c.marketId ? "true" : "false") + '">' + esc(m.label) +
        ' <span class="sc-exch">' + esc(m.exchange) + "</span></button>";
    }).join("");
    var options = picked.lists.map(function (k) { return '<option value="' + attr(k) + '"' + (k === c.spec.list ? " selected" : "") + ">" + esc(c.titleOf(k)) + "</option>"; }).join("");
    var shown = c.answer !== null && h.state !== "failed" && h.state !== "sample";
    var count = shown && c.rm.total > 0 ? ' · <span class="sc-n">' + c.rm.matched + " of " + c.rm.total + " stocks match</span>" : "";
    var notes = h.notes && h.notes.length ? '<ul class="sc-notes" data-role="notes">' + h.notes.map(function (n) { return "<li>" + esc(n) + "</li>"; }).join("") + "</ul>" : "";
    return '<div class="sc-controls"><div class="sc-markets" role="group" aria-label="Market">' + buttons + "</div>" +
      '<label class="sc-field"><span class="sc-label">List</span><select data-field="universe">' + options + "</select></label></div>" + loadHtml(c) +
      '<p class="sc-count" data-role="count"><strong>' + esc(h.title) + "</strong>" + count + "</p>" +
      (h.progress ? '<p class="sc-progress" data-role="progress" role="status">' + esc(h.progress) + "</p>" : "") +
      (h.warning ? '<p class="sc-warning" data-role="warning" data-tone="warning">' + esc(h.warning) + "</p>" : "") +
      notes + (c.halted ? '<p class="sc-stopped" data-role="stopped">' + esc(STOPPED) + "</p>" : "") + marketLine(c.market);
  }

  // ---- sc-presets --------------------------------------------------------------------------------------------------------------
  function presetsHtml(c) {
    var chosen = c.presets.filter(function (p) { return p.id === c.spec.preset; })[0] || null;
    var all = '<button type="button" class="sc-btn sc-preset" data-preset="all" aria-pressed="' + (c.spec.preset === "" ? "true" : "false") + '">All</button>';
    var list = c.presets.map(function (p) {
      return '<button type="button" class="sc-btn sc-preset" data-preset="' + attr(p.id) + '" aria-pressed="' + (p.id === c.spec.preset ? "true" : "false") + '">' + esc(p.label) +
        (typeof p.count === "number" ? ' <span class="sc-n">(' + p.count + ")</span>" : "") + "</button>";
    }).join("");
    return '<div class="sc-preset-row" role="group" aria-label="Presets">' + all + list + "</div>" + (chosen ? '<p class="sc-note" data-role="preset-note">' + esc(chosen.note) + "</p>" : "");
  }

  // ---- sc-filters --------------------------------------------------------------------------------------------------------------
  function filterColumns(c) {
    return c.columns.filter(function (x) { return x.key !== "symbol" && (c.indian || !x.india) && (!x.tv || c.tvOn); });
  }
  function opsOf(col) { return OPS[col.type] || []; }
  function filtersHtml(c) {
    var cols = filterColumns(c), d = c.draft, col = cols.filter(function (x) { return x.key === d.col; })[0] || null, ops = col === null ? [] : opsOf(col);   // no column chosen (or the chosen one is gone): none is put in its place
    var op = ops.indexOf(d.op) >= 0 ? d.op : ops[0];
    var colOptions = (col === null ? '<option value="" selected>Choose a column</option>' : "") + cols.map(function (x) { return '<option value="' + attr(x.key) + '"' + (col !== null && x.key === col.key ? " selected" : "") + ">" + esc(c.labelOf(x, c.market)) + "</option>"; }).join("");
    var opOptions = col === null ? '<option value="" selected>Choose a column first</option>' : ops.map(function (o) { return '<option value="' + attr(o) + '"' + (o === op ? " selected" : "") + ">" + esc(OP_LABEL[o]) + "</option>"; }).join("");
    var value;
    if (col !== null && col.type === "bool") value = '<label class="sc-field"><span class="sc-label">Value</span><select data-field="f-bool"><option value="1"' + (d.bool !== "0" ? " selected" : "") + '>Yes</option><option value="0"' + (d.bool === "0" ? " selected" : "") + ">No</option></select></label>";
    else {
      var hint = col === null ? "choose a column first" : col.type === "pct" ? "percent number, 5 for 5%" : col.type === "num" ? "number" : "text";
      value = '<label class="sc-field"><span class="sc-label">Value</span><input type="text" data-field="f-val" value="' + attr(d.val) + '" autocomplete="off" maxlength="40" placeholder="' + attr(hint) + '"></label>' +
        (op === "between" ? '<label class="sc-field"><span class="sc-label">and</span><input type="text" data-field="f-val2" value="' + attr(d.val2) + '" autocomplete="off" maxlength="40" placeholder="' + attr(hint) + '"></label>' : "");
    }
    var chips = c.spec.filters.map(function (f, i) {
      var t = c.describe(f);
      return '<li><button type="button" class="sc-chip" data-remove="' + i + '" aria-label="Remove filter: ' + attr(t) + '">' + esc(t) + ' <span aria-hidden="true">×</span></button></li>';
    }).join("");
    return '<div class="sc-search-row"><label class="sc-field sc-search"><span class="sc-label">Search by name or ticker</span><input type="text" data-field="q" value="' + attr(c.spec.q) +
      '" maxlength="40" autocomplete="off"></label></div>' +
      '<div class="sc-add" role="group" aria-label="Add a filter"><label class="sc-field"><span class="sc-label">Column</span><select data-field="f-col">' + colOptions + "</select></label>" +
      '<label class="sc-field"><span class="sc-label">Comparison</span><select data-field="f-op">' + opOptions + "</select></label>" + value +
      '<button type="button" class="ov-button sc-addbtn" data-action="add-filter">Add filter</button></div>' +
      '<p class="sc-msg" data-role="filter-msg" role="status">' + (c.filterMsg ? esc(c.filterMsg) : "") + "</p>" +
      (c.moveNote ? '<p class="sc-note" data-role="move-note" role="status">' + esc(c.moveNote) + "</p>" : "") +
      (chips ? '<ul class="sc-chips">' + chips + '</ul><button type="button" class="ov-button" data-action="clear-filters">Clear all</button>' : "");
  }

  // ---- sc-table ----------------------------------------------------------------------------------------------------------------
  function headCell(col, c) {
    var on = c.rm.sort && c.rm.sort.key === col.key, dir = on ? (c.rm.sort.dir === "desc" ? "descending" : "ascending") : "";
    var label = FULL_LABEL.indexOf(col.key) >= 0 ? c.labelOf(col, c.market) : col.short;
    var off = HELD_COLUMNS.indexOf(col.key) >= 0 && !c.loaded;   // the momentum score is not shown until the whole list is in, so it cannot be sorted by: said, not silently ignored
    var title = off ? c.waiting : col.tip;
    return '<th scope="col" data-col="' + attr(col.key) + '" data-align="' + (col.type === "num" || col.type === "pct" ? "right" : "left") + '"' + (on ? ' aria-sort="' + dir + '"' : "") + '><button type="button" class="sort" data-sort-key="' +
      attr(col.key) + '"' + (off ? ' aria-disabled="true"' : "") + (title ? ' title="' + attr(title) + '"' : "") + ">" + esc(label) + (on ? ' <span class="sort-mark" aria-hidden="true">' + (dir === "descending" ? "▼" : "▲") + "</span>" : "") + "</button></th>";
  }
  function stockCell(r) {
    var chips = r.badges.map(function (b) { return '<span class="sc-badge">' + esc(b) + "</span>"; }).join("") + (r.note ? '<span class="sc-badge sc-badge-note">' + esc(r.note) + "</span>" : "");
    var sub = [r.name, r.industry].filter(function (x) { return x !== ""; }).join(" · ");
    // the symbol on its own line (the full symbol in title when a narrow screen cuts it to "…"), the badges after it (on a phone, in a line of their own inside the column's width), the name last
    return '<td class="sc-stock" data-col="symbol"><span class="sc-sym" title="' + attr(r.display) + '">' + esc(r.display) + "</span>" + (chips ? '<span class="sc-badges">' + chips + "</span>" : "") + (sub ? '<span class="sc-name">' + esc(sub) + "</span>" : "") + "</td>";
  }
  function rowHtml(r, c) {
    var spark = r.spark.length >= 2 ? Spark.html({values: r.spark.slice(-SPARK_POINTS), label: "Last " + SPARK_POINTS + " closing prices of " + r.display}) : '<span class="spark-none">No chart</span>';
    var cells = c.cols.map(function (col) {
      var cell = r.cells[col.key], wait = cell.text === c.waiting;
      return '<td data-col="' + attr(col.key) + '" data-align="' + (col.type === "num" || col.type === "pct" ? "right" : "left") + '"' + (cell.tone && cell.tone !== "none" ? ' data-tone="' + attr(cell.tone) + '"' : "") + (cell.text === "Could not be read" ? ' data-unread="true"' : "") + (wait ? ' data-wait="true"' : "") + ">" + esc(cell.text) + "</td>";
    }).join("");
    return '<tr tabindex="0" data-symbol="' + attr(r.symbol) + '" aria-label="' + attr(r.display + ": open details") + '"' + (r.failed ? ' data-failed="true"' : "") + ">" + stockCell(r) + '<td class="sc-spark" data-col="spark">' + spark + "</td>" + cells + "</tr>";
  }
  function tableBox(c) {
    var stockCol = c.columns[0], caption = "Stocks in " + c.head.title;
    var headRow = headCell(stockCol, c) + '<th scope="col" data-col="spark">30 days</th>' + c.cols.map(function (col) { return headCell(col, c); }).join("");
    return '<div class="table-box sc-table" tabindex="0" role="region" aria-label="' + attr(caption) + '"><table><caption class="ov-sr">' + esc(caption) + "</caption><thead><tr>" + headRow + "</tr></thead><tbody>" +
      c.rm.rows.map(function (r) { return rowHtml(r, c); }).join("") + "</tbody></table></div>";
  }
  function retrySection(c, message, reason) {
    var html = Sec.html({id: "sc-table", title: c.title, state: "error", message: message, retry: true});
    var extra = reason ? '<p class="sc-reason" data-role="reason">' + esc(reason) + "</p>" : "";
    return html.replace('<button type="button" class="section-retry"', extra + '<button type="button" class="section-retry"');
  }
  function tableHtml(c) {
    var h = c.head, title = c.title;
    if (c.answer === null && c.failure === null) return c.reading ? Sec.html({id: "sc-table", title: title, state: "loading"})
      : Sec.html({id: "sc-table", title: title, state: "ready", body: '<p class="sc-empty">Nothing is loaded yet. Press "Load this list" to read it.</p>'});
    if (c.answer === null) return retrySection(c, "Could not load this. Try again.", F.shown(c.failure.message) !== NA ? c.failure.message : "");
    if (h.state === "failed") return retrySection(c, h.message, "");   // the list itself is dead: the engine's own words
    if (h.state === "sample") return Sec.html({id: "sc-table", title: title, state: "empty", message: h.message});
    if (h.state === "empty") return Sec.html({id: "sc-table", title: title, state: "empty", message: h.message});
    var stale = "";
    if (c.refreshFailed) {   // the last read failed: the rows of the read before stay, and one button reads again (never by itself)
      var why = c.failure && F.shown(c.failure.message) !== NA ? '<p class="sc-reason" data-role="reason">' + esc(c.failure.message) + "</p>" : "";
      stale = '<div class="sc-refresh" data-role="refresh-failed" role="status"><p>Could not refresh at ' + esc(F.ist(c.refreshFailed.at, c.now)) + ". The figures are from the read before.</p>" + why +
        '<button type="button" class="section-retry" data-retry="sc-table"' + (c.reading ? ' disabled aria-disabled="true">Reading…' : ">Retry") + "</button></div>";
    }
    var body;
    if (c.answer.rows.length === 0) body = h.stopped ? '<p class="sc-empty">No stocks yet. The list stopped filling after a failed read; Retry continues.</p>' : '<p class="sc-empty">No stocks yet. The list is still being read; the table fills in as they arrive.</p>';
    else if (c.rm.rows.length === 0) body = '<p class="sc-empty">No stock matches these filters. Clear a filter or the search to see more.</p>';
    else body = tableBox(c);
    var tools = '<div class="sc-tools"><button type="button" class="ov-button" data-action="columns" aria-pressed="' + (c.spec.all ? "true" : "false") + '">All columns</button>' +
      '<button type="button" class="ov-button" data-action="export-csv"' + (c.exportable ? "" : ' disabled aria-disabled="true"') + ">Export CSV</button></div>";
    var held = c.rm.heldNote ? '<p class="sc-note" data-role="held-note">' + esc(c.rm.heldNote) + "</p>" : "";
    var fresh = h.fresh && c.answer.rows.length > 0 ? '<p class="sc-fresh" data-role="fresh">' + esc(h.fresh) + "</p>" : "";
    return Sec.html({id: "sc-table", title: title, state: "ready", body: stale + tools + held + body + fresh + '<p class="sc-foot" data-role="footnote">' + esc(FOOTNOTE) + "</p>"});
  }

  // ---- what a control means ----------------------------------------------------------------------------------------------------
  function actionOf(t, kind, e) {
    if (!t || typeof t.closest !== "function") return null;
    var el;
    if (kind === "click") {
      if ((el = t.closest("button[data-market]"))) return {type: "market", value: el.getAttribute("data-market")};
      if ((el = t.closest("button[data-preset]"))) return {type: "preset", value: el.getAttribute("data-preset")};
      if ((el = t.closest("button[data-sort-key]"))) return el.getAttribute("aria-disabled") === "true" ? null : {type: "sort", value: el.getAttribute("data-sort-key")};
      if ((el = t.closest("button[data-remove]"))) return {type: "remove", value: Number(el.getAttribute("data-remove"))};
      if ((el = t.closest("button[data-retry]"))) return el.getAttribute("data-retry") === "sc-table" && el.disabled !== true ? {type: "retry"} : null;
      if ((el = t.closest("button[data-action]"))) return el.disabled === true ? null : {type: el.getAttribute("data-action")};
      if ((el = t.closest("tr[data-symbol]"))) return {type: "row", value: el.getAttribute("data-symbol"), el: el};   // a row opens the stock's details
      return null;
    }
    if (kind === "change") {
      if ((el = t.closest("select[data-field]"))) { var f = el.getAttribute("data-field"); return {type: f === "universe" ? "list" : "draft", field: f, value: el.value}; }
      return null;
    }
    if (kind === "input") {
      if ((el = t.closest("input[data-field]"))) { var g = el.getAttribute("data-field"); return {type: g === "q" ? "q" : "draft", field: g, value: el.value}; }
      return null;
    }
    if (kind === "keydown" && e && e.key === "Enter" && (el = t.closest("input[data-field]")) && /^f-val2?$/.test(el.getAttribute("data-field"))) return {type: "add-filter"};
    if (kind === "keydown" && e && (e.key === "Enter" || e.key === " ") && t.tagName === "TR" && (el = t.closest("tr[data-symbol]"))) return {type: "row", value: el.getAttribute("data-symbol"), el: el};   // the row itself has focus
    return null;
  }

  var api = {headHtml: headHtml, presetsHtml: presetsHtml, filtersHtml: filtersHtml, tableHtml: tableHtml, actionOf: actionOf, opsOf: opsOf, filterColumns: filterColumns, STOPPED: STOPPED, FOOTNOTE: FOOTNOTE};
  publish("ScreenerTable", api);
})();
