// Drives the practice side's view model (stage 9b, part 1) in trading_agent/ui/next/pages/practice-model.js under Node, on the fixtures the engine built
// (tests/next_practice_answers.py -> tests/fixtures/next/practice-state.json and practice-answers.json). No browser, no DOM, no network.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_practice.py. Invented names only.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const Format = require(path.join(dir, "components", "format.js"));
const Dialog = require(path.join(dir, "components", "confirmation-dialog.js"));
const M = require(path.join(dir, "pages", "practice-model.js"));
Format.requireClock(true);   // a time label made with no clock (undefined) fails the harness; only an explicit null means "no clock: the full date"

const failures = []; let n = 0;
const pending = [];
function check(name, fn) { n++; pending.push({name, fn}); }
const LIMIT_MS = 5000;
let finished = false;
process.on("unhandledRejection", (e) => { failures.push("a promise was rejected: " + (e && e.message || e)); });
process.on("exit", () => { if (!finished) { failures.push("harness stopped before every check finished (a check never settled)"); console.log(JSON.stringify({n, failures})); process.exitCode = 1; } });
function withLimit(p) {
  let timer;
  const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("did not finish within " + LIMIT_MS + " ms")), LIMIT_MS); });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}

const FX = path.join(__dirname, "fixtures", "next");
const STATES = JSON.parse(fs.readFileSync(path.join(FX, "practice-state.json"), "utf8"));
const ANSWERS = JSON.parse(fs.readFileSync(path.join(FX, "practice-answers.json"), "utf8"));
const clone = (v) => JSON.parse(JSON.stringify(v));
const ok = (data) => ({ok: true, data: clone(data)});
const full = () => ok(STATES.full), empty = () => ok(STATES.empty);
const ans = (k) => { assert.ok(k in ANSWERS, "no fixture " + k); assert.ok(!ANSWERS[k].__error, k + " is a refusal"); return clone(ANSWERS[k]); };
// a refusal as the shell client hands it to the page ({status, message}), with the engine's own flags beside it when it sent any
const err = (k) => { assert.ok(ANSWERS[k] && ANSWERS[k].__error, k + " is not a refusal"); return clone(ANSWERS[k].__error); };
const bare = (k) => { const e = err(k); return {status: e.status, message: e.message}; };   // what today's client keeps: the status and the words alone
const NOW = Date.parse("2026-12-15T05:40:00Z");   // 11:10 IST on the fixtures' day: the page's own clock
const MODEL_SRC = fs.readFileSync(path.join(dir, "pages", "practice-model.js"), "utf8");
const CODE = MODEL_SRC.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/[^\n]*/g, "$1");
const HOSTILE = '<img src=x onerror=alert(1)> "quoted" & <b>bold</b>';
const SENTENCE = "Practice account only; Groww is never touched.";
const row = (view, sym) => view.rows.find((r) => r.symbol === sym);
const strings = (v, out = []) => { if (typeof v === "string") out.push(v); else if (Array.isArray(v)) v.forEach((x) => strings(x, out)); else if (v && typeof v === "object") Object.keys(v).forEach((k) => strings(v[k], out)); return out; };
const DRAFT = {symbol: "SAMPLE-A", side: "buy", amount: "", shares: "10", priceType: "market", limitPrice: "", validity: "day", stopType: "", stopValue: ""};
const draft = (o) => Object.assign({}, DRAFT, o);

// ==== the kept sentences ================================================================================================================
check("the kept sentences are today's, word for word, and are shared from the model", () => {
  assert.strictEqual(M.FILL_NOTE, "Fills at the latest price, charges deducted. Never touches your real Groww account.");
  assert.strictEqual(M.STOPS_NOTE, "Practice stops are checked every minute in market hours while the dashboard is running; prices may be delayed.");
  assert.strictEqual(M.PRACTICE_ONLY, SENTENCE);
  assert.strictEqual(M.PREVIEW_NOTE, "This preview trades nothing.");
  assert.strictEqual(M.VIEW_ONLY, "View only: no orders for US, UK or Japan stocks.");
  assert.strictEqual(M.NO_STOP, "No stop: nothing will sell this automatically");
  assert.strictEqual(M.NOT_KNOWN, "Not known: check the practice portfolio");
  assert.strictEqual(M.RESET_TAIL, "Your deals and recommendations stay, and Groww is not touched.");
  assert.strictEqual(M.COPY_TAIL, "Practice cash stays as it is, and Groww is not touched. Copied holdings have no stop-loss; set one per stock with Edit stop.");
  assert.ok(M.STOP_SALES_NOTE.endsWith("Practice money only."));
  assert.strictEqual(M.orderNote("market", "buy"), M.FILL_NOTE); assert.strictEqual(M.orderNote("market", "sell"), M.FILL_NOTE);
  assert.strictEqual(M.orderNote("limit", "buy"), "Buys only at your limit or lower. If the price is higher now, the order waits and is checked every minute in market hours.");
  assert.strictEqual(M.orderNote("limit", "sell"), "Sells only at your limit or higher. If the price is lower now, the order waits and is checked every minute in market hours.");
  assert.ok(Object.isFrozen(M)); assert.throws(() => { "use strict"; M.PRACTICE_ONLY = "x"; });
});
check("the model is pure: no DOM, no network, no storage, no clock of its own, no engine address, no markup", () => {
  assert.ok(!/\bdocument\b|\blocalStorage\b|\bsessionStorage\b|\bcookie\b|\bindexedDB\b|\bfetch\b|XMLHttpRequest|sendBeacon|WebSocket|EventSource|Math\.random|Date\.now|new Date\b|setTimeout|setInterval/.test(CODE));
  const region = /\/\/#region registration\n([\s\S]*?)\/\/#endregion registration/.exec(MODEL_SRC);
  assert.ok(region && region[1].split("\n").filter((l) => l.trim() !== "").length === 4, "the registration block is its comment and three lines");
  assert.ok(!/\bwindow\b|\bIDEV\b|\brequire\b|\bmodule\b/.test(CODE.replace(region[0].replace(/(^|\s)\/\/[^\n]*/g, "$1"), "")), "nothing outside the registration block touches the window or loads a script");
  assert.ok(!/\/api\b|\/demo\b|practicePost|practiceGet|\.post\(|innerHTML|<\/?[a-z][a-z0-9]*[\s>]/i.test(CODE), "no address, no send, no tag");
  assert.ok(!/Paper trading only/i.test(MODEL_SRC), "the forbidden words are nowhere in the file, comments included");
  assert.ok(!/\bEnable\b|one.click|\bExecute\b/i.test(CODE));
  assert.deepStrictEqual(Object.keys(M).filter((k) => typeof M[k] === "function").sort(), ["cancelBody", "closeBody", "confirmClose", "confirmCopy", "confirmCopyAgain", "confirmFilter", "confirmOrder",
    "confirmReset", "confirmResetGroww", "confirmSell", "copyBody", "order", "orderNote", "outcome", "portfolio", "previewBody", "previewOutcome", "sellBody", "sellPreview", "stopBody", "stopSales", "viewOnly", "waiting"]);
});
check("the model never changes what it is given", () => {
  const raw = full(), before = JSON.stringify(raw);
  M.portfolio(raw, NOW); M.waiting(raw, NOW); M.stopSales(raw, NOW); M.confirmReset(raw); M.confirmResetGroww(raw, 2); M.confirmCopy(raw, {priced: 2, unpriced: 1});
  assert.strictEqual(JSON.stringify(raw), before);
  const d = draft({}), pv = ans("preview_short"), b4 = JSON.stringify([d, pv]);
  M.order(d, {lookup: ans("lookup")}); M.sellPreview(pv, "4"); M.sellBody(pv, "4", null); M.confirmSell(pv, "4");
  assert.strictEqual(JSON.stringify([d, pv]), b4);
});

// ==== 1. the portfolio ==================================================================================================================
check("portfolio: the account total, the cash and the since-start figure are the engine's own fields", () => {
  const v = M.portfolio(full(), NOW), a = STATES.full.account, p = STATES.full.performance;
  assert.strictEqual(v.state, "ready"); assert.deepStrictEqual(v.stats.map((s) => s.label), ["Invested", "Value now", "Open profit or loss", "Account total"]);
  const total = v.stats[3];
  assert.strictEqual(total.value, Format.inr(a.equity)); assert.strictEqual(total.cash, Format.inr(a.cash)); assert.strictEqual(total.sinceStart, Format.signed(p.pnl, "inr").text);
  assert.strictEqual(total.sinceStartPct, Format.signed(p.pnl_pct, "percent").text); assert.strictEqual(total.sinceStartTone, "profit");
  assert.strictEqual(total.sub, "Cash " + Format.inr(a.cash) + " · " + Format.signed(p.pnl, "inr").text + " (" + Format.signed(p.pnl_pct, "percent").text + ") since start, charges included");
  assert.strictEqual(v.stopsNote, M.STOPS_NOTE); assert.strictEqual(v.countText, "5 positions"); assert.strictEqual(v.emptyMessage, null); assert.strictEqual(v.asOf, "As of 11:00 IST");
});
check("portfolio: no figure is worked out: totals that disagree with the rows are shown as the engine sent them", () => {
  const st = clone(STATES.full);
  st.account = {cash: 111, equity: 999, currency: "INR", paper: true};          // far from cash + the rows' values
  st.performance.pnl = -4321.5; st.performance.pnl_pct = -4.25;
  st.open_totals = {positions: 5, priced: 5, unpriced: 0, invested: 4444.44, value: 5555.55, open_pnl: -77.7, open_pnl_pct: 6.66};   // totals that agree with nothing: not the rows, not each other
  st.positions.forEach((p) => { p.qty = 3; p.avg_entry_price = 11.13; p.current_price = 13; p.market_value = 7.31; p.unrealized_pl = -3.17; });   // rows whose value is not shares x price
  const v = M.portfolio({ok: true, data: st}, NOW), total = v.stats[3];
  assert.strictEqual(total.value, "₹999"); assert.strictEqual(total.cash, "₹111"); assert.strictEqual(total.sinceStart, "▼ −₹4,321.50"); assert.strictEqual(total.sinceStartPct, "▼ −4.25%");
  v.rows.forEach((r) => { assert.strictEqual(r.value, "₹7.31"); assert.strictEqual(r.pl, "▼ −₹3.17"); assert.strictEqual(r.plTone, "loss"); assert.strictEqual(r.buy, "₹11.13"); assert.strictEqual(r.price, "₹13"); });
  // what the engine sends no field for is Not available, said so, and never the sum or the product today's page works out
  // the three totals of the open positions are the engine's own open_totals, field for field, even when they disagree with the rows and with each other
  assert.deepStrictEqual(v.stats.slice(0, 3).map((s) => [s.key, s.value, s.supplied, s.unavailable, s.sub]),
    [["invested", "₹4,444.44", true, false, "Practice money"], ["value", "₹5,555.55", true, false, "Practice money"], ["pl", "▼ −₹77.70", true, false, "Practice money"]]);
  assert.deepStrictEqual([v.stats[2].tone, v.stats[2].pct, v.stats[0].tone, v.stats[1].tone], ["loss", "▲ +6.66%", "none", "none"]);   // the percentage is the engine's, not one worked out from the two
  v.rows.forEach((r) => { assert.strictEqual(r.invested, M.NA); assert.strictEqual(r.investedSupplied, false); });
  // 33.39 = shares x buy price; 166.95 and 36.55 = today's invested and value totals; 130.4 and 15.85 = the two ways to a profit-or-loss total; 39 = shares x price; 888 and 147.55 = equity less cash, cash plus value
  const worked = ["33.39", "166.95", "36.55", "130.4", "15.85", "₹39", "888", "147.55", "1,110", "1,111.11", "1,111", "25.00", "1.75", "9,999"];   // the last five: value less invested, its percentage two ways, and the two totals added
  strings(v).forEach((s) => worked.forEach((bad) => assert.ok(!s.includes(bad), "a worked-out figure " + bad + " in " + s)));
  // and the source holds no arithmetic at all: with its texts, patterns and comments taken out there is no times, divide, remainder, binary minus, running total or Math beyond the whole-number test
  const bare = CODE.replace(/"(?:\\.|[^"\\\n])*"/g, '""').replace(/= \/\^.*\$\/[a-z]*(?=[,;])/g, "= RE");
  assert.ok(!/\/\^/.test(bare), "every pattern was taken out");
  assert.ok(!/[*\/%]|\s-\s|[-+]=|\+\+|--|\breduce\b|\bMath\.(?!floor\()|\bparseFloat\b|\bparseInt\b|toFixed/.test(bare), (/.{0,40}(?:[*\/%]|\s-\s|[-+]=|\+\+|--|\breduce\b|\bMath\.(?!floor\()).{0,40}/.exec(bare) || [""])[0]);
});
check("portfolio totals: the engine's open_totals are shown as sent; a total it does not have reads Not available with its own count; an older engine's missing key is left as not supplied", () => {
  // as the engine built it (tests/next_practice_answers.py): every figure one field through Format
  const t = STATES.full.open_totals, v = M.portfolio(full(), NOW);
  assert.deepStrictEqual(Object.keys(t).sort(), ["invested", "open_pnl", "open_pnl_pct", "positions", "priced", "unpriced", "value"]);
  assert.deepStrictEqual(v.stats.slice(0, 3).map((s) => [s.label, s.value, s.supplied]), [["Invested", Format.inr(t.invested), true], ["Value now", Format.inr(t.value), true], ["Open profit or loss", Format.signed(t.open_pnl, "inr").text, true]]);
  assert.deepStrictEqual([v.stats[2].tone, v.stats[2].pct], ["profit", Format.signed(t.open_pnl_pct, "percent").text]);
  v.stats.slice(0, 3).forEach((s) => { assert.strictEqual(s.sub, M.PRACTICE_MONEY); assert.strictEqual(s.unavailable, false); assert.strictEqual(s.reason, null); });
  const loss = M.portfolio({ok: true, data: STATES.halted}, NOW).stats[2], lt = STATES.halted.open_totals;
  assert.ok(lt.open_pnl < 0); assert.deepStrictEqual([loss.value, loss.tone, loss.pct], [Format.signed(lt.open_pnl, "inr").text, "loss", Format.signed(lt.open_pnl_pct, "percent").text]);
  // an empty account, as the engine built it: nothing invested, nothing held, no percentage
  const e = M.portfolio(empty(), NOW).stats; assert.deepStrictEqual(STATES.empty.open_totals, {positions: 0, priced: 0, unpriced: 0, invested: 0, value: 0, open_pnl: 0, open_pnl_pct: null});
  assert.deepStrictEqual(e.slice(0, 3).map((s) => [s.value, s.supplied, s.tone]), [["₹0", true, "none"], ["₹0", true, "none"], ["₹0", true, "flat"]]); assert.strictEqual(e[2].pct, M.NA);
  // a position has no price: the engine sends the invested total and None for the rest. The page says so with the engine's own count, and makes no part-sum
  const st = clone(STATES.full); st.positions[1].current_price = null; st.positions[1].market_value = null; st.positions[1].unrealized_pl = null;
  st.open_totals = {positions: 5, priced: 4, unpriced: 1, invested: t.invested, value: null, open_pnl: null, open_pnl_pct: null};
  const u = M.portfolio({ok: true, data: st}, NOW).stats;
  assert.deepStrictEqual([u[0].value, u[0].supplied, u[0].unavailable], [Format.inr(t.invested), true, false]);
  [u[1], u[2]].forEach((s) => assert.deepStrictEqual([s.value, s.supplied, s.unavailable, s.reason, s.sub, s.tone], [M.NA, false, true, "1 of 5 positions has no price", "1 of 5 positions has no price", "none"]));
  assert.strictEqual(u[2].pct, undefined);
  st.open_totals.unpriced = 3; st.open_totals.priced = 2; assert.strictEqual(M.portfolio({ok: true, data: st}, NOW).stats[1].reason, "3 of 5 positions have no price");
  st.open_totals.positions = 1; st.open_totals.unpriced = 1; assert.strictEqual(M.portfolio({ok: true, data: st}, NOW).stats[1].reason, "1 of 1 position has no price");
  // the count is the engine's `unpriced`, never positions less priced worked out here; with no count, the plain sentence
  st.open_totals = {positions: 5, priced: 2, invested: 10, value: null, open_pnl: null, open_pnl_pct: null};
  assert.strictEqual(M.portfolio({ok: true, data: st}, NOW).stats[1].reason, M.NO_FIGURE);
  st.open_totals = {positions: 5, priced: 5, unpriced: 0, invested: 10, value: null, open_pnl: null, open_pnl_pct: null};
  assert.strictEqual(M.portfolio({ok: true, data: st}, NOW).stats[2].reason, M.NO_FIGURE);
  // a profit or loss with no percentage shows none; a percentage with no profit or loss is not shown at all
  st.open_totals = {positions: 5, priced: 5, unpriced: 0, invested: 10, value: 12, open_pnl: 2, open_pnl_pct: null};
  assert.deepStrictEqual([M.portfolio({ok: true, data: st}, NOW).stats[2].value, M.portfolio({ok: true, data: st}, NOW).stats[2].pct], ["▲ +₹2", M.NA]);
  st.open_totals = {positions: 5, priced: 5, unpriced: 0, invested: 10, value: 12, open_pnl: null, open_pnl_pct: 20};
  const np = M.portfolio({ok: true, data: st}, NOW).stats[2]; assert.deepStrictEqual([np.value, np.unavailable, np.pct], [M.NA, true, undefined]); assert.ok(!strings(np).some((x) => x.includes("20")));
  // figures that are not numbers are never read as numbers
  for (const bad of ["12", "", true, [], {}, NaN, Infinity]) {
    st.open_totals = {positions: bad, priced: bad, unpriced: bad, invested: bad, value: bad, open_pnl: bad, open_pnl_pct: bad};
    M.portfolio({ok: true, data: st}, NOW).stats.slice(0, 3).forEach((s) => assert.deepStrictEqual([s.value, s.supplied, s.unavailable, s.reason], [M.NA, false, true, M.NO_FIGURE], String(bad)));
  }
  // the key is absent (an older engine), or null (not a practice account), or not an object: not supplied and not "unavailable"; the page leaves these out
  for (const set of [(d) => { delete d.open_totals; }, (d) => { d.open_totals = null; }, (d) => { d.open_totals = []; }, (d) => { d.open_totals = "7699"; }, (d) => { d.open_totals = 7699; }]) {
    const old = clone(STATES.full); set(old); const o = M.portfolio({ok: true, data: old}, NOW);
    o.stats.slice(0, 3).forEach((s) => assert.deepStrictEqual([s.value, s.supplied, s.unavailable, s.reason, s.sub], [M.NA, false, false, null, M.NOT_SUPPLIED]));
    assert.strictEqual(o.stats[3].value, Format.inr(STATES.full.account.equity)); assert.strictEqual(o.rows.length, 5);
    const today = ["6,784", "7,699", "915", "13.49"];   // what today's page would add up from the rows
    strings(o).forEach((x) => today.forEach((bad) => assert.ok(!x.includes(bad), "a worked-out total " + bad + " in " + x)));
  }
  // an inherited key is not the engine's answer
  const proto = Object.create({open_totals: t}); Object.assign(proto, clone(STATES.full)); delete proto.open_totals;
  assert.strictEqual(M.portfolio({ok: true, data: proto}, NOW).stats[0].supplied, false);
});
check("portfolio totals: the model holds no arithmetic for them: the part that reads open_totals has no sum, no difference, no product, no ratio and reads no row", () => {
  const from = CODE.indexOf("function noPriceReason("), to = CODE.indexOf("function taxOf(");
  assert.ok(from > 0 && to > from); assert.ok(CODE.slice(from, to).includes('own(st, "open_totals")')); const part = CODE.slice(from, to).replace(/"(?:\\.|[^"\\\n])*"/g, '""');
  assert.ok(part.includes("function openStat(") && part.includes("function statsOf("));
  assert.ok(!/[*\/%]|\s-\s|[-+]=|\+\+|--|\breduce\b|\bforEach\b|\bMath\b|\bparseFloat\b|\bparseInt\b|\bNumber\(|toFixed/.test(part), part);
  assert.ok(!/positions\b(?!")|\.qty\b|avg_entry_price|market_value|current_price|unrealized_pl|\.priced\b/.test(part.replace(/ot\.positions/g, "ot.count")), "it reads no row and never the priced count");
  // every + in it joins words: one side of each is a text or a call that returns text
  (part.match(/[^+]\+[^+=][^+;,]*/g) || []).forEach((m) => assert.ok(/""|plural\(|\.text|\bn \+ ""|F\./.test(m), m));
});
check("portfolio: the rows are the engine's positions, with the stop in words and the two marks", () => {
  const v = M.portfolio(full(), NOW);
  assert.deepStrictEqual(v.rows.map((r) => r.symbol), STATES.full.positions.map((p) => p.symbol));
  assert.deepStrictEqual(v.columns.map((c) => c.label), ["Stock", "Shares", "Buy price", "Current price", "Invested", "Value now", "Profit or loss", "Stop-loss"]);
  const d = row(v, "SAMPLE-D"), a = row(v, "SAMPLE-A"), b = row(v, "SAMPLE-B"), f = row(v, "SAMPLE-F"), e = row(v, "SAMPLE-E");
  assert.strictEqual(a.stop, "Trailing stop ₹282"); assert.strictEqual(b.stop, "Fixed stop ₹90"); assert.strictEqual(d.stop, "10% below buy (₹135)");
  assert.strictEqual(e.stop, "No stop: nothing will sell this automatically"); assert.strictEqual(f.stop, M.NO_STOP);
  assert.deepStrictEqual([d, a, b, f, e].map((r) => r.stopType), ["percent", "trailing", "fixed", "none", "none"]);
  assert.deepStrictEqual([a.shares, a.buy, a.price, a.value, a.pl, a.plTone], ["10", "₹250", "₹300", "₹3,000", "▲ +₹500", "profit"]);
  assert.deepStrictEqual([b.shares, b.buy, b.price, b.value, b.plTone], ["7", "₹99.14", "₹97", "₹679", "loss"]);
  assert.deepStrictEqual([e.copied, e.copiedText, e.heldOverYear, e.heldText], [true, "Copied from Groww", false, null]);
  assert.deepStrictEqual([f.copied, f.copiedText, f.heldOverYear, f.heldText], [true, "Copied from Groww", true, "Held over a year"]);
  assert.deepStrictEqual([d.copied, d.copiedText, d.heldOverYear], [false, null, false], "held over a year is the engine's flag, never worked out from a date");
  assert.strictEqual(a.band, "Band 20%"); assert.strictEqual(b.band, null); assert.strictEqual(a.href, "#research?stock=SAMPLE-A");
  assert.deepStrictEqual([d.edit, a.edit, b.edit, e.edit], [{type: "percent", value: 10}, {type: "trailing", value: null}, {type: "fixed", value: 90}, {type: "none", value: null}]);
  assert.ok(v.rows.every((r) => r.canClose === true && r.atStop === false));
});
check("portfolio: a stop the engine could not work out, an unknown stop type and a price at the stop are said plainly", () => {
  const st = clone(STATES.full);
  st.positions[1].stop = null;                                  // trailing, level not known
  st.positions[2].current_price = 90;                           // fixed stop 90: at the stop
  st.positions[0].stop_type = "ladder";                         // a word this file does not know
  st.positions[3].stop_type = undefined; st.positions[3].stop = 55;
  const v = M.portfolio({ok: true, data: st}, NOW);
  assert.strictEqual(v.rows[1].stop, "Trailing stop Not available"); assert.strictEqual(v.rows[1].atStop, false);
  assert.strictEqual(v.rows[2].atStop, true); assert.strictEqual(v.rows[2].atStopText, "At or below the stop");
  assert.strictEqual(v.rows[0].stop, M.NA); assert.strictEqual(v.rows[0].stopType, null); assert.strictEqual(v.rows[0].edit.type, "trailing");
  assert.strictEqual(v.rows[3].stop, M.NA, "a missing stop type is never read as 'no stop' or as a stop");
});
check("portfolio: the tax line is the engine's figures and its own disclaimer", () => {
  const t = M.portfolio(full(), NOW).tax, e = STATES.full.practice_tax;
  assert.strictEqual(t.title, "This year's practice tax estimate"); assert.strictEqual(t.year, "FY " + e.fy);
  assert.strictEqual(t.text, "short-term gains ₹0, losses ₹131.05; long-term gains ₹119.57, losses ₹0; exemption used ₹0 of ₹1,25,000; estimated tax ₹0.");
  assert.strictEqual(t.disclaimer, e.disclaimer); assert.strictEqual(t.leftOut, null);
  const st = clone(STATES.full); st.practice_tax.untracked_sales = 1; st.practice_tax.estimate = 4160.5; st.practice_tax.disclaimer = HOSTILE;
  const t1 = M.portfolio({ok: true, data: st}, NOW).tax;
  assert.strictEqual(t1.leftOut, "1 earlier sale this year had no profit record and is left out."); assert.ok(t1.text.endsWith("estimated tax ₹4,160.50.")); assert.strictEqual(t1.disclaimer, HOSTILE);
  st.practice_tax.untracked_sales = 3; assert.strictEqual(M.portfolio({ok: true, data: st}, NOW).tax.leftOut, "3 earlier sales this year had no profit record and are left out.");
  st.practice_tax = null; assert.strictEqual(M.portfolio({ok: true, data: st}, NOW).tax, null);
  st.practice_tax = {fy: "2026-27"}; const t2 = M.portfolio({ok: true, data: st}, NOW).tax;
  assert.strictEqual(t2.text, "short-term gains Not available, losses Not available; long-term gains Not available, losses Not available; exemption used Not available of Not available; estimated tax Not available.");
  assert.strictEqual(t2.disclaimer, M.NA);
});
check("portfolio: an empty account says what to do, and a read that failed is an error, never an empty account", () => {
  const v = M.portfolio(empty(), NOW);
  assert.strictEqual(v.state, "empty"); assert.deepStrictEqual(v.rows, []); assert.strictEqual(v.emptyMessage, "No practice trades yet. Place a paper order below."); assert.strictEqual(v.countText, "0 positions");
  assert.strictEqual(v.stats[3].value, "₹1,00,000"); assert.strictEqual(v.stats[3].sub, "Cash ₹1,00,000 · ₹0 (0.00%) since start, charges included");
  const st = clone(STATES.empty); st.settings.auto_trade = true;
  assert.strictEqual(M.portfolio({ok: true, data: st}, NOW).emptyMessage, "No practice trades yet. The agent buys here when a check finds a good deal.");
  for (const bad of [{ok: false, status: 0, message: "Could not reach the engine."}, {ok: false, status: 500, message: "x"}, null, undefined, 5, "x", [], {}, {ok: true}, {ok: true, data: null}, {ok: true, data: []}]) {
    const e = M.portfolio(bad, NOW); assert.strictEqual(e.state, "error"); assert.strictEqual(e.message, "Could not load this. Try again."); assert.deepStrictEqual(e.rows, []);
    assert.strictEqual(M.waiting(bad, NOW).state, "error"); assert.strictEqual(M.stopSales(bad, NOW).state, "error");
  }
  const broken = clone(STATES.empty); broken.account = null; broken.broker_error = HOSTILE;
  const b = M.portfolio({ok: true, data: broken}, NOW); assert.strictEqual(b.state, "error"); assert.strictEqual(b.message, "The practice account could not be read: " + HOSTILE);
});
check("portfolio: missing, null, text and non-finite figures read Not available, never zero and never a guess", () => {
  for (const bad of [null, undefined, "421.1", NaN, Infinity, true, [], {}]) {
    const st = clone(STATES.full);
    st.account.equity = bad; st.account.cash = bad; st.performance.pnl = bad; st.performance.pnl_pct = bad;
    Object.assign(st.positions[0], {qty: bad, avg_entry_price: bad, current_price: bad, market_value: bad, unrealized_pl: bad, stop: bad, stop_value: bad});
    const v = M.portfolio({ok: true, data: st}, NOW), r = v.rows[0], t = v.stats[3];
    assert.deepStrictEqual([t.value, t.cash, t.sinceStart, t.supplied], [M.NA, M.NA, M.NA, false], String(bad)); assert.strictEqual(t.sub, "Cash Not available");
    assert.deepStrictEqual([r.shares, r.buy, r.price, r.value, r.pl, r.plTone, r.stop], [M.NA, M.NA, M.NA, M.NA, M.NA, "none", M.NA], String(bad));
  }
  const odd = clone(STATES.full); odd.positions = [null, 5, "x", [], {symbol: "sample a!"}, {}]; odd.settings.broker = "another-broker";
  const v = M.portfolio({ok: true, data: odd}, NOW);
  assert.strictEqual(v.rows.length, 2); assert.deepStrictEqual(v.rows.map((r) => [r.symbol, r.href, r.usable, r.canClose]), [["sample a!", null, false, false], [M.NA, null, false, false]]);
  assert.strictEqual(v.canClose, false, "Close is offered only when the engine names the practice simulator as the broker");
});

// ==== 2. waiting orders =================================================================================================================
check("waiting: the open orders first, then the closed ones, each with side, limit, size, validity and status in words", () => {
  const v = M.waiting(full(), NOW);
  assert.strictEqual(v.title, "Waiting orders"); assert.strictEqual(v.note, "Checked every minute in market hours while the dashboard runs"); assert.strictEqual(v.waiting, 2);
  assert.deepStrictEqual(v.rows.map((r) => r.status), ["Waiting", "Waiting", "Filled 2 @ ₹97", "Cancelled", "Expired"]);
  assert.deepStrictEqual(v.rows.map((r) => r.canCancel), [true, true, false, false, false]);
  assert.deepStrictEqual(v.rows.map((r) => r.side), ["Buy", "Buy", "Buy", "Sell", "Buy"]);
  assert.deepStrictEqual(v.rows.map((r) => r.limit), ["₹240", "₹399", "₹98", "₹300", "₹90"]);
  assert.deepStrictEqual(v.rows.map((r) => r.limitWords), ["₹240 or lower", "₹399 or lower", "₹98 or lower", "₹300 or higher", "₹90 or lower"]);
  assert.deepStrictEqual(v.rows.map((r) => r.size), ["₹5,000", "₹9,00,000", "2 shares", "5 shares", "3 shares"]);
  assert.deepStrictEqual(v.rows.map((r) => r.valid), ["Until cancelled", "Until cancelled", "Until cancelled", "Today only", "Today only"]);
  assert.deepStrictEqual(v.rows.map((r) => r.placed), ["10:00 IST", "10:00 IST", "10:00 IST", "10:00 IST", "14 Dec, 10:00 IST"]);
  assert.strictEqual(v.rows[1].note, STATES.full.limit_orders[1].note); assert.strictEqual(v.rows[1].statusTone, "warning"); assert.strictEqual(v.rows[0].note, null);
  assert.deepStrictEqual(v.rows.map((r) => r.id), STATES.full.limit_orders.map((o) => o.id));
  assert.deepStrictEqual(M.cancelBody(v.rows[0].id), {ok: true, body: {id: STATES.full.limit_orders[0].id}});
});
check("waiting: open orders come first whatever order the engine sends, one share is 'share', and odd rows stay honest", () => {
  const st = clone(STATES.full); st.limit_orders.reverse(); st.limit_orders[2].qty = 1;
  st.limit_orders.push({id: "../x", symbol: HOSTILE, side: "short", limit: "90", qty: null, notional: null, validity: "ioc", status: "open", note: HOSTILE}, {id: "abcdef0123", status: "parked"}, null, 7);
  const v = M.waiting({ok: true, data: st}, NOW);
  assert.deepStrictEqual(v.rows.map((r) => r.open), [true, true, true, false, false, false, false]);
  assert.strictEqual(v.rows.find((r) => r.size === "1 share") !== undefined, true);
  const odd = v.rows[2]; assert.deepStrictEqual([odd.id, odd.canCancel, odd.symbol, odd.side, odd.limit, odd.size, odd.valid, odd.note, odd.href], [null, false, HOSTILE, M.NA, M.NA, M.NA, M.NA, HOSTILE, null]);
  const parked = v.rows[v.rows.length - 1]; assert.deepStrictEqual([parked.status, parked.statusTone, parked.canCancel], ["parked", "warning", false]);
  for (const id of [null, undefined, "", "../x", "ABCDEF0123", "abc", 12, {}, "abcdef0123 "]) assert.strictEqual(M.cancelBody(id).ok, false, String(id));
  const none = M.waiting(empty(), NOW); assert.strictEqual(none.state, "empty"); assert.deepStrictEqual(none.rows, []);
});

// ==== 3. sold by stop-loss ==============================================================================================================
check("stop-loss sales: the engine's rows, a count, no total of its own, and the footnote", () => {
  const v = M.stopSales(full(), NOW), s = STATES.full.stop_sells[0];
  assert.strictEqual(v.title, "Sold by stop-loss"); assert.strictEqual(v.countText, "1 sale"); assert.strictEqual(v.rows.length, 1);
  assert.deepStrictEqual(v.rows[0], {symbol: "SAMPLE-C", href: "#research?stock=SAMPLE-C", time: "10:05 IST", pl: Format.signed(s.realised_pl, "inr").text, plTone: "loss", shares: "4", sold: "₹375", bought: "₹400", stop: "Fixed at ₹380"});
  assert.ok(v.footnote.endsWith("Practice money only.")); assert.strictEqual(v.footnote, M.STOP_SALES_NOTE);
  assert.deepStrictEqual([v.total, v.totalSupplied], [M.NA, false], "the engine sends no total of these sales, and none is added up here");
  const st = clone(STATES.full); st.stop_sells.push(Object.assign({}, s, {stop_type: "trailing", realised_pl: 50}), Object.assign({}, s, {stop_type: "percent"}), Object.assign({}, s, {stop_type: HOSTILE, stop_level: null}));
  const v2 = M.stopSales({ok: true, data: st}, NOW);
  assert.strictEqual(v2.countText, "4 sales"); assert.deepStrictEqual(v2.rows.map((r) => r.stop), ["Fixed at ₹380", "Trailing at ₹380", "% below buy at ₹380", "Stop at Not available"]);
  assert.ok(!strings(v2).some((x) => x.includes("81.05") || x.includes("343.15")), "no sum of the rows anywhere");
  assert.strictEqual(M.stopSales(empty(), NOW).state, "empty"); assert.strictEqual(M.stopSales(empty(), NOW).countText, "0 sales");
});

// ==== 4. the order form =================================================================================================================
check("order: the first problem, in today's words, and nothing to send", () => {
  const p = (d, o) => { const r = M.order(d, o); assert.strictEqual(r.ok, false); assert.ok(!("body" in r)); return r.problem; };
  for (const s of ["", "  ", null, undefined, 5, "sample a", "-ABC", "A".repeat(21), "<b>", "SAMPLE-A;"]) assert.strictEqual(p(draft({symbol: s})), "Enter a ticker", String(s));
  assert.strictEqual(p(draft({shares: "", amount: ""})), "Enter an amount or a number of shares");
  assert.strictEqual(p(draft({shares: null, amount: undefined})), "Enter an amount or a number of shares");
  for (const bad of ["0", "-5", "abc", "1e3", "12abc", "NaN", "Infinity", 0, -1, NaN, Infinity, true, {}, []]) {
    assert.strictEqual(p(draft({shares: bad, amount: ""})), "Enter an amount or a number of shares", "shares " + String(bad));
    assert.strictEqual(p(draft({shares: "", amount: bad})), "Enter an amount or a number of shares", "amount " + String(bad));
  }
  assert.strictEqual(p(draft({shares: "10", amount: "5000"})), "Enter an amount or a number of shares, not both");
  assert.strictEqual(p(draft({shares: "2.5"})), "Enter a whole number of shares");
  for (const bad of ["", null, "0", "-1", "abc", 0]) assert.strictEqual(p(draft({priceType: "limit", limitPrice: bad})), "Enter your limit price", String(bad));
  for (const bad of ["", null, "0", "abc"]) {
    assert.strictEqual(p(draft({stopType: "fixed", stopValue: bad})), "Enter the stop price", String(bad));
    assert.strictEqual(p(draft({stopType: "percent", stopValue: bad})), "Enter how many percent below your buy price", String(bad));
  }
  assert.strictEqual(p(draft({stopType: "ladder"})), "Choose a stop-loss type"); assert.strictEqual(p(draft({side: "short"})), "Choose buy or sell"); assert.strictEqual(p(draft({side: undefined})), "Choose buy or sell");
  // the order of the checks is today's: ticker, then the size, then the limit, then the stop
  assert.strictEqual(p({symbol: "", side: "buy", amount: "", shares: "", priceType: "limit", limitPrice: "", stopType: "fixed", stopValue: ""}), "Enter a ticker");
  assert.strictEqual(p({symbol: "SAMPLE-A", side: "buy", amount: "", shares: "", priceType: "limit", limitPrice: "", stopType: "fixed", stopValue: ""}), "Enter an amount or a number of shares");
  assert.strictEqual(p({symbol: "SAMPLE-A", side: "buy", amount: "", shares: "3", priceType: "limit", limitPrice: "", stopType: "fixed", stopValue: ""}), "Enter your limit price");
  assert.strictEqual(p({symbol: "SAMPLE-A", side: "buy", amount: "", shares: "3", priceType: "limit", limitPrice: "9", stopType: "fixed", stopValue: ""}), "Enter the stop price");
  for (const bad of [null, undefined, 5, "x", []]) assert.strictEqual(p(bad), "Enter a ticker");
});
check("order: the body is exactly what today's page sends, with amount or shares and never both", () => {
  assert.deepStrictEqual(M.order(draft({})).body, {symbol: "SAMPLE-A", side: "buy", qty: 10});
  assert.deepStrictEqual(M.order(draft({symbol: "  sample-a ", shares: "", amount: "5000"})).body, {symbol: "SAMPLE-A", side: "buy", notional: 5000});
  assert.deepStrictEqual(M.order(draft({side: "sell", shares: 5})).body, {symbol: "SAMPLE-A", side: "sell", qty: 5});
  assert.deepStrictEqual(M.order(draft({shares: "", amount: "2500.50", priceType: "limit", limitPrice: "240.05", validity: "gtc"})).body, {symbol: "SAMPLE-A", side: "buy", notional: 2500.5, limit_price: 240.05, validity: "gtc"});
  assert.deepStrictEqual(M.order(draft({side: "sell", priceType: "limit", limitPrice: "300", validity: "day"})).body, {symbol: "SAMPLE-A", side: "sell", qty: 10, limit_price: 300, validity: "day"});
  for (const v of [undefined, null, "", "GTC", "ioc", 5]) assert.strictEqual(M.order(draft({priceType: "limit", limitPrice: "300", validity: v})).body.validity, "day", "anything but exactly gtc is today only");
  // a limit price typed while Market is chosen is not sent
  assert.deepStrictEqual(M.order(draft({priceType: "market", limitPrice: "240", validity: "gtc"})).body, {symbol: "SAMPLE-A", side: "buy", qty: 10});
  const allowed = ["symbol", "side", "notional", "qty", "limit_price", "validity", "stop_type", "stop_value", "override_filters"];
  for (const side of ["buy", "sell"]) for (const size of [{shares: "3", amount: ""}, {shares: "", amount: "900"}]) for (const pt of ["market", "limit"]) for (const stopType of ["", "trailing", "fixed", "percent", "none"]) for (const override of [undefined, true]) {
    const r = M.order(draft(Object.assign({side, priceType: pt, limitPrice: "99", stopType, stopValue: "8"}, size)), {override});
    assert.strictEqual(r.ok, true); const b = r.body, keys = Object.keys(b);
    assert.ok(keys.every((k) => allowed.includes(k)), keys.join());
    assert.strictEqual(("qty" in b) !== ("notional" in b), true, "exactly one of amount and shares: " + JSON.stringify(b));
    assert.strictEqual("limit_price" in b, pt === "limit"); assert.strictEqual("validity" in b, pt === "limit");
    assert.strictEqual("stop_type" in b, side === "buy" && stopType !== "", "a stop only on a buy, and only when one was chosen");
    assert.strictEqual("stop_value" in b, side === "buy" && (stopType === "fixed" || stopType === "percent"));
    assert.strictEqual("override_filters" in b, override === true && side === "buy");
    assert.ok(Object.values(b).every((x) => x !== null && x !== undefined && x !== ""), "no empty field is sent");
    assert.strictEqual(r.note, M.orderNote(pt, side));
  }
});
check("order: a stop is sent only for a buy and only when chosen; a sell ignores the stop boxes entirely", () => {
  assert.deepStrictEqual(M.order(draft({stopType: "trailing"})).body, {symbol: "SAMPLE-A", side: "buy", qty: 10, stop_type: "trailing"});
  assert.deepStrictEqual(M.order(draft({stopType: "none", stopValue: "9"})).body, {symbol: "SAMPLE-A", side: "buy", qty: 10, stop_type: "none"});
  assert.deepStrictEqual(M.order(draft({stopType: "fixed", stopValue: "230"})).body, {symbol: "SAMPLE-A", side: "buy", qty: 10, stop_type: "fixed", stop_value: 230});
  assert.deepStrictEqual(M.order(draft({stopType: "percent", stopValue: "8"})).body, {symbol: "SAMPLE-A", side: "buy", qty: 10, stop_type: "percent", stop_value: 8});
  assert.deepStrictEqual(M.order(draft({stopType: null, stopValue: "8"})).body, {symbol: "SAMPLE-A", side: "buy", qty: 10});
  assert.deepStrictEqual(M.order(draft({side: "sell", stopType: "fixed", stopValue: ""})).body, {symbol: "SAMPLE-A", side: "sell", qty: 10}, "an unfinished stop does not hold a sell back");
  assert.deepStrictEqual(M.order(draft({side: "sell", stopType: "ladder"})).body, {symbol: "SAMPLE-A", side: "sell", qty: 10});
});
check("order: the override flag is sent only when asked for with exactly true, and never on a sell", () => {
  for (const v of [undefined, null, false, "true", 1, "yes", {}, []]) assert.ok(!("override_filters" in M.order(draft({}), {override: v}).body), String(v));
  assert.ok(!("override_filters" in M.order(draft({})).body)); assert.ok(!("override_filters" in M.order(draft({}), null).body));
  assert.deepStrictEqual(M.order(draft({}), {override: true}).body, {symbol: "SAMPLE-A", side: "buy", qty: 10, override_filters: true});
  assert.ok(!("override_filters" in M.order(draft({side: "sell"}), {override: true}).body));
  assert.ok(!("override_filters" in M.order(draft({override_filters: true, override: true})).body), "a flag in the draft is not a flag in the request");
});
check("order: a US, UK or Japan stock is refused when the look-up answer for that ticker says it is view only", () => {
  const f = {ticker: "SAMPLEUS.US", view_only: true, price: 10};
  assert.deepStrictEqual(M.order(draft({symbol: "sampleus.us"}), {lookup: f}), {ok: false, problem: "View only: no orders for US, UK or Japan stocks."});
  assert.strictEqual(M.order(draft({symbol: "SAMPLE-A"}), {lookup: f}).ok, true, "a look-up of another ticker says nothing about this one");
  // (stage 9b, part 4) the ending alone is enough: with no look-up, a failed one or one that says nothing, the code itself says it is foreign
  for (const v of ["true", 1, null, undefined]) assert.deepStrictEqual(M.order(draft({symbol: "SAMPLEUS.US"}), {lookup: {ticker: "SAMPLEUS.US", view_only: v}}), {ok: false, problem: M.VIEW_ONLY});
  for (const symbol of ["SAMPLEUS.US", " sampleuk.l ", "7203.T"]) for (const side of ["buy", "sell"]) assert.deepStrictEqual(M.order(draft({symbol, side}), {}), {ok: false, problem: M.VIEW_ONLY}, symbol + " " + side);
  for (const v of ["true", 1, null, undefined]) assert.strictEqual(M.order(draft({symbol: "SAMPLE-A"}), {lookup: {ticker: "SAMPLE-A", view_only: v}}).ok, true, "for any other code only a strict true from the engine");
  assert.strictEqual(M.order(draft({symbol: "SAMPLE.BO"}), {}).ok, true, "a BSE code is Indian");
  assert.strictEqual(M.VIEW_ONLY, require("../trading_agent/ui/next/components/markets.js").VIEW_ONLY, "one sentence, in both places");
  assert.strictEqual(M.viewOnly("SAMPLEUS.US"), true); assert.strictEqual(M.viewOnly("SAMPLE-A"), false);
  assert.strictEqual(M.order(draft({}), {lookup: ans("lookup")}).ok, true); assert.ok(!("view_only" in ANSWERS.lookup));
  assert.strictEqual(M.outcome("order", null, err("order_foreign")).text, "US, UK and Japan stocks are for viewing only: no orders, practice or real.");
});
check("stop editor, close, preview, sell and copy bodies: only today's fields, and nothing unusable is sent", () => {
  assert.deepStrictEqual(M.stopBody("sample-b", "fixed", "90"), {ok: true, body: {symbol: "SAMPLE-B", type: "fixed", value: 90}, note: ""});
  assert.deepStrictEqual(M.stopBody("SAMPLE-B", "percent", 8), {ok: true, body: {symbol: "SAMPLE-B", type: "percent", value: 8}, note: ""});
  assert.deepStrictEqual(M.stopBody("SAMPLE-B", "trailing", "5"), {ok: true, body: {symbol: "SAMPLE-B", type: "trailing"}, note: "The tighter of 3× ATR or 15% below the highest price since you bought."});
  assert.deepStrictEqual(M.stopBody("SAMPLE-B", "none"), {ok: true, body: {symbol: "SAMPLE-B", type: "none"}, note: "Nothing will sell this automatically."});
  assert.deepStrictEqual(M.stopBody("SAMPLE-B", "fixed", ""), {ok: false, problem: "Enter the stop price"}); assert.deepStrictEqual(M.stopBody("SAMPLE-B", "percent", "x"), {ok: false, problem: "Enter how many percent below your buy price"});
  assert.strictEqual(M.stopBody("SAMPLE-B", "").ok, false); assert.strictEqual(M.stopBody("SAMPLE-B", "ladder").ok, false); assert.strictEqual(M.stopBody("", "none").ok, false);
  assert.deepStrictEqual(M.closeBody(" sample-a "), {ok: true, body: {symbol: "SAMPLE-A"}}); assert.strictEqual(M.closeBody("<b>").ok, false); assert.strictEqual(M.closeBody(null).ok, false);
  assert.deepStrictEqual(M.previewBody("SAMPLE-A", "4", null, "practice").body, {symbol: "SAMPLE-A", qty: 4, held_over_year: null, source: "practice"});
  assert.deepStrictEqual(M.previewBody("SAMPLE-E", "", true, "groww").body, {symbol: "SAMPLE-E", qty: null, held_over_year: true, source: "groww"});
  assert.deepStrictEqual(M.previewBody("SAMPLE-E", null, false, "anything").body, {symbol: "SAMPLE-E", qty: null, held_over_year: false, source: "practice"});
  for (const v of [undefined, null, "true", 1, 0, "", {}]) assert.strictEqual(M.previewBody("SAMPLE-A", "4", v).body.held_over_year, null, "the tick is sent only once it was changed: " + String(v));
  for (const bad of ["0", "-1", "2.5", "abc"]) assert.deepStrictEqual(M.previewBody("SAMPLE-A", bad, null), {ok: false, problem: "Enter how many shares to sell"});
  assert.deepStrictEqual(M.copyBody(false, {"sample-f": true, "SAMPLE-E": false, "<b>": true, "SAMPLE-A": "yes"}).body, {confirm_again: false, held_over_year: {"SAMPLE-F": true, "SAMPLE-E": false}});
  assert.deepStrictEqual(M.copyBody(true).body, {confirm_again: true, held_over_year: {}}); for (const v of ["true", 1, null, undefined]) assert.strictEqual(M.copyBody(v).body.confirm_again, false);
});

// ==== 5. confirmations ==================================================================================================================
const allDialogs = () => {
  const lookup = ans("lookup"), pv = ans("preview_short"), out = {};
  out.buyMarket = M.confirmOrder(M.order(draft({})).body, lookup);
  out.buyAmount = M.confirmOrder(M.order(draft({shares: "", amount: "25000"})).body, lookup);
  out.buyLimitDay = M.confirmOrder(M.order(draft({shares: "", amount: "25000", priceType: "limit", limitPrice: "1234.50", validity: "day"})).body, lookup);
  out.buyLimitGtc = M.confirmOrder(M.order(draft({priceType: "limit", limitPrice: "240", validity: "gtc", stopType: "percent", stopValue: "8"})).body);
  out.sellMarket = M.confirmOrder(M.order(draft({side: "sell", shares: "1"})).body, lookup);
  out.sellLimit = M.confirmOrder(M.order(draft({side: "sell", priceType: "limit", limitPrice: "300", validity: "gtc"})).body, lookup);
  out.orderBroken = M.confirmOrder(null); out.orderOdd = M.confirmOrder({symbol: HOSTILE, side: "short", qty: "x"});
  out.filter = M.confirmFilter(M.order(draft({symbol: "SAMPLE-G", shares: "5"})).body, err("order_filter_warning"));
  out.filterBare = M.confirmFilter(M.order(draft({symbol: "SAMPLE-G", shares: "", amount: "400"})).body, bare("order_filter_warning"));
  out.filterCut = M.confirmFilter({symbol: "SAMPLE-G", side: "buy", qty: 5}, {status: 409, message: "SAMPLE-G: a very long reason that the client cut"});
  out.filterNone = M.confirmFilter(null, null);
  out.close = M.confirmClose(row(M.portfolio(full(), NOW), "SAMPLE-A")); out.closeBare = M.confirmClose({symbol: "SAMPLE-A"}); out.closeBroken = M.confirmClose(null);
  out.sell = M.confirmSell(pv, "4"); out.sellBad = M.confirmSell(pv, "5"); out.sellNone = M.confirmSell(null, "");
  out.reset = M.confirmReset(full()); out.resetNoState = M.confirmReset({ok: false, status: 0, message: "x"});
  out.resetGroww = M.confirmResetGroww(full(), 2); out.resetGrowwUnknown = M.confirmResetGroww(full(), null); out.resetGrowwNoState = M.confirmResetGroww(null, "2");
  out.copy = M.confirmCopy(empty(), {priced: 2, unpriced: 1}); out.copyOne = M.confirmCopy(empty(), {priced: 1, unpriced: 0}); out.copyHeld = M.confirmCopy(full(), {priced: 2});
  out.copyNoCount = M.confirmCopy(null, null);
  out.copyAgain = M.confirmCopyAgain(err("copy_needs_confirm"), {priced: 2, unpriced: 1}); out.copyAgainBare = M.confirmCopyAgain(bare("copy_needs_confirm"), {priced: 2});
  out.copyAgainNone = M.confirmCopyAgain(null, null);
  return out;
};
check("confirmations: every body ends with the practice sentence, none asks for a typed word, and each is a usable dialog", () => {
  const all = allDialogs();
  assert.ok(Object.keys(all).length >= 28);
  for (const [name, d] of Object.entries(all)) {
    assert.ok(d.body.endsWith(" " + SENTENCE), name + ": " + d.body);
    assert.strictEqual(d.body.split(SENTENCE).length, 2, name + ": the sentence once");
    assert.ok(!("typed" in d), name); assert.ok(typeof d.title === "string" && d.title.length > 3, name); assert.ok(typeof d.confirmLabel === "string" && d.confirmLabel.length > 3, name);
    const m = Dialog.model(d);
    assert.strictEqual(m.typed, null, name); assert.strictEqual(m.canConfirm(""), true, name); assert.strictEqual(m.body, d.body); assert.strictEqual(m.title, d.title); assert.strictEqual(m.confirmLabel, d.confirmLabel);
    assert.deepStrictEqual(m.rows, d.rows, name + ": every row is one the dialog keeps (a label and a value, both text)"); assert.ok(d.rows.length <= 12 && d.rows.length >= 1, name);
    assert.deepStrictEqual(d.rows[0], {label: "Account", value: "Practice account: practice money"}, name);
    strings(d).forEach((s) => { assert.ok(!/Paper trading only/i.test(s), name); assert.ok(!/\bREAL\b|real order|Execute|\bundefined\b|\bnull\b|NaN|\[object/.test(s), name + ": " + s); });
  }
});
check("confirm a paper order: today's question, market or limit, lower or higher, today only or until cancelled", () => {
  const d = allDialogs();
  assert.strictEqual(d.buyMarket.body, "Paper buy SAMPLE-A 10 shares at the market price? " + SENTENCE); assert.strictEqual(d.buyMarket.title, "Place a paper buy?"); assert.strictEqual(d.buyMarket.confirmLabel, "Place paper buy");
  assert.strictEqual(d.buyAmount.body, "Paper buy SAMPLE-A for ₹25,000 at the market price? " + SENTENCE);
  assert.strictEqual(d.buyLimitDay.body, "Paper buy SAMPLE-A for ₹25,000 at ₹1,234.50 or lower (today only)? " + SENTENCE);
  assert.strictEqual(d.buyLimitGtc.body, "Paper buy SAMPLE-A 10 shares at ₹240 or lower (until cancelled)? " + SENTENCE);
  assert.strictEqual(d.sellMarket.body, "Paper sell SAMPLE-A 1 share at the market price? " + SENTENCE); assert.strictEqual(d.sellMarket.title, "Place a paper sell?"); assert.strictEqual(d.sellMarket.confirmLabel, "Place paper sell");
  assert.strictEqual(d.sellLimit.body, "Paper sell SAMPLE-A 10 shares at ₹300 or higher (until cancelled)? " + SENTENCE);
  assert.deepStrictEqual(d.buyMarket.rows.slice(1), [{label: "Order", value: "Buy SAMPLE-A"}, {label: "Size", value: "10 shares"}, {label: "Price", value: "Market: the latest price"}, {label: "Latest price", value: Format.inr(ANSWERS.lookup.price)}]);
  assert.deepStrictEqual(d.buyLimitGtc.rows.slice(1), [{label: "Order", value: "Buy SAMPLE-A"}, {label: "Size", value: "10 shares"}, {label: "Price", value: "Limit ₹240 or lower"}, {label: "Valid", value: "Until cancelled"}, {label: "Stop-loss", value: "8% below buy"}]);
  assert.deepStrictEqual(d.sellLimit.rows.slice(1, 5), [{label: "Order", value: "Sell SAMPLE-A"}, {label: "Size", value: "10 shares"}, {label: "Price", value: "Limit ₹300 or higher"}, {label: "Valid", value: "Until cancelled"}]);
  assert.ok(!d.sellLimit.rows.some((r) => r.label === "Stop-loss")); assert.ok(!d.buyMarket.rows.some((r) => r.label === "Valid"));
  const stop = (t, v) => M.confirmOrder(M.order(draft({stopType: t, stopValue: v})).body).rows.find((r) => r.label === "Stop-loss").value;
  assert.deepStrictEqual([stop("trailing"), stop("fixed", "230"), stop("percent", "8"), stop("none")], ["Trailing (automatic)", "Fixed stop ₹230", "8% below buy", M.NO_STOP]);
  // the latest price is shown only from a look-up of the same ticker
  assert.ok(!M.confirmOrder(M.order(draft({symbol: "SAMPLE-B"})).body, ans("lookup")).rows.some((r) => r.label === "Latest price"));
  assert.strictEqual(d.orderBroken.body, "Paper Not available Not available Not available at the market price? " + SENTENCE); assert.strictEqual(d.orderBroken.confirmLabel, "Place paper order");
});
check("confirm past the buy filters: the engine's sentence unchanged, then its question, once", () => {
  const d = allDialogs(), e = err("order_filter_warning"), q = "The agent would not buy it; place the practice buy anyway?";
  assert.ok(e.message.endsWith(q) && e.filter_warning === true && e.status === 409);
  assert.strictEqual(d.filter.body, e.message + " " + SENTENCE); assert.strictEqual(d.filterBare.body, d.filter.body); assert.strictEqual(d.filter.body.split(q).length, 2);
  assert.strictEqual(d.filterCut.body, "SAMPLE-G: a very long reason that the client cut " + q + " " + SENTENCE);
  assert.strictEqual(d.filterNone.body, "The buy filters hold this stock back. " + q + " " + SENTENCE);
  assert.strictEqual(d.filter.confirmLabel, "Place practice buy anyway"); assert.deepStrictEqual(d.filter.rows.slice(1), [{label: "Order", value: "Buy SAMPLE-G"}, {label: "Size", value: "5 shares"}]);
  assert.deepStrictEqual(d.filterBare.rows[2], {label: "Size", value: "₹400"});
  const hostile = M.confirmFilter({symbol: "SAMPLE-G", side: "buy", qty: 5}, {status: 409, message: HOSTILE + ". " + q, filter_warning: true});
  assert.strictEqual(hostile.body, HOSTILE + ". " + q + " " + SENTENCE, "the engine's words are kept as text: the dialog sets them with textContent");
});
check("confirm close, sell and the two resets: today's questions with the engine's figures", () => {
  const d = allDialogs();
  assert.strictEqual(d.close.body, "Sell the whole paper position in SAMPLE-A? " + SENTENCE); assert.strictEqual(d.close.title, "Close the whole position?"); assert.strictEqual(d.close.confirmLabel, "Sell whole position");
  assert.deepStrictEqual(d.close.rows.slice(1), [{label: "Shares", value: "10"}, {label: "Current price", value: "₹300"}, {label: "Price", value: "Market: the latest price"}]);
  assert.deepStrictEqual(d.closeBare.rows.slice(1), [{label: "Price", value: "Market: the latest price"}]); assert.strictEqual(d.closeBroken.body, "Sell the whole paper position in Not available? " + SENTENCE);
  assert.strictEqual(d.sell.body, "Sell 4 SAMPLE-A in practice? " + SENTENCE); assert.strictEqual(d.sell.confirmLabel, "Yes, sell in practice");
  assert.deepStrictEqual(d.sell.rows.slice(1), [{label: "Sale value", value: "₹1,200"}, {label: "Charges", value: "₹30.74"}, {label: "Proceeds after charges", value: "₹1,169.26"}, {label: "Profit or loss if sold", value: "▲ +₹169.26"}, {label: "Estimated tax", value: "₹7.95"}]);
  assert.strictEqual(d.sellBad.body, "Sell Not available SAMPLE-A in practice? " + SENTENCE, "a preview of other shares gives no figures to confirm"); assert.strictEqual(d.sellBad.rows.length, 1);
  assert.strictEqual(d.reset.body, "Reset the practice account to ₹1,00,000 cash only, with no positions? Your deals and recommendations stay, and Groww is not touched. " + SENTENCE);
  assert.strictEqual(d.reset.confirmLabel, "Yes, reset"); assert.deepStrictEqual(d.reset.rows.slice(1), [{label: "Cash after the reset", value: "₹1,00,000"}, {label: "Positions after the reset", value: "None"}]);
  assert.strictEqual(d.resetNoState.body, "Reset the practice account to its starting cash only, with no positions? Your deals and recommendations stay, and Groww is not touched. " + SENTENCE);
  assert.strictEqual(d.resetGroww.body, "Reset the practice account to ₹1,00,000 cash plus a fresh copy of 2 of your Groww holdings at your real buy prices? Your current practice positions are removed. Your deals and recommendations stay, and Groww is not touched. " + SENTENCE);
  assert.strictEqual(d.resetGrowwUnknown.body, "Reset the practice account to ₹1,00,000 cash plus a fresh copy of your Groww holdings at your real buy prices? Your current practice positions are removed. Your deals and recommendations stay, and Groww is not touched. " + SENTENCE);
  assert.ok(d.resetGrowwNoState.body.startsWith("Reset the practice account to its starting cash plus a fresh copy of your Groww holdings at"), "a count that is not a whole number is not shown");
  for (const k of ["reset", "resetNoState", "resetGroww", "resetGrowwUnknown", "resetGrowwNoState"]) assert.ok(d[k].body.endsWith("Your deals and recommendations stay, and Groww is not touched. " + SENTENCE), k);
  // the starting cash is the engine's setting, not the account's cash or its starting_cash of a different day
  const st = clone(STATES.full); st.settings.paper_starting_cash = 250000; st.performance.starting_cash = 1; st.account.cash = 2;
  assert.ok(M.confirmReset({ok: true, data: st}).body.startsWith("Reset the practice account to ₹2,50,000 cash only"));
});
check("confirm a copy: today's question, the skipped count, and the engine's own day when a copy is still held", () => {
  const d = allDialogs(), tail = "Practice cash stays as it is, and Groww is not touched. Copied holdings have no stop-loss; set one per stock with Edit stop.";
  assert.strictEqual(d.copy.body, "Add 2 holdings to the practice account at your real buy prices? " + tail + " 1 without a market price will be skipped. " + SENTENCE);
  assert.strictEqual(d.copyOne.body, "Add 1 holding to the practice account at your real buy prices? " + tail + " " + SENTENCE); assert.strictEqual(d.copy.again, false); assert.strictEqual(d.copy.confirmLabel, "Yes, copy");
  assert.strictEqual(d.copyHeld.body, "Add 2 holdings to the practice account at your real buy prices? " + tail + " Already copied on 15 Dec 2026; copy again adds the holdings again? " + SENTENCE);
  assert.strictEqual(d.copyHeld.again, true, "the request then carries confirm_again, as today's page does"); assert.deepStrictEqual(d.copyHeld.rows.slice(1), [{label: "Holdings to copy", value: "2"}, {label: "Copied before", value: "15 Dec 2026"}]);
  assert.strictEqual(d.copyNoCount.body, "Add your Groww holdings to the practice account at your real buy prices? " + tail + " " + SENTENCE);
  const e = err("copy_needs_confirm"); assert.deepStrictEqual([e.status, e.needs_confirm, e.copied_on], [409, true, "15 Dec 2026"]);
  assert.strictEqual(d.copyAgain.body, "Add 2 holdings to the practice account at your real buy prices? " + tail + " 1 without a market price will be skipped. " + e.message + " " + SENTENCE);
  assert.strictEqual(d.copyAgain.again, true); assert.strictEqual(d.copyAgain.confirmLabel, "Yes, copy again"); assert.deepStrictEqual(d.copyAgain.rows[2], {label: "Copied before", value: "15 Dec 2026"});
  assert.ok(d.copyAgainBare.body.includes(e.message)); assert.strictEqual(d.copyAgainBare.rows.length, 2, "without the engine's flag there is no day to show in a row; its sentence still says it");
  assert.ok(d.copyAgainNone.body.includes("Already copied on an earlier day; copy again adds the holdings again?"));
});

// ==== 6. what if I sell? ================================================================================================================
check("sell preview: the engine's figures and its own notes, short term and long term, and the line that it trades nothing", () => {
  const s = M.sellPreview(ans("preview_short"), "4"), a = ANSWERS.preview_short;
  assert.strictEqual(s.state, "ready"); assert.strictEqual(s.note, "This preview trades nothing."); assert.strictEqual(s.practiceOnly, SENTENCE); assert.strictEqual(s.basis, "Priced on your practice position");
  assert.deepStrictEqual(s.stats.map((x) => [x.label, x.value]), [["Sale value", Format.inr(a.sale_value)], ["Charges", Format.inr(a.charges)], ["Proceeds after charges", Format.inr(a.proceeds)],
    ["Profit or loss if sold", Format.signed(a.realised_pl, "inr").text], ["Estimated tax", Format.inr(a.tax.estimate)]]);
  assert.deepStrictEqual(s.stats.map((x) => x.sub), ["4 × ₹300 latest price", "brokerage, STT, exchange, GST, DP", "what lands in cash", "against ₹1,000 paid (₹250 average)", "short term · FY 2026-27"]);
  assert.deepStrictEqual([s.taxText, s.holdingNote, s.costNote, s.disclaimer, s.practiceNote], [a.tax_text, a.holding_note, a.cost_note, a.disclaimer, null]); assert.deepStrictEqual(s.lines, [a.tax_text, a.holding_note, a.cost_note]);
  const l = M.sellPreview(ans("preview_long"), "5"), b = ANSWERS.preview_long;
  assert.strictEqual(l.stats[4].sub, "long term · FY 2026-27"); assert.ok(l.taxText.startsWith("Long term: 12.5% of the gain above the ₹1,25,000 yearly exemption")); assert.strictEqual(l.taxText, b.tax_text);
  assert.strictEqual(l.stats[3].tone, "profit"); assert.deepStrictEqual(l.sell, {allowed: true, reason: "", shares: 5});
  const loss = M.sellPreview(ans("preview_loss"), "12"); assert.strictEqual(loss.stats[3].tone, "loss"); assert.strictEqual(loss.heldOverYear, true); assert.ok(loss.taxText.startsWith("A loss, so no tax on this sale."));
});
check("sell preview: figures that disagree with each other are shown as sent, never corrected", () => {
  const a = ans("preview_short"); Object.assign(a, {sale_value: 5, charges: 900, proceeds: 77, realised_pl: -1, cost: 3, avg_price: 9}); a.tax.estimate = 4242;
  assert.deepStrictEqual(M.sellPreview(a, "4").stats.map((x) => x.value), ["₹5", "₹900", "₹77", "▼ −₹1", "₹4,242"]);
  const bad = ans("preview_short"); ["sale_value", "charges", "proceeds", "realised_pl", "cost", "avg_price", "price", "tax", "tax_text", "holding_note", "cost_note", "disclaimer", "long_term", "fy"].forEach((k) => { delete bad[k]; });
  const v = M.sellPreview(bad, "4");
  assert.deepStrictEqual(v.stats.map((x) => x.value), [M.NA, M.NA, M.NA, M.NA, M.NA]); assert.strictEqual(v.stats[4].sub, M.NA); assert.deepStrictEqual(v.lines, []); assert.strictEqual(v.disclaimer, M.NA); assert.strictEqual(v.note, M.PREVIEW_NOTE);
  for (const x of [null, undefined, "x", 5, [], {}, {symbol: "<b>"}]) { const e = M.sellPreview(x, "4"); assert.strictEqual(e.state, "error"); assert.strictEqual(e.sell.allowed, false); assert.strictEqual(e.note, M.PREVIEW_NOTE); }
});
check("sell: allowed only for a preview of exactly the shares typed, and only up to what the practice account holds", () => {
  const pv = ans("preview_short");   // 4 of the 10 the practice account holds
  assert.deepStrictEqual(M.sellPreview(pv, "4").sell, {allowed: true, reason: "", shares: 4}); assert.deepStrictEqual(M.sellPreview(pv, 4).sell.allowed, true);
  assert.deepStrictEqual(M.sellBody(pv, "4", null), {ok: true, body: {symbol: "SAMPLE-A", qty: 4, held_over_year: null}}); assert.deepStrictEqual(M.sellBody(pv, "4", true).body.held_over_year, true);
  for (const typed of ["5", "3", "10", "40", "04.5"]) { const r = M.sellPreview(pv, typed).sell; assert.deepStrictEqual([r.allowed, r.reason], [false, typed === "04.5" ? "Enter how many shares to sell" : "Wait for the preview of these shares"], typed); assert.strictEqual(M.sellBody(pv, typed, null).ok, false); }
  for (const typed of ["", null, undefined, "0", "-4", "abc", "4.5", {}, true]) { const r = M.sellPreview(pv, typed).sell; assert.deepStrictEqual([r.allowed, r.reason, r.shares], [false, "Enter how many shares to sell", null], String(typed)); }
  // priced on the Groww holding, held in practice too: allowed up to the practice holding, never above it
  const g = ans("preview_groww"); assert.strictEqual(g.basis, "groww"); assert.strictEqual(g.practice_qty, 8);
  const gv = M.sellPreview(g, "8"); assert.strictEqual(gv.basis, "Priced on your Groww holding"); assert.strictEqual(gv.practiceNote, g.practice_note); assert.strictEqual(gv.lines[0], g.practice_note); assert.strictEqual(gv.sell.allowed, true);
  const more = Object.assign(clone(g), {qty: 20, held: 20}); const mr = M.sellPreview(more, "20").sell;
  assert.deepStrictEqual([mr.allowed, mr.reason], [false, "The practice account holds 8 SAMPLE-E: sell that many or fewer."]); assert.deepStrictEqual(M.sellBody(more, "20", null), {ok: false, problem: mr.reason});
  assert.strictEqual(M.confirmSell(more, "20").rows.length, 1);
  // held at Groww only: a preview, and no sale
  const only = ans("preview_groww_only"); assert.deepStrictEqual([only.in_practice, only.practice_qty], [false, null]);
  assert.deepStrictEqual(M.sellPreview(only, "3").sell, {allowed: false, reason: "Copy your portfolio first", shares: null}); assert.strictEqual(M.sellBody(only, "3", null).ok, false);
  for (const patch of [{in_practice: "yes"}, {in_practice: undefined}, {practice_qty: "10"}, {practice_qty: 0}, {practice_qty: null}, {qty: "4"}, {qty: null}, {symbol: "<b>"}]) assert.strictEqual(M.sellPreview(Object.assign(clone(pv), patch), "4").sell.allowed, false, JSON.stringify(patch));
  assert.strictEqual(M.outcome("sell", null, err("preview_too_many")).text, "You hold 10 SAMPLE-A; you can't sell 11.");
});

// ==== 7. outcomes =======================================================================================================================
const shape = (o) => { assert.deepStrictEqual(Object.keys(o).filter((k) => k !== "copiedOn").sort(), ["kind", "refresh", "text", "tone"]); assert.ok(["info", "profit", "loss", "warning"].includes(o.tone)); assert.strictEqual(typeof o.refresh, "boolean"); assert.ok(typeof o.text === "string" && o.text.length > 0); return o; };
check("outcomes: what the engine answered, in today's words or its own", () => {
  const f = shape(M.outcome("order", ans("order_filled"), null)), o = ANSWERS.order_filled.order;
  assert.deepStrictEqual(f, {kind: "filled", tone: "profit", text: "Filled 10 SAMPLE-A @ ₹250, charges " + Format.inr(o.fees), refresh: true});
  assert.strictEqual(M.outcome("order", ans("order_filled_amount"), null).text, "Filled 5 SAMPLE-B @ ₹100, charges ₹6.49");
  assert.strictEqual(M.outcome("order", ans("order_filter_override"), null).kind, "filled");
  assert.deepStrictEqual(shape(M.outcome("order", ans("order_waiting"), null)), {kind: "waiting", tone: "info", text: "Order waiting: buy SAMPLE-A at ₹240 or lower (now ₹250)", refresh: true});
  assert.strictEqual(M.outcome("order", ans("order_waiting_sell"), null).text, "Order waiting: sell SAMPLE-A at ₹300 or higher (now ₹250)");
  const noLast = ans("order_waiting"); noLast.order.last_price = null; assert.strictEqual(M.outcome("order", noLast, null).text, "Order waiting: buy SAMPLE-A at ₹240 or lower");
  assert.deepStrictEqual(shape(M.outcome("cancel", ans("cancel_ok"), null)), {kind: "cancelled", tone: "info", text: "Practice order cancelled", refresh: true});
  assert.deepStrictEqual(shape(M.outcome("stop", ans("stop_saved"), null, {symbol: "SAMPLE-B"})), {kind: "saved", tone: "profit", text: "Stop for SAMPLE-B saved", refresh: true});
  assert.deepStrictEqual(shape(M.outcome("close", ans("close_ok"), null)), {kind: "sold", tone: "profit", text: "Sold 10 SAMPLE-A @ ₹300", refresh: true});
  assert.deepStrictEqual(shape(M.outcome("sell", ans("sell_ok"), null)), {kind: "sold", tone: "profit", text: ANSWERS.sell_ok.message, refresh: true});
  assert.ok(M.outcome("sell", ans("sell_capped"), null).text.endsWith("(capped at the 7 you hold in practice)"));
  assert.deepStrictEqual(shape(M.outcome("reset", ans("reset_ok"), null)), {kind: "reset", tone: "profit", text: "Practice account reset to cash only", refresh: true});
  assert.deepStrictEqual(shape(M.outcome("resetGroww", ans("reset_groww_ok"), null)), {kind: "reset", tone: "profit", text: ANSWERS.reset_groww_ok.message, refresh: true});
  assert.deepStrictEqual(shape(M.outcome("copy", ans("copy_ok"), null)), {kind: "copied", tone: "profit", text: ANSWERS.copy_ok.message, refresh: true});
  assert.strictEqual(M.outcome("copy", ans("copy_again_ok"), null).text, ANSWERS.copy_again_ok.message);
  assert.strictEqual(M.outcome("cancel", ans("halted_cancel_ok"), null).kind, "cancelled"); assert.strictEqual(M.outcome("stop", ans("halted_stop_ok"), null, {symbol: "SAMPLE-A"}).text, "Stop for SAMPLE-A saved");
  const noMsg = ans("reset_groww_ok"); delete noMsg.message; assert.strictEqual(M.outcome("resetGroww", noMsg, null).text, "Practice account reset to your Groww portfolio");
});
check("outcomes: a refusal is the engine's own words, unchanged", () => {
  const cases = {order: ["order_no_amount", "order_foreign", "order_band", "order_sell_not_held", "order_no_cash", "order_topup_at_once", "order_live_address", "halted_order"],
    close: ["close_not_held", "halted_close"], stop: ["stop_not_held", "stop_at_once", "stop_fixed_at_once"], sell: ["sell_not_held", "halted_sell", "preview_too_many"],
    copy: ["copy_unlinked", "copy_no_answer", "halted_copy"], resetGroww: ["reset_groww_no_answer", "halted_reset_groww"], reset: ["halted_reset"], cancel: ["cancel_twice", "cancel_unknown"]};
  let seen = 0;
  for (const [action, keys] of Object.entries(cases)) for (const k of keys) for (const e of [err(k), bare(k)]) {
    assert.deepStrictEqual(shape(M.outcome(action, null, e, {symbol: "SAMPLE-A"})), {kind: "refused", tone: "loss", text: ANSWERS[k].__error.message, refresh: true}, k); seen++;
  }
  assert.strictEqual(seen, 48);
  assert.strictEqual(M.outcome("order", null, err("order_live_address")).text, "practice orders are placed on the Demo page");
  assert.ok(M.outcome("order", null, err("halted_order")).text.startsWith("HALT is set since 15 Dec 10:35 IST (kill switch, by dashboard)"));
  assert.strictEqual(M.outcome("order", null, err("order_no_amount")).text, "enter an amount or a quantity");
  assert.strictEqual(M.outcome("stop", null, err("stop_at_once")).text, "that stop is at or above today's price, so it would sell at once");
  assert.strictEqual(M.outcome("copy", null, err("copy_no_answer")).text, "Groww didn't answer: Groww did not answer in time (invented)");
  assert.strictEqual(M.outcome("order", null, {status: 400, message: HOSTILE}).text, HOSTILE);
  for (const k of Object.keys(ANSWERS)) if (ANSWERS[k].__error) assert.ok([400, 403, 409].includes(ANSWERS[k].__error.status), k);
});
check("outcomes: a held-back buy and a second copy ask a second question; they are never a refusal and never sent again by themselves", () => {
  for (const e of [err("order_filter_warning"), bare("order_filter_warning")]) assert.deepStrictEqual(shape(M.outcome("order", null, e)), {kind: "confirmFilter", tone: "warning", text: ANSWERS.order_filter_warning.__error.message, refresh: false});
  for (const e of [err("copy_needs_confirm"), bare("copy_needs_confirm")]) assert.deepStrictEqual(shape(M.outcome("copy", null, e)), {kind: "confirmCopy", tone: "warning", text: "Already copied on 15 Dec 2026; copy again adds the holdings again?", refresh: false, copiedOn: "15 Dec 2026"});
  // the same answers on another action are plain refusals: only a buy can be let through, only a copy repeated
  assert.strictEqual(M.outcome("close", null, err("order_filter_warning")).kind, "refused"); assert.strictEqual(M.outcome("resetGroww", null, err("copy_needs_confirm")).kind, "refused");
  assert.strictEqual(M.outcome("order", null, {status: 409, message: "A job is already running"}).kind, "refused"); assert.strictEqual(M.outcome("order", null, {status: 400, message: "x", filter_warning: true}).kind, "refused");
  assert.strictEqual(M.outcome("copy", null, {status: 409, message: "busy", needs_confirm: true}).copiedOn, null);
});
check("outcomes: nothing was sent, and not known for a send with no usable answer: the portfolio is read again and never a word about sending again", () => {
  assert.deepStrictEqual(shape(M.outcome("order", null, {status: 0, message: "That address is not one the dashboard may call.", notSent: true})), {kind: "notSent", tone: "warning", text: "Nothing was sent. That address is not one the dashboard may call.", refresh: false});
  assert.strictEqual(M.outcome("reset", null, {status: 0, message: "", notSent: true}).text, "Nothing was sent.");
  const unknown = {kind: "unknown", tone: "warning", text: "Not known: check the practice portfolio", refresh: true};
  const lost = [{status: 0, message: "The engine did not answer in time."}, {status: 0, message: "Could not reach the engine."}, {status: 0, message: "This browser cannot reach the engine."}, {status: 200, message: "The engine's answer could not be read."},
    {status: 500, message: "TypeError: boom"}, {status: 502, message: "x"}, {status: 408, message: "x"}, {status: 400, message: "The engine answered with an error (400)."}, {status: 400, message: ""}, {status: 400},
    {status: "400", message: "x"}, {message: "x"}, {}, "x", 5, [], new Error("x"), {status: 0, message: "x", notSent: "true"}];
  for (const action of M.ACTIONS) for (const e of lost) assert.deepStrictEqual(shape(M.outcome(action, null, e, {symbol: "SAMPLE-A"})), unknown, action + " " + JSON.stringify(e));
  // an answer that says ok but cannot be read as what was asked for is not known either, and so is no answer at all
  for (const a of [null, undefined, {}, {ok: false}, {ok: "true"}, "ok", []]) for (const action of M.ACTIONS) assert.deepStrictEqual(M.outcome(action, a, null, {symbol: "SAMPLE-A"}), unknown, action + " " + JSON.stringify(a));
  for (const a of [{ok: true}, {ok: true, order: null}, {ok: true, order: {symbol: "SAMPLE-A"}}, {ok: true, order: {symbol: "SAMPLE-A", qty: "3", filled_avg_price: 1}}, {ok: true, order: {pending: true, side: "short", symbol: "SAMPLE-A"}}])
    for (const action of ["order", "close", "sell", "cancel"]) assert.deepStrictEqual(M.outcome(action, a, null), unknown, action + " " + JSON.stringify(a));
  assert.deepStrictEqual(M.outcome("stop", ans("stop_saved"), null), unknown, "a saved stop with no ticker to name is not claimed");
  assert.deepStrictEqual(M.outcome("launch", {ok: true}, null), unknown); assert.deepStrictEqual(M.outcome(undefined, ans("order_filled"), null), unknown);
  const everything = [];
  for (const action of M.ACTIONS) { for (const e of lost) everything.push(M.outcome(action, null, e)); for (const k of Object.keys(ANSWERS)) everything.push(ANSWERS[k].__error ? M.outcome(action, null, ANSWERS[k].__error) : M.outcome(action, ANSWERS[k], null)); }
  for (const o of everything) if (o.kind === "unknown" || o.kind === "notSent") assert.ok(!/again|retry|resend|re-send|try/i.test(o.text), o.text);
  assert.ok(!/try again|send (it )?again|retry/i.test(CODE.replace('"Could not load this. Try again."', "")), "the model never suggests sending again");
});

// ==== hostile text ======================================================================================================================
check("hostile text in engine fields comes back as the same plain text: the model builds no markup and escapes nothing itself", () => {
  const st = clone(STATES.full);
  st.positions[0].symbol = HOSTILE; st.positions[1].stop_label = HOSTILE; st.bands = {"SAMPLE-A": HOSTILE}; st.limit_orders[0].symbol = HOSTILE; st.limit_orders[1].note = HOSTILE; st.limit_orders[2].status = HOSTILE;
  st.stop_sells[0].symbol = HOSTILE; st.practice_tax.fy = HOSTILE; st.practice_tax.disclaimer = HOSTILE; st.copy_info.copied_on = HOSTILE;
  const raw = {ok: true, data: st}, p = M.portfolio(raw, NOW), w = M.waiting(raw, NOW), s = M.stopSales(raw, NOW);
  assert.strictEqual(p.rows[0].symbol, HOSTILE); assert.strictEqual(p.rows[0].href, null); assert.strictEqual(p.rows[0].canClose, false); assert.strictEqual(p.rows[1].band, "Band " + HOSTILE);
  assert.strictEqual(p.tax.year, "FY " + HOSTILE); assert.strictEqual(p.tax.disclaimer, HOSTILE);
  assert.strictEqual(w.rows[0].symbol, HOSTILE); assert.strictEqual(w.rows[1].note, HOSTILE); assert.strictEqual(w.rows[2].status, HOSTILE); assert.strictEqual(s.rows[0].symbol, HOSTILE);
  assert.ok(M.confirmCopy(raw, {priced: 1}).body.includes("Already copied on " + HOSTILE + ";"));
  const pv = ans("preview_groww"); ["tax_text", "holding_note", "cost_note", "disclaimer", "practice_note"].forEach((k) => { pv[k] = HOSTILE; });
  const v = M.sellPreview(pv, "8"); assert.deepStrictEqual(v.lines, [HOSTILE, HOSTILE, HOSTILE, HOSTILE]); assert.strictEqual(v.disclaimer, HOSTILE);
  const sold = ans("sell_ok"); sold.message = HOSTILE; assert.strictEqual(M.outcome("sell", sold, null).text, HOSTILE);
  const copied = ans("copy_ok"); copied.message = HOSTILE; assert.strictEqual(M.outcome("copy", copied, null).text, HOSTILE);
  const filled = ans("order_filled"); filled.order.symbol = HOSTILE; assert.strictEqual(M.outcome("order", filled, null).text, "Filled 10 " + HOSTILE + " @ ₹250, charges ₹8.87");
  const all = strings([p, w, s, v, allDialogs()]);
  assert.ok(all.some((x) => x.includes("<img")), "the text is still there, as text");
  assert.ok(!all.some((x) => /&lt;|&amp;|&quot;|&#39;/.test(x)), "nothing is escaped here: the page does that once, when it draws");
  // a symbol that is not a plain ticker is never put into a link or a request
  for (const bad of [HOSTILE, "javascript:alert(1)", "SAMPLE-A?x=1", "../x", "SAMPLE A"]) { assert.strictEqual(M.closeBody(bad).ok, false, bad); assert.strictEqual(M.stopBody(bad, "none").ok, false); assert.strictEqual(M.previewBody(bad, "1").ok, false); assert.strictEqual(M.order(draft({symbol: bad})).ok, false); }
});
check("the words 'Paper trading only' appear nowhere: not in the model, not in anything it returns", () => {
  const raw = full(), out = [M.portfolio(raw, NOW), M.waiting(raw, NOW), M.stopSales(raw, NOW), M.portfolio(empty(), NOW), allDialogs(), M.sellPreview(ans("preview_short"), "4"), M.sellPreview(ans("preview_groww_only"), "3")];
  for (const action of M.ACTIONS) for (const k of Object.keys(ANSWERS)) out.push(ANSWERS[k].__error ? M.outcome(action, null, ANSWERS[k].__error) : M.outcome(action, ANSWERS[k], null));
  Object.keys(M).forEach((k) => { if (typeof M[k] === "string") out.push(M[k]); });
  const all = strings(out); assert.ok(all.length > 300);
  assert.ok(!all.some((x) => /paper trading only/i.test(x))); assert.ok(!/paper trading only/i.test(MODEL_SRC));
});
check("times are shown in IST from the clock the model is given, whatever the machine's zone and date", () => {
  const raw = full();
  assert.strictEqual(M.waiting(raw, NOW).rows[4].placed, "14 Dec, 10:00 IST"); assert.strictEqual(M.waiting(raw, null).rows[4].placed, "14 Dec 2026, 10:00 IST");
  assert.strictEqual(M.stopSales(raw, NOW).rows[0].time, "10:05 IST"); assert.strictEqual(M.stopSales(raw, Date.parse("2027-01-02T00:00:00Z")).rows[0].time, "15 Dec 2026, 10:05 IST");
  assert.strictEqual(M.portfolio(raw, NOW).asOf, "As of 11:00 IST"); assert.strictEqual(M.portfolio(raw, null).asOf, "As of 15 Dec 2026, 11:00 IST");
  const st = clone(STATES.full); st.now = "2026-12-15T11:00:00"; st.limit_orders[0].placed_at = "yesterday"; st.stop_sells[0].filled_at = null;
  assert.strictEqual(M.portfolio({ok: true, data: st}, NOW).asOf, null, "a time with no zone is not shown as a time"); assert.strictEqual(M.waiting({ok: true, data: st}, NOW).rows[0].placed, M.NA); assert.strictEqual(M.stopSales({ok: true, data: st}, NOW).rows[0].time, M.NA);
});
check("stopped: the six sends the engine refuses are one frozen list that matches its refusals; the reason is in words and names the three that still work", () => {
  assert.ok(Object.isFrozen(M.STOPPED_ACTIONS)); assert.deepStrictEqual(M.STOPPED_ACTIONS, ["order", "close", "sell", "copy", "resetGroww", "reset"]);
  for (const a of M.STOPPED_ACTIONS) assert.ok(M.ACTIONS.includes(a), a);
  assert.deepStrictEqual(M.ACTIONS.filter((a) => !M.STOPPED_ACTIONS.includes(a)), ["cancel", "stop"], "of the model's actions, cancel and a stop are the two the engine carries out while stopped (the preview is the third)");
  const names = {halted_order: "order", halted_close: "close", halted_sell: "sell", halted_copy: "copy", halted_reset_groww: "resetGroww", halted_reset: "reset"};
  const refused = Object.keys(ANSWERS).filter((k) => k.startsWith("halted_") && ANSWERS[k].__error);
  assert.deepStrictEqual(refused.map((k) => names[k]).sort(), M.STOPPED_ACTIONS.slice().sort());
  for (const k of refused) { const o = M.outcome(names[k], null, err(k)); assert.strictEqual(o.kind, "refused"); assert.strictEqual(o.text, ANSWERS[k].__error.message, "the engine's own words"); }
  assert.strictEqual(M.STOPPED_REASON, "Trading is stopped, so the engine refuses this until the stop is released. Cancel, Edit stop and What if I sell? still work.");
  assert.strictEqual(M.BUSY_REASON, "A practice request is out. Wait for its answer.");
});
check("a sale preview that failed: the engine's words for a refusal, a plain sentence when no answer came, Nothing was sent when nothing left; never a read again and never Not known", () => {
  assert.deepStrictEqual(M.previewOutcome(err("preview_too_many")), {kind: "refused", tone: "loss", text: "You hold 10 SAMPLE-A; you can't sell 11.", refresh: false});
  for (const e of [{status: 0, message: "Could not reach the engine."}, {status: 500, message: "boom"}, {status: 502, message: "The engine answered with an error (502)."}, {}, null, undefined, "x", {status: 400}])
    assert.deepStrictEqual(M.previewOutcome(e), {kind: "unknown", tone: "warning", text: "The preview did not arrive. This preview trades nothing.", refresh: false}, JSON.stringify(e));
  assert.deepStrictEqual(M.previewOutcome({status: 0, message: "That address is not one the dashboard may call.", notSent: true}), {kind: "notSent", tone: "warning", text: "Nothing was sent. That address is not one the dashboard may call.", refresh: false});
  assert.strictEqual(M.previewOutcome({status: 400, message: HOSTILE}).text, HOSTILE, "text is kept as text: the page escapes it");
});
check("the halted state is read like any other: the refusals come from the engine when a send is tried", () => {
  const v = M.portfolio(ok(STATES.halted), NOW);
  assert.strictEqual(v.state, "ready"); assert.ok(STATES.halted.halt.text.startsWith("HALT is set")); assert.strictEqual(v.rows.length, 2);
  assert.strictEqual(M.waiting(ok(STATES.halted), NOW).rows[0].canCancel, true, "a waiting order can still be cancelled while trading is stopped (the engine allows it)");
});

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
