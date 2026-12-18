// The Replay page's view model, part 1: the list of replays, the New replay form's limits and its checks, and the lines about the server's own state.
// Pure: it picks, counts and formats; it never adds, subtracts, multiplies or derives a figure. Every return shown is a field the engine supplied (a fraction since the
// replay's start, as list_trials gives it), passed through Format; a missing or non-finite value reads Not available. Engine text (replay names, universe names, job
// messages) is kept as given; every render escapes it.
//   list(trialsResult)             -> {state, message?, rows}   rows: {slug, name, universe, ended, endedOn, start, clock, you, youTone, agent, agentTone, nifty, niftyTone}
//   newForm(metaResult)            -> {state, earliest, today, lastStart, universes, defaults, limits, note}
//   createBody(fields, form)       -> {ok: true, body} | {ok: false, message}     the engine's own checks, made first so a bad field sends nothing; the engine checks again
//   notices(stateData, now)        -> {stopped, running}        the server's halt and the replay jobs running now (from the shell's shared state read)
// A result is a Loader result ({ok, data} or {ok: false, status, message}). `now` is the page's clock in ms (what Format.ist is given).
// Units (engine fact 2): you, agent and nifty are fractions since the start (0.25 is 25 percent) or null; dates are "YYYY-MM-DD" days, never times.
(function () {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports;
  var F = isNode ? require("../components/format.js") : window.IDEV.Format;

  var NA = F.NA, ERROR_TEXT = "Could not load this. Try again.";
  var SLUG = /^[a-z0-9-]{1,40}$/;                    // the engine's replay name rule (replay/web.py _SLUG)
  var DAY = /^\d{4}-\d{2}-\d{2}$/;
  var LIMITS = {nameMax: 40, cashMin: 10000, cashMax: 1e12, topMin: 1, topMax: 30};   // replay/trial.py Trial.create and the old page's own fields
  var DEFAULT_UNIVERSE = "NIFTYMIDCAP150";
  var STOPPED = "Trading is stopped for the real account. Replay uses practice money and past prices only, so it still works.";
  var REPLAY_KINDS = "replay_create replay_step replay_tool".split(" ");   // the kinds of the replay jobs (ui.py JOB_LABELS)

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function dataOf(r) { return isObj(r) && r.ok === true ? r.data : null; }
  function textOr(v) { return typeof v === "string" && F.shown(v) !== NA ? v : NA; }
  function realDay(v) { return typeof v === "string" && DAY.test(v) && F.day(v) !== null; }

  // ---- the list of replays ---------------------------------------------------------------------------------------------------------
  function ret(v) { var s = F.signed(isNum(v) ? v : null, "pct"); return {text: s.text, tone: s.tone}; }
  function list(res) {
    var data = dataOf(res);
    if (!Array.isArray(data)) return {state: "error", message: ERROR_TEXT, rows: []};
    var rows = [];
    data.forEach(function (t) {
      if (!isObj(t) || typeof t.slug !== "string" || !SLUG.test(t.slug)) return;   // a row that cannot be opened is left out
      var you = ret(t.you), agent = ret(t.agent), nifty = ret(t.nifty), ended = typeof t.ended === "string" && t.ended !== "";
      rows.push({slug: t.slug, name: textOr(t.name), universe: textOr(t.universe), ended: ended, endedOn: ended ? (F.day(t.ended) || NA) : null,
        start: F.day(t.start) || NA, clock: F.day(t.clock) || NA, you: you.text, youTone: you.tone, agent: agent.text, agentTone: agent.tone, nifty: nifty.text, niftyTone: nifty.tone});
    });
    if (!rows.length) return {state: "empty", message: "No replays yet. Start one below.", rows: []};
    return {state: "ready", rows: rows};
  }

  // ---- the New replay form -----------------------------------------------------------------------------------------------------------
  function dayBefore(day) {
    var y = +day.slice(0, 4), m = +day.slice(5, 7), d = +day.slice(8, 10), t = new Date(Date.UTC(y, m - 1, d - 1));
    function two(n) { return (n < 10 ? "0" : "") + n; }
    return t.getUTCFullYear() + "-" + two(t.getUTCMonth() + 1) + "-" + two(t.getUTCDate());
  }
  function newForm(res) {
    var m = dataOf(res);
    var bad = {state: "error", message: ERROR_TEXT};
    if (!isObj(m) || !realDay(m.earliest) || !realDay(m.today) || !Array.isArray(m.universes) || !m.universes.length || !m.universes.every(function (u) { return typeof u === "string" && u !== ""; })) return bad;
    var last = dayBefore(m.today);
    if (m.earliest > last) return bad;
    return {state: "ready", earliest: m.earliest, today: m.today, lastStart: last, universes: m.universes.slice(),
      defaults: {cash: 100000, universe: m.universes.indexOf(DEFAULT_UNIVERSE) >= 0 ? DEFAULT_UNIVERSE : m.universes[0], top: 10, dividends: "reinvest"},
      limits: {nameMax: LIMITS.nameMax, cashMin: LIMITS.cashMin, cashMax: LIMITS.cashMax, topMin: LIMITS.topMin, topMax: LIMITS.topMax},
      note: "On the start date, all three get the same money: you pick stocks, the agent buys the momentum screen's top picks and rebalances monthly, and the Nifty line buys the index fund and holds. " +
        "Nothing after the replay date is shown until you end the replay. Earliest start: " + F.day(m.earliest) + ", where the record of index members begins."};
  }

  // The checks the engine makes when a replay starts (replay/trial.py Trial.create), made here first so a bad field sends nothing. The words are the engine's where it has them.
  function count(v) { return typeof v === "string" ? (/^[0-9]+$/.test(v) ? Number(v) : NaN) : v; }
  function money(v) { if (typeof v === "string") v = v.trim(); return typeof v === "string" ? (/^[0-9]+(\.[0-9]+)?$/.test(v) ? Number(v) : NaN) : v; }
  function createBody(fields, form) {
    var no = function (message) { return {ok: false, message: message}; };
    if (!isObj(fields)) return no("Fill in the form first.");
    if (!isObj(form) || form.state !== "ready") return no("The form is not ready yet.");
    var name = typeof fields.name === "string" ? fields.name.trim() : "";
    // the engine makes the replay's address from the letters A to Z and the digits of the name (trial.py _slug), so a name with none of them is refused there
    if (name === "") return no("Give the replay a name");
    if (!/[A-Za-z0-9]/.test(name)) return no("A name needs at least one letter from A to Z or a digit: the replay's address is made from those.");
    if (name.length > form.limits.nameMax) return no("The name can be up to " + form.limits.nameMax + " characters.");   // the input's maxlength counts the same units
    var start = fields.start;
    if (!realDay(start)) return no("Pick a start date.");
    if (start < form.earliest) return no("Start on or after " + F.day(form.earliest) + ": the record of index members begins there.");
    if (start > form.lastStart) return no("Pick a start date in the past");
    var cash = money(fields.cash);
    if (!isNum(cash) || cash < form.limits.cashMin) return no("Practice money must be at least ₹" + F.number(form.limits.cashMin));
    if (cash > form.limits.cashMax) return no("Practice money can be at most ₹" + F.number(form.limits.cashMax));
    var top = count(fields.top);
    if (!isNum(top) || Math.floor(top) !== top || top < form.limits.topMin || top > form.limits.topMax) return no("The agent's number of stocks must be between " + form.limits.topMin + " and " + form.limits.topMax);
    if (typeof fields.universe !== "string" || form.universes.indexOf(fields.universe) < 0) return no("Pick one of the lists the engine offers.");
    if (fields.dividends !== "reinvest" && fields.dividends !== "cash") return no("Dividends are either reinvested or taken as cash.");
    return {ok: true, body: {name: name, start: start, cash: cash, universe: fields.universe, top: top, dividends: fields.dividends}};
  }

  // ---- the server's own state: halted, and replay jobs running now ----------------------------------------------------------------------
  function notices(state, now) {
    var s = isObj(state) ? state : {}, running = [];
    (Array.isArray(s.running_jobs) ? s.running_jobs : []).forEach(function (j) {
      if (!isObj(j) || REPLAY_KINDS.indexOf(j.kind) < 0 || typeof j.id !== "number") return;
      var msg = typeof j.message === "string" && j.message.trim() !== "" ? j.message : null;
      running.push("Running now, started " + F.ist(j.started_at, now) + (msg ? ": " + msg : "."));
    });
    return {stopped: isObj(s.halt) ? STOPPED : null, running: running};
  }

  var api = {list: list, newForm: newForm, createBody: createBody, notices: notices, ERROR_TEXT: ERROR_TEXT, LIMITS: LIMITS, STOPPED: STOPPED};
  if (isNode) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ReplayModel = api; }
})();
