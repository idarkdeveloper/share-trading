// The practice account's sections (stage 9b, part 1), drawn inside the Portfolio page while Practice is the account shown: the account's figures, its positions (with the stop
// editor, Close and "What if I sell?"), the paper order, the waiting orders, what a stop-loss sold, and the three account actions. The model (practice-model.js) decides every
// word, every request body and every figure; the practice service is the only way out, and it can reach the practice side alone. Rules this file keeps (each is pinned by a test):
//  - nothing is sent when the sections are drawn, when a box is typed in, or when a stock is looked up; a look-up and a suggested size are reads, asked when the ticker box is
//    left or a button is pressed, and an answer for a ticker that is no longer the one typed is dropped;
//  - a send goes: the model's confirmation (when it has one) in the shell's own dialog, then ONE request, then the model's outcome in a status line, then, when the outcome says
//    so, a fresh read of the practice account. Nothing is ever sent again by itself: after "Not known" the account is read again and no control offers to repeat the send;
//  - one send at a time for the whole page: while one is out (or a confirmation is open) every control that sends is off and a press sends nothing. The mark of a request that
//    is out is kept outside the page, per service, so a page drawn while it is out keeps its controls off and reads the account again when it ends;
//  - the engine's second questions (a buy its filters hold back, a copy that was already made) open the model's second confirmation, and only its Confirm sends once more;
//  - a refusal is shown in the engine's own words, unchanged; while trading is stopped the six sends the engine would refuse are off with the reason in words, and cancel, a
//    stop and the sale preview stay usable;
//  - an answer that lands after the page was left, or after the account was switched, draws nothing;
//  - every engine text is escaped; no money figure is worked out here.
//  - a hand-off (stage 9b, part 2): when the address names a stock to buy or sell ("buy=SYM" or "sell=SYM", with or without "shares=N") the order form is filled from it
//    ONCE, when the sections are drawn, and those parameters are taken out of the address at once, so a refresh fills nothing again. The tools model reads them: a value
//    it refuses fills nothing. Filling sends nothing and asks nothing; the form says so, and the order still needs its button and its confirmation;
//  - the same order path serves a recommendation card on the AI research page (the `orders` part of what create returns): no sections are drawn, the body is the one the
//    research model built, and everything else is the path above (the same confirmation, second question, stopped state, one send at a time and the same mark).
// create(deps) is for tests; the page is made for the browser by make(), which the Portfolio page calls when Practice is the account shown, and its order path alone by
// orders(), which the AI research page calls. deps:
//   Practice (the practice service), Model (practice-model.js), now(), readPractice(opts) the shell's shared read of the practice state, shellView() the shell's view of the stop,
//   onShellView(fn) -> off, ask(options) a confirmation (resolves true only when confirmed), cancelAsk(), and for the hand-off address() the address as text and
//   setAddress(params) which writes this page's address with those parameters and no page change (both may be missing: then no hand-off is read).
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's own objects: it finds the scripts this file uses, builds deps, and makes the sections.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function browserDeps(parts) {
    var App = parts.App;
    return Object.freeze({
      Practice: parts.Practice, Model: parts.Model,
      now: function () { return Date.now(); },
      readPractice: function (opts) { return App.practiceState(opts); },
      shellView: function () { return App.shellView(); },
      onShellView: function (fn) { return App.onShellView(fn); },
      ask: function (options) { return parts.Dialog.open(options); },
      cancelAsk: function () { parts.Dialog.cancelOpen(); },
      address: function () { return String(window.location.hash); },
      setAddress: function (params) { return parts.Address.replace("portfolio", params, window.history); }
    });
  }
  var NEEDED = ["App", "PracticeService", "PracticeModel", "ConfirmationDialog", "Section", "MetricCard", "Format", "Address", "ToolsModel"];
  function make() {
    if (typeof window === "undefined" || !window.IDEV || !NEEDED.every(function (n) { return !!window.IDEV[n]; })) return null;
    return create(browserDeps({Practice: window.IDEV.PracticeService, Model: window.IDEV.PracticeModel, Dialog: window.IDEV.ConfirmationDialog, App: window.IDEV.App, Address: window.IDEV.Address}));
  }
  function orders() { var made = make(); return made ? made.orders : null; }
  function publish(api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.PracticePage = api; } }
  //#endregion registration
  var Sec = link("Section", "../components/section.js"), Metric = link("MetricCard", "../components/metric-card.js"), F = link("Format", "../components/format.js");
  var Table = link("DataTable", "../components/data-table.js"), Tools = link("ToolsModel", "./tools-model.js"), Addr = link("Address", "../state/address.js");

  var SLOTS = ["pr-stats", "pr-positions", "pr-order", "pr-waiting", "pr-sales", "pr-account"];
  var TITLES = {"pr-stats": "Practice account", "pr-positions": "Practice positions", "pr-order": "Place a paper order", "pr-waiting": "Waiting orders", "pr-sales": "Sold by stop-loss",
    "pr-account": "Practice account actions"};
  var TONES = ["profit", "loss", "warning", "info", "flat", "none"];
  // the word said before a result, so its tone is never a colour alone ("" where the model's own sentence already begins with it)
  var RESULT_WORDS = {filled: "Done", waiting: "Waiting", cancelled: "Done", saved: "Done", sold: "Done", reset: "Done", copied: "Done", refused: "Refused", unknown: "", notSent: "",
    confirmFilter: "Not placed", confirmCopy: "Not copied"};
  var READ_AGAIN = "Read the practice account again", LOOK_FAILED = "Could not look this up.", SIZE_FAILED = "Could not work out a size.", NO_SIZE = "The engine suggests no size for this stock.";
  var STOP_DEFAULT = "Default: a new stock gets a trailing stop, a held stock keeps its stop";
  var HANDOFF_KEYS = ["buy", "sell", "shares"];   // the address parameters of a hand-off: read once, then taken out of the address
  var POLL_MAX_AGE_MS = 30000;   // a repaint of the header reads the practice account again only when what is held is older than this

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function esc(v) { return F.esc(F.shown(v)); }
  function raw(v) { return F.esc(typeof v === "string" ? v : ""); }   // a value typed by the person, put back into its box as it was
  function tone(t) { return TONES.indexOf(t) >= 0 ? t : "none"; }
  function words(e) { return isObj(e) && isNum(e.status) && e.status >= 400 && e.status <= 499 && typeof e.message === "string" && F.shown(e.message) !== F.NA ? e.message : null; }

  // ---- the request that is out: kept outside every page, one mark per service, because the sections are made again each time the page is shown --------------------------
  var MARKS = typeof WeakMap === "function" ? new WeakMap() : null, ALONE = null;
  function newMark() { return {out: null, subs: []}; }
  function markFor(svc) {
    if (MARKS && svc !== null && (typeof svc === "object" || typeof svc === "function")) { var m = MARKS.get(svc); if (!m) { m = newMark(); MARKS.set(svc, m); } return m; }
    return ALONE || (ALONE = newMark());
  }

  // ---- drawing: every function returns markup made of fixed text and escaped values ------------------------------------------------------------------------------------
  function section(id, o) {
    var p = {id: id, title: TITLES[id]};
    Object.keys(o).forEach(function (k) { p[k] = o[k]; });
    return Sec.html(p).replace("<h2 id=", '<h2 tabindex="-1" id=');
  }
  // o: {act, fk, label, cls, off, pressed (true | false | undefined), sym, id}
  function button(o) {
    return '<button type="button" class="' + (o.cls || "ov-button") + '" data-pr-act="' + o.act + '" data-fk="' + esc(o.fk) + '"' +
      (o.sym !== undefined ? ' data-sym="' + esc(o.sym) + '"' : "") + (o.id !== undefined ? ' data-id="' + esc(o.id) + '"' : "") + (o.v !== undefined ? ' data-v="' + esc(o.v) + '"' : "") +
      (o.pressed === true || o.pressed === false ? ' aria-pressed="' + (o.pressed ? "true" : "false") + '"' : "") + (o.off ? " disabled" : "") + ">" + esc(o.label) + "</button>";
  }
  function resultHtml(r) {
    if (!r) return '<p class="pr-result" role="status"></p>';
    var word = typeof r.word === "string" && r.word !== "" ? '<span class="pr-result-word">' + esc(r.word) + ":</span> " : "";
    return '<p class="pr-result" role="status" data-tone="' + tone(r.tone) + '" data-kind="' + esc(r.kind) + '">' + word + '<span class="pr-result-text">' + esc(r.text) + "</span></p>";
  }
  function whyHtml(text) { return text ? '<p class="pr-why" data-tone="warning">' + esc(text) + "</p>" : ""; }
  function seg(labelId, label, act, choices, chosen) {
    return '<div class="pr-field"><span class="pr-label" id="' + labelId + '">' + esc(label) + '</span><div class="pr-seg" role="group" aria-labelledby="' + labelId + '">' +
      choices.map(function (c) { return button({act: act, fk: act + ":" + c[0], label: c[1], cls: "pr-segbtn", pressed: c[0] === chosen, v: c[0]}); }).join("") + "</div></div>";
  }
  function field(id, label, control, extra) { return '<div class="pr-field' + (extra && extra.wide ? " pr-field-wide" : "") + '"><label for="' + id + '">' + esc(label) + "</label>" + control + (extra && extra.after ? extra.after : "") + "</div>"; }
  function textBox(id, name, value, mode, more) {
    return '<input id="' + id + '" type="text" inputmode="' + mode + '" autocomplete="off" spellcheck="false" data-pr-field="' + name + '" data-fk="f:' + name + '" value="' + raw(value) + '"' + (more || "") + ">";
  }
  function select(id, name, options, chosen) {
    return '<select id="' + id + '" data-pr-field="' + name + '" data-fk="f:' + name + '">' + options.map(function (o) {
      return '<option value="' + esc(o[0]) + '"' + (o[0] === chosen ? " selected" : "") + ">" + esc(o[1]) + "</option>";
    }).join("") + "</select>";
  }
  function stopOptions(Model, withDefault) {
    var out = withDefault ? [["", STOP_DEFAULT]] : [];
    Model.STOP_TYPES.forEach(function (t) { out.push([t, Model.STOP_LABELS[t]]); });
    return out;
  }

  // ---- the sections ----------------------------------------------------------------------------------------------------------------------------------------------------------
  function create(deps) {
    var Practice = deps.Practice, Model = deps.Model, mark = markFor(Practice);
    var alive = false, gen = 0, root = null, state = null, lastHtml = {}, readSeq = 0, applied = 0, shownSeq = null, reading = 0, offShell = null, me = null;
    var onClick = null, onInput = null, onChange = null, onScroll = null, dialog = false;
    var draft = null, problem = "", look = null, size = null, open = null, results = {}, views = null, filled = "", outside = null;

    function newDraft() { return {symbol: "", side: "buy", mode: "amount", size: "", priceType: "market", limitPrice: "", validity: "day", stopType: "", stopValue: ""}; }
    function now() { return deps.now(); }
    function slot(name) { return root ? root.querySelector('[data-slot="' + name + '"]') : null; }
    function byKey(el, key) {
      var all = el && typeof el.querySelectorAll === "function" ? el.querySelectorAll("[data-fk]") : [];
      for (var i = 0; i < all.length; i++) if (all[i].getAttribute("data-fk") === key) return all[i];
      return null;
    }
    // A slot is written only when its markup changed. The control that had the focus keeps it (and a text box its caret), found again by its key.
    function put(name, html) {
      var el = slot(name);
      if (!el || lastHtml[name] === html) return;
      var doc = el.ownerDocument || null, act = doc ? doc.activeElement : null, key = null, a = null, b = null;
      if (act && typeof act.getAttribute === "function" && typeof el.contains === "function" && el.contains(act)) {
        key = act.getAttribute("data-fk");
        try { a = act.selectionStart; b = act.selectionEnd; } catch (e) { a = b = null; }
      }
      lastHtml[name] = html; el.innerHTML = html;
      if (key) {
        var again = byKey(el, key);
        if (again && again.disabled !== true && typeof again.focus === "function") {
          again.focus();
          if (isNum(a) && isNum(b) && typeof again.setSelectionRange === "function") { try { again.setSelectionRange(a, b); } catch (e) { /* not a text box */ } }
        }
      }
    }
    // after an action: the control that was pressed, else the one named instead (its panel closed), else the section's heading
    function focusOn(name, key, alt) {
      var el = slot(name), c = key ? byKey(el, key) : null;
      if (!(c && c.disabled !== true) && alt) c = byKey(el, alt);
      if (c && c.disabled !== true && typeof c.focus === "function") { c.focus(); return; }
      var h = el ? el.querySelector("h2") : null;
      if (h && typeof h.focus === "function") h.focus();
    }

    // ---- what the controls may do now ----------------------------------------------------------------------------------------------------------------------------------
    function stopped() {
      var v = null;
      try { v = deps.shellView(); } catch (e) { v = null; }
      var st = isObj(state) && state.ok === true && isObj(state.data) ? state.data : null;
      return (isObj(v) && v.halted === true) || (st !== null && isObj(st.halt));
    }
    function locked() { return mark.out !== null || dialog; }
    function stoppable(action) { return Model.STOPPED_ACTIONS.indexOf(action) >= 0; }
    function off(action) { return locked() || (stoppable(action) && stopped()); }
    // a control that sends: off while a request is out or a confirmation is open, and (for the six) while trading is stopped; the one whose request is out says so
    function sendButton(action, o) {
      var b = {act: o.act, fk: o.fk, cls: o.cls, sym: o.sym, id: o.id, off: off(action) || o.off === true};
      b.label = mark.out !== null && mark.out.fk === o.fk && mark.out.owner === me ? "Sending…" : o.label;
      return button(b);
    }
    function stoppedWhy(actions) { return stopped() && actions.some(stoppable) ? whyHtml(Model.STOPPED_REASON) : ""; }
    function busyWhy() { return mark.out !== null && mark.out.owner !== me ? whyHtml(Model.BUSY_REASON) : ""; }

    // ---- the account's figures -----------------------------------------------------------------------------------------------------------------------------------------
    function errorBody(message, withButton) {
      return '<p class="section-error">' + esc(message) + "</p>" + (withButton ? '<div class="pr-actions">' + button({act: "reload", fk: "reload", label: READ_AGAIN}) + "</div>" : "");
    }
    function statsBody(v) {
      var total = v.stats.filter(function (s) { return s.supplied === true && s.key === "total"; })[0], tiles = "";
      if (total) {
        tiles += Metric.html({label: total.label, value: total.value, sub: "Practice money", tone: "none"});
        if (total.cash !== F.NA) tiles += Metric.html({label: "Cash", value: total.cash, sub: "Practice money", tone: "none"});
        if (total.sinceStart !== F.NA) tiles += Metric.html({label: "Since start", value: total.sinceStart + (total.sinceStartPct !== F.NA ? " (" + total.sinceStartPct + ")" : ""), sub: "Charges included", tone: total.sinceStartTone});
      }
      // the totals of the open positions: the engine's own figures, or Not available with its reason; left out when the engine sends none at all (an older engine)
      v.stats.forEach(function (s) {
        if (s.key === "total" || (s.supplied !== true && s.unavailable !== true)) return;
        var pct = s.supplied === true && typeof s.pct === "string" && s.pct !== F.NA ? s.pct : null;   // the engine's own percentage; MetricCard escapes the whole value
        tiles += Metric.html({label: s.label, value: pct === null ? s.value : s.value + " (" + pct + ")", sub: s.sub, tone: s.tone});
      });
      var tax = v.tax === null ? "" : '<div class="pr-tax"><p><span class="pr-tax-title">' + esc(v.tax.title) + " (" + esc(v.tax.year) + "):</span> " + esc(v.tax.text) +
        (v.tax.leftOut ? " " + esc(v.tax.leftOut) : "") + '</p><p class="pr-fine">' + esc(v.tax.disclaimer) + "</p></div>";
      return (tiles ? '<div class="pr-tiles">' + tiles + "</div>" : '<p class="pr-fine">The engine sent no account figures.</p>') + tax +
        '<p class="pr-fine">' + (v.asOf ? esc(v.asOf) + " · " : "") + esc(Model.PRACTICE_ONLY) + "</p>" + busyWhy();
    }

    // ---- the positions, the stop editor and "What if I sell?" ----------------------------------------------------------------------------------------------------------
    function stopPanel(row) {
      var o = open, needs = o.type === "fixed" || o.type === "percent";
      var note = o.type === "trailing" ? Model.TRAILING_NOTE : o.type === "none" ? Model.NONE_NOTE : "";
      return '<div class="pr-panel" data-pr-panel="stop"><h3>Stop-loss for ' + esc(row.symbol) + '</h3><div class="pr-form">' +
        field("pr-se-type", "Stop-loss type", select("pr-se-type", "se-type", stopOptions(Model, false), o.type)) +
        (needs ? field("pr-se-value", o.type === "fixed" ? "Stop price" : "% below buy price", textBox("pr-se-value", "se-value", o.value, "decimal")) : "") + "</div>" +
        (note ? '<p class="pr-fine">' + esc(note) + "</p>" : "") + '<p class="pr-problem" role="alert">' + raw(o.problem) + "</p>" +
        '<div class="pr-actions">' + sendButton("stop", {act: "stop-save", fk: "se:save", label: "Save stop", sym: row.symbol}) + button({act: "panel-close", fk: "se:close", label: "Cancel"}) + "</div></div>";
    }
    function sellBar() {
      var o = open, v = o.preview === null ? null : Model.sellPreview(o.preview, o.shares), rule = v ? v.sell : null;
      var label = rule && rule.allowed ? "Sell " + F.number(rule.shares) + " in practice" : "Sell in practice";
      var reason = rule && !rule.allowed ? rule.reason : rule === null && o.loading !== true ? "Show the preview first." : "";
      return sendButton("sell", {act: "sell", fk: "sp:sell", label: label, cls: "ov-button pr-danger", sym: o.symbol, off: !(rule && rule.allowed)}) +
        button({act: "panel-close", fk: "sp:close", label: "Close"}) + (reason ? '<span class="pr-reason">' + esc(reason) + "</span>" : "") + stoppedWhy(["sell"]);
    }
    function previewHtml() {
      var o = open;
      if (o.loading === true) return '<p class="pr-fine">Working it out…</p>';
      if (o.failure) return resultHtml(o.failure);
      if (o.preview === null) return "";
      var v = Model.sellPreview(o.preview, o.shares);
      if (v.state !== "ready") return '<p class="section-error">' + esc(v.message) + "</p>";
      return '<dl class="pr-preview">' + v.stats.map(function (s) {
        return '<div class="pr-pv"><dt>' + esc(s.label) + '</dt><dd><span class="pr-pv-value" data-tone="' + tone(s.tone) + '">' + esc(s.value) + '</span><span class="pr-pv-sub">' + esc(s.sub) + "</span></dd></div>";
      }).join("") + '</dl><p class="pr-fine">' + esc(v.basis) + "</p>" + v.lines.map(function (l) { return '<p class="pr-fine">' + esc(l) + "</p>"; }).join("") +
        '<p class="pr-fine pr-disclaimer">' + esc(v.disclaimer) + "</p>";
    }
    function sellPanel(row) {
      var o = open;
      return '<div class="pr-panel" data-pr-panel="sell"><h3>What if I sell ' + esc(row.symbol) + '?</h3><div class="pr-form">' +
        field("pr-sp-shares", "Shares of " + row.symbol + " to sell (you hold " + row.shares + ")", textBox("pr-sp-shares", "sp-shares", o.shares, "numeric")) +
        '<div class="pr-field"><label class="pr-check" for="pr-sp-held"><input id="pr-sp-held" type="checkbox" data-pr-field="sp-held" data-fk="f:sp-held"' + (o.held ? " checked" : "") + "> Held more than a year</label></div>" +
        '<div class="pr-field pr-field-end">' + sendButton("preview", {act: "preview", fk: "sp:preview", label: o.preview === null ? "Show the preview" : "Preview again", sym: row.symbol}) + "</div></div>" +
        '<p class="pr-problem" role="alert">' + raw(o.problem) + '</p><p class="pr-fine">' + esc(Model.PREVIEW_NOTE) + '</p><div data-pr-preview>' + previewHtml() + "</div>" +
        '<div class="pr-actions" data-pr-sellbar>' + sellBar() + '</div><p class="pr-fine">' + esc(Model.PRACTICE_ONLY) + "</p></div>";
    }
    function positionsBody(v) {
      var cols = v.columns.filter(function (c) { return c.key !== "invested"; });   // the engine sends no invested amount: the column is left out rather than filled with "Not available"
      var head = "<tr>" + cols.map(function (c) { return '<th scope="col" data-align="' + (c.align === "right" ? "right" : "left") + '">' + esc(c.label) + "</th>"; }).join("") + '<th scope="col">Actions</th></tr>';
      var body = v.rows.map(function (r) {
        var marks = [r.copiedText, r.heldText, r.band].filter(function (m) { return typeof m === "string" && m !== ""; }).map(function (m) { return '<span class="pr-mark">' + esc(m) + "</span>"; }).join("");
        var name = r.href ? '<a class="pr-sym" href="' + esc(r.href) + '">' + esc(r.symbol) + "</a>" : '<span class="pr-sym">' + esc(r.symbol) + "</span>";
        var acts = !r.usable ? "" :
          sendButton("preview", {act: "sell-open", fk: "pos:" + r.symbol + ":sell", label: "What if I sell?", sym: r.symbol}) +
          button({act: "stop-open", fk: "pos:" + r.symbol + ":stop", label: "Edit stop", sym: r.symbol}) +
          (r.canClose ? sendButton("close", {act: "close", fk: "pos:" + r.symbol + ":close", label: "Close", cls: "ov-button pr-danger", sym: r.symbol}) : "");
        var cells = {
          stock: '<td data-label="Stock"><div class="pr-stock">' + name + marks + "</div></td>",
          shares: '<td data-label="Shares" data-align="right">' + esc(r.shares) + "</td>", buy: '<td data-label="Buy price" data-align="right">' + esc(r.buy) + "</td>",
          price: '<td data-label="Current price" data-align="right">' + esc(r.price) + "</td>", value: '<td data-label="Value now" data-align="right">' + esc(r.value) + "</td>",
          pl: '<td data-label="Profit or loss" data-align="right" data-tone="' + tone(r.plTone) + '">' + esc(r.pl) + "</td>",
          stop: '<td data-label="Stop-loss" class="pr-stopcell">' + esc(r.stop) + (r.atStopText ? ' <span class="pr-atstop">' + esc(r.atStopText) + "</span>" : "") + "</td>"
        };
        var line = "<tr>" + cols.map(function (c) { return cells[c.key] || "<td></td>"; }).join("") + '<td data-label="Actions" class="pr-acts"><div class="pr-rowacts">' + acts + "</div></td></tr>";
        if (open !== null && open.symbol === r.symbol) line += '<tr class="pr-panel-row"><td colspan="' + (cols.length + 1) + '">' + (open.kind === "stop" ? stopPanel(r) : sellPanel(r)) + "</td></tr>";
        return line;
      }).join("");
      return '<p class="pr-fine">' + esc(v.countText) + " · " + esc(v.stopsNote) + "</p>" + stoppedWhy(["close", "sell"]) + resultHtml(results["pr-positions"]) +
        '<div class="table-box pr-table" tabindex="0" role="region" aria-label="Practice positions"><table><caption class="ov-sr">Practice positions</caption><thead>' + head + "</thead><tbody>" + body + "</tbody></table></div>";
    }

    // ---- the paper order -------------------------------------------------------------------------------------------------------------------------------------------------
    function lookupHtml() {
      if (look === null) return "";
      if (look.state === "loading") return "Looking up " + esc(look.symbol) + "…";
      if (look.state === "error") return esc(look.message);
      var d = look.data, name = typeof d.name === "string" && F.shown(d.name) !== F.NA ? d.name : null;
      var out = esc(look.symbol) + (name ? " · " + esc(name) : "") + (isNum(d.price) ? " · latest price " + esc(F.inr(d.price)) : "");
      if (d.view_only === true) out += " · " + esc(Model.VIEW_ONLY);
      if (d.filter_block === true) out += '<span class="pr-held-back"> The buy filters hold this stock back' + (Array.isArray(d.filter_reasons) && d.filter_reasons.length ? ": " + d.filter_reasons.map(esc).join("; ") : "") + ".</span>";
      return out;
    }
    function sizeHtml() {
      if (size === null) return "";
      if (size.state === "loading") return "Working out a size for " + esc(size.symbol) + "…";
      if (size.state === "error") return esc(size.message);
      var d = size.data;
      if (!isNum(d.qty) || !(d.qty > 0)) return esc(NO_SIZE);
      return "Suggested for " + esc(size.symbol) + ": " + esc(F.number(d.qty)) + (d.qty === 1 ? " share" : " shares") + (isNum(d.notional) ? ", about " + esc(F.inr(d.notional)) : "") +
        (isNum(d.stop) ? " · stop " + esc(F.inr(d.stop)) : "") + (typeof d.basis === "string" && F.shown(d.basis) !== F.NA ? " · " + esc(d.basis) : "");
    }
    function orderBody() {
      var d = draft, buy = d.side === "buy", limit = d.priceType === "limit", needsStop = d.stopType === "fixed" || d.stopType === "percent";
      var form = field("pr-f-symbol", "Ticker", textBox("pr-f-symbol", "symbol", d.symbol, "text", ' maxlength="20" autocapitalize="characters"'), {wide: true, after: '<p class="pr-lookup" role="status" data-pr-lookup>' + lookupHtml() + "</p>"}) +
        seg("pr-l-side", "Side", "side", [["buy", "Buy"], ["sell", "Sell"]], d.side) +
        seg("pr-l-mode", "Size by", "mode", [["amount", "Amount"], ["shares", "Shares"]], d.mode) +
        field("pr-f-size", d.mode === "shares" ? "Number of shares" : "Amount in rupees", '<div class="pr-withbtn">' + textBox("pr-f-size", "size", d.size, d.mode === "shares" ? "numeric" : "decimal") +
          button({act: "size", fk: "order:size", label: "Suggest a size", off: size !== null && size.state === "loading"}) + "</div>", {wide: true, after: '<p class="pr-lookup" role="status" data-pr-size>' + sizeHtml() + "</p>"}) +
        seg("pr-l-ptype", "Price", "ptype", [["market", "Market"], ["limit", "Limit"]], d.priceType) +
        (limit ? field("pr-f-limit", "Limit price", textBox("pr-f-limit", "limitPrice", d.limitPrice, "decimal")) + field("pr-f-validity", "Valid", select("pr-f-validity", "validity", [["day", "Today only"], ["gtc", "Until cancelled"]], d.validity)) : "") +
        (buy ? field("pr-f-stop", "Stop-loss", select("pr-f-stop", "stopType", stopOptions(Model, true), d.stopType), {wide: true}) +
          (needsStop ? field("pr-f-stopv", d.stopType === "fixed" ? "Stop price" : "% below buy price", textBox("pr-f-stopv", "stopValue", d.stopValue, "decimal")) : "") : "");
      var view = look !== null && look.state === "ready" && look.data.view_only === true;
      return '<div class="pr-order"><div class="pr-form">' + form + '</div><div class="pr-side"><p class="pr-problem" role="alert" data-pr-problem>' + raw(problem) + "</p>" + stoppedWhy(["order"]) +
        '<div class="pr-actions">' + sendButton("order", {act: "order", fk: "order:submit", label: buy ? "Place paper buy" : "Place paper sell", cls: "pr-primary"}) + "</div>" + resultHtml(results["pr-order"]) + "</div></div>" +
        (filled ? '<p class="pr-filled" role="status" data-pr-filled>' + esc(filled) + "</p>" : "") +
        '<p class="pr-fine">' + esc(Model.orderNote(d.priceType, d.side)) + "</p>" + (buy ? '<p class="pr-fine">' + esc(Model.STOP_APPLIES) + "</p>" : "") +
        (view ? '<p class="pr-fine">' + esc(Model.VIEW_ONLY) + "</p>" : "") + '<p class="pr-fine">' + esc(Model.PRACTICE_ONLY) + "</p>";
    }

    // ---- waiting orders, stop-loss sales, the account actions ----------------------------------------------------------------------------------------------------------
    function stockCell(r, under) {
      return '<td data-label="Stock"><div class="pr-stock">' + (r.href ? '<a class="pr-sym" href="' + esc(r.href) + '">' + esc(r.symbol) + "</a>" : '<span class="pr-sym">' + esc(r.symbol) + "</span>") +
        (under ? '<span class="pr-under">' + esc(under) + "</span>" : "") + "</div></td>";
    }
    function waitingBody(v) {
      var head = "<tr>" + v.columns.map(function (c) { return '<th scope="col" data-align="' + (c.align === "right" ? "right" : "left") + '">' + esc(c.label) + "</th>"; }).join("") + '<th scope="col">Actions</th></tr>';
      var body = v.rows.map(function (r) {
        return "<tr>" + stockCell(r, "Placed " + r.placed) + '<td data-label="Side">' + esc(r.side) + '</td><td data-label="Limit" data-align="right">' + esc(r.limitWords) + '</td><td data-label="Size" data-align="right">' + esc(r.size) +
          '</td><td data-label="Valid">' + esc(r.valid) + '</td><td data-label="Status" data-tone="' + tone(r.statusTone) + '">' + esc(r.status) + (r.note ? ' <span class="pr-under">' + esc(r.note) + "</span>" : "") + "</td>" +
          '<td data-label="Actions" class="pr-acts"><div class="pr-rowacts">' + (r.canCancel ? sendButton("cancel", {act: "cancel", fk: "wait:" + r.id, label: "Cancel", id: r.id}) : "") + "</div></td></tr>";
      }).join("");
      return '<p class="pr-fine">' + esc(v.note) + "</p>" + resultHtml(results["pr-waiting"]) + (v.rows.length ?
        '<div class="table-box pr-table" tabindex="0" role="region" aria-label="Waiting orders"><table><caption class="ov-sr">Waiting orders</caption><thead>' + head + "</thead><tbody>" + body + "</tbody></table></div>"
        : '<div class="section-empty"><p>' + esc(v.emptyMessage) + "</p></div>");
    }
    function salesBody(v) {
      var head = "<tr>" + v.columns.map(function (c) { return '<th scope="col" data-align="' + (c.align === "right" ? "right" : "left") + '">' + esc(c.label) + "</th>"; }).join("") + "</tr>";
      var body = v.rows.map(function (r) {
        return "<tr>" + stockCell(r, r.time) + '<td data-label="Profit or loss after charges" data-align="right" data-tone="' + tone(r.plTone) + '">' + esc(r.pl) + '</td><td data-label="Shares" data-align="right">' + esc(r.shares) +
          '</td><td data-label="Sold at" data-align="right">' + esc(r.sold) + '</td><td data-label="Bought at" data-align="right">' + esc(r.bought) + '</td><td data-label="Stop">' + esc(r.stop) + "</td></tr>";
      }).join("");
      return (v.rows.length ? '<p class="pr-fine">' + esc(v.countText) + '</p><div class="table-box pr-table" tabindex="0" role="region" aria-label="Sold by stop-loss"><table><caption class="ov-sr">Sold by stop-loss</caption><thead>' +
        head + "</thead><tbody>" + body + "</tbody></table></div>" : '<div class="section-empty"><p>Nothing has been sold by a stop-loss.</p></div>') + '<p class="pr-fine">' + esc(v.footnote) + "</p>";
    }
    function accountBody() {
      function item(html, text) { return '<div class="pr-acct">' + html + '<p class="pr-fine">' + esc(text) + "</p></div>"; }
      return stoppedWhy(["copy", "reset", "resetGroww"]) + resultHtml(results["pr-account"]) + '<div class="pr-accts">' +
        item(sendButton("copy", {act: "copy", fk: "acct:copy", label: "Copy Groww holdings into practice"}), "Adds your Groww holdings to the practice account at your real buy prices. Practice cash stays as it is.") +
        item(sendButton("reset", {act: "reset", fk: "acct:reset", label: "Reset practice account", cls: "ov-button pr-danger"}), "Back to the starting cash, with no positions.") +
        item(sendButton("resetGroww", {act: "reset-groww", fk: "acct:reset-groww", label: "Reset to match Groww", cls: "ov-button pr-danger"}), "Back to the starting cash plus a fresh copy of your Groww holdings.") +
        '</div><p class="pr-fine">' + esc(Model.PRACTICE_ONLY) + "</p>";
    }

    function drawAll() {
      if (!alive) return;
      if (outside !== null) { try { outside(); } catch (e) { /* the page that uses the order path could not draw: the path itself goes on */ } return; }   // no sections here: the user of the order path draws
      if (state === null) {
        ["pr-stats", "pr-positions", "pr-waiting", "pr-sales"].forEach(function (id) { put(id, section(id, {state: "loading"})); });
        views = null;
      } else {
        var t = now(), p = Model.portfolio(state, t), w = Model.waiting(state, t), s = Model.stopSales(state, t);
        views = {portfolio: p, waiting: w, sales: s};
        if (open !== null && !p.rows.some(function (r) { return r.symbol === open.symbol && r.usable; })) open = null;   // the position is gone: its panel goes with it
        if (p.state === "error") {
          put("pr-stats", section("pr-stats", {state: "ready", body: errorBody(p.message, true)}));
          put("pr-positions", section("pr-positions", {state: "ready", body: resultHtml(results["pr-positions"]) + errorBody(p.message, false)}));
        } else {
          put("pr-stats", section("pr-stats", {state: "ready", body: statsBody(p)}));
          put("pr-positions", section("pr-positions", {state: "ready", body: p.rows.length ? positionsBody(p) : resultHtml(results["pr-positions"]) + '<div class="section-empty"><p>' + esc(p.emptyMessage) + "</p></div>"}));
        }
        put("pr-waiting", section("pr-waiting", {state: "ready", body: w.state === "error" ? resultHtml(results["pr-waiting"]) + errorBody(w.message, false) : waitingBody(w)}));
        put("pr-sales", section("pr-sales", {state: "ready", body: s.state === "error" ? errorBody(s.message, false) : salesBody(s)}));
      }
      put("pr-order", section("pr-order", {state: "ready", body: orderBody()}));
      put("pr-account", section("pr-account", {state: "ready", body: accountBody()}));
      cue();
    }
    // a table wider than its box says so at its right edge (data-more="right"), as the other pages' tables do
    function cue() {
      var boxes = root && typeof root.querySelectorAll === "function" && Table && typeof Table.moreToRight === "function" ? root.querySelectorAll(".table-box") : [];
      for (var i = 0; i < boxes.length; i++) {
        var b = boxes[i];
        if (typeof b.setAttribute !== "function") continue;
        if (Table.moreToRight(b)) b.setAttribute("data-more", "right"); else if (typeof b.removeAttribute === "function") b.removeAttribute("data-more");
      }
    }
    // small writes that leave the boxes alone, so a caret is never moved by them
    function part(name, sel, html) { var el = slot(name), p = el ? el.querySelector(sel) : null; if (p) { p.innerHTML = html; lastHtml[name] = null; } }
    function paintProblem() { part("pr-order", "[data-pr-problem]", raw(problem)); }

    // ---- reading -------------------------------------------------------------------------------------------------------------------------------------------------------
    function reload(opts) {
      if (!alive) return Promise.resolve();
      var g = gen, s = ++readSeq, p;
      try { p = Promise.resolve(deps.readPractice(opts)); } catch (e) { p = Promise.reject(e); }
      reading++;
      return p.then(function (r) { return isObj(r) ? r : {ok: false, status: 0}; }, function () { return {ok: false, status: 0}; }).then(function (r) {
        if (!alive || g !== gen) return;   // left: this one draws nothing
        reading--;
        // An answer older than the one shown never replaces it: by the shell's own number of the read when it gives one, else by the order the reads began in.
        if (isNum(r.seq) && isNum(shownSeq) ? r.seq < shownSeq : s < applied) return;
        applied = Math.max(applied, s); if (isNum(r.seq)) shownSeq = r.seq;
        state = r; drawAll();
      });
    }
    function typedSymbol() { return draft.symbol.trim().toUpperCase(); }
    function lookUp() {
      var sym = typedSymbol(), g = gen;
      if (sym === "") { look = null; part("pr-order", "[data-pr-lookup]", ""); return; }
      if (look !== null && look.symbol === sym && look.state !== "error") return;   // already asked for this one
      var mine = look = {symbol: sym, state: "loading", data: null, message: ""}, p;
      part("pr-order", "[data-pr-lookup]", lookupHtml());
      try { p = Promise.resolve(Practice.lookup(sym)); } catch (e) { p = Promise.reject(e); }
      p.then(function (a) { return isObj(a) ? {state: "ready", data: a} : {state: "error", message: LOOK_FAILED}; }, function (e) { return {state: "error", message: words(e) || LOOK_FAILED}; }).then(function (r) {
        if (!alive || g !== gen || look !== mine) return;   // another ticker was typed since: this answer is dropped
        mine.state = r.state; mine.data = r.data || null; mine.message = r.message || "";
        drawAll();
      });
    }
    function suggestSize() {
      var check = Model.closeBody(draft.symbol), g = gen;
      if (!check.ok) { problem = check.problem; paintProblem(); return; }
      if (size !== null && size.state === "loading") return;
      if (Model.viewOnly(check.body.symbol)) { problem = Model.VIEW_ONLY; paintProblem(); return; }   // no size for a US, UK or Japan stock: nothing is asked
      var sym = check.body.symbol, mine = size = {symbol: sym, state: "loading", data: null, message: ""}, p;
      problem = ""; drawAll();
      try { p = Promise.resolve(Practice.size(sym)); } catch (e) { p = Promise.reject(e); }
      p.then(function (a) { return isObj(a) ? {state: "ready", data: a} : {state: "error", message: SIZE_FAILED}; }, function (e) { return {state: "error", message: words(e) || SIZE_FAILED}; }).then(function (r) {
        if (!alive || g !== gen || size !== mine) return;
        if (typedSymbol() !== sym) { size = null; drawAll(); return; }   // the ticker changed while it was asked: the answer is for another stock
        mine.state = r.state; mine.data = r.data || null; mine.message = r.message || "";
        if (r.state === "ready" && isNum(r.data.qty) && r.data.qty > 0) { draft.mode = "shares"; draft.size = String(r.data.qty); }
        drawAll(); focusOn("pr-order", "order:size");
      });
    }

    // ---- sending -------------------------------------------------------------------------------------------------------------------------------------------------------
    function tell(phase, but) { mark.subs.slice().forEach(function (f) { if (f === but) return; try { f(phase); } catch (e) { /* a page that cannot draw holds no other back */ } }); }
    function ask(conf) {
      var p;
      dialog = true;
      try { p = Promise.resolve(deps.ask(conf)); } catch (e) { p = Promise.resolve(false); }
      return p.then(function (yes) { dialog = false; return yes === true; }, function () { dialog = false; return false; });
    }
    function resultOf(out) { return {kind: out.kind, tone: out.tone, text: out.text, word: Object.prototype.hasOwnProperty.call(RESULT_WORDS, out.kind) ? RESULT_WORDS[out.kind] : ""}; }
    // spec: {action, section, fk, confirm (the model's dialog, or null), call() -> the one request, outcome(answer, failure) -> the model's outcome,
    //        second(outcome, failure) -> a spec for the model's second question or null, after(outcome, answer)}
    function send(spec) {
      if (!alive || locked() || (stoppable(spec.action) && stopped())) return;
      var g = gen;
      function mine() { return alive && g === gen; }
      function go(s) {
        if (!mine()) return;
        // another copy of these sections sent something while this one's confirmation was open: this one sends nothing, and says so
        if (mark.out !== null) { results[s.section] = {kind: "notSent", tone: "warning", text: "Nothing was sent. " + Model.BUSY_REASON, word: ""}; drawAll(); return; }
        mark.out = {fk: s.fk, owner: me};
        results = {};   // one result on the page at a time: what an earlier press said goes when a new request leaves
        tell("out");
        var p;
        try { p = Promise.resolve(s.call()); } catch (e) { p = Promise.reject(e); }
        p.then(function (a) { settle(s, a, null); }, function (e) { settle(s, null, e === null || e === undefined ? {} : e); });
      }
      function settle(s, answer, failure) {
        mark.out = null;
        if (!mine()) { tell("back"); return; }   // the page was left or the account switched: this answer draws nothing. A page that is shown now reads the account again.
        tell("back", me);   // (another copy of these sections, if one is shown, follows too)
        var out = s.outcome(answer, failure), next = (out.kind === "confirmFilter" || out.kind === "confirmCopy") && typeof s.second === "function" ? s.second(out, failure) : null;
        if (next) {
          ask(next.confirm).then(function (yes) {
            if (!mine()) return;
            if (yes) { go(next); return; }
            results[s.section] = resultOf(out); drawAll(); focusOn(s.section, s.fk, s.back);
          });
          drawAll();
          return;
        }
        if (typeof s.after === "function") s.after(out, answer);
        if (out.quiet !== true) results[s.section] = resultOf(out);
        drawAll(); focusOn(s.section, s.fk, s.back);
        if (out.refresh === true) reload({fresh: true});
      }
      if (!spec.confirm) { go(spec); return; }
      ask(spec.confirm).then(function (yes) {
        if (!mine()) return;   // left while the confirmation was open: nothing is sent
        if (!yes) { drawAll(); return; }   // (the dialog gave the focus back to the control that opened it)
        go(spec);
      });
    }
    function rowOf(sym) { return views && views.portfolio.rows.filter(function (r) { return r.symbol === sym && r.usable; })[0] || null; }

    // The one order path, for the form and for a recommendation card: the model's request from a draft, its confirmation, ONE request, and the engine's second question for a
    // buy its filters hold back. {ok: false, problem} when the model refuses the draft (then nothing is asked or sent), else {ok: true, spec} for send().
    function orderSpec(snap, found, section, fk, after) {
      var built = Model.order(snap, {lookup: found});
      if (!built.ok) return {ok: false, problem: built.problem};
      return {ok: true, spec: {action: "order", section: section, fk: fk, confirm: Model.confirmOrder(built.body, found),
        call: function () { return Practice.order(built.body); },
        outcome: function (a, e) { return Model.outcome("order", a, e); },
        second: function (out, failure) {
          var again = Model.order(snap, {lookup: found, override: true});
          if (!again.ok || out.kind !== "confirmFilter") return null;
          return {action: "order", section: section, fk: fk, confirm: Model.confirmFilter(built.body, failure), call: function () { return Practice.order(again.body); },
            outcome: function (a, e) { return Model.outcome("order", a, e); }, after: after};
        },
        after: after}};
    }
    function placeOrder() {
      var d = draft, snap = {symbol: d.symbol, side: d.side, amount: d.mode === "amount" ? d.size : "", shares: d.mode === "shares" ? d.size : "", priceType: d.priceType, limitPrice: d.limitPrice,
        validity: d.validity, stopType: d.stopType, stopValue: d.stopValue};
      var sym = typedSymbol(), found = look !== null && look.state === "ready" && look.symbol === sym ? look.data : null;
      var o = orderSpec(snap, found, "pr-order", "order:submit", cleared);
      if (!o.ok) { problem = o.problem; paintProblem(); return; }
      problem = ""; paintProblem();
      send(o.spec);
      function cleared(out) { if (out.kind === "filled" || out.kind === "waiting") { draft.size = ""; draft.limitPrice = ""; draft.stopType = ""; draft.stopValue = ""; size = null; filled = ""; } }
    }
    // A paper order from a recommendation card. body: {symbol, side, notional} as the research model built it; it is made into the request by the same model as the form's.
    // Returns the model's problem ("" when the order path took it: a confirmation is open, or nothing at all happened because a request is out or trading is stopped).
    function placeFrom(key, body) {
      var b = isObj(body) ? body : {}, fk = typeof key === "string" ? key : "";
      var o = orderSpec({symbol: b.symbol, side: b.side, amount: b.notional, shares: "", priceType: "market", limitPrice: "", validity: "day", stopType: "", stopValue: ""}, null, "card", fk, null);
      if (!o.ok) return o.problem;
      send(o.spec);
      return "";
    }
    // What the user of the order path draws from: whether a press would do nothing now, and what the last order said.
    function ordersView() {
      var out = mark.out, r = results.card || null;
      return {locked: locked(), stopped: stopped(), off: off("order"), sending: out !== null && out.owner === me && me !== null ? out.fk : null,
        busy: out !== null && out.owner !== me ? Model.BUSY_REASON : "", result: r};
    }
    function closePosition(sym) {
      var row = rowOf(sym), built = row ? Model.closeBody(row.symbol) : null;
      if (!row || !row.canClose || !built.ok) return;
      send({action: "close", section: "pr-positions", fk: "pos:" + row.symbol + ":close", confirm: Model.confirmClose(row), call: function () { return Practice.close(built.body); },
        outcome: function (a, e) { return Model.outcome("close", a, e); }});
    }
    function saveStop() {
      if (open === null || open.kind !== "stop") return;
      var built = Model.stopBody(open.symbol, open.type, open.value), sym = open.symbol;
      if (!built.ok) { open.problem = built.problem; drawAll(); return; }
      open.problem = "";
      send({action: "stop", section: "pr-positions", fk: "se:save", back: "pos:" + sym + ":stop", confirm: null, call: function () { return Practice.stop(built.body); },
        outcome: function (a, e) { return Model.outcome("stop", a, e, {symbol: sym}); },
        after: function (out) { if (out.kind === "saved" && open !== null && open.kind === "stop" && open.symbol === sym) open = null; }});
    }
    function preview() {
      if (open === null || open.kind !== "sell") return;
      var o = open, built = Model.previewBody(o.symbol, o.shares, o.heldTouched ? o.held : null, "practice");
      if (off("preview")) return;
      if (!built.ok) { o.problem = built.problem; drawAll(); return; }
      o.problem = ""; o.failure = null; o.preview = null; o.loading = true;
      send({action: "preview", section: "pr-positions", fk: "sp:preview", confirm: null, call: function () { return Practice.sellPreview(built.body); },
        outcome: function (a, e) {
          o.loading = false;
          if (e !== null || !isObj(a)) { o.failure = resultOf(Model.previewOutcome(e === null ? {} : e)); return {kind: "preview", quiet: true, refresh: false}; }
          o.preview = a;
          if (!o.heldTouched && typeof a.held_over_year === "boolean") o.held = a.held_over_year;
          return {kind: "preview", quiet: true, refresh: false};
        }});
      if (mark.out === null) { o.loading = false; drawAll(); }   // it could not go out (another request is out): nothing is asked, and the panel says nothing is being worked out
    }
    function sell() {
      if (open === null || open.kind !== "sell" || open.preview === null) return;
      var o = open, sym = o.symbol, built = Model.sellBody(o.preview, o.shares, o.heldTouched ? o.held : null);
      if (!built.ok) { o.problem = built.problem; drawAll(); return; }
      send({action: "sell", section: "pr-positions", fk: "sp:sell", back: "pos:" + sym + ":sell", confirm: Model.confirmSell(o.preview, o.shares), call: function () { return Practice.sell(built.body); },
        outcome: function (a, e) { return Model.outcome("sell", a, e); },
        after: function (out) { if (out.kind === "sold" && open === o) open = null; }});
    }
    function cancelOrder(id) {
      var built = Model.cancelBody(id);
      if (!built.ok) return;
      send({action: "cancel", section: "pr-waiting", fk: "wait:" + id, confirm: null, call: function () { return Practice.cancel(built.body); }, outcome: function (a, e) { return Model.outcome("cancel", a, e); }});
    }
    function reset() {
      send({action: "reset", section: "pr-account", fk: "acct:reset", confirm: Model.confirmReset(state), call: function () { return Practice.reset({}); }, outcome: function (a, e) { return Model.outcome("reset", a, e); }});
    }
    function resetGroww() {
      send({action: "resetGroww", section: "pr-account", fk: "acct:reset-groww", confirm: Model.confirmResetGroww(state), call: function () { return Practice.resetToGroww({}); },
        outcome: function (a, e) { return Model.outcome("resetGroww", a, e); }});
    }
    function copy() {
      var conf = Model.confirmCopy(state);
      send({action: "copy", section: "pr-account", fk: "acct:copy", confirm: conf, call: function () { return Practice.copyGroww(Model.copyBody(conf.again === true, {}).body); },
        outcome: function (a, e) { return Model.outcome("copy", a, e); },
        second: function (out, failure) {
          if (out.kind !== "confirmCopy") return null;
          return {action: "copy", section: "pr-account", fk: "acct:copy", confirm: Model.confirmCopyAgain(failure), call: function () { return Practice.copyGroww(Model.copyBody(true, {}).body); },
            outcome: function (a, e) { return Model.outcome("copy", a, e); }};
        }});
    }

    // ---- the controls ----------------------------------------------------------------------------------------------------------------------------------------------------
    function openPanel(kind, sym) {
      var row = rowOf(sym);
      if (!row) return;
      if (kind === "stop") open = {kind: "stop", symbol: row.symbol, type: row.edit.type, value: row.edit.value === null ? "" : String(row.edit.value), problem: ""};
      else open = {kind: "sell", symbol: row.symbol, shares: row.held === null ? "" : String(row.held), held: row.heldOverYear === true, heldTouched: false, preview: null, failure: null, loading: false, problem: ""};
      drawAll();
      if (kind === "sell") preview(); else focusOn("pr-positions", "f:se-type");
    }
    function press(b) {
      var act = b.getAttribute("data-pr-act"), sym = b.getAttribute("data-sym"), v = b.getAttribute("data-v"), key = b.getAttribute("data-fk");
      if (act === "side" && (v === "buy" || v === "sell")) { if (draft.side !== v) filled = ""; draft.side = v; problem = ""; drawAll(); focusOn("pr-order", key); }
      else if (act === "mode" && (v === "amount" || v === "shares")) { if (draft.mode !== v) { draft.mode = v; draft.size = ""; } problem = ""; drawAll(); focusOn("pr-order", key); }
      else if (act === "ptype" && (v === "market" || v === "limit")) { draft.priceType = v; problem = ""; drawAll(); focusOn("pr-order", key); }
      else if (act === "size") suggestSize();
      else if (act === "order") placeOrder();
      else if (act === "sell-open") { if (!off("preview")) openPanel("sell", sym); }
      else if (act === "stop-open") openPanel("stop", sym);
      else if (act === "panel-close") { var was = open; open = null; drawAll(); if (was) focusOn("pr-positions", "pos:" + was.symbol + (was.kind === "stop" ? ":stop" : ":sell")); }
      else if (act === "stop-save") saveStop();
      else if (act === "preview") preview();
      else if (act === "sell") sell();
      else if (act === "close") closePosition(sym);
      else if (act === "cancel") cancelOrder(b.getAttribute("data-id"));
      else if (act === "copy") copy();
      else if (act === "reset") reset();
      else if (act === "reset-groww") resetGroww();
      else if (act === "reload") { state = null; drawAll(); reload({fresh: true}).then(function () { focusOn("pr-stats", null); }); }
    }
    function fieldOf(e) { var t = e && e.target && typeof e.target.closest === "function" ? e.target.closest("[data-pr-field]") : null; return t ? {el: t, name: t.getAttribute("data-pr-field")} : null; }
    // typing: what was typed is kept, and nothing is asked or sent
    function typedIn(e) {
      var f = fieldOf(e);
      if (!f) return;
      var val = typeof f.el.value === "string" ? f.el.value : "";
      if (f.name === "symbol" || f.name === "size" || f.name === "limitPrice" || f.name === "stopValue") {
        draft[f.name] = val;
        if (f.name === "symbol" && look !== null && look.symbol !== typedSymbol()) { look = null; part("pr-order", "[data-pr-lookup]", ""); }
        if (f.name === "symbol" && filled !== "") { filled = ""; part("pr-order", "[data-pr-filled]", ""); }   // the note named the stock that was filled in: it goes when the box is typed in
        if (problem !== "") { problem = ""; paintProblem(); }
        lastHtml["pr-order"] = null;
      } else if (f.name === "se-value" && open !== null && open.kind === "stop") { open.value = val; lastHtml["pr-positions"] = null; }
      else if (f.name === "sp-shares" && open !== null && open.kind === "sell") { open.shares = val; part("pr-positions", "[data-pr-sellbar]", sellBar()); }
    }
    // a box that was left, a list or a tick that was changed
    function changed(e) {
      var f = fieldOf(e);
      if (!f) return;
      var val = typeof f.el.value === "string" ? f.el.value : "";
      if (f.name === "symbol") { draft.symbol = val; lookUp(); }
      else if (f.name === "validity") { draft.validity = val === "gtc" ? "gtc" : "day"; lastHtml["pr-order"] = null; }
      else if (f.name === "stopType") { draft.stopType = Model.STOP_TYPES.indexOf(val) >= 0 ? val : ""; draft.stopValue = ""; problem = ""; drawAll(); }
      else if (f.name === "se-type" && open !== null && open.kind === "stop") { open.type = Model.STOP_TYPES.indexOf(val) >= 0 ? val : "trailing"; open.value = ""; open.problem = ""; drawAll(); }
      else if (f.name === "sp-held" && open !== null && open.kind === "sell") { open.held = f.el.checked === true; open.heldTouched = true; open.preview = null; open.failure = null; drawAll(); }
    }

    function teardown() {
      var wasAsking = dialog;
      alive = false; gen++;
      if (offShell) { try { offShell(); } catch (e) { /* gone already */ } }
      if (me) { var i = mark.subs.indexOf(me); if (i >= 0) mark.subs.splice(i, 1); }
      if (root && onClick) root.removeEventListener("click", onClick);
      if (root && onInput) root.removeEventListener("input", onInput);
      if (root && onChange) root.removeEventListener("change", onChange);
      if (root && onScroll) root.removeEventListener("scroll", onScroll, true);
      root = onClick = onInput = onChange = onScroll = offShell = me = outside = null; dialog = false; state = null; views = null; open = null; look = null; size = null; filled = "";
      if (wasAsking) { try { deps.cancelAsk(); } catch (e) { /* closed already */ } }
    }

    // The hand-off: what the address asks the form to hold, read once. The three parameters leave the address whether or not they could be used, so nothing is filled twice
    // and a bad link does not stay in the address bar. Nothing is asked of the engine and nothing is sent.
    function takeHandoff() {
      if (typeof deps.address !== "function" || typeof deps.setAddress !== "function" || !Tools || !Addr) return null;
      var params = null, rest = {}, any = false;
      try { params = Addr.parse(deps.address()).params; } catch (e) { params = null; }
      if (!isObj(params)) return null;
      Object.keys(params).forEach(function (k) { if (HANDOFF_KEYS.indexOf(k) >= 0) any = true; else rest[k] = params[k]; });
      if (!any) return null;
      try { deps.setAddress(rest); } catch (e) { /* the address could not be written: the form is still filled once, for this drawing */ }
      return Tools.readHandoff(params);
    }
    function fillFrom(h) {
      if (!isObj(h)) return;
      var note = Tools.filledNote(h);
      if (typeof note !== "string") return;
      draft.symbol = h.symbol; draft.side = h.side;
      if (h.shares !== null) { draft.mode = "shares"; draft.size = String(h.shares); }
      filled = note;
    }

    // The order path with no sections (a recommendation card on the AI research page). changed() is called whenever what view() says may have changed.
    function start(changed) {
      teardown();
      alive = true; root = null; outside = typeof changed === "function" ? changed : function () {}; lastHtml = {}; state = null; draft = newDraft(); problem = ""; results = {}; readSeq = 0; applied = 0; shownSeq = null; reading = 0;
      me = function (phase) { if (!alive) return; drawAll(); if (phase === "back") reload({fresh: true}); };
      mark.subs.push(me);
      if (typeof deps.onShellView === "function") offShell = deps.onShellView(function () { if (alive) drawAll(); });   // a stop, or its release: the user of the path follows
    }

    function render(el) {
      teardown();
      alive = true; root = el; lastHtml = {}; state = null; draft = newDraft(); problem = ""; results = {}; readSeq = 0; applied = 0; shownSeq = null; reading = 0;
      var handed = takeHandoff();
      fillFrom(handed);
      el.innerHTML = '<div class="pr-page">' + SLOTS.map(function (s) { return '<div data-slot="' + s + '"></div>'; }).join("") + "</div>";
      onClick = function (e) {
        var b = e && e.target && typeof e.target.closest === "function" ? e.target.closest("button[data-pr-act]") : null;
        if (b && b.disabled !== true) press(b);
      };
      onInput = typedIn; onChange = changed; onScroll = cue;
      el.addEventListener("click", onClick); el.addEventListener("input", onInput); el.addEventListener("change", onChange);
      el.addEventListener("scroll", onScroll, true);   // scroll does not bubble; the capture phase sees a table box's own scrolling
      // another copy of these sections sent something, or its answer came: the controls follow, and what the account holds is read again
      me = function (phase) { if (!alive) return; drawAll(); if (phase === "back") reload({fresh: true}); };
      mark.subs.push(me);
      // the header was painted again (a stop, or its regular read): the controls follow, and the account is read again when what is held is old and nothing else is going on
      if (typeof deps.onShellView === "function") offShell = deps.onShellView(function () { if (alive && !locked() && reading === 0 && state !== null) reload({maxAgeMs: POLL_MAX_AGE_MS}); else if (alive) drawAll(); });
      drawAll();
      if (filled !== "") Promise.resolve().then(function () { if (alive && root === el) focusOn("pr-order", "f:size"); });   // after the shell's own focus move: the cursor goes to the amount or shares box
      return reload();
    }

    return {render: render, leave: teardown, orders: {start: start, stop: teardown, place: placeFrom, view: ordersView}};
  }

  publish({create: create, make: make, orders: orders, SLOTS: SLOTS.slice()});
})();
