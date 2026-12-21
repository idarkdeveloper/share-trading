"""The engine never hands a secret back to the browser: ``GET /api/state`` says only whether a webhook is saved, and the
answer to a settings save says ``"saved"`` or ``"removed"`` where a secret was written, never the value. Real handler, a temp
folder and a temp .env, fakes only (the addresses below end in .invalid and are not real)."""
from __future__ import annotations

import json
import logging


from tests.test_stage9_settings_guards import _clean_env, _get, _live_env, _save, server  # noqa: F401
from trading_agent import ui

HOOK = "https://hooks.example.invalid/SECRET-PATH-123"
BEAT = "https://ping.example.invalid/HEARTBEAT-SECRET-456"
TOKEN = "123456789:FAKE-TOKEN-abcdefghijklmnopqrstuvwxyz0123"
CHAT = "987654321"
FAKES = (HOOK, BEAT, TOKEN, CHAT, "SECRET-PATH-123", "HEARTBEAT-SECRET-456", "FAKE-TOKEN-abc")


def _no_fakes(*texts: str) -> None:
    for t in texts:
        for fake in FAKES:
            assert fake not in t, (fake, t[:300])


def _raw(base: str, path: str) -> str:
    import urllib.request
    with urllib.request.urlopen(base + path, timeout=30) as r:
        return r.read().decode()


def test_state_carries_only_whether_a_webhook_is_saved(server):  # noqa: F811
    base, app = server
    app.settings.notify_webhook_url = None
    s = _get(base + "/api/state")[1]["settings"]
    assert "notify_webhook_url" not in s and s["notify_webhook_set"] is False
    app.settings.notify_webhook_url = HOOK
    app.settings.heartbeat_url, app.settings.telegram_bot_token, app.settings.telegram_chat_id = BEAT, TOKEN, CHAT
    raw = _raw(base, "/api/state")
    s = json.loads(raw)["settings"]
    assert "notify_webhook_url" not in s and s["notify_webhook_set"] is True
    assert s["heartbeat_set"] is True and s["telegram_token_set"] is True and s["telegram_chat_set"] is True
    _no_fakes(raw)


def test_the_demo_page_state_has_no_address_either(server):  # noqa: F811
    base, app = server
    app.settings.notify_webhook_url = HOOK
    raw = _raw(base, "/demo/api/state")
    assert "notify_webhook_url" not in json.loads(raw)["settings"] and "notify_webhook_set" in json.loads(raw)["settings"]
    _no_fakes(raw)


def test_a_save_answers_saved_never_the_value(server, caplog):  # noqa: F811
    base, app = server
    env = _live_env(app)
    caplog.set_level(logging.DEBUG)
    status, answer = _save(base, {"notify_webhook_url": HOOK, "heartbeat_url": BEAT, "telegram_bot_token": TOKEN,
                                  "telegram_chat_id": CHAT, "notify_email_to": "you@example.com"})
    assert status == 200, answer
    assert answer["applied"] == {"NOTIFY_WEBHOOK_URL": "saved", "HEARTBEAT_URL": "saved", "TELEGRAM_BOT_TOKEN": "saved",
                                 "TELEGRAM_CHAT_ID": "saved", "NOTIFY_EMAIL_TO": "you@example.com"}
    _no_fakes(json.dumps(answer), _raw(base, "/api/state"), caplog.text)
    text = env.read_text()          # the saved file still holds the real values: only the answer is masked
    assert HOOK in text and TOKEN in text and BEAT in text and f"TELEGRAM_CHAT_ID={CHAT}" in text
    assert app.settings.notify_webhook_url == HOOK and app.settings.telegram_bot_token == TOKEN
    for p in app.settings.state_dir.rglob("*"):          # no other file the engine keeps holds a typed secret
        if p.is_file() and p != env:
            _no_fakes(p.read_bytes().decode("utf-8", "replace"))


def test_clearing_a_secret_answers_removed(server):  # noqa: F811
    base, app = server
    _live_env(app)
    assert _save(base, {"notify_webhook_url": HOOK, "telegram_bot_token": TOKEN})[0] == 200
    status, answer = _save(base, {"notify_webhook_url": "", "telegram_bot_token": "", "heartbeat_url": "", "telegram_chat_id": ""})
    assert status == 200 and answer["applied"] == {"NOTIFY_WEBHOOK_URL": "removed", "TELEGRAM_BOT_TOKEN": "removed",
                                                   "HEARTBEAT_URL": "removed", "TELEGRAM_CHAT_ID": "removed"}
    assert _get(base + "/api/state")[1]["settings"]["notify_webhook_set"] is False


def test_a_refused_save_does_not_repeat_what_was_typed(server, caplog):  # noqa: F811
    base, app = server
    _live_env(app)
    caplog.set_level(logging.DEBUG)
    bad = {"notify_webhook_url": "http://hooks.example.invalid/SECRET-PATH-123", "heartbeat_url": "http://ping.example.invalid/HEARTBEAT-SECRET-456",
           "telegram_bot_token": "123456789:FAKE-TOKEN-abc", "telegram_chat_id": "SECRET-PATH-123"}
    for key, value in bad.items():
        status, answer = _save(base, {key: value})
        assert status == 400, (key, answer)
        _no_fakes(json.dumps(answer))
    status, answer = _save(base, {"notify_webhook_url": ["https://hooks.example.invalid/SECRET-PATH-123"]})
    assert status == 400
    _no_fakes(json.dumps(answer), caplog.text, _raw(base, "/api/state"))


def test_update_settings_also_masks(server):  # noqa: F811
    base, app = server
    _live_env(app)
    assert app.update_settings({"telegram_bot_token": TOKEN, "paper_starting_cash": 90000}) == {
        "TELEGRAM_BOT_TOKEN": "saved", "PAPER_STARTING_CASH": "90000"}


def test_every_settings_key_the_engine_can_write_is_sorted_into_secret_or_not():
    """A new writable key must be decided on purpose: this list is the engine's own, and a key whose name says token, secret, password
    or key may never be writable here at all (broker and AI keys stay in .env, outside every dashboard)."""
    assert ui.SECRET_ENV_KEYS == {"NOTIFY_WEBHOOK_URL", "HEARTBEAT_URL", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"}
    assert ui.SECRET_ENV_KEYS <= set(ui.EDITABLE_ENV_KEYS.values())
    for env_key in ui.EDITABLE_ENV_KEYS.values():
        if env_key not in ui.SECRET_ENV_KEYS:
            assert not any(w in env_key for w in ("SECRET", "PASSWORD", "API_KEY", "ACCESS_TOKEN", "TOTP")), env_key
    assert "GROWW_LIVE_ORDERS" not in ui.EDITABLE_ENV_KEYS.values()


def test_a_failed_webhook_delivery_never_logs_the_saved_address_or_its_path():
    """The delivery error names the host and the path; the path is the secret. The notifier registers the address and its path
    with the log scrubber, as it does the bot token."""
    from trading_agent import notify
    notify.Notifier(webhook_url="https://hooks.example.invalid/SECRET-PATH-123")
    line = notify._scrub("webhook delivery failed: HTTPSConnectionPool(host='hooks.example.invalid', port=443): Max retries exceeded "
                         "with url: /SECRET-PATH-123 (Caused by NameResolutionError) https://hooks.example.invalid/SECRET-PATH-123")
    assert "SECRET-PATH-123" not in line and "webhook delivery failed" in line
