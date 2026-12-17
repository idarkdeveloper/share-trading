// The Replay page's only way to the engine's replay (the practice portfolios on past dates, served under /replay/api/). It is the one file that names
// those addresses, besides the Api client, which holds the allow-list. A change is one of seven calls (start, step, order, auto-stop, end, ask, tool)
// and each goes through the Api client's separate frozen replay list. Reads go through the client's exact read patterns. Every argument is checked
// here first by the engine's own rules; a bad one is refused with {status: 0, message} and nothing is sent. Bodies hold only the named fields.
// There is no retry, no cache and no arithmetic. The slow reads and the one paid call get longer time limits (30, 60 and 120 seconds); a call that
// times out is never sent again. create(Api) is for tests; the default instance uses IDEV.Api.
(function () {
  "use strict";
  var node = typeof module !== "undefined" && module.exports;
  var SLUG = /^[a-z0-9-]{1,40}$/;              // the engine's replay slug rule (replay/web.py _SLUG)
  var TICKER = /^[A-Z0-9&.\-]{1,20}$/;         // the engine's check_ticker rule (nse.py), a leading "." refused too
  var STEPS = ["week", "month", "year"], SIDES = ["buy", "sell"], KINDS = ["signal_lab", "factor_backtest"], DIVIDENDS = ["reinvest", "cash"];
  var MS_30 = 30000, MS_60 = 60000, MS_120 = 120000;

  function refuse(message) { return Promise.reject({status: 0, message: message}); }
  function slugOf(v) { return typeof v === "string" && SLUG.test(v) ? v : null; }
  function tickerOf(v) {
    if (typeof v !== "string") return null;
    var t = v.trim().toUpperCase();
    return TICKER.test(t) && t.charAt(0) !== "." ? t : null;
  }
  function whole(v, lo, hi) { return typeof v === "number" && isFinite(v) && Math.floor(v) === v && v >= lo && v <= hi; }
  function positive(v, hi) { return typeof v === "number" && isFinite(v) && v > 0 && v <= hi; }
  function has(o, k) { return o[k] !== undefined && o[k] !== null; }

  function create(Api0) {
    // a client with this time limit; no limit given: the client's own (15 s). A client with no create() is used as it is.
    function client(ms) { return ms && Api0 && typeof Api0.create === "function" ? Api0.create({timeoutMs: ms}) : Api0; }
    var BAD_SLUG = "That replay name is not one the dashboard may call.", BAD_TICKER = "That is not a valid ticker (letters, digits, & . - only, up to 20).";

    return {
      // ---- reads -------------------------------------------------------------------------------------------------------------
      meta: function () { return client().replayGet("/replay/api/meta"); },
      trials: function () { return client().replayGet("/replay/api/trials"); },
      job: function (id) {
        if (!whole(id, 1, 999999999)) return refuse("That is not a job number.");
        return client().replayGet("/replay/api/job/" + id);
      },
      trial: function (slug) {
        var s = slugOf(slug);
        if (!s) return refuse(BAD_SLUG);
        return client(MS_30).replayGet("/replay/api/trial/" + s);
      },
      lookup: function (slug, ticker, opts) {
        var s = slugOf(slug), t = tickerOf(ticker);
        if (!s) return refuse(BAD_SLUG);
        if (!t) return refuse(BAD_TICKER);
        var news = opts && opts.news === true ? "1" : "0";
        return client(MS_30).replayGet("/replay/api/trial/" + s + "/lookup?ticker=" + encodeURIComponent(t) + "&news=" + news);
      },
      news: function (slug, ticker) {
        var s = slugOf(slug), t = tickerOf(ticker);
        if (!s) return refuse(BAD_SLUG);
        if (!t) return refuse(BAD_TICKER);
        return client(MS_60).replayGet("/replay/api/trial/" + s + "/news?ticker=" + encodeURIComponent(t));
      },
      deals: function (slug, opts) {
        opts = opts && typeof opts === "object" ? opts : {};
        var s = slugOf(slug), days = opts.days === undefined ? 30 : opts.days, t = has(opts, "ticker") ? tickerOf(opts.ticker) : "";
        if (!s) return refuse(BAD_SLUG);
        if (!whole(days, 1, 120)) return refuse("Days must be a whole number from 1 to 120.");
        if (t === null) return refuse(BAD_TICKER);
        return client(MS_60).replayGet("/replay/api/trial/" + s + "/deals?days=" + days + (t ? "&ticker=" + encodeURIComponent(t) : ""));
      },
      dealsSummary: function (slug) {
        var s = slugOf(slug);
        if (!s) return refuse(BAD_SLUG);
        return client(MS_60).replayGet("/replay/api/trial/" + s + "/deals-summary");
      },
      size: function (slug, ticker, riskPct, maxPct) {
        var s = slugOf(slug), t = tickerOf(ticker);
        if (!s) return refuse(BAD_SLUG);
        if (!t) return refuse(BAD_TICKER);
        if (!positive(riskPct, 100) || !positive(maxPct, 100)) return refuse("Risk and maximum position must each be above 0 and at most 100.");
        return client().replayGet("/replay/api/trial/" + s + "/size?ticker=" + encodeURIComponent(t) + "&risk_pct=" + riskPct + "&max_pct=" + maxPct);
      },
      cost: function (slug, amount) {
        var s = slugOf(slug);
        if (!s) return refuse(BAD_SLUG);
        if (!positive(amount, 1e10)) return refuse("The amount must be a positive number.");
        return client().replayGet("/replay/api/trial/" + s + "/cost?amount=" + amount);
      },
      tools: function (slug) {
        var s = slugOf(slug);
        if (!s) return refuse(BAD_SLUG);
        return client().replayGet("/replay/api/trial/" + s + "/tools");
      },

      // ---- the seven changes (each goes through the Api client's replay list) --------------------------------------------------
      create: function (body) {
        var b = body && typeof body === "object" && !Array.isArray(body) ? body : null;
        if (!b) return refuse("The new replay needs a name, a start date, practice money, a universe, a number of stocks and a dividend choice.");
        if (typeof b.name !== "string" || typeof b.start !== "string" || typeof b.universe !== "string" || b.universe === "") return refuse("The replay name, start date and universe must be text.");
        if (!positive(b.cash, 1e12)) return refuse("Practice money must be a number above 0.");
        if (!whole(b.top, 1, 1000)) return refuse("The agent's number of stocks must be a whole number.");
        if (DIVIDENDS.indexOf(b.dividends) < 0) return refuse("Dividends are either reinvested or paid as cash.");
        var Api = client();
        return Api.replayPost("/replay/api/trials", {name: b.name, start: b.start, cash: b.cash, universe: b.universe, top: b.top, dividends: b.dividends});
      },
      step: function (slug, by) {
        var s = slugOf(slug);
        if (!s) return refuse(BAD_SLUG);
        if (STEPS.indexOf(by) < 0) return refuse("A step is a week, a month or a year.");
        var Api = client();
        return Api.replayPost("/replay/api/trial/" + s + "/step", {by: by});
      },
      order: function (slug, o) {
        var s = slugOf(slug);
        if (!s) return refuse(BAD_SLUG);
        if (!o || typeof o !== "object" || Array.isArray(o)) return refuse("The order needs a stock, a side and one amount.");
        var t = tickerOf(o.symbol);
        if (!t) return refuse(BAD_TICKER);
        if (SIDES.indexOf(o.side) < 0) return refuse("An order is a buy or a sell.");
        if (has(o, "notional") === has(o, "qty")) return refuse("Give either an amount in rupees or a number of shares, not both and not neither.");
        var body = {symbol: t, side: o.side};
        if (has(o, "notional")) {
          if (!positive(o.notional, 1e12)) return refuse("The amount must be a number above 0.");
          body.notional = o.notional;
        } else {
          if (!positive(o.qty, 1e12)) return refuse("The number of shares must be above 0.");
          body.qty = o.qty;
        }
        var Api = client(MS_30);
        return Api.replayPost("/replay/api/trial/" + s + "/order", body);
      },
      autoStop: function (slug, on) {
        var s = slugOf(slug);
        if (!s) return refuse(BAD_SLUG);
        if (on !== true && on !== false) return refuse("Auto-sell is on or off.");
        var Api = client(MS_30);
        return Api.replayPost("/replay/api/trial/" + s + "/auto-stop", {on: on});
      },
      end: function (slug) {
        var s = slugOf(slug);
        if (!s) return refuse(BAD_SLUG);
        var Api = client(MS_30);
        return Api.replayPost("/replay/api/trial/" + s + "/end", {});
      },
      ask: function (slug, ticker) {
        var s = slugOf(slug), body = {};
        if (!s) return refuse(BAD_SLUG);
        if (ticker !== undefined && ticker !== null) {
          var t = tickerOf(ticker);
          if (!t) return refuse(BAD_TICKER);
          body.ticker = t;
        }
        var Api = client(MS_120);
        return Api.replayPost("/replay/api/trial/" + s + "/ask", body);
      },
      tool: function (slug, kind, years) {
        var s = slugOf(slug);
        if (!s) return refuse(BAD_SLUG);
        if (KINDS.indexOf(kind) < 0) return refuse("The tool is the signal lab or the factor backtest.");
        if (!whole(years, 1, 5)) return refuse("Years must be a whole number from 1 to 5.");
        var Api = client();
        return Api.replayPost("/replay/api/trial/" + s + "/tool", {kind: kind, years: years});
      }
    };
  }

  var dflt = create(node ? require("./api-client.js") : (typeof window !== "undefined" && window.IDEV ? window.IDEV.Api : undefined));
  // create(Api) builds an instance for tests; given anything else it is the default instance's create(body) that starts a replay
  var api = Object.assign({}, dflt, {
    create: function (arg) { return arg && typeof arg === "object" && typeof arg.replayGet === "function" ? create(arg) : dflt.create(arg); }
  });
  if (node) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ReplayService = api; }
})();
