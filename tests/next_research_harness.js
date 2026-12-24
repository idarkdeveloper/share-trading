// Drives the research service in trading_agent/ui/next/ under Node, with fakes for the network.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_research.py.
const assert = require("assert");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const ResearchService = require(path.join(dir, "services", "research-service.js"));
const ApiClient = require(path.join(dir, "services", "api-client.js"));
const fs = require("fs");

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
function rig() {
  const calls = [];
  return {calls, Api: {get: (p) => (calls.push(["GET", p]), Promise.resolve({})), post: (p, b) => (calls.push(["POST", p, b]), Promise.resolve({}))}};
}
const REFUSED = (e) => e.status === 0 && e.message === "Could not load this.";

check("research service: the routes, GET only, one call each", async () => {
  const r = rig(), S = ResearchService.create(r.Api);
  await S.scorecard(); await S.search("  Sample Company A "); await S.lookup("SAMPLE-A"); await S.stock("sample-a"); await S.candles("SAMPLE-A", "6M");
  await S.news("SAMPLE-A"); await S.announcements("SAMPLE-A&B"); await S.candles("^SAMPLEIDX", "1Y"); await S.lookup("Sample (A) & Co!"); await S.candles("A=B.C", "1M");
  assert.deepStrictEqual(r.calls, [["GET", "/api/scorecard"], ["GET", "/api/search?q=Sample%20Company%20A"], ["GET", "/api/lookup?ticker=SAMPLE-A"],
    ["GET", "/api/stock?ticker=SAMPLE-A&exchange=NSE"], ["GET", "/api/candles?ticker=SAMPLE-A&range=6M"], ["GET", "/api/news?ticker=SAMPLE-A"],
    ["GET", "/api/announcements?ticker=SAMPLE-A%26B&exchange=NSE"], ["GET", "/api/candles?ticker=%5ESAMPLEIDX&range=1Y"], ["GET", "/api/lookup?ticker=Sample%20%28A%29%20%26%20Co%21"],
    ["GET", "/api/candles?ticker=A%3DB.C&range=1M"]]);
});
check("research service: the scorecard gets its own 60-second limit through a client of the same kind; a double without create() is used as it is", async () => {
  const made = [], got = [];
  const Api = {get: () => { throw new Error("the shared client must not be used for the scorecard"); }, post: () => { throw new Error("post"); },
    create: (o) => { made.push(o); return {get: (p) => { got.push(p); return Promise.resolve({}); }}; }};
  await ResearchService.create(Api).scorecard(); assert.deepStrictEqual(made, [{timeoutMs: 60000}]); assert.deepStrictEqual(got, ["/api/scorecard"]);
  const r = rig(); await ResearchService.create(r.Api).scorecard(); assert.deepStrictEqual(r.calls, [["GET", "/api/scorecard"]]);
  const src = fs.readFileSync(path.join(dir, "services", "research-service.js"), "utf8"); assert.ok(/SCORECARD_TIMEOUT_MS = 60000/.test(src));
});
check("research service: candles takes only the eight ranges, spelled as the page spells them; anything else is refused and sends nothing", async () => {
  const r = rig(), S = ResearchService.create(r.Api);
  for (const good of ["1D", "1W", "1M", "3M", "6M", "1Y", "5Y", "All"]) await S.candles("SAMPLE-A", good);
  assert.deepStrictEqual(r.calls.splice(0), ["1D", "1W", "1M", "3M", "6M", "1Y", "5Y", "All"].map((x) => ["GET", "/api/candles?ticker=SAMPLE-A&range=" + x]));
  for (const bad of ["2Y", "ALL", "all", "1d", "10Y", "constructor", "__proto__", "1m", "6m", "", " 1M", "1M ", "1M&x=1", undefined, null, 1, ["1M"]]) await assert.rejects(() => S.candles("SAMPLE-A", bad), REFUSED, String(bad));
  await assert.rejects(() => S.candles("SAMPLE-A"), REFUSED);
  assert.deepStrictEqual(r.calls, []);
});
check("research service: a ticker the engine would refuse is refused and sends nothing", async () => {
  const r = rig(), S = ResearchService.create(r.Api);
  const bad = [undefined, null, 5, {}, [], "", " ", "A B", "A/B", "../x", "A?x=1", "A#b", "A%26B", "x\u0000", "<b>", "é", "A".repeat(26), "A\nB", "A,B", "A_B", "A:B"];
  for (const s of bad) for (const m of ["stock", "news", "announcements"]) await assert.rejects(() => S[m](s), REFUSED, m + JSON.stringify(s));
  for (const s of bad) await assert.rejects(() => S.candles(s, "1M"), REFUSED, JSON.stringify(s));
  assert.deepStrictEqual(r.calls, []);
  await S.stock("A".repeat(25)); assert.strictEqual(r.calls.length, 1);
});
check("research service: search and lookup take 1 to 80 printable characters and refuse the rest", async () => {
  const r = rig(), S = ResearchService.create(r.Api);
  const bad = [undefined, null, 5, {}, [], "", "   ", "x".repeat(81), "\t", "a\nb", "a\u0000b", "a\u007fb", "a\u2028b",
    // what Python's str.isprintable() refuses, which is what the engine refuses: no-break space, other spaces, zero-width, soft hyphen, BOM,
    // a lone surrogate, private-use, unassigned, line and paragraph separators, a tab or newline at an end
    "a\u00a0b", "\u00a0abc", "abc\u00a0", "a\u2003b", "a\u3000b", "a\u200bb", "a\u200db", "a\u00adb", "\ufeffabc", "abc\ufeff", "a\ufeffb", "a\ud800b", "a\ue000b", "a\u0378b",
    "a\u2029b", "a\u0085b", "abc\n", "\tabc", "a\u202eb",
    // "..", "/" and "\" get the same plain refusal, not the client's own path message
    "a..b", "..", "a/b", "/", "a\\b", "../x"];
  for (const s of bad) for (const m of ["search", "lookup"]) await assert.rejects(() => S[m](s), REFUSED, m + JSON.stringify(s));
  assert.deepStrictEqual(r.calls, []);
  await S.lookup("x".repeat(80)); await S.search("x".repeat(80)); await S.lookup("हिन्दी".repeat(13)); await S.lookup("  two  words  ");
  assert.strictEqual(r.calls.length, 4); assert.strictEqual(r.calls[3][1], "/api/lookup?ticker=two%20%20words");
  await assert.rejects(() => S.lookup("x".repeat(81)), REFUSED); assert.strictEqual(r.calls.length, 4);
});
check("research service: ticker and text with \"..\", \"/\" or \"\\\" get the plain refusal, never the client's path message", async () => {
  const seen = [];
  const S = ResearchService.create(ApiClient.create({fetch: (p) => { seen.push(p); return Promise.resolve({ok: true, status: 200, text: () => Promise.resolve("{}")}); }}));
  for (const bad of ["..", "...", "A..B", "..A", "A..", "A/B", "A\\B", "/"]) {
    for (const m of ["stock", "news", "announcements"]) await assert.rejects(() => S[m](bad), REFUSED, m + bad);
    await assert.rejects(() => S.candles(bad, "1M"), REFUSED, "candles " + bad);
    for (const m of ["search", "lookup"]) await assert.rejects(() => S[m](bad), REFUSED, m + bad);
  }
  assert.deepStrictEqual(seen, []);
});
check("research service: every path it builds passes the real client's own path rules", async () => {
  const seen = [];
  const Api = ApiClient.create({fetch: (p) => { seen.push(p); return Promise.resolve({ok: true, status: 200, text: () => Promise.resolve("{}")}); }});
  const S = ResearchService.create(Api);
  await S.scorecard(); await S.search("Sample (Motors) ~ & Co!"); await S.lookup("SAMPLE-A&B"); await S.stock("^SAMPLEIDX"); await S.candles("A=B", "1M"); await S.news("SAMPLE-A&B"); await S.announcements("SAMPLE-A");
  assert.strictEqual(seen.length, 7);
});
check("research service: size never asks for a US, UK or Japan stock (the engine would size its price against rupees)", async () => {
  const r = rig(), S = ResearchService.create(r.Api);
  for (const s of ["SAMPLEUS.US", " sampleuk.l ", "7203.T"]) await assert.rejects(() => S.size(s), REFUSED, s);
  assert.deepStrictEqual(r.calls, []);
  await S.size("SAMPLE.BO"); assert.deepStrictEqual(r.calls, [["GET", "/api/size?ticker=SAMPLE.BO"]]);
});
check("research service: the stock, the chart and the announcements take an exchange, exactly NSE or BSE; left out it is NSE, at the same address as before; anything else sends nothing", async () => {
  const r = rig(), S = ResearchService.create(r.Api);
  await S.stock("SAMPLE-A", "BSE"); await S.candles("SAMPLE-A", "1D", "BSE"); await S.announcements("SAMPLE-A", "BSE"); await S.stock("SAMPLE-A", "NSE"); await S.candles("SAMPLE-A", "6M", "NSE"); await S.announcements("SAMPLE-A", "NSE");
  await S.stock("SAMPLE-A", undefined); await S.candles("SAMPLE-A", "6M", undefined);
  assert.deepStrictEqual(r.calls.splice(0).map((c) => c[1]), ["/api/stock?ticker=SAMPLE-A&exchange=BSE", "/api/candles?ticker=SAMPLE-A&range=1D&exchange=BSE", "/api/announcements?ticker=SAMPLE-A&exchange=BSE",
    "/api/stock?ticker=SAMPLE-A&exchange=NSE", "/api/candles?ticker=SAMPLE-A&range=6M", "/api/announcements?ticker=SAMPLE-A&exchange=NSE", "/api/stock?ticker=SAMPLE-A&exchange=NSE", "/api/candles?ticker=SAMPLE-A&range=6M"]);
  for (const bad of ["nse", "bse", "", " NSE", "BSE ", "MCX", "BO", "NSE&x=1", null, 5, true, ["BSE"], {}, "constructor"]) {
    await assert.rejects(() => S.stock("SAMPLE-A", bad), REFUSED, String(bad)); await assert.rejects(() => S.candles("SAMPLE-A", "6M", bad), REFUSED, String(bad)); await assert.rejects(() => S.announcements("SAMPLE-A", bad), REFUSED, String(bad));
  }
  assert.deepStrictEqual(r.calls, []);
});
check("research service: a search may name a foreign market, exactly US, UK or JP; without one it is the Indian search at the same address as before; anything else sends nothing", async () => {
  const r = rig(), S = ResearchService.create(r.Api);
  await S.search("Sample Company A"); await S.search("sample", undefined); await S.search("sample", "US"); await S.search(" sample co ", "UK"); await S.search("sample", "JP");
  assert.deepStrictEqual(r.calls.splice(0).map((c) => c[1]), ["/api/search?q=Sample%20Company%20A", "/api/search?q=sample", "/api/search?q=sample&market=US", "/api/search?q=sample%20co&market=UK", "/api/search?q=sample&market=JP"]);
  for (const bad of ["IN", "us", "", " US", "USA", "US&x=1", null, 5, true, ["US"], {}, "constructor"]) await assert.rejects(() => S.search("sample", bad), REFUSED, String(bad));
  await assert.rejects(() => S.search("a/b", "US"), REFUSED); assert.deepStrictEqual(r.calls, []);
});
check("research service: the reads that can be slow get their own limit (45 seconds for the stock, the chart and the look-up, 30 for a foreign search); every other read keeps the client's 15", async () => {
  const seen = [], client = (ms) => ({get: (p) => { seen.push([ms, p.replace(/\?.*$/, "")]); return Promise.resolve({}); }, researchPost: (p) => { seen.push([ms, p]); return Promise.resolve({}); }, create: (o) => { assert.deepStrictEqual(Object.keys(o), ["timeoutMs"]); return client(o.timeoutMs); }});
  const S = ResearchService.create(client("shared"));
  await S.stock("SAMPLE-A"); await S.stock("SAMPLE-A", "BSE"); await S.candles("SAMPLE-A", "1D"); await S.lookup("SAMPLE-A"); await S.search("sample", "US");
  assert.deepStrictEqual(seen.splice(0), [[45000, "/api/stock"], [45000, "/api/stock"], [45000, "/api/candles"], [45000, "/api/lookup"], [30000, "/api/search"]]);
  await S.search("sample"); await S.news("SAMPLE-A"); await S.announcements("SAMPLE-A"); await S.size("SAMPLE-A"); await S.costs(5); await S.dismiss(1); await S.restore(1);
  assert.deepStrictEqual(seen.map((x) => x[0]), Array(7).fill("shared")); assert.strictEqual(ApiClient.TIMEOUT_MS, 15000);
  // a refused argument makes no client and sends nothing; a double without create() is used as it is (the routes check above); a slow read that fails is asked once
  seen.length = 0; await assert.rejects(() => S.stock("a b"), REFUSED); await assert.rejects(() => S.lookup(""), REFUSED); assert.deepStrictEqual(seen, []);
  let tries = 0; const err = {status: 0, message: "The engine did not answer in time."}, F = ResearchService.create({get: () => { throw new Error("the shared client"); }, create: () => ({get: () => { tries++; return Promise.reject(err); }})});
  await assert.rejects(() => F.stock("SAMPLE-A"), (e) => e === err); assert.strictEqual(tries, 1);
});
check("research service: failures come back untouched, once", async () => {
  const err = {status: 500, message: "boom"}, calls = [];
  const S = ResearchService.create({get: (p) => (calls.push(p), Promise.reject(err)), post: () => { throw new Error("post"); }});
  await assert.rejects(() => S.scorecard(), (e) => e === err); assert.strictEqual(calls.length, 1);
  assert.ok(!Object.keys(S).some((k) => /post|send|approve/i.test(k)));
});

// ======================= the page model and the page (stage 6, task 5): recommendations, track record, recent runs =========================
const Loader = require(path.join(dir, "state", "loader.js"));
const Format = require(path.join(dir, "components", "format.js"));
Format.requireClock(true);   // a time label made with no clock (undefined) fails the harness; only an explicit null means "no clock: the full date"
const Model = require(path.join(dir, "pages", "research-model.js"));
const Permission = require(path.join(dir, "pages", "permission.js"));
const ResearchPage = require(path.join(dir, "pages", "research.js"));
const AnalysisCard = require(path.join(dir, "components", "analysis-card.js"));
const FIXTURE = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "research.json"), "utf8"));
const clone = (v) => JSON.parse(JSON.stringify(v));
const ok = (data) => ({ok: true, data: clone(data)});
const bad = (status, message) => ({ok: false, status, message});
const NOW = Date.parse("2026-12-15T05:00:30Z");   // 10:30 IST, when the fixture was made
const MARKER = {at: "2026-12-12T00:00:00+00:00", deals: []};
const recsOf = (over, marker) => Model.recommendations({state: ok(Object.assign(clone(FIXTURE.state), over && over.state)), approvals: over && over.approvals || ok(FIXTURE.approvals)}, marker === undefined ? MARKER : marker, NOW);
const trackOf = (sc) => Model.track({scorecard: sc === undefined ? ok(FIXTURE.scorecard) : sc}, NOW);
const runsOf = (st) => Model.runs({state: st === undefined ? ok(FIXTURE.state) : st}, NOW);
const cardOf = (m, sym, action) => m.cards.concat(m.dismissed).filter((c) => c.symbol === sym && (!action || c.call === action))[0];
const callOf = (m, sym, action) => m.calls.filter((c) => c.symbol === sym && (!action || c.call === action));

check("research fixture: invented names only, every route's answer present", () => {
  assert.deepStrictEqual(Object.keys(FIXTURE).sort(), ["approvals", "scorecard", "scorecard_empty", "state", "state_empty"]);
  const text = JSON.stringify(FIXTURE);
  for (const m of text.match(/SAMPLE-[A-Z]\b|Sample [A-Z][a-z]+ [A-Za-z]+/g)) assert.ok(/^SAMPLE-[A-F]$|^Sample Investor (One|Two)$/.test(m), m);
});

// ---- recommendations ------------------------------------------------------------------------------------------------------------
check("recommendations: five separate things per card; the filters row says why it has no result; confidence is the engine's word", () => {
  const m = recsOf();
  assert.strictEqual(m.state, "ready"); assert.strictEqual(m.cards.length, 8);
  for (const c of m.cards) {
    assert.strictEqual(c.order, ["BUY", "SELL"].includes(c.call) && c.symbol !== "PORTFOLIO" ? "Not linked by the engine: see Deals and orders" : "No order: not a buy or sell");
    assert.deepStrictEqual(c.filters, {note: c.call === "BUY" ? "Not recorded with the call" : "Not a buy"});
    assert.strictEqual(c.permission, ["BUY", "SELL"].includes(c.call) && c.symbol !== "PORTFOLIO" ? "No order is placed in this mode" : "No order: not a buy or sell");
    assert.ok(["buy", "sell", "watch", "hold"].map((x) => x.toUpperCase()).includes(c.call), c.call);
    assert.ok(c.confidence === undefined || ["low", "medium", "high"].includes(c.confidence), String(c.confidence));
    const html = AnalysisCard.html(c); assert.ok(c.call === "BUY" ? /Buy filters<\/dt><dd>Not recorded with the call<\/dd>/.test(html) : /Buy filters<\/dt><dd>Not a buy<\/dd>/.test(html), html);
  }
  const a = cardOf(m, "SAMPLE-A", "BUY"); assert.strictEqual(a.reason, "Sample Investor One bought SAMPLE-A; you hold none"); assert.strictEqual(a.confidence, "high");
  assert.ok(AnalysisCard.html(a).includes("<dt>Confidence</dt><dd>high</dd>"));
  assert.ok(a.why.startsWith("An invented reason.") && a.why.includes("The risk is a broad fall."), "the reasoning is carried whole");
});
check("recommendations: no number is ever a confidence, and a missing one is not a made-up one", () => {
  const st = clone(FIXTURE.state);
  [0.8, 80, "", "  ", null, undefined, NaN, {}, ["high"]].forEach((v, i) => { st.recommendations[i].confidence = v; });
  const m = Model.recommendations({state: ok(st), approvals: ok(FIXTURE.approvals)}, null, NOW);
  m.cards.slice(0, 9).forEach((c) => assert.strictEqual(c.confidence, undefined));
  assert.ok(/Not supplied/.test(AnalysisCard.html(m.cards[0])) && !/0\.8|>80</.test(AnalysisCard.html(m.cards[0])));
  const src = fs.readFileSync(path.join(dir, "pages", "research-model.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/confidence\s*[*+\-\/]|Math\.round\([^)]*confidence|\.toFixed\([^)]*\)[^;]*confidence/.test(src));
});
check("recommendations: isNew is only a later time than the marker's; no marker, a broken marker or a bad time is never new", () => {
  const m = recsOf();
  assert.deepStrictEqual(m.cards.map((c) => [c.symbol, c.isNew]), [["SAMPLE-C", true], ["PORTFOLIO", true], ["SAMPLE-E", false], ["SAMPLE-B", false], ["SAMPLE-F", false], ["SAMPLE-A", false], ["SAMPLE-C", false], ["SAMPLE-A", false]]);
  const edge = recsOf(undefined, {at: "2026-12-14T04:00:00+00:00", deals: []}); assert.ok(edge.cards.every((c) => c.isNew === false), "the same instant is not later");
  assert.ok(recsOf(undefined, {at: "2026-12-14T03:59:59+00:00", deals: []}).cards[0].isNew);
  for (const mk of [null, {}, {at: 5}, {at: "not a time"}, {at: "2026-12-12T00:00:00", deals: []}, "x", []]) assert.ok(recsOf(undefined, mk).cards.every((c) => c.isNew === false), JSON.stringify(mk));
  const odd = clone(FIXTURE.state); odd.recommendations[0].at = "yesterday"; odd.recommendations[1].at = undefined;
  const o = Model.recommendations({state: ok(odd), approvals: ok(FIXTURE.approvals)}, MARKER, NOW); assert.ok(!o.cards[0].isNew && !o.cards[1].isNew); assert.strictEqual(o.cards[0].made, "time not known");
});
check("recommendations: times are IST with the page clock", () => {
  const m = recsOf(); assert.strictEqual(cardOf(m, "SAMPLE-C", "SELL").made, "14 Dec, 09:30 IST");
  assert.strictEqual(Model.recommendations({state: ok(FIXTURE.state), approvals: ok(FIXTURE.approvals)}, null, Date.parse("2026-12-14T12:00:00Z")).cards[0].made, "09:30 IST");
});
check("recommendations: the dismissed one is only in dismissed, with the exact note", () => {
  const m = recsOf(); assert.strictEqual(m.dismissed.length, 1); assert.strictEqual(m.dismissed[0].symbol, "SAMPLE-D");
  assert.ok(m.cards.every((c) => c.symbol !== "SAMPLE-D"));
  assert.strictEqual(m.dismissedNote, "Dismiss and restore could not be loaded on this page.");
  const st = clone(FIXTURE.state); st.recommendations.forEach((r) => { r.dismissed = true; });
  const all = Model.recommendations({state: ok(st), approvals: ok(FIXTURE.approvals)}, null, NOW); assert.strictEqual(all.state, "ready"); assert.deepStrictEqual(all.cards, []); assert.strictEqual(all.note, "No open recommendations.");
  const odd = clone(FIXTURE.state); odd.recommendations[0].dismissed = "yes"; assert.strictEqual(Model.recommendations({state: ok(odd), approvals: ok(FIXTURE.approvals)}, null, NOW).cards.length, 8, "only a real true hides one");
});
check("recommendations: the size is rupees for INR, the number and code otherwise, left out at 0, Not available when missing", () => {
  const m = recsOf();
  assert.strictEqual(cardOf(m, "SAMPLE-A", "BUY").size, "Suggested size ₹25,000"); assert.strictEqual(cardOf(m, "SAMPLE-E").size, "Suggested size ₹30,000");
  assert.strictEqual(cardOf(m, "SAMPLE-A", "HOLD").size, null); assert.strictEqual(cardOf(m, "PORTFOLIO").size, null);
  const st = clone(FIXTURE.state), r = st.recommendations;
  r[0].currency = "USD"; r[0].suggested_notional_usd = 1234.5; r[1].suggested_notional_usd = null; r[2].suggested_notional_usd = "25000"; r[3].suggested_notional_usd = NaN; r[4].currency = undefined; r[4].suggested_notional_usd = 7;
  const o = Model.recommendations({state: ok(st), approvals: ok(FIXTURE.approvals)}, null, NOW).cards;
  assert.deepStrictEqual(o.slice(0, 5).map((c) => c.size), ["Suggested size 1,234.5 USD", "Suggested size Not available", "Suggested size Not available", "Suggested size Not available", "Suggested size 7 (currency not known)"]);
});
check("recommendations: sources are the investor and the deals made on or before the call's India day; later and undated deals are listed apart, all inputs to research", () => {
  const m = recsOf(), first = cardOf(m, "SAMPLE-A", "BUY");   // the 1 Sep call; the 28 Aug deal came before it, the 20 Nov and 12 Dec deals after
  assert.deepStrictEqual(first.sources, [{kind: "prompt", text: "Prompted by Sample Investor One's deal"}, {kind: "deal", text: "Sample Investor One · Purchase · 800 sh @ ₹95 <i>big</i> · 28 Aug 2026"}]);
  assert.deepStrictEqual(first.laterDeals.map((d) => d.text), ["Sample Investor One · Purchase · 1000 sh @ ₹100 · 12 Dec 2026", "Sample Investor One · Purchase · 400 sh @ ₹98 · 20 Nov 2026"]);
  assert.deepStrictEqual(first.undatedDeals, []);
  const hold = cardOf(m, "SAMPLE-A", "HOLD"); assert.strictEqual(hold.sources.length, 1); assert.strictEqual(hold.laterDeals.length, 2);
  const e = cardOf(m, "SAMPLE-E"); assert.deepStrictEqual(e.sources, [{kind: "prompt", text: "Prompted by Sample Investor Two's deal"}]); assert.strictEqual(e.laterDeals.length, 1, "the 12 Dec deal is after the 10 Dec call");
  const b = cardOf(m, "SAMPLE-B"); assert.deepStrictEqual([b.sources.length, b.laterDeals.length], [1, 0]);
  const p = cardOf(m, "PORTFOLIO"); assert.deepStrictEqual([p.sources, p.laterDeals, p.undatedDeals], [[], [], []]); assert.strictEqual(p.lookup, null); assert.strictEqual(p.note, true); assert.strictEqual(first.note, false);
  assert.strictEqual(first.lookup, "SAMPLE-A");
  // the same India day counts as before; the call's day is its India day (an evening UTC call is already the next day in India)
  const mk = (at, date, extra) => { const st = clone(FIXTURE.state); st.recommendations = [{at, action: "buy", ticker: "SAMPLE-A", headline: "h", rationale: "r", confidence: "low", suggested_notional_usd: 0, currency: "INR", investor: "", index: 0}];
    st.deals = [Object.assign({investor: "Sample Investor One", ticker: "SAMPLE-A", transaction: "Purchase", size: "1 sh", transaction_date: date, report_date: "2026-12-01"}, extra)]; return Model.recommendations({state: ok(st), approvals: ok(FIXTURE.approvals)}, null, NOW).cards[0]; };
  assert.strictEqual(mk("2026-09-01T04:00:00+00:00", "2026-09-01").sources.length, 1, "the same day is a source");
  assert.strictEqual(mk("2026-09-01T04:00:00+00:00", "2026-09-02").laterDeals.length, 1);
  assert.strictEqual(mk("2026-09-01T20:00:00+00:00", "2026-09-02").sources.length, 1, "20:00 UTC on 1 Sep is 01:30 IST on 2 Sep");
  assert.strictEqual(mk("2026-09-01T20:00:00+00:00", "2026-09-01").sources.length, 1);
  assert.strictEqual(mk("2026-09-01T04:00:00+00:00", "", {report_date: "2026-08-30"}).sources.length, 1, "no transaction date: the report date");
  assert.strictEqual(mk("2026-09-01T04:00:00+00:00", undefined, {report_date: "2026-09-05"}).laterDeals.length, 1);
  for (const bad of ["not a date", "2026-02-30", "01/09/2026", "2026-09-01T00:00:00"]) { const c = mk("2026-09-01T04:00:00+00:00", bad); assert.deepStrictEqual([c.sources.length, c.laterDeals.length, c.undatedDeals.length], [0, 0, 1], bad); assert.ok(c.undatedDeals[0].text.endsWith("date not known")); }
  const nodate = mk("2026-09-01T04:00:00+00:00", undefined, {report_date: undefined}); assert.strictEqual(nodate.undatedDeals.length, 1);
  const unknownCall = mk("not a time", "2026-09-01"); assert.deepStrictEqual([unknownCall.sources.length, unknownCall.undatedDeals.length], [0, 1], "a call with no usable time cannot place a deal before it");
  const st = clone(FIXTURE.state); st.deals = Array.from({length: 12}, (_, i) => ({investor: "Sample Investor One", ticker: "sample-a", transaction: "Purchase", size: "1 sh", transaction_date: "2026-08-1" + (i % 10)})); st.recommendations[8].investor = "";
  const many = cardOf(Model.recommendations({state: ok(st), approvals: ok(FIXTURE.approvals)}, null, NOW), "SAMPLE-A", "BUY"); assert.strictEqual(many.sources.length, 9);
  assert.strictEqual(many.sources[8].text, "and 4 more disclosed deals on this share");
  st.deals = [{ticker: "SAMPLE-A"}, null, 5, {investor: "x"}]; const rough = cardOf(Model.recommendations({state: ok(st), approvals: ok(FIXTURE.approvals)}, null, NOW), "SAMPLE-A", "BUY");
  assert.strictEqual(rough.undatedDeals[0].text, "Not available · Not available · Not available · date not known");
});

check("recommendations: the permission line follows the engine's mode for a buy or sell and says no order for anything else", () => {
  const st = (over) => { const o = clone(FIXTURE.state); Object.assign(o.settings, over && over.settings); if (over && over.halt) o.halt = over.halt; return ok(o); };
  const ap = (o) => ok(o);
  const modes = {   // [state, approvals, the line a buy or sell gets]
    recommend: [st(), ap({on: false}), "No order is placed in this mode"],
    "recommend-live": [st({settings: {real_orders_persisted: true}}), ap({on: false}), "No order is placed in this mode"],
    practice: [st({settings: {auto_trade_persisted: true}}), ap({on: false}), "Practice order only"],
    dry: [st(), ap({on: true, mode: "dry", open: []}), "Needs your approval"],
    approve: [st(), ap({on: true, mode: "live", open: []}), "Needs your approval"],
    auto: [st({settings: {auto_trade_persisted: true, real_orders_persisted: true}}), ap({on: false}), "The agent may place it"],
    stopped: [st({halt: {at: "x"}}), ap({on: false}), "Trading is stopped"],
    unknown: [st(), bad(500, "x"), "Not known"]};
  for (const [name, [state, approvals, line]] of Object.entries(modes)) {
    assert.strictEqual(Permission.text(state, approvals), line, name + " (no call: the mode's own line)");
    for (const [action, ticker, want] of [["buy", "SAMPLE-A", line], ["sell", "SAMPLE-A", line], ["BUY", "sample-a", line], ["watch", "SAMPLE-A", "No order: not a buy or sell"], ["hold", "SAMPLE-A", "No order: not a buy or sell"],
      ["buy", "PORTFOLIO", "No order: not a buy or sell"], ["sell", "portfolio", "No order: not a buy or sell"], ["watch", "PORTFOLIO", "No order: not a buy or sell"], ["buy", "", "No order: not a buy or sell"], ["buy", undefined, "No order: not a buy or sell"], [undefined, "SAMPLE-A", "No order: not a buy or sell"], ["maybe", "SAMPLE-A", "No order: not a buy or sell"]])
      assert.strictEqual(Permission.text(state, approvals, {action, ticker}), want, name + " " + action + " " + ticker);
    const m = Model.recommendations({state: state, approvals: approvals}, null, NOW);
    assert.deepStrictEqual(m.cards.map((c) => c.permission), m.cards.map((c) => (["BUY", "SELL"].includes(c.call) && c.symbol !== "PORTFOLIO" ? line : "No order: not a buy or sell")), name + " on the page's cards");
  }
  assert.strictEqual(Permission.text(), "Not known"); assert.strictEqual(Permission.text(bad(0, "x"), undefined), "Not known");
  assert.ok(!/PERMISSION|interpret\(/.test(fs.readFileSync(path.join(dir, "pages", "overview-model.js"), "utf8")), "one copy of the line");
  // the Overview's own cards say the same for a watch or hold, and are unchanged for a buy
  const OV = require(path.join(dir, "pages", "overview-model.js")), fxo = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "overview-live.json"), "utf8")), raw = {};
  for (const k of Object.keys(fxo)) raw[k] = ok(fxo[k]);
  raw.state.data.recommendations = [{at: "2026-12-15T02:00:00+00:00", action: "watch", ticker: "SAMPLE-A", headline: "h", rationale: "r", confidence: "low", investor: "", index: 2}, raw.state.data.recommendations[0]];
  assert.deepStrictEqual(OV.build(raw, NOW, null).latest.map((c) => c.permission), ["No order: not a buy or sell", "Needs your approval"]);
});

check("recommendations: errors and empty states", () => {
  for (const st of [bad(500, "x"), bad(0, "Could not load this."), undefined, null, ok({}), ok({recommendations: "x"}), {ok: true, data: []}]) {
    const m = Model.recommendations({state: st}, null, NOW); assert.strictEqual(m.state, "error", JSON.stringify(st)); assert.strictEqual(m.message, "Could not load this. Try again."); assert.deepStrictEqual(m.cards, []);
  }
  assert.strictEqual(Model.recommendations(undefined, null, NOW).state, "error");
  const e = Model.recommendations({state: ok(FIXTURE.state_empty), approvals: ok(FIXTURE.approvals)}, null, NOW); assert.strictEqual(e.state, "empty"); assert.strictEqual(e.message, "No recommendations yet.");
  const hostile = clone(FIXTURE.state); hostile.recommendations = [null, 5, "x", [], {action: "buy"}]; const h = Model.recommendations({state: ok(hostile), approvals: ok(FIXTURE.approvals)}, null, NOW);
  assert.strictEqual(h.cards.length, 1); const html = AnalysisCard.html(h.cards[0]); assert.ok(/Not available/.test(html) && !/undefined|NaN|null/.test(html));
});
check("recommendations: the header reads the engine's own read time and the newest run's time, with no invented threshold", () => {
  const m = recsOf(); assert.strictEqual(m.readLine, "Read at 10:30 IST"); assert.strictEqual(m.agentLine, "Last agent run 10:00 IST");
  assert.strictEqual(Model.recommendations({state: ok(FIXTURE.state), approvals: ok(FIXTURE.approvals)}, null, NOW + 3600e3 * 5).readLine, "Read at 15 Dec, 10:30 IST".replace("15 Dec, ", Format.ist("2026-12-15T05:00:00+00:00", NOW + 3600e3 * 5).includes("15 Dec") ? "15 Dec, " : ""), "an old read is still just its time");
  const no = clone(FIXTURE.state); no.now = "x"; assert.strictEqual(Model.recommendations({state: ok(no), approvals: ok(FIXTURE.approvals)}, null, NOW).readLine, "Read at: time not known");
  const runs = (r) => { const o = clone(FIXTURE.state); o.runs = r; return Model.recommendations({state: ok(o), approvals: ok(FIXTURE.approvals)}, null, NOW).agentLine; };
  assert.strictEqual(runs([]), "Last agent run: none recorded"); assert.strictEqual(runs([{at: "x"}, {}]), "Last agent run: time not known");
  assert.strictEqual(runs([{at: "2026-12-14T04:30:00+00:00"}, {at: "2026-12-15T02:30:00+00:00"}, {at: "bad"}]), "Last agent run 08:00 IST", "the newest by time, whatever the order");
  const o = clone(FIXTURE.state); delete o.runs; assert.strictEqual(Model.recommendations({state: ok(o), approvals: ok(FIXTURE.approvals)}, null, NOW).agentLine, "Last agent run: time not known");
});

check("recommendations: the model never changes what it is given", () => {
  const raw = {state: ok(FIXTURE.state), approvals: ok(FIXTURE.approvals)}, before = JSON.stringify(raw), mk = clone(MARKER);
  Model.recommendations(raw, mk, NOW); Model.runs(raw, NOW); assert.strictEqual(JSON.stringify(raw), before); assert.deepStrictEqual(mk, MARKER);
  const sc = {scorecard: ok(FIXTURE.scorecard)}, b2 = JSON.stringify(sc); Model.track(sc, NOW); assert.strictEqual(b2, JSON.stringify(sc));
});

// ---- the track record -------------------------------------------------------------------------------------------------------------
check("track: the headline is counts only and reads as the plan words", () => {
  const m = trackOf(); assert.strictEqual(m.state, "ready");
  assert.strictEqual(m.headline, "2 of 3 scored calls right at 20 days · 8 calls in all");   // SAMPLE-A buy and the first SAMPLE-C sell are right; SAMPLE-B (buy, below cost) is wrong; the later sell and the rest are not scored at 20
  const none = clone(FIXTURE.scorecard); none.rows.forEach((r) => { r.correct = {"5": null, "20": null, "60": null}; });
  assert.strictEqual(trackOf(ok(none)).headline, "No scored calls at 20 days yet · 8 calls in all");
});
check("track: calls in all is the engine's own count; a PORTFOLIO note never takes deals as sources", () => {
  const s = clone(FIXTURE.scorecard); s.summary.recommendations = 99; assert.ok(trackOf(ok(s)).headline.endsWith("· 99 calls in all"));
  const st = clone(FIXTURE.state); st.deals.push({investor: "Sample Investor One", ticker: "PORTFOLIO", transaction: "Purchase", size: "1 sh", transaction_date: "2026-01-01"});
  const p = cardOf(Model.recommendations({state: ok(st), approvals: ok(FIXTURE.approvals)}, null, NOW), "PORTFOLIO"); assert.deepStrictEqual([p.sources, p.laterDeals, p.undatedDeals], [[], [], []]);
});
check("track: a buy that beat its index but not its cost is Failed, with a positive return present and nothing green", () => {
  const b = FIXTURE.scorecard.rows.filter((r) => r.ticker === "SAMPLE-B")[0];
  assert.ok(b.returns["20"] > 0 && b.excess["20"] > 0 && b.correct["20"] === false, "the fixture is the state the engine produced");
  const m = trackOf(), c = callOf(m, "SAMPLE-B")[0];
  assert.deepStrictEqual(c.verdict, {word: "Failed", text: "Failed: wrong at 20 days", tone: "loss"});
  assert.ok(c.horizons.every((h) => h.tone !== "profit"), "a failed call's figures are not green: " + JSON.stringify(c.horizons));
  assert.strictEqual(c.horizons[1].text, "▲ +0.61%"); assert.strictEqual(c.horizons[2].text, "Pending");
});
check("track: every verdict is the spec's word, judged at the longest horizon with a true or false", () => {
  const m = trackOf();
  assert.deepStrictEqual(callOf(m, "SAMPLE-A", "Buy")[0].verdict, {word: "Passed", text: "Passed: right at 60 days", tone: "profit"});
  assert.strictEqual(callOf(m, "SAMPLE-C", "Sell").filter((c) => c.made.includes("3 Sep"))[0].verdict.text, "Passed: right at 60 days");
  assert.strictEqual(callOf(m, "SAMPLE-A", "Hold")[0].verdict.text, "Not evaluated: watch or hold"); assert.strictEqual(callOf(m, "SAMPLE-D")[0].verdict.text, "Not evaluated: watch or hold");
  assert.deepStrictEqual(callOf(m, "SAMPLE-F")[0].verdict, {word: "Not evaluated", text: "Not evaluated: price history could not be read", tone: "none", detail: "RuntimeError: no price history (invented) <script>x</script>"});
  assert.deepStrictEqual(callOf(m, "SAMPLE-E")[0].verdict, {word: "Incomplete", text: "Incomplete: too recent", tone: "warning"});
  const noDay = callOf(m, "SAMPLE-C", "Sell").filter((c) => c.made.includes("14 Dec"))[0].verdict; assert.deepStrictEqual(noDay, {word: "Incomplete", text: "Incomplete: too recent", tone: "warning"}, "the engine's own 'no trading day yet' is too recent");
  assert.strictEqual(Model.TOO_RECENT_ERROR, "no trading day after the recommendation yet");
  const one = clone(FIXTURE.scorecard); const row = one.rows[0]; row.correct = {"5": true, "20": null, "60": null}; assert.strictEqual(trackOf(ok(one)).calls.filter((c) => c.symbol === "SAMPLE-A" && c.call === "Buy")[0].verdict.text, "Passed: right at 5 days");
  row.correct = {"5": true, "20": false, "60": null}; assert.strictEqual(trackOf(ok(one)).calls.filter((c) => c.symbol === "SAMPLE-A" && c.call === "Buy")[0].verdict.text, "Failed: wrong at 20 days");
  row.correct = {"5": false, "20": false, "60": true}; row.excess = {"5": -0.5, "20": -0.5, "60": 0.5}; assert.strictEqual(trackOf(ok(one)).calls.filter((c) => c.symbol === "SAMPLE-A" && c.call === "Buy")[0].verdict.word, "Passed");
  row.correct = {"5": null, "20": null, "60": null}; row.error = "KeyError: 'x'"; const e = trackOf(ok(one)).calls.filter((c) => c.symbol === "SAMPLE-A" && c.call === "Buy")[0].verdict; assert.strictEqual(e.text, "Not evaluated: price history could not be read"); assert.strictEqual(e.detail, "KeyError: 'x'");
  const words = new Set(m.calls.map((c) => c.verdict.word)); for (const w of words) assert.ok(["Passed", "Failed", "Incomplete", "Not evaluated"].includes(w), w);
});
check("track: the colour says whether the call was right (the engine's correct), the arrow shows the direction; the summary's means are neutral", () => {
  const m = trackOf(), b = callOf(m, "SAMPLE-B")[0], a = callOf(m, "SAMPLE-A", "Buy")[0], c = callOf(m, "SAMPLE-C", "Sell").filter((x) => x.made.includes("3 Sep"))[0];
  assert.deepStrictEqual(b.horizons.map((h) => [h.text[0], h.tone]), [["▼", "loss"], ["▲", "loss"], ["P", "none"]], "up but wrong is red, never green");
  assert.ok(a.horizons.every((h) => h.tone === "profit")); assert.deepStrictEqual(c.horizons.map((h) => [h.text[0], h.tone]), [["▲", "loss"], ["▼", "profit"], ["▼", "profit"]], "a sell that fell is right and green; one that rose in the first week was wrong");
  assert.ok(callOf(m, "SAMPLE-D")[0].horizons.every((h) => h.tone === "none") && callOf(m, "SAMPLE-A", "Hold")[0].horizons.every((h) => h.tone === "none"), "an unscored call has no colour");
  assert.ok(callOf(m, "SAMPLE-E")[0].horizons.every((h) => h.tone === "none"));
  assert.ok(m.table.every((r) => r.mean.tone === "none"), "a mean of excess is not a verdict");
  const s = clone(FIXTURE.scorecard); s.rows[0].correct = {"5": "yes", "20": 1, "60": undefined}; assert.ok(trackOf(ok(s)).calls.filter((x) => x.symbol === "SAMPLE-A" && x.call === "Buy")[0].horizons.every((h) => h.tone === "none"), "only a real true or false colours");
});

check("track: verdicts follow the engine's correct flag, never the sign of a return", () => {
  const s = clone(FIXTURE.scorecard), r = s.rows[0];
  r.returns = {"5": -0.5, "20": -0.5, "60": -0.5}; r.excess = {"5": -0.5, "20": -0.5, "60": -0.5}; r.correct = {"5": true, "20": true, "60": true};
  assert.strictEqual(trackOf(ok(s)).calls.filter((c) => c.symbol === "SAMPLE-A" && c.call === "Buy")[0].verdict.word, "Passed");
  r.returns = {"5": 0.5, "20": 0.5, "60": 0.5}; r.excess = {"5": 0.5, "20": 0.5, "60": 0.5}; r.correct = {"5": false, "20": false, "60": false};
  assert.strictEqual(trackOf(ok(s)).calls.filter((c) => c.symbol === "SAMPLE-A" && c.call === "Buy")[0].verdict.word, "Failed");
  r.correct = {"5": "yes", "20": 1, "60": undefined}; r.error = null; assert.strictEqual(trackOf(ok(s)).calls.filter((c) => c.symbol === "SAMPLE-A" && c.call === "Buy")[0].verdict.word, "Incomplete", "only a real true or false counts");
});
check("track: the table is the engine's own aggregates; mean excess is a signed fraction, Right a fraction, Expectancy in R", () => {
  const m = trackOf(), t = m.table;
  assert.deepStrictEqual(t.map((r) => r.call + " " + r.after), ["Buy 5 days", "Buy 20 days", "Buy 60 days", "Sell 5 days", "Sell 20 days", "Sell 60 days", "Watch 5 days", "Watch 20 days", "Watch 60 days", "Hold 5 days", "Hold 20 days", "Hold 60 days"]);
  const by = FIXTURE.scorecard.summary.by_action, b20 = t[1];
  assert.strictEqual(b20.n, "2"); assert.strictEqual(b20.mean.text, Format.signed(by.buy["20"].mean_excess, "pct").text); assert.strictEqual(b20.right, Format.pct(by.buy["20"].hit_rate));
  assert.ok(/^[+−]\d+\.\d\dR$/.test(b20.expectancy), b20.expectancy); assert.strictEqual(t[6].right, "Not scored"); assert.strictEqual(t[6].expectancy, "Not available");
  const s = clone(FIXTURE.scorecard); s.summary.by_action = {buy: {"20": {n: 3, mean_excess: 0.0123, hit_rate: 0.5, expectancy_r: 0.4}}, sell: {"5": {n: 1, mean_excess: -0.02, hit_rate: 0, expectancy_r: -0.25}, "20": {n: 0, mean_excess: null, expectancy_r: 0}}};
  const q = trackOf(ok(s)).table; assert.strictEqual(q[0].mean.text, "▲ +1.23%"); assert.strictEqual(q[0].expectancy, "+0.40R"); assert.strictEqual(q[0].right, "50.00%");
  assert.strictEqual(q[1].mean.text, "▼ −2.00%"); assert.strictEqual(q[1].expectancy, "−0.25R"); assert.strictEqual(q[1].right, "0.00%", "a 0 hit rate is a real figure");
  assert.strictEqual(q[2].mean.text, "Not available"); assert.strictEqual(q[2].expectancy, "0.00R"); assert.strictEqual(q[2].n, "0");
  s.summary.by_action = {}; const e = trackOf(ok(s)); assert.deepStrictEqual(e.table, []); assert.strictEqual(e.tableNote, "Nothing is old enough to score yet.");
});
check("track: per-call figures are the engine's excess, Pending when null, Not available when absent; newest call first", () => {
  const m = trackOf(), a = callOf(m, "SAMPLE-A", "Buy")[0];
  assert.deepStrictEqual(a.horizons.map((h) => h.label), ["5 days", "20 days", "60 days"]);
  assert.deepStrictEqual(a.horizons.map((h) => h.text), FIXTURE.scorecard.rows[0].excess["5"] === undefined ? [] : ["5", "20", "60"].map((k) => Format.signed(FIXTURE.scorecard.rows[0].excess[k], "pct").text));
  assert.deepStrictEqual(callOf(m, "SAMPLE-E")[0].horizons.map((h) => h.text), ["Pending", "Pending", "Pending"]); assert.deepStrictEqual(callOf(m, "SAMPLE-F")[0].horizons.map((h) => h.text), ["Not available", "Not available", "Not available"]);
  assert.deepStrictEqual(m.calls.map((c) => c.index), [8, 6, 5, 4, 3, 2, 1, 0].filter((i) => i !== 7)); assert.strictEqual(callOf(m, "SAMPLE-D")[0].dismissed, true);
  assert.strictEqual(callOf(m, "SAMPLE-A", "Buy")[0].made, "1 Sep, 09:30 IST");
});
check("track: notes carry the engine's own words and counts", () => {
  const m = trackOf(); assert.deepStrictEqual(m.notes, ["Compared with: own index fund.", "3 calls have no figures yet (too recent, or no price history)."]);
  const s = clone(FIXTURE.scorecard); s.summary.pending = 1; s.summary.assumed_membership = 2; s.summary.unknown_membership = 1; s.summary.membership_warnings = ["a warning in the engine's words", ""];
  s.summary.benchmark = "^NSEI"; assert.strictEqual(trackOf(ok(s)).notes[0], "Compared with: ^NSEI index.");
  s.summary.benchmark = "own index fund";
  assert.deepStrictEqual(trackOf(ok(s)).notes.slice(1), ["1 call has no figures yet (too recent, or no price history).", "2 calls were scored against an index whose membership was assumed (before recorded history).",
    "1 call was scored against the main index fund because the index it belonged to was not known.", "a warning in the engine's words"]);
});
check("track: empty, error and odd answers", () => {
  const e = trackOf(ok(FIXTURE.scorecard_empty)); assert.strictEqual(e.state, "empty"); assert.strictEqual(e.message, "No recommendations to score yet.");
  for (const sc of [bad(500, "x"), bad(0, "Could not load this."), undefined, null, ok({}), ok({summary: {}, rows: "x"}), ok({summary: null, rows: []}), ok([])]) assert.strictEqual(trackOf(sc === undefined ? bad(0, "x") : sc).state, "error", JSON.stringify(sc));
  assert.strictEqual(Model.track(undefined, NOW).state, "error"); assert.strictEqual(Model.track({}, NOW).state, "error");
  const odd = clone(FIXTURE.scorecard); odd.rows = [null, 5, "x", odd.rows[0]]; assert.strictEqual(trackOf(ok(odd)).calls.length, 1);
  const every = []; (function walk(v) { if (typeof v === "string") every.push(v); else if (v && typeof v === "object") Object.values(v).forEach(walk); })(trackOf());
  every.forEach((s) => assert.ok(!/\bNaN\b|undefined|\bnull\b/.test(s), s));
});

// ---- recent runs ------------------------------------------------------------------------------------------------------------------
check("runs: newest first; five quiet runs in a row are one group of 5, a lone quiet run stays a row", () => {
  const m = runsOf(); assert.strictEqual(m.state, "ready");
  assert.deepStrictEqual(m.rows.map((r) => r.type), ["run", "run", "run", "run", "run", "run", "group", "run"]);
  const g = m.rows[6]; assert.strictEqual(g.count, 5); assert.strictEqual(g.runs.length, 5); assert.strictEqual(g.key, "2026-12-14T08:30:00+00:00");
  assert.strictEqual(g.from, "14 Dec, 10:00 IST"); assert.strictEqual(g.to, "14 Dec, 14:00 IST"); assert.strictEqual(m.rows[1].what, "skipped"); assert.strictEqual(m.rows[1].found, "nothing new");
  assert.strictEqual(m.rows.filter((r) => r.type === "run").length, 7);
});
check("runs: each shape in its own words; cost is the engine's own four decimals, or says it is not known", () => {
  const r = runsOf().rows;
  assert.strictEqual(r[7].what, "baseline: recorded as seen, not analysed"); assert.strictEqual(r[7].found, "3 new deals"); assert.strictEqual(r[7].cost, "", "no usage, no cost line");
  assert.strictEqual(r[5].what, "dry run"); assert.strictEqual(r[5].found, "2 new deals"); assert.strictEqual(r[5].cost, "");
  assert.strictEqual(r[4].what, "2 recommendations · 0 orders · sample-model"); assert.strictEqual(r[4].cost, "$" + FIXTURE.state.runs[4].usage.cost_usd.toFixed(4));
  assert.strictEqual(r[3].what, "0 recommendations · 1 order · sample-model-b <i>unpriced</i> · refused · fallback used"); assert.strictEqual(r[3].cost, "cost not known", "the engine did not know the price: never $0");
  assert.strictEqual(r[2].what, "1 recommendation · 0 orders · sample-model · hit step limit"); assert.strictEqual(r[2].found, "1 new deal"); assert.strictEqual(r[2].cost, "$0.2592");
  assert.strictEqual(r[0].what, "1 recommendation · 0 orders · sample-model · reply cut short"); assert.strictEqual(r[0].when, "10:00 IST"); assert.strictEqual(r[0].cost, "$0.0648");
  const cost = (v) => runsOf(ok({runs: [{at: "2026-12-14T04:30:00+00:00", new_trades: 1, recommendations: 1, orders: 0, model: "m", usage: {cost_usd: v}}]})).rows[0].cost;
  assert.strictEqual(cost(0.00004), "<$0.0001"); assert.strictEqual(cost(0.0001), "$0.0001"); assert.strictEqual(cost(0), "$0.0000"); assert.strictEqual(cost(12.3456), "$12.3456"); assert.strictEqual(cost(null), "cost not known"); assert.strictEqual(cost("0.1"), "cost not known"); assert.strictEqual(cost(NaN), "cost not known");
  assert.strictEqual(runsOf(ok({runs: [{at: "2026-12-14T04:30:00+00:00", new_trades: 1, usage: null}]})).rows[0].cost, "");
});

check("runs: a quiet run is only the engine's own quiet shape; anything else is a full entry", () => {
  const mk = (extra) => ok({runs: [Object.assign({at: "2026-12-14T04:30:00+00:00", new_trades: 0, skipped: true}, extra), {at: "2026-12-14T03:30:00+00:00", new_trades: 0, skipped: true}, {at: "2026-12-14T02:30:00+00:00", new_trades: 0, skipped: true}]});
  assert.deepStrictEqual(runsOf(mk({})).rows.map((r) => r.type), ["group"]); assert.strictEqual(runsOf(mk({})).rows[0].count, 3);
  for (const extra of [{baseline: true}, {dry_run: true}, {new_trades: 1}, {recommendations: 1}, {orders: 1}, {refusal: true}, {fallback_used: true}, {stop: "end_turn"}, {error: "x"}, {usage: {cost_usd: 0.1}}, {skipped: false}])
    assert.deepStrictEqual(runsOf(mk(extra)).rows.map((r) => r.type), ["run", "group"], JSON.stringify(extra));
  assert.deepStrictEqual(runsOf(ok({runs: [{at: "2026-12-14T04:30:00+00:00", skipped: true, new_trades: 0}, {at: "2026-12-14T03:30:00+00:00", new_trades: 2, dry_run: true}, {at: "2026-12-14T02:30:00+00:00", skipped: true, new_trades: 0}]})).rows.map((r) => r.type), ["run", "run", "run"], "a lone quiet run on either side stays a row");
});
check("runs: odd, missing and unordered records read plainly", () => {
  const m = runsOf(ok({runs: [{new_trades: 0, skipped: true}, {at: "2026-12-14T03:30:00+00:00"}, {at: "2026-12-15T03:30:00+00:00", new_trades: "2", recommendations: NaN, model: "", usage: {cost_usd: "0.1"}}, null, 7]}));
  assert.strictEqual(m.rows.length, 3); assert.strictEqual(m.rows[0].when, "09:00 IST".replace("09:00", Format.ist("2026-12-15T03:30:00+00:00", NOW).slice(0, 5)));
  assert.strictEqual(m.rows[0].found, "new deals: Not available"); assert.strictEqual(m.rows[0].what, "Not available recommendations · Not available orders · model not recorded"); assert.strictEqual(m.rows[0].cost, "cost not known");
  assert.strictEqual(m.rows[1].when, "14 Dec, 09:00 IST"); assert.strictEqual(m.rows[2].when, "time not known");
  assert.strictEqual(runsOf(ok({runs: []})).state, "empty"); assert.strictEqual(runsOf(ok({runs: []})).message, "No runs yet.");
  for (const st of [bad(500, "x"), ok({}), ok({runs: "x"}), undefined]) assert.strictEqual(runsOf(st === undefined ? bad(0, "x") : st).state, "error");
  assert.strictEqual(Model.runs(undefined, NOW).state, "error");
});

// ---- the page -----------------------------------------------------------------------------------------------------------------------
function fakeRoot() {
  const root = {listeners: {}, adds: 0, removes: 0, slots: {}, writes: {}, focused: []};
  const names = ["rs-recs", "rs-track", "rs-runs", "rs-lookup", "rs-suggest", "rs-groww", "rs-card"];
  root.addEventListener = (t, f) => { root.adds++; (root.listeners[t] = root.listeners[t] || []).push(f); };
  root.removeEventListener = (t, f) => { root.removes++; root.listeners[t] = (root.listeners[t] || []).filter((x) => x !== f); };
  root.fire = (t, target) => (root.listeners[t] || []).slice().forEach((f) => f({type: t, target}));
  let html = "";
  Object.defineProperty(root, "innerHTML", {get: () => html, set: (v) => { html = String(v); names.forEach((n) => { root.slots[n] = mk(n); }); }});
  function mk(n) {
    let h = ""; const slot = {}; root.writes[n] = 0;
    Object.defineProperty(slot, "innerHTML", {get: () => h, set: (v) => { h = String(v); root.writes[n]++; }});
    slot.querySelector = (sel) => (sel === "h2" && /<h2[^>]*tabindex="-1"/.test(h) ? {focus: () => { root.focused.push(n); }} : null);
    slot.querySelectorAll = (sel) => (/data-fold-key/.test(sel) ? [...h.matchAll(/data-fold-key="([^"]*)"/g)].map((m) => ({getAttribute: () => m[1].replace(/&amp;/g, "&"), focus: () => { root.focused.push("fold:" + m[1]); }})) : []);
    return slot;
  }
  root.input = {value: "", attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, closest(sel) { return /lookup-input/.test(sel) ? this : null; }};
  root.lookupBtn = {disabled: false};
  root.querySelector = (sel) => { if (/lookup-input/.test(sel)) return root.input; if (sel === 'button[data-action="lookup"]') return root.lookupBtn;
    const m = /\[data-slot="([a-z-]+)"\]/.exec(sel); return m ? root.slots[m[1]] || null : null; };
  const el2 = (kind, attrs) => ({attrs, disabled: false, getAttribute: (a) => (a in attrs ? attrs[a] : null), closest(sel) { return (kind === "option" && /role="option"/.test(sel)) || (kind === "action" && sel === "button[data-action]") || (kind === "retry" && sel === "button[data-retry]") ? this : null; }});
  root.clickOption = (symbol) => root.fire("click", el2("option", {"data-symbol": symbol}));
  root.clickAct = (act, extra) => root.fire("click", el2("action", Object.assign({"data-action": act}, extra)));
  root.retryLookup = () => root.fire("click", el2("retry", {"data-retry": "rs-lookup"}));
  root.type = (v) => { root.input.value = v; root.fire("input", root.input); };
  root.key = (key) => { const ev = {type: "keydown", key, target: root.input, prevented: false, preventDefault() { this.prevented = true; }}; (root.listeners.keydown || []).slice().forEach((f) => f(ev)); return ev; };
  root.html = (n) => root.slots[n].innerHTML;
  const attr = (o) => (a) => (a in o ? o[a] : null);
  root.clickRetry = (id) => root.fire("click", {closest: (sel) => (sel.indexOf("data-retry") >= 0 ? {getAttribute: attr({"data-retry": id})} : null)});
  root.clickAction = (name, disabled) => root.fire("click", {closest: (sel) => (sel.indexOf("data-action") >= 0 ? {getAttribute: attr({"data-action": name}), disabled: !!disabled} : null)});
  root.clickFold = (key) => root.fire("click", {closest: (sel) => (sel.indexOf("data-fold-key") >= 0 ? {getAttribute: attr({"data-fold-key": key})} : null)});
  return root;
}
function target() {
  const t = {listeners: {}, hidden: false}; t.addEventListener = (n, f) => { (t.listeners[n] = t.listeners[n] || []).push(f); };
  t.removeEventListener = (n, f) => { t.listeners[n] = (t.listeners[n] || []).filter((x) => x !== f); };
  t.fire = (n) => (t.listeners[n] || []).slice().forEach((f) => f({type: n})); t.live = () => Object.values(t.listeners).reduce((a, l) => a + l.length, 0); return t;
}
function fakeDrawerRoot() {
  const root = {listeners: {}, slots: {}, writes: {}};
  root.addEventListener = (t, f) => { (root.listeners[t] = root.listeners[t] || []).push(f); };
  root.removeEventListener = (t, f) => { root.listeners[t] = (root.listeners[t] || []).filter((x) => x !== f); };
  root.querySelector = (sel) => { const m = /\[data-slot="([a-z-]+)"\]/.exec(sel); if (!m) return null; const n = m[1]; if (!root.slots[n]) { let h = ""; root.writes[n] = 0; const slot = {}; Object.defineProperty(slot, "innerHTML", {get: () => h, set: (v) => { h = String(v); root.writes[n]++; }}); slot.querySelector = (s) => (/chart-mount/.test(s) && /data-chart-mount/.test(h) ? {chart: true} : null); root.slots[n] = slot; } return root.slots[n]; };
  root.html = (n) => root.querySelector('[data-slot="' + n + '"]').innerHTML;
  root.clickRetry = (id) => (root.listeners.click || []).slice().forEach((f) => f({target: {closest: (sel) => (sel === "button[data-retry]" ? {getAttribute: () => id} : null)}}));
  root.clickAct = (act) => (root.listeners.click || []).slice().forEach((f) => f({target: {closest: (sel) => (sel === "button[data-action]" ? {getAttribute: () => act, disabled: false} : null)}}));
  return root;
}
function pageRig(over) {
  over = over || {};
  const calls = [], gates = {}, fixture = over.fixture ? clone(over.fixture) : clone(FIXTURE), counts = {};
  const route = (name, key) => () => {
    calls.push(name); counts[name] = (counts[name] || 0) + 1;
    const run = () => { const v = over.answers && over.answers[name] !== undefined ? over.answers[name] : fixture[key]; return v && v.__error ? Promise.reject({status: v.__error.status, message: v.__error.message}) : Promise.resolve(clone(v)); };
    return gates[name] ? gates[name].p.then(run) : run();
  };
  const gate = (name) => { let go; const p = new Promise((r) => { go = r; }); gates[name] = {p, go}; return gates[name]; };
  const Market = {state: route("state", "state"), approvals: route("approvals", "approvals"), regime: () => { throw new Error("not read here"); }};
  const STOCK = over.stockFixture || JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "research-stock.json"), "utf8")), args = {};
  const route2 = (name, get) => (...a) => {
    calls.push(name); counts[name] = (counts[name] || 0) + 1; (args[name] = args[name] || []).push(a);
    const run = () => { const v = over.answers && over.answers[name] !== undefined ? (typeof over.answers[name] === "function" ? over.answers[name](...a) : over.answers[name]) : get(...a); return v && v.__error ? Promise.reject({status: v.__error.status, message: v.__error.message}) : Promise.resolve(clone(v)); };
    return gates[name] ? gates[name].p.then(run) : run();
  };
  const lookups = {"SAMPLE-A": "lookup", "SAMPLE-B": "lookup_unpriced", "SAMPLE-C": "lookup_band"}, clock = {t: NOW};
  const validSymbol = require(path.join(dir, "services", "research-service.js")).create({get: () => Promise.resolve({})}).validSymbol;
  const Research = {validSymbol, scorecard: route("scorecard", "scorecard"), search: route2("search", (q) => (/^sample-a$/i.test(q) ? STOCK.search_one : /^zz/i.test(q) ? STOCK.search_none : STOCK.search)),
    lookup: route2("lookup", (t) => STOCK[lookups[String(t).toUpperCase()] || "lookup"]), stock: route2("stock", () => STOCK.stock), candles: route2("candles", (t, r) => STOCK.candles[r] || STOCK.candles["6M"]),
    news: route2("news", () => STOCK.news), announcements: route2("announcements", () => STOCK.announcements)};
  const Deals = {insiderFor: route2("insider", () => STOCK.insider_for), fundsFor: route2("funds", () => STOCK.funds_for)};
  const dwin = target(); dwin.location = {hash: over.hash || "#research"}; const hist = {replaced: [], replaceState(a, b, u) { this.replaced.push(u); dwin.location.hash = u; }};
  const stash = {fires: [], timeouts: [], cleared: 0, drawer: null, opens: [], chartMounts: []};
  const Drawer = {open: (o) => { const root = fakeDrawerRoot(); stash.drawer = {o, root, closed: 0, title: {textContent: o.title}, top: null, domRoot: {style: {}}, aside: {contains: () => stash.inside === true}, closeBtn: {focus: () => { stash.focused = (stash.focused || 0) + 1; stash.inside = true; }}}; stash.opens.push(stash.drawer); const d = stash.drawer;
    d.close = () => { if (d.closed) return; d.closed = 1; stash.drawer = null; if (o.onClose) o.onClose(); }; return {close: d.close}; }};
  const Chart = {mount: (el, o) => { const c = {o, updates: 0, destroys: 0, update: () => { c.updates++; }, destroy: () => { c.destroys++; }}; stash.chartMounts.push(c); return c; }};
  const timers = {fns: [], cleared: 0}, doc = target(), win = target(); let stored = over.lastVisit !== undefined ? over.lastVisit : MARKER, writes = 0;
  const docq = (sel) => (stash.drawer ? (sel === "[data-drawer-root]" ? stash.drawer.root : sel === ".drawer-title" ? stash.drawer.title : sel === ".drawer-root.rs-drawer" ? stash.drawer.domRoot : sel === ".detail-drawer" ? stash.drawer.aside : sel === ".drawer-close" ? stash.drawer.closeBtn : null) : (sel === ".detail-drawer" || sel === ".drawer-close") && stash.opens.length ? (sel === ".detail-drawer" ? stash.opens[stash.opens.length - 1].aside : stash.opens[stash.opens.length - 1].closeBtn) : null);
  doc.querySelector = docq;
  const deps = {Market, Research, Deals, Drawer, Chart, Address: require(path.join(dir, "state", "address.js")), history: hist, Loader, Model, doc, win: dwin, now: () => clock.t,
    setTimeout: (f, ms) => { stash.timeouts.push({f, ms, on: true}); return stash.timeouts.length; }, clearTimeout: (id) => { if (stash.timeouts[id - 1] && stash.timeouts[id - 1].on) { stash.timeouts[id - 1].on = false; stash.cleared++; } }, LastVisit: {read: () => stored, mark: () => { writes++; }, exists: () => true},
    setInterval: (f, ms) => { timers.fns.push({f, ms, on: true}); return timers.fns.length; }, clearInterval: (id) => { if (timers.fns[id - 1] && timers.fns[id - 1].on) { timers.fns[id - 1].on = false; timers.cleared++; } }};
  const flush = () => { const live = stash.timeouts.filter((t) => t.on); live.forEach((t) => { t.on = false; t.f(); }); return live.length; };
  return {deps, calls, counts, args, gate, gates, timers, doc, win: dwin, dwin, stash, hist, flush, STOCK, clock, root: fakeRoot(), page: ResearchPage.create(deps), writes: () => writes, fixture};
}
const settle = () => new Promise((r) => setTimeout(r, 15));
const strip = (h) => h.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ");

check("research page: first paint is loading, then each section settles; the state and the approvals are asked once, the scorecard once", async () => {
  const r = pageRig(), done = r.page.render(r.root);
  for (const s of ["rs-recs", "rs-track", "rs-runs"]) assert.ok(r.root.html(s).includes('data-section="' + s + '"') && r.root.html(s).includes('data-state="loading"'), s);
  assert.ok(r.root.html("rs-lookup").includes('data-section="rs-lookup"'), "the look-up box is there from the first paint");
  await done;
  for (const s of ["rs-recs", "rs-track", "rs-runs"]) assert.ok(r.root.html(s).includes('data-state="ready"'), s);
  assert.deepStrictEqual(r.calls.slice().sort(), ["approvals", "scorecard", "state"]);
  assert.ok(r.root.html("rs-recs").includes("A recommendation is Claude's view, not an order.") && /Read at 10:30 IST \u00b7 Last agent run 10:00 IST/.test(strip(r.root.html("rs-recs"))));
  assert.strictEqual(r.writes(), 0, "the last-visit marker is only read"); r.page.leave();
});
check("research page: the cards show the engine's reasoning and sources in full, hostile text is escaped", async () => {
  const r = pageRig(); await r.page.render(r.root); const h = r.root.html("rs-recs"), text = strip(h);
  assert.ok(text.includes("The deal is large against the usual size, the price is above its 200-day average and the sector is steady. The risk is a broad fall."));
  assert.ok(text.includes("Prompted by Sample Investor One's deal") && text.includes("Sample Investor One · Purchase · 1000 sh @ ₹100 · 12 Dec 2026") && text.includes("Inputs to research, not recommendations."));
  assert.ok(!h.includes("<img") && !h.includes("<b>today</b>") && !h.includes("<b>markup</b>") && h.includes("&lt;img src=x onerror=alert(1)&gt;") && h.includes("&lt;b&gt;today&lt;/b&gt;"));
  assert.ok(h.includes('data-new="true"') && /New since your last visit/.test(h) && /Suggested size ₹25,000/.test(h) && /Buy filters<\/dt><dd>Not recorded with the call/.test(h) && /Buy filters<\/dt><dd>Not a buy/.test(h) && /Not linked by the engine: see Deals and orders/.test(h) && /No order: not a buy or sell/.test(h) && /<dd>high<\/dd>/.test(h));
  assert.ok(h.includes('<details class="rs-fold" data-fold="dismissed"><summary>Dismissed (1)</summary>') && h.includes("Dismiss and restore could not be loaded on this page."));
  assert.ok(!/<button|<a /.test(h), "no order control, no dismiss, no restore, no link"); assert.ok(!/Execute|Buy now|Paper buy|Place|Approve/.test(text));
  assert.ok(!/\b(NaN|undefined|null)\b/.test(text)); r.page.leave();
});
check("research page: the PORTFOLIO note is a card with no symbol link and no sources", async () => {
  const r = pageRig(); await r.page.render(r.root); const h = r.root.html("rs-recs");
  const note = h.split('<div class="rs-card"').filter((c) => c.includes("A general note on the whole portfolio"))[0];
  assert.ok(note && !/href=|<a /.test(note) && note.includes("No sources recorded for this note.")); r.page.leave();
});
check("research page: the track record draws the table, each call and the verdict words", async () => {
  const r = pageRig(); await r.page.render(r.root); const h = r.root.html("rs-track"), text = strip(h);
  assert.ok(text.includes("2 of 3 scored calls right at 20 days · 8 calls in all") && text.includes("Failed: wrong at 20 days") && text.includes("Incomplete: too recent") && text.includes("Not evaluated: watch or hold") && text.includes("Passed: right at 60 days"));
  assert.ok(text.includes("Mean vs index") && text.includes("Not scored") && text.includes("Pending") && text.includes("Compared with: own index fund."));
  assert.ok(/data-verdict="Failed"[^>]*>/.test(h) && !/data-verdict="Failed" data-tone="profit"/.test(h) && /data-tone="loss" data-verdict="Failed"/.test(h));
  assert.ok(h.includes('data-action="refresh-track"') && /Read at 10:30 IST\./.test(text)); r.page.leave();
});
check("research page: the calls table puts the verdict third, says vs index once, wraps the verdict, and escapes engine text", async () => {
  const r = pageRig(); await r.page.render(r.root); const h = r.root.html("rs-track");
  const calls = h.slice(h.indexOf('aria-label="Each call')), heads = [...calls.slice(0, calls.indexOf("</thead>")).matchAll(/<th scope="col"[^>]*>([^<]*)<\/th>/g)].map((m) => m[1]);
  assert.deepStrictEqual(heads, ["Symbol", "Call", "Verdict", "Made", "Reason", "5 days", "20 days", "60 days"]);
  assert.ok(/Each call \(figures are the excess over its index\)/.test(h)); assert.ok(!/days vs index/.test(h), "vs index is said once");
  assert.strictEqual((h.match(/vs index/gi) || []).length, 1, "only the summary's Mean vs index column says it outside the caption");
  assert.ok(h.includes('<div class="rs-detail">RuntimeError: no price history (invented) &lt;script&gt;x&lt;/script&gt;</div>') && !h.includes("<script>"));
  assert.ok(/Not evaluated: price history could not be read/.test(h) && !/Not evaluated: RuntimeError/.test(h));
  assert.ok(/data-tone="loss"[^>]*>▲ \+0\.61%/.test(h), "a buy that rose but was wrong is red"); r.page.leave();
});
check("research page: engine text is escaped in sources, runs and the track record (deal size, model, error)", async () => {
  const r = pageRig(); await r.page.render(r.root); const all = r.root.html("rs-recs") + r.root.html("rs-track") + r.root.html("rs-runs");
  for (const raw of ["<i>big</i>", "<i>unpriced</i>", "<script>", "<img", "<b>today</b>", "<b>markup</b>"]) assert.ok(!all.includes(raw), "unescaped " + raw);
  for (const esc of ["800 sh @ ₹95 &lt;i&gt;big&lt;/i&gt;", "sample-model-b &lt;i&gt;unpriced&lt;/i&gt;", "&lt;script&gt;x&lt;/script&gt;"]) assert.ok(all.includes(esc), "missing " + esc);
  r.page.leave();
  // a deal's party text and a run's own fields, which the shared fixture names do not allow to carry markup, are tried here
  const st = clone(FIXTURE.state); st.deals[0].investor = "Sample Investor One <b>x</b>"; st.runs[0].model = "m <u>y</u>"; st.runs[0].found = "x";
  const q = pageRig({fixture: Object.assign(clone(FIXTURE), {state: st})}); await q.page.render(q.root); const h = q.root.html("rs-recs") + q.root.html("rs-runs");
  assert.ok(!h.includes("<b>x</b>") && !h.includes("<u>y</u>") && h.includes("&lt;b&gt;x&lt;/b&gt;") && h.includes("&lt;u&gt;y&lt;/u&gt;")); q.page.leave();
});
check("research page: the dismissed fold holds its cards, and a card with no source says so plainly", async () => {
  const r = pageRig(); await r.page.render(r.root); const h = r.root.html("rs-recs"), fold = h.slice(h.indexOf('<details class="rs-fold" data-fold="dismissed">'));
  assert.ok(fold.includes("SAMPLE-D") && fold.includes("SAMPLE-D is worth watching") && fold.includes("An invented reason. Nothing to do yet.") && fold.includes("Not a buy") && fold.includes("rs-card"));
  assert.ok(fold.includes("No sources recorded.") && !fold.includes("No sources recorded for this note."));
  assert.ok(h.includes("No sources recorded for this note.")); r.page.leave();
});
check("research page: a long reasoning is whole behind a Show all, a short one is not; at most 12 cards until Show all N", async () => {
  const long = "word ".repeat(300), st = clone(FIXTURE.state);
  st.recommendations = Array.from({length: 30}, (_, i) => ({at: "2026-12-14T04:00:00+00:00", action: "buy", ticker: "SAMPLE-A", headline: "H" + i, rationale: i === 0 ? long : "short " + i, confidence: "low", suggested_notional_usd: 0, currency: "INR", investor: "", index: 29 - i}));
  const r = pageRig({fixture: Object.assign(clone(FIXTURE), {state: st})}); await r.page.render(r.root);
  let h = r.root.html("rs-recs"); assert.strictEqual((h.match(/class="rs-card"/g) || []).length, 12); assert.ok(h.includes('data-action="show-all-cards">Show all 30</button>'));
  assert.ok(h.includes('<details class="rs-whole"><summary>Show all</summary>' + long.trim()) || h.includes('<details class="rs-whole"><summary>Show all</summary>' + long), "the whole text is in the page");
  assert.strictEqual((h.match(/rs-whole/g) || []).length, 1, "only the long one is behind a Show all");
  assert.ok(h.includes("H11") && !h.includes(">H12<") && !h.includes("H12 "), "the newest 12, in the engine's order");
  r.root.clickAction("show-all-cards"); h = r.root.html("rs-recs"); assert.strictEqual((h.match(/class="rs-card"/g) || []).length, 30); assert.ok(!h.includes("show-all-cards") && r.root.focused.includes("rs-recs"));
  await r.page.render(r.root); assert.strictEqual((r.root.html("rs-recs").match(/class="rs-card"/g) || []).length, 12, "a fresh render starts with 12"); r.page.leave();
  const e = pageRig({fixture: Object.assign(clone(FIXTURE), {state: Object.assign(clone(FIXTURE.state), {recommendations: FIXTURE.state.recommendations.slice(0, 12)})})}); await e.page.render(e.root);
  assert.ok(!e.root.html("rs-recs").includes("show-all-cards"), "twelve or fewer need no control"); e.page.leave();
});
check("research page: a failed Refresh keeps the last good figures marked stale, with one retry; with nothing read it is the plain error with one button", async () => {
  const r = pageRig(); await r.page.render(r.root); const good = r.root.html("rs-track");
  r.deps.Research.scorecard = () => Promise.reject({status: 500, message: "boom <b>x</b>"});
  r.root.clickAction("refresh-track"); await settle(); const h = r.root.html("rs-track"), text = strip(h);
  assert.ok(h.includes('data-state="ready"') && h.includes('data-stale="true"') && text.includes("From the read at 10:30 IST; the refresh failed.") && text.includes("Could not load this. Try again.") && !text.includes("boom"));
  assert.ok(text.includes("2 of 3 scored calls right at 20 days") && text.includes("Failed: wrong at 20 days"), "the earlier figures are still there");
  assert.strictEqual((h.match(/<button/g) || []).length, 1); assert.ok(h.includes('data-retry="rs-track"') && !h.includes('data-action="refresh-track"') && !/Read at 10:30 IST\./.test(text));
  r.deps.Research.scorecard = () => Promise.resolve(clone(FIXTURE.scorecard)); r.root.clickRetry("rs-track"); await settle();
  assert.ok(!r.root.html("rs-track").includes("data-stale") && r.root.html("rs-track").includes('data-action="refresh-track"') && r.root.html("rs-track").includes('data-state="ready"'));
  r.deps.Research.scorecard = () => Promise.reject({status: 500, message: "x"}); r.root.clickAction("refresh-track"); await settle(); r.root.clickRetry("rs-track"); await settle();
  assert.ok(r.root.html("rs-track").includes('data-stale="true"'), "a failed retry stays marked stale"); r.page.leave();
  const n = pageRig({answers: {scorecard: {__error: {status: 500, message: "x"}}}}); await n.page.render(n.root); const e = n.root.html("rs-track");
  assert.ok(e.includes('data-state="error"') && !e.includes("data-stale") && (e.match(/<button/g) || []).length === 1 && e.includes('data-retry="rs-track"') && !e.includes("refresh-track")); n.page.leave();
});
check("research page: the track record says the read can take a minute while it is read", async () => {
  const r = pageRig(); const g = r.gate("scorecard"); const done = r.page.render(r.root); await settle();
  assert.ok(r.root.html("rs-track").includes('data-state="loading"') && strip(r.root.html("rs-track")).includes("this can take a minute") && /data-action="refresh-track" disabled/.test(r.root.html("rs-track")));
  g.go(); await done; assert.ok(!strip(r.root.html("rs-track")).includes("this can take a minute")); r.page.leave();
});
check("analysis card: a caller may say in its own words why the buy filters have no result; it is escaped, and the old cases are as they were", () => {
  assert.ok(AnalysisCard.html({symbol: "s", call: "c", reason: "r", filters: {note: "Not a buy <b>"}, permission: "p", order: "o"}).includes("<dd>Not a buy &lt;b&gt;</dd>"));
  assert.ok(AnalysisCard.html({symbol: "s", call: "c", reason: "r", filters: null, permission: "p", order: "o"}).includes("<dd>Not available</dd>"));
  assert.ok(AnalysisCard.html({symbol: "s", call: "c", reason: "r", filters: {note: "  "}, permission: "p", order: "o"}).includes("<dd>Not available</dd>"));
  assert.ok(AnalysisCard.html({symbol: "s", call: "c", reason: "r", filters: {ok: true, text: "fine"}, permission: "p", order: "o"}).includes("Passed · fine"));
  assert.ok(AnalysisCard.html({symbol: "s", call: "c", reason: "r", filters: {ok: false, note: "ignored"}, permission: "p", order: "o"}).includes("<dd>Not passed</dd>"));
});
// ======================= the stock look-up and the stock drawer (stage 6, task 6) =====================================================
const STOCK = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "research-stock.json"), "utf8"));
const StockModel = require(path.join(dir, "pages", "stock-model.js"));
const StockPage = require(path.join(dir, "pages", "research-stock.js"));
const DetailDrawer = require(path.join(dir, "components", "detail-drawer.js"));
const lookupOf = (key, over) => ok(Object.assign(clone(STOCK[key || "lookup"]), over));
const stOf = (groww) => ok(Object.assign(clone(FIXTURE.state), {connections: Object.assign({}, FIXTURE.state.connections, {groww})}));
const rawOf = (over) => Object.assign({stock: ok(STOCK.stock), candles: ok(STOCK.candles["6M"]), news: ok(STOCK.news), announcements: ok(STOCK.announcements), insider: ok(STOCK.insider_for), funds: ok(STOCK.funds_for)}, over);

check("stock fixture: the engine's own keys, invented names only", () => {
  assert.deepStrictEqual(Object.keys(STOCK).sort(), ["announcements", "announcements_error", "candles", "candles_empty", "funds_for", "insider_empty", "insider_error", "insider_for", "lookup", "lookup_band", "lookup_unpriced", "news", "news_empty", "news_error", "news_partial", "search", "search_none", "search_one", "stock", "stock_error"]);
  for (const m of JSON.stringify(STOCK).match(/SAMPLE-[A-Z]\b|Sample (?:Person|Investor|Mutual Fund|Insurance) [A-Za-z]+|Sample Company [A-Z]\b/g)) assert.ok(/^SAMPLE-[A-F]$|^Sample Company [A-F]$|^Sample (Person|Investor|Insurance) (One|Two)$|^Sample Mutual Fund One$/.test(m), m);
});
check("stock model: safeLink keeps only http and https addresses with a host", () => {
  for (const [u, want] of [["https://x.example.invalid/a", "https://x.example.invalid/a"], ["http://x.example.invalid", "http://x.example.invalid"], ["HTTPS://X.EXAMPLE.INVALID/p?q=1#f", "HTTPS://X.EXAMPLE.INVALID/p?q=1#f"], ["https://x.example.invalid:8080/a", "https://x.example.invalid:8080/a"],
    ["javascript:alert(1)", null], ["JaVaScRiPt:alert(1)", null], ["//evil.example", null], ["//evil.example/x.pdf", null], ["data:text/html,x", null], ["", null], ["   ", null], ["ftp://x.example.invalid", null], ["https://", null], ["https:///path", null],
    ["https://x.example.invalid/a b", null], ["https://x.example.invalid/\u0000", null], ["https://u:p@x.example.invalid/", null], ["https://x.example.invalid\\@evil.example", null], ["/relative/path", null], ["javascript://host/%0Aalert(1)", null], ["https://x.example.invalid/a\\b", null], ["https://x.example.invalid/a%5Cb", "https://x.example.invalid/a%5Cb"], ["javascript://example.invalid/%0Ahttps://x.example.invalid", null], ["JAVASCRIPT://x/%0A", null], ["vbscript:x", null], ["https://x.example.invalid/\n", null], ["https:/x.example.invalid", null],
    ['https://x.example.invalid/"onmouseover="x', null], ["https://x.example.invalid/<b>", null], ["https://" + "a".repeat(2100), null], [undefined, null], [null, null], [5, null], [{}, null], [["https://x.example.invalid"], null], ["https://x y.invalid", null], ["https://-bad.invalid/", null]])
    assert.strictEqual(StockModel.safeLink(u), want, JSON.stringify(u));
});
check("stock model: the card is the engine's fractions formatted, with no verdict or score of its own", () => {
  const m = StockModel.card(lookupOf(), stOf(false)); assert.strictEqual(m.state, "ready");
  assert.deepStrictEqual([m.symbol, m.name, m.price, m.matched, m.grow], ["SAMPLE-A", "Sample Company A", "₹112.50", null, null]);
  const e = STOCK.lookup.momentum; assert.strictEqual(m.momentum.rows[0].value, Format.signed(e.ret_1m, "pct").text); assert.strictEqual(m.momentum.rows[0].label, "1 month");
  assert.deepStrictEqual(m.momentum.rows.map((r) => r.label), ["1 month", "3 months", "6 months", "12 months", "12 months, leaving out the last month", "From the 52-week high", "Above the 200-day average"]);
  assert.strictEqual(m.momentum.rows[6].value, "Yes"); assert.strictEqual(m.momentum.word, "Strong"); assert.strictEqual(m.momentum.summary, STOCK.lookup.momentum_summary);
  const five = StockModel.card(lookupOf("lookup", {momentum: Object.assign({}, STOCK.lookup.momentum, {ret_1m: 0.052})}), null); assert.strictEqual(five.momentum.rows[0].value, "▲ +5.20%"); assert.strictEqual(five.momentum.rows[0].tone, "profit");
  assert.strictEqual(StockModel.card(lookupOf("lookup", {momentum: Object.assign({}, STOCK.lookup.momentum, {ret_1m: -0.0123, above_200dma: false})}), null).momentum.rows[0].value, "▼ −1.23%");
  assert.strictEqual(m.held, "The practice account holds 10 shares, average price ₹112.50; stop at ₹103.19 (trailing)."); assert.strictEqual(m.band, "Not available"); assert.strictEqual(m.priceTime, "time not known", "the engine gives a look-up price no time");
  assert.deepStrictEqual(Object.keys(m).filter((k) => /score|grade|check|rating|verdict|recommend|buy|sell|signal/i.test(k)), [], "nothing of the page's own");
  assert.strictEqual(m.filters.note, "filter data unavailable: promoter pledges (buys are held back only by the other rules)"); assert.deepStrictEqual([m.filters.known, m.filters.flags, m.filters.block], [true, [], false]);
});
check("stock model: the holding is named as the practice account's or the real one's only as the engine marks it; not marked, the wording takes no side", () => {
  const held = (over, st) => StockModel.card(lookupOf("lookup", {position: Object.assign(clone(STOCK.lookup.position), over)}), st === undefined ? null : st).held;
  const rest = " 10 shares, average price ₹112.50; stop at ₹103.19 (trailing).";
  assert.strictEqual(held({paper: true}), "The practice account holds" + rest);
  assert.strictEqual(held({paper: false}), "Your real account holds" + rest);
  for (const odd of [undefined, null, "true", "false", 0, 1, {}]) assert.strictEqual(held({paper: odd}), "You hold" + rest, JSON.stringify(odd));
  // /api/state is another read, made at another time: it never changes whose holding the card says this is
  const live = (paper) => ok(Object.assign(clone(FIXTURE.state), {account: {cash: 1, equity: 1, currency: "INR", paper}}));
  assert.strictEqual(held({paper: false}, live(true)), "Your real account holds" + rest); assert.strictEqual(held({paper: true}, live(false)), "The practice account holds" + rest);
  assert.strictEqual(held({paper: undefined}, live(true)), "You hold" + rest);
});
check("look-up, Live: the card drawn on the page never says practice for a holding the engine marks as real", async () => {
  const fx = clone(STOCK); fx.lookup.position.paper = false;
  const r = pageRig({stockFixture: fx}); await r.page.render(r.root); r.root.input.value = "SAMPLE-A"; r.root.key("Enter"); await settle();
  const c = r.root.html("rs-card"); assert.ok(c.includes("Your real account holds 10 shares")); assert.ok(!/practice account holds/i.test(c)); r.page.leave();
});
check("stock model: an unpriced stock, a banded one with reasons, and a held one read as the engine said", () => {
  const u = StockModel.card(lookupOf("lookup_unpriced"), null); assert.strictEqual(u.price, "Not available"); assert.strictEqual(u.band, "price band 10%: a fall can be hard to exit; caution"); assert.strictEqual(u.held, null);
  const b = StockModel.card(lookupOf("lookup_band"), null); assert.strictEqual(b.band, "price band 5%: liquidity can vanish in a fall; not bought"); assert.strictEqual(b.bandSkip, true);
  assert.deepStrictEqual(b.filters.flags, ["ASM Stage 1", "Results due 17 Dec"]); assert.strictEqual(b.filters.reasons.length, 2); assert.strictEqual(b.filters.block, true); assert.strictEqual(b.momentum.word, "Insufficient"); assert.strictEqual(b.momentum.rows[2].value, "Not available"); assert.strictEqual(b.momentum.rows[6].value, "Not available");
  for (const bad of [{price: 0.5}, {price: "112"}, {price: NaN}, {price: null}, {price: undefined}]) assert.strictEqual(StockModel.card(lookupOf("lookup", bad), null).price, bad.price === 0.5 ? "₹0.50" : "Not available", JSON.stringify(bad));
  const none = StockModel.card(lookupOf("lookup", {filter_flags: undefined, filter_reasons: undefined, band: undefined, band_note: undefined, momentum: {error: "x"}, momentum_summary: undefined, position: undefined, name: null}), null);
  assert.deepStrictEqual([none.filters.known, none.band, none.name, none.momentum.word, none.momentum.summary, none.held], [false, "Not available", "Not available", "Not available", "Not available", null]);
  assert.strictEqual(StockModel.card(lookupOf("lookup", {matched_from: "sample"}), null).matched, "sample");
  for (const r of [bad(500, "x"), undefined, null, ok({}), ok([]), ok({ticker: ""})]) { const m = StockModel.card(r, null); assert.strictEqual(m.state, "error"); assert.strictEqual(m.message, "Could not load this. Try again."); }
});
check("stock model: the Groww line says set up, says nothing when not set up, and says it is not known when the state was not read", () => {
  const line = "With Groww set up, a look-up may read the price through Groww, which can use one of Groww's daily logins.", unknown = "It is not known whether Groww is set up; a look-up may read the price through Groww.";
  assert.strictEqual(StockModel.card(lookupOf(), stOf(true)).grow, line); assert.strictEqual(StockModel.card(lookupOf(), stOf(false)).grow, null);
  for (const st of [null, undefined, ok({}), ok({connections: {}}), ok({connections: {groww: "yes"}}), bad(500, "x"), ok({connections: {groww: 1}}), ok({connections: null})]) assert.strictEqual(StockModel.card(lookupOf(), st).grow, unknown, JSON.stringify(st));
  assert.strictEqual(StockModel.card(lookupOf(), {connections: {groww: true}}).grow, line, "a bare state object works too"); assert.strictEqual(StockModel.card(lookupOf(), {connections: {groww: false}}).grow, null);
  assert.deepStrictEqual([StockModel.growwLine(true), StockModel.growwLine(false), StockModel.growwLine(null)], [line, null, unknown]);
});
check("stock model: the drawer's parts, each its own state, with the engine's figures and times", () => {
  const m = StockModel.drawer(rawOf(), NOW);
  assert.strictEqual(m.title, "Sample Company A"); assert.strictEqual(m.asOf, STOCK.stock.fetched_at * 1000); assert.strictEqual(Format.ist(m.asOf, NOW), "10:30 IST");
  assert.deepStrictEqual(m.price.rows.map((r) => r.label), ["Last", "Change", "Open", "Previous close", "Day low", "Day high", "Volume"]);
  assert.deepStrictEqual([m.price.rows[0].value, m.price.rows[1].value, m.price.rows[1].tone, m.price.rows[6].value], ["₹112.50", "▲ +4.17% (▲ +₹4.50)", "profit", "6,54,321"]);
  const f = Object.fromEntries(m.figures.rows.map((r) => [r.label, r.value])); assert.deepStrictEqual(f, {"Market cap": STOCK.stock.fundamentals.market_cap_text, "P/E": "22.5", "Industry P/E": "Not available", "P/B": "4.5", "EPS": "₹5", ROE: "20.00%", "Dividend yield": "1.25%", "Debt to equity": "0.45", "Book value": "₹25", "Face value": "₹1", "52-week low": "₹80", "52-week high": "₹130"});
  assert.ok(m.chart.state === "ready" && m.chart.points.length === 60 && m.chart.points[0].t === STOCK.candles["6M"].bars[0].time && m.chart.points[0].v === STOCK.candles["6M"].bars[0].close);
  assert.deepStrictEqual(m.news.items.map((i) => [i.title, i.link, i.source]), [["Sample Company A wins an invented order", "https://news.example.invalid/a/1", "Example Wire"], ["Analysts raise a target on Sample Company A", "http://news.example.invalid/a/2", "Example Daily"], ["A headline whose link is not a web address", null, "Example Wire"]]);
  assert.strictEqual(m.news.items[0].when, "11 Dec, 19:30 IST".replace("19:30", Format.ist(STOCK.news.items[0].published, NOW).split(", ")[1].replace(" IST", "")) + (Format.ist(STOCK.news.items[0].published, NOW).endsWith("IST") ? "" : "")); assert.ok(/IST$/.test(m.news.items[0].when));
  assert.ok(m.news.note.includes("not recommendations"));
  assert.strictEqual(m.announcements.items[0].at, "2026-12-12 17:45:02", "NSE's own text, as written"); assert.strictEqual(m.announcements.items[0].link, "https://nsearchives.example.invalid/corp/sample-a-board.pdf"); assert.strictEqual(m.announcements.items[1].link, null, "//evil.example is dropped"); assert.strictEqual(m.announcements.items[2].link, null);
  assert.deepStrictEqual(m.insider.rows[0], {date: "10 Dec 2026", who: "Sample Person One", category: "Promoter Group", side: "Buy", mode: "Market Purchase", qty: "5,000", value: "₹5,50,000"});
  assert.deepStrictEqual(m.funds.rows[1], {date: "2 Dec 2026", who: "Sample Insurance Two", side: "Sell", kind: "block", exchange: "BSE", qty: "50,000", price: "₹104", value: "₹52,00,000"});
  assert.ok(/Inputs to research, not recommendations\.$/.test(m.insider.note) && /Inputs to research, not recommendations\.$/.test(m.funds.note) && /^Updated /.test(m.insider.note));
  for (const k of ["price", "figures", "chart", "news", "announcements", "insider", "funds"]) assert.strictEqual(m[k].state, "ready", k);
});
check("stock model: a failed part marks only itself; empty and odd answers read plainly", () => {
  for (const [key, parts] of [["stock", ["price", "figures"]], ["candles", ["chart"]], ["news", ["news"]], ["announcements", ["announcements"]], ["insider", ["insider"]], ["funds", ["funds"]]]) {
    const m = StockModel.drawer(rawOf({[key]: bad(500, "boom")}), NOW);
    for (const k of ["price", "figures", "chart", "news", "announcements", "insider", "funds"]) assert.strictEqual(m[k].state, parts.includes(k) ? "error" : "ready", key + " -> " + k);
    assert.strictEqual(m[parts[0]].message, "Could not load this. Try again.");
  }
  const e = StockModel.drawer(rawOf({candles: ok(STOCK.candles_empty), news: ok(STOCK.news_empty), announcements: ok(STOCK.announcements_error), insider: ok(STOCK.insider_empty), funds: ok({trades: [], error: "the book is old", days: 30})}), NOW);
  assert.deepStrictEqual([e.chart.state, e.chart.message], ["empty", "price history unavailable"]); assert.deepStrictEqual([e.news.state, e.news.message], ["empty", "No headlines were found for this stock."]);
  assert.deepStrictEqual([e.announcements.state, e.announcements.message], ["empty", "NSE did not answer (invented)"]); assert.strictEqual(e.insider.message, "No insider trades in this stock in the last 30 days."); assert.strictEqual(e.funds.message, "the book is old");
  const odd = StockModel.drawer({}, NOW); for (const k of ["price", "figures", "chart", "news", "announcements", "insider", "funds"]) assert.strictEqual(odd[k].state, "error", k); assert.strictEqual(odd.asOf, null); assert.strictEqual(odd.title, null);
  for (const t of [undefined, null, 5, "x", [], {}, {fetched_at: "1"}]) assert.strictEqual(StockModel.drawer(rawOf({stock: ok({price: {}, fundamentals: null, fetched_at: t})}), NOW).asOf, null, JSON.stringify(t));
  assert.strictEqual(StockModel.drawer(rawOf({stock: ok({price: {last: 10}, fundamentals: null, week52: null, fetched_at: 1.7e9})}), NOW).figures.rows.every((r) => r.value === "Not available"), true, "no fundamentals: every figure is Not available, never 0");
  const every = []; (function walk(v) { if (typeof v === "string") every.push(v); else if (v && typeof v === "object") Object.values(v).forEach(walk); })(StockModel.drawer(rawOf({stock: ok({price: {}})}), NOW)); every.forEach((s) => assert.ok(!/\bNaN\b|undefined|\bnull\b/.test(s), s));
});
check("stock model: at most 50 insider and fund rows are drawn", () => {
  const many = (rows) => Array.from({length: 60}, (_, i) => Object.assign({}, rows[0], {date: "2026-12-10"}));
  const m = StockModel.drawer(rawOf({insider: ok(Object.assign(clone(STOCK.insider_for), {trades: many(STOCK.insider_for.trades)})), funds: ok(Object.assign(clone(STOCK.funds_for), {trades: many(STOCK.funds_for.trades)}))}), NOW);
  assert.deepStrictEqual([m.insider.rows.length, m.funds.rows.length], [50, 50]);
});
check("stock model: a deal row with no client, or no person, reads Not available", () => {
  const f = clone(STOCK.funds_for); delete f.trades[0].client; f.trades[1].client = ""; const i = clone(STOCK.insider_for); delete i.trades[0].person; i.trades[1].person = "  ";
  const m = StockModel.drawer(rawOf({funds: ok(f), insider: ok(i)}), NOW); assert.deepStrictEqual([m.funds.rows[0].who, m.funds.rows[1].who, m.insider.rows[0].who, m.insider.rows[1].who], ["Not available", "Not available", "Not available", "Not available"]);
});
check("stock model: engine errors show: an unread stock page, a failed news feed, rows kept beside a failed read", () => {
  const sErr = StockModel.drawer(rawOf({stock: ok(STOCK.stock_error)}), NOW);
  assert.deepStrictEqual([sErr.price.state, sErr.price.message, sErr.figures.state, sErr.figures.message, sErr.asOf], ["empty", "Could not be read: RuntimeError: Yahoo did not answer (invented)", "empty", "Could not be read: RuntimeError: Yahoo did not answer (invented)", null], "no fresh As of, no ready figures");
  const noText = clone(STOCK.stock_error); noText.error = null; noText.errors = {yahoo: "RuntimeError: reason from the part"}; assert.strictEqual(StockModel.drawer(rawOf({stock: ok(noText)}), NOW).price.message, "Could not be read: RuntimeError: reason from the part");
  noText.errors = {}; assert.strictEqual(StockModel.drawer(rawOf({stock: ok(noText)}), NOW).price.message, "Could not be read: the stock page returned no figures.");
  const withErr = clone(STOCK.stock); withErr.error = "partial read"; assert.strictEqual(StockModel.drawer(rawOf({stock: ok(withErr)}), NOW).price.state, "empty", "the engine's error text wins");
  assert.strictEqual(StockModel.drawer(rawOf({stock: ok({ticker: "SAMPLE-A", fetched_at: 1.7e9})}), NOW).price.state, "error", "an answer with no price object is not drawn as figures"); assert.strictEqual(StockModel.drawer(rawOf({stock: ok({price: null})}), NOW).figures.state, "error");
  const nErr = StockModel.drawer(rawOf({news: ok(STOCK.news_error)}), NOW).news; assert.deepStrictEqual([nErr.state, nErr.message], ["empty", "Could not be read: news: RuntimeError: the feed did not answer (invented)"], "a failed feed is not 'no headlines'");
  const nPart = StockModel.drawer(rawOf({news: ok(STOCK.news_partial)}), NOW).news; assert.strictEqual(nPart.state, "ready"); assert.strictEqual(nPart.items.length, 1); assert.ok(nPart.note.includes("Some news could not be read: second feed: TimeoutError: no answer (invented)"));
  assert.strictEqual(StockModel.drawer(rawOf({news: ok(STOCK.news_empty)}), NOW).news.message, "No headlines were found for this stock.");
  const ins = StockModel.drawer(rawOf({insider: ok(STOCK.insider_error), funds: ok(Object.assign(clone(STOCK.funds_for), {error: "BSE refused (invented)"}))}), NOW);
  assert.strictEqual(ins.insider.state, "ready"); assert.strictEqual(ins.insider.rows.length, 1); assert.strictEqual(ins.insider.stale, true); assert.ok(ins.insider.note.includes("The latest read failed (NSE refused the request (invented)), so these rows are from the earlier read.") && ins.insider.note.includes("Updated "));
  assert.strictEqual(ins.funds.stale, true); assert.ok(ins.funds.note.includes("BSE refused (invented)")); assert.strictEqual(StockModel.drawer(rawOf(), NOW).insider.stale, false);
});
check("stock model: the model never changes what it is given", () => {
  const raw = rawOf(), b = JSON.stringify(raw); StockModel.drawer(raw, NOW); assert.strictEqual(JSON.stringify(raw), b); const l = lookupOf(), bl = JSON.stringify(l); StockModel.card(l, stOf(true)); assert.strictEqual(JSON.stringify(l), bl);
  const src = fs.readFileSync(path.join(dir, "pages", "stock-model.js"), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.ok(!/\.\s*(reduce|toFixed)\(|\bMath\.(round|floor|ceil|pow|sqrt|min|max)\(|\*\s*(100\b|1e)/.test(src.replace(/fetched_at \* 1000/g, "")), "no arithmetic on figures");
});
// ---- the look-up box ----------------------------------------------------------------------------------------------------------------
const textOf = (h) => strip(h);
check("look-up: typing asks only for suggestions, after 250 ms and 2 characters; the look-up is never sent by typing", async () => {
  const r = pageRig(); await r.page.render(r.root); r.root.type("s"); assert.strictEqual(r.stash.timeouts.filter((x) => x.on).length, 0, "one character asks for nothing");
  r.root.type("sa"); r.root.type("sam"); assert.strictEqual(r.stash.timeouts.filter((x) => x.on).length, 1, "a newer keystroke replaces the waiting one"); assert.strictEqual(r.stash.timeouts.filter((x) => x.on)[0].ms, 250);
  assert.strictEqual(r.counts.search || 0, 0); r.flush(); await settle(); assert.strictEqual(r.counts.search, 1); assert.deepStrictEqual(r.args.search[0], ["sam"]); assert.strictEqual(r.counts.lookup || 0, 0, "typing never looks up");
  const h = r.root.html("rs-suggest"); assert.ok(h.includes('role="listbox"') && (h.match(/role="option"/g) || []).length === 6 && h.includes('data-symbol="SAMPLE-A"') && h.includes("Sample Company A"));
  assert.strictEqual(r.root.input.attrs["aria-expanded"], "true"); assert.strictEqual(r.root.html("rs-card"), "");
  r.root.type(" "); assert.strictEqual(r.root.html("rs-suggest"), "", "back under two characters: the list goes"); assert.strictEqual(r.root.input.attrs["aria-expanded"], "false"); assert.strictEqual(r.counts.lookup || 0, 0); r.page.leave();
});
check("look-up: a newer query's answer wins, and a late older one draws nothing", async () => {
  const r = pageRig(); await r.page.render(r.root); const held = {}; r.deps.Research.search = (q) => new Promise((res) => { held[q] = () => res(clone(q === "sample" ? STOCK.search : STOCK.search_one)); });
  r.root.type("sample"); r.flush(); r.root.type("sample-a"); r.flush(); held["sample-a"](); await settle(); held["sample"](); await settle();
  assert.strictEqual((r.root.html("rs-suggest").match(/role="option"/g) || []).length, 1, "only the second query's suggestion"); assert.ok(r.root.html("rs-suggest").includes("SAMPLE-A"));
  r.root.type("sample"); r.flush(); r.page.leave(); held["sample"](); await settle(); assert.ok((r.root.html("rs-suggest").match(/role="option"/g) || []).length <= 1, "nothing draws after leaving");
});
check("look-up: a suggestions answer that comes after the look-up was sent draws nothing", async () => {
  const r = pageRig(); await r.page.render(r.root); let release; r.deps.Research.search = () => new Promise((res) => { release = () => res(clone(STOCK.search)); });
  r.root.type("sample"); r.flush(); await settle(); r.root.input.value = "sample"; r.root.key("Enter"); await settle(); assert.strictEqual(r.counts.lookup, 1);
  release(); await settle(); assert.strictEqual(r.root.html("rs-suggest"), "", "the list does not come back over the card"); assert.strictEqual(r.root.input.attrs["aria-expanded"], "false"); r.page.leave();
});
check("look-up: suggestion names and codes are escaped", async () => {
  const evil = [{symbol: "SAMPLE-A", name: "<img src=x onerror=alert(1)>", score: 100}, {symbol: "<b>S</b>", name: "<script>x</script>", score: 80}];
  const r = pageRig({answers: {search: evil}}); await r.page.render(r.root); r.root.type("sample"); r.flush(); await settle(); const h = r.root.html("rs-suggest");
  assert.ok(!h.includes("<img") && !h.includes("<script>") && !h.includes("<b>S</b>") && h.includes("&lt;img src=x onerror=alert(1)&gt;") && h.includes('data-symbol="&lt;b&gt;S&lt;/b&gt;"'), h); r.page.leave();
});
check("look-up: arrow keys move through the options, Enter on one looks it up once and draws the card with Open stock page", async () => {
  const r = pageRig(); await r.page.render(r.root); r.root.type("sample"); r.flush(); await settle();
  let ev = r.root.key("ArrowDown"); assert.ok(ev.prevented && r.root.html("rs-suggest").includes('id="rs-opt-0" class="rs-option" aria-selected="true"') && r.root.input.attrs["aria-activedescendant"] === "rs-opt-0");
  r.root.key("ArrowDown"); assert.strictEqual(r.root.input.attrs["aria-activedescendant"], "rs-opt-1"); r.root.key("ArrowUp"); r.root.key("ArrowUp"); assert.strictEqual(r.root.input.attrs["aria-activedescendant"], "rs-opt-5", "wraps round");
  r.root.key("ArrowDown"); assert.strictEqual(r.root.input.attrs["aria-activedescendant"], "rs-opt-0"); assert.strictEqual(r.counts.lookup || 0, 0, "arrows look nothing up");
  ev = r.root.key("Enter"); await settle(); assert.ok(ev.prevented); assert.strictEqual(r.counts.lookup, 1); assert.deepStrictEqual(r.args.lookup[0], ["SAMPLE-A"]); assert.strictEqual(r.root.input.value, "SAMPLE-A"); assert.strictEqual(r.root.html("rs-suggest"), "");
  const c = r.root.html("rs-card"); assert.ok(c.includes("Sample Company A") && c.includes("₹112.50") && c.includes('data-action="open-stock" data-symbol="SAMPLE-A">Open stock page</button>') && c.includes("The practice account holds 10 shares"));
  assert.ok(!/\b(NaN|undefined|null)\b/.test(textOf(c))); assert.strictEqual(r.root.lookupBtn.disabled, false); r.page.leave();
});
check("look-up: Enter with nothing chosen looks up what was typed; empty text asks for nothing; a click on an option looks it up", async () => {
  const r = pageRig(); await r.page.render(r.root); r.root.input.value = "  "; r.root.key("Enter"); await settle(); assert.strictEqual(r.counts.lookup || 0, 0); assert.ok(r.root.html("rs-card").includes("Type a company name or an NSE code first."));
  r.root.input.value = " Sample Company C "; r.root.key("Enter"); await settle(); assert.strictEqual(r.counts.lookup, 1); assert.deepStrictEqual(r.args.lookup[0], ["Sample Company C"]);
  r.root.input.value = "SAMPLE-C"; r.root.clickAct("lookup"); await settle(); assert.strictEqual(r.counts.lookup, 2); assert.ok(r.root.html("rs-card").includes("ASM Stage 1") && r.root.html("rs-card").includes("price band 5%: liquidity can vanish in a fall; not bought") && r.root.html("rs-card").includes("results due 17 Dec"));
  r.root.type("sample"); r.flush(); await settle(); r.root.clickOption("SAMPLE-B"); await settle(); assert.strictEqual(r.counts.lookup, 3); assert.deepStrictEqual(r.args.lookup[2], ["SAMPLE-B"]); assert.ok(r.root.html("rs-card").includes("Not available"), "no price reads Not available");
  r.page.leave();
});
check("look-up: one look-up at a time, none repeated by the page, a failed one offers a retry the person presses", async () => {
  const r = pageRig(); await r.page.render(r.root); const g = r.gate("lookup"); r.root.input.value = "SAMPLE-A"; r.root.clickAct("lookup"); await settle();
  assert.strictEqual(r.root.lookupBtn.disabled, true); assert.ok(r.root.html("rs-card").includes("Looking up")); r.root.clickAct("lookup"); r.root.key("Enter"); r.root.clickOption("SAMPLE-A"); await settle(); assert.strictEqual(r.counts.lookup, 1, "a second press while one is open sends nothing");
  g.go(); await settle(); assert.strictEqual(r.counts.lookup, 1); delete r.gates.lookup;
  const f = pageRig({answers: {lookup: {__error: {status: 500, message: "groww said <b>no</b>"}}}}); await f.page.render(f.root); f.root.input.value = "SAMPLE-A"; f.root.clickAct("lookup"); await settle();
  const c = f.root.html("rs-card"); assert.ok(c.includes("Could not load this. Try again.") && c.includes('data-retry="rs-lookup"') && !c.includes("groww said")); f.timers.fns.forEach((x) => x.on && x.f()); await settle(); f.flush(); await settle(); assert.strictEqual(f.counts.lookup, 1, "nothing retries by itself");
  f.root.retryLookup(); await settle(); assert.strictEqual(f.counts.lookup, 2); assert.deepStrictEqual(f.args.lookup[1], ["SAMPLE-A"]); f.page.leave(); r.page.leave();
});
check("look-up: a search that fails says so and leaves the box usable; no match says so", async () => {
  const r = pageRig({answers: {search: {__error: {status: 500, message: "x"}}}}); await r.page.render(r.root); r.root.type("sample"); r.flush(); await settle(); assert.ok(textOf(r.root.html("rs-suggest")).includes("Suggestions are not available. You can still press Look up.")); assert.strictEqual(r.counts.search, 1);
  const n = pageRig(); await n.page.render(n.root); n.root.type("zzzz"); n.flush(); await settle(); assert.ok(textOf(n.root.html("rs-suggest")).includes("No matches.")); assert.strictEqual(n.root.input.attrs["aria-expanded"], "false"); r.page.leave(); n.page.leave();
});
check("look-up: the Groww line says set up, nothing when not set up, and not known until the state is read; hostile engine text is escaped", async () => {
  const unread = pageRig(); const held = unread.gate("state"); const early = unread.page.render(unread.root); await settle(); assert.ok(textOf(unread.root.html("rs-groww")).includes("It is not known whether Groww is set up; a look-up may read the price through Groww."), "before the state is read"); held.go(); await early; unread.page.leave();
  const off = pageRig(); await off.page.render(off.root); assert.strictEqual(off.root.html("rs-groww"), "");
  const st = clone(FIXTURE.state); st.connections.groww = true; const on = pageRig({fixture: Object.assign(clone(FIXTURE), {state: st})}); await on.page.render(on.root);
  assert.ok(textOf(on.root.html("rs-groww")).includes("With Groww set up, a look-up may read the price through Groww, which can use one of Groww's daily logins."));
  on.root.input.value = "SAMPLE-A"; on.root.clickAct("lookup"); await settle(); assert.ok(textOf(on.root.html("rs-card")).includes("a look-up may read the price through Groww, which can use one of Groww's daily logins.") && textOf(on.root.html("rs-card")).includes("Price time time not known"));
  const evil = pageRig({answers: {lookup: Object.assign(clone(STOCK.lookup), {name: "<img src=x onerror=alert(1)>", momentum_summary: "<script>x</script>", filter_reasons: ["<b>r</b>"], filter_flags: ["<i>f</i>"], band_note: "<u>b</u>", matched_from: "<s>m</s>"})}});
  await evil.page.render(evil.root); evil.root.input.value = "SAMPLE-A"; evil.root.clickAct("lookup"); await settle(); const c = evil.root.html("rs-card");
  for (const raw of ["<img", "<script>", "<b>r</b>", "<i>f</i>", "<u>b</u>", "<s>m</s>"]) assert.ok(!c.includes(raw), raw); assert.ok(c.includes("&lt;img src=x onerror=alert(1)&gt;") && c.includes("&lt;b&gt;r&lt;/b&gt;"));
  const lg = pageRig(); await lg.page.render(lg.root); lg.root.input.value = "SAMPLE-A"; lg.root.clickAct("lookup"); const late = lg.root.slots["rs-card"].innerHTML; lg.page.leave(); await settle(); assert.strictEqual(lg.root.slots["rs-card"].innerHTML, late, "a look-up answer after leaving draws nothing");
  off.page.leave(); on.page.leave(); evil.page.leave();
});

// ---- the stock drawer -----------------------------------------------------------------------------------------------------------------
check("drawer: Open stock page opens it full height, puts ?stock in the address and loads five parts, never the look-up; the news waits for Show news", async () => {
  const r = pageRig(); await r.page.render(r.root); const before = r.counts.lookup || 0;
  r.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle();
  assert.strictEqual(r.stash.opens.length, 1); const d = r.stash.opens[0]; assert.strictEqual(d.o.title, "SAMPLE-A"); assert.strictEqual(d.o.className, "rs-drawer"); assert.strictEqual(d.domRoot.style.top, undefined, "no measuring of the header: the drawer is full height");
  assert.deepStrictEqual(r.hist.replaced, ["#research?stock=SAMPLE-A"]); for (const k of ["stock", "candles", "announcements", "insider", "funds"]) assert.strictEqual(r.counts[k], 1, k);
  assert.strictEqual(r.counts.news || 0, 0, "the news may cost money at the engine: not read until asked");
  assert.deepStrictEqual(r.args.candles[0], ["SAMPLE-A", "6M"]); assert.deepStrictEqual(r.args.insider[0], ["SAMPLE-A"]); assert.strictEqual(r.counts.lookup || 0, before, "the drawer reads other things and never the look-up");
  for (const id of ["st-price", "st-chart", "st-figures", "st-announcements", "st-insider", "st-funds"]) assert.ok(d.root.html(id).includes('data-section="' + id + '"') && d.root.html(id).includes('data-state="ready"'), id);
  const ask = d.root.html("st-news"); assert.ok(ask.includes('data-state="ready"') && textOf(ask).includes("Reading news may use the paid headline tagger, if it is switched on.") && ask.includes('<button type="button" class="ov-button" data-action="show-news">Show news</button>'));
  assert.deepStrictEqual(["st-price", "st-chart", "st-figures", "st-news", "st-announcements", "st-insider", "st-funds"].map((id) => /<h2[^>]*>([^<]*)<\/h2>/.exec(d.root.html(id))[1]), ["Price", "Price chart", "Key figures", "News", "Announcements", "Insider trades", "Fund deals"]);
  d.root.clickAct("show-news"); await settle(); assert.strictEqual(r.counts.news, 1); assert.ok(d.root.html("st-news").includes('data-state="ready"') && textOf(d.root.html("st-news")).includes("Sample Company A wins an invented order")); d.root.clickAct("show-news"); await settle(); assert.strictEqual(r.counts.news, 1, "the button is gone once the news is shown");
  assert.strictEqual(d.title.textContent, "Sample Company A"); assert.deepStrictEqual(r.stash.chartMounts[0].o.ranges, ["1M", "6M", "1Y"]); assert.strictEqual(r.stash.chartMounts[0].o.range, "6M"); assert.strictEqual(r.stash.chartMounts[0].o.points.length, 60);
  const text = textOf(d.root.html("st-price") + d.root.html("st-figures") + d.root.html("st-announcements") + d.root.html("st-insider") + d.root.html("st-funds"));
  assert.ok(text.includes("As of 10:30 IST.") && text.includes("₹112.50") && text.includes("22.5") && text.includes("2026-12-12 17:45:02") && text.includes("Sample Person One") && text.includes("Sample Mutual Fund One") && text.includes("Inputs to research, not recommendations."));
  assert.ok(!/\b(NaN|undefined|null)\b/.test(text)); r.page.leave();
});
check("drawer: closing it removes the address parameter; leaving the page closes it without touching the address and cancels its loads", async () => {
  const r = pageRig(); await r.page.render(r.root); r.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); const d = r.stash.opens[0];
  d.close(); assert.strictEqual(d.closed, 1); assert.strictEqual(r.hist.replaced[r.hist.replaced.length - 1], "#research"); assert.strictEqual(r.dwin.location.hash, "#research");
  const l = pageRig(); await l.page.render(l.root); const g = l.gate("news"); l.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); const d2 = l.stash.opens[0], n = l.hist.replaced.length, writes = {...d2.root.writes};
  l.dwin.location.hash = "#portfolio"; l.page.leave(); assert.strictEqual(d2.closed, 1, "leaving closes the drawer"); assert.strictEqual(l.hist.replaced.length, n, "the address is left alone when the page is left");
  g.go(); await settle(); assert.deepStrictEqual(d2.root.writes, writes, "a late answer draws nothing"); assert.strictEqual(l.dwin.location.hash, "#portfolio"); r.page.leave();
});
check("drawer: #research?stock=SAMPLE-A opens it on render, with no look-up; closing the old one for another symbol leaves the address alone", async () => {
  const r = pageRig({hash: "#research?stock=SAMPLE-A"}); await r.page.render(r.root); await settle(); assert.strictEqual(r.stash.opens.length, 1); assert.strictEqual(r.stash.opens[0].o.title, "SAMPLE-A"); assert.strictEqual(r.hist.replaced.length, 0, "the address already says it");
  assert.strictEqual(r.counts.lookup || 0, 0); assert.strictEqual(r.counts.stock, 1);
  r.dwin.location.hash = "#research?stock=SAMPLE-C"; r.dwin.fire("hashchange"); await settle(); assert.strictEqual(r.stash.opens.length, 2); assert.strictEqual(r.stash.opens[0].closed, 1); assert.strictEqual(r.stash.opens[1].o.title, "SAMPLE-C"); assert.strictEqual(r.hist.replaced.length, 0);
  r.dwin.fire("hashchange"); assert.strictEqual(r.stash.opens.length, 2, "the same symbol again opens nothing new");
  r.dwin.location.hash = "#research"; r.dwin.fire("hashchange"); assert.strictEqual(r.stash.opens[1].closed, 1); r.page.leave(); assert.strictEqual(r.dwin.live(), 0, "the hashchange listener is gone");
  const o = pageRig({hash: "#overview?stock=SAMPLE-A"}); await o.page.render(o.root); assert.strictEqual(o.stash.opens.length, 0, "only on the research page"); o.page.leave();
});
check("drawer: a symbol the services would refuse shows as plain text with one message, no parts, nothing sent", async () => {
  const ResearchService = require(path.join(dir, "services", "research-service.js")), DealsService = require(path.join(dir, "services", "deals-service.js")), sent = [];
  const Api = {get: (p) => { sent.push(p); return Promise.resolve({}); }, post: () => { throw new Error("post"); }};
  for (const hostile of ["%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E", "..%2F..%2Fetc", "A%20B", "%3Cb%3Ex%3C%2Fb%3E", "A".repeat(26), "A".repeat(21), "%C3%A9", "A%2FB"]) {
    const r = pageRig({hash: "#research?stock=" + hostile}); const real = ResearchService.create(Api), deals = DealsService.create(Api);
    Object.assign(r.deps.Research, {validSymbol: real.validSymbol, stock: real.stock, candles: real.candles, news: real.news, announcements: real.announcements}); Object.assign(r.deps.Deals, {insiderFor: deals.insiderFor, fundsFor: deals.fundsFor});
    await r.page.render(r.root); await settle(); const d = r.stash.opens[0]; assert.ok(d, hostile); assert.strictEqual(d.o.title, decodeURIComponent(hostile), "the title is plain text for the drawer to escape");
    assert.ok(d.o.html.includes("That is not a stock code.") && !d.o.html.includes("data-section") && !d.o.html.includes("data-retry") && !d.o.html.includes(decodeURIComponent(hostile).slice(0, 3) + "<") , hostile + " " + d.o.html);
    assert.strictEqual(Object.keys(d.root.writes).length, 0, "no part is drawn"); r.page.leave();
  }
  assert.deepStrictEqual(sent, [], "not one request went out");
  const ok2 = pageRig({hash: "#research?stock=sample-a"}); await ok2.page.render(ok2.root); await settle(); assert.ok(!ok2.stash.opens[0].o.html.includes("not a stock code") && ok2.counts.stock === 1, "a lower-case code is fine"); ok2.page.leave();
});
check("drawer: Back or an address change while it is open leaves that address alone; closing it by itself removes only its own parameter", async () => {
  const r = pageRig(); await r.page.render(r.root); r.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); const d = r.stash.opens[0], n = r.hist.replaced.length; assert.strictEqual(r.dwin.location.hash, "#research?stock=SAMPLE-A");
  r.dwin.location.hash = "#overview"; d.close(); assert.strictEqual(r.hist.replaced.length, n, "the shell closed the drawer after the address changed: nothing is rewritten"); assert.strictEqual(r.dwin.location.hash, "#overview");
  const e = pageRig(); await e.page.render(e.root); e.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); const m = e.hist.replaced.length; e.stash.opens[0].close(); assert.strictEqual(e.hist.replaced.length, m + 1); assert.strictEqual(e.dwin.location.hash, "#research", "Escape or Close: the parameter goes");
  const c = pageRig(); await c.page.render(c.root); c.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); const k = c.hist.replaced.length; c.dwin.location.hash = "#research?stock=SAMPLE-C"; c.stash.opens[0].close(); assert.strictEqual(c.hist.replaced.length, k, "another stock's address is not removed by this one closing");
  const o = pageRig(); await o.page.render(o.root); o.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); const q = o.hist.replaced.length; o.dwin.location.hash = "#research?x=1&stock=SAMPLE-A%20"; o.stash.opens[0].close(); assert.strictEqual(o.hist.replaced.length, q + 1, "the same stock with other parameters or a trailing space still counts");
  const src = fs.readFileSync(path.join(dir, "pages", "research-stock.js"), "utf8"); assert.strictEqual((src.match(/Address\.replace\(/g) || []).length, 2, "two replaces: open (from a click) and close (only while the address names this stock)");
  r.page.leave(); e.page.leave(); c.page.leave(); o.page.leave();
});
check("drawer: opened by an address change, focus goes into the drawer after the app's own focus move", async () => {
  const r = pageRig({hash: "#research?stock=SAMPLE-A"}); await r.page.render(r.root); await settle(); assert.ok(!r.stash.focused, "nothing is focused before the app has moved focus"); const queued = r.stash.timeouts.filter((x) => x.on && x.ms === 0); assert.strictEqual(queued.length, 1, "one deferred step, after the page area was focused");
  r.stash.inside = false; r.flush(); assert.strictEqual(r.stash.focused, 1, "the close button gets focus"); r.page.leave();
  const b = pageRig(); await b.page.render(b.root); b.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); assert.strictEqual(b.stash.timeouts.filter((x) => x.ms === 0).length, 0, "opened by the card's own button: focus is already in the drawer"); b.page.leave();
  const k = pageRig({hash: "#research?stock=SAMPLE-A"}); await k.page.render(k.root); k.stash.inside = true; k.flush(); assert.ok(!k.stash.focused, "focus already inside: left alone"); k.page.leave();
  const g = pageRig({hash: "#research?stock=SAMPLE-A"}); await g.page.render(g.root); g.stash.opens[0].close(); g.flush(); assert.ok(!g.stash.focused, "a drawer that was closed meanwhile takes no focus"); g.page.leave();
});
check("drawer: a stock read less than a minute ago is not read again; a range change reads only the chart; failures are never kept", async () => {
  const r = pageRig(); await r.page.render(r.root); r.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); r.stash.opens[0].root.clickAct("show-news"); await settle();
  const first = {...r.counts}; r.stash.opens[0].close(); r.clock.t = NOW + 30000; r.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); const d2 = r.stash.opens[1];
  for (const k of ["stock", "candles", "news", "announcements", "insider", "funds"]) assert.strictEqual(r.counts[k], first[k], k + " is not read again");
  assert.ok(textOf(d2.root.html("st-read")).includes("Read at 10:30 IST (an earlier read of this stock, less than a minute old)."), d2.root.html("st-read")); assert.ok(d2.root.html("st-news").includes("Sample Company A wins an invented order") && d2.root.html("st-price").includes("data-state=\"ready\""));
  assert.strictEqual(r.stash.chartMounts[r.stash.chartMounts.length - 1].o.range, "6M");
  const before = {...r.counts}; r.stash.chartMounts[r.stash.chartMounts.length - 1].o.onRange("1M"); await settle(); const after = r.counts; for (const k of ["stock", "news", "announcements", "insider", "funds"]) assert.strictEqual(after[k], before[k], "a range change reads only the chart: " + k); assert.strictEqual(after.candles, before.candles + 1);
  d2.close(); r.clock.t = NOW + 30000; r.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); assert.strictEqual(r.counts.candles, after.candles, "the 6M chart that was read is what is kept, not the 1M one");
  const again = r.stash.chartMounts[r.stash.chartMounts.length - 1].o; assert.deepStrictEqual([again.range, again.points.length], ["6M", 60], "the reopened chart is the 6M one"); r.stash.opens[2].close();
  r.clock.t = NOW + 61000; r.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); for (const k of ["stock", "candles", "announcements", "insider", "funds"]) assert.ok(r.counts[k] > first[k], k + " is read again after a minute"); assert.strictEqual(r.counts.news, first.news, "the news is not re-read unless asked"); r.stash.opens[3].close();
  const f = pageRig({answers: {stock: {__error: {status: 500, message: "x"}}}}); await f.page.render(f.root); f.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); f.stash.opens[0].close(); f.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); assert.strictEqual(f.counts.stock, 2, "a failed read is read again");
  const o = pageRig(); await o.page.render(o.root); o.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); o.stash.opens[0].close(); await o.page.render(o.root); o.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); assert.strictEqual(o.counts.stock, 2, "leaving and coming back starts clean"); r.page.leave(); f.page.leave(); o.page.leave();
});
check("drawer: engine errors reach the page: an unread stock, a failed news feed, rows kept with a failed read", async () => {
  const r = pageRig({answers: {stock: STOCK.stock_error, news: STOCK.news_error, insider: STOCK.insider_error}}); await r.page.render(r.root); r.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); const d = r.stash.opens[0]; d.root.clickAct("show-news"); await settle();
  assert.ok(d.root.html("st-price").includes('data-state="empty"') && textOf(d.root.html("st-price")).includes("Could not be read: RuntimeError: Yahoo did not answer (invented)") && !textOf(d.root.html("st-price")).includes("As of"));
  assert.ok(textOf(d.root.html("st-figures")).includes("Could not be read: RuntimeError: Yahoo did not answer (invented)")); assert.ok(textOf(d.root.html("st-news")).includes("Could not be read: news: RuntimeError: the feed did not answer (invented)") && !d.root.html("st-news").includes("No headlines"));
  assert.ok(d.root.html("st-insider").includes('data-state="ready"') && textOf(d.root.html("st-insider")).includes("Sample Person One") && textOf(d.root.html("st-insider")).includes("The latest read failed (NSE refused the request (invented)), so these rows are from the earlier read.")); r.page.leave();
});
check("research service: validSymbol is the engine's pattern with the Deals service's shorter limit", () => {
  const S = ResearchService.create({get: () => Promise.resolve({}), post: () => Promise.reject(1)});
  for (const ok1 of ["SAMPLE-A", "sample-a", " TCS ", "M&M", "A".repeat(20), "A.B", "^X"]) assert.strictEqual(S.validSymbol(ok1), true, ok1);
  for (const no of ["", " ", "A B", "A/B", "..", "A".repeat(21), "A".repeat(26), "<b>", "é", undefined, null, 5, {}, "A?x=1", "A#b", "A%26B"]) assert.strictEqual(S.validSymbol(no), false, String(no));
});
check("drawer: each part loads and fails on its own, with its own retry; a failed refresh of one part never touches the others", async () => {
  const r = pageRig({answers: {news: {__error: {status: 500, message: "boom"}}}}); await r.page.render(r.root); r.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); const d = r.stash.opens[0]; d.root.clickAct("show-news"); await settle();
  assert.ok(d.root.html("st-news").includes('data-state="error"') && d.root.html("st-news").includes('data-retry="st-news"') && !d.root.html("st-news").includes("boom"));
  for (const id of ["st-price", "st-chart", "st-figures", "st-announcements", "st-insider", "st-funds"]) assert.ok(d.root.html(id).includes('data-state="ready"'), id);
  delete r.deps.Research.news; r.deps.Research.news = () => Promise.resolve(clone(STOCK.news)); d.root.clickRetry("st-news"); await settle(); assert.ok(d.root.html("st-news").includes('data-state="ready"')); assert.strictEqual(r.counts.stock, 1, "a retry reads only its own part");
  const s = pageRig({answers: {stock: {__error: {status: 500, message: "x"}}, funds: {__error: {status: 500, message: "x"}}}}); await s.page.render(s.root); s.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); const e = s.stash.opens[0];
  assert.deepStrictEqual(["st-price", "st-figures", "st-funds"].map((i) => /data-state="error"/.test(e.root.html(i))), [true, true, true]); assert.ok(/data-state="ready"/.test(e.root.html("st-chart")) && /data-state="ready"/.test(e.root.html("st-news")) && /data-state="ready"/.test(e.root.html("st-insider")));
  assert.strictEqual(e.title.textContent, "SAMPLE-A"); r.page.leave(); s.page.leave();
});
check("drawer: the chart range change reads that range once; a failure keeps the chart and its range and says so", async () => {
  const r = pageRig(); await r.page.render(r.root); r.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); const d = r.stash.opens[0], c0 = r.stash.chartMounts[0];
  c0.o.onRange("6M"); await settle(); assert.strictEqual(r.counts.candles, 1, "the range already showing is not read again"); c0.o.onRange("5Y"); c0.o.onRange("x"); await settle(); assert.strictEqual(r.counts.candles, 1);
  c0.o.onRange("1M"); await settle(); assert.strictEqual(r.counts.candles, 2); assert.deepStrictEqual(r.args.candles[1], ["SAMPLE-A", "1M"]); const c1 = r.stash.chartMounts[r.stash.chartMounts.length - 1]; assert.strictEqual(c1.o.range, "1M"); assert.strictEqual(c1.o.points.length, STOCK.candles["1M"].bars.length); assert.ok(r.stash.chartMounts[0].destroys >= 1, "the old chart is destroyed");
  r.deps.Research.candles = () => Promise.reject({status: 500, message: "x"}); c1.o.onRange("1Y"); await settle(); const c2 = r.stash.chartMounts[r.stash.chartMounts.length - 1];
  assert.strictEqual(c2.o.range, "1M", "the range that is really shown"); assert.ok(textOf(d.root.html("st-chart")).includes("Could not load the 1Y range. Showing 1M.") && d.root.html("st-chart").includes('data-state="ready"'));
  r.deps.Research.candles = () => Promise.resolve(clone(STOCK.candles_empty)); c2.o.onRange("6M"); await settle(); assert.ok(d.root.html("st-chart").includes('data-state="empty"') && d.root.html("st-chart").includes("price history unavailable")); r.page.leave();
});
check("drawer: outside links carry rel and target, other addresses stay plain text, engine text is escaped", async () => {
  const st = clone(STOCK); st.news.items[0].title = "<img src=x onerror=1> hot"; st.announcements.announcements[0].text = "<script>x</script>"; st.insider_for.trades[0].person = "<b>p</b>"; st.funds_for.trades[0].client = "<i>c</i>"; st.stock.name = "<u>n</u>"; st.news.items[2].title = "<s>no link</s> title";
  const r = pageRig({stockFixture: st}); await r.page.render(r.root); r.root.clickAct("open-stock", {"data-symbol": "SAMPLE-A"}); await settle(); const d = r.stash.opens[0]; d.root.clickAct("show-news"); await settle(); const all = ["st-price", "st-figures", "st-news", "st-announcements", "st-insider", "st-funds"].map((i) => d.root.html(i)).join("");
  const links = all.match(/<a [^>]*>/g) || []; assert.strictEqual(links.length, 3, "two headlines and one filing"); for (const a of links) assert.ok(/^<a href="https?:\/\/[^"]+" target="_blank" rel="noopener noreferrer">$/.test(a), a);
  assert.ok(!all.includes("javascript:") && !all.includes("//evil.example") && !all.includes("href=\"//")); for (const raw of ["<img", "<script>", "<b>p</b>", "<i>c</i>", "<u>n</u>", "<s>no link</s>"]) assert.ok(!all.includes(raw), raw); assert.ok(all.includes("&lt;s&gt;no link&lt;/s&gt; title"), "a headline with no usable link is escaped text");
  assert.ok(all.includes("&lt;img src=x onerror=1&gt; hot") && all.includes("&lt;script&gt;x&lt;/script&gt;") && all.includes("&lt;b&gt;p&lt;/b&gt;") && all.includes("&lt;i&gt;c&lt;/i&gt;")); assert.strictEqual(d.title.textContent, "<u>n</u>", "the title goes to the drawer as plain text, which escapes it"); r.page.leave();
});
check("drawer: the page only reads, and the look-up is sent from one place only", () => {
  const src = ["research-stock.js", "stock-model.js"].map((f) => fs.readFileSync(path.join(dir, "pages", f), "utf8")).join("\n"), code = src.split("\n").map((l) => l.split(/ \/\/ /)[0]).filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.ok(!/\.post\(|fetch\(|XMLHttpRequest|localStorage|sessionStorage|document\.cookie|eval\(|new Function|\.innerHTML\s*\+=|window\.open|\/api\//.test(code), "no write, no storage, no address of its own");
  assert.strictEqual((code.match(/Research\.lookup\(/g) || []).length, 1, "the look-up is called in one place (the explicit submit)"); assert.strictEqual((code.match(/function doLookup/g) || []).length, 1);
  const open = code.slice(code.indexOf("function openStock"), code.indexOf("function fromAddress")), load = code.slice(code.indexOf("function loadPart"), code.indexOf("function onRange")); assert.ok(!/doLookup|lookup/i.test(open + load), "opening the drawer never reaches the look-up");
});
check("research page: recent runs draw with a fold button per group", async () => {
  const r = pageRig(); await r.page.render(r.root); const h = r.root.html("rs-runs"), text = strip(h);
  assert.ok(text.includes("baseline: recorded as seen, not analysed") && text.includes("dry run") && text.includes("$0.0648") && text.includes("cost not known") && /nothing new\s*, 5 checks/.test(text));
  assert.ok(!/rs-cost">Not available/.test(h), "a run with no cost shows none, not Not available");
  assert.ok(/<button type="button" class="rs-fold-btn" data-fold-key="2026-12-14T08:30:00\+00:00" aria-expanded="false" aria-controls="rs-group-6">/.test(h) && /id="rs-group-6" hidden/.test(h));
  r.root.clickFold("2026-12-14T08:30:00+00:00"); const o = r.root.html("rs-runs"); assert.ok(o.includes('aria-expanded="true"') && !/id="rs-group-6" hidden/.test(o) && strip(o).includes("skipped"));
  assert.ok(r.root.focused.some((f) => f.startsWith("fold:")), "focus stays on the fold button");
  r.root.clickFold("2026-12-14T08:30:00+00:00"); assert.ok(r.root.html("rs-runs").includes('aria-expanded="false"'));
  r.root.clickFold(undefined); r.root.clickFold("x"); r.page.leave();
});
check("research page: Refresh asks the scorecard once, is off while it runs, and a press while it runs does nothing", async () => {
  const r = pageRig(); await r.page.render(r.root); assert.strictEqual(r.counts.scorecard, 1);
  const g = r.gate("scorecard"); r.root.clickAction("refresh-track"); await settle();
  assert.strictEqual(r.counts.scorecard, 2); assert.ok(/data-action="refresh-track" disabled/.test(r.root.html("rs-track")) && r.root.html("rs-track").includes("Refreshing…") && r.root.html("rs-track").includes('data-state="ready"'), "the figures stay while it reads");
  r.root.clickAction("refresh-track"); r.root.clickAction("refresh-track", true); r.root.clickRetry("rs-track"); await settle(); assert.strictEqual(r.counts.scorecard, 2);
  g.go(); await settle(); assert.ok(!/data-action="refresh-track" disabled/.test(r.root.html("rs-track")) && r.root.html("rs-track").includes('data-state="ready"'));
  r.root.clickAction("refresh-track"); await settle(); assert.strictEqual(r.counts.scorecard, 3); assert.strictEqual(r.counts.state, 1, "the state is not re-read by Refresh"); r.page.leave();
});
check("research page: a 500 from the scorecard marks only the track record, with a working retry", async () => {
  const r = pageRig({answers: {scorecard: {__error: {status: 500, message: "boom"}}}}); await r.page.render(r.root);
  const t = r.root.html("rs-track"); assert.ok(t.includes('data-state="error"') && t.includes("Could not load this. Try again.") && t.includes('data-retry="rs-track"') && !t.includes("boom") && !/Read at/.test(t), "a failed read is not stamped as read");
  assert.ok(r.root.html("rs-recs").includes('data-state="ready"') && r.root.html("rs-runs").includes('data-state="ready"'));
  r.fixture.scorecard = clone(FIXTURE.scorecard); r.deps.Research.scorecard = () => Promise.resolve(clone(FIXTURE.scorecard)); r.root.clickRetry("rs-track"); await settle();
  assert.ok(r.root.html("rs-track").includes('data-state="ready"') && r.root.focused.includes("rs-track")); r.page.leave();
});
check("research page: a failing state marks both sections that read it and nothing else; each retry is its own", async () => {
  const r = pageRig({answers: {state: {__error: {status: 500, message: "x"}}}}); await r.page.render(r.root);
  assert.ok(r.root.html("rs-recs").includes('data-state="error"') && r.root.html("rs-runs").includes('data-state="error"') && r.root.html("rs-track").includes('data-state="ready"'));
  const n = r.counts.state; r.root.clickRetry("rs-runs"); await settle(); assert.strictEqual(r.counts.state, n + 1, "one retry is one read of what that section needs");
  assert.ok(r.root.html("rs-recs").includes('data-state="error"'), "the other section is untouched by this retry");
  const a = pageRig({answers: {approvals: {__error: {status: 500, message: "x"}}}}); await a.page.render(a.root);
  assert.ok(a.root.html("rs-recs").includes('data-state="ready"') && a.root.html("rs-recs").includes("Not known"), "a failed approvals read leaves the cards and says the permission is not known"); a.page.leave(); r.page.leave();
});
check("research page: late answers after leave() draw nothing, and an older answer never replaces a newer one", async () => {
  const r = pageRig(); const g = r.gate("scorecard"), gs = r.gate("state"); const done = r.page.render(r.root); await settle(); r.page.leave(); const w = {...r.root.writes};
  g.go(); gs.go(); await done; await settle(); assert.deepStrictEqual(r.root.writes, w, "nothing drew after leaving");
  const r2 = pageRig(); const a = r2.gate("scorecard"); r2.page.render(r2.root); await settle();   // the first scorecard is held; leave and render again
  r2.page.leave(); delete r2.gates.scorecard; r2.fixture.scorecard = clone(FIXTURE.scorecard_empty); const p2 = r2.page.render(r2.root); await p2; assert.ok(r2.root.html("rs-track").includes('data-state="empty"'));
  a.go(); await settle(); assert.ok(r2.root.html("rs-track").includes('data-state="empty"'), "the older, slower answer did not overwrite the newer one"); r2.page.leave();
});
check("research page: the state is read again every 60 seconds while shown and visible, the scorecard is not", async () => {
  const r = pageRig(); await r.page.render(r.root); assert.strictEqual(r.timers.fns.length, 1); assert.strictEqual(r.timers.fns[0].ms, 60000);
  r.timers.fns[0].f(); await settle(); assert.strictEqual(r.counts.state, 2); assert.strictEqual(r.counts.approvals, 2); assert.strictEqual(r.counts.scorecard, 1);
  assert.ok(!r.root.html("rs-recs").includes('data-state="loading"'), "a re-read keeps the cards on screen");
  r.doc.hidden = true; r.timers.fns[0].f(); await settle(); assert.strictEqual(r.counts.state, 2, "a hidden tab does not poll");
  r.doc.fire("visibilitychange"); assert.strictEqual(r.timers.cleared, 1); r.doc.hidden = false; r.doc.fire("visibilitychange"); await settle(); assert.strictEqual(r.counts.state, 3); assert.strictEqual(r.timers.fns.length, 2);
  r.page.leave(); assert.strictEqual(r.timers.cleared, 2); assert.strictEqual(r.doc.live(), 0); assert.strictEqual(r.root.listeners.click.length, 0);
  const gone = r.root.removes; r.page.leave(); assert.strictEqual(r.root.removes, gone, "leaving twice removes each listener once"); assert.strictEqual(r.win.live(), 0, "the resize listener is gone too");
});
check("research page: a page that starts in a hidden tab does not poll until shown; render twice leaves no extra listener", async () => {
  const r = pageRig(); r.doc.hidden = true; await r.page.render(r.root); assert.strictEqual(r.timers.fns.length, 0);
  r.doc.hidden = false; r.doc.fire("visibilitychange"); await settle(); assert.strictEqual(r.timers.fns.length, 1);
  await r.page.render(r.root); assert.strictEqual(r.doc.live(), 1); assert.strictEqual(r.root.listeners.click.length, 1); r.page.leave();
});
check("research page: only GET reads are made, and only through the services it was given", async () => {
  const r = pageRig(); await r.page.render(r.root); r.root.clickAction("refresh-track"); await settle(); assert.deepStrictEqual(Object.keys(r.deps.Market).sort(), ["approvals", "regime", "state"]);
  const src = fs.readFileSync(path.join(dir, "pages", "research.js"), "utf8") + fs.readFileSync(path.join(dir, "pages", "research-model.js"), "utf8") + fs.readFileSync(path.join(dir, "pages", "permission.js"), "utf8");
  assert.ok(!/\.post\(|fetch\(|XMLHttpRequest|localStorage|sessionStorage|cookie|\bwindow\.open|\bhref=|innerHTML\s*\+=|eval\(|new Function/.test(src.replace(/\/\/.*$/gm, "")), "no write, no storage, no link, no dynamic code");
  assert.ok(!/\/api\//.test(src.replace(/\/\/.*$/gm, "")), "the page names no route; the services do"); r.page.leave();
});
check("research page: an empty engine says so in each section", async () => {
  const r = pageRig({fixture: Object.assign(clone(FIXTURE), {state: FIXTURE.state_empty, scorecard: FIXTURE.scorecard_empty})}); await r.page.render(r.root);
  assert.ok(r.root.html("rs-recs").includes('data-state="empty"') && r.root.html("rs-recs").includes("No recommendations yet."));
  assert.ok(r.root.html("rs-track").includes('data-state="empty"') && r.root.html("rs-track").includes("No recommendations to score yet.") && r.root.html("rs-track").includes('data-action="refresh-track"'));
  assert.ok(r.root.html("rs-runs").includes('data-state="empty"') && r.root.html("rs-runs").includes("No runs yet.")); r.page.leave();
});
check("research page: garbage answers never reach the page as NaN, undefined or null", async () => {
  const junk = [null, undefined, 5, "x", [], {}, {recommendations: [{}], runs: [{}], deals: [{}]}];
  for (const v of junk) {
    const r = pageRig({answers: {state: v === undefined ? {} : v, scorecard: v === undefined ? {} : v, approvals: v === undefined ? {} : v}}); await r.page.render(r.root);
    for (const s of ["rs-recs", "rs-track", "rs-runs"]) assert.ok(!/\b(NaN|undefined|null)\b/.test(strip(r.root.html(s))), s + " " + JSON.stringify(v) + strip(r.root.html(s)).slice(0, 200));
    r.page.leave();
  }
});
check("permission: moved out of the Overview's model, one copy, the Overview's own words unchanged", () => {
  const ov = require(path.join(dir, "pages", "overview-model.js")); const fxo = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "overview-live.json"), "utf8"));
  const raw = {}; for (const k of Object.keys(fxo)) raw[k] = ok(fxo[k]);
  assert.strictEqual(ov.build(raw, NOW, null).latest[0].permission, Permission.text(raw.state, raw.approvals));
});

check("clock: the look-up's price time is made from the page's clock, in the model and in the card the page draws", async () => {
  const at = "2026-12-14T15:30:00+05:30", card = (now) => StockModel.card(lookupOf("lookup", {price_at: at}), null, now);
  assert.strictEqual(card(NOW).priceTime, "14 Dec, 15:30 IST"); assert.strictEqual(card(Date.parse("2026-12-14T12:00:00Z")).priceTime, "15:30 IST"); assert.strictEqual(card(null).priceTime, "14 Dec 2026, 15:30 IST");
  const r = pageRig({answers: {lookup: Object.assign(clone(STOCK.lookup), {price_at: at})}}); await r.page.render(r.root); r.root.input.value = "SAMPLE-A"; r.root.clickAct("lookup"); await settle();
  assert.ok(textOf(r.root.html("rs-card")).includes("Price time 14 Dec, 15:30 IST"), "the page hands its own clock to the card"); r.page.leave();
});

// ==== AI research in the Practice context (stage 9b, part 1, task 7) ============================================================================================================
// The real page over the document model (tests/next_context_rigs.js); the practice look-up goes through the real practice service and shell client over a fake `fetch`.
const CTX = require("./next_context_rigs.js");
const CTX_BASE = JSON.parse(fs.readFileSync(path.join(__dirname, "next_context_live_baseline.json"), "utf8"));
const ctxOnly = (prefix) => Object.fromEntries(Object.entries(CTX_BASE).filter(([k]) => k.indexOf(prefix + "-") === 0));
const P_LOOKUP = CTX.fx("practice-answers").lookup;
async function rsRig(account, o) {
  o = o || {};
  const kit = CTX.practiceKit(dir, {gets: {"/demo/api/lookup?ticker=SAMPLE-A": P_LOOKUP}}); kit.env.account = account;
  const extra = {account: kit.account, practiceLookup: kit.practiceLookup}; if (o.noLookup) delete extra.practiceLookup;
  const r = CTX.researchRig(dir, o.kind || "full", extra);
  r.kit = kit; r.slot = (name) => r.root.querySelector('[data-slot="' + name + '"]');
  await r.page.render(r.root); await CTX.settle();
  return r;
}
check("research, Live: the markup of the page, with and without a look-up, is byte for byte what it was before the Practice context was added, with and without the new parts handed in", async () => {
  assert.deepStrictEqual(Object.keys(ctxOnly("research")), ["research-full", "research-empty", "research-lookup"]);
  assert.deepStrictEqual(await CTX.liveMarkup(dir, undefined, "research"), ctxOnly("research"));
  const never = () => { throw new Error("the practice side was asked in Live"); };
  assert.deepStrictEqual(await CTX.liveMarkup(dir, {account: () => "live", practiceLookup: never}, "research"), ctxOnly("research"));
  assert.deepStrictEqual(await CTX.liveMarkup(dir, {account: () => "practice ", practiceLookup: never}, "research"), ctxOnly("research"), "only the exact word is Practice");
});
check("research, Practice: one line says what is the same in both accounts and that the look-up reads the practice account; the recommendations, the track record and the runs are drawn exactly as in Live", async () => {
  const p = await rsRig("practice"), l = await rsRig("live");
  assert.strictEqual(p.root.querySelector(".practice-notice").textContent, "Same in Live and Practice: recommendations, the track record and recent runs are Claude's research, not account money. " +
    "Permission and Order on a card describe the real agent. The look-up reads the practice account.");
  assert.strictEqual(l.root.querySelector(".practice-notice"), null); assert.strictEqual(p.root.querySelector(".rs-page").getAttribute("data-account"), "practice");
  for (const name of ["rs-recs", "rs-track", "rs-runs"]) { assert.ok(p.slot(name).innerHTML.length > 500, name); assert.strictEqual(p.slot(name).innerHTML, l.slot(name).innerHTML, name + " is the same in both accounts"); }
  assert.strictEqual(p.root.querySelector("[data-practice-lookup]").textContent, "Practice view: the look-up reads the practice account (what it holds, and the price it sees). Type an NSE code, or choose a suggestion.");
  assert.strictEqual(l.root.querySelector("[data-practice-lookup]"), null);
  assert.deepStrictEqual(p.kit.calls, [], "drawing the page asks the practice side nothing"); assert.deepStrictEqual(p.calls.slice().sort(), ["approvals", "scorecard", "state"]);
  assert.ok(!/Paper buy|Buy now|Execute|Paper trading only/.test(p.root.textContent));
  p.page.leave(); l.page.leave();
});
check("research, Practice: the look-up is read from the practice side and never from the Live address, so 'The practice account holds' is the practice account's own holding", async () => {
  const p = await rsRig("practice"); await p.lookUp("sample-a");
  assert.deepStrictEqual(p.kit.calls, [{method: "GET", url: "/demo/api/lookup?ticker=SAMPLE-A"}]);
  assert.ok(!p.calls.some((c) => /^lookup/.test(c)), "the Live look-up was not asked: " + p.calls.join());
  const card = p.slot("rs-card"), pos = P_LOOKUP.position;
  assert.strictEqual(card.querySelector(".rs-held").textContent, "The practice account holds " + Format.number(pos.qty) + " shares, average price " + Format.inr(pos.avg_entry_price) + "; stop at " + Format.inr(pos.stop) + " (" + pos.stop_label + ").");
  assert.ok(card.textContent.includes("Sample Company A") && card.textContent.includes(Format.inr(P_LOOKUP.price)));
  // every rupee amount on the card is a field of the practice side's answer: nothing is worked out, and nothing of the Live account is beside it
  const fields = [P_LOOKUP.price, pos.avg_entry_price, pos.stop].map((v) => Format.inr(v));
  for (const amount of card.textContent.match(/₹[\d,]+(?:\.\d+)?/g) || []) assert.ok(fields.includes(amount), amount);
  assert.strictEqual(card.querySelectorAll("button").length, 1); assert.strictEqual(card.querySelector("button").textContent, "Open stock page", "the card offers a read only: no buy, sell or order control");
  p.page.leave();
  // in Live the same press asks the Live look-up, as before, and the practice side nothing
  const l = await rsRig("live"); await l.lookUp("sample-a");
  assert.deepStrictEqual(l.kit.calls, []); assert.deepStrictEqual(l.calls.filter((c) => /^lookup/.test(c)), ["lookup sample-a"]); l.page.leave();
});
check("research, Practice: text that is not a stock code is sent nowhere and the page says why; with no practice look-up handed in nothing is looked up and the Live one is never used in its place", async () => {
  const p = await rsRig("practice");
  for (const text of ["Sample Company A", "tata motors", "a b", "x".repeat(21), "sample/a"]) {
    await p.lookUp(text);
    assert.strictEqual(p.slot("rs-card").textContent, "In the Practice view the look-up takes an NSE code. Choose a suggestion, or type the code.", text);
  }
  assert.deepStrictEqual(p.kit.calls, []); assert.ok(!p.calls.some((c) => /^lookup/.test(c)));
  assert.strictEqual(p.root.querySelector('button[data-action="lookup"]').disabled, false, "the button is not left busy");
  await p.lookUp("SAMPLE-A"); assert.strictEqual(p.kit.calls.length, 1, "a code still works afterwards"); p.page.leave();
  const n = await rsRig("practice", {noLookup: true}); await n.lookUp("SAMPLE-A");
  assert.strictEqual(n.slot("rs-card").textContent, "The practice look-up is not available here. Nothing was looked up.");
  assert.deepStrictEqual(n.kit.calls, []); assert.ok(!n.calls.some((c) => /^lookup/.test(c)), "the Live look-up is not a fallback"); n.page.leave();
  // a practice look-up that fails says so with its retry; it is not asked for again by itself and the Live one is not tried
  const f = await rsRig("practice"); delete f.kit.gets["/demo/api/lookup?ticker=SAMPLE-A"]; await f.lookUp("SAMPLE-A");
  assert.ok(f.slot("rs-card").textContent.includes("Could not load this. Try again.")); assert.strictEqual(f.kit.calls.length, 1); assert.ok(!f.calls.some((c) => /^lookup/.test(c))); f.page.leave();
});
check("research, Practice: hostile text in the practice side's answer is shown as text, never as markup", async () => {
  const kit = CTX.practiceKit(dir, {gets: {"/demo/api/lookup?ticker=SAMPLE-A": Object.assign(CTX.clone(P_LOOKUP), {name: '<i id="evil">x</i>', momentum_summary: "<b>bold</b> & more",
    position: {qty: 3, avg_entry_price: 10, stop: 9, stop_label: '<u id="evil2">u</u>'}})}});
  const r = CTX.researchRig(dir, "full", {account: kit.account, practiceLookup: kit.practiceLookup}); await r.page.render(r.root); await CTX.settle(); await r.lookUp("SAMPLE-A");
  const card = r.root.querySelector('[data-slot="rs-card"]');
  assert.strictEqual(card.querySelectorAll("#evil, #evil2, i, u, b").length, 0); assert.ok(card.textContent.includes('<i id="evil">x</i>') && card.textContent.includes('(<u id="evil2">u</u>)') && card.textContent.includes("<b>bold</b> & more"));
  r.page.leave();
});
check("research: the page is drawn again when the account changes, and going back to Live gives the Live markup byte for byte", async () => {
  const r = await rsRig("live");
  assert.deepStrictEqual(CTX.mark(CTX.markupOf(r)), CTX_BASE["research-full"]);
  r.kit.env.account = "practice"; r.page.leave(); await r.page.render(r.root); await CTX.settle();
  assert.ok(r.root.querySelector(".practice-notice") && r.root.querySelector("[data-practice-lookup]"));
  r.kit.env.account = "live"; r.page.leave(); await r.page.render(r.root); await CTX.settle();
  assert.deepStrictEqual(CTX.mark(CTX.markupOf(r)), CTX_BASE["research-full"], "nothing of the Practice view is left behind");
  await r.lookUp("SAMPLE-A"); assert.deepStrictEqual(CTX.mark(CTX.markupOf(r)), CTX_BASE["research-lookup"]); assert.deepStrictEqual(r.kit.calls, []);
  r.page.leave();
});

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
