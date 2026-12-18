// The Replay page's job poller. A replay start, step or tool runs as a background job on the server; this follows one job to its end, and it follows only that job.
// Three facts of the engine shape it (trading_agent/ui.py, replay/web.py):
//  - A refused attempt is answered like a job (202, ok false, a finish time, the reason in its message) but is never recorded, so its number is the number the next real job
//    gets. A refusal is therefore never followed: ok false or a finish time on the first answer ends the watch at once, before anything is read.
//  - The job route answers a job of any kind (a Strategy lab run too), so every answer read must be this job's own: the same kind, the same number and the same start time.
//    Anything else ends the watch with a sentence that says so, and its content is never reported.
//  - A failed read is not a failed job. Five failed reads in a row end the watch with the old page's own words; a good read starts the count again; a failed read is tried again after 2 s.
// The first read is at once, then one read at a time, 1 s apart. Nothing is retried but the read of the job. cancel() stops everything: no read, no timer, no progress call,
// and the promise never settles (the page that asked has gone). The answer of a read already on its way draws nothing and sets no timer.
// watch({job, kind, read(id) -> Promise, setTimeout, clearTimeout, every, retryAfter, maxFailures, onProgress(text)}) -> {done: Promise<job | {ok: false, message}>, cancel()}
(function () {
  "use strict";
  var AWAY = "The job the page was following is not this one; reload the replay.";
  var LOST = "Lost contact with the dashboard; reload the page";
  var NOT_A_JOB = "The dashboard's answer was not a job; reload the replay.";

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function whole(v) { return typeof v === "number" && isFinite(v) && Math.floor(v) === v && v >= 1; }
  function positive(v, dflt) { return typeof v === "number" && isFinite(v) && v > 0 ? v : dflt; }

  function watch(o) {
    o = isObj(o) ? o : {};
    var job = o.job, kind = o.kind, read = o.read;
    var every = positive(o.every, 1000), retryAfter = positive(o.retryAfter, 2000), maxFailures = whole(o.maxFailures) ? o.maxFailures : 5;
    var setT = typeof o.setTimeout === "function" ? o.setTimeout : (typeof setTimeout === "function" ? setTimeout : null);
    var clearT = typeof o.clearTimeout === "function" ? o.clearTimeout : (typeof clearTimeout === "function" ? clearTimeout : null);
    var live = true, timer = null, failures = 0, settle;
    var done = new Promise(function (resolve) { settle = resolve; });

    function stop() {
      live = false;
      if (timer !== null && clearT) { try { clearT(timer); } catch (e) { /* already gone */ } }
      timer = null;
    }
    function finish(v) { if (!live) return; stop(); settle(v); }
    function say(text) { if (typeof o.onProgress === "function") { try { o.onProgress(text); } catch (e) { /* a page's own failure never stops the poll */ } } }
    function schedule(ms) {
      if (!live) return;
      if (!setT) { finish({ok: false, message: LOST}); return; }
      timer = setT(function () { timer = null; poll(); }, ms);
    }
    function failed() {
      failures += 1;
      if (failures >= maxFailures) finish({ok: false, message: LOST}); else schedule(retryAfter);
    }
    // an answer to a read: this job's own, or nothing of it is used
    function got(a) {
      if (!live) return;
      if (!isObj(a)) { failed(); return; }
      if (a.kind !== kind || a.id !== job.id || a.started_at !== job.started_at) { finish({ok: false, message: AWAY}); return; }
      failures = 0;
      if (a.ok === false || a.finished_at) { finish(a); return; }
      say(typeof a.message === "string" && a.message.trim() !== "" ? a.message : "Working…");
      schedule(every);
    }
    function poll() {
      if (!live) return;
      var p;
      try { p = Promise.resolve(read(job.id)); } catch (e) { p = Promise.reject(e); }
      p.then(function (a) { got(a); }, function () { if (live) failed(); });
    }

    if (!isObj(job)) finish({ok: false, message: NOT_A_JOB});
    else if (job.kind !== kind) finish({ok: false, message: AWAY});
    else if (job.ok === false || job.finished_at) finish(job);   // a refusal, or a job that is already over: nothing to read
    else if (!whole(job.id) || typeof job.started_at !== "string" || typeof read !== "function") finish({ok: false, message: NOT_A_JOB});
    else poll();

    return {done: done, cancel: stop};
  }

  var api = {watch: watch, AWAY: AWAY, LOST: LOST};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ReplayJobs = api; }
})();
