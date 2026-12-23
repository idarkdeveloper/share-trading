// The System health page's markup (stage 9, part B). Pure: it is handed what HealthModel made (words, tones, lists) and returns an HTML string for each section. It works out no status and
// no count, builds no link, and every string it prints, the engine's own text included, goes through Format.esc, so a hostile text can only ever be text. Rules this file keeps:
//  - a status never depends on colour alone: each one is printed as a word in a chip that also carries a symbol (a tick, a cross, a warning sign, a question mark etc.), and the tone only
//    adds to that. A status word the model does not know is printed "Unknown (word)" in the warning tone.
//  - a missing figure reads Not available (the model already says so); an empty optional text prints nothing.
//  - nothing here can send: no link, no input, no button but "Try again" (which only reads again), and "Refresh" which the page makes itself.
//   chip(tone, glyph, word)            one status chip
//   statusChip(word)                   the chip for an engine status word (fixed table; unknown words as "Unknown (word)")
//   summaryHtml(c)                     what needs you: c = {sum, banners, notices}
//   watchHtml(w), canaryHtml(c), sourcesHtml(s), growwHtml(g), noteHtml(text), noticeHtml(id, items), ageWords(ms)
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var F = link("Format", "../components/format.js");
  var Model = link("HealthModel", "./health-model.js");

  var NA = F.NA;
  var TONES = ["profit", "loss", "warning", "none"];
  // the symbol beside each status word (aria-hidden: the word beside it says the same thing)
  var GLYPH = {failing: "✕", unreadable: "⚠", unknown: "?", late: "◷", ok: "✓", off: "–"};
  var LEVEL_GLYPH = {ok: "✓", amber: "⚠", red: "✕", stopped: "✕"};
  var STEP_GLYPH = {passed: "✓", failed: "✕", skipped: "↷"};
  var TAG = {halt: "Stopped", halt_unknown: "Stop not known", day_brake: "Day brake", approvals_error: "Approvals", buys_off: "Money files", kill_lookups: "After the stop", note: "Note"};

  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function esc(v) { return F.esc(typeof v === "string" ? v : String(v)); }
  function tone(t) { return TONES.indexOf(t) >= 0 ? t : "none"; }
  function present(v) { return typeof v === "string" && F.shown(v) !== NA && v.trim() !== ""; }

  function chip(t, glyph, word) {
    return '<span class="hl-chip" data-tone="' + tone(t) + '"><span class="hl-glyph" aria-hidden="true">' + esc(glyph) + '</span><span class="hl-word">' + esc(word) + "</span></span>";
  }
  function statusChip(word) {
    var s = Model.statusOf(word);
    return chip(s.tone, s.known && has(GLYPH, s.word) ? GLYPH[s.word] : "?", s.display);
  }
  function lines(list, cls) {
    var out = (Array.isArray(list) ? list : []).filter(present);
    return out.length ? '<ul class="' + (cls || "hl-lines") + '">' + out.map(function (l) { return "<li>" + esc(l) + "</li>"; }).join("") + "</ul>" : "";
  }
  function ageWords(ms) {
    if (typeof ms !== "number" || !isFinite(ms) || ms < 0) return "";
    var s = Math.floor(ms / 1000);
    return s < 60 ? "just now" : s < 3600 ? Math.floor(s / 60) + " min ago" : s < 86400 ? Math.floor(s / 3600) + " h ago" : Math.floor(s / 86400) + " d ago";
  }

  // ---- the notice shown when a read failed: the reason, what is still on screen and from when, and the one button that reads again --------------------------------------------------
  // items: [{what, reason, failedAt, shownFrom, shownAge}] (each time already worded in IST by the page; shownFrom is null when nothing good was ever read)
  function noticeHtml(id, items) {
    var list = (Array.isArray(items) ? items : []).filter(function (x) { return x !== null && typeof x === "object"; });
    if (!list.length) return "";
    var body = list.map(function (x) {
      return "<li>Could not read " + esc(x.what) + (present(x.failedAt) ? " at " + esc(x.failedAt) : "") + (present(x.reason) ? ": " + esc(x.reason.replace(/\.$/, "")) : "") + ". " +
        (present(x.shownFrom) ? "Showing what was read at " + esc(x.shownFrom) + (present(x.shownAge) ? " (" + esc(x.shownAge) + ")" : "") + "." : "Nothing has been read yet.") + "</li>";
    }).join("");
    return '<div class="hl-notice" role="group" aria-label="A read failed" data-tone="warning"><span class="hl-glyph" aria-hidden="true">⚠</span><ul class="hl-notice-list">' + body + "</ul>" +
      '<button type="button" class="hl-btn" data-retry="' + esc(id) + '">Try again</button></div>';
  }

  // ---- what needs you ----------------------------------------------------------------------------------------------------------------------------------------------------------------
  function summaryHtml(c) {
    var sum = c.sum, glyph = sum.state === "clear" ? "✓" : sum.state === "needs" || sum.state === "caution" ? "⚠" : "?";
    var out = '<div class="hl-needs" data-state="' + esc(sum.state) + '" data-tone="' + tone(sum.tone) + '"><span class="hl-glyph" aria-hidden="true">' + glyph + '</span><strong class="hl-needs-text" data-role="needs">' + esc(sum.needsYou) + "</strong></div>";
    if (present(sum.needsAge)) out += '<p class="hl-line" data-role="needs-age" data-tone="warning">' + esc(sum.needsAge) + "</p>";
    out += lines(sum.lines, "hl-counts");
    if (sum.notCounted.length) out += '<ul class="hl-notcounted" data-role="not-counted">' + sum.notCounted.map(function (l) { return '<li><span class="hl-glyph" aria-hidden="true">⚠</span>' + esc(l) + "</li>"; }).join("") + "</ul>";
    if (c.banners.length) {
      out += '<ul class="hl-banners">' + c.banners.map(function (b) {
        return '<li class="hl-banner" data-kind="' + esc(b.kind) + '" data-tone="' + tone(b.tone) + '"><span class="hl-tag"><span class="hl-glyph" aria-hidden="true">' + (b.tone === "loss" ? "✕" : "⚠") + "</span>" +
          esc(has(TAG, b.kind) ? TAG[b.kind] : "Note") + '</span><span class="hl-text">' + esc(b.text) + "</span></li>";
      }).join("") + "</ul>";
    }
    if (present(c.approvalsOff)) out += '<p class="hl-line" data-role="approvals-off" data-tone="none">' + esc(c.approvalsOff) + "</p>";
    return out + (present(c.asOf) ? '<p class="hl-asof" data-role="asof">' + esc(c.asOf) + "</p>" : "");
  }

  // ---- the watch service ----------------------------------------------------------------------------------------------------------------------------------------------------------------
  function watchHtml(w) {
    var head = w.word === null ? chip("none", "?", NA) : statusChip(w.word);
    return '<div class="hl-card-head" data-role="watch-status">' + head + (w.needsYou === true ? chip("warning", "⚠", "Needs you") : "") + "</div>" + lines(w.lines);
  }

  // ---- the pre-market check --------------------------------------------------------------------------------------------------------------------------------------------------------------
  function stepWord(w) { return w === "passed" ? "Passed" : w === "failed" ? "Failed" : w === "skipped" ? "Skipped" : NA; }
  function canaryHtml(c) {
    var out = '<p class="hl-line" data-role="canary-line" data-tone="' + tone(c.lineTone) + '">' + esc(c.line) + "</p>";
    var facts = [];
    if (c.counts !== NA) facts.push(c.counts);
    if (c.ranAt !== NA) facts.push(c.ranAt);
    if (c.running === true) facts.push("A check is running now");
    if (c.off === true) facts.push("The pre-market check is switched off");
    if (facts.length) out += '<p class="hl-facts" data-role="canary-facts">' + facts.map(esc).join(" · ") + "</p>";
    if (present(c.block)) out += '<p class="hl-hold" data-role="buy-hold" data-tone="loss"><span class="hl-tag"><span class="hl-glyph" aria-hidden="true">✕</span>Buys are held</span><span class="hl-text">' + esc(c.block) + "</span></p>";
    out += lines(c.lines);
    if (c.steps.length) {
      out += '<ol class="hl-steps" aria-label="Steps of the last pre-market check">' + c.steps.map(function (s) {
        return '<li class="hl-step" data-word="' + (s.word === "passed" || s.word === "failed" || s.word === "skipped" ? s.word : "na") + '" data-tone="' + tone(s.tone) + '">' +
          '<span class="hl-step-head"><span class="hl-glyph" aria-hidden="true">' + (has(STEP_GLYPH, s.word) ? STEP_GLYPH[s.word] : "?") + '</span><span class="hl-step-name">' + esc(s.name) + '</span><span class="hl-step-word">' + esc(stepWord(s.word)) + "</span></span>" +
          (present(s.detail) ? '<span class="hl-detail">' + esc(s.detail) + "</span>" : "") + "</li>";
      }).join("") + "</ol>";
    }
    return out;
  }

  // ---- every source, grouped by status ----------------------------------------------------------------------------------------------------------------------------------------------
  // A group that needs attention (failing, unreadable, unknown, late, any status word this page does not know, or any group with a source that has a back-off) is always open and is shown first, in the engine's order. The groups "OK" and
  // "Not configured" are folded by default into a native <details>: that is display only (every source is in the page, the summary says the group's word and its full count, and a fold the
  // person opened is kept open by the page when it redraws). The groups' own order is the model's, which is the engine's.
  function foldable(g) { return (g.status === "ok" || g.status === "off") && g.held !== true; }
  function rowsHtml(g) {
    return '<ul class="hl-rows">' + g.rows.map(function (r) {
      return '<li class="hl-row" data-tone="' + tone(r.tone) + '"><span class="hl-name">' + esc(r.name) + '</span><span class="hl-state">' + statusChip(r.word) + "</span>" + lines(r.lines, "hl-lines hl-row-lines") + "</li>";
    }).join("") + "</ul>";
  }
  function groupHtml(g) {
    return '<div class="hl-group" data-tone="' + tone(g.tone) + '"><h3 class="hl-h3">' + statusChip(g.status) + '<span class="hl-count">' + esc(g.count) + (g.count === 1 ? " source" : " sources") + "</span></h3>" + rowsHtml(g) + "</div>";
  }
  function foldHtml(g) {
    return '<details class="hl-group hl-fold" data-tone="' + tone(g.tone) + '" data-fold-group="' + esc(g.status) + '"><summary data-fold="' + esc(g.status) + '">' + statusChip(g.status) +
      '<span class="hl-count"> · ' + esc(g.count) + (g.count === 1 ? " source" : " sources") + "</span></summary>" + rowsHtml(g) + "</details>";
  }
  function sourcesHtml(s) {
    if (!s.available || !s.groups.length) return '<p class="hl-line" data-tone="none">' + esc(NA) + "</p>";
    return s.groups.filter(function (g) { return !foldable(g); }).map(groupHtml).concat(s.groups.filter(foldable).map(foldHtml)).join("");
  }

  // ---- Groww logins ------------------------------------------------------------------------------------------------------------------------------------------------------------------------
  function growwHtml(g) {
    if (g.available === false) return '<p class="hl-line" data-role="groww-na" data-tone="none">' + esc(NA) + "</p>";
    var out = "";
    if (g.configured === false) out += '<p class="hl-line" data-tone="none">Groww is not set up on this machine.</p>';
    out += '<p class="hl-meter-label" data-role="meter-label" id="hl-meter-label">' + esc(g.label) + "</p>";
    if (g.meter !== null) {
      out += '<meter class="hl-meter" min="0" max="' + esc(g.meter.max) + '" low="' + esc(g.meter.low) + '" high="' + esc(g.meter.high) + '" optimum="0" value="' + esc(g.meter.value) + '" aria-labelledby="hl-meter-label">' + esc(g.label) + "</meter>";
    }
    if (g.level !== null) out += '<p class="hl-level" data-role="level">Level: ' + chip(g.tone, has(LEVEL_GLYPH, g.level) ? LEVEL_GLYPH[g.level] : "?", g.levelLabel) + "</p>";
    if (present(g.stopNote)) out += '<p class="hl-line" data-tone="none">' + esc(g.stopNote) + "</p>";
    out += lines(g.token, "hl-lines hl-token");
    if (g.cooldown !== null) {
      out += '<p class="hl-line" data-role="cooldown" data-tone="warning"><span class="hl-glyph" aria-hidden="true">⚠</span>' + esc(g.cooldown.text) + (present(g.cooldown.reason) ? " " + esc(g.cooldown.reason) : "") + (g.cooldown.status !== null ? " (status " + esc(g.cooldown.status) + ")" : "") + "</p>";
    }
    if (present(g.unreadableNote)) out += '<p class="hl-line" data-role="log-unreadable" data-tone="loss"><span class="hl-glyph" aria-hidden="true">✕</span>' + esc(g.unreadableNote) + "</p>";
    if (g.files.length) out += '<p class="hl-line" data-tone="loss"><span class="hl-glyph" aria-hidden="true">✕</span>Could not be read: ' + g.files.map(esc).join(", ") + "</p>";
    if (present(g.skippedNote)) out += '<p class="hl-line" data-role="log-skipped" data-tone="warning"><span class="hl-glyph" aria-hidden="true">⚠</span>' + esc(g.skippedNote) + "</p>";
    if (present(g.thisProcess.note)) out += '<p class="hl-line" data-role="this-process" data-tone="' + tone(g.thisProcess.tone) + '"><span class="hl-glyph" aria-hidden="true">' + (g.thisProcess.tone === "loss" ? "✕" : "⚠") + "</span>" + esc(g.thisProcess.note) + "</p>";
    if (g.last.length) {
      out += '<h3 class="hl-h3 hl-h3-plain">Last token requests</h3><ul class="hl-requests">' + g.last.map(function (e) {
        return '<li class="hl-request"><span class="hl-when">' + esc(e.time) + '</span><span class="hl-host">' + esc(e.host) + '</span><span class="hl-result">' + esc(e.result) + "</span></li>";
      }).join("") + "</ul>";
    }
    if (present(g.note)) out += '<p class="hl-note-text" data-role="groww-note">' + esc(g.note) + "</p>";
    return out;
  }

  function noteHtml(text) { return present(text) ? '<p class="hl-note-text" data-role="note">' + esc(text) + "</p>" : ""; }

  publish("HealthView", Object.freeze({chip: chip, statusChip: statusChip, ageWords: ageWords, noticeHtml: noticeHtml, summaryHtml: summaryHtml, watchHtml: watchHtml, canaryHtml: canaryHtml, sourcesHtml: sourcesHtml, growwHtml: growwHtml, noteHtml: noteHtml}));
})();
