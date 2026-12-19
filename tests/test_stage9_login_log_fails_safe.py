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
    real_open = open
    opened = []

    def full_after_probe(path, mode="r", *a, **k):    # the probe (first append open) passes; the real write (second) hits a full disk
        if str(path).endswith(gl.LOG_FILE) and "a" in mode:
            opened.append(1)
            if len(opened) >= 2:
                raise OSError(28, "No space left on device")
        return real_open(path, mode, *a, **k)
    monkeypatch.setattr(gl, "open", full_after_probe, raising=False)
    cache, sess = _cache(tmp_path), TokenSession(ok())
    assert get(cache, sess) == "SECRET-TOKEN-abc" and sess.calls == 1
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


# ------------------------------------------------------------------ a trim that fails after the line was written (round 3)
@pytest.mark.parametrize("exc", [PermissionError(13, "held by another process"), OSError(28, "No space left on device")])
def test_a_failed_trim_after_the_line_was_written_never_uncounts_the_request_or_blocks_the_next(tmp_path, monkeypatch, exc):
    log = tmp_path / gl.LOG_FILE
    write(log, [NOW - timedelta(days=3)] * (2 * gl.KEEP_LINES))                    # just over the trim limit: the next record trims
    import trading_agent.state as st

    def refuse(p, t):
        raise exc
    monkeypatch.setattr(st, "atomic_write", refuse)
    cache, sess = _cache(tmp_path), TokenSession(ok())
    assert get(cache, sess, force=True) == "SECRET-TOKEN-abc" and sess.calls == 1
    assert json.loads(log.read_text().splitlines()[-1])["at"] == NOW.isoformat(timespec="seconds")   # the line is in the log
    assert gl.process_state(log) == {"uncounted": False, "trim_failed": True}
    assert str(log) not in gl._UNCOUNTED
    sess2 = TokenSession(ok())
    assert get(cache, sess2, now=NOW + timedelta(minutes=1), force=True) == "SECRET-TOKEN-abc" and sess2.calls == 1   # not blocked
    assert len(log.read_text().splitlines()) == 2 * gl.KEEP_LINES + 2
    monkeypatch.undo()                                                              # the disk is fine again: the next request trims
    sess3 = TokenSession(ok())
    assert get(cache, sess3, now=NOW + timedelta(minutes=2), force=True) == "SECRET-TOKEN-abc"
    assert gl.process_state(log) == {"uncounted": False, "trim_failed": False}
    assert len(log.read_text().splitlines()) == gl.KEEP_LINES


def test_a_trim_that_cannot_read_the_log_back_is_also_only_a_trim_failure(tmp_path, monkeypatch):
    log = tmp_path / gl.LOG_FILE
    monkeypatch.setattr(gl, "_trim", lambda p: (_ for _ in ()).throw(UnicodeDecodeError("utf-8", b"\xff", 0, 1, "bad")))
    assert gl.record(log, NOW, "laptop", "ok") is True and gl.process_state(log) == {"uncounted": False, "trim_failed": True}


def test_a_failed_write_is_still_uncounted_and_says_so_in_process_state(tmp_path):
    bad = tmp_path / "missing-dir" / "sub" / "\0bad"
    assert gl.record(bad, NOW, "laptop", "ok") is False
    assert gl.process_state(bad) == {"uncounted": True, "trim_failed": False}


def test_the_health_panel_shows_this_processs_state_and_says_the_log_reads_fine(tmp_path):
    from types import SimpleNamespace

    from trading_agent.health import groww_panel
    log = tmp_path / gl.LOG_FILE
    s = SimpleNamespace(state_dir=tmp_path, has_groww_credentials=True)
    p = groww_panel(s, NOW)["this_process"]
    assert p["uncounted"] is False and p["trim_failed"] is False and p["note"] is None and "this process" in p["scope"]
    gl._UNCOUNTED.add(str(log))
    panel = groww_panel(s, NOW)
    assert panel["logins"]["unreadable"] is False and panel["unreadable"] == []                     # the file reads fine ...
    n = panel["this_process"]["note"]
    assert panel["this_process"]["uncounted"] is True and "restarted" in n and "watch is a separate process" in n and "may look fine" in n   # ... but the process refuses
    gl._UNCOUNTED.clear()
    gl._TRIM_FAILED.add(str(log))
    try:
        assert "could not be trimmed" in groww_panel(s, NOW)["this_process"]["note"]
    finally:
        gl._TRIM_FAILED.clear()


@pytest.mark.parametrize("mode", __import__("tests.deep_json", fromlist=["MODES"]).MODES)
def test_a_deeply_nested_line_in_the_log_is_skipped_never_a_crash(tmp_path, monkeypatch, mode):
    from . import deep_json
    depth = deep_json.setup_mode(mode, monkeypatch)
    log = tmp_path / gl.LOG_FILE
    write(log, [NOW - timedelta(hours=1)] * 2)
    with open(log, "a", encoding="utf-8") as f:
        f.write(deep_json.nest(depth) + "\n")
    before = gl.sent_today(log, NOW)
    assert before == 2                                                              # the bad line is no entry, like any other bad line
    assert len(gl.read(log)) == 2 and len(gl.read_checked(log)[0]) == 2 and gl.read_checked(log)[2] == 1
    assert gl.hard_stop(log, NOW) is False
