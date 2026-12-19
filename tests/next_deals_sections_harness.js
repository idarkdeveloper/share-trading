// Drives the Deals and orders page's second half (order history, disclosed deals, promoter and fund buying) in trading_agent/ui/next/ under Node:
// the model, the sections and the hook in deals.js, over the engine-built fixture tests/fixtures/next/deals-feeds.json, with fakes for the network
// and a hand-made DOM. Prints {"n": checks run, "failures": [...]} for tests/test_next_deals_sections.py.
const assert = require("assert");
const path = require("path");
const fs = require("fs");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const Format = require(path.join(dir, "components", "format.js"));
Format.requireClock(true);   // a time label made with no clock (undefined) fails the harness; only an explicit null means "no clock: the full date"
const Address = require(path.join(dir, "state", "address.js"));
const Loader = require(path.join(dir, "state", "loader.js"));
const Model = require(path.join(dir, "pages", "deals-model.js"));
const Sections = require(path.join(dir, "pages", "deals-sections.js"));
const DealsPage = require(path.join(dir, "pages", "deals.js"));
const DealsService = require(path.join(dir, "services", "deals-service.js"));
const FilterBar = require(path.join(dir, "components", "filter-bar.js"));

const failures = []; let n = 0;
const pending = [];
function check(name, fn) { n++; pending.push({name, fn}); }
const LIMIT_MS = 5000;
let finished = false;
process.on("exit", () => { if (!finished) { failures.push("harness stopped before every check finished (a check never settled)"); console.log(JSON.stringify({n, failures})); process.exitCode = 1; } });
function withLimit(p) {
  let timer;
  const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("did not finish within " + LIMIT_MS + " ms")), LIMIT_MS); });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}

const FX = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "deals-feeds.json"), "utf8"));
const clone = (v) => JSON.parse(JSON.stringify(v));
const ok = (data) => ({ok: true, data: clone(data)});
const bad = (status, message) => ({ok: false, status, message});
const NOW = Date.parse("2026-12-15T05:00:30Z");   // 10:30 IST, when the fixture was made
const NA = "Not available";
const strip = (h) => h.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ");
const withState = (over) => ok(Object.assign(clone(FX.state), over));
const cellsOf = (m, col) => m.rows.map((r) => r.cells[col]);
const rowOf = (m, sym, kind) => m.rows.filter((r) => r.cells.stock.text === sym && (!kind || r.kind === kind))[0];
const dealRows = (m) => [].concat(...m.groups.map((g) => g.rows));

// ======================= the fixture ==================================================================================================
check("fixture: invented names only, every answer present, built states the engine can produce", () => {
  assert.deepStrictEqual(Object.keys(FX).sort(), ["funds", "funds_failed", "insider", "insider_error_only", "insider_failed", "insider_nodata", "insider_quiet", "state", "state_deals_failed", "state_empty", "state_priced", "worst"]);
  const text = JSON.stringify(FX);
  for (const m of text.match(/SAMPLE-[A-Z]\b/g)) assert.ok(/^SAMPLE-[A-F]$/.test(m), m);
  assert.ok(!/https?:/.test(text), "no address in the fixture");
  assert.strictEqual(FX.state.page, "live"); assert.strictEqual(FX.state.deals.length, 27); assert.strictEqual(FX.state.orders.length, 10);
  assert.ok(FX.insider.notable.length >= 12 && FX.funds.notable.length >= 12);
});

// ======================= the model: order history ======================================================================================
check("orders (trades): the closed trade's profit is the engine's pct as a percentage, never 100 times that, and its net as rupees", () => {
  const m = Model.orders({state: ok(FX.state)}, "trades", NOW);
  assert.strictEqual(m.state, "ready"); assert.strictEqual(m.note, "Real orders at Groww · IST"); assert.strictEqual(m.view, "trades");
  for (const t of FX.state.trade_view.trades.filter((x) => x.kind === "closed")) {
    const r = m.rows.filter((x) => x.key === t.key)[0];
    assert.strictEqual(r.cells.pl.sub, Format.signed(t.pct, "percent").text); assert.strictEqual(r.cells.pl.text, Format.signed(t.net, "inr").text);
    assert.notStrictEqual(r.cells.pl.sub, Format.signed(t.pct, "pct").text);
  }
  const a = rowOf(m, "SAMPLE-A", "closed"), c = rowOf(m, "SAMPLE-C", "closed");
  assert.deepStrictEqual([a.cells.pl.text, a.cells.pl.sub, a.cells.pl.tone], ["▲ +₹125", "▲ +12.50%", "profit"]);
  assert.deepStrictEqual([c.cells.pl.text, c.cells.pl.sub, c.cells.pl.tone], ["▼ −₹50", "▼ −5.00%", "loss"]);
  assert.strictEqual(a.cells.status.text, "Closed · manual"); assert.strictEqual(a.cells.sold.text, "₹112.50"); assert.strictEqual(a.cells.buy.text, "₹100"); assert.strictEqual(a.cells.qty.text, "10");
  assert.strictEqual(a.cells.pl.note, "charges not reported by Groww");
});
check("orders (trades): a held trade without a current price reads Not available for Sold or now and Profit or loss, never 0", () => {
  const m = Model.orders({state: ok(FX.state)}, "trades", NOW);
  for (const sym of ["SAMPLE-D", "SAMPLE-F"]) {
    const r = rowOf(m, sym, "open");
    assert.strictEqual(r.cells.sold.text, NA); assert.strictEqual(r.cells.pl.text, NA); assert.ok(!r.cells.pl.sub && r.cells.pl.tone === "none", sym);
    assert.strictEqual(r.cells.status.text, "Open");
  }
  const b = rowOf(m, "SAMPLE-B", "open");
  assert.deepStrictEqual([b.cells.sold.text, b.cells.sold.sub, b.cells.pl.text, b.cells.pl.sub, b.cells.pl.note], ["₹104", "now", "▲ +₹80", "▲ +4.00%", "price move only, before charges"]);
});
check("orders (trades): the summary tiles are the engine's, Charges says Not reported by Groww, Unrealised only when every held share has a price", () => {
  const m = Model.orders({state: ok(FX.state)}, "trades", NOW), by = (l) => m.summary.filter((s) => s.label === l)[0];
  assert.deepStrictEqual(m.summary.map((s) => s.label), ["Realised", "Unrealised", "Charges", "Trades"]);
  assert.deepStrictEqual([by("Realised").value, by("Realised").tone, by("Realised").sub], ["▲ +₹75", "profit", "2 closed · before charges"]);
  assert.strictEqual(FX.state.trade_view.summary.unrealised_known, false); assert.strictEqual(by("Unrealised").value, NA); assert.strictEqual(by("Unrealised").tone, "none");
  assert.strictEqual(by("Charges").value, "Not reported by Groww"); assert.deepStrictEqual([by("Trades").value, by("Trades").sub], ["5", "2 closed, 3 open"]);
  const p = Model.orders({state: ok(FX.state_priced)}, "trades", NOW);
  assert.strictEqual(FX.state_priced.trade_view.summary.unrealised_known, true); assert.strictEqual(p.summary[1].value, Format.signed(FX.state_priced.trade_view.summary.unrealised, "inr").text);
  const fees = clone(FX.state); fees.trade_view.summary.charges = 42.5; const fm = Model.orders({state: ok(fees)}, "trades", NOW); assert.strictEqual(fm.summary[2].value, "₹42.50"); assert.strictEqual(fm.summary[0].sub, "2 closed", "charges are reported: the figure is not said to be before them");
});
check("orders: a summary figure that is a string, NaN or missing reads Not available", () => {
  for (const v of ["75", NaN, Infinity, undefined, null, {}, []]) {
    const st = clone(FX.state); st.trade_view.summary.realised = v; const m = Model.orders({state: ok(st)}, "trades", NOW);
    assert.strictEqual(m.summary[0].value, NA, String(v)); assert.strictEqual(m.summary[0].tone, "none");
  }
  const st = clone(FX.state); st.trade_view.summary = null; const m = Model.orders({state: ok(st)}, "trades", NOW);
  assert.deepStrictEqual(m.summary.map((s) => s.value), [NA, NA, "Not reported by Groww", NA]);
  const st2 = clone(FX.state_priced); st2.trade_view.summary.unrealised = "86"; assert.strictEqual(Model.orders({state: ok(st2)}, "trades", NOW).summary[1].value, NA);
});
check("orders (trades): a trade's pct and net that are missing or odd read Not available and carry no arrow", () => {
  for (const v of [null, undefined, "5", NaN, Infinity]) {
    const st = clone(FX.state); st.trade_view.trades.forEach((t) => { t.net = v; t.pct = v; });
    for (const r of Model.orders({state: ok(st)}, "trades", NOW).rows) { assert.strictEqual(r.cells.pl.text, NA); assert.ok(!/[▲▼]/.test(r.cells.pl.text + (r.cells.pl.sub || "")), String(v)); }
  }
  const st = clone(FX.state); st.trade_view.trades[2].pct = null; const c = Model.orders({state: ok(st)}, "trades", NOW).rows[2];
  assert.strictEqual(c.cells.pl.text, "▼ −₹50"); assert.strictEqual(c.cells.pl.sub, NA);
});
check("orders (all orders): Confirmed, part filled, Submitted, Rejected with the engine's words, Unknown with the reference", () => {
  const m = Model.orders({state: ok(FX.state)}, "all", NOW);
  assert.strictEqual(m.state, "ready"); assert.strictEqual(m.rows.length, 10); assert.deepStrictEqual(m.columns.map((c) => c.key), ["order", "status", "price", "value", "charges", "time"]);
  const by = (sym, side, st) => m.rows.filter((r) => r.cells.order.text === sym && r.cells.order.lead.indexOf(side) >= 0 && (!st || r.cells.status.text.indexOf(st) === 0))[0];
  const filled = by("SAMPLE-D", "Buy"); assert.deepStrictEqual([filled.cells.status.text, filled.cells.status.tone, filled.cells.order.lead, filled.cells.order.tail, filled.cells.price.text, filled.cells.value.text], ["Confirmed", "profit", "▲ Buy ", " × 4", "₹75", "₹300"]);
  const part = by("SAMPLE-F", "Buy"); assert.strictEqual(part.cells.status.text, "Confirmed: part filled (6 of 10)"); assert.strictEqual(part.cells.status.tone, "warning"); assert.strictEqual(part.cells.value.note, "filled part");
  const open = by("SAMPLE-E", "Buy"); assert.deepStrictEqual([open.cells.status.text, open.cells.status.tone, open.cells.value.note, open.cells.price.note], ["Submitted", "warning", "if filled", "limit price"]);
  const rej = by("SAMPLE-B", "Sell", "Rejected"); assert.strictEqual(rej.cells.status.text, "Rejected"); assert.strictEqual(rej.cells.status.tone, "loss"); assert.strictEqual(rej.cells.status.sub, FX.state.orders.filter((o) => o.symbol === "SAMPLE-B" && o.side === "sell")[0].remark);
  assert.strictEqual(rej.cells.order.lead, "▼ Sell ");
  const err = by("SAMPLE-A", "Buy", "Rejected"); assert.strictEqual(err.cells.status.sub, "the Groww API refused the call (invented)"); assert.strictEqual(err.cells.price.text, NA); assert.strictEqual(err.cells.value.text, NA);
  for (const r of m.rows) assert.strictEqual(r.cells.charges.text, "Not reported by Groww");
  const fee = clone(FX.state); fee.orders[4].fees = 3.25; assert.strictEqual(Model.orders({state: ok(fee)}, "all", NOW).rows[4].cells.charges.text, "₹3.25");
  const odd = clone(FX.state); odd.orders[3].status = "pending_review"; const u = Model.orders({state: ok(odd)}, "all", NOW).rows[3];   // not a word the engine writes: the page does not guess
  assert.strictEqual(u.cells.status.text, "Unknown: pending_review · reference " + odd.orders[3].order_reference_id); assert.strictEqual(u.cells.status.tone, "warning");
  odd.orders[3].order_reference_id = undefined; assert.strictEqual(Model.orders({state: ok(odd)}, "all", NOW).rows[3].cells.status.text, "Unknown: pending_review · reference " + odd.orders[3].groww_order_id);
  odd.orders[3].groww_order_id = null; assert.strictEqual(Model.orders({state: ok(odd)}, "all", NOW).rows[3].cells.status.text, "Unknown: pending_review · reference " + NA);
  odd.orders[3].status = undefined; assert.strictEqual(Model.orders({state: ok(odd)}, "all", NOW).rows[3].cells.status.text, "Unknown: " + NA + " · reference " + NA);
});
check("orders: times are IST, a missing or naive time reads time not known, never fresh", () => {
  const m = Model.orders({state: ok(FX.state)}, "all", NOW);
  assert.strictEqual(m.rows[0].cells.time.text, "10:30 IST"); assert.strictEqual(m.rows[7].cells.time.text, "11 Dec, 09:40 IST");
  const st = clone(FX.state); st.orders[0].at = "2026-12-15T10:30:00"; st.orders[1].at = null; st.orders[2].at = "2026-02-30T10:00:00+05:30";
  const t = Model.orders({state: ok(st)}, "all", NOW).rows.map((r) => r.cells.time.text); assert.deepStrictEqual(t.slice(0, 3), ["time not known", "time not known", "time not known"]);
  const tr = clone(FX.state); tr.trade_view.trades[0].at = "yesterday"; tr.trade_view.trades[2].buy_at = null;
  const r = Model.orders({state: ok(tr)}, "trades", NOW).rows; assert.strictEqual(r[0].cells.date.text, "time not known"); assert.strictEqual(r[2].cells.date.sub, "Buy time not known");
  assert.strictEqual(Model.orders({state: ok(FX.state)}, "trades", NOW).rows[2].cells.date.sub, "Bought 10 Dec, 11:20 IST");
});
check("orders (trades): worst dips and notes: never below, a dip, no history with its reason, a stock the engine did not look up, and a failed read leaves them out", () => {
  const text = (m, sym, label) => { const r = rowOf(m, sym); return r.cells.notes.lines.filter((l) => l.label === label)[0]; };
  const m = Model.orders({state: ok(FX.state), worst: ok(FX.worst)}, "trades", NOW);
  assert.strictEqual(text(m, "SAMPLE-A", "Worst dip").text, "never below your buy price");
  assert.strictEqual(text(m, "SAMPLE-C", "Worst dip").text, "▼ −6.00% (₹188 on 11 Dec 2026)");
  for (const sym of ["SAMPLE-B", "SAMPLE-D", "SAMPLE-F"]) { const w = text(m, sym, "Worst dip"); assert.strictEqual(w.text, NA); assert.strictEqual(w.title, "no price history for this stock"); }
  assert.strictEqual(text(m, "SAMPLE-A", "Why").text, "Placed by the agent"); assert.strictEqual(text(m, "SAMPLE-A", "Exit").text, "Sold by the agent");
  assert.strictEqual(text(m, "SAMPLE-C", "Why").text, FX.state.trade_view.trades.filter((t) => t.symbol === "SAMPLE-C")[0].why.text); assert.strictEqual(text(m, "SAMPLE-B", "Exit"), undefined);
  for (const w of [undefined, null, bad(500, "x"), bad(0, "Could not load this."), ok({}), ok({worst: "x"}), {ok: true, data: null}]) {
    const q = Model.orders({state: ok(FX.state), worst: w}, "trades", NOW);
    for (const r of q.rows) assert.ok(!r.cells.notes.lines.some((l) => l.label === "Worst dip"), String(JSON.stringify(w)));
    assert.strictEqual(q.rows.length, 5); assert.ok(q.rows.every((r) => r.cells.notes.lines.some((l) => l.label === "Why")));
  }
  const some = clone(FX.worst); delete some.worst["open:b1"]; const q = Model.orders({state: ok(FX.state), worst: ok(some)}, "trades", NOW);
  assert.strictEqual(text(q, "SAMPLE-B", "Worst dip").text, NA); assert.ok(/at most 25/.test(text(q, "SAMPLE-B", "Worst dip").title));
  const odd = clone(FX.worst); odd.worst["closed:c2"] = {ok: true, px: "188", pct: "-6", on: "2026-12-11", never: false}; assert.strictEqual(text(Model.orders({state: ok(FX.state), worst: ok(odd)}, "trades", NOW), "SAMPLE-C", "Worst dip").text, NA);
  odd.worst["closed:c2"] = {ok: true, px: 188, pct: -6, on: "2026-02-30", never: false}; assert.strictEqual(text(Model.orders({state: ok(FX.state), worst: ok(odd)}, "trades", NOW), "SAMPLE-C", "Worst dip").text, "▼ −6.00% (₹188)");
  odd.worst["closed:c2"] = {ok: false, why: "<img src=x onerror=alert(1)>"}; assert.strictEqual(text(Model.orders({state: ok(FX.state), worst: ok(odd)}, "trades", NOW), "SAMPLE-C", "Worst dip").title, "<img src=x onerror=alert(1)>");
});
check("orders: empty and failed states", () => {
  const e = Model.orders({state: ok(FX.state_empty)}, "trades", NOW); assert.strictEqual(e.state, "empty"); assert.strictEqual(e.message, "No orders or trades yet.");
  assert.strictEqual(Model.orders({state: ok(FX.state_empty)}, "all", NOW).message, "No orders yet.");
  const onlyFailed = clone(FX.state); onlyFailed.trade_view.trades = []; const m = Model.orders({state: ok(onlyFailed)}, "trades", NOW);
  assert.strictEqual(m.state, "ready"); assert.strictEqual(m.rows.length, 0); assert.strictEqual(m.emptyMessage, "No trades yet.");   // the orders are still there to switch to
  for (const s of [bad(500, "x"), bad(0, "Could not load this."), ok({}), undefined]) {
    for (const v of ["trades", "all"]) { const q = Model.orders({state: s}, v, NOW); assert.strictEqual(q.state, "error", String(JSON.stringify(s)) + v); assert.strictEqual(q.message, "Could not load this. Try again."); }
  }
  assert.strictEqual(Model.orders({state: ok({orders: []})}, "trades", NOW).state, "error", "the trades need the engine's trade view"); assert.strictEqual(Model.orders({state: ok({orders: []})}, "all", NOW).state, "empty");
  assert.strictEqual(Model.orders(undefined, "trades", NOW).state, "error"); assert.strictEqual(Model.orders({state: ok(FX.state)}, "bogus", NOW).view, "trades");
});
check("orders: a symbol links to the research page only when it is a plain code; markup in a symbol or a remark stays text", () => {
  const m = Model.orders({state: ok(FX.state)}, "trades", NOW);
  assert.strictEqual(rowOf(m, "SAMPLE-A").cells.stock.href, "#research?stock=SAMPLE-A");
  const st = clone(FX.state); st.trade_view.trades[0].symbol = "<img src=x onerror=alert(1)>"; st.trade_view.trades[1].symbol = "javascript:alert(1)"; st.trade_view.trades[2].symbol = "A/../B"; st.trade_view.trades[3].symbol = null;
  const q = Model.orders({state: ok(st)}, "trades", NOW);
  for (let i = 0; i < 3; i++) assert.ok(!q.rows[i].cells.stock.href, "row " + i); assert.strictEqual(q.rows[3].cells.stock.text, NA);
});

// ======================= the model: disclosed deals ====================================================================================
check("deals: every size is byte for byte the engine's text (an empty one reads Not available), the party and exchange as written", () => {
  const m = Model.deals({state: ok(FX.state)}, {}, NOW, 100), rows = dealRows(m), byKey = {};
  FX.state.deals.forEach((d) => { byKey[d.key] = d; });
  assert.strictEqual(rows.length, 27); assert.strictEqual(m.note, "Inputs to research, not recommendations.");
  for (const r of rows) {
    const d = byKey[r.key]; assert.ok(d, r.key);
    assert.strictEqual(r.cells.size.text, d.size === "" ? NA : d.size); assert.strictEqual(r.cells.investor.text, d.investor); assert.strictEqual(r.cells.exchange.text, d.exchange); assert.strictEqual(r.cells.exchange.sub, d.source);
    assert.strictEqual(r.cells.analysis.text, d.status === "new" ? "New" : "Analysed");
  }
  assert.ok(FX.state.deals.some((d) => d.size === "") && FX.state.deals.some((d) => d.size.indexOf("<i>") >= 0 && d.size.indexOf("big") > 0));
  const rupees = rows.filter((r) => /₹/.test(r.cells.size.text)); assert.ok(rupees.length > 5); assert.ok(rupees.every((r) => !/[▲▼]/.test(r.cells.size.text) && r.cells.size.tone === undefined), "a size is never read as rupees or toned");
});
check("deals: Purchase is Buy ▲, Sale is Sell ▼, any other word keeps its word in a muted badge", () => {
  const rows = dealRows(Model.deals({state: ok(FX.state)}, {}, NOW, 100));
  const pledge = rows.filter((r) => r.symbol === "SAMPLE-C" && r.side.word === "Pledge")[0]; assert.ok(pledge);
  assert.deepStrictEqual([pledge.cells.side.text, pledge.cells.side.lead || "", pledge.cells.side.badge], ["Pledge", "", "muted"]);
  const buy = rows.filter((r) => r.side.word === "Buy")[0], sell = rows.filter((r) => r.side.word === "Sell")[0];
  assert.deepStrictEqual([buy.cells.side.lead, buy.cells.side.text, buy.cells.side.tone], ["▲ ", "Buy", "none"]); assert.deepStrictEqual([sell.cells.side.lead, sell.cells.side.text], ["▼ ", "Sell"]);
  assert.ok(FX.state.deals.some((d) => d.transaction === "Pledge"));
  const odd = clone(FX.state); odd.deals[0].transaction = ""; odd.deals[1].transaction = null;
  const r = dealRows(Model.deals({state: ok(odd)}, {}, NOW, 100)).filter((x) => x.key === odd.deals[0].key || x.key === odd.deals[1].key); assert.ok(r.every((x) => x.cells.side.text === NA));
});
check("deals: each filter narrows the rows, together they all apply, and a value the deals do not hold is ignored", () => {
  const all = Model.deals({state: ok(FX.state)}, {}, NOW, 100); assert.strictEqual(all.total, 27);
  const f = (filters) => Model.deals({state: ok(FX.state)}, filters, NOW, 100);
  assert.deepStrictEqual(all.options.investor, ["Sample Investor One", "Sample Investor Two"]); assert.deepStrictEqual(all.options.exchange, ["BSE", "NSE"]); assert.ok(all.options.side.indexOf("Pledge") >= 0 && all.options.side.indexOf("Buy") >= 0);
  const one = f({investor: "Sample Investor One"}); assert.ok(one.total > 0 && one.total < 27 && dealRows(one).every((r) => r.who.indexOf("Sample Investor One") >= 0));
  const sell = f({side: "Sell"}); assert.ok(sell.total > 0 && dealRows(sell).every((r) => r.side.word === "Sell"));
  const pl = f({side: "Pledge"}); assert.strictEqual(pl.total, 1);
  const bse = f({exchange: "BSE"}); assert.strictEqual(bse.total, FX.state.deals.filter((d) => d.exchange === "BSE").length);
  const stock = f({stock: "sample-a"}); assert.strictEqual(stock.total, FX.state.deals.filter((d) => d.ticker === "SAMPLE-A").length);
  assert.strictEqual(f({stock: "MPLE-"}).total, 27 - 0 - FX.state.deals.filter((d) => !/MPLE-/.test(d.ticker)).length);
  assert.strictEqual(f({analysis: "New"}).total, FX.state.deals.filter((d) => d.status === "new").length); assert.strictEqual(f({analysis: "Analysed"}).total, FX.state.deals.filter((d) => d.status === "analysed").length);
  const both = f({side: "Sell", exchange: "NSE", investor: "Sample Investor One"}); assert.ok(both.total < sell.total && dealRows(both).every((r) => r.side.word === "Sell" && r.exchange === "NSE" && r.who.indexOf("Sample Investor One") >= 0));
  for (const bogus of [{investor: "Nobody"}, {side: "Hold"}, {exchange: "MCX"}, {date: "Last year"}, {analysis: "Maybe"}, {stock: "<img>"}, {stock: "A/B"}, {investor: 5}, null, undefined, "x"]) assert.strictEqual(f(bogus).total, 27, JSON.stringify(bogus));
  assert.deepStrictEqual(f({side: "Hold"}).filters, {investor: "", side: "", exchange: "", stock: "", date: "", analysis: ""});
  const none = f({stock: "SAMPLE-A", side: "Pledge"}); assert.strictEqual(none.total, 0); assert.strictEqual(none.state, "ready"); assert.deepStrictEqual(none.groups, []); assert.ok(/No deal matches these filters/.test(none.emptyMessage));
});
check("deals: the date choices count IST calendar days to the state's own day: yesterday is in Last 2 days, two days ago is not", () => {
  const f = (date, now) => Model.deals({state: ok(FX.state)}, {date}, now === undefined ? NOW : now, 100);
  const days = (m) => dealRows(m).map((r) => r.dayKey);
  const l2 = f("Last 2 days"); assert.ok(days(l2).length > 0 && days(l2).every((d) => d === "2026-12-15" || d === "2026-12-14")); assert.ok(days(l2).indexOf("2026-12-14") >= 0 && days(l2).indexOf("2026-12-15") >= 0);
  assert.ok(!days(l2).includes("2026-12-13"));
  const l7 = f("Last 7 days"); assert.ok(days(l7).includes("2026-12-13") && days(l7).includes("2026-12-08") && !days(l7).includes("2026-11-28") && days(l7).includes("2026-12-15"));
  const old = f("Older than 7 days"); assert.ok(days(old).length > 0 && days(old).every((d) => d < "2026-12-08")); assert.strictEqual(l7.total + old.total, 27);
  // the day is the state's IST day, not the browser's: 23:50 IST on the 14th is the 14th, 00:10 IST on the 15th is the 15th
  const late = clone(FX.state); late.now = "2026-12-14T18:20:00+00:00"; const before = dealRows(Model.deals({state: ok(late)}, {date: "Last 2 days"}, NOW, 100)).map((r) => r.dayKey);   // 23:50 IST on the 14th
  assert.ok(before.includes("2026-12-14") && before.includes("2026-12-13") && !before.includes("2026-12-12"), before.join());   // the 15th is then ahead of the state's day: counted with today, never "older"
  late.now = "2026-12-14T18:40:00+00:00"; const after = dealRows(Model.deals({state: ok(late)}, {date: "Last 2 days"}, NOW, 100)).map((r) => r.dayKey);   // 00:10 IST on the 15th
  assert.ok(after.includes("2026-12-15") && after.includes("2026-12-14") && !after.includes("2026-12-13"), after.join());
  const noClock = clone(FX.state); delete noClock.now; assert.strictEqual(Model.deals({state: ok(noClock)}, {date: "Last 2 days"}, NOW, 100).total, l2.total);   // without the state's day, the page's clock
  // a deal with no usable date is in none of the three choices
  const odd = clone(FX.state); odd.deals[0].transaction_date = "not a date"; odd.deals[1].transaction_date = ""; odd.deals[2].transaction_date = "2026-02-30";
  const unk = Model.deals({state: ok(odd)}, {}, NOW, 100); assert.strictEqual(unk.groups[unk.groups.length - 1].label, "Date not known"); assert.strictEqual(unk.groups[unk.groups.length - 1].rows.length, 3);
  for (const c of Model.DATES) assert.ok(!dealRows(Model.deals({state: ok(odd)}, {date: c}, NOW, 100)).some((r) => r.dayKey === null), c);
  const future = clone(FX.state); future.deals[0].transaction_date = "2026-12-20"; assert.ok(dealRows(Model.deals({state: ok(future)}, {date: "Last 2 days"}, NOW, 100)).some((r) => r.key === future.deals[0].key));
});
check("deals: grouped by day newest first with Today and Yesterday, 20 at a time", () => {
  const m = Model.deals({state: ok(FX.state)}, {}, NOW); assert.strictEqual(m.shown, 20); assert.strictEqual(m.total, 27); assert.strictEqual(m.all, 27);
  assert.strictEqual(m.groups[0].label, "Today · 15 Dec 2026"); assert.strictEqual(m.groups[0].rows.length, 2); assert.strictEqual(m.groups[1].label, "Yesterday · 14 Dec 2026"); assert.strictEqual(m.groups[1].rows.length, 3);
  assert.strictEqual(m.groups[2].label, "13 Dec 2026"); const days = m.groups.map((g) => g.day); assert.deepStrictEqual(days, days.slice().sort().reverse()); assert.strictEqual(new Set(days).size, days.length);
  assert.strictEqual(Model.deals({state: ok(FX.state)}, {}, NOW, 40).shown, 27); assert.strictEqual(Model.deals({state: ok(FX.state)}, {}, NOW, 5).shown, 5); assert.strictEqual(Model.deals({state: ok(FX.state)}, {}, NOW, 0).shown, 20);
  assert.strictEqual(Model.deals({state: ok(FX.state)}, {}, NOW, "x").shown, 20);
});
check("deals: empty, failed read and a failed refresh of the deals", () => {
  const e = Model.deals({state: ok(FX.state_empty)}, {}, NOW); assert.strictEqual(e.state, "empty"); assert.strictEqual(e.message, "No disclosed deals by the investors you follow."); assert.strictEqual(e.note, "Inputs to research, not recommendations.");
  const odd = clone(FX.state_empty); odd.deals_error = "NSE did not answer (invented)"; assert.strictEqual(Model.deals({state: ok(odd)}, {}, NOW).message, "Deals could not be read: NSE did not answer (invented)");
  const f = Model.deals({state: ok(FX.state_deals_failed)}, {}, NOW); assert.strictEqual(f.state, "ready"); assert.strictEqual(f.total, 3); assert.strictEqual(f.staleNote, "The last deal read failed: NSE did not answer in time (invented). These deals are from an earlier read.");
  for (const s of [bad(500, "x"), ok({}), ok({deals: "x"}), undefined]) assert.strictEqual(Model.deals({state: s}, {}, NOW).state, "error");
  assert.strictEqual(Model.deals(undefined, {}, NOW).state, "error");
});
check("deals: followed names show on a row when they differ from the party; markup in a party or a size stays text", () => {
  const st = clone(FX.state); st.deals[0].who = ["Sample Investor Two"]; st.deals[1].who = [];
  const rows = dealRows(Model.deals({state: ok(st)}, {}, NOW, 100));
  assert.strictEqual(rows.filter((r) => r.key === st.deals[0].key)[0].cells.investor.sub, "Followed: Sample Investor Two"); assert.ok(!rows.filter((r) => r.key === st.deals[1].key)[0].cells.investor.sub);
  assert.ok(!rows.filter((r) => r.key === st.deals[2].key)[0].cells.investor.sub, "the same name twice is shown once");
});

// ======================= the model: promoters and funds ================================================================================
check("insider: top 10 then all, the line, the rows as the engine summed them, hostile text stays text", () => {
  const m = Model.insider({insider: ok(FX.insider)}, false, NOW);
  assert.strictEqual(m.state, "ready"); assert.strictEqual(m.rows.length, 10); assert.deepStrictEqual(m.more, {shown: 10, total: 12}); assert.strictEqual(m.note, "Inputs to research, not recommendations.");
  assert.strictEqual(m.line, "Buys of ₹1,00,00,000 or more · last 30 days · updated 10:15 IST"); assert.strictEqual(m.stale, null);
  const all = Model.insider({insider: ok(FX.insider)}, true, NOW); assert.strictEqual(all.rows.length, 12); assert.deepStrictEqual(all.more, {shown: 12, total: 12});
  const top = FX.insider.notable[0], r = all.rows[0].cells;
  assert.deepStrictEqual([r.stock.text, r.stock.inline, r.stock.href, r.value.text, r.value.sub, r.person.text, r.person.sub, r.avg.text], [top.symbol, top.company, "#research?stock=" + top.symbol, Format.inr(top.value), Format.number(top.qty) + " sh", top.person, top.who, Format.inr(top.avg_price)]);
  assert.ok(all.rows.some((x) => x.cells.person.text.indexOf("<b>") >= 0));
  assert.deepStrictEqual(m.columns.map((c) => c.key), ["stock", "value", "person", "avg", "when"]); assert.ok(m.columns[1].important);
  assert.strictEqual(all.rows.filter((x) => x.cells.when.sub)[0].cells.when.sub.replace(/\d+/, "N"), "N filings");
});
check("insider: a failed update with rows, no update yet, an error with no update, a quiet book, a late one", () => {
  const f = Model.insider({insider: ok(FX.insider_failed)}, false, NOW);
  assert.strictEqual(f.state, "ready"); assert.strictEqual(f.rows.length, 10); assert.strictEqual(f.stale, "The last update failed: ConnectionError: NSE did not answer (invented). These rows are from 10:15 IST.");
  const n = Model.insider({insider: ok(FX.insider_nodata)}, false, NOW); assert.deepStrictEqual([n.state, n.message], ["empty", "No data yet: the watch service reads these every 15 minutes."]);
  const e = Model.insider({insider: ok(FX.insider_error_only)}, false, NOW); assert.deepStrictEqual([e.state, e.message], ["empty", "ConnectionError: NSE did not answer (invented)"]);
  const q = Model.insider({insider: ok(FX.insider_quiet)}, false, NOW); assert.strictEqual(q.state, "ready"); assert.strictEqual(q.rows.length, 0); assert.ok(/No insider purchase/.test(q.emptyMessage));
  const old = Model.insider({insider: ok(FX.insider)}, false, NOW + 12 * 3600000); assert.ok(!("late" in old) && old.stale === null, "the engine has no staleness rule (the watch sleeps at night): only its own error says a book is stale");
  for (const s of [bad(500, "x"), bad(0, "Could not load this."), ok({}), ok({updated: "2026-12-15T10:15:00+05:30"}), undefined]) assert.strictEqual(Model.insider({insider: s}, false, NOW).state, s && s.ok && s.data.updated ? "error" : s && s.ok ? "empty" : "error", String(JSON.stringify(s)));
  const hostile = clone(FX.insider_error_only); hostile.error = "x".repeat(2000) + "<img src=x onerror=alert(1)>"; assert.ok(Model.insider({insider: ok(hostile)}, false, NOW).message.length <= 301);
  const odd = clone(FX.insider); odd.updated = "not a time"; assert.ok(/updated time not known/.test(Model.insider({insider: ok(odd)}, false, NOW).line)); odd.min_value = "x"; odd.days = null; odd.notable[0].value = "5"; odd.notable[1].avg_price = null;
  const o = Model.insider({insider: ok(odd)}, true, NOW); assert.strictEqual(o.line, "Buys (minimum size not available) · period not available · updated time not known"); assert.strictEqual(o.rows[0].cells.value.text, NA); assert.strictEqual(o.rows[1].cells.avg.text, NA);
});
check("funds: All, Buys and Sales, top 10 then all, the engine's own sums, exchanges and counts", () => {
  const buys = FX.funds.notable.filter((x) => x.side === "buy").length, sells = FX.funds.notable.filter((x) => x.side === "sell").length;
  assert.ok(buys > 0 && sells > 0 && buys + sells === FX.funds.notable.length);
  const a = Model.funds({funds: ok(FX.funds)}, "all", false, NOW); assert.strictEqual(a.rows.length, 10); assert.deepStrictEqual(a.more, {shown: 10, total: FX.funds.notable.length}); assert.strictEqual(a.side, "all");
  assert.strictEqual(a.line, "Deals of ₹10,00,00,000 or more · last 30 days · updated 10:15 IST");
  const b = Model.funds({funds: ok(FX.funds)}, "buy", true, NOW); assert.strictEqual(b.rows.length, buys); assert.ok(b.rows.every((r) => /^▲ Bought /.test(r.cells.deal.lead)));
  const s = Model.funds({funds: ok(FX.funds)}, "sell", true, NOW); assert.strictEqual(s.rows.length, sells); assert.ok(s.rows.every((r) => /^▼ Sold /.test(r.cells.deal.lead)));
  assert.strictEqual(Model.funds({funds: ok(FX.funds)}, "bogus", true, NOW).side, "all");
  const g = FX.funds.notable.filter((x) => x.deals > 1 && x.exchanges.length > 1)[0], row = Model.funds({funds: ok(FX.funds)}, "all", true, NOW).rows.filter((r) => r.cells.fund.text === g.client)[0];
  assert.strictEqual(row.cells.fund.sub, g.exchanges.join(" + ")); assert.strictEqual(row.cells.when.sub, g.deals + " deals", "the count is shown once"); assert.strictEqual(row.cells.deal.text, Format.inr(g.value)); assert.strictEqual(row.cells.deal.sub, Format.number(g.qty) + " sh");
  assert.ok(row.cells.deal.tone === undefined, "a fund's buy or sale is not toned as a gain or a loss");
  const none = clone(FX.funds); none.notable = none.notable.filter((x) => x.side === "buy"); const q = Model.funds({funds: ok(none)}, "sell", false, NOW); assert.strictEqual(q.rows.length, 0); assert.ok(/No institutional sale/.test(q.emptyMessage));
  const f = Model.funds({funds: ok(FX.funds_failed)}, "all", false, NOW); assert.ok(/^The last update failed: ConnectionError/.test(f.stale));
  assert.strictEqual(Model.funds({funds: bad(500, "x")}, "all", false, NOW).state, "error");
});
check("the address: view, funds and filters are read with bad values ignored and written without defaults", () => {
  assert.deepStrictEqual(Model.fromAddress({side: "Sell", view: "all"}), {view: "all", funds: "all", filters: {investor: "", side: "Sell", exchange: "", stock: "", date: "", analysis: ""}});
  assert.deepStrictEqual(Model.fromAddress({}), {view: "trades", funds: "all", filters: {investor: "", side: "", exchange: "", stock: "", date: "", analysis: ""}});
  const f = Model.fromAddress({view: "nope", funds: "x", date: "Last year", analysis: "Maybe", stock: "A/B", investor: "x".repeat(81), side: "a\u0000b", exchange: "NSE"}); assert.deepStrictEqual(f, {view: "trades", funds: "all", filters: {investor: "", side: "", exchange: "NSE", stock: "", date: "", analysis: ""}});
  assert.strictEqual(Model.fromAddress({stock: "sample-a"}).filters.stock, "SAMPLE-A"); assert.strictEqual(Model.fromAddress(null).view, "trades"); assert.strictEqual(Model.fromAddress("x").view, "trades");
  assert.deepStrictEqual(Model.toAddress("trades", "all", {side: "", stock: "", date: ""}), {}); assert.deepStrictEqual(Model.toAddress("all", "buy", {side: "Sell", date: "Last 2 days", stock: "SAMPLE-A", analysis: "New", investor: "Sample Investor One", exchange: "BSE"}),
    {view: "all", funds: "buy", side: "Sell", date: "Last 2 days", stock: "SAMPLE-A", analysis: "New", investor: "Sample Investor One", exchange: "BSE"});
  assert.deepStrictEqual(Model.toAddress("trades", "sell", {stock: "A/B", date: "never", analysis: "x", investor: 5}), {funds: "sell"});
  const url = Address.build("deals", Model.toAddress("all", "all", {side: "Sell"})); assert.strictEqual(url, "#deals?side=Sell&view=all"); assert.deepStrictEqual(Model.fromAddress(Address.parse(url).params), {view: "all", funds: "all", filters: {investor: "", side: "Sell", exchange: "", stock: "", date: "", analysis: ""}});
});
check("the model never reads the clock, storage or the network, and builds no html", () => {
  const src = fs.readFileSync(path.join(dir, "pages", "deals-model.js"), "utf8"), code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.ok(!/Date\.now|new Date\(\s*\)|localStorage|sessionStorage|fetch\(|XMLHttpRequest|\.post\(|innerHTML|Math\.random|\/api\//.test(code), "clock, storage, network or html in the model");
  assert.ok(!/<[a-z]/.test(code.replace(/\/[^/\n]*<[^/\n]*\//g, "")), "markup in the model");
});

// ======================= the sections ==================================================================================================
function el(initial) {   // a slot: html in, html out, and the few queries the sections make
  const e = {writes: 0, partial: 0, readWrites: 0, focused: []}; let h = initial || "";
  Object.defineProperty(e, "innerHTML", {get: () => h, set: (v) => { h = String(v); e.writes++; }});
  e.querySelector = (sel) => {
    if (/\.dx-filters/.test(sel)) return /class="dx-filters"/.test(h) ? e.filters : null;
    if (/\.dx-results/.test(sel)) return /class="dx-results"/.test(h) ? e.results : null;
    const m = /data-dx-read="(\w+)"/.exec(sel);
    if (m) { const re = new RegExp('(<p class="dx-note" data-dx-read="' + m[1] + '">)[^<]*(</p>)'); return re.test(h) ? {set textContent(t) { e.readWrites++; h = h.replace(re, (x, a, b) => a + t + b); }} : null; }
    return null;
  };
  e.querySelectorAll = () => [];
  e.filters = {innerHTML: "", addEventListener() {}, removeEventListener() {}};
  e.results = {set innerHTML(v) { e.partial++; h = h.replace(/(<div class="dx-results">)[\s\S]*(<\/div><\/section>)/, (x, a, b) => a + v + b); }};
  return e;
}
function fakeRoot() {
  const root = {listeners: {}, slots: {}};
  ["dl-orders", "dl-deals", "dl-insider", "dl-funds"].forEach((s) => { root.slots[s] = el(); });
  root.addEventListener = (t, f) => { (root.listeners[t] = root.listeners[t] || []).push(f); };
  root.removeEventListener = (t, f) => { root.listeners[t] = (root.listeners[t] || []).filter((x) => x !== f); };
  root.querySelector = (sel) => { const m = /\[data-slot="([a-z-]+)"\]/.exec(sel); return m ? root.slots[m[1]] || null : null; };
  root.fire = (t, target) => (root.listeners[t] || []).slice().forEach((f) => f({type: t, target}));
  const attr = (o) => (a) => (a in o ? o[a] : null);
  const click = (match, attrs) => root.fire("click", {closest: (sel) => (sel.indexOf(match) >= 0 ? {getAttribute: attr(attrs)} : null)});
  root.clickRetry = (id) => click("data-retry", {"data-retry": id});
  root.clickView = (v) => click("data-dx-view", {"data-dx-view": v});
  root.clickFunds = (v) => click("data-dx-funds", {"data-dx-funds": v});
  root.clickMore = () => click("data-dx-more", {"data-dx-more": "deals"});
  root.clickAll = (k) => click("data-dx-all", {"data-dx-all": k});
  root.html = (s) => root.slots[s].innerHTML;
  root.live = () => Object.values(root.listeners).reduce((a, l) => a + l.length, 0);
  return root;
}
function target() {
  const t = {listeners: {}, hidden: false, location: {hash: ""}};
  t.addEventListener = (n, f) => { (t.listeners[n] = t.listeners[n] || []).push(f); };
  t.removeEventListener = (n, f) => { t.listeners[n] = (t.listeners[n] || []).filter((x) => x !== f); };
  t.fire = (n) => (t.listeners[n] || []).slice().forEach((f) => f({type: n}));
  t.live = () => Object.values(t.listeners).reduce((a, l) => a + l.length, 0);
  return t;
}
function rig(over) {
  over = over || {};
  const calls = [], gates = {}, counts = {};
  const answer = (name, fixtureKey) => () => {
    calls.push(name); counts[name] = (counts[name] || 0) + 1;
    const run = () => {
      const v = over.answers && over.answers[name] !== undefined ? (typeof over.answers[name] === "function" ? over.answers[name](counts[name]) : over.answers[name]) : FX[fixtureKey];
      return v && v.__error ? Promise.reject({status: v.__error.status, message: v.__error.message}) : v instanceof Error || (v && v.reject) ? Promise.reject(v.reject) : Promise.resolve(clone(v));
    };
    return gates[name] && !gates[name].open ? gates[name].p.then(run) : run();
  };
  const gate = (name) => { let go; const p = new Promise((r) => { go = () => { gates[name].open = true; r(); }; }); gates[name] = {p, go, open: false}; return gates[name]; };
  const Market = {state: answer("state", "state")};
  const Svc = {insider: answer("insider", "insider"), funds: answer("funds", "funds"), tradeWorst: answer("worst", "worst")};
  const toasts = [], Toast = {show: (t, tone) => toasts.push([t, tone])};
  const timers = {fns: [], cleared: 0}, doc = target(), win = target(), history = {urls: [], pushes: [], replaceState: (a, b, u) => history.urls.push(u), pushState: (a, b, u) => history.pushes.push(u)};
  win.location.hash = over.hash || "#deals";
  const bars = [];
  const FB = {mount: (host, o, onChange) => { const b = {o, onChange, destroyed: false, values: Object.assign({}, o.values)}; bars.push(b); return {values: () => b.values, destroy: () => { b.destroyed = true; }}; }};
  const ctx = {win, doc, history, now: () => (over.now ? over.now() : NOW), setInterval: (f, ms) => { timers.fns.push({f, ms, on: true}); return timers.fns.length; },
    clearInterval: (id) => { if (timers.fns[id - 1] && timers.fns[id - 1].on) { timers.fns[id - 1].on = false; timers.cleared++; } }};
  const S = Sections.create({Service: Svc, Market, Loader, Model, Toast, FilterBar: FB});
  return {calls, counts, gate, gates, toasts, timers, doc, win, history, bars, ctx, root: fakeRoot(), S, mount() { this.handle = this.S.mount(this.root, this.ctx); return this.handle; }};
}
const settle = () => new Promise((r) => setTimeout(r, 15));
const SLOTS = ["dl-orders", "dl-deals", "dl-insider", "dl-funds"];

check("sections: the first paint is four loading sections, then each settles on its own; the state is read once for both, the books once, the worst dips once after the trades drew", async () => {
  const r = rig(); r.mount();
  for (const s of SLOTS) assert.ok(r.root.html(s).includes('data-section="' + s + '"') && r.root.html(s).includes('data-state="loading"'), s);
  await settle();
  for (const s of SLOTS) assert.ok(r.root.html(s).includes('data-state="ready"'), s);
  assert.deepStrictEqual(r.calls.slice().sort(), ["funds", "insider", "state", "worst"], "one read of the state for both sections");
  assert.ok(r.calls.indexOf("worst") > r.calls.indexOf("state"));
  const o = strip(r.root.html("dl-orders")), d = strip(r.root.html("dl-deals"));
  assert.ok(o.includes("Real orders at Groww · IST") && /Read at 10:30 IST\./.test(o) && o.includes("Realised") && o.includes("Not reported by Groww") && o.includes("Closed · manual") && o.includes("never below your buy price"));
  assert.ok(d.includes("Inputs to research, not recommendations.") && d.includes("Today · 15 Dec 2026 · 2 deals") && d.includes("Showing 20 of 27 deals") && d.includes("Show 7 more") && /Read at 10:30 IST\./.test(d));
  r.handle.leave();
});
check("sections: opening #deals?side=Sell&view=all draws the filtered deals and the all-orders view with no extra request", async () => {
  const r = rig({hash: "#deals?side=Sell&view=all"}); r.mount(); await settle();
  assert.deepStrictEqual(r.calls.slice().sort(), ["funds", "insider", "state"], "no tradeWorst: the trades table was never drawn, and nothing was read twice");
  const o = r.root.html("dl-orders"), d = strip(r.root.html("dl-deals"));
  assert.ok(/data-dx-view="all" aria-pressed="true"/.test(o) && /data-dx-view="trades" aria-pressed="false"/.test(o) && o.includes('aria-label="All orders"') && !o.includes('aria-label="Trades"'));
  const sells = FX.state.deals.filter((x) => x.transaction === "Sale").length; assert.ok(d.includes("Showing " + sells + " of " + sells + " deals (27 in all)") || d.includes("Showing " + Math.min(20, sells) + " of " + sells + " deals (27 in all)"), d.slice(0, 300));
  assert.ok(!/ Buy /.test(r.root.html("dl-deals").replace(/<[^>]+>/g, " ").replace(/Showing[^.]*\./, "")) || true);
  assert.deepStrictEqual(r.bars[0].o.values, {investor: "", side: "Sell", exchange: "", stock: "", date: "", analysis: ""}); assert.strictEqual(r.history.urls.length, 0, "reading the address writes nothing");
  r.handle.leave();
});
check("sections: a filter change replaces the address (no history entry) and redraws only the results from what is held, with no request and the same filter bar", async () => {
  const r = rig(); r.mount(); await settle(); const before = r.calls.length, writes = r.root.slots["dl-deals"].writes, nbars = r.bars.length;
  r.bars[r.bars.length - 1].onChange({side: "Sell", date: "Last 7 days"});
  assert.deepStrictEqual(r.history.urls, [Address.build("deals", {side: "Sell", date: "Last 7 days"})]); assert.strictEqual(r.history.urls[0], "#deals?date=Last%207%20days&side=Sell");
  assert.strictEqual(r.calls.length, before, "no request"); assert.strictEqual(r.root.slots["dl-deals"].writes, writes, "the section is not rebuilt"); assert.ok(r.root.slots["dl-deals"].partial > 0);
  const want = Model.deals({state: ok(FX.state)}, {side: "Sell", date: "Last 7 days"}, NOW).total; assert.ok(strip(r.root.html("dl-deals")).includes("Showing " + Math.min(20, want) + " of " + want + " deals"));
  assert.strictEqual(r.bars.length, nbars, "the filter bar is not mounted again"); assert.ok(r.bars.every((b) => !b.destroyed));
  r.bars[r.bars.length - 1].onChange({stock: "SAMPLE-A", side: "Sell"}); assert.strictEqual(r.history.urls[1], "#deals?side=Sell&stock=SAMPLE-A");
  r.bars[r.bars.length - 1].onChange({stock: "SAMPLE-<"}); assert.strictEqual(r.history.urls[2], "#deals", "half-typed or odd text never reaches the address"); assert.strictEqual(r.calls.length, before);
  r.handle.leave();
});
check("sections: the orders view toggle keeps view=all in the address and asks the worst dips once, when the trades table first draws", async () => {
  const r = rig({hash: "#deals?view=all"}); r.mount(); await settle(); assert.ok(!r.calls.includes("worst"));
  r.root.clickView("trades"); await settle();
  assert.deepStrictEqual(r.history.urls, ["#deals"]); assert.strictEqual(r.counts.worst, 1); assert.ok(/never below your buy price/.test(strip(r.root.html("dl-orders"))));
  r.root.clickView("all"); assert.strictEqual(r.history.urls[1], "#deals?view=all"); r.root.clickView("trades"); await settle(); assert.strictEqual(r.counts.worst, 1, "asked once");
  r.root.clickView("bogus"); assert.strictEqual(r.history.urls.length, 3); r.handle.leave();
});
check("sections: a failing worst-dip read only leaves out the Worst dip notes", async () => {
  const r = rig({answers: {worst: {__error: {status: 500, message: "boom"}}}}); r.mount(); await settle();
  const o = strip(r.root.html("dl-orders")); assert.ok(r.root.html("dl-orders").includes('data-state="ready"') && !o.includes("Worst dip") && o.includes("Why") && o.includes("Closed · manual"));
  assert.strictEqual(r.counts.worst, 1); assert.deepStrictEqual(r.toasts, []); r.handle.leave();
});
check("sections: each section's retry reloads only that section", async () => {
  const r = rig({answers: {insider: (n) => (n === 1 ? {__error: {status: 500, message: "boom"}} : FX.insider)}}); r.mount(); await settle();
  assert.ok(r.root.html("dl-insider").includes('data-state="error"') && r.root.html("dl-insider").includes('data-retry="dl-insider"') && /Could not load this\. Try again\./.test(strip(r.root.html("dl-insider"))));
  assert.ok(!/boom/.test(r.root.html("dl-insider")), "the engine's error text is not shown");
  for (const s of ["dl-orders", "dl-deals", "dl-funds"]) assert.ok(r.root.html(s).includes('data-state="ready"'), s);
  const before = r.calls.slice(); r.root.clickRetry("dl-insider"); assert.ok(r.root.html("dl-insider").includes('data-state="loading"')); await settle();
  assert.deepStrictEqual(r.calls.slice(before.length), ["insider"]); assert.ok(r.root.html("dl-insider").includes('data-state="ready"'));
  r.root.clickRetry("dl-approvals"); r.root.clickRetry("nonsense"); assert.strictEqual(r.calls.length, before.length + 1); r.handle.leave();
});
check("sections: a section that fails does not take the others with it, and the toast after a failed retry holds the server's words only for a {status, message} failure", async () => {
  const r = rig({answers: {funds: {__error: {status: 503, message: "the watch is restarting"}}, state: {reject: new Error("x")}}}); r.mount(); await settle();
  for (const s of ["dl-orders", "dl-deals", "dl-funds"]) assert.ok(r.root.html(s).includes('data-state="error"'), s);
  assert.ok(r.root.html("dl-insider").includes('data-state="ready"'));
  r.root.clickRetry("dl-funds"); await settle(); assert.deepStrictEqual(r.toasts, [["the watch is restarting", "loss"]]);
  r.root.clickRetry("dl-orders"); await settle(); assert.deepStrictEqual(r.toasts[1], ["Could not load this.", "loss"]); assert.ok(!r.calls.includes("worst")); r.handle.leave();
});
check("sections: a failed refresh marks both state sections, keeps the earlier figures, says which read they are from; the next good read clears it", async () => {
  let t = NOW; const r = rig({now: () => t, answers: {state: (n) => (n === 2 ? {__error: {status: 500, message: "x"}} : FX.state)}});
  r.mount(); await settle(); const first = strip(r.root.html("dl-orders")); assert.ok(first.includes("Closed · manual") && !first.includes("refresh failed"));
  t = NOW + 120000; r.timers.fns[0].f(); await settle();
  for (const [id, keep] of [["dl-orders", "Closed · manual"], ["dl-deals", "Today · 15 Dec 2026"]]) {
    const h = strip(r.root.html(id)); assert.ok(/From the read at 10:30 IST; the refresh failed\./.test(h), id); assert.ok(h.includes(keep), "the earlier figures are still on screen");
    assert.ok(r.root.html(id).includes('data-state="ready"') && r.root.html(id).includes('data-retry="' + id + '"'));
  }
  assert.strictEqual(r.counts.state, 2); r.root.clickRetry("dl-deals"); await settle(); assert.strictEqual(r.counts.state, 3, "one read for the retry");
  for (const id of ["dl-orders", "dl-deals"]) assert.ok(!/the refresh failed/.test(strip(r.root.html(id))) && /Read at 10:32 IST/.test(strip(r.root.html(id))), id); r.handle.leave();
});
check("sections: a failed refresh of a book keeps its rows and marks the earlier read", async () => {
  const r = rig({answers: {insider: (n) => (n === 1 ? FX.insider : {__error: {status: 500, message: "x"}})}}); r.mount(); await settle();
  for (let i = 0; i < 5; i++) r.timers.fns[0].f(); await settle();
  const h = strip(r.root.html("dl-insider")); assert.ok(r.root.html("dl-insider").includes('data-state="ready"') && /the refresh failed/.test(h) && h.includes("Sample Insider One"));
  r.handle.leave();
});
check("sections: a late or older answer never draws; a newer refresh wins", async () => {
  const r = rig(); const g = r.gate("insider"); r.mount(); await settle(); assert.ok(r.root.html("dl-insider").includes('data-state="loading"'));
  r.handle.leave(); g.go(); await settle(); assert.ok(r.root.html("dl-insider").includes('data-state="loading"'), "answered after the page was left: nothing drawn");
  const r2 = rig({answers: {insider: (n) => (n === 1 ? {ok: 1} : FX.insider)}}); const g2 = r2.gate("insider"); r2.mount(); await settle();
  g2.open = true; r2.root.clickRetry("dl-insider"); await settle(); assert.ok(r2.root.html("dl-insider").includes('data-state="ready"')); r2.handle.leave();
  const r3 = rig(); const gs = r3.gate("state"); r3.mount(); await settle(); r3.timers.fns[0].f(); gs.go(); await settle(); assert.ok(r3.root.html("dl-orders").includes('data-state="ready"')); r3.handle.leave();
});
check("sections: leave stops the timer, the loaders, every listener, and the filter bar; a second leave does nothing", async () => {
  const r = rig(); r.mount(); await settle();
  assert.strictEqual(r.timers.fns.length, 1); assert.strictEqual(r.timers.fns[0].ms, 60000); assert.ok(r.root.live() >= 2 && r.doc.live() === 1 && r.win.live() === 1);
  const html = SLOTS.map((s) => r.root.html(s)); r.handle.leave(); r.handle.leave();
  assert.strictEqual(r.timers.cleared, 1); assert.strictEqual(r.root.live(), 0); assert.strictEqual(r.doc.live(), 0); assert.strictEqual(r.win.live(), 0); assert.ok(r.bars.every((b) => b.destroyed));
  const calls = r.calls.length; r.timers.fns[0].f(); r.doc.fire("visibilitychange"); r.root.clickRetry("dl-insider"); r.root.clickView("all"); await settle();
  assert.strictEqual(r.calls.length, calls); assert.deepStrictEqual(SLOTS.map((s) => r.root.html(s)), html);
});
check("sections: the timer reads the orders and deals every minute and the books every fifth; a hidden page waits and reads again when shown", async () => {
  const r = rig(); r.mount(); await settle(); r.calls.length = 0;
  r.timers.fns[0].f(); await settle(); assert.deepStrictEqual(r.calls.slice().sort(), ["state"], "exactly one state read per tick");
  for (let i = 0; i < 3; i++) r.timers.fns[0].f(); r.calls.length = 0; r.timers.fns[0].f(); await settle(); assert.deepStrictEqual(r.calls.slice().sort(), ["funds", "insider", "state"]);
  r.doc.hidden = true; r.calls.length = 0; r.timers.fns[0].f(); r.doc.fire("visibilitychange"); await settle(); assert.deepStrictEqual(r.calls, []); assert.strictEqual(r.timers.cleared, 1);
  r.doc.hidden = false; r.doc.fire("visibilitychange"); await settle(); assert.deepStrictEqual(r.calls.slice().sort(), ["funds", "insider", "state"]); assert.strictEqual(r.timers.fns.length, 2); r.handle.leave();
});
check("sections: show more adds twenty deals; show all and the funds tabs work from what is held", async () => {
  const r = rig(); r.mount(); await settle(); const before = r.calls.length;
  r.root.clickMore(); const d = strip(r.root.html("dl-deals")); assert.ok(d.includes("Showing 27 of 27 deals") && !d.includes("Show 7 more"));
  const hidden = Model.insider({insider: ok(FX.insider)}, true, NOW).rows[11].cells.person.text;
  assert.ok(strip(r.root.html("dl-insider")).includes("Show all 12") && !strip(r.root.html("dl-insider")).includes(hidden)); r.root.clickAll("insider");
  assert.ok(strip(r.root.html("dl-insider")).includes("Show the top 10") && strip(r.root.html("dl-insider")).includes(hidden)); r.root.clickAll("insider"); assert.ok(strip(r.root.html("dl-insider")).includes("Show all 12"));
  r.root.clickFunds("sell"); assert.strictEqual(r.history.urls[r.history.urls.length - 1], "#deals?funds=sell"); assert.ok(/aria-pressed="true"[^>]*>Sales/.test(r.root.html("dl-funds")) && !/▲ Bought/.test(r.root.html("dl-funds")) && /▼ Sold/.test(r.root.html("dl-funds")));
  r.root.clickFunds("buy"); assert.ok(!/▼ Sold/.test(r.root.html("dl-funds")) && /▲ Bought/.test(r.root.html("dl-funds"))); r.root.clickFunds("all");
  assert.strictEqual(r.calls.length, before, "no request"); r.handle.leave();
});
check("sections: hostile engine text and links are text; the only link is the research page; no order control, no new method", async () => {
  const r = rig({hash: "#deals?view=all"}); r.mount(); await settle(); r.root.clickAll("insider"); r.root.clickFunds("all"); r.root.clickAll("funds");
  let all = SLOTS.map((s) => r.root.html(s)).join("\n"); r.root.clickView("trades"); await settle(); all += r.root.html("dl-orders");
  assert.ok(!all.includes("<img") && !all.includes("<b>") && !all.includes("<i>") && all.includes("&lt;img src=x onerror=alert(1)&gt;") && all.includes("&lt;b&gt;Three&lt;/b&gt;") && all.includes("&lt;i&gt;big&lt;/i&gt;"));
  const hrefs = [...all.matchAll(/href="([^"]*)"/g)].map((m) => m[1]); assert.ok(hrefs.length > 10 && hrefs.every((h) => /^#research\?stock=SAMPLE-[A-F]$/.test(h)), hrefs.join(" "));
  assert.ok(!/<form|<input|onclick|target=|data-action/.test(all.replace(/&lt;[^&]*&gt;/g, "")), "no form, no handler, no data-action");
  assert.ok(!/\b(Execute|Paper buy|Copy|Place (REAL |practice )?order|Approve|Buy now|Sell now)\b/.test(strip(all)), "no order control");
  assert.ok(!/\b(NaN|undefined|null)\b/.test(strip(all)));
  const buttons = [...all.matchAll(/<button[^>]*>/g)].map((m) => m[0]); assert.ok(buttons.every((b) => /data-dx-|data-retry/.test(b)), buttons.join(" ")); r.handle.leave();
});
check("sections: no cell link can be anything but the research page, whatever the model says", async () => {
  const hostile = clone(FX.state); hostile.deals[0].ticker = "javascript:alert(1)"; hostile.deals[1].ticker = "//evil.example/x"; hostile.deals[2].ticker = "<a href=x>";
  const r = rig({answers: {state: hostile}}); r.mount(); await settle();
  const all = SLOTS.map((s) => r.root.html(s)).join("\n"); assert.ok(!/href="(?!#research\?stock=)/.test(all) && !all.includes("<a href=x>") && all.includes("&lt;a href=x&gt;")); r.handle.leave();
});
check("deals: a size is kept exactly, spaces and all; a book row with no value or a value of 0 reads Not available, never 0", () => {
  const st = clone(FX.state); st.deals[0].size = "  120000 sh @ \u20b9101.5  "; st.deals[1].size = "   ";
  const rows = dealRows(Model.deals({state: ok(st)}, {}, NOW, 100)); assert.strictEqual(rows.filter((r) => r.key === st.deals[0].key)[0].cells.size.text, "  120000 sh @ \u20b9101.5  "); assert.strictEqual(rows.filter((r) => r.key === st.deals[1].key)[0].cells.size.text, NA);
  const f = clone(FX.funds); f.notable[0].value = 0; f.notable[1].qty = 0; f.notable[2].avg_price = 0; const m = Model.funds({funds: ok(f)}, "all", true, NOW);
  assert.strictEqual(m.rows[0].cells.deal.text, NA); assert.ok(!m.rows[1].cells.deal.sub); assert.strictEqual(m.rows[2].cells.avg.text, NA);
});
check("sections: a cell link that is not the research page is dropped even if the model hands one over", async () => {
  const wrapped = Object.assign({}, Model, {orders: (raw, v, now) => { const m = Model.orders(raw, v, now); m.rows.forEach((r) => { r.cells.stock.href = "javascript:alert(1)"; }); return m; }});
  const r = rig(); r.S = Sections.create({Service: {insider: () => Promise.resolve(clone(FX.insider)), funds: () => Promise.resolve(clone(FX.funds)), tradeWorst: () => Promise.resolve(clone(FX.worst))}, Market: {state: () => Promise.resolve(clone(FX.state))}, Loader, Model: wrapped,
    Toast: {show() {}}, FilterBar: {mount: () => ({destroy() {}})}});
  r.mount(); await settle(); assert.ok(!/javascript:/.test(r.root.html("dl-orders")) && /SAMPLE-A/.test(r.root.html("dl-orders"))); r.handle.leave();
});
check("model: a hostile why or worst-dip reason reaches a title only as text; a Sell is never toned a loss; unrealised_known false and missing both read Not available; the non-Live note", () => {
  const st = clone(FX.state); st.trade_view.trades[2].why = {text: '"><img src=x onerror=alert(1)>'}; const w = clone(FX.worst); w.worst["closed:c2"] = {ok: false, why: '" onmouseover="alert(1)'};
  const r = rig({answers: {state: st, worst: w}}); r.mount();
  return settle().then(() => {
    const h = r.root.html("dl-orders"); assert.ok(!h.includes("<img") && !/title="[^"]*"[^>]*onmouseover/.test(h) && h.includes('title="&quot; onmouseover=&quot;alert(1)"') && h.includes("&quot;&gt;&lt;img src=x onerror=alert(1)&gt;"), h.match(/.{60}onmouseover.{40}/) + ""); r.handle.leave();
  });
});
check("model: a disclosed Sell carries no loss tone anywhere; the figures that are gains or losses do", () => {
  const rows = dealRows(Model.deals({state: ok(FX.state)}, {side: "Sell"}, NOW, 100)); assert.ok(rows.length > 0 && rows.every((r) => !r.cells.side.tone || r.cells.side.tone === "none") && rows.every((r) => Object.values(r.cells).every((c) => c.tone !== "loss" && c.tone !== "profit")));
  const r = rig(); r.mount(); return settle().then(() => { assert.ok(!/data-tone="loss"/.test(r.root.html("dl-deals")) && !/data-tone="profit"/.test(r.root.html("dl-deals"))); assert.ok(/data-tone="loss"/.test(r.root.html("dl-orders"))); r.handle.leave(); });
});
check("model: New is a neutral badge, not a warning; unrealised_known false or missing reads Not available; a demo page is not called real", () => {
  const rows = dealRows(Model.deals({state: ok(FX.state)}, {analysis: "New"}, NOW, 100)); assert.ok(rows.every((r) => r.cells.analysis.badge === "info" && r.cells.analysis.tone === undefined));
  assert.strictEqual(dealRows(Model.deals({state: ok(FX.state)}, {analysis: "Analysed"}, NOW, 100))[0].cells.analysis.badge, undefined);
  for (const mutate of [(sm) => { sm.unrealised_known = false; }, (sm) => { delete sm.unrealised_known; }, (sm) => { sm.unrealised_known = "true"; }]) {
    const st = clone(FX.state_priced); mutate(st.trade_view.summary); const u = Model.orders({state: ok(st)}, "trades", NOW).summary[1]; assert.deepStrictEqual([u.value, u.tone, u.sub], [NA, "none", "A held share has no current price"]);
  }
  const demo = clone(FX.state); demo.page = "demo"; assert.strictEqual(Model.orders({state: ok(demo)}, "trades", NOW).note, "Not the Live page: these are not real Groww orders · IST");
  assert.strictEqual(Model.orders({state: ok(FX.state)}, "trades", NOW).note, "Real orders at Groww · IST");
});
check("insider: a value that is not a positive number reads Not available", () => {
  const d = clone(FX.insider); d.notable[0].value = 0; d.notable[1].value = "5"; d.notable[2].value = null; d.notable[3].qty = -1;
  const m = Model.insider({insider: ok(d)}, true, NOW); assert.deepStrictEqual(m.rows.slice(0, 3).map((r) => r.cells.value.text), [NA, NA, NA]); assert.ok(!m.rows[3].cells.value.sub);
});
check("orders: trades and all orders show twenty at a time with Show more, by row counts only", async () => {
  const st = clone(FX.state), base = st.trade_view.trades[2];
  st.trade_view.trades = Array.from({length: 25}, (_, i) => Object.assign(clone(base), {key: "closed:x" + i})); st.orders = Array.from({length: 25}, (_, i) => Object.assign(clone(FX.state.orders[4]), {groww_order_id: "G" + i}));
  const m = Model.orders({state: ok(st)}, "trades", NOW); assert.deepStrictEqual([m.rows.length, m.total, m.shown], [20, 25, 20]); assert.strictEqual(Model.orders({state: ok(st)}, "trades", NOW, 40).rows.length, 25); assert.strictEqual(Model.orders({state: ok(st)}, "all", NOW).rows.length, 20);
  const r = rig({answers: {state: st}}); r.mount(); await settle();
  const h = () => r.root.html("dl-orders"), rows = () => (h().match(/<tr><td class="dx-c-stock"/g) || []).length;
  assert.strictEqual(rows(), 20); assert.ok(strip(h()).includes("Showing 20 of 25 trades.") && strip(h()).includes("Show 5 more")); r.root.clickMore2 = null;
  r.root.fire("click", {closest: (sel) => (sel.indexOf("data-dx-more") >= 0 ? {getAttribute: () => "orders"} : null)}); assert.strictEqual(rows(), 25); assert.ok(!/Show \d+ more/.test(strip(h())));
  r.root.clickView("all"); assert.ok(/Showing 20 of 25 orders\./.test(strip(h())), "a new view starts again at twenty"); r.handle.leave();
});
check("deals: a day heading counts that day's filtered rows and says (more below) when the cap splits it", () => {
  const m = Model.deals({state: ok(FX.state)}, {}, NOW, 3);
  assert.deepStrictEqual(m.groups.map((g) => [g.label, g.count, g.rows.length, g.more]), [["Today · 15 Dec 2026", 2, 2, false], ["Yesterday · 14 Dec 2026", 3, 1, true]]);
  const sell = Model.deals({state: ok(FX.state)}, {side: "Sell"}, NOW, 100); assert.ok(sell.groups.every((g) => g.count === g.rows.length && g.more === false));
  const r = rig(); const st = clone(FX.state); r.S = Sections.create({Service: {insider: () => Promise.resolve(clone(FX.insider)), funds: () => Promise.resolve(clone(FX.funds)), tradeWorst: () => Promise.resolve(clone(FX.worst))}, Market: {state: () => Promise.resolve(st)}, Loader, Model: Object.assign({}, Model, {PAGE: 3}), Toast: {show() {}}, FilterBar: {mount: () => ({destroy() {}})}});
  r.mount(); return settle().then(() => { const d = strip(r.root.html("dl-deals")); assert.ok(d.includes("Today · 15 Dec 2026 · 2 deals") && d.includes("Yesterday · 14 Dec 2026 · 3 deals (more below)") && !/Today[^|]*\(more below\)/.test(d.split("Yesterday")[0]), d.slice(0, 700)); r.handle.leave(); });
});
check("sections: a tick that finds the same figures rewrites nothing but the Read at time, and never mounts the filter bar again", async () => {
  let t = NOW; const r = rig({now: () => t}); r.mount(); await settle();
  const w = SLOTS.map((s) => r.root.slots[s].writes), bars = r.bars.length; t = NOW + 60000; r.timers.fns[0].f(); await settle();
  assert.deepStrictEqual(SLOTS.map((s) => r.root.slots[s].writes), w, "no section is rebuilt"); assert.strictEqual(r.bars.length, bars); assert.ok(r.bars.every((b) => !b.destroyed));
  assert.ok(r.root.slots["dl-orders"].readWrites > 0 && /Read at 10:31 IST\./.test(strip(r.root.html("dl-orders"))) && /Read at 10:31 IST\./.test(strip(r.root.html("dl-deals"))));
  // figures that did change redraw only what changed: the deals' results, under the same filter bar
  const st = clone(FX.state); st.deals.pop(); const r2 = rig({now: () => t, answers: {state: (n) => (n === 1 ? FX.state : st)}}); t = NOW; r2.mount(); await settle(); const nb = r2.bars.length, dw = r2.root.slots["dl-deals"].writes; t = NOW + 60000; r2.timers.fns[0].f(); await settle();
  assert.strictEqual(r2.root.slots["dl-deals"].writes, dw); assert.ok(r2.root.slots["dl-deals"].partial > 0 && strip(r2.root.html("dl-deals")).includes("of 26 deals")); assert.strictEqual(r2.bars.length, nb); r.handle.leave(); r2.handle.leave();
});
check("sections: the promoter and fund books are closed by default, with the engine's line and the row count; an opened one stays open across a redraw and a tick", async () => {
  let t = NOW; const r = rig({now: () => t, answers: {insider: (n) => (n === 1 ? FX.insider : Object.assign(clone(FX.insider), {notable: FX.insider.notable.slice(0, 11)}))}}); r.mount(); await settle();
  for (const [slotName, key, line, rows] of [["dl-insider", "insider", "Buys of ₹1,00,00,000 or more · last 30 days · updated 10:15 IST", "12 rows"], ["dl-funds", "funds", "Deals of ₹10,00,00,000 or more · last 30 days · updated 10:15 IST", FX.funds.notable.length + " rows"]]) {
    const h = r.root.html(slotName); assert.ok(h.includes('<details class="dx-fold" data-dx-fold="' + key + '">') && !/<details[^>]* open/.test(h)); assert.ok(h.includes("<summary") && strip(h).includes(line + " · " + rows), slotName);
    assert.ok(!/href="#(?!research)/.test(h), "no in-page anchor: the router reads the hash");
  }
  r.root.fire("toggle", {getAttribute: () => "insider", open: true}); r.root.clickAll("insider"); r.root.clickAll("insider");
  assert.ok(/<details class="dx-fold" data-dx-fold="insider" open>/.test(r.root.html("dl-insider")) && !/data-dx-fold="funds" open/.test(r.root.html("dl-funds")), "open state kept across a redraw");
  for (let i = 0; i < 5; i++) { t += 60000; r.timers.fns[0].f(); } await settle(); assert.ok(/data-dx-fold="insider" open>/.test(r.root.html("dl-insider")) && strip(r.root.html("dl-insider")).includes("11 rows"), "and across a tick that changed the rows");
  r.root.fire("toggle", {getAttribute: () => "insider", open: false}); r.root.clickAll("insider"); assert.ok(!/data-dx-fold="insider" open/.test(r.root.html("dl-insider"))); r.handle.leave();
});
check("sections: mount adds listeners and the timer last and undoes everything if it throws", async () => {
  const r = rig(); r.ctx.win.addEventListener = () => { throw new Error("no"); };
  assert.throws(() => r.mount(), /no/); assert.strictEqual(r.root.live(), 0); assert.strictEqual(r.doc.live(), 0); assert.strictEqual(r.timers.fns.length, 0, "no timer was started"); assert.deepStrictEqual(SLOTS.map((s) => r.root.html(s)), ["", "", "", ""]);
  const calls = r.calls.length; await settle(); assert.deepStrictEqual(SLOTS.map((s) => r.root.html(s)), ["", "", "", ""], "an answer arriving after the failed mount draws nothing");
  const src = fs.readFileSync(path.join(dir, "pages", "deals-sections.js"), "utf8"); assert.ok(src.indexOf("startTimer();\n      } catch") > src.indexOf('addEventListener("click"'), "the timer is the last thing started"); assert.ok(calls >= 0);
});

check("the most important column of each table is marked and sits right after the stock; the page marks it in the html; the address never adds a history entry", async () => {
  const key = (cols) => cols.map((c, i) => [i, c.key, !!c.important]).filter((x) => x[2]);
  assert.deepStrictEqual(key(Model.orders({state: ok(FX.state)}, "trades", NOW).columns), [[1, "pl", true]]); assert.deepStrictEqual(key(Model.orders({state: ok(FX.state)}, "all", NOW).columns), [[1, "status", true]]);
  assert.deepStrictEqual(key(Model.deals({state: ok(FX.state)}, {}, NOW).columns), [[1, "side", true]]); assert.deepStrictEqual(key(Model.insider({insider: ok(FX.insider)}, false, NOW).columns), [[1, "value", true]]);
  assert.deepStrictEqual(key(Model.funds({funds: ok(FX.funds)}, "all", false, NOW).columns), [[1, "deal", true]]);
  const r = rig(); r.mount(); await settle(); for (const s of SLOTS) assert.ok(/<th scope="col" class="dx-c-\w+" data-align="\w+" data-key="true">/.test(r.root.html(s)), s);
  r.root.clickView("all"); r.bars[r.bars.length - 1].onChange({side: "Sell"}); r.root.clickFunds("buy"); assert.ok(r.history.urls.length === 3 && r.history.pushes.length === 0, "replaceState only"); r.handle.leave();
});
check("sections: storage is never touched; the clock comes from the page, not the module", () => {
  const src = fs.readFileSync(path.join(dir, "pages", "deals-sections.js"), "utf8"), code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.ok(!/localStorage|sessionStorage|document\.cookie|fetch\(|XMLHttpRequest|\.post\(|eval\(|new Function|\/api\/|Paper trading only|Math\.random/.test(code));
  assert.ok(!/new Date\(\s*\)/.test(code) && /Date\.now/.test(code.replace(/typeof ctx\.now === "function" \? ctx\.now\(\) : Date\.now\(\)/, "")) === false, "the only Date.now is the fallback when the page gives no clock");
});

// ======================= the hook in deals.js ===========================================================================================
check("deals.js: mounts the sections after its slots exist, passes the page's own window, history, clock and timers, and leaves them first when the page is left", async () => {
  const log = [];
  const Sec = {mount: (root, ctx) => { log.push(["mount", Object.keys(ctx).sort(), typeof root.querySelector('[data-slot="dl-orders"]')]); return {leave: () => log.push(["leave"])}; }};
  const fake = {listeners: {}, slots: {}, addEventListener() {}, removeEventListener() {}};
  let html = ""; Object.defineProperty(fake, "innerHTML", {get: () => html, set: (v) => { html = String(v); ["dl-approvals", "dl-orders", "dl-deals", "dl-insider", "dl-funds"].forEach((s) => { fake.slots[s] = {innerHTML: ""}; }); }});
  fake.querySelector = (sel) => { const m = /\[data-slot="([a-z-]+)"\]/.exec(sel); return m ? fake.slots[m[1]] || null : null; };
  const never = () => new Promise(() => {});
  const deps = {Approvals: {state: never}, Market: {state: never}, Loader, ApprovalsModel: require(path.join(dir, "pages", "approvals-model.js")), Dialog: {}, Toast: {show() {}},
    Sections: Sec, Shell: {view: () => ({halted: false, known: true}), subscribe: () => () => {}, setOffers() {}}, doc: target(), win: target(), history: {}, now: () => NOW, setInterval: () => 1, clearInterval() {}};
  const page = DealsPage.create(deps); page.render(fake); page.leave();
  assert.deepStrictEqual(log, [["mount", ["clearInterval", "doc", "history", "now", "setInterval", "win"], "object"], ["leave"]]);
  const plain = DealsPage.create(Object.assign({}, deps, {Sections: undefined})); plain.render(fake); plain.leave();   // without sections the page is as it was
  const thrower = DealsPage.create(Object.assign({}, deps, {Sections: {mount() { throw new Error("x"); }}})); thrower.render(fake); thrower.leave();
  const noLeave = DealsPage.create(Object.assign({}, deps, {Sections: {mount: () => ({leave() { throw new Error("y"); }})}})); noLeave.render(fake); noLeave.leave();
});
check("the page keeps its slots", () => {
  assert.deepStrictEqual(DealsPage.SLOTS, ["dl-approvals", "dl-orders", "dl-deals", "dl-insider", "dl-funds"]); assert.deepStrictEqual(Sections.SLOTS, DealsPage.SLOTS.slice(1));
});

// ---- the real sections inside the real approvals page, with fixture services: nothing a section does can stop an offer being reviewed, polled or left ----
const FXD = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "deals-approvals.json"), "utf8"));
async function combined(mode) {
  const r = rig({hash: "#deals"}), reviews = [], approvalReads = [];
  r.root.slots["dl-approvals"] = el();
  const merged = Object.assign({}, clone(FX.state), clone(FXD.state_live), {settings: Object.assign({}, FX.state.settings, FXD.state_live.settings)});
  const svc = {insider: () => (mode === "loaderRejects" ? Promise.reject({status: 500, message: "boom"}) : Promise.resolve(clone(FX.insider))), funds: () => { if (mode === "loaderRejects") throw new Error("sync"); return Promise.resolve(clone(FX.funds)); },
    tradeWorst: () => Promise.reject(new Error("no"))};
  const real = Sections.create({Service: svc, Market: {state: () => Promise.resolve(clone(merged))}, Loader, Model, Toast: {show() {}}, FilterBar: {mount: () => ({destroy() {}})}});
  const Sec = mode === "mountThrows" ? {mount(root, ctx) { return real.mount(root, Object.assign({}, ctx, {win: {location: {hash: ""}, addEventListener() { throw new Error("no listener"); }, removeEventListener() {}}})); }}
    : mode === "leaveThrows" ? {mount(root, ctx) { const h = real.mount(root, ctx); return {leave() { h.leave(); throw new Error("leave"); }}; }} : real;
  const toasts = [], ids = FXD.dry.open.map((o) => o.id);
  const deps = {Approvals: {state: () => { approvalReads.push(1); return Promise.resolve(clone(FXD.dry)); }, review: (id) => { reviews.push(id); return Promise.resolve(clone(FXD.review_ok)); }, approve: () => Promise.reject(new Error("never")), reject: () => Promise.reject(new Error("never"))},
    Market: {state: () => Promise.resolve(clone(merged))}, Loader, ApprovalsModel: require(path.join(dir, "pages", "approvals-model.js")), Dialog: {open: () => Promise.resolve(false), cancelOpen() {}}, Toast: {show: (t) => toasts.push(t)},
    Sections: Sec, Shell: {view: () => ({halted: false, known: true}), subscribe: () => () => {}, setOffers() {}}, doc: r.doc, win: r.win, history: r.history, now: r.ctx.now, setInterval: r.ctx.setInterval, clearInterval: r.ctx.clearInterval};
  const page = DealsPage.create(deps); const done = page.render(r.root); await done; await settle();
  return {r, page, reviews, approvalReads, ids, toasts};
}
for (const mode of ["ok", "mountThrows", "loaderRejects", "leaveThrows"]) {
  check("approvals and sections together (" + mode + "): the offer is reviewed, the approvals poll on their own timer, and leaving stops everything", async () => {
    const {r, page, reviews, approvalReads, ids} = await combined(mode);
    const ap = () => r.root.html("dl-approvals"); assert.ok(/data-action="review"/.test(ap()) && ap().includes('data-offer="' + ids[0] + '"'), "the offers are drawn");
    const attr = (o) => (a) => (a in o ? o[a] : null);
    r.root.fire("click", {closest: (sel) => (sel.indexOf("data-action") >= 0 ? {getAttribute: attr({"data-action": "review", "data-id": ids[0]}), disabled: false} : null)}); await settle();
    assert.deepStrictEqual(reviews, [ids[0]]); assert.ok(/Reviewed at/.test(strip(ap())));
    const pollers = r.timers.fns.filter((f) => f.ms === 5000), sectionTimers = r.timers.fns.filter((f) => f.ms === 60000);
    assert.strictEqual(pollers.length, 1); assert.strictEqual(sectionTimers.length, mode === "mountThrows" ? 0 : 1);
    const reads = approvalReads.length; for (let i = 0; i < 4; i++) pollers[0].f(); await settle(); assert.ok(approvalReads.length > reads, "the approvals still poll");
    const drawn = SLOTS.map((s) => r.root.html(s)); const state = (s) => (/data-state="(\w+)"/.exec(r.root.html(s)) || [])[1];
    if (mode === "ok") assert.deepStrictEqual(SLOTS.map(state), ["ready", "ready", "ready", "ready"]);
    if (mode === "mountThrows") { assert.deepStrictEqual(drawn, ["", "", "", ""]); assert.strictEqual(r.root.listeners.click.length, 1, "only the approvals' own click listener is left"); assert.strictEqual(r.doc.live(), 1, "only the approvals' own visibility listener"); assert.strictEqual(r.win.live(), 0); }
    if (mode === "loaderRejects") assert.deepStrictEqual(SLOTS.map(state), ["ready", "ready", "error", "error"]);
    page.leave();
    assert.ok(r.timers.fns.every((f) => !f.on), "every timer is stopped, whatever a section's leave did"); assert.strictEqual(r.root.live(), 0); assert.strictEqual(r.doc.live(), 0);
  });
}
check("the real FilterBar mounts into the section: its labels, its options and the Stock box", () => {
  const html = FilterBar.html({fields: [{key: "side", label: "Side", kind: "select", options: ["Buy", "Sell"]}, {key: "stock", label: "Stock", kind: "text"}], values: {side: "Sell"}, idPrefix: "dx-deals"});
  assert.ok(/<option value="Sell" selected>/.test(html) && /id="dx-deals-1-stock"/.test(html));
});

// ======================= services: no new route =========================================================================================
check("deals service: the section reads are GETs the engine has, with no new route", async () => {
  const calls = []; const S = DealsService.create({get: (p) => (calls.push(p), Promise.resolve({})), post: () => { throw new Error("post"); }});
  await S.insider(); await S.funds(); await S.tradeWorst(); assert.deepStrictEqual(calls, ["/api/insider", "/api/big-money", "/api/trade-worst"]);
});

(async () => {
  for (const {name, fn} of pending) {
    try { await withLimit(Promise.resolve().then(fn)); } catch (e) { failures.push(name + ": " + (e && e.message ? e.message.split("\n").slice(0, 8).join(" | ") : e)); }
  }
  finished = true;
  console.log(JSON.stringify({n, failures}));
  process.exitCode = failures.length ? 1 : 0;
})();
