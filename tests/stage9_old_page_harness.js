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
vm.runInContext(m[1] + "\nthis.out = {askedWord, stoppedSentence, STOPPED_ADVICE, pendingMaxRaiseText, savedLimitsText, wordsAsked, webhookHint, webhookChange};", ctx);
const {askedWord, stoppedSentence, STOPPED_ADVICE, pendingMaxRaiseText, savedLimitsText, wordsAsked, webhookHint, webhookChange} = ctx.out;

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

// the webhook box works like the Telegram token box: empty, a hint that says whether one is saved, empty means KEEP (nothing is sent), "clear" removes
assert.strictEqual(webhookHint(true), "A webhook is saved. Leave empty to keep it. Type clear to remove it.");
assert.strictEqual(webhookHint(false), "No webhook saved.");
assert.strictEqual(webhookHint(undefined), "");                                    // an engine that does not say: nothing is claimed
assert.strictEqual(webhookHint("true"), "");
assert.strictEqual(webhookChange(""), undefined);                                  // nothing typed: the key is not sent, so a saved webhook is kept
assert.strictEqual(webhookChange("   "), undefined);
assert.strictEqual(webhookChange(undefined), undefined);
assert.strictEqual(webhookChange(null), undefined);
assert.strictEqual(webhookChange("clear"), "");                                    // the only way to remove it: an empty text on the wire
assert.strictEqual(webhookChange("  CLEAR "), "");
assert.strictEqual(webhookChange(" https://hooks.example.invalid/new "), "https://hooks.example.invalid/new");
assert.strictEqual(webhookChange("clearly"), "clearly");

// which word boxes a failure asks for: only the word its own answer names (REAL also by the server's own first sentence)
assert.strictEqual(JSON.stringify(wordsAsked(err("x", 400, {needs_word: "OFF"}))), JSON.stringify({off: true, real: false}));
assert.strictEqual(JSON.stringify(wordsAsked(err("x", 400, {needs_word: "REAL"}))), JSON.stringify({off: false, real: true}));
assert.strictEqual(JSON.stringify(wordsAsked(err("Real Groww orders are switched on, so this would let the agent place real orders by itself.", 400, {}))), JSON.stringify({off: false, real: true}));
assert.strictEqual(JSON.stringify(wordsAsked(err("NOTIFY_WEBHOOK_URL must be an https address", 400, {}))), JSON.stringify({off: false, real: false}));
assert.strictEqual(JSON.stringify(wordsAsked(err("x", 400, {needs_word: "off"}))), JSON.stringify({off: false, real: false}));   // not the word: the box stays hidden
assert.strictEqual(JSON.stringify(wordsAsked(null)), JSON.stringify({off: false, real: false}));

// the failure handler of the Settings Save, run as it stands against a small fake of the boxes: a typed word never survives a failed
// save, and a box comes back (empty, focused) only when THIS failure asks for it
function between(startNeedle, endNeedle) {
  const i = html.indexOf(startNeedle); assert.ok(i >= 0, startNeedle); const j = html.indexOf(endNeedle, i); assert.ok(j > i, endNeedle);
  return html.slice(i, j);
}
const catchSrc = between("    catch(e){\n      forgetWords();", "\n  });\n  $(\"btn-reset\")").replace(/^\s*catch\(e\)\{/, "").replace(/\}\s*$/, "");
const boxes = {};
const box = (id, extra) => (boxes[id] = Object.assign({id, value: "", hidden: false, textContent: "", focused: false, focus() { this.focused = true; }}, extra || {}));
["f-off-word", "off-field", "off-note", "m-real-word", "m-real-field", "m-real-note", "set-stop-note", "m-paper"].forEach((id) => box(id));
boxes["off-field"].hidden = true; boxes["m-real-field"].hidden = true; boxes["set-stop-note"].hidden = true;
const toasts = [];
const world = {$: (id) => boxes[id], S: {settings: {auto_trade_persisted: false}}, toast: (m) => toasts.push(m), String,
  needsRealWord: () => false, realMode: () => "paper", askedWord, wordsAsked, stoppedSentence, STOPPED_ADVICE};
vm.createContext(world);
vm.runInContext([
  between("  const syncRealWord", "\n  // stage9-helpers-begin"),
  between("  function forgetWords", "  function paintOrderMode"),
  "function failure(e){" + catchSrc + "}",
].join("\n"), world);
const fail = (message, data, status) => world.failure(err(message, status || 400, data));
// 1. untick price-band, press Save: the server asks for OFF; the box appears empty and focused
fail("This save switches off the price-band filter. Type OFF to confirm, or leave it on.", {needs_word: "OFF"});
assert.strictEqual(boxes["off-field"].hidden, false); assert.strictEqual(boxes["f-off-word"].value, ""); assert.strictEqual(boxes["f-off-word"].focused, true);
// 2. the person types OFF and adds a bad webhook: the webhook check refuses (no word asked): the box is emptied AND hidden
boxes["f-off-word"].value = "OFF"; boxes["f-off-word"].focused = false;
fail("NOTIFY_WEBHOOK_URL must be an https address (the path is kept secret, so it is not repeated here)", {});
assert.strictEqual(boxes["f-off-word"].value, ""); assert.strictEqual(boxes["off-field"].hidden, true); assert.strictEqual(boxes["off-note"].textContent, "");
// 3. a later save that needs OFF again finds the box empty: the old word cannot be reused
fail("This save switches off the pledge filter. Type OFF to confirm, or leave it on.", {needs_word: "OFF"});
assert.strictEqual(boxes["off-field"].hidden, false); assert.strictEqual(boxes["f-off-word"].value, ""); assert.strictEqual(boxes["f-off-word"].focused, true);
// 4. a failure that is not a word question (a refused save, a network error) empties and hides it again
boxes["f-off-word"].value = "OFF";
world.failure(new TypeError("Failed to fetch"));
assert.strictEqual(boxes["f-off-word"].value, ""); assert.strictEqual(boxes["off-field"].hidden, true);
// 5. the REAL box: emptied after any failure, and shown (empty) only when the answer asks for REAL
boxes["m-real-word"].value = "REAL"; boxes["m-real-field"].hidden = false;
fail("Something else was refused", {});
assert.strictEqual(boxes["m-real-word"].value, ""); assert.strictEqual(boxes["m-real-field"].hidden, true);
fail("Real Groww orders are switched on, so this would let the agent place real orders by itself. Type REAL to confirm.", {needs_word: "REAL"});
assert.strictEqual(boxes["m-real-field"].hidden, false); assert.strictEqual(boxes["m-real-word"].value, ""); assert.strictEqual(boxes["m-real-word"].focused, true);
// 6. the stopped sentence still shows, and a word box does not come with it
boxes["f-off-word"].value = "OFF";
fail("HALT is set since 19 Dec 09:30 IST (kill switch, by test): refusing to switch off the price-band filter. Release with: python -m trading_agent kill-switch --release", {}, 403);
assert.strictEqual(boxes["set-stop-note"].hidden, false); assert.ok(/Nothing was saved/.test(boxes["set-stop-note"].textContent));
assert.strictEqual(boxes["f-off-word"].value, ""); assert.strictEqual(boxes["off-field"].hidden, true);
console.log("ok");
