// What the services share: the one refusal they all give, the encoder for a value placed in a query, and the plain rejection.
// A service that refuses an argument sends nothing and rejects with {status: 0, message: GENERIC}.
(function () {
  "use strict";
  var GENERIC = "Could not load this.";

  function refuse() { return Promise.reject({status: 0, message: GENERIC}); }
  // encodeURIComponent plus the marks it leaves alone, so a value is only ever letters, digits, "-", "_", "." and %XX
  function enc(s) { return encodeURIComponent(s).replace(/[!'()*~]/g, function (c) { return "%" + c.charCodeAt(0).toString(16).toUpperCase(); }); }

  var util = Object.freeze({GENERIC: GENERIC, refuse: refuse, enc: enc});
  if (typeof module !== "undefined" && module.exports) module.exports = util;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ServiceUtil = util; }
})();
