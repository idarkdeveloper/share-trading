// The Settings page's sending side (stage 9, part C): seven calls, each one POST to one exact address of the shell client's own third list, and nothing else.
// A save names its card, and a card may send only its own keys (CARD_KEYS); a key of another card, a key that is not listed, a value of the wrong type or a word other than
// the two typed words refuses the call and sends nothing. The setting that lets the agent place real orders is in no card and can never be sent from here. The two words
// (REAL and OFF) are constants of this file, added to a save only when the caller passes true for them after a confirmed dialog; this file keeps nothing, caches nothing
// and retries nothing, so a stale page asks again and the engine judges every save against its own saved file. The engine also checks every word and condition again.
// The sample email preview has its own 60-second limit (a client made here, same rules); a test double that cannot be made again is used as it is.
// create(client) is for tests; the default instance uses the shell's own client.
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var LIMIT_MS = 60000;
  var REFUSED = "That change cannot be sent.";
  // the typed words: the engine compares them itself; they are added to a request only when the caller says the person typed them
  var WORD_REAL = "REAL", WORD_OFF = "OFF", WORD_ENABLE = "ENABLE", WORD_RAISE = "RAISE";

  var CARDS = Object.freeze(["order", "safeguards", "alerts", "watch", "emails", "checks"]);
  var CARD_KEYS = Object.freeze({
    order: Object.freeze(["auto_trade"]),
    safeguards: Object.freeze(["price_band_filter", "asm_gsm_filter", "results_blackout_filter", "pledge_filter", "integration_check", "groww_gtt_stops", "groww_sell_t1", "groww_ddpi_confirmed"]),
    alerts: Object.freeze(["notify_email_to", "notify_webhook_url", "heartbeat_url", "telegram_bot_token", "telegram_chat_id", "telegram_alerts", "telegram_commands"]),
    watch: Object.freeze(["watch_investors", "watch_source", "bse_deals", "flows_breadth", "tradingview_screener"]),
    emails: Object.freeze(["digest_morning_on", "digest_evening_on", "digest_morning", "digest_evening", "digest_writer", "digest_bulletin", "digest_charts"]),
    checks: Object.freeze(["integration_claude"])
  });
  // what each key takes: a switch (true or false), text, or a list of names (text, or a list of texts)
  var TEXT_KEYS = Object.freeze(["notify_email_to", "notify_webhook_url", "heartbeat_url", "telegram_bot_token", "telegram_chat_id", "watch_source", "digest_morning", "digest_evening", "digest_writer"]);
  var NAME_KEYS = Object.freeze(["watch_investors"]);

  // a refusal made here sends nothing, and says so with notSent: true (the page decides "Nothing was sent" from that flag alone)
  function refuse() { return Promise.reject({status: 0, message: REFUSED, needsWord: null, notSent: true}); }
  function isPlain(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  // only a property the object itself holds counts (a property it inherits never does)
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  // the value to send for a key, read ONCE from what the caller gave, or undefined when it does not fit: a switch, a text, or (names) a text or a fresh list of texts copied element by element
  function fitted(key, value) {
    if (TEXT_KEYS.indexOf(key) >= 0) return typeof value === "string" ? value : undefined;
    if (NAME_KEYS.indexOf(key) >= 0) {
      if (typeof value === "string") return value;
      if (!Array.isArray(value)) return undefined;
      var count = value.length, copy = [];
      for (var j = 0; j < count; j++) {
        var item = value[j];
        if (typeof item !== "string") return undefined;
        copy.push(item);
      }
      return copy;
    }
    return typeof value === "boolean" ? value : undefined;
  }
  // the typed words the caller says were typed: nothing, or only {real: true} and/or {off: true}, as the object's own properties; any other key or value is refused. Returns {real, off} or null.
  function wordsOf(words) {
    var out = {real: false, off: false};
    if (words === undefined || words === null) return out;
    if (!isPlain(words)) return null;
    for (var k in words) {
      if (k !== "real" && k !== "off") return null;
      if (!own(words, k)) return null;
      var said = words[k];
      if (said !== true) return null;
      out[k] = true;
    }
    return out;
  }
  // the body of one save: the card's own keys as given (in the card's order), each value read once, plus the words. null when anything is wrong.
  function saveBody(card, changes, words) {
    if (typeof card !== "string" || CARDS.indexOf(card) < 0 || !isPlain(changes)) return null;
    var keys = CARD_KEYS[card], said = wordsOf(words), body = {}, count = 0, k;
    if (said === null) return null;
    for (k in changes) if (keys.indexOf(k) < 0 || !own(changes, k)) return null;
    for (var i = 0; i < keys.length; i++) {
      if (!own(changes, keys[i])) continue;
      var one = changes[keys[i]], value = fitted(keys[i], one);
      if (value === undefined) return null;
      body[keys[i]] = value;
      count++;
    }
    if (count === 0) return null;
    if (said.real) body.confirm_real = WORD_REAL;
    if (said.off) body.confirm_off = WORD_OFF;
    return body;
  }
  function wholeAmount(v) { return typeof v === "number" && isFinite(v) && Math.floor(v) === v && v >= 1 && v <= 9007199254740991; }
  // a percent above 0 and at most 20, with at most two decimals (the same rule as the page's box, so what the person saw is exactly what is sent)
  function percent(v) { return typeof v === "number" && isFinite(v) && v > 0 && v <= 20 && Number(v.toFixed(2)) === v; }
  // {raise: true} adds the word RAISE (a raise of a limit); nothing or {raise: false} adds none; anything else (another key, a property that is not its own) is refused. Returns true, false or null.
  function raising(opts) {
    if (opts === undefined) return false;
    if (!isPlain(opts)) return null;
    var up = false;
    for (var k in opts) {
      if (k !== "raise" || !own(opts, k)) return null;
      var said = opts[k];
      if (typeof said !== "boolean") return null;
      up = said;
    }
    return up;
  }
  // the one option enable takes: {typed: true} as its own property, and nothing else
  function typedOnly(opts) {
    if (!isPlain(opts)) return false;
    var seen = false;
    for (var k in opts) {
      if (k !== "typed" || !own(opts, k)) return false;
      var said = opts[k];
      if (said !== true) return false;
      seen = true;
    }
    return seen;
  }

  // the client this service sends the sample email preview through: a new one with its own time limit, or (a test double that cannot be made again) the given one as it is
  function clientOf(Base) {
    if (Base && typeof Base.create === "function") return Base.create({timeoutMs: LIMIT_MS});
    return Base;
  }
  function sendPreview(Api, body) { return Api.settingsPost("/api/digest/preview", body); }

  function create(Base) {
    var Api = Base;
    var Slow = clientOf(Base);
    function sendSave(body) {
      return Api.settingsPost("/api/settings", body);
    }
    function sendEnable(body) {
      return Api.settingsPost("/api/approvals/enable", body);
    }
    function sendBudget(body) {
      return Api.settingsPost("/api/approvals/budget", body);
    }
    function sendMaxOrder(body) {
      return Api.settingsPost("/api/approvals/max-order", body);
    }
    function sendCheck(body) {
      return Api.settingsPost("/api/integration/run", body);
    }
    function sendForget(body) {
      return Api.settingsPost("/api/reset", body);
    }
    return Object.freeze({
      CARD_KEYS: CARD_KEYS,
      // one card's own keys, as the caller built them, and the typed words the person typed ({real: true} and/or {off: true})
      save: function (card, changes, words) {
        var body = saveBody(card, changes, words);
        return body === null ? refuse() : sendSave(body);
      },
      // enable needs the caller to say the person typed the word; disable needs nothing
      enable: function (opts) {
        if (!typedOnly(opts)) return refuse();
        return sendEnable({enabled: true, confirm: WORD_ENABLE});
      },
      disable: function () { return sendEnable({enabled: false}); },
      // a whole number of rupees, at least 1; {raise: true} when it is above the budget the engine reported (the word RAISE, and the engine adds its own wait)
      budget: function (amount, opts) {
        var up = raising(opts);
        if (!wholeAmount(amount) || up === null) return refuse();
        return sendBudget(up ? {budget: amount, confirm: WORD_RAISE} : {budget: amount});
      },
      // a percent above 0 and at most 20, at most two decimals; {raise: true} when it is above the limit the engine reported
      maxOrder: function (pct, opts) {
        var up = raising(opts);
        if (!percent(pct) || up === null) return refuse();
        return sendMaxOrder(up ? {pct: pct, confirm: WORD_RAISE} : {pct: pct});
      },
      runCheck: function () { return sendCheck({}); },
      // the email as it would be sent now: the plain version, never the written summary (that can use a paid AI)
      preview: function (kind) {
        if (kind !== "morning" && kind !== "evening") return refuse();
        return sendPreview(Slow, {kind: kind, summary: false});
      },
      forget: function () { return sendForget({}); }
    });
  }

  var api = create(link("Api", "./api-client.js"));
  publish("SettingsService", Object.freeze({CARD_KEYS: api.CARD_KEYS, save: api.save, enable: api.enable, disable: api.disable, budget: api.budget, maxOrder: api.maxOrder, runCheck: api.runCheck, preview: api.preview, forget: api.forget, create: create}));
})();
