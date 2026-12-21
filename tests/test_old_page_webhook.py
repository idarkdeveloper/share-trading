"""The old dashboard's webhook box behaves like its Telegram token box: it never shows the saved address, empty means keep, and
"clear" removes. The page text is read here; the real page is driven by tools/old_page_stage9_check.py. Fakes only."""
from __future__ import annotations

import re
from pathlib import Path

from tests.test_stage9_settings_guards import _clean_env, _get, _live_env, _save, server  # noqa: F401
from trading_agent import ui

HTML = (Path(ui.__file__).parent / "ui" / "index.html").read_text(encoding="utf-8")
HOOK = "https://hooks.example.invalid/SECRET-PATH-123"


def _box() -> str:
    m = re.search(r'<input id="f-webhook"[^>]*>', HTML)
    assert m, "the webhook box is missing"
    return m.group(0)


def test_the_webhook_box_is_not_part_of_the_form_data():
    box = _box()
    assert " name=" not in box and 'type="password"' in box and 'autocomplete="off"' in box and 'type="url"' not in box, box
    assert 'id="f-webhook-hint"' in HTML


def test_the_page_never_reads_an_address_from_the_state():
    assert "notify_webhook_url" not in re.sub(r'body\.notify_webhook_url', "", HTML)   # the only mention is the one write below
    assert HTML.count("body.notify_webhook_url") == 1
    assert "s.notify_webhook_set" in HTML


def test_the_save_sends_the_webhook_only_when_something_is_typed():
    m = re.search(r'.{0,120}body\.notify_webhook_url.{0,60}', HTML, re.S)
    assert m and 'webhookChange($("f-webhook").value)' in m.group(0) and "!== undefined" in m.group(0), m and m.group(0)


def test_a_save_with_nothing_typed_keeps_the_saved_webhook(server):  # noqa: F811
    """The body the old page now sends when the webhook box is empty carries no notify_webhook_url key at all."""
    base, app = server
    env = _live_env(app, text=f"MARKET=in\nNOTIFY_WEBHOOK_URL={HOOK}\n")
    app.settings.notify_webhook_url = HOOK
    status, answer = _save(base, {"notify_email_to": "", "digest_morning": "07:45", "telegram_alerts": True})   # no notify_webhook_url
    assert status == 200 and "NOTIFY_WEBHOOK_URL" not in answer["applied"], answer
    assert f"NOTIFY_WEBHOOK_URL={HOOK}" in env.read_text() and app.settings.notify_webhook_url == HOOK
    assert _get(base + "/api/state")[1]["settings"]["notify_webhook_set"] is True


def test_the_word_clear_in_the_box_sends_an_empty_text_and_removes_it(server):  # noqa: F811
    base, app = server
    env = _live_env(app, text=f"MARKET=in\nNOTIFY_WEBHOOK_URL={HOOK}\n")
    app.settings.notify_webhook_url = HOOK
    status, answer = _save(base, {"notify_webhook_url": ""})
    assert status == 200 and answer["applied"] == {"NOTIFY_WEBHOOK_URL": "removed"}
    assert HOOK not in env.read_text() and app.settings.notify_webhook_url is None
    assert _get(base + "/api/state")[1]["settings"]["notify_webhook_set"] is False
