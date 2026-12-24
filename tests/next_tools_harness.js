// Drives the view models of stage 9b, part 2 under Node: the dismiss, restore and paper-button parts of trading_agent/ui/next/pages/research-model.js and the whole of
// pages/tools-model.js (the position size, the trade cost, the hand-offs), on the fixtures the engine built (tests/next_research_sends_answers.py ->
// tests/fixtures/next/research-sends.json; the practice state and the research page's own fixture are the earlier stages'). No browser, no DOM, no network.
// Prints {"n": checks run, "failures": [...]} for tests/test_next_research.py. Invented names only.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..", "trading_agent", "ui", "next");
const Format = require(path.join(dir, "components", "format.js"));
Format.requireClock(true);   // a time label made with no clock (undefined) fails the harness; only an explicit null means "no clock: the full date"
const Address = require(path.join(dir, "state", "address.js"));
const AnalysisCard = require(path.join(dir, "components", "analysis-card.js"));
const R = require(path.join(dir, "pages", "research-model.js"));
const T = require(path.join(dir, "pages", "tools-model.js"));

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
const SENDS = JSON.parse(fs.readFileSync(path.join(FX, "research-sends.json"), "utf8"));
const RESEARCH = JSON.parse(fs.readFileSync(path.join(FX, "research.json"), "utf8"));
const PRACTICE = JSON.parse(fs.readFileSync(path.join(FX, "practice-state.json"), "utf8"));
const OVERVIEW = JSON.parse(fs.readFileSync(path.join(FX, "overview-live.json"), "utf8"));
const clone = (v) => JSON.parse(JSON.stringify(v));
const ok = (data) => ({ok: true, data: clone(data)});
const bad = (status, message) => ({ok: false, status, message});
const err = (k) => { assert.ok(SENDS[k] && SENDS[k].__error, k + " is not a refusal"); return clone(SENDS[k].__error); };
const ans = (k) => { assert.ok(k in SENDS && !SENDS[k].__error, k + " is not an answer"); return clone(SENDS[k]); };
const NOW = Date.parse("2026-12-15T05:40:00Z");   // 11:10 IST on the fixtures' day: the page's own clock
const HOSTILE = '<img src=x onerror=alert(1)> "quoted" & <b>bold</b>';
const model = (state) => R.recommendations({state: ok(state), approvals: ok(RESEARCH.approvals)}, null, NOW);
const all = (m) => m.cards.concat(m.dismissed);
const byIndex = (m, i) => all(m).filter((c) => c.index === i)[0];
const practice = (over) => ok(Object.assign(clone(PRACTICE.full), over));
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/[^\n]*/g, "$1");
const R_SRC = fs.readFileSync(path.join(dir, "pages", "research-model.js"), "utf8"), T_SRC = fs.readFileSync(path.join(dir, "pages", "tools-model.js"), "utf8");
const strings = (v, out = []) => { if (typeof v === "string") out.push(v); else if (Array.isArray(v)) v.forEach((x) => strings(x, out)); else if (v && typeof v === "object") Object.keys(v).forEach((k) => strings(v[k], out)); return out; };
const JUNK = [undefined, null, 0, 1, "", "x", true, [], [1], {}, () => 1, NaN];

check("fixture: invented names only, and every answer the two sends and the two reads can give is there", () => {
  assert.deepStrictEqual(Object.keys(SENDS).sort(), ["costs_not_a_number", "costs_ok", "costs_small", "costs_zero", "dismiss_again", "dismiss_bad_index", "dismiss_no_index", "dismiss_ok", "restore_bad_index",
    "restore_not_dismissed", "restore_ok", "size_no_ticker", "size_ok", "size_unknown", "size_will_not", "size_zero", "state", "state_dismissed", "state_restored"]);
  for (const m of JSON.stringify(SENDS).match(/SAMPLE-[A-Z]\b|Sample [A-Z][a-z]+ [A-Za-z]+/g)) assert.ok(/^SAMPLE-[A-HZ]$|^Sample Investor (One|Two)$|^Sample Company [A-H]$/.test(m), m);
  assert.strictEqual(SENDS.state.page, "live"); assert.strictEqual(PRACTICE.full.page, "demo");
});

// ==== dismiss and restore: what a send needs ============================================================================================
check("send: every card and every dismissed row carries the engine's number and the identity (stock code and time made) exactly as the engine wrote them", () => {
  const m = model(SENDS.state);
  assert.strictEqual(m.cards.length, 5); assert.strictEqual(m.dismissed.length, 1);
  for (const c of all(m)) {
    const r = SENDS.state.recommendations.filter((x) => x.index === c.index)[0];
    assert.deepStrictEqual(c.send, {index: r.index, ticker: r.ticker, at: r.at, dismissed: r.dismissed === true}, String(c.index));
    assert.strictEqual(c.gone, r.dismissed === true); assert.strictEqual(c.amount, r.suggested_notional_usd > 0 ? r.suggested_notional_usd : null);
  }
  assert.deepStrictEqual(m.dismissed.map((c) => [c.send.index, c.send.ticker, c.send.dismissed, c.gone]), [[4, "SAMPLE-E", true, true]]);
  assert.deepStrictEqual(m.cards.map((c) => c.send.index), [5, 3, 2, 1, 0], "newest first, each with its own number, never its place on the page");
  const old = all(model(RESEARCH.state)); assert.strictEqual(old.length, 9); assert.ok(old.every((c) => c.send && c.send.index === c.index), "the research page's own fixture too, the general note included");
});
check("send: a recommendation with no usable number, stock code or time has nothing to send (null), and its card is otherwise as before", () => {
  const breaks = [{index: -1}, {index: 1.5}, {index: "1"}, {index: null}, {index: NaN}, {index: Infinity}, {index: 9007199254740992}, {ticker: ""}, {ticker: null}, {ticker: 5}, {at: ""}, {at: null}, {at: 20261201}];
  breaks.forEach((b) => {
    const st = clone(SENDS.state); Object.assign(st.recommendations[0], b);
    const m = model(st), c = all(m).filter((x) => x.reason === "SAMPLE-F is worth watching")[0];
    assert.strictEqual(c.send, null, JSON.stringify(b)); assert.strictEqual(R.sameRecommendation(c, st), false, JSON.stringify(b));
  });
  const st = clone(SENDS.state); delete st.recommendations[0].index;
  assert.strictEqual(all(model(st)).filter((x) => x.reason === "SAMPLE-F is worth watching")[0].send, null);
  // the fields the card had before are exactly what they were: the new ones are beside them, and the card's own markup does not read them
  const c = byIndex(model(SENDS.state), 0), without = Object.assign({}, c); delete without.send; delete without.gone; delete without.amount;
  assert.deepStrictEqual(Object.keys(without).sort(), ["call", "confidence", "filters", "index", "isNew", "laterDeals", "lookup", "made", "note", "order", "permission", "reason", "size", "sources", "symbol", "undatedDeals", "why", "whyLong"]);
  assert.strictEqual(AnalysisCard.html(c), AnalysisCard.html(without));
});

check("same recommendation: true only when the fresh state holds, at that number, the same stock made at the same time with the dismissed mark the card has", () => {
  const m = model(SENDS.state);
  for (const c of all(m)) { assert.strictEqual(R.sameRecommendation(c, ok(SENDS.state)), true, "a Loader result " + c.index); assert.strictEqual(R.sameRecommendation(c, clone(SENDS.state)), true, "the engine's answer itself " + c.index); }
  // after the dismiss of number 1: the open card no longer matches (it is dismissed now), every other one does; the row made from the new state matches the new state only
  const open1 = byIndex(m, 1), after = model(SENDS.state_dismissed), row1 = byIndex(after, 1);
  assert.strictEqual(R.sameRecommendation(open1, ok(SENDS.state_dismissed)), false, "a second Dismiss of the same card is never sent");
  for (const c of all(m)) if (c.index !== 1) assert.strictEqual(R.sameRecommendation(c, ok(SENDS.state_dismissed)), true, String(c.index));
  assert.strictEqual(row1.gone, true); assert.strictEqual(R.sameRecommendation(row1, ok(SENDS.state_dismissed)), true);
  assert.strictEqual(R.sameRecommendation(row1, ok(SENDS.state)), false, "a Restore of a row that is open again is never sent");
  assert.strictEqual(R.sameRecommendation(row1, ok(SENDS.state_restored)), false); assert.strictEqual(R.sameRecommendation(open1, ok(SENDS.state_restored)), true);
});
check("same recommendation: when the list has moved under the page, the same number names another recommendation and nothing matches", () => {
  const m = model(SENDS.state);
  // the engine keeps the newest 500: once the oldest is cut, every number names the recommendation that came after it
  const cut = clone(SENDS.state); cut.recommendations = cut.recommendations.filter((r) => r.index !== 0).map((r) => Object.assign(r, {index: r.index - 1}));
  for (const c of all(m)) assert.strictEqual(R.sameRecommendation(c, ok(cut)), false, "after the cut, number " + c.index);
  // "Forget seen deals" on the Live page rewrites the file: the list is empty, or holds new ones under the old numbers
  const empty = clone(SENDS.state); empty.recommendations = [];
  const fresh = clone(SENDS.state); fresh.recommendations = [{index: 0, ticker: "SAMPLE-G", at: "2026-12-15T05:00:00+00:00", action: "buy"}, {index: 1, ticker: "SAMPLE-D", at: "2026-12-15T05:01:00+00:00", action: "sell"}];
  for (const c of all(m)) { assert.strictEqual(R.sameRecommendation(c, ok(empty)), false); assert.strictEqual(R.sameRecommendation(c, ok(fresh)), false, "the same stock at another time is another recommendation"); }
  // one field off at a time
  const c0 = byIndex(m, 0);
  const off = (edit) => { const st = clone(SENDS.state); edit(st.recommendations.filter((r) => r.index === 0)[0], st); return R.sameRecommendation(c0, ok(st)); };
  assert.strictEqual(off(() => {}), true);
  assert.strictEqual(off((r) => { r.ticker = "SAMPLE-B"; }), false, "another stock");
  assert.strictEqual(off((r) => { r.ticker = "sample-a"; }), false, "the code is compared as written");
  assert.strictEqual(off((r) => { r.at = "2026-12-01T04:00:01+00:00"; }), false, "another time");
  assert.strictEqual(off((r) => { r.dismissed = true; }), false, "dismissed meanwhile");
  assert.strictEqual(off((r) => { r.headline = "changed words"; r.suggested_notional_usd = 1; }), true, "only the identity is compared");
  assert.strictEqual(off((r, st) => { st.recommendations.push(clone(r)); }), false, "the same number twice is not known to be the same one");
  assert.strictEqual(off((r) => { r.index = "0"; }), false); assert.strictEqual(off((r) => { delete r.index; }), false);
  // the two SAMPLE-A calls are told apart by their time: number 0 (the buy) and number 3 (the sell)
  const swapped = clone(SENDS.state); const a = swapped.recommendations.filter((r) => r.index === 0)[0], b = swapped.recommendations.filter((r) => r.index === 3)[0]; a.index = 3; b.index = 0;
  assert.strictEqual(R.sameRecommendation(c0, ok(swapped)), false); assert.strictEqual(R.sameRecommendation(byIndex(m, 3), ok(swapped)), false);
});
check("same recommendation: a read that failed, an odd answer or a forged card is never a match, and nothing throws", () => {
  const c0 = byIndex(model(SENDS.state), 0);
  for (const fresh of JUNK.concat([bad(0, "Could not reach the engine."), bad(500, "boom"), {ok: true}, {ok: true, data: null}, {ok: true, data: {}}, {ok: true, data: {recommendations: "x"}}, {ok: false, data: clone(SENDS.state)},
    {recommendations: null}, {ok: "yes", recommendations: clone(SENDS.state.recommendations)}]))
    assert.strictEqual(R.sameRecommendation(c0, fresh), false, JSON.stringify(fresh));
  for (const card of JUNK.concat([{}, {send: null}, {index: 0}, {send: {index: 0}}, {send: {index: 0, ticker: "SAMPLE-A", at: "2026-12-01T04:00:00+00:00"}}, {send: {index: 0, ticker: "SAMPLE-A", at: "2026-12-01T04:00:00+00:00", dismissed: "false"}},
    {send: {index: "0", ticker: "SAMPLE-A", at: "2026-12-01T04:00:00+00:00", dismissed: false}}, {send: {index: -0.5, ticker: "SAMPLE-A", at: "2026-12-01T04:00:00+00:00", dismissed: false}}]))
    assert.strictEqual(R.sameRecommendation(card, ok(SENDS.state)), false, JSON.stringify(card));
  assert.strictEqual(R.sameRecommendation({send: {index: 0, ticker: "SAMPLE-A", at: "2026-12-01T04:00:00+00:00", dismissed: false}}, ok(SENDS.state)), true, "the four facts are all it reads");
  const odd = clone(SENDS.state); odd.recommendations = [null, 5, "x", [], {index: 0}].concat(odd.recommendations);
  assert.strictEqual(R.sameRecommendation(c0, ok(odd)), false, "a second entry with the number, however empty, is a doubt");
});

// ==== the outcomes =========================================================================================================================
check("outcomes: the plan's sentences, word for word, for the engine's own answers", () => {
  assert.strictEqual(R.SHARED_NOTE, "Hides it in Live and Practice."); assert.strictEqual(R.LIST_CHANGED, "The list changed. It has been read again.");
  assert.strictEqual(R.NOT_CHANGED, "Not changed: the list had moved."); assert.strictEqual(R.LIST_NOT_KNOWN, "Not known: the list is being read again."); assert.strictEqual(R.RESTORED, "Restored.");
  assert.deepStrictEqual(R.dismissOutcome(ans("dismiss_ok"), null), {kind: "dismissed", tone: "info", text: "Dismissed.", refresh: true});
  assert.deepStrictEqual(R.dismissOutcome(ans("dismiss_again")), {kind: "dismissed", tone: "info", text: "Dismissed.", refresh: true});
  assert.deepStrictEqual(R.restoreOutcome(ans("restore_ok"), undefined), {kind: "restored", tone: "info", text: "Restored.", refresh: true});
  const moved = {kind: "notChanged", tone: "warning", text: "Not changed: the list had moved.", refresh: true};
  assert.deepStrictEqual(R.dismissOutcome(ans("dismiss_bad_index"), null), moved); assert.deepStrictEqual(R.restoreOutcome(ans("restore_bad_index"), null), moved);
  assert.deepStrictEqual(R.restoreOutcome(ans("restore_not_dismissed"), null), moved);
  assert.deepStrictEqual(R.listChanged(), {kind: "changed", tone: "warning", text: "The list changed. It has been read again.", refresh: false});
  assert.deepStrictEqual([R.sharedNote("practice"), R.sharedNote("live"), R.sharedNote(undefined), R.sharedNote("PRACTICE"), R.sharedNote(true)], ["Hides it in Live and Practice.", null, null, null, null]);
});
check("outcomes: an answer that did not arrive, or cannot be read, is Not known and the list is read again; nothing ever says to send again", () => {
  const unknown = {kind: "unknown", tone: "warning", text: "Not known: the list is being read again.", refresh: true};
  for (const f of [R.dismissOutcome, R.restoreOutcome]) {
    for (const e of [{status: 0, message: "Could not reach the engine."}, {status: 0, message: "The engine did not answer in time."}, {status: 500, message: "boom"}, {status: 502, message: "The engine answered with an error (502)."},
      {status: 400, message: "The engine answered with an error (400)."}, {status: 408, message: "timeout"}, {status: 200, message: "The engine's answer could not be read."}, {status: 400}, {status: "400", message: "x"}, {}, "x", 5, [], true])
      assert.deepStrictEqual(f(null, e), unknown, JSON.stringify(e));
    for (const a of [undefined, null, {}, [], "ok", 1, true, {ok: "true"}, {ok: 1}, {ok: null}, {done: true}, [{ok: true}]]) assert.deepStrictEqual(f(a, null), unknown, JSON.stringify(a));
    assert.deepStrictEqual(f({ok: true}, {status: 500, message: "boom"}), unknown, "a failure outranks an answer");
    // nothing was sent: said so, and nothing is read again
    assert.deepStrictEqual(f(null, {status: 0, message: "The request body must be one whole-number index.", notSent: true}), {kind: "notSent", tone: "warning", text: "Nothing was sent. The request body must be one whole-number index.", refresh: false});
    assert.deepStrictEqual(f(null, {status: 0, notSent: true}), {kind: "notSent", tone: "warning", text: "Nothing was sent.", refresh: false});
    // the engine refused in words: its words, unchanged, and the list is read again
    assert.deepStrictEqual(f(null, err("dismiss_no_index")), {kind: "refused", tone: "loss", text: "'index'", refresh: true});
    assert.strictEqual(f(null, {status: 403, message: HOSTILE}).text, HOSTILE, "text is kept as text: the page escapes it");
    const getter = {}; Object.defineProperty(getter, "ok", {enumerable: true, get() { throw new Error("no"); }}); assert.deepStrictEqual(f(getter, null), unknown, "nothing throws");
  }
  const texts = strings([R.dismissOutcome({ok: true}), R.dismissOutcome({ok: false}), R.dismissOutcome(null, {status: 0, message: "x"}), R.restoreOutcome({ok: true}), R.listChanged(), R.LIST_NOT_KNOWN, R.NOT_CHANGED]);
  for (const t of texts) assert.ok(!/try again|retry|send it again|press again/i.test(t), t);
});

// ==== the paper button on a card ===========================================================================================================
check("paper button: a buy or sell call with a suggested amount, not dismissed, on a paper account; the label and the order body carry the engine's own amount", () => {
  const m = model(SENDS.state), p = practice();
  assert.deepStrictEqual(R.paperButton(byIndex(m, 0), p), {label: "Paper buy ₹25,000", body: {symbol: "SAMPLE-A", side: "buy", notional: 25000}});
  assert.deepStrictEqual(R.paperButton(byIndex(m, 1), p), {label: "Paper sell ₹15,000", body: {symbol: "SAMPLE-D", side: "sell", notional: 15000}});
  assert.strictEqual(R.paperButton(byIndex(m, 2), p), null, "a buy with no suggested amount"); assert.strictEqual(R.paperButton(byIndex(m, 3), p), null, "a sell with no suggested amount");
  assert.strictEqual(R.paperButton(byIndex(m, 4), p), null, "dismissed, though it is a buy with an amount"); assert.strictEqual(R.paperButton(byIndex(m, 5), p), null, "a watch note");
  assert.deepStrictEqual(all(m).map((c) => [c.index, R.paperButton(c, p) !== null]), [[5, false], [3, false], [2, false], [1, true], [0, true], [4, false]]);
  // the research page's own fixture: every buy and sell there has an amount; the hold, the watch notes, the general note and the dismissed one have no button
  const old = model(RESEARCH.state);
  for (const c of all(old)) {
    const b = R.paperButton(c, p), want = (c.call === "BUY" || c.call === "SELL") && c.symbol !== "PORTFOLIO" && c.gone === false;
    assert.strictEqual(b !== null, want, c.symbol + " " + c.call);
    if (b) { const r = RESEARCH.state.recommendations.filter((x) => x.index === c.index)[0]; assert.strictEqual(b.body.notional, r.suggested_notional_usd); assert.strictEqual(b.label, "Paper " + r.action + " " + Format.inr(r.suggested_notional_usd)); assert.deepStrictEqual(Object.keys(b.body), ["symbol", "side", "notional"]); }
  }
  // the amount is the engine's figure, shown through Format and sent as it is
  const odd = clone(SENDS.state); odd.recommendations.filter((r) => r.index === 0)[0].suggested_notional_usd = 25000.5;
  assert.deepStrictEqual(R.paperButton(byIndex(model(odd), 0), p), {label: "Paper buy ₹25,000.50", body: {symbol: "SAMPLE-A", side: "buy", notional: 25000.5}});
});
check("paper button: never from anything but a practice state that says the account is a paper account", () => {
  const c = byIndex(model(SENDS.state), 0);
  assert.ok(R.paperButton(c, practice()) !== null);
  for (const p of JUNK.concat([bad(0, "Could not reach the engine."), bad(500, "boom"), {ok: true}, {ok: true, data: null}, clone(PRACTICE.full), ok(SENDS.state), ok(OVERVIEW.state),
    practice({page: "live"}), practice({page: undefined}), practice({account: null}), practice({account: {paper: false, currency: "INR"}}), practice({account: {paper: "true", currency: "INR"}}), practice({account: {currency: "INR"}}),
    practice({settings: null}), practice({settings: {broker: "alpaca-paper"}}), practice({settings: {broker: null}}), practice({settings: {broker: "my-local-paper"}}), practice({settings: {}})]))
    assert.strictEqual(R.paperButton(c, p), null, String(JSON.stringify(p)).slice(0, 90));
  assert.strictEqual(SENDS.state.account.paper, true, "the Live state of this fixture is a paper account too, and still it gives no button: only the practice side's own state does");
  assert.ok(R.paperButton(c, practice({halt: {text: "HALT is set"}})) !== null, "stopped is the page's to say (the engine refuses the order): the button's facts do not change");
  assert.ok(R.paperButton(c, ok(PRACTICE.empty)) !== null); assert.ok(R.paperButton(c, ok(PRACTICE.halted)) !== null);
  // another currency is named, never shown as rupees
  assert.strictEqual(R.paperButton(c, practice({account: {paper: true, currency: "USD"}})).label, "Paper buy 25,000 USD");
  assert.strictEqual(R.paperButton(c, practice({account: {paper: true}})).label, "Paper buy 25,000 (currency not known)");
});
check("paper button: a forged or odd card gives no button, and nothing throws", () => {
  const p = practice(), good = byIndex(model(SENDS.state), 0);
  for (const c of JUNK) assert.strictEqual(R.paperButton(c, p), null);
  const forged = (o) => R.paperButton(Object.assign({}, good, o), p);
  assert.ok(forged({}) !== null);
  for (const o of [{call: "WATCH"}, {call: "HOLD"}, {call: "buy"}, {call: undefined}, {call: "BUY NOW"}, {lookup: null}, {lookup: "<b>"}, {lookup: "sample-a"}, {lookup: " SAMPLE-A"}, {lookup: "A".repeat(21)}, {lookup: "-A"}, {lookup: 5},
    {gone: true}, {gone: undefined}, {gone: "false"}, {gone: 0}, {amount: null}, {amount: 0}, {amount: -5}, {amount: NaN}, {amount: Infinity}, {amount: "25000"}, {amount: undefined}])
    assert.strictEqual(forged(o), null, JSON.stringify(o));
  const general = all(model(RESEARCH.state)).filter((c) => c.symbol === "PORTFOLIO")[0]; assert.strictEqual(general.lookup, null); assert.strictEqual(R.paperButton(Object.assign({}, general, {call: "BUY", amount: 500}), p), null, "the general note names no stock");
});

// ==== the position size ====================================================================================================================
check("sized on: Practice says the practice account; Live says which account from the Live state's own mode, and never from a practice state", () => {
  assert.strictEqual(T.ON_PRACTICE, "Sized on the practice account");
  const live = (mode) => ({page: "live", settings: {mode}});
  for (const st of [undefined, null, ok(live("live")), ok(SENDS.state), bad(0, "x")]) assert.strictEqual(T.sizedOn("practice", st), "Sized on the practice account");
  assert.strictEqual(T.sizedOn("live", ok(live("live"))), "Sized on the real Groww account"); assert.strictEqual(T.sizedOn("live", live("live")), "Sized on the real Groww account");
  assert.strictEqual(T.sizedOn("live", ok(live("paper"))), "Sized on the practice account: real orders are off"); assert.strictEqual(T.sizedOn("live", ok(SENDS.state)), "Sized on the practice account: real orders are off");
  assert.strictEqual(SENDS.state.settings.mode, "recommend");
  const unknown = "Sized on the Live account: which account that is could not be read";
  for (const st of JUNK.concat([bad(0, "Could not reach the engine."), ok(live("LIVE")), ok(live(undefined)), ok({page: "live"}), ok({page: "live", settings: null}), ok({settings: {mode: "live"}}), {ok: false, data: live("recommend")}]))
    assert.strictEqual(T.sizedOn("live", st), unknown, JSON.stringify(st));
  // the practice side's state never speaks for the Live account, whatever mode it names
  assert.strictEqual(PRACTICE.full.settings.mode, "recommend"); assert.strictEqual(T.sizedOn("live", ok(PRACTICE.full)), unknown);
  assert.strictEqual(T.sizedOn("live", ok({page: "demo", settings: {mode: "live"}})), unknown);
  for (const view of [undefined, null, "", "Practice", "replay", 5]) assert.strictEqual(T.sizedOn(view, ok(live("live"))), "Sized on the real Groww account", "any view but practice is read as Live: " + view);
});
check("size: a sized result shows the engine's own shares, amount, price, stop, basis and round-trip cost, the account it was sized on, and a hand-off to the practice form", () => {
  const d = ans("size_ok"), v = T.size(d, T.ON_PRACTICE);
  assert.strictEqual(v.state, "ready"); assert.strictEqual(v.symbol, "SAMPLE-A"); assert.strictEqual(v.name, "Sample Company A"); assert.strictEqual(v.account, "Sized on the practice account");
  assert.deepStrictEqual(v.rows, [{key: "shares", label: "Shares", value: "40"}, {key: "amount", label: "Amount", value: "₹10,000"}, {key: "price", label: "Price", value: "₹250"}, {key: "stop", label: "Stop", value: "₹232"},
    {key: "cost", label: "Round-trip cost", value: Format.inr(d.round_trip_cost.total) + " (" + Format.number(d.round_trip_cost.total_bps) + " bps)"}, {key: "equity", label: "Account value used", value: "₹1,00,000"}]);
  assert.deepStrictEqual([d.qty, d.notional, d.price, d.stop, d.equity], [40, 10000, 250, 232, 100000], "each figure shown is one field of the answer");
  assert.strictEqual(v.basis, d.basis); assert.strictEqual(v.basis, "risk 1.0% of equity on a 2x ATR move");
  assert.strictEqual(v.handoff, "#portfolio?account=practice&buy=SAMPLE-A&shares=40");
  assert.strictEqual(T.size(d, T.sizedOn("live", ok({page: "live", settings: {mode: "live"}}))).account, "Sized on the real Groww account");
  for (const a of JUNK) assert.strictEqual(T.size(d, a).account, typeof a === "string" && a !== "" ? a : "Sized on the Live account: which account that is could not be read", "no account sentence is never read as the practice account");
});
check("size: a missing figure reads Not available, never 0; engine text is kept as text; a share count that is not whole gets no hand-off", () => {
  const d = ans("size_ok");
  const v = T.size({ticker: "SAMPLE-A", qty: 3}, T.ON_PRACTICE);
  assert.deepStrictEqual(v.rows.map((r) => r.value), ["3", "Not available", "Not available", "Not available", "Not available", "Not available"]); assert.strictEqual(v.basis, "Not available"); assert.strictEqual(v.name, null);
  assert.strictEqual(v.handoff, "#portfolio?account=practice&buy=SAMPLE-A&shares=3");
  for (const junk of [null, "250", NaN, Infinity, {}, [250]]) { const w = T.size(Object.assign({}, d, {price: junk, stop: junk, notional: junk, equity: junk}), T.ON_PRACTICE); assert.deepStrictEqual(w.rows.filter((r) => ["amount", "price", "stop", "equity"].includes(r.key)).map((r) => r.value), ["Not available", "Not available", "Not available", "Not available"]); }
  assert.strictEqual(T.size(Object.assign({}, d, {round_trip_cost: {total: 80}}), "x").rows[4].value, "₹80"); assert.strictEqual(T.size(Object.assign({}, d, {round_trip_cost: {total_bps: 80}}), "x").rows[4].value, "Not available (80 bps)");
  assert.strictEqual(T.size(Object.assign({}, d, {basis: HOSTILE, name: HOSTILE}), "x").basis, HOSTILE); assert.strictEqual(T.size(Object.assign({}, d, {name: HOSTILE}), "x").name, HOSTILE);
  assert.strictEqual(T.size(Object.assign({}, d, {qty: 2.5}), "x").handoff, null); assert.strictEqual(T.size(Object.assign({}, d, {qty: 2.5}), "x").rows[0].value, "2.5");
  assert.strictEqual(T.size(Object.assign({}, d, {qty: 1e12}), "x").handoff, null, "a count the form could not take is not handed on");
  for (const a of JUNK.concat([{qty: 5}, {ticker: "SAMPLE-A"}, {ticker: "SAMPLE-A", qty: "5"}, {ticker: "<b>", qty: 5}, {ticker: "sample-a", qty: 5}, {ticker: "SAMPLE-A", qty: NaN}, [{ticker: "SAMPLE-A", qty: 5}]]))
    assert.deepStrictEqual(T.size(a, T.ON_PRACTICE), {state: "error", message: "Could not load this. Try again."}, JSON.stringify(a));
});
check("size: when the engine will not size, its own reason is shown; when it sized no shares and gave no reason, that is said, with its basis; neither has a hand-off", () => {
  const w = T.size(ans("size_will_not"), T.ON_PRACTICE);
  assert.deepStrictEqual(w, {state: "none", symbol: "SAMPLE-H", name: "Sample Company H", account: "Sized on the practice account", reason: "no price or equity", basis: null,
    rows: [{key: "equity", label: "Account value used", value: "₹1,00,000"}], handoff: null});
  const z = T.size(ans("size_zero"), "Sized on the real Groww account");
  assert.deepStrictEqual(z, {state: "none", symbol: "SAMPLE-C", name: "Sample Company C", account: "Sized on the real Groww account", reason: "The engine sized no shares.", basis: "risk 1.0% of equity on a 2x ATR move",
    rows: [{key: "price", label: "Price", value: "₹60,000"}, {key: "max", label: "Most the engine puts in one stock", value: "₹10,000"}, {key: "equity", label: "Account value used", value: "₹1,00,000"}], handoff: null});
  assert.strictEqual(T.size({ticker: "SAMPLE-A", qty: 0, reason: HOSTILE}, "x").reason, HOSTILE);
  assert.strictEqual(T.size({ticker: "SAMPLE-A", qty: -3}, "x").state, "none"); assert.strictEqual(T.size({ticker: "SAMPLE-A", qty: -3}, "x").handoff, null);
});
check("a read that failed: the engine's own words for a refusal it worded, a plain sentence otherwise", () => {
  assert.deepStrictEqual(T.failure(err("size_unknown")), {state: "error", message: "No price known for SAMPLE-Z yet"});
  assert.deepStrictEqual(T.failure(err("size_no_ticker")), {state: "error", message: "ticker required"});
  assert.deepStrictEqual(T.failure(err("costs_zero")), {state: "error", message: "amount must be positive"});
  assert.strictEqual(T.failure(err("costs_not_a_number")).message, SENDS.costs_not_a_number.__error.message);
  for (const e of JUNK.concat([{status: 0, message: "Could not load this."}, {status: 0, message: "Could not reach the engine."}, {status: 500, message: "boom"}, {status: 400}, {status: 400, message: "  "},
    {status: 404, message: "The engine answered with an error (404)."}, {status: "400", message: "x"}]))
    assert.deepStrictEqual(T.failure(e), {state: "error", message: "Could not load this. Try again."}, JSON.stringify(e));
  assert.strictEqual(T.failure({status: 400, message: HOSTILE}).message, HOSTILE);
});

// ==== the trade cost =======================================================================================================================
check("costs: one row for every charge the engine sends, in its order, each figure its own field; the totals are the engine's", () => {
  for (const k of ["costs_ok", "costs_small"]) {
    const d = ans(k), v = T.costs(d);
    assert.strictEqual(v.state, "ready"); assert.strictEqual(v.amount, Format.inr(d.amount));
    assert.deepStrictEqual(v.rows.map((r) => r.key), Object.keys(d.buy)); assert.deepStrictEqual(Object.keys(d.buy), Object.keys(d.sell));
    assert.deepStrictEqual(v.rows.map((r) => r.label), ["Brokerage", "STT", "Exchange", "SEBI fee", "Stamp duty", "DP charge", "GST", "Charges", "Slippage (assumed)", "Total"]);
    for (const r of v.rows) { assert.strictEqual(r.buy, Format.inr(d.buy[r.key]), k + " buy " + r.key); assert.strictEqual(r.sell, Format.inr(d.sell[r.key]), k + " sell " + r.key); }
    assert.strictEqual(v.total, Format.inr(d.total)); assert.strictEqual(v.totalRate, Format.number(d.total_bps) + " bps"); assert.strictEqual(v.charges, Format.inr(d.charges));
    assert.strictEqual(v.chargesRate, Format.number(d.charges_bps) + " bps"); assert.strictEqual(v.slippage, "15 bps a side"); assert.strictEqual(v.model, "Indian delivery charges, buy and sell");
  }
  const v = T.costs(ans("costs_ok"));
  assert.strictEqual(v.amount, "₹25,000"); assert.strictEqual(v.total, "₹201.36"); assert.strictEqual(v.totalRate, "80.54 bps"); assert.deepStrictEqual(v.rows[0], {key: "brokerage", label: "Brokerage", buy: "₹20", sell: "₹20"});
  assert.deepStrictEqual(v.rows[9], {key: "total", label: "Total", buy: "₹90.76", sell: "₹110.61"});
});
check("costs: a charge the model does not know is shown under the engine's own name; a missing figure reads Not available; a flat estimate has its total and no rows", () => {
  const d = ans("costs_ok"); d.buy.new_levy = 1.5; d.sell.other_levy = 2; d.sell.stt = null; delete d.sell.gst;
  const v = T.costs(d), row = (k) => v.rows.filter((r) => r.key === k)[0];
  assert.deepStrictEqual(row("new_levy"), {key: "new_levy", label: "new_levy", buy: "₹1.50", sell: "Not available"}); assert.deepStrictEqual(row("other_levy"), {key: "other_levy", label: "other_levy", buy: "Not available", sell: "₹2"});
  assert.strictEqual(row("stt").sell, "Not available"); assert.strictEqual(row("gst").sell, "Not available"); assert.strictEqual(v.rows.length, 12);
  const hostile = ans("costs_ok"); hostile.buy[HOSTILE] = 1; assert.ok(T.costs(hostile).rows.some((r) => r.label === HOSTILE), "an engine name is kept as text: the page escapes it");
  const proto = ans("costs_ok"); proto.buy.constructor = 1; assert.strictEqual(T.costs(proto).rows.filter((r) => r.key === "constructor")[0].label, "constructor");
  assert.deepStrictEqual(T.costs({amount: 25000, model: "flat", total_bps: 10, total: 25}), {state: "ready", amount: "₹25,000", rows: [], total: "₹25", totalRate: "10 bps", charges: null, chargesRate: null, slippage: null,
    model: "A flat estimate: this market's charges are not itemised"});
  assert.strictEqual(T.costs({total: 5}).amount, "Not available"); assert.strictEqual(T.costs({total: 5}).totalRate, "Not available"); assert.strictEqual(T.costs({total: 5}).model, "Not available");
  assert.strictEqual(T.costs({total: 5, charges: null, charges_bps: "x", slippage_bps_one_way: null}).charges, "Not available"); assert.strictEqual(T.costs({total: 5, slippage_bps_one_way: null}).slippage, "Not available");
  assert.deepStrictEqual(T.costs({total: 5, buy: {a: 1}}).rows, [], "one side alone is not a table");
  for (const a of JUNK.concat([{amount: 5}, {total: "5"}, {total: NaN}, [{total: 5}]])) assert.deepStrictEqual(T.costs(a), {state: "error", message: "Could not load this. Try again."}, JSON.stringify(a));
});

// ==== what the person typed ================================================================================================================
check("typed: a stock code is trimmed and upper-cased and must fit the engine's pattern; an amount must be a plain figure above zero", () => {
  assert.deepStrictEqual([" sample-a ", "SAMPLE-A", "m&m", "A.B_C-D", "A".repeat(20), "7"].map(T.symbol), ["SAMPLE-A", "SAMPLE-A", "M&M", "A.B_C-D", "A".repeat(20), "7"]);
  for (const b of JUNK.concat([" ", "A B", "A/B", "../x", "A?x=1", "A#b", "<b>", "é", "A".repeat(21), "-A", ".A", "&A", "_A", "A=B", "^SAMPLEIDX", "SAMPLE-A&equity=1 ", "A\nB"])) if (b !== "x") assert.strictEqual(T.symbol(b), null, JSON.stringify(b));
  assert.deepStrictEqual(["25000", " 25000 ", "0.5", "25000.75", 25000, 0.01].map(T.amount), [25000, 25000, 0.5, 25000.75, 25000, 0.01]);
  for (const b of [undefined, null, "", " ", "0", "0.0", "-5", "+5", "1e3", "12abc", "1,000", "₹500", ".5", "5.", "0x10", "Infinity", "NaN", 0, -1, NaN, Infinity, true, [5], {}, () => 5]) assert.strictEqual(T.amount(b), null, JSON.stringify(b));
  assert.ok(T.BAD_SYMBOL.startsWith("Enter a stock code")); assert.strictEqual(T.BAD_AMOUNT, "Enter an amount above zero.");
});

check("foreign: a US, UK or Japan stock is no code for the size tool or for a hand-off, typed, linked or read from an address, and the size box says why", () => {
  for (const sym of ["SAMPLEUS.US", "SAMPLEUK.L", "7203.T"]) {
    assert.strictEqual(T.symbol(sym), null, sym); assert.strictEqual(T.symbol(" " + sym.toLowerCase() + " "), null, sym);
    for (const kind of ["buy", "sell"]) { assert.strictEqual(T.handoff(kind, sym), null); assert.strictEqual(T.handoff(kind, sym, 5), null); assert.strictEqual(T.readHandoff({[kind]: sym}), null); assert.strictEqual(T.readHandoff({[kind]: sym, shares: "5", account: "practice"}), null); }
    assert.strictEqual(T.filledNote({side: "buy", symbol: sym, shares: null}), null);
    assert.strictEqual(T.size(Object.assign({}, ans("size_ok"), {ticker: sym}), "x").state, "error", "a size worked out in rupees for a foreign price is never drawn");
    assert.strictEqual(T.viewOnly(" " + sym.toLowerCase()), true);
  }
  assert.strictEqual(T.VIEW_ONLY, "View only: no orders for US, UK or Japan stocks.");
  for (const other of ["", "bad code", "SAMPLE.BO", ".US", null, 5]) assert.strictEqual(T.viewOnly(other), false, String(other));
  assert.strictEqual(T.symbol("SAMPLE.BO"), "SAMPLE.BO", "a BSE code is Indian"); assert.strictEqual(T.handoff("buy", "SAMPLE.BO"), "#portfolio?account=practice&buy=SAMPLE.BO");
});

// ==== the hand-offs ========================================================================================================================
check("hand-off: a link to the practice order form on Portfolio with the stock and, when given, the whole share count; nothing else is ever in it", () => {
  assert.strictEqual(T.handoff("buy", "SAMPLE-A"), "#portfolio?account=practice&buy=SAMPLE-A");
  assert.strictEqual(T.handoff("sell", "SAMPLE-A"), "#portfolio?account=practice&sell=SAMPLE-A");
  assert.strictEqual(T.handoff("buy", "SAMPLE-A", 40), "#portfolio?account=practice&buy=SAMPLE-A&shares=40");
  assert.strictEqual(T.handoff("sell", "SAMPLE-A", 1), "#portfolio?account=practice&sell=SAMPLE-A&shares=1");
  assert.strictEqual(T.handoff("buy", "SAMPLE-A", null), "#portfolio?account=practice&buy=SAMPLE-A"); assert.strictEqual(T.handoff("buy", "SAMPLE-A", undefined), "#portfolio?account=practice&buy=SAMPLE-A");
  assert.strictEqual(T.handoff("buy", "M&M", 2), "#portfolio?account=practice&buy=M%26M&shares=2", "a code is encoded, so it cannot add a parameter of its own");
  assert.strictEqual(T.handoff("buy", "A".repeat(20), 999999999), "#portfolio?account=practice&buy=" + "A".repeat(20) + "&shares=999999999");
  for (const [kind, sym, shares] of [["buy", "SAMPLE-A", 40], ["sell", "M&M", undefined], ["buy", "A.B_C-D", 7]]) {
    const a = Address.parse(T.handoff(kind, sym, shares));
    assert.strictEqual(a.page, "portfolio"); assert.deepStrictEqual(Object.keys(a.params).sort(), shares === undefined ? ["account", kind] : ["account", kind, "shares"]); assert.strictEqual(a.params.account, "practice");
    assert.deepStrictEqual(T.readHandoff(a.params), {side: kind, symbol: sym, shares: shares === undefined ? null : shares}, "what was written is what is read");
  }
});
check("hand-off: a stock code outside the engine's pattern, a share count that is not a whole positive number, or another kind gives no link", () => {
  for (const sym of JUNK.concat(["sample-a", " SAMPLE-A", "SAMPLE-A ", "A B", "A/B", "../x", "A?x=1", "A&x=1/..", "A#b", "<b>", "é", "A".repeat(21), "-A", ".A", "&A", "A=B", "SAMPLE-A&shares=5", "SAMPLE-A&account=live", "A\nB",
    {toString: () => "SAMPLE-A"}, new String("SAMPLE-A")])) { if (sym === "x") continue; assert.strictEqual(T.handoff("buy", sym), null, "buy " + JSON.stringify(sym)); assert.strictEqual(T.handoff("sell", sym, 5), null, "sell " + JSON.stringify(sym)); }
  for (const shares of [0, -0, -1, 1.5, 0.5, NaN, Infinity, -Infinity, 1e9, 9007199254740992, "5", "", true, false, [5], {}, () => 5, 5n]) assert.strictEqual(T.handoff("buy", "SAMPLE-A", shares), null, "shares " + String(shares));
  for (const kind of [undefined, null, "", "Buy", "BUY", "hold", "watch", "order", "shares", "account", "constructor", "__proto__", 5, true, ["buy"]]) assert.strictEqual(T.handoff(kind, "SAMPLE-A", 5), null, "kind " + String(kind));
  // no link ever names the Live account, another page or a parameter beyond the three
  for (const link of [T.handoff("buy", "SAMPLE-A"), T.handoff("sell", "M&M", 3), T.size(ans("size_ok"), "x").handoff]) assert.ok(/^#portfolio\?account=practice&(buy|sell)=[A-Z0-9%._-]+(&shares=[1-9][0-9]*)?$/.test(link), link);
});
check("reading a hand-off: buy or sell with a stock code in the engine's pattern, and shares only as a whole positive number; anything else fills nothing", () => {
  assert.deepStrictEqual(T.readHandoff({buy: "SAMPLE-A"}), {side: "buy", symbol: "SAMPLE-A", shares: null});
  assert.deepStrictEqual(T.readHandoff({sell: "SAMPLE-A", account: "practice"}), {side: "sell", symbol: "SAMPLE-A", shares: null});
  assert.deepStrictEqual(T.readHandoff({buy: "M&M", shares: "40", account: "practice", view: "all"}), {side: "buy", symbol: "M&M", shares: 40}, "other parameters are left alone");
  assert.deepStrictEqual(T.readHandoff({sell: "A".repeat(20), shares: "999999999"}), {side: "sell", symbol: "A".repeat(20), shares: 999999999});
  assert.deepStrictEqual(T.readHandoff(Address.parse("#portfolio?account=practice&buy=SAMPLE-A&shares=3").params), {side: "buy", symbol: "SAMPLE-A", shares: 3});
  const nothing = JUNK.concat([{shares: "5"}, {account: "practice"}, {buy: "SAMPLE-A", sell: "SAMPLE-A"}, {buy: "SAMPLE-A", sell: "SAMPLE-B"}, {buy: "SAMPLE-A", sell: ""}, {buy: ""}, {buy: "sample-a"}, {buy: " SAMPLE-A"}, {buy: "SAMPLE-A "},
    {buy: "A B"}, {buy: "<b>"}, {buy: "A".repeat(21)}, {buy: "-A"}, {buy: "A/B"}, {buy: 5}, {buy: null}, {buy: ["SAMPLE-A"]}, {sell: "é"}, {Buy: "SAMPLE-A"}, {BUY: "SAMPLE-A"},
    {buy: "SAMPLE-A", shares: "0"}, {buy: "SAMPLE-A", shares: "-1"}, {buy: "SAMPLE-A", shares: "1.5"}, {buy: "SAMPLE-A", shares: "1e3"}, {buy: "SAMPLE-A", shares: " 5"}, {buy: "SAMPLE-A", shares: "5 "}, {buy: "SAMPLE-A", shares: "05"},
    {buy: "SAMPLE-A", shares: "+5"}, {buy: "SAMPLE-A", shares: ""}, {buy: "SAMPLE-A", shares: "five"}, {buy: "SAMPLE-A", shares: "1234567890"}, {buy: "SAMPLE-A", shares: 5}, {buy: "SAMPLE-A", shares: null}, {buy: "SAMPLE-A", shares: ["5"]},
    {buy: "SAMPLE-A", shares: "٥"}, Object.create({buy: "SAMPLE-A"})]);
  for (const p of nothing) assert.strictEqual(T.readHandoff(p), null, JSON.stringify(p));
  // what the address script hands over for hostile addresses is refused too
  for (const hash of ["#portfolio?buy=%3Cb%3E", "#portfolio?buy=SAMPLE-A&sell=SAMPLE-B", "#portfolio?buy=sample-a", "#portfolio?buy=SAMPLE-A&shares=0", "#portfolio?buy=SAMPLE-A&shares=2.5", "#portfolio?shares=5", "#portfolio?buy=SAMPLE-A%26shares%3D5",
    "#portfolio?buy=SAMPLE-A%20", "#portfolio?buy=", "#portfolio"]) assert.strictEqual(T.readHandoff(Address.parse(hash).params), null, hash);
});
check("the filled-form sentence says nothing is sent until the person presses the order button and confirms", () => {
  assert.strictEqual(T.filledNote({side: "buy", symbol: "SAMPLE-A", shares: null}), "Form filled for SAMPLE-A. Nothing is sent until you press Place paper buy and confirm.");
  assert.strictEqual(T.filledNote(T.readHandoff({sell: "M&M", shares: "5"})), "Form filled for M&M. Nothing is sent until you press Place paper sell and confirm.");
  for (const h of JUNK.concat([{side: "buy"}, {symbol: "SAMPLE-A"}, {side: "hold", symbol: "SAMPLE-A"}, {side: "buy", symbol: "<b>"}, T.readHandoff({buy: "bad code"})])) assert.strictEqual(T.filledNote(h), null, JSON.stringify(h));
  assert.deepStrictEqual([T.USE_IN_ORDER, T.PRACTICE_BUY, T.PRACTICE_SELL], ["Use in paper order", "Practice buy", "Practice sell"]);
});

// ==== what the two files are ===============================================================================================================
check("the tools model is in the hard form: one registration block, frozen, pure; it names no engine address and reaches nothing", () => {
  assert.ok(Object.isFrozen(T));
  const lines = T_SRC.split("\n"), begin = lines.findIndex((l) => l.trim() === "//#region registration"), end = lines.findIndex((l) => l.trim() === "//#endregion registration");
  assert.ok(begin > 0 && end > begin); assert.strictEqual(T_SRC.split("#region registration").length - 1, 1); assert.strictEqual(T_SRC.split("#endregion registration").length - 1, 1);
  const outside = lines.slice(0, begin).concat(lines.slice(end + 1)).join("\n"), code = strip(outside);
  for (const banned of [/\bwindow\b/, /\bdocument\b/, /\bIDEV\b/, /\brequire\s*\(/, /\bfetch\b/, /XMLHttpRequest/, /localStorage|sessionStorage|\bcookie\b/, /\bDate\b/, /\binnerHTML\b/, /\beval\b/, /\bFunction\b/, /setTimeout|setInterval/, /\blocation\b/, /\bhistory\b/,
    /Service\b/, /\bApi\b/, /`/, /Math\.(?:round|ceil|random|max|min|abs)/, /toFixed|parseFloat|parseInt/])
    assert.ok(!banned.test(outside), "tools-model.js holds " + banned);
  assert.ok(!/\/api\/|\/demo|\/replay/.test(T_SRC), "no engine address, in code or in a comment");
  assert.deepStrictEqual(Array.from(outside.matchAll(/\blink\("(\w+)"/g)).map((m) => m[1]), ["Format", "Address", "Markets"]);
  assert.strictEqual(T_SRC.split('publish("ToolsModel", Object.freeze({').length - 1, 1);
  // no arithmetic on a figure: no multiplication, division or subtraction anywhere, and the only rounding is the whole-number test of a share count
  const bare = code.replace(/\/\^.*?\$\//g, "").replace(/"(?:[^"\\]|\\.)*"/g, '""');
  assert.ok(!/[^=!<>]\s[*\/-]\s/.test(bare) && !/\+\+|--|\*=|\/=|-=|\+=/.test(bare), "an arithmetic operator in tools-model.js");
  assert.deepStrictEqual(bare.match(/Math\.\w+\([^)]*\)[^;&|]*/g), ["Math.floor(v) === v "]);
});
check("the research model's new part is pure too: no address, no arithmetic on the amount, and the only rounding is the whole-number test of the engine's number", () => {
  const code = strip(R_SRC);
  assert.ok(!/\/api\/|\/demo/.test(R_SRC), "no engine address, in code or in a comment");
  for (const banned of [/\bfetch\b/, /XMLHttpRequest/, /localStorage|sessionStorage/, /\.post\(/, /Service\b/, /\bApi\b/]) assert.ok(!banned.test(code), "research-model.js holds " + banned);
  assert.ok(!/amount\s*[*\/+-]\s*[\w(]|[\w)]\s*[*\/-]\s*c\.amount|suggested_notional_usd\s*[*\/+-]\s*[\w(]/.test(code), "arithmetic on the suggested amount");
  assert.ok(code.includes("notional: c.amount}") && code.includes("F.inr(c.amount)"), "the amount goes to the label through Format and to the body as it is");
  assert.strictEqual(code.split("Math.floor(v) === v").length - 1, 1);
  assert.deepStrictEqual(Object.keys(R).filter((k) => typeof R[k] === "function").sort(), ["dismissOutcome", "listChanged", "paperButton", "recommendations", "restoreOutcome", "runs", "sameRecommendation", "sharedNote", "track"]);
  assert.strictEqual(R.DISMISSED_NOTE, "Dismiss and restore stay on the current dashboard for now.", "the page's own line is untouched until the page draws the buttons (task 5)");
});

(async () => {
  for (const t of pending) { try { await withLimit(Promise.resolve().then(t.fn)); } catch (e) { failures.push(t.name + ": " + (e && e.message || e)); } }
  finished = true;
  console.log(JSON.stringify({n, failures}));
})();
