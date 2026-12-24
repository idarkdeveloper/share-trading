// Drives the pure render functions in trading_agent/ui/next/components/ under Node, with no DOM.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_components.py.
const assert = require("assert");
const path = require("path");
const fs = require("fs");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next", "components");
const F = require(path.join(dir, "format.js")), Fresh = require(path.join(dir, "freshness.js"));
F.requireClock(true);   // a time label made with no clock (undefined) fails the harness; only an explicit null means "no clock: the full date"
const Card = require(path.join(dir, "metric-card.js")), Mode = require(path.join(dir, "mode-banner.js"));
const Ana = require(path.join(dir, "analysis-card.js")), Risk = require(path.join(dir, "risk-panel.js"));
const Badge = require(path.join(dir, "status-badge.js")), Empty = require(path.join(dir, "empty-state.js"));
const Bar = require(path.join(dir, "bar-list.js")), Spark = require(path.join(dir, "sparkline.js")), Sect = require(path.join(dir, "section.js"));
const EVIL = `<img src=x onerror=1>&"'`;
const NA = "Not available";

const failures = []; let n = 0;
function check(name, fn) { n++; try { fn(); } catch (e) { failures.push(name + ": " + (e && e.message || e)); } }

check("freshness: the day beside a time comes from the clock the caller passes (o.now), so a label never changes with the real date", () => {
  const Fr = Fresh, asOf = "2026-12-15T05:00:00+00:00";
  const same = Date.parse("2026-12-15T09:00:00+00:00"), next = Date.parse("2026-12-16T09:00:00+00:00");
  assert.ok(/as of 10:30 IST</.test(Fr.html({state: "fresh", asOf, now: same})), Fr.html({state: "fresh", asOf, now: same}));
  assert.ok(/as of 15 Dec, 10:30 IST</.test(Fr.html({state: "fresh", asOf, now: next})), Fr.html({state: "fresh", asOf, now: next}));
  assert.ok(/from 15 Dec, 10:30 IST/.test(Fr.html({state: "stale", asOf, now: next})));
  assert.ok(/data-state="fresh"/.test(Fr.html({state: "fresh", asOf, now: NaN})), "a bad clock falls back, it does not break the label");
});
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
check("signed percent: the engine's own percentage (a trade's pct), never scaled", () => {
  assert.deepStrictEqual(F.signed(3.2, "percent"), {text: "▲ +3.20%", tone: "profit"});
  assert.deepStrictEqual(F.signed(-0.5, "percent"), {text: "▼ −0.50%", tone: "loss"});
  assert.deepStrictEqual(F.signed(0, "percent"), {text: "0.00%", tone: "flat"});
  assert.deepStrictEqual(F.signed(-0, "percent"), {text: "0.00%", tone: "flat"});
  assert.deepStrictEqual(F.signed(0.004, "percent"), {text: "0.00%", tone: "flat"});   // rounds to zero: no arrow
  assert.deepStrictEqual(F.signed(100, "percent"), {text: "▲ +100.00%", tone: "profit"});
  for (const v of [undefined, null, NaN, Infinity, -Infinity, "3.2", 1e20, [], {}]) assert.deepStrictEqual(F.signed(v, "percent"), {text: NA, tone: "none"}, String(v));
});
check("esc", () => {
  assert.strictEqual(F.esc(`<>&"'`), "&lt;&gt;&amp;&quot;&#39;");
  assert.strictEqual(F.esc(null), ""); assert.strictEqual(F.esc(undefined), "");
  assert.strictEqual(F.esc(0), "0");
});
check("ist", () => {
  assert.strictEqual(F.ist(null), "time not known");
  assert.strictEqual(F.ist("garbage"), "time not known");
  assert.ok(/IST$/.test(F.ist("2026-12-14T13:42:00+05:30", null)));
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
  assert.ok(Fresh.html({state: "fresh", asOf: "2026-12-14T13:42:00+05:30", now: null}).includes("Fresh · as of"));
  assert.ok(Fresh.html({state: "stale", asOf: "2026-12-14T09:00:00+05:30", now: null, why: "stopped"}).includes("· stopped"));
  assert.ok(Fresh.html({state: "unavailable", why: "NSE did not answer"}).includes("Unavailable · NSE did not answer"));
  assert.ok(Fresh.html({state: "unknown"}).includes("Time not verified"));
  assert.ok(Fresh.html({state: "bogus"}).includes("Time not verified"));
});
check("fresh without a usable time is never called fresh; bad arguments do not throw", () => {
  assert.ok(Fresh.html({state: "fresh"}).includes("Time not verified"));
  assert.ok(Fresh.html({state: "fresh", asOf: "junk"}).includes("Time not verified"));
  for (const v of [null, undefined, "x", 5]) assert.ok(Fresh.html(v).includes("Time not verified"));
  assert.ok(!/data-tone="profit"/.test(Fresh.html({state: "stale", asOf: "2026-12-14T09:00:00+05:30", now: null})));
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
  assert.ok(!Ana.html({...base, filters: undefined}).includes("Not passed"));   // missing data is not a failed check
  assert.ok(Ana.html({...base, asOf: "2026-12-14T13:42:00+05:30", now: null}).includes("IST"));
});
check("analysis card: missing filter data and a missing reason read Not available; only an explicit failure reads Not passed", () => {
  const base = {symbol: "ITC", call: "BUY", permission: "p", order: "o"};
  for (const f of [undefined, null, {}, {text: "x"}, "no", 5, []]) {
    const h = Ana.html({...base, reason: "r", filters: f}); assert.ok(!h.includes("Not passed") && !h.includes("Passed"), JSON.stringify(f));
    assert.ok(/Buy filters<\/dt><dd>Not available/.test(h), JSON.stringify(f));
    assert.ok(!/data-tone="profit"/.test(h));
  }
  assert.ok(/Buy filters<\/dt><dd>Not passed · why/.test(Ana.html({...base, reason: "r", filters: {ok: false, text: "why"}})));
  assert.ok(/Buy filters<\/dt><dd>Passed/.test(Ana.html({...base, reason: "r", filters: {ok: true}})));
  for (const r of [undefined, null, "", "   ", "\u200b\u200b"]) {
    const h = Ana.html({...base, reason: r, filters: {ok: true}});
    assert.ok(!h.includes('<p class="analysis-reason"></p>'), JSON.stringify(r)); assert.ok(/analysis-reason">Not available</.test(h), JSON.stringify(r));
  }
  assert.ok(/analysis-reason">because</.test(Ana.html({...base, reason: "because", filters: {ok: true}})));
});
check("Format.shown: text that is empty once whitespace and invisible characters are removed is Not available", () => {
  for (const v of ["\u200b", "\u200c\u200d", "\u2060", "\ufeff", "\u00ad", " \u200b \ufeff\u00ad\u2060 ", "\t\n\u200b"]) assert.strictEqual(F.shown(v), NA, JSON.stringify(v));
  assert.strictEqual(F.shown("a\u200bb"), "a\u200bb"); assert.strictEqual(F.shown("x"), "x");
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
check("mode banner: the mode is written once, as the caller's full sentence, with its tone; STOPPED and unknown keep their word", () => {
  const sentence = "Real orders: you approve each";
  for (const b of ["recommend", "recommend-live", "practice", "dry", "approve", "auto"]) {
    const h = Mode.html({badge: b, text: sentence});
    assert.strictEqual(h.split(sentence).length - 1, 1, b + " says it once");
    assert.ok(h.includes(`<span class="mode-badge">${sentence}</span>`), b); assert.ok(!h.includes("mode-text"), b);
    assert.ok(!/·/.test(h), b + " has no short badge words");
  }
  const words = {auto: "Real orders · agent places them", practice: "Practice · agent trades practice money", approve: "Real orders · you approve each", dry: "Dry run · approvals go to practice",
    "recommend-live": "Recommendations only · real orders on", recommend: "Recommendations only · no orders"};
  for (const [b, t] of Object.entries(words)) { assert.ok(Mode.html({badge: b}).includes(`>${t}<`), b + " falls back to its short words without a sentence"); assert.ok(!/live prices/i.test(Mode.html({badge: b})), b); }
  const st = Mode.html({badge: "stopped", text: "All trading is stopped."});
  assert.ok(st.includes(">STOPPED<") && st.includes("All trading is stopped.") && st.includes('data-tone="loss"'));
  const un = Mode.html({badge: "", text: "Could not reach the engine"});
  assert.ok(un.includes(">Mode not known<") && un.includes("Could not reach the engine") && un.includes('data-tone="warning"'));
  assert.ok(Mode.html({badge: "auto", text: sentence}).includes('data-tone="loss"') && Mode.html({badge: "approve", text: sentence}).includes('data-tone="warning"'));
  const ev = Mode.html({badge: "approve", text: EVIL}); assert.ok(!ev.includes("<img") && ev.includes("&lt;img"));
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
  assert.ok(Fresh.html({state: "fresh", asOf: ms, now: null}).includes("Fresh · as of"));
  assert.ok(Fresh.html({state: "stale", asOf: ms, now: null}).includes("Stale · from"));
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


// ---- Task 5: dialog, drawer, toast and chart panel -------------------------------------------------------------------
let Dlg = require(path.join(dir, "confirmation-dialog.js")), Drawer = require(path.join(dir, "detail-drawer.js"));
// The shipped dialog keeps only the first Stop registration, so every rig that registers one works on a fresh module instance (the browser build has no reset).
function fresh() { for (const f of ["confirmation-dialog.js", "detail-drawer.js"]) delete require.cache[require.resolve(path.join(dir, f))]; Dlg = require(path.join(dir, "confirmation-dialog.js")); Drawer = require(path.join(dir, "detail-drawer.js")); }
const Toast = require(path.join(dir, "toast.js")), C = require(path.join(dir, "chart-panel.js"));

// A small DOM fake: elements with children, attributes, events that bubble to the document, focus, <dialog>.
// querySelectorAll ignores the selector text and returns the focusable descendants (the only thing the components ask for).
function domFake() {
  const doc = {activeElement: null, listeners: {}};
  const hasClass = (n, c) => (n.attrs.class || "").split(/\s+/).includes(c);
  function el(tag) {
    const n = {tag, attrs: {}, listeners: {}, children: [], parent: null, isConnected: false, textContent: "", innerHTML: "", disabled: false, value: "", open: false, className: ""};
    n.setAttribute = (k, v) => { n.attrs[k] = String(v); if (k === "class") n.className = String(v); };
    n.getAttribute = (k) => (k in n.attrs ? n.attrs[k] : null);
    n.removeAttribute = (k) => { delete n.attrs[k]; };
    n.addEventListener = (t, f) => { (n.listeners[t] = n.listeners[t] || []).push(f); };
    n.removeEventListener = (t, f) => { n.listeners[t] = (n.listeners[t] || []).filter(x => x !== f); };
    n.appendChild = (c) => { c.parent = n; n.children.push(c); (function mark(x) { x.isConnected = n.isConnected; x.children.forEach(mark); })(c); return c; };
    n.contains = (x) => { for (; x; x = x.parent) if (x === n) return true; return false; };
    n.remove = () => {
      if (n.parent) n.parent.children = n.parent.children.filter(x => x !== n);
      if (doc.activeElement && n.contains(doc.activeElement)) doc.activeElement = doc.body;
      n.parent = null; (function mark(x) { x.isConnected = false; x.children.forEach(mark); })(n);
    };
    n.focus = () => { if (n.isConnected && !n.disabled) doc.activeElement = n; };
    n.all = () => { const out = []; (function walk(x) { x.children.forEach(c => { out.push(c); walk(c); }); })(n); return out; };
    n.querySelectorAll = () => n.all().filter(c => !c.disabled && (["button", "input", "select", "textarea"].includes(c.tag) || (c.tag === "a" && "href" in c.attrs) || ("tabindex" in c.attrs && c.attrs.tabindex !== "-1")));
    n.querySelector = (sel) => n.all().find(c => sel[0] === "." ? hasClass(c, sel.slice(1)) : c.tag === sel) || null;
    n.fire = (type, ev) => {
      ev = Object.assign({type, target: n, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }}, ev);
      for (let x = n; x; x = x.parent || (x === doc ? null : doc)) { (x.listeners[type] || []).slice().forEach(f => f(ev)); if (x === doc) break; }
      return ev;
    };
    n.showModal = () => { n.open = true; };
    n.close = () => { if (n.open) { n.open = false; n.fire("close"); } };
    n.closest = () => null;
    return n;
  }
  doc.createElement = el;
  doc.body = el("body"); doc.body.isConnected = true; doc.activeElement = doc.body;
  doc.documentElement = el("html"); doc.documentElement.isConnected = true;
  doc.addEventListener = (t, f) => { (doc.listeners[t] = doc.listeners[t] || []).push(f); };
  doc.removeEventListener = (t, f) => { doc.listeners[t] = (doc.listeners[t] || []).filter(x => x !== f); };
  doc.fire = (type, ev) => { ev = Object.assign({type, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }}, ev); (doc.listeners[type] || []).slice().forEach(f => f(ev)); return ev; };
  doc.querySelector = (sel) => doc.body.querySelector(sel);
  doc.parent = null;
  doc.body.parent = doc; doc.documentElement.parent = doc;   // so events bubble to the document
  doc.docListeners = doc.listeners;
  global.document = doc;
  return doc;
}
const find = (root, cls) => root.all().find(c => (c.attrs.class || "").split(/\s+/).includes(cls));
const settled = (p) => { const s = {v: undefined, done: false}; p.then(v => { s.v = v; s.done = true; }); return s; };
const tick = () => new Promise(r => setImmediate(r));
const pending = [];   // async checks: run one after another once the sync ones are done (they share the global document)
function acheck(name, fn) { n++; pending.push({name, fn}); }

check("typed word gates confirm", () => {
  const m = Dlg.model({title: "Stop", body: "b", confirmLabel: "Stop all trading", typed: "HALT"});
  assert.strictEqual(m.canConfirm("HALT"), true);
  for (const v of ["", "halt", "HALT ", " HALT", "HALTT", null, undefined, 5, ["HALT"], {toString: () => "HALT"}, "HALT\n", "ＨＡＬＴ"]) assert.strictEqual(m.canConfirm(v), false, String(v));
  assert.strictEqual(Dlg.model({title: "t", body: "b", confirmLabel: "OK"}).canConfirm(""), true);
  assert.strictEqual(Dlg.model({title: "t", body: "b", confirmLabel: "OK"}).canConfirm(undefined), true);
});
check("a typed word that is not a usable string fails closed", () => {
  for (const typed of ["", 5, true, {}, []]) {
    const m = Dlg.model({title: "t", body: "b", confirmLabel: "OK", typed});
    for (const v of ["", "x", "5", "true", typed]) assert.strictEqual(m.canConfirm(v), false, String(typed) + "/" + String(v));
  }
  for (const typed of [undefined, null]) assert.strictEqual(Dlg.model({typed}).canConfirm(""), true);
});
check("dialog model has safe defaults for missing or odd options", () => {
  for (const o of [undefined, null, 5, "x", {}]) { const m = Dlg.model(o); assert.ok(m.title && m.confirmLabel && typeof m.body === "string", String(o)); }
  const m = Dlg.model({title: EVIL, body: EVIL, confirmLabel: EVIL});
  assert.strictEqual(m.title, EVIL); assert.strictEqual(m.body, EVIL); assert.strictEqual(m.confirmLabel, EVIL);   // raw: the view uses textContent
});

function openDialog(doc, opts) {
  const p = Dlg.open(opts), dlg = doc.body.children.find(c => c.tag === "dialog");
  return {p, s: settled(p), dlg, cancel: dlg && find(dlg, "dialog-cancel"), confirm: dlg && find(dlg, "dialog-confirm"), input: dlg && dlg.all().find(c => c.tag === "input")};
}
acheck("dialog: native dialog, dense glass, focus starts on Cancel, text only via textContent", async () => {
  const doc = domFake(), opener = doc.createElement("button"); doc.body.appendChild(opener); opener.focus();
  const d = openDialog(doc, {title: EVIL, body: EVIL, confirmLabel: EVIL, typed: EVIL});
  assert.ok(d.dlg.open && d.dlg.attrs.class.includes("glass-dense") && d.dlg.attrs.class.includes("confirm-dialog"));
  assert.strictEqual(doc.activeElement, d.cancel);
  assert.strictEqual(d.cancel.tag, "button"); assert.strictEqual(d.cancel.getAttribute("type"), "button"); assert.strictEqual(d.cancel.textContent, "Cancel");
  assert.strictEqual(d.confirm.textContent, EVIL);
  assert.strictEqual(d.dlg.all().find(c => c.tag === "h2").textContent, EVIL);
  assert.strictEqual(d.dlg.all().find(c => c.tag === "p").textContent, EVIL);
  assert.ok(d.dlg.all().find(c => c.tag === "label").textContent.includes(EVIL));
  for (const c of [d.dlg, ...d.dlg.all()]) assert.strictEqual(c.innerHTML, "", "no innerHTML on " + c.tag);   // never innerHTML from input
  assert.ok(d.dlg.getAttribute("aria-labelledby") && d.dlg.getAttribute("aria-describedby"));
  assert.strictEqual(doc.documentElement.getAttribute("data-dialog-open"), "true");
  d.cancel.fire("click"); assert.strictEqual(await d.p, false);
  assert.strictEqual(doc.activeElement, opener);                      // focus returns to the opener
  assert.strictEqual(doc.body.children.length, 1); assert.strictEqual(doc.documentElement.getAttribute("data-dialog-open"), null);
});
acheck("dialog: cancelOpen() resolves the open dialog false (never true), and does nothing when none is open", async () => {
  const doc = domFake(); assert.doesNotThrow(() => Dlg.cancelOpen());
  const d = openDialog(doc, {title: "t", body: "b", confirmLabel: "Go"});
  Dlg.cancelOpen(); assert.strictEqual(await d.p, false);
  assert.strictEqual(doc.body.children.filter(c => c.tag === "dialog").length, 0); assert.strictEqual(doc.documentElement.getAttribute("data-dialog-open"), null);
  const t = openDialog(doc, {title: "t", body: "b", confirmLabel: "Go", typed: "HALT"}); t.input.value = "HALT"; t.input.fire("input");
  Dlg.cancelOpen(); assert.strictEqual(await t.p, false, "a dialog that could be confirmed is still cancelled, not confirmed");
  const e = openDialog(doc, {title: "t", body: "b"}); e.cancel.fire("click"); await e.p; assert.doesNotThrow(() => Dlg.cancelOpen());
});
check("drawer: closeOpen() closes the open drawer and returns focus, and does nothing when none is open", () => {
  const doc = domFake(), opener = doc.createElement("button"); doc.body.appendChild(opener); opener.focus();
  assert.doesNotThrow(() => Drawer.closeOpen());
  Drawer.open({title: "t", html: ""}); assert.ok(find(doc.body, "detail-drawer"));
  Drawer.closeOpen(); assert.ok(!find(doc.body, "detail-drawer")); assert.strictEqual(doc.activeElement, opener);
  assert.strictEqual((doc.listeners.keydown || []).length, 0); assert.doesNotThrow(() => Drawer.closeOpen());
});
acheck("dialog: Escape, backdrop click and Cancel resolve false; resolves exactly once", async () => {
  const doc = domFake();
  for (const how of ["cancel", "backdrop", "button", "close"]) {
    const d = openDialog(doc, {title: "t", body: "b", confirmLabel: "Go"});
    let calls = 0; d.p.then(() => calls++);
    if (how === "cancel") { const ev = d.dlg.fire("cancel"); assert.ok(ev.defaultPrevented); }
    if (how === "backdrop") d.dlg.fire("click", {target: d.dlg});
    if (how === "button") d.cancel.fire("click");
    if (how === "close") d.dlg.close();
    assert.strictEqual(await d.p, false, how);
    d.dlg.fire("close"); d.cancel.fire("click"); d.confirm.fire("click"); d.dlg.fire("cancel"); await tick();
    assert.strictEqual(calls, 1, how); assert.strictEqual(doc.body.children.length, 0, how);
  }
  const d = openDialog(doc, {title: "t", body: "b", confirmLabel: "Go"});
  d.dlg.fire("click", {target: d.cancel});   // a click that bubbled from inside the box is not a backdrop click
  await tick(); assert.strictEqual(d.s.done, false); assert.ok(d.dlg.open);
  d.confirm.fire("click"); assert.strictEqual(await d.p, true);
});
acheck("dialog: the confirm button is disabled until the typed word is exact, and a disabled confirm never resolves true", async () => {
  const doc = domFake();
  const d = openDialog(doc, {title: "Stop", body: "b", confirmLabel: "Stop all trading", typed: "HALT"});
  assert.strictEqual(d.confirm.disabled, true);
  assert.ok(d.dlg.all().some(c => c.tag === "label" && c.textContent.includes("HALT") && c.getAttribute("for") === d.input.getAttribute("id")));
  const type = (v) => { d.input.value = v; d.input.fire("input"); };
  type("halt"); assert.strictEqual(d.confirm.disabled, true);
  type("HALT "); assert.strictEqual(d.confirm.disabled, true);
  d.confirm.fire("click"); await tick(); assert.strictEqual(d.s.done, false);          // click on a disabled confirm (event forced through)
  d.confirm.disabled = false; d.confirm.fire("click"); await tick(); assert.strictEqual(d.s.done, false);   // attribute tampered, word still wrong
  d.confirm.disabled = true;
  type("HALT"); assert.strictEqual(d.confirm.disabled, false);
  type("HALTT"); assert.strictEqual(d.confirm.disabled, true);
  type("HALT"); d.confirm.fire("click"); assert.strictEqual(await d.p, true);
});
acheck("dialog: without a typed word the confirm button is enabled and confirms", async () => {
  const doc = domFake(), d = openDialog(doc, {title: "t", body: "b", confirmLabel: "Go"});
  assert.strictEqual(d.confirm.disabled, false); assert.strictEqual(d.input, undefined);
  d.confirm.fire("click"); assert.strictEqual(await d.p, true);
});
acheck("dialog rows: drawn as a dl between the body and the typed box, every label and value as text", async () => {
  const doc = domFake();
  const rows = [{label: "Mode", value: "REAL money"}, {label: EVIL, value: EVIL}, {label: "Order", value: "BUY 12 × SAMPLE-A"}];
  const d = openDialog(doc, {title: "t", body: "b", confirmLabel: "Go", typed: "A1B2", rows});
  const box = d.dlg.children[0], kinds = box.children.map(c => c.tag);
  assert.deepStrictEqual(kinds, ["h2", "p", "dl", "label", "input", "p", "div"]);   // title, body, rows, typed word, how to type it, buttons
  const dl = box.children[2]; assert.ok((dl.attrs.class || "").split(/\s+/).includes("dialog-rows"));
  assert.deepStrictEqual(dl.children.map(c => c.tag), ["dt", "dd", "dt", "dd", "dt", "dd"]);
  assert.deepStrictEqual(dl.children.map(c => c.textContent), ["Mode", "REAL money", EVIL, EVIL, "Order", "BUY 12 × SAMPLE-A"]);
  for (const c of [d.dlg, ...d.dlg.all()]) assert.strictEqual(c.innerHTML, "", "no innerHTML on " + c.tag);
  assert.ok(d.dlg.getAttribute("aria-describedby").includes(box.children[1].getAttribute("id")));
  assert.strictEqual(d.confirm.disabled, true);                                  // rows change nothing about the typed word
  d.input.value = "A1B2"; d.input.fire("input"); assert.strictEqual(d.confirm.disabled, false);
  d.cancel.fire("click"); assert.strictEqual(await d.p, false);
});
acheck("dialog: a typed word shows how to type it, worded for the word's own length and case", async () => {
  const doc = domFake();
  for (const [word, want] of [["A1B2", "Type the 4 characters exactly as shown, in capitals."], ["HALT", "Type the 4 characters exactly as shown, in capitals."], ["REAL", "Type the 4 characters exactly as shown, in capitals."], ["ENABLE", "Type the 6 characters exactly as shown, in capitals."], ["Sample", "Type the 6 characters exactly as shown."]]) {
    const d = openDialog(doc, {title: "t", body: "b", confirmLabel: "Go", typed: word});
    const hint = d.dlg.all().find(c => c.tag === "p" && (c.attrs.class || "").includes("dialog-hint"));
    assert.ok(hint, word); assert.strictEqual(hint.textContent, want); assert.ok(d.input.getAttribute("aria-describedby").split(" ").includes(hint.getAttribute("id")));
    assert.strictEqual(d.dlg.all().find(c => c.tag === "label").textContent, "Type " + word + " to confirm");   // the label is as it was
    d.cancel.fire("click"); await d.p;
  }
  const none = openDialog(doc, {title: "t", body: "b", confirmLabel: "Go"}); assert.ok(!none.dlg.all().some(c => (c.attrs.class || "").includes("dialog-hint"))); none.cancel.fire("click"); await none.p;
  const broken = openDialog(doc, {title: "t", body: "b", confirmLabel: "Go", typed: ""}); assert.ok(!broken.dlg.all().some(c => (c.attrs.class || "").includes("dialog-hint"))); assert.strictEqual(broken.confirm.disabled, true); broken.cancel.fire("click"); await broken.p;
});
acheck("dialog rows: a row that is not two non-empty strings is skipped, and no more than twelve are drawn", async () => {
  const doc = domFake(), good = {label: "a", value: "b"};
  const junk = [null, undefined, "x", 5, [], ["a", "b"], {}, {label: "a"}, {value: "b"}, {label: "", value: "b"}, {label: "a", value: ""}, {label: "  ", value: "b"}, {label: "a", value: "\n"}, {label: 5, value: "b"}, Object.assign(["x"], {label: "a", value: "b"}), {label: "a", value: 5}, {label: "a", value: null}, {label: {}, value: "b"}, good];
  const d = openDialog(doc, {title: "t", body: "b", confirmLabel: "Go", rows: junk});
  assert.deepStrictEqual(d.dlg.children[0].children[2].children.map(c => c.textContent), ["a", "b"]); d.cancel.fire("click"); await d.p;
  const many = Array.from({length: 13}, (_, i) => ({label: "L" + i, value: "V" + i}));
  const e = openDialog(doc, {title: "t", body: "b", confirmLabel: "Go", rows: many});
  const dd = e.dlg.all().filter(c => c.tag === "dd"); assert.strictEqual(dd.length, 12); assert.strictEqual(dd[11].textContent, "V11"); e.cancel.fire("click"); await e.p;
  const twelve = openDialog(doc, {title: "t", body: "b", confirmLabel: "Go", rows: many.slice(0, 12)}); assert.strictEqual(twelve.dlg.all().filter(c => c.tag === "dd").length, 12); twelve.cancel.fire("click"); await twelve.p;
  assert.deepStrictEqual(Dlg.model({rows: [junk[1], good, ...many]}).rows.length, 12); assert.deepStrictEqual(Dlg.model({rows: [good]}).rows, [good]); assert.deepStrictEqual(Dlg.model({}).rows, []);
});
acheck("dialog rows: without usable rows nothing changes, the markup is the old markup", async () => {
  const doc = domFake();
  for (const opts of [{}, {rows: undefined}, {rows: []}, {rows: [null, {}]}, {rows: "x"}, {rows: {label: "a", value: "b"}}, {rows: {0: {label: "a", value: "b"}, length: 1}}, {rows: 5}, {rows: null}]) {
    const d = openDialog(doc, Object.assign({title: "t", body: "b", confirmLabel: "Go"}, opts));
    assert.deepStrictEqual(d.dlg.children[0].children.map(c => c.tag), ["h2", "p", "div"], JSON.stringify(opts)); assert.strictEqual(d.dlg.all().filter(c => c.tag === "dl").length, 0);
    assert.strictEqual(d.dlg.getAttribute("aria-describedby"), d.dlg.children[0].children[1].getAttribute("id")); d.cancel.fire("click"); await d.p;
  }
});
acheck("dialog: Enter in the typed box confirms only when the word is exact", async () => {
  const doc = domFake(), d = openDialog(doc, {title: "t", body: "b", confirmLabel: "Go", typed: "HALT"});
  for (const v of ["", "halt", "HAL"]) { d.input.value = v; const ev = d.input.fire("keydown", {key: "Enter"}); assert.ok(ev.defaultPrevented); }
  await tick(); assert.strictEqual(d.s.done, false);
  d.input.value = "HALT"; d.input.fire("input"); d.input.fire("keydown", {key: "x"}); await tick(); assert.strictEqual(d.s.done, false);
  d.input.fire("keydown", {key: "Enter"}); assert.strictEqual(await d.p, true);
  const e = openDialog(doc, {title: "t", body: "b", confirmLabel: "Go", typed: "HALT"});   // a gated, disabled confirm cannot be forced by Enter either
  e.input.value = "HALT"; e.confirm.disabled = true; e.input.fire("keydown", {key: "Enter"}); await tick(); assert.strictEqual(e.s.done, false);
  e.cancel.fire("click"); await e.p;
});
acheck("dialog: a second open while one is open is refused (false at once); the first is untouched and still resolves", async () => {
  const doc = domFake(), a = openDialog(doc, {title: "A", body: "b", confirmLabel: "Go"});
  const second = settled(Dlg.open({title: "B", body: "b", confirmLabel: "Go"}));
  await tick(); assert.strictEqual(second.done, true); assert.strictEqual(second.v, false);
  assert.strictEqual(a.s.done, false);                                                  // the first is still waiting
  const dialogs = doc.body.children.filter(c => c.tag === "dialog");
  assert.strictEqual(dialogs.length, 1); assert.strictEqual(dialogs[0], a.dlg); assert.ok(a.dlg.open && a.dlg.isConnected);
  assert.strictEqual(doc.activeElement, a.cancel);                                      // focus was not taken from the first
  assert.strictEqual(doc.documentElement.getAttribute("data-dialog-open"), "true");     // and the refused call did not clear the mark
  a.confirm.fire("click"); assert.strictEqual(await a.p, true);                         // the first can still be confirmed
  assert.strictEqual(doc.documentElement.getAttribute("data-dialog-open"), null);
  const c = openDialog(doc, {title: "C", body: "b", confirmLabel: "Go"});               // and a new one opens normally afterwards
  c.cancel.fire("click"); assert.strictEqual(await c.p, false);
});
acheck("dialog: a refused second open does not let the first be closed by it, and a typed gate still holds", async () => {
  const doc = domFake(), a = openDialog(doc, {title: "A", body: "b", confirmLabel: "Go", typed: "HALT"});
  assert.strictEqual(await Dlg.open({title: "B", body: "b", confirmLabel: "Go"}), false);
  a.input.value = "HAL"; a.input.fire("input"); a.confirm.fire("click"); await tick(); assert.strictEqual(a.s.done, false);
  a.cancel.fire("click"); assert.strictEqual(await a.p, false);
});
acheck("dialog: no showModal, or a showModal that throws, resolves false, leaves nothing behind and does not wedge the next dialog", async () => {
  for (const how of ["missing", "throws"]) {
    const doc = domFake(), mk = doc.createElement, opener = doc.createElement("button"); doc.body.appendChild(opener); opener.focus();
    doc.createElement = (t) => { const e = mk(t); if (t === "dialog") { if (how === "missing") delete e.showModal; else e.showModal = () => { throw new Error("InvalidStateError"); }; } return e; };
    let v = "unset", err = null;
    try { v = await Dlg.open({title: "t", body: "b", confirmLabel: "Go", typed: "HALT"}); } catch (e) { err = e; }
    assert.strictEqual(err, null, how); assert.strictEqual(v, false, how);
    assert.strictEqual(doc.body.children.filter(c => c.tag === "dialog").length, 0, how);
    assert.strictEqual(doc.documentElement.getAttribute("data-dialog-open"), null, how);
    assert.strictEqual(doc.activeElement, opener, how);
    doc.createElement = mk;                                                              // a working dialog opens afterwards: nothing is stuck
    const d = openDialog(doc, {title: "t", body: "b", confirmLabel: "Go"});
    assert.ok(d.dlg && d.dlg.open, how); d.confirm.fire("click"); assert.strictEqual(await d.p, true, how);
  }
});
acheck("dialog: without a document it resolves false instead of throwing", async () => {
  const saved = global.document; delete global.document;
  try { assert.strictEqual(await Dlg.open({title: "t", body: "b", confirmLabel: "Go"}), false); } finally { global.document = saved; }
});

check("drawer: title is escaped, the html argument is the one raw entry, dense glass, labelled dialog", () => {
  const doc = domFake(), d = Drawer.open({title: EVIL, html: "<p class='x'>hello</p>"});
  const aside = find(doc.body, "detail-drawer");
  assert.ok(aside.attrs.class.includes("glass-dense")); assert.strictEqual(aside.getAttribute("role"), "dialog"); assert.strictEqual(aside.getAttribute("aria-modal"), "true");
  const h = aside.all().find(c => c.tag === "h2"); assert.strictEqual(h.textContent, EVIL); assert.strictEqual(h.innerHTML, "");
  assert.strictEqual(aside.getAttribute("aria-labelledby"), h.getAttribute("id"));
  assert.strictEqual(find(aside, "drawer-body").innerHTML, "<p class='x'>hello</p>");
  assert.ok(!aside.all().some(c => c.innerHTML.includes("<img")));
  d.close();
});
check("drawer: a missing html or odd options give an empty body, not 'undefined'", () => {
  for (const o of [undefined, null, {}, {title: "t"}, {title: "t", html: 5}, {title: "t", html: null}]) {
    const doc = domFake(), d = Drawer.open(o);
    assert.strictEqual(find(doc.body, "drawer-body").innerHTML, "", String(o)); d.close();
  }
});
check("drawer: focus goes in, Tab and Shift+Tab stay inside, Escape closes and focus returns to the opener", () => {
  const doc = domFake(), opener = doc.createElement("button"), outside = doc.createElement("button");
  doc.body.appendChild(opener); doc.body.appendChild(outside); opener.focus();
  const d = Drawer.open({title: "t", html: ""});
  const aside = find(doc.body, "detail-drawer"), closeBtn = find(aside, "drawer-close");
  const body = find(aside, "drawer-body"), a = doc.createElement("a"), b = doc.createElement("button");
  a.setAttribute("href", "#x"); body.appendChild(a); body.appendChild(b);       // content the caller's html would hold
  assert.strictEqual(closeBtn.tag, "button"); assert.strictEqual(doc.activeElement, closeBtn);
  b.focus(); let ev = doc.fire("keydown", {key: "Tab"}); assert.ok(ev.defaultPrevented); assert.strictEqual(doc.activeElement, closeBtn);
  ev = doc.fire("keydown", {key: "Tab", shiftKey: true}); assert.ok(ev.defaultPrevented); assert.strictEqual(doc.activeElement, b);
  a.focus(); ev = doc.fire("keydown", {key: "Tab"}); assert.ok(!ev.defaultPrevented && doc.activeElement === a);   // middle of the loop: the browser moves it
  outside.focus(); doc.fire("keydown", {key: "Tab"}); assert.strictEqual(doc.activeElement, closeBtn);          // focus that escaped is pulled back
  doc.fire("keydown", {key: "a"}); assert.ok(aside.isConnected);
  doc.fire("keydown", {key: "Escape"});
  assert.ok(!aside.isConnected); assert.strictEqual(doc.activeElement, opener);
  assert.strictEqual((doc.listeners.keydown || []).length, 0);      // listeners are gone
});
check("drawer: the close button and the scrim close it; close() is idempotent; one drawer at a time", () => {
  const doc = domFake(), opener = doc.createElement("button"); doc.body.appendChild(opener); opener.focus();
  const d1 = Drawer.open({title: "one", html: ""});
  find(doc.body, "drawer-close").fire("click"); assert.strictEqual(doc.body.all().filter(c => c.attrs.class === "drawer-root").length, 0); assert.strictEqual(doc.activeElement, opener);
  d1.close(); d1.close();
  const d2 = Drawer.open({title: "two", html: ""}); find(doc.body, "drawer-scrim").fire("click"); assert.ok(!doc.body.all().some(c => c.attrs.class === "drawer-root"));
  const a = Drawer.open({title: "A", html: ""}), b = Drawer.open({title: "B", html: ""});
  const roots = doc.body.all().filter(c => c.attrs.class === "drawer-root"); assert.strictEqual(roots.length, 1);
  assert.strictEqual(roots[0].all().find(c => c.tag === "h2").textContent, "B");
  a.close(); assert.strictEqual(doc.body.all().filter(c => c.attrs.class === "drawer-root").length, 1);   // a stale close() does not close the newer drawer
  b.close(); b.close(); d2.close();
  assert.strictEqual(doc.activeElement, opener); assert.strictEqual((doc.listeners.keydown || []).length, 0);
});
check("drawer: a second close() after focus moved elsewhere leaves focus where it is", () => {
  const doc = domFake(), opener = doc.createElement("button"), elsewhere = doc.createElement("button");
  doc.body.appendChild(opener); doc.body.appendChild(elsewhere); opener.focus();
  const d = Drawer.open({title: "t", html: ""}); d.close(); assert.strictEqual(doc.activeElement, opener);
  elsewhere.focus(); d.close(); d.close(); assert.strictEqual(doc.activeElement, elsewhere);
  find(doc.body, "drawer-close") && assert.fail("drawer should be gone");
});
check("drawer: className and onClose are optional; onClose runs once, after focus is back, however the drawer closed", () => {
  for (const how of ["close", "escape", "scrim", "button", "closeOpen"]) {
    const doc = domFake(), opener = doc.createElement("button"); doc.body.appendChild(opener); opener.focus(); const seen = [];
    const d = Drawer.open({title: "t", html: "", className: "rs-drawer other-1", onClose: () => seen.push(doc.activeElement === opener)});
    assert.strictEqual(find(doc.body, "drawer-root").attrs.class, "drawer-root rs-drawer other-1");
    if (how === "close") d.close(); else if (how === "escape") doc.fire("keydown", {key: "Escape"}); else if (how === "scrim") find(doc.body, "drawer-scrim").fire("click"); else if (how === "button") find(doc.body, "drawer-close").fire("click"); else Drawer.closeOpen();
    d.close(); Drawer.closeOpen(); assert.deepStrictEqual(seen, [true], how);
  }
  const doc = domFake(), d = Drawer.open({title: "t", html: "", className: '"><script>', onClose: () => { throw new Error("handler failed"); }});
  assert.strictEqual(find(doc.body, "drawer-root").attrs.class, "drawer-root", "an odd class name is dropped"); assert.doesNotThrow(() => d.close()); assert.ok(!find(doc.body, "drawer-root"));
  const e = domFake(), p = Drawer.open({title: "t", html: ""}); assert.strictEqual(find(e.body, "drawer-root").attrs.class, "drawer-root"); p.close();
});
check("drawer: while a confirmation dialog is open, Escape and Tab belong to the dialog, not the drawer", () => {
  const doc = domFake(), d = Drawer.open({title: "t", html: ""}), aside = find(doc.body, "detail-drawer");
  doc.documentElement.setAttribute("data-dialog-open", "true");
  doc.fire("keydown", {key: "Escape"}); assert.ok(aside.isConnected);
  const out = doc.createElement("button"); doc.body.appendChild(out); out.focus();
  const ev = doc.fire("keydown", {key: "Tab"}); assert.ok(!ev.defaultPrevented && doc.activeElement === out);
  doc.documentElement.removeAttribute("data-dialog-open"); doc.fire("keydown", {key: "Escape"}); assert.ok(!aside.isConnected);
  d.close();
});

function toastDoc() { const doc = domFake(); Toast.clear(); Toast.prepare(); return doc; }   // the page prepares the region at start
acheck("toast: the polite live region exists before the first toast is put in it", async () => {
  const doc = domFake(); Toast.clear();
  Toast.prepare();
  const region = find(doc.body, "toast-region");
  assert.ok(region && region.getAttribute("aria-live") === "polite" && region.children.length === 0);
  Toast.prepare(); assert.strictEqual(doc.body.all().filter(c => c.attrs.class === "toast-region").length, 1);   // idempotent
  Toast.show("first"); assert.strictEqual(region.children.length, 1);                                         // prepared: shown at once
  // not prepared (a page that never called prepare): the region is made first and the toast goes in on a later turn
  const doc2 = domFake(); Toast.clear();
  Toast.show("late");
  const r2 = find(doc2.body, "toast-region");
  assert.ok(r2 && r2.getAttribute("aria-live") === "polite", "region made before the toast");
  assert.strictEqual(r2.children.length, 0, "the toast is not inserted in the same turn as the region");
  await new Promise(r => setTimeout(r, 400));
  assert.strictEqual(r2.children.length, 1); assert.ok(r2.children[0].all().some(c => c.textContent === "late"));
  Toast.clear();
});
check("toast: aria-live polite region, text only via textContent, tone from a fixed list", () => {
  const doc = toastDoc();
  Toast.show(EVIL, "profit"); Toast.show("plain", "unknown"); Toast.show("same");
  const region = find(doc.body, "toast-region");
  assert.strictEqual(region.getAttribute("aria-live"), "polite"); assert.strictEqual(doc.body.all().filter(c => c.attrs.class === "toast-region").length, 1);
  const toasts = region.children;
  assert.strictEqual(toasts.length, 3);
  assert.strictEqual(toasts[0].getAttribute("data-tone"), "profit"); assert.strictEqual(toasts[1].getAttribute("data-tone"), "info"); assert.strictEqual(toasts[2].getAttribute("data-tone"), "info");
  assert.ok(toasts[0].all().some(c => c.textContent === EVIL));
  for (const c of [region, ...region.all()]) assert.ok(!c.innerHTML.includes("<img") && c.innerHTML === "", "no innerHTML");
  assert.strictEqual(toasts[0].getAttribute("role"), null); assert.strictEqual(toasts[1].getAttribute("role"), null);
  Toast.show("it failed", "loss"); assert.strictEqual(region.children[3].getAttribute("role"), "alert"); assert.strictEqual(region.children[3].getAttribute("data-tone"), "loss");
  Toast.clear(); assert.strictEqual(region.children.length, 0);
});
check("toast: a warning tone exists, is announced politely, and is never colour alone", () => {
  const doc = toastDoc(); Toast.show("careful", "warning");
  const t = find(doc.body, "toast"); assert.strictEqual(t.getAttribute("data-tone"), "warning"); assert.strictEqual(t.getAttribute("role"), "alert");
  assert.ok(t.all().some(c => c.attrs.class === "toast-mark" && c.textContent === "!"));
  Toast.clear();
});
check("toast: loss and warning are alerts, stay until dismissed, and differ by more than colour", () => {
  const doc = toastDoc();
  const timers = new Map(); let id = 0; const st = global.setTimeout, ct = global.clearTimeout;
  global.setTimeout = (fn, ms) => { timers.set(++id, {fn, ms}); return id; }; global.clearTimeout = (h) => { timers.delete(h); };
  try {
    Toast.show("lost", "loss"); Toast.show("careful", "warning"); Toast.show("fine", "info"); Toast.show("gain", "profit");
    const region = find(doc.body, "toast-region"), [loss, warn, info, prof] = region.children;
    const mark = (t) => t.all().find(c => c.attrs.class === "toast-mark").textContent;
    assert.strictEqual(loss.getAttribute("role"), "alert"); assert.strictEqual(warn.getAttribute("role"), "alert");
    assert.strictEqual(info.getAttribute("role"), null); assert.strictEqual(prof.getAttribute("role"), null);
    assert.strictEqual(mark(loss), "✕"); assert.strictEqual(mark(warn), "!"); assert.notStrictEqual(mark(loss), mark(warn));
    assert.strictEqual(timers.size, 2, "only the info and profit toasts have a timer");
    [...timers.values()].forEach(t => t.fn());
    assert.deepStrictEqual(region.children.map(c => c.getAttribute("data-tone")), ["loss", "warning"], "alerts are still there");
    loss.all().find(c => c.tag === "button").fire("click"); assert.strictEqual(region.children.length, 1);
    Toast.clear();
  } finally { global.setTimeout = st; global.clearTimeout = ct; }
});
check("toast: at the cap the oldest non-alert goes first, and alerts are kept", () => {
  const doc = toastDoc();
  Toast.show("alert-1", "loss"); Toast.show("note-1"); Toast.show("note-2"); Toast.show("note-3");
  Toast.show("note-4"); Toast.show("note-5");
  const region = find(doc.body, "toast-region"), texts = () => region.children.map(c => c.all().find(x => x.attrs.class === "toast-text").textContent);
  assert.ok(texts().includes("alert-1"), texts().join()); assert.ok(!texts().includes("note-1")); assert.ok(texts().includes("note-5"));
  const len = region.children.length; Toast.show("note-6"); assert.strictEqual(region.children.length, len);
  Toast.clear();
  for (let i = 0; i < 6; i++) Toast.show("e" + i, "warning");   // only alerts: all stay, a new alert always shows
  assert.ok(texts().includes("e5") && texts().includes("e0"), texts().join());
  Toast.clear();
});
check("toast: an info or profit toast never evicts an alert; alerts leave only by Dismiss", () => {
  const doc = toastDoc();
  for (const [t, k] of [["loss1", "loss"], ["warn1", "warning"], ["info1", "info"], ["profit1", "profit"], ["loss2", "loss"], ["loss3", "loss"], ["loss4", "loss"], ["warning NEWEST", "warning"], ["info last", "info"]]) Toast.show(t, k);
  const region = find(doc.body, "toast-region"), texts = () => region.children.map(c => c.all().find(x => x.attrs.class === "toast-text").textContent);
  for (const a of ["loss1", "warn1", "loss2", "loss3", "loss4", "warning NEWEST"]) assert.ok(texts().includes(a), a + " in " + texts().join());
  assert.ok(!texts().includes("info1") && !texts().includes("profit1"), "plain toasts made room: " + texts().join());
  const n = region.children.length; Toast.show("more info"); assert.ok(texts().includes("loss1") && texts().includes("warning NEWEST"));
  assert.ok(region.children.length <= n + 1);
  Toast.clear();
  for (let i = 0; i < 6; i++) Toast.show("e" + i, "loss");   // a new alert always shows, even over the cap
  assert.strictEqual(region.children.length, 6); assert.ok(texts().includes("e0") && texts().includes("e5"));
  Toast.show("plain"); assert.strictEqual(region.children.length, 7); assert.ok(texts().includes("e0"), "shown, and no alert evicted");
  Toast.clear();
});
check("table: a non-empty box is a keyboard-scrollable region named from the caption; the sideways cue is a pure rule", () => {
  const T = require(path.join(dir, "data-table.js"));
  const h = T.html({columns: [{key: "a", label: "A"}], rows: [{a: 1}], caption: EVIL});
  assert.ok(/<div class="table-box" tabindex="0" role="region" aria-label="[^"]*&lt;img/.test(h), h.slice(0, 200)); assert.ok(!h.includes("<img"));
  assert.ok(/<div class="table-box" tabindex="0" role="region" aria-label="Table"/.test(T.html({columns: [{key: "a", label: "A"}], rows: [{a: 1}]})));
  assert.ok(!/tabindex/.test(T.html({columns: [{key: "a", label: "A"}], rows: [], caption: "c"})), "an empty table has nothing to scroll");
  assert.strictEqual(T.moreToRight({scrollLeft: 0, clientWidth: 100, scrollWidth: 300}), true);
  assert.strictEqual(T.moreToRight({scrollLeft: 198, clientWidth: 100, scrollWidth: 300}), true);
  assert.strictEqual(T.moreToRight({scrollLeft: 200, clientWidth: 100, scrollWidth: 300}), false);
  assert.strictEqual(T.moreToRight({scrollLeft: 0, clientWidth: 300, scrollWidth: 300}), false);
  for (const bad of [null, undefined, {}, {scrollLeft: NaN, clientWidth: 1, scrollWidth: 9}, 5]) assert.strictEqual(T.moreToRight(bad), false);
});
check("toast: ignores empty or non-string text and never prints undefined", () => {
  const doc = toastDoc();
  for (const v of [undefined, null, "", "   ", 5, {}, []]) Toast.show(v);
  const region = find(doc.body, "toast-region"); assert.ok(!region || region.children.length === 0);
});
check("toast: toasts do not pile up (capped) and each one dismisses itself; timers are cleared", () => {
  const doc = toastDoc();
  const timers = new Map(); let id = 0; const st = global.setTimeout, ct = global.clearTimeout;
  global.setTimeout = (fn, ms) => { timers.set(++id, {fn, ms}); return id; }; global.clearTimeout = (h) => { timers.delete(h); };
  try {
    for (let i = 0; i < 10; i++) Toast.show("t" + i);
    const region = find(doc.body, "toast-region");
    assert.ok(region.children.length <= 5 && region.children.length >= 3, "cap: " + region.children.length);
    assert.strictEqual(region.children[region.children.length - 1].all().find(c => c.textContent === "t9").textContent, "t9");   // newest kept
    assert.strictEqual(timers.size, region.children.length);          // a removed toast's timer was cleared
    assert.ok([...timers.values()].every(t => t.ms > 0 && t.ms <= 15000));
    [...timers.values()][0].fn(); assert.strictEqual(timers.size, region.children.length);
    const before = region.children.length; Toast.show("x"); Toast.clear(); assert.strictEqual(timers.size, 0); assert.ok(before > 0);
    Toast.show("y"); find(doc.body, "toast").all().find(c => c.tag === "button").fire("click"); assert.strictEqual(region.children.length, 0); assert.strictEqual(timers.size, 0);
  } finally { global.setTimeout = st; global.clearTimeout = ct; }
});
check("toast: without a document it does nothing", () => { const saved = global.document; delete global.document; try { Toast.show("x"); } finally { global.document = saved; } });

check("chart series drops bad points and orders by time", () => {
  const s = C.series([{t: "2026-12-12", v: 2}, {t: "2026-12-10", v: 1}, {t: "2026-12-11", v: null}, {t: "2026-12-12", v: 3}, {t: "bad", v: 4}, {t: "2026-12-13", v: NaN}]);
  assert.deepStrictEqual(s.map(p => p.value), [1, 3]);
  assert.ok(s[0].time < s[1].time);
  assert.strictEqual(C.describe([]), "No data to chart");
  assert.ok(/ris/i.test(C.describe([{t: "2026-12-10", v: 1}, {t: "2026-12-12", v: 3}])));
});
check("chart series: a date is that calendar day as UTC midnight in epoch seconds, whatever the time zone", () => {
  assert.deepStrictEqual(C.series([{t: "2026-12-14", v: 1}]), [{time: 1797206400, value: 1}]);   // Lightweight Charts UTCTimestamp is seconds
  assert.strictEqual(Date.UTC(2026, 11, 14) / 1000, 1797206400);
  assert.deepStrictEqual(C.series([{t: "2026-12-14T09:00:00Z", v: 1}]), [{time: 1797238800, value: 1}]);
  assert.deepStrictEqual(C.series([{t: "2026-12-14T14:30:00+05:30", v: 1}]), [{time: 1797238800, value: 1}]);
  assert.deepStrictEqual(C.series([{t: "2024-02-29", v: 1}]).length, 1);
});
check("chart series: impossible, naive, numeric and odd times are dropped", () => {
  const bad = ["2026-02-30", "2026-13-01", "2026-00-10", "2025-02-29", "2026-12-14T09:00:00", "2026-12-14 09:00", "14/12/2026", "2026-1-5", "", " 2026-12-14", "2026-12-14 ",
    "0000-01-01", "1969-12-31", "2100-01-01", "9999-12-31", 1797206400, 1797206400000, null, undefined, {}, [], true, "2026-12-14T24:00:00Z", "2026-12-14T09:00:00+25:00"];
  for (const t of bad) assert.deepStrictEqual(C.series([{t, v: 1}]), [], String(t));
  for (const p of [null, undefined, 5, "x", [], {}, {t: "2026-12-14"}, {v: 1}]) assert.deepStrictEqual(C.series([p]), [], String(p));
  for (const bp of [null, undefined, "abc", 5, {}, {length: 2}]) assert.deepStrictEqual(C.series(bp), []);
});
check("chart series: values must be finite numbers; numeric strings are dropped; zero and negatives stay", () => {
  const pts = [{t: "2026-12-01", v: 0}, {t: "2026-12-02", v: -5.5}, {t: "2026-12-03", v: "7"}, {t: "2026-12-04", v: Infinity}, {t: "2026-12-05", v: -Infinity}, {t: "2026-12-06", v: undefined}, {t: "2026-12-07", v: true}, {t: "2026-12-08", v: [3]}];
  assert.deepStrictEqual(C.series(pts).map(p => p.value), [0, -5.5]);
});
check("chart series: duplicate times keep the last, output is strictly ascending, input is not changed", () => {
  const pts = [{t: "2026-12-12", v: 2}, {t: "2026-12-10", v: 1}, {t: "2026-12-12", v: 3}, {t: "2026-12-12T00:00:00Z", v: 4}, {t: "2026-12-11", v: 9}, {t: "2026-12-11", v: null}];
  const copy = JSON.stringify(pts), s = C.series(pts);
  assert.strictEqual(JSON.stringify(pts), copy);
  assert.deepStrictEqual(s.map(p => p.value), [1, 9, 4]);
  for (let i = 1; i < s.length; i++) assert.ok(s[i].time > s[i - 1].time);
  assert.notStrictEqual(C.series(pts), pts);
});
check("chart describe: first and last value, direction, no NaN or undefined, numbers through Format", () => {
  const up = C.describe([{t: "2026-12-10", v: 1248300}, {t: "2026-12-12", v: 1300000}]);
  assert.ok(/rises/.test(up) && up.includes("12,48,300") && up.includes("13,00,000") && up.includes("10 Dec 2026") && up.includes("12 Dec 2026"), up);
  const down = C.describe([{t: "2026-12-12", v: 5}, {t: "2026-12-10", v: 7}]);
  assert.ok(/falls/.test(down) && down.indexOf("7") < down.indexOf("5"), down);
  assert.ok(/unchanged/.test(C.describe([{t: "2026-12-10", v: 4}, {t: "2026-12-11", v: 9}, {t: "2026-12-12", v: 4}])));
  assert.ok(/−3/.test(C.describe([{t: "2026-12-10", v: -3}, {t: "2026-12-12", v: -3}])));
  const one = C.describe([{t: "2026-12-10", v: 4}]); assert.ok(one.includes("4") && one.includes("10 Dec 2026") && !/rises|falls/.test(one), one);
  for (const pts of [[{t: "x", v: NaN}], [{t: "2026-12-10", v: NaN}], [{t: "2026-12-10", v: null}, {t: "2026-12-11"}], undefined, null, "abc"]) assert.strictEqual(C.describe(pts), "No data to chart");
  const all = [up, down, one, C.describe([{t: "2026-12-09T09:00:00Z", v: 1}, {t: "2026-12-10", v: 2}, {t: "2026-12-11", v: NaN}])];
  for (const t of all) assert.ok(!/NaN|undefined|null|Infinity/.test(t), t);
  assert.ok(/IST/.test(C.describe([{t: "2026-12-09T09:00:00Z", v: 1}, {t: "2026-12-10T09:00:00Z", v: 2}])));
});

// Chart panel mount: a fake shell element plus a fake Lightweight Charts library.
function chartShell() {
  const el = {innerHTML: "", listeners: {}, boxes: {}, pressed: {}};
  el.addEventListener = (t, f) => { (el.listeners[t] = el.listeners[t] || []).push(f); };
  el.removeEventListener = (t, f) => { el.listeners[t] = (el.listeners[t] || []).filter(x => x !== f); };
  el.fire = (t, target) => (el.listeners[t] || []).slice().forEach(f => f({type: t, target}));
  const box = {innerHTML: "", attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }};
  el.box = box; el.querySelector = (sel) => (sel === ".chart-box" && /chart-box/.test(el.innerHTML) ? box : null);
  el.buttons = () => [...el.innerHTML.matchAll(/<button[^>]*data-range="([^"]*)"[^>]*>/g)].map(m => m[1]).map(r => {
    if (!(r in el.pressed)) el.pressed[r] = /data-range="[^"]*"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-range="[^"]*"/.test(el.innerHTML) ? null : "false";
    return {getAttribute: (a) => a === "data-range" ? r : null, setAttribute: (a, v) => { if (a === "aria-pressed") el.pressed[r] = v; }, closest: () => null};
  });
  el.querySelectorAll = () => el.buttons();
  return el;
}
function fakeLW() {
  const lw = {charts: [], ColorType: {Solid: "solid"}, LineSeries: {name: "line"}};
  lw.createChart = (box, opts) => {
    const c = {box, opts, removed: false, series: [], fitted: false};
    c.addSeries = (kind, o) => { const s = {kind, o, data: null, setData(d) { s.data = d; }}; c.series.push(s); return s; };
    c.timeScale = () => ({fitContent() { c.fitted = true; }});
    c.remove = () => { c.removed = true; };
    lw.charts.push(c); return c;
  };
  return lw;
}
const withWindow = (w, fn) => { const saved = global.window; global.window = w; try { return fn(); } finally { if (saved === undefined) delete global.window; else global.window = saved; } };
const pts3 = [{t: "2026-12-10", v: 1}, {t: "2026-12-11", v: 2}, {t: "2026-12-12", v: 3}];
check("chart mount: the attribution logo is on unless the page says another chart already shows it (attribution: false)", () => {
  for (const [opt, want] of [[{}, true], [{attribution: true}, true], [{attribution: false}, false]]) {
    const lw = fakeLW(), el = chartShell();
    withWindow({LightweightCharts: lw}, () => { C.mount(el, Object.assign({points: pts3}, opt)); assert.strictEqual(lw.charts[0].opts.layout.attributionLogo, want, JSON.stringify(opt)); });
  }
});
check("chart mount: draws a line in the profit colour for a rise and the loss colour for a fall, with role img and a label", () => {
  const lw = fakeLW(), el = chartShell();
  withWindow({LightweightCharts: lw}, () => {
    const m = C.mount(el, {title: EVIL, points: pts3, ranges: ["1M", "3M"], range: "1M", onRange: () => {}});
    assert.ok(!el.innerHTML.includes("<img") && el.innerHTML.includes("&lt;img") && /chart-panel/.test(el.innerHTML));
    assert.strictEqual(lw.charts.length, 1);
    const c = lw.charts[0], s = c.series[0];
    assert.strictEqual(c.box, el.box); assert.strictEqual(s.kind, lw.LineSeries);
    assert.deepStrictEqual(s.data, C.series(pts3)); assert.strictEqual(s.o.color, "#5FE0AC"); assert.ok(c.fitted);
    assert.strictEqual(el.box.attrs.role, "img"); assert.ok(el.box.attrs["aria-label"].includes(EVIL) && /rises/.test(el.box.attrs["aria-label"]));
    m.update([{t: "2026-12-10", v: 3}, {t: "2026-12-12", v: 1}]);
    assert.ok(lw.charts[0].removed && lw.charts.length === 2); assert.strictEqual(lw.charts[1].series[0].o.color, "#FF9A9A");
    m.update([{t: "2026-12-10", v: 3}, {t: "2026-12-12", v: 3}]); assert.strictEqual(lw.charts[2].series[0].o.color, "#9DB4BF");
    m.destroy();
    assert.ok(lw.charts[2].removed); assert.strictEqual(el.innerHTML, "");
    assert.strictEqual(Object.values(el.listeners).reduce((a, l) => a + l.length, 0), 0);
    m.destroy(); m.update(pts3); assert.strictEqual(lw.charts.length, 3);     // after destroy, nothing is drawn again
  });
});
check("chart mount: a soft area under the line when the library has area series, the line colour kept, the start of the line clear of the logo", () => {
  const lw = fakeLW(); lw.AreaSeries = {name: "area"}; const el = chartShell();
  withWindow({LightweightCharts: lw}, () => {
    C.mount(el, {title: "t", points: pts3, ranges: [], range: null});
    const c = lw.charts[0], s = c.series[0];
    assert.strictEqual(s.kind, lw.AreaSeries); assert.deepStrictEqual(s.data, C.series(pts3)); assert.strictEqual(s.o.lineColor, "#5FE0AC");
    const alpha = (v) => { const m = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(v); assert.ok(m, v); return +m[4]; };
    assert.deepStrictEqual(/^rgba\((\d+),\s*(\d+),\s*(\d+)/.exec(s.o.topColor).slice(1).map(Number), [0x5F, 0xE0, 0xAC]);   // the token colour, low alpha
    assert.ok(alpha(s.o.topColor) > 0 && alpha(s.o.topColor) <= 0.20 && alpha(s.o.bottomColor) < alpha(s.o.topColor)); assert.strictEqual(s.o.lineWidth, 1);   // a thin line, a faint fill
    assert.ok(c.opts.rightPriceScale.scaleMargins.bottom >= 0.15 && c.opts.rightPriceScale.scaleMargins.top > 0, "room for the attribution logo under the line");
    assert.ok(!("data-empty" in el.box.attrs));
    assert.strictEqual(c.opts.timeScale.fixLeftEdge, true); assert.strictEqual(c.opts.timeScale.fixRightEdge, true); assert.strictEqual(c.opts.timeScale.borderVisible, false);
    assert.strictEqual(c.opts.rightPriceScale.borderVisible, false); assert.ok(c.opts.rightPriceScale.scaleMargins.top >= 0.1, "room so the top price label is not clipped");
  });
});
check("chart mount: an optional second line is drawn dashed in the muted colour, only when given, and update drops it unless it is passed again", () => {
  const lw = fakeLW(), el = chartShell(); lw.LineStyle = {Dashed: 2};
  withWindow({LightweightCharts: lw}, () => {
    const second = [{t: "2026-12-10", v: 5}, {t: "2026-12-11", v: 5}, {t: "2026-12-12", v: 5}];
    const m = C.mount(el, {title: "t", points: pts3, compare: second, ranges: [], range: null});
    const c = lw.charts[0]; assert.strictEqual(c.series.length, 2); assert.deepStrictEqual(c.series[1].data, C.series(second));
    assert.strictEqual(c.series[1].o.lineStyle, 2); assert.strictEqual(c.series[1].o.color, "#9DB4BF"); assert.ok(/dashed line/.test(el.box.attrs["aria-label"]));
    m.update(pts3); assert.strictEqual(lw.charts[1].series.length, 1);
    m.update(pts3, second); assert.strictEqual(lw.charts[2].series.length, 2);
    m.update(pts3, "junk"); assert.strictEqual(lw.charts[3].series.length, 1);
    m.update(pts3, [{t: "x", v: 1}]); assert.strictEqual(lw.charts[4].series.length, 1);   // nothing usable in it: no second line
  });
});
check("chart mount: `lines` draws up to three named lines, each with its own style; points and compare are then ignored; the legend and the aria-label name each line in words", () => {
  const lw = fakeLW(), el = chartShell(); lw.LineStyle = {Solid: 0, Dotted: 1, Dashed: 2};
  const mk = (v) => [{t: "2026-12-10", v}, {t: "2026-12-11", v: v + 1}, {t: "2026-12-12", v: v + 2}];
  withWindow({LightweightCharts: lw}, () => {
    const lines = [{label: "Sample start", points: mk(10), style: "dashed"}, {label: "Sample one", points: mk(11), style: "solid"}, {label: "Sample two", points: mk(12), style: "dotted"}];
    const m = C.mount(el, {title: "Race", points: pts3, compare: pts3, lines});
    const c = lw.charts[0]; assert.strictEqual(c.series.length, 3, "three series, the points and compare ignored");
    assert.deepStrictEqual(c.series.map((s) => s.data), lines.map((l) => C.series(l.points)));
    assert.deepStrictEqual(c.series.map((s) => s.o.lineStyle), [2, 0, 1]);
    const colours = c.series.map((s) => s.o.color); assert.strictEqual(new Set(colours).size, 3, "three different colours");
    assert.ok(el.innerHTML.includes("chart-legend"), el.innerHTML);
    for (const l of lines) assert.ok(el.innerHTML.includes(">" + l.label + "<"), "the legend names " + l.label);
    assert.strictEqual((el.innerHTML.match(/class="legend-item"/g) || []).length, 3);
    for (const [i, l] of lines.entries()) assert.ok(el.innerHTML.includes('data-style="' + l.style + '"'), "the legend says the style of line " + i);
    for (const l of lines) assert.ok(el.box.attrs["aria-label"].includes(l.label), el.box.attrs["aria-label"]);
    assert.ok(/dashed/.test(el.box.attrs["aria-label"]) && /dotted/.test(el.box.attrs["aria-label"]) && /solid/.test(el.box.attrs["aria-label"]));
    m.destroy(); assert.ok(c.removed);
  });
});
check("chart mount: lines: a seventh line is dropped, markup in a label is escaped, an unknown style takes the next unused one, a line with no usable points is not drawn, update() keeps the lines", () => {
  const lw = fakeLW(), el = chartShell(); lw.LineStyle = {Solid: 0, Dotted: 1, Dashed: 2};
  withWindow({LightweightCharts: lw}, () => {
    const L = (label, style, pts) => ({label, style, points: pts === undefined ? pts3 : pts});
    const m = C.mount(el, {title: "t", lines: [L(EVIL, "wavy"), L("b", "solid"), L("c", "dotted"), L("fourth"), L("fifth"), L("sixth"), L("seventh", "dashed")]});
    const c = lw.charts[0]; assert.strictEqual(c.series.length, 6); assert.ok(el.innerHTML.includes("sixth") && !el.innerHTML.includes("seventh"));
    assert.deepStrictEqual(c.series.map((x) => [x.o.lineStyle, x.o.lineWidth]), [[2, 2], [0, 2], [1, 2], [3, 2], [4, 2], [0, 4]], "six lines, six looks: the sixth is solid and thick");
    assert.strictEqual(new Set(c.series.map((x) => x.o.color)).size, 6, "and six colours");
    assert.ok(!el.innerHTML.includes("<img") && el.innerHTML.includes("&lt;img") && el.box.attrs["aria-label"].includes(EVIL), "the label is escaped in the legend html; in the aria-label (set with setAttribute) it is plain text");
    assert.strictEqual(c.series[0].o.lineStyle, 2, "an unknown style takes the next unused one (solid and dotted are taken by the others, so dashed)");
    m.update(); assert.strictEqual(lw.charts[1].series.length, 6, "update() with nothing new redraws the same lines");
    const e3 = chartShell(); const m2 = C.mount(e3, {title: "t", lines: [L("a", "solid", [{t: "x", v: NaN}]), L("b", "solid")]}); assert.strictEqual(lw.charts[2].series.length, 1, "the empty line is not drawn");
    assert.strictEqual((e3.innerHTML.match(/class="legend-item"/g) || []).length, 2, "but it stays in the legend"); m2.destroy();
  });
});
check("chart mount: lines: a line with no usable points stays in the legend and the aria-label as No data to chart, keeps its own colour slot and style, and is not drawn", () => {
  const lw = fakeLW(), el = chartShell(); lw.LineStyle = {Solid: 0, Dotted: 1, Dashed: 2};
  withWindow({LightweightCharts: lw}, () => {
    const empty = [{t: "x", v: NaN}];
    C.mount(el, {title: "t", lines: [{label: "First", style: "solid", points: pts3}, {label: "Middle", style: "dashed", points: empty}, {label: "Last", style: "dotted", points: pts3}]});
    const c = lw.charts[0]; assert.strictEqual(c.series.length, 2);
    assert.deepStrictEqual(c.series.map((x) => x.o.color), ["#7AD7EE", "#E6F0F4"], "the third line keeps the third colour, not the second");
    assert.deepStrictEqual(c.series.map((x) => x.o.lineStyle), [0, 1]);
    assert.deepStrictEqual([...el.innerHTML.matchAll(/data-i="(\d)" data-style="(\w+)"/g)].map((m) => m[1] + m[2]), ["0solid", "1dashed", "2dotted"]);
    assert.ok(el.innerHTML.includes(">Middle<"));
    assert.ok(el.box.attrs["aria-label"].includes("Middle (dashed line): No data to chart"), el.box.attrs["aria-label"]);
    const e2 = chartShell(); C.mount(e2, {title: "t", lines: [{label: "A", points: empty}, {label: "B", points: []}]});
    assert.strictEqual(lw.charts.length, 1, "every line empty: nothing drawn"); assert.ok("data-empty" in e2.box.attrs && e2.box.innerHTML.includes("No data to chart"));
    assert.ok(e2.innerHTML.includes(">A<") && e2.innerHTML.includes(">B<"), "the legend still names each line");
  });
});
check("chart mount: lines: no two lines share a style; a missing, unknown or repeated style takes the next unused of solid, dashed, dotted", () => {
  const lw = fakeLW(); lw.LineStyle = {Solid: 0, Dotted: 1, Dashed: 2};
  const styles = (specs) => withWindow({LightweightCharts: lw}, () => { const el = chartShell(); C.mount(el, {title: "t", lines: specs.map((st, i) => ({label: "L" + i, points: pts3, style: st}))}); return [...el.innerHTML.matchAll(/data-style="(\w+)"/g)].map((m) => m[1]); });
  assert.deepStrictEqual(styles(["solid", "solid", "solid"]), ["solid", "dashed", "dotted"]);
  assert.deepStrictEqual(styles([undefined, undefined, undefined]), ["solid", "dashed", "dotted"]);
  assert.deepStrictEqual(styles(["wavy", "dashed", "dashed"]), ["solid", "dashed", "dotted"]);
  assert.deepStrictEqual(styles(["dotted", "dotted"]), ["dotted", "solid"]);
  assert.deepStrictEqual(styles([undefined, "solid"]), ["dashed", "solid"], "an explicit style is honoured before a missing one is filled in");
  for (const sp of [["dashed", "dashed"], ["x", "x", "x"], [null, "dotted", "dotted"]]) assert.strictEqual(new Set(styles(sp)).size, sp.length, JSON.stringify(sp));
});
check("chart mount: update(null, null, lines) keeps the pressed range button; on a panel mounted without lines the third argument does nothing", () => {
  const lw = fakeLW(), el = chartShell(); lw.LineStyle = {Solid: 0, Dotted: 1, Dashed: 2};
  const L = (n) => ({label: n, points: pts3, style: "solid"});
  withWindow({LightweightCharts: lw}, () => {
    const m = C.mount(el, {title: "t", ranges: ["1W", "1M"], range: "1M", lines: [L("a")]});
    const pressed = () => [...el.innerHTML.matchAll(/data-range="([^"]*)"[^>]*aria-pressed="(\w+)"/g)].map((x) => x[1] + ":" + x[2]);
    assert.deepStrictEqual(pressed(), ["1W:false", "1M:true"]);
    el.fire("click", {closest: () => ({getAttribute: () => "1W"})});
    m.update(null, null, [L("b"), L("c")]);
    assert.deepStrictEqual(pressed(), ["1W:true", "1M:false"], el.innerHTML);
    assert.ok(el.innerHTML.includes(">b<") && el.innerHTML.includes(">c<") && !el.innerHTML.includes(">a<"));
    const e2 = chartShell(), m2 = C.mount(e2, {title: "t", points: pts3}); const n = lw.charts.length;
    m2.update(null, null, [L("z")]); assert.ok(!e2.innerHTML.includes("chart-legend"), "no lines on a panel mounted without them");
  });
});
check("chart mount: lines: [] reads No data to chart; without `lines` nothing changes (one legend-free line)", () => {
  const lw = fakeLW(), el = chartShell();
  withWindow({LightweightCharts: lw}, () => {
    C.mount(el, {title: "t", lines: [], points: pts3}); assert.ok("data-empty" in el.box.attrs); assert.ok(el.box.innerHTML.includes("No data to chart")); assert.strictEqual(lw.charts.length, 0);
    const e2 = chartShell(); C.mount(e2, {title: "t", points: pts3}); assert.ok(!e2.innerHTML.includes("chart-legend")); assert.strictEqual(lw.charts[0].series.length, 1);
  });
});
check("chart mount: an empty chart is a compact message (data-empty), a drawn one is not", () => {
  const lw = fakeLW(), el = chartShell();
  withWindow({LightweightCharts: lw}, () => {
    const m = C.mount(el, {title: "t", points: [], ranges: []}); assert.ok("data-empty" in el.box.attrs);
    m.update(pts3); assert.ok(!("data-empty" in el.box.attrs)); m.update([]); assert.ok("data-empty" in el.box.attrs);
  });
  const el2 = chartShell(); withWindow({}, () => { C.mount(el2, {title: "t", points: pts3, ranges: []}); assert.ok("data-empty" in el2.box.attrs); });
});
check("chart mount: colours come from the CSS tokens when the page defines them", () => {
  const lw = fakeLW(), el = chartShell();
  const doc = {documentElement: {}, body: {}};
  const saved = global.getComputedStyle;
  global.getComputedStyle = () => ({getPropertyValue: (k) => ({"--profit": " #010203 ", "--loss": "", "--muted": "#0A0B0C", "--edge": "rgba(1,2,3,0.5)"})[k] || "", fontFamily: "Inter"});
  const sd = global.document; global.document = doc;
  try {
    withWindow({LightweightCharts: lw}, () => {
      C.mount(el, {title: "t", points: pts3, ranges: [], range: ""});
      const c = lw.charts[0]; assert.strictEqual(c.series[0].o.color, "#010203");
      assert.strictEqual(c.opts.layout.textColor, "#0A0B0C"); assert.strictEqual(c.opts.grid.horzLines.color, "rgba(1,2,3,0.5)");
      C.mount(chartShell(), {title: "t", points: [{t: "2026-12-10", v: 3}, {t: "2026-12-12", v: 1}], ranges: []});
      assert.strictEqual(lw.charts[1].series[0].o.color, "#FF9A9A");           // empty token falls back
    });
  } finally { global.getComputedStyle = saved; if (sd === undefined) delete global.document; else global.document = sd; }
});
check("chart mount: without the library it shows Chart not available plus the sentence, and does not throw", () => {
  for (const w of [{}, {LightweightCharts: {}}, {LightweightCharts: {createChart() { throw new Error("boom"); }, LineSeries: {}}}]) {
    const el = chartShell();
    withWindow(w, () => { const m = C.mount(el, {title: "Value", points: pts3, ranges: ["1M"], range: "1M"}); assert.ok(el.box.innerHTML.includes("Chart not available") && /rises/.test(el.box.innerHTML), el.box.innerHTML); assert.ok(!("role" in el.box.attrs)); m.destroy(); });
  }
  const el = chartShell(); withWindow({}, () => { C.mount(el, {title: "Value", points: [{t: "x", v: NaN}], ranges: []}); assert.ok(el.box.innerHTML.includes("Chart not available") && el.box.innerHTML.includes("No data to chart")); });
  const el2 = chartShell(); const lw = fakeLW();
  withWindow({LightweightCharts: lw}, () => { C.mount(el2, {title: "Value", points: [], ranges: []}); assert.strictEqual(lw.charts.length, 0); assert.ok(el2.box.innerHTML.includes("No data to chart")); });
  delete global.window;
  const el3 = chartShell(); C.mount(el3, {title: "t", points: pts3, ranges: []}); assert.ok(el3.box.innerHTML.includes("Chart not available"));
});
check("chart mount: range buttons are real buttons with aria-pressed; an unknown range is ignored; onRange fires once per change", () => {
  const lw = fakeLW(), el = chartShell(), got = [];
  withWindow({LightweightCharts: lw}, () => {
    C.mount(el, {title: "t", points: pts3, ranges: ["1M", "3M", "1Y", "1M", 5, ""], range: "1M", onRange: (r) => got.push(r)});
    const tags = [...el.innerHTML.matchAll(/<button[^>]*>/g)].map(m => m[0]);
    assert.strictEqual(tags.length, 3); assert.ok(tags.every(t => /type="button"/.test(t) && /aria-pressed="(true|false)"/.test(t) && /data-range="/.test(t)));
    assert.ok(/data-range="1M"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-range="1M"/.test(el.innerHTML));
    assert.strictEqual((el.innerHTML.match(/aria-pressed="true"/g) || []).length, 1);
    const click = (r) => el.fire("click", {closest: (sel) => /button/.test(sel) ? {getAttribute: (a) => a === "data-range" ? r : null} : null});
    click("3M"); click("3M"); click("nope"); click("__proto__"); click(null); click("1M");
    assert.deepStrictEqual(got, ["3M", "1M"]);
    el.fire("click", {closest: () => null}); el.fire("click", {}); el.fire("click", undefined);
    assert.deepStrictEqual(got, ["3M", "1M"]);
    click("1Y"); assert.strictEqual(el.pressed["1Y"], "true"); assert.strictEqual(el.pressed["1M"], "false"); assert.strictEqual(el.pressed["3M"], "false");
  });
  const el2 = chartShell(); C.mount(el2, {title: "t", points: pts3, ranges: ["1M"], range: "9Z"});
  assert.ok(!/aria-pressed="true"/.test(el2.innerHTML));                       // an unknown initial range presses nothing
  const el3 = chartShell(); C.mount(el3, {title: "t", points: pts3, ranges: [`<img>"`], range: ""});
  assert.ok(!el3.innerHTML.includes("<img"));
  const el4 = chartShell(); C.mount(el4, {title: "t", points: pts3}); assert.ok(!/<button/.test(el4.innerHTML));
  assert.doesNotThrow(() => C.mount(null, {title: "t", points: pts3}).destroy());
});
check("chart mount: a second mount on one element replaces the first and its destroy keeps the newer mount", () => {
  const lw = fakeLW(), el = chartShell(), count = () => Object.values(el.listeners).reduce((a, l) => a + l.length, 0);
  withWindow({LightweightCharts: lw}, () => {
    const o = {title: "t", points: pts3, ranges: ["1M"], range: "1M"};
    const m1 = C.mount(el, o); C.mount(el, o); assert.ok(lw.charts[0].removed); assert.strictEqual(count(), 1);
    m1.destroy(); assert.strictEqual(count(), 1); assert.ok(el.innerHTML.includes("chart-panel"));
  });
});

// ---- bar list, sparkline and section (stage 5, task 2) ----
const widths = (h) => [...h.matchAll(/style="width:([^"]*)"/g)].map(m => m[1]);
const rowsOf = (h) => h.split("<li").slice(1);
check("bar list: every text field is escaped, and an attribute cannot be broken out of", () => {
  const h = Bar.html({caption: EVIL, rows: [{label: EVIL, text: EVIL, value: 5, tone: EVIL}], empty: EVIL});
  assert.ok(!h.includes("<img") && h.includes("&lt;img"), h);
  assert.ok(!Bar.html({caption: EVIL, rows: [], empty: EVIL}).includes("<img"));
  assert.ok(Bar.html({caption: EVIL, rows: []}).includes("&lt;img"));
  assert.ok(Bar.html({caption: "c", rows: [], empty: EVIL}).includes("&lt;img"));
  for (const field of ["caption", "label", "text"]) {
    const o = {caption: "c", rows: [{label: "l", text: "t", value: 1}]};
    if (field === "caption") o.caption = EVIL; else o.rows[0][field] = EVIL;
    const out = Bar.html(o); assert.ok(!out.includes("<img") && out.includes("&lt;img"), field);
  }
  const E = `"><script>x</script>`;
  assert.ok(!Bar.html({caption: E, rows: [{label: E, text: E, value: 1, tone: E}]}).includes("<script"));
  assert.ok(Bar.html({caption: "c", rows: [{label: "l", text: "t", value: 1, tone: "evil"}]}).includes('data-tone="none"'));
});
check("bar list: widths are |value| / max|value|, rounded to two decimals, clamped, and a zero maximum draws nothing", () => {
  const h = Bar.html({caption: "c", rows: [{label: "a", text: "A", value: 50}, {label: "b", text: "B", value: 100}, {label: "c", text: "C", value: 1}, {label: "d", text: "D", value: 0}]});
  assert.deepStrictEqual(widths(h), ["50.00%", "100.00%", "1.00%", "0.00%"]);
  assert.deepStrictEqual(widths(Bar.html({caption: "c", rows: [{label: "a", text: "A", value: 1}, {label: "b", text: "B", value: 3}]})), ["33.33%", "100.00%"]);
  assert.deepStrictEqual(widths(Bar.html({caption: "c", rows: [{label: "a", text: "A", value: 0}, {label: "b", text: "B", value: -0}]})), ["0.00%", "0.00%"]);
  assert.deepStrictEqual(widths(Bar.html({caption: "c", rows: [{label: "a", text: "A", value: 1e308}, {label: "b", text: "B", value: -1e308}]})), ["100.00%", "100.00%"]);
  assert.deepStrictEqual(widths(Bar.html({caption: "c", rows: [{label: "a", text: "A", value: 5e-324}, {label: "b", text: "B", value: 1e300}]})), ["0.00%", "100.00%"]);
  assert.deepStrictEqual(widths(Bar.html({caption: "c", rows: [{label: "a", text: "A", value: -50}, {label: "b", text: "B", value: 100}]})), ["50.00%", "100.00%"]);
});
check("bar list: a missing or non-finite value shows Not available whatever text was passed, with a zero-width bar", () => {
  for (const v of [undefined, null, NaN, Infinity, -Infinity, "12", true, {}, [], [3]]) {
    const h = Bar.html({caption: "c", rows: [{label: "a", text: "SHOULD-NOT-SHOW", value: v}, {label: "b", text: "B", value: 10}]});
    assert.ok(!h.includes("SHOULD-NOT-SHOW") && h.includes(NA), String(v));
    assert.deepStrictEqual(widths(h), ["0.00%", "100.00%"], String(v));
  }
  const noValue = Bar.html({caption: "c", rows: [{label: "a", text: "T"}]});
  assert.ok(noValue.includes(NA) && !noValue.includes(">T<") && widths(noValue)[0] === "0.00%");
  // a good value with no usable text still reads Not available, not an empty cell
  for (const t of [undefined, null, "", NaN]) assert.ok(Bar.html({caption: "c", rows: [{label: "a", text: t, value: 1}]}).includes(NA), String(t));
  const all = Bar.html({caption: "c", rows: [{label: "a", text: "x", value: null}, {label: "b", text: "y", value: NaN}]});
  assert.deepStrictEqual(widths(all), ["0.00%", "0.00%"]);
  assert.ok(Bar.html({caption: "c", rows: [{label: "a", text: "12.5%", value: 12.5}]}).includes("12.5%"));
});
check("bar list: diverging takes side and tone from the sign, and ignores the row tone", () => {
  const h = Bar.html({caption: "c", diverging: true, rows: [{label: "a", text: "▼ −5", value: -5, tone: "profit"}, {label: "b", text: "▲ +10", value: 10, tone: "loss"}, {label: "z", text: "0", value: 0, tone: "profit"}, {label: "m", text: "x", value: null}]});
  const r = rowsOf(h);
  assert.ok(/data-side="left"/.test(r[0]) && /data-tone="loss"/.test(r[0]) && !/data-tone="profit"/.test(r[0]), r[0]);
  assert.ok(/data-side="right"/.test(r[1]) && /data-tone="profit"/.test(r[1]) && !/data-tone="loss"/.test(r[1]), r[1]);
  assert.ok(!/data-side="(left|right)"/.test(r[2]) && /data-tone="none"/.test(r[2]), r[2]);
  assert.ok(!/data-side="(left|right)"/.test(r[3]) && /data-tone="none"/.test(r[3]) && r[3].includes(NA), r[3]);
  assert.deepStrictEqual(widths(h), ["50.00%", "100.00%"]);   // a zero or missing row draws no bar at all
  assert.ok(!/class="bar-fill"/.test(r[2]) && !/class="bar-fill"/.test(r[3]));
  const plain = rowsOf(Bar.html({caption: "c", rows: [{label: "a", text: "x", value: -5, tone: "profit"}]}))[0];
  assert.ok(!/data-side=/.test(plain) && /data-tone="profit"/.test(plain));
});
check("bar list: a list with a caption, aria-hidden bars, and a plain empty message for no rows or bad input", () => {
  const h = Bar.html({caption: "Sector weights", rows: [{label: "A", text: "1", value: 1}]});
  assert.ok(/<ul[^>]*aria-label="Sector weights"/.test(h));
  assert.ok((h.match(/aria-hidden="true"/g) || []).length >= 1);
  assert.ok(/class="bar-track"[^>]*aria-hidden="true"/.test(h));
  assert.ok(Bar.html({caption: "c", rows: [], empty: "No sectors"}).includes("No sectors"));
  for (const v of [undefined, null, "x", 5, {}, {caption: "c"}, {caption: "c", rows: "x"}, {caption: "c", rows: [null, 5, "x", undefined]}]) {
    assert.doesNotThrow(() => Bar.html(v)); assert.ok(typeof Bar.html(v) === "string");
  }
  assert.ok(!/NaN|Infinity|undefined|null/.test(Bar.html({caption: undefined, rows: [{}, {label: null, text: undefined, value: undefined}]})));
  assert.ok(!/NaN|Infinity/.test(Bar.html({caption: "c", rows: [{label: "a", text: "a", value: 1e308}, {label: "b", text: "b", value: -1e308}], diverging: true})));
});
const pts = (h) => { const m = /points="([^"]*)"/.exec(h); return m ? m[1] : null; };
check("sparkline: gaps are skipped, a single point is No chart, and no coordinate is NaN", () => {
  const h = Spark.html({values: [1, null, 3], label: "Trend"});
  assert.ok(/<svg[^>]*role="img"[^>]*aria-label="Trend"/.test(h) && /width="96"/.test(h) && /height="28"/.test(h), h);
  assert.strictEqual(pts(h).split(" ").length, 2);
  assert.ok(/stroke="currentColor"/.test(h));
  for (const v of [[5], [], [null, null], [NaN, Infinity], [null, 4, NaN], null, undefined, "12", {}, 5]) {
    const o = Spark.html({values: v, label: "x"});
    assert.ok(o.includes('<span class="spark-none">No chart</span>') && !o.includes("<svg"), JSON.stringify(v));
  }
  const flat = Spark.html({values: [7, 7, 7], label: "flat"});
  assert.deepStrictEqual([...new Set(pts(flat).split(" ").map(p => p.split(",")[1]))], ["14"]);
  const up = pts(Spark.html({values: [1, 2, 3], label: "up"})).split(" ").map(p => Number(p.split(",")[1]));
  assert.ok(up[0] > up[1] && up[1] > up[2] && up.every(y => y >= 0 && y <= 28));
});
check("sparkline: the label is escaped and junk values never put NaN, Infinity or undefined in the output", () => {
  const h = Spark.html({values: [1, 2], label: EVIL}); assert.ok(!h.includes("<img") && h.includes("&lt;img"));
  assert.ok(Spark.html({values: [1, 2], label: undefined}).includes('aria-label="Chart"'));
  const junk = [1, null, undefined, NaN, Infinity, -Infinity, "3", true, {}, [], 2.5, -4, 1e308, -1e308, 5e-324, 0, -0];
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 300; i++) {
    const len = Math.floor(rnd() * 12), vals = []; for (let j = 0; j < len; j++) vals.push(junk[Math.floor(rnd() * junk.length)]);
    const o = Spark.html({values: vals, label: "f"});
    assert.ok(!/NaN|Infinity|undefined|null/.test(o), JSON.stringify(vals) + " -> " + o);
    if (o.includes("<svg")) assert.ok(/^[-0-9.]+,[-0-9.]+( [-0-9.]+,[-0-9.]+)+$/.test(pts(o)), pts(o));
  }
  const huge = pts(Spark.html({values: [1e308, -1e308], label: "h"})); assert.ok(!/NaN|Infinity/.test(huge) && huge.split(" ").length === 2);
  assert.ok(/\d\.\d{3}/.test(pts(Spark.html({values: [0.123456, 0.9, 0.5], label: "r"}))) === false);   // at most two decimals
});
check("sparkline: more than 400 values are thinned evenly to 400", () => {
  const many = []; for (let i = 0; i < 1000; i++) many.push(i % 17);
  assert.strictEqual(pts(Spark.html({values: many, label: "m"})).split(" ").length, 400);
  const few = []; for (let i = 0; i < 400; i++) few.push(i);
  assert.strictEqual(pts(Spark.html({values: few, label: "m"})).split(" ").length, 400);
  const xs = pts(Spark.html({values: many, label: "m"})).split(" ").map(p => Number(p.split(",")[0]));
  assert.ok(xs.every((x, i) => i === 0 || x > xs[i - 1]) && xs[0] >= 0 && xs[399] <= 96);
});
check("section: the four states, an unknown state, escaping and the trusted body", () => {
  const body = "<p>BODY-OK</p>";
  const ready = Sect.html({id: "holdings", title: "Holdings", state: "ready", body});
  assert.ok(/<h2[^>]*>Holdings<\/h2>/.test(ready) && ready.includes(body) && /class="[^"]*glass/.test(ready) && !ready.includes("aria-busy=\"true\""), ready);
  const loading = Sect.html({id: "holdings", title: "Holdings", state: "loading", body});
  assert.ok(loading.includes("Loading…") && loading.includes('aria-busy="true"') && !loading.includes("BODY-OK"), loading);
  const empty = Sect.html({id: "holdings", title: "Holdings", state: "empty", message: "No holdings yet", body});
  assert.ok(empty.includes('<div class="section-empty"><p>No holdings yet</p></div>') && !empty.includes("empty-state") && !empty.includes("BODY-OK"), empty);
  assert.strictEqual((empty.match(/<h2/g) || []).length, 1, "no nested heading");
  assert.ok(Sect.html({id: "x", title: "T", state: "empty"}).includes("<p>Nothing to show yet.</p>"));
  const error = Sect.html({id: "holdings", title: "Holdings", state: "error", body});
  assert.ok(error.includes("Could not load this. Try again.") && !error.includes("BODY-OK") && !error.includes("<button"), error);
  assert.ok(Sect.html({id: "holdings", title: "Holdings", state: "error", message: "Groww said no"}).includes("Groww said no"));
  for (const st of ["bogus", undefined, null, 5, "__proto__", "constructor", "READY"]) {
    const o = Sect.html({id: "x", title: "T", state: st, body}); assert.ok(o.includes("Could not load this. Try again.") && !o.includes("BODY-OK"), String(st));
  }
  const E = Sect.html({id: "x", title: EVIL, state: "empty", message: EVIL}); assert.ok(!E.includes("<img") && E.includes("&lt;img"));
  const E2 = Sect.html({id: "x", title: "T", state: "error", message: EVIL, retry: true}); assert.ok(!E2.includes("<img") && E2.includes("&lt;img"));
  const E3 = Sect.html({id: "x", title: EVIL, state: "loading"}); assert.ok(!E3.includes("<img"));
});
check("section: a hostile id becomes section, a good id reaches the retry button, and the button is a real button", () => {
  for (const bad of [`"><img src=x onerror=1>`, "UPPER", "has space", "", "a".repeat(41), "x_y", null, undefined, 5, "a\n", "<b>", "ü"]) {
    const o = Sect.html({id: bad, title: "T", state: "error", retry: true});
    assert.ok(o.includes('data-retry="section"') && !o.includes("<img") && !o.includes("onerror="), String(bad));
  }
  const good = Sect.html({id: "a".repeat(40), title: "T", state: "error", retry: true}); assert.ok(good.includes('data-retry="' + "a".repeat(40) + '"'));
  const o = Sect.html({id: "news-feed", title: "News", state: "error", retry: true});
  assert.ok(/<button type="button"[^>]*data-retry="news-feed"[^>]*>Try again<\/button>|<button[^>]*data-retry="news-feed"[^>]*type="button"[^>]*>Try again<\/button>/.test(o), o);
  assert.strictEqual((o.match(/<button/g) || []).length, 1);
  for (const r of [false, undefined, "yes", 1]) assert.ok(!Sect.html({id: "x", title: "T", state: "error", retry: r}).includes("<button"), String(r));
  assert.ok(!Sect.html({id: "x", title: "T", state: "ready", body: "", retry: true}).includes("<button"));
});
check("section: freshness appears when given and bad arguments do not throw", () => {
  const h = Sect.html({id: "x", title: "T", state: "ready", body: "", freshness: {state: "stale", asOf: "2026-12-14T09:00:00+05:30", now: null, why: "saved copy"}});
  assert.ok(h.includes("Stale · from") && h.includes("saved copy"));
  assert.ok(!Sect.html({id: "x", title: "T", state: "ready", body: ""}).includes("freshness"));
  assert.ok(Sect.html({id: "x", title: "T", state: "loading", freshness: {state: "fresh"}}).includes("Time not verified"));
  for (const v of [undefined, null, "x", 5, {}]) { assert.doesNotThrow(() => Sect.html(v)); assert.ok(!/NaN|undefined|null/.test(Sect.html(v)), String(v)); }
  assert.ok(Sect.html({id: "x", title: "T", state: "ready", body: 5}).length > 0 && !/>5</.test(Sect.html({id: "x", title: "T", state: "ready", body: 5})));
});

// ---- review round 1 ----
check("sparkline: thinning keeps the finite points (nulls are dropped first, then the list is thinned)", () => {
  const a = new Array(1000).fill(null); a[1] = 5; a[3] = 6; a[998] = 7;
  assert.strictEqual(pts(Spark.html({values: a, label: "x"})).split(" ").length, 3);
  const b = new Array(1000).fill(null); b[1] = 5; b[2] = 9;
  assert.strictEqual(pts(Spark.html({values: b, label: "x"})).split(" ").length, 2);
  const c = []; for (let i = 0; i < 1000; i++) c.push(i % 7 === 0 ? null : i % 13);
  const out = pts(Spark.html({values: c, label: "x"})).split(" "); assert.strictEqual(out.length, 400);
  const xs = out.map(p => Number(p.split(",")[0])); assert.ok(xs.every((x, i) => i === 0 || x > xs[i - 1]));
  assert.ok(xs[0] < 5 && xs[399] > 91);   // first and last finite points kept, x from the original index
  const d = new Array(1000).fill(null); d[10] = 1; d[990] = 2;
  const dx = pts(Spark.html({values: d, label: "x"})).split(" ").map(p => Number(p.split(",")[0])); assert.ok(dx[1] - dx[0] > 80);
});
check("section: an unknown state shows the default sentence even with a message, body only in ready, a non-string message never reads [object Object]", () => {
  const o = Sect.html({id: "x", title: "T", state: "bogus", message: "MY-MESSAGE", retry: true});
  assert.ok(o.includes("Could not load this. Try again.") && !o.includes("MY-MESSAGE"), o);
  for (const st of ["loading", "empty", "error"]) assert.ok(!Sect.html({id: "x", title: "T", state: st, message: "<p>MSG-AS-BODY</p>", body: "<p>BODY-X</p>"}).includes("<p>BODY-X</p>"), st);
  assert.ok(!Sect.html({id: "x", title: "T", state: "ready", message: "MSG-ONLY"}).includes("MSG-ONLY"));
  for (const m of [{}, [], 5, NaN, true, null]) {
    for (const st of ["empty", "error"]) { const h = Sect.html({id: "x", title: "T", state: st, message: m}); assert.ok(!/\[object|NaN|undefined|null/.test(h), st + String(m)); }
  }
  for (const t of [NaN, {}, null, undefined]) assert.ok(!/\[object|NaN|undefined|null/.test(Sect.html({id: "x", title: t, state: "ready", body: ""})), String(t));
  assert.ok(Sect.html({id: "x", title: NaN, state: "ready", body: ""}).includes(NA));
});
check("section: two sections with bad ids never share a DOM id; a good id keeps its stable heading id", () => {
  const ids = (h) => [...h.matchAll(/ id="([^"]*)"/g)].map(m => m[1]);
  const a = ids(Sect.html({id: "BAD", title: "A", state: "ready", body: ""})), b = ids(Sect.html({id: "BAD", title: "B", state: "ready", body: ""}));
  assert.notStrictEqual(a[0], b[0]);
  const h = Sect.html({id: "BAD", title: "A", state: "ready", body: ""}); assert.ok(h.includes('aria-labelledby="' + ids(h)[0] + '"'));
  assert.strictEqual(ids(Sect.html({id: "news", title: "A", state: "ready", body: ""}))[0], ids(Sect.html({id: "news", title: "B", state: "ready", body: ""}))[0]);
  assert.ok(Sect.html({id: "BAD", title: "A", state: "ready", body: ""}).includes('data-section="section"'));
});
check("bar list: bad captions and labels never print NaN or [object Object], and an empty caption leaves no empty aria-label", () => {
  for (const v of [NaN, {}, [], 5, null, undefined, "", true]) {
    const h = Bar.html({caption: v, rows: [{label: v, text: "t", value: 1}], empty: v});
    assert.ok(!/\[object|NaN|undefined|null|aria-label=""/.test(h), String(v) + h);
    assert.ok(!/NaN|\[object|aria-label=""/.test(Bar.html({caption: v, rows: [], empty: v})), String(v));
  }
  assert.ok(/aria-label="List"/.test(Bar.html({caption: "", rows: [{label: "a", text: "t", value: 1}]})));
  assert.ok(Bar.html({caption: "", rows: [{label: NaN, text: "t", value: 1}]}).includes(">" + NA + "<"));
});
check("bar list: no figure, no bar size; tone on a missing row is none; diverging only when strictly true", () => {
  for (const t of [undefined, null, "", NaN]) {
    const h = Bar.html({caption: "c", rows: [{label: "a", text: t, value: 50, tone: "profit"}, {label: "b", text: "B", value: 100}]});
    assert.deepStrictEqual(widths(h), ["0.00%", "100.00%"], String(t));
  }
  const m = rowsOf(Bar.html({caption: "c", rows: [{label: "a", text: "x", value: NaN, tone: "profit"}]}))[0]; assert.ok(/data-tone="none"/.test(m) && !/data-tone="profit"/.test(m));
  for (const d of ["true", 1, "yes", {}, [], undefined]) { const h = Bar.html({caption: "c", diverging: d, rows: [{label: "a", text: "x", value: -5}]}); assert.ok(!/data-side=|data-diverging/.test(h), String(d)); }
  assert.ok(/data-side="left"/.test(Bar.html({caption: "c", diverging: true, rows: [{label: "a", text: "x", value: -5}]})));
});

// Every async check has a time limit, so one that never settles is reported by name instead of Node exiting silently.
const LIMIT_MS = 5000;
let finished = false;
process.on("exit", () => { if (!finished) { failures.push("harness stopped before every check finished (an async check never settled)"); console.log(JSON.stringify({n, failures})); process.exitCode = 1; } });
function withLimit(name, p) {
  let timer;
  const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("did not finish within " + LIMIT_MS + " ms")), LIMIT_MS); });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}
check("chart panel: the attribution stays, its link is taken out of the Tab order", () => {
  const el = chartShell(), anchors = [{attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }}, {attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }}];
  el.box.querySelectorAll = (sel) => (sel === "a" ? anchors : []);
  global.window = {LightweightCharts: {createChart: () => ({addSeries: () => ({setData() {}}), timeScale: () => ({fitContent() {}}), remove() {}}), LineSeries: {}, AreaSeries: {}, ColorType: {Solid: "s"}}};
  try { C.mount(el, {points: [{t: "2026-12-01", v: 1}, {t: "2026-12-02", v: 2}]}); } finally { delete global.window; }
  assert.ok(anchors.every((a) => a.attrs.tabindex === "-1" && a.attrs.rel === "noopener noreferrer"), "an outside link carries rel noopener noreferrer"); assert.ok(/attributionLogo: o\.attribution !== false/.test(require("fs").readFileSync(path.join(dir, "chart-panel.js"), "utf8")));
});
check("icons: a fixed map, aria-hidden, currentColor, and an unknown key draws nothing", () => {
  const I = require(path.join(dir, "icons.js"));
  for (const k of ["overview", "portfolio", "deals", "research", "strategy", "replay", "screener", "health", "value", "change", "cash", "holdings", "practice"]) { const h = I.html(k); assert.ok(/^<svg[^>]*aria-hidden="true"/.test(h) && h.includes("currentColor") && !/<script|href|http|<image|<use/.test(h), k); }
  for (const bad of ["zzz", "", null, undefined, 5, {}, "__proto__", "constructor", "<svg>"]) assert.strictEqual(I.html(bad), "", String(bad));
});
check("metric card: an optional icon key; the default markup is unchanged", () => {
  assert.ok(Card.html({label: "L", value: 1, icon: "value"}).includes('<span>L</span>') && Card.html({label: "L", value: 1, icon: "value"}).includes("<svg"));
  assert.strictEqual(Card.html({label: "L", value: 1, icon: "zzz"}), Card.html({label: "L", value: 1})); assert.ok(Card.html({label: "L", value: 1}).includes('<div class="metric-label">L</div>'));
  assert.ok(Card.html({label: "<b>", value: 1, icon: "value"}).includes("&lt;b&gt;"));
});
check("metric card: a sign and arrow stay with the start of their figure, and a one-part sub-line is plain text that wraps normally", () => {
  const h = Card.html({label: "L", value: "▼ −₹1,23,45,678.50", sub: "Shown on the practice page"});
  assert.ok(h.includes('<div class="metric-value"><span class="nb">▼ −</span>₹1,<wbr>23,<wbr>45,<wbr>678.50</div>'), h);   // breaks only after the sign and at group commas
  assert.ok(h.includes('<div class="metric-sub">Shown on the practice page</div>'), h);
  assert.ok(Card.html({label: "L", value: "▲ +0.68%"}).includes('<span class="nb">▲ +</span>0.68%'));
  assert.ok(Card.html({label: "L", value: "₹12,48,300"}).includes('<div class="metric-value">₹12,<wbr>48,<wbr>300</div>'));
  assert.ok(Card.html({label: "L", value: "<b>"}).includes('<div class="metric-value">&lt;b&gt;</div>'));
});
check("metric card: the sub-line may wrap only between its dot-separated parts, and is escaped", () => {
  const h = Card.html({label: "L", value: 1, sub: "▼ −0.80% · on holdings"});
  assert.ok(h.includes('<div class="metric-sub"><span class="nb">▼ −0.80%</span> · <span class="nb">on holdings</span></div>'), h);
  assert.ok(Card.html({label: "L", value: 1, sub: "<i> · x"}).includes('<span class="nb">&lt;i&gt;</span>') && !Card.html({label: "L", value: 1, sub: ""}).includes("metric-sub"));
});
check("analysis card: compact keeps the five things apart, shows the call as a badge, and leaves the default alone", () => {
  const o = {symbol: "SAMPLE-A", reason: "why", call: "Buy", confidence: undefined, filters: null, permission: "Needs your approval", order: "No order linked", asOf: "2026-12-15T05:00:00+00:00", now: null};
  const c = Ana.html({...o, compact: true});
  assert.ok(c.includes("analysis-compact") && /<span class="badge" data-kind="ok">Buy<\/span>/.test(c) && c.includes("Not supplied") && c.includes("Buy filters") && c.includes("Not available") && c.includes("Needs your approval") && c.includes("No order linked"));
  assert.ok(!c.includes("Claude's call")); assert.ok(/data-kind="bad">Sell</.test(Ana.html({...o, call: "Sell", compact: true}))); assert.ok(/data-kind="muted">Hold</.test(Ana.html({...o, call: "Hold", compact: true})));
  assert.ok(!/badge/.test(Ana.html({...o, call: null, compact: true}))); assert.strictEqual(Ana.html({...o, compact: false}), Ana.html(o)); assert.ok(Ana.html(o).includes("Claude's call"));
  assert.ok(Ana.html({...o, symbol: "<img>", reason: "<img>", compact: true}).indexOf("<img") < 0);
});

acheck("dialog: with a Stop button registered, every dialog carries one that closes it (false, never true) and runs the stop flow; a dialog opened with emergency false, or while it is not available, has none", async () => {
  const doc = domFake(); let ran = 0, avail = true; (fresh(), Dlg).setEmergency({available: () => avail, run: () => { ran++; }});
  try {
    let d = openDialog(doc, {title: "t", body: "b", confirmLabel: "OK", typed: "ABCD"}); const stop = find(d.dlg, "dialog-stop");
    assert.ok(stop && stop.textContent === "Stop all trading" && stop.getAttribute("type") === "button" && !stop.disabled);
    assert.deepStrictEqual(find(d.dlg, "dialog-actions").children.map((c) => c.className), ["dialog-stop", "dialog-cancel", "dialog-confirm"]);
    assert.strictEqual(ran, 0); stop.fire("click"); assert.strictEqual(await d.p, false); await tick(); assert.strictEqual(ran, 1); assert.strictEqual(doc.body.children.filter((c) => c.tag === "dialog").length, 0);
    d = openDialog(doc, {title: "t", body: "b", confirmLabel: "OK", emergency: false}); assert.strictEqual(find(d.dlg, "dialog-stop"), undefined); d.cancel.fire("click"); await d.p;
    avail = false; d = openDialog(doc, {title: "t", body: "b", confirmLabel: "OK"}); assert.strictEqual(find(d.dlg, "dialog-stop"), undefined); d.cancel.fire("click"); await d.p;
    (fresh(), Dlg).setEmergency({available: () => { throw new Error("x"); }, run: () => {}}); d = openDialog(doc, {title: "t", body: "b", confirmLabel: "OK"}); assert.ok(d.dlg && !find(d.dlg, "dialog-stop")); d.cancel.fire("click"); await d.p;
    for (const bad of [null, undefined, {}, {available: 1, run: 2}, 5]) { (fresh(), Dlg).setEmergency(bad); d = openDialog(doc, {title: "t", body: "b", confirmLabel: "OK"}); assert.strictEqual(find(d.dlg, "dialog-stop"), undefined); d.cancel.fire("click"); await d.p; }
    (fresh(), Dlg).setEmergency({available: () => true, run: () => { throw new Error("boom"); }}); d = openDialog(doc, {title: "t", body: "b", confirmLabel: "OK"}); find(d.dlg, "dialog-stop").fire("click"); assert.strictEqual(await d.p, false); await tick();
    // Stop never confirms the dialog it closes, even one with no typed word
    (fresh(), Dlg).setEmergency({available: () => true, run: () => {}}); d = openDialog(doc, {title: "t", body: "b", confirmLabel: "OK"}); find(d.dlg, "dialog-stop").fire("click"); assert.strictEqual(await d.p, false);
  } finally { fresh(); }
});

acheck("drawer: with the shell's Stop registered the drawer carries it in its header; it closes the drawer first and then runs the shell's own run(); none when unavailable, unregistered or emergency false", async () => {
  const doc = domFake(); doc.body.style = {overflow: "auto"}; let ran = 0, avail = true; const order = [];
  (fresh(), Dlg).setEmergency({available: () => avail, run: () => { ran++; order.push(doc.body.children.some((c) => c.attrs.class && /drawer-root/.test(c.attrs.class)) ? "open" : "closed"); }});
  try {
    assert.strictEqual(typeof Dlg.getEmergency().run, "function"); const opener = doc.createElement("button"); doc.body.appendChild(opener); opener.focus();
    let d = Drawer.open({title: "t", html: ""}); const stop = find(doc.body, "drawer-stop");
    assert.ok(stop && stop.textContent === "Stop all trading" && stop.getAttribute("type") === "button" && !stop.disabled); assert.deepStrictEqual(find(doc.body, "drawer-head").children.map((c) => c.className), ["drawer-title", "drawer-stop", "drawer-close"]);
    assert.strictEqual(doc.body.style.overflow, "hidden", "the page behind does not scroll while the drawer is open");
    stop.fire("click"); assert.ok(!find(doc.body, "detail-drawer"), "closed at once"); assert.strictEqual(ran, 0, "run() comes after the drawer is gone"); await tick(); assert.strictEqual(ran, 1); assert.deepStrictEqual(order, ["closed"]); assert.strictEqual(doc.body.style.overflow, "auto", "the page scrolls again");
    d = Drawer.open({title: "t", html: "", emergency: false}); assert.strictEqual(find(doc.body, "drawer-stop"), undefined); d.close();
    avail = false; d = Drawer.open({title: "t", html: ""}); assert.strictEqual(find(doc.body, "drawer-stop"), undefined); d.close();
    (fresh(), Dlg).setEmergency({available: () => { throw new Error("x"); }, run: () => {}}); d = Drawer.open({title: "t", html: ""}); assert.ok(find(doc.body, "detail-drawer") && !find(doc.body, "drawer-stop")); d.close();
    for (const bad of [null, undefined, {}, {available: 1, run: 2}, 5]) { (fresh(), Dlg).setEmergency(bad); assert.strictEqual(Dlg.getEmergency(), null); d = Drawer.open({title: "t", html: ""}); assert.strictEqual(find(doc.body, "drawer-stop"), undefined); d.close(); }
    (fresh(), Dlg).setEmergency({available: () => true, run: () => { throw new Error("boom"); }}); d = Drawer.open({title: "t", html: ""}); find(doc.body, "drawer-stop").fire("click"); await tick();   // the stop flow reports its own failures
    (fresh(), Dlg).setEmergency({available: () => true, run: () => {}}); d = Drawer.open({title: "t", html: ""}); const f = [find(doc.body, "drawer-stop"), find(doc.body, "drawer-close")]; assert.ok(f.every(Boolean), "Stop is among the controls the keyboard trap cycles through"); d.close();
    const fs = require("fs"), src = fs.readFileSync(path.join(dir, "detail-drawer.js"), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    assert.ok(!/\.post\(|fetch\(|\/api\/|localStorage|XMLHttpRequest/.test(src), "the drawer sends nothing itself"); assert.strictEqual((src.match(/emergency\.run/g) || []).length, 1, "it only ever calls the registered run()"); assert.strictEqual((src.match(/setEmergency/g) || []).length, 0, "it never registers one");
    const dsrc = fs.readFileSync(path.join(dir, "confirmation-dialog.js"), "utf8"); assert.strictEqual((dsrc.match(/function getEmergency\(\) \{ return emergency; \}/g) || []).length, 1);
  } finally { fresh(); }
});
acheck("emergency: only the first valid registration is kept, later calls (valid, invalid or null) change nothing, and the kept object is frozen", async () => {
  fresh(); try {
    assert.strictEqual(Dlg.getEmergency(), null);
    for (const bad of [null, undefined, {}, {available: 1, run: 2}, 5, "x"]) { Dlg.setEmergency(bad); assert.strictEqual(Dlg.getEmergency(), null, "a bad first call does not use the registration up"); }
    let ran = 0; const first = {available: () => true, run: () => { ran++; }}; Dlg.setEmergency(first); const got = Dlg.getEmergency();
    assert.ok(got && Object.isFrozen(got) && got.run === first.run && got.available === first.available && got !== first);
    let other = 0; Dlg.setEmergency({available: () => true, run: () => { other++; }}); Dlg.setEmergency(null); Dlg.setEmergency({}); assert.strictEqual(Dlg.getEmergency(), got, "later calls change nothing");
    try { got.run = () => { other++; }; } catch (e) { /* strict mode throws, sloppy mode ignores */ } try { delete got.available; } catch (e) { /* same */ } assert.strictEqual(got.run, first.run); assert.strictEqual(typeof got.available, "function");
    first.run = () => { other++; }; const doc = domFake(); const d = openDialog(doc, {title: "t", body: "b", confirmLabel: "OK"}); find(d.dlg, "dialog-stop").fire("click"); await d.p; await tick(); assert.strictEqual(ran, 1); assert.strictEqual(other, 0, "editing the object that was registered changes nothing");
  } finally { fresh(); }
});
acheck("drawer: scroll lock is put back to what it was, however the drawer closed, and a second drawer does not lose it", async () => {
  for (const before of ["", "auto", "scroll"]) {
    const doc = domFake(); doc.body.style = {overflow: before}; const d = Drawer.open({title: "t", html: ""}); assert.strictEqual(doc.body.style.overflow, "hidden"); Drawer.closeOpen(); assert.strictEqual(doc.body.style.overflow, before); d.close(); assert.strictEqual(doc.body.style.overflow, before);
  }
  const doc = domFake(); doc.body.style = {overflow: "auto"}; Drawer.open({title: "a", html: ""}); const b = Drawer.open({title: "b", html: ""}); assert.strictEqual(doc.body.style.overflow, "hidden"); b.close(); assert.strictEqual(doc.body.style.overflow, "auto", "the second drawer saved what the page had, not the first drawer's lock");
});

check("ist never reads the real clock: with no clock (none, null or not a time) it gives the full date, whatever today is; with the page's clock it is relative to it", () => {
  const t = "2026-12-14T13:42:00+05:30";
  for (const none of [null, NaN, {}, true]) assert.strictEqual(F.ist(t, none), "14 Dec 2026, 13:42 IST", String(none));
  assert.throws(() => F.ist(t), /no clock/, "a missing clock fails under the harness"); assert.throws(() => F.ist(t, undefined), /no clock/); F.requireClock(false); assert.strictEqual(F.ist(t), "14 Dec 2026, 13:42 IST", "outside the harness a missing clock still never reads the real clock"); F.requireClock(true);
  assert.strictEqual(F.ist(t, Date.UTC(2026, 11, 14, 9, 0)), "13:42 IST"); assert.strictEqual(F.ist(t, Date.UTC(2031, 0, 5, 9, 0)), "14 Dec 2026, 13:42 IST", "another day is judged by the clock given");
  const real = Date.now; Date.now = () => { throw new Error("the real clock was read"); };
  const RealDate = global.Date; global.Date = class extends RealDate { constructor(...a) { if (!a.length) throw new Error("the real clock was read"); super(...a); } static now() { throw new Error("the real clock was read"); } };
  try { assert.strictEqual(F.ist(t, null), "14 Dec 2026, 13:42 IST"); } finally { global.Date = RealDate; Date.now = real; }
});
check("a missing clock fails the harness in the components that format a time; null is the only way to say there is none", () => {
  const at = "2026-12-14T13:42:00+05:30";
  assert.throws(() => Fresh.html({state: "fresh", asOf: at}), /no clock/); assert.throws(() => Fresh.html({state: "stale", asOf: at}), /no clock/);
  assert.throws(() => Ana.html({symbol: "S", asOf: at}), /no clock/); assert.throws(() => Ana.html({symbol: "S", asOf: at, compact: true}), /no clock/);
  assert.throws(() => Sect.html({id: "x", title: "T", state: "ready", body: "", freshness: {state: "fresh", asOf: at}}), /no clock/);
  assert.ok(Ana.html({symbol: "S", asOf: at, now: null}).includes("As of 14 Dec 2026, 13:42 IST")); assert.ok(Ana.html({symbol: "S", asOf: at, now: Date.UTC(2026, 11, 14, 9, 0)}).includes("As of 13:42 IST"));
  assert.doesNotThrow(() => Fresh.html({state: "unknown"})); assert.doesNotThrow(() => Fresh.html({state: "fresh", asOf: "junk"}));   // no time to format: no clock needed
});
check("freshness: without the page's clock the time carries its date; with it, the clock decides", () => {
  const at = "2026-12-14T13:42:00+05:30";
  assert.ok(Fresh.html({state: "fresh", asOf: at, now: null}).includes("Fresh · as of 14 Dec 2026, 13:42 IST")); assert.ok(Fresh.html({state: "stale", asOf: at, now: null}).includes("Stale · from 14 Dec 2026, 13:42 IST"));
  assert.ok(Fresh.html({state: "fresh", asOf: at, now: Date.UTC(2026, 11, 14, 9, 0)}).includes("Fresh · as of 13:42 IST"));
});

check("format: day is the one calendar-day formatter (a real day or null), MONTHS the one month list", () => {
  assert.strictEqual(F.day("2026-12-15"), "15 Dec 2026"); assert.strictEqual(F.day("2026-01-05T10:00:00+05:30"), "5 Jan 2026"); assert.strictEqual(F.day("2028-02-29"), "29 Feb 2028");
  for (const bad of ["2026-02-30", "2026-13-01", "2026-00-10", "15 Dec 2026", "", null, undefined, 5, {}, "2026-12"]) assert.strictEqual(F.day(bad), null, String(bad));
  assert.deepStrictEqual(F.MONTHS, ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
});

(async () => {
  for (const t of pending) { try { await withLimit(t.name, Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  // ==== stage 9b, part 4: the three foreign markets and figures in their own currency ================================================================================
const Mk = require(path.join(dir, "markets.js"));
check("markets: a code belongs to a foreign market only by one of the three endings with something before it", () => {
  assert.ok(Object.isFrozen(Mk)); assert.deepStrictEqual(Mk.KEYS, ["US", "UK", "JP"]);
  for (const [code, key] of [["SAMPLEUS.US", "US"], [" sampleus.us ", "US"], ["SAMPLEUK.L", "UK"], ["7203.T", "JP"], ["A.B.US", "US"]]) assert.strictEqual(Mk.of(code), key, code);
  for (const code of ["SAMPLE-A", "US", ".US", ".L", " .T ", "SAMPLE.BO", "SAMPLE.NS", "SAMPLEUS", "SAMPLE.USA", "", "  ", null, undefined, 5, true, {}, ["SAMPLEUS.US"], {toString: () => "SAMPLEUS.US"}]) assert.strictEqual(Mk.of(code), null, String(code));
});
check("markets: qualify adds the picked market's ending to a code typed without one, and nothing else", () => {
  for (const [t, m, w] of [["aapl", "US", "AAPL.US"], [" vod ", "UK", "VOD.L"], ["7203", "JP", "7203.T"], ["SAMPLEUS.US", "UK", "SAMPLEUS.US"], ["brk.b", "US", "BRK.B"], ["sample-a", "IN", "SAMPLE-A"], ["sample-a", null, "SAMPLE-A"], ["x", "us", "X.US"],
    ["", "US", ""], ["  ", "US", ""], [null, "US", ""], ["x", "constructor", "X"], ["x", "__proto__", "X"]]) assert.strictEqual(Mk.qualify(t, m), w, String(t) + " " + String(m));
});
check("markets: each market has its name, exchange and currency; anything that is not one of the three has none", () => {
  assert.deepStrictEqual(Mk.info("US"), {market: "US", suffix: ".US", name: "United States", exchange: "NYSE / Nasdaq", currency: "USD"});
  assert.strictEqual(Mk.info("UK").currency, "GBp"); assert.strictEqual(Mk.info("JP").currency, "JPY");
  for (const k of ["IN", "us", "", null, undefined, "constructor", "__proto__", 5]) assert.strictEqual(Mk.info(k), null, String(k));
});
check("money: a figure in the currency the engine names, never a rupee sign on another currency, and Not available when no currency is known", () => {
  for (const [v, c, w] of [[210.5, "USD", "$210.50"], [1234567.891, "USD", "$1,234,567.89"], [72.5, "GBp", "72.50p"], [72.5, "GBX", "72.50p"], [1250, "GBp", "1,250p"], [12.5, "GBP", "£12.50"], [2845.5, "JPY", "¥2,845.50"], [2845, "JPY", "¥2,845"],
    [12.5, "EUR", "EUR 12.50"], [-3.25, "USD", "\u2212$3.25"], [-72.5, "GBp", "\u221272.50p"], [-1, "EUR", "\u2212EUR 1"], [0, "USD", "$0"], [-0, "USD", "$0"], [-0.001, "GBp", "0p"], [0, "GBp", "0p"], [421.1, "INR", "₹421.10"], [1248300, "INR", "₹12,48,300"]])
    assert.strictEqual(F.money(v, c), w, v + " " + c);
  for (const c of [undefined, null, "", " ", "usd dollars", "<b>", "US", 5, {}, ["USD"], "constructor"]) assert.strictEqual(F.money(5, c), NA, String(c));
  for (const v of [null, undefined, NaN, Infinity, -Infinity, "5", {}, 1e300]) assert.strictEqual(F.money(v, "USD"), NA, String(v));
});
check("signed money: the sign, the arrow and the tone of a change in its own currency", () => {
  assert.deepStrictEqual(F.signed(2.5, "money", "USD"), {text: "▲ +$2.50", tone: "profit"}); assert.deepStrictEqual(F.signed(-1.25, "money", "GBp"), {text: "▼ \u22121.25p", tone: "loss"});
  assert.deepStrictEqual(F.signed(0, "money", "JPY"), {text: "¥0", tone: "flat"}); assert.deepStrictEqual(F.signed(-0.001, "money", "GBp"), {text: "0p", tone: "flat"});
  for (const c of [undefined, null, "", "<b>"]) assert.deepStrictEqual(F.signed(2.5, "money", c), {text: NA, tone: "none"});
  assert.deepStrictEqual(F.signed(null, "money", "USD"), {text: NA, tone: "none"}); assert.deepStrictEqual(F.signed(5, "money", "INR"), F.signed(5, "inr"));
});
check("large: the engine's crore figure written out in full units of its own currency (one crore is ten million), with K, M, B or T", () => {
  for (const [v, c, w] of [[0.5, "USD", "$5.00M"], [312345.6, "USD", "$3.12T"], [1234.5, "USD", "$12.3B"], [15000, "GBP", "£150B"], [15000, "GBp", "£150B"], [15000, "GBX", "£150B"], [4500, "JPY", "¥45.0B"], [0.01, "USD", "$100K"], [0.00001, "USD", "$100"],
    [99.9999, "USD", "$1.00B"], [-12.5, "USD", "\u2212$125M"], [0, "USD", "$0"], [-0, "USD", "$0"], [100, "EUR", "EUR 1.00B"], [1234, "INR", "₹1,234 Cr"], [-1234.5, "INR", "\u2212₹1,234.50 Cr"]]) assert.strictEqual(F.large(v, c), w, v + " " + c);
  for (const c of [undefined, null, "", "<b>", "constructor"]) assert.strictEqual(F.large(5, c), NA, String(c));
  for (const v of [null, undefined, NaN, Infinity, "5", 1e300]) assert.strictEqual(F.large(v, "USD"), NA, String(v));
});

// ---- stage 9b, part 4: the clock of the 1D and 1W bars, and the candle chart ----
check("chart clock: number times are dropped as before unless the caller says ist-seconds; then they are used and worded as they stand", () => {
  const at = Date.UTC(2026, 11, 15, 9, 15) / 1000, pts = [{t: at, v: 1}, {t: at + 300, v: 2}, {t: "x", v: 3}, {t: 1.5, v: 4}];
  assert.deepStrictEqual(C.series(pts), []); assert.strictEqual(C.describe(pts), "No data to chart"); assert.deepStrictEqual(C.series(pts, "utc"), []);
  assert.deepStrictEqual(C.series(pts, "ist-seconds"), [{time: at, value: 1}, {time: at + 300, value: 2}]);
  assert.strictEqual(C.describe(pts, "ist-seconds"), "The value rises from 1 on 15 Dec 2026, 09:15 IST to 2 on 15 Dec 2026, 09:20 IST.");
  assert.strictEqual(require(path.join(dir, "..", "pages", "stock-model.js")).chartTime(at), "15 Dec 2026, 09:15 IST", "the same words as the stock model's");
  const lw = fakeLW(), el = chartShell(); lw.LineStyle = {Dashed: 2};
  withWindow({LightweightCharts: lw}, () => {
    C.mount(el, {points: pts3}); assert.deepStrictEqual(lw.charts[0].opts.timeScale, {borderVisible: false, fixLeftEdge: true, fixRightEdge: true}, "a chart without a clock is as it was");
    C.mount(chartShell(), {points: pts, clock: "ist-seconds", compare: [{t: at, v: 1.5}, {t: at + 300, v: 1.5}], compareLabel: "the previous close, 1.5"});
    const c = lw.charts[1]; assert.strictEqual(c.opts.timeScale.timeVisible, true); assert.strictEqual(c.series[0].data[0].time, at); assert.strictEqual(c.series[1].data.length, 2); assert.ok(c.box.attrs["aria-label"].endsWith("A dashed line shows the previous close, 1.5."));
  });
});
check("chart: with `previousClose` the line's colour and one more sentence say how the last value stands against it, not against the first value drawn", () => {
  const at = Date.UTC(2026, 11, 15, 9, 15) / 1000, falling = [{t: at, v: 110}, {t: at + 300, v: 109}], rising = [{t: at, v: 105}, {t: at + 300, v: 106}];
  const lw = fakeLW(), green = C.token("--profit"), red = C.token("--loss"), muted = C.token("--muted"); lw.LineStyle = {Dashed: 2};
  const drawn = (points, previousClose) => { C.mount(chartShell(), Object.assign({points, clock: "ist-seconds"}, previousClose === undefined ? {} : {previousClose})); const c = lw.charts[lw.charts.length - 1], o = c.series[0].o; return [o.lineColor || o.color, c.box.attrs["aria-label"]]; };
  withWindow({LightweightCharts: lw}, () => {
    assert.strictEqual(drawn(falling)[0], red, "no base: as before"); assert.strictEqual(drawn(rising)[0], green, "no base: as before");
    let r = drawn(falling, 108); assert.strictEqual(r[0], green, "under the first price, over the base"); assert.ok(r[1].startsWith("The value falls from 110") && r[1].endsWith(" The last value is above the previous close."), r[1]);
    r = drawn(rising, 108); assert.strictEqual(r[0], red, "over the first price, under the base"); assert.ok(r[1].endsWith(" The last value is below the previous close."), r[1]);
    r = drawn(falling, 109); assert.strictEqual(r[0], muted); assert.ok(r[1].endsWith(" The last value is the same as the previous close."), r[1]);
    assert.strictEqual(drawn(falling.slice(0, 1), 108)[0], green, "one price is enough against a base");
    for (const bad of [null, NaN, Infinity, "108"]) { r = drawn(falling, bad); assert.strictEqual(r[0], red, String(bad)); assert.ok(!r[1].includes("previous close"), r[1]); }
  });
});
check("candle chart: the engine's series as they came, hollow up and filled down, five toggles, the bar under the pointer in words, the attribution on", () => {
  const K = require(path.join(dir, "candle-chart.js")), S = require(path.join(dir, "..", "pages", "stock-model.js")), {createDom} = require("./next_screener_dom.js");
  const FX = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "stock-page.json"), "utf8")), res = (k) => ({ok: true, data: FX[k]});
  const lw = {charts: [], ColorType: {Solid: "solid"}, LineStyle: {Solid: 0, Dotted: 1, Dashed: 2}, LineSeries: {name: "line"}, CandlestickSeries: {name: "candle"}, HistogramSeries: {name: "bars"}};
  lw.createChart = (box, opts) => { const c = {opts, series: [], removed: false, panes: () => [], timeScale: () => ({fitContent() {}}), priceScale: () => ({applyOptions() {}}), subscribeCrosshairMove: (f) => { c.move = f; }, remove: () => { c.removed = true; },
    addSeries: (k, o, pane) => { const s = {kind: k.name, o, pane, setData(d) { s.data = d; }, priceScale: () => ({applyOptions() {}})}; c.series.push(s); return s; }}; lw.charts.push(c); return c; };
  assert.strictEqual(K.ready(), false, "no window, no library");
  withWindow({LightweightCharts: lw}, () => {
    assert.strictEqual(K.ready(), true); withWindow({LightweightCharts: {createChart() {}}}, () => assert.strictEqual(K.ready(), false));
    const {doc} = createDom(), el = doc.createElement("div"); doc.body.appendChild(el); let shown = null; const asked = [];
    const d = S.candles(res("candles_daily")), last = FX.candles_daily.bars[FX.candles_daily.bars.length - 1], words = () => el.querySelector("[data-candle-read]").textContent, chart = () => lw.charts[lw.charts.length - 1], press = (sel) => el.querySelector(sel).dispatchEvent({type: "click"});
    const m = K.mount(el, {data: d, ranges: ["1M", "<b>"], range: "1M", onRange: (r) => asked.push(r), onShow: (x) => { shown = x; }, when: F.day, money: F.inr, name: "Price <b>"});
    const main = chart().series[0]; assert.deepStrictEqual(main.data[0], (({time, open, high, low, close}) => ({time, open, high, low, close}))(FX.candles_daily.bars[0])); assert.strictEqual(main.o.upColor, "rgba(0,0,0,0)"); assert.strictEqual(main.o.downColor, main.o.borderDownColor); assert.notStrictEqual(main.o.borderUpColor, main.o.downColor);
    assert.strictEqual(chart().opts.layout.attributionLogo, true); assert.deepStrictEqual(el.querySelectorAll("button[data-show]").map((b) => b.getAttribute("aria-pressed")), ["true", "false", "false", "false", "true"]);
    assert.deepStrictEqual(chart().series.filter((s) => s.kind === "line").map((s) => s.data), [FX.candles_daily.ema20, FX.candles_daily.ema50, FX.candles_daily.ma200]); assert.deepStrictEqual(chart().series.filter((s) => s.kind === "line").map((s) => s.o.lineStyle), [0, 2, 1], "three lines, three styles");
    assert.ok(words().includes(F.day(last.time)) && words().includes("Close " + F.inr(last.close)) && words().includes("Volume " + F.number(last.volume)) && words().includes("20-day EMA"));
    chart().move({time: FX.candles_daily.bars[2].time}); assert.ok(words().includes(F.day(FX.candles_daily.bars[2].time))); const [y, mo, da] = FX.candles_daily.bars[3].time.split("-").map(Number); chart().move({time: {year: y, month: mo, day: da}}); assert.ok(words().includes(F.day(FX.candles_daily.bars[3].time))); chart().move({}); assert.ok(words().includes(F.day(last.time)));
    press('[data-show="rsi"]'); press('[data-show="macd"]'); assert.deepStrictEqual(shown, {avg: true, bb: false, rsi: true, macd: true, vol: true}); assert.deepStrictEqual([...new Set(chart().series.map((s) => s.pane))].sort(), [0, 1, 2]); assert.ok(lw.charts[0].removed && words().includes("RSI (14)") && words().includes("MACD histogram"));
    press('[data-show="avg"]'); press('[data-show="vol"]'); assert.ok(!words().includes("EMA") && !words().includes("Volume")); press('[data-show="bb"]'); assert.ok(words().includes("Bollinger middle"));
    const box = el.querySelector(".candle-box"); assert.strictEqual(box.getAttribute("role"), "img"); assert.ok(/^Price <b>\. Candles from /.test(box.getAttribute("aria-label")) && box.getAttribute("aria-label").includes("Also drawn: ")); assert.ok(!el.querySelector("b b"));
    press('[data-range="1M"]'); assert.deepStrictEqual(asked, ["1M"]); m.destroy(); assert.ok(chart().removed && el.innerHTML === "" && !(el.listeners.click || []).length); m.destroy();
    const di = S.candles(res("candles_day")), n = K.mount(el, {data: di, ranges: ["1D"], range: "1D", when: S.chartTime, money: F.inr}); assert.deepStrictEqual(el.querySelectorAll("button[data-show]").map((b) => b.getAttribute("data-show")), ["vol"]); assert.ok(el.textContent.includes(K.WHY_FEW)); assert.strictEqual(chart().opts.timeScale.timeVisible, true); assert.strictEqual(chart().series[0].data[0].time, FX.candles_day.bars[0].time); assert.ok(words().includes("IST")); n.destroy();
    lw.createChart = () => { throw new Error("no canvas"); }; const e = K.mount(el, {data: d, when: F.day}); assert.ok(words().startsWith("Chart not available. The value")); e.destroy();
    for (const bad of [null, {}, {data: null}, {data: {bars: []}}]) K.mount(el, bad).destroy();
  });
});
check("candle series: a bar with a missing price, the other kind of time or a repeated time is dropped, and nothing is made up", () => {
  const S = require(path.join(dir, "..", "pages", "stock-model.js")), bar = (time, x) => Object.assign({time, open: 1, high: 3, low: 1, close: 2, volume: 5}, x), of = (d) => S.candles({ok: true, data: d});
  const d = of({bars: [bar("2026-12-10"), bar("2026-12-10"), bar("2026-12-09"), bar("2026-12-11", {open: null}), bar(1797326100), bar("2026-12-12", {volume: null}), null], ema20: [{time: "2026-12-10", value: 1}, {time: "2026-12-12", value: "2"}, {time: 5, value: 1}]});
  assert.deepStrictEqual(d.bars.map((b) => [b.time, b.volume]), [["2026-12-10", 5], ["2026-12-12", null]]); assert.deepStrictEqual(d.lines.ema20, [{time: "2026-12-10", value: 1}]); assert.deepStrictEqual(d.lines.macd, []);
  for (const bad of [{}, {bars: []}, {bars: [null]}]) assert.strictEqual(of(bad), null); assert.strictEqual(S.candles({ok: false}), null); assert.strictEqual(S.candles(undefined), null);
});

check("fan chart: positions inside the drawing, figures as given, engine words escaped, nothing for a missing list", () => {
  const Fan = require(path.join(dir, "fan-chart.js")), s = {p5: [1, 0.9, 0.8], p25: [1, 0.95, 0.9], p50: [1, 1, 1.05], p75: [1, 1.1, 1.2], p95: [1, 1.2, 1.4], actual: [1, 1.3, 1.1]};
  const h = Fan.html({months: 2, series: s, last: [{label: "<b>x</b>", value: "1.4"}], drops: {counts: [0, 4, 2], own: "−1.5%", at: 1.5}});
  assert.ok(h.includes("&lt;b&gt;x") && !h.includes("<b>")); assert.strictEqual((h.match(/id="/g) || []).length, 1); assert.ok(!/NaN|Infinity|undefined|style=/.test(h)); assert.strictEqual((h.match(/class="fan-bar"/g) || []).length, 2);
  for (const m of h.matchAll(/points="([^"]+)"/g)) for (const p of m[1].split(" ")) { const [x, y] = p.split(",").map(Number); assert.ok(x >= 0 && x <= 360 && y >= 0 && y <= 230, p); }
  assert.ok(h.includes("1% to under 2%") && h.includes("own worst fall, −1.5%")); const flat = Fan.html({months: 1, series: {p5: [1, 1], p25: [1, 1], p50: [1, 1], p75: [1, 1], p95: [1, 1], actual: [1, 1]}, last: [], drops: null}); assert.ok(flat && !/NaN|Infinity/.test(flat));
  for (const bad of [null, {}, {series: {}}, {series: {p50: [1]}}]) assert.strictEqual(Fan.html(bad), "");
});

console.log(JSON.stringify({n, failures}));
})();
