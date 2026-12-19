// Loads trading_agent/ui/common.js under node and checks TA.orderModeText and TA.needsRealWord (the Order mode wording and
// when the page asks for the word REAL). Prints "ok" or throws. Used by tests/test_ui.py.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const common = fs.readFileSync(path.join(__dirname, "..", "trading_agent", "ui", "common.js"), "utf8");
const document = {documentElement: {dataset: {}}, getElementById: () => null, addEventListener() {}, body: {dataset: {}}};
const ctx = {document, console, setTimeout, clearTimeout, Intl, Date, Math, JSON, Number, String, Object, Array, Set, Map, Promise,
  URLSearchParams, encodeURIComponent, isNaN, isFinite, parseFloat, parseInt, localStorage: {getItem: () => null, setItem() {}}};
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(common, ctx);
const {orderModeText, needsRealWord} = ctx.TA;
const plain = (o) => JSON.parse(JSON.stringify(o));   // objects made inside the vm have another Object prototype

assert.deepStrictEqual(plain(orderModeText("live")), {label: "Automatic trading", pill: true, sub: "Claude places real Groww orders by itself, max 10% of equity each, whole shares. No approval step."});
assert.deepStrictEqual(plain(orderModeText("paper")), {label: "Paper trading", pill: false, sub: "Claude places simulated orders, max 10% of equity each, whole shares."});
assert.deepStrictEqual(plain(orderModeText("recommend")), plain(orderModeText("paper")));
assert.deepStrictEqual(plain(orderModeText(undefined)), plain(orderModeText("paper")));
// Amendment 3: the box shows whenever the saved file has real orders on and automatic trading is chosen, on before or not
assert.strictEqual(needsRealWord("live", true), true);
assert.strictEqual(needsRealWord("live", false), false);
assert.strictEqual(needsRealWord("live", 1), true);
assert.strictEqual(needsRealWord("paper", true), false);
assert.strictEqual(needsRealWord("recommend", true), false);
assert.strictEqual(needsRealWord(undefined, true), false);
console.log("ok");
