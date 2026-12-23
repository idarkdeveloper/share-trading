// The AI research page's view model, part 1: the agent's recommendations with their own reasons, the track record of those calls, and the recent
// runs. Pure: it picks, counts, sorts and formats; it never adds, subtracts, multiplies or derives a figure. Every number shown is a field the engine
// supplied (suggested_notional_usd, mean_excess, hit_rate, expectancy_r, excess, usage.cost_usd) passed through Format, and every count is a count of
// rows. A missing value reads Not available, never 0. Engine text is kept as given; every render escapes it.
//   recommendations(raw {state, approvals}, lastVisit, now) -> {state, message?, cards, dismissed, dismissedNote, note?, readLine, agentLine}
//   track(raw {scorecard}, now)                              -> {state, message?, headline, table, calls, notes}
//   runs(raw {state}, now)                                   -> {state, message?, rows}
// Stage 9b, part 2 (dismiss and restore, the paper button on a card): still pure, and it names no address.
//   every card and every dismissed row carries `send`, what a dismiss or a restore needs: {index, ticker, at, dismissed}, the engine's own number for the recommendation and its
//                                      identity (the stock code and the time it was made, both as the engine wrote them); null when any of them is missing, so nothing can be sent for it
//   sameRecommendation(card, fresh)  -> true only when the freshly read state holds, at that number, the same stock made at the same time, dismissed or not as the card says.
//                                      The number is only a place in a list the engine cuts and rewrites, so the page asks this right before it sends, and sends only on true.
//   listChanged() / dismissOutcome(answer, failure) / restoreOutcome(answer, failure) -> {kind, tone, text, refresh}: the words after a send, or in place of one
//   sharedNote(account)              -> the sentence that a dismiss hides it on both sides, while the Practice account is shown, else null (the list is one file for both)
//   RESTORE_NOTE, LIST_UNREAD, SEND_BUSY, PAPER_STOPPED, PAPER_NOTE: the page's own sentences around the buttons (the Dismissed list once Restore is on it; a read that
//                                      failed before a send, so nothing was sent; a request still out; a paper order while trading is stopped; what a paper order is)
//   paperButton(card, practice)      -> null, or {label: "Paper buy ₹25,000", body: {symbol, side, notional}} for a buy or sell call with a suggested amount that is not dismissed, and
//                                      only when `practice` (a Loader result of the practice state, never the Live one) says the account is a paper account. The amount is the engine's own field.
// raw holds one Loader result per route ({ok, data} or {ok: false, status, message}). `now` is the page's clock in ms (the same one Format.ist is given).
// Units (engine facts 24 and 28): suggested_notional_usd is in the account currency (rupees in India) despite its name; excess, returns, mean_excess and
// hit_rate are fractions, so Format.signed(x, "pct") and Format.pct(x) only display them as percentages.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;
  var Perm = isNode ? require("./permission.js") : window.IDEV.Permission;

  var NA = F.NA, ERROR_TEXT = "Could not load this. Try again.";
  var DISMISSED_NOTE = "Dismiss and restore stay on the current dashboard for now.";
  var DEALS_NOTE = "Inputs to research, not recommendations.";
  var MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var MAX_DEALS = 8, LONG_WHY = 600;
  // the engine's own text for a call with no trading day after it yet (scorecard.py score_recommendations); a shape test reads it from the engine
  var TOO_RECENT_ERROR = "no trading day after the recommendation yet";
  var ACTION_ORDER = ["buy", "sell", "watch", "hold"];
  // stage 9b, part 2: the sentences of a dismiss and a restore, and the engine's own pattern for a stock code
  var SHARED_NOTE = "Hides it in Live and Practice.";
  var LIST_CHANGED = "The list changed. It has been read again.";
  var NOT_CHANGED = "Not changed: the list had moved.";
  var LIST_NOT_KNOWN = "Not known: the list is being read again.";
  var DISMISSED_DONE = "Dismissed.", RESTORED = "Restored.";
  // what the page says around its own buttons (tasks 5 and 6): the note of the Dismissed list once Restore is on it, a read that failed before a send, a request that is
  // still out, and why a paper order is off while trading is stopped
  var RESTORE_NOTE = "Hidden from the list in Live and Practice. Restore brings one back.";
  var LIST_UNREAD = "Nothing was sent: the list could not be read just now.";
  var SEND_BUSY = "A request is out. Wait for its answer.";
  var PAPER_STOPPED = "Trading is stopped, so the engine refuses a paper order until the stop is released.";
  var PAPER_NOTE = "A paper order uses practice money only, and asks you to confirm first.";
  var SYMBOL = /^[A-Z0-9][A-Z0-9&._\-]{0,19}$/;
  var STAND_IN = /^The engine answered with an error \(\d{3}\)\.$/;   // the client's own sentence for an answer with no words: it says nothing about what the engine did

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : null; }
  function dataOf(r) { return isObj(r) && r.ok === true && isObj(r.data) ? r.data : null; }
  function cap(s) { var t = text(s); return t ? t.charAt(0).toUpperCase() + t.slice(1).toLowerCase() : null; }
  function upper(s) { var t = text(s); return t ? t.toUpperCase() : null; }
  function failed(extra) { var o = {state: "error", message: ERROR_TEXT}; for (var k in extra) o[k] = extra[k]; return o; }

  // "2026-12-12" -> "12 Dec 2026" for a real calendar day, else null (a deal's dates are days with no time).
  function day(v) {
    var m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3], c = new Date(Date.UTC(y, mo - 1, d));
    if (c.getUTCFullYear() !== y || c.getUTCMonth() !== mo - 1 || c.getUTCDate() !== d) return null;
    return d + " " + MONTH[mo - 1] + " " + y;
  }

  // ---- recommendations ---------------------------------------------------------------------------------------------------------
  function sizeLine(r) {
    var n = r.suggested_notional_usd;
    if (n === 0) return null;   // nothing suggested (a watch or hold note): left out
    if (!isNum(n)) return "Suggested size " + NA;
    if (r.currency === "INR") return "Suggested size " + F.inr(n);
    return "Suggested size " + F.number(n) + " " + (text(r.currency) || "(currency not known)");
  }

  // The India calendar day ("2026-12-15") of a time we can trust, else null. India keeps one offset all year, so this is a plain shift.
  function istKey(ms) { return ms === null ? null : new Date(ms + 19800000).toISOString().slice(0, 10); }
  // A deal's own date, "YYYY-MM-DD": transaction_date, else report_date when that is missing; a date that is not a real day is null.
  function dealKey(d) {
    var v = text(d.transaction_date) ? d.transaction_date : d.report_date;
    return day(v) ? v : null;
  }
  function dealLine(d, key) {
    return [text(d.investor) || NA, text(d.transaction) || NA, text(d.size) || NA, key ? day(key) : "date not known"].join(" \u00b7 ");
  }
  function capped(list, what) {
    var out = list.slice(0, MAX_DEALS);
    if (list.length > MAX_DEALS) out.push({kind: "more", text: "and " + (list.length - MAX_DEALS) + " more " + what});
    return out;
  }

  // Where the call came from. Sources are the investor the engine named and the disclosed deals on the same share made on or before the India day of the
  // call (a deal made later cannot have prompted it); later deals and deals with no readable date are listed apart. All of them are inputs to research.
  function sourcesOf(r, ticker, deals, callKey) {
    var before = [], later = [], undated = [], who = text(r.investor);
    if (who) before.push({kind: "prompt", text: "Prompted by " + who + "'s deal"});
    var drawn = [];
    if (ticker && ticker !== "PORTFOLIO") {
      deals.forEach(function (d) {
        if (!isObj(d) || typeof d.ticker !== "string" || d.ticker.toUpperCase() !== ticker) return;
        var key = dealKey(d), line = {kind: "deal", text: dealLine(d, key)};
        if (key === null || callKey === null) undated.push(line); else if (key <= callKey) drawn.push(line); else later.push(line);
      });
    }
    return {sources: before.concat(capped(drawn, "disclosed deals on this share")), later: capped(later, "later disclosed deals on this share"), undated: capped(undated, "deals with no readable date")};
  }

  function whole(v) { return isNum(v) && v >= 0 && Math.floor(v) === v && v <= 9007199254740991; }
  function plainText(v) { return typeof v === "string" && v !== ""; }
  // What a dismiss or a restore of this recommendation needs, or null: the engine's number for it, and the stock code and the time made exactly as the engine wrote them.
  function sendOf(r) {
    return whole(r.index) && plainText(r.ticker) && plainText(r.at) ? {index: r.index, ticker: r.ticker, at: r.at, dismissed: r.dismissed === true} : null;
  }

  function orderable(action, ticker) { return (action === "buy" || action === "sell") && !!ticker && ticker !== "PORTFOLIO"; }

  function card(r, ctx) {
    var ticker = upper(r.ticker), ms = F.toMs(r.at), action = typeof r.action === "string" ? r.action.toLowerCase() : "";
    var src = sourcesOf(r, ticker, ctx.deals, istKey(ms)), can = orderable(action, ticker), why = text(r.rationale);
    return {symbol: text(r.ticker) || undefined, call: upper(r.action) || undefined, reason: text(r.headline) || undefined,
      confidence: text(r.confidence) || undefined,   // the engine's word (low, medium, high); a number is never shown as a confidence
      // the buy filters run when the recommendation is sent and are not saved with it (engine fact 25); only a buy has them at all
      filters: {note: action === "buy" ? "Not recorded with the call" : "Not a buy"},
      permission: Perm.text(ctx.rawState, ctx.rawApprovals, {action: action, ticker: ticker}),   // an offer exists only for a buy or sell of one stock (live_offers.make_offer)
      order: can ? "Not linked by the engine: see Deals and orders" : "No order: not a buy or sell",
      why: why || null, whyLong: !!why && Array.from(why).length > LONG_WHY, made: F.ist(r.at, ctx.now), size: sizeLine(r),
      isNew: ctx.markMs !== null && ms !== null && ms > ctx.markMs, sources: src.sources, laterDeals: src.later, undatedDeals: src.undated,
      note: ticker === "PORTFOLIO",
      lookup: ticker && ticker !== "PORTFOLIO" ? ticker : null, index: isNum(r.index) ? r.index : null,
      send: sendOf(r), gone: r.dismissed === true, amount: isNum(r.suggested_notional_usd) && r.suggested_notional_usd > 0 ? r.suggested_notional_usd : null};
  }

  // ---- dismiss and restore (stage 9b, part 2) ------------------------------------------------------------------------------------------
  // `fresh` is the state as it was read just now: a Loader result ({ok: true, data}) or the engine's answer itself.
  function freshList(fresh) {
    var d = dataOf(fresh) || (isObj(fresh) && fresh.ok === undefined ? fresh : null);
    return d && Array.isArray(d.recommendations) ? d.recommendations : null;
  }
  function sameRecommendation(c, fresh) {
    var s = isObj(c) && isObj(c.send) ? c.send : null, list = freshList(fresh);
    if (!s || !list || !whole(s.index) || !plainText(s.ticker) || !plainText(s.at) || typeof s.dismissed !== "boolean") return false;
    var hits = list.filter(function (r) { return isObj(r) && r.index === s.index; });
    if (hits.length !== 1) return false;   // none, or the same number twice: not known to be the same one
    return hits[0].ticker === s.ticker && hits[0].at === s.at && (hits[0].dismissed === true) === s.dismissed;
  }
  function listNotKnown() { return {kind: "unknown", tone: "warning", text: LIST_NOT_KNOWN, refresh: true}; }
  // The page read the list again before sending and it no longer held this recommendation at that number: nothing was sent, and the fresh list is what is shown.
  function listChanged() { return {kind: "changed", tone: "warning", text: LIST_CHANGED, refresh: false}; }
  // Nothing was sent: said so. The engine answered ok: done. It answered not ok: the list had moved. It refused in words (a 4xx): its words, unchanged. Anything else (no answer,
  // an answer that could not be read, a server error) may have gone through: Not known. Every case but the first reads the list again, and none ever suggests sending again.
  function sendOutcome(done, answer, error) {
    try {
      if (error !== null && error !== undefined) {
        var e = isObj(error) ? error : {}, msg = text(e.message), s = e.status;
        if (e.notSent === true) return {kind: "notSent", tone: "warning", text: "Nothing was sent." + (msg === null ? "" : " " + msg), refresh: false};
        if (!isNum(s) || s < 400 || s > 499 || s === 408 || msg === null || STAND_IN.test(msg)) return listNotKnown();
        return {kind: "refused", tone: "loss", text: msg, refresh: true};
      }
      if (isObj(answer) && answer.ok === true) return done;
      if (isObj(answer) && answer.ok === false) return {kind: "notChanged", tone: "warning", text: NOT_CHANGED, refresh: true};
      return listNotKnown();
    } catch (x) { return listNotKnown(); }
  }
  function dismissOutcome(answer, error) { return sendOutcome({kind: "dismissed", tone: "info", text: DISMISSED_DONE, refresh: true}, answer, error); }
  function restoreOutcome(answer, error) { return sendOutcome({kind: "restored", tone: "info", text: RESTORED, refresh: true}, answer, error); }
  function sharedNote(account) { return account === "practice" ? SHARED_NOTE : null; }

  // The paper button of a card: offered only for a buy or sell call of one stock with a suggested amount, not dismissed, and only when the practice state says its account
  // is a paper account (the engine marks the account as paper and names its local paper broker: the test the practice portfolio uses for Close). The body is the practice
  // order itself, with the engine's own amount; the practice service is the only thing that may send it.
  function paperButton(c, practice) {
    var st = dataOf(practice);
    if (!isObj(c) || !st || st.page !== "demo") return null;   // the practice side's own state says so; the Live state is never read for this
    var acct = isObj(st.account) ? st.account : null, set = isObj(st.settings) ? st.settings : {};
    if (!acct || acct.paper !== true || typeof set.broker !== "string" || set.broker.indexOf("local-paper") !== 0) return null;
    var side = c.call === "BUY" ? "buy" : c.call === "SELL" ? "sell" : null, sym = typeof c.lookup === "string" && SYMBOL.test(c.lookup) ? c.lookup : null;
    if (side === null || sym === null || c.gone !== false || !isNum(c.amount) || !(c.amount > 0)) return null;
    var money = acct.currency === "INR" ? F.inr(c.amount) : F.number(c.amount) + " " + (text(acct.currency) || "(currency not known)");
    return {label: "Paper " + side + " " + money, body: {symbol: sym, side: side, notional: c.amount}};
  }

  // "Read at ..." is the engine's own time for the answer (the server's read time); the newest run record says when the agent last looked. No threshold is invented.
  function agentLine(st, now) {
    if (!Array.isArray(st.runs)) return "Last agent run: time not known";
    var recs = st.runs.filter(isObj);
    if (!recs.length) return "Last agent run: none recorded";
    var best = null;
    recs.forEach(function (r) { var ms = F.toMs(r.at); if (ms !== null && (best === null || ms > best.ms)) best = {ms: ms, at: r.at}; });
    return best ? "Last agent run " + F.ist(best.at, now) : "Last agent run: time not known";
  }

  function recommendations(raw, lastVisit, now) {
    raw = isObj(raw) ? raw : {};
    var st = dataOf(raw.state);
    if (!st || !Array.isArray(st.recommendations)) return failed({cards: [], dismissed: [], dismissedNote: DISMISSED_NOTE});
    var lv = isObj(lastVisit) && typeof lastVisit.at === "string" ? lastVisit : null;
    var ctx = {rawState: raw.state, rawApprovals: raw.approvals, markMs: lv ? F.toMs(lv.at) : null, deals: Array.isArray(st.deals) ? st.deals : [], now: now};
    var open = [], gone = [];
    st.recommendations.forEach(function (r) {
      if (!isObj(r)) return;
      (r.dismissed === true ? gone : open).push(card(r, ctx));
    });
    var o = {cards: open, dismissed: gone, dismissedNote: DISMISSED_NOTE, readLine: F.isTime(st.now) ? "Read at " + F.ist(st.now, now) : "Read at: time not known", agentLine: agentLine(st, now)};
    if (!open.length && !gone.length) { o.state = "empty"; o.message = "No recommendations yet."; return o; }
    o.state = "ready";
    if (!open.length) o.note = "No open recommendations.";
    return o;
  }

  // ---- the track record --------------------------------------------------------------------------------------------------------
  function horizonsOf(summary) {
    var h = isObj(summary) && Array.isArray(summary.horizons) ? summary.horizons.filter(function (x) { return isNum(x) && x > 0 && Math.floor(x) === x; }) : [];
    return h.length ? h.slice().sort(function (a, b) { return a - b; }) : [5, 20, 60];
  }

  function expectancy(v) {
    if (!isNum(v)) return NA;
    var t = Math.abs(v).toFixed(2) + "R";
    return v > 0 && t !== "0.00R" ? "+" + t : v < 0 && t !== "0.00R" ? "−" + t : t;
  }

  // The verdict is the spec's research words, judged at the longest horizon that has a true or false. Whether the call was right is the engine's own
  // `correct` (a buy counts as right only above its round-trip cost), never the sign of a return. Failed is never green.
  function verdict(row, horizons) {
    var action = String(row.action || "").toLowerCase(), correct = isObj(row.correct) ? row.correct : {};
    for (var i = horizons.length - 1; i >= 0; i--) {
      var c = correct[String(horizons[i])];
      if (c === true) return {word: "Passed", text: "Passed: right at " + horizons[i] + " days", tone: "profit"};
      if (c === false) return {word: "Failed", text: "Failed: wrong at " + horizons[i] + " days", tone: "loss"};
    }
    if (action === "watch" || action === "hold") return {word: "Not evaluated", text: "Not evaluated: watch or hold", tone: "none"};
    if (text(row.error)) {
      if (row.error === TOO_RECENT_ERROR) return {word: "Incomplete", text: "Incomplete: too recent", tone: "warning"};   // the engine's own words for "no trading day yet"
      return {word: "Not evaluated", text: "Not evaluated: price history could not be read", tone: "none", detail: row.error};   // the raw engine text goes in a second, escaped line
    }
    return {word: "Incomplete", text: "Incomplete: too recent", tone: "warning"};
  }

  function callRow(row, horizons, now) {
    var v = verdict(row, horizons), ex = isObj(row.excess) ? row.excess : {};
    return {symbol: text(row.ticker) || NA, call: cap(row.action) || NA, made: F.ist(row.at, now), headline: text(row.headline) || NA, dismissed: row.dismissed === true,
      horizons: horizons.map(function (h) {
        var x = ex[String(h)];
        if (x === null) return {label: h + " days", text: "Pending", tone: "none"};   // the engine has no figure yet
        var s = F.signed(x, "pct"), c = isObj(row.correct) ? row.correct[String(h)] : undefined;
        // the arrow and sign show the direction; the colour says whether the call was right (the engine's own `correct`), so a buy that beat its index
        // but not its cost is red, and a sell that fell is green
        return {label: h + " days", text: s.text, tone: s.text === NA ? "none" : c === true ? "profit" : c === false ? "loss" : "none"};
      }), verdict: v, index: isNum(row.index) ? row.index : null};
  }

  function tableRows(byAction) {
    var rows = [];
    if (!isObj(byAction)) return rows;
    var names = Object.keys(byAction).sort(function (a, b) {
      var i = ACTION_ORDER.indexOf(a), j = ACTION_ORDER.indexOf(b);
      return (i < 0 ? 99 : i) - (j < 0 ? 99 : j);
    });
    names.forEach(function (a) {
      var per = byAction[a];
      if (!isObj(per)) return;
      Object.keys(per).filter(function (h) { return isObj(per[h]); }).sort(function (x, y) { return (+x || 0) - (+y || 0); }).forEach(function (h) {
        var s = per[h], m = F.signed(s.mean_excess, "pct");
        rows.push({call: cap(a) || NA, after: /^\d+$/.test(h) ? h + " days" : h, n: F.number(s.n), mean: {text: m.text, tone: "none"},
          right: isNum(s.hit_rate) ? F.pct(s.hit_rate) : "Not scored", expectancy: expectancy(s.expectancy_r)});
      });
    });
    return rows;
  }

  function track(raw, now) {
    var d = dataOf(isObj(raw) ? raw.scorecard : null);
    if (!d || !isObj(d.summary) || !Array.isArray(d.rows)) return failed({headline: "", table: [], calls: [], notes: []});
    var rows = d.rows.filter(isObj), summary = d.summary, horizons = horizonsOf(summary);
    if (!rows.length) return {state: "empty", message: "No recommendations to score yet.", headline: "", table: [], calls: [], notes: []};
    var scored = 0, right = 0;
    rows.forEach(function (r) {
      var c = isObj(r.correct) ? r.correct["20"] : undefined;
      if (c === true) { scored++; right++; } else if (c === false) scored++;
    });
    var total = isNum(summary.recommendations) ? summary.recommendations : rows.length;
    var headline = scored ? right + " of " + scored + " scored calls right at 20 days · " + total + " calls in all" : "No scored calls at 20 days yet · " + total + " calls in all";
    var notes = [];
    if (text(summary.benchmark)) notes.push("Compared with: " + summary.benchmark + (/\s/.test(summary.benchmark) ? "" : " index") + ".");
    if (isNum(summary.pending) && summary.pending > 0) notes.push(summary.pending + (summary.pending === 1 ? " call has" : " calls have") + " no figures yet (too recent, or no price history).");
    if (isNum(summary.assumed_membership) && summary.assumed_membership > 0) notes.push(summary.assumed_membership + (summary.assumed_membership === 1 ? " call was" : " calls were") + " scored against an index whose membership was assumed (before recorded history).");
    if (isNum(summary.unknown_membership) && summary.unknown_membership > 0) notes.push(summary.unknown_membership + (summary.unknown_membership === 1 ? " call was" : " calls were") + " scored against the main index fund because the index it belonged to was not known.");
    (Array.isArray(summary.membership_warnings) ? summary.membership_warnings : []).forEach(function (w) { if (text(w)) notes.push(w); });
    var table = tableRows(summary.by_action);
    var calls = rows.map(function (r, i) { return {c: callRow(r, horizons, now), i: i}; }).sort(function (a, b) {
      var x = a.c.index, y = b.c.index;
      if (x === null || y === null) return x === y ? a.i - b.i : x === null ? 1 : -1;
      return y - x || a.i - b.i;   // newest first (the engine numbers them oldest first)
    }).map(function (x) { return x.c; });
    return {state: "ready", headline: headline, table: table, tableNote: table.length ? "" : "Nothing is old enough to score yet.", calls: calls, notes: notes};
  }

  // ---- recent runs -------------------------------------------------------------------------------------------------------------
  // A quiet run: the watch service looked, found nothing new and did not call Claude (the rule of ui/common.js isQuietRun).
  function quiet(r) {
    return r.skipped === true && !r.baseline && !r.dry_run && !r.new_trades && !r.recommendations && !r.orders && !r.refusal && !r.fallback_used && !r.stop && !r.error && !r.usage;
  }

  function count(n, one) { return isNum(n) ? F.number(n) + " " + one + (n === 1 ? "" : "s") : NA + " " + one + "s"; }

  // The engine rounds usage.cost_usd to 4 decimals; null means it did not know the model's price (agent.Usage.add), so no cost is guessed.
  function costOf(u) {
    if (!isObj(u)) return "";
    if (!isNum(u.cost_usd)) return "cost not known";
    return u.cost_usd > 0 && u.cost_usd < 0.0001 ? "<$0.0001" : "$" + u.cost_usd.toFixed(4);
  }

  function whatOf(r) {
    if (r.baseline) return "baseline: recorded as seen, not analysed";
    if (r.skipped) return "skipped";
    if (r.dry_run) return "dry run";
    var bits = [count(r.recommendations, "recommendation"), count(r.orders, "order"), text(r.model) || "model not recorded"];
    if (r.refusal === true) bits.push("refused");
    if (r.fallback_used === true) bits.push("fallback used");
    if (r.stop === "step_limit") bits.push("hit step limit"); else if (r.stop === "max_tokens") bits.push("reply cut short");
    return bits.join(" · ");
  }

  function runRow(r, now) {
    var nt = r.new_trades, u = r.usage;
    return {type: "run", key: typeof r.at === "string" ? r.at : "", when: F.ist(r.at, now),
      found: isNum(nt) ? (nt > 0 ? nt + (nt === 1 ? " new deal" : " new deals") : "nothing new") : "new deals: " + NA,
      what: whatOf(r), cost: costOf(u)};
  }

  function runs(raw, now) {
    var d = dataOf(isObj(raw) ? raw.state : null);
    if (!d || !Array.isArray(d.runs)) return failed({rows: []});
    var list = d.runs.filter(isObj).map(function (r, i) { return {r: r, i: i, ms: F.toMs(r.at)}; }).sort(function (a, b) {
      if (a.ms === null || b.ms === null) return a.ms === b.ms ? a.i - b.i : a.ms === null ? 1 : -1;
      return b.ms - a.ms || a.i - b.i;   // newest first
    });
    if (!list.length) return {state: "empty", message: "No runs yet.", rows: []};
    var rows = [], cur = null;
    list.forEach(function (x) {
      var row = runRow(x.r, now);
      if (quiet(x.r)) {
        if (!cur) { cur = {type: "group", key: row.key, count: 0, from: row.when, to: row.when, runs: []}; rows.push(cur); }
        cur.runs.push(row); cur.count++; cur.from = row.when;   // the list is newest first, so each next quiet run is older
      } else { cur = null; rows.push(row); }
    });
    return {state: "ready", rows: rows.map(function (x) { return x.type === "group" && x.count === 1 ? x.runs[0] : x; })};
  }

  var api = {TOO_RECENT_ERROR: TOO_RECENT_ERROR, recommendations: recommendations, track: track, runs: runs, DISMISSED_NOTE: DISMISSED_NOTE, DEALS_NOTE: DEALS_NOTE,
    RESTORE_NOTE: RESTORE_NOTE, LIST_UNREAD: LIST_UNREAD, SEND_BUSY: SEND_BUSY, PAPER_STOPPED: PAPER_STOPPED, PAPER_NOTE: PAPER_NOTE,
    SHARED_NOTE: SHARED_NOTE, LIST_CHANGED: LIST_CHANGED, NOT_CHANGED: NOT_CHANGED, LIST_NOT_KNOWN: LIST_NOT_KNOWN, RESTORED: RESTORED, DISMISSED_DONE: DISMISSED_DONE,
    sameRecommendation: sameRecommendation, listChanged: listChanged, dismissOutcome: dismissOutcome, restoreOutcome: restoreOutcome, sharedNote: sharedNote, paperButton: paperButton};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ResearchModel = api; }
})();
