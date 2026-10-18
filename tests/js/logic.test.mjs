import test from "node:test";
import assert from "node:assert/strict";
import {
  fmtMoney, fmtPct, pnlClass, ageText, bannerFor, sparkPath, areaPath, normalizeAddress, chooseBase,
} from "../../trading_agent/webapp/logic.js";

test("fmtMoney groups the Indian way", () => {
  assert.equal(fmtMoney(184250.6), "₹1,84,250.60");
  assert.equal(fmtMoney(1234567.891), "₹12,34,567.89");
  assert.equal(fmtMoney(0), "₹0.00");
  assert.equal(fmtMoney(999), "₹999.00");
});
test("fmtMoney signs use a real minus", () => {
  assert.equal(fmtMoney(-999.5, { sign: true }), "\u2212₹999.50");
  assert.equal(fmtMoney(-999.5), "\u2212₹999.50");
  assert.equal(fmtMoney(5, { sign: true }), "+₹5.00");
  assert.equal(fmtMoney(-0.001, { sign: true }), "₹0.00");
});
test("fmtMoney shows a dash for missing numbers", () => {
  for (const v of [null, NaN, undefined, Infinity]) assert.equal(fmtMoney(v), "-");
});
test("fmtPct", () => {
  assert.equal(fmtPct(0.0724), "+7.2%");
  assert.equal(fmtPct(-0.0333), "\u22123.3%");
  assert.equal(fmtPct(0), "0.0%");
  assert.equal(fmtPct(null), "-");
  assert.equal(fmtPct(NaN), "-");
});
test("pnlClass", () => {
  assert.equal(pnlClass(1), "gain");
  assert.equal(pnlClass(-1), "loss");
  assert.equal(pnlClass(0), "flat");
  assert.equal(pnlClass(null), "flat");
  assert.equal(pnlClass(NaN), "flat");
});
test("ageText", () => {
  assert.equal(ageText(10), "just now");
  assert.equal(ageText(300), "5 min ago");
  assert.equal(ageText(7200), "2 h ago");
  assert.equal(ageText(86400), "1 day ago");
  assert.equal(ageText(2 * 86400 + 5), "2 days ago");
  assert.equal(ageText(null), "-");
  assert.equal(ageText(NaN), "-");
  assert.equal(ageText(-5), "-");
});
test("bannerFor", () => {
  const feed = { age_s: 300, stale: false, market_closed: false };
  const base = { feed, fetchedAtMs: 1000, nowMs: 1000, online: true, error: null };
  assert.equal(bannerFor(base).kind, "none");
  assert.equal(bannerFor(base).text, "");
  assert.equal(bannerFor({ ...base, online: false, error: "boom", feed: { ...feed, stale: true } }).kind, "offline");
  const closed = bannerFor({ ...base, feed: { ...feed, market_closed: true, stale: true } });
  assert.equal(closed.kind, "closed");
  assert.match(closed.text, /5 min ago/);
  const stale = bannerFor({ ...base, feed: { ...feed, stale: true } });
  assert.equal(stale.kind, "stale");
  assert.match(stale.text, /5 min ago/);
  const err = bannerFor({ ...base, error: "Server said no" });
  assert.deepEqual([err.kind, err.text], ["error", "Server said no"]);
  assert.equal(bannerFor({ ...base, feed: null }).kind, "nodata");
  assert.equal(bannerFor({ feed: null, fetchedAtMs: null, nowMs: 5, online: true, error: null }).kind, "nodata");
  // time since the phone fetched adds to the feed's own age
  assert.match(bannerFor({ ...base, nowMs: 1000 + 300000, feed: { ...feed, stale: true } }).text, /10 min ago/);
});
test("sparkPath", () => {
  const d = sparkPath([1, 2, 3], 100, 20);
  assert.ok(d.startsWith("M"));
  assert.equal((d.match(/L/g) || []).length, 2);
  for (const n of d.match(/-?\d+(\.\d+)?/g).map(Number)) assert.ok(n >= 0 && n <= 100);
  const ys = d.split(/[ML]/).filter(Boolean).map((p) => Number(p.split(",")[1]));
  assert.ok(ys.every((y) => y >= 0 && y <= 20));
  assert.ok(ys[0] > ys[2], "rising series goes up (smaller y)");
  assert.equal(sparkPath([5], 100, 20), "");
  assert.equal(sparkPath([], 100, 20), "");
  assert.equal(sparkPath([null, 4, null], 100, 20), "");
  const flat = sparkPath([3, 3, 3], 100, 20);
  assert.deepEqual(flat.split(/[ML]/).filter(Boolean).map((p) => Number(p.split(",")[1])), [10, 10, 10]);
  assert.equal((sparkPath([1, null, 3], 100, 20).match(/L/g) || []).length, 1);
});
test("areaPath", () => {
  const { line, area } = areaPath([{ value: 1 }, { value: 3 }, { value: 2 }], 100, 40);
  assert.ok(line.startsWith("M"));
  assert.ok(area.startsWith(line) && area.endsWith("Z"));
  assert.deepEqual(areaPath([{ value: 1 }], 100, 40), { line: "", area: "" });
});
test("normalizeAddress", () => {
  assert.equal(normalizeAddress("https://box.tail1234.ts.net/"), "https://box.tail1234.ts.net");
  assert.equal(normalizeAddress("  http://100.64.0.1:8788  "), "http://100.64.0.1:8788");
  for (const bad of ["javascript:alert(1)", "ftp://x", "", "https://a b", "box.net", "https://x/path", "http://evil.com", null, undefined]) {
    assert.equal(normalizeAddress(bad), null, String(bad));
  }
});
test("huge numbers show a dash, not exponent text", () => {
  assert.equal(fmtMoney(1e21), "-");
  assert.equal(fmtMoney(-1e25), "-");
  assert.equal(fmtPct(1e20), "-");
  assert.equal(fmtMoney(1e15), "₹1,00,00,00,00,00,00,000.00");
});
test("a banner never says Last update with a dash", () => {
  const f = { age_s: null, stale: true, market_closed: false };
  const base = { fetchedAtMs: null, nowMs: 1, online: true, error: null };
  assert.equal(bannerFor({ ...base, feed: f }).text, "Numbers may be old.");
  assert.equal(bannerFor({ ...base, feed: { ...f, market_closed: true } }).text, "Market closed.");
  assert.equal(bannerFor({ ...base, feed: f, online: false }).text, "Offline.");
  assert.equal(bannerFor({ ...base, feed: { ...f, age_s: 300 }, online: false }).text, "Offline. Showing numbers from 5 min ago");
});
test("chooseBase always accepts the page's own origin", () => {
  for (const o of ["http://localhost:8788", "http://myserver:8788", "http://[::1]:8788", "https://box.ts.net"]) {
    assert.equal(chooseBase("", o), o);
    assert.equal(chooseBase("  ", o), o);
    assert.equal(chooseBase(` ${o} `, o), o);
  }
  assert.equal(chooseBase("https://other.example/", "http://localhost:8788"), "https://other.example");
  assert.equal(chooseBase("javascript:alert(1)", "http://localhost:8788"), null);
  assert.equal(chooseBase(null, "http://x:1"), "http://x:1");
});
