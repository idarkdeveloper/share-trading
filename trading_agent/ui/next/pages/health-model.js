// The System health page's view model (stage 9, part B). Pure: it picks, orders and words what the engine already says; it never works out a status, a count or a total the
// engine supplies, and it never recounts. A status word is looked up in a fixed table of label and tone; a word the table does not know is shown as "Unknown" with the engine's
// own word kept (the page escapes it), in the warning tone, and never as fine. A missing or damaged field reads Not available. Engine text (source names, errors, delays, the stop
// sentence, step details, notes) is kept exactly as given: every render escapes it, and this file builds no markup of its own. No DOM, no clock of its own (a time is shown with the
// `now` it is given, in IST), no storage, no network.
//   STATUS                          the fixed table: failing, unreadable, unknown, late, ok, off -> {label, tone}
//   statusOf(word)                  {word, label, tone, known, display}
//   summary(health, freshness)      {state: clear | needs | unavailable, needsYou: "Needs you: <the engine's needs_you>", tone, lines}  (a third argument is ignored)
//   banners(state, approvals, health)   a list of {kind, tone, text}: the stop, the day brake, damaged money files, the engine's cancelled-raise notes
//   sources(health, now)            {available, groups}: each group {status, title, tone, count, rows}, each row {id, name, status, word, known, tone, display, lines}, in the engine's order
//   watch(health, freshness, now)   {title, status, word, tone, needsYou, lines}
//   canary(integration, health, now)    {line, lineTone, counts, steps, block, status, word, tone, lines, ranAt, running, off, unreadable}
//   groww(health, now)              the login meter, level, token lines, cool-down, last requests, notes
//   note(health) / asOf(health, now)    the engine's own note, and "As of <time>"
// `now` is the page's clock in milliseconds (or null for the full date and time).
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var F = link("Format", "../components/format.js");

  var NA = F.NA;
  var RELEASE = "Only python -m trading_agent kill-switch --release, run on the server, undoes this.";
  var STOPPED = "Trading is stopped.";
  var TOKEN_CANNOT = "This page cannot tell whether Groww still accepts it; it never logs in to Groww.";

  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function isCount(v) { return isNum(v) && v >= 0 && Math.floor(v) === v; }
  function text(v) { return typeof v === "string" && F.shown(v) !== NA ? v : null; }
  function freeze(o) { return Object.freeze(o); }
  function clock(now) { return isNum(now) ? now : null; }
  // a time the engine wrote, in IST, by the page's own clock; null when it is not a time with a zone
  function when(iso, now) { return F.isTime(iso) ? F.ist(iso, clock(now)) : null; }
  function seen(label, iso, age, now) {
    var t = when(iso, now);
    return t === null ? null : label + " " + t + (text(age) ? " (" + age + ")" : "");
  }

  // ---- statuses ----------------------------------------------------------------------------------------------------------------------
  function st(label, tone) { return freeze({label: label, tone: tone}); }
  var STATUS = freeze({failing: st("Failing", "loss"), unreadable: st("File unreadable", "loss"), unknown: st("Unknown", "warning"), late: st("Late", "warning"), ok: st("OK", "profit"), off: st("Not configured", "none")});
  function statusOf(word) {
    if (typeof word === "string" && has(STATUS, word)) return freeze({word: word, label: STATUS[word].label, tone: STATUS[word].tone, known: true, display: STATUS[word].label});
    var w = typeof word === "string" && word !== "" ? word : null;
    return freeze({word: w, label: "Unknown", tone: "warning", known: false, display: w === null ? "Unknown" : "Unknown (" + w + ")"});
  }

  // ---- the summary -------------------------------------------------------------------------------------------------------------------
  function summary(health, freshness) {
    var h = isObj(health) ? health : {}, c = isObj(h.counts) ? h.counts : null;
    var needs = isCount(h.needs_you) ? h.needs_you : null;
    var state = needs === null ? "unavailable" : needs > 0 ? "needs" : "clear";
    var tone = "none";
    if (needs === 0) tone = "profit";
    else if (needs !== null) tone = c !== null && ((isNum(c.failing) && c.failing > 0) || (isNum(c.unreadable) && c.unreadable > 0)) ? "loss" : "warning";
    var lines = [];
    if (c !== null) Object.keys(c).forEach(function (k) {
      if (isCount(c[k]) && c[k] > 0) lines.push((has(STATUS, k) ? STATUS[k].label : k) + ": " + F.number(c[k]));
    });
    if (isObj(freshness) && typeof freshness.market_open === "boolean") lines.push(freshness.market_open ? "NSE is open." : "NSE is closed.");
    return freeze({state: state, needsYou: "Needs you: " + (needs === null ? NA : F.number(needs)), tone: tone, lines: lines});
  }

  // ---- banners -----------------------------------------------------------------------------------------------------------------------
  function banners(state, approvals, health) {
    var out = [], s = isObj(state) ? state : {}, h = isObj(health) ? health : {};
    var halt = isObj(s.halt) ? s.halt : isObj(h.halt) ? h.halt : null;
    if (halt !== null) {
      var said = text(halt.text) || STOPPED;
      out.push({kind: "halt", tone: "loss", text: said + (/[.!?]$/.test(said) ? " " : ". ") + RELEASE});   // the engine's sentence has no full stop at its end
    }
    var brake = isObj(s.day_brake) ? s.day_brake : null;
    if (brake !== null && brake.unknown === true) out.push({kind: "day_brake", tone: "warning", text: "The day brake cannot be measured today, so it counts as on: there are no new buys until it can be measured."});
    else if (brake !== null) out.push({kind: "day_brake", tone: "warning", text: "The day brake is on: " + (isNum(brake.fall_pct) ? "the live account fell " + F.number(brake.fall_pct) + "% from the previous close, so there are" : "there are") + " no new buys until the next session."});
    var a = isObj(approvals) ? approvals : {};
    if (text(a.approvals_error)) out.push({kind: "approvals_error", tone: "loss", text: a.approvals_error});
    if (text(a.buys_off)) out.push({kind: "buys_off", tone: "loss", text: a.buys_off});
    var b = isObj(a.budget) ? a.budget : {};
    if (text(b.raise_cancelled_note)) out.push({kind: "note", tone: "warning", text: b.raise_cancelled_note});
    if (text(b.max_order_raise_cancelled_note)) out.push({kind: "note", tone: "warning", text: b.max_order_raise_cancelled_note});
    return out;
  }

  // ---- sources -----------------------------------------------------------------------------------------------------------------------
  function rowOf(health, id) {
    var list = isObj(health) && Array.isArray(health.sources) ? health.sources : [];
    for (var i = 0; i < list.length; i++) if (isObj(list[i]) && list[i].id === id) return list[i];
    return null;
  }
  function rowLines(r, now) {
    var off = r.status === "off", out = [];
    if (text(r.delay)) out.push(r.delay);
    if (text(r.error)) out.push("Last error: " + r.error);
    if (text(r.backoff)) out.push("Back-off: " + r.backoff);
    if (!off) out.push(seen("Last success", r.last_success, r.age, now) || "Last success: " + NA);
    if (isNum(r.rows)) out.push("Rows: " + F.number(r.rows));
    if (text(r.detail)) out.push(r.detail);
    if (text(r.schedule)) out.push("Schedule: " + r.schedule);
    if (Array.isArray(r.feeds) && r.feeds.some(function (x) { return text(x) !== null; })) out.push("Feeds: " + r.feeds.filter(function (x) { return text(x) !== null; }).join(", "));
    return out;
  }
  function sources(health, now) {
    var list = isObj(health) && Array.isArray(health.sources) ? health.sources : null;
    if (list === null) return freeze({available: false, groups: []});
    var groups = [], by = {};
    list.forEach(function (r) {
      if (!isObj(r)) return;
      var s = statusOf(r.status), key = s.word === null ? "" : s.word;
      if (!has(by, key)) { by[key] = {status: s.word, title: s.display, tone: s.tone, count: 0, rows: []}; groups.push(by[key]); }
      by[key].rows.push({id: text(r.id), name: text(r.name) || text(r.id) || NA, status: s.label, word: s.word, known: s.known, tone: s.tone, display: s.display, lines: rowLines(r, now)});
      by[key].count = by[key].rows.length;
    });
    return freeze({available: true, groups: groups});
  }

  // ---- the watch service ---------------------------------------------------------------------------------------------------------------
  function watch(health, freshness, now) {
    var ws = isObj(freshness) && isObj(freshness.watch_status) && typeof freshness.watch_status.status === "string" ? freshness.watch_status : null;
    var row = rowOf(health, "watch"), lines = [], word = null, needs = null;
    if (ws !== null) {
      word = ws.status;
      needs = typeof ws.needs_you === "boolean" ? ws.needs_you : null;
      if (text(ws.text)) lines.push(ws.text);
      var s1 = seen("Last seen", ws.last_seen, ws.age, now);
      if (s1 !== null) lines.push(s1);
      if (row !== null && text(row.detail) && row.detail !== ws.text) lines.push(row.detail);
      if (row !== null && text(row.error) && word !== "unreadable") lines.push("Last error: " + row.error);
    } else if (row !== null && typeof row.status === "string") {
      word = row.status;
      if (text(row.delay)) lines.push(row.delay);
      if (text(row.error)) lines.push(word === "unreadable" ? row.error + "." : "Last error: " + row.error);
      if (text(row.detail)) lines.push(row.detail);
      var s2 = seen("Last seen", row.last_success, row.age, now);
      if (s2 !== null) lines.push(s2);
    }
    if (word === null) return freeze({title: "Watch service", status: NA, word: null, tone: "none", needsYou: null, lines: [NA]});
    var s = statusOf(word);
    return freeze({title: "Watch service", status: s.label, word: s.word, tone: s.tone, needsYou: needs, lines: lines.length ? lines : [NA]});
  }

  // ---- the pre-market check ------------------------------------------------------------------------------------------------------------
  var LINE_TONE = {ok: "profit", bad: "loss", idle: "none"};
  function countWords(c) {
    if (!isObj(c) || !isCount(c.passed) || !isCount(c.failed) || !isCount(c.skipped)) return NA;
    return (c.failed > 0 ? F.number(c.failed) + " failed, " : "") + F.number(c.passed) + " passed" + (c.skipped > 0 ? ", " + F.number(c.skipped) + " skipped" : "");
  }
  function stepOf(s) {
    var word = s.skipped === true ? "skipped" : s.ok === true ? "passed" : s.ok === false ? "failed" : NA;
    return {name: text(s.name) || NA, word: word, tone: word === "passed" ? "profit" : word === "failed" ? "loss" : "none", detail: text(s.detail) || ""};
  }
  function canary(integration, health, now) {
    var i = isObj(integration) ? integration : {}, ln = isObj(i.line) ? i.line : {}, last = isObj(i.last) ? i.last : null, row = rowOf(health, "canary");
    var unreadable = i.unreadable === true, level = typeof ln.level === "string" ? ln.level : null;
    var s = row !== null && typeof row.status === "string" ? statusOf(row.status) : null, lines = [];
    if (row !== null) {
      if (text(row.delay)) lines.push(row.delay);
      if (text(row.error)) lines.push("Last error: " + row.error);
      if (text(row.backoff)) lines.push("Back-off: " + row.backoff);
    }
    return freeze({
      line: text(ln.text) || NA, lineTone: level === null ? "none" : has(LINE_TONE, level) ? LINE_TONE[level] : "warning",
      counts: unreadable ? NA : countWords(i.counts),
      steps: last !== null && Array.isArray(last.steps) ? last.steps.filter(isObj).map(stepOf) : [],
      block: text(i.canary), unreadable: unreadable,
      ranAt: last !== null && when(last.at, now) !== null ? "Ran " + when(last.at, now) : NA,
      running: typeof i.running === "boolean" ? i.running : null, off: typeof i.enabled === "boolean" ? !i.enabled : null,
      status: s === null ? NA : s.label, word: s === null ? null : s.word, tone: s === null ? "none" : s.tone, lines: lines
    });
  }

  // ---- Groww ---------------------------------------------------------------------------------------------------------------------------
  var LEVEL = freeze({ok: st("OK", "profit"), amber: st("Amber", "warning"), red: st("Red", "loss"), stopped: st("Stopped", "loss")});
  function meterOf(l) {
    if (![l.sent, l.limit, l.warn_at, l.red_at].every(isNum)) return null;
    if (l.sent < 0 || l.warn_at < 0 || l.warn_at > l.red_at || l.red_at > l.limit) return null;   // thresholds out of order: no meter is made up
    return {value: l.sent, max: l.limit, low: l.warn_at, high: l.red_at};
  }
  function tokenLines(tok, files, now) {
    if (!isObj(tok)) return [files.indexOf("groww_token.json") >= 0 ? "The saved token file could not be read." : "No saved token was found on this machine."];
    var made = when(tok.created_at, now), ends = when(tok.expires_at, now);
    var out = ["Saved token created " + (made === null ? NA : made) + (text(tok.age) ? " (" + tok.age + ")" : "") + ", expires " + (ends === null ? NA : ends) + " (from the saved file). " + TOKEN_CANNOT];
    if (tok.valid === false) out.push("The saved file says this token has expired.");
    return out;
  }
  function groww(health, now) {
    var g = isObj(health) && isObj(health.groww) ? health.groww : {}, l = isObj(g.logins) ? g.logins : {};
    var files = Array.isArray(g.unreadable) ? g.unreadable.filter(function (x) { return text(x) !== null; }) : [];
    var level = typeof l.level === "string" ? l.level : null;
    var lv = level === null ? null : has(LEVEL, level) ? LEVEL[level] : st("Unknown", "warning");
    var tp = isObj(g.this_process) ? g.this_process : {}, cd = isObj(g.cooldown) ? g.cooldown : null;
    var until = cd === null ? null : when(cd.until, now), resets = when(l.resets_at, now);
    return freeze({
      configured: typeof g.configured === "boolean" ? g.configured : null,
      sent: isNum(l.sent) ? l.sent : null, limit: isNum(l.limit) ? l.limit : null,
      level: level, levelLabel: lv === null ? NA : lv.label, tone: lv === null ? "none" : lv.tone,
      meter: meterOf(l),
      label: "Groww token requests today: " + (isNum(l.sent) && isNum(l.limit) ? F.number(l.sent) + " of " + F.number(l.limit) : NA),
      stopNote: isNum(l.stop_at) && resets !== null ? "At " + F.number(l.stop_at) + " token requests the agent sends no more until " + resets + "." : null,
      token: tokenLines(g.token, files, now), tokenExpired: isObj(g.token) && g.token.valid === false,
      cooldown: cd === null ? null : {text: until === null ? "Token requests are paused." : "Token requests are paused until " + until + ".", reason: text(cd.reason), status: isNum(cd.status) ? cd.status : null},
      last: (Array.isArray(l.last) ? l.last : []).filter(isObj).map(function (e) { return {time: when(e.at, now) || NA, host: text(e.host) || NA, result: text(e.result) || NA}; }),
      note: text(g.note),
      unreadable: l.unreadable === true, files: files,
      unreadableNote: l.unreadable === true ? "The login log could not be read: the count below may be too low." : null,
      skippedNote: isCount(l.skipped_lines) && l.skipped_lines > 0 ? F.number(l.skipped_lines) + (l.skipped_lines === 1 ? " line of the login log is not an entry and is not counted." : " lines of the login log are not entries and are not counted.") : null,
      thisProcess: {uncounted: typeof tp.uncounted === "boolean" ? tp.uncounted : null, note: text(tp.note), tone: tp.uncounted === true ? "loss" : text(tp.note) ? "warning" : "none"}
    });
  }

  function note(health) { return isObj(health) && text(health.note) ? health.note : NA; }
  function asOf(health, now) { var t = isObj(health) ? when(health.at, now) : null; return t === null ? NA : "As of " + t; }

  publish("HealthModel", freeze({NA: NA, STATUS: STATUS, statusOf: statusOf, summary: summary, banners: banners, sources: sources, watch: watch, canary: canary, groww: groww, note: note, asOf: asOf}));
})();
