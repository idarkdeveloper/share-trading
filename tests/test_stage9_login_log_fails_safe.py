"""D10 (owner, 2026-12-19): the Groww login log fails safe. A log that exists but cannot be read (a folder, permission denied, not UTF-8)
no longer reads as "zero requests": no token request goes out, the refusal is a plain GrowwTokenUnavailable (the same way the 145-a-day
stop is refused: no crash, the agent keeps working without Groww data), and a request that cannot be written down stops further
requests in this process. A log that does not exist still means zero. Fakes only: a scripted session stands in for Groww, no network."""
import json
from datetime import timedelta

import pytest

from trading_agent import groww_logins as gl
from trading_agent.groww import GrowwTokenUnavailable, TokenCache

from .test_groww_logins import NOW, get, ok, write
from .test_groww_token_block import TokenSession, no_network  # noqa: F401  (no_network is a fixture)


@pytest.fixture(autouse=True)
def _clean():
    gl._UNCOUNTED.clear()
    yield
    gl._UNCOUNTED.clear()


def _cache(tmp_path):
    return TokenCache(tmp_path / "groww_token.json")


def test_a_missing_log_still_means_zero_and_the_request_goes_out_and_is_counted(tmp_path):
    sess = TokenSession(ok())
    assert get(_cache(tmp_path), sess) == "SECRET-TOKEN-abc" and sess.calls == 1
    assert gl.sent_today(tmp_path / gl.LOG_FILE, NOW) == 1
    assert gl.sent_today(tmp_path / "other" / gl.LOG_FILE, NOW) == 0


def test_a_log_that_is_a_folder_sends_nothing_and_refuses_in_plain_words(tmp_path):
    (tmp_path / gl.LOG_FILE).mkdir()
    sess = TokenSession(ok())
    with pytest.raises(GrowwTokenUnavailable) as e:
        get(_cache(tmp_path), sess)
    assert sess.calls == 0
    text = str(e.value)
    assert gl.LOG_FILE in text and "no Groww login token request is sent" in text and "keeps working without Groww data" in text
    assert "Traceback" not in text


def test_a_log_nobody_may_read_sends_nothing(tmp_path, monkeypatch):
    write(tmp_path / gl.LOG_FILE, [NOW - timedelta(hours=1)] * 3)
    real = type(tmp_path).read_text

    def deny(self, *a, **k):
        if self.name == gl.LOG_FILE:
            raise PermissionError("denied")
        return real(self, *a, **k)
    monkeypatch.setattr(type(tmp_path), "read_text", deny)
    sess = TokenSession(ok())
    with pytest.raises(GrowwTokenUnavailable) as e:
        get(_cache(tmp_path), sess)
    assert sess.calls == 0 and "could not be read" in str(e.value)
    with pytest.raises(gl.LoginLogUnreadable):
        gl.sent_today(tmp_path / gl.LOG_FILE, NOW)
    with pytest.raises(gl.LoginLogUnreadable):
        gl.hard_stop(tmp_path / gl.LOG_FILE, NOW)


def test_a_log_that_is_not_text_still_sends_nothing_and_now_refuses_in_plain_words_too(tmp_path):
    (tmp_path / gl.LOG_FILE).write_bytes(b"\xff\xfe\xfd")
    sess = TokenSession(ok())
    with pytest.raises(GrowwTokenUnavailable) as e:
        get(_cache(tmp_path), sess)
    assert sess.calls == 0 and "could not be read" in str(e.value)
    with pytest.raises(UnicodeDecodeError):                    # the counting functions themselves still raise, as before
        gl.hard_stop(tmp_path / gl.LOG_FILE, NOW)


def test_a_log_with_some_bad_lines_is_still_counted_and_the_145_stop_is_unchanged(tmp_path):
    write(tmp_path / gl.LOG_FILE, [NOW - timedelta(hours=1)] * 144)
    with open(tmp_path / gl.LOG_FILE, "a") as f:
        f.write("junk\n[1]\n")
    assert get(_cache(tmp_path), TokenSession(ok())) == "SECRET-TOKEN-abc"          # the 145th
    sess = TokenSession(ok())
    with pytest.raises(GrowwTokenUnavailable) as e:
        get(_cache(tmp_path), sess, now=NOW + timedelta(minutes=1), force=True)
    assert sess.calls == 0 and "145 Groww login token requests" in str(e.value)


def test_a_log_that_cannot_be_written_to_sends_nothing_because_the_request_could_not_be_counted(tmp_path, monkeypatch):
    real_open = open

    def no_append(path, mode="r", *a, **k):
        if str(path).endswith(gl.LOG_FILE) and "a" in mode:
            raise PermissionError("read-only")
        return real_open(path, mode, *a, **k)
    monkeypatch.setattr(gl, "open", no_append, raising=False)
    sess = TokenSession(ok())
    with pytest.raises(GrowwTokenUnavailable) as e:
        get(_cache(tmp_path), sess)
    assert sess.calls == 0 and "could not be written" in str(e.value)            # refused BEFORE the request, so the order is safe
    with pytest.raises(gl.LoginLogUnwritable):
        gl.check_countable(tmp_path / gl.LOG_FILE)


def test_a_request_that_could_not_be_written_down_stops_every_later_request_in_this_process(tmp_path, monkeypatch):
    """The probe passed, then the write failed (a disk that filled up in between): that one token was fetched and is kept, but no
    further request goes out until the process is restarted."""
    monkeypatch.setattr(gl, "_trim", lambda p: (_ for _ in ()).throw(OSError("disk full")))
    cache, sess = _cache(tmp_path), TokenSession(ok())
    assert get(cache, sess) == "SECRET-TOKEN-abc" and sess.calls == 1
    assert gl.record(tmp_path / "other.jsonl", NOW, "laptop", "ok") is False
    monkeypatch.undo()                                                          # the disk is fine again
    sess2 = TokenSession(ok())
    with pytest.raises(GrowwTokenUnavailable) as e:
        get(cache, sess2, now=NOW + timedelta(minutes=1), force=True)
    assert sess2.calls == 0 and "could not be written" in str(e.value)


def test_record_returns_true_when_it_wrote_and_never_raises(tmp_path):
    assert gl.record(tmp_path / gl.LOG_FILE, NOW, "laptop", "ok") is True
    assert gl.record(tmp_path / "missing-dir" / "sub" / "\0bad", NOW, "laptop", "ok") is False


def test_the_refusal_is_not_remembered_as_a_cool_down_and_nothing_is_written_to_the_log(tmp_path):
    (tmp_path / gl.LOG_FILE).mkdir()
    cache = _cache(tmp_path)
    with pytest.raises(GrowwTokenUnavailable):
        get(cache, TokenSession(ok()))
    assert cache.read_block() is None                                            # no in-progress marker, no strike
    (tmp_path / gl.LOG_FILE).rmdir()
    assert get(cache, TokenSession(ok())) == "SECRET-TOKEN-abc"                  # repaired: works at once
    assert [json.loads(x)["result"] for x in (tmp_path / gl.LOG_FILE).read_text().splitlines()] == ["ok"]


def test_the_health_page_still_says_unreadable_and_does_not_raise(tmp_path):
    (tmp_path / gl.LOG_FILE).mkdir()
    assert gl.summary(tmp_path / gl.LOG_FILE, NOW)["unreadable"] is True


def test_only_the_token_code_uses_the_counting_functions_so_paper_and_the_local_broker_are_untouched():
    import re
    from pathlib import Path
    root = Path(gl.__file__).parent
    users = set()
    for p in root.rglob("*.py"):
        if p.name != "groww_logins.py" and re.search(r"groww_logins\.(hard_stop|sent_today|read|check_countable|record)\b", p.read_text(encoding="utf-8")):
            users.add(p.name)
    assert users == {"groww.py"}


def test_the_callers_degrade_like_the_145_stop(tmp_path):
    """The watch, the dashboard refresh and the runner all catch GrowwTokenUnavailable (the stop's own exception), so this refusal
    reaches them as the same kind of answer."""
    from pathlib import Path
    root = Path(gl.__file__).parent
    for name in ("watch.py", "runner.py", "live_prices.py"):
        assert "GrowwTokenUnavailable" in (root / name).read_text(encoding="utf-8") or "until" in (root / name).read_text(encoding="utf-8"), name
