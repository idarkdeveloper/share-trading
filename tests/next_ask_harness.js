// Drives the view model of stage 9b, part 3 under Node: trading_agent/ui/next/pages/ask-model.js (the search rows, a share's three links, the question checks, the answer
// table, today's news, and the parts of voice that need no browser), on the fixture the engine built (tests/next_ask_answers.py -> tests/fixtures/next/ask.json).
// No browser, no DOM, no network. Prints {"n": checks run, "failures": [...]} for tests/test_next_ask.py. Invented names only.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const Format = require(path.join(dir, "components", "format.js"));
Format.requireClock(true);   // a time label made with no clock (undefined) fails the harness; only an explicit null means "no clock: the full date"
const Address = require(path.join(dir, "state", "address.js"));
const App = require(path.join(dir, "app.js"));
const T = require(path.join(dir, "pages", "tools-model.js"));
const M = require(path.join(dir, "pages", "ask-model.js"));

const failures = []; let n = 0;
function check(name, fn) { n++; try { fn(); } catch (e) { failures.push(name + ": " + (e && e.message || e)); } }

const FX = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "next", "ask.json"), "utf8"));
const SRC = fs.readFileSync(path.join(dir, "pages", "ask-model.js"), "utf8");
const clone = (v) => JSON.parse(JSON.stringify(v));
const ans = (k) => { assert.ok(k in FX && !FX[k].__error, k + " is not an answer"); return clone(FX[k]); };
const err = (k) => { assert.ok(FX[k] && FX[k].__error, k + " is not a refusal"); return clone(FX[k].__error); };
const DEST = App.DESTINATIONS.map((d) => ({id: d.id, label: d.label}));
const LIVE = M.context("live", "overview"), PRACTICE = M.context("practice", "portfolio"), REPLAY = M.context("live", "replay");
const HOSTILE = '<img src=x onerror=alert(1)> "quoted" & <b>bold</b>';
const JUNK = [undefined, null, 0, 1, "", "x", true, [], [1], {}, () => 1, NaN];
const strings = (v, out = []) => { if (typeof v === "string") out.push(v); else if (Array.isArray(v)) v.forEach((x) => strings(x, out)); else if (v && typeof v === "object") Object.keys(v).forEach((k) => strings(v[k], out)); return out; };
const ready = (matches) => ({state: "ready", matches: clone(matches)});
const kinds = (r) => r.rows.map((x) => x.kind);
const everyAnswer = () => { const out = []; for (const k of Object.keys(FX)) { const v = FX[k]; if (v && typeof v === "object" && !Array.isArray(v) && typeof v.intent === "string") out.push([k, v]); else if (k === "tabs" || k === "tabs_by_model") for (const t of Object.keys(v)) out.push([k + "." + t, v[t]]); } return out; };
const OWN_PAGES = new Set(App.DESTINATIONS.map((d) => d.id));
// an address of this shell and nothing else: "#<one of the eight>" with at most the parameters this part writes
const ownAddress = (h) => { const a = Address.parse(h); return typeof h === "string" && h.charAt(0) === "#" && OWN_PAGES.has(a.page) && Address.build(a.page, a.params) === h && Object.keys(a.params).every((k) => ["stock", "size", "account", "buy"].includes(k)); };

check("foreign: the model's rule for a US, UK or Japan code is the shell's one rule (components/markets.js), and the file keeps no pattern of its own", () => {
  const Markets = require("../trading_agent/ui/next/components/markets.js");
  for (const s of ["SAMPLEUS.US", "SAMPLE.L", "7203.T", "SAMPLE-A", "US", ".US", "SAMPLE.BO", "", null, undefined, 5]) assert.strictEqual(M.isForeign(s), Markets.of(s) !== null, String(s));
  assert.ok(!/US\|L\|T/.test(require("fs").readFileSync(require("path").join(__dirname, "../trading_agent/ui/next/pages/ask-model.js"), "utf8")));
});
check("fixture: invented names only, and every kind of answer the model has to word is there", () => {
  for (const k of ["stock", "stock_one", "stock_checklist", "stock_foreign", "stock_as_typed", "chart", "size", "page_details", "page_chart", "page_size", "page_news", "tabs", "tab_practice_word", "tabs_by_model",
    "health", "portfolio_live", "portfolio_practice", "portfolio_live_open", "portfolio_practice_open", "portfolio_today_live", "portfolio_today_practice", "portfolio_movers_live", "portfolio_cash_live",
    "portfolio_cash_practice", "portfolio_not_loaded", "ideas", "market_open", "market_closed", "market_us", "market_tomorrow", "deals", "deals_none", "summary", "top_ready", "top_gainers", "top_loading", "news",
    "news_market", "news_stock", "refused", "refused_on_page", "unknown", "unknown_injection", "unknown_company", "model_stock", "model_portfolio", "model_not_allowed", "model_absent", "search_matches", "search_one",
    "search_code", "search_none", "search_one_letter", "news_items", "news_one_stock", "news_market_note", "news_bad_stock", "news_last_day", "news_none", "news_too_many", "too_long", "bad_ticker", "too_many", "switched_off"])
    assert.ok(k in FX, k);
  assert.strictEqual(Object.keys(FX).length, 64);
  for (const m of JSON.stringify(FX).match(/SAMPLE-?[A-Z]+\b|Sample [A-Z][A-Za-z]+ [A-Za-z]+/g)) assert.ok(/^SAMPLE-[A-H]$|^SAMPLEUS$|^Sample Investor (One|Two)$|^Sample Company [A-H]$|^Sample US Company$|^Sample (Wire|Desk)$/.test(m) || /^Sample Company [A-H] /.test(m + " "), m);
  const intents = new Set(everyAnswer().map(([, v]) => v.intent));
  assert.deepStrictEqual(Array.from(intents).sort(), ["followed_deals", "ideas", "market_status", "market_summary", "market_top", "news_today", "open_chart", "open_size", "open_stock", "open_tab", "portfolio_summary", "refused", "show_health", "unknown"]);
  assert.ok(everyAnswer().length >= 55);
});

// ==== the search ==========================================================================================================================
check("search: nothing typed gives no rows and no note; one letter matches pages only and asks no share search", () => {
  for (const t of ["", "   ", "\n", undefined, null, 5, {}]) assert.deepStrictEqual(M.rows(t, DEST, {state: "idle"}), {rows: [], note: null}, String(t));
  assert.strictEqual(M.shareQuery("s"), null); assert.strictEqual(M.shareQuery(" s "), null); assert.strictEqual(M.shareQuery(""), null);
  assert.strictEqual(M.shareQuery("sa"), "sa"); assert.strictEqual(M.shareQuery("  sample company d "), "sample company d"); assert.strictEqual(M.shareQuery("a".repeat(80)), "a".repeat(80));
  assert.strictEqual(M.shareQuery("a".repeat(81)), null); assert.strictEqual(M.shareQuery("../x"), null); assert.strictEqual(M.shareQuery("a/b"), null); assert.strictEqual(M.shareQuery("a\\b"), null);
  for (const j of JUNK) if (typeof j !== "string") assert.strictEqual(M.shareQuery(j), null);
  assert.strictEqual(M.MIN_SEARCH, 2);
  const one = M.rows("s", DEST, {state: "idle"});
  assert.deepStrictEqual(one.rows.map((r) => [r.kind, r.id, r.href]), [["page", "strategy", "#strategy"], ["page", "screener", "#screener"], ["page", "health", "#health"]]);   // starts with it, then a word that starts with it
  assert.strictEqual(one.note, null);
  const none = M.rows("q", DEST, {state: "idle"});   // one letter that matches no page: nothing to search, so it can only be asked
  assert.deepStrictEqual(none, {rows: [{kind: "ask", text: "q", label: "Ask: q"}], note: "No match"});
});
check("search: the eight destinations are matched in the page, by name: the whole name first, then its start, then the start of one of its words", () => {
  assert.strictEqual(DEST.length, 8);
  const ids = (t) => M.rows(t, DEST, ready([])).rows.filter((r) => r.kind === "page").map((r) => r.id);
  assert.deepStrictEqual(ids("replay"), ["replay"]); assert.deepStrictEqual(ids("REPLAY"), ["replay"]); assert.deepStrictEqual(ids("de"), ["deals"]);
  assert.deepStrictEqual(ids("re"), ["replay", "research"]);   // "Replay" starts with it; "AI research" has a word that does
  assert.deepStrictEqual(ids("or"), ["deals"]);   // "Deals and orders": a word starts with it; the letters inside "Portfolio" do not count
  assert.deepStrictEqual(ids("health"), ["health"]); assert.deepStrictEqual(ids("system health"), ["health"]); assert.deepStrictEqual(ids("lab"), ["strategy"]);
  assert.deepStrictEqual(ids("zzqq"), []);
  for (const r of M.rows("e", DEST, {state: "idle"}).rows) if (r.kind === "page") { assert.strictEqual(r.href, "#" + r.id); assert.ok(ownAddress(r.href)); assert.strictEqual(r.label, DEST.find((d) => d.id === r.id).label); }
  // a destination that is not sound is left out, never drawn as "undefined"
  assert.deepStrictEqual(M.rows("ov", [{id: "overview", label: "Overview"}, {id: "Over view", label: "Overview"}, {id: "overview"}, null, "overview", {id: 5, label: "Overview"}], ready([])).rows.filter((r) => r.kind === "page"), [{kind: "page", id: "overview", label: "Overview", href: "#overview"}]);
  for (const j of JUNK) assert.doesNotThrow(() => M.rows("ov", j, j));
});
check("search: the engine's share matches are rows in its own order, at most eight, each a checked code with the engine's name as given", () => {
  const r = M.rows("sample", DEST, ready(ans("search_matches")));
  assert.deepStrictEqual(kinds(r), ["share", "share", "share", "share", "share", "share", "share", "share"]); assert.strictEqual(r.note, null);
  assert.deepStrictEqual(r.rows.map((x) => x.symbol), ["SAMPLE-A", "SAMPLE-B", "SAMPLE-C", "SAMPLE-D", "SAMPLE-E", "SAMPLE-F", "SAMPLE-G", "SAMPLE-H"]);
  assert.deepStrictEqual(r.rows[0], {kind: "share", symbol: "SAMPLE-A", name: "Sample Company A", label: "SAMPLE-A · Sample Company A"});
  const one = M.rows("sample company d", DEST, ready(ans("search_one")));
  assert.deepStrictEqual(one.rows, [{kind: "share", symbol: "SAMPLE-D", name: "Sample Company D", label: "SAMPLE-D · Sample Company D"}, {kind: "ask", text: "sample company d", label: "Ask: sample company d"}]);   // three characters and a space: it may be a question too
  // nine matches: eight rows; a repeated code once; a code that fails the check, a row that is not an object, a missing name
  const many = "ABCDEFGHI".split("").map((c) => ({symbol: "SAMPLE-" + c, name: "Sample Company " + c}));
  assert.strictEqual(M.rows("sample", DEST, ready(many)).rows.filter((x) => x.kind === "share").length, 8);
  const odd = M.rows("sample", DEST, ready([{symbol: "SAMPLE-A", name: "Sample Company A"}, {symbol: "SAMPLE-A", name: "again"}, {symbol: "sample-b", name: "lower"}, {symbol: "A B"}, {symbol: "../x"}, {symbol: "A_B"}, null, "SAMPLE-C", {name: "no code"},
    {symbol: "SAMPLE-D"}, {symbol: "SAMPLE-E", name: 5}, {symbol: "SAMPLE-F", name: HOSTILE}]));
  assert.deepStrictEqual(odd.rows.filter((x) => x.kind === "share"), [{kind: "share", symbol: "SAMPLE-A", name: "Sample Company A", label: "SAMPLE-A · Sample Company A"}, {kind: "share", symbol: "SAMPLE-D", name: null, label: "SAMPLE-D"},
    {kind: "share", symbol: "SAMPLE-E", name: null, label: "SAMPLE-E"}, {kind: "share", symbol: "SAMPLE-F", name: HOSTILE, label: "SAMPLE-F · " + HOSTILE}]);   // the engine's text is kept exactly; the page escapes it
  for (const j of JUNK) assert.deepStrictEqual(M.rows("sample", [], {state: "ready", matches: j}).rows.filter((x) => x.kind === "share"), []);
});
check("search: a page whose name starts with what is typed comes before the shares, a page with a later word that does after them", () => {
  const r = M.rows("sc", DEST, ready([{symbol: "SCSAMPLE", name: "Sample Company A"}]));
  assert.deepStrictEqual(r.rows.map((x) => x.kind + ":" + (x.id || x.symbol)), ["page:screener", "share:SCSAMPLE"]);
  const s = M.rows("or", DEST, ready([{symbol: "ORSAMPLE", name: "Sample Company B"}]));
  assert.deepStrictEqual(s.rows.map((x) => x.kind + ":" + (x.id || x.symbol)), ["share:ORSAMPLE", "page:deals"]);
});
check("search: a valid code that matched no share is offered as typed, once the search has answered; the Ask row is offered for a sentence, or when nothing matches", () => {
  const none = M.rows("zzqq", DEST, ready(ans("search_none")));
  assert.deepStrictEqual(none, {rows: [{kind: "typed", symbol: "ZZQQ", label: "ZZQQ as typed"}, {kind: "ask", text: "zzqq", label: "Ask: zzqq"}], note: "No match"});
  assert.deepStrictEqual(kinds(M.rows("sample-c", DEST, ready(ans("search_code")))), ["share"], "found: no second row for the same code");
  assert.ok(!kinds(M.rows(" sample-z ", DEST, ready(ans("search_matches")))).includes("typed"), "the search found shares: the list is offered, not the text as typed");
  assert.deepStrictEqual(M.rows(" sample-z ", DEST, ready([])).rows[0], {kind: "typed", symbol: "SAMPLE-Z", label: "SAMPLE-Z as typed"});
  // while the search is out: no "as typed" and no Ask row yet for a single word (it may still match), and the note says so
  assert.deepStrictEqual(M.rows("zzqq", DEST, {state: "searching"}), {rows: [], note: "Searching…"});
  assert.deepStrictEqual(M.rows("re", DEST, {state: "searching"}).rows.map((x) => x.id), ["replay", "research"], "the pages match at once");
  assert.strictEqual(M.rows("re", DEST, {state: "searching"}).note, "Searching…");
  // a sentence (three characters or more, with a space) can be asked at once, whatever the search says
  for (const st of ["idle", "searching", "ready", "failed"]) assert.deepStrictEqual(M.rows("how is my portfolio", DEST, {state: st, matches: []}).rows.slice(-1), [{kind: "ask", text: "how is my portfolio", label: "Ask: how is my portfolio"}], st);
  assert.deepStrictEqual(kinds(M.rows("a b", [], ready([]))), ["ask"]); assert.deepStrictEqual(kinds(M.rows("ab", DEST, ready([{symbol: "ABSAMPLE"}]))), ["share"], "two letters that match: no Ask row");
  // not a code: no "as typed" row
  for (const t of ["how is my portfolio", "a_b", ".ab", "a".repeat(21), "tata motors"]) assert.ok(!kinds(M.rows(t, DEST, ready([]))).includes("typed"), t);
  // text the share search cannot take (a slash, over 80 characters) is not searched and can still be asked
  assert.deepStrictEqual(M.rows("a/b", DEST, {state: "idle"}), {rows: [{kind: "ask", text: "a/b", label: "Ask: a/b"}], note: "No match"});
  const long = "why " + "x".repeat(100); assert.strictEqual(M.shareQuery(long), null);
  assert.deepStrictEqual(M.rows(long, DEST, {state: "idle"}), {rows: [{kind: "ask", text: long, label: "Ask: " + long}], note: "No match"});
});
check("search: a failed share search says so, the pages still match, and the question can still be asked", () => {
  const r = M.rows("re", DEST, {state: "failed"});
  assert.deepStrictEqual(r.rows.map((x) => x.kind + ":" + (x.id || x.symbol)), ["page:replay", "page:research", "typed:RE"]); assert.strictEqual(r.note, "Share search is unavailable right now.");
  const q = M.rows("how is my portfolio", DEST, {state: "failed"});
  assert.deepStrictEqual(kinds(q), ["ask"]); assert.strictEqual(q.note, "Share search is unavailable right now.");
  assert.deepStrictEqual(M.rows("zzqq", DEST, {state: "failed"}), {rows: [{kind: "typed", symbol: "ZZQQ", label: "ZZQQ as typed"}, {kind: "ask", text: "zzqq", label: "Ask: zzqq"}], note: "Share search is unavailable right now."});
});
check("search: over 300 characters there is no Ask row, and the note says how long it is; 300 are counted one per code point, after trimming", () => {
  const at = "a b " + "x".repeat(296), over = at + "y";
  assert.deepStrictEqual(M.rows(at, DEST, {state: "idle"}).rows.map((x) => x.kind), ["ask"]);
  assert.deepStrictEqual(M.rows(over, DEST, {state: "idle"}), {rows: [], note: "A question can be 300 characters at most. This one is 301."});
  assert.deepStrictEqual(M.rows("  " + at + "  ", DEST, {state: "idle"}).rows.map((x) => x.kind), ["ask"]);
  const astral = "\u{1F600} ".repeat(150).trim() + " \u{1F600}";   // 301 characters as the engine counts them: 151 faces and 150 spaces
  assert.strictEqual(Array.from(astral).length, 301); assert.strictEqual(M.rows(astral, DEST, {state: "idle"}).note, "A question can be 300 characters at most. This one is 301.");
  assert.deepStrictEqual(M.rows("\u{1F600} ".repeat(150).trim(), DEST, {state: "idle"}).rows.map((x) => x.kind), ["ask"]);
});
check("search in a US, UK or Japan list: the engine's rows as they are; a typed code with the market's ending; an empty list may also be a failed search, and is worded so", () => {
  const at = (text, market, matches, state) => M.rows(text, DEST, {state: state || "ready", matches: matches || [], market}), EMPTY = "No match, or the search could not be reached. You can still look up the code.";
  assert.deepStrictEqual(at("sample", "US", [{symbol: "SAMPLEUS.US", name: "Sample US Company"}]), {rows: [{kind: "share", symbol: "SAMPLEUS.US", name: "Sample US Company", label: "SAMPLEUS.US · Sample US Company"}], note: null});
  for (const [text, k, want] of [["zzqq", "US", "ZZQQ.US"], ["zzqq", "UK", "ZZQQ.L"], ["9999", "JP", "9999.T"], ["zzqq.l", "US", "ZZQQ.L"]]) { const g = at(text, k); assert.deepStrictEqual(g.rows[0], {kind: "typed", symbol: want, label: want + " as typed"}); assert.strictEqual(g.note, EMPTY); }
  assert.deepStrictEqual(at("zzqq", null).rows[0].symbol, "ZZQQ"); assert.strictEqual(at("zzqq", null).note, "No match"); assert.strictEqual(at("zzqq", "US", [], "failed").note, M.UNAVAILABLE); assert.strictEqual(at("zzqq", "FR").rows[0].symbol, "ZZQQ");
  assert.strictEqual(at("why did it fall", "US").rows.slice(-1)[0].kind, "ask", "a sentence still offers the question"); assert.ok(at("screener", "US").rows.some((x) => x.kind === "page"), "pages match as before");
});
check("second step: a share's actions are three links and nothing else, built from a checked code; the practice buy is part 2's own hand-off", () => {
  const a = M.actions("SAMPLE-A");
  assert.deepStrictEqual(a, [{key: "open", label: "Open stock page", href: "#research?stock=SAMPLE-A"}, {key: "size", label: "Position size", href: "#research?size=SAMPLE-A"},
    {key: "buy", label: "Practice buy", href: "#portfolio?account=practice&buy=SAMPLE-A"}]);
  assert.strictEqual(a[2].href, T.handoff("buy", "SAMPLE-A")); assert.strictEqual(a[2].label, T.PRACTICE_BUY);
  assert.deepStrictEqual(T.readHandoff(Address.parse(a[2].href).params), {side: "buy", symbol: "SAMPLE-A", shares: null});
  assert.deepStrictEqual(M.actions("M&M").map((x) => x.href), ["#research?stock=M%26M", "#research?size=M%26M", "#portfolio?account=practice&buy=M%26M"]);
  for (const x of M.actions("M&M").concat(a)) { assert.ok(ownAddress(x.href), x.href); assert.deepStrictEqual(Object.keys(x), ["key", "label", "href"]); }
  for (const bad of ["sample-a", " SAMPLE-A", "SAMPLE-A ", "A B", "A/B", "../x", "A_B", ".AB", "-AB", "&AB", "A".repeat(21), "", HOSTILE, "javascript:alert(1)"].concat(JUNK))
    assert.deepStrictEqual(M.actions(bad), [], String(bad));
  // a US, UK or Japan share is for viewing only: its stock page and nothing else
  for (const sym of ["SAMPLEUS.US", "SAMPLE.L", "7203.T"]) assert.deepStrictEqual(M.actions(sym), [{key: "open", label: "Open stock page", href: "#research?stock=" + sym}]);
  assert.ok(M.isForeign("SAMPLEUS.US") && M.isForeign("SAMPLE.L") && M.isForeign("7203.T") && !M.isForeign("SAMPLE-A") && !M.isForeign("US") && !M.isForeign("SAMPLE.BO") && !M.isForeign(null));
  // every row of every list leads to one of these three links, a page of this shell, or the question: no row carries a send of its own
  for (const r of M.rows("sample", DEST, ready(ans("search_matches"))).rows.concat(M.rows("zzqq", DEST, ready([])).rows, M.rows("re", DEST, ready([])).rows))
    assert.deepStrictEqual(Object.keys(r).sort(), {page: ["href", "id", "kind", "label"], share: ["kind", "label", "name", "symbol"], typed: ["kind", "label", "symbol"], ask: ["kind", "label", "text"]}[r.kind]);
});

// ==== asking ==============================================================================================================================
check("ask: the sentence is trimmed and checked before anything is sent: 1 to 300 characters, counted as the engine counts them", () => {
  assert.deepStrictEqual(M.question("  how is my portfolio \n"), {ok: true, text: "how is my portfolio"});
  assert.deepStrictEqual(M.question("a".repeat(300)), {ok: true, text: "a".repeat(300)}); assert.deepStrictEqual(M.question("\u{1F600}".repeat(300)), {ok: true, text: "\u{1F600}".repeat(300)});
  assert.deepStrictEqual(M.question("a".repeat(301)), {ok: false, message: "A question can be 300 characters at most. This one is 301."});
  assert.deepStrictEqual(M.question("\u{1F600}".repeat(301)), {ok: false, message: "A question can be 300 characters at most. This one is 301."});
  for (const t of ["", "   ", "\n\t", undefined, null, 5, {}, ["x"], {toString() { return "x"; }}]) assert.deepStrictEqual(M.question(t), {ok: false, message: "Type a question first."}, String(t));
  assert.strictEqual(M.MAX_ASK, 300); assert.strictEqual(err("too_long").message, "say or type at most 300 characters");
});
check("ask: a stock is sent with the question only when it is exactly a code the question route takes; anything else sends none", () => {
  for (const good of ["SAMPLE-D", "M&M", "A.B-C", "7", "A".repeat(20), "SAMPLEUS.US"]) { assert.strictEqual(M.ticker(good), good); assert.strictEqual(M.aboutNote(good), "Asking about " + good); }
  for (const bad of ["sample-d", " SAMPLE-D", "SAMPLE-D ", "A B", "A/B", "A_B", ".AB", "-AB", "&AB", "A".repeat(21), "", "bad one", HOSTILE].concat(JUNK)) { assert.strictEqual(M.ticker(bad), null, String(bad)); assert.strictEqual(M.aboutNote(bad), null); }
  assert.ok(/'bad one' is not a valid ticker/.test(err("bad_ticker").message), "the engine refuses the whole question for a bad code, so none is sent");
});
check("ask: the side comes from the shell's account and page alone: practice only when the account is exactly practice, and never in Replay", () => {
  assert.deepStrictEqual(M.context("practice", "portfolio"), {practice: true, heading: "Practice account", replayNote: null});
  assert.deepStrictEqual(M.context("live", "portfolio"), {practice: false, heading: "Live account", replayNote: null});
  assert.deepStrictEqual(M.context("practice", "replay"), {practice: false, heading: "Live account", replayNote: "About today, not the replay day."});
  assert.deepStrictEqual(M.context("live", "replay"), {practice: false, heading: "Live account", replayNote: "About today, not the replay day."});
  for (const acct of ["Practice", "PRACTICE", " practice", "demo", "true", true, 1, undefined, null, {}, ["practice"], {toString() { return "practice"; }}])
    for (const page of ["overview", "portfolio", "research", "health", undefined, null, 5]) { const c = M.context(acct, page); assert.strictEqual(c.practice, false, String(acct)); assert.strictEqual(c.heading, "Live account"); }
  for (const page of ["overview", "portfolio", "deals", "research", "strategy", "screener", "health", "gallery", undefined]) assert.strictEqual(M.context("practice", page).practice, true, String(page));
  for (const c of [M.context("practice", "x"), M.context("live", "x"), M.context(undefined, undefined)]) assert.ok(c.practice === true || c.practice === false, "exactly true or exactly false: what the client's question method takes");
});
check("ask: the outcome sentences: no answer, a refusal in the engine's own words, not sent; never a reason to ask again by itself", () => {
  assert.strictEqual(M.failure({status: 0, message: "The engine did not answer in time."}), "No answer came in time. Asking only reads, so nothing was changed. You can ask again.");
  assert.strictEqual(M.failure({status: 0, message: "Could not reach the engine."}), M.NO_ANSWER);
  assert.strictEqual(M.failure(err("too_many")), "Too many questions in a minute; wait a little."); assert.strictEqual(err("too_many").status, 429);
  assert.strictEqual(M.failure(err("switched_off")), "Ask is switched off (ASK_ENABLED=false)"); assert.strictEqual(err("switched_off").status, 403);
  assert.strictEqual(M.failure(err("too_long")), "say or type at most 300 characters"); assert.strictEqual(M.failure(err("bad_ticker")), err("bad_ticker").message);
  assert.strictEqual(M.failure({status: 400, message: HOSTILE}), HOSTILE, "the engine's words exactly: the page escapes them");
  assert.strictEqual(M.failure({status: 500, message: "sample failure"}), "The engine could not answer. Asking only reads, so nothing was changed. You can ask again.");
  assert.strictEqual(M.failure({status: 502, message: "The engine answered with an error (502)."}), M.NOT_ANSWERED); assert.strictEqual(M.failure({status: 404, message: "The engine answered with an error (404)."}), M.NOT_ANSWERED);
  assert.strictEqual(M.failure({status: 200, message: "The engine's answer could not be read."}), M.NOT_ANSWERED); assert.strictEqual(M.failure({status: 400, message: "   "}), M.NOT_ANSWERED);
  assert.strictEqual(M.failure({status: 0, message: "x", notSent: true}), "The question was not sent. Nothing was asked.");
  assert.strictEqual(M.failure({status: 0, message: "x", notSent: "true"}), M.NO_ANSWER, "only the client's own flag, exactly true");
  for (const j of JUNK) assert.strictEqual(M.failure(j), M.NOT_ANSWERED, String(j));
  assert.strictEqual(M.ASKING, "Asking…");
});

// ==== the answer ==========================================================================================================================
check("answer: a stock is opened at once from a checked code, with up to three 'Not it?' links; the chart is the stock page; the size fills the tool", () => {
  const v = M.answer(ans("stock"), LIVE);
  assert.deepStrictEqual(v, {state: "answer", intent: "open_stock", heading: "Live account", replayNote: null, say: "Opening Sample Company A.", facts: [], open: "#research?stock=SAMPLE-A",
    links: [{label: "SAMPLE-B · Sample Company B", href: "#research?stock=SAMPLE-B"}, {label: "SAMPLE-C · Sample Company C", href: "#research?stock=SAMPLE-C"}, {label: "SAMPLE-D · Sample Company D", href: "#research?stock=SAMPLE-D"}],
    linksLabel: "Not it?", notes: [], news: null, loading: false});
  const one = M.answer(ans("stock_one"), LIVE); assert.strictEqual(one.open, "#research?stock=SAMPLE-D"); assert.deepStrictEqual(one.links, []); assert.strictEqual(one.linksLabel, null);
  assert.strictEqual(M.answer(ans("stock_checklist"), LIVE).say, "Opening the Sample Company A checklist; I cannot place orders.");
  assert.strictEqual(M.answer(ans("chart"), LIVE).open, "#research?stock=SAMPLE-B"); assert.strictEqual(M.answer(ans("chart"), LIVE).intent, "open_chart");
  const size = M.answer(ans("size"), LIVE); assert.strictEqual(size.open, "#research?size=SAMPLE-C"); assert.deepStrictEqual(size.links, []); assert.strictEqual(size.open, M.actions("SAMPLE-C")[1].href);
  assert.strictEqual(M.answer(ans("stock_as_typed"), LIVE).open, "#research?stock=ZZQQ"); assert.strictEqual(M.answer(ans("stock_as_typed"), LIVE).say, "Opening ZZQQ.");
  // asked on a stock's own page
  assert.strictEqual(M.answer(ans("page_details"), LIVE).open, "#research?stock=SAMPLE-D"); assert.strictEqual(M.answer(ans("page_chart"), LIVE).open, "#research?stock=SAMPLE-D");
  assert.strictEqual(M.answer(ans("page_size"), LIVE).open, "#research?size=SAMPLE-D");
  // more than three alternatives: three links; a bad one is left out, and a US one has a page of its own
  const four = ans("stock"); four.args.alternatives = [{symbol: "SAMPLE-B", name: "Sample Company B"}, {symbol: "bad one", name: "x"}, {symbol: "SAMPLEUS.US", name: HOSTILE}, {symbol: "SAMPLE-C"}, {symbol: "SAMPLE-D", name: "Sample Company D"}, {symbol: "SAMPLE-E", name: "Sample Company E"}, null, "SAMPLE-F"];
  assert.deepStrictEqual(M.answer(four, LIVE).links, [{label: "SAMPLE-B · Sample Company B", href: "#research?stock=SAMPLE-B"}, {label: "SAMPLEUS.US · " + HOSTILE, href: "#research?stock=SAMPLEUS.US"}, {label: "SAMPLE-C", href: "#research?stock=SAMPLE-C"}]);
});
check("answer: a code that fails the check opens nothing; a US, UK or Japan stock opens its page with the view-only line, and a question about its size opens no size tool", () => {
  const f = M.answer(ans("stock_foreign"), LIVE);
  assert.strictEqual(f.open, "#research?stock=SAMPLEUS.US"); assert.deepStrictEqual(f.links, []); assert.strictEqual(f.say, "Opening Sample US Company · NASDAQ."); assert.deepStrictEqual(f.notes, ["US, UK and Japan stocks are for viewing only: no orders, practice or real."]);
  for (const sym of ["SAMPLE.L", "7203.T", "SAMPLEUS.US"]) for (const intent of ["open_stock", "open_chart", "open_size"]) { const v = M.answer({intent, args: {ticker: sym, alternatives: [{symbol: "SAMPLE-A"}]}, say: "Opening.", via: "rules"}, LIVE); const page = "#research?stock=" + sym, size = intent === "open_size"; assert.strictEqual(v.open, size ? null : page, sym);
    assert.deepStrictEqual(v.links, size ? [{label: "Open stock page", href: page}] : [{label: "SAMPLE-A", href: "#research?stock=SAMPLE-A"}]); assert.strictEqual(v.linksLabel, size ? null : "Not it?"); assert.deepStrictEqual(v.notes, [M.FOREIGN_NOTE]); }
  for (const bad of ["sample-a", "A B", "A/B", "../x", "A_B", ".AB", "A".repeat(21), "", "#health", "javascript:alert(1)", "research?stock=SAMPLE-A", HOSTILE].concat(JUNK)) for (const intent of ["open_stock", "open_chart", "open_size"]) {
    const v = M.answer({intent, args: {ticker: bad, name: "x", alternatives: [{symbol: "SAMPLE-A", name: "Sample Company A"}]}, say: "Opening x.", via: "rules"}, LIVE);
    assert.strictEqual(v.open, null, String(bad)); assert.deepStrictEqual(v.links, [], "no 'Not it?' beside a stock that was not opened"); assert.deepStrictEqual(v.notes, []); assert.strictEqual(v.say, "Opening x.");
  }
  // the address is built from the code alone: a name, a say or an extra key the engine sent never reaches it
  const sly = M.answer({intent: "open_stock", args: {ticker: "SAMPLE-A", name: "#health", url: "#portfolio?account=practice&buy=SAMPLE-A", href: "javascript:alert(1)", open: "#deals"}, say: "#deals", via: "rules", open: "#deals", href: "#deals"}, LIVE);
  assert.strictEqual(sly.open, "#research?stock=SAMPLE-A");
});
check("answer: every page name the engine can give opens its destination; live and practice name the account outright; an unknown name opens nothing", () => {
  const want = {"live": "#portfolio?account=live", "replay": "#replay", "demo": "#portfolio?account=practice", "screener": "#screener", "research": "#research", "paper accounts": "#strategy", "tools": "#research", "deals": "#deals"};
  assert.deepStrictEqual(Object.keys(FX.tabs).sort(), Object.keys(want).sort());
  for (const name of Object.keys(want)) { const v = M.answer(ans("tabs")[name], LIVE); assert.strictEqual(v.intent, "open_tab"); assert.strictEqual(v.open, want[name], name); assert.strictEqual(v.say, "Opening " + name + "."); assert.deepStrictEqual(v.links, []); assert.ok(ownAddress(v.open)); }
  assert.strictEqual(M.answer(ans("tab_practice_word"), LIVE).open, "#strategy", "the engine's rules read the word practice as the paper accounts");
  const by = ans("tabs_by_model");
  assert.strictEqual(M.answer(by.health, LIVE).open, "#health"); assert.strictEqual(M.answer(by.portfolio, LIVE).open, "#portfolio?account=live"); assert.strictEqual(M.answer(by.practice, LIVE).open, "#portfolio?account=practice");
  assert.deepStrictEqual([by.portfolio.args.tab, by.practice.args.tab], ["live", "demo"], "the engine turns portfolio into live and practice into demo before it answers");
  for (const name of ["portfolio", "practice"]) assert.strictEqual(M.answer({intent: "open_tab", args: {tab: name}, say: "Opening.", via: "rules"}, LIVE).open, name === "portfolio" ? "#portfolio?account=live" : "#portfolio?account=practice", "and the model's table holds both names all the same");
  // the shell's own rule for a link pressed in Practice: an address that names an account is left as it is, so "go to live" from Practice really is Live
  assert.strictEqual(App.carriedHash("#portfolio?account=live", "practice"), null); assert.strictEqual(App.carriedHash("#research", "practice"), "#research?account=practice");
  for (const bad of ["settings", "Live", "LIVE", " live", "../../etc", "overview", "gallery", "__proto__", "constructor", "toString", "", HOSTILE].concat(JUNK))
    assert.strictEqual(M.answer({intent: "open_tab", args: {tab: bad}, say: "Opening.", via: "rules"}, LIVE).open, null, String(bad));
  assert.strictEqual(M.answer(ans("health"), LIVE).open, "#health"); assert.strictEqual(M.answer(ans("health"), LIVE).intent, "show_health");
});
check("answer: the portfolio answer is the engine's sentence and figures exactly as given, headed with the account; the page opens only when the engine says so", () => {
  const live = M.answer(ans("portfolio_live"), LIVE), practice = M.answer(ans("portfolio_practice"), PRACTICE);
  assert.strictEqual(live.heading, "Live account"); assert.strictEqual(practice.heading, "Practice account"); assert.strictEqual(live.open, null); assert.strictEqual(practice.open, null);
  assert.strictEqual(live.say, FX.portfolio_live.say); assert.strictEqual(practice.say, FX.portfolio_practice.say); assert.notStrictEqual(live.say, practice.say);
  assert.deepStrictEqual(live.facts, FX.portfolio_live.facts.map((f) => ({label: f.label, value: f.value, tone: f.tone, long: false})));
  assert.deepStrictEqual(practice.facts, FX.portfolio_practice.facts.map((f) => ({label: f.label, value: f.value, tone: f.tone, long: false})));
  assert.deepStrictEqual(live.facts.map((f) => f.tone), ["pos", "neg", "", "", "", "", ""]); assert.ok(live.facts.some((f) => f.value === "+₹150 (+2.8%)") && live.facts.some((f) => f.value === "not available"));
  assert.strictEqual(M.answer(ans("portfolio_live_open"), LIVE).open, "#portfolio?account=live"); assert.strictEqual(M.answer(ans("portfolio_practice_open"), PRACTICE).open, "#portfolio?account=practice");
  assert.strictEqual(M.answer(ans("model_portfolio"), LIVE).open, null, "the engine never says open for an answer the model chose");
  for (const open of ["true", 1, "yes", null, undefined, {}]) { const a = ans("portfolio_live_open"); a.args.open = open; assert.strictEqual(M.answer(a, LIVE).open, null, String(open)); }
  const none = M.answer(ans("portfolio_not_loaded"), LIVE); assert.strictEqual(none.say, "Your portfolio has not loaded yet. Open the Live page and wait for the holdings."); assert.deepStrictEqual(none.facts, []);
  assert.deepStrictEqual(M.answer(ans("portfolio_today_practice"), PRACTICE).facts, [{label: "Today", value: "not available", tone: "", long: false}]);
  assert.deepStrictEqual(M.answer(ans("portfolio_cash_practice"), PRACTICE).facts, [{label: "Cash", value: "₹97,485", tone: "", long: false}]);
  // nothing is worked out here: every figure drawn is a text of the engine's answer, character for character
  for (const k of ["portfolio_live", "portfolio_practice", "portfolio_today_live", "portfolio_movers_live", "portfolio_cash_live", "model_portfolio", "top_ready", "top_gainers", "deals", "ideas", "market_open", "market_closed", "market_us", "summary"]) {
    const v = M.answer(ans(k), LIVE), given = new Set(strings(FX[k]));
    for (const s of [v.say].concat(v.facts.map((f) => f.label), v.facts.map((f) => f.value))) assert.ok(s === "" || given.has(s), k + ": " + s);
    assert.strictEqual(v.facts.length, (FX[k].facts || []).length, k);
  }
});
check("answer: ideas, the top stocks and the deals carry one fixed link to their page; the market hours and the summary none; refused and not understood the sentence only", () => {
  assert.deepStrictEqual(M.answer(ans("ideas"), LIVE).links, [{label: "Open AI research", href: "#research"}]); assert.deepStrictEqual(M.answer(ans("top_ready"), LIVE).links, [{label: "Open the Screener", href: "#screener"}]);
  assert.deepStrictEqual(M.answer(ans("top_gainers"), LIVE).links, [{label: "Open the Screener", href: "#screener"}]); assert.deepStrictEqual(M.answer(ans("deals"), LIVE).links, [{label: "Open Deals and orders", href: "#deals"}]);
  assert.deepStrictEqual(M.answer(ans("deals_none"), LIVE).links, [{label: "Open Deals and orders", href: "#deals"}]);
  for (const k of ["ideas", "top_ready", "top_gainers", "top_loading", "deals", "deals_none", "market_open", "market_closed", "market_us", "market_tomorrow", "summary"]) { const v = M.answer(ans(k), LIVE); assert.strictEqual(v.open, null, k); assert.strictEqual(v.linksLabel, null); }
  for (const k of ["market_open", "market_closed", "market_us", "market_tomorrow", "summary"]) assert.deepStrictEqual(M.answer(ans(k), LIVE).links, [], k);
  assert.strictEqual(M.answer(ans("top_loading"), LIVE).loading, true); assert.strictEqual(M.answer(ans("top_ready"), LIVE).loading, false); assert.strictEqual(M.answer(ans("stock"), LIVE).loading, false);
  const deals = M.answer(ans("deals"), LIVE); assert.ok(deals.facts.length >= 2 && deals.facts.every((f) => f.long === true) && deals.facts[0].tone === "neg");
  for (const k of ["refused", "refused_on_page", "unknown", "unknown_injection", "unknown_company", "model_not_allowed", "model_absent"]) {
    const v = M.answer(ans(k), LIVE);
    assert.deepStrictEqual([v.open, v.links, v.linksLabel, v.notes, v.news, v.facts, v.loading], [null, [], null, [], null, [], false], k); assert.strictEqual(v.say, FX[k].say);
  }
  assert.strictEqual(M.answer(ans("refused"), LIVE).say, "I can suggest ideas and open pages, but I do not place orders.");
});
check("answer: 'a local model read this' is said only for an answer the model really chose: never for 'not understood', which the engine marks the same way when no model was there", () => {
  for (const k of ["model_stock", "model_portfolio"]) { assert.strictEqual(FX[k].via, "ollama"); assert.deepStrictEqual(M.answer(ans(k), LIVE).notes, ["A local model read this sentence. The figures are the engine's own."], k); }
  for (const t of Object.keys(FX.tabs_by_model)) assert.deepStrictEqual(M.answer(ans("tabs_by_model")[t], LIVE).notes, [M.MODEL_NOTE]);
  assert.strictEqual(FX.model_absent.via, "ollama"); assert.strictEqual(FX.model_not_allowed.via, "ollama"); assert.deepStrictEqual(M.answer(ans("model_absent"), LIVE).notes, []); assert.deepStrictEqual(M.answer(ans("model_not_allowed"), LIVE).notes, []);
  for (const [k, a] of everyAnswer()) if (a.via !== "ollama") assert.ok(!M.answer(clone(a), LIVE).notes.includes(M.MODEL_NOTE), k);
  for (const via of ["Ollama", "OLLAMA", "model", true, 1, null, undefined]) { const a = ans("stock"); a.via = via; assert.deepStrictEqual(M.answer(a, LIVE).notes, [], String(via)); }
});
check("answer: the news answer names what to read (the scope and, for a stock, a checked code); the page then reads it once", () => {
  assert.deepStrictEqual(M.answer(ans("news"), LIVE).news, {scope: "portfolio", ticker: null}); assert.deepStrictEqual(M.answer(ans("news_market"), LIVE).news, {scope: "market", ticker: null});
  assert.deepStrictEqual(M.answer(ans("news_stock"), LIVE).news, {scope: "stock", ticker: "SAMPLE-D"}); assert.deepStrictEqual(M.answer(ans("page_news"), LIVE).news, {scope: "stock", ticker: "SAMPLE-D"});
  assert.strictEqual(M.answer(ans("news"), LIVE).say, "Reading today's news."); assert.strictEqual(M.answer(ans("news"), LIVE).open, null);
  for (const bad of ["bad one", "sample-d", "", "../x", null, undefined, 5]) assert.strictEqual(M.answer({intent: "news_today", args: {scope: "stock", ticker: bad}, say: "Reading.", via: "rules"}, LIVE).news, null, String(bad));
  for (const scope of ["all", "", "PORTFOLIO", null, undefined, 5, {}]) assert.deepStrictEqual(M.answer({intent: "news_today", args: {scope}, say: "Reading.", via: "rules"}, LIVE).news, {scope: "portfolio", ticker: null}, String(scope));
  assert.deepStrictEqual(M.answer({intent: "news_today", args: {scope: "market", ticker: "SAMPLE-A"}, say: "Reading.", via: "rules"}, LIVE).news, {scope: "market", ticker: null}, "a stock is named for the stock scope only");
  for (const [k, a] of everyAnswer()) if (a.intent !== "news_today") assert.strictEqual(M.answer(clone(a), LIVE).news, null, k);
});
check("answer: the account heading is in words on every answer, and the Replay line when the question was asked in Replay", () => {
  for (const [k, a] of everyAnswer()) {
    assert.strictEqual(M.answer(clone(a), LIVE).heading, "Live account", k); assert.strictEqual(M.answer(clone(a), PRACTICE).heading, "Practice account", k); assert.strictEqual(M.answer(clone(a), LIVE).replayNote, null);
    const r = M.answer(clone(a), REPLAY); assert.strictEqual(r.heading, "Live account"); assert.strictEqual(r.replayNote, "About today, not the replay day.");
  }
  for (const ctx of JUNK.concat([{practice: "true"}, {practice: 1}, {heading: "Practice account"}])) assert.strictEqual(M.answer(ans("portfolio_live"), ctx).heading, "Live account", "practice only when the context says exactly true");
});
check("answer: every address the model gives, for every fixture answer in every context, is an address of this shell; no answer leads to an engine address or carries a send", () => {
  let seen = 0;
  for (const [k, a] of everyAnswer()) for (const ctx of [LIVE, PRACTICE, REPLAY]) {
    const v = M.answer(clone(a), ctx);
    assert.strictEqual(v.state, "answer", k); assert.deepStrictEqual(Object.keys(v), ["state", "intent", "heading", "replayNote", "say", "facts", "open", "links", "linksLabel", "notes", "news", "loading"]);
    for (const h of [v.open].concat(v.links.map((l) => l.href))) if (h !== null) { seen++; assert.ok(ownAddress(h), k + ": " + h); }
    assert.ok(typeof v.say === "string" && v.say !== "" && !strings(v).some((s) => /undefined|\[object|NaN|null/.test(s)), k);
    for (const l of v.links) assert.deepStrictEqual(Object.keys(l), ["label", "href"]);
  }
  assert.ok(seen >= 60);
  // an answer worded to lead somewhere else leads nowhere: the table decides, and it holds no order, settings or practice send
  const worded = ["place_order", "buy", "sell", "order", "paper_order", "practice_sell", "kill_switch", "save_settings", "approve", "dismiss", "restore", "reset", "open_url", "navigate", "Open_Stock", "OPEN_TAB", " open_tab", "__proto__", "constructor", "toString", ""];
  for (const intent of worded) {
    const v = M.answer({intent, args: {ticker: "SAMPLE-A", tab: "live", open: true, scope: "stock", url: "#portfolio?account=practice&buy=SAMPLE-A&shares=10", alternatives: [{symbol: "SAMPLE-B"}]}, say: "Done.", via: "rules", facts: [{label: "Order", value: "placed", tone: "pos"}]}, PRACTICE);
    assert.deepStrictEqual([v.intent, v.open, v.links, v.news, v.notes], ["unknown", null, [], null, []], intent); assert.strictEqual(v.say, "Done.");
  }
  // "buy" is a parameter only of the second step's hand-off link, which a person presses; no answer of any kind produces it
  for (const [k, a] of everyAnswer()) for (const ctx of [LIVE, PRACTICE]) assert.ok(!strings(M.answer(clone(a), ctx)).some((s) => /[?&]buy=|[?&]sell=|[?&]shares=/.test(s)), k);
});
check("answer: an unknown intent, a missing sentence, facts that are not a list and a tone that is neither pos nor neg are drawn as far as they are sound, never as 'undefined'", () => {
  assert.deepStrictEqual(M.answer({intent: "something_new", say: "A new kind of answer.", facts: [{label: "A", value: "1", tone: "pos"}], via: "rules"}, LIVE),
    {state: "answer", intent: "unknown", heading: "Live account", replayNote: null, say: "A new kind of answer.", facts: [{label: "A", value: "1", tone: "pos", long: false}], open: null, links: [], linksLabel: null, notes: [], news: null, loading: false});
  for (const say of [undefined, null, "", "   ", 5, {}, ["x"]]) { const a = ans("portfolio_live"); a.say = say; const v = M.answer(a, LIVE); assert.strictEqual(v.say, "The engine sent no sentence with this answer.", String(say)); assert.strictEqual(v.facts.length, 7); }
  for (const facts of JUNK.concat([{label: "x", value: "y"}, "label"])) { const a = ans("portfolio_live"); a.facts = facts; assert.deepStrictEqual(M.answer(a, LIVE).facts, Array.isArray(facts) ? [] : [], String(facts)); }
  const odd = ans("portfolio_live"); odd.facts = [{label: "Today", value: "+₹150", tone: "positive"}, {label: "Loss", value: "-₹1", tone: "NEG"}, {label: "A", value: "1", tone: 5}, {label: "B", value: "2"}, {label: "", value: "3", tone: "pos"}, {label: "C"}, {value: 7, label: 8}, null, "x", [],
    {label: HOSTILE, value: HOSTILE, tone: "neg", long: "yes"}, {label: "D", value: "4", tone: "pos", long: true}];
  assert.deepStrictEqual(M.answer(odd, LIVE).facts, [{label: "Today", value: "+₹150", tone: "", long: false}, {label: "Loss", value: "-₹1", tone: "", long: false}, {label: "A", value: "1", tone: "", long: false}, {label: "B", value: "2", tone: "", long: false},
    {label: "", value: "3", tone: "pos", long: false}, {label: "C", value: "", tone: "", long: false}, {label: HOSTILE, value: HOSTILE, tone: "neg", long: false}, {label: "D", value: "4", tone: "pos", long: true}]);
  for (const args of JUNK) { const a = ans("stock"); a.args = args; const v = M.answer(a, LIVE); assert.strictEqual(v.open, null); assert.strictEqual(v.say, "Opening Sample Company A."); }
  for (const a of JUNK.concat([{}, {say: "x"}, {intent: 5, say: "x"}, {intent: null}, [ans("stock")]])) assert.deepStrictEqual(M.answer(a, LIVE), {state: "error", message: "The answer could not be read. Asking only reads, so nothing was changed."}, String(a));
  const hostile = M.answer({intent: "portfolio_summary", args: {topic: "summary", open: false}, say: HOSTILE, via: "rules", facts: [{label: HOSTILE, value: HOSTILE, tone: ""}]}, LIVE);
  assert.strictEqual(hostile.say, HOSTILE); assert.strictEqual(hostile.facts[0].label, HOSTILE); assert.ok(!/innerHTML|<[a-z]+ [a-z]+=|createElement/.test(SRC.replace(/\/\/[^\n]*/g, "")), "this file builds no markup: the page escapes");
  const many = ans("portfolio_live"); many.facts = Array.from({length: 60}, (_, i) => ({label: "L" + i, value: "V" + i, tone: ""})); assert.strictEqual(M.answer(many, LIVE).facts.length, 40);
});

// ==== today's news ========================================================================================================================
check("news: the headlines are the engine's, newest first as it sent them; a link is kept only when it is a web address; the tag is one of three words", () => {
  const v = M.news(ans("news_items"));
  assert.strictEqual(v.state, "ready"); assert.strictEqual(v.note, null); assert.strictEqual(v.items.length, 3);
  assert.deepStrictEqual(v.items[0], {symbol: "SAMPLE-B", name: "Sample Company B", title: "Sample Company B wins an invented contract", tag: "positive", source: "Sample Wire", time: "10:48 IST", href: "https://example.invalid/b-1"});
  assert.deepStrictEqual(v.items.map((i) => [i.symbol, i.tag, i.href]), [["SAMPLE-B", "positive", "https://example.invalid/b-1"], ["SAMPLE-E", "neutral", "http://example.invalid/e-1"], ["SAMPLE-B", "negative", null]]);
  assert.strictEqual(v.items[2].title, "Sample Company B 5% lower after results & outlook <img src=x onerror=alert(1)>", "markup in a headline is text: kept exactly, escaped by the page");
  assert.strictEqual(FX.news_items.items[2].link, "", "the engine itself drops a link that is not a web address");
  assert.deepStrictEqual(v.speech, FX.news_items.speech_parts); assert.ok(v.speech.length === 4 && v.speech[0] === "Here are today's news items." && !v.speech.join(" ").includes("http") && !v.speech.join(" ").includes("%"));
  const stock = M.news(ans("news_one_stock")); assert.deepStrictEqual(stock.items.map((i) => i.symbol), ["SAMPLE-D"]); assert.strictEqual(stock.state, "ready");
  const market = M.news(ans("news_market_note")); assert.strictEqual(market.note, "Market headlines are not available here; these are the news on your holdings."); assert.strictEqual(market.items.length, 3);
  const day = M.news(ans("news_last_day")); assert.strictEqual(day.note, "Nothing is dated today yet; these are from the last 24 hours."); assert.strictEqual(day.items.length, 1); assert.strictEqual(day.speech[0].indexOf("Here are recent news items."), 0);
  const none = M.news(ans("news_none")); assert.deepStrictEqual(none, {state: "none", note: "No news items found.", items: [], speech: ["There is no news to read right now."]});
  // links: http and https only
  const links = ans("news_items"); links.items = ["https://example.invalid/a", "http://example.invalid/a", "HTTPS://EXAMPLE.INVALID/A", "javascript:alert(1)", "data:text/html,x", "//example.invalid/a", "/next", "#health", "ftp://example.invalid/a", " https://example.invalid/a", "https://example.invalid/a b", "", null, 5, {}]
    .map((link, i) => ({symbol: "SAMPLE-A", name: "Sample Company A", title: "Headline " + i, tag: "odd", source: "Sample Wire", time_ist: "10:00", link}));
  const got = M.news(links).items;
  assert.strictEqual(got.length, 10, "at most ten"); assert.deepStrictEqual(got.map((i) => i.href), ["https://example.invalid/a", "http://example.invalid/a", "HTTPS://EXAMPLE.INVALID/A", null, null, null, null, null, null, null]);
  assert.ok(got.every((i) => i.tag === "neutral"));
  // items that are not sound are left out; a missing part is null, never "undefined"
  const odd = ans("news_items"); odd.items = [null, "x", {}, {title: ""}, {title: 5}, {title: "Only a title"}, {title: "T", symbol: 5, name: "", source: null, time_ist: "", tag: "positive", link: "https://example.invalid/x"}]; odd.note = "  "; odd.speech_parts = "x"; odd.speech = "Spoken.";
  assert.deepStrictEqual(M.news(odd), {state: "ready", note: null, items: [{symbol: null, name: null, title: "Only a title", tag: "neutral", source: null, time: null, href: null}, {symbol: null, name: null, title: "T", tag: "positive", source: null, time: null, href: "https://example.invalid/x"}], speech: ["Spoken."]});
  const empty = ans("news_none"); delete empty.note; assert.strictEqual(M.news(empty).note, "No headlines to show.");
  for (const a of JUNK.concat([{}, {items: "x"}, {items: null}])) assert.deepStrictEqual(M.news(a), {state: "error", message: "Today's news could not be read. Nothing was changed. You can ask again."}, String(a));
  assert.deepStrictEqual(M.newsFailure(err("news_too_many")), {state: "error", message: "Too many news requests in a minute; wait a little."}); assert.strictEqual(err("news_too_many").status, 429);
  assert.deepStrictEqual(M.newsFailure(err("news_bad_stock")), {state: "error", message: err("news_bad_stock").message});
  assert.deepStrictEqual(M.newsFailure({status: 0, message: "The engine did not answer in time."}), {state: "error", message: M.NEWS_ERROR}); assert.deepStrictEqual(M.newsFailure({status: 500, message: "x"}), {state: "error", message: M.NEWS_ERROR});
  for (const j of JUNK) assert.deepStrictEqual(M.newsFailure(j), {state: "error", message: M.NEWS_ERROR});
});

// ==== voice: the parts that need no browser ================================================================================================
check("voice: what is read aloud is the engine's sentence, and for the news the engine's own speech parts; nothing else, and nothing when there is nothing", () => {
  assert.deepStrictEqual(M.readAloud(M.answer(ans("portfolio_live"), LIVE)), [FX.portfolio_live.say]); assert.deepStrictEqual(M.readAloud(M.answer(ans("refused"), LIVE)), ["I can suggest ideas and open pages, but I do not place orders."]);
  assert.deepStrictEqual(M.readAloud(M.news(ans("news_items"))), FX.news_items.speech_parts); assert.deepStrictEqual(M.readAloud(M.news(ans("news_none"))), ["There is no news to read right now."]);
  const noSay = ans("stock"); delete noSay.say; assert.deepStrictEqual(M.readAloud(M.answer(noSay, LIVE)), [], "the stand-in sentence is not read out");
  assert.deepStrictEqual(M.readAloud({state: "error", message: "x"}), []); for (const j of JUNK) assert.deepStrictEqual(M.readAloud(j), []);
  assert.deepStrictEqual(M.readAloud({speech: ["One.", "", null, 5, "  ", "Two."]}), ["One.", "Two."]);
});
check("voice: the reading voice is one the browser marks as on the device, Indian English first, then British, then any English; with none, there is no reading", () => {
  const v = (name, lang, localService, extra) => Object.assign({name, lang, localService}, extra);
  const inLocal = v("Sample India", "en-IN", true), gbLocal = v("Sample Britain", "en-GB", true), usLocal = v("Sample States", "en-US", true), auLocal = v("Sample Australia", "en_AU", true);
  const inOnline = v("Sample India Online (Natural)", "en-IN", false), gbOnline = v("Sample Britain neural", "en-GB", false), hiLocal = v("Sample Hindi", "hi-IN", true), deLocal = v("Sample German", "de-DE", true);
  assert.strictEqual(M.pickVoice([usLocal, gbLocal, inLocal]), inLocal); assert.strictEqual(M.pickVoice([usLocal, gbLocal, inOnline]), gbLocal); assert.strictEqual(M.pickVoice([usLocal, auLocal, inOnline, gbOnline]), usLocal);
  assert.strictEqual(M.pickVoice([auLocal, hiLocal, deLocal]), auLocal, "any English, however the tag is written"); assert.strictEqual(M.pickVoice([v("Sample", "EN-in", true)]).name, "Sample");
  // an online voice is never used, whatever its name promises and even when it is the only one or the browser's default
  assert.strictEqual(M.pickVoice([inOnline, gbOnline]), null); assert.strictEqual(M.pickVoice([v("Sample Default", "en-IN", false, {default: true})]), null); assert.strictEqual(M.pickVoice([hiLocal, deLocal]), null);
  for (const mark of [undefined, null, "true", 1, 0, "", {}]) assert.strictEqual(M.pickVoice([v("Sample", "en-IN", mark)]), null, "on the device only when the browser says exactly true: " + String(mark));
  for (const lang of ["", "english", "e", "enx", "fr-EN", null, undefined, 5]) assert.strictEqual(M.pickVoice([v("Sample", lang, true)]), null, String(lang));
  assert.strictEqual(M.pickVoice([]), null); for (const j of JUNK) assert.strictEqual(M.pickVoice(j), null); assert.strictEqual(M.pickVoice([null, "x", 5, inLocal]), inLocal);
  assert.strictEqual(M.pickVoice([v("First", "en-IN", true), v("Second", "en-IN", true)]).name, "First");
  assert.strictEqual(M.NO_VOICE, "No on-device English voice was found, so answers are text only."); assert.strictEqual(M.READ_ALOUD, "Read aloud"); assert.strictEqual(M.STOP_READING, "Stop reading");
  assert.ok(!/neural|natural|online/i.test(SRC.replace(/\/\/[^\n]*/g, "")), "the old page's liking for online voices is not carried over");
});
check("voice: the microphone is offered only with speech input on a secure page; one listen at a time; each error has its sentence", () => {
  assert.strictEqual(M.canListen(true, true), true); for (const [a, b] of [[true, false], [false, true], [false, false], [1, 1], ["true", true], [true, "true"], [undefined, undefined], [{}, true]]) assert.strictEqual(M.canListen(a, b), false);
  assert.strictEqual(M.LISTEN_LANG, "en-IN");
  const L = M.listen, ev = (type, extra) => Object.assign({type}, extra);
  assert.strictEqual(L("idle", ev("start")), "listening"); assert.strictEqual(L("listening", ev("start")), "listening", "a second press starts no second listen");
  assert.strictEqual(L("listening", ev("result", {text: "how is my portfolio"})), "heard"); assert.strictEqual(L("listening", ev("result", {text: ""})), "listening"); assert.strictEqual(L("listening", ev("result", {text: "  "})), "listening");
  assert.strictEqual(L("listening", ev("end")), "idle"); assert.strictEqual(L("listening", ev("stop")), "idle", "closing the dialog or hiding the tab stops it");
  assert.strictEqual(L("listening", ev("error", {code: "not-allowed"})), "blocked"); assert.strictEqual(L("listening", ev("error", {code: "service-not-allowed"})), "blocked");
  assert.strictEqual(L("listening", ev("error", {code: "aborted"})), "idle"); for (const code of ["no-speech", "audio-capture", "network", "bad-grammar", undefined]) assert.strictEqual(L("listening", ev("error", {code})), "failed", String(code));
  for (const from of ["heard", "blocked", "failed"]) { assert.strictEqual(L(from, ev("start")), "listening"); assert.strictEqual(L(from, ev("stop")), "idle"); assert.strictEqual(L(from, ev("end")), from); assert.strictEqual(L(from, ev("result", {text: "late words"})), from, "words that arrive after the listen ended are not taken"); }
  assert.strictEqual(L("idle", ev("result", {text: "x"})), "idle"); assert.strictEqual(L("idle", ev("error", {code: "not-allowed"})), "idle"); assert.strictEqual(L("idle", ev("space")), "idle", "the Space key is not an event of this model");
  for (const j of JUNK) { assert.strictEqual(L(j, ev("stop")), "idle"); assert.strictEqual(L("listening", j), "listening"); assert.strictEqual(L(j, j), "idle"); }
  assert.strictEqual(M.micError("not-allowed"), "The microphone is blocked. Allow it for this site in the browser's settings, then try again."); assert.strictEqual(M.micError("service-not-allowed"), M.MIC_BLOCKED);
  assert.strictEqual(M.micError("no-speech"), "I did not hear anything. Press the microphone and try again."); assert.strictEqual(M.micError("audio-capture"), "No microphone was found.");
  assert.strictEqual(M.micError("network"), "The browser's speech service could not be reached. Type your question."); assert.strictEqual(M.micError("aborted"), null);
  for (const code of ["bad-grammar", "", "toString", "__proto__", "constructor", HOSTILE].concat(JUNK.filter((j) => typeof j !== "string"))) assert.strictEqual(M.micError(code), "I could not hear you. Type your question.", String(code));
  // the old page's sentence for a blocked microphone, word for word
  const old = fs.readFileSync(path.join(__dirname, "..", "trading_agent", "ui", "ask.js"), "utf8");
  assert.ok(old.includes('"not-allowed": "' + M.MIC_BLOCKED + '"'));
  assert.strictEqual(M.MIC_NOTICE, "Your browser turns speech into text. Most browsers send the recording to their maker to do that (Chrome sends it to Google). This dashboard never receives the sound: it sends only the words, to your own engine.");
  assert.strictEqual(M.NO_SPEECH_INPUT, "This browser has no speech input. Type your question.");
});

// ==== the model as a whole ================================================================================================================
check("wording: no sentence of the model, and nothing it makes from any fixture answer, says what a question costs or names the paid assistant; no rupee figure is written here", () => {
  const made = [];
  for (const k of Object.keys(M)) if (typeof M[k] === "string") made.push(M[k]);
  for (const code of ["not-allowed", "no-speech", "audio-capture", "network", "language-not-supported", "x"]) made.push(M.micError(code));
  for (const e of [{status: 0}, {status: 500}, {notSent: true}, {}]) made.push(M.failure(e), M.newsFailure(e).message);
  made.push(M.question("").message, M.question("a".repeat(301)).message, M.aboutNote("SAMPLE-A"));
  for (const t of ["zzqq", "re", "how is my portfolio", "a".repeat(301) + " b"]) for (const st of ["idle", "searching", "ready", "failed"]) { const r = M.rows(t, DEST, {state: st, matches: []}); if (r.note) made.push(r.note); }
  for (const a of M.actions("SAMPLE-A")) made.push(a.label);
  for (const s of made) assert.ok(typeof s === "string" && !/claude|anthropic|\bfree\b|costs? nothing|no charge|₹|\bRs\b|rupee/i.test(s), s);
  assert.ok(made.length >= 60);
  // what the model adds to an engine answer (its own notes, labels and headings) holds none of them either; the engine's own text is the engine's
  for (const [k, a] of everyAnswer()) for (const ctx of [LIVE, PRACTICE, REPLAY]) { const v = M.answer(clone(a), ctx); for (const s of v.notes.concat(v.links.map((l) => l.label.split(" · ")[0]), [v.heading, v.replayNote || "", v.linksLabel || ""])) assert.ok(!/claude|anthropic|\bfree\b|₹|rupee/i.test(s), k + ": " + s); }
  const code = SRC.replace(/\/\/[^\n]*/g, "");
  assert.ok(!/claude|anthropic|₹|\\u20b9/i.test(code)); assert.ok(!/\bfree\b/i.test(code));
});
check("purity: no clock, no storage, no network, no DOM, no engine address, no arithmetic on a figure, and the engine's own words are handed on untouched", () => {
  const code = SRC.replace(/\/\/[^\n]*/g, "");
  for (const banned of ["new Date", "Date.now", "Date.parse", "localStorage", "sessionStorage", "indexedDB", "document.", "cookie", "fetch(", "XMLHttpRequest", "navigator", "location", "/api/", "/demo", "setTimeout", "setInterval", "Math.", "parseFloat", "parseInt",
    "Number(", "toFixed", "toLocaleString", "Intl.", "eval(", "new Function", "innerHTML", "postMessage"]) assert.ok(!code.includes(banned), banned);
  assert.ok(!/window\./.test(SRC.replace(/\/\/#region registration[\s\S]*?\/\/#endregion registration/, "").replace(/\/\/[^\n]*/g, "")), "the window is touched in the registration block alone");
  assert.strictEqual((SRC.match(/\/\/#region registration/g) || []).length, 1); assert.strictEqual((SRC.match(/\/\/#endregion registration/g) || []).length, 1); assert.ok(SRC.includes('publish("AskModel", Object.freeze({'));
  assert.ok(Object.isFrozen(M)); try { M.answer = () => 0; M.extra = 1; } catch (e) { /* frozen */ } assert.ok(!("extra" in M) && typeof M.answer === "function");
  // the model does not change what it is given
  for (const [k, a] of everyAnswer()) { const before = JSON.stringify(a), given = clone(a); M.answer(given, LIVE); assert.strictEqual(JSON.stringify(given), before, k); }
  const items = ans("news_items"), was = JSON.stringify(items); M.news(items); assert.strictEqual(JSON.stringify(items), was);
  // the same answer gives the same view, whatever the day and the time zone the harness runs under
  assert.deepStrictEqual(M.answer(ans("portfolio_live"), LIVE), M.answer(ans("portfolio_live"), LIVE)); assert.deepStrictEqual(M.news(ans("news_items")), M.news(ans("news_items")));
  assert.strictEqual(M.news(ans("news_items")).items[0].time, "10:48 IST", "the engine's own clock time, as it wrote it: nothing is worked out from the date");
});

console.log(JSON.stringify({n, failures}));
