// Drives the research service in trading_agent/ui/next/ under Node, with fakes for the network.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_research.py.
const assert = require("assert");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const ResearchService = require(path.join(dir, "services", "research-service.js"));
const ApiClient = require(path.join(dir, "services", "api-client.js"));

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
check("research service: candles takes only the three ranges; anything else is refused and sends nothing", async () => {
  const r = rig(), S = ResearchService.create(r.Api);
  for (const bad of ["5Y", "1D", "All", "1m", "6m", "", " 1M", "1M ", "1M&x=1", undefined, null, 1, ["1M"]]) await assert.rejects(() => S.candles("SAMPLE-A", bad), REFUSED, String(bad));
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
check("research service: failures come back untouched, once", async () => {
  const err = {status: 500, message: "boom"}, calls = [];
  const S = ResearchService.create({get: (p) => (calls.push(p), Promise.reject(err)), post: () => { throw new Error("post"); }});
  await assert.rejects(() => S.scorecard(), (e) => e === err); assert.strictEqual(calls.length, 1);
  assert.ok(!Object.keys(S).some((k) => /post|send|approve/i.test(k)));
});

// ======================= the page model and the page (stage 6, task 5): recommendations, track record, recent runs =========================
const fs = require("fs");
const Loader = require(path.join(dir, "state", "loader.js"));
const Format = require(path.join(dir, "components", "format.js"));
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
check("recommendations: five separate things per card; filters is null and reads Not available; confidence is the engine's word", () => {
  const m = recsOf();
  assert.strictEqual(m.state, "ready"); assert.strictEqual(m.cards.length, 8);
  for (const c of m.cards) {
    assert.strictEqual(c.filters, null); assert.strictEqual(c.order, "No order linked"); assert.strictEqual(c.permission, "No order is placed in this mode");
    assert.ok(["buy", "sell", "watch", "hold"].map((x) => x.toUpperCase()).includes(c.call), c.call);
    assert.ok(c.confidence === undefined || ["low", "medium", "high"].includes(c.confidence), String(c.confidence));
    const html = AnalysisCard.html(c); assert.ok(/Buy filters<\/dt><dd>Not available<\/dd>/.test(html), html);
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
  assert.strictEqual(m.dismissedNote, "Dismiss and restore stay on the current dashboard for now.");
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
check("recommendations: sources are the investor and every disclosed deal on the same share, inputs to research", () => {
  const m = recsOf(), a = cardOf(m, "SAMPLE-A", "BUY");
  assert.deepStrictEqual(a.sources, [{kind: "prompt", text: "Prompted by Sample Investor One's deal"}, {kind: "deal", text: "Sample Investor One · Purchase · 1000 sh @ ₹100 · 12 Dec 2026"},
    {kind: "deal", text: "Sample Investor One · Purchase · 400 sh @ ₹98 · 20 Nov 2026"}]);
  assert.deepStrictEqual(cardOf(m, "SAMPLE-E").sources.map((s) => s.kind), ["prompt", "deal"]);
  assert.deepStrictEqual(cardOf(m, "SAMPLE-A", "HOLD").sources.slice(0, 1), [{kind: "deal", text: "Sample Investor One · Purchase · 1000 sh @ ₹100 · 12 Dec 2026"}]);
  assert.deepStrictEqual(cardOf(m, "SAMPLE-B").sources, [{kind: "prompt", text: "Prompted by Sample Investor One's deal"}]);
  const p = cardOf(m, "PORTFOLIO"); assert.deepStrictEqual(p.sources, []); assert.strictEqual(p.lookup, null);
  assert.strictEqual(a.lookup, "SAMPLE-A");
  const st = clone(FIXTURE.state); st.deals = Array.from({length: 12}, (_, i) => ({investor: "Sample Investor One", ticker: "sample-a", transaction: "Purchase", size: "1 sh", transaction_date: "2026-12-1" + (i % 10)})); st.recommendations[8].investor = "";
  const many = cardOf(Model.recommendations({state: ok(st), approvals: ok(FIXTURE.approvals)}, null, NOW), "SAMPLE-A", "BUY"); assert.strictEqual(many.sources.length, 9);
  assert.strictEqual(many.sources[8].text, "and 4 more disclosed deals on this share");
  st.deals = [{ticker: "SAMPLE-A"}, null, 5, {investor: "x"}]; const rough = cardOf(Model.recommendations({state: ok(st), approvals: ok(FIXTURE.approvals)}, null, NOW), "SAMPLE-A", "BUY");
  assert.strictEqual(rough.sources[rough.sources.length - 1].text, "Not available · Not available · Not available · date not known");
});
check("recommendations: the permission line is the shared one and follows the engine's mode", () => {
  assert.strictEqual(Permission.text(ok(FIXTURE.state), ok(FIXTURE.approvals)), "No order is placed in this mode");
  const dry = clone(FIXTURE.state); dry.settings.auto_trade_persisted = true;
  assert.strictEqual(Permission.text(ok(dry), ok(FIXTURE.approvals)), "Practice order only");
  const halt = clone(FIXTURE.state); halt.halt = {at: "x"}; assert.strictEqual(Permission.text(ok(halt), ok(FIXTURE.approvals)), "Trading is stopped");
  assert.strictEqual(Permission.text(ok(FIXTURE.state), bad(500, "x")), "Not known"); assert.strictEqual(Permission.text(bad(0, "x"), undefined), "Not known"); assert.strictEqual(Permission.text(), "Not known");
  const m = Model.recommendations({state: ok(FIXTURE.state), approvals: bad(500, "boom")}, null, NOW); assert.ok(m.cards.every((c) => c.permission === "Not known"), "a failed approvals read never reassures");
  assert.strictEqual(Model.recommendations({state: ok(FIXTURE.state)}, null, NOW).cards[0].permission, "Not known");
  const ov = require(path.join(dir, "pages", "overview-model.js")); assert.ok(!/PERMISSION|interpret\(/.test(fs.readFileSync(path.join(dir, "pages", "overview-model.js"), "utf8")), "one copy of the line");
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
check("recommendations: the page's freshness is the engine's own time and goes stale", () => {
  assert.deepStrictEqual(recsOf().freshness, {state: "fresh", asOf: "2026-12-15T05:00:00+00:00"});
  assert.strictEqual(Model.recommendations({state: ok(FIXTURE.state), approvals: ok(FIXTURE.approvals)}, null, NOW + 4 * 60000).freshness.state, "stale");
  const no = clone(FIXTURE.state); no.now = "x"; assert.strictEqual(Model.recommendations({state: ok(no), approvals: ok(FIXTURE.approvals)}, null, NOW).freshness.state, "unknown");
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
  assert.strictEqual(callOf(m, "SAMPLE-F")[0].verdict.text, "Not evaluated: RuntimeError: no price history (invented)");
  assert.deepStrictEqual(callOf(m, "SAMPLE-E")[0].verdict, {word: "Incomplete", text: "Incomplete: too recent", tone: "warning"});
  assert.strictEqual(callOf(m, "SAMPLE-C", "Sell").filter((c) => c.made.includes("14 Dec"))[0].verdict.text, "Not evaluated: no trading day after the recommendation yet");
  const one = clone(FIXTURE.scorecard); const row = one.rows[0]; row.correct = {"5": true, "20": null, "60": null}; assert.strictEqual(trackOf(ok(one)).calls.filter((c) => c.symbol === "SAMPLE-A" && c.call === "Buy")[0].verdict.text, "Passed: right at 5 days");
  row.correct = {"5": true, "20": false, "60": null}; assert.strictEqual(trackOf(ok(one)).calls.filter((c) => c.symbol === "SAMPLE-A" && c.call === "Buy")[0].verdict.text, "Failed: wrong at 20 days");
  row.correct = {"5": false, "20": false, "60": true}; row.excess = {"5": -0.5, "20": -0.5, "60": 0.5}; assert.strictEqual(trackOf(ok(one)).calls.filter((c) => c.symbol === "SAMPLE-A" && c.call === "Buy")[0].verdict.word, "Passed");
  const words = new Set(m.calls.map((c) => c.verdict.word)); for (const w of words) assert.ok(["Passed", "Failed", "Incomplete", "Not evaluated"].includes(w), w);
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
  const q = trackOf(ok(s)).table; assert.strictEqual(q[0].mean.text, "▲ +1.23%"); assert.strictEqual(q[0].mean.tone, "profit"); assert.strictEqual(q[0].expectancy, "+0.40R"); assert.strictEqual(q[0].right, "50.00%");
  assert.strictEqual(q[1].mean.text, "▼ −2.00%"); assert.strictEqual(q[1].mean.tone, "loss"); assert.strictEqual(q[1].expectancy, "−0.25R"); assert.strictEqual(q[1].right, "0.00%", "a 0 hit rate is a real figure");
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
  const m = trackOf(); assert.deepStrictEqual(m.notes, ["Compared with: own index fund.", "3 calls are too recent to score."]);
  const s = clone(FIXTURE.scorecard); s.summary.pending = 1; s.summary.assumed_membership = 2; s.summary.unknown_membership = 1; s.summary.membership_warnings = ["a warning in the engine's words", ""];
  assert.deepStrictEqual(trackOf(ok(s)).notes.slice(1), ["1 call is too recent to score.", "2 calls were scored against an index whose membership was assumed (before recorded history).",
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
check("runs: each shape in its own words, the cost with three decimals, flags as the record says", () => {
  const r = runsOf().rows;
  assert.strictEqual(r[7].what, "baseline: recorded as seen, not analysed"); assert.strictEqual(r[7].found, "3 new deals"); assert.strictEqual(r[7].cost, "");
  assert.strictEqual(r[5].what, "dry run"); assert.strictEqual(r[5].found, "2 new deals");
  assert.strictEqual(r[4].what, "2 recommendations · 0 orders · sample-model"); assert.strictEqual(r[4].cost, "$0.012");
  assert.strictEqual(r[3].what, "0 recommendations · 0 orders · sample-model · refused · fallback used"); assert.strictEqual(r[3].cost, "", "no cost known is left out, never $0");
  assert.strictEqual(r[2].what, "1 recommendations · 0 orders · sample-model · hit step limit"); assert.strictEqual(r[2].found, "1 new deal"); assert.strictEqual(r[2].cost, "$0.046");
  assert.strictEqual(r[0].what, "1 recommendations · 0 orders · sample-model · reply cut short"); assert.strictEqual(r[0].when, "10:00 IST");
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
  assert.strictEqual(m.rows[0].found, "new deals: Not available"); assert.strictEqual(m.rows[0].what, "Not available recommendations · Not available orders · model not recorded"); assert.strictEqual(m.rows[0].cost, "");
  assert.strictEqual(m.rows[1].when, "14 Dec, 09:00 IST"); assert.strictEqual(m.rows[2].when, "time not known");
  assert.strictEqual(runsOf(ok({runs: []})).state, "empty"); assert.strictEqual(runsOf(ok({runs: []})).message, "No runs yet.");
  for (const st of [bad(500, "x"), ok({}), ok({runs: "x"}), undefined]) assert.strictEqual(runsOf(st === undefined ? bad(0, "x") : st).state, "error");
  assert.strictEqual(Model.runs(undefined, NOW).state, "error");
});

// ---- the page -----------------------------------------------------------------------------------------------------------------------
function fakeRoot() {
  const root = {listeners: {}, adds: 0, removes: 0, slots: {}, writes: {}, focused: []};
  const names = ["rs-recs", "rs-track", "rs-runs", "rs-lookup"];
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
  root.querySelector = (sel) => { const m = /\[data-slot="([a-z-]+)"\]/.exec(sel); return m ? root.slots[m[1]] || null : null; };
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
  const Research = {scorecard: route("scorecard", "scorecard")};
  const timers = {fns: [], cleared: 0}, doc = target(), win = target(); let stored = over.lastVisit !== undefined ? over.lastVisit : MARKER, writes = 0;
  const deps = {Market, Research, Loader, Model, doc, win, now: () => NOW, LastVisit: {read: () => stored, mark: () => { writes++; }, exists: () => true},
    setInterval: (f, ms) => { timers.fns.push({f, ms, on: true}); return timers.fns.length; }, clearInterval: (id) => { if (timers.fns[id - 1] && timers.fns[id - 1].on) { timers.fns[id - 1].on = false; timers.cleared++; } }};
  return {deps, calls, counts, gate, gates, timers, doc, win, root: fakeRoot(), page: ResearchPage.create(deps), writes: () => writes, fixture};
}
const settle = () => new Promise((r) => setTimeout(r, 15));
const strip = (h) => h.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ");

check("research page: first paint is loading, then each section settles; the state and the approvals are asked once, the scorecard once", async () => {
  const r = pageRig(), done = r.page.render(r.root);
  for (const s of ["rs-recs", "rs-track", "rs-runs"]) assert.ok(r.root.html(s).includes('data-section="' + s + '"') && r.root.html(s).includes('data-state="loading"'), s);
  assert.strictEqual(r.root.html("rs-lookup"), "", "the look-up slot is left empty for the next task");
  await done;
  for (const s of ["rs-recs", "rs-track", "rs-runs"]) assert.ok(r.root.html(s).includes('data-state="ready"'), s);
  assert.deepStrictEqual(r.calls.slice().sort(), ["approvals", "scorecard", "state"]);
  assert.ok(r.root.html("rs-recs").includes("A recommendation is Claude's view, not an order.") && /Fresh · as of/.test(r.root.html("rs-recs")));
  assert.strictEqual(r.writes(), 0, "the last-visit marker is only read"); r.page.leave();
});
check("research page: the cards show the engine's reasoning and sources in full, hostile text is escaped", async () => {
  const r = pageRig(); await r.page.render(r.root); const h = r.root.html("rs-recs"), text = strip(h);
  assert.ok(text.includes("The deal is large against the usual size, the price is above its 200-day average and the sector is steady. The risk is a broad fall."));
  assert.ok(text.includes("Prompted by Sample Investor One's deal") && text.includes("Sample Investor One · Purchase · 1000 sh @ ₹100 · 12 Dec 2026") && text.includes("Inputs to research, not recommendations."));
  assert.ok(!h.includes("<img") && !h.includes("<b>today</b>") && !h.includes("<b>markup</b>") && h.includes("&lt;img src=x onerror=alert(1)&gt;") && h.includes("&lt;b&gt;today&lt;/b&gt;"));
  assert.ok(h.includes('data-new="true"') && /New since your last visit/.test(h) && /Suggested size ₹25,000/.test(h) && /Buy filters<\/dt><dd>Not available/.test(h) && /No order linked/.test(h) && /<dd>high<\/dd>/.test(h));
  assert.ok(h.includes('<details class="rs-fold" data-fold="dismissed"><summary>Dismissed (1)</summary>') && h.includes("Dismiss and restore stay on the current dashboard for now."));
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
check("research page: recent runs draw with a fold button per group", async () => {
  const r = pageRig(); await r.page.render(r.root); const h = r.root.html("rs-runs"), text = strip(h);
  assert.ok(text.includes("baseline: recorded as seen, not analysed") && text.includes("dry run") && text.includes("$0.012") && /nothing new\s*, 5 checks/.test(text));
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

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
