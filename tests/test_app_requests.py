import json
import os
import stat
import subprocess
import sys
import threading
from datetime import datetime, timedelta, timezone

import pytest

from trading_agent import app_feed
from trading_agent import app_requests as rq
from trading_agent.app_feed import app_dir

NOW = datetime(2026, 12, 14, 8, 0, 0, tzinfo=timezone.utc)
POSIX = os.name != "nt"


def _req_dir(tmp_path):
    d = app_dir(tmp_path) / rq.REQUESTS_DIR
    d.mkdir(parents=True, exist_ok=True)
    return d


def _age(path, seconds_old, now=NOW):
    t = (now - timedelta(seconds=seconds_old)).timestamp()
    os.utime(path, (t, t))


def test_round_trip_oldest_first_and_removed(tmp_path):
    a = rq.new_request("stop", "pixel", {}, NOW)
    b = rq.new_request("reject", "pixel", {"offer": "K7Q2"}, NOW + timedelta(seconds=1))
    rq.write_request(tmp_path, b)
    rq.write_request(tmp_path, a)
    got = rq.read_pending(tmp_path, NOW + timedelta(seconds=2))
    assert [g["id"] for g in got] == [a["id"], b["id"]] and not any(g.get("expired") for g in got)
    assert got[1]["args"] == {"offer": "K7Q2"} and got[1]["kind"] == "reject" and got[1]["device"] == "pixel"
    assert rq.read_pending(tmp_path, NOW + timedelta(seconds=3)) == []
    assert [p for p in _req_dir(tmp_path).rglob("*") if p.is_file()] == []


def test_new_request_shape():
    r = rq.new_request("stop", "pixel", {"n": 1, "ok": True, "x": None, "f": 1.5, "s": "a"}, NOW)
    assert set(r) == {"id", "kind", "device", "at", "args"}
    assert len(r["id"]) == 32 and set(r["id"]) <= set("0123456789abcdef")
    assert r["at"] == "2026-12-14T08:00:00+00:00"
    assert rq.new_request("stop", "p", {}, NOW)["id"] != rq.new_request("stop", "p", {}, NOW)["id"]


def test_new_request_converts_to_utc_seconds():
    from trading_agent.timezones import IST
    r = rq.new_request("stop", "p", {}, datetime(2026, 12, 14, 13, 30, 5, 999, tzinfo=IST))
    assert r["at"] == "2026-12-14T08:00:05+00:00"


def test_naive_now_is_refused(tmp_path):
    naive = datetime(2026, 12, 14, 8, 0, 0)
    with pytest.raises(ValueError):
        rq.new_request("stop", "p", {}, naive)
    with pytest.raises(ValueError):
        rq.read_pending(tmp_path, naive)
    with pytest.raises(ValueError):
        rq.sweep_results(tmp_path, naive)


def test_old_requests_come_back_marked_expired(tmp_path):
    rq.write_request(tmp_path, rq.new_request("approve", "pixel", {"offer": "K7Q2"}, NOW))
    got = rq.read_pending(tmp_path, NOW + timedelta(seconds=61))
    assert got[0]["expired"] is True
    assert list(_req_dir(tmp_path).iterdir()) == []


def test_sixty_seconds_exactly_is_still_fresh(tmp_path):
    rq.write_request(tmp_path, rq.new_request("stop", "pixel", {}, NOW))
    got = rq.read_pending(tmp_path, NOW + timedelta(seconds=60))
    assert len(got) == 1 and not got[0].get("expired")


def test_a_half_written_file_waits_then_goes(tmp_path):
    d = _req_dir(tmp_path)
    p = d / ("a" * 32 + ".json")
    p.write_text('{"id": "a')
    _age(p, 1)
    assert rq.read_pending(tmp_path, NOW) == [] and p.exists()
    _age(p, 10)
    assert rq.read_pending(tmp_path, NOW) == [] and not p.exists()


def test_a_half_written_file_is_read_on_the_next_pass_once_complete(tmp_path):
    d = _req_dir(tmp_path)
    req = rq.new_request("stop", "pixel", {}, NOW)
    p = d / (req["id"] + ".json")
    full = json.dumps(req)
    p.write_text(full[:20])
    _age(p, 1)
    assert rq.read_pending(tmp_path, NOW) == [] and p.exists()
    p.write_text(full)
    got = rq.read_pending(tmp_path, NOW + timedelta(seconds=1))
    assert [g["id"] for g in got] == [req["id"]] and not p.exists()


def test_a_future_mtime_counts_as_fresh(tmp_path):
    d = _req_dir(tmp_path)
    p = d / ("a" * 32 + ".json")
    p.write_text("{")
    _age(p, -100)
    assert rq.read_pending(tmp_path, NOW) == [] and p.exists()


@pytest.mark.parametrize("kind,device,args", [
    ("release", "p", {}), ("stop", "", {}), ("stop", "p", {"a": {"b": 1}}), ("stop", "p", {"a": [1]}),
    ("stop", "p", {"a": "x" * 513}), ("stop", "p", {str(i): i for i in range(9)}),
    ("stop", 5, {}), ("stop", "p", [("a", 1)]), ("stop", "p", {1: "a"}), ("stop", "p", {"a": float("nan")}),
    (5, "p", {})])
def test_bad_requests_are_refused(kind, device, args):
    with pytest.raises(ValueError):
        rq.new_request(kind, device, args, NOW)


def test_limits_are_inclusive():
    rq.new_request("stop", "p", {str(i): "x" * 512 for i in range(8)}, NOW)


def _write_raw(tmp_path, name, body, age=100):
    p = _req_dir(tmp_path) / name
    p.write_text(body if isinstance(body, str) else json.dumps(body))
    _age(p, age)
    return p


def _good(**over):
    r = rq.new_request("stop", "pixel", {}, NOW)
    r.update(over)
    return r


def test_wellformed_json_with_wrong_content_is_treated_like_garbage(tmp_path):
    cases = {}
    r = _good(); cases["bad_kind"] = (r, dict(r, kind="release"))
    r = _good(); cases["id_mismatch"] = (r, dict(r, id="c" * 32))
    r = _good(); cases["bad_args"] = (r, dict(r, args={"a": {"b": 1}}))
    r = _good(); cases["no_device"] = (r, dict(r, device=""))
    r = _good(); cases["bad_at"] = (r, dict(r, at="yesterday"))
    r = _good(); cases["naive_at"] = (r, dict(r, at="2026-12-14T08:00:00"))
    r = _good(); cases["z_at"] = (r, dict(r, at="2026-12-14T08:00:00Z"))
    r = _good(); cases["extra_key"] = (r, dict(r, extra=1))
    r = _good(); cases["not_dict"] = (r, [1, 2])
    paths = {}
    for k, (orig, body) in cases.items():
        paths[k] = _write_raw(tmp_path, orig["id"] + ".json", body, age=100)
    # the id mismatch case is stored under its original id; make them all distinct files
    assert rq.read_pending(tmp_path, NOW) == []
    assert not any(p.exists() for p in paths.values())


def test_wellformed_but_wrong_content_waits_when_fresh(tmp_path):
    r = _good()
    p = _write_raw(tmp_path, r["id"] + ".json", dict(r, kind="release"), age=1)
    assert rq.read_pending(tmp_path, NOW) == [] and p.exists()


def test_a_request_from_the_future_is_malformed(tmp_path):
    r = rq.new_request("stop", "pixel", {}, NOW + timedelta(seconds=6))
    p = _write_raw(tmp_path, r["id"] + ".json", r, age=100)
    assert rq.read_pending(tmp_path, NOW) == [] and not p.exists()
    ok = rq.new_request("stop", "pixel", {}, NOW + timedelta(seconds=5))
    rq.write_request(tmp_path, ok)
    assert [g["id"] for g in rq.read_pending(tmp_path, NOW)] == [ok["id"]]


def test_one_bad_file_does_not_stop_the_rest(tmp_path):
    _write_raw(tmp_path, "d" * 32 + ".json", "not json", age=100)
    _write_raw(tmp_path, "e" * 32 + ".json", "[]", age=100)
    a = rq.new_request("stop", "pixel", {}, NOW)
    rq.write_request(tmp_path, a)
    assert [g["id"] for g in rq.read_pending(tmp_path, NOW)] == [a["id"]]


def test_equal_times_sort_by_id(tmp_path):
    reqs = [rq.new_request("stop", "pixel", {}, NOW) for _ in range(5)]
    for r in reqs:
        rq.write_request(tmp_path, r)
    assert [g["id"] for g in rq.read_pending(tmp_path, NOW)] == sorted(r["id"] for r in reqs)


def test_a_file_that_vanishes_is_skipped(tmp_path, monkeypatch):
    a = rq.new_request("stop", "pixel", {}, NOW)
    b = rq.new_request("stop", "pixel", {}, NOW + timedelta(seconds=1))
    rq.write_request(tmp_path, a)
    rq.write_request(tmp_path, b)
    real_open = os.open

    def flaky(path, *args, **kw):
        if str(path).endswith(a["id"] + ".json"):
            os.unlink(path)
        return real_open(path, *args, **kw)

    monkeypatch.setattr(os, "open", flaky)
    assert [g["id"] for g in rq.read_pending(tmp_path, NOW + timedelta(seconds=2))] == [b["id"]]


def test_a_missing_folder_is_no_requests(tmp_path):
    assert rq.read_pending(tmp_path, NOW) == []


def test_files_other_than_32_hex_json_are_never_run_and_old_junk_is_removed(tmp_path):
    d = _req_dir(tmp_path)
    names = ("notes.txt", "short.json", "A" * 32 + ".json", "a" * 33 + ".json", "a" * 32 + ".json.tmp", "a" * 32 + ".json.1.2.tmp")
    for name in names:
        (d / name).write_text(json.dumps({"id": "short"}))
        _age(d / name, 100)
    (d / ("b" * 32 + ".json")).mkdir()
    stats: dict = {}
    assert rq.read_pending(tmp_path, NOW, stats) == []
    assert sorted(p.name for p in d.iterdir()) == ["b" * 32 + ".json"]   # the plain junk is gone, the folder is left alone
    assert stats["removed"] == len(names) and stats["left_alone"] == 1


@pytest.mark.skipif(not POSIX, reason="symlinks")
def test_symlinks_are_neither_followed_nor_deleted(tmp_path):
    d = _req_dir(tmp_path)
    outside = tmp_path / "outside.json"
    r = _good()
    outside.write_text(json.dumps(r))
    link = d / (r["id"] + ".json")
    link.symlink_to(outside)
    assert rq.read_pending(tmp_path, NOW) == []
    assert link.is_symlink() and outside.exists()
    dangling = d / ("f" * 32 + ".json")
    dangling.symlink_to(tmp_path / "nowhere")
    assert rq.read_pending(tmp_path, NOW) == [] and dangling.is_symlink()


def test_results(tmp_path):
    rq.write_result(tmp_path, "b" * 32, {"ok": True})
    assert rq.load_result(tmp_path, "b" * 32) == {"ok": True}
    assert rq.load_result(tmp_path, "c" * 32) is None
    for bad in ("../x", "b" * 31, "b" * 33, "B" * 32, "", "b" * 32 + ".json", "b" * 32 + "/..", "b" * 32 + "\n", None, 5, b"b" * 32):
        assert rq.load_result(tmp_path, bad) is None
    if POSIX:
        p = app_dir(tmp_path) / rq.RESULTS_DIR / ("b" * 32 + ".json")
        assert stat.S_IMODE(p.stat().st_mode) == 0o600


def test_write_result_refuses_bad_ids(tmp_path):
    for bad in ("../x", "B" * 32, "", None):
        with pytest.raises(ValueError):
            rq.write_result(tmp_path, bad, {"ok": True})
    assert not (app_dir(tmp_path) / rq.RESULTS_DIR).exists()


def test_load_result_garbage_or_non_dict_is_none(tmp_path):
    d = app_dir(tmp_path) / rq.RESULTS_DIR
    d.mkdir(parents=True)
    (d / ("a" * 32 + ".json")).write_text("{")
    (d / ("b" * 32 + ".json")).write_text("[1]")
    assert rq.load_result(tmp_path, "a" * 32) is None and rq.load_result(tmp_path, "b" * 32) is None


@pytest.mark.skipif(not POSIX, reason="file modes")
def test_folders_and_files_are_owner_only(tmp_path):
    old = os.umask(0)
    try:
        r = rq.new_request("stop", "pixel", {}, NOW)
        p = rq.write_request(tmp_path, r)
        rq.write_result(tmp_path, r["id"], {"ok": True})
    finally:
        os.umask(old)
    assert p == app_dir(tmp_path) / rq.REQUESTS_DIR / rq.STOP_DIR / (r["id"] + ".json")      # a Stop goes to requests/stop
    assert stat.S_IMODE(p.stat().st_mode) == 0o600
    for d in (app_dir(tmp_path) / rq.REQUESTS_DIR, app_dir(tmp_path) / rq.REQUESTS_DIR / rq.STOP_DIR, app_dir(tmp_path) / rq.RESULTS_DIR):
        assert stat.S_IMODE(d.stat().st_mode) == 0o700


def test_write_request_validates(tmp_path):
    with pytest.raises(ValueError):
        rq.write_request(tmp_path, {"id": "x"})


def test_write_failure_raises_oserror_and_leaves_nothing(tmp_path, monkeypatch):
    r = rq.new_request("stop", "pixel", {}, NOW)

    def full(fd):
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(os, "fsync", full)
    with pytest.raises(OSError):
        rq.write_request(tmp_path, r)
    assert [p for p in _req_dir(tmp_path).rglob("*") if p.is_file() or ".tmp" in p.name] == []
    with pytest.raises(OSError):
        rq.write_result(tmp_path, r["id"], {"ok": True})
    assert list((app_dir(tmp_path) / rq.RESULTS_DIR).iterdir()) == []


@pytest.mark.skipif(not POSIX or os.geteuid() == 0, reason="needs an unprivileged user")
def test_a_folder_we_own_with_the_wrong_mode_is_put_back_to_0700_and_written(tmp_path):
    """The folder is ours, so a write repairs its mode (0500 here) and goes through. A folder whose mode cannot be
    repaired is covered by the chmod-refused test."""
    d = _req_dir(tmp_path)
    d.chmod(0o500)
    try:
        r = rq.new_request("stop", "pixel", {}, NOW)
        rq.write_request(tmp_path, r)
        assert stat.S_IMODE(d.stat().st_mode) == 0o700 and stat.S_IMODE((d / "stop").stat().st_mode) == 0o700
        assert (d / "stop" / f"{r['id']}.json").is_file()
    finally:
        d.chmod(0o700)


def test_a_folder_whose_mode_cannot_be_repaired_refuses_the_write(tmp_path, monkeypatch):
    d = _req_dir(tmp_path)

    def refuse(*a, **k):
        raise PermissionError("not ours")

    monkeypatch.setattr(rq.os, "chmod", refuse)
    with pytest.raises(OSError):
        rq.write_request(tmp_path, rq.new_request("stop", "pixel", {}, NOW))
    assert list(d.iterdir()) == []


def test_unwritable_folder_by_blocking_file_raises_oserror(tmp_path):
    (tmp_path / "app").write_text("a file where the folder should be")
    with pytest.raises(OSError):
        rq.write_request(tmp_path, rq.new_request("stop", "pixel", {}, NOW))


def test_sweep_results(tmp_path):
    d = app_dir(tmp_path) / rq.RESULTS_DIR
    rq.write_result(tmp_path, "a" * 32, {"ok": 1})
    rq.write_result(tmp_path, "b" * 32, {"ok": 2})
    rq.write_result(tmp_path, "c" * 32, {"ok": 3})
    _age(d / ("a" * 32 + ".json"), rq.KEEP_RESULTS_S + 1)
    _age(d / ("b" * 32 + ".json"), rq.KEEP_RESULTS_S)
    _age(d / ("c" * 32 + ".json"), 5)
    (d / "notes.txt").write_text("x")
    _age(d / "notes.txt", 99999)
    (d / ("e" * 32 + ".json")).mkdir()
    assert rq.sweep_results(tmp_path, NOW) == 1
    assert sorted(p.name for p in d.iterdir()) == sorted(["b" * 32 + ".json", "c" * 32 + ".json", "notes.txt", "e" * 32 + ".json"])
    assert rq.sweep_results(tmp_path, NOW) == 0


def test_sweep_with_no_folder_is_zero(tmp_path):
    assert rq.sweep_results(tmp_path, NOW) == 0


@pytest.mark.skipif(not POSIX, reason="symlinks")
def test_sweep_leaves_symlinks(tmp_path):
    d = app_dir(tmp_path) / rq.RESULTS_DIR
    d.mkdir(parents=True)
    target = tmp_path / "t.json"
    target.write_text("{}")
    _age(target, 99999)
    (d / ("a" * 32 + ".json")).symlink_to(target)
    assert rq.sweep_results(tmp_path, NOW) == 0 and target.exists()


def test_the_module_pulls_in_no_engine_code():
    code = (
        "import sys\n"
        "import trading_agent.app_requests\n"
        "bad = [m for m in ('config', 'runner', 'groww', 'broker', 'ui', 'live_offers', 'live_approval', 'killswitch', 'cli')\n"
        "       if 'trading_agent.' + m in sys.modules]\n"
        "print(','.join(bad))\n"
    )
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True,
                         cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                         env={**os.environ, "PYTHONPATH": os.path.dirname(os.path.dirname(os.path.abspath(__file__)))})
    assert out.stdout.strip() == ""


# ---- fix round 1 -------------------------------------------------------------------------------------------------

def _req_with(device="pixel", args=None, kind="stop"):
    return {"id": "a" * 32, "kind": kind, "device": device, "at": "2026-12-14T08:00:00+00:00", "args": args or {}}


def test_a_request_whose_unlink_fails_is_not_returned_until_it_can_be_removed(tmp_path, monkeypatch):
    r = rq.new_request("stop", "pixel", {}, NOW)
    p = rq.write_request(tmp_path, r)
    real = type(p).unlink

    def refuse(self, *a, **k):
        if self.name == p.name:
            raise PermissionError("no")
        return real(self, *a, **k)

    monkeypatch.setattr(type(p), "unlink", refuse)
    assert rq.read_pending(tmp_path, NOW) == [] and p.exists()
    monkeypatch.setattr(type(p), "unlink", real)
    assert [g["id"] for g in rq.read_pending(tmp_path, NOW)] == [r["id"]] and not p.exists()


def test_a_valid_request_over_the_size_cap_is_refused(tmp_path):
    r = rq.new_request("stop", "pixel", {}, NOW)
    p = _write_raw(tmp_path, r["id"] + ".json", json.dumps(r) + " " * (rq.MAX_FILE_BYTES + 10), age=1)
    assert rq.read_pending(tmp_path, NOW) == [] and p.exists()
    _age(p, 100)
    assert rq.read_pending(tmp_path, NOW) == [] and not p.exists()


def test_a_result_over_the_size_cap_is_refused_on_write_and_on_read(tmp_path):
    with pytest.raises(ValueError):
        rq.write_result(tmp_path, "a" * 32, {"x": "y" * rq.MAX_FILE_BYTES})
    d = app_dir(tmp_path) / rq.RESULTS_DIR
    d.mkdir(parents=True)
    (d / ("b" * 32 + ".json")).write_text(json.dumps({"x": 1}) + " " * (rq.MAX_FILE_BYTES + 10))
    assert rq.load_result(tmp_path, "b" * 32) is None
    rq.write_result(tmp_path, "c" * 32, {"x": "y" * (rq.MAX_FILE_BYTES - 100)})
    assert rq.load_result(tmp_path, "c" * 32) is not None


@pytest.mark.parametrize("body", [{"a": float("nan")}, {"a": float("inf")}, {"a": {"b": float("-inf")}}, {"a": object()}, [1], "x", None])
def test_results_must_be_plain_standard_json_objects(tmp_path, body):
    with pytest.raises(ValueError):
        rq.write_result(tmp_path, "a" * 32, body)
    assert rq.load_result(tmp_path, "a" * 32) is None


@pytest.mark.skipif(not POSIX, reason="symlinks")
def test_open_refuses_a_link_swapped_in_after_the_listing(tmp_path, monkeypatch):
    d = _req_dir(tmp_path)
    r = rq.new_request("stop", "pixel", {}, NOW)
    real = tmp_path / "real.json"
    real.write_text(json.dumps(r))
    link = d / (r["id"] + ".json")
    link.symlink_to(real)
    monkeypatch.setattr(rq, "_newest_files", lambda folder, now, stats, skip=(): [link])
    assert rq.read_pending(tmp_path, NOW) == [] and real.exists()


@pytest.mark.skipif(not POSIX, reason="symlinks")
def test_the_listing_skips_links_and_folders(tmp_path):
    d = _req_dir(tmp_path)
    real = tmp_path / "real.json"
    real.write_text("{}")
    (d / ("a" * 32 + ".json")).symlink_to(real)
    (d / ("b" * 32 + ".json")).symlink_to(tmp_path)
    (d / ("c" * 32 + ".json")).mkdir()
    (d / ("d" * 32 + ".json")).write_text("{}")
    assert [p.name for p in rq._plain_files(d)] == ["d" * 32 + ".json"]


@pytest.mark.skipif(not hasattr(os, "mkfifo"), reason="no mkfifo")
def test_a_pipe_reached_past_the_listing_does_not_hang(tmp_path, monkeypatch):
    d = _req_dir(tmp_path)
    fifo = d / ("a" * 32 + ".json")
    os.mkfifo(fifo)
    monkeypatch.setattr(rq, "_newest_files", lambda folder, now, stats, skip=(): [fifo])
    done = []
    t = threading.Thread(target=lambda: done.append(rq.read_pending(tmp_path, NOW)), daemon=True)
    t.start()
    t.join(5)
    if t.is_alive():   # unblock the stuck open so the thread can end
        os.close(os.open(fifo, os.O_RDWR))
        t.join(2)
        pytest.fail("read_pending hung on a pipe")
    assert done == [[]]
    assert rq.load_result(tmp_path, "a" * 32) is None


@pytest.mark.skipif(not hasattr(os, "mkfifo"), reason="no mkfifo")
def test_a_pipe_as_a_result_does_not_hang(tmp_path):
    d = app_dir(tmp_path) / rq.RESULTS_DIR
    d.mkdir(parents=True)
    os.mkfifo(d / ("a" * 32 + ".json"))
    done = []
    t = threading.Thread(target=lambda: done.append(rq.load_result(tmp_path, "a" * 32)), daemon=True)
    t.start()
    t.join(5)
    if t.is_alive():
        os.close(os.open(d / ("a" * 32 + ".json"), os.O_RDWR))
        pytest.fail("load_result hung on a pipe")
    assert done == [None]


@pytest.mark.skipif(not POSIX, reason="symlinks and modes")
def test_a_planted_temp_name_cannot_be_written_through(tmp_path, monkeypatch):
    victim = tmp_path / "victim.txt"
    victim.write_text("keep")
    r = rq.new_request("stop", "pixel", {}, NOW)
    d = _req_dir(tmp_path)
    fixed = d / "fixed.tmp"
    fixed.symlink_to(victim)
    monkeypatch.setattr(app_feed, "_tmp_path", lambda path: fixed)
    with pytest.raises(OSError):
        rq.write_request(tmp_path, r)
    assert victim.read_text() == "keep"
    assert not (d / (r["id"] + ".json")).exists()


def test_temp_names_never_look_like_requests_and_differ(tmp_path):
    a = app_feed._tmp_path(tmp_path / ("a" * 32 + ".json"))
    b = app_feed._tmp_path(tmp_path / ("a" * 32 + ".json"))
    assert a != b and rq._FILE.fullmatch(a.name) is None and a.parent == tmp_path


def test_the_writer_is_the_shared_one(tmp_path, monkeypatch):
    seen = []
    real = app_feed._write_private
    monkeypatch.setattr(app_feed, "_write_private", lambda *a, **k: (seen.append(a[0].name), real(*a, **k))[1])
    monkeypatch.setattr(rq, "_write_private", app_feed._write_private)
    r = rq.new_request("stop", "pixel", {}, NOW)
    rq.write_request(tmp_path, r)
    assert seen == [r["id"] + ".json"]


def test_the_shared_writer_keeps_its_old_format(tmp_path):
    app_feed._write_private(tmp_path / "x.json", {"a": [1]})
    assert (tmp_path / "x.json").read_text() == json.dumps({"a": [1]}, indent=2)
    app_feed._write_private(tmp_path / "y.json", {"a": [1]}, indent=None)
    assert (tmp_path / "y.json").read_text() == '{"a": [1]}'


def test_the_folder_is_fsynced_after_the_rename(tmp_path, monkeypatch):
    calls = []
    real_fsync, real_replace = os.fsync, os.replace
    monkeypatch.setattr(os, "replace", lambda a, b: (calls.append("replace"), real_replace(a, b))[1])
    monkeypatch.setattr(os, "fsync", lambda fd: (calls.append("fsync"), real_fsync(fd))[1])
    app_feed._write_private(tmp_path / "x.json", {})
    assert calls == ["fsync", "replace", "fsync"] if POSIX else calls[:2] == ["fsync", "replace"]


@pytest.mark.skipif(not POSIX, reason="file modes")
def test_folders_end_up_owner_only_even_under_umask_zero_and_when_they_were_wider(tmp_path):
    old = os.umask(0)
    try:
        d = app_dir(tmp_path) / rq.REQUESTS_DIR
        d.mkdir(parents=True, mode=0o777)
        d.chmod(0o777)
        rq.write_request(tmp_path, rq.new_request("stop", "pixel", {}, NOW))
        rq.write_result(tmp_path, "a" * 32, {})
    finally:
        os.umask(old)
    for sub in (d, app_dir(tmp_path) / rq.RESULTS_DIR):
        assert stat.S_IMODE(sub.stat().st_mode) == 0o700


@pytest.mark.skipif(not POSIX, reason="file modes")
def test_a_state_app_folder_made_by_this_module_is_owner_only_under_umask_zero(tmp_path):
    old = os.umask(0)
    try:
        rq.write_request(tmp_path, rq.new_request("stop", "pixel", {}, NOW))
    finally:
        os.umask(old)
    assert stat.S_IMODE(app_dir(tmp_path).stat().st_mode) == 0o700


@pytest.mark.skipif(not POSIX, reason="symlinks")
def test_a_linked_requests_or_results_folder_is_refused(tmp_path):
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    app = app_dir(tmp_path)
    app.mkdir(parents=True)
    (app / rq.REQUESTS_DIR).symlink_to(elsewhere)
    (app / rq.RESULTS_DIR).symlink_to(elsewhere)
    r = rq.new_request("stop", "pixel", {}, NOW)
    with pytest.raises(OSError):
        rq.write_request(tmp_path, r)
    with pytest.raises(OSError):
        rq.write_result(tmp_path, r["id"], {})
    (elsewhere / (r["id"] + ".json")).write_text(json.dumps(r))
    assert rq.read_pending(tmp_path, NOW) == []
    assert rq.load_result(tmp_path, r["id"]) is None
    _age(elsewhere / (r["id"] + ".json"), 99999)
    assert rq.sweep_results(tmp_path, NOW) == 0 and (elsewhere / (r["id"] + ".json")).exists()
    assert list(elsewhere.iterdir()) == [elsewhere / (r["id"] + ".json")]


@pytest.mark.parametrize("args", [{"a": 2 ** 53}, {"a": -(2 ** 53)}, {"": 1}, {"k" * 33: 1}])
def test_new_limits_in_args(args):
    with pytest.raises(ValueError):
        rq.new_request("stop", "p", args, NOW)
    with pytest.raises(ValueError):
        rq._check_request(_req_with(args=args))


def test_limits_in_args_are_inclusive():
    ok = {"k" * 32: 2 ** 53 - 1, "n": -(2 ** 53 - 1), "t": True}
    rq.new_request("stop", "p", ok, NOW)
    rq._check_request(_req_with(args=ok))


@pytest.mark.parametrize("device", ["", " p", "p ", "a" * 65, "a\nb", "a\x00b", "a\tb", "pi\u200bxel\x7f", "\n", " "])
def test_device_names_are_short_and_printable(device):
    with pytest.raises(ValueError):
        rq.new_request("stop", device, {}, NOW)
    with pytest.raises(ValueError):
        rq._check_request(_req_with(device=device))


def test_device_names_that_are_fine():
    for d in ("a", "a" * 64, "Pixel 8 (mine)", "tel\u00e9fono"):
        rq.new_request("stop", d, {}, NOW)
        rq._check_request(_req_with(device=d))


def test_the_time_stamp_takes_ascii_digits_only(tmp_path):
    with pytest.raises(ValueError):
        rq._check_request(dict(_req_with(), at="\u0662026-12-14T08:00:00+00:00"))


def test_a_folder_that_appears_between_the_check_and_the_mkdir_is_fine(tmp_path, monkeypatch):
    # another request makes requests/ in the gap between "does it exist" and "make it": no error, the write succeeds
    from pathlib import Path
    real_mkdir = Path.mkdir

    def racing_mkdir(self, *a, **k):
        if self.name == rq.REQUESTS_DIR and not k.get("exist_ok"):
            real_mkdir(self, *a, **k)   # the other writer got there first
            raise FileExistsError(17, "File exists")
        return real_mkdir(self, *a, **k)

    monkeypatch.setattr(Path, "mkdir", racing_mkdir)
    rq.write_request(tmp_path, rq.new_request("stop", "pixel", {}, datetime.now(timezone.utc)))
    assert len(rq.read_pending(tmp_path, datetime.now(timezone.utc))) == 1


# -- task 7, commit 4: bounds ---------------------------------------------------------------------------------------------
def _plain_request(d, req, age=0.0, now=NOW):
    path = d / f"{req['id']}.json"
    path.write_text(json.dumps(req))
    _age(path, age, now)
    return path


def test_junk_younger_than_five_seconds_is_left_for_now_and_removed_after(tmp_path):
    d = _req_dir(tmp_path)
    fresh, old = d / "junk-fresh.txt", d / "junk-old.txt"
    fresh.write_text("x")
    old.write_text("x")
    _age(fresh, 4)
    _age(old, 5)
    assert rq.read_pending(tmp_path, NOW) == []
    assert fresh.exists() and not old.exists()
    assert rq.read_pending(tmp_path, NOW + timedelta(seconds=1)) == [] and not fresh.exists()


def test_two_thousand_junk_files_are_gone_after_one_pass(tmp_path):
    d = _req_dir(tmp_path)
    for i in range(2000):
        path = d / f"junk{i}.dat"
        path.write_bytes(b"x")
        _age(path, 10)
    stats: dict = {}
    assert rq.read_pending(tmp_path, NOW, stats) == []
    assert list(d.iterdir()) == [] and stats["removed"] == 2000 and stats["left_alone"] == 0


def test_the_writers_own_temp_names_are_not_junk_while_a_write_may_still_be_going_on(tmp_path):
    d = _req_dir(tmp_path)
    tmp = d / ("a" * 32 + ".json." + "b" * 16 + ".tmp")
    tmp.write_text("{")
    _age(tmp, 30)
    rq.read_pending(tmp_path, NOW)
    assert tmp.exists()                      # a write takes milliseconds, but never remove one in progress
    _age(tmp, 61)
    stats: dict = {}
    rq.read_pending(tmp_path, NOW, stats)
    assert not tmp.exists() and stats["removed"] == 1   # a leftover of a crashed writer does not stay for ever


@pytest.mark.skipif(not POSIX, reason="symlinks and pipes")
def test_entries_that_are_not_regular_files_are_left_alone_and_counted(tmp_path):
    d = _req_dir(tmp_path)
    outside = tmp_path / "outside.txt"
    outside.write_text("keep")
    (d / "junk-link").symlink_to(outside)
    (d / "junk-dir").mkdir()
    (d / "junk-dangling").symlink_to(tmp_path / "nowhere")
    if hasattr(os, "mkfifo"):
        os.mkfifo(d / "junk-pipe")
    expect = 4 if hasattr(os, "mkfifo") else 3
    stats: dict = {}
    assert rq.read_pending(tmp_path, NOW + timedelta(days=1), stats) == []
    assert stats["left_alone"] == expect and stats["removed"] == 0
    assert outside.read_text() == "keep" and (d / "junk-dir").is_dir() and (d / "junk-link").is_symlink()


def test_one_pass_reads_at_most_five_hundred_files_the_newest_first_even_among_twenty_thousand(tmp_path):
    d = _req_dir(tmp_path)
    assert rq.MAX_PER_PASS == 500
    old = [rq.new_request("review", "pixel", {"offer": "a1b2c3d4e5f6"}, NOW) for _ in range(20_000)]
    for r in old:
        _plain_request(d, r, age=30)
    stop = rq.new_request("stop", "pixel", {"cancel_gtt": False}, NOW)
    _plain_request(d, stop, age=0)     # the newest file in the folder
    got = rq.read_pending(tmp_path, NOW)
    assert len(got) == 500 and stop["id"] in {g["id"] for g in got}
    assert sum(1 for _ in os.scandir(d)) == 20_001 - 500   # the others wait for later passes; nothing else was read
    again = rq.read_pending(tmp_path, NOW)
    assert len(again) == 500


def test_the_count_of_waiting_requests_stops_counting_at_the_limit(tmp_path):
    d = _req_dir(tmp_path)
    for i in range(10):
        (d / f"x{i}").write_text("x")
    assert rq.count_pending(tmp_path, 5) == 5 and rq.count_pending(tmp_path, 50) == 10
    assert rq.count_pending(tmp_path / "nope", 5) == 0


# -- fix round 1: Stop has its own folder, read fully and first -------------------------------------------------------------------
def test_a_stop_request_is_written_into_requests_stop_and_every_other_kind_into_requests(tmp_path):
    stop = rq.new_request("stop", "pixel", {"cancel_gtt": False}, NOW)
    other = rq.new_request("reject", "pixel", {"offer": "a1b2c3d4e5f6"}, NOW)
    p1, p2 = rq.write_request(tmp_path, stop), rq.write_request(tmp_path, other)
    assert p1.parent == app_dir(tmp_path) / "requests" / "stop" and p2.parent == app_dir(tmp_path) / "requests"
    if POSIX:
        assert stat.S_IMODE(p1.parent.stat().st_mode) == 0o700
    assert {g["id"] for g in rq.read_pending(tmp_path, NOW)} == {stop["id"], other["id"]}


def test_read_pending_handles_both_folders_and_does_not_count_the_stop_folder_as_junk(tmp_path):
    stop = rq.new_request("stop", "pixel", {"cancel_gtt": True}, NOW)
    other = rq.new_request("review", "pixel", {"offer": "a1b2c3d4e5f6"}, NOW + timedelta(seconds=1))
    rq.write_request(tmp_path, other)
    rq.write_request(tmp_path, stop)
    stats: dict = {}
    got = rq.read_pending(tmp_path, NOW + timedelta(seconds=2), stats)
    assert [g["kind"] for g in got] == ["stop", "review"] and stats["left_alone"] == 0 and stats["removed"] == 0


def test_a_stop_among_twenty_thousand_other_files_is_read_in_the_first_pass_whatever_the_order(tmp_path):
    d = _req_dir(tmp_path)
    stop = rq.new_request("stop", "pixel", {"cancel_gtt": False}, NOW)
    path = rq.write_request(tmp_path, stop)
    _age(path, 59)                                    # the OLDEST file of all
    for _ in range(20_000):
        r = rq.new_request("review", "pixel", {"offer": "a1b2c3d4e5f6"}, NOW)
        p = d / f"{r['id']}.json"
        p.write_text(json.dumps(r))
        _age(p, 1)
    got = rq.read_pending(tmp_path, NOW)
    assert stop["id"] in {g["id"] for g in got} and len(got) == 501


def test_junk_in_the_stop_folder_is_removed_too_and_the_pending_count_ignores_the_folder(tmp_path):
    rq.write_request(tmp_path, rq.new_request("stop", "pixel", {"cancel_gtt": False}, NOW))
    sd = app_dir(tmp_path) / "requests" / "stop"
    (sd / "junk.txt").write_text("x")
    _age(sd / "junk.txt", 10)
    rq.read_pending(tmp_path, NOW)
    assert not (sd / "junk.txt").exists()
    assert rq.count_pending(tmp_path, 5) == 0       # only the (now empty) stop folder is there


@pytest.mark.skipif(not POSIX, reason="symlinks")
def test_a_linked_stop_folder_is_never_followed(tmp_path):
    d = _req_dir(tmp_path)
    outside = tmp_path / "elsewhere"
    outside.mkdir()
    r = rq.new_request("stop", "pixel", {"cancel_gtt": False}, NOW)
    (outside / f"{r['id']}.json").write_text(json.dumps(r))
    (d / "stop").symlink_to(outside)
    assert rq.read_pending(tmp_path, NOW) == [] and (outside / f"{r['id']}.json").exists()
    with pytest.raises(OSError):
        rq.write_request(tmp_path, rq.new_request("stop", "pixel", {"cancel_gtt": False}, NOW))


# -- fix round 2: requests/stop holds Stop requests and nothing else ------------------------------------------------------------
def _into_stop_folder(tmp_path, req, age=0.0):
    sd = app_dir(tmp_path) / "requests" / "stop"
    sd.mkdir(parents=True, exist_ok=True)
    path = sd / f"{req['id']}.json"
    path.write_text(json.dumps(req))
    _age(path, age)
    return path


def test_a_request_that_is_not_a_stop_in_the_stop_folder_is_removed_and_never_returned(tmp_path):
    reject = rq.new_request("reject", "pixel", {"offer": "a1b2c3d4e5f6"}, NOW)
    p = _into_stop_folder(tmp_path, reject)
    bad_name = _into_stop_folder(tmp_path, rq.new_request("stop", "pixel", {"cancel_gtt": False}, NOW))
    wrong_id = bad_name.with_name("f" * 32 + ".json")            # a stop whose file name is not its own id
    bad_name.rename(wrong_id)
    garbage = p.with_name("e" * 32 + ".json")
    garbage.write_text("{not json")
    big = p.with_name("d" * 32 + ".json")
    big.write_text(" " * (rq.MAX_FILE_BYTES + 10))
    stats: dict = {}
    assert rq.read_pending(tmp_path, NOW, stats) == []
    assert list((app_dir(tmp_path) / "requests" / "stop").iterdir()) == [] and stats["removed"] == 4


def test_twenty_thousand_non_stop_files_in_the_stop_folder_cannot_push_out_a_stop_written_first(tmp_path):
    stop = rq.new_request("stop", "pixel", {"cancel_gtt": False}, NOW)
    _into_stop_folder(tmp_path, stop, age=50)               # the oldest file in the folder
    sd = app_dir(tmp_path) / "requests" / "stop"
    for _ in range(20_000):
        r = rq.new_request("reject", "pixel", {"offer": "a1b2c3d4e5f6"}, NOW)
        p = sd / f"{r['id']}.json"
        p.write_text(json.dumps(r))
        _age(p, 1)
    stats: dict = {}
    got = rq.read_pending(tmp_path, NOW, stats)
    assert [g["id"] for g in got] == [stop["id"]] and [g["kind"] for g in got] == ["stop"]
    assert list(sd.iterdir()) == [] and stats["removed"] == 20_000


def test_a_stop_in_the_ordinary_requests_folder_is_still_read(tmp_path):
    d = _req_dir(tmp_path)
    stop = rq.new_request("stop", "pixel", {"cancel_gtt": False}, NOW)
    _plain_request(d, stop)
    assert [g["id"] for g in rq.read_pending(tmp_path, NOW)] == [stop["id"]]


# -- final fix wave: a Stop that cannot be opened is never deleted; the writer's temporary file in stop/ has its own grace ----
def _stop_dir(tmp_path):
    d = app_dir(tmp_path) / rq.REQUESTS_DIR / rq.STOP_DIR
    d.mkdir(parents=True, exist_ok=True)
    return d


def _fail_open_for(monkeypatch, path, error, times):
    """os.open raises ``error`` for ``path`` the first ``times`` times it is asked for that file (None: every time)."""
    real, seen = os.open, {"n": 0}

    def fake(p, *a, **k):
        if str(p) == str(path) and (times is None or seen["n"] < times):
            seen["n"] += 1
            raise error
        return real(p, *a, **k)
    monkeypatch.setattr(os, "open", fake)
    return seen


@pytest.mark.parametrize("error,times", [(OSError(24, "Too many open files"), 1), (PermissionError(13, "denied"), 1),
                                         (PermissionError(13, "denied"), None), (OSError(5, "Input/output error"), 1)])
def test_a_stop_that_cannot_be_opened_is_not_deleted_and_is_returned_on_a_later_pass(tmp_path, monkeypatch, error, times):
    r = rq.new_request("stop", "pixel", {"cancel_gtt": False}, NOW)
    path = rq.write_request(tmp_path, r)
    _age(path, 60)   # old enough that any age-based removal would take it
    seen = _fail_open_for(monkeypatch, path, error, times)
    stats: dict = {}
    assert rq.read_pending(tmp_path, NOW, stats) == []
    assert seen["n"] >= 1 and path.exists() and stats["removed"] == 0
    if times is None:
        for _ in range(3):   # still there however many passes find it unreadable
            assert rq.read_pending(tmp_path, NOW + timedelta(seconds=10)) == [] and path.exists()
        monkeypatch.undo()
    got = rq.read_pending(tmp_path, NOW + timedelta(seconds=1))   # a later pass, once it can be opened
    assert [g["id"] for g in got] == [r["id"]] and got[0]["kind"] == "stop" and not path.exists()


@pytest.mark.parametrize("content", [b"{not json", b"", b"[]", b"\xff\xfe", b"x" * (rq.MAX_FILE_BYTES + 5)])
def test_only_a_stop_file_with_bad_content_is_deleted_at_once(tmp_path, content):
    d = _stop_dir(tmp_path)
    path = d / (("c" * 32) + ".json")
    path.write_bytes(content)
    stats: dict = {}
    assert rq.read_pending(tmp_path, NOW, stats) == [] and not path.exists() and stats["removed"] == 1


def test_a_stop_file_of_the_wrong_kind_or_for_another_id_is_deleted_at_once(tmp_path):
    d = _stop_dir(tmp_path)
    reject = rq.new_request("reject", "pixel", {"offer": "a1b2c3d4e5f6"}, NOW)
    wrong_name = rq.new_request("stop", "pixel", {}, NOW)
    (d / f"{reject['id']}.json").write_text(json.dumps(reject))
    (d / ("d" * 32 + ".json")).write_text(json.dumps(wrong_name))
    stats: dict = {}
    assert rq.read_pending(tmp_path, NOW, stats) == [] and list(d.iterdir()) == [] and stats["removed"] == 2


def _tmp_name():
    return ("e" * 32) + ".json." + ("f" * 16) + ".tmp"


@pytest.mark.parametrize("age,kept", [(0, True), (30, True), (59, True), (rq.TMP_AGE_S - 0.5, True), (61, False), (3600, False)])
def test_the_writers_temporary_file_in_stop_is_kept_for_sixty_seconds_then_removed(tmp_path, age, kept):
    d = _stop_dir(tmp_path)
    tmp = d / _tmp_name()
    tmp.write_bytes(b'{"half written')
    _age(tmp, age)
    stats: dict = {}
    assert rq.read_pending(tmp_path, NOW, stats) == []   # the clock is injected: NOW is the pass's own time
    assert tmp.exists() is kept and stats["removed"] == (0 if kept else 1)
    assert rq.TMP_AGE_S == 60


def test_a_stop_file_with_some_other_name_gets_five_seconds_in_stop(tmp_path):
    d = _stop_dir(tmp_path)
    odd = d / "notes.txt"
    odd.write_text("x")
    _age(odd, 4)
    assert rq.read_pending(tmp_path, NOW) == [] and odd.exists()
    _age(odd, 6)
    assert rq.read_pending(tmp_path, NOW) == [] and not odd.exists()
