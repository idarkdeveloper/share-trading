// The AI research page's view model, part 1: the agent's recommendations with their own reasons, the track record of those calls, and the recent
// runs. Pure: it picks, counts, sorts and formats; it never adds, subtracts, multiplies or derives a figure. Every number shown is a field the engine
// supplied (suggested_notional_usd, mean_excess, hit_rate, expectancy_r, excess, usage.cost_usd) passed through Format, and every count is a count of
// rows. A missing value reads Not available, never 0. Engine text is kept as given; every render escapes it.
//   recommendations(raw {state, approvals}, lastVisit, now) -> {state, message?, cards, dismissed, dismissedNote, note?, freshness}
//   track(raw {scorecard}, now)                              -> {state, message?, headline, table, calls, notes}
//   runs(raw {state}, now)                                   -> {state, message?, rows}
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
  var FRESH_MS = 3 * 60 * 1000, MAX_DEALS = 8;
  var ACTION_ORDER = ["buy", "sell", "watch", "hold"];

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

  // Where the call came from: the investor the engine named, and every disclosed deal the page holds on the same share (inputs to research).
  function sourcesOf(r, ticker, deals) {
    var out = [], who = text(r.investor);
    if (who) out.push({kind: "prompt", text: "Prompted by " + who + "'s deal"});
    if (ticker && ticker !== "PORTFOLIO") {
      var mine = deals.filter(function (d) { return isObj(d) && typeof d.ticker === "string" && d.ticker.toUpperCase() === ticker; });
      mine.slice(0, MAX_DEALS).forEach(function (d) {
        out.push({kind: "deal", text: [text(d.investor) || NA, text(d.transaction) || NA, text(d.size) || NA, day(d.transaction_date) || "date not known"].join(" · ")});
      });
      if (mine.length > MAX_DEALS) out.push({kind: "more", text: "and " + (mine.length - MAX_DEALS) + " more disclosed deals on this share"});
    }
    return out;
  }

  function card(r, ctx) {
    var ticker = upper(r.ticker), ms = F.toMs(r.at);
    return {symbol: text(r.ticker) || undefined, call: upper(r.action) || undefined, reason: text(r.headline) || undefined,
      confidence: text(r.confidence) || undefined,   // the engine's word (low, medium, high); a number is never shown as a confidence
      filters: null,   // the buy filters run when the recommendation is sent and are not saved with it (engine fact 25)
      permission: ctx.permission, order: "No order linked",
      why: text(r.rationale) || null, made: F.ist(r.at, ctx.now), size: sizeLine(r),
      isNew: ctx.markMs !== null && ms !== null && ms > ctx.markMs, sources: sourcesOf(r, ticker, ctx.deals),
      lookup: ticker && ticker !== "PORTFOLIO" ? ticker : null, index: isNum(r.index) ? r.index : null};
  }

  function freshness(st, now) {
    var ms = F.toMs(st.now);
    if (ms === null) return {state: "unknown", asOf: null};
    if (isNum(now) && now - ms > FRESH_MS) return {state: "stale", asOf: st.now, why: "the engine's answer is more than 3 minutes old"};
    return {state: "fresh", asOf: st.now};
  }

  function recommendations(raw, lastVisit, now) {
    raw = isObj(raw) ? raw : {};
    var st = dataOf(raw.state);
    if (!st || !Array.isArray(st.recommendations)) return failed({cards: [], dismissed: [], dismissedNote: DISMISSED_NOTE});
    var lv = isObj(lastVisit) && typeof lastVisit.at === "string" ? lastVisit : null;
    var ctx = {permission: Perm.text(raw.state, raw.approvals), markMs: lv ? F.toMs(lv.at) : null, deals: Array.isArray(st.deals) ? st.deals : [], now: now};
    var open = [], gone = [];
    st.recommendations.forEach(function (r) {
      if (!isObj(r)) return;
      (r.dismissed === true ? gone : open).push(card(r, ctx));
    });
    var o = {cards: open, dismissed: gone, dismissedNote: DISMISSED_NOTE, freshness: freshness(st, now), permission: ctx.permission};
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
    if (text(row.error)) return {word: "Not evaluated", text: "Not evaluated: " + row.error, tone: "none"};
    return {word: "Incomplete", text: "Incomplete: too recent", tone: "warning"};
  }

  function callRow(row, horizons, now) {
    var v = verdict(row, horizons), ex = isObj(row.excess) ? row.excess : {};
    return {symbol: text(row.ticker) || NA, call: cap(row.action) || NA, made: F.ist(row.at, now), headline: text(row.headline) || NA, dismissed: row.dismissed === true,
      horizons: horizons.map(function (h) {
        var x = ex[String(h)];
        if (x === null) return {label: h + " days", text: "Pending", tone: "none"};   // the engine has no figure yet
        var s = F.signed(x, "pct");
        return {label: h + " days", text: s.text, tone: v.word === "Failed" ? "none" : s.tone};   // a failed call's figures are not drawn green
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
        rows.push({call: cap(a) || NA, after: /^\d+$/.test(h) ? h + " days" : h, n: F.number(s.n), mean: {text: m.text, tone: m.tone},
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
    if (text(summary.benchmark)) notes.push("Compared with: " + summary.benchmark + ".");
    if (isNum(summary.pending) && summary.pending > 0) notes.push(summary.pending + (summary.pending === 1 ? " call is" : " calls are") + " too recent to score.");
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

  function whatOf(r) {
    if (r.baseline) return "baseline: recorded as seen, not analysed";
    if (r.skipped) return "skipped";
    if (r.dry_run) return "dry run";
    var bits = [(isNum(r.recommendations) ? F.number(r.recommendations) : NA) + " recommendations", (isNum(r.orders) ? F.number(r.orders) : NA) + " orders", text(r.model) || "model not recorded"];
    if (r.refusal === true) bits.push("refused");
    if (r.fallback_used === true) bits.push("fallback used");
    if (r.stop === "step_limit") bits.push("hit step limit"); else if (r.stop === "max_tokens") bits.push("reply cut short");
    return bits.join(" · ");
  }

  function runRow(r, now) {
    var nt = r.new_trades, u = isObj(r.usage) ? r.usage : null;
    return {type: "run", key: typeof r.at === "string" ? r.at : "", when: F.ist(r.at, now),
      found: isNum(nt) ? (nt > 0 ? nt + (nt === 1 ? " new deal" : " new deals") : "nothing new") : "new deals: " + NA,
      what: whatOf(r), cost: u && isNum(u.cost_usd) ? "$" + u.cost_usd.toFixed(3) : ""};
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

  var api = {recommendations: recommendations, track: track, runs: runs, DISMISSED_NOTE: DISMISSED_NOTE, DEALS_NOTE: DEALS_NOTE};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ResearchModel = api; }
})();
