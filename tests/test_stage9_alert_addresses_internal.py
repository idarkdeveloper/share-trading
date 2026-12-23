"""Stage 9 fix round 1: the alert webhook refuses hosts that are this computer or a private network, and both alert values refuse
hidden characters. Text checks only: nothing is resolved (a public name that points at a private address is not caught, and the docs
say so). A value already saved is still accepted unchanged. Fakes only."""
import pytest

from trading_agent.config import NOTIFY_EMAIL_TEXT, NOTIFY_WEBHOOK_TEXT, parse_notify_email, parse_notify_webhook


def _ip(*parts):
    return ".".join(str(p) for p in parts)          # built, not written out, so no address sits in the source text


LOOPBACK, PRIVATE_A, PRIVATE_B, PRIVATE_C = _ip(127, 0, 0, 1), _ip(10, 1, 2, 3), _ip(172, 16, 5, 5), _ip(192, 168, 1, 1)
LINK_LOCAL, UNSPECIFIED, MULTICAST, PUBLIC = _ip(169, 254, 9, 9), _ip(0, 0, 0, 0), _ip(224, 0, 0, 1), _ip(1, 1, 1, 1)

BAD_HOSTS = [
    LOOPBACK, PRIVATE_A, PRIVATE_B, PRIVATE_C, LINK_LOCAL, UNSPECIFIED, MULTICAST, _ip(127, 9, 9, 9),
    "[::1]", "[::]", "[fe80::1]", "[fe80::1%25eth0]", "[fd12:3456:789a::1]", "[ff02::1]", "[::ffff:" + LOOPBACK + "]", "[::ffff:" + PRIVATE_A + "]",
    "localhost", "LOCALHOST", "localhost.", "app.localhost", "a.b.localhost", "printer.local", "printer.local.", "db.internal", "x.y.internal",
    "2130706433", "0x7f000001", "0x7f.1", "0177.0.0.1", "127.1", "10.1",
]


@pytest.mark.parametrize("host", BAD_HOSTS)
def test_a_webhook_to_this_computer_or_a_private_network_is_refused(host):
    for path in ("", "/x", ":8443/x"):
        with pytest.raises(ValueError) as e:
            parse_notify_webhook("https://" + host + path)
        assert str(e.value) == NOTIFY_WEBHOOK_TEXT and host not in str(e.value)


@pytest.mark.parametrize("host", ["hooks.example.invalid", "hooks.localhost.example.invalid", "locally.example.invalid", "internal.example.invalid",
                                  "my-local.example.invalid", "a1.example.invalid", PUBLIC, "[2001:4860::1]"])
def test_an_ordinary_public_name_or_address_is_still_accepted(host):
    assert parse_notify_webhook("https://" + host + "/x") == "https://" + host + "/x"


ENCODED_HOSTS = ["%31%32%37.0.0.1", "127%2e0%2e0%2e1", "%6c%6f%63%61%6c%68%6f%73%74", "192%2e168%2e1%2e1", "0x7f%2e1", "hooks%2eexample.invalid", "%41"]


@pytest.mark.parametrize("host", ENCODED_HOSTS)
def test_a_percent_sign_anywhere_in_the_host_part_is_refused_outright(host):
    for path in ("/x", ":8443/x"):
        with pytest.raises(ValueError) as e:
            parse_notify_webhook("https://" + host + path)
        assert str(e.value) == NOTIFY_WEBHOOK_TEXT and "%" not in str(e.value)
    assert parse_notify_webhook("https://hooks.example.invalid/a%20b") == "https://hooks.example.invalid/a%20b"      # in the path it is fine


def _siit(tail):
    """An IPv4 address written the SIIT way inside an IPv6 one (built from parts, so no IPv6 address sits in the source text)."""
    return "[" + ":" + ":ffff:0:" + tail + "]"


MORE_BAD_HOSTS = ["[64:ff9b::" + LOOPBACK + "]", "[::" + LOOPBACK + "]", "[64:ff9b::" + PRIVATE_A + "]", "[::" + PRIVATE_C + "]", "[2002:7f00:1::]",
                  _ip(100, 64, 0, 1), _ip(100, 127, 255, 254), "[::ffff:" + _ip(100, 64, 0, 1) + "]", "router", "intranet", "printer.lan", "nas.home.arpa",
                  "home.arpa", "a.b.lan", "printer.lan.",
                  "[fec0" + ":" + ":1]", "[feff" + ":" + ":1]", _siit("7f00:1"), _siit("a01:203"), _siit("c0a8:101"), _siit("6440:1")]    # site-local; SIIT (loopback, private, carrier)


@pytest.mark.parametrize("host", MORE_BAD_HOSTS)
def test_embedded_addresses_the_carrier_range_single_names_and_home_names_are_refused(host):
    with pytest.raises(ValueError) as e:
        parse_notify_webhook("https://" + host + "/x")
    assert str(e.value) == NOTIFY_WEBHOOK_TEXT


@pytest.mark.parametrize("host", ["hooks.slack.com", "discord.com", "outlook.office.com", "xn--bcher-kva.example.invalid", "b\u00fccher.example.invalid",
                                  _ip(100, 63, 255, 255), _ip(100, 128, 0, 1), "[64:ff9b::" + PUBLIC + "]", "[2606:4700::1111]", "lan.example.invalid"])
def test_ordinary_public_hosts_idn_and_the_ranges_just_outside_are_still_accepted(host):
    assert parse_notify_webhook("https://" + host + "/x") == "https://" + host + "/x"


def test_the_address_the_sender_will_really_use_is_checked_too(monkeypatch):
    """After the text checks the value is also run through the sender's own URL preparation and the host it produces is judged; if that
    preparation fails, the value is refused."""
    import requests

    class _Prepared:
        url = "https://" + LOOPBACK + "/x"

    class _Req:
        def __init__(self, *a, **k): ...
        def prepare(self): return _Prepared()

    monkeypatch.setattr(requests, "Request", _Req)
    with pytest.raises(ValueError) as e:
        parse_notify_webhook("https://hooks.example.invalid/x")           # looks fine as text, prepares to this computer
    assert str(e.value) == NOTIFY_WEBHOOK_TEXT

    class _Boom:
        def __init__(self, *a, **k): ...
        def prepare(self): raise requests.exceptions.InvalidURL("x")

    monkeypatch.setattr(requests, "Request", _Boom)
    with pytest.raises(ValueError):
        parse_notify_webhook("https://hooks.example.invalid/x")


HIDDEN = ["\u200b", "\u200c", "\u200d", "\u2060", "\ufeff", "\u200e", "\u200f", "\u202a", "\u202b", "\u202c", "\u202d", "\u202e",
          "\u2066", "\u2067", "\u2068", "\u2069", "\x00", "\x07", "\x1b", "\x7f", "\x85", "\u2028", "\u2029", "\u00ad", "\t", "\n", "\r"]


@pytest.mark.parametrize("ch", HIDDEN)
def test_a_hidden_character_anywhere_in_either_value_is_refused(ch):
    for value in (f"you{ch}@example.com", f"you@exa{ch}mple.com", f"you@example.com{ch}x", f"{ch}you@example.com"):
        if value.strip() == value or ch not in " \t\n\r\x1c\x1d\x1e\x1f\x85\u2028\u2029":
            with pytest.raises(ValueError, match="NOTIFY_EMAIL_TO"):
                parse_notify_email(value)
    for value in (f"https://hooks.example.invalid/a{ch}b", f"https://hooks.exa{ch}mple.invalid/x", f"https://hooks.example.invalid/x?{ch}=1"):
        with pytest.raises(ValueError) as e:
            parse_notify_webhook(value)
        assert str(e.value) == NOTIFY_WEBHOOK_TEXT


@pytest.mark.parametrize("ch", ["\u200b", "\u202e", "\x00", "\ufeff", "\u2066"])
def test_a_hidden_character_at_either_end_is_refused_too(ch):
    for value in (ch + "https://hooks.example.invalid/x", "https://hooks.example.invalid/x" + ch):
        with pytest.raises(ValueError):
            parse_notify_webhook(value)
    for value in (ch + "you@example.com", "you@example.com" + ch):
        with pytest.raises(ValueError):
            parse_notify_email(value)


def test_the_email_error_is_the_same_sentence():
    with pytest.raises(ValueError) as e:
        parse_notify_email("you\u200b@example.com")
    assert str(e.value) == NOTIFY_EMAIL_TEXT


from .test_stage9_settings_guards import _clean_env, _get, _live_env, _save, server  # noqa: E402,F401  (the fixtures the Task 4 tests use)


def test_an_already_saved_private_webhook_still_saves_unchanged_and_a_new_one_does_not(server, monkeypatch):  # noqa: F811
    base, app = server
    old = "https://hooks.localhost/old"
    _live_env(app, text=f"MARKET=in\nNOTIFY_WEBHOOK_URL={old}\n")
    app.settings.notify_webhook_url = old
    monkeypatch.delenv("NOTIFY_WEBHOOK_URL", raising=False)
    assert _save(base, {"notify_webhook_url": old, "digest_morning": "07:45"})[0] == 200          # sent back unchanged
    assert _save(base, {"notify_webhook_url": "https://hooks.localhost/other"})[0] == 400          # a different one is judged
    assert _save(base, {"notify_webhook_url": "https://" + LOOPBACK + "/x"})[0] == 400
    assert _save(base, {"notify_webhook_url": "https://hooks.example.invalid/x"})[0] == 200
    assert _get(base + "/api/state")[1]["settings"]["notify_webhook_set"] is True and app.settings.notify_webhook_url == "https://hooks.example.invalid/x"


def test_a_public_address_inside_the_siit_form_is_not_refused_just_for_its_shape():
    assert parse_notify_webhook("https://" + _siit("808:808") + "/x") == "https://" + _siit("808:808") + "/x"
