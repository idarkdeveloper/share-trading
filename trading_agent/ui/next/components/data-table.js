// A sortable table that scrolls inside its own box. Sorting and filtering are pure and never touch the caller's rows.
// Every cell, header and caption is escaped; a missing or non-finite value reads "Not available", never 0 or blank.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("./format.js") : window.IDEV.Format;
  var Empty = isNode ? require("./empty-state.js") : window.IDEV.EmptyState;
  var TYPES = ["text", "number", "date"], ALIGNS = ["left", "right", "center"];
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
  var has = Object.prototype.hasOwnProperty;

  function field(row, key) { return row !== null && typeof row === "object" && has.call(row, key) ? row[key] : undefined; }
  function type(t) { return TYPES.indexOf(t) >= 0 ? t : "text"; }

  // A calendar day with no time ("2026-12-14") as UTC midnight; an impossible day (30 Feb) is not a date.
  function dayMs(v) {
    var m = typeof v === "string" ? DAY.exec(v) : null;
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3], t = new Date(Date.UTC(y, mo - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? t.getTime() : null;
  }
  function dateMs(v) { var d = dayMs(v); return d !== null ? d : F.toMs(v); }

  // The value a column sorts by, or null when the value is missing for that column's type.
  function sortKey(v, t) {
    if (t === "number") return typeof v === "number" && isFinite(v) ? v : null;
    if (t === "date") return dateMs(v);
    return F.shown(v) === F.NA ? null : F.shown(v).toLowerCase();   // toLowerCase, not toLocaleLowerCase: the same under any locale
  }

  // A new array. Missing values come last in both directions; ties keep their original order.
  function sortRows(rows, key, dir, kind) {
    if (!Array.isArray(rows)) return [];
    var t = type(kind), sign = dir === "desc" ? -1 : 1;
    var items = rows.map(function (r, i) { return {r: r, i: i, k: sortKey(field(r, key), t)}; });
    items.sort(function (a, b) {
      if (a.k === null || b.k === null) return a.k === b.k ? a.i - b.i : a.k === null ? 1 : -1;
      if (a.k !== b.k) return (a.k < b.k ? -1 : 1) * sign;
      return a.i - b.i;
    });
    return items.map(function (x) { return x.r; });
  }

  function text(v) {
    if (typeof v === "string") return v;
    return typeof v === "number" && isFinite(v) ? String(v) : null;
  }

  // Case-insensitive "contains" on each named field; every non-empty filter must match; empty values are ignored.
  function filterRows(rows, filters) {
    if (!Array.isArray(rows)) return [];
    var active = [];
    if (filters !== null && typeof filters === "object") {
      Object.keys(filters).forEach(function (k) {
        var want = typeof filters[k] === "string" ? filters[k].trim().toLowerCase() : "";
        if (want) active.push({k: k, want: want});
      });
    }
    return rows.filter(function (r) {
      return active.every(function (a) {
        var t = text(field(r, a.k));
        return t !== null && t.toLowerCase().indexOf(a.want) >= 0;
      });
    });
  }

  function validColumns(cols) {
    return (Array.isArray(cols) ? cols : []).filter(function (c) { return c !== null && typeof c === "object" && typeof c.key === "string" && c.key !== ""; });
  }

  function firstColumn(cols, key) {
    for (var i = 0; i < cols.length; i++) if (cols[i].key === key) return cols[i];
    return null;
  }

  var mounted = typeof WeakMap === "function" ? new WeakMap() : null;

  function cell(col, row) {
    var t = type(col.type), v = field(row, col.key);
    if (sortKey(v, t) === null) return F.NA;                 // missing for this column: never handed to a format, never 0
    var out;
    if (typeof col.format === "function") {
      try { out = col.format(v, row); } catch (e) { return F.NA; }
      return F.shown(out);
    }
    if (t === "number") return F.number(v);
    if (t === "date") return dayMs(v) !== null ? +v.slice(8) + " " + MONTHS[+v.slice(5, 7) - 1] + " " + v.slice(0, 4) : F.ist(v, null);
    return F.shown(v);
  }

  function head(col, sort) {
    var a = ALIGNS.indexOf(col.align) >= 0 ? col.align : type(col.type) === "number" ? "right" : "left";
    var on = sort && sort.col === col, attr = on ? ' aria-sort="' + (sort.dir === "desc" ? "descending" : "ascending") + '"' : "";
    var label = F.esc(col.label === undefined || col.label === null || col.label === "" ? col.key : col.label);
    var inner = col.sortable === false ? label :
      '<button type="button" class="sort" data-sort-key="' + F.esc(col.key) + '">' + label +
      (on ? ' <span class="sort-mark" aria-hidden="true">' + (sort.dir === "desc" ? "▼" : "▲") + "</span>" : "") + "</button>";
    return '<th scope="col" data-align="' + a + '"' + attr + ">" + inner + "</th>";
  }

  function html(o) {
    o = o && typeof o === "object" ? o : {};
    var cols = validColumns(o.columns), rows = Array.isArray(o.rows) ? o.rows : [];
    if (!cols.length || !rows.length)
      return '<div class="table-box" data-empty="true"><p class="table-title">' + F.esc(F.shown(o.caption) === F.NA ? "Table" : o.caption) + "</p>" +
        Empty.html({title: F.shown(o.empty) === F.NA ? "Nothing to show" : o.empty, body: "", flat: true}) + "</div>";
    var sort = null, s = o.sort && typeof o.sort === "object" ? o.sort : null;
    var first = s ? firstColumn(cols, s.key) : null;   // with duplicate keys the first column is the sorted one
    if (first && first.sortable !== false && (s.dir === "asc" || s.dir === "desc")) sort = {key: first.key, dir: s.dir, type: first.type, col: first};
    var shown = sort ? sortRows(rows, sort.key, sort.dir, sort.type) : rows;
    var body = shown.map(function (r) {
      return "<tr>" + cols.map(function (c) {
        var a = ALIGNS.indexOf(c.align) >= 0 ? c.align : type(c.type) === "number" ? "right" : "left";
        return '<td data-align="' + a + '">' + F.esc(cell(c, r)) + "</td>";
      }).join("") + "</tr>";
    }).join("");
    var caption = F.shown(o.caption) === F.NA ? "Table" : o.caption;
    return '<div class="table-box" tabindex="0" role="region" aria-label="' + F.esc(caption) + '"><table><caption>' + F.esc(caption) + "</caption><thead><tr>" +
      cols.map(function (c) { return head(c, sort); }).join("") + "</tr></thead><tbody>" + body + "</tbody></table></div>";
  }

  // True when a scroll box has more content to its right than it shows. Drives the edge cue (data-more="right").
  function moreToRight(b) {
    if (b === null || typeof b !== "object") return false;
    var l = b.scrollLeft, c = b.clientWidth, w = b.scrollWidth;
    return typeof l === "number" && typeof c === "number" && typeof w === "number" && isFinite(l + c + w) && w - c - l > 1;
  }
  function cue(box) {
    if (!box || typeof box.setAttribute !== "function") return;
    if (moreToRight(box)) box.setAttribute("data-more", "right"); else if (typeof box.removeAttribute === "function") box.removeAttribute("data-more");
  }

  // Draws into el and re-sorts when a header button is clicked. Keeps keyboard focus and sideways scroll across redraws.
  function mount(el, options) {
    var o = options && typeof options === "object" ? options : {};
    var rows = Array.isArray(o.rows) ? o.rows : [];
    var sort = o.sort && typeof o.sort === "object" ? {key: o.sort.key, dir: o.sort.dir === "desc" ? "desc" : "asc"} : null;
    if (!el) return {update: function () {}, destroy: function () {}};
    if (mounted && mounted.has(el)) mounted.get(el)();   // a second mount replaces the first
    function draw() {
      var active = typeof document !== "undefined" && document.activeElement, key = null;
      if (active && typeof el.contains === "function" && el.contains(active) && active.getAttribute) key = active.getAttribute("data-sort-key");
      var box = el.querySelector(".table-box"), left = box ? box.scrollLeft : 0;
      el.innerHTML = html({columns: o.columns, rows: rows, sort: sort, caption: o.caption, empty: o.empty});
      var nb = el.querySelector(".table-box");
      if (nb && left) nb.scrollLeft = left;
      cue(nb);
      if (key !== null && typeof el.querySelectorAll === "function") {
        var btns = el.querySelectorAll("button[data-sort-key]");
        for (var i = 0; i < btns.length; i++) if (btns[i].getAttribute("data-sort-key") === key) { btns[i].focus(); break; }
      }
    }
    function onClick(e) {
      var b = e.target && typeof e.target.closest === "function" ? e.target.closest("button[data-sort-key]") : null;
      var key = b ? b.getAttribute("data-sort-key") : null;
      var col = firstColumn(validColumns(o.columns), key);
      if (!col || col.sortable === false) return;
      sort = sort && sort.key === col.key && sort.dir === "asc" ? {key: col.key, dir: "desc"} : {key: col.key, dir: "asc"};
      draw();
    }
    function onScroll() { cue(el.querySelector(".table-box")); }
    function destroy() { el.removeEventListener("click", onClick); el.removeEventListener("scroll", onScroll, true);
      if (typeof window !== "undefined" && typeof window.removeEventListener === "function") window.removeEventListener("resize", onScroll); if (mounted && mounted.get(el) === destroy) mounted.delete(el); }   // never drops a newer mount
    el.addEventListener("click", onClick);
    el.addEventListener("scroll", onScroll, true);   // scroll does not bubble; the capture phase sees the box's own scrolling
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") window.addEventListener("resize", onScroll);
    if (mounted) mounted.set(el, destroy);
    draw();
    return {update: function (next) { rows = Array.isArray(next) ? next : []; draw(); }, destroy: destroy};
  }

  var api = {sortRows: sortRows, filterRows: filterRows, html: html, mount: mount, moreToRight: moreToRight};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.DataTable = api; }
})();
