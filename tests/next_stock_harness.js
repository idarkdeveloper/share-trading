// Drives the stock drawer's view models of stage 9b, part 4 under Node: trading_agent/ui/next/pages/stock-more-model.js and the chart part of pages/stock-model.js, on the
// fixture the engine built (tests/next_stock_answers.py -> tests/fixtures/next/stock-page.json). No browser, no DOM, no network. Prints {"n": checks run, "failures": [...]}
// for tests/test_next_stock.py. Invented names only.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const F = require(path.join(dir, "components", "format.js"));
F.requireClock(true);
const Markets = require(path.join(dir, "components", "markets.js"));
const S = require(path.join(dir, "pages", "stock-model.js"));
const M = require(path.join(dir, "pages", "stock-more-model.js"));
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "stock-page.json"), "utf8"));

const failures = []; let n = 0;
function check(name, fn) { n++; try { fn(); } catch (e) { failures.push(name + ": " + (e && e.message || e)); } }
const clone = (v) => JSON.parse(JSON.stringify(v));
const ok = (k) => { assert.ok(k in FX, k + " is not in the fixture"); return {ok: true, data: clone(FX[k])}; };
const with_ = (k, fn) => { const r = ok(k); fn(r.data); return r; };
const NA = "Not available", NOW = Date.UTC(2026, 11, 15, 5, 0);
const PARTS = ["performance", "technicals", "financials", "shareholding", "similar", "about"];
const STOCKS = Object.keys(FX).filter((k) => k.startsWith("stock_"));
const strings = (v, out = []) => { if (typeof v === "string") out.push(v); else if (v && typeof v === "object") Object.keys(v).forEach((k) => strings(v[k], out)); return out; };
const value = (part, label) => { const r = part.rows.find((x) => x.label === label); assert.ok(r, "no row " + label); return r; };
const eq = assert.deepStrictEqual;

// ---- sections (R8) ----
const ORDER = ["price", "chart", "figures", "performance", "technicals", "financials", "shareholding", "similar", "about", "news", "announcements", "insider", "funds"];
check("sections: the order of the plan, every one titled, and an Indian company has them all with no line", () => {
  eq(M.SECTIONS.map((s) => s.id), ORDER);
  assert.ok(M.SECTIONS.every((s) => typeof s.title === "string" && s.title) && Object.isFrozen(M.SECTIONS) && Object.isFrozen(M.SECTIONS[0]));
  for (const k of ["stock_nse", "stock_bse", "stock_loss", "stock_no_holders"]) eq(M.sections(FX[k]), {ids: ORDER, lines: []}, k);
});
check("sections: a fund leaves the company sections out with one line; a foreign stock leaves the India-only ones out with one line naming them", () => {
  eq(M.sections(FX.stock_fund), {ids: ["price", "chart", "performance", "technicals", "about", "news", "announcements"], lines: ["A fund has no company figures."]});
  for (const k of ["stock_us", "stock_uk", "stock_jp"]) eq(M.sections(FX[k]), {ids: ["price", "chart", "figures", "performance", "technicals", "financials", "about", "news"], lines: [M.FOREIGN_LINE]}, k);
  for (const w of ["Shareholding", "similar stocks", "announcements", "insider trades", "fund deals", "Indian stocks only"]) assert.ok(M.FOREIGN_LINE.includes(w), w);
  const both = M.sections({ticker: "SAMPLEUSB.US", fund: true});
  eq(both, {ids: ["price", "chart", "performance", "technicals", "about", "news"], lines: [M.FUND_LINE, M.FOREIGN_LINE]});
  for (const junk of [undefined, null, 5, "x", [], {}]) eq(M.sections(junk), {ids: ORDER, lines: []});
  eq(M.sections({fund: "yes"}).lines, [], "only the engine's true is a fund");
});

// ---- performance ----
check("performance: every figure is the engine's field; the marker stands between the two ends", () => {
  const p = M.performance(ok("stock_nse")), d = FX.stock_nse;
  eq(p.ranges.map((r) => [r.label, r.lowLabel, r.highLabel, r.low, r.high]), [["Today", "Day low", "Day high", F.inr(d.price.day_low), F.inr(d.price.day_high)], ["52 weeks", "52-week low", "52-week high", F.inr(d.week52.low), F.inr(d.week52.high)]]);
  assert.ok(p.ranges.every((r) => r.at > 0 && r.at < 100));
  eq(p.rows.map((r) => r.value), [F.inr(d.price.open), F.inr(d.price.prev_close), F.number(d.price.volume)]);
  eq(p.circuit, {rows: [{label: "Lower circuit", value: "₹86.40"}, {label: "Upper circuit", value: "₹129.60"}], note: "Price band 20% of the previous close."});
  assert.strictEqual(p.currency, null);
});
check("performance: the marker is for drawing only: none for a missing, equal, reversed or outside value, and its number is in no text", () => {
  const at = (last, low, high) => M.performance(with_("stock_nse", (d) => { d.price.last = last; d.price.day_low = low; d.price.day_high = high; })).ranges[0].at;
  assert.strictEqual(at(15, 10, 20), 50); assert.strictEqual(at(10, 10, 20), 0); assert.strictEqual(at(20, 10, 20), 100);
  for (const [a, b, c] of [[null, 10, 20], [15, null, 20], [15, 10, null], [9.99, 10, 20], [20.01, 10, 20], [10, 10, 10], [15, 20, 10], ["15", 10, 20]]) assert.strictEqual(at(a, b, c), null, [a, b, c].join());
  for (const k of STOCKS) for (const f of PARTS) { const out = M[f](ok(k), "yearly"); for (const s of strings(out)) assert.ok(!/\d\.\d{4,}/.test(s), k + " " + f + " " + s); }
});
check("performance: no band, a band not known, a foreign stock", () => {
  eq(M.performance(with_("stock_nse", (d) => { d.circuit = {state: "none", band: "no band", lower: null, upper: null}; })).circuit, {rows: [], note: "This stock has no price band."});
  for (const c of [undefined, null, {state: "unknown", band: "20%", lower: null, upper: null}, {state: "none_foreign"}]) eq(M.performance(with_("stock_nse", (d) => { d.circuit = c; })).circuit, {rows: [], note: "The circuit limits are not known."});
  for (const [k, words] of [["stock_us", "Prices are in USD."], ["stock_uk", "Prices are in pence."], ["stock_jp", "Prices are in JPY."]]) { const p = M.performance(ok(k)); assert.strictEqual(p.circuit, null); assert.strictEqual(p.currency, words); }
  const none = M.performance(with_("stock_us", (d) => { d.currency = null; }));
  assert.strictEqual(none.currency, "The currency of the prices is not known."); assert.strictEqual(none.rows[0].value, NA);
});

// ---- technicals ----
check("technicals: the engine's figures, zones and readings as written, and its day", () => {
  const t = M.technicals(ok("stock_nse")), d = FX.stock_nse.technicals;
  assert.strictEqual(t.asOf, "14 Dec 2026");
  for (const [label, v] of [["RSI (14 days)", d.rsi14], ["MACD (12, 26)", d.macd], ["MACD signal (9)", d.macd_signal], ["MACD histogram", d.macd_hist], ["ADX (14 days)", d.adx], ["+DI", d.plus_di], ["−DI", d.minus_di]]) assert.strictEqual(value(t, label).value, F.number(v), label);
  assert.strictEqual(value(t, "RSI (14 days)").note, d.rsi_zone); assert.strictEqual(value(t, "ADX (14 days)").note, d.adx_reading);
  assert.strictEqual(value(t, "50-day average").value, F.inr(d.ma50));
});
check("technicals: 'above its signal line' and 'price above it' compare two figures of the same answer and nothing else", () => {
  const t = (o) => M.technicals(with_("stock_nse", (d) => { Object.assign(d.technicals, o); }));
  assert.strictEqual(value(t({macd: 1, macd_signal: 0.5}), "MACD (12, 26)").note, "Above its signal line");
  assert.strictEqual(value(t({macd: -1, macd_signal: 0.5}), "MACD (12, 26)").note, "Below its signal line");
  assert.strictEqual(value(t({macd: 0.5, macd_signal: 0.5}), "MACD (12, 26)").note, "Level with its signal line");
  for (const o of [{macd: null}, {macd_signal: null}, {macd: "1"}]) assert.strictEqual(value(t(o), "MACD (12, 26)").note, null);
  assert.strictEqual(value(t({close: 10, ma50: 9}), "50-day average").note, "Price above it"); assert.strictEqual(value(t({close: 10, ma50: 11}), "50-day average").note, "Price below it");
  assert.strictEqual(value(t({close: 10, ma50: 10}), "50-day average").note, "Price level with it");
  eq([value(t({ma200: null}), "200-day average").value, value(t({ma200: null}), "200-day average").note], [NA, null]);
  assert.strictEqual(value(t({close: null}), "50-day average").note, null, "the price of another part of the answer is not used in its place");
  const live = with_("stock_nse", (d) => { d.price.last = 1; }); eq(M.technicals(live), M.technicals(ok("stock_nse")), "the last price plays no part: the averages rest on the daily closes");
  for (const label of ["MACD histogram", "+DI", "−DI", "MACD signal (9)"]) assert.strictEqual(value(t({}), label).note, null, label);
});
check("technicals: a new listing has no 200-day average; too little history and a failed read say so", () => {
  const jp = M.technicals(ok("stock_jp")); eq([value(jp, "200-day average").value, value(jp, "200-day average").note], [NA, null]); assert.ok(value(jp, "50-day average").value.startsWith("¥"));
  assert.ok(value(M.technicals(ok("stock_uk")), "50-day average").value.endsWith("p"));
  eq(M.technicals(ok("stock_part_failed")), {state: "empty", message: "Could not be read: RuntimeError: no price history (invented)"});
  eq(M.technicals(with_("stock_nse", (d) => { d.technicals = {available: false}; })), {state: "empty", message: "There is not enough daily price history for these readings."});
});

// ---- financials ----
check("financials: quarterly or yearly, the engine's figures and changes, the period each change is against", () => {
  const d = FX.stock_nse.financials;
  for (const kind of ["quarterly", "yearly"]) {
    const f = M.financials(ok("stock_nse"), kind);
    assert.strictEqual(f.kind, kind); eq(f.kinds.map((k) => [k.id, k.label, k.on, k.has]), [["quarterly", "Quarterly", kind === "quarterly", true], ["yearly", "Yearly", kind === "yearly", true]]);
    eq(f.periods.map((p) => [p.label, p.revenue, p.profit, p.revenueChange, p.profitChange]), d[kind].map((p) => [p.label, F.inr(p.revenue_cr) + " Cr", F.inr(p.profit_cr) + " Cr", F.signed(p.revenue_change, "pct").text, F.signed(p.profit_change, "pct").text]));
    eq(f.periods.map((p) => p.before), [null].concat(d[kind].slice(0, -1).map((p) => p.label)));
    assert.ok(f.periods.every((p) => p.width > 0 && p.width <= 100 && p.profitWidth > 0 && p.profitWidth <= 100 && p.loss === false));
    assert.strictEqual(f.currency, null);
  }
  eq(M.financials(ok("stock_nse"), "quarterly").growth.map((g) => [g.label, g.year, g.three]), ["revenue", "profit"].map((k) => [k === "revenue" ? "Revenue" : "Profit", F.signed(d.growth[k].y1, "pct").text, F.signed(d.growth[k].cagr3, "pct").text]));
});
check("financials: a loss is marked, keeps its minus, and a rate the engine does not give reads Not available", () => {
  const f = M.financials(ok("stock_loss"), "yearly");
  eq(f.periods.map((p) => p.loss), [false, false, true, true]); assert.strictEqual(f.periods[2].profit, "−₹110 Cr");
  assert.strictEqual(f.growth[1].three, NA); assert.ok(f.periods[2].profitWidth > 0, "the bar of a loss has a length; the word says which way");
  const q = M.financials(ok("stock_loss"), "quarterly"); assert.strictEqual(q.periods[2].revenue, "₹0 Cr"); assert.strictEqual(q.periods[3].revenueChange, NA, "no rate from a quarter with no sales");
  eq(f.cash.rows.map((r) => r.value), ["−₹20 Cr", "−₹35 Cr", NA, NA]);
});
check("financials: a kind with no periods gives the other one; none at all is said; a missing figure is not a zero", () => {
  const noQ = with_("stock_nse", (d) => { d.financials.quarterly = []; });
  eq([M.financials(noQ, "quarterly").kind, M.financials(noQ, "quarterly").kinds[0].has], ["yearly", false]);
  for (const junk of [undefined, null, "monthly", "constructor", 5]) assert.strictEqual(M.financials(ok("stock_nse"), junk).kind, "quarterly", String(junk));
  const fund = M.financials(ok("stock_fund"), "yearly"); eq([fund.state, fund.message, fund.periods], ["empty", "No income statements were found for this stock.", []]);
  const gap = M.financials(with_("stock_nse", (d) => { d.financials.yearly[1].profit_cr = null; d.financials.yearly[1].revenue_cr = "4300"; }), "yearly").periods[1];
  eq([gap.revenue, gap.profit, gap.loss, gap.width, gap.profitWidth], [NA, NA, false, null, null]);
});
check("financials: a foreign company's figures are in the currency it reports in, and the drawer says so when that is not the price's", () => {
  const us = M.financials(ok("stock_us"), "yearly"), uk = M.financials(ok("stock_uk"), "yearly"), jp = M.financials(ok("stock_jp"), "yearly");
  assert.strictEqual(us.periods[3].revenue, "$50.3B"); assert.strictEqual(us.currency, null); assert.strictEqual(jp.periods[3].revenue, "¥50.3B");
  assert.strictEqual(uk.periods[3].revenue, "EUR 50.3B"); assert.strictEqual(uk.currency, "These figures are in EUR, the currency the company reports in. The share price is in pence.");
  assert.strictEqual(uk.cash.note, "Yahoo reports this company's cash flow in EUR, not GBP", "the engine's note, as written"); eq(uk.cash.rows.map((r) => r.value), [NA, NA, NA, NA]);
  const pounds = M.financials(with_("stock_uk", (d) => { d.financial_currency = "GBP"; }), "yearly"); assert.strictEqual(pounds.periods[3].revenue, "£50.3B"); assert.strictEqual(pounds.currency, "These figures are in GBP; the share price is in pence.");
  const other = M.financials(with_("stock_us", (d) => { d.financial_currency = "EUR"; }), "yearly"); assert.strictEqual(other.currency, "These figures are in EUR, the currency the company reports in. The share price is in USD.");
  const unknown = M.financials(with_("stock_us", (d) => { d.financial_currency = null; }), "yearly");
  assert.ok(unknown.periods.every((p) => p.revenue === NA && p.profit === NA)); assert.strictEqual(unknown.currency, "The currency of these figures is not known, so they are not shown.");
});
check("the industry P/E says how many companies it rests on, and nothing when there is none", () => {
  assert.strictEqual(M.industryNote(ok("stock_nse")), "The industry P/E is the middle value of 3 companies in the same industry.");
  for (const k of ["stock_part_failed", "stock_us", "stock_fund", "stock_nothing"]) assert.strictEqual(M.industryNote(ok(k)), null, k);
});

// ---- shareholding ----
check("shareholding: the newest quarter first, any quarter by its place, a share not given is not a zero", () => {
  const a = M.shareholding(ok("stock_nse"));
  eq(a.quarters.map((q) => [q.index, q.label, q.on]), [[0, "Sep '26", true], [1, "Jun '26", false], [2, "Mar '26", false], [3, "Dec '25", false], [4, "Sep '25", false]]);
  eq(a.rows, [{label: "Promoters", value: "60%", width: 60}, {label: "Foreign institutions", value: "10.5%", width: 10.5}, {label: "Domestic institutions", value: "12.25%", width: 12.25}, {label: "Public", value: "17.25%", width: 17.25}]);
  assert.ok(a.note.includes("30-SEP-2026"));
  const c = M.shareholding(ok("stock_nse"), 2); eq(c.rows[1], {label: "Foreign institutions", value: NA, width: null}); assert.ok(c.quarters[2].on && c.note.includes("31-MAR-2026"));
  for (const i of [-1, 5, 1.5, "1", null, NaN]) assert.strictEqual(M.shareholding(ok("stock_nse"), i).index, 0, String(i));
  eq(M.shareholding(with_("stock_nse", (d) => { d.shareholding.quarters[0].public = 140; })).rows[3], {label: "Public", value: "140%", width: null}, "shown as given, no bar drawn");
});
check("shareholding: the engine's message as written, with its reason", () => {
  eq(M.shareholding(ok("stock_no_holders")), {state: "empty", message: "unavailable from NSE right now", detail: "RuntimeError: NSE did not answer (invented)"});
});

// ---- similar, about ----
check("similar: the engine's rows in its order; none, and a list that failed, are told apart", () => {
  const d = FX.stock_nse.similar;
  eq(M.similar(ok("stock_nse")).rows, d.map((r) => ({symbol: r.symbol, name: r.name, price: F.inr(r.price), change: F.signed(r.change_pct, "pct").text, tone: F.signed(r.change_pct, "pct").tone})));
  eq(M.similar(ok("stock_part_failed")), {state: "empty", message: "Could not be read: RuntimeError: the index list did not load (invented)"});
  eq(M.similar(with_("stock_nse", (x) => { x.similar = []; })), {state: "empty", message: "No stocks of the same industry were found."});
  eq(M.similar(with_("stock_nse", (x) => { x.similar = [{name: "no code"}, null, 5]; })).state, "empty");
});
check("about: the text as given, and only an http or https address is a link", () => {
  const a = M.about(ok("stock_nse")); assert.strictEqual(a.summary, FX.stock_nse.about.summary); assert.ok(a.summary.includes("<img"), "kept as text: the render escapes it");
  eq(a.website, {text: "https://company.example.invalid/", link: "https://company.example.invalid/"});
  for (const bad of ["javascript:alert(1)", "//evil.example", "company.example", "data:text/html,x"]) eq(M.about(with_("stock_nse", (d) => { d.about.website = bad; })).website, {text: bad, link: null}, bad);
  assert.strictEqual(M.about(with_("stock_nse", (d) => { d.about.industry = null; })).rows[1].value, FX.stock_nse.about.nse_industry);
  eq(M.about(ok("stock_fund")), {state: "empty", message: "No company profile was found."});
});

// ---- the whole answer ----
check("a failed read is an error everywhere; when the company's page fails, the parts from other sources stay", () => {
  for (const bad of [undefined, null, {}, {ok: false, status: 500, message: "x"}, {ok: true, data: null}, {ok: true, data: []}, {ok: true, data: {}}]) for (const f of PARTS) eq(M[f](bad), {state: "error", message: "Could not load this. Try again."}, f);
  const why = {state: "empty", message: "Could not be read: RuntimeError: Yahoo did not answer (invented)"};
  for (const f of ["performance", "financials", "about"]) { eq(M[f](ok("stock_unread")), why, f); eq(M[f](ok("stock_nothing")), why, f); }
  for (const f of ["technicals", "shareholding", "similar"]) assert.strictEqual(M[f](ok("stock_unread")).state, "ready", f);
  for (const f of ["technicals", "shareholding", "similar"]) assert.strictEqual(M[f](ok("stock_nothing")).state, "empty", f);
});
check("no foreign figure is ever in rupees, and every state is one of three", () => {
  for (const k of STOCKS) for (const f of PARTS) for (const kind of ["quarterly", "yearly"]) {
    const out = M[f](ok(k), kind); assert.ok(["ready", "empty", "error"].includes(out.state), k + f);
    if (out.state !== "ready") assert.ok(typeof out.message === "string" && out.message, k + f);
    if (Markets.of(FX[k].ticker)) assert.ok(!strings(out).some((s) => /₹|Cr\b/.test(s)), k + " " + f);
  }
});
check("the model changes nothing it is given", () => {
  for (const k of STOCKS) { const r = ok(k), before = JSON.stringify(r); PARTS.forEach((f) => M[f](r, "yearly")); M.sections(r.data); M.industryNote(r); assert.strictEqual(JSON.stringify(r), before, k); }
});

// ---- news labels (R7) ----
check("labels: the engine's three words, none while it has none", () => {
  eq(FX.news_labelled.items.map(M.labels), [{words: ["Positive", "Order win", "high confidence"], tone: "profit"}, {words: ["Negative", "Legal regulatory", "medium confidence"], tone: "loss"}, {words: ["Neutral", "Management", "low confidence"], tone: "flat"}]);
  eq(FX.news_half.items.map((i) => M.labels(i) !== null), [true, false, false]);
  for (const junk of [undefined, null, 5, "x", [], {}, {sentiment: ""}, {sentiment: 5}, {event: "deal"}]) assert.strictEqual(M.labels(junk), null);
  eq(M.labels({sentiment: "constructor"}), {words: ["Constructor"], tone: "none"}, "an unknown word is shown as given, with no colour");
});
check("newsNote: labelled, half labelled, waiting, and no model set up", () => {
  eq(M.newsNote(ok("news_labelled")), {missing: 0, again: false, note: "Labels come from a language model and can be wrong."});
  eq(M.newsNote(ok("news_half")), {missing: 2, again: true, note: M.LABELS_NOTE + " " + M.WAITING_NOTE});
  eq(M.newsNote(with_("news_unlabelled", (d) => { d.tagger = "pending"; })), {missing: 3, again: true, note: M.WAITING_NOTE});
  eq(M.newsNote(ok("news_unlabelled")), {missing: 3, again: false, note: M.UNLABELLED_NOTE});
  for (const bad of [undefined, null, {ok: false}, {ok: true, data: {}}, {ok: true, data: {items: []}}]) eq(M.newsNote(bad), {missing: 0, again: false, note: null});
});

// ---- the chart's number times (R9) ----
check("chart: a 1D bar at 09:15 India time reads 09:15 whatever the browser's zone, and its number is not moved", () => {
  const c = S.drawer({candles: ok("candles_day")}, NOW).chart, first = FX.candles_day.bars[0];
  assert.strictEqual(c.clock, "ist-seconds"); assert.strictEqual(c.points[0].t, first.time); assert.strictEqual(first.time, Date.UTC(2026, 11, 15, 9, 15) / 1000, "the engine's number, read plainly, is 09:15");
  assert.strictEqual(S.chartTime(c.points[0].t), "15 Dec 2026, 09:15 IST"); assert.strictEqual(S.chartTime(c.points[1].t), "15 Dec 2026, 09:20 IST");
  assert.strictEqual(c.points.length, FX.candles_day.bars.length); assert.strictEqual(c.session, "15 Dec 2026");
  eq(c.previousClose, {value: FX.candles_day.prev_close, text: F.inr(FX.candles_day.prev_close)});
  const w = S.drawer({candles: ok("candles_week")}, NOW).chart; assert.strictEqual(S.chartTime(w.points[0].t), "14 Dec 2026, 09:15 IST"); assert.strictEqual(S.chartTime(w.points[1].t), "14 Dec 2026, 09:45 IST");
});
check("chart: the daily ranges are as before, with no clock; the two kinds of time are never mixed; an empty one gives the engine's words", () => {
  const c = S.drawer({candles: ok("candles_daily")}, NOW).chart;
  eq(Object.keys(c).sort(), ["note", "points", "range", "state"]); eq(c.points[0], {t: "2026-11-14", v: FX.candles_daily.bars[0].close});
  eq(S.drawer({candles: with_("candles_day", (d) => { d.bars[0].time = "2026-12-15"; })}, NOW).chart.points.length, FX.candles_day.bars.length - 1);
  eq(S.drawer({candles: with_("candles_daily", (d) => { d.bars[0].time = 1797326100; })}, NOW).chart.points.length, FX.candles_daily.bars.length - 1);
  assert.strictEqual(S.drawer({candles: ok("candles_none")}, NOW).chart.message, "no price history (invented)"); assert.strictEqual(S.drawer({candles: ok("candles_day_none")}, NOW).chart.message, "no intraday prices (invented)");
  for (const bad of [undefined, null, "1797326100", NaN, 0, -5, 1.5, 1e14]) assert.strictEqual(S.chartTime(bad), "time not known", String(bad));
});
check("chart: the previous close of a foreign stock is in its own currency", () => {
  const c = S.drawer({stock: ok("stock_us"), candles: ok("candles_day")}, NOW).chart; assert.ok(c.previousClose.text.startsWith("$"), c.previousClose.text);
});

console.log(JSON.stringify({n, failures}));
if (failures.length) process.exitCode = 1;
