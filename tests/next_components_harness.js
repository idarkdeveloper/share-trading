// Drives the pure render functions in trading_agent/ui/next/components/ under Node, with no DOM.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_components.py.
const assert = require("assert");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next", "components");
const F = require(path.join(dir, "format.js")), Fresh = require(path.join(dir, "freshness.js"));
const Card = require(path.join(dir, "metric-card.js")), Mode = require(path.join(dir, "mode-banner.js"));
const Ana = require(path.join(dir, "analysis-card.js")), Risk = require(path.join(dir, "risk-panel.js"));
const Badge = require(path.join(dir, "status-badge.js")), Empty = require(path.join(dir, "empty-state.js"));
const EVIL = `<img src=x onerror=1>&"'`;
const NA = "Not available";

const failures = []; let n = 0;
function check(name, fn) { n++; try { fn(); } catch (e) { failures.push(name + ": " + (e && e.message || e)); } }

check("inr", () => {
  assert.strictEqual(F.inr(1248300), "₹12,48,300");
  assert.strictEqual(F.inr(421.1), "₹421.10");
  assert.strictEqual(F.inr(0), "₹0");
  for (const v of [null, undefined, NaN, Infinity, -Infinity, "abc"]) assert.strictEqual(F.inr(v), NA);
});
check("inr grouping, sign, paise, huge and string values", () => {
  assert.strictEqual(F.inr(999), "₹999");
  assert.strictEqual(F.inr(1000), "₹1,000");
  assert.strictEqual(F.inr(100000), "₹1,00,000");
  assert.strictEqual(F.inr(1000000000), "₹1,00,00,00,000");
  assert.strictEqual(F.inr(-1150), "−₹1,150");
  assert.strictEqual(F.inr(0.5), "₹0.50");
  assert.strictEqual(F.inr(-0), "₹0");
  assert.strictEqual(F.inr(-0.001), "₹0");
  assert.strictEqual(F.inr(1e15), "₹1,00,00,00,00,00,00,000");
  assert.strictEqual(F.inr(1e300), NA);
  // a numeric string means the engine sent the wrong type: Not available, not a guess
  assert.strictEqual(F.inr("421.1"), NA);
  assert.strictEqual(F.inr("0"), NA);
  assert.strictEqual(F.inr([]), NA);
  assert.strictEqual(F.inr({}), NA);
});
check("signed", () => {
  assert.deepStrictEqual(F.signed(8420, "inr"), {text: "▲ +₹8,420", tone: "profit"});
  assert.deepStrictEqual(F.signed(-1150, "inr"), {text: "▼ −₹1,150", tone: "loss"});
  assert.deepStrictEqual(F.signed(0.0068, "pct"), {text: "▲ +0.68%", tone: "profit"});
  assert.strictEqual(F.signed(0, "inr").tone, "flat");
  assert.deepStrictEqual(F.signed(null, "inr"), {text: "Not available", tone: "none"});
});
check("signed edge cases", () => {
  assert.deepStrictEqual(F.signed(-0, "inr"), {text: "₹0", tone: "flat"});
  assert.deepStrictEqual(F.signed(0, "pct"), {text: "0.00%", tone: "flat"});
  assert.deepStrictEqual(F.signed(0.001, "inr"), {text: "₹0", tone: "flat"});
  assert.deepStrictEqual(F.signed(-0.0123, "pct"), {text: "▼ −1.23%", tone: "loss"});
  assert.deepStrictEqual(F.signed(8420.5, "inr"), {text: "▲ +₹8,420.50", tone: "profit"});
  for (const v of [undefined, NaN, Infinity, -Infinity, "5", "abc"])
    for (const k of ["inr", "pct"]) assert.deepStrictEqual(F.signed(v, k), {text: NA, tone: "none"}, String(v));
  assert.deepStrictEqual(F.signed(5, "bogus"), {text: NA, tone: "none"});
});
check("esc", () => {
  assert.strictEqual(F.esc(`<>&"'`), "&lt;&gt;&amp;&quot;&#39;");
  assert.strictEqual(F.esc(null), ""); assert.strictEqual(F.esc(undefined), "");
  assert.strictEqual(F.esc(0), "0");
});
check("ist", () => {
  assert.strictEqual(F.ist(null), "time not known");
  assert.strictEqual(F.ist("garbage"), "time not known");
  assert.ok(/IST$/.test(F.ist("2026-12-14T13:42:00+05:30")));
});
check("ist is India time whatever the process zone, and today is judged in India", () => {
  const now = "2026-12-14T10:00:00+05:30";
  assert.strictEqual(F.ist("2026-12-14T13:42:00+05:30", now), "13:42 IST");
  assert.strictEqual(F.ist("2026-12-14T08:12:00Z", now), "13:42 IST");
  assert.strictEqual(F.ist("2026-12-12T10:05:00Z", now), "12 Dec, 15:35 IST");
  // 19:00 UTC on the 13th is 00:30 IST on the 14th: today in India, yesterday in New York or UTC
  assert.strictEqual(F.ist("2026-12-13T19:00:00Z", now), "00:30 IST");
  // 18:00 UTC on the 14th is 23:30 IST on the 14th; now is 00:10 IST on the 15th: not today
  assert.strictEqual(F.ist("2026-12-14T18:00:00Z", "2026-12-14T18:40:00Z"), "14 Dec, 23:30 IST");
  assert.strictEqual(F.ist("2025-12-12T10:05:00Z", now), "12 Dec 2025, 15:35 IST");
  for (const v of ["", "   ", {}, undefined]) assert.strictEqual(F.ist(v, now), "time not known");
});
check("freshness words", () => {
  assert.ok(Fresh.html({state: "fresh", asOf: "2026-12-14T13:42:00+05:30"}).includes("Fresh · as of"));
  assert.ok(Fresh.html({state: "stale", asOf: "2026-12-14T09:00:00+05:30", why: "stopped"}).includes("· stopped"));
  assert.ok(Fresh.html({state: "unavailable", why: "NSE did not answer"}).includes("Unavailable · NSE did not answer"));
  assert.ok(Fresh.html({state: "unknown"}).includes("Time not verified"));
  assert.ok(Fresh.html({state: "bogus"}).includes("Time not verified"));
});
check("fresh without a usable time is never called fresh; bad arguments do not throw", () => {
  assert.ok(Fresh.html({state: "fresh"}).includes("Time not verified"));
  assert.ok(Fresh.html({state: "fresh", asOf: "junk"}).includes("Time not verified"));
  for (const v of [null, undefined, "x", 5]) assert.ok(Fresh.html(v).includes("Time not verified"));
  assert.ok(!/data-tone="profit"/.test(Fresh.html({state: "stale", asOf: "2026-12-14T09:00:00+05:30"})));
});
check("everything escapes engine text", () => {
  const outs = [Badge.html("ok", EVIL), Fresh.html({state: "stale", why: EVIL}), Card.html({label: EVIL, value: EVIL, sub: EVIL}),
    Mode.html({badge: "approve", text: EVIL}), Empty.html({title: EVIL, body: EVIL, action: {label: EVIL, href: "#x"}}),
    Ana.html({symbol: EVIL, call: EVIL, reason: EVIL, filters: {ok: true, text: EVIL}, permission: EVIL, order: EVIL}),
    Risk.html({rows: [{label: EVIL, value: EVIL, state: "passed"}]})];
  for (const o of outs) { assert.ok(!o.includes("<img"), o); assert.ok(o.includes("&lt;img")); }
});
check("caller values never reach an attribute unrestricted", () => {
  const E = `"><script>x</script>`;
  const outs = [Badge.html(E, "t"), Card.html({label: "l", value: "v", tone: E}), Mode.html({badge: E, text: "t"}),
    Fresh.html({state: E}), Risk.html({rows: [{label: "l", value: "v", state: E}]}),
    Empty.html({title: "t", body: "b", action: {label: "x", href: "#" + E}}), Empty.html({title: "t", body: "b", action: {label: "x", href: "/" + E}})];
  for (const o of outs) assert.ok(!o.includes("<script"), o);
  assert.ok(Badge.html("evil", "t").includes('data-kind="muted"'));
  assert.ok(Card.html({label: "l", value: "v", tone: "evil"}).includes('data-tone="none"'));
});
check("an action link cannot be a script", () => assert.ok(!Empty.html({title: "t", body: "b", action: {label: "x", href: "javascript:alert(1)"}}).includes("javascript:")));
check("an action link stays on this site", () => {
  const link = (h) => Empty.html({title: "t", body: "b", action: {label: "go", href: h}}).includes("<a ");
  for (const ok of ["#portfolio", "/next", "/next#deals", "#"]) assert.ok(link(ok), ok);
  for (const bad of ["//evil.example", "//", "/\\evil.example", "javascript:alert(1)", "JavaScript:alert(1)", "JaVaScRiPt:1", "data:text/html,x",
    " javascript:alert(1)", " #x", "#x y", "/a\nb", "\tjavascript:1", "https://evil.example", "http://evil.example", "", "x", "vbscript:1", null, undefined, 5, {}])
    assert.ok(!link(bad), String(bad));
  assert.ok(!Empty.html({title: "t", body: "b"}).includes("<a "));
});
check("empty state without an action or with a bad object", () => {
  for (const v of [undefined, null, {}, {title: "t"}]) assert.ok(typeof Empty.html(v) === "string");
});
check("analysis card keeps the five ideas apart", () => {
  const h = Ana.html({symbol: "ITC", call: "BUY", reason: "r", filters: {ok: true, text: "Passed"}, permission: "Needs your approval", order: "Offered, not placed"});
  const order = ["Claude's call", "Confidence", "Buy filters", "Permission", "Order"].map(l => h.indexOf(l));
  assert.ok(order.every((v, i) => v > -1 && (i === 0 || v > order[i - 1])));
  assert.ok(h.includes("Not supplied"));
});
check("analysis card shows only the confidence it was given", () => {
  const base = {symbol: "ITC", call: "BUY", reason: "r", filters: {ok: false, text: "x"}, permission: "p", order: "o"};
  for (const c of [undefined, null, "", "  ", NaN, Infinity]) assert.ok(Ana.html({...base, confidence: c}).includes("Not supplied"), String(c));
  const h = Ana.html({...base, confidence: "high"});
  assert.ok(h.includes("high") && !h.includes("Not supplied"));
  assert.ok(Ana.html({...base, confidence: 0}).includes("<dd>0</dd>"));
  assert.ok(/data-tone="warning"/.test(h) && !/data-tone="profit"/.test(h));   // a failed filter is not profit
  assert.ok(Ana.html({...base, filters: undefined}).includes("Not passed"));
  assert.ok(Ana.html({...base, asOf: "2026-12-14T13:42:00+05:30"}).includes("IST"));
});
check("a failed check is never the profit tone", () => {
  const h = Risk.html({rows: [{label: "Leakage", value: "x", state: "failed"}, {label: "Holdout", value: "", state: "not-evaluated"}]});
  assert.ok(h.includes("Failed") && h.includes("Not evaluated") && !h.includes('data-tone="profit"'));
});
check("risk panel: all state words, unknown and bad rows are never profit", () => {
  const words = {passed: "Passed", failed: "Failed", incomplete: "Incomplete", "not-evaluated": "Not evaluated", rejected: "Rejected"};
  for (const [s, w] of Object.entries(words)) {
    const h = Risk.html({rows: [{label: "L", value: "v", state: s}]});
    assert.ok(h.includes(`>${w}<`), s);
    assert.strictEqual(h.includes('data-tone="profit"'), s === "passed", s);
  }
  for (const bad of ["PASSED", "pass", "ok", "", undefined, null, "__proto__", "constructor", "toString"]) {
    const h = Risk.html({rows: [{label: "L", value: "v", state: bad}]});
    assert.ok(!h.includes('data-tone="profit"') && h.includes("Not evaluated"), String(bad));
  }
  assert.ok(Risk.html({rows: [{label: "L", value: null, state: "passed"}]}).includes(NA));
  for (const v of [undefined, null, {}, {rows: "x"}, {rows: [null, 5]}]) assert.ok(typeof Risk.html(v) === "string");
});
check("mode tones", () => {
  assert.ok(Mode.html({badge: "auto", text: "t"}).includes('data-tone="loss"'));
  assert.ok(Mode.html({badge: "stopped", text: "t"}).includes('data-tone="loss"'));
  assert.ok(Mode.html({badge: "approve", text: "t"}).includes('data-tone="warning"'));
  for (const b of ["recommend", "recommend-live", "practice", "dry", "approve"]) assert.ok(Mode.html({badge: b, text: "t"}).includes('data-tone="warning"'), b);
  const u = Mode.html({badge: "mystery", text: "t"});
  assert.ok(u.includes('data-tone="warning"') && u.includes("mystery"));
  assert.ok(Mode.html({badge: "__proto__", text: "t"}).includes('data-tone="warning"'));
  assert.ok(Mode.html({text: "t"}).includes("Mode not known"));
  assert.ok(Mode.html({badge: "auto", text: "Trades without asking"}).includes("Trades without asking"));
});
check("metric card never shows 0, NaN or an empty value for a missing number", () => {
  for (const v of [null, undefined, NaN, Infinity, "", "  "]) {
    const h = Card.html({label: "Cash", value: v});
    assert.ok(h.includes(">Not available<"), String(v));
    assert.ok(!/NaN|Infinity|>0</.test(h), String(v));
  }
  assert.ok(Card.html({label: "Cash", value: F.inr(null)}).includes(">Not available<"));
  assert.ok(Card.html({label: "Cash", value: 0}).includes(">0<"));
  const h = Card.html({label: "P&L", value: "x", sub: "s", tone: "profit", freshness: {state: "unknown"}});
  assert.ok(h.includes('data-tone="profit"') && h.includes("Time not verified") && h.includes(">s<"));
  assert.ok(typeof Card.html(undefined) === "string");
});
check("status badge words and kinds", () => {
  for (const k of ["ok", "warn", "bad", "info", "muted"]) assert.ok(Badge.html(k, "Word").includes(`data-kind="${k}"`) && Badge.html(k, "Word").includes(">Word<"));
  for (const k of ["nope", undefined, null, "__proto__", "OK"]) assert.ok(Badge.html(k, "W").includes('data-kind="muted"'), String(k));
});

check("ist accepts only an epoch number or a full ISO date-time with a zone", () => {
  const now = "2026-12-14T10:00:00+05:30", bad = "time not known";
  for (const v of ["2026-12-14T13:42:00", "2026-12-14T13:42", "1", "0", "Dec 14", "2026-12-14", "2026-12-14 13:42:00+05:30", "2026-13-45T99:99:00Z",
    {}, [], true, false, NaN, Infinity, null, undefined]) assert.strictEqual(F.ist(v, now), bad, String(v));
  assert.strictEqual(F.ist("2026-12-14T13:42+05:30", now), "13:42 IST");
  assert.strictEqual(F.ist("2026-12-14T08:12:00.250Z", now), "13:42 IST");
  assert.strictEqual(F.ist(Date.UTC(2026, 11, 14, 8, 12), now), "13:42 IST");
  assert.ok(Fresh.html({state: "fresh", asOf: "2026-12-14T13:42:00"}).includes("Time not verified"));
  assert.ok(!Fresh.html({state: "fresh", asOf: "2026-12-14T13:42:00"}).includes('data-tone="profit"'));
});
check("stale with no usable time", () => {
  assert.ok(Fresh.html({state: "stale"}).includes(">Stale · time not known<"));
  assert.ok(Fresh.html({state: "stale", asOf: "junk", why: "stopped"}).includes("Stale · time not known · stopped"));
});
check("mode banner words", () => {
  const w = {stopped: "STOPPED", auto: "Real orders · agent places them", practice: "Practice · agent trades practice money",
    approve: "Real orders · you approve each", dry: "Dry run · approvals go to practice",
    "recommend-live": "Recommendations only · real orders on", recommend: "Recommendations only · no orders"};
  for (const [b, t] of Object.entries(w)) { const h = Mode.html({badge: b, text: "x"}); assert.ok(h.includes(`>${t}<`), b); assert.ok(!/live prices/i.test(h), b); }
});
check("Format.shown is the one rule for a value", () => {
  for (const v of [null, undefined, NaN, Infinity, -Infinity, "", "  ", "NaN", " nan ", "undefined", "NULL", true, false, {}, [], [1]]) assert.strictEqual(F.shown(v), NA, String(v));
  assert.strictEqual(F.shown(-0), "0"); assert.strictEqual(F.shown(0), "0"); assert.strictEqual(F.shown(12.5), "12.5");
  assert.strictEqual(F.shown("₹5"), "₹5");
  for (const v of [NaN, Infinity, {}, true, null, undefined, "", "NaN", [1]]) {
    assert.ok(Risk.html({rows: [{label: "L", value: v, state: "passed"}]}).includes(`>${NA}<`), String(v));
    assert.ok(Card.html({label: "L", value: v}).includes(`>${NA}<`), String(v));
  }
});
check("analysis card never leaves an empty cell", () => {
  const h = Ana.html({symbol: "", call: null, reason: "r", filters: {ok: true, text: ""}, permission: undefined, order: "  "});
  assert.ok(!/<dd><\/dd>/.test(h) && !/<h3><\/h3>/.test(h));
  assert.ok((h.match(/Not available/g) || []).length >= 4);
});
check("confidence is escaped", () => assert.ok(Ana.html({symbol: "s", call: "c", reason: "r", confidence: EVIL, filters: {ok: true, text: "t"}, permission: "p", order: "o"}).includes("&lt;img")));

check("ist: epoch seconds, zero and negatives are not times; impossible dates do not roll over", () => {
  const now = "2026-12-14T10:00:00+05:30", bad = "time not known";
  for (const v of [1765700000, 0, -1, -86400000, 99999999999, 1e10, "2026-02-30T10:00Z", "2026-04-31T00:00+05:30", "2026-02-29T10:00:00Z",
    "2026-12-14T24:00:00Z", "2026-12-14T10:60:00Z", "2026-12-14T10:00:60Z", "2026-12-14T10:00:00+25:00", "2026-12-14T10:00:00+05:75"])
    assert.strictEqual(F.ist(v, now), bad, String(v));
  assert.strictEqual(F.ist("2028-02-29T08:12:00Z", "2028-02-29T10:00:00Z"), "13:42 IST");   // a real leap day still works
  assert.strictEqual(F.ist(1e11, "1973-03-03T12:00:00Z"), "15:16 IST");
  assert.strictEqual(F.isTime(Date.UTC(2026, 11, 14)), true);
  assert.strictEqual(F.isTime(5), false); assert.strictEqual(F.isTime("2026-02-30T10:00Z"), false);
});
check("freshness takes a numeric asOf exactly when ist does", () => {
  const ms = Date.UTC(2026, 11, 14, 8, 12);
  assert.ok(Fresh.html({state: "fresh", asOf: ms}).includes("Fresh · as of"));
  assert.ok(Fresh.html({state: "stale", asOf: ms}).includes("Stale · from"));
  for (const v of [0, 1765700000, -5, NaN]) assert.ok(Fresh.html({state: "fresh", asOf: v}).includes("Time not verified"), String(v));
  assert.ok(Fresh.html({state: "fresh", asOf: "2026-02-30T10:00Z"}).includes("Time not verified"));
});

// ---- Task 4: DataTable and FilterBar ----
check("Format.number groups the Indian way with at most two decimals", () => {
  const cases = [[420000, "4,20,000"], [90000, "90,000"], [999, "999"], [1234567.5, "12,34,567.5"], [0.1 + 0.2, "0.3"], [12.345, "12.35"], [-1500, "−1,500"],
    [0, "0"], [-0, "0"], [-0.001, "0"], [1e15, "1,00,00,00,00,00,00,000"]];
  for (const [v, w] of cases) assert.strictEqual(F.number(v), w, String(v));
  for (const v of [null, undefined, NaN, Infinity, "12", true, {}, 1e300]) assert.strictEqual(F.number(v), NA, String(v));
});
const T = require(path.join(dir, "data-table.js")), FB = require(path.join(dir, "filter-bar.js"));
const trows = [{s: "ITC", q: 420000, d: "2026-12-14"}, {s: "infy", q: null, d: "2026-12-12"}, {s: "Tata", q: 90000, d: null}];
const COLS = [{key: "s", label: "Share", type: "text"}, {key: "q", label: "Quantity", type: "number", align: "right"}];
check("sort numbers with missing last both ways", () => {
  assert.deepStrictEqual(T.sortRows(trows, "q", "asc", "number").map(r => r.s), ["Tata", "ITC", "infy"]);
  assert.deepStrictEqual(T.sortRows(trows, "q", "desc", "number").map(r => r.s), ["ITC", "Tata", "infy"]);
  assert.deepStrictEqual(T.sortRows(trows, "s", "asc", "text").map(r => r.s), ["infy", "ITC", "Tata"]);
  assert.deepStrictEqual(T.sortRows(trows, "d", "desc", "date").map(r => r.s), ["ITC", "infy", "Tata"]);
  assert.strictEqual(trows[0].s, "ITC");                      // the input is not reordered
});
check("sort: stable, missing last in both directions for every type, odd input never throws", () => {
  const same = [{k: 1, id: "a"}, {k: 1, id: "b"}, {k: null, id: "c"}, {k: 1, id: "d"}, {k: NaN, id: "e"}, {id: "f"}, {k: Infinity, id: "g"}, {k: "5", id: "h"}];
  for (const dir of ["asc", "desc"]) assert.deepStrictEqual(T.sortRows(same, "k", dir, "number").map(r => r.id), ["a", "b", "d", "c", "e", "f", "g", "h"], dir);
  const txt = [{t: "b"}, {t: ""}, {t: "A"}, {t: null}, {t: "a"}, {t: "  "}, {t: "Z"}, {t: "ä"}];
  for (const dir of ["asc", "desc"]) assert.deepStrictEqual(T.sortRows(txt, "t", dir, "text").slice(-3).map(r => r.t).sort(), ["", "  ", null].sort(), dir);
  assert.deepStrictEqual(T.sortRows(txt, "t", "asc", "text").slice(0, 4).map(r => r.t), ["A", "a", "b", "Z"]);   // code order of lower case, the same under any locale
  const dates = [{d: "2026-02-30"}, {d: "2026-12-01"}, {d: "junk"}, {d: "2026-12-01T10:00:00+05:30"}, {d: "2025-01-01"}, {d: 5}];
  assert.deepStrictEqual(T.sortRows(dates, "d", "asc", "date").map(r => r.d), ["2025-01-01", "2026-12-01", "2026-12-01T10:00:00+05:30", "2026-02-30", "junk", 5]);
  assert.deepStrictEqual(T.sortRows(dates, "d", "desc", "date").slice(0, 3).map(r => r.d), ["2026-12-01T10:00:00+05:30", "2026-12-01", "2025-01-01"]);
  for (const bad of [undefined, null, "x", 5, {}]) assert.deepStrictEqual(T.sortRows(bad, "k", "asc", "text"), []);
  assert.strictEqual(T.sortRows(same, "k", "sideways", "number").length, 8);
  assert.deepStrictEqual(T.sortRows([{a: 2}, null, 5, {a: 1}], "a", "asc", "number").slice(0, 2), [{a: 1}, {a: 2}]);
  const proto = [{id: 1}, {id: 2}];
  assert.deepStrictEqual(T.sortRows(proto, "__proto__", "asc", "text").map(r => r.id), [1, 2]);
  assert.deepStrictEqual(T.sortRows(proto, "constructor", "desc", "text").map(r => r.id), [1, 2]);
  const frozen = Object.freeze([{n: 2}, {n: 1}]);
  assert.deepStrictEqual(T.sortRows(frozen, "n", "asc", "number").map(r => r.n), [1, 2]);
});
check("filter", () => {
  assert.deepStrictEqual(T.filterRows(trows, {s: "t"}).map(r => r.s), ["ITC", "Tata"]);
  assert.strictEqual(T.filterRows(trows, {s: ""}).length, 3);
  assert.strictEqual(T.filterRows(trows, {nope: "x"}).length, 0);
});
check("filter edge cases", () => {
  assert.deepStrictEqual(T.filterRows(trows, {s: "ITC", q: "42"}).map(r => r.s), ["ITC"]);       // all named fields must match
  assert.strictEqual(T.filterRows(trows, {q: "nul"}).length, 0);                                  // a missing value matches nothing
  assert.strictEqual(T.filterRows(trows, undefined).length, 3);
  assert.strictEqual(T.filterRows(trows, {s: "  "}).length, 3);
  assert.strictEqual(T.filterRows(trows, {__proto__: null, s: "i"}).length, 2);
  assert.strictEqual(T.filterRows(trows, {constructor: "x"}).length, 0);
  assert.deepStrictEqual(T.filterRows(null, {s: "x"}), []);
  assert.deepStrictEqual(T.filterRows(trows, {s: 5}).length, 3);                                  // a non-text filter value is ignored
  const all = T.filterRows(trows, {}); assert.ok(all !== trows && all.length === 3);
});
check("table markup", () => {
  const h = T.html({columns: [{key: "s", label: "Share", type: "text"}, {key: "q", label: "Quantity", type: "number", align: "right"}], rows: trows, sort: {key: "q", dir: "desc"}, caption: "Deals", empty: "No deals"});
  assert.ok(h.includes('class="table-box"') && h.includes("<caption>Deals</caption>") && h.includes('aria-sort="descending"'));
  assert.ok(h.includes("Not available"));                    // the null quantity
  assert.ok(T.html({columns: [{key: "s", label: "S", type: "text"}], rows: [], caption: "c", empty: "No deals yet"}).includes("No deals yet"));
  assert.ok(!T.html({columns: [{key: "s", label: "S", type: "text"}], rows: [{s: EVIL}], caption: "c", empty: "e"}).includes("<img"));
});
check("table structure: scope, aria-sort, sort buttons, Indian grouping, order", () => {
  const h = T.html({columns: COLS, rows: trows, sort: {key: "q", dir: "asc"}, caption: "Deals", empty: "e"});
  assert.strictEqual((h.match(/<th scope="col"/g) || []).length, 2);
  assert.strictEqual((h.match(/aria-sort=/g) || []).length, 1);
  assert.ok(/<th scope="col"[^>]*aria-sort="ascending"[^>]*><button type="button"[^>]*>Quantity/.test(h));
  assert.ok(/<th scope="col"[^>]*><button type="button"[^>]*>Share/.test(h));
  assert.ok(h.includes("4,20,000") && h.includes("90,000"));
  assert.ok(h.indexOf("Tata") < h.indexOf("ITC") && h.indexOf("ITC") < h.indexOf("infy"));       // rows come out sorted
  assert.ok(T.html({columns: COLS, rows: trows, sort: {key: "q", dir: "desc"}, caption: "c", empty: "e"}).includes('aria-sort="descending"'));
  for (const sort of [undefined, null, {key: "nope", dir: "asc"}, {key: "q", dir: "up"}, {key: "__proto__", dir: "asc"}, "q"])
    assert.ok(!T.html({columns: COLS, rows: trows, sort, caption: "c", empty: "e"}).includes("aria-sort"), JSON.stringify(sort));
  const ns = T.html({columns: [{key: "s", label: "Share", type: "text", sortable: false}], rows: trows, caption: "c", empty: "e"});
  assert.ok(!ns.includes("<button") && ns.includes('<th scope="col"'));
  assert.ok(h.includes('data-align="right"') && !T.html({columns: [{key: "q", label: "Q", type: "number", align: 'right" onclick="x'}], rows: trows, caption: "c", empty: "e"}).includes("onclick"));
});
check("table never shows 0, NaN or an empty cell for a missing number", () => {
  const cols = [{key: "q", label: "Q", type: "number"}, {key: "t", label: "T", type: "text"}, {key: "d", label: "D", type: "date"}];
  const rs = [{q: null, t: null, d: null}, {q: undefined, t: undefined, d: undefined}, {q: NaN, t: "", d: "junk"}, {q: Infinity, t: "  ", d: NaN}, {q: "12", t: "NaN", d: "2026-02-30"}, {q: -Infinity, t: "undefined", d: 0}];
  const h = T.html({columns: cols, rows: rs, caption: "c", empty: "e"});
  assert.strictEqual((h.match(/Not available/g) || []).length, 18);
  assert.ok(!/NaN|Infinity|undefined|>0</.test(h) && !/<td[^>]*>\s*<\/td>/.test(h), h);
  assert.ok(T.html({columns: cols, rows: [{q: 0, t: "x", d: "2026-12-14"}], caption: "c", empty: "e"}).includes(">0<"));        // a real zero stays a zero
  assert.ok(T.html({columns: cols, rows: [{q: -0, t: "x", d: "2026-12-14"}], caption: "c", empty: "e"}).includes(">0<"));
  assert.ok(T.html({columns: cols, rows: [{q: 1234567.5, t: "x", d: "2026-12-14"}], caption: "c", empty: "e"}).includes("12,34,567.5"));
  assert.ok(T.html({columns: cols, rows: [{q: -1500, t: "x", d: "2026-12-14"}], caption: "c", empty: "e"}).includes("−1,500"));
  assert.ok(T.html({columns: cols, rows: [{q: 1, t: "x", d: "2026-12-14"}], caption: "c", empty: "e"}).includes("14 Dec 2026"));
  assert.ok(/(\d{2}:\d{2} IST|\d{1,2} Dec(,| \d{4},) \d{2}:\d{2} IST)/.test(T.html({columns: cols, rows: [{q: 1, t: "x", d: "2026-12-14T08:12:00Z"}], caption: "c", empty: "e"})));
});
check("a column format is used, never fed a missing value, and its output is escaped and never empty", () => {
  const seen = [];
  const cols = [{key: "q", label: "Q", type: "number", format: (v, row) => { seen.push(v); return F.inr(v); }}, {key: "t", label: "T", type: "text", format: (v) => v === "boom" ? "" : EVIL}];
  const h = T.html({columns: cols, rows: [{q: 1248300, t: "x"}, {q: null, t: null}, {q: NaN, t: "boom"}], caption: "c", empty: "e"});
  assert.deepStrictEqual(seen, [1248300]);
  assert.ok(h.includes("₹12,48,300") && !h.includes("<img") && h.includes("&lt;img"));
  assert.ok(!/<td[^>]*><\/td>/.test(h));
  const thrower = T.html({columns: [{key: "q", label: "Q", type: "number", format: () => { throw new Error("x"); }}], rows: [{q: 1}], caption: "c", empty: "e"});
  assert.ok(thrower.includes("Not available"));
  const rowArg = []; T.html({columns: [{key: "q", label: "Q", type: "number", format: (v, row) => { rowArg.push(row.id); return "x"; }}], rows: [{q: 1, id: "r1"}], caption: "c", empty: "e"});
  assert.deepStrictEqual(rowArg, ["r1"]);
});
check("table escapes every field it builds from input", () => {
  const evil = (h, where) => { assert.ok(!h.includes("<img") && !h.includes("<script"), where + ": " + h); assert.ok(h.includes("&lt;img") || h.includes("&lt;script"), where); };
  const cols = (o) => [Object.assign({key: "k", label: "L", type: "text"}, o)];
  evil(T.html({columns: cols({label: EVIL}), rows: [{k: "v"}], caption: "c", empty: "e"}), "label");
  evil(T.html({columns: cols({}), rows: [{k: EVIL}], caption: "c", empty: "e"}), "cell");
  evil(T.html({columns: cols({}), rows: [{k: "v"}], caption: EVIL, empty: "e"}), "caption");
  evil(T.html({columns: cols({}), rows: [], caption: "c", empty: EVIL}), "empty");
  evil(T.html({columns: cols({key: EVIL}), rows: [{[EVIL]: "v"}], caption: "c", empty: "e"}), "key");
  evil(T.html({columns: cols({key: EVIL}), rows: [{[EVIL]: "v"}], sort: {key: EVIL, dir: "asc"}, caption: "c", empty: "e"}), "sorted key");
  const k = T.html({columns: cols({key: `a"onmouseover="x`}), rows: [{}], caption: "c", empty: "e"});
  assert.ok(!/ onmouseover=/.test(k) && !/"onmouseover/.test(k));
  const cell = T.html({columns: cols({type: EVIL, align: EVIL}), rows: [{k: "v"}], caption: "c", empty: "e"});
  assert.ok(!cell.includes("<img") && !cell.includes("onerror="));
  for (const bad of [undefined, null, {}, {columns: "x"}, {columns: [null, 5]}, {columns: [], rows: [{a: 1}]}, "x"]) assert.ok(typeof T.html(bad) === "string");
});
check("an empty table shows the empty-state component", () => {
  const h = T.html({columns: COLS, rows: [], caption: "Deals", empty: "No deals yet"});
  assert.ok(h.includes('class="empty-state') && h.includes("No deals yet") && !h.includes("<tbody"));
  assert.ok(h.includes('class="table-box"'));
  for (const rows of [undefined, null, "x"]) assert.ok(T.html({columns: COLS, rows, caption: "c", empty: "none"}).includes("none"));
  assert.ok(T.html({columns: COLS, rows: [], caption: "c"}).includes("Nothing to show"));      // no empty text given
  assert.ok(T.html({columns: [], rows: [{a: 1}], caption: "c", empty: "no columns"}).includes("no columns"));
});
check("filter bar: a label for every control, escaped, fixed kinds, selected value", () => {
  const h = FB.html({fields: [{key: "s", label: "Share", kind: "text"}, {key: "side", label: "Side", kind: "select", options: ["Buy", "Sell"]}], values: {s: "it", side: "Sell"}});
  assert.strictEqual((h.match(/<label for="/g) || []).length, 2);
  for (const m of h.matchAll(/<label for="([^"]+)"/g)) assert.ok(h.includes(`id="${m[1]}"`), m[1]);
  assert.ok(h.includes('<select') && h.includes('value="it"') && /<option value="Sell" selected>/.test(h) && !/<option value="Buy" selected>/.test(h));
  assert.ok(h.includes('<option value="">All</option>'));
  const ev = FB.html({fields: [{key: EVIL, label: EVIL, kind: "text"}, {key: "x", label: EVIL, kind: "select", options: [EVIL, "ok"]}, {key: "y", label: "y", kind: EVIL}], values: {[EVIL]: EVIL, x: EVIL}});
  assert.ok(!ev.includes("<img") && ev.includes("&lt;img"), ev);
  assert.ok(!/"onerror/.test(ev) && !/<[^>]*\sonerror=/.test(ev.replace(/&lt;[^&]*&gt;/g, "")));
  assert.ok(/<option value="[^"]*&lt;img[^"]*" selected>/.test(ev));
  const qk = `a"onfocus="x`;
  const keyed = FB.html({fields: [{key: qk, label: "L", kind: "select", options: ["o"]}, {key: qk + "2", label: "L", kind: "text"}], values: {}});
  assert.ok(!/"onfocus/.test(keyed) && !/ onfocus=/.test(keyed), keyed);
  const unk = FB.html({fields: [{key: "s", label: "S", kind: "mystery"}], values: {}});
  assert.ok(unk.includes('type="text"') && !unk.includes("<select"));
  const off = FB.html({fields: [{key: "side", label: "Side", kind: "select", options: ["Buy"]}], values: {side: "Nope"}});
  assert.strictEqual((off.match(/ selected>/g) || []).length, 1); assert.ok(off.includes('<option value="" selected>'));   // an unknown value falls back to All
  for (const bad of [undefined, null, {}, {fields: "x"}, {fields: [null, 5, {}]}, {fields: [{key: "a"}], values: null}, {fields: [{key: "__proto__", label: "p", kind: "text"}], values: {}}]) assert.ok(typeof FB.html(bad) === "string");
  assert.ok(FB.html({fields: [{key: "s", label: "S", kind: "text"}], values: {s: 5}}).includes('value=""'));
  assert.ok(!FB.html({fields: [{key: "s", label: "S", kind: "text"}], values: {s: null}}).includes("null"));
  assert.ok(FB.html({fields: [{key: "s", label: "S", kind: "text"}], values: {}}).includes('type="text"'));
});
check("filter bar ids are unique per bar and per field", () => {
  const f = [{key: "a b", label: "A", kind: "text"}, {key: "a_b", label: "B", kind: "text"}];
  const ids = [...FB.html({fields: f, values: {}}).matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
  assert.strictEqual(new Set(ids).size, ids.length); assert.ok(ids.every(i => /^[A-Za-z0-9_-]+$/.test(i)), ids.join());
  const other = [...FB.html({fields: f, values: {}, idPrefix: "deals"}).matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
  assert.ok(other.every(i => !ids.includes(i)) && other.every(i => /^[A-Za-z0-9_-]+$/.test(i)));
  assert.ok(FB.html({fields: f, values: {}, idPrefix: EVIL}).indexOf("<img") < 0);
});
// A very small element fake, enough to drive mount() without a browser.
function fakeEl() {
  const listeners = {}, el = {innerHTML: "", focusedKey: null, listeners};
  el.addEventListener = (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); };
  el.fire = (t, target) => (listeners[t] || []).forEach(fn => fn({type: t, target}));
  el.querySelector = () => null;
  el.removeEventListener = (t, fn) => { listeners[t] = (listeners[t] || []).filter(f => f !== fn); };
  return el;
}
check("table mount: sorts on click, flips direction, keeps rows safe, update re-renders", () => {
  const el = fakeEl();
  const m = T.mount(el, {columns: COLS, rows: trows, caption: "Deals", empty: "none", sort: {key: "q", dir: "asc"}});
  assert.ok(el.innerHTML.includes("<table") && el.innerHTML.includes('aria-sort="ascending"'));
  const click = (key) => el.fire("click", {closest: (sel) => /button/.test(sel) ? {getAttribute: (a) => a === "data-sort-key" ? key : null} : null});
  click("q"); assert.ok(el.innerHTML.includes('aria-sort="descending"'));
  click("q"); assert.ok(el.innerHTML.includes('aria-sort="ascending"'));
  click("s"); assert.ok(/aria-sort="ascending"[^>]*><button[^>]*>Share/.test(el.innerHTML));
  click("not-a-column"); click("__proto__"); click(null);
  assert.ok(/aria-sort="ascending"[^>]*><button[^>]*>Share/.test(el.innerHTML));
  el.fire("click", {closest: () => null});
  m.update([]); assert.ok(el.innerHTML.includes("none") && !el.innerHTML.includes("<tbody"));
  m.update([{s: "ONE", q: 1}]); assert.ok(el.innerHTML.includes("ONE"));
  m.update(undefined); assert.ok(el.innerHTML.includes("none"));
  assert.strictEqual(trows[0].s, "ITC");
});
check("filter bar mount: reports changes once, only for its own fields, with a copy", () => {
  const el = fakeEl(), got = [];
  const m = FB.mount(el, {fields: [{key: "s", label: "S", kind: "text"}, {key: "side", label: "Side", kind: "select", options: ["Buy", "Sell"]}], values: {}}, (v) => got.push(v));
  assert.ok(el.innerHTML.includes("<label"));
  const typed = (key, value, type) => el.fire(type || "input", {getAttribute: (a) => a === "data-filter-key" ? key : null, value});
  typed("s", "it"); typed("s", "it", "change"); typed("side", "Sell"); typed("nope", "x"); typed("__proto__", "x"); typed("s", "it");
  assert.deepStrictEqual(got, [{s: "it"}, {s: "it", side: "Sell"}]);
  got[0].s = "tampered"; typed("s", "itc");
  assert.deepStrictEqual(got[2], {s: "itc", side: "Sell"});
  assert.deepStrictEqual(m.values(), {s: "itc", side: "Sell"});
  const none = fakeEl(); FB.mount(none, {fields: [{key: "s", label: "S", kind: "text"}], values: {}}, undefined);
  none.fire("input", {getAttribute: () => "s", value: "x"});
});

check("fix round 1: filter bar mount drops an initial select value that is not an option", () => {
  const el = fakeEl();
  const m = FB.mount(el, {fields: [{key: "side", label: "S", kind: "select", options: ["Buy"]}, {key: "t", label: "T", kind: "text"}], values: {side: "Nope", t: "x"}}, () => {});
  assert.deepStrictEqual(m.values(), {t: "x"});
  assert.deepStrictEqual(FB.mount(fakeEl(), {fields: [{key: "side", label: "S", kind: "select", options: ["Buy"]}], values: {side: "Buy"}}).values(), {side: "Buy"});
});
check("fix round 1: a select change carrying a value that is not an option is ignored", () => {
  const el = fakeEl(), got = [];
  FB.mount(el, {fields: [{key: "side", label: "S", kind: "select", options: ["Buy"]}], values: {}}, (v) => got.push(v));
  const send = (value) => el.fire("change", {getAttribute: () => "side", value});
  send("Hold"); send("Buy"); send("Hold");
  assert.deepStrictEqual(got, [{side: "Buy"}]);
});
check("fix round 1: two bars mounted without an idPrefix get different ids; an idPrefix still wins; html stays pure", () => {
  const f = [{key: "a", label: "A", kind: "text"}], idsOf = (e) => [...e.innerHTML.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
  const e1 = fakeEl(), e2 = fakeEl(), e3 = fakeEl();
  FB.mount(e1, {fields: f}); FB.mount(e2, {fields: f}); FB.mount(e3, {fields: f, idPrefix: "deals"});
  assert.ok(idsOf(e1).length === 1 && idsOf(e1)[0] !== idsOf(e2)[0]);
  assert.ok(idsOf(e3)[0].startsWith("deals-"));
  assert.strictEqual(FB.html({fields: f}), FB.html({fields: f}));
});
check("fix round 1: mounting twice on one element does not stack listeners; destroy removes them", () => {
  const el = fakeEl(); let draws = 0;
  const opts = {columns: [{key: "s", label: "S", type: "text", format: (v) => { draws++; return String(v); }}], rows: [{s: "a"}], caption: "c", empty: "e"};
  T.mount(el, opts); const m = T.mount(el, opts);
  draws = 0;
  const click = () => el.fire("click", {closest: () => ({getAttribute: () => "s"})});
  click(); assert.strictEqual(draws, 1);
  m.destroy(); draws = 0; click(); assert.strictEqual(draws, 0);
  const el2 = fakeEl(), got = [];
  const fo = {fields: [{key: "s", label: "S", kind: "text"}], values: {}};
  FB.mount(el2, fo, (v) => got.push(v)); const fm = FB.mount(el2, fo, (v) => got.push(v));
  el2.fire("input", {getAttribute: () => "s", value: "x"}); assert.strictEqual(got.length, 1);
  fm.destroy(); el2.fire("input", {getAttribute: () => "s", value: "y"}); assert.strictEqual(got.length, 1);
});
check("fix round 1: a sort on a sortable:false column is ignored", () => {
  const cols = [{key: "s", label: "S", type: "text", sortable: false}, {key: "q", label: "Q", type: "number"}];
  const h = T.html({columns: cols, rows: [{s: "b", q: 1}, {s: "a", q: 2}], sort: {key: "s", dir: "asc"}, caption: "c", empty: "e"});
  assert.ok(!h.includes("aria-sort") && h.indexOf(">b<") < h.indexOf(">a<"));
});
check("fix round 1: duplicate column keys put aria-sort on the first header only", () => {
  const cols = [{key: "q", label: "First", type: "number"}, {key: "q", label: "Second", type: "number"}];
  const h = T.html({columns: cols, rows: [{q: 2}, {q: 1}], sort: {key: "q", dir: "asc"}, caption: "c", empty: "e"});
  assert.strictEqual((h.match(/aria-sort=/g) || []).length, 1);
  assert.ok(/aria-sort="ascending"[^>]*><button[^>]*>First/.test(h));
});
check("fix round 1: an empty table keeps its name visible and adds no nested glass", () => {
  const h = T.html({columns: COLS, rows: [], caption: EVIL, empty: "No deals yet"});
  assert.ok(h.includes('class="table-title"') && h.includes("&lt;img") && !h.includes("<img"));
  assert.ok(h.indexOf("table-title") < h.indexOf("No deals yet"));
  assert.ok(!/glass/.test(h) && h.includes('class="empty-state"'));
  assert.ok(Empty.html({title: "t", body: "b"}).includes("glass"));          // the normal panel is unchanged
});
check("fix round 1: a zoned time below 1e11 ms is not a time and cannot be fresh", () => {
  for (const v of ["1970-01-01T00:00Z", "1970-01-01T00:00:00+05:30", "1973-03-03T09:46:39Z"]) {
    assert.strictEqual(F.ist(v, "2026-12-14T10:00:00+05:30"), "time not known", v); assert.strictEqual(F.isTime(v), false, v);
    assert.ok(Fresh.html({state: "fresh", asOf: v}).includes("Time not verified"), v);
  }
  assert.strictEqual(F.isTime("1973-03-03T09:46:40Z"), true);
});

check("fix round 2: an old mount's destroy does not unregister a newer mount", () => {
  const count = (el) => Object.values(el.listeners).reduce((n, l) => n + l.length, 0);
  const el = fakeEl(), opts = {columns: COLS, rows: trows, caption: "c", empty: "e"};
  const m1 = T.mount(el, opts); T.mount(el, opts); m1.destroy(); T.mount(el, opts);
  assert.strictEqual(el.listeners.click.length, 1);
  const el2 = fakeEl(), fo = {fields: [{key: "s", label: "S", kind: "text"}], values: {}};
  const f1 = FB.mount(el2, fo, () => {}); FB.mount(el2, fo, () => {}); f1.destroy(); FB.mount(el2, fo, () => {});
  assert.strictEqual(count(el2), 2);                       // one "input" and one "change"
});
check("fix round 2: generated id prefixes cannot collide with a valid explicit one, and a bad explicit one is not shared", () => {
  const f = [{key: "a", label: "A", kind: "text"}], id = (o) => { const e = fakeEl(); FB.mount(e, Object.assign({fields: f}, o)); return /<input type="text" id="([^"]+)"/.exec(e.innerHTML)[1]; };
  const auto = []; for (let i = 0; i < 6; i++) auto.push(id({}));
  for (let i = 1; i <= 12; i++) auto.push(id({idPrefix: "filter" + i}), id({idPrefix: "_bar" + i}));   // valid explicit, and a shape that is not valid
  const bad = [id({idPrefix: "9x"}), id({idPrefix: "a b"}), id({idPrefix: EVIL}), id({idPrefix: ""})];
  const all = auto.concat(bad);
  assert.strictEqual(new Set(all).size, all.length, all.join());
  assert.ok(all.every(i => /^[A-Za-z0-9_-]+$/.test(i)));
  assert.ok(id({idPrefix: "filter4"}).startsWith("filter4-"));
  assert.ok(FB.html({fields: f, idPrefix: "_bar1"}).includes('id="filter-0-a"'));     // html() never trusts an explicit generated-looking prefix
});
check("fix round 2: a time at or after 2100 is not a time and cannot be fresh", () => {
  for (const v of ["9999-12-31T23:59Z", "2100-01-01T00:00Z", "2100-01-01T05:30:00+05:30", 8.64e15, 4102444800000]) {
    assert.strictEqual(F.ist(v, "2026-12-14T10:00:00+05:30"), "time not known", String(v)); assert.strictEqual(F.isTime(v), false, String(v));
    assert.ok(Fresh.html({state: "fresh", asOf: v}).includes("Time not verified"), String(v));
  }
  assert.strictEqual(F.isTime("2099-12-31T23:59Z"), true); assert.strictEqual(F.isTime(4102444799999), true);
});

check("task 5 carry-over: FilterBar.html's second argument cannot reach id or for unless it is a generated prefix", () => {
  const f = [{key: "a", label: "A", kind: "text"}];
  for (const bad of ['x" onclick="y', "filter", "_bar", "_bar1x", "", 5, {}, "_bar1 ", "_bar1\n"]) {
    const h = FB.html({fields: f}, bad);
    assert.ok(h.includes('id="filter-0-a"') && h.includes('for="filter-0-a"') && !h.includes("onclick"), String(bad));
  }
  assert.ok(FB.html({fields: f}, "_bar7").includes('id="_bar7-0-a"'));
});
check("task 5 carry-over: automatically generated FilterBar ids start with _bar", () => {
  const e = fakeEl(); FB.mount(e, {fields: [{key: "a", label: "A", kind: "text"}]});
  assert.ok(/<input type="text" id="_bar\d+-0-a"/.test(e.innerHTML), e.innerHTML);
});

console.log(JSON.stringify({n, failures}));
