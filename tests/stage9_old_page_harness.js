// Runs the small helpers of the old page that decide what a refused Settings save asks for and how a saved limit is worded.
// They are taken from trading_agent/ui/index.html between the two stage9 markers and run as they stand. Prints "ok" or throws.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const html = fs.readFileSync(path.join(__dirname, "..", "trading_agent", "ui", "index.html"), "utf8");
const m = html.match(/\/\/ stage9-helpers-begin[^\n]*\n([\s\S]*?)\n\s*\/\/ stage9-helpers-end/);
assert.ok(m, "the helper block is missing");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const inr = (v) => "₹" + Number(v).toLocaleString("en-IN");
const aprTime = (iso) => String(iso || "").slice(11, 16);
const ctx = {esc, inr, aprTime, String, Number};
vm.createContext(ctx);
vm.runInContext(m[1] + "\nthis.out = {askedWord, stoppedSentence, STOPPED_ADVICE, pendingMaxRaiseText, savedLimitsText};", ctx);
const {askedWord, stoppedSentence, STOPPED_ADVICE, pendingMaxRaiseText, savedLimitsText} = ctx.out;

const err = (message, status, data) => Object.assign(new Error(message), {status, data});
// the word the server asks for comes from needs_word, never from guessing at the sentence
assert.strictEqual(askedWord(err("x", 400, {needs_word: "OFF"})), "OFF");
assert.strictEqual(askedWord(err("x", 400, {needs_word: "REAL"})), "REAL");
assert.strictEqual(askedWord(err("This save switches off a. Type OFF to confirm", 400, {})), "");
assert.strictEqual(askedWord(err("x", 400, {needs_word: 5})), "");
assert.strictEqual(askedWord(err("x", 400)), "");
assert.strictEqual(askedWord(null), "");
assert.strictEqual(askedWord(undefined), "");
assert.strictEqual(askedWord(new TypeError("Failed to fetch")), "");
// the kill switch's refusal: a 403 whose sentence starts with the engine's words
const halt = "HALT is set since 19 Dec 09:30 IST (kill switch, by test): refusing to switch off the price-band filter. Release with: python -m trading_agent kill-switch --release";
assert.strictEqual(stoppedSentence(err(halt, 403, {})), halt);
assert.strictEqual(stoppedSentence(err(halt, 400, {})), "");                       // only the 403
assert.strictEqual(stoppedSentence(err("Forbidden", 403, {})), "");                // another kind of 403 (the Demo page) is not this
assert.strictEqual(stoppedSentence(err("not HALT is set", 403, {})), "");
assert.strictEqual(stoppedSentence(null), "");
assert.ok(/Nothing was saved/.test(STOPPED_ADVICE) && /stopped/.test(STOPPED_ADVICE));
// the waiting per-order raise, escaped, with the engine's own figures
assert.strictEqual(pendingMaxRaiseText({}), "");
assert.strictEqual(pendingMaxRaiseText({pending_max_order_raise: null}), "");
assert.strictEqual(pendingMaxRaiseText(null), "");
const t = pendingMaxRaiseText({pending_max_order_raise: {pct: 15, max_order: 15000, effective_at: "2026-12-14T10:10:00+05:30"}});
assert.strictEqual(t, " · per-order raise to 15% (₹15,000) at 10:10 IST");
const hostile = pendingMaxRaiseText({pending_max_order_raise: {pct: "<img src=x onerror=1>", max_order: 1, effective_at: "<b>"}});
assert.ok(!/<img|<b>/.test(hostile), hostile);
// what a Save says
assert.strictEqual(savedLimitsText({applied: true}, null), "Saved.");
assert.strictEqual(savedLimitsText({applied: true}, {applied: true}), "Saved.");
assert.strictEqual(savedLimitsText({applied: false}, null), "Saved. The higher budget takes effect after 10 minutes.");
assert.strictEqual(savedLimitsText({applied: true}, {applied: false}), "Saved. The higher per-order limit takes effect after 10 minutes.");
assert.strictEqual(savedLimitsText({applied: false}, {applied: false}), "Saved. The higher budget and the higher per-order limit take effect after 10 minutes.");
console.log("ok");
