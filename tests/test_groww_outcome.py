"""The Groww client says so when the outcome of an order request is NOT KNOWN.

A request that may have reached Groww and did not end in a clear refusal raises ``OrderOutcomeUnknown``; a request
that certainly never left, or that Groww clearly refused, keeps its old error. How and when an order is sent is
unchanged: the tests count the requests. Everything runs on fakes; nothing reaches Groww.
"""

import json

import pytest
import requests

from trading_agent.broker import OrderOutcomeUnknown
from trading_agent.groww import (GrowwAPIError, GrowwAuthorisationError, GrowwBroker, LiveOrdersDisabled, WrongIP,
                                 may_have_reached_groww)
from trading_agent.killswitch import Halted

from .conftest import FakeResponse, Seq
from .test_groww_live import ok, routes

REF = "AP-3F9A0C1D2B4E"
FAILURE = {"status": "FAILURE", "error": {"code": "GA001", "message": "refused"}}
NO_ORDER = {"status": "FAILURE", "error": {"code": "GA004", "message": "no such order"}}


class NotJSON:
    """An answer whose body is not JSON (a gateway page), with an HTTP status."""

    def __init__(self, status):
        self.status = status


class StatusResponse(FakeResponse):
    def __init__(self, payload, status, *, not_json=False):
        super().__init__(payload, status)
        self.not_json = not_json
        if not_json:
            self.content = b"<html>gateway</html>"
            self.text = "<html>gateway</html>"

    def json(self):
        if self.not_json:
            raise ValueError("not json")
        return self._payload

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(f"HTTP {self.status_code}", response=self)


class StatusSession:
    """Like FakeSession, but an answer may be ``(status, payload)`` or ``NotJSON(status)``, and it raises the real
    ``requests.HTTPError`` for 4xx/5xx like ``requests`` does."""

    def __init__(self, table):
        self.table = table
        self.calls = []

    def request(self, method, url, **kw):
        self.calls.append((method, url, kw))
        for (m, sub), answer in self.table.items():
            if m == method and sub in url:
                if isinstance(answer, Seq):
                    answer = answer.next()
                if isinstance(answer, BaseException):
                    raise answer
                if isinstance(answer, NotJSON):
                    return StatusResponse({}, answer.status, not_json=True)
                if isinstance(answer, tuple):
                    return StatusResponse(answer[1], answer[0])
                return StatusResponse(answer, 200)
        return StatusResponse({"error": "no route"}, 404)

    def writes(self):
        return [c for c in self.calls if c[0] != "GET"]

    def posts(self):
        return [c[2]["json"] for c in self.calls if c[0] == "POST" and c[1].endswith("/order/create")]

    def lookups(self):
        return [c for c in self.calls if "/order/status/reference/" in c[1]]


def broker(sess, **kw):
    return GrowwBroker("tok", session=sess, live_orders=True, sleep=lambda s: None, **kw)


def place(sess, *, side="buy", qty=1, **kw):
    return broker(sess, **kw).submit_order("RELIANCE", side, qty=qty, reference_id=REF, confirm=False)


def session(create, lookup=NO_ORDER):
    return StatusSession(routes({("POST", "/order/create"): create, ("GET", "/order/status/reference/"): lookup}))


def test_a_timeout_then_a_timeout_on_the_retry_is_outcome_unknown():
    sess = session(Seq(requests.Timeout("read timed out"), requests.ReadTimeout("read timed out")))
    with pytest.raises(OrderOutcomeUnknown) as ei:
        place(sess)
    assert ei.value.reference == REF == sess.posts()[0]["order_reference_id"]
    assert ei.value.cause_type == "ReadTimeout"
    assert len(sess.posts()) == 2 and len(sess.lookups()) == 1
    assert sess.posts()[0] == sess.posts()[1]


def test_a_refusal_of_the_retry_is_outcome_unknown():
    refusal = {"status": "FAILURE", "error": {"code": "GA001", "message": "duplicate order reference"}}
    sess = session(Seq(requests.Timeout("read timed out"), refusal))
    with pytest.raises(OrderOutcomeUnknown) as ei:
        place(sess)
    assert ei.value.cause_type == "GrowwAPIError"
    assert len(sess.posts()) == 2


@pytest.mark.parametrize("retry", [(400, FAILURE), (403, {}), (429, {}), (503, {})])
def test_any_failure_of_the_retry_is_outcome_unknown(retry):
    sess = session(Seq(requests.ConnectionError("reset"), retry))
    with pytest.raises(OrderOutcomeUnknown):
        place(sess)
    assert len(sess.posts()) == 2


def test_a_retry_that_fails_in_an_unexpected_way_is_outcome_unknown():
    sess = session(Seq(requests.ConnectTimeout("proxy"), KeyError("boom")))
    with pytest.raises(OrderOutcomeUnknown) as ei:
        place(sess)
    assert ei.value.cause_type == "KeyError" and len(sess.posts()) == 2


@pytest.mark.parametrize("answer", [(503, FAILURE), NotJSON(502), (504, {}), (500, {}), (408, {}), (409, {}),
                                    (500, FAILURE)])
def test_a_5xx_or_408_or_409_on_create_is_outcome_unknown_and_not_retried(answer):
    sess = session(answer)
    with pytest.raises(OrderOutcomeUnknown) as ei:
        place(sess)
    assert ei.value.reference == REF
    assert len(sess.posts()) == 1 and sess.lookups() == []


def test_a_non_json_success_answer_is_outcome_unknown():
    sess = session(NotJSON(200))
    with pytest.raises(OrderOutcomeUnknown) as ei:
        place(sess)
    assert ei.value.cause_type == "RuntimeError" and len(sess.posts()) == 1


@pytest.mark.parametrize("exc", [requests.exceptions.ChunkedEncodingError("broken"),
                                 requests.exceptions.ContentDecodingError("bad gzip"),
                                 ZeroDivisionError("odd")])
def test_a_broken_answer_stream_or_other_error_is_outcome_unknown(exc):
    sess = session(exc)
    with pytest.raises(OrderOutcomeUnknown):
        place(sess)
    assert len(sess.posts()) == 1 and sess.lookups() == []


@pytest.mark.parametrize("answer, exc", [((200, FAILURE), GrowwAPIError), ((400, FAILURE), GrowwAPIError),
                                         ((401, {}), requests.HTTPError), ((403, {}), requests.HTTPError),
                                         ((404, {}), requests.HTTPError), ((422, {}), requests.HTTPError),
                                         ((429, {}), requests.HTTPError), ((499, FAILURE), GrowwAPIError),
                                         (NotJSON(400), requests.HTTPError)])
def test_a_clear_refusal_is_raised_unchanged(answer, exc):
    sess = session(answer)
    with pytest.raises(exc) as ei:
        place(sess)
    assert not isinstance(ei.value, OrderOutcomeUnknown)
    assert len(sess.posts()) == 1 and sess.lookups() == []


def test_a_found_order_and_a_good_retry_are_placed_as_before():
    sess = session(Seq(requests.Timeout("x"), ok({"groww_order_id": "DUP"})),
                   lookup=ok({"groww_order_id": "GMK1", "order_status": "OPEN"}))
    assert place(sess)["groww_order_id"] == "GMK1" and len(sess.posts()) == 1
    sess = session(Seq(requests.ConnectionError("x"), ok({"groww_order_id": "GMK2"})))
    assert place(sess)["groww_order_id"] == "GMK2" and len(sess.posts()) == 2


def _wrong_ip(sess):
    return broker(sess, allowed_ip="203.0.113.7", ip_fn=lambda: "198.51.100.9")


@pytest.mark.parametrize("make, qty, exc", [
    ("ltp_timeout", 1, requests.Timeout),
    ("wrong_ip", 1, WrongIP),
    ("orders_off", 1, LiveOrdersDisabled),
    ("halted", 1, Halted),
    ("zero", 0, ValueError),
])
def test_errors_before_the_order_request_are_unchanged_and_nothing_is_posted(make, qty, exc):
    table = routes()
    if make == "ltp_timeout":
        table[("GET", "/live-data/ltp")] = requests.Timeout("price read timed out")
    sess = StatusSession(table)
    if make == "wrong_ip":
        b = _wrong_ip(sess)
    elif make == "orders_off":
        b = GrowwBroker("tok", session=sess, live_orders=False, sleep=lambda s: None)
    elif make == "halted":
        b = broker(sess, halt_fn=lambda what: "kill switch engaged")
    else:
        b = broker(sess)
    with pytest.raises(exc) as ei:
        b.submit_order("RELIANCE", "buy", qty=qty, reference_id=REF, confirm=False)
    assert not isinstance(ei.value, OrderOutcomeUnknown)
    assert sess.writes() == []


def test_a_sell_whose_outcome_is_unknown_is_never_an_authorisation_error():
    ddpi = {"status": "FAILURE", "error": {"code": "GA999", "message": "DDPI authorisation required"}}
    sess = session((503, ddpi))
    with pytest.raises(OrderOutcomeUnknown) as ei:
        place(sess, side="sell")
    assert not isinstance(ei.value, GrowwAuthorisationError)
    assert len(sess.posts()) == 1


def test_a_sell_refusal_about_ddpi_is_still_an_authorisation_error():
    ddpi = {"status": "FAILURE", "error": {"code": "GA999", "message": "DDPI authorisation required"}}
    sess = session((400, ddpi))
    with pytest.raises(GrowwAuthorisationError):
        place(sess, side="sell")
    assert len(sess.posts()) == 1


def test_a_sell_refusal_about_ddpi_in_an_http_error_body_is_still_an_authorisation_error():
    sess = session((403, {"message": "TPIN / e-DIS authorisation required"}))
    with pytest.raises(GrowwAuthorisationError):
        place(sess, side="sell")


def test_a_buy_refusal_about_ddpi_is_not_an_authorisation_error():
    ddpi = {"status": "FAILURE", "error": {"code": "GA999", "message": "DDPI authorisation required"}}
    with pytest.raises(GrowwAPIError):
        place(session((400, ddpi)), side="buy")


def test_an_error_after_groww_accepted_is_outcome_unknown():
    sess = session(ok([]))     # Groww accepted; the answer is a list, so building the order from it fails
    with pytest.raises(OrderOutcomeUnknown) as ei:
        place(sess)
    assert ei.value.reference == REF and len(sess.posts()) == 1


def test_an_error_while_confirming_after_the_order_was_accepted_is_outcome_unknown(monkeypatch):
    sess = session(ok({"groww_order_id": "GMK1", "order_status": "NEW"}))
    b = broker(sess)

    def boom(*a, **k):
        raise ZeroDivisionError("odd")

    monkeypatch.setattr(b, "confirm_order", boom)
    with pytest.raises(OrderOutcomeUnknown):
        b.submit_order("RELIANCE", "buy", qty=1, reference_id=REF)
    assert len(sess.posts()) == 1


def test_a_normal_placement_is_unchanged():
    sess = session(ok({"groww_order_id": "GMK1", "order_status": "NEW"}))
    order = broker(sess).submit_order("RELIANCE", "buy", qty=1, reference_id=REF, confirm=False)
    assert order["groww_order_id"] == "GMK1" and order["order_reference_id"] == REF
    assert len(sess.posts()) == 1 and sess.lookups() == []
    assert json.dumps(sess.posts()[0], sort_keys=True)  # the body is as it was: one POST, the same reference


def test_the_exception_reads_plainly_and_is_still_a_runtime_error():
    e = OrderOutcomeUnknown(REF, requests.ReadTimeout("host 10.0.0.1 timed out"))
    assert isinstance(e, RuntimeError)
    assert str(e) == f"order {REF} may have reached Groww; its outcome is not known (ReadTimeout)"
    assert "10.0.0.1" not in str(e)
    bare = OrderOutcomeUnknown(REF)
    assert bare.cause_type == "unknown" and bare.reference == REF


def test_groww_api_error_keeps_status_and_gains_http_status():
    e = GrowwAPIError("x", 7)
    assert e.status == 7 and e.http_status is None
    assert GrowwAPIError("x", 7, http_status=503).http_status == 503
    sess = session((503, {"status": "FAILURE", "error": {"code": "7", "message": "m"}}))
    from trading_agent.groww import GrowwBroker as G
    with pytest.raises(GrowwAPIError) as ei:
        G("tok", session=sess, live_orders=True)._req("POST", "order/create", json={})
    assert ei.value.status == 503 and ei.value.http_status == 503
    sess = session((200, {"status": "FAILURE", "error": {"code": "7", "message": "m"}}))
    with pytest.raises(GrowwAPIError) as ei:
        G("tok", session=sess, live_orders=True)._req("POST", "order/create", json={})
    assert ei.value.status == 7 and ei.value.http_status == 200


def _http(status):
    class R:
        status_code = status
    return requests.HTTPError("x", response=R())


def test_may_have_reached_groww_table():
    assert may_have_reached_groww(GrowwAPIError("x", 503, http_status=503)) is True
    assert may_have_reached_groww(GrowwAPIError("x", 500, http_status=500)) is True
    assert may_have_reached_groww(GrowwAPIError("x", 499, http_status=499)) is False
    assert may_have_reached_groww(GrowwAPIError("x", 408, http_status=408)) is True    # whatever the body says
    assert may_have_reached_groww(GrowwAPIError("x", 409, http_status=409)) is True
    assert may_have_reached_groww(GrowwAPIError("x", 407, http_status=407)) is False
    assert may_have_reached_groww(GrowwAPIError("x", 410, http_status=410)) is False
    assert may_have_reached_groww(GrowwAPIError("x", 400, http_status=400)) is False
    assert may_have_reached_groww(GrowwAPIError("x", None, http_status=200)) is False
    assert may_have_reached_groww(GrowwAPIError("x", 500)) is False   # Groww's own number, no HTTP status known
    assert may_have_reached_groww(GrowwAPIError("x")) is False
    for s in (500, 502, 503, 504, 599, 408, 409):
        assert may_have_reached_groww(_http(s)) is True, s
    for s in (400, 401, 403, 404, 410, 422, 429, 499):
        assert may_have_reached_groww(_http(s)) is False, s
    assert may_have_reached_groww(requests.HTTPError("no response")) is True
    assert may_have_reached_groww(_http(None)) is True            # a status that is not a number: not known
    assert may_have_reached_groww(_http(302)) is True             # not a refusal either
    assert may_have_reached_groww(GrowwAuthorisationError("ddpi")) is False
    assert may_have_reached_groww(RuntimeError("non-JSON body")) is True
    assert may_have_reached_groww(requests.ConnectionError("x")) is True
    assert may_have_reached_groww(requests.Timeout("x")) is True
    assert may_have_reached_groww(requests.exceptions.ChunkedEncodingError("x")) is True
    assert may_have_reached_groww(ValueError("x")) is True
    assert may_have_reached_groww(KeyError("x")) is True


def test_an_http_error_without_a_response_gets_the_answer_attached():
    """``requests`` always sets ``response``; a stand-in that does not must still show the status, or a sell's
    refusal (403 with DDPI text) would read as 'not known' and lose its authorisation wording."""
    class Bare:
        content = b"x"
        text = "TPIN needed"
        status_code = 403

        def json(self):
            raise ValueError("not json")

        def raise_for_status(self):
            raise requests.HTTPError("403 TPIN needed")

    class Sess:
        def request(self, *a, **k):
            return Bare()

    with pytest.raises(requests.HTTPError) as ei:
        broker(Sess())._req("POST", "order/create", json={})
    assert ei.value.response is not None and ei.value.response.status_code == 403
    assert may_have_reached_groww(ei.value) is False


def test_a_status_below_400_is_not_a_refusal_either():
    assert may_have_reached_groww(_http(399)) is True and may_have_reached_groww(_http(400)) is False


def test_the_unknown_error_is_not_inspected_for_authorisation_words():
    """The authorisation check reads the error's text; the unknown error carries the reference, and a reference may
    spell a word the check looks for. It must still come out as 'not known', never as a DDPI refusal."""
    sess = session((503, {}))
    with pytest.raises(OrderOutcomeUnknown):
        broker(sess).submit_order("RELIANCE", "sell", qty=1, reference_id="TPIN-12345678", confirm=False)


@pytest.mark.parametrize("status", [408, 409])
def test_a_408_or_409_failure_body_on_create_is_outcome_unknown(status):
    dup = {"status": "FAILURE", "error": {"code": "GA001", "message": "duplicate order reference"}}
    sess = session((status, dup))
    with pytest.raises(OrderOutcomeUnknown) as ei:
        place(sess)
    assert ei.value.cause_type == "GrowwAPIError" and len(sess.posts()) == 1 and sess.lookups() == []


DDPI = {"status": "FAILURE", "error": {"code": "GA999", "message": "DDPI authorisation required"}}


def _alerting(sess):
    alerts = []
    b = GrowwBroker("tok", session=sess, live_orders=True, sleep=lambda s: None,
                    ddpi_confirmed=True, alert_fn=lambda k, s, body: alerts.append((k, s, body)))
    return b, alerts


@pytest.mark.parametrize("create", [(503, DDPI), Seq(requests.Timeout("t"), DDPI)])
def test_a_sell_with_ddpi_text_and_an_unknown_outcome_still_raises_the_ddpi_alert(create):
    sess = session(create)
    b, alerts = _alerting(sess)
    with pytest.raises(OrderOutcomeUnknown) as ei:
        b.submit_order("RELIANCE", "sell", qty=1, reference_id=REF, confirm=False)
    assert not isinstance(ei.value, GrowwAuthorisationError)
    assert [a[0] for a in alerts] == ["auth-RELIANCE"] and "DDPI" in alerts[0][1]
    assert len(sess.posts()) == (1 if isinstance(create, tuple) else 2)


def test_the_ddpi_alert_on_an_unknown_outcome_does_not_say_groww_rejected_the_sell():
    sess = session((400, DDPI))
    b, plain = _alerting(sess)
    with pytest.raises(GrowwAuthorisationError):
        b.submit_order("RELIANCE", "sell", qty=1, reference_id=REF, confirm=False)
    assert "Groww rejected the sell" in plain[0][2] and "may have been rejected" not in plain[0][2]     # plain wording as today
    sess = session((503, DDPI))
    b, unknown = _alerting(sess)
    with pytest.raises(OrderOutcomeUnknown):
        b.submit_order("RELIANCE", "sell", qty=1, reference_id=REF, confirm=False)
    key, subject, body = unknown[0]
    assert key == plain[0][0] and "DDPI" in subject and "rejected the sell" not in body and "rejected the sell" not in subject
    assert "The sell may have been rejected for DDPI/e-DIS authorisation; its outcome is not known." in body
    assert "DDPI authorisation required" in body                  # what Groww said is still shown


def test_no_ddpi_alert_for_a_buy_or_for_an_unknown_outcome_without_ddpi_text():
    for side, create in (("buy", (503, DDPI)), ("sell", (503, {})), ("sell", NotJSON(502))):
        b, alerts = _alerting(session(create))
        with pytest.raises(OrderOutcomeUnknown):
            b.submit_order("RELIANCE", side, qty=1, reference_id=REF, confirm=False)
        assert alerts == [], (side, create)


def test_a_failed_alert_does_not_hide_the_unknown_outcome():
    sess = session((503, DDPI))

    def boom(k, s, body):
        raise OSError("mail down")
    b = GrowwBroker("tok", session=sess, live_orders=True, sleep=lambda s: None, ddpi_confirmed=True,
                    alert_fn=boom)
    with pytest.raises(OrderOutcomeUnknown):
        b.submit_order("RELIANCE", "sell", qty=1, reference_id=REF, confirm=False)


def test_the_groww_order_id_is_attached_when_groww_had_answered_with_one(monkeypatch):
    sess = session(ok({"groww_order_id": "GMK7", "order_status": "NEW"}))
    b = broker(sess)
    monkeypatch.setattr(b, "confirm_order", lambda *a, **k: 1 / 0)
    with pytest.raises(OrderOutcomeUnknown) as ei:
        b.submit_order("RELIANCE", "buy", qty=1, reference_id=REF)
    assert ei.value.groww_order_id == "GMK7"
    # found by the look-up after a timeout, then the same failure afterwards
    sess = session(requests.Timeout("t"), lookup=ok({"groww_order_id": "GMK8", "order_status": "OPEN"}))
    b = broker(sess)
    monkeypatch.setattr(b, "confirm_order", lambda *a, **k: 1 / 0)
    with pytest.raises(OrderOutcomeUnknown) as ei:
        b.submit_order("RELIANCE", "buy", qty=1, reference_id=REF)
    assert ei.value.groww_order_id == "GMK8"


def test_no_groww_order_id_when_groww_never_answered_with_one():
    with pytest.raises(OrderOutcomeUnknown) as ei:
        place(session(requests.Timeout("t")))
    assert ei.value.groww_order_id is None
    with pytest.raises(OrderOutcomeUnknown) as ei:
        place(session(ok([])))                 # an answer that is not an order: no id to attach
    assert ei.value.groww_order_id is None
    assert OrderOutcomeUnknown(REF).groww_order_id is None
    assert OrderOutcomeUnknown(REF, None, groww_order_id="G1").groww_order_id == "G1"
