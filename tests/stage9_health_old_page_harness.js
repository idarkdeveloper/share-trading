// Runs the OLD dashboard's Health tab row painter (HL_PILL, hlTime, healthItem) and its integration-line painter (paintIntegration), taken as
// they stand from trading_agent/ui/index.html, over answers the real engine built (written to the JSON file given as the first argument by
// tests/test_stage9_old_page.py). Every status the engine can send must keep rendering, in its own colour, with hostile text escaped.
// Prints "ok" or throws.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const html = fs.readFileSync(path.join(__dirname, "..", "trading_agent", "ui", "index.html"), "utf8");
const a = html.indexOf("const HL_PILL"), b = html.indexOf("function paintGrowwLogins");
assert.ok(a > 0 && b > a, "the Health row painter is missing");
const c = html.indexOf("function paintIntegration(j){"), d = html.indexOf("// ---- Health tab");
assert.ok(c > 0 && d > c, "the integration painter is missing");
const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[ch]));
const els = {};
const $ = (id) => (els[id] = els[id] || {id, hidden: false, className: "", title: "", textContent: "", innerHTML: "", disabled: false, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }});
const ctx = {esc, $, String, Number, Date, Object, Array, JSON};
vm.createContext(ctx);
vm.runInContext(html.slice(a, b) + "\n" + html.slice(c, d) + "\nthis.out = {HL_PILL, healthItem, paintIntegration};", ctx);
const {HL_PILL, healthItem, paintIntegration} = ctx.out;

const data = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const STATUS = data.status_order;                         // the engine's own list of statuses
assert.deepStrictEqual(Object.keys(HL_PILL).sort(), STATUS.slice().sort(), "HL_PILL must name every status the engine sends");
assert.strictEqual(HL_PILL.unknown, "warn"); assert.strictEqual(HL_PILL.unreadable, "bad");
assert.strictEqual(HL_PILL.failing, "bad"); assert.strictEqual(HL_PILL.late, "warn"); assert.strictEqual(HL_PILL.ok, "ok"); assert.strictEqual(HL_PILL.off, "");

// a Health row of every status the engine built
const seen = new Set();
for (const rep of data.reports) {
  for (const r of rep.sources) {
    const h = healthItem(r);
    seen.add(r.status);
    assert.ok(h.includes('class="hl-item hl-' + r.status + '"'), r.id + " " + r.status);
    assert.ok(h.includes('<span class="pill mini ' + HL_PILL[r.status] + '">' + esc(r.status_text) + "</span>"), r.id + ": the pill for " + r.status);
    assert.ok(!/undefined|null|NaN/.test(h.replace(/never/g, "")), r.id + ": " + h);
    assert.ok(!/<img|<script/i.test(h), r.id + " is not escaped: " + h);
    if (r.status === "unreadable") assert.ok(h.includes("could not be read"), "an unreadable row says so: " + h);
    if (r.status === "unknown") assert.ok(h.includes("hl-item hl-unknown"), r.id);
  }
}
for (const st of STATUS) assert.ok(seen.has(st), "the engine's reports never showed " + st + " (the harness would prove nothing for it)");

// the integration line and its note, for every shape /api/integration can answer
for (const j of data.integrations) {
  Object.keys(els).forEach((k) => delete els[k]);
  paintIntegration(j);
  const chip = els["integ-chip"], text = els["integ-text"], note = els["integ-note"];
  assert.strictEqual(text.textContent, j.line.text, j.case);
  assert.strictEqual(chip.className, "pill fresh " + j.line.level, j.case);
  assert.ok(["ok", "bad", "idle", "warn"].includes(j.line.level), j.case);
  if (j.unreadable) { assert.strictEqual(note.textContent, "Result file unreadable", j.case); assert.strictEqual(els["integ-steps"].innerHTML, "", j.case); }
  else if (j.last) assert.ok(note.textContent.startsWith("Last run "), j.case);
  else assert.strictEqual(note.textContent, "Not run yet", j.case);
  if (j.last) {
    const skipped = j.last.steps.filter((s) => s.skipped).length;
    assert.strictEqual((els["integ-steps"].innerHTML.match(/skipped · /g) || []).length, skipped, j.case);
  }
}
// no answer at all (the page keeps its idle line)
Object.keys(els).forEach((k) => delete els[k]);
paintIntegration(null);
assert.strictEqual(els["integ-text"].textContent, "Integration: unknown");

// the summary line, the tab badge and the "What needs you today" chip use the engine's needs_you count, never "failing" only
const e = html.indexOf("let HEALTH_NEEDS_YOU"), f = html.indexOf("// ---- Approvals:"), g = html.indexOf("async function loadHealth"), h2 = html.indexOf('$("hl-refresh").addEventListener');
assert.ok(e > 0 && f > e && g > 0 && h2 > g, "the needs-you code is missing");
let apiAnswer = null;
const hctx = {esc, $, String, Number, Date, Object, Array, JSON, S: null, MP: null, MODE: "live", paintGrowwLogins() {}, paintHalt() {}, pollNote() {},
  api: async () => apiAnswer};
vm.createContext(hctx);
vm.runInContext(html.slice(a, b) + "\n" + html.slice(e, f) + "\n" + html.slice(g, h2) + "\nthis.loadHealth = loadHealth;", hctx);
(async () => {
  let withNeeds = 0;
  for (const rep of data.reports) {
    Object.keys(els).forEach((k) => delete els[k]);
    apiAnswer = rep;
    await hctx.loadHealth();
    if (!els["needs-chips"]) throw new Error("not painted: " + els["hl-sub"].textContent); const n = rep.needs_you, badge = els["ws-health-count"], sub = els["hl-sub"].textContent, chips = els["needs-chips"].innerHTML;
    assert.ok(Number.isInteger(n), "the engine's report carries needs_you");
    assert.strictEqual(badge.hidden, n === 0); assert.strictEqual(badge.textContent, n ? String(n) : "");
    assert.strictEqual(els["wst-health"].attrs["aria-label"], n ? "Health, " + n + " need you" : "Health");
    assert.ok(sub.startsWith(n + " need" + (n === 1 ? "s" : "") + " you · "), sub);
    if (n) { withNeeds++; assert.ok(chips.includes("<b>" + n + "</b>") && /need(s)? you/.test(chips) && !/Nothing needs you right now/.test(chips), chips); }
    else assert.ok(/Nothing needs you right now/.test(chips), chips);
    // a report whose only trouble is an unknown or unreadable source (nothing failing) must not read as "nothing needs you"
    if (n && !rep.counts.failing) assert.ok(!/Nothing needs you right now/.test(chips) && !badge.hidden, "unknown/unreadable alone must count");
  }
  assert.ok(withNeeds > 0, "no report in the engine's answers needed the owner: the check would prove nothing");
  assert.ok(data.reports.some((rep) => rep.needs_you > 0 && !rep.counts.failing), "the answers need a report with unknown or unreadable only");
  console.log("ok");
})().catch((err) => { console.error(err); process.exit(1); });
