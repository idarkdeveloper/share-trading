// The offers that wait for the owner's yes: one read and the three calls that act on one offer. Each method makes exactly one
// request and never repeats it, whatever the answer; nothing is kept. An id must be the engine's own 12 lower-case hex
// characters, else the method refuses and sends nothing. Nothing in this stage calls review, approve or reject except tests
// with a fake Api; the pages that do come later. create(Api) is for tests; the default instance uses IDEV.Api.
(function () {
  "use strict";
  var GENERIC = "Could not load this.";
  var ID = /^[0-9a-f]{12}$/;

  function refuse() { return Promise.reject({status: 0, message: GENERIC}); }
  function okId(id) { return typeof id === "string" && ID.test(id); }

  function create(Api) {
    return {
      state: function () { return Api.get("/api/approvals"); },
      review: function (id) { return okId(id) ? Api.post("/api/approvals/review", {id: id}) : refuse(); },
      approve: function (id) { return okId(id) ? Api.post("/api/approvals/approve", {id: id}) : refuse(); },
      reject: function (id) { return okId(id) ? Api.post("/api/approvals/reject", {id: id}) : refuse(); }
    };
  }

  var node = typeof module !== "undefined" && module.exports;
  var api = create(node ? require("./api-client.js") : (typeof window !== "undefined" && window.IDEV ? window.IDEV.Api : undefined));
  api.create = create;
  if (node) module.exports = api;
  if (typeof window !== "undefined") { window.IDEV = window.IDEV || {}; window.IDEV.ApprovalsService = api; }
})();
