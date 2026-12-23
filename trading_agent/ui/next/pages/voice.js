// Voice (stage 9b, part 3, calls P9 and P10): the one file of the dashboard that names the browser's two speech interfaces. Nothing else may (a scan of the shell's files holds
// that), and this file names no engine address, sends nothing and keeps nothing.
//  - Listening is the browser's own speech input (SpeechRecognition, or its webkit name). The browser records and turns the sound into words; most browsers send the recording
//    to their maker to do that. This file never touches the sound: it is handed words, and hands them on to the dialog, which asks them through the one question path.
//    One listen of one sentence at a time, in Indian English. It is offered only where the browser has speech input and the page is on a secure address. It stops when the
//    dialog says so and when the tab is hidden. No key starts it.
//  - Reading aloud is the browser's own speechSynthesis, and only with a voice the browser marks as on the device (localService === true): an online voice would send the text
//    it reads, which can hold portfolio figures, to the browser's maker. The model picks the voice (Indian English, then British, then any English); with none, nothing is read.
//    Nothing is ever read by itself: read() is called by a press on "Read aloud" and by nothing else.
// The model (ask-model.js) holds every choice that needs no browser: which voice, the listening states, the sentence for each microphone error.
// create(env) is for tests, with stand-in objects. env: {win, doc}.
//   canListen()                      true only with speech input on a secure page
//   listen({change(state, message), heard(text)})   starts one listen; false when one is running or it cannot start. change is told each state ("listening", "heard", "idle",
//                                    "blocked", "failed") with the sentence to show, or null; heard is given the words, once
//   stopListening()                  ends the listen that is running; what it had heard is dropped
//   canRead()                        true when an on-device English voice is there
//   read(texts, done)                reads the texts in order with that voice; false when it cannot. done is called once, when the reading ended or was stopped
//   stopReading() / reading()        stops the reading that is running; whether one is running
//   onVoices(f)                      f is called when the browser's list of voices changes (it often arrives after the page); returns a function that stops the calls
(function () {
  "use strict";
  //#region registration
  // The only code in this file that touches the browser's window: it finds the scripts this file uses and puts this file where the others find it.
  var isNode = typeof module !== "undefined" && module.exports;
  function link(name, nodePath) { return isNode ? require(nodePath) : (window.IDEV ? window.IDEV[name] : undefined); }
  function publish(name, api) { if (isNode) module.exports = api; if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV[name] = api; } }
  //#endregion registration
  var Model = link("AskModel", "./ask-model.js");

  function create(env) {
    var win = env && env.win ? env.win : null, doc = env && env.doc ? env.doc : null;
    var rec = null, state = "idle", turn = 0, speaking = false, whenDone = null;

    // ---- listening ---------------------------------------------------------------------------------------------------------------------------
    function Recogniser() { var R = win ? (win.SpeechRecognition || win.webkitSpeechRecognition) : null; return typeof R === "function" ? R : null; }
    function secure() { return !!win && win.isSecureContext === true; }   // the browser's own word for https or this machine; where it says nothing, nothing is offered
    function canListen() { return Model.canListen(Recogniser() !== null, secure()); }
    function heardText(e) {
      try { var t = e.results[0][0].transcript; return typeof t === "string" && t.trim() !== "" ? t.trim() : null; } catch (x) { return null; }
    }
    function listen(handlers) {
      var h = handlers && typeof handlers === "object" ? handlers : {};
      if (rec !== null || !canListen()) return false;
      var R = Recogniser(), r, over = false;
      try { r = new R(); } catch (e) { return false; }
      function tell(message) { if (typeof h.change === "function") { try { h.change(state, message); } catch (e) { /* the caller's own drawing failed */ } } }
      function end(event, message) {
        if (over) return;
        over = true;
        if (rec === r) rec = null;
        if (doc && typeof doc.removeEventListener === "function") doc.removeEventListener("visibilitychange", onHidden);
        state = Model.listen(state, event);
        tell(message);
      }
      function onHidden() { if (doc.hidden === true) stopListening(); }
      r.lang = Model.LISTEN_LANG; r.continuous = false; r.interimResults = false; r.maxAlternatives = 1;
      r.onresult = function (e) {
        var text = heardText(e);
        if (over || text === null) return;
        end({type: "result", text: text}, null);
        try { r.stop(); } catch (x) { /* it has ended already */ }
        if (typeof h.heard === "function") h.heard(text);
      };
      r.onerror = function (e) { var code = e && typeof e.error === "string" ? e.error : ""; end({type: "error", code: code}, Model.micError(code)); };
      r.onend = function () { end({type: "end"}, null); };
      r.halt = function () { end({type: "stop"}, null); try { r.abort(); } catch (x) { /* it has ended already */ } };
      state = Model.listen(state, {type: "start"});
      rec = r;
      if (doc && typeof doc.addEventListener === "function") doc.addEventListener("visibilitychange", onHidden);
      try { r.start(); } catch (e) { end({type: "error", code: "failed"}, Model.MIC_FAILED); return false; }
      tell(null);
      return true;
    }
    function stopListening() { if (rec !== null && typeof rec.halt === "function") rec.halt(); }

    // ---- reading aloud -----------------------------------------------------------------------------------------------------------------------
    function synth() { var s = win ? win.speechSynthesis : null; return s && typeof s.speak === "function" && typeof s.getVoices === "function" ? s : null; }
    function voice() {
      var s = synth(), list;
      if (s === null || !win || typeof win.SpeechSynthesisUtterance !== "function") return null;
      try { list = Array.prototype.slice.call(s.getVoices() || []); } catch (e) { list = []; }
      var v = Model.pickVoice(list);
      return v !== null && v.localService === true ? v : null;   // (checked again here: nothing but an on-device voice is ever handed to the browser)
    }
    function canRead() { return voice() !== null; }
    function finish(mine) {
      if (mine !== turn || !speaking) return;
      speaking = false;
      var f = whenDone; whenDone = null;
      if (typeof f === "function") { try { f(); } catch (e) { /* the caller's own drawing failed */ } }
    }
    function stopReading() {
      var s = synth(), mine = turn;
      if (s !== null) { try { s.cancel(); } catch (e) { /* nothing was being read */ } }
      finish(mine);
      turn += 1;
    }
    function read(texts, done) {
      var s = synth(), v = voice();
      var parts = (Array.isArray(texts) ? texts : []).filter(function (t) { return typeof t === "string" && t.trim() !== ""; });
      if (s === null || v === null || !parts.length) return false;
      stopReading();
      var mine = turn, left = parts.length;
      speaking = true; whenDone = typeof done === "function" ? done : null;
      try {
        parts.forEach(function (t) {
          var u = new win.SpeechSynthesisUtterance(t);
          u.voice = v; u.lang = v.lang;
          u.onend = u.onerror = function () { left -= 1; if (left <= 0) finish(mine); };
          s.speak(u);
        });
      } catch (e) { finish(mine); return false; }
      return true;
    }
    function onVoices(f) {
      var s = synth();
      if (s === null || typeof f !== "function" || typeof s.addEventListener !== "function") return function () {};
      s.addEventListener("voiceschanged", f);
      return function () { s.removeEventListener("voiceschanged", f); };
    }

    return Object.freeze({canListen: canListen, listen: listen, stopListening: stopListening, listening: function () { return rec !== null; },
      canRead: canRead, read: read, stopReading: stopReading, reading: function () { return speaking; }, onVoices: onVoices});
  }

  var own = typeof window !== "undefined" && typeof document !== "undefined" ? create({win: window, doc: document}) : create({});
  publish("Voice", Object.freeze({create: create, canListen: own.canListen, listen: own.listen, stopListening: own.stopListening, listening: own.listening,
    canRead: own.canRead, read: own.read, stopReading: own.stopReading, reading: own.reading, onVoices: own.onVoices}));
})();
