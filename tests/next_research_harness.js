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

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
