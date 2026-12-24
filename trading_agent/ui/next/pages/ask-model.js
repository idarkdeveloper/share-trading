// Search, Ask and voice (stage 9b, part 3): view model. Pure: it picks, orders and words what the person typed, what the shell's destinations are and what the engine answered.
// It never adds, subtracts, multiplies, divides or rounds a figure: a figure is only ever a text the engine wrote, passed on exactly as given (the page escapes it; this file
// builds no markup). Every address it returns is an address of this shell, built here from a fixed table and a stock code that passed the check below, never from a text the
// engine sent. No DOM, no network, no storage, no clock, no browser voice object: the parts of voice that need the browser are the page's (a later file); here are only the
// choices that can be made from plain values. It names no engine address, and no sentence of it says what a question costs.
//   shareQuery(text)                      the text to hand the share search, or null (under 2 characters, over 80, or a path-like text): the search service's own limits
//   rows(text, destinations, shares)      {rows, note}: the dialog's list for what is typed. destinations: the shell's own [{id, label}]. shares: {state: "idle" | "searching"
//                                         | "ready" | "failed", matches: the engine's [{symbol, name}]}. A row is {kind: "page", id, label, href} | {kind: "share", symbol,
//                                         name, label} | {kind: "typed", symbol, label} (a valid code that matched no share, offered as typed) | {kind: "ask", text, label}.
//                                         note: SEARCHING, NO_MATCH, UNAVAILABLE, a too-long sentence, or null.
//   actions(symbol)                       a share's second step: three links and nothing else ({key, label, href}), or [] for a code that fails the check or is a US, UK or
//                                         Japan one (isForeign)
//   question(text)                        {ok: true, text} (trimmed, 1 to 300 characters counted one per code point) or {ok: false, message}: checked before anything is sent
//   ticker(symbol)                        the stock code to send with a question asked on a stock's page, exactly in the question route's pattern, or null (then none is sent)
//   context(account, routeId)             {practice: true | false, heading, replayNote}: which side a question goes to, from the shell's account and page alone
//   failure(error)                        the sentence for a question that got no answer or was refused
//   answer(answer, context)               what to draw and what to open for the engine's answer: {state: "answer", intent, heading, replayNote, say, facts, open, links,
//                                         linksLabel, notes, news, loading} or {state: "error", message}. open is an address to go to at once, or null.
//   news(answer) / newsFailure(error)     today's headlines: {state: "ready" | "none", note, items: [{symbol, name, title, tag, source, time, href}], speech} or an error
//   readAloud(view)                       the texts to read for an answer, in order (the engine's sentence; for the news its own speech parts)
//   pickVoice(voices)                     the one voice to read with from the browser's list ({name, lang, localService}): on the device only, Indian English first, then
//                                         British, then any English; null when there is none
//   canListen(hasInput, secure)           true only when the browser has speech input and the page is on a secure address
//   listen(state, event)                  the listening states: "idle" -> "listening" -> "heard" | "idle" | "blocked" | "failed"
//   micError(code)                        the sentence for a microphone error, or null for one that needs no words (the person stopped it)
//   emptyRows() / found(n) / newsAnswer(context)   the one fixed row shown before anything is typed (today's news on what is held), the words for how many rows were found,
//                                         and the view of that fixed row (the same drawing as a news answer: the page then reads the headlines once)
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var Addr = link("Address", "../state/address.js"), Markets = link("Markets", "../components/markets.js");

  var MIN_SEARCH = 2, MAX_SEARCH = 80, MAX_ASK = 300, MAX_SHARES = 8, MAX_ALTERNATIVES = 3, MAX_FACTS = 40, MAX_NEWS = 10;
  // a stock code this file will put in an address or send with a question: the shell's own pattern and the question route's at once (upper case, no underscore, no leading mark)
  var SYMBOL = /^[A-Z0-9][A-Z0-9&.\-]{0,19}$/;
  var PATHY = /\.\.|[\/\\]/, WEB = /^https?:\/\/[^\s]+$/i;
  var has = Object.prototype.hasOwnProperty;

  // ---- the sentences ---------------------------------------------------------------------------------------------------------------------
  var BUTTON = "Search a share or page, or ask";
  var PLACEHOLDER = "Type a share, a page or a question";
  var SEARCHING = "Searching…", NO_MATCH = "No match", UNAVAILABLE = "Share search is unavailable right now.";
  var SEARCH_SCOPE = "Finds shares of the market you pick, and this dashboard's pages.";
  var AS_TYPED = "as typed", ASK_PREFIX = "Ask: ";
  var OPEN_STOCK = "Open stock page", POSITION_SIZE = "Position size", PRACTICE_BUY = "Practice buy";
  var ACTIONS_NOTE = "Three links. Practice buy opens the practice order form with this stock filled in. Nothing is sent from here.";
  var ASKING = "Asking…";
  var EMPTY = "Type a question first.";
  var NO_ANSWER = "No answer came in time. Asking only reads, so nothing was changed. You can ask again.";
  var NOT_ANSWERED = "The engine could not answer. Asking only reads, so nothing was changed. You can ask again.";
  var NOT_SENT = "The question was not sent. Nothing was asked.";
  var ERROR_TEXT = "The answer could not be read. Asking only reads, so nothing was changed.";
  var NO_SAY = "The engine sent no sentence with this answer.";
  var LIVE_HEADING = "Live account", PRACTICE_HEADING = "Practice account";
  var REPLAY_NOTE = "About today, not the replay day.";
  var FOREIGN_NOTE = Markets.NOTE;   // a US, UK or Japan stock has a page to read and nothing else
  var MODEL_NOTE = "A local model read this sentence. The figures are the engine's own.";
  var NOT_IT = "Not it?";
  var NEWS_LOADING = "Reading today's news…", NEWS_NONE = "No headlines to show.";
  var NEWS_ERROR = "Today's news could not be read. Nothing was changed. You can ask again.";
  var NEWS_NEW_TAB = "opens its source in a new tab";
  var CLOSE = "Close", ANSWER_LABEL = "Answer";
  var READ_ALOUD = "Read aloud", STOP_READING = "Stop reading";
  var NO_VOICE = "No on-device English voice was found, so answers are text only.";
  var MIC_LABEL = "Speak a question", MIC_STOP = "Stop listening", LISTENING = "Listening…";
  var MIC_NOTICE = "Your browser turns speech into text. Most browsers send the recording to their maker to do that (Chrome sends it to Google). This dashboard never receives the sound: it sends only the words, to your own engine.";
  var NO_SPEECH_INPUT = "This browser has no speech input. Type your question.";
  var MIC_BLOCKED = "The microphone is blocked. Allow it for this site in the browser's settings, then try again.";
  var MIC_ERRORS = {"not-allowed": MIC_BLOCKED, "service-not-allowed": MIC_BLOCKED, "no-speech": "I did not hear anything. Press the microphone and try again.",
    "audio-capture": "No microphone was found.", "network": "The browser's speech service could not be reached. Type your question.",
    "language-not-supported": "This browser cannot listen in Indian English. Type your question."};
  var MIC_FAILED = "I could not hear you. Type your question.";
  var LISTEN_LANG = "en-IN";
  // the dialog's and the panel's own words (tasks 5 to 7)
  var TITLE = "Search or ask", RESULTS = "Results", BACK = "Back to results", KIND_PAGE = "Page", KIND_SHARE = "Share";
  var SHORTCUT = "Ctrl K or Cmd K opens and closes this box.";
  var NEWS_ROW = "Today's news on what you hold";
  var YOU_ASKED = "You asked", CLOSE_ANSWER = "Close answer", STOP_ALL = "Stop all trading";
  var BUSY = "One question at a time. Wait for the answer, then ask again.";
  var SWITCHED = "The account shown changed before the answer came, so the answer is not shown. Asking only reads, so nothing was changed. You can ask again.";

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function str(v) { return typeof v === "string" && v.trim() !== "" ? v : null; }
  function count(s) { return Array.from(s).length; }
  function tooLong(n) { return "A question can be " + MAX_ASK + " characters at most. This one is " + n + "."; }
  function exact(v) { return typeof v === "string" && SYMBOL.test(v) ? v : null; }
  function typedSymbol(v) { var t = typeof v === "string" ? v.trim().toUpperCase() : ""; return SYMBOL.test(t) ? t : null; }
  function isForeign(sym) { return Markets.of(sym) !== null; }
  function href(page, params) { return Addr && typeof Addr.build === "function" ? Addr.build(page, params) : null; }
  function stockHref(sym) { return href("research", {stock: sym}); }

  // ---- the search --------------------------------------------------------------------------------------------------------------------------
  function shareQuery(text) {
    if (typeof text !== "string") return null;
    var t = text.trim(), n = count(t);
    return n >= MIN_SEARCH && n <= MAX_SEARCH && !PATHY.test(t) ? t : null;
  }
  // how well a destination's name answers what is typed: 0 the whole name, 1 its start, 2 the start of one of its words; null: not at all (letters inside a word do not count)
  function pageRank(label, q) {
    var l = label.toLowerCase();
    if (l === q) return 0;
    if (l.indexOf(q) === 0) return 1;
    return (" " + l).indexOf(" " + q) >= 0 ? 2 : null;
  }
  function pageRows(q, destinations) {
    var out = [];
    (Array.isArray(destinations) ? destinations : []).forEach(function (d, i) {
      if (!isObj(d) || typeof d.id !== "string" || !/^[a-z]{1,20}$/.test(d.id) || str(d.label) === null) return;
      var rank = pageRank(d.label, q);
      if (rank !== null) out.push({rank: rank, at: i, row: {kind: "page", id: d.id, label: d.label, href: href(d.id, null)}});
    });
    return out.sort(function (a, b) { return a.rank - b.rank || a.at - b.at; });
  }
  function shareRows(matches) {
    var out = [], seen = {};
    (Array.isArray(matches) ? matches : []).forEach(function (m) {
      var sym = isObj(m) ? exact(m.symbol) : null;
      if (sym === null || has.call(seen, sym) || out.length >= MAX_SHARES) return;
      seen[sym] = true;
      var name = str(m.name);
      out.push({kind: "share", symbol: sym, name: name, label: name === null ? sym : sym + " · " + name});
    });
    return out;
  }
  function rows(text, destinations, shares) {
    var t = typeof text === "string" ? text.trim() : "", n = count(t), out = [], note = null;
    if (n === 0) return {rows: out, note: null};
    var sh = isObj(shares) ? shares : {}, state = sh.state, wanted = shareQuery(t) !== null, market = Markets.KEYS.indexOf(sh.market) >= 0 ? sh.market : null;
    var pages = pageRows(t.toLowerCase(), destinations);
    var found = wanted && state === "ready" ? shareRows(sh.matches) : [];
    pages.forEach(function (p) { if (p.rank <= 1) out.push(p.row); });
    found.forEach(function (r) { out.push(r); });
    pages.forEach(function (p) { if (p.rank > 1) out.push(p.row); });
    // a valid code that matched no share (or could not be looked for): offered as typed, once the search has answered
    var typed = typedSymbol(market === null ? t : Markets.qualify(t, market));
    if (typed !== null && wanted && (state === "ready" || state === "failed") && found.length === 0)
      out.push({kind: "typed", symbol: typed, label: typed + " " + AS_TYPED});
    var matched = pages.length > 0 || found.length > 0, settled = !wanted || state === "ready" || state === "failed";
    if (n > MAX_ASK) note = tooLong(n);
    else if ((n >= 3 && /\s/.test(t)) || (!matched && settled)) out.push({kind: "ask", text: t, label: ASK_PREFIX + t});
    if (note === null) {
      if (wanted && state === "searching") note = SEARCHING;
      else if (wanted && state === "failed") note = UNAVAILABLE;
      else if (market !== null && wanted && state === "ready" && found.length === 0) note = Markets.EMPTY_SEARCH;   // (a failed foreign search reads as an empty list)
      else if (!matched && settled) note = NO_MATCH;
    }
    return {rows: out, note: note};
  }
  // nothing typed yet: the one fixed row (a read of today's headlines; it asks no question)
  function emptyRows() { return [{kind: "news", label: NEWS_ROW}]; }
  function found(n) { return typeof n !== "number" || n < 1 ? "" : n === 1 ? "1 result" : n + " results"; }
  // a share's second step: three links and nothing else; a US, UK or Japan share has one, its stock page
  function actions(symbol) {
    var s = exact(symbol);
    if (s === null || !Addr) return [];
    if (isForeign(s)) return [{key: "open", label: OPEN_STOCK, href: stockHref(s)}];
    return [{key: "open", label: OPEN_STOCK, href: stockHref(s)}, {key: "size", label: POSITION_SIZE, href: href("research", {size: s})},
      {key: "buy", label: PRACTICE_BUY, href: href("portfolio", {account: "practice", buy: s})}];
  }

  // ---- asking --------------------------------------------------------------------------------------------------------------------------------
  function question(text) {
    if (typeof text !== "string") return {ok: false, message: EMPTY};
    var t = text.trim(), n = count(t);
    if (n < 1) return {ok: false, message: EMPTY};
    return n > MAX_ASK ? {ok: false, message: tooLong(n)} : {ok: true, text: t};
  }
  function ticker(symbol) { return exact(symbol); }
  function aboutNote(symbol) { var s = exact(symbol); return s === null ? null : "Asking about " + s; }
  // Which side a question goes to: the practice side only when the shell's account is exactly "practice" on a page that is not Replay (Replay is about another day, and its
  // question goes to the Live side with a line that says so).
  function context(account, routeId) {
    var replay = routeId === "replay", practice = account === "practice" && !replay;
    return {practice: practice, heading: practice ? PRACTICE_HEADING : LIVE_HEADING, replayNote: replay ? REPLAY_NOTE : null};
  }
  var STAND_IN = /^The engine answered with an error \(\d{3}\)\.$/;   // the client's own sentence for an answer with no words
  function failure(error) {
    var e = isObj(error) ? error : {}, s = e.status, msg = str(e.message);
    if (e.notSent === true) return NOT_SENT;
    if (typeof s === "number" && s >= 400 && s <= 499 && msg !== null && !STAND_IN.test(msg)) return msg;   // the engine refused in words: its words, unchanged
    return s === 0 ? NO_ANSWER : NOT_ANSWERED;
  }

  // ---- the answer -----------------------------------------------------------------------------------------------------------------------------
  // The engine's page names (its own list) and the destination each one opens. Live and practice name the account outright, so the shell's "stay in Practice" rule does not
  // carry the other account over.
  var TAB_PAGE = {"live": "portfolio", "portfolio": "portfolio", "demo": "portfolio", "practice": "portfolio", "research": "research", "tools": "research",
    "paper accounts": "strategy", "deals": "deals", "screener": "screener", "replay": "replay", "health": "health"};
  var TAB_ACCOUNT = {"live": "live", "portfolio": "live", "demo": "practice", "practice": "practice"};
  // One fixed link for the answers that have a page of their own.
  var PAGE_LINKS = {"ideas": ["Open AI research", "research"], "market_top": ["Open the Screener", "screener"], "followed_deals": ["Open Deals and orders", "deals"]};
  var KNOWN = {open_stock: 1, open_chart: 1, open_size: 1, open_tab: 1, show_health: 1, portfolio_summary: 1, ideas: 1, market_status: 1, market_summary: 1, market_top: 1,
    followed_deals: 1, news_today: 1, refused: 1, unknown: 1};

  function factRows(facts) {
    var out = [];
    (Array.isArray(facts) ? facts : []).forEach(function (f) {
      if (!isObj(f) || out.length >= MAX_FACTS) return;
      var label = str(f.label), value = str(f.value);
      if (label === null && value === null) return;
      out.push({label: label === null ? "" : label, value: value === null ? "" : value, tone: f.tone === "pos" || f.tone === "neg" ? f.tone : "", long: f.long === true});
    });
    return out;
  }
  function alternatives(list) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (m) {
      var sym = isObj(m) ? exact(m.symbol) : null;
      if (sym === null || out.length >= MAX_ALTERNATIVES) return;
      var name = str(m.name);
      out.push({label: name === null ? sym : sym + " · " + name, href: stockHref(sym)});
    });
    return out;
  }
  function answer(a, ctx) {
    if (!isObj(a) || typeof a.intent !== "string") return {state: "error", message: ERROR_TEXT};
    var c = isObj(ctx) ? ctx : {}, practice = c.practice === true, args = isObj(a.args) ? a.args : {};
    var intent = has.call(KNOWN, a.intent) ? a.intent : "unknown", say = str(a.say);
    var v = {state: "answer", intent: intent, heading: practice ? PRACTICE_HEADING : LIVE_HEADING, replayNote: str(c.replayNote), say: say === null ? NO_SAY : a.say,
      facts: factRows(a.facts), open: null, links: [], linksLabel: null, notes: [], news: null, loading: a.loading === true};
    if (intent === "open_stock" || intent === "open_chart" || intent === "open_size") {
      var sym = exact(args.ticker);
      if (sym !== null && isForeign(sym)) v.notes.push(FOREIGN_NOTE);
      if (sym !== null && isForeign(sym) && intent === "open_size") v.links = actions(sym).map(function (a) { return {label: a.label, href: a.href}; });   // no size is worked out for it: only its page
      else if (sym !== null) v.open = intent === "open_size" ? href("research", {size: sym}) : stockHref(sym);
      if (intent !== "open_size" && v.open !== null) { v.links = alternatives(args.alternatives); if (v.links.length) v.linksLabel = NOT_IT; }
    } else if (intent === "open_tab") {
      var tab = typeof args.tab === "string" && has.call(TAB_PAGE, args.tab) ? args.tab : null;
      if (tab !== null) v.open = href(TAB_PAGE[tab], has.call(TAB_ACCOUNT, tab) ? {account: TAB_ACCOUNT[tab]} : null);
    } else if (intent === "show_health") {
      v.open = href("health", null);
    } else if (intent === "portfolio_summary") {
      if (args.open === true) v.open = href("portfolio", {account: practice ? "practice" : "live"});
    } else if (has.call(PAGE_LINKS, intent)) {
      v.links = [{label: PAGE_LINKS[intent][0], href: href(PAGE_LINKS[intent][1], null)}];
    } else if (intent === "news_today") {
      var scope = args.scope === "market" || args.scope === "stock" ? args.scope : "portfolio", about = scope === "stock" ? exact(args.ticker) : null;
      if (scope !== "stock" || about !== null) v.news = {scope: scope, ticker: about};
    }
    // the engine writes "ollama" on a "not understood" even when no model was there to read the sentence, so the line is kept for the answers a model really chose
    if (a.via === "ollama" && intent !== "unknown" && intent !== "refused") v.notes.push(MODEL_NOTE);
    return v;
  }

  // the fixed row's answer: the same drawing as a question about the news, with the shell's own sentence in place of the engine's
  function newsAnswer(ctx) { return answer({intent: "news_today", args: {scope: "portfolio"}, say: NEWS_ROW + ".", via: "rules"}, ctx); }

  // ---- today's news -----------------------------------------------------------------------------------------------------------------------------
  function news(a) {
    if (!isObj(a) || !Array.isArray(a.items)) return {state: "error", message: NEWS_ERROR};
    var items = [];
    a.items.forEach(function (it) {
      if (!isObj(it) || str(it.title) === null || items.length >= MAX_NEWS) return;
      var link = typeof it.link === "string" && WEB.test(it.link) ? it.link : null;
      items.push({symbol: str(it.symbol), name: str(it.name), title: it.title, tag: it.tag === "positive" || it.tag === "negative" ? it.tag : "neutral", source: str(it.source),
        time: str(it.time_ist) === null ? null : it.time_ist + " IST", href: link});
    });
    var parts = (Array.isArray(a.speech_parts) ? a.speech_parts : []).filter(function (p) { return str(p) !== null; });
    if (!parts.length && str(a.speech) !== null) parts = [a.speech];
    return {state: items.length ? "ready" : "none", note: str(a.note) === null ? (items.length ? null : NEWS_NONE) : a.note, items: items, speech: parts};
  }
  function newsFailure(error) {
    var e = isObj(error) ? error : {}, s = e.status, msg = str(e.message);
    return {state: "error", message: typeof s === "number" && s >= 400 && s <= 499 && msg !== null && !STAND_IN.test(msg) ? msg : NEWS_ERROR};
  }

  // ---- voice: the parts that need no browser -----------------------------------------------------------------------------------------------------
  function readAloud(view) {
    if (!isObj(view)) return [];
    if (Array.isArray(view.speech)) return view.speech.filter(function (p) { return str(p) !== null; });
    return view.state === "answer" && str(view.say) !== null && view.say !== NO_SAY ? [view.say] : [];
  }
  function langOf(v) { return isObj(v) && typeof v.lang === "string" ? v.lang.toLowerCase().replace(/_/g, "-") : ""; }
  // Only a voice the browser marks as on the device is ever used (an online voice would send the text it reads, which can hold portfolio figures, to the browser's maker).
  function pickVoice(voices) {
    var local = (Array.isArray(voices) ? voices : []).filter(function (v) { return isObj(v) && v.localService === true && /^en(?:-|$)/.test(langOf(v)); });
    function first(test) { for (var i = 0; i < local.length; i++) if (test(langOf(local[i]))) return local[i]; return null; }
    return first(function (l) { return l === "en-in"; }) || first(function (l) { return l === "en-gb"; }) || first(function () { return true; });
  }
  function canListen(hasInput, secure) { return hasInput === true && secure === true; }
  // The listening states. One listen at a time: "start" does nothing while one is running. An error or an end with nothing heard goes back to idle; a blocked microphone is
  // its own state, so the page can keep the sentence up.
  function listen(state, event) {
    var e = isObj(event) ? event : {}, s = state === "listening" || state === "heard" || state === "blocked" || state === "failed" ? state : "idle";
    if (e.type === "start") return s === "listening" ? s : "listening";
    if (s !== "listening") return e.type === "stop" ? "idle" : s;
    if (e.type === "result") return str(e.text) === null ? s : "heard";
    if (e.type === "error") return e.code === "not-allowed" || e.code === "service-not-allowed" ? "blocked" : e.code === "aborted" ? "idle" : "failed";
    return e.type === "end" || e.type === "stop" ? "idle" : s;
  }
  function micError(code) {
    if (code === "aborted") return null;
    return typeof code === "string" && has.call(MIC_ERRORS, code) ? MIC_ERRORS[code] : MIC_FAILED;
  }

  publish("AskModel", Object.freeze({MIN_SEARCH: MIN_SEARCH, MAX_ASK: MAX_ASK, LISTEN_LANG: LISTEN_LANG,
    BUTTON: BUTTON, PLACEHOLDER: PLACEHOLDER, SEARCHING: SEARCHING, NO_MATCH: NO_MATCH, UNAVAILABLE: UNAVAILABLE, SEARCH_SCOPE: SEARCH_SCOPE, AS_TYPED: AS_TYPED, ASK_PREFIX: ASK_PREFIX,
    OPEN_STOCK: OPEN_STOCK, POSITION_SIZE: POSITION_SIZE, PRACTICE_BUY: PRACTICE_BUY, ACTIONS_NOTE: ACTIONS_NOTE, ASKING: ASKING, EMPTY: EMPTY, NO_ANSWER: NO_ANSWER,
    NOT_ANSWERED: NOT_ANSWERED, NOT_SENT: NOT_SENT, ERROR_TEXT: ERROR_TEXT, NO_SAY: NO_SAY, LIVE_HEADING: LIVE_HEADING, PRACTICE_HEADING: PRACTICE_HEADING, REPLAY_NOTE: REPLAY_NOTE,
    FOREIGN_NOTE: FOREIGN_NOTE, MODEL_NOTE: MODEL_NOTE, NOT_IT: NOT_IT, NEWS_LOADING: NEWS_LOADING, NEWS_NONE: NEWS_NONE, NEWS_ERROR: NEWS_ERROR, NEWS_NEW_TAB: NEWS_NEW_TAB,
    CLOSE: CLOSE, ANSWER_LABEL: ANSWER_LABEL, READ_ALOUD: READ_ALOUD, STOP_READING: STOP_READING, NO_VOICE: NO_VOICE, MIC_LABEL: MIC_LABEL, MIC_STOP: MIC_STOP, LISTENING: LISTENING,
    MIC_NOTICE: MIC_NOTICE, NO_SPEECH_INPUT: NO_SPEECH_INPUT, MIC_BLOCKED: MIC_BLOCKED, MIC_FAILED: MIC_FAILED,
    TITLE: TITLE, RESULTS: RESULTS, BACK: BACK, KIND_PAGE: KIND_PAGE, KIND_SHARE: KIND_SHARE, SHORTCUT: SHORTCUT, NEWS_ROW: NEWS_ROW, YOU_ASKED: YOU_ASKED, CLOSE_ANSWER: CLOSE_ANSWER,
    STOP_ALL: STOP_ALL, BUSY: BUSY, SWITCHED: SWITCHED, emptyRows: emptyRows, found: found, newsAnswer: newsAnswer,
    shareQuery: shareQuery, rows: rows, actions: actions, isForeign: isForeign, question: question, ticker: ticker, aboutNote: aboutNote, context: context, failure: failure,
    answer: answer, news: news, newsFailure: newsFailure, readAloud: readAloud, pickVoice: pickVoice, canListen: canListen, listen: listen, micError: micError}));
})();
