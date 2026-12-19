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
    assert _get(base + "/api/state")[1]["settings"]["notify_webhook_url"] == "https://hooks.example.invalid/x"
