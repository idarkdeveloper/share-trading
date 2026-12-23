// The question box's side of the engine (stage 9b, part 3): one send and one read, and nothing else.
// ask() hands a sentence to the engine's read-only question route through the shell client's own question method, which builds the body itself, takes no address from anyone and
// can reach that one route alone: on the Live side, or on the practice side when it is told practice === true (exactly true or exactly false; anything else is refused there and
// nothing is sent). The engine reads the sentence, opens no order and places nothing; it answers with a sentence and figures of its own. One call, never repeated here.
// newsToday() reads today's headlines on what is held (scope "portfolio" or "market": the engine gives the same list for both, with a note) or on one stock (scope "stock", with
// its code in the engine's pattern). A GET on the Live side: the list is the same on both sides. A scope outside the three, a stock scope with no valid code, or a code given with
// another scope is refused and nothing is asked.
// The question can take the engine well over the client's usual limit. By the engine's own limits (measured in tests/test_next_ask_safety.py): a local model is given nine
// seconds, "profit today" then starts price reads for twelve more, and the last read it starts may run twenty: forty-one in all. So the question waits forty-five seconds, and
// the news (the engine reads feeds for up to twenty-five) forty-five too, each through a client made here by the shell client's own create (same rules, another limit). A test
// double without create is used as it is. No retry, no cache, no arithmetic.
// A scan of the shell's files (tests/test_next_shell.py and tests/next_shell_harness.js) holds the one send written here to its exact form.
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var U = link("ServiceUtil", "./service-util.js");
  var ASK_TIMEOUT_MS = 45000, NEWS_TIMEOUT_MS = 45000;
  var TICKER = /^[A-Z0-9&-][A-Z0-9&.-]{0,19}$/;   // the engine's own check of a stock code on these two routes, after trimming and upper-casing
  function tickerOf(t) { var s = typeof t === "string" ? t.trim().toUpperCase() : ""; return TICKER.test(s) ? s : null; }

  function create(client) {
    var own = !!client && typeof client.create === "function";
    var Api = own ? client.create({timeoutMs: ASK_TIMEOUT_MS}) : client;
    var Slow = own ? client.create({timeoutMs: NEWS_TIMEOUT_MS}) : client;
    return Object.freeze({
      ask: function (text, ticker, practice) { return Api.askPost(text, ticker, practice); },
      newsToday: function (scope, ticker) {
        if (scope === "stock") { var s = tickerOf(ticker); return s === null ? U.refuse() : Slow.get("/api/news/today?scope=stock&ticker=" + U.enc(s)); }
        if ((scope !== "portfolio" && scope !== "market") || (ticker !== undefined && ticker !== null)) return U.refuse();
        return Slow.get("/api/news/today?scope=" + scope);
      }
    });
  }

  var api = create(link("Api", "./api-client.js"));
  publish("AskService", Object.freeze({ask: api.ask, newsToday: api.newsToday, ASK_TIMEOUT_MS: ASK_TIMEOUT_MS, NEWS_TIMEOUT_MS: NEWS_TIMEOUT_MS, create: create}));
})();
