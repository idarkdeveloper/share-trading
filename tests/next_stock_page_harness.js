// Drives the stock drawer and the look-up of stage 9b, part 4 under Node: trading_agent/ui/next/pages/research-stock.js with pages/stock-sections.js, the real drawer, the real chart
// components and a small document (tests/next_screener_dom.js), fed from the fixture the engine built (tests/fixtures/next/stock-page.json). No browser, no network: every read is a
// function of this file that records what was asked. Prints {"n": checks run, "failures": [...]} for tests/test_next_stock.py. Invented names only.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const need = (p) => require(path.join(dir, p));
const {createDom} = require("./next_screener_dom.js");
const F = need("components/format.js"); F.requireClock(true);
const Address = need("state/address.js"), Loader = need("state/loader.js"), Markets = need("components/markets.js"), Tools = need("pages/tools-model.js");
const RS = need("pages/research-stock.js"), More = need("pages/stock-sections.js"), Model = need("pages/stock-more-model.js"), SM = need("pages/stock-model.js");
const Drawer = need("components/detail-drawer.js"), Chart = need("components/chart-panel.js"), Candles = need("components/candle-chart.js");
const real = need("services/research-service.js").create({get: () => Promise.reject(new Error("network"))});
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "stock-page.json"), "utf8"));
const OLD = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "research-stock.json"), "utf8"));
const LIVE = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "portfolio-live.json"), "utf8"));
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;

const failures = [], checks = [];
const check = (name, fn) => { if (!only || only.test(name)) checks.push([name, fn]); };
const clone = (v) => JSON.parse(JSON.stringify(v)), eq = assert.deepStrictEqual;
const settle = () => new Promise((r) => setTimeout(r, 4));
const NOW = Date.UTC(2026, 11, 15, 5, 0);
const words = (e) => (e ? e.textContent.replace(/\s+/g, " ").trim() : "");
const FULL = ["price", "chart", "figures", "performance", "technicals", "financials", "shareholding", "similar", "about", "news", "announcements", "insider", "funds"];

function fakeLW() {
  const lw = {charts: [], ColorType: {Solid: "solid"}, LineStyle: {Solid: 0, Dotted: 1, Dashed: 2}, LineSeries: {name: "line"}, CandlestickSeries: {name: "candle"}, HistogramSeries: {name: "bars"}};
  lw.createChart = (box, opts) => {
    const c = {box, opts, removed: false, series: [], moves: []};
    c.addSeries = (kind, o, pane) => { const s = {kind: kind.name, o, pane: pane || 0, data: null, lines: [], setData(d) { s.data = d; }, createPriceLine(l) { s.lines.push(l); return {}; }, priceScale: () => ({applyOptions() {}})}; c.series.push(s); return s; };
    c.timeScale = () => ({fitContent() {}}); c.priceScale = () => ({applyOptions() {}}); c.panes = () => [0, 1, 2].map(() => ({setStretchFactor() {}}));
    c.subscribeCrosshairMove = (f) => c.moves.push(f); c.remove = () => { c.removed = true; };
    lw.charts.push(c); return c;
  };
  return lw;
}

function rig(o) {
  o = o || {};
  const dom = createDom(), calls = [], held = [], hold = new Set(o.hold || []), clock = {t: NOW}, timeouts = [];
  if (global.window) delete global.window;
  global.document = dom.doc; if (o.lw) { global.window = {LightweightCharts: o.lw}; }
  dom.win.location.hash = o.hash || "#research";
  const ans = o.answers || {};
  const read = (name, get) => (...a) => {
    calls.push([name, ...a]);
    const v = () => { const x = name in ans ? (typeof ans[name] === "function" ? ans[name](...a) : ans[name]) : get(...a); return x && x.__error ? Promise.reject({status: 500, message: "boom"}) : Promise.resolve(clone(x)); };
    return hold.has(name) ? new Promise((go, no) => held.push({name, args: a, go: () => v().then(go, no)})) : v();
  };
  const foreign = (t) => ({US: "us", UK: "uk", JP: "jp"}[Markets.of(t)]);
  const Research = {validSymbol: real.validSymbol,
    search: read("search", (q, m) => (m ? FX["search_" + m.toLowerCase()] : OLD.search)), lookup: read("lookup", (t) => (o.foreignLookup && foreign(t) ? o.foreignLookup(t) : OLD.lookup)),
    stock: read("stock", (t, x) => (foreign(t) ? FX["stock_" + foreign(t)] : Object.assign(clone(x === "BSE" ? FX.stock_bse : FX.stock_nse), {ticker: t.replace(".BO", "")}))),
    candles: read("candles", (t, r, x) => (foreign(t) ? FX.candles_us : r === "1D" ? FX.candles_day : r === "1W" ? FX.candles_week : x === "BSE" ? FX.candles_daily_bse : FX.candles_daily)),
    news: read("news", () => FX.news_labelled), announcements: read("announcements", (t, x) => Object.assign(clone(OLD.announcements), {exchange: x || "NSE"}))};
  const Deals = {insiderFor: read("insider", () => OLD.insider_for), fundsFor: read("funds", () => OLD.funds_for)};
  const page = dom.doc.createElement("div"); dom.doc.body.appendChild(page);
  page.innerHTML = '<div data-slot="rs-lookup"></div>';
  const deps = {Research, Deals, Loader, Address, Drawer, Chart, Tools, history: dom.history, doc: dom.doc, win: dom.win, account: () => o.account || "live",
    setTimeout: (f, ms) => { timeouts.push({f, ms, on: true}); return timeouts.length; }, clearTimeout: (i) => { if (timeouts[i - 1]) timeouts[i - 1].on = false; }};
  if (!o.old) Object.assign(deps, {More, Candles, Markets, Portfolio: {holdings: read("holding", () => LIVE.holdings)}}, o.deps || {});
  let alive = true;
  const slots = {};
  const env = {deps, root: () => page, now: () => clock.t, alive: () => alive,
    put: (n, h) => { const s = page.querySelector('[data-slot="' + n + '"]'); if (s && slots[n] !== h) { slots[n] = h; s.innerHTML = h; } }};
  const part = RS.create(env);
  page.addEventListener("click", (e) => part.onClick(e.target)); page.addEventListener("input", (e) => part.onInput(e.target.value)); page.addEventListener("keydown", (e) => part.onKey(e));
  const r = {deps, calls, held, hold, clock, dom, page, part, timeouts, root: () => dom.doc.querySelector("[data-drawer-root]"), sec: (id) => dom.doc.querySelector('[data-section="st-' + id + '"]'),
    q: (s) => dom.doc.querySelector(s), all: (s) => dom.doc.querySelectorAll(s), names: () => calls.map((c) => c[0]), of: (n) => calls.filter((c) => c[0] === n),
    flush: () => timeouts.filter((t) => t.on).forEach((t) => { t.on = false; t.f(); }),
    press: async (e) => { assert.ok(e, "no such control"); e.focus(); if (!e.disabled) e.dispatchEvent({type: "click", preventDefault() {}}); await settle(); },
    stop: () => { part.stop(); alive = false; }};
  part.start();
  return r;
}
async function opened(sym, o) { const r = rig(o); r.part.open(sym, false); await settle(); return r; }
const ids = (r) => r.root().querySelectorAll("[data-section]").map((s) => s.getAttribute("data-section").slice(3));
const btn = (r, sel) => r.root().querySelector("button" + sel);

// ---- task 6: the sections -------------------------------------------------------------------------------------------------------------
check("sections: an Indian company has them all in the plan's order, with the holding after the price, and each says its state", async () => {
  const r = await opened("SAMPLE-A");
  eq(ids(r), ["price", "holding"].concat(FULL.slice(1)));
  for (const id of FULL) assert.strictEqual(r.sec(id).getAttribute("data-state"), "ready", id);
  eq(Model.SECTIONS.map((s) => words(r.sec(s.id).querySelector("h2")).split(" · ")[0]), Model.SECTIONS.map((s) => s.title));
  assert.ok(!/\b(NaN|undefined|null|\[object)\b/.test(words(r.root())));
  eq(r.names().sort(), ["announcements", "candles", "funds", "insider", "stock"], "one stock read feeds all its sections; no look-up, no holding and no news without a press");
  r.stop();
});
check("sections: every one is loading, then ready; the parts of one read fail together with one retry each, which reads the stock once", async () => {
  const r = await opened("SAMPLE-A", {hold: ["stock"]});
  for (const id of ["performance", "technicals", "financials", "shareholding", "similar", "about"]) assert.strictEqual(r.sec(id).getAttribute("data-state"), "loading", id);
  r.stop();
  const f = await opened("SAMPLE-A", {answers: {stock: {__error: 1}}});
  for (const id of ["price", "figures", "performance", "technicals", "financials", "shareholding", "similar", "about"]) assert.strictEqual(f.sec(id).getAttribute("data-state"), "error", id);
  assert.ok(!words(f.root()).includes("boom")); await f.press(f.sec("financials").querySelector("button[data-retry]")); assert.strictEqual(f.of("stock").length, 2); f.stop();
});
check("sections: the engine's reason for one missing part; when the company page is not read, technicals and the others that were still draw", async () => {
  const p = await opened("SAMPLE-A", {answers: {stock: FX.stock_part_failed}});
  assert.ok(words(p.sec("technicals")).includes("Could not be read: RuntimeError: no price history (invented)")); assert.strictEqual(p.sec("financials").getAttribute("data-state"), "ready"); p.stop();
  const u = await opened("SAMPLE-A", {answers: {stock: FX.stock_unread}});
  assert.strictEqual(u.sec("technicals").getAttribute("data-state"), "ready"); assert.ok(words(u.sec("financials")).includes("Yahoo did not answer (invented)")); u.stop();
  const h = await opened("SAMPLE-A", {answers: {stock: FX.stock_no_holders}});
  assert.ok(words(h.sec("shareholding")).includes(FX.stock_no_holders.shareholding.message) && words(h.sec("shareholding")).includes("NSE did not answer (invented)")); h.stop();
});
check("sections: a fund leaves the company sections out and says so once", async () => {
  const r = await opened("SAMPLE-A", {answers: {stock: FX.stock_fund}});
  eq(ids(r), ["price", "holding", "chart", "performance", "technicals", "about", "news", "announcements"]); assert.strictEqual(words(r.root()).split("A fund has no company figures.").length, 2); r.stop();
});
check("financials: quarterly first, the yearly choice is a real button, focus stays on it, a loss is a word, bars carry no text and no inline style", async () => {
  const r = await opened("SAMPLE-A", {answers: {stock: FX.stock_loss}}), kinds = () => r.sec("financials").querySelectorAll("button[data-kind]");
  eq(kinds().map((b) => [words(b), b.getAttribute("aria-pressed")]), [["Quarterly", "true"], ["Yearly", "false"]]);
  await r.press(kinds()[1]); eq(kinds().map((b) => b.getAttribute("aria-pressed")), ["false", "true"]); assert.strictEqual(r.dom.doc.activeElement, kinds()[1]);
  const s = r.sec("financials"), text = words(s); assert.ok(/\bLoss\b/.test(text)); assert.strictEqual(s.querySelectorAll("[data-loss]").length, 2, "two years ended in a loss");
  assert.ok(text.includes("1 year") && text.includes("3 years, a year") && text.includes("Operating cash flow"));
  assert.ok(s.querySelectorAll("svg").length > 0 && s.querySelectorAll("svg").every((x) => x.getAttribute("aria-hidden") === "true")); assert.ok(!/ style=/.test(s.innerHTML)); assert.strictEqual(r.of("stock").length, 1, "a choice reads nothing"); r.stop();
});
check("shareholding: the newest quarter first, another by its button; an unknown share is not a bar", async () => {
  const r = await opened("SAMPLE-A"), qs = () => r.sec("shareholding").querySelectorAll("button[data-quarter]");
  eq(qs().map(words), FX.stock_nse.shareholding.quarters.map((q) => q.label)); assert.ok(words(r.sec("shareholding")).includes("60%") && words(r.sec("shareholding")).includes("30-SEP-2026"));
  await r.press(qs()[2]); const t = words(r.sec("shareholding")); assert.ok(t.includes("61.2%") && t.includes("Not available") && t.includes("31-MAR-2026")); assert.strictEqual(r.dom.doc.activeElement, qs()[2]);
  assert.strictEqual(r.sec("shareholding").querySelectorAll("tbody svg").length, 3); r.stop();
});
check("similar: each is a link that opens that stock's page by its address, so Back returns; a code the services refuse is plain text", async () => {
  const st = clone(FX.stock_nse); st.similar.push({symbol: "A/../B", name: "<b>x</b>", price: 1, change_pct: 0});
  const r = await opened("SAMPLE-A", {answers: {stock: (t) => (t === "SAMPLE-A" ? st : Object.assign(clone(FX.stock_nse), {ticker: t, name: "Sample Company B"}))}}), a = r.sec("similar").querySelectorAll("a");
  eq(a.map((x) => x.getAttribute("href")), ["B", "C", "D", "E"].map((x) => "#research?stock=SAMPLE-" + x)); assert.ok(a.every((x) => x.getAttribute("target") === null)); assert.ok(!r.sec("similar").querySelector("tbody b"));
  const n = r.dom.history.replaced.length; r.dom.win.location.hash = "#research?stock=SAMPLE-B"; r.dom.win.fire("hashchange"); await settle(); assert.strictEqual(r.of("stock").length, 2); assert.strictEqual(r.of("stock")[1][1], "SAMPLE-B");
  r.dom.win.location.hash = "#research?stock=SAMPLE-A"; r.dom.win.fire("hashchange"); await settle(); assert.strictEqual(words(r.q(".drawer-title")), "Sample Company A"); assert.strictEqual(r.dom.history.replaced.length, n, "the address was never rewritten on the way"); r.stop();
});
check("about: the company's own text is escaped; its site opens outside safely; a bad address is plain text", async () => {
  const r = await opened("SAMPLE-A"), s = r.sec("about"), a = s.querySelector("a"); assert.ok(words(s).includes("<img src=x onerror=alert(1)> stays text")); eq([a.getAttribute("target"), a.getAttribute("rel")], ["_blank", "noopener noreferrer"]); r.stop();
  const st = clone(FX.stock_nse); st.about.website = "javascript:alert(1)"; const b = await opened("SAMPLE-A", {answers: {stock: st}}); assert.strictEqual(b.sec("about").querySelectorAll("a").length, 0); b.stop();
});
check("figures: the industry P/E says how many companies it rests on", async () => { const r = await opened("SAMPLE-A"); assert.ok(words(r.sec("figures")).includes("The industry P/E is the middle value of 3 companies in the same industry.")); r.stop(); });
check("news: read on a press only; labels are words beside the headline; Read again only while one is missing, once per press, and a failure keeps the list", async () => {
  const r = await opened("SAMPLE-A", {answers: {news: FX.news_half}}); assert.strictEqual(r.of("news").length, 0); await r.press(btn(r, '[data-action="show-news"]')); assert.strictEqual(r.of("news").length, 1);
  assert.ok(words(r.sec("news")).includes("Positive · Order win · high confidence") && words(r.sec("news")).includes(Model.LABELS_NOTE) && words(r.sec("news")).includes(Model.WAITING_NOTE));
  r.hold.add("news"); const again = () => btn(r, '[data-action="news-again"]'); await r.press(again()); await r.press(again()); assert.strictEqual(r.of("news").length, 2, "one press, one read"); assert.ok(words(r.sec("news")).includes("wins an invented order"), "the list stays while it is read");
  r.held.pop().go(); await settle(); r.hold.clear(); r.deps.Research.news = () => Promise.reject({status: 500}); await r.press(again()); assert.ok(words(r.sec("news")).includes("wins an invented order") && words(r.sec("news")).includes("The news could not be read again."));
  r.deps.Research.news = () => Promise.resolve(clone(FX.news_labelled)); await r.press(again()); assert.ok(!again() && !words(r.sec("news")).includes("could not be read again")); r.stop();
  const n = await opened("SAMPLE-A", {answers: {news: FX.news_unlabelled}}); await n.press(btn(n, '[data-action="show-news"]')); assert.ok(!btn(n, '[data-action="news-again"]') && words(n.sec("news")).includes(Model.UNLABELLED_NOTE)); n.stop();
});
check("holding: never read on open; the text says a press can use a daily login; one read per press; the engine's own figures", async () => {
  const r = await opened("SAMPLE-A"), b = () => btn(r, '[data-action="show-holding"]'); assert.strictEqual(words(r.sec("holding").querySelector("h2")), "Your Groww holding (read-only)"); assert.ok(words(r.sec("holding")).includes("one of Groww's daily logins"));
  r.hold.add("holding"); await r.press(b()); await r.press(b()); assert.strictEqual(r.of("holding").length, 1); r.held.pop().go(); await settle(); r.hold.clear();
  const h = LIVE.holdings.holdings[0], t = words(r.sec("holding")); for (const w of [F.number(h.qty), F.inr(h.avg_price), F.inr(h.value), F.signed(h.pl, "inr").text, F.signed(h.pl_pct, "pct").text]) assert.ok(t.includes(w), w); assert.ok(t.includes("Read from Groww at"));
  await r.press(b()); assert.strictEqual(r.of("holding").length, 2); r.stop();
});
check("holding: not held is said only when the read was good; not linked, an engine error, a failed read and a saved copy each say what they are", async () => {
  const say = async (sym, a) => { const r = await opened(sym, a === undefined ? {} : {answers: {holding: a}}); await r.press(btn(r, '[data-action="show-holding"]')); const t = words(r.sec("holding")); r.stop(); return t; };
  const NOT = "You do not hold this in Groww."; assert.ok((await say("SAMPLE-Z", undefined)).includes(NOT));
  for (const bad of [{__error: 1}, {linked: false}, {linked: true, error: "Groww refused <b>(invented)</b>"}, {}, [], {holdings: "x"}, {linked: true, holdings: [], error: "half read"}]) { const t = await say("SAMPLE-Z", bad); assert.ok(!t.includes(NOT), JSON.stringify(bad)); }
  assert.ok((await say("SAMPLE-Z", {linked: true, error: "Groww refused <b>(invented)</b>"})).includes("Groww refused <b>(invented)</b>")); assert.ok((await say("SAMPLE-Z", {linked: false})).includes("Groww is not linked"));
  const saved = Object.assign(clone(LIVE.holdings), {source: "saved", saved_at: "2026-12-10T15:45:00+05:30", age_trading_days: 3}); const t = await say("SAMPLE-Z", saved); assert.ok(!t.includes(NOT) && t.includes("Not in the holdings saved") && t.includes("not a live read"));
});
check("holding: Live view only, never for a foreign stock, and gone without the service", async () => {
  for (const [sym, o] of [["SAMPLE-A", {account: "practice"}], ["SAMPLEUSA.US", {}], ["SAMPLE-A", {deps: {Portfolio: undefined}}]]) { const r = await opened(sym, o); assert.ok(!r.sec("holding") && !btn(r, '[data-action="show-holding"]'), sym); r.stop(); }
});
check("holding: an answer that lands after the drawer moved to another stock draws nothing", async () => {
  const r = await opened("SAMPLE-A", {hold: ["holding"]}); await r.press(btn(r, '[data-action="show-holding"]')); r.part.open("SAMPLE-B", false); await settle(); r.held.pop().go(); await settle(); assert.ok(!words(r.sec("holding")).includes("Average price")); r.stop();
});
check("without the new parts handed in the drawer draws as before: the seven sections, three ranges, no exchange", async () => {
  const r = await opened("SAMPLE-A", {old: true}); eq(ids(r), ["price", "chart", "figures", "news", "announcements", "insider", "funds"]); eq(r.root().querySelectorAll("button[data-range]").map(words), ["1M", "6M", "1Y"]); eq(r.of("stock")[0], ["stock", "SAMPLE-A"]); eq(r.of("candles")[0], ["candles", "SAMPLE-A", "6M"]); r.stop();
});

// ---- task 7: the exchange and the ranges ------------------------------------------------------------------------------------------------
const ex = (r, x) => btn(r, '[data-exchange="' + x + '"]');
check("exchange: NSE first; BSE reads the stock, the chart and the announcements again and nothing else; every part says its exchange; the address does not change", async () => {
  const r = await opened("SAMPLE-A"); eq([ex(r, "NSE"), ex(r, "BSE")].map((b) => b.getAttribute("aria-pressed")), ["true", "false"]); const hash = r.dom.win.location.hash; r.calls.length = 0;
  await r.press(ex(r, "BSE")); eq(r.calls.map((c) => c.join(" ")).sort(), ["announcements SAMPLE-A BSE", "candles SAMPLE-A 6M BSE", "stock SAMPLE-A BSE"]); assert.strictEqual(r.dom.win.location.hash, hash);
  for (const id of ["price", "chart", "figures", "performance", "technicals", "announcements"]) assert.ok(words(r.sec(id).querySelector("h2")).endsWith("· BSE"), id);
  assert.ok(words(r.sec("price")).includes(F.inr(FX.stock_bse.price.last))); eq([ex(r, "NSE"), ex(r, "BSE")].map((b) => b.getAttribute("aria-pressed")), ["false", "true"]); assert.strictEqual(r.dom.doc.activeElement, ex(r, "BSE")); r.stop();
});
check("exchange: a late answer of the other exchange never draws, in both directions, and the old figures do not stay under the new name", async () => {
  for (const [first, second] of [["NSE", "BSE"], ["BSE", "NSE"]]) {
    const r = await opened("SAMPLE-A"); if (first === "BSE") { await r.press(ex(r, "BSE")); r.clock.t += 61000; }
    r.clock.t += 61000; ["stock", "candles", "announcements"].forEach((n) => r.hold.add(n)); await r.press(ex(r, second)); assert.strictEqual(r.sec("price").getAttribute("data-state"), "loading");
    const late = r.held.splice(0); await r.press(ex(r, first)); const now = r.held.splice(0); now.forEach((h) => h.go()); await settle(); late.forEach((h) => h.go()); await settle();
    const fx = first === "BSE" ? FX.stock_bse : FX.stock_nse; assert.ok(words(r.sec("price")).includes(F.inr(fx.price.last)), first); assert.ok(words(r.sec("price").querySelector("h2")).endsWith(first)); r.stop();
  }
});
check("exchange: the one minute memory is kept per code and exchange", async () => {
  const r = await opened("SAMPLE-A"); await r.press(ex(r, "BSE")); const n = r.calls.length; await r.press(ex(r, "NSE")); assert.strictEqual(r.calls.length, n, "NSE was read less than a minute ago"); assert.ok(words(r.sec("price")).includes(F.inr(FX.stock_nse.price.last)) && words(r.root()).includes("Read at"));
  r.clock.t += 61000; await r.press(ex(r, "BSE")); assert.strictEqual(r.calls.length, n + 3); assert.ok(!words(r.root()).includes("Read at")); r.stop();
});
check("exchange: a .BO code opens on BSE without the switch; a foreign stock has none", async () => {
  const r = await opened("SAMPLE-A.BO"); assert.ok(!ex(r, "NSE")); eq(r.of("stock")[0], ["stock", "SAMPLE-A.BO", "BSE"]); eq(r.of("candles")[0], ["candles", "SAMPLE-A.BO", "6M", "BSE"]); assert.ok(words(r.sec("price").querySelector("h2")).endsWith("BSE") && words(r.root()).includes("This is a BSE code")); r.stop();
  const u = await opened("SAMPLEUSA.US"); assert.ok(!ex(u, "NSE") && !words(u.sec("price").querySelector("h2")).includes("NSE")); u.stop();
});
check("exchange: BSE's own sentence when it refused the server", async () => {
  const say = "none in BSE's newest-filings feed; BSE's full list refused this server, so older filings show on the NSE list";
  const r = await opened("SAMPLE-A", {answers: {announcements: (t, x) => (x === "BSE" ? {ticker: t, exchange: "BSE", announcements: [], error: say} : OLD.announcements)}}); await r.press(ex(r, "BSE")); assert.ok(words(r.sec("announcements")).includes(say)); r.stop();
});
check("ranges: the eight of the engine; 1D names the previous close and draws India time as it is sent; the engine's note is under the chart; focus stays on the button", async () => {
  const lw = fakeLW(), r = await opened("SAMPLE-A", {lw, answers: {candles: (t, k) => (k === "1D" ? FX.candles_day : Object.assign(clone(FX.candles_daily), {note: "An engine note (invented)."}))}}), rg = (x) => btn(r, '[data-range="' + x + '"]');
  eq(r.root().querySelectorAll("button[data-range]").map(words), ["1D", "1W", "1M", "3M", "6M", "1Y", "5Y", "All"]); assert.ok(words(r.sec("chart")).includes("An engine note (invented)."));
  await r.press(rg("1D")); eq(r.of("candles")[1], ["candles", "SAMPLE-A", "1D", "NSE"]); assert.strictEqual(rg("1D").getAttribute("aria-pressed"), "true"); assert.strictEqual(r.dom.doc.activeElement, rg("1D"));
  const c = lw.charts[lw.charts.length - 1]; assert.strictEqual(c.series[0].data[0].time, FX.candles_day.bars[0].time); assert.strictEqual(c.opts.timeScale.timeVisible, true); assert.ok(words(r.sec("chart")).includes("Previous close " + F.inr(FX.candles_day.prev_close)) && words(r.sec("chart")).includes("15 Dec 2026"));
  const bars = FX.candles_day.bars, end = bars[bars.length - 1].close, hue = (x) => x.series[0].o.lineColor || x.series[0].o.color, token = require(path.join(dir, "components", "chart-panel.js")).token;
  assert.ok(end > FX.candles_day.prev_close && end < bars[0].close, "the fixture's day ends over the previous close and under its first price"); assert.strictEqual(hue(c), token("--profit"), "1D: the colour is the day's change");
  await r.press(rg("6M")); assert.ok(!lw.charts[lw.charts.length - 1].box.attrs["aria-label"].includes("previous close"), "no other range is measured from it"); r.stop();
});
check("ranges: pressing back to the range on show drops the one in flight; an empty range keeps the buttons and gives the engine's words", async () => {
  const r = await opened("SAMPLE-A", {answers: {candles: (t, k) => (k === "1D" ? FX.candles_day_none : FX.candles_daily)}}), rg = (x) => btn(r, '[data-range="' + x + '"]');
  r.hold.add("candles"); await r.press(rg("1Y")); await r.press(rg("6M")); r.held.forEach((h) => h.go()); await settle(); assert.strictEqual(rg("6M").getAttribute("aria-pressed"), "true"); r.hold.clear();
  await r.press(rg("1D")); assert.ok(words(r.sec("chart")).includes("no intraday prices (invented)")); await r.press(rg("6M")); assert.ok(!words(r.sec("chart")).includes("no intraday prices")); r.stop();
});

// ---- task 8: candles in the drawer -----------------------------------------------------------------------------------------------------
check("candles: a line to start with; Candles and back read nothing; the choice lasts through a range change and is gone for the next stock", async () => {
  const lw = fakeLW(), r = await opened("SAMPLE-A", {lw}), ty = (x) => btn(r, '[data-type="' + x + '"]'), last = () => lw.charts[lw.charts.length - 1]; eq([ty("line"), ty("candles")].map((b) => b.getAttribute("aria-pressed")), ["true", "false"]); assert.ok(!btn(r, "[data-show]")); const n = r.calls.length;
  await r.press(ty("candles")); assert.strictEqual(r.calls.length, n); assert.strictEqual(last().series[0].kind, "candle"); assert.strictEqual(r.dom.doc.activeElement, ty("candles")); eq(r.root().querySelectorAll("button[data-show]").map(words), ["Averages", "Bollinger", "RSI", "MACD", "Volume"]);
  await r.press(btn(r, '[data-show="macd"]')); await r.press(btn(r, '[data-range="1Y"]')); assert.strictEqual(btn(r, '[data-show="macd"]').getAttribute("aria-pressed"), "true"); assert.strictEqual(last().series[0].kind, "candle");
  await r.press(btn(r, '[data-range="1D"]')); eq(r.root().querySelectorAll("button[data-show]").map(words), ["Volume"]); assert.ok(words(r.sec("chart")).includes("need daily prices"));
  r.part.open("SAMPLE-B", false); await settle(); assert.strictEqual(ty("line").getAttribute("aria-pressed"), "true"); r.stop(); assert.ok(lw.charts.every((c) => c.removed));
});
check("candles: without the chart library there is no choice, and the line chart's words are used", async () => { const r = await opened("SAMPLE-A"); assert.ok(!btn(r, "[data-type]") && words(r.sec("chart")).includes("Chart not available")); r.stop(); });

// ---- task 9: US, UK and Japan stocks ----------------------------------------------------------------------------------------------------
const pick = (r, k) => r.page.querySelector('button[data-market="' + k + '"]'), pressedMarkets = (r) => r.page.querySelectorAll("button[data-market]").map((b) => b.getAttribute("aria-pressed"));
const typeQ = async (r, text) => { const i = r.q('[data-role="lookup-input"]'); i.value = text; r.part.onInput(text); r.flush(); await settle(); return i; };
const usAnswer = (t) => Object.assign(clone(OLD.lookup), {ticker: t, name: "Sample US Company", price: 210.5, currency: "USD", foreign: true, view_only: true, market: "US", market_name: "United States", exchange: "NYSE / Nasdaq", note: Markets.NOTE, position: null});
const NO_WAY = /size|buy|sell|order|approve|practice|dismiss/i;
function walk(root) {   // every control of a part of the page: what it says and where it leads
  const els = root.querySelectorAll("a").concat(root.querySelectorAll("button"), root.querySelectorAll("input"), root.querySelectorAll("select")); assert.ok(els.length > 0);
  for (const e of els) { const at = [words(e), e.getAttribute("href"), e.getAttribute("data-action"), e.getAttribute("data-size-for"), e.getAttribute("data-handoff")].filter(Boolean).join(" "); if (/^https?:/.test(e.getAttribute("href") || "")) continue;   // a headline's own page or the company's: another site, in a new tab
    assert.ok(!NO_WAY.test(at), at); }
  return els.length;
}
check("picker: four real buttons, India pressed on every open and nothing remembered; without the markets handed in, or in Practice, there is no picker", async () => {
  const r = rig(); eq(r.page.querySelectorAll("button[data-market]").map((b) => [b.getAttribute("type"), words(b)]), [["button", "India"], ["button", "US"], ["button", "UK"], ["button", "Japan"]]); eq(pressedMarkets(r), ["true", "false", "false", "false"]);
  await r.press(pick(r, "UK")); eq(pressedMarkets(r), ["false", "false", "true", "false"]); assert.strictEqual(r.dom.doc.activeElement, pick(r, "UK")); r.part.stop(); r.part.start(); r.stop();
  const again = rig(); eq(pressedMarkets(again), ["true", "false", "false", "false"]); again.stop();
  const old = rig({old: true}); assert.ok(!pick(old, "IN")); old.stop(); const p = rig({account: "practice"}); assert.ok(!pick(p, "IN")); p.stop();
});
check("picker: the market goes with the search only when it is not India; typed text gets the market's ending on Look up, and a code that has one keeps it", async () => {
  const r = rig({foreignLookup: usAnswer}); await typeQ(r, "sample"); eq(r.calls, [["search", "sample"]]); r.calls.length = 0;
  await r.press(pick(r, "US")); r.flush(); await settle(); eq(r.calls, [["search", "sample", "US"]], "the text on show is searched in the new market"); eq(r.page.querySelectorAll('[role="option"]').map((o) => o.getAttribute("data-symbol")), FX.search_us.map((m) => m.symbol));
  await typeQ(r, "s"); assert.strictEqual(r.of("search").length, 1, "two characters first");
  await typeQ(r, "aapl"); r.calls.length = 0; await r.press(r.page.querySelector('[data-action="lookup"]')); eq(r.calls, [["lookup", "AAPL.US"]]);
  for (const [k, typed, sent] of [["UK", "vod", "VOD.L"], ["JP", "7203", "7203.T"], ["JP", "vod.l", "VOD.L"], ["IN", "sample-a", "sample-a"]]) { await r.press(pick(r, k)); await typeQ(r, typed); r.calls.length = 0; await r.press(r.page.querySelector('[data-action="lookup"]')); eq(r.calls, [["lookup", sent]]); }
  r.stop();
});
check("picker: a late suggestion of the other market never draws; an empty foreign list does not claim there is no such stock", async () => {
  const r = rig({hold: ["search"]}); await typeQ(r, "sample"); await r.press(pick(r, "US")); r.flush(); await settle(); const [india, us] = r.held; us.go(); await settle(); india.go(); await settle();
  eq(r.page.querySelectorAll('[role="option"]').map((o) => o.getAttribute("data-symbol")), FX.search_us.map((m) => m.symbol)); r.stop();
  const e = rig({answers: {search: []}}); await r.press(pick(e, "US")); await typeQ(e, "nothing"); assert.ok(words(e.page).includes("No match, or the search could not be reached. You can still look up the code.")); await e.press(pick(e, "IN")); e.flush(); await settle(); assert.ok(!words(e.page).includes("could not be reached")); e.stop();
});
check("foreign card: its market, exchange, currency and the engine's note; dollars, no rupee; the one way on is its stock page", async () => {
  const r = rig({foreignLookup: usAnswer}); await r.press(pick(r, "US")); await typeQ(r, "sampleus"); await r.press(r.page.querySelector('[data-action="lookup"]'));
  const card = r.page.querySelector(".rs-stock-card"), t = words(card); for (const w of ["United States", "NYSE / Nasdaq", "USD", "View only", Markets.NOTE, "$210.50"]) assert.ok(t.includes(w), w + ": " + t); assert.ok(!t.includes("₹"));
  eq(card.querySelectorAll("button").map(words), ["Open stock page"]); assert.strictEqual(card.querySelectorAll("a").length, 0); walk(card);
  await r.press(card.querySelector("button")); assert.strictEqual(r.part.isOpen(), true); eq(r.of("stock")[0].slice(0, 2), ["stock", "SAMPLEUS.US"]); r.stop();
});
check("foreign drawer: every control of it, in all three markets, leads to no size, practice order or approval; no rupee sign anywhere", async () => {
  for (const sym of ["SAMPLEUS.US", "SAMPLEUK.L", "SAMPLEJP.T"]) {
    const r = await opened(sym); await r.press(btn(r, '[data-action="show-news"]')); const t = words(r.root()), i = Markets.info(Markets.of(sym)); assert.ok(walk(r.root()) > 8);
    for (const w of [i.name, i.exchange, "View only", Markets.NOTE]) assert.ok(t.includes(w), sym + " " + w); assert.ok(!t.includes("₹"), sym); for (const n of ["holding", "announcements", "insider", "funds"]) assert.ok(!r.of(n).length, n); r.stop();
  }
});

(async () => {
  for (const [name, fn] of checks) { try { await fn(); } catch (e) { failures.push(name + ": " + (e && (only ? e.stack : e.message) || e)); } }
  console.log(JSON.stringify({n: checks.length, failures})); if (failures.length) process.exitCode = 1;
})();
