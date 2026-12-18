// The Screener's stock details (stage 8b), drawn in the shell's drawer (the one with its own Stop). Pure: from what ScreenerModel.drawer says about one row it builds the HTML of the
// drawer's body; it holds no service, sends nothing and reads no clock. Every figure is the engine's own field already formatted by the model, the line is the stored closes drawn as
// they are (no colour by direction, no low, no high), and the only way on is a link to the stock page in AI research (Indian stocks) or the model's note that there is none.
//   html(d, edge)   d = ScreenerModel.drawer(...); edge = {first, last}: the body, wrapped in [data-drawer-root="screener"]
//   inner(d, edge)  the same without the wrapper (what a step replaces)
//   actionOf(target) {type: "step", value: -1|1} for a button[data-step], else null
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var F = link("Format", "../components/format.js"), Spark = link("Sparkline", "../components/sparkline.js");
  var NA = F.NA;

  function esc(v) { return F.esc(F.shown(v)); }
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

  function inner(d, edge) {
    var e = isObj(edge) ? edge : {};
    var line = d.spark.length >= 2 ? Spark.html({values: d.spark, label: "Last 60 closing prices of " + d.title}) : '<span class="spark-none">No chart</span>';
    var facts = d.figures.map(function (f) { return "<div><dt>" + esc(f.label) + "</dt><dd>" + esc(f.value) + "</dd></div>"; }).join("");
    var step = function (n, label, off) { return '<button type="button" class="ov-button" data-step="' + n + '"' + (off ? ' disabled aria-disabled="true"' : "") + ">" + label + "</button>"; };
    var tone = d.change && d.change.tone ? d.change.tone : "none";
    var way = d.link ? '<a class="sc-open" href="' + F.esc(d.link) + '">Open stock page</a>' : d.linkNote ? '<p class="sc-note" data-role="link-note">' + esc(d.linkNote) + "</p>" : "";
    return (d.name ? '<p class="sc-dr-name" data-role="name">' + esc(d.name) + "</p>" : "") +
      '<div class="sc-dr-step">' + step(-1, "Previous", e.first === true) + '<span class="sc-dr-pos" data-role="position">' + esc(d.position) + "</span>" + step(1, "Next", e.last === true) + "</div>" +
      '<p class="sc-dr-price"><span class="sc-dr-big" data-role="price">' + esc(d.price.text) + '</span> <span data-tone="' + F.esc(tone) + '" data-role="change">' + esc(d.change.text) + "</span> <span class=\"sc-label\">today</span></p>" +
      (d.error ? '<p class="sc-dr-error" data-role="reason"><strong>Could not be read.</strong> ' + esc(d.error) + "</p>" : "") +
      '<div class="sc-dr-line" data-role="line">' + line + "</div>" +
      '<p class="sc-note" data-role="as-of">' + esc(d.asOf) + "</p>" +
      '<dl class="sc-facts">' + facts + "</dl>" +
      (d.deal ? '<p class="sc-dr-deal" data-role="deal">' + esc(d.deal) + "</p>" : "") + '<div class="sc-dr-way">' + way + "</div>";
  }
  function html(d, edge) { return '<div data-drawer-root="screener" class="sc-dr">' + inner(d, edge) + "</div>"; }
  function actionOf(t) {
    var b = t && typeof t.closest === "function" ? t.closest("button[data-step]") : null;
    if (!b || b.disabled === true) return null;
    var n = Number(b.getAttribute("data-step"));
    return n === 1 || n === -1 ? {type: "step", value: n} : null;
  }

  var api = {html: html, inner: inner, actionOf: actionOf};
  publish("ScreenerDrawer", api);
})();
