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

console.log(JSON.stringify({n, failures}));
