// Labelled filter controls: text boxes and drop-downs. Every label, id, value and option is escaped; kinds come from a fixed list.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("./format.js") : window.IDEV.Format;
  var KINDS = ["text", "select"];
  var has = Object.prototype.hasOwnProperty;

  function fields(list) {
    return (Array.isArray(list) ? list : []).filter(function (f) {
      return f !== null && typeof f === "object" && typeof f.key === "string" && f.key !== "" && f.key !== "__proto__";
    });
  }
  function kind(f) { return KINDS.indexOf(f.kind) >= 0 ? f.kind : "text"; }
  function optionsOf(f) { return (Array.isArray(f.options) ? f.options : []).filter(function (x) { return typeof x === "string"; }); }
  function value(values, key) {
    return values !== null && typeof values === "object" && has.call(values, key) && typeof values[key] === "string" ? values[key] : "";
  }
  // ids hold only letters, digits, "_" and "-", and carry the field's position so two keys never collide.
  function idOf(prefix, i, key) { return prefix + "-" + i + "-" + key.replace(/[^A-Za-z0-9_-]/g, "_"); }

  var mounted = typeof WeakMap === "function" ? new WeakMap() : null, barCount = 0;

  var VALID_PREFIX = /^[A-Za-z][A-Za-z0-9_-]*$/;
  var AUTO_PREFIX = /^_bar\d+$/;   // the only shape html() accepts as its second argument

  // html() is pure: a valid explicit idPrefix wins; otherwise it uses `auto` (a generated "_barN" prefix only mount() passes; anything else is ignored) or "filter".
  // mount() gives each bar its own generated prefix ("_bar1", "_bar2"...). That shape starts with "_", which VALID_PREFIX
  // rejects, so a generated prefix can never equal an explicit one, and a bad explicit prefix falls back to a generated one.
  function html(o, auto) {
    o = o && typeof o === "object" ? o : {};
    var prefix = typeof o.idPrefix === "string" && VALID_PREFIX.test(o.idPrefix) ? o.idPrefix : typeof auto === "string" && AUTO_PREFIX.test(auto) ? auto : "filter";
    var parts = fields(o.fields).map(function (f, i) {
      var id = idOf(prefix, i, f.key), v = value(o.values, f.key);
      var label = F.esc(F.shown(f.label) === F.NA ? f.key : f.label);
      var control;
      if (kind(f) === "select") {
        var opts = optionsOf(f), chosen = opts.indexOf(v) >= 0 ? v : "";
        control = '<select id="' + id + '" data-filter-key="' + F.esc(f.key) + '"><option value=""' + (chosen === "" ? " selected" : "") + ">All</option>" +
          opts.map(function (x) { return '<option value="' + F.esc(x) + '"' + (x === chosen && x !== "" ? " selected" : "") + ">" + F.esc(x) + "</option>"; }).join("") + "</select>";
      } else {
        control = '<input type="text" id="' + id + '" data-filter-key="' + F.esc(f.key) + '" value="' + F.esc(v) + '" autocomplete="off">';
      }
      return '<div class="filter-field"><label for="' + id + '">' + label + "</label>" + control + "</div>";
    });
    return '<div class="filter-bar" role="group" aria-label="Filters">' + parts.join("") + "</div>";
  }

  // Draws once and reports a change only when a value really differs. It never redraws while typing, so focus stays put.
  function mount(el, options, onChange) {
    var o = options && typeof options === "object" ? options : {};
    var list = fields(o.fields), values = {};
    list.forEach(function (f) {
      var v = value(o.values, f.key);
      if (v !== "" && (kind(f) !== "select" || optionsOf(f).indexOf(v) >= 0)) values[f.key] = v;   // same rule as handle()
    });
    if (!el) return {values: function () { return {}; }, destroy: function () {}};
    if (mounted && mounted.has(el)) mounted.get(el)();
    el.innerHTML = html({fields: o.fields, values: values, idPrefix: o.idPrefix}, "_bar" + (++barCount));
    function handle(e) {
      var t = e.target, key = t && typeof t.getAttribute === "function" ? t.getAttribute("data-filter-key") : null, f = null;
      list.forEach(function (x) { if (x.key === key) f = x; });
      if (!f || typeof t.value !== "string") return;
      if (kind(f) === "select" && t.value !== "" && optionsOf(f).indexOf(t.value) < 0) return;
      if ((has.call(values, key) ? values[key] : "") === t.value) return;
      values[key] = t.value;
      if (typeof onChange === "function") onChange(Object.assign({}, values));
    }
    function destroy() { el.removeEventListener("input", handle); el.removeEventListener("change", handle); if (mounted && mounted.get(el) === destroy) mounted.delete(el); }   // never drops a newer mount
    el.addEventListener("input", handle);
    el.addEventListener("change", handle);
    if (mounted) mounted.set(el, destroy);
    return {values: function () { return Object.assign({}, values); }, destroy: destroy};
  }

  var api = {html: html, mount: mount};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.FilterBar = api; }
})();
