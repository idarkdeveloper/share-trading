// The Strategy lab's engine calls. One read of its own, the six paper accounts (GET, one call, no retry, no cache, no arithmetic); everything else the page shows comes from the shell's
// shared read of the engine's state. And four sends (stage 9c), each of which starts one research run in the background: the factor screen, the portfolio backtest, the signal lab and
// the investor deals backtest. A run reads public prices and lists and replaces that tool's last result; it places no order and changes no setting. One press is one request: nothing is
// tried again here. The addresses and the values each run may carry are checked by the Api client, which writes the body itself.
// The engine answers a run it will not start with an ordinary 202 whose job says ok: false, so the status alone never means "started". Each send therefore answers one of two shapes:
//   {started: true, id, startedAt}   the engine's own job number and start time, together the run's identity (job numbers begin again at 1 after a restart)
//   {started: false, message}        the engine's reason, as it gave it
// and rejects with {status, message, notSent?} otherwise; an answer that is neither shape rejects with status 0, because nobody can tell from it whether a run began.
// create(Api) is for tests; the default instance uses IDEV.Api.
(function () {
  "use strict";
  var node = typeof module !== "undefined" && module.exports;
  var UNREADABLE = "The engine's answer could not be read.";

  function answer(kind) {
    return function (j) {
      var ok = j !== null && typeof j === "object" && !Array.isArray(j) && j.kind === kind;
      if (ok && j.ok === false && typeof j.message === "string" && j.message.trim() !== "") return {started: false, message: j.message};
      if (ok && j.ok !== false && Number.isSafeInteger(j.id) && j.id > 0 && typeof j.started_at === "string" && j.started_at !== "") return {started: true, id: j.id, startedAt: j.started_at};
      throw {status: 0, message: UNREADABLE};
    };
  }

  function create(Api) {
    return {
      paperAccounts: function () { return Api.get("/api/paper-accounts"); },
      runScreen: function (choices) { return Api.toolPost("/api/screen", choices).then(answer("screen")); },
      runFactorBacktest: function (choices) { return Api.toolPost("/api/factor-backtest", choices).then(answer("factor_backtest")); },
      runSignalLab: function (choices) { return Api.toolPost("/api/signal-lab", choices).then(answer("signal_lab")); },
      runDeals: function (choices) { return Api.toolPost("/api/backtest", choices).then(answer("backtest")); }
    };
  }

  var api = create(node ? require("./api-client.js") : (typeof window !== "undefined" && window.IDEV ? window.IDEV.Api : undefined));
  api.create = create;
  if (node) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.StrategyService = api; }
})();
