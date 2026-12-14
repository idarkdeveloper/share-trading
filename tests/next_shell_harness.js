// Drives the pure parts of trading_agent/ui/next/app.js (routing, nav markup) under Node, with no DOM.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_shell.py.
const assert = require("assert");
const path = require("path");
const A = require(path.join(__dirname, "..", "trading_agent", "ui", "next", "app.js"));

const failures = []; let n = 0;
function check(name, fn) { n++; try { fn(); } catch (e) { failures.push(name + ": " + (e && e.message || e)); } }

check("eight destinations in order", () => assert.deepStrictEqual(A.DESTINATIONS.map(d => d.id),
  ["overview", "portfolio", "deals", "research", "strategy", "replay", "screener", "health"]));
check("labels", () => assert.deepStrictEqual(A.DESTINATIONS.map(d => d.label),
  ["Overview", "Portfolio", "Deals and orders", "AI research", "Strategy lab", "Replay", "Screener", "System health"]));
check("route", () => {
  assert.strictEqual(A.route("#deals"), "deals");
  for (const d of A.DESTINATIONS) assert.strictEqual(A.route("#" + d.id), d.id);
  for (const bad of ["", "#", "#nope", "#settings", "#deals/x", "#<script>", "#__proto__", "#constructor", "deals", null, undefined, 5])
    assert.strictEqual(A.route(bad), "overview", String(bad));
});
check("nav marks the active item and shows counts", () => {
  const h = A.navHtml("deals", {deals: 1, research: 3});
  assert.strictEqual((h.match(/aria-current="page"/g) || []).length, 1);
  assert.ok(/href="#deals"[^>]*aria-current="page"/.test(h));
  assert.ok(h.includes(">1<") && h.includes(">3<"));
  assert.strictEqual((h.match(/<a /g) || []).length, 8);
});
check("nav with an unknown active id marks overview, and ignores bad counts", () => {
  const h = A.navHtml("nope", {deals: NaN, research: null, portfolio: "<b>"});
  assert.ok(/href="#overview"[^>]*aria-current="page"/.test(h));
  assert.ok(!h.includes("<b>") && !h.includes("NaN"));
});
check("register renders at once only when started and current", () => {
  assert.strictEqual(A.shouldRenderOnRegister(true, "deals", "deals"), true);
  assert.strictEqual(A.shouldRenderOnRegister(false, "deals", "deals"), false);
  assert.strictEqual(A.shouldRenderOnRegister(true, "deals", "health"), false);
});
check("register and start exist", () => {
  assert.strictEqual(typeof A.register, "function");
  assert.strictEqual(typeof A.start, "function");
});
console.log(JSON.stringify({n, failures}));
