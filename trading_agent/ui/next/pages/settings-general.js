// The Alerts and Telegram, Watch list and sources, Daily emails and Appearance cards of Settings (stage 9, part C): their fixed markup, what each shows from the engine's own answers (through the settings
// model), the one compared signature of each Save, the confirmation of a save when the saved file is armed, and the words of the free email preview. This file sends nothing and reads nothing from the
// engine: settings.js makes the reads, the one guarded send and the preview request. Rules this file keeps:
//  - a secret (the webhook, the heartbeat address, the Telegram token, the chat id) is never drawn back: the card says Saved or Not set, a box for a new one starts empty and is read only when a Save is pressed,
//    and Remove is a pick that sends an empty text. A typed secret is in its box and nowhere else: it is not in the signature (only that something was typed), not in a confirmation, a message or a log;
//  - each card sends only the keys the person changed (the model works that out against the saved values); nothing typed sends nothing for that key; an old saved value that the engine would refuse is
//    shown as saved and is not sent again unless it is changed;
//  - what a card shows, and what its confirmation says, is in one signature (settings.js compares the reading before and after); the saved file's real-orders flags are in it too;
//  - the word for real orders is asked for in the existing confirmation (an empty box, the model's own word) when the model says the saved file is armed, and for nothing else;
//  - the email preview is the plain one (no written summary, so no paid service): the engine's subject and plain text are set as text in a pre element, nothing of the engine's HTML is used;
//  - Appearance sends nothing and keeps nothing: it only puts two classes on the dashboard frame (.shell) while this browser tab stays open;
//  - the markup written here is fixed text only; every engine text goes through textContent or a value (an element is found by its role, never by an engine text).
// ctx = {state, errors: {state}, busy, msgs: {alerts, watch, emails}, gen: {fields, touched, picks, removes}, pv: {busy, message, subject, text}}
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's own objects: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var Sec = link("Section", "../components/section.js"), M = link("SettingsModel", "./settings-model.js");

  var ALERTS = "st-alerts", WATCH = "st-watch", EMAILS = "st-emails", LOOK = "st-appearance";
  var CARDS = ["alerts", "watch", "emails", "checks"];   // (the fourth is the Tools card's own Save: the Claude step of the pre-market check; its words are drawn by settings-tools.js, its switch and Save are painted here)
  var TONES = ["profit", "loss", "warning", "none"];
  var NA = M.NA;
  var LOOK_NOTE = "This look lasts until you reload or close this tab. It is not saved anywhere.";
  var PREVIEW_NOTE = "A preview is free: it never writes the summary, so no paid service is used. It shows what is saved, not what you typed above.";
  var REAL_BODY = "Automatic trading and real Groww orders are on, or could not be confirmed off, so the engine asks for this word before it saves any setting, even one that has nothing to do with orders. Type the word to confirm.";

  // what the Telegram commands switch does once real orders are enabled: said on the card, and again in the confirmation of switching it on
  var TELEGRAM_WORDS = "Your Telegram chat can ask the agent questions and place practice orders. When real orders are enabled, a real order you review there can also be placed from the chat. The chat can also install a checked update of the agent, after you confirm there.";

  // the switches: the key a save writes, the card, the name the model reads it under, and the words (the page's own)
  var SWITCHES = [
    {key: "telegram_alerts", card: "alerts", name: "telegramAlerts", label: "Telegram alerts", help: "Every alert and daily email also goes to your Telegram chat. It needs the token and the chat id."},
    {key: "telegram_commands", card: "alerts", name: "telegramCommands", label: "Telegram commands", help: TELEGRAM_WORDS},
    {key: "bse_deals", card: "watch", name: "bse", label: "BSE deals", help: "Also read BSE bulk and block deals, besides NSE's."},
    {key: "flows_breadth", card: "watch", name: "flows", label: "FII/DII flows", help: "Show FII/DII flows and market breadth in the morning email."},
    {key: "tradingview_screener", card: "watch", name: "tradingview", label: "TradingView columns", help: "Extra columns on the Screener, from an unofficial TradingView source that restricts automated use."},
    {key: "digest_morning_on", card: "emails", name: "morningOn", label: "Morning email", help: "Sent before the market opens on trading days."},
    {key: "digest_evening_on", card: "emails", name: "eveningOn", label: "Evening email", help: "Sent after the market closes on trading days."},
    {key: "digest_bulletin", card: "emails", name: "bulletin", label: "Evening bulletin", help: "The evening email also carries index levels, world markets and a concept of the day."},
    {key: "digest_charts", card: "emails", name: "charts", label: "Charts", help: "Include the chart pictures in the bulletin."},
    {key: "integration_claude", card: "checks", name: "claude", label: "Include one tiny Claude call in the pre-market check", help: "The check always reads the public services. With this on, each check also makes one tiny paid Claude call, to see that the Claude key works."}
  ];
  // the secrets: the box, what it is called, what removing it sends
  var SECRETS = [
    {name: "webhook", key: "notify_webhook_url", label: "Webhook", help: "Any chat or automation address. It receives each alert as text. Its path is a secret.", noun: "webhook"},
    {name: "heartbeat", key: "heartbeat_url", label: "Heartbeat address", help: "The watch service pings it every minute, so a monitoring site can email you if the pings stop. Its path is a secret.", noun: "heartbeat address"},
    {name: "token", key: "telegram_bot_token", label: "Telegram bot token", help: "From BotFather. It looks like 123456789:AA and then letters.", noun: "Telegram token"},
    {name: "chat", key: "telegram_chat_id", label: "Telegram chat id", help: "A number, or @ and the name of your channel.", noun: "Telegram chat id"}
  ];
  // the words of each key in the summary line and in the confirmation
  var NAMES = [{key: "notify_email_to", name: "email address"}, {key: "watch_investors", name: "investors"}, {key: "watch_source", name: "disclosures source"}, {key: "digest_morning", name: "morning time"},
    {key: "digest_evening", name: "evening time"}, {key: "digest_writer", name: "summary writer"}];
  var FIELDS = [{card: "alerts", names: ["email", "webhook", "heartbeat", "token", "chat"]}, {card: "watch", names: ["investors", "source"]}, {card: "emails", names: ["morning", "evening", "writer"]}];

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function tone(t) { return TONES.indexOf(t) >= 0 ? t : "none"; }
  function isBool(v) { return v === true || v === false; }
  function switchOf(key) { return SWITCHES.filter(function (s) { return s.key === key; }).pop(); }
  function secretOf(name) { return SECRETS.filter(function (s) { return s.name === name; }).pop(); }
  function secretByKey(key) { return SECRETS.filter(function (s) { return s.key === key; }).pop(); }
  function nameOf(key) { var n = NAMES.filter(function (x) { return x.key === key; }).pop(); return n === undefined ? null : n.name; }

  // ---- fixed markup ---------------------------------------------------------------------------------------------------------------------------------
  function gateHtml(prefix, inner) {
    return '<p class="st-fail" data-role="' + prefix + '-error" hidden></p><button type="button" class="st-retry" data-retry="st-' + prefix + '" hidden>Try again</button>' +
      '<div data-role="' + prefix + '-live">' + inner + '</div><p class="st-msg" data-role="' + prefix + '-message"></p>';
  }
  function textBox(field, label, help, kind) {
    var tag = kind === "area" ? '<textarea class="st-input st-area" rows="5" ' : '<input type="' + (kind === "secret" ? "password" : "text") + '" class="st-input" ';
    return '<div class="st-field"><label class="st-label" for="st-f-' + field + '">' + label + '</label><p class="st-help" id="st-h-' + field + '">' + help + "</p>" + tag + 'id="st-f-' + field + '" data-field="' + field + '" autocomplete="off" spellcheck="false" aria-describedby="st-h-' + field + '"' +
      (kind === "area" ? "></textarea>" : kind === "time" ? ' maxlength="5" inputmode="numeric">' : ' maxlength="300">') + "</div>";
  }
  function selectBox(field, label, help) {
    return '<div class="st-field st-wide"><label class="st-label" for="st-f-' + field + '">' + label + '</label><p class="st-help" id="st-h-' + field + '">' + help + '</p><select class="st-input st-select" id="st-f-' + field + '" data-field="' + field + '" aria-describedby="st-h-' + field + ' st-full-' + field + '"></select>' +
      '<p class="st-full" id="st-full-' + field + '" data-role="' + field + '-full"></p></div>';   // (the chosen option's whole label as wrapped text: a closed select on a phone can cut it)
  }
  function secretHtml(s) {
    return '<div class="st-field"><label class="st-label" for="st-f-' + s.name + '">' + s.label + '</label><p class="st-help" id="st-h-' + s.name + '">' + s.help + '</p><p class="st-now" id="st-n-' + s.name + '" data-role="' + s.name + '-now"></p>' +
      '<input type="password" class="st-input" id="st-f-' + s.name + '" data-field="' + s.name + '" autocomplete="new-password" spellcheck="false" maxlength="300" aria-describedby="st-h-' + s.name + " st-n-" + s.name + '">' +
      '<button type="button" class="st-back st-remove" data-remove="' + s.name + '" aria-pressed="false" aria-describedby="st-n-' + s.name + '">Remove ' + s.noun + '</button><p class="st-sg-will" data-role="will-' + s.name + '" aria-live="polite"></p></div>';
  }
  function switchHtml(s) {
    var k = s.key;
    return '<div class="st-field"><p class="st-label" id="st-sl-' + k + '">' + s.label + '</p><p class="st-help" id="st-sh-' + k + '">' + s.help + '</p><p class="st-now" id="st-ss-' + k + '" data-role="saved-' + k + '"></p>' +
      '<div class="st-sg-pick" role="group" aria-labelledby="st-sl-' + k + '" aria-describedby="st-sh-' + k + " st-ss-" + k + " st-sw-" + k + '">' +
      '<button type="button" class="st-sgb" data-sw="' + k + '" data-want="on" aria-pressed="false">On</button><button type="button" class="st-sgb" data-sw="' + k + '" data-want="off" aria-pressed="false">Off</button></div>' +
      '<p class="st-sg-will" id="st-sw-' + k + '" data-role="will-' + k + '" aria-live="polite"></p>' + (k === "tradingview_screener" ? '<p class="st-note" data-role="tradingview-note"></p>' : "") + "</div>";
  }
  function switchesOf(card) { return SWITCHES.filter(function (s) { return s.card === card; }).map(switchHtml).join(""); }
  function tail(card, saveLabel) {
    return '<p class="st-why" data-role="' + card + '-problems" aria-live="polite"></p><p class="st-line" data-role="' + card + '-summary" aria-live="polite"></p>' +
      '<div class="st-actions"><button type="button" class="st-save" data-action="' + card + '-save">' + saveLabel + "</button></div>";
  }
  function alertsBody() {
    return gateHtml("alerts", '<p class="st-lead">Where alerts go. A secret is never shown again: a box left empty keeps what is saved. This card has its own Save.</p><div class="st-fields">' +
      textBox("email", "Email address for alerts", "One address. The engine checks it when you save.", "text") + SECRETS.map(secretHtml).join("") + switchesOf("alerts") + "</div>" + tail("alerts", "Save alerts"));
  }
  function watchBody() {
    return gateHtml("watch", '<p class="st-lead">What the watch follows. This card has its own Save.</p><div class="st-fields">' +
      textBox("investors", "Investors to follow", "One name per line, at most " + M.MAX_INVESTORS + ".", "area") + selectBox("source", "Disclosures source", "Where the deals and filings come from. The choices are the engine's.") +
      switchesOf("watch") + "</div>" + tail("watch", "Save watch list"));
  }
  function emailsBody() {
    return gateHtml("emails", '<p class="st-lead">The morning and evening emails. Times are IST. This card has its own Save.</p><p class="st-note" data-role="emails-channel"></p><div class="st-fields">' +
      switchesOf("emails") +
      textBox("morning", "Morning email time (IST)", "Hours and minutes, for example 09:00.", "time") + textBox("evening", "Evening email time (IST)", "Hours and minutes, for example 15:45.", "time") +
      selectBox("writer", "Summary writer", "Who writes the summary line. The choices are the engine's.") + "</div>" + tail("emails", "Save daily emails")) +
      '<div class="st-preview"><h3 class="st-sub">Preview</h3><p class="st-note" data-role="preview-note"></p><div class="st-actions"><button type="button" class="st-back" data-action="preview-morning">Preview morning</button>' +
      '<button type="button" class="st-back" data-action="preview-evening">Preview evening</button></div><p class="st-line" data-role="preview-message" aria-live="polite"></p>' +
      '<p class="st-label" data-role="preview-subject"></p><pre class="st-pre" data-role="preview-text" tabindex="0" aria-label="The email as plain text"></pre></div>';
  }
  function lookGroup(which, label, a, b) {
    return '<div class="st-field"><p class="st-label" id="st-lk-' + which + '">' + label + '</p><div class="st-sg-pick" role="group" aria-labelledby="st-lk-' + which + '">' +
      '<button type="button" class="st-sgb" data-look="' + which + '" data-want="' + a.value + '" aria-pressed="false">' + a.label + '</button><button type="button" class="st-sgb" data-look="' + which + '" data-want="' + b.value + '" aria-pressed="false">' + b.label + "</button></div></div>";
  }
  function lookBody() {
    return '<p class="st-lead">How this tab looks. It changes nothing in the engine and sends nothing.</p><div class="st-fields">' + lookGroup("size", "Text size", {value: "normal", label: "Normal"}, {value: "large", label: "Large"}) +
      lookGroup("density", "Table rows", {value: "comfortable", label: "Comfortable"}, {value: "compact", label: "Compact"}) + '</div><p class="st-line" data-role="look-now" aria-live="polite"></p><p class="st-note" data-role="look-note"></p>';
  }
  // the Claude step of the pre-market check: its switch, its summary and its own Save (the Tools card draws the rest around it)
  function checksBlock() { return '<div class="st-fields">' + switchesOf("checks") + "</div>" + tail("checks", "Save this setting") + '<p class="st-msg" data-role="checks-message" aria-live="polite"></p>'; }
  function cardHtml(id) {
    if (id === ALERTS) return Sec.html({id: ALERTS, title: "Alerts and Telegram", state: "ready", body: alertsBody()});
    if (id === WATCH) return Sec.html({id: WATCH, title: "Watch list and sources", state: "ready", body: watchBody()});
    if (id === EMAILS) return Sec.html({id: EMAILS, title: "Daily emails", state: "ready", body: emailsBody()});
    if (id === LOOK) return Sec.html({id: LOOK, title: "Appearance", state: "ready", body: lookBody()});
    return "";
  }

  // ---- small helpers: every engine text goes through setText or a value -----------------------------------------------------------------------------------
  // Each painting looks the page's elements up once: ix = the elements that carry a role, a field, a switch, a removal, a look or an action, with those names. (One read of the page for a whole drawing.)
  function index(root) {
    var items = [];
    root.querySelectorAll("[data-role], [data-field], [data-sw], [data-remove], [data-look], [data-action], [data-retry]").forEach(function (el) {
      items.push({el: el, role: el.getAttribute("data-role"), field: el.getAttribute("data-field"), sw: el.getAttribute("data-sw"), remove: el.getAttribute("data-remove"), look: el.getAttribute("data-look"), act: el.getAttribute("data-action"), retry: el.getAttribute("data-retry")});
    });
    return {items: items};
  }
  function pick1(ix, test) { var m = ix.items.filter(test).pop(); return m === undefined ? null : m.el; }
  function one(ix, role) { return pick1(ix, function (x) { return x.role === role; }); }
  function field(ix, name) { return pick1(ix, function (x) { return x.field === name; }); }
  function action(ix, name) { return pick1(ix, function (x) { return x.act === name; }); }
  function removeBtn(ix, name) { return pick1(ix, function (x) { return x.remove === name; }); }
  function retryBtn(ix, id) { return pick1(ix, function (x) { return x.retry === id; }); }
  function manyOf(ix, test) { return ix.items.filter(test).map(function (x) { return x.el; }); }
  function setText(ix, role, text) { var n = one(ix, role); if (n) n.textContent = typeof text === "string" ? text : ""; }
  function setHidden(n, hide) { if (!n) return; if (hide) n.setAttribute("hidden", ""); else n.removeAttribute("hidden"); }
  function setOff(n, off) { if (n) n.disabled = off === true; }
  function paintGate(ix, prefix, ready, error) {
    var fail = one(ix, prefix + "-error"), live = one(ix, prefix + "-live"), retry = retryBtn(ix, "st-" + prefix);
    if (fail) fail.textContent = error === null ? "Reading this from the engine…" : "Could not load this. " + error;
    setHidden(fail, ready);
    setHidden(retry, ready || error === null);
    setHidden(live, !ready);
  }
  function paintMessage(ix, role, msg) {
    var n = one(ix, role);
    if (!n) return;
    n.textContent = isObj(msg) && typeof msg.text === "string" ? msg.text : "";
    n.setAttribute("data-tone", isObj(msg) ? tone(msg.tone) : "none");
  }

  // ---- what the person typed, and the saved positions --------------------------------------------------------------------------------------------------------
  // the boxes' texts, as a list of {name, value} (a secret is read here and goes nowhere but to the model's change list and to the sending service)
  function fieldsOf(root) {
    var out = [];
    if (root === null || root === undefined) return out;
    root.querySelectorAll("[data-field]").forEach(function (n) { var name = n.getAttribute("data-field"); if (cardOfField(name) !== null && typeof n.value === "string") out.push({name: name, value: n.value}); });
    return out;
  }
  function textOf(list, name) { var f = (Array.isArray(list) ? list : []).filter(function (x) { return isObj(x) && x.name === name; }).pop(); return f === undefined || typeof f.value !== "string" ? undefined : f.value; }
  // a typed secret does not stay in its box after an answer
  function clearSecrets(root) {
    if (root === null || root === undefined) return;
    root.querySelectorAll("[data-field]").forEach(function (n) { if (secretOf(n.getAttribute("data-field")) !== undefined) n.value = ""; });
  }
  // true when a secret box holds any text (nothing of it is read out: only whether there is some)
  function hasTypedSecret(root) {
    return fieldsOf(root).some(function (f) { return secretOf(f.name) !== undefined && f.value !== ""; });
  }
  function cardOfField(name) { var f = FIELDS.filter(function (x) { return x.names.indexOf(name) >= 0; }).pop(); return f === undefined ? null : f.card; }
  function fieldsOfCard(card) { var f = FIELDS.filter(function (x) { return x.card === card; }).pop(); return f === undefined ? [] : f.names; }
  function switchKeys() { return SWITCHES.map(function (s) { return s.key; }); }
  function secretNames() { return SECRETS.map(function (s) { return s.name; }); }
  function cardOfSwitch(key) { var s = switchOf(key); return s === undefined ? null : s.card; }
  function cardOfSecret(name) { return secretOf(name) === undefined ? null : "alerts"; }
  // the engine's saved position of a switch: true, false, or null (not known)
  function savedIn(view, key) {
    var v = key === "telegram_alerts" ? view.telegramAlerts : key === "telegram_commands" ? view.telegramCommands : key === "bse_deals" ? view.bse : key === "flows_breadth" ? view.flows : key === "tradingview_screener" ? view.tradingview.value :
      key === "digest_morning_on" ? view.morningOn : key === "digest_evening_on" ? view.eveningOn : key === "digest_bulletin" ? view.bulletin : key === "digest_charts" ? view.charts : key === "integration_claude" ? view.claude : null;
    return isBool(v) ? v : null;
  }
  function savedSwitch(state, key) {
    var card = cardOfSwitch(key);
    return card === "alerts" ? savedIn(M.alerts(state), key) : card === "watch" ? savedIn(M.watch(state), key) : card === "emails" ? savedIn(M.emails(state), key) : card === "checks" ? savedIn(checksView(state), key) : null;
  }
  // what the Claude step's card shows: the saved switch and whether the saved file is armed (nothing about the stop: a save of this switch is allowed while trading is stopped)
  function checksView(state) { var c = M.checks(state, null); return {claude: c.claude, needsReal: c.needsReal}; }
  // is a secret saved? (only the engine's own word decides)
  function secretIn(a, name) {
    return name === "webhook" ? a.webhook === "A webhook is saved" : name === "heartbeat" ? a.heartbeat === "Saved" : name === "token" ? a.token === "Saved" : name === "chat" ? a.chat === "Saved" : false;
  }
  function savedSecret(state, name) { return secretIn(M.alerts(state), name); }
  function pickOf(gen, key) { var p = gen.picks.filter(function (x) { return x.key === key; }).pop(); return p === undefined ? undefined : p.want; }
  // the entered values the model reads: a box counts only when the person typed in it (an untouched box is what is saved)
  function entered(card, gen) {
    var touched = Array.isArray(gen.touched) ? gen.touched : [], removes = Array.isArray(gen.removes) ? gen.removes : [];
    function typed(name) { return touched.indexOf(name) >= 0 ? textOf(gen.fields, name) : undefined; }
    function secret(name) { return textOf(gen.fields, name); }
    function rm(name) { return removes.indexOf(name) >= 0; }
    if (card === "alerts") {
      return {email: typed("email"), webhook: secret("webhook"), heartbeat: secret("heartbeat"), token: secret("token"), chat: secret("chat"), webhookRemove: rm("webhook"), heartbeatRemove: rm("heartbeat"), tokenRemove: rm("token"), chatRemove: rm("chat"),
        telegramAlerts: pickOf(gen, "telegram_alerts"), telegramCommands: pickOf(gen, "telegram_commands")};
    }
    if (card === "watch") return {investors: typed("investors"), source: typed("source"), bse: pickOf(gen, "bse_deals"), flows: pickOf(gen, "flows_breadth"), tradingview: pickOf(gen, "tradingview_screener")};
    if (card === "checks") return {claude: pickOf(gen, "integration_claude")};
    return {morningOn: pickOf(gen, "digest_morning_on"), eveningOn: pickOf(gen, "digest_evening_on"), bulletin: pickOf(gen, "digest_bulletin"), charts: pickOf(gen, "digest_charts"), morning: typed("morning"), evening: typed("evening"), writer: typed("writer")};
  }
  var EMPTY_GEN = {fields: [], touched: [], picks: [], removes: []};
  function genOf(ctx) { return isObj(ctx.gen) ? ctx.gen : EMPTY_GEN; }

  // ---- the model of one card: the view, what would be sent, what is wrong, and what the card says about it --------------------------------------------------------
  // the words of what would change (a secret is "removed" or "new value", never its text)
  function describe(pairs) {
    return pairs.map(function (p) {
      var sw = switchOf(p.key), sec = secretByKey(p.key), nm = nameOf(p.key);
      if (sec !== undefined) return sec.noun + (p.value === "" ? ": removed" : ": new value");
      if (sw !== undefined) return sw.label + (p.value === true ? ": on" : ": off");
      return nm === null ? p.key : nm;
    });
  }
  // a typed secret is only ever a flag in the signature (that something was typed), never its text
  function maskedChanges(pairs) { return pairs.map(function (p) { return secretByKey(p.key) !== undefined ? [p.key, p.value === "" ? "remove" : "typed"] : [p.key, p.value]; }); }
  function secretsTyped(gen) {
    return SECRETS.map(function (s) { var t = textOf(gen.fields, s.name); return t === undefined ? "" : t.trim(); }).join("\n");   // (held in memory for the comparison only: never shown, logged or put in the signature)
  }
  function model(card, ctx) {
    var state = ctx.state, gen = genOf(ctx), e = entered(card, gen), view, res;
    if (!isObj(state)) return {available: false, can: false, why: "The engine's settings could not be read.", changes: {}, problems: [], summary: "", needsReal: false, sig: "[]", hold: "", list: ""};
    if (card === "alerts") { view = M.alerts(state); res = M.alertsChanges(state, e); }
    else if (card === "watch") { view = M.watch(state); res = M.watchChanges(state, e); }
    else if (card === "checks") { view = checksView(state); res = M.checksChanges(state, e); }
    else { view = M.emails(state); res = M.emailsChanges(state, e); }
    var pairs = M.pairs(res.changes), problems = Array.isArray(res.problems) ? res.problems.slice() : [], list = describe(pairs).join(", ");
    var st = isObj(state.settings) ? state.settings : {};
    var summary = res.count === 0 ? "Nothing is changed." : "Will change when you save: " + list + ".";
    var sig = JSON.stringify([card, view, maskedChanges(pairs), problems, [st.real_orders_persisted, st.auto_trade_persisted, st.auto_trade_mixed, st.mode], state.live_orders, switchesTelegramOn(pairs) ? TELEGRAM_WORDS : ""]);
    return {available: true, shown: view, changes: res.changes, count: res.count, problems: problems, bad: Array.isArray(res.bad) ? res.bad : [], summary: summary, list: list, needsReal: view.needsReal === true, can: res.count > 0 && problems.length === 0,
      why: problems.length > 0 ? problems.join(" ") : "nothing is changed.", sig: sig, hold: secretsTyped(gen)};
  }
  function onOff(v) { return v === true ? "On" : v === false ? "Off" : "Not known"; }
  // is Telegram commands being switched on (from off, or from not known)? Switching it off is the safer change and is never confirmed
  function switchesTelegramOn(pairs) { return pairs.some(function (p) { return p.key === "telegram_commands" && p.value === true; }); }
  // the confirmations: the one for the Telegram commands switch (only when it is switched on; its sentence is what the card said), then, only when the saved file is armed: the model's own word, a box that starts empty, and Stop inside (no 'emergency' option is ever given)
  function asks(card, gm, ctx) {
    var tg = switchesTelegramOn(M.pairs(gm.changes)), list = [];
    if (gm.needsReal !== true) {
      return tg ? [{key: "telegram", options: {title: "Switch Telegram commands on?", body: TELEGRAM_WORDS, rows: [{label: "Changing", value: gm.list}], typed: null, confirmLabel: "Switch Telegram commands on"}}] : list;
    }
    var rows = [{label: "Real orders (saved file or running engine)", value: onOff(M.realOrders(ctx.state))}, {label: "Changing", value: gm.list}];
    if (tg) rows.push({label: "Telegram commands", value: TELEGRAM_WORDS});   // (one confirmation only: the word REAL is asked in it)
    return [{key: "real", options: {title: "Save while real orders may be placed by the agent?", body: REAL_BODY, rows: rows, typed: M.dialogFor("real", ctx.stopView).typed, confirmLabel: "Save with real orders"}}];
  }

  // ---- painting -----------------------------------------------------------------------------------------------------------------------------------------
  function selectOptions(el, list, current) {
    var built = list.map(function (o) { return o.value; }).join("\n");
    if (el.getAttribute("data-built") !== built || el.querySelectorAll("option").length !== list.length) {
      el.innerHTML = list.map(function () { return "<option></option>"; }).join("");   // (fixed markup only: one empty option for each choice; the words are put in below)
      el.setAttribute("data-built", built);
    }
    var q = list.slice();
    el.querySelectorAll("option").forEach(function (o) { var c = q.shift(); if (c !== undefined) { o.setAttribute("value", c.value); o.textContent = c.label; } });
    if (typeof current === "string") el.value = current;
  }
  // the chosen option's whole label, printed under the select as plain wrapped text (the option texts are untouched)
  function showChosen(ix, name, el, list) {
    var chosen = el !== null && el !== undefined ? list.filter(function (o) { return o.value === el.value; }).pop() : undefined;
    setText(ix, name + "-full", chosen === undefined ? "" : chosen.label);
  }
  function fillText(ix, name, saved, touched) {
    var n = field(ix, name);
    if (n !== null && touched.indexOf(name) < 0 && n.value !== saved) n.value = saved;
  }
  function paintSwitch(ix, s, saved, gen, off, blocked) {
    var pick = pickOf(gen, s.key), shown = pick === undefined ? saved : pick;
    setText(ix, "saved-" + s.key, "Saved: " + onOff(saved));
    setText(ix, "will-" + s.key, pick === undefined ? (saved === null ? "Not known. Nothing changes for this one unless you pick On or Off." : "") : pick ? "Will be switched on when you save." : "Will be switched off when you save.");
    manyOf(ix, function (x) { return x.sw === s.key; }).forEach(function (b) {
      var on = b.getAttribute("data-want") === "on";
      b.setAttribute("aria-pressed", shown === on ? "true" : "false");
      setOff(b, off || blocked);
    });
  }
  function paintCard(ix, card, ctx, sm) {
    var gen = genOf(ctx), off = ctx.busy !== null, touched = Array.isArray(gen.touched) ? gen.touched : [], v = sm.shown;
    SWITCHES.filter(function (s) { return s.card === card; }).forEach(function (s) { paintSwitch(ix, s, savedIn(v, s.key), gen, off, s.key === "tradingview_screener" && v.tradingview.disabled === true); });
    setText(ix, card + "-summary", sm.summary); setText(ix, card + "-problems", sm.problems.join(" "));
    setOff(action(ix, card + "-save"), off || sm.can !== true);
    fieldsOfCard(card).forEach(function (name) { var box = field(ix, name); if (box) box.setAttribute("aria-invalid", sm.bad.indexOf(name) >= 0 ? "true" : "false"); });   // a box whose text holds a character that cannot be seen is named to a screen reader too
    if (card === "alerts") {
      fillText(ix, "email", v.email, touched);
      var removes = Array.isArray(gen.removes) ? gen.removes : [];
      SECRETS.forEach(function (s) {
        var saved = secretIn(v, s.name), gone = removes.indexOf(s.name) >= 0, box = field(ix, s.name), rm = removeBtn(ix, s.name);
        setText(ix, s.name + "-now", "Now: " + (s.name === "webhook" ? v.webhook : s.name === "heartbeat" ? v.heartbeat : s.name === "token" ? v.token : v.chat));
        setText(ix, "will-" + s.name, gone ? "Will be removed when you save." : "");
        if (rm) { rm.setAttribute("aria-pressed", gone ? "true" : "false"); setOff(rm, off || !saved); }
        if (box) { if (gone && box.value !== "") box.value = ""; setOff(box, off || gone); }
      });
      setOff(field(ix, "email"), off);
    } else if (card === "watch") {
      fillText(ix, "investors", v.investorsText, touched);
      var sel = field(ix, "source"), savedSource = v.source === NA ? "" : v.source;
      if (sel) { selectOptions(sel, v.sources, touched.indexOf("source") >= 0 && typeof sel.value === "string" ? sel.value : savedSource); showChosen(ix, "source", sel, v.sources); }
      setText(ix, "tradingview-note", v.tradingview.note);
      setOff(field(ix, "investors"), off); setOff(sel, off);
    } else if (card === "emails") {
      setText(ix, "emails-channel", v.channel);
      fillText(ix, "morning", v.morning === NA ? "" : v.morning, touched); fillText(ix, "evening", v.evening === NA ? "" : v.evening, touched);
      var w = field(ix, "writer");
      if (w) { selectOptions(w, v.writers, touched.indexOf("writer") >= 0 && typeof w.value === "string" ? w.value : (v.writer === NA ? "" : v.writer)); showChosen(ix, "writer", w, v.writers); }
      setOff(field(ix, "morning"), off); setOff(field(ix, "evening"), off); setOff(w, off);
    }
  }
  function paintPreview(ix, pv) {
    var p = isObj(pv) ? pv : {};
    setText(ix, "preview-note", PREVIEW_NOTE);
    paintMessage(ix, "preview-message", p.message);
    setText(ix, "preview-subject", p.subject); setText(ix, "preview-text", p.text);
    ["morning", "evening"].forEach(function (k) { setOff(action(ix, "preview-" + k), p.busy === true); });
  }
  function paint(root, ctx, looked) {
    var ready = isObj(ctx.state), ix = looked === undefined ? index(root) : looked;   // (settings.js may hand over the one look at the page that it made for the Tools card too)
    CARDS.forEach(function (card) {
      paintGate(ix, card, ready, ctx.errors.state);
      paintMessage(ix, card + "-message", card === "alerts" ? ctx.msgs.alerts : card === "watch" ? ctx.msgs.watch : card === "emails" ? ctx.msgs.emails : ctx.msgs.checks);
      if (ready) paintCard(ix, card, ctx, model(card, ctx));
    });
    paintPreview(ix, ctx.pv);
    paintLook(root, ix);
  }

  // ---- Appearance: two classes on the dashboard frame, nothing else -------------------------------------------------------------------------------------------
  var LOOK_CLASSES = [{which: "size", want: "large", cls: "look-large", word: "Large"}, {which: "size", want: "normal", cls: "", word: "Normal"}, {which: "density", want: "compact", cls: "look-compact", word: "Compact"}, {which: "density", want: "comfortable", cls: "", word: "Comfortable"}];
  function shellOf(root) { return root !== null && root !== undefined && typeof root.closest === "function" ? root.closest(".shell") : null; }
  function classesOf(n) { return String(n.getAttribute("class") || "").split(/\s+/).filter(function (x) { return x !== ""; }); }
  function look(root) {
    var shell = shellOf(root);
    if (shell === null) return {available: false, size: "normal", density: "comfortable"};
    var c = classesOf(shell);
    return {available: true, size: c.indexOf("look-large") >= 0 ? "large" : "normal", density: c.indexOf("look-compact") >= 0 ? "compact" : "comfortable"};
  }
  // a press on one choice: its class goes on (or off, for the plain choice) and the other class of the pair is left as it is; only the two classes of this card are ever touched
  function setLook(root, which, want) {
    var shell = shellOf(root), pair = LOOK_CLASSES.filter(function (x) { return x.which === which; }), pick = pair.filter(function (x) { return x.want === want; }).pop();
    if (shell === null || pick === undefined) return false;
    var mine = pair.map(function (x) { return x.cls; }).filter(function (x) { return x !== ""; });
    var kept = classesOf(shell).filter(function (x) { return mine.indexOf(x) < 0; });
    shell.setAttribute("class", kept.concat(pick.cls === "" ? [] : [pick.cls]).join(" "));
    return true;
  }
  function paintLook(root, ix) {
    var l = look(root), size = LOOK_CLASSES.filter(function (x) { return x.which === "size" && x.want === l.size; }).pop(), dens = LOOK_CLASSES.filter(function (x) { return x.which === "density" && x.want === l.density; }).pop();
    setText(ix, "look-note", LOOK_NOTE);
    setText(ix, "look-now", l.available ? "Text size: " + size.word + ". Table rows: " + dens.word + "." : "Not available: this page is not inside the dashboard frame.");
    manyOf(ix, function (x) { return x.look !== null; }).forEach(function (b) {
      var which = b.getAttribute("data-look"), now = which === "size" ? l.size : l.density;
      b.setAttribute("aria-pressed", b.getAttribute("data-want") === now ? "true" : "false");
      setOff(b, !l.available);
    });
  }

  // ---- the preview's words ---------------------------------------------------------------------------------------------------------------------------------
  // what a preview answer says: {ok, subject, text} for an email, or {ok: false, tone, text} in the engine's own words (nothing is saved by a preview, so nothing says it may have been)
  function previewShown(answer) {
    if (isObj(answer) && typeof answer.subject === "string" && typeof answer.text === "string") return {ok: true, subject: answer.subject, text: answer.text, message: {text: "The email preview is ready.", tone: "none"}};
    return {ok: false, subject: "", text: "", message: {text: "The engine answered, but this page did not understand the answer. Nothing is saved by a preview.", tone: "warning"}};
  }
  function previewFailed(x) {
    var s = isObj(x) && typeof x.status === "number" ? x.status : 0, words = isObj(x) && typeof x.message === "string" && x.message.trim() !== "" ? x.message : null;
    var text = s >= 200 && s < 300 ? "The engine's answer could not be read. Nothing is saved by a preview."
      : s === 0 && isObj(x) && x.notSent === true ? "Nothing was sent: " + (words === null ? "that preview cannot be sent." : words)
      : s === 0 ? (words === null ? "The engine could not be reached." : words) + " Nothing is saved by a preview."
      : words === null ? "The engine refused, without saying why (" + s + ")." : words;
    return {ok: false, subject: "", text: "", message: {text: text, tone: "warning"}};
  }

  publish("SettingsGeneral", Object.freeze({ALERTS: ALERTS, WATCH: WATCH, EMAILS: EMAILS, LOOK: LOOK, CARDS: CARDS, cardHtml: cardHtml, checksBlock: checksBlock, paint: paint, index: index, model: model, asks: asks, fieldsOf: fieldsOf, clearSecrets: clearSecrets, hasTypedSecret: hasTypedSecret, cardOfField: cardOfField, fieldsOfCard: fieldsOfCard,
    switchKeys: switchKeys, secretNames: secretNames, cardOfSwitch: cardOfSwitch, cardOfSecret: cardOfSecret, savedSwitch: savedSwitch, savedSecret: savedSecret, look: look, setLook: setLook, previewShown: previewShown, previewFailed: previewFailed}));
})();
